import { readFile, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import http from "node:http";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { execCommand, activateApp, textResult, errorResult, getAllDisplayBounds, getScreenshotScale } from "../utils/exec.js";
import { axTextExtractAS, buildAXProcessLine, buildAXFindScript } from "./window/ax-helpers.js";
import { afterAction, captureScreenHash, wakeDisplay } from "../utils/capture.js";
import { isScreenLocked } from "../utils/screen-lock.js";

// OmniParser server config
const OMNIPARSER_URL = "http://127.0.0.1:8650";

// Singleton promise to prevent double-start of OmniParser
let _omniStarting: Promise<void> | null = null;

function omniHealthCheck(): Promise<boolean> {
  return new Promise((res) => {
    const req = http.get(`${OMNIPARSER_URL}/health`, { timeout: 2000 }, (r) => {
      r.resume();
      res(r.statusCode === 200);
    });
    req.on("error", () => res(false));
    req.on("timeout", () => { req.destroy(); res(false); });
  });
}

export function ensureOmniParser(): Promise<void> {
  if (_omniStarting) return _omniStarting;
  _omniStarting = (async () => {
    if (await omniHealthCheck()) return;
    // Spawn start.sh detached
    const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
    const script = resolve(projectRoot, "omniparser/start.sh");
    const child = spawn(script, [], { cwd: resolve(projectRoot, "omniparser"), detached: true, stdio: "ignore" });
    child.unref();
    // Poll /health every 2s for up to 120s
    const deadline = Date.now() + 120_000;
    while (Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 2000));
      if (await omniHealthCheck()) return;
    }
    _omniStarting = null;
    throw new Error("OmniParser failed to start within 120s");
  })();
  return _omniStarting;
}

// Get main display logical size from shared display bounds cache (faster than system_profiler)
async function getLogicalScreenSize(): Promise<[number, number]> {
  const displays = await getAllDisplayBounds();
  return [displays[0].width, displays[0].height];
}

// Get display bounds by number (1-based) from shared cached helper
async function getDisplayBounds(displayNum: number): Promise<{ x: number; y: number; width: number; height: number } | null> {
  const all = await getAllDisplayBounds();
  return displayNum >= 1 && displayNum <= all.length ? all[displayNum - 1] : null;
}

// Shared: focus app and get its window bounds (single osascript call)
async function getAppWindowBounds(app: string, winIdx = 1): Promise<{ x: number; y: number; width: number; height: number } | null> {
  const appJson = JSON.stringify(app);
  const script = `tell application "System Events"\nset frontmost of process ${appJson} to true\ndelay 0.3\ntell process ${appJson}\nget {position, size} of window ${winIdx}\nend tell\nend tell`;
  const r = await execCommand("/usr/bin/osascript", ["-e", script], { timeout: 5000 });
  if (r.exitCode !== 0) return null;
  const nums = r.stdout.match(/-?\d+/g)?.map(Number);
  if (!nums || nums.length < 4) return null;
  return { x: nums[0], y: nums[1], width: nums[2], height: nums[3] };
}

// Query AX elements with positions in a screen region — for annotating screen_parse results.
// Returns text labels with center coordinates for cross-referencing with OmniParser output.
async function queryAXElementsWithPositions(
  app: string | undefined,
  regionX: number,
  regionY: number,
  regionW: number,
  regionH: number,
  timeoutMs: number,
  windowIndex?: number
): Promise<Array<{ text: string; cx: number; cy: number; role: string }>> {
  try {
    // Tab-separated fields per line: role TAB text TAB cx TAB cy
    const script = `tell application "System Events"
${buildAXProcessLine(app)}
set w to window ${windowIndex ?? 1}
set rX to ${regionX}
set rY to ${regionY}
set rX2 to ${regionX + regionW}
set rY2 to ${regionY + regionH}
set nl to ASCII character 10
set tab to ASCII character 9
set output to ""
set allEls to entire contents of w
repeat with el in allEls
try
set r to role of el
set elText to ""
${axTextExtractAS}
if elText is not "" and elText is not missing value then
set p to position of el
set s to size of el
set cx to (item 1 of p) + ((item 1 of s) div 2)
set cy to (item 2 of p) + ((item 2 of s) div 2)
if cx >= rX and cx <= rX2 and cy >= rY and cy <= rY2 then
set output to output & r & tab & elText & tab & (cx as string) & tab & (cy as string) & nl
end if
end if
end try
end repeat
return output
end tell
end tell`;

    const result = await execCommand("/usr/bin/osascript", ["-e", script], { timeout: timeoutMs });
    if (result.exitCode === 0 && result.stdout.trim()) {
      return result.stdout.trimEnd().split("\n").filter(l => l.length > 0).map(line => {
        const parts = line.split("\t");
        if (parts.length < 4) return null;
        return { role: parts[0], text: parts[1], cx: parseInt(parts[2], 10), cy: parseInt(parts[3], 10) };
      }).filter((e): e is { text: string; cx: number; cy: number; role: string } => e !== null && !isNaN(e.cx) && !isNaN(e.cy));
    }
  } catch { /* ignore — best-effort annotation */ }
  return [];
}

