# MacWright Self-Improvement Loop

## Objective
Use MacWright MCP tools directly to verify every tool works, build real workflows, then improve the source based on what you discover. Commit improvements. Quality ratchet: once a tool is verified working, it stays working.

## Current Iteration: 1088
## Phase: Resilience + Polish (Phase 4-5) - active

## Verified Tools (Phase A - complete)
All 22 tools verified working:
screenshot, get_screen_size, get_frontmost_app, list_windows, click, move_mouse, get_mouse_position, type_text, press_key, set_clipboard, get_clipboard, open_app, focus_window, scroll, run_applescript, safari_url, safari_js, send_notification, drag, double_click, right_click, wait

## Improvement History

<details>
<summary>Iterations 1-279 (collapsed — 279 iterations of tool verification, bug fixes, new tools, and refactoring)</summary>

| Iter | Summary |
|------|---------|
| 1 | Baseline scaffolding — all 18 tools registered |
| 2 | wait+screenshot chaining on action tools; created shared capture.ts |
| 3 | safari_url/safari_js wait+screenshot chaining verified |
| 4 | Better error messages for Safari not running + Apple Events permission |
| 5 | scroll unit BUG FIX (pixel→line); type_text Unicode via clipboard; NEW: scroll_page |
| 9 | NEW: resize_window, find_element; clipboard Unicode round-trip verified |
| 10 | NEW: safari_tabs; safari_js auto-IIFE for top-level return; AppleScript `result` var bug |
| 11 | double_click word selection + drag text selection verified in TextEdit |
| 12 | press_key shift modifier + type_text uppercase verified |
| 13 | Arrow key cursor nav + history recall in Terminal verified |
| 14 | Finder click→Cmd+I→selection workflow verified |
| 15-16 | Horizontal scroll_page; scroll(coords inside div) scrolls containers |
| 17 | Drag file in Finder (Desktop→Documents sidebar) |
| 18 | NEW: click_element, wait_for_element; extracted findElementScreenCoords helper |
| 19 | NEW: get_page_text |
| 20 | NEW: safari_navigate_back |
| 21 | NEW: fill_form with native setter + event dispatch |
| 22 | E2E DuckDuckGo search pipeline; created MEMORY.md |
| 23 | NEW: get_element_attr |
| 24 | NEW: screenshot_element |
| 26 | NEW: run_shell, safari_reload; AppleScript integer&"," list bug; caffeinate for sleeping display |
| 27 | run_shell stdin spawn fix; safari_url auto-launch; type_text `slowly`; click_element doubleClick+modifiers; scroll_page `absolute`; find_element(all:true) |
| 28-29 | fill_form escaping JSON.stringify migration; type_text `submit`; NEW: click_text |
| 30 | NEW: wait_for_url, wait_for_function, get_page_info, get_form_fields |
| 31 | safari_js hasReturn brace-depth fix; auto-serialize objects; NEW: scroll_to_element, get_links |
| 32-33 | type_text `clear`; wait_for_text `selector`; NEW: scroll_element, drag_element |
| 34 | Template literal `\s` bug fix (4 places); page_snapshot scroll/viewport info; runSafariJS helper |
| 35-36 | drag_element DragEvent API; safari_js `iframe` param; fill_form error on missing elements |
| 37-38 | NEW: get_table_data; get_links querySelectorAll scope fix |
| 39-40 | Security: escape app names; extracted getSafariWindowBounds; click_text expanded default tags |
| 41-42 | PERF: JS-only viewport calc (-300ms/op); removed getSafariWindowBounds |
| 43 | jsClick param (DOM dispatchEvent) for SPA navigation; GitHub Turbo insight |
| 44-45 | page_snapshot heading outline; Safari sheet detection; get_form_fields required/disabled |
| 46-48 | Whitespace regex audit (3 instances fixed); wait_for_element `visible` |
| 49-50 | find_element 50-result cap; click_element `timeout` auto-wait |
| 51-52 | page_snapshot `buttons` field; click_text `timeout` |
| 53-54 | click_element/click_text `visible` param for timeout |
| 55-57 | find_element `text` param; hover_element `timeout`; get_links `total` |
| 58-60 | Multi-line inline element hit-test fix (elementFromPoint); jsClick setTimeout(fn,0) |
| 61-63 | fill_form `wait`; page_snapshot `screenshot`; get_page_text `all` param |
| 64-66 | click_element/hover_element `text` param; scroll_to_element `wait` |
| 67-68 | get_element_attr `all` param; screenshot_element `wait` |
| 69-70 | PERF: scrollIntoView consolidated into findElementScreenCoords (-450ms/op) |
| 71-72 | jsClick→dispatchEvent(MouseEvent); safari_tabs `url` select; click_text `modifiers` |
| 73-75 | get_links `text`; get_table_data style tag stripping; click_text `doubleClick` |
| 76-78 | safari_url/reload `waitUntil`; MEMORY.md condensed |
| 79-80 | fill_form auto-detect field type; waitForPageReady shared helper; navigate_back/forward `waitUntil` |
| 81-82 | REFACTOR: pollForElement, buildMouseEventModStr, buildCliclickArgs, isSafariNotRunning helpers |
| 83-84 | text filter on 6 tools; REFACTOR: buildFindElJS, buildElementCheckJS; click_element/text `waitUntil` |
| 85 | page_snapshot heading IDs; find_element `href`+`tag`; safari_url final URL; fill_form label per field |
| 86-87 | textContent→innerText migration (visible text only); screenshot locked screen detection; wait_for_text `gone`; click_text tiebreaker (children win ties, interactive preferred) |
| 88-89 | waitForPageReady 150ms delay; error messages include page URL; `href` filter on click/find/hover |
| 90 | waitForPageReady two-phase approach; get_table_data key-value detection improvements |
| 91-93 | navigatedTo URL in click results; page_snapshot selectedText; get_page_text line break preservation; click_text ARIA role support |
| 94-96 | get_table_data totalRows; page_snapshot button objects; find_element `total`; hidden element detection |
| 97-98 | page_snapshot aria-label buttons; getCurrentPageUrl helper; get_table_data multi-row headers; fill_form `label` param |
| 99-100 | fill_form radio value match; formLabels select options; fill_form `submit` KeyboardEvent; isScreenLocked helper; locked screen detection in click tools |
| 101-103 | safari_js `timeout`; get_table_data li join; page_snapshot textPreview main/article; fill_form select error lists options; fill_form InputEvent with inputType+data; fill_form submit full keyboard sequence |
| 104-106 | get_form_fields/page_snapshot exclude buttons; page_snapshot buttons prefer main content; Safari innerText script leak fix; page_snapshot paragraph textPreview; formLabels show values |
| 107-109 | fill_form case-insensitive select; page_snapshot button dedup; fill_form requestSubmit; click_text matchTags; fill_form result shows matched DOM; wait_for_element returns text; get_table_data caption |
| 110-112 | find_element form attributes; target="_blank" detection; fill_form multi-select; click_text aria-label matching; ariaLabel on all element tools |
| 113-115 | fill_form label error lists available labels; find_element placeholder; total match count on all tools; get_table_data key-value column limit |
| 116-118 | wait_for_element `gone`; click_element `index`; find/hover/screenshot `index` |
| 119-121 | jsClick returns tag; screenshot_element hidden check; page_snapshot article-over-main |
| 122-124 | focus/scroll_to_element `index`; get_links ariaLabel; drag_element DnD-first fix; get_element_attr text+index; is_element_visible `index` |
| 125-127 | page_snapshot dialog detection; click_element/text timeout diagnostics |
| 128-129 | page_snapshot details detection; fill_form `waitUntil`; scroll_to_element header compensation; find_element `id` |
| 130-132 | get_page_text `section:true`; page_snapshot focusedElement; textPreviewLength param |
| 133-137 | exec timedOut flag; safari_js multi-statement code splitting; comment-skipping in hasTopLevelReturn/findLastTopLevelSemi |
| 138-140 | get_table_data maxColumns; page_snapshot ARIA alerts; get_form_fields/find_element omit null fields |
| 141-144 | get_page_text text filter all modes; page_snapshot nav links; safari_js SyntaxError fix; findElementScreenCoords matchSamples; fill_form shows values; get_links dedup by href; error diagnostics show available elements |
| 145-148 | wait_for_url `gone`; same-origin URL shortening; wait_for_element single JS call; findElementScreenCoords pre-compute in JS; getPageNav helper; page_snapshot word-boundary truncation |
| 149-151 | click_text matchCount excludes ancestors; scroll_to_element output cleanup; fill_form _fsel/_ftxt helpers |
| 152-155 | page_snapshot formFields visibility filter; scanTopLevel shared scanner; find_element _ep helper; dead code cleanup |
| 156-158 | drag_element auto-detects draggable; _vis shared visibility helper; buildErrDiagJS helper; matchSamples→matches rename |
| 159-162 | wait_for_element/function/text timeout diagnostics; scroll_element error shows containers; safari_js empty string; focus_element/scroll_to_element/page_snapshot isError fixes; safari_reload/tabs report title |
| 163-165 | drag_element hidden warning; fill_form verified values; wait_for timeout PERF single JS call; wait_for_element gone diagnostics |
| 166-168 | Description fixes (jsClick=MouseEvent, click_text=most specific); wait_for_url reports title; element id in results; is_element_visible reason |
| 169-171 | fill_form `timeout`; find_element `maxResults`; safari_tabs close reports; page_snapshot scroll.position |
| 172-174 | safari_url no-args returns title; click_text matchCount→total/matches; waitUntil always reports nav; page_snapshot submit buttons; get_page_info h1+scroll+links |
| 175-179 | click_text `selector`; run_applescript trims newlines; press_key `count`; list_windows JXA rewrite; get_frontmost_app JXA; getPageNav returns h1; screenshot shows dimensions |
| 181-183 | isScreenLocked shared util; pbcopyText shared util; execCommand input option removed; safari_js timing; textContent→innerText for display text |
| 184-186 | fill_form submit setTimeout; innerText migration complete; click_text `index`; find_element `timeout`; wait_for_text `regex` |
| 187-189 | get_element_attr `style.` prefix; screenshot on error paths; contextual text matching for empty-text elements |
| 190-192 | buildTextMatchJS helper; find_element title attribute; innerText for text matching; screenshot-on-error for focus/drag; click_text hidden detection + pageH1; hover_element `visible`; runTimeoutDiag helper; page_snapshot #content fallback |
| 193-195 | focus/scroll_to `timeout`; get_table_data `index`; wait_for_url `regex`; page_snapshot table descriptions; find_element timeout diagnostics; jsClick hidden detection |
| 196-199 | screenshot_element `timeout`; scroll_to_element viewport info; findElementScreenCoords `obscuredBy`; click_text `obscuredBy` |
| 200-203 | get_table_data `offset`; navigate_back/forward h1; safari_tabs close last tab; drag_element obscuredBy |
| 204-207 | find_element `offset`; get_links `offset`; get_form_fields adjacent text labels; fill_form adjacent text labels |
| 208-212 | runSafariJS auto-detects not-running; safari_url h1; wait_for_element `href`; wait_for_text timeout text preview; href filter on focus/scroll_to/is_visible/screenshot_element |
| 213-216 | waitForPageReady cross-origin race fix (URL change detection); click/fill previousUrl for waitUntil; navigate_back/forward previousUrl |
| 217-220 | page_snapshot checkbox-outside-form filter; diagnostics href attributes; drag_element DataTransfer fix; fill_form disabled warning; get_page_info scroll position + text preview |
| 221-225 | scroll_page `pages`; scroll_page visible text preview; scroll_to_element visible text; safari_url context menu retry; press_key count batch; type_text slowly non-ASCII warning; get_page_text `viewport:true`; wait_for_element visible timeout diagnostics |
| 226-228 | buildVisibleTextJS helper; safari_js async/await support; safari_js iframe+async disabled; async timeout headroom; get_page_text `timeout` |
| 229-233 | wait_for_element `minCount`; scroll_page page N/M + nextHeading; page_snapshot heading ID inheritance; waitForPageReady timeout diagnostics; page_snapshot modal CSS class detection; page_snapshot image alt+dimensions; page_snapshot heading/button truncation totals; get_element_attr `dataset.*`; page_snapshot _vis rejects visibility:hidden/opacity:0; get_form_fields visibility filter; get_table_data valueHeaders; find_element/findElementScreenCoords JS error surfacing; find_element(all:true) bounds |
| 234-237 | fill_form requestSubmit direct call (not setTimeout); get_table_data cleanHeader strips sup; safari_tabs tab-char separator; findElementScreenCoords image alt text; get_page_text section nested `<section>` support; get_page_info script stripping; section extraction generic heading wrappers; get_page_text(all:true) preserves newlines; currentHeading in scroll tools |
| 238-241 | currentHeading tracks section above viewport; click_text removes option/nav defaults; _ep includes ARIA role; scroll_page page N/M progress; nextHeading field; page_snapshot heading ID from parent; waitForPageReady timeout diagnostics; page_snapshot CSS modal detection; heading ID `:scope>h1-h6`; page_snapshot images (alt+src+broken); heading/button total truncation indicators; get_element_attr dataset.* |
| 242-245 | page_snapshot _vis rejects visibility:hidden/opacity:0; get_form_fields visibility filter; get_table_data key-value valueHeaders; find_element CSS selector error surfacing; page_snapshot images no-alt fallback; page_snapshot table key-value type indicator; formLabels 60-char + dedup; role attribute in click/hover results; page_snapshot scroll.page; alerts exclude aria-live="off"; get_page_info page N/M; page_snapshot iframe details |
| 246 | page_snapshot nav header-first; NEW: screen_parse (OmniParser V2); screen_parse logical coords; screen_parse filter/text/screenshot/app params; screenshot `app` param |
| 247-249 | Heading ID from anchor elements; get_form_fields multi-select; findElementScreenCoords [img: alt]; page_snapshot table row count excludes thead; safari_tabs select matches title; get_element_attr `href` filter |
| 250-254 | wait_for_text/url invalid regex error; scroll_page duplicate parse fix; buildClickResultObj+applyNavInfo helpers; get_page_text viewport skips fixed elements; page_snapshot _vis filters screen-reader-only |
| 255-260 | _vis uses offsetWidth/Height; click_text comprehensive visibility; wait_for_element minCount+visible; opacity string comparison standardized; get_element_attr error diagnostics; CSS selector try/catch on all 11 remaining tool IIFEs |
| 261 | screen_parse caption+nearbyText; screen_parse `app` param; screenshot `app` activation+delay; getAppWindowBounds shared helper |
| 262-263 | type_text newline handling (key code 36); cliclick newline splits; JSON.stringify AppleScript escaping; NEW: read_ui (AX API with coords); AX perf: AppleScript entire contents faster than JXA |
| 264 | Section extraction style tag leak fix; fill_form radio group value search |
| 265-266 | NEW: click_menu_item; read_ui screen coordinates; click_menu_item shortcuts+diagnostics; NEW: ax_click, ax_action; AX ignoring case optimization |
| 267 | type_text `verify` param; read_ui AXImage support; Finder rename gotcha (Return=rename, Cmd+O=open) |
| 268-269 | read_ui `window` param; read_ui sheet detection; NEW: dismiss_sheet |
| 270-271 | System Settings SwiftUI toggle AX gap confirmed; read_ui AXMenuButton + maxResults |
| 272-273 | list_windows windowCount+otherWindows; screenshot coord formula in output; ax_click/ax_action `timeout` |
| 274-275 | NEW: open_spotlight; NEW: wait_for_ui |
| 276-277 | get_screen_size multi-display+visibleArea; mouse tools bounds warnings |
| 278-279 | E2E: Spotlight→Notes→New Note→Type→Verify; MEMORY.md reorganized to 110 lines |

</details>

### Iterations 280+

