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

## The `find_element` Tool

Use `find_element` instead of guessing coordinates. It does the formula above automatically:

```
find_element(selector: '[name="custname"]')
→ {x: 458, y: 168, bounds: {left: 341, top: 152, width: 148, height: 19}, text: "..."}
```

Then pass `x` and `y` directly to `click()`. The center point is pre-computed.

Use `all: true` to find all matching elements (e.g., list all buttons).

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

```applescript
-- New tab
tell application "Safari" to make new tab at end of tabs of window 1

-- Count tabs
tell application "Safari" to count tabs of window 1

-- Switch to tab N
tell application "Safari" to set current tab of window 1 to tab 2 of window 1
```
