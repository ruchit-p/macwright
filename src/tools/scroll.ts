import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { execCommand } from "../utils/exec.js";
import { afterAction } from "../utils/capture.js";

export function registerScrollTools(server: McpServer) {
  server.registerTool(
    "scroll",
    {
      title: "Scroll",
      description:
        "Scroll at the specified screen coordinates. Positive amount scrolls down, negative scrolls up. Optionally scroll horizontally. Moves the mouse to the target position first, then performs the scroll. NOTE: The target app must be frontmost for scroll events to reach it — use focus_window or click first if needed. CGEvents scroll whatever element is under the cursor — use this to scroll custom overflow containers in web pages by aiming coordinates inside the scrollable div. For page-level (window) scrolling in Safari, prefer scroll_page. horizontalAmount may not move web scrollX since browsers intercept horizontal wheel events differently.",
      inputSchema: z.object({
        x: z.number().optional().describe("X coordinate to scroll at. Optional when 'app' is provided (auto-aims at window center)."),
        y: z.number().optional().describe("Y coordinate to scroll at. Optional when 'app' is provided (auto-aims at window center)."),
        amount: z
          .number()
          .optional()
          .describe(
            "Vertical scroll amount in lines. Positive = down, negative = up. Omit if using 'pages'."
          ),
        pages: z
          .number()
          .optional()
          .describe("Scroll by full pages (1 page ≈ 20 lines). Positive = down, negative = up. Alternative to 'amount'."),
        horizontalAmount: z
          .number()
          .optional()
          .describe(
            "Horizontal scroll amount. Positive = right, negative = left."
          ),
        smooth: z.boolean().optional()
          .describe("If true, break scroll into small 3-line increments with 30ms delays. Smoother animation and more reliable for apps that handle large scroll deltas poorly."),
        modifiers: z.array(z.enum(["cmd", "ctrl", "alt", "shift"])).optional()
          .describe("Modifier keys to hold while scrolling (e.g. ['ctrl'] for Ctrl+scroll = zoom in/out, ['shift'] for horizontal scroll in some apps)"),
        toTop: z.boolean().optional()
          .describe("If true, scroll to top of content (sends large upward scroll). Overrides amount/pages."),
        toBottom: z.boolean().optional()
          .describe("If true, scroll to bottom of content (sends large downward scroll). Overrides amount/pages."),
        app: z.string().optional()
          .describe("App to scroll in. If provided, activates this app first to ensure it receives the scroll event."),
        windowRelative: z.boolean().optional()
          .describe("If true and 'app' is provided, treat x/y as relative to the app window origin (0,0 = top-left of window). Coordinates are converted to screen coordinates automatically."),
        wait: z
          .number()
          .optional()
          .describe("Milliseconds to wait after scrolling. Useful for letting content load."),
        screenshot: z
          .boolean()
          .optional()
          .describe("If true, capture a screenshot after scrolling and include it in the response."),
      }),
    },
    async ({ x: rawX, y: rawY, amount: rawAmount, pages, horizontalAmount, smooth, modifiers, toTop, toBottom, app, windowRelative, wait, screenshot }) => {
      const amount = toTop ? -9999 : toBottom ? 9999 : rawAmount ?? (pages ? pages * 20 : 0);
      // Focus target app if specified
      if (app) {
        await execCommand("/usr/bin/osascript", ["-e",
          `tell application "System Events" to set frontmost of process ${JSON.stringify(app)} to true`
        ], { timeout: 3000 });
      }

      // Auto-detect window center when x/y not provided and app is set
      let x = rawX;
      let y = rawY;
      if (x === undefined || y === undefined) {
        if (app) {
          const winScript = `tell application "System Events" to tell process ${JSON.stringify(app)} to get {position, size} of window 1`;
          const winR = await execCommand("/usr/bin/osascript", ["-e", winScript], { timeout: 5000 });
          const nums = winR.stdout.match(/-?\d+/g)?.map(Number);
          if (nums && nums.length >= 4) {
            x = x ?? (nums[0] + Math.floor(nums[2] / 2));
            y = y ?? (nums[1] + Math.floor(nums[3] / 2));
          }
        }
        if (x === undefined || y === undefined) {
          return {
            content: [{ type: "text", text: "x and y coordinates are required (or provide 'app' to auto-aim at window center)" }],
            isError: true,
          };
        }
      }

      // Convert window-relative coords to screen coords
      if (windowRelative && app && rawX !== undefined && rawY !== undefined) {
        const winScript = `tell application "System Events" to tell process ${JSON.stringify(app)} to get position of window 1`;
        const wr = await execCommand("/usr/bin/osascript", ["-e", winScript], { timeout: 3000 });
        if (wr.exitCode === 0) {
          const nums = wr.stdout.match(/-?\d+/g)?.map(Number);
          if (nums && nums.length >= 2) {
            x = nums[0] + rawX;
            y = nums[1] + rawY;
          }
        }
      }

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
      // CGEvent modifier flags: Shift=0x20000, Ctrl=0x40000, Alt/Opt=0x80000, Cmd=0x100000
      const modFlagMap: Record<string, number> = { shift: 0x20000, ctrl: 0x40000, alt: 0x80000, cmd: 0x100000 };
      const flags = modifiers?.reduce((f, m) => f | (modFlagMap[m] || 0), 0) || 0;
      const flagLine = flags ? `$.CGEventSetFlags(event, ${flags});` : "";

      if (smooth && Math.abs(amount) > 3) {
        // Smooth scroll: break into 3-line increments with delay
        const step = amount > 0 ? 3 : -3;
        const steps = Math.ceil(Math.abs(amount) / 3);
        const smoothScript = `ObjC.import('CoreGraphics');` +
          `for(var i=0;i<${steps};i++){` +
          `var rem=${Math.abs(amount)}-i*3;var a=Math.min(rem,3)*${amount > 0 ? 1 : -1};` +
          `var event=$.CGEventCreateScrollWheelEvent(null,1,2,-a,${-hAmount});` +
          `${flagLine}$.CGEventPost($.kCGHIDEventTap,event);` +
          `$.NSThread.sleepForTimeInterval(0.03);}`;
        const scrollResult = await execCommand(
          "/usr/bin/osascript",
          ["-l", "JavaScript", "-e", smoothScript],
          { timeout: Math.max(5000, steps * 50) }
        );
        if (scrollResult.exitCode !== 0) {
          return {
            content: [{ type: "text", text: `Smooth scroll failed: ${scrollResult.stderr}` }],
            isError: true,
          };
        }
      } else {
        const script = `
ObjC.import('CoreGraphics');
var event = $.CGEventCreateScrollWheelEvent(null, 1, 2, ${-amount}, ${-hAmount});
${flagLine}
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
      }

      const extra = await afterAction(wait, screenshot);
      const modStr = modifiers?.length ? ` [${modifiers.join("+")}]` : "";
      return {
        content: [
          {
            type: "text",
            text: [
              `Scrolled ${amount > 0 ? "down" : "up"} ${Math.abs(amount)} lines`,
              hAmount !== 0 ? `, ${hAmount > 0 ? "right" : "left"} ${Math.abs(hAmount)} lines` : "",
              ` at (${x}, ${y})${modStr}`,
            ].join(""),
          },
          ...extra,
        ],
      };
    }
  );
}
