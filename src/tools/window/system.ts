import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { execCommand, activateApp, textResult, errorResult } from "../../utils/exec.js";
import { afterAction } from "../../utils/capture.js";
import { axRoleMap, buildAXProcessLine, resolveGroupPath } from "./ax-helpers.js";

// Local helpers for menu items

function buildListScript(processLine: string, menuPath: string[]): string {
  const topMenu = JSON.stringify(menuPath[0]);
  // Build the submenu navigation chain
  let menuRef = `menu ${topMenu} of menu bar 1`;
  for (let i = 1; i < menuPath.length; i++) {
    const name = JSON.stringify(menuPath[i]);
    menuRef = `menu ${name} of menu item ${name} of ${menuRef}`;
  }

  return `tell application "System Events"
${processLine}
tell process targetProc
set allItems to every menu item of ${menuRef}
set output to ""
set lb to ASCII character 10
repeat with mi in allItems
try
set miName to name of mi
if miName is missing value then
set output to output & "---" & lb
else
set miEnabled to enabled of mi
set hasSub to false
try
set subCount to count of (menu items of menu miName of mi)
if subCount > 0 then set hasSub to true
end try
set shortcut to ""
try
set accel to value of attribute "AXMenuItemCmdChar" of mi
if accel is not missing value and accel is not "" then
set mods to ""
try
set modVal to value of attribute "AXMenuItemCmdModifiers" of mi
if modVal is missing value then set modVal to 0
-- Bit flags: 0=Cmd, 1=Shift+Cmd, 2=Opt+Cmd, 4=Ctrl+Cmd
if modVal is 0 then
set mods to "Cmd+"
else if modVal is 1 then
set mods to "Shift+Cmd+"
else if modVal is 2 then
set mods to "Opt+Cmd+"
else if modVal is 4 then
set mods to "Ctrl+Cmd+"
else if modVal is 3 then
set mods to "Shift+Opt+Cmd+"
else if modVal is 5 then
set mods to "Shift+Ctrl+Cmd+"
else
set mods to "Cmd+"
end if
end try
set shortcut to " [" & mods & accel & "]"
end if
end try
set line_ to miName
if not miEnabled then set line_ to line_ & " (disabled)"
if hasSub then set line_ to line_ & " ▸"
set output to output & line_ & shortcut & lb
end if
end try
end repeat
return output
end tell
end tell`;
}

function buildClickScript(processLine: string, menuPath: string[]): string {
  const topMenu = JSON.stringify(menuPath[0]);
  // Build reference to the final menu item
  // menuPath[0] = top-level menu name (e.g. "File")
  // menuPath[1] = menu item in that menu (e.g. "Save")
  // menuPath[2+] = submenu items
  let ref = `menu item ${JSON.stringify(menuPath[menuPath.length - 1])}`;
  // Build from the deepest submenu back up
  for (let i = menuPath.length - 2; i >= 1; i--) {
    const name = JSON.stringify(menuPath[i]);
    ref = `${ref} of menu ${name} of menu item ${name}`;
  }
  ref = `${ref} of menu ${topMenu} of menu bar 1`;

  return `tell application "System Events"
${processLine}
tell process targetProc
set mi to ${ref}
-- Read shortcut before clicking
set shortcut to ""
try
set accel to value of attribute "AXMenuItemCmdChar" of mi
if accel is not missing value and accel is not "" then
set mods to ""
try
set modVal to value of attribute "AXMenuItemCmdModifiers" of mi
if modVal is missing value then set modVal to 0
if modVal is 0 then
set mods to "Cmd+"
else if modVal is 1 then
set mods to "Shift+Cmd+"
else if modVal is 2 then
set mods to "Opt+Cmd+"
else if modVal is 4 then
set mods to "Ctrl+Cmd+"
else
set mods to "Cmd+"
end if
end try
set shortcut to mods & accel
end if
end try
click mi
return shortcut
end tell
end tell`;
}