| Iteration | Area | Change | Result |
|-----------|------|--------|--------|
| 280 | skills | **NEW SKILL**: native-mac-automation.md — decision tree (which tool when), common patterns, complete workflow examples. Persists across sessions | Phase 5 polish |
| 281 | mouse.ts | **NEW TOOL**: hover_and_wait — move mouse, wait for tooltip, screenshot. Tested: Finder "Share the selected items" tooltip captured | Phase 2 complete |
| 282 | workflow | **E2E TEST**: Web form via ONLY screenshot+click+type on httpbin.org — filled name/phone/email, selected radio, checked boxes, typed textarea, submitted. All values correct in response JSON | Phase 3 complete |
| 283 | window.ts | **FEAT**: read_ui `group` param for scoped AX queries — 'toolbar', 'sidebar', 'content', or direct AX role. Also `group:'list'` to discover available groups. Finder toolbar: 79->14 elements | Phase 5 optimization |
| 284 | window.ts | **REFACTOR**: extracted shared AX helpers — `axRoleMap`, `buildAXProcessLine`, `axTextExtractAS`, `buildAXRoleFilter`, `buildAXFindScript`, `axRetryLoop`. Deduplicates ax_click/ax_action (net -99 lines). AXButton/AXMenuButton description fallback | Phase 5 |
| 285 | window.ts | **IMPROVE**: AXCheckBox/AXRadioButton description fallback — shared `axTextExtractAS` and read_ui check description when title empty. All Finder toolbar buttons verified findable | Phase 5 |
| 286 | window.ts | **IMPROVE**: ax_action match diagnostics — when index out of range, shows found matches (role: text). Eliminates silent NOTFOUND | Phase 5 |
| 287 | window.ts | **IMPROVE**: read_ui `group:'list'` shows position, size, and first sample text per group. Finder: "AXSplitGroup (Recents)" identifies content area | Phase 5 |
| 288 | window.ts | **REFACTOR**: wait_for_ui uses shared `axRoleMap` + `JSON.stringify` escaping. Net -12 lines | Phase 5 |
| 289 | window.ts | **FEAT**: ax_click and ax_action gain `group` param — scopes AX search to toolbar/sidebar/content. Consistent with read_ui | Phase 5 |
| 290 | window.ts | **REFACTOR**: extracted `resolveGroupPath()` shared helper — replaces 3 duplicate mappings. wait_for_ui also gains `group` param | Phase 5 |
| 291 | window.ts | **REFACTOR**: read_ui and dismiss_sheet use shared `buildAXProcessLine()`. open_spotlight uses `JSON.stringify` for query escaping. Net -11 lines | Phase 5 |
| 292 | window.ts | **FEAT**: read_ui reports `enabled:false` for disabled interactive controls (buttons, checkboxes, inputs, popups, sliders, radios, menus) | Phase 5 |
| 293 | window.ts | **FEAT**: ax_click/ax_action report `enabled:false` with warning when clicking disabled elements | Phase 5 |
| 294 | skills | **DOCS**: updated native-mac-automation skill with group scope examples, enabled state detection | Phase 5 |
| 295 | progress | **DOCS**: progress.md updated with iterations 288-295 summary | Phase 5 |
| 296 | window.ts | **FEAT**: read_ui detects focused element (AXFocusedUIElement) — shows {role, text?}. Verify keyboard focus before type_text | Phase 5 |
| 297 | window.ts | **FEAT**: open_app returns JSON with window title and bounds. Extracted `getWindowInfo()` shared helper | Phase 5 |
| 298 | window.ts | **FEAT**: focus_window returns window title+bounds (uses shared getWindowInfo). Net -17 lines | Phase 5 |
| 299 | window.ts | **FEAT**: open_spotlight reports frontmostApp after launching — verifies Spotlight action worked | Phase 5 |
| 300 | window.ts | **FEAT**: click_menu_item reports keyboard shortcut in result (e.g. "Cmd+S") — learn shortcuts for press_key | Phase 5 |
| 301 | window.ts | **FEAT**: resize_window verifies actual bounds after resize (uses getWindowInfo). Detects macOS-adjusted bounds | Phase 5 |
| 302 | progress | **DOCS**: final progress update for this session (iterations 288-302) | Phase 5 |
| 303 | keyboard/scroll | **FEAT**: `app` param on press_key, type_text, scroll — auto-activate target app before input | Phase 5 |
| 304 | mouse.ts | **FEAT**: `app` + `modifiers` params on click, double_click, right_click, drag, move_mouse, hover_and_wait. Shared `activateApp()`, `buildClickArgs()` helpers. Enables Cmd-click, Shift-click, Opt-drag workflows | Phase 5 |
| 305 | native-ui.ts | **FEAT**: `modifiers` param on ax_click — Cmd-click, Shift-click, etc. on AX-found elements. Consistent with mouse tools. Uses same kd:/ku: cliclick pattern | Phase 5 |
| 306 | system.ts | **FEAT**: wait_for_ui returns element coords (x,y,width,height), center, and role — eliminates follow-up read_ui call for clicking. Structured JSON output | Phase 5 |
| 307 | management.ts | **FEAT**: focus_window `title` param — case-insensitive substring match to raise specific window in multi-window apps. AXRaise + diagnostics on mismatch | Phase 5 |
| 308 | ax-helpers.ts, native-ui.ts | **FEAT**: `window` param on ax_click and ax_action — target specific windows (1-based). Consistent with read_ui(window:N). Shared buildAXFindScript updated | Phase 5 |
| 309 | native-ui.ts | **FEAT**: read_ui `screenshot` param — include screenshot alongside AX data for visual context in one call | Phase 5 |
| 310 | screenshot.ts | **FEAT**: screenshot `display` param (1=main, 2=secondary) — uses screencapture -D for easy multi-monitor capture | Phase 4/5 |
| 311 | system.ts | **FEAT**: click_menu_item list top-level menus — `list:true` with empty `menuPath:[]` discovers all menu names | Phase 5 |
| 312 | management.ts | **FEAT**: open_app `path` param — open files/folders with a specific app (`open -a App file`) | Phase 5 |
| 313 | native-ui.ts | **NEW TOOL**: get_selected_text — read selected text via AXSelectedText, falls back to Cmd+C clipboard. Reports source and length | Phase 5 |
| 314 | progress/MEMORY | **DOCS**: final progress update for iterations 305-314 session | Phase 5 |
| 315 | native-ui.ts | **FEAT**: ax_click `rightClick` param — context menu via AX element search. Uses cliclick rc: | Phase 5 |
| 316 | native-ui.ts | **FEAT**: dismiss_sheet `window` param — target specific window (1-based). Consistent with other AX tools | Phase 5 |
| 317 | system.ts | **FEAT**: wait_for_ui `window` param — poll specific window. Consistent with read_ui/ax_click | Phase 5 |
| 318 | native-ui.ts | **FEAT**: ax_click `tripleClick` param — select lines/paragraphs. Uses cliclick tc: | Phase 5 |
| 319 | screenshot.ts | **FEAT**: screen_parse `display` param — multi-monitor support with NSScreen bounds for absolute coordinate mapping | Phase 4/5 |
| 320 | mouse.ts | **NEW TOOL**: triple_click — select entire lines/paragraphs. Completes click family (click, double_click, right_click, triple_click) | Phase 5 |
| 321 | management.ts | **FEAT**: list_windows `frontmost:true` flag on active app — know which app is focused | Phase 5 |
| 322 | management.ts | **FEAT**: get_frontmost_app `screenshot` param — visual context alongside app info | Phase 5 |
| 323 | management.ts | **FEAT**: list_windows `app` filter — show ALL windows with full details for a specific app | Phase 5 |
| 324 | management.ts | **FEAT**: list_windows `screenshot` param — visual context alongside window listing | Phase 5 |
| 325 | management.ts | **FEAT**: resize_window `window` param — target specific window (1-based). Consistent with other tools | Phase 5 |
| 326 | progress/MEMORY | **DOCS**: progress update for iterations 315-326 | Phase 5 |
| 327 | native-ui.ts | **FEAT**: read_ui `timeout` retry — retries every 500ms when no elements found (app still loading) | Phase 4 |
| 328 | shell.ts | **FEAT**: run_shell `env` param — pass custom environment variables (merged with process env) | Phase 5 |
| 329 | ax-helpers.ts, native-ui.ts | **FEAT**: ax_click/ax_action `exact` match — case-insensitive exact matching instead of substring. Avoids false positives | Phase 5 |
| 330 | system.ts | **FEAT**: wait_for_ui `exact` match — case-insensitive exact matching consistent with ax_click/ax_action | Phase 5 |
| 331 | native-ui.ts | **FEAT**: read_ui `exact` text filter — filters elements by exact text match instead of substring | Phase 5 |
| 332 | mouse.ts | **FIX**: multi-display coordinate validation — coordWarning checks ALL connected displays instead of just main. Eliminates false warnings on secondary monitors | Phase 4 |
| 333 | native-ui.ts | **FEAT**: read_ui `offset` param — pagination through large element lists. Reports totalMatched when offset or truncation active | Phase 5 |
| 334 | system.ts | **FEAT**: wait_for_ui `screenshot` param — capture screenshot after element found/gone for visual verification | Phase 5 |
| 335 | native-ui.ts | **FEAT**: dismiss_sheet `timeout` retry — auto-retry detection when sheets appear after delay | Phase 4 |
| 336 | screen.ts | **FIX**: get_screen_size uses screen coords (top-left origin) — was outputting Cocoa coords. Consistent with all other tools now | Phase 4 |
| 337 | scroll.ts | **FEAT**: scroll `modifiers` param — Ctrl+scroll for zoom, Shift+scroll for horizontal, via CGEvent flags | Phase 5 |
| 338 | wait.ts | **FEAT**: wait `screenshot` param — capture screenshot after waiting to see UI state | Phase 5 |
| 339 | applescript.ts | **FEAT**: run_applescript `timeout` param — configurable timeout (default 30s) | Phase 5 |
| 340 | native-ui.ts, ax-helpers.ts, system.ts | **FEAT**: AXLink support — read_ui, ax_click, ax_action, wait_for_ui all handle links | Phase 5 |
| 341 | progress/MEMORY | **DOCS**: progress update for iterations 330-340 | Phase 5 |
| 342 | native-ui.ts, ax-helpers.ts, system.ts | **FEAT**: AXProgressIndicator support — detect loading spinners/progress bars | Phase 4 |
| 343 | native-ui.ts, ax-helpers.ts, system.ts | **FEAT**: AXDisclosureTriangle support — expand/collapse controls with state tracking | Phase 5 |
| 344 | system.ts | **FEAT**: wait_for_ui `index` param — wait for Nth matching element | Phase 5 |
| 345 | management.ts | **FEAT**: get_frontmost_app `bundleId` + `pid` — precise app identification | Phase 5 |
| 346 | management.ts | **FEAT**: list_windows `bundleId` — per-app bundle identifier | Phase 5 |
| 347 | management.ts | **NEW TOOL**: close_window — close via AXCloseButton. Supports window index | Phase 5 |
| 348 | management.ts | **NEW TOOL**: minimize_window — minimize to Dock via AXMinimizeButton | Phase 5 |
| 349 | management.ts | **NEW TOOL**: fullscreen_window — toggle fullscreen via AXFullScreenButton | Phase 5 |
| 350 | progress/MEMORY | **DOCS**: progress update for iterations 341-349. 65 total tools | Phase 5 |
| 351 | screenshot.ts | **FEAT**: screenshot `delay` param — wait before capture for animations | Phase 5 |
| 352 | screenshot.ts | **FEAT**: screenshot `window` param — capture specific window of multi-window apps | Phase 5 |
| 353 | screenshot.ts | **FEAT**: screen_parse `window` param — consistent with screenshot tool | Phase 5 |
| 354 | applescript.ts | **FEAT**: run_applescript `screenshot` param — visual verification after script | Phase 5 |
| 355 | progress | **DOCS**: progress update for iterations 350-354 | Phase 5 |
| 356 | native-ui.ts | **FEAT**: read_ui `sort` param — position-based element ordering (top-to-bottom or left-to-right) | Phase 5 |
| 357 | native-ui.ts | **FEAT**: read_ui input `placeholder` from AXPlaceholderValue — identify empty text fields | Phase 5 |
| 358 | native-ui.ts | **FEAT**: read_ui input `label` from description attribute — identify text field purpose | Phase 5 |
| 359 | shell.ts | **FEAT**: run_shell `screenshot` param — visual verification after shell commands | Phase 5 |
| 360 | mouse.ts | **FEAT**: get_mouse_position AX hit-test — reports app and element under cursor | Phase 5 |
| 361 | management.ts | **FEAT**: open_app `background` and `newInstance` params — open without focus or as new instance | Phase 5 |
| 362 | native-ui.ts | **FEAT**: read_ui slider `min`/`max` from AXMinValue/AXMaxValue — know slider range | Phase 5 |
| 363 | native-ui.ts | **FEAT**: get_selected_text `screenshot` param | Phase 5 |
| 364 | mouse.ts | **FEAT**: drag `dx`/`dy` relative offset params as alternative to absolute endX/endY | Phase 5 |
| 365 | progress/MEMORY | **DOCS**: progress update for iterations 355-364 | Phase 5 |
| 366 | keyboard.ts | **FEAT**: press_key `clipboard` param — read clipboard after keypress (e.g. Cmd+C in one call) | Phase 5 |
| 367 | ax-helpers.ts | **FEAT**: ax_click/ax_action find empty input fields by placeholder or description | Phase 5 |
| 368 | management.ts | **FEAT**: resize_window optional x/y/width/height — move or resize independently | Phase 5 |
| 369 | native-ui.ts | **FEAT**: read_ui `cx`/`cy` center coordinates — ready for click() without math | Phase 5 |
| 370 | system.ts | **FEAT**: click_menu_item `timeout` retry — handles menus not yet available | Phase 4 |
| 371 | system.ts | **FEAT**: open_spotlight `index` param — select Nth Spotlight result | Phase 5 |
| 372 | native-ui.ts | **FEAT**: ax_click `offsetX`/`offsetY` — click relative to element center | Phase 5 |
| 373 | progress | **DOCS**: progress update for iterations 365-372 | Phase 5 |
| 374 | native-ui.ts | **FEAT**: ax_click `verify` param — re-check element state after clicking (checkbox toggle verification) | Phase 4 |
| 375 | native-ui.ts | **DOCS**: updated read_ui and ax_click descriptions with new feature coverage | Phase 5 |
| 376 | keyboard.ts | **FEAT**: type_text `charDelay` param — configurable delay between characters in slowly mode | Phase 5 |
| 377 | notification.ts | **FEAT**: send_notification `subtitle` and `soundName` params for richer notifications | Phase 5 |
| 378 | management.ts | **FEAT**: get_frontmost_app `allWindows` param — full window listing in one call | Phase 5 |
| 379 | progress/MEMORY | **DOCS**: progress update for iterations 373-378 | Phase 5 |
| 380 | ax-helpers.ts, native-ui.ts | **FEAT**: ax_action returns element value after action (checked state, slider value) + `count` param for multi-step increment/decrement | Phase 5 |
| 381 | native-ui.ts | **FEAT**: read_ui popup shows available menu options via AX children | Phase 5 |
| 382 | ax-helpers.ts, native-ui.ts | **FEAT**: ax_action returns element center + bounds coordinates | Phase 5 |
| 383 | native-ui.ts | **FEAT**: read_ui marks focused element with `focused:true` on matching element (position-based) | Phase 5 |
| 384 | system.ts | **FEAT**: wait_for_ui returns element value (checked state for checkboxes, value for sliders/popups) | Phase 5 |
| 385 | keyboard.ts | **FEAT**: type_text `field` param — find and focus AX text field by label before typing (combines ax_click + type_text) | Phase 5 |
| 386 | native-ui.ts | **FEAT**: read_ui `interactiveOnly` param — filter to only actionable elements (skip text/images) | Phase 5 |
| 387 | progress/MEMORY | **DOCS**: progress update for iterations 380-386 | Phase 5 |
| 388 | clipboard.ts | **FEAT**: get_clipboard `format` param — support text and html clipboard formats | Phase 5 |
| 389 | clipboard.ts | **FEAT**: set_clipboard `html` param — set both plain text and HTML on clipboard | Phase 5 |
| 390 | management.ts | **FEAT**: open_app `waitForWindow` param — poll until window appears after launch | Phase 4 |
| 391 | management.ts | **FEAT**: close_window `title` param — close window by title substring match | Phase 5 |
| 392 | management.ts | **FEAT**: minimize_window and fullscreen_window `title` params — target by title substring | Phase 5 |
| 393 | progress/MEMORY | **DOCS**: progress update for iterations 388-392 | Phase 5 |
| 394 | native-ui.ts | **FEAT**: read_ui detects AXDialog windows (modal alerts, permission prompts) with buttons and message | Phase 4 |
| 395 | native-ui.ts | **FEAT**: dismiss_sheet also detects and dismisses AXDialog windows | Phase 4 |
| 396 | management.ts | **FEAT**: list_windows shows minimized and fullscreen state per window | Phase 5 |
| 397 | system.ts | **FEAT**: open_spotlight `waitForApp` param — poll until target app is frontmost | Phase 4 |
| 398 | system.ts | **FEAT**: click_menu_item `shortcutOnly` — read keyboard shortcut without clicking | Phase 5 |
| 399 | progress/MEMORY | **DOCS**: progress update for iterations 394-398 | Phase 5 |
| 400 | system.ts | **FEAT**: wait_for_ui `value` param — wait for element to have specific value (checkbox checked, slider position) | Phase 5 |
| 401 | screenshot.ts | **FEAT**: screenshot `cursor` param — include mouse cursor in capture (`-C` flag) | Phase 5 |
| 402 | progress/MEMORY | **DOCS**: progress update for iterations 400-402 | Phase 5 |
| 403 | native-ui.ts | **FEAT**: ax_action `scrollToVisible` action — scroll parent container to reveal off-screen elements | Phase 4 |
| 404 | native-ui.ts | **FEAT**: ax_click `scrollToVisible` param — auto-scroll to element before clicking, re-queries coords | Phase 4 |
| 405 | native-ui.ts | **FEAT**: read_ui `compact` mode — elements as short strings (type:text@x,y,w,h) for reduced output | Phase 5 |
| 406 | native-ui.ts | **FEAT**: ax_action `pick` action — select popup option by title in one call (showMenu + click item) | Phase 5 |
| 407 | screenshot.ts | **FEAT**: screenshot `quality` param — JPEG compression control (1-100) | Phase 5 |
| 408 | management.ts | **FEAT**: list_windows shows `subrole` for non-standard windows (AXDialog, AXFloatingWindow) | Phase 5 |
| 409 | management.ts | **FEAT**: minimize_window `restore` param — unminimize windows from Dock | Phase 5 |
| 410 | mouse.ts | **FEAT**: get_mouse_position `screenshot` param — visual context for cursor position | Phase 5 |
| 411 | progress/MEMORY | **DOCS**: progress update for iterations 403-411 | Phase 5 |
| 412 | management.ts | **FEAT**: open_app `args` and `url` params — pass CLI args or open URLs in specific apps | Phase 5 |
| 413 | system.ts | **FIX**: click_menu_item auto-activates app — ensures menu bar accessible before search | Phase 4 |
| 414 | management.ts | **FEAT**: open_app `url` param — open URLs in specific browsers/apps | Phase 5 |
| 415 | mouse.ts | **FEAT**: drag `steps` param — smooth multi-step drag with intermediate points | Phase 5 |
| 416 | native-ui.ts | **FEAT**: read_ui `countOnly` mode — return element counts per role type | Phase 5 |
| 417 | progress/MEMORY | **DOCS**: progress update for iterations 412-417 | Phase 5 |
| 418 | ax-helpers.ts, native-ui.ts | **FEAT**: ax_action lists available AX actions on failure — better error diagnostics | Phase 4 |
| 419 | management.ts | **FEAT**: close_window `all` param — close all windows of an app at once | Phase 5 |
| 420 | management.ts | **FEAT**: resize_window `center` param — center window on main display | Phase 5 |
| 421 | management.ts | **FEAT**: get_frontmost_app `menus` param — include top-level menu bar names | Phase 5 |
| 422 | progress/MEMORY | **DOCS**: progress update for iterations 418-422 | Phase 5 |
| 423 | native-ui.ts | **FEAT**: ax_click/ax_action include screenshot on error when screenshot param set | Phase 4 |
| 424 | mouse.ts | **FEAT**: click `hitTest` param — AX hit-test verifies what element was clicked | Phase 4 |
| 425 | management.ts | **NEW TOOL**: quit_app — gracefully quit or force-quit applications | Phase 5 |
| 426 | progress/MEMORY | **DOCS**: progress update for iterations 423-426 | Phase 5 |
| 427 | management.ts | **FEAT**: open_app returns pid and bundleId in response | Phase 5 |
| 428 | native-ui.ts | **FEAT**: read_ui `bounds` filter — spatial bounding rectangle query | Phase 5 |
| 429 | native-ui.ts | **FEAT**: read_ui `near` filter — proximity-based element search sorted by distance | Phase 5 |
| 430 | native-ui.ts | **FEAT**: ax_click `count` param — repeated clicks for stepper buttons | Phase 5 |
| 431 | system.ts | **FEAT**: wait_for_ui includes screenshot on timeout for diagnostics | Phase 4 |
| 432 | scroll.ts | **FEAT**: scroll `pages` param — full-page scrolling (1 page ≈ 20 lines) | Phase 5 |
| 433 | management.ts | **FEAT**: focus_window `bounds` param — set position/size after focusing | Phase 5 |
| 434 | screenshot.ts | **FEAT**: screenshot `grayscale` param — smaller file when color not needed | Phase 5 |
| 435 | keyboard.ts | **FEAT**: type_text `tab` param — press Tab after typing to advance fields | Phase 5 |
| 436 | progress/MEMORY | **DOCS**: progress update for iterations 427-436 | Phase 5 |
| 437 | mouse.ts | **FEAT**: move_mouse `dx`/`dy` params for relative movement | Phase 5 |
| 438 | native-ui.ts | **FEAT**: read_ui `checked` filter for checkbox/radio state | Phase 5 |
| 439 | native-ui.ts | **FEAT**: read_ui `enabled` filter for disabled controls | Phase 5 |
| 440 | management.ts | **FEAT**: list_windows reports minimized/fullscreen in summary mode | Phase 5 |
| 441 | keyboard.ts | **FEAT**: press_key `delay` param for configurable repeat interval | Phase 5 |
| 442 | clipboard.ts | **FEAT**: get_clipboard `image` format reads clipboard image as PNG | Phase 5 |
| 443 | progress/MEMORY | **DOCS**: progress update for iterations 437-443 | Phase 5 |
| 444 | mouse.ts | **NEW TOOL**: inspect_element — detailed AX info at screen coordinates (role, title, value, enabled, position, size, actions) | Phase 5 |
| 445 | scroll.ts | **FEAT**: scroll `smooth` param — breaks large scroll into 3-line increments with 30ms delays for reliable scrolling | Phase 4 |
| 446 | screenshot.ts | **FEAT**: screenshot reports scale factor for coordinate conversion in response text | Phase 5 |
| 447 | native-ui.ts | **FEAT**: read_ui `focusedOnly` param — fast path reading only AXFocusedUIElement without full traversal | Phase 5 |
| 448 | native-ui.ts | **FEAT**: ax_click `hoverOnly` param — move mouse to AX element without clicking (tooltips, hover menus) | Phase 5 |
| 449 | mouse.ts | **FEAT**: inspect_element `parent` param — walk up AX ancestor hierarchy (up to 5 levels) | Phase 5 |
| 450 | mouse.ts | **FEAT**: inspect_element `children` param — show immediate AX children (up to 20) | Phase 5 |
| 451 | mouse.ts | **FEAT**: drag `duration` param — timed smooth drags with auto-computed steps and cliclick waits | Phase 5 |
| 452 | mouse.ts | **FEAT**: inspect_element `app` param — activate target app before inspecting | Phase 5 |
| 453 | mouse.ts | **FEAT**: click `holdDuration` param — long-press via mousedown-wait-mouseup for force-click menus | Phase 5 |
| 454 | progress | **DOCS**: progress update for iterations 444-454 | Phase 5 |
| 455 | mouse.ts | **FEAT**: click `count` param — repeated clicks at same position with 100ms delay | Phase 5 |
| 456 | mouse.ts | **FEAT**: inspect_element reports AXSelectedText and AXNumberOfCharacters for text fields | Phase 5 |
| 457 | management.ts | **FEAT**: list_windows `verbose` param — full details for all windows across all apps | Phase 5 |
| 458 | mouse.ts | **FEAT**: inspect_element `allAttributes` param — dumps all AX attribute names and values | Phase 5 |
| 459 | management.ts | **FEAT**: list_windows `title` filter — search windows by title across all apps | Phase 5 |
| 460 | progress/MEMORY | **DOCS**: progress update for iterations 455-460 | Phase 5 |
| 461 | management.ts | **FEAT**: focus_window `hideOthers` param — hide all other apps for clean workspace | Phase 5 |
| 462 | management.ts | **FEAT**: focus_window `pid` param — focus by PID for multi-instance disambiguation | Phase 5 |
| 463 | keyboard.ts | **FEAT**: type_text `escape` param — press Escape before typing to dismiss autocomplete | Phase 5 |
| 464 | native-ui.ts | **FEAT**: get_selected_text `selectAll` param — Cmd+A before reading for full field content | Phase 5 |
| 465 | progress/MEMORY | **DOCS**: progress update for iterations 461-465 | Phase 5 |
| 466 | native-ui.ts | **FEAT**: ax_click `holdDuration` param — long-press via mousedown-wait-mouseup on AX elements | Phase 5 |
| 467 | progress/MEMORY | **DOCS**: progress update for iterations 466-467 | Phase 5 |
| 468 | native-ui.ts | **FEAT**: read_ui `regex` param — text filter treated as regex pattern (case-insensitive) | Phase 5 |
| 469 | system.ts | **FEAT**: wait_for_ui `texts` param — wait for any of multiple text strings | Phase 5 |
| 470 | system.ts | **FEAT**: wait_for_ui `matchedSearch` in response when using `texts` param | Phase 5 |
| 471 | system.ts | **FEAT**: wait_for_ui `pollInterval` param for configurable polling speed | Phase 5 |
| 472 | scroll.ts | **FEAT**: scroll auto-aims at window center when `app` provided without x/y | Phase 5 |
| 473 | system.ts | **FEAT**: open_spotlight `waitTimeout` param for slow-launching apps | Phase 5 |
| 474 | system.ts | **FEAT**: open_spotlight `noEnter` param to preview search results | Phase 5 |
| 475 | management.ts | **FEAT**: resize_window `half` param — snap to left/right half of screen | Phase 5 |
| 476 | progress/MEMORY | **DOCS**: progress update for iterations 468-475 | Phase 5 |
| 477 | keyboard.ts | **FEAT**: type_text `position` param — move cursor to start/end before typing | Phase 5 |
| 478 | shell.ts | **FEAT**: run_shell `background` param — start detached process, return PID | Phase 5 |
| 479 | shell.ts | **FEAT**: run_shell `maxOutput` param — configurable truncation threshold | Phase 5 |
| 480 | shell.ts | **FEAT**: run_shell `tail` param — return only last N lines of stdout | Phase 5 |
| 481 | keyboard.ts | **FEAT**: press_key accepts combo notation (`cmd+shift+s`) with auto-extracted modifiers | Phase 5 |
| 482 | shell.ts | **FEAT**: run_shell `retries` param — retry on non-zero exit with 2s delay | Phase 5 |
| 483 | progress/MEMORY | **DOCS**: progress update for iterations 476-482 | Phase 5 |
| 484 | clipboard.ts | **FEAT**: get_clipboard `types` format lists all available clipboard types | Phase 5 |
| 485 | clipboard.ts | **FEAT**: set_clipboard `file` param copies file reference for Finder paste | Phase 5 |
| 486 | system.ts | **FEAT**: click_menu_item `search` param — find and click item across all menus | Phase 5 |
| 487 | system.ts | **FEAT**: click_menu_item `search` returns keyboard shortcut in response | Phase 5 |
| 488 | system.ts | **FEAT**: wait_for_ui `notify` param — macOS notification on found/timeout | Phase 5 |
| 489 | system.ts | **FEAT**: wait_for_ui `clickAfter` param — auto-click element center when found | Phase 5 |
| 490 | progress/MEMORY | **DOCS**: progress update for iterations 483-489 | Phase 5 |
| 491 | management.ts | **FEAT**: get_frontmost_app `focusedElement` param reports keyboard focus target | Phase 5 |
| 492 | mouse.ts | **FEAT**: hover_and_wait `axRead` param reads AX element info at hover position | Phase 5 |
| 493 | screenshot.ts | **FEAT**: screenshot `tag` param labels screenshots for identification | Phase 5 |
| 494 | system.ts | **FEAT**: open_spotlight returns richer info (pid, windowTitle, bounds) after launch | Phase 5 |
| 495 | clipboard.ts | **FEAT**: get_clipboard `clear` format empties the clipboard | Phase 5 |
| 496 | progress/MEMORY | **DOCS**: progress update for iterations 490-495 | Phase 5 |
| 497 | native-ui.ts | **FEAT**: dismiss_sheet `escape` param — press Escape to dismiss dialogs | Phase 5 |
| 498 | management.ts | **FEAT**: list_windows includes `pid` for each app process | Phase 5 |
| 499 | management.ts | **FEAT**: resize_window `minimize` and `fullscreen` params for window state | Phase 5 |
| 500 | management.ts | **FEAT**: focus_window `window` param raises specific window by index | Phase 5 |
| 501 | management.ts | **FEAT**: focus_window `hide` param makes app invisible without quitting | Phase 5 |
| 502 | management.ts | **FEAT**: list_windows `allApps` param includes hidden/background apps | Phase 5 |
| 503 | progress/MEMORY | **DOCS**: progress update for iterations 496-502 | Phase 5 |
| 504 | mouse.ts | **FEAT**: click `windowRelative` param — window-local coordinates via shared helper | Phase 5 |
| 505 | mouse.ts | **FEAT**: windowRelative on double_click, right_click, triple_click | Phase 5 |
| 506 | mouse.ts | **FEAT**: windowRelative on move_mouse and drag | Phase 5 |
| 507 | mouse.ts | **FEAT**: hover_and_wait windowRelative param | Phase 5 |
| 508 | mouse.ts | **FEAT**: get_mouse_position `app` param returns window-relative coords | Phase 5 |
| 509 | screen.ts | **FEAT**: get_screen_size reports `darkMode` when system in dark mode | Phase 5 |
| 510 | progress/MEMORY | **DOCS**: progress update for iterations 503-509 | Phase 5 |
| 511 | keyboard.ts | **FEAT**: press_key `focusedElement` param reports keyboard focus after keypress | Phase 5 |
| 512 | native-ui.ts | **FEAT**: ax_action `focus` action sets AX focus without clicking | Phase 5 |
| 513 | native-ui.ts | **FEAT**: ax_action `getValue` action reads element value without performing action | Phase 5 |
| 514 | scroll.ts | **FEAT**: scroll `windowRelative` param for window-local coordinates | Phase 5 |
| 515 | mouse.ts | **FEAT**: inspect_element `windowRelative` param for window-local coordinates | Phase 5 |
| 516 | applescript.ts | **FEAT**: run_applescript `wait` param for post-execution delay | Phase 5 |
| 517 | shell.ts | **FEAT**: run_shell `wait` param for post-command delay | Phase 5 |
| 518 | wait.ts | **FEAT**: wait `app` param activates target app before waiting | Phase 5 |
| 519 | clipboard.ts | **FEAT**: get_clipboard `maxLength` param truncates large content | Phase 5 |
| 520 | progress/MEMORY | **DOCS**: progress update for iterations 511-519 | Phase 5 |
| 521 | keyboard.ts | **FEAT**: type_text `paste` param forces clipboard-paste method for faster input | Phase 5 |
| 522 | management.ts | **FEAT**: quit_app `save` param handles save-changes dialogs automatically | Phase 4 |
| 523 | management.ts | **FEAT**: close_window `save` param handles save-changes dialogs | Phase 4 |
| 524 | native-ui.ts | **FEAT**: read_ui `windowRelative` reports coords relative to window origin | Phase 5 |
| 525 | shell.ts | **FEAT**: run_shell `notify` param sends macOS notification on completion | Phase 5 |
| 526 | management.ts | **FEAT**: resize_window `third` param snaps window to screen thirds | Phase 5 |
| 527 | progress/MEMORY | **DOCS**: progress update for iterations 520-526 | Phase 5 |
| 528 | management.ts | **FEAT**: resize_window `maximize` param fills visible screen area | Phase 5 |
| 529 | management.ts | **FEAT**: get_frontmost_app `clipboard` param includes clipboard text | Phase 5 |
| 530 | clipboard.ts | **FEAT**: set_clipboard `image` param copies image data to clipboard | Phase 5 |
| 531 | management.ts | **FEAT**: resize_window `quarter` param snaps to screen quadrants | Phase 5 |
| 532 | management.ts | **REFACTOR**: resize_window `display` param + DRY screen queries | Phase 5 |
| 533 | management.ts | **FEAT**: resize_window `half` adds top/bottom for vertical stacking | Phase 5 |
| 534 | screen.ts | **FEAT**: get_screen_size reports Dock position, autohide, tile size | Phase 5 |
| 535 | keyboard.ts | **FEAT**: press_key `sequence` param for multi-step keyboard combos | Phase 5 |
| 536 | applescript.ts | **FEAT**: run_applescript `notify` param + elapsed time in output | Phase 5 |
| 537 | progress/MEMORY | **DOCS**: progress update for iterations 528-536 | Phase 5 |
| 538 | mouse.ts | **FEAT**: move_mouse `steps`/`duration` params for smooth linear interpolation movement | Phase 5 |
| 539 | keyboard.ts | **FEAT**: type_text `returnValue` reads field value after typing via AX (non-destructive) | Phase 5 |
| 540 | native-ui.ts | **FEAT**: ax_click/ax_action report elapsed time when >=500ms | Phase 5 |
| 541 | screen.ts | **FEAT**: get_screen_size `app` param identifies which display app's window is on | Phase 5 |
| 542 | management.ts | **FEAT**: list_windows shows `display` number per window (multi-monitor) | Phase 4/5 |
| 543 | management.ts | **FEAT**: get_frontmost_app shows `display` number per window (multi-monitor) | Phase 4/5 |
| 544 | screenshot.ts | **FEAT**: screen_parse `tag` param for labeling parse results | Phase 5 |
| 545 | scroll.ts | **FEAT**: scroll `toTop`/`toBottom` params for quick scroll to extremes | Phase 5 |
| 546 | native-ui.ts | **FEAT**: read_ui `valueFilter` filters elements by value content | Phase 5 |
| 547 | native-ui.ts | **FEAT**: ax_click `waitEnabled` retries until element becomes enabled | Phase 4 |
| 548 | progress/MEMORY | **DOCS**: progress update for iterations 538-547 | Phase 5 |
| 549 | system.ts | **FEAT**: wait_for_ui `enabled` param — wait for element enabled/disabled state | Phase 4 |
| 550 | shell.ts | **FEAT**: run_shell `shell` param — specify shell binary (bash, fish, etc.) | Phase 5 |
| 551 | management.ts | **FEAT**: open_app `display` param — move window to target display after launch | Phase 4/5 |
| 552 | management.ts | **FEAT**: focus_window `display` param — move window to target display | Phase 4/5 |
| 553 | ax-helpers.ts | **REFACTOR**: extract `moveWindowToDisplay` shared helper (DRY open_app + focus_window) | Phase 5 |
| 554 | management.ts | **FIX**: resize_window `center` uses actual visible frame instead of hardcoded 25px menu bar | Phase 4 |
| 555 | ax-helpers.ts | **FIX**: moveWindowToDisplay centering uses si.y directly (was computing dock height instead of menu bar height) | Phase 4 |
| 556 | management.ts | **REFACTOR**: DRY menuBarH computation in resize_window (computed once instead of 5×) | Phase 5 |
| 557 | exec.ts + 6 files | **REFACTOR**: extract shared `activateApp()` to exec.ts (replaces 12 inline calls, net -44 lines) | Phase 5 |
| 558 | keyboard.ts | **FEAT**: type_text `at` param — click screen coordinates before typing (combines click + type) | Phase 5 |
| 559 | keyboard.ts | **FEAT**: press_key `at` param — click screen coordinates before keypress | Phase 5 |
| 560 | progress/MEMORY | **DOCS**: progress update for iterations 549-559 | Phase 5 |
| 561 | mouse.ts | **FIX**: display bounds cache TTL (30s refresh) + DRY inspect_element coord resolution | Phase 4 |
| 562 | exec.ts + mouse.ts + scroll.ts | **REFACTOR**: move `resolveWindowRelative` to shared exec.ts (DRY mouse + scroll) | Phase 5 |
| 563 | mouse.ts | **REFACTOR**: extract shared `axHitTest` helper (DRY 3 inline AX hit-test scripts, net -20 lines) | Phase 5 |
| 564 | mouse.ts | **FEAT**: get_mouse_position reports `display` number (multi-monitor) | Phase 4 |
| 565 | scroll.ts | **FEAT**: scroll `toLeft`/`toRight` params for horizontal edge scrolling | Phase 5 |
| 566 | mouse.ts | **FEAT**: click `interval` param for repeated click timing (replaces hardcoded 100ms), `count` max 100 | Phase 5 |
| 567 | progress/MEMORY | **DOCS**: progress update for iterations 561-566 | Phase 5 |
| 568 | mouse.ts | **REFACTOR**: extract `simpleClickHandler` (DRY double_click/right_click/triple_click, net -36 lines) | Phase 5 |
| 569 | native-ui.ts | **FEAT**: read_ui reports elapsed time when >=500ms | Phase 5 |
| 570 | screenshot.ts | **PERF**: screenshot scale factor uses cached `getLogicalScreenSize` (saves osascript call) | Phase 5 |
| 571 | capture.ts | **PERF**: `captureScreenshot` single sips call for dimensions (saves ~100ms per screenshot) | Phase 5 |
| 572 | exec.ts + 7 files | **FEAT**: `activateApp` returns warning when app not running (all callers surface warning) | Phase 4 |
| 573 | exec.ts + mouse.ts | **REFACTOR**: add `textResult`/`errorResult` helpers, convert mouse.ts (net -56 lines) | Phase 5 |
| 574 | keyboard.ts + scroll.ts + wait.ts | **REFACTOR**: convert keyboard/scroll/wait to response helpers (net -79 lines) | Phase 5 |
| 575 | clipboard.ts + 4 files | **REFACTOR**: convert clipboard/screenshot/screen/notification/applescript to helpers (net -103 lines) | Phase 5 |
| 576 | management.ts + system.ts | **REFACTOR**: convert window tools to response helpers (net -160 lines) | Phase 5 |
| 577 | progress/MEMORY | **DOCS**: progress update for iterations 568-576 | Phase 5 |
| 578 | native-ui.ts | **REFACTOR**: convert 32 response sites to textResult/errorResult helpers (net -109 lines) | Phase 5 |
| 579 | 7 safari/shell/ax files | **REFACTOR**: complete response helper migration — zero raw content patterns remain (net -81 lines) | Phase 5 |
| 580 | screenshot/clipboard/safari | **REFACTOR**: final 2 raw content patterns + extract buildFilterDesc (DRY 7 copies) | Phase 5 |
| 581 | exec.ts + mouse/scroll | **REFACTOR**: extract formatModifiers helper (DRY 4 copies) | Phase 5 |
| 582 | capture.ts + 4 safari files | **REFACTOR**: extract maybeScreenshot helper (DRY 21 copies) | Phase 5 |
| 583 | progress/MEMORY | **DOCS**: progress update for iterations 578-582 | Phase 5 |
| 584 | safari/helpers.ts | **REFACTOR**: consolidate Safari JS error messages in runSafariJS (auto-replace "Allow JavaScript") | Phase 5 |
| 585 | ax-helpers.ts | **FEAT**: NOTFOUND diagnostics — ax_click/ax_action show available elements when search fails | Phase 4 |
| 586 | screen-lock.ts + screenshot.ts | **PERF**: isScreenLocked 2s TTL cache + screenshot resize simplification | Phase 5 |
| 587 | safari/helpers.ts + elements.ts | **CLEANUP**: remove unused CLICLICK_MOD_MAP export + unused imports | Phase 5 |
| 588 | system.ts | **FEAT**: wait_for_ui `regex` param — regex text matching via bulk AX retrieval + TypeScript matching | Phase 5 |
| 589 | system.ts | **REFACTOR**: wait_for_ui uses shared axTextExtractAS for role-specific text extraction (net -24 lines) | Phase 5 |
| 590 | ax-helpers.ts, native-ui.ts | **FEAT**: ax_click/ax_action `regex` param via resolveRegexToText bulk helper | Phase 5 |
| 591 | ax-helpers.ts, native-ui.ts | **FIX**: regex mode respects timeout — resolveRegexToText retries within deadline | Phase 4 |
| 592 | management.ts | **FEAT**: wait/screenshot on minimize_window + quit_app, extract buildSaveDialogScript | Phase 5 |
| 593 | management.ts | **REFACTOR**: extract buildWindowActionScript — DRY close/minimize/fullscreen (net -60 lines) | Phase 5 |
| 594 | progress | **DOCS**: progress update for iterations 588-593 | Phase 5 |
| 595 | native-ui.ts → read-ui.ts | **REFACTOR**: extract read_ui to own file — native-ui.ts 1549 → 727 lines | Phase 5 |
| 596 | management.ts → window-actions.ts | **REFACTOR**: extract close/minimize/fullscreen/quit + helpers — management.ts 860 → 610 lines | Phase 5 |
| 597 | system.ts | **REFACTOR**: extract axReadShortcutAS shared constant (DRY 3 copies). Also fixes missing modVal 3,5 in click/shortcutOnly modes | Phase 5 |
| 598 | system.ts | **REFACTOR**: extract buildMenuItemRef helper (DRY 2 copies). system.ts 808 → 761 lines | Phase 5 |
| 599 | navigation.ts | **FEAT**: auto-dismiss blocker (Escape+retry) on navigate_back/forward/reload. Better error messages | Phase 4 |
| 600 | progress | **DOCS**: progress update for iterations 595-599 | Phase 5 |
| 601 | safari/page-reading.ts → forms.ts | **REFACTOR**: extract get_form_fields + fill_form to forms.ts — page-reading.ts 829 → 614 lines | Phase 5 |
| 602 | 8 files | **CLEANUP**: remove unused imports/variables across codebase — tsc --noUnusedLocals clean | Phase 5 |
| 603 | system.ts | **FIX+REFACTOR**: DRY search script shortcut reading — use axReadShortcutAS shared constant. Fixes missing modVal 3/5 in search mode. system.ts 761→739 lines | Phase 5 |
| 604 | navigation.ts | **REFACTOR**: safari_url uses retryOnBlocker helper. Simplifies error handling, adds Escape-retry on initial attempt. navigation.ts 570→557 lines | Phase 5 |
| 605 | management.ts | **REFACTOR**: DRY jxaScreenBounds constant — shared JXA preamble for list_windows + get_frontmost_app. management.ts 610→601 lines | Phase 5 |
| 606 | ax-helpers.ts, management.ts | **REFACTOR**: extract getDisplayVisibleArea shared helper — DRY display visible area query for resize_window + moveWindowToDisplay. management.ts 601→590 | Phase 5 |
| 607 | MEMORY.md | **DOCS**: update architecture section with new shared helpers from loops 601-606 | Phase 5 |
| 608 | exec.ts + 4 files | **REFACTOR**: extract getWindowBounds shared helper — DRY 5 callers (resolveWindowRelative, screenshot, scroll, mouse, read-ui). Net -13 lines | Phase 5 |
| 609 | system.ts | **REFACTOR**: DRY wait_for_ui element props extraction — shared axElPropsAS constant for pos/value/enabled block. system.ts 739→729 lines | Phase 5 |
| 610 | ax-helpers.ts, management.ts | **PERF**: getWindowInfo includes pid+bundleId (zero-cost), removes separate osascript call from open_app. management.ts 590→580 | Phase 5 |
| 611 | read-ui.ts | **CLEANUP**: remove dead buildScopeRef alias, use resolveGroupPath directly | Phase 5 |
| 612 | keyboard.ts | **PERF**: merge 3 sequential osascript calls into 1 for type_text verify/submit/tab. Saves ~400ms | Phase 5 |
| 613 | keyboard.ts | **REFACTOR**: extract parseComboKey helper — DRY combo notation parsing ("cmd+shift+s") from sequence + main path. keyboard.ts 550→540 | Phase 5 |
| 614 | progress | **DOCS**: progress update for iterations 608-614 | Phase 5 |
| 615 | mouse.ts, exec.ts | **REFACTOR**: DRY modifier key formatting — extract formatModifiers + CLICLICK_MOD_MAP, overloaded buildCliclickArgs. mouse.ts 510→498 | Phase 5 |
| 616 | navigation.ts | **REFACTOR**: DRY safariNavAction shared handler for navigate_back/forward/reload. navigation.ts 543→529 | Phase 5 |
| 617 | capture.ts, mouse.ts | **REFACTOR**: DRY afterActionSchema — shared Zod schema for wait+screenshot params. capture.ts +4, mouse.ts -12 | Phase 5 |
| 618 | management.ts | **REFACTOR**: DRY jxaWindowDetail — shared `_wdet` JXA function for list_windows + get_frontmost_app. management.ts 580→556 (-24) | Phase 5 |
| 619 | helpers.ts, forms.ts, page-reading.ts, waiting.ts | **REFACTOR**: DRY runSafariAndReturn — shared helper for 6 call sites with identical "run JS → check exit → parse JSON error → return" pattern. Net -22 | Phase 5 |
| 620 | ax-helpers.ts, keyboard.ts | **REFACTOR**: DRY readFocusedElement — shared helper for type_text returnValue + press_key focusedElement. Eliminates duplicate AppleScript construction | Phase 5 |
| 621 | window-actions.ts | **REFACTOR**: DRY runWindowAction — shared handler for close/minimize/fullscreen error handling. window-actions.ts 257→243 (-14) | Phase 5 |
| 622 | screenshot.ts | **FIX**: implement unused includeScreenshot param in screen_parse. Also tsc --noUnusedLocals audit | Phase 5 |
| 623 | capture.ts + 4 files | **REFACTOR**: DRY screenshotError — shared helper combining maybeScreenshot+errorResult. Replaces 21 two-line errShot patterns across elements/waiting/forms/scrolling. Net -10 lines | Phase 5 |
| 624 | system.ts → menu.ts | **REFACTOR**: Extract click_menu_item + 4 helpers to menu.ts (326 lines). system.ts 709→387 (-322 lines) | Phase 5 |
| 625 | native-ui.ts → dialog.ts | **REFACTOR**: Extract dismiss_sheet + get_selected_text to dialog.ts (273 lines). native-ui.ts 719→453 (-266 lines) | Phase 5 |
| 626 | page-reading.ts → page-snapshot.ts | **REFACTOR**: Extract get_page_info + page_snapshot to page-snapshot.ts (105 lines). page-reading.ts 586→487 (-99 lines) | Phase 5 |
| 627 | navigation.ts → tabs.ts | **REFACTOR**: Extract safari_tabs to tabs.ts (167 lines). navigation.ts 529→369 (-160 lines) | Phase 5 |
| 628 | capture.ts | **CLEANUP**: Remove unused maybeScreenshot export (inlined into screenshotError). capture.ts 82→78 (-4 lines) | Phase 5 |
| 629 | codebase audit | **AUDIT**: Verified codebase health — tsc --noUnusedLocals/Params/noImplicitReturns clean, no TODOs/FIXMEs, all imports used, no dead exports. File sizes now all ≤556 except read-ui.ts (817, single tool). 20 files total | Phase 5 |
| 630 | screenshot.ts | **PERF**: Consolidate sips calls — read both W+H upfront, compute dims after resize mathematically. Saves 1 sips call (~100ms) per screenshot | Phase 5 |
| 631 | screenshot.ts | **PERF**: Parallelize screen_parse — start OmniParser health check before screenshot capture, Promise.all for readFile + screen size + display bounds | Phase 5 |
| 632 | capture.ts + 2 files | **REFACTOR**: Extract wakeDisplay helper (DRY 4 caffeinate -u -t 1 calls across capture/screenshot/page-reading) | Phase 5 |
| 633 | exec.ts + 2 files | **REFACTOR**: Consolidate getAllDisplayBounds — shared cached helper (30s TTL) replaces duplicate JXA NSScreen queries in mouse.ts + screenshot.ts | Phase 5 |
| 634 | screenshot.ts | **PERF**: Replace system_profiler with shared display bounds cache — getLogicalScreenSize now uses getAllDisplayBounds (NSScreen) instead of slow system_profiler call | Phase 5 |
| 635 | screenshot.ts | **PERF**: Combine activate + delay + bounds into single osascript in getAppWindowBounds (saves ~200ms per app screenshot) | Phase 5 |
| 636-641 | multiple | **PERF**: osascript consolidation + Promise.all parallelization across management.ts, dialog.ts, keyboard.ts, mouse.ts, scroll.ts, native-ui.ts (previous session) | Phase 5 |
| 642 | management.ts | **PERF**: Combined set-bounds + getWindowInfo in resize_window into single JXA call | Phase 5 |
| 643 | dialog.ts | **PERF**: Combined dismiss_sheet detect + click into single osascript call | Phase 5 |
| 644 | dialog.ts | **PERF**: Consolidated dismiss_sheet escape + get_selected_text selectAll osascript calls | Phase 5 |
| 645 | keyboard.ts | **PERF**: Removed redundant activateApp call in type_text field path | Phase 5 |
| 646 | mouse.ts | **PERF**: Parallelized activateApp + resolveWindowRelative + getAllDisplayBounds in 7+ mouse handlers | Phase 5 |
| 647 | scroll.ts | **PERF**: Parallelized activateApp + getWindowBounds in scroll tool | Phase 5 |
| 648 | native-ui.ts | **PERF**: Consolidated ax_click verify from 2 osascript calls to 1 | Phase 5 |
| 649 | management.ts | **PERF**: Skipped redundant getWindowInfo in open_app after waitForWindow | Phase 5 |
| 650 | management.ts | **PERF**: Parallelized afterAction + getWindowInfo in focus_window | Phase 5 |
| 651 | management.ts | **PERF**: Parallelized afterAction + getWindowInfo in open_app | Phase 5 |
| 652 | system.ts | **PERF**: Parallelized afterAction + frontmostApp info in open_spotlight | Phase 5 |
| 653 | keyboard.ts | **PERF**: Parallelized clipboard + focusedElement + afterAction in press_key | Phase 5 |
| 654 | navigation.ts | **PERF**: Parallelized getPageNav + afterAction in safariNavAction and safari_url | Phase 5 |
| 655 | keyboard.ts | **PERF**: Parallelized returnValue + afterAction in type_text | Phase 5 |
| 656 | shell.ts | **PERF**: Parallelized notify + afterAction in run_shell | Phase 5 |
| 657 | tabs.ts + waiting.ts | **PERF**: Parallelized getPageNav + afterAction in safari_tabs and wait_for_url | Phase 5 |
| 658 | elements.ts | **PERF**: Parallelized timeout diagnostics (runTimeoutDiag + getCurrentPageUrl) in 5 element tools | Phase 5 |
| 659 | forms.ts | **PERF**: Parallelized diagnostics + getPageNav + afterAction in fill_form | Phase 5 |
| 660 | page-reading.ts + elements.ts | **PERF**: Parallelized timeout diagnostics in page-reading and click_text | Phase 5 |
| 661 | management.ts | **PERF**: Parallelized clipboard + afterAction in get_frontmost_app | Phase 5 |
| 662 | management.ts | **PERF**: Merged activate+bounds into single osascript in focus_window default path. Reused appJson variable | Phase 5 |
| 663 | screenshot.ts | **PERF**: Parallelized screenSize + readFile + lockCheck in screenshot tool (high-impact) | Phase 5 |
| 664 | elements.ts | **PERF**: Parallelized isScreenLocked + applyNavInfo in click_element and click_text | Phase 5 |
| 665 | capture.ts | **PERF**: Parallelized readFile + isScreenLocked in captureScreenshot (highest-impact — used by all tools via afterAction) | Phase 5 |
| 666 | applescript.ts | **PERF**: Parallelized notification + afterAction in run_applescript, restructured error check | Phase 5 |
| 667 | native-ui.ts | **PERF**: Parallelized post-click verify + afterAction in ax_click | Phase 5 |
| 668 | management.ts | **PERF**: Merged bounds-setting into all focus_window activation paths (title/windowIndex/default). Computed boundsBlock once, shared across paths. Net -7 lines | Phase 5 |
| 669 | 3 files | **CLEANUP**: Removed unnecessary exports from internal-only functions (buildTimeoutDiagJS, buildAXRoleFilter, captureScreenshot) | Phase 5 |
| 670 | capture.ts | **PERF**: Added 5s TTL cache to wakeDisplay — skips caffeinate spawn if recently woken | Phase 5 |
| 671 | exec.ts | **PERF**: Added 500ms per-app cache to activateApp — skips osascript for same app (high-impact: called by nearly every tool) | Phase 5 |
| 672 | keyboard.ts | **PERF**: Batched press_key sequence into single AppleScript call (N keypresses = 1 osascript instead of N) | Phase 5 |
| 673 | mouse.ts | **PERF**: Batched smooth mouse movement into single cliclick call (N steps = 1 process instead of N) | Phase 5 |
| 674 | mouse.ts | **PERF**: Batched repeated clicks into single cliclick call (count>1 = 1 process instead of N) | Phase 5 |
| 675 | keyboard.ts | **DRY**: Used shared buildCliclickArgs helper in pressKeyCliclick — replaced 30-line manual kd:/ku: wrapping (-13 lines) | Phase 5 |
| 676 | ax-helpers.ts | **DRY**: Precomputed AX role filter strings at module level — axRoleFilters constant avoids .map().join() per call | Phase 5 |
| 677 | screenshot.ts, window-actions.ts | **DRY**: Cached JSON.stringify(app) in getAppWindowBounds, buildWindowActionScript, buildSaveDialogScript, quit_app | Phase 5 |
| 678 | keyboard.ts | **DRY**: Extracted buildASKeyAction helper — DRY'd 3 identical key-action building patterns (-18 lines) | Phase 5 |
| 679 | dialog.ts | **DRY**: Extracted parseDismissOutput helper — DRY'd 2 identical button/text parsing blocks | Phase 5 |
| 680 | native-ui.ts | **DRY**: Extracted axErrorWithScreenshot + axSkippedResult helpers — DRY'd 4 identical patterns | Phase 5 |
| 681 | native-ui.ts | **PERF**: Batched ax_click repeated clicks into single cliclick call (same pattern as mouse.ts) | Phase 5 |
| 682 | system.ts | **DRY**: Hoisted static JXA scripts (jxaFrontmostName, jxaFrontmostInfo) to module level | Phase 5 |
| 683 | native-ui.ts | **DRY**: Extracted parseFoundCoords helper — DRY'd 3 identical coordinate parsing blocks in ax_click | Phase 5 |
| 684 | mouse.ts | **DRY**: Extracted readMousePos helper — DRY'd 3 cliclick position reads (-8 lines) | Phase 5 |
| 685 | native-ui.ts | **DRY**: Extracted coordResult helper — DRY'd center+bounds object building in ax_click/ax_action (3 sites) | Phase 5 |
| 686 | menu.ts | **DRY**: Extracted wrapTellProcess helper — DRY'd 5 identical tell-block wrappers (-20 lines) | Phase 5 |
| 687 | exec.ts, keyboard.ts, management.ts | **DRY**: Extracted formatClipboard helper — DRY'd 3 identical clipboard formatting patterns | Phase 5 |
| 688 | helpers.ts, elements.ts, page-reading.ts | **DRY**: Extracted buildTimeoutError helper — DRY'd 6 identical timeout+diagnostic blocks in safari tools | Phase 5 |
| 689 | helpers.ts, scrolling.ts, page-reading.ts | **DRY**: Extended buildTimeoutError to 4 more timeout blocks in scrolling.ts + page-reading.ts | Phase 5 |
| 690 | read-ui.ts | **DRY**: Extracted asTitleFallback constant — DRY'd 7 identical title→description AppleScript fallback blocks (-21 lines) | Phase 5 |
| 691 | helpers.ts, elements.ts, page-reading.ts, scrolling.ts | **DRY**: Extracted awaitElement helper — DRY'd 10 timeout+poll+error blocks (buildElementCheckJS + pollForElement + buildTimeoutError) | Phase 5 |
| 692 | elements.ts, management.ts | **CLEANUP**: Removed 3 unused variables (selectorJson, right, bottom) found by --noUnusedLocals | Phase 5 |
| 693 | helpers.ts | **CLEANUP**: Un-exported runTimeoutDiag + buildTimeoutError — now internal to helpers.ts (only used via awaitElement) | Phase 5 |
| 694 | helpers.ts, elements.ts | **DRY**: Extracted buildErrSuffix + added suffix to buildErrDiagJS return — DRY'd 4 identical filter suffix computations | Phase 5 |
| 695 | helpers.ts, elements.ts | **DRY**: Extracted viewportOffsetJS constant — DRY'd 4 identical Safari viewport offset computations | Phase 5 |
| 696 | helpers.ts, elements.ts | **DRY**: Extracted hitTestFnJS constant — DRY'd 2 identical hit-test + obscuredBy blocks (-10 lines) | Phase 5 |
| 697 | page-reading.ts | **FIX**: get_page_text rejects conflicting viewport+selector params (was silently ignoring selector) | Phase 4 |
| 698 | forms.ts, read-ui.ts | **FIX**: Reject conflicting params — fill_form waitUntil without submit, read_ui group:'list' with filters | Phase 4 |
| 699 | management.ts | **FIX**: resize_window rejects conflicting layout modes (half+third+quarter+maximize) and minimize+fullscreen | Phase 4 |
| 700 | progress | **DOCS**: progress update for iterations 695-699 | Phase 5 |
| 701 | ax-helpers.ts, native-ui.ts | **FIX**: regex mode uses sameTextIndex for correct AX element selection when multiple share text | Phase 4 |
| 702 | waiting.ts | **IMPROVE**: wait_for_element timeout shows hidden/visible counts for text/href filter matches | Phase 4 |
| 703 | forms.ts | **FIX**: fill_form explicit type:'radio' searches group for matching value, errors if not found | Phase 4 |
| 704 | scroll.ts | **FIX**: scroll rejects conflicting toTop+toBottom and toLeft+toRight params | Phase 4 |
| 705 | system.ts | **FIX**: open_spotlight rejects conflicting noEnter+waitForApp params | Phase 4 |
| 706 | menu.ts, keyboard.ts | **FIX**: reject conflicting modes — click_menu_item search/list/shortcutOnly, press_key key+sequence, type_text charDelay/verify+submit | Phase 4 |
| 707 | mouse.ts, dialog.ts | **FIX**: reject conflicting params — click holdDuration+count, interval without count, dismiss_sheet button+escape | Phase 4 |
| 708 | mouse.ts | **FIX**: reject conflicting params — move_mouse absolute+relative, duration without steps, drag endXY+dxdy | Phase 4 |
| 709 | native-ui.ts | **FIX**: reject conflicting params — ax_click click types/hoverOnly/exact+regex, ax_action value/count for wrong actions | Phase 4 |
| 710 | progress | **DOCS**: progress update for iterations 700-709 | Phase 5 |
| 711 | elements.ts | **FIX**: reject conflicting params — find_element all+index/offset without all, click_element/hover_element visible without timeout | Phase 4 |
| 712 | system.ts | **FIX**: reject conflicting params — wait_for_ui exact+regex, gone+clickAfter/value/enabled, texts+regex | Phase 4 |
| 713 | read-ui.ts | **FIX**: reject conflicting params — read_ui exact+regex, focusedOnly+filters, countOnly+sort/offset/compact | Phase 4 |
| 714 | shell.ts | **FIX**: run_shell background mode rejects conflicting params (input, retries, tail, maxOutput, notify, wait, screenshot) | Phase 4 |
| 715 | screenshot.ts | **FIX**: screenshot/screen_parse reject partial region params and app+display conflict | Phase 4 |
| 716 | window-actions.ts | **FIX**: reject conflicting params — close_window all+title/window, quit_app force+save | Phase 4 |
| 717 | progress | **DOCS**: progress update for iterations 710-716 | Phase 5 |
| 718 | management.ts | **FIX**: reject conflicting params — open_app url+path/background+display, focus_window hide+other, list_windows allApps+app | Phase 4 |
| 719 | menu.ts | **FEAT**: click_menu_item search now checks one level of submenus — finds items like Edit > Find > Find Next | Phase 2 |
| 720 | clipboard.ts | **FIX**: set_clipboard rejects conflicting text+file+image params and html without text | Phase 4 |
| 721 | mouse.ts | **FIX**: move_mouse eliminates redundant readMousePos() call (dx/dy+steps) and adds missing error check for smooth movement | Phase 4 |
| 722 | system.ts | **FIX**: wait_for_ui clickAfter activates app before clicking (prevents click hitting wrong window) | Phase 4 |
| 723 | keyboard.ts | **FIX**: press_key validates conflicting params (key+sequence) before side effects (at click) | Phase 4 |
| 724 | keyboard.ts | **FIX**: press_key moves key/sequence required check before side effects (at click, app activation) | Phase 4 |
| 725 | progress | **DOCS**: progress update for iterations 718-724 | Phase 5 |
| 726 | ax-helpers.ts | **FIX**: readFocusedElement uses tab delimiter instead of pipe (prevents delimiter collision when value contains `|`) | Phase 4 |
| 727 | mouse.ts | **FEAT**: get_mouse_position and click hitTest report elementValue + elementDescription from AX | Phase 5 |
| 728 | mouse.ts | **FEAT**: inspect_element returns numeric Position/Size objects instead of JXA string format | Phase 5 |
| 729 | progress | **DOCS**: progress update for iterations 725-728 | Phase 5 |
| 730 | safari | **PERF**: parallelized drag_element awaitElement + checkDraggable with Promise.all. Combined get_page_info fallback from 2 osascript calls to 1 | Phase 5 |
| 731 | system.ts | **FIX**: wait_for_ui regexParseBulk value filter was checking enabled field (index 7/3) instead of value (index 6/2) — bulk lines have no FOUND prefix | Phase 4 |
| 732 | read-ui.ts | **FIX**: read_ui focusedOnly mode missing enabled/value when no coords — was checking parts[7]/[8] unconditionally, now computes index from hasCoords | Phase 4 |
| 733-748 | multiple | **FIX/FEAT**: smooth scroll bug, try/catch in page tools, ax_click scrollToVisible perf, menu/dialog screenshot errors, ax_action pick regex fix, close_window JSON save info, JSON.parse try-catch (clipboard, inspect_element), screen_parse axAnnotate param, scroll output message, inspect_element cx/cy, ax_action waitEnabled, read_ui disabled flag + link/progress/disclosure doc, AXTab support (ax_click/ax_action/read_ui/wait_for_ui/screen_parse), read_ui focusedOnly role-aware extraction | Phase 4/5 |
| 749 | native-ui.ts, system.ts | **FIX**: add AXTab to checked-state role lists in ax_click verify, ax_action result, and wait_for_ui — tab selected state now returns checked:bool instead of value:"1"/"0" | Phase 4 |
| 750 | screenshot.ts | **FIX**: screen_parse axAnnotate adds AXSlider, AXImage, AXProgressIndicator, AXDisclosureTriangle — queryAXElementsWithPositions now matches axTextExtractAS coverage | Phase 4 |
| 751 | read-ui.ts | **FIX**: read_ui focusedOnly path interprets AXCheckBox/AXRadioButton/AXDisclosureTriangle/AXTab value as checked:bool — was setting info.value with raw "0"/"1" | Phase 4 |
| 752 | read-ui.ts | **FIX**: read_ui valueFilter now handles 'tab' type — read_ui(role:"tab", valueFilter:"1") finds selected tab | Phase 4 |
| 753 | read-ui.ts | **DOCS**: update read_ui descriptions to mention tab selected state in checked param and valueFilter | Phase 5 |
| 754 | scroll.ts | **IMPROVE**: scroll output shows "to top"/"down 2 pages"/"to right edge" instead of misleading "up 9999 lines"/"down 40 lines" | Phase 5 |
| 755 | native-ui.ts | **FIX**: ax_click waitEnabled returns error on timeout — was silently clicking disabled button; now consistent with ax_action | Phase 4 |
| 756 | screenshot.ts | **FEAT**: screen_parse axAnnotate adds axRole field alongside axLabel — OmniParser elements now get both AX role and label for SwiftUI control identification | Phase 5 |
| 757 | native-ui.ts | **FIX**: ax_click verify uses regexResolvedIdx not 0 — correctly re-checks Nth duplicate when regex matched non-first occurrence | Phase 4 |
| 758 | native-ui.ts | **DOCS**: update ax_click/ax_action descriptions — mention tabs, sliders, verify reports checked/selected state, returns value hint | Phase 5 |
| 759 | read-ui.ts | **FIX**: read_ui totalUnfiltered shown for all active filters (checkedFilter/enabledFilter/valueFilter/boundsFilter/nearFilter/interactiveOnly) | Phase 4 |
| 760 | read-ui.ts | **FIX**: read_ui header focusInfo skips value for binary-state roles (AXCheckBox/AXRadioButton/AXDisclosureTriangle/AXTab) — avoids showing "1"/"0" as focused element text | Phase 4 |
| 761 | read-ui.ts | **FIX**: read_ui focusedOnly now applies windowRelative coordinate adjustment — was silently ignoring windowRelative:true in focusedOnly mode | Phase 4 |
| 762 | keyboard.ts | **FIX**: press_key sequence path now supports focusedElement param — was silently ignored; now parallelizes clipboard+focusedElement+afterAction like single-key path | Phase 4 |
| 763 | native-ui.ts | **FIX**: ax_action pick mode showMenu error uses axErrorWithScreenshot — was returning error without screenshot even when screenshot:true requested | Phase 4 |
| 764 | system.ts | **FIX**: wait_for_ui expectedValue double-increment bug — when targetIdx element had wrong value, matchIdx jumped by 2 (once inside checkVal block, once by outer increment), skipping the next element. Fixed by removing inner increment and flipping condition to `is` instead of `is not`. | Phase 4 |
| 765 | mouse.ts | **PERF**: parallelize click hitTest + afterAction — hitTest AX query now runs concurrently with screenshot/wait instead of sequentially after | Phase 5 |
| 766 | mouse.ts | **PERF**: parallelize hover_and_wait axHitTest + screenshot — both read-only post-hover, can run concurrently | Phase 5 |
| 767 | dialog.ts | **PERF**: parallelize get_selected_text clipboard fallback — pbpaste (with 100ms settle) + screenshot now run concurrently | Phase 5 |
| 768 | screenshot.ts | **PERF**: screen_parse axAnnotate AX query now runs parallel with OmniParser request — saves ~1-2s per call | Phase 5 |
| 769 | system.ts | **PERF**: parallelize wait_for_ui notify+afterAction in found/gone/timeout paths — saves ~100-200ms when notify+screenshot both used | Phase 5 |
| 770 | screenshot.ts | **PERF**: combine all sips ops (resize+quality+grayscale) into one call — saves up to 2 process spawns per screenshot | Phase 5 |
| 771 | read-ui.ts | **PERF**: parallelize afterAction+getWindowBounds — saves ~100ms when windowRelative+screenshot both used | Phase 5 |
| 772 | mouse.ts | **PERF**: parallelize inspect_element AX query+screenshot — saves ~200ms when screenshot:true | Phase 5 |
| 773 | keyboard.ts | **FIX**: type_text slowly timeout scales with charDelay (was hardcoded 100ms/char, causing timeout when charDelay>100ms) | Phase 4 |
| 774 | system.ts | **FIX**: wait_for_ui clickAfter+screenshot adds 300ms post-click delay — lets UI react before capture | Phase 4 |
| 775 | native-ui.ts | **FIX**: ax_action pick uses case-insensitive menu item matching (was case-sensitive via 'menu item X', now iterates with ignoring case) | Phase 4 |
| 776 | native-ui.ts | **IMPROVE**: ax_action pick lists available menu options on mismatch — better diagnostics when value not found | Phase 4 |
| 777 | ax-helpers.ts | **PERF**: hoist searchStr assignment outside loop in buildAXFindScript — was redundantly set on every element iteration | Phase 5 |
| 778 | capture.ts | **PERF**: captureScreenshot combines sips resize+dimensions into one call via -Z flag — saves ~100ms per screenshot | Phase 5 |
| 779 | screenshot.ts | **DRY**: queryAXElementsWithPositions uses shared axTextExtractAS — removes 50 duplicate lines, improves button fallback handling | Phase 5 |
| 780 | screenshot.ts | **FIX**: queryAXElementsWithPositions now accepts windowIndex param — screen_parse window:N was always querying AX of window 1, now queries correct window | Phase 4 |
| 781 | screenshot.ts | **DRY**: queryAXElementsWithPositions uses shared buildAXProcessLine — removes duplicate manual processLine construction | Phase 5 |
| 782 | native-ui.ts | **PERF**: ax_action pick combines 2 osascript AX traversals into 1 with AppleScript delay 0.2 — saves ~500ms for complex apps | Phase 5 |
| 783 | ax-helpers.ts | **PERF**: getDisplayVisibleArea cached with 10s TTL — avoids repeated osascript spawns on consecutive resize_window calls | Phase 5 |
| 784 | native-ui.ts | **PERF**: ax_click verify uses direct JXA AX hit-test at known coords — replaces full tree traversal (~10x faster, ~50ms vs ~500ms) | Phase 5 |
| 785 | exec.ts | **PERF**: getWindowBounds cached with 1s TTL — avoids repeated osascript spawns for windowRelative tool sequences (click, type, scroll, etc.) | Phase 5 |
| 786 | ax-helpers.ts + native-ui.ts | **PERF**: ax_action waitEnabled merges pre-check into action script — saves 1 AX traversal in happy path (~500ms). ACTION_ERROR now includes elEnabled for disabled-state detection | Phase 5 |
| 787 | applescript.ts | **SIMPLIFY**: run_applescript removes unnecessary temp file path — execFile is shell-free, -e handles multi-line scripts. Removes 4 unused imports + ~10ms of fs.writeFile/unlink overhead | Phase 5 |
| 788 | keyboard.ts | **PERF**: type_text verify removes redundant 50ms JS wait after osascript — AppleScript `delay 0.1` already ensures clipboard is populated before script returns | Phase 5 |
| 789 | management.ts | **PERF**: list_windows parallelizes JXA query + screenshot — both are read-only ops, saves ~500ms when screenshot:true | Phase 5 |
| 790 | window-actions.ts | **PERF**: close_window save path merges 2 osascript calls into 1 (close + delay 0.3 + sheet-click) — eliminates setTimeout + extra spawn, saves ~100ms | Phase 5 |
| 791 | window-actions.ts | **PERF**: quit_app save poll merges 2 osascript calls into 1 (buildQuitPollScript: click sheet button OR detect app-quit) — saves ~100ms per iteration, up to ~1s worst case | Phase 5 |
| 792 | page-snapshot.ts | **PERF**: parallelize page_snapshot runSafariJS + screenshot — JS reads DOM without visual changes, saves ~500ms when screenshot:true | Phase 5 |
| 793 | native-ui.ts | **PERF**: ax_click element position cache (2s TTL) — skip AX tree traversal on repeat calls to same element, saves ~200-500ms per subsequent click. Map key: app+text+exact+group+window+role+index | Phase 5 |
| 794 | capture.ts | **PERF**: afterAction screenshots use explicit JPEG quality 75 (vs sips default ~85) — ~20% smaller files for every tool with screenshot:true. -s formatOptions 75 added to existing sips call, no extra spawn | Phase 5 |
| 795 | management.ts | **PERF**: resize_window fullscreen + minimize/restore paths parallelize getWindowInfo with afterAction via Promise.all — saves ~200ms when screenshot:true since window info reads happen concurrently | Phase 5 |
| 796 | ax-helpers.ts + native-ui.ts + system.ts | **PERF**: Move AX element cache to shared ax-helpers.ts; wait_for_ui now warms the cache when it finds an element — subsequent ax_click on same element skips AX tree traversal (~300ms saved per call in wait→click patterns) | Phase 5 |
| 797 | keyboard.ts | **PERF**: type_text field detection uses shared AX cache — saves ~300ms on repeat type_text to same field; also cross-warms with ax_click (ax_click on input → type_text field=same text gets cache hit, and vice versa) | Phase 5 |
| 798 | native-ui.ts | **FEAT**: ax_drag tool — find two AX elements by label, drag between their centers in one call (parallel lookups, cache-aware). Replaces read_ui×2 + drag with single tool call for drag-and-drop workflows | Phase 2 |
| 799 | menu.ts | **PERF**: cache click_menu_item shortcutOnly results for session — shortcuts don't change during a session, so repeated shortcutOnly calls return instantly (0ms vs ~300ms per osascript spawn) | Phase 5 |
| 800 | capture.ts | **FEAT**: afterAction screenshots include coordinate scale hint ("multiply by 1.35 (1280px → 1728px screen)") — uses cached getAllDisplayBounds() in parallel with sips, so no added latency. Eliminates need to calculate scale manually | Phase 5 |
| 801 | mouse.ts | **FEAT**: `screenshotCoords` param on click/double_click/right_click/triple_click — pass screenshot pixel coords directly, auto-scaled to screen coords via `displays[0].width / min(width,1280)`. Mutually exclusive with windowRelative. No latency added (displays already fetched in parallel) | Phase 5 |
| 802 | mouse.ts | **FEAT**: `screenshotCoords` on drag tool — scales startX/Y and endX/Y from screenshot pixels to screen coords. Updated coordWarning to mention `screenshotCoords:true` instead of manual formula | Phase 5 |
| 803 | mouse.ts, scroll.ts | **FEAT**: `screenshotCoords` on hover_and_wait, inspect_element, scroll — complete coverage across all coordinate-input tools. inspect_element fetches displays only when needed (no overhead). scroll adds getAllDisplayBounds to parallel fetch when screenshotCoords=true | Phase 5 |
| 804 | keyboard.ts | **FEAT**: `screenshotCoords` on type_text/press_key `at` param — screenshot pixel coords in the `at` object auto-scaled to screen coords. Fetches cached display bounds only when needed | Phase 5 |
| 805 | exec.ts + 3 files | **DRY**: Extract `getScreenshotScale(displays)` shared helper to exec.ts — replaces 8 identical `displays[0].width / Math.min(displays[0].width, 1280)` computations across mouse/scroll/keyboard. Single place to adjust screenshot width if it changes | Phase 5 |
| 806 | screen.ts | **FEAT**: `get_screen_size` includes `screenshotScale` field — numeric multiplier for screenshot-to-screen coordinate conversion. Computed from main display width without needing a screenshot | Phase 5 |
| 807 | native-ui.ts | **FIX**: ax_drag intermediate steps use `dm:` (drag move with button held) instead of `m:` (regular mouse move) — was dropping the button and releasing the drag at the start position | Phase 4 |
| 808 | native-ui.ts | **FEAT**: ax_drag `modifiers` param — Opt-drag (copy) and Cmd-drag (rearrange) support via buildCliclickArgs. Also adds modifiers to JSON result | Phase 5 |
| 809 | read-ui.ts | **FEAT**: `screenshotCoords` on `read_ui` `bounds`/`near` filter params — scales bounding box and proximity point from screenshot pixels to screen pixels for spatial AX queries from screenshot regions | Phase 5 |
| 810 | mouse.ts, screenshot.ts | **FEAT**: `screenshotCoords` on `move_mouse` (x/y), `screenshot` (region), and `screen_parse` (region) — completes screenshotCoords coverage across all coordinate-input tools. Now any screenshot pixel coord can be used directly in any tool | Phase 5 |
| 811 | ax-helpers.ts, native-ui.ts | **FEAT**: `near` filter on `ax_click` — when multiple elements share the same label, picks the one closest to the given screen coordinate (radius default 300px). New `buildAXFindAllScript` in ax-helpers.ts collects all matching elements with positions. Supports `screenshotCoords:true` for near point | Phase 4 |
| 812 | system.ts | **FEAT**: `wait_for_ui` optional text — role-only mode for waiting on any element of a role (e.g. `role:'progress', gone:true` waits for loading spinners to disappear). New `roleOnlyScript` skips text extraction entirely, matching AX elements with empty labels too | Phase 4 |
| 813 | ax-helpers.ts, native-ui.ts | **FEAT**: `ax_click` optional text — role+near only mode (click closest button/checkbox to position without needing its label). `buildAXFindAllScript` updated to support role-only mode (no text filter). Validates text or near is required | Phase 4 |
| 814 | MEMORY.md | **DOCS**: Updated MEMORY.md with all loop-801-813 changes: screenshotCoords on all tools, ax_click near+optional-text, wait_for_ui role-only mode, getScreenshotScale, buildAXFindAllScript in architecture section | Phase 5 |
| 815 | system.ts | **FEAT**: `wait_for_ui` `near` filter — when multiple elements match, picks closest to given position (radius default 300px). Uses `buildAXFindAllScript` to collect all matches, parses "M\n" format, converts best to FOUND\t. Supports `screenshotCoords:true`. Validates near+gone conflict | Phase 4 |
| 816 | native-ui.ts | **FEAT**: `ax_action` `near` filter — runs buildAXFindAllScript, picks closest match, resolves to that index in normal axRetryLoop flow. Supports screenshotCoords. Skipped for pick/regex (already unique). All error handling/waitEnabled/retry unchanged | Phase 4 |
| 817 | system.ts | **FEAT**: wait_for_ui diagnostics on timeout — when element never appears, runs parallel diagnostic AX scan and appends visible elements to error message (button:"OK", statictext:"..."). Parallelized with notify+screenshot, zero overhead on success paths | Phase 4 |
| 818 | native-ui.ts | **FEAT**: ax_action optional text — text-free mode (text omitted) requires near+role. Enables "click nearest checkbox/button by position without knowing its label". Validates regex+empty text. Consistent with ax_click optional text (813) | Phase 4 |
| 819 | progress.md, MEMORY.md | **DOCS**: update docs for iterations 815-818 (wait_for_ui near, ax_action near, timeout diagnostics, optional text) | Phase 5 |
| 820 | native-ui.ts | **FIX**: ax_action near role-only mode index mismatch — when text="" and nearest element has a label, extract that label + compute correct same-text index instead of using wrong all-elements index. Label-free near now errors helpfully. Fix text="" + pick validation | Phase 4 |
| 821 | menu.ts | **FEAT**: click_menu_item search checks 2 levels of submenus — previously only 1. Now finds items like 'Edit > Find > Find Next' when searching 'Find Next'. Returns SUB2 format with full 4-element path | Phase 2 |
| 822 | native-ui.ts | **FIX**: ax_action near role-only mode — fail fast when no elements within radius (prevents silent wrong-element match), and when no elements of role found at all (clear error vs confusing NOTFOUND) | Phase 4 |
| 823 | system.ts | **FIX**: wait_for_ui near conflict validations — near+texts (buildAXFindAllScript only handles single text), near+value (value not read by buildAXFindAllScript), near+index (conflicting disambiguation methods) | Phase 4 |
| 824 | native-ui.ts | **FIX**: ax_click/ax_action near conflict validations — ax_click: near+index (silently ignored), near+scrollToVisible (not supported in near mode), near+waitEnabled (axScript empty in near path); ax_action: near+index (user index overwritten) | Phase 4 |
| 825 | native-ui.ts | **FEAT**: ax_drag fromIndex/toIndex/timeout params — fromIndex/toIndex disambiguate when multiple elements share same label (passes to buildAXFindScript + axClickCacheKey); timeout enables retry on element not found | Phase 4 |
| 826 | progress.md | **DOCS**: update progress.md for iterations 823-825 | Phase 5 |
| 827 | read-ui.ts | **FIX**: read_ui conflict validations — focusedOnly+exact/regex (text filter silently ignored); screenshotCoords without bounds/near (silent no-op now errors) | Phase 4 |
| 828 | mouse.ts, keyboard.ts | **FIX**: move_mouse missing screenshotCoords+windowRelative conflict (overwrites window-relative offset with scaled coords); type_text charDelay+paste silently ignores charDelay | Phase 4 |
| 829 | scroll.ts | **FIX**: scroll pages+amount conflict (pages silently ignored); smooth+toTop/toBottom would cause ~100s timeout (3333 steps at 30ms each) | Phase 4 |
| 830 | management.ts, window-actions.ts | **FIX**: resize_window: minimize/fullscreen+layout (early return leaves other params silent), center+layout modes (silently skipped); close_window: all+save (save silently ignored) | Phase 4 |
| 831 | screenshot.ts | **FIX**: screenshot/screen_parse screenshotCoords without region is silent no-op — consistent with read_ui pattern, now errors with helpful message | Phase 4 |
| 832 | native-ui.ts | **IMPROVE**: ax_click near error message shows count of elements outside radius — "2 matches found but all outside radius 300px" instead of generic NOTFOUND | Phase 4 |
| 833 | safari/waiting.ts | **FIX**: wait_for_element gone+minCount conflict — gone waits for disappearance, minCount requires elements to be present | Phase 4 |
| 834 | safari/scrolling.ts | **FIX**: scroll_page pages+absolute conflict (pages silently ignored); absolute+y:undefined now preserves current scrollY instead of scrolling to top | Phase 4 |
| 835 | native-ui.ts, system.ts | **FIX**: screenshotCoords requires near — validate in ax_click, ax_action, wait_for_ui (all had screenshotCoords silently ignored without near) | Phase 4 |
| 836 | keyboard.ts | **FIX**: type_text field+at conflict (field clicked, at silently ignored); screenshotCoords without at in type_text+press_key (silent no-op) | Phase 4 |
| 837 | keyboard.ts | **FIX**: press_key sequence+count>1 conflict (count silently ignored for sequences); sequence+modifiers conflict (modifiers silently ignored) | Phase 4 |
| 838 | native-ui.ts | **FIX**: ax_action near+pick conflict — near silently ignored in pick code path (early return before near processing) | Phase 4 |
| 839 | native-ui.ts | **FIX**: ax_action waitEnabled with getValue/scrollToVisible silently ignored — waitEnabled only applies to press/confirm/click actions | Phase 4 |
| 840 | safari/navigation.ts | **FIX**: safari_url waitUntil without url — waitUntil applies to page load triggered by url; without url, it silently ignored | Phase 4 |
| 841 | safari/tabs.ts | **FIX**: safari_tabs waitUntil with list/close action — waitUntil only applies to navigate action; in list/close mode it was silently ignored | Phase 4 |
| 842 | safari/page-reading.ts | **FIX**: get_page_text validates section/all/timeout require selector — all 4 cases silently ignored without selector (section, all, all+section, timeout) | Phase 4 |
| 843 | scroll.ts, mouse.ts | **FIX**: screenshotCoords without coordinates in scroll (no x/y) and move_mouse (dx/dy mode) silently ignored — scaling code checked `x !== undefined` so no-op without coords | Phase 4 |
| 844 | menu.ts | **FIX**: click_menu_item timeout silently ignored in search/list/shortcutOnly modes — deadline only used in click mode; other modes return early without checking it | Phase 4 |
| 845 | dialog.ts | **FIX**: dismiss_sheet detect-only mode (no button/escape) silently ignored screenshot+wait — return path skipped afterAction call | Phase 4 |
| 846 | keyboard.ts | **FIX**: type_text field='...' silent failure — when SKIPPED (index out of range) or unexpected AX result, was setting cx=-1 and typing into whatever had focus instead of erroring | Phase 4 |
| 847 | native-ui.ts | **FIX**: ax_action setValue without value silently cleared field (used empty string fallback `value \|\| ""`) — now returns clear error requiring value param | Phase 4 |
| 848 | read-ui.ts | **FIX**: sheet detection returned only buttons, missing message text — now collects static text lines and includes `message` in `{detected, buttons, message}`, consistent with dialog detection | Phase 4 |
| 849 | native-ui.ts | **IMPROVE**: ax_click shows "Visible elements: role:text, ..." on element-not-found error — runs AX scan in parallel with screenshot for fast diagnostics | Phase 5 |
| 850 | ax-helpers.ts, native-ui.ts | **REFACTOR**: extracted inline diagnostic into `axScanDiagnostic()` helper in ax-helpers.ts; updated `axErrorWithScreenshot` to accept diagOpts; both ax_click and ax_action now show visible elements on not-found | Phase 5 |
| 851 | keyboard.ts | **IMPROVE**: type_text field error path now shows visible elements via axScanDiagnostic | Phase 5 |
| 852 | system.ts | **REFACTOR**: wait_for_ui timeout uses axScanDiagnostic — removes 25-line inline diagnostic, consistent with ax_click/ax_action | Phase 5 |
| 853 | native-ui.ts | **IMPROVE**: ax_drag element-not-found errors show diagnostic + screenshot via axErrorWithScreenshot | Phase 5 |
| 854 | native-ui.ts | **FIX**: ax_drag SKIPPED (index out of range) for from/to elements now returns helpful message instead of generic error | Phase 4 |
| 855 | ax-helpers.ts, read-ui.ts, native-ui.ts, system.ts | **FEAT**: add AXSearchField support — new 'search' role in axRoleMap, axTextExtractAS, read_ui, wait_for_ui; 'input' role now includes search fields; enables type_text(field:'Search') and ax_click(role:'search') | Phase 1 |
| 856 | ax-helpers.ts | **FIX**: axScanDiagnostic truncates long element text to 40 chars — prevents multi-line paragraph text from flooding diagnostic output | Phase 5 |
| 857 | ax-helpers.ts | **FIX**: trackSamples and trackNearby AppleScript truncate element text to 40 chars via `text 1 thru 40` — consistent with axScanDiagnostic TypeScript truncation | Phase 5 |
| 858 | keyboard.ts | **FIX**: type_text clear+position conflict — position was silently ignored when clear was set; now errors with explanation | Phase 4 |
| 859 | system.ts | **FIX**: open_spotlight waitTimeout without waitForApp — silently ignored, now errors | Phase 4 |
| 860 | scroll.ts | **FIX**: scroll smooth+toLeft/toRight silently skipped — horizontal destination scrolls use single CGEvent, smooth only applies to vertical; now errors like smooth+toTop/toBottom | Phase 4 |
| 861 | scroll.ts | **FIX**: scroll smooth+horizontalAmount — horizontal fires only on first step of smooth loop, making it abrupt; now errors | Phase 4 |
| 862 | screenshot.ts | **FIX**: screenshot/screen_parse window without app silently ignored — now errors with clear message | Phase 4 |
| 863 | management.ts | **FIX**: focus_window pid+title, pid+window, title+window conflict — later params silently ignored due to if/else branching | Phase 4 |
| 864 | read-ui.ts | **FIX**: read_ui focusedOnly+valueFilter/checked/enabled silently ignored — added to focusedOnly conflict check | Phase 4 |
| 865 | native-ui.ts | **IMPROVE**: ax_drag warns when from/to element is disabled — consistent with ax_click/ax_action disabled warning | Phase 5 |
| 866 | management.ts | **FIX**: resize_window display without layout mode silently ignored — display only applies to half/third/quarter/maximize/center | Phase 4 |
| 867 | keyboard.ts | **FIX**: press_key delay without count>1 or sequence silently ignored — delay controls pause between repeats/sequence steps; now errors | Phase 4 |
| 868 | mouse.ts, scroll.ts, keyboard.ts | **FIX**: windowRelative without app silently uses absolute coords in click/double_click/right_click/triple_click/drag/move_mouse/scroll; type_text slowly+paste silently skips slowly — both now error | Phase 4 |
| 869 | system.ts, menu.ts | **FIX**: wait_for_ui text+texts silently ignores text — now errors; click_menu_item search+non-empty menuPath silently ignores menuPath — now errors | Phase 4 |
| 870 | management.ts | **FIX**: resize_window layout mode (half/third/quarter/maximize) + x/y/width/height silently overrides manual coords — now errors with specific list of overridden params | Phase 4 |
| 871 | screenshot.ts | **FIX**: screenshot quality with format:'png' silently ignored — PNG is lossless, quality only applies to jpg; now errors | Phase 4 |
| 872 | clipboard.ts | **FIX**: get_clipboard maxLength with format:'clear'/'types'/'image' silently ignored — maxLength only truncates text/html; now errors | Phase 4 |
| 873 | mouse.ts | **FIX**: hover_and_wait and inspect_element windowRelative without app silently uses absolute coords — now errors (missed in loop-868) | Phase 4 |
| 874 | window-actions.ts | **FIX**: close_window/minimize_window/fullscreen_window title+window silently ignores window — buildWindowActionScript uses title exclusively when title is set; now errors | Phase 4 |
| 875 | safari/scrolling.ts | **FIX**: scroll_page pages+y silently ignores y — pages overrides y by converting viewport heights to pixels; now errors | Phase 4 |
| 876 | safari/tabs.ts | **FIX**: safari_tabs select+index+url silently ignores url (index takes priority); close+url silently ignored; new+index silently ignored — all now error | Phase 4 |
| 877 | screenshot.ts | **FIX**: screenshot+screen_parse app+region silently ignored app — when x/y/width/height region provided, app was silently dropped; now errors | Phase 4 |
| 878 | safari/navigation.ts | **FIX**: safari_js iframe+await silently skipped async — hasAwait forced false when iframe set, giving confusing runtime error; now errors early with clear explanation | Phase 4 |
| 879 | safari/page-reading.ts | **FIX**: get_page_text text without selector silently ignored (returned all body text); get_element_attr all+index silently ignored index — both now error | Phase 4 |
| 880 | screenshot.ts | **FIX**: screenshot+screen_parse display+region silently ignored display — when region coords (x/y/w/h) provided, display param dropped; now errors (consistent with app+display and app+region) | Phase 4 |
| 881 | scroll.ts | **FIX**: toTop/toBottom+amount/pages and toLeft/toRight+horizontalAmount silently overrode each other — now errors since they are contradictory instructions | Phase 4 |
| 882 | mouse.ts | **FIX**: drag screenshotCoords+dx/dy mixed coordinate space — screenshotCoords scaled startX/Y and endX/Y but NOT dx/dy, creating inconsistent coords; now errors directing to endX/endY instead | Phase 4 |
| 882+ | ALL FILES | **SCAN COMPLETE**: exhaustive silent-failure scan of all 29 tool source files complete. Phase 4 finished. | Phase 4 → 5 |
| 883 | mouse.ts, scroll.ts | **DOCS**: Update descriptions — drag dx/dy cannot combine with screenshotCoords; scroll smooth/toTop/toBottom/toLeft/toRight cannot combine | Phase 5 |
| 884 | ax-helpers.ts | **FIX**: resolveGroupPath sidebar used "splitter group" (AXSplitter divider bar = AS keyword, causes syntax error); sidebar→scroll area 1 of split group 1, content→scroll area 2 of split group 1 (correct left/right panes) | Phase 4 |
| 884 | Phase 3 test | **VERIFY**: Open System Settings → navigate Wi‑Fi via native AX only (open_spotlight + ax_click). Both work without scripting. group:'sidebar' was broken (syntax error), now fixed | Phase 3 |
| 891 | ax-helpers.ts | **FEAT**: axScanDiagnostic now runs parallel sheet/dialog detection — when ax_click fails, warns "⚠️ Blocking sheet/dialog detected — use dismiss_sheet" with button names, helping identify why element wasn't found | Phase 4 |
| 890 | screenshot.ts, mouse.ts, scroll.ts, keyboard.ts, native-ui.ts, system.ts, read-ui.ts | **DOCS**: screenshot now shows computed scale factor (win.width/imgWidth) instead of "image_width" placeholder + mentions screenshotCoords:true; updated all screenshotCoords param descriptions to mention window-based scaling formula | Phase 5 |
| 889 | read-ui.ts, native-ui.ts, system.ts | **FIX**: complete window-based screenshotCoords scaling — read_ui bounds/near, ax_click near, ax_action near, wait_for_ui near all now use win.x + ss_px × (win.width/1280) when app provided. All coordinate-bearing tools now consistent. | Phase 5 |
| 888 | keyboard.ts | **FIX**: type_text/press_key `at` param with screenshotCoords+app now uses window-based scaling (win.x + ss_px × win.width/1280), consistent with all other coordinate tools | Phase 5 |
| 887 | mouse.ts, scroll.ts | **FIX**: extend window-based screenshotCoords scaling to move_mouse, drag, hover_and_wait, inspect_element, scroll — all now use win.x + ss_px × (win.width/1280) when app specified; falls back to global scale if window bounds unavailable | Phase 5 |
| 886 | mouse.ts | **FIX**: click/double_click/right_click/triple_click screenshotCoords+app used wrong global scale — now uses window-based scaling (screen_x = win.x + ss_x × win.width/1280). Before: (625,158,app:'Safari') → (844,213) wrong; After: → (630,243) correct. getWindowBounds() parallelized with activateApp. | Phase 5 |
| 885 | Phase 3 tests | **VERIFY**: Finder file management (open Finder → Desktop via ax_click → Cmd+Shift+N new folder → type_text rename → Cmd+Delete trash). Web form (DuckDuckGo: safari_url → screenshot → click at computed screen coords → type_text → return → verified results). All native, no scripting. | Phase 3 |
| 892 | read-ui.ts | **IMPROVE**: read_ui `hint` field when filters return 0 results — role-only: "No 'button' elements. Available: text(12), button(5)"; text filter: "No buttons matching 'Submit'. Available: 'Save', 'Cancel'"; empty AX tree: suggests screen_parse | Phase 5 |
| 893 | native-ui.ts | **FEAT**: ax_click `waitForGone` param — after clicking, polls AX tree every 300ms until element disappears. Returns {gone:true, goneAfterMs:N}. Confirms click triggered navigation/modal-close/deletion. Phase 4 verify_action pattern. | Phase 4 |
| 894 | native-ui.ts | **FEAT**: ax_action `waitForGone` param — same as ax_click, for press/confirm actions. Validates only applies to press/confirm (not setValue/pick/etc.) | Phase 4 |
| 895 | native-ui.ts | **FEAT**: ax_drag `toX`/`toY` params — drag from AX element to specific screen coords. Alternative to `to` when destination has no AX label (canvas, drawing surfaces). Supports `screenshotCoords` for window-based scaling. | Phase 2 |
| 896 | keyboard.ts | **FEAT**: type_text `fieldIndex` param — target the Nth matching input field (0-based) when multiple fields share the same label. Passes through to buildAXFindScript index + axClickCacheKey. | Phase 2 |
| 897 | keyboard.ts | **FEAT**: type_text `fields` batch mode — fill multiple named AX input fields in one call [{field, value, fieldIndex?, clear?, tab?, paste?}]. Reduces 3-10 type_text calls for form filling to one. text made optional. | Phase 3 |
| 898 | native-ui.ts | **FEAT**: new `ax_read_table` tool — reads AXTable or AXOutline row data as structured arrays. Supports Finder list view, Settings device lists, Mail lists, etc. Returns headers + rows with column values. | Phase 3 |
| 899 | system.ts | **FEAT**: new `navigate_system_pref(section)` tool — opens System Settings, Cmd+F search, polls AX for matching button, clicks it. Falls back to Enter. Phase 5 high-level workflow. | Phase 5 |
| 900 | system.ts | **FEAT**: wait_for_ui `typeAfter`+`submitAfter` — after finding element, click it and type text. Handles Unicode via clipboard. submitAfter presses Enter. Eliminates round trip for "dialog → type" pattern. | Phase 3 |
| 907 | native-ui.ts | **FEAT**: ax_read_table `scrollToRow` — AXScrollToVisible before reading position coords. Ensures click/doubleClick work for rows currently scrolled off-screen. 200ms settle delay. | Phase 4 |
| 910 | ax-helpers.ts/read-ui.ts/native-ui.ts | **FIX**: group:'sidebar'/'content' — "split group 1" is reserved AppleScript → -2741. Now uses `UI element whose role` filter. Also fixed: all callers appended extra `of w`; resolveGroupPath now self-contained. Also fixed: axScanDiagnostic had same tell-block triple-nesting bug. Tests: read_ui(group:'sidebar') and ax_click(group:'sidebar') PASS. | Phase 4 |
| 923 | MEMORY.md | **DOCS**: Updated MEMORY.md with loop-918-922 features: wait_for_change tool, ax_click fallbackToScreenParse, navigate_system_pref subsection, screen_parse bounds/clickAfter, axScanDiagnostic close matches, OmniElement type. | Phase 5 |
| 922 | ax-helpers.ts + native-ui.ts + system.ts + keyboard.ts | **IMPROVE**: axScanDiagnostic gains `searchText` param — when element not found, shows close-match suggestions in the diagnostic output. Normalizes non-ASCII hyphens (U+2010–U+2015) for comparison, handles case variants, substring matches. Helps with "Wi-Fi" vs "Wi‑Fi" (U+2011) errors. Updated callers: ax_click, ax_action, wait_for_ui, type_text field all pass their search text. | Phase 4 |
| 921 | wait.ts | **IMPROVE**: wait_for_change — better hash (samples every 256th byte + file size, not just first 4KB — catches changes anywhere in image), added `stable:true` mode that waits until screen STOPS changing (two consecutive identical hashes = animation/loading settled). | Phase 4 |
| 920 | wait.ts | **NEW TOOL**: wait_for_change — takes baseline screenshot, polls until screen changes (MD5 hash of first 4KB of JPG). Detects UI transitions, loading spinners, popup appearance. Supports app (window-scoped), region, timeout (default 10s), interval (default 500ms), screenshot on change. Phase 4 resilience. | Phase 4 |
| 919 | native-ui.ts + screenshot.ts | **FEAT**: ax_click `fallbackToScreenParse` param — when AX tree search fails (NOTFOUND), automatically falls back to OmniParser visual detection. Uses window screenshot + OmniParser to find element by label/caption/nearbyText/axLabel, clicks at computed screen coords. For icon elements in doubleClick mode, uses top-third heuristic (icon not label). Enables one-call interaction with SwiftUI content panes and non-AX elements. OmniElement type expanded with optional caption/nearbyText/axLabel/axRole fields. | Phase 4 |
| 918 | system.ts + screenshot.ts | **FEAT**: navigate_system_pref `subsection` param — after navigating to parent section, uses OmniParser to visually find and click sub-item in content pane (AX-hidden SwiftUI). screenshot.ts exports omniParserRequest+ensureOmniParser+OmniElement. TESTED: navigate_system_pref("Privacy & Security", subsection:"Location Services") → Location Services page in one call. | Phase 5 |
| 917 | screenshot.ts | **FEAT**: screen_parse elements now include `bounds` {x,y,width,height} — full bounding box in screen pixels from OmniParser bbox. Fixes doubleClickAfter accuracy: icon elements use top-third of bounds (bounds.y + height×0.3) instead of element center (which lands on label text). TESTED: doubleClickAfter:"Screenshot" correctly opened Preview. clickedElement output now shows actual clickedAt:{x,y}. Description updated with icon-clicking guidance. | Phase 5 |
| 916 | screenshot.ts | **FEAT**: screen_parse `clickAfter`/`rightClickAfter`/`doubleClickAfter` params — after parsing, finds best matching element (by label/caption/nearbyText/axLabel) and clicks/right-clicks/double-clicks it. Activates app before clicking. Eliminates separate click() call for parse-and-interact workflows. TESTED: clickAfter:"Desktop" navigated Finder sidebar; doubleClickAfter:"Screenshot" opened Preview at AX-verified coords. INSIGHT: OmniParser icon elements are centered at label text position (below icon); for accurate double-click on file icons, use AX coords (cx=316,cy=208 vs OmniParser y=234). | Phase 5 |
| 915 | system.ts | **IMPROVE**: navigate_system_pref clears search after navigating — Cmd+F then Escape dismisses search bar completely, returning System Settings to clean sidebar state with section selected. Screenshot now shows all categories instead of search results. | Phase 5 |
| 914 | system.ts | **FIX**: navigate_system_pref use cliclick instead of AppleScript `click el` — AX press on AXStaticText is silently ignored by SwiftUI; now returns FOUND+coords from AppleScript and TypeScript calls cliclick for real mouse event. Tested: Wi-Fi/Displays/Bluetooth all navigate correctly. Previously reported "CLICKED" but right panel never updated. | Phase 4 |
| 913 | keyboard.ts | **FEAT**: type_text fields screenshotCoords:true support — pre-fetches window bounds once before loop, applies window-based scaling to all at:{x,y} entries. Result shows scaled screen coords. Direct screenshot→batch-fill workflow with no coordinate math. | Phase 3 |
| 912 | keyboard.ts | **FEAT**: type_text fields batch mode accepts per-field `at:{x,y}` coords — web forms lack AX labels, now each entry uses either `field:'Label'` (native apps) or `at:{x,y}` (web forms via read_ui coords). Tested on httpbin.org: 3-field batch fill in one call. | Phase 3 |
| 911 | Phase 3 verify | **TEST PASS**: Web form using ONLY screenshot + read_ui + ax_click + type_text (no safari_js, no fill_form). httpbin.org/forms/post pizza form: (1) type_text(at+screenshotCoords) first attempt put all text in wrong field — discovered via screenshot; (2) read_ui(role:'input') returned verified screen coords (cx/cy) for each field; (3) type_text(at:{x,y}, clear:true) using AX screen coords worked correctly; (4) ax_click for Large radio + Extra Cheese/Mushroom checkboxes; (5) ax_click "Submit order" → JSON response confirmed custname:"Alice Test", custtel:"555-867-5309", custemail:"alice@example.com", size:"large", topping:["cheese","mushroom"]. INSIGHT: use read_ui(role:'input') to get verified coords before type_text — avoids guessing from screenshot coords | Phase 3 |
| 909 | keyboard.ts | **FIX**: press_key key aliases — "backspace"→51, "escape"→53, "forward-delete"→117. Root cause: unmapped keys fell through to `keystroke "word"` which typed letters with modifiers (cmd+backspace typed cmd+b,a,c,k,s,p,a,c,e → triggered Cmd+K="Connect to Server"). Phase 3 **PASS**: Finder file management: navigate sidebar (ax_click), Shift+Cmd+N create folder, type name, Return+type rename, cmd+backspace delete — all native, no AppleScript. | Phase 3 |
| 908 | system.ts | **FIX**: navigate_system_pref no longer uses Enter fallback. 3 root causes: (1) extra `tell process targetProc` triple-nesting bug (same as loop-901 in native-ui.ts) → parse error; (2) search results are nested AXStaticText not direct AXButton children → switched to `entire contents` scan; (3) `kind` is reserved AppleScript word → renamed to `mk`. BONUS: dual-hyphen matching (regular + U+2011 non-breaking) for Wi-Fi. Test: Displays/Wi-Fi/Privacy/Bluetooth/General/Notifications all navigate without Enter fallback. PASS. | Phase 4 |
| 906 | native-ui.ts | **FEAT**: ax_read_table `doubleClickRow`+`rightClickRow` — double-click to open items (Finder, Activity Monitor), right-click for context menu. One click mode allowed. Returns {clicked:'double'/'right'}. | Phase 3 |
| 905 | Phase 3 verify | **TEST**: Web navigation using only screenshot + click + scroll (no safari_url after initial load). Opened HN → screenshot → click story at screenshot coords → navigated to external site → dismissed cookie dialog at screenshot coords → scroll_page. All PASS. Phase 3 complete. | Phase 3 |
| 904 | native-ui.ts | **FEAT**: ax_read_table `findRow`+`clickRow` — search ALL rows for case-insensitive text match, returns {rowIndex, cx, cy, cells}; clickRow clicks the center. Enables "find process X and click it" without reading all rows first. | Phase 3 |
| 903 | native-ui.ts | **FEAT**: ax_read_table `coords:true` — each row becomes {cx, cy, cells:[...]} with center screen coordinates for direct click. No extra round trips needed. | Phase 3 |
| 902 | native-ui.ts | **FEAT**: ax_read_table deep fallback — scan first 500 AX elements of window when scroll-area patterns fail. Finds Activity Monitor process list (450 rows, 6 cols). Bounded to prevent hanging on huge trees. | Phase 3 |
| 924 | native-ui.ts | **FEAT**: ax_click `autoRetry` — pre+post state comparison for binary-state elements (AXCheckBox/AXRadioButton/AXDisclosureTriangle/AXTab); re-finds and retries once if state unchanged after click | Phase 4 |
| 925 | mouse.ts | **FEAT**: hover_and_wait `text`+`app` params — AX element lookup by label before hovering; x/y now optional when text provided | Phase 2 |
| 926 | native-ui.ts | **FEAT**: ax_click `nearText`+`nearTextExact` — finds anchor element by label, uses its center as `near` coord for proximity-based clicking. One-call alternative to read_ui+near | Phase 4 |
| 927 | native-ui.ts | **FEAT**: ax_action `nearText`+`nearTextExact` — same anchor-element pattern as ax_click (loop-926). `resolvedNearAction` internal var; screenshotCoords only scales explicit near, not nearText-resolved coords | Phase 4 |
| 928 | MEMORY.md | **DOCS**: update MEMORY.md with loops 924-927 features | Phase 5 |
| 929 | system.ts | **FEAT**: wait_for_ui `thenClickText`+`thenClickExact` — after wait condition met (found/gone), click a DIFFERENT element. Eliminates wait→ax_click two-call pattern | Phase 4 |
| 930 | management.ts | **FEAT**: open_app `waitForElement`+`waitForElementTimeout` — after launch, wait for specific AX element to appear (app fully loaded). Uses buildAXFindScript+axRetryLoop. Default 8s timeout. Returns {found, text, cx?, cy?} in waitedForElement field | Phase 4 |
| 931 | native-ui.ts | **FEAT**: ax_click `scrollUntilFound`+`scrollDirection`+`scrollStep` — scroll window incrementally while searching for off-screen element. Up to 10 scroll+retry attempts. Works with any scrollable list (Finder, System Settings, etc.). Cannot combine with near/nearText | Phase 4 |
| 932 | native-ui.ts | **IMPROVE**: ax_click scrollUntilFound result includes `scrolledSteps` — shows how many scroll+retry iterations were needed. scrollStepsUsed hoisted to outer scope. Increments after each scroll to give accurate count | Phase 5 |
| 933 | MEMORY.md | **DOCS**: update MEMORY.md with loops 930-932 (open_app waitForElement, ax_click scrollUntilFound, hover_and_wait params update) | Phase 5 |
| 934 | native-ui.ts | **FEAT**: ax_action `scrollUntilFound`+`scrollDirection`+`scrollStep` — same scroll-while-searching pattern as ax_click. Uses separate find script to detect when element visible, then continues main while loop to retry action. Cannot combine with near/nearText/pick/scrollToVisible | Phase 4 |
| 935 | system.ts | **FEAT**: wait_for_ui `scrollUntilFound`+`scrollDirection`+`scrollStep` — scroll window on each poll cycle while waiting for element to appear. Pre-fetches window bounds once before loop. Scrolls after each pollInterval sleep using CGEvent+cliclick. Cannot combine with gone | Phase 4 |
| 936 | read-ui.ts | **FEAT**: read_ui `collectAll`+`collectAllStep`+`collectAllMaxSteps` — scroll window and collect ALL unique elements across scroll positions. Refactored element parsing into inner `parseElementLines()` helper (reused for each scroll step). Deduplicates by type+text key. Reports `collectAllScrollSteps` in output. Useful for enumerating System Settings sidebar (30+ sections), Finder file lists, etc. | Phase 5 |
| 937 | MEMORY.md | **DOCS**: updated MEMORY.md for loops 934-936: ax_action scrollUntilFound, wait_for_ui scrollUntilFound, read_ui collectAll (outside git repo) | Phase 5 |
| 938 | native-ui.ts | **FEAT**: ax_action `listOptions` action — read all available options from popup/combobox WITHOUT showing the menu (uses `every menu item of menu 1`). Returns {currentValue, options[], count}. Cannot combine with scrollUntilFound | Phase 5 |
| 939 | system.ts | **IMPROVE**: navigate_system_pref `subsection` — AX-first (2s timeout) before OmniParser fallback (~9s). Many System Settings content panes have AX labels (Privacy sections, etc.). Eliminates 9s OmniParser delay for AX-accessible subsections | Phase 2 |
| 940 | native-ui.ts | **FEAT**: ax_click `thenType`+`thenTypeSubmit` — after clicking element, type text via clipboard paste (Cmd+A+V) then optionally submit (Return). Combines click+type into one call. Reports {thenTyped, submitted} in result | Phase 5 |
| 941 | native-ui.ts | **FEAT**: ax_action `pick` now supports `pickIndex` (0-based) — select popup option by position instead of title. Useful when text is unknown or dynamic. Cannot combine with `value`. Error includes range info on out-of-range index | Phase 5 |
| 942 | read-ui.ts | **FEAT**: read_ui now captures `AXStepper` elements (role:'stepper') — number spinners common in macOS dialogs (font size, page count, delay fields). Output includes current value in text, min/max range. Added to interactiveOnly set | Phase 1 |
| 943 | ax-helpers.ts | **FEAT**: AXStepper support in ax_click/ax_action — added AXStepper to axRoleMap (role:'stepper') and axTextExtractAS (reads title/description/value). Enables `ax_action(text:'Font Size', action:'increment', count:3, role:'stepper')` | Phase 1 |
| 944 | ax-helpers.ts + native-ui.ts | **FEAT**: ax_action `trackChange` param — reads element value BEFORE performing action (via new `readBeforeAction` flag in buildAXFindScript), appends as lines[11] to OK output. Returns {beforeValue, afterValue, changed:bool} alongside existing result. Handles typed values (checkbox→bool, slider/stepper→number, text→string). Phase 4 verify_action pattern | Phase 4 |
| 945 | native-ui.ts | **FEAT**: ax_action `waitForChange` param — after action, polls element value every 200ms until it differs from pre-action value (implies trackChange). Returns {waitForChange:{changed, newValue?, waitedMs}}. Useful for async-updating UIs: progress bars, calculated fields, search auto-complete. Cannot combine with near/nearText (re-finds by exact label for polling). `effectiveTrackChange` var combines trackChange+waitForChange for readBeforeAction | Phase 4 |
| 946 | MEMORY.md + keyboard.ts | **DOCS+FEAT**: update MEMORY.md for loops 943-945 (AXStepper, thenType, ax_action trackChange/waitForChange/listOptions/pickIndex, readBeforeAction in buildAXFindScript). **FEAT**: type_text `fields` entries gain per-field `submit` (Return) and `escape` (Esc) params — mutually exclusive with tab, shown as "(submitted)"/"(escaped)" in result | Phase 5 |
| 947 | native-ui.ts | **FIX+IMPROVE**: ax_action setValue result now shows `intended` (what was set) + `value` (read-back) + `verified:bool` — previously `value` ambiguously held either intended or read-back value (readback won via spread override). Now always: intended=target, value=actual, verified=match. Works because script already reads value after action (newVal=lines[4]) | Phase 4 |
| 901 | native-ui.ts | **FIX**: ax_read_table — remove extra `tell process targetProc` block (buildAXProcessLine already opens tell). Had 3 tell blocks but only 2 end tells → "Expected end of script" error. Tested loops 896-900 via test-tool.cjs: all PASS (ax_read_table returns Finder outline 21 rows, navigate_system_pref opened Displays, wait_for_ui typeAfter typed Privacy, type_text fields batch cleared+typed Display, type_text fieldIndex:0 typed Privacy) | Phase 4 |
| 948 | native-ui.ts | **IMPROVE**: ax_action ACTION_ERROR handler — adds `axErrorHints` lookup table mapping AX error codes -25200…-25214 to human-readable descriptions (general failure, stale element, action not supported, etc.). Code extracted from errMsg with regex. Appended as "(hint)" suffix to error message for diagnostics | Phase 4 |
| 949 | keyboard.ts | **FEAT**: press_key `field`+`fieldIndex` params — find AX input field by label before pressing key (same pattern as type_text field). Clicks field center to focus it, then fires key. Conflict: field+at, fieldIndex without field | Phase 2 |
| 950 | native-ui.ts | **FEAT**: ax_click `thenPress` — after clicking, press a named key (return/tab/esc/arrow-down etc). Uses `buildPressKeyAS(key, processCtx)` helper with `AX_KEY_CODES` map for key codes. Cannot combine with hoverOnly/rightClick/holdDuration/thenType | Phase 3 |
| 951 | native-ui.ts | **FEAT**: ax_action `thenPress` — same press-key-after-action pattern as ax_click. Runs before afterAction. Reports `thenPressed` in result | Phase 3 |
| 952 | native-ui.ts | **FEAT**: ax_read_table `offset` param — skip N rows before returning results (row pagination). startRow=offset+1 in AppleScript repeat. Cannot combine with findRow (which searches all rows). Result note shows row range | Phase 3 |
| 953 | native-ui.ts | **FEAT**: ax_read_table `findRowExact`+`findRowIndex` — exact case-insensitive match (vs substring) + select Nth match 0-based. Trims trailing space before exact comparison. AppleScript matchCount counter + targetMatchIdx variable | Phase 3 |
| 954 | system.ts, native-ui.ts | **FEAT**: wait_for_ui `thenPress` — press named key after element found/gone. `buildPressKeyAS` exported from native-ui.ts, imported in system.ts. Cannot combine with typeAfter/clickAfter. Works in both found and gone paths | Phase 3 |
| 955 | native-ui.ts | **FEAT**: ax_read_table `findRowColumn` param — scope findRow search to specific 0-based column index. When set, only checks cell at column N instead of concatenating all cells. Useful for tables with repeated values across columns (e.g. Status="Active" only in column 1) | Phase 3 |
| 956 | read-ui.ts | **FEAT**: read_ui `nearText`+`nearTextExact` — anchor-based near filter: finds anchor element by label using buildAXFindScript, uses its cx/cy as near coord. Eliminates the need to know screen coordinates for proximity queries. Cannot combine with near or focusedOnly | Phase 5 |
| 957 | system.ts | **FEAT**: wait_for_ui `nearText`+`nearTextExact` — anchor-based near: finds anchor element by label, uses its center as near coord for proximity-based wait. `hasNear` flag unifies near+nearText logic in poll loop. Cannot combine with near/gone/texts | Phase 5 |
| 958 | native-ui.ts | **FEAT**: ax_click `setChecked` — idempotent toggle: reads current checkbox/tab/disclosure state via JXA hit-test before clicking; if already matches desired state, returns {alreadyCorrect:true} without clicking. setChecked:true ensures checked; setChecked:false ensures unchecked. Eliminates "check if checked then click" pattern | Phase 4 |
| 959 | native-ui.ts | **FEAT**: ax_action `listOptions` adds `selectedIndex` (0-based index of currentValue in options[]) + `ensureValue` param (setValue only): reads current value first, skips action if already matches → {alreadyCorrect:true}. Prevents unnecessary AX value changes that trigger events | Phase 4 |
| 960 | native-ui.ts | **FEAT**: ax_click `confirmText`+`confirmTextTimeout` — post-click verification: polls AX tree until specified text APPEARS (vs waitForGone which watches clicked element disappear). Confirms click triggered expected response ('Saved', new dialog, etc). Returns {confirmed:bool, confirmedAfterMs:N}. Cannot combine with waitForGone | Phase 4 |
| 961 | native-ui.ts | **FEAT**: ax_action `confirmText`+`confirmTextTimeout` — same post-action verification as ax_click confirmText. Mirrors ax_click pattern (loop-960). Returns {confirmed:bool, confirmedAfterMs:N, confirmedText}. Cannot combine with waitForGone | Phase 4 |
| 962 | ax-helpers.ts, native-ui.ts, read-ui.ts, system.ts | **FEAT**: `windowTitle` param on ax_click, ax_action, read_ui, wait_for_ui — target window by title substring instead of 1-based index. `resolveWindowTitle(app, title)` helper in ax-helpers.ts. Eliminates need for list_windows call to find window index when title is known. Conflict: window+windowTitle errors | Phase 5 |
| 963 | native-ui.ts | **FEAT**: `windowTitle` param on ax_drag + ax_read_table — completes windowTitle coverage for all tools that support window index selection (6 tools total). ax_read_table default window:1 changed to explicit resolution logic | Phase 5 |
| 964 | read-ui.ts | **FEAT**: read_ui `includeHelp` param — reads AXHelp (tooltip) attribute per element and includes as `help` field in output. Text filter (`text:`) also searches help text when includeHelp:true. Enables `read_ui(includeHelp:true, text:'tooltip keyword')` to find elements by their tooltip. No overhead when not requested | Phase 5 |
| 965 | MEMORY.md | **DOCS**: complete MEMORY.md update for loops 961-964: windowTitle on read_ui/wait_for_ui/ax_read_table, includeHelp on read_ui, confirmText on ax_action | Phase 5 |
| 966 | keyboard.ts | **FEAT**: type_text + press_key `window`+`windowTitle` params for field/fields mode — target specific window when app has multiple windows with same-label fields. Consistent with windowTitle coverage in loops 962-963. Cache key updated to include windowIndex | Phase 5 |
| 967 | read-ui.ts | **FEAT**: read_ui `roles[]` array filter — filter to multiple role types at once. roles:['button','checkbox'] returns both without two separate calls. Conflict validation with role/focusedOnly/group:list. Hint output shows role descriptions for multi-role zero-results | Phase 5 |
| 968 | native-ui.ts | **FEAT**: ax_read_table `columnName` — find findRow target column by header name substring instead of numeric index. AppleScript scans column headers, resolves to targetCol. Returns COLNOTFOUND when header not found. Cannot combine with findRowColumn | Phase 5 |
| 969 | native-ui.ts | **FEAT**: ax_click `texts[]` — click first found from array of candidate texts. texts:['OK','Confirm','Accept'] tries each in order, first FOUND wins. Resolves text then uses existing normal click path. Conflict validations: texts+text, texts+regex, texts+near/nearText | Phase 5 |
| 970 | native-ui.ts | **FEAT**: ax_action `texts[]` — symmetric with ax_click texts[]. Perform action on first found from array of candidates. Same implementation: try each with single AX query, first FOUND wins. Same conflict validations | Phase 5 |
| 971 | system.ts | **FEAT**: wait_for_ui `allRequired` — wait until ALL texts[] appear simultaneously. Promise.all parallel checks per text. Returns {allFound:true, foundTexts:[...]}. Timeout reports missing texts. Cannot combine with gone/near/nearText/scrollUntilFound. Use for form-load verification | Phase 4 |
| 972 | system.ts | **FEAT**: wait_for_ui `thenGone` — after element found (+ thenPress if set), second poll phase waits for disappearance. Returns {found:..., thenGone:{gone:bool, goneAfterMs:N}}. Monitors full loading lifecycle: appear+disappear in one call. Cannot combine with gone/clickAfter/typeAfter/thenClickText | Phase 4 |
| 973 | read-ui.ts | **FEAT**: read_ui `valueRegex` — when true, treats valueFilter as regex pattern. Finds inputs/popups/sliders with values matching pattern (e.g. date-formatted, email-like). Validates regex at schema time. Cannot combine without valueFilter | Phase 5 |
| 974 | native-ui.ts | **FEAT**: ax_action `pickRegex` — for action:'pick', treats value as regex pattern for locale-aware option selection. First runs listOptions to get all titles, finds first match, then picks by exact title. Reports available options on no match | Phase 5 |
| 975 | mouse.ts | **FEAT**: hover_and_wait `window`+`windowTitle` — target specific window for AX text lookup. Imports resolveWindowTitle. Passes window to buildAXFindScript. Consistent with coverage in other AX tools. Cannot combine window+windowTitle | Phase 5 |
| 976 | system.ts | **FEAT**: wait_for_ui `valueRegex` — treat value as case-insensitive regex instead of exact match. AppleScript skips inline value check (changed `${expectedValue ?` → `${(expectedValue && !valueRegexFlag) ?`), TypeScript polls rawVal against compiled RegExp. regexParseBulk updated for regex value check too | Phase 5 |
| 977 | native-ui.ts | **FEAT**: ax_action `thenType`+`thenTypeSubmit` — after action fires, type text via clipboard paste (Cmd+A+V), optionally press Return. Completes symmetry with ax_click thenType (loop-940). Useful for press-then-rename patterns | Phase 5 |
| 978 | system.ts | **FEAT**: wait_for_ui `optional` — return `{exists:false, timedOutMs, element}` instead of error on timeout. Cannot combine with gone. Adds `exists:true` to normal found result when optional:true for consistent field | Phase 5 |
| 979 | native-ui.ts | **FEAT**: ax_read_table `asMarkdown` — format rows as markdown table string. Uses headers[] for header row, falls back to Col1/Col2/... Handles both plain-array and coord-enriched rows. Includes pagination note when more rows exist | Phase 5 |
| 998 | system.ts | **FEAT**: wait_for_ui `valueContains` — substring value matching using case-insensitive `includes()` in TS + `contains/ignoring case` in AppleScript. Simpler than valueRegex for plain substring checks. Conflict: cannot combine with valueRegex or gone | Phase 5 |
| 999 | native-ui.ts | **FEAT**: ax_click `thenClickText/thenClickExact/thenClickTimeout` — click second AX element by label after primary click. axRetryLoop with 2s default timeout. Returns thenClicked in result. Conflict: cannot combine with hoverOnly | Phase 4 |
| 1000 | native-ui.ts | **FEAT**: ax_action `thenClickText/thenClickExact/thenClickTimeout` — same pattern as ax_click thenClickText. Placed after thenPress block. Returns thenClicked. Conflict: cannot combine with thenType | Phase 4 |
| 1001 | docs | progress.md + MEMORY.md update with loops 997-1000 | Docs |
| 1002 | keyboard.ts | **FEAT**: type_text `fieldRole` — override default 'input' AX role filter for field targeting. e.g. fieldRole:'search' for AXSearchField, fieldRole:'textarea'. effectiveFieldRole = fieldRole ?? 'input' | Phase 5 |
| 1003 | keyboard.ts | **FEAT**: press_key `fieldRole` — same pattern as type_text fieldRole for field lookup in press_key | Phase 5 |
| 1004 | native-ui.ts | **FEAT**: ax_click `verifyChange` — screenshot before/after click, compare pixel hashes (same technique as wait_for_change). Returns {screenChanged:bool}. snapHash fn with 256-sample rolling hash. Adds ~400ms overhead | Phase 4 |
| 1005 | native-ui.ts | **FEAT**: ax_action `verifyChange` — same as ax_click verifyChange but for ax_action. axSnapHash captured before action, compared after. Returns screenChanged:bool | Phase 4 |
| 1006 | native-ui.ts | **FEAT**: ax_click `thenScroll` — scroll N lines at element's screen coords after clicking (CGEvent scroll). Positive=down, negative=up. Returns thenScrolled:N. 80ms settle before+after | Phase 4 |
| 1007 | native-ui.ts | **FEAT**: ax_action `thenScroll` — same as ax_click thenScroll but uses element center from action result lines[5/6]. Moves mouse to element first (cliclick m:) | Phase 4 |
| 1008 | native-ui.ts | **FEAT**: ax_action `stepTo` — for increment/decrement sliders, keep stepping until value matches target. Numeric comparison (>=/<= for inc/dec). Max 200 steps. 30ms delay between. stepScript = singleAction. Conflict: count, trackChange, waitForChange | Phase 4 |
| 1009 | progress.md + MEMORY.md | **DOCS**: update progress.md + MEMORY.md with iterations 998-1008 (thenClickText/thenScroll/stepTo/verifyChange/fieldRole/valueContains) | Docs |
| 1010 | native-ui.ts | **FEAT**: ax_action `readAttr` action — read any named AX attribute (AXURL, AXDocument, AXFilename, etc.) via JXA hit-test at element coords. Returns {element, role, attr, value}. AX error codes mapped to human-readable hints | Phase 5 |
| 1011 | read-ui.ts | **FEAT**: read_ui `minWidth`/`minHeight` — filter out elements below a size threshold. Removes zero-size invisible elements from results | Phase 5 |
| 1012 | native-ui.ts + menu.ts | **FEAT**: confirmText adds `confirmedAt:{cx,cy}` — extracts element center coords from FOUND response (lines[2]/[3]). Updated ax_click, ax_action, and click_menu_item confirmText blocks | Phase 5 |
| 1013 | native-ui.ts | **FEAT**: ax_click `thenPressKeys` — press sequence of named keys after click (['tab','tab','return']). Uses buildPressKeyAS with 80ms delays. Conflict: thenPress | Phase 3 |
| 1014 | native-ui.ts | **FEAT**: ax_action `thenPressKeys` — same as ax_click thenPressKeys but for ax_action. Same conflict validation and execution pattern | Phase 3 |
| 1015 | native-ui.ts | **FEAT**: ax_action `readAll` action — reads ALL AX attributes via JXA hit-test at element coords. Returns {attributes:Record<string,string>} with values truncated to 100 chars. Useful for debugging unknown elements | Phase 5 |
| 1016 | native-ui.ts | **FEAT**: ax_action `getActions` action — lists all AX action names supported by element via AXUIElementCopyActionNames. Returns {actions:string[]} for discovery (e.g. AXPress, AXConfirm, AXShowMenu) | Phase 5 |
| 1017 | native-ui.ts | **FEAT**: ax_read_table `columns` — filter returned cells to specific 0-based column indices. Applied to headers, rows, findRow cells, and markdown output. No AppleScript changes needed — TypeScript post-processing | Phase 5 |

