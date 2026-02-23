import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { execCommand } from "../../utils/exec.js";
import { afterAction } from "../../utils/capture.js";
import { SAFARI_NOT_RUNNING_MSG, isSafariNotRunning, runSafariJS, waitForPageReady, getCurrentPageUrl, getPageNav } from "./helpers.js";

export function registerSafariNavigationTools(server: McpServer) {
  server.registerTool(
    "safari_url",
    {
      title: "Safari Navigate",
      description:
        "Navigate Safari to a URL or get the current URL. Much more reliable than clicking the address bar. Works without Accessibility permissions. Auto-opens Safari if not running.",
      inputSchema: z.object({
        url: z
          .string()
          .optional()
          .describe(
            "URL to navigate to. If omitted, returns the current URL."
          ),
        waitUntil: z
          .enum(["load", "domcontentloaded"])
          .optional()
          .describe("Wait for page to reach this state before returning. 'load' waits for full page load (readyState=complete), 'domcontentloaded' waits for DOM ready (readyState!=loading). More reliable than fixed 'wait' ms."),
        wait: z
          .number()
          .optional()
          .describe("Milliseconds to wait after navigating (and after waitUntil if specified). Useful for letting the page load before the next action."),
        screenshot: z
          .boolean()
          .optional()
          .describe("If true, capture a screenshot after navigating and include it in the response."),
      }),
    },
    async ({ url, waitUntil, wait, screenshot }) => {
      if (url) {
        // Capture current URL before navigating (for reliable navigation-start detection)
        let prevUrl: string | undefined;
        if (waitUntil) {
          const prevCheck = await runSafariJS("location.href", 1000);
          if (prevCheck.exitCode === 0) prevUrl = prevCheck.stdout.trim();
        }
        const escapedUrl = url.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
        // Navigate and bring Safari to front (so screenshots show Safari, not the calling app)
        const script = `tell application "Safari"
set URL of current tab of window 1 to "${escapedUrl}"
activate
end tell`;
        let result = await execCommand("/usr/bin/osascript", ["-e", script], {
          timeout: 5000,
        });
        if (result.exitCode !== 0) {
          const stderr = result.stderr;
          if (isSafariNotRunning(stderr)) {
            // Auto-launch Safari and retry
            await execCommand("open", ["-a", "Safari"], { timeout: 5000 });
            // Wait for Safari to open a window
            await new Promise((r) => setTimeout(r, 2000));
            result = await execCommand("/usr/bin/osascript", ["-e", script], { timeout: 5000 });
          }
          if (result.exitCode !== 0) {
            // Empty stderr often means a context menu, dialog, or sheet is blocking Safari.
            // Try pressing Escape to dismiss and retry once.
            if (!result.stderr.trim()) {
              await execCommand("/usr/bin/osascript", ["-e", `tell application "System Events" to key code 53`], { timeout: 2000 });
              await new Promise((r) => setTimeout(r, 300));
              result = await execCommand("/usr/bin/osascript", ["-e", script], { timeout: 5000 });
            }
            if (result.exitCode !== 0) {
              const errDetail = result.stderr.trim() || "Safari may be blocked by a context menu, dialog, or sheet. Try pressing Escape to dismiss it.";
              return {
                content: [{ type: "text", text: `Failed to navigate: ${errDetail}` }],
                isError: true,
              };
            }
          }
        }
        // Wait for navigation to start (AppleScript set URL is async — readyState may still be
        // "complete" from old page). Pass previousUrl so phase 1 also checks URL change,
        // which reliably detects cross-origin navigation start (DNS+TLS can delay readyState change).
        const waitInfo = waitUntil ? await waitForPageReady(waitUntil, 150, prevUrl) : "";
        // Check final URL + title (URL may differ from requested after redirects)
        let finalUrl = url;
        let titleStr = "";
        if (waitUntil) {
          const nav = await getPageNav();
          if (nav) { finalUrl = nav.url; titleStr = nav.title ? ` "${nav.title}"` : ""; if (nav.h1) titleStr += ` (h1: ${nav.h1})`; }
        }
        const extra = await afterAction(wait, screenshot);
        return {
          content: [{ type: "text", text: `Navigated to: ${finalUrl}${titleStr}${waitInfo}` }, ...extra],
        };
      }

      // Get current URL + title + h1
      const nav = await getPageNav();
      if (nav) {
        const h1Str = nav.h1 ? ` (h1: ${nav.h1})` : "";
        return { content: [{ type: "text", text: `${nav.url} "${nav.title}"${h1Str}` }] };
      }
      // Fallback to AppleScript if JS fails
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
    "safari_navigate_back",
    {
      title: "Safari Navigate Back",
      description: "Go back to the previous page in the Safari history. Equivalent to clicking the back button or pressing Cmd+[.",
      inputSchema: z.object({
        waitUntil: z.enum(["load", "domcontentloaded"]).optional().describe("Wait for page to reach this state after navigating back."),
        wait: z.number().optional().describe("Milliseconds to wait after navigating. Useful for page load."),
        screenshot: z.boolean().optional().describe("If true, capture a screenshot after navigating."),
      }),
    },
    async ({ waitUntil, wait, screenshot }) => {
      // Capture URL before navigation for reliable navigation-start detection
      let prevUrl: string | undefined;
      if (waitUntil) {
        const pu = await runSafariJS("location.href", 1000);
        if (pu.exitCode === 0) prevUrl = pu.stdout.trim();
      }
      const script = `tell application "Safari"\ndo JavaScript "history.back()" in current tab of window 1\nactivate\nend tell`;
      const result = await execCommand("/usr/bin/osascript", ["-e", script], { timeout: 5000 });
      if (result.exitCode !== 0) {
        const stderr = result.stderr;
        if (isSafariNotRunning(stderr)) {
          return { content: [{ type: "text", text: SAFARI_NOT_RUNNING_MSG }], isError: true };
        }
        return { content: [{ type: "text", text: `Navigate back failed: ${stderr}` }], isError: true };
      }
      const waitInfo = waitUntil ? await waitForPageReady(waitUntil, 100, prevUrl) : "";
      // Fetch URL + title + h1 after navigation to confirm where we landed
      const nav = await getPageNav();
      const urlStr = nav ? ` to ${nav.url} "${nav.title}"${nav.h1 ? ` (h1: ${nav.h1})` : ""}` : "";
      const extra = await afterAction(wait, screenshot);
      return { content: [{ type: "text", text: `Navigated back${urlStr}${waitInfo}` }, ...extra] };
    }
  );

  server.registerTool(
    "safari_navigate_forward",
    {
      title: "Safari Navigate Forward",
      description: "Go forward in the Safari history. Equivalent to clicking the forward button or pressing Cmd+].",
      inputSchema: z.object({
        waitUntil: z.enum(["load", "domcontentloaded"]).optional().describe("Wait for page to reach this state after navigating forward."),
        wait: z.number().optional().describe("Milliseconds to wait after navigating. Useful for page load."),
        screenshot: z.boolean().optional().describe("If true, capture a screenshot after navigating."),
      }),
    },
    async ({ waitUntil, wait, screenshot }) => {
      let prevUrl: string | undefined;
      if (waitUntil) {
        const pu = await runSafariJS("location.href", 1000);
        if (pu.exitCode === 0) prevUrl = pu.stdout.trim();
      }
      const script = `tell application "Safari"\ndo JavaScript "history.forward()" in current tab of window 1\nactivate\nend tell`;
      const result = await execCommand("/usr/bin/osascript", ["-e", script], { timeout: 5000 });
      if (result.exitCode !== 0) {
        const stderr = result.stderr;
        if (isSafariNotRunning(stderr)) {
          return { content: [{ type: "text", text: SAFARI_NOT_RUNNING_MSG }], isError: true };
        }
        return { content: [{ type: "text", text: `Navigate forward failed: ${stderr}` }], isError: true };
      }
      const waitInfo = waitUntil ? await waitForPageReady(waitUntil, 100, prevUrl) : "";
      const nav = await getPageNav();
      const urlStr = nav ? ` to ${nav.url} "${nav.title}"${nav.h1 ? ` (h1: ${nav.h1})` : ""}` : "";
      const extra = await afterAction(wait, screenshot);
      return { content: [{ type: "text", text: `Navigated forward${urlStr}${waitInfo}` }, ...extra] };
    }
  );

  server.registerTool(
    "safari_reload",
    {
      title: "Safari Reload",
      description: "Reload the current Safari page. Equivalent to pressing Cmd+R. Useful after making changes or waiting for dynamic content.",
      inputSchema: z.object({
        waitUntil: z
          .enum(["load", "domcontentloaded"])
          .optional()
          .describe("Wait for page to reach this state after reload. 'load' = readyState complete, 'domcontentloaded' = DOM ready."),
        wait: z.number().optional().describe("Milliseconds to wait after reloading (and after waitUntil if specified). Useful for page load."),
        screenshot: z.boolean().optional().describe("If true, capture a screenshot after reloading."),
      }),
    },
    async ({ waitUntil, wait, screenshot }) => {
      const script = `tell application "Safari"\ndo JavaScript "location.reload()" in current tab of window 1\nactivate\nend tell`;
      const result = await execCommand("/usr/bin/osascript", ["-e", script], { timeout: 5000 });
      if (result.exitCode !== 0) {
        const stderr = result.stderr;
        if (isSafariNotRunning(stderr)) {
          return { content: [{ type: "text", text: SAFARI_NOT_RUNNING_MSG }], isError: true };
        }
        return { content: [{ type: "text", text: `Reload failed: ${stderr}` }], isError: true };
      }
      // 100ms initial delay: after reload, readyState may briefly be 'complete' from old page
      const waitInfo = waitUntil ? await waitForPageReady(waitUntil, 100) : "";
      const nav = await getPageNav();
      const urlStr = nav ? ` ${nav.url} "${nav.title}"${nav.h1 ? ` (h1: ${nav.h1})` : ""}` : "";
      const extra = await afterAction(wait, screenshot);
      return { content: [{ type: "text", text: `Page reloaded${urlStr}${waitInfo}` }, ...extra] };
    }
  );

  server.registerTool(
    "safari_js",
    {
      title: "Safari Execute JavaScript",
      description:
        "Execute JavaScript in the current Safari tab and return the result. Powerful for reading page content, filling forms, clicking elements, or extracting data. No Accessibility permissions needed. REQUIRES: Safari Develop menu enabled, then Develop > Developer Settings > Allow JavaScript from Apple Events (macOS Sonoma+). If you get a permission error, use run_applescript to open Developer Settings via the Develop menu. Code can be a single expression (`document.title`), multi-statement code (`var x = 5; x + 10` — returns last expression), or multi-line with return statements — top-level `return` is auto-wrapped in an IIFE. For complex code, use `(function() { ... return value; })()` pattern explicitly. Supports `await` — async code is automatically detected and polled for completion (e.g. `await fetch(url).then(r => r.json())`).",
      inputSchema: z.object({
        code: z.string().describe("JavaScript code to execute in the page"),
        iframe: z.string().optional().describe("CSS selector of an iframe to execute code inside (e.g. '#mce_0_ifr', 'iframe[name=\"editor\"]'). Code runs in the iframe's context where document/window refer to the iframe's document/window. Only works for same-origin iframes."),
        timeout: z.number().optional().describe("Max execution time in milliseconds. Default 15000 (15s). Increase for slow API calls or heavy computations."),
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
    async ({ code, iframe, timeout: jsTimeout, wait, screenshot }) => {
      const trimmed = code.trim();
      // Wrap in try/catch so runtime exceptions are surfaced instead of returning empty.
      // Two paths: code with explicit `return` needs inner IIFE; expressions use `return (CODE)`.
      // Smart result serializer: JSON for objects/arrays, String for primitives, error prefix for exceptions
      const ser = `function __s(v){if(v===undefined)return"(no return value)";if(v===null||typeof v==="boolean"||typeof v==="number")return String(v);if(typeof v==="string")return v||'""';try{return JSON.stringify(v)}catch(e2){return String(v)}}`;
      // Detect top-level `return` (not inside nested functions/arrow functions/brackets)
      // by tracking brace depth — `return` at depth 0 means the code needs IIFE wrapping
      // Shared scanner: iterates s, skipping strings/comments/nested braces,
      // and calls cb(char, index, s) at each top-level (depth 0) position.
      // cb can return true to short-circuit (scanTopLevel returns true).
      function scanTopLevel(s: string, cb: (ch: string, i: number, s: string) => boolean | void): boolean {
        let depth = 0;
        for (let i = 0; i < s.length; i++) {
          const ch = s[i];
          if (ch === "{" || ch === "(" || ch === "[") { depth++; continue; }
          if (ch === "}" || ch === ")" || ch === "]") { depth--; continue; }
          if (depth === 0 && cb(ch, i, s)) return true;
          // Skip strings
          if (ch === "'") { i++; while (i < s.length && s[i] !== "'") { if (s[i] === "\\") i++; i++; } continue; }
          if (ch === "`") { i++; while (i < s.length && s[i] !== "`") { if (s[i] === "\\") i++; i++; } continue; }
          if (ch === '"') { i++; while (i < s.length && s[i] !== '"') { if (s[i] === "\\") i++; i++; } continue; }
          // Skip comments
          if (ch === "/" && i + 1 < s.length && s[i + 1] === "/") { i += 2; while (i < s.length && s[i] !== "\n") i++; continue; }
          if (ch === "/" && i + 1 < s.length && s[i + 1] === "*") { i += 2; while (i < s.length && !(s[i] === "*" && i + 1 < s.length && s[i + 1] === "/")) i++; i++; continue; }
        }
        return false;
      }
      const hasReturn = scanTopLevel(trimmed, (_ch, i, s) => !!s.slice(i).match(/^return[\s;(]/)) && !/^\s*\(function/.test(trimmed);
      // Detect multi-statement code: has top-level semicolons (not just inside strings/braces).
      // Single expressions like `document.title` work as `return __s(expr)`, but
      // `var x = 5; x + 10` becomes SyntaxError when wrapped that way.
      // For multi-statement code, split at last top-level semicolon and return the tail expr.
      let _lastSemiPos = -1;
      scanTopLevel(trimmed, (ch, i) => { if (ch === ";") _lastSemiPos = i; });
      // Strip leading comments from a string (line comments // and block comments /**/)
      function stripLeadingComments(s: string): string {
        let r = s;
        while (true) {
          r = r.trimStart();
          if (r.startsWith("//")) { const nl = r.indexOf("\n"); r = nl < 0 ? "" : r.slice(nl + 1); continue; }
          if (r.startsWith("/*")) { const end = r.indexOf("*/"); r = end < 0 ? "" : r.slice(end + 2); continue; }
          break;
        }
        return r;
      }
      const lastSemi = hasReturn ? -1 : _lastSemiPos;
      // Detect statement-level code that can't be wrapped as `return __s(CODE)`:
      // 1. Has top-level semicolons (multi-statement like `var x = 5; x + 10`)
      // 2. Starts with a statement keyword (bare `var x = {a:1}`, `if(...){}`, `for(...){}`)
      const startsWithStmt = /^(var|let|const|if|for|while|do|switch|try|throw|class|function)\b/.test(trimmed);
      const isStatement = !hasReturn && (lastSemi >= 0 || startsWithStmt);
      let processedCode: string;
      if (iframe) {
        // Execute code inside an iframe's contentWindow context (same-origin only)
        const iframeSel = JSON.stringify(iframe);
        let iframeBody: string;
        if (hasReturn) {
          iframeBody = trimmed;
        } else if (isStatement && lastSemi >= 0) {
          const stmts = trimmed.slice(0, lastSemi + 1);
          const rawTail = trimmed.slice(lastSemi + 1);
          const tail = stripLeadingComments(rawTail);
          iframeBody = tail ? `${stmts}${rawTail.slice(0, rawTail.length - tail.length)}return ${tail}` : `${stmts}`;
        } else if (isStatement) {
          iframeBody = trimmed;
        } else {
          iframeBody = `return ${trimmed}`;
        }
        const codeStr = JSON.stringify(iframeBody);
        processedCode = `(function(){${ser};try{var f=document.querySelector(${iframeSel});if(!f)return"__safari_js_error__: iframe not found: "+${iframeSel};var w=f.contentWindow;if(!w)return"__safari_js_error__: cannot access iframe (cross-origin?)";var fn=new w.Function(${codeStr});return __s(fn())}catch(e){return"__safari_js_error__: "+(e&&e.message?e.message:String(e))}})()`;
      } else if (isStatement) {
        // Statement-level code: split at last top-level semicolon and return the tail expr.
        // "var x = 5; x + 10" → "var x = 5; return __s(x + 10)"
        // "var x = 5; // comment\nx + 10" → strip comment from tail → "var x = 5; // comment\nreturn __s(x + 10)"
        // "var x = {a: 1}" (no semi) → "var x = {a: 1}; return __s(void 0)"
        let body: string;
        if (lastSemi >= 0) {
          const stmts = trimmed.slice(0, lastSemi + 1);
          const rawTail = trimmed.slice(lastSemi + 1);
          const tail = stripLeadingComments(rawTail);
          body = tail ? `${stmts}${rawTail.slice(0, rawTail.length - tail.length)}return __s(${tail})` : `${stmts}return __s(void 0)`;
        } else {
          // Bare statement without semicolons — execute and return void 0
          body = `${trimmed};return __s(void 0)`;
        }
        processedCode = `(function(){${ser};try{${body}}catch(e){return"__safari_js_error__: "+(e&&e.message?e.message:String(e))}})()`;
      } else {
        processedCode = hasReturn
          ? `(function(){${ser};try{return __s((function(){${trimmed}})())}catch(e){return"__safari_js_error__: "+(e&&e.message?e.message:String(e))}})()`
          : `(function(){${ser};try{return __s(${trimmed})}catch(e){return"__safari_js_error__: "+(e&&e.message?e.message:String(e))}})()`;
      }
      // Detect top-level `await` — needs async execution with polling pattern
      // Note: async + iframe not supported (polling uses main document's window.__sjsR)
      const hasAwait = !iframe && scanTopLevel(trimmed, (_ch, i, s) => !!s.slice(i).match(/^await[\s(]/));

      const effectiveTimeout = jsTimeout || 15000;
      let script: string;

      if (hasAwait) {
        // Async path: wrap code in async IIFE, store result in global, poll from AppleScript.
        // The `do JavaScript` call returns immediately (Promise → {}), then we poll.
        const asyncSer = ser;
        // Build the async body: if user code has `return`, wrap in async inner fn;
        // if multi-statement, auto-return last expression; otherwise wrap as expression
        let asyncBody: string;
        if (hasReturn) {
          asyncBody = `return __s(await (async function(){${trimmed}})())`;
        } else if (isStatement && lastSemi >= 0) {
          const stmts = trimmed.slice(0, lastSemi + 1);
          const rawTail = trimmed.slice(lastSemi + 1);
          const tail = stripLeadingComments(rawTail);
          asyncBody = tail ? `${stmts}${rawTail.slice(0, rawTail.length - tail.length)}return __s(await (${tail}))` : `${stmts}return __s(void 0)`;
        } else if (isStatement) {
          asyncBody = `${trimmed};return __s(void 0)`;
        } else {
          asyncBody = `return __s(await (${trimmed}))`;
        }
        const asyncCode = `(function(){${asyncSer};window.__sjsR=undefined;(async function(){${asyncBody}})().then(function(r){window.__sjsR={v:r}}).catch(function(e){window.__sjsR={e:"__safari_js_error__: "+(e&&e.message?e.message:String(e))}})})()`;
        const escapedStart = asyncCode.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
        const pollCode = `(function(){var r=window.__sjsR;if(r===undefined)return"__pending__";delete window.__sjsR;return r.e||r.v})()`;
        const escapedPoll = pollCode.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
        // AppleScript: start async, then poll every 100ms until result or timeout
        const pollCount = Math.max(10, Math.floor(effectiveTimeout / 100));
        script = `try\ntell application "Safari"\ndo JavaScript "${escapedStart}" in current tab of window 1\nrepeat ${pollCount} times\ndelay 0.1\nset r to do JavaScript "${escapedPoll}" in current tab of window 1\nif r is not "__pending__" then return r\nend repeat\nreturn "__safari_js_error__: async operation timed out after ${effectiveTimeout}ms"\nend tell\non error errMsg\nreturn "__safari_js_error__: " & errMsg\nend try`;
      } else {
        // Sync path: existing approach
        // Use AppleScript try/on error to catch SyntaxErrors that bypass JS-level try/catch.
        // Normal runSafariJS returns empty stdout + exit 0 for SyntaxErrors, producing "(no output)".
        const escaped = processedCode.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
        script = `try\ntell application "Safari" to do JavaScript "${escaped}" in current tab of window 1\non error errMsg\nreturn "__safari_js_error__: " & errMsg\nend try`;
      }

      const t0 = Date.now();
      // For async path, give execCommand extra headroom so AppleScript can return its own
      // "async operation timed out" error message before exec kills the process.
      const execTimeout = hasAwait ? effectiveTimeout + 3000 : effectiveTimeout;
      const result = await execCommand("/usr/bin/osascript", ["-e", script], { timeout: execTimeout });
      if (result.exitCode !== 0) {
        const stderr = result.stderr;
        let message: string;
        if (result.timedOut || (stderr.trim() === "" && result.exitCode !== 0)) {
          const elapsedMs = Date.now() - t0;
          const pageUrl = await getCurrentPageUrl();
          message = `JavaScript timed out after ${elapsedMs}ms. The code took too long to execute. Increase the timeout param or simplify the code.${pageUrl ? ` (on ${pageUrl})` : ""}`;
        } else if (stderr.includes("Allow JavaScript from Apple Events")) {
          message = "Safari JavaScript blocked: 'Allow JavaScript from Apple Events' is not enabled.\n\nTo enable (macOS Sonoma+): Use run_applescript to click menu item \"Developer Settings…\" of menu \"Develop\" of menu bar 1 in Safari, then check 'Allow JavaScript from Apple Events'.\n\nOriginal error: " + stderr;
        } else if (isSafariNotRunning(stderr)) {
          message = SAFARI_NOT_RUNNING_MSG;
        } else {
          const pageUrl = await getCurrentPageUrl();
          message = `JavaScript error: ${stderr}${pageUrl ? ` (on ${pageUrl})` : ""}`;
        }
        return {
          content: [{ type: "text", text: message }],
          isError: true,
        };
      }
      const output = result.stdout.trim();
      if (output.startsWith("__safari_js_error__: ")) {
        const pageUrl = await getCurrentPageUrl();
        return { content: [{ type: "text", text: `JavaScript error: ${output.slice(21)}${pageUrl ? ` (on ${pageUrl})` : ""}` }], isError: true };
      }
      const elapsed = Date.now() - t0;
      const extra = await afterAction(wait, screenshot);
      const timingSuffix = elapsed >= 1000 ? ` (${(elapsed / 1000).toFixed(1)}s)` : "";
      return {
        content: [{ type: "text", text: (output || "(no output)") + timingSuffix }, ...extra],
      };
    }
  );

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
          return { content: [{ type: "text", text: "index or url is required for select action" }], isError: true };
        }
      } else {
        return { content: [{ type: "text", text: `Unknown action: ${action}` }], isError: true };
      }

      const result = await execCommand("/usr/bin/osascript", ["-e", script], { timeout: 5000 });
      if (result.exitCode !== 0) {
        const stderr = result.stderr;
        let message = `Tab operation failed: ${stderr}`;
        if (isSafariNotRunning(stderr)) {
          message = SAFARI_NOT_RUNNING_MSG;
        }
        return { content: [{ type: "text", text: message }], isError: true };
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
        return { content: [{ type: "text", text: JSON.stringify({ count: tabs.length, currentIndex: currentIdx, tabs }) }] };
      }

      const output = result.stdout.trim();
      if (output.startsWith("error:")) {
        return { content: [{ type: "text", text: output.substring(6) }], isError: true };
      }
      // For "new"/"select" action, support waitUntil + wait + screenshot (consistent with safari_url)
      if (action === "new" || action === "select") {
        const waitInfo = waitUntil ? await waitForPageReady(waitUntil, 150) : "";
        let navSuffix = "";
        if (waitUntil) {
          const nav = await getPageNav();
          if (nav) navSuffix = ` → ${nav.url} "${nav.title}"${nav.h1 ? ` (h1: ${nav.h1})` : ""}`;
        }
        const extra = await afterAction(wait, screenshot);
        return { content: [{ type: "text", text: `${output}${waitInfo}${navSuffix}` }, ...extra] };
      }
      const extra = await afterAction(wait, screenshot);
      return { content: [{ type: "text", text: output }, ...extra] };
    }
  );
}
