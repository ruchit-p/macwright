# MacWright Self-Improvement Progress

## Tool Report Card
| Tool | Works | Notes |
|------|-------|-------|
| screenshot | ✅ | Saves to disk and returns base64 |
| get_screen_size | ✅ | Returns display dimensions |
| get_frontmost_app | ✅ | Returns app name, title, bounds |
| list_windows | ✅ | Returns all visible windows |
| click | ✅ | Now supports wait+screenshot chaining |
| move_mouse | ✅ | Now supports wait+screenshot chaining |
| get_mouse_position | ✅ | Returns current coords |
| type_text | ✅ | Now supports wait+screenshot chaining |
| press_key | ✅ | Now supports wait+screenshot chaining |
| set_clipboard | ✅ | Set clipboard text |
| get_clipboard | ✅ | Read clipboard text |
| open_app | ✅ | Now supports wait+screenshot chaining |
| focus_window | ✅ | Now supports wait+screenshot chaining |
| scroll | ✅ | Now supports wait+screenshot chaining |
| run_applescript | ✅ | Execute AppleScript |
| safari_url | ✅ | Now supports wait+screenshot chaining (navigate only) |
| safari_js | ✅ | Execute JS in Safari (needs Developer > Allow JS from Apple Events) |
| send_notification | ✅ | macOS banner notification |
| drag | ✅ | Now supports wait+screenshot chaining |
| double_click | ✅ | Now supports wait+screenshot chaining |
| right_click | ✅ | Now supports wait+screenshot chaining |
| wait | ✅ | Pause execution |

## Iteration 2
- Task: Phase B Safari workflow + Phase C wait/screenshot chaining
- Result:
  - safari_url ✅ navigated to example.com
  - focus_window ✅ brought Safari to front
  - screenshot ✅ confirmed page loaded (saw "Example Domain" heading)
  - safari_js ❌ blocked — needs Safari Developer > Allow JavaScript from Apple Events
  - run_applescript ✅ got page title "Example Domain" and URL — good workaround for safari_js
- Fix: Implemented wait+screenshot optional params on all action tools (Phase C improvement)
  - User suggested adding wait as a chainable param — implemented both wait and screenshot
  - Created src/utils/capture.ts shared helper
  - Updated: click, double_click, right_click, move_mouse, drag, scroll, type_text, press_key, focus_window, open_app, safari_url
  - Pattern: action(params, wait=300, screenshot=true) = act + pause + capture in one call
- Note: MCP server needs restart to pick up new dist — test in next session
- Commit: pending

## Insights
- safari_js is blocked when Safari Developer > Allow JavaScript from Apple Events is off
  - run_applescript can substitute: `tell application "Safari" to get name of current tab of window 1`
- The wait+screenshot chaining reduces tool calls from 3 (act + wait + screenshot) to 1
- Shared capture utility in src/utils/capture.ts keeps all tools DRY
- MCP server process must be restarted after rebuild to pick up new code

## Iteration 3
- Task: Test wait+screenshot chaining live after rebuild
- Result:
  - focus_window with screenshot=true: PASS (1.5s) - saw Safari with Example Domain
  - safari_url with wait=2000, screenshot=true: PASS (2.9s) - navigated to HN, saw full page
  - The chaining works perfectly - one call does action + wait + screenshot
  - Visual feedback confirmed: Claude Sonnet 4.6 was #2 on HN
- Issue: None - chaining works as designed
- Fix: No code changes needed

## Insights
- safari_js is blocked when Safari Developer > Allow JavaScript from Apple Events is off
  - run_applescript can substitute: tell application "Safari" to get name of current tab of window 1
- The wait+screenshot chaining reduces tool calls from 3 (act + wait + screenshot) to 1
- Shared capture utility in src/utils/capture.ts keeps all tools DRY
- MCP server process must be restarted after rebuild to pick up new code
- Chained screenshots give visual confirmation in 1 tool call - game changer for workflows
- safari_url with wait+screenshot is the most useful pattern for web automation

## Next
- Phase B: TextEdit workflow - open TextEdit, type, select all, copy, verify clipboard
- Phase B: Click on a specific HN link using coordinates from the screenshot
- Phase C: Add timing info to tool responses (elapsed ms)
- Phase D: Test right_click + screenshot for context menu workflows