| 1018 | progress.md | **DOCS**: update progress.md with iterations 1009-1017 | Docs |
| 1019 | mouse.ts | **FEAT**: hover_and_wait `thenClickText`+`thenClickExact`+`thenClickTimeout` — after hover+wait, click a different AX element by label. Reduces hover→ax_click pattern to one call | Phase 3 |
| 1020 | system.ts | **FEAT**: wait_for_ui `thenFocus` — set AX focus (AXFocused=true) on found element. JXA hit-test at element center. Returns {focused:bool} in info | Phase 4 |
| 1021 | keyboard.ts | **FEAT**: type_text `preKeys` — press named keys BEFORE typing (after escape/clear/position). Uses buildPressKeyAS with 80ms delays. Imports buildPressKeyAS from native-ui.ts | Phase 3 |
| 1022 | native-ui.ts | **FEAT**: ax_action `valueMode` — 'replace'(default)/'append'/'prepend' for setValue. Reads current value first, combines. Only valid for setValue action | Phase 3 |
| 1023 | native-ui.ts | **FEAT**: ax_action `thenReadAttr` — after action completes, JXA hit-test at element coords reads named AX attribute. Returns {thenReadAttr, thenReadAttrValue} | Phase 5 |
| 1024 | native-ui.ts | **FEAT**: ax_click `thenReadAttr` — after click, JXA hit-test at element coords reads named AX attribute. Returns {thenReadAttr, thenReadAttrValue}. Mirrors ax_action thenReadAttr | Phase 5 |

