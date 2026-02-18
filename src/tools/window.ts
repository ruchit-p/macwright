import { writeFile, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { execCommand } from "../utils/exec.js";

async function getAppBounds(
  appName: string
): Promise<{ x: number; y: number; width: number; height: number } | null> {
  const script = `tell application "${appName}" to get bounds of window 1`;
  const result = await execCommand("/usr/bin/osascript", ["-e", script], {
    timeout: 1000,
  });
  if (result.exitCode === 0 && result.stdout.trim()) {
    const parts = result.stdout.trim().split(", ").map(Number);
    if (parts.length === 4 && parts.every((n) => !isNaN(n))) {
      return {
        x: parts[0],
        y: parts[1],
        width: parts[2] - parts[0],
        height: parts[3] - parts[1],
      };
    }
  }
  return null;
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
        "Bring a specific application's window to the front and give it focus.",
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
            { type: "text", text: `Failed to focus ${app}: ${result.stderr}` },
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
        "List all visible applications with window bounds where available. Returns JSON array of {app, bounds?}. Use this to see what apps are running and where their windows are positioned.",
      inputSchema: z.object({}),
    },
    async () => {
      const script =
        'tell application "System Events" to get name of every application process whose visible is true';
      const result = await execCommand("/usr/bin/osascript", ["-e", script], {
        timeout: 5000,
      });
      if (result.exitCode !== 0) {
        return {
          content: [
            { type: "text", text: `Failed to list windows: ${result.stderr}` },
          ],
          isError: true,
        };
      }

      const appNames = result.stdout
        .trim()
        .split(", ")
        .filter((n) => n.length > 0);

      // Try to get bounds for each app (with tight timeout per app)
      const apps = await Promise.all(
        appNames.map(async (app) => {
          const bounds = await getAppBounds(app);
          return bounds ? { app, bounds } : { app };
        })
      );

      return {
        content: [{ type: "text", text: JSON.stringify(apps) }],
      };
    }
  );

  server.registerTool(
    "get_frontmost_app",
    {
      title: "Get Frontmost App",
      description:
        "Get the name and window bounds of the currently active (frontmost) application. Returns JSON with app name and bounds {x, y, width, height} if available.",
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
      const bounds = await getAppBounds(appName);

      const info = bounds ? { app: appName, bounds } : { app: appName };
      return {
        content: [{ type: "text", text: JSON.stringify(info) }],
      };
    }
  );
}
