import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { execCommand } from "../utils/exec.js";

export function registerScrollTools(server: McpServer) {
  server.registerTool(
    "scroll",
    {
      title: "Scroll",
      description:
        "Scroll at the specified screen coordinates. Positive amount scrolls down, negative scrolls up. Optionally scroll horizontally. Moves the mouse to the target position first, then performs the scroll.",
      inputSchema: z.object({
        x: z.number().describe("X coordinate to scroll at"),
        y: z.number().describe("Y coordinate to scroll at"),
        amount: z
          .number()
          .describe(
            "Vertical scroll amount in lines. Positive = down, negative = up."
          ),
        horizontalAmount: z
          .number()
          .optional()
          .describe(
            "Horizontal scroll amount. Positive = right, negative = left."
          ),
      }),
    },
    async ({ x, y, amount, horizontalAmount }) => {
      // Move mouse to position first
      const moveResult = await execCommand("cliclick", [`m:${x},${y}`]);
      if (moveResult.exitCode !== 0) {
        return {
          content: [
            {
              type: "text",
              text: `Failed to move mouse for scroll: ${moveResult.stderr}`,
            },
          ],
          isError: true,
        };
      }

      const hAmount = horizontalAmount ?? 0;
      const script = `
ObjC.import('CoreGraphics');
var event = $.CGEventCreateScrollWheelEvent(null, 0, 2, ${-amount}, ${-hAmount});
$.CGEventPost($.kCGHIDEventTap, event);
`;
      const scrollResult = await execCommand(
        "/usr/bin/osascript",
        ["-l", "JavaScript", "-e", script],
        { timeout: 5000 }
      );
      if (scrollResult.exitCode !== 0) {
        return {
          content: [
            { type: "text", text: `Scroll failed: ${scrollResult.stderr}` },
          ],
          isError: true,
        };
      }
      return {
        content: [
          {
            type: "text",
            text: `Scrolled ${amount > 0 ? "down" : "up"} ${Math.abs(amount)} lines at (${x}, ${y})`,
          },
        ],
      };
    }
  );
}
