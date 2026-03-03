# MacWright

MCP server for macOS desktop control. 52 tools for screenshots, mouse, keyboard, scroll, clipboard, windows, Safari automation, shell commands, and more — all tested on real hardware with measured timing.

## Installation

```bash
git clone <repo>
cd macwright
npm run setup
```

`npm run setup` handles everything: installs `cliclick` via Homebrew, builds the project, checks Accessibility permission (opens System Settings if needed), and prints the exact config to paste into Claude Desktop.

### Manual steps (if you prefer)

```bash
npm install && npm run build
brew install cliclick
```

Then grant **Accessibility** permission to your terminal in System Settings > Privacy & Security > Accessibility.

## Configure with Claude Desktop

Paste into `~/Library/Application Support/Claude/claude_desktop_config.json`:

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

`npm run setup` prints this with the correct absolute path filled in.

## Permissions

| Permission | Tools | How to Grant |
|------------|-------|-------------|
| Accessibility | click, type_text, press_key, drag, scroll | System Settings > Privacy & Security > Accessibility → add your terminal. `npm run setup` opens this page automatically. |
| (none required) | screenshot, clipboard, windows, safari_url, applescript | Works out of the box |
| Safari > Allow JavaScript from Apple Events | safari_js tools | Safari > Settings > Advanced > enable developer features, then Safari > Develop > Allow JavaScript from Apple Events |

## Tools

### Screenshots

**`screenshot`** — Capture the screen or a region. Returns JPEG by default (131KB vs 11.8MB for PNG).

```json
{ "format": "jpg", "maxWidth": 1280 }
{ "format": "png" }
{ "x": 100, "y": 100, "width": 800, "height": 600 }
```

Avg: 431ms (JPEG 1280px) | 4110ms (PNG full)

**`screen_parse`** — Use OmniParser V2 to detect all UI elements on screen via YOLO + OCR + Florence-2. Returns structured elements with labels, types, and screen coordinates ready for clicking. Use for native app automation or anti-bot websites where DOM tools can't work. Requires OmniParser server on port 8650.

```json
{}
{ "x": 100, "y": 100, "width": 800, "height": 600 }
{ "timeout": 90000 }
```

Returns elements with screen-pixel coordinates:
```json
{ "elements": [{ "id": 0, "type": "text", "label": "File", "x": 126, "y": 13 },
               { "id": 34, "type": "icon", "label": "Allow", "x": 924, "y": 375, "interactive": true }],
  "total": 220, "textElements": 89, "iconElements": 131, "elapsed": 8.09 }
```

Avg: 8-20s depending on screen complexity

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

### Scroll

**`scroll`** — Scroll at screen coordinates using CGEvents. Moves mouse to position first, then scrolls. Target app must be frontmost. CGEvents scroll whatever element is under the cursor — use this for custom overflow containers (divs with `overflow:auto/scroll`). For page-level scrolling in Safari, prefer `scroll_page`.
```json
{ "x": 500, "y": 500, "amount": 5 }
{ "x": 500, "y": 500, "amount": -5 }
{ "x": 500, "y": 500, "amount": 3, "horizontalAmount": 2 }
```
- `amount`: lines to scroll (positive = down, negative = up)
- `horizontalAmount`: optional horizontal scroll (positive = right, negative = left)

---

### Keyboard

Requires Accessibility permission for your terminal app.

**`type_text`** — Type a string at the current cursor. Avg: 644ms (AppleScript) / 1204ms (cliclick fallback). Unicode/emoji auto-detected and pasted via clipboard.
```json
{ "text": "Hello, World!" }
{ "text": "search query", "slowly": true }
{ "text": "search term", "submit": true, "wait": 1000 }
```
- `slowly`: type one character at a time (50ms delay) — triggers autocomplete/keystroke handlers
- `submit`: press Enter after typing
- `clear`: select all (Cmd+A) before typing — replaces existing content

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

**`safari_url`** — Navigate Safari to a URL or get the current URL. No Accessibility needed. Avg: 331–372ms. Supports `waitUntil: 'load'` or `'domcontentloaded'` for reliable page load waiting (polls readyState, 15s max).
```json
{ "url": "https://example.com", "waitUntil": "load", "screenshot": true }
{ "url": "https://example.com", "wait": 1000, "screenshot": true }
{}
```

**`safari_js`** — Execute JavaScript in the current Safari tab. Requires "Allow JavaScript from Apple Events" in Safari Developer settings. Multi-line code with `return` is auto-wrapped in an IIFE. Objects/arrays auto-serialized as JSON. Avg: ~350ms.
```json
{ "code": "document.title" }
{ "code": "window.scrollY" }
{ "code": "(function(){ const x = 42; return x; })()" }
{ "code": "document.body.textContent", "iframe": "#editor_iframe" }
```
- `iframe`: CSS selector of a same-origin iframe to execute code inside

**`safari_navigate_back`** — Go back in Safari history (equivalent to pressing the back button).
```json
{ "wait": 1000, "screenshot": true }
```

**`safari_tabs`** — Manage Safari tabs: list, open, close, or switch.
```json
{ "action": "list" }
{ "action": "new", "url": "https://example.com" }
{ "action": "select", "index": 2 }
{ "action": "close" }
```

**`safari_reload`** — Reload the current Safari page. Equivalent to Cmd+R.

**`scroll_page`** — Scroll the current Safari page. Focus-free — works without making Safari frontmost. Returns new scroll position. Prefer over `scroll` for web page content.
```json
{ "y": 500 }
{ "x": 300, "y": 0 }
{ "y": 0, "absolute": true }
```
- `absolute`: use `window.scrollTo()` instead of `scrollBy()` — scroll to exact position

**`find_element`** — Resolve a CSS selector to screen coordinates using the viewport formula. Returns center point ready for `click()`.
```json
{ "selector": "[name='custname']" }
{ "selector": "button.submit", "all": true }
{ "selector": "a", "href": "/issues" }
```

**`click_element`** — Click a DOM element by CSS selector in one step (scrolls into view, then clicks). Supports auto-waiting.
```json
{ "selector": "a.btn-primary", "wait": 1000 }
{ "selector": "button", "doubleClick": true }
{ "selector": "a", "modifiers": ["Meta"] }
{ "selector": "a[data-hovercard-type='issue']", "jsClick": true }
{ "selector": "#finish", "timeout": 10000 }
{ "selector": "a", "href": "/dashboard" }
```
- `timeout`: auto-wait for element to appear before clicking (polls every 200ms)
- `doubleClick`: double-click instead of single click
- `modifiers`: hold modifier keys (`Alt`, `Control`, `Meta`, `Shift`)
- `jsClick`: use DOM `.click()` instead of native mouse — needed for SPAs (GitHub, React apps) where native clicks don't trigger JS navigation
- `href`: filter by URL pattern (substring match on href attribute)

**`click_text`** — Click a visible element by its text content. No CSS selector needed. Supports auto-waiting.
```json
{ "text": "Submit" }
{ "text": "Sign in", "elementType": "button" }
{ "text": "Exact match", "exact": true }
{ "text": "Issues", "jsClick": true }
{ "text": "Hello World!", "timeout": 10000 }
```
- `timeout`: auto-wait for matching text to appear (polls every 200ms)
- Picks the most specific (shortest text) matching element to avoid matching parent containers.
- `jsClick`: use DOM `.click()` for SPA navigation (same as click_element)

**`hover_element`** — Move mouse over a DOM element without clicking. Triggers CSS `:hover` states, dropdown menus, tooltips.
```json
{ "selector": "nav .dropdown", "wait": 500, "screenshot": true }
```

**`wait_for_element`** — Wait until a CSS selector appears in the DOM. Useful after navigation or AJAX calls.
```json
{ "selector": "#results", "timeout": 5000 }
```

**`wait_for_text`** — Wait until specific text appears (or disappears with `gone: true`) on the page.
```json
{ "text": "Success", "timeout": 5000 }
{ "text": "Error:", "selector": ".error-area", "screenshot": true }
```

**`wait_for_url`** — Wait until the current URL contains (or stops containing with `gone:true`) a pattern.
```json
{ "pattern": "/dashboard", "timeout": 10000 }
{ "pattern": "success", "screenshot": true }
```

**`wait_for_function`** — Wait until a JavaScript expression returns truthy. Most flexible wait tool.
```json
{ "expression": "document.readyState === 'complete'" }
{ "expression": "document.querySelectorAll('.item').length > 5", "timeout": 10000 }
{ "expression": "!!window.appReady" }
```

**`get_page_text`** — Extract clean visible text from the page (strips scripts/styles/nav). Optionally scoped to a CSS selector.
```json
{ }
{ "selector": "article", "maxLength": 2000 }
```

**`fill_form`** — Fill multiple form fields at once. Supports text inputs, textareas, checkboxes, radio buttons, and select dropdowns. Triggers input/change events for React/Vue/Angular compatibility. Uses native prototype setters.
```json
{
  "fields": [
    { "selector": "[name='custname']", "value": "Alice" },
    { "selector": "textarea[name='notes']", "value": "Multi\nline text" },
    { "selector": "[name='size']", "value": "large", "type": "select" },
    { "selector": "[name='topping']", "value": "true", "type": "checkbox" }
  ]
}
```

**`get_element_attr`** — Get a property or attribute of a DOM element. Useful for reading current field values, checking checkbox state, reading href/src, etc.
```json
{ "selector": "input[name='q']", "attribute": "value" }
{ "selector": "#submit", "attribute": "disabled" }
{ "selector": "a.link", "attribute": "href" }
```

**`screenshot_element`** — Take a cropped screenshot of a specific DOM element by CSS selector. Scrolls element into view first.
```json
{ "selector": ".card", "padding": 10 }
{ "selector": "table", "format": "png" }
```

**`get_page_info`** — Get the current page's title, URL, and document ready state in one call.
```json
{}
```
Returns `{"url": "...", "title": "...", "readyState": "complete"}`.

**`get_form_fields`** — Discover all form fields on the page with their types, names, and current values.
```json
{}
{ "selector": "form#login" }
```
Returns `{count, fields: [{tag, type, name, id, placeholder, value, options?, checked?}]}`.