| 1025 | system.ts | **FEAT**: wait_for_ui `thenReadAttr` — after element found, read named AX attribute via JXA hit-test at center coords. Returns {thenReadAttr, thenReadAttrValue}. Cannot combine with gone | Phase 5 |
| 1026 | system.ts | **FEAT**: wait_for_ui `thenScroll` — scroll N lines at element center after finding it. CGEvent scroll. Returns {thenScrolled:N}. Cannot combine with gone or scrollUntilFound | Phase 4 |
| 1027 | system.ts | **FEAT**: wait_for_ui `thenPressKeys` — press sequence of named keys after element found (found path). Cannot combine with thenPress | Phase 3 |
| 1028 | system.ts | **FEAT**: wait_for_ui `thenPressKeys` in gone path — press key sequence when element disappears | Phase 3 |
| 1029 | system.ts | **FEAT**: wait_for_ui `verifyChange` — screen hash comparison before/after wait condition. Returns screenChanged:bool in both found and gone paths | Phase 4 |

| 1030 | mouse.ts | **FEAT**: hover_and_wait `thenPressKeys` — press sequence of named keys after hovering. Imports buildPressKeyAS. Cannot combine with thenClickText | Phase 3 |
| 1031 | mouse.ts | **FEAT**: hover_and_wait `thenReadAttr` — read named AX attribute from hover position via JXA hit-test. Returns {thenReadAttr, thenReadAttrValue} in result text | Phase 5 |
| 1032 | read-ui.ts | **FEAT**: read_ui `clickResult` — after reading elements, click Nth match (0-based, default 0). Uses cx/cy. Returns {clicked:{text,role,cx,cy}} in output. Cannot combine with countOnly/compact/asTable/collectAll | Phase 3 |
| 1033 | native-ui.ts | **FEAT**: ax_read_table `waitForRows`+`waitForRowsTimeout` — poll until totalRows >= N (default 10s). Re-runs osascript every 500ms. Returns waitedForRowsMs. Useful for lazy-loaded tables (Activity Monitor, etc.) | Phase 4 |
| 1034 | keyboard.ts | **FEAT**: press_key `thenReadAttr` — after keypress, reads named AX attribute from globally focused element via JXA AXFocusedUIElement. Returns pkReadNote in result text. Cannot combine with focusedElement | Phase 5 |
| 1035 | keyboard.ts | **FEAT**: press_key `verifyChange` — screen hash before/after keypress to detect UI changes. Returns screenChanged:bool. Adds ~400ms overhead. Cannot combine with sequence | Phase 4 |
| 1036 | keyboard.ts | **FEAT**: type_text `verifyChange` — screen hash before/after typing to detect UI changes. Cannot combine with fields | Phase 4 |
| 1037 | capture.ts + 3 files | **REFACTOR**: DRY `captureScreenHash` — extract shared helper to capture.ts, replace 4 inline snapHash functions in native-ui.ts/system.ts/keyboard.ts. Net -48 lines | Phase 5 |
| 1038 | scroll.ts | **FEAT**: scroll `verifyChange` — screen hash before/after scroll to detect content changes. Cannot combine with smooth | Phase 4 |
| 1039 | mouse.ts | **FEAT**: click `verifyChange` — screen hash before/after click to detect UI changes. Returns screenChanged:bool | Phase 4 |
| 1040 | applescript.ts | **FEAT**: run_applescript `verifyChange` — screen hash before/after script execution to detect UI changes | Phase 4 |
| 1041 | keyboard.ts | **FEAT**: type_text `thenReadAttr` — read named AX attribute from focused element after typing. Cannot combine with fields or returnValue | Phase 5 |
| 1042 | mouse.ts | **FEAT**: double_click/right_click/triple_click `verifyChange` via extended simpleClickHandler — one additional param added to handler | Phase 4 |
| 1043 | mouse.ts | **FEAT**: drag `verifyChange` — screen hash before/after drag to detect UI changes | Phase 4 |
| 1044 | menu.ts | **FEAT**: click_menu_item `verifyChange` — screen hash before/after menu click to detect UI changes. Only click mode | Phase 4 |
| 1045 | mouse.ts + shell.ts | **FEAT**: hover_and_wait + run_shell `verifyChange` — screen hash before/after to detect UI changes. hover_and_wait: parallelizes getAllDisplayBounds+captureScreenHash. run_shell: cannot combine with background | Phase 4 |
| 1046 | mouse.ts | **FEAT**: move_mouse `verifyChange` — screen hash before/after mouse move to detect hover-triggered UI changes (highlights, tooltips, menu reveals). Parallelized with activateApp+getAllDisplayBounds. Completes verifyChange coverage across all mouse tools | Phase 4 |
| 1047 | native-ui.ts | **FEAT**: ax_click `region:{x,y,width,height}` bounding box filter — click the FIRST element whose center falls inside the rectangle. Complements near (circular radius) with rectangular spatial selection. Supports screenshotCoords. Conflict: near, nearText, scrollUntilFound. region without text requires role | Phase 4 |
| 1048 | native-ui.ts | **FEAT**: ax_action `region:{x,y,width,height}` bounding box filter — same as ax_click region but for actions. Resolves to first matching element within rectangle, then uses standard action flow. Cannot combine with near/nearText/scrollUntilFound | Phase 4 |
| 1049 | system.ts | **FEAT**: wait_for_ui `region:{x,y,width,height}` bounding box filter — wait for first element whose center falls inside the rectangle. Mirrors ax_click/ax_action region: buildAXFindAllScript → filter cx/cy → convert to FOUND format for standard parsing. screenshotCoords:true scales coords. Cannot combine with near/nearText/gone/scrollUntilFound/texts | Phase 4 |
| 1050 | mouse.ts | **FEAT**: hover_and_wait `near:{x,y,radius?}` — disambiguate when multiple elements share same label. Uses buildAXFindAllScript, picks closest match within radius. screenshotCoords scales near coords. Also removed unused outsideCount from wait_for_ui region block | Phase 5 |
| 1051 | mouse.ts | **FIX**: click/double_click/right_click/triple_click `window` param for screenshotCoords — specify which window's bounds to use for screenshot→screen coordinate scaling. Previously always used window 1. simpleClickHandler gains windowIndex param. Fixes accuracy when screenshot was taken of non-frontmost window | Phase 4 |
| 1052 | mouse.ts + scroll.ts | **FIX**: move_mouse/drag/inspect_element/scroll `window` param for screenshotCoords — consistent window index support across all coordinate-based tools. All 8 tools now support window:N for accurate screenshotCoords scaling of non-frontmost windows | Phase 4 |
| 1053 | keyboard.ts | **FIX**: type_text/press_key at-coords screenshotCoords now respects `window` index — `getWindowBounds(app, windowIndexRaw ?? 1)` in at-coord scaling paths. Both batch fields mode and single at mode fixed. Press_key at also fixed | Phase 4 |
| 1054 | mouse.ts + native-ui.ts | **FIX+FEAT**: hover_and_wait exact default changed to substring-by-default (was exact-by-default, inconsistent with ax_click). ax_click `confirmGoneText`/`confirmGoneTextTimeout` — after clicking, poll AX tree until specified text DISAPPEARS. Inverse of confirmText. Returns {confirmGone:bool, confirmGoneAfterMs?:N} | Phase 4+5 |

