import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { execCommand } from "../utils/exec.js";

export function registerKeyboardTools(server: McpServer) {
  server.registerTool(
    "type_text",
    {
      title: "Type Text",
      description:
        "Type the given text string at the current cursor position using simulated keystrokes. Use click first to focus the target input field.",
      inputSchema: z.object({
        text: z.string().describe("The text to type"),
      }),
    },
    async ({ text }) => {
      const result = await execCommand("cliclick", [`t:${text}`]);
      if (result.exitCode !== 0) {
        return {
          content: [
            { type: "text", text: `Type text failed: ${result.stderr}` },
          ],
          isError: true,
        };
      }
      return {
        content: [{ type: "text", text: `Typed: "${text}"` }],
      };
    }
  );

  server.registerTool(
    "press_key",
    {
      title: "Press Key",
      description:
        "Press a key or key combination. For named keys use: return, tab, esc, delete, fwd-delete, space, arrow-up, arrow-down, arrow-left, arrow-right, home, end, page-up, page-down, f1-f12. For modifiers combine with: cmd, ctrl, alt, shift (e.g. modifiers=['cmd'] with key='c' for Cmd+C).",
      inputSchema: z.object({
        key: z
          .string()
          .describe(
            "The key to press (e.g. 'return', 'tab', 'a', 'space', 'f1')"
          ),
        modifiers: z
          .array(z.enum(["cmd", "ctrl", "alt", "shift", "fn"]))
          .optional()
          .describe(
            "Modifier keys to hold while pressing the key (e.g. ['cmd', 'shift'])"
          ),
      }),
    },
    async ({ key, modifiers }) => {
      const args: string[] = [];
      if (modifiers && modifiers.length > 0) {
        for (const mod of modifiers) {
          args.push(`kd:${mod}`);
        }
      }
      args.push(`kp:${key}`);
      if (modifiers && modifiers.length > 0) {
        for (const mod of [...modifiers].reverse()) {
          args.push(`ku:${mod}`);
        }
      }
      const result = await execCommand("cliclick", args);
      if (result.exitCode !== 0) {
        return {
          content: [
            { type: "text", text: `Press key failed: ${result.stderr}` },
          ],
          isError: true,
        };
      }
      const desc = modifiers?.length
        ? `${modifiers.join("+")}+${key}`
        : key;
      return {
        content: [{ type: "text", text: `Pressed: ${desc}` }],
      };
    }
  );
}
