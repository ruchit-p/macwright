import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { execCommand } from "../utils/exec.js";
import { afterAction } from "../utils/capture.js";

export function registerWindowTools(server: McpServer) {
  server.registerTool(
    "open_app",
    {
      title: "Open Application",
      description:
        "Launch or activate a macOS application by name. If already running, it will be brought to the foreground.",
      inputSchema: z.object({
        name: z
          .string()
          .describe(
            "Application name (e.g. 'Safari', 'Terminal', 'Visual Studio Code')"
          ),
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
    async ({ name, wait, screenshot }) => {
      const result = await execCommand("/usr/bin/open", ["-a", name]);
      if (result.exitCode !== 0) {
        return {
          content: [
            { type: "text", text: `Failed to open ${name}: ${result.stderr}` },
          ],
          isError: true,
        };
      }
      const extra = await afterAction(wait, screenshot);
      return {
        content: [{ type: "text", text: `Opened application: ${name}` }, ...extra],
      };
    }
  );

  server.registerTool(
    "focus_window",
    {
      title: "Focus Window",
      description:
        "Bring a specific application's window to the front and give it focus. Note: this focuses the app window but does NOT focus a specific text input field. After focus_window, use click() on a text field before type_text() to ensure keystrokes go to the right input.",
      inputSchema: z.object({
        app: z
          .string()
          .describe("Application name to focus (e.g. 'Safari', 'Finder')"),
        wait: z
          .number()
          .optional()
          .describe("Milliseconds to wait after focusing. Useful for letting the window animate into place."),
        screenshot: z
          .boolean()
          .optional()
          .describe("If true, capture a screenshot after focusing and include it in the response."),
      }),
    },
    async ({ app, wait, screenshot }) => {
      const script = `tell application ${JSON.stringify(app)} to activate`;
      const result = await execCommand("/usr/bin/osascript", ["-e", script]);
      if (result.exitCode !== 0) {
        return {
          content: [
            { type: "text", text: `Failed to focus ${app}: ${result.stderr}` },
          ],
          isError: true,
        };
      }
      const extra = await afterAction(wait, screenshot);
      return {
        content: [{ type: "text", text: `Focused: ${app}` }, ...extra],
      };
    }
  );

  server.registerTool(
    "list_windows",
    {
      title: "List Windows",
      description:
        "List all visible applications with window titles and bounds where available. Returns JSON array of {app, title?, bounds?}. Titles show current document, URL, etc.",
      inputSchema: z.object({}),
    },
    async () => {
      // Single JXA call to get all visible apps with window info (much faster than N+1 AppleScript calls)
      const script = `
ObjC.import('CoreGraphics');
var se = Application('System Events');
var procs = se.applicationProcesses.whose({visible: true});
var result = [];
for (var i = 0; i < procs.length; i++) {
  var p = procs[i];
  var o = {app: p.name()};
  try {
    var wins = p.windows();
    if (wins.length > 0) {
      var w = wins[0];
      try { o.title = w.name(); } catch(e) {}
      try {
        var pos = w.position();
        var sz = w.size();
        o.bounds = {x: pos[0], y: pos[1], width: sz[0], height: sz[1]};
      } catch(e) {}
    }
  } catch(e) {}
  result.push(o);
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

      return {
        content: [{ type: "text", text: result.stdout.trim() }],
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
        x: z.number().describe("Left edge X coordinate in screen pixels"),
        y: z.number().describe("Top edge Y coordinate in screen pixels"),
        width: z.number().describe("Window width in pixels"),
        height: z.number().describe("Window height in pixels"),
        screenshot: z
          .boolean()
          .optional()
          .describe("If true, capture a screenshot after resizing."),
      }),
    },
    async ({ app, x, y, width, height, screenshot }) => {
      const right = x + width;
      const bottom = y + height;
      const script = `tell application ${JSON.stringify(app)} to set bounds of window 1 to {${x}, ${y}, ${right}, ${bottom}}`;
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
      return {
        content: [
          {
            type: "text",
            text: `Resized ${app} window to x=${x}, y=${y}, ${width}x${height}`,
          },
          ...extra,
        ],
      };
    }
  );

  server.registerTool(
    "read_ui",
    {
      title: "Read UI Elements",
      description:
        "Read text content from a native macOS app's UI via Accessibility API. Uses 'entire contents' for fast bulk traversal. " +
        "Returns labels (T), buttons (B), text fields (I), checkboxes (C), popups (P), and sliders (S) with their text/value. " +
        "Great for reading native app state without screenshots or slow OCR. Requires Accessibility permissions. " +
        "Use 'role' filter to narrow results (e.g. 'button', 'text', 'input', 'checkbox', 'popup'). " +
        "Use 'text' filter for case-insensitive substring match on element text.",
      inputSchema: z.object({
        app: z.string().optional().describe("App name (e.g. 'Finder', 'System Settings'). If omitted, uses frontmost app."),
        role: z.string().optional()
          .describe("Filter by role: 'text' (labels), 'button', 'input' (text fields), 'checkbox', 'popup', 'slider'"),
        text: z.string().optional()
          .describe("Filter elements by text (case-insensitive substring match)"),
      }),
    },
    async ({ app, role: roleFilter, text: textFilter }) => {
      // Determine which process to target
      const processName = app || "";
      const processLine = app
        ? `tell process ${JSON.stringify(app)}`
        : `set fp to name of first application process whose frontmost is true\ntell process fp`;

      // Use AppleScript with `entire contents` — much faster than JXA per-element IPC
      const script = `tell application "System Events"
${processLine}
set appName to name
set wTitle to ""
try
set wTitle to name of window 1
end try
set allEls to entire contents of window 1
set elCount to count of allEls
set output to ""
set lb to ASCII character 10
set dlm to ASCII character 9
repeat with el in allEls
try
set r to role of el
if r is "AXStaticText" then
set v to value of el
if v is not missing value and (length of v) > 0 then
set output to output & "T" & dlm & v & lb
end if
else if r is "AXButton" then
set t to title of el
if t is not missing value and (length of t) > 0 then
set output to output & "B" & dlm & t & lb
end if
else if r is "AXCheckBox" then
set t to title of el
if t is not missing value then
set v to value of el
set output to output & "C" & dlm & t & dlm & (v as string) & lb
end if
else if r is "AXTextField" or r is "AXTextArea" then
set v to value of el
if v is not missing value then
set output to output & "I" & dlm & v & lb
end if
else if r is "AXPopUpButton" or r is "AXComboBox" then
set v to value of el
if v is not missing value and (length of (v as string)) > 0 then
set output to output & "P" & dlm & (v as string) & lb
end if
else if r is "AXSlider" then
set v to value of el
if v is not missing value then
set output to output & "S" & dlm & (v as string) & lb
end if
else if r is "AXRadioButton" then
set t to title of el
if t is not missing value then
set v to value of el
set output to output & "R" & dlm & t & dlm & (v as string) & lb
end if
end if
end try
end repeat
return appName & dlm & wTitle & dlm & (elCount as string) & lb & output
end tell
end tell`;

      const result = await execCommand("/usr/bin/osascript", ["-e", script], {
        timeout: 15000,
      });
      if (result.exitCode !== 0) {
        return {
          content: [{ type: "text", text: `read_ui failed: ${result.stderr}` }],
          isError: true,
        };
      }

      // Parse the tab-delimited output
      const lines = result.stdout.trimEnd().split("\n");
      if (lines.length === 0) {
        return {
          content: [{ type: "text", text: "No UI elements found" }],
          isError: true,
        };
      }

      const headerParts = lines[0].split("\t");
      const appName = headerParts[0] || processName;
      const windowTitle = headerParts[1] || "";
      const totalAXElements = parseInt(headerParts[2] || "0", 10);

      type UIElement = { type: string; text: string; checked?: boolean };
      const roleMap: Record<string, string> = {
        T: "text", B: "button", C: "checkbox", I: "input",
        P: "popup", S: "slider", R: "radio",
      };

      const elements: UIElement[] = [];
      for (let i = 1; i < lines.length; i++) {
        const parts = lines[i].split("\t");
        if (parts.length < 2) continue;
        const type = roleMap[parts[0]] || parts[0];
        const text = parts[1];
        const el: UIElement = { type, text };
        if ((parts[0] === "C" || parts[0] === "R") && parts.length >= 3) {
          el.checked = parts[2] === "1";
        }
        elements.push(el);
      }

      // Apply filters
      let filtered = elements;
      if (roleFilter) {
        const r = roleFilter.toLowerCase();
        filtered = filtered.filter((e) => e.type === r);
      }
      if (textFilter) {
        const lower = textFilter.toLowerCase();
        filtered = filtered.filter((e) => e.text.toLowerCase().includes(lower));
      }

      const output: Record<string, unknown> = {
        app: appName,
        window: windowTitle || undefined,
        elements: filtered,
        total: filtered.length,
        axElements: totalAXElements,
      };
      if (roleFilter || textFilter) output.totalUnfiltered = elements.length;

      return {
        content: [{ type: "text", text: JSON.stringify(output, null, 2) }],
      };
    }
  );

  server.registerTool(
    "get_frontmost_app",
    {
      title: "Get Frontmost App",
      description:
        "Get the name, window title, and bounds of the currently active (frontmost) application. Returns JSON with app name, window title, and bounds {x, y, width, height} when available. Window title shows current document, URL, etc.",
      inputSchema: z.object({}),
    },
    async () => {
      // Single JXA call to get frontmost app name + window info (saves one round trip)
      const script = `
var se = Application('System Events');
var p = se.applicationProcesses.whose({frontmost: true})[0];
var o = {app: p.name()};
try {
  var wins = p.windows();
  if (wins.length > 0) {
    var w = wins[0];
    try { o.title = w.name(); } catch(e) {}
    try {
      var pos = w.position();
      var sz = w.size();
      o.bounds = {x: pos[0], y: pos[1], width: sz[0], height: sz[1]};
    } catch(e) {}
  }
} catch(e) {}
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
      return {
        content: [{ type: "text", text: result.stdout.trim() }],
      };
    }
  );

  server.registerTool(
    "click_menu_item",
    {
      title: "Click Menu Item",
      description:
        "Click a native macOS menu bar item by path, or list available menu items. " +
        "Use menuPath like ['File', 'Save'] to click, or ['File'] with list:true to see available items. " +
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
          .min(1)
          .describe(
            "Menu path to click. First element is the top-level menu (e.g. 'File'), subsequent elements navigate submenus. Example: ['File', 'Save'] or ['Edit', 'Find', 'Find…']"
          ),
        list: z
          .boolean()
          .optional()
          .describe(
            "If true, list available items at this menu level instead of clicking. Returns item names, enabled state, and whether they have submenus."
          ),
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
    async ({ app, menuPath, list: listMode, wait, screenshot }) => {
      const processLine = app
        ? `set targetProc to ${JSON.stringify(app)}`
        : `set targetProc to name of first application process whose frontmost is true`;

      if (listMode) {
        // List mode: return items at the specified menu level
        const script = buildListScript(processLine, menuPath);
        const result = await execCommand("/usr/bin/osascript", ["-e", script], {
          timeout: 10000,
        });
        if (result.exitCode !== 0) {
          return {
            content: [
              {
                type: "text",
                text: `Failed to list menu items: ${result.stderr}`,
              },
            ],
            isError: true,
          };
        }
        return {
          content: [{ type: "text", text: result.stdout.trimEnd() }],
        };
      }

      // Click mode: navigate and click the final item
      if (menuPath.length < 2) {
        return {
          content: [
            {
              type: "text",
              text: "menuPath needs at least 2 elements to click (e.g. ['File', 'Save']). Use list:true with 1 element to see available items.",
            },
          ],
          isError: true,
        };
      }

      const script = buildClickScript(processLine, menuPath);
      const result = await execCommand("/usr/bin/osascript", ["-e", script], {
        timeout: 10000,
      });
      if (result.exitCode !== 0) {
        return {
          content: [
            {
              type: "text",
              text: `Failed to click menu item [${menuPath.join(" > ")}]: ${result.stderr}`,
            },
          ],
          isError: true,
        };
      }

      const extra = await afterAction(wait, screenshot);
      return {
        content: [
          {
            type: "text",
            text: `Clicked: ${menuPath.join(" > ")}`,
          },
          ...extra,
        ],
      };
    }
  );
}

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
set line_ to miName
if not miEnabled then set line_ to line_ & " (disabled)"
if hasSub then set line_ to line_ & " ▸"
set output to output & line_ & lb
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
click ${ref}
end tell
end tell`;
}
