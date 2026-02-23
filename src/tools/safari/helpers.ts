import { execCommand, textResult, errorResult, buildCliclickArgs as buildCliclickArgsBase } from "../../utils/exec.js";

// Shared helper: detect "Safari not running" errors from AppleScript stderr
export const SAFARI_NOT_RUNNING_MSG = "Safari is not running or has no open windows. Use safari_url(url: '...') to open Safari and navigate.";
export const SAFARI_JS_BLOCKED_MSG = "Safari JavaScript blocked. Enable: Safari > Develop > Developer Settings > Allow JavaScript from Apple Events.";
export function isSafariNotRunning(stderr: string): boolean {
  return stderr.includes("Can't get window 1") || stderr.includes("Invalid index");
}

// Shared helper: escape JS code and execute it in Safari's current tab via AppleScript
export async function runSafariJS(code: string, timeout = 10000): Promise<{ stdout: string; stderr: string; exitCode: number; timedOut: boolean }> {
  const escaped = code.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
  const script = `tell application "Safari" to do JavaScript "${escaped}" in current tab of window 1`;
  const result = await execCommand("/usr/bin/osascript", ["-e", script], { timeout });
  // Replace cryptic AppleScript errors with helpful messages
  if (result.exitCode !== 0) {
    if (isSafariNotRunning(result.stderr)) {
      return { ...result, stderr: SAFARI_NOT_RUNNING_MSG };
    }
    if (result.stderr.includes("Allow JavaScript from Apple Events")) {
      return { ...result, stderr: SAFARI_JS_BLOCKED_MSG };
    }
  }
  return result;
}

