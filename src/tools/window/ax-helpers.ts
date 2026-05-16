import { execCommand, errorResult } from "../../utils/exec.js";

// --- Shared AX element position cache (used by ax_click + wait_for_ui to warm cross-tool) ---
export type AXCacheEntry = {
  rawCx: number; rawCy: number; ex: number; ey: number; ew: number; eh: number;
  role: string; enabled: boolean; elText: string; ts: number;
};
export const AX_CLICK_TTL = 2000; // ms — UI positions stable for ~2s between rapid tool calls
const _axElementCache = new Map<string, AXCacheEntry>();
export function axClickCacheKey(app: string | undefined, text: string, exact: boolean | undefined, group: string | undefined, windowIndex: number | undefined, roleFilter: string | undefined, index: number | undefined): string {
  return `${(app ?? "").toLowerCase()}|${text.toLowerCase()}|${exact ? 1 : 0}|${(group ?? "").toLowerCase()}|${windowIndex ?? 1}|${(roleFilter ?? "").toLowerCase()}|${index ?? 0}`;
}
export function getAXCacheEntry(key: string): AXCacheEntry | undefined {
  const hit = _axElementCache.get(key);
  if (hit && Date.now() - hit.ts < AX_CLICK_TTL) return hit;
  return undefined;
}
export function setAXCacheEntry(key: string, entry: AXCacheEntry): void {
  _axElementCache.set(key, entry);
}

// Module-level helper: get window title + bounds + pid + bundleId for an app (best-effort, returns partial info)
export async function getWindowInfo(appName: string): Promise<Record<string, unknown>> {
  try {
    const script = `
var se = Application('System Events');
var p = se.processes[${JSON.stringify(appName)}];
var o = {};
try { o.pid = p.unixId(); } catch(e) {}
try { o.bundleId = p.bundleIdentifier(); } catch(e) {}
try { var w = p.windows[0]; o.title = w.name(); var pos = w.position(); var sz = w.size(); o.bounds = {x:pos[0], y:pos[1], width:sz[0], height:sz[1]}; } catch(e) {}
JSON.stringify(o);`;
    const r = await execCommand("/usr/bin/osascript", ["-l", "JavaScript", "-e", script], { timeout: 3000 });
    if (r.exitCode === 0) return JSON.parse(r.stdout.trim());
  } catch { /* best-effort */ }
  return {};
}

// Get a display's visible area in screen coordinates (top-left origin).
// Returns {x, y, w, h} where y accounts for menu bar. Returns null on failure.
// Cached with 10s TTL — screen layout changes rarely (Dock position/autohide changes clear on next expiry).
const _visibleAreaCache = new Map<number, { result: { x: number; y: number; w: number; h: number } | null; ts: number }>();
export async function getDisplayVisibleArea(display: number): Promise<{ x: number; y: number; w: number; h: number } | null> {
  const cached = _visibleAreaCache.get(display);
  if (cached && Date.now() - cached.ts < 10_000) return cached.result;
  try {
    const dispIdx = display - 1;
    const script = `ObjC.import('AppKit');var screens=$.NSScreen.screens;` +
      `var s=screens.count>${dispIdx}?screens.objectAtIndex(${dispIdx}):$.NSScreen.mainScreen;` +
      `var v=s.visibleFrame;var mh=screens.objectAtIndex(0).frame.size.height;` +
      `JSON.stringify({x:v.origin.x,y:mh-v.origin.y-v.size.height,w:v.size.width,h:v.size.height})`;
    const sr = await execCommand("/usr/bin/osascript", ["-l", "JavaScript", "-e", script], { timeout: 3000 });
    const result = sr.exitCode === 0 ? JSON.parse(sr.stdout.trim()) as { x: number; y: number; w: number; h: number } : null;
    _visibleAreaCache.set(display, { result, ts: Date.now() });
    return result;
  } catch { return null; }
}