| 1055 | native-ui.ts | **FEAT**: ax_action `confirmGoneText`/`confirmGoneTextTimeout` — after action, poll AX tree until specified text DISAPPEARS. Inverse of confirmText. Returns {confirmGone:bool, confirmGoneAfterMs?:N}. Symmetric with ax_click confirmGoneText (loop-1054) | Phase 4 |

| 1056 | menu.ts | **FEAT**: click_menu_item `confirmGoneText`/`confirmGoneTextTimeout` — after clicking, poll AX tree until text DISAPPEARS. Completes confirmGoneText triad (ax_click/ax_action/click_menu_item) | Phase 4 |
| 1057 | system.ts | **FEAT**: wait_for_ui `confirmText`/`confirmGoneText` — after element found, poll for DIFFERENT text to APPEAR or DISAPPEAR. Completes post-condition verification pattern across all 4 major AX tools | Phase 4 |

| 1058 | mouse.ts | **FEAT**: hover_and_wait `confirmText`/`confirmGoneText` — after hovering, poll for DIFFERENT text to APPEAR or DISAPPEAR. Completes confirmText/confirmGoneText coverage: all 5 major interaction tools now support both params | Phase 4 |
| 1059 | system.ts | **FEAT**: wait_for_ui `minCount`/`maxCount` — wait until at least N (or no more than N) elements match. Uses buildAXFindAllScript to count matches per poll cycle. Returns {matchCount, minCount?, maxCount?}. Useful for list-load and batch-delete verification | Phase 4 |
| 1060 | keyboard.ts | **FEAT**: type_text `confirmText`/`confirmGoneText` — after typing, poll AX tree until text APPEARS or DISAPPEARS. Completes confirmText/confirmGoneText coverage across all 6 major interaction tools (ax_click, ax_action, click_menu_item, wait_for_ui, hover_and_wait, type_text) | Phase 4 |
| 1061 | keyboard.ts | **FEAT**: press_key `confirmText`/`confirmGoneText` — after pressing a key, poll AX tree until text APPEARS or DISAPPEARS. Completes confirmText/confirmGoneText coverage across all 7 major interaction tools (+ press_key). Useful for: Enter→wait for 'Success', Escape→wait for dialog to dismiss, Delete→wait for item to vanish | Phase 4 |
| 1062 | ax-helpers.ts + 5 files | **REFACTOR**: Extract shared `pollAXConfirmText`/`pollAXConfirmGoneText` helpers to ax-helpers.ts. Eliminates ~140 lines of duplicated polling code across native-ui.ts, menu.ts, system.ts, mouse.ts, keyboard.ts. Helpers include window/group scoping + confirmedText/confirmedAt extraction | Phase 5 |
| 1063 | scroll.ts | **FEAT**: scroll `confirmText`/`confirmGoneText` — after scrolling, poll AX tree until text APPEARS or DISAPPEARS. Completes confirmText/confirmGoneText coverage across all 8 major action tools. Useful for native apps (Finder sidebar, Notes, etc.) — not for web pages | Phase 4 |
| 1064 | mouse.ts | **FEAT**: click (coordinate-based) `confirmText`/`confirmGoneText` — after clicking at coordinates, poll AX tree until text APPEARS or DISAPPEARS. Crucial for screen_parse+click workflows where coordinates come from OmniParser output | Phase 4 |
| 1065 | mouse.ts | **FEAT**: double_click/right_click/triple_click `confirmText`/`confirmGoneText` — added to simpleClickHandler and all 3 click variants. Completes confirmText/confirmGoneText across ALL click tools. right_click+confirmText is especially useful to verify context menu appeared | Phase 4 |
| 1066 | mouse.ts | **FEAT**: drag `confirmText`/`confirmGoneText` — after drag (file move, slider, window resize), poll AX tree until text APPEARS/DISAPPEARS. Completes confirmText/confirmGoneText coverage across ALL major action tools | Phase 4 |
| 1067 | management.ts | **IMPROVE**: navigate_system_pref `verify`/`verifyTimeout` — after navigating, poll AX tree until verify text APPEARS to confirm section loaded. Better timing (1000ms cold-start vs 800ms). Returns {navigated, section, verify:{verified, verifiedAfterMs?}} | Phase 5 |
| 1068 | ax-helpers.ts | **OPTIMIZE**: pollAXConfirmText/pollAXConfirmGoneText — quick first check at 50ms (then normal 300ms interval). Reduces latency for fast UI responses without adding overhead for slow ones. Min(50ms, pollInterval) for custom intervals | Phase 5 |