**`get_links`** — Extract all links from the current page with their text and URLs.
```json
{}
{ "selector": "nav", "filter": "/blog", "maxResults": 20 }
```

**`is_element_visible`** — Check whether an element exists AND is visible in the current viewport.
```json
{ "selector": ".modal" }
```
Returns `{exists, visible, inViewport, rect?}`.

**`scroll_to_element`** — Scroll the page until an element is visible using `scrollIntoView()`.
```json
{ "selector": "#footer", "block": "center" }
{ "selector": "h2:last-of-type", "smooth": true, "screenshot": true }
```
- `block`: `start`, `center`, `end`, `nearest` (default: `center`)

**`focus_element`** — Focus a DOM element without clicking (triggers focus event).
```json
{ "selector": "#search-input", "screenshot": true }
```

**`safari_navigate_forward`** — Go forward in Safari history (Cmd+]).

**`page_snapshot`** — Get a comprehensive snapshot of the current Safari page in one call: URL, title, h1, meta description, visible text preview, link count, form field count, image count, scroll position, viewport size, page height, and heading outline (h1-h3). Use at the start of automation to understand what page is loaded and its structure.
```json
{}
```
Returns `{url, title, h1, description, textPreview, links, formFields, images, readyState, scroll, viewport, pageHeight}`.

**`scroll_element`** — Scroll a specific DOM element (overflow container) in Safari — for scrolling inside a div with `overflow:auto/scroll`, not the page. Returns new scrollTop/scrollLeft.
```json
{ "selector": ".chat-messages", "y": 300 }
{ "selector": ".sidebar", "y": 0, "absolute": true }
```
- `absolute`: scroll to exact position instead of relative

**`drag_element`** — Drag one DOM element to another in Safari using CSS selectors. Scrolls both elements into view, computes screen coordinates, then performs native drag + HTML5 DragEvent dispatch for maximum compatibility.
```json
{ "startSelector": "#item-1", "endSelector": "#dropzone" }
```

**`get_table_data`** — Extract data from an HTML table as JSON rows keyed by header text. If no `<th>` headers found, keys are `col0`, `col1`, etc.
```json
{}
{ "selector": "#data-table", "maxRows": 50 }
```
Returns `{headers, rowCount, rows}`.

---

### Shell

**`run_shell`** — Execute a shell command and return stdout/stderr/exit code. Much faster than Terminal+clipboard. Homebrew PATH is included (`jq`, `python3`, `git`, `node` all available).
```json
{ "command": "git log --oneline -10", "cwd": "/path/to/repo" }
{ "command": "jq '.field' file.json" }
{ "command": "python3 -c 'import json; ...'", "timeout": 10000 }
```
Non-zero exit codes are shown in output text but do NOT set `isError` (grep/diff/test return 1 legitimately). Only timeouts set `isError`.

---

### Window Management

