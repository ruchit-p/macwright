import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { execCommand, textResult, errorResult } from "../../utils/exec.js";
import { afterAction } from "../../utils/capture.js";
import { SAFARI_NOT_RUNNING_MSG, isSafariNotRunning, waitForPageReady, getPageNav } from "./helpers.js";

export function registerSafariTabTools(server: McpServer) {
  server.registerTool(
    "safari_tabs",
    {
      title: "Safari Tab Management",
      description:
        "List, create, close, or select a browser tab. Use waitUntil with action='new' or 'select' to wait for page load after switching.",
      inputSchema: z.object({
        action: z
          .enum(["list", "new", "close", "select"])
          .describe("Operation to perform"),
        index: z
          .number()
          .optional()
          .describe("Tab index, used for close/select. If omitted for close, current tab is closed."),
        url: z
          .string()
          .optional()
          .describe("URL for new tab (action=new). Also used to select a tab by URL or title substring match (action=select, when index is omitted). E.g. url:'github' matches tabs with 'github' in URL or title."),
        waitUntil: z
          .enum(["load", "domcontentloaded"])
          .optional()
          .describe("For action=new or select: wait for page to reach this state. 'load' = full page load, 'domcontentloaded' = DOM ready."),
        wait: z
          .number()
          .optional()
          .describe("Milliseconds to wait after the action (and after waitUntil if specified)."),
        screenshot: z
          .boolean()
          .optional()
          .describe("If true, capture a screenshot after the action."),
      }),
    },
    async ({ action, index, url, waitUntil, wait, screenshot }) => {
      if (waitUntil && (action === "list" || action === "close")) {
        return errorResult(`waitUntil is only supported for action='new' and 'select' — not '${action}'. Remove waitUntil or use a different action.`);
      }
      if (action === "select" && index !== undefined && url) {
        return errorResult("Cannot combine index and url for select — they are mutually exclusive tab selectors. Use index to select by tab number (1-based), or url to select by URL/title substring match. When both are provided, index takes priority and url is silently ignored.");
      }
      if (action === "close" && url) {
        return errorResult("url has no effect for action='close' — close works by tab index (index param) or closes the current tab. To close a tab by URL, first use action='select' with url to switch to it, then action='close'.");
      }
      if (action === "new" && index !== undefined) {
        return errorResult("index has no effect for action='new' — new always opens a tab at the end. To open and navigate to an existing tab, use action='select' with index instead.");
      }
      let script: string;

      if (action === "list") {
        // NOTE: avoid variable name "result" inside tell block — conflicts with Safari's result property
        script = `set tabOutput to ""
set currentIdx to 0
tell application "Safari"
  set tabCount to count tabs of window 1
  set ct to current tab of window 1
  repeat with i from 1 to tabCount
    set t to tab i of window 1
    if t is ct then set currentIdx to i
    set tabOutput to tabOutput & (i as string) & (ASCII character 9) & (name of t) & (ASCII character 9) & (URL of t) & (ASCII character 10)
  end repeat
end tell
return "current:" & currentIdx & (ASCII character 10) & tabOutput`;
      } else if (action === "new") {
        const targetURL = url ? url.replace(/\\/g, "\\\\").replace(/"/g, '\\"') : "about:blank";
        script = `tell application "Safari"
  tell window 1
    set newTab to make new tab with properties {URL: "${targetURL}"}
    set current tab to newTab
  end tell
  set newIdx to count tabs of window 1
  return "Opened new tab " & newIdx & ": ${targetURL}"
end tell`;
      } else if (action === "close") {
        if (index !== undefined) {
          script = `tell application "Safari"
  tell window 1
    set closedName to name of tab ${index}
    close tab ${index}
    set tc to count tabs
    if tc > 0 then
      return "Closed tab ${index}: " & closedName & ". Now " & tc & " tab(s). Active: " & (URL of current tab) & " " & (name of current tab)
    else
      return "Closed tab ${index}: " & closedName & ". No tabs remaining."
    end if
  end tell
end tell`;
        } else {
          script = `tell application "Safari"
  tell window 1
    set closedName to name of current tab
    close current tab
    set tc to count tabs
    if tc > 0 then
      return "Closed: " & closedName & ". Now " & tc & " tab(s). Active: " & (URL of current tab) & " " & (name of current tab)
    else
      return "Closed: " & closedName & ". No tabs remaining."
    end if
  end tell
end tell`;
        }
      } else if (action === "select") {
        if (index !== undefined) {
          script = `tell application "Safari"
  tell window 1
    set current tab to tab ${index}
  end tell
  return "Switched to tab ${index}: " & (URL of current tab of window 1) & " " & (name of current tab of window 1)
end tell`;
        } else if (url) {
          // Select tab by URL substring match
          const urlPattern = url.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
          script = `tell application "Safari"
  tell window 1
    set tabCount to count tabs
    repeat with i from 1 to tabCount
      set t to tab i
      if (URL of t) contains "${urlPattern}" or (name of t) contains "${urlPattern}" then
        set current tab to t
        return "Switched to tab " & (i as string) & ": " & (URL of t) & " " & (name of t)
      end if
    end repeat
  end tell
  return "error:No tab found matching: ${urlPattern} (checked both URL and title)"
end tell`;
        } else {
          return errorResult("index or url is required for select action");
        }
      } else {
        return errorResult(`Unknown action: ${action}`);
      }

      const result = await execCommand("/usr/bin/osascript", ["-e", script], { timeout: 5000 });
      if (result.exitCode !== 0) {
        const stderr = result.stderr;
        let message = `Tab operation failed: ${stderr}`;
        if (isSafariNotRunning(stderr)) {
          message = SAFARI_NOT_RUNNING_MSG;
        }
        return errorResult(message);
      }

      if (action === "list") {
        const lines = result.stdout.trim().split("\n");
        const currentLine = lines[0]; // "current:N"
        const currentIdx = parseInt(currentLine.split(":")[1], 10);
        const tabs = lines.slice(1).map(line => {
          const parts = line.split("\t");
          const idx = parseInt(parts[0], 10);
          return { index: idx, title: parts[1] || "", url: parts[2] || "", current: idx === currentIdx };
        });
        return textResult(JSON.stringify({ count: tabs.length, currentIndex: currentIdx, tabs }));
      }

      const output = result.stdout.trim();
      if (output.startsWith("error:")) {
        return errorResult(output.substring(6));
      }
      // For "new"/"select" action, support waitUntil + wait + screenshot (consistent with safari_url)
      if (action === "new" || action === "select") {
        const waitInfo = waitUntil ? await waitForPageReady(waitUntil, 150) : "";
        // Parallelize: getPageNav + afterAction (both read-only after page load)
        const [nav, extra] = await Promise.all([
          waitUntil ? getPageNav() : Promise.resolve(null),
          afterAction(wait, screenshot),
        ]);
        const navSuffix = nav ? ` → ${nav.url} "${nav.title}"${nav.h1 ? ` (h1: ${nav.h1})` : ""}` : "";
        return textResult(`${output}${waitInfo}${navSuffix}`, ...extra);
      }
      const extra = await afterAction(wait, screenshot);
      return textResult(output, ...extra);
    }
  );
}
