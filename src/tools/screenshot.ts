import { readFile, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import http from "node:http";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { execCommand } from "../utils/exec.js";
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

function ensureOmniParser(): Promise<void> {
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

// Cache logical screen dimensions (doesn't change during session)
let _cachedLogicalScreen: [number, number] | null = null;
async function getLogicalScreenSize(): Promise<[number, number]> {
  if (_cachedLogicalScreen) return _cachedLogicalScreen;
  const info = await execCommand("system_profiler", ["SPDisplaysDataType"], { timeout: 5000 });
  const m = info.stdout.match(/UI Looks like:\s*(\d+)\s*x\s*(\d+)/);
  _cachedLogicalScreen = m ? [parseInt(m[1], 10), parseInt(m[2], 10)] : [1728, 952];
  return _cachedLogicalScreen;
}

// Get display bounds by display number (1-based). Returns {x, y, width, height} in logical pixels.
// x,y is the display's origin in the global coordinate space.
async function getDisplayBounds(displayNum: number): Promise<{ x: number; y: number; width: number; height: number } | null> {
  const script = `
ObjC.import('AppKit');
var screens = $.NSScreen.screens;
var idx = ${displayNum - 1};
if (idx >= screens.count) { JSON.stringify(null); } else {
  var s = screens.objectAtIndex(idx);
  var f = s.frame;
  var mainH = $.NSScreen.screens.objectAtIndex(0).frame.size.height;
  JSON.stringify({x: f.origin.x, y: mainH - f.origin.y - f.size.height, width: f.size.width, height: f.size.height});
}`;
  const r = await execCommand("/usr/bin/osascript", ["-l", "JavaScript", "-e", script], { timeout: 5000 });
  if (r.exitCode !== 0) return null;
  try { return JSON.parse(r.stdout.trim()); } catch { return null; }
}

// Shared: focus app and get its window bounds
async function getAppWindowBounds(app: string, winIdx = 1): Promise<{ x: number; y: number; width: number; height: number } | null> {
  await execCommand("osascript", ["-e", `tell application ${JSON.stringify(app)} to activate`], { timeout: 3000 });
  await new Promise(r => setTimeout(r, 300)); // let window render
  const script = `tell application "System Events" to tell process ${JSON.stringify(app)} to get {position, size} of window ${winIdx}`;
  const r = await execCommand("osascript", ["-e", script], { timeout: 5000 });
  const nums = r.stdout.match(/-?\d+/g)?.map(Number);
  if (nums && nums.length >= 4) {
    return { x: nums[0], y: nums[1], width: nums[2], height: nums[3] };
  }
  return null;
}

function omniParserRequest(imageBase64: string, timeout: number): Promise<{ elements: Array<{ id: number; type: string; label: string; bbox: number[]; center: number[]; interactive?: boolean }>; imageSize: number[]; elapsed: number; annotatedImage?: string }> {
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
        x: z.number().optional().describe("Region capture: X origin (top-left)"),
        y: z.number().optional().describe("Region capture: Y origin (top-left)"),
        width: z.number().optional().describe("Region capture: width in pixels"),
        height: z.number().optional().describe("Region capture: height in pixels"),
        cursor: z.boolean().optional().describe("If true, include the mouse cursor in the screenshot. By default, cursor is hidden."),
        quality: z.number().int().min(1).max(100).optional()
          .describe("JPEG quality (1-100). Lower = smaller file, higher = better quality. Only applies to jpg format. Default: system default (~75)."),
        grayscale: z.boolean().optional()
          .describe("If true, convert to grayscale. Reduces file size when color information isn't needed."),
        delay: z.number().optional().describe("Milliseconds to wait before capturing. Useful for animations/transitions to complete."),
        tag: z.string().optional().describe("Label for this screenshot (e.g. 'before', 'after', 'step-3'). Included in response text for identification in multi-screenshot workflows."),
      }),
    },
    async ({ format, maxWidth, app, window: windowIndex, display, x, y, width, height, cursor, quality, grayscale, delay, tag }) => {
      const ext = format === "png" ? "png" : "jpg";
      const tmpFile = join(tmpdir(), `macwright-screenshot-${Date.now()}.${ext}`);
      try {
        // Wake display if sleeping to avoid black screenshot
        await execCommand("caffeinate", ["-u", "-t", "1"], { timeout: 3000 });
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
        if (result.exitCode !== 0) {
          return {
            content: [
              { type: "text", text: `Screenshot failed: ${result.stderr}` },
            ],
            isError: true,
          };
        }
        // Downscale if image is wider than maxWidth (default 1280px, 0 to disable)
        if (maxWidth && maxWidth > 0) {
          // Check current width first to avoid upscaling
          const info = await execCommand(
            "/usr/bin/sips",
            ["-g", "pixelWidth", tmpFile],
            { timeout: 5000 }
          );
          const widthMatch = info.stdout.match(/pixelWidth:\s*(\d+)/);
          const currentWidth = widthMatch ? parseInt(widthMatch[1], 10) : 0;
          if (currentWidth > maxWidth) {
            await execCommand(
              "/usr/bin/sips",
              ["--resampleWidth", String(maxWidth), tmpFile],
              { timeout: 10000 }
            );
          }
        }

        // Apply JPEG quality if specified
        if (quality && ext === "jpg") {
          await execCommand("/usr/bin/sips", ["-s", "formatOptions", String(quality), tmpFile], { timeout: 5000 });
        }

        // Convert to grayscale if requested (sips color profile approach)
        if (grayscale) {
          await execCommand("/usr/bin/sips", ["-m", "/System/Library/ColorSync/Profiles/Generic Gray Gamma 2.2 Profile.icc", tmpFile], { timeout: 5000 });
        }

        // Get final dimensions for reporting
        let dimStr = "";
        let imgWidth = 0;
        try {
          const dimInfo = await execCommand(
            "/usr/bin/sips",
            ["-g", "pixelWidth", "-g", "pixelHeight", tmpFile],
            { timeout: 3000 }
          );
          const wm = dimInfo.stdout.match(/pixelWidth:\s*(\d+)/);
          const hm = dimInfo.stdout.match(/pixelHeight:\s*(\d+)/);
          if (wm && hm) {
            imgWidth = parseInt(wm[1], 10);
            dimStr = ` ${wm[1]}×${hm[1]}`;
          }
        } catch { /* ignore */ }

        // Compute scale factor for coordinate conversion
        let scaleNote = "";
        if (!appBounds && imgWidth > 0) {
          try {
            const screenR = await execCommand("/usr/bin/osascript", ["-l", "JavaScript", "-e",
              `ObjC.import('AppKit');$.NSScreen.mainScreen.frame.size.width`
            ], { timeout: 2000 });
            if (screenR.exitCode === 0) {
              const screenW = parseFloat(screenR.stdout.trim());
              if (screenW > 0 && imgWidth !== screenW) {
                const scale = (screenW / imgWidth).toFixed(3);
                scaleNote = `. To click: screen_x = screenshot_x × ${scale}, screen_y = screenshot_y × ${scale}`;
              }
            }
          } catch { /* ignore */ }
        }

        const imageBuffer = await readFile(tmpFile);
        const base64String = imageBuffer.toString("base64");
        const mimeType = format === "png" ? "image/png" : "image/jpeg";
        const sizeKB = Math.round(imageBuffer.length / 1024);
        // Check if screen is locked (screenshot will show lock screen, not app)
        const lockWarning = await isScreenLocked()
          ? "\n⚠️ Screen is LOCKED — this shows the lock screen, not the active app. Native clicks/keystrokes will go to the lock screen. JS-based Safari tools still work."
          : "";
        return {
          content: [
            { type: "image", data: base64String, mimeType },
            { type: "text", text: `${tag ? `[${tag}] ` : ""}Screenshot captured (${sizeKB}KB ${ext}${dimStr})${display && !appBounds && x === undefined ? ` — display ${display}` : ""}${appBounds ? ` — app window at (${appBounds.x},${appBounds.y}) ${appBounds.width}×${appBounds.height}. To click: screen_x = ${appBounds.x} + screenshot_x × ${appBounds.width}/image_width, screen_y = ${appBounds.y} + screenshot_y × ${appBounds.height}/image_height` : scaleNote}${lockWarning}` },
          ],
        };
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
        "Use 'app' param to auto-capture a specific app's window (avoids edge-bleed from other windows). " +
        "Use 'text' filter to search across labels, captions, and nearbyText. Use minTextLength to filter OCR noise.",
      inputSchema: z.object({
        app: z.string().optional().describe("App name to capture (e.g. 'System Settings'). Auto-detects window bounds — no manual x/y/width/height needed."),
        window: z.number().int().min(1).optional()
          .describe("Window index (1-based) when used with 'app'. Defaults to 1 (frontmost)."),
        display: z.number().int().min(1).optional()
          .describe("Display number to capture (1=main, 2=secondary, etc.). Returned coordinates are absolute screen coordinates. Use get_screen_size to see available displays. Ignored if app or region params are set."),
        x: z.number().optional().describe("Region capture: X origin (top-left) in screen pixels"),
        y: z.number().optional().describe("Region capture: Y origin (top-left) in screen pixels"),
        width: z.number().optional().describe("Region capture: width in pixels"),
        height: z.number().optional().describe("Region capture: height in pixels"),
        filter: z.enum(["all", "text", "icon", "interactive"]).optional().default("all")
          .describe("Filter elements: 'text' (OCR only), 'icon' (visual only), 'interactive' (clickable icons), 'all' (default)"),
        text: z.string().optional().describe("Filter elements by label text (case-insensitive substring match). Searches OCR labels, icon captions, and nearby text."),
        minTextLength: z.number().optional().describe("Minimum character length for OCR text elements. Filters short garbage fragments (e.g. minTextLength:3 removes 'ne', 'Sc'). Default: no filter."),
        screenshot: z.boolean().optional().describe("If true, include the captured screenshot alongside parsed elements for visual context."),
        tag: z.string().optional().describe("Label for this parse result (e.g. 'before', 'after', 'step-3'). Included in output for identification in multi-parse workflows."),
        timeout: z.number().optional().default(60000).describe("Max wait time for OmniParser in ms (default 60s)"),
      }),
    },
    async ({ app, window: windowIndex, display, x, y, width, height, filter, text: textFilter, minTextLength, screenshot: includeScreenshot, tag, timeout }) => {
      const tmpFile = join(tmpdir(), `macwright-omni-${Date.now()}.jpg`);
      try {
        // Wake display
        await execCommand("caffeinate", ["-u", "-t", "1"], { timeout: 3000 });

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
          return { content: [{ type: "text" as const, text: `Screenshot failed: ${capResult.stderr}` }], isError: true };
        }

        // Get logical screen size (cached) — used for main display
        const [screenW, screenH] = await getLogicalScreenSize();

        // For multi-display, get target display bounds for coordinate mapping
        let displayBounds: { x: number; y: number; width: number; height: number } | null = null;
        if (display && !hasRegion && !app) {
          displayBounds = await getDisplayBounds(display);
        }

        // Read and base64 encode
        const imageBuffer = await readFile(tmpFile);
        const imageBase64 = imageBuffer.toString("base64");

        // Ensure OmniParser is running
        await ensureOmniParser();

        // Send to OmniParser
        const result = await omniParserRequest(imageBase64, timeout);

        // Convert ratio coordinates to screen pixels
        // When display is specified, use that display's bounds for coordinate mapping
        const regionX = hasRegion ? x! : (displayBounds?.x ?? 0);
        const regionY = hasRegion ? y! : (displayBounds?.y ?? 0);
        const regionW = hasRegion ? width! : (displayBounds?.width ?? screenW);
        const regionH = hasRegion ? height! : (displayBounds?.height ?? screenH);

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
            return (label && label.includes(textFilterLower)) ||
              (caption && caption.includes(textFilterLower)) ||
              (nearby && nearby.includes(textFilterLower));
          });
        }

        // Group by type for summary
        const textCount = elements.filter((e) => e.type === "text").length;
        const iconCount = elements.filter((e) => e.type === "icon").length;

        const output: Record<string, unknown> = {
          ...(tag ? { tag } : {}),
          elements,
          total: elements.length,
          textElements: textCount,
          iconElements: iconCount,
          elapsed: result.elapsed,
          screenSize: [screenW, screenH],
        };
        if (hasRegion) output.region = app ? { app, x, y, width, height } : { x, y, width, height };
        if (displayBounds) output.display = { number: display, ...displayBounds };
        if (filter !== "all" || textFilter) output.totalUnfiltered = totalBefore;

        const content: Array<{ type: "text"; text: string } | { type: "image"; data: string; mimeType: string }> = [];
        // Always include the annotated image with bounding boxes
        if (result.annotatedImage) {
          content.push({ type: "image" as const, data: result.annotatedImage, mimeType: "image/png" });
        }
        content.push({ type: "text" as const, text: JSON.stringify(output, null, 2) });
        return { content };
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        return { content: [{ type: "text" as const, text: msg }], isError: true };
      } finally {
        await unlink(tmpFile).catch(() => {});
      }
    }
  );
}
