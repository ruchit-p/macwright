import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { execCommand, activateApp, textResult, errorResult, getWindowBounds, getAllDisplayBounds, getScreenshotScale } from "../../utils/exec.js";
import { afterAction } from "../../utils/capture.js";
import { resolveGroupPath, buildAXProcessLine, axTextExtractAS, buildAXFindScript, axRetryLoop, resolveWindowTitle } from "./ax-helpers.js";

// Shared AppleScript: fallback from title to description (used 7+ times in read_ui script)
const asTitleFallback = `if t is missing value or (length of (t as string)) is 0 then
try
set t to description of el
end try
end if`;

export function registerReadUITool(server: McpServer) {
  server.registerTool(
    "read_ui",
    {
      title: "Read UI Elements",
      description:
        "Read UI elements from a native macOS app via Accessibility API. Uses 'entire contents' for fast bulk traversal. " +
        "Returns labels (text), buttons, text fields (input), checkboxes, popups, sliders, radio buttons, images, links, progress indicators, and disclosure triangles — each with " +
        "screen coordinates (x, y, width, height) plus center (cx, cy) ready for click(). Coordinates are logical pixels. " +
        "Input fields include placeholder and label. Sliders include min/max range. Checkboxes/radios/disclosures/tabs show checked/selected state. " +
        "Use 'role' filter to narrow results. Use 'text' filter for case-insensitive match (searches text, placeholder, and label). " +
        "Use 'sort' to order by visual position. Use 'group' to scope to toolbar/sidebar/content. " +
        "Detects open sheets/dialogs and focused element. When filters return 0 results, includes a 'hint' field with available elements — helps diagnose why nothing matched. Great for native app automation without screenshots.",
      inputSchema: z.object({
        app: z.string().optional().describe("App name (e.g. 'Finder', 'System Settings'). If omitted, uses frontmost app."),
        window: z.number().int().min(1).optional()
          .describe("Window index (1-based). Defaults to 1 (frontmost window). Use 2 for second window, etc."),
        windowTitle: z.string().optional()
          .describe("Target window by title substring instead of index. E.g. windowTitle:'My Document' reads the window whose title contains 'My Document'. Cannot combine with 'window'."),
        role: z.string().optional()
          .describe("Filter by role: 'text', 'button', 'input', 'search', 'checkbox', 'popup', 'slider', 'radio', 'image', 'link', 'progress', 'disclosure' (expand/collapse triangles), 'tab' (tab control items), 'stepper' (AXStepper number spinners with up/down controls). 'search' targets AXSearchField; 'input' matches text fields, text areas, and search fields."),
        roles: z.array(z.string()).optional()
          .describe("Filter to multiple role types at once. E.g. roles:['button','checkbox'] returns both buttons and checkboxes. Same role names as 'role' param. Cannot combine with 'role'. More specific than interactiveOnly when you want a subset of interactive elements."),
        text: z.string().optional()
          .describe("Filter elements by text (case-insensitive substring match)"),
        exact: z.boolean().optional()
          .describe("If true, text filter uses exact match (case-insensitive) instead of substring."),
        regex: z.boolean().optional()
          .describe("If true, text filter is treated as a regex pattern (case-insensitive). Overrides 'exact'. Use for complex matching patterns like 'Save.*As' or '^File$'."),
        maxResults: z.number().int().min(1).optional()
          .describe("Maximum number of elements to return. Useful for performance on complex apps."),
        offset: z.number().int().min(0).optional()
          .describe("Skip this many elements before returning results. Use with maxResults for pagination."),
        group: z.string().optional()
          .describe("Scope to a specific UI group: 'toolbar', 'sidebar' (first AXScrollArea of AXSplitGroup), 'content' (second AXScrollArea), or an AX role like 'scroll area 1'. Use 'list' to discover groups. Reduces query time and noise."),
        timeout: z.number().optional()
          .describe("Retry timeout in ms. If no elements found (app still loading), retries every 500ms until timeout. Useful after open_app or focus_window."),
        screenshot: z.boolean().optional()
          .describe("If true, include a screenshot alongside the AX data for visual context."),
        interactiveOnly: z.boolean().optional()
          .describe("If true, only return interactive elements (buttons, inputs, checkboxes, popups, sliders, radios, menus, links, disclosures). Skips static text and images."),
        sort: z.enum(["position", "position-x"]).optional()
          .describe("Sort elements by position: 'position' = top-to-bottom then left-to-right (row order), 'position-x' = left-to-right then top-to-bottom (column order). Default: AX tree order."),
        compact: z.boolean().optional()
          .describe("If true, return elements as compact strings instead of objects. Format: 'type:text@x,y,w,h' (e.g. 'button:Save@100,200,50,30'). Much smaller output for large UIs."),
        countOnly: z.boolean().optional()
          .describe("If true, return only element counts per role type instead of full element list. Much faster for checking app state or choosing which role to filter by."),
        bounds: z.object({
          x: z.number(),
          y: z.number(),
          width: z.number(),
          height: z.number(),
        }).optional()
          .describe("Filter to elements within this bounding rectangle (logical screen pixels). Only elements whose center falls inside bounds are returned. Useful for spatial queries like 'what elements are in this area'."),
        near: z.object({
          x: z.number().describe("X coordinate (logical pixels)"),
          y: z.number().describe("Y coordinate (logical pixels)"),
          radius: z.number().optional().describe("Max distance in pixels (default 200)"),
        }).optional()
          .describe("Find elements near a screen coordinate, sorted by distance from the point. Only returns elements whose center is within radius pixels. Useful for 'what's near this point?' queries."),
        nearText: z.string().optional()
          .describe("Anchor element text — find this element first and use its center as the 'near' coordinate. Alternative to near:{x,y}: e.g. nearText:'Delete' finds buttons adjacent to the Delete label without knowing its screen position. Cannot combine with near."),
        nearTextExact: z.boolean().optional()
          .describe("If true, nearText uses exact case-insensitive match. Default: substring."),
        checked: z.boolean().optional()
          .describe("Filter checkboxes/radios/disclosures/tabs by checked/selected state. true = only checked/selected, false = only unchecked/unselected."),
        enabled: z.boolean().optional()
          .describe("Filter by enabled state. true = only enabled elements, false = only disabled elements. Useful for finding greyed-out controls."),
        valueFilter: z.string().optional()
          .describe("Filter elements by their value (case-insensitive substring). For inputs: text content. For popups: selected option. For sliders: current value. For checkboxes/radios/disclosures/tabs: '1'/'true' (checked/selected) or '0'/'false' (unchecked). Complements 'text' which filters by label/title."),
        valueRegex: z.boolean().optional()
          .describe("If true, treat valueFilter as a regex pattern (case-insensitive) instead of substring. Useful for finding inputs with values matching a pattern (e.g. valueFilter:'\\\\d{4}-\\\\d{2}-\\\\d{2}' matches date-formatted values). Requires valueFilter."),
        focusedOnly: z.boolean().optional()
          .describe("If true, return ONLY the currently focused element. Much faster than full traversal — skips entire contents scan. Returns role, text, value, position, enabled state."),
        windowRelative: z.boolean().optional()
          .describe("If true, report element coordinates as window-relative (0,0 = top-left of window). Use these coords directly with click(windowRelative:true, app:'...')."),
        screenshotCoords: z.boolean().optional()
          .describe("If true, the 'bounds' and 'near' filter coordinates are in screenshot pixel space and will be automatically scaled to screen coordinates. With 'app', uses window-based scaling (screen_x = window.x + ss_x × window.width/1280). Useful when filtering AX elements by a region from a screenshot."),
        collectAll: z.boolean().optional()
          .describe("If true, scroll the app window and collect ALL unique elements across all scroll positions. Useful for enumerating complete lists that extend beyond the visible area (e.g. System Settings sidebar, Finder file list). Requires 'app'. Returns merged unique elements. Incompatible with focusedOnly/countOnly."),
        collectAllStep: z.number().int().min(1).max(100).optional()
          .describe("Lines to scroll per step when collectAll:true. Default: 5. Increase for faster collection on long lists, decrease for precision."),
        collectAllMaxSteps: z.number().int().min(1).max(100).optional()
          .describe("Max scroll steps for collectAll. Default: 20 (stops earlier if no new elements found). Total scroll ≈ collectAllStep × collectAllMaxSteps lines."),
        includeHelp: z.boolean().optional()
          .describe("If true, read the AXHelp (tooltip) attribute for each element and include it as a 'help' field in the output. Also enables filtering by help text via the 'text' filter. Slightly slower (~5-10ms per element). Useful for discovering toolbar button tooltips without hovering."),
        asTable: z.boolean().optional()
          .describe("If true, format results as a compact markdown table (Role | Text | Position | State) instead of JSON. Easier to scan at a glance when reviewing many elements. Cannot combine with compact or countOnly."),
        minWidth: z.number().int().min(0).optional()
          .describe("Filter out elements narrower than this (logical pixels). Removes hidden or decorative elements with tiny/zero sizes. E.g. minWidth:20 removes invisible elements."),
        minHeight: z.number().int().min(0).optional()
          .describe("Filter out elements shorter than this (logical pixels). Removes hidden or decorative elements with tiny/zero sizes. E.g. minHeight:10 removes single-pixel lines."),
        clickResult: z.number().int().min(0).optional()
          .describe("After reading, click the Nth matching element (0-based index, default 0 = first result). Uses element cx/cy center coordinates. Activates app first. Returns {clicked:{text,role,cx,cy}} added to output. Cannot combine with countOnly, compact, asTable, or collectAll."),
      }),
    },
    async ({ app, window: windowIndexRaw, windowTitle, role: roleFilter, roles: rolesFilter, text: textFilter, exact: exactMatch, regex: regexMatch, maxResults, offset, group: groupScope, timeout: retryTimeout, screenshot, interactiveOnly, sort, compact, countOnly, bounds: boundsFilter, near: nearFilter, nearText, nearTextExact, checked: checkedFilter, enabled: enabledFilter, valueFilter, valueRegex, focusedOnly, windowRelative, screenshotCoords, collectAll, collectAllStep, collectAllMaxSteps, includeHelp, asTable, minWidth, minHeight, clickResult: clickResultIdx }) => {
      const t0 = Date.now();

      // Resolve windowTitle → windowIndex if needed
      if (windowTitle !== undefined && windowIndexRaw !== undefined) {
        return errorResult("Cannot combine window and windowTitle — both specify the target window. Use one or the other.");
      }
      let windowIndex = windowIndexRaw;
      if (windowTitle !== undefined) {
        const resolved = await resolveWindowTitle(app, windowTitle);
        if (resolved === null) return errorResult(`No window with title containing "${windowTitle}" found in ${app ?? "frontmost app"}.`);
        windowIndex = resolved;
      }

      // Validate conflicting params
      if (exactMatch && regexMatch) {
        return errorResult("Cannot combine exact and regex — regex already does pattern matching.");
      }
      if (roleFilter && rolesFilter && rolesFilter.length > 0) {
        return errorResult("Cannot combine role and roles — use one or the other. 'role' filters to a single type; 'roles' filters to multiple types at once.");
      }
      if (focusedOnly && (roleFilter || rolesFilter || textFilter || exactMatch || regexMatch || groupScope || boundsFilter || nearFilter || interactiveOnly || countOnly || valueFilter || checkedFilter !== undefined || enabledFilter !== undefined)) {
        return errorResult("focusedOnly returns only the focused element — cannot combine with role, roles, text, exact, regex, group, bounds, near, interactiveOnly, countOnly, valueFilter, checked, or enabled filters.");
      }
      if (countOnly && (sort || offset !== undefined || compact)) {
        return errorResult("countOnly returns element counts only — cannot combine with sort, offset, or compact.");
      }
      if (asTable && (compact || countOnly)) {
        return errorResult("asTable cannot combine with compact or countOnly — they are alternative output formats.");
      }
      if (clickResultIdx !== undefined && (countOnly || compact || asTable || collectAll)) {
        return errorResult("clickResult cannot combine with countOnly, compact, asTable, or collectAll — clickResult requires structured element output with cx/cy coordinates.");
      }
      if (valueRegex && !valueFilter) {
        return errorResult("valueRegex requires valueFilter — provide a regex pattern in valueFilter to use regex matching.");
      }
      let valueFilterRe: RegExp | undefined;
      if (valueRegex && valueFilter) {
        try { valueFilterRe = new RegExp(valueFilter, "i"); } catch { return errorResult(`Invalid valueFilter regex: ${valueFilter}`); }
      }
      if (screenshotCoords && !boundsFilter && !nearFilter) {
        return errorResult("screenshotCoords requires 'bounds' or 'near' filter — it scales spatial filter coordinates from screenshot pixels to screen pixels. Provide bounds:{} or near:{} with screenshotCoords:true.");
      }
      if (nearText && nearFilter) {
        return errorResult("Cannot combine near and nearText — near provides explicit coordinates; nearText resolves an anchor element to coordinates. Use one or the other.");
      }
      if (nearText && focusedOnly) {
        return errorResult("Cannot combine nearText and focusedOnly — focusedOnly returns only the focused element, nearText proximity filter would have no effect.");
      }
      if (nearTextExact && !nearText) {
        return errorResult("nearTextExact requires nearText — it controls whether nearText uses exact or substring matching.");
      }
      if (collectAll && !app) {
        return errorResult("collectAll requires 'app' — needs app window bounds to scroll.");
      }
      if (collectAll && (focusedOnly || countOnly)) {
        return errorResult("collectAll cannot combine with focusedOnly or countOnly.");
      }
      if ((collectAllStep !== undefined || collectAllMaxSteps !== undefined) && !collectAll) {
        return errorResult("collectAllStep/collectAllMaxSteps require collectAll:true.");
      }

      // Scale bounds/near coords from screenshot pixels to screen pixels if requested
      if (screenshotCoords && (boundsFilter || nearFilter)) {
        const wb = app ? await getWindowBounds(app, windowIndex ?? 1) : null;
        const scale = wb ? wb.width / 1280 : getScreenshotScale(await getAllDisplayBounds());
        const offsetX = wb ? wb.x : 0;
        const offsetY = wb ? wb.y : 0;
        if (boundsFilter) {
          boundsFilter = {
            x: Math.round(offsetX + boundsFilter.x * scale),
            y: Math.round(offsetY + boundsFilter.y * scale),
            width: Math.round(boundsFilter.width * scale),
            height: Math.round(boundsFilter.height * scale),
          };
        }
        if (nearFilter) {
          nearFilter = {
            x: Math.round(offsetX + nearFilter.x * scale),
            y: Math.round(offsetY + nearFilter.y * scale),
            ...(nearFilter.radius !== undefined ? { radius: Math.round(nearFilter.radius * scale) } : {}),
          };
        }
      }

      // nearText: resolve anchor element to coordinates, use as near filter
      if (nearText) {
        const anchorScript = buildAXFindScript({
          processLine: buildAXProcessLine(app),
          text: nearText,
          exact: nearTextExact,
          window: windowIndex,
          mode: "click",
        });
        const anchorResult = await axRetryLoop(anchorScript, "read_ui nearText", { text: nearText, app, retryTimeout });
        if ("error" in anchorResult) {
          return errorResult(`nearText element "${nearText}" not found — cannot resolve anchor coordinates for near-based filtering.`);
        }
        const anchorLines = anchorResult.output.split("\n");
        const anchorCx = parseFloat(anchorLines[2]);
        const anchorCy = parseFloat(anchorLines[3]);
        if (isNaN(anchorCx) || isNaN(anchorCy)) {
          return errorResult(`nearText element "${nearText}" found but coordinates missing.`);
        }
        nearFilter = { x: anchorCx, y: anchorCy };
      }

      // List top-level groups mode — incompatible with element filters
      if (groupScope === "list" && (textFilter || roleFilter || rolesFilter || regexMatch)) {
        return errorResult("group:'list' discovers available groups — cannot be combined with text/role/roles/regex filters. Use a specific group name (e.g. group:'toolbar 1') to filter within a group.");
      }
      if (groupScope === "list") {
        const winIdx = windowIndex ?? 1;
        const listScript = `tell application "System Events"
${buildAXProcessLine(app)}
set w to window ${winIdx}
set topEls to UI elements of w
set output to ""
set dlm to ASCII character 9
set lb to ASCII character 10
repeat with el in topEls
try
set r to role of el as string
set d to description of el as string
set n to count of UI elements of el
set p to position of el
set s to size of el
-- Get first text sample from children
set sample to ""
try
set kids to entire contents of el
repeat with k in kids
try
set kr to role of k
if kr is "AXStaticText" then
set kv to value of k
if kv is not missing value and (length of kv) > 0 then
if (length of sample) is 0 then
if (length of kv) > 40 then
set sample to text 1 thru 40 of kv & "..."
else
set sample to kv
end if
end if
end if
end if
end try
if (length of sample) > 0 then exit repeat
end repeat
end try
set output to output & r & dlm & d & dlm & (n as string) & dlm & (item 1 of p as string) & "," & (item 2 of p as string) & dlm & (item 1 of s as string) & "x" & (item 2 of s as string) & dlm & sample & lb
end try
end repeat
return output
end tell
end tell`;
        const listResult = await execCommand("/usr/bin/osascript", ["-e", listScript], { timeout: 15000 });
        if (listResult.exitCode !== 0) {
          return errorResult(`Failed: ${listResult.stderr}`);
        }
        const groups = listResult.stdout.trimEnd().split("\n").filter(l => l.length > 0).map(line => {
          const [role, desc, children, pos, size, sample] = line.split("\t");
          const g: Record<string, string | number> = { role, children: parseInt(children, 10) || 0, position: pos, size };
          if (desc && desc !== "missing value") g.description = desc;
          if (sample) g.sampleText = sample;
          return g;
        });
        return textResult(JSON.stringify({ groups, total: groups.length, hint: "Use 'sidebar', 'content', 'toolbar' shortcuts, or an AX role like 'scroll area 1' as group param" }, null, 2));
      }

      // Fast path: focused element only
      if (focusedOnly) {
        const focScript = `tell application "System Events"
${buildAXProcessLine(app)}
set appName to name
set w to window ${windowIndex ?? 1}
set focEl to value of attribute "AXFocusedUIElement"
if focEl is missing value then return "NOFOCUS"
set dlm to ASCII character 9
set r to role of focEl as string
set el to focEl
set elText to ""
${axTextExtractAS}
-- Generic fallback for roles not in axTextExtractAS (AXScrollArea, AXCell, etc.)
if elText is "" or elText is missing value then
try
set elText to title of el as string
end try
end if
if elText is "" or elText is missing value then
try
set elText to description of el as string
end try
end if
set posStr to ""
try
set p to position of focEl
set s to size of focEl
set posStr to dlm & (item 1 of p as string) & dlm & (item 2 of p as string) & dlm & (item 1 of s as string) & dlm & (item 2 of s as string)
end try
set elEnabled to "1"
try
if not (enabled of focEl) then set elEnabled to "0"
end try
set elVal to ""
try
set elVal to (value of focEl) as string
end try
return appName & dlm & r & dlm & elText & posStr & dlm & elEnabled & dlm & elVal
end tell
end tell`;
        const focResult = await execCommand("/usr/bin/osascript", ["-e", focScript], { timeout: 5000 });
        if (focResult.exitCode !== 0 || focResult.stdout.trim() === "NOFOCUS") {
          const extra = await afterAction(undefined, screenshot);
          return textResult(JSON.stringify({ app: app || "frontmost", focused: null }), ...extra);
        }
        // Format: appName\trole\ttext[\tx\ty\tw\th]\tenabled\tvalue
        // With coords: 9 parts (enabled at 7, value at 8)
        // Without coords: 5 parts (enabled at 3, value at 4)
        const parts = focResult.stdout.trimEnd().split("\t");
        const info: Record<string, unknown> = { app: parts[0], role: parts[1], text: parts[2] };
        const hasCoords = parts.length >= 7;
        if (hasCoords) {
          info.x = parseInt(parts[3], 10); info.y = parseInt(parts[4], 10);
          info.width = parseInt(parts[5], 10); info.height = parseInt(parts[6], 10);
          info.cx = info.x as number + Math.round((info.width as number) / 2);
          info.cy = info.y as number + Math.round((info.height as number) / 2);
        }
        const enabledIdx = hasCoords ? 7 : 3;
        const valIdx = hasCoords ? 8 : 4;
        if (parts[enabledIdx] === "0") info.enabled = false;
        const rawVal = parts[valIdx];
        if (rawVal !== undefined && rawVal !== "") {
          const role = parts[1];
          if (["AXCheckBox", "AXRadioButton", "AXDisclosureTriangle", "AXTab"].includes(role)) {
            info.checked = rawVal === "1";
          } else {
            info.value = rawVal;
          }
        }
        // Parallelize: screenshot + optional window bounds for windowRelative (both read-only)
        const [extra, wb] = await Promise.all([
          afterAction(undefined, screenshot),
          windowRelative && hasCoords ? getWindowBounds(app, windowIndex ?? 1) : Promise.resolve(null),
        ]);
        if (wb && hasCoords) {
          info.x = (info.x as number) - wb.x;
          info.y = (info.y as number) - wb.y;
          info.cx = (info.x as number) + Math.round((info.width as number) / 2);
          info.cy = (info.y as number) + Math.round((info.height as number) / 2);
        }
        return textResult(JSON.stringify({ focused: info }), ...extra);
      }

      // Determine which process to target
      const processName = app || "";

      // Use AppleScript with `entire contents` — much faster than JXA per-element IPC
      // Each element gets position (x,y) and size (w,h) appended as tab-delimited fields
      const winIdx = windowIndex ?? 1;
      // Help text (tooltip) reading code — injected when includeHelp:true
      const helpAS = includeHelp
        ? `set helpH to ""\ntry\nset helpH to help of el as string\nend try\nif helpH is not missing value and helpH is not "" and helpH does not contain (ASCII character 10) then\nset helpH to dlm & "H:" & helpH\nelse\nset helpH to ""\nend if\nset output to output & line_ & posStr & enStr & helpH & lb`
        : `set output to output & line_ & posStr & enStr & lb`;
      const script = `tell application "System Events"
${buildAXProcessLine(app)}
set appName to name
set wTitle to ""
try
set wTitle to name of window ${winIdx}
end try
set w to window ${winIdx}
-- Detect sheets (e.g. "Save Password?" in Safari)
set sheetInfo to ""
try
set sheetList to every sheet of w
if (count of sheetList) > 0 then
set sheetInfo to "sheet"
try
set sheetBtns to ""
set sheetTxts to ""
repeat with sh in sheetList
set bList to every button of sh
repeat with b in bList
set bt to ""
try
set bt to title of b
end try
if bt is not missing value and bt is not "" then
set sheetBtns to sheetBtns & bt & ", "
end if
end repeat
set tList to every static text of sh
repeat with t in tList
set tv to ""
try
set tv to value of t
end try
if tv is not missing value and tv is not "" then
set sheetTxts to sheetTxts & tv & " "
end if
end repeat
end repeat
if (length of sheetBtns) > 0 then
set sheetInfo to sheetInfo & ":" & sheetBtns
end if
if (length of sheetTxts) > 0 then
set sheetInfo to sheetInfo & "|" & sheetTxts
end if
end try
end if
end try
-- Detect dialog (AXDialog subrole — modal windows like permission prompts, alerts)
set dialogInfo to ""
try
set subR to subrole of w as string
if subR is "AXDialog" then
set dialogInfo to "dialog"
try
set dBtns to ""
set bList to every button of w
repeat with b in bList
set bt to ""
try
set bt to title of b
end try
if bt is not missing value and bt is not "" then
set dBtns to dBtns & bt & ", "
end if
end repeat
if (length of dBtns) > 0 then set dialogInfo to dialogInfo & ":" & dBtns
end try
try
set dTexts to ""
set tList to every static text of w
repeat with t in tList
set tv to ""
try
set tv to value of t
end try
if tv is not missing value and tv is not "" then
set dTexts to dTexts & tv & " "
end if
end repeat
if (length of dTexts) > 0 then set dialogInfo to dialogInfo & "|" & dTexts
end try
end if
end try
-- Detect focused element
set focusInfo to ""
try
set focEl to value of attribute "AXFocusedUIElement"
if focEl is not missing value then
set focR to role of focEl as string
set focT to ""
try
set focT to title of focEl as string
end try
if focT is "" or focT is missing value then
try
-- Skip value for roles where it is binary state (0/1), not text
if focR is not "AXCheckBox" and focR is not "AXRadioButton" and focR is not "AXDisclosureTriangle" and focR is not "AXTab" then
set focT to value of focEl as string
end if
end try
end if
if focT is "" or focT is missing value then
try
set focT to description of focEl as string
end try
end if
set focPosStr to ""
try
set fp to position of focEl
set fs to size of focEl
set focPosStr to "@" & (item 1 of fp as string) & "," & (item 2 of fp as string) & "," & (item 1 of fs as string) & "," & (item 2 of fs as string)
end try
if focT is not missing value and (length of (focT as string)) > 0 then
set focInfo to focR & ":" & focT & focPosStr
else
set focInfo to focR & focPosStr
end if
end if
end try
${groupScope ? `set allEls to entire contents of ${resolveGroupPath(groupScope)}` : "set allEls to entire contents of w"}
set elCount to count of allEls
set output to ""
set lb to ASCII character 10
set dlm to ASCII character 9
repeat with el in allEls
try
set r to role of el
set posStr to ""
set line_ to ""
if r is "AXStaticText" then
set v to value of el
if v is not missing value and (length of v) > 0 then
set line_ to "T" & dlm & v
end if
else if r is "AXButton" then
set t to ""
try
set t to title of el
end try
${asTitleFallback}
if t is not missing value and (length of (t as string)) > 0 then
set line_ to "B" & dlm & (t as string)
end if
else if r is "AXCheckBox" then
set t to title of el
${asTitleFallback}
if t is not missing value and (length of (t as string)) > 0 then
set v to value of el
set line_ to "C" & dlm & (t as string) & dlm & (v as string)
end if
else if r is "AXTextField" or r is "AXTextArea" or r is "AXSearchField" then
set v to value of el
set ph to ""
try
set ph to value of attribute "AXPlaceholderValue" of el as string
end try
set lbl to ""
try
set lbl to description of el as string
end try
if v is not missing value then
set suffix to ""
if ph is not missing value and ph is not "" then set suffix to dlm & ph
if lbl is not missing value and lbl is not "" then set suffix to suffix & dlm & "L:" & lbl
set line_ to "I" & dlm & v & suffix
end if
else if r is "AXPopUpButton" or r is "AXComboBox" then
set v to value of el
if v is not missing value and (length of (v as string)) > 0 then
set opts to ""
try
set mItems to every menu item of menu 1 of el
repeat with mi in mItems
set mt to ""
try
set mt to title of mi as string
end try
if mt is not missing value and mt is not "" then
if opts is "" then
set opts to mt
else
set opts to opts & "|" & mt
end if
end if
end repeat
end try
if opts is not "" then
set line_ to "P" & dlm & (v as string) & dlm & "O:" & opts
else
set line_ to "P" & dlm & (v as string)
end if
end if
else if r is "AXSlider" then
set v to value of el
if v is not missing value then
set mn to ""
set mx to ""
try
set mn to value of attribute "AXMinValue" of el as string
end try
try
set mx to value of attribute "AXMaxValue" of el as string
end try
if mn is not "" and mx is not "" then
set line_ to "S" & dlm & (v as string) & dlm & mn & dlm & mx
else
set line_ to "S" & dlm & (v as string)
end if
end if
else if r is "AXRadioButton" then
set t to title of el
${asTitleFallback}
if t is not missing value and (length of (t as string)) > 0 then
set v to value of el
set line_ to "R" & dlm & (t as string) & dlm & (v as string)
end if
else if r is "AXImage" then
set t to ""
try
set t to title of el
end try
${asTitleFallback}
if t is not missing value and (length of (t as string)) > 0 then
set line_ to "G" & dlm & (t as string)
end if
else if r is "AXMenuButton" then
set t to ""
try
set t to title of el
end try
${asTitleFallback}
if t is not missing value and (length of (t as string)) > 0 then
set line_ to "M" & dlm & (t as string)
end if
else if r is "AXLink" then
set t to ""
try
set t to title of el
end try
${asTitleFallback}
if t is missing value or (length of (t as string)) is 0 then
try
set t to value of el
end try
end if
if t is not missing value and (length of (t as string)) > 0 then
set line_ to "L" & dlm & (t as string)
end if
else if r is "AXProgressIndicator" then
set v to ""
try
set v to value of el as string
end try
set d to ""
try
set d to description of el as string
end try
set t to ""
if d is not missing value and d is not "" then set t to d
if t is "" and v is not missing value then set t to "progress:" & v
if t is not "" then
set line_ to "W" & dlm & t
end if
else if r is "AXDisclosureTriangle" then
set t to ""
try
set t to title of el
end try
${asTitleFallback}
if t is not missing value and (length of (t as string)) > 0 then
set v to value of el
set line_ to "D" & dlm & (t as string) & dlm & (v as string)
end if
else if r is "AXTab" then
set t to ""
try
set t to title of el
end try
${asTitleFallback}
if t is not missing value and (length of (t as string)) > 0 then
set v to "0"
try
set v to value of el as string
end try
set line_ to "A" & dlm & (t as string) & dlm & v
end if
else if r is "AXStepper" then
set t to ""
try
set t to title of el
end try
${asTitleFallback}
set v to ""
try
set v to value of el as string
end try
set minV to ""
set maxV to ""
try
set minV to (minimum value of el) as string
end try
try
set maxV to (maximum value of el) as string
end try
if t is not missing value and (length of (t as string)) > 0 then
set line_ to "X" & dlm & (t as string) & dlm & v & dlm & minV & dlm & maxV
else if v is not missing value and v is not "" then
set line_ to "X" & dlm & ("stepper:" & v) & dlm & v & dlm & minV & dlm & maxV
end if
end if
if (length of line_) > 0 then
-- Check enabled state for interactive elements (not text/image)
set enStr to ""
if r is not "AXStaticText" and r is not "AXImage" then
try
if not (enabled of el) then set enStr to dlm & "D"
end try
end if
try
set p to position of el
set s to size of el
set posStr to dlm & (item 1 of p as string) & dlm & (item 2 of p as string) & dlm & (item 1 of s as string) & dlm & (item 2 of s as string)
end try
${helpAS}
end if
end try
end repeat
return appName & dlm & wTitle & dlm & (elCount as string) & dlm & sheetInfo & dlm & focusInfo & dlm & dialogInfo & lb & output
end tell
end tell`;

      const deadline = retryTimeout ? Date.now() + retryTimeout : 0;
      let result: { stdout: string; stderr: string; exitCode: number };
      let lines: string[];
      while (true) {
        result = await execCommand("/usr/bin/osascript", ["-e", script], {
          timeout: 15000,
        });
        if (result.exitCode !== 0) {
          if (deadline && Date.now() < deadline) { await new Promise(r => setTimeout(r, 500)); continue; }
          return errorResult(`read_ui failed: ${result.stderr}`);
        }
        lines = result.stdout.trimEnd().split("\n");
        // Retry if no elements found and timeout is set (app still loading)
        if (lines.length <= 1 && deadline && Date.now() < deadline) {
          await new Promise(r => setTimeout(r, 500));
          continue;
        }
        break;
      }
      if (lines.length === 0) {
        return errorResult("No UI elements found");
      }

      const headerParts = lines[0].split("\t");
      const appName = headerParts[0] || processName;
      const windowTitleHeader = headerParts[1] || "";
      const totalAXElements = parseInt(headerParts[2] || "0", 10);
      const sheetInfo = headerParts[3] || "";
      const focusInfo = headerParts[4] || "";
      const dialogInfo = headerParts[5] || "";
      // Parse focused element position from "@x,y,w,h" suffix
      let focusPos: { x: number; y: number; w: number; h: number } | undefined;
      const atIdx = focusInfo.indexOf("@");
      if (atIdx > 0) {
        const coords = focusInfo.slice(atIdx + 1).split(",").map(Number);
        if (coords.length === 4 && coords.every(n => !isNaN(n))) {
          focusPos = { x: coords[0], y: coords[1], w: coords[2], h: coords[3] };
        }
      }

      type UIElement = {
        type: string; text: string; checked?: boolean;
        placeholder?: string; label?: string;
        options?: string[];
        min?: number; max?: number;
        x?: number; y?: number; width?: number; height?: number;
        cx?: number; cy?: number;
        enabled?: boolean;
        focused?: boolean;
        help?: string;
      };
      const roleMap: Record<string, string> = {
        T: "text", B: "button", C: "checkbox", I: "input",
        P: "popup", S: "slider", R: "radio", G: "image", M: "menu", L: "link", W: "progress", D: "disclosure", A: "tab", X: "stepper",
      };

      // Parse AX output lines into UIElement objects (inner helper, reused for collectAll)
      function parseElementLines(rawLines: string[], fp?: typeof focusPos): UIElement[] {
        const elems: UIElement[] = [];
        for (let i = 1; i < rawLines.length; i++) {
          const parts = rawLines[i].split("\t");
          if (parts.length < 2) continue;
          const code = parts[0];
          const type = roleMap[code] || code;
          const text = parts[1];
          const el: UIElement = { type, text };
          const hasChecked = code === "C" || code === "R" || code === "D" || code === "A";
          if (hasChecked && parts.length >= 3) {
            el.checked = parts[2] === "1";
          }
          let extraFields = 0;
          if (code === "I") {
            let idx = 2;
            if (parts.length > idx && parts[idx] !== "" && !/^-?\d+$/.test(parts[idx]) && !parts[idx].startsWith("L:")) {
              el.placeholder = parts[idx];
              extraFields++;
              idx++;
            }
            if (parts.length > idx && parts[idx].startsWith("L:")) {
              el.label = parts[idx].slice(2);
              extraFields++;
            }
          }
          if (code === "P") {
            const idx = 2;
            if (parts.length > idx && parts[idx].startsWith("O:")) {
              el.options = parts[idx].slice(2).split("|");
              extraFields++;
            }
          }
          if (code === "S") {
            // Slider: S, value, [min, max], x, y, w, h [,D]
            const nonDParts = parts.filter(p => p !== "D").length;
            if (nonDParts >= 8) {
              el.min = parseFloat(parts[2]);
              el.max = parseFloat(parts[3]);
              extraFields = 2;
            }
          }
          if (code === "X") {
            // Stepper: X, label, value, min, max, x, y, w, h [,D]
            const stepValue = parts[2] || "";
            const stepMin = parseFloat(parts[3] || "");
            const stepMax = parseFloat(parts[4] || "");
            if (!isNaN(stepMin)) el.min = stepMin;
            if (!isNaN(stepMax)) el.max = stepMax;
            if (stepValue) el.text = stepValue ? `${el.text} (${stepValue})` : el.text;
            extraFields = 3; // skip value, min, max before coords
          }
          const coordStart = (hasChecked ? 3 : 2) + extraFields;
          if (parts.length >= coordStart + 4) {
            el.x = parseInt(parts[coordStart], 10);
            el.y = parseInt(parts[coordStart + 1], 10);
            el.width = parseInt(parts[coordStart + 2], 10);
            el.height = parseInt(parts[coordStart + 3], 10);
            el.cx = el.x + Math.round(el.width / 2);
            el.cy = el.y + Math.round(el.height / 2);
          }
          const disabledIdx = coordStart + (parts.length >= coordStart + 4 ? 4 : 0);
          if (parts[disabledIdx] === "D") el.enabled = false;
          // Look for help text (H: prefix) appended after disabled flag
          for (let pi = disabledIdx; pi < parts.length; pi++) {
            if (parts[pi]?.startsWith("H:")) { el.help = parts[pi].slice(2); break; }
          }
          if (fp && el.x === fp.x && el.y === fp.y && el.width === fp.w && el.height === fp.h) {
            el.focused = true;
          }
          elems.push(el);
        }
        return elems;
      }

      const elements: UIElement[] = parseElementLines(lines, focusPos);

      // collectAll: scroll window and merge unique elements across all scroll positions
      let collectAllStepsUsed = 0;
      if (collectAll && app) {
        const wb = await getWindowBounds(app, windowIndex ?? 1);
        if (wb) {
          const scrollCx = Math.round(wb.x + wb.width / 2);
          const scrollCy = Math.round(wb.y + wb.height / 2);
          const lineAmt = collectAllStep ?? 5;
          const maxSteps = collectAllMaxSteps ?? 20;
          // Build seen set from initial elements (type+text key)
          const seen = new Set<string>(elements.map(e => `${e.type}\x00${e.text}`));
          for (let step = 0; step < maxSteps; step++) {
            // Scroll down
            await execCommand("cliclick", [`m:${scrollCx},${scrollCy}`]);
            const scrollScr = `ObjC.import('CoreGraphics');var ev=$.CGEventCreateScrollWheelEvent(null,1,2,${-lineAmt},0);$.CGEventPost($.kCGHIDEventTap,ev);`;
            await execCommand("/usr/bin/osascript", ["-l", "JavaScript", "-e", scrollScr], { timeout: 3000 });
            await new Promise(r => setTimeout(r, 200));
            // Re-run the AX script
            const stepResult = await execCommand("/usr/bin/osascript", ["-e", script], { timeout: 15000 });
            if (stepResult.exitCode !== 0) break;
            const stepLines = stepResult.stdout.trimEnd().split("\n");
            const stepElems = parseElementLines(stepLines);
            let newCount = 0;
            for (const el of stepElems) {
              const key = `${el.type}\x00${el.text}`;
              if (!seen.has(key)) {
                seen.add(key);
                elements.push(el);
                newCount++;
              }
            }
            collectAllStepsUsed = step + 1;
            if (newCount === 0) break; // No new elements found — reached end of list
          }
        }
      }

      // Apply filters
      let filtered = elements;
      if (roleFilter) {
        const r = roleFilter.toLowerCase();
        filtered = filtered.filter((e) => e.type === r);
      }
      if (rolesFilter && rolesFilter.length > 0) {
        const roleSet = new Set(rolesFilter.map(r => r.toLowerCase()));
        filtered = filtered.filter((e) => roleSet.has(e.type));
      }
      if (interactiveOnly) {
        const interactive = new Set(["button", "input", "checkbox", "popup", "slider", "radio", "menu", "link", "disclosure", "tab", "stepper"]);
        filtered = filtered.filter((e) => interactive.has(e.type));
      }
      if (textFilter) {
        if (regexMatch) {
          try {
            const re = new RegExp(textFilter, "i");
            filtered = filtered.filter((e) =>
              re.test(e.text) || re.test(e.placeholder || "") || re.test(e.label || "") || re.test(e.help || "")
            );
          } catch {
            return errorResult(`Invalid regex: ${textFilter}`);
          }
        } else {
          const lower = textFilter.toLowerCase();
          filtered = filtered.filter((e) => {
            const t = e.text.toLowerCase();
            const p = e.placeholder?.toLowerCase() || "";
            const l = e.label?.toLowerCase() || "";
            const h = e.help?.toLowerCase() || "";
            return exactMatch
              ? (t === lower || p === lower || l === lower || h === lower)
              : (t.includes(lower) || p.includes(lower) || l.includes(lower) || h.includes(lower));
          });
        }
      }

      // Filter by checked state (for checkboxes, radios, disclosures)
      if (checkedFilter !== undefined) {
        filtered = filtered.filter((e) => e.checked === checkedFilter);
      }
      // Filter by enabled state
      if (enabledFilter !== undefined) {
        filtered = filtered.filter((e) =>
          enabledFilter ? e.enabled !== false : e.enabled === false
        );
      }

      // Filter by value content
      if (valueFilter) {
        const vLower = valueFilter.toLowerCase();
        filtered = filtered.filter((e) => {
          // For inputs and popups, text IS the value
          if (e.type === "input" || e.type === "popup" || e.type === "slider") {
            return valueFilterRe ? valueFilterRe.test(e.text) : e.text.toLowerCase().includes(vLower);
          }
          // For checkboxes/radios/disclosures/tabs, match "1"/"0" or "true"/"false" (regex not applied here)
          if (e.type === "checkbox" || e.type === "radio" || e.type === "disclosure" || e.type === "tab") {
            const cStr = e.checked ? "1" : "0";
            const cBool = e.checked ? "true" : "false";
            return cStr === vLower || cBool === vLower;
          }
          return false;
        });
      }
      // Filter by bounding rectangle
      if (boundsFilter) {
        const bx = boundsFilter.x, by = boundsFilter.y;
        const bx2 = bx + boundsFilter.width, by2 = by + boundsFilter.height;
        filtered = filtered.filter((e) => {
          if (e.cx === undefined || e.cy === undefined) return false;
          return e.cx >= bx && e.cx <= bx2 && e.cy >= by && e.cy <= by2;
        });
      }

      // Filter by minimum size (removes hidden/decorative zero-size elements)
      if (minWidth !== undefined) {
        filtered = filtered.filter((e) => (e.width ?? 0) >= minWidth!);
      }
      if (minHeight !== undefined) {
        filtered = filtered.filter((e) => (e.height ?? 0) >= minHeight!);
      }

      // Filter by proximity to a point and sort by distance
      if (nearFilter) {
        const nx = nearFilter.x, ny = nearFilter.y;
        const maxDist = nearFilter.radius ?? 200;
        const withDist = filtered
          .filter(e => e.cx !== undefined && e.cy !== undefined)
          .map(e => ({ el: e, dist: Math.sqrt((e.cx! - nx) ** 2 + (e.cy! - ny) ** 2) }))
          .filter(d => d.dist <= maxDist)
          .sort((a, b) => a.dist - b.dist);
        filtered = withDist.map(d => d.el);
      }

      // Sort by visual position if requested
      if (sort) {
        filtered.sort((a, b) => {
          const ay = a.y ?? 0, by = b.y ?? 0;
          const ax = a.x ?? 0, bx = b.x ?? 0;
          if (sort === "position") {
            // Top-to-bottom, then left-to-right (row order)
            return ay !== by ? ay - by : ax - bx;
          }
          // position-x: left-to-right, then top-to-bottom (column order)
          return ax !== bx ? ax - bx : ay - by;
        });
      }

      const totalBeforePaging = filtered.length;
      if (offset && offset > 0) {
        filtered = filtered.slice(offset);
      }
      let truncated = false;
      if (maxResults && filtered.length > maxResults) {
        truncated = true;
        filtered = filtered.slice(0, maxResults);
      }
      // Parallelize: afterAction + optional getWindowBounds (both independent reads)
      const [extra, wb] = await Promise.all([
        afterAction(undefined, screenshot),
        windowRelative ? getWindowBounds(app, windowIndex ?? 1) : Promise.resolve(null),
      ]);
      // Convert to window-relative coordinates if requested
      if (windowRelative && wb) {
        for (const el of filtered) {
          if (el.x !== undefined) { el.x -= wb.x; el.cx = el.x + Math.round((el.width || 0) / 2); }
          if (el.y !== undefined) { el.y -= wb.y; el.cy = el.y + Math.round((el.height || 0) / 2); }
        }
      }

      // Count-only mode: return role counts instead of element list
      if (countOnly) {
        const counts: Record<string, number> = {};
        for (const el of filtered) {
          counts[el.type] = (counts[el.type] || 0) + 1;
        }
        return textResult(JSON.stringify({ app: appName, counts, total: filtered.length }), ...extra);
      }
      // Compact mode: convert elements to short strings
      const outputElements: unknown = compact
        ? filtered.map(el => {
            let s = `${el.type}:${el.text}`;
            if (el.checked !== undefined) s += el.checked ? "[x]" : "[ ]";
            if (el.x !== undefined) s += `@${el.x},${el.y},${el.width},${el.height}`;
            if (el.placeholder) s += `(${el.placeholder})`;
            if (el.label) s += `[${el.label}]`;
            if (el.options) s += `{${el.options.join("|")}}`;
            if (el.min !== undefined) s += `[${el.min}-${el.max}]`;
            if (el.enabled === false) s += " DISABLED";
            if (el.focused) s += " *FOCUSED*";
            return s;
          })
        : filtered;
      const output: Record<string, unknown> = {
        app: appName,
        window: windowTitleHeader || undefined,
        elements: outputElements,
        total: filtered.length,
        axElements: totalAXElements,
      };
      if (offset || truncated) output.totalMatched = totalBeforePaging;
      if (offset) output.offset = offset;
      if (truncated) output.truncated = true;
      if (collectAllStepsUsed > 0) output.collectAllScrollSteps = collectAllStepsUsed;
      if (sheetInfo) {
        // Parse sheet info: "sheet:Button1, Button2, |message text" or "sheet:Button1, " or just "sheet"
        const sheetParts = sheetInfo.split(":");
        const buttonAndText = sheetParts[1] || "";
        const pipeIdx = buttonAndText.indexOf("|");
        const buttonsStr = pipeIdx >= 0 ? buttonAndText.slice(0, pipeIdx) : buttonAndText;
        const sheetMsg = pipeIdx >= 0 ? buttonAndText.slice(pipeIdx + 1).trim() : "";
        const buttons = buttonsStr.split(", ").filter(b => b.length > 0);
        output.sheet = { detected: true, buttons, ...(sheetMsg ? { message: sheetMsg } : {}) };
      }
      if (focusInfo) {
        // focusInfo format: "AXRole:text@x,y,w,h" or "AXRole@x,y,w,h" or just "AXRole"
        const cleanFocus = atIdx > 0 ? focusInfo.slice(0, atIdx) : focusInfo;
        const colonIdx = cleanFocus.indexOf(":");
        if (colonIdx > 0) {
          output.focused = { role: cleanFocus.slice(0, colonIdx), text: cleanFocus.slice(colonIdx + 1) };
        } else {
          output.focused = { role: cleanFocus };
        }
      }
      if (dialogInfo) {
        // Parse dialog info: "dialog:Button1, Button2, |Message text" or just "dialog"
        const pipeIdx = dialogInfo.indexOf("|");
        const buttonPart = pipeIdx > 0 ? dialogInfo.slice(0, pipeIdx) : dialogInfo;
        const textPart = pipeIdx > 0 ? dialogInfo.slice(pipeIdx + 1).trim() : "";
        const colonIdx2 = buttonPart.indexOf(":");
        const dButtons = colonIdx2 > 0 ? buttonPart.slice(colonIdx2 + 1).split(", ").filter(b => b.length > 0) : [];
        output.dialog = { detected: true, buttons: dButtons, ...(textPart ? { message: textPart } : {}) };
      }
      if (roleFilter || rolesFilter || textFilter || checkedFilter !== undefined || enabledFilter !== undefined || valueFilter || boundsFilter || nearFilter || interactiveOnly) output.totalUnfiltered = elements.length;

      // Hint when filters yield no results — helps diagnose why
      if (filtered.length === 0) {
        const hasFilters = !!(roleFilter || rolesFilter || textFilter || checkedFilter !== undefined || enabledFilter !== undefined || valueFilter || interactiveOnly);
        if (elements.length === 0) {
          output.hint = "AX tree returned no elements — app may use custom rendering (Electron, game engine, etc.). Try screen_parse for visual detection.";
        } else if (hasFilters) {
          if ((roleFilter || rolesFilter) && !textFilter) {
            // Show available roles when role filter returned nothing
            const roleCounts: Record<string, number> = {};
            for (const el of elements.slice(0, 100)) roleCounts[el.type] = (roleCounts[el.type] || 0) + 1;
            const topRoles = Object.entries(roleCounts).sort((a, b) => b[1] - a[1]).slice(0, 6)
              .map(([r, n]) => `${r}(${n})`).join(", ");
            const roleDesc = roleFilter ? `"${roleFilter}"` : `[${rolesFilter!.join(", ")}]`;
            output.hint = `No ${roleDesc} elements found. Available roles: ${topRoles}`;
          } else if (textFilter) {
            // Show sample texts for the filtered role (or all roles if no role filter)
            const pool = roleFilter ? elements.filter(e => e.type === roleFilter)
              : rolesFilter ? elements.filter(e => (rolesFilter as string[]).includes(e.type))
              : elements;
            const seen = new Set<string>();
            const samples: string[] = [];
            for (const el of pool.slice(0, 80)) {
              const t = (el.text || el.placeholder || el.label || "").slice(0, 40);
              if (t && !seen.has(t)) { seen.add(t); samples.push(`"${t}"`); }
              if (samples.length >= 5) break;
            }
            const what = roleFilter ? `${roleFilter}s` : rolesFilter ? `[${rolesFilter.join(",")}] elements` : "elements";
            output.hint = samples.length > 0
              ? `No ${what} matching "${textFilter}". Available ${what}: ${samples.join(", ")}`
              : `No ${what} matching "${textFilter}" found (${elements.length} total elements, none with matching text).`;
          }
        }
      }

      const elapsed = Date.now() - t0;
      if (elapsed >= 500) output.elapsed = `${(elapsed / 1000).toFixed(1)}s`;

      // clickResult: click the Nth filtered element
      if (clickResultIdx !== undefined && filtered.length > 0) {
        const target = filtered[clickResultIdx];
        if (!target) {
          output.clickError = `Index ${clickResultIdx} out of range — only ${filtered.length} element${filtered.length === 1 ? "" : "s"} matched.`;
        } else if (target.cx === undefined || target.cy === undefined) {
          output.clickError = `Element at index ${clickResultIdx} has no coordinates — cannot click.`;
        } else {
          if (app) await activateApp(app);
          await execCommand("cliclick", [`c:${target.cx},${target.cy}`]);
          output.clicked = { text: target.text, role: target.type, cx: target.cx, cy: target.cy };
        }
      }

      // asTable: format filtered elements as a compact markdown table
      if (asTable) {
        const rows = filtered.map(el => {
          const pos = (el.cx !== undefined && el.cy !== undefined) ? `${el.cx},${el.cy}` : "";
          const stateParts: string[] = [];
          if (el.checked !== undefined) stateParts.push(el.checked ? "✓" : "✗");
          if (el.enabled === false) stateParts.push("disabled");
          const placeholderStr = el.placeholder ? `[${el.placeholder}]` : "";
          const displayText = el.text || el.label || placeholderStr || "";
          return [el.type, displayText.replace(/\|/g, "\\|"), pos, stateParts.join(" ")];
        });
        const header = "| Role | Text | cx,cy | State |";
        const sep    = "|------|------|-------|-------|";
        const dataRows = rows.map(r => `| ${r[0]} | ${r[1]} | ${r[2]} | ${r[3]} |`);
        let table = [header, sep, ...dataRows].join("\n");
        if (filtered.length === 0) table = "_No elements matched._";
        const meta: string[] = [];
        if (appName) meta.push(`app: ${appName}`);
        if (filtered.length > 0) meta.push(`${filtered.length} element${filtered.length === 1 ? "" : "s"}`);
        if (output.totalMatched !== undefined) meta.push(`of ${output.totalMatched} total`);
        const header2 = meta.length > 0 ? `**${meta.join(" · ")}**\n\n` : "";
        return textResult(header2 + table, ...extra);
      }

      return textResult(JSON.stringify(output, null, 2), ...extra);
    }
  );
}
