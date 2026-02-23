import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { execCommand, activateApp } from "../utils/exec.js";
import { afterAction } from "../utils/capture.js";
import { pbcopyText } from "../utils/pbcopy.js";
import { buildAXProcessLine, buildAXFindScript, axRetryLoop } from "./window/ax-helpers.js";

// Map named keys to AppleScript key codes
const KEY_CODE_MAP: Record<string, number> = {
  "return": 36, "tab": 48, "space": 49, "delete": 51,
  "esc": 53, "fwd-delete": 117,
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

async function pressKeyAppleScript(
  key: string,
  modifiers?: string[]
): Promise<{ success: boolean; error?: string }> {
  const modStr =
    modifiers && modifiers.length > 0
      ? " using {" + modifiers.map((m) => MODIFIER_MAP[m]).join(", ") + "}"
      : "";

  let script: string;
  const keyCode = KEY_CODE_MAP[key];
  if (keyCode !== undefined) {
    script = `tell application "System Events" to key code ${keyCode}${modStr}`;
  } else {
    const escaped = key.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
    script = `tell application "System Events" to keystroke "${escaped}"${modStr}`;
  }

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
  const isNamedKey = CLICLICK_NAMED_KEYS.has(key);
  const args: string[] = [];

  if (modifiers && modifiers.length > 0) {
    for (const mod of modifiers) {
      args.push(`kd:${mod}`);
    }
  }

  if (isNamedKey) {
    args.push(`kp:${key}`);
  } else {
    args.push(`t:${key}`);
  }

  if (modifiers && modifiers.length > 0) {
    for (const mod of [...modifiers].reverse()) {
      args.push(`ku:${mod}`);
    }
  }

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
        text: z.string().describe("The text to type"),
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
        app: z.string().optional()
          .describe("App to send keystrokes to. If provided, activates this app first to ensure it receives the text."),
        field: z.string().optional()
          .describe("AX text field label/placeholder to focus before typing. Finds the input field via Accessibility API and clicks it. Combines ax_click + type_text in one call. Example: field:'Search' types into the Search field."),
        at: z.object({
          x: z.number().describe("X coordinate in screen pixels"),
          y: z.number().describe("Y coordinate in screen pixels"),
        }).optional()
          .describe("Click at these screen coordinates before typing to focus the target field. Simpler than field param when you already know coordinates (e.g. from read_ui). Ignored if field is also provided."),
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
      }),
    },
    async ({ text, slowly, charDelay, submit, tab, clear, position, escape, app, field, at, wait, paste, verify, returnValue, screenshot }) => {
      // Focus target app if specified
      const appWarn = await activateApp(app);

      // Press Escape first to dismiss autocomplete/popups
      if (escape) {
        await execCommand("/usr/bin/osascript", ["-e",
          `tell application "System Events" to key code 53`
        ], { timeout: 3000 });
        await new Promise(r => setTimeout(r, 100));
      }

      // If field specified, find and click the text field via AX API
      if (field) {
        const findScript = buildAXFindScript({
          processLine: buildAXProcessLine(app),
          text: field, roleFilter: "input", mode: "click",
        });
        const r = await axRetryLoop(findScript, "type_text", { text: field, roleFilter: "input", app, retryTimeout: 3000 });
        if ("error" in r) return r.error;
        const fLines = r.output.split("\n");
        if (fLines[0] === "FOUND" && fLines.length >= 4) {
          const cx = parseInt(fLines[2], 10);
          const cy = parseInt(fLines[3], 10);
          // Activate app and click field
          await activateApp(app);
          await execCommand("cliclick", [`c:${cx},${cy}`]);
          await new Promise(r => setTimeout(r, 100)); // let focus settle
        }
      }

      // Click at coordinates to focus target field (if field param not used)
      if (at && !field) {
        await execCommand("cliclick", [`c:${at.x},${at.y}`]);
        await new Promise(r => setTimeout(r, 100)); // let focus settle
      }

      // Optional: select all first to replace existing content
      if (clear) {
        await execCommand("/usr/bin/osascript", ["-e", `tell application "System Events" to keystroke "a" using command down`], { timeout: 3000 });
      }

      // Move cursor to start or end of field
      if (position && !clear) {
        const keyCode = position === "start" ? 126 : 125; // arrow-up : arrow-down
        await execCommand("/usr/bin/osascript", ["-e",
          `tell application "System Events" to key code ${keyCode} using command down`
        ], { timeout: 3000 });
      }

      // Check if text contains non-ASCII characters (emoji, CJK, accents, etc.)
      // AppleScript keystroke only handles ASCII; use clipboard+paste for Unicode
      const hasNonAscii = /[^\x00-\x7F]/.test(text);
      const usePaste = paste || hasNonAscii;

      if (slowly && !usePaste) {
        // Character-by-character typing with configurable delay for triggering autocomplete/keystroke handlers
        const delaySeconds = ((charDelay ?? 50) / 1000).toFixed(3);
        const lines: string[] = [];
        lines.push(`tell application "System Events"`);
        for (const ch of text) {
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
          timeout: Math.max(10000, text.length * 100),
        });
        if (result.exitCode !== 0) {
          return {
            content: [{ type: "text", text: `Slow type failed: ${result.stderr}` }],
            isError: true,
          };
        }
      } else if (usePaste) {
        // Clipboard-based approach: pbcopy + Cmd+V (works for all Unicode)
        // Must use spawn-based pbcopyText — execFile hangs because pbcopy reads until EOF
        const copyResult = await pbcopyText(text);
        if (copyResult.exitCode !== 0) {
          return {
            content: [{ type: "text", text: `Failed to copy to clipboard: ${copyResult.stderr}` }],
            isError: true,
          };
        }
        const pasteResult = await execCommand("/usr/bin/osascript", [
          "-e",
          `tell application "System Events" to keystroke "v" using command down`,
        ], { timeout: 5000 });
        if (pasteResult.exitCode !== 0) {
          return {
            content: [{ type: "text", text: `Paste failed: ${pasteResult.stderr}` }],
            isError: true,
          };
        }
      } else {
        // ASCII path: AppleScript keystroke (preserves key events, works without focus quirks)
        // Split on newlines — keystroke can't type \n, must press Return key instead
        const lines = text.split("\n");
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
          if (fallback.exitCode !== 0) {
            return {
              content: [
                {
                  type: "text",
                  text: `Type text failed (both AppleScript and cliclick). Grant Accessibility access to the terminal app in System Preferences > Privacy & Security > Accessibility. Error: ${fallback.stderr}`,
                },
              ],
              isError: true,
            };
          }
        }
      }

      // Verify typed text by select-all + copy + compare clipboard
      let verifyNote = "";
      if (verify) {
        await new Promise(r => setTimeout(r, 100)); // let UI settle
        // Cmd+A to select all
        await execCommand("/usr/bin/osascript", ["-e", `tell application "System Events" to keystroke "a" using command down`], { timeout: 3000 });
        await new Promise(r => setTimeout(r, 50));
        // Cmd+C to copy
        await execCommand("/usr/bin/osascript", ["-e", `tell application "System Events" to keystroke "c" using command down`], { timeout: 3000 });
        await new Promise(r => setTimeout(r, 100)); // clipboard needs time
        // Read clipboard
        const clipResult = await execCommand("/usr/bin/pbpaste", [], { timeout: 3000 });
        const clipboard = clipResult.stdout;
        // Deselect by pressing right arrow (moves cursor to end without changing text)
        await execCommand("/usr/bin/osascript", ["-e", `tell application "System Events" to key code 124`], { timeout: 3000 });
        if (clipboard === text) {
          verifyNote = " [verified: match]";
        } else {
          verifyNote = ` [verified: MISMATCH — expected "${text.length > 50 ? text.slice(0, 50) + "..." : text}", got "${clipboard.length > 50 ? clipboard.slice(0, 50) + "..." : clipboard}"]`;
        }
      }

      // Submit by pressing Enter if requested
      if (submit) {
        await execCommand("/usr/bin/osascript", ["-e", `tell application "System Events" to key code 36`], { timeout: 3000 });
      }

      // Tab to next field if requested
      if (tab) {
        await execCommand("/usr/bin/osascript", ["-e", `tell application "System Events" to key code 48`], { timeout: 3000 });
      }

      // Read focused field value via AX (non-destructive verification)
      let rvNote = "";
      if (returnValue) {
        try {
          const rvScript = `tell application "System Events"\n` +
            (app ? `tell process ${JSON.stringify(app)}\n` : `set fp to first application process whose frontmost is true\ntell fp\n`) +
            `set fe to value of attribute "AXFocusedUIElement"\nif fe is not missing value then\n` +
            `set v to ""\ntry\nset v to value of fe as string\nend try\nreturn v\nelse\nreturn "NO_FOCUS"\nend if\nend tell\nend tell`;
          const rvR = await execCommand("/usr/bin/osascript", ["-e", rvScript], { timeout: 3000 });
          if (rvR.exitCode === 0 && rvR.stdout.trim() !== "NO_FOCUS") {
            const fieldValue = rvR.stdout.trimEnd();
            rvNote = ` [fieldValue: "${fieldValue.length > 80 ? fieldValue.slice(0, 80) + "..." : fieldValue}"]`;
          }
        } catch { /* ignore */ }
      }

      const extra = await afterAction(wait, screenshot);
      const slowlyNote = (slowly && usePaste) ? " (Note: slowly ignored — used clipboard paste)" : "";
      const pasteNote = (paste && !hasNonAscii) ? " (pasted)" : "";
      const tabNote = tab ? " (tabbed)" : "";
      return {
        content: [{ type: "text", text: `Typed: "${text}"${submit ? " (submitted)" : ""}${tabNote}${pasteNote}${slowlyNote}${verifyNote}${rvNote}${appWarn}` }, ...extra],
      };
    }
  );

  server.registerTool(
    "press_key",
    {
      title: "Press Key",
      description:
        "Press a key or key combination. Named keys: return, tab, esc, delete, fwd-delete, space, arrow-up, arrow-down, arrow-left, arrow-right, home, end, page-up, page-down, f1-f16, enter. Single characters: 'a', 'c', '1', etc. Modifiers: cmd, ctrl, alt, shift, fn. Example: key='c' modifiers=['cmd'] for Cmd+C. Requires Accessibility permissions.",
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
        at: z.object({
          x: z.number().describe("X coordinate in screen pixels"),
          y: z.number().describe("Y coordinate in screen pixels"),
        }).optional()
          .describe("Click at these screen coordinates before pressing the key. Useful for focusing a specific element before sending a keypress."),
      }),
    },
    async ({ key: rawKey, sequence, modifiers: rawModifiers, app, count, delay: keyDelay, wait, screenshot, clipboard, focusedElement, at }) => {
      let appWarn = "";
      // Click at coordinates to focus target before keypress
      if (at) {
        appWarn = await activateApp(app);
        await execCommand("cliclick", [`c:${at.x},${at.y}`]);
        await new Promise(r => setTimeout(r, 100));
      }

      // Sequence mode: press multiple key combos in order
      if (sequence && sequence.length > 0) {
        if (!appWarn) appWarn = await activateApp(app);
        const stepDelay = keyDelay ?? 100;
        const pressed: string[] = [];
        for (let i = 0; i < sequence.length; i++) {
          if (i > 0) await new Promise(r => setTimeout(r, stepDelay));
          let sk = sequence[i];
          let sm: string[] | undefined;
          const validModsS = new Set(["cmd", "ctrl", "alt", "shift", "fn"]);
          if (sk.includes("+")) {
            const parts = sk.split("+");
            const mods = parts.slice(0, -1).filter(p => validModsS.has(p.toLowerCase()));
            const lastPart = parts[parts.length - 1];
            if (mods.length > 0 && lastPart) {
              sk = lastPart;
              sm = mods.map(m => m.toLowerCase());
            }
          }
          const as = await pressKeyAppleScript(sk, sm);
          if (!as.success) {
            const cli = await pressKeyCliclick(sk, sm);
            if (!cli.success) {
              return { content: [{ type: "text", text: `Sequence step ${i + 1} ("${sequence[i]}") failed: ${cli.error}` }], isError: true };
            }
          }
          pressed.push(sm?.length ? `${sm.join("+")}+${sk}` : sk);
        }
        let clipStr = "";
        if (clipboard) {
          await new Promise(r => setTimeout(r, 100));
          const clipResult = await execCommand("/usr/bin/pbpaste", [], { timeout: 3000 });
          clipStr = `\nClipboard (${clipResult.stdout.length} chars): ${clipResult.stdout.length > 500 ? clipResult.stdout.slice(0, 500) + "..." : clipResult.stdout}`;
        }
        const extra = await afterAction(wait, screenshot);
        return { content: [{ type: "text", text: `Pressed sequence: ${pressed.join(" → ")}${clipStr}${appWarn}` }, ...extra] };
      }

      if (!rawKey) {
        return { content: [{ type: "text", text: "Either 'key' or 'sequence' is required" }], isError: true };
      }

      // Parse combo notation like "cmd+shift+s"
      let key = rawKey;
      let modifiers = rawModifiers;
      const validMods = new Set(["cmd", "ctrl", "alt", "shift", "fn"]);
      if (key.includes("+")) {
        const parts = key.split("+");
        const mods = parts.slice(0, -1).filter(p => validMods.has(p.toLowerCase()));
        const lastPart = parts[parts.length - 1];
        if (mods.length > 0 && lastPart) {
          key = lastPart;
          modifiers = mods.map(m => m.toLowerCase()) as typeof modifiers;
        }
      }

      // Focus target app if specified
      if (!appWarn) appWarn = await activateApp(app);

      const repeat = count ?? 1;
      const desc = modifiers?.length ? `${modifiers.join("+")}+${key}` : key;

      if (repeat > 1) {
        // Batch multiple presses into a single AppleScript call for performance
        const modStr =
          modifiers && modifiers.length > 0
            ? " using {" + modifiers.map((m) => MODIFIER_MAP[m]).join(", ") + "}"
            : "";
        const keyCode = KEY_CODE_MAP[key];
        const keyAction = keyCode !== undefined
          ? `key code ${keyCode}${modStr}`
          : `keystroke "${key.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"${modStr}`;
        const delaySeconds = ((keyDelay ?? 30) / 1000).toFixed(3);
        const batchScript = `tell application "System Events"\nrepeat ${repeat} times\n${keyAction}\ndelay ${delaySeconds}\nend repeat\nend tell`;
        const batchResult = await execCommand("/usr/bin/osascript", ["-e", batchScript], {
          timeout: Math.max(5000, repeat * 100),
        });
        if (batchResult.exitCode !== 0) {
          // Fallback to cliclick one-by-one
          for (let i = 0; i < repeat; i++) {
            const cli = await pressKeyCliclick(key, modifiers);
            if (!cli.success) {
              return {
                content: [{ type: "text", text: `Press key failed on repeat ${i + 1}/${repeat}. Grant Accessibility access. Error: ${cli.error}` }],
                isError: true,
              };
            }
          }
        }
      } else {
        // Single press: try AppleScript, fall back to cliclick
        const as = await pressKeyAppleScript(key, modifiers);
        if (!as.success) {
          const cli = await pressKeyCliclick(key, modifiers);
          if (!cli.success) {
            return {
              content: [
                {
                  type: "text",
                  text: `Press key failed. Grant Accessibility access to the terminal app in System Preferences > Privacy & Security > Accessibility. Error: ${cli.error}`,
                },
              ],
              isError: true,
            };
          }
        }
      }

      // Read clipboard if requested (e.g. after Cmd+C)
      let clipboardText = "";
      if (clipboard) {
        await new Promise(r => setTimeout(r, 100)); // clipboard needs time to update
        const clipResult = await execCommand("/usr/bin/pbpaste", [], { timeout: 3000 });
        clipboardText = clipResult.stdout;
      }

      // Read focused element if requested
      let focusStr = "";
      if (focusedElement) {
        try {
          const feScript = `tell application "System Events"\n` +
            (app ? `tell process ${JSON.stringify(app)}\n` : `set fp to first application process whose frontmost is true\ntell fp\n`) +
            `set fe to value of attribute "AXFocusedUIElement"\n` +
            `if fe is not missing value then\nset r to role of fe\nset t to ""\ntry\nset t to name of fe\nend try\nset v to ""\ntry\nset v to value of fe as string\nend try\n` +
            `return r & "|" & t & "|" & v\nelse\nreturn "NONE"\nend if\nend tell\nend tell`;
          const feR = await execCommand("/usr/bin/osascript", ["-e", feScript], { timeout: 3000 });
          if (feR.exitCode === 0 && feR.stdout.trim() !== "NONE") {
            const parts = feR.stdout.trim().split("|");
            const fi: Record<string, string> = { role: parts[0] || "" };
            if (parts[1]) fi.title = parts[1];
            if (parts[2]) fi.value = parts[2].slice(0, 100);
            focusStr = `\nFocused: ${JSON.stringify(fi)}`;
          }
        } catch { /* ignore */ }
      }

      const extra = await afterAction(wait, screenshot);
      const countStr = repeat > 1 ? ` (×${repeat})` : "";
      const clipStr = clipboard ? `\nClipboard (${clipboardText.length} chars): ${clipboardText.length > 500 ? clipboardText.slice(0, 500) + "..." : clipboardText}` : "";
      return {
        content: [{ type: "text", text: `Pressed: ${desc}${countStr}${clipStr}${focusStr}${appWarn}` }, ...extra],
      };
    }
  );
}