| 1069 | management.ts + system.ts | **FIX**: remove duplicate navigate_system_pref; merge verify/verifyTimeout into comprehensive system.ts version (frontmost detection, AX best-match, cliclick, subsection/OmniParser). Net -51 lines |
| 1070 | applescript.ts | **FEAT**: run_applescript `confirmText`/`confirmGoneText` — after script completes, poll AX tree until text APPEARS or DISAPPEARS. Completes confirmText/confirmGoneText coverage across ALL major interaction tools (AppleScript can trigger any UI change) |
| 1071 | shell.ts | **FEAT**: run_shell `confirmText`/`confirmGoneText` — after command completes, poll AX tree until text APPEARS or DISAPPEARS. confirmApp targets specific app's AX tree. Completes confirmText/confirmGoneText across all shell+script tools |
| 1072 | dialog.ts | **NEW TOOL**: `navigate_file_dialog` — navigate macOS file open/save dialogs to a path. Cmd+Shift+G → type path via clipboard → Return. Optional filename param for Save dialogs. Fills genuine gap: no tool previously handled file picker navigation |
| 1073 | wait.ts | **FEAT**: wait_for_change `screenshotCoords` param — scale region coordinates from screenshot pixels to screen pixels via getAllDisplayBounds+getScreenshotScale. Conflict validations: screenshotCoords without region, screenshotCoords+app. Completes screenshotCoords coverage across all coordinate-accepting monitoring tools |
| 1074 | dialog.ts | **IMPROVE**: navigate_file_dialog `submit` param — press Return after navigating to confirm the main Save/Open dialog button. Complete workflow: path+filename+submit:true does directory navigation + filename entry + dialog confirm in one call |
| 1075 | native-ui.ts | **FIX**: ax_action stepTo overshoot bug — added pre-check (ensureValue pattern) that reads current value BEFORE any action and returns `{alreadyAtTarget:true,stepsUsed:0}` if already at/past target. Previous code had dead `alreadyAtTarget` check reading from `lines[11]` which was never populated (readBeforeAction only set for trackChange, which conflicts with stepTo). Cleaned up the dead code in the stepTo loop. |
| 1076 | dialog.ts | **FEAT**: dismiss_sheet + navigate_file_dialog `confirmText`/`confirmGoneText` — after dismissing a dialog or navigating a file dialog, poll AX tree until text APPEARS or DISAPPEARS. Completes confirmText coverage for all dialog tools. Useful: dismiss save dialog → wait for "Saved" indicator; navigate file dialog → confirm directory name appears. |
| 1077 | shell.ts | **FEAT**: run_shell `outputFilter` param — filter stdout lines by case-insensitive regex. E.g. `outputFilter:'python'` filters `ps aux` to only Python processes. `filterStderr:true` also filters stderr. Applied after tail, before truncation. Useful for verbose commands where you only care about specific lines. |
| 1078 | shell.ts | **FEAT**: run_shell `head` param — return first N lines of stdout (symmetric with tail). Shows "N lines omitted" message. Conflict validation: cannot combine with tail. Applied before outputFilter. Useful for commands with header rows (df, ps) or long lists where top entries matter. |
| 1079 | native-ui.ts | **FEAT**: ax_read_table `confirmText`/`confirmGoneText` — after clickRow/doubleClickRow/rightClickRow, poll AX tree until text APPEARS or DISAPPEARS. Requires a click action (validation error otherwise). Useful: find row, click it, wait for detail panel to update. Completes confirmText coverage for all table/list interaction tools. |
| 1080 | applescript.ts | **FEAT**: run_applescript `retries` param — retry on error up to N times (2s delay). Useful for transient AppleScript failures: app not ready, timing-dependent UI. Max 10 retries. Symmetric with run_shell retries. |
| 1081 | native-ui.ts | **FEAT**: ax_click + ax_action `confirmApp` param — the app to poll AX tree in for confirmText/confirmGoneText. Defaults to same app as click/action target. Use when interaction in one app triggers UI change in a different app. Completes confirmApp coverage for native AX interaction tools (run_shell + run_applescript already had it). |
| 1082 | menu.ts | **FEAT**: click_menu_item `confirmApp` param — app to poll AX tree in for confirmText/confirmGoneText. Completes confirmApp coverage for all tools with confirmText (ax_click, ax_action, click_menu_item, run_shell, run_applescript). |
| 1083 | clipboard.ts | **FEAT**: get_clipboard `waitForChange` — poll clipboard every 300ms until content changes, then return new text. Eliminates wait()+get_clipboard() pattern after Cmd+C. waitForChangeTimeout controls max wait (default 5s). Only for format:'text'. |
| 1084 | system.ts + management.ts | **FEAT**: open_spotlight + focus_window `confirmText`/`confirmGoneText` — after spotlight launch or window focus, poll AX tree until text appears/disappears. open_spotlight also has confirmApp. Completes confirmText coverage for all window/app management tools. |
| 1085 | shell.ts | **FEAT**: run_shell `parseJSON` — automatically parse stdout as JSON and return pretty-printed result. On parse failure returns raw stdout with error note. Useful for jq, system_profiler -json, npm ls --json, etc. |
| 1086 | shell.ts | **FIX**: run_shell `cwd` tilde expansion — Node spawn() does not expand `~` in cwd. '~/path' now correctly resolves to $HOME/path. Also fixes background mode spawn. Was a silent bug (process would fail to start with "no such file"). |
| 1087 | management.ts | **FIX**: open_app `path` tilde expansion — execFile does not expand `~` in args. '~/Documents/file.txt' would fail. Added manual tilde expansion for path param. |
| 1088 | mouse.ts + keyboard.ts + scroll.ts | **FEAT**: `confirmApp` param for click, double_click, right_click, triple_click, drag, type_text, press_key, scroll — poll a DIFFERENT app's AX tree for confirmText/confirmGoneText. Previously polled the same app as action target. Enables cross-app confirmation: drag file→confirm receipt in destination app, type search→confirm results in separate panel, click overlay→confirm change in background app. Completes confirmApp coverage across all major action tools. |
| 1089 | native-ui.ts | **FEAT**: ax_drag `confirmText`/`confirmGoneText`/`confirmApp` + ax_read_table `confirmApp` — after AX element drag, poll for text APPEARS/DISAPPEARS. ax_read_table confirmApp allows polling a different app's AX tree. Completes confirmText/confirmApp coverage across all AX interaction tools. |
| 1090 | mouse.ts + dialog.ts + management.ts | **FEAT**: `confirmApp` for hover_and_wait, navigate_file_dialog, focus_window. Completes the confirmApp sweep across ALL tools with confirmText/confirmGoneText — every tool now supports cross-app AX polling. |
| 1091 | keyboard.ts | **FIX**: type_text `confirmText`/`confirmGoneText` now works with `fields` batch mode — fires after all fields filled. Removes the restriction that prevented combining confirmText with fields[]. Updated descriptions. |
| 1092 | management.ts | **FEAT**: open_app `confirmGoneText`/`confirmApp` — wait for loading indicator to DISAPPEAR after launch. Completes the picture: open_app had `waitForElement` (appear) but not `confirmGoneText` (disappear). Default 5s timeout for startup. |

