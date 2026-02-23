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
        "Read text content from a native macOS app's UI via Accessibility API. Much faster than screen_parse (~100ms vs ~9s). " +
        "Returns buttons, labels, text fields, popups, checkboxes, etc. with their text/value. " +
        "Great for reading native app state without screenshots. Requires Accessibility permissions. " +
        "Use 'role' filter to narrow results (e.g. 'AXButton' for buttons only, 'AXStaticText' for labels, 'AXTextField' for inputs). " +
        "Use 'text' filter for case-insensitive substring match on title/value.",
      inputSchema: z.object({
        app: z.string().optional().describe("App name (e.g. 'Finder', 'System Settings'). If omitted, uses frontmost app."),
        maxDepth: z.number().int().min(1).max(15).optional().default(8)
          .describe("Max UI tree depth to traverse. Default 8. Increase for deeply nested UIs."),
        role: z.string().optional()
          .describe("Filter by AX role (e.g. 'AXButton', 'AXStaticText', 'AXTextField', 'AXCheckBox', 'AXPopUpButton')"),
        text: z.string().optional()
          .describe("Filter elements by text (case-insensitive substring match on title/value/description)"),
      }),
    },
    async ({ app, maxDepth, role: roleFilter, text: textFilter }) => {
      const depth = maxDepth ?? 8;
      const appSelector = app
        ? `se.applicationProcesses[${JSON.stringify(app)}]`
        : `se.applicationProcesses.whose({frontmost: true})[0]`;
      const script = `
var se = Application('System Events');
var p = ${appSelector};
var appName = p.name();
var w;
try { w = p.windows[0]; } catch(e) { JSON.stringify({error: 'No window found for ' + appName}); }

function scan(el, d, mx) {
  if (d > mx) return [];
  var r = [];
  try {
    var ch = el.uiElements();
    for (var i = 0; i < ch.length && i < 100; i++) {
      var c = ch[i];
      var role = '';
      try { role = c.role(); } catch(e) { continue; }
      var textRoles = {AXStaticText:1, AXTextField:1, AXTextArea:1, AXButton:1,
        AXMenuItem:1, AXPopUpButton:1, AXCheckBox:1, AXRadioButton:1,
        AXLink:1, AXHeading:1, AXSlider:1, AXComboBox:1, AXDisclosureTriangle:1};
      if (textRoles[role]) {
        var e = {role: role};
        try { var t = c.title(); if (t) e.title = t; } catch(x) {}
        try { var v = c.value(); if (v !== null && v !== undefined) { var s = String(v); if (s.length > 0 && s.length < 300) e.value = s; } } catch(x) {}
        try { var d2 = c.description(); if (d2 && d2 !== role && d2.length < 100) e.desc = d2; } catch(x) {}
        try { if (role === 'AXCheckBox' || role === 'AXRadioButton') { e.checked = c.value() === 1; } } catch(x) {}
        if (e.title || e.value) r.push(e);
      }
      r = r.concat(scan(c, d + 1, mx));
    }
  } catch(x) {}
  return r;
}

var els = scan(w, 0, ${depth});
JSON.stringify({app: appName, window: w.name(), elements: els, total: els.length});
`;
      const result = await execCommand(
        "/usr/bin/osascript",
        ["-l", "JavaScript", "-e", script],
        { timeout: 15000 }
      );
      if (result.exitCode !== 0) {
        return {
          content: [{ type: "text", text: `read_ui failed: ${result.stderr}` }],
          isError: true,
        };
      }

      try {
        const data = JSON.parse(result.stdout.trim());
        if (data.error) {
          return {
            content: [{ type: "text", text: data.error }],
            isError: true,
          };
        }

        let elements = data.elements as Array<Record<string, unknown>>;

        // Apply role filter
        if (roleFilter) {
          elements = elements.filter((e) => e.role === roleFilter);
        }

        // Apply text filter
        if (textFilter) {
          const lower = textFilter.toLowerCase();
          elements = elements.filter((e) => {
            const title = (e.title as string)?.toLowerCase();
            const value = (e.value as string)?.toLowerCase();
            const desc = (e.desc as string)?.toLowerCase();
            return (title && title.includes(lower)) ||
              (value && value.includes(lower)) ||
              (desc && desc.includes(lower));
          });
        }

        const output: Record<string, unknown> = {
          app: data.app,
          window: data.window,
          elements,
          total: elements.length,
        };
        if (roleFilter || textFilter) output.totalUnfiltered = data.total;

        return {
          content: [{ type: "text", text: JSON.stringify(output, null, 2) }],
        };
      } catch {
        return {
          content: [{ type: "text", text: result.stdout.trim() }],
        };
      }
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
}
