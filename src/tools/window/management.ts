import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { homedir } from "node:os";
import { execCommand, textResult, errorResult, formatClipboard } from "../../utils/exec.js";
import { afterAction } from "../../utils/capture.js";
import { getWindowInfo, moveWindowToDisplay, getDisplayVisibleArea, buildAXFindScript, buildAXProcessLine, axRetryLoop, pollAXConfirmText, pollAXConfirmGoneText } from "./ax-helpers.js";

// Shared JXA preamble: compute screen bounds array (_sb) and whichDisplay helper (_wd).
// Converts Cocoa bottom-left origin to screen top-left origin for all displays.
// Requires: ObjC.import('AppKit') before use.
const jxaScreenBounds = `var _scr=$.NSScreen.screens;var _sc=_scr.count;var _mH=_scr.objectAtIndex(0).frame.size.height;` +
  `var _sb=[];for(var _si=0;_si<_sc;_si++){var _sf=_scr.objectAtIndex(_si).frame;_sb.push({x:_sf.origin.x,y:_mH-_sf.origin.y-_sf.size.height,w:_sf.size.width,h:_sf.size.height});}` +
  `function _wd(cx,cy){for(var d=0;d<_sb.length;d++){var s=_sb[d];if(cx>=s.x&&cx<s.x+s.w&&cy>=s.y&&cy<s.y+s.h)return d+1;}return 1;}`;

