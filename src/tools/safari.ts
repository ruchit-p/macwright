import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { execCommand } from "../utils/exec.js";
import { afterAction } from "../utils/capture.js";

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
        wait: z
          .number()
          .optional()
          .describe("Milliseconds to wait after navigating. Useful for letting the page load before the next action."),
        screenshot: z
          .boolean()
          .optional()
          .describe("If true, capture a screenshot after navigating and include it in the response."),
      }),
    },
    async ({ url, wait, screenshot }) => {
      if (url) {
        const script = `tell application "Safari" to set URL of current tab of window 1 to "${url.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
        const result = await execCommand("/usr/bin/osascript", ["-e", script], {
          timeout: 5000,
        });
        if (result.exitCode !== 0) {
          const stderr = result.stderr;
          let message = `Failed to navigate: ${stderr}`;
          if (stderr.includes("Invalid index") || stderr.includes("Can't get window 1")) {
            message = "Safari is not running or has no open windows. Use open_app(name: 'Safari') first, then retry safari_url.";
          }
          return {
            content: [{ type: "text", text: message }],
            isError: true,
          };
        }
        const extra = await afterAction(wait, screenshot);
        return {
          content: [{ type: "text", text: `Navigated to: ${url}` }, ...extra],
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
        "Execute JavaScript in the current Safari tab and return the result. Powerful for reading page content, filling forms, clicking elements, or extracting data. No Accessibility permissions needed. REQUIRES: Safari Develop menu enabled, then Develop > Developer Settings > Allow JavaScript from Apple Events (macOS Sonoma+). If you get a permission error, use run_applescript to open Developer Settings via the Develop menu.",
      inputSchema: z.object({
        code: z.string().describe("JavaScript code to execute in the page"),
        wait: z
          .number()
          .optional()
          .describe("Milliseconds to wait after executing. Useful for letting the page react to DOM changes."),
        screenshot: z
          .boolean()
          .optional()
          .describe("If true, capture a screenshot after executing and include it in the response."),
      }),
    },
    async ({ code, wait, screenshot }) => {
      const escaped = code.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
      const script = `tell application "Safari" to do JavaScript "${escaped}" in current tab of window 1`;
      const result = await execCommand("/usr/bin/osascript", ["-e", script], {
        timeout: 15000,
      });
      if (result.exitCode !== 0) {
        const stderr = result.stderr;
        let message = `JavaScript error: ${stderr}`;
        if (stderr.includes("Allow JavaScript from Apple Events")) {
          message = "Safari JavaScript blocked: 'Allow JavaScript from Apple Events' is not enabled.\n\nTo enable (macOS Sonoma+): Use run_applescript to click menu item \"Developer Settings…\" of menu \"Develop\" of menu bar 1 in Safari, then check 'Allow JavaScript from Apple Events'.\n\nOriginal error: " + stderr;
        } else if (stderr.includes("Invalid index") || stderr.includes("Can't get window 1")) {
          message = "Safari is not running or has no open windows. Use open_app(name: 'Safari') first.";
        }
        return {
          content: [{ type: "text", text: message }],
          isError: true,
        };
      }
      const extra = await afterAction(wait, screenshot);
      return {
        content: [{ type: "text", text: result.stdout || "(no output)" }, ...extra],
      };
    }
  );

  server.registerTool(
    "scroll_page",
    {
      title: "Scroll Web Page",
      description:
        "Scroll the current Safari page using JavaScript window.scrollBy(). Works regardless of which app is frontmost — no focus required. Use this instead of scroll for web pages. Returns new scroll position.",
      inputSchema: z.object({
        x: z
          .number()
          .optional()
          .describe("Horizontal scroll in pixels. Positive = right, negative = left. Default 0."),
        y: z
          .number()
          .optional()
          .describe("Vertical scroll in pixels. Positive = down, negative = up. Default 0."),
        smooth: z
          .boolean()
          .optional()
          .describe("Use smooth scrolling animation. Default false (instant)."),
        wait: z
          .number()
          .optional()
          .describe("Milliseconds to wait after scrolling. Useful for letting content load."),
        screenshot: z
          .boolean()
          .optional()
          .describe("If true, capture a screenshot after scrolling."),
      }),
    },
    async ({ x, y, smooth, wait, screenshot }) => {
      const dx = x ?? 0;
      const dy = y ?? 0;
      const behavior = smooth ? "smooth" : "instant";
      const code = `window.scrollBy({ top: ${dy}, left: ${dx}, behavior: '${behavior}' }); [window.scrollX, window.scrollY].join(',')`;
      const escaped = code.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
      const script = `tell application "Safari" to do JavaScript "${escaped}" in current tab of window 1`;
      const result = await execCommand("/usr/bin/osascript", ["-e", script], {
        timeout: 5000,
      });
      if (result.exitCode !== 0) {
        const stderr = result.stderr;
        let message = `Scroll failed: ${stderr}`;
        if (stderr.includes("Allow JavaScript from Apple Events")) {
          message = "Safari JavaScript blocked. Enable: Develop > Developer Settings > Allow JavaScript from Apple Events.";
        } else if (stderr.includes("Can't get window 1") || stderr.includes("Invalid index")) {
          message = "Safari is not running or has no open windows. Use open_app(name: 'Safari') first.";
        }
        return { content: [{ type: "text", text: message }], isError: true };
      }
      const [scrollX, scrollY] = result.stdout.trim().split(",").map(Number);
      const extra = await afterAction(wait, screenshot);
      return {
        content: [
          {
            type: "text",
            text: `Scrolled page by (${dx}px, ${dy}px). New position: scrollX=${scrollX}, scrollY=${scrollY}`,
          },
          ...extra,
        ],
      };
    }
  );

  server.registerTool(
    "find_element",
    {
      title: "Find Element Screen Coordinates",
      description:
        "Find a DOM element in Safari by CSS selector and return its screen coordinates for clicking. Automatically computes screen position from Safari window bounds + viewport offset. Returns center point (x, y) ready for use with click(), plus full bounds. Use this instead of guessing coordinates for web automation.",
      inputSchema: z.object({
        selector: z
          .string()
          .describe("CSS selector to find the element (e.g. '#submit', '[name=\"custname\"]', '.btn-primary')"),
        all: z
          .boolean()
          .optional()
          .describe("If true, return all matching elements instead of just the first. Default false."),
      }),
    },
    async ({ selector, all }) => {
      // Get Safari window bounds via AppleScript
      const boundsScript = `tell application "Safari"
set b to bounds of window 1
return (item 1 of b) & "," & (item 2 of b) & "," & (item 3 of b) & "," & (item 4 of b)
end tell`;
      const boundsResult = await execCommand("/usr/bin/osascript", ["-e", boundsScript], { timeout: 3000 });
      if (boundsResult.exitCode !== 0) {
        return {
          content: [{ type: "text", text: `Failed to get Safari window bounds: ${boundsResult.stderr}` }],
          isError: true,
        };
      }
      // AppleScript returns like "100, ,, 100, ,, 1300, ,, 900" (with spaces around commas sometimes)
      const rawParts = boundsResult.stdout.trim().replace(/\s/g, "").split(",").map(Number);
      if (rawParts.length !== 4 || rawParts.some(isNaN)) {
        return {
          content: [{ type: "text", text: `Unexpected Safari bounds format: ${boundsResult.stdout}` }],
          isError: true,
        };
      }
      const [, , winRight, winBottom] = rawParts;

      // Get viewport dimensions and element rect via JS
      const escapedSelector = selector.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
      const jsCode = all
        ? `(function() {
  const els = document.querySelectorAll("${escapedSelector}");
  if (!els.length) return JSON.stringify({error: "No elements found for selector: ${escapedSelector}"});
  const vw = window.innerWidth; const vh = window.innerHeight;
  const results = Array.from(els).map(el => {
    const r = el.getBoundingClientRect();
    return {left: Math.round(r.left), top: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height), text: (el.textContent||'').trim().slice(0,50)};
  });
  return JSON.stringify({innerWidth: vw, innerHeight: vh, elements: results});
})()`
        : `(function() {
  const el = document.querySelector("${escapedSelector}");
  if (!el) return JSON.stringify({error: "No element found for selector: ${escapedSelector}"});
  const r = el.getBoundingClientRect();
  const vw = window.innerWidth; const vh = window.innerHeight;
  return JSON.stringify({innerWidth: vw, innerHeight: vh, rect: {left: Math.round(r.left), top: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height)}, text: (el.textContent||'').trim().slice(0,50)});
})()`;

      const escapedJs = jsCode.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
      const jsScript = `tell application "Safari" to do JavaScript "${escapedJs}" in current tab of window 1`;
      const jsResult = await execCommand("/usr/bin/osascript", ["-e", jsScript], { timeout: 10000 });
      if (jsResult.exitCode !== 0) {
        return {
          content: [{ type: "text", text: `JS error: ${jsResult.stderr}` }],
          isError: true,
        };
      }

      let data: { error?: string; innerWidth?: number; innerHeight?: number; rect?: { left: number; top: number; width: number; height: number }; elements?: Array<{ left: number; top: number; width: number; height: number; text: string }>; text?: string };
      try {
        data = JSON.parse(jsResult.stdout.trim());
      } catch {
        return {
          content: [{ type: "text", text: `Failed to parse JS result: ${jsResult.stdout}` }],
          isError: true,
        };
      }
      if (data.error) {
        return { content: [{ type: "text", text: data.error }], isError: true };
      }

      const { innerWidth, innerHeight } = data as { innerWidth: number; innerHeight: number };
      // Viewport offset from window origin
      // viewport_left = window_right - innerWidth (works with or without sidebar)
      // viewport_top = window_bottom - innerHeight (accounts for toolbar height)
      const viewportLeft = winRight - innerWidth;
      const viewportTop = winBottom - innerHeight;

      if (all && data.elements) {
        const elements = data.elements.map(e => {
          const screenLeft = viewportLeft + e.left;
          const screenTop = viewportTop + e.top;
          return {
            x: screenLeft + Math.round(e.width / 2),
            y: screenTop + Math.round(e.height / 2),
            bounds: { left: screenLeft, top: screenTop, width: e.width, height: e.height },
            text: e.text,
          };
        });
        return { content: [{ type: "text", text: JSON.stringify({ count: elements.length, elements }) }] };
      }

      const rect = (data as { rect: { left: number; top: number; width: number; height: number }; text: string }).rect;
      const screenLeft = viewportLeft + rect.left;
      const screenTop = viewportTop + rect.top;
      const cx = screenLeft + Math.round(rect.width / 2);
      const cy = screenTop + Math.round(rect.height / 2);
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify({
              x: cx,
              y: cy,
              bounds: { left: screenLeft, top: screenTop, width: rect.width, height: rect.height },
              text: (data as { text: string }).text,
            }),
          },
        ],
      };
    }
  );
}
