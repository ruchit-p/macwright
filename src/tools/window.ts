import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { execCommand } from "../utils/exec.js";

export function registerWindowTools(server: McpServer) {
  server.registerTool(
    "open_app",
    {
      title: "Open Application",
      description:
        "Launch or activate a macOS application by name. If the app is already running, it will be brought to the foreground.",
      inputSchema: z.object({
        name: z
          .string()
          .describe(
            "Application name (e.g. 'Safari', 'Terminal', 'Visual Studio Code')"
          ),
      }),
    },
    async ({ name }) => {
      const result = await execCommand("/usr/bin/open", ["-a", name]);
      if (result.exitCode !== 0) {
        return {
          content: [
            { type: "text", text: `Failed to open ${name}: ${result.stderr}` },
          ],
          isError: true,
        };
      }
      return {
        content: [{ type: "text", text: `Opened application: ${name}` }],
      };
    }
  );

  server.registerTool(
    "focus_window",
    {
      title: "Focus Window",
      description:
        "Bring a specific application's window to the front and give it focus using AppleScript.",
      inputSchema: z.object({
        app: z
          .string()
          .describe("Application name to focus (e.g. 'Safari', 'Finder')"),
      }),
    },
    async ({ app }) => {
      const script = `tell application "${app}" to activate`;
      const result = await execCommand("/usr/bin/osascript", ["-e", script]);
      if (result.exitCode !== 0) {
        return {
          content: [
            {
              type: "text",
              text: `Failed to focus ${app}: ${result.stderr}`,
            },
          ],
          isError: true,
        };
      }
      return {
        content: [{ type: "text", text: `Focused: ${app}` }],
      };
    }
  );

  server.registerTool(
    "list_windows",
    {
      title: "List Windows",
      description:
        "List all visible windows with their application name, window title, position and size. Useful for finding windows to interact with.",
      inputSchema: z.object({}),
    },
    async () => {
      const script = `
ObjC.import('CoreGraphics');
var windows = $.CGWindowListCopyWindowInfo($.kCGWindowListOptionOnScreenOnly | $.kCGWindowListExcludeDesktopElements, $.kCGNullWindowID);
var count = ObjC.unwrap(windows).length;
var results = [];
for (var i = 0; i < count; i++) {
  var win = ObjC.unwrap(windows)[i];
  var owner = ObjC.unwrap(win.kCGWindowOwnerName) || '';
  var name = ObjC.unwrap(win.kCGWindowName) || '';
  var bounds = win.kCGWindowBounds;
  if (owner && bounds) {
    var b = ObjC.unwrap(bounds);
    results.push(owner + ' | ' + name + ' | x:' + b.X + ' y:' + b.Y + ' w:' + b.Width + ' h:' + b.Height);
  }
}
results.join('\\n');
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
              text: `Failed to list windows: ${result.stderr}`,
            },
          ],
          isError: true,
        };
      }
      return {
        content: [
          {
            type: "text",
            text: result.stdout || "No visible windows found",
          },
        ],
      };
    }
  );

  server.registerTool(
    "get_frontmost_app",
    {
      title: "Get Frontmost App",
      description:
        "Get the name of the currently active (frontmost) application.",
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
      return {
        content: [
          { type: "text", text: `Frontmost app: ${result.stdout.trim()}` },
        ],
      };
    }
  );
}