// Move an app's window to a specific display (1-based), centered.
// Single JXA call: get visible area from NSScreen + get/set bounds (saves 2 osascript spawns)
export async function moveWindowToDisplay(appName: string, display: number): Promise<void> {
  try {
    const dispIdx = display - 1;
    const script = `ObjC.import('AppKit');` +
      `var screens=$.NSScreen.screens;` +
      `var s=screens.count>${dispIdx}?screens.objectAtIndex(${dispIdx}):screens.objectAtIndex(0);` +
      `var v=s.visibleFrame;var mh=screens.objectAtIndex(0).frame.size.height;` +
      `var vx=v.origin.x,vy=mh-v.origin.y-v.size.height,vw=v.size.width,vh=v.size.height;` +
      `var app=Application(${JSON.stringify(appName)});` +
      `var b=app.windows[0].bounds();` +
      `var nx=Math.round(vx+(vw-b.width)/2),ny=Math.round(vy+(vh-b.height)/2);` +
      `app.windows[0].bounds={x:nx,y:ny,width:b.width,height:b.height};`;
    await execCommand("/usr/bin/osascript", ["-l", "JavaScript", "-e", script], { timeout: 5000 });
  } catch { /* best-effort */ }
}

// Resolve group shorthand to AX path fragment (no parent suffix).
// Callers append "of window 1" or "of w" as needed.
// resolveGroupPath returns an AppleScript expression that evaluates to the target container.
// The expression assumes a variable `w` (the target window) is already defined in scope.
export function resolveGroupPath(group: string): string {
  const g = group.toLowerCase().trim();
  if (g === "toolbar") return "toolbar 1 of w";
  // "split group 1" is not valid AppleScript syntax — use UI element role filter instead
  if (g === "sidebar") return "first UI element of (first UI element of w whose role is \"AXSplitGroup\") whose role is \"AXScrollArea\"";
  if (g === "content") return "last UI element of (first UI element of w whose role is \"AXSplitGroup\") whose role is \"AXScrollArea\"";
  return `${group} of w`; // direct AX role reference
}

export const axRoleMap: Record<string, string[]> = {
  button: ["AXButton", "AXMenuButton"],
  checkbox: ["AXCheckBox"],
  input: ["AXTextField", "AXTextArea", "AXSearchField"],
  search: ["AXSearchField"],
  popup: ["AXPopUpButton", "AXComboBox"],
  slider: ["AXSlider"],
  radio: ["AXRadioButton"],
  text: ["AXStaticText"],
  image: ["AXImage"],
  menu: ["AXMenuButton"],
  link: ["AXLink"],
  progress: ["AXProgressIndicator"],
  disclosure: ["AXDisclosureTriangle"],
  tab: ["AXTab"],
  stepper: ["AXStepper"],
};

export function buildAXProcessLine(app?: string): string {
  return app
    ? `tell process ${JSON.stringify(app)}`
    : `set fp to name of first application process whose frontmost is true\ntell process fp`;
}

// Shared AppleScript block for extracting element text from AX roles.
// AXButton and AXMenuButton also check description as fallback (icon-only buttons).
export const axTextExtractAS = `if r is "AXStaticText" then
try
set elText to value of el
end try
else if r is "AXButton" or r is "AXMenuButton" then
try
set elText to title of el
end try
if elText is "" or elText is missing value then
try
set elText to description of el
end try
end if
else if r is "AXCheckBox" or r is "AXRadioButton" then
try
set elText to title of el
end try
if elText is "" or elText is missing value then
try
set elText to description of el
end try
end if
else if r is "AXTextField" or r is "AXTextArea" or r is "AXSearchField" then
try
set elText to value of el
end try
if elText is "" or elText is missing value then
try
set elText to value of attribute "AXPlaceholderValue" of el as string
end try
end if
if elText is "" or elText is missing value then
try
set elText to description of el
end try
end if
else if r is "AXPopUpButton" or r is "AXComboBox" then
try
set v to value of el
set elText to (v as string)
end try
else if r is "AXSlider" then
try
set v to value of el
set elText to (v as string)
end try
else if r is "AXImage" then
try
set elText to title of el
end try
if elText is "" or elText is missing value then
try
set elText to description of el
end try
end if
else if r is "AXLink" then
try
set elText to title of el
end try
if elText is "" or elText is missing value then
try
set elText to description of el
end try
end if
if elText is "" or elText is missing value then
try
set elText to value of el
end try
end if
else if r is "AXProgressIndicator" then
try
set elText to description of el
end try
if elText is "" or elText is missing value then
try
set elText to (value of el) as string
end try
end if
else if r is "AXDisclosureTriangle" then
try
set elText to title of el
end try
if elText is "" or elText is missing value then
try
set elText to description of el
end try
end if
else if r is "AXStepper" then
try
set elText to title of el
end try
if elText is "" or elText is missing value then
try
set elText to description of el
end try
end if
if elText is "" or elText is missing value then
try
set v to value of el
set elText to (v as string)
end try
end if
else if r is "AXTab" then
try
set elText to title of el
end try
if elText is "" or elText is missing value then
try
set elText to description of el
end try
end if
end if`;

