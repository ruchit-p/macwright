import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { execCommand, textResult, errorResult } from "../../utils/exec.js";
import { afterAction } from "../../utils/capture.js";

// Build AppleScript to perform an action on a window (by title or index).
// Returns window name on success, "NOT_FOUND" if title doesn't match.
function buildWindowActionScript(app: string, actionLine: string, title?: string, windowIndex?: number): string {
  if (title) {
    return `tell application "System Events"
tell process ${JSON.stringify(app)}
set allWins to every window
repeat with w in allWins
set wName to ""
try
set wName to name of w as string
end try
ignoring case
if wName contains ${JSON.stringify(title)} then
${actionLine}
return wName
end if
end ignoring
end repeat
return "NOT_FOUND"
end tell
end tell`;
  }
  const winIdx = windowIndex ?? 1;
  return `tell application "System Events"
tell process ${JSON.stringify(app)}
set w to window ${winIdx}
set wName to ""
try
set wName to name of w
end try
${actionLine}
return wName
end tell
end tell`;
}

// Build AppleScript to click a button in a save-changes sheet
function buildSaveDialogScript(app: string, btnName: string): string {
  return `tell application "System Events"\ntry\ntell process ${JSON.stringify(app)}\nset sheetBtns to buttons of sheet 1 of window 1\nrepeat with b in sheetBtns\nif name of b is ${JSON.stringify(btnName)} then\nclick b\nreturn "clicked"\nend if\nend repeat\nend tell\nend try\nreturn "none"\nend tell`;
}

