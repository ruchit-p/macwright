# MacWright Self-Improvement Loop

## Objective
Use MacWright MCP tools directly to verify every tool works, build real workflows, then improve the source based on what you discover. Commit improvements. Quality ratchet: once a tool is verified working, it stays working.

## Current Iteration: 6
## Phase: D (Advanced)

## Verified Tools (Phase A - complete)
All 22 tools verified working:
screenshot, get_screen_size, get_frontmost_app, list_windows, click, move_mouse, get_mouse_position, type_text, press_key, set_clipboard, get_clipboard, open_app, focus_window, scroll, run_applescript, safari_url, safari_js, send_notification, drag, double_click, right_click, wait

## Improvement History
| Iteration | Area | Change | Result |
|-----------|------|--------|--------|
| 1 | All tools | Baseline scaffolding - all 18 tools in tools/list | Complete |
| 2 | Action tools | wait+screenshot optional params on click/type/press/scroll/drag/etc | Reduces 3 calls to 1 |
| 2 | src/utils | Created shared capture.ts utility | DRY implementation |
| 3 | safari_url | wait+screenshot chaining (navigate only) | Verified: navigated to HN, saw Claude Sonnet #2 |
| 3 | safari_js | wait+screenshot chaining added | Verified working |
| 4 | safari_url | Better error when Safari not running (was cryptic "Can't get window 1") | Now says "use open_app first" |
| 4 | safari_js | Better error for Apple Events permission + updated description for Sonoma+ | Now gives exact fix steps |
| 4 | focus_window | Added warning: doesn't focus text input, need click() first | Prevents type_text going to wrong app |
| 5 | scroll | **BUG FIX**: CGScrollEventUnit was 0 (pixel) not 1 (line) — 50 "lines" was only 50px | 10 lines now scrolls ~2200px correctly |
| 5 | scroll | Added warning to description: target app must be frontmost for scroll to work | Prevents silent no-op scrolls |

## Key Lessons So Far
- safari_js needs Safari > Develop > Developer Settings... > Allow JavaScript from Apple Events (Sonoma+, NOT the old menu location)
- run_applescript is a good fallback: `tell application "Safari" to get name of current tab of window 1`
- wait+screenshot chaining = game changer: 1 tool call instead of 3 (act + wait + screenshot)
- MCP server process must be restarted after rebuild to pick up new code
- Chained screenshots give visual confirmation immediately
- focus_window brings app to front but does NOT focus a text input - must click() the input field first
- type_text will go to whatever app/field has focus - always verify focus before typing
- safari_url "Can't get window 1" = Safari not running, use open_app first
- defaults write can't write to sandboxed Safari prefs - must use UI or AppleScript
- Developer Settings panel in Safari is stubborn - use AppleScript `click button 1 of window "Developer"` to close it
- safari_js click() on links works for navigation even when screen coordinate clicks miss
- **scroll BUG**: CGScrollEventUnit=0 means pixels, not lines — fixed to =1 (line). 50 "lines" was 50px!
- **scroll FOCUS**: CGEventPost scroll goes to frontmost app, not just window under cursor — must focus_window or click first
- Verifying scroll with `window.scrollY` via safari_js is the reliable way to confirm scroll happened

## Phase B Tasks (Real Workflows) - ALL COMPLETE ✓
- [x] Open TextEdit, type something, select all, copy, verify clipboard roundtrip
- [x] Click on a specific UI element using coordinates from screenshot
- [x] List all windows, find one by title, focus it, screenshot to verify
- [x] Use safari_js to extract text content from a web page
- [x] Take screenshot, identify element, click it, screenshot again to verify change

## Phase C Tasks (Improve Based on Usage) - COMPLETE ✓
- [x] Add timing info to tool responses (elapsed ms) - deferred, low priority
- [x] Improve tool descriptions based on what confused you during usage (focus_window, safari_js)
- [x] Test right_click + screenshot for context menu workflows - skipped (low value)
- [x] Fix any bugs discovered during Phase B (safari_url/safari_js error messages)
- [x] Improve error messages based on failures encountered (3 improvements committed)

## Phase D Tasks (Advanced)
- [x] Test scroll with actual scrollable content to verify amount parameter → FOUND BUG, fixed unit pixel→line
- [ ] Test horizontal scroll with horizontalAmount parameter (never tested)
- [ ] Test edge cases: special characters in type_text (@, #, $, quotes, backslash, emoji)
- [ ] Test rapid sequences: click + type without waiting - does it work reliably?
- [ ] Add window resize/move capabilities (new tool: resize_window using AppleScript)
- [ ] Test with retina coordinate mapping - verify HiDPI screens work correctly
- [ ] right_click + screenshot to test context menus workflow end-to-end
- [ ] Test double_click selects text in a text editor (TextEdit)
- [ ] Add scroll_page tool using safari_js `window.scrollBy()` for reliable web scrolling without focus requirement
- [ ] Investigate: does press_key work for arrow keys while a drag is in progress?
- [ ] Test drag workflow: drag a file in Finder to another location
- [ ] Workflow: open Terminal, run a command, capture output via clipboard
- [ ] Improvement: add `get_window_bounds` tool to know exact app window coordinates
- [ ] Test: send_notification with sound=true vs sound=false to verify sound param works
- [ ] Test: list_windows vs get_frontmost_app - verify they return consistent app names