// Precomputed AppleScript role filter strings (avoids .map().join() on every call)
const axRoleFilters: Record<string, string> = {};
for (const [key, roles] of Object.entries(axRoleMap)) {
  axRoleFilters[key] = `if ${roles.map(r => `r is not "${r}"`).join(" and ")} then set roleOk to false`;
}

function buildAXRoleFilter(roleFilter?: string): string {
  return axRoleFilters[roleFilter?.toLowerCase() || ""] || "";
}

// Shared AppleScript for finding an AX element by text.
// mode: "click" returns FOUND with coords, "action" returns FOUND_EL to perform action on.
export function buildAXFindScript(opts: {
  processLine: string; text: string; roleFilter?: string;
  index?: number; mode: "click" | "action"; actionLine?: string;
  group?: string; window?: number; exact?: boolean; scrollToVisible?: boolean;
  readBeforeAction?: boolean; // When true, reads element value before action; appended as last line of OK output
}): string {
  const { processLine, text, roleFilter, index, mode, actionLine, group, window: winIdx, exact, scrollToVisible, readBeforeAction } = opts;
  const roleCheck = buildAXRoleFilter(roleFilter);
  const enabledCheck = `set elEnabled to "1"
try
if not (enabled of el) then set elEnabled to "0"
end try`;
  // scrollToVisible in click mode: perform scroll + delay + re-read coords in one AX walk
  const scrollBlock = mode === "click" && scrollToVisible ? `try
perform action "AXScrollToVisible" of el
delay 0.2
end try
` : "";
  const onFound = mode === "click"
    ? `${scrollBlock}set p to position of el
set s to size of el
set cx to (item 1 of p) + ((item 1 of s) div 2)
set cy to (item 2 of p) + ((item 2 of s) div 2)
${enabledCheck}
return "FOUND" & lb & elText & lb & (cx as string) & lb & (cy as string) & lb & (item 1 of p as string) & lb & (item 2 of p as string) & lb & (item 1 of s as string) & lb & (item 2 of s as string) & lb & r & lb & elEnabled`
    : `set targetEl to el
${enabledCheck}
set beforeVal to ""
${readBeforeAction ? `try
set beforeVal to (value of targetEl) as string
end try
` : ""}try
${actionLine || ""}
on error errMsg
set actNames to ""
try
set acts to name of every action of el
repeat with a in acts
set actNames to actNames & a & ", "
end repeat
end try
return "ACTION_ERROR" & lb & errMsg & lb & actNames & lb & elEnabled
end try
set newVal to ""
try
set newVal to (value of el) as string
end try
set p to position of el
set s to size of el
set cx to (item 1 of p) + ((item 1 of s) div 2)
set cy to (item 2 of p) + ((item 2 of s) div 2)
return "OK" & lb & elText & lb & r & lb & elEnabled & lb & newVal & lb & (cx as string) & lb & (cy as string) & lb & (item 1 of p as string) & lb & (item 2 of p as string) & lb & (item 1 of s as string) & lb & (item 2 of s as string)${readBeforeAction ? ` & lb & beforeVal` : ""}`;
  const trackSamples = `set matchCount to matchCount + 1
if (length of matchTexts) < 500 then
set sampleText to elText
if (length of sampleText) > 40 then set sampleText to (text 1 thru 40 of sampleText) & "..."
set matchTexts to matchTexts & r & ": " & sampleText & lb
end if`;
  const extraVars = `set matchCount to 0\nset matchTexts to ""\nset nearby to ""`;
  const trackNearby = `if (length of nearby) < 500 then
set nearbyText to elText
if (length of nearbyText) > 40 then set nearbyText to (text 1 thru 40 of nearbyText) & "..."
set nearby to nearby & r & ": " & nearbyText & lb
end if`;
  const notFoundReturn = `if matchCount > 0 then
return "SKIPPED" & lb & (matchCount as string) & lb & matchTexts
end if
if (length of nearby) > 0 then
return "NOTFOUND_WITH_NEARBY" & lb & nearby
end if
return "NOTFOUND"`;

  const winIdx1 = winIdx ?? 1;
  // resolveGroupPath returns expressions that reference variable `w` (window)
  const scopeRef = group ? resolveGroupPath(group) : "w";

  return `tell application "System Events"
${processLine}
set w to window ${winIdx1}
set allEls to entire contents of ${scopeRef}
set matchIdx to 0
set targetIdx to ${index ?? 0}
${extraVars}
set lb to ASCII character 10
set searchStr to ${JSON.stringify(text)}
repeat with el in allEls
try
set r to role of el
set elText to ""
${axTextExtractAS}
if elText is not "" and elText is not missing value then
set matched to false
ignoring case
if elText ${exact ? "is" : "contains"} searchStr then set matched to true
end ignoring
if matched then
set roleOk to true
${roleCheck}
if roleOk then
if matchIdx is targetIdx then
${onFound}
end if
set matchIdx to matchIdx + 1
${trackSamples}
end if
else
${trackNearby}
end if
end if
end try
end repeat
${notFoundReturn}
end tell
end tell`;
}

