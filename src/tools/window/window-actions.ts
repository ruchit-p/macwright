import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { execCommand, textResult, errorResult } from "../../utils/exec.js";
import { afterAction } from "../../utils/capture.js";

// Build AppleScript to perform an action on a window (by title or index).
// Returns window name on success, "NOT_FOUND" if title doesn't match.
function buildWindowActionScript(app: string, actionLine: string, title?: string, windowIndex?: number): string {
  const appJson = JSON.stringify(app);
  if (title) {
    return `tell application "System Events"
tell process ${appJson}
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
tell process ${appJson}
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

// Build combined AppleScript: click save-changes sheet button OR detect app-quit in one call.
// Returns "clicked" (button pressed), "quit" (app already exited), or "running" (no sheet yet).
function buildQuitPollScript(app: string, btnName: string): string {
  const appJson = JSON.stringify(app);
  const btnJson = JSON.stringify(btnName);
  return `tell application "System Events"\ntry\ntell process ${appJson}\nset sheetBtns to buttons of sheet 1 of window 1\nrepeat with b in sheetBtns\nif name of b is ${btnJson} then\nclick b\nreturn "clicked"\nend if\nend repeat\nend tell\nend try\nend tell\nif application ${appJson} is running then\nreturn "running"\nelse\nreturn "quit"\nend if`;
}

// Shared: execute window action script, handle NOT_FOUND and exit errors
async function runWindowAction(app: string, actionLine: string, label: string, title?: string, windowIndex?: number) {
  const script = buildWindowActionScript(app, actionLine, title, windowIndex);
  const result = await execCommand("/usr/bin/osascript", ["-e", script], { timeout: 5000 });
  if (result.exitCode !== 0) return errorResult(`Failed to ${label}: ${result.stderr}`);
  const winTitle = result.stdout.trim();
  if (winTitle === "NOT_FOUND") return errorResult(`No window matching "${title}" found in ${app}`);
  return { winTitle: winTitle || `window ${windowIndex ?? 1}` };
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
      if (closeAll && (title || windowIndex)) {
        return errorResult("Cannot combine 'all' with 'title' or 'window' — 'all' closes every window.");
      }
      if (closeAll && save) {
        return errorResult("Cannot combine 'all' with 'save' — 'all' closes every window without save-dialog handling. Close windows individually with save to handle unsaved documents.");
      }
      if (title && windowIndex) {
        return errorResult("Cannot combine title and window — they are mutually exclusive window selectors. Use title to close by title substring, or window to close by index (1-based). When both are provided, window would be silently ignored.");
      }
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
      if (save) {
        // Merge close + delay + save-click into single osascript (saves 1 spawn + JS setTimeout overhead)
        const appJson = JSON.stringify(app);
        const winIdx = windowIndex ?? 1;
        const btnJson = JSON.stringify(save === "yes" ? "Save" : "Don't Save");
        const saveScript = title
          ? `tell application "System Events"\ntell process ${appJson}\nset allWins to every window\nrepeat with w in allWins\nset wName to ""\ntry\nset wName to name of w as string\nend try\nignoring case\nif wName contains ${JSON.stringify(title)} then\nclick (first button of w whose subrole is "AXCloseButton")\ndelay 0.3\ntry\nset sheetBtns to buttons of sheet 1 of window 1\nrepeat with b in sheetBtns\nif name of b is ${btnJson} then\nclick b\nreturn "clicked:" & wName\nend if\nend repeat\nend try\nreturn "no-sheet:" & wName\nend if\nend ignoring\nend repeat\nreturn "NOT_FOUND"\nend tell\nend tell`
          : `tell application "System Events"\ntell process ${appJson}\nset w to window ${winIdx}\nset wName to ""\ntry\nset wName to name of w\nend try\nclick (first button of w whose subrole is "AXCloseButton")\ndelay 0.3\ntry\nset sheetBtns to buttons of sheet 1 of window 1\nrepeat with b in sheetBtns\nif name of b is ${btnJson} then\nclick b\nreturn "clicked:" & wName\nend if\nend repeat\nend try\nreturn "no-sheet:" & wName\nend tell\nend tell`;
        const sr = await execCommand("/usr/bin/osascript", ["-e", saveScript], { timeout: 5000 });
        if (sr.exitCode !== 0) return errorResult(`Failed to close window: ${sr.stderr}`);
        const closeOut = sr.stdout.trim();
        if (closeOut === "NOT_FOUND") return errorResult(`No window matching "${title}" found in ${app}`);
        const saveClicked = closeOut.startsWith("clicked:") ? (save === "yes" ? "Save" : "Don't Save") : undefined;
        const winTitle = closeOut.replace(/^(?:clicked:|no-sheet:)/, "") || `window ${winIdx}`;
        const extra = await afterAction(wait, screenshot);
        const info: Record<string, unknown> = { closed: winTitle, app };
        if (saveClicked) info.saveDialog = `clicked ${saveClicked}`;
        return textResult(JSON.stringify(info), ...extra);
      }
      const r = await runWindowAction(app, `click (first button of w whose subrole is "AXCloseButton")`, "close window", title, windowIndex);
      if (!("winTitle" in r)) return r;
      const extra = await afterAction(wait, screenshot);
      return textResult(JSON.stringify({ closed: r.winTitle, app }), ...extra);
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
      if (title && windowIndex) {
        return errorResult("Cannot combine title and window — they are mutually exclusive window selectors. Use title to target by title substring, or window to target by index (1-based). When both are provided, window would be silently ignored.");
      }
      const actionLine = restore
        ? `set value of attribute "AXMinimized" of w to false`
        : `click (first button of w whose subrole is "AXMinimizeButton")`;
      const r = await runWindowAction(app, actionLine, restore ? "restore" : "minimize", title, windowIndex);
      if (!("winTitle" in r)) return r;
      const extra = await afterAction(waitMs, screenshot);
      return textResult(JSON.stringify({ [restore ? "restored" : "minimized"]: r.winTitle, app }), ...extra);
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
      if (title && windowIndex) {
        return errorResult("Cannot combine title and window — they are mutually exclusive window selectors. Use title to target by title substring, or window to target by index (1-based). When both are provided, window would be silently ignored.");
      }
      const r = await runWindowAction(app, `click (first button of w whose subrole is "AXFullScreenButton")`, "toggle fullscreen", title, windowIndex);
      if (!("winTitle" in r)) return r;
      const extra = await afterAction(waitMs ?? 700, screenshot);
      return textResult(JSON.stringify({ fullscreenToggled: r.winTitle, app }), ...extra);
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
      if (force && save) {
        return errorResult("Cannot combine force and save — force-quit kills the process immediately, no save dialog is possible.");
      }
      if (force) {
        const appJson = JSON.stringify(app);
        const result = await execCommand("/usr/bin/osascript", ["-l", "JavaScript", "-e",
          `var app=Application(${appJson});app.includeStandardAdditions=true;var se=Application('System Events');var procs=se.processes.whose({name:${appJson}});if(procs.length>0){var pid=procs[0].unixId();ObjC.import('signal');$.kill(pid,9);'killed'}else{'not running'}`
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
        // Poll for sheet/dialog and click the target button (up to 3s).
        // Combined script: click sheet button OR detect app-quit — saves one osascript spawn per iteration.
        const pollScript = buildQuitPollScript(app, btnName);
        const deadline = Date.now() + 3000;
        let dismissed = false;
        while (Date.now() < deadline) {
          await new Promise(r => setTimeout(r, 300));
          const pr = await execCommand("/usr/bin/osascript", ["-e", pollScript], { timeout: 3000 });
          const out = pr.exitCode === 0 ? pr.stdout.trim() : "";
          if (out === "clicked") { dismissed = true; break; }
          if (out === "quit") break;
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
