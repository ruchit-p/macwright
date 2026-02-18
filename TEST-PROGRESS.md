# MacWright Test Progress

## Results
- [x] ST1: screenshot - PASS - 737ms, ~11.8MB base64 PNG (retina) - iteration 1
- [x] ST2: get_screen_size - PASS - 509ms - {"width":1728,"height":952} - iteration 1
- [x] ST3: get_frontmost_app - PASS - 510ms - "Electron" - iteration 1
- [x] ST4: list_windows - PASS (after fix) - 365ms - returns visible app names - iteration 1
- [x] ST5: clipboard roundtrip - PASS (after fix) - set:202ms get:205ms - iteration 1
- [x] ST6: click - PASS - 429ms (needed cliclick install) - iteration 1
- [x] ST7: move_mouse - PASS - 266ms - iteration 1
- [x] ST8: type_text - PASS - 1204ms for "hello macwright" - iteration 1
- [x] ST9: press_key - PASS (after fix) - 342ms bare, 639ms with modifier - iteration 1
- [x] ST10: double_click/right_click - PASS - dc:469ms rc:280ms - iteration 1
- [x] ST11: drag - PASS - 362ms - iteration 1
- [x] ST12: scroll - PASS - 362ms - iteration 1
- [x] ST13: open_app/focus_window - PASS - open:236ms focus:320ms - iteration 1
- [x] ST14: run_applescript - PASS - 228ms - iteration 1
- [x] ST15: wait - PASS - 690ms for 500ms wait (~190ms overhead) - iteration 1
- [ ] WF1: Screenshot-and-navigate workflow
- [ ] WF2: Text editing workflow
- [ ] WF3: Window management workflow
- [ ] WF4: Clipboard pipeline workflow
- [ ] PR1-PR10: Performance and improvements

## Issues Found and Fixed
- Issue: set_clipboard timed out (10s). Root cause: execFile `input` option doesn't work with pbcopy. Fix: use spawn with stdin pipe. Commit a0d6174.
- Issue: list_windows returned empty. Root cause: CGWindowListCopyWindowInfo needs Screen Recording permission. Fix: switched to AppleScript visible app listing. Commit a0d6174.
- Issue: press_key failed for single chars like 'c'. Root cause: cliclick kp: only accepts named keys, not chars. Fix: detect named vs char keys, use t: for chars. Commit a0d6174.
- Issue: cliclick not installed. Fix: brew install cliclick.
- Note: cliclick warns about Accessibility privileges - may need to enable in System Preferences.
- Note: screenshot returns ~11.8MB for retina - consider adding JPEG option or resize for efficiency.

## Performance Log
| Tool | Avg Time | Notes |
|------|----------|-------|
| screenshot | 737ms | ~11.8MB retina PNG |
| get_screen_size | 509ms | JXA NSScreen |
| get_frontmost_app | 510ms | AppleScript |
| list_windows | 365ms | AppleScript visible apps |
| get_clipboard | 205ms | pbpaste |
| set_clipboard | 202ms | pbcopy via spawn |
| click | 429ms | cliclick |
| move_mouse | 266ms | cliclick |
| double_click | 469ms | cliclick |
| right_click | 280ms | cliclick |
| drag | 362ms | cliclick |
| type_text | 1204ms | cliclick, 14 chars |
| press_key | 342-639ms | bare vs with modifier |
| scroll | 362ms | cliclick + JXA |
| open_app | 236ms | /usr/bin/open |
| focus_window | 320ms | AppleScript activate |
| run_applescript | 228ms | osascript |
| wait | 690ms | 500ms + ~190ms overhead |

## Iteration Count: 1
