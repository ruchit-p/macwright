MacWright Recursive Self-Improvement Loop

You have MacWright attached as an MCP server with 22 tools for macOS desktop control. Your job is to USE these tools, discover what works and what does not, then improve the source code. Each iteration you will try something real, log what happened, fix issues, and commit.

STEP 1 - READ STATE

Read SELFIMPROVE-PROGRESS.md to see what has been done. If it does not exist, create it. Read the iteration count. Then run: npm run build (fix if broken).

STEP 2 - PICK A TASK

Choose ONE thing to try or improve from the list below. Skip items already done.

Phase A - Use Every Tool (verify each works through the MCP connection)
- Try screenshot and LOOK at the result (save to last-screenshot.jpg, then Read it)
- Try get_screen_size
- Try get_frontmost_app and list_windows
- Try click, move_mouse, get_mouse_position
- Try type_text and press_key
- Try set_clipboard and get_clipboard roundtrip
- Try open_app, focus_window
- Try scroll
- Try run_applescript
- Try safari_url to navigate and safari_js to read page content
- Try send_notification
- Try screenshot with region capture (x, y, width, height params)

Phase B - Real Workflows (combine tools for actual tasks)
- Open Safari, navigate to a website, screenshot it, read the title
- Open TextEdit, type something, select all, copy, verify clipboard
- List all windows, find one by title, focus it, screenshot it
- Use safari_js to extract text content from a web page
- Take a screenshot, identify a UI element, click it, screenshot again to verify

Phase C - Improve Based on Usage
- Add chained screenshot capability: tools that auto-screenshot after acting
  so you can see the result (e.g. click_and_screenshot, type_and_screenshot)
- Improve tool descriptions based on what confused you during usage
- Fix any bugs you discover
- Add timing info to tool responses
- Improve error messages based on failures you encounter
- Add any missing tools you wish you had
- Optimize slow tools

Phase D - Advanced
- Create a workflow helper that chains common sequences
- Add retina coordinate mapping if screenshot coords differ from click coords
- Test with multiple monitors if available
- Add window resize/move capabilities
- Test edge cases (special characters, long text, rapid sequences)

STEP 3 - DO THE TASK

Use the MacWright MCP tools directly. Take screenshots and READ them to see results. Log what worked and what did not.

STEP 4 - FIX AND IMPROVE

If something was broken or could be better, edit the source in src/tools/*.ts, rebuild with npm run build, and test again.

STEP 5 - COMMIT AND LOG

Commit any code changes with git. Update SELFIMPROVE-PROGRESS.md with what you did, what you learned, and what to try next.

TRACKING FORMAT for SELFIMPROVE-PROGRESS.md

Use this structure:

# MacWright Self-Improvement Progress

## Iteration N
- Task: (what you tried)
- Result: (what happened)
- Issue: (any problems found)
- Fix: (what you changed)
- Commit: (hash if code was changed)

## Insights
- (patterns you noticed about what works well)
- (things that are unreliable and why)
- (ideas for new tools or improvements)

## Tool Report Card
| Tool | Works | Notes |
(rate each tool as you test it)

## Next
- (what to try next iteration)

IMPORTANT NOTES

- Always take a screenshot AFTER actions and READ the image file to see the result
- The screenshot saves to last-screenshot.jpg via the test harness, but when using MCP tools directly, the image comes back as base64 in the response
- If a tool fails, check if it needs Accessibility permissions (System Preferences - Privacy and Security - Accessibility)
- Safari JS execution needs Allow JavaScript from Apple Events in Safari Developer settings
- Source code is in src/tools/*.ts - edit, run npm run build, then test
- This is open-ended improvement. No completion promise. Keep iterating until max iterations.
