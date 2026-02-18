---
name: macwright-safari-automation
description: This skill should be used when automating Safari with macwright MCP tools, finding elements to click, computing screen coordinates from CSS selectors, dealing with viewport/window coordinate mismatches, or when needing to interact with web page elements by position. Triggers on "find element to click", "click on web element", "automate Safari form", "compute screen coordinates", "viewport coordinates", or when a click misses its target in Safari.
---

# MacWright Safari Automation

Covers Safari-specific automation using macwright MCP tools, focusing on the coordinate system and element finding.

## Coordinate System

The screen uses **logical pixels** (1728x952 on this machine). CSS pixels from `getBoundingClientRect()` = logical pixels (do NOT multiply by devicePixelRatio even though DPR=2).

Screenshots are 1280px wide max — at scale `1280/1728 ≈ 0.741x`. Do not use screenshot pixel positions as click coordinates.

### Viewport Formula

To convert viewport-relative coordinates to screen coordinates:

```
viewport_left = window_right - innerWidth
viewport_top  = window_bottom - innerHeight

screen_x = viewport_left + element.getBoundingClientRect().left
screen_y = viewport_top  + element.getBoundingClientRect().top
```

Get window bounds via AppleScript:
```applescript
tell application "Safari"
  set b to bounds of window 1  -- returns {left, top, right, bottom}
end tell
```

Get viewport dimensions via safari_js:
```js
JSON.stringify({innerWidth: window.innerWidth, innerHeight: window.innerHeight})
```

**Why this works with sidebars:** `window_right - innerWidth` accounts for any left-side sidebar automatically, since `innerWidth` shrinks by the sidebar width.

## The `click_element` Tool (NEW - preferred over find_element + click)

For the most common case of "find element and click it", use `click_element` directly:

```
click_element(selector: 'a', wait: 1500, screenshot: true)
→ {clicked: "a", at: {x: 321, y: 339}, text: "Learn more"}
// Page navigates, screenshot shows result
```

## The `find_element` Tool

When you need coordinates without clicking (e.g., to verify position, or use for drag), use `find_element`:

```
find_element(selector: '[name="custname"]')
→ {x: 458, y: 168, bounds: {left: 341, top: 152, width: 148, height: 19}, text: "..."}
```

Use `all: true` to find all matching elements (e.g., list all buttons).

## The `wait_for_element` Tool

Wait for dynamically loaded content before interacting:

```
safari_url(url: "https://spa.example.com", wait: 500)
wait_for_element(selector: '#main-content', timeout: 5000)
// Now safe to click_element or find_element
```

## Reliable Patterns

**Click then type immediately** — no wait needed between `click()` and `type_text()`:
```
find_element(selector: '#search') → {x: 500, y: 200}
click(x: 500, y: 200)
type_text(text: "query")  // works immediately
```

**Fill forms without clicking** — use `safari_js` to set values directly (no focus required):
```js
document.querySelector('[name="custname"]').value = 'John';
document.querySelector('[name="custphone"]').value = '555-1234';
```

**Verify text typed** — use `safari_js` to read field value back:
```js
document.querySelector('[name="custname"]').value
```

**Navigate without touching address bar:**
```
safari_url(url: "https://example.com", wait: 1500)
```

## Pitfalls

- **Safari sidebar**: `cmd+ctrl+b` is the AppleScript-free shortcut to toggle sidebar, but it may not work. Use `find_element` which handles it via the formula.
- **Cmd+Ctrl+B sidebar shortcut** may fail — the formula works regardless of sidebar state.
- **Safari JS permission**: requires Develop > Developer Settings > Allow JavaScript from Apple Events (macOS Sonoma+). Error message will say so.
- **focus_window doesn't focus text input** — must `click()` the field first after `focus_window`.
- **scroll vs scroll_page**: Use `scroll_page` for web pages (no focus needed). Use `scroll` for native apps.
- **Window resize** via AppleScript: `set bounds of window 1 to {left, top, right, bottom}` where right = left + width, bottom = top + height.

## Tab Management

Use the dedicated `safari_tabs` tool:
```
safari_tabs(action: "list")     → {count, currentIndex, tabs: [{index, title, url, current}]}
safari_tabs(action: "new", url: "https://...")   → opens new tab and switches to it
safari_tabs(action: "select", index: 2)          → switch to tab 2
safari_tabs(action: "close")                     → close current tab
safari_tabs(action: "close", index: 2)           → close tab 2
```

## safari_js Patterns

**Single expression** — returns the expression's value directly:
```js
document.title
window.scrollY
document.querySelector('#id').value
```

**Multi-line with return** — auto-wrapped in IIFE (or use explicit IIFE):
```js
const rows = document.querySelectorAll('table tr');
return Array.from(rows).map(r => r.textContent.trim());
```

**Explicit IIFE** for complex code (always works, no auto-wrap ambiguity):
```js
(function() {
  const table = document.querySelector('table.wikitable');
  if (!table) return 'no table';
  const rows = Array.from(table.querySelectorAll('tbody tr'));
  return JSON.stringify(rows.slice(0,5).map(r =>
    Array.from(r.querySelectorAll('td')).map(c => c.textContent.trim())
  ));
})()
```

**Web table scraping pattern:**
```js
(function() {
  const headers = Array.from(document.querySelectorAll('table th')).map(h => h.textContent.trim());
  const rows = Array.from(document.querySelectorAll('table tbody tr')).slice(0, 10).map(r =>
    Array.from(r.querySelectorAll('td')).map(c => c.textContent.trim().replace(/\[\d+\]/g, ''))
  );
  return JSON.stringify({headers, rows});
})()
```

## safari_js Error Handling (loop-26 improvement)

`safari_js` now wraps code in try/catch — **runtime exceptions surface as `isError: true`** with the error message. Previously, `null.property` or other errors returned empty string silently.

```
safari_js("null.nonExistentProp")
→ isError: true, "JavaScript error: null is not an object"
```

## AppleScript Pitfalls

**`integer & ","` creates a LIST, not a string** (loop-26 critical fix):
```applescript
-- WRONG: produces "503, ,, 26, ,, 1403, ,, 626" (list printed, not comma-separated)
return (item 1 of b) & "," & (item 2 of b)

-- RIGHT: cast to string first
return ((item 1 of b) as string) & "," & ((item 2 of b) as string)
```

**NEVER use `result` as a variable name inside `tell application "Safari"`** — `result` is a built-in Safari property and shadows your local variable (everything appears empty):
```applescript
-- WRONG: 'result' is Safari's property
tell application "Safari"
  set result to "hello"  -- this sets Safari's result, not a local var!
end tell

-- RIGHT: use a different name
set tabOutput to ""
tell application "Safari"
  set tabOutput to tabOutput & "data"
end tell
```

**AppleScript list-to-string with `text item delimiters` is unreliable** for dynamically-built lists. Use direct string concatenation instead:
```applescript
-- UNRELIABLE with dynamic lists:
set myList to {}
set end of myList to "a"
set AppleScript's text item delimiters to ","
set str to myList as string  -- may return ""!

-- RELIABLE: build string directly
set str to ""
set str to str & "a" & "," & "b"
```

**Use `(ASCII character 10)` for newlines** in AppleScript — literal newlines in strings can be unreliable:
```applescript
return "line1" & (ASCII character 10) & "line2"
```
