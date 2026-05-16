import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { execCommand, activateApp, resolveWindowRelative, formatModifiers, textResult, errorResult, getWindowBounds, buildCliclickArgs, getAllDisplayBounds, getScreenshotScale, type DisplayBounds } from "../utils/exec.js";
import { afterAction, afterActionSchema, captureScreenHash } from "../utils/capture.js";
import { buildAXFindScript, buildAXFindAllScript, buildAXProcessLine, axRetryLoop, resolveWindowTitle, pollAXConfirmText, pollAXConfirmGoneText } from "./window/ax-helpers.js";
import { buildPressKeyAS } from "./window/native-ui.js";

function coordWarning(x: number, y: number, displays: DisplayBounds[]): string {
  for (const d of displays) {
    if (x >= d.x && y >= d.y && x <= d.x + d.width && y <= d.y + d.height) {
      return "";
    }
  }
  const main = displays[0];
  return ` (WARNING: coords outside all displays — main is ${main.width}×${main.height}. If using screenshot pixel coords, pass screenshotCoords:true to auto-scale.)`;
}

const modifiersSchema = z.array(z.enum(["cmd", "ctrl", "alt", "shift", "fn"])).optional()
  .describe("Modifier keys to hold while clicking (e.g. ['cmd'] for Cmd-click, ['shift'] for Shift-click)");
const appSchema = z.string().optional()
  .describe("App to click in. If provided, activates this app first to ensure it's frontmost.");

// Read current mouse position from cliclick
async function readMousePos(): Promise<[number, number] | null> {
  const r = await execCommand("cliclick", ["p:"]);
  if (r.exitCode !== 0) return null;
  const m = r.stdout.match(/(\d+),(\d+)/);
  return m ? [parseInt(m[1], 10), parseInt(m[2], 10)] : null;
}

// Shared AX hit-test: identify element at screen coordinates
type AXHitInfo = { app?: string; role?: string; title?: string; value?: string; description?: string; help?: string };
async function axHitTest(x: number, y: number): Promise<AXHitInfo | null> {
  try {
    const script = `ObjC.import('AppKit');ObjC.import('ApplicationServices');` +
      `function attr(el,name){var r=Ref();var err=$.AXUIElementCopyAttributeValue(el,name,r);` +
      `if(err!==0||r[0]===undefined||r[0]===null)return undefined;` +
      `var v=ObjC.unwrap(r[0]);` +
      `if(v===null||v===undefined)return undefined;` +
      `if(typeof v==='string'||typeof v==='number'||typeof v==='boolean')return String(v);` +
      `if(v.js!==undefined&&(typeof v.js==='string'||typeof v.js==='number'||typeof v.js==='boolean'))return String(v.js);` +
      `return undefined;}` +
      `var el=$.AXUIElementCreateSystemWide();var ref=Ref();` +
      `$.AXUIElementCopyElementAtPosition(el,${x},${y},ref);` +
      `var hit=ref[0];if(hit){var pid=Ref();$.AXUIElementGetPid(hit,pid);` +
      `var app=$.NSRunningApplication.runningApplicationWithProcessIdentifier(pid[0]);` +
      `var o={app:app.localizedName.js};` +
      `var role=attr(hit,$.kAXRoleAttribute);if(role)o.role=role;` +
      `var title=attr(hit,$.kAXTitleAttribute);if(title)o.title=title;` +
      `var value=attr(hit,$.kAXValueAttribute);if(value)o.value=value;` +
      `var desc=attr(hit,'AXDescription');if(desc)o.description=desc;` +
      `var help=attr(hit,'AXHelp');if(help)o.help=help;` +
      `JSON.stringify(o)}else{'null'}`;
    const r = await execCommand("/usr/bin/osascript", ["-l", "JavaScript", "-e", script], { timeout: 3000 });
    if (r.exitCode === 0 && r.stdout.trim() !== "null") return JSON.parse(r.stdout.trim());
  } catch { /* ignore */ }
  return null;
}

// Shared handler for simple click variants (double_click, right_click, triple_click)
async function simpleClickHandler(
  cmd: string, label: string,
  rawX: number, rawY: number, windowRelative: boolean | undefined,
  modifiers: string[] | undefined, app: string | undefined,
  wait: number | undefined, screenshot: boolean | undefined,
  screenshotCoords?: boolean,
  verifyChange?: boolean,
  windowIndex?: number,
  confirmText?: string, confirmTextTimeout?: number,
  confirmGoneText?: string, confirmGoneTextTimeout?: number,
  confirmApp?: string,
) {
  if (windowRelative && !app) {
    return errorResult("windowRelative requires app — x/y are interpreted relative to the app window's top-left corner. Without app, there is no window to resolve against and the coordinates would be treated as absolute screen coords.");
  }
  const scBeforeHash = verifyChange ? await captureScreenHash() : "";
  // Parallelize independent lookups: activate, resolve coords, display bounds, window bounds (if window screenshot)
  const [appWarn, [rx, ry], displays, wb] = await Promise.all([
    activateApp(app),
    resolveWindowRelative(rawX, rawY, app, windowRelative),
    getAllDisplayBounds(),
    (screenshotCoords && app) ? getWindowBounds(app, windowIndex ?? 1) : Promise.resolve(null),
  ]);
  let x = rx, y = ry;
  if (screenshotCoords) {
    if (wb) {
      // Window screenshot: scale ss_px to screen coords using window dimensions
      const scale = wb.width / 1280;
      x = Math.round(wb.x + rawX * scale);
      y = Math.round(wb.y + rawY * scale);
    } else {
      const scale = getScreenshotScale(displays);
      x = Math.round(rawX * scale);
      y = Math.round(rawY * scale);
    }
  }
  const args = buildCliclickArgs(`${cmd}:${x},${y}`, modifiers);
  const result = await execCommand("cliclick", args);
  if (result.exitCode !== 0) return errorResult(`${label} failed: ${result.stderr}${appWarn}`);
  const extra = await afterAction(wait, screenshot);
  const warn = coordWarning(x, y, displays);
  const modStr = formatModifiers(modifiers);
  let scChangeNote = "";
  if (verifyChange && scBeforeHash) {
    await new Promise(r => setTimeout(r, 300));
    const afterHash = await captureScreenHash();
    scChangeNote = ` screenChanged:${afterHash !== "" && afterHash !== scBeforeHash}`;
  }
  const scConfirmInfo = confirmText !== undefined
    ? await pollAXConfirmText(confirmText, { app: confirmApp ?? app, timeoutMs: confirmTextTimeout })
    : undefined;
  const scConfirmGoneInfo = confirmGoneText !== undefined
    ? await pollAXConfirmGoneText(confirmGoneText, { app: confirmApp ?? app, timeoutMs: confirmGoneTextTimeout })
    : undefined;
  const scConfirmNote = scConfirmInfo ? `\nconfirmText: ${JSON.stringify(scConfirmInfo)}` : "";
  const scConfirmGoneNote = scConfirmGoneInfo ? `\nconfirmGoneText: ${JSON.stringify(scConfirmGoneInfo)}` : "";
  return textResult(`${label} at (${x}, ${y})${modStr}${scChangeNote}${scConfirmNote}${scConfirmGoneNote}${warn}${appWarn}`, ...extra);
}

