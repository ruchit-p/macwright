---
name: macwright-dev
description: This skill should be used when developing, testing, or extending the MacWright MCP server — adding new tools, fixing bugs in src/tools/*.ts, rebuilding, verifying tool behavior, or understanding the project structure. Triggers on "add a new tool", "fix the scroll tool", "rebuild macwright", "test this tool", "the MCP tool isn't working", or any task involving src/tools/ changes.
---

# MacWright MCP Server Development

## Project Structure

```
/Users/mini/Documents/projects/macwright/
├── src/
│   ├── index.ts          — Server entry, registers all tools
│   └── tools/
│       ├── window.ts     — open_app, focus_window, list_windows, get_frontmost_app, resize_window
│       ├── mouse.ts      — click, double_click, right_click, move_mouse, get_mouse_position, drag
│       ├── keyboard.ts   — type_text, press_key
│       ├── screenshot.ts — screenshot (supports x,y,width,height region capture)
│       ├── screen.ts     — get_screen_size
│       ├── scroll.ts     — scroll
│       ├── shell.ts      — run_shell (spawn-based, supports stdin input, timeout, cwd)
│       ├── safari.ts     — safari_url, safari_js, safari_navigate_back, safari_reload,
│       │                   scroll_page, find_element, click_element, wait_for_element,
│       │                   get_page_text, fill_form, get_element_attr, screenshot_element,
│       │                   safari_tabs
│       ├── clipboard.ts  — get_clipboard, set_clipboard
│       ├── applescript.ts — run_applescript
│       ├── notification.ts — send_notification
│       └── wait.ts       — wait
├── src/utils/
│   ├── exec.ts           — execCommand helper
│   └── capture.ts        — afterAction (wait + screenshot chaining)
├── dist/                 — Compiled JS (auto-generated)
└── loop/
    ├── progress.md       — Loop iteration log
    └── start_loop.sh     — Start the improvement loop
```

## Build & Test Workflow

```bash
npm run build   # TypeScript → dist/
```

**CRITICAL**: After `npm run build`, the MCP server process must be **restarted** to pick up new tools. The server runs from `dist/index.js` — changes only take effect after restart + rebuild. The Claude Code IDE integration will restart on reconnect.

To verify a new tool works: use `run_applescript` to test the underlying AppleScript first (no restart needed), then rebuild and use the actual MCP tool after restart.

## Adding a New Tool

1. Find the appropriate `src/tools/*.ts` file (or create one)
2. Add `server.registerTool(name, schema, handler)` call
3. Export the registration function from the file
4. Import and call it in `src/index.ts` if new file
5. `npm run build`
6. Test via AppleScript equivalent first to validate logic

## Key Utilities

### `execCommand(cmd, args, opts?)`
Runs a shell command. Returns `{exitCode, stdout, stderr}`. Default timeout: 10s.

### `afterAction(wait?, screenshot?)`
Handles optional wait + screenshot chaining:
```ts
const extra = await afterAction(wait, screenshot);
return { content: [{ type: "text", text: "..." }, ...extra] };
```
This is what gives tools their `wait` and `screenshot` optional params.

## Common Patterns

**AppleScript tool pattern:**
```ts
const script = `tell application "AppName" to do_something`;
const result = await execCommand("/usr/bin/osascript", ["-e", script], { timeout: 5000 });
if (result.exitCode !== 0) {
  return { content: [{ type: "text", text: `Error: ${result.stderr}` }], isError: true };
}
```

**Shell tool pattern (spawn-based for stdin support):**
```ts
// Use the runCommand() function in shell.ts for stdin-aware execution
// It uses spawn internally, properly pipes stdin, handles timeout
```

**CGEvent tools** (scroll, click): Use Swift/ObjC bridge via `osascript -l JavaScript`:
```ts
const jsCode = `ObjC.import('CoreGraphics'); /* ... CGEvent code ... */`;
```

## Known Bugs Fixed

| Bug | Fix |
|-----|-----|
| scroll: 50 "lines" = 50px | Set `CGScrollEventUnit = 1` (line), not `0` (pixel) |
| type_text: emoji/Unicode garbled | Use pbcopy + Cmd+V for non-ASCII characters |
| safari_js error message | Now explains exact Sonoma+ menu location |
| focus_window description | Now warns: doesn't focus text input, need click() |
| screenshot black image | caffeinate -u -t 1 before screencapture to wake display |
| safari_url Safari not running | Auto-launches Safari, waits 2s, retries navigation |
| run_shell stdin support | Use spawn instead of exec (exec ignores `input` option) |
| AppleScript integer & "," | Creates LIST, not string — use `(integer as string) & ","` |
| safari_js runtime exceptions | Now wrapped in try/catch, surfaces as isError |

## Testing Tips

- Use `run_applescript` to test AppleScript logic without rebuilding
- Use `safari_js` to verify page state (read field values, check scroll position)
- Use `screenshot: true` on action tools to see result in 1 call
- Scroll verification: `safari_js(code: "window.scrollY")` to confirm scroll happened
- Type verification: `safari_js(code: "document.querySelector('...').value")`
- Region screenshot: `screenshot(x: 500, y: 0, width: 400, height: 300)` for focused view
- Shell commands: `run_shell(command: "cmd", cwd: "/path", timeout: 10000)`
- Stdin piping: `run_shell(command: "jq '.field'", input: jsonString)` — uses spawn
