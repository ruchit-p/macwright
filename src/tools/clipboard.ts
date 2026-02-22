import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { execCommand } from "../utils/exec.js";
import { pbcopyText } from "../utils/pbcopy.js";

export function registerClipboardTools(server: McpServer) {
  server.registerTool(
    "get_clipboard",
    {
      title: "Get Clipboard",
      description:
        "Read the current contents of the system clipboard (plain text).",
      inputSchema: z.object({}),
    },
    async () => {
      const result = await execCommand("/usr/bin/pbpaste", []);
      if (result.exitCode !== 0) {
        return {
          content: [
            {
              type: "text",
              text: `Failed to read clipboard: ${result.stderr}`,
            },
          ],
          isError: true,
        };
      }
      return {
        content: [{ type: "text", text: result.stdout }],
      };
    }
  );

  server.registerTool(
    "set_clipboard",
    {
      title: "Set Clipboard",
      description:
        "Set the system clipboard contents to the given text. Useful for pasting text into applications via Cmd+V.",
      inputSchema: z.object({
        text: z.string().describe("Text to copy to the clipboard"),
      }),
    },
    async ({ text }) => {
      const result = await pbcopyText(text);
      if (result.exitCode !== 0) {
        return {
          content: [
            {
              type: "text",
              text: `Failed to set clipboard: ${result.stderr}`,
            },
          ],
          isError: true,
        };
      }
      return {
        content: [
          {
            type: "text",
            text: `Clipboard set (${text.length} characters)`,
          },
        ],
      };
    }
  );
}
