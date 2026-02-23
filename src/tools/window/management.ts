import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { execCommand } from "../../utils/exec.js";
import { afterAction } from "../../utils/capture.js";
import { getWindowInfo } from "./ax-helpers.js";

export function registerWindowManagementTools(server: McpServer) {
  server.registerTool(
    "open_app",
    {
      title: "Open Application",
      description:
        "Launch or activate a macOS application by name. If already running, it will be brought to the foreground. " +
        "Use 'path' to open a specific file with the app (e.g. open_app('TextEdit', path:'~/notes.txt')).",
      inputSchema: z.object({
        name: z
          .string()
          .describe(
            "Application name (e.g. 'Safari', 'Terminal', 'Visual Studio Code')"
          ),
        path: z.string().optional()
          .describe("File or folder path to open with the app (e.g. '~/Documents/file.txt'). Shell ~ expansion is supported."),
        url: z.string().optional()
          .describe("URL to open with the app (e.g. 'https://example.com'). Opens the URL in the specified browser or app."),
        background: z.boolean().optional()
          .describe("If true, open without bringing to foreground (keeps current app focused). Uses 'open -g'."),
        newInstance: z.boolean().optional()
          .describe("If true, open a new instance even if already running. Uses 'open -n'. Useful for opening multiple windows."),
        args: z.array(z.string()).optional()
          .describe("Command-line arguments to pass to the app (via 'open --args ...'). Example: ['--incognito'] for Chrome."),
        display: z.number().int().min(1).optional()
          .describe("Move the app's window to this display after launching (1=main, 2=secondary). Uses the display's visible area center. Use get_screen_size to see available displays."),
        waitForWindow: z.number().optional()
          .describe("Timeout in ms to wait for a window to appear after launch. Polls every 300ms. Useful for apps like System Settings that take time to show their window. More reliable than fixed 'wait'."),
        wait: z
          .number()
          .optional()
          .describe("Milliseconds to wait after opening. Useful for letting the app finish launching."),
        screenshot: z
          .boolean()
          .optional()
          .describe("If true, capture a screenshot after opening and include it in the response."),
      }),
    },
    async ({ name, path, url, background, newInstance, args: appArgs, display, waitForWindow, wait, screenshot }) => {
      const args = ["-a", name];
      if (background) args.push("-g");
      if (newInstance) args.push("-n");
      if (url) args.push(url);
      else if (path) args.push(path);
      if (appArgs?.length) { args.push("--args", ...appArgs); }
      const result = await execCommand("/usr/bin/open", args);
      if (result.exitCode !== 0) {
        return {
          content: [
            { type: "text", text: `Failed to open ${name}: ${result.stderr}` },
          ],
          isError: true,
        };
      }
      // Poll for window to appear if waitForWindow specified
      if (waitForWindow) {
        const deadline = Date.now() + waitForWindow;
        while (Date.now() < deadline) {
          const info = await getWindowInfo(name);
          if (info.title) break;
          await new Promise(r => setTimeout(r, 300));
        }
      }
      // Move window to target display if specified
      if (display) {
        try {
          const dispIdx = display - 1;
          const screenScript = `ObjC.import('AppKit');var screens=$.NSScreen.screens;` +
            `var s=screens.count>${dispIdx}?screens.objectAtIndex(${dispIdx}):$.NSScreen.mainScreen;` +
            `var v=s.visibleFrame;var f=s.frame;var mh=screens.objectAtIndex(0).frame.size.height;` +
            `JSON.stringify({x:v.origin.x,y:mh-v.origin.y-v.size.height,w:v.size.width,h:v.size.height,th:f.size.height})`;
          const sr = await execCommand("/usr/bin/osascript", ["-l", "JavaScript", "-e", screenScript], { timeout: 3000 });
          if (sr.exitCode === 0) {
            const si = JSON.parse(sr.stdout.trim());
            // Get current window size
            const getBounds = `tell application ${JSON.stringify(name)} to get bounds of window 1`;
            const br = await execCommand("/usr/bin/osascript", ["-e", getBounds], { timeout: 3000 });
            if (br.exitCode === 0) {
              const [bx, by, bx2, by2] = br.stdout.trim().split(", ").map(Number);
              const ww = bx2 - bx, wh = by2 - by;
              const menuBarH = Math.round(si.th - si.h - si.y);
              const nx = Math.round(si.x + (si.w - ww) / 2);
              const ny = Math.round(menuBarH + (si.h - wh) / 2);
              await execCommand("/usr/bin/osascript", ["-e",
                `tell application ${JSON.stringify(name)} to set bounds of window 1 to {${nx}, ${ny}, ${nx + ww}, ${ny + wh}}`
              ], { timeout: 3000 });
            }
          }
        } catch { /* best-effort */ }
      }
      const extra = await afterAction(wait, screenshot);
      const winInfo = await getWindowInfo(name);
      const info: Record<string, unknown> = { opened: name, ...winInfo };
      if (display) info.display = display;
      // Get PID for the launched app
      try {
        const pidScript = `var se=Application('System Events');var p=se.processes[${JSON.stringify(name)}];JSON.stringify({pid:p.unixId(),bundleId:p.bundleIdentifier()})`;
        const pidR = await execCommand("/usr/bin/osascript", ["-l", "JavaScript", "-e", pidScript], { timeout: 3000 });
        if (pidR.exitCode === 0) {
          const pidInfo = JSON.parse(pidR.stdout.trim());
          if (pidInfo.pid) info.pid = pidInfo.pid;
          if (pidInfo.bundleId) info.bundleId = pidInfo.bundleId;
        }
      } catch { /* best-effort */ }
      return {
        content: [{ type: "text", text: JSON.stringify(info) }, ...extra],
      };
    }
  );

  server.registerTool(
    "focus_window",
    {
      title: "Focus Window",
      description:
        "Bring a specific application's window to the front and give it focus. " +
        "Use 'title' param to focus a specific window by title substring match (useful for multi-window apps like Finder, Safari). " +
        "Note: this focuses the app window but does NOT focus a specific text input field. After focus_window, use click() on a text field before type_text() to ensure keystrokes go to the right input.",
      inputSchema: z.object({
        app: z
          .string()
          .describe("Application name to focus (e.g. 'Safari', 'Finder'). Use 'pid' param for multiple instances of the same app."),
        pid: z.number().int().optional()
          .describe("Process ID to focus. Overrides 'app' for disambiguation when multiple instances of the same app are running. Get PIDs from open_app or list_windows."),
        window: z.number().int().min(1).optional()
          .describe("Window index (1-based) to raise. Raises the Nth window of the app. Use list_windows to see indices."),
        title: z.string().optional()
          .describe("Window title substring to match (case-insensitive). If multiple windows match, focuses the first. Use list_windows to see available titles."),
        bounds: z.object({
          x: z.number().optional().describe("Window X position"),
          y: z.number().optional().describe("Window Y position"),
          width: z.number().optional().describe("Window width"),
          height: z.number().optional().describe("Window height"),
        }).optional()
          .describe("Set window position/size after focusing. Combines focus + resize in one call. Only specified fields are changed."),
        wait: z
          .number()
          .optional()
          .describe("Milliseconds to wait after focusing. Useful for letting the window animate into place."),
        display: z.number().int().min(1).optional()
          .describe("Move the focused window to this display (1=main, 2=secondary). Centers the window on the target display while keeping its size. Use get_screen_size to see available displays."),
        hide: z.boolean().optional()
          .describe("If true, hide this app instead of focusing it. Makes the app invisible without quitting. Use focus_window again to bring it back."),
        hideOthers: z.boolean().optional()
          .describe("If true, hide all other apps after focusing. Creates a clean workspace for automation. Uses System Events 'visible of process' = false."),
        screenshot: z
          .boolean()
          .optional()
          .describe("If true, capture a screenshot after focusing and include it in the response."),
      }),
    },
    async ({ app, pid, window: windowIndex, title, bounds, display, hide, hideOthers, wait, screenshot }) => {
      // Hide the app instead of focusing
      if (hide) {
        const hideScript = `tell application "System Events" to set visible of process ${JSON.stringify(app)} to false`;
        const hr = await execCommand("/usr/bin/osascript", ["-e", hideScript], { timeout: 3000 });
        if (hr.exitCode !== 0) {
          return { content: [{ type: "text", text: `Failed to hide ${app}: ${hr.stderr}` }], isError: true };
        }
        return { content: [{ type: "text", text: JSON.stringify({ hidden: app }) }] };
      }
      // Activate the app (by PID if provided, otherwise by name)
      let activateScript: string;
      if (pid) {
        activateScript = `ObjC.import('AppKit');var a=$.NSRunningApplication.runningApplicationWithProcessIdentifier(${pid});a.activateWithOptions($.NSApplicationActivateAllWindows|$.NSApplicationActivateIgnoringOtherApps)`;
        const activateResult = await execCommand("/usr/bin/osascript", ["-l", "JavaScript", "-e", activateScript], { timeout: 3000 });
        if (activateResult.exitCode !== 0) {
          return {
            content: [{ type: "text", text: `Failed to focus PID ${pid}: ${activateResult.stderr}` }],
            isError: true,
          };
        }
      } else {
        activateScript = `tell application ${JSON.stringify(app)} to activate`;
        const activateResult = await execCommand("/usr/bin/osascript", ["-e", activateScript]);
        if (activateResult.exitCode !== 0) {
          return {
            content: [
              { type: "text", text: `Failed to focus ${app}: ${activateResult.stderr}` },
            ],
            isError: true,
          };
        }
      }

      // If window index specified, raise that window
      if (windowIndex && !title) {
        const raiseIdxScript = `tell application "System Events"\ntell process ${JSON.stringify(app)}\nset w to window ${windowIndex}\nperform action "AXRaise" of w\nreturn name of w\nend tell\nend tell`;
        const raiseIdxResult = await execCommand("/usr/bin/osascript", ["-e", raiseIdxScript], { timeout: 5000 });
        if (raiseIdxResult.exitCode !== 0) {
          return {
            content: [{ type: "text", text: `Failed to raise window ${windowIndex} of ${app}: ${raiseIdxResult.stderr}` }],
            isError: true,
          };
        }
      }

      // If title specified, find and raise the matching window
      if (title) {
        const raiseScript = `tell application "System Events"
tell process ${JSON.stringify(app)}
set searchStr to ${JSON.stringify(title)}
set allWins to every window
repeat with w in allWins
set wName to name of w
if wName is not missing value then
ignoring case
if wName contains searchStr then
perform action "AXRaise" of w
return wName
end if
end ignoring
end if
end repeat
-- Not found: list available window titles for diagnostics
set titles to ""
repeat with w in allWins
try
set wn to name of w
if wn is not missing value then set titles to titles & wn & (ASCII character 10)
end try
end repeat
return "NOTFOUND:" & titles
end tell
end tell`;
        const raiseResult = await execCommand("/usr/bin/osascript", ["-e", raiseScript], { timeout: 5000 });
        if (raiseResult.exitCode !== 0) {
          return {
            content: [{ type: "text", text: `Failed to find window "${title}" in ${app}: ${raiseResult.stderr}` }],
            isError: true,
          };
        }
        const output = raiseResult.stdout.trimEnd();
        if (output.startsWith("NOTFOUND:")) {
          const available = output.slice(9).split("\n").filter(l => l.length > 0);
          return {
            content: [{
              type: "text",
              text: JSON.stringify({ error: `No window matching "${title}" in ${app}`, availableWindows: available }),
            }],
            isError: true,
          };
        }
      }

      // Set window bounds if requested
      if (bounds) {
        const posLine = (bounds.x !== undefined && bounds.y !== undefined)
          ? `set position of window 1 to {${bounds.x}, ${bounds.y}}`
          : "";
        const sizeLine = (bounds.width !== undefined && bounds.height !== undefined)
          ? `set size of window 1 to {${bounds.width}, ${bounds.height}}`
          : "";
        if (posLine || sizeLine) {
          const boundsScript = `tell application "System Events"\ntell process ${JSON.stringify(app)}\n${posLine}\n${sizeLine}\nend tell\nend tell`;
          await execCommand("/usr/bin/osascript", ["-e", boundsScript], { timeout: 3000 });
        }
      }

      // Move window to target display if specified
      if (display) {
        try {
          const dispIdx = display - 1;
          const screenScript = `ObjC.import('AppKit');var screens=$.NSScreen.screens;` +
            `var s=screens.count>${dispIdx}?screens.objectAtIndex(${dispIdx}):$.NSScreen.mainScreen;` +
            `var v=s.visibleFrame;var f=s.frame;var mh=screens.objectAtIndex(0).frame.size.height;` +
            `JSON.stringify({x:v.origin.x,y:mh-v.origin.y-v.size.height,w:v.size.width,h:v.size.height,th:f.size.height})`;
          const sr = await execCommand("/usr/bin/osascript", ["-l", "JavaScript", "-e", screenScript], { timeout: 3000 });
          if (sr.exitCode === 0) {
            const si = JSON.parse(sr.stdout.trim());
            const getBounds = `tell application ${JSON.stringify(app)} to get bounds of window 1`;
            const br = await execCommand("/usr/bin/osascript", ["-e", getBounds], { timeout: 3000 });
            if (br.exitCode === 0) {
              const [bx, by, bx2, by2] = br.stdout.trim().split(", ").map(Number);
              const ww = bx2 - bx, wh = by2 - by;
              const menuBarH = Math.round(si.th - si.h - si.y);
              const nx = Math.round(si.x + (si.w - ww) / 2);
              const ny = Math.round(menuBarH + (si.h - wh) / 2);
              await execCommand("/usr/bin/osascript", ["-e",
                `tell application ${JSON.stringify(app)} to set bounds of window 1 to {${nx}, ${ny}, ${nx + ww}, ${ny + wh}}`
              ], { timeout: 3000 });
            }
          }
        } catch { /* best-effort */ }
      }
      // Hide all other apps if requested
      if (hideOthers) {
        await execCommand("/usr/bin/osascript", ["-e",
          `tell application "System Events" to set visible of every process whose name is not ${JSON.stringify(app)} to false`
        ], { timeout: 5000 });
      }

      const extra = await afterAction(wait, screenshot);
      const winInfo = await getWindowInfo(app);
      const info: Record<string, unknown> = { focused: app, ...winInfo, ...(hideOthers ? { hidOthers: true } : {}) };
      return {
        content: [{ type: "text", text: JSON.stringify(info) }, ...extra],
      };
    }
  );

  server.registerTool(
    "list_windows",
    {
      title: "List Windows",
      description:
        "List all visible applications with window titles and bounds where available. Returns JSON array of {app, title?, bounds?}. Titles show current document, URL, etc. " +
        "Use 'app' to filter to a specific application (shows all its windows with titles and bounds).",
      inputSchema: z.object({
        app: z.string().optional()
          .describe("Filter to a specific app name (e.g. 'Safari'). Shows all windows for that app with titles and bounds."),
        title: z.string().optional()
          .describe("Filter windows by title substring (case-insensitive) across all apps. Useful for finding a specific document/page. Implies verbose mode. Example: title:'README' finds all windows with 'README' in the title."),
        verbose: z.boolean().optional()
          .describe("If true, show ALL windows with full details (title, bounds, state) for every app, not just the first window. Useful for getting a complete picture of all open windows."),
        allApps: z.boolean().optional()
          .describe("If true, include hidden and background apps (not just visible ones). Hidden apps show visible:false. Useful for finding apps that are running but hidden."),
        screenshot: z.boolean().optional()
          .describe("If true, capture a screenshot alongside the window listing."),
      }),
    },
    async ({ app: appFilter, title: titleFilter, verbose, allApps, screenshot }) => {
      // Single JXA call to get all visible apps with window info (much faster than N+1 AppleScript calls)
      const appFilterStr = appFilter ? JSON.stringify(appFilter) : "null";
      const titleFilterStr = titleFilter ? JSON.stringify(titleFilter.toLowerCase()) : "null";
      const verboseStr = (verbose || titleFilter) ? "true" : "false";
      const allAppsStr = allApps ? "true" : "false";
      const script = `
ObjC.import('CoreGraphics');
ObjC.import('AppKit');
var screens = $.NSScreen.screens;
var screenCount = screens.count;
var mainH = screens.objectAtIndex(0).frame.size.height;
var screenBounds = [];
for (var si = 0; si < screenCount; si++) {
  var sf = screens.objectAtIndex(si).frame;
  screenBounds.push({x: sf.origin.x, y: mainH - sf.origin.y - sf.size.height, w: sf.size.width, h: sf.size.height});
}
function whichDisplay(cx, cy) {
  for (var di = 0; di < screenBounds.length; di++) {
    var sb = screenBounds[di];
    if (cx >= sb.x && cx < sb.x + sb.w && cy >= sb.y && cy < sb.y + sb.h) return di + 1;
  }
  return 1;
}
var se = Application('System Events');
var filterApp = ${appFilterStr};
var filterTitle = ${titleFilterStr};
var verbose = ${verboseStr};
var showAll = ${allAppsStr};
var procs = filterApp
  ? se.applicationProcesses.whose({name: filterApp})
  : showAll ? se.applicationProcesses.whose({backgroundOnly: false}) : se.applicationProcesses.whose({visible: true});
var result = [];
for (var i = 0; i < procs.length; i++) {
  var p = procs[i];
  var o = {app: p.name()};
  try { o.pid = p.unixId(); } catch(e) {}
  try { o.bundleId = p.bundleIdentifier(); } catch(e) {}
  try { if (p.frontmost()) o.frontmost = true; } catch(e) {}
  if (showAll) { try { if (!p.visible()) o.hidden = true; } catch(e) {} }
  try {
    var wins = p.windows();
    o.windowCount = wins.length;
    if ((filterApp || verbose) && wins.length > 0) {
      // Show ALL windows with full details when filtering or verbose
      o.windows = [];
      for (var j = 0; j < wins.length; j++) {
        var wi = {};
        try { wi.title = wins[j].name(); } catch(e) {}
        try {
          var pos = wins[j].position();
          var sz = wins[j].size();
          wi.bounds = {x: pos[0], y: pos[1], width: sz[0], height: sz[1]};
          if (screenCount > 1) wi.display = whichDisplay(pos[0] + sz[0] / 2, pos[1] + sz[1] / 2);
        } catch(e) {}
        try { if (wins[j].attributes.byName('AXMinimized').value()) wi.minimized = true; } catch(e) {}
        try { if (wins[j].attributes.byName('AXFullScreen').value()) wi.fullscreen = true; } catch(e) {}
        try { var sr = wins[j].attributes.byName('AXSubrole').value(); if (sr && sr !== 'AXStandardWindow') wi.subrole = sr; } catch(e) {}
        wi.index = j + 1;
        if (!filterTitle || (wi.title && wi.title.toLowerCase().indexOf(filterTitle) >= 0)) {
          o.windows.push(wi);
        }
      }
      if (filterTitle && o.windows.length === 0) { delete o.windows; }
    } else if (wins.length > 0) {
      var w = wins[0];
      try { o.title = w.name(); } catch(e) {}
      try {
        var pos = w.position();
        var sz = w.size();
        o.bounds = {x: pos[0], y: pos[1], width: sz[0], height: sz[1]};
        if (screenCount > 1) o.display = whichDisplay(pos[0] + sz[0] / 2, pos[1] + sz[1] / 2);
      } catch(e) {}
      try { if (w.attributes.byName('AXMinimized').value()) o.minimized = true; } catch(e) {}
      try { if (w.attributes.byName('AXFullScreen').value()) o.fullscreen = true; } catch(e) {}
      if (wins.length > 1) {
        o.otherWindows = [];
        for (var j = 1; j < Math.min(wins.length, 5); j++) {
          try { o.otherWindows.push(wins[j].name()); } catch(e) {}
        }
      }
    }
  } catch(e) {}
  if (!filterTitle || (o.windows && o.windows.length > 0)) {
    result.push(o);
  }
}
JSON.stringify(result);
`;
      const result = await execCommand(
        "/usr/bin/osascript",
        ["-l", "JavaScript", "-e", script],
        { timeout: 10000 }
      );
      if (result.exitCode !== 0) {
        return {
          content: [
            { type: "text", text: `Failed to list windows: ${result.stderr}` },
          ],
          isError: true,
        };
      }

      const extra = await afterAction(undefined, screenshot);
      return {
        content: [{ type: "text", text: result.stdout.trim() }, ...extra],
      };
    }
  );

  server.registerTool(
    "resize_window",
    {
      title: "Resize Window",
      description:
        "Resize and/or move a specific application's window using AppleScript bounds. Useful for setting up consistent window positions for automation workflows.",
      inputSchema: z.object({
        app: z.string().describe("Application name (e.g. 'Safari', 'Terminal')"),
        window: z.number().int().min(1).optional()
          .describe("Window index (1-based). Defaults to 1 (frontmost). Use list_windows(app:'name') to see all windows."),
        x: z.number().optional().describe("Left edge X coordinate in screen pixels. Omit to keep current position."),
        y: z.number().optional().describe("Top edge Y coordinate in screen pixels. Omit to keep current position."),
        width: z.number().optional().describe("Window width in pixels. Omit to keep current size."),
        height: z.number().optional().describe("Window height in pixels. Omit to keep current size."),
        center: z.boolean().optional()
          .describe("If true, center the window on the main display. Keeps current size unless width/height specified."),
        half: z.enum(["left", "right", "top", "bottom"]).optional()
          .describe("Snap window to fill left, right, top, or bottom half of the screen. Overrides x/y/width/height. Like macOS window snapping."),
        third: z.enum(["left", "center", "right"]).optional()
          .describe("Snap window to fill left, center, or right third of the screen. Overrides x/y/width/height and half. Useful for 3-window tiling layouts."),
        quarter: z.enum(["top-left", "top-right", "bottom-left", "bottom-right"]).optional()
          .describe("Snap window to a screen quadrant (1/4 of visible area). Useful for 4-window tiling layouts. Overrides half/third/center."),
        maximize: z.boolean().optional()
          .describe("If true, expand window to fill the entire visible screen area (excluding menu bar and Dock). Not fullscreen — window still has title bar and is tiling-compatible."),
        minimize: z.boolean().optional()
          .describe("If true, minimize the window to the Dock. If false, un-minimize (restore from Dock)."),
        display: z.number().int().min(1).optional()
          .describe("Target display for half/third/quarter/maximize/center (1=main, 2=secondary, etc.). Defaults to main display. Use get_screen_size to see available displays."),
        fullscreen: z.boolean().optional()
          .describe("If true, enter fullscreen. If false, exit fullscreen. Toggles the window's fullscreen state."),
        screenshot: z
          .boolean()
          .optional()
          .describe("If true, capture a screenshot after resizing."),
      }),
    },
    async ({ app, window: windowIndex, x, y, width, height, center, half, third, quarter, maximize, minimize, fullscreen, display, screenshot }) => {
      const winIdx = windowIndex ?? 1;
      // Minimize/restore
      if (minimize !== undefined) {
        const minScript = `tell application "System Events" to tell process ${JSON.stringify(app)} to set value of attribute "AXMinimized" of window ${winIdx} to ${minimize}`;
        const mr = await execCommand("/usr/bin/osascript", ["-e", minScript], { timeout: 5000 });
        if (mr.exitCode !== 0) {
          return { content: [{ type: "text", text: `Failed to ${minimize ? "minimize" : "restore"} ${app}: ${mr.stderr}` }], isError: true };
        }
        const extra = await afterAction(undefined, screenshot);
        return { content: [{ type: "text", text: JSON.stringify({ [minimize ? "minimized" : "restored"]: app }) }, ...extra] };
      }
      // Toggle fullscreen
      if (fullscreen !== undefined) {
        const fsScript = `tell application "System Events" to tell process ${JSON.stringify(app)} to set value of attribute "AXFullScreen" of window ${winIdx} to ${fullscreen}`;
        const fr = await execCommand("/usr/bin/osascript", ["-e", fsScript], { timeout: 5000 });
        if (fr.exitCode !== 0) {
          return { content: [{ type: "text", text: `Failed to ${fullscreen ? "enter" : "exit"} fullscreen for ${app}: ${fr.stderr}` }], isError: true };
        }
        await new Promise(r => setTimeout(r, 500)); // fullscreen animation takes time
        const extra = await afterAction(undefined, screenshot);
        return { content: [{ type: "text", text: JSON.stringify({ fullscreen, app }) }, ...extra] };
      }
      // Get current bounds if any param is omitted
      let cx = x ?? 0, cy = y ?? 0, cw = width ?? 800, ch = height ?? 600;
      if (x === undefined || y === undefined || width === undefined || height === undefined) {
        try {
          const getBounds = `tell application ${JSON.stringify(app)} to get bounds of window ${winIdx}`;
          const br = await execCommand("/usr/bin/osascript", ["-e", getBounds], { timeout: 3000 });
          if (br.exitCode === 0) {
            const [bx, by, bx2, by2] = br.stdout.trim().split(", ").map(Number);
            if (x === undefined) cx = bx;
            if (y === undefined) cy = by;
            if (width === undefined) cw = bx2 - bx;
            if (height === undefined) ch = by2 - by;
          }
        } catch { /* use defaults */ }
      }
      if (x !== undefined) cx = x;
      if (y !== undefined) cy = y;
      if (width !== undefined) cw = width;
      if (height !== undefined) ch = height;
      // Get target display info for snap/center/maximize operations
      const needsScreen = half || third || quarter || maximize || center;
      let screenInfo: { x: number; y: number; w: number; h: number; totalH: number; fw: number; fh: number } | null = null;
      if (needsScreen) {
        try {
          const dispIdx = display ? display - 1 : 0;
          const screenScript = `ObjC.import('AppKit');var screens=$.NSScreen.screens;` +
            `var s=screens.count>${dispIdx}?screens.objectAtIndex(${dispIdx}):$.NSScreen.mainScreen;` +
            `var v=s.visibleFrame;var f=s.frame;` +
            `JSON.stringify({x:v.origin.x,y:v.origin.y,w:v.size.width,h:v.size.height,totalH:f.size.height,fw:f.size.width,fh:f.size.height})`;
          const sr = await execCommand("/usr/bin/osascript", ["-l", "JavaScript", "-e", screenScript], { timeout: 3000 });
          if (sr.exitCode === 0) screenInfo = JSON.parse(sr.stdout.trim());
        } catch { /* use defaults */ }
      }
      // Snap to half screen if requested
      if (half && screenInfo) {
        const menuBarH = Math.round(screenInfo.totalH - screenInfo.h - screenInfo.y);
        if (half === "top" || half === "bottom") {
          const halfH = Math.floor(screenInfo.h / 2);
          cx = Math.round(screenInfo.x);
          cy = half === "top" ? menuBarH : menuBarH + halfH;
          cw = Math.round(screenInfo.w);
          ch = halfH;
        } else {
          const halfW = Math.floor(screenInfo.w / 2);
          cx = half === "left" ? Math.round(screenInfo.x) : Math.round(screenInfo.x + halfW);
          cy = menuBarH;
          cw = halfW;
          ch = Math.round(screenInfo.h);
        }
      }
      // Snap to third of screen if requested (overrides half)
      if (third && screenInfo) {
        const thirdW = Math.floor(screenInfo.w / 3);
        const menuBarH = Math.round(screenInfo.totalH - screenInfo.h - screenInfo.y);
        cx = third === "left" ? Math.round(screenInfo.x) : third === "center" ? Math.round(screenInfo.x + thirdW) : Math.round(screenInfo.x + thirdW * 2);
        cy = menuBarH;
        cw = thirdW;
        ch = Math.round(screenInfo.h);
      }
      // Snap to quarter of screen if requested (overrides half/third)
      if (quarter && screenInfo) {
        const halfW = Math.floor(screenInfo.w / 2);
        const halfH = Math.floor(screenInfo.h / 2);
        const menuBarH = Math.round(screenInfo.totalH - screenInfo.h - screenInfo.y);
        const isRight = quarter === "top-right" || quarter === "bottom-right";
        const isBottom = quarter === "bottom-left" || quarter === "bottom-right";
        cx = isRight ? Math.round(screenInfo.x + halfW) : Math.round(screenInfo.x);
        cy = isBottom ? menuBarH + halfH : menuBarH;
        cw = halfW;
        ch = halfH;
      }
      // Maximize to fill visible screen area
      if (maximize && screenInfo) {
        const menuBarH = Math.round(screenInfo.totalH - screenInfo.h - screenInfo.y);
        cx = Math.round(screenInfo.x);
        cy = menuBarH;
        cw = Math.round(screenInfo.w);
        ch = Math.round(screenInfo.h);
      }
      // Center on screen if requested
      if (center && !half && !third && !quarter && !maximize && screenInfo) {
        const menuBarHeight = 25; // approximate
        cx = Math.round((screenInfo.fw - cw) / 2) + Math.round(screenInfo.x);
        cy = Math.round(menuBarHeight + (screenInfo.fh - menuBarHeight - ch) / 2);
      }
      const right = cx + cw;
      const bottom = cy + ch;
      const script = `tell application ${JSON.stringify(app)} to set bounds of window ${winIdx} to {${cx}, ${cy}, ${right}, ${bottom}}`;
      const result = await execCommand("/usr/bin/osascript", ["-e", script], {
        timeout: 5000,
      });
      if (result.exitCode !== 0) {
        return {
          content: [
            {
              type: "text",
              text: `Failed to resize ${app} window: ${result.stderr}`,
            },
          ],
          isError: true,
        };
      }
      const extra = await afterAction(undefined, screenshot);
      // Verify actual bounds after resize
      const winInfo = await getWindowInfo(app);
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify({ resized: app, requested: { x: cx, y: cy, width: cw, height: ch }, ...winInfo }),
          },
          ...extra,
        ],
      };
    }
  );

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
        return {
          content: [{ type: "text", text: JSON.stringify({ closedAll: true, count: closed, app }) }, ...extra],
        };
      }
      let script: string;
      if (title) {
        script = `tell application "System Events"
tell process ${JSON.stringify(app)}
set allWins to every window
repeat with w in allWins
set wName to ""
try
set wName to name of w as string
end try
ignoring case
if wName contains ${JSON.stringify(title)} then
click (first button of w whose subrole is "AXCloseButton")
return wName
end if
end ignoring
end repeat
return "NOT_FOUND"
end tell
end tell`;
      } else {
        const winIdx = windowIndex ?? 1;
        script = `tell application "System Events"
tell process ${JSON.stringify(app)}
set w to window ${winIdx}
set wName to ""
try
set wName to name of w
end try
click (first button of w whose subrole is "AXCloseButton")
return wName
end tell
end tell`;
      }
      const result = await execCommand("/usr/bin/osascript", ["-e", script], { timeout: 5000 });
      if (result.exitCode !== 0) {
        return {
          content: [{ type: "text", text: `Failed to close window: ${result.stderr}` }],
          isError: true,
        };
      }
      const closedTitle = result.stdout.trim();
      if (closedTitle === "NOT_FOUND") {
        return {
          content: [{ type: "text", text: `No window matching "${title}" found in ${app}` }],
          isError: true,
        };
      }
      // Handle save-changes dialog if requested
      let saveNote = "";
      if (save) {
        const btnName = save === "yes" ? "Save" : "Don't Save";
        await new Promise(r => setTimeout(r, 300)); // let sheet appear
        const btnScript = `tell application "System Events"\ntry\ntell process ${JSON.stringify(app)}\nset sheetBtns to buttons of sheet 1 of window 1\nrepeat with b in sheetBtns\nif name of b is ${JSON.stringify(btnName)} then\nclick b\nreturn "clicked"\nend if\nend repeat\nend tell\nend try\nreturn "none"\nend tell`;
        const br = await execCommand("/usr/bin/osascript", ["-e", btnScript], { timeout: 3000 });
        if (br.exitCode === 0 && br.stdout.trim() === "clicked") {
          saveNote = `, saveDialog: clicked ${btnName}`;
        }
      }
      const extra = await afterAction(wait, screenshot);
      return {
        content: [{ type: "text", text: JSON.stringify({ closed: closedTitle || `window ${windowIndex ?? 1}`, app }) + saveNote }, ...extra],
      };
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
      }),
    },
    async ({ app, window: windowIndex, title, restore }) => {
      const actionStr = restore
        ? "set value of attribute \"AXMinimized\" of w to false"
        : "click (first button of w whose subrole is \"AXMinimizeButton\")";
      let script: string;
      if (title) {
        script = `tell application "System Events"
tell process ${JSON.stringify(app)}
set allWins to every window
repeat with w in allWins
set wName to ""
try
set wName to name of w as string
end try
ignoring case
if wName contains ${JSON.stringify(title)} then
${actionStr}
return wName
end if
end ignoring
end repeat
return "NOT_FOUND"
end tell
end tell`;
      } else {
        const winIdx = windowIndex ?? 1;
        script = `tell application "System Events"
tell process ${JSON.stringify(app)}
set w to window ${winIdx}
set wName to ""
try
set wName to name of w
end try
${actionStr}
return wName
end tell
end tell`;
      }
      const result = await execCommand("/usr/bin/osascript", ["-e", script], { timeout: 5000 });
      if (result.exitCode !== 0) {
        return {
          content: [{ type: "text", text: `Failed to ${restore ? "restore" : "minimize"} window: ${result.stderr}` }],
          isError: true,
        };
      }
      const winTitle = result.stdout.trim();
      if (winTitle === "NOT_FOUND") {
        return {
          content: [{ type: "text", text: `No window matching "${title}" found in ${app}` }],
          isError: true,
        };
      }
      const actionResult = restore ? "restored" : "minimized";
      return {
        content: [{ type: "text", text: JSON.stringify({ [actionResult]: winTitle || `window ${windowIndex ?? 1}`, app }) }],
      };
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
      let script: string;
      if (title) {
        script = `tell application "System Events"
tell process ${JSON.stringify(app)}
set allWins to every window
repeat with w in allWins
set wName to ""
try
set wName to name of w as string
end try
ignoring case
if wName contains ${JSON.stringify(title)} then
click (first button of w whose subrole is "AXFullScreenButton")
return wName
end if
end ignoring
end repeat
return "NOT_FOUND"
end tell
end tell`;
      } else {
        const winIdx = windowIndex ?? 1;
        script = `tell application "System Events"
tell process ${JSON.stringify(app)}
set w to window ${winIdx}
set wName to ""
try
set wName to name of w
end try
click (first button of w whose subrole is "AXFullScreenButton")
return wName
end tell
end tell`;
      }
      const result = await execCommand("/usr/bin/osascript", ["-e", script], { timeout: 5000 });
      if (result.exitCode !== 0) {
        return {
          content: [{ type: "text", text: `Failed to toggle fullscreen: ${result.stderr}` }],
          isError: true,
        };
      }
      const fsTitle = result.stdout.trim();
      if (fsTitle === "NOT_FOUND") {
        return {
          content: [{ type: "text", text: `No window matching "${title}" found in ${app}` }],
          isError: true,
        };
      }
      const extra = await afterAction(waitMs ?? 700, screenshot);
      return {
        content: [{ type: "text", text: JSON.stringify({ fullscreenToggled: fsTitle || `window ${windowIndex ?? 1}`, app }) }, ...extra],
      };
    }
  );

  server.registerTool(
    "get_frontmost_app",
    {
      title: "Get Frontmost App",
      description:
        "Get the name, bundle ID, PID, window title, and bounds of the currently active (frontmost) application. Returns JSON with app name, bundleId, pid, window title, and bounds {x, y, width, height} when available.",
      inputSchema: z.object({
        allWindows: z.boolean().optional()
          .describe("If true, include all windows (title + bounds) instead of just the first. Saves a follow-up list_windows call."),
        menus: z.boolean().optional()
          .describe("If true, include top-level menu bar names (File, Edit, View, etc.). Discover available operations."),
        focusedElement: z.boolean().optional()
          .describe("If true, report the currently focused UI element (role, title, value). Shows what would receive keystrokes. Useful before type_text to verify correct field has focus."),
        clipboard: z.boolean().optional()
          .describe("If true, include current clipboard text in the response. Quick way to check clipboard alongside app state."),
        screenshot: z.boolean().optional()
          .describe("If true, capture a screenshot alongside the app info."),
      }),
    },
    async ({ allWindows, menus, focusedElement, clipboard, screenshot }) => {
      // Single JXA call to get frontmost app name + window info (saves one round trip)
      const script = `
ObjC.import('AppKit');
var _scr = $.NSScreen.screens;var _sc = _scr.count;var _mH = _scr.objectAtIndex(0).frame.size.height;
var _sb = [];for(var _i=0;_i<_sc;_i++){var _f=_scr.objectAtIndex(_i).frame;_sb.push({x:_f.origin.x,y:_mH-_f.origin.y-_f.size.height,w:_f.size.width,h:_f.size.height});}
function _wd(cx,cy){for(var d=0;d<_sb.length;d++){var s=_sb[d];if(cx>=s.x&&cx<s.x+s.w&&cy>=s.y&&cy<s.y+s.h)return d+1;}return 1;}
var se = Application('System Events');
var p = se.applicationProcesses.whose({frontmost: true})[0];
var o = {app: p.name()};
try { o.bundleId = p.bundleIdentifier(); } catch(e) {}
try { o.pid = p.unixId(); } catch(e) {}
try {
  var wins = p.windows();
  o.windowCount = wins.length;
  if (${allWindows ? "true" : "false"} && wins.length > 0) {
    o.windows = [];
    for (var j = 0; j < wins.length; j++) {
      var wi = {index: j + 1};
      try { wi.title = wins[j].name(); } catch(e) {}
      try {
        var pos = wins[j].position();
        var sz = wins[j].size();
        wi.bounds = {x: pos[0], y: pos[1], width: sz[0], height: sz[1]};
        if (_sc > 1) wi.display = _wd(pos[0]+sz[0]/2, pos[1]+sz[1]/2);
      } catch(e) {}
      o.windows.push(wi);
    }
  } else if (wins.length > 0) {
    var w = wins[0];
    try { o.title = w.name(); } catch(e) {}
    try {
      var pos = w.position();
      var sz = w.size();
      o.bounds = {x: pos[0], y: pos[1], width: sz[0], height: sz[1]};
      if (_sc > 1) o.display = _wd(pos[0]+sz[0]/2, pos[1]+sz[1]/2);
    } catch(e) {}
  }
} catch(e) {}
${menus ? `try {
  var mbItems = p.menuBars[0].menuBarItems();
  o.menus = [];
  for (var m = 0; m < mbItems.length; m++) {
    try { var mn = mbItems[m].name(); if (mn) o.menus.push(mn); } catch(e) {}
  }
} catch(e) {}` : ""}
${focusedElement ? `try {
  var fe = p.attributes.byName('AXFocusedUIElement').value();
  if (fe) {
    var fi = {};
    try { fi.role = fe.role(); } catch(e) {}
    try { var t = fe.name(); if (t) fi.title = t; } catch(e) {}
    try { var v = fe.value(); if (v !== null && v !== undefined) fi.value = String(v); } catch(e) {}
    try { var pos = fe.position(); var sz = fe.size(); fi.position = {x:pos[0],y:pos[1],width:sz[0],height:sz[1]}; } catch(e) {}
    o.focusedElement = fi;
  }
} catch(e) {}` : ""}
JSON.stringify(o);
`;
      const result = await execCommand(
        "/usr/bin/osascript",
        ["-l", "JavaScript", "-e", script],
        { timeout: 5000 }
      );
      if (result.exitCode !== 0) {
        return {
          content: [
            {
              type: "text",
              text: `Failed to get frontmost app: ${result.stderr}`,
            },
          ],
          isError: true,
        };
      }
      // Append clipboard text if requested
      let clipStr = "";
      if (clipboard) {
        const clipR = await execCommand("/usr/bin/pbpaste", [], { timeout: 3000 });
        if (clipR.exitCode === 0) {
          const ct = clipR.stdout;
          clipStr = `\nClipboard (${ct.length} chars): ${ct.length > 500 ? ct.slice(0, 500) + "..." : ct}`;
        }
      }
      const extra = await afterAction(undefined, screenshot);
      return {
        content: [{ type: "text", text: result.stdout.trim() + clipStr }, ...extra],
      };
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
      }),
    },
    async ({ app, force, save }) => {
      if (force) {
        const result = await execCommand("/usr/bin/osascript", ["-l", "JavaScript", "-e",
          `var app=Application(${JSON.stringify(app)});app.includeStandardAdditions=true;var se=Application('System Events');var procs=se.processes.whose({name:${JSON.stringify(app)}});if(procs.length>0){var pid=procs[0].unixId();ObjC.import('signal');$.kill(pid,9);'killed'}else{'not running'}`
        ], { timeout: 5000 });
        if (result.exitCode !== 0) {
          return { content: [{ type: "text", text: `Force quit failed: ${result.stderr}` }], isError: true };
        }
        return { content: [{ type: "text", text: JSON.stringify({ quit: app, force: true, result: result.stdout.trim() }) }] };
      }
      const script = `tell application ${JSON.stringify(app)} to quit`;
      const result = await execCommand("/usr/bin/osascript", ["-e", script], { timeout: 5000 });
      if (result.exitCode !== 0) {
        return { content: [{ type: "text", text: `Quit failed: ${result.stderr}` }], isError: true };
      }
      // Handle save dialogs if requested
      if (save) {
        const btnName = save === "yes" ? "Save" : "Don't Save";
        // Poll for sheet/dialog and click the target button (up to 3s)
        const deadline = Date.now() + 3000;
        let dismissed = false;
        while (Date.now() < deadline) {
          await new Promise(r => setTimeout(r, 300));
          const btnScript = `tell application "System Events"\ntry\ntell process ${JSON.stringify(app)}\nset sheetBtns to buttons of sheet 1 of window 1\nrepeat with b in sheetBtns\nif name of b is ${JSON.stringify(btnName)} then\nclick b\nreturn "clicked"\nend if\nend repeat\nend tell\nend try\nreturn "none"\nend tell`;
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
        return { content: [{ type: "text", text: JSON.stringify(info) }] };
      }
      return { content: [{ type: "text", text: JSON.stringify({ quit: app }) }] };
    }
  );
}