export function registerMouseTools(server: McpServer) {
  server.registerTool(
    "click",
    {
      title: "Click",
      description:
        "Perform a left mouse click at the specified screen coordinates (x, y). Coordinates are in LOGICAL screen pixels (not screenshot pixels). " +
        "Use screenshotCoords:true to pass screenshot pixel coordinates directly — they will be automatically scaled to screen coordinates. " +
        "Use modifiers for Cmd-click (select multiple items), Shift-click (extend selection), etc.",
      inputSchema: z.object({
        x: z.number().describe("X coordinate in screen pixels (or screenshot pixels if screenshotCoords:true)"),
        y: z.number().describe("Y coordinate in screen pixels (or screenshot pixels if screenshotCoords:true)"),
        screenshotCoords: z.boolean().optional()
          .describe("If true, x/y are in screenshot pixel space and will be automatically scaled to screen coordinates. When 'app' is also set, uses window-based scaling (screen_x = window.x + ss_x × window.width/1280) — just pass screenshot pixel coords from a screenshot(app:...) result directly without manual math. Without 'app', uses global display scale factor."),
        windowRelative: z.boolean().optional()
          .describe("If true with 'app', x/y are relative to the app window's top-left corner instead of absolute screen coordinates. Useful when working with known positions within a specific app window."),
        hitTest: z.boolean().optional()
          .describe("If true, verify the click target by doing an AX hit-test at the coordinates. Reports what app/element is at that position."),
        holdDuration: z.number().int().min(100).max(5000).optional()
          .describe("Hold mouse button for this many ms before releasing. Triggers long-press/force-click menus in Dock, toolbar items, etc. Uses mousedown-wait-mouseup pattern."),
        count: z.number().int().min(1).max(100).optional()
          .describe("Click this many times. Useful for stepper buttons, increment/decrement controls. Default: 1."),
        interval: z.number().int().min(10).max(2000).optional()
          .describe("Delay in ms between repeated clicks when count > 1. Default 100ms. Use lower (30-50ms) for fast steppers, higher (200-500ms) for controls that need processing time."),
        modifiers: modifiersSchema,
        app: appSchema,
        window: z.number().int().min(1).optional()
          .describe("Window index (1-based) to use for screenshotCoords scaling. When screenshotCoords:true and app is set, uses this window's bounds for the screenshot→screen coordinate transform. Default: 1 (frontmost window). Use when the screenshot was taken of a non-frontmost window (e.g. window:2)."),
        verifyChange: z.boolean().optional()
          .describe("If true, captures a screen hash before and after the click to detect whether the UI changed. Returns screenChanged:bool in result. Adds ~400ms overhead."),
        confirmText: z.string().optional()
          .describe("After clicking, poll the AX tree until this text APPEARS (or timeout). Returns confirmText:{confirmed,confirmedAfterMs?,confirmedText?,confirmedAt?}. Useful after clicking a button to verify the resulting state (e.g. 'Saved', 'Loading...', a new dialog)."),
        confirmTextTimeout: z.number().int().min(100).optional()
          .describe("Max ms to wait for confirmText to appear (default 3000). Requires confirmText."),
        confirmGoneText: z.string().optional()
          .describe("After clicking, poll the AX tree until this text DISAPPEARS (or timeout). Returns confirmGoneText:{confirmGone,confirmGoneAfterMs?}. Useful for confirming a dialog dismissed or content removed."),
        confirmGoneTextTimeout: z.number().int().min(100).optional()
          .describe("Max ms to wait for confirmGoneText to disappear (default 3000). Requires confirmGoneText."),
        confirmApp: z.string().optional()
          .describe("App to poll AX tree in for confirmText/confirmGoneText. Defaults to the same 'app' as the click target. Use when clicking in one app triggers a UI change in a different app."),
        ...afterActionSchema,
      }),
    },
    async ({ x: rawX, y: rawY, screenshotCoords, windowRelative, hitTest, holdDuration, count: clickCount, interval, modifiers, app, window: clickWindowIndex, verifyChange, confirmText: clickConfirmText, confirmTextTimeout: clickConfirmTextTimeout, confirmGoneText: clickConfirmGoneText, confirmGoneTextTimeout: clickConfirmGoneTextTimeout, confirmApp: clickConfirmApp, wait, screenshot }) => {
      if (screenshotCoords && windowRelative) {
        return errorResult("Cannot combine screenshotCoords with windowRelative — they are mutually exclusive coordinate modes.");
      }
      if (windowRelative && !app) {
        return errorResult("windowRelative requires app — x/y are interpreted relative to the app window's top-left corner. Without app, there is no window to resolve against and the coordinates would be treated as absolute screen coords.");
      }
      if (holdDuration && (clickCount ?? 1) > 1) {
        return errorResult("Cannot combine holdDuration with count > 1 — holdDuration is for long-press, count is for rapid repeated clicks.");
      }
      if (interval !== undefined && (clickCount ?? 1) <= 1) {
        return errorResult("interval requires count > 1 — it controls delay between repeated clicks.");
      }
      if (clickConfirmTextTimeout !== undefined && clickConfirmText === undefined) {
        return errorResult("confirmTextTimeout requires confirmText.");
      }
      if (clickConfirmGoneTextTimeout !== undefined && clickConfirmGoneText === undefined) {
        return errorResult("confirmGoneTextTimeout requires confirmGoneText.");
      }
      // verifyChange: capture screen hash before click
      const clickBeforeHash = verifyChange ? await captureScreenHash() : "";
      const [appWarn, [rx, ry], displays, wb] = await Promise.all([
        activateApp(app),
        resolveWindowRelative(rawX, rawY, app, windowRelative),
        getAllDisplayBounds(),
        (screenshotCoords && app) ? getWindowBounds(app, clickWindowIndex ?? 1) : Promise.resolve(null),
      ]);
      let x = rx, y = ry;
      if (screenshotCoords) {
        if (wb) {
          const scale = wb.width / 1280;
          x = Math.round(wb.x + rawX * scale);
          y = Math.round(wb.y + rawY * scale);
        } else {
          const scale = getScreenshotScale(displays);
          x = Math.round(rawX * scale);
          y = Math.round(rawY * scale);
        }
      }
      // Long-press: mousedown, wait, mouseup (instead of click)
      const clickCmd = holdDuration
        ? [`dd:${x},${y}`, `w:${holdDuration}`, `du:${x},${y}`]
        : [`c:${x},${y}`];
      const totalClicks = clickCount ?? 1;
      const clickInterval = interval ?? 100;
      // Batch repeated clicks into single cliclick call with w: delays
      if (totalClicks > 1) {
        const batchCmds: string[] = [];
        for (let ci = 0; ci < totalClicks; ci++) {
          if (ci > 0) batchCmds.push(`w:${clickInterval}`);
          batchCmds.push(...clickCmd);
        }
        const args = buildCliclickArgs(batchCmds, modifiers);
        const result = await execCommand("cliclick", args, { timeout: Math.max(5000, totalClicks * clickInterval + 2000) });
        if (result.exitCode !== 0) return errorResult(`Click failed: ${result.stderr}`);
      } else {
        const args = buildCliclickArgs(clickCmd, modifiers);
        const result = await execCommand("cliclick", args);
        if (result.exitCode !== 0) return errorResult(`Click failed: ${result.stderr}`);
      }
      // Parallelize: afterAction (wait+screenshot) + hitTest (both are read-only post-click queries)
      const [extra, hitData] = await Promise.all([
        afterAction(wait, screenshot),
        hitTest ? axHitTest(x, y) : Promise.resolve(null),
      ]);
      const warn = coordWarning(x, y, displays);
      const modStr = formatModifiers(modifiers);
      let hitInfo = "";
      if (hitData) {
        const label = hitData.title || hitData.description || hitData.value || "";
        hitInfo = ` — hit: ${hitData.role}${label ? ` "${label}"` : ""} in ${hitData.app}`;
      }
      let clickChangeNote = "";
      if (verifyChange && clickBeforeHash) {
        await new Promise(r => setTimeout(r, 300));
        const afterHash = await captureScreenHash();
        clickChangeNote = ` screenChanged:${afterHash !== "" && afterHash !== clickBeforeHash}`;
      }
      // confirmText: poll AX tree until specified text APPEARS after clicking
      const clickConfirmInfo = clickConfirmText !== undefined
        ? await pollAXConfirmText(clickConfirmText, { app: clickConfirmApp ?? app, timeoutMs: clickConfirmTextTimeout })
        : undefined;
      // confirmGoneText: poll AX tree until specified text DISAPPEARS after clicking
      const clickConfirmGoneInfo = clickConfirmGoneText !== undefined
        ? await pollAXConfirmGoneText(clickConfirmGoneText, { app: clickConfirmApp ?? app, timeoutMs: clickConfirmGoneTextTimeout })
        : undefined;
      const clickConfirmNote = clickConfirmInfo ? `\nconfirmText: ${JSON.stringify(clickConfirmInfo)}` : "";
      const clickConfirmGoneNote = clickConfirmGoneInfo ? `\nconfirmGoneText: ${JSON.stringify(clickConfirmGoneInfo)}` : "";
      return textResult(`Clicked${totalClicks > 1 ? ` ${totalClicks}x` : ""} at (${x}, ${y})${modStr}${hitInfo}${clickChangeNote}${clickConfirmNote}${clickConfirmGoneNote}${warn}${appWarn}`, ...extra);
    }
  );

  server.registerTool(
    "double_click",
    {
      title: "Double Click",
      description:
        "Perform a double left-click at the specified screen coordinates. Useful for opening files, selecting words, etc.",
      inputSchema: z.object({
        x: z.number().describe("X coordinate in screen pixels (or screenshot pixels if screenshotCoords:true)"),
        y: z.number().describe("Y coordinate in screen pixels (or screenshot pixels if screenshotCoords:true)"),
        screenshotCoords: z.boolean().optional()
          .describe("If true, x/y are in screenshot pixel space and will be automatically scaled to screen coordinates. With 'app', uses window-based scaling (screen_x = window.x + ss_x × window.width/1280)."),
        windowRelative: z.boolean().optional()
          .describe("If true with 'app', x/y are relative to the app window's top-left corner."),
        modifiers: modifiersSchema,
        app: appSchema,
        window: z.number().int().min(1).optional()
          .describe("Window index (1-based) for screenshotCoords scaling. Default: 1."),
        verifyChange: z.boolean().optional()
          .describe("If true, captures a screen hash before and after the double-click to detect whether the UI changed. Returns screenChanged:bool. Adds ~400ms overhead."),
        confirmText: z.string().optional()
          .describe("After double-clicking, poll AX tree until this text APPEARS. Returns {confirmed, confirmedAfterMs?}. Useful for verifying file opened or dialog appeared."),
        confirmTextTimeout: z.number().int().min(100).optional()
          .describe("Max ms to wait for confirmText (default 3000). Requires confirmText."),
        confirmGoneText: z.string().optional()
          .describe("After double-clicking, poll AX tree until this text DISAPPEARS. Returns {confirmGone, confirmGoneAfterMs?}."),
        confirmGoneTextTimeout: z.number().int().min(100).optional()
          .describe("Max ms to wait for confirmGoneText (default 3000). Requires confirmGoneText."),
        confirmApp: z.string().optional()
          .describe("App to poll AX tree in for confirmText/confirmGoneText. Defaults to the same 'app' as the click target."),
        ...afterActionSchema,
      }),
    },
    async ({ x, y, screenshotCoords, windowRelative, modifiers, app, window: dcWin, verifyChange, confirmText: dcConfirmText, confirmTextTimeout: dcConfirmTextTimeout, confirmGoneText: dcConfirmGoneText, confirmGoneTextTimeout: dcConfirmGoneTextTimeout, confirmApp: dcConfirmApp, wait, screenshot }) => {
      if (screenshotCoords && windowRelative) return errorResult("Cannot combine screenshotCoords with windowRelative.");
      if (dcConfirmTextTimeout !== undefined && dcConfirmText === undefined) return errorResult("confirmTextTimeout requires confirmText.");
      if (dcConfirmGoneTextTimeout !== undefined && dcConfirmGoneText === undefined) return errorResult("confirmGoneTextTimeout requires confirmGoneText.");
      return simpleClickHandler("dc", "Double-clicked", x, y, windowRelative, modifiers, app, wait, screenshot, screenshotCoords, verifyChange, dcWin, dcConfirmText, dcConfirmTextTimeout, dcConfirmGoneText, dcConfirmGoneTextTimeout, dcConfirmApp);
    }
  );

  server.registerTool(
    "right_click",
    {
      title: "Right Click",
      description:
        "Perform a right-click (context menu click) at the specified screen coordinates.",
      inputSchema: z.object({
        x: z.number().describe("X coordinate in screen pixels (or screenshot pixels if screenshotCoords:true)"),
        y: z.number().describe("Y coordinate in screen pixels (or screenshot pixels if screenshotCoords:true)"),
        screenshotCoords: z.boolean().optional()
          .describe("If true, x/y are in screenshot pixel space and will be automatically scaled to screen coordinates. With 'app', uses window-based scaling (screen_x = window.x + ss_x × window.width/1280)."),
        windowRelative: z.boolean().optional()
          .describe("If true with 'app', x/y are relative to the app window's top-left corner."),
        modifiers: modifiersSchema,
        app: appSchema,
        window: z.number().int().min(1).optional()
          .describe("Window index (1-based) for screenshotCoords scaling. Default: 1."),
        verifyChange: z.boolean().optional()
          .describe("If true, captures a screen hash before and after the right-click to detect whether the UI changed. Returns screenChanged:bool. Adds ~400ms overhead."),
        confirmText: z.string().optional()
          .describe("After right-clicking, poll AX tree until this text APPEARS. Returns {confirmed, confirmedAfterMs?}. Useful for verifying a context menu item appeared (e.g. 'Copy', 'Delete')."),
        confirmTextTimeout: z.number().int().min(100).optional()
          .describe("Max ms to wait for confirmText (default 3000). Requires confirmText."),
        confirmGoneText: z.string().optional()
          .describe("After right-clicking, poll AX tree until this text DISAPPEARS. Returns {confirmGone, confirmGoneAfterMs?}."),
        confirmGoneTextTimeout: z.number().int().min(100).optional()
          .describe("Max ms to wait for confirmGoneText (default 3000). Requires confirmGoneText."),
        confirmApp: z.string().optional()
          .describe("App to poll AX tree in for confirmText/confirmGoneText. Defaults to the same 'app' as the click target."),
        ...afterActionSchema,
      }),
    },
    async ({ x, y, screenshotCoords, windowRelative, modifiers, app, window: rcWin, verifyChange, confirmText: rcConfirmText, confirmTextTimeout: rcConfirmTextTimeout, confirmGoneText: rcConfirmGoneText, confirmGoneTextTimeout: rcConfirmGoneTextTimeout, confirmApp: rcConfirmApp, wait, screenshot }) => {
      if (screenshotCoords && windowRelative) return errorResult("Cannot combine screenshotCoords with windowRelative.");
      if (rcConfirmTextTimeout !== undefined && rcConfirmText === undefined) return errorResult("confirmTextTimeout requires confirmText.");
      if (rcConfirmGoneTextTimeout !== undefined && rcConfirmGoneText === undefined) return errorResult("confirmGoneTextTimeout requires confirmGoneText.");
      return simpleClickHandler("rc", "Right-clicked", x, y, windowRelative, modifiers, app, wait, screenshot, screenshotCoords, verifyChange, rcWin, rcConfirmText, rcConfirmTextTimeout, rcConfirmGoneText, rcConfirmGoneTextTimeout, rcConfirmApp);
    }
  );

  server.registerTool(
    "triple_click",
    {
      title: "Triple Click",
      description:
        "Perform a triple-click at the specified screen coordinates. Selects an entire line or paragraph in text editors and text fields.",
      inputSchema: z.object({
        x: z.number().describe("X coordinate in screen pixels (or screenshot pixels if screenshotCoords:true)"),
        y: z.number().describe("Y coordinate in screen pixels (or screenshot pixels if screenshotCoords:true)"),
        screenshotCoords: z.boolean().optional()
          .describe("If true, x/y are in screenshot pixel space and will be automatically scaled to screen coordinates. With 'app', uses window-based scaling (screen_x = window.x + ss_x × window.width/1280)."),
        windowRelative: z.boolean().optional()
          .describe("If true with 'app', x/y are relative to the app window's top-left corner."),
        modifiers: modifiersSchema,
        app: appSchema,
        window: z.number().int().min(1).optional()
          .describe("Window index (1-based) for screenshotCoords scaling. Default: 1."),
        verifyChange: z.boolean().optional()
          .describe("If true, captures a screen hash before and after the triple-click to detect whether the UI changed. Returns screenChanged:bool. Adds ~400ms overhead."),
        confirmText: z.string().optional()
          .describe("After triple-clicking, poll AX tree until this text APPEARS. Returns {confirmed, confirmedAfterMs?}."),
        confirmTextTimeout: z.number().int().min(100).optional()
          .describe("Max ms to wait for confirmText (default 3000). Requires confirmText."),
        confirmGoneText: z.string().optional()
          .describe("After triple-clicking, poll AX tree until this text DISAPPEARS. Returns {confirmGone, confirmGoneAfterMs?}."),
        confirmGoneTextTimeout: z.number().int().min(100).optional()
          .describe("Max ms to wait for confirmGoneText (default 3000). Requires confirmGoneText."),
        confirmApp: z.string().optional()
          .describe("App to poll AX tree in for confirmText/confirmGoneText. Defaults to the same 'app' as the click target."),
        ...afterActionSchema,
      }),
    },
    async ({ x, y, screenshotCoords, windowRelative, modifiers, app, window: tcWin, verifyChange, confirmText: tcConfirmText, confirmTextTimeout: tcConfirmTextTimeout, confirmGoneText: tcConfirmGoneText, confirmGoneTextTimeout: tcConfirmGoneTextTimeout, confirmApp: tcConfirmApp, wait, screenshot }) => {
      if (screenshotCoords && windowRelative) return errorResult("Cannot combine screenshotCoords with windowRelative.");
      if (tcConfirmTextTimeout !== undefined && tcConfirmText === undefined) return errorResult("confirmTextTimeout requires confirmText.");
      if (tcConfirmGoneTextTimeout !== undefined && tcConfirmGoneText === undefined) return errorResult("confirmGoneTextTimeout requires confirmGoneText.");
      return simpleClickHandler("tc", "Triple-clicked", x, y, windowRelative, modifiers, app, wait, screenshot, screenshotCoords, verifyChange, tcWin, tcConfirmText, tcConfirmTextTimeout, tcConfirmGoneText, tcConfirmGoneTextTimeout, tcConfirmApp);
    }
  );

  server.registerTool(
    "move_mouse",
    {
      title: "Move Mouse",
      description:
        "Move the mouse cursor to the specified screen coordinates without clicking. " +
        "Use dx/dy for relative movement from current position. " +
        "Use screenshotCoords:true to pass screenshot pixel coords for x/y (auto-scaled to screen coordinates).",
      inputSchema: z.object({
        x: z.number().optional().describe("Absolute X coordinate. Omit if using dx/dy."),
        y: z.number().optional().describe("Absolute Y coordinate. Omit if using dx/dy."),
        dx: z.number().optional().describe("Relative horizontal movement from current position. Positive = right."),
        dy: z.number().optional().describe("Relative vertical movement from current position. Positive = down."),
        steps: z.number().int().min(2).max(100).optional()
          .describe("Number of intermediate positions for smooth movement. Creates a linear path from current to target position. Useful for triggering hover detection in native apps. Each step has a small delay (duration/steps ms)."),
        duration: z.number().int().min(50).max(5000).optional()
          .describe("Total duration in ms for smooth movement when 'steps' is provided. Default 300ms."),
        windowRelative: z.boolean().optional()
          .describe("If true with 'app', x/y are relative to the app window's top-left corner."),
        screenshotCoords: z.boolean().optional()
          .describe("If true, x/y are in screenshot pixel coordinates (max 1280px wide) and will be auto-scaled to screen coordinates. Mutually exclusive with windowRelative."),
        verifyChange: z.boolean().optional()
          .describe("If true, captures a screen hash before and after moving the mouse to detect whether the UI changed (hover highlights, tooltip appearance, etc.). Returns screenChanged:bool in result. Adds ~400ms overhead."),
        window: z.number().int().min(1).optional()
          .describe("Window index (1-based) for screenshotCoords scaling. Default: 1."),
        app: appSchema,
        ...afterActionSchema,
      }),
    },
    async ({ x, y, dx, dy, steps, duration, windowRelative, screenshotCoords, verifyChange: moveVerifyChange, window: moveWindowIndex, app, wait, screenshot }) => {
      if (x === undefined && y === undefined && dx === undefined && dy === undefined) {
        return errorResult("Provide x/y (absolute) or dx/dy (relative) coordinates.");
      }
      if ((x !== undefined || y !== undefined) && (dx !== undefined || dy !== undefined)) {
        return errorResult("Cannot combine x/y (absolute) with dx/dy (relative). Use one or the other.");
      }
      if (screenshotCoords && windowRelative) {
        return errorResult("Cannot combine screenshotCoords with windowRelative — they are mutually exclusive coordinate modes.");
      }
      if (screenshotCoords && x === undefined) {
        return errorResult("screenshotCoords requires x/y — it scales absolute x/y coordinates from screenshot pixels to screen pixels. For relative movement, use dx/dy without screenshotCoords.");
      }
      if (windowRelative && !app) {
        return errorResult("windowRelative requires app — x/y are interpreted relative to the app window's top-left corner. Without app, there is no window to resolve against and the coordinates would be treated as absolute screen coords.");
      }
      if (duration !== undefined && !steps) {
        return errorResult("duration requires steps — it controls total time for smooth movement.");
      }
      const [appWarn, displays, wbMove, moveBeforeHash] = await Promise.all([
        activateApp(app),
        getAllDisplayBounds(),
        (screenshotCoords && app) ? getWindowBounds(app, moveWindowIndex ?? 1) : Promise.resolve(null),
        moveVerifyChange ? captureScreenHash() : Promise.resolve(""),
      ]);
      const [resolvedX, resolvedY] = await resolveWindowRelative(x ?? 0, y ?? 0, app, windowRelative && x !== undefined);
      let finalX = windowRelative && x !== undefined ? resolvedX : (x ?? 0);
      let finalY = windowRelative && y !== undefined ? resolvedY : (y ?? 0);
      if (screenshotCoords && x !== undefined) {
        if (wbMove) {
          const scale = wbMove.width / 1280;
          finalX = Math.round(wbMove.x + x * scale);
          finalY = Math.round(wbMove.y + (y ?? 0) * scale);
        } else {
          const scale = getScreenshotScale(displays);
          finalX = Math.round(x * scale);
          finalY = Math.round((y ?? 0) * scale);
        }
      }
      // Read current position once if needed for dx/dy or smooth movement
      const needsCurrentPos = (dx !== undefined || dy !== undefined) || (steps && steps >= 2);
      const currentPos = needsCurrentPos ? await readMousePos() : null;
      // Relative movement: compute target from current position + offsets
      if (dx !== undefined || dy !== undefined) {
        if (currentPos) { finalX = currentPos[0] + (dx ?? 0); finalY = currentPos[1] + (dy ?? 0); }
      }
      // Smooth movement: batch all interpolated positions into single cliclick call
      if (steps && steps >= 2) {
        let startX = currentPos?.[0] ?? finalX, startY = currentPos?.[1] ?? finalY;
        const stepDelay = Math.max(1, Math.floor((duration ?? 300) / steps));
        const cmds: string[] = [];
        for (let i = 1; i <= steps; i++) {
          const t = i / steps;
          const ix = Math.round(startX + (finalX - startX) * t);
          const iy = Math.round(startY + (finalY - startY) * t);
          cmds.push(`m:${ix},${iy}`);
          if (i < steps) cmds.push(`w:${stepDelay}`);
        }
        const smoothResult = await execCommand("cliclick", cmds, { timeout: Math.max(5000, (duration ?? 300) + 2000) });
        if (smoothResult.exitCode !== 0) return errorResult(`Move mouse failed: ${smoothResult.stderr}`);
      } else {
        const result = await execCommand("cliclick", [`m:${finalX},${finalY}`]);
        if (result.exitCode !== 0) return errorResult(`Move mouse failed: ${result.stderr}`);
      }
      const extra = await afterAction(wait, screenshot);
      let moveChangeNote = "";
      if (moveVerifyChange && moveBeforeHash) {
        await new Promise(r => setTimeout(r, 300));
        const afterHash = await captureScreenHash();
        moveChangeNote = ` screenChanged:${afterHash !== "" && afterHash !== moveBeforeHash}`;
      }
      const warn = coordWarning(finalX, finalY, displays);
      const relNote = (dx !== undefined || dy !== undefined) ? ` (relative: dx=${dx ?? 0}, dy=${dy ?? 0})` : "";
      const smoothNote = steps ? ` (smooth: ${steps} steps)` : "";
      return textResult(`Moved mouse to (${finalX}, ${finalY})${relNote}${smoothNote}${moveChangeNote}${warn}${appWarn}`, ...extra);
    }
  );

  server.registerTool(
    "drag",
    {
      title: "Drag",
      description:
        "Click and drag from one screen coordinate to another. Useful for moving windows, selecting text regions, drawing, etc. " +
        "Use screenshotCoords:true to pass screenshot pixel coords directly (auto-scaled to screen coordinates). " +
        "Use modifiers for Opt-drag (copy files in Finder), Cmd-drag (rearrange items), etc.",
      inputSchema: z.object({
        startX: z.number().describe("Starting X coordinate (screen pixels, or screenshot pixels if screenshotCoords:true)"),
        startY: z.number().describe("Starting Y coordinate"),
        endX: z.number().optional().describe("Ending X coordinate (absolute). Omit if using dx/dy."),
        endY: z.number().optional().describe("Ending Y coordinate (absolute). Omit if using dx/dy."),
        dx: z.number().optional().describe("Relative horizontal offset from startX (alternative to endX). Positive = right. Cannot be combined with screenshotCoords — use endX instead when using screenshotCoords."),
        dy: z.number().optional().describe("Relative vertical offset from startY (alternative to endY). Positive = down. Cannot be combined with screenshotCoords — use endY instead when using screenshotCoords."),
        screenshotCoords: z.boolean().optional()
          .describe("If true, startX/startY and endX/endY are in screenshot pixel space and will be automatically scaled to logical screen coordinates. Cannot be combined with dx/dy."),
        steps: z.number().int().min(2).max(50).optional()
          .describe("Number of intermediate mouse-move steps during drag. More steps = smoother drag. Useful for sliders, drawing, and drag-sensitive UIs. Default: instant (no intermediate steps)."),
        duration: z.number().int().min(50).max(5000).optional()
          .describe("Total drag duration in ms. Implies steps if not set (1 step per 30ms). Useful for apps that need a slow, realistic drag (e.g. Finder rearrange, slider fine-tuning)."),
        windowRelative: z.boolean().optional()
          .describe("If true with 'app', all coordinates are relative to the app window's top-left corner."),
        modifiers: modifiersSchema,
        app: appSchema,
        window: z.number().int().min(1).optional()
          .describe("Window index (1-based) for screenshotCoords scaling. Default: 1."),
        verifyChange: z.boolean().optional()
          .describe("If true, captures a screen hash before and after the drag to detect whether the UI changed. Returns screenChanged:bool. Adds ~400ms overhead."),
        confirmText: z.string().optional()
          .describe("After dragging, poll AX tree until this text APPEARS. Returns {confirmed, confirmedAfterMs?}. Useful for file moves: drag file to folder, confirm folder label shows '2 items'."),
        confirmTextTimeout: z.number().int().min(100).optional()
          .describe("Max ms to wait for confirmText (default 3000). Requires confirmText."),
        confirmGoneText: z.string().optional()
          .describe("After dragging, poll AX tree until this text DISAPPEARS. Returns {confirmGone, confirmGoneAfterMs?}. Useful after file moves: confirm source no longer shows the filename."),
        confirmGoneTextTimeout: z.number().int().min(100).optional()
          .describe("Max ms to wait for confirmGoneText (default 3000). Requires confirmGoneText."),
        confirmApp: z.string().optional()
          .describe("App to poll AX tree in for confirmText/confirmGoneText. Defaults to the same 'app' as the drag target. Use when dragging to a different app (e.g. drag file from Finder → drop into another app, confirm receipt in that app)."),
        ...afterActionSchema,
      }),
    },
    async ({ startX: rawStartX, startY: rawStartY, endX: rawEndX, endY: rawEndY, dx, dy, screenshotCoords, steps, duration, windowRelative, modifiers, app, window: dragWindowIndex, verifyChange, confirmText: dragConfirmText, confirmTextTimeout: dragConfirmTextTimeout, confirmGoneText: dragConfirmGoneText, confirmGoneTextTimeout: dragConfirmGoneTextTimeout, confirmApp: dragConfirmApp, wait, screenshot }) => {
      if (screenshotCoords && windowRelative) {
        return errorResult("Cannot combine screenshotCoords with windowRelative — they are mutually exclusive coordinate modes.");
      }
      if ((rawEndX !== undefined || rawEndY !== undefined) && (dx !== undefined || dy !== undefined)) {
        return errorResult("Cannot combine endX/endY (absolute) with dx/dy (relative). Use one or the other.");
      }
      if (rawEndX === undefined && rawEndY === undefined && dx === undefined && dy === undefined) {
        return errorResult("Provide endX/endY (absolute) or dx/dy (relative) for drag destination.");
      }
      if (windowRelative && !app) {
        return errorResult("windowRelative requires app — coordinates are interpreted relative to the app window's top-left corner. Without app, there is no window to resolve against and the coordinates would be treated as absolute screen coords.");
      }
      if (screenshotCoords && (dx !== undefined || dy !== undefined)) {
        return errorResult("Cannot combine screenshotCoords with dx/dy — screenshotCoords scales startX/Y and endX/Y from screenshot pixels to screen coordinates, but dx/dy offsets are not scaled and remain in screen pixels. This creates a mixed coordinate space where the start is scaled but the offset is raw. Use endX/endY instead of dx/dy when using screenshotCoords (both will be scaled correctly), or drop screenshotCoords and compute all coordinates in screen pixels.");
      }
      if (dragConfirmTextTimeout !== undefined && dragConfirmText === undefined) {
        return errorResult("confirmTextTimeout requires confirmText.");
      }
      if (dragConfirmGoneTextTimeout !== undefined && dragConfirmGoneText === undefined) {
        return errorResult("confirmGoneTextTimeout requires confirmGoneText.");
      }
      const dragBeforeHash = verifyChange ? await captureScreenHash() : "";
      const [appWarn, [rawResolvedStartX, rawResolvedStartY], displays, wbDrag] = await Promise.all([
        activateApp(app),
        resolveWindowRelative(rawStartX, rawStartY, app, windowRelative),
        getAllDisplayBounds(),
        (screenshotCoords && app) ? getWindowBounds(app, dragWindowIndex ?? 1) : Promise.resolve(null),
      ]);
      let startX = rawResolvedStartX, startY = rawResolvedStartY;
      let scaledEndX = rawEndX, scaledEndY = rawEndY;
      if (screenshotCoords) {
        if (wbDrag) {
          const scale = wbDrag.width / 1280;
          startX = Math.round(wbDrag.x + rawStartX * scale);
          startY = Math.round(wbDrag.y + rawStartY * scale);
          if (rawEndX !== undefined) scaledEndX = Math.round(wbDrag.x + rawEndX * scale);
          if (rawEndY !== undefined) scaledEndY = Math.round(wbDrag.y + rawEndY * scale);
        } else {
          const scale = getScreenshotScale(displays);
          startX = Math.round(rawStartX * scale);
          startY = Math.round(rawStartY * scale);
          if (rawEndX !== undefined) scaledEndX = Math.round(rawEndX * scale);
          if (rawEndY !== undefined) scaledEndY = Math.round(rawEndY * scale);
        }
      }
      // Resolve end coordinates from absolute or relative
      const winOffsetX = screenshotCoords ? 0 : (startX - rawStartX); // 0 if not windowRelative
      const winOffsetY = screenshotCoords ? 0 : (startY - rawStartY);
      const finalEndX = scaledEndX !== undefined ? (scaledEndX + winOffsetX) : (startX + (dx ?? 0));
      const finalEndY = scaledEndY !== undefined ? (scaledEndY + winOffsetY) : (startY + (dy ?? 0));
      // Auto-compute steps from duration if duration set but steps not
      const effectiveSteps = steps ?? (duration ? Math.max(2, Math.round(duration / 30)) : undefined);
      // Build drag commands: dd:start, [dm:mid...], du:end — then wrap with modifier kd:/ku:
      const dragCmds: string[] = [`dd:${startX},${startY}`];
      if (effectiveSteps && effectiveSteps > 1) {
        const delayMs = duration && effectiveSteps > 1 ? Math.round(duration / effectiveSteps) : 0;
        for (let i = 1; i < effectiveSteps; i++) {
          const t = i / effectiveSteps;
          const mx = Math.round(startX + (finalEndX - startX) * t);
          const my = Math.round(startY + (finalEndY - startY) * t);
          if (delayMs > 0) dragCmds.push(`w:${delayMs}`);
          dragCmds.push(`dm:${mx},${my}`);
        }
      }
      dragCmds.push(`du:${finalEndX},${finalEndY}`);
      const args = buildCliclickArgs(dragCmds, modifiers);
      const result = await execCommand("cliclick", args);
      if (result.exitCode !== 0) return errorResult(`Drag failed: ${result.stderr}`);
      const extra = await afterAction(wait, screenshot);
      const warn = coordWarning(startX, startY, displays) || coordWarning(finalEndX, finalEndY, displays);
      const modStr = formatModifiers(modifiers);
      let dragChangeNote = "";
      if (verifyChange && dragBeforeHash) {
        await new Promise(r => setTimeout(r, 300));
        const afterHash = await captureScreenHash();
        dragChangeNote = ` screenChanged:${afterHash !== "" && afterHash !== dragBeforeHash}`;
      }
      const dragConfirmInfo = dragConfirmText !== undefined
        ? await pollAXConfirmText(dragConfirmText, { app: dragConfirmApp ?? app, timeoutMs: dragConfirmTextTimeout })
        : undefined;
      const dragConfirmGoneInfo = dragConfirmGoneText !== undefined
        ? await pollAXConfirmGoneText(dragConfirmGoneText, { app: dragConfirmApp ?? app, timeoutMs: dragConfirmGoneTextTimeout })
        : undefined;
      const dragConfirmNote = dragConfirmInfo ? `\nconfirmText: ${JSON.stringify(dragConfirmInfo)}` : "";
      const dragConfirmGoneNote = dragConfirmGoneInfo ? `\nconfirmGoneText: ${JSON.stringify(dragConfirmGoneInfo)}` : "";
      return textResult(`Dragged from (${startX}, ${startY}) to (${finalEndX}, ${finalEndY})${modStr}${dragChangeNote}${dragConfirmNote}${dragConfirmGoneNote}${warn}${appWarn}`, ...extra);
    }
  );

  server.registerTool(
    "get_mouse_position",
    {
      title: "Get Mouse Position",
      description:
        "Get the current mouse cursor position as screen coordinates. Useful for calibrating coordinate systems and verifying where the cursor is. " +
        "Use 'app' to also get position relative to the app window (for use with windowRelative param on click tools).",
      inputSchema: z.object({
        app: z.string().optional()
          .describe("App name. If provided, also returns coordinates relative to the app window origin (windowX, windowY)."),
        screenshot: z.boolean().optional()
          .describe("If true, capture a screenshot showing current cursor position."),
      }),
    },
    async ({ app, screenshot }) => {
      const pos = await readMousePos();
      if (!pos) return errorResult("Failed to get mouse position");
      const [px, py] = pos;
      // Parallelize independent lookups: window bounds, display bounds, and AX hit-test
      const [wb, displays, axInfo] = await Promise.all([
        app ? getWindowBounds(app) : Promise.resolve(null),
        getAllDisplayBounds(),
        axHitTest(px, py),
      ]);
      const info: Record<string, unknown> = { x: px, y: py };
      if (wb) { info.windowX = px - wb.x; info.windowY = py - wb.y; }
      for (let di = 0; di < displays.length; di++) {
        const d = displays[di];
        if (px >= d.x && py >= d.y && px <= d.x + d.width && py <= d.y + d.height) {
          info.display = di + 1;
          break;
        }
      }
      if (axInfo) {
        if (axInfo.app) info.app = axInfo.app;
        if (axInfo.role) info.elementRole = axInfo.role;
        if (axInfo.title) info.elementTitle = axInfo.title;
        if (axInfo.value) info.elementValue = axInfo.value;
        if (axInfo.description) info.elementDescription = axInfo.description;
      }
      const extra = await afterAction(undefined, screenshot);
      return textResult(JSON.stringify(info), ...extra);
    }
  );

  server.registerTool(
    "hover_and_wait",
    {
      title: "Hover and Wait",
      description:
        "Move mouse to coordinates (or to an AX element by text label), wait for tooltip/popover to appear, then take a screenshot. " +
        "Useful for discovering tooltip text on native macOS UI elements (toolbar icons, status items, etc.). " +
        "Also useful for triggering hover states in native apps before reading with read_ui. " +
        "Pass 'text' + 'app' to hover over an element found via the accessibility tree (no need to know coordinates).",
      inputSchema: z.object({
        x: z.number().optional().describe("X coordinate in screen pixels (or screenshot pixels if screenshotCoords:true). Optional when 'text' is provided."),
        y: z.number().optional().describe("Y coordinate in screen pixels (or screenshot pixels if screenshotCoords:true). Optional when 'text' is provided."),
        text: z.string().optional()
          .describe("AX element label to hover over. If provided (with app), finds the element via accessibility tree and hovers over its center. Overrides x/y if element is found."),
        role: z.string().optional()
          .describe("AX role filter for text-based hover (e.g. 'button', 'menuitem'). Combined with text to narrow matches."),
        near: z.object({
          x: z.number().describe("X coordinate"),
          y: z.number().describe("Y coordinate"),
          radius: z.number().optional().describe("Max distance in pixels (default 300)."),
        }).optional()
          .describe("When multiple elements match 'text', pick the one closest to this screen coordinate. Requires text+app. Combine with screenshotCoords:true for screenshot pixel coords."),
        exact: z.boolean().optional()
          .describe("If true, text must match exactly. Default: substring match (consistent with ax_click). Pass exact:true to require a full-label match."),
        timeout: z.number().optional()
          .describe("Milliseconds to retry AX element lookup (for elements that take time to appear). Default: no retry."),
        screenshotCoords: z.boolean().optional()
          .describe("If true, x/y and near coordinates are in screenshot pixel space and will be automatically scaled to screen coordinates. With 'app', uses window-based scaling (screen_x = window.x + ss_x × window.width/1280)."),
        delay: z.number().optional().default(800).describe("Milliseconds to wait after hover for tooltip to appear. Default 800ms."),
        axRead: z.boolean().optional()
          .describe("If true, also read the AX element at hover position after waiting. Returns element role, title, and value alongside the screenshot."),
        thenClickText: z.string().optional()
          .describe("After hovering and waiting, click the AX element matching this text. Useful for hover-revealed menus, popovers, or tooltips with actionable buttons. Returns {thenClicked} in result."),
        thenClickExact: z.boolean().optional()
          .describe("If true, thenClickText uses exact match instead of substring."),
        thenClickTimeout: z.number().optional()
          .describe("Timeout in ms for thenClickText element lookup (default 2000ms)."),
        thenPressKeys: z.array(z.string()).optional()
          .describe("After hovering and waiting, press a sequence of named keys in order (80ms between each). E.g. thenPressKeys:['tab','return'] to navigate after hover-revealed focus. Cannot combine with thenClickText."),
        thenReadAttr: z.string().optional()
          .describe("After hovering and waiting, read the named AX attribute from the element at hover position via JXA hit-test. E.g. 'AXURL' for links, 'AXDocument' for file paths. Returns {thenReadAttr, thenReadAttrValue} in result."),
        confirmText: z.string().optional()
          .describe("After hovering and waiting, poll the AX tree until this text APPEARS — confirms the hover triggered an expected tooltip, popover, or menu. Returns confirmText:{confirmed:bool, confirmedAfterMs?:N} in result."),
        confirmTextTimeout: z.number().optional()
          .describe("Timeout in ms for confirmText polling (default 3000ms)."),
        confirmGoneText: z.string().optional()
          .describe("After hovering and waiting, poll the AX tree until this text DISAPPEARS — confirms the hover cleared a UI element. Inverse of confirmText. Returns confirmGoneText:{confirmGone:bool, confirmGoneAfterMs?:N} in result."),
        confirmGoneTextTimeout: z.number().optional()
          .describe("Timeout in ms for confirmGoneText polling (default 3000ms)."),
        confirmApp: z.string().optional()
          .describe("App to poll AX tree in for confirmText/confirmGoneText. Defaults to the same 'app' as the hover target. Use when hovering in one app triggers UI change in a different app."),
        verifyChange: z.boolean().optional()
          .describe("If true, captures a screen hash before and after hovering to detect whether the UI changed (tooltip appeared, element highlighted, etc.). Returns screenChanged:bool in result. Adds ~400ms overhead."),
        windowRelative: z.boolean().optional()
          .describe("If true with 'app', x/y are relative to the app window's top-left corner."),
        window: z.number().int().min(1).optional()
          .describe("Window index (1-based) to search for the element when using text+app lookup. Defaults to 1."),
        windowTitle: z.string().optional()
          .describe("Target window by title substring for text+app lookup. Cannot combine with window."),
        app: appSchema,
      }),
    },
    async ({ x: rawX, y: rawY, text: hoverText, role: hoverRole, near: hoverNear, exact: hoverExact, timeout: hoverTimeout, screenshotCoords, delay: hoverDelay, axRead, windowRelative, window: windowIndexRaw, windowTitle, app, thenClickText, thenClickExact, thenClickTimeout, thenPressKeys, thenReadAttr: hoverThenReadAttr, confirmText: hoverConfirmText, confirmTextTimeout: hoverConfirmTextTimeout, confirmGoneText: hoverConfirmGoneText, confirmGoneTextTimeout: hoverConfirmGoneTextTimeout, confirmApp: hoverConfirmApp, verifyChange: hoverVerifyChange }) => {
      if (!hoverText && rawX === undefined) return errorResult("Provide x/y coordinates or text (AX element label) to hover over.");
      if (hoverNear && !hoverText) return errorResult("near requires text — it disambiguates when multiple AX elements share the same label. Without text, near has no effect.");
      if (hoverNear && !app) return errorResult("near requires app — the AX element lookup needs the app name to find candidates.");
      if (thenPressKeys !== undefined && thenClickText !== undefined) {
        return errorResult("Cannot combine thenPressKeys and thenClickText — both are post-hover actions. Use one or the other.");
      }
      if (screenshotCoords && windowRelative) return errorResult("Cannot combine screenshotCoords with windowRelative.");
      if (windowRelative && !app) {
        return errorResult("windowRelative requires app — x/y are interpreted relative to the app window's top-left corner. Without app, there is no window to resolve against and the coordinates would be treated as absolute screen coords.");
      }
      if (hoverText && !app) return errorResult("text requires app — provide the app name so the AX element can be found.");
      if (hoverConfirmTextTimeout !== undefined && hoverConfirmText === undefined) {
        return errorResult("confirmTextTimeout requires confirmText — provide the text to wait for after hovering.");
      }
      if (hoverConfirmGoneTextTimeout !== undefined && hoverConfirmGoneText === undefined) {
        return errorResult("confirmGoneTextTimeout requires confirmGoneText — provide the text to wait for disappearance after hovering.");
      }
      if (windowIndexRaw !== undefined && windowTitle !== undefined) {
        return errorResult("Cannot combine window and windowTitle — both specify the target window. Use one or the other.");
      }
      let windowIndex = windowIndexRaw;
      if (windowTitle !== undefined) {
        const resolved = await resolveWindowTitle(app, windowTitle);
        if (resolved === null) return errorResult(`No window with title containing "${windowTitle}" found in ${app ?? "frontmost app"}.`);
        windowIndex = resolved;
      }

      // If text provided, find element via AX tree
      let hoverX = rawX ?? 0, hoverY = rawY ?? 0;
      let axFoundNote = "";
      if (hoverText && app) {
        const appWarmup = await activateApp(app);
        if (hoverNear) {
          // near: resolve coords (possibly scaled from screenshot), then find closest matching element
          let nearX = hoverNear.x, nearY = hoverNear.y;
          const nearRadius = hoverNear.radius ?? 300;
          if (screenshotCoords) {
            const wb = await getWindowBounds(app);
            if (wb) {
              const scale = wb.width / 1280;
              nearX = Math.round(wb.x + hoverNear.x * scale);
              nearY = Math.round(wb.y + hoverNear.y * scale);
            } else {
              const scale = getScreenshotScale(await getAllDisplayBounds());
              nearX = Math.round(hoverNear.x * scale);
              nearY = Math.round(hoverNear.y * scale);
            }
          }
          const allScript = buildAXFindAllScript({
            processLine: buildAXProcessLine(app),
            text: hoverText,
            roleFilter: hoverRole,
            window: windowIndex,
            exact: hoverExact === true,
            maxItems: 50,
          });
          const deadline = hoverTimeout ? Date.now() + hoverTimeout : 0;
          let bestLines: string[] | null = null;
          while (true) {
            const allResult = await execCommand("/usr/bin/osascript", ["-e", allScript], { timeout: 10000 });
            if (allResult.exitCode === 0 && allResult.stdout.trim() !== "NOTFOUND") {
              const tokens = allResult.stdout.split("M\n").filter(t => t.trim());
              let bestDist = Infinity;
              for (const token of tokens) {
                const tlines = token.split("\n");
                if (tlines.length < 9) continue;
                const cx = parseInt(tlines[1], 10), cy = parseInt(tlines[2], 10);
                if (isNaN(cx) || isNaN(cy)) continue;
                const dist = Math.sqrt((cx - nearX) ** 2 + (cy - nearY) ** 2);
                if (dist <= nearRadius && dist < bestDist) { bestDist = dist; bestLines = tlines; }
              }
              if (bestLines) break;
            }
            if (!deadline || Date.now() >= deadline) break;
            await new Promise(r => setTimeout(r, 500));
          }
          if (!bestLines) return errorResult(`No element matching "${hoverText}" found within ${nearRadius}px of (${nearX},${nearY}).`);
          const cx = parseInt(bestLines[1], 10), cy = parseInt(bestLines[2], 10);
          hoverX = cx; hoverY = cy;
          axFoundNote = appWarmup;
        } else {
          const findScript = buildAXFindScript({
            processLine: buildAXProcessLine(app),
            text: hoverText,
            exact: hoverExact === true,
            roleFilter: hoverRole,
            mode: "click",
            window: windowIndex,
          });
          const found = await axRetryLoop(findScript, "hover_and_wait", { text: hoverText, app, retryTimeout: hoverTimeout });
          if ("error" in found) return found.error;
          // Output: "FOUND\n<elText>\n<cx>\n<cy>\n..."
          const lines = found.output.split("\n");
          const cx = parseFloat(lines[2]);
          const cy = parseFloat(lines[3]);
          if (isNaN(cx) || isNaN(cy)) return errorResult(`Could not parse element coordinates for "${hoverText}".`);
          hoverX = cx;
          hoverY = cy;
          axFoundNote = appWarmup;
        }
      } else {
        const [appWarm, [rx, ry], displays, wbHover] = await Promise.all([
          activateApp(app),
          resolveWindowRelative(rawX!, rawY!, app, windowRelative),
          getAllDisplayBounds(),
          (screenshotCoords && app) ? getWindowBounds(app) : Promise.resolve(null),
        ]);
        axFoundNote = appWarm;
        hoverX = rx; hoverY = ry;
        if (screenshotCoords) {
          if (wbHover) {
            const scale = wbHover.width / 1280;
            hoverX = Math.round(wbHover.x + rawX! * scale);
            hoverY = Math.round(wbHover.y + rawY! * scale);
          } else {
            const scale = getScreenshotScale(displays);
            hoverX = Math.round(rawX! * scale);
            hoverY = Math.round(rawY! * scale);
          }
        }
      }

      const [displays, hoverBeforeHash] = await Promise.all([
        getAllDisplayBounds(),
        hoverVerifyChange ? captureScreenHash() : Promise.resolve(""),
      ]);
      const moveResult = await execCommand("cliclick", [`m:${hoverX},${hoverY}`]);
      if (moveResult.exitCode !== 0) return errorResult(`Hover failed: ${moveResult.stderr}${axFoundNote}`);

      // Wait for tooltip/popover to appear
      await new Promise(r => setTimeout(r, hoverDelay));

      // thenClickText: find and click an element that appeared after hovering
      let thenClicked: string | undefined;
      if (thenClickText !== undefined) {
        const thenClickScript = buildAXFindScript({
          processLine: buildAXProcessLine(app),
          text: thenClickText, exact: thenClickExact,
          mode: "click",
        });
        const thenClickR = await axRetryLoop(thenClickScript, "hover_and_wait:thenClickText", { text: thenClickText, app, retryTimeout: thenClickTimeout ?? 2000 });
        if ("error" in thenClickR) return thenClickR.error;
        const tcLines = thenClickR.output.trimEnd().split("\n");
        const tcCx = parseFloat(tcLines[2]), tcCy = parseFloat(tcLines[3]);
        if (!isNaN(tcCx) && !isNaN(tcCy)) {
          await execCommand("cliclick", [`c:${tcCx},${tcCy}`]);
          thenClicked = tcLines[1] || thenClickText;
        }
      }

      // thenPressKeys: press sequence of named keys after hovering
      let hoverThenPressedKeys: string[] | undefined;
      if (thenPressKeys !== undefined && thenPressKeys.length > 0) {
        await new Promise(r => setTimeout(r, 100));
        for (const key of thenPressKeys) {
          await execCommand("/usr/bin/osascript", ["-e", buildPressKeyAS(key, app ? `process ${JSON.stringify(app)}` : undefined)], { timeout: 3000 });
          await new Promise(r => setTimeout(r, 80));
        }
        hoverThenPressedKeys = thenPressKeys;
      }

      // thenReadAttr: read named AX attribute from hover position via JXA hit-test
      let hoverThenReadAttrValue: string | null | undefined;
      if (hoverThenReadAttr !== undefined) {
        const traName = JSON.stringify(hoverThenReadAttr);
        const traScript =
          `ObjC.import('ApplicationServices');` +
          `var s=$.AXUIElementCreateSystemWide();var r=Ref();` +
          `$.AXUIElementCopyElementAtPosition(s,${hoverX},${hoverY},r);` +
          `var h=r[0];if(!h){'NOEL'}else{` +
          `var vR=Ref();var c=$.AXUIElementCopyAttributeValue(h,${traName},vR);` +
          `if(c!==0){'ERR:'+c}else{var v=ObjC.unwrap(vR[0]);` +
          `v===null||v===undefined?'NULL':String(v)}}`;
        const traR = await execCommand("/usr/bin/osascript", ["-l", "JavaScript", "-e", traScript], { timeout: 3000 });
        const raw = traR.stdout.trim();
        hoverThenReadAttrValue = raw === "NULL" ? null : (raw.startsWith("ERR:") || raw === "NOEL") ? undefined : raw;
      }

      // confirmText: poll AX tree until specified text APPEARS after hovering
      const hoverConfirmInfo = hoverConfirmText !== undefined
        ? await pollAXConfirmText(hoverConfirmText, { app: hoverConfirmApp ?? app, timeoutMs: hoverConfirmTextTimeout })
        : undefined;

      // confirmGoneText: poll AX tree until specified text DISAPPEARS after hovering
      const hoverConfirmGoneInfo = hoverConfirmGoneText !== undefined
        ? await pollAXConfirmGoneText(hoverConfirmGoneText, { app: hoverConfirmApp ?? app, timeoutMs: hoverConfirmGoneTextTimeout })
        : undefined;

      // Parallelize: axHitTest (if requested) + screenshot (both are read-only post-hover queries)
      const [hitData, extra] = await Promise.all([
        axRead ? axHitTest(hoverX, hoverY) : Promise.resolve(null),
        afterAction(undefined, true),
      ]);
      const axInfo = hitData ? `\nElement: ${JSON.stringify(hitData)}` : "";
      let hoverChangeNote = "";
      if (hoverVerifyChange && hoverBeforeHash) {
        await new Promise(r => setTimeout(r, 300));
        const afterHash = await captureScreenHash();
        hoverChangeNote = ` screenChanged:${afterHash !== "" && afterHash !== hoverBeforeHash}`;
      }
      const warn = coordWarning(hoverX, hoverY, displays);
      const locDesc = hoverText ? `"${hoverText}" (${hoverX}, ${hoverY})` : `(${hoverX}, ${hoverY})`;
      const thenClickedNote = thenClicked ? `\nClicked: "${thenClicked}"` : "";
      const thenPressedNote = hoverThenPressedKeys ? `\nPressed keys: ${hoverThenPressedKeys.join(",")}` : "";
      const thenReadNote = hoverThenReadAttrValue !== undefined ? `\n${hoverThenReadAttr}: ${hoverThenReadAttrValue}` : "";
      const confirmNote = hoverConfirmInfo ? `\nconfirmText: ${JSON.stringify(hoverConfirmInfo)}` : "";
      const confirmGoneNote = hoverConfirmGoneInfo ? `\nconfirmGoneText: ${JSON.stringify(hoverConfirmGoneInfo)}` : "";
      return textResult(`Hovered at ${locDesc} and waited ${hoverDelay}ms${warn}${axInfo}${thenClickedNote}${thenPressedNote}${thenReadNote}${confirmNote}${confirmGoneNote}${hoverChangeNote}${axFoundNote}`, ...extra);
    }
  );

  server.registerTool(
    "inspect_element",
    {
      title: "Inspect Element at Coordinates",
      description:
        "Get detailed Accessibility info about the native UI element at specific screen coordinates. " +
        "Returns app name, element role, title, value, enabled state, position, size, center (cx/cy), and available actions. " +
        "cx/cy are ready-to-use center coordinates for click(). Useful for understanding what's at a specific point on screen before clicking.",
      inputSchema: z.object({
        x: z.number().describe("X coordinate in logical screen pixels (or screenshot pixels if screenshotCoords:true)"),
        y: z.number().describe("Y coordinate in logical screen pixels (or screenshot pixels if screenshotCoords:true)"),
        screenshotCoords: z.boolean().optional()
          .describe("If true, x/y are in screenshot pixel space and will be automatically scaled to screen coordinates. With 'app', uses window-based scaling (screen_x = window.x + ss_x × window.width/1280)."),
        parent: z.boolean().optional()
          .describe("If true, also walk up the AX parent hierarchy (up to 5 levels). Shows role+title of each ancestor. Useful for understanding element context."),
        children: z.boolean().optional()
          .describe("If true, show immediate AX children of the element (role, title, value). Useful for exploring container contents at a point."),
        allAttributes: z.boolean().optional()
          .describe("If true, dump ALL AX attribute names and values. Much more verbose but useful for debugging unusual elements."),
        app: z.string().optional()
          .describe("App to inspect in. If provided, activates this app first to ensure it's frontmost."),
        window: z.number().int().min(1).optional()
          .describe("Window index (1-based) for screenshotCoords scaling. Default: 1."),
        windowRelative: z.boolean().optional()
          .describe("If true and 'app' is provided, treat x/y as relative to the app window origin (0,0 = top-left of window)."),
        screenshot: z.boolean().optional()
          .describe("If true, capture a screenshot alongside the element info."),
      }),
    },
    async ({ x: rawX, y: rawY, screenshotCoords, parent, children, allAttributes, app, window: inspectWindowIndex, windowRelative, screenshot }) => {
      if (screenshotCoords && windowRelative) return errorResult("Cannot combine screenshotCoords with windowRelative.");
      if (windowRelative && !app) {
        return errorResult("windowRelative requires app — x/y are interpreted relative to the app window's top-left corner. Without app, there is no window to resolve against and the coordinates would be treated as absolute screen coords.");
      }
      const [appWarn, [rx, ry], displays, wbInspect] = await Promise.all([
        activateApp(app),
        resolveWindowRelative(rawX, rawY, app, windowRelative),
        screenshotCoords ? getAllDisplayBounds() : Promise.resolve([] as DisplayBounds[]),
        (screenshotCoords && app) ? getWindowBounds(app, inspectWindowIndex ?? 1) : Promise.resolve(null),
      ]);
      let x = rx, y = ry;
      if (screenshotCoords) {
        if (wbInspect) {
          const scale = wbInspect.width / 1280;
          x = Math.round(wbInspect.x + rawX * scale);
          y = Math.round(wbInspect.y + rawY * scale);
        } else if (displays.length > 0) {
          const scale = getScreenshotScale(displays);
          x = Math.round(rawX * scale);
          y = Math.round(rawY * scale);
        }
      }
      const axScript = `ObjC.import('AppKit');ObjC.import('ApplicationServices');` +
        `var el=$.AXUIElementCreateSystemWide();var ref=Ref();` +
        `$.AXUIElementCopyElementAtPosition(el,${x},${y},ref);` +
        `var hit=ref[0];if(!hit){JSON.stringify({error:'no element'})}else{` +
        `var pid=Ref();$.AXUIElementGetPid(hit,pid);` +
        `var app=$.NSRunningApplication.runningApplicationWithProcessIdentifier(pid[0]);` +
        `var o={app:app.localizedName.js};` +
        `var attrs=['AXRole','AXTitle','AXValue','AXDescription','AXEnabled','AXPosition','AXSize','AXSubrole','AXRoleDescription','AXPlaceholderValue','AXSelectedText','AXNumberOfCharacters'];` +
        `for(var i=0;i<attrs.length;i++){try{var r=Ref();$.AXUIElementCopyAttributeValue(hit,attrs[i],r);` +
        `var v=ObjC.unwrap(r[0]);if(v!==null&&v!==undefined){` +
        `if(attrs[i]==='AXPosition'){v={_:ObjC.unwrap($.NSStringFromCGPoint?$.NSStringFromCGPoint(v):String(v))}}` +
        `if(attrs[i]==='AXSize'){v={_:ObjC.unwrap($.NSStringFromCGSize?$.NSStringFromCGSize(v):String(v))}}` +
        `o[attrs[i].replace('AX','')]=v}}catch(e){}}` +
        // Dump all attributes if requested
        (allAttributes ? `try{var allRef=Ref();$.AXUIElementCopyAttributeNames(hit,allRef);` +
          `var allNames=ObjC.unwrap(allRef[0]);if(allNames){var aa={};` +
          `for(var ai=0;ai<allNames.length;ai++){var an=ObjC.unwrap(allNames[ai]);` +
          `if(attrs.indexOf(an)>=0)continue;` +
          `try{var ar=Ref();$.AXUIElementCopyAttributeValue(hit,an,ar);` +
          `var av=ObjC.unwrap(ar[0]);if(av!==null&&av!==undefined){` +
          `if(typeof av==='object'&&av.js)av=av.js;` +
          `else if(typeof av==='object')try{av=String(av)}catch(e){av='[object]'}` +
          `aa[an.replace('AX','')]=av}}catch(e){}}` +
          `if(Object.keys(aa).length)o.allAttributes=aa}}catch(e){}` : "") +
        // Get actions
        `try{var actRef=Ref();$.AXUIElementCopyActionNames(hit,actRef);` +
        `var acts=ObjC.unwrap(actRef[0]);if(acts&&acts.length>0){o.actions=acts.map(a=>ObjC.unwrap(a))}}catch(e){}` +
        // Walk parent hierarchy
        (parent ? `try{var parents=[];var cur=hit;for(var pi=0;pi<5;pi++){` +
          `var pRef=Ref();var err=$.AXUIElementCopyAttributeValue(cur,'AXParent',pRef);` +
          `if(err!==0||!pRef[0])break;cur=pRef[0];var po={};` +
          `try{var rr=Ref();$.AXUIElementCopyAttributeValue(cur,'AXRole',rr);po.role=ObjC.unwrap(rr[0])}catch(e){}` +
          `try{var tr=Ref();$.AXUIElementCopyAttributeValue(cur,'AXTitle',tr);var tv=ObjC.unwrap(tr[0]);if(tv)po.title=tv}catch(e){}` +
          `try{var dr=Ref();$.AXUIElementCopyAttributeValue(cur,'AXSubrole',dr);var dv=ObjC.unwrap(dr[0]);if(dv)po.subrole=dv}catch(e){}` +
          `parents.push(po)}if(parents.length)o.parents=parents}catch(e){}` : "") +
        // Get children
        (children ? `try{var cRef=Ref();$.AXUIElementCopyAttributeValue(hit,'AXChildren',cRef);` +
          `var kids=ObjC.unwrap(cRef[0]);if(kids&&kids.length>0){o.children=[];` +
          `for(var ci=0;ci<Math.min(kids.length,20);ci++){var co={};var kid=kids[ci];` +
          `try{var cr=Ref();$.AXUIElementCopyAttributeValue(kid,'AXRole',cr);co.role=ObjC.unwrap(cr[0])}catch(e){}` +
          `try{var ct=Ref();$.AXUIElementCopyAttributeValue(kid,'AXTitle',ct);var ctv=ObjC.unwrap(ct[0]);if(ctv)co.title=ctv}catch(e){}` +
          `try{var cv=Ref();$.AXUIElementCopyAttributeValue(kid,'AXValue',cv);var cvv=ObjC.unwrap(cv[0]);if(cvv!==null&&cvv!==undefined)co.value=cvv}catch(e){}` +
          `o.children.push(co)}if(kids.length>20)o.childrenTruncated=kids.length}}catch(e){}` : "") +
        `JSON.stringify(o)}`;
      // Parallelize: AX inspection + screenshot (both read-only — inspect doesn't change state)
      const [result, extra] = await Promise.all([
        execCommand("/usr/bin/osascript", ["-l", "JavaScript", "-e", axScript], { timeout: 5000 }),
        afterAction(undefined, screenshot),
      ]);
      if (result.exitCode !== 0) return errorResult(`Inspect failed: ${result.stderr}`);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      let parsed: any;
      try { parsed = JSON.parse(result.stdout.trim()); } catch { return errorResult(`Inspect failed: invalid output from AX query`); }
      if (parsed.error) return textResult(`No element at (${x}, ${y})${appWarn}`);
      // Post-process Position/Size from JXA string format "{x, y}" to numeric objects
      if (parsed.Position?._) {
        const nums = String(parsed.Position._).match(/[-\d.]+/g);
        if (nums && nums.length >= 2) parsed.Position = { x: +nums[0], y: +nums[1] };
      }
      if (parsed.Size?._) {
        const nums = String(parsed.Size._).match(/[-\d.]+/g);
        if (nums && nums.length >= 2) parsed.Size = { width: +nums[0], height: +nums[1] };
      }
      // Add center coordinates (cx, cy) for direct use with click() — consistent with read_ui output
      if (typeof parsed.Position?.x === "number" && typeof parsed.Size?.width === "number") {
        parsed.cx = Math.round(parsed.Position.x + parsed.Size.width / 2);
        parsed.cy = Math.round(parsed.Position.y + parsed.Size.height / 2);
      }
      return textResult(`${JSON.stringify(parsed)}${appWarn}`, ...extra);
    }
  );
}