// Collect ALL matching elements with positions — for near-filter in ax_click.
// Returns "M\nelText\ncx\ncy\nex\ney\new\neh\nrole\nenabled\nM\n..." or "NOTFOUND".
// When text is "" (empty), matches ALL elements passing the role filter (role-only mode — no text check).
export function buildAXFindAllScript(opts: {
  processLine: string; text: string; roleFilter?: string;
  group?: string; window?: number; exact?: boolean; maxItems?: number;
}): string {
  const { processLine, text, roleFilter, group, window: winIdx, exact, maxItems = 20 } = opts;
  const roleCheck = buildAXRoleFilter(roleFilter);
  const winIdx1 = winIdx ?? 1;
  const scopeRef = group ? resolveGroupPath(group) : "w";
  const isRoleOnly = text === "";
  // Text-matching inner block (wrapped in the text+role check)
  const textCheckBody = isRoleOnly ? `-- role-only: collect any element passing role filter
try
set p to position of el
set s to size of el
set cx to (item 1 of p) + ((item 1 of s) div 2)
set cy to (item 2 of p) + ((item 2 of s) div 2)
set elEnabled to "1"
try
if not (enabled of el) then set elEnabled to "0"
end try
set elText to ""
${axTextExtractAS}
set results to results & "M" & lb & elText & lb & (cx as string) & lb & (cy as string) & lb & (item 1 of p as string) & lb & (item 2 of p as string) & lb & (item 1 of s as string) & lb & (item 2 of s as string) & lb & r & lb & elEnabled & lb
set matchCount to matchCount + 1
end try`
  : `set elText to ""
${axTextExtractAS}
if elText is not "" and elText is not missing value then
set matched to false
ignoring case
if elText ${exact ? "is" : "contains"} searchStr then set matched to true
end ignoring
if matched then
try
set p to position of el
set s to size of el
set cx to (item 1 of p) + ((item 1 of s) div 2)
set cy to (item 2 of p) + ((item 2 of s) div 2)
set elEnabled to "1"
try
if not (enabled of el) then set elEnabled to "0"
end try
set results to results & "M" & lb & elText & lb & (cx as string) & lb & (cy as string) & lb & (item 1 of p as string) & lb & (item 2 of p as string) & lb & (item 1 of s as string) & lb & (item 2 of s as string) & lb & r & lb & elEnabled & lb
set matchCount to matchCount + 1
end try
end if
end if`;
  return `tell application "System Events"
${processLine}
set w to window ${winIdx1}
set allEls to entire contents of ${scopeRef}
set lb to ASCII character 10
set results to ""
set matchCount to 0
${isRoleOnly ? "" : `set searchStr to ${JSON.stringify(text)}`}
repeat with el in allEls
if matchCount >= ${maxItems} then exit repeat
try
set r to role of el
set roleOk to true
${roleCheck}
if roleOk then
${textCheckBody}
end if
end try
end repeat
if matchCount is 0 then return "NOTFOUND"
return results
end tell
end tell`;
}

