import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { execCommand } from "../utils/exec.js";
import { captureScreenshot } from "../utils/capture.js";

const afterActionSchema = {
  wait: z
    .number()
    .optional()
    .describe("Milliseconds to wait after the action. Useful for letting UI animations settle."),
  screenshot: z
    .boolean()
    .optional()
    .describe("If true, capture a screenshot after the action and include it in the response."),
};

async function afterAction(wait?: number, screenshot?: boolean) {
  if (wait) await new Promise((r) => setTimeout(r, wait));
  if (screenshot) return await captureScreenshot();
  return [];
}

export function registerMouseTools(server: McpServer) {
  server.registerTool(
    "click",
    {
      title: "Click",
      description:
        "Perform a left mouse click at the specified screen coordinates (x, y). Use screenshot first to identify the target location.",
      inputSchema: z.object({
        x: z.number().describe("X coordinate in screen pixels"),
        y: z.number().describe("Y coordinate in screen pixels"),
        ...afterActionSchema,
      }),
    },
    async ({ x, y, wait, screenshot }) => {
      const result = await execCommand("cliclick", [`c:${x},${y}`]);
      if (result.exitCode !== 0) {
        return {
          content: [{ type: "text", text: `Click failed: ${result.stderr}` }],
          isError: true,
        };
      }
      const extra = await afterAction(wait, screenshot);
      return {
        content: [{ type: "text", text: `Clicked at (${x}, ${y})` }, ...extra],
      };
    }
  );

  server.registerTool(
    "double_click",
    {
      title: "Double Click",
      description:
        "Perform a double left-click at the specified screen coordinates. Useful for opening files, selecting words, etc.",
      inputSchema: z.object({
        x: z.number().describe("X coordinate in screen pixels"),
        y: z.number().describe("Y coordinate in screen pixels"),
        ...afterActionSchema,
      }),
    },
    async ({ x, y, wait, screenshot }) => {
      const result = await execCommand("cliclick", [`dc:${x},${y}`]);
      if (result.exitCode !== 0) {
        return {
          content: [
            { type: "text", text: `Double click failed: ${result.stderr}` },
          ],
          isError: true,
        };
      }
      const extra = await afterAction(wait, screenshot);
      return {
        content: [{ type: "text", text: `Double-clicked at (${x}, ${y})` }, ...extra],
      };
    }
  );

  server.registerTool(
    "right_click",
    {
      title: "Right Click",
      description:
        "Perform a right-click (context menu click) at the specified screen coordinates.",
      inputSchema: z.object({
        x: z.number().describe("X coordinate in screen pixels"),
        y: z.number().describe("Y coordinate in screen pixels"),
        ...afterActionSchema,
      }),
    },
    async ({ x, y, wait, screenshot }) => {
      const result = await execCommand("cliclick", [`rc:${x},${y}`]);
      if (result.exitCode !== 0) {
        return {
          content: [
            { type: "text", text: `Right click failed: ${result.stderr}` },
          ],
          isError: true,
        };
      }
      const extra = await afterAction(wait, screenshot);
      return {
        content: [{ type: "text", text: `Right-clicked at (${x}, ${y})` }, ...extra],
      };
    }
  );

  server.registerTool(
    "move_mouse",
    {
      title: "Move Mouse",
      description:
        "Move the mouse cursor to the specified screen coordinates without clicking.",
      inputSchema: z.object({
        x: z.number().describe("X coordinate in screen pixels"),
        y: z.number().describe("Y coordinate in screen pixels"),
        ...afterActionSchema,
      }),
    },
    async ({ x, y, wait, screenshot }) => {
      const result = await execCommand("cliclick", [`m:${x},${y}`]);
      if (result.exitCode !== 0) {
        return {
          content: [
            { type: "text", text: `Move mouse failed: ${result.stderr}` },
          ],
          isError: true,
        };
      }
      const extra = await afterAction(wait, screenshot);
      return {
        content: [{ type: "text", text: `Moved mouse to (${x}, ${y})` }, ...extra],
      };
    }
  );

  server.registerTool(
    "drag",
    {
      title: "Drag",
      description:
        "Click and drag from one screen coordinate to another. Useful for moving windows, selecting text regions, drawing, etc.",
      inputSchema: z.object({
        startX: z.number().describe("Starting X coordinate"),
        startY: z.number().describe("Starting Y coordinate"),
        endX: z.number().describe("Ending X coordinate"),
        endY: z.number().describe("Ending Y coordinate"),
        ...afterActionSchema,
      }),
    },
    async ({ startX, startY, endX, endY, wait, screenshot }) => {
      const result = await execCommand("cliclick", [
        `dd:${startX},${startY}`,
        `du:${endX},${endY}`,
      ]);
      if (result.exitCode !== 0) {
        return {
          content: [{ type: "text", text: `Drag failed: ${result.stderr}` }],
          isError: true,
        };
      }
      const extra = await afterAction(wait, screenshot);
      return {
        content: [
          {
            type: "text",
            text: `Dragged from (${startX}, ${startY}) to (${endX}, ${endY})`,
          },
          ...extra,
        ],
      };
    }
  );

  server.registerTool(
    "get_mouse_position",
    {
      title: "Get Mouse Position",
      description:
        "Get the current mouse cursor position as screen coordinates. Useful for calibrating coordinate systems and verifying where the cursor is.",
      inputSchema: z.object({}),
    },
    async () => {
      const result = await execCommand("cliclick", ["p:"]);
      if (result.exitCode !== 0) {
        return {
          content: [
            {
              type: "text",
              text: `Failed to get mouse position: ${result.stderr}`,
            },
          ],
          isError: true,
        };
      }
      const pos = result.stdout.trim();
      const [px, py] = pos.split(",").map(Number);
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify({ x: px, y: py }),
          },
        ],
      };
    }
  );
}