export function registerSystemTools(server: McpServer) {
  server.registerTool(
    "click_menu_item",
    {
      title: "Click Menu Item",
      description:
        "Click a native macOS menu bar item by path, or list available menu items. " +
        "Use menuPath like ['File', 'Save'] to click, or ['File'] with list:true to see available items. " +
        "Use list:true with empty menuPath [] to see all top-level menus (File, Edit, View, etc.). " +
        "Supports submenus: ['File', 'Open Recent', 'filename']. " +
        "Works with any native macOS app's menu bar via System Events Accessibility API.",
      inputSchema: z.object({
        app: z
          .string()
          .optional()
          .describe(
            "Application name (e.g. 'Finder', 'Safari'). If omitted, uses frontmost app."
          ),
        menuPath: z
          .array(z.string())
          .describe(
            "Menu path to click. First element is the top-level menu (e.g. 'File'), subsequent elements navigate submenus. Example: ['File', 'Save'] or ['Edit', 'Find', 'Find…']. Use empty array [] with list:true to see all top-level menus."
          ),
        list: z
          .boolean()
          .optional()
          .describe(
            "If true, list available items at this menu level instead of clicking. Use with empty menuPath [] to discover all top-level menus."
          ),
        shortcutOnly: z
          .boolean()
          .optional()
          .describe(
            "If true, read the keyboard shortcut for the menu item WITHOUT clicking it. Returns the shortcut (e.g. 'Cmd+S') so you can use press_key instead."
          ),
        search: z
          .string()
          .optional()
          .describe("Search for a menu item by name across ALL menus (case-insensitive substring). Returns the full path and clicks it. Overrides menuPath. Example: search:'Zoom' finds 'Window > Zoom' without knowing the menu."),
        timeout: z
          .number()
          .optional()
          .describe("Retry timeout in ms. If menu item not found, retries every 500ms until timeout. Useful after app activation when menus aren't ready yet."),
        wait: z
          .number()
          .optional()
          .describe("Milliseconds to wait after clicking."),
        screenshot: z
          .boolean()
          .optional()
          .describe("If true, capture a screenshot after the action."),
      }),
    },
    async ({ app, menuPath, list: listMode, shortcutOnly, search, timeout: retryTimeout, wait, screenshot }) => {
      // Activate target app to ensure menu bar is accessible
      const appWarn = await activateApp(app);
      if (app) await new Promise(r => setTimeout(r, 100));
      const processLine = app
        ? `set targetProc to ${JSON.stringify(app)}`
        : `set targetProc to name of first application process whose frontmost is true`;

      // Search mode: find menu item by text across all menus
      if (search) {
        const searchScript = `tell application "System Events"
${processLine}
tell process targetProc
set searchStr to ${JSON.stringify(search)}
set allMenuBarItems to every menu bar item of menu bar 1
set lb to ASCII character 10
repeat with mbi in allMenuBarItems
try
set menuName to name of mbi
set menuItems to every menu item of menu menuName of mbi
repeat with mi in menuItems
try
set miName to name of mi
if miName is not missing value then
ignoring case
if miName contains searchStr then
set shortcut to ""
try
set accel to value of attribute "AXMenuItemCmdChar" of mi
if accel is not missing value and accel is not "" then
set mods to ""
try
set modVal to value of attribute "AXMenuItemCmdModifiers" of mi
if modVal is missing value then set modVal to 0
if modVal is 0 then
set mods to "Cmd+"
else if modVal is 1 then
set mods to "Shift+Cmd+"
else if modVal is 2 then
set mods to "Opt+Cmd+"
else if modVal is 4 then
set mods to "Ctrl+Cmd+"
else
set mods to "Cmd+"
end if
end try
set shortcut to mods & accel
end if
end try
click mi
return menuName & lb & miName & lb & shortcut
end if
end ignoring
end if
end try
end repeat
end try
end repeat
return "NOT_FOUND"
end tell
end tell`;
        const searchResult = await execCommand("/usr/bin/osascript", ["-e", searchScript], { timeout: 10000 });
        if (searchResult.exitCode !== 0) {
          return errorResult(`Menu search failed: ${searchResult.stderr}${appWarn}`);
        }
        const output = searchResult.stdout.trimEnd();
        if (output === "NOT_FOUND") {
          const extra = await afterAction(undefined, screenshot);
          return errorResult(`No menu item matching "${search}" found`, ...extra);
        }
        const parts = output.split("\n");
        const foundMenu = parts[0];
        const foundItem = parts[1];
        const foundShortcut = parts[2] || "";
        const extra = await afterAction(wait, screenshot);
        const info: Record<string, unknown> = { clicked: foundItem, menu: foundMenu, path: [foundMenu, foundItem] };
        if (foundShortcut) info.shortcut = foundShortcut;
        return textResult(JSON.stringify(info), ...extra);
      }

      if (listMode) {
        // List top-level menus if menuPath is empty
        if (menuPath.length === 0) {
          const topScript = `tell application "System Events"
${processLine}
tell process targetProc
set allMenus to every menu bar item of menu bar 1
set output to ""
set lb to ASCII character 10
repeat with m in allMenus
try
set mName to name of m
if mName is not missing value then set output to output & mName & lb
end try
end repeat
return output
end tell
end tell`;
          const topResult = await execCommand("/usr/bin/osascript", ["-e", topScript], { timeout: 10000 });
          if (topResult.exitCode !== 0) {
            return errorResult(`Failed to list top-level menus: ${topResult.stderr}`);
          }
          return textResult(topResult.stdout.trimEnd());
        }
        // List mode: return items at the specified menu level
        const script = buildListScript(processLine, menuPath);
        const result = await execCommand("/usr/bin/osascript", ["-e", script], {
          timeout: 10000,
        });
        if (result.exitCode !== 0) {
          return errorResult(`Failed to list menu items: ${result.stderr}`);
        }
        return textResult(result.stdout.trimEnd());
      }

      // Shortcut-only mode: read shortcut without clicking
      if (shortcutOnly) {
        if (menuPath.length < 2) {
          return errorResult("menuPath needs at least 2 elements for shortcutOnly (e.g. ['File', 'Save']).");
        }
        // Build a script that reads the shortcut without clicking
        const topMenu = JSON.stringify(menuPath[0]);
        let ref = `menu item ${JSON.stringify(menuPath[menuPath.length - 1])}`;
        for (let i = menuPath.length - 2; i >= 1; i--) {
          const name = JSON.stringify(menuPath[i]);
          ref = `${ref} of menu ${name} of menu item ${name}`;
        }
        ref = `${ref} of menu ${topMenu} of menu bar 1`;
        const shortcutScript = `tell application "System Events"
${processLine}
tell process targetProc
set mi to ${ref}
set shortcut to ""
try
set accel to value of attribute "AXMenuItemCmdChar" of mi
if accel is not missing value and accel is not "" then
set mods to ""
try
set modVal to value of attribute "AXMenuItemCmdModifiers" of mi
if modVal is missing value then set modVal to 0
if modVal is 0 then
set mods to "Cmd+"
else if modVal is 1 then
set mods to "Shift+Cmd+"
else if modVal is 2 then
set mods to "Opt+Cmd+"
else if modVal is 4 then
set mods to "Ctrl+Cmd+"
else
set mods to "Cmd+"
end if
end try
set shortcut to mods & accel
end if
end try
set isEnabled to true
try
set isEnabled to enabled of mi
end try
return shortcut & "|" & (isEnabled as string)
end tell
end tell`;
        const scResult = await execCommand("/usr/bin/osascript", ["-e", shortcutScript], { timeout: 10000 });
        if (scResult.exitCode !== 0) {
          return errorResult(`Failed to read shortcut for [${menuPath.join(" > ")}]: ${scResult.stderr}`);
        }
        const [sc, en] = scResult.stdout.trim().split("|");
        const info: Record<string, unknown> = { menuItem: menuPath.join(" > ") };
        if (sc) info.shortcut = sc;
        else info.shortcut = null;
        if (en === "false") info.enabled = false;
        return textResult(JSON.stringify(info));
      }

      // Click mode: navigate and click the final item
      if (menuPath.length < 2) {
        return errorResult("menuPath needs at least 2 elements to click (e.g. ['File', 'Save']). Use list:true with 1 element to see available items.");
      }

      const script = buildClickScript(processLine, menuPath);
      const deadline = retryTimeout ? Date.now() + retryTimeout : 0;
      let result: { stdout: string; stderr: string; exitCode: number };
      while (true) {
        result = await execCommand("/usr/bin/osascript", ["-e", script], {
          timeout: 10000,
        });
        if (result.exitCode === 0) break;
        if (deadline && Date.now() < deadline) {
          await new Promise(r => setTimeout(r, 500));
          continue;
        }
        // Error diagnostics: list available items at the parent menu level
        let diagnostic = "";
        try {
          const parentPath = menuPath.slice(0, -1);
          const diagScript = buildListScript(processLine, parentPath);
          const diagResult = await execCommand(
            "/usr/bin/osascript",
            ["-e", diagScript],
            { timeout: 10000 }
          );
          if (diagResult.exitCode === 0 && diagResult.stdout.trim()) {
            const items = diagResult.stdout
              .trim()
              .split("\n")
              .filter((l: string) => l && l !== "---");
            diagnostic = `\n\nAvailable items in [${parentPath.join(" > ")}]:\n${items.join("\n")}`;
          }
        } catch {
          // Diagnostic failed — just show original error
        }
        return errorResult(`Failed to click menu item [${menuPath.join(" > ")}]: ${result.stderr}${diagnostic}${appWarn}`);
      }

      const extra = await afterAction(wait, screenshot);
      const shortcut = result.stdout.trim();
      const info: Record<string, string> = { clicked: menuPath.join(" > ") };
      if (shortcut) info.shortcut = shortcut;
      return textResult(JSON.stringify(info), ...extra);
    }
  );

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
      }),
    },
    async ({ query, index: resultIndex, delay, waitForApp, waitTimeout, noEnter, wait: waitMs, screenshot }) => {
      // Cmd+Space to open Spotlight
      const openResult = await execCommand("/usr/bin/osascript", [
        "-e", `tell application "System Events" to key code 49 using command down`,
      ], { timeout: 3000 });
      if (openResult.exitCode !== 0) {
        return errorResult(`Failed to open Spotlight: ${openResult.stderr}`);
      }

      // Wait for Spotlight to appear
      await new Promise(r => setTimeout(r, 300));

      // Type the search query
      const typeResult = await execCommand("/usr/bin/osascript", [
        "-e", `tell application "System Events" to keystroke ${JSON.stringify(query)}`,
      ], { timeout: 5000 });
      if (typeResult.exitCode !== 0) {
        return errorResult(`Failed to type in Spotlight: ${typeResult.stderr}`);
      }

      // Wait for search results to populate
      await new Promise(r => setTimeout(r, delay));

      if (noEnter) {
        // Just show results, don't press Enter
        const extra = await afterAction(waitMs, screenshot);
        return textResult(JSON.stringify({ spotlight: query, status: "showing results (noEnter)" }), ...extra);
      }

      // Navigate to Nth result if index > 0
      if (resultIndex && resultIndex > 0) {
        for (let i = 0; i < resultIndex; i++) {
          await execCommand("/usr/bin/osascript", [
            "-e", `tell application "System Events" to key code 125`,
          ], { timeout: 3000 });
          await new Promise(r => setTimeout(r, 50));
        }
      }

      // Press Enter to launch the selected result
      const enterResult = await execCommand("/usr/bin/osascript", [
        "-e", `tell application "System Events" to key code 36`,
      ], { timeout: 3000 });
      if (enterResult.exitCode !== 0) {
        return errorResult(`Failed to press Enter in Spotlight: ${enterResult.stderr}`);
      }

      // Wait for specific app to become frontmost
      if (waitForApp) {
        const appDeadline = Date.now() + (waitTimeout ?? 5000);
        while (Date.now() < appDeadline) {
          try {
            const checkScript = `var se=Application('System Events');se.applicationProcesses.whose({frontmost:true})[0].name()`;
            const checkR = await execCommand("/usr/bin/osascript", ["-l", "JavaScript", "-e", checkScript], { timeout: 2000 });
            if (checkR.exitCode === 0 && checkR.stdout.trim().toLowerCase().includes(waitForApp.toLowerCase())) break;
          } catch { /* continue */ }
          await new Promise(r => setTimeout(r, 300));
        }
      }
      const extra = await afterAction(waitMs, screenshot);
      // Report what app is now frontmost with window bounds (verifies Spotlight launched something)
      let info: Record<string, unknown> = { spotlight: query };
      try {
        const fmScript = `var se=Application('System Events');var p=se.applicationProcesses.whose({frontmost:true})[0];` +
          `var o={app:p.name()};try{o.pid=p.unixId()}catch(e){}` +
          `try{var w=p.windows[0];o.title=w.name();var pos=w.position();var sz=w.size();` +
          `o.bounds={x:pos[0],y:pos[1],width:sz[0],height:sz[1]}}catch(e){}JSON.stringify(o)`;
        const fmResult = await execCommand("/usr/bin/osascript", ["-l", "JavaScript", "-e", fmScript], { timeout: 3000 });
        if (fmResult.exitCode === 0) {
          const parsed = JSON.parse(fmResult.stdout.trim());
          if (parsed.app) info.frontmostApp = parsed.app;
          if (parsed.pid) info.pid = parsed.pid;
          if (parsed.title) info.windowTitle = parsed.title;
          if (parsed.bounds) info.bounds = parsed.bounds;
        }
      } catch { /* best-effort */ }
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
        "Use 'group' to scope search to a UI region (faster for complex apps).",
      inputSchema: z.object({
        text: z.string().describe("Text to search for in UI elements (case-insensitive substring match)"),
        texts: z.array(z.string()).optional()
          .describe("Alternative to 'text': wait for ANY of these texts to appear. Returns which text was found. Useful when expected state could be one of several options (e.g. ['Success', 'Error', 'Done'])."),
        app: z.string().optional().describe("App name to search in. Defaults to frontmost app."),
        role: z.enum(["text", "button", "input", "checkbox", "popup", "slider", "radio", "image", "menu", "link", "progress", "disclosure"]).optional()
          .describe("Filter by element role"),
        group: z.string().optional()
          .describe("Scope to UI group: 'toolbar', 'sidebar', 'content', or AX role like 'split group 1'. Use read_ui(group:'list') to discover groups."),
        window: z.number().int().min(1).optional()
          .describe("Window index (1-based). Defaults to 1 (frontmost). Use 2 for second window, etc."),
        exact: z.boolean().optional()
          .describe("If true, match text exactly (case-insensitive) instead of substring."),
        regex: z.boolean().optional()
          .describe("If true, text is treated as a regex pattern (case-insensitive). Overrides 'exact'. Use for complex matching like 'Save.*As' or '\\\\d+ items'."),
        index: z.number().int().min(0).optional()
          .describe("Wait for at least (index+1) matching elements. Default 0 (wait for first match). Use index:2 to wait for 3+ matches."),
        value: z.string().optional()
          .describe("Wait for element to have this specific value. For checkboxes: '1' (checked) or '0' (unchecked). For sliders/popups: the value string."),
        timeout: z.number().optional().default(5000).describe("Max wait time in ms (default 5000)"),
        gone: z.boolean().optional().describe("If true, wait for the element to DISAPPEAR instead of appear"),
        pollInterval: z.number().int().min(100).max(5000).optional()
          .describe("Polling interval in ms between AX tree checks. Default 500ms. Use 100-200ms for fast UI transitions, 1000-2000ms for slow operations to reduce CPU."),
        enabled: z.boolean().optional()
          .describe("If true, wait for element to be enabled (not just present). Useful for buttons that become enabled after form completion. If false, wait for element to become disabled."),
        clickAfter: z.boolean().optional()
          .describe("If true, automatically click the element center after finding it. Combines wait + click into one call. Only works when element has position/size."),
        notify: z.boolean().optional()
          .describe("If true, send a macOS notification when element is found (or times out). Useful for long waits."),
        screenshot: z.boolean().optional().describe("If true, capture a screenshot after finding (or confirming gone)."),
      }),
    },
    async ({ text, texts, app, role, group, window: windowIndex, exact, regex: regexMatch, index: matchIndex, value: expectedValue, timeout: timeoutMs, gone, enabled: enabledFilter, clickAfter, pollInterval, notify, screenshot }) => {
      const processName = app || "";
      const deadline = Date.now() + timeoutMs;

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
        ? `set allowedRoles to {${axRoleMap[roleFilter].map(r => `"${r}"`).join(", ")}}
if allowedRoles does not contain (role of el as string) then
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
set skip to false
${roleCheck}
if not skip then
set elText to ""
try
set elText to value of el as string
end try
if elText is "" or elText is missing value then
try
set elText to title of el as string
end try
end if
if elText is "" or elText is missing value then
try
set elText to description of el as string
end try
end if
if elText is not "" and elText is not missing value then
set r to role of el as string
set posStr to ""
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
end try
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

      const script = regexMatch ? "" : `tell application "System Events"
${appTarget}
tell process targetProc
set w to window ${winIdx}
set allEls to entire contents of ${waitScope}
${searchInit}
set dlm to ASCII character 9
set matchIdx to 0
repeat with el in allEls
try
set skip to false
${roleCheck}
if not skip then
set elText to ""
try
set elText to value of el as string
end try
if elText is "" or elText is missing value then
try
set elText to title of el as string
end try
end if
if elText is "" or elText is missing value then
try
set elText to description of el as string
end try
end if
if elText is not "" and elText is not missing value then
ignoring case
if ${matchCondition} then
if matchIdx is ${targetIdx} then
${expectedValue ? `set checkVal to ""
try
set checkVal to value of el as string
end try
if checkVal is not ${JSON.stringify(expectedValue)} then
set matchIdx to matchIdx + 1
else` : ""}
set r to role of el as string
set posStr to ""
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
end try
return "FOUND" & dlm & elText & dlm & r & posStr & dlm & elVal & dlm & elEn
${expectedValue ? "end if" : ""}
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
      function regexParseBulk(bulkOutput: string): string {
        const lines = bulkOutput.trimEnd().split("\n").filter(l => l);
        let matchIdx = 0;
        for (const line of lines) {
          const parts = line.split("\t");
          const elText = parts[0] || "";
          if (!re!.test(elText)) continue;
          // Check value filter
          if (expectedValue) {
            const valIdx = parts.length >= 7 ? 7 : 3;
            if ((parts[valIdx] || "") !== expectedValue) continue;
          }
          if (matchIdx === targetIdx) {
            return "FOUND\t" + line;
          }
          matchIdx++;
        }
        return "NOTFOUND";
      }

      while (true) {
        const activeScript = regexMatch ? bulkScript : script;
        const result = await execCommand("/usr/bin/osascript", ["-e", activeScript], { timeout: 10000 });
        let output = result.stdout.trimEnd();

        // For regex mode, parse bulk output and find matching element
        if (regexMatch && result.exitCode === 0 && output !== "EMPTY") {
          output = regexParseBulk(output);
        } else if (regexMatch && (result.exitCode !== 0 || output === "EMPTY")) {
          output = "NOTFOUND";
        }

        if (gone) {
          // Wait for element to disappear
          if (output === "NOTFOUND" || result.exitCode !== 0) {
            if (notify) {
              await execCommand("/usr/bin/osascript", ["-e",
                `display notification "Gone: ${text.replace(/"/g, '\\"')}" with title "wait_for_ui"`
              ], { timeout: 3000 }).catch(() => {});
            }
            const extra = await afterAction(undefined, screenshot);
            return textResult(`Element "${text}" is gone${app ? ` from ${app}` : ""}`, ...extra);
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
            const info: Record<string, unknown> = { found: foundText, role: foundRole };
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
              info.center = { x: ex + Math.floor(ew / 2), y: ey + Math.floor(eh / 2) };
            }
            // Value field (after coords)
            const valIdx = parts.length >= 7 ? 7 : 3;
            const rawVal = parts[valIdx] || "";
            if (rawVal !== "") {
              if (["AXCheckBox", "AXRadioButton", "AXDisclosureTriangle"].includes(foundRole)) {
                info.checked = rawVal === "1";
              } else if (foundRole === "AXSlider") {
                const num = parseFloat(rawVal);
                info.value = isNaN(num) ? rawVal : num;
              } else if (foundRole !== "AXStaticText") {
                info.value = rawVal;
              }
            }
            // Click element center if requested
            if (clickAfter && info.center) {
              const c = info.center as { x: number; y: number };
              await execCommand("cliclick", [`c:${c.x},${c.y}`]);
              info.clicked = true;
            }
            if (notify) {
              await execCommand("/usr/bin/osascript", ["-e",
                `display notification "Found: ${foundText.replace(/"/g, '\\"')}" with title "wait_for_ui"`
              ], { timeout: 3000 }).catch(() => {});
            }
            const extra = await afterAction(undefined, screenshot);
            return textResult(JSON.stringify(info), ...extra);
          }
        }

        if (Date.now() >= deadline) {
          const action = gone ? "disappear" : "appear";
          if (notify) {
            await execCommand("/usr/bin/osascript", ["-e",
              `display notification "Timed out waiting for: ${text.replace(/"/g, '\\"')}" with title "wait_for_ui"`
            ], { timeout: 3000 }).catch(() => {});
          }
          const timeoutExtra = screenshot ? await afterAction(undefined, true) : [];
          return errorResult(`Timed out after ${timeoutMs}ms waiting for "${text}" to ${action}${app ? ` in ${app}` : ""}${role ? ` (role: ${role})` : ""}`, ...timeoutExtra);
        }

        await new Promise(r => setTimeout(r, pollInterval ?? 500));
      }
    }
  );
}
