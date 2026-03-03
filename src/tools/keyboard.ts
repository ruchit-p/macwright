import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { execCommand, activateApp, textResult, errorResult, buildCliclickArgs, formatClipboard, getAllDisplayBounds, getScreenshotScale, getWindowBounds } from "../utils/exec.js";
import { afterAction, captureScreenHash } from "../utils/capture.js";
import { pbcopyText } from "../utils/pbcopy.js";
import { buildAXProcessLine, buildAXFindScript, axRetryLoop, readFocusedElement, axClickCacheKey, getAXCacheEntry, setAXCacheEntry, axScanDiagnostic, resolveWindowTitle } from "./window/ax-helpers.js";
import { buildPressKeyAS } from "./window/native-ui.js";

// Map named keys to AppleScript key codes
const KEY_CODE_MAP: Record<string, number> = {
  "return": 36, "tab": 48, "space": 49, "delete": 51, "backspace": 51,
  "esc": 53, "escape": 53, "fwd-delete": 117, "forward-delete": 117,
  "arrow-up": 126, "arrow-down": 125, "arrow-left": 123, "arrow-right": 124,
  "home": 115, "end": 119, "page-up": 116, "page-down": 121,
  "f1": 122, "f2": 120, "f3": 99, "f4": 118,
  "f5": 96, "f6": 97, "f7": 98, "f8": 100,
  "f9": 101, "f10": 109, "f11": 103, "f12": 111,
  "f13": 105, "f14": 107, "f15": 113, "f16": 106,
  "enter": 76,
};

const MODIFIER_MAP: Record<string, string> = {
  cmd: "command down",
  ctrl: "control down",
  alt: "option down",
  shift: "shift down",
  fn: "fn down",
};

// cliclick named keys (subset that kp: supports)
const CLICLICK_NAMED_KEYS = new Set([
  "arrow-down", "arrow-left", "arrow-right", "arrow-up",
  "brightness-down", "brightness-up",
  "delete", "end", "enter", "esc",
  "f1", "f2", "f3", "f4", "f5", "f6", "f7", "f8",
  "f9", "f10", "f11", "f12", "f13", "f14", "f15", "f16",
  "fwd-delete", "home",
  "keys-light-down", "keys-light-toggle", "keys-light-up",
  "mute", "num-0", "num-1", "num-2", "num-3", "num-4",
  "num-5", "num-6", "num-7", "num-8", "num-9",
  "num-clear", "num-divide", "num-enter", "num-equals",
  "num-minus", "num-multiply", "num-plus",
  "page-down", "page-up",
  "play-next", "play-pause", "play-previous",
  "return", "space", "tab",
  "volume-down", "volume-up",
]);

const VALID_MODS = new Set(["cmd", "ctrl", "alt", "shift", "fn"]);

// Build a single AppleScript key action line (e.g. "key code 36 using {command down}")
function buildASKeyAction(key: string, modifiers?: string[]): string {
  const modStr = modifiers?.length
    ? " using {" + modifiers.map(m => MODIFIER_MAP[m]).join(", ") + "}"
    : "";
  const keyCode = KEY_CODE_MAP[key];
  if (keyCode !== undefined) return `key code ${keyCode}${modStr}`;
  return `keystroke "${key.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"${modStr}`;
}

// Parse combo notation like "cmd+shift+s" into key + modifiers
function parseComboKey(combo: string): { key: string; modifiers?: string[] } {
  if (!combo.includes("+")) return { key: combo };
  const parts = combo.split("+");
  const mods = parts.slice(0, -1).filter(p => VALID_MODS.has(p.toLowerCase()));
  const lastPart = parts[parts.length - 1];
  if (mods.length > 0 && lastPart) {
    return { key: lastPart, modifiers: mods.map(m => m.toLowerCase()) };
  }
  return { key: combo };
}

async function pressKeyAppleScript(
  key: string,
  modifiers?: string[]
): Promise<{ success: boolean; error?: string }> {
  const script = `tell application "System Events" to ${buildASKeyAction(key, modifiers)}`;
  const result = await execCommand("/usr/bin/osascript", ["-e", script], {
    timeout: 5000,
  });
  if (result.exitCode !== 0) {
    return { success: false, error: result.stderr };
  }
  return { success: true };
}

async function pressKeyCliclick(
  key: string,
  modifiers?: string[]
): Promise<{ success: boolean; error?: string }> {
  const cmd = CLICLICK_NAMED_KEYS.has(key) ? `kp:${key}` : `t:${key}`;
  const args = buildCliclickArgs(cmd, modifiers);
  const result = await execCommand("cliclick", args);
  if (result.exitCode !== 0) {
    return { success: false, error: result.stderr };
  }
  return { success: true };
}

