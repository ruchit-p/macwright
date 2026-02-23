import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { execCommand } from "../../utils/exec.js";
import { afterAction, captureScreenshot } from "../../utils/capture.js";
import { isScreenLocked } from "../../utils/screen-lock.js";
import { runSafariJS, pollForElement, getCurrentPageUrl, buildFindElJS, buildElementCheckJS, buildErrDiagJS, buildTimeoutDiagJS, runTimeoutDiag, buildTextMatchJS, buildMouseEventModStr, buildCliclickArgs, buildClickResultObj, buildVisibleTextJS, applyNavInfo, findElementScreenCoords, waitForPageReady, isSafariNotRunning, SAFARI_NOT_RUNNING_MSG, type ClickData } from "./helpers.js";

export function registerSafariElementTools(server: McpServer) {
  server.registerTool(
    "find_element",
    {
      title: "Find Element Screen Coordinates",
      description:
        "Find a DOM element in Safari by CSS selector and return its screen coordinates for clicking. Automatically computes screen position from Safari window bounds + viewport offset. Returns center point (x, y) ready for use with click(). Includes aria-label when present. Form elements (input/textarea/select) also include type, name, checked, value, disabled, and required. Use this instead of guessing coordinates for web automation.",
      inputSchema: z.object({
        selector: z
          .string()
          .describe("CSS selector to find the element (e.g. '#submit', '[name=\"custname\"]', '.btn-primary')"),
        text: z
          .string()
          .optional()
          .describe("Filter elements by visible text content (substring match). Only elements whose text includes this string are returned."),
        href: z
          .string()
          .optional()
          .describe("Filter elements by href attribute (substring match). Only elements whose href contains this string are returned. Useful for finding links by URL pattern."),
        all: z
          .boolean()
          .optional()
          .describe("If true, return all matching elements instead of just the first. Default false."),
        index: z
          .number()
          .optional()
          .describe("When not using all:true, return the Nth matching element (0-based) instead of the first. Useful after find_element(all:true) to inspect a specific match."),
        maxResults: z
          .number()
          .optional()
          .describe("Maximum elements to return in all:true mode. Default 50. Increase for large lists."),
        offset: z
          .number()
          .optional()
          .describe("Skip the first N matching elements in all:true mode. Use with maxResults to paginate (e.g. offset:50, maxResults:50 for elements 51-100). Default: 0."),
        timeout: z
          .number()
          .optional()
          .describe("Auto-wait: max milliseconds to wait for the element to appear before returning. Polls every 200ms. If omitted, fails immediately when element not found."),
      }),
    },
    async ({ selector, text, href, all, index, maxResults, offset: elemOffset, timeout }) => {
      // If timeout specified, poll until element appears
      if (timeout !== undefined) {
        const findEl = buildFindElJS(selector, text, href, all ? undefined : (index ?? 0));
        const checkJS = buildElementCheckJS(findEl.expr);
        const found = await pollForElement(checkJS, timeout);
        if (!found) {
          const selectorJson2 = JSON.stringify(selector);
          const diag = await runTimeoutDiag(selectorJson2, text, href);
          const url = await getCurrentPageUrl();
          const filterDesc = `${text ? ` with text "${text}"` : ""}${href ? ` with href "${href}"` : ""}`;
          return {
            content: [{ type: "text", text: `Timed out after ${timeout}ms waiting for element: ${selector}${filterDesc}${diag}${url ? ` (on ${url})` : ""}` }],
            isError: true,
          };
        }
      }
      // JS-only viewport calculation: screenX/Y + (outerWidth/Height - innerWidth/Height)
      // Eliminates the need for AppleScript bounds call (~300ms savings)
      const selJson = JSON.stringify(selector);
      const filterVars: string[] = [];
      const filterChecks: string[] = [];
      if (text) { filterVars.push(buildTextMatchJS(text)); filterChecks.push(`_tm(el)`); }
      if (href) { filterVars.push(`var _hf=${JSON.stringify(href)};`); filterChecks.push(`el.href&&el.href.includes(_hf)`); }
      const textFilter = filterVars.join("");
      const textCheck = filterChecks.length ? `.filter(function(el){return ${filterChecks.join("&&")}})` : "";
      // Shared JS helper: populate element properties (href, target, ariaLabel, form fields) on object o
      const elPropsFn = `function _ep(el,o,_or){if(el.id)o.id=el.id;if(el.href)o.href=el.href.startsWith(_or+"/")?el.href.slice(_or.length):el.href===_or?"/":el.href;if(el.target&&el.target!=="_self")o.target=el.target;var _al=el.getAttribute("aria-label");if(_al)o.ariaLabel=_al;var _rl=el.getAttribute("role");if(_rl)o.role=_rl;var _ti=el.title;if(_ti&&_ti!==(el.innerText||el.textContent||"").replace(/\\s+/g," ").trim())o.title=_ti.slice(0,100);if(el.tagName==="INPUT"||el.tagName==="TEXTAREA"||el.tagName==="SELECT"){if(el.type)o.type=el.type;if(el.name)o.name=el.name;if(el.placeholder)o.placeholder=el.placeholder;if(el.type==="checkbox"||el.type==="radio"){if(el.checked)o.checked=true}else if(el.tagName==="SELECT"){var so=el.options[el.selectedIndex];o.value=so?so.text:""}else if(el.value)o.value=el.value;if(el.disabled)o.disabled=true;if(el.required)o.required=true}}`;
      const diagCode = (text || href) ? `var _ub=document.querySelectorAll(${selJson});var _diag=_ub.length>0?". Found "+_ub.length+" "+${selJson}+" elements: "+Array.from(_ub).slice(0,5).map(function(e){var t=(e.innerText||e.textContent||"").replace(/\\s+/g," ").trim().slice(0,40);return '"'+t+'"'}).join(", "):"";` : `var _diag="";`;
      const errSuffix = `${text ? ` + " with text: " + ${JSON.stringify(text)}` : ""}${href ? ` + " with href: " + ${JSON.stringify(href)}` : ""}`;
      const jsCode = all
        ? `(function() {
  try{
  ${elPropsFn}
  ${textFilter}var els = Array.from(document.querySelectorAll(${selJson}))${textCheck};
  if (!els.length) {${diagCode}return JSON.stringify({error: "No elements found for selector: " + ${selJson}${errSuffix} + _diag + " (on " + location.href + ")"});}
  var vl = window.screenX + (window.outerWidth - window.innerWidth);
  var vt = window.screenY + (window.outerHeight - window.innerHeight);
  var total = els.length;
  var _origin=location.origin;
  var _skip=${elemOffset || 0};
  var results = els.slice(_skip, _skip+${maxResults || 50}).map(function(el) {
    var r = el.getBoundingClientRect();
    var _t=(el.innerText||el.textContent||"").replace(/\\s+/g," ").trim().slice(0,80);if(!_t){var _img=el.querySelector("img");if(_img&&_img.alt)_t="[img: "+_img.alt.trim().slice(0,60)+"]"}var o={tag:el.tagName.toLowerCase(),x:Math.round(vl+r.left+r.width/2),y:Math.round(vt+r.top+r.height/2),bounds:{left:Math.round(vl+r.left),top:Math.round(vt+r.top),width:Math.round(r.width),height:Math.round(r.height)},text:_t};if(r.width===0&&r.height===0)o.hidden=true;_ep(el,o,_origin);return o;
  });
  var r={total:total, elements: results};if(_skip>0)r.offset=_skip;return JSON.stringify(r);
  }catch(e){return JSON.stringify({error:"find_element error: "+e.message+" (on "+location.href+")"});}
})()`
        : `(function() {
  try{
  ${elPropsFn}
  ${textFilter}var els = Array.from(document.querySelectorAll(${selJson}))${textCheck};
  var el = els[${index ?? 0}];
  if (!el) {${diagCode}return JSON.stringify({error: "No element found for selector: " + ${selJson}${errSuffix} + _diag + " (on " + location.href + ")"});}
  var r = el.getBoundingClientRect();
  var vl = window.screenX + (window.outerWidth - window.innerWidth);
  var vt = window.screenY + (window.outerHeight - window.innerHeight);
  var _origin=location.origin;
  var _t=(el.innerText||el.textContent||"").replace(/\\s+/g," ").trim().slice(0,100);if(!_t){var _img=el.querySelector("img");if(_img&&_img.alt)_t="[img: "+_img.alt.trim().slice(0,80)+"]"}var o={x:Math.round(vl+r.left+r.width/2),y:Math.round(vt+r.top+r.height/2),tag:el.tagName.toLowerCase(),text:_t};if(r.width===0&&r.height===0)o.hidden=true;_ep(el,o,_origin);if(els.length>1){o.total=els.length;o.matches=els.slice(0,3).map(function(e){var _et=(e.innerText||e.textContent||"").replace(/\\s+/g," ").trim().slice(0,30);if(!_et){var _eimg=e.querySelector("img");if(_eimg&&_eimg.alt)_et="[img: "+_eimg.alt.trim().slice(0,20)+"]"}return e.tagName.toLowerCase()+":"+_et})}return JSON.stringify(o);
  }catch(e){return JSON.stringify({error:"find_element error: "+e.message+" (on "+location.href+")"});}
})()`;

      const jsResult = await runSafariJS(jsCode);
      if (jsResult.exitCode !== 0) {
        return {
          content: [{ type: "text", text: `JS error: ${jsResult.stderr}` }],
          isError: true,
        };
      }

      let data: Record<string, unknown> & { error?: string; total?: number; matches?: string[]; elements?: Array<Record<string, unknown>> };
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

      if (all && data.elements) {
        // Elements already have screen x,y computed in JS — pass through directly
        const total = data.total ?? data.elements.length;
        const result: Record<string, unknown> = { count: data.elements.length, total, elements: data.elements };
        if (data.offset) result.offset = data.offset;
        return { content: [{ type: "text", text: JSON.stringify(result) }] };
      }

      // Single element: x,y are pre-computed screen coords from JS — pass through directly
      // (all other fields like tag, text, href, id, etc. are already on data)
      const result: Record<string, unknown> = { ...data };
      delete result.error;
      if (index) result.index = index;
      return {
        content: [{ type: "text", text: JSON.stringify(result) }],
      };
    }
  );

  server.registerTool(
    "click_element",
    {
      title: "Click Element in Safari",
      description:
        "Click a DOM element in Safari by CSS selector. Combines find_element + click in one step — the most common web automation pattern. Use this instead of find_element followed by click(). Supports auto-waiting with timeout param. Use jsClick for SPAs (GitHub, React apps) where native clicks don't trigger JS navigation.",
      inputSchema: z.object({
        selector: z
          .string()
          .describe("CSS selector for the element to click (e.g. '#submit', 'button[type=\"submit\"]', '.btn-primary', 'a[href=\"/\"]')"),
        text: z
          .string()
          .optional()
          .describe("Filter elements by visible text content (substring match). When provided, clicks the first element matching selector whose text includes this string. Useful for disambiguating links: click_element(selector: 'a', text: 'Issues')."),
        href: z
          .string()
          .optional()
          .describe("Filter elements by href attribute (substring match). Clicks the first element whose href contains this string. Useful for clicking links by URL pattern: click_element(selector: 'a', href: '/issues')."),
        index: z
          .number()
          .optional()
          .describe("0-based index of which matching element to click when multiple match. Default: 0 (first). Use with find_element(all:true) to identify the right index."),
        timeout: z
          .number()
          .optional()
          .describe("Auto-wait: max milliseconds to wait for the element to appear before clicking. Polls every 200ms. If omitted, fails immediately when element not found."),
        visible: z
          .boolean()
          .optional()
          .describe("When used with timeout, also waits for the element to be visible (not display:none, not hidden). Default: false."),
        doubleClick: z
          .boolean()
          .optional()
          .describe("Whether to perform a double click instead of a single click"),
        jsClick: z
          .boolean()
          .optional()
          .describe("Dispatch a MouseEvent instead of native mouse click. Needed for SPAs (GitHub Turbo, React Router) where native clicks don't trigger JS navigation. Supports modifier keys. Default: false (native click)."),
        modifiers: z
          .array(z.enum(["Alt", "Control", "ControlOrMeta", "Meta", "Shift"]))
          .optional()
          .describe("Modifier keys to press"),
        waitUntil: z
          .enum(["load", "domcontentloaded"])
          .optional()
          .describe("Wait for page to reach this state after clicking (for link clicks that navigate). 'load' = full page load, 'domcontentloaded' = DOM ready. More reliable than guessing a fixed 'wait' ms."),
        wait: z
          .number()
          .optional()
          .describe("Milliseconds to wait after clicking (and after waitUntil if specified). Useful for animations."),
        screenshot: z
          .boolean()
          .optional()
          .describe("If true, capture screenshot after click."),
      }),
    },
    async ({ selector, text: textFilter, href: hrefFilter, index, timeout, visible, doubleClick, jsClick, modifiers, waitUntil, wait, screenshot }) => {
      const selectorJson = JSON.stringify(selector);
      const { stmt: findElStmt, expr: findElJS } = buildFindElJS(selector, textFilter, hrefFilter, index);

      // Auto-wait: if timeout is specified, poll for element to appear (and optionally be visible)
      if (timeout) {
        const checkJS = buildElementCheckJS(findElJS, visible);
        if (!await pollForElement(checkJS, timeout)) {
          const pageUrl = await getCurrentPageUrl();
          const diag = await runTimeoutDiag(selectorJson, textFilter, hrefFilter, visible);
          const errShot = screenshot ? await captureScreenshot() : [];
          return { content: [{ type: "text", text: `Timeout: element "${selector}"${textFilter ? ` with text "${textFilter}"` : ""}${hrefFilter ? ` with href "${hrefFilter}"` : ""} not found${visible ? " or not visible" : ""} after ${timeout}ms${diag}${pageUrl ? ` (on ${pageUrl})` : ""}` }, ...errShot], isError: true };
        }
      }
      if (jsClick) {
        // DOM click: dispatch MouseEvent for SPAs (GitHub Turbo, React Router, etc.)
        // Uses stmt form of buildFindElJS — gives us _els (all matches) and el (target) for free
        const modStr = buildMouseEventModStr(modifiers);
        const eventType = doubleClick ? "dblclick" : "click";
        const { code: errDiag, ref: errDiagRef } = buildErrDiagJS(selectorJson, textFilter, hrefFilter);
        // Include location.href in result for waitUntil previousUrl detection
        const clickJS = `(function(){try{${findElStmt}if(!el){${errDiag}return JSON.stringify({error:"No element: "+${selectorJson}${textFilter ? `+" with text: "+${JSON.stringify(textFilter)}` : ""}${hrefFilter ? `+" with href: "+${JSON.stringify(hrefFilter)}` : ""}${errDiagRef}+" (on "+location.href+")"})}el.scrollIntoView({block:'center',behavior:'instant'});var _origin=location.origin;var o={tag:el.tagName.toLowerCase(),text:(el.innerText||el.textContent||"").replace(/\\s+/g," ").trim().slice(0,50),_u:location.href};if(el.id)o.id=el.id;if(el.href)o.href=el.href.startsWith(_origin+"/")?el.href.slice(_origin.length):el.href===_origin?"/":el.href;if(el.target&&el.target!=="_self")o.target=el.target;var _al=el.getAttribute("aria-label");if(_al)o.ariaLabel=_al;var _rl=el.getAttribute("role");if(_rl)o.role=_rl;var _ti=el.title;if(_ti&&_ti!==o.text)o.title=_ti.slice(0,120);var _r=el.getBoundingClientRect();if(!_r.width&&!_r.height)o.hidden=true;if(_els.length>1){o.total=_els.length;o.matches=Array.from(_els).slice(0,3).map(function(e){return e.tagName.toLowerCase()+":"+(e.innerText||e.textContent||"").replace(/\\s+/g," ").trim().slice(0,30)})}setTimeout(function(){el.dispatchEvent(new MouseEvent('${eventType}',{bubbles:true,cancelable:true,view:window${modStr}}))},0);return JSON.stringify(o)}catch(e){return JSON.stringify({error:e.message+" (on "+location.href+")"})}})()`;
        const jsResult = await runSafariJS(clickJS, 5000);
        if (jsResult.exitCode !== 0) return { content: [{ type: "text", text: `JS click failed: ${jsResult.stderr}` }], isError: true };
        let data: { error?: string; tag?: string; text?: string; id?: string; title?: string; href?: string; target?: string; ariaLabel?: string; role?: string; hidden?: boolean; total?: number; matches?: string[]; _u?: string };
        try { data = JSON.parse(jsResult.stdout.trim()); } catch { return { content: [{ type: "text", text: `Parse error: ${jsResult.stdout}` }], isError: true }; }
        if (data.error) { const errShot = screenshot ? await captureScreenshot() : []; return { content: [{ type: "text", text: data.error }, ...errShot], isError: true }; }
        const waitInfo = waitUntil ? await waitForPageReady(waitUntil, 100, data._u) : "";
        const extra = await afterAction(wait, screenshot);
        const result = buildClickResultObj(
          { clicked: selector, jsClick: true, tag: data.tag, text: data.text },
          data, { index, hiddenWarning: "Element has zero size (likely hidden/display:none) — jsClick dispatched but may not have effect" }
        );
        await applyNavInfo(result, waitUntil);
        return { content: [{ type: "text", text: JSON.stringify(result) + waitInfo }, ...extra] };
      }

      const result = await findElementScreenCoords(selector, textFilter, true, hrefFilter, index);
      if ("error" in result) {
        const errShot = screenshot ? await captureScreenshot() : [];
        return { content: [{ type: "text", text: result.error }, ...errShot], isError: true };
      }

      // Capture URL before click for waitUntil navigation detection
      let prevUrl: string | undefined;
      if (waitUntil) {
        const pu = await runSafariJS("location.href", 1000);
        if (pu.exitCode === 0) prevUrl = pu.stdout.trim();
      }
      const clickCmd = doubleClick ? `dc:${result.x},${result.y}` : `c:${result.x},${result.y}`;
      const clickResult = await execCommand("cliclick", buildCliclickArgs(clickCmd, modifiers));
      if (clickResult.exitCode !== 0) {
        return { content: [{ type: "text", text: `Click failed: ${clickResult.stderr}` }], isError: true };
      }
      const waitInfo = waitUntil ? await waitForPageReady(waitUntil, 100, prevUrl) : "";
      const extra = await afterAction(wait, screenshot);
      const obj = buildClickResultObj(
        { clicked: selector, at: { x: result.x, y: result.y }, tag: result.tag, text: result.text },
        result, { index }
      );
      if (await isScreenLocked()) obj.warning = "Screen is LOCKED — native click went to lock screen. Use jsClick:true instead.";
      await applyNavInfo(obj, waitUntil);
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(obj) + waitInfo,
          },
          ...extra,
        ],
      };
    }
  );

  server.registerTool(
    "focus_element",
    {
      title: "Focus DOM Element",
      description:
        "Focus a DOM element in Safari by CSS selector — triggers the focus event which can reveal dropdowns, enable keyboard input, or activate UI components. Unlike click, focus does not generate a click event.",
      inputSchema: z.object({
        selector: z.string().describe("CSS selector for the element to focus"),
        text: z.string().optional().describe("Filter by text content (substring match). Focus a specific element among multiple matches."),
        href: z.string().optional().describe("Filter by href attribute (substring match). Focus a specific link, e.g. selector='a', href='/edit'."),
        index: z.number().optional().describe("Focus the Nth matching element (0-based). Default: first match."),
        timeout: z.number().optional().describe("Auto-wait: max milliseconds to wait for element to appear before focusing. Polls every 200ms. Useful for SPA forms where fields appear after AJAX calls."),
        wait: z.number().optional().describe("Milliseconds to wait after focusing."),
        screenshot: z.boolean().optional().describe("If true, capture screenshot after focusing."),
      }),
    },
    async ({ selector, text: textFilter, href: hrefFilter, index, timeout, wait, screenshot }) => {
      const selectorJson = JSON.stringify(selector);
      const { stmt: findEl, expr: findElExpr } = buildFindElJS(selector, textFilter, hrefFilter, index);
      const errSuffix = (textFilter ? ` + " with text: " + ${JSON.stringify(textFilter)}` : "") + (hrefFilter ? ` + " with href: " + ${JSON.stringify(hrefFilter)}` : "");
      const { code: errDiag, ref: errDiagRef } = buildErrDiagJS(selectorJson, textFilter, hrefFilter);

      // Auto-wait for element if timeout specified
      if (timeout) {
        const checkCode = buildElementCheckJS(findElExpr);
        if (!await pollForElement(checkCode, timeout)) {
          const diag = await runTimeoutDiag(selectorJson, textFilter, hrefFilter);
          const pageUrl = await getCurrentPageUrl();
          const filterDesc = `${textFilter ? ` with text "${textFilter}"` : ""}${hrefFilter ? ` with href "${hrefFilter}"` : ""}`;
          const errShot = screenshot ? await captureScreenshot() : [];
          return { content: [{ type: "text", text: `Timeout: element "${selector}"${filterDesc} not found after ${timeout}ms${diag}${pageUrl ? ` (on ${pageUrl})` : ""}` }, ...errShot], isError: true };
        }
      }

      const jsCode = `(function(){try{${findEl}if(!el){${errDiag}return JSON.stringify({error:"Not found: "+${selectorJson}${errSuffix}${errDiagRef}+" (on "+location.href+")"})}el.focus();var o={focused:true,tag:el.tagName.toLowerCase()};if(el.name)o.name=el.name;if(el.id)o.id=el.id;if(el.placeholder)o.placeholder=el.placeholder;var _al=el.getAttribute("aria-label");if(_al)o.ariaLabel=_al;if(_els.length>1)o.total=_els.length;return JSON.stringify(o);}catch(e){return JSON.stringify({error:e.message+" (on "+location.href+")"});}})()`;
      const result = await runSafariJS(jsCode, 5000);
      if (result.exitCode !== 0) return { content: [{ type: "text", text: `JS error: ${result.stderr}` }], isError: true };
      const output = result.stdout.trim();
      try { const d = JSON.parse(output); if (d.error) { const errShot = screenshot ? await captureScreenshot() : []; return { content: [{ type: "text", text: d.error }, ...errShot], isError: true }; } } catch {}
      const extra = await afterAction(wait, screenshot);
      return { content: [{ type: "text", text: output }, ...extra] };
    }
  );

  server.registerTool(
    "scroll_to_element",
    {
      title: "Scroll to Element",
      description:
        "Scroll the Safari page until a specific element is visible in the viewport. Uses element.scrollIntoView() with smooth or instant behavior. Returns the element's new viewport position, page scroll position (top/bottom/%), and a preview of visible text content (up to 400 chars).",
      inputSchema: z.object({
        selector: z.string().describe("CSS selector for the element to scroll into view"),
        text: z.string().optional().describe("Filter by text content (substring match). Useful for scrolling to a specific heading, e.g. selector='h2', text='Features'."),
        href: z.string().optional().describe("Filter by href attribute (substring match). Scroll to a specific link, e.g. selector='a', href='/section'."),
        index: z.number().optional().describe("Scroll to the Nth matching element (0-based). Default: first match."),
        timeout: z.number().optional().describe("Auto-wait: max milliseconds to wait for element to appear before scrolling. Polls every 200ms. Useful for AJAX-loaded content."),
        block: z.enum(["start", "center", "end", "nearest"]).optional().describe("Vertical alignment in viewport. Default: 'center'"),
        smooth: z.boolean().optional().describe("Use smooth scrolling. Default: instant."),
        wait: z.number().optional().describe("Milliseconds to wait after scrolling. Useful for letting content load or animations settle."),
        screenshot: z.boolean().optional().describe("If true, capture screenshot after scrolling."),
      }),
    },
    async ({ selector, text: textFilter, href: hrefFilter, index, timeout, block = "center", smooth, wait, screenshot }) => {
      const behavior = smooth ? "smooth" : "instant";
      const selectorJson = JSON.stringify(selector);
      const { stmt: findEl, expr: findElExpr } = buildFindElJS(selector, textFilter, hrefFilter, index);
      const errSuffix = (textFilter ? ` + " with text: " + ${JSON.stringify(textFilter)}` : "") + (hrefFilter ? ` + " with href: " + ${JSON.stringify(hrefFilter)}` : "");
      const { code: errDiag, ref: errDiagRef } = buildErrDiagJS(selectorJson, textFilter, hrefFilter);

      // Auto-wait for element if timeout specified
      if (timeout) {
        const checkCode = buildElementCheckJS(findElExpr);
        if (!await pollForElement(checkCode, timeout)) {
          const diag = await runTimeoutDiag(selectorJson, textFilter, hrefFilter);
          const pageUrl = await getCurrentPageUrl();
          const filterDesc = `${textFilter ? ` with text "${textFilter}"` : ""}${hrefFilter ? ` with href "${hrefFilter}"` : ""}`;
          const errShot = screenshot ? await captureScreenshot() : [];
          return { content: [{ type: "text", text: `Timeout: element "${selector}"${filterDesc} not found after ${timeout}ms${diag}${pageUrl ? ` (on ${pageUrl})` : ""}` }, ...errShot], isError: true };
        }
      }

      const scrollJS = `(function(){try{${findEl}if(!el){${errDiag}return JSON.stringify({error:"Element not found: "+${selectorJson}${errSuffix}${errDiagRef}+" (on "+location.href+")"})};el.scrollIntoView({block:${JSON.stringify(block)},behavior:${JSON.stringify(behavior)}});var r=el.getBoundingClientRect();var _adj=0;if(r.top<200){var _cx=r.left+r.width/2;var _hp=document.elementFromPoint(_cx,r.top+2);if(_hp&&_hp!==el&&!el.contains(_hp)){var _fa=_hp;while(_fa&&_fa!==document.documentElement){var _fs=getComputedStyle(_fa);if(_fs.position==="fixed"||_fs.position==="sticky")break;_fa=_fa.parentElement;}if(_fa&&_fa!==document.documentElement){var _fr=_fa.getBoundingClientRect();_adj=Math.round(_fr.bottom-r.top+12);if(_adj>0){window.scrollBy(0,-_adj);r=el.getBoundingClientRect();}}}}var o={scrolled:true,tag:el.tagName.toLowerCase(),text:(el.innerText||el.textContent||"").replace(/\\s+/g," ").trim().slice(0,80),viewportTop:Math.round(r.top),viewportLeft:Math.round(r.left),width:Math.round(r.width),height:Math.round(r.height)};if(el.id)o.id=el.id;if(_adj>0)o.adjustedForHeader=_adj;if(_els.length>1)o.total=_els.length;var _sh=document.documentElement.scrollHeight;var _vh=window.innerHeight;var _sy=Math.round(window.scrollY);if(_sh>_vh+10){var _mx=_sh-_vh;o.scroll=_sy<=0?"top":(_sy+_vh>=_sh-1?"bottom":Math.round(_sy/_mx*100)+"%")}${buildVisibleTextJS(400, "_vh")}return JSON.stringify(o);}catch(e){return JSON.stringify({error:e.message+" (on "+location.href+")"});}})()`;
      const result = await runSafariJS(scrollJS, 5000);
      if (result.exitCode !== 0) return { content: [{ type: "text", text: `Failed: ${result.stderr}` }], isError: true };
      const output = result.stdout.trim();
      try { const d = JSON.parse(output); if (d.error) { const errShot = screenshot ? await captureScreenshot() : []; return { content: [{ type: "text", text: d.error }, ...errShot], isError: true }; } } catch {}

      const defaultWait = smooth ? 500 : undefined;
      const extra = await afterAction(wait ?? defaultWait, screenshot);
      return { content: [{ type: "text", text: output }, ...extra] };
    }
  );

  server.registerTool(
    "hover_element",
    {
      title: "Hover Over Element in Safari",
      description:
        "Hover over a DOM element in Safari by CSS selector. Moves the mouse over the element without clicking — useful for triggering hover states, showing dropdown menus, revealing tooltips, or testing CSS :hover effects.",
      inputSchema: z.object({
        selector: z.string().describe("CSS selector for the element to hover over"),
        text: z.string().optional().describe("Filter elements by visible text content (substring match). Hovers the first element matching selector whose text includes this string."),
        href: z.string().optional().describe("Filter elements by href attribute (substring match). Useful for hovering specific links by URL pattern."),
        index: z.number().optional().describe("Hover over the Nth matching element (0-based) instead of the first. Useful when multiple elements match."),
        timeout: z.number().optional().describe("Max milliseconds to wait for element to appear before hovering. Polls every 200ms. If not set, fails immediately when element not found."),
        visible: z.boolean().optional().describe("When used with timeout, also waits for the element to be visible (not display:none, not hidden). Default: false."),
        wait: z.number().optional().describe("Milliseconds to wait after hovering. Useful for dropdown animations."),
        screenshot: z.boolean().optional().describe("If true, capture screenshot after hover."),
      }),
    },
    async ({ selector, text: textFilter, href: hrefFilter, index, timeout, visible, wait, screenshot }) => {
      const selectorJson = JSON.stringify(selector);
      const { expr: findElJS } = buildFindElJS(selector, textFilter, hrefFilter, index);

      // Auto-wait: if timeout is specified, poll for element to appear
      if (timeout) {
        if (!await pollForElement(buildElementCheckJS(findElJS, visible), timeout)) {
          const pageUrl = await getCurrentPageUrl();
          const diag = await runTimeoutDiag(selectorJson, textFilter, hrefFilter, visible);
          const errShot = screenshot ? await captureScreenshot() : [];
          return { content: [{ type: "text", text: `Timeout: element "${selector}"${textFilter ? ` with text "${textFilter}"` : ""}${hrefFilter ? ` with href "${hrefFilter}"` : ""} not found${visible ? " or not visible" : ""} after ${timeout}ms${diag}${pageUrl ? ` (on ${pageUrl})` : ""}` }, ...errShot], isError: true };
        }
      }

      // findElementScreenCoords scrolls into view by default (scroll=true)
      const result = await findElementScreenCoords(selector, textFilter, true, hrefFilter, index);
      if ("error" in result) { const errShot = screenshot ? await captureScreenshot() : []; return { content: [{ type: "text", text: result.error }, ...errShot], isError: true }; }

      const hoverResult = await execCommand("cliclick", [`m:${result.x},${result.y}`]);
      if (hoverResult.exitCode !== 0) return { content: [{ type: "text", text: `Hover failed: ${hoverResult.stderr}` }], isError: true };

      const extra = await afterAction(wait, screenshot);
      const obj = buildClickResultObj(
        { hovered: selector, at: { x: result.x, y: result.y }, tag: result.tag, text: result.text },
        result, { index, hiddenWarning: "Element has zero size (likely hidden/display:none) — hover may not trigger CSS :hover" }
      );
      return { content: [{ type: "text", text: JSON.stringify(obj) }, ...extra] };
    }
  );

  server.registerTool(
    "click_text",
    {
      title: "Click Element by Text",
      description:
        "Click a visible element in Safari by its text content or aria-label. Finds the most specific element (shortest text) containing the specified text and clicks it. On equal length, prefers interactive elements (a, button, input). Useful when you don't know the CSS selector but know the button/link text (e.g., 'Submit', 'Learn more', 'Sign in'). Also matches aria-label for icon buttons. Use selector param to scope search to a container (e.g. '#main', '.modal'). Supports auto-waiting with timeout. Use jsClick for SPAs where native clicks don't trigger navigation.",
      inputSchema: z.object({
        text: z.string().describe("The visible text content to find and click (case-sensitive, substring match)"),
        selector: z.string().optional().describe("CSS selector to scope the search (e.g. '#main', '.modal', 'nav'). Only elements within this container are searched. Default: entire page."),
        elementType: z.string().optional().describe("Optional element tag to search within (e.g. 'button', 'a', 'li'). Default: any visible element."),
        exact: z.boolean().optional().describe("If true, match exact text instead of substring. Default: false (substring)."),
        index: z.number().optional().describe("Click the Nth matching element (0-based, in document order). Default: picks the most specific match (shortest text). Use when multiple elements have the same text (e.g. multiple 'Delete' buttons)."),
        timeout: z.number().optional().describe("Auto-wait: max milliseconds to wait for matching text to appear. Polls every 200ms. If omitted, fails immediately when not found."),
        doubleClick: z.boolean().optional().describe("Whether to perform a double click instead of a single click"),
        jsClick: z.boolean().optional().describe("Dispatch a MouseEvent instead of native mouse click. Needed for SPAs (GitHub Turbo, React Router) where native clicks don't trigger JS navigation. Supports modifier keys. Default: false."),
        modifiers: z
          .array(z.enum(["Alt", "Control", "ControlOrMeta", "Meta", "Shift"]))
          .optional()
          .describe("Modifier keys to hold while clicking (e.g. Meta for Cmd+click to open in new tab)"),
        waitUntil: z.enum(["load", "domcontentloaded"]).optional().describe("Wait for page to reach this state after clicking (for link clicks that navigate). 'load' = full page load, 'domcontentloaded' = DOM ready."),
        wait: z.number().optional().describe("Milliseconds to wait after clicking (and after waitUntil if specified)."),
        screenshot: z.boolean().optional().describe("If true, capture screenshot after click."),
      }),
    },
    async ({ text, selector: scopeSelector, elementType, exact, index, timeout, doubleClick, jsClick, modifiers, waitUntil, wait, screenshot }) => {
      // Default: search common clickable/interactive elements for more accurate text matching
      // (searching all * matches parent containers before leaf nodes)
      const tag = elementType || "a,button,input[type='submit'],input[type='button'],[role='button'],[role='link'],[role='tab'],[role='menuitem'],label,li,td,th,h1,h2,h3,h4,h5,h6,p,span,div,summary,dt,dd,figcaption";
      const textJson = JSON.stringify(text);
      // Scope: search within a container element if selector provided
      const scopeRoot = scopeSelector
        ? `(function(){var r=document.querySelector(${JSON.stringify(scopeSelector)});return r?r:document})()`
        : `document`;
      const queryAllExpr = `Array.from(${scopeRoot}.querySelectorAll(${JSON.stringify(tag)}))`;
      const matchExpr = exact
        ? `((el.innerText||el.textContent||"").trim() === ${textJson} || (el.getAttribute("aria-label")||"") === ${textJson})`
        : `((el.innerText||el.textContent||"").includes(${textJson}) || (el.getAttribute("aria-label")||"").includes(${textJson}))`;

      // Auto-wait: if timeout is specified, poll for visible element with matching text
      if (timeout) {
        const checkJS = `(function(){var els=${queryAllExpr};return els.some(function(el){if(!${matchExpr})return false;var s=getComputedStyle(el);if(s.display==="none"||s.visibility==="hidden"||s.opacity==="0")return false;return el.offsetParent!==null||s.position==="fixed"||s.position==="sticky";})?"found":"not found"})()`;
        if (!await pollForElement(checkJS, timeout)) {
          const pageUrl = await getCurrentPageUrl();
          // Diagnostic: check if text exists but is hidden
          let diag = "";
          const diagJS = `(function(){var els=${queryAllExpr};var matches=els.filter(function(el){return ${matchExpr}});return JSON.stringify({total:matches.length,hidden:matches.filter(function(el){var s=getComputedStyle(el);return s.display==="none"||s.visibility==="hidden"||s.opacity==="0"||(el.offsetParent===null&&s.position!=="fixed"&&s.position!=="sticky")}).length})})()`;
          const diagResult = await runSafariJS(diagJS, 2000);
          if (diagResult.exitCode === 0) {
            try {
              const d = JSON.parse(diagResult.stdout.trim());
              if (d.total > 0 && d.hidden === d.total) diag = ` (${d.total} matching elements exist but all hidden)`;
              else if (d.total > 0 && d.hidden > 0) diag = ` (${d.total} matching, ${d.hidden} hidden)`;
            } catch {}
          }
          const errShot = screenshot ? await captureScreenshot() : [];
          return { content: [{ type: "text", text: `Timeout: no visible element with text "${text}" after ${timeout}ms${diag}${pageUrl ? ` (on ${pageUrl})` : ""}` }, ...errShot], isError: true };
        }
      }

      const jsCode = `(function() {try{
  var els = ${queryAllExpr};
  // Filter matching visible elements, then pick the one with shortest text (most specific match)
  var matches = els.filter(function(el) { if(!${matchExpr}) return false; var s=getComputedStyle(el); if(s.display==="none"||s.visibility==="hidden"||s.opacity==="0") return false; return el.offsetParent!==null||s.position==="fixed"||s.position==="sticky"; });
  var _idx = ${index !== undefined ? index : -1};
  var el = _idx >= 0 ? (matches[_idx] || null) : (matches.length ? matches.reduce(function(a, b) { var al=(a.innerText||a.textContent||"").length,bl=(b.innerText||b.textContent||"").length; if(al<bl)return a; if(bl<al)return b; var ai=/^(A|BUTTON|INPUT)$/.test(a.tagName),bi=/^(A|BUTTON|INPUT)$/.test(b.tagName); if(ai&&!bi)return a; if(bi&&!ai)return b; return b; }) : null);
  if (!el) {if(_idx>=0&&matches.length>0)return JSON.stringify({error:"Index "+_idx+" out of range: only "+matches.length+" visible element"+(matches.length>1?"s":"")+" with text: "+${textJson}+" (on "+location.href+")"});var _allM=els.filter(function(el){return ${matchExpr}});var _hd=_allM.length;var _sug="";if(!_hd){var _btns=Array.from(document.querySelectorAll("a,button,[role='button'],[role='link'],[role='tab']"));var _vis=_btns.filter(function(e){var s=getComputedStyle(e);return s.display!=="none"&&s.visibility!=="hidden"&&s.opacity!=="0"&&(e.offsetParent!==null||s.position==="fixed"||s.position==="sticky")});var _txts=_vis.map(function(e){return(e.innerText||e.textContent||"").replace(/\\s+/g," ").trim()}).filter(function(t){return t.length>0&&t.length<60});var _uniq=_txts.filter(function(t,i){return _txts.indexOf(t)===i}).slice(0,8);if(_uniq.length)_sug=". Visible buttons/links: "+_uniq.map(function(t){return JSON.stringify(t)}).join(", ")}return JSON.stringify({error: "No visible element with text: " + ${textJson} + (_hd>0?" ("+_hd+" matching element"+ (_hd>1?"s":"") +" found but hidden)":"") + _sug + " (on " + location.href + ")"});}
  el.scrollIntoView({block:'center',behavior:'instant'});
  var peers=matches.filter(function(m){return m!==el&&!el.contains(m)&&!m.contains(el)});var _total=peers.length+1;var _matches=peers.length>0?peers.slice(0,5).map(function(m){return m.tagName.toLowerCase()+":"+(m.innerText||m.textContent||"").replace(/\\s+/g," ").trim().slice(0,40)}):undefined;
  ${jsClick ? (() => {
        const modStr = buildMouseEventModStr(modifiers);
        const eventType = doubleClick ? "dblclick" : "click";
        return `var _t=(el.innerText||el.textContent||"").replace(/\\s+/g," ").trim().slice(0,50);var _tag=el.tagName.toLowerCase();var _id=el.id||undefined;var _origin=location.origin;var _rawH=_tag==="a"?el.href:"";var _href=_rawH?(_rawH.startsWith(_origin+"/")?_rawH.slice(_origin.length):_rawH===_origin?"/":_rawH):undefined;var _tgt=(el.target&&el.target!=="_self")?el.target:undefined;var _al=el.getAttribute("aria-label")||undefined;var _rl=el.getAttribute("role")||undefined;var _ti2=el.title;var _title=(_ti2&&_ti2!==_t)?_ti2.slice(0,120):undefined;var _r=el.getBoundingClientRect();var _hid=(!_r.width&&!_r.height)||undefined;setTimeout(function(){el.dispatchEvent(new MouseEvent('${eventType}',{bubbles:true,cancelable:true,view:window${modStr}}))},0);return JSON.stringify({jsClick:true, text:_t, tag:_tag, id:_id, title:_title, href:_href, target:_tgt, ariaLabel:_al, role:_rl, hidden:_hid, total:_total, matches:_matches, _u:location.href});`;
      })() : `var r = el.getBoundingClientRect();
  var cx = r.left + r.width/2, cy = r.top + r.height/2;
  var hit = document.elementFromPoint(cx, cy);
  var _obscured=null;
  if (hit && !el.contains(hit) && hit !== el) { cx = r.left + Math.min(r.width/4, 20); cy = r.top + Math.min(r.height/4, 10); var hit2=document.elementFromPoint(cx,cy); if(hit2&&!el.contains(hit2)&&hit2!==el){var _ot=hit.tagName.toLowerCase()+(hit.id?"#"+hit.id:hit.className?"."+hit.className.split(" ")[0]:"");_obscured=_ot;} }
  var vl = window.screenX + (window.outerWidth - window.innerWidth);
  var vt = window.screenY + (window.outerHeight - window.innerHeight);
  var _origin=location.origin;var _id=el.id||undefined;var _rawH=el.tagName.toLowerCase()==="a"?el.href:"";var _href=_rawH?(_rawH.startsWith(_origin+"/")?_rawH.slice(_origin.length):_rawH===_origin?"/":_rawH):undefined;var _tgt=(el.target&&el.target!=="_self")?el.target:undefined;var _al=el.getAttribute("aria-label")||undefined;var _rl=el.getAttribute("role")||undefined;var _ti2=el.title;var _title=(_ti2&&_ti2!==(el.innerText||el.textContent||"").replace(/\\s+/g," ").trim().slice(0,50))?_ti2.slice(0,120):undefined;
  var _o={x:Math.round(vl+cx), y:Math.round(vt+cy), text: (el.innerText||el.textContent||"").replace(/\\s+/g," ").trim().slice(0,50), tag: el.tagName.toLowerCase(), id:_id, title:_title, href:_href, target:_tgt, ariaLabel:_al, role:_rl, total:_total, matches:_matches, _u:location.href};if(r.width===0&&r.height===0)_o.hidden=true;if(_obscured)_o.obscuredBy=_obscured;return JSON.stringify(_o);`}
}catch(e){return JSON.stringify({error:e.message+" (on "+location.href+")"});}})()`;

      const jsResult = await runSafariJS(jsCode);
      if (jsResult.exitCode !== 0) return { content: [{ type: "text", text: `JS error: ${jsResult.stderr}` }], isError: true };

      let data: Record<string, unknown> & { error?: string; jsClick?: boolean; total?: number; matches?: string[]; tag?: string; id?: string; title?: string; href?: string; target?: string; ariaLabel?: string; role?: string; x?: number; y?: number; text?: string; hidden?: boolean; obscuredBy?: string; _u?: string };
      try { data = JSON.parse(jsResult.stdout.trim()); } catch { return { content: [{ type: "text", text: `Parse error: ${jsResult.stdout}` }], isError: true }; }
      if (data.error) { const errShot = screenshot ? await captureScreenshot() : []; return { content: [{ type: "text", text: data.error }, ...errShot], isError: true }; }

      if (data.jsClick) {
        const waitInfo = waitUntil ? await waitForPageReady(waitUntil, 100, data._u) : "";
        const extra = await afterAction(wait, screenshot);
        const resultObj = buildClickResultObj(
          { clicked_text: text, jsClick: true, tag: data.tag, element_text: data.text },
          data as ClickData
        );
        await applyNavInfo(resultObj, waitUntil);
        return { content: [{ type: "text", text: JSON.stringify(resultObj) + waitInfo }, ...extra] };
      }

      // Screen x,y pre-computed in JS (includes hit-test adjustment for inline elements)
      const x = data.x!;
      const y = data.y!;

      const clickCmd = doubleClick ? `dc:${x},${y}` : `c:${x},${y}`;
      const clickResult = await execCommand("cliclick", buildCliclickArgs(clickCmd, modifiers));
      if (clickResult.exitCode !== 0) return { content: [{ type: "text", text: `Click failed: ${clickResult.stderr}` }], isError: true };

      const waitInfo = waitUntil ? await waitForPageReady(waitUntil, 100, data._u) : "";
      const extra = await afterAction(wait, screenshot);
      const resultObj = buildClickResultObj(
        { clicked_text: text, at: { x, y }, tag: data.tag, element_text: (data as { text: string }).text },
        data as ClickData
      );
      if (await isScreenLocked()) resultObj.warning = "Screen is LOCKED — native click went to lock screen. Use jsClick:true instead.";
      await applyNavInfo(resultObj, waitUntil);
      return {
        content: [
          { type: "text", text: JSON.stringify(resultObj) + waitInfo },
          ...extra,
        ],
      };
    }
  );
}
