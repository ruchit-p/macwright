import { spawn } from "node:child_process";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { execCommand } from "../utils/exec.js";

function spawnWithStdin(
  cmd: string,
  args: string[],
  input: string,
  timeout = 5000
): Promise<{ exitCode: number; stderr: string }> {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { stdio: ["pipe", "ignore", "pipe"] });
    let stderr = "";
    child.stderr.on("data", (d: Buffer) => {
      stderr += d.toString();
    });
    const timer = setTimeout(() => {
      child.kill();
      resolve({ exitCode: 1, stderr: "Timeout" });
    }, timeout);
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ exitCode: code ?? 1, stderr });
    });
    child.stdin.write(input);
    child.stdin.end();
  });
}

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
      const result = await spawnWithStdin("/usr/bin/pbcopy", [], text);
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
