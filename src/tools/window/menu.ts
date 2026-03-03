import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { execCommand, activateApp, textResult, errorResult } from "../../utils/exec.js";
import { afterAction, captureScreenHash } from "../../utils/capture.js";
import { buildAXFindScript, buildAXProcessLine } from "./ax-helpers.js";

// Session-level shortcut cache — menu shortcuts don't change during a session, so shortcutOnly calls are cached forever
const _shortcutCache = new Map<string, { shortcut: string | null; enabled: boolean }>();
function shortcutCacheKey(app: string | undefined, menuPath: string[]): string {
  return `${(app ?? "").toLowerCase()}|${menuPath.map(s => s.toLowerCase()).join(">")}`;
}

// Wrap AppleScript body in tell System Events + tell process targetProc
function wrapTellProcess(processLine: string, body: string): string {
  return `tell application "System Events"\n${processLine}\ntell process targetProc\n${body}\nend tell\nend tell`;
}

// Shared AppleScript block to read keyboard shortcut from a menu item (variable `mi`).
// Sets `shortcut` to e.g. "Cmd+S" or "" if none. Handles all modifier bit flags.
const axReadShortcutAS = `set shortcut to ""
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
else if modVal is 3 then
set mods to "Shift+Opt+Cmd+"
else if modVal is 4 then
set mods to "Ctrl+Cmd+"
else if modVal is 5 then
set mods to "Shift+Ctrl+Cmd+"
else
set mods to "Cmd+"
end if
end try
set shortcut to mods & accel
end if
end try`;

// Like axReadShortcutAS but uses a different variable name instead of `mi`
function readShortcutForVar(varName: string): string {
  return axReadShortcutAS.replace(/\bof mi\b/g, `of ${varName}`);
}

function buildListScript(processLine: string, menuPath: string[]): string {
  const topMenu = JSON.stringify(menuPath[0]);
  // Build the submenu navigation chain
  let menuRef = `menu ${topMenu} of menu bar 1`;
  for (let i = 1; i < menuPath.length; i++) {
    const name = JSON.stringify(menuPath[i]);
    menuRef = `menu ${name} of menu item ${name} of ${menuRef}`;
  }

  return wrapTellProcess(processLine, `set allItems to every menu item of ${menuRef}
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
${axReadShortcutAS}
if shortcut is not "" then set shortcut to " [" & shortcut & "]"
set line_ to miName
if not miEnabled then set line_ to line_ & " (disabled)"
if hasSub then set line_ to line_ & " ▸"
set output to output & line_ & shortcut & lb
end if
end try
end repeat
return output`);
}

// Build AppleScript reference to a specific menu item by path.
// Returns e.g. "menu item \"Save\" of menu \"File\" of menu bar 1"
function buildMenuItemRef(menuPath: string[]): string {
  const topMenu = JSON.stringify(menuPath[0]);
  let ref = `menu item ${JSON.stringify(menuPath[menuPath.length - 1])}`;
  for (let i = menuPath.length - 2; i >= 1; i--) {
    const name = JSON.stringify(menuPath[i]);
    ref = `${ref} of menu ${name} of menu item ${name}`;
  }
  return `${ref} of menu ${topMenu} of menu bar 1`;
}

function buildClickScript(processLine: string, menuPath: string[]): string {
  const ref = buildMenuItemRef(menuPath);

  return wrapTellProcess(processLine, `set mi to ${ref}
${axReadShortcutAS}
click mi
return shortcut`);
}

