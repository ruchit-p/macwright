import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { execCommand } from "../utils/exec.js";

export function registerAppleScriptTools(server: McpServer) {
  server.registerTool(
    "run_applescript",
    {
      title: "Run AppleScript",
      description:
        "Execute an arbitrary AppleScript script and return the result. Powerful for automating macOS apps and system features not covered by other tools.",
      inputSchema: z.object({
        script: z.string().describe("The AppleScript code to execute"),
      }),
    },
    async ({ script }) => {
      const result = await execCommand(
        "/usr/bin/osascript",
        ["-e", script],
        { timeout: 30000 }
      );
      if (result.exitCode !== 0) {
        return {
          content: [
            {
              type: "text",
              text: `AppleScript error: ${result.stderr}`,
            },
          ],
          isError: true,
        };
      }
      return {
        content: [
          { type: "text", text: result.stdout || "(no output)" },
        ],
      };
    }
  );
}
