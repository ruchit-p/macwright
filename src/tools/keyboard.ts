import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { execCommand } from "../utils/exec.js";

const NAMED_KEYS = new Set([
  "arrow-down", "arrow-left", "arrow-right", "arrow-up",
  "brightness-down", "brightness-up",
  "delete", "end", "enter", "esc",
  "f1", "f2", "f3", "f4", "f5", "f6", "f7", "f8",
  "f9", "f10", "f11", "f12", "f13", "f14", "f15", "f16",
  "fwd-delete", "home",
  "keys-light-down", "keys-light-toggle", "keys-light-up",
  "mute", "num-0", "num-1", "num-2", "num-3", "num-4",
  "num-5", "num-6", "num-7", "num-8", "num-9",
  "num-clear", "num-divide", "num-enter", "num-equals",
  "num-minus", "num-multiply", "num-plus",
  "page-down", "page-up",
  "play-next", "play-pause", "play-previous",
  "return", "space", "tab",
  "volume-down", "volume-up",
]);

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
        "Press a key or key combination. For named keys use: return, tab, esc, delete, fwd-delete, space, arrow-up, arrow-down, arrow-left, arrow-right, home, end, page-up, page-down, f1-f16, enter, mute, volume-up, volume-down, play-pause, play-next, play-previous. For single characters like 'a', 'c', '1' etc, the tool types them with modifiers held. Example: key='c' modifiers=['cmd'] sends Cmd+C.",
      inputSchema: z.object({
        key: z
          .string()
          .describe(
            "Named key (e.g. 'return', 'tab', 'space', 'f1') or single character (e.g. 'a', 'c', '1')"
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
      const isNamedKey = NAMED_KEYS.has(key);
      const args: string[] = [];

      if (modifiers && modifiers.length > 0) {
        for (const mod of modifiers) {
          args.push(`kd:${mod}`);
        }
      }

      if (isNamedKey) {
        args.push(`kp:${key}`);
      } else {
        // Single character - use type command
        args.push(`t:${key}`);
      }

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