// Shared retry loop for ax_click / ax_action
export async function axRetryLoop(
  script: string, toolName: string,
  opts: { text: string; roleFilter?: string; app?: string; retryTimeout?: number }
): Promise<{ output: string } | { error: ReturnType<typeof errorResult> }> {
  const { text, roleFilter, app, retryTimeout } = opts;
  const deadline = retryTimeout ? Date.now() + retryTimeout : 0;
  while (true) {
    const result = await execCommand("/usr/bin/osascript", ["-e", script], { timeout: 15000 });
    if (result.exitCode !== 0) {
      if (deadline && Date.now() < deadline) { await new Promise(r => setTimeout(r, 500)); continue; }
      return { error: errorResult(`${toolName} failed: ${result.stderr}`) };
    }
    const output = result.stdout.trimEnd();
    if (output === "NOTFOUND" || output.startsWith("NOTFOUND_WITH_NEARBY\n")) {
      if (deadline && Date.now() < deadline) { await new Promise(r => setTimeout(r, 500)); continue; }
      const nearby = output.startsWith("NOTFOUND_WITH_NEARBY\n") ? output.slice("NOTFOUND_WITH_NEARBY\n".length).trim() : "";
      const nearbyHint = nearby ? `\nAvailable elements:\n${nearby}` : "";
      return { error: errorResult(`No element found matching text "${text}"${roleFilter ? ` with role "${roleFilter}"` : ""} in ${app || "frontmost app"}${retryTimeout ? ` (timed out after ${retryTimeout}ms)` : ""}${nearbyHint}`) };
    }
    return { output };
  }
}

// Resolve regex pattern to exact element text via bulk AX retrieval.
// Returns the matched text string to use with exact-match buildAXFindScript.
// Supports retryTimeout for elements that appear after UI transitions.
export async function resolveRegexToText(opts: {
  pattern: string; processLine: string; roleFilter?: string;
  index?: number; group?: string; window?: number; retryTimeout?: number;
}): Promise<{ text: string; sameTextIndex: number } | { error: string }> {
  const { pattern, processLine, roleFilter, index, group, window: winIdx, retryTimeout } = opts;
  let re: RegExp;
  try { re = new RegExp(pattern, "i"); } catch { return { error: `Invalid regex: ${pattern}` }; }

  const roleCheck = buildAXRoleFilter(roleFilter);
  const winIdx1 = winIdx ?? 1;
  const scopeRef = group ? resolveGroupPath(group) : "w";
  const targetIdx = index ?? 0;
  const deadline = retryTimeout ? Date.now() + retryTimeout : 0;

  const script = `tell application "System Events"
${processLine}
set w to window ${winIdx1}
set allEls to entire contents of ${scopeRef}
set lb to ASCII character 10
set res to ""
set cnt to 0
repeat with el in allEls
if cnt > 500 then exit repeat
try
set r to role of el
set elText to ""
${axTextExtractAS}
if elText is not "" and elText is not missing value then
set roleOk to true
${roleCheck}
if roleOk then
set res to res & elText & lb
set cnt to cnt + 1
end if
end if
end try
end repeat
return res
end tell
end tell`;

  while (true) {
    const result = await execCommand("/usr/bin/osascript", ["-e", script], { timeout: 15000 });
    if (result.exitCode === 0) {
      const lines = result.stdout.trimEnd().split("\n").filter(l => l);
      let matchIdx = 0;
      // Track how many times we've seen each text to compute sameTextIndex
      const textCounts = new Map<string, number>();
      for (const line of lines) {
        textCounts.set(line, (textCounts.get(line) ?? 0) + 1);
        if (re.test(line)) {
          if (matchIdx === targetIdx) return { text: line, sameTextIndex: textCounts.get(line)! - 1 };
          matchIdx++;
        }
      }
      // No match — retry if within deadline
      if (deadline && Date.now() < deadline) {
        await new Promise(r => setTimeout(r, 500));
        continue;
      }
      return { error: `No element matching regex "${pattern}"${roleFilter ? ` with role "${roleFilter}"` : ""}. Available: ${lines.slice(0, 10).join(", ")}` };
    }
    // Script failed — retry if within deadline
    if (deadline && Date.now() < deadline) {
      await new Promise(r => setTimeout(r, 500));
      continue;
    }
    return { error: `AX retrieval failed: ${result.stderr}` };
  }
}

