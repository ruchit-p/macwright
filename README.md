# MacWright

MCP server for macOS desktop control. 21 tools for screenshots, mouse, keyboard, clipboard, windows, Safari, and more — all tested on real hardware with measured timing.

## Installation

```bash
git clone <repo>
cd macwright
npm install
npm run build
brew install cliclick   # required for mouse/keyboard tools
```

## Permissions Required

| Permission | Tools | How to Grant |
|------------|-------|-------------|
| Accessibility | type_text, press_key, click, drag, scroll | System Settings > Privacy & Security > Accessibility → add your terminal |
| (none) | screenshot, get_screen_size, get_frontmost_app, list_windows, clipboard, open_app, focus_window, run_applescript, wait, send_notification, safari_url | Works out of the box |
| Safari > Allow JavaScript from Apple Events | safari_js | Safari > Settings > Advanced > Show features for web developers, then Safari > Develop > Allow JavaScript from Apple Events |

## Configure with Claude Desktop

Add to `~/Library/Application Support/Claude/claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "macwright": {
      "command": "node",
      "args": ["/absolute/path/to/macwright/dist/index.js"]
    }
  }
}
```

## Tools

### Screenshots

**`screenshot`** — Capture the screen or a region. Returns JPEG by default (131KB vs 11.8MB for PNG).

```json
{ "format": "jpg", "maxWidth": 1280 }
{ "format": "png" }
{ "x": 100, "y": 100, "width": 800, "height": 600 }
```

Avg: 431ms (JPEG 1280px) | 4110ms (PNG full)

---

### Mouse

**`click`** — Left click at coordinates. Avg: 284ms.
```json
{ "x": 864, "y": 476 }
{ "x": 864, "y": 476, "screenshot": true }
```

**`double_click`** — Double-click. Avg: 469ms.

**`right_click`** — Right-click (context menu). Avg: 280ms.

**`move_mouse`** — Move cursor without clicking. Avg: 266ms.

**`drag`** — Click-drag between two points. Avg: 362ms.
```json
{ "startX": 100, "startY": 100, "endX": 500, "endY": 300 }
```

**`get_mouse_position`** — Returns current cursor position as `{"x": N, "y": N}`. Avg: 255ms.

All mouse tools accept optional `wait` (ms) and `screenshot` (bool) params to chain actions.

---

### Keyboard

Requires Accessibility permission for your terminal app.

**`type_text`** — Type a string at the current cursor. Avg: 644ms (AppleScript) / 1204ms (cliclick fallback).
```json
{ "text": "Hello, World!" }
```

**`press_key`** — Press a key or key combination. Avg: 342–762ms.
```json
{ "key": "a", "modifiers": ["cmd"] }
{ "key": "return" }
{ "key": "tab" }
```

Named keys: `return`, `tab`, `esc`, `delete`, `space`, `arrow-up/down/left/right`, `f1`–`f16`

Modifiers: `cmd`, `ctrl`, `alt`, `shift`

---

### Clipboard

**`get_clipboard`** — Read clipboard text. Avg: 205ms.

**`set_clipboard`** — Write text to clipboard. Avg: 202ms.
```json
{ "text": "https://example.com" }
```

---

### Windows & Apps

**`get_screen_size`** — Returns `{"width": 1728, "height": 952}`. Avg: 509ms.

**`get_frontmost_app`** — Returns frontmost app name, window title, and bounds. Avg: 340ms.

**`list_windows`** — Lists all visible apps with names, titles, and window bounds. Avg: 375ms.

**`open_app`** — Launch or activate an app by name. Avg: 236ms.
```json
{ "name": "Safari" }
```

**`focus_window`** — Bring an app's window to front. Avg: 320ms.
```json
{ "app": "Finder" }
```

---

### Safari

**`safari_url`** — Navigate Safari to a URL or get the current URL. No Accessibility needed. Avg: 331–372ms.
```json
{ "url": "https://example.com" }
{ "url": "https://example.com", "wait": 1000, "screenshot": true }
{}
```

**`safari_js`** — Execute JavaScript in the current Safari tab. Requires "Allow JavaScript from Apple Events" in Safari Developer settings. Avg: ~350ms.
```json
{ "code": "document.title" }
{ "code": "window.scrollY" }
```

---

### AppleScript / JXA

**`run_applescript`** — Run AppleScript or JavaScript for Automation (JXA). Avg: 228ms.
```json
{ "script": "return \"hello\"" }
{ "script": "Application('Finder').name()", "language": "JavaScript" }
```

Multiline scripts use a temp file approach to avoid escaping issues.

---

### Utility

**`wait`** — Pause for N milliseconds. ~190ms server overhead.
```json
{ "ms": 1000 }
```

**`send_notification`** — Show a macOS notification banner. No permissions needed.
```json
{ "title": "Done", "message": "Task complete", "sound": true }
```

---

## Real-World Workflow Examples

### Navigate Safari and screenshot the result
```json
safari_url({ "url": "https://example.com", "wait": 1500, "screenshot": true })
```

### Open app and type text
```json
open_app({ "name": "TextEdit" })
// wait for window, then:
type_text({ "text": "Hello from MacWright!" })
```

### Copy from Safari URL bar
```json
set_clipboard({ "text": "https://example.com" })
open_app({ "name": "Safari" })
press_key({ "key": "l", "modifiers": ["cmd"] })
press_key({ "key": "v", "modifiers": ["cmd"] })
press_key({ "key": "return" })
```

### Get screen center and click
```json
get_screen_size()  // → {"width": 1728, "height": 952}
click({ "x": 864, "y": 476 })
```

---

## Performance Summary

| Tool | Avg Time | Notes |
|------|----------|-------|
| screenshot (JPEG 1280px) | 431ms | ~131KB — recommended default |
| screenshot (PNG full res) | 4110ms | ~11.8MB — use only when needed |
| get_screen_size | 509ms | JXA NSScreen |
| get_frontmost_app | 340ms | AppleScript |
| list_windows | 375ms | AppleScript visible apps |
| get_clipboard | 205ms | pbpaste |
| set_clipboard | 202ms | pbcopy via spawn |
| click | 284ms | cliclick, 10-click avg |
| move_mouse | 266ms | cliclick |
| double_click | 469ms | cliclick |
| right_click | 280ms | cliclick |
| drag | 362ms | cliclick |
| type_text | 329–644ms | AppleScript primary, cliclick fallback |
| press_key | 342–762ms | AppleScript primary, cliclick fallback |
| scroll | 346ms | cliclick + JXA CGEvent |
| open_app | 236ms | /usr/bin/open |
| focus_window | 320ms | AppleScript activate |
| run_applescript | 228ms | osascript |
| get_mouse_position | 255ms | cliclick p: |
| wait | ~190ms overhead | setTimeout + MCP round-trip |
| safari_url | 331–372ms | AppleScript |
| safari_js | ~350ms | Needs Safari Developer setting |

---

## Testing

```bash
npm test   # runs smoke suite (all 21 tools)
```

All tools verified on Apple Silicon Mac (M-series), screen resolution 1728×952.
