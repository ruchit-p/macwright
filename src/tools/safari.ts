import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { execCommand } from "../utils/exec.js";

export function registerSafariTools(server: McpServer) {
  server.registerTool(
    "safari_url",
    {
      title: "Safari Navigate",
      description:
        "Navigate Safari to a URL or get the current URL. Much more reliable than clicking the address bar. Works without Accessibility permissions.",
      inputSchema: z.object({
        url: z
          .string()
          .optional()
          .describe(
            "URL to navigate to. If omitted, returns the current URL."
          ),
      }),
    },
    async ({ url }) => {
      if (url) {
        const script = `tell application "Safari" to set URL of current tab of window 1 to "${url.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
        const result = await execCommand("/usr/bin/osascript", ["-e", script], {
          timeout: 5000,
        });
        if (result.exitCode !== 0) {
          return {
            content: [
              {
                type: "text",
                text: `Failed to navigate: ${result.stderr}`,
              },
            ],
            isError: true,
          };
        }
        return {
          content: [{ type: "text", text: `Navigated to: ${url}` }],
        };
      }

      // Get current URL
      const script =
        'tell application "Safari" to get URL of current tab of window 1';
      const result = await execCommand("/usr/bin/osascript", ["-e", script], {
        timeout: 5000,
      });
      if (result.exitCode !== 0) {
        return {
          content: [
            { type: "text", text: `Failed to get URL: ${result.stderr}` },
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
    "safari_js",
    {
      title: "Safari Execute JavaScript",
      description:
        "Execute JavaScript in the current Safari tab and return the result. Powerful for reading page content, filling forms, clicking elements, or extracting data. No Accessibility permissions needed.",
      inputSchema: z.object({
        code: z.string().describe("JavaScript code to execute in the page"),
      }),
    },
    async ({ code }) => {
      const escaped = code.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
      const script = `tell application "Safari" to do JavaScript "${escaped}" in current tab of window 1`;
      const result = await execCommand("/usr/bin/osascript", ["-e", script], {
        timeout: 15000,
      });
      if (result.exitCode !== 0) {
        return {
          content: [
            { type: "text", text: `JavaScript error: ${result.stderr}` },
          ],
          isError: true,
        };
      }
      return {
        content: [{ type: "text", text: result.stdout || "(no output)" }],
      };
    }
  );
}