**`resize_window`** — Resize and/or move an application window.
```json
{ "app": "Safari", "x": 100, "y": 100, "width": 1200, "height": 800 }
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

### Web form automation
```
safari_url({ "url": "https://example.com/form", "wait": 2000 })
page_snapshot()              // understand the page
get_form_fields()            // discover all form fields
fill_form({ "fields": [
  { "selector": "[name='email']", "value": "user@example.com" },
  { "selector": "[name='plan']", "value": "Pro", "type": "select" },
  { "selector": "[name='agree']", "value": "true", "type": "checkbox" }
]})
click_element({ "selector": "button[type='submit']", "wait": 2000 })
wait_for_url({ "pattern": "/success" })
get_page_text({ "selector": ".confirmation" })
```

### Data extraction pipeline
```
safari_url({ "url": "https://news.ycombinator.com", "wait": 2000 })
safari_js({ "code": "Array.from(document.querySelectorAll('.titleline a')).map(a => ({title: a.textContent, url: a.href}))" })
// Process with shell:
run_shell({ "command": "python3 -c 'import json,sys; data=json.load(sys.stdin); [print(f\"{i+1}. {d[\"title\"]}\") for i,d in enumerate(data)]'", "input": "<output from safari_js>" })
```

### Navigate and interact by visible text
```
safari_url({ "url": "https://example.com", "wait": 2000 })
click_text({ "text": "Sign in" })
wait_for_element({ "selector": "#login-form" })
fill_form({ "fields": [{ "selector": "#email", "value": "user@test.com" }] })
click_text({ "text": "Continue", "elementType": "button" })
```

### Dynamic content with waits
```
click_element({ "selector": "#load-button" })
wait_for_text({ "text": "Results loaded", "timeout": 10000 })
get_table_data({ "selector": "#results-table" })
```

### Screenshot and read page state
```
safari_url({ "url": "https://example.com", "wait": 1500, "screenshot": true })
page_snapshot()                    // URL, title, links, forms, scroll position
get_links({ "selector": "nav" })   // extract navigation links
```

### Native app automation
```
open_app({ "name": "TextEdit" })
type_text({ "text": "Hello from MacWright!", "wait": 500 })
press_key({ "key": "a", "modifiers": ["cmd"] })   // select all
press_key({ "key": "c", "modifiers": ["cmd"] })   // copy
get_clipboard()                                     // read copied text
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
npm test   # runs smoke suite (22 non-Safari tools)
```

All tools verified on Apple Silicon Mac (M-series), screen resolution 1728×952. Safari-specific tools require "Allow JavaScript from Apple Events" in Safari developer settings.

## Changelog

### Loop-246 (latest)

New tools:
- **screen_parse**: OmniParser V2 integration — takes screenshot, sends to local YOLO+OCR+Florence-2 server, returns structured UI elements with screen-pixel coordinates. Use for native app automation or anti-bot websites where DOM injection is detected. Requires OmniParser server on port 8650.

Improvements:
- **page_snapshot nav detection**: picks header navigation (2-30 links) over footer navboxes (100+ links). Sorts candidates by vertical position, prefers reasonable-size navs. Fixes Wikipedia showing 160-link footer navbox instead of 12-link main menu.

### Loop-245

Improvements:
- **page_snapshot scroll page indicator**: `scroll.page` field shows "3/18" format for multi-page content. Replaces separate `scrollPages`/`currentPage` with compact string inside scroll object.
- **get_page_info scroll page indicator**: shows "39% (page 3/18)" instead of just "39%" on long pages. Immediate position context.
- **page_snapshot iframes detailed info**: shows name, id, src URL, and brief text content (same-origin) or `crossOrigin` flag per frame. Previously only showed count. Critical for frameset pages where all content is in frames.
- **page_snapshot aria-live fix**: excludes `aria-live="off"` elements from alerts. Shows actual aria-live value ("polite"/"assertive") instead of generic "live".

### Loop-244

Improvements:
- **page_snapshot formLabels**: label truncation increased from 40→60 chars — prevents useful labels from being cut off. Dedup by label+type key prevents responsive duplicate forms from cluttering output. Shows `{total:N}` when >20 fields.
- **role attribute consistency**: `click_element`, `click_text`, `hover_element` now include ARIA `role` in results — previously only `find_element` reported it. Makes ARIA buttons/tabs/links identifiable across all interaction tools.

### Loop-243

Improvements:
- **page_snapshot images**: no longer requires alt text — shows `src` filename fallback when alt is empty. Detects broken images via `complete && naturalWidth === 0` with `broken: true` flag. Useful for QA/testing workflows.
- **page_snapshot tables**: detects key-value type upfront — when table has no `<thead>` headers, checks first 5 body rows for th+td pattern and adds `type: "key-value"`. Helps predict `get_table_data` output format.

### Loop-242

Improvements:
- **page_snapshot `_vis()`**: now rejects `visibility:hidden` and `opacity:0` elements — previously only checked `offsetParent` for `display:none`. Consistent with `wait_for_element` / `is_element_visible`.
- **get_form_fields**: filters by visibility — only returns usable fields. Reports `hiddenFields` count when responsive duplicates or hidden fields exist.
- **get_table_data**: key-value tables with 2+ value columns now include `valueHeaders` array from the header row — maps column names to value array indices.

Fixes:
- **find_element / findElementScreenCoords**: invalid CSS selectors now return proper error messages instead of silent "Failed to parse JS result:". Added try/catch in all 3 IIFE paths.

### Loop-241

Improvements:
- **page_snapshot headings**: `{total:N}` appended when >25 headings truncated — consistent with tables, details, images truncation reporting.
- **page_snapshot buttons**: `{total:N}` appended when >10 unique buttons truncated — same consistency pattern.
- **get_element_attr**: `dataset.*` prefix support — `dataset.userId` reads `data-user-id` attribute. Works in both single and `all:true` modes.

### Loop-240

Improvements:
- **page_snapshot modal detection**: CSS class-based fallback (`.modal`, `.dialog`, `.popup`, `.lightbox`) when semantic `dialog[open]`/`[role="dialog"]` finds nothing. Filters by visibility + position (fixed/absolute) to avoid false positives.
- **page_snapshot heading IDs**: uses first heading child of parent (`:scope>h1-h6`) instead of strict `firstElementChild`. Python docs with `<span>` anchors before headings now all get IDs.
- **page_snapshot images**: shows up to 5 content images with `alt` text and `size` (e.g. `{alt:"Rust logo", size:"150x150"}`) instead of just a count. Filters images >= 40x40 with alt text.

### Loop-239

Improvements:
- **scroll_page**: `[page N/M]` progress indicator — shows current page and total pages for easy scroll planning.
- **scroll_page / scroll_to_element / get_page_text(viewport:true)**: `nextHeading` field — reports the first h1-h3 heading below the viewport, helping AI decide whether to keep scrolling.
- **page_snapshot headings**: inherit ID from parent element when heading has no ID — Python docs `<section id="creating-tasks"><h2>Creating Tasks</h2>` now shows `id:"creating-tasks"` in heading outline.
- **page_snapshot table info**: show up to 8 headers (was 5) with 30 char limit (was 20); report `columns` count when truncated.
- **waitForPageReady**: timeout message includes current readyState and detects unchanged URL (navigation may not have started).

### Loop-238

Improvements:
- **scroll_page / scroll_to_element / get_page_text(viewport:true)**: `currentHeading` now tracks the current section — scans h1-h3 headings and reports the last one above the viewport (or first in viewport). Previously returned null in long sections. Also skips empty-text headings (e.g. Wikipedia TOC toggle h2).
- **find_element / click_element / hover_element**: ARIA `role` attribute now included in results — helps identify interactive elements using `div/span` with `role="button"`, `role="tab"`, etc.
- **click_text**: removed `option` and `nav` from default selector list — `<option>` elements inside `<select>` always have zero size, `<nav>` is a container not a click target.

### Loop-234–237

Improvements:
- **find_element / click_element / click_text / hover_element**: `title` attribute included in results when different from element text — useful for truncated titles (e.g. books.toscrape "A Light in the..." → title "A Light in the Attic").
- **find_element / click_element / click_text**: image alt text fallback for links with no text — `<a><img alt="Logo"></a>` now returns text "Logo" instead of empty.
- **scroll_page / scroll_to_element**: `currentHeading` in results — first visible h1-h3 heading, shows as "Section: ..." for page position context.
- **get_page_text**: `section:true` now works on GitHub repos (`.markdown-heading` wrapper) and any site using div/header wrappers around headings. Generic detection: if heading is first child of div/header whose innerText equals heading text, walks from wrapper's siblings.
- **get_page_text**: `all:true` mode preserves newlines — code blocks in `<pre>` elements now retain line breaks instead of collapsing to single line.
- **get_table_data**: `cleanHeader()` strips `<sup>` citation references from headers — "Status[35]" → "Status".
- **safari_tabs**: tab separator changed from pipe to tab character — page titles containing `|` no longer break parsing.

Fixes:
- **fill_form**: `submit:true` calls `requestSubmit()` directly instead of via `setTimeout` — Wikipedia search autocomplete no longer intercepts deferred submit.
- **get_page_info**: textPreview fallback strips script/style/noscript before reading innerText — fixes Safari quirk where display:none scripts leak into output.
- **get_page_text**: `section:true` handles MDN-style nested `<section>` structure — collects inner siblings then walks outer section siblings.

### Loop-227–233

Improvements:
- **get_table_data**: cell value truncation at 300 chars — prevents layout tables (like HN's table-based layout) from producing thousands of chars per cell.
- **get_table_data**: `timeout` param — auto-waits for table to appear before extracting (consistent with `get_page_text`).
- **get_page_text**: `timeout` param — auto-waits for selector element before extracting text. Combines `wait_for_element` + `get_page_text` into single call.
- **get_page_text**: hidden text diagnostic — when element has no visible text but has textContent, reports the CSS reason (visibility:hidden, display:none) and hidden char count.
- **find_element**: `all:true` mode now includes `bounds` (left, top, width, height) per element — matches single-mode behavior, useful for layout analysis.
- **get_links**: text truncation increased from 80 to 120 chars — preserves longer titles (e.g. GitHub issue titles).
- **scroll_element**: `wait` param for consistency with other action tools.
- **drag_element**: `timeout` param — auto-waits for both start and end elements to appear before dragging.
- **wait_for_element**: `minCount` param — waits until at least N elements match (useful for lazy-loaded lists).

Fixes:
- **safari_js**: disabled async/await detection in iframe path — async polling uses `window.__sjsR` on main document, wrong context for iframe execution.
- **safari_js**: async exec timeout headroom — `execCommand` timeout now adds 3s buffer so AppleScript poll loop can return its own timeout error before process kill.

### Loop-225–226

Improvements:
- **safari_js**: **async/await support** — code containing top-level `await` is automatically detected and executed via async IIFE with AppleScript polling. Works for expressions (`await fetch(url).then(r => r.json())`), multi-statement code, and explicit `return`. Previously, async code returned `{}` (a Promise object).
- **scroll_to_element**: returns visible text preview (up to 400 chars) after scrolling — consistent with `scroll_page`.
- **wait_for_element**: timeout diagnostics — when `visible:true` times out, now diagnoses whether element exists in DOM but is hidden (`display:none`/`visibility:hidden`/`opacity:0`) vs truly absent.
- **Refactor**: extracted `buildVisibleTextJS` shared helper — deduplicates visible text extraction between `scroll_page` and `scroll_to_element`, adds text deduplication and h5/h6 support.

### Loop-222–224

Improvements:
- **scroll_page**: returns visible text preview after scrolling — extracts content from headings, paragraphs, list items, table cells, etc. visible in the viewport (up to 300 chars). Scoped to content container (`<main>`/`<article>`/`[role='main']`) for performance.
- **get_page_text**: new `viewport:true` param — returns only text visible in the current viewport. Great for reading content page-by-page after `scroll_page`. Includes scroll position indicator.
- **safari_url**: auto-retries navigation on empty error (context menu/dialog blocking Safari) — presses Escape and retries once. Provides helpful error message instead of blank "Failed to navigate:".
- **press_key**: `count > 1` now batched into single AppleScript `repeat N times` block instead of N separate calls (~100ms saved per repetition).
- **type_text**: warns when `slowly` param is ignored for non-ASCII text (clipboard paste used instead of char-by-char typing).

### Loop-220–221

Improvements:
- **scroll_page**: new `pages` param — scroll by viewport heights (`pages:1` = one screenful down, `pages:-1` = up). Keeps 10% overlap for reading context. More intuitive than calculating pixel values.
- **scroll_to_element**: now reports page scroll position (`"top"` / `"bottom"` / `"42%"`) in result — consistent with `scroll_page` and `page_snapshot`.
- **page_snapshot**: includes `scrollPages` count (total screenfuls, e.g. 60 for a long Wikipedia article). Helps plan scrolling strategy.
- **get_page_info**: includes brief text preview (200 chars, paragraph-first heuristic).
- **safari_js**: timeout error now includes page URL — was the only error path missing it.

### Loop-218–219

Improvements:
- **drag_element**: **BUG FIX** — HTML5 DnD DataTransfer interception. Synthetic DragEvent objects don't persist `setData`/`getData` across dispatches due to browser security model. Fixed with custom `_store` object that shadows the native DataTransfer, ensuring drag-and-drop data survives across `dragstart` → `drop` event chain.
- **fill_form**: reports `(DISABLED)` warning in result text when filling disabled fields (previously silent).
- **get_page_info**: now includes scroll position (`"top"` / `"bottom"` / `"42%"`) for scrollable pages — lightweight alternative to `page_snapshot` for checking scroll state.

### Loop-214–217

Improvements:
- **waitForPageReady**: all navigation tools (`click_element`, `click_text`, `fill_form` submit, `navigate_back`, `navigate_forward`) now capture `previousUrl` before navigation, fixing cross-origin `waitUntil` race conditions (consistent with `safari_url` fix from loop-213).
- **page_snapshot**: `formLabels` filters out checkbox/radio inputs not inside `<form>` (removes Wikipedia-style CSS toggle hacks). Also detects adjacent text node labels (consistent with `get_form_fields` and `fill_form`).
- **page_snapshot**: `buttons` list filters out checkbox/radio inputs (form controls, not actionable buttons).
- **diagnostics**: `href` filter failures now show href attributes in error messages. Combined text+href filter reports both in timeout diagnostics.

### Loop-210–213

Improvements:
- **wait_for_element**: `href` filter param for link disambiguation (consistent with click_element/hover_element/find_element).
- **wait_for_text**: timeout diagnostic now shows text preview (up to 200 chars of visible text on the page).
- **focus_element, scroll_to_element, is_element_visible, screenshot_element**: all now support `href` filter param for consistent element targeting.
- **safari_url**: **BUG FIX** — `waitUntil` race condition for cross-origin navigation. Phase 1 now checks URL change (not just readyState) to reliably detect navigation start. Fixes false-positive where DNS+TLS delay caused the old page's readyState to appear "complete".

### Loop-203–209

Improvements:
- **drag_element**: surfaces `startObscuredBy` / `endObscuredBy` from hit-test (consistent with click_element/hover_element).
- **find_element**: `offset` param for `all:true` mode — paginate through large element lists (e.g. `offset:50, maxResults:50`).
- **get_links**: `offset` param for pagination (consistent with find_element and get_table_data).
- **get_form_fields**: shows adjacent text nodes as labels for unlabeled inputs (bare checkboxes/radios).
- **fill_form**: label finder now matches adjacent sibling text nodes — consistent with get_form_fields.
- **runSafariJS**: auto-detects Safari-not-running errors for all 20+ tools using it (single-point fix).
- **safari_url**: includes h1 in results (both waitUntil navigation and no-arg URL check).

### Loop-197–200

Improvements:
- **scroll_to_element**: result now includes `tag`, `viewportTop`, `viewportLeft`, `width`, `height` — confirms element type and viewport position after scrolling.
- **findElementScreenCoords**: detects when target element is obscured by another element (cookie banner, overlay). Reports `obscuredBy` field with obscuring element's tag+selector. Surfaced in `click_element`, `hover_element`, and `click_text` native path results.
- **click_text**: native click path now detects obscured elements (consistent with `click_element`/`hover_element` via `findElementScreenCoords`).
- **get_table_data**: new `offset` param — skip first N data rows for pagination. Use with `maxRows` for slicing large tables (e.g. `offset:10, maxRows:10` for rows 11-20). Works for both regular and key-value tables.

### Loop-195–196

Improvements:
- **find_element**: timeout now calls `runTimeoutDiag` — shows selector match count and sample texts when text/href filter fails. Was bare error message without diagnostics.
- **click_element + click_text**: jsClick paths now detect hidden/zero-size elements via `getBoundingClientRect` — warns in result. Previously only native click paths had this detection.
- **screenshot_element**: new `timeout` param — auto-waits for element to appear before screenshotting. Saves chaining `wait_for_element` + `screenshot_element` for AJAX-loaded content.

### Loop-193–194

Improvements:
- **focus_element + scroll_to_element**: new `timeout` param — auto-waits for element to appear before acting. Consistent with `click_element`/`hover_element`/`find_element`.
- **get_table_data**: new `index` param (0-based) for selecting among multiple matching tables. Reports `tableIndex`/`totalTables`. Error now lists available tables on the page.
- **wait_for_url**: new `regex` param — consistent with `wait_for_text` regex support. Returns matched portion in result.
- **page_snapshot**: `tables` field now shows array of table descriptions (rows, selector, caption, headers) instead of just a count. Up to 8 tables listed.

### Loop-190–192

Improvements:
- **innerText migration**: completed migration from `textContent` to `innerText` for all text matching and display paths (`click_text`, `get_page_text`, `is_element_visible`). Hidden elements (display:none, script tags) are now correctly excluded from text matching.
- **click_text consistency**: now detects hidden (zero-size) elements with warning, includes `pageH1` in `waitUntil` navigation results — consistent with `click_element`.
- **hover_element**: new `visible` param for timeout (consistent with `click_element`), hidden element detection with warning.
- **page_snapshot**: textPreview now falls back to `#content`/`.content`/`[id*='main-content']` before `document.body` — better content extraction on pages without semantic `<main>`/`<article>` tags.
- **find_element**: `_ep` helper includes `title` attribute when it differs from element text — useful for CSS-truncated links.
- **Screenshot on error**: added to `focus_element` and `drag_element` (both start+end paths).

