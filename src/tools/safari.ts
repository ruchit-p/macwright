import { readFile, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { execCommand } from "../utils/exec.js";
import { afterAction, captureScreenshot } from "../utils/capture.js";
import { isScreenLocked } from "../utils/screen-lock.js";

// Shared helper: detect "Safari not running" errors from AppleScript stderr
const SAFARI_NOT_RUNNING_MSG = "Safari is not running or has no open windows. Use safari_url(url: '...') to open Safari and navigate.";
function isSafariNotRunning(stderr: string): boolean {
  return stderr.includes("Can't get window 1") || stderr.includes("Invalid index");
}

// Shared helper: escape JS code and execute it in Safari's current tab via AppleScript
async function runSafariJS(code: string, timeout = 10000): Promise<{ stdout: string; stderr: string; exitCode: number; timedOut: boolean }> {
  const escaped = code.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
  const script = `tell application "Safari" to do JavaScript "${escaped}" in current tab of window 1`;
  const result = await execCommand("/usr/bin/osascript", ["-e", script], { timeout });
  // Replace cryptic AppleScript error with helpful message when Safari is not running
  if (result.exitCode !== 0 && isSafariNotRunning(result.stderr)) {
    return { ...result, stderr: SAFARI_NOT_RUNNING_MSG };
  }
  return result;
}

// Shared helper: wait for page readyState after navigation
// Returns a string to append to the response text (timing info or timeout warning)
async function waitForPageReady(waitUntil: "load" | "domcontentloaded", initialDelay = 0, previousUrl?: string): Promise<string> {
  const target = waitUntil === "load" ? "complete" : "interactive";
  const checkExpr = target === "complete"
    ? `document.readyState === 'complete'`
    : `document.readyState !== 'loading'`;
  const maxWait = 15000;
  const start = Date.now();

  // Phase 1: If initialDelay > 0, wait for navigation to actually start.
  // Poll readyState + URL until readyState is NOT 'complete' (navigation in progress),
  // JS errors out (page unloading), or URL changes from previousUrl.
  // This prevents the false-positive where readyState is still 'complete'
  // from the old page because navigation hasn't started yet.
  // Cross-origin navigations (DNS+TLS) can take >500ms before readyState changes,
  // so also check URL change as a reliable signal.
  if (initialDelay > 0) {
    const phase1Max = previousUrl ? 3000 : Math.max(initialDelay, 500);
    const phase1Deadline = start + phase1Max;
    const prevUrlJson = previousUrl ? JSON.stringify(previousUrl) : null;
    while (Date.now() < phase1Deadline) {
      const checkCode = prevUrlJson
        ? `document.readyState+"|"+location.href`
        : `document.readyState`;
      const check = await runSafariJS(checkCode, 2000);
      // Navigation started if: JS call errored (page unloading)
      if (check.exitCode !== 0) break;
      const out = check.stdout.trim();
      if (prevUrlJson) {
        const [state, url] = [out.split("|")[0], out.slice(out.indexOf("|") + 1)];
        // Navigation started if readyState changed OR URL changed
        if (state !== "complete" || url !== previousUrl) break;
      } else {
        if (out !== "complete") break;
      }
      await new Promise(r => setTimeout(r, 50));
    }
  }

  // Phase 2: Wait for readyState to reach target
  let ready = false;
  while (Date.now() - start < maxWait) {
    const check = await runSafariJS(checkExpr, 3000);
    if (check.exitCode === 0 && check.stdout.trim() === "true") { ready = true; break; }
    await new Promise(r => setTimeout(r, 200));
  }
  const elapsed = Date.now() - start;
  if (ready) return ` (${waitUntil} in ${elapsed}ms)`;
  // On timeout, report current readyState for diagnostics
  let timeoutDiag = "";
  const stateCheck = await runSafariJS(`document.readyState+"|"+location.href`, 2000);
  if (stateCheck.exitCode === 0) {
    const out = stateCheck.stdout.trim();
    const [state, url] = [out.split("|")[0], out.slice(out.indexOf("|") + 1)];
    timeoutDiag = `, readyState=${state}`;
    if (previousUrl && url === previousUrl) timeoutDiag += ", URL unchanged — navigation may not have started";
  }
  return ` (${waitUntil} timeout after ${maxWait}ms${timeoutDiag})`;
}

// Shared helper: poll Safari until a JS expression returns "found", with timeout
// Used by click_element, click_text, and hover_element for auto-wait behavior
async function pollForElement(jsCheckCode: string, timeout: number): Promise<boolean> {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const check = await runSafariJS(jsCheckCode, 3000);
    if (check.exitCode === 0 && check.stdout.trim() === "found") return true;
    await new Promise(r => setTimeout(r, 200));
  }
  // One final check after timeout
  const check = await runSafariJS(jsCheckCode, 3000);
  return check.exitCode === 0 && check.stdout.trim() === "found";
}

// Shared helper: get current page URL for error messages (best-effort, returns "" on failure)
async function getCurrentPageUrl(): Promise<string> {
  try { const u = await runSafariJS("location.href", 2000); return u.stdout.trim(); } catch { return ""; }
}

// Shared helper: get current page URL and title after navigation (best-effort)
async function getPageNav(): Promise<{ url: string; title: string; h1?: string } | null> {
  try {
    const r = await runSafariJS("(function(){var o={u:location.href,t:document.title};var h=document.querySelector('h1');if(h){var ht=(h.innerText||h.textContent||'').replace(/\\s+/g,' ').trim();if(ht&&ht!==document.title)o.h=ht.slice(0,80)}return JSON.stringify(o)})()", 2000);
    if (r.exitCode === 0) { const d = JSON.parse(r.stdout.trim()); return { url: d.u, title: d.t, ...(d.h ? { h1: d.h } : {}) }; }
  } catch {}
  return null;
}

// Shared helper: build MouseEvent modifier string for jsClick (e.g. ",altKey:true,metaKey:true")
function buildMouseEventModStr(modifiers?: string[]): string {
  if (!modifiers?.length) return "";
  const props: string[] = [];
  if (modifiers.includes("Alt")) props.push("altKey:true");
  if (modifiers.includes("Control")) props.push("ctrlKey:true");
  if (modifiers.includes("ControlOrMeta") || modifiers.includes("Meta")) props.push("metaKey:true");
  if (modifiers.includes("Shift")) props.push("shiftKey:true");
  return props.length ? "," + props.join(",") : "";
}

// Shared helper: build cliclick args with modifier key-down/key-up wrapping
const CLICLICK_MOD_MAP: Record<string, string> = { Alt: "alt", Control: "ctrl", ControlOrMeta: "cmd", Meta: "cmd", Shift: "shift" };
function buildCliclickArgs(clickCmd: string, modifiers?: string[]): string[] {
  const args: string[] = [];
  if (modifiers?.length) modifiers.forEach(m => args.push(`kd:${CLICLICK_MOD_MAP[m] ?? m.toLowerCase()}`));
  args.push(clickCmd);
  if (modifiers?.length) [...modifiers].reverse().forEach(m => args.push(`ku:${CLICLICK_MOD_MAP[m] ?? m.toLowerCase()}`));
  return args;
}

// Shared JS: contextual text matching function.
// For elements with text: matches if element text includes the filter.
// For elements WITHOUT text (checkboxes, inputs): falls back to closest semantic container (li, label, tr, td, fieldset).
function buildTextMatchJS(textFilter: string): string {
  return `var _tf=${JSON.stringify(textFilter)};function _tm(e){var s=e.innerText||e.textContent||"";if(s.includes(_tf))return true;if(s.trim())return false;var p=e.closest("li,label,tr,td,fieldset");return !!p&&(p.innerText||"").includes(_tf)}`;
}

// Shared helper: generate JS code to find an element by selector, optionally filtered by text content and/or href.
// Two forms: statement (`var el=querySelector(...);`) and expression (`querySelector(...)` or IIFE).
// Use stmt form when building standalone JS blocks; use expr form when assigning `var el=${expr}`.
function buildFindElJS(selector: string, textFilter?: string, hrefFilter?: string, index?: number): { stmt: string; expr: string } {
  const selJson = JSON.stringify(selector);
  const idx = index ?? 0;
  if (textFilter || hrefFilter) {
    const filters: string[] = [];
    const vars: string[] = [];
    if (textFilter) {
      vars.push(buildTextMatchJS(textFilter));
      filters.push(`_tm(e)`);
    }
    if (hrefFilter) {
      vars.push(`var _hf=${JSON.stringify(hrefFilter)};`);
      filters.push(`e.href&&e.href.includes(_hf)`);
    }
    const filterExpr = filters.join("&&");
    const varsStr = vars.join("");
    return {
      stmt: `${varsStr}var _els=Array.from(document.querySelectorAll(${selJson})).filter(function(e){return ${filterExpr}});var el=_els[${idx}];`,
      expr: `(function(){${varsStr}return Array.from(document.querySelectorAll(${selJson})).filter(function(e){return ${filterExpr}})[${idx}]})()`,
    };
  }
  if (idx > 0) {
    return {
      stmt: `var _els=document.querySelectorAll(${selJson});var el=_els[${idx}]||null;`,
      expr: `(function(){return document.querySelectorAll(${selJson})[${idx}]||null})()`,
    };
  }
  return {
    stmt: `var _els=document.querySelectorAll(${selJson});var el=_els[0]||null;`,
    expr: `document.querySelector(${selJson})`,
  };
}

// Shared helper: build JS that checks if an element exists (and optionally is visible).
// Returns "found", "not found", or "hidden". Used by click_element timeout and wait_for_element.
function buildElementCheckJS(findElExpr: string, visible?: boolean): string {
  if (visible) {
    return `(function(){var el=${findElExpr};if(!el)return"not found";var s=getComputedStyle(el);if(s.display==="none"||s.visibility==="hidden"||s.opacity==="0")return"hidden";if(!el.offsetParent&&s.position!=="fixed"&&s.position!=="sticky")return"hidden";return"found"})()`;
  }
  return `(function(){var el=${findElExpr};return el?"found":"not found"})()`;
}

// Shared helper: build JS diagnostic for when a text/href filter matches no elements.
// Shows what elements the base selector matched to help debug filter issues.
function buildErrDiagJS(selectorJson: string, textFilter?: string, hrefFilter?: string): { code: string; ref: string } {
  if (!textFilter && !hrefFilter) return { code: "", ref: "" };
  // When href filter is active, show href attributes; otherwise show text content
  const sampleExpr = hrefFilter
    ? `Array.from(_ub).slice(0,5).map(function(e){var h=e.getAttribute("href")||"";var t=(e.innerText||"").replace(/\\s+/g," ").trim().slice(0,30);return '"'+t+'" ('+h.slice(0,60)+')'}).join(", ")`
    : `Array.from(_ub).slice(0,5).map(function(e){var t=(e.innerText||e.textContent||"").replace(/\\s+/g," ").trim().slice(0,40);return '"'+t+'"'}).join(", ")`;
  return {
    code: `var _ub=document.querySelectorAll(${selectorJson});var _diag=_ub.length>0?". Found "+_ub.length+" "+${selectorJson}+" elements: "+${sampleExpr}:". No "+${selectorJson}+" elements on page";`,
    ref: "+_diag",
  };
}

// Shared helper: build timeout diagnostic JS for element-not-found scenarios.
// Returns the diagnostic string to append to error messages.
function buildTimeoutDiagJS(selectorJson: string, hrefFilter?: string): string {
  // When href filter active, include href in sample for better diagnostics
  const sampleFn = hrefFilter
    ? `Array.from(document.querySelectorAll(${selectorJson})).slice(0,3).map(function(e){var t=(e.innerText||"").replace(/\\s+/g," ").trim().slice(0,30);var h=e.getAttribute("href")||"";return t+(h?" ("+h.slice(0,50)+")":"")})`
    : `Array.from(document.querySelectorAll(${selectorJson})).slice(0,3).map(function(e){return(e.innerText||e.textContent||"").replace(/\\s+/g," ").trim().slice(0,40)})`;
  return `(function(){var n=document.querySelectorAll(${selectorJson}).length;var o={selectorMatches:n};if(n>0){o.sampleTexts=${sampleFn}}return JSON.stringify(o)})()`;
}

async function runTimeoutDiag(selectorJson: string, textFilter?: string, hrefFilter?: string, visible?: boolean): Promise<string> {
  if (!textFilter && !hrefFilter && !visible) return "";
  const diagResult = await runSafariJS(buildTimeoutDiagJS(selectorJson, hrefFilter), 2000);
  if (diagResult.exitCode !== 0) return "";
  try {
    const d = JSON.parse(diagResult.stdout.trim());
    if (d.selectorMatches === 0) return ` (selector matched 0 elements)`;
    if (textFilter || hrefFilter) {
      const filterParts: string[] = [];
      if (textFilter) filterParts.push(`text "${textFilter}"`);
      if (hrefFilter) filterParts.push(`href "${hrefFilter}"`);
      return ` (selector matched ${d.selectorMatches}, none with ${filterParts.join(" and ")}. Sample: ${(d.sampleTexts || []).map((t: string) => `"${t}"`).join(", ")})`;
    }
    if (visible) return ` (${d.selectorMatches} found but not visible)`;
  } catch {}
  return "";
}

// Shared helper: generate JS snippet for extracting visible text from viewport.
// Used by scroll_page and scroll_to_element to preview content after scrolling.
// Writes results into an `o.visibleText` field on the existing `o` output object.
// `limitChars` controls max text length; `vhExpr` is the JS expression for viewport height.
function buildVisibleTextJS(limitChars: number, vhExpr: string): string {
  return `var _ct=document.querySelector("main")||document.querySelector("article")||document.querySelector("[role='main']")||document.body;var _vels=_ct.querySelectorAll("h1,h2,h3,h4,h5,h6,p,li,td,th,pre,blockquote,figcaption,dt,dd");var _vtx=[];var _vlen=0;var _vseen={};var _ch=null;var _allH=_ct.querySelectorAll("h1,h2,h3");for(var _hi=0;_hi<_allH.length;_hi++){var _ht=(_allH[_hi].innerText||"").replace(/\\s+/g," ").trim();if(!_ht)continue;var _hr=_allH[_hi].getBoundingClientRect();if(_hr.bottom<=0){_ch=_ht.slice(0,80)}else if(_hr.top<${vhExpr}&&_hr.height>0){_ch=_ht.slice(0,80);break}else{break}}for(var _vi=0;_vi<_vels.length&&_vlen<${limitChars};_vi++){var _vr=_vels[_vi].getBoundingClientRect();if(_vr.bottom>0&&_vr.top<${vhExpr}&&_vr.height>0){var _vt=(_vels[_vi].innerText||"").replace(/\\s+/g," ").trim();if(_vt.length>10&&!_vseen[_vt]){_vseen[_vt]=1;_vtx.push(_vt);_vlen+=_vt.length}}}if(_vtx.length>0)o.visibleText=_vtx.join(" \\n").slice(0,${limitChars});if(_ch)o.currentHeading=_ch;var _nh=null;for(var _ni=0;_ni<_allH.length;_ni++){var _nht=(_allH[_ni].innerText||"").replace(/\\s+/g," ").trim();if(!_nht)continue;var _nr=_allH[_ni].getBoundingClientRect();if(_nr.top>=${vhExpr}){_nh=_nht.slice(0,80);break}}if(_nh)o.nextHeading=_nh;`;
}

