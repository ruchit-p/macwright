import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { execCommand, textResult, errorResult } from "../utils/exec.js";
import { afterAction, captureScreenHash } from "../utils/capture.js";

export function registerAppleScriptTools(server: McpServer) {
  server.registerTool(
    "run_applescript",
    {
      title: "Run AppleScript",
      description:
        "Execute an AppleScript script and return the result. Supports multi-line scripts. Powerful for automating macOS apps and system features not covered by other tools. Use 'language' param for JXA (JavaScript for Automation).",
      inputSchema: z.object({
        script: z.string().describe("The AppleScript code to execute"),
        language: z
          .enum(["AppleScript", "JavaScript"])
          .optional()
          .default("AppleScript")
          .describe("Script language. 'JavaScript' for JXA (JavaScript for Automation)."),
        timeout: z
          .number()
          .optional()
          .default(30000)
          .describe("Timeout in milliseconds. Default 30000 (30s). Increase for long-running scripts."),
        wait: z.number().optional()
          .describe("Milliseconds to wait after the script finishes. Useful for letting UI changes settle before screenshot."),
        notify: z.boolean().optional()
          .describe("If true, send a macOS notification when the script completes. Shows success/error and elapsed time. Useful for long-running scripts."),
        screenshot: z.boolean().optional()
          .describe("If true, capture a screenshot after running the script."),
        verifyChange: z.boolean().optional()
          .describe("If true, captures a screen hash before and after the script to detect whether the UI changed. Returns screenChanged:bool in result. Adds ~400ms overhead."),
      }),
    },
    async ({ script, language, timeout, wait, notify, screenshot, verifyChange }) => {
      const langFlag = language === "JavaScript" ? "JavaScript" : "AppleScript";
      const t0 = Date.now();
      const asBeforeHash = verifyChange ? await captureScreenHash() : "";
      // execFile (no shell) — safe to pass multi-line scripts directly via -e
      // All other tools in the codebase pass multi-line AppleScript via -e without issues
      const args = langFlag === "JavaScript" ? ["-l", "JavaScript", "-e", script] : ["-e", script];
      const result = await execCommand("/usr/bin/osascript", args, { timeout });

      const elapsed = Date.now() - t0;
      if (result.exitCode !== 0) {
        if (notify) {
          const notifScript = `display notification ${JSON.stringify(`error (exit ${result.exitCode}) (${(elapsed / 1000).toFixed(1)}s)`)} with title "AppleScript"`;
          execCommand("/usr/bin/osascript", ["-e", notifScript], { timeout: 3000 }).catch(() => {});
        }
        return errorResult(`AppleScript error: ${result.stderr}`);
      }
      // Parallelize: notification + afterAction (both independent post-execution operations)
      const notifPromise = notify
        ? execCommand("/usr/bin/osascript", ["-e", `display notification ${JSON.stringify(`completed (${(elapsed / 1000).toFixed(1)}s)`)} with title "AppleScript"`], { timeout: 3000 }).catch(() => {})
        : Promise.resolve();
      const [, extra] = await Promise.all([notifPromise, afterAction(wait, screenshot)]);
      const timingStr = elapsed >= 1000 ? ` (${(elapsed / 1000).toFixed(1)}s)` : "";
      let asChangeNote = "";
      if (verifyChange && asBeforeHash) {
        await new Promise(r => setTimeout(r, 300));
        const afterHash = await captureScreenHash();
        asChangeNote = ` screenChanged:${afterHash !== "" && afterHash !== asBeforeHash}`;
      }
      return textResult((result.stdout.trimEnd() || "(no output)") + timingStr + asChangeNote, ...extra);
    }
  );
}