// Shared JXA function: extract window detail object (title, bounds, display, minimized, fullscreen, subrole).
// Requires jxaScreenBounds in scope. Returns {index, title?, bounds?, display?, minimized?, fullscreen?, subrole?}.
const jxaWindowDetail = `function _wdet(w,j){var o={index:j+1};try{o.title=w.name();}catch(e){}try{var p=w.position();var s=w.size();o.bounds={x:p[0],y:p[1],width:s[0],height:s[1]};if(_sc>1)o.display=_wd(p[0]+s[0]/2,p[1]+s[1]/2);}catch(e){}try{if(w.attributes.byName('AXMinimized').value())o.minimized=true;}catch(e){}try{if(w.attributes.byName('AXFullScreen').value())o.fullscreen=true;}catch(e){}try{var sr=w.attributes.byName('AXSubrole').value();if(sr&&sr!=='AXStandardWindow')o.subrole=sr;}catch(e){}return o;}`;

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
        waitForElement: z.string().optional()
          .describe("AX element text to wait for after launch. Waits until this element appears in the app's UI (e.g. 'General' in System Settings). Confirms app is fully loaded and interactive. Requires app name."),
        waitForElementTimeout: z.number().optional()
          .describe("Timeout in ms for waitForElement polling (default: 8000). Separate from waitForWindow so you can wait briefly for the window, then longer for the UI to populate."),
        wait: z
          .number()
          .optional()
          .describe("Milliseconds to wait after opening. Useful for letting the app finish launching."),
        screenshot: z
          .boolean()
          .optional()
          .describe("If true, capture a screenshot after opening and include it in the response."),
        confirmGoneText: z.string().optional()
          .describe("After opening, poll the AX tree until this text DISAPPEARS (or timeout). Returns confirmGoneText:{confirmGone,confirmGoneAfterMs?}. Useful for waiting out loading indicators: open app, wait for 'Loading...' or 'Connecting' to vanish."),
        confirmGoneTextTimeout: z.number().int().min(100).optional()
          .describe("Max ms to wait for confirmGoneText to disappear (default 5000). Requires confirmGoneText."),
        confirmApp: z.string().optional()
          .describe("App to poll AX tree in for confirmGoneText. Defaults to the 'name' being opened. Use when the launched app triggers UI change in a different app."),
      }),
    },
    async ({ name, path, url, background, newInstance, args: appArgs, display, waitForWindow, waitForElement, waitForElementTimeout, wait, screenshot, confirmGoneText: openConfirmGoneText, confirmGoneTextTimeout: openConfirmGoneTextTimeout, confirmApp: openConfirmApp }) => {
      if (url && path) {
        return errorResult("Cannot combine url and path — open only accepts one target. Use url for web pages, path for files/folders.");
      }
      if (background && display) {
        return errorResult("Cannot combine background and display — display moves the window to a target screen (activating the app), which negates background.");
      }
      const args = ["-a", name];
      if (background) args.push("-g");
      if (newInstance) args.push("-n");
      if (url) args.push(url);
      else if (path) {
        // Expand ~ since execFile does not run through a shell
        const expandedPath = path.startsWith("~/") ? homedir() + path.slice(1) : path === "~" ? homedir() : path;
        args.push(expandedPath);
      }
      if (appArgs?.length) { args.push("--args", ...appArgs); }
      const result = await execCommand("/usr/bin/open", args);
      if (result.exitCode !== 0) {
        return errorResult(`Failed to open ${name}: ${result.stderr}`);
      }
      // Poll for window to appear if waitForWindow specified
      let winInfo: Record<string, unknown> = {};
      if (waitForWindow) {
        const deadline = Date.now() + waitForWindow;
        while (Date.now() < deadline) {
          winInfo = await getWindowInfo(name);
          if (winInfo.title) break;
          await new Promise(r => setTimeout(r, 300));
        }
      }
      // Wait for specific AX element to appear (app fully loaded and interactive)
      let waitedForElement: Record<string, unknown> | null = null;
      if (waitForElement) {
        const elemTimeout = waitForElementTimeout ?? 8000;
        const findScript = buildAXFindScript({
          processLine: buildAXProcessLine(name),
          text: waitForElement,
          mode: "click",
        });
        const elemResult = await axRetryLoop(findScript, "open_app waitForElement", { text: waitForElement, app: name, retryTimeout: elemTimeout });
        if ("error" in elemResult) {
          waitedForElement = { found: false, text: waitForElement };
        } else {
          const lines = elemResult.output.split("\n");
          const cx = parseFloat(lines[2]);
          const cy = parseFloat(lines[3]);
          waitedForElement = { found: true, text: waitForElement, ...((!isNaN(cx) && !isNaN(cy)) ? { cx, cy } : {}) };
        }
      }
      // Move window to target display if specified
      if (display) await moveWindowToDisplay(name, display);
      // Parallelize: screenshot + optional re-fetch (both read-only after modifications)
      const needRefetch = !waitForWindow || display;
      const [extra, refetchedInfo] = await Promise.all([
        afterAction(wait, screenshot),
        needRefetch ? getWindowInfo(name) : Promise.resolve(null),
      ]);
      if (refetchedInfo) winInfo = refetchedInfo;
      // confirmGoneText: poll AX tree until specified text DISAPPEARS (e.g. loading indicator)
      const openConfirmGoneInfo = openConfirmGoneText !== undefined
        ? await pollAXConfirmGoneText(openConfirmGoneText, { app: openConfirmApp ?? name, timeoutMs: openConfirmGoneTextTimeout ?? 5000 })
        : undefined;
      const info: Record<string, unknown> = { opened: name, ...winInfo };
      if (display) info.display = display;
      if (waitedForElement) info.waitedForElement = waitedForElement;
      if (openConfirmGoneInfo) info.confirmGoneText = openConfirmGoneInfo;
      return textResult(JSON.stringify(info), ...extra);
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
        confirmText: z.string().optional()
          .describe("After focusing, poll the AX tree until this text APPEARS — confirms the focused window has the expected content loaded. Returns confirmText:{confirmed,confirmedAfterMs?}."),
        confirmTextTimeout: z.number().int().min(100).optional()
          .describe("Max ms to wait for confirmText (default 3000). Requires confirmText."),
        confirmGoneText: z.string().optional()
          .describe("After focusing, poll the AX tree until this text DISAPPEARS — confirms a loading element cleared. Returns confirmGoneText:{confirmGone,confirmGoneAfterMs?}."),
        confirmGoneTextTimeout: z.number().int().min(100).optional()
          .describe("Max ms to wait for confirmGoneText (default 3000). Requires confirmGoneText."),
        confirmApp: z.string().optional()
          .describe("App to poll AX tree in for confirmText/confirmGoneText. Defaults to the 'app' being focused. Use when focusing one app triggers UI change in a different app."),
      }),
    },
    async ({ app, pid, window: windowIndex, title, bounds, display, hide, hideOthers, wait, screenshot, confirmText: fwConfirmText, confirmTextTimeout: fwConfirmTextTimeout, confirmGoneText: fwConfirmGoneText, confirmGoneTextTimeout: fwConfirmGoneTextTimeout, confirmApp: fwConfirmApp }) => {
      if (fwConfirmTextTimeout !== undefined && fwConfirmText === undefined) {
        return errorResult("confirmTextTimeout requires confirmText.");
      }
      if (fwConfirmGoneTextTimeout !== undefined && fwConfirmGoneText === undefined) {
        return errorResult("confirmGoneTextTimeout requires confirmGoneText.");
      }
      if (hide) {
        const ignored = [bounds && "bounds", title && "title", windowIndex && "window", display && "display", hideOthers && "hideOthers"].filter(Boolean);
        if (ignored.length) {
          return errorResult(`Cannot combine hide with ${ignored.join(", ")} — hide makes the app invisible, other params are ignored.`);
        }
      }
      if (pid && title) {
        return errorResult("Cannot combine pid and title — pid activates the app by process ID (all windows); title would be silently ignored. To raise a specific window by title after pid-based focus, use a separate focus_window(app, title) call.");
      }
      if (pid && windowIndex) {
        return errorResult("Cannot combine pid and window — pid activates the app by process ID (all windows); the window index would be silently ignored. Remove window, or activate by app name with the window index.");
      }
      if (title && windowIndex) {
        return errorResult("Cannot combine title and window — they are mutually exclusive window selectors. Use title to find by title substring, or window to select by index (1-based).");
      }
      // Hide the app instead of focusing
      if (hide) {
        const hideScript = `tell application "System Events" to set visible of process ${JSON.stringify(app)} to false`;
        const hr = await execCommand("/usr/bin/osascript", ["-e", hideScript], { timeout: 3000 });
        if (hr.exitCode !== 0) {
          return errorResult(`Failed to hide ${app}: ${hr.stderr}`);
        }
        return textResult(JSON.stringify({ hidden: app }));
      }
      // Shared bounds-setting AppleScript lines (reused across paths)
      const appJson = JSON.stringify(app);
      const boundsPos = bounds && bounds.x !== undefined && bounds.y !== undefined
        ? `set position of window 1 to {${bounds.x}, ${bounds.y}}` : "";
      const boundsSize = bounds && bounds.width !== undefined && bounds.height !== undefined
        ? `set size of window 1 to {${bounds.width}, ${bounds.height}}` : "";
      const boundsBlock = [boundsPos, boundsSize].filter(Boolean).join("\n");

      // Activate + optionally raise window + set bounds (combined into single osascript per path)
      if (pid) {
        const activateResult = await execCommand("/usr/bin/osascript", ["-l", "JavaScript", "-e",
          `ObjC.import('AppKit');var a=$.NSRunningApplication.runningApplicationWithProcessIdentifier(${pid});a.activateWithOptions($.NSApplicationActivateAllWindows|$.NSApplicationActivateIgnoringOtherApps)`
        ], { timeout: 3000 });
        if (activateResult.exitCode !== 0) {
          return errorResult(`Failed to focus PID ${pid}: ${activateResult.stderr}`);
        }
        // PID uses JXA — bounds must be a separate AppleScript call
        if (boundsBlock) {
          await execCommand("/usr/bin/osascript", ["-e", `tell application "System Events"\ntell process ${appJson}\n${boundsBlock}\nend tell\nend tell`], { timeout: 3000 });
        }
      } else if (title) {
        // Activate + find/raise window + set bounds in one script
        const raiseResult = await execCommand("/usr/bin/osascript", ["-e", `tell application ${appJson} to activate
tell application "System Events"
tell process ${appJson}
set searchStr to ${JSON.stringify(title)}
set allWins to every window
repeat with w in allWins
set wName to name of w
if wName is not missing value then
ignoring case
if wName contains searchStr then
perform action "AXRaise" of w
${boundsBlock}
return wName
end if
end ignoring
end if
end repeat
set titles to ""
repeat with w in allWins
try
set wn to name of w
if wn is not missing value then set titles to titles & wn & (ASCII character 10)
end try
end repeat
return "NOTFOUND:" & titles
end tell
end tell`], { timeout: 5000 });
        if (raiseResult.exitCode !== 0) {
          return errorResult(`Failed to find window "${title}" in ${app}: ${raiseResult.stderr}`);
        }
        const output = raiseResult.stdout.trimEnd();
        if (output.startsWith("NOTFOUND:")) {
          const available = output.slice(9).split("\n").filter(l => l.length > 0);
          return errorResult(JSON.stringify({ error: `No window matching "${title}" in ${app}`, availableWindows: available }));
        }
      } else if (windowIndex) {
        // Activate + raise window + set bounds in one script
        const raiseResult = await execCommand("/usr/bin/osascript", ["-e",
          `tell application ${appJson} to activate\ntell application "System Events"\ntell process ${appJson}\nset w to window ${windowIndex}\nperform action "AXRaise" of w\n${boundsBlock}\nreturn name of w\nend tell\nend tell`
        ], { timeout: 5000 });
        if (raiseResult.exitCode !== 0) {
          return errorResult(`Failed to raise window ${windowIndex} of ${app}: ${raiseResult.stderr}`);
        }
      } else {
        // Default: activate + bounds in one script
        const script = boundsBlock
          ? `tell application ${appJson} to activate\ntell application "System Events"\ntell process ${appJson}\n${boundsBlock}\nend tell\nend tell`
          : `tell application ${appJson} to activate`;
        const activateResult = await execCommand("/usr/bin/osascript", ["-e", script], { timeout: 5000 });
        if (activateResult.exitCode !== 0) {
          return errorResult(`Failed to focus ${app}: ${activateResult.stderr}`);
        }
      }

      // Move window to target display if specified
      if (display) await moveWindowToDisplay(app, display);
      // Hide all other apps if requested
      if (hideOthers) {
        await execCommand("/usr/bin/osascript", ["-e",
          `tell application "System Events" to set visible of every process whose name is not ${appJson} to false`
        ], { timeout: 5000 });
      }

      // Parallelize: screenshot capture + window info read (both read-only after modifications)
      const [extra, winInfo] = await Promise.all([afterAction(wait, screenshot), getWindowInfo(app)]);
      const fwConfirmInfo = fwConfirmText !== undefined
        ? await pollAXConfirmText(fwConfirmText, { app: fwConfirmApp ?? app, timeoutMs: fwConfirmTextTimeout })
        : undefined;
      const fwConfirmGoneInfo = fwConfirmGoneText !== undefined
        ? await pollAXConfirmGoneText(fwConfirmGoneText, { app: fwConfirmApp ?? app, timeoutMs: fwConfirmGoneTextTimeout })
        : undefined;
      const info: Record<string, unknown> = {
        focused: app, ...winInfo,
        ...(hideOthers ? { hidOthers: true } : {}),
        ...(fwConfirmInfo ? { confirmText: fwConfirmInfo } : {}),
        ...(fwConfirmGoneInfo ? { confirmGoneText: fwConfirmGoneInfo } : {}),
      };
      return textResult(JSON.stringify(info), ...extra);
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
      if (allApps && appFilter) {
        return errorResult("Cannot combine allApps and app — app already filters to a single application.");
      }
      // Single JXA call to get all visible apps with window info (much faster than N+1 AppleScript calls)
      const appFilterStr = appFilter ? JSON.stringify(appFilter) : "null";
      const titleFilterStr = titleFilter ? JSON.stringify(titleFilter.toLowerCase()) : "null";
      const verboseStr = (verbose || titleFilter) ? "true" : "false";
      const allAppsStr = allApps ? "true" : "false";
      const script = `
ObjC.import('CoreGraphics');
ObjC.import('AppKit');
${jxaScreenBounds}
${jxaWindowDetail}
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
      o.windows = [];
      for (var j = 0; j < wins.length; j++) {
        var wi = _wdet(wins[j], j);
        if (!filterTitle || (wi.title && wi.title.toLowerCase().indexOf(filterTitle) >= 0)) {
          o.windows.push(wi);
        }
      }
      if (filterTitle && o.windows.length === 0) { delete o.windows; }
    } else if (wins.length > 0) {
      var wi = _wdet(wins[0], 0);
      if (wi.title) o.title = wi.title;
      if (wi.bounds) { o.bounds = wi.bounds; if (wi.display) o.display = wi.display; }
      if (wi.minimized) o.minimized = true;
      if (wi.fullscreen) o.fullscreen = true;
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
      // Parallelize: JXA window listing + screenshot (both read-only, independent)
      const [result, extra] = await Promise.all([
        execCommand("/usr/bin/osascript", ["-l", "JavaScript", "-e", script], { timeout: 10000 }),
        afterAction(undefined, screenshot),
      ]);
      if (result.exitCode !== 0) {
        return errorResult(`Failed to list windows: ${result.stderr}`);
      }
      return textResult(result.stdout.trim(), ...extra);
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
      // Validate mutually exclusive layout modes
      const layoutModes = [half && "half", third && "third", quarter && "quarter", maximize && "maximize"].filter(Boolean);
      if (layoutModes.length > 1) {
        return errorResult(`Cannot combine layout modes: ${layoutModes.join(", ")}. Use only one.`);
      }
      if (minimize !== undefined && fullscreen !== undefined) {
        return errorResult("Cannot combine minimize and fullscreen. Use only one.");
      }
      if (minimize !== undefined && (layoutModes.length > 0 || center || x !== undefined || y !== undefined || width !== undefined || height !== undefined || display)) {
        return errorResult("Cannot combine minimize with layout params (half/third/quarter/maximize/center/bounds/display) — minimize/restore is a standalone action.");
      }
      if (fullscreen !== undefined && (layoutModes.length > 0 || center || x !== undefined || y !== undefined || width !== undefined || height !== undefined || display)) {
        return errorResult("Cannot combine fullscreen with layout params (half/third/quarter/maximize/center/bounds/display) — fullscreen toggle is a standalone action.");
      }
      if (center && layoutModes.length > 0) {
        return errorResult(`Cannot combine center with ${layoutModes.join("/")} — layout modes position the window on one side; center would conflict.`);
      }
      if (layoutModes.length > 0 && (x !== undefined || y !== undefined || width !== undefined || height !== undefined)) {
        const coordsProvided = [x !== undefined && "x", y !== undefined && "y", width !== undefined && "width", height !== undefined && "height"].filter(Boolean);
        return errorResult(`Cannot combine ${layoutModes[0]} with ${coordsProvided.join("/")} — layout modes compute their own bounds (${layoutModes[0]} fills a screen region); manual coordinates would be silently overridden. Remove the manual coordinates, or remove the layout mode.`);
      }
      if (display !== undefined && layoutModes.length === 0 && !center) {
        return errorResult("display requires a layout mode — it controls which screen half/third/quarter/maximize/center uses. Without a layout mode, display has no effect. Add half/third/quarter/maximize/center, or move the window with focus_window(display:N) instead.");
      }
      // Minimize/restore
      if (minimize !== undefined) {
        const minScript = `tell application "System Events" to tell process ${JSON.stringify(app)} to set value of attribute "AXMinimized" of window ${winIdx} to ${minimize}`;
        const mr = await execCommand("/usr/bin/osascript", ["-e", minScript], { timeout: 5000 });
        if (mr.exitCode !== 0) {
          return errorResult(`Failed to ${minimize ? "minimize" : "restore"} ${app}: ${mr.stderr}`);
        }
        // Parallelize: screenshot + window info (both read-only after minimize/restore)
        const [extra, winInfo] = await Promise.all([afterAction(undefined, screenshot), getWindowInfo(app)]);
        return textResult(JSON.stringify({ [minimize ? "minimized" : "restored"]: app, ...winInfo }), ...extra);
      }
      // Toggle fullscreen
      if (fullscreen !== undefined) {
        const fsScript = `tell application "System Events" to tell process ${JSON.stringify(app)} to set value of attribute "AXFullScreen" of window ${winIdx} to ${fullscreen}`;
        const fr = await execCommand("/usr/bin/osascript", ["-e", fsScript], { timeout: 5000 });
        if (fr.exitCode !== 0) {
          return errorResult(`Failed to ${fullscreen ? "enter" : "exit"} fullscreen for ${app}: ${fr.stderr}`);
        }
        await new Promise(r => setTimeout(r, 500)); // fullscreen animation takes time
        // Parallelize: screenshot + window info (both read-only after fullscreen toggle)
        const [extra, winInfo] = await Promise.all([afterAction(undefined, screenshot), getWindowInfo(app)]);
        return textResult(JSON.stringify({ fullscreen, app, ...winInfo }), ...extra);
      }
      // Get current bounds + display info in parallel (both are independent osascript calls).
      // Use System Events / Accessibility for bounds reads too: application-level
      // `tell application ... to get bounds` can hang for Finder and non-scriptable apps.
      const appJson = JSON.stringify(app);
      const needsBounds = x === undefined || y === undefined || width === undefined || height === undefined;
      const needsScreen = half || third || quarter || maximize || center;
      const boundsScript = `
var se = Application('System Events');
var procs = se.applicationProcesses.whose({name: ${appJson}});
if (procs.length === 0) throw new Error('No running process named ' + ${appJson});
var p = procs[0];
var wins = p.windows();
if (wins.length < ${winIdx}) throw new Error('No window ${winIdx} for ' + ${appJson} + ' (windowCount=' + wins.length + ')');
var w = wins[${winIdx - 1}];
var pos = w.position();
var size = w.size();
JSON.stringify({x: pos[0], y: pos[1], width: size[0], height: size[1]});
`;
      const [boundsResult, screenInfo] = await Promise.all([
        needsBounds
          ? execCommand("/usr/bin/osascript", ["-l", "JavaScript", "-e", boundsScript], { timeout: 3000 })
          : Promise.resolve(null),
        needsScreen ? getDisplayVisibleArea(display ?? 1) : Promise.resolve(null),
      ]);
      let cx = x ?? 0, cy = y ?? 0, cw = width ?? 800, ch = height ?? 600;
      if (boundsResult) {
        if (boundsResult.exitCode !== 0) {
          return errorResult(`Failed to read current ${app} window bounds: ${(boundsResult.stderr || boundsResult.stdout).trim()}`);
        }
        try {
          const currentBounds = JSON.parse(boundsResult.stdout.trim());
          if (x === undefined) cx = currentBounds.x;
          if (y === undefined) cy = currentBounds.y;
          if (width === undefined) cw = currentBounds.width;
          if (height === undefined) ch = currentBounds.height;
        } catch {
          return errorResult(`Failed to parse current ${app} window bounds: ${boundsResult.stdout.trim()}`);
        }
      }
      if (x !== undefined) cx = x;
      if (y !== undefined) cy = y;
      if (width !== undefined) cw = width;
      if (height !== undefined) ch = height;
      // screenInfo.y is screen Y of visible area top (accounts for menu bar)
      const menuBarH = screenInfo ? Math.round(screenInfo.y) : 0;
      // Snap to half screen if requested
      if (half && screenInfo) {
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
        cx = third === "left" ? Math.round(screenInfo.x) : third === "center" ? Math.round(screenInfo.x + thirdW) : Math.round(screenInfo.x + thirdW * 2);
        cy = menuBarH;
        cw = thirdW;
        ch = Math.round(screenInfo.h);
      }
      // Snap to quarter of screen if requested (overrides half/third)
      if (quarter && screenInfo) {
        const halfW = Math.floor(screenInfo.w / 2);
        const halfH = Math.floor(screenInfo.h / 2);
        const isRight = quarter === "top-right" || quarter === "bottom-right";
        const isBottom = quarter === "bottom-left" || quarter === "bottom-right";
        cx = isRight ? Math.round(screenInfo.x + halfW) : Math.round(screenInfo.x);
        cy = isBottom ? menuBarH + halfH : menuBarH;
        cw = halfW;
        ch = halfH;
      }
      // Maximize to fill visible screen area
      if (maximize && screenInfo) {
        cx = Math.round(screenInfo.x);
        cy = menuBarH;
        cw = Math.round(screenInfo.w);
        ch = Math.round(screenInfo.h);
      }
      // Center on screen if requested (use visible frame like snap operations)
      if (center && !half && !third && !quarter && !maximize && screenInfo) {
        cx = Math.round(screenInfo.x + (screenInfo.w - cw) / 2);
        cy = Math.round(menuBarH + (screenInfo.h - ch) / 2);
      }
      // Use System Events / Accessibility for resizing instead of application-level JXA.
      // Many apps (including Finder in common states, Electron apps, and non-scriptable apps)
      // either do not expose a stable `Application(app).windows[n].bounds` setter or can hang
      // when it is touched. AX position/size is the same reliable window source used by
      // list_windows/focus_window and works across native apps for agent control.
      const jxaScript = `
var se = Application('System Events');
var procs = se.applicationProcesses.whose({name: ${appJson}});
if (procs.length === 0) throw new Error('No running process named ' + ${appJson});
var p = procs[0];
var wins = p.windows();
if (wins.length < ${winIdx}) throw new Error('No window ${winIdx} for ' + ${appJson} + ' (windowCount=' + wins.length + ')');
var w = wins[${winIdx - 1}];
w.position = [${cx}, ${cy}];
w.size = [${cw}, ${ch}];
var pos = w.position();
var size = w.size();
var o = { bounds: { x: pos[0], y: pos[1], width: size[0], height: size[1] } };
try { o.pid = p.unixId(); } catch(e) {}
try { o.bundleId = p.bundleIdentifier(); } catch(e) {}
try { o.title = w.name(); } catch(e) {}
try { o.windowCount = wins.length; } catch(e) {}
JSON.stringify(o);
`;
      const result = await execCommand("/usr/bin/osascript", ["-l", "JavaScript", "-e", jxaScript], {
        timeout: 5000,
      });
      if (result.exitCode !== 0) {
        return errorResult(`Failed to resize ${app} window: ${(result.stderr || result.stdout).trim()}`);
      }
      const extra = await afterAction(undefined, screenshot);
      let winInfo: Record<string, unknown> = {};
      try { winInfo = JSON.parse(result.stdout.trim()); } catch { /* use empty */ }
      const requested = { x: cx, y: cy, width: cw, height: ch };
      const actualBounds = winInfo.bounds as typeof requested | undefined;
      const constrained = actualBounds !== undefined && (
        actualBounds.x !== requested.x ||
        actualBounds.y !== requested.y ||
        actualBounds.width !== requested.width ||
        actualBounds.height !== requested.height
      );
      const constraintInfo = constrained ? {
        constrained: true,
        delta: {
          x: actualBounds.x - requested.x,
          y: actualBounds.y - requested.y,
          width: actualBounds.width - requested.width,
          height: actualBounds.height - requested.height,
        },
      } : {};
      return textResult(JSON.stringify({ resized: app, requested, ...constraintInfo, ...winInfo }), ...extra);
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
${jxaScreenBounds}
${jxaWindowDetail}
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
    for (var j = 0; j < wins.length; j++) { o.windows.push(_wdet(wins[j], j)); }
  } else if (wins.length > 0) {
    var wi = _wdet(wins[0], 0);
    if (wi.title) o.title = wi.title;
    if (wi.bounds) { o.bounds = wi.bounds; if (wi.display) o.display = wi.display; }
    if (wi.minimized) o.minimized = true;
    if (wi.fullscreen) o.fullscreen = true;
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
        return errorResult(`Failed to get frontmost app: ${result.stderr}`);
      }
      // Parallelize: clipboard read + afterAction (both independent reads)
      const [clipStr, extra] = await Promise.all([
        clipboard
          ? execCommand("/usr/bin/pbpaste", [], { timeout: 3000 }).then(clipR => {
              if (clipR.exitCode === 0) {
                const ct = clipR.stdout;
                return formatClipboard(ct);
              }
              return "";
            })
          : Promise.resolve(""),
        afterAction(undefined, screenshot),
      ]);
      return textResult(result.stdout.trim() + clipStr, ...extra);
    }
  );

}