// Shared helper: wait for page readyState after navigation
// Returns a string to append to the response text (timing info or timeout warning)
export async function waitForPageReady(waitUntil: "load" | "domcontentloaded", initialDelay = 0, previousUrl?: string): Promise<string> {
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
export async function pollForElement(jsCheckCode: string, timeout: number): Promise<boolean> {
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

// Shared helper: run Safari JS, check exit code, parse JSON error protocol, return textResult.
// Used by tools that run JS and return the raw JSON output (get_form_fields, get_links, etc.)
export async function runSafariAndReturn(jsCode: string, timeout?: number) {
  const result = await runSafariJS(jsCode, timeout);
  if (result.exitCode !== 0) return errorResult(`JS error: ${result.stderr}`);
  const output = result.stdout.trim();
  try { const d = JSON.parse(output); if (d.error) return errorResult(d.error); } catch {}
  return textResult(output);
}

// Shared helper: get current page URL for error messages (best-effort, returns "" on failure)
export async function getCurrentPageUrl(): Promise<string> {
  try { const u = await runSafariJS("location.href", 2000); return u.stdout.trim(); } catch { return ""; }
}

// Shared helper: get current page URL and title after navigation (best-effort)
export async function getPageNav(): Promise<{ url: string; title: string; h1?: string } | null> {
  try {
    const r = await runSafariJS("(function(){var o={u:location.href,t:document.title};var h=document.querySelector('h1');if(h){var ht=(h.innerText||h.textContent||'').replace(/\\s+/g,' ').trim();if(ht&&ht!==document.title)o.h=ht.slice(0,80)}return JSON.stringify(o)})()", 2000);
    if (r.exitCode === 0) { const d = JSON.parse(r.stdout.trim()); return { url: d.u, title: d.t, ...(d.h ? { h1: d.h } : {}) }; }
  } catch {}
  return null;
}

// Shared helper: build MouseEvent modifier string for jsClick (e.g. ",altKey:true,metaKey:true")
export function buildMouseEventModStr(modifiers?: string[]): string {
  if (!modifiers?.length) return "";
  const props: string[] = [];
  if (modifiers.includes("Alt")) props.push("altKey:true");
  if (modifiers.includes("Control")) props.push("ctrlKey:true");
  if (modifiers.includes("ControlOrMeta") || modifiers.includes("Meta")) props.push("metaKey:true");
  if (modifiers.includes("Shift")) props.push("shiftKey:true");
  return props.length ? "," + props.join(",") : "";
}

// Shared helper: build cliclick args with DOM-style modifier names (Alt, Meta, etc.)
const DOM_MOD_MAP: Record<string, string> = { Alt: "alt", Control: "ctrl", ControlOrMeta: "cmd", Meta: "cmd", Shift: "shift" };
export function buildCliclickArgs(clickCmd: string, modifiers?: string[]): string[] {
  return buildCliclickArgsBase(clickCmd, modifiers?.map(m => DOM_MOD_MAP[m] ?? m.toLowerCase()));
}

// Shared JS: contextual text matching function.
// For elements with text: matches if element text includes the filter.
// For elements WITHOUT text (checkboxes, inputs): falls back to closest semantic container (li, label, tr, td, fieldset).
export function buildTextMatchJS(textFilter: string): string {
  return `var _tf=${JSON.stringify(textFilter)};function _tm(e){var s=e.innerText||e.textContent||"";if(s.includes(_tf))return true;if(s.trim())return false;var p=e.closest("li,label,tr,td,fieldset");return !!p&&(p.innerText||"").includes(_tf)}`;
}

// Shared helper: build human-readable filter description for error/success messages
export function buildFilterDesc(textFilter?: string, hrefFilter?: string): string {
  return `${textFilter ? ` with text "${textFilter}"` : ""}${hrefFilter ? ` with href "${hrefFilter}"` : ""}`;
}

// Shared helper: generate JS code to find an element by selector, optionally filtered by text content and/or href.
// Two forms: statement (`var el=querySelector(...);`) and expression (`querySelector(...)` or IIFE).
// Use stmt form when building standalone JS blocks; use expr form when assigning `var el=${expr}`.
export function buildFindElJS(selector: string, textFilter?: string, hrefFilter?: string, index?: number): { stmt: string; expr: string } {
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
export function buildElementCheckJS(findElExpr: string, visible?: boolean): string {
  if (visible) {
    return `(function(){var el=${findElExpr};if(!el)return"not found";var s=getComputedStyle(el);if(s.display==="none"||s.visibility==="hidden"||s.opacity==="0")return"hidden";if(!el.offsetParent&&s.position!=="fixed"&&s.position!=="sticky")return"hidden";return"found"})()`;
  }
  return `(function(){var el=${findElExpr};return el?"found":"not found"})()`;
}

// Shared helper: auto-wait for element to appear, returning error message or null on success.
// Combines buildElementCheckJS + pollForElement + buildTimeoutError into a single call.
export async function awaitElement(
  findElExpr: string,
  timeout: number,
  selector: string,
  opts?: { text?: string; href?: string; visible?: boolean },
): Promise<string | null> {
  const checkJS = buildElementCheckJS(findElExpr, opts?.visible);
  if (await pollForElement(checkJS, timeout)) return null;
  return buildTimeoutError(selector, timeout, opts);
}

// Shared helper: build JS diagnostic for when a text/href filter matches no elements.
// Shows what elements the base selector matched to help debug filter issues.
// Build JS error suffix for text/href filter descriptions (e.g. ' + " with text: " + "foo"')
export function buildErrSuffix(textFilter?: string, hrefFilter?: string): string {
  return (textFilter ? ` + " with text: " + ${JSON.stringify(textFilter)}` : "") + (hrefFilter ? ` + " with href: " + ${JSON.stringify(hrefFilter)}` : "");
}

export function buildErrDiagJS(selectorJson: string, textFilter?: string, hrefFilter?: string): { code: string; ref: string; suffix: string } {
  const suffix = buildErrSuffix(textFilter, hrefFilter);
  if (!textFilter && !hrefFilter) return { code: "", ref: "", suffix };
  // When href filter is active, show href attributes; otherwise show text content
  const sampleExpr = hrefFilter
    ? `Array.from(_ub).slice(0,5).map(function(e){var h=e.getAttribute("href")||"";var t=(e.innerText||"").replace(/\\s+/g," ").trim().slice(0,30);return '"'+t+'" ('+h.slice(0,60)+')'}).join(", ")`
    : `Array.from(_ub).slice(0,5).map(function(e){var t=(e.innerText||e.textContent||"").replace(/\\s+/g," ").trim().slice(0,40);return '"'+t+'"'}).join(", ")`;
  return {
    code: `var _ub=document.querySelectorAll(${selectorJson});var _diag=_ub.length>0?". Found "+_ub.length+" "+${selectorJson}+" elements: "+${sampleExpr}:". No "+${selectorJson}+" elements on page";`,
    ref: "+_diag",
    suffix,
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

// Build a timeout error message with diagnostic info and page URL.
// Combines runTimeoutDiag + getCurrentPageUrl + message formatting.
async function buildTimeoutError(
  selector: string,
  timeout: number,
  opts?: { text?: string; href?: string; visible?: boolean },
): Promise<string> {
  const selectorJson = JSON.stringify(selector);
  const filterDesc = buildFilterDesc(opts?.text, opts?.href);
  const [diag, pageUrl] = await Promise.all([
    runTimeoutDiag(selectorJson, opts?.text, opts?.href, opts?.visible),
    getCurrentPageUrl(),
  ]);
  return `Timeout: element "${selector}"${filterDesc}${opts?.visible ? " not found or not visible" : " not found"} after ${timeout}ms${diag}${pageUrl ? ` (on ${pageUrl})` : ""}`;
}

// Shared helper: generate JS snippet for extracting visible text from viewport.
// Used by scroll_page and scroll_to_element to preview content after scrolling.
// Writes results into an `o.visibleText` field on the existing `o` output object.
// `limitChars` controls max text length; `vhExpr` is the JS expression for viewport height.
export function buildVisibleTextJS(limitChars: number, vhExpr: string): string {
  return `var _ct=document.querySelector("main")||document.querySelector("article")||document.querySelector("[role='main']")||document.body;var _vels=_ct.querySelectorAll("h1,h2,h3,h4,h5,h6,p,li,td,th,pre,blockquote,figcaption,dt,dd");var _vtx=[];var _vlen=0;var _vseen={};var _ch=null;var _allH=_ct.querySelectorAll("h1,h2,h3");for(var _hi=0;_hi<_allH.length;_hi++){var _ht=(_allH[_hi].innerText||"").replace(/\\s+/g," ").trim();if(!_ht)continue;var _hr=_allH[_hi].getBoundingClientRect();if(_hr.bottom<=0){_ch=_ht.slice(0,80)}else if(_hr.top<${vhExpr}&&_hr.height>0){_ch=_ht.slice(0,80);break}else{break}}for(var _vi=0;_vi<_vels.length&&_vlen<${limitChars};_vi++){var _vr=_vels[_vi].getBoundingClientRect();if(_vr.bottom>0&&_vr.top<${vhExpr}&&_vr.height>0){var _vt=(_vels[_vi].innerText||"").replace(/\\s+/g," ").trim();if(_vt.length>10&&!_vseen[_vt]){_vseen[_vt]=1;_vtx.push(_vt);_vlen+=_vt.length}}}if(_vtx.length>0)o.visibleText=_vtx.join(" \\n").slice(0,${limitChars});if(_ch)o.currentHeading=_ch;var _nh=null;for(var _ni=0;_ni<_allH.length;_ni++){var _nht=(_allH[_ni].innerText||"").replace(/\\s+/g," ").trim();if(!_nht)continue;var _nr=_allH[_ni].getBoundingClientRect();if(_nr.top>=${vhExpr}){_nh=_nht.slice(0,80);break}}if(_nh)o.nextHeading=_nh;`;
}

// Shared JS function: hit-test element center, adjust coords if obscured.
// Returns {cx, cy, obscured} — cx/cy adjusted to quarter-point if center is blocked.
export const hitTestFnJS = `function _ht(el,r){var cx=r.left+r.width/2,cy=r.top+r.height/2;var hit=document.elementFromPoint(cx,cy);var obs=null;if(hit&&!el.contains(hit)&&hit!==el){cx=r.left+Math.min(r.width/4,20);cy=r.top+Math.min(r.height/4,10);var h2=document.elementFromPoint(cx,cy);if(h2&&!el.contains(h2)&&h2!==el){obs=hit.tagName.toLowerCase()+(hit.id?"#"+hit.id:hit.className?"."+hit.className.split(" ")[0]:"")}}return{cx:cx,cy:cy,obs:obs}}`;

// Shared JS snippet: compute Safari viewport offset (toolbar chrome).
// vl/vt convert element getBoundingClientRect() coords to screen coords.
export const viewportOffsetJS = `var vl=window.screenX+(window.outerWidth-window.innerWidth);var vt=window.screenY+(window.outerHeight-window.innerHeight);`;

// Shared helper: build click/hover result object from JS-side data.
// Deduplicates result construction across click_element (jsClick + native),
// click_text (jsClick + native), and hover_element.
export interface ClickData {
  tag?: string; text?: string; id?: string; title?: string;
  href?: string; target?: string; ariaLabel?: string; role?: string;
  hidden?: boolean; obscuredBy?: string;
  total?: number; matches?: string[];
}
export function buildClickResultObj(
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

export async function applyNavInfo(obj: Record<string, unknown>, waitUntil?: string): Promise<void> {
  if (!waitUntil) return;
  const nav = await getPageNav();
  if (nav) { obj.navigatedTo = nav.url; obj.pageTitle = nav.title; if (nav.h1) obj.pageH1 = nav.h1; }
}

// Shared helper: resolve CSS selector to screen center coordinates in Safari
// Uses JS-only viewport calculation (screenX/Y + outerWidth/Height - innerWidth/Height)
// which eliminates the need for an AppleScript bounds call (~300ms savings per operation)
export async function findElementScreenCoords(selector: string, textFilter?: string, scroll = true, hrefFilter?: string, index?: number): Promise<
  { x: number; y: number; left: number; top: number; width: number; height: number; tag: string; text: string; id?: string; title?: string; href?: string; target?: string; ariaLabel?: string; role?: string; total?: number; matches?: string[]; hidden?: boolean; obscuredBy?: string } | { error: string }
> {
  const selectorJson = JSON.stringify(selector);
  // Compute click point with hit-test: for inline elements that wrap to multiple lines,
  // the bounding rect center may fall in a gap between lines. Try center first, then
  // fall back to top-left quadrant (first line of text).
  const { stmt: findEl } = buildFindElJS(selector, textFilter, hrefFilter, index);
  const { code: errDiag, ref: errDiagRef, suffix: errSuffix } = buildErrDiagJS(selectorJson, textFilter, hrefFilter);
  // Scroll into view first (if enabled), then read rect — combined in one JS call saves ~300ms
  const scrollCode = scroll ? `el.scrollIntoView({block:'center',behavior:'instant'});` : "";
  const jsCode = `(function() {
  try{
  ${findEl}
  if (!el) {${errDiag}return JSON.stringify({error: "No element found for: " + ${selectorJson}${errSuffix}${errDiagRef} + " (on " + location.href + ")"});}
  ${scrollCode}
  var r = el.getBoundingClientRect();
  ${hitTestFnJS}var _h=_ht(el,r);var cx=_h.cx,cy=_h.cy;var _obscured=_h.obs;
  ${viewportOffsetJS}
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