// Shared helper: build click/hover result object from JS-side data.
// Deduplicates result construction across click_element (jsClick + native),
// click_text (jsClick + native), and hover_element.
interface ClickData {
  tag?: string; text?: string; id?: string; title?: string;
  href?: string; target?: string; ariaLabel?: string; role?: string;
  hidden?: boolean; obscuredBy?: string;
  total?: number; matches?: string[];
}
function buildClickResultObj(
  base: Record<string, unknown>,
  data: ClickData,
  opts?: { index?: number; hiddenWarning?: string }
): Record<string, unknown> {
  const obj = { ...base };
  if (data.id) obj.id = data.id;
  if (data.title) obj.title = data.title;
  if (opts?.index) obj.index = opts.index;
  if (data.href) obj.href = data.href;
  if (data.target) obj.target = data.target;
  if (data.ariaLabel) obj.ariaLabel = data.ariaLabel;
  if (data.role) obj.role = data.role;
  if (data.total && data.total > 1) { obj.total = data.total; if (data.matches) obj.matches = data.matches; }
  if (data.hidden) obj.warning = opts?.hiddenWarning || "Element has zero size (likely hidden/display:none) — click may miss";
  if (data.obscuredBy) obj.obscuredBy = data.obscuredBy;
  return obj;
}

async function applyNavInfo(obj: Record<string, unknown>, waitUntil?: string): Promise<void> {
  if (!waitUntil) return;
  const nav = await getPageNav();
  if (nav) { obj.navigatedTo = nav.url; obj.pageTitle = nav.title; if (nav.h1) obj.pageH1 = nav.h1; }
}

// Shared helper: resolve CSS selector to screen center coordinates in Safari
// Uses JS-only viewport calculation (screenX/Y + outerWidth/Height - innerWidth/Height)
// which eliminates the need for an AppleScript bounds call (~300ms savings per operation)
async function findElementScreenCoords(selector: string, textFilter?: string, scroll = true, hrefFilter?: string, index?: number): Promise<
  { x: number; y: number; left: number; top: number; width: number; height: number; tag: string; text: string; id?: string; title?: string; href?: string; target?: string; ariaLabel?: string; role?: string; total?: number; matches?: string[]; hidden?: boolean; obscuredBy?: string } | { error: string }
> {
  const selectorJson = JSON.stringify(selector);
  // Compute click point with hit-test: for inline elements that wrap to multiple lines,
  // the bounding rect center may fall in a gap between lines. Try center first, then
  // fall back to top-left quadrant (first line of text).
  const { stmt: findEl } = buildFindElJS(selector, textFilter, hrefFilter, index);
  const errSuffix = (textFilter ? ` + " with text: " + ${JSON.stringify(textFilter)}` : "") + (hrefFilter ? ` + " with href: " + ${JSON.stringify(hrefFilter)}` : "");
  const { code: errDiag, ref: errDiagRef } = buildErrDiagJS(selectorJson, textFilter, hrefFilter);
  // Scroll into view first (if enabled), then read rect — combined in one JS call saves ~300ms
  const scrollCode = scroll ? `el.scrollIntoView({block:'center',behavior:'instant'});` : "";
  const jsCode = `(function() {
  try{
  ${findEl}
  if (!el) {${errDiag}return JSON.stringify({error: "No element found for: " + ${selectorJson}${errSuffix}${errDiagRef} + " (on " + location.href + ")"});}
  ${scrollCode}
  var r = el.getBoundingClientRect();
  var cx = r.left + r.width/2, cy = r.top + r.height/2;
  var hit = document.elementFromPoint(cx, cy);
  var _obscured=null;
  if (hit && !el.contains(hit) && hit !== el) {
    cx = r.left + Math.min(r.width/4, 20);
    cy = r.top + Math.min(r.height/4, 10);
    var hit2 = document.elementFromPoint(cx, cy);
    if (hit2 && !el.contains(hit2) && hit2 !== el) {
      var _ot=hit.tagName.toLowerCase()+(hit.id?"#"+hit.id:hit.className?"."+hit.className.split(" ")[0]:"");
      _obscured=_ot;
    }
  }
  var vl = window.screenX + (window.outerWidth - window.innerWidth);
  var vt = window.screenY + (window.outerHeight - window.innerHeight);
  var _origin=location.origin;
  var _et=(el.innerText||el.textContent||"").replace(/\\s+/g," ").trim().slice(0,100);if(!_et){var _img=el.querySelector("img");if(_img&&_img.alt)_et="[img: "+_img.alt.trim().slice(0,60)+"]"}var o={x:Math.round(vl+cx),y:Math.round(vt+cy),left:Math.round(vl+r.left),top:Math.round(vt+r.top),width:Math.round(r.width),height:Math.round(r.height),tag:el.tagName.toLowerCase(),text:_et};if(r.width===0&&r.height===0)o.hidden=true;if(_obscured)o.obscuredBy=_obscured;if(el.id)o.id=el.id;var _ti=el.title;if(_ti&&_ti!==_et)o.title=_ti.slice(0,120);if(el.href)o.href=el.href.startsWith(_origin+"/")?el.href.slice(_origin.length):el.href===_origin?"/":el.href;if(el.target&&el.target!=="_self")o.target=el.target;var _al=el.getAttribute("aria-label");if(_al)o.ariaLabel=_al;var _rl=el.getAttribute("role");if(_rl)o.role=_rl;if(_els.length>1){o.total=_els.length;o.matches=Array.from(_els).slice(0,3).map(function(e){var _mt=(e.innerText||e.textContent||"").replace(/\\s+/g," ").trim().slice(0,30);if(!_mt){var _mi=e.querySelector("img");if(_mi&&_mi.alt)_mt="[img: "+_mi.alt.trim().slice(0,20)+"]"}return e.tagName.toLowerCase()+":"+_mt})}return JSON.stringify(o);
  }catch(e){return JSON.stringify({error:e.message+" (on "+location.href+")"});}
})()`;

  const jsResult = await runSafariJS(jsCode);
  if (jsResult.exitCode !== 0) return { error: `JS error: ${jsResult.stderr}` };

  let data: { error?: string; x: number; y: number; left: number; top: number; width: number; height: number; tag: string; text: string; id?: string; title?: string; href?: string; target?: string; ariaLabel?: string; role?: string; total?: number; matches?: string[]; hidden?: boolean; obscuredBy?: string };
  try { data = JSON.parse(jsResult.stdout.trim()); } catch { return { error: `Failed to parse: ${jsResult.stdout}` }; }
  if (data.error) return { error: data.error };
  // Screen x,y and all metadata pre-computed in JS — pass through directly
  return data as Exclude<typeof data, { error: string }>;
}