export type OmniElement = { id: number; type: string; label: string; bbox: number[]; center: number[]; interactive?: boolean; caption?: string; nearbyText?: string; axLabel?: string; axRole?: string };
export function omniParserRequest(imageBase64: string, timeout: number): Promise<{ elements: Array<OmniElement>; imageSize: number[]; elapsed: number; annotatedImage?: string }> {
  return new Promise((resolve, reject) => {
    const data = JSON.stringify({ image: imageBase64 });
    const url = new URL(OMNIPARSER_URL + "/parse");
    const req = http.request({
      hostname: url.hostname,
      port: url.port,
      path: url.pathname,
      method: "POST",
      headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(data) },
      timeout,
    }, (res) => {
      let body = "";
      res.on("data", (chunk: Buffer) => { body += chunk.toString(); });
      res.on("end", () => {
        if (res.statusCode !== 200) {
          reject(new Error(`OmniParser returned ${res.statusCode}: ${body}`));
        } else {
          try { resolve(JSON.parse(body)); } catch (e) { reject(new Error(`Invalid JSON: ${body.slice(0, 200)}`)); }
        }
      });
    });
    req.on("error", (e) => reject(new Error(`OmniParser not reachable: ${e.message}. Start it with: npm run omniparser:start (or cd omniparser && ./start.sh)`)));
    req.on("timeout", () => { req.destroy(); reject(new Error(`OmniParser timed out after ${timeout}ms`)); });
    req.write(data);
    req.end();
  });
}