## Current Iteration: 1092

## Key Lessons

### Coordinate System
- Screen = logical pixels (1728x952). Screenshots default 1280px wide, scale = 0.741x
- **Use `screenshotCoords:true` + `app:` for window screenshots** — auto-scales with formula `screen_x = win.x + ss_x × (win.width/1280)`. No manual math needed! Works in click, double_click, right_click, triple_click, move_mouse, drag, hover_and_wait, inspect_element, scroll, type_text at, press_key at, ax_click near, ax_action near, wait_for_ui near, read_ui bounds/near
- Without `app:`, `screenshotCoords:true` uses global display scale (good for full-screen shots)
- CSS px = logical px — no DPR multiplication needed
- viewport formula: viewport_left = window_right - innerWidth; viewport_top = window_bottom - innerHeight

### Safari / AppleScript
- safari_js needs Safari > Develop > Developer Settings... > Allow JavaScript from Apple Events (Sonoma+)
- NEVER use `result` as var name inside `tell application "Safari"` — shadows Safari property
- `integer & ","` creates LIST not string — use `(integer as string) & ","`
- `do JavaScript` returns expression value — `return` is SyntaxError at top level
- Safari sheets block ALL clicks — use dismiss_sheet or AppleScript to dismiss
- `\s` in template literals consumed as `s` — ALWAYS use `\\s` for regex in backtick strings
- `textContent` includes display:none + script text; `innerText` excludes both — prefer innerText
- Safari `innerText` includes scripts on non-body elements (quirk) — strip script/style first
- JS alert() blocks AppleScript `do JavaScript` — dismiss with press_key(return) or screen click
- Safari context menus block `set URL` — press Escape to dismiss and unblock

### Native App Interaction
- Native clicks need frontmost app — always activate before screen interaction
- Locked screen: native tools fail, JS-based Safari tools still work
- Finder: Return = rename mode (selects base name only), Cmd+O to open
- macOS non-breaking hyphen in "Wi-Fi" (U+2011) — search "Wi" not "Wi-Fi"
- SwiftUI toggles (System Settings) don't expose as AXCheckBox — use screenshot coords
- System Settings General sub-items have NO AX labels — use screenshot/screen_parse

### Tool Patterns
- wait+screenshot chaining = 1 call instead of 3 (act + wait + screenshot)
- scroll_page for web pages; scroll(coords inside div) for custom containers
- jsClick:true needed for SPA navigation (GitHub Turbo, jQuery delegated handlers)
- fill_form(submit:true) uses requestSubmit() — direct call, not deferred
- click_text picks most specific element (shortest text, interactive preferred)
- For jQuery sites, use click_element on submit button instead of fill_form(submit:true)
- MCP server process must be restarted after rebuild to pick up new code

## Phase Completion Status

- Phase A (Tool Verification): COMPLETE
- Phase B (Real Workflows): COMPLETE
- Phase C (Improve Based on Usage): COMPLETE
- Phase D (Advanced): COMPLETE
- Phase 4-5 (Resilience + Polish): ACTIVE (iteration 748)

## Iterations 734-738

### Iteration 734
- **Task**: Add try/catch error handling to Safari JS code in page_snapshot, get_page_info, scroll_page
- **Result**: Wrapped JS expressions in try/catch blocks to return error messages instead of crashing
- **Commit**: `[loop-734] fix: add try/catch error handling to page_snapshot, get_page_info, scroll_page JS code`

### Iteration 735
- **Task**: Optimize ax_click scrollToVisible to use single AX walk instead of 3 separate osascript calls
- **Result**: Combined find + scroll + re-read coords into one AppleScript execution
- **Commit**: `[loop-735] perf: ax_click scrollToVisible in single AX walk instead of 3`

### Iteration 736
- **Task**: Add screenshot to error paths in menu.ts/dialog.ts, fix async Promise anti-pattern
- **Result**: Error paths now include screenshots when requested; fixed Promise.resolve(undefined) pattern
- **Commit**: `[loop-736] fix: add screenshot to error paths in menu.ts/dialog.ts, fix async Promise anti-pattern`

### Iteration 737
- **Task**: Parallelize fill_form error paths, improve wait_for_element minCount diagnostic
- **Result**: fill_form error paths now run getCurrentPageUrl() and screenshot in parallel; wait_for_element minCount timeout shows actual count found
- **Commit**: `[loop-737] perf: parallelize fill_form error paths, improve wait_for_element minCount diagnostic`

### Iteration 738
- **Task**: Fix ax_action pick mode bug with regex text resolution
- **Result**: pickScript used original `text` and `exact` instead of resolved `searchText` and `useExact` when regex mode was active. Fixed to use correct resolved variables.
- **Commit**: `[loop-738] fix: ax_action pick mode uses resolved searchText/useExact for regex compatibility`

### Iteration 739
- **Task**: Fix close_window save dialog info format — was appended as text, now included in JSON
- **Result**: Save dialog info now part of structured JSON output instead of appended string
- **Commit**: `[loop-739] fix: close_window save dialog info now in JSON instead of appended text`

### Iteration 740
- **Task**: Systematic codebase audit — wrap last unwrapped JSON.parse in inspect_element
- **Result**: Found one unwrapped JSON.parse in mouse.ts:512 (inspect_element tool). All other ~20 JSON.parse calls were already in try-catch. JXA output could be malformed, causing unhandled exception. Wrapped with descriptive error message.
- **Commit**: `[loop-740] fix: wrap JSON.parse in inspect_element with try-catch for crash safety`

### Iteration 741
- **Task**: Phase 1 improvement — Annotate screen_parse elements with nearby AX labels; fix unwrapped JSON.parse in clipboard.ts
- **Approach**: Added `queryAXElementsWithPositions` helper to screenshot.ts that queries AX tree for labeled elements in a screen region. Added `axAnnotate:true` param to screen_parse tool that cross-references OmniParser visual elements with AX API labels (within 60px radius). Adds `axLabel` field to matching elements. Text filter now also searches `axLabel`. Also wrapped 4 unwrapped JSON.parse calls in clipboard.ts with try-catch for crash safety.
- **Result**: screen_parse can now bridge visual detection (OmniParser) with native AX metadata. Clipboard tool protected from malformed JSON.
- **Commits**: `[loop-741] feat: screen_parse axAnnotate param`, `[loop-741] fix: wrap 4 unwrapped JSON.parse calls in clipboard.ts`

### Iteration 742
- **Task**: Fix scroll output message for horizontal-only scrolling
- **Result**: Scroll output no longer shows misleading "down 0 lines" when only horizontal scroll was performed. Parts array is built conditionally: only add vertical desc if amount≠0, only add horizontal desc if hAmount≠0.
- **Commit**: `[loop-742] fix: scroll output message handles horizontal-only scrolling without misleading "down 0 lines"`

### Iteration 743
- **Task**: Add center coordinates (cx/cy) to inspect_element output
- **Approach**: After Position and Size are post-processed from JXA string format to `{x,y}` and `{width,height}`, compute `cx = Position.x + Size.width/2` and `cy = Position.y + Size.height/2`. Add to parsed output.
- **Result**: `inspect_element` now returns `cx` and `cy` alongside `Position` and `Size`, making it directly usable for `click()` without manual computation. Consistent with `read_ui` element format. Updated description to mention cx/cy.
- **Commit**: `[loop-743] feat: inspect_element adds cx/cy center coordinates to output`

### Iteration 744
- **Task**: Add `waitEnabled` to `ax_action` — mirrors ax_click capability
- **Approach**: Before performing the action (for press/confirm/showMenu/increment/decrement/setValue/focus), run a mode:"click" find script to check enabled state. If disabled and waitEnabled is set, retry every 500ms until enabled or timeout. Once enabled, proceed with action script normally.
- **Result**: `ax_action` now supports `waitEnabled` param, enabling workflows where a button becomes pressable after form completion or loading. Skip for pick/getValue/scrollToVisible (not action-performing operations).
- **Commit**: `[loop-744] feat: ax_action adds waitEnabled param — retry until enabled before action`

### Iteration 745
- **Task**: Fix read_ui disabled flag detection + document missing roles in ax_click/ax_action
- **Approach**: (1) Fixed `parts.includes("D")` bug in read-ui.ts — this incorrectly marked elements as disabled whenever ANY field in the tab-delimited line was "D" (e.g., a button titled "D"). Fixed by computing specific expected index: `coordStart + (parts.length >= coordStart + 4 ? 4 : 0)`. (2) Updated role description in ax_click and ax_action to include 'link', 'progress', 'disclosure' which were already supported by axRoleMap but undocumented.
- **Result**: Elements whose text is literally "D" no longer get falsely marked as disabled. Role filter docs are complete.
- **Commit**: `[loop-745] fix: read_ui disabled flag checks position not includes + document link/progress/disclosure roles`

### Iteration 746
- **Task**: Add AXTab support to ax_click, ax_action, and read_ui
- **Problem**: AXTab elements (tabs in tabbed interfaces — Finder prefs, app preferences, System Settings tabs, etc.) were completely invisible. axTextExtractAS didn't handle AXTab, so tab elements were skipped (elText=""), making it impossible to find/click tabs by name.
- **Fix**: (1) Added AXTab handling to axTextExtractAS in ax-helpers.ts (title→description fallback). (2) Added `tab: ["AXTab"]` to axRoleMap. (3) Added AXTab handling to read_ui AppleScript (code "A") with selected state (value=1/0). (4) Updated roleMap A→"tab", added "tab" to interactiveOnly. (5) Updated role descriptions in read_ui and ax_click/ax_action.
- **Commit**: `[loop-746] feat: add AXTab support to ax_click, ax_action, and read_ui`

### Iteration 747
- **Task**: Fix follow-on gaps from AXTab support — wait_for_ui role enum + screen_parse axAnnotate
- **Problem**: wait_for_ui used a strict `z.enum()` for role that didn't include "tab". screen_parse's `queryAXElementsWithPositions` (for axAnnotate) had its own inline role-extraction script that also didn't handle AXTab.
- **Fix**: Added "tab" to wait_for_ui role enum. Added AXTab handling to queryAXElementsWithPositions in screenshot.ts.
- **Commit**: `[loop-747] fix: add 'tab' to wait_for_ui role enum, add AXTab to screen_parse axAnnotate script`

### Iteration 748
- **Task**: Fix read_ui focusedOnly returning wrong text for AXTab/AXButton/AXCheckBox
- **Problem**: focusedOnly extracted text using value→title→description order. For AXTab, AXButton, AXCheckBox, the `value` is 0/1 (selected/checked), not the label. A focused tab "General" would return text "1" instead of "General".
- **Fix**: Use shared `axTextExtractAS` (role-aware text extraction) in focusedOnly path. Add `set el to focEl` so axTextExtractAS can reference `el`. Keep title/description fallbacks for roles not covered by axTextExtractAS (AXScrollArea, AXCell, etc.).
- **Commit**: `[loop-748] fix: read_ui focusedOnly uses role-aware text extraction via axTextExtractAS`

