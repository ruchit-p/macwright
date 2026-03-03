import { readFile, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { execCommand, activateApp, textResult, errorResult, getAllDisplayBounds, getScreenshotScale, getWindowBounds } from "../../utils/exec.js";
import { afterAction, captureScreenHash } from "../../utils/capture.js";
import { axRoleMap, axTextExtractAS, resolveGroupPath, axClickCacheKey, setAXCacheEntry, buildAXFindAllScript, buildAXProcessLine, axScanDiagnostic, buildAXFindScript, axRetryLoop, resolveWindowTitle, pollAXConfirmText, pollAXConfirmGoneText } from "./ax-helpers.js";
import { buildPressKeyAS } from "./native-ui.js";
import { ensureOmniParser, omniParserRequest } from "../screenshot.js";

// Static JXA scripts (hoisted — no template vars, avoids string reconstruction per call)
const jxaFrontmostName = `var se=Application('System Events');se.applicationProcesses.whose({frontmost:true})[0].name()`;
const jxaFrontmostInfo = `var se=Application('System Events');var p=se.applicationProcesses.whose({frontmost:true})[0];` +
  `var o={app:p.name()};try{o.pid=p.unixId()}catch(e){}` +
  `try{var w=p.windows[0];o.title=w.name();var pos=w.position();var sz=w.size();` +
  `o.bounds={x:pos[0],y:pos[1],width:sz[0],height:sz[1]}}catch(e){}JSON.stringify(o)`;

export function registerSystemTools(server: McpServer) {
  server.registerTool(
    "open_spotlight",
    {
      title: "Open via Spotlight",
      description:
        "Open an app, file, or anything via Spotlight search. Presses Cmd+Space, types the query, waits for results, then presses Enter. " +
        "More reliable than open_app for apps with non-obvious bundle names. Also works for files, folders, settings panes, and calculations. " +
        "Use delay param to control wait before pressing Enter (default 500ms — enough for Spotlight to show first result).",
      inputSchema: z.object({
        query: z.string().describe("What to search for in Spotlight (e.g. 'Safari', 'System Settings', 'Wi-Fi')"),
        index: z.number().int().min(0).optional().describe("0-based index of result to select. Default 0 (first/top result). Presses arrow-down N times before Enter."),
        delay: z.number().optional().default(500).describe("Milliseconds to wait after typing before pressing Enter. Default 500ms. Increase for slower Macs or complex searches."),
        waitForApp: z.string().optional().describe("App name to wait for after launching. Polls until this app is frontmost (up to waitTimeout). More reliable than fixed 'wait'."),
        waitTimeout: z.number().int().min(1000).max(30000).optional()
          .describe("Max time in ms to wait for waitForApp. Default 5000ms. Increase for slow-launching apps (e.g. 15000 for Xcode)."),
        noEnter: z.boolean().optional()
          .describe("If true, type query but do NOT press Enter. Spotlight stays open showing results. Use with screenshot:true to preview search results before selecting. Follow up with press_key('return') to confirm."),
        wait: z.number().optional().describe("Milliseconds to wait after pressing Enter (for app to launch)."),
        screenshot: z.boolean().optional().describe("If true, capture a screenshot after the app launches."),
        confirmText: z.string().optional()
          .describe("After launching, poll the AX tree until this text APPEARS — confirms a specific UI element loaded (e.g. 'General' in System Settings). More targeted than waitForApp. Returns confirmText:{confirmed,confirmedAfterMs?}."),
        confirmTextTimeout: z.number().int().min(100).optional()
          .describe("Max ms to wait for confirmText (default 3000). Requires confirmText."),
        confirmApp: z.string().optional()
          .describe("App to poll AX tree in for confirmText. Defaults to frontmost app after launch."),
      }),
    },
    async ({ query, index: resultIndex, delay, waitForApp, waitTimeout, noEnter, wait: waitMs, screenshot, confirmText: spotConfirmText, confirmTextTimeout: spotConfirmTextTimeout, confirmApp: spotConfirmApp }) => {
      if (spotConfirmTextTimeout !== undefined && spotConfirmText === undefined) {
        return errorResult("confirmTextTimeout requires confirmText.");
      }
      if (noEnter && spotConfirmText !== undefined) {
        return errorResult("confirmText requires Enter to be pressed (noEnter:true prevents this). Remove noEnter or confirmText.");
      }
      if (noEnter && waitForApp) {
        return errorResult("noEnter:true prevents Enter from being pressed, so waitForApp would always timeout. Remove one of them.");
      }
      if (waitTimeout !== undefined && !waitForApp) {
        return errorResult("waitTimeout requires waitForApp — it controls how long to wait for the app to become frontmost. Without waitForApp, waitTimeout has no effect. Add waitForApp with the app name, or remove waitTimeout.");
      }
      // Single AppleScript: Cmd+Space → type query → wait → optional arrow-down → Enter
      const delaySeconds = (delay / 1000).toFixed(2);
      const arrowDowns = (resultIndex && resultIndex > 0)
        ? Array.from({ length: resultIndex }, () => "key code 125\ndelay 0.05").join("\n")
        : "";
      const enterLine = noEnter ? "" : "key code 36";
      const spotlightScript = `tell application "System Events"
key code 49 using command down
delay 0.3
keystroke ${JSON.stringify(query)}
delay ${delaySeconds}
${arrowDowns}
${enterLine}
end tell`;
      const spotResult = await execCommand("/usr/bin/osascript", ["-e", spotlightScript], {
        timeout: Math.max(5000, delay + 3000),
      });
      if (spotResult.exitCode !== 0) {
        return errorResult(`Spotlight failed: ${spotResult.stderr}`);
      }

      if (noEnter) {
        const extra = await afterAction(waitMs, screenshot);
        return textResult(JSON.stringify({ spotlight: query, status: "showing results (noEnter)" }), ...extra);
      }

      // Wait for specific app to become frontmost
      if (waitForApp) {
        const appDeadline = Date.now() + (waitTimeout ?? 5000);
        while (Date.now() < appDeadline) {
          try {
            const checkR = await execCommand("/usr/bin/osascript", ["-l", "JavaScript", "-e", jxaFrontmostName], { timeout: 2000 });
            if (checkR.exitCode === 0 && checkR.stdout.trim().toLowerCase().includes(waitForApp.toLowerCase())) break;
          } catch { /* continue */ }
          await new Promise(r => setTimeout(r, 300));
        }
      }
      // Parallelize: afterAction (wait+screenshot) + frontmostApp info query (both read-only)
      const [extra, fmResult] = await Promise.all([
        afterAction(waitMs, screenshot),
        execCommand("/usr/bin/osascript", ["-l", "JavaScript", "-e", jxaFrontmostInfo], { timeout: 3000 }).catch(() => null),
      ]);
      const info: Record<string, unknown> = { spotlight: query };
      try {
        if (fmResult && fmResult.exitCode === 0) {
          const parsed = JSON.parse(fmResult.stdout.trim());
          if (parsed.app) info.frontmostApp = parsed.app;
          if (parsed.pid) info.pid = parsed.pid;
          if (parsed.title) info.windowTitle = parsed.title;
          if (parsed.bounds) info.bounds = parsed.bounds;
        }
      } catch { /* best-effort */ }
      // confirmText: poll AX tree until specified text appears after spotlight launch
      const spotConfirmInfo = spotConfirmText !== undefined
        ? await pollAXConfirmText(spotConfirmText, { app: spotConfirmApp, timeoutMs: spotConfirmTextTimeout })
        : undefined;
      if (spotConfirmInfo) info.confirmText = spotConfirmInfo;
      return textResult(JSON.stringify(info), ...extra);
    }
  );

  server.registerTool(
    "wait_for_ui",
    {
      title: "Wait for UI Element (Native)",
      description:
        "Wait for a native macOS UI element to appear in an app's AX tree. " +
        "Polls the Accessibility tree every 500ms until an element matching the text (and optional role) is found, or timeout. " +
        "Returns element coordinates (x, y, width, height) and role — ready for clicking without a follow-up read_ui call. " +
        "Use this after actions that trigger UI changes in native apps (e.g., clicking a button that opens a panel, waiting for a dialog). " +
        "Complements wait_for_element (web) with native app support. " +
        "Use 'group' to scope search to a UI region (faster for complex apps). " +
        "Omit 'text' and use only 'role' to wait for any element of that role — e.g. role:'progress' with gone:true waits for loading spinners to disappear.",
      inputSchema: z.object({
        text: z.string().optional().describe("Text to search for in UI elements (case-insensitive substring match). Omit to match any element of the specified role."),
        texts: z.array(z.string()).optional()
          .describe("Alternative to 'text': wait for ANY of these texts to appear. Returns which text was found. Useful when expected state could be one of several options (e.g. ['Success', 'Error', 'Done'])."),
        app: z.string().optional().describe("App name to search in. Defaults to frontmost app."),
        role: z.enum(["text", "button", "input", "search", "checkbox", "popup", "slider", "radio", "image", "menu", "link", "progress", "disclosure", "tab"]).optional()
          .describe("Filter by element role"),
        group: z.string().optional()
          .describe("Scope to UI group: 'toolbar', 'sidebar', 'content', or AX role like 'split group 1'. Use read_ui(group:'list') to discover groups."),
        window: z.number().int().min(1).optional()
          .describe("Window index (1-based). Defaults to 1 (frontmost). Use 2 for second window, etc."),
        windowTitle: z.string().optional()
          .describe("Target window by title substring instead of index. Cannot combine with 'window'."),
        exact: z.boolean().optional()
          .describe("If true, match text exactly (case-insensitive) instead of substring."),
        regex: z.boolean().optional()
          .describe("If true, text is treated as a regex pattern (case-insensitive). Overrides 'exact'. Use for complex matching like 'Save.*As' or '\\\\d+ items'."),
        index: z.number().int().min(0).optional()
          .describe("Wait for at least (index+1) matching elements. Default 0 (wait for first match). Use index:2 to wait for 3+ matches."),
        value: z.string().optional()
          .describe("Wait for element to have this specific value. For checkboxes: '1' (checked) or '0' (unchecked). For sliders/popups: the value string."),
        valueRegex: z.boolean().optional()
          .describe("If true, treat 'value' as a case-insensitive regex pattern to match against the element's current value (instead of exact equality). Use for partial value matching or format checks (e.g. value:'\\\\d{4}', valueRegex:true waits for any 4-digit value). Requires 'value'. Cannot combine with gone."),
        valueContains: z.boolean().optional()
          .describe("If true, check if the element's value CONTAINS the given value substring (case-insensitive), instead of exact equality. Simpler than valueRegex for plain substring checks. Requires 'value'. Cannot combine with gone or valueRegex."),
        timeout: z.number().optional().default(5000).describe("Max wait time in ms (default 5000)"),
        gone: z.boolean().optional().describe("If true, wait for the element to DISAPPEAR instead of appear"),
        pollInterval: z.number().int().min(100).max(5000).optional()
          .describe("Polling interval in ms between AX tree checks. Default 500ms. Use 100-200ms for fast UI transitions, 1000-2000ms for slow operations to reduce CPU."),
        enabled: z.boolean().optional()
          .describe("If true, wait for element to be enabled (not just present). Useful for buttons that become enabled after form completion. If false, wait for element to become disabled."),
        clickAfter: z.boolean().optional()
          .describe("If true, automatically click the element center after finding it. Combines wait + click into one call. Only works when element has position/size."),
        near: z.object({
          x: z.number().describe("X coordinate"),
          y: z.number().describe("Y coordinate"),
          radius: z.number().optional().describe("Max distance in pixels (default 300). Only elements within this radius are considered."),
        }).optional()
          .describe("When multiple elements match, pick the one closest to this screen coordinate. Useful for position-specific waits (e.g. wait for a save button near a specific dialog). Combine with screenshotCoords:true for screenshot pixel coords."),
        nearText: z.string().optional()
          .describe("Anchor element text — find this element first and use its center as the near coordinate. Alternative to near:{x,y}: e.g. nearText:'Save dialog' to wait for the button nearest a labeled container. Cannot combine with near or gone."),
        nearTextExact: z.boolean().optional()
          .describe("If true, nearText uses exact case-insensitive match. Default: substring."),
        screenshotCoords: z.boolean().optional()
          .describe("If true, 'near' or 'region' coordinates are in screenshot pixel space and will be auto-scaled to screen coordinates. With 'app', uses window-based scaling (screen_x = window.x + ss_x × window.width/1280)."),
        notify: z.boolean().optional()
          .describe("If true, send a macOS notification when element is found (or times out). Useful for long waits."),
        typeAfter: z.string().optional()
          .describe("After finding the element, click it and type this text. Combines wait + click + type in one call. Common for dialogs: wait for 'File name' field to appear, then type the filename. Cannot combine with gone."),
        submitAfter: z.boolean().optional()
          .describe("If true along with typeAfter, press Enter after typing to submit the text. Useful for dialog filename prompts."),
        thenClickText: z.string().optional()
          .describe("After the wait condition is met (element found OR element gone), click a DIFFERENT element by this text label. Useful for 'wait for loading to finish, then click Next' patterns. Cannot combine with typeAfter."),
        thenClickExact: z.boolean().optional()
          .describe("If true, thenClickText uses exact match. Default: substring."),
        scrollUntilFound: z.boolean().optional()
          .describe("If true, scroll the app window on each poll cycle while waiting for the element. Useful when the element is below the fold in a long list. Cannot combine with gone."),
        scrollDirection: z.enum(["down", "up", "right", "left"]).optional()
          .describe("Direction to scroll when scrollUntilFound:true. Default: 'down'."),
        scrollStep: z.number().int().min(1).max(100).optional()
          .describe("Lines to scroll per poll cycle when scrollUntilFound:true. Default: 5."),
        screenshot: z.boolean().optional().describe("If true, capture a screenshot after finding (or confirming gone)."),
        thenPress: z.string().optional()
          .describe("After wait condition is met (element found or gone), press this named key. Named keys: return, tab, space, delete, esc, escape, arrow-up, arrow-down, arrow-left, arrow-right, enter. Single chars also work. Use 'esc' to dismiss a dialog after waiting for it to appear, 'return' to confirm, 'space' to toggle. Cannot combine with typeAfter or clickAfter."),
        allRequired: z.boolean().optional()
          .describe("When texts[] is provided: wait until ALL of the candidate texts are present in the AX tree (not just any one). Use for form-load verification or multi-step confirmation (e.g. texts:['Name','Email','Submit']). Returns {allFound:true, foundTexts:[...]}. Cannot combine with gone, near, nearText, or scrollUntilFound."),
        thenGone: z.number().optional()
          .describe("After the element is found (or thenPress fires), continue polling until it DISAPPEARS — confirms a loading spinner settled, a dialog was dismissed, or a status message cleared. Value is the second-phase timeout in ms. Returns {found:..., thenGone:{gone:bool, goneAfterMs:N}}. Use with role:'progress' to monitor loading: wait for spinner to appear then disappear. Cannot combine with gone, clickAfter, typeAfter, or thenClickText."),
        optional: z.boolean().optional()
          .describe("If true, return {exists:false} instead of an error when the element is not found on timeout. Useful for non-blocking 'does this element exist?' checks: wait_for_ui(text:'Premium', timeout:500, optional:true) returns {exists:false} if not found. Cannot combine with gone (use gone without optional — absence IS the expected state)."),
        thenFocus: z.boolean().optional()
          .describe("After element is found, set AX focus on it via JXA (sets AXFocused=true at element center). Moves keyboard focus without a mouse click. Useful for keyboard workflows: wait for a text field to appear, then focus it and press_key to interact. Returns {focused:bool} in result."),
        thenReadAttr: z.string().optional()
          .describe("After element is found, read the named AX attribute from it via JXA hit-test at its center coordinates. E.g. 'AXURL' to read a link's URL, 'AXDocument' for a document path, 'AXFilename' for a filename. Returns {thenReadAttr, thenReadAttrValue} in result. Cannot combine with gone."),
        thenScroll: z.number().optional()
          .describe("After element is found, scroll N lines at its center coordinates (positive=down, negative=up). Uses CGEvent scroll. 80ms settle before+after. Returns {thenScrolled:N} in result. Cannot combine with gone or scrollUntilFound."),
        thenPressKeys: z.array(z.string()).optional()
          .describe("After wait condition is met, press a sequence of named keys in order (80ms between each). E.g. thenPressKeys:['tab','tab','return'] to advance through fields and confirm. Uses AX_KEY_CODES map (same as press_key). Cannot combine with thenPress (use one or the other)."),
        verifyChange: z.boolean().optional()
          .describe("Capture screenshot hash before polling starts and again after condition is met. Returns {screenChanged:bool} — true if any visible change occurred. Adds ~400ms overhead (2 screencapture calls). Useful to confirm that finding/losing an element actually changed visual UI state."),
        region: z.object({
          x: z.number(),
          y: z.number(),
          width: z.number(),
          height: z.number(),
        }).optional()
          .describe("Bounding box filter — only match elements whose center falls inside this rectangle {x,y,width,height}. Use screenshotCoords:true to provide coordinates in screenshot pixel space. Cannot combine with near, nearText, gone, scrollUntilFound, or texts."),
        confirmText: z.string().optional()
          .describe("After the element is found, poll the AX tree until this DIFFERENT text APPEARS — confirms the discovery triggered an expected response (e.g. a panel opened, a status changed). Returns {confirmText:{confirmed:bool, confirmedAfterMs:N}}. Cannot combine with gone."),
        confirmTextTimeout: z.number().optional()
          .describe("Timeout in ms for confirmText polling (default 3000ms)."),
        confirmGoneText: z.string().optional()
          .describe("After the element is found, poll the AX tree until this DIFFERENT text DISAPPEARS — confirms discovery triggered a UI element dismissal. Inverse of confirmText. Returns {confirmGoneText:{confirmGone:bool, confirmGoneAfterMs?:N}}. Cannot combine with gone."),
        confirmGoneTextTimeout: z.number().optional()
          .describe("Timeout in ms for confirmGoneText polling (default 3000ms)."),
        minCount: z.number().int().min(1).optional()
          .describe("Wait until at least this many elements match the criteria (text/role). Useful for waiting for list items to load: minCount:3 waits until 3+ matches exist. Returns matchCount in result. Cannot combine with gone, near, nearText, region, index, or scrollUntilFound."),
        maxCount: z.number().int().min(0).optional()
          .describe("Wait until fewer than this many elements match (or zero). Useful for batch-delete confirmation: maxCount:0 waits until no matches remain. Returns matchCount in result. Cannot combine with near, nearText, region, or scrollUntilFound. When used alone (without text/role counting), acts as 'gone' for multiple elements."),
      }),
    },
    async ({ text: textParam, texts, app, role, group, window: windowIndexRaw, windowTitle, exact, regex: regexMatch, index: matchIndex, value: expectedValue, valueRegex: valueRegexFlag, valueContains: valueContainsFlag, timeout: timeoutMs, gone, enabled: enabledFilter, clickAfter, near, nearText, nearTextExact, screenshotCoords, pollInterval, notify, typeAfter, submitAfter, thenClickText, thenClickExact, scrollUntilFound, scrollDirection, scrollStep, screenshot, thenPress, allRequired, thenGone, optional: isOptional, thenFocus, thenReadAttr, thenScroll, thenPressKeys, verifyChange, region: wfuRegion, confirmText: wfuConfirmText, confirmTextTimeout: wfuConfirmTextTimeout, confirmGoneText: wfuConfirmGoneText, confirmGoneTextTimeout: wfuConfirmGoneTextTimeout, minCount: wfuMinCount, maxCount: wfuMaxCount }) => {
      const text = textParam ?? "";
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
      // Validate conflicting params
      if (!text && !texts?.length && !role) {
        return errorResult("Provide at least one of: 'text', 'texts', or 'role'. Without any filter, wait_for_ui would match all UI elements.");
      }
      if (exact && regexMatch) {
        return errorResult("Cannot combine exact and regex — regex already does pattern matching.");
      }
      if (gone && clickAfter) {
        return errorResult("Cannot combine gone and clickAfter — can't click an element that disappeared.");
      }
      if (gone && typeAfter !== undefined) {
        return errorResult("Cannot combine gone and typeAfter — can't type into a disappeared element.");
      }
      if (submitAfter && typeAfter === undefined) {
        return errorResult("submitAfter requires typeAfter — it presses Enter after typing. Provide typeAfter text.");
      }
      if (thenClickText && typeAfter !== undefined) {
        return errorResult("Cannot combine thenClickText and typeAfter — use typeAfter to type into the found element, or thenClickText to click a different element afterward. Not both.");
      }
      if (thenClickText && clickAfter) {
        return errorResult("Cannot combine thenClickText and clickAfter — clickAfter clicks the found element; thenClickText clicks a different element. Use one or the other.");
      }
      if (gone && expectedValue !== undefined) {
        return errorResult("Cannot combine gone and value — can't check the value of a disappeared element.");
      }
      if (valueRegexFlag) {
        if (!expectedValue) return errorResult("valueRegex requires value — provide a regex pattern to match against the element's value.");
        if (gone) return errorResult("Cannot combine valueRegex and gone — gone waits for disappearance, not value matching.");
        if (valueContainsFlag) return errorResult("Cannot combine valueRegex and valueContains — both modify value matching. Use one or the other.");
      }
      if (valueContainsFlag) {
        if (!expectedValue) return errorResult("valueContains requires value — provide the substring to check for.");
        if (gone) return errorResult("Cannot combine valueContains and gone — can't check value of a disappeared element.");
      }
      let expectedValueRe: RegExp | undefined;
      if (valueRegexFlag && expectedValue) {
        try { expectedValueRe = new RegExp(expectedValue, "i"); } catch { return errorResult(`Invalid valueRegex pattern: ${expectedValue}`); }
      }
      if (gone && enabledFilter !== undefined) {
        return errorResult("Cannot combine gone and enabled — can't check the enabled state of a disappeared element.");
      }
      if (texts?.length && regexMatch) {
        return errorResult("Cannot combine texts and regex — regex only applies to the 'text' param. Use multiple wait_for_ui calls for regex matching of different patterns.");
      }
      if (texts?.length && text) {
        return errorResult("Cannot combine text and texts — they are alternative ways to specify what to wait for. Use texts:[...] to wait for any of multiple strings, or text:\"...\" to wait for a single string. When both are provided, text is silently ignored.");
      }
      if (near && gone) {
        return errorResult("Cannot combine near and gone — gone waits for disappearance, near requires finding a positioned element.");
      }
      if (near && texts?.length) {
        return errorResult("Cannot combine near and texts — near only works with a single 'text' filter (not the multi-text 'texts' array). Use text:\"...\" instead.");
      }
      if (near && expectedValue !== undefined) {
        return errorResult("Cannot combine near and value — near mode uses buildAXFindAllScript which does not read element values. Find the element by position first, then check its value with a separate wait_for_ui call.");
      }
      if (near && matchIndex !== undefined) {
        return errorResult("Cannot combine near and index — near already selects by proximity so index-based disambiguation is redundant and conflicting.");
      }
      if (screenshotCoords && !near && !wfuRegion) {
        return errorResult("screenshotCoords requires near or region — it scales coordinates from screenshot pixels to screen pixels. Without near/region, screenshotCoords has no effect.");
      }
      if (nearText && near) {
        return errorResult("Cannot combine near and nearText — near provides explicit coordinates; nearText resolves an anchor element to coordinates. Use one or the other.");
      }
      if (nearText && gone) {
        return errorResult("Cannot combine nearText and gone — gone waits for disappearance, nearText proximity requires finding a positioned element.");
      }
      if (nearText && texts?.length) {
        return errorResult("Cannot combine nearText and texts — nearText only works with a single 'text' filter.");
      }
      if (nearTextExact && !nearText) {
        return errorResult("nearTextExact requires nearText — it controls whether nearText uses exact or substring matching.");
      }
      if (wfuRegion && near) {
        return errorResult("Cannot combine region and near — region is a rectangular bounding box filter; near is a proximity filter. Use one or the other.");
      }
      if (wfuRegion && nearText) {
        return errorResult("Cannot combine region and nearText — nearText resolves to near-mode proximity filter, which conflicts with region's bounding box filter.");
      }
      if (wfuRegion && gone) {
        return errorResult("Cannot combine region and gone — gone waits for disappearance; region filters by position which requires finding a positioned element.");
      }
      if (wfuRegion && scrollUntilFound) {
        return errorResult("Cannot combine region and scrollUntilFound — scrollUntilFound scrolls progressively; the region bounding box would be invalidated by scrolling.");
      }
      if (wfuRegion && texts?.length) {
        return errorResult("Cannot combine region and texts — region only works with a single 'text' filter (not the multi-text 'texts' array). Use text:\"...\" instead.");
      }
      if (scrollUntilFound && gone) {
        return errorResult("Cannot combine scrollUntilFound and gone — scrollUntilFound searches for an element to appear while scrolling; gone waits for it to disappear. These are contradictory.");
      }
      if (scrollUntilFound && !text && !texts?.length) {
        return errorResult("scrollUntilFound requires text or texts — it scrolls while searching for the specified element.");
      }
      if ((scrollDirection || scrollStep !== undefined) && !scrollUntilFound) {
        return errorResult("scrollDirection/scrollStep require scrollUntilFound:true.");
      }
      if (thenPress !== undefined && typeAfter !== undefined) {
        return errorResult("Cannot combine thenPress and typeAfter — typeAfter clicks the element and types text, thenPress presses a named key. Use one or the other.");
      }
      if (thenPress !== undefined && clickAfter) {
        return errorResult("Cannot combine thenPress and clickAfter — clickAfter clicks the element, thenPress presses a key. If you need both, use clickAfter then a separate press_key call.");
      }
      if (thenPressKeys !== undefined && thenPress !== undefined) {
        return errorResult("Cannot combine thenPressKeys and thenPress — both press keys after the wait. Use thenPressKeys for a sequence, thenPress for a single key.");
      }
      if (allRequired) {
        if (!texts?.length) return errorResult("allRequired requires texts[] — provide multiple candidate texts to wait for all of them at once.");
        if (gone) return errorResult("Cannot combine allRequired and gone — allRequired waits for all texts to appear, gone waits for disappearance.");
        if (near || nearText) return errorResult("Cannot combine allRequired with near/nearText — proximity mode requires a single resolved text.");
        if (scrollUntilFound) return errorResult("Cannot combine allRequired and scrollUntilFound — allRequired checks all texts in parallel and does not support progressive scrolling.");
      }
      if (thenGone !== undefined) {
        if (gone) return errorResult("Cannot combine thenGone and gone — gone waits for disappearance from the start; thenGone first waits for appearance then disappearance. Use one or the other.");
        if (clickAfter) return errorResult("Cannot combine thenGone and clickAfter — after clicking, the element may or may not disappear; use waitForGone in ax_click for click-triggered removal instead.");
        if (typeAfter !== undefined) return errorResult("Cannot combine thenGone and typeAfter — typeAfter interacts with the element; thenGone watches it disappear. These actions conflict.");
        if (thenClickText) return errorResult("Cannot combine thenGone and thenClickText — thenClickText clicks a different element after the wait, making thenGone's disappearance tracking ambiguous.");
      }
      if (isOptional && gone) {
        return errorResult("Cannot combine optional and gone — gone already succeeds when the element disappears. optional only changes timeout behavior (returns {exists:false} instead of error); for gone mode, timeout means element never disappeared which IS an error.");
      }
      if (thenReadAttr !== undefined && gone) {
        return errorResult("Cannot combine thenReadAttr and gone — gone waits for element disappearance so there is no element to read an attribute from.");
      }
      if (thenScroll !== undefined && gone) {
        return errorResult("Cannot combine thenScroll and gone — gone waits for element disappearance so there is no element center to scroll at.");
      }
      if (thenScroll !== undefined && scrollUntilFound) {
        return errorResult("Cannot combine thenScroll and scrollUntilFound — scrollUntilFound already scrolls during the search. thenScroll scrolls after finding. Use one or the other.");
      }
      if (wfuConfirmText !== undefined && gone) {
        return errorResult("Cannot combine confirmText and gone — gone waits for element disappearance; there is no post-found phase to confirm another element appearing.");
      }
      if (wfuConfirmTextTimeout !== undefined && wfuConfirmText === undefined) {
        return errorResult("confirmTextTimeout requires confirmText — provide the text to wait for after the element is found.");
      }
      if (wfuConfirmGoneText !== undefined && gone) {
        return errorResult("Cannot combine confirmGoneText and gone — gone waits for element disappearance; there is no post-found phase to confirm another element disappearing.");
      }
      if (wfuConfirmGoneTextTimeout !== undefined && wfuConfirmGoneText === undefined) {
        return errorResult("confirmGoneTextTimeout requires confirmGoneText — provide the text to wait for disappearance after the element is found.");
      }
      if (wfuMinCount !== undefined) {
        if (gone) return errorResult("Cannot combine minCount and gone — minCount waits for N elements to APPEAR; gone waits for disappearance. Use one or the other.");
        if (near || nearText) return errorResult("Cannot combine minCount with near/nearText — minCount counts all matches; near/nearText picks by proximity.");
        if (wfuRegion) return errorResult("Cannot combine minCount with region — minCount counts all matches; region limits spatial scope. Use minCount with a broad search.");
        if (matchIndex !== undefined) return errorResult("Cannot combine minCount and index — minCount waits for N matches; index selects the Nth match once found. Use one or the other.");
        if (scrollUntilFound) return errorResult("Cannot combine minCount and scrollUntilFound — minCount counts all visible matches; scrollUntilFound progressively reveals elements.");
      }
      if (wfuMaxCount !== undefined) {
        if (near || nearText) return errorResult("Cannot combine maxCount with near/nearText — maxCount counts all matches; near/nearText picks by proximity.");
        if (wfuRegion) return errorResult("Cannot combine maxCount with region — maxCount counts all matches; region limits spatial scope.");
        if (scrollUntilFound) return errorResult("Cannot combine maxCount and scrollUntilFound — maxCount waits for element count to drop; scrollUntilFound progressively reveals elements.");
        if (wfuMinCount !== undefined) return errorResult("Cannot combine minCount and maxCount — they are contradictory: minCount waits for at least N, maxCount waits for fewer than N. Use one or the other.");
      }
      const processName = app || "";
      const deadline = Date.now() + timeoutMs;

      // verifyChange: capture before-hash
      const beforeHash = verifyChange ? await captureScreenHash() : "";

      // Validate regex early
      let re: RegExp | undefined;
      if (regexMatch) {
        try { re = new RegExp(text, "i"); } catch { return errorResult(`Invalid regex: ${text}`); }
      }

      // Build a fast AppleScript that checks for text match in AX tree
      const roleFilter = role || "";

      const appTarget = processName
        ? `set targetProc to ${JSON.stringify(processName)}`
        : `set targetProc to name of first process whose frontmost is true`;

      const roleCheck = roleFilter && axRoleMap[roleFilter]
        ? `set allowedRoles to {${axRoleMap[roleFilter].map(ar => `"${ar}"`).join(", ")}}
if allowedRoles does not contain r then
set skip to true
end if`
        : "";

      const winIdx = windowIndex ?? 1;
      const waitScope = group ? `${resolveGroupPath(group)} of w` : "w";

      const searchTexts = texts?.length ? texts : [text];
      const targetIdx = matchIndex ?? 0;

      // Build match condition for single or multiple search texts
      const matchOp = exact ? "is" : "contains";
      const matchCondition = searchTexts.length === 1
        ? `elText ${matchOp} searchStr`
        : searchTexts.map((_, i) => `elText ${matchOp} item ${i + 1} of searchTexts`).join(" or ");
      const searchInit = searchTexts.length === 1
        ? `set searchStr to ${JSON.stringify(searchTexts[0])}`
        : `set searchTexts to {${searchTexts.map(t => JSON.stringify(t)).join(", ")}}`;

      // Shared AppleScript block: extract position, value, and enabled state from `el`
      const axElPropsAS = `set posStr to ""
try
set p to position of el
set s to size of el
set posStr to dlm & (item 1 of p as string) & dlm & (item 2 of p as string) & dlm & (item 1 of s as string) & dlm & (item 2 of s as string)
end try
set elVal to ""
try
set elVal to value of el as string
end try
set elEn to "1"
try
if not (enabled of el) then set elEn to "0"
end try`;

      // Regex mode: bulk script returns ALL elements for TypeScript matching
      const bulkScript = regexMatch ? `tell application "System Events"
${appTarget}
tell process targetProc
set w to window ${winIdx}
set allEls to entire contents of ${waitScope}
set dlm to ASCII character 9
set lb to ASCII character 10
set res to ""
set cnt to 0
repeat with el in allEls
if cnt > 500 then exit repeat
try
set r to role of el as string
set skip to false
${roleCheck}
if not skip then
set elText to ""
${axTextExtractAS}
if elText is not "" and elText is not missing value then
${axElPropsAS}
set res to res & elText & dlm & r & posStr & dlm & elVal & dlm & elEn & lb
set cnt to cnt + 1
end if
end if
end try
end repeat
if cnt is 0 then return "EMPTY"
return res
end tell
end tell` : "";

      // Role-only mode: when text is empty, skip text check and match any element passing role filter.
      // Needed for AX elements with empty labels (e.g. AXProgressIndicator spinners).
      const isRoleOnly = !text && !texts?.length;
      const roleOnlyScript = isRoleOnly ? `tell application "System Events"
${appTarget}
tell process targetProc
set w to window ${winIdx}
set allEls to entire contents of ${waitScope}
set dlm to ASCII character 9
set matchIdx to 0
repeat with el in allEls
try
set r to role of el as string
set skip to false
${roleCheck}
if not skip then
if matchIdx is ${targetIdx} then
${(expectedValue && !valueRegexFlag) ? `set checkVal to ""
try
set checkVal to value of el as string
end try
${valueContainsFlag ? `ignoring case\nif checkVal contains ${JSON.stringify(expectedValue)} then` : `if checkVal is ${JSON.stringify(expectedValue)} then`}` : ""}
${axElPropsAS}
return "FOUND" & dlm & "" & dlm & r & posStr & dlm & elVal & dlm & elEn
${(expectedValue && !valueRegexFlag) ? `end if${valueContainsFlag ? "\nend ignoring" : ""}` : ""}
end if
set matchIdx to matchIdx + 1
end if
end try
end repeat
return "NOTFOUND"
end tell
end tell` : "";

      const script = (regexMatch || isRoleOnly) ? "" : `tell application "System Events"
${appTarget}
tell process targetProc
set w to window ${winIdx}
set allEls to entire contents of ${waitScope}
${searchInit}
set dlm to ASCII character 9
set matchIdx to 0
repeat with el in allEls
try
set r to role of el as string
set skip to false
${roleCheck}
if not skip then
set elText to ""
${axTextExtractAS}
if elText is not "" and elText is not missing value then
ignoring case
if ${matchCondition} then
if matchIdx is ${targetIdx} then
${(expectedValue && !valueRegexFlag) ? `set checkVal to ""
try
set checkVal to value of el as string
end try
${valueContainsFlag ? `ignoring case\nif checkVal contains ${JSON.stringify(expectedValue)} then` : `if checkVal is ${JSON.stringify(expectedValue)} then`}` : ""}
${axElPropsAS}
return "FOUND" & dlm & elText & dlm & r & posStr & dlm & elVal & dlm & elEn
${(expectedValue && !valueRegexFlag) ? `end if${valueContainsFlag ? "\nend ignoring" : ""}` : ""}
end if
set matchIdx to matchIdx + 1
end if
end ignoring
end if
end if
end try
end repeat
return "NOTFOUND"
end tell
end tell`;

      // Parse bulk output for regex mode — match elements in TypeScript
      // Bulk lines have NO "FOUND" prefix: text\trole[\tx\ty\tw\th]\tvalue\tenabled
      // With coords: 8 parts (value at 6), without: 4 parts (value at 2)
      function regexParseBulk(bulkOutput: string): string {
        const lines = bulkOutput.trimEnd().split("\n").filter(l => l);
        let matchIdx = 0;
        for (const line of lines) {
          const parts = line.split("\t");
          const elText = parts[0] || "";
          if (!re!.test(elText)) continue;
          // Check value filter (value is one before last field, enabled is last)
          if (expectedValue) {
            const valIdx = parts.length >= 7 ? 6 : 2;
            const valStr = parts[valIdx] || "";
            if (expectedValueRe ? !expectedValueRe.test(valStr) : valueContainsFlag ? !valStr.toLowerCase().includes(expectedValue.toLowerCase()) : valStr !== expectedValue) continue;
          }
          if (matchIdx === targetIdx) {
            return "FOUND\t" + line;
          }
          matchIdx++;
        }
        return "NOTFOUND";
      }


      // Pre-compute near coords (scale screenshot px → logical screen px)
      let nearX = near?.x ?? 0, nearY = near?.y ?? 0;
      const nearRadius = near?.radius ?? 300;
      if (near && screenshotCoords) {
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
      // region: scale bounding box from screenshot coords to screen coords if needed
      let regionX = wfuRegion?.x ?? 0, regionY = wfuRegion?.y ?? 0;
      let regionW = wfuRegion?.width ?? 0, regionH = wfuRegion?.height ?? 0;
      if (wfuRegion && screenshotCoords) {
        const wb = app ? await getWindowBounds(app) : null;
        if (wb) {
          const scale = wb.width / 1280;
          regionX = Math.round(wb.x + wfuRegion.x * scale);
          regionY = Math.round(wb.y + wfuRegion.y * scale);
          regionW = Math.round(wfuRegion.width * scale);
          regionH = Math.round(wfuRegion.height * scale);
        } else {
          const scale = getScreenshotScale(await getAllDisplayBounds());
          regionX = Math.round(wfuRegion.x * scale);
          regionY = Math.round(wfuRegion.y * scale);
          regionW = Math.round(wfuRegion.width * scale);
          regionH = Math.round(wfuRegion.height * scale);
        }
      }

      // nearText: resolve anchor element → get center coords → use as near
      if (nearText) {
        const anchorScript = buildAXFindScript({
          processLine: buildAXProcessLine(app),
          text: nearText,
          exact: nearTextExact,
          window: windowIndex,
          mode: "click",
        });
        const anchorResult = await axRetryLoop(anchorScript, "wait_for_ui nearText", { text: nearText, app, retryTimeout: 3000 });
        if ("error" in anchorResult) {
          return errorResult(`nearText element "${nearText}" not found — cannot resolve anchor coordinates for near-based wait.`);
        }
        const aLines = anchorResult.output.split("\n");
        const aCx = parseFloat(aLines[2]);
        const aCy = parseFloat(aLines[3]);
        if (isNaN(aCx) || isNaN(aCy)) {
          return errorResult(`nearText element "${nearText}" found but coordinates missing.`);
        }
        nearX = aCx;
        nearY = aCy;
      }
      const hasNear = !!(near || nearText);
      const nearScript = hasNear ? buildAXFindAllScript({
        processLine: buildAXProcessLine(app),
        text,
        roleFilter,
        group,
        window: windowIndex,
        exact,
        maxItems: 50,
      }) : "";
      const hasRegion = !!wfuRegion;
      const regionScript = hasRegion ? buildAXFindAllScript({
        processLine: buildAXProcessLine(app),
        text,
        roleFilter,
        group,
        window: windowIndex,
        exact,
        maxItems: 50,
      }) : "";

      // Pre-fetch window bounds for scrollUntilFound (done once before the loop)
      let scrollWinBounds: { x: number; y: number; width: number; height: number } | null = null;
      if (scrollUntilFound && app) {
        scrollWinBounds = await getWindowBounds(app);
      }

      // countScript: used for minCount/maxCount modes — collects ALL matching elements
      const hasCountMode = wfuMinCount !== undefined || wfuMaxCount !== undefined;
      const countScript = hasCountMode ? buildAXFindAllScript({
        processLine: buildAXProcessLine(app),
        text,
        roleFilter,
        group,
        window: windowIndex,
        exact,
        maxItems: 200,
      }) : "";

      const elementDesc = text || (role ? `(${role})` : "(any element)");
      while (true) {
        // minCount/maxCount mode: count ALL matching elements, wait until threshold met
        if (hasCountMode) {
          const cr = await execCommand("/usr/bin/osascript", ["-e", countScript], { timeout: 10000 });
          const countOut = cr.stdout.trimEnd();
          const matchCount = cr.exitCode === 0 && countOut !== "NOTFOUND"
            ? countOut.split("M\n").filter(t => t.trim()).length
            : 0;
          const minMet = wfuMinCount === undefined || matchCount >= wfuMinCount;
          const maxMet = wfuMaxCount === undefined || matchCount <= wfuMaxCount;
          if (minMet && maxMet) {
            const extra = await afterAction(undefined, screenshot);
            const result: Record<string, unknown> = { matchCount };
            if (wfuMinCount !== undefined) result.minCount = wfuMinCount;
            if (wfuMaxCount !== undefined) result.maxCount = wfuMaxCount;
            return textResult(JSON.stringify(result), ...extra);
          }
          if (Date.now() >= deadline) {
            const extra = screenshot ? await afterAction(undefined, true) : [];
            const cond = wfuMinCount !== undefined ? `at least ${wfuMinCount}` : `no more than ${wfuMaxCount}`;
            return errorResult(`Timed out after ${timeoutMs}ms waiting for ${cond} matches of "${elementDesc}" in ${app ?? "frontmost app"} (currently: ${matchCount})`, ...extra);
          }
          await new Promise(r => setTimeout(r, pollInterval ?? 500));
          continue;
        }
        // allRequired mode: wait until ALL texts in texts[] are found simultaneously
        if (allRequired && texts && texts.length > 0) {
          const checks = await Promise.all(texts.map(async (t) => {
            const s = buildAXFindScript({ processLine: buildAXProcessLine(app), text: t, exact, group, window: windowIndex, mode: "click" });
            const r = await execCommand("/usr/bin/osascript", ["-e", s], { timeout: 10000 });
            return r.exitCode === 0 && r.stdout.trimEnd().split("\n")[0] === "FOUND";
          }));
          if (checks.every(ok => ok)) {
            const extra = await afterAction(undefined, screenshot);
            return textResult(JSON.stringify({ allFound: true, foundTexts: texts }), ...extra);
          }
          if (Date.now() >= deadline) {
            const missingTexts = texts.filter((_, i) => !checks[i]);
            const extra = screenshot ? await afterAction(undefined, true) : [];
            return errorResult(`Timed out after ${timeoutMs}ms — still missing in ${app ?? "frontmost app"}: ${missingTexts.map(t => `"${t}"`).join(", ")}`, ...extra);
          }
          await new Promise(r => setTimeout(r, pollInterval ?? 500));
          continue;
        }
        const activeScript = regexMatch ? bulkScript : hasNear ? nearScript : hasRegion ? regionScript : isRoleOnly ? roleOnlyScript : script;
        const result = await execCommand("/usr/bin/osascript", ["-e", activeScript], { timeout: 10000 });
        let output = result.stdout.trimEnd();

        // For near mode: parse "M\n" format (from buildAXFindAllScript), find closest element within radius,
        // convert best match to FOUND\t tab-delimited format for the standard parsing path below.
        if (hasNear && result.exitCode === 0 && output !== "NOTFOUND") {
          // Split on "M\n" — first token (before first M) is empty, rest are per-element blocks
          const tokens = output.split("M\n").filter(t => t.trim());
          let bestLines: string[] | null = null;
          let bestDist = Infinity;
          for (const token of tokens) {
            const lines = token.split("\n");
            if (lines.length < 9) continue;
            const cx = parseInt(lines[1], 10);
            const cy = parseInt(lines[2], 10);
            if (isNaN(cx) || isNaN(cy)) continue;
            const dist = Math.sqrt((cx - nearX) ** 2 + (cy - nearY) ** 2);
            if (dist <= nearRadius && dist < bestDist) {
              bestDist = dist;
              bestLines = lines;
            }
          }
          if (bestLines) {
            const elText = bestLines[0] || "";
            const ex = bestLines[3] || "";
            const ey = bestLines[4] || "";
            const ew = bestLines[5] || "";
            const eh = bestLines[6] || "";
            const nearRole = bestLines[7] || "";
            const enabled = bestLines[8] || "1";
            output = `FOUND\t${elText}\t${nearRole}\t${ex}\t${ey}\t${ew}\t${eh}\t\t${enabled}`;
          } else {
            output = "NOTFOUND";
          }
        }

        // For region mode: parse "M\n" format (from buildAXFindAllScript), find first element inside bounding box,
        // convert best match to FOUND\t tab-delimited format for the standard parsing path below.
        if (hasRegion && result.exitCode === 0 && output !== "NOTFOUND") {
          const tokens = output.split("M\n").filter(t => t.trim());
          let firstInRegion: string[] | null = null;
          for (const token of tokens) {
            const lines = token.split("\n");
            if (lines.length < 9) continue;
            const cx = parseInt(lines[1], 10);
            const cy = parseInt(lines[2], 10);
            if (isNaN(cx) || isNaN(cy)) continue;
            if (cx >= regionX && cx <= regionX + regionW && cy >= regionY && cy <= regionY + regionH) {
              if (!firstInRegion) firstInRegion = lines;
            }
          }
          if (firstInRegion) {
            const elText = firstInRegion[0] || "";
            const ex = firstInRegion[3] || "";
            const ey = firstInRegion[4] || "";
            const ew = firstInRegion[5] || "";
            const eh = firstInRegion[6] || "";
            const regionRole = firstInRegion[7] || "";
            const enabled = firstInRegion[8] || "1";
            output = `FOUND\t${elText}\t${regionRole}\t${ex}\t${ey}\t${ew}\t${eh}\t\t${enabled}`;
          } else {
            output = "NOTFOUND";
          }
        }

        // For regex mode, parse bulk output and find matching element
        if (regexMatch && result.exitCode === 0 && output !== "EMPTY") {
          output = regexParseBulk(output);
        } else if (regexMatch && (result.exitCode !== 0 || output === "EMPTY")) {
          output = "NOTFOUND";
        }

        if (gone) {
          // Wait for element to disappear
          if (output === "NOTFOUND" || result.exitCode !== 0) {
            // thenClickText: click a different element after condition is met
            let thenClickedNote = "";
            if (thenClickText) {
              const thenScript = buildAXFindScript({
                processLine: buildAXProcessLine(app),
                text: thenClickText, exact: thenClickExact, mode: "click", group, window: windowIndex,
              });
              const thenResult = await axRetryLoop(thenScript, "wait_for_ui thenClickText", { text: thenClickText, app });
              if ("error" in thenResult) {
                thenClickedNote = ` (thenClickText "${thenClickText}" not found)`;
              } else {
                const tl = thenResult.output.split("\n");
                const tcx = parseFloat(tl[2]), tcy = parseFloat(tl[3]);
                if (!isNaN(tcx) && !isNaN(tcy)) {
                  await activateApp(app);
                  await execCommand("cliclick", [`c:${tcx},${tcy}`]);
                  thenClickedNote = ` (clicked "${thenClickText}" at ${tcx},${tcy})`;
                }
              }
            }
            // thenPress: press named key after condition met
            if (thenPress !== undefined) {
              await new Promise(r => setTimeout(r, 80));
              await execCommand("/usr/bin/osascript", ["-e", buildPressKeyAS(thenPress, app ? `process ${JSON.stringify(app)}` : undefined)], { timeout: 3000 });
            }
            // thenPressKeys: press sequence of named keys after condition met
            if (thenPressKeys !== undefined && thenPressKeys.length > 0) {
              await new Promise(r => setTimeout(r, 100));
              for (const key of thenPressKeys) {
                await execCommand("/usr/bin/osascript", ["-e", buildPressKeyAS(key, app ? `process ${JSON.stringify(app)}` : undefined)], { timeout: 3000 });
                await new Promise(r => setTimeout(r, 80));
              }
            }
            // verifyChange: capture after-hash and compare
            let goneScreenChanged: boolean | undefined;
            if (verifyChange && beforeHash) {
              await new Promise(r => setTimeout(r, 300));
              const afterHash = await captureScreenHash();
              goneScreenChanged = afterHash !== "" && afterHash !== beforeHash;
            }
            // Parallelize: notify + afterAction (both independent post-detection reads)
            const [, extra] = await Promise.all([
              notify ? execCommand("/usr/bin/osascript", ["-e",
                `display notification "Gone: ${elementDesc.replace(/"/g, '\\"')}" with title "wait_for_ui"`
              ], { timeout: 3000 }).catch(() => {}) : Promise.resolve(),
              afterAction(thenClickText || thenPress !== undefined || thenPressKeys?.length ? 200 : undefined, screenshot),
            ]);
            return textResult(`Element "${elementDesc}" is gone${app ? ` from ${app}` : ""}${thenClickedNote}${thenPress !== undefined ? ` (pressed ${thenPress})` : ""}${thenPressKeys?.length ? ` (pressed keys: ${thenPressKeys.join(",")})` : ""}${goneScreenChanged !== undefined ? ` screenChanged:${goneScreenChanged}` : ""}`, ...extra);
          }
        } else {
          // Wait for element to appear — parse tab-delimited: FOUND\ttext\trole[\tx\ty\tw\th]
          if (result.exitCode === 0 && output.startsWith("FOUND\t")) {
            const parts = output.split("\t");
            const foundText = parts[1] || "";
            const foundRole = parts[2] || "";
            // Check enabled state filter — last field is "0" or "1"
            const enabledIdx = parts.length >= 7 ? 8 : 4; // after coords or after role
            const isEnabled = parts[enabledIdx] !== "0";
            if (enabledFilter !== undefined && isEnabled !== enabledFilter) {
              // Element found but enabled state doesn't match — keep waiting
              if (Date.now() >= deadline) {
                const extra2 = screenshot ? await afterAction(undefined, true) : [];
                return errorResult(`Found "${text}" but it is ${isEnabled ? "enabled" : "disabled"} (wanted ${enabledFilter ? "enabled" : "disabled"}). Timed out after ${timeoutMs}ms.`, ...extra2);
              }
              await new Promise(r => setTimeout(r, pollInterval ?? 500));
              continue;
            }
            const info: Record<string, unknown> = { ...(isOptional ? { exists: true } : {}), found: foundText, role: foundRole };
            if (app) info.app = app;
            if (!isEnabled) info.enabled = false;
            // When multiple texts searched, report which search term matched
            if (searchTexts.length > 1) {
              const lf = foundText.toLowerCase();
              const matched = searchTexts.find(t => exact ? lf === t.toLowerCase() : lf.includes(t.toLowerCase()));
              if (matched) info.matchedSearch = matched;
            }
            if (parts.length >= 7) {
              const ex = parseInt(parts[3], 10);
              const ey = parseInt(parts[4], 10);
              const ew = parseInt(parts[5], 10);
              const eh = parseInt(parts[6], 10);
              info.x = ex;
              info.y = ey;
              info.width = ew;
              info.height = eh;
              const cx = ex + Math.floor(ew / 2), cy = ey + Math.floor(eh / 2);
              info.center = { x: cx, y: cy };
              // Warm ax_click cache — if ax_click is called for the same element immediately after, AX traversal is skipped
              if (!regexMatch && searchTexts.length === 1) {
                const ck = axClickCacheKey(app, foundText, exact, group, windowIndex, role, matchIndex);
                setAXCacheEntry(ck, { rawCx: cx, rawCy: cy, ex, ey, ew, eh, role: foundRole, enabled: isEnabled, elText: foundText, ts: Date.now() });
              }
            }
            // Value field (after coords)
            const valIdx = parts.length >= 7 ? 7 : 3;
            const rawVal = parts[valIdx] || "";
            // valueRegex: TypeScript-side check since AppleScript skipped inline value filter
            if (expectedValueRe && !expectedValueRe.test(rawVal)) {
              if (Date.now() >= deadline) {
                const extra2 = screenshot ? await afterAction(undefined, true) : [];
                return errorResult(`Found "${foundText}" but value "${rawVal}" does not match regex "${expectedValue}". Timed out after ${timeoutMs}ms.`, ...extra2);
              }
              await new Promise(r => setTimeout(r, pollInterval ?? 500));
              continue;
            }
            if (rawVal !== "") {
              if (["AXCheckBox", "AXRadioButton", "AXDisclosureTriangle", "AXTab"].includes(foundRole)) {
                info.checked = rawVal === "1";
              } else if (foundRole === "AXSlider") {
                const num = parseFloat(rawVal);
                info.value = isNaN(num) ? rawVal : num;
              } else if (foundRole !== "AXStaticText") {
                info.value = rawVal;
              }
            }
            // Click element center if requested — activate app first to ensure click hits correct window
            if ((clickAfter || typeAfter !== undefined) && info.center) {
              await activateApp(app);
              const c = info.center as { x: number; y: number };
              await execCommand("cliclick", [`c:${c.x},${c.y}`]);
              info.clicked = true;
            }
            // Type text into the element after clicking (typeAfter)
            if (typeAfter !== undefined) {
              await new Promise(r => setTimeout(r, 100)); // let focus settle
              const hasNonAscii = /[^\x00-\x7F]/.test(typeAfter);
              if (hasNonAscii) {
                // pbcopy + Cmd+V for Unicode
                const { pbcopyText } = await import("../../utils/pbcopy.js");
                await pbcopyText(typeAfter);
                await execCommand("/usr/bin/osascript", ["-e",
                  'tell application "System Events" to keystroke "v" using command down',
                ], { timeout: 5000 });
              } else {
                const typeLines = typeAfter.split("\n");
                const typeScript = ['tell application "System Events"'];
                for (let i = 0; i < typeLines.length; i++) {
                  if (typeLines[i].length > 0) {
                    const esc = typeLines[i].replace(/\\/g, "\\\\").replace(/"/g, '\\"');
                    typeScript.push(`  keystroke "${esc}"`);
                  }
                  if (i < typeLines.length - 1) typeScript.push("  key code 36");
                }
                typeScript.push("end tell");
                await execCommand("/usr/bin/osascript", ["-e", typeScript.join("\n")], { timeout: 10000 });
              }
              if (submitAfter) {
                await execCommand("/usr/bin/osascript", ["-e",
                  'tell application "System Events" to key code 36',
                ], { timeout: 3000 });
              }
              info.typed = typeAfter;
              if (submitAfter) info.submitted = true;
            }
            // thenClickText: click a different element after element is found
            if (thenClickText) {
              const thenScript = buildAXFindScript({
                processLine: buildAXProcessLine(app),
                text: thenClickText, exact: thenClickExact, mode: "click", group, window: windowIndex,
              });
              const thenResult = await axRetryLoop(thenScript, "wait_for_ui thenClickText", { text: thenClickText, app });
              if (!("error" in thenResult)) {
                const tl = thenResult.output.split("\n");
                const tcx = parseFloat(tl[2]), tcy = parseFloat(tl[3]);
                if (!isNaN(tcx) && !isNaN(tcy)) {
                  await activateApp(app);
                  await execCommand("cliclick", [`c:${tcx},${tcy}`]);
                  info.thenClicked = thenClickText;
                  info.thenClickedAt = { x: tcx, y: tcy };
                }
              } else {
                info.thenClickError = `"${thenClickText}" not found after wait condition met`;
              }
            }
            // thenPress: press named key after condition met
            if (thenPress !== undefined) {
              await new Promise(r => setTimeout(r, 80));
              await execCommand("/usr/bin/osascript", ["-e", buildPressKeyAS(thenPress, app ? `process ${JSON.stringify(app)}` : undefined)], { timeout: 3000 });
              info.thenPressed = thenPress;
            }
            // thenPressKeys: press sequence of named keys after condition met
            if (thenPressKeys !== undefined && thenPressKeys.length > 0) {
              await new Promise(r => setTimeout(r, 100));
              for (const key of thenPressKeys) {
                await execCommand("/usr/bin/osascript", ["-e", buildPressKeyAS(key, app ? `process ${JSON.stringify(app)}` : undefined)], { timeout: 3000 });
                await new Promise(r => setTimeout(r, 80));
              }
              info.thenPressedKeys = thenPressKeys;
            }
            // thenFocus: set AX focus on the found element via JXA (no mouse move)
            if (thenFocus && info.center) {
              const fc = info.center as { x: number; y: number };
              const focusScript =
                `ObjC.import('ApplicationServices');` +
                `var s=$.AXUIElementCreateSystemWide();var r=Ref();` +
                `$.AXUIElementCopyElementAtPosition(s,${fc.x},${fc.y},r);` +
                `var h=r[0];if(!h){'NOEL'}else{` +
                `var code=$.AXUIElementSetAttributeValue(h,ObjC.wrap('AXFocused'),ObjC.wrap(true));` +
                `code===0?'OK':'ERR:'+code}`;
              const focusR = await execCommand("/usr/bin/osascript", ["-l", "JavaScript", "-e", focusScript], { timeout: 3000 });
              info.focused = focusR.exitCode === 0 && focusR.stdout.trim() === "OK";
            }
            // thenReadAttr: read named AX attribute of found element via JXA hit-test
            if (thenReadAttr !== undefined && info.center) {
              const fc = info.center as { x: number; y: number };
              const traName = JSON.stringify(thenReadAttr);
              const traScript =
                `ObjC.import('ApplicationServices');` +
                `var s=$.AXUIElementCreateSystemWide();var r=Ref();` +
                `$.AXUIElementCopyElementAtPosition(s,${fc.x},${fc.y},r);` +
                `var h=r[0];if(!h){'NOEL'}else{` +
                `var vR=Ref();var c=$.AXUIElementCopyAttributeValue(h,${traName},vR);` +
                `if(c!==0){'ERR:'+c}else{var v=ObjC.unwrap(vR[0]);` +
                `v===null||v===undefined?'NULL':String(v)}}`;
              const traR = await execCommand("/usr/bin/osascript", ["-l", "JavaScript", "-e", traScript], { timeout: 3000 });
              const raw = traR.stdout.trim();
              const thenReadAttrValue = raw === "NULL" ? null : (raw.startsWith("ERR:") || raw === "NOEL") ? undefined : raw;
              if (thenReadAttrValue !== undefined) {
                info.thenReadAttr = thenReadAttr;
                info.thenReadAttrValue = thenReadAttrValue;
              }
            }
            // thenScroll: scroll N lines at element center after finding it
            if (thenScroll !== undefined && info.center) {
              await new Promise(r => setTimeout(r, 80));
              const scrollAmt = -thenScroll; // positive = down → negative CG delta
              const scrollScr = `ObjC.import('CoreGraphics');var ev=$.CGEventCreateScrollWheelEvent(null,1,2,${scrollAmt},0);$.CGEventPost($.kCGHIDEventTap,ev);`;
              await execCommand("/usr/bin/osascript", ["-l", "JavaScript", "-e", scrollScr], { timeout: 3000 });
              info.thenScrolled = thenScroll;
              await new Promise(r => setTimeout(r, 80));
            }
            // verifyChange: capture after-hash and compare
            if (verifyChange && beforeHash) {
              await new Promise(r => setTimeout(r, 300));
              const afterHash = await captureScreenHash();
              info.screenChanged = afterHash !== "" && afterHash !== beforeHash;
            }
            // thenGone: second poll phase — wait for element to disappear after it was found
            if (thenGone !== undefined) {
              const thenGoneDeadline = Date.now() + thenGone;
              const thenGoneScript = regexMatch ? bulkScript : isRoleOnly ? roleOnlyScript : script;
              let goneDetected = false;
              let thenGoneElapsed = 0;
              const thenGoneT0 = Date.now();
              while (Date.now() < thenGoneDeadline) {
                await new Promise(r => setTimeout(r, pollInterval ?? 500));
                const tgResult = await execCommand("/usr/bin/osascript", ["-e", thenGoneScript], { timeout: 10000 });
                const tgOutput = tgResult.stdout.trimEnd();
                const tgNotFound = tgResult.exitCode !== 0 || tgOutput === "NOTFOUND" || tgOutput === "EMPTY"
                  || (regexMatch && regexParseBulk(tgOutput) === "NOTFOUND");
                if (tgNotFound) { goneDetected = true; break; }
              }
              thenGoneElapsed = Date.now() - thenGoneT0;
              info.thenGone = { gone: goneDetected, goneAfterMs: thenGoneElapsed };
            }
            // confirmText: poll until a DIFFERENT element APPEARS in the AX tree
            if (wfuConfirmText !== undefined) {
              info.confirmText = await pollAXConfirmText(wfuConfirmText, { app, timeoutMs: wfuConfirmTextTimeout });
            }
            // confirmGoneText: poll until a DIFFERENT element DISAPPEARS from the AX tree
            if (wfuConfirmGoneText !== undefined) {
              info.confirmGoneText = await pollAXConfirmGoneText(wfuConfirmGoneText, { app, timeoutMs: wfuConfirmGoneTextTimeout });
            }
            // Parallelize: notify + afterAction (both independent post-find reads)
            // Use 300ms post-click delay when clickAfter/typeAfter/thenClickText+screenshot — let UI react before capture
            const [, extra] = await Promise.all([
              notify ? execCommand("/usr/bin/osascript", ["-e",
                `display notification "Found: ${foundText.replace(/"/g, '\\"')}" with title "wait_for_ui"`
              ], { timeout: 3000 }).catch(() => {}) : Promise.resolve(),
              afterAction((clickAfter || typeAfter !== undefined || thenClickText || thenPress !== undefined) && screenshot ? 300 : undefined, screenshot),
            ]);
            return textResult(JSON.stringify(info), ...extra);
          }
        }

        if (Date.now() >= deadline) {
          const action = gone ? "disappear" : "appear";
          // Parallelize: notify + afterAction + diagnostic (all independent reads)
          const [, timeoutExtra, diagSuffix] = await Promise.all([
            notify ? execCommand("/usr/bin/osascript", ["-e",
              `display notification "Timed out waiting for: ${elementDesc.replace(/"/g, '\\"')}" with title "wait_for_ui"`
            ], { timeout: 3000 }).catch(() => {}) : Promise.resolve(),
            screenshot ? afterAction(undefined, true) : Promise.resolve([]),
            !gone ? axScanDiagnostic({ app, windowIndex, group, searchText: text || undefined }) : Promise.resolve(null),
          ]);
          if (isOptional && !gone) {
            return textResult(JSON.stringify({ exists: false, timedOutMs: timeoutMs, element: elementDesc, ...(app ? { app } : {}), ...(role ? { role } : {}) }), ...timeoutExtra);
          }
          return errorResult(`Timed out after ${timeoutMs}ms waiting for "${elementDesc}" to ${action}${app ? ` in ${app}` : ""}${role ? ` (role: ${role})` : ""}${diagSuffix ?? ""}`, ...timeoutExtra);
        }

        await new Promise(r => setTimeout(r, pollInterval ?? 500));

        // scrollUntilFound: scroll the window once per poll cycle to reveal off-screen elements
        if (scrollUntilFound && scrollWinBounds) {
          const scrollCx = Math.round(scrollWinBounds.x + scrollWinBounds.width / 2);
          const scrollCy = Math.round(scrollWinBounds.y + scrollWinBounds.height / 2);
          const lineAmt = scrollStep ?? 5;
          const dir = scrollDirection ?? "down";
          const vertAmt = dir === "down" ? lineAmt : dir === "up" ? -lineAmt : 0;
          const horizAmt = dir === "right" ? lineAmt : dir === "left" ? -lineAmt : 0;
          await execCommand("cliclick", [`m:${scrollCx},${scrollCy}`]);
          const scrollScr = `ObjC.import('CoreGraphics');var ev=$.CGEventCreateScrollWheelEvent(null,1,2,${-vertAmt},${-horizAmt});$.CGEventPost($.kCGHIDEventTap,ev);`;
          await execCommand("/usr/bin/osascript", ["-l", "JavaScript", "-e", scrollScr], { timeout: 3000 });
        }
      }
    }
  );

  // navigate_system_pref: high-level tool to open a System Settings section by name
  server.registerTool(
    "navigate_system_pref",
    {
      title: "Navigate System Settings",
      description:
        "Open a specific section of macOS System Settings by name. " +
        "Launches System Settings if not open, uses the built-in search to find the section, and clicks it. " +
        "Much more reliable than navigating nested menus or using hardcoded AX element paths. " +
        "Examples: 'Wi-Fi', 'Display', 'Notifications', 'Battery', 'Privacy & Security', 'Software Update'. " +
        "Returns the section name that was clicked and a screenshot of the result.",
      inputSchema: z.object({
        section: z.string().describe("System Settings section to open (e.g. 'Wi-Fi', 'Display', 'Battery', 'Bluetooth', 'Privacy & Security'). Case-insensitive."),
        subsection: z.string().optional().describe("After navigating to section, click a sub-item in the content pane (e.g. 'Location Services' within 'Privacy & Security'). Uses OmniParser visual detection since content pane is not AX-accessible."),
        screenshot: z.boolean().optional().describe("If true (default), capture a screenshot after navigating. Set false to skip."),
        timeout: z.number().int().min(1000).max(30000).optional().default(8000)
          .describe("Max time in ms to wait for the section to open (default 8000ms)."),
        verify: z.string().optional()
          .describe("After navigating, poll AX tree until this text APPEARS to confirm the section loaded. E.g. verify:'Wi-Fi' confirms the Wi-Fi toggle appeared. Returns verify:{verified, verifiedAfterMs?}. Default timeout 4000ms."),
        verifyTimeout: z.number().int().min(100).max(30000).optional()
          .describe("Max ms to wait for verify text to appear (default 4000). Requires verify."),
      }),
    },
    async ({ section, subsection, screenshot: includeScreenshot = true, timeout: timeoutMs, verify, verifyTimeout }) => {
      if (verifyTimeout !== undefined && verify === undefined) {
        return errorResult("verifyTimeout requires verify — provide the text to wait for after navigation.");
      }
      // Step 1: activate System Settings (launch if needed)
      const openResult = await execCommand("/usr/bin/open", ["-a", "System Settings"], { timeout: 10000 });
      if (openResult.exitCode !== 0) return errorResult(`Failed to open System Settings: ${openResult.stderr}`);

      // Wait for System Settings to become frontmost (up to 5s)
      const launchDeadline = Date.now() + 5000;
      while (Date.now() < launchDeadline) {
        const fr = await execCommand("/usr/bin/osascript", ["-e",
          `tell application "System Events" to name of first application process whose frontmost is true`
        ], { timeout: 3000 });
        if (fr.stdout.trim().toLowerCase().includes("system settings") ||
            fr.stdout.trim().toLowerCase().includes("system preferences")) break;
        await new Promise(r => setTimeout(r, 300));
      }
      await activateApp("System Settings");
      await new Promise(r => setTimeout(r, 200));

      // Step 2: focus the search field via Cmd+F (universally supported in System Settings)
      const searchActivate = await execCommand("/usr/bin/osascript", ["-e",
        `tell application "System Events"\ntell process "System Settings"\nkeystroke "f" using command down\nend tell\nend tell`
      ], { timeout: 5000 });
      if (searchActivate.exitCode !== 0) {
        return errorResult(`navigate_system_pref: Could not activate System Settings search: ${searchActivate.stderr}`);
      }
      await new Promise(r => setTimeout(r, 300));

      // Step 3: clear and type the section name
      const typeScript = `tell application "System Events"
tell process "System Settings"
keystroke "a" using command down
keystroke ${JSON.stringify(section)}
end tell
end tell`;
      await execCommand("/usr/bin/osascript", ["-e", typeScript], { timeout: 5000 });
      await new Promise(r => setTimeout(r, 500));

      // Step 4: poll AX tree for a matching result to appear (up to timeout)
      const processLine = buildAXProcessLine("System Settings");
      const deadline = Date.now() + (timeoutMs ?? 8000);
      let clicked = false;
      let clickedText = "";
      while (Date.now() < deadline) {
        // Scan AX tree for matching section name
        // System Settings search results are deeply nested AXStaticText elements
        // Build two search variants: regular hyphens and non-breaking hyphens (U+2011, macOS uses these)
        const searchLower = section.toLowerCase();
        const searchRegular = searchLower.replace(/[\u2011\u2012\u2013\u2014]/g, "-");
        const searchNbHyphen = searchLower.replace(/[-]/g, "\u2011");
        const scanScript = `tell application "System Events"
${processLine}
set lb to ASCII character 10
-- Two search variants: regular hyphens and non-breaking hyphens (U+2011, common in macOS labels)
set searchStr to ${JSON.stringify(searchRegular)}
set searchStrNb to ${JSON.stringify(searchNbHyphen)}
-- Use entire contents to find nested static text (search results are nested in System Settings)
-- Prefer: 1) exact match 2) starts-with 3) shortest partial containing searchStr
-- NOTE: do NOT click el here — AppleScript click on AXStaticText sends AX press (ignored by SwiftUI).
-- Instead return coords so TypeScript can use cliclick for a real mouse event.
try
set allEls to entire contents of window 1
set bestEl to missing value
set bestName to ""
set bestLen to 9999
set bestKind to 3
repeat with el in allEls
try
set r to role of el as string
if r is "AXStaticText" or r is "AXButton" then
set tn to ""
try
if r is "AXStaticText" then
set tn to value of el
else
set tn to name of el
end if
end try
if tn is not missing value and tn is not "" then
set ltnLen to length of tn
ignoring case
if tn is equal to searchStr or tn is equal to searchStrNb then
-- Exact match: return coords for TypeScript to click via cliclick
set pos to position of el
set sz to size of el
return "FOUND" & lb & tn & lb & (item 1 of pos as string) & lb & (item 2 of pos as string) & lb & (item 1 of sz as string) & lb & (item 2 of sz as string)
end if
if tn contains searchStr or tn contains searchStrNb then
-- Partial match: track best (shortest = most specific top-level section)
set mk to 2
try
if tn starts with searchStr or tn starts with searchStrNb then set mk to 1
end try
if mk < bestKind or (mk = bestKind and ltnLen < bestLen) then
set bestEl to el
set bestName to tn
set bestLen to ltnLen
set bestKind to mk
end if
end if
end ignoring
end if
end if
end try
end repeat
-- Return best partial match coords
if bestEl is not missing value then
set pos to position of bestEl
set sz to size of bestEl
return "FOUND" & lb & bestName & lb & (item 1 of pos as string) & lb & (item 2 of pos as string) & lb & (item 1 of sz as string) & lb & (item 2 of sz as string)
end if
end try
return "NOTFOUND"
end tell
end tell`;
        const sr = await execCommand("/usr/bin/osascript", ["-e", scanScript], { timeout: 10000 });
        if (sr.exitCode === 0) {
          const slines = sr.stdout.trimEnd().split("\n");
          if (slines[0] === "FOUND" && slines.length >= 6) {
            // Use cliclick for real mouse event — SwiftUI ignores AX click on AXStaticText
            const ex = parseInt(slines[2], 10), ey = parseInt(slines[3], 10);
            const ew = parseInt(slines[4], 10), eh = parseInt(slines[5], 10);
            const cx = ex + Math.round(ew / 2), cy = ey + Math.round(eh / 2);
            await execCommand("cliclick", [`c:${cx},${cy}`]);
            await new Promise(r => setTimeout(r, 300));
            clicked = true;
            clickedText = slines[1] || section;
            break;
          }
        }
        await new Promise(r => setTimeout(r, 400));
      }

      if (!clicked) {
        // Fallback: press Enter to accept top result
        await execCommand("/usr/bin/osascript", ["-e",
          `tell application "System Events" to tell process "System Settings" to key code 36`
        ], { timeout: 3000 });
        clickedText = section + " (Enter fallback)";
      }

      // Clear search bar: Cmd+F refocuses search field, then Escape dismisses it
      await execCommand("/usr/bin/osascript", ["-e",
        `tell application "System Events"\ntell process "System Settings"\nkeystroke "f" using command down\ndelay 0.15\nkey code 53\nend tell\nend tell`
      ], { timeout: 3000 });
      await new Promise(r => setTimeout(r, 300));

      // Subsection navigation: try AX first (fast, ~500ms), fall back to OmniParser (~9s) for SwiftUI content
      let subClicked: string | undefined;
      if (subsection) {
        // AX-first: scan for subsection text in AX tree (works when content pane has AX labels)
        const subFindScript = buildAXFindScript({
          processLine: buildAXProcessLine("System Settings"),
          text: subsection,
          mode: "click",
        });
        const subAXResult = await axRetryLoop(subFindScript, "navigate_system_pref subsection", {
          text: subsection, app: "System Settings", retryTimeout: 2000,
        });
        if (!("error" in subAXResult)) {
          const subLines = subAXResult.output.split("\n");
          const scx = parseFloat(subLines[2]), scy = parseFloat(subLines[3]);
          if (!isNaN(scx) && !isNaN(scy)) {
            await execCommand("cliclick", [`c:${scx},${scy}`]);
            subClicked = subLines[1] || subsection;
            await new Promise(r => setTimeout(r, 400));
          }
        }

        // OmniParser fallback: use visual detection for SwiftUI content pane (no AX labels)
        if (!subClicked) {
          const tmpFile = join(tmpdir(), `macwright-nav-sub-${Date.now()}.jpg`);
          try {
            const bounds = await getWindowBounds("System Settings");
            if (bounds) {
              await execCommand("/usr/sbin/screencapture", [
                "-x", "-t", "jpg",
                "-R", `${bounds.x},${bounds.y},${bounds.width},${bounds.height}`,
                tmpFile,
              ], { timeout: 5000 });
              const imageBuffer = await readFile(tmpFile);
              const imageBase64 = imageBuffer.toString("base64");
              await ensureOmniParser();
              const parseResult = await omniParserRequest(imageBase64, 30000);
              const needle = subsection.toLowerCase();
              let bestEl: { center: number[]; label: string } | null = null;
              let bestScore = Infinity;
              for (const el of parseResult.elements) {
                const label = (el.label ?? "").toLowerCase();
                if (label.includes(needle)) {
                  const score = label === needle ? 0 : label.length - needle.length;
                  if (score < bestScore) { bestScore = score; bestEl = el; }
                }
              }
              if (bestEl) {
                const cx = Math.round(bounds.x + bestEl.center[0] * bounds.width);
                const cy = Math.round(bounds.y + bestEl.center[1] * bounds.height);
                await execCommand("cliclick", [`c:${cx},${cy}`]);
                subClicked = bestEl.label;
                await new Promise(r => setTimeout(r, 500));
              }
            }
          } catch { /* OmniParser may not be running */ }
          finally { await unlink(tmpFile).catch(() => {}); }
        }
      }

      // Optionally verify the section appeared in AX tree
      let verifyInfo: { verified: boolean; verifiedAfterMs?: number } | undefined;
      if (verify !== undefined) {
        const pollResult = await pollAXConfirmText(verify, {
          app: "System Settings",
          timeoutMs: verifyTimeout ?? 4000,
          pollInterval: 400,
        });
        verifyInfo = { verified: pollResult.confirmed, ...(pollResult.confirmedAfterMs !== undefined ? { verifiedAfterMs: pollResult.confirmedAfterMs } : {}) };
      }

      const extra = await afterAction(undefined, includeScreenshot);
      return textResult(JSON.stringify({
        opened: clickedText,
        ...(subClicked ? { subsection: subClicked } : {}),
        ...(subsection && !subClicked ? { subsectionWarning: `Could not find "${subsection}" — OmniParser may not be running or element not visible` } : {}),
        ...(verifyInfo !== undefined ? { verify: verifyInfo } : {}),
        app: "System Settings",
      }), ...extra);
    }
  );
}