// Shared diagnostic: scan visible labeled elements in the AX tree.
// Returns "\nVisible elements: role:\"text\", ..." or null if nothing found.
// Used by ax_click and ax_action to show available elements when target not found.
// searchText: if provided, also shows close-match suggestions (handles non-breaking hyphens, case variants, etc.)
export async function axScanDiagnostic(opts: { app?: string; windowIndex?: number; group?: string; searchText?: string }): Promise<string | null> {
  const { app, windowIndex = 1, group, searchText } = opts;
  // resolveGroupPath now returns complete expressions referencing `w`
  const scope = group ? resolveGroupPath(group) : "w";
  const procLine = buildAXProcessLine(app);
  // Also detect sheets/dialogs in parallel — common reason elements can't be found
  const dialogScript = `tell application "System Events"\n${procLine}\n` +
    `set lb to ASCII character 10\nset res to ""\n` +
    `-- Check for sheets on the target window\ntry\nset w to window ${windowIndex}\n` +
    `set shts to every sheet of w\nif (count of shts) > 0 then\n` +
    `set res to res & "SHEET:" & (count of shts) & lb\n` +
    `repeat with s in shts\ntry\nset btns to every button of s\nrepeat with b in btns\ntry\nset res to res & "btn:" & name of b & lb\nend try\nend repeat\nend try\nend repeat\nend if\nend try\n` +
    `-- Check for AXDialog windows (modal alerts)\ntry\nrepeat with w2 in windows\ntry\nif subrole of w2 is "AXDialog" then\n` +
    `set res to res & "DIALOG" & lb\ntry\nset btns to every button of w2\nrepeat with b in btns\ntry\nset res to res & "btn:" & name of b & lb\nend try\nend repeat\nend try\nend if\nend try\nend repeat\nend try\n` +
    `return res\nend tell\nend tell`;
  const mainScript = `tell application "System Events"\n${procLine}\n` +
    `set w to window ${windowIndex}\nset allEls to entire contents of ${scope}\n` +
    `set dlm to ASCII character 9\nset lb to ASCII character 10\nset res to ""\nset cnt to 0\n` +
    `repeat with el in allEls\nif cnt >= 15 then exit repeat\ntry\nset r to role of el as string\nset elText to ""\n` +
    `${axTextExtractAS}\n` +
    `if elText is not "" and elText is not missing value then\nset res to res & r & dlm & elText & lb\nset cnt to cnt + 1\nend if\nend try\nend repeat\n` +
    `if cnt is 0 then return "EMPTY"\nreturn res\nend tell\nend tell`;
  try {
    const [mainResult, dialogResult] = await Promise.all([
      execCommand("/usr/bin/osascript", ["-e", mainScript], { timeout: 5000 }),
      execCommand("/usr/bin/osascript", ["-e", dialogScript], { timeout: 3000 }),
    ]);
    // Build dialog warning if sheets/dialogs detected
    let dialogWarning = "";
    if (dialogResult.exitCode === 0 && dialogResult.stdout.trim()) {
      const lines = dialogResult.stdout.trim().split("\n");
      const hasSheet = lines.some(l => l.startsWith("SHEET:"));
      const hasDialog = lines.some(l => l === "DIALOG");
      if (hasSheet || hasDialog) {
        const btns = lines.filter(l => l.startsWith("btn:")).map(l => l.slice(4));
        const type = hasSheet ? "sheet" : "dialog";
        dialogWarning = `\n⚠️ Blocking ${type} detected — use dismiss_sheet to handle it.${btns.length ? ` Buttons: [${btns.join(", ")}]` : ""}`;
      }
    }
    if (mainResult.exitCode !== 0 || !mainResult.stdout.trim() || mainResult.stdout.trim() === "EMPTY") {
      return dialogWarning || null;
    }
    const rawLines = mainResult.stdout.trim().split("\n").filter(l => l);
    const sample = rawLines.slice(0, 12).map(l => {
      const tab = l.indexOf("\t");
      const role = tab >= 0 ? l.slice(0, tab).replace(/^AX/, "").toLowerCase() : l;
      let elText = tab >= 0 ? l.slice(tab + 1) : "";
      if (elText.length > 40) elText = elText.slice(0, 37) + "...";
      return elText ? `${role}:"${elText}"` : role;
    });
    // If a search text was provided, check for close matches (handles non-breaking hyphens, etc.)
    let suggestions = "";
    if (searchText) {
      // Normalize: replace non-ASCII hyphens, lowercase
      const norm = (s: string) => s.toLowerCase().replace(/[\u2010-\u2015\u2212\uFE58\uFE63\uFF0D]/g, "-").replace(/\s+/g, " ").trim();
      const needleNorm = norm(searchText);
      const closeMatches: string[] = [];
      for (const l of rawLines) {
        const tab = l.indexOf("\t");
        const elText = tab >= 0 ? l.slice(tab + 1) : "";
        if (!elText) continue;
        const elNorm = norm(elText);
        // Suggest if: normalized match, or one is a substring of the other, or edit distance ≤ 2
        if (elNorm === needleNorm && elText !== searchText) {
          closeMatches.push(`"${elText}" (normalized match — check special chars like non-breaking hyphens)`);
        } else if (elNorm.includes(needleNorm) || needleNorm.includes(elNorm)) {
          if (elText.toLowerCase() !== searchText.toLowerCase()) {
            closeMatches.push(`"${elText}" (partial match)`);
          }
        }
      }
      if (closeMatches.length) {
        suggestions = `\nClose matches for "${searchText}": ${closeMatches.slice(0, 3).join("; ")}`;
      }
    }
    return `${dialogWarning}\nVisible elements: ${sample.join(", ")}${suggestions}`;
  } catch { return null; }
}