export function registerScreenshotTools(server: McpServer) {
  server.registerTool(
    "screenshot",
    {
      title: "Screenshot",
      description:
        "Capture a screenshot of the screen or a region. Returns a base64-encoded image. Defaults to JPEG at 1280px width for fast, compact results. Use region params (x, y, width, height) to capture just part of the screen - much faster and smaller for focused areas. " +
        "Use 'display' to capture a specific monitor (1=main, 2=secondary, etc.) in multi-display setups.",
      inputSchema: z.object({
        format: z
          .enum(["png", "jpg"])
          .optional()
          .default("jpg")
          .describe("Image format. 'jpg' is ~10x smaller than 'png' on retina."),
        maxWidth: z
          .number()
          .optional()
          .default(1280)
          .describe("Max width in pixels. Defaults to 1280. Set 0 for full resolution."),
        app: z.string().optional().describe("App name to capture (e.g. 'Safari'). Auto-detects window bounds — captures just that app's window. Use with 'window' to capture a specific window."),
        window: z.number().int().min(1).optional()
          .describe("Window index (1-based) when used with 'app'. Defaults to 1 (frontmost). Use list_windows(app:'name') to see all windows."),
        display: z.number().int().min(1).optional()
          .describe("Display number to capture (1=main, 2=secondary, etc.). Use get_screen_size to see available displays. Ignored if app or region params are set."),
        x: z.number().optional().describe("Region capture: X origin (top-left) in screen pixels"),
        y: z.number().optional().describe("Region capture: Y origin (top-left) in screen pixels"),
        width: z.number().optional().describe("Region capture: width in screen pixels"),
        height: z.number().optional().describe("Region capture: height in screen pixels"),
        screenshotCoords: z.boolean().optional()
          .describe("If true, x/y/width/height region coords are in screenshot pixel coordinates (max 1280px wide) and will be auto-scaled to screen coordinates. Lets you crop using coords from a previous screenshot."),
        cursor: z.boolean().optional().describe("If true, include the mouse cursor in the screenshot. By default, cursor is hidden."),
        quality: z.number().int().min(1).max(100).optional()
          .describe("JPEG quality (1-100). Lower = smaller file, higher = better quality. Only applies to jpg format. Default: system default (~75)."),
        grayscale: z.boolean().optional()
          .describe("If true, convert to grayscale. Reduces file size when color information isn't needed."),
        delay: z.number().optional().describe("Milliseconds to wait before capturing. Useful for animations/transitions to complete."),
        tag: z.string().optional().describe("Label for this screenshot (e.g. 'before', 'after', 'step-3'). Included in response text for identification in multi-screenshot workflows."),
        cropToElement: z.string().optional()
          .describe("Crop the screenshot to the AX bounds of an element found by this label text. Quick AX lookup to get bounding box, then captures just that region. Cannot combine with x/y/width/height. Use cropPadding to add margin around the element."),
        cropPadding: z.number().int().min(0).optional()
          .describe("Pixels of padding to add around the cropToElement bounds. Default 20px."),
      }),
    },
    async ({ format, maxWidth, app, window: windowIndex, display, x, y, width, height, screenshotCoords, cursor, quality, grayscale, delay, tag, cropToElement, cropPadding }) => {
      // Validate partial region
      const regionParams = [x !== undefined, y !== undefined, width !== undefined, height !== undefined];
      if (regionParams.some(Boolean) && !regionParams.every(Boolean)) {
        return errorResult("Region capture requires all of x, y, width, and height. Provide all four or none.");
      }
      if (app && display) {
        return errorResult("Cannot combine app and display — app auto-captures its window, display captures an entire screen.");
      }
      if (app && x !== undefined) {
        return errorResult("Cannot combine app with x/y/width/height region — app auto-detects window bounds for capture, while x/y/width/height specify an explicit screen region. Use one or the other: app to capture the app's window, or x/y/width/height for a fixed screen region.");
      }
      if (display && x !== undefined) {
        return errorResult("Cannot combine display with x/y/width/height region — region coordinates are already in absolute screen space (spanning all displays). The display param selects an entire monitor to capture, which conflicts with an explicit region. Use display alone to capture a full monitor, or x/y/width/height alone to capture a specific area.");
      }
      if (windowIndex !== undefined && !app) {
        return errorResult("window requires app — the window index selects which of the app's windows to capture. Without app, there is no window list to index into. Add app, or omit window to capture the full screen.");
      }
      if (quality !== undefined && format === "png") {
        return errorResult("quality only applies to jpg format — PNG is lossless and ignores quality. Use format:'jpg' with quality, or omit quality for PNG.");
      }
      if (screenshotCoords && x === undefined) {
        return errorResult("screenshotCoords requires x/y/width/height region params — it scales screenshot pixel coords to screen coords for region capture.");
      }
      if (cropToElement !== undefined && x !== undefined) {
        return errorResult("Cannot combine cropToElement with x/y/width/height region — cropToElement auto-sets the region from the AX element's bounds. Use one or the other.");
      }
      if (cropToElement !== undefined && display !== undefined) {
        return errorResult("Cannot combine cropToElement with display — cropToElement captures the element's area, not a whole display.");
      }
      // cropToElement: find element via AX, use its bounds as region
      if (cropToElement !== undefined) {
        if (app) await activateApp(app);
        const findScript = buildAXFindScript({
          processLine: buildAXProcessLine(app),
          text: cropToElement,
          mode: "click",
        });
        const findResult = await execCommand("/usr/bin/osascript", ["-e", findScript], { timeout: 5000 });
        if (findResult.exitCode !== 0 || !findResult.stdout.startsWith("FOUND")) {
          return errorResult(`cropToElement: element "${cropToElement}" not found in ${app ?? "frontmost app"}.`);
        }
        const cLines = findResult.stdout.trimEnd().split("\n");
        const ex = parseInt(cLines[3], 10), ey = parseInt(cLines[4], 10);
        const ew = parseInt(cLines[5], 10), eh = parseInt(cLines[6], 10);
        if (isNaN(ex) || isNaN(ey) || isNaN(ew) || isNaN(eh)) {
          return errorResult(`cropToElement: element "${cropToElement}" found but coordinates missing.`);
        }
        const pad = cropPadding ?? 20;
        const displays = await getAllDisplayBounds();
        const mainDisplay = displays[0] ?? { x: 0, y: 0, width: 1728, height: 952 };
        x = Math.max(mainDisplay.x, ex - pad);
        y = Math.max(mainDisplay.y, ey - pad);
        width = Math.min(ew + pad * 2, mainDisplay.width - (x - mainDisplay.x));
        height = Math.min(eh + pad * 2, mainDisplay.height - (y - mainDisplay.y));
      }
      // Scale screenshot pixel coords to screen coords if requested
      if (screenshotCoords && x !== undefined && y !== undefined && width !== undefined && height !== undefined) {
        const displays = await getAllDisplayBounds();
        const scale = getScreenshotScale(displays);
        x = Math.round(x * scale);
        y = Math.round(y * scale);
        width = Math.round(width * scale);
        height = Math.round(height * scale);
      }
      const ext = format === "png" ? "png" : "jpg";
      const tmpFile = join(tmpdir(), `macwright-screenshot-${Date.now()}.${ext}`);
      try {
        await wakeDisplay();
        // If app specified, focus it and get window bounds automatically
        let appBounds: { x: number; y: number; width: number; height: number } | null = null;
        if (app && x === undefined) {
          appBounds = await getAppWindowBounds(app, windowIndex ?? 1);
          if (appBounds) { x = appBounds.x; y = appBounds.y; width = appBounds.width; height = appBounds.height; }
        }
        // Optional delay for animations/transitions
        if (delay && delay > 0) {
          await new Promise(r => setTimeout(r, delay));
        }
        const args = ["-x", "-t", ext];
        if (cursor) args.push("-C");
        // Display capture (only when no app or region specified)
        if (display && !appBounds && x === undefined) {
          args.push("-D", String(display));
        }
        // Region capture if all 4 params provided
        if (
          x !== undefined &&
          y !== undefined &&
          width !== undefined &&
          height !== undefined
        ) {
          args.push("-R", `${x},${y},${width},${height}`);
        }
        args.push(tmpFile);

        const result = await execCommand("/usr/sbin/screencapture", args, {
          timeout: 15000,
        });
        if (result.exitCode !== 0) return errorResult(`Screenshot failed: ${result.stderr}`);
        // Read dimensions upfront (both W+H in one sips call)
        let imgWidth = 0;
        let imgHeight = 0;
        try {
          const dimInfo = await execCommand("/usr/bin/sips", ["-g", "pixelWidth", "-g", "pixelHeight", tmpFile], { timeout: 5000 });
          const wm = dimInfo.stdout.match(/pixelWidth:\s*(\d+)/);
          const hm = dimInfo.stdout.match(/pixelHeight:\s*(\d+)/);
          if (wm) imgWidth = parseInt(wm[1], 10);
          if (hm) imgHeight = parseInt(hm[1], 10);
        } catch { /* ignore */ }

        // Combine all sips operations into one call (resize + quality + grayscale)
        const sipsArgs: string[] = [];
        if (maxWidth && maxWidth > 0 && imgWidth > maxWidth) {
          const origW = imgWidth;
          sipsArgs.push("--resampleWidth", String(maxWidth));
          imgHeight = origW > 0 ? Math.round(imgHeight * maxWidth / origW) : 0;
          imgWidth = maxWidth;
        }
        if (quality && ext === "jpg") sipsArgs.push("-s", "formatOptions", String(quality));
        if (grayscale) sipsArgs.push("-m", "/System/Library/ColorSync/Profiles/Generic Gray Gamma 2.2 Profile.icc");
        if (sipsArgs.length > 0) {
          await execCommand("/usr/bin/sips", [...sipsArgs, tmpFile], { timeout: 10000 });
        }

        const dimStr = imgWidth > 0 && imgHeight > 0 ? ` ${imgWidth}×${imgHeight}` : "";

        // Parallelize: screen size lookup + file read + lock check (all independent reads)
        const [screenSize, imageBuffer, locked] = await Promise.all([
          !appBounds && imgWidth > 0 ? getLogicalScreenSize().catch(() => null as [number, number] | null) : Promise.resolve(null),
          readFile(tmpFile),
          isScreenLocked(),
        ]);
        let scaleNote = "";
        if (screenSize) {
          const [screenW] = screenSize;
          if (screenW > 0 && imgWidth !== screenW) {
            const scale = (screenW / imgWidth).toFixed(3);
            scaleNote = `. To click: screen_x = screenshot_x × ${scale}, screen_y = screenshot_y × ${scale}`;
          }
        }
        const base64String = imageBuffer.toString("base64");
        const mimeType = format === "png" ? "image/png" : "image/jpeg";
        const sizeKB = Math.round(imageBuffer.length / 1024);
        const lockWarning = locked
          ? "\n⚠️ Screen is LOCKED — this shows the lock screen, not the active app. Native clicks/keystrokes will go to the lock screen. JS-based Safari tools still work."
          : "";
        const appScale = appBounds && imgWidth > 0 ? (appBounds.width / imgWidth).toFixed(3) : "";
        const appScaleNote = appBounds && appScale
          ? ` — app window at (${appBounds.x},${appBounds.y}) ${appBounds.width}×${appBounds.height}. To click: screen_x = ${appBounds.x} + screenshot_x × ${appScale}, screen_y = ${appBounds.y} + screenshot_y × ${appScale}. Or use screenshotCoords:true + app in click/type_text/scroll/etc.`
          : appBounds ? ` — app window at (${appBounds.x},${appBounds.y}) ${appBounds.width}×${appBounds.height}` : "";
        return textResult(`${tag ? `[${tag}] ` : ""}Screenshot captured (${sizeKB}KB ${ext}${dimStr})${display && !appBounds && x === undefined ? ` — display ${display}` : ""}${appScaleNote || scaleNote}${lockWarning}`, { type: "image", data: base64String, mimeType });
      } finally {
        await unlink(tmpFile).catch(() => {});
      }
    }
  );

  // screen_parse: use OmniParser to detect UI elements on screen
  server.registerTool(
    "screen_parse",
    {
      title: "Screen Parse (OmniParser)",
      description:
        "Use OmniParser V2 to detect all UI elements on screen via YOLO + OCR + Florence-2. " +
        "Takes a screenshot, sends it to the local OmniParser server, returns structured elements with labels, types, and screen coordinates ready for clicking. " +
        "Use this for native app automation or anti-bot websites where DOM-based tools can't work. " +
        "Requires OmniParser server running on port 8650. " +
        "Text elements have 'label' (OCR). Icon elements have 'caption' (Florence-2 AI description — often accurate for UI buttons/labels like 'About', 'Storage') and 'nearbyText' (closest OCR text). " +
        "Each element has x/y (center) and 'bounds' {x,y,width,height} (full bounding box in screen pixels). " +
        "Icon elements: x/y center is the center of the combined icon+label bbox. For clicking the icon itself (e.g., to double-click a file), use bounds.y + bounds.height*0.3 as the icon center (top third). " +
        "Use 'app' param to auto-capture a specific app's window (avoids edge-bleed from other windows). " +
        "Use 'text' filter to search across labels, captions, nearbyText, and axLabel. Use minTextLength to filter OCR noise. " +
        "Use 'axAnnotate:true' to cross-reference visual elements with Accessibility API labels — adds 'axLabel' and 'axRole' fields to elements near an AX label (within 60px). Useful for SwiftUI controls that are visually detected but lack AX metadata.",
      inputSchema: z.object({
        app: z.string().optional().describe("App name to capture (e.g. 'System Settings'). Auto-detects window bounds — no manual x/y/width/height needed."),
        window: z.number().int().min(1).optional()
          .describe("Window index (1-based) when used with 'app'. Defaults to 1 (frontmost)."),
        display: z.number().int().min(1).optional()
          .describe("Display number to capture (1=main, 2=secondary, etc.). Returned coordinates are absolute screen coordinates. Use get_screen_size to see available displays. Ignored if app or region params are set."),
        x: z.number().optional().describe("Region capture: X origin (top-left) in screen pixels"),
        y: z.number().optional().describe("Region capture: Y origin (top-left) in screen pixels"),
        width: z.number().optional().describe("Region capture: width in screen pixels"),
        height: z.number().optional().describe("Region capture: height in screen pixels"),
        screenshotCoords: z.boolean().optional()
          .describe("If true, x/y/width/height region coords are in screenshot pixel coordinates (max 1280px wide) and will be auto-scaled to screen coordinates. Lets you zoom in on a region from a previous screenshot."),
        filter: z.enum(["all", "text", "icon", "interactive"]).optional().default("all")
          .describe("Filter elements: 'text' (OCR only), 'icon' (visual only), 'interactive' (clickable icons), 'all' (default)"),
        text: z.string().optional().describe("Filter elements by label text (case-insensitive substring match). Searches OCR labels, icon captions, and nearby text."),
        minTextLength: z.number().optional().describe("Minimum character length for OCR text elements. Filters short garbage fragments (e.g. minTextLength:3 removes 'ne', 'Sc'). Default: no filter."),
        screenshot: z.boolean().optional().describe("If true, include the captured screenshot alongside parsed elements for visual context."),
        tag: z.string().optional().describe("Label for this parse result (e.g. 'before', 'after', 'step-3'). Included in output for identification in multi-parse workflows."),
        timeout: z.number().optional().default(60000).describe("Max wait time for OmniParser in ms (default 60s)"),
        axAnnotate: z.boolean().optional()
          .describe("If true, cross-reference visual elements with nearby AX (Accessibility API) labels. Adds 'axLabel' field to elements that have a matching AX label within 60px. Useful for SwiftUI controls that show up visually but lack AX labels."),
        clickAfter: z.string().optional()
          .describe("After parsing, click the element best matching this text (case-insensitive substring, searched across label/caption/nearbyText/axLabel). Prefer shorter/exact matches. Returns 'clickedElement' with coords in result. Eliminates the need for a separate click() call after screen_parse."),
        rightClickAfter: z.string().optional()
          .describe("After parsing, right-click the best matching element (like clickAfter but right-click). Useful for opening context menus on visually-detected elements. Returns 'clickedElement'."),
        doubleClickAfter: z.string().optional()
          .describe("After parsing, double-click the best matching element (like clickAfter but double-click). Useful for opening files/apps in Finder or activating items. Returns 'clickedElement'."),
        cropToElement: z.string().optional()
          .describe("Crop the screenshot to the AX bounds of an element found by this label text. Runs a quick AX lookup, uses the element's bounding box as the region. Useful for focusing OmniParser on a specific UI section (toolbar, dialog, list). Cannot combine with x/y/width/height. Use cropPadding to add margin."),
        cropPadding: z.number().int().min(0).optional()
          .describe("Pixels of padding to add around the cropToElement bounds. Default 20px. Helps include border/shadow context around the target element."),
        limit: z.number().int().min(1).optional()
          .describe("Maximum number of elements to return after all filters are applied. Use with offset for pagination of large results. Example: limit:20 returns the first 20 elements."),
        offset: z.number().int().min(0).optional()
          .describe("Skip this many elements before returning results (0-based). Use with limit for pagination. Example: offset:20, limit:20 returns elements 21-40."),
        sortBy: z.enum(["score", "position", "position-x"]).optional()
          .describe("Sort returned elements. 'score': OmniParser detection order (default). 'position': top-to-bottom reading order (y first, then x). 'position-x': left-to-right column order (x first, then y). Applied after filters, before limit/offset."),
        verifyChange: z.boolean().optional()
          .describe("When using clickAfter/rightClickAfter/doubleClickAfter, capture a screen hash before and after the click and return screenChanged:true/false. This is screen-based verification and does not depend on Accessibility labels."),
        waitAfterClick: z.number().int().min(0).max(30000).optional()
          .describe("Milliseconds to wait after clickAfter/rightClickAfter/doubleClickAfter before verifyChange and/or screenshotAfterClick. Useful for animations, menus, and app transitions."),
        screenshotAfterClick: z.boolean().optional()
          .describe("When using clickAfter/rightClickAfter/doubleClickAfter, include a screenshot after the click. Useful for visual verification in apps with poor Accessibility support."),
      }),
    },
    async ({ app, window: windowIndex, display, x, y, width, height, screenshotCoords, filter, text: textFilter, minTextLength, screenshot: includeScreenshot, tag, timeout, axAnnotate, clickAfter, rightClickAfter, doubleClickAfter, cropToElement, cropPadding, limit: elemLimit, offset: elemOffset, sortBy, verifyChange, waitAfterClick, screenshotAfterClick }) => {
      // Validate partial region — all 4 params must be provided together
      const regionParams = [x !== undefined, y !== undefined, width !== undefined, height !== undefined];
      if (regionParams.some(Boolean) && !regionParams.every(Boolean)) {
        return errorResult("Region capture requires all of x, y, width, and height. Provide all four or none.");
      }
      if (app && display) {
        return errorResult("Cannot combine app and display — app auto-captures its window, display captures an entire screen.");
      }
      if (app && x !== undefined) {
        return errorResult("Cannot combine app with x/y/width/height region — app auto-detects window bounds for capture, while x/y/width/height specify an explicit screen region. Use one or the other: app to capture the app's window, or x/y/width/height for a fixed screen region.");
      }
      if (display && x !== undefined) {
        return errorResult("Cannot combine display with x/y/width/height region — region coordinates are already in absolute screen space (spanning all displays). The display param selects an entire monitor to parse, which conflicts with an explicit region. Use display alone to parse a full monitor, or x/y/width/height alone to parse a specific area.");
      }
      if (windowIndex !== undefined && !app) {
        return errorResult("window requires app — the window index selects which of the app's windows to capture. Without app, there is no window list to index into. Add app, or omit window to capture the full screen.");
      }
      if (screenshotCoords && x === undefined) {
        return errorResult("screenshotCoords requires x/y/width/height region params — it scales screenshot pixel coords to screen coords for region capture.");
      }
      if ((verifyChange || waitAfterClick !== undefined || screenshotAfterClick) && !clickAfter && !rightClickAfter && !doubleClickAfter) {
        return errorResult("verifyChange, waitAfterClick, and screenshotAfterClick require clickAfter, rightClickAfter, or doubleClickAfter — they verify the visual result of a screen-parse click.");
      }
      if (cropToElement !== undefined && x !== undefined) {
        return errorResult("Cannot combine cropToElement with x/y/width/height region — cropToElement auto-sets the region from the AX element's bounds. Use one or the other.");
      }
      if (cropToElement !== undefined && display !== undefined) {
        return errorResult("Cannot combine cropToElement with display — cropToElement captures the element's area, not a whole display.");
      }
      // cropToElement: find element via AX, use its bounds as region
      if (cropToElement !== undefined) {
        if (app) await activateApp(app);
        const findScript = buildAXFindScript({
          processLine: buildAXProcessLine(app),
          text: cropToElement,
          mode: "click",
        });
        const findResult = await execCommand("/usr/bin/osascript", ["-e", findScript], { timeout: 5000 });
        if (findResult.exitCode !== 0 || !findResult.stdout.startsWith("FOUND")) {
          return errorResult(`cropToElement: element "${cropToElement}" not found in ${app ?? "frontmost app"}.`);
        }
        const lines = findResult.stdout.trimEnd().split("\n");
        const ex = parseInt(lines[3], 10), ey = parseInt(lines[4], 10);
        const ew = parseInt(lines[5], 10), eh = parseInt(lines[6], 10);
        if (isNaN(ex) || isNaN(ey) || isNaN(ew) || isNaN(eh)) {
          return errorResult(`cropToElement: element "${cropToElement}" found but coordinates missing.`);
        }
        const pad = cropPadding ?? 20;
        const displays = await getAllDisplayBounds();
        const mainDisplay = displays[0] ?? { x: 0, y: 0, width: 1728, height: 952 };
        x = Math.max(mainDisplay.x, ex - pad);
        y = Math.max(mainDisplay.y, ey - pad);
        width = Math.min(ew + pad * 2, mainDisplay.width - (x - mainDisplay.x));
        height = Math.min(eh + pad * 2, mainDisplay.height - (y - mainDisplay.y));
      }
      // Scale screenshot pixel coords to screen coords if requested
      if (screenshotCoords && x !== undefined && y !== undefined && width !== undefined && height !== undefined) {
        const displays = await getAllDisplayBounds();
        const scale = getScreenshotScale(displays);
        x = Math.round(x * scale);
        y = Math.round(y * scale);
        width = Math.round(width * scale);
        height = Math.round(height * scale);
      }
      const tmpFile = join(tmpdir(), `macwright-omni-${Date.now()}.jpg`);
      try {
        // Start OmniParser health check early (overlaps with screenshot capture)
        const omniReady = ensureOmniParser();

        await wakeDisplay();

        // If app specified, focus it and get window bounds automatically
        if (app && x === undefined) {
          const bounds = await getAppWindowBounds(app, windowIndex ?? 1);
          if (bounds) { x = bounds.x; y = bounds.y; width = bounds.width; height = bounds.height; }
        }

        // Capture screenshot (full resolution for best OCR)
        const args = ["-x", "-t", "jpg"];
        const hasRegion = x !== undefined && y !== undefined && width !== undefined && height !== undefined;
        // Display capture (only when no app or region specified)
        if (display && !hasRegion && !app) {
          args.push("-D", String(display));
        }
        if (hasRegion) {
          args.push("-R", `${x},${y},${width},${height}`);
        }
        args.push(tmpFile);

        const capResult = await execCommand("/usr/sbin/screencapture", args, { timeout: 15000 });
        if (capResult.exitCode !== 0) {
          return errorResult(`Screenshot failed: ${capResult.stderr}`);
        }

        // Read file, screen size, display bounds, and wait for OmniParser in parallel
        const needDisplayBounds = !!(display && !hasRegion && !app);
        const [screenSize, displayBounds, imageBuffer] = await Promise.all([
          getLogicalScreenSize(),
          needDisplayBounds ? getDisplayBounds(display!) : Promise.resolve(null),
          readFile(tmpFile),
        ]);
        const [screenW, screenH] = screenSize;
        const imageBase64 = imageBuffer.toString("base64");

        // Convert ratio coordinates to screen pixels (computable before OmniParser returns)
        // When display is specified, use that display's bounds for coordinate mapping
        const regionX = hasRegion ? x! : (displayBounds?.x ?? 0);
        const regionY = hasRegion ? y! : (displayBounds?.y ?? 0);
        const regionW = hasRegion ? width! : (displayBounds?.width ?? screenW);
        const regionH = hasRegion ? height! : (displayBounds?.height ?? screenH);

        // Ensure OmniParser is ready before sending request
        await omniReady;

        // Parallelize: OmniParser request + AX annotation query (both independent — AX takes ~1-2s, OmniParser ~9s)
        const [result, axEls] = await Promise.all([
          omniParserRequest(imageBase64, timeout),
          axAnnotate ? queryAXElementsWithPositions(app, regionX, regionY, regionW, regionH, 8000, windowIndex) : Promise.resolve(null),
        ]);

        const textFilterLower = textFilter?.toLowerCase();
        let elements = result.elements.map((el) => {
          const screenCx = Math.round(regionX + el.center[0] * regionW);
          const screenCy = Math.round(regionY + el.center[1] * regionH);
          const entry: Record<string, unknown> = {
            id: el.id,
            type: el.type,
            x: screenCx,
            y: screenCy,
          };
          // Expose bounding box as screen-pixel bounds for precise sub-element clicking
          // bbox is [x1,y1,x2,y2] in ratio format (0-1). Icon elements: top of bbox is the icon, bottom is label text.
          if (el.bbox && el.bbox.length === 4) {
            const bx = Math.round(regionX + el.bbox[0] * regionW);
            const by = Math.round(regionY + el.bbox[1] * regionH);
            const bw = Math.round((el.bbox[2] - el.bbox[0]) * regionW);
            const bh = Math.round((el.bbox[3] - el.bbox[1]) * regionH);
            entry.bounds = { x: bx, y: by, width: bw, height: bh };
          }
          if (el.type === "text" && el.label) entry.label = el.label;
          // Include Florence-2 caption for icons — marked separately since AI-generated
          if (el.type === "icon" && el.label) entry.caption = el.label;
          if (el.interactive) entry.interactive = true;
          return entry;
        });

        // Icon-text grouping: pair each icon with nearest OCR text
        // Heuristic: UI labels are typically to the right of icons, within 30px vertically
        const textEls = elements.filter((e) => e.type === "text" && e.label);
        const usedTextIds = new Set<unknown>();
        for (const el of elements) {
          if (el.type !== "icon") continue;
          let bestDist = Infinity;
          let bestText: Record<string, unknown> | null = null;
          for (const t of textEls) {
            if (usedTextIds.has(t.id)) continue;
            const dy = Math.abs((t.y as number) - (el.y as number));
            const dx = (t.x as number) - (el.x as number);
            if (dy > 30) continue; // must be vertically close
            // Prefer text to the right (common UI pattern), allow small left offset
            if (dx < -20) continue;
            const dist = Math.abs(dx) + dy; // Manhattan distance
            if (dist < bestDist) {
              bestDist = dist;
              bestText = t;
            }
          }
          if (bestText) {
            el.nearbyText = bestText.label;
            usedTextIds.add(bestText.id);
          }
        }

        // AX annotation: cross-reference visual elements with AX API labels (result pre-fetched in parallel)
        if (axAnnotate && axEls && axEls.length > 0) {
          const axRadius = 60; // pixels — match AX elements within 60px of OmniParser element
          for (const el of elements) {
            const ex = el.x as number, ey = el.y as number;
            let bestDist = Infinity;
            let bestAx: { text: string; role: string } | null = null;
            for (const ax of axEls) {
              const dist = Math.sqrt((ax.cx - ex) ** 2 + (ax.cy - ey) ** 2);
              if (dist < axRadius && dist < bestDist) {
                bestDist = dist;
                bestAx = ax;
              }
            }
            if (bestAx) {
              el.axLabel = bestAx.text;
              el.axRole = bestAx.role;
            }
          }
        }

        // Apply filters
        const totalBefore = elements.length;
        if (filter === "text") elements = elements.filter((e) => e.type === "text");
        else if (filter === "icon") elements = elements.filter((e) => e.type === "icon");
        else if (filter === "interactive") elements = elements.filter((e) => e.interactive);
        // minTextLength: filter short OCR garbage
        if (minTextLength && minTextLength > 0) {
          elements = elements.filter((e) => e.type !== "text" || (e.label as string).length >= minTextLength);
        }
        if (textFilterLower) {
          elements = elements.filter((e) => {
            const label = (e.label as string)?.toLowerCase();
            const caption = (e.caption as string)?.toLowerCase();
            const nearby = (e.nearbyText as string)?.toLowerCase();
            const axLabel = (e.axLabel as string)?.toLowerCase();
            return (label && label.includes(textFilterLower)) ||
              (caption && caption.includes(textFilterLower)) ||
              (nearby && nearby.includes(textFilterLower)) ||
              (axLabel && axLabel.includes(textFilterLower));
          });
        }

        // sortBy: reorder elements after filtering
        if (sortBy === "position") {
          elements = [...elements].sort((a, b) => {
            const ay = a.y as number, by2 = b.y as number;
            const ax2 = a.x as number, bx = b.x as number;
            return ay !== by2 ? ay - by2 : ax2 - bx;
          });
        } else if (sortBy === "position-x") {
          elements = [...elements].sort((a, b) => {
            const ax2 = a.x as number, bx = b.x as number;
            const ay = a.y as number, by2 = b.y as number;
            return ax2 !== bx ? ax2 - bx : ay - by2;
          });
        }

        // clickAfter / rightClickAfter / doubleClickAfter: find best matching element and interact
        const clickMode = clickAfter ? "c" : rightClickAfter ? "rc" : doubleClickAfter ? "dc" : null;
        const clickTarget = clickAfter ?? rightClickAfter ?? doubleClickAfter;
        let clickedElement: Record<string, unknown> | null = null;
        let clickWarning: string | undefined;
        let clickScreenChanged: boolean | undefined;
        let afterClickExtra: Array<{ type: "text"; text: string } | { type: "image"; data: string; mimeType: string }> = [];
        let actualClickX = 0, actualClickY = 0;
        if (clickMode && clickTarget) {
          if ([clickAfter, rightClickAfter, doubleClickAfter].filter(Boolean).length > 1) {
            return errorResult("Cannot combine clickAfter, rightClickAfter, and doubleClickAfter — choose one click mode.");
          }
          const needle = clickTarget.toLowerCase();
          let bestScore = Infinity;
          for (const el of elements) {
            const texts = [el.label, el.caption, el.nearbyText, el.axLabel]
              .filter(Boolean)
              .map((t) => (t as string).toLowerCase());
            for (const t of texts) {
              if (t.includes(needle)) {
                // Prefer exact matches and shorter labels (fewer extraneous chars)
                const score = t === needle ? 0 : t.length - needle.length;
                if (score < bestScore) {
                  bestScore = score;
                  clickedElement = el;
                }
                break; // found in this element, no need to check other text fields
              }
            }
          }
          if (clickedElement) {
            // Activate app first so clicks register on the right window
            if (app) await activateApp(app);
            // For doubleClick on icon elements: use top-third of bounds as icon center
            // (OmniParser bbox covers icon+label; icon is in the upper portion)
            actualClickX = clickedElement.x as number;
            actualClickY = clickedElement.y as number;
            if (clickMode === "dc" && clickedElement.type === "icon" && clickedElement.bounds) {
              const b = clickedElement.bounds as { x: number; y: number; width: number; height: number };
              actualClickX = Math.round(b.x + b.width / 2);
              actualClickY = Math.round(b.y + b.height * 0.3);
            }
            const beforeClickHash = verifyChange ? await captureScreenHash() : "";
            const clickResult = await execCommand("cliclick", [`${clickMode}:${actualClickX},${actualClickY}`]);
            if (clickResult.exitCode !== 0) {
              return errorResult(`screen_parse ${clickMode} click failed: ${clickResult.stderr}`);
            }
            if (waitAfterClick !== undefined) {
              await new Promise((r) => setTimeout(r, waitAfterClick));
            }
            if (verifyChange && beforeClickHash) {
              const afterClickHash = await captureScreenHash();
              clickScreenChanged = afterClickHash !== "" && afterClickHash !== beforeClickHash;
            }
            if (screenshotAfterClick) {
              afterClickExtra = await afterAction(undefined, true);
            }
          } else {
            clickWarning = `No element matching "${clickTarget}" found in parsed results (${elements.length} elements checked)`;
          }
        }

        // Apply pagination (after clickAfter so click searches full filtered set)
        const totalFiltered = elements.length;
        if (elemOffset !== undefined || elemLimit !== undefined) {
          const start = elemOffset ?? 0;
          elements = elements.slice(start, elemLimit !== undefined ? start + elemLimit : undefined);
        }
        const paginated = elemOffset !== undefined || elemLimit !== undefined;

        // Group by type for summary
        const textCount = elements.filter((e) => e.type === "text").length;
        const iconCount = elements.filter((e) => e.type === "icon").length;

        const output: Record<string, unknown> = {
          ...(tag ? { tag } : {}),
          elements,
          total: paginated ? elements.length : elements.length,
          ...(paginated ? { totalFiltered, offset: elemOffset ?? 0, ...(elemLimit ? { limit: elemLimit } : {}) } : {}),
          ...(paginated && totalFiltered > (elemOffset ?? 0) + elements.length ? { note: `Showing ${(elemOffset ?? 0) + 1}-${(elemOffset ?? 0) + elements.length} of ${totalFiltered}. Use offset:${(elemOffset ?? 0) + elements.length} for next page.` } : {}),
          textElements: textCount,
          iconElements: iconCount,
          elapsed: result.elapsed,
          screenSize: [screenW, screenH],
        };
        if (hasRegion) output.region = app ? { app, x, y, width, height } : { x, y, width, height };
        if (displayBounds) output.display = { number: display, ...displayBounds };
        if (filter !== "all" || textFilter) output.totalUnfiltered = totalBefore;
        if (clickedElement) output.clickedElement = {
          clickedAt: { x: actualClickX, y: actualClickY },
          label: clickedElement.label ?? clickedElement.caption ?? clickedElement.nearbyText ?? clickedElement.axLabel,
          ...(clickScreenChanged !== undefined ? { screenChanged: clickScreenChanged } : {}),
        };
        if (clickWarning) output.clickWarning = clickWarning;

        const content: Array<{ type: "text"; text: string } | { type: "image"; data: string; mimeType: string }> = [];
        // Include raw screenshot if requested (before annotated image for visual context)
        if (includeScreenshot) {
          content.push({ type: "image" as const, data: imageBase64, mimeType: "image/jpeg" });
        }
        // Always include the annotated image with bounding boxes
        if (result.annotatedImage) {
          content.push({ type: "image" as const, data: result.annotatedImage, mimeType: "image/png" });
        }
        // Include post-click screenshot after parse/annotated images so callers can verify the final UI state.
        content.push(...afterClickExtra);
        content.push({ type: "text" as const, text: JSON.stringify(output, null, 2) });
        return { content };
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        return errorResult(msg);
      } finally {
        await unlink(tmpFile).catch(() => {});
      }
    }
  );
}