### Iteration 760
- **Task**: Fix read_ui main scan focusInfo showing "1"/"0" for focused tabs/checkboxes
- **Problem**: Header focusInfo detection in main scan used `title → value → description` fallback order. For AXTab/AXCheckBox/AXRadioButton/AXDisclosureTriangle, `value` is binary 0/1 (state), not text label. Same bug had already been fixed for focusedOnly path in iteration 748.
- **Fix**: Added role-specific guard in AppleScript to skip value fallback for binary-state roles in the main scan header detection block.
- **Commit**: `[loop-760] fix: read_ui header focusInfo skips value for AXCheckBox/AXRadioButton/AXDisclosureTriangle/AXTab`

### Iteration 761
- **Task**: Fix read_ui focusedOnly silently ignoring windowRelative
- **Problem**: The focusedOnly path returns early before the windowRelative coordinate adjustment block runs (at bottom of function). So focusedOnly+windowRelative always returned screen-absolute coordinates.
- **Fix**: Added getWindowBounds call in parallel with afterAction in focusedOnly return path, then applied window offset subtraction to x, y and recalculated cx, cy.
- **Commit**: `[loop-761] fix: read_ui focusedOnly now applies windowRelative coordinate adjustment`

### Iteration 762
- **Task**: Fix press_key sequence path silently ignoring focusedElement param
- **Problem**: The sequence path (lines 413-448) handled clipboard but not focusedElement. The single-key path correctly parallelizes clipboard+focusedElement+afterAction, but sequence path did not. Calling press_key(sequence:[...], focusedElement:true) would silently return without the focused element info.
- **Fix**: Replaced sequential clipboard-then-afterAction with parallel Promise.all([seqClipPromise, seqFePromise, afterAction]) — same pattern as single-key path. Added focusStr to output string.
- **Commit**: `[loop-762] fix: press_key sequence path now supports focusedElement param`

### Iteration 763
- **Task**: Fix ax_action pick mode error path missing screenshot
- **Problem**: ax_action pick mode uses showR.error directly when the initial AXShowMenu fails, bypassing `axErrorWithScreenshot`. All other error paths in ax_click and ax_action use `axErrorWithScreenshot(r, screenshot)` to include screenshot in errors. Pick mode was inconsistent.
- **Fix**: Changed `return showR.error` to `return axErrorWithScreenshot(showR, screenshot)` in pick mode error path.
- **Commit**: `[loop-763] fix: ax_action pick mode showMenu error uses axErrorWithScreenshot for consistent screenshot behavior`

### Iteration 767
- **Task**: Parallelize get_selected_text clipboard fallback
- **Problem**: Clipboard fallback path in get_selected_text ran pbpaste (with 100ms settle wait) then screenshot sequentially. Both are independent read-only operations.
- **Fix**: Moved the 100ms wait+pbpaste into a promise, then `Promise.all` with afterAction — saves ~100ms+screenshot overlap time.
- **Commit**: `[loop-767] perf: parallelize get_selected_text clipboard fallback — pbpaste+screenshot concurrent`

### Iteration 766
- **Task**: Parallelize hover_and_wait axHitTest + screenshot
- **Problem**: hover_and_wait ran axHitTest sequentially then took screenshot. Both are independent read-only operations after hover.
- **Fix**: Wrapped both in `Promise.all` — same pattern as click hitTest fix.
- **Commit**: `[loop-766] perf: parallelize hover_and_wait axHitTest + screenshot`

### Iteration 765
- **Task**: Parallelize click hitTest with afterAction
- **Problem**: `click` with `hitTest: true` ran the AX hit-test query sequentially after `afterAction` (wait+screenshot). This was unnecessary since both are read-only post-click operations. Roughly 200-400ms extra latency when using `hitTest: true, screenshot: true`.
- **Fix**: Wrapped `afterAction` and `axHitTest` in `Promise.all` — same pattern used elsewhere in the codebase (open_app, get_frontmost_app, etc.).
- **Commit**: `[loop-765] perf: parallelize click hitTest + afterAction — concurrent AX query + screenshot`

### Iteration 764
- **Task**: Fix wait_for_ui expectedValue double-increment bug
- **Problem**: When `expectedValue` was set and the element at `targetIdx` had the wrong value, `matchIdx` was incremented twice: once inside `if checkVal is not expectedValue then set matchIdx to matchIdx + 1`, and once by the outer `set matchIdx to matchIdx + 1`. This caused matchIdx to jump by 2, skipping the next potential text match entirely. Net effect: if two elements match text and the first has wrong value but the second has right value, it'd never be found.
- **Fix**: Removed the inner increment and flipped the condition from `if checkVal is not expectedValue then ... else [return]` to `if checkVal is expectedValue then [return]`. The outer increment now handles all cases correctly.
- **Commit**: `[loop-764] fix: wait_for_ui expectedValue double-increment — matchIdx jumped by 2 when target had wrong value, skipping next element`

### Iteration 768
- **Task**: Parallelize screen_parse axAnnotate AX query with OmniParser request
- **Problem**: When `axAnnotate: true`, the AX accessibility query (`queryAXElementsWithPositions`) ran sequentially AFTER the OmniParser request completed. OmniParser takes ~9s; AX query takes ~1-2s. Since both are independent (AX query only needs regionX/Y/W/H which are computable before OmniParser returns), they were wasting up to 2s of avoidable latency.
- **Fix**: Moved `regionX/Y/W/H` computation to before the OmniParser call (they only depend on `displayBounds` and `hasRegion/x/y/width/height`, available earlier). Then wrapped `omniParserRequest` and `queryAXElementsWithPositions` in `Promise.all` so both run concurrently. Changed `if (axAnnotate) { const axEls = await ... }` to use the pre-resolved `axEls` from Promise.all.
- **Commit**: `[loop-768] perf: screen_parse axAnnotate AX query now runs parallel with OmniParser request — saves ~1-2s per call`

### Iteration 769
- **Task**: Parallelize wait_for_ui notify+afterAction in found/gone/timeout paths
- **Problem**: In all three exit paths of wait_for_ui (element found, element gone, timeout), the `notify` osascript call (sends a macOS notification) ran sequentially before `afterAction` (screenshot). Both are independent read-only post-detection operations.
- **Fix**: Wrapped `notify` execCommand + `afterAction` in `Promise.all` in all three paths. When both `notify: true` and `screenshot: true` are used, saves ~100-200ms per call. Pattern: `const [, extra] = await Promise.all([notifyPromise, afterAction(...)])`.
- **Commit**: `[loop-769] perf: wait_for_ui parallelize notify+afterAction in found/gone/timeout paths — saves ~100-200ms when notify+screenshot both used`

### Iteration 880
- **Task**: Fix screenshot+screen_parse display+region silent failure
- **Problem**: `display + x/y/width/height` was silently ignored in both `screenshot` and `screen_parse` tools (display was dropped when region params were present). This was inconsistent with `app + display` and `app + region` which both already errorResult. The documentation said "Ignored if region params are set" but there was no warning to the user.
- **Fix**: Added `if (display && x !== undefined)` → `errorResult(...)` in both screenshot and screen_parse handlers. Message explains that region coordinates are already in absolute screen space (spanning all displays) so display is redundant and conflicting.
- **Commit**: `[loop-880] fix: screenshot+screen_parse display+region silently ignored display — now errors (consistent with app+display and app+region validation)`

### Iteration 877
- **Task**: Fix screenshot + screen_parse app+region silent failure  
- **Problem**: When `x/y/width/height` region provided WITH `app`, the `app` param was silently ignored. The check `if (app && x === undefined)` only activates when x is NOT set. If x IS set, app is dropped without warning.
- **Fix**: Added `if (app && x !== undefined) → errorResult(...)` after the `app && display` check in both `screenshot` and `screen_parse` handlers.
- **Commit**: `[loop-877] fix: screenshot+screen_parse app+region silent failure`

### Iteration 878
- **Task**: Fix safari_js iframe+await silent failure  
- **Problem**: When `iframe` param was set and code contained top-level `await`, `hasAwait` was forced false (`const hasAwait = !iframe && ...`). Async handling was silently skipped, causing confusing runtime behavior.
- **Fix**: Added early validation: `if (iframe && scanTopLevel(trimmed, (_ch, i, s) => !!s.slice(i).match(/^await[\s(]/))) → errorResult(...)`.
- **Commit**: `[loop-878] fix: safari_js iframe+await silently skipped async`

### Iteration 879
- **Task**: Fix get_page_text text without selector; get_element_attr all+index silent failures  
- **Problem 1**: `get_page_text` with `text` filter but no `selector` silently ignored `text`, returning all body text.
- **Problem 2**: `get_element_attr` with `all:true` + `index` silently ignored `index` — `all` branch ran first.
- **Fix**: Added errorResult for both cases with clear explanations of what params work together.
- **Commit**: `[loop-879] fix: get_page_text text without selector silently ignored; get_element_attr all+index silently ignored index`

### Iteration 881
- **Task**: Fix scroll tool toTop/toBottom + amount/pages and toLeft/toRight + horizontalAmount silent failures
- **Problem**: `toTop/toBottom` silently overrides `amount`/`pages` when both are provided (documented as "overrides" but still contradictory). Same for `toLeft/toRight + horizontalAmount`. Users who provide both intend different things and get silently incorrect behavior.
- **Fix**: Added validation for `(toTop || toBottom) + amount`, `(toTop || toBottom) + pages`, and `(toLeft || toRight) + horizontalAmount` — all now errorResult with clear explanation.
- **Commit**: `[loop-881] fix: scroll toTop/toBottom+amount/pages and toLeft/toRight+horizontalAmount silently ignored — now errors`

### Iteration 924
- **Task**: ax_click autoRetry — detect click misses on binary-state elements
- **Approach**: Added `autoRetry: boolean` param to ax_click. After clicking a binary-state element (AXCheckBox, AXRadioButton, AXDisclosureTriangle, AXTab), reads element value via JXA hit-test before and after. If pre === post (state unchanged = click missed), re-finds element with fresh AX lookup and retries once.
- **Result**: Build succeeded. Transparent automatic retry for elements that may have moved or be slow to respond.
- **Commit**: `[loop-924] feat: ax_click autoRetry — pre+post state comparison for binary-state elements, re-finds and retries if click missed`

### Iteration 925
- **Task**: hover_and_wait `text` + `app` — AX element lookup by label
- **Approach**: Added `text`, `role`, `exact`, `timeout` params to hover_and_wait. When `text` + `app` provided, uses buildAXFindScript to find element center coords via AX tree, then hovers at those coords. Eliminates need to know coordinates when hovering over labeled elements.
- **Result**: Build succeeded. `hover_and_wait(text: 'File', app: 'TextEdit')` would find the File menu and hover over it to reveal its tooltip/state.
- **Commit**: `[loop-925] feat: hover_and_wait text+app params — AX element lookup by label before hover`

### Iteration 926
- **Task**: ax_click `nearText` param — anchor element lookup for proximity-based clicking
- **Approach**: Added `nearText: string` + `nearTextExact: boolean` to ax_click. When `nearText` provided, first finds that anchor element via AX tree to get its (cx, cy), then uses those coords as the `near` anchor for the main text search. Eliminates two-step read_ui+near pattern.
- **Example**: `ax_click(text:'Delete', nearText:'My Document', app:'Finder')` — clicks Delete button next to "My Document" without knowing coords.
- **Result**: Build succeeded. Added validations: nearText+near conflict, nearText+index, nearText+scrollToVisible, nearText+waitEnabled.
- **Commit**: `[loop-926] feat: ax_click nearText param — anchor element text lookup for proximity-based clicking`

### Iteration 927
- **Task**: ax_action `nearText` param — consistent with ax_click nearText
- **Approach**: Added `nearText` + `nearTextExact` to ax_action, same pattern as ax_click loop-926. Also updated description. Validates nearText+near conflict.
- **Result**: Build succeeded.
- **Commit**: `[loop-927] feat: ax_action nearText param — matches ax_click pattern for anchor-element proximity`

### Iteration 928
- **Task**: Update MEMORY.md with loops 924-927 new features
- **Changes**: Updated tools count (71), ax_click description (autoRetry, nearText, fallbackToScreenParse), ax_action description (nearText), hover_and_wait (text+app), wait_for_change
- **Commit**: `[loop-928] docs: update MEMORY.md with loops 924-927 features`

### Iteration 929
- **Task**: wait_for_ui `thenClickText` param — click different element after wait condition met
- **Approach**: Added `thenClickText` + `thenClickExact` to wait_for_ui. After element found OR gone, clicks a different element by AX text. Useful for "wait for loading to finish, then click Next" workflows. Added buildAXFindScript + axRetryLoop imports to system.ts.
- **Example**: `wait_for_ui(text:'Loading...', gone:true, thenClickText:'Continue', app:'App')` — waits for loading indicator to disappear, then clicks Continue.
- **Result**: Build succeeded. Applied to both found and gone paths.
- **Commit**: `[loop-929] feat: wait_for_ui thenClickText — click different element after wait condition met`

### Iteration 944
- **Task**: ax_action trackChange — read before/after value to confirm change
- **Approach**: Added `readBeforeAction` flag to `buildAXFindScript`. When set, reads element value before running the action and appends it as lines[11] of OK output. Added `trackChange` param to ax_action: reads beforeVal, runs action, reads afterVal, returns `{beforeValue, afterValue, changed}`. Added `parseAXVal` helper for typed conversion (checkbox→bool, slider/stepper→number, text→string).
- **Result**: Build succeeded. ax_action can now confirm whether an action actually changed state.
- **Commit**: `[loop-944] feat: ax_action trackChange — read before/after value to confirm change`

### Iteration 945
- **Task**: ax_action waitForChange — poll element value until it changes
- **Approach**: Added `waitForChange: number` (ms) param to ax_action. When set, runs a polling loop every 200ms after the action, comparing current value against beforeVal. Stops when value differs or timeout reached. Returns `{waitForChange:{changed, newValue?, waitedMs}}`. `effectiveTrackChange = trackChange || waitForChange !== undefined` handles both cases.
- **Result**: Build succeeded. Enables workflows where an action triggers async state change (e.g., toggle that takes time to update).
- **Commit**: `[loop-945] feat: ax_action waitForChange — poll element value until it changes`

### Iteration 946
- **Task**: type_text fields per-field submit/escape
- **Approach**: Added `submit` and `escape` params to each entry in the `fields` array. In the typing loop, after each field's text is typed: if `escape` → press Escape, if `submit` → press Return (key code 36 via osascript), else if `tab || f.tab` → press Tab. Mutually exclusive. Result suffix shows "(submitted)"/"(escaped)".
- **Result**: Build succeeded. Enables filling out forms where some fields need Return and others need Tab or Escape.
- **Commit**: `[loop-946] feat: type_text fields per-field submit/escape + MEMORY.md update`

### Iteration 947
- **Task**: Fix ax_action setValue result — intended vs readback ambiguity
- **Problem**: For `action:'setValue'`, result used `...(isSetValue ? { value } : {})` before `...resultValue`. Since `resultValue` also sets `value` (the readback from the element after setValue), the JS spread override meant readback always won, but the field was still named `value` — ambiguous whether it's intended or actual.
- **Fix**: Changed to `intended` for the setValue input, kept `value` for readback, added `verified: newVal === value` boolean.
- **Result**: Build succeeded. Now result clearly shows what was set, what was read back, and whether they match.
- **Commit**: `[loop-947] fix: ax_action setValue result shows intended+value+verified`

### Iteration 948
- **Task**: ax_action ACTION_ERROR AX error code hints
- **Approach**: Added `axErrorHints` lookup table mapping known AX error codes (-25200 to -25214) to human-readable descriptions. After ACTION_ERROR, extract error number from errMsg with regex `/-\d{5}/`, look up hint, append as `(hint text)` suffix.
- **Result**: Build succeeded. Errors like "Error -25206" now explain "action not supported on this element — check available actions".
- **Commit**: `[loop-948] fix: ax_action ACTION_ERROR shows human-readable hint for known AX error codes`

### Iteration 949
- **Task**: press_key field+fieldIndex — focus named AX input before keypress
- **Approach**: Added `field` + `fieldIndex` params to press_key schema, with `field+at` conflict validation and `fieldIndex+field` validation. Handler finds field via AX tree (same pattern as type_text), clicks to focus, then presses the key. Warms shared AX cache. Enables `press_key(key:'delete', field:'Search', app:'Finder')` without a separate ax_click call.
- **Result**: Build succeeded. press_key and type_text now have feature parity for field targeting.
- **Commit**: `[loop-949] feat: press_key field+fieldIndex — focus named AX input before keypress`

### Iteration 950
- **Task**: ax_click thenPress — press named key after clicking
- **Approach**: Added `thenPress: string` to ax_click schema. After clicking, waits 100ms then presses the named key (return, space, delete, arrows, etc.) using `buildPressKeyAS` helper. Added minimal `AX_KEY_CODES` map inline in native-ui.ts for common named keys; falls back to `keystroke "x"` for single chars. Validates `thenPress+thenType` conflict and `thenPress+hoverOnly/rightClick/holdDuration` conflicts. Result includes `thenPressed` field.
- **Result**: Build succeeded. Enables ax_click(text:'item', thenPress:'space') to toggle selection, thenPress:'delete' to remove, thenPress:'return' to confirm — all in one tool call.
- **Commit**: `[loop-950] feat: ax_click thenPress — press named key after clicking (space/delete/return/arrows etc)`

### Iteration 951
- **Task**: ax_action thenPress — press named key after action (mirrors ax_click thenPress)
- **Approach**: Added `thenPress: string` to ax_action schema. After performing the action (and optional waitForChange/waitForGone), waits 80ms then presses named key via `buildPressKeyAS`. Added to result JSON as `thenPressed`. Validates no conflicts (standalone param — no conflicts since it runs after the action not before).
- **Result**: Build succeeded. Enables ax_action(action:'setValue', value:'5', thenPress:'return') to confirm the value, or ax_action(action:'increment', thenPress:'tab') to advance to next field.
- **Commit**: `[loop-951] feat: ax_action thenPress — press named key after action (mirrors ax_click thenPress)`

### Iteration 952
- **Task**: ax_read_table offset param — row pagination
- **Approach**: Added `offset: number` param (0-based row skip). In AppleScript, changed `repeat with i from 1 to limitRows` to `repeat with i from startRow to endRow` where `startRow = offset + 1`. Added conflict validation (offset + findRow). Updated result note to show page range and next-page offset.
- **Result**: Build succeeded. Enables reading large tables in pages: offset:0 maxRows:50 → first 50 rows, offset:50 maxRows:50 → rows 51-100.
- **Commit**: `[loop-952] feat: ax_read_table offset param — row pagination for large tables`

### Iteration 953
- **Task**: ax_read_table findRowExact+findRowIndex — exact match and multi-match selection
- **Approach**: Added `findRowExact: boolean` (case-insensitive exact match instead of substring) and `findRowIndex: number` (0-based index among multiple matches). AppleScript uses `rowText is searchTarget` for exact vs `rowText contains searchTarget` for substring. Added `matchCount` counter with `targetMatchIdx` comparison to support findRowIndex. Trims trailing space from rowText before exact comparison.
- **Result**: Build succeeded. Enables precise row targeting when text could match multiple rows.
- **Commit**: `[loop-953] feat: ax_read_table findRowExact+findRowIndex — exact match and multi-match selection`

### Iteration 954
- **Task**: wait_for_ui thenPress — press named key after element found/gone
- **Approach**: Added `thenPress: string` to wait_for_ui schema. Added `buildPressKeyAS` export in native-ui.ts and imported it in system.ts. Added conflict validations (thenPress+typeAfter, thenPress+clickAfter). Added thenPress execution in both "element gone" (NOTFOUND) and "element found" paths, before afterAction. Result includes `thenPressed` in info for found path, appends `(pressed X)` for gone path.
- **Result**: Build succeeded. Enables wait_for_ui(text:'Error dialog', thenPress:'esc') to dismiss dialogs, or wait_for_ui(text:'Ready', role:'button', thenPress:'return') to activate a button without clicking.
- **Commit**: `[loop-954] feat: wait_for_ui thenPress — press named key after element found/gone`

### Iteration 984
- **Task**: click_menu_item allShortcuts — scan all menus and return keyboard shortcuts
- **Approach**: Added `readShortcutForVar` helper (regex-replaces `mi` with custom var name). Added `allShortcuts: boolean` schema param. AppleScript iterates all menu bar items 2 levels deep, outputs `menu|path|item|shortcut` lines. TypeScript parses into JSON array `[{menu,path,item,shortcut}]`.
- **Result**: Build succeeded.
- **Commit**: `[loop-984] feat: click_menu_item allShortcuts — scan all menus, return every keyboard shortcut`

### Iteration 985-986-987
- **Task**: ax_drag + ax_click ifExists + ax_action ifExists
- **Approach**: Added ax_drag tool; added ifExists param to ax_click and ax_action (returns `{exists:false}` instead of error when element not found).
- **Commits**: `[loop-985]` ax_drag, `[loop-986]` ax_click ifExists, `[loop-987]` ax_action ifExists

### Iteration 988
- **Task**: read_ui asTable — format results as markdown table
- **Approach**: Added `asTable: boolean` to read_ui schema. Formats elements as markdown table with Role | Text | cx,cy | State columns.
- **Commit**: `[loop-988] feat: read_ui asTable — format results as compact markdown table`

### Iteration 989-990
- **Task**: clipboard file support — get_clipboard files format + set_clipboard files array
- **Approach**: Added `files` to get_clipboard format enum (JXA NSURLs). Added `files: string[]` to set_clipboard (JXA NSMutableArray + NSURLs).
- **Commits**: `[loop-989]`, `[loop-990]`

### Iteration 991
- **Task**: navigate_system_pref — open System Settings section by name
- **Approach**: New tool: opens System Settings app, waits, then uses AppleScript Cmd+F to search for section name and presses Return. Returns `{navigated:true, section}`.
- **Commit**: `[loop-991] feat: navigate_system_pref — open System Settings and search for a section`

### Iteration 992
- **Task**: click_menu_item confirmText — verify action triggered expected response
- **Approach**: Added `confirmText` + `confirmTextTimeout` to click_menu_item. After successful click, polls AX tree every 300ms for specified text to appear. Returns `{confirmInfo:{confirmed,confirmedAfterMs,confirmedText}}`.
- **Commit**: `[loop-992] feat: click_menu_item confirmText — verify action triggered expected response`

### Iteration 993-996
- **Task**: ax_drag improvements
- **Approach**: 993: Added `fromRole/toRole/fromGroup/toGroup` to second (duplicate) ax_drag. 994: Added `timeout` retry. 995: **Fixed duplicate ax_drag registration** — removed duplicate, merged all improvements (fromRole/toRole/fromGroup/toGroup) into canonical tool. 996: Added `fromOffsetX/fromOffsetY/toOffsetX/toOffsetY` pixel offsets from element centers.
- **Commits**: `[loop-993]`, `[loop-994]`, `[loop-995] fix: remove duplicate ax_drag`, `[loop-996]`

### Iteration 997
- **Task**: Update progress.md with loops 984-996 (docs commit)
- **Commit**: `[loop-997] docs: update progress.md and MEMORY.md with loops 984-996`

### Iteration 998
- **Task**: wait_for_ui valueContains — substring value matching
- **Approach**: Added `valueContains: boolean` param to wait_for_ui. When true, uses case-insensitive `includes()` in TS path and `contains` + `ignoring case` in AppleScript paths. Added conflict validation against valueRegex. Simpler than valueRegex for plain substring checks.
- **Commit**: `[loop-998] feat: wait_for_ui valueContains — substring match for element value`

### Iteration 999
- **Task**: ax_click thenClickText — click second element after primary click
- **Approach**: Added `thenClickText`, `thenClickExact`, `thenClickTimeout` to ax_click. After main click (and thenType/thenPress), does AX lookup for thenClickText element using axRetryLoop (2s default timeout), then clicks center. Returns `thenClicked` in result. Conflict: cannot combine with hoverOnly.
- **Commit**: `[loop-999] feat: ax_click thenClickText — click a second element after primary click`

### Iteration 1000
- **Task**: ax_action thenClickText — click element after action (matches ax_click)
- **Approach**: Same pattern as loop-999. Added `thenClickText/thenClickExact/thenClickTimeout` to ax_action. Conflict validation: cannot combine with thenType. Execution after thenPress. Returns `thenClicked` in result.
- **Commit**: `[loop-1000] feat: ax_action thenClickText — click element after action`