export function registerKeyboardTools(server: McpServer) {
  server.registerTool(
    "type_text",
    {
      title: "Type Text",
      description:
        "Type the given text string at the current cursor position using simulated keystrokes. Requires Accessibility permissions for the terminal/app running the MCP server. Use click first to focus the target input field.",
      inputSchema: z.object({
        text: z.string().optional().describe("The text to type. Required unless using 'fields' batch mode."),
        slowly: z
          .boolean()
          .optional()
          .describe("Whether to type one character at a time. Useful for triggering key handlers in the page. By default entire text is filled in at once."),
        charDelay: z
          .number()
          .int()
          .min(10)
          .max(1000)
          .optional()
          .describe("Delay in ms between characters when slowly=true. Default 50ms. Increase for apps that need more keystroke processing time."),
        submit: z
          .boolean()
          .optional()
          .describe("Whether to submit entered text (press Enter after)"),
        tab: z
          .boolean()
          .optional()
          .describe("If true, press Tab after typing to advance to the next field. Common for form-filling workflows."),
        clear: z
          .boolean()
          .optional()
          .describe("If true, select all existing text (Cmd+A) before typing — replaces current field content."),
        position: z.enum(["start", "end"]).optional()
          .describe("Move cursor to 'start' (Cmd+Up) or 'end' (Cmd+Down) of text field before typing. Useful for appending/prepending without selecting."),
        escape: z
          .boolean()
          .optional()
          .describe("If true, press Escape before typing. Dismisses autocomplete popups, dropdown menus, or other overlays that might intercept keystrokes."),
        preKeys: z.array(z.string()).optional()
          .describe("Array of named keys to press before typing (after any escape/clear/position). E.g. ['tab', 'arrow-down'] to navigate to the right field, or ['ctrl+a'] for line-start in terminal. Each key pressed with 80ms delays. Named keys: return, tab, space, escape, arrow-up, arrow-down, arrow-left, arrow-right, and single chars like 'a', 'c', etc."),
        app: z.string().optional()
          .describe("App to send keystrokes to. If provided, activates this app first to ensure it receives the text."),
        field: z.string().optional()
          .describe("AX text field label/placeholder to focus before typing. Finds the input field via Accessibility API and clicks it. Combines ax_click + type_text in one call. Example: field:'Search' types into the Search field."),
        fieldIndex: z.number().optional()
          .describe("0-based index when multiple fields share the same label/placeholder. field:'Name', fieldIndex:1 targets the second 'Name' field. Without fieldIndex the first match is used."),
        fieldRole: z.string().optional()
          .describe("AX role filter when searching for the field (default: 'input' matches all text inputs). Use 'search' to match only AXSearchField, 'textarea' for multi-line AXTextArea, 'text' for AXTextField only. Useful when an app has both a search field and a text field with the same label."),
        window: z.number().int().min(1).optional()
          .describe("Window index (1-based) to search for the field/fields in. Defaults to 1 (frontmost window). Use when an app has multiple windows with the same field labels."),
        windowTitle: z.string().optional()
          .describe("Target window by title substring instead of index. E.g. windowTitle:'My Document' finds the window whose title contains 'My Document'. Cannot combine with 'window'."),
        at: z.object({
          x: z.number().describe("X coordinate in screen pixels (or screenshot pixels if screenshotCoords:true)"),
          y: z.number().describe("Y coordinate in screen pixels (or screenshot pixels if screenshotCoords:true)"),
        }).optional()
          .describe("Click at these screen coordinates before typing to focus the target field. Simpler than field param when you already know coordinates (e.g. from read_ui). Ignored if field is also provided."),
        screenshotCoords: z.boolean().optional()
          .describe("If true, the 'at' x/y coordinates are in screenshot pixel space and will be automatically scaled to screen coordinates. With 'app', uses window-based scaling (screen_x = window.x + ss_x × window.width/1280)."),
        wait: z
          .number()
          .optional()
          .describe("Milliseconds to wait after typing. Useful for letting UI react."),
        paste: z
          .boolean()
          .optional()
          .describe("If true, use clipboard-paste (Cmd+V) to enter text instead of simulated keystrokes. Faster for large text. Avoids per-key events that some apps intercept. Note: overwrites current clipboard contents."),
        verify: z
          .boolean()
          .optional()
          .describe("If true, verify typed text by selecting all (Cmd+A), copying (Cmd+C), and comparing clipboard to input. Works best for single-field inputs. Reports match/mismatch."),
        returnValue: z.boolean().optional()
          .describe("If true, read the focused field's AX value after typing. Non-destructive (doesn't change selection). Reports the field contents for verification."),
        screenshot: z
          .boolean()
          .optional()
          .describe("If true, capture a screenshot after typing and include it in the response."),
        verifyChange: z.boolean().optional()
          .describe("If true, captures a screen hash before and after typing to detect whether the UI changed. Returns screenChanged:bool in result. Adds ~400ms overhead. Cannot combine with fields."),
        thenReadAttr: z.string().optional()
          .describe("After typing, read the named AX attribute from the currently focused element (AXFocusedUIElement). E.g. 'AXValue' to confirm typed text was accepted, 'AXTitle' to verify focus. Returns thenReadAttr and value in result. Cannot combine with fields or returnValue."),
        confirmText: z.string().optional()
          .describe("After typing, poll the AX tree until this text APPEARS (or timeout). Returns confirmText:{confirmed,confirmedAfterMs?}. Useful for search-as-you-type: verify results loaded after input. Cannot combine with fields."),
        confirmTextTimeout: z.number().int().min(100).optional()
          .describe("Max ms to wait for confirmText to appear (default 3000). Requires confirmText."),
        confirmGoneText: z.string().optional()
          .describe("After typing, poll the AX tree until this text DISAPPEARS (or timeout). Returns confirmGoneText:{confirmGone,confirmGoneAfterMs?}. Useful for verifying previous content cleared. Cannot combine with fields."),
        confirmGoneTextTimeout: z.number().int().min(100).optional()
          .describe("Max ms to wait for confirmGoneText to disappear (default 3000). Requires confirmGoneText."),
        fields: z.array(z.object({
          field: z.string().optional().describe("AX label/placeholder of the text field to target. Either 'field' or 'at' must be provided per entry."),
          at: z.object({
            x: z.number(), y: z.number(),
          }).optional().describe("Screen coordinates to click to focus this field. Use cx/cy from read_ui. Useful for web form fields with no AX label."),
          value: z.string().describe("Text to type into this field"),
          fieldIndex: z.number().optional().describe("0-based index when multiple fields share the same label"),
          clear: z.boolean().optional().describe("Clear this field before typing (Cmd+A). Overrides the global clear param for this field."),
          tab: z.boolean().optional().describe("Press Tab after this field to advance to the next. Overrides the global tab param for this field."),
          submit: z.boolean().optional().describe("Press Return (Enter) after typing this field. Useful when a specific field triggers a search or action while others do not."),
          escape: z.boolean().optional().describe("Press Escape after typing this field. Dismisses autocomplete popups before moving to next field."),
          paste: z.boolean().optional().describe("Use clipboard paste for this field instead of keystrokes. Overrides global paste param."),
        })).optional()
          .describe("Batch field filling: array of {field|at, value} objects. Each entry either finds a named AX input (field:'Label') or clicks screen coords (at:{x,y}), then types the value. Much faster than repeated type_text calls for multi-field forms."),
      }),
    },
    async ({ text, slowly, charDelay, submit, tab, clear, position, escape, preKeys: userPreKeys, app, field, fieldIndex, fieldRole, window: windowIndexRaw, windowTitle, at, screenshotCoords, wait, paste, verify, returnValue, screenshot, verifyChange, thenReadAttr: ttThenReadAttr, confirmText: ttConfirmText, confirmTextTimeout: ttConfirmTextTimeout, confirmGoneText: ttConfirmGoneText, confirmGoneTextTimeout: ttConfirmGoneTextTimeout, fields }) => {
      // Require either text or fields
      if (text === undefined && !fields) {
        return errorResult("Provide 'text' to type a string, or 'fields' for batch form-filling (array of {field, value}).");
      }
      if (fields && text !== undefined) {
        return errorResult("Cannot combine fields (batch mode) with text — use fields for batch filling, or text for single typing.");
      }
      if (fields && field) {
        return errorResult("Cannot combine fields (batch mode) with field — each entry in fields has its own field name.");
      }
      if (fields && at) {
        return errorResult("Cannot combine top-level 'at' with fields — each fields entry can have its own 'at' for coordinate-based targeting.");
      }
      if (windowIndexRaw !== undefined && windowTitle !== undefined) {
        return errorResult("Cannot combine window and windowTitle — both specify the target window. Use one or the other.");
      }
      if ((windowIndexRaw !== undefined || windowTitle !== undefined) && !field && !fields) {
        return errorResult("window/windowTitle requires field or fields — window targeting only applies to AX field lookup, not to coordinate-based typing (at).");
      }
      if (verifyChange && fields) {
        return errorResult("Cannot combine verifyChange with fields — verifyChange applies to single-text typing only.");
      }
      if (ttThenReadAttr !== undefined && fields) {
        return errorResult("Cannot combine thenReadAttr with fields — thenReadAttr applies to single-text typing only.");
      }
      if (ttThenReadAttr !== undefined && returnValue) {
        return errorResult("Cannot combine thenReadAttr and returnValue — both read from the focused element after typing. Use thenReadAttr for a specific attribute, or returnValue for role/title/value summary.");
      }
      if (ttConfirmText !== undefined && fields) {
        return errorResult("Cannot combine confirmText with fields — confirmText applies to single-text typing only.");
      }
      if (ttConfirmTextTimeout !== undefined && ttConfirmText === undefined) {
        return errorResult("confirmTextTimeout requires confirmText.");
      }
      if (ttConfirmGoneText !== undefined && fields) {
        return errorResult("Cannot combine confirmGoneText with fields — confirmGoneText applies to single-text typing only.");
      }
      if (ttConfirmGoneTextTimeout !== undefined && ttConfirmGoneText === undefined) {
        return errorResult("confirmGoneTextTimeout requires confirmGoneText.");
      }

      // Resolve windowTitle → numeric index
      let windowIndex = windowIndexRaw;
      if (windowTitle !== undefined) {
        const resolved = await resolveWindowTitle(app, windowTitle);
        if (resolved === null) return errorResult(`No window with title containing "${windowTitle}" found in ${app ?? "frontmost app"}.`);
        windowIndex = resolved;
      }

      // Batch field filling mode
      if (fields) {
        // Validate each entry has field or at
        for (const f of fields) {
          if (!f.field && !f.at) return errorResult("Each fields entry requires either 'field' (AX label) or 'at' ({x,y} coordinates).");
        }
        const batchAppWarn = await activateApp(app);
        // Pre-fetch scaling info once if screenshotCoords used with any at-based entry
        const hasAtEntry = fields.some(f => f.at);
        let batchWinBounds: Awaited<ReturnType<typeof getWindowBounds>> | null = null;
        let batchSsScale = 1;
        if (screenshotCoords && hasAtEntry) {
          if (app) {
            batchWinBounds = await getWindowBounds(app, windowIndexRaw ?? 1);
          }
          if (!batchWinBounds) {
            const displays = await getAllDisplayBounds();
            batchSsScale = getScreenshotScale(displays);
          }
        }
        const results: string[] = [];
        for (const f of fields) {
          // Resolve click coordinates: per-field 'at' coords or AX label lookup
          let fcx: number, fcy: number;
          if (f.at) {
            if (screenshotCoords) {
              if (batchWinBounds) {
                const scale = batchWinBounds.width / 1280;
                fcx = Math.round(batchWinBounds.x + f.at.x * scale);
                fcy = Math.round(batchWinBounds.y + f.at.y * scale);
              } else {
                fcx = Math.round(f.at.x * batchSsScale);
                fcy = Math.round(f.at.y * batchSsScale);
              }
            } else {
              fcx = f.at.x; fcy = f.at.y;
            }
          } else {
            // Find field via AX API (cache-aware)
            const ck = axClickCacheKey(app, f.field!, false, undefined, windowIndex, "input", f.fieldIndex);
            const cached = getAXCacheEntry(ck);
            if (cached) {
              fcx = cached.rawCx; fcy = cached.rawCy;
            } else {
              const findScript = buildAXFindScript({
                processLine: buildAXProcessLine(app),
                text: f.field!, roleFilter: "input", mode: "click", index: f.fieldIndex, window: windowIndex,
              });
              const fr = await execCommand("/usr/bin/osascript", ["-e", findScript], { timeout: 10000 });
              if (fr.exitCode !== 0) return errorResult(`fields: cannot find field "${f.field}": ${fr.stderr}`);
              const fLines = fr.stdout.trimEnd().split("\n");
              if (fLines[0] === "SKIPPED") {
                const count = parseInt(fLines[1], 10);
                const samples = fLines.slice(2).join(", ");
                return errorResult(`fields: field "${f.field}" index ${f.fieldIndex ?? 0} out of range — found ${count} matches: ${samples}`);
              }
              if (fLines[0] !== "FOUND" || fLines.length < 4) {
                return errorResult(`fields: field "${f.field}" not found in ${app || "frontmost app"}`);
              }
              fcx = parseInt(fLines[2], 10); fcy = parseInt(fLines[3], 10);
              if (fLines.length >= 10) {
                setAXCacheEntry(ck, {
                  rawCx: fcx, rawCy: fcy,
                  ex: parseInt(fLines[4], 10), ey: parseInt(fLines[5], 10),
                  ew: parseInt(fLines[6], 10), eh: parseInt(fLines[7], 10),
                  role: fLines[8], enabled: fLines[9] !== "0", elText: fLines[1], ts: Date.now(),
                });
              }
            }
          }
          // Click to focus
          await execCommand("cliclick", [`c:${fcx},${fcy}`]);
          await new Promise(r => setTimeout(r, 80));
          // Clear if requested (per-field overrides global)
          if ((f.clear ?? clear)) {
            await execCommand("/usr/bin/osascript", ["-e",
              'tell application "System Events" to keystroke "a" using command down',
            ], { timeout: 3000 });
            await new Promise(r => setTimeout(r, 30));
          }
          // Type the value
          if (f.value.length > 0) {
            const fHasNonAscii = /[^\x00-\x7F]/.test(f.value);
            const fUsePaste = (f.paste ?? paste) || fHasNonAscii;
            if (fUsePaste) {
              await pbcopyText(f.value);
              await execCommand("/usr/bin/osascript", ["-e",
                'tell application "System Events" to keystroke "v" using command down',
              ], { timeout: 5000 });
            } else {
              const fLines2 = f.value.split("\n");
              const fScript = ['tell application "System Events"'];
              for (let i = 0; i < fLines2.length; i++) {
                if (fLines2[i].length > 0) {
                  const esc = fLines2[i].replace(/\\/g, "\\\\").replace(/"/g, '\\"');
                  fScript.push(`  keystroke "${esc}"`);
                }
                if (i < fLines2.length - 1) fScript.push("  key code 36");
              }
              fScript.push("end tell");
              await execCommand("/usr/bin/osascript", ["-e", fScript.join("\n")], { timeout: 10000 });
            }
          }
          // Tab / submit / escape after field (per-field overrides global; mutually exclusive with each other)
          if (f.escape) {
            await execCommand("cliclick", ["kp:escape"]);
            await new Promise(r => setTimeout(r, 30));
          } else if (f.submit) {
            await execCommand("/usr/bin/osascript", ["-e",
              'tell application "System Events" to key code 36',
            ], { timeout: 3000 });
            await new Promise(r => setTimeout(r, 80));
          } else if (f.tab ?? tab) {
            await execCommand("cliclick", ["kp:tab"]);
            await new Promise(r => setTimeout(r, 30));
          }
          const preview = f.value.length > 40 ? f.value.slice(0, 40) + "…" : f.value;
          const fieldId = f.field ?? `(${fcx},${fcy})`;
          const fieldSuffix = f.submit ? " (submitted)" : f.tab ? " (tabbed)" : f.escape ? " (escaped)" : "";
          results.push(`"${fieldId}": "${preview}"${fieldSuffix}`);
        }
        if (submit) {
          await execCommand("/usr/bin/osascript", ["-e",
            'tell application "System Events" to key code 36',
          ], { timeout: 3000 });
        }
        const [batchExtra] = await Promise.all([afterAction(wait, screenshot)]);
        return textResult(
          `Filled ${fields.length} field${fields.length !== 1 ? "s" : ""}:\n${results.join("\n")}${submit ? " (submitted)" : ""}${batchAppWarn}`,
          ...batchExtra,
        );
      }

      // From here: text is defined (fields mode returned early)
      // Validate conflicting params
      if (charDelay !== undefined && !slowly) {
        return errorResult("charDelay requires slowly:true — it controls the delay between individual character keystrokes.");
      }
      if (charDelay !== undefined && paste) {
        return errorResult("Cannot combine charDelay with paste — paste uses clipboard (no character-by-character typing, so charDelay has no effect). Remove charDelay or use slowly:true without paste.");
      }
      if (slowly && paste) {
        return errorResult("Cannot combine slowly with paste — paste uses clipboard-paste (Cmd+V) which types all text at once; slowly would be silently skipped. Use slowly:true without paste for character-by-character typing, or paste for fast clipboard input.");
      }
      if (verify && submit) {
        return errorResult("Cannot combine verify and submit — verify uses Cmd+A/Cmd+C which would affect form state after submission.");
      }
      if (field && at) {
        return errorResult("Cannot combine field and at — field uses AX API to find and click the input; at clicks a fixed coordinate. Use one or the other.");
      }
      if (screenshotCoords && !at) {
        return errorResult("screenshotCoords requires at — it scales the at x/y coordinates from screenshot pixels to screen pixels. Without at, screenshotCoords has no effect.");
      }
      if (clear && position) {
        return errorResult("Cannot combine clear and position — clear selects all (Cmd+A) before typing, making position (jump to start/end) pointless. Use clear to replace all content, or position to insert at a specific location without clearing.");
      }

      // At this point text is guaranteed defined (fields mode returned early, undefined+no-fields errored above)
      const typedText = text as string;

      // Focus target app if specified
      const appWarn = await activateApp(app);

      // If field specified, find and click the text field via AX API (cache-aware)
      if (field) {
        const effectiveFieldRole = fieldRole ?? "input";
        const fieldCk = axClickCacheKey(app, field, false, undefined, windowIndex, effectiveFieldRole, fieldIndex);
        const cachedField = getAXCacheEntry(fieldCk);
        let cx: number, cy: number;
        if (cachedField) {
          // Cache hit — skip AX tree traversal (~300ms saved on repeat type_text to same field)
          cx = cachedField.rawCx; cy = cachedField.rawCy;
        } else {
          const findScript = buildAXFindScript({
            processLine: buildAXProcessLine(app),
            text: field, roleFilter: effectiveFieldRole, mode: "click", index: fieldIndex, window: windowIndex,
          });
          const r = await axRetryLoop(findScript, "type_text", { text: field, roleFilter: effectiveFieldRole, app, retryTimeout: 3000 });
          if ("error" in r) {
            const diagSuffix = await axScanDiagnostic({ app, searchText: field });
            if (diagSuffix) {
              const c = r.error.content;
              if (c[0]?.type === "text") (c[0] as { type: "text"; text: string }).text += diagSuffix;
            }
            return r.error;
          }
          const fLines = r.output.split("\n");
          if (fLines[0] === "SKIPPED") {
            const count = parseInt(fLines[1], 10);
            const samples = fLines.slice(2).join(", ");
            return errorResult(`type_text field '${field}': index out of range — found ${count} matching inputs: ${samples}`);
          }
          if (fLines[0] !== "FOUND" || fLines.length < 4) {
            return errorResult(`type_text field '${field}': unexpected AX result — field not found in ${app || "frontmost app"}`);
          }
          {
            cx = parseInt(fLines[2], 10); cy = parseInt(fLines[3], 10);
            // Warm the shared AX cache for future ax_click/type_text calls to same field
            if (fLines.length >= 10) {
              setAXCacheEntry(fieldCk, {
                rawCx: cx, rawCy: cy,
                ex: parseInt(fLines[4], 10), ey: parseInt(fLines[5], 10),
                ew: parseInt(fLines[6], 10), eh: parseInt(fLines[7], 10),
                role: fLines[8], enabled: fLines[9] !== "0", elText: fLines[1], ts: Date.now(),
              });
            }
          }
        }
        if (cx >= 0) {
          // App already activated above — just click field
          await execCommand("cliclick", [`c:${cx},${cy}`]);
          await new Promise(r => setTimeout(r, 100)); // let focus settle
        }
      }

      // Click at coordinates to focus target field (if field param not used)
      if (at && !field) {
        let atX = at.x, atY = at.y;
        if (screenshotCoords) {
          const wb = app ? await getWindowBounds(app, windowIndexRaw ?? 1) : null;
          if (wb) {
            const scale = wb.width / 1280;
            atX = Math.round(wb.x + at.x * scale);
            atY = Math.round(wb.y + at.y * scale);
          } else {
            const displays = await getAllDisplayBounds();
            const scale = getScreenshotScale(displays);
            atX = Math.round(at.x * scale);
            atY = Math.round(at.y * scale);
          }
        }
        await execCommand("cliclick", [`c:${atX},${atY}`]);
        await new Promise(r => setTimeout(r, 100)); // let focus settle
      }

      // verifyChange: capture screen hash before typing
      const ttBeforeHash = verifyChange ? await captureScreenHash() : "";

      // Combine escape + clear/position into single osascript call (saves ~100-200ms)
      const preKeys: string[] = [];
      if (escape) { preKeys.push("key code 53", "delay 0.1"); }
      if (clear) { preKeys.push('keystroke "a" using command down'); }
      if (position && !clear) {
        const keyCode = position === "start" ? 126 : 125; // arrow-up : arrow-down
        preKeys.push(`key code ${keyCode} using command down`);
      }
      if (preKeys.length) {
        await execCommand("/usr/bin/osascript", ["-e",
          `tell application "System Events"\n${preKeys.join("\n")}\nend tell`
        ], { timeout: 3000 });
      }

      // userPreKeys: user-specified key sequence before typing (e.g. ['tab', 'arrow-down'])
      if (userPreKeys?.length) {
        for (const key of userPreKeys) {
          const kScript = buildPressKeyAS(key, app ? `process ${JSON.stringify(app)}` : undefined);
          await execCommand("/usr/bin/osascript", ["-e", kScript], { timeout: 3000 });
          await new Promise(r => setTimeout(r, 80));
        }
      }

      // Check if text contains non-ASCII characters (emoji, CJK, accents, etc.)
      // AppleScript keystroke only handles ASCII; use clipboard+paste for Unicode
      const hasNonAscii = /[^\x00-\x7F]/.test(typedText);
      const usePaste = paste || hasNonAscii;

      if (slowly && !usePaste) {
        // Character-by-character typing with configurable delay for triggering autocomplete/keystroke handlers
        const delaySeconds = ((charDelay ?? 50) / 1000).toFixed(3);
        const lines: string[] = [];
        lines.push(`tell application "System Events"`);
        for (const ch of typedText) {
          if (ch === "\n") {
            lines.push(`  key code 36`); // Return key for newlines
            lines.push(`  delay ${delaySeconds}`);
          } else {
            const escapedCh = ch.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
            lines.push(`  keystroke "${escapedCh}"`);
            lines.push(`  delay ${delaySeconds}`);
          }
        }
        lines.push(`end tell`);
        const script = lines.join("\n");
        const result = await execCommand("/usr/bin/osascript", ["-e", script], {
          timeout: Math.max(10000, typedText.length * (charDelay ?? 50) * 1.5),
        });
        if (result.exitCode !== 0) return errorResult(`Slow type failed: ${result.stderr}`);
      } else if (usePaste) {
        // Clipboard-based approach: pbcopy + Cmd+V (works for all Unicode)
        // Must use spawn-based pbcopyText — execFile hangs because pbcopy reads until EOF
        const copyResult = await pbcopyText(typedText);
        if (copyResult.exitCode !== 0) return errorResult(`Failed to copy to clipboard: ${copyResult.stderr}`);
        const pasteResult = await execCommand("/usr/bin/osascript", [
          "-e",
          `tell application "System Events" to keystroke "v" using command down`,
        ], { timeout: 5000 });
        if (pasteResult.exitCode !== 0) return errorResult(`Paste failed: ${pasteResult.stderr}`);
      } else {
        // ASCII path: AppleScript keystroke (preserves key events, works without focus quirks)
        // Split on newlines — keystroke can't type \n, must press Return key instead
        const lines = typedText.split("\n");
        const scriptLines: string[] = [`tell application "System Events"`];
        for (let i = 0; i < lines.length; i++) {
          if (lines[i].length > 0) {
            const escaped = lines[i].replace(/\\/g, "\\\\").replace(/"/g, '\\"');
            scriptLines.push(`  keystroke "${escaped}"`);
          }
          if (i < lines.length - 1) {
            scriptLines.push(`  key code 36`); // Return key
          }
        }
        scriptLines.push(`end tell`);
        const script = scriptLines.join("\n");
        const result = await execCommand("/usr/bin/osascript", ["-e", script], {
          timeout: 10000,
        });

        if (result.exitCode !== 0) {
          // Fallback to cliclick — split on newlines and use kp:return between segments
          const cliArgs: string[] = [];
          for (let i = 0; i < lines.length; i++) {
            if (lines[i].length > 0) {
              cliArgs.push(`t:${lines[i]}`);
            }
            if (i < lines.length - 1) {
              cliArgs.push("kp:return");
            }
          }
          const fallback = await execCommand("cliclick", cliArgs);
          if (fallback.exitCode !== 0) return errorResult(`Type text failed (both AppleScript and cliclick). Grant Accessibility access to the terminal app in System Preferences > Privacy & Security > Accessibility. Error: ${fallback.stderr}`);
        }
      }

      // Verify typed text by select-all + copy + compare clipboard
      let verifyNote = "";
      if (verify) {
        await new Promise(r => setTimeout(r, 100)); // let UI settle
        // Single osascript: Cmd+A, delay, Cmd+C, delay (clipboard populates during this), right-arrow (deselect)
        // The delay 0.1 inside AppleScript ensures clipboard is populated before script returns — no extra JS wait needed
        await execCommand("/usr/bin/osascript", ["-e",
          `tell application "System Events"\nkeystroke "a" using command down\ndelay 0.05\nkeystroke "c" using command down\ndelay 0.1\nkey code 124\nend tell`
        ], { timeout: 5000 });
        const clipResult = await execCommand("/usr/bin/pbpaste", [], { timeout: 3000 });
        const clipboard = clipResult.stdout;
        if (clipboard === typedText) {
          verifyNote = " [verified: match]";
        } else {
          verifyNote = ` [verified: MISMATCH — expected "${typedText.length > 50 ? typedText.slice(0, 50) + "..." : typedText}", got "${clipboard.length > 50 ? clipboard.slice(0, 50) + "..." : clipboard}"]`;
        }
      }

      // Submit (Enter) and/or Tab — combined into one osascript call if both
      if (submit || tab) {
        const keys: string[] = [];
        if (submit) keys.push("key code 36");
        if (tab) keys.push("key code 48");
        await execCommand("/usr/bin/osascript", ["-e",
          `tell application "System Events"\n${keys.join("\n")}\nend tell`
        ], { timeout: 3000 });
      }

      // Parallelize: returnValue (readFocusedElement) + afterAction (both read-only post-typing)
      const [fe, extra] = await Promise.all([
        returnValue ? readFocusedElement(app) : Promise.resolve(null),
        afterAction(wait, screenshot),
      ]);
      let rvNote = "";
      if (fe?.value !== undefined) {
        const fv = fe.value;
        rvNote = ` [fieldValue: "${fv.length > 80 ? fv.slice(0, 80) + "..." : fv}"]`;
      }
      const slowlyNote = (slowly && usePaste) ? " (Note: slowly ignored — used clipboard paste)" : "";
      const pasteNote = (paste && !hasNonAscii) ? " (pasted)" : "";
      const tabNote = tab ? " (tabbed)" : "";
      // verifyChange: capture after-hash and compare
      let ttChangeNote = "";
      if (verifyChange && ttBeforeHash) {
        await new Promise(r => setTimeout(r, 300));
        const afterHash = await captureScreenHash();
        const screenChanged = afterHash !== "" && afterHash !== ttBeforeHash;
        ttChangeNote = ` screenChanged:${screenChanged}`;
      }
      // thenReadAttr: read named AX attribute from globally focused element after typing
      let ttReadNote = "";
      if (ttThenReadAttr !== undefined) {
        const traName = JSON.stringify(ttThenReadAttr);
        const traScript = `ObjC.import('ApplicationServices');var s=$.AXUIElementCreateSystemWide();var fR=Ref();var c=$.AXUIElementCopyAttributeValue(s,'AXFocusedUIElement',fR);if(c!==0){'NONE'}else{var focused=fR[0];if(!focused){'NONE'}else{var vR=Ref();var c2=$.AXUIElementCopyAttributeValue(focused,${traName},vR);if(c2!==0){'ERR:'+c2}else{var v=ObjC.unwrap(vR[0]);v===null||v===undefined?'NULL':String(v)}}}`;
        const traR = await execCommand("/usr/bin/osascript", ["-l", "JavaScript", "-e", traScript], { timeout: 3000 });
        const raw = traR.stdout.trim();
        const ttReadAttrValue = raw === "NULL" ? null : (raw.startsWith("ERR:") || raw === "NONE" || raw === "") ? undefined : raw;
        if (ttReadAttrValue !== undefined) {
          ttReadNote = `\n${ttThenReadAttr}: ${ttReadAttrValue}`;
        }
      }
      // confirmText: poll AX tree until specified text APPEARS after typing
      let ttConfirmInfo: { confirmed: boolean; confirmedAfterMs?: number } | undefined;
      if (ttConfirmText !== undefined) {
        const confirmScript = buildAXFindScript({
          processLine: buildAXProcessLine(app),
          text: ttConfirmText, mode: "click",
        });
        const confirmDeadline = Date.now() + (ttConfirmTextTimeout ?? 3000);
        const confirmMs = Date.now();
        while (Date.now() < confirmDeadline) {
          await new Promise(r => setTimeout(r, 300));
          const cr = await execCommand("/usr/bin/osascript", ["-e", confirmScript], { timeout: 5000 });
          if (cr.exitCode === 0 && cr.stdout.trimEnd().startsWith("FOUND")) {
            ttConfirmInfo = { confirmed: true, confirmedAfterMs: Date.now() - confirmMs };
            break;
          }
        }
        if (!ttConfirmInfo) ttConfirmInfo = { confirmed: false };
      }
      // confirmGoneText: poll AX tree until specified text DISAPPEARS after typing
      let ttConfirmGoneInfo: { confirmGone: boolean; confirmGoneAfterMs?: number } | undefined;
      if (ttConfirmGoneText !== undefined) {
        const confirmGoneScript = buildAXFindScript({
          processLine: buildAXProcessLine(app),
          text: ttConfirmGoneText, mode: "click",
        });
        const confirmGoneDeadline = Date.now() + (ttConfirmGoneTextTimeout ?? 3000);
        const confirmGoneMs = Date.now();
        while (Date.now() < confirmGoneDeadline) {
          await new Promise(r => setTimeout(r, 300));
          const cgr = await execCommand("/usr/bin/osascript", ["-e", confirmGoneScript], { timeout: 5000 });
          if (cgr.exitCode !== 0 || !cgr.stdout.trimEnd().startsWith("FOUND")) {
            ttConfirmGoneInfo = { confirmGone: true, confirmGoneAfterMs: Date.now() - confirmGoneMs };
            break;
          }
        }
        if (!ttConfirmGoneInfo) ttConfirmGoneInfo = { confirmGone: false };
      }
      const confirmNote = ttConfirmInfo ? `\nconfirmText: ${JSON.stringify(ttConfirmInfo)}` : "";
      const confirmGoneNote = ttConfirmGoneInfo ? `\nconfirmGoneText: ${JSON.stringify(ttConfirmGoneInfo)}` : "";
      return textResult(`Typed: "${typedText}"${submit ? " (submitted)" : ""}${tabNote}${pasteNote}${slowlyNote}${verifyNote}${rvNote}${ttChangeNote}${ttReadNote}${confirmNote}${confirmGoneNote}${appWarn}`, ...extra);
    }
  );

  server.registerTool(
    "press_key",
    {
      title: "Press Key",
      description:
        "Press a key or key combination. Named keys: return, tab, esc, delete, fwd-delete, space, arrow-up, arrow-down, arrow-left, arrow-right, home, end, page-up, page-down, f1-f16, enter. Single characters: 'a', 'c', '1', etc. Modifiers: cmd, ctrl, alt, shift, fn. Example: key='c' modifiers=['cmd'] for Cmd+C. Use 'field' to focus a named AX input before pressing (e.g. press Delete in the Search field). Use 'at' to click coordinates first. Requires Accessibility permissions.",
      inputSchema: z.object({
        key: z
          .string()
          .optional()
          .describe(
            "Named key (e.g. 'return', 'tab', 'space', 'f1') or single character (e.g. 'a', 'c', '1'). " +
            "Also accepts combo notation like 'cmd+shift+s' or 'ctrl+c' — modifiers are auto-extracted (overrides 'modifiers' param). Required unless 'sequence' is provided."
          ),
        sequence: z.array(z.string()).optional()
          .describe("Array of key combos to press in order. Each uses combo notation (e.g. ['cmd+a', 'cmd+c', 'esc']). Delay between steps = 'delay' param (default 100ms). Overrides 'key'. Saves multiple press_key calls for multi-step shortcuts."),
        modifiers: z
          .array(z.enum(["cmd", "ctrl", "alt", "shift", "fn"]))
          .optional()
          .describe(
            "Modifier keys to hold while pressing the key (e.g. ['cmd', 'shift'])"
          ),
        app: z.string().optional()
          .describe("App to send keypress to. If provided, activates this app first to ensure it receives the keystroke."),
        count: z
          .number()
          .int()
          .min(1)
          .max(100)
          .optional()
          .default(1)
          .describe("Number of times to press the key (1-100). Default 1. Useful for repeating arrow keys, delete, etc."),
        delay: z
          .number()
          .int()
          .min(10)
          .max(2000)
          .optional()
          .describe("Delay in ms between repeated keypresses when count > 1. Default 30ms. Increase for apps that need processing time between keystrokes."),
        wait: z
          .number()
          .optional()
          .describe("Milliseconds to wait after the keypress. Useful for letting UI react."),
        screenshot: z
          .boolean()
          .optional()
          .describe("If true, capture a screenshot after the keypress and include it in the response."),
        clipboard: z
          .boolean()
          .optional()
          .describe("If true, read and return clipboard content after the keypress. Useful after Cmd+C to get copied text in one call."),
        focusedElement: z
          .boolean()
          .optional()
          .describe("If true, report the currently focused AX element after the keypress. Shows role, title, value. Useful after Tab/Shift+Tab to verify focus moved to the right field."),
        field: z.string().optional()
          .describe("AX text field label/placeholder to focus before pressing the key. Finds the input field via Accessibility API and clicks it. Useful for pressing Delete/Return/arrows in a named field without a separate ax_click call. Example: field:'Search' then key:'delete' clears the Search field."),
        fieldIndex: z.number().int().min(0).optional()
          .describe("0-based index when multiple fields share the same label/placeholder. field:'Name', fieldIndex:1 targets the second 'Name' field."),
        fieldRole: z.string().optional()
          .describe("AX role filter when searching for the field (default: 'input' matches all text inputs). Use 'search' for AXSearchField only, 'textarea' for AXTextArea, 'text' for AXTextField."),
        window: z.number().int().min(1).optional()
          .describe("Window index (1-based) to search for the field in. Defaults to 1 (frontmost window). Use when an app has multiple windows with the same field labels."),
        windowTitle: z.string().optional()
          .describe("Target window by title substring instead of index. E.g. windowTitle:'My Document' finds the window whose title contains 'My Document'. Cannot combine with 'window'."),
        at: z.object({
          x: z.number().describe("X coordinate in screen pixels (or screenshot pixels if screenshotCoords:true)"),
          y: z.number().describe("Y coordinate in screen pixels (or screenshot pixels if screenshotCoords:true)"),
        }).optional()
          .describe("Click at these screen coordinates before pressing the key. Useful for focusing a specific element before sending a keypress. Ignored if field is also provided."),
        screenshotCoords: z.boolean().optional()
          .describe("If true, the 'at' x/y coordinates are in screenshot pixel space and will be automatically scaled to screen coordinates. With 'app', uses window-based scaling (screen_x = window.x + ss_x × window.width/1280)."),
        thenReadAttr: z.string().optional()
          .describe("After pressing the key, read the named AX attribute from the currently focused element (AXFocusedUIElement). E.g. 'AXTitle' to read selected item name after arrow-down, 'AXPlaceholderValue' to identify the next field after Tab. Returns {thenReadAttr, thenReadAttrValue} in result. Cannot combine with focusedElement."),
        verifyChange: z.boolean().optional()
          .describe("If true, captures a screen hash before and after the keypress to detect whether the UI changed. Returns {screenChanged:bool} in result. Adds ~400ms overhead."),
        confirmText: z.string().optional()
          .describe("After pressing the key, poll the AX tree until this text APPEARS (or timeout). Returns confirmText:{confirmed,confirmedAfterMs?}. Useful for: press Enter to submit → wait for 'Success', press Delete → wait for confirmation dialog."),
        confirmTextTimeout: z.number().int().min(100).optional()
          .describe("Max ms to wait for confirmText to appear (default 3000). Requires confirmText."),
        confirmGoneText: z.string().optional()
          .describe("After pressing the key, poll the AX tree until this text DISAPPEARS (or timeout). Returns confirmGoneText:{confirmGone,confirmGoneAfterMs?}. Useful for: press Escape → wait for dialog to dismiss, press Delete → wait for item to vanish."),
        confirmGoneTextTimeout: z.number().int().min(100).optional()
          .describe("Max ms to wait for confirmGoneText to disappear (default 3000). Requires confirmGoneText."),
      }),
    },
    async ({ key: rawKey, sequence, modifiers: rawModifiers, app, count, delay: keyDelay, wait, screenshot, clipboard, focusedElement, field, fieldIndex, fieldRole, window: windowIndexRaw, windowTitle, at, screenshotCoords, thenReadAttr, verifyChange, confirmText: pkConfirmText, confirmTextTimeout: pkConfirmTextTimeout, confirmGoneText: pkConfirmGoneText, confirmGoneTextTimeout: pkConfirmGoneTextTimeout }) => {
      // Validate conflicting params before any side effects
      if (sequence && sequence.length > 0 && rawKey) {
        return errorResult("Cannot use both 'key' and 'sequence'. Use 'sequence' for multi-step combos, or 'key' for a single keypress.");
      }
      if (!rawKey && !(sequence && sequence.length > 0)) {
        return errorResult("Either 'key' or 'sequence' is required.");
      }
      if (screenshotCoords && !at) {
        return errorResult("screenshotCoords requires at — it scales the at x/y coordinates from screenshot pixels to screen pixels. Without at, screenshotCoords has no effect.");
      }
      if (field && at) {
        return errorResult("Cannot combine field and at — field finds the input via AX label and clicks it, at clicks by coordinates. Use one or the other.");
      }
      if (fieldIndex !== undefined && !field) {
        return errorResult("fieldIndex requires field — it specifies which field to use when multiple share the same label.");
      }
      if (sequence && sequence.length > 0 && count > 1) {
        return errorResult("Cannot combine sequence with count > 1 — sequence runs each step once. To repeat the whole sequence, call press_key multiple times or expand the sequence array.");
      }
      if (sequence && sequence.length > 0 && rawModifiers && rawModifiers.length > 0) {
        return errorResult("Cannot combine sequence with modifiers — each step in sequence uses combo notation (e.g. 'cmd+a'). Add modifiers inline to each step instead.");
      }
      if (keyDelay !== undefined && count <= 1 && !(sequence && sequence.length > 0)) {
        return errorResult("delay requires count > 1 or sequence — it controls the pause between repeated keypresses or between sequence steps. Without repetition or a sequence, there is no delay to apply.");
      }
      if (windowIndexRaw !== undefined && windowTitle !== undefined) {
        return errorResult("Cannot combine window and windowTitle — both specify the target window. Use one or the other.");
      }
      if ((windowIndexRaw !== undefined || windowTitle !== undefined) && !field) {
        return errorResult("window/windowTitle requires field — window targeting only applies to AX field lookup.");
      }
      if (thenReadAttr !== undefined && focusedElement) {
        return errorResult("Cannot combine thenReadAttr and focusedElement — both read from the focused element after keypress. Use thenReadAttr for a specific attribute, or focusedElement for role/title/value summary.");
      }
      if (verifyChange && sequence && sequence.length > 0) {
        return errorResult("Cannot combine verifyChange with sequence — verifyChange applies to single keypresses only.");
      }
      if (pkConfirmTextTimeout !== undefined && pkConfirmText === undefined) {
        return errorResult("confirmTextTimeout requires confirmText.");
      }
      if (pkConfirmGoneTextTimeout !== undefined && pkConfirmGoneText === undefined) {
        return errorResult("confirmGoneTextTimeout requires confirmGoneText.");
      }

      // Resolve windowTitle → numeric index
      let windowIndex = windowIndexRaw;
      if (windowTitle !== undefined) {
        const resolved = await resolveWindowTitle(app, windowTitle);
        if (resolved === null) return errorResult(`No window with title containing "${windowTitle}" found in ${app ?? "frontmost app"}.`);
        windowIndex = resolved;
      }

      let appWarn = "";
      // Find and click a named AX field to focus it before keypress
      if (field) {
        appWarn = await activateApp(app);
        const effectivePKFieldRole = fieldRole ?? "input";
        const fieldCk = axClickCacheKey(app, field, false, undefined, windowIndex, effectivePKFieldRole, fieldIndex);
        const cachedField = getAXCacheEntry(fieldCk);
        let cx: number, cy: number;
        if (cachedField) {
          cx = cachedField.rawCx; cy = cachedField.rawCy;
        } else {
          const findScript = buildAXFindScript({
            processLine: buildAXProcessLine(app),
            text: field, roleFilter: effectivePKFieldRole, mode: "click", index: fieldIndex, window: windowIndex,
          });
          const r = await axRetryLoop(findScript, "press_key", { text: field, roleFilter: effectivePKFieldRole, app, retryTimeout: 3000 });
          if ("error" in r) {
            const diagSuffix = await axScanDiagnostic({ app, searchText: field });
            if (diagSuffix) {
              const c = r.error.content;
              if (c[0]?.type === "text") (c[0] as { type: "text"; text: string }).text += diagSuffix;
            }
            return r.error;
          }
          const fLines = r.output.split("\n");
          if (fLines[0] === "SKIPPED") {
            const count2 = parseInt(fLines[1], 10);
            const samples = fLines.slice(2).join(", ");
            return errorResult(`press_key field '${field}': index out of range — found ${count2} matching inputs: ${samples}`);
          }
          if (fLines[0] !== "FOUND" || fLines.length < 4) {
            return errorResult(`press_key field '${field}': field not found in ${app || "frontmost app"}`);
          }
          cx = parseInt(fLines[2], 10); cy = parseInt(fLines[3], 10);
          if (fLines.length >= 10) {
            setAXCacheEntry(fieldCk, {
              rawCx: cx, rawCy: cy,
              ex: parseInt(fLines[4], 10), ey: parseInt(fLines[5], 10),
              ew: parseInt(fLines[6], 10), eh: parseInt(fLines[7], 10),
              role: fLines[8], enabled: fLines[9] !== "0", elText: fLines[1], ts: Date.now(),
            });
          }
        }
        await execCommand("cliclick", [`c:${cx},${cy}`]);
        await new Promise(r => setTimeout(r, 100));
      }

      // Click at coordinates to focus target before keypress
      if (at) {
        appWarn = await activateApp(app);
        let atX = at.x, atY = at.y;
        if (screenshotCoords) {
          const wb = app ? await getWindowBounds(app, windowIndexRaw ?? 1) : null;
          if (wb) {
            const scale = wb.width / 1280;
            atX = Math.round(wb.x + at.x * scale);
            atY = Math.round(wb.y + at.y * scale);
          } else {
            const displays = await getAllDisplayBounds();
            const scale = getScreenshotScale(displays);
            atX = Math.round(at.x * scale);
            atY = Math.round(at.y * scale);
          }
        }
        await execCommand("cliclick", [`c:${atX},${atY}`]);
        await new Promise(r => setTimeout(r, 100));
      }

      // Sequence mode: batch all key combos into single AppleScript call
      if (sequence && sequence.length > 0) {
        if (!appWarn) appWarn = await activateApp(app);
        const stepDelay = keyDelay ?? 100;
        const delaySeconds = (stepDelay / 1000).toFixed(3);
        const lines: string[] = [];
        const pressed: string[] = [];
        for (let i = 0; i < sequence.length; i++) {
          if (i > 0) lines.push(`delay ${delaySeconds}`);
          const { key: sk, modifiers: sm } = parseComboKey(sequence[i]);
          lines.push(buildASKeyAction(sk, sm));
          pressed.push(sm?.length ? `${sm.join("+")}+${sk}` : sk);
        }
        const batchScript = `tell application "System Events"\n${lines.join("\n")}\nend tell`;
        const batchResult = await execCommand("/usr/bin/osascript", ["-e", batchScript], {
          timeout: Math.max(5000, sequence.length * stepDelay + 2000),
        });
        if (batchResult.exitCode !== 0) {
          // Fallback: try one-by-one with cliclick
          for (let i = 0; i < sequence.length; i++) {
            if (i > 0) await new Promise(r => setTimeout(r, stepDelay));
            const { key: sk, modifiers: sm } = parseComboKey(sequence[i]);
            const cli = await pressKeyCliclick(sk, sm);
            if (!cli.success) {
              return errorResult(`Sequence step ${i + 1} ("${sequence[i]}") failed: ${cli.error}`);
            }
          }
        }
        // Parallelize: clipboard read, focused element read, afterAction (all independent post-sequence reads)
        const seqClipPromise = clipboard
          ? new Promise<string>(r => setTimeout(r, 100)).then(() => execCommand("/usr/bin/pbpaste", [], { timeout: 3000 })).then(cr => cr.stdout)
          : Promise.resolve("");
        const seqFePromise = focusedElement ? readFocusedElement(app) : Promise.resolve(null);
        const [seqClipText, seqFe, extra] = await Promise.all([seqClipPromise, seqFePromise, afterAction(wait, screenshot)]);
        const clipStr = clipboard ? formatClipboard(seqClipText) : "";
        const focusStr = seqFe ? `\nFocused: ${JSON.stringify(seqFe)}` : "";
        return textResult(`Pressed sequence: ${pressed.join(" → ")}${clipStr}${focusStr}${appWarn}`, ...extra);
      }

      // Parse combo notation like "cmd+shift+s"
      const parsed = parseComboKey(rawKey!);
      const key = parsed.key;
      const modifiers = parsed.modifiers ?? rawModifiers;

      // Focus target app if specified
      if (!appWarn) appWarn = await activateApp(app);

      const repeat = count ?? 1;
      const desc = modifiers?.length ? `${modifiers.join("+")}+${key}` : key;

      // verifyChange: capture screen hash before keypress
      const beforeHash = verifyChange ? await captureScreenHash() : "";

      if (repeat > 1) {
        // Batch multiple presses into a single AppleScript call for performance
        const keyAction = buildASKeyAction(key, modifiers);
        const delaySeconds = ((keyDelay ?? 30) / 1000).toFixed(3);
        const batchScript = `tell application "System Events"\nrepeat ${repeat} times\n${keyAction}\ndelay ${delaySeconds}\nend repeat\nend tell`;
        const batchResult = await execCommand("/usr/bin/osascript", ["-e", batchScript], {
          timeout: Math.max(5000, repeat * 100),
        });
        if (batchResult.exitCode !== 0) {
          // Fallback to cliclick one-by-one
          for (let i = 0; i < repeat; i++) {
            const cli = await pressKeyCliclick(key, modifiers);
            if (!cli.success) return errorResult(`Press key failed on repeat ${i + 1}/${repeat}. Grant Accessibility access. Error: ${cli.error}`);
          }
        }
      } else {
        // Single press: try AppleScript, fall back to cliclick
        const as = await pressKeyAppleScript(key, modifiers);
        if (!as.success) {
          const cli = await pressKeyCliclick(key, modifiers);
          if (!cli.success) return errorResult(`Press key failed. Grant Accessibility access to the terminal app in System Preferences > Privacy & Security > Accessibility. Error: ${cli.error}`);
        }
      }

      // Parallelize: clipboard read, focused element read, and afterAction (all independent post-keypress reads)
      const clipPromise = clipboard
        ? new Promise<string>(r => setTimeout(r, 100)).then(() => execCommand("/usr/bin/pbpaste", [], { timeout: 3000 })).then(cr => cr.stdout)
        : Promise.resolve("");
      const fePromise = focusedElement
        ? readFocusedElement(app)
        : Promise.resolve(null);
      const [clipboardText, fe, extra] = await Promise.all([clipPromise, fePromise, afterAction(wait, screenshot)]);
      const focusStr = fe ? `\nFocused: ${JSON.stringify(fe)}` : "";
      const countStr = repeat > 1 ? ` (×${repeat})` : "";
      const clipStr = clipboard ? formatClipboard(clipboardText) : "";
      // verifyChange: capture after-hash and compare
      let screenChanged: boolean | undefined;
      if (verifyChange && beforeHash) {
        await new Promise(r => setTimeout(r, 300));
        const afterHash = await captureScreenHash();
        screenChanged = afterHash !== "" && afterHash !== beforeHash;
      }
      // thenReadAttr: read named AX attribute from globally focused element after keypress
      let pkReadNote = "";
      if (thenReadAttr !== undefined) {
        const traName = JSON.stringify(thenReadAttr);
        const traScript = `ObjC.import('ApplicationServices');var s=$.AXUIElementCreateSystemWide();var fR=Ref();var c=$.AXUIElementCopyAttributeValue(s,'AXFocusedUIElement',fR);if(c!==0){'NONE'}else{var focused=fR[0];if(!focused){'NONE'}else{var vR=Ref();var c2=$.AXUIElementCopyAttributeValue(focused,${traName},vR);if(c2!==0){'ERR:'+c2}else{var v=ObjC.unwrap(vR[0]);v===null||v===undefined?'NULL':String(v)}}}`;
        const traR = await execCommand("/usr/bin/osascript", ["-l", "JavaScript", "-e", traScript], { timeout: 3000 });
        const raw = traR.stdout.trim();
        const thenReadAttrValue = raw === "NULL" ? null : (raw.startsWith("ERR:") || raw === "NONE" || raw === "") ? undefined : raw;
        if (thenReadAttrValue !== undefined) {
          pkReadNote = `\n${thenReadAttr}: ${thenReadAttrValue}`;
        }
      }
      const changeNote = screenChanged !== undefined ? ` screenChanged:${screenChanged}` : "";
      // confirmText: poll AX tree until specified text APPEARS after keypress
      let pkConfirmInfo: { confirmed: boolean; confirmedAfterMs?: number } | undefined;
      if (pkConfirmText !== undefined) {
        const confirmScript = buildAXFindScript({
          processLine: buildAXProcessLine(app),
          text: pkConfirmText, mode: "click",
        });
        const confirmDeadline = Date.now() + (pkConfirmTextTimeout ?? 3000);
        const confirmMs = Date.now();
        while (Date.now() < confirmDeadline) {
          await new Promise(r => setTimeout(r, 300));
          const cr = await execCommand("/usr/bin/osascript", ["-e", confirmScript], { timeout: 5000 });
          if (cr.exitCode === 0 && cr.stdout.trimEnd().startsWith("FOUND")) {
            pkConfirmInfo = { confirmed: true, confirmedAfterMs: Date.now() - confirmMs };
            break;
          }
        }
        if (!pkConfirmInfo) pkConfirmInfo = { confirmed: false };
      }
      // confirmGoneText: poll AX tree until specified text DISAPPEARS after keypress
      let pkConfirmGoneInfo: { confirmGone: boolean; confirmGoneAfterMs?: number } | undefined;
      if (pkConfirmGoneText !== undefined) {
        const confirmGoneScript = buildAXFindScript({
          processLine: buildAXProcessLine(app),
          text: pkConfirmGoneText, mode: "click",
        });
        const confirmGoneDeadline = Date.now() + (pkConfirmGoneTextTimeout ?? 3000);
        const confirmGoneMs = Date.now();
        while (Date.now() < confirmGoneDeadline) {
          await new Promise(r => setTimeout(r, 300));
          const cgr = await execCommand("/usr/bin/osascript", ["-e", confirmGoneScript], { timeout: 5000 });
          if (cgr.exitCode !== 0 || !cgr.stdout.trimEnd().startsWith("FOUND")) {
            pkConfirmGoneInfo = { confirmGone: true, confirmGoneAfterMs: Date.now() - confirmGoneMs };
            break;
          }
        }
        if (!pkConfirmGoneInfo) pkConfirmGoneInfo = { confirmGone: false };
      }
      const pkConfirmNote = pkConfirmInfo ? `\nconfirmText: ${JSON.stringify(pkConfirmInfo)}` : "";
      const pkConfirmGoneNote = pkConfirmGoneInfo ? `\nconfirmGoneText: ${JSON.stringify(pkConfirmGoneInfo)}` : "";
      return textResult(`Pressed: ${desc}${countStr}${clipStr}${focusStr}${pkReadNote}${changeNote}${pkConfirmNote}${pkConfirmGoneNote}${appWarn}`, ...extra);
    }
  );
}
