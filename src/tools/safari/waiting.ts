import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { execCommand } from "../../utils/exec.js";
import { afterAction, captureScreenshot } from "../../utils/capture.js";
import { runSafariJS, pollForElement, getCurrentPageUrl, getPageNav, buildFindElJS, buildElementCheckJS, buildTimeoutDiagJS, runTimeoutDiag } from "./helpers.js";

export function registerSafariWaitingTools(server: McpServer) {
  server.registerTool(
    "wait_for_element",
    {
      title: "Wait for DOM Element",
      description:
        "Wait until a CSS selector exists in the current Safari page's DOM, or with gone=true, wait for it to disappear. Useful after navigation or AJAX calls when elements appear/disappear asynchronously. Returns when condition is met or times out.",
      inputSchema: z.object({
        selector: z
          .string()
          .describe("CSS selector to wait for (e.g. '#result', '.loaded', '[data-ready]')"),
        text: z
          .string()
          .optional()
          .describe("Filter by text content (substring match). Wait for specific element, e.g. selector='button', text='Submit'."),
        href: z
          .string()
          .optional()
          .describe("Filter by href attribute (substring match). Wait for a specific link, e.g. selector='a', href='/dashboard'."),
        visible: z
          .boolean()
          .optional()
          .describe("If true, also wait for the element to be visible (not display:none, not visibility:hidden, opacity > 0). Default: false (any DOM presence)."),
        minCount: z
          .number()
          .optional()
          .describe("Wait until at least this many matching elements exist. Useful for lazy-loaded lists (e.g. minCount:10 waits for 10 search results). Default: 1 (any match)."),
        gone: z
          .boolean()
          .optional()
          .describe("If true, wait for the element to DISAPPEAR instead of appear. By default checks DOM removal only — add visible:true to also treat CSS-hidden elements (display:none) as 'gone'. Useful for loading overlays, spinners, or modal dialogs."),
        timeout: z
          .number()
          .optional()
          .describe("Max milliseconds to wait. Default 5000."),
        pollInterval: z
          .number()
          .optional()
          .describe("How often to check in ms. Default 200."),
        screenshot: z
          .boolean()
          .optional()
          .describe("If true, capture a screenshot when the condition is met."),
      }),
    },
    async ({ selector, text: textFilter, href: hrefFilter, minCount, visible, gone, timeout = 5000, pollInterval = 200, screenshot }) => {
      const start = Date.now();
      const { expr: findElExpr, stmt: findElStmt } = buildFindElJS(selector, textFilter, hrefFilter);
      const jsCode = buildElementCheckJS(findElExpr, visible);

      if (gone) {
        // Wait for element to DISAPPEAR
        while (Date.now() - start < timeout) {
          const result = await runSafariJS(jsCode, 3000);
          if (result.exitCode !== 0 || result.stdout.trim() !== "found") {
            const elapsed = Date.now() - start;
            const extra = await afterAction(undefined, screenshot);
            const filterDesc = `${textFilter ? ` with text "${textFilter}"` : ""}${hrefFilter ? ` with href "${hrefFilter}"` : ""}`;
            return { content: [{ type: "text", text: `Element "${selector}"${filterDesc} gone after ${elapsed}ms` }, ...extra] };
          }
          await new Promise(res => setTimeout(res, pollInterval));
        }
        const filterDesc = `${textFilter ? ` with text "${textFilter}"` : ""}${hrefFilter ? ` with href "${hrefFilter}"` : ""}`;
        // Diagnostic: show what element is still present + check if hidden + URL in one JS call
        let diag = "";
        let pageUrl = "";
        const hiddenCheck = !visible ? `var s=getComputedStyle(el);if(s.display==="none"||s.visibility==="hidden"||s.opacity==="0")o.hidden=true;else if(!el.offsetParent&&s.position!=="fixed"&&s.position!=="sticky")o.hidden=true;` : "";
        const diagJS = `(function(){${findElStmt}var o={u:location.href};if(el){o.text=(el.innerText||el.textContent||"").replace(/\\s+/g," ").trim().slice(0,60);o.tag=el.tagName.toLowerCase();if(_els.length>1)o.count=_els.length;${hiddenCheck}}return JSON.stringify(o)})()`;
        const diagResult = await runSafariJS(diagJS, 2000);
        if (diagResult.exitCode === 0) {
          try {
            const d = JSON.parse(diagResult.stdout.trim());
            pageUrl = d.u || "";
            if (d.tag) {
              diag = ` (still: <${d.tag}> "${d.text}"${d.count ? `, ${d.count} total` : ""}`;
              if (d.hidden) diag += ` — element is CSS-hidden, try visible:true`;
              diag += `)`;
            }
          } catch {}
        }
        const errShot = screenshot ? await captureScreenshot() : [];
        return {
          content: [{ type: "text", text: `Timeout: element "${selector}"${filterDesc} still present after ${timeout}ms${diag}${pageUrl ? ` (on ${pageUrl})` : ""}` }, ...errShot],
          isError: true,
        };
      }

      // Wait for element to APPEAR — combined check+text in single JS call to avoid extra round-trip
      const needCount = minCount && minCount > 1;
      const checkAndTextJS = needCount
        // minCount mode: count matching elements (optionally filtered by visibility)
        ? visible
          ? `(function(){${findElStmt}var _mc=_els.filter(function(e){var s=getComputedStyle(e);return s.display!=="none"&&s.visibility!=="hidden"&&s.opacity!=="0"&&(e.offsetParent!==null||s.position==="fixed"||s.position==="sticky")}).length;if(_mc<${minCount})return"count:"+_mc;return"found:"+_mc})()`
          : `(function(){${findElStmt}var _mc=_els.length;if(_mc<${minCount})return"count:"+_mc;return"found:"+_mc})()`
        : visible
        ? `(function(){${findElStmt}if(!el)return"not found";var s=getComputedStyle(el);if(s.display==="none"||s.visibility==="hidden"||s.opacity==="0")return"hidden";if(!el.offsetParent&&s.position!=="fixed"&&s.position!=="sticky")return"hidden";return"found:"+(el.innerText||el.textContent||"").replace(/\\s+/g," ").trim().slice(0,100)})()`
        : `(function(){${findElStmt}if(!el)return"not found";return"found:"+(el.innerText||el.textContent||"").replace(/\\s+/g," ").trim().slice(0,100)})()`;
      while (Date.now() - start < timeout) {
        const result = await runSafariJS(checkAndTextJS, 3000);
        const out = result.exitCode === 0 ? result.stdout.trim() : "";
        if (out.startsWith("found:")) {
          const elapsed = Date.now() - start;
          const elText = out.slice(6);
          const extra = await afterAction(undefined, screenshot);
          const filterDesc = `${textFilter ? ` with text "${textFilter}"` : ""}${hrefFilter ? ` with href "${hrefFilter}"` : ""}`;
          if (needCount) {
            return { content: [{ type: "text", text: `Found ${elText} "${selector}"${filterDesc} elements after ${elapsed}ms (wanted >=${minCount})` }, ...extra] };
          }
          const textInfo = elText ? ` — "${elText}"` : "";
          return { content: [{ type: "text", text: `Element "${selector}"${filterDesc} found${visible ? " and visible" : ""} after ${elapsed}ms${textInfo}` }, ...extra] };
        }
        await new Promise(res => setTimeout(res, pollInterval));
      }
      const filterDesc = `${textFilter ? ` with text "${textFilter}"` : ""}${hrefFilter ? ` with href "${hrefFilter}"` : ""}`;
      // Diagnostic: when text/href filter is used, show available elements + URL in one JS call
      let diag = "";
      let pageUrl = "";
      if (textFilter || hrefFilter) {
        const selectorJson = JSON.stringify(selector);
        const diagJS = `(function(){var _ub=document.querySelectorAll(${selectorJson});var d=_ub.length>0?_ub.length+" "+${selectorJson}+" elements: "+Array.from(_ub).slice(0,5).map(function(e){return '"'+(e.innerText||e.textContent||"").replace(/\\s+/g," ").trim().slice(0,40)+'"'}).join(", "):"no "+${selectorJson}+" elements";return JSON.stringify({d:d,u:location.href})})()`;
        const diagResult = await runSafariJS(diagJS, 2000);
        if (diagResult.exitCode === 0) {
          try { const dd = JSON.parse(diagResult.stdout.trim()); diag = `. Found ${dd.d}`; pageUrl = dd.u || ""; } catch { diag = `. Found ${diagResult.stdout.trim()}`; }
        }
      } else {
        // No text/href filter: diagnose whether element exists but is hidden vs truly absent
        const selectorJson = JSON.stringify(selector);
        const diagJS = visible
          ? `(function(){var el=document.querySelector(${selectorJson});var o={u:location.href};if(el){o.exists=true;var s=getComputedStyle(el);if(s.display==="none")o.reason="display:none";else if(s.visibility==="hidden")o.reason="visibility:hidden";else if(s.opacity==="0")o.reason="opacity:0";else if(!el.offsetParent&&s.position!=="fixed"&&s.position!=="sticky")o.reason="detached";o.text=(el.innerText||el.textContent||"").replace(/\\s+/g," ").trim().slice(0,60)}else{o.exists=false}return JSON.stringify(o)})()`
          : `(function(){return JSON.stringify({u:location.href})})()`;
        const diagResult = await runSafariJS(diagJS, 2000);
        if (diagResult.exitCode === 0) {
          try {
            const dd = JSON.parse(diagResult.stdout.trim());
            pageUrl = dd.u || "";
            if (dd.exists && dd.reason) {
              diag = `. Element exists but is hidden (${dd.reason})${dd.text ? `: "${dd.text}"` : ""}`;
            } else if (dd.exists === false) {
              diag = `. Element not in DOM`;
            }
          } catch { pageUrl = await getCurrentPageUrl(); }
        } else {
          pageUrl = await getCurrentPageUrl();
        }
      }
      const errShot = screenshot ? await captureScreenshot() : [];
      const countInfo = needCount ? ` (wanted >=${minCount})` : "";
      return {
        content: [{ type: "text", text: `Timeout: element "${selector}"${filterDesc} not found${visible ? " or not visible" : ""}${countInfo} after ${timeout}ms${diag}${pageUrl ? ` (on ${pageUrl})` : ""}` }, ...errShot],
        isError: true,
      };
    }
  );

  server.registerTool(
    "wait_for_function",
    {
      title: "Wait for JavaScript Condition",
      description:
        "Poll a JavaScript expression in Safari until it returns a truthy value, or until timeout. The most flexible wait tool — use when wait_for_element and wait_for_text don't cover your use case.",
      inputSchema: z.object({
        expression: z.string().describe("JavaScript expression to evaluate. Should return truthy when condition is met. Examples: \"document.readyState === 'complete'\", \"document.querySelectorAll('.item').length > 5\", \"!!window.appReady\""),
        timeout: z.number().optional().describe("Max milliseconds to wait. Default 5000."),
        pollInterval: z.number().optional().describe("How often to check in ms. Default 200."),
        screenshot: z.boolean().optional().describe("If true, capture screenshot when condition is met."),
      }),
    },
    async ({ expression, timeout = 5000, pollInterval = 200, screenshot }) => {
      const start = Date.now();
      const jsCode = `!!(${expression})`;

      while (Date.now() - start < timeout) {
        const result = await runSafariJS(jsCode, 3000);
        if (result.exitCode === 0 && result.stdout.trim() === "true") {
          const elapsed = Date.now() - start;
          const extra = await afterAction(undefined, screenshot);
          return { content: [{ type: "text", text: `Condition met after ${elapsed}ms: ${expression}` }, ...extra] };
        }
        await new Promise(res => setTimeout(res, pollInterval));
      }

      // Evaluate raw expression one more time to show the last value + URL (combined in one JS call)
      let lastVal = "";
      let pageUrl = "";
      const rawResult = await runSafariJS(`JSON.stringify({v:(${expression}),u:location.href})`, 2000);
      if (rawResult.exitCode === 0) {
        try { const d = JSON.parse(rawResult.stdout.trim()); lastVal = `. Last value: ${JSON.stringify(d.v)}`; pageUrl = d.u || ""; } catch {}
      }
      const errShot = screenshot ? await captureScreenshot() : [];
      return {
        content: [{ type: "text", text: `Timeout: condition not met after ${timeout}ms: ${expression}${lastVal}${pageUrl ? ` (on ${pageUrl})` : ""}` }, ...errShot],
        isError: true,
      };
    }
  );

  server.registerTool(
    "wait_for_url",
    {
      title: "Wait for URL Change",
      description:
        "Wait until the current Safari page URL contains (or matches) a specified pattern. Useful after clicking links, submitting forms, or triggering navigation to verify the correct page loaded. Use regex:true for pattern matching (e.g. '/order/\\d+'). Use gone:true to wait for URL to STOP matching.",
      inputSchema: z.object({
        pattern: z.string().describe("String to check if current URL contains (substring match, or regex if regex:true). E.g. '/dashboard' or 'success'. With regex: '/order/\\d+' or 'item/[a-f0-9]+'."),
        regex: z.boolean().optional().describe("If true, treat 'pattern' as a regular expression instead of substring match. Returns the matched portion in the result."),
        gone: z.boolean().optional().describe("If true, wait for URL to STOP matching the pattern. Useful after form submit to wait until you leave the current page."),
        timeout: z.number().optional().describe("Max milliseconds to wait. Default 5000."),
        pollInterval: z.number().optional().describe("How often to check in ms. Default 200."),
        screenshot: z.boolean().optional().describe("If true, capture screenshot when condition is met."),
      }),
    },
    async ({ pattern, regex: useRegex, gone, timeout = 5000, pollInterval = 200, screenshot }) => {
      const start = Date.now();
      const script = `tell application "Safari" to get URL of current tab of window 1`;
      let re: RegExp | null = null;
      if (useRegex) {
        try { re = new RegExp(pattern); } catch (e) {
          return { content: [{ type: "text", text: `Invalid regex: ${e instanceof Error ? e.message : String(e)}` }], isError: true };
        }
      }

      while (Date.now() - start < timeout) {
        const result = await execCommand("/usr/bin/osascript", ["-e", script], { timeout: 3000 });
        if (result.exitCode === 0) {
          const currentUrl = result.stdout.trim();
          const matches = re ? re.test(currentUrl) : currentUrl.includes(pattern);
          if (gone ? !matches : matches) {
            const elapsed = Date.now() - start;
            const nav = await getPageNav();
            const titleStr = nav?.title ? ` "${nav.title}"` : "";
            const extra = await afterAction(undefined, screenshot);
            const verb = gone ? "left" : "matched";
            const matchInfo = re && !gone ? ` (matched: ${currentUrl.match(re)?.[0] || ""})` : "";
            return { content: [{ type: "text", text: `URL ${verb} "${pattern}" after ${elapsed}ms: ${currentUrl}${titleStr}${matchInfo}` }, ...extra] };
          }
        }
        await new Promise(res => setTimeout(res, pollInterval));
      }

      // Get final URL + title for the error message (JS first, AppleScript fallback)
      const nav = await getPageNav();
      let finalUrl = nav?.url || "";
      if (!finalUrl) {
        const fallback = await execCommand("/usr/bin/osascript", ["-e", script], { timeout: 3000 });
        finalUrl = fallback.exitCode === 0 ? fallback.stdout.trim() : "unknown";
      }
      const titleStr = nav?.title ? ` "${nav.title}"` : "";
      const expected = gone ? (useRegex ? "still matches" : "still contains") : (useRegex ? "did not match" : "did not contain");
      const errShot = screenshot ? await captureScreenshot() : [];
      return {
        content: [{ type: "text", text: `Timeout: URL ${expected} "${pattern}" after ${timeout}ms. Current: ${finalUrl}${titleStr}` }, ...errShot],
        isError: true,
      };
    }
  );

  server.registerTool(
    "wait_for_text",
    {
      title: "Wait for Text on Page",
      description:
        "Wait until specific text appears (or disappears with gone=true) in the page body. Unlike wait_for_element (CSS selector), this waits for visible text content — useful for checking AJAX responses, form submission results, loading spinners, or any dynamic text.",
      inputSchema: z.object({
        text: z.string().describe("Text to wait for on the page (substring match, or regex if regex:true)"),
        regex: z.boolean().optional().describe("If true, treat 'text' as a regular expression pattern (e.g. 'Order #\\d+', '\\d+ results'). Returns the matched text in the result."),
        selector: z.string().optional().describe("CSS selector to scope the search (default: document.body)"),
        gone: z.boolean().optional().describe("If true, wait for text to DISAPPEAR instead of appear. Useful for loading spinners, progress messages, or any text that should go away."),
        timeout: z.number().optional().describe("Max milliseconds to wait. Default 5000."),
        pollInterval: z.number().optional().describe("How often to check in ms. Default 200."),
        screenshot: z.boolean().optional().describe("If true, capture a screenshot when the condition is met."),
      }),
    },
    async ({ text, regex, selector, gone, timeout = 5000, pollInterval = 200, screenshot }) => {
      const start = Date.now();
      const root = selector ? `document.querySelector(${JSON.stringify(selector)})` : `document.body`;
      // Always use innerText for visible-only text matching (excludes display:none, <script>, etc.)
      const jsCode = regex
        ? `(function(){var el=${root};if(!el)return "not found";var t=el.innerText;try{var m=t&&t.match(new RegExp(${JSON.stringify(text)}));return m?"found:"+m[0]:"not found"}catch(e){return"error:"+e.message}})()`
        : `(function(){var el=${root};if(!el)return "not found";var t=el.innerText;return t&&t.includes(${JSON.stringify(text)})?"found":"not found"})()`;

      while (Date.now() - start < timeout) {
        const result = await runSafariJS(jsCode, 3000);
        const out = result.exitCode === 0 ? result.stdout.trim() : "";
        // Surface regex errors immediately instead of silently looping until timeout
        if (out.startsWith("error:")) {
          return { content: [{ type: "text", text: `Invalid regex: ${out.slice(6)}` }], isError: true };
        }
        if (gone) {
          if (out === "not found") {
            const elapsed = Date.now() - start;
            const extra = await afterAction(undefined, screenshot);
            return { content: [{ type: "text", text: `Text "${text}" disappeared after ${elapsed}ms` }, ...extra] };
          }
        } else {
          if (regex ? out.startsWith("found:") : out === "found") {
            const elapsed = Date.now() - start;
            const extra = await afterAction(undefined, screenshot);
            const matched = regex && out.startsWith("found:") ? out.slice(6) : "";
            const matchInfo = matched ? ` — matched: "${matched}"` : "";
            return { content: [{ type: "text", text: `Text "${text}" found after ${elapsed}ms${matchInfo}` }, ...extra] };
          }
        }
        await new Promise(res => setTimeout(res, pollInterval));
      }

      // On timeout, check scope element + get URL + text preview in one JS call
      let scopeDiag = "";
      let pageUrl = "";
      let textPreview = "";
      const diagRoot = selector ? `document.querySelector(${JSON.stringify(selector)})` : `document.body`;
      const diagJS = `(function(){var el=${diagRoot};var o={u:location.href};if(!el){o.s=0;}else{o.s=1;var t=(el.innerText||"").replace(/\\s+/g," ").trim();o.preview=t.slice(0,200);o.len=t.length;}return JSON.stringify(o)})()`;
      const diagResult = await runSafariJS(diagJS, 2000);
      if (diagResult.exitCode === 0) {
        try {
          const d = JSON.parse(diagResult.stdout.trim());
          pageUrl = d.u || "";
          if (selector && d.s === 0) scopeDiag = `. Note: scope element "${selector}" not found on page`;
          if (d.preview && !gone) textPreview = `. Visible text (${d.len} chars): "${d.preview}${d.len > 200 ? "..." : ""}"`;
        } catch {}
      }
      const onPage = pageUrl ? ` (on ${pageUrl})` : "";
      const timeoutMsg = gone
        ? `Timeout: text "${text}" still present after ${timeout}ms${scopeDiag}${onPage}`
        : `Timeout: text "${text}" not found after ${timeout}ms${scopeDiag}${textPreview}${onPage}`;
      const errShot = screenshot ? await captureScreenshot() : [];
      return {
        content: [{ type: "text", text: timeoutMsg }, ...errShot],
        isError: true,
      };
    }
  );
}
