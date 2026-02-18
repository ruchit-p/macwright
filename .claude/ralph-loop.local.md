---
active: true
iteration: 1
max_iterations: 20
completion_promise: null
started_at: "2026-02-18T06:16:10Z"
---

## MacWright - Test, Use, and Improve Loop
                                                                                                                                  
You have built MacWright, an MCP server with 18 tools for macOS desktop control. Now you must USE it, TEST every tool for real, measure results, find problems, and fix them. Each iteration: 
pick a test, run it, log results, fix any issues, commit improvements.                                                                                                                          
   
## First: Check State                                                                                                                                                                           
                                                                                                                                                                                              
Read TEST-PROGRESS.md to see what has been tested and what is next. If it does not exist, create it and start from the top of the test plan.                                                  

Run: npm run build 2>&1 | tail -3

If build fails, fix it first.

## The Rules

1. One test scenario per iteration. Run it for real, log the result, fix issues if found.
2. Every tool call goes through the actual MCP server via the JSON-RPC protocol or direct node invocation.
3. Log timing for every operation (use time or Date.now wrappers).
4. If a tool fails or behaves unexpectedly, fix it in the source, rebuild, retest, commit.
5. After testing, improve tool descriptions, defaults, error messages based on what you learned.
6. Commit all changes. Update TEST-PROGRESS.md last.

## How to Call Tools for Testing

To invoke a tool directly against the running server:

node -e "
const start = Date.now();
const {execFileSync} = require('child_process');
const input = JSON.stringify({jsonrpc:'2.0',id:1,method:'initialize',params:{protocolVersion:'2024-11-05',capabilities:{},clientInfo:{name:'test',version:'1.0'}}}) + '\n' + 
JSON.stringify({jsonrpc:'2.0',id:2,method:'tools/call',params:{name:'TOOL_NAME',arguments:{ARGS}}}) + '\n';
const out = execFileSync('node', ['dist/index.js'], {input, timeout:15000}).toString();
const elapsed = Date.now() - start;
const lines = out.trim().split('\n');
console.log('Time: ' + elapsed + 'ms');
lines.forEach(l => { try { const j=JSON.parse(l); if(j.id===2) console.log(JSON.stringify(j,null,2)); } catch(e){} });
"

## Test Plan (work through in order)

### Phase 1: Basic Tool Smoke Tests
Each tool must execute without error and return a sensible result.

- ST1: screenshot - capture screen, verify base64 PNG returned, log size and time
- ST2: get_screen_size - verify returns valid width/height JSON
- ST3: get_frontmost_app - verify returns an app name
- ST4: list_windows - verify returns window list with app names and bounds
- ST5: get_clipboard / set_clipboard - set text, read it back, verify roundtrip
- ST6: click - click at screen center (use get_screen_size first), verify no error
- ST7: move_mouse - move to several coordinates, verify no error
- ST8: type_text - open TextEdit, type some text (use open_app + click + type_text)
- ST9: press_key - press Cmd+A then Cmd+C, verify clipboard has the typed text
- ST10: double_click / right_click - test both at screen center
- ST11: drag - drag from one point to another
- ST12: scroll - scroll at screen center, both up and down
- ST13: open_app / focus_window - open Safari, then focus Finder, verify frontmost changes
- ST14: run_applescript - run a simple script like 'return "hello"'
- ST15: wait - wait 500ms, verify timing is approximately correct

### Phase 2: Real-World Workflows
Combine multiple tools to accomplish actual tasks.

- WF1: Screenshot-and-navigate - take screenshot, open Safari, take another screenshot, compare sizes
- WF2: Text editing workflow - open TextEdit, create new doc, type text, select all, copy, verify clipboard
- WF3: Window management - list windows, open 2 apps, verify they appear in list, focus each one
- WF4: Clipboard pipeline - set clipboard to URL, open Safari, Cmd+L to focus address bar, Cmd+V to paste, Enter

### Phase 3: Performance and Reliability
- PR1: Screenshot speed - take 5 screenshots in sequence, log each time, compute average
- PR2: Rapid clicking - click 10 different positions rapidly, verify all succeed
- PR3: Long text typing - type a 500-char paragraph, verify via clipboard
- PR4: Error handling - call tools with invalid args, verify graceful error messages
- PR5: Concurrent safety - verify tools handle rapid sequential calls correctly

### Phase 4: Improvements
Based on test results, improve:
- PR6: Tool descriptions - update based on real usage patterns and gotchas discovered
- PR7: Timeouts - adjust defaults based on measured performance
- PR8: Error messages - make failures actionable based on errors encountered
- PR9: New helpers - add any convenience tools discovered as needed during testing
- PR10: Final documentation - update README with real usage examples and timing data

## TEST-PROGRESS.md Format

# MacWright Test Progress

## Results
- [x] ST1: screenshot - PASS - 850ms, 2.1MB base64 PNG - iteration 1
- [x] ST2: get_screen_size - PASS - 120ms - {width:1920,height:1080} - iteration 1
- [ ] ST3: get_frontmost_app

## Issues Found and Fixed
- Issue: screenshot timeout too low for retina displays. Fixed: increased to 15s. Commit abc123.

## Performance Log
| Tool | Avg Time | Notes |
|------|----------|-------|
| screenshot | 850ms | retina 5K display |
| get_screen_size | 120ms | via JXA |

## Iteration Count: 1

## Completion

This is an open-ended improvement loop. There is no completion promise. Keep testing, finding issues, and improving until the max iteration limit is reached. Every iteration should leave 
MacWright measurably better than before.