export function registerWindowActionTools(server: McpServer) {
  server.registerTool(
    "close_window",
    {
      title: "Close Window",
      description:
        "Close a specific window of an application. By default closes the frontmost window. " +
        "Use 'window' param to close a specific window (1-based index). " +
        "Equivalent to clicking the red close button or pressing Cmd+W.",
      inputSchema: z.object({
        app: z.string().describe("Application name (e.g. 'Safari', 'Finder')"),
        window: z.number().int().min(1).optional()
          .describe("Window index (1-based). Defaults to 1 (frontmost). Use list_windows(app:'name') to see all windows."),
        title: z.string().optional()
          .describe("Close window matching this title (case-insensitive substring). Overrides 'window' param. Use list_windows to see available titles."),
        all: z.boolean().optional()
          .describe("If true, close ALL windows of the app. Ignores window/title params."),
        save: z.enum(["yes", "no"]).optional()
          .describe("Handle 'save changes?' sheet after close. 'no' clicks 'Don't Save', 'yes' clicks 'Save'. Without this, unsaved document sheets may leave window open."),
        wait: z.number().optional()
          .describe("Milliseconds to wait after closing."),
        screenshot: z.boolean().optional()
          .describe("If true, capture a screenshot after closing."),
      }),
    },
    async ({ app, window: windowIndex, title, all: closeAll, save, wait, screenshot }) => {
      // Close all windows
      if (closeAll) {
        const allScript = `tell application "System Events"
tell process ${JSON.stringify(app)}
set winCount to count of windows
repeat winCount times
try
click (first button of window 1 whose subrole is "AXCloseButton")
delay 0.1
end try
end repeat
return winCount as string
end tell
end tell`;
        const allResult = await execCommand("/usr/bin/osascript", ["-e", allScript], { timeout: 15000 });
        const extra = await afterAction(wait, screenshot);
        const closed = allResult.exitCode === 0 ? parseInt(allResult.stdout.trim(), 10) || 0 : 0;
        return textResult(JSON.stringify({ closedAll: true, count: closed, app }), ...extra);
      }
      const script = buildWindowActionScript(app,
        `click (first button of w whose subrole is "AXCloseButton")`, title, windowIndex);
      const result = await execCommand("/usr/bin/osascript", ["-e", script], { timeout: 5000 });
      if (result.exitCode !== 0) {
        return errorResult(`Failed to close window: ${result.stderr}`);
      }
      const closedTitle = result.stdout.trim();
      if (closedTitle === "NOT_FOUND") {
        return errorResult(`No window matching "${title}" found in ${app}`);
      }
      // Handle save-changes dialog if requested
      let saveNote = "";
      if (save) {
        const btnName = save === "yes" ? "Save" : "Don't Save";
        await new Promise(r => setTimeout(r, 300)); // let sheet appear
        const br = await execCommand("/usr/bin/osascript", ["-e", buildSaveDialogScript(app, btnName)], { timeout: 3000 });
        if (br.exitCode === 0 && br.stdout.trim() === "clicked") {
          saveNote = `, saveDialog: clicked ${btnName}`;
        }
      }
      const extra = await afterAction(wait, screenshot);
      return textResult(JSON.stringify({ closed: closedTitle || `window ${windowIndex ?? 1}`, app }) + saveNote, ...extra);
    }
  );

  server.registerTool(
    "minimize_window",
    {
      title: "Minimize Window",
      description:
        "Minimize a specific window of an application to the Dock, or restore (unminimize) it. " +
        "Use 'window' param to target a specific window (1-based index). Use 'restore: true' to unminimize.",
      inputSchema: z.object({
        app: z.string().describe("Application name (e.g. 'Safari', 'Finder')"),
        window: z.number().int().min(1).optional()
          .describe("Window index (1-based). Defaults to 1 (frontmost)."),
        title: z.string().optional()
          .describe("Window title substring (case-insensitive). Overrides 'window' param."),
        restore: z.boolean().optional()
          .describe("If true, unminimize (restore) the window instead of minimizing it."),
        wait: z.number().optional()
          .describe("Milliseconds to wait after minimizing/restoring."),
        screenshot: z.boolean().optional()
          .describe("If true, capture a screenshot after the action."),
      }),
    },
    async ({ app, window: windowIndex, title, restore, wait: waitMs, screenshot }) => {
      const actionLine = restore
        ? `set value of attribute "AXMinimized" of w to false`
        : `click (first button of w whose subrole is "AXMinimizeButton")`;
      const script = buildWindowActionScript(app, actionLine, title, windowIndex);
      const result = await execCommand("/usr/bin/osascript", ["-e", script], { timeout: 5000 });
      if (result.exitCode !== 0) {
        return errorResult(`Failed to ${restore ? "restore" : "minimize"} window: ${result.stderr}`);
      }
      const winTitle = result.stdout.trim();
      if (winTitle === "NOT_FOUND") {
        return errorResult(`No window matching "${title}" found in ${app}`);
      }
      const actionResult = restore ? "restored" : "minimized";
      const extra = await afterAction(waitMs, screenshot);
      return textResult(JSON.stringify({ [actionResult]: winTitle || `window ${windowIndex ?? 1}`, app }), ...extra);
    }
  );

  server.registerTool(
    "fullscreen_window",
    {
      title: "Toggle Fullscreen",
      description:
        "Toggle fullscreen mode for an application's window. " +
        "Uses the AXZoomButton (green traffic light button) which toggles fullscreen on macOS.",
      inputSchema: z.object({
        app: z.string().describe("Application name (e.g. 'Safari', 'Finder')"),
        window: z.number().int().min(1).optional()
          .describe("Window index (1-based). Defaults to 1 (frontmost)."),
        title: z.string().optional()
          .describe("Window title substring (case-insensitive). Overrides 'window' param."),
        wait: z.number().optional()
          .describe("Milliseconds to wait after toggling (fullscreen animation takes ~700ms)."),
        screenshot: z.boolean().optional()
          .describe("If true, capture a screenshot after toggling."),
      }),
    },
    async ({ app, window: windowIndex, title, wait: waitMs, screenshot }) => {
      const script = buildWindowActionScript(app,
        `click (first button of w whose subrole is "AXFullScreenButton")`, title, windowIndex);
      const result = await execCommand("/usr/bin/osascript", ["-e", script], { timeout: 5000 });
      if (result.exitCode !== 0) {
        return errorResult(`Failed to toggle fullscreen: ${result.stderr}`);
      }
      const fsTitle = result.stdout.trim();
      if (fsTitle === "NOT_FOUND") {
        return errorResult(`No window matching "${title}" found in ${app}`);
      }
      const extra = await afterAction(waitMs ?? 700, screenshot);
      return textResult(JSON.stringify({ fullscreenToggled: fsTitle || `window ${windowIndex ?? 1}`, app }), ...extra);
    }
  );

  server.registerTool(
    "quit_app",
    {
      title: "Quit Application",
      description:
        "Gracefully quit a running application. Sends the standard Quit command (equivalent to Cmd+Q). " +
        "Use 'force' to force-quit unresponsive apps.",
      inputSchema: z.object({
        app: z.string().describe("Application name to quit (e.g. 'Safari', 'Finder')"),
        force: z.boolean().optional()
          .describe("If true, force-quit the application (kills the process). Use for unresponsive apps."),
        save: z.enum(["yes", "no"]).optional()
          .describe("Handle 'save changes?' dialogs automatically. 'no' clicks 'Don't Save', 'yes' clicks 'Save'. Without this, unsaved document dialogs may block quit."),
        wait: z.number().optional()
          .describe("Milliseconds to wait after quitting."),
        screenshot: z.boolean().optional()
          .describe("If true, capture a screenshot after quitting."),
      }),
    },
    async ({ app, force, save, wait: waitMs, screenshot }) => {
      if (force) {
        const result = await execCommand("/usr/bin/osascript", ["-l", "JavaScript", "-e",
          `var app=Application(${JSON.stringify(app)});app.includeStandardAdditions=true;var se=Application('System Events');var procs=se.processes.whose({name:${JSON.stringify(app)}});if(procs.length>0){var pid=procs[0].unixId();ObjC.import('signal');$.kill(pid,9);'killed'}else{'not running'}`
        ], { timeout: 5000 });
        if (result.exitCode !== 0) {
          return errorResult(`Force quit failed: ${result.stderr}`);
        }
        const extra = await afterAction(waitMs, screenshot);
        return textResult(JSON.stringify({ quit: app, force: true, result: result.stdout.trim() }), ...extra);
      }
      const script = `tell application ${JSON.stringify(app)} to quit`;
      const result = await execCommand("/usr/bin/osascript", ["-e", script], { timeout: 5000 });
      if (result.exitCode !== 0) {
        return errorResult(`Quit failed: ${result.stderr}`);
      }
      // Handle save dialogs if requested
      if (save) {
        const btnName = save === "yes" ? "Save" : "Don't Save";
        // Poll for sheet/dialog and click the target button (up to 3s)
        const deadline = Date.now() + 3000;
        let dismissed = false;
        while (Date.now() < deadline) {
          await new Promise(r => setTimeout(r, 300));
          const btnScript = buildSaveDialogScript(app, btnName);
          const br = await execCommand("/usr/bin/osascript", ["-e", btnScript], { timeout: 3000 });
          if (br.exitCode === 0 && br.stdout.trim() === "clicked") {
            dismissed = true;
            break;
          }
          // Check if app already quit
          const check = await execCommand("/usr/bin/osascript", ["-l", "JavaScript", "-e",
            `Application('System Events').processes.whose({name:${JSON.stringify(app)}}).length`
          ], { timeout: 2000 });
          if (check.exitCode === 0 && check.stdout.trim() === "0") break;
        }
        const info: Record<string, unknown> = { quit: app };
        if (dismissed) info.saveDialog = `clicked ${btnName}`;
        const extra = await afterAction(waitMs, screenshot);
        return textResult(JSON.stringify(info), ...extra);
      }
      const extra = await afterAction(waitMs, screenshot);
      return textResult(JSON.stringify({ quit: app }), ...extra);
    }
  );
}
