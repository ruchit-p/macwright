import { writeFile, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { execCommand } from "../utils/exec.js";

export function registerAppleScriptTools(server: McpServer) {
  server.registerTool(
    "run_applescript",
    {
      title: "Run AppleScript",
      description:
        "Execute an AppleScript script and return the result. Supports multi-line scripts. Powerful for automating macOS apps and system features not covered by other tools. Use 'language' param for JXA (JavaScript for Automation).",
      inputSchema: z.object({
        script: z.string().describe("The AppleScript code to execute"),
        language: z
          .enum(["AppleScript", "JavaScript"])
          .optional()
          .default("AppleScript")
          .describe("Script language. 'JavaScript' for JXA (JavaScript for Automation)."),
      }),
    },
    async ({ script, language }) => {
      // For multi-line scripts, write to temp file to avoid shell escaping issues
      const isMultiLine = script.includes("\n");
      const langFlag = language === "JavaScript" ? "JavaScript" : "AppleScript";

      if (isMultiLine) {
        const tmpFile = join(
          tmpdir(),
          `macwright-script-${Date.now()}.${langFlag === "JavaScript" ? "js" : "scpt"}`
        );
        try {
          await writeFile(tmpFile, script);
          const result = await execCommand(
            "/usr/bin/osascript",
            ["-l", langFlag, tmpFile],
            { timeout: 30000 }
          );
          if (result.exitCode !== 0) {
            return {
              content: [
                { type: "text", text: `AppleScript error: ${result.stderr}` },
              ],
              isError: true,
            };
          }
          return {
            content: [
              { type: "text", text: result.stdout.trimEnd() || "(no output)" },
            ],
          };
        } finally {
          await unlink(tmpFile).catch(() => {});
        }
      }

      // Single-line: use -e for simplicity
      const args =
        langFlag === "JavaScript"
          ? ["-l", "JavaScript", "-e", script]
          : ["-e", script];
      const result = await execCommand("/usr/bin/osascript", args, {
        timeout: 30000,
      });
      if (result.exitCode !== 0) {
        return {
          content: [
            { type: "text", text: `AppleScript error: ${result.stderr}` },
          ],
          isError: true,
        };
      }
      return {
        content: [
          { type: "text", text: result.stdout.trimEnd() || "(no output)" },
        ],
      };
    }
  );
}