export function registerSafariTools(server: McpServer) {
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
    "scroll_page",
    {
      title: "Scroll Web Page",
      description:
        "Scroll the current Safari page using JavaScript window.scrollBy() or scrollTo(). Works regardless of which app is frontmost — no focus required. Use this instead of scroll for web pages. Returns new scroll position and a preview of visible text content. Use `pages` param to scroll by viewport heights (e.g. pages:1 = one screenful down, pages:-1 = one screenful up).",
      inputSchema: z.object({
        x: z
          .number()
          .optional()
          .describe("Horizontal scroll in pixels. Positive = right, negative = left. Default 0."),
        y: z
          .number()
          .optional()
          .describe("Vertical scroll in pixels. Positive = down, negative = up. Default 0."),
        pages: z
          .number()
          .optional()
          .describe("Scroll by viewport heights instead of pixels. pages:1 = one screenful down, pages:-1 = one screenful up. Keeps 10% overlap for reading context. Overrides y when set."),
        smooth: z
          .boolean()
          .optional()
          .describe("Use smooth scrolling animation. Default false (instant)."),
        absolute: z
          .boolean()
          .optional()
          .describe("If true, scroll to absolute position (scrollTo) instead of relative (scrollBy). Default false."),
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
    async ({ x, y, pages, smooth, absolute, wait, screenshot }) => {
      const px = x ?? 0;
      const behavior = smooth ? "smooth" : "instant";
      const fn = absolute ? "scrollTo" : "scrollBy";
      // pages param: scroll by viewport heights with 10% overlap for reading context
      const pyExpr = pages !== undefined
        ? `Math.round(${pages} * window.innerHeight * 0.9)`
        : String(y ?? 0);
      const code = `(function(){var _py=${pyExpr};window.${fn}({top:_py,left:${px},behavior:'${behavior}'});var o={x:Math.round(window.scrollX),y:Math.round(window.scrollY),ph:document.documentElement.scrollHeight,vh:window.innerHeight,scrolledY:_py};${buildVisibleTextJS(300, "window.innerHeight")}return JSON.stringify(o)})()`;
      const result = await runSafariJS(code, 5000);
      if (result.exitCode !== 0) {
        const stderr = result.stderr;
        let message = `Scroll failed: ${stderr}`;
        if (stderr.includes("Allow JavaScript from Apple Events")) {
          message = "Safari JavaScript blocked. Enable: Develop > Developer Settings > Allow JavaScript from Apple Events.";
        } else if (isSafariNotRunning(stderr)) {
          message = SAFARI_NOT_RUNNING_MSG;
        }
        return { content: [{ type: "text", text: message }], isError: true };
      }
      let scrollX = 0, scrollY = 0, pageHeight = 0, viewportHeight = 0, scrolledY = 0;
      let visibleText = "";
      let currentHeading = "";
      let nextHeading = "";
      try {
        const d = JSON.parse(result.stdout.trim());
        scrollX = d.x; scrollY = d.y; pageHeight = d.ph; viewportHeight = d.vh; scrolledY = d.scrolledY ?? 0;
        visibleText = d.visibleText || "";
        currentHeading = d.currentHeading || "";
        nextHeading = d.nextHeading || "";
      } catch {
        // Fallback for old format
        [scrollX, scrollY] = result.stdout.trim().split(",").map(Number);
      }
      // Boundary indicators
      const atTop = scrollY === 0;
      const atBottom = pageHeight > 0 && scrollY + viewportHeight >= pageHeight - 1;
      const pct = pageHeight > viewportHeight ? Math.round(scrollY / (pageHeight - viewportHeight) * 100) : 100;
      const boundary = atTop && atBottom ? " (page fits in viewport)" : atTop ? " (at top)" : atBottom ? " (at bottom)" : ` (${pct}%)`;
      const py = pages !== undefined ? scrolledY : (y ?? 0);
      const pagesNote = pages !== undefined ? ` (${pages} page${Math.abs(pages) !== 1 ? "s" : ""} = ${scrolledY}px)` : "";
      const headingNote = currentHeading ? `\nSection: ${currentHeading}` : "";
      const nextHeadingNote = nextHeading ? `\nNext: ${nextHeading}` : "";
      const textNote = visibleText ? `\nVisible: ${visibleText}` : "";
      const totalPages = viewportHeight > 0 ? Math.ceil(pageHeight / viewportHeight) : 1;
      const currentPage = viewportHeight > 0 ? Math.floor(scrollY / viewportHeight) + 1 : 1;
      const pageNote = totalPages > 1 ? ` [page ${currentPage}/${totalPages}]` : "";
      const extra = await afterAction(wait, screenshot);
      return {
        content: [
          {
            type: "text",
            text: `Scrolled page ${absolute ? "to" : "by"} (${px}px, ${py}px)${pagesNote}. Position: scrollX=${scrollX}, scrollY=${scrollY}${boundary}${pageNote}${headingNote}${nextHeadingNote}${textNote}`,
          },
          ...extra,
        ],
      };
    }
  );

  server.registerTool(
    "drag_element",
    {
      title: "Drag DOM Element",
      description:
        "Drag one DOM element to another in Safari — drag-and-drop automation using CSS selectors. Scrolls both elements into view, computes their screen coordinates, then performs the drag. Auto-detects drag method: HTML5 DragEvent API for draggable='true' elements, native mouse drag for others (jQuery UI, Sortable.js). Reports which method was used.",
      inputSchema: z.object({
        startSelector: z.string().describe("CSS selector of the element to drag from"),
        endSelector: z.string().describe("CSS selector of the element to drag to (drop target)"),
        timeout: z.number().optional().describe("Auto-wait: max milliseconds to wait for both start and end elements to appear. Polls every 200ms. Useful for AJAX-loaded content."),
        wait: z.number().optional().describe("Milliseconds to wait after drag. Useful for animations."),
        screenshot: z.boolean().optional().describe("If true, capture screenshot after drag."),
      }),
    },
    async ({ startSelector, endSelector, timeout, wait, screenshot }) => {
      // Auto-wait for both elements if timeout specified
      if (timeout) {
        const startCheck = buildElementCheckJS(`document.querySelector(${JSON.stringify(startSelector)})`);
        if (!await pollForElement(startCheck, timeout)) {
          const pageUrl = await getCurrentPageUrl();
          return { content: [{ type: "text", text: `Timeout: start element "${startSelector}" not found after ${timeout}ms${pageUrl ? ` (on ${pageUrl})` : ""}` }], isError: true };
        }
        const endCheck = buildElementCheckJS(`document.querySelector(${JSON.stringify(endSelector)})`);
        if (!await pollForElement(endCheck, timeout)) {
          const pageUrl = await getCurrentPageUrl();
          return { content: [{ type: "text", text: `Timeout: end element "${endSelector}" not found after ${timeout}ms${pageUrl ? ` (on ${pageUrl})` : ""}` }], isError: true };
        }
      }
      // findElementScreenCoords scrolls into view by default
      const start = await findElementScreenCoords(startSelector);
      if ("error" in start) { const errShot = screenshot ? await captureScreenshot() : []; return { content: [{ type: "text", text: `Start element: ${start.error}` }, ...errShot], isError: true }; }

      const end = await findElementScreenCoords(endSelector);
      if ("error" in end) { const errShot = screenshot ? await captureScreenshot() : []; return { content: [{ type: "text", text: `End element: ${end.error}` }, ...errShot], isError: true }; }

      // Check if source element has draggable="true" — only HTML5 DnD elements use DragEvent API.
      // jQuery UI, Sortable.js etc. use mouse events and won't respond to synthetic DragEvents.
      const checkDraggable = `document.querySelector(${JSON.stringify(startSelector)})?.draggable===true`;
      const draggableResult = await runSafariJS(checkDraggable, 3000);
      const isDraggable = draggableResult.exitCode === 0 && draggableResult.stdout.trim() === "true";

      let webDnD = false;
      if (isDraggable) {
        // HTML5 DragEvent API — must run BEFORE native cliclick on draggable elements
        // (native mouse drag triggers browser's real DnD system, causing double-swap)
        const dragJS = `(function(){
  var src=document.querySelector(${JSON.stringify(startSelector)});
  var tgt=document.querySelector(${JSON.stringify(endSelector)});
  if(!src||!tgt)return "no-elements";
  var dt=new DataTransfer();
  // Intercept setData/getData: synthetic DataTransfer may not persist data across events
  // (browser security model restricts getData on synthetic DragEvents in some engines)
  var _store={};
  var _origSet=dt.setData.bind(dt);
  dt.setData=function(t,d){_store[t]=d;try{_origSet(t,d)}catch(e){}};
  var _origGet=dt.getData.bind(dt);
  dt.getData=function(t){return _store[t]!==undefined?_store[t]:_origGet(t)};
  src.dispatchEvent(new DragEvent("dragstart",{bubbles:true,cancelable:true,dataTransfer:dt}));
  tgt.dispatchEvent(new DragEvent("dragenter",{bubbles:true,cancelable:true,dataTransfer:dt}));
  tgt.dispatchEvent(new DragEvent("dragover",{bubbles:true,cancelable:true,dataTransfer:dt}));
  tgt.dispatchEvent(new DragEvent("drop",{bubbles:true,cancelable:true,dataTransfer:dt}));
  src.dispatchEvent(new DragEvent("dragend",{bubbles:true,cancelable:true,dataTransfer:dt}));
  return "ok";
})()`;
        const jsResult = await runSafariJS(dragJS, 5000);
        webDnD = jsResult.exitCode === 0 && jsResult.stdout.trim() === "ok";
      }

      // Native cliclick drag for non-draggable elements (jQuery UI, Sortable.js) or native apps
      if (!webDnD) {
        const dragResult = await execCommand("cliclick", [`dd:${start.x},${start.y}`, `dm:${end.x},${end.y}`, `du:${end.x},${end.y}`]);
        if (dragResult.exitCode !== 0) return { content: [{ type: "text", text: `Drag failed: ${dragResult.stderr}` }], isError: true };
      }

      const extra = await afterAction(wait, screenshot);
      const obj: Record<string, unknown> = { dragged: startSelector, to: endSelector, from: { x: start.x, y: start.y }, to_coords: { x: end.x, y: end.y }, method: webDnD ? "dragEvent" : "native" };
      if (start.hidden) obj.startHidden = true;
      if (end.hidden) obj.endHidden = true;
      if (start.obscuredBy) obj.startObscuredBy = start.obscuredBy;
      if (end.obscuredBy) obj.endObscuredBy = end.obscuredBy;
      return {
        content: [
          { type: "text", text: JSON.stringify(obj) },
          ...extra,
        ],
      };
    }
  );

  server.registerTool(
    "scroll_element",
    {
      title: "Scroll DOM Element",
      description:
        "Scroll a specific DOM element (overflow container) in Safari — for scrolling inside a div with overflow:auto/scroll, not the page. Returns new scrollTop/scrollLeft.",
      inputSchema: z.object({
        selector: z.string().describe("CSS selector for the scrollable container element"),
        y: z.number().optional().describe("Vertical scroll amount in pixels (positive=down, negative=up). Default 0."),
        x: z.number().optional().describe("Horizontal scroll amount in pixels. Default 0."),
        absolute: z.boolean().optional().describe("If true, scroll to absolute position instead of relative. Default false."),
        wait: z.number().optional().describe("Milliseconds to wait after scrolling. Useful for letting content load or animations settle."),
        screenshot: z.boolean().optional().describe("If true, capture screenshot after scrolling."),
      }),
    },
    async ({ selector, y = 0, x = 0, absolute, wait, screenshot }) => {
      const selectorJson = JSON.stringify(selector);
      const fn = absolute ? "scrollTo" : "scrollBy";
      const jsCode = `(function(){try{var el=document.querySelector(${selectorJson});if(!el){var _sc=[];document.querySelectorAll("*").forEach(function(e){var s=getComputedStyle(e);if((s.overflow==="auto"||s.overflow==="scroll"||s.overflowY==="auto"||s.overflowY==="scroll")&&e.scrollHeight>e.clientHeight+10){var id=e.id?"#"+e.id:e.className?"."+e.className.split(" ")[0]:e.tagName.toLowerCase();_sc.push(id)}});var diag=_sc.length>0?". Scrollable containers: "+_sc.slice(0,5).join(", "):"";return JSON.stringify({error:"Not found: "+${selectorJson}+diag+" (on "+location.href+")"})}el.${fn}({top:${y},left:${x},behavior:"instant"});var st=Math.round(el.scrollTop),sl=Math.round(el.scrollLeft),sh=el.scrollHeight,ch=el.clientHeight;var o={scrollTop:st,scrollLeft:sl};if(sh>ch){var atB=st+ch>=sh-1;if(st===0)o.position="top";else if(atB)o.position="bottom";else o.position=Math.round(st/(sh-ch)*100)+"%";}return JSON.stringify(o);}catch(e){return JSON.stringify({error:e.message+" (on "+location.href+")"});}})()`;
      const result = await runSafariJS(jsCode, 5000);
      if (result.exitCode !== 0) return { content: [{ type: "text", text: `Failed: ${result.stderr}` }], isError: true };
      const output = result.stdout.trim();
      try {
        const data = JSON.parse(output);
        if (data.error) return { content: [{ type: "text", text: data.error }], isError: true };
      } catch {}
      const extra = await afterAction(wait, screenshot);
      return { content: [{ type: "text", text: output }, ...extra] };
    }
  );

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
    "get_links",
    {
      title: "Get Page Links",
      description:
        "Extract all links (anchor tags with href) from the current Safari page. Returns each link's text and URL. Useful for understanding page navigation, finding specific links, or scraping link lists.",
      inputSchema: z.object({
        selector: z.string().optional().describe("CSS selector to scope the search (e.g. 'nav', 'main'). Default: entire page."),
        filter: z.string().optional().describe("Only include links whose URL contains this string (e.g. '/blog', 'github.com')."),
        text: z.string().optional().describe("Only include links whose text contains this string (case-insensitive substring match)."),
        maxResults: z.number().optional().describe("Maximum number of links to return. Default: 50."),
        offset: z.number().optional().describe("Skip the first N links. Use with maxResults to paginate (e.g. offset:50, maxResults:50 for links 51-100). Default: 0."),
      }),
    },
    async ({ selector, filter, text: textFilter, maxResults = 50, offset: linkOffset }) => {
      const selJson = JSON.stringify(selector || "");
      const jsCode = `(function(){try{
  var roots=${selector ? `Array.from(document.querySelectorAll(${JSON.stringify(selector)}))` : `[document]`};
  if(!roots.length)return JSON.stringify({error:"Scope not found: "+${selJson}+" (on "+location.href+")"});
  var links=[];
  var _origin=location.origin;
  roots.forEach(function(root){Array.from(root.querySelectorAll("a[href]")).forEach(function(a){var h=a.href;var t=(a.innerText||a.textContent||"").trim().replace(/\\s+/g," ").slice(0,120);if(!t){var _img=a.querySelector("img");if(_img&&_img.alt)t="[img: "+_img.alt.trim().slice(0,80)+"]"}var o={text:t,href:h.startsWith(_origin+"/")?h.slice(_origin.length):h===_origin?"/":h};if(a.title)o.title=a.title;if(a.target&&a.target!=="_self")o.target=a.target;var _al=a.getAttribute("aria-label");if(_al)o.ariaLabel=_al;links.push(o);});});
  links=links.filter(function(l){return l.href&&!l.href.startsWith("javascript:");});
  ${filter ? `links=links.filter(function(l){return l.href.includes(${JSON.stringify(filter)});});` : ""}
  ${textFilter ? `var _tf=${JSON.stringify(textFilter)}.toLowerCase();links=links.filter(function(l){return l.text.toLowerCase().includes(_tf)||(l.ariaLabel&&l.ariaLabel.toLowerCase().includes(_tf));});` : ""}
  var _seen={};var _deduped=[];links.forEach(function(l){var k=l.href;if(_seen[k]){if(l.text.length>_seen[k].text.length){_seen[k].text=l.text;if(l.title)_seen[k].title=l.title;if(l.ariaLabel)_seen[k].ariaLabel=l.ariaLabel}}else{_seen[k]=l;_deduped.push(l)}});links=_deduped;
  var total=links.length;var _skip=${linkOffset || 0};
  links=links.slice(_skip,_skip+${maxResults});
  var r={count:links.length,links:links};if(total>links.length+_skip)r.total=total;if(_skip>0)r.offset=_skip;
  return JSON.stringify(r);
}catch(e){return JSON.stringify({error:e.message+" (on "+location.href+")"});}})()`;
      const result = await runSafariJS(jsCode);
      if (result.exitCode !== 0) return { content: [{ type: "text", text: `JS error: ${result.stderr}` }], isError: true };
      const linksOutput = result.stdout.trim();
      try { const d = JSON.parse(linksOutput); if (d.error) return { content: [{ type: "text", text: d.error }], isError: true }; } catch {}
      return { content: [{ type: "text", text: linksOutput }] };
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
    "get_form_fields",
    {
      title: "Get Form Fields",
      description:
        "Discover all form input fields (inputs, textareas, selects — excludes buttons) on the current Safari page. Returns each field's tag, type, name, id, placeholder, current value, and a reliable CSS selector for targeting. Useful for understanding a form's structure before using fill_form. For buttons, use page_snapshot.",
      inputSchema: z.object({
        selector: z.string().optional().describe("CSS selector to scope the search (e.g. 'form', '#login-form'). Default: entire page."),
      }),
    },
    async ({ selector }) => {
      const scope = selector ? `document.querySelector(${JSON.stringify(selector)})` : `document`;
      const jsCode = `(function() {try{
  var root = ${scope};
  if (!root) return JSON.stringify({error: "Scope not found: " + ${JSON.stringify(selector || "document")} + " (on " + location.href + ")"});
  var _allF = Array.from(root.querySelectorAll("input:not([type=hidden]):not([type=submit]):not([type=button]):not([type=reset]):not([type=image]),textarea,select"));
  var _visF = _allF.filter(function(el){var s=getComputedStyle(el);if(s.visibility==="hidden"||s.opacity==="0"||s.display==="none")return false;return el.offsetParent!==null||s.position==="fixed"||s.position==="sticky"});
  var _hiddenCount = _allF.length - _visF.length;
  var fields = _visF.map(function(el) {
    var tag = el.tagName.toLowerCase();
    var lbl=el.id?document.querySelector("label[for="+JSON.stringify(el.id)+"]"):null;if(!lbl)lbl=el.closest("label");
    var lblText=null;if(lbl){var _lt="";for(var _li=0;_li<lbl.childNodes.length;_li++){if(lbl.childNodes[_li].nodeType===3)_lt+=lbl.childNodes[_li].textContent}_lt=_lt.trim();if(!_lt)_lt=lbl.textContent.trim();lblText=_lt.replace(/\\s+/g," ").slice(0,60)}
    if(!lblText&&!el.placeholder){var _ns=el.nextSibling;while(_ns&&_ns.nodeType!==3&&_ns.nodeType!==1)_ns=_ns.nextSibling;if(_ns&&_ns.nodeType===3){var _nt=_ns.textContent.trim().replace(/\\s+/g," ").slice(0,60);if(_nt)lblText=_nt}if(!lblText){var _ps=el.previousSibling;while(_ps&&_ps.nodeType!==3&&_ps.nodeType!==1)_ps=_ps.previousSibling;if(_ps&&_ps.nodeType===3){var _pt=_ps.textContent.trim().replace(/\\s+/g," ").slice(0,60);if(_pt)lblText=_pt}}}
    var obj = {tag: tag, type: el.type || tag, selector: null};if(el.name)obj.name=el.name;if(el.id)obj.id=el.id;if(lblText)obj.label=lblText;if(el.placeholder)obj.placeholder=el.placeholder;if(el.required)obj.required=true;if(el.disabled)obj.disabled=true;
    // Build a reliable CSS selector for this field
    if (el.id) { obj.selector = "#" + el.id; }
    else if (el.name && (el.type === "radio" || el.type === "checkbox")) { obj.selector = tag + "[name=" + JSON.stringify(el.name) + "][value=" + JSON.stringify(el.value) + "]"; }
    else if (el.name) { obj.selector = tag + "[name=" + JSON.stringify(el.name) + "]"; }
    else {
      var anc=el.parentElement;while(anc&&!anc.id&&anc!==document.body&&anc!==document.documentElement)anc=anc.parentElement;
      var sameTag=Array.from(el.parentElement.children).filter(function(c){return c.tagName===el.tagName;});
      var idx=sameTag.indexOf(el)+1;var nthPart=sameTag.length>1?tag+":nth-of-type("+idx+")":tag;
      if(anc&&anc.id&&anc!==document.body){obj.selector="#"+CSS.escape(anc.id)+" "+nthPart;}
      else if(document.querySelectorAll(nthPart).length<=1){obj.selector=nthPart;}
      else{obj.selector=(el.parentElement.id?"#"+CSS.escape(el.parentElement.id)+" > ":el.parentElement.tagName.toLowerCase()+" > ")+tag+":nth-of-type("+idx+")";}
    }
    if (el.tagName === "SELECT") {
      obj.options = Array.from(el.options).map(function(o){return {value:o.value,text:o.text.trim()};});
      if(el.multiple){obj.multiple=true;obj.value=Array.from(el.selectedOptions).map(function(o){return o.value})}else{obj.value = el.value;}
    } else if (el.type === "checkbox" || el.type === "radio") {
      obj.value = el.value; if(el.checked)obj.checked=true;
    } else {
      if(el.value)obj.value=el.value;
      if(el.min)obj.min=el.min;if(el.max)obj.max=el.max;if(el.step)obj.step=el.step;
    }
    return obj;
  });
  var _out = {count: fields.length, fields: fields};
  if (_hiddenCount > 0) _out.hiddenFields = _hiddenCount;
  return JSON.stringify(_out);
}catch(e){return JSON.stringify({error:e.message+" (on "+location.href+")"});}})()`;
      const result = await runSafariJS(jsCode);
      if (result.exitCode !== 0) return { content: [{ type: "text", text: `JS error: ${result.stderr}` }], isError: true };
      const fieldsOutput = result.stdout.trim();
      try { const d = JSON.parse(fieldsOutput); if (d.error) return { content: [{ type: "text", text: d.error }], isError: true }; } catch {}
      return { content: [{ type: "text", text: fieldsOutput }] };
    }
  );

  server.registerTool(
    "get_page_info",
    {
      title: "Get Page Info",
      description:
        "Get the current Safari page's title, URL, ready state, h1, brief text preview, link count, form field count, and scroll position in one call. Lighter than page_snapshot — useful for quick page identification after navigation.",
      inputSchema: z.object({}),
    },
    async () => {
      const jsCode = `(function(){var o={title:document.title,url:location.href,readyState:document.readyState};var h1=document.querySelector("h1");if(h1)o.h1=(h1.innerText||h1.textContent||"").replace(/\\s+/g," ").trim().slice(0,80);o.links=document.querySelectorAll("a[href]").length;var ff=document.querySelectorAll("input:not([type=hidden]):not([type=submit]):not([type=button]):not([type=reset]):not([type=image]),textarea,select").length;if(ff)o.formFields=ff;var sh=document.documentElement.scrollHeight,vh=window.innerHeight;if(sh>vh+10){var sy=Math.round(window.scrollY);var mx=sh-vh;var _pos=mx<=0?"fits":sy<=0?"top":(sy+vh>=sh-1?"bottom":Math.round(sy/mx*100)+"%");var _tp2=vh>0?Math.ceil(sh/vh):1;if(_tp2>1){var _cp2=Math.min(Math.floor(sy/vh)+1,_tp2);o.scroll=_pos+" (page "+_cp2+"/"+_tp2+")"}else{o.scroll=_pos}}var _me=document.querySelector("main")||document.querySelector("article")||document.querySelector("[role='main']")||document.body;var _tp="";var _pp=_me.querySelectorAll("p");for(var _i=0;_i<_pp.length;_i++){var _t=(_pp[_i].innerText||"").trim();if(_t.length>=60){_tp=_t.slice(0,200);break}}if(!_tp){var _ss2=[];_me.querySelectorAll("script,style,noscript").forEach(function(s){_ss2.push({e:s,p:s.parentNode,n:s.nextSibling});s.remove()});_tp=(_me.innerText||"").replace(/[ \\t]+/g," ").replace(/\\n{3,}/g,"\\n\\n").trim().slice(0,200);_ss2.forEach(function(s){if(s.n)s.p.insertBefore(s.e,s.n);else s.p.appendChild(s.e)})}if(_tp){var _ls=_tp.lastIndexOf(" ");if(_ls>160)_tp=_tp.slice(0,_ls);o.textPreview=_tp}return JSON.stringify(o)})()`;
      const jsResult = await runSafariJS(jsCode, 5000);

      if (jsResult.exitCode === 0) {
        try {
          JSON.parse(jsResult.stdout.trim()); // validate JSON
          return { content: [{ type: "text", text: jsResult.stdout.trim() }] };
        } catch { /* fall through */ }
      }

      // Fallback: AppleScript for URL and title
      const urlScript = `tell application "Safari" to get URL of current tab of window 1`;
      const urlResult = await execCommand("/usr/bin/osascript", ["-e", urlScript], { timeout: 3000 });
      if (urlResult.exitCode === 0) {
        const titleScript = `tell application "Safari" to get name of current tab of window 1`;
        const titleResult = await execCommand("/usr/bin/osascript", ["-e", titleScript], { timeout: 3000 });
        return { content: [{ type: "text", text: JSON.stringify({ url: urlResult.stdout.trim(), title: titleResult.stdout.trim() || null, readyState: null }) }] };
      }

      return { content: [{ type: "text", text: `Failed to get page info` }], isError: true };
    }
  );

  server.registerTool(
    "page_snapshot",
    {
      title: "Page Snapshot",
      description:
        "Get a comprehensive snapshot of the current Safari page in one call: URL, title, h1, meta description, visible text preview, link count, primary nav links (from <nav> element — text + path), form field count + labels (for fill_form), image count, table count, scroll position, viewport size, page heading outline (h1-h3 with IDs for scroll_to_element), and visible buttons. Use at the start of automation to understand what page is loaded, its structure, and what actions are available. Buttons with identical text are merged with a count field (e.g. {text:'Add to basket', count:20}). Also detects: open dialogs, alert/status live regions ([role='alert'], [role='status'], [aria-live] with content), <details> disclosure widgets, selected text, focused element (tag/id/value/selector for debugging form interactions), and iframes.",
      inputSchema: z.object({
        screenshot: z.boolean().optional().describe("If true, capture a screenshot along with the snapshot data."),
        textPreviewLength: z.number().optional().describe("Max characters for the text preview. Default 500. Increase for content-heavy pages when you need more context (e.g. 2000)."),
      }),
    },
    async ({ screenshot, textPreviewLength }) => {
      const tpLen = textPreviewLength ?? 500;
      const jsCode = `(function(){
  var _tpLen=${tpLen};
  function _vis(el){var s=getComputedStyle(el);if(s.display==="none"||s.visibility==="hidden"||s.opacity==="0")return false;if(!(el.offsetParent!==null||s.position==="fixed"||s.position==="sticky"))return false;if(el.offsetWidth<2&&el.offsetHeight<2)return false;return true;}
  var url=window.location.href;
  var title=document.title;
  var h1s=Array.from(document.querySelectorAll("h1"));var h1el=h1s.find(_vis)||h1s[0]||null;var h1=h1el?(h1el.innerText||h1el.textContent||"").replace(/\\s+/g," ").trim():null;
  var desc=(document.querySelector('meta[name="description"]')||document.querySelector('meta[property="og:description"]'))?.getAttribute("content")||null;
  var _m=document.querySelector("main"),_a=document.querySelector("article"),_rm=document.querySelector("[role='main']"),_c=document.querySelector("#content,.content,[id*='main-content']");var _mainEl=(_m&&_a&&_m.contains(_a))?_a:(_m||_a||_rm||_c||document.body);var _ss=[];_mainEl.querySelectorAll("script,style,noscript").forEach(function(s){_ss.push({e:s,p:s.parentNode,n:s.nextSibling});s.remove()});var textSample="";var _paras=_mainEl.querySelectorAll("p");for(var _pi=0;_pi<_paras.length;_pi++){var _pt=(_paras[_pi].innerText||"").trim();if(_pt.length>=80){textSample=_pt.slice(0,_tpLen);if(textSample.length>=_tpLen){var _ls2=textSample.lastIndexOf(" ");if(_ls2>_tpLen*0.8)textSample=textSample.slice(0,_ls2)}break}}if(!textSample)textSample=(_mainEl?.innerText||"").slice(0,_tpLen*4).replace(/[ \\t]+/g," ").replace(/\\n{3,}/g,"\\n\\n").trim().slice(0,_tpLen);if(textSample.length>=_tpLen){var _ls=textSample.lastIndexOf(" ");if(_ls>_tpLen*0.8)textSample=textSample.slice(0,_ls)}_ss.forEach(function(s){if(s.n)s.p.insertBefore(s.e,s.n);else s.p.appendChild(s.e)});
  var linkCount=document.querySelectorAll("a[href]").length;
  var _navs=document.querySelectorAll("nav,[role='navigation']");var navLinks=null;if(_navs.length>0){var _bestNav=null,_bestC=0;var _candidates=[];_navs.forEach(function(n){if(!_vis(n))return;var c=n.querySelectorAll("a[href]").length;if(c>=2)_candidates.push({el:n,c:c,top:n.getBoundingClientRect().top})});_candidates.sort(function(a,b){return a.top-b.top});var _siteNav=_candidates.find(function(c){return c.c>=2&&c.c<=30});if(!_siteNav&&_candidates.length>0)_siteNav=_candidates[0];if(_siteNav){_bestNav=_siteNav.el;_bestC=_siteNav.c}if(_bestNav&&_bestC>=2){navLinks=Array.from(_bestNav.querySelectorAll("a[href]")).slice(0,10).map(function(a){var t=(a.innerText||a.textContent||"").replace(/\\s+/g," ").trim().slice(0,30);if(!t)return null;var h=a.getAttribute("href")||"";var short=h.startsWith("/")?h.split("?")[0]:"";return short?t+" ("+short+")":t}).filter(Boolean)}}
  var _ffAll=document.querySelectorAll("input:not([type=hidden]):not([type=submit]):not([type=button]):not([type=reset]):not([type=image]),textarea,select");var _ffVis=Array.from(_ffAll).filter(_vis);var formFields=_ffVis.length;var _ffHidden=_ffAll.length-formFields;
  var imgCount=document.querySelectorAll("img").length;var _imgInfo=null;if(imgCount>0){var _imgEls=Array.from(document.querySelectorAll("img")).filter(function(i){return i.offsetWidth>=40&&i.offsetHeight>=40});if(_imgEls.length>0){_imgInfo=_imgEls.slice(0,5).map(function(i){var o={};var alt=(i.alt||"").trim();if(alt)o.alt=alt.slice(0,60);else{var src=i.getAttribute("src")||"";var fn=src.split("/").pop().split("?")[0];if(fn)o.src=fn.slice(0,40)}o.size=i.offsetWidth+"x"+i.offsetHeight;if(i.complete&&i.naturalWidth===0)o.broken=true;return o});if(_imgEls.length>5)_imgInfo.push({total:_imgEls.length})}}
  var _tbls=document.querySelectorAll("table");var tableCount=_tbls.length;var tableInfo=null;if(tableCount>0){tableInfo=Array.from(_tbls).slice(0,8).map(function(t,i){var _allR=t.querySelectorAll("tbody tr,tr").length;var _hdrR=t.querySelectorAll("thead tr").length;var o={rows:_allR-_hdrR};var cap=t.querySelector("caption");if(cap)o.caption=(cap.innerText||"").replace(/\\s+/g," ").trim().slice(0,60);if(t.id)o.selector="#"+t.id;else if(t.className){var cls=t.className.split(/\\s+/).filter(Boolean)[0];if(cls)o.selector="."+cls;}var ths=t.querySelectorAll("thead th,tr:first-child th");if(ths.length>0){o.headers=Array.from(ths).slice(0,8).map(function(h){var c=h.cloneNode(true);c.querySelectorAll("sup").forEach(function(s){s.remove()});return(c.innerText||c.textContent||"").replace(/\\s+/g," ").trim().slice(0,30)}).filter(Boolean);if(ths.length>8)o.columns=ths.length;}else{var _brs=t.querySelectorAll("tbody tr");if(!_brs.length)_brs=t.querySelectorAll("tr");var _kvc=0;for(var _bj=0;_bj<Math.min(_brs.length,5);_bj++){var _bTh=_brs[_bj].querySelectorAll("th"),_bTd=_brs[_bj].querySelectorAll("td");if(_bTh.length===1&&_bTd.length>=1&&_bTd.length<=2)_kvc++}if(_kvc>=2)o.type="key-value"}return o});if(tableCount>8)tableInfo.push({total:tableCount});}
  var _ifrEls=document.querySelectorAll("iframe,frame");var iframeCount=_ifrEls.length;var _ifrInfo=null;if(iframeCount>0){_ifrInfo=Array.from(_ifrEls).slice(0,5).map(function(f){var o={};if(f.id)o.id=f.id;if(f.name)o.name=f.name;var src=f.getAttribute("src")||"";if(src){var short=src.startsWith("/")?src.split("?")[0]:src.length>60?src.slice(0,60)+"...":src;o.src=short}try{var bd=f.contentWindow&&f.contentWindow.document.body;if(bd){var t=(bd.innerText||"").trim().slice(0,60);if(t)o.text=t}}catch(e){o.crossOrigin=true}return o});if(iframeCount>5)_ifrInfo.push({total:iframeCount})}
  var readyState=document.readyState;
  var scrollX=Math.round(window.scrollX);
  var scrollY=Math.round(window.scrollY);
  var viewportWidth=window.innerWidth;
  var viewportHeight=window.innerHeight;
  var pageHeight=document.documentElement.scrollHeight;
  var _hAll=Array.from(document.querySelectorAll("h1,h2,h3")).filter(_vis);var _hTotal=_hAll.length;var headings=_hAll.slice(0,25).map(function(h){var o={level:h.tagName.toLowerCase(),text:(h.innerText||h.textContent||"").replace(/\\s+/g," ").trim().slice(0,80)};if(h.id)o.id=h.id;else if(h.parentElement&&h.parentElement.id&&h===h.parentElement.querySelector(":scope>h1,:scope>h2,:scope>h3,:scope>h4,:scope>h5,:scope>h6"))o.id=h.parentElement.id;if(!o.id){var _ha=h.querySelector("a[id]")||(h.parentElement?h.parentElement.querySelector(":scope>a[id]"):null);if(_ha)o.id=_ha.id}return o});if(_hTotal>25)headings.push({total:_hTotal});
  var _btnSel="button,input[type='submit'],input[type='button'],[role='button']";var _mc=document.querySelector("main,[role='main'],article");var _mcSet=new Set(_mc?Array.from(_mc.querySelectorAll(_btnSel)):[]);var _allEls=Array.from(document.querySelectorAll(_btnSel)).filter(_vis);var _seen={};var btns=[];_allEls.forEach(function(el){if(el.type==="checkbox"||el.type==="radio")return;var t=(el.innerText||el.textContent||"").replace(/\\s+/g," ").trim()||el.getAttribute("aria-label")||el.value||null;if(!t)return;t=t.slice(0,50);if(_seen[t]){_seen[t].count=(_seen[t].count||1)+1}else{var o={text:t};if(el.id)o.id=el.id;if(el.type&&el.type!=="button")o.type=el.type;if(el.disabled)o.disabled=true;if(_mcSet.has(el))o._m=1;_seen[t]=o;btns.push(o)}});btns.sort(function(a,b){return(b._m||0)-(a._m||0)});btns.forEach(function(b){delete b._m});var _btnTotal=btns.length;btns=btns.slice(0,10);if(_btnTotal>10)btns.push({total:_btnTotal})
  var formLabels=[];
  var _ffForLabels=_ffVis.filter(function(f){var t=(f.type||"").toLowerCase();return(t!=="checkbox"&&t!=="radio")||!!f.closest("form")});
  if(_ffForLabels.length>0){var _flSeen={};_ffForLabels.slice(0,20).forEach(function(f){var tag=f.tagName.toLowerCase();var type=f.type||tag;var label=null;if(f.id){var lbl=document.querySelector('label[for="'+CSS.escape(f.id)+'"]');if(lbl)label=lbl.textContent.trim();}if(!label){var pl=f.closest("label");if(pl){var t="";for(var _cn=0;_cn<pl.childNodes.length;_cn++){var _nd=pl.childNodes[_cn];if(_nd.nodeType===3)t+=_nd.textContent}t=t.trim();if(!t)t=pl.textContent.trim();if(t)label=t;}}if(!label&&f.placeholder)label=f.placeholder;if(!label&&f.getAttribute("aria-label"))label=f.getAttribute("aria-label");if(!label&&f.name)label=f.name;if(!label){var _ns2=f.nextSibling;if(_ns2&&_ns2.nodeType===3){var _nt2=_ns2.textContent.trim().replace(/\\s+/g," ").slice(0,60);if(_nt2)label=_nt2}if(!label){var _ps2=f.previousSibling;if(_ps2&&_ps2.nodeType===3){var _pt2=_ps2.textContent.trim().replace(/\\s+/g," ").slice(0,60);if(_pt2)label=_pt2}}}if(label)label=label.replace(/\\s+/g," ").trim().slice(0,60);var _flKey=(label||"")+"|"+type;if(_flSeen[_flKey])return;_flSeen[_flKey]=1;var suffix="("+type;if(tag==="select"){var opts=Array.from(f.options).filter(function(o){return o.value}).map(function(o){return o.text.trim()}).slice(0,5);if(opts.length>0){suffix="("+(f.multiple?"multi-select":"select")+": "+opts.join("|")+(f.options.length>5?"| ..."+f.options.length+" total":"")+""}if(f.multiple){var _ms=Array.from(f.selectedOptions).map(function(o){return o.text.trim()});if(_ms.length>0)suffix+=" = "+_ms.join(", ")}else{var sv=f.options[f.selectedIndex]?.text.trim();if(sv)suffix+=" = "+sv}}else if(type==="checkbox"||type==="radio"){if(f.checked)suffix+=": checked"}else{var cv=f.value;if(cv)suffix+=": "+cv.slice(0,20)+(cv.length>20?"...":"")}suffix+=")";formLabels.push(label?(label+" "+suffix):suffix);});}
  formLabels=formLabels.filter(function(v,i,a){return a.indexOf(v)===i});if(_ffForLabels.length>20)formLabels.push("{total:"+_ffForLabels.length+"}");
  var sel=window.getSelection();var selectedText=sel&&sel.toString()?sel.toString().slice(0,200):null;
  var _dlgSet=new Set();var _dlgs=[];Array.from(document.querySelectorAll('dialog[open],[role="dialog"],[role="alertdialog"]')).forEach(function(d){if(_vis(d)||d.hasAttribute("open")){_dlgSet.add(d);_dlgs.push(d)}});if(_dlgs.length===0){var _mcs=document.querySelectorAll('.modal,.dialog,.popup,.lightbox,[class*="modal"],[class*="Modal"],[class*="dialog"],[class*="Dialog"]');Array.from(_mcs).forEach(function(m){if(!_dlgSet.has(m)&&_vis(m)){var s=getComputedStyle(m);if(s.position==="fixed"||s.position==="absolute"){_dlgSet.add(m);_dlgs.push(m)}}})}_dlgs=_dlgs.slice(0,3).map(function(d){var o={};var t=(d.innerText||"").replace(/\\s+/g," ").trim().slice(0,100);if(t)o.text=t;if(d.id)o.id=d.id;var cn=d.className;if(cn&&typeof cn==="string"){var mc=cn.match(/modal|dialog|popup|lightbox/i);if(mc)o.class=mc[0].toLowerCase()}return o});
  var _alerts=Array.from(document.querySelectorAll('[role="alert"],[role="status"],[aria-live]:not([aria-live="off"])')).filter(function(a){return (a.innerText||"").trim().length>0&&_vis(a)}).slice(0,5).map(function(a){var o={role:a.getAttribute("role")||a.getAttribute("aria-live")||"live",text:(a.innerText||"").replace(/\\s+/g," ").trim().slice(0,150)};if(a.id)o.id=a.id;return o});
  var _details=document.querySelectorAll("details");var detailsCount=_details.length;var detailsInfo=null;if(detailsCount>0){detailsInfo=Array.from(_details).slice(0,10).map(function(d){var s=d.querySelector("summary");var o={summary:s?(s.innerText||"").replace(/\\s+/g," ").trim().slice(0,60):"(no summary)",open:d.open};if(d.id)o.id=d.id;return o});if(detailsCount>10)detailsInfo.push({total:detailsCount});}
  var _ae=document.activeElement;var focusedElement=null;if(_ae&&_ae!==document.body&&_ae!==document.documentElement){var _fo={tag:_ae.tagName.toLowerCase()};if(_ae.id)_fo.id=_ae.id;if(_ae.name)_fo.name=_ae.name;var _ft=(_ae.type||"").toLowerCase();if(_ft)_fo.type=_ft;if(_ae.placeholder)_fo.placeholder=_ae.placeholder.slice(0,30);var _fv=_ae.value;if(_fv!==undefined&&_fv!=="")_fo.value=_fv.slice(0,50);var _sel=_ae.id?"#"+CSS.escape(_ae.id):(_ae.name?_ae.tagName.toLowerCase()+"[name="+JSON.stringify(_ae.name)+"]":null);if(_sel)_fo.selector=_sel;focusedElement=_fo;}
  var _maxScroll=pageHeight-viewportHeight;var _scrollPos=_maxScroll<=0?"fits":scrollY<=0?"top":(scrollY+viewportHeight>=pageHeight-1?"bottom":Math.round(scrollY/_maxScroll*100)+"%");
  var _sp=viewportHeight>0?Math.ceil(pageHeight/viewportHeight):1;var _cp=viewportHeight>0?Math.min(Math.floor(scrollY/viewportHeight)+1,_sp):1;
  var _scrollObj={x:scrollX,y:scrollY,position:_scrollPos};if(_sp>1)_scrollObj.page=_cp+"/"+_sp;
  var snap={url,title,textPreview:textSample,links:linkCount,scroll:_scrollObj,viewport:{width:viewportWidth,height:viewportHeight},pageHeight};if(h1)snap.h1=h1;if(desc)snap.description=desc;if(formFields>0||_ffHidden>0){snap.formFields=formFields;if(_ffHidden>0)snap.hiddenFormFields=_ffHidden;}if(_imgInfo)snap.images=_imgInfo;else if(imgCount>0)snap.images=imgCount;if(tableInfo)snap.tables=tableInfo;else if(tableCount>0)snap.tables=tableCount;if(btns.length>0)snap.buttons=btns;if(readyState!=="complete")snap.readyState=readyState;if(headings.length>0)snap.headings=headings;if(_ifrInfo)snap.iframes=_ifrInfo;else if(iframeCount>0)snap.iframes=iframeCount;if(_dlgs.length>0)snap.dialogs=_dlgs;if(_alerts.length>0)snap.alerts=_alerts;if(detailsInfo)snap.details=detailsInfo;
  if(navLinks&&navLinks.length>0)snap.nav=navLinks;
  if(formLabels.length>0)snap.formLabels=formLabels;
  if(selectedText)snap.selectedText=selectedText;
  if(focusedElement)snap.focusedElement=focusedElement;
  return JSON.stringify(snap);
})()`;
      const result = await runSafariJS(jsCode);
      if (result.exitCode !== 0) {
        // Fallback to AppleScript for basic info
        const urlScript = `tell application "Safari" to get URL of current tab of window 1`;
        const urlResult = await execCommand("/usr/bin/osascript", ["-e", urlScript], { timeout: 3000 });
        return { content: [{ type: "text", text: JSON.stringify({ url: urlResult.stdout.trim(), title: null, error: result.stderr }) }], isError: true };
      }
      const extra = await afterAction(undefined, screenshot);
      return { content: [{ type: "text", text: result.stdout.trim() }, ...extra] };
    }
  );

  server.registerTool(
    "get_table_data",
    {
      title: "Extract Table Data",
      description:
        "Extract data from an HTML table as JSON rows. Each row is an object keyed by header text (from <th>). Multi-row headers with colspan/rowspan are merged into composite keys (e.g. '8 bit - Signed'). If no headers, keys are 'col0', 'col1', etc. Key-value tables (each row has th+td) return {type:'key-value'}. Cell values truncated to 300 chars. Wide tables truncated to maxColumns (default 20) with totalColumns reported.",
      inputSchema: z.object({
        selector: z.string().optional().describe("CSS selector for the table (e.g. 'table', '#results-table'). Default: first table on page."),
        index: z.number().optional().describe("Get the Nth matching table (0-based). Default: 0 (first match). Useful when a page has multiple tables matching the selector."),
        maxRows: z.number().optional().describe("Maximum rows to return. Default: 100."),
        offset: z.number().optional().describe("Skip the first N data rows. Use with maxRows to paginate large tables (e.g. offset:10, maxRows:10 for rows 11-20). Default: 0."),
        maxColumns: z.number().optional().describe("Maximum columns to return. Default: 20. Wide tables are truncated with a totalColumns count."),
        timeout: z.number().optional().describe("Auto-wait: max milliseconds to wait for the table to appear. Polls every 200ms. Useful for AJAX-loaded tables."),
      }),
    },
    async ({ selector, index: tableIndex, maxRows, offset: rowOffset, maxColumns, timeout }) => {
      // Auto-wait for table element if timeout specified
      if (timeout) {
        const checkSel = selector || "table";
        const checkCode = `(function(){var el=document.querySelector(${JSON.stringify(checkSel)});return el?"found":"not found"})()`;
        if (!await pollForElement(checkCode, timeout)) {
          const pageUrl = await getCurrentPageUrl();
          return { content: [{ type: "text", text: `Timeout: table "${checkSel}" not found after ${timeout}ms${pageUrl ? ` (on ${pageUrl})` : ""}` }], isError: true };
        }
      }
      const sel = JSON.stringify(selector || "table");
      const limit = maxRows || 100;
      const skip = rowOffset || 0;
      const colLimit = maxColumns || 20;
      const idx = tableIndex ?? 0;
      const jsCode = `(function(){try{
  var _maxCols=${colLimit};
  var _allTbls=document.querySelectorAll(${sel});
  var tbl=_allTbls[${idx}]||null;
  if(_allTbls.length>1&&tbl){var _ti={tableIndex:${idx},totalTables:_allTbls.length};}
  if(!tbl&&_allTbls.length>0&&${idx}>0)return JSON.stringify({error:"Table index ${idx} out of range ("+_allTbls.length+" tables found for "+${sel}+")"});
  if(!tbl){var _at=document.querySelectorAll("table");var _info="No table found for: "+${sel};if(_at.length>0){_info+=". Page has "+_at.length+" table(s): "+Array.from(_at).slice(0,5).map(function(t,i){var s=t.id?"#"+t.id:(t.className?"."+t.className.split(" ")[0]:"table");var rows=t.querySelectorAll("tr").length;return i+":"+s+"("+rows+"r)"}).join(", ");if(_at.length>5)_info+=" ...";}return JSON.stringify({error:_info+" (on "+location.href+")"});}
  var _cap=tbl.querySelector("caption");var caption=_cap?(_cap.innerText||_cap.textContent||"").replace(/\\s+/g," ").trim().slice(0,100):null;
  var _maxCell=300;
  function cleanText(el){var ul=el.querySelector("ul,ol");if(ul){var lis=Array.from(ul.children).filter(function(c){return c.tagName==="LI"});if(lis.length>=2){var t=lis.map(function(li){return(li.innerText||"").replace(/\\s+/g," ").trim()}).filter(Boolean).join(", ");return t.length>_maxCell?t.slice(0,_maxCell)+"...":t}}var t=(el.innerText||"").replace(/\\s+/g," ").trim();return t.length>_maxCell?t.slice(0,_maxCell)+"...":t;}
  function cleanHeader(el){var c=el.cloneNode(true);c.querySelectorAll("sup").forEach(function(s){s.remove()});var t=(c.innerText||c.textContent||"").replace(/\\s+/g," ").trim();return t.length>_maxCell?t.slice(0,_maxCell)+"...":t;}
  // Separate header rows from data rows (handles thead and auto-detected headers)
  var _thead=tbl.querySelector("thead");var _hdrTrs=[];
  if(_thead)_hdrTrs=Array.from(_thead.querySelectorAll("tr"));
  var allTrs=Array.from(tbl.querySelectorAll("tbody tr"));
  if(allTrs.length===0){var _all=tbl.querySelectorAll("tr");for(var i=0;i<_all.length;i++){if(!_thead||!_thead.contains(_all[i]))allTrs.push(_all[i]);}}
  if(!_thead){for(var i=0;i<allTrs.length;i++){var _ths=allTrs[i].querySelectorAll("th"),_tds=allTrs[i].querySelectorAll("td");if(_ths.length>0&&_tds.length===0)_hdrTrs.push(allTrs[i]);else break;}}
  var _ds=_thead?0:_hdrTrs.length;
  // Key-value detection on data rows
  var kvDataRows=[];var kvSkipRows=0;
  for(var k=_ds;k<allTrs.length;k++){var kths=allTrs[k].querySelectorAll("th"),ktds=allTrs[k].querySelectorAll("td");if(kths.length===1&&ktds.length>=1&&ktds.length<=2){kvDataRows.push(allTrs[k]);}else if(kths.length===0||(kths.length===1&&ktds.length===0)){kvSkipRows++;}else{kvDataRows=[];break;}}
  if(kvDataRows.length>=2){
    var kvRows=[];var _kvSkip=${skip};
    for(var k=0;k<kvDataRows.length&&kvRows.length<${limit};k++){
      if(_kvSkip>0){_kvSkip--;continue;}
      var key=cleanHeader(kvDataRows[k].querySelector("th"));
      var tds=kvDataRows[k].querySelectorAll("td");
      var val=tds.length===1?cleanText(tds[0]):Array.from(tds).map(function(td){return cleanText(td);});
      kvRows.push({key:key,value:val});
    }
    var kvObj={type:"key-value",rowCount:kvRows.length,rows:kvRows};
    if(caption)kvObj.caption=caption;
    if(kvDataRows.length>kvRows.length+${skip})kvObj.totalRows=kvDataRows.length;
    if(${skip}>0)kvObj.offset=${skip};
    // Include column headers for key-value tables with 2+ value columns
    if(kvRows.length>0&&Array.isArray(kvRows[0].value)&&_hdrTrs.length>0){var _kvHdrs=[];var _lastHdr=_hdrTrs[_hdrTrs.length-1];var _hCells=_lastHdr.querySelectorAll("th,td");for(var _hi=1;_hi<_hCells.length&&_kvHdrs.length<kvRows[0].value.length;_hi++){_kvHdrs.push(cleanHeader(_hCells[_hi]).slice(0,40))}if(_kvHdrs.length>0)kvObj.valueHeaders=_kvHdrs;}
    if(_ti)Object.assign(kvObj,_ti);
    return JSON.stringify(kvObj);
  }
  // Multi-row header: expand colspan/rowspan into 2D grid, build composite headers
  var headers=[];
  if(_hdrTrs.length>0){
    var maxC=0;for(var r=0;r<_hdrTrs.length;r++){var _cs=_hdrTrs[r].querySelectorAll("th");var cnt=0;for(var c=0;c<_cs.length;c++)cnt+=parseInt(_cs[c].getAttribute("colspan")||"1",10);if(cnt>maxC)maxC=cnt;}
    var grid=[];for(var r=0;r<_hdrTrs.length;r++)grid.push(new Array(maxC).fill(null));
    for(var r=0;r<_hdrTrs.length;r++){var _cs=_hdrTrs[r].querySelectorAll("th");var col=0;for(var c=0;c<_cs.length;c++){while(col<maxC&&grid[r][col]!==null)col++;if(col>=maxC)break;var cspan=parseInt(_cs[c].getAttribute("colspan")||"1",10);var rspan=parseInt(_cs[c].getAttribute("rowspan")||"1",10);var txt=cleanHeader(_cs[c]);for(var dr=0;dr<rspan&&r+dr<_hdrTrs.length;dr++)for(var dc=0;dc<cspan&&col+dc<maxC;dc++)grid[r+dr][col+dc]=txt;col+=cspan;}}
    for(var col=0;col<maxC;col++){var parts=[];var seen={};for(var r=0;r<grid.length;r++){var t=grid[r][col];if(t&&!seen[t]){parts.push(t);seen[t]=true;}}headers.push(parts.join(" - ")||("col"+col));}
  }
  var _totalCols=headers.length;
  if(headers.length>_maxCols)headers=headers.slice(0,_maxCols);
  var rows=[];var _skip=${skip};
  var totalDataRows=allTrs.length-_ds;
  for(var i=_ds;i<allTrs.length&&rows.length<${limit};i++){
    if(_skip>0){_skip--;continue;}
    var cells=allTrs[i].querySelectorAll("td,th");
    if(!_totalCols&&cells.length>0)_totalCols=cells.length;
    var row={};
    var _colLim=Math.min(cells.length,_maxCols);
    for(var j=0;j<_colLim;j++){
      var hk=headers[j]||("col"+j);
      row[hk]=cleanText(cells[j]);
    }
    rows.push(row);
  }
  var rObj={headers:headers,rowCount:rows.length,rows:rows};
  if(caption)rObj.caption=caption;
  if(_hdrTrs.length>1)rObj.headerRows=_hdrTrs.length;
  if(totalDataRows>rows.length+${skip})rObj.totalRows=totalDataRows;
  if(${skip}>0)rObj.offset=${skip};
  if(_totalCols>_maxCols)rObj.totalColumns=_totalCols;
  if(_ti)Object.assign(rObj,_ti);
  return JSON.stringify(rObj);
}catch(e){return JSON.stringify({error:e.message+" (on "+location.href+")"});}})()`;
      const result = await runSafariJS(jsCode);
      if (result.exitCode !== 0) return { content: [{ type: "text", text: `JS error: ${result.stderr}` }], isError: true };
      const output = result.stdout.trim();
      try {
        const data = JSON.parse(output);
        if (data.error) return { content: [{ type: "text", text: data.error }], isError: true };
        return { content: [{ type: "text", text: output }] };
      } catch {
        return { content: [{ type: "text", text: output }] };
      }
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

  server.registerTool(
    "get_page_text",
    {
      title: "Get Page Text",
      description:
        "Extract visible text content from the current Safari page, or from a specific CSS selector. Returns clean text stripped of scripts/styles. Useful for reading article content, scraping data, or verifying page state without needing complex safari_js code. Use timeout param with selector to wait for dynamically-loaded content (combines wait_for_element + get_page_text in one call). Use section:true to extract an entire section from a heading to the next heading of the same level — great for Wikipedia, MDN, and other documentation pages. Use viewport:true to get only the text visible on screen right now (great for page-by-page reading after scroll_page).",
      inputSchema: z.object({
        selector: z
          .string()
          .optional()
          .describe("CSS selector to extract text from (e.g. 'h1', '.article-body', '#main'). If omitted, extracts from entire page body."),
        all: z
          .boolean()
          .optional()
          .describe("If true and selector is provided, return text from ALL matching elements as a JSON array. Default false."),
        text: z
          .string()
          .optional()
          .describe("Filter elements by text content (substring match). Works in all modes: section:true targets a specific heading, all:true filters results, single mode finds first matching element."),
        section: z
          .boolean()
          .optional()
          .describe("If true, extract all content from the matched heading element to the next heading of the same level. Works with h1-h6 elements. E.g. selector='h2', text='History', section:true returns the entire History section."),
        maxLength: z
          .number()
          .optional()
          .describe("Max characters to return. Default 5000."),
        viewport: z
          .boolean()
          .optional()
          .describe("If true, return only text visible in the current viewport (what's on screen right now). Great for reading content page-by-page after scrolling. Cannot be combined with selector."),
        timeout: z
          .number()
          .optional()
          .describe("Auto-wait: max milliseconds to wait for the selector element to appear before extracting text. Polls every 200ms. Useful for AJAX-loaded content — combines wait_for_element + get_page_text in one call."),
      }),
    },
    async ({ selector, all, text: textFilter, section, maxLength = 5000, viewport, timeout }) => {
      // Viewport mode: extract text from elements visible in the current viewport
      if (viewport) {
        const jsCode = `(function(){var vh=window.innerHeight;var _ct=document.querySelector("main")||document.querySelector("article")||document.querySelector("[role='main']")||document.body;var _ss=[];_ct.querySelectorAll("script,style,noscript").forEach(function(s){_ss.push({e:s,p:s.parentNode,n:s.nextSibling});s.remove()});var _fc=new Map();function _isFixed(el){if(_fc.has(el))return _fc.get(el);var p=el;while(p&&p!==_ct){var ps=getComputedStyle(p).position;if(ps==="fixed"||ps==="sticky"){_fc.set(el,true);return true}if(_fc.has(p)){var r2=_fc.get(p);_fc.set(el,r2);return r2}p=p.parentElement}_fc.set(el,false);return false}var _ch=null;var _allH=_ct.querySelectorAll("h1,h2,h3");for(var _hi=0;_hi<_allH.length;_hi++){if(_isFixed(_allH[_hi]))continue;var _ht=(_allH[_hi].innerText||"").replace(/\\s+/g," ").trim();if(!_ht)continue;var _hr=_allH[_hi].getBoundingClientRect();if(_hr.bottom<=0){_ch=_ht.slice(0,80)}else if(_hr.top<vh&&_hr.height>0){_ch=_ht.slice(0,80);break}else{break}}var _els=_ct.querySelectorAll("h1,h2,h3,h4,h5,h6,p,li,td,th,pre,blockquote,figcaption,dt,dd,span.mw-headline,div.mw-heading");var _tx=[];var _len=0;for(var i=0;i<_els.length&&_len<${maxLength};i++){if(_isFixed(_els[i]))continue;var r=_els[i].getBoundingClientRect();if(r.bottom>0&&r.top<vh&&r.height>0){var t=(_els[i].innerText||"").replace(/[ \\t]+/g," ").replace(/\\n{3,}/g,"\\n\\n").trim();if(t.length>5&&!_tx.includes(t)){_tx.push(t);_len+=t.length}}}_ss.forEach(function(s){if(s.n)s.p.insertBefore(s.e,s.n);else s.p.appendChild(s.e)});var o={viewport:true,scrollY:Math.round(window.scrollY),elements:_tx.length};if(_ch)o.currentHeading=_ch;var _nh=null;for(var _ni=0;_ni<_allH.length;_ni++){if(_isFixed(_allH[_ni]))continue;var _nht=(_allH[_ni].innerText||"").replace(/\\s+/g," ").trim();if(!_nht)continue;var _nr=_allH[_ni].getBoundingClientRect();if(_nr.top>=vh){_nh=_nht.slice(0,80);break}}if(_nh)o.nextHeading=_nh;var sh=document.documentElement.scrollHeight;var mx=sh-vh;o.position=mx<=0?"fits":window.scrollY<=0?"top":(window.scrollY+vh>=sh-1?"bottom":Math.round(window.scrollY/mx*100)+"%");var text=_tx.join("\\n").slice(0,${maxLength});return JSON.stringify({meta:o,text:text})})()`;
        const result = await runSafariJS(jsCode, 10000);
        if (result.exitCode !== 0) return { content: [{ type: "text", text: `Failed: ${result.stderr}` }], isError: true };
        let parsed: { meta?: Record<string, unknown>; text?: string };
        try { parsed = JSON.parse(result.stdout.trim()); } catch { return { content: [{ type: "text", text: result.stdout.trim() || "(no text)" }] }; }
        const meta = parsed.meta ? JSON.stringify(parsed.meta) + "\n" : "";
        return { content: [{ type: "text", text: meta + (parsed.text || "(no text)") }] };
      }
      // Auto-wait for selector element if timeout specified
      if (timeout && selector) {
        const checkCode = `(function(){var el=document.querySelector(${JSON.stringify(selector)});return el?"found":"not found"})()`;
        if (!await pollForElement(checkCode, timeout)) {
          const pageUrl = await getCurrentPageUrl();
          return { content: [{ type: "text", text: `Timeout: element "${selector}" not found after ${timeout}ms${pageUrl ? ` (on ${pageUrl})` : ""}` }], isError: true };
        }
      }

      // Section mode: extract all content from a heading to the next heading of same/higher level
      if (section && selector) {
        const textFilterJS = textFilter
          ? `var _els=document.querySelectorAll(${JSON.stringify(selector)});var _tf=${JSON.stringify(textFilter)};var el=null;for(var _i=0;_i<_els.length;_i++){if((_els[_i].innerText||_els[_i].textContent||"").includes(_tf)){el=_els[_i];break;}}
  if(!el)return JSON.stringify({error:"No element found for: "+${JSON.stringify(selector)}+" with text: "+${JSON.stringify(textFilter)}+" (on "+location.href+")"});`
          : `var el=document.querySelector(${JSON.stringify(selector)});
  if(!el)return JSON.stringify({error:"No element found for: "+${JSON.stringify(selector)}+" (on "+location.href+")"});`;
        const jsCode = `(function() {try{
  ${textFilterJS}
  var tag = el.tagName;
  if (!/^H[1-6]$/.test(tag)) {
    var h = el.querySelector("h1,h2,h3,h4,h5,h6");
    if (h) { el = h; tag = h.tagName; }
    else return JSON.stringify({error: "section:true requires a heading element (h1-h6). Found: " + tag.toLowerCase()});
  }
  var level = parseInt(tag[1]);
  var container = el.closest(".mw-heading") || el;
  // Detect generic heading wrappers (GitHub .markdown-heading, or any div/header that only wraps the heading)
  if (container === el && el.parentElement && /^(DIV|HEADER)$/.test(el.parentElement.tagName) && el === el.parentElement.firstElementChild) {
    var _pw = el.parentElement; var _pwt = (_pw.innerText || "").trim(); var _elt = (el.innerText || "").trim();
    if (_pwt === _elt) container = _pw;
  }
  var texts = [(el.innerText || el.textContent || "").replace(/\\s+/g," ").trim()];
  // MDN/doc sites wrap each heading+content in <section> — collect same-section siblings first, then walk parent-level siblings
  var _secParent = null;
  if (container === el && el.parentElement && el.parentElement.tagName === "SECTION" && el === el.parentElement.firstElementChild) {
    _secParent = el.parentElement;
    var _sc = el.nextElementSibling;
    while (_sc) { if (!/^(STYLE|SCRIPT|NOSCRIPT)$/.test(_sc.tagName)) { var t = _gt(_sc); if (t) texts.push(t); } _sc = _sc.nextElementSibling; }
  }
  var sib = _secParent ? _secParent.nextElementSibling : container.nextElementSibling;
  function _gt(e){var _ss=[];e.querySelectorAll("script,style,noscript").forEach(function(s){_ss.push({e:s,p:s.parentNode,n:s.nextSibling});s.remove()});var t=(e.innerText||"").trim();_ss.forEach(function(s){if(s.n)s.p.insertBefore(s.e,s.n);else s.p.appendChild(s.e)});return t;}
  while (sib) {
    if (/^(STYLE|SCRIPT|NOSCRIPT)$/.test(sib.tagName)) { sib = sib.nextElementSibling; continue; }
    var sh = sib.querySelector("h1,h2,h3,h4,h5,h6");
    if (!sh && /^H[1-6]$/.test(sib.tagName)) sh = sib;
    if (sh) {
      var sl = parseInt(sh.tagName[1]);
      if (sl <= level) break;
    }
    var t = _gt(sib);
    if (t) texts.push(t);
    sib = sib.nextElementSibling;
  }
  var text = texts.join("\\n\\n").slice(0, ${maxLength});
  return JSON.stringify({text: text, heading: tag.toLowerCase(), sections: texts.length - 1});
}catch(e){return JSON.stringify({error:e.message+" (on "+location.href+")"});}})()`;
        const result = await runSafariJS(jsCode, 15000);
        if (result.exitCode !== 0) return { content: [{ type: "text", text: `Failed: ${result.stderr}` }], isError: true };
        let parsed: { text?: string; heading?: string; sections?: number; error?: string };
        try { parsed = JSON.parse(result.stdout.trim()); } catch { return { content: [{ type: "text", text: result.stdout.trim() || "(no text)" }] }; }
        if (parsed.error) return { content: [{ type: "text", text: parsed.error }], isError: true };
        const sectionMeta: Record<string, unknown> = {};
        if (parsed.heading) sectionMeta.heading = parsed.heading;
        if (parsed.sections) sectionMeta.parts = parsed.sections;
        if (parsed.text) sectionMeta.length = parsed.text.length;
        return { content: [{ type: "text", text: (Object.keys(sectionMeta).length ? JSON.stringify(sectionMeta) + "\n" : "") + (parsed.text || "(no text)") }] };
      }

      if (all && selector) {
        // Return text from all matching elements
        const textFilterAllJS = textFilter ? `var _tf=${JSON.stringify(textFilter)};arr=arr.filter(function(el){return(el.innerText||el.textContent||"").includes(_tf)});` : "";
        const jsCode = `(function() {try{
  var arr = Array.from(document.querySelectorAll(${JSON.stringify(selector)}));
  if (!arr.length) return JSON.stringify({error: "No elements found for: " + ${JSON.stringify(selector)} + " (on " + location.href + ")"});
  var total = arr.length;
  ${textFilterAllJS}
  var texts = arr.slice(0, 100).map(function(el) {
    return (el.innerText || "").replace(/[ \\t]+/g, " ").replace(/\\n{3,}/g, "\\n\\n").trim().slice(0, ${maxLength});
  }).filter(Boolean);
  var r = {count: texts.length, total: total, texts: texts};
  ${textFilter ? `r.filter = ${JSON.stringify(textFilter)};r.matched = arr.length;` : ""}
  return JSON.stringify(r);
}catch(e){return JSON.stringify({error:e.message+" (on "+location.href+")"});}})()`;
        const result = await runSafariJS(jsCode, 15000);
        if (result.exitCode !== 0) return { content: [{ type: "text", text: `Failed: ${result.stderr}` }], isError: true };
        let parsed: { error?: string; count?: number; total?: number; texts?: string[] };
        try { parsed = JSON.parse(result.stdout.trim()); } catch { return { content: [{ type: "text", text: result.stdout.trim() || "(no text)" }] }; }
        if (parsed.error) return { content: [{ type: "text", text: parsed.error }], isError: true };
        return { content: [{ type: "text", text: JSON.stringify(parsed) }] };
      }

      const target = selector ? `document.querySelector(${JSON.stringify(selector)})` : `document.body`;
      const errMsg = selector
        ? textFilter
          ? `"No element found for selector: " + ${JSON.stringify(selector)} + " with text: " + ${JSON.stringify(textFilter)} + " (on " + location.href + ")"`
          : `"No element found for selector: " + ${JSON.stringify(selector)} + " (on " + location.href + ")"`
        : '"No body element"';
      // When selector targets multiple elements (e.g. 'p'), skip empty ones to find first with content
      // If textFilter is provided, also filter by text content
      const findTarget = selector
        ? textFilter
          ? `var _candidates=document.querySelectorAll(${JSON.stringify(selector)});var _tf=${JSON.stringify(textFilter)};var el=null;for(var _i=0;_i<_candidates.length;_i++){if((_candidates[_i].innerText||_candidates[_i].textContent||"").includes(_tf)){el=_candidates[_i];break;}}if(!el)el=null;`
          : `var _candidates=document.querySelectorAll(${JSON.stringify(selector)});var el=null;for(var _i=0;_i<_candidates.length;_i++){if((_candidates[_i].innerText||"").trim()){el=_candidates[_i];break;}}if(!el)el=_candidates[0]||null;`
        : `var el=document.body;`;
      const jsCode = `(function() {try{
  ${findTarget}
  if (!el) return JSON.stringify({error: ${errMsg}});
  var _ss=[];el.querySelectorAll("script,style,noscript").forEach(function(s){_ss.push({e:s,p:s.parentNode,n:s.nextSibling});s.remove()});var text = (el.innerText || "").replace(/[ \\t]+/g, " ").replace(/\\n{3,}/g, "\\n\\n").trim().slice(0, ${maxLength});_ss.forEach(function(s){if(s.n)s.p.insertBefore(s.e,s.n);else s.p.appendChild(s.e)});
  var o={text:text};if(!text){var tc=(el.textContent||"").trim();if(tc.length>0){var cs=getComputedStyle(el);o.hiddenReason=cs.visibility==="hidden"?"visibility:hidden":cs.display==="none"?"display:none":"CSS-hidden";o.textContentLen=tc.length;}}
  return JSON.stringify(o);
}catch(e){return JSON.stringify({error:e.message+" (on "+location.href+")"});}})()`;
      const result = await runSafariJS(jsCode, 15000);
      if (result.exitCode !== 0) {
        return { content: [{ type: "text", text: `Failed: ${result.stderr}` }], isError: true };
      }
      let parsed: { text?: string; error?: string; hiddenReason?: string; textContentLen?: number };
      try { parsed = JSON.parse(result.stdout.trim()); } catch { return { content: [{ type: "text", text: result.stdout.trim() || "(no text)" }] }; }
      if (parsed.error) return { content: [{ type: "text", text: parsed.error }], isError: true };
      if (!parsed.text && parsed.hiddenReason) {
        return { content: [{ type: "text", text: `(no visible text — element has ${parsed.hiddenReason}, ${parsed.textContentLen} chars hidden)` }] };
      }
      return { content: [{ type: "text", text: parsed.text || "(no text)" }] };
    }
  );

  server.registerTool(
    "fill_form",
    {
      title: "Fill Form Fields in Safari",
      description:
        "Fill multiple form fields in the current Safari page at once. Each field can be identified by CSS selector or label text (case-insensitive substring match against label, placeholder, name, id, or aria-label). Supports text inputs, checkboxes, radio buttons, and select dropdowns. For <select multiple>, use comma-separated values (e.g. 'Red, Blue, Purple'). Triggers input/change events so frameworks (React, Vue, etc.) detect the changes. Much faster than filling fields one-by-one.",
      inputSchema: z.object({
        fields: z
          .array(
            z.object({
              selector: z.string().optional().describe("CSS selector for the field"),
              label: z.string().optional().describe("Find field by label text, placeholder, name, id, or aria-label (alternative to selector). Case-insensitive substring match."),
              value: z.string().describe("Value to set. For checkboxes: 'true'/'false'. For selects: the option value or text."),
              type: z.enum(["text", "checkbox", "radio", "select"]).optional().describe("Field type. If omitted, auto-detects from DOM element (select, checkbox, radio, or text input/textarea)."),
            })
          )
          .describe("Array of fields to fill"),
        timeout: z.number().optional().describe("Auto-wait: max milliseconds to wait for ALL specified fields to exist before filling. Polls every 200ms. Useful for SPAs where form fields appear after AJAX calls."),
        submit: z.boolean().optional().describe("If true, press Enter on the last filled text field after filling. Useful for search boxes and forms that submit on Enter. Dispatches KeyboardEvent so React/Vue/etc. detect it."),
        waitUntil: z.enum(["load", "domcontentloaded"]).optional().describe("Wait for page to reach this state after submitting (requires submit:true). Reports navigatedTo URL and pageTitle. 'load' = full page load, 'domcontentloaded' = DOM ready."),
        wait: z.number().optional().describe("Milliseconds to wait after filling. Useful for letting the page react."),
        screenshot: z.boolean().optional().describe("If true, capture screenshot after filling."),
      }),
    },
    async ({ fields, timeout, submit, waitUntil, wait, screenshot }) => {
      // Validate each field has selector or label
      for (const f of fields) {
        if (!f.selector && !f.label) {
          return { content: [{ type: "text", text: "Each field must have either 'selector' or 'label'" }], isError: true };
        }
      }

      // Label finder function (shared between timeout check and fill operations)
      const needsLabel = fields.some(f => f.label && !f.selector);
      const labelFn = `function _fbl(l,v){var ll=l.toLowerCase();var fb=null;var labels=document.querySelectorAll("label");for(var i=0;i<labels.length;i++){if(labels[i].textContent.trim().toLowerCase().includes(ll)){var el=null;if(labels[i].htmlFor){el=document.getElementById(labels[i].htmlFor);}if(!el){el=labels[i].querySelector("input,select,textarea");}if(el){var t=(el.type||"").toLowerCase();if((t==="radio"||t==="checkbox")&&v!=="true"&&v!=="false"&&v!==el.value){if(!fb)fb=el;continue;}return el;}}}var phs=document.querySelectorAll("input[placeholder],textarea[placeholder]");for(var i=0;i<phs.length;i++){if(phs[i].placeholder.toLowerCase().includes(ll))return phs[i];}var all=document.querySelectorAll("input:not([type=hidden]),select,textarea");for(var i=0;i<all.length;i++){if((all[i].name&&all[i].name.toLowerCase().includes(ll))||(all[i].id&&all[i].id.toLowerCase().includes(ll)))return all[i];var al=all[i].getAttribute("aria-label");if(al&&al.toLowerCase().includes(ll))return all[i];}for(var i=0;i<all.length;i++){var _ns=all[i].nextSibling;if(_ns&&_ns.nodeType===3&&_ns.textContent.trim().toLowerCase().includes(ll))return all[i];var _ps=all[i].previousSibling;if(_ps&&_ps.nodeType===3&&_ps.textContent.trim().toLowerCase().includes(ll))return all[i];}return fb;}`;

      // Auto-wait for all fields to exist if timeout specified
      if (timeout) {
        const checks = fields.map(f => {
          if (f.selector) return `document.querySelector(${JSON.stringify(f.selector)})`;
          return `_fbl(${JSON.stringify(f.label!)},${JSON.stringify(f.value)})`;
        });
        const labelPrefix = needsLabel ? labelFn + ";" : "";
        const checkCode = `(function(){${labelPrefix}${checks.map(c => `if(!${c})return"not found"`).join(";")}; return"found"})()`;
        const found = await pollForElement(checkCode, timeout);
        if (!found) {
          // Identify which fields are missing
          const diagChecks = fields.map(f => {
            const expr = f.selector ? `document.querySelector(${JSON.stringify(f.selector)})` : `_fbl(${JSON.stringify(f.label!)},${JSON.stringify(f.value)})`;
            const label = f.selector || f.label!;
            return `if(!${expr})m.push(${JSON.stringify(label)})`;
          });
          const diagCode = `(function(){${labelPrefix}var m=[];${diagChecks.join(";")}; return m.join(", ")})()`;
          const diagResult = await runSafariJS(diagCode, 3000);
          const missing = diagResult.exitCode === 0 ? diagResult.stdout.trim() : "unknown";
          const pageUrl = await getCurrentPageUrl();
          const errShot = screenshot ? await captureScreenshot() : [];
          return { content: [{ type: "text", text: `Timeout (${timeout}ms): fields not found: ${missing}${pageUrl ? ` (on ${pageUrl})` : ""}` }, ...errShot], isError: true };
        }
      }

      const ops = fields.map(f => {
        // Determine element-finding expression and error message
        const valJson = JSON.stringify(f.value);
        const findExpr = f.selector
          ? `document.querySelector(${JSON.stringify(f.selector)})`
          : `_fbl(${JSON.stringify(f.label!)},${valJson})`;
        const errMsg = f.selector
          ? `"Element not found: "+${JSON.stringify(f.selector)}`
          : `(function(){var msg="No field found for label: "+${JSON.stringify(f.label!)};var avail=[];document.querySelectorAll("label").forEach(function(l){var t=l.textContent.trim().replace(/\\s+/g," ").slice(0,30);if(t&&avail.indexOf(t)<0)avail.push(t)});document.querySelectorAll("input[placeholder],textarea[placeholder]").forEach(function(f){var t=f.placeholder.slice(0,30);if(t&&avail.indexOf(t)<0)avail.push(t)});if(avail.length)msg+=". Available: "+avail.slice(0,10).join(", ");return msg})()`;
        if (f.type === "checkbox" || f.type === "radio") {
          // value "true" = check, "false" = uncheck, or match el.value (e.g. "large" for radio value="large")
          return `(function(){var el=${findExpr};if(!el)throw new Error(${errMsg});var v=${valJson};el.checked=(v==="true"||v===el.value);el.dispatchEvent(new Event('change',{bubbles:true}));_rp(el);})()`;
        } else if (f.type === "select") {
          return `(function(){var el=${findExpr};if(!el)throw new Error(${errMsg});_fsel(el,${valJson});_rp(el);})()`;
        } else if (f.type && f.type !== "text") {
          return `(function(){var el=${findExpr};if(!el)throw new Error(${errMsg});_ftxt(el,${valJson});_rp(el);})()`;
        } else {
          // Auto-detect type from DOM when type is omitted or "text"
          return `(function(){var el=${findExpr};if(!el)throw new Error(${errMsg});var v=${valJson};var tag=el.tagName.toLowerCase();var itype=(el.type||"").toLowerCase();if(tag==="select"){_fsel(el,v);}else if(itype==="checkbox"||itype==="radio"){if(v!=="true"&&v!=="false"&&v!==el.value){if(itype==="radio"&&el.name){var grp=document.querySelectorAll("input[type=radio][name="+JSON.stringify(el.name)+"]");for(var ri=0;ri<grp.length;ri++){if(grp[ri].value===v||grp[ri].value.toLowerCase()===v.toLowerCase()){el=grp[ri];break;}}if(el.value!==v&&el.value.toLowerCase()!==v.toLowerCase()){var avail=Array.from(grp).map(function(r){return r.value}).join(", ");throw new Error("Radio group "+JSON.stringify(el.name)+" has no value "+JSON.stringify(v)+". Available: "+avail);}}else{throw new Error("Found "+itype+" (value="+JSON.stringify(el.value)+") but value "+JSON.stringify(v.substring(0,30))+" does not match. Use type:\\'radio\\' or a specific selector.");}}el.checked=(v==="true"||v===el.value||el.value.toLowerCase()===v.toLowerCase());el.dispatchEvent(new Event("change",{bubbles:true}));}else{_ftxt(el,v);}_rp(el);})()`;

        }
      });

      // If submit requested, add Enter keydown on last text field + requestSubmit
      if (submit) {
        const lastTextField = [...fields].reverse().find(f => !f.type || f.type === "text");
        if (lastTextField) {
          const findExpr = lastTextField.selector
            ? `document.querySelector(${JSON.stringify(lastTextField.selector)})`
            : `_fbl(${JSON.stringify(lastTextField.label!)},${JSON.stringify(lastTextField.value)})`;
          ops.push(`(function(){var el=${findExpr};if(el){var kp={key:"Enter",code:"Enter",keyCode:13,which:13,bubbles:true,cancelable:true};el.dispatchEvent(new KeyboardEvent("keydown",kp));el.dispatchEvent(new KeyboardEvent("keypress",kp));el.dispatchEvent(new KeyboardEvent("keyup",kp));var fm=el.closest("form");if(fm&&fm.requestSubmit)fm.requestSubmit()}})()`);
        } else {
          // No text field — still submit the form via the last field's closest form
          const lastField = fields[fields.length - 1];
          const findExpr = lastField.selector
            ? `document.querySelector(${JSON.stringify(lastField.selector)})`
            : `_fbl(${JSON.stringify(lastField.label!)},${JSON.stringify(lastField.value)})`;
          ops.push(`(function(){var el=${findExpr};if(el){var fm=el.closest("form");if(fm&&fm.requestSubmit)fm.requestSubmit()}})()`);
        }
      }

      // Wrap all ops in try/catch — 'do JavaScript' silently swallows JS exceptions (exit 0)
      const needsSelect = fields.some(f => f.type === "select" || !f.type || f.type === "text");
      const selectFn = `function _fsel(el,v){var opts=el.options;function _fm(val){for(var i=0;i<opts.length;i++){if(opts[i].value===val||opts[i].text===val)return i;}var vl=val.toLowerCase();for(var i=0;i<opts.length;i++){if(opts[i].text.trim().toLowerCase()===vl||opts[i].value.toLowerCase()===vl)return i;}return -1;}if(el.multiple){var vals=v.split(",").map(function(s){return s.trim()}).filter(Boolean);for(var i=0;i<opts.length;i++)opts[i].selected=false;var nf=[];vals.forEach(function(val){var idx=_fm(val);if(idx>=0)opts[idx].selected=true;else nf.push(val)});if(nf.length){var avail=Array.from(opts).filter(function(o){return o.value}).map(function(o){return o.text.trim()||o.value}).slice(0,8).join(", ");throw new Error("No option matching "+JSON.stringify(nf.join(", "))+". Available: "+avail);}}else{var idx=_fm(v);if(idx<0){var avail=Array.from(opts).filter(function(o){return o.value}).map(function(o){return o.text.trim()||o.value}).slice(0,8).join(", ");throw new Error("No option matching "+JSON.stringify(v)+". Available: "+avail+(opts.length>8?" ("+opts.length+" total)":""));}el.value=opts[idx].value;}el.dispatchEvent(new Event("change",{bubbles:true}));}`;
      const textFn = `function _ftxt(el,v){el.focus();var proto=el instanceof HTMLTextAreaElement?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;var setter=Object.getOwnPropertyDescriptor(proto,"value");if(setter&&setter.set){setter.set.call(el,v);}else{el.value=v;}el.dispatchEvent(new InputEvent("input",{bubbles:true,inputType:"insertText",data:v}));el.dispatchEvent(new Event("change",{bubbles:true}));}`;
      const prefix = (needsLabel ? labelFn + ";" : "") + (needsSelect ? selectFn + ";" : "") + textFn + `;var _r=[];function _rp(el){var info=el.tagName.toLowerCase()+(el.id?"#"+el.id:el.name?"["+el.name+"]":"");var t=(el.type||"").toLowerCase();if(t==="checkbox"||t==="radio")info+="="+(el.checked?"checked":"unchecked");else if(el.tagName==="SELECT"){if(el.multiple){var _sv=Array.from(el.selectedOptions).map(function(o){return o.text.trim()});info+="="+JSON.stringify(_sv.join(", "))}else{var so=el.options[el.selectedIndex];info+="="+JSON.stringify(so?so.text.trim():"")}}else{var cv=el.value||"";info+="="+JSON.stringify(cv.length>30?cv.slice(0,30)+"...":cv)}if(el.disabled)info+=" (DISABLED)";_r.push(info)};`;
      const innerCode = prefix + ops.join(";");
      // Include location.href for waitUntil previousUrl detection (before submit navigates away)
      const jsCode = submit && waitUntil
        ? `(function(){try{var _u=location.href;${innerCode};return JSON.stringify({r:_r,u:_u})}catch(e){return "error:"+e.message}})()`
        : `(function(){try{${innerCode};return JSON.stringify(_r)}catch(e){return "error:"+e.message}})()`;
      const result = await runSafariJS(jsCode, 15000);
      if (result.exitCode !== 0) {
        const pageUrl = await getCurrentPageUrl();
        const errShot = screenshot ? await captureScreenshot() : [];
        return { content: [{ type: "text", text: `Fill failed: ${result.stderr}${pageUrl ? ` (on ${pageUrl})` : ""}` }, ...errShot], isError: true };
      }
      const jsResult = result.stdout.trim();
      if (jsResult.startsWith("error:")) {
        const pageUrl = await getCurrentPageUrl();
        const errShot = screenshot ? await captureScreenshot() : [];
        return { content: [{ type: "text", text: `Fill error: ${jsResult.slice(6)}${pageUrl ? ` (on ${pageUrl})` : ""}` }, ...errShot], isError: true };
      }
      // Parse matched element info from JS result
      let matched: string[] = [];
      let prevUrl: string | undefined;
      try {
        const parsed = JSON.parse(jsResult);
        if (submit && waitUntil && parsed.r) {
          matched = parsed.r;
          prevUrl = parsed.u;
        } else {
          matched = parsed;
        }
      } catch {}

      // If waitUntil specified with submit, wait for navigation
      let navInfo = "";
      if (submit && waitUntil) {
        const readyInfo = await waitForPageReady(waitUntil, 150, prevUrl);
        const nav = await getPageNav();
        if (nav) navInfo = `, navigatedTo: ${nav.url}, pageTitle: ${JSON.stringify(nav.title)}${nav.h1 ? `, pageH1: ${JSON.stringify(nav.h1)}` : ""}`;
        if (readyInfo) navInfo += ` ${readyInfo}`;
      }

      const extra = await afterAction(wait, screenshot);
      const submitNote = submit ? " (submitted)" : "";
      const fieldDescs = fields.map((f, i) => {
        const key = f.selector || `[label: ${f.label}]`;
        const el = matched[i];
        return el ? `${key} → ${el}` : key;
      });
      return {
        content: [
          { type: "text", text: `Filled ${fields.length} field(s): ${fieldDescs.join(", ")}${submitNote}${navInfo}` },
          ...extra,
        ],
      };
    }
  );

  server.registerTool(
    "get_element_attr",
    {
      title: "Get Element Attribute",
      description:
        "Get an attribute or property of a DOM element in Safari. Use to check form field values, checkbox state, element existence, disabled state, href, src, data-* attributes, etc. Returns null if element or attribute not found.",
      inputSchema: z.object({
        selector: z.string().describe("CSS selector for the element"),
        attribute: z
          .string()
          .describe("Attribute or property name (e.g. 'value', 'checked', 'disabled', 'href', 'src', 'textContent', 'innerHTML', 'type', 'placeholder'). Prefix with 'style.' for computed CSS properties (e.g. 'style.display', 'style.color'). Prefix with 'dataset.' for data-* attributes (e.g. 'dataset.userId' reads data-user-id). Also works with raw HTML attributes like 'data-id', 'aria-expanded'."),
        text: z.string().optional().describe("Filter elements by text content (substring match). Get attribute from element matching both selector and text."),
        href: z.string().optional().describe("Filter elements by href attribute (substring match). Get attribute from a specific link, e.g. selector='a', href='/settings'."),
        index: z.number().optional().describe("Get attribute from the Nth matching element (0-based). Default: first match."),
        all: z.boolean().optional().describe("If true, return the attribute from ALL matching elements as a JSON array. Default false (first match only)."),
      }),
    },
    async ({ selector, attribute, text: textFilter, href: hrefFilter, index, all }) => {
      const selectorJson = JSON.stringify(selector);
      const textFilterJS = textFilter ? `${buildTextMatchJS(textFilter)}els=Array.from(els).filter(_tm);` : "";
      const hrefFilterJS = hrefFilter ? `els=Array.from(els).filter(function(el){return el.href&&el.href.includes(${JSON.stringify(hrefFilter)})});` : "";
      const { code: errDiag, ref: errDiagRef } = buildErrDiagJS(selectorJson, textFilter, hrefFilter);
      if (all) {
        const jsCode = `(function() {try{
  var els = document.querySelectorAll(${selectorJson});
  if (!els.length) return JSON.stringify({found: false, count: 0, selector: ${selectorJson}, url: location.href});
  var _ub=els;${textFilterJS}${hrefFilterJS}
  if (!els.length) {${errDiag}return JSON.stringify({found: false, count: 0, selector: ${selectorJson}, note: "no match after filter"${errDiagRef}, url: location.href});}
  var attr = ${JSON.stringify(attribute)};
  var items = Array.from(els).slice(0, 100).map(function(el) {
    var val;
    if (attr.startsWith("style.")) { val = getComputedStyle(el)[attr.slice(6)]; }
    else if (attr.startsWith("dataset.")) { val = el.dataset[attr.slice(8)]; }
    else if (attr in el) { val = el[attr]; }
    else { val = el.getAttribute(attr); }
    return val === undefined ? null : val;
  });
  return JSON.stringify({found: true, count: items.length, total: els.length, values: items});
  }catch(e){return JSON.stringify({error:e.message+" (on "+location.href+")"});}
})()`;
        const result = await runSafariJS(jsCode);
        if (result.exitCode !== 0) return { content: [{ type: "text", text: `JS error: ${result.stderr}` }], isError: true };
        const output = result.stdout.trim();
        try { const d = JSON.parse(output); if (d.error) return { content: [{ type: "text", text: d.error }], isError: true }; } catch {}
        return { content: [{ type: "text", text: output }] };
      }

      const idx = index ?? 0;
      const jsCode = `(function() {try{
  var els = document.querySelectorAll(${selectorJson});
  if (!els.length) return JSON.stringify({found: false, selector: ${selectorJson}, url: location.href});
  var _ub=els;${textFilterJS}${hrefFilterJS}
  if (!els.length) {${errDiag}return JSON.stringify({found: false, selector: ${selectorJson}, note: "no match after filter"${errDiagRef}, url: location.href});}
  var el = els[${idx}];
  if (!el) return JSON.stringify({found: false, selector: ${selectorJson}, note: "index ${idx} out of range ("+els.length+" matches)", url: location.href});
  var attr = ${JSON.stringify(attribute)};
  var val;
  if (attr.startsWith("style.")) { val = getComputedStyle(el)[attr.slice(6)]; }
  else if (attr.startsWith("dataset.")) { val = el.dataset[attr.slice(8)]; }
  else if (attr in el) { val = el[attr]; }
  else { val = el.getAttribute(attr); }
  var o = {found: true, value: val === undefined ? null : val};
  if (els.length > 1) o.total = els.length;
  return JSON.stringify(o);
  }catch(e){return JSON.stringify({error:e.message+" (on "+location.href+")"});}
})()`;
      const result = await runSafariJS(jsCode);
      if (result.exitCode !== 0) {
        return { content: [{ type: "text", text: `JS error: ${result.stderr}` }], isError: true };
      }
      const output = result.stdout.trim();
      try { const d = JSON.parse(output); if (d.error) return { content: [{ type: "text", text: d.error }], isError: true }; } catch {}
      return { content: [{ type: "text", text: output }] };
    }
  );

  server.registerTool(
    "is_element_visible",
    {
      title: "Check Element Visibility",
      description:
        "Check whether a DOM element exists AND is visible in the current Safari viewport. Returns {exists, visible, inViewport} — useful for conditional logic without waiting.",
      inputSchema: z.object({
        selector: z.string().describe("CSS selector for the element to check"),
        text: z.string().optional().describe("Filter by text content (substring match). Check visibility of a specific element among multiple matches."),
        href: z.string().optional().describe("Filter by href attribute (substring match). Check visibility of a specific link, e.g. selector='a', href='/dashboard'."),
        index: z.number().optional().describe("Check the Nth matching element (0-based). Default: first match."),
      }),
    },
    async ({ selector, text: textFilter, href: hrefFilter, index }) => {
      const { stmt: findEl } = buildFindElJS(selector, textFilter, hrefFilter, index);
      const jsCode = `(function(){try{
  ${findEl}
  if(!el)return JSON.stringify({exists:false,visible:false,inViewport:false});
  var style=window.getComputedStyle(el);
  var visible=style.display!=="none"&&style.visibility!=="hidden"&&style.opacity!=="0"&&(el.offsetParent!==null||style.position==="fixed"||style.position==="sticky");
  var r=el.getBoundingClientRect();
  var inViewport=r.bottom>0&&r.top<window.innerHeight&&r.right>0&&r.left<window.innerWidth;
  var o={exists:true,visible:visible,inViewport:inViewport,tag:el.tagName.toLowerCase(),text:(el.innerText||el.textContent||"").replace(/\\s+/g," ").trim().slice(0,80),rect:{top:Math.round(r.top),left:Math.round(r.left),width:Math.round(r.width),height:Math.round(r.height)}};if(!visible){if(style.display==="none")o.reason="display:none";else if(style.visibility==="hidden")o.reason="visibility:hidden";else if(style.opacity==="0")o.reason="opacity:0";else o.reason="detached (no offsetParent)";}if(r.width===0&&r.height===0)o.zeroSize=true;if(_els.length>1)o.total=_els.length;return JSON.stringify(o);
}catch(e){return JSON.stringify({error:e.message+" (on "+location.href+")"});}})()`;
      const result = await runSafariJS(jsCode, 5000);
      if (result.exitCode !== 0) return { content: [{ type: "text", text: `JS error: ${result.stderr}` }], isError: true };
      const output = result.stdout.trim();
      try { const d = JSON.parse(output); if (d.error) return { content: [{ type: "text", text: d.error }], isError: true }; } catch {}
      return { content: [{ type: "text", text: output }] };
    }
  );

  server.registerTool(
    "screenshot_element",
    {
      title: "Screenshot DOM Element",
      description:
        "Take a cropped screenshot of a specific DOM element in Safari by CSS selector. Returns just the element's region, not the full screen. Great for visual verification of specific UI components.",
      inputSchema: z.object({
        selector: z.string().describe("CSS selector for the element to screenshot"),
        text: z.string().optional().describe("Filter by text content (substring match). Disambiguate elements, e.g. selector='h2', text='Features'."),
        href: z.string().optional().describe("Filter by href attribute (substring match). Screenshot a specific link, e.g. selector='a', href='/logo'."),
        index: z.number().optional().describe("Screenshot the Nth matching element (0-based) instead of the first."),
        timeout: z.number().optional().describe("Auto-wait: max milliseconds to wait for element to appear before screenshotting. Polls every 200ms. Useful for AJAX-loaded content."),
        padding: z.number().optional().describe("Extra pixels to include around the element. Default 0."),
        format: z.enum(["png", "jpg"]).optional().default("jpg").describe("Image format. Default jpg."),
        wait: z.number().optional().describe("Milliseconds to wait before taking the screenshot. Useful for letting animations settle."),
      }),
    },
    async ({ selector, text: textFilter, href: hrefFilter, index, timeout, padding = 0, format = "jpg", wait: waitMs }) => {
      // Auto-wait for element if timeout specified
      if (timeout) {
        const { expr: findElExpr } = buildFindElJS(selector, textFilter, hrefFilter, index);
        const checkCode = buildElementCheckJS(findElExpr);
        if (!await pollForElement(checkCode, timeout)) {
          const selectorJson = JSON.stringify(selector);
          const filterDesc = `${textFilter ? ` with text "${textFilter}"` : ""}${hrefFilter ? ` with href "${hrefFilter}"` : ""}`;
          const diag = await runTimeoutDiag(selectorJson, textFilter, hrefFilter);
          const pageUrl = await getCurrentPageUrl();
          return { content: [{ type: "text", text: `Timeout: element "${selector}"${filterDesc} not found after ${timeout}ms${diag}${pageUrl ? ` (on ${pageUrl})` : ""}` }], isError: true };
        }
      }
      if (waitMs) await new Promise(r => setTimeout(r, waitMs));
      // findElementScreenCoords scrolls into view by default (scroll=true)
      const result = await findElementScreenCoords(selector, textFilter, true, hrefFilter, index);
      if ("error" in result) {
        return { content: [{ type: "text", text: result.error }], isError: true };
      }
      if (result.hidden) {
        return { content: [{ type: "text", text: `Element "${selector}" is hidden (zero size) — cannot screenshot` }], isError: true };
      }
      const x = result.left - padding;
      const y = result.top - padding;
      const w = result.width + padding * 2;
      const h = result.height + padding * 2;
      const ext = format === "png" ? "png" : "jpg";
      const tmpFile = join(tmpdir(), `macwright-elem-${Date.now()}.${ext}`);
      try {
        // Wake display if sleeping to avoid black screenshot
        await execCommand("caffeinate", ["-u", "-t", "1"], { timeout: 3000 });
        const captureResult = await execCommand(
          "/usr/sbin/screencapture",
          ["-x", "-t", ext, "-R", `${x},${y},${w},${h}`, tmpFile],
          { timeout: 10000 }
        );
        if (captureResult.exitCode !== 0) {
          return { content: [{ type: "text", text: `Screenshot failed: ${captureResult.stderr}` }], isError: true };
        }
        const imageBuffer = await readFile(tmpFile);
        const base64String = imageBuffer.toString("base64");
        const mimeType = format === "png" ? "image/png" : "image/jpeg";
        const sizeKB = Math.round(imageBuffer.length / 1024);
        return {
          content: [
            { type: "image", data: base64String, mimeType },
            { type: "text", text: `Element "${selector}" screenshot (${sizeKB}KB ${ext}) at screen (${x},${y}) ${w}x${h}${result.text ? ` — "${result.text.slice(0, 60)}"` : ""}${result.total ? ` (${result.total} matches — showing first)` : ""}` },
          ],
        };
      } finally {
        await unlink(tmpFile).catch(() => {});
      }
    }
  );
}
