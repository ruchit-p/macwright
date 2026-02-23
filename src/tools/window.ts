import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { execCommand } from "../utils/exec.js";
import { afterAction } from "../utils/capture.js";

export function registerWindowTools(server: McpServer) {
  // Helper: get window title + bounds for an app (best-effort, returns partial info)
  async function getWindowInfo(appName: string): Promise<Record<string, unknown>> {
    try {
      const script = `
var se = Application('System Events');
var p = se.processes[${JSON.stringify(appName)}];
var o = {};
try { var w = p.windows[0]; o.title = w.name(); var pos = w.position(); var sz = w.size(); o.bounds = {x:pos[0], y:pos[1], width:sz[0], height:sz[1]}; } catch(e) {}
JSON.stringify(o);`;
      const r = await execCommand("/usr/bin/osascript", ["-l", "JavaScript", "-e", script], { timeout: 3000 });
      if (r.exitCode === 0) return JSON.parse(r.stdout.trim());
    } catch { /* best-effort */ }
    return {};
  }

  server.registerTool(
    "open_app",
    {
      title: "Open Application",
      description:
        "Launch or activate a macOS application by name. If already running, it will be brought to the foreground.",
      inputSchema: z.object({
        name: z
          .string()
          .describe(
            "Application name (e.g. 'Safari', 'Terminal', 'Visual Studio Code')"
          ),
        wait: z
          .number()
          .optional()
          .describe("Milliseconds to wait after opening. Useful for letting the app finish launching."),
        screenshot: z
          .boolean()
          .optional()
          .describe("If true, capture a screenshot after opening and include it in the response."),
      }),
    },
    async ({ name, wait, screenshot }) => {
      const result = await execCommand("/usr/bin/open", ["-a", name]);
      if (result.exitCode !== 0) {
        return {
          content: [
            { type: "text", text: `Failed to open ${name}: ${result.stderr}` },
          ],
          isError: true,
        };
      }
      const extra = await afterAction(wait, screenshot);
      const winInfo = await getWindowInfo(name);
      const info: Record<string, unknown> = { opened: name, ...winInfo };
      return {
        content: [{ type: "text", text: JSON.stringify(info) }, ...extra],
      };
    }
  );

  server.registerTool(
    "focus_window",
    {
      title: "Focus Window",
      description:
        "Bring a specific application's window to the front and give it focus. Note: this focuses the app window but does NOT focus a specific text input field. After focus_window, use click() on a text field before type_text() to ensure keystrokes go to the right input.",
      inputSchema: z.object({
        app: z
          .string()
          .describe("Application name to focus (e.g. 'Safari', 'Finder')"),
        wait: z
          .number()
          .optional()
          .describe("Milliseconds to wait after focusing. Useful for letting the window animate into place."),
        screenshot: z
          .boolean()
          .optional()
          .describe("If true, capture a screenshot after focusing and include it in the response."),
      }),
    },
    async ({ app, wait, screenshot }) => {
      const script = `tell application ${JSON.stringify(app)} to activate`;
      const result = await execCommand("/usr/bin/osascript", ["-e", script]);
      if (result.exitCode !== 0) {
        return {
          content: [
            { type: "text", text: `Failed to focus ${app}: ${result.stderr}` },
          ],
          isError: true,
        };
      }
      const extra = await afterAction(wait, screenshot);
      const winInfo = await getWindowInfo(app);
      const info: Record<string, unknown> = { focused: app, ...winInfo };
      return {
        content: [{ type: "text", text: JSON.stringify(info) }, ...extra],
      };
    }
  );

  server.registerTool(
    "list_windows",
    {
      title: "List Windows",
      description:
        "List all visible applications with window titles and bounds where available. Returns JSON array of {app, title?, bounds?}. Titles show current document, URL, etc.",
      inputSchema: z.object({}),
    },
    async () => {
      // Single JXA call to get all visible apps with window info (much faster than N+1 AppleScript calls)
      const script = `
ObjC.import('CoreGraphics');
var se = Application('System Events');
var procs = se.applicationProcesses.whose({visible: true});
var result = [];
for (var i = 0; i < procs.length; i++) {
  var p = procs[i];
  var o = {app: p.name()};
  try {
    var wins = p.windows();
    o.windowCount = wins.length;
    if (wins.length > 0) {
      var w = wins[0];
      try { o.title = w.name(); } catch(e) {}
      try {
        var pos = w.position();
        var sz = w.size();
        o.bounds = {x: pos[0], y: pos[1], width: sz[0], height: sz[1]};
      } catch(e) {}
      if (wins.length > 1) {
        o.otherWindows = [];
        for (var j = 1; j < Math.min(wins.length, 5); j++) {
          try { o.otherWindows.push(wins[j].name()); } catch(e) {}
        }
      }
    }
  } catch(e) {}
  result.push(o);
}
JSON.stringify(result);
`;
      const result = await execCommand(
        "/usr/bin/osascript",
        ["-l", "JavaScript", "-e", script],
        { timeout: 10000 }
      );
      if (result.exitCode !== 0) {
        return {
          content: [
            { type: "text", text: `Failed to list windows: ${result.stderr}` },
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
    "resize_window",
    {
      title: "Resize Window",
      description:
        "Resize and/or move a specific application's window using AppleScript bounds. Useful for setting up consistent window positions for automation workflows.",
      inputSchema: z.object({
        app: z.string().describe("Application name (e.g. 'Safari', 'Terminal')"),
        x: z.number().describe("Left edge X coordinate in screen pixels"),
        y: z.number().describe("Top edge Y coordinate in screen pixels"),
        width: z.number().describe("Window width in pixels"),
        height: z.number().describe("Window height in pixels"),
        screenshot: z
          .boolean()
          .optional()
          .describe("If true, capture a screenshot after resizing."),
      }),
    },
    async ({ app, x, y, width, height, screenshot }) => {
      const right = x + width;
      const bottom = y + height;
      const script = `tell application ${JSON.stringify(app)} to set bounds of window 1 to {${x}, ${y}, ${right}, ${bottom}}`;
      const result = await execCommand("/usr/bin/osascript", ["-e", script], {
        timeout: 5000,
      });
      if (result.exitCode !== 0) {
        return {
          content: [
            {
              type: "text",
              text: `Failed to resize ${app} window: ${result.stderr}`,
            },
          ],
          isError: true,
        };
      }
      const extra = await afterAction(undefined, screenshot);
      // Verify actual bounds after resize
      const winInfo = await getWindowInfo(app);
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify({ resized: app, requested: { x, y, width, height }, ...winInfo }),
          },
          ...extra,
        ],
      };
    }
  );

  server.registerTool(
    "read_ui",
    {
      title: "Read UI Elements",
      description:
        "Read UI elements from a native macOS app via Accessibility API. Uses 'entire contents' for fast bulk traversal. " +
        "Returns labels (text), buttons, text fields (input), checkboxes, popups, sliders, radio buttons, and images (file/folder icons) — each with " +
        "screen coordinates (x, y, width, height) for clicking. Coordinates are logical pixels (same as click tool). " +
        "Click center of element: click(x + width/2, y + height/2). " +
        "Great for native app automation without screenshots or OCR. Requires Accessibility permissions. " +
        "Use 'role' filter to narrow results (e.g. 'button', 'text', 'input', 'checkbox', 'popup', 'slider', 'radio'). " +
        "Use 'text' filter for case-insensitive substring match on element text. " +
        "Detects open sheets/dialogs (e.g. Save Password prompt) and reports them in the result.",
      inputSchema: z.object({
        app: z.string().optional().describe("App name (e.g. 'Finder', 'System Settings'). If omitted, uses frontmost app."),
        window: z.number().int().min(1).optional()
          .describe("Window index (1-based). Defaults to 1 (frontmost window). Use 2 for second window, etc."),
        role: z.string().optional()
          .describe("Filter by role: 'text' (labels), 'button', 'input' (text fields), 'checkbox', 'popup', 'slider', 'radio', 'image' (file/folder icons)"),
        text: z.string().optional()
          .describe("Filter elements by text (case-insensitive substring match)"),
        maxResults: z.number().int().min(1).optional()
          .describe("Maximum number of elements to return. Useful for performance on complex apps."),
        group: z.string().optional()
          .describe("Scope to a specific top-level UI group: 'toolbar', 'sidebar' (split group 1), 'content' (split group 2), or an AX role like 'scroll area'. Use 'list' to see available top-level groups. Reduces query time and output noise."),
      }),
    },
    async ({ app, window: windowIndex, role: roleFilter, text: textFilter, maxResults, group: groupScope }) => {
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
if focT is not missing value and (length of (focT as string)) > 0 then
set focInfo to focR & ":" & focT
else
set focInfo to focR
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
if v is not missing value then
set line_ to "I" & dlm & v
end if
else if r is "AXPopUpButton" or r is "AXComboBox" then
set v to value of el
if v is not missing value and (length of (v as string)) > 0 then
set line_ to "P" & dlm & (v as string)
end if
else if r is "AXSlider" then
set v to value of el
if v is not missing value then
set line_ to "S" & dlm & (v as string)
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
return appName & dlm & wTitle & dlm & (elCount as string) & dlm & sheetInfo & dlm & focusInfo & lb & output
end tell
end tell`;

      const result = await execCommand("/usr/bin/osascript", ["-e", script], {
        timeout: 15000,
      });
      if (result.exitCode !== 0) {
        return {
          content: [{ type: "text", text: `read_ui failed: ${result.stderr}` }],
          isError: true,
        };
      }

      // Parse the tab-delimited output
      const lines = result.stdout.trimEnd().split("\n");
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

      type UIElement = {
        type: string; text: string; checked?: boolean;
        x?: number; y?: number; width?: number; height?: number;
        enabled?: boolean;
      };
      const roleMap: Record<string, string> = {
        T: "text", B: "button", C: "checkbox", I: "input",
        P: "popup", S: "slider", R: "radio", G: "image", M: "menu",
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
        const hasChecked = code === "C" || code === "R";
        if (hasChecked && parts.length >= 3) {
          el.checked = parts[2] === "1";
        }
        // Coords are next 4 fields: x, y, w, h. Optional "D" flag for disabled after.
        const coordStart = hasChecked ? 3 : 2;
        if (parts.length >= coordStart + 4) {
          el.x = parseInt(parts[coordStart], 10);
          el.y = parseInt(parts[coordStart + 1], 10);
          el.width = parseInt(parts[coordStart + 2], 10);
          el.height = parseInt(parts[coordStart + 3], 10);
        }
        // "D" flag means disabled (only for interactive elements)
        if (parts.includes("D")) el.enabled = false;
        elements.push(el);
      }

      // Apply filters
      let filtered = elements;
      if (roleFilter) {
        const r = roleFilter.toLowerCase();
        filtered = filtered.filter((e) => e.type === r);
      }
      if (textFilter) {
        const lower = textFilter.toLowerCase();
        filtered = filtered.filter((e) => e.text.toLowerCase().includes(lower));
      }

      let truncated = false;
      if (maxResults && filtered.length > maxResults) {
        truncated = true;
        filtered = filtered.slice(0, maxResults);
      }
      const totalFiltered = truncated ? filtered.length : filtered.length;
      const output: Record<string, unknown> = {
        app: appName,
        window: windowTitle || undefined,
        elements: filtered,
        total: totalFiltered,
        axElements: totalAXElements,
      };
      if (truncated) output.truncated = true;
      if (sheetInfo) {
        // Parse sheet info: "sheet:Button1, Button2, " or just "sheet"
        const sheetParts = sheetInfo.split(":");
        const buttons = sheetParts[1] ? sheetParts[1].split(", ").filter(b => b.length > 0) : [];
        output.sheet = { detected: true, buttons };
      }
      if (focusInfo) {
        // focusInfo format: "AXRole:text" or just "AXRole"
        const colonIdx = focusInfo.indexOf(":");
        if (colonIdx > 0) {
          output.focused = { role: focusInfo.slice(0, colonIdx), text: focusInfo.slice(colonIdx + 1) };
        } else {
          output.focused = { role: focusInfo };
        }
      }
      if (roleFilter || textFilter) output.totalUnfiltered = elements.length;

      return {
        content: [{ type: "text", text: JSON.stringify(output, null, 2) }],
      };
    }
  );

  // --- Shared AX element-finding helpers ---

  // Resolve group shorthand to AX path fragment (no parent suffix).
  // Callers append "of window 1" or "of w" as needed.
  function resolveGroupPath(group: string): string {
    const g = group.toLowerCase().trim();
    if (g === "toolbar") return "toolbar 1";
    if (g === "sidebar") return "splitter group 1 of scroll area 1 of split group 1";
    if (g === "content") return "scroll area 1 of split group 1";
    return group; // direct AX role reference
  }

  const axRoleMap: Record<string, string[]> = {
    button: ["AXButton", "AXMenuButton"],
    checkbox: ["AXCheckBox"],
    input: ["AXTextField", "AXTextArea"],
    popup: ["AXPopUpButton", "AXComboBox"],
    slider: ["AXSlider"],
    radio: ["AXRadioButton"],
    text: ["AXStaticText"],
    image: ["AXImage"],
    menu: ["AXMenuButton"],
  };

  function buildAXProcessLine(app?: string): string {
    return app
      ? `tell process ${JSON.stringify(app)}`
      : `set fp to name of first application process whose frontmost is true\ntell process fp`;
  }

  // Shared AppleScript block for extracting element text from AX roles.
  // AXButton and AXMenuButton also check description as fallback (icon-only buttons).
  const axTextExtractAS = `if r is "AXStaticText" then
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
else if r is "AXTextField" or r is "AXTextArea" then
try
set elText to value of el
end try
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
end if`;

  function buildAXRoleFilter(roleFilter?: string): string {
    const key = roleFilter?.toLowerCase() || "";
    if (!key || !axRoleMap[key]) return "";
    return `if ${axRoleMap[key].map(r => `r is not "${r}"`).join(" and ")} then set roleOk to false`;
  }

  // Shared AppleScript for finding an AX element by text.
  // mode: "click" returns FOUND with coords, "action" returns FOUND_EL to perform action on.
  function buildAXFindScript(opts: {
    processLine: string; text: string; roleFilter?: string;
    index?: number; mode: "click" | "action"; actionLine?: string;
    group?: string;
  }): string {
    const { processLine, text, roleFilter, index, mode, actionLine, group } = opts;
    const roleCheck = buildAXRoleFilter(roleFilter);
    const enabledCheck = `set elEnabled to "1"
try
if not (enabled of el) then set elEnabled to "0"
end try`;
    const onFound = mode === "click"
      ? `set p to position of el
set s to size of el
set cx to (item 1 of p) + ((item 1 of s) div 2)
set cy to (item 2 of p) + ((item 2 of s) div 2)
${enabledCheck}
return "FOUND" & lb & elText & lb & (cx as string) & lb & (cy as string) & lb & (item 1 of p as string) & lb & (item 2 of p as string) & lb & (item 1 of s as string) & lb & (item 2 of s as string) & lb & r & lb & elEnabled`
      : `set targetEl to el
${enabledCheck}
${actionLine || ""}
return "OK" & lb & elText & lb & r & lb & elEnabled`;
    const trackSamples = `set matchCount to matchCount + 1
if (length of matchTexts) < 500 then
set matchTexts to matchTexts & r & ": " & elText & lb
end if`;
    const extraVars = `set matchCount to 0\nset matchTexts to ""`;
    const notFoundReturn = `if matchCount > 0 then
return "SKIPPED" & lb & (matchCount as string) & lb & matchTexts
end if
return "NOTFOUND"`;

    const scopeRef = group ? `${resolveGroupPath(group)} of window 1` : "window 1";

    return `tell application "System Events"
${processLine}
set allEls to entire contents of ${scopeRef}
set matchIdx to 0
set targetIdx to ${index ?? 0}
${extraVars}
set lb to ASCII character 10
repeat with el in allEls
try
set r to role of el
set elText to ""
${axTextExtractAS}
if elText is not "" and elText is not missing value then
set searchStr to ${JSON.stringify(text)}
set matched to false
ignoring case
if elText contains searchStr then set matched to true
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
end if
end if
end try
end repeat
${notFoundReturn}
end tell
end tell`;
  }

  // Shared retry loop for ax_click / ax_action
  async function axRetryLoop(
    script: string, toolName: string,
    opts: { text: string; roleFilter?: string; app?: string; retryTimeout?: number }
  ): Promise<{ output: string } | { error: { content: { type: "text"; text: string }[]; isError: true } }> {
    const { text, roleFilter, app, retryTimeout } = opts;
    const deadline = retryTimeout ? Date.now() + retryTimeout : 0;
    while (true) {
      const result = await execCommand("/usr/bin/osascript", ["-e", script], { timeout: 15000 });
      if (result.exitCode !== 0) {
        if (deadline && Date.now() < deadline) { await new Promise(r => setTimeout(r, 500)); continue; }
        return { error: { content: [{ type: "text" as const, text: `${toolName} failed: ${result.stderr}` }], isError: true } };
      }
      const output = result.stdout.trimEnd();
      if (output === "NOTFOUND") {
        if (deadline && Date.now() < deadline) { await new Promise(r => setTimeout(r, 500)); continue; }
        return { error: { content: [{ type: "text" as const, text: `No element found matching text "${text}"${roleFilter ? ` with role "${roleFilter}"` : ""} in ${app || "frontmost app"}${retryTimeout ? ` (timed out after ${retryTimeout}ms)` : ""}` }], isError: true } };
      }
      return { output };
    }
  }

  server.registerTool(
    "ax_click",
    {
      title: "Click UI Element by Label",
      description:
        "Find a native macOS UI element by its label text and click its center. " +
        "Searches the Accessibility tree for buttons, text fields, checkboxes, popups, radio buttons, and static text. " +
        "Uses case-insensitive substring matching. If multiple elements match, clicks the first one (or use index param). " +
        "Much faster than screenshot+OCR for native app automation. " +
        "Optionally filter by role (button, checkbox, input, popup, slider, radio, text, image, menu). " +
        "Use 'group' to scope search to a UI region (faster for complex apps).",
      inputSchema: z.object({
        app: z.string().optional()
          .describe("App name (e.g. 'Finder', 'System Settings'). If omitted, uses frontmost app."),
        text: z.string()
          .describe("Text to search for (case-insensitive substring match on element label/value/description)"),
        role: z.string().optional()
          .describe("Filter by role: 'button', 'checkbox', 'input', 'popup', 'slider', 'radio', 'text', 'image', 'menu'"),
        group: z.string().optional()
          .describe("Scope to UI group: 'toolbar', 'sidebar', 'content', or AX role like 'split group 1'. Use read_ui(group:'list') to discover groups."),
        index: z.number().optional()
          .describe("0-based index when multiple elements match (default: 0, first match)"),
        doubleClick: z.boolean().optional()
          .describe("If true, double-click instead of single click"),
        timeout: z.number().optional()
          .describe("Auto-retry timeout in ms. If element not found, retries every 500ms until timeout. Useful for elements that appear after UI transitions."),
        wait: z.number().optional()
          .describe("Milliseconds to wait after clicking."),
        screenshot: z.boolean().optional()
          .describe("If true, capture a screenshot after the action."),
      }),
    },
    async ({ app, text, role: roleFilter, group, index, doubleClick, timeout: retryTimeout, wait, screenshot }) => {
      const script = buildAXFindScript({
        processLine: buildAXProcessLine(app),
        text, roleFilter, index, mode: "click", group,
      });

      const r = await axRetryLoop(script, "ax_click", { text, roleFilter, app, retryTimeout });
      if ("error" in r) return r.error;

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
      const cx = parseInt(lines[2], 10);
      const cy = parseInt(lines[3], 10);
      const ex = parseInt(lines[4], 10);
      const ey = parseInt(lines[5], 10);
      const ew = parseInt(lines[6], 10);
      const eh = parseInt(lines[7], 10);
      const axRole = lines[8];
      const elEnabled = lines[9] !== "0";

      // Ensure the app is frontmost before clicking
      if (app) {
        await execCommand("/usr/bin/osascript", ["-e",
          `tell application "System Events" to set frontmost of process ${JSON.stringify(app)} to true`
        ], { timeout: 3000 });
      }

      const clickCmd = doubleClick ? `dc:${cx},${cy}` : `c:${cx},${cy}`;
      const clickResult = await execCommand("cliclick", [clickCmd]);
      if (clickResult.exitCode !== 0) {
        return {
          content: [{
            type: "text",
            text: `Found "${elText}" at (${cx},${cy}) but click failed: ${clickResult.stderr}`,
          }],
          isError: true,
        };
      }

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
              ...(!elEnabled ? { enabled: false, warning: "Element is DISABLED — click may have no effect" } : {}),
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
        "'increment'/'decrement' (sliders), 'setValue' (set text field value directly via AX API). " +
        "For setValue, provide the 'value' param. This is more reliable than type_text for native apps " +
        "because it sets the value directly without keystroke timing issues. " +
        "Use 'group' to scope search to a UI region (faster for complex apps).",
      inputSchema: z.object({
        app: z.string().optional()
          .describe("App name. If omitted, uses frontmost app."),
        text: z.string()
          .describe("Text to search for (case-insensitive substring match on element label/value/description)"),
        action: z.enum(["press", "confirm", "showMenu", "increment", "decrement", "setValue"])
          .describe("AX action to perform"),
        value: z.string().optional()
          .describe("Value to set (only for 'setValue' action on text fields)"),
        role: z.string().optional()
          .describe("Filter by role: 'button', 'checkbox', 'input', 'popup', 'slider', 'radio', 'text', 'image', 'menu'"),
        group: z.string().optional()
          .describe("Scope to UI group: 'toolbar', 'sidebar', 'content', or AX role like 'split group 1'. Use read_ui(group:'list') to discover groups."),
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
    async ({ app, text, action, value, role: roleFilter, group, index, timeout: retryTimeout, wait, screenshot }) => {
      const axActionMap: Record<string, string> = {
        press: "AXPress", confirm: "AXConfirm", showMenu: "AXShowMenu",
        increment: "AXIncrement", decrement: "AXDecrement",
      };
      const isSetValue = action === "setValue";
      const actionLine = isSetValue
        ? `set value of targetEl to ${JSON.stringify(value || "")}`
        : `perform action ${JSON.stringify(axActionMap[action] || "")} of targetEl`;

      const script = buildAXFindScript({
        processLine: buildAXProcessLine(app),
        text, roleFilter, index, mode: "action", actionLine, group,
      });

      const r = await axRetryLoop(script, "ax_action", { text, roleFilter, app, retryTimeout });
      if ("error" in r) return r.error;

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
      if (lines[0] !== "OK" || lines.length < 4) {
        return {
          content: [{ type: "text", text: `Unexpected response: ${r.output}` }],
          isError: true,
        };
      }

      const elText = lines[1];
      const axRole = lines[2];
      const elEnabled = lines[3] !== "0";
      const extra = await afterAction(wait, screenshot);
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify({
              action,
              element: elText,
              role: axRole,
              ...(isSetValue ? { value } : {}),
              ...(!elEnabled ? { enabled: false, warning: "Element is DISABLED — action may have no effect" } : {}),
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
        button: z.string().optional()
          .describe("Button text to click (e.g. 'Not Now', 'Cancel'). If omitted, just reports what sheets/buttons are present."),
        wait: z.number().optional()
          .describe("Milliseconds to wait after dismissing."),
        screenshot: z.boolean().optional()
          .describe("If true, capture a screenshot after dismissing."),
      }),
    },
    async ({ app, button, wait: waitMs, screenshot }) => {
      // First detect sheets and their buttons
      const detectScript = `tell application "System Events"
${buildAXProcessLine(app)}
set w to window 1
set sheetList to every sheet of w
if (count of sheetList) is 0 then
return "NO_SHEET"
end if
set lb to ASCII character 10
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
-- Also check for static text (sheet message)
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
end tell
end tell`;

      const detectResult = await execCommand("/usr/bin/osascript", ["-e", detectScript], {
        timeout: 10000,
      });
      if (detectResult.exitCode !== 0) {
        return {
          content: [{ type: "text", text: `dismiss_sheet detection failed: ${detectResult.stderr}` }],
          isError: true,
        };
      }

      const output = detectResult.stdout.trimEnd();
      if (output === "NO_SHEET") {
        return {
          content: [{ type: "text", text: JSON.stringify({ sheet: false, message: "No sheet/dialog found" }) }],
        };
      }

      const lines = output.split("\n");
      const buttons: string[] = [];
      const texts: string[] = [];
      for (let i = 1; i < lines.length; i++) {
        if (lines[i].startsWith("TEXT:")) {
          texts.push(lines[i].slice(5));
        } else if (lines[i].length > 0) {
          buttons.push(lines[i]);
        }
      }

      // If no button specified, just report
      if (!button) {
        return {
          content: [{
            type: "text",
            text: JSON.stringify({ sheet: true, buttons, texts, hint: "Provide 'button' param to dismiss" }),
          }],
        };
      }

      // Click the specified button
      const clickScript = `tell application "System Events"
${buildAXProcessLine(app)}
set w to window 1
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
    "get_frontmost_app",
    {
      title: "Get Frontmost App",
      description:
        "Get the name, window title, and bounds of the currently active (frontmost) application. Returns JSON with app name, window title, and bounds {x, y, width, height} when available. Window title shows current document, URL, etc.",
      inputSchema: z.object({}),
    },
    async () => {
      // Single JXA call to get frontmost app name + window info (saves one round trip)
      const script = `
var se = Application('System Events');
var p = se.applicationProcesses.whose({frontmost: true})[0];
var o = {app: p.name()};
try {
  var wins = p.windows();
  if (wins.length > 0) {
    var w = wins[0];
    try { o.title = w.name(); } catch(e) {}
    try {
      var pos = w.position();
      var sz = w.size();
      o.bounds = {x: pos[0], y: pos[1], width: sz[0], height: sz[1]};
    } catch(e) {}
  }
} catch(e) {}
JSON.stringify(o);
`;
      const result = await execCommand(
        "/usr/bin/osascript",
        ["-l", "JavaScript", "-e", script],
        { timeout: 5000 }
      );
      if (result.exitCode !== 0) {
        return {
          content: [
            {
              type: "text",
              text: `Failed to get frontmost app: ${result.stderr}`,
            },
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
    "click_menu_item",
    {
      title: "Click Menu Item",
      description:
        "Click a native macOS menu bar item by path, or list available menu items. " +
        "Use menuPath like ['File', 'Save'] to click, or ['File'] with list:true to see available items. " +
        "Supports submenus: ['File', 'Open Recent', 'filename']. " +
        "Works with any native macOS app's menu bar via System Events Accessibility API.",
      inputSchema: z.object({
        app: z
          .string()
          .optional()
          .describe(
            "Application name (e.g. 'Finder', 'Safari'). If omitted, uses frontmost app."
          ),
        menuPath: z
          .array(z.string())
          .min(1)
          .describe(
            "Menu path to click. First element is the top-level menu (e.g. 'File'), subsequent elements navigate submenus. Example: ['File', 'Save'] or ['Edit', 'Find', 'Find…']"
          ),
        list: z
          .boolean()
          .optional()
          .describe(
            "If true, list available items at this menu level instead of clicking. Returns item names, enabled state, and whether they have submenus."
          ),
        wait: z
          .number()
          .optional()
          .describe("Milliseconds to wait after clicking."),
        screenshot: z
          .boolean()
          .optional()
          .describe("If true, capture a screenshot after the action."),
      }),
    },
    async ({ app, menuPath, list: listMode, wait, screenshot }) => {
      const processLine = app
        ? `set targetProc to ${JSON.stringify(app)}`
        : `set targetProc to name of first application process whose frontmost is true`;

      if (listMode) {
        // List mode: return items at the specified menu level
        const script = buildListScript(processLine, menuPath);
        const result = await execCommand("/usr/bin/osascript", ["-e", script], {
          timeout: 10000,
        });
        if (result.exitCode !== 0) {
          return {
            content: [
              {
                type: "text",
                text: `Failed to list menu items: ${result.stderr}`,
              },
            ],
            isError: true,
          };
        }
        return {
          content: [{ type: "text", text: result.stdout.trimEnd() }],
        };
      }

      // Click mode: navigate and click the final item
      if (menuPath.length < 2) {
        return {
          content: [
            {
              type: "text",
              text: "menuPath needs at least 2 elements to click (e.g. ['File', 'Save']). Use list:true with 1 element to see available items.",
            },
          ],
          isError: true,
        };
      }

      const script = buildClickScript(processLine, menuPath);
      const result = await execCommand("/usr/bin/osascript", ["-e", script], {
        timeout: 10000,
      });
      if (result.exitCode !== 0) {
        // Error diagnostics: list available items at the parent menu level
        let diagnostic = "";
        try {
          const parentPath = menuPath.slice(0, -1);
          const diagScript = buildListScript(processLine, parentPath);
          const diagResult = await execCommand(
            "/usr/bin/osascript",
            ["-e", diagScript],
            { timeout: 10000 }
          );
          if (diagResult.exitCode === 0 && diagResult.stdout.trim()) {
            const items = diagResult.stdout
              .trim()
              .split("\n")
              .filter((l: string) => l && l !== "---");
            diagnostic = `\n\nAvailable items in [${parentPath.join(" > ")}]:\n${items.join("\n")}`;
          }
        } catch {
          // Diagnostic failed — just show original error
        }
        return {
          content: [
            {
              type: "text",
              text: `Failed to click menu item [${menuPath.join(" > ")}]: ${result.stderr}${diagnostic}`,
            },
          ],
          isError: true,
        };
      }

      const extra = await afterAction(wait, screenshot);
      const shortcut = result.stdout.trim();
      const info: Record<string, string> = { clicked: menuPath.join(" > ") };
      if (shortcut) info.shortcut = shortcut;
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(info),
          },
          ...extra,
        ],
      };
    }
  );

  server.registerTool(
    "open_spotlight",
    {
      title: "Open via Spotlight",
      description:
        "Open an app, file, or anything via Spotlight search. Presses Cmd+Space, types the query, waits for results, then presses Enter. " +
        "More reliable than open_app for apps with non-obvious bundle names. Also works for files, folders, settings panes, and calculations. " +
        "Use delay param to control wait before pressing Enter (default 500ms — enough for Spotlight to show first result).",
      inputSchema: z.object({
        query: z.string().describe("What to search for in Spotlight (e.g. 'Safari', 'System Settings', 'Wi-Fi')"),
        delay: z.number().optional().default(500).describe("Milliseconds to wait after typing before pressing Enter. Default 500ms. Increase for slower Macs or complex searches."),
        wait: z.number().optional().describe("Milliseconds to wait after pressing Enter (for app to launch)."),
        screenshot: z.boolean().optional().describe("If true, capture a screenshot after the app launches."),
      }),
    },
    async ({ query, delay, wait: waitMs, screenshot }) => {
      // Cmd+Space to open Spotlight
      const openResult = await execCommand("/usr/bin/osascript", [
        "-e", `tell application "System Events" to key code 49 using command down`,
      ], { timeout: 3000 });
      if (openResult.exitCode !== 0) {
        return {
          content: [{ type: "text", text: `Failed to open Spotlight: ${openResult.stderr}` }],
          isError: true,
        };
      }

      // Wait for Spotlight to appear
      await new Promise(r => setTimeout(r, 300));

      // Type the search query
      const typeResult = await execCommand("/usr/bin/osascript", [
        "-e", `tell application "System Events" to keystroke ${JSON.stringify(query)}`,
      ], { timeout: 5000 });
      if (typeResult.exitCode !== 0) {
        return {
          content: [{ type: "text", text: `Failed to type in Spotlight: ${typeResult.stderr}` }],
          isError: true,
        };
      }

      // Wait for search results to populate
      await new Promise(r => setTimeout(r, delay));

      // Press Enter to launch the top result
      const enterResult = await execCommand("/usr/bin/osascript", [
        "-e", `tell application "System Events" to key code 36`,
      ], { timeout: 3000 });
      if (enterResult.exitCode !== 0) {
        return {
          content: [{ type: "text", text: `Failed to press Enter in Spotlight: ${enterResult.stderr}` }],
          isError: true,
        };
      }

      const extra = await afterAction(waitMs, screenshot);
      // Report what app is now frontmost (verifies Spotlight launched something)
      let info: Record<string, unknown> = { spotlight: query };
      try {
        const fmScript = `var se=Application('System Events');var p=se.applicationProcesses.whose({frontmost:true})[0];JSON.stringify({app:p.name()})`;
        const fmResult = await execCommand("/usr/bin/osascript", ["-l", "JavaScript", "-e", fmScript], { timeout: 3000 });
        if (fmResult.exitCode === 0) {
          const parsed = JSON.parse(fmResult.stdout.trim());
          if (parsed.app) info.frontmostApp = parsed.app;
        }
      } catch { /* best-effort */ }
      return {
        content: [{ type: "text", text: JSON.stringify(info) }, ...extra],
      };
    }
  );

  server.registerTool(
    "wait_for_ui",
    {
      title: "Wait for UI Element (Native)",
      description:
        "Wait for a native macOS UI element to appear in an app's AX tree. " +
        "Polls the Accessibility tree every 500ms until an element matching the text (and optional role) is found, or timeout. " +
        "Use this after actions that trigger UI changes in native apps (e.g., clicking a button that opens a panel, waiting for a dialog). " +
        "Complements wait_for_element (web) with native app support. " +
        "Use 'group' to scope search to a UI region (faster for complex apps).",
      inputSchema: z.object({
        text: z.string().describe("Text to search for in UI elements (case-insensitive substring match)"),
        app: z.string().optional().describe("App name to search in. Defaults to frontmost app."),
        role: z.enum(["text", "button", "input", "checkbox", "popup", "slider", "radio", "image", "menu"]).optional()
          .describe("Filter by element role"),
        group: z.string().optional()
          .describe("Scope to UI group: 'toolbar', 'sidebar', 'content', or AX role like 'split group 1'. Use read_ui(group:'list') to discover groups."),
        timeout: z.number().optional().default(5000).describe("Max wait time in ms (default 5000)"),
        gone: z.boolean().optional().describe("If true, wait for the element to DISAPPEAR instead of appear"),
      }),
    },
    async ({ text, app, role, group, timeout: timeoutMs, gone }) => {
      const processName = app || "";
      const deadline = Date.now() + timeoutMs;

      // Build a fast AppleScript that checks for text match in AX tree
      const roleFilter = role || "";

      // Quick search script — returns "FOUND:elementText" or "NOTFOUND"
      const appTarget = processName
        ? `set targetProc to ${JSON.stringify(processName)}`
        : `set targetProc to name of first process whose frontmost is true`;

      const roleCheck = roleFilter && axRoleMap[roleFilter]
        ? `set allowedRoles to {${axRoleMap[roleFilter].map(r => `"${r}"`).join(", ")}}
if allowedRoles does not contain (role of el as string) then
set skip to true
end if`
        : "";

      const waitScope = group ? `${resolveGroupPath(group)} of w` : "w";

      const script = `tell application "System Events"
${appTarget}
tell process targetProc
set w to window 1
set allEls to entire contents of ${waitScope}
set searchStr to ${JSON.stringify(text)}
repeat with el in allEls
try
set skip to false
${roleCheck}
if not skip then
set elText to ""
try
set elText to value of el as string
end try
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
if elText is not "" and elText is not missing value then
ignoring case
if elText contains searchStr then
return "FOUND:" & elText
end if
end ignoring
end if
end if
end try
end repeat
return "NOTFOUND"
end tell
end tell`;

      while (true) {
        const result = await execCommand("/usr/bin/osascript", ["-e", script], { timeout: 10000 });
        const output = result.stdout.trimEnd();

        if (gone) {
          // Wait for element to disappear
          if (output === "NOTFOUND" || result.exitCode !== 0) {
            return {
              content: [{ type: "text", text: `Element "${text}" is gone${app ? ` from ${app}` : ""}` }],
            };
          }
        } else {
          // Wait for element to appear
          if (result.exitCode === 0 && output.startsWith("FOUND:")) {
            const foundText = output.slice(6);
            return {
              content: [{ type: "text", text: `Found: "${foundText}"${app ? ` in ${app}` : ""}${role ? ` (${role})` : ""}` }],
            };
          }
        }

        if (Date.now() >= deadline) {
          const action = gone ? "disappear" : "appear";
          return {
            content: [{ type: "text", text: `Timed out after ${timeoutMs}ms waiting for "${text}" to ${action}${app ? ` in ${app}` : ""}${role ? ` (role: ${role})` : ""}` }],
            isError: true,
          };
        }

        await new Promise(r => setTimeout(r, 500));
      }
    }
  );
}

function buildListScript(processLine: string, menuPath: string[]): string {
  const topMenu = JSON.stringify(menuPath[0]);
  // Build the submenu navigation chain
  let menuRef = `menu ${topMenu} of menu bar 1`;
  for (let i = 1; i < menuPath.length; i++) {
    const name = JSON.stringify(menuPath[i]);
    menuRef = `menu ${name} of menu item ${name} of ${menuRef}`;
  }

  return `tell application "System Events"
${processLine}
tell process targetProc
set allItems to every menu item of ${menuRef}
set output to ""
set lb to ASCII character 10
repeat with mi in allItems
try
set miName to name of mi
if miName is missing value then
set output to output & "---" & lb
else
set miEnabled to enabled of mi
set hasSub to false
try
set subCount to count of (menu items of menu miName of mi)
if subCount > 0 then set hasSub to true
end try
set shortcut to ""
try
set accel to value of attribute "AXMenuItemCmdChar" of mi
if accel is not missing value and accel is not "" then
set mods to ""
try
set modVal to value of attribute "AXMenuItemCmdModifiers" of mi
if modVal is missing value then set modVal to 0
-- Bit flags: 0=Cmd, 1=Shift+Cmd, 2=Opt+Cmd, 4=Ctrl+Cmd
if modVal is 0 then
set mods to "Cmd+"
else if modVal is 1 then
set mods to "Shift+Cmd+"
else if modVal is 2 then
set mods to "Opt+Cmd+"
else if modVal is 4 then
set mods to "Ctrl+Cmd+"
else if modVal is 3 then
set mods to "Shift+Opt+Cmd+"
else if modVal is 5 then
set mods to "Shift+Ctrl+Cmd+"
else
set mods to "Cmd+"
end if
end try
set shortcut to " [" & mods & accel & "]"
end if
end try
set line_ to miName
if not miEnabled then set line_ to line_ & " (disabled)"
if hasSub then set line_ to line_ & " ▸"
set output to output & line_ & shortcut & lb
end if
end try
end repeat
return output
end tell
end tell`;
}

function buildClickScript(processLine: string, menuPath: string[]): string {
  const topMenu = JSON.stringify(menuPath[0]);
  // Build reference to the final menu item
  // menuPath[0] = top-level menu name (e.g. "File")
  // menuPath[1] = menu item in that menu (e.g. "Save")
  // menuPath[2+] = submenu items
  let ref = `menu item ${JSON.stringify(menuPath[menuPath.length - 1])}`;
  // Build from the deepest submenu back up
  for (let i = menuPath.length - 2; i >= 1; i--) {
    const name = JSON.stringify(menuPath[i]);
    ref = `${ref} of menu ${name} of menu item ${name}`;
  }
  ref = `${ref} of menu ${topMenu} of menu bar 1`;

  return `tell application "System Events"
${processLine}
tell process targetProc
set mi to ${ref}
-- Read shortcut before clicking
set shortcut to ""
try
set accel to value of attribute "AXMenuItemCmdChar" of mi
if accel is not missing value and accel is not "" then
set mods to ""
try
set modVal to value of attribute "AXMenuItemCmdModifiers" of mi
if modVal is missing value then set modVal to 0
if modVal is 0 then
set mods to "Cmd+"
else if modVal is 1 then
set mods to "Shift+Cmd+"
else if modVal is 2 then
set mods to "Opt+Cmd+"
else if modVal is 4 then
set mods to "Ctrl+Cmd+"
else
set mods to "Cmd+"
end if
end try
set shortcut to mods & accel
end if
end try
click mi
return shortcut
end tell
end tell`;
}
