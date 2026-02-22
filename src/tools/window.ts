import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { execCommand } from "../utils/exec.js";
import { afterAction } from "../utils/capture.js";

async function getAppWindowInfo(appName: string): Promise<{
  title?: string;
  bounds?: { x: number; y: number; width: number; height: number };
}> {
  const info: {
    title?: string;
    bounds?: { x: number; y: number; width: number; height: number };
  } = {};

  // Try to get window title and bounds in one call
  const escapedApp = appName.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
  const script = `tell application "${escapedApp}"
try
set w to window 1
set t to name of w
set b to bounds of w
return t & "|" & (item 1 of b) & "," & (item 2 of b) & "," & (item 3 of b) & "," & (item 4 of b)
end try
end tell`;
  const result = await execCommand("/usr/bin/osascript", ["-e", script], {
    timeout: 1000,
  });

  if (result.exitCode === 0 && result.stdout.trim()) {
    const output = result.stdout.trim();
    const pipeIdx = output.lastIndexOf("|");
    if (pipeIdx !== -1) {
      info.title = output.substring(0, pipeIdx);
      const parts = output.substring(pipeIdx + 1).split(",").map(Number);
      if (parts.length === 4 && parts.every((n) => !isNaN(n))) {
        info.bounds = {
          x: parts[0],
          y: parts[1],
          width: parts[2] - parts[0],
          height: parts[3] - parts[1],
        };
      }
    }
  }

  return info;
}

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
      const escapedApp = app.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
      const script = `tell application "${escapedApp}" to activate`;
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
      const escapedApp = app.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
      const script = `tell application "${escapedApp}" to set bounds of window 1 to {${x}, ${y}, ${right}, ${bottom}}`;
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
    "get_frontmost_app",
    {
      title: "Get Frontmost App",
      description:
        "Get the name, window title, and bounds of the currently active (frontmost) application. Returns JSON with app name, window title, and bounds {x, y, width, height} when available. Window title shows current document, URL, etc.",
      inputSchema: z.object({}),
    },
    async () => {
      const script =
        'tell application "System Events" to get name of first application process whose frontmost is true';
      const result = await execCommand("/usr/bin/osascript", ["-e", script]);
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
      const appName = result.stdout.trim();
      const win = await getAppWindowInfo(appName);

      const info = { app: appName, ...win };
      return {
        content: [{ type: "text", text: JSON.stringify(info) }],
      };
    }
  );
}
