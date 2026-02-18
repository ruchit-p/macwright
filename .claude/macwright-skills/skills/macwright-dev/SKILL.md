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
│       ├── screenshot.ts — screenshot
│       ├── screen.ts     — get_screen_size
│       ├── scroll.ts     — scroll
│       ├── safari.ts     — safari_url, safari_js, scroll_page, find_element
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

**Multi-line AppleScript** (use temp file to avoid shell escaping):
```ts
// Already handled by run_applescript tool which writes to tmpFile
// For tool implementations: single-line is fine with -e
// Multi-line: write to tmp, execute with -l AppleScript tmpFile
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

## Testing Tips

- Use `run_applescript` to test AppleScript logic without rebuilding
- Use `safari_js` to verify page state (read field values, check scroll position)
- Use `screenshot: true` on action tools to see result in 1 call
- Scroll verification: `safari_js(code: "window.scrollY")` to confirm scroll happened
- Type verification: `safari_js(code: "document.querySelector('...').value")`
