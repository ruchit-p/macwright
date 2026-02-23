import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { execCommand, activateApp, textResult, errorResult } from "../../utils/exec.js";
import { afterAction } from "../../utils/capture.js";
import { buildAXProcessLine } from "./ax-helpers.js";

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
        await activateApp(app);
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
        await activateApp(app);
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
