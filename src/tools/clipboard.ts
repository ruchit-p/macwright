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
        "Read the current contents of the system clipboard. Supports plain text (default) and HTML formats.",
      inputSchema: z.object({
        format: z.enum(["text", "html"]).optional().default("text")
          .describe("Clipboard format: 'text' (default) for plain text, 'html' for HTML content (e.g. after copying from a web page)."),
      }),
    },
    async ({ format }) => {
      if (format === "html") {
        // Use AppleScript to get HTML clipboard data
        const script = `use framework "AppKit"
set pb to current application's NSPasteboard's generalPasteboard()
set htmlData to pb's dataForType:(current application's NSPasteboardTypeHTML)
if htmlData is missing value then return "NO_HTML"
set htmlStr to (current application's NSString's alloc()'s initWithData:htmlData encoding:(current application's NSUTF8StringEncoding)) as text
return htmlStr`;
        const result = await execCommand("/usr/bin/osascript", ["-e", script], { timeout: 5000 });
        if (result.exitCode !== 0) {
          return {
            content: [{ type: "text", text: `Failed to read HTML clipboard: ${result.stderr}` }],
            isError: true,
          };
        }
        if (result.stdout.trim() === "NO_HTML") {
          return {
            content: [{ type: "text", text: "No HTML content on clipboard" }],
          };
        }
        return {
          content: [{ type: "text", text: result.stdout }],
        };
      }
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