export function registerMenuTools(server: McpServer) {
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
        allShortcuts: z
          .boolean()
          .optional()
          .describe(
            "If true, scan ALL menus and return every keyboard shortcut as a JSON array [{menu, path, item, shortcut}]. " +
            "Ignores menuPath. Use app param to scan a specific app's menus. " +
            "Useful for discovering all available shortcuts without knowing menu structure."
          ),
        confirmText: z.string().optional()
          .describe("After clicking, poll the AX tree until this text APPEARS — confirms the action triggered the expected response (e.g. a dialog, new panel, status change). Returns {confirmed:bool, confirmedAfterMs:N}. Only applies to click mode."),
        confirmTextTimeout: z.number().optional()
          .describe("Timeout in ms for confirmText polling (default 3000ms)."),
        confirmGoneText: z.string().optional()
          .describe("After clicking, poll the AX tree until this text DISAPPEARS — confirms the click dismissed/cleared a UI element. Inverse of confirmText. Returns {confirmGone:bool, confirmGoneAfterMs?:N}. Only applies to click mode."),
        confirmGoneTextTimeout: z.number().optional()
          .describe("Timeout in ms for confirmGoneText polling (default 3000ms)."),
        verifyChange: z.boolean().optional()
          .describe("If true, captures a screen hash before and after clicking the menu item to detect whether the UI changed. Returns screenChanged:bool. Adds ~400ms overhead. Only applies to click mode."),
      }),
    },
    async ({ app, menuPath, list: listMode, shortcutOnly, search, timeout: retryTimeout, wait, screenshot, allShortcuts, confirmText, confirmTextTimeout, confirmGoneText, confirmGoneTextTimeout, verifyChange }) => {
      // Validate mutually exclusive modes
      const modes = [search && "search", listMode && "list", shortcutOnly && "shortcutOnly", allShortcuts && "allShortcuts"].filter(Boolean);
      if (modes.length > 1) {
        return errorResult(`Cannot combine ${modes.join(" and ")} — they are mutually exclusive modes.`);
      }
      if (retryTimeout && (search || listMode || shortcutOnly || allShortcuts)) {
        const mode = search ? "search" : listMode ? "list" : shortcutOnly ? "shortcutOnly" : "allShortcuts";
        return errorResult(`timeout only applies to click mode — it retries when the menu item is not found yet. In '${mode}' mode, the menu is read once without retrying.`);
      }
      if (verifyChange && (listMode || shortcutOnly || allShortcuts)) {
        const mode = listMode ? "list" : shortcutOnly ? "shortcutOnly" : "allShortcuts";
        return errorResult(`verifyChange only applies to click mode — in '${mode}' mode no UI change occurs.`);
      }
      if (confirmGoneText !== undefined && (listMode || shortcutOnly || allShortcuts)) {
        const mode = listMode ? "list" : shortcutOnly ? "shortcutOnly" : "allShortcuts";
        return errorResult(`confirmGoneText only applies to click mode — in '${mode}' mode no UI change occurs.`);
      }
      if (confirmGoneTextTimeout !== undefined && confirmGoneText === undefined) {
        return errorResult("confirmGoneTextTimeout requires confirmGoneText — provide the text to wait for disappearance after clicking.");
      }
      if (search && menuPath.length > 0) {
        return errorResult("Cannot combine search with a non-empty menuPath — search finds the item across all menus and ignores menuPath. Either use search alone, or use menuPath alone if you know the exact path.");
      }
      if (allShortcuts && menuPath.length > 0) {
        return errorResult("allShortcuts scans all menus and ignores menuPath. Either use allShortcuts alone (omit menuPath or use []), or remove allShortcuts to use menuPath.");
      }

      // Activate target app to ensure menu bar is accessible
      const appWarn = await activateApp(app);
      if (app) await new Promise(r => setTimeout(r, 100));
      const processLine = app
        ? `set targetProc to ${JSON.stringify(app)}`
        : `set targetProc to name of first application process whose frontmost is true`;

      // Search mode: find menu item by text across all menus (up to 2 levels of submenus)
      if (search) {
        const searchScript = wrapTellProcess(processLine, `set searchStr to ${JSON.stringify(search)}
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
${axReadShortcutAS}
click mi
return menuName & lb & miName & lb & shortcut
end if
end ignoring
-- Check one level of submenus
try
set subItems to every menu item of menu miName of mi
repeat with smi in subItems
try
set smiName to name of smi
if smiName is not missing value then
ignoring case
if smiName contains searchStr then
${axReadShortcutAS}
click smi
return "SUB" & lb & menuName & lb & miName & lb & smiName & lb & shortcut
end if
end ignoring
-- Check two levels of submenus
try
set subSubItems to every menu item of menu smiName of smi
repeat with ssmi in subSubItems
try
set ssmiName to name of ssmi
if ssmiName is not missing value then
ignoring case
if ssmiName contains searchStr then
${axReadShortcutAS}
click ssmi
return "SUB2" & lb & menuName & lb & miName & lb & smiName & lb & ssmiName & lb & shortcut
end if
end ignoring
end if
end try
end repeat
end try
end if
end try
end repeat
end try
end if
end try
end repeat
end try
end repeat
return "NOT_FOUND"`);
        const searchResult = await execCommand("/usr/bin/osascript", ["-e", searchScript], { timeout: 15000 });
        if (searchResult.exitCode !== 0) {
          return errorResult(`Menu search failed: ${searchResult.stderr}${appWarn}`);
        }
        const output = searchResult.stdout.trimEnd();
        if (output === "NOT_FOUND") {
          const extra = await afterAction(undefined, screenshot);
          return errorResult(`No menu item matching "${search}" found`, ...extra);
        }
        const parts = output.split("\n");
        // SUB2: "SUB2\nmenuName\nlevel1\nlevel2\nclickedItem\nshortcut"
        // SUB:  "SUB\nmenuName\nparentItem\nclickedItem\nshortcut"
        // Top:  "menuName\nclickedItem\nshortcut"
        const isSub2 = parts[0] === "SUB2";
        const isSubmenu = parts[0] === "SUB";
        const path = isSub2 ? [parts[1], parts[2], parts[3], parts[4]] :
                     isSubmenu ? [parts[1], parts[2], parts[3]] : [parts[0], parts[1]];
        const foundShortcut = isSub2 ? (parts[5] || "") : isSubmenu ? (parts[4] || "") : (parts[2] || "");
        const extra = await afterAction(wait, screenshot);
        const info: Record<string, unknown> = { clicked: path[path.length - 1], menu: path[0], path };
        if (foundShortcut) info.shortcut = foundShortcut;
        return textResult(JSON.stringify(info), ...extra);
      }

      if (listMode) {
        // List top-level menus if menuPath is empty
        if (menuPath.length === 0) {
          const topScript = wrapTellProcess(processLine, `set allMenus to every menu bar item of menu bar 1
set output to ""
set lb to ASCII character 10
repeat with m in allMenus
try
set mName to name of m
if mName is not missing value then set output to output & mName & lb
end try
end repeat
return output`);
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

      // Shortcut-only mode: read shortcut without clicking (cached for session — shortcuts don't change)
      if (shortcutOnly) {
        if (menuPath.length < 2) {
          return errorResult("menuPath needs at least 2 elements for shortcutOnly (e.g. ['File', 'Save']).");
        }
        const ck = shortcutCacheKey(app, menuPath);
        const cached = _shortcutCache.get(ck);
        if (cached) {
          const info: Record<string, unknown> = { menuItem: menuPath.join(" > "), cached: true };
          if (cached.shortcut) info.shortcut = cached.shortcut; else info.shortcut = null;
          if (!cached.enabled) info.enabled = false;
          return textResult(JSON.stringify(info));
        }
        const ref = buildMenuItemRef(menuPath);
        const shortcutScript = wrapTellProcess(processLine, `set mi to ${ref}
${axReadShortcutAS}
set isEnabled to true
try
set isEnabled to enabled of mi
end try
return shortcut & "|" & (isEnabled as string)`);
        const scResult = await execCommand("/usr/bin/osascript", ["-e", shortcutScript], { timeout: 10000 });
        if (scResult.exitCode !== 0) {
          return errorResult(`Failed to read shortcut for [${menuPath.join(" > ")}]: ${scResult.stderr}`);
        }
        const [sc, en] = scResult.stdout.trim().split("|");
        const entry = { shortcut: sc || null, enabled: en !== "false" };
        _shortcutCache.set(ck, entry);
        const info: Record<string, unknown> = { menuItem: menuPath.join(" > ") };
        if (entry.shortcut) info.shortcut = entry.shortcut; else info.shortcut = null;
        if (!entry.enabled) info.enabled = false;
        return textResult(JSON.stringify(info));
      }

      // allShortcuts mode: scan all menus and collect every item that has a keyboard shortcut
      if (allShortcuts) {
        const allShortcutsScript = wrapTellProcess(processLine, `set output to ""
set lb to ASCII character 10
set allMBItems to every menu bar item of menu bar 1
repeat with mbi in allMBItems
try
set mn to name of mbi
if mn is not missing value then
set l1s to every menu item of menu mn of mbi
repeat with l1 in l1s
try
set n1 to name of l1
if n1 is not missing value then
${readShortcutForVar("l1")}
if shortcut is not "" then
set output to output & mn & "|" & n1 & "|" & shortcut & lb
end if
try
set l2s to every menu item of menu n1 of l1
repeat with l2 in l2s
try
set n2 to name of l2
if n2 is not missing value then
${readShortcutForVar("l2")}
if shortcut is not "" then
set output to output & mn & "|" & n1 & "|" & n2 & "|" & shortcut & lb
end if
end if
end try
end repeat
end try
end if
end try
end repeat
end if
end try
end repeat
return output`);
        const asResult = await execCommand("/usr/bin/osascript", ["-e", allShortcutsScript], { timeout: 30000 });
        if (asResult.exitCode !== 0) {
          return errorResult(`Failed to scan menu shortcuts: ${asResult.stderr}${appWarn}`);
        }
        const lines = asResult.stdout.split("\n").filter(l => l.trim());
        const shortcuts = lines.map(l => {
          const parts = l.split("|");
          const sc = parts[parts.length - 1];
          const menuName = parts[0];
          const items = parts.slice(1, -1);
          return { menu: menuName, path: [menuName, ...items], item: items[items.length - 1], shortcut: sc };
        });
        return textResult(JSON.stringify(shortcuts));
      }

      // Click mode: navigate and click the final item
      if (menuPath.length < 2) {
        return errorResult("menuPath needs at least 2 elements to click (e.g. ['File', 'Save']). Use list:true with 1 element to see available items.");
      }

      const menuBeforeHash = verifyChange ? await captureScreenHash() : "";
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
        const extra = await afterAction(undefined, screenshot);
        return errorResult(`Failed to click menu item [${menuPath.join(" > ")}]: ${result.stderr}${diagnostic}${appWarn}`, ...extra);
      }

      // confirmText: poll AX tree until specified text appears (post-click verification)
      let confirmInfo: { confirmed: boolean; confirmedAfterMs?: number; confirmedText?: string; confirmedAt?: { cx: number; cy: number } } | undefined;
      if (confirmText !== undefined) {
        const confirmScript = buildAXFindScript({
          processLine: buildAXProcessLine(app),
          text: confirmText, mode: "click",
        });
        const confirmDeadline = Date.now() + (confirmTextTimeout ?? 3000);
        const confirmMs = Date.now();
        while (Date.now() < confirmDeadline) {
          await new Promise(r => setTimeout(r, 300));
          const cr = await execCommand("/usr/bin/osascript", ["-e", confirmScript], { timeout: 5000 });
          if (cr.exitCode === 0 && cr.stdout.trimEnd().startsWith("FOUND")) {
            const cLines = cr.stdout.trimEnd().split("\n");
            const cCx = cLines.length >= 3 ? parseInt(cLines[2], 10) : NaN;
            const cCy = cLines.length >= 4 ? parseInt(cLines[3], 10) : NaN;
            confirmInfo = {
              confirmed: true, confirmedAfterMs: Date.now() - confirmMs, confirmedText: cLines[1] || confirmText,
              ...(!isNaN(cCx) && !isNaN(cCy) ? { confirmedAt: { cx: cCx, cy: cCy } } : {}),
            };
            break;
          }
        }
        if (!confirmInfo) confirmInfo = { confirmed: false };
      }

      // confirmGoneText: poll AX tree until specified text disappears (post-click verification)
      let confirmGoneInfo: { confirmGone: boolean; confirmGoneAfterMs?: number } | undefined;
      if (confirmGoneText !== undefined) {
        const confirmGoneScript = buildAXFindScript({
          processLine: buildAXProcessLine(app),
          text: confirmGoneText, mode: "click",
        });
        const confirmGoneDeadline = Date.now() + (confirmGoneTextTimeout ?? 3000);
        const confirmGoneMs = Date.now();
        while (Date.now() < confirmGoneDeadline) {
          await new Promise(r => setTimeout(r, 300));
          const cgr = await execCommand("/usr/bin/osascript", ["-e", confirmGoneScript], { timeout: 5000 });
          if (cgr.exitCode !== 0 || !cgr.stdout.trimEnd().startsWith("FOUND")) {
            confirmGoneInfo = { confirmGone: true, confirmGoneAfterMs: Date.now() - confirmGoneMs };
            break;
          }
        }
        if (!confirmGoneInfo) confirmGoneInfo = { confirmGone: false };
      }

      const extra = await afterAction(wait, screenshot);
      const shortcut = result.stdout.trim();
      const info: Record<string, unknown> = { clicked: menuPath.join(" > ") };
      if (shortcut) info.shortcut = shortcut;
      if (confirmInfo) info.confirmText = confirmInfo;
      if (confirmGoneInfo) info.confirmGoneText = confirmGoneInfo;
      if (verifyChange && menuBeforeHash) {
        await new Promise(r => setTimeout(r, 300));
        const afterHash = await captureScreenHash();
        info.screenChanged = afterHash !== "" && afterHash !== menuBeforeHash;
      }
      return textResult(JSON.stringify(info), ...extra);
    }
  );
}