// Shared helper: read the currently focused AX element's role, title, and value.
// Used by type_text (returnValue) and press_key (focusedElement).
export async function readFocusedElement(app?: string): Promise<{ role: string; title?: string; value?: string } | null> {
  try {
    const dlm = "\t";
    const script = `tell application "System Events"\n${buildAXProcessLine(app)}\n` +
      `set fe to value of attribute "AXFocusedUIElement"\n` +
      `set dlm to ASCII character 9\n` +
      `if fe is not missing value then\nset r to role of fe\nset t to ""\ntry\nset t to name of fe\nend try\nset v to ""\ntry\nset v to value of fe as string\nend try\n` +
      `return r & dlm & t & dlm & v\nelse\nreturn "NONE"\nend if\nend tell\nend tell`;
    const result = await execCommand("/usr/bin/osascript", ["-e", script], { timeout: 3000 });
    if (result.exitCode === 0 && result.stdout.trim() !== "NONE") {
      const raw = result.stdout.trimEnd();
      const i1 = raw.indexOf(dlm);
      const i2 = i1 >= 0 ? raw.indexOf(dlm, i1 + 1) : -1;
      const role = i1 >= 0 ? raw.slice(0, i1) : raw;
      const title = i1 >= 0 && i2 >= 0 ? raw.slice(i1 + 1, i2) : "";
      const value = i2 >= 0 ? raw.slice(i2 + 1) : "";
      const info: { role: string; title?: string; value?: string } = { role };
      if (title) info.title = title;
      if (value) info.value = value.slice(0, 100);
      return info;
    }
  } catch { /* ignore */ }
  return null;
}

