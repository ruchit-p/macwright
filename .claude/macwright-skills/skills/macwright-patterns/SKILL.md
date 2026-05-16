---
name: macwright-patterns
description: This skill should be used when planning macOS automation workflows with macwright MCP tools, choosing between tools for a task, debugging why a click or scroll didn't work, automating sequences of actions, or reading the screen state. Triggers on "automate this workflow", "why didn't my click work", "how do I scroll", "take a screenshot and read it", "open app and interact", or general macwright automation planning.
---

# MacWright Automation Patterns

Patterns and pitfalls discovered from iterative testing of all 24 macwright tools.

## Wait+Screenshot Chaining

Most action tools accept optional `wait` (ms) and `screenshot` (bool) params:

```
click(x: 500, y: 300, wait: 500, screenshot: true)
→ clicks, waits 500ms, returns screenshot
```

This collapses 3 tool calls into 1. Use it to verify actions immediately.

## Tool Selection Guide

| Task | Best Tool | Notes |
|------|-----------|-------|
| Navigate Safari | `safari_url` | Never click address bar |
| Manage Safari tabs | `safari_tabs` | list/new/close/select actions |
| Fill web form | `fill_form` | Multi-field, dispatches input/change events, supports textarea |
| Click web element | `click_element` | CSS selector → scrolls into view → click in one step |
| Click by visible text | `click_text("Submit")` | No CSS selector — finds by text, picks most specific match |
| Hover over element | `hover_element` | CSS selector → moves mouse over it (triggers :hover, dropdowns) |
| Get web element coords | `find_element` | When you need coords without clicking |
| Find all matching elements | `find_element(all: true)` | Returns array of coords + text |
| Screenshot a DOM element | `screenshot_element` | Scrolls into view, captures region |
| Wait for DOM element | `wait_for_element` | After navigation/AJAX |
| Scroll web page (relative) | `scroll_page(y: 500)` | Focus-free, returns position |
| Scroll web page (absolute) | `scroll_page(y: 0, absolute: true)` | Jump to exact position (e.g. top) |
| Scroll overflow div element | `scroll_element(selector, y: 200)` | Scroll a specific DOM container |
| Scroll native app | `scroll` + `focus_window` first | App must be frontmost |
| Type ASCII | `type_text` | Direct AppleScript |
| Type emoji/Unicode | `type_text` | Auto-detects, uses clipboard |
| Type with autocomplete | `type_text(slowly: true)` | 50ms delay per char, triggers keystroke handlers |
| Run shell command | `run_shell` | Returns stdout/stderr; exit code in text, only timeout = isError |
| Process data with jq | `run_shell(command: "jq ...")` | jq available at /usr/bin/jq |
| Process data with python | `run_shell(command: "python3 -c ...")` | python@3.14 available |
| Reload Safari page | `safari_reload` | Faster than Cmd+R |
| Check what's visible | `screenshot(x,y,width,height)` | Region param for focused view |
| Find app state | `get_frontmost_app` | Returns bounds too |
| List all windows | `list_windows` | JSON array of apps+bounds |
| Dismiss menus | `press_key(key: "esc")` | Works for context menus too |
| Window positioning | `resize_window` | Set exact x,y,width,height |
| Current page info | `get_page_info()` | URL, title, readyState in one call |
| Discover form fields | `get_form_fields()` | All inputs/selects/buttons with types/names |
| Extract all links | `get_links(filter: '/blog')` | Links with text+href, filterable by URL |
| Scroll to element | `scroll_to_element(selector)` | scrollIntoView with alignment |
| Focus element | `focus_element(selector)` | Trigger focus event (no click) |
| Navigate forward | `safari_navigate_forward` | History.forward() |
| Wait for condition | `wait_for_function(expr)` | Most flexible wait — any JS expression |
| Wait for text | `wait_for_text("Success")` | Page body textContent check |
| Wait for URL | `wait_for_url("/dashboard")` | URL contains pattern |

## Wait Tool Decision Guide

| Situation | Use |
|-----------|-----|
| Waiting for an element to appear (by CSS) | `wait_for_element(selector)` |
| Waiting for text to appear on page | `wait_for_text("text")` |
| Waiting for URL to change after navigation | `wait_for_url("/path")` |
| Waiting for complex conditions | `wait_for_function("expr")` |
| Waiting for page to fully load | `wait_for_function("document.readyState === 'complete'")` |
| Waiting for N items to load | `wait_for_function("querySelectorAll('.item').length >= 5")` |

## Common Workflows

### Page Exploration (First Visit to Unknown Page)
```
safari_url(url: "https://example.com", wait: 2000)
get_page_info()                    // → {url, title, readyState}
get_form_fields()                  // → {count, fields: [{tag, type, name, value}]}
get_links(selector: "nav")         // → {count, links: [{text, href}]}
// Now you know the page structure — proceed with fill_form, click_text, etc.
```

### Shell Command → Capture Output (preferred, fast)
```
run_shell(command: "git log --oneline -10", cwd: "/path/to/repo")
run_shell(command: "ps aux | sort -rk3 | head -5")
run_shell(command: "python3 -c 'import json; ...'")
// Non-zero exit is NOT an error (grep returns 1 for no-match, diff for diff)
// Only timeout → isError. Check "exit code: N" in output text.
```

### Web Scraping → Data Processing Pipeline
```
safari_url(url: "https://example.com", wait: 2000)
// Extract structured data
safari_js(code: `(function() {
  return JSON.stringify(Array.from(document.querySelectorAll('.item')).map(el => ({
    title: el.querySelector('h2')?.textContent,
    score: el.querySelector('.score')?.textContent
  })));
})()`)
// Process with jq or python via run_shell (embed JSON inline)
run_shell(command: `echo '${JSON}' | jq '.[] | select(.score > 100)'`)
// Or: use python3 -c "import json; data=json.loads('...'); ..."
```

