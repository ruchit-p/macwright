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
        "Set the system clipboard contents. Supports plain text and HTML. When HTML is provided, both HTML and plain text are set so paste works in both rich and plain text editors.",
      inputSchema: z.object({
        text: z.string().describe("Text to copy to the clipboard (plain text)"),
        html: z.string().optional().describe("HTML content to also set on clipboard. When pasting into rich text editors (Mail, Notes, Pages), the HTML formatting is preserved."),
      }),
    },
    async ({ text, html }) => {
      if (html) {
        // Use AppleScript to set both plain text and HTML on clipboard
        const script = `use framework "AppKit"
set pb to current application's NSPasteboard's generalPasteboard()
pb's clearContents()
pb's setString:${JSON.stringify(text)} forType:(current application's NSPasteboardTypeString)
set htmlData to (current application's NSString's stringWithString:${JSON.stringify(html)})'s dataUsingEncoding:(current application's NSUTF8StringEncoding)
pb's setData:htmlData forType:(current application's NSPasteboardTypeHTML)
return "OK"`;
        const result = await execCommand("/usr/bin/osascript", ["-e", script], { timeout: 5000 });
        if (result.exitCode !== 0) {
          return {
            content: [{ type: "text", text: `Failed to set HTML clipboard: ${result.stderr}` }],
            isError: true,
          };
        }
        return {
          content: [{ type: "text", text: `Clipboard set with HTML (${text.length} text chars, ${html.length} HTML chars)` }],
        };
      }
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
