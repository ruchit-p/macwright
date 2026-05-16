import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { execCommand, textResult, errorResult } from "../../utils/exec.js";
import { afterAction } from "../../utils/capture.js";
import { buildAXProcessLine, pollAXConfirmText, pollAXConfirmGoneText } from "./ax-helpers.js";
import { pbcopyText } from "../../utils/pbcopy.js";

// Parse dismiss_sheet output lines into buttons and texts arrays
function parseDismissOutput(lines: string[]): { buttons: string[]; texts: string[] } {
  const buttons: string[] = [];
  const texts: string[] = [];
  for (let i = 1; i < lines.length; i++) {
    if (lines[i].startsWith("TEXT:")) texts.push(lines[i].slice(5));
    else if (lines[i].length > 0) buttons.push(lines[i]);
  }
  return { buttons, texts };
}

export function registerDialogTools(server: McpServer) {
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
        confirmText: z.string().optional()
          .describe("After dismissing, poll the AX tree until this text APPEARS (or timeout). Returns confirmText:{confirmed,confirmedAfterMs?}. Useful to verify the dismissal had an effect (e.g. wait for 'Saved' after clicking Save)."),
        confirmTextTimeout: z.number().int().min(100).optional()
          .describe("Max ms to wait for confirmText to appear (default 3000). Requires confirmText."),
        confirmGoneText: z.string().optional()
          .describe("After dismissing, poll the AX tree until this text DISAPPEARS (or timeout). Returns confirmGoneText:{confirmGone,confirmGoneAfterMs?}. Useful to verify dialog content is gone."),
        confirmGoneTextTimeout: z.number().int().min(100).optional()
          .describe("Max ms to wait for confirmGoneText to disappear (default 3000). Requires confirmGoneText."),
        confirmApp: z.string().optional()
          .describe("App to poll AX tree in for confirmText/confirmGoneText. Defaults to the app param or frontmost app."),
      }),
    },
    async ({ app, window: windowIndex, button, escape: useEscape, timeout: retryTimeout, wait: waitMs, screenshot, confirmText: dsConfirmText, confirmTextTimeout: dsConfirmTextTimeout, confirmGoneText: dsConfirmGoneText, confirmGoneTextTimeout: dsConfirmGoneTextTimeout, confirmApp }) => {
      if (button && useEscape) {
        return errorResult("Cannot combine button and escape — use one dismissal method. 'button' clicks a specific button, 'escape' presses the Escape key.");
      }
      if (dsConfirmTextTimeout !== undefined && dsConfirmText === undefined) {
        return errorResult("confirmTextTimeout requires confirmText.");
      }
      if (dsConfirmGoneTextTimeout !== undefined && dsConfirmGoneText === undefined) {
        return errorResult("confirmGoneTextTimeout requires confirmGoneText.");
      }
      const winIdx = windowIndex ?? 1;
      const processLine = buildAXProcessLine(app);

      // Helper: shared AppleScript blocks for collecting buttons + texts from a button list and text list
      const collectBtnTextsAS = (btnListRef: string, txtListRef: string) => `set bList to ${btnListRef}
repeat with b in bList
set bt to ""
try
set bt to title of b
end try
if bt is not missing value and bt is not "" then
set output to output & bt & lb
end if
end repeat
set tList to ${txtListRef}
repeat with t in tList
set tv to ""
try
set tv to value of t
end try
if tv is not missing value and tv is not "" then
set output to output & "TEXT:" & tv & lb
end if
end repeat`;

      // When button is specified, use a single combined detect+click script
      if (button && !useEscape) {
        const combinedScript = `tell application "System Events"
${processLine}
set w to window ${winIdx}
set lb to ASCII character 10
set output to ""
set clicked to false
-- Check sheets first: try to click target button + collect info
set sheetList to every sheet of w
if (count of sheetList) > 0 then
repeat with sh in sheetList
set bList to every button of sh
repeat with b in bList
set bt to ""
try
set bt to title of b
end try
if bt is not missing value and bt is not "" then
ignoring case
if not clicked and bt is ${JSON.stringify(button)} then
click b
set clicked to true
end if
end ignoring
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
if clicked then return "CLICKED_SHEET" & lb & output
return "SHEET" & lb & output
end if
-- Check dialog (AXDialog subrole)
try
set subR to subrole of w as string
if subR is "AXDialog" then
set bList to every button of w
repeat with b in bList
set bt to ""
try
set bt to title of b
end try
if bt is not missing value and bt is not "" then
ignoring case
if not clicked and bt is ${JSON.stringify(button)} then
click b
set clicked to true
end if
end ignoring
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
if clicked then return "CLICKED_DIALOG" & lb & output
return "DIALOG" & lb & output
end if
end try
return "NO_SHEET"
end tell
end tell`;

        const deadline = retryTimeout ? Date.now() + retryTimeout : 0;
        while (true) {
          const result = await execCommand("/usr/bin/osascript", ["-e", combinedScript], { timeout: 10000 });
          if (result.exitCode !== 0) {
            if (deadline && Date.now() < deadline) { await new Promise(r => setTimeout(r, 500)); continue; }
            return errorResult(`dismiss_sheet failed: ${result.stderr}`);
          }
          const output = result.stdout.trimEnd();
          if (output === "NO_SHEET") {
            if (deadline && Date.now() < deadline) { await new Promise(r => setTimeout(r, 500)); continue; }
            return textResult(JSON.stringify({ sheet: false, dialog: false, message: `No sheet/dialog found${retryTimeout ? ` (timed out after ${retryTimeout}ms)` : ""}` }));
          }
          const dLines = output.split("\n");
          const { buttons, texts } = parseDismissOutput(dLines);
          if (dLines[0].startsWith("CLICKED")) {
            const extra = await afterAction(waitMs, screenshot);
            const dsConfirmInfo = dsConfirmText !== undefined
              ? await pollAXConfirmText(dsConfirmText, { app: confirmApp ?? app, timeoutMs: dsConfirmTextTimeout })
              : undefined;
            const dsConfirmGoneInfo = dsConfirmGoneText !== undefined
              ? await pollAXConfirmGoneText(dsConfirmGoneText, { app: confirmApp ?? app, timeoutMs: dsConfirmGoneTextTimeout })
              : undefined;
            return textResult(JSON.stringify({
              dismissed: true, button, sheetTexts: texts,
              ...(dsConfirmInfo ? { confirmText: dsConfirmInfo } : {}),
              ...(dsConfirmGoneInfo ? { confirmGoneText: dsConfirmGoneInfo } : {}),
            }), ...extra);
          }
          // Sheet/dialog found but button not found
          const extra = await afterAction(undefined, screenshot);
          return errorResult(JSON.stringify({ error: `Button "${button}" not found`, availableButtons: buttons }), ...extra);
        }
      }

      // Detect-only script (for escape or no-button modes)
      const detectScript = `tell application "System Events"
${processLine}
set w to window ${winIdx}
set lb to ASCII character 10
set output to ""
set sheetList to every sheet of w
if (count of sheetList) > 0 then
${collectBtnTextsAS("every button of (item 1 of sheetList)", "every static text of (item 1 of sheetList)")}
return "SHEET" & lb & output
end if
try
set subR to subrole of w as string
if subR is "AXDialog" then
${collectBtnTextsAS("every button of w", "every static text of w")}
return "DIALOG" & lb & output
end if
end try
return "NO_SHEET"
end tell
end tell`;

      const deadline = retryTimeout ? Date.now() + retryTimeout : 0;
      let detectOutput = "";
      while (true) {
        const detectResult = await execCommand("/usr/bin/osascript", ["-e", detectScript], { timeout: 10000 });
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

      const dLines = detectOutput.split("\n");
      const isDialog = detectOutput.startsWith("DIALOG");
      const { buttons, texts } = parseDismissOutput(dLines);

      // Escape key dismissal (activate + key code 53 in one script)
      if (useEscape) {
        const escScript = app
          ? `tell application "System Events"\nset frontmost of process ${JSON.stringify(app)} to true\nkey code 53\nend tell`
          : `tell application "System Events" to key code 53`;
        await execCommand("/usr/bin/osascript", ["-e", escScript], { timeout: 3000 });
        const extra = await afterAction(waitMs, screenshot);
        const escConfirmInfo = dsConfirmText !== undefined
          ? await pollAXConfirmText(dsConfirmText, { app: confirmApp ?? app, timeoutMs: dsConfirmTextTimeout })
          : undefined;
        const escConfirmGoneInfo = dsConfirmGoneText !== undefined
          ? await pollAXConfirmGoneText(dsConfirmGoneText, { app: confirmApp ?? app, timeoutMs: dsConfirmGoneTextTimeout })
          : undefined;
        return textResult(JSON.stringify({
          dismissed: true, method: "escape", sheetTexts: texts,
          ...(escConfirmInfo ? { confirmText: escConfirmInfo } : {}),
          ...(escConfirmGoneInfo ? { confirmGoneText: escConfirmGoneInfo } : {}),
        }), ...extra);
      }

      // No button specified — just report (screenshot/wait still honored)
      const extra = await afterAction(waitMs, screenshot);
      return textResult(JSON.stringify({
        ...(isDialog ? { dialog: true } : { sheet: true }),
        buttons, texts,
        hint: "Provide 'button' param or 'escape' to dismiss",
      }), ...extra);
    }
  );

  server.registerTool(
    "navigate_file_dialog",
    {
      title: "Navigate File Dialog",
      description:
        "Navigate a macOS file open/save dialog to a specific path. " +
        "Uses Cmd+Shift+G ('Go to the folder...') to jump to the target directory, " +
        "then types the path and presses Return. Works in any standard file picker dialog (NSOpenPanel, NSSavePanel). " +
        "For Save dialogs: if path ends with a filename, the directory portion navigates via Cmd+Shift+G and the filename portion is typed into the Save field. " +
        "For Open dialogs: use path as the directory to navigate to. " +
        "Use 'app' to target a specific app's dialog. " +
        "Typical workflow: trigger File > Open / File > Save As in an app, wait for dialog, then call navigate_file_dialog.",
      inputSchema: z.object({
        path: z.string()
          .describe("Path to navigate to. Can be a directory (e.g. '/Users/me/Documents') or a full file path for Save dialogs. ~ expansion supported."),
        app: z.string().optional()
          .describe("App name whose file dialog to target. If omitted, uses frontmost app."),
        filename: z.string().optional()
          .describe("Filename to type into the Save As field after navigating to the directory. Use when you want to separate the directory navigation from the filename entry."),
        confirm: z.boolean().optional()
          .describe("If true (default), press Return/Enter to confirm the 'Go to folder' panel after typing the path. Set false to leave the text field open for editing."),
        submit: z.boolean().optional()
          .describe("If true, press Return after navigating to the directory (and optionally setting the filename) to confirm the main file dialog (clicks Save/Open). Use for Save As workflows: navigate_file_dialog({path:'/dir', filename:'foo.txt', submit:true}) completes the save in one call."),
        wait: z.number().optional()
          .describe("Milliseconds to wait after navigating. Useful for slow file systems."),
        screenshot: z.boolean().optional()
          .describe("If true, capture a screenshot after navigating to verify the result."),
        confirmText: z.string().optional()
          .describe("After navigating, poll the AX tree until this text APPEARS (or timeout). Returns confirmText:{confirmed,confirmedAfterMs?}. Useful to verify the dialog navigated to the right location (e.g. wait for the directory name to appear in the dialog)."),
        confirmTextTimeout: z.number().int().min(100).optional()
          .describe("Max ms to wait for confirmText to appear (default 3000). Requires confirmText."),
        confirmGoneText: z.string().optional()
          .describe("After navigating, poll the AX tree until this text DISAPPEARS (or timeout). Returns confirmGoneText:{confirmGone,confirmGoneAfterMs?}."),
        confirmGoneTextTimeout: z.number().int().min(100).optional()
          .describe("Max ms to wait for confirmGoneText to disappear (default 3000). Requires confirmGoneText."),
        confirmApp: z.string().optional()
          .describe("App to poll AX tree in for confirmText/confirmGoneText. Defaults to the 'app' param or frontmost app."),
      }),
    },
    async ({ path: filePath, app, filename, confirm: doConfirm = true, submit: doSubmit, wait: waitMs, screenshot, confirmText: nfdConfirmText, confirmTextTimeout: nfdConfirmTextTimeout, confirmGoneText: nfdConfirmGoneText, confirmGoneTextTimeout: nfdConfirmGoneTextTimeout, confirmApp: nfdConfirmApp }) => {
      if (nfdConfirmTextTimeout !== undefined && nfdConfirmText === undefined) {
        return errorResult("confirmTextTimeout requires confirmText.");
      }
      if (nfdConfirmGoneTextTimeout !== undefined && nfdConfirmGoneText === undefined) {
        return errorResult("confirmGoneTextTimeout requires confirmGoneText.");
      }
      // Expand ~ in path
      const expandedPath = filePath.startsWith("~")
        ? filePath.replace("~", process.env.HOME ?? "/Users/" + process.env.USER)
        : filePath;

      // Activate target app if specified
      if (app) {
        const activateScript = `tell application "System Events"\nset frontmost of process ${JSON.stringify(app)} to true\nend tell`;
        await execCommand("/usr/bin/osascript", ["-e", activateScript], { timeout: 3000 });
        await new Promise(r => setTimeout(r, 200));
      }

      // Press Cmd+Shift+G to open "Go to the folder..." panel
      const gotoScript = `tell application "System Events"
keystroke "g" using {command down, shift down}
end tell`;
      const gotoResult = await execCommand("/usr/bin/osascript", ["-e", gotoScript], { timeout: 5000 });
      if (gotoResult.exitCode !== 0) {
        return errorResult(`navigate_file_dialog: Failed to invoke Cmd+Shift+G: ${gotoResult.stderr}`);
      }
      await new Promise(r => setTimeout(r, 400));

      // Type the path via clipboard (handles spaces, Unicode, special chars)
      const pbcopyResult = await pbcopyText(expandedPath);
      if (pbcopyResult.exitCode !== 0) {
        return errorResult(`navigate_file_dialog: Failed to set clipboard: ${pbcopyResult.stderr}`);
      }
      const pasteScript = `tell application "System Events"
keystroke "a" using command down
keystroke "v" using command down
${doConfirm ? "delay 0.2\nkey code 36" : ""}
end tell`;
      const pasteResult = await execCommand("/usr/bin/osascript", ["-e", pasteScript], { timeout: 5000 });
      if (pasteResult.exitCode !== 0) {
        return errorResult(`navigate_file_dialog: Failed to type path: ${pasteResult.stderr}`);
      }
      await new Promise(r => setTimeout(r, 300));

      // Optionally type filename into Save field
      let filenameTyped = false;
      if (filename) {
        const fnCopyResult = await pbcopyText(filename);
        if (fnCopyResult.exitCode === 0) {
          const fnScript = `tell application "System Events"
keystroke "a" using command down
keystroke "v" using command down
end tell`;
          await execCommand("/usr/bin/osascript", ["-e", fnScript], { timeout: 5000 });
          filenameTyped = true;
          await new Promise(r => setTimeout(r, 200));
        }
      }

      // Optionally press Return to confirm the main file dialog (Save/Open button)
      if (doSubmit) {
        await execCommand("/usr/bin/osascript", ["-e",
          `tell application "System Events" to key code 36`
        ], { timeout: 3000 });
        await new Promise(r => setTimeout(r, 300));
      }

      const extra = await afterAction(waitMs, screenshot);
      const nfdConfirmInfo = nfdConfirmText !== undefined
        ? await pollAXConfirmText(nfdConfirmText, { app: nfdConfirmApp ?? app, timeoutMs: nfdConfirmTextTimeout })
        : undefined;
      const nfdConfirmGoneInfo = nfdConfirmGoneText !== undefined
        ? await pollAXConfirmGoneText(nfdConfirmGoneText, { app: nfdConfirmApp ?? app, timeoutMs: nfdConfirmGoneTextTimeout })
        : undefined;
      return textResult(JSON.stringify({
        navigated: true,
        path: expandedPath,
        ...(filename && filenameTyped ? { filename } : {}),
        confirmed: doConfirm,
        ...(doSubmit ? { submitted: true } : {}),
        ...(nfdConfirmInfo ? { confirmText: nfdConfirmInfo } : {}),
        ...(nfdConfirmGoneInfo ? { confirmGoneText: nfdConfirmGoneInfo } : {}),
      }), ...extra);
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
      // Try AXSelectedText (optionally with Cmd+A select-all first, combined in one script)
      const selectAllLines = selectAll ? (app
        ? `set frontmost of process ${JSON.stringify(app)} to true\nkeystroke "a" using command down\ndelay 0.1`
        : `keystroke "a" using command down\ndelay 0.1`
      ) : "";
      const script = `tell application "System Events"
${buildAXProcessLine(app)}
${selectAllLines}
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
      // Parallelize: clipboard read (after 100ms settle) + screenshot (both read-only)
      const clipPromise = new Promise<string>(r => setTimeout(r, 100)).then(() =>
        execCommand("/usr/bin/pbpaste", [], { timeout: 3000 }).then(cr => cr.stdout)
      );
      const [clipboard, extra] = await Promise.all([clipPromise, afterAction(undefined, screenshot)]);
      return textResult(JSON.stringify({ selectedText: clipboard, source: "clipboard", length: clipboard.length }), ...extra);
    }
  );
}