### Web Form Automation (preferred: fill_form)
```
safari_url(url: "https://form.example.com", wait: 1500)
fill_form(fields: [
  {selector: '[name="name"]', value: 'Alice', type: 'text'},
  {selector: '[name="email"]', value: 'alice@example.com', type: 'text'},
  {selector: 'textarea[name="comments"]', value: 'Hello!', type: 'text'},
  {selector: '#agree', value: 'true', type: 'checkbox'},
])
click_element(selector: 'button[type="submit"]', wait: 1000, screenshot: true)
```

### Autocomplete/Search Dropdown
```
safari_url(url: "https://example.com/search", wait: 1500)
click_element(selector: '#search-input')
type_text(text: "query term", slowly: true)   // triggers keystroke handlers
wait_for_element(selector: '.autocomplete-item', timeout: 3000)
click_text(text: "first result text", elementType: "li")   // or:
// click_element(selector: '.autocomplete-item:first-child', screenshot: true)
```

### Search Form (type + submit)
```
safari_url(url: "https://duckduckgo.com", wait: 1500)
click_element(selector: 'input[name="q"]')
type_text(text: "macwright mcp", submit: true, wait: 2000, screenshot: true)
// submit: true presses Enter after typing — no need for separate press_key call
```

### Terminal Command → Capture Output (fallback)
```
open_app(name: "Terminal", wait: 500)
click(x: 640, y: 400)              // click inside terminal
type_text(text: "uname -a | pbcopy")
press_key(key: "return", wait: 500)
get_clipboard()                    // captures output
```

### Right-Click Context Menu
```
right_click(x: 400, y: 300, screenshot: true)  // see menu
click(x: 420, y: 350)                           // click menu item
// OR
press_key(key: "esc")                           // dismiss
```

### Drag to Move Window
```
drag(startX: 400, startY: 50, endX: 200, endY: 100)  // drag title bar
```

### Select Word via Double-Click
```
double_click(x: word_center_x, y: text_y)
press_key(key: "c", modifiers: ["cmd"])
get_clipboard()  // returns the selected word
```

### Select Text Range via Drag
```
drag(startX: range_start_x, startY: text_y, endX: range_end_x, endY: text_y)
press_key(key: "c", modifiers: ["cmd"])
get_clipboard()  // returns "selected text"
```

### Coordinate Calculation for Text Clicks
```
// 1. Get window bounds
get_frontmost_app() → {bounds: {x, y, width, height}}

// 2. Text area starts at:
text_y = window_y + ~80px  (titlebar ~22 + toolbar ~35 + ruler ~17 + margin ~6)
text_x = window_x + ~20px  (left margin)

// 3. Character offset (Helvetica 12pt ≈ 6px/char):
target_x = text_x + (char_offset * avg_char_width)
```

### Select All Text in Field
```
click(x: 400, y: 200)                    // focus field
press_key(key: "a", modifiers: ["cmd"])  // select all
type_text(text: "replacement")           // replace
```

## Scroll Pitfalls

- **`scroll` requires frontmost app**: Call `focus_window` or `click` first, or it silently no-ops
- **`scroll_page` is focus-free**: Prefer for Safari page-level scrolling (uses `window.scrollBy`)
- **`scroll_page` only scrolls `window`**: Does NOT scroll custom overflow divs — use `scroll_element(selector)` for those
- **`scroll` scrolls element under cursor**: CGEvents reach whatever element the mouse is over — use viewport formula to aim coords at the scrollable div
- **Amount unit**: `scroll` amount is in LINES (not pixels). 10 lines ≈ 2200px scroll.
- **Verify scroll**: `safari_js(code: "window.scrollY")` confirms page scroll; `element.scrollTop` for custom containers
- **Horizontal scroll in Safari**: Use `scroll_page(x: 300)` — `scroll(horizontalAmount)` sends CGWheel events that browsers don't apply to web scrollX

## Focus & Click Pitfalls

- **`focus_window` ≠ text input focus**: It brings the app window to front, but NOT focus a text field. Always `click` the field after `focus_window`.
- **Coordinates in screenshots**: Screenshots are at 0.741x scale (1280px max). Screen coordinates are 1728x952. Do not click screenshot pixel positions directly — convert: `screen_x = screenshot_x / 0.741`.
- **Safari sidebar changes coordinates**: Use `find_element` which auto-computes correct coords.
- **Click misses**: If click lands in wrong place, get fresh window bounds with `get_frontmost_app` and recompute.

## Type Text Encoding

- **ASCII text**: Direct AppleScript keystroke — fast and reliable
- **Emoji / Unicode / non-ASCII**: Automatically uses pbcopy+Cmd+V paste method. No special handling needed.
- **Clipboard is modified** for Unicode input (restored after? No — clipboard holds the typed text)

## App Lifecycle

- `open_app`: If already running, brings to foreground (does NOT open second instance)
- `open_app` + wait ≥ 1000ms: Give app time to launch before interacting
- Always take a screenshot after `open_app` to verify app state before clicking

## AppleScript as Escape Hatch

`run_applescript` is powerful for anything the dedicated tools don't cover:
- Setting Safari window bounds: `tell application "Safari" to set bounds of window 1 to {100, 100, 1300, 900}`
- Reading Safari tab info: `tell application "Safari" to get name of current tab of window 1`
- Getting any app property
- Supports multi-line scripts and JXA (JavaScript for Automation)

## Notification

```
send_notification(title: "Done", message: "Task complete", sound: true)
```
Use to signal completion of long tasks (sound=true plays default alert sound).