Refactoring:
- Extracted `buildTextMatchJS()` shared helper — contextual text matching `_tm` function defined once instead of inline in 3 places.
- Extracted `runTimeoutDiag()` shared helper — deduplicates timeout diagnostic code from `click_element` and `hover_element`.

### Loop-188–189

Improvements:
- **Screenshot on error**: tools with `screenshot:true` now include the screenshot in error responses (timeout, element not found, etc.) — saves a debug round-trip. Affected: `click_element`, `click_text`, `hover_element`, `wait_for_element`, `wait_for_text`, `wait_for_function`, `wait_for_url`, `scroll_to_element`, `fill_form`.
- **Contextual text matching**: `text` filter on `click_element`, `find_element`, `hover_element`, `wait_for_element`, `focus_element`, `scroll_to_element`, `is_element_visible`, `screenshot_element`, `get_element_attr` — when targeting elements with no text (checkboxes, radio buttons, inputs), falls back to the closest semantic container (`li`, `label`, `tr`, `td`, `fieldset`) text. Enables `click_element(selector:'.toggle', text:'Walk the dog')` to target the checkbox in that row. Elements that have their own text are unaffected.

### Loop-186–187

Improvements:
- **find_element**: new `timeout` param — auto-waits for element to appear before returning. Polls every 200ms. Eliminates common `wait_for_element` + `find_element` two-call pattern for AJAX-loaded content.
- **wait_for_text**: new `regex` param — when true, treats text as a regular expression pattern (e.g. `'Order #\\d+'`, `'\\d+ results'`). Returns the matched text in the result. Works with `gone:true` for disappearance detection.
- **get_element_attr**: new `style.` prefix — use `'style.display'`, `'style.color'`, `'style.backgroundColor'` to read computed CSS properties via `getComputedStyle()`. Works in both single and `all:true` modes.

### Loop-183–185

Bug fixes:
- **fill_form(submit:true)**: `requestSubmit()` was called synchronously, racing with the IIFE return statement — navigation would swallow the result or fail silently. Now deferred via `setTimeout(fn,0)`, same pattern as `jsClick` in `click_element`.

