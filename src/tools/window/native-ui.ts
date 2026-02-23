import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { execCommand } from "../../utils/exec.js";
import { afterAction } from "../../utils/capture.js";
import { resolveGroupPath, axRoleMap, buildAXProcessLine, axTextExtractAS, buildAXRoleFilter, buildAXFindScript, axRetryLoop } from "./ax-helpers.js";

export function registerNativeUITools(server: McpServer) {
  server.registerTool(
    "read_ui",
    {
      title: "Read UI Elements",
      description:
        "Read UI elements from a native macOS app via Accessibility API. Uses 'entire contents' for fast bulk traversal. " +
        "Returns labels (text), buttons, text fields (input), checkboxes, popups, sliders, radio buttons, images, links, progress indicators, and disclosure triangles — each with " +
        "screen coordinates (x, y, width, height) plus center (cx, cy) ready for click(). Coordinates are logical pixels. " +
        "Input fields include placeholder and label. Sliders include min/max range. Checkboxes/radios/disclosures show checked state. " +
        "Use 'role' filter to narrow results. Use 'text' filter for case-insensitive match (searches text, placeholder, and label). " +
        "Use 'sort' to order by visual position. Use 'group' to scope to toolbar/sidebar/content. " +
        "Detects open sheets/dialogs and focused element. Great for native app automation without screenshots.",
      inputSchema: z.object({
        app: z.string().optional().describe("App name (e.g. 'Finder', 'System Settings'). If omitted, uses frontmost app."),
        window: z.number().int().min(1).optional()
          .describe("Window index (1-based). Defaults to 1 (frontmost window). Use 2 for second window, etc."),
        role: z.string().optional()
          .describe("Filter by role: 'text', 'button', 'input', 'checkbox', 'popup', 'slider', 'radio', 'image', 'link', 'progress', 'disclosure' (expand/collapse triangles)"),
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
          .describe("Scope to a specific top-level UI group: 'toolbar', 'sidebar' (split group 1), 'content' (split group 2), or an AX role like 'scroll area'. Use 'list' to see available top-level groups. Reduces query time and output noise."),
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
        checked: z.boolean().optional()
          .describe("Filter checkboxes/radios/disclosures by checked state. true = only checked, false = only unchecked."),
        enabled: z.boolean().optional()
          .describe("Filter by enabled state. true = only enabled elements, false = only disabled elements. Useful for finding greyed-out controls."),
        valueFilter: z.string().optional()
          .describe("Filter elements by their value (case-insensitive substring). For inputs: text content. For popups: selected option. For sliders: current value. For checkboxes: '1' or '0'. Complements 'text' which filters by label/title."),
        focusedOnly: z.boolean().optional()
          .describe("If true, return ONLY the currently focused element. Much faster than full traversal — skips entire contents scan. Returns role, text, value, position, enabled state."),
        windowRelative: z.boolean().optional()
          .describe("If true, report element coordinates as window-relative (0,0 = top-left of window). Use these coords directly with click(windowRelative:true, app:'...')."),
      }),
    },
    async ({ app, window: windowIndex, role: roleFilter, text: textFilter, exact: exactMatch, regex: regexMatch, maxResults, offset, group: groupScope, timeout: retryTimeout, screenshot, interactiveOnly, sort, compact, countOnly, bounds: boundsFilter, near: nearFilter, checked: checkedFilter, enabled: enabledFilter, valueFilter, focusedOnly, windowRelative }) => {
      // Build AX scope reference for group parameter
      const buildScopeRef = resolveGroupPath;

      // List top-level groups mode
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
          return { content: [{ type: "text", text: `Failed: ${listResult.stderr}` }], isError: true };
        }
        const groups = listResult.stdout.trimEnd().split("\n").filter(l => l.length > 0).map(line => {
          const [role, desc, children, pos, size, sample] = line.split("\t");
          const g: Record<string, string | number> = { role, children: parseInt(children, 10) || 0, position: pos, size };
          if (desc && desc !== "missing value") g.description = desc;
          if (sample) g.sampleText = sample;
          return g;
        });
        return {
          content: [{ type: "text", text: JSON.stringify({ groups, total: groups.length, hint: "Use role as 'group' param (e.g. 'toolbar 1', 'split group 1')" }, null, 2) }],
        };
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
set elText to ""
try
set elText to value of focEl as string
end try
if elText is "" or elText is missing value then
try
set elText to title of focEl as string
end try
end if
if elText is "" or elText is missing value then
try
set elText to description of focEl as string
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
          return { content: [{ type: "text", text: JSON.stringify({ app: app || "frontmost", focused: null }) }, ...extra] };
        }
        const parts = focResult.stdout.trimEnd().split("\t");
        const info: Record<string, unknown> = { app: parts[0], role: parts[1], text: parts[2] };
        if (parts.length >= 7) {
          info.x = parseInt(parts[3], 10); info.y = parseInt(parts[4], 10);
          info.width = parseInt(parts[5], 10); info.height = parseInt(parts[6], 10);
          info.cx = info.x as number + Math.round((info.width as number) / 2);
          info.cy = info.y as number + Math.round((info.height as number) / 2);
        }
        if (parts.length >= 8 && parts[7] === "0") info.enabled = false;
        if (parts.length >= 9 && parts[8]) info.value = parts[8];
        const extra = await afterAction(undefined, screenshot);
        return { content: [{ type: "text", text: JSON.stringify({ focused: info }) }, ...extra] };
      }

      // Determine which process to target
      const processName = app || "";

      // Use AppleScript with `entire contents` — much faster than JXA per-element IPC
      // Each element gets position (x,y) and size (w,h) appended as tab-delimited fields
      const winIdx = windowIndex ?? 1;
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
end repeat
if (length of sheetBtns) > 0 then
set sheetInfo to sheetInfo & ":" & sheetBtns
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
set focT to value of focEl as string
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
${groupScope ? `set scopeTarget to ${buildScopeRef(groupScope)} of w
set allEls to entire contents of scopeTarget` : "set allEls to entire contents of w"}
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
if t is missing value or (length of (t as string)) is 0 then
try
set t to description of el
end try
end if
if t is not missing value and (length of (t as string)) > 0 then
set line_ to "B" & dlm & (t as string)
end if
else if r is "AXCheckBox" then
set t to title of el
if t is missing value or (length of (t as string)) is 0 then
try
set t to description of el
end try
end if
if t is not missing value and (length of (t as string)) > 0 then
set v to value of el
set line_ to "C" & dlm & (t as string) & dlm & (v as string)
end if
else if r is "AXTextField" or r is "AXTextArea" then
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
if t is missing value or (length of (t as string)) is 0 then
try
set t to description of el
end try
end if
if t is not missing value and (length of (t as string)) > 0 then
set v to value of el
set line_ to "R" & dlm & (t as string) & dlm & (v as string)
end if
else if r is "AXImage" then
set t to ""
try
set t to title of el
end try
if t is missing value or (length of (t as string)) is 0 then
try
set t to description of el
end try
end if
if t is not missing value and (length of (t as string)) > 0 then
set line_ to "G" & dlm & (t as string)
end if
else if r is "AXMenuButton" then
set t to ""
try
set t to title of el
end try
if t is missing value or (length of (t as string)) is 0 then
try
set t to description of el
end try
end if
if t is not missing value and (length of (t as string)) > 0 then
set line_ to "M" & dlm & (t as string)
end if
else if r is "AXLink" then
set t to ""
try
set t to title of el
end try
if t is missing value or (length of (t as string)) is 0 then
try
set t to description of el
end try
end if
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
if t is missing value or (length of (t as string)) is 0 then
try
set t to description of el
end try
end if
if t is not missing value and (length of (t as string)) > 0 then
set v to value of el
set line_ to "D" & dlm & (t as string) & dlm & (v as string)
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
set output to output & line_ & posStr & enStr & lb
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
          return {
            content: [{ type: "text", text: `read_ui failed: ${result.stderr}` }],
            isError: true,
          };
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
        return {
          content: [{ type: "text", text: "No UI elements found" }],
          isError: true,
        };
      }

      const headerParts = lines[0].split("\t");
      const appName = headerParts[0] || processName;
      const windowTitle = headerParts[1] || "";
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
      };
      const roleMap: Record<string, string> = {
        T: "text", B: "button", C: "checkbox", I: "input",
        P: "popup", S: "slider", R: "radio", G: "image", M: "menu", L: "link", W: "progress", D: "disclosure",
      };

      const elements: UIElement[] = [];
      for (let i = 1; i < lines.length; i++) {
        const parts = lines[i].split("\t");
        if (parts.length < 2) continue;
        const code = parts[0];
        const type = roleMap[code] || code;
        const text = parts[1];
        const el: UIElement = { type, text };
        // Checked value for checkboxes/radios (3rd field)
        const hasChecked = code === "C" || code === "R" || code === "D";
        if (hasChecked && parts.length >= 3) {
          el.checked = parts[2] === "1";
        }
        // Input fields: parse optional placeholder and L:label before coords
        let extraFields = 0;
        if (code === "I") {
          let idx = 2;
          // Placeholder: non-numeric, non-L: prefixed field
          if (parts.length > idx && parts[idx] !== "" && !/^-?\d+$/.test(parts[idx]) && !parts[idx].startsWith("L:")) {
            el.placeholder = parts[idx];
            extraFields++;
            idx++;
          }
          // Label: L: prefixed field
          if (parts.length > idx && parts[idx].startsWith("L:")) {
            el.label = parts[idx].slice(2);
            extraFields++;
          }
        }
        // Popup options: O: prefixed field
        if (code === "P") {
          const idx = 2;
          if (parts.length > idx && parts[idx].startsWith("O:")) {
            el.options = parts[idx].slice(2).split("|");
            extraFields++;
          }
        }
        // Slider min/max: present when >=8 fields (S, value, min, max, x, y, w, h [,D])
        if (code === "S") {
          const nonDParts = parts.filter(p => p !== "D").length;
          if (nonDParts >= 8) {
            el.min = parseFloat(parts[2]);
            el.max = parseFloat(parts[3]);
            extraFields = 2;
          }
        }
        // Coords are next 4 fields: x, y, w, h. Optional "D" flag for disabled after.
        const coordStart = (hasChecked ? 3 : 2) + extraFields;
        if (parts.length >= coordStart + 4) {
          el.x = parseInt(parts[coordStart], 10);
          el.y = parseInt(parts[coordStart + 1], 10);
          el.width = parseInt(parts[coordStart + 2], 10);
          el.height = parseInt(parts[coordStart + 3], 10);
          el.cx = el.x + Math.round(el.width / 2);
          el.cy = el.y + Math.round(el.height / 2);
        }
        // "D" flag means disabled (only for interactive elements)
        if (parts.includes("D")) el.enabled = false;
        // Mark element as focused if its position matches the focused element
        if (focusPos && el.x === focusPos.x && el.y === focusPos.y &&
            el.width === focusPos.w && el.height === focusPos.h) {
          el.focused = true;
        }
        elements.push(el);
      }

      // Apply filters
      let filtered = elements;
      if (roleFilter) {
        const r = roleFilter.toLowerCase();
        filtered = filtered.filter((e) => e.type === r);
      }
      if (interactiveOnly) {
        const interactive = new Set(["button", "input", "checkbox", "popup", "slider", "radio", "menu", "link", "disclosure"]);
        filtered = filtered.filter((e) => interactive.has(e.type));
      }
      if (textFilter) {
        if (regexMatch) {
          try {
            const re = new RegExp(textFilter, "i");
            filtered = filtered.filter((e) =>
              re.test(e.text) || re.test(e.placeholder || "") || re.test(e.label || "")
            );
          } catch {
            return {
              content: [{ type: "text", text: `Invalid regex: ${textFilter}` }],
              isError: true,
            };
          }
        } else {
          const lower = textFilter.toLowerCase();
          filtered = filtered.filter((e) => {
            const t = e.text.toLowerCase();
            const p = e.placeholder?.toLowerCase() || "";
            const l = e.label?.toLowerCase() || "";
            return exactMatch
              ? (t === lower || p === lower || l === lower)
              : (t.includes(lower) || p.includes(lower) || l.includes(lower));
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
            return e.text.toLowerCase().includes(vLower);
          }
          // For checkboxes/radios/disclosures, match "1"/"0" or "true"/"false"
          if (e.type === "checkbox" || e.type === "radio" || e.type === "disclosure") {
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
      // Convert to window-relative coordinates if requested
      if (windowRelative) {
        const processName2 = app || "frontmost";
        const winIdx2 = windowIndex ?? 1;
        const posScript = `tell application "System Events" to tell process ${JSON.stringify(processName2 === "frontmost" ? "" : processName2)} to get position of window ${winIdx2}`;
        const actualPosScript = app
          ? `tell application "System Events" to tell process ${JSON.stringify(app)} to get position of window ${winIdx2}`
          : `tell application "System Events"\nset fp to first application process whose frontmost is true\ntell fp\nreturn position of window ${winIdx2}\nend tell\nend tell`;
        const wr = await execCommand("/usr/bin/osascript", ["-e", actualPosScript], { timeout: 3000 });
        if (wr.exitCode === 0) {
          const nums = wr.stdout.match(/-?\d+/g)?.map(Number);
          if (nums && nums.length >= 2) {
            const wx = nums[0], wy = nums[1];
            for (const el of filtered) {
              if (el.x !== undefined) { el.x -= wx; el.cx = el.x + Math.round((el.width || 0) / 2); }
              if (el.y !== undefined) { el.y -= wy; el.cy = el.y + Math.round((el.height || 0) / 2); }
            }
          }
        }
      }

      // Count-only mode: return role counts instead of element list
      if (countOnly) {
        const counts: Record<string, number> = {};
        for (const el of filtered) {
          counts[el.type] = (counts[el.type] || 0) + 1;
        }
        const extra = await afterAction(undefined, screenshot);
        return {
          content: [{ type: "text", text: JSON.stringify({ app: appName, counts, total: filtered.length }) }, ...extra],
        };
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
        window: windowTitle || undefined,
        elements: outputElements,
        total: filtered.length,
        axElements: totalAXElements,
      };
      if (offset || truncated) output.totalMatched = totalBeforePaging;
      if (offset) output.offset = offset;
      if (truncated) output.truncated = true;
      if (sheetInfo) {
        // Parse sheet info: "sheet:Button1, Button2, " or just "sheet"
        const sheetParts = sheetInfo.split(":");
        const buttons = sheetParts[1] ? sheetParts[1].split(", ").filter(b => b.length > 0) : [];
        output.sheet = { detected: true, buttons };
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
      if (roleFilter || textFilter) output.totalUnfiltered = elements.length;

      const extra = await afterAction(undefined, screenshot);
      return {
        content: [{ type: "text", text: JSON.stringify(output, null, 2) }, ...extra],
      };
    }
  );

  server.registerTool(
    "ax_click",
    {
      title: "Click UI Element by Label",
      description:
        "Find a native macOS UI element by its label text and click its center. " +
        "Searches the Accessibility tree for buttons, text fields, checkboxes, popups, radio buttons, links, and static text. " +
        "For empty text fields, also matches placeholder and description. " +
        "Uses case-insensitive substring matching (use 'exact' for exact match). " +
        "Use modifiers for Cmd-click, Shift-click, etc. Use offsetX/offsetY to click relative to center. " +
        "Use 'verify' to re-check element state after clicking (checkbox toggle verification). " +
        "Use 'group' to scope search to toolbar/sidebar/content (faster for complex apps).",
      inputSchema: z.object({
        app: z.string().optional()
          .describe("App name (e.g. 'Finder', 'System Settings'). If omitted, uses frontmost app."),
        text: z.string()
          .describe("Text to search for (case-insensitive substring match on element label/value/description)"),
        exact: z.boolean().optional()
          .describe("If true, match text exactly (case-insensitive) instead of substring. Avoids matching 'Save As' when searching for 'Save'."),
        role: z.string().optional()
          .describe("Filter by role: 'button', 'checkbox', 'input', 'popup', 'slider', 'radio', 'text', 'image', 'menu'"),
        group: z.string().optional()
          .describe("Scope to UI group: 'toolbar', 'sidebar', 'content', or AX role like 'split group 1'. Use read_ui(group:'list') to discover groups."),
        window: z.number().int().min(1).optional()
          .describe("Window index (1-based). Defaults to 1 (frontmost). Use 2 for second window, etc. Match with read_ui(window:N) to target same window."),
        index: z.number().optional()
          .describe("0-based index when multiple elements match (default: 0, first match)"),
        modifiers: z.array(z.enum(["cmd", "ctrl", "alt", "shift", "fn"])).optional()
          .describe("Modifier keys to hold while clicking (e.g. ['cmd'] for Cmd-click, ['shift'] for Shift-click)"),
        doubleClick: z.boolean().optional()
          .describe("If true, double-click instead of single click"),
        rightClick: z.boolean().optional()
          .describe("If true, right-click (context menu) instead of single click"),
        tripleClick: z.boolean().optional()
          .describe("If true, triple-click (select entire line/paragraph in text editors)"),
        offsetX: z.number().optional()
          .describe("Horizontal offset from element center in pixels. Positive = right, negative = left."),
        offsetY: z.number().optional()
          .describe("Vertical offset from element center in pixels. Positive = down, negative = up."),
        timeout: z.number().optional()
          .describe("Auto-retry timeout in ms. If element not found, retries every 500ms until timeout. Useful for elements that appear after UI transitions."),
        scrollToVisible: z.boolean().optional()
          .describe("If true, perform AXScrollToVisible before clicking. Scrolls the parent scroll area to reveal off-screen elements. Essential for long lists in Finder, System Settings, etc."),
        verify: z.boolean().optional()
          .describe("If true, re-check the element after clicking and report its new state. Useful for verifying checkbox toggles, button presses."),
        count: z.number().int().min(1).max(20).optional()
          .describe("Click this many times with 100ms delay between clicks. Useful for stepper/increment buttons. Default: 1."),
        hoverOnly: z.boolean().optional()
          .describe("If true, move mouse to element center without clicking. Useful for hover menus, tooltips. Combine with wait+screenshot to capture hover state."),
        holdDuration: z.number().int().min(100).max(5000).optional()
          .describe("Hold mouse button for this many ms before releasing. Triggers long-press/force-click menus. Uses mousedown-wait-mouseup pattern."),
        waitEnabled: z.number().optional()
          .describe("If element is found but disabled, retry every 500ms up to this timeout (ms). Useful for buttons that become enabled after form completion."),
        wait: z.number().optional()
          .describe("Milliseconds to wait after clicking."),
        screenshot: z.boolean().optional()
          .describe("If true, capture a screenshot after the action."),
      }),
    },
    async ({ app, text, exact, role: roleFilter, group, window: windowIndex, index, modifiers, doubleClick, rightClick, tripleClick, offsetX, offsetY, scrollToVisible, verify, count: clickCount, hoverOnly, holdDuration, waitEnabled, timeout: retryTimeout, wait, screenshot }) => {
      const t0 = Date.now();
      const script = buildAXFindScript({
        processLine: buildAXProcessLine(app),
        text, roleFilter, index, mode: "click", group, window: windowIndex, exact,
      });

      const r = await axRetryLoop(script, "ax_click", { text, roleFilter, app, retryTimeout });
      if ("error" in r) {
        if (screenshot) {
          const errExtra = await afterAction(undefined, true);
          r.error.content.push(...errExtra as typeof r.error.content);
        }
        return r.error;
      }

      const lines = r.output.split("\n");
      if (lines[0] === "SKIPPED") {
        const count = parseInt(lines[1], 10);
        const samples = lines.slice(2).join("\n");
        return {
          content: [{
            type: "text",
            text: `index ${index} out of range — found ${count} matches for "${text}":\n${samples}`,
          }],
          isError: true,
        };
      }

      if (lines[0] !== "FOUND" || lines.length < 10) {
        return {
          content: [{ type: "text", text: `Unexpected response: ${r.output}` }],
          isError: true,
        };
      }

      const elText = lines[1];
      let cx = parseInt(lines[2], 10) + (offsetX ?? 0);
      let cy = parseInt(lines[3], 10) + (offsetY ?? 0);
      let ex = parseInt(lines[4], 10);
      let ey = parseInt(lines[5], 10);
      let ew = parseInt(lines[6], 10);
      let eh = parseInt(lines[7], 10);
      const axRole = lines[8];
      let elEnabled = lines[9] !== "0";

      // Wait for element to become enabled if requested
      if (!elEnabled && waitEnabled) {
        const enableDeadline = Date.now() + waitEnabled;
        while (Date.now() < enableDeadline) {
          await new Promise(r => setTimeout(r, 500));
          const recheck = await execCommand("/usr/bin/osascript", ["-e", script], { timeout: 5000 });
          if (recheck.exitCode === 0) {
            const rl = recheck.stdout.trimEnd().split("\n");
            if (rl[0] === "FOUND" && rl.length >= 10 && rl[9] !== "0") {
              elEnabled = true;
              cx = parseInt(rl[2], 10) + (offsetX ?? 0);
              cy = parseInt(rl[3], 10) + (offsetY ?? 0);
              ex = parseInt(rl[4], 10); ey = parseInt(rl[5], 10);
              ew = parseInt(rl[6], 10); eh = parseInt(rl[7], 10);
              break;
            }
          }
        }
      }

      // Scroll to visible if requested, then re-read coordinates
      if (scrollToVisible) {
        const scrollScript = buildAXFindScript({
          processLine: buildAXProcessLine(app),
          text, roleFilter, index, mode: "action",
          actionLine: "perform action \"AXScrollToVisible\" of targetEl",
          group, window: windowIndex, exact,
        });
        await execCommand("/usr/bin/osascript", ["-e", scrollScript], { timeout: 5000 });
        await new Promise(r => setTimeout(r, 200)); // let UI settle after scroll
        // Re-query coords after scroll
        const requery = await execCommand("/usr/bin/osascript", ["-e", script], { timeout: 5000 });
        if (requery.exitCode === 0) {
          const rl = requery.stdout.trimEnd().split("\n");
          if (rl[0] === "FOUND" && rl.length >= 10) {
            cx = parseInt(rl[2], 10) + (offsetX ?? 0);
            cy = parseInt(rl[3], 10) + (offsetY ?? 0);
            ex = parseInt(rl[4], 10);
            ey = parseInt(rl[5], 10);
            ew = parseInt(rl[6], 10);
            eh = parseInt(rl[7], 10);
          }
        }
      }

      // Ensure the app is frontmost before interacting
      if (app) {
        await execCommand("/usr/bin/osascript", ["-e",
          `tell application "System Events" to set frontmost of process ${JSON.stringify(app)} to true`
        ], { timeout: 3000 });
      }

      // Hover-only mode: move mouse to element center without clicking
      if (hoverOnly) {
        const moveResult = await execCommand("cliclick", [`m:${cx},${cy}`]);
        if (moveResult.exitCode !== 0) {
          return {
            content: [{ type: "text", text: `Found "${elText}" at (${cx},${cy}) but move failed: ${moveResult.stderr}` }],
            isError: true,
          };
        }
        const extra = await afterAction(wait, screenshot);
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify({
                hovered: elText,
                role: axRole,
                center: { x: cx, y: cy },
                bounds: { x: ex, y: ey, width: ew, height: eh },
                ...(!elEnabled ? { enabled: false } : {}),
              }),
            },
            ...extra,
          ],
        };
      }

      // Build click command (holdDuration uses mousedown-wait-mouseup)
      const clickCmds = holdDuration
        ? [`dd:${cx},${cy}`, `w:${holdDuration}`, `du:${cx},${cy}`]
        : [tripleClick ? `tc:${cx},${cy}` : rightClick ? `rc:${cx},${cy}` : doubleClick ? `dc:${cx},${cy}` : `c:${cx},${cy}`];
      // Build cliclick args with modifier key down/up wrapping
      const clickArgs: string[] = [];
      if (modifiers?.length) {
        for (const mod of modifiers) clickArgs.push(`kd:${mod}`);
      }
      clickArgs.push(...clickCmds);
      if (modifiers?.length) {
        for (const mod of [...modifiers].reverse()) clickArgs.push(`ku:${mod}`);
      }
      const totalClicks = clickCount ?? 1;
      for (let ci = 0; ci < totalClicks; ci++) {
        if (ci > 0) await new Promise(r => setTimeout(r, 100));
        const clickResult = await execCommand("cliclick", clickArgs);
        if (clickResult.exitCode !== 0) {
          return {
            content: [{
              type: "text",
              text: `Found "${elText}" at (${cx},${cy}) but click ${ci + 1}/${totalClicks} failed: ${clickResult.stderr}`,
            }],
            isError: true,
          };
        }
      }

      // Post-click verification: re-query AX element state
      let verifyInfo: Record<string, unknown> | undefined;
      if (verify) {
        await new Promise(r => setTimeout(r, 200)); // let UI settle
        try {
          const verifyScript = buildAXFindScript({
            processLine: buildAXProcessLine(app),
            text, roleFilter, index, mode: "click", group, window: windowIndex, exact,
          });
          const vr = await execCommand("/usr/bin/osascript", ["-e", verifyScript], { timeout: 5000 });
          if (vr.exitCode === 0) {
            const vLines = vr.stdout.trimEnd().split("\n");
            if (vLines[0] === "FOUND") {
              verifyInfo = { elementFound: true, role: vLines[8] };
              // For checkboxes/radios/disclosures, also get the value
              if (["AXCheckBox", "AXRadioButton", "AXDisclosureTriangle"].includes(vLines[8])) {
                try {
                  const valScript = `tell application "System Events"\n${buildAXProcessLine(app)}\nset allEls to entire contents of window ${windowIndex ?? 1}\nset matchIdx to 0\nrepeat with el in allEls\ntry\nset r to role of el\nset elText to ""\n${axTextExtractAS}\nif elText is not "" and elText is not missing value then\nignoring case\nif elText ${exact ? "is" : "contains"} ${JSON.stringify(text)} then\nif matchIdx is ${index ?? 0} then return value of el as string\nset matchIdx to matchIdx + 1\nend if\nend ignoring\nend if\nend try\nend repeat\nend tell\nend tell`;
                  const valR = await execCommand("/usr/bin/osascript", ["-e", valScript], { timeout: 5000 });
                  if (valR.exitCode === 0) verifyInfo.checked = valR.stdout.trim() === "1";
                } catch { /* best-effort */ }
              }
            } else {
              verifyInfo = { elementFound: false, warning: "Element not found after click" };
            }
          }
        } catch { /* best-effort */ }
      }

      const elapsed = Date.now() - t0;
      const extra = await afterAction(wait, screenshot);
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify({
              clicked: elText,
              role: axRole,
              center: { x: cx, y: cy },
              bounds: { x: ex, y: ey, width: ew, height: eh },
              ...(totalClicks > 1 ? { count: totalClicks } : {}),
              ...(modifiers?.length ? { modifiers } : {}),
              ...(!elEnabled ? { enabled: false, warning: "Element is DISABLED — click may have no effect" } : {}),
              ...(verifyInfo ? { verify: verifyInfo } : {}),
              ...(elapsed >= 500 ? { elapsed: `${(elapsed / 1000).toFixed(1)}s` } : {}),
            }),
          },
          ...extra,
        ],
      };
    }
  );

  server.registerTool(
    "ax_action",
    {
      title: "Perform AX Action on UI Element",
      description:
        "Perform an Accessibility action on a native macOS UI element found by text. " +
        "Actions: 'press' (click buttons), 'confirm' (confirm dialogs), 'showMenu' (open popup menus), " +
        "'increment'/'decrement' (sliders), 'setValue' (set text field value directly via AX API), " +
        "'scrollToVisible' (scroll parent container to make element visible — useful for off-screen items in long lists). " +
        "For setValue, provide the 'value' param. This is more reliable than type_text for native apps " +
        "because it sets the value directly without keystroke timing issues. " +
        "Use 'group' to scope search to a UI region (faster for complex apps).",
      inputSchema: z.object({
        app: z.string().optional()
          .describe("App name. If omitted, uses frontmost app."),
        text: z.string()
          .describe("Text to search for (case-insensitive substring match on element label/value/description)"),
        exact: z.boolean().optional()
          .describe("If true, match text exactly (case-insensitive) instead of substring."),
        action: z.enum(["press", "confirm", "showMenu", "increment", "decrement", "setValue", "scrollToVisible", "pick", "focus", "getValue"])
          .describe("AX action to perform. 'scrollToVisible' scrolls the parent scroll area to make the element visible. 'pick' selects a specific option from a popup button — provide the option text in 'value'. 'focus' sets AX focus on the element. 'getValue' reads the element's current value without performing any action (useful for verification)."),
        value: z.string().optional()
          .describe("Value to set (for 'setValue' on text fields, or for 'pick' to select a popup option by its title)"),
        count: z.number().int().min(1).max(100).optional()
          .describe("Repeat increment/decrement this many times (default 1). Only for increment/decrement actions."),
        role: z.string().optional()
          .describe("Filter by role: 'button', 'checkbox', 'input', 'popup', 'slider', 'radio', 'text', 'image', 'menu'"),
        group: z.string().optional()
          .describe("Scope to UI group: 'toolbar', 'sidebar', 'content', or AX role like 'split group 1'. Use read_ui(group:'list') to discover groups."),
        window: z.number().int().min(1).optional()
          .describe("Window index (1-based). Defaults to 1 (frontmost). Use 2 for second window, etc."),
        index: z.number().optional()
          .describe("0-based index when multiple elements match (default: 0)"),
        timeout: z.number().optional()
          .describe("Auto-retry timeout in ms. If element not found, retries every 500ms until timeout."),
        wait: z.number().optional()
          .describe("Milliseconds to wait after action."),
        screenshot: z.boolean().optional()
          .describe("If true, capture a screenshot after the action."),
      }),
    },
    async ({ app, text, exact, action, value, count, role: roleFilter, group, window: windowIndex, index, timeout: retryTimeout, wait, screenshot }) => {
      const t0 = Date.now();
      // Pick mode: open popup menu and select option by title
      if (action === "pick") {
        if (!value) {
          return { content: [{ type: "text", text: "'pick' action requires 'value' param with the option title to select" }], isError: true };
        }
        // Step 1: find popup and perform AXShowMenu
        const showMenuAction = `perform action "AXShowMenu" of targetEl`;
        const showScript = buildAXFindScript({
          processLine: buildAXProcessLine(app),
          text, roleFilter: roleFilter || "popup", index, mode: "action", actionLine: showMenuAction, group, window: windowIndex, exact,
        });
        const showR = await axRetryLoop(showScript, "ax_action", { text, roleFilter: roleFilter || "popup", app, retryTimeout });
        if ("error" in showR) return showR.error;
        if (!showR.output.startsWith("OK")) {
          return { content: [{ type: "text", text: `Failed to open popup menu: ${showR.output}` }], isError: true };
        }
        // Step 2: wait briefly for menu to appear, then click the target menu item
        await new Promise(r => setTimeout(r, 200));
        const pickScript = `tell application "System Events"
${buildAXProcessLine(app)}
set w to window ${windowIndex ?? 1}
set allEls to entire contents of ${group ? `${resolveGroupPath(group)} of w` : "w"}
set pickTarget to ${JSON.stringify(value)}
set lb to ASCII character 10
repeat with el in allEls
try
set r to role of el
if r is "AXPopUpButton" or r is "AXComboBox" then
set elText to ""
try
set v to value of el
set elText to (v as string)
end try
set matched to false
ignoring case
if elText ${exact ? "is" : "contains"} ${JSON.stringify(text)} then set matched to true
end ignoring
if matched then
try
set mi to menu item pickTarget of menu 1 of el
perform action "AXPress" of mi
set newVal to ""
try
set newVal to (value of el) as string
end try
return "PICKED" & lb & elText & lb & pickTarget & lb & newVal
end try
end if
end if
end try
end repeat
return "NOTFOUND"
end tell
end tell`;
        const pickR = await execCommand("/usr/bin/osascript", ["-e", pickScript], { timeout: 10000 });
        if (pickR.exitCode !== 0 || pickR.stdout.trimEnd() === "NOTFOUND") {
          return { content: [{ type: "text", text: `Could not pick "${value}" from popup "${text}": ${pickR.stderr || "menu item not found"}` }], isError: true };
        }
        const pLines = pickR.stdout.trimEnd().split("\n");
        const extra = await afterAction(wait, screenshot);
        return {
          content: [{
            type: "text",
            text: JSON.stringify({
              action: "pick",
              element: pLines[1] || text,
              picked: pLines[2] || value,
              ...(pLines[3] ? { newValue: pLines[3] } : {}),
            }),
          }, ...extra],
        };
      }

      const axActionMap: Record<string, string> = {
        press: "AXPress", confirm: "AXConfirm", showMenu: "AXShowMenu",
        increment: "AXIncrement", decrement: "AXDecrement",
        scrollToVisible: "AXScrollToVisible",
      };
      const isSetValue = action === "setValue";
      const isFocus = action === "focus";
      const isGetValue = action === "getValue";
      const singleAction = isSetValue
        ? `set value of targetEl to ${JSON.stringify(value || "")}`
        : isFocus
        ? `set value of attribute "AXFocused" of targetEl to true`
        : isGetValue
        ? `log ""` // no-op — value is read by the shared action script output
        : `perform action ${JSON.stringify(axActionMap[action] || "")} of targetEl`;
      const repeatCount = (action === "increment" || action === "decrement") ? (count ?? 1) : 1;
      const actionLine = repeatCount > 1
        ? `repeat ${repeatCount} times\n${singleAction}\nend repeat`
        : singleAction;

      const script = buildAXFindScript({
        processLine: buildAXProcessLine(app),
        text, roleFilter, index, mode: "action", actionLine, group, window: windowIndex, exact,
      });

      const r = await axRetryLoop(script, "ax_action", { text, roleFilter, app, retryTimeout });
      if ("error" in r) {
        if (screenshot) {
          const errExtra = await afterAction(undefined, true);
          r.error.content.push(...errExtra as typeof r.error.content);
        }
        return r.error;
      }

      const lines = r.output.split("\n");
      if (lines[0] === "SKIPPED") {
        const count = parseInt(lines[1], 10);
        const samples = lines.slice(2).join("\n");
        return {
          content: [{
            type: "text",
            text: `index ${index} out of range — found ${count} matches for "${text}":\n${samples}`,
          }],
          isError: true,
        };
      }
      if (lines[0] === "ACTION_ERROR") {
        const errMsg = lines[1] || "unknown error";
        const availableActions = lines[2] ? lines[2].replace(/, $/, "") : "";
        return {
          content: [{ type: "text", text: `Action "${action}" failed on "${text}": ${errMsg}${availableActions ? `\nAvailable actions: ${availableActions}` : ""}` }],
          isError: true,
        };
      }
      if (lines[0] !== "OK" || lines.length < 4) {
        return {
          content: [{ type: "text", text: `Unexpected response: ${r.output}` }],
          isError: true,
        };
      }

      const elText = lines[1];
      const axRole = lines[2];
      const elEnabled = lines[3] !== "0";
      const newVal = lines.length > 4 ? lines[4] : undefined;
      // Parse coordinates (lines 5-10: cx, cy, x, y, w, h)
      const hasCoordsLines = lines.length >= 11;
      const extra = await afterAction(wait, screenshot);
      // Build result value based on element type and action
      const resultValue: Record<string, unknown> = {};
      if (newVal !== undefined && newVal !== "") {
        if (["AXCheckBox", "AXRadioButton", "AXDisclosureTriangle"].includes(axRole)) {
          resultValue.checked = newVal === "1";
        } else if (axRole === "AXSlider") {
          const num = parseFloat(newVal);
          resultValue.value = isNaN(num) ? newVal : num;
        } else {
          resultValue.value = newVal;
        }
      }
      const elapsed = Date.now() - t0;
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify({
              action,
              element: elText,
              role: axRole,
              ...(isSetValue ? { value } : {}),
              ...resultValue,
              ...(hasCoordsLines ? {
                center: { x: parseInt(lines[5], 10), y: parseInt(lines[6], 10) },
                bounds: { x: parseInt(lines[7], 10), y: parseInt(lines[8], 10), width: parseInt(lines[9], 10), height: parseInt(lines[10], 10) },
              } : {}),
              ...(!elEnabled ? { enabled: false, warning: "Element is DISABLED — action may have no effect" } : {}),
              ...(elapsed >= 500 ? { elapsed: `${(elapsed / 1000).toFixed(1)}s` } : {}),
            }),
          },
          ...extra,
        ],
      };
    }
  );

  server.registerTool(
    "dismiss_sheet",
    {
      title: "Dismiss Sheet/Dialog",
      description:
        "Detect and dismiss a sheet or dialog in a native macOS app (e.g. Safari's 'Save Password?' prompt). " +
        "Checks for open sheets on the app's window, lists available buttons, and clicks the specified one. " +
        "If no button name given, returns the sheet info so you can choose which button to click. " +
        "Common buttons: 'Not Now', 'Cancel', 'Don\\'t Save', 'Save', 'OK'.",
      inputSchema: z.object({
        app: z.string().optional()
          .describe("App name. If omitted, uses frontmost app."),
        window: z.number().int().min(1).optional()
          .describe("Window index (1-based). Defaults to 1 (frontmost). Use 2 for second window, etc."),
        button: z.string().optional()
          .describe("Button text to click (e.g. 'Not Now', 'Cancel'). If omitted, just reports what sheets/buttons are present."),
        escape: z.boolean().optional()
          .describe("If true, press Escape to dismiss the sheet/dialog instead of clicking a button. Many dialogs support Escape as Cancel. Faster than specifying a button name."),
        timeout: z.number().optional()
          .describe("Retry timeout in ms. If no sheet detected yet, retries every 500ms until timeout. Useful when sheets appear after a delay (e.g. Save Password prompt)."),
        wait: z.number().optional()
          .describe("Milliseconds to wait after dismissing."),
        screenshot: z.boolean().optional()
          .describe("If true, capture a screenshot after dismissing."),
      }),
    },
    async ({ app, window: windowIndex, button, escape: useEscape, timeout: retryTimeout, wait: waitMs, screenshot }) => {
      const winIdx = windowIndex ?? 1;
      // First detect sheets and their buttons
      const detectScript = `tell application "System Events"
${buildAXProcessLine(app)}
set w to window ${winIdx}
set lb to ASCII character 10
set sheetList to every sheet of w
if (count of sheetList) > 0 then
set output to ""
repeat with sh in sheetList
set bList to every button of sh
repeat with b in bList
set bt to ""
try
set bt to title of b
end try
if bt is not missing value and bt is not "" then
set output to output & bt & lb
end if
end repeat
set tList to every static text of sh
repeat with t in tList
set tv to ""
try
set tv to value of t
end try
if tv is not missing value and tv is not "" then
set output to output & "TEXT:" & tv & lb
end if
end repeat
end repeat
return "SHEET" & lb & output
end if
-- Check if window is a dialog (AXDialog subrole)
try
set subR to subrole of w as string
if subR is "AXDialog" then
set output to ""
set bList to every button of w
repeat with b in bList
set bt to ""
try
set bt to title of b
end try
if bt is not missing value and bt is not "" then
set output to output & bt & lb
end if
end repeat
set tList to every static text of w
repeat with t in tList
set tv to ""
try
set tv to value of t
end try
if tv is not missing value and tv is not "" then
set output to output & "TEXT:" & tv & lb
end if
end repeat
return "DIALOG" & lb & output
end if
end try
return "NO_SHEET"
end tell
end tell`;

      const deadline = retryTimeout ? Date.now() + retryTimeout : 0;
      let detectOutput = "";
      while (true) {
        const detectResult = await execCommand("/usr/bin/osascript", ["-e", detectScript], {
          timeout: 10000,
        });
        if (detectResult.exitCode !== 0) {
          if (deadline && Date.now() < deadline) { await new Promise(r => setTimeout(r, 500)); continue; }
          return {
            content: [{ type: "text", text: `dismiss_sheet detection failed: ${detectResult.stderr}` }],
            isError: true,
          };
        }
        detectOutput = detectResult.stdout.trimEnd();
        if (detectOutput === "NO_SHEET") {
          if (deadline && Date.now() < deadline) { await new Promise(r => setTimeout(r, 500)); continue; }
          return {
            content: [{ type: "text", text: JSON.stringify({ sheet: false, dialog: false, message: `No sheet/dialog found${retryTimeout ? ` (timed out after ${retryTimeout}ms)` : ""}` }) }],
          };
        }
        break;
      }

      const output = detectOutput;
      const isDialog = output.startsWith("DIALOG");

      const dLines = output.split("\n");
      const buttons: string[] = [];
      const texts: string[] = [];
      for (let i = 1; i < dLines.length; i++) {
        if (dLines[i].startsWith("TEXT:")) {
          texts.push(dLines[i].slice(5));
        } else if (dLines[i].length > 0) {
          buttons.push(dLines[i]);
        }
      }

      // Escape key dismissal
      if (useEscape) {
        if (app) {
          await execCommand("/usr/bin/osascript", ["-e",
            `tell application "System Events" to set frontmost of process ${JSON.stringify(app)} to true`
          ], { timeout: 3000 });
        }
        await execCommand("/usr/bin/osascript", ["-e",
          `tell application "System Events" to key code 53`
        ], { timeout: 3000 });
        const extra = await afterAction(waitMs, screenshot);
        return {
          content: [
            { type: "text", text: JSON.stringify({ dismissed: true, method: "escape", sheetTexts: texts }) },
            ...extra,
          ],
        };
      }

      // If no button specified, just report
      if (!button) {
        return {
          content: [{
            type: "text",
            text: JSON.stringify({
              ...(isDialog ? { dialog: true } : { sheet: true }),
              buttons, texts,
              hint: "Provide 'button' param or 'escape' to dismiss",
            }),
          }],
        };
      }

      // Click the specified button (search sheets first, then dialog buttons)
      const clickScript = `tell application "System Events"
${buildAXProcessLine(app)}
set w to window ${winIdx}
-- Check sheets first
set sheetList to every sheet of w
repeat with sh in sheetList
set bList to every button of sh
repeat with b in bList
set bt to ""
try
set bt to title of b
end try
ignoring case
if bt is ${JSON.stringify(button)} then
click b
return "CLICKED"
end if
end ignoring
end repeat
end repeat
-- Check dialog buttons (window itself is a dialog)
set bList to every button of w
repeat with b in bList
set bt to ""
try
set bt to title of b
end try
ignoring case
if bt is ${JSON.stringify(button)} then
click b
return "CLICKED"
end if
end ignoring
end repeat
return "BUTTON_NOT_FOUND"
end tell
end tell`;

      const clickResult = await execCommand("/usr/bin/osascript", ["-e", clickScript], {
        timeout: 10000,
      });
      if (clickResult.exitCode !== 0) {
        return {
          content: [{ type: "text", text: `dismiss_sheet click failed: ${clickResult.stderr}` }],
          isError: true,
        };
      }

      const clickOutput = clickResult.stdout.trim();
      if (clickOutput === "BUTTON_NOT_FOUND") {
        return {
          content: [{
            type: "text",
            text: JSON.stringify({ error: `Button "${button}" not found`, availableButtons: buttons }),
          }],
          isError: true,
        };
      }

      const extra = await afterAction(waitMs, screenshot);
      return {
        content: [
          { type: "text", text: JSON.stringify({ dismissed: true, button, sheetTexts: texts }) },
          ...extra,
        ],
      };
    }
  );

  server.registerTool(
    "get_selected_text",
    {
      title: "Get Selected Text",
      description:
        "Read the currently selected text in any native macOS app via Accessibility API (AXSelectedText). " +
        "Works in text fields, text areas, editors, and most native UI elements. " +
        "Use after double-click (word select), triple-click (line select), or drag select to verify what was selected. " +
        "Falls back to clipboard (Cmd+C) if AX doesn't expose selected text.",
      inputSchema: z.object({
        app: z.string().optional()
          .describe("App name to read from. If omitted, uses frontmost app."),
        selectAll: z.boolean().optional()
          .describe("If true, select all text first (Cmd+A) before reading. Gets entire field content regardless of current selection."),
        screenshot: z.boolean().optional()
          .describe("If true, capture a screenshot alongside the selected text."),
      }),
    },
    async ({ app, selectAll, screenshot }) => {
      // Select all text first if requested
      if (selectAll) {
        if (app) {
          await execCommand("/usr/bin/osascript", ["-e",
            `tell application "System Events" to set frontmost of process ${JSON.stringify(app)} to true`
          ], { timeout: 3000 });
        }
        await execCommand("/usr/bin/osascript", ["-e",
          `tell application "System Events" to keystroke "a" using command down`
        ], { timeout: 3000 });
        await new Promise(r => setTimeout(r, 100));
      }
      // Try AXSelectedText first (faster, non-destructive)
      const script = `tell application "System Events"
${buildAXProcessLine(app)}
set focEl to value of attribute "AXFocusedUIElement"
if focEl is missing value then return "NO_FOCUS"
try
set sel to value of attribute "AXSelectedText" of focEl
if sel is not missing value and (length of (sel as string)) > 0 then
return "AX:" & sel
end if
end try
return "EMPTY"
end tell
end tell`;
      const result = await execCommand("/usr/bin/osascript", ["-e", script], { timeout: 5000 });
      if (result.exitCode === 0) {
        const output = result.stdout.trimEnd();
        if (output.startsWith("AX:")) {
          const selected = output.slice(3);
          const extra = await afterAction(undefined, screenshot);
          return {
            content: [{ type: "text", text: JSON.stringify({ selectedText: selected, source: "AX", length: selected.length }) }, ...extra],
          };
        }
        if (output === "NO_FOCUS") {
          const extra = await afterAction(undefined, screenshot);
          return {
            content: [{ type: "text", text: JSON.stringify({ selectedText: "", error: "No focused element found" }) }, ...extra],
          };
        }
      }

      // Fallback: Cmd+C to clipboard (works for more apps but modifies clipboard)
      await execCommand("/usr/bin/osascript", ["-e",
        `tell application "System Events" to keystroke "c" using command down`
      ], { timeout: 3000 });
      await new Promise(r => setTimeout(r, 100)); // clipboard needs time
      const clipResult = await execCommand("/usr/bin/pbpaste", [], { timeout: 3000 });
      const clipboard = clipResult.stdout;
      const extra = await afterAction(undefined, screenshot);
      return {
        content: [{ type: "text", text: JSON.stringify({ selectedText: clipboard, source: "clipboard", length: clipboard.length }) }, ...extra],
      };
    }
  );
}
