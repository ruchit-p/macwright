import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { execCommand, activateApp, textResult, errorResult } from "../../utils/exec.js";
import { afterAction } from "../../utils/capture.js";
import { resolveGroupPath, buildAXProcessLine, axTextExtractAS, buildAXFindScript, axRetryLoop, resolveRegexToText } from "./ax-helpers.js";

export function registerNativeUITools(server: McpServer) {
  server.registerTool(
    "ax_click",
    {
      title: "Click UI Element by Label",
      description:
        "Find a native macOS UI element by its label text and click its center. " +
        "Searches the Accessibility tree for buttons, text fields, checkboxes, popups, radio buttons, links, and static text. " +
        "For empty text fields, also matches placeholder and description. " +
        "Uses case-insensitive substring matching (use 'exact' for exact match). " +
        "Use modifiers for Cmd-click, Shift-click, etc. Use offsetX/offsetY to click relative to center. " +
        "Use 'verify' to re-check element state after clicking (checkbox toggle verification). " +
        "Use 'group' to scope search to toolbar/sidebar/content (faster for complex apps).",
      inputSchema: z.object({
        app: z.string().optional()
          .describe("App name (e.g. 'Finder', 'System Settings'). If omitted, uses frontmost app."),
        text: z.string()
          .describe("Text to search for (case-insensitive substring match on element label/value/description)"),
        exact: z.boolean().optional()
          .describe("If true, match text exactly (case-insensitive) instead of substring. Avoids matching 'Save As' when searching for 'Save'."),
        regex: z.boolean().optional()
          .describe("If true, text is treated as a regex pattern (case-insensitive). Overrides 'exact'. Use for complex matching like 'Save.*As' or '\\\\d+ items'."),
        role: z.string().optional()
          .describe("Filter by role: 'button', 'checkbox', 'input', 'popup', 'slider', 'radio', 'text', 'image', 'menu'"),
        group: z.string().optional()
          .describe("Scope to UI group: 'toolbar', 'sidebar', 'content', or AX role like 'split group 1'. Use read_ui(group:'list') to discover groups."),
        window: z.number().int().min(1).optional()
          .describe("Window index (1-based). Defaults to 1 (frontmost). Use 2 for second window, etc. Match with read_ui(window:N) to target same window."),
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
        count: z.number().int().min(1).max(20).optional()
          .describe("Click this many times with 100ms delay between clicks. Useful for stepper/increment buttons. Default: 1."),
        hoverOnly: z.boolean().optional()
          .describe("If true, move mouse to element center without clicking. Useful for hover menus, tooltips. Combine with wait+screenshot to capture hover state."),
        holdDuration: z.number().int().min(100).max(5000).optional()
          .describe("Hold mouse button for this many ms before releasing. Triggers long-press/force-click menus. Uses mousedown-wait-mouseup pattern."),
        waitEnabled: z.number().optional()
          .describe("If element is found but disabled, retry every 500ms up to this timeout (ms). Useful for buttons that become enabled after form completion."),
        wait: z.number().optional()
          .describe("Milliseconds to wait after clicking."),
        screenshot: z.boolean().optional()
          .describe("If true, capture a screenshot after the action."),
      }),
    },
    async ({ app, text, exact, regex: regexMatch, role: roleFilter, group, window: windowIndex, index, modifiers, doubleClick, rightClick, tripleClick, offsetX, offsetY, scrollToVisible, verify, count: clickCount, hoverOnly, holdDuration, waitEnabled, timeout: retryTimeout, wait, screenshot }) => {
      const t0 = Date.now();
      // Regex mode: resolve pattern to exact text first
      let searchText = text;
      let useExact = exact;
      if (regexMatch) {
        const resolved = await resolveRegexToText({
          pattern: text, processLine: buildAXProcessLine(app),
          roleFilter, index, group, window: windowIndex, retryTimeout,
        });
        if ("error" in resolved) return errorResult(resolved.error);
        searchText = resolved.text;
        useExact = true; // use exact match to target the resolved element
      }
      const script = buildAXFindScript({
        processLine: buildAXProcessLine(app),
        text: searchText, roleFilter, index: regexMatch ? 0 : index, mode: "click", group, window: windowIndex, exact: useExact,
      });

      const r = await axRetryLoop(script, "ax_click", { text, roleFilter, app, retryTimeout });
      if ("error" in r) {
        if (screenshot) {
          const errExtra = await afterAction(undefined, true);
          r.error.content.push(...errExtra as typeof r.error.content);
        }
        return r.error;
      }

      const lines = r.output.split("\n");
      if (lines[0] === "SKIPPED") {
        const count = parseInt(lines[1], 10);
        const samples = lines.slice(2).join("\n");
        return errorResult(`index ${index} out of range — found ${count} matches for "${text}":\n${samples}`);
      }

      if (lines[0] !== "FOUND" || lines.length < 10) {
        return errorResult(`Unexpected response: ${r.output}`);
      }

      const elText = lines[1];
      let cx = parseInt(lines[2], 10) + (offsetX ?? 0);
      let cy = parseInt(lines[3], 10) + (offsetY ?? 0);
      let ex = parseInt(lines[4], 10);
      let ey = parseInt(lines[5], 10);
      let ew = parseInt(lines[6], 10);
      let eh = parseInt(lines[7], 10);
      const axRole = lines[8];
      let elEnabled = lines[9] !== "0";

      // Wait for element to become enabled if requested
      if (!elEnabled && waitEnabled) {
        const enableDeadline = Date.now() + waitEnabled;
        while (Date.now() < enableDeadline) {
          await new Promise(r => setTimeout(r, 500));
          const recheck = await execCommand("/usr/bin/osascript", ["-e", script], { timeout: 5000 });
          if (recheck.exitCode === 0) {
            const rl = recheck.stdout.trimEnd().split("\n");
            if (rl[0] === "FOUND" && rl.length >= 10 && rl[9] !== "0") {
              elEnabled = true;
              cx = parseInt(rl[2], 10) + (offsetX ?? 0);
              cy = parseInt(rl[3], 10) + (offsetY ?? 0);
              ex = parseInt(rl[4], 10); ey = parseInt(rl[5], 10);
              ew = parseInt(rl[6], 10); eh = parseInt(rl[7], 10);
              break;
            }
          }
        }
      }

      // Scroll to visible if requested, then re-read coordinates
      if (scrollToVisible) {
        const scrollScript = buildAXFindScript({
          processLine: buildAXProcessLine(app),
          text: searchText, roleFilter, index: regexMatch ? 0 : index, mode: "action",
          actionLine: "perform action \"AXScrollToVisible\" of targetEl",
          group, window: windowIndex, exact: useExact,
        });
        await execCommand("/usr/bin/osascript", ["-e", scrollScript], { timeout: 5000 });
        await new Promise(r => setTimeout(r, 200)); // let UI settle after scroll
        // Re-query coords after scroll
        const requery = await execCommand("/usr/bin/osascript", ["-e", script], { timeout: 5000 });
        if (requery.exitCode === 0) {
          const rl = requery.stdout.trimEnd().split("\n");
          if (rl[0] === "FOUND" && rl.length >= 10) {
            cx = parseInt(rl[2], 10) + (offsetX ?? 0);
            cy = parseInt(rl[3], 10) + (offsetY ?? 0);
            ex = parseInt(rl[4], 10);
            ey = parseInt(rl[5], 10);
            ew = parseInt(rl[6], 10);
            eh = parseInt(rl[7], 10);
          }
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
          center: { x: cx, y: cy },
          bounds: { x: ex, y: ey, width: ew, height: eh },
          ...(!elEnabled ? { enabled: false } : {}),
        }), ...extra);
      }

      // Build click command (holdDuration uses mousedown-wait-mouseup)
      const clickCmds = holdDuration
        ? [`dd:${cx},${cy}`, `w:${holdDuration}`, `du:${cx},${cy}`]
        : [tripleClick ? `tc:${cx},${cy}` : rightClick ? `rc:${cx},${cy}` : doubleClick ? `dc:${cx},${cy}` : `c:${cx},${cy}`];
      // Build cliclick args with modifier key down/up wrapping
      const clickArgs: string[] = [];
      if (modifiers?.length) {
        for (const mod of modifiers) clickArgs.push(`kd:${mod}`);
      }
      clickArgs.push(...clickCmds);
      if (modifiers?.length) {
        for (const mod of [...modifiers].reverse()) clickArgs.push(`ku:${mod}`);
      }
      const totalClicks = clickCount ?? 1;
      for (let ci = 0; ci < totalClicks; ci++) {
        if (ci > 0) await new Promise(r => setTimeout(r, 100));
        const clickResult = await execCommand("cliclick", clickArgs);
        if (clickResult.exitCode !== 0) {
          return errorResult(`Found "${elText}" at (${cx},${cy}) but click ${ci + 1}/${totalClicks} failed: ${clickResult.stderr}`);
        }
      }

      // Post-click verification: re-query AX element state
      let verifyInfo: Record<string, unknown> | undefined;
      if (verify) {
        await new Promise(r => setTimeout(r, 200)); // let UI settle
        try {
          const verifyScript = buildAXFindScript({
            processLine: buildAXProcessLine(app),
            text: searchText, roleFilter, index: regexMatch ? 0 : index, mode: "click", group, window: windowIndex, exact: useExact,
          });
          const vr = await execCommand("/usr/bin/osascript", ["-e", verifyScript], { timeout: 5000 });
          if (vr.exitCode === 0) {
            const vLines = vr.stdout.trimEnd().split("\n");
            if (vLines[0] === "FOUND") {
              verifyInfo = { elementFound: true, role: vLines[8] };
              // For checkboxes/radios/disclosures, also get the value
              if (["AXCheckBox", "AXRadioButton", "AXDisclosureTriangle"].includes(vLines[8])) {
                try {
                  const valScript = `tell application "System Events"\n${buildAXProcessLine(app)}\nset allEls to entire contents of window ${windowIndex ?? 1}\nset matchIdx to 0\nrepeat with el in allEls\ntry\nset r to role of el\nset elText to ""\n${axTextExtractAS}\nif elText is not "" and elText is not missing value then\nignoring case\nif elText ${exact ? "is" : "contains"} ${JSON.stringify(text)} then\nif matchIdx is ${index ?? 0} then return value of el as string\nset matchIdx to matchIdx + 1\nend if\nend ignoring\nend if\nend try\nend repeat\nend tell\nend tell`;
                  const valR = await execCommand("/usr/bin/osascript", ["-e", valScript], { timeout: 5000 });
                  if (valR.exitCode === 0) verifyInfo.checked = valR.stdout.trim() === "1";
                } catch { /* best-effort */ }
              }
            } else {
              verifyInfo = { elementFound: false, warning: "Element not found after click" };
            }
          }
        } catch { /* best-effort */ }
      }

      const elapsed = Date.now() - t0;
      const extra = await afterAction(wait, screenshot);
      return textResult(JSON.stringify({
        clicked: elText,
        role: axRole,
        center: { x: cx, y: cy },
        bounds: { x: ex, y: ey, width: ew, height: eh },
        ...(totalClicks > 1 ? { count: totalClicks } : {}),
        ...(modifiers?.length ? { modifiers } : {}),
        ...(!elEnabled ? { enabled: false, warning: "Element is DISABLED — click may have no effect" } : {}),
        ...(verifyInfo ? { verify: verifyInfo } : {}),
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
        "Actions: 'press' (click buttons), 'confirm' (confirm dialogs), 'showMenu' (open popup menus), " +
        "'increment'/'decrement' (sliders), 'setValue' (set text field value directly via AX API), " +
        "'scrollToVisible' (scroll parent container to make element visible — useful for off-screen items in long lists). " +
        "For setValue, provide the 'value' param. This is more reliable than type_text for native apps " +
        "because it sets the value directly without keystroke timing issues. " +
        "Use 'group' to scope search to a UI region (faster for complex apps).",
      inputSchema: z.object({
        app: z.string().optional()
          .describe("App name. If omitted, uses frontmost app."),
        text: z.string()
          .describe("Text to search for (case-insensitive substring match on element label/value/description)"),
        exact: z.boolean().optional()
          .describe("If true, match text exactly (case-insensitive) instead of substring."),
        regex: z.boolean().optional()
          .describe("If true, text is treated as a regex pattern (case-insensitive). Overrides 'exact'. Use for complex matching like 'Save.*As' or '\\\\d+ items'."),
        action: z.enum(["press", "confirm", "showMenu", "increment", "decrement", "setValue", "scrollToVisible", "pick", "focus", "getValue"])
          .describe("AX action to perform. 'scrollToVisible' scrolls the parent scroll area to make the element visible. 'pick' selects a specific option from a popup button — provide the option text in 'value'. 'focus' sets AX focus on the element. 'getValue' reads the element's current value without performing any action (useful for verification)."),
        value: z.string().optional()
          .describe("Value to set (for 'setValue' on text fields, or for 'pick' to select a popup option by its title)"),
        count: z.number().int().min(1).max(100).optional()
          .describe("Repeat increment/decrement this many times (default 1). Only for increment/decrement actions."),
        role: z.string().optional()
          .describe("Filter by role: 'button', 'checkbox', 'input', 'popup', 'slider', 'radio', 'text', 'image', 'menu'"),
        group: z.string().optional()
          .describe("Scope to UI group: 'toolbar', 'sidebar', 'content', or AX role like 'split group 1'. Use read_ui(group:'list') to discover groups."),
        window: z.number().int().min(1).optional()
          .describe("Window index (1-based). Defaults to 1 (frontmost). Use 2 for second window, etc."),
        index: z.number().optional()
          .describe("0-based index when multiple elements match (default: 0)"),
        timeout: z.number().optional()
          .describe("Auto-retry timeout in ms. If element not found, retries every 500ms until timeout."),
        wait: z.number().optional()
          .describe("Milliseconds to wait after action."),
        screenshot: z.boolean().optional()
          .describe("If true, capture a screenshot after the action."),
      }),
    },
    async ({ app, text, exact, regex: regexMatch, action, value, count, role: roleFilter, group, window: windowIndex, index, timeout: retryTimeout, wait, screenshot }) => {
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
        resolvedIndex = 0;
      }
      // Pick mode: open popup menu and select option by title
      if (action === "pick") {
        if (!value) {
          return errorResult("'pick' action requires 'value' param with the option title to select");
        }
        // Step 1: find popup and perform AXShowMenu
        const showMenuAction = `perform action "AXShowMenu" of targetEl`;
        const showScript = buildAXFindScript({
          processLine: buildAXProcessLine(app),
          text: searchText, roleFilter: roleFilter || "popup", index: resolvedIndex, mode: "action", actionLine: showMenuAction, group, window: windowIndex, exact: useExact,
        });
        const showR = await axRetryLoop(showScript, "ax_action", { text, roleFilter: roleFilter || "popup", app, retryTimeout });
        if ("error" in showR) return showR.error;
        if (!showR.output.startsWith("OK")) {
          return errorResult(`Failed to open popup menu: ${showR.output}`);
        }
        // Step 2: wait briefly for menu to appear, then click the target menu item
        await new Promise(r => setTimeout(r, 200));
        const pickScript = `tell application "System Events"
${buildAXProcessLine(app)}
set w to window ${windowIndex ?? 1}
set allEls to entire contents of ${group ? `${resolveGroupPath(group)} of w` : "w"}
set pickTarget to ${JSON.stringify(value)}
set lb to ASCII character 10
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
if elText ${exact ? "is" : "contains"} ${JSON.stringify(text)} then set matched to true
end ignoring
if matched then
try
set mi to menu item pickTarget of menu 1 of el
perform action "AXPress" of mi
set newVal to ""
try
set newVal to (value of el) as string
end try
return "PICKED" & lb & elText & lb & pickTarget & lb & newVal
end try
end if
end if
end try
end repeat
return "NOTFOUND"
end tell
end tell`;
        const pickR = await execCommand("/usr/bin/osascript", ["-e", pickScript], { timeout: 10000 });
        if (pickR.exitCode !== 0 || pickR.stdout.trimEnd() === "NOTFOUND") {
          return errorResult(`Could not pick "${value}" from popup "${text}": ${pickR.stderr || "menu item not found"}`);
        }
        const pLines = pickR.stdout.trimEnd().split("\n");
        const extra = await afterAction(wait, screenshot);
        return textResult(JSON.stringify({
          action: "pick",
          element: pLines[1] || text,
          picked: pLines[2] || value,
          ...(pLines[3] ? { newValue: pLines[3] } : {}),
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
      const actionLine = repeatCount > 1
        ? `repeat ${repeatCount} times\n${singleAction}\nend repeat`
        : singleAction;

      const script = buildAXFindScript({
        processLine: buildAXProcessLine(app),
        text: searchText, roleFilter, index: resolvedIndex, mode: "action", actionLine, group, window: windowIndex, exact: useExact,
      });

      const r = await axRetryLoop(script, "ax_action", { text: searchText, roleFilter, app, retryTimeout });
      if ("error" in r) {
        if (screenshot) {
          const errExtra = await afterAction(undefined, true);
          r.error.content.push(...errExtra as typeof r.error.content);
        }
        return r.error;
      }

      const lines = r.output.split("\n");
      if (lines[0] === "SKIPPED") {
        const count = parseInt(lines[1], 10);
        const samples = lines.slice(2).join("\n");
        return errorResult(`index ${index} out of range — found ${count} matches for "${text}":\n${samples}`);
      }
      if (lines[0] === "ACTION_ERROR") {
        const errMsg = lines[1] || "unknown error";
        const availableActions = lines[2] ? lines[2].replace(/, $/, "") : "";
        return errorResult(`Action "${action}" failed on "${text}": ${errMsg}${availableActions ? `\nAvailable actions: ${availableActions}` : ""}`);
      }
      if (lines[0] !== "OK" || lines.length < 4) {
        return errorResult(`Unexpected response: ${r.output}`);
      }

      const elText = lines[1];
      const axRole = lines[2];
      const elEnabled = lines[3] !== "0";
      const newVal = lines.length > 4 ? lines[4] : undefined;
      // Parse coordinates (lines 5-10: cx, cy, x, y, w, h)
      const hasCoordsLines = lines.length >= 11;
      const extra = await afterAction(wait, screenshot);
      // Build result value based on element type and action
      const resultValue: Record<string, unknown> = {};
      if (newVal !== undefined && newVal !== "") {
        if (["AXCheckBox", "AXRadioButton", "AXDisclosureTriangle"].includes(axRole)) {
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
        action,
        element: elText,
        role: axRole,
        ...(isSetValue ? { value } : {}),
        ...resultValue,
        ...(hasCoordsLines ? {
          center: { x: parseInt(lines[5], 10), y: parseInt(lines[6], 10) },
          bounds: { x: parseInt(lines[7], 10), y: parseInt(lines[8], 10), width: parseInt(lines[9], 10), height: parseInt(lines[10], 10) },
        } : {}),
        ...(!elEnabled ? { enabled: false, warning: "Element is DISABLED — action may have no effect" } : {}),
        ...(elapsed >= 500 ? { elapsed: `${(elapsed / 1000).toFixed(1)}s` } : {}),
      }), ...extra);
    }
  );

  server.registerTool(
    "dismiss_sheet",
    {
      title: "Dismiss Sheet/Dialog",
      description:
        "Detect and dismiss a sheet or dialog in a native macOS app (e.g. Safari's 'Save Password?' prompt). " +
        "Checks for open sheets on the app's window, lists available buttons, and clicks the specified one. " +
        "If no button name given, returns the sheet info so you can choose which button to click. " +
        "Common buttons: 'Not Now', 'Cancel', 'Don\\'t Save', 'Save', 'OK'.",
      inputSchema: z.object({
        app: z.string().optional()
          .describe("App name. If omitted, uses frontmost app."),
        window: z.number().int().min(1).optional()
          .describe("Window index (1-based). Defaults to 1 (frontmost). Use 2 for second window, etc."),
        button: z.string().optional()
          .describe("Button text to click (e.g. 'Not Now', 'Cancel'). If omitted, just reports what sheets/buttons are present."),
        escape: z.boolean().optional()
          .describe("If true, press Escape to dismiss the sheet/dialog instead of clicking a button. Many dialogs support Escape as Cancel. Faster than specifying a button name."),
        timeout: z.number().optional()
          .describe("Retry timeout in ms. If no sheet detected yet, retries every 500ms until timeout. Useful when sheets appear after a delay (e.g. Save Password prompt)."),
        wait: z.number().optional()
          .describe("Milliseconds to wait after dismissing."),
        screenshot: z.boolean().optional()
          .describe("If true, capture a screenshot after dismissing."),
      }),
    },
    async ({ app, window: windowIndex, button, escape: useEscape, timeout: retryTimeout, wait: waitMs, screenshot }) => {
      const winIdx = windowIndex ?? 1;
      // First detect sheets and their buttons
      const detectScript = `tell application "System Events"
${buildAXProcessLine(app)}
set w to window ${winIdx}
set lb to ASCII character 10
set sheetList to every sheet of w
if (count of sheetList) > 0 then
set output to ""
repeat with sh in sheetList
set bList to every button of sh
repeat with b in bList
set bt to ""
try
set bt to title of b
end try
if bt is not missing value and bt is not "" then
set output to output & bt & lb
end if
end repeat
set tList to every static text of sh
repeat with t in tList
set tv to ""
try
set tv to value of t
end try
if tv is not missing value and tv is not "" then
set output to output & "TEXT:" & tv & lb
end if
end repeat
end repeat
return "SHEET" & lb & output
end if
-- Check if window is a dialog (AXDialog subrole)
try
set subR to subrole of w as string
if subR is "AXDialog" then
set output to ""
set bList to every button of w
repeat with b in bList
set bt to ""
try
set bt to title of b
end try
if bt is not missing value and bt is not "" then
set output to output & bt & lb
end if
end repeat
set tList to every static text of w
repeat with t in tList
set tv to ""
try
set tv to value of t
end try
if tv is not missing value and tv is not "" then
set output to output & "TEXT:" & tv & lb
end if
end repeat
return "DIALOG" & lb & output
end if
end try
return "NO_SHEET"
end tell
end tell`;

      const deadline = retryTimeout ? Date.now() + retryTimeout : 0;
      let detectOutput = "";
      while (true) {
        const detectResult = await execCommand("/usr/bin/osascript", ["-e", detectScript], {
          timeout: 10000,
        });
        if (detectResult.exitCode !== 0) {
          if (deadline && Date.now() < deadline) { await new Promise(r => setTimeout(r, 500)); continue; }
          return errorResult(`dismiss_sheet detection failed: ${detectResult.stderr}`);
        }
        detectOutput = detectResult.stdout.trimEnd();
        if (detectOutput === "NO_SHEET") {
          if (deadline && Date.now() < deadline) { await new Promise(r => setTimeout(r, 500)); continue; }
          return textResult(JSON.stringify({ sheet: false, dialog: false, message: `No sheet/dialog found${retryTimeout ? ` (timed out after ${retryTimeout}ms)` : ""}` }));
        }
        break;
      }

      const output = detectOutput;
      const isDialog = output.startsWith("DIALOG");

      const dLines = output.split("\n");
      const buttons: string[] = [];
      const texts: string[] = [];
      for (let i = 1; i < dLines.length; i++) {
        if (dLines[i].startsWith("TEXT:")) {
          texts.push(dLines[i].slice(5));
        } else if (dLines[i].length > 0) {
          buttons.push(dLines[i]);
        }
      }

      // Escape key dismissal
      if (useEscape) {
        const _appWarn = await activateApp(app);
        await execCommand("/usr/bin/osascript", ["-e",
          `tell application "System Events" to key code 53`
        ], { timeout: 3000 });
        const extra = await afterAction(waitMs, screenshot);
        return textResult(JSON.stringify({ dismissed: true, method: "escape", sheetTexts: texts }), ...extra);
      }

      // If no button specified, just report
      if (!button) {
        return textResult(JSON.stringify({
          ...(isDialog ? { dialog: true } : { sheet: true }),
          buttons, texts,
          hint: "Provide 'button' param or 'escape' to dismiss",
        }));
      }

      // Click the specified button (search sheets first, then dialog buttons)
      const clickScript = `tell application "System Events"
${buildAXProcessLine(app)}
set w to window ${winIdx}
-- Check sheets first
set sheetList to every sheet of w
repeat with sh in sheetList
set bList to every button of sh
repeat with b in bList
set bt to ""
try
set bt to title of b
end try
ignoring case
if bt is ${JSON.stringify(button)} then
click b
return "CLICKED"
end if
end ignoring
end repeat
end repeat
-- Check dialog buttons (window itself is a dialog)
set bList to every button of w
repeat with b in bList
set bt to ""
try
set bt to title of b
end try
ignoring case
if bt is ${JSON.stringify(button)} then
click b
return "CLICKED"
end if
end ignoring
end repeat
return "BUTTON_NOT_FOUND"
end tell
end tell`;

      const clickResult = await execCommand("/usr/bin/osascript", ["-e", clickScript], {
        timeout: 10000,
      });
      if (clickResult.exitCode !== 0) {
        return errorResult(`dismiss_sheet click failed: ${clickResult.stderr}`);
      }

      const clickOutput = clickResult.stdout.trim();
      if (clickOutput === "BUTTON_NOT_FOUND") {
        return errorResult(JSON.stringify({ error: `Button "${button}" not found`, availableButtons: buttons }));
      }

      const extra = await afterAction(waitMs, screenshot);
      return textResult(JSON.stringify({ dismissed: true, button, sheetTexts: texts }), ...extra);
    }
  );

  server.registerTool(
    "get_selected_text",
    {
      title: "Get Selected Text",
      description:
        "Read the currently selected text in any native macOS app via Accessibility API (AXSelectedText). " +
        "Works in text fields, text areas, editors, and most native UI elements. " +
        "Use after double-click (word select), triple-click (line select), or drag select to verify what was selected. " +
        "Falls back to clipboard (Cmd+C) if AX doesn't expose selected text.",
      inputSchema: z.object({
        app: z.string().optional()
          .describe("App name to read from. If omitted, uses frontmost app."),
        selectAll: z.boolean().optional()
          .describe("If true, select all text first (Cmd+A) before reading. Gets entire field content regardless of current selection."),
        screenshot: z.boolean().optional()
          .describe("If true, capture a screenshot alongside the selected text."),
      }),
    },
    async ({ app, selectAll, screenshot }) => {
      // Select all text first if requested
      if (selectAll) {
        const _appWarn = await activateApp(app);
        await execCommand("/usr/bin/osascript", ["-e",
          `tell application "System Events" to keystroke "a" using command down`
        ], { timeout: 3000 });
        await new Promise(r => setTimeout(r, 100));
      }
      // Try AXSelectedText first (faster, non-destructive)
      const script = `tell application "System Events"
${buildAXProcessLine(app)}
set focEl to value of attribute "AXFocusedUIElement"
if focEl is missing value then return "NO_FOCUS"
try
set sel to value of attribute "AXSelectedText" of focEl
if sel is not missing value and (length of (sel as string)) > 0 then
return "AX:" & sel
end if
end try
return "EMPTY"
end tell
end tell`;
      const result = await execCommand("/usr/bin/osascript", ["-e", script], { timeout: 5000 });
      if (result.exitCode === 0) {
        const output = result.stdout.trimEnd();
        if (output.startsWith("AX:")) {
          const selected = output.slice(3);
          const extra = await afterAction(undefined, screenshot);
          return textResult(JSON.stringify({ selectedText: selected, source: "AX", length: selected.length }), ...extra);
        }
        if (output === "NO_FOCUS") {
          const extra = await afterAction(undefined, screenshot);
          return textResult(JSON.stringify({ selectedText: "", error: "No focused element found" }), ...extra);
        }
      }

      // Fallback: Cmd+C to clipboard (works for more apps but modifies clipboard)
      await execCommand("/usr/bin/osascript", ["-e",
        `tell application "System Events" to keystroke "c" using command down`
      ], { timeout: 3000 });
      await new Promise(r => setTimeout(r, 100)); // clipboard needs time
      const clipResult = await execCommand("/usr/bin/pbpaste", [], { timeout: 3000 });
      const clipboard = clipResult.stdout;
      const extra = await afterAction(undefined, screenshot);
      return textResult(JSON.stringify({ selectedText: clipboard, source: "clipboard", length: clipboard.length }), ...extra);
    }
  );
}
