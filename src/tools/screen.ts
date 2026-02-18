import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { execCommand } from "../utils/exec.js";

export function registerScreenTools(server: McpServer) {
  server.registerTool(
    "get_screen_size",
    {
      title: "Get Screen Size",
      description:
        "Get the screen resolution (width and height in pixels) of the main display. Useful for calculating coordinates.",
      inputSchema: z.object({}),
    },
    async () => {
      const script = `
ObjC.import('AppKit');
var screen = $.NSScreen.mainScreen;
var frame = screen.frame;
JSON.stringify({width: frame.size.width, height: frame.size.height});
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
              text: `Failed to get screen size: ${result.stderr}`,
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
