import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { execCommand, textResult, errorResult } from "../utils/exec.js";

export function registerNotificationTools(server: McpServer) {
  server.registerTool(
    "send_notification",
    {
      title: "Send Notification",
      description:
        "Display a macOS notification banner. Useful for alerting the user that a task is complete or needs attention. Requires notifications to be enabled for Script Editor in System Settings > Notifications. No extra installs needed.",
      inputSchema: z.object({
        title: z.string().describe("Notification title"),
        message: z.string().describe("Notification body text"),
        subtitle: z.string().optional().describe("Notification subtitle (shown between title and message)"),
        sound: z
          .boolean()
          .optional()
          .default(false)
          .describe("Play the default notification sound"),
        soundName: z.string().optional()
          .describe("Play a specific notification sound (e.g. 'Basso', 'Blow', 'Bottle', 'Frog', 'Funk', 'Glass', 'Hero', 'Morse', 'Ping', 'Pop', 'Purr', 'Sosumi', 'Submarine', 'Tink'). Overrides 'sound' param."),
      }),
    },
    async ({ title, message, subtitle, sound, soundName }) => {
      let script = `display notification ${JSON.stringify(message)} with title ${JSON.stringify(title)}`;
      if (subtitle) {
        script += ` subtitle ${JSON.stringify(subtitle)}`;
      }
      if (soundName) {
        script += ` sound name ${JSON.stringify(soundName)}`;
      } else if (sound) {
        script += ' sound name "default"';
      }
      const result = await execCommand("/usr/bin/osascript", ["-e", script], {
        timeout: 5000,
      });
      if (result.exitCode !== 0) return errorResult(`Notification failed: ${result.stderr}`);

      return textResult(
        `Notification sent: "${title}"\n\nIf not visible: System Settings > Notifications > Script Editor > enable 'Allow Notifications'.`
      );
    }
  );
}