// Poll AX tree until text APPEARS. Returns {confirmed:bool, confirmedAfterMs?:N, confirmedText?, confirmedAt?}.
// Used by ax_click, ax_action, click_menu_item, wait_for_ui, hover_and_wait, type_text, press_key, scroll,
// click, double_click, right_click, triple_click, drag, navigate_system_pref.
// Quick first check at 50ms, then normal interval (default 300ms). Pass pollInterval to override both.
export async function pollAXConfirmText(
  text: string,
  opts: { app?: string; timeoutMs?: number; pollInterval?: number; window?: number; group?: string } = {}
): Promise<{ confirmed: boolean; confirmedAfterMs?: number; confirmedText?: string; confirmedAt?: { cx: number; cy: number } }> {
  const script = buildAXFindScript({
    processLine: buildAXProcessLine(opts.app), text, mode: "click",
    window: opts.window, group: opts.group,
  });
  const deadline = Date.now() + (opts.timeoutMs ?? 3000);
  const startMs = Date.now();
  const normalInterval = opts.pollInterval ?? 300;
  let isFirstPoll = true;
  while (Date.now() < deadline) {
    // Quick first check (50ms after action), then normal interval
    await new Promise(r => setTimeout(r, isFirstPoll ? Math.min(50, normalInterval) : normalInterval));
    isFirstPoll = false;
    const cr = await execCommand("/usr/bin/osascript", ["-e", script], { timeout: 5000 });
    if (cr.exitCode === 0 && cr.stdout.trimEnd().startsWith("FOUND")) {
      const cLines = cr.stdout.trimEnd().split("\n");
      const cCx = cLines.length >= 3 ? parseInt(cLines[2], 10) : NaN;
      const cCy = cLines.length >= 4 ? parseInt(cLines[3], 10) : NaN;
      return {
        confirmed: true, confirmedAfterMs: Date.now() - startMs,
        confirmedText: cLines[1] || text,
        ...(!isNaN(cCx) && !isNaN(cCy) ? { confirmedAt: { cx: cCx, cy: cCy } } : {}),
      };
    }
  }
  return { confirmed: false };
}

// Poll AX tree until text DISAPPEARS. Returns {confirmGone:bool, confirmGoneAfterMs?:N}.
// Used by ax_click, ax_action, click_menu_item, wait_for_ui, hover_and_wait, type_text, press_key, scroll,
// click, double_click, right_click, triple_click, drag.
// Quick first check at 50ms, then normal interval (default 300ms). Pass pollInterval to override both.
export async function pollAXConfirmGoneText(
  text: string,
  opts: { app?: string; timeoutMs?: number; pollInterval?: number; window?: number; group?: string } = {}
): Promise<{ confirmGone: boolean; confirmGoneAfterMs?: number }> {
  const script = buildAXFindScript({
    processLine: buildAXProcessLine(opts.app), text, mode: "click",
    window: opts.window, group: opts.group,
  });
  const deadline = Date.now() + (opts.timeoutMs ?? 3000);
  const startMs = Date.now();
  const normalInterval = opts.pollInterval ?? 300;
  let isFirstPoll = true;
  while (Date.now() < deadline) {
    // Quick first check (50ms after action), then normal interval
    await new Promise(r => setTimeout(r, isFirstPoll ? Math.min(50, normalInterval) : normalInterval));
    isFirstPoll = false;
    const cgr = await execCommand("/usr/bin/osascript", ["-e", script], { timeout: 5000 });
    if (cgr.exitCode !== 0 || !cgr.stdout.trimEnd().startsWith("FOUND")) {
      return { confirmGone: true, confirmGoneAfterMs: Date.now() - startMs };
    }
  }
  return { confirmGone: false };
}

// Resolve window by title substring match. Returns 1-based window index, or null if not found.
// Used when callers provide windowTitle instead of a numeric window index.
export async function resolveWindowTitle(app: string | undefined, windowTitle: string): Promise<number | null> {
  const processLine = buildAXProcessLine(app);
  const escaped = windowTitle.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
  const script = `tell application "System Events"\n${processLine}\n` +
    `set wCount to count of windows\n` +
    `repeat with i from 1 to wCount\n` +
    `try\nif title of window i contains "${escaped}" then return i\nend try\n` +
    `end repeat\nreturn 0\nend tell\nend tell`;
  const r = await execCommand("/usr/bin/osascript", ["-e", script], { timeout: 5000 });
  if (r.exitCode !== 0) return null;
  const idx = parseInt(r.stdout.trim(), 10);
  return idx > 0 ? idx : null;
}
