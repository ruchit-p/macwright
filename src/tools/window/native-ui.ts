import { readFile, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { execCommand, activateApp, textResult, errorResult, buildCliclickArgs, getAllDisplayBounds, getScreenshotScale, getWindowBounds } from "../../utils/exec.js";
import { afterAction, captureScreenHash } from "../../utils/capture.js";
import { resolveGroupPath, buildAXProcessLine, buildAXFindScript, buildAXFindAllScript, axRetryLoop, resolveRegexToText, axClickCacheKey, getAXCacheEntry, setAXCacheEntry, axScanDiagnostic, resolveWindowTitle, pollAXConfirmText, pollAXConfirmGoneText } from "./ax-helpers.js";
import { ensureOmniParser, omniParserRequest } from "../screenshot.js";

// Visual fallback: use OmniParser to find an element by text and compute click coordinates.
// Returns {cx, cy, label} on success, null if OmniParser can't find the element.
async function omniParserClickFallback(
  text: string,
  app: string,
  clickMode: string, // "c", "rc", "dc", "tc"
  offsetX = 0,
  offsetY = 0,
): Promise<{ cx: number; cy: number; label: string } | null> {
  const bounds = await getWindowBounds(app);
  if (!bounds) return null;
  const tmpFile = join(tmpdir(), `macwright-axfb-${Date.now()}.jpg`);
  try {
    await execCommand("/usr/sbin/screencapture", [
      "-x", "-t", "jpg",
      "-R", `${bounds.x},${bounds.y},${bounds.width},${bounds.height}`, tmpFile,
    ], { timeout: 5000 });
    const imageBase64 = (await readFile(tmpFile)).toString("base64");
    await ensureOmniParser();
    const parseResult = await omniParserRequest(imageBase64, 30000);
    const needle = text.toLowerCase();
    let bestEl: typeof parseResult.elements[0] | null = null;
    let bestScore = Infinity;
    for (const el of parseResult.elements) {
      for (const c of [(el.label ?? ""), (el.caption ?? ""), (el.nearbyText ?? ""), (el.axLabel ?? "")]) {
        const lc = c.toLowerCase();
        if (lc.includes(needle)) {
          const score = lc === needle ? 0 : lc.length - needle.length;
          if (score < bestScore) { bestScore = score; bestEl = el; }
          break;
        }
      }
    }
    if (!bestEl) return null;
    let cx: number, cy: number;
    // For double-click on icon elements, target top-third (icon, not label text)
    if (clickMode === "dc" && bestEl.type === "icon" && bestEl.bbox?.length === 4) {
      const bx = Math.round(bounds.x + bestEl.bbox[0] * bounds.width);
      const by = Math.round(bounds.y + bestEl.bbox[1] * bounds.height);
      const bw = Math.round((bestEl.bbox[2] - bestEl.bbox[0]) * bounds.width);
      const bh = Math.round((bestEl.bbox[3] - bestEl.bbox[1]) * bounds.height);
      cx = Math.round(bx + bw / 2) + offsetX;
      cy = Math.round(by + bh * 0.3) + offsetY;
    } else {
      cx = Math.round(bounds.x + bestEl.center[0] * bounds.width) + offsetX;
      cy = Math.round(bounds.y + bestEl.center[1] * bounds.height) + offsetY;
    }
    return { cx, cy, label: bestEl.label ?? text };
  } catch {
    return null;
  } finally {
    await unlink(tmpFile).catch(() => {});
  }
}

// Minimal key-code map for thenPress/thenKey in ax_click. Only named keys; single chars use keystroke.
const AX_KEY_CODES: Record<string, number> = {
  "return": 36, "enter": 76, "tab": 48, "space": 49, "delete": 51, "backspace": 51,
  "esc": 53, "escape": 53, "fwd-delete": 117, "forward-delete": 117,
  "arrow-up": 126, "arrow-down": 125, "arrow-left": 123, "arrow-right": 124,
  "home": 115, "end": 119, "page-up": 116, "page-down": 121,
};
export function buildPressKeyAS(key: string, processCtx?: string): string {
  const lower = key.toLowerCase();
  const kc = AX_KEY_CODES[lower];
  const action = kc !== undefined ? `key code ${kc}` : `keystroke ${JSON.stringify(lower)}`;
  return `tell application "System Events"\n${processCtx ? `tell ${processCtx}\n` : ""}${action}${processCtx ? "\nend tell" : ""}\nend tell`;
}

// Handle axRetryLoop error with optional screenshot and diagnostic scan
async function axErrorWithScreenshot(
  r: { error: ReturnType<typeof errorResult> },
  screenshot?: boolean,
  diagOpts?: { app?: string; windowIndex?: number; group?: string; searchText?: string },
) {
  const [diagSuffix, screenshotExtra] = await Promise.all([
    diagOpts ? axScanDiagnostic(diagOpts) : Promise.resolve(null),
    screenshot ? afterAction(undefined, true) : Promise.resolve([]),
  ]);
  if (diagSuffix) {
    const c = r.error.content;
    if (c[0]?.type === "text") (c[0] as { type: "text"; text: string }).text += diagSuffix;
  }
  if ((screenshotExtra as unknown[]).length) r.error.content.push(...screenshotExtra as typeof r.error.content);
  return r.error;
}

// Parse FOUND coordinates from AX find script output lines
function parseFoundCoords(rl: string[], offX = 0, offY = 0) {
  return {
    cx: parseInt(rl[2], 10) + offX,
    cy: parseInt(rl[3], 10) + offY,
    ex: parseInt(rl[4], 10),
    ey: parseInt(rl[5], 10),
    ew: parseInt(rl[6], 10),
    eh: parseInt(rl[7], 10),
  };
}

// Build center+bounds result object from parsed coordinates
function coordResult(cx: number, cy: number, ex: number, ey: number, ew: number, eh: number) {
  return { center: { x: cx, y: cy }, bounds: { x: ex, y: ey, width: ew, height: eh } };
}

// Handle SKIPPED (index out of range) result from AX find scripts
function axSkippedResult(lines: string[], index: number | undefined, text: string) {
  const count = parseInt(lines[1], 10);
  const samples = lines.slice(2).join("\n");
  return errorResult(`index ${index} out of range — found ${count} matches for "${text}":\n${samples}`);
}

export function registerNativeUITools(server: McpServer) {
  server.registerTool(
    "ax_click",
    {
      title: "Click UI Element by Label",
      description:
        "Find a native macOS UI element by its label text and click its center. " +
        "Searches the Accessibility tree for buttons, text fields, checkboxes, popups, radio buttons, tabs, links, sliders, and static text. " +
        "For empty text fields, also matches placeholder and description. " +
        "Uses case-insensitive substring matching (use 'exact' for exact match). " +
        "Use modifiers for Cmd-click, Shift-click, etc. Use offsetX/offsetY to click relative to center. " +
        "Use 'verify' to re-check element state after clicking (checkbox/tab toggle verification — reports checked/selected state). " +
        "Use 'waitForGone' to poll until the clicked element disappears (confirms navigation/modal-close/deletion occurred). " +
        "Use 'group' to scope search to toolbar/sidebar/content (faster for complex apps). " +
        "Use 'near' to disambiguate when multiple elements share the same label — picks the one closest to the given screen coordinate.",
      inputSchema: z.object({
        app: z.string().optional()
          .describe("App name (e.g. 'Finder', 'System Settings'). If omitted, uses frontmost app."),
        text: z.string().optional()
          .describe("Text to search for (case-insensitive substring match on element label/value/description). Omit when using 'near' + 'role' to click the closest element of that role regardless of label."),
        texts: z.array(z.string()).optional()
          .describe("Array of candidate texts to try in order — clicks the first one found in the AX tree. Use when button text varies by state, locale, or dialog type (e.g. texts:['OK','Confirm','Accept']). Cannot combine with text, regex, near, or nearText."),
        exact: z.boolean().optional()
          .describe("If true, match text exactly (case-insensitive) instead of substring. Avoids matching 'Save As' when searching for 'Save'."),
        regex: z.boolean().optional()
          .describe("If true, text is treated as a regex pattern (case-insensitive). Overrides 'exact'. Use for complex matching like 'Save.*As' or '\\\\d+ items'."),
        role: z.string().optional()
          .describe("Filter by role: 'button', 'checkbox', 'input', 'search', 'popup', 'slider', 'radio', 'text', 'image', 'menu', 'link', 'progress', 'disclosure', 'tab'. 'search' targets AXSearchField (native search boxes); 'input' matches text fields, text areas, and search fields."),
        group: z.string().optional()
          .describe("Scope to UI group: 'toolbar', 'sidebar', 'content', or AX role like 'split group 1'. Use read_ui(group:'list') to discover groups."),
        window: z.number().int().min(1).optional()
          .describe("Window index (1-based). Defaults to 1 (frontmost). Use 2 for second window, etc. Match with read_ui(window:N) to target same window."),
        windowTitle: z.string().optional()
          .describe("Target window by title substring instead of index. E.g. windowTitle:'My Document' finds the window whose title contains 'My Document'. Cannot combine with 'window'."),
        index: z.number().optional()
          .describe("0-based index when multiple elements match (default: 0, first match)"),
        modifiers: z.array(z.enum(["cmd", "ctrl", "alt", "shift", "fn"])).optional()
          .describe("Modifier keys to hold while clicking (e.g. ['cmd'] for Cmd-click, ['shift'] for Shift-click)"),
        doubleClick: z.boolean().optional()
          .describe("If true, double-click instead of single click"),
        rightClick: z.boolean().optional()
          .describe("If true, right-click (context menu) instead of single click"),
        tripleClick: z.boolean().optional()
          .describe("If true, triple-click (select entire line/paragraph in text editors)"),
        offsetX: z.number().optional()
          .describe("Horizontal offset from element center in pixels. Positive = right, negative = left."),
        offsetY: z.number().optional()
          .describe("Vertical offset from element center in pixels. Positive = down, negative = up."),
        timeout: z.number().optional()
          .describe("Auto-retry timeout in ms. If element not found, retries every 500ms until timeout. Useful for elements that appear after UI transitions."),
        scrollToVisible: z.boolean().optional()
          .describe("If true, perform AXScrollToVisible before clicking. Scrolls the parent scroll area to reveal off-screen elements. Essential for long lists in Finder, System Settings, etc."),
        verify: z.boolean().optional()
          .describe("If true, re-check the element after clicking and report its new state. Useful for verifying checkbox toggles, button presses."),
        setChecked: z.boolean().optional()
          .describe("Idempotent toggle: read element's current state first; if it already matches setChecked, skip the click and return {alreadyCorrect:true}. If not, click to toggle it. setChecked:true ensures the element is checked/selected; setChecked:false ensures it is unchecked/deselected. Works with AXCheckBox, AXRadioButton, AXTab, AXDisclosureTriangle."),
        count: z.number().int().min(1).max(20).optional()
          .describe("Click this many times with 100ms delay between clicks. Useful for stepper/increment buttons. Default: 1."),
        hoverOnly: z.boolean().optional()
          .describe("If true, move mouse to element center without clicking. Useful for hover menus, tooltips. Combine with wait+screenshot to capture hover state."),
        holdDuration: z.number().int().min(100).max(5000).optional()
          .describe("Hold mouse button for this many ms before releasing. Triggers long-press/force-click menus. Uses mousedown-wait-mouseup pattern."),
        waitEnabled: z.number().optional()
          .describe("If element is found but disabled, retry every 500ms up to this timeout (ms). Useful for buttons that become enabled after form completion."),
        waitForGone: z.number().optional()
          .describe("After clicking, poll until this element disappears from the AX tree — confirms the click triggered navigation, modal dismissal, or deletion. Value is max wait time in ms. Returns {gone:true, goneAfterMs:N} on success or {gone:false} on timeout."),
        confirmText: z.string().optional()
          .describe("After clicking, wait for this text to APPEAR in the AX tree — confirms the action triggered the expected response (e.g. 'Saved', 'Error', a new dialog). Complementary to waitForGone (which watches clicked element disappear). Returns {confirmed:true, confirmedAfterMs:N} or {confirmed:false} on timeout."),
        confirmTextTimeout: z.number().optional()
          .describe("Timeout in ms for confirmText polling (default 3000ms). Each poll interval is 300ms."),
        confirmGoneText: z.string().optional()
          .describe("After clicking, wait for this text to DISAPPEAR from the AX tree — confirms the click cleared/dismissed a UI element (e.g. a status badge, loading text, or modal label). Inverse of confirmText. Returns {confirmGone:true, confirmGoneAfterMs:N} or {confirmGone:false} on timeout. Cannot combine with waitForGone."),
        confirmGoneTextTimeout: z.number().optional()
          .describe("Timeout in ms for confirmGoneText polling (default 3000ms)."),
        confirmApp: z.string().optional()
          .describe("App to poll AX tree in for confirmText/confirmGoneText. Defaults to the same 'app' as the click target. Use when clicking in one app triggers a UI change in a different app (e.g. clicking a link opens Finder, clicking a dialog button updates a status bar in another window)."),
        near: z.object({
          x: z.number().describe("X coordinate (screen pixels by default, or screenshot pixels if screenshotCoords:true)"),
          y: z.number().describe("Y coordinate"),
          radius: z.number().optional().describe("Max distance in pixels (default 300). Only elements within this radius are considered."),
        }).optional()
          .describe("When multiple elements match the text, pick the one closest to this screen coordinate. Useful for disambiguating repeated labels (e.g. multiple 'Delete' buttons in a list). Combine with screenshotCoords:true for screenshot pixel coords."),
        nearText: z.string().optional()
          .describe("Anchor element text — finds this element first and uses its center as the 'near' coordinate. One-call alternative to 'read_ui then near': e.g. nearText:'My Document' finds Delete next to that item. Cannot combine with near."),
        nearTextExact: z.boolean().optional()
          .describe("If true, nearText uses exact match. Default: substring."),
        region: z.object({
          x: z.number().describe("Left edge of the bounding box (screen pixels, or screenshot pixels if screenshotCoords:true)"),
          y: z.number().describe("Top edge of the bounding box"),
          width: z.number().describe("Width of the bounding box"),
          height: z.number().describe("Height of the bounding box"),
        }).optional()
          .describe("Bounding box filter: click the FIRST matching element whose center falls within this rectangle. Useful for restricting clicks to a specific column, pane, or UI zone when multiple elements share the same label (e.g. delete buttons in different rows). Combine with screenshotCoords:true for screenshot pixel coords. Cannot combine with near or nearText."),
        screenshotCoords: z.boolean().optional()
          .describe("If true, 'near' or 'region' coordinates are in screenshot pixel space and will be auto-scaled to screen coordinates. With 'app', uses window-based scaling (screen_x = window.x + ss_x × window.width/1280)."),
        wait: z.number().optional()
          .describe("Milliseconds to wait after clicking."),
        screenshot: z.boolean().optional()
          .describe("If true, capture a screenshot after the action."),
        fallbackToScreenParse: z.boolean().optional()
          .describe("If true and element is not found in the AX tree, fall back to OmniParser visual detection to locate and click the element. Slower (~9s) but handles SwiftUI and other non-AX-accessible UIs. Requires 'app' param for window screenshot."),
        autoRetry: z.boolean().optional()
          .describe("If true, after clicking a binary-state element (checkbox/radio/tab/disclosure), checks if state changed. If unchanged (click may have missed), re-finds element with fresh AX lookup and retries once. Useful for elements that move or resize after initial find. Adds ~100ms overhead for the post-click verification."),
        scrollUntilFound: z.boolean().optional()
          .describe("If true and element is not found, scroll the app window (down by default) and retry — up to 10 times. Useful for long lists where the item is below the fold (Finder, Settings categories, etc.). Use 'scrollDirection' to change direction."),
        scrollDirection: z.enum(["down", "up", "right", "left"]).optional()
          .describe("Direction to scroll when scrollUntilFound:true. Default: 'down'."),
        scrollStep: z.number().int().min(1).max(100).optional()
          .describe("Lines to scroll per attempt when scrollUntilFound:true. Default: 10. Increase for long lists (20-30), decrease for short ones (5)."),
        thenType: z.string().optional()
          .describe("After clicking, type this text into the focused element. Uses clipboard paste (Cmd+V) for reliable Unicode support. Overwrites clipboard. Cannot combine with hoverOnly, rightClick, or holdDuration."),
        thenTypeSubmit: z.boolean().optional()
          .describe("If true along with thenType, press Return after typing to submit. Useful for search fields and dialogs."),
        thenPress: z.string().optional()
          .describe("After clicking, press this named key. Named keys: return, tab, space, delete, backspace, esc, escape, fwd-delete, arrow-up, arrow-down, arrow-left, arrow-right, home, end, page-up, page-down, enter. Single characters also work (e.g. 'a'). Use 'space' to toggle checkboxes/selections, 'delete' to remove selected items, 'return' to confirm. Cannot combine with thenType (use thenTypeSubmit instead for Return after typing)."),
        thenPressKeys: z.array(z.string()).optional()
          .describe("After clicking, press this sequence of named keys (one by one with 80ms delays). E.g. ['tab', 'tab', 'return'] to move focus twice then confirm. Cannot combine with thenPress (use one or the other). Same key names as thenPress."),
        ifExists: z.boolean().optional()
          .describe("If true, return {exists:false} instead of an error when the element is not found. Useful for conditional interactions: click a button only if it is currently present (e.g. dismiss a notification, click 'Cancel' if a dialog appeared). On success, result includes exists:true."),
        thenClickText: z.string().optional()
          .describe("After clicking the primary element, click a DIFFERENT element by this text label. Useful for button-then-menu-item patterns (e.g. click 'File' then 'New Folder'). Uses AX tree lookup. Cannot combine with hoverOnly."),
        thenClickExact: z.boolean().optional()
          .describe("If true, thenClickText uses exact case-insensitive match. Default: substring match."),
        thenClickTimeout: z.number().optional()
          .describe("Retry timeout in ms for thenClickText element lookup (default: 2000ms). Use when the second element appears after a brief delay."),
        verifyChange: z.boolean().optional()
          .describe("If true, take a screenshot before and after clicking and compare them. Returns {screenChanged:bool} indicating whether any visual change was detected. Uses pixel sampling — detects animations, redraws, popups, or state changes. Adds ~400ms overhead (two screencaptures + comparison)."),
        thenScroll: z.number().optional()
          .describe("After clicking, scroll this many lines at the element's screen position. Positive = scroll down, negative = scroll up. Useful after clicking an expand toggle (scroll down to see new items) or after selecting a row (scroll to center it). Fires a CGEvent scroll at the element center."),
        thenReadAttr: z.string().optional()
          .describe("After clicking, read this named AX attribute from the clicked element. Returns {thenReadAttr, thenReadAttrValue} in result. E.g. thenReadAttr:'AXValue' reads value after clicking a radio/checkbox; thenReadAttr:'AXURL' reads URL after clicking a link. Runs JXA hit-test at element center."),
      }),
    },
    async ({ app, text: textParam, texts, exact, regex: regexMatch, role: roleFilter, group, window: windowIndexRaw, windowTitle, index, modifiers, doubleClick, rightClick, tripleClick, offsetX, offsetY, scrollToVisible, verify, setChecked, count: clickCount, hoverOnly, holdDuration, waitEnabled, waitForGone, confirmText, confirmTextTimeout, confirmGoneText, confirmGoneTextTimeout, confirmApp: axClickConfirmApp, near, nearText, nearTextExact, region, screenshotCoords, timeout: retryTimeout, wait, screenshot, fallbackToScreenParse, autoRetry, scrollUntilFound, scrollDirection, scrollStep, thenType, thenTypeSubmit, thenPress, thenPressKeys, ifExists, thenClickText, thenClickExact, thenClickTimeout, verifyChange, thenScroll, thenReadAttr: clickThenReadAttr }) => {
      let text = textParam ?? "";
      // Resolve windowTitle → windowIndex if needed
      if (windowTitle !== undefined && windowIndexRaw !== undefined) {
        return errorResult("Cannot combine window and windowTitle — both specify the target window. Use one or the other.");
      }
      let windowIndex = windowIndexRaw;
      if (windowTitle !== undefined) {
        const resolved = await resolveWindowTitle(app, windowTitle);
        if (resolved === null) return errorResult(`No window with title containing "${windowTitle}" found in ${app ?? "frontmost app"}.`);
        windowIndex = resolved;
      }
      // Validate texts[] conflicts
      if (texts && texts.length > 0) {
        if (textParam !== undefined) return errorResult("Cannot combine text and texts — use one or the other. texts[] tries each candidate in order; text matches a single label.");
        if (regexMatch) return errorResult("Cannot combine texts and regex — regex applies to a single text pattern. Use text+regex for pattern matching.");
        if (near || nearText) return errorResult("Cannot combine texts with near/nearText — proximity disambiguation requires a single resolved text. Resolve texts[] first, then use near if needed.");
      }
      // texts[]: try each candidate, use first found
      if (texts && texts.length > 0) {
        let resolved: string | null = null;
        for (const t of texts) {
          const s = buildAXFindScript({ processLine: buildAXProcessLine(app), text: t, roleFilter, group, window: windowIndex, mode: "click" });
          const r = await execCommand("/usr/bin/osascript", ["-e", s], { timeout: 10000 });
          if (r.exitCode === 0 && r.stdout.trimEnd().split("\n")[0] === "FOUND") { resolved = t; break; }
        }
        if (resolved === null) {
          return errorResult(`None of the candidate texts were found in ${app ?? "frontmost app"}: ${texts.map(t => `"${t}"`).join(", ")}`);
        }
        text = resolved;
      }
      // Validate: must provide text OR texts[] OR (near+role) OR (region+role) to identify target element
      if (!text && !near && !nearText && !region) {
        return errorResult("Provide 'text' to identify the element, 'texts' with candidate labels, 'near' + 'role' to click the closest element of that role near a screen position, 'nearText' to click an element near a labeled anchor, or 'region' + 'role' to click the first element of that type within a bounding box.");
      }
      if (region && !text && !roleFilter) {
        return errorResult("region without text requires role — to click within a region without specifying text, specify which element type to target (e.g. role:'button').");
      }
      // Validate mutually exclusive click types
      const clickTypes = [doubleClick && "doubleClick", rightClick && "rightClick", tripleClick && "tripleClick", holdDuration && "holdDuration", hoverOnly && "hoverOnly"].filter(Boolean);
      if (clickTypes.length > 1) {
        return errorResult(`Cannot combine ${clickTypes.join(" and ")} — use only one click type.`);
      }
      if (hoverOnly && (modifiers?.length || verify || (clickCount ?? 1) > 1)) {
        return errorResult("hoverOnly cannot be combined with modifiers, verify, or count — it only moves the mouse without clicking.");
      }
      if (thenType !== undefined && (hoverOnly || rightClick || holdDuration !== undefined)) {
        return errorResult("thenType cannot combine with hoverOnly, rightClick, or holdDuration — element must be clicked normally first.");
      }
      if (thenTypeSubmit && thenType === undefined) {
        return errorResult("thenTypeSubmit requires thenType — provide text to type before submitting.");
      }
      if (thenPress !== undefined && thenType !== undefined) {
        return errorResult("Cannot combine thenPress and thenType — use thenTypeSubmit:true to press Return after typing, or use thenPress alone for other keys.");
      }
      if (thenPress !== undefined && (hoverOnly || rightClick || holdDuration !== undefined)) {
        return errorResult("thenPress cannot combine with hoverOnly, rightClick, or holdDuration — element must be clicked normally first.");
      }
      if (thenPressKeys !== undefined && thenPress !== undefined) {
        return errorResult("Cannot combine thenPress and thenPressKeys — use thenPressKeys for multiple keys, thenPress for a single key.");
      }
      if (thenPressKeys !== undefined && (hoverOnly || rightClick || holdDuration !== undefined)) {
        return errorResult("thenPressKeys cannot combine with hoverOnly, rightClick, or holdDuration — element must be clicked normally first.");
      }
      if (thenClickText !== undefined && hoverOnly) {
        return errorResult("thenClickText requires a click — cannot combine with hoverOnly.");
      }
      if (thenClickExact !== undefined && thenClickText === undefined) {
        return errorResult("thenClickExact requires thenClickText — provide the element text to click after the primary click.");
      }
      if (thenClickTimeout !== undefined && thenClickText === undefined) {
        return errorResult("thenClickTimeout requires thenClickText — provide the element text to click after the primary click.");
      }
      if (waitForGone !== undefined && hoverOnly) {
        return errorResult("waitForGone requires a click — it cannot be combined with hoverOnly.");
      }
      if (waitForGone !== undefined && verify) {
        return errorResult("Cannot combine waitForGone and verify — they are alternative post-click verification strategies. Use waitForGone to confirm element disappeared, or verify to check its new state.");
      }
      if (confirmText !== undefined && waitForGone !== undefined) {
        return errorResult("Cannot combine confirmText and waitForGone — they are both post-click verification methods. Use confirmText to wait for new element to appear, or waitForGone to watch clicked element disappear.");
      }
      if (confirmText !== undefined && hoverOnly) {
        return errorResult("confirmText requires a click — cannot combine with hoverOnly.");
      }
      if (confirmTextTimeout !== undefined && confirmText === undefined) {
        return errorResult("confirmTextTimeout requires confirmText — provide the text to wait for after clicking.");
      }
      if (confirmGoneText !== undefined && waitForGone !== undefined) {
        return errorResult("Cannot combine confirmGoneText and waitForGone — both wait for element disappearance. Use waitForGone to watch the CLICKED element disappear, or confirmGoneText to watch a DIFFERENT element disappear.");
      }
      if (confirmGoneText !== undefined && hoverOnly) {
        return errorResult("confirmGoneText requires a click — cannot combine with hoverOnly.");
      }
      if (confirmGoneTextTimeout !== undefined && confirmGoneText === undefined) {
        return errorResult("confirmGoneTextTimeout requires confirmGoneText.");
      }
      if (exact && regexMatch) {
        return errorResult("Cannot combine exact and regex — regex already resolves to an exact match internally.");
      }
      if (regexMatch && !text) {
        return errorResult("regex mode requires a non-empty text pattern.");
      }
      if (near && index !== undefined) {
        return errorResult("Cannot combine near and index — near picks by proximity so index-based disambiguation is redundant and would be silently ignored.");
      }
      if (near && scrollToVisible) {
        return errorResult("Cannot combine near and scrollToVisible — near mode collects all matches at once and does not support scrolling individual elements into view.");
      }
      if (near && waitEnabled) {
        return errorResult("Cannot combine near and waitEnabled — near mode cannot retry the enabled-state check after initial proximity search.");
      }
      if (near && nearText) {
        return errorResult("Cannot combine near and nearText — near provides explicit coordinates; nearText resolves an anchor element to coordinates. Use one or the other.");
      }
      if (nearText && index !== undefined) {
        return errorResult("Cannot combine nearText and index — nearText picks by proximity to the anchor element, so index-based disambiguation is redundant.");
      }
      if (nearText && scrollToVisible) {
        return errorResult("Cannot combine nearText and scrollToVisible — nearText uses proximity-based selection which does not support scrolling individual elements into view.");
      }
      if (nearText && waitEnabled) {
        return errorResult("Cannot combine nearText and waitEnabled — nearText mode cannot retry the enabled-state check after initial proximity search.");
      }
      if (region && near) {
        return errorResult("Cannot combine region and near — both are spatial filters. Use near for proximity-based selection or region for bounding box selection, not both.");
      }
      if (region && nearText) {
        return errorResult("Cannot combine region and nearText — both are spatial filters. Use nearText for anchor-based proximity or region for bounding box selection, not both.");
      }
      if (region && scrollUntilFound) {
        return errorResult("Cannot combine region and scrollUntilFound — region collects all matches at once and does not support iterative scrolling.");
      }
      if (screenshotCoords && !near && !nearText && !region) {
        return errorResult("screenshotCoords requires near, nearText, or region — it scales spatial coordinates from screenshot pixels to screen pixels. Without these params, screenshotCoords has no effect.");
      }
      if (scrollUntilFound && (near || nearText)) {
        return errorResult("Cannot combine scrollUntilFound with near/nearText — scrollUntilFound uses the normal AX search path which is incompatible with proximity-based selection.");
      }
      if (scrollUntilFound && !text) {
        return errorResult("scrollUntilFound requires text — it searches for the element by text label while scrolling.");
      }
      if ((scrollDirection || scrollStep !== undefined) && !scrollUntilFound) {
        return errorResult("scrollDirection/scrollStep require scrollUntilFound:true — they control how the window is scrolled during the scroll-and-retry search.");
      }
      if (setChecked !== undefined && (rightClick || tripleClick || hoverOnly || holdDuration !== undefined)) {
        return errorResult("setChecked cannot combine with rightClick, tripleClick, hoverOnly, or holdDuration — it requires a normal click to toggle state.");
      }
      if (setChecked !== undefined && (clickCount ?? 1) > 1) {
        return errorResult("setChecked cannot combine with count > 1 — count is for repeated clicks, setChecked is for idempotent single toggle.");
      }
      const t0 = Date.now();

      // nearText: resolve anchor element to coordinates, then use as near
      let resolvedNear = near;
      if (nearText) {
        const anchorScript = buildAXFindScript({
          processLine: buildAXProcessLine(app),
          text: nearText,
          exact: nearTextExact !== false ? nearTextExact : undefined,
          mode: "click",
          group,
          window: windowIndex,
        });
        const anchorResult = await axRetryLoop(anchorScript, "ax_click nearText", { text: nearText, app, retryTimeout });
        if ("error" in anchorResult) {
          return errorResult(`nearText element "${nearText}" not found — cannot resolve anchor coordinates for near-based search.`);
        }
        const anchorLines = anchorResult.output.split("\n");
        const anchorCx = parseFloat(anchorLines[2]);
        const anchorCy = parseFloat(anchorLines[3]);
        if (isNaN(anchorCx) || isNaN(anchorCy)) {
          return errorResult(`nearText: could not parse coordinates for anchor element "${nearText}".`);
        }
        resolvedNear = { x: anchorCx, y: anchorCy };
      }
      // Regex mode: resolve pattern to exact text first
      let searchText = text;
      let useExact = exact;
      let regexResolvedIdx: number | undefined;
      if (regexMatch) {
        const resolved = await resolveRegexToText({
          pattern: text, processLine: buildAXProcessLine(app),
          roleFilter, index, group, window: windowIndex, retryTimeout,
        });
        if ("error" in resolved) return errorResult(resolved.error);
        searchText = resolved.text;
        useExact = true; // use exact match to target the resolved element
        regexResolvedIdx = resolved.sameTextIndex;
      }
      // axScript is hoisted so the waitEnabled retry loop (below) can reuse it
      let axScript = "";
      let lines: string[];
      let scrollStepsUsed = 0; // tracks scroll steps used by scrollUntilFound
      if (resolvedNear) {
        // Near filter: collect ALL matching elements and pick the one closest to the given point.
        // Bypasses the cache since we need all matches, not just the first.
        let nearX = resolvedNear.x, nearY = resolvedNear.y;
        if (screenshotCoords && near) { // screenshotCoords only scales explicit near (not nearText-resolved coords)
          const wb = app ? await getWindowBounds(app) : null;
          if (wb) {
            const scale = wb.width / 1280;
            nearX = Math.round(wb.x + near.x * scale);
            nearY = Math.round(wb.y + near.y * scale);
          } else {
            const scale = getScreenshotScale(await getAllDisplayBounds());
            nearX = Math.round(near.x * scale);
            nearY = Math.round(near.y * scale);
          }
        }
        const nearRadius = resolvedNear.radius ?? 300;
        const allScript = buildAXFindAllScript({
          processLine: buildAXProcessLine(app),
          text: searchText, roleFilter, group, window: windowIndex, exact: useExact,
        });
        const deadline = retryTimeout ? Date.now() + retryTimeout : 0;
        let allOutput = "";
        while (true) {
          const r = await execCommand("/usr/bin/osascript", ["-e", allScript], { timeout: 15000 });
          if (r.exitCode !== 0) {
            if (deadline && Date.now() < deadline) { await new Promise(res => setTimeout(res, 500)); continue; }
            return axErrorWithScreenshot({ error: errorResult(`ax_click (near) failed: ${r.stderr}`) }, screenshot);
          }
          allOutput = r.stdout.trimEnd();
          if (allOutput !== "NOTFOUND") break;
          if (deadline && Date.now() < deadline) { await new Promise(res => setTimeout(res, 500)); continue; }
          if (ifExists) { const xtr = await afterAction(wait, screenshot); return textResult(JSON.stringify({ exists: false, text }), ...xtr); }
          return axErrorWithScreenshot({ error: errorResult(`No element found matching "${text}" in ${app || "frontmost app"}${retryTimeout ? ` (timed out after ${retryTimeout}ms)` : ""}`) }, screenshot);
        }
        // Parse matches: each is 10 lines starting with "M"
        const matchLines = allOutput.split("\n");
        let best: { lines: string[]; dist: number } | null = null;
        let totalCount = 0;
        let mi = 0;
        while (mi < matchLines.length) {
          if (matchLines[mi] === "M" && mi + 9 < matchLines.length) {
            totalCount++;
            const cx = parseInt(matchLines[mi + 2]), cy = parseInt(matchLines[mi + 3]);
            const dist = Math.sqrt((cx - nearX) ** 2 + (cy - nearY) ** 2);
            if (dist <= nearRadius && (!best || dist < best.dist)) {
              best = {
                lines: ["FOUND", matchLines[mi+1], matchLines[mi+2], matchLines[mi+3], matchLines[mi+4], matchLines[mi+5], matchLines[mi+6], matchLines[mi+7], matchLines[mi+8], matchLines[mi+9]],
                dist,
              };
            }
            mi += 10;
          } else { mi++; }
        }
        if (!best) {
          const countMsg = totalCount > 0 ? ` (${totalCount} match${totalCount > 1 ? "es" : ""} found outside radius — try increasing near.radius)` : " (no elements with this text were found)";
          const extra = screenshot ? await afterAction(undefined, true) : [];
          return errorResult(`No element matching "${text}" found within ${nearRadius}px of (${nearX}, ${nearY})${screenshotCoords ? " (screen coords after scaling)" : ""}${countMsg}`, ...extra);
        }
        lines = best.lines;
      } else if (region) {
        // Region filter: collect ALL matching elements, return first with center inside bounding box.
        let rx = region.x, ry = region.y, rw = region.width, rh = region.height;
        if (screenshotCoords) {
          const wb = app ? await getWindowBounds(app) : null;
          if (wb) {
            const scale = wb.width / 1280;
            rx = Math.round(wb.x + region.x * scale);
            ry = Math.round(wb.y + region.y * scale);
            rw = Math.round(region.width * scale);
            rh = Math.round(region.height * scale);
          } else {
            const scale = getScreenshotScale(await getAllDisplayBounds());
            rx = Math.round(region.x * scale);
            ry = Math.round(region.y * scale);
            rw = Math.round(region.width * scale);
            rh = Math.round(region.height * scale);
          }
        }
        const allScript = buildAXFindAllScript({
          processLine: buildAXProcessLine(app),
          text: searchText, roleFilter, group, window: windowIndex, exact: useExact,
        });
        const deadline = retryTimeout ? Date.now() + retryTimeout : 0;
        let allOutput = "";
        while (true) {
          const r = await execCommand("/usr/bin/osascript", ["-e", allScript], { timeout: 15000 });
          if (r.exitCode !== 0) {
            if (deadline && Date.now() < deadline) { await new Promise(res => setTimeout(res, 500)); continue; }
            return axErrorWithScreenshot({ error: errorResult(`ax_click (region) failed: ${r.stderr}`) }, screenshot);
          }
          allOutput = r.stdout.trimEnd();
          if (allOutput !== "NOTFOUND") break;
          if (deadline && Date.now() < deadline) { await new Promise(res => setTimeout(res, 500)); continue; }
          if (ifExists) { const xtr = await afterAction(wait, screenshot); return textResult(JSON.stringify({ exists: false, text }), ...xtr); }
          return axErrorWithScreenshot({ error: errorResult(`No element found matching "${text}" in ${app || "frontmost app"}${retryTimeout ? ` (timed out after ${retryTimeout}ms)` : ""}`) }, screenshot);
        }
        // Parse matches: each is 10 lines starting with "M"
        const matchLines = allOutput.split("\n");
        let firstInRegion: string[] | null = null;
        let totalCount = 0;
        let mi = 0;
        while (mi < matchLines.length) {
          if (matchLines[mi] === "M" && mi + 9 < matchLines.length) {
            totalCount++;
            const cx = parseInt(matchLines[mi + 2]), cy = parseInt(matchLines[mi + 3]);
            if (cx >= rx && cx <= rx + rw && cy >= ry && cy <= ry + rh && !firstInRegion) {
              firstInRegion = ["FOUND", matchLines[mi+1], matchLines[mi+2], matchLines[mi+3], matchLines[mi+4], matchLines[mi+5], matchLines[mi+6], matchLines[mi+7], matchLines[mi+8], matchLines[mi+9]];
            }
            mi += 10;
          } else { mi++; }
        }
        if (!firstInRegion) {
          const countMsg = totalCount > 0 ? ` (${totalCount} match${totalCount > 1 ? "es" : ""} found outside region)` : " (no elements with this text were found)";
          const extra = screenshot ? await afterAction(undefined, true) : [];
          return errorResult(`No element matching "${text || roleFilter}" found within region (${rx},${ry},${rw}×${rh})${screenshotCoords ? " (screen coords after scaling)" : ""}${countMsg}`, ...extra);
        }
        lines = firstInRegion;
      } else {
        // Try element position cache (skips AX traversal for rapid repeat clicks on same element)
        // Not used when scrollToVisible/waitEnabled/regex require a fresh AX lookup
        const canCache = !scrollToVisible && !waitEnabled && !regexMatch;
        const ck = canCache ? axClickCacheKey(app, searchText, useExact, group, windowIndex, roleFilter, regexMatch ? regexResolvedIdx : index) : "";
        const hit = canCache ? getAXCacheEntry(ck) : undefined;
        if (hit) {
          // Cache hit: reconstruct lines from cached entry, skip AX tree traversal (~200-500ms saved)
          lines = ["FOUND", hit.elText, String(hit.rawCx), String(hit.rawCy), String(hit.ex), String(hit.ey), String(hit.ew), String(hit.eh), hit.role, hit.enabled ? "1" : "0"];
        } else {
          // scrollToVisible is handled in the AX script itself — find + scroll + re-read coords in one walk
          axScript = buildAXFindScript({
            processLine: buildAXProcessLine(app),
            text: searchText, roleFilter, index: regexMatch ? regexResolvedIdx : index, mode: "click", group, window: windowIndex, exact: useExact, scrollToVisible,
          });
          const r = await axRetryLoop(axScript, "ax_click", { text, roleFilter, app, retryTimeout });
          if ("error" in r) {
            // scrollUntilFound: scroll the window and retry AX search (up to 10 attempts)
            let scrollFoundLines: string[] | null = null;
            if (scrollUntilFound && app) {
              const wb2 = await getWindowBounds(app);
              if (wb2) {
                const scrollCx = Math.round(wb2.x + wb2.width / 2);
                const scrollCy = Math.round(wb2.y + wb2.height / 2);
                const lineAmt = scrollStep ?? 10;
                const dir = scrollDirection ?? "down";
                const vertAmt = dir === "down" ? lineAmt : dir === "up" ? -lineAmt : 0;
                const horizAmt = dir === "right" ? lineAmt : dir === "left" ? -lineAmt : 0;
                await activateApp(app);
                for (let attempt = 0; attempt < 10; attempt++) {
                  // Scroll in specified direction
                  await execCommand("cliclick", [`m:${scrollCx},${scrollCy}`]);
                  const scrollScr = `ObjC.import('CoreGraphics');var ev=$.CGEventCreateScrollWheelEvent(null,1,2,${-vertAmt},${-horizAmt});$.CGEventPost($.kCGHIDEventTap,ev);`;
                  await execCommand("/usr/bin/osascript", ["-l", "JavaScript", "-e", scrollScr], { timeout: 3000 });
                  await new Promise(res => setTimeout(res, 200));
                  scrollStepsUsed = attempt + 1;
                  // Single AX find attempt (no retry loop)
                  const retryR = await execCommand("/usr/bin/osascript", ["-e", axScript], { timeout: 5000 });
                  if (retryR.exitCode === 0) {
                    const rl = retryR.stdout.trimEnd().split("\n");
                    if (rl[0] === "FOUND") { scrollFoundLines = rl; break; }
                  }
                }
              }
            }
            if (scrollFoundLines) {
              lines = scrollFoundLines;
            } else {
              // Try OmniParser visual fallback if AX search failed
              if (fallbackToScreenParse && text && app) {
                const clickMode = tripleClick ? "tc" : rightClick ? "rc" : doubleClick ? "dc" : "c";
                const fb = await omniParserClickFallback(text, app, clickMode, offsetX, offsetY);
                if (fb) {
                  const appWarnFb = await activateApp(app);
                  const clickArgsFb = buildCliclickArgs([`${clickMode}:${fb.cx},${fb.cy}`], modifiers);
                  const crFb = await execCommand("cliclick", clickArgsFb);
                  if (crFb.exitCode === 0) {
                    const extraFb = await afterAction(wait, screenshot);
                    return textResult(JSON.stringify({
                      clicked: fb.label,
                      method: "screen_parse_fallback",
                      center: { x: fb.cx, y: fb.cy },
                      ...(appWarnFb ? { appWarning: appWarnFb.trim() } : {}),
                    }), ...extraFb);
                  }
                }
              }
              if (ifExists) { const xtr = await afterAction(wait, screenshot); return textResult(JSON.stringify({ exists: false, text }), ...xtr); }
              return axErrorWithScreenshot(r, screenshot, { app, windowIndex, group, searchText: text || undefined });
            }
          } else {
            lines = r.output.split("\n");
            // Cache successful lookups — shared with wait_for_ui for cross-tool cache warming
            if (canCache && lines[0] === "FOUND" && lines.length >= 10) {
              setAXCacheEntry(ck, {
                rawCx: parseInt(lines[2], 10), rawCy: parseInt(lines[3], 10),
                ex: parseInt(lines[4], 10), ey: parseInt(lines[5], 10),
                ew: parseInt(lines[6], 10), eh: parseInt(lines[7], 10),
                role: lines[8], enabled: lines[9] !== "0", elText: lines[1], ts: Date.now(),
              });
            }
          }
        }
      }

      if (lines[0] === "SKIPPED") return axSkippedResult(lines, index, text);

      if (lines[0] !== "FOUND" || lines.length < 10) {
        return errorResult(`Unexpected response: ${lines.join("\n")}`);
      }

      const elText = lines[1];
      let { cx, cy, ex, ey, ew, eh } = parseFoundCoords(lines, offsetX, offsetY);
      const axRole = lines[8];
      let elEnabled = lines[9] !== "0";

      // Wait for element to become enabled if requested
      if (!elEnabled && waitEnabled) {
        const enableDeadline = Date.now() + waitEnabled;
        while (Date.now() < enableDeadline) {
          await new Promise(r => setTimeout(r, 500));
          const recheck = await execCommand("/usr/bin/osascript", ["-e", axScript], { timeout: 5000 });
          if (recheck.exitCode === 0) {
            const rl = recheck.stdout.trimEnd().split("\n");
            if (rl[0] === "FOUND" && rl.length >= 10 && rl[9] !== "0") {
              elEnabled = true;
              ({ cx, cy, ex, ey, ew, eh } = parseFoundCoords(rl, offsetX, offsetY));
              break;
            }
          }
        }
        if (!elEnabled) {
          const extra2 = screenshot ? await afterAction(undefined, true) : [];
          return errorResult(`Element "${text}" still disabled after ${waitEnabled}ms`, ...extra2);
        }
      }

      // Ensure the app is frontmost before interacting
      const appWarn = await activateApp(app);

      // Hover-only mode: move mouse to element center without clicking
      if (hoverOnly) {
        const moveResult = await execCommand("cliclick", [`m:${cx},${cy}`]);
        if (moveResult.exitCode !== 0) {
          return errorResult(`Found "${elText}" at (${cx},${cy}) but move failed: ${moveResult.stderr}`);
        }
        const extra = await afterAction(wait, screenshot);
        return textResult(JSON.stringify({
          hovered: elText,
          role: axRole,
          ...coordResult(cx, cy, ex, ey, ew, eh),
          ...(!elEnabled ? { enabled: false } : {}),
        }), ...extra);
      }

      // setChecked: read current toggle state; skip click if already correct
      if (setChecked !== undefined) {
        const vcx = ew > 0 ? ex + Math.round(ew / 2) : cx;
        const vcy = eh > 0 ? ey + Math.round(eh / 2) : cy;
        const readValScript =
          `ObjC.import('ApplicationServices');var s=$.AXUIElementCreateSystemWide();var r=Ref();` +
          `$.AXUIElementCopyElementAtPosition(s,${vcx},${vcy},r);` +
          `var h=r[0];if(!h){'NOEL'}else{` +
          `var vR=Ref();$.AXUIElementCopyAttributeValue(h,'AXValue',vR);` +
          `var v=ObjC.unwrap(vR[0]);v===null||v===undefined?'NULL':String(v)}`;
        const valR = await execCommand("/usr/bin/osascript", ["-l", "JavaScript", "-e", readValScript], { timeout: 2000 });
        if (valR.exitCode === 0 && valR.stdout.trim() !== "NOEL" && valR.stdout.trim() !== "NULL") {
          const rawVal = valR.stdout.trim();
          const isChecked = rawVal === "1" || rawVal.toLowerCase() === "true";
          if (isChecked === setChecked) {
            const extra = await afterAction(wait, screenshot);
            return textResult(JSON.stringify({
              alreadyCorrect: true,
              element: elText, role: axRole,
              checked: isChecked,
              ...coordResult(cx, cy, ex, ey, ew, eh),
            }), ...extra);
          }
        }
      }

      // Build click command (holdDuration uses mousedown-wait-mouseup)
      const clickCmd = holdDuration
        ? [`dd:${cx},${cy}`, `w:${holdDuration}`, `du:${cx},${cy}`]
        : [tripleClick ? `tc:${cx},${cy}` : rightClick ? `rc:${cx},${cy}` : doubleClick ? `dc:${cx},${cy}` : `c:${cx},${cy}`];
      const totalClicks = clickCount ?? 1;
      // Batch repeated clicks into single cliclick call with w: delays
      const batchCmds: string[] = [];
      for (let ci = 0; ci < totalClicks; ci++) {
        if (ci > 0) batchCmds.push("w:100");
        batchCmds.push(...clickCmd);
      }
      const clickArgs = buildCliclickArgs(batchCmds, modifiers);

      // verifyChange: capture screen hash before click
      const beforeHash = verifyChange ? await captureScreenHash() : "";

      const clickResult = await execCommand("cliclick", clickArgs, { timeout: Math.max(5000, totalClicks * 200) });
      if (clickResult.exitCode !== 0) {
        return errorResult(`Found "${elText}" at (${cx},${cy}) but click failed: ${clickResult.stderr}`);
      }

      // waitForGone: poll until element disappears from AX tree (confirms click worked)
      let goneInfo: { gone: boolean; goneAfterMs?: number } | undefined;
      if (waitForGone !== undefined) {
        // Check if the element is gone by searching for it with exact match on its actual text
        const goneScript = buildAXFindScript({
          processLine: buildAXProcessLine(app),
          text: elText, exact: true, mode: "click",
          group, window: windowIndex,
        });
        const goneDeadline = Date.now() + waitForGone;
        const clickedMs = Date.now();
        while (Date.now() < goneDeadline) {
          await new Promise(r => setTimeout(r, 300));
          const gr = await execCommand("/usr/bin/osascript", ["-e", goneScript], { timeout: 5000 });
          if (gr.exitCode !== 0 || gr.stdout.trimEnd() === "NOTFOUND") {
            goneInfo = { gone: true, goneAfterMs: Date.now() - clickedMs };
            break;
          }
        }
        if (!goneInfo) goneInfo = { gone: false };
      }

      // confirmText: poll until a DIFFERENT element appears in the AX tree (post-click verification)
      const confirmInfo = confirmText !== undefined
        ? await pollAXConfirmText(confirmText, { app: axClickConfirmApp ?? app, timeoutMs: confirmTextTimeout, window: windowIndex, group })
        : undefined;

      // confirmGoneText: poll until a DIFFERENT element DISAPPEARS from the AX tree (post-click verification)
      const confirmGoneInfo = confirmGoneText !== undefined
        ? await pollAXConfirmGoneText(confirmGoneText, { app: axClickConfirmApp ?? app, timeoutMs: confirmGoneTextTimeout, window: windowIndex, group })
        : undefined;

      // autoRetry: for binary-state elements (checkbox/radio/tab/disclosure), detect click misses.
      // Reads pre-click state via JXA hit-test, then post-click state. If unchanged, re-finds element
      // with fresh AX lookup and retries once (handles cases where element moved since initial lookup).
      let retryInfo: { retried: boolean; preValue: string; postValue: string; retryPostValue?: string } | undefined;
      const binaryRoles = ["AXCheckBox", "AXRadioButton", "AXDisclosureTriangle", "AXTab"];
      if (autoRetry && !rightClick && !hoverOnly && !doubleClick && !tripleClick && binaryRoles.includes(axRole)) {
        const vcx = ew > 0 ? ex + Math.round(ew / 2) : cx - (offsetX ?? 0);
        const vcy = eh > 0 ? ey + Math.round(eh / 2) : cy - (offsetY ?? 0);
        const hitTestScript = (hx: number, hy: number) =>
          `ObjC.import('ApplicationServices');` +
          `var s=$.AXUIElementCreateSystemWide();var r=Ref();` +
          `$.AXUIElementCopyElementAtPosition(s,${hx},${hy},r);` +
          `var h=r[0];if(!h){'NOEL'}else{` +
          `var vR=Ref();$.AXUIElementCopyAttributeValue(h,'AXValue',vR);` +
          `var v=ObjC.unwrap(vR[0]);v===null||v===undefined?'NULL':String(v)}`;
        // Read pre-click state (AX already has the element's initial position from the find)
        const preR = await execCommand("/usr/bin/osascript", ["-l", "JavaScript", "-e", hitTestScript(vcx, vcy)], { timeout: 2000 });
        const preVal = (preR.exitCode === 0 && preR.stdout.trim() !== "NOEL") ? preR.stdout.trim() : null;
        if (preVal !== null) {
          // Perform click (already done above — we're reading state after the click)
          await new Promise(r => setTimeout(r, 200)); // let UI settle
          const postR = await execCommand("/usr/bin/osascript", ["-l", "JavaScript", "-e", hitTestScript(vcx, vcy)], { timeout: 2000 });
          const postVal = (postR.exitCode === 0 && postR.stdout.trim() !== "NOEL") ? postR.stdout.trim() : null;
          if (postVal !== null && postVal === preVal) {
            // State unchanged — click may have missed. Re-find with fresh AX lookup.
            const refreshScript = buildAXFindScript({
              processLine: buildAXProcessLine(app), text: searchText || elText,
              exact: true, mode: "click", window: windowIndex, group,
            });
            const refreshR = await execCommand("/usr/bin/osascript", ["-e", refreshScript], { timeout: 5000 });
            if (refreshR.exitCode === 0) {
              const rl2 = refreshR.stdout.trimEnd().split("\n");
              if (rl2[0] === "FOUND" && rl2.length >= 10) {
                const nc = parseFoundCoords(rl2, offsetX, offsetY);
                await execCommand("cliclick", buildCliclickArgs([`c:${nc.cx},${nc.cy}`], modifiers));
                await new Promise(r => setTimeout(r, 200));
                const nvcx = parseInt(rl2[4]) + Math.round(parseInt(rl2[6]) / 2);
                const nvcy = parseInt(rl2[5]) + Math.round(parseInt(rl2[7]) / 2);
                const retryR = await execCommand("/usr/bin/osascript", ["-l", "JavaScript", "-e", hitTestScript(nvcx, nvcy)], { timeout: 2000 });
                const retryVal = (retryR.exitCode === 0 && retryR.stdout.trim() !== "NOEL") ? retryR.stdout.trim() : undefined;
                retryInfo = { retried: true, preValue: preVal, postValue: postVal, ...(retryVal !== undefined ? { retryPostValue: retryVal } : {}) };
              }
            } else {
              retryInfo = { retried: false, preValue: preVal, postValue: postVal };
            }
          }
        }
      }

      // thenType: type text into focused element after clicking (clipboard paste for reliable Unicode)
      let thenTyped: string | undefined;
      if (thenType !== undefined) {
        await new Promise(r => setTimeout(r, 100)); // brief settle after click
        const { pbcopyText } = await import("../../utils/pbcopy.js");
        await pbcopyText(thenType);
        const pasteScript = `tell application "System Events"
${app ? `tell process ${JSON.stringify(app)}\n` : ""}keystroke "a" using command down
delay 0.05
keystroke "v" using command down${app ? "\nend tell" : ""}
end tell`;
        await execCommand("/usr/bin/osascript", ["-e", pasteScript], { timeout: 3000 });
        thenTyped = thenType;
        if (thenTypeSubmit) {
          await new Promise(r => setTimeout(r, 80));
          const returnScript = `tell application "System Events"
${app ? `tell process ${JSON.stringify(app)}\n` : ""}key code 36${app ? "\nend tell" : ""}
end tell`;
          await execCommand("/usr/bin/osascript", ["-e", returnScript], { timeout: 3000 });
        }
        await new Promise(r => setTimeout(r, 100));
      }

      // thenPress: press a named key after clicking (for toggle, delete, confirm, navigation)
      let thenPressed: string | undefined;
      if (thenPress !== undefined) {
        await new Promise(r => setTimeout(r, 100)); // brief settle after click
        const pressScript = buildPressKeyAS(thenPress, app ? `process ${JSON.stringify(app)}` : undefined);
        await execCommand("/usr/bin/osascript", ["-e", pressScript], { timeout: 3000 });
        thenPressed = thenPress;
        await new Promise(r => setTimeout(r, 80));
      }

      // thenPressKeys: press a sequence of named keys after clicking
      let thenPressedKeys: string[] | undefined;
      if (thenPressKeys !== undefined && thenPressKeys.length > 0) {
        await new Promise(r => setTimeout(r, 100));
        for (const key of thenPressKeys) {
          const kScript = buildPressKeyAS(key, app ? `process ${JSON.stringify(app)}` : undefined);
          await execCommand("/usr/bin/osascript", ["-e", kScript], { timeout: 3000 });
          await new Promise(r => setTimeout(r, 80));
        }
        thenPressedKeys = thenPressKeys;
      }

      // thenClickText: click a different element by label after the primary click
      let thenClicked: string | undefined;
      if (thenClickText !== undefined) {
        await new Promise(r => setTimeout(r, 100));
        const thenClickScript = buildAXFindScript({
          processLine: buildAXProcessLine(app), text: thenClickText, mode: "click", exact: thenClickExact,
        });
        const thenClickResult = await axRetryLoop(thenClickScript, "ax_click:thenClickText", { text: thenClickText, app, retryTimeout: thenClickTimeout ?? 2000 });
        if ("error" in thenClickResult) return thenClickResult.error;
        const tcLines = thenClickResult.output.trimEnd().split("\n");
        const { cx: tcCx, cy: tcCy } = parseFoundCoords(tcLines);
        await execCommand("cliclick", [`c:${tcCx},${tcCy}`]);
        thenClicked = tcLines[1] || thenClickText;
        await new Promise(r => setTimeout(r, 80));
      }

      // thenScroll: scroll at element center after clicking (expand-then-scroll patterns)
      let thenScrolled: number | undefined;
      if (thenScroll !== undefined) {
        await new Promise(r => setTimeout(r, 80));
        const scrollAmt = -thenScroll; // positive = down → negative CG delta
        const scrollScr = `ObjC.import('CoreGraphics');var ev=$.CGEventCreateScrollWheelEvent(null,1,2,${scrollAmt},0);$.CGEventPost($.kCGHIDEventTap,ev);`;
        await execCommand("/usr/bin/osascript", ["-l", "JavaScript", "-e", scrollScr], { timeout: 3000 });
        thenScrolled = thenScroll;
        await new Promise(r => setTimeout(r, 80));
      }

      // verifyChange: take after screenshot and compare hashes
      let screenChanged: boolean | undefined;
      if (verifyChange && beforeHash) {
        await new Promise(r => setTimeout(r, 300));
        const afterHash = await captureScreenHash();
        screenChanged = afterHash !== "" && afterHash !== beforeHash;
      }

      // thenReadAttr: read named AX attribute of clicked element after all post-click steps
      let clickThenReadAttrValue: string | null | undefined;
      if (clickThenReadAttr !== undefined) {
        const raCx = ew > 0 ? ex + Math.round(ew / 2) : cx - (offsetX ?? 0);
        const raCy = eh > 0 ? ey + Math.round(eh / 2) : cy - (offsetY ?? 0);
        const raName = JSON.stringify(clickThenReadAttr);
        const raScript =
          `ObjC.import('ApplicationServices');` +
          `var s=$.AXUIElementCreateSystemWide();var r=Ref();` +
          `$.AXUIElementCopyElementAtPosition(s,${raCx},${raCy},r);` +
          `var h=r[0];if(!h){'NOEL'}else{` +
          `var vR=Ref();var code=$.AXUIElementCopyAttributeValue(h,${raName},vR);` +
          `if(code!==0){'ERR:'+code}else{` +
          `var v=ObjC.unwrap(vR[0]);v===null||v===undefined?'NULL':String(v)}}`;
        const raR = await execCommand("/usr/bin/osascript", ["-l", "JavaScript", "-e", raScript], { timeout: 3000 });
        if (raR.exitCode === 0) {
          const raw = raR.stdout.trim();
          clickThenReadAttrValue = raw === "NULL" ? null : (raw.startsWith("ERR:") || raw === "NOEL") ? undefined : raw;
        }
      }

      // Parallelize: post-click verify (direct AX hit-test at known coords) + afterAction (both independent reads)
      const verifyPromise = verify
        ? (async (): Promise<Record<string, unknown> | undefined> => {
            await new Promise(r => setTimeout(r, 200)); // let UI settle
            try {
              // Use direct hit-test at element center instead of full tree traversal (~10x faster)
              const vcx = ew > 0 ? ex + Math.round(ew / 2) : cx - (offsetX ?? 0);
              const vcy = eh > 0 ? ey + Math.round(eh / 2) : cy - (offsetY ?? 0);
              const verifyScript =
                `ObjC.import('AppKit');ObjC.import('ApplicationServices');` +
                `var sysEl=$.AXUIElementCreateSystemWide();var ref=Ref();` +
                `$.AXUIElementCopyElementAtPosition(sysEl,${vcx},${vcy},ref);` +
                `var hit=ref[0];if(!hit){'NOEL'}else{` +
                `var rR=Ref();$.AXUIElementCopyAttributeValue(hit,$.kAXRoleAttribute,rR);` +
                `var vR=Ref();$.AXUIElementCopyAttributeValue(hit,'AXValue',vR);` +
                `var role=ObjC.unwrap(rR[0])||'';` +
                `var val=ObjC.unwrap(vR[0]);` +
                `JSON.stringify({role:role,value:val===null||val===undefined?null:String(val)})}`;
              const vr = await execCommand("/usr/bin/osascript", ["-l", "JavaScript", "-e", verifyScript], { timeout: 3000 });
              if (vr.exitCode === 0 && vr.stdout.trim() !== "NOEL") {
                let vParsed: { role: string; value: string | null } | null = null;
                try { vParsed = JSON.parse(vr.stdout.trim()); } catch { /* ignore */ }
                if (vParsed) {
                  const info: Record<string, unknown> = { elementFound: true, role: vParsed.role };
                  if (["AXCheckBox", "AXRadioButton", "AXDisclosureTriangle", "AXTab"].includes(vParsed.role)) {
                    info.checked = vParsed.value === "1";
                  }
                  return info;
                }
              }
            } catch { /* best-effort */ }
            return undefined;
          })()
        : Promise.resolve(undefined);

      const elapsed = Date.now() - t0;
      const [verifyInfo, extra] = await Promise.all([verifyPromise, afterAction(wait, screenshot)]);
      return textResult(JSON.stringify({
        ...(ifExists ? { exists: true } : {}),
        clicked: elText,
        role: axRole,
        ...coordResult(cx, cy, ex, ey, ew, eh),
        ...(totalClicks > 1 ? { count: totalClicks } : {}),
        ...(modifiers?.length ? { modifiers } : {}),
        ...(!elEnabled ? { enabled: false, warning: "Element is DISABLED — click may have no effect" } : {}),
        ...(verifyInfo ? { verify: verifyInfo } : {}),
        ...(goneInfo ? { waitForGone: goneInfo } : {}),
        ...(confirmInfo ? { confirmText: confirmInfo } : {}),
        ...(confirmGoneInfo ? { confirmGoneText: confirmGoneInfo } : {}),
        ...(retryInfo ? { autoRetry: retryInfo } : {}),
        ...(scrollStepsUsed > 0 ? { scrolledSteps: scrollStepsUsed } : {}),
        ...(thenTyped !== undefined ? { thenTyped, submitted: thenTypeSubmit === true } : {}),
        ...(thenPressed !== undefined ? { thenPressed } : {}),
        ...(thenPressedKeys !== undefined ? { thenPressedKeys } : {}),
        ...(thenClicked !== undefined ? { thenClicked } : {}),
        ...(thenScrolled !== undefined ? { thenScrolled } : {}),
        ...(clickThenReadAttrValue !== undefined ? { thenReadAttr: clickThenReadAttr, thenReadAttrValue: clickThenReadAttrValue } : {}),
        ...(screenChanged !== undefined ? { screenChanged } : {}),
        ...(elapsed >= 500 ? { elapsed: `${(elapsed / 1000).toFixed(1)}s` } : {}),
        ...(appWarn ? { appWarning: appWarn.trim() } : {}),
      }), ...extra);
    }
  );

  server.registerTool(
    "ax_action",
    {
      title: "Perform AX Action on UI Element",
      description:
        "Perform an Accessibility action on a native macOS UI element found by text. " +
        "Actions: 'press' (click buttons/tabs), 'confirm' (confirm dialogs), 'showMenu' (open popup menus), " +
        "'increment'/'decrement' (sliders), 'setValue' (set text field value directly via AX API), " +
        "'scrollToVisible' (scroll parent container to make element visible — useful for off-screen items in long lists). " +
        "For setValue, provide the 'value' param. This is more reliable than type_text for native apps " +
        "because it sets the value directly without keystroke timing issues. " +
        "Returns element value after action — for checkboxes/tabs returns checked:bool, for sliders returns numeric value. " +
        "Use 'group' to scope search to a UI region (faster for complex apps). " +
        "Use 'nearText' to find an anchor element by text and use its center as the proximity anchor — one-call alternative to read_ui+near.",
      inputSchema: z.object({
        app: z.string().optional()
          .describe("App name. If omitted, uses frontmost app."),
        text: z.string().optional()
          .describe("Text to search for (case-insensitive substring match on element label/value/description). Omit to use role+near positioning (text-free mode requires near+role)."),
        texts: z.array(z.string()).optional()
          .describe("Array of candidate texts to try in order — performs the action on the first one found. Use when element label varies by state or context (e.g. texts:['Save','OK','Apply']). Cannot combine with text, regex, near, or nearText."),
        exact: z.boolean().optional()
          .describe("If true, match text exactly (case-insensitive) instead of substring."),
        regex: z.boolean().optional()
          .describe("If true, text is treated as a regex pattern (case-insensitive). Overrides 'exact'. Use for complex matching like 'Save.*As' or '\\\\d+ items'."),
        action: z.enum(["press", "confirm", "showMenu", "increment", "decrement", "setValue", "scrollToVisible", "pick", "focus", "getValue", "listOptions", "readAttr", "readAll", "getActions"])
          .describe("AX action to perform. 'scrollToVisible' scrolls the parent scroll area to make the element visible. 'pick' selects a specific option from a popup button — provide the option text in 'value'. 'focus' sets AX focus on the element. 'getValue' reads the element's current value without performing any action (useful for verification). 'listOptions' reads all available options from a popup/combobox without opening it — returns an options[] array. 'readAttr' reads a named AX attribute — provide the attribute name in 'attr' (e.g. AXURL, AXDocument, AXFilename, AXTitle, AXHelp, AXIdentifier, AXDescription). 'readAll' reads ALL AX attributes of the element and returns them as a {attributes:Record<string,string>} object — use for debugging unknown elements to discover what attributes are available. 'getActions' lists all AX actions supported by the element (returns {actions:string[]}) — use to discover whether an element supports press/confirm/showMenu etc. before attempting them."),
        value: z.string().optional()
          .describe("Value to set (for 'setValue' on text fields, or for 'pick' to select a popup option by its title)"),
        attr: z.string().optional()
          .describe("AX attribute name to read when action is 'readAttr' (e.g. 'AXURL', 'AXDocument', 'AXFilename', 'AXTitle', 'AXHelp', 'AXIdentifier', 'AXDescription', 'AXNumberOfCharacters'). Returns the raw string value of the attribute."),
        pickIndex: z.number().int().min(0).optional()
          .describe("For 'pick' action: select the Nth option (0-based index) instead of matching by title. Useful when option text is unknown or numeric. Cannot combine with 'value'."),
        pickRegex: z.boolean().optional()
          .describe("For 'pick' action: treat 'value' as a regex pattern (case-insensitive) and select the first option matching it. Useful for locale-aware selection where the exact option text varies (e.g. pickRegex:true, value:'english|anglais'). Requires action:'pick' and value. Cannot combine with pickIndex."),
        count: z.number().int().min(1).max(100).optional()
          .describe("Repeat increment/decrement this many times (default 1). Only for increment/decrement actions."),
        stepTo: z.string().optional()
          .describe("For increment/decrement: keep stepping until the element's value reaches this target (numeric comparison). E.g. stepTo:'75' steps a slider to 75. Stops at 200 steps max to prevent infinite loops. Cannot combine with count, trackChange, or waitForChange. Returns stepsUsed in result."),
        role: z.string().optional()
          .describe("Filter by role: 'button', 'checkbox', 'input', 'search', 'popup', 'slider', 'radio', 'text', 'image', 'menu', 'link', 'progress', 'disclosure', 'tab'. 'search' targets AXSearchField (native search boxes); 'input' matches text fields, text areas, and search fields."),
        group: z.string().optional()
          .describe("Scope to UI group: 'toolbar', 'sidebar', 'content', or AX role like 'split group 1'. Use read_ui(group:'list') to discover groups."),
        window: z.number().int().min(1).optional()
          .describe("Window index (1-based). Defaults to 1 (frontmost). Use 2 for second window, etc."),
        windowTitle: z.string().optional()
          .describe("Target window by title substring instead of index. Cannot combine with 'window'."),
        index: z.number().optional()
          .describe("0-based index when multiple elements match (default: 0)"),
        timeout: z.number().optional()
          .describe("Auto-retry timeout in ms. If element not found, retries every 500ms until timeout."),
        waitEnabled: z.number().optional()
          .describe("If element is found but disabled, retry every 500ms up to this timeout (ms) before performing the action. Useful for buttons that become enabled after form completion or loading."),
        near: z.object({
          x: z.number().describe("X coordinate"),
          y: z.number().describe("Y coordinate"),
          radius: z.number().optional().describe("Max distance in pixels (default 300). Only elements within this radius are considered."),
        }).optional()
          .describe("When multiple elements match, pick the one closest to this screen coordinate before performing the action. Useful when the same label appears multiple times (e.g. 'Delete' buttons in a list). Combine with screenshotCoords:true for screenshot pixel coords."),
        nearText: z.string().optional()
          .describe("Anchor element text — finds this element first and uses its center as the 'near' coordinate. One-call alternative to 'read_ui then near'. Cannot combine with near."),
        nearTextExact: z.boolean().optional()
          .describe("If true, nearText uses exact match. Default: substring."),
        region: z.object({
          x: z.number().describe("Left edge (screen pixels, or screenshot pixels if screenshotCoords:true)"),
          y: z.number().describe("Top edge"),
          width: z.number().describe("Width of the bounding box"),
          height: z.number().describe("Height of the bounding box"),
        }).optional()
          .describe("Bounding box filter: perform action on the FIRST matching element whose center falls within this rectangle. Same concept as near but rectangular instead of circular. Useful for rows/columns of repeated controls (e.g. checkboxes in a specific column). Cannot combine with near, nearText, or scrollUntilFound."),
        screenshotCoords: z.boolean().optional()
          .describe("If true, 'near' or 'region' coordinates are in screenshot pixel space and will be auto-scaled to screen coordinates."),
        waitForGone: z.number().optional()
          .describe("After performing the action, poll until this element disappears from the AX tree. Value is max wait time in ms. Only meaningful for press/confirm actions that trigger navigation or removal. Returns {gone:true, goneAfterMs:N} or {gone:false}."),
        scrollUntilFound: z.boolean().optional()
          .describe("If true and element is not found, scroll the app window (down by default) and retry — up to 10 times. Useful for actions on elements below the fold in long settings pages or lists."),
        scrollDirection: z.enum(["down", "up", "right", "left"]).optional()
          .describe("Direction to scroll when scrollUntilFound:true. Default: 'down'."),
        scrollStep: z.number().int().min(1).max(100).optional()
          .describe("Lines to scroll per attempt when scrollUntilFound:true. Default: 10."),
        trackChange: z.boolean().optional()
          .describe("If true, reads the element's value BEFORE performing the action, then returns both beforeValue and afterValue with a 'changed' boolean. Useful for confirming increment/decrement/setValue/toggle actually changed the element. Adds ~50ms overhead for an extra AX value read."),
        waitForChange: z.number().optional()
          .describe("After performing the action, poll the element's value every 200ms until it differs from the pre-action value. Value is max wait time in ms (e.g. 3000 for 3s). Implies trackChange (reads before value automatically). Returns {waitedForChange:{changed:bool, newValue?, waitedMs:N}}. Useful for async-updating fields: progress indicators, calculated results, search auto-complete."),
        wait: z.number().optional()
          .describe("Milliseconds to wait after action."),
        screenshot: z.boolean().optional()
          .describe("If true, capture a screenshot after the action."),
        thenPress: z.string().optional()
          .describe("After performing the action, press this named key. Named keys: return, tab, space, delete, esc, escape, fwd-delete, arrow-up, arrow-down, arrow-left, arrow-right, enter. Single characters also work. Useful for: press Return after setValue to confirm, press Escape to dismiss after a toggle, press Tab to advance focus after filling a field. Cannot combine with thenType."),
        thenPressKeys: z.array(z.string()).optional()
          .describe("After performing the action, press this sequence of named keys (one by one with 80ms delays). E.g. ['tab', 'tab', 'return'] to navigate and confirm. Cannot combine with thenPress. Same key names as thenPress."),
        thenType: z.string().optional()
          .describe("After performing the action, type this text into the focused element. Uses clipboard paste (Cmd+A+V) for reliable Unicode support. Overwrites clipboard. Useful for: ax_action(text:'Rename',action:'press',thenType:'New Name') renames in one call. Cannot combine with thenPress."),
        thenTypeSubmit: z.boolean().optional()
          .describe("If true along with thenType, press Return after typing to submit."),
        ensureValue: z.boolean().optional()
          .describe("For setValue only: read current value first; if it already matches 'value', skip the action and return {alreadyCorrect:true}. Prevents unnecessary AX value changes that may trigger events or animations. Uses a quick getValue call before the setValue."),
        valueMode: z.enum(["replace", "append", "prepend"]).optional()
          .describe("For setValue only: how to combine the new value with existing field content. 'replace' (default) replaces entirely. 'append' adds value to the end of existing text. 'prepend' inserts value at the start. Reads current value first, then combines. Useful for adding to existing text without clearing it."),
        thenReadAttr: z.string().optional()
          .describe("After performing the action, read this named AX attribute from the same element and include its value in the result as 'thenReadAttrValue'. E.g. thenReadAttr:'AXValue' reads the element's value after setValue/increment/decrement; thenReadAttr:'AXURL' reads the URL after pressing a link. Runs JXA hit-test at element center after all post-action steps."),
        confirmText: z.string().optional()
          .describe("After performing the action, poll the AX tree until this text APPEARS — confirms the action triggered the expected response. Returns {confirmed:bool, confirmedAfterMs:N}. Useful for press/confirm actions that trigger UI changes."),
        confirmTextTimeout: z.number().optional()
          .describe("Timeout in ms for confirmText polling (default 3000ms)."),
        confirmGoneText: z.string().optional()
          .describe("After performing the action, poll the AX tree until this text DISAPPEARS — confirms the action dismissed/cleared a UI element. Inverse of confirmText. Returns {confirmGone:bool, confirmGoneAfterMs?:N}. Cannot combine with waitForGone."),
        confirmGoneTextTimeout: z.number().optional()
          .describe("Timeout in ms for confirmGoneText polling (default 3000ms)."),
        confirmApp: z.string().optional()
          .describe("App to poll AX tree in for confirmText/confirmGoneText. Defaults to the same 'app' as the action target. Use when the action in one app triggers a UI change in a different app."),
        ifExists: z.boolean().optional()
          .describe("If true, return {exists:false} instead of an error when the element is not found. Useful for conditional actions: perform an action only if the element is currently present. On success, result includes exists:true."),
        thenClickText: z.string().optional()
          .describe("After performing the action, click a DIFFERENT element by this text label. Useful for action-then-select patterns (e.g. press a popup to open it, then pick an item). Cannot combine with thenType."),
        thenClickExact: z.boolean().optional()
          .describe("If true, thenClickText uses exact case-insensitive match. Default: substring."),
        thenClickTimeout: z.number().optional()
          .describe("Retry timeout in ms for thenClickText lookup (default: 2000ms)."),
        verifyChange: z.boolean().optional()
          .describe("If true, take a screenshot before and after the action and compare them. Returns {screenChanged:bool} indicating whether any visual change was detected. Adds ~400ms overhead."),
        thenScroll: z.number().optional()
          .describe("After performing the action, scroll this many lines at the element's screen position. Positive = scroll down, negative = scroll up. Useful after pressing a disclosure triangle (scroll to see new items)."),
      }),
    },
    async ({ app, text: textParam, texts, exact, regex: regexMatch, action, value: valueParm, attr, pickIndex, pickRegex, count, stepTo, role: roleFilter, group, window: windowIndexRaw, windowTitle, index, timeout: retryTimeout, waitEnabled, waitForGone: axActionWaitForGone, near, nearText, nearTextExact, region: axRegion, screenshotCoords, scrollUntilFound, scrollDirection, scrollStep, trackChange, waitForChange, wait, screenshot, thenPress, thenPressKeys: axThenPressKeys, thenType: axThenType, thenTypeSubmit: axThenTypeSubmit, ensureValue, valueMode, thenReadAttr: axThenReadAttr, confirmText: axConfirmText, confirmTextTimeout: axConfirmTextTimeout, confirmGoneText: axConfirmGoneText, confirmGoneTextTimeout: axConfirmGoneTextTimeout, confirmApp: axActionConfirmApp, ifExists, thenClickText: axThenClickText, thenClickExact: axThenClickExact, thenClickTimeout: axThenClickTimeout, verifyChange: axVerifyChange, thenScroll: axThenScroll }) => {
      let value = valueParm;
      let text = textParam ?? "";
      // Resolve windowTitle → windowIndex if needed
      if (windowTitle !== undefined && windowIndexRaw !== undefined) {
        return errorResult("Cannot combine window and windowTitle — both specify the target window. Use one or the other.");
      }
      let windowIndex = windowIndexRaw;
      if (windowTitle !== undefined) {
        const resolved = await resolveWindowTitle(app, windowTitle);
        if (resolved === null) return errorResult(`No window with title containing "${windowTitle}" found in ${app ?? "frontmost app"}.`);
        windowIndex = resolved;
      }
      // Validate texts[] conflicts
      if (texts && texts.length > 0) {
        if (textParam !== undefined) return errorResult("Cannot combine text and texts — use one or the other. texts[] tries each candidate in order; text matches a single label.");
        if (regexMatch) return errorResult("Cannot combine texts and regex — regex applies to a single text pattern. Use text+regex for pattern matching.");
        if (near || nearText) return errorResult("Cannot combine texts with near/nearText — proximity disambiguation requires a single resolved text.");
      }
      // texts[]: try each candidate, use first found
      if (texts && texts.length > 0) {
        let resolved: string | null = null;
        for (const t of texts) {
          const s = buildAXFindScript({ processLine: buildAXProcessLine(app), text: t, roleFilter, group, window: windowIndex, mode: "click" });
          const r = await execCommand("/usr/bin/osascript", ["-e", s], { timeout: 10000 });
          if (r.exitCode === 0 && r.stdout.trimEnd().split("\n")[0] === "FOUND") { resolved = t; break; }
        }
        if (resolved === null) {
          return errorResult(`None of the candidate texts were found in ${app ?? "frontmost app"}: ${texts.map(t => `"${t}"`).join(", ")}`);
        }
        text = resolved;
      }
      // Validate action-specific params
      if (!text && regexMatch) {
        return errorResult("regex requires non-empty text.");
      }
      if (!text && !near && !nearText && !axRegion) {
        return errorResult("Provide 'text' to find the element by label, 'texts' with candidate labels, 'near' + 'role' to find by position (text-free mode), 'nearText' to find by proximity to an anchor element, or 'region' to find by bounding box.");
      }
      if (axRegion && !text && !roleFilter) {
        return errorResult("region without text requires role — specify which element type to target within the region (e.g. role:'button', role:'checkbox').");
      }
      if (axRegion && near) {
        return errorResult("Cannot combine region and near — both are spatial filters. Use one or the other.");
      }
      if (axRegion && nearText) {
        return errorResult("Cannot combine region and nearText — both are spatial filters. Use one or the other.");
      }
      if (axRegion && scrollUntilFound) {
        return errorResult("Cannot combine region and scrollUntilFound — region collects all matches at once and does not support iterative scrolling.");
      }
      if (near && nearText) {
        return errorResult("Cannot combine near and nearText — use one or the other.");
      }
      if (value !== undefined && action !== "setValue" && action !== "pick") {
        return errorResult(`'value' param is only for setValue and pick actions, not '${action}'.`);
      }
      if (pickIndex !== undefined && action !== "pick") {
        return errorResult(`'pickIndex' param is only for the pick action, not '${action}'.`);
      }
      if (value !== undefined && pickIndex !== undefined) {
        return errorResult("Cannot combine 'value' and 'pickIndex' — use one to select popup option by title or the other by 0-based index.");
      }
      if (pickRegex) {
        if (action !== "pick") return errorResult("pickRegex is only for action:'pick' — it treats value as a regex to match against available options.");
        if (!value) return errorResult("pickRegex requires value — provide a regex pattern to match against popup options.");
        if (pickIndex !== undefined) return errorResult("Cannot combine pickRegex and pickIndex — use pickRegex to find option by pattern, or pickIndex to select by position.");
      }
      if (action === "setValue" && value === undefined) {
        return errorResult("'setValue' action requires a 'value' param — the string to set on the element. Without value, the field would be silently cleared (set to empty string).");
      }
      if (ensureValue && action !== "setValue") {
        return errorResult(`ensureValue is only for setValue action — it reads current value before setting to skip if already matching. Not applicable to '${action}'.`);
      }
      if (valueMode !== undefined && action !== "setValue") {
        return errorResult(`valueMode is only for setValue action — it controls how new value combines with existing text. Not applicable to '${action}'.`);
      }
      if (ensureValue && value === undefined) {
        return errorResult("ensureValue requires 'value' to compare against — provide the target value string.");
      }
      if (count !== undefined && action !== "increment" && action !== "decrement") {
        return errorResult(`'count' param is only for increment/decrement actions, not '${action}'.`);
      }
      if (stepTo !== undefined && action !== "increment" && action !== "decrement") {
        return errorResult(`'stepTo' is only for increment/decrement actions — it steps a slider to a target value.`);
      }
      if (action === "readAttr" && !attr) {
        return errorResult("'readAttr' action requires 'attr' — provide the AX attribute name to read (e.g. attr:'AXURL', attr:'AXDocument').");
      }
      if (attr && action !== "readAttr") {
        return errorResult(`'attr' param is only used with action:'readAttr', not '${action}'. To read element value, use action:'getValue'.`);
      }
      if (stepTo !== undefined && count !== undefined) {
        return errorResult("Cannot combine stepTo and count — stepTo steps until target value is reached; count repeats a fixed number of times.");
      }
      if (stepTo !== undefined && trackChange) {
        return errorResult("Cannot combine stepTo and trackChange — stepTo already tracks the value through each step.");
      }
      if (stepTo !== undefined && waitForChange !== undefined) {
        return errorResult("Cannot combine stepTo and waitForChange — they both track value changes; use stepTo for slider targeting.");
      }
      if (exact && regexMatch) {
        return errorResult("Cannot combine exact and regex — regex already resolves to an exact match internally.");
      }
      if (near && index !== undefined) {
        return errorResult("Cannot combine near and index — near picks by proximity so index-based disambiguation is redundant and would be silently ignored.");
      }
      if (screenshotCoords && !near && !nearText && !axRegion) {
        return errorResult("screenshotCoords requires near, nearText, or region — it scales spatial coordinates from screenshot pixels to screen pixels. Without these params, screenshotCoords has no effect.");
      }
      if (near && action === "pick") {
        return errorResult("Cannot combine near and action:'pick' — pick uses a different code path (AXShowMenu) that does not support proximity-based element selection.");
      }
      if (axActionWaitForGone !== undefined && action !== "press" && action !== "confirm") {
        return errorResult(`waitForGone only makes sense with press/confirm actions that trigger UI removal — not '${action}'.`);
      }
      if (axConfirmText !== undefined && axActionWaitForGone !== undefined) {
        return errorResult("Cannot combine confirmText and waitForGone in ax_action — both are post-action verification methods. Use one or the other.");
      }
      if (axConfirmTextTimeout !== undefined && axConfirmText === undefined) {
        return errorResult("confirmTextTimeout requires confirmText — provide the text to wait for after the action.");
      }
      if (axConfirmGoneText !== undefined && axActionWaitForGone !== undefined) {
        return errorResult("Cannot combine confirmGoneText and waitForGone in ax_action — both wait for element disappearance. Use waitForGone to watch the ACTED-ON element disappear, or confirmGoneText to watch a DIFFERENT element disappear.");
      }
      if (axConfirmGoneTextTimeout !== undefined && axConfirmGoneText === undefined) {
        return errorResult("confirmGoneTextTimeout requires confirmGoneText — provide the text to wait for disappearance after the action.");
      }
      if (waitEnabled && (action === "getValue" || action === "scrollToVisible")) {
        return errorResult(`waitEnabled is not applicable to action '${action}' — it only retries when the element is disabled before performing destructive actions (press/setValue/etc). '${action}' works on disabled elements as-is.`);
      }
      if (scrollUntilFound && (near || nearText)) {
        return errorResult("Cannot combine scrollUntilFound with near/nearText — scrollUntilFound uses the normal AX search path which is incompatible with proximity-based selection.");
      }
      if (scrollUntilFound && !text) {
        return errorResult("scrollUntilFound requires text — it searches for the element by text label while scrolling.");
      }
      if (scrollUntilFound && (action === "scrollToVisible" || action === "pick" || action === "listOptions")) {
        return errorResult(`scrollUntilFound cannot be combined with action '${action}'.`);
      }
      if ((scrollDirection || scrollStep !== undefined) && !scrollUntilFound) {
        return errorResult("scrollDirection/scrollStep require scrollUntilFound:true.");
      }
      if (axThenType !== undefined && thenPress !== undefined) {
        return errorResult("Cannot combine thenType and thenPress — use thenTypeSubmit:true to press Return after typing, or use thenPress alone for other keys.");
      }
      if (axThenPressKeys !== undefined && thenPress !== undefined) {
        return errorResult("Cannot combine thenPress and thenPressKeys — use thenPressKeys for multiple keys, thenPress for a single key.");
      }
      if (axThenTypeSubmit && axThenType === undefined) {
        return errorResult("thenTypeSubmit requires thenType — provide text to type before submitting.");
      }
      if (axThenClickText !== undefined && axThenType !== undefined) {
        return errorResult("Cannot combine thenClickText and thenType — both happen after the action. Use one or the other.");
      }
      if (axThenClickExact !== undefined && axThenClickText === undefined) {
        return errorResult("thenClickExact requires thenClickText — provide element text to click after the action.");
      }
      if (axThenClickTimeout !== undefined && axThenClickText === undefined) {
        return errorResult("thenClickTimeout requires thenClickText — provide element text to click after the action.");
      }
      if (waitForChange !== undefined && waitForChange <= 0) {
        return errorResult("waitForChange must be a positive number (ms timeout).");
      }
      if (waitForChange !== undefined && (near || nearText)) {
        return errorResult("Cannot combine waitForChange with near/nearText — after the action, the element is re-found by exact label text; proximity-based selection is not supported for polling.");
      }
      // waitForChange implies readBeforeAction (we need the before value to detect change)
      const effectiveTrackChange = trackChange === true || waitForChange !== undefined;
      const t0 = Date.now();
      // Regex mode: resolve pattern to exact text first
      let searchText = text;
      let useExact = exact;
      let resolvedIndex = index;
      if (regexMatch) {
        const resolved = await resolveRegexToText({
          pattern: text, processLine: buildAXProcessLine(app),
          roleFilter, index, group, window: windowIndex, retryTimeout,
        });
        if ("error" in resolved) return errorResult(resolved.error);
        searchText = resolved.text;
        useExact = true;
        resolvedIndex = resolved.sameTextIndex;
      }
      // nearText: resolve anchor element to coordinates, then use as near
      let resolvedNearAction = near;
      if (nearText && action !== "pick") {
        const anchorScript = buildAXFindScript({
          processLine: buildAXProcessLine(app),
          text: nearText,
          exact: nearTextExact !== false ? nearTextExact : undefined,
          mode: "click",
          group,
          window: windowIndex,
        });
        const anchorResult = await axRetryLoop(anchorScript, "ax_action nearText", { text: nearText, app, retryTimeout });
        if ("error" in anchorResult) {
          return errorResult(`nearText element "${nearText}" not found — cannot resolve anchor coordinates.`);
        }
        const anchorLines = anchorResult.output.split("\n");
        const anchorCx = parseFloat(anchorLines[2]);
        const anchorCy = parseFloat(anchorLines[3]);
        if (!isNaN(anchorCx) && !isNaN(anchorCy)) {
          resolvedNearAction = { x: anchorCx, y: anchorCy };
        }
      }
      // Near filter: collect all matching elements, pick closest, resolve to index for the main action flow.
      // Skipped for pick (popup-specific script) and regex mode (regex already resolves to unique element).
      if (resolvedNearAction && action !== "pick" && !regexMatch) {
        let nearX = resolvedNearAction.x, nearY = resolvedNearAction.y;
        if (screenshotCoords && near) { // screenshotCoords only scales explicit near coords (not nearText-resolved)
          const wb = app ? await getWindowBounds(app) : null;
          if (wb) {
            const scale = wb.width / 1280;
            nearX = Math.round(wb.x + near.x * scale);
            nearY = Math.round(wb.y + near.y * scale);
          } else {
            const scale = getScreenshotScale(await getAllDisplayBounds());
            nearX = Math.round(near.x * scale);
            nearY = Math.round(near.y * scale);
          }
        }
        const nearRadius = resolvedNearAction.radius ?? 300;
        const allScript = buildAXFindAllScript({
          processLine: buildAXProcessLine(app),
          text: searchText,
          roleFilter,
          group,
          window: windowIndex,
          exact: useExact,
          maxItems: 50,
        });
        const allResult = await execCommand("/usr/bin/osascript", ["-e", allScript], { timeout: 10000 });
        if (allResult.exitCode === 0 && allResult.stdout.trim() !== "NOTFOUND") {
          const tokens = allResult.stdout.trimEnd().split("M\n").filter(t => t.trim());
          let bestIdx = 0;
          let bestDist = Infinity;
          let nearFound = false;
          tokens.forEach((token, i) => {
            const lines = token.split("\n");
            if (lines.length < 3) return;
            const cx = parseInt(lines[1], 10);
            const cy = parseInt(lines[2], 10);
            if (isNaN(cx) || isNaN(cy)) return;
            const dist = Math.sqrt((cx - nearX) ** 2 + (cy - nearY) ** 2);
            if (dist <= nearRadius && dist < bestDist) {
              bestDist = dist;
              bestIdx = i;
              nearFound = true;
            }
          });
          if (nearFound) {
            const nearestToken = tokens[bestIdx];
            const nearestLines = nearestToken.split("\n");
            const nearestText = nearestLines[0] || "";
            if (!text && !nearestText) {
              // Label-free element in role-only near mode — buildAXFindScript can't target by text
              return errorResult(`Found a label-free ${roleFilter || "element"} near (${nearX}, ${nearY}) but ax_action cannot perform actions on label-free elements (no text label to target with AX traversal). Use ax_click instead.`);
            }
            if (!text && nearestText) {
              // Resolve index among same-text elements so buildAXFindScript targets correctly.
              // buildAXFindAllScript counts all role matches (including label-free), but buildAXFindScript
              // only counts text-bearing matches. Re-count the target's position among same-text elements.
              let sameTextIdx = 0;
              for (let i = 0; i < bestIdx; i++) {
                const t = (tokens[i].split("\n")[0] || "").toLowerCase();
                if (t === nearestText.toLowerCase()) sameTextIdx++;
              }
              searchText = nearestText;
              useExact = true;
              resolvedIndex = sameTextIdx;
            } else {
              resolvedIndex = bestIdx;
            }
          } else if (!text) {
            // Role-only near: elements exist but none within radius — fail fast with helpful error
            return errorResult(`No ${roleFilter || "element"} found within ${nearRadius}px of (${nearX}, ${nearY}). ${tokens.length} ${roleFilter || "element"}(s) found but all are outside the radius. Try increasing near.radius.`);
          }
        } else if (!text) {
          // Role-only near: no elements of this role found at all in the AX tree
          return errorResult(`No ${roleFilter || "element"} found in ${app || "frontmost app"} for role-only near mode. Check the app is running and the role filter is correct.`);
        }
      }
      // Region filter: collect all matching elements, pick first with center inside bounding box,
      // resolve to searchText+resolvedIndex for the main action flow (same as near).
      if (axRegion && action !== "pick" && !regexMatch) {
        let rx = axRegion.x, ry = axRegion.y, rw = axRegion.width, rh = axRegion.height;
        if (screenshotCoords) {
          const wb = app ? await getWindowBounds(app) : null;
          if (wb) {
            const scale = wb.width / 1280;
            rx = Math.round(wb.x + axRegion.x * scale);
            ry = Math.round(wb.y + axRegion.y * scale);
            rw = Math.round(axRegion.width * scale);
            rh = Math.round(axRegion.height * scale);
          } else {
            const scale = getScreenshotScale(await getAllDisplayBounds());
            rx = Math.round(axRegion.x * scale);
            ry = Math.round(axRegion.y * scale);
            rw = Math.round(axRegion.width * scale);
            rh = Math.round(axRegion.height * scale);
          }
        }
        const allScript = buildAXFindAllScript({
          processLine: buildAXProcessLine(app),
          text: searchText, roleFilter, group, window: windowIndex, exact: useExact, maxItems: 50,
        });
        const allResult = await execCommand("/usr/bin/osascript", ["-e", allScript], { timeout: 10000 });
        if (allResult.exitCode !== 0 || allResult.stdout.trim() === "NOTFOUND") {
          return errorResult(`No element matching "${text || roleFilter}" found in ${app || "frontmost app"} for region filter.`);
        }
        const tokens = allResult.stdout.trimEnd().split("M\n").filter(t => t.trim());
        let firstInRegion: number | null = null;
        let firstText = "";
        for (let i = 0; i < tokens.length; i++) {
          const tLines = tokens[i].split("\n");
          const cx = parseInt(tLines[1], 10), cy = parseInt(tLines[2], 10);
          if (!isNaN(cx) && !isNaN(cy) && cx >= rx && cx <= rx + rw && cy >= ry && cy <= ry + rh) {
            firstInRegion = i;
            firstText = tLines[0] || "";
            break;
          }
        }
        if (firstInRegion === null) {
          return errorResult(`No element matching "${text || roleFilter}" found within region (${rx},${ry},${rw}×${rh})${screenshotCoords ? " (screen coords after scaling)" : ""}. ${tokens.length} match(es) found outside region.`);
        }
        if (!text && firstText) {
          // Resolve to index among same-text elements
          let sameIdx = 0;
          for (let i = 0; i < firstInRegion; i++) {
            const t = (tokens[i].split("\n")[0] || "").toLowerCase();
            if (t === firstText.toLowerCase()) sameIdx++;
          }
          searchText = firstText;
          useExact = true;
          resolvedIndex = sameIdx;
        } else {
          resolvedIndex = firstInRegion;
        }
      }
      // Pick mode: open popup menu and select option by title or index
      // Single script: find popup → AXShowMenu → delay 0.2 → find and click menu item (1 AX traversal instead of 2)
      if (action === "pick") {
        if (value === undefined && pickIndex === undefined) {
          return errorResult("'pick' action requires either 'value' (option title) or 'pickIndex' (0-based index) to select");
        }
        if (!text) {
          return errorResult("'pick' action requires 'text' to identify which popup button to open.");
        }
        // pickRegex: list all options first, find first match, then proceed with exact pick
        if (pickRegex && value) {
          let pickRe: RegExp;
          try { pickRe = new RegExp(value, "i"); } catch { return errorResult(`Invalid pickRegex pattern: ${value}`); }
          const listOptScript2 = `tell application "System Events"
${buildAXProcessLine(app)}
set w to window ${windowIndex ?? 1}
set allEls to entire contents of ${group ? resolveGroupPath(group) : "w"}
set lb to ASCII character 10
set searchStr to ${JSON.stringify(searchText)}
repeat with el in allEls
try
set r to role of el
if r is "AXPopUpButton" or r is "AXComboBox" then
set elText to ""
try
set v to value of el
set elText to (v as string)
end try
set matched to false
ignoring case
if elText ${useExact ? "is" : "contains"} searchStr then set matched to true
end ignoring
if matched then
set titles to {}
try
set mItems to every menu item of menu 1 of el
repeat with mi in mItems
try
set mt to title of mi as string
if mt is not missing value and mt is not "" then
set end of titles to mt
end if
end try
end repeat
end try
set joinedTitles to ""
repeat with t in titles
if joinedTitles is "" then
set joinedTitles to t
else
set joinedTitles to joinedTitles & lb & t
end if
end repeat
return "OPTIONS" & lb & elText & lb & joinedTitles
end if
end if
end try
end repeat
return "NOTFOUND"
end tell
end tell`;
          const loDl = retryTimeout ? Date.now() + retryTimeout : 0;
          let loR: { stdout: string; exitCode: number } | undefined;
          while (true) {
            loR = await execCommand("/usr/bin/osascript", ["-e", listOptScript2], { timeout: 10000 });
            if (loR.exitCode === 0 && loR.stdout.trimEnd() !== "NOTFOUND") break;
            if (loDl && Date.now() < loDl) { await new Promise(r => setTimeout(r, 500)); continue; }
            break;
          }
          const loOut = loR!.stdout.trimEnd();
          if (loR!.exitCode !== 0 || loOut === "NOTFOUND") {
            return errorResult(`pickRegex: could not find popup "${text}"${app ? ` in ${app}` : ""}`);
          }
          const loLines = loOut.split("\n");
          const loOptions = loLines.slice(2).filter((l: string) => l.length > 0);
          const matchedOption = loOptions.find((opt: string) => pickRe.test(opt));
          if (!matchedOption) {
            return errorResult(`pickRegex: no option matching "${value}" found in popup "${text}". Available: ${loOptions.map((o: string) => `"${o}"`).join(", ")}`);
          }
          value = matchedOption; // resolve to exact title for the pick script below
        }
        const pickScript = `tell application "System Events"
${buildAXProcessLine(app)}
set w to window ${windowIndex ?? 1}
set allEls to entire contents of ${group ? resolveGroupPath(group) : "w"}
set lb to ASCII character 10
set searchStr to ${JSON.stringify(searchText)}
${value !== undefined ? `set targetValue to ${JSON.stringify(value)}` : ""}
repeat with el in allEls
try
set r to role of el
if r is "AXPopUpButton" or r is "AXComboBox" then
set elText to ""
try
set v to value of el
set elText to (v as string)
end try
set matched to false
ignoring case
if elText ${useExact ? "is" : "contains"} searchStr then set matched to true
end ignoring
if matched then
perform action "AXShowMenu" of el
delay 0.2
try
set allItems to menu items of menu 1 of el
set availTitles to ""
${pickIndex !== undefined ? `
-- pickIndex mode: select by 0-based index
set pickIdx to ${pickIndex} + 1
if pickIdx >= 1 and pickIdx <= (count of allItems) then
set mi to item pickIdx of allItems
set miTitle to ""
try
set miTitle to title of mi as string
end try
perform action "AXPress" of mi
set newVal to ""
try
set newVal to (value of el) as string
end try
return "PICKED" & lb & elText & lb & miTitle & lb & newVal
end if
return "NOTFOUND_ITEMS" & lb & "Index " & ${pickIndex} & " out of range (0-" & ((count of allItems) - 1) & ")"
` : `
repeat with mi in allItems
try
set miTitle to title of mi
ignoring case
if miTitle is targetValue then
perform action "AXPress" of mi
set newVal to ""
try
set newVal to (value of el) as string
end try
return "PICKED" & lb & elText & lb & miTitle & lb & newVal
end if
end ignoring
if miTitle is not "" then set availTitles to availTitles & miTitle & lb
end try
end repeat
return "NOTFOUND_ITEMS" & lb & availTitles
`}
end try
end if
end if
end try
end repeat
return "NOTFOUND"
end tell
end tell`;
        const deadline = retryTimeout ? Date.now() + retryTimeout : 0;
        let pickR: { stdout: string; stderr: string; exitCode: number };
        while (true) {
          pickR = await execCommand("/usr/bin/osascript", ["-e", pickScript], { timeout: 15000 });
          const pickOut = pickR.stdout.trimEnd();
          if (pickR.exitCode === 0 && pickOut !== "NOTFOUND") break;
          if (deadline && Date.now() < deadline) { await new Promise(r => setTimeout(r, 500)); continue; }
          break;
        }
        const pickOut = pickR!.stdout.trimEnd();
        if (pickR!.exitCode !== 0 || pickOut === "NOTFOUND") {
          const extra2 = screenshot ? await afterAction(undefined, true) : [];
          const pickTarget = pickIndex !== undefined ? `index ${pickIndex}` : `"${value}"`;
          return errorResult(`Could not pick ${pickTarget} from popup "${text}": ${pickR!.stderr || "popup or menu items not found"}`, ...extra2);
        }
        if (pickOut.startsWith("NOTFOUND_ITEMS\n")) {
          const pickTarget = pickIndex !== undefined ? `index ${pickIndex}` : `"${value}"`;
          const availItems = pickOut.slice("NOTFOUND_ITEMS\n".length).split("\n").filter(l => l.length > 0);
          return errorResult(`Could not pick ${pickTarget} from popup "${text}": ${availItems[0] || "item not found"}.\nAvailable options: ${availItems.slice(1).map(i => `"${i}"`).join(", ")}`);
        }
        const pLines = pickOut.split("\n");
        const extra = await afterAction(wait, screenshot);
        return textResult(JSON.stringify({
          action: "pick",
          element: pLines[1] || text,
          picked: pLines[2] || value,
          ...(pLines[3] ? { newValue: pLines[3] } : {}),
        }), ...extra);
      }

      if (action === "readAttr") {
        if (!text) {
          return errorResult("'readAttr' action requires 'text' to identify the element.");
        }
        // Use JXA + AX API to read any named attribute from the element
        const readAttrScript = buildAXFindScript({
          processLine: buildAXProcessLine(app),
          text: searchText, roleFilter, index: resolvedIndex, mode: "action",
          actionLine: `log ""`, // no-op to get element coordinates
          group, window: windowIndex, exact: useExact,
        });
        const readAttrR = await axRetryLoop(readAttrScript, "ax_action readAttr", { text: searchText, roleFilter, app, retryTimeout });
        if ("error" in readAttrR) {
          if (ifExists) { const xtr = await afterAction(wait, screenshot); return textResult(JSON.stringify({ exists: false, text }), ...xtr); }
          return axErrorWithScreenshot(readAttrR, screenshot, { app, windowIndex, group, searchText: text || undefined });
        }
        const raLines = readAttrR.output.split("\n");
        if (raLines[0] !== "OK" || raLines.length < 6) return errorResult(`Unexpected response for readAttr: ${readAttrR.output}`);
        const raCx = parseInt(raLines[5], 10), raCy = parseInt(raLines[6], 10);
        // Use JXA hit-test at element center to read named attribute
        const attrName = JSON.stringify(attr!);
        const hitScript = `ObjC.import('ApplicationServices');` +
          `var s=$.AXUIElementCreateSystemWide();var r=Ref();` +
          `$.AXUIElementCopyElementAtPosition(s,${raCx},${raCy},r);` +
          `var h=r[0];if(!h){'NOEL'}else{` +
          `var vR=Ref();var code=$.AXUIElementCopyAttributeValue(h,${attrName},vR);` +
          `if(code!==0){'ERR:'+code}else{` +
          `var v=ObjC.unwrap(vR[0]);v===null||v===undefined?'NULL':String(v)}}`;
        const hitR = await execCommand("/usr/bin/osascript", ["-l", "JavaScript", "-e", hitScript], { timeout: 3000 });
        const extra = await afterAction(wait, screenshot);
        if (hitR.exitCode !== 0) return errorResult(`readAttr failed: ${hitR.stderr}`, ...extra);
        const rawAttrVal = hitR.stdout.trim();
        if (rawAttrVal === "NOEL") return errorResult(`No element found at coordinates (${raCx},${raCy}) — element may not be visible`, ...extra);
        if (rawAttrVal.startsWith("ERR:")) return errorResult(`AX attribute "${attr}" not available on this element (${rawAttrVal}). Try attr:'AXTitle', 'AXValue', 'AXURL', 'AXDocument', 'AXDescription'.`, ...extra);
        const attrValue = rawAttrVal === "NULL" ? null : rawAttrVal;
        return textResult(JSON.stringify({
          element: raLines[1],
          role: raLines[2],
          attr: attr!,
          value: attrValue,
          ...(ifExists ? { exists: true } : {}),
        }), ...extra);
      }

      if (action === "readAll") {
        if (!text) {
          return errorResult("'readAll' action requires 'text' to identify the element.");
        }
        // Find element to get coordinates, then JXA hit-test to read all AX attributes
        const readAllFindScript = buildAXFindScript({
          processLine: buildAXProcessLine(app),
          text: searchText, roleFilter, index: resolvedIndex, mode: "action",
          actionLine: `log ""`, // no-op to get element coordinates
          group, window: windowIndex, exact: useExact,
        });
        const readAllR = await axRetryLoop(readAllFindScript, "ax_action readAll", { text: searchText, roleFilter, app, retryTimeout });
        if ("error" in readAllR) {
          if (ifExists) { const xtr = await afterAction(wait, screenshot); return textResult(JSON.stringify({ exists: false, text }), ...xtr); }
          return axErrorWithScreenshot(readAllR, screenshot, { app, windowIndex, group, searchText: text || undefined });
        }
        const raAllLines = readAllR.output.split("\n");
        if (raAllLines[0] !== "OK" || raAllLines.length < 6) return errorResult(`Unexpected response for readAll: ${readAllR.output}`);
        const raAllCx = parseInt(raAllLines[5], 10), raAllCy = parseInt(raAllLines[6], 10);
        const readAllScript =
          `ObjC.import('ApplicationServices');` +
          `var s=$.AXUIElementCreateSystemWide();var r=Ref();` +
          `$.AXUIElementCopyElementAtPosition(s,${raAllCx},${raAllCy},r);` +
          `var h=r[0];if(!h){'NOEL'}else{` +
          `var nR=Ref();$.AXUIElementCopyAttributeNames(h,nR);` +
          `var names=ObjC.unwrap(nR[0])||[];` +
          `var result={};` +
          `for(var i=0;i<names.length;i++){` +
          `var name=names[i];var vR=Ref();` +
          `var code=$.AXUIElementCopyAttributeValue(h,name,vR);` +
          `if(code===0){var v=ObjC.unwrap(vR[0]);` +
          `if(v!==null&&v!==undefined){var sv=String(v);` +
          `result[name]=sv.length>100?sv.slice(0,100)+'\u2026':sv;}}` +
          `}JSON.stringify(result)}`;
        const hitAllR = await execCommand("/usr/bin/osascript", ["-l", "JavaScript", "-e", readAllScript], { timeout: 5000 });
        const extra = await afterAction(wait, screenshot);
        if (hitAllR.exitCode !== 0) return errorResult(`readAll failed: ${hitAllR.stderr}`, ...extra);
        const rawAll = hitAllR.stdout.trim();
        if (rawAll === "NOEL") return errorResult(`No element found at coordinates (${raAllCx},${raAllCy}) — element may not be visible`, ...extra);
        let attributes: Record<string, unknown>;
        try { attributes = JSON.parse(rawAll); } catch { return errorResult(`readAll parse error: ${rawAll}`, ...extra); }
        return textResult(JSON.stringify({
          element: raAllLines[1],
          role: raAllLines[2],
          attributes,
          ...(ifExists ? { exists: true } : {}),
        }), ...extra);
      }

      if (action === "getActions") {
        if (!text) {
          return errorResult("'getActions' action requires 'text' to identify the element.");
        }
        // Find element to get coordinates, then JXA to list available AX actions
        const getActFindScript = buildAXFindScript({
          processLine: buildAXProcessLine(app),
          text: searchText, roleFilter, index: resolvedIndex, mode: "action",
          actionLine: `log ""`, // no-op to get element coordinates
          group, window: windowIndex, exact: useExact,
        });
        const getActR = await axRetryLoop(getActFindScript, "ax_action getActions", { text: searchText, roleFilter, app, retryTimeout });
        if ("error" in getActR) {
          if (ifExists) { const xtr = await afterAction(wait, screenshot); return textResult(JSON.stringify({ exists: false, text }), ...xtr); }
          return axErrorWithScreenshot(getActR, screenshot, { app, windowIndex, group, searchText: text || undefined });
        }
        const gaLines = getActR.output.split("\n");
        if (gaLines[0] !== "OK" || gaLines.length < 6) return errorResult(`Unexpected response for getActions: ${getActR.output}`);
        const gaCx = parseInt(gaLines[5], 10), gaCy = parseInt(gaLines[6], 10);
        const getActScript =
          `ObjC.import('ApplicationServices');` +
          `var s=$.AXUIElementCreateSystemWide();var r=Ref();` +
          `$.AXUIElementCopyElementAtPosition(s,${gaCx},${gaCy},r);` +
          `var h=r[0];if(!h){'NOEL'}else{` +
          `var nR=Ref();$.AXUIElementCopyActionNames(h,nR);` +
          `JSON.stringify(ObjC.unwrap(nR[0])||[])}`;
        const gaHitR = await execCommand("/usr/bin/osascript", ["-l", "JavaScript", "-e", getActScript], { timeout: 3000 });
        const extra = await afterAction(wait, screenshot);
        if (gaHitR.exitCode !== 0) return errorResult(`getActions failed: ${gaHitR.stderr}`, ...extra);
        const rawAct = gaHitR.stdout.trim();
        if (rawAct === "NOEL") return errorResult(`No element found at coordinates (${gaCx},${gaCy}) — element may not be visible`, ...extra);
        let actions: string[];
        try { actions = JSON.parse(rawAct); } catch { return errorResult(`getActions parse error: ${rawAct}`, ...extra); }
        return textResult(JSON.stringify({
          element: gaLines[1],
          role: gaLines[2],
          actions,
          ...(ifExists ? { exists: true } : {}),
        }), ...extra);
      }

      if (action === "listOptions") {
        if (!text) {
          return errorResult("'listOptions' action requires 'text' to identify which popup or combobox to read.");
        }
        const listOptScript = `tell application "System Events"
${buildAXProcessLine(app)}
set w to window ${windowIndex ?? 1}
set allEls to entire contents of ${group ? resolveGroupPath(group) : "w"}
set lb to ASCII character 10
set searchStr to ${JSON.stringify(searchText)}
repeat with el in allEls
try
set r to role of el
if r is "AXPopUpButton" or r is "AXComboBox" then
set elText to ""
try
set v to value of el
set elText to (v as string)
end try
set matched to false
ignoring case
if elText ${useExact ? "is" : "contains"} searchStr then set matched to true
end ignoring
if matched then
set titles to {}
try
set mItems to every menu item of menu 1 of el
repeat with mi in mItems
try
set mt to title of mi as string
if mt is not missing value and mt is not "" then
set end of titles to mt
end if
end try
end repeat
end try
set joinedTitles to ""
repeat with t in titles
if joinedTitles is "" then
set joinedTitles to t
else
set joinedTitles to joinedTitles & lb & t
end if
end repeat
return "OPTIONS" & lb & elText & lb & joinedTitles
end if
end if
end try
end repeat
return "NOTFOUND"
end tell
end tell`;
        const deadline2 = retryTimeout ? Date.now() + retryTimeout : 0;
        let optR: { stdout: string; stderr: string; exitCode: number } | undefined;
        while (true) {
          optR = await execCommand("/usr/bin/osascript", ["-e", listOptScript], { timeout: 10000 });
          const optOut = optR.stdout.trimEnd();
          if (optR.exitCode === 0 && optOut !== "NOTFOUND") break;
          if (deadline2 && Date.now() < deadline2) { await new Promise(r => setTimeout(r, 500)); continue; }
          break;
        }
        const optOut = optR!.stdout.trimEnd();
        if (optR!.exitCode !== 0 || optOut === "NOTFOUND") {
          const extra2 = screenshot ? await afterAction(undefined, true) : [];
          return errorResult(`Could not find popup/combobox "${text}"${app ? ` in ${app}` : ""}`, ...extra2);
        }
        const optLines = optOut.split("\n");
        const currentValue = optLines[1] || "";
        const options = optLines.slice(2).filter(l => l.length > 0);
        const selectedIndex = options.findIndex(opt => opt.toLowerCase() === currentValue.toLowerCase());
        const extra = await afterAction(wait, screenshot);
        return textResult(JSON.stringify({
          action: "listOptions",
          element: text,
          currentValue,
          selectedIndex,
          options,
          count: options.length,
        }), ...extra);
      }

      const axActionMap: Record<string, string> = {
        press: "AXPress", confirm: "AXConfirm", showMenu: "AXShowMenu",
        increment: "AXIncrement", decrement: "AXDecrement",
        scrollToVisible: "AXScrollToVisible",
      };
      const isSetValue = action === "setValue";
      const isFocus = action === "focus";
      const isGetValue = action === "getValue";
      const singleAction = isSetValue
        ? `set value of targetEl to ${JSON.stringify(value || "")}`
        : isFocus
        ? `set value of attribute "AXFocused" of targetEl to true`
        : isGetValue
        ? `log ""` // no-op — value is read by the shared action script output
        : `perform action ${JSON.stringify(axActionMap[action] || "")} of targetEl`;
      const repeatCount = (action === "increment" || action === "decrement") ? (count ?? 1) : 1;
      let actionLine = repeatCount > 1
        ? `repeat ${repeatCount} times\n${singleAction}\nend repeat`
        : singleAction;

      // ensureValue: read current value before setValue — skip action if already correct
      if (ensureValue && isSetValue) {
        const getValScript = buildAXFindScript({
          processLine: buildAXProcessLine(app),
          text: searchText, roleFilter, index: resolvedIndex, mode: "action",
          actionLine: `log ""`, // no-op (getValue equivalent)
          group, window: windowIndex, exact: useExact,
        });
        const gvResult = await axRetryLoop(getValScript, "ax_action ensureValue", { text: searchText, roleFilter, app, retryTimeout });
        if (!("error" in gvResult)) {
          const gvLines = gvResult.output.split("\n");
          if (gvLines[0] === "OK") {
            const currentVal = gvLines[4] || "";
            const intendedVal = value || "";
            if (currentVal === intendedVal) {
              const extra = await afterAction(wait, screenshot);
              return textResult(JSON.stringify({
                alreadyCorrect: true,
                element: gvLines[1], role: gvLines[2],
                value: currentVal,
              }), ...extra);
            }
          }
        }
      }

      // valueMode append/prepend: read current value, combine with new, then rebuild actionLine
      if ((valueMode === "append" || valueMode === "prepend") && isSetValue) {
        const vmScript = buildAXFindScript({
          processLine: buildAXProcessLine(app),
          text: searchText, roleFilter, index: resolvedIndex, mode: "action",
          actionLine: `log ""`, // no-op to read current value
          group, window: windowIndex, exact: useExact,
        });
        const vmResult = await axRetryLoop(vmScript, "ax_action valueMode", { text: searchText, roleFilter, app, retryTimeout });
        if (!("error" in vmResult)) {
          const vmLines = vmResult.output.split("\n");
          if (vmLines[0] === "OK") {
            const currentVal = vmLines[4] || "";
            const newVal = value || "";
            value = valueMode === "append" ? currentVal + newVal : newVal + currentVal;
            // Rebuild actionLine with combined value
            actionLine = `set value of targetEl to ${JSON.stringify(value)}`;
          }
        }
      }

      // stepTo: read current value BEFORE performing any action — return early if already at target
      if (stepTo !== undefined) {
        const stValScript = buildAXFindScript({
          processLine: buildAXProcessLine(app),
          text: searchText, roleFilter, index: resolvedIndex, mode: "action",
          actionLine: `log ""`, // no-op to read current value without changing it
          group, window: windowIndex, exact: useExact,
        });
        const stValResult = await axRetryLoop(stValScript, "ax_action stepTo pre-check", { text: searchText, roleFilter, app, retryTimeout });
        if (!("error" in stValResult)) {
          const stValLines = stValResult.output.split("\n");
          if (stValLines[0] === "OK") {
            const currentVal = stValLines[4] || "";
            const numCurrent = parseFloat(currentVal);
            const numTarget = parseFloat(stepTo);
            const alreadyAtTarget = currentVal === stepTo || (!isNaN(numTarget) && !isNaN(numCurrent) && (
              (action === "increment" && numCurrent >= numTarget) ||
              (action === "decrement" && numCurrent <= numTarget)
            ));
            if (alreadyAtTarget) {
              const extra = await afterAction(wait, screenshot);
              return textResult(JSON.stringify({
                alreadyAtTarget: true, value: currentVal, stepsUsed: 0,
                element: stValLines[1], role: stValLines[2],
              }), ...extra);
            }
          }
        }
      }

      const script = buildAXFindScript({
        processLine: buildAXProcessLine(app),
        text: searchText, roleFilter, index: resolvedIndex, mode: "action", actionLine, group, window: windowIndex, exact: useExact,
        readBeforeAction: effectiveTrackChange,
      });
      // stepTo: build a single-step script (count=1) for the stepping loop
      const stepScript = stepTo !== undefined ? buildAXFindScript({
        processLine: buildAXProcessLine(app),
        text: searchText, roleFilter, index: resolvedIndex, mode: "action", actionLine: singleAction,
        group, window: windowIndex, exact: useExact,
      }) : "";

      // waitEnabled: run action directly and retry if element is disabled — avoids 2 AX traversals in happy path
      // (ACTION_ERROR output now includes elEnabled at lines[3] so we can detect disabled vs real errors)
      const enableDeadline = (waitEnabled && action !== "getValue" && action !== "scrollToVisible")
        ? Date.now() + waitEnabled : 0;

      // verifyChange: capture screen hash before action
      const axBeforeHash = axVerifyChange ? await captureScreenHash() : "";

      let r: Awaited<ReturnType<typeof axRetryLoop>>;
      let axActionScrollSteps = 0;
      let axActionScrolled = false;
      while (true) {
        r = await axRetryLoop(script, "ax_action", { text: searchText, roleFilter, app, retryTimeout });
        if ("error" in r) {
          // scrollUntilFound: scroll window and retry if element not yet found (only on first NOTFOUND)
          if (scrollUntilFound && app && !axActionScrolled) {
            axActionScrolled = true;
            const wb2 = await getWindowBounds(app);
            if (wb2) {
              const scrollCx = Math.round(wb2.x + wb2.width / 2);
              const scrollCy = Math.round(wb2.y + wb2.height / 2);
              const lineAmt = scrollStep ?? 10;
              const dir = scrollDirection ?? "down";
              const vertAmt = dir === "down" ? lineAmt : dir === "up" ? -lineAmt : 0;
              const horizAmt = dir === "right" ? lineAmt : dir === "left" ? -lineAmt : 0;
              await activateApp(app);
              const checkScript = buildAXFindScript({
                processLine: buildAXProcessLine(app),
                text: searchText, roleFilter, index: resolvedIndex, exact: useExact,
                mode: "click", group, window: windowIndex,
              });
              for (let attempt = 0; attempt < 10; attempt++) {
                await execCommand("cliclick", [`m:${scrollCx},${scrollCy}`]);
                const scrollScr = `ObjC.import('CoreGraphics');var ev=$.CGEventCreateScrollWheelEvent(null,1,2,${-vertAmt},${-horizAmt});$.CGEventPost($.kCGHIDEventTap,ev);`;
                await execCommand("/usr/bin/osascript", ["-l", "JavaScript", "-e", scrollScr], { timeout: 3000 });
                await new Promise(res => setTimeout(res, 200));
                axActionScrollSteps = attempt + 1;
                const checkR = await execCommand("/usr/bin/osascript", ["-e", checkScript], { timeout: 5000 });
                if (checkR.exitCode === 0 && checkR.stdout.trimEnd().split("\n")[0] === "FOUND") {
                  break; // Element visible — proceed to retry the full action
                }
              }
              continue; // retry main while loop (action script will now find the element)
            }
          }
          if (ifExists) { const xtr = await afterAction(wait, screenshot); return textResult(JSON.stringify({ exists: false, text }), ...xtr); }
          return axErrorWithScreenshot(r, screenshot, { app, windowIndex, group, searchText: text || undefined });
        }
        const rLines = r.output.split("\n");
        // ACTION_ERROR with elEnabled="0" (lines[3]) → element disabled, action rejected → retry within deadline
        if (enableDeadline && rLines[0] === "ACTION_ERROR" && rLines[3] === "0") {
          if (Date.now() < enableDeadline) { await new Promise(res => setTimeout(res, 500)); continue; }
          const extra2 = screenshot ? await afterAction(undefined, true) : [];
          return errorResult(`Element "${text}" still disabled after ${waitEnabled}ms`, ...extra2);
        }
        break;
      }

      const lines = r!.output.split("\n");
      if (lines[0] === "SKIPPED") return axSkippedResult(lines, index, text);
      if (lines[0] === "ACTION_ERROR") {
        const errMsg = lines[1] || "unknown error";
        const availableActions = lines[2] ? lines[2].replace(/, $/, "") : "";
        // Append human-readable hint for known AX error codes
        const axErrorHints: Record<string, string> = {
          "-25200": "AX API failed (general failure)",
          "-25201": "illegal argument to AX function",
          "-25202": "invalid/stale UI element — re-find element and retry",
          "-25203": "invalid UI element observer",
          "-25204": "cannot complete action (element may be busy or unresponsive)",
          "-25205": "attribute unsupported on this element",
          "-25206": "action not supported on this element — check available actions",
          "-25207": "notification not supported",
          "-25208": "not implemented",
          "-25209": "notification already registered",
          "-25210": "notification not registered",
          "-25211": "AX API disabled — enable accessibility in System Settings > Privacy",
          "-25212": "no value available for this attribute",
          "-25213": "parameterized attribute not supported",
          "-25214": "not enough precision",
        };
        const codeMatch = errMsg.match(/-\d{5}/);
        const hint = codeMatch ? axErrorHints[codeMatch[0]] : undefined;
        const hintSuffix = hint ? ` (${hint})` : "";
        return errorResult(`Action "${action}" failed on "${text}": ${errMsg}${hintSuffix}${availableActions ? `\nAvailable actions: ${availableActions}` : ""}`);
      }
      if (lines[0] !== "OK" || lines.length < 4) {
        return errorResult(`Unexpected response: ${r.output}`);
      }

      const elText = lines[1];
      const axRole = lines[2];
      const elEnabled = lines[3] !== "0";
      let newVal = lines.length > 4 ? lines[4] : undefined;
      // Parse coordinates (lines 5-10: cx, cy, x, y, w, h)
      const hasCoordsLines = lines.length >= 11;
      // trackChange/waitForChange: beforeVal is appended as lines[11] when readBeforeAction was set
      const beforeVal = (effectiveTrackChange && lines.length > 11) ? lines[11] : undefined;

      // stepTo: keep stepping until target value reached (max 200 steps)
      // Pre-check (alreadyAtTarget) already returned early above; first action was performed above
      let stepsUsed: number | undefined;
      if (stepTo !== undefined && stepScript) {
        const numTarget = parseFloat(stepTo);
        stepsUsed = 1; // first action already done by the main script above
        const maxSteps = 200;
        while (stepsUsed < maxSteps) {
          // Check if target reached (exact string match or numeric comparison)
          const numCurrent = parseFloat(newVal ?? "");
          const targetReached = newVal === stepTo ||
            (!isNaN(numTarget) && !isNaN(numCurrent) && (
              (action === "increment" && numCurrent >= numTarget) ||
              (action === "decrement" && numCurrent <= numTarget)
            ));
          if (targetReached) break;
          await new Promise(res => setTimeout(res, 30)); // small delay between steps
          const sr = await execCommand("/usr/bin/osascript", ["-e", stepScript], { timeout: 5000 });
          if (sr.exitCode !== 0) break;
          const sl = sr.stdout.trimEnd().split("\n");
          if (sl[0] === "OK" && sl.length > 4) newVal = sl[4];
          stepsUsed++;
        }
      }

      // verifyChange: take after screenshot and compare hashes
      let axScreenChanged: boolean | undefined;
      if (axVerifyChange && axBeforeHash) {
        await new Promise(r => setTimeout(r, 300));
        const axAfterHash = await captureScreenHash();
        axScreenChanged = axAfterHash !== "" && axAfterHash !== axBeforeHash;
      }

      // waitForGone: poll until element disappears from AX tree (confirms action caused removal)
      let axActionGoneInfo: { gone: boolean; goneAfterMs?: number } | undefined;
      if (axActionWaitForGone !== undefined) {
        const goneScript = buildAXFindScript({
          processLine: buildAXProcessLine(app),
          text: elText, exact: true, mode: "click",
          group, window: windowIndex,
        });
        const goneDeadline = Date.now() + axActionWaitForGone;
        const actionMs = Date.now();
        while (Date.now() < goneDeadline) {
          await new Promise(r => setTimeout(r, 300));
          const gr = await execCommand("/usr/bin/osascript", ["-e", goneScript], { timeout: 5000 });
          if (gr.exitCode !== 0 || gr.stdout.trimEnd() === "NOTFOUND") {
            axActionGoneInfo = { gone: true, goneAfterMs: Date.now() - actionMs };
            break;
          }
        }
        if (!axActionGoneInfo) axActionGoneInfo = { gone: false };
      }

      // confirmText: poll until a different element appears in the AX tree (post-action verification)
      const axConfirmInfo = axConfirmText !== undefined
        ? await pollAXConfirmText(axConfirmText, { app: axActionConfirmApp ?? app, timeoutMs: axConfirmTextTimeout, window: windowIndex, group })
        : undefined;

      // confirmGoneText: poll until a DIFFERENT element DISAPPEARS from the AX tree (post-action verification)
      const axConfirmGoneInfo = axConfirmGoneText !== undefined
        ? await pollAXConfirmGoneText(axConfirmGoneText, { app: axActionConfirmApp ?? app, timeoutMs: axConfirmGoneTextTimeout, window: windowIndex, group })
        : undefined;

      // parseAXVal: convert raw AX string value to typed JS value based on role
      const parseAXVal = (raw: string | undefined): unknown => {
        if (raw === undefined || raw === "") return null;
        if (["AXCheckBox", "AXRadioButton", "AXDisclosureTriangle", "AXTab"].includes(axRole)) return raw === "1";
        if (axRole === "AXSlider" || axRole === "AXStepper") { const n = parseFloat(raw); return isNaN(n) ? raw : n; }
        return raw;
      };

      // waitForChange: poll element value until it differs from beforeVal
      let waitForChangeResult: { changed: boolean; newValue?: unknown; waitedMs: number } | undefined;
      if (waitForChange !== undefined && beforeVal !== undefined) {
        const pollScript = buildAXFindScript({
          processLine: buildAXProcessLine(app),
          text: elText, exact: true, mode: "action", actionLine: `log ""`,
          group, window: windowIndex,
        });
        const changeDeadline = Date.now() + waitForChange;
        const changeStartMs = Date.now();
        while (Date.now() < changeDeadline) {
          await new Promise(res => setTimeout(res, 200));
          const pr = await execCommand("/usr/bin/osascript", ["-e", pollScript], { timeout: 5000 });
          if (pr.exitCode === 0) {
            const pLines = pr.stdout.trimEnd().split("\n");
            const curRaw = pLines.length > 4 ? pLines[4] : "";
            if (curRaw !== (beforeVal || "")) {
              waitForChangeResult = { changed: true, newValue: parseAXVal(curRaw), waitedMs: Date.now() - changeStartMs };
              break;
            }
          }
        }
        if (!waitForChangeResult) waitForChangeResult = { changed: false, waitedMs: Date.now() - changeStartMs };
      }

      // thenType: type text into focused element after the action (clipboard paste for reliable Unicode)
      let axThenTyped: string | undefined;
      if (axThenType !== undefined) {
        await new Promise(r => setTimeout(r, 100)); // brief settle after action
        const { pbcopyText } = await import("../../utils/pbcopy.js");
        await pbcopyText(axThenType);
        const pasteScript = `tell application "System Events"
${app ? `tell process ${JSON.stringify(app)}\n` : ""}keystroke "a" using command down
delay 0.05
keystroke "v" using command down${app ? "\nend tell" : ""}
end tell`;
        await execCommand("/usr/bin/osascript", ["-e", pasteScript], { timeout: 3000 });
        axThenTyped = axThenType;
        if (axThenTypeSubmit) {
          await new Promise(r => setTimeout(r, 80));
          const returnScript = `tell application "System Events"
${app ? `tell process ${JSON.stringify(app)}\n` : ""}key code 36${app ? "\nend tell" : ""}
end tell`;
          await execCommand("/usr/bin/osascript", ["-e", returnScript], { timeout: 3000 });
        }
        await new Promise(r => setTimeout(r, 100));
      }

      // thenPress: press a named key after the action (e.g. Return to confirm setValue, Tab to advance focus)
      let thenPressed: string | undefined;
      if (thenPress !== undefined) {
        await new Promise(r => setTimeout(r, 80));
        const pressScript = buildPressKeyAS(thenPress, app ? `process ${JSON.stringify(app)}` : undefined);
        await execCommand("/usr/bin/osascript", ["-e", pressScript], { timeout: 3000 });
        thenPressed = thenPress;
        await new Promise(r => setTimeout(r, 50));
      }

      // thenPressKeys: press a sequence of named keys after the action (e.g. ['tab', 'tab', 'return'])
      let axThenPressedKeys: string[] | undefined;
      if (axThenPressKeys !== undefined && axThenPressKeys.length > 0) {
        await new Promise(r => setTimeout(r, 100));
        for (const key of axThenPressKeys) {
          const kScript = buildPressKeyAS(key, app ? `process ${JSON.stringify(app)}` : undefined);
          await execCommand("/usr/bin/osascript", ["-e", kScript], { timeout: 3000 });
          await new Promise(r => setTimeout(r, 80));
        }
        axThenPressedKeys = axThenPressKeys;
      }

      // thenClickText: click a different element by label after the action
      let axThenClicked: string | undefined;
      if (axThenClickText !== undefined) {
        await new Promise(r => setTimeout(r, 100));
        const thenClickScript = buildAXFindScript({
          processLine: buildAXProcessLine(app), text: axThenClickText, mode: "click", exact: axThenClickExact,
        });
        const thenClickResult = await axRetryLoop(thenClickScript, "ax_action:thenClickText", { text: axThenClickText, app, retryTimeout: axThenClickTimeout ?? 2000 });
        if ("error" in thenClickResult) return thenClickResult.error;
        const tcLines = thenClickResult.output.trimEnd().split("\n");
        const { cx: tcCx, cy: tcCy } = parseFoundCoords(tcLines);
        await execCommand("cliclick", [`c:${tcCx},${tcCy}`]);
        axThenClicked = tcLines[1] || axThenClickText;
        await new Promise(r => setTimeout(r, 80));
      }

      // thenScroll: scroll at element center after action
      let axThenScrolled: number | undefined;
      if (axThenScroll !== undefined && hasCoordsLines) {
        const elCx = parseInt(lines[5], 10), elCy = parseInt(lines[6], 10);
        if (!isNaN(elCx) && !isNaN(elCy)) {
          await new Promise(r => setTimeout(r, 80));
          const scrollAmt = -axThenScroll;
          await execCommand("cliclick", [`m:${elCx},${elCy}`]);
          const scrollScr = `ObjC.import('CoreGraphics');var ev=$.CGEventCreateScrollWheelEvent(null,1,2,${scrollAmt},0);$.CGEventPost($.kCGHIDEventTap,ev);`;
          await execCommand("/usr/bin/osascript", ["-l", "JavaScript", "-e", scrollScr], { timeout: 3000 });
          axThenScrolled = axThenScroll;
          await new Promise(r => setTimeout(r, 80));
        }
      }

      // thenReadAttr: read a named AX attribute of the element after the action
      let axThenReadAttrValue: string | null | undefined;
      if (axThenReadAttr !== undefined && hasCoordsLines) {
        const traCx = parseInt(lines[5], 10), traCy = parseInt(lines[6], 10);
        if (!isNaN(traCx) && !isNaN(traCy)) {
          const traAttrName = JSON.stringify(axThenReadAttr);
          const traScript =
            `ObjC.import('ApplicationServices');` +
            `var s=$.AXUIElementCreateSystemWide();var r=Ref();` +
            `$.AXUIElementCopyElementAtPosition(s,${traCx},${traCy},r);` +
            `var h=r[0];if(!h){'NOEL'}else{` +
            `var vR=Ref();var code=$.AXUIElementCopyAttributeValue(h,${traAttrName},vR);` +
            `if(code!==0){'ERR:'+code}else{` +
            `var v=ObjC.unwrap(vR[0]);v===null||v===undefined?'NULL':String(v)}}`;
          const traR = await execCommand("/usr/bin/osascript", ["-l", "JavaScript", "-e", traScript], { timeout: 3000 });
          if (traR.exitCode === 0) {
            const raw = traR.stdout.trim();
            axThenReadAttrValue = raw === "NULL" ? null : raw.startsWith("ERR:") || raw === "NOEL" ? undefined : raw;
          }
        }
      }

      const extra = await afterAction(wait, screenshot);
      // Build result value based on element type and action
      const resultValue: Record<string, unknown> = {};
      if (newVal !== undefined && newVal !== "") {
        if (["AXCheckBox", "AXRadioButton", "AXDisclosureTriangle", "AXTab"].includes(axRole)) {
          resultValue.checked = newVal === "1";
        } else if (axRole === "AXSlider") {
          const num = parseFloat(newVal);
          resultValue.value = isNaN(num) ? newVal : num;
        } else {
          resultValue.value = newVal;
        }
      }
      const elapsed = Date.now() - t0;
      return textResult(JSON.stringify({
        ...(ifExists ? { exists: true } : {}),
        action,
        element: elText,
        role: axRole,
        ...(isSetValue ? { intended: value } : {}),
        ...resultValue,
        ...(isSetValue && newVal !== undefined ? { verified: newVal === value } : {}),
        ...(hasCoordsLines ? coordResult(
          parseInt(lines[5], 10), parseInt(lines[6], 10),
          parseInt(lines[7], 10), parseInt(lines[8], 10),
          parseInt(lines[9], 10), parseInt(lines[10], 10),
        ) : {}),
        ...(!elEnabled ? { enabled: false, warning: "Element is DISABLED — action may have no effect" } : {}),
        ...(axActionGoneInfo ? { waitForGone: axActionGoneInfo } : {}),
        ...(axConfirmInfo ? { confirmText: axConfirmInfo } : {}),
        ...(axConfirmGoneInfo ? { confirmGoneText: axConfirmGoneInfo } : {}),
        ...(beforeVal !== undefined && waitForChangeResult === undefined ? {
          beforeValue: parseAXVal(beforeVal),
          afterValue: parseAXVal(newVal),
          changed: (beforeVal || "") !== (newVal ?? ""),
        } : {}),
        ...(waitForChangeResult !== undefined ? {
          beforeValue: parseAXVal(beforeVal),
          waitForChange: waitForChangeResult,
        } : {}),
        ...(axActionScrollSteps > 0 ? { scrolledSteps: axActionScrollSteps } : {}),
        ...(stepsUsed !== undefined ? { stepsUsed } : {}),
        ...(thenPressed !== undefined ? { thenPressed } : {}),
        ...(axThenTyped !== undefined ? { thenTyped: axThenTyped, submitted: axThenTypeSubmit === true } : {}),
        ...(axThenClicked !== undefined ? { thenClicked: axThenClicked } : {}),
        ...(axThenScrolled !== undefined ? { thenScrolled: axThenScrolled } : {}),
        ...(axThenPressedKeys !== undefined ? { thenPressedKeys: axThenPressedKeys } : {}),
        ...(axThenReadAttrValue !== undefined ? { thenReadAttr: axThenReadAttr, thenReadAttrValue: axThenReadAttrValue } : {}),
        ...(axScreenChanged !== undefined ? { screenChanged: axScreenChanged } : {}),
        ...(elapsed >= 500 ? { elapsed: `${(elapsed / 1000).toFixed(1)}s` } : {}),
      }), ...extra);
    }
  );

  server.registerTool(
    "ax_drag",
    {
      title: "Drag Between AX Elements",
      description:
        "Find a native UI element by label text and drag from it to either another labeled element or specific screen coordinates. " +
        "Useful for drag-and-drop: rearranging list items, moving files in Finder, resizing panels, dropping onto unlabeled targets. " +
        "Provide 'to' (element label) OR 'toX'+'toY' (screen coordinates). toX/toY+screenshotCoords scales from screenshot pixels. " +
        "Looks up elements in the Accessibility tree, then performs smooth drag. Uses cached positions when available (2s TTL).",
      inputSchema: z.object({
        app: z.string().optional()
          .describe("App name. If omitted, uses frontmost app."),
        from: z.string()
          .describe("Text label of the source element to drag from (case-insensitive substring match)."),
        to: z.string().optional()
          .describe("Text label of the target element to drag to (case-insensitive substring match). Use this OR toX+toY — not both."),
        toX: z.number().optional()
          .describe("X screen coordinate of drag destination (logical pixels, or screenshot pixels if screenshotCoords:true). Alternative to 'to' when destination has no AX label."),
        toY: z.number().optional()
          .describe("Y screen coordinate of drag destination (logical pixels, or screenshot pixels if screenshotCoords:true). Alternative to 'to' when destination has no AX label."),
        screenshotCoords: z.boolean().optional()
          .describe("If true, toX/toY are in screenshot pixel space and will be auto-scaled to screen coordinates. With 'app', uses window-based scaling (screen_x = window.x + ss_x × window.width/1280)."),
        fromExact: z.boolean().optional().describe("Exact match for 'from' text."),
        toExact: z.boolean().optional().describe("Exact match for 'to' text."),
        fromIndex: z.number().int().min(0).optional()
          .describe("0-based index when multiple elements match 'from' text (default: 0, first match)."),
        toIndex: z.number().int().min(0).optional()
          .describe("0-based index when multiple elements match 'to' text (default: 0, first match)."),
        fromRole: z.string().optional()
          .describe("AX role filter for source element (e.g. 'button', 'cell', 'row', 'image'). Narrows search when multiple elements share the same label."),
        toRole: z.string().optional()
          .describe("AX role filter for target element (e.g. 'button', 'cell', 'row', 'image'). Narrows search when multiple elements share the same label."),
        fromGroup: z.string().optional()
          .describe("Scope source element search to a UI group: 'toolbar', 'sidebar', 'content', or any AX role."),
        toGroup: z.string().optional()
          .describe("Scope target element search to a UI group: 'toolbar', 'sidebar', 'content', or any AX role."),
        fromOffsetX: z.number().optional()
          .describe("Horizontal pixel offset from 'from' element center (positive = right). Use to start drag from a specific point on the element, e.g. a drag handle."),
        fromOffsetY: z.number().optional()
          .describe("Vertical pixel offset from 'from' element center (positive = down)."),
        toOffsetX: z.number().optional()
          .describe("Horizontal pixel offset from 'to' element center (positive = right). Use to drop at a specific point on the target element."),
        toOffsetY: z.number().optional()
          .describe("Vertical pixel offset from 'to' element center (positive = down)."),
        timeout: z.number().optional()
          .describe("Auto-retry timeout in ms — retries element lookup every 500ms until timeout. Useful if elements appear after a UI transition."),
        steps: z.number().int().min(2).max(50).optional()
          .describe("Smooth drag steps. More steps = smoother drag. Default: 10 for element drag."),
        duration: z.number().int().min(50).max(5000).optional()
          .describe("Total drag duration in ms. Default 300ms."),
        modifiers: z.array(z.enum(["cmd", "ctrl", "alt", "shift"])).optional()
          .describe("Modifier keys to hold during drag (e.g. ['alt'] for Opt-drag copy in Finder, ['cmd'] for Cmd-drag rearrange)."),
        window: z.number().int().min(1).optional()
          .describe("Window index (1-based). Defaults to 1."),
        windowTitle: z.string().optional()
          .describe("Target window by title substring instead of index. Cannot combine with 'window'."),
        wait: z.number().optional().describe("Milliseconds to wait after dragging."),
        screenshot: z.boolean().optional().describe("If true, capture screenshot after dragging."),
        confirmText: z.string().optional().describe("After dragging, poll the AX tree until this text APPEARS (or timeout). Returns confirmText:{confirmed,confirmedAfterMs?}. Useful for file moves: drag file to folder, confirm folder shows new content."),
        confirmTextTimeout: z.number().int().min(100).optional().describe("Max ms to wait for confirmText (default 3000). Requires confirmText."),
        confirmGoneText: z.string().optional().describe("After dragging, poll the AX tree until this text DISAPPEARS (or timeout). Returns confirmGoneText:{confirmGone,confirmGoneAfterMs?}. Useful after moves: confirm source item is gone."),
        confirmGoneTextTimeout: z.number().int().min(100).optional().describe("Max ms to wait for confirmGoneText (default 3000). Requires confirmGoneText."),
        confirmApp: z.string().optional().describe("App to poll AX tree in for confirmText/confirmGoneText. Defaults to the same 'app' as the drag. Use when dragging to a different app."),
      }),
    },
    async ({ app, from: fromText, to: toText, toX: rawToX, toY: rawToY, screenshotCoords: toScreenshotCoords, fromExact, toExact, fromIndex, toIndex, fromRole, toRole, fromGroup, toGroup, fromOffsetX, fromOffsetY, toOffsetX, toOffsetY, steps, duration, modifiers, window: windowIndexRaw, windowTitle, timeout: retryTimeout, wait, screenshot, confirmText: axDragConfirmText, confirmTextTimeout: axDragConfirmTextTimeout, confirmGoneText: axDragConfirmGoneText, confirmGoneTextTimeout: axDragConfirmGoneTextTimeout, confirmApp: axDragConfirmApp }) => {
      const t0 = Date.now();
      // Resolve windowTitle → windowIndex if needed
      if (windowTitle !== undefined && windowIndexRaw !== undefined) {
        return errorResult("Cannot combine window and windowTitle — both specify the target window. Use one or the other.");
      }
      let windowIndex = windowIndexRaw;
      if (windowTitle !== undefined) {
        const resolved = await resolveWindowTitle(app, windowTitle);
        if (resolved === null) return errorResult(`No window with title containing "${windowTitle}" found in ${app ?? "frontmost app"}.`);
        windowIndex = resolved;
      }
      // Validate: must have 'to' OR 'toX+toY', not both
      if (!toText && (rawToX === undefined || rawToY === undefined)) {
        return errorResult("Provide either 'to' (element label) or both 'toX' and 'toY' (screen coordinates) as the drag destination.");
      }
      if (toText && (rawToX !== undefined || rawToY !== undefined)) {
        return errorResult("Cannot combine 'to' (element label) with 'toX'/'toY' (coordinates) — use one or the other as the drag destination.");
      }
      if (toScreenshotCoords && rawToX === undefined) {
        return errorResult("screenshotCoords requires toX and toY — it scales screenshot pixel coords to screen coords. Without toX/toY, screenshotCoords has no effect.");
      }
      const appWarn = await activateApp(app);

      // Look up both elements in parallel (independent AX tree lookups)
      const processLine = buildAXProcessLine(app);
      const fromCk = axClickCacheKey(app, fromText, fromExact, undefined, windowIndex, undefined, fromIndex);
      const toCk = toText ? axClickCacheKey(app, toText, toExact, undefined, windowIndex, undefined, toIndex) : "";
      const fromCached = getAXCacheEntry(fromCk);
      const toCached = toText ? getAXCacheEntry(toCk) : undefined;

      let fromCx: number, fromCy: number, toCx = 0, toCy = 0;
      let fromLabel: string, toLabel = "";
      let fromEnabled = true, toEnabled = true;

      // If toX/toY provided, scale if needed (resolve destination first, no AX lookup needed)
      if (rawToX !== undefined && rawToY !== undefined) {
        let tx = rawToX, ty = rawToY;
        if (toScreenshotCoords) {
          const wb = app ? await getWindowBounds(app) : null;
          if (wb) {
            const scale = wb.width / 1280;
            tx = Math.round(wb.x + rawToX * scale);
            ty = Math.round(wb.y + rawToY * scale);
          } else {
            const scale = getScreenshotScale(await getAllDisplayBounds());
            tx = Math.round(rawToX * scale);
            ty = Math.round(rawToY * scale);
          }
        }
        toCx = tx; toCy = ty; toLabel = `(${tx}, ${ty})`;
      }

      // Build scripts for uncached elements, run in parallel (from always needed; to only if label mode)
      const fromScript = fromCached ? null : buildAXFindScript({
        processLine, text: fromText, mode: "click", window: windowIndex, exact: fromExact, index: fromIndex, roleFilter: fromRole, group: fromGroup,
      });
      const toScript = (toText && !toCached) ? buildAXFindScript({
        processLine, text: toText, mode: "click", window: windowIndex, exact: toExact, index: toIndex, roleFilter: toRole, group: toGroup,
      }) : null;

      const [fromResult, toResult] = await Promise.all([
        fromScript ? axRetryLoop(fromScript, "ax_drag", { text: fromText, app, retryTimeout }) : Promise.resolve(null),
        toScript ? axRetryLoop(toScript, "ax_drag", { text: toText!, app, retryTimeout }) : Promise.resolve(null),
      ]);

      // Resolve from element
      if (fromCached) {
        fromCx = fromCached.rawCx; fromCy = fromCached.rawCy; fromLabel = fromCached.elText; fromEnabled = fromCached.enabled;
      } else {
        if (!fromResult || "error" in fromResult) {
          return axErrorWithScreenshot(
            (fromResult as { error: ReturnType<typeof errorResult> }) ?? { error: errorResult(`Element "${fromText}" not found`) },
            screenshot, { app, windowIndex }
          );
        }
        const fl = fromResult.output.split("\n");
        if (fl[0] === "SKIPPED") return axSkippedResult(fl, fromIndex, fromText);
        if (fl[0] !== "FOUND" || fl.length < 4) return errorResult(`Element "${fromText}" not found — unexpected AX response`);
        fromCx = parseInt(fl[2], 10); fromCy = parseInt(fl[3], 10); fromLabel = fl[1];
        if (fl.length >= 10) { fromEnabled = fl[9] !== "0"; setAXCacheEntry(fromCk, { rawCx: fromCx, rawCy: fromCy, ex: parseInt(fl[4], 10), ey: parseInt(fl[5], 10), ew: parseInt(fl[6], 10), eh: parseInt(fl[7], 10), role: fl[8], enabled: fromEnabled, elText: fl[1], ts: Date.now() }); }
      }

      // Resolve to element (only in label mode — coordinate mode already resolved above)
      if (toText) {
        if (toCached) {
          toCx = toCached.rawCx; toCy = toCached.rawCy; toLabel = toCached.elText; toEnabled = toCached.enabled;
        } else {
          if (!toResult || "error" in toResult) {
            return axErrorWithScreenshot(
              (toResult as { error: ReturnType<typeof errorResult> }) ?? { error: errorResult(`Element "${toText}" not found`) },
              screenshot, { app, windowIndex }
            );
          }
          const tl = toResult.output.split("\n");
          if (tl[0] === "SKIPPED") return axSkippedResult(tl, toIndex, toText);
          if (tl[0] !== "FOUND" || tl.length < 4) return errorResult(`Element "${toText}" not found — unexpected AX response`);
          toCx = parseInt(tl[2], 10); toCy = parseInt(tl[3], 10); toLabel = tl[1];
          if (tl.length >= 10) { toEnabled = tl[9] !== "0"; setAXCacheEntry(toCk, { rawCx: toCx, rawCy: toCy, ex: parseInt(tl[4], 10), ey: parseInt(tl[5], 10), ew: parseInt(tl[6], 10), eh: parseInt(tl[7], 10), role: tl[8], enabled: toEnabled, elText: tl[1], ts: Date.now() }); }
        }
      }

      // Apply offsets to element centers
      if (fromOffsetX) fromCx += fromOffsetX;
      if (fromOffsetY) fromCy += fromOffsetY;
      if (toOffsetX) toCx += toOffsetX;
      if (toOffsetY) toCy += toOffsetY;

      // Build smooth drag with intermediate steps (dm: = drag move with button held)
      const numSteps = steps ?? 10;
      const stepDelay = Math.max(1, Math.floor((duration ?? 300) / numSteps));
      const cmds: string[] = [`dd:${fromCx},${fromCy}`];
      for (let i = 1; i <= numSteps; i++) {
        const t = i / numSteps;
        cmds.push(`dm:${Math.round(fromCx + (toCx - fromCx) * t)},${Math.round(fromCy + (toCy - fromCy) * t)}`);
        if (i < numSteps) cmds.push(`w:${stepDelay}`);
      }
      cmds.push(`du:${toCx},${toCy}`);
      const args = buildCliclickArgs(cmds, modifiers);
      const dragResult = await execCommand("cliclick", args, { timeout: Math.max(5000, (duration ?? 300) + 2000) });
      if (dragResult.exitCode !== 0) return errorResult(`Drag failed: ${dragResult.stderr}`);

      if (axDragConfirmTextTimeout !== undefined && axDragConfirmText === undefined) return errorResult("confirmTextTimeout requires confirmText.");
      if (axDragConfirmGoneTextTimeout !== undefined && axDragConfirmGoneText === undefined) return errorResult("confirmGoneTextTimeout requires confirmGoneText.");
      const extra = await afterAction(wait, screenshot);
      const elapsed = Date.now() - t0;
      const disabledWarning = (!fromEnabled || !toEnabled)
        ? `${!fromEnabled ? `"${fromLabel}" (from)` : ""}${!fromEnabled && !toEnabled ? " and " : ""}${!toEnabled ? `"${toLabel}" (to)` : ""} ${!fromEnabled && !toEnabled ? "are" : "is"} DISABLED — drag may have no effect`
        : undefined;
      const axDragConfirmInfo = axDragConfirmText !== undefined
        ? await pollAXConfirmText(axDragConfirmText, { app: axDragConfirmApp ?? app, timeoutMs: axDragConfirmTextTimeout })
        : undefined;
      const axDragConfirmGoneInfo = axDragConfirmGoneText !== undefined
        ? await pollAXConfirmGoneText(axDragConfirmGoneText, { app: axDragConfirmApp ?? app, timeoutMs: axDragConfirmGoneTextTimeout })
        : undefined;
      return textResult(JSON.stringify({
        dragged: { from: fromLabel, to: toLabel },
        fromCenter: { x: fromCx, y: fromCy },
        toCenter: { x: toCx, y: toCy },
        ...(modifiers?.length ? { modifiers } : {}),
        ...(disabledWarning ? { warning: disabledWarning } : {}),
        ...(appWarn ? { appWarning: appWarn.trim() } : {}),
        ...(elapsed >= 500 ? { elapsed: `${(elapsed / 1000).toFixed(1)}s` } : {}),
        ...(axDragConfirmInfo ? { confirmText: axDragConfirmInfo } : {}),
        ...(axDragConfirmGoneInfo ? { confirmGoneText: axDragConfirmGoneInfo } : {}),
      }), ...extra);
    }
  );

  // ax_read_table: read native AX table/outline content as structured rows
  server.registerTool(
    "ax_read_table",
    {
      title: "Read Native Table (AX)",
      description:
        "Read row data from a native macOS AX table or outline (list view). " +
        "Finds the first AXTable or AXOutline in the target window and returns rows as arrays of cell values. " +
        "Useful for reading Finder list view, Settings device lists, Mail message lists, Terminal output tables, etc. " +
        "Returns header row (column names) when available, then data rows. " +
        "Use 'tableIndex' to target the Nth table (0-based) when a window has multiple tables.",
      inputSchema: z.object({
        app: z.string().optional().describe("App name (e.g. 'Finder'). Defaults to frontmost app."),
        window: z.number().int().min(1).optional().describe("Window index (1-based). Default 1."),
        windowTitle: z.string().optional().describe("Target window by title substring instead of index. Cannot combine with 'window'."),
        tableIndex: z.number().int().min(0).optional().describe("0-based index to select among multiple tables. Default 0 (first table)."),
        maxRows: z.number().int().min(1).max(500).optional().describe("Maximum rows to return (default 50). Increase for large lists."),
        offset: z.number().int().min(0).optional().describe("Skip this many rows before returning results. Use with maxRows for pagination of large tables. Example: offset:50, maxRows:50 returns rows 51-100."),
        coords: z.boolean().optional().describe("If true, include cx/cy center coordinates for each row. Useful for clicking specific rows after reading. Default false."),
        findRow: z.string().optional().describe("Search ALL rows for one containing this text (case-insensitive substring). Returns the matching row with coords. Use with clickRow/doubleClickRow/rightClickRow to act on it. Add findRowColumn to scope search to a specific column."),
        findRowExact: z.boolean().optional().describe("If true, findRow uses exact case-insensitive match instead of substring. Useful when shorter text might match multiple rows (e.g. 'Safari' would also match 'Safari Extensions' without exact:true)."),
        findRowIndex: z.number().int().min(0).optional().describe("0-based index to select among multiple matching rows. Default 0 (first match). Use findRowIndex:1 to get the second match."),
        findRowColumn: z.number().int().min(0).optional().describe("0-based column index to restrict the findRow search. Default: search all columns concatenated. Use findRowColumn:1 to match only against the second column value (e.g. find row where Status column = 'Active')."),
        columnName: z.string().optional().describe("Find the column index by header name (case-insensitive substring) instead of specifying findRowColumn as a number. E.g. columnName:'Status' automatically finds the 'Status' column index. Cannot combine with findRowColumn."),
        clickRow: z.boolean().optional().describe("When findRow matches, single-click the row center. Returns {clicked:'single'} in result."),
        doubleClickRow: z.boolean().optional().describe("When findRow matches, double-click the row center (opens items in most apps). Returns {clicked:'double'} in result."),
        rightClickRow: z.boolean().optional().describe("When findRow matches, right-click the row center to open context menu. Returns {clicked:'right'} in result."),
        scrollToRow: z.boolean().optional().describe("When findRow matches, scroll the table so the row becomes visible before returning coords/clicking. Use when the target row may be scrolled off-screen."),
        screenshot: z.boolean().optional().describe("If true, capture a screenshot after reading."),
        asMarkdown: z.boolean().optional().describe("If true, output the table as a markdown table string instead of JSON arrays. Useful for displaying results in responses or copying to clipboard. Headers become the markdown header row; missing headers use column numbers."),
        columns: z.array(z.number().int().min(0)).optional().describe("0-based column indices to include in output. E.g. columns:[0,2] returns only the 1st and 3rd columns. Useful for wide tables where you only care about specific columns. Also filters the findRow result cells and markdown output."),
        waitForRows: z.number().int().min(1).optional().describe("Wait until the table has at least this many rows before returning. Polls every 500ms. Use waitForRowsTimeout to control how long to wait (default 10s). Useful for async-loading tables (downloads, search results, Activity Monitor processes). Returns {waitedForRowsMs} when condition is met."),
        waitForRowsTimeout: z.number().optional().describe("Timeout in ms for waitForRows polling (default 10000ms). If table doesn't reach the required row count within this time, returns whatever rows are currently available."),
        confirmText: z.string().optional().describe("After clicking a row, poll the AX tree until this text APPEARS (or timeout). Returns confirmText:{confirmed,confirmedAfterMs?}. Requires clickRow, doubleClickRow, or rightClickRow."),
        confirmTextTimeout: z.number().int().min(100).optional().describe("Max ms to wait for confirmText to appear (default 3000). Requires confirmText."),
        confirmGoneText: z.string().optional().describe("After clicking a row, poll the AX tree until this text DISAPPEARS (or timeout). Returns confirmGoneText:{confirmGone,confirmGoneAfterMs?}. Requires clickRow, doubleClickRow, or rightClickRow."),
        confirmGoneTextTimeout: z.number().int().min(100).optional().describe("Max ms to wait for confirmGoneText to disappear (default 3000). Requires confirmGoneText."),
        confirmApp: z.string().optional().describe("App to poll AX tree in for confirmText/confirmGoneText. Defaults to the same 'app' as the table. Use when clicking a row triggers UI change in a different app."),
      }),
    },
    async ({ app, window: windowIndexRaw, windowTitle, tableIndex = 0, maxRows = 50, offset: rowOffset = 0, coords, findRow, findRowExact, findRowIndex, findRowColumn, columnName, scrollToRow, clickRow, doubleClickRow, rightClickRow, screenshot, asMarkdown, columns: columnFilter, waitForRows, waitForRowsTimeout, confirmText: tableConfirmText, confirmTextTimeout: tableConfirmTextTimeout, confirmGoneText: tableConfirmGoneText, confirmGoneTextTimeout: tableConfirmGoneTextTimeout, confirmApp: tableConfirmApp }) => {
      // Resolve windowTitle → windowIndex if needed
      if (windowTitle !== undefined && windowIndexRaw !== undefined) {
        return errorResult("Cannot combine window and windowTitle — both specify the target window. Use one or the other.");
      }
      let windowIndex = windowIndexRaw ?? 1;
      if (windowTitle !== undefined) {
        const resolved = await resolveWindowTitle(app, windowTitle);
        if (resolved === null) return errorResult(`No window with title containing "${windowTitle}" found in ${app ?? "frontmost app"}.`);
        windowIndex = resolved;
      }
      // Validate conflicting params
      const clickModes = [clickRow, doubleClickRow, rightClickRow].filter(Boolean).length;
      if (clickModes > 1) return errorResult("Cannot combine clickRow, doubleClickRow, rightClickRow — choose one click type.");
      if ((clickRow || doubleClickRow || rightClickRow) && !findRow) return errorResult("clickRow/doubleClickRow/rightClickRow require findRow — specify the text to search for.");
      if (tableConfirmText !== undefined && !(clickRow || doubleClickRow || rightClickRow)) return errorResult("confirmText requires clickRow, doubleClickRow, or rightClickRow — confirmation only applies after clicking a row.");
      if (tableConfirmTextTimeout !== undefined && tableConfirmText === undefined) return errorResult("confirmTextTimeout requires confirmText.");
      if (tableConfirmGoneText !== undefined && !(clickRow || doubleClickRow || rightClickRow)) return errorResult("confirmGoneText requires clickRow, doubleClickRow, or rightClickRow — confirmation only applies after clicking a row.");
      if (tableConfirmGoneTextTimeout !== undefined && tableConfirmGoneText === undefined) return errorResult("confirmGoneTextTimeout requires confirmGoneText.");
      if (rowOffset > 0 && findRow) return errorResult("Cannot combine offset and findRow — findRow searches ALL rows regardless of offset. Remove offset or use findRow without offset.");
      if (findRowExact && !findRow) return errorResult("findRowExact requires findRow — it controls whether findRow uses exact or substring matching.");
      if (findRowIndex !== undefined && !findRow) return errorResult("findRowIndex requires findRow — it selects the Nth matching row.");
      if (findRowColumn !== undefined && !findRow) return errorResult("findRowColumn requires findRow — it scopes the column to search within.");
      if (columnName !== undefined && !findRow) return errorResult("columnName requires findRow — it resolves the column to search by header name.");
      if (columnName !== undefined && findRowColumn !== undefined) return errorResult("Cannot combine columnName and findRowColumn — both specify the target column. Use one or the other.");
      const appWarn = await activateApp(app);
      const processLine = buildAXProcessLine(app);
      const script = `
tell application "System Events"
${processLine}
set lb to ASCII character 10
set tb to ASCII character 9
set w to window ${windowIndex}
-- Collect scroll areas from window and from splitter groups (Finder pattern)
set allSAs to {}
try
set directSAs to every scroll area of w
repeat with sa in directSAs
set end of allSAs to sa
end repeat
end try
try
set sgs to every splitter group of w
repeat with sg in sgs
try
set sgSAs to every scroll area of sg
repeat with sa in sgSAs
set end of allSAs to sa
end repeat
end try
end repeat
end try
-- Collect tables and outlines from all scroll areas
set foundEls to {}
set foundKinds to {}
repeat with sa in allSAs
try
set os to every outline of sa
repeat with o in os
set end of foundEls to o
set end of foundKinds to "outline"
end repeat
end try
try
set ts to every table of sa
repeat with t in ts
set end of foundEls to t
set end of foundKinds to "table"
end repeat
end try
end repeat
-- Fallback: direct children of window and splitter groups
if (count of foundEls) = 0 then
try
set os to every outline of w
repeat with o in os
set end of foundEls to o
set end of foundKinds to "outline"
end repeat
end try
try
set ts to every table of w
repeat with t in ts
set end of foundEls to t
set end of foundKinds to "table"
end repeat
end try
end if
-- Deep fallback: scan first 500 elements for table/outline in any container
if (count of foundEls) = 0 then
try
set allEls to entire contents of w
set scanLimit to 500
set scanIdx to 0
repeat with el in allEls
if scanIdx >= scanLimit then exit repeat
set scanIdx to scanIdx + 1
try
set r to role of el as string
if r is "AXOutline" or r is "AXTable" then
set end of foundEls to el
if r is "AXOutline" then
set end of foundKinds to "outline"
else
set end of foundKinds to "table"
end if
exit repeat
end if
end try
end repeat
end try
end if
if (count of foundEls) = 0 then return "NOTABLE"
set tableNum to ${tableIndex}
if tableNum >= (count of foundEls) then return "INDEXERROR:" & (count of foundEls)
set foundEl to item (tableNum + 1) of foundEls
set foundKind to item (tableNum + 1) of foundKinds
-- Read column headers (works for AXTable, not always for AXOutline)
set headerLine to ""
try
set cols to every column of foundEl
repeat with c in cols
set cn to ""
try
set cn to name of c
if cn is missing value then set cn to ""
end try
set headerLine to headerLine & cn & tb
end repeat
end try
${columnName !== undefined ? `-- Resolve columnName to column index by scanning headers
set targetCol to -1
set colScanIdx to 0
try
set cols2 to every column of foundEl
repeat with c2 in cols2
set colScanIdx to colScanIdx + 1
set cn2 to ""
try
set cn2 to name of c2
if cn2 is missing value then set cn2 to ""
end try
ignoring case
if cn2 contains ${JSON.stringify(columnName)} then
set targetCol to colScanIdx
exit repeat
end if
end ignoring
end repeat
end try
if targetCol = -1 then return foundKind & lb & "0" & lb & "COLNOTFOUND:" & ${JSON.stringify(columnName)}` : ""}
-- Read rows
set allRows to every row of foundEl
set totalRows to count of allRows
${findRow ? `-- findRow mode: scan all rows for text match
set searchTarget to ${JSON.stringify(findRow.toLowerCase())}
set foundRowEl to missing value
set foundRowIdx to 0
set matchCount to 0
set targetMatchIdx to ${findRowIndex ?? 0}
${findRowColumn !== undefined ? `set targetCol to ${findRowColumn + 1}` : ""}
repeat with i from 1 to totalRows
set r to item i of allRows
set rowText to ""
try
set rowUIs to every UI element of r
${(findRowColumn !== undefined || columnName !== undefined) ? `-- column-scoped search: check only column targetCol
if (count of rowUIs) >= targetCol then
set u to item targetCol of rowUIs
set cv to ""
try
set cv to name of u
if cv is missing value then set cv to ""
end try
if cv is "" then
try
set cv to value of u
if cv is missing value then set cv to ""
end try
end if
set rowText to cv as string
end if` : `repeat with u in rowUIs
set cv to ""
try
set cv to name of u
if cv is missing value then set cv to ""
end try
if cv is "" then
try
set cv to value of u
if cv is missing value then set cv to ""
end try
end if
set rowText to rowText & (cv as string) & " "
end repeat`}
end try
-- Trim trailing space for exact comparison
if length of rowText > 0 then
if last character of rowText is " " then
set rowText to text 1 thru -2 of rowText
end if
end if
ignoring case
${findRowExact
  ? `if rowText is searchTarget then`
  : `if rowText contains searchTarget then`}
set matchCount to matchCount + 1
if matchCount > targetMatchIdx then
set foundRowEl to r
set foundRowIdx to i
exit repeat
end if
end if
end ignoring
end repeat
if foundRowEl is missing value then return foundKind & lb & (totalRows as string) & lb & "ROWNOTFOUND"
${scrollToRow ? `-- Scroll row into view before reading position
try
perform action "AXScrollToVisible" of foundRowEl
delay 0.2
end try` : ""}
set rp to position of foundRowEl
set rs to size of foundRowEl
set rcx to (item 1 of rp) + ((item 1 of rs) div 2)
set rcy to (item 2 of rp) + ((item 2 of rs) div 2)
set rowLine to ""
try
set rowUIs to every UI element of foundRowEl
repeat with u in rowUIs
set cv to ""
try
set cv to name of u
if cv is missing value then set cv to ""
end try
if cv is "" then
try
set cv to value of u
if cv is missing value then set cv to ""
end try
end if
set rowLine to rowLine & (cv as string) & tb
end repeat
end try
return foundKind & lb & (totalRows as string) & lb & "ROWFOUND" & lb & (rcx as string) & lb & (rcy as string) & lb & (foundRowIdx as string) & lb & rowLine` : `set startRow to ${rowOffset + 1}
set endRow to totalRows
if startRow > totalRows then set startRow to totalRows + 1
set limitRows to endRow - startRow + 1
if limitRows > ${maxRows} then set limitRows to ${maxRows}
set endRow to startRow + limitRows - 1
set output to ""
repeat with i from startRow to endRow
set r to item i of allRows
set rowLine to ""
${coords ? `-- Include row center coordinates
try
set rp to position of r
set rs to size of r
set rcx to (item 1 of rp) + ((item 1 of rs) div 2)
set rcy to (item 2 of rp) + ((item 2 of rs) div 2)
set rowLine to "COORD" & tb & (rcx as string) & tb & (rcy as string) & tb
end try` : ""}
-- Use UI elements of row (works for both AXTable and AXOutline)
try
set rowUIs to every UI element of r
repeat with u in rowUIs
set cv to ""
try
set cv to name of u
if cv is missing value then set cv to ""
end try
if cv is "" then
try
set cv to value of u
if cv is missing value then set cv to ""
end try
end if
set rowLine to rowLine & (cv as string) & tb
end repeat
end try
set output to output & rowLine & lb
end repeat
return foundKind & lb & (totalRows as string) & lb & headerLine & lb & output`}
end tell
end tell`;
      let r = await execCommand("/usr/bin/osascript", ["-e", script], { timeout: 15000 });
      // waitForRows: poll until table has at least N rows
      let waitedForRowsMs: number | undefined;
      if (waitForRows !== undefined) {
        const wfrDeadline = Date.now() + (waitForRowsTimeout ?? 10000);
        const wfrT0 = Date.now();
        while (Date.now() < wfrDeadline) {
          if (r.exitCode !== 0) break;
          const outLines = r.stdout.trimEnd().split("\n");
          const rowCount = parseInt(outLines[1] || "0", 10);
          if (rowCount >= waitForRows) break;
          await new Promise(res => setTimeout(res, 500));
          r = await execCommand("/usr/bin/osascript", ["-e", script], { timeout: 15000 });
        }
        waitedForRowsMs = Date.now() - wfrT0;
      }
      if (r.exitCode !== 0) return errorResult(`ax_read_table failed: ${r.stderr.trim()}`);
      const out = r.stdout.trimEnd();
      if (out === "NOTABLE") return errorResult(`No AXTable or AXOutline found in ${app || "frontmost app"} window ${windowIndex}. The app may use custom rendering. Try read_ui or screen_parse instead.`);
      if (out.startsWith("INDEXERROR:")) {
        const count = parseInt(out.split(":")[1], 10);
        return errorResult(`tableIndex ${tableIndex} out of range — window has ${count} table${count !== 1 ? "s" : ""} (0-based).`);
      }
      const lines = out.split("\n");
      const kind = lines[0] || "table";
      const totalRows = parseInt(lines[1] || "0", 10);

      // columnName mode: check for COLNOTFOUND
      if (columnName !== undefined) {
        const status3 = lines[2] || "";
        if (status3.startsWith("COLNOTFOUND:")) {
          return errorResult(`Column "${columnName}" not found in table headers. Check the column name matches a header (case-insensitive substring).`);
        }
      }

      // findRow mode: lines[2] is "ROWFOUND" or "ROWNOTFOUND"
      if (findRow) {
        const status = lines[2] || "";
        if (status === "ROWNOTFOUND") return errorResult(`No row containing "${findRow}" found in ${kind} (${totalRows} total rows)${columnName !== undefined ? ` in column "${columnName}"` : findRowColumn !== undefined ? ` in column ${findRowColumn}` : ""}.`);
        if (status !== "ROWFOUND") return errorResult(`ax_read_table findRow: unexpected response: ${status}`);
        const cx = parseInt(lines[3] || "0", 10);
        const cy = parseInt(lines[4] || "0", 10);
        const rowIndex = parseInt(lines[5] || "0", 10);
        const cellLine = lines[6] || "";
        let parsedCells = cellLine.split("\t").map(s => s.trim()).filter((_, i, a) => i < a.length - 1 || a[i] !== "");
        if (columnFilter !== undefined) parsedCells = parsedCells.filter((_, i) => columnFilter.includes(i));
        let clickedMode: string | undefined;
        if (clickRow) {
          await execCommand("/usr/local/bin/cliclick", [`c:${cx},${cy}`], { timeout: 3000 });
          clickedMode = "single";
        } else if (doubleClickRow) {
          await execCommand("/usr/local/bin/cliclick", [`dc:${cx},${cy}`], { timeout: 3000 });
          clickedMode = "double";
        } else if (rightClickRow) {
          await execCommand("/usr/local/bin/cliclick", [`rc:${cx},${cy}`], { timeout: 3000 });
          clickedMode = "right";
        }
        const extra = await afterAction(undefined, screenshot);
        const tableConfirmInfo = tableConfirmText !== undefined && clickedMode
          ? await pollAXConfirmText(tableConfirmText, { app: tableConfirmApp ?? app, timeoutMs: tableConfirmTextTimeout })
          : undefined;
        const tableConfirmGoneInfo = tableConfirmGoneText !== undefined && clickedMode
          ? await pollAXConfirmGoneText(tableConfirmGoneText, { app: tableConfirmApp ?? app, timeoutMs: tableConfirmGoneTextTimeout })
          : undefined;
        const result: Record<string, unknown> = {
          kind, totalRows, found: true, rowIndex,
          cx, cy, cells: parsedCells,
          ...(clickedMode ? { clicked: clickedMode } : {}),
          ...(tableConfirmInfo ? { confirmText: tableConfirmInfo } : {}),
          ...(tableConfirmGoneInfo ? { confirmGoneText: tableConfirmGoneInfo } : {}),
          ...(waitedForRowsMs !== undefined ? { waitedForRowsMs } : {}),
          ...(appWarn ? { appWarning: appWarn.trim() } : {}),
        };
        return textResult(JSON.stringify(result, null, 2), ...extra);
      }

      const headerLine = lines[2] || "";
      const dataLines = lines.slice(3).filter(l => l.length > 0);

      const parseRow = (line: string): string[] => { const parts = line.split("\t").map(s => s.trim()); if (parts.length > 0 && parts[parts.length - 1] === "") parts.pop(); return parts; };
      const headers = headerLine ? parseRow(headerLine) : [];
      type RowEntry = string[] | { cx: number; cy: number; cells: string[] };
      const rows: RowEntry[] = dataLines.map(line => {
        if (coords && line.startsWith("COORD\t")) {
          const parts = line.split("\t").map(s => s.trim());
          const cx = parseInt(parts[1] ?? "0", 10);
          const cy = parseInt(parts[2] ?? "0", 10);
          const cells = parts.slice(3).filter((_, i, a) => i < a.length - 1 || a[i] !== "");
          return { cx, cy, cells };
        }
        return parseRow(line);
      });

      // Apply column filter to headers and rows
      const filteredHeaders = columnFilter !== undefined ? headers.filter((_, i) => columnFilter.includes(i)) : headers;
      const filteredRows = columnFilter !== undefined
        ? rows.map(r => Array.isArray(r)
          ? r.filter((_, i) => columnFilter.includes(i))
          : { ...(r as { cx: number; cy: number; cells: string[] }), cells: (r as { cells: string[] }).cells.filter((_, i) => columnFilter.includes(i)) })
        : rows;

      const extra = await afterAction(undefined, screenshot);
      if (asMarkdown) {
        const getCells = (r: typeof filteredRows[0]) => Array.isArray(r) ? r : (r as { cells: string[] }).cells;
        const firstCells = filteredRows[0] ? getCells(filteredRows[0]) : [];
        const headerRow = filteredHeaders.length > 0 ? filteredHeaders : firstCells.map((_: string, i: number) => `Col${i + 1}`);
        const sep = headerRow.map(() => "---").join(" | ");
        const mdRows = [
          "| " + headerRow.join(" | ") + " |",
          "| " + sep + " |",
          ...filteredRows.map(r => {
            const cells = getCells(r);
            return "| " + cells.map((c: string) => (c ?? "").replace(/\|/g, "\\|")).join(" | ") + " |";
          }),
        ];
        const mdNote = totalRows > rowOffset + filteredRows.length ? `\n\n_Showing rows ${rowOffset + 1}–${rowOffset + filteredRows.length} of ${totalRows}. Use offset:${rowOffset + filteredRows.length} for next page._` : "";
        return textResult(mdRows.join("\n") + mdNote, ...extra);
      }
      const result: Record<string, unknown> = {
        kind,
        totalRows,
        returnedRows: filteredRows.length,
        ...(rowOffset > 0 ? { offset: rowOffset } : {}),
        ...(filteredHeaders.length > 0 ? { headers: filteredHeaders } : {}),
        rows: filteredRows,
        ...(totalRows > rowOffset + filteredRows.length ? { note: `Showing rows ${rowOffset + 1}-${rowOffset + filteredRows.length} of ${totalRows}. Use offset:${rowOffset + filteredRows.length} to get next page.` } : {}),
        ...(waitedForRowsMs !== undefined ? { waitedForRowsMs } : {}),
        ...(appWarn ? { appWarning: appWarn.trim() } : {}),
      };
      return textResult(JSON.stringify(result, null, 2), ...extra);
    }
  );

}
