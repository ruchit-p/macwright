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

## The `click_element` Tool (preferred over find_element + click)

For the most common case of "find element and click it", use `click_element` directly:

```
click_element(selector: 'a', wait: 1500, screenshot: true)
→ {clicked: "a", at: {x: 321, y: 339}, text: "Learn more"}
// Page navigates, screenshot shows result
```

**Auto-wait** — use `timeout` to wait for element to appear before clicking (Playwright-style):
```
click_element(selector: '#finish', timeout: 10000)
// Polls every 200ms until element appears, then clicks it
// Eliminates wait_for_element + click_element 2-step pattern
```

**SPA navigation** — use `jsClick` for React/GitHub/Turbo apps:
```
click_element(selector: 'a[data-hovercard-type="issue"]', jsClick: true)
// Dispatches MouseEvent instead of native mouse — triggers JS event handlers
// Supports modifiers: jsClick + modifiers=['Meta'] for Cmd+click
```

**Wait for page load** — use `waitUntil` after clicking links that navigate:
```
click_element(selector: 'a.next-page', waitUntil: 'load')
// Clicks link, then waits for new page to fully load
// Result: {navigatedTo: "https://...", pageTitle: "Page 2"} (confirms navigation + detects redirects)
// Also works on click_text: click_text(text: 'Next', waitUntil: 'load')
```

**Text filter** — disambiguate elements by text content:
```
click_element(selector: 'a', text: 'Issues')
// Clicks first <a> whose textContent includes 'Issues'
// Also works with timeout, visible, jsClick, waitUntil
```

**Href filter** — click links by URL pattern:
```
click_element(selector: 'a', href: '/issues')
// Clicks first <a> whose href contains '/issues'
// Useful on link-heavy pages where text is ambiguous
// Also on find_element: find_element(selector: 'a', href: '/dashboard')
```

## The `find_element` Tool

When you need coordinates without clicking (e.g., to verify position, or use for drag), use `find_element`:

```
find_element(selector: '[name="custname"]')
→ {x: 458, y: 168, bounds: {left: 341, top: 152, width: 148, height: 19}, tag: "input", text: "..."}

// Filter by text content (disambiguate multiple links)
find_element(selector: 'a', text: 'Issues')
→ {x: 303, y: 458, bounds: {...}, tag: "a", text: "Issues", href: "/org/repo/issues"}

// Ambiguity detection: `total` appears when multiple elements match
find_element(selector: 'a')
→ {x: 100, y: 50, ..., text: "Home", total: 45}  // 45 links matched

// Hidden element warning: `hidden:true` when element has zero size
find_element(selector: '#finish')
→ {x: 0, y: 0, ..., text: "Hello World!", hidden: true}  // display:none
```

Use `all: true` to find all matching elements. Returns `tag`, `text`, and `href` (for links) per element.

## The `click_text` Tool

Click an element by its visible text content (no CSS selector needed):

```
click_text(text: 'Submit')
→ {clicked_text: "Submit", at: {x: 400, y: 300}, element_text: "Submit"}

// Restrict to specific element type
click_text(text: 'Learn more', elementType: 'a')

// Exact match (not substring)
click_text(text: 'Log in', exact: true)
```

**SPA + modifiers** — same jsClick/modifiers/doubleClick support as `click_element`:
```
click_text(text: 'Dashboard', jsClick: true)          // SPA navigation
click_text(text: 'file.txt', doubleClick: true)        // double-click by text
click_text(text: 'Link', modifiers: ['Meta'])          // Cmd+click
```

**Auto-wait** — use `timeout` to wait for matching text to appear:
```
click_text(text: 'Hello World!', timeout: 10000)
// Polls until visible element with matching text appears, then clicks
```

**Ambiguity detection** — `matchCount` appears when multiple elements match:
```
click_text(text: 'Issues')
→ {clicked_text: "Issues", ..., matchCount: 3}  // 3 elements matched, clicked most specific
```

**When to use click_text vs click_element:**
- `click_text` — when you know the visible text but not the CSS selector (buttons, links, menu items)
- `click_element` — when you have a CSS selector or need precision (IDs, data attributes, complex selectors)

## The `wait_for_element` Tool

**Preferred** — use `waitUntil` on `safari_url` for reliable page load waiting:
```
safari_url(url: "https://example.com", waitUntil: 'load', screenshot: true)
→ "Navigated to: https://example.com (load in 1234ms)"
// 'load' = readyState complete; 'domcontentloaded' = DOM ready (faster)
// Polls every 200ms, 15s max — much more reliable than fixed wait ms
```

For dynamically loaded content after initial page load:

```
safari_url(url: "https://spa.example.com", waitUntil: 'load')
wait_for_element(selector: '#main-content', timeout: 5000)
// Now safe to click_element or find_element
```

