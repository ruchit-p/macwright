import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { execCommand } from "../utils/exec.js";

export function registerNotificationTools(server: McpServer) {
  server.registerTool(
    "send_notification",
    {
      title: "Send Notification",
      description:
        "Display a macOS notification banner. Useful for alerting the user that a task is complete or needs attention. No special permissions required.",
      inputSchema: z.object({
        title: z.string().describe("Notification title"),
        message: z.string().describe("Notification body text"),
        sound: z
          .boolean()
          .optional()
          .default(false)
          .describe("Play the default notification sound"),
      }),
    },
    async ({ title, message, sound }) => {
      const escaped = (s: string) =>
        s.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
      let script = `display notification "${escaped(message)}" with title "${escaped(title)}"`;
      if (sound) {
        script += ' sound name "default"';
      }
      const result = await execCommand("/usr/bin/osascript", ["-e", script], {
        timeout: 5000,
      });
      if (result.exitCode !== 0) {
        return {
          content: [
            { type: "text", text: `Notification failed: ${result.stderr}` },
          ],
          isError: true,
        };
      }
      return {
        content: [{ type: "text", text: `Notification sent: "${title}"` }],
      };
    }
  );
}
