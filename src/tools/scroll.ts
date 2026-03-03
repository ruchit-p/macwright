import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { execCommand, activateApp, resolveWindowRelative, formatModifiers, textResult, errorResult, getWindowBounds, getAllDisplayBounds, getScreenshotScale } from "../utils/exec.js";
import { afterAction, captureScreenHash } from "../utils/capture.js";
import { pollAXConfirmText, pollAXConfirmGoneText } from "./window/ax-helpers.js";

export function registerScrollTools(server: McpServer) {
  server.registerTool(
    "scroll",
    {
      title: "Scroll",
      description:
        "Scroll at the specified screen coordinates. Positive amount scrolls down, negative scrolls up. Optionally scroll horizontally. Moves the mouse to the target position first, then performs the scroll. NOTE: The target app must be frontmost for scroll events to reach it — use focus_window or click first if needed. CGEvents scroll whatever element is under the cursor — use this to scroll custom overflow containers in web pages by aiming coordinates inside the scrollable div. For page-level (window) scrolling in Safari, prefer scroll_page. horizontalAmount may not move web scrollX since browsers intercept horizontal wheel events differently.",
      inputSchema: z.object({
        x: z.number().optional().describe("X coordinate to scroll at (screen pixels, or screenshot pixels if screenshotCoords:true). Optional when 'app' is provided (auto-aims at window center)."),
        y: z.number().optional().describe("Y coordinate to scroll at. Optional when 'app' is provided (auto-aims at window center)."),
        screenshotCoords: z.boolean().optional()
          .describe("If true, x/y are in screenshot pixel space and will be automatically scaled to screen coordinates. With 'app', uses window-based scaling (screen_x = window.x + ss_x × window.width/1280)."),
        amount: z
          .number()
          .optional()
          .describe(
            "Vertical scroll amount in lines. Positive = down, negative = up. Omit if using 'pages'."
          ),
        pages: z
          .number()
          .optional()
          .describe("Scroll by full pages (1 page ≈ 20 lines). Positive = down, negative = up. Alternative to 'amount'."),
        horizontalAmount: z
          .number()
          .optional()
          .describe(
            "Horizontal scroll amount. Positive = right, negative = left."
          ),
        smooth: z.boolean().optional()
          .describe("If true, break scroll into small 3-line increments with 30ms delays. Smoother animation and more reliable for apps that handle large scroll deltas poorly. Cannot be combined with toTop/toBottom, toLeft/toRight, or horizontalAmount."),
        modifiers: z.array(z.enum(["cmd", "ctrl", "alt", "shift"])).optional()
          .describe("Modifier keys to hold while scrolling (e.g. ['ctrl'] for Ctrl+scroll = zoom in/out, ['shift'] for horizontal scroll in some apps)"),
        toTop: z.boolean().optional()
          .describe("If true, scroll to top of content (sends large upward scroll). Cannot be combined with amount or pages."),
        toBottom: z.boolean().optional()
          .describe("If true, scroll to bottom of content (sends large downward scroll). Cannot be combined with amount or pages."),
        toLeft: z.boolean().optional()
          .describe("If true, scroll to left edge of content (sends large leftward scroll). Cannot be combined with horizontalAmount."),
        toRight: z.boolean().optional()
          .describe("If true, scroll to right edge of content (sends large rightward scroll). Cannot be combined with horizontalAmount."),
        app: z.string().optional()
          .describe("App to scroll in. If provided, activates this app first to ensure it receives the scroll event."),
        windowRelative: z.boolean().optional()
          .describe("If true and 'app' is provided, treat x/y as relative to the app window origin (0,0 = top-left of window). Coordinates are converted to screen coordinates automatically."),
        wait: z
          .number()
          .optional()
          .describe("Milliseconds to wait after scrolling. Useful for letting content load."),
        screenshot: z
          .boolean()
          .optional()
          .describe("If true, capture a screenshot after scrolling and include it in the response."),
        verifyChange: z.boolean().optional()
          .describe("If true, captures a screen hash before and after scrolling to detect whether the content changed. Returns screenChanged:bool. Adds ~400ms overhead. Cannot combine with smooth."),
        window: z.number().int().min(1).optional()
          .describe("Window index (1-based) for screenshotCoords scaling. Default: 1."),
        confirmText: z.string().optional()
          .describe("After scrolling, poll the AX tree until this text APPEARS (or timeout). Returns confirmText:{confirmed,confirmedAfterMs?}. Useful for native apps: scroll Finder sidebar, confirm folder appeared. Not for web pages (use wait_for_ui or scrollUntilFound instead)."),
        confirmTextTimeout: z.number().int().min(100).optional()
          .describe("Max ms to wait for confirmText to appear (default 3000). Requires confirmText."),
        confirmGoneText: z.string().optional()
          .describe("After scrolling, poll the AX tree until this text DISAPPEARS (or timeout). Returns confirmGoneText:{confirmGone,confirmGoneAfterMs?}. Useful for confirming content scrolled out of view."),
        confirmGoneTextTimeout: z.number().int().min(100).optional()
          .describe("Max ms to wait for confirmGoneText to disappear (default 3000). Requires confirmGoneText."),
        confirmApp: z.string().optional()
          .describe("App to poll AX tree in for confirmText/confirmGoneText. Defaults to the same 'app' as the scroll target. Use when scrolling in one area triggers content changes in a different app or panel."),
      }),
    },
    async ({ x: rawX, y: rawY, screenshotCoords, amount: rawAmount, pages, horizontalAmount, smooth, modifiers, toTop, toBottom, toLeft, toRight, app, windowRelative, wait, screenshot, verifyChange, window: scrollWindowIndex, confirmText: scrollConfirmText, confirmTextTimeout: scrollConfirmTextTimeout, confirmGoneText: scrollConfirmGoneText, confirmGoneTextTimeout: scrollConfirmGoneTextTimeout, confirmApp: scrollConfirmApp }) => {
      if (screenshotCoords && windowRelative) return errorResult("Cannot combine screenshotCoords with windowRelative.");
      if (windowRelative && !app) {
        return errorResult("windowRelative requires app — x/y are interpreted relative to the app window's top-left corner. Without app, there is no window to resolve against and the coordinates would be treated as absolute screen coords.");
      }
      if (screenshotCoords && rawX === undefined) {
        return errorResult("screenshotCoords requires x/y — it scales screenshot pixel coordinates to screen coordinates. Without x/y, there is no coordinate to scale (provide x/y, or use 'app' without screenshotCoords to auto-aim at window center).");
      }
      if (toTop && toBottom) return errorResult("Cannot use both toTop and toBottom.");
      if (toLeft && toRight) return errorResult("Cannot use both toLeft and toRight.");
      if ((toTop || toBottom) && rawAmount !== undefined) {
        return errorResult(`Cannot combine ${toTop ? "toTop" : "toBottom"} with amount — they are contradictory: ${toTop ? "toTop" : "toBottom"} scrolls 9999 lines ${toTop ? "up" : "down"} (destination scroll), amount specifies a precise line count. Use one or the other.`);
      }
      if ((toTop || toBottom) && pages !== undefined) {
        return errorResult(`Cannot combine ${toTop ? "toTop" : "toBottom"} with pages — they are contradictory: ${toTop ? "toTop" : "toBottom"} scrolls to the ${toTop ? "top" : "bottom"} (destination scroll), pages specifies a relative scroll amount. Use one or the other.`);
      }
      if ((toLeft || toRight) && horizontalAmount !== undefined) {
        return errorResult(`Cannot combine ${toLeft ? "toLeft" : "toRight"} with horizontalAmount — they are contradictory: ${toLeft ? "toLeft" : "toRight"} scrolls to the ${toLeft ? "left" : "right"} edge, horizontalAmount specifies a precise line count. Use one or the other.`);
      }
      if (pages !== undefined && rawAmount !== undefined) {
        return errorResult("Cannot combine amount and pages — use one or the other (pages is silently ignored when amount is provided).");
      }
      if (smooth && (toTop || toBottom)) {
        return errorResult("Cannot combine smooth with toTop/toBottom — smooth breaks into 3-line increments (9999 lines ÷ 3 = 3333 steps × 30ms = ~100s). Use toTop/toBottom without smooth for an instant single-event scroll.");
      }
      if (smooth && (toLeft || toRight)) {
        return errorResult("Cannot combine smooth with toLeft/toRight — horizontal destination scrolls use a single CGEvent; smooth only applies to vertical lines and would be silently skipped. Use toLeft/toRight without smooth.");
      }
      if (smooth && horizontalAmount !== undefined) {
        return errorResult("Cannot combine smooth with horizontalAmount — smooth scroll only distributes vertical lines across incremental steps; the horizontalAmount would only fire on the first step, making horizontal movement abrupt. Use smooth for vertical-only scrolling, or omit smooth for combined scroll.");
      }
      if (verifyChange && smooth) {
        return errorResult("Cannot combine verifyChange with smooth — smooth scroll runs many steps; capture hash before the first step and after the last for an accurate comparison instead.");
      }
      if (scrollConfirmTextTimeout !== undefined && scrollConfirmText === undefined) {
        return errorResult("confirmTextTimeout requires confirmText.");
      }
      if (scrollConfirmGoneTextTimeout !== undefined && scrollConfirmGoneText === undefined) {
        return errorResult("confirmGoneTextTimeout requires confirmGoneText.");
      }
      const amount = toTop ? -9999 : toBottom ? 9999 : rawAmount ?? (pages ? pages * 20 : 0);
      const needsBounds = app && (rawX === undefined || rawY === undefined);
      const needsWindowScale = screenshotCoords && app && rawX !== undefined && rawY !== undefined;
      const needsResolve = !screenshotCoords && windowRelative && rawX !== undefined && rawY !== undefined;
      // Parallelize: activateApp + getWindowBounds/resolveWindowRelative + display bounds (independent)
      const [appWarn, wb, resolved, displays] = await Promise.all([
        activateApp(app),
        (needsBounds || needsWindowScale) ? getWindowBounds(app, scrollWindowIndex ?? 1) : Promise.resolve(null),
        needsResolve ? resolveWindowRelative(rawX, rawY, app, windowRelative) : Promise.resolve(null),
        screenshotCoords ? getAllDisplayBounds() : Promise.resolve(null),
      ]);
      let x = rawX;
      let y = rawY;
      if (screenshotCoords && x !== undefined && y !== undefined) {
        if (wb) {
          // Window screenshot: scale ss_px to screen coords using window dimensions
          const scale = wb.width / 1280;
          x = Math.round(wb.x + x * scale);
          y = Math.round(wb.y + y * scale);
        } else if (displays && displays.length > 0) {
          const scale = getScreenshotScale(displays);
          x = Math.round(x * scale);
          y = Math.round(y * scale);
        }
      }
      if (needsBounds && wb) {
        x = x ?? (wb.x + Math.floor(wb.width / 2));
        y = y ?? (wb.y + Math.floor(wb.height / 2));
      }
      if (x === undefined || y === undefined) {
        return errorResult("x and y coordinates are required (or provide 'app' to auto-aim at window center)");
      }
      if (resolved) { [x, y] = resolved; }

      // verifyChange: capture screen hash before scroll
      const scrollBeforeHash = verifyChange ? await captureScreenHash() : "";

      // Move mouse to position first
      const moveResult = await execCommand("cliclick", [`m:${x},${y}`]);
      if (moveResult.exitCode !== 0) return errorResult(`Failed to move mouse for scroll: ${moveResult.stderr}`);

      const hAmount = toLeft ? -9999 : toRight ? 9999 : horizontalAmount ?? 0;
      // CGEvent modifier flags: Shift=0x20000, Ctrl=0x40000, Alt/Opt=0x80000, Cmd=0x100000
      const modFlagMap: Record<string, number> = { shift: 0x20000, ctrl: 0x40000, alt: 0x80000, cmd: 0x100000 };
      const flags = modifiers?.reduce((f, m) => f | (modFlagMap[m] || 0), 0) || 0;
      const flagLine = flags ? `$.CGEventSetFlags(event, ${flags});` : "";

      if (smooth && Math.abs(amount) > 3) {
        // Smooth scroll: break into 3-line increments with delay
        const steps = Math.ceil(Math.abs(amount) / 3);
        const smoothScript = `ObjC.import('CoreGraphics');` +
          `for(var i=0;i<${steps};i++){` +
          `var rem=${Math.abs(amount)}-i*3;var a=Math.min(rem,3)*${amount > 0 ? 1 : -1};` +
          `var event=$.CGEventCreateScrollWheelEvent(null,1,2,-a,i===0?${-hAmount}:0);` +
          `${flagLine}$.CGEventPost($.kCGHIDEventTap,event);` +
          `$.NSThread.sleepForTimeInterval(0.03);}`;
        const scrollResult = await execCommand(
          "/usr/bin/osascript",
          ["-l", "JavaScript", "-e", smoothScript],
          { timeout: Math.max(5000, steps * 50) }
        );
        if (scrollResult.exitCode !== 0) return errorResult(`Smooth scroll failed: ${scrollResult.stderr}`);
      } else {
        const script = `
ObjC.import('CoreGraphics');
var event = $.CGEventCreateScrollWheelEvent(null, 1, 2, ${-amount}, ${-hAmount});
${flagLine}
$.CGEventPost($.kCGHIDEventTap, event);
`;
        const scrollResult = await execCommand(
          "/usr/bin/osascript",
          ["-l", "JavaScript", "-e", script],
          { timeout: 5000 }
        );
        if (scrollResult.exitCode !== 0) return errorResult(`Scroll failed: ${scrollResult.stderr}`);
      }

      const extra = await afterAction(wait, screenshot);
      // verifyChange: capture after-hash and compare
      let scrollChangeNote = "";
      if (verifyChange && scrollBeforeHash) {
        await new Promise(r => setTimeout(r, 300));
        const afterHash = await captureScreenHash();
        scrollChangeNote = ` screenChanged:${afterHash !== "" && afterHash !== scrollBeforeHash}`;
      }
      const modStr = formatModifiers(modifiers);
      const parts: string[] = [];
      if (toTop) parts.push("to top");
      else if (toBottom) parts.push("to bottom");
      else if (amount !== 0) {
        const dir = amount > 0 ? "down" : "up";
        parts.push(pages ? `${dir} ${Math.abs(pages)} page${Math.abs(pages) !== 1 ? "s" : ""}` : `${dir} ${Math.abs(amount)} lines`);
      }
      if (toLeft) parts.push("to left edge");
      else if (toRight) parts.push("to right edge");
      else if (hAmount !== 0) parts.push(`${hAmount > 0 ? "right" : "left"} ${Math.abs(hAmount)} lines`);
      const scrollDesc = parts.length ? parts.join(", ") : "0 lines";
      // confirmText: poll AX tree until specified text APPEARS after scrolling
      const scrollConfirmInfo = scrollConfirmText !== undefined
        ? await pollAXConfirmText(scrollConfirmText, { app: scrollConfirmApp ?? app, timeoutMs: scrollConfirmTextTimeout })
        : undefined;
      // confirmGoneText: poll AX tree until specified text DISAPPEARS after scrolling
      const scrollConfirmGoneInfo = scrollConfirmGoneText !== undefined
        ? await pollAXConfirmGoneText(scrollConfirmGoneText, { app: scrollConfirmApp ?? app, timeoutMs: scrollConfirmGoneTextTimeout })
        : undefined;
      const scrollConfirmNote = scrollConfirmInfo ? `\nconfirmText: ${JSON.stringify(scrollConfirmInfo)}` : "";
      const scrollConfirmGoneNote = scrollConfirmGoneInfo ? `\nconfirmGoneText: ${JSON.stringify(scrollConfirmGoneInfo)}` : "";
      return textResult(`Scrolled ${scrollDesc} at (${x}, ${y})${modStr}${scrollChangeNote}${scrollConfirmNote}${scrollConfirmGoneNote}${appWarn}`, ...extra);
    }
  );
}