Improvements:
- **click_text**: new `index` param — click the Nth matching element in document order (overrides default specificity sort). Useful when multiple buttons have the same text (e.g. "Delete").
- **click_text**: error diagnostic now shows visible buttons/links text when no match found — helps correct typos and find the right text to use.
- **Display text**: completed innerText migration for all remaining display-text locations (getPageNav, buildErrDiagJS diagnostics, get_links, get_page_info, page_snapshot h1/headings/navLinks/buttons). Filtering logic correctly kept as textContent.
- **safari_js**: added timing suffix for slow calls (already in source from loop-183).
- **execCommand**: removed broken `input` option (stdin doesn't work with execFile for EOF-sensitive programs). Added clear comment pointing to spawn-based alternatives.

### Loop-180–182

Bug fixes:
- **type_text**: Unicode path (emoji, CJK, accents) used `execFile` for pbcopy which hangs indefinitely because `execFile` doesn't close stdin properly. Now uses spawn-based `pbcopyText` utility.

Improvements:
- **afterAction screenshots**: now report image dimensions and locked screen warning (consistent with main `screenshot` tool).
- **run_shell**: reports execution time for slow commands (≥1s) — shows `(N.Ns)` suffix.
- **get_screen_size**: reports `scaleFactor` on retina displays (>1) — helps understand coordinate conversion.

Refactoring:
- Extracted `isScreenLocked()` to shared `utils/screen-lock.ts` — was duplicated between `safari.ts` and `screenshot.ts`.
- Extracted `pbcopyText()` to shared `utils/pbcopy.ts` — used by `clipboard.ts` and `keyboard.ts`.
- DRY `run_applescript` — eliminated duplicate error/result handling (net -19 lines).

### Loop-175–179

Improvements:
- **click_text**: new `selector` param — scope text search to a container element (e.g. `'#main'`, `'.modal'`, `'nav'`). Only elements within the container are searched.
- **press_key**: new `count` param (1-100) — repeat a key N times in one call. Saves round-trips for arrow navigation, delete, etc.
- **getPageNav/navigation results**: `click_element`, `click_text`, `fill_form`, and `safari_tabs` with `waitUntil` now include `pageH1` in results (when h1 differs from title). Saves a follow-up `get_page_info` call.
- **screenshot**: output text now includes image dimensions (e.g. "1280×741") alongside file size.
- **run_applescript**: output trailing newlines trimmed.

Performance:
- **list_windows**: rewritten from N+1 AppleScript calls to a single JXA call — gets all visible apps with window titles and bounds in one `osascript` invocation.
- **get_frontmost_app**: consolidated from 2 AppleScript calls to single JXA call (consistent with `list_windows`). Removed dead `getAppWindowInfo` helper.

### Loop-171–174

Improvements:
- **click_text**: match reporting renamed `matchCount`/`matchTags` → `total`/`matches` for consistency with `click_element` and `hover_element`.
- **click_element/click_text**: `waitUntil` now always reports `navigatedTo`/`pageTitle` (previously only on successful load — now also on timeout for debugging).
- **safari_tabs**: `close` action reports closed tab name and newly active tab URL+title. `new`/`select` with `waitUntil` report final URL+title after load.
- **page_snapshot**: `scroll.position` field shows "fits", "top", "bottom", or "N%" for quick scroll state. Buttons show `type:"submit"` for form submit buttons.
- **safari_url**: get-current-URL mode (no URL arg) now returns `URL "title"` format via JS-first approach.
- **get_page_info**: now returns `h1`, `links`, `formFields`, and `scrollable` in addition to URL/title/readyState — lightweight alternative to `page_snapshot`.

### Loop-169/170

Improvements:
- **fill_form**: new `timeout` param — auto-waits for all fields (selector AND label-based) to exist before filling. Polls every 200ms. Useful for SPAs where form fields appear after AJAX calls.
- **find_element**: new `maxResults` param in `all:true` mode — overrides default 50-element limit for extracting large lists.
- **safari_js**: error messages now include page URL for debugging context (both JS runtime errors and AppleScript-level errors).

### Loop-167/168

Improvements:
- **click_element/click_text/hover_element**: now include element `id` in results when present — consistent with `find_element`.
- **wait_for_url**: reports page title alongside URL in both success and timeout paths — consistent with all other navigation tools.
- **is_element_visible**: adds `reason` field when `visible:false` (display:none, visibility:hidden, opacity:0, or detached). Also reports `zeroSize:true` for zero-dimension elements.
- **get_element_attr**: all not-found error responses now include page URL for debugging context.

### Loop-164/165/166

Improvements:
- **fill_form**: now reports verified field values in output — shows actual checkbox state (checked/unchecked), selected option text, and text input value after setting. Catches React-controlled inputs that reset values.

- **wait_for_element**: `gone:true` timeout now shows element info (tag, text, count) and detects CSS-hidden elements, suggesting `visible:true` when element is hidden via CSS rather than removed from DOM.

Fixes:
- **click_element/click_text**: `jsClick` description corrected from "DOM element.click()" to "Dispatch a MouseEvent" (matches actual implementation with modifier key support).
- **click_text**: description corrected from "first element" to "most specific element (shortest text)" — matches actual selection logic.

Performance:
- **wait_for_function/text/element**: timeout diagnostic paths now combine value/scope check + URL fetch into a single JS call (saves ~100-200ms on timeout).

### Loop-162/163

Improvements:
- **safari_reload**: now reports URL and page title after reload (consistent with `safari_navigate_back`/`forward`).
- **hover_element**: timeout diagnostic shows selector match count and sample texts when text/href filter fails (consistent with `click_element`).
- **safari_tabs**: `select` and `new` actions now include page title in result.
- **drag_element**: warns when start/end elements are hidden (zero size).

Fixes:
- **focus_element**: JSON `{error}` response was returned as success text — now properly parsed and sets `isError:true`.
- **scroll_to_element**: same fix — element-not-found JSON error was returned as success text.
- **page_snapshot**: fallback path (when JS fails) now correctly sets `isError:true`.

### Loop-161

Improvements:
- **scroll_page**: reports boundary indicators — `(at top)`, `(at bottom)`, `(page fits in viewport)`, or `(N%)` after scrolling. Returns JSON from JS for cleaner parsing.
- **scroll_element**: reports position indicator — `"top"`, `"bottom"`, or `"N%"` for scrollable containers. Consistent with `scroll_page`.

### Loop-160

Improvements:
- **wait_for_text**: timeout with scope selector now checks if scope element exists on page — adds "Note: scope element not found" to help diagnose selector typos.

Fixes:
- **get_links**: scope-not-found error now properly sets `isError:true` instead of returning error JSON as plain text.
- **get_form_fields**: scope-not-found error now properly sets `isError:true` (same pattern).

### Loop-159

Improvements:
- **wait_for_element**: timeout now shows available elements when text filter fails — runs diagnostic JS to list matching base-selector elements with their text content.
- **wait_for_function**: timeout now shows last evaluated value — evaluates the raw expression one more time on timeout so user sees why the condition wasn't met (e.g. "Last value: 3").
- **scroll_element**: error now shows scrollable containers — scans page for `overflow:auto/scroll` elements when selector not found, lists up to 5.
- **safari_js**: returns `""` for empty strings instead of `(no output)` — makes empty string results distinguishable from expressions with no output.

### Loop-158

Refactors:
- **safari.ts**: renamed `matchSamples` → `matches` across all tools (`findElementScreenCoords`, `click_element` jsClick/native, `hover_element`, `find_element`). Eliminates intermediate rename in handlers — JS output and TS types now use consistent naming.

Improvements:
- **focus_element**, **scroll_to_element**: error diagnostics now use `buildErrDiagJS` — shows available elements when text filter fails, includes page URL. Consistent with `click_element` and `hover_element`.
- **get_page_text**: section mode (`section:true`) now prepends heading/parts/length metadata before text content. Was computing but discarding these values.

### Loop-157

Refactors:
- **click_element**: jsClick path now uses `buildFindElJS` stmt form — gets `_els` array for free, eliminating 8 lines of duplicate filter/count code. Uses new `buildErrDiagJS` shared helper for error diagnostics (same pattern as `findElementScreenCoords`).
- **safari.ts**: extracted `buildErrDiagJS()` helper — deduplicates error diagnostic JS generation between `findElementScreenCoords` and `click_element` jsClick path.

### Loop-155–156

Improvements:
- **drag_element**: auto-detects `draggable` attribute — only uses HTML5 DragEvent API for `draggable="true"` elements, falls back to native cliclick drag for mouse-event-based implementations (jQuery UI, Sortable.js).

Refactors:
- **page_snapshot**: extracted `_vis(el)` shared visibility helper — replaces 6 inline `offsetParent`/`getComputedStyle` checks. Reuses `_ffVis` filtered array for formLabels (eliminates duplicate DOM query + filter).
- **find_element**: removed dead `delete result.vl; delete result.vt;` (fields removed in loop 147).

### Loop-153–154

Refactors:
- **safari_js**: extracted `scanTopLevel(s, callback)` shared JS scanner — replaces duplicated brace-depth + string/comment skipping loops in `hasTopLevelReturn` and `findLastTopLevelSemi`. Saves 14 lines.
- **find_element**: extracted `_ep(el, o, origin)` shared JS helper for element property extraction (id, href, target, ariaLabel, form fields). Deduplicates between all-mode and single-mode. Also extracted `diagCode`/`errSuffix` TS variables for error handling.

### Loop-151–152

Improvements:
- **page_snapshot**: `formFields` count and `formLabels` list now filter by visibility — excludes fields in collapsed menus, hidden dropdowns, etc. New `hiddenFormFields` property shows count of hidden fields when >0. Wikipedia goes from 18 noisy toggle labels to 2 visible search fields.
- **hover_element**: result construction uses explicit if-checks instead of spread operators — consistent with click_element and click_text patterns.

### Loop-149–150

Improvements:
- **click_text**: `matchCount` now excludes ancestor/descendant elements — counts only peer matches. "Add Element" button no longer inflates count from parent `<div>` containers.
- **scroll_to_element**: leaner output — removes `viewportTop`/`viewportLeft`/`width`/`height` (unused), adds element `id` when present for chaining with other tools.
- **fill_form refactor**: extracted `_fsel` (select matching) and `_ftxt` (text input filling) shared JS helpers. Deduplicates ~40 lines of inline JS between explicit-type and auto-detect paths.

### Loop-146–148

Improvements:
- **Token savings**: `page_snapshot` omits null/zero/empty fields (`h1:null`, `description:null`, `images:0`, `tables:0`, `buttons:[]`, `formFields:0`, `headings:[]`, `readyState:"complete"`). Only included when they carry meaningful data.
- **Token savings**: `find_element`, `findElementScreenCoords`, `click_text` now pre-compute screen `x,y` coordinates in JS. Removes `bounds`, `vl`/`vt`, `rect` overhead — results are directly usable for `click(x, y)`.
- **Performance**: `wait_for_element` combines check + text extraction into single JS call, saving ~300ms per successful wait.
- Same-origin URL shortening extended to `click_element` jsClick and `click_text` (both paths). Now consistent across all tools that report hrefs.
- **Bug fix**: same-origin href shortening now correctly handles domain-prefix URLs (e.g. `example.computer.com` no longer matches origin `example.com`).
- **Refactor**: extracted `getPageNav()` helper — replaces 8 inline occurrences of URL+title fetch boilerplate.
- `page_snapshot` textPreview truncates at word boundary instead of mid-word.

### Loop-143–145

Improvements:
- **Token savings**: `get_links`, `find_element`, and all click/hover tools now shorten same-origin hrefs to just the path (e.g. `/page` instead of `https://example.com/page`). External links keep full URL. Also omits `target="_self"` (the default).
- `wait_for_url`: new `gone` param — waits for URL to STOP containing a pattern. Useful after form submit when you don't know the destination URL.
- `findElementScreenCoords`: returns `matchSamples` (first 3 elements as tag:text) when total > 1 — helps debug which element was clicked when multiple match.
- `fill_form`: result now includes values set in each field (e.g. `→ input="Alice"` instead of just `→ input`).
- `get_links`: deduplicates by href — keeps entry with longest text when multiple links point to same URL.
- `page_snapshot`: deduplicates formLabels (fixes duplicates from mobile+desktop versions).
- `screenshot_element`: includes element text in output message.
- Error diagnostics: when text/href filter fails, tools now show up to 5 available elements from the base selector. `click_text` also reports hidden match count.

### Loop-141–142

Improvements:
- `get_page_text`: `text` filter param now works in all modes — `all:true` filters results by text content, single mode finds first element matching both selector and text. Previously only worked in `section:true` mode.
- `page_snapshot`: includes primary nav links from `<nav>` element — shows text + path for up to 10 items. Saves an extra `get_links(selector:'nav')` call.

Bug fixes:
- `safari_js`: SyntaxErrors now return proper error messages instead of silent "(no output)". Safari's `do JavaScript` returns exit 0 + empty stdout for SyntaxErrors, bypassing JS-level try/catch. Added AppleScript-level try/on error wrapper to catch these.

### Loop-138–140

Improvements:
- `get_table_data`: new `maxColumns` param (default 20) — truncates wide tables and reports `totalColumns`. Prevents massive JSON responses on wide tables.
- `page_snapshot`: detects `[role="alert"]`, `[role="status"]`, and `[aria-live]` elements with visible content. Reports role, text, and id — useful for flash messages, error banners, and toast notifications after form submissions.
- `get_form_fields`: omits null/false fields (id, placeholder, required, disabled, checked, value) — reduces typical field from 10 properties to 4-5. Significant token savings.
- `find_element`: omits `checked:false` for unchecked checkboxes/radios — only includes `checked:true`.
- `run_shell`: fixed cwd description — was "home directory", actually defaults to MCP server's working directory.

Bug fixes:
- `find_element`: `all:true` now includes `id` field in results — was extracted in JS but dropped in TypeScript mapping.

### Loop-133–137

Bug fixes:
- `safari_js`: multi-statement code without `return` (e.g. `var x = 5; x + 10`) now works — previously silently failed because the tool wrapped it as `return __s(var x = 5; x + 10)` causing a SyntaxError that Safari swallowed. Now detects statement-level code via top-level semicolon scanner and statement keyword detection, splits into `statements; return lastExpr`. Also handles bare statements without semicolons (`var x = {a:1}`, `if(){}`, `for(){}`) by executing and returning void 0.
- `safari_js`: iframe code path had the same multi-statement bug — fixed to construct proper function body with embedded return.
- `safari_js`: semicolon scanner and return-detection scanner now skip line comments (`//`) and block comments (`/* */`). Previously a `return` or `;` inside a comment could cause incorrect code wrapping.
- `safari_js`: timeout detection improved — now shows "JavaScript timed out after Nms" with clear guidance instead of empty "JavaScript error:" message.

Improvements:
- `execCommand`: returns `timedOut` flag for timeout detection in callers.

### Loop-129–132

Improvements:
- `scroll_to_element`: auto-detects fixed/sticky headers covering the target element and scrolls extra to clear them. Reports `adjustedForHeader` offset when compensation applied.
- `find_element`: returns `id` field for elements with HTML IDs — enables direct scroll_to_element/CSS targeting.
- `get_page_text`: new `section:true` mode extracts content from a heading to the next heading of same/higher level. Handles Wikipedia's `div.mw-heading` container pattern. `text` param filters headings by content. Script/style elements stripped from section output.
- `page_snapshot`: reports `focusedElement` (tag/id/name/type/value/selector) when a non-body element has focus. New `textPreviewLength` param (default 500) controls text preview size.

### Loop-128

Improvements:
- `page_snapshot`: detects `<details>` disclosure elements — reports summary text, open/closed state, and ID. Shows up to 10 with total count. Helps identify collapsible FAQ sections and documentation content.
- `fill_form`: gains `waitUntil` param (requires `submit:true`) — waits for page load after form submission and reports `navigatedTo` URL + `pageTitle`. Eliminates common 3-call `fill_form` + `wait` + `get_page_info` pattern.

### Loop-127

Improvements:
- `click_element`: timeout error now includes diagnostics — selector match count, sample element texts when text/href filter excludes all matches, visibility state. Helps quickly diagnose why an element wasn't found.
- `click_text`: timeout error reports if matching elements exist but are all hidden (e.g., "3 matching elements exist but all hidden")

### Loop-125

Improvements:
- `page_snapshot`: detects open dialogs (`<dialog open>`, `[role="dialog"]`, `[role="alertdialog"]`) and reports their text + id. Helps LLMs know when a modal is blocking page interaction.

### Loop-124

Improvements:
- `get_element_attr`: add `text` filter (substring match) and `index` param for disambiguation. Single mode reports `total` when >1 match
- `is_element_visible`: add `index` param for Nth match (all element tools now have `index`)

### Loop-123

Improvements:
- `focus_element`: add `index` param for Nth match (consistent with click/find/hover/screenshot)
- `scroll_to_element`: add `index` param for Nth match
- `get_links`: text filter now matches `ariaLabel` in addition to `textContent` — icon-only links are now discoverable
- `drag_element`: reports `method` ("dragEvent" or "native") in result

Bug fixes:
- `drag_element`: fix double-swap on `draggable="true"` web elements — synthetic DragEvents now run first, native cliclick skipped when web DnD succeeds

### Loop-121

Improvements:
- `click_element`: native click path now includes `tag` in result (was already in jsClick path and click_text)

### Loop-120

Improvements:
- `page_snapshot`: textPreview now prefers `<article>` over `<main>` when article is nested inside main. Produces more focused content previews on GitHub and similar sites where `<main>` includes navigation.

### Loop-119

Improvements:
- `click_element`: jsClick path now returns `tag` in result (consistent with native click path and click_text)
- `screenshot_element`: returns clear error for hidden/zero-size elements instead of attempting 0x0 capture

### Loop-118

Improvements:
- `find_element`: gains `index` param — inspect the Nth matching element (0-based) instead of the first. Useful after `find_element(all:true)` to get full details on a specific match.
- `hover_element`: gains `index` param — hover over the Nth matching element. Consistent with click_element/find_element.
- `screenshot_element`: gains `index` param — capture the Nth matching element. Consistent with click_element/find_element.

Bug fixes:
- `wait_for_element`: text extraction after element found was calling `buildFindElJS` twice redundantly, generating bloated JS. Fixed to use statement form properly.

### Loop-117

New features:
- `click_element`: gains `index` param — click the Nth matching element (0-based). Use with `find_element(all:true)` to identify the right index. Works with both native and jsClick paths.

### Loop-116

New features:
- `wait_for_element`: gains `gone` param — wait for element to DISAPPEAR from DOM (mirrors `wait_for_text` gone:true). Useful for loading overlays and spinners.

Improvements:
- `find_element`: returns `disabled` and `required` for form elements (both single and all:true modes).
- `page_snapshot`: includes `iframes` count when >0 — helps detect frame-based pages.

Bug fixes:
- `fill_form`: `submit:true` now works when all fields are radio/checkbox/select — falls back to `requestSubmit()` on the last field's closest form instead of silently doing nothing.

### Loop-115

Improvements:
- `get_page_text`: when selector matches multiple elements (e.g. `p`), skips empty ones to return the first element with actual text content.
- `click_text`: `matchTags` now shows `tag:text` (e.g. `["a:Issues 5k+", "span:Issues"]`) using innerText for cleaner debugging of ambiguous matches.
- `screenshot_element`: shows total match count when multiple elements match the selector.

### Loop-114

Improvements:
- **`total` match count**: `click_element`, `hover_element`, `is_element_visible`, `focus_element`, and `scroll_to_element` now report `total` when multiple elements match the selector. Helps detect ambiguous selectors. Previously only `find_element` had this.
- `is_element_visible`: now returns `tag`, `text`, and `total` in addition to `exists`/`visible`/`inViewport`.
- `focus_element`: returns `name`, `id`, `placeholder`, `ariaLabel`, `total` (was just `name|id`).
- **`get_table_data` fix**: tables with 1 `<th>` + many `<td>`s per row (like ranked lists) were incorrectly detected as key-value format. Now correctly uses column-based format for these tables.

### Loop-113

Improvements:
- `fill_form`: when label matching fails, the error now lists available labels/placeholders on the page. Example: `"No field found for label: Nonexistent. Available: Username, Password"`.
- `find_element`: returns `placeholder` for form elements (inputs/textareas with placeholder attribute).
- `get_links`: omits null `title` field for cleaner output (only included when non-empty, like `target` and `ariaLabel`).

### Loop-112

Improvements:
- **aria-label support**: `find_element`, `click_element`, `click_text`, `hover_element`, `get_links` now include `ariaLabel` in results when present. Icon buttons and links with no visible text (like GitHub's logo link) are now identifiable.
- `click_text`: now matches elements by `aria-label` in addition to `textContent`. Example: `click_text("Homepage")` finds GitHub's logo link that has empty text but `aria-label="Homepage"`.
- `find_element`: description updated to mention form attributes and aria-label.
- `fill_form`: description updated to mention `<select multiple>` comma-separated values.

### Loop-111

Improvements:
- `fill_form`: supports `<select multiple>` with comma-separated values. Example: `value:"Red, Blue, Purple"` selects all three options. Deselects all first, then selects each match. Single-select behavior unchanged.
- `get_links`: now includes `target` attribute for links (e.g. `target:"_blank"`), consistent with find_element/click_element.

### Loop-110

Improvements:
- `find_element`: now returns form-relevant attributes for input/textarea/select elements — `type`, `name`, `checked` (for checkboxes/radios), and `value` (current text/select value). Works in both single and `all:true` modes. Makes form inspection practical without separate `get_element_attr` calls.
- `click_element`, `click_text`, `hover_element`, `find_element`: now report `target` attribute for links (e.g. `target:"_blank"`). Alerts users that clicking will open a new tab rather than navigate the current page — prevents confusion when `waitUntil` doesn't work as expected on new-tab links.

### Loop-109

Improvements:
- `fill_form`: result now shows matched element for each field. Example: `Filled 2 field(s): [label: Username] → input#username, [label: Password] → input#password`. Shows tag + id or name attribute for verification.
- `wait_for_element`: returns element text content in result. Example: `Element "#finish" found after 1200ms — "Hello World!"`. Saves a follow-up `get_page_text` call.
- `get_table_data`: includes `caption` field when a `<caption>` element exists (e.g. `caption:"Rust Foundation"`).
- `click_text`: returns `matchTags` array when `matchCount > 1` — shows tag names of all matching elements for ambiguity debugging.

### Loop-108

Improvements:
- `page_snapshot`: buttons with identical text are now merged into a single entry with a `count` field. Example: `{"text":"Add to basket","count":20}` instead of 10 identical entries. Dedup is global across all page buttons, with content-area buttons sorted first.
- `fill_form`: `submit:true` now calls `form.requestSubmit()` in addition to dispatching KeyboardEvent(Enter). Previously only JS key events were dispatched (works for React/Vue), now also triggers native HTML form submission.

### Loop-107

Improvements:
- `fill_form`: select option matching now tries case-insensitive + trimmed match as fallback when exact match fails. `"option 1"` matches `"Option 1"`, `"united states"` matches `"United States"`.
- `page_snapshot`: `formLabels` now show current field values — text: `(text: Alice)`, checkbox: `(checkbox: checked)`, select: `(select: US|UK = US)`.
- `get_form_fields` / `page_snapshot`: wrapping `<label>` text extraction now uses text nodes only (no child element text like select options). `"Country:"` instead of `"Country: Choose...United StatesUnited Kingdom"`.

### Loop-106

Bug fixes:
- `get_page_text` / `page_snapshot`: Safari's `innerText` includes `<script>` content despite `display:none` (browser-specific bug). Fixed by temporarily stripping script/style/noscript elements before extracting text. Verified on MDN where inline JS was leaking into text output.

Improvements:
- `page_snapshot`: `textPreview` now looks for the first `<p>` element with 80+ characters, falling back to container `innerText` when no substantial paragraphs exist. On Wikipedia: shows article text instead of "Toggle the table of contents...". On GitHub: shows README content instead of repo metadata.

### Loop-105

Improvements:
- `page_snapshot`: buttons now prioritize `<main>`, `[role='main']`, or `<article>` content area. Remaining slots filled from full page (deduped). On GitHub: shows "Go to file, Code, Outline" instead of "Toggle navigation, Platform, Solutions".

### Loop-104

Improvements:
- `get_form_fields`: now excludes buttons (submit, button, reset, image types) — only returns actual input fields. DuckDuckGo: 37 → 3 fields. Buttons are already available via `page_snapshot.buttons`.
- `page_snapshot`: `formFields` count and `formLabels` list also exclude buttons, consistent with `get_form_fields`.

### Loop-103

Bug fixes:
- `fill_form`: now dispatches `InputEvent` (with `inputType:'insertText'` and `data`) instead of plain `Event('input')` for text fields, plus calls `el.focus()` before setting values. Fixes DuckDuckGo and other modern framework inputs that ignored the old `Event('input')`. Backward compatible — React TodoMVC still works.

Improvements:
- `hover_element`: result now includes `tag` name and `href` (for links) — consistent with `click_element` and `click_text`.

### Loop-102

Bug fixes:
- `fill_form`: label matching now deprioritizes radio/checkbox elements when value doesn't fit (not "true"/"false", not matching `el.value`). Saves as fallback and continues searching for text inputs via placeholder/name/id. Fixes: `fill_form(label:"Search", value:"query")` on DuckDuckGo matched a radio button label "Search" instead of the text input with placeholder "Search privately".
- `fill_form`: auto-detect mode now throws error when radio/checkbox found but value doesn't match expected patterns, instead of silently setting `checked=false`.

Improvements:
- `click_text`: result now includes `href` for `<a>` elements — consistent with `click_element`. Both jsClick and native click paths.

### Loop-101

New features:
- `safari_js`: `timeout` param (default 15000ms) — allows extending execution time for slow API calls or heavy computations.

Bug fixes:
- `get_form_fields`: selector generation now walks up DOM ancestors to find nearest element with ID, producing specific selectors like `#form-id input` instead of ambiguous bare `input`. Verifies uniqueness on page and adds parent context when needed.
- `get_table_data`: `cleanText` now detects `<ul>`/`<ol>` with 2+ `<li>` children and joins with ", " — fixes Wikipedia infobox cells where inline-block list items produce "ConcurrentfunctionalgenericXYZ" instead of "Concurrent, functional, generic, XYZ".

Improvements:
- `page_snapshot`: `textPreview` now uses `<main>`, `<article>`, or `[role='main']` for the text sample instead of always starting from `document.body`. Shows actual article/page content on content-heavy sites instead of header/nav cruft.

### Loop-100

New features:
- `fill_form`: `submit` param — dispatches `KeyboardEvent('keydown', {key: 'Enter'})` on the last text field after filling. Works with React/Vue controlled inputs where OS-level `press_key` doesn't reach DOM-focused inputs. Use for search boxes and forms that submit on Enter.

### Loop-99

Bug fixes:
- `fill_form`: radio/checkbox value matching — `{label: "Large", value: "large"}` now works correctly. Previously, only `"true"`/`"false"` toggled checked state; now `value` matching the element's value attribute also checks it (both explicit-type and auto-detect paths).

Improvements:
- `page_snapshot`: `formLabels` cap increased from 10 to 20 — standard forms (e.g., httpbin pizza with 13 fields) no longer truncated.
- `page_snapshot`: `formLabels` for `<select>` fields now show options inline: `"Country (select: US|UK|CA)"` (up to 5 options, with total count when more).

### Loop-98

New features:
- `get_table_data`: multi-row header support with colspan/rowspan expansion — headers spanning multiple rows are merged into composite keys (e.g., "8 bit (byte) - Signed"). Returns `headerRows` count when >1. Properly separates `<thead>` from data rows.
- `fill_form`: `label` param — find fields by label text, placeholder, name, id, or aria-label (case-insensitive substring match) as an alternative to CSS selectors. Eliminates the common `get_form_fields` → `fill_form` two-step pattern.

### Loop-96–97

Improvements:
- `page_snapshot` buttons prefer `aria-label` over `value` for input elements — toggle buttons (e.g., Wikipedia `input[role=button]`) now show descriptive text instead of "on".
- All error messages now include current page URL — easier to diagnose "wrong page" issues across `find_element`, `click_element`, `wait_for_element`, `wait_for_text`, `wait_for_function`, `scroll_to_element`, `get_links`, `get_form_fields`, `get_page_text`, `get_table_data`, and `scroll_element`.
- Extracted `getCurrentPageUrl()` shared helper — replaces 6 duplicate URL-fetch blocks.
- `find_element` single mode returns `hidden:true` for zero-size elements; `click_element` warns when clicking hidden elements.
- `wait_for_text` description mentions `gone` param; `page_snapshot` description lists `tables` count.

### Loop-94–95

Improvements:
- All navigation tools (`safari_url`, `safari_navigate_back`/`forward`) report page title alongside URL.
- `page_snapshot` buttons return `{text, id?, type?, disabled?}` objects instead of plain text strings — directly actionable for `click_element`.
- `get_table_data` reports `totalRows` when `maxRows` truncates results — enables pagination detection.
- `find_element` single mode reports `total` match count when multiple elements match — helps detect ambiguous selectors.

New features:
- `click_text`: default tag list includes ARIA roles (`[role='button']`, `[role='link']`, `[role='tab']`, `[role='menuitem']`) for better SPA compatibility.
- `click_text`: reports `matchCount` in result when multiple elements match text — helps detect ambiguous queries.

### Loop-90–93

Improvements:
- `waitForPageReady` rewritten with two-phase approach: Phase 1 detects navigation start (readyState leaves 'complete'), Phase 2 waits for target state. Fixes false-positives where old page's 'complete' was returned before navigation started.
- `get_table_data` key-value detection skips title/image rows (0 `<th>` or 1 `<th>` + 0 `<td>`) — Wikipedia infobox tables now correctly detected.
- `safari_navigate_back`/`safari_navigate_forward` report destination URL after navigation.
- `page_snapshot` headings limit increased from 15 to 25 for long articles.
- `get_page_text` single-element mode preserves line breaks between block elements.
- `find_element(all:true)` text truncation increased from 50 to 80 chars.

New features:
- `click_element`/`click_text`: `navigatedTo` and `pageTitle` fields in result when `waitUntil` is used — confirms navigation landed on the right page.
- `hover_element`: `href` param — filter elements by URL pattern, consistent with `click_element`/`find_element`.
- `page_snapshot`: `selectedText` field — shows any currently selected text on the page (up to 200 chars).

### Loop-88/89

Improvements:
- Error messages from `find_element`, `click_element`, `click_text` now include the current page URL — helps diagnose when navigation didn't work as expected.
- `find_element` single mode and `findElementScreenCoords` return `tag` field (e.g., "a", "button") — consistent with `all:true` mode.
- `page_snapshot` `textPreview` preserves line breaks instead of collapsing all whitespace. Expanded from 300 to 500 chars.
- Single-element text output expanded from 50 to 100 chars to avoid truncating article titles and link text.

New features:
- `click_element`/`find_element`: `href` param — filter elements by URL pattern (substring match on href attribute). Useful for clicking links by URL rather than text: `click_element(selector: 'a', href: '/issues')`.

Bug fixes:
- `safari_url`/`safari_tabs`: `waitUntil` was checking `readyState` before navigation started (still "complete" from old page). Added 150ms initial delay to `waitForPageReady`.

### Loop-87

Bug fixes:
- `wait_for_text`: selector path was using `textContent` (includes hidden/script text) — now uses `innerText` consistently for visible-only matching in both body-level and selector-scoped modes.
- `click_text`: was picking parent `<li>` over child `<a>` when both had identical textContent — `<li>` is much wider, so clicks landed in empty space. Fixed element selection to prefer interactive elements (A, BUTTON, INPUT) and later elements in document order (children over parents) on equal text length.
- `get_table_data`: key-value tables (each row has `<th>` key + `<td>` value, like product detail pages) were incorrectly parsed using the first `<th>` as a column header. Now auto-detects this pattern and outputs `{type:"key-value", rows:[{key,value}]}`.

New features:
- `wait_for_text`: `gone` param — wait for text to *disappear* instead of appear. Useful for loading spinners, progress messages, or any text that should go away: `wait_for_text(text: 'Loading...', gone: true, timeout: 10000)`.

### Loop-86

Bug fixes:
- `wait_for_text`: was using `textContent` which includes text from `display:none` elements and `<script>` tags — switched to `innerText` for body-level search so only visible text is detected.

Improvements:
- `screenshot`: detects locked screen via ioreg and appends warning to output — prevents confusion when screenshots show the lock screen instead of the active app.
- `get_page_text`: uses `innerText` directly on live DOM instead of clone + manual script/style stripping — cleaner output, less code.
- `get_table_data`: same `innerText` simplification for cell text extraction.

### Loop-85

New features:
- `find_element`: returns `href` for anchor elements — both single and `all:true` modes. Eliminates common `safari_js` follow-up to extract URLs from links.
- `page_snapshot`: headings now include `id` field when present — enables immediate `scroll_to_element(selector: '#Features')` from snapshot data.
- `get_form_fields`: includes `label` text for each field — detects associated `<label>` elements via `for=` attribute or closest parent label.
- `find_element(all:true)`: includes `tag` name per element (e.g., `a`, `button`, `div`).
- `safari_url`: reports final URL after redirects when using `waitUntil` (checks `window.location.href` after page loads).
- `click_element`: includes `href` in response when clicking anchor elements (both jsClick and native paths).

Bug fixes:
- `page_snapshot`: h1 now prefers first visible heading (uses offsetParent check). Previously returned hidden search/modal h1 on pages like GitHub.

### Loop-84

New features:
- `click_element`, `click_text`: `waitUntil` param — wait for page load after clicking links that navigate. `click_element(selector: 'a.next', waitUntil: 'load')` is more reliable than guessing a fixed `wait` ms. Uses shared `waitForPageReady` helper.

Refactoring:
- Extracted `buildFindElJS()` shared helper — generates JS to find elements by selector + optional text filter. Replaces 7 inline duplications across tools (stmt + expr forms).
- Extracted `buildElementCheckJS()` shared helper — generates visibility-aware element check JS. Deduplicates `click_element` (timeout) and `wait_for_element` (visible) polling code.

### Loop-83

New features:
- `safari_tabs`: `waitUntil`/`wait`/`screenshot` params — for `new` and `select` actions. `safari_tabs(action: "new", url: "...", waitUntil: "load")` opens tab and waits for page load. Consistent with `safari_url`.
- `scroll_to_element`: `text` filter — `scroll_to_element(selector: 'h2', text: 'Features')` scrolls to specific heading by text content. Returns matched text in output.
- `screenshot_element`, `is_element_visible`, `focus_element`, `wait_for_element`: all gain `text` filter param — consistent with `click_element`/`find_element`/`hover_element`.

Bug fixes:
- `click_element`/`hover_element`: `findElJS` with text filter was a statement (`var _tf=...;Array.from(...)`) not an expression, producing `var el=var _tf=...` syntax error. Fixed by wrapping in IIFE. Affected `timeout+text` and `jsClick+text` combinations.

### Loop-82

Refactoring:
- Extracted `pollForElement()` shared helper — replaced 3 duplicated auto-wait polling blocks in `click_element`, `click_text`, `hover_element` (net -18 lines).
- `click_text`: removed unnecessary 150ms sleep before native click (consistent with `click_element` which doesn't need it).

### Loop-76 through Loop-80

New features:
- `safari_url`: `waitUntil` param — `'load'` (readyState=complete) or `'domcontentloaded'` (DOM ready). Polls every 200ms with 15s max. Reports timing: `"Navigated to: url (load in 1234ms)"`. Much more reliable than guessing a fixed `wait` time.
- `safari_reload`, `safari_navigate_back`, `safari_navigate_forward`: all gain `waitUntil` param — consistent API across all 4 navigation tools.
- `fill_form`: auto-detects field type from DOM when `type` param omitted — `<select>`, `<input type="checkbox/radio">`, and text input/textarea handled automatically.

Improvements:
- `page_snapshot`: now includes `tables` count in output.
- Extracted `waitForPageReady()` shared helper — removed ~35 lines of duplicated readyState polling code.

Documentation:
- Safari-automation skill: added `click_text` tool section with examples for jsClick, doubleClick, modifiers, timeout.
- MEMORY.md: condensed 6 loop-specific sections into Architecture/Gotchas (189→160 lines).

### Loop-73 through Loop-75

New features:
- `click_text`: `doubleClick` param — perform double-click by visible text. Native path uses cliclick `dc:` command; jsClick path dispatches `dblclick` MouseEvent.
- `get_links`: `text` param — filter links by text content (case-insensitive substring match).

Bug fixes:
- `click_element`: jsClick path now dispatches `dblclick` MouseEvent when `doubleClick: true` (was: always dispatched `click` even with doubleClick).
- `get_table_data`: cells with inline `<style>` tags (common in Wikipedia infoboxes) no longer include CSS text in output. Uses `cleanText()` that clones + strips script/style/noscript before extracting text.

### Loop-68 through Loop-72

Performance:
- `findElementScreenCoords`: consolidated `scrollIntoView` + `getBoundingClientRect` into single JS call (was: separate scroll + 150ms pause). Saves ~450ms per operation across `click_element`, `hover_element`, `screenshot_element`, and `drag_element`.

New features:
- `click_text`: `modifiers` param — hold Alt/Control/Meta/Shift during native clicks (e.g., Cmd+click to open in new tab). Matches `click_element` API.
- `safari_tabs`: `select` action now accepts `url` param — select a tab by URL substring match instead of index. Useful for multi-tab workflows.

Improvements:
- `jsClick` (click_element + click_text): replaced `el.click()` with `dispatchEvent(new MouseEvent('click', {bubbles:true, cancelable:true, view:window}))` — better SPA framework compatibility (GitHub Turbo, React Router).
- `jsClick` modifiers: when using `jsClick` + `modifiers` together, modifier keys are passed as MouseEvent properties (ctrlKey, metaKey, shiftKey, altKey).
- `screenshot_element`: `wait` param — milliseconds to wait before capturing (useful for animations).

### Loop-61 through Loop-67

New features:
- `get_page_text`: `all` param — when true with selector, returns text from ALL matching elements as JSON array `{count, total, texts}`
- `click_element`: `text` param — filter elements by text content substring. Example: `click_element(selector: 'a', text: 'Issues')`
- `hover_element`: `text` param — filter elements by text content (consistent with click_element/find_element)
- `get_element_attr`: `all` param — return attribute/property from ALL matching elements as JSON array `{count, total, values}`

Improvements:
- `fill_form`: `wait` param for consistency with other action tools
- `page_snapshot`: `screenshot` param — reduces common 2-call pattern to one call
- `scroll_to_element`: explicit `wait` param — overrides default smooth scroll delay
- `findElementScreenCoords()` helper: now accepts optional `textFilter` param (shared by click_element, hover_element)

### Loop-55 through Loop-60

New features:
- `click_element`: `visible` param — when used with `timeout`, also waits for element to be visible (display/visibility/opacity/offsetParent checks). Handles show/hide patterns.
- `find_element`: `text` param — filter elements by text content (substring match). Useful for disambiguating multiple `<a>` links: `find_element(selector: 'a', text: 'Issues')`.
- `hover_element`: `timeout` param — auto-waits for element to appear before hovering (consistent with click_element/click_text).

Improvements:
- `get_links`: now includes `total` field when results are capped by `maxResults` — shows how many links existed before truncation

Bug fixes:
- `findElementScreenCoords` + `click_text`: inline elements (like `<a>` inside `<h3>`) wrapping to multiple lines had center point landing in gap between text lines — `elementFromPoint` returned parent instead of target. Now uses hit-testing with fallback to top-left quadrant of bounding rect.
- `jsClick` (click_element + click_text): synchronous `el.click()` + `return` in IIFE could block the click's default navigation action. Now defers click via `setTimeout(fn, 0)` so `do JavaScript` completes before navigation triggers.

### Loop-51 through Loop-54

New features:
- `click_element`: `timeout` param — auto-waits for element to appear before clicking (Playwright-style). Eliminates the common `wait_for_element` + `click_element` two-step pattern.
- `click_text`: `timeout` param — auto-waits for visible element with matching text to appear. Consistent with `click_element`'s timeout.

Improvements:
- `page_snapshot`: now includes `buttons` field listing up to 10 visible buttons/submit inputs with text — shows available page actions at a glance

Bug fixes:
- `safari_navigate_forward` and `safari_reload`: now detect "Safari not running" errors consistently (was: raw AppleScript error passthrough)

### Loop-48 through Loop-50

New features:
- `wait_for_element`: `visible` param — waits not just for DOM existence but for the element to be actually visible (display, visibility, opacity, offsetParent checks)

Improvements:
- `find_element(all: true)`: now capped at 50 results with `total` field — prevents huge responses on link-heavy pages

Bug fixes:
- `click_element` + `click_text`: whitespace regex in template literals was double-escaped (`\\\\s+` → `/\\s+/g`), matching literal backslash+s instead of whitespace. Fixed to correctly match whitespace characters for text normalization.

### Loop-42 through Loop-46

Performance:
- Eliminated AppleScript `bounds of window 1` call from all coordinate tools (`findElementScreenCoords`, `find_element`, `click_text`) — uses JS-only `screenX/Y + outerWidth/Height - innerWidth/Height` (~300ms saved per coordinate operation)
- Removed now-unused `getSafariWindowBounds()` helper (net -22 lines)

New features:
- `click_element`: `jsClick` param — uses DOM `.click()` instead of native mouse click. Required for SPAs (GitHub Turbo, React Router) where native clicks don't trigger JS navigation handlers
- `click_text`: `jsClick` param — same DOM `.click()` support for text-based clicking
- `page_snapshot`: heading outline (h1-h3, up to 15 headings) for structural page overview
- `get_form_fields`: `required` and `disabled` attributes in output
- `get_page_info`: simplified to JS-first approach (AppleScript only as fallback)

### Loop-39 through Loop-41

Improvements:
- `click_text`: expanded default tag list — now matches `<p>`, `<h5>`, `<h6>`, `<summary>`, `<dt>`, `<dd>`, `<figcaption>`, `<option>`, `<nav>`
- `window.ts`: escape app names in AppleScript strings (prevents injection from special characters)
- Code: extracted `getSafariWindowBounds()` shared helper (DRY, removes ~30 lines of duplicated bounds-fetching)
- Docs: all 52 tools now documented in README with examples

### Loop-35 through Loop-38

New tools:
- `get_table_data` — extract HTML tables as JSON rows keyed by header text

Improvements:
- `safari_js`: `iframe` param — execute JS inside same-origin iframes via contentWindow
- `get_form_fields`: fallback selector uses `nth-of-type()` with parent id prefix (was: bare tag name)
- `drag_element`: dispatches HTML5 DragEvent API events (native mouse drag can't trigger web DnD)

Bug fixes:
- `fill_form`: text and checkbox/radio fields now error on missing elements (was: silent skip)
- `get_links`: selector scope now uses querySelectorAll — returns links from ALL matching containers

### Loop-31 through Loop-34

New tools:
- `scroll_element` — scroll overflow div containers by CSS selector
- `drag_element` — drag-and-drop between CSS selector elements
- `scroll_to_element` — scrollIntoView with block alignment
- `get_links` — extract all page links with text+URL, filterable
- `focus_element` — focus a DOM element without clicking
- `is_element_visible` — check element exists + visible + in viewport
- `safari_navigate_forward` — go forward in Safari history
- `get_form_fields` — discover form fields with reliable CSS selectors
- `get_page_info` — title+URL+readyState in one call
- `page_snapshot` — comprehensive page overview (URL, title, h1, scroll, viewport, links, forms)
- `get_table_data` — extract HTML tables as JSON rows keyed by header text

Improvements:
- `safari_js`: auto-serializes objects/arrays as JSON (no more [object Object]); smart return detection
- `type_text`: `clear` param (Cmd+A before typing)
- `fill_form`: select throws on no-match instead of silent no-op
- `page_snapshot`: includes scroll position, viewport dimensions, page height
- `get_form_fields`: includes reliable CSS selector per field
- `runSafariJS()` shared helper: DRY refactor of 20+ escape+execute patterns

Bug fixes:
- `is_element_visible`: `inViewport` now checks partial visibility (was: entire element must fit)
- `is_element_visible`: `position:fixed/sticky` elements correctly detected as visible
- `click_text`: `position:fixed/sticky` elements no longer filtered as invisible
- Template literal regex: `\s` in JS template strings was matching letter 's' not whitespace ("Issues"→"I ue")
- `safari_js`: `hasReturn` brace-depth tracking — arrow fn `return` no longer triggers IIFE wrapping

### Loop-23 through Loop-30

New tools:
- `run_shell` — direct shell command execution (replaces Terminal+clipboard workflow)
- `safari_reload` — reload current Safari page
- `screenshot_element` — cropped screenshot of a DOM element by CSS selector
- `click_text` — click elements by visible text content (no CSS selector needed)
- `hover_element` — hover over CSS selector element (triggers :hover, dropdowns)
- `wait_for_text` — poll page body until text appears (AJAX content, form results)
- `wait_for_url` — poll until URL contains a pattern (after navigation/redirect)
- `wait_for_function` — poll until custom JS expression is truthy (most flexible wait)

Improvements:
- `safari_url`: auto-opens Safari when not running (no more "use open_app first" error)
- `click_element`: scrolls element into view before clicking (fixes off-screen elements); `doubleClick` and `modifiers` params added
- `screenshot_element`: scrolls element into view before capturing
- `scroll_page`: `absolute` param for `window.scrollTo()` (e.g. scroll to top)
- `type_text`: `slowly` param (char-by-char, triggers autocomplete); `submit` param (press Enter after)
- `fill_form`: textarea support (`HTMLTextAreaElement.prototype`); JSON.stringify for safe value escaping; try/catch wrapper surfaces JS errors
- `find_element`: `all: true` returns all matching elements

Bug fixes:
- `scroll`: CGScrollEventUnit fixed (was pixels, now lines)
- `type_text`: emoji/Unicode now uses clipboard paste
- `safari_js`: auto-wraps top-level `return` in IIFE; runtime exceptions surfaced as errors
- `fill_form`: systematic JSON.stringify escaping (backslash-ending values no longer break)
- `screenshot`: wakes display before capturing (was black when display sleeping)
- `click_text`: picks shortest-text match to avoid parent container matches

### Loop-5 through Loop-22

Tools added:
- `scroll_page` — focus-free web scrolling via window.scrollBy()
- `find_element` — CSS selector → screen coordinates (viewport formula)
- `resize_window` — move/resize app windows
- `safari_navigate_back` — history.back()
- `safari_tabs` — tab management (list/new/close/select)
- `click_element` — CSS selector → click in one step
- `wait_for_element` — poll DOM until selector appears
- `get_page_text` — clean text extraction from page/element
- `fill_form` — multi-field form filling with framework event support
- `get_element_attr` — read element properties/attributes