**Visibility-aware waiting** — use `visible: true` to wait for element to be visible (not just in DOM):
```
wait_for_element(selector: '#finish', visible: true, timeout: 10000)
// Checks display, visibility, opacity, and offsetParent
```

**Tip:** If you just need to click the element after waiting, use `click_element(timeout: 10000)` instead — it combines both steps.

## Reliable Patterns

**Click then type immediately** — no wait needed between `click()` and `type_text()`:
```
find_element(selector: '#search') → {x: 500, y: 200}
click(x: 500, y: 200)
type_text(text: "query")  // works immediately
```

**Fill forms by label** — no CSS selector needed, finds fields by label text/placeholder/name/id:
```
fill_form(fields: [
  {label: "Username", value: "alice"},
  {label: "Password", value: "secret123"},
  {label: "Remember me", value: "true"},   // checkbox auto-detected
])
// Selector still works: {selector: '[name="email"]', value: 'test@example.com'}
// Label search: label text → placeholder → name/id → aria-label (case-insensitive)
```

**Verify text typed** — use `safari_js` to read field value back:
```js
document.querySelector('[name="custname"]').value
```

**Navigate without touching address bar:**
```
safari_url(url: "https://example.com", waitUntil: 'load')
// Or with fixed wait: safari_url(url: "https://example.com", wait: 1500)
```

## Pitfalls

- **Safari JS permission**: requires Develop > Developer Settings > Allow JavaScript from Apple Events (macOS Sonoma+). Error message will say so.
- **focus_window doesn't focus text input** — must `click()` the field first after `focus_window`.
- **scroll vs scroll_page**: Use `scroll_page` for web pages (no focus needed). Use `scroll` for native apps. Use `scroll_element` for overflow divs.
- **Native clicks don't trigger SPA navigation** — use `jsClick: true` on `click_element`/`click_text` for React, GitHub Turbo, etc.
- **Safari "Save Password?" sheet** blocks all native clicks — dismiss via AppleScript: `tell app "System Events" to click button "Not Now" of sheet 1 of window 1 of app "Safari"`
- **JS alert() blocks AppleScript `do JavaScript`** — dismiss with `press_key(return)` or screen click first.
- **Multi-line inline elements** (e.g., `<a>` wrapping to 2 lines inside `<h3>`) — hit-test fix auto-handles this. If click still misses, use `jsClick: true` or `safari_js` direct `.click()`.
- **Screen locked** — screenshots show lock screen, native clicks/keystrokes go nowhere. JS-based tools (`safari_js`, `page_snapshot`, `get_page_text`, `wait_for_text`, `fill_form`) still work. `screenshot` tool now warns when screen is locked.
- **`wait_for_text` visibility** — only detects visible text (uses `innerText`). Text inside `display:none` elements or `<script>` tags won't be found. Use `safari_js` with `textContent` if you need to detect hidden text.

## Tab Management

Use the dedicated `safari_tabs` tool:
```
safari_tabs(action: "list")     → {count, currentIndex, tabs: [{index, title, url, current}]}
safari_tabs(action: "new", url: "https://...")   → opens new tab and switches to it
safari_tabs(action: "select", index: 2)          → switch to tab 2
safari_tabs(action: "select", url: "github.com") → switch to tab by URL match
safari_tabs(action: "close")                     → close current tab
safari_tabs(action: "close", index: 2)           → close tab 2
```

## Text Filter (consistent across tools)

Most element tools support a `text` param to filter by text content (substring match):

```
// Scroll to specific heading
scroll_to_element(selector: 'h2', text: 'Features')

// Click specific link among many
click_element(selector: 'a', text: 'Issues')

// Check if specific element is visible
is_element_visible(selector: 'button', text: 'Submit')

// Screenshot a specific section
screenshot_element(selector: 'h2', text: 'History', padding: 10)

// Focus specific input by label-like text
focus_element(selector: 'input', text: 'Search')
```

Supported by: `find_element`, `click_element`, `hover_element`, `scroll_to_element`, `screenshot_element`, `is_element_visible`, `focus_element`, `wait_for_element`.

## Bulk Extraction (all param)

Several tools support `all: true` to extract data from ALL matching elements:

```
// Get text from all h2 headings
get_page_text(selector: 'h2', all: true)
→ {count: 8, total: 8, texts: ["History", "Features", ...]}

// Get href from all nav links
get_element_attr(selector: 'nav a', attribute: 'href', all: true)
→ {count: 12, total: 12, values: ["/home", "/about", ...]}

// Get coordinates + tag + href of all elements
find_element(selector: 'button', all: true)
→ {count: 5, total: 5, elements: [{x, y, bounds, tag: "button", text: "Submit"}, ...]}

// Links include href automatically
find_element(selector: '.titleline a', all: true)
→ {count: 30, elements: [{x, y, tag: "a", text: "Article title", href: "https://..."}, ...]}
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
