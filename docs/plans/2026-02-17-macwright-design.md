# MacWright - Mac Desktop Control MCP Server

## Overview

A TypeScript MCP server that gives Claude full control over a Mac desktop. Built from scratch using the official MCP SDK, `screencapture`, and `cliclick`. Claude's own vision analyzes screenshots - no external vision model.

This is built **for Claude, by Claude** - optimized for how I naturally want to interact with a desktop.

## Architecture

```
Claude Code <--stdio JSON-RPC--> MacWright MCP Server
                                      |
                        +-------------+-------------+
                        |             |             |
                   screencapture   cliclick    osascript
                   (screenshots)  (mouse/kb)  (AppleScript)
```

Every action tool optionally returns a post-action screenshot so I can see the result without a separate call ("act-then-observe" pattern).

All external commands are invoked via execFile (not exec) to prevent shell injection.

## Tools (18)

### Screen
1. **screenshot** - full screen or region, returns base64 PNG image
2. **get_screen_size** - display resolution

### Mouse
3. **click** - left click at x,y
4. **double_click** - at x,y
5. **right_click** - at x,y
6. **move_mouse** - to x,y
7. **drag** - from x1,y1 to x2,y2
8. **scroll** - direction + amount at x,y

### Keyboard
9. **type_text** - real keystrokes via cliclick (not clipboard paste)
10. **press_key** - named keys (return, tab, escape, arrows, f1-f12) with modifiers (cmd, ctrl, alt, shift)

### Window Management
11. **open_app** - launch by name
12. **list_windows** - all visible windows with titles and positions
13. **focus_window** - bring app/window to front
14. **get_frontmost_app** - active app info

### Clipboard
15. **get_clipboard** - read clipboard contents
16. **set_clipboard** - write to clipboard

### Utility
17. **run_applescript** - execute arbitrary AppleScript
18. **wait** - pause N milliseconds

## Project Structure

```
macwright/
  src/
    index.ts              # MCP server setup + tool registration
    tools/
      screenshot.ts       # screencapture wrapper, returns base64 image
      mouse.ts            # click, double_click, right_click, move, drag
      keyboard.ts         # type_text, press_key
      scroll.ts           # scroll in any direction
      window.ts           # open_app, list_windows, focus_window, get_frontmost_app
      screen.ts           # get_screen_size
      clipboard.ts        # get/set clipboard
      applescript.ts      # run_applescript
      wait.ts             # simple delay
    utils/
      exec.ts             # execFile wrapper (no shell injection)
  package.json
  tsconfig.json
```

## Key Design Decisions

1. **Claude's own vision for UI understanding** - no external vision model. Screenshots are returned as base64 image content blocks. I analyze them myself.

2. **cliclick for mouse/keyboard** - battle-tested macOS CLI tool. Sends real events via Accessibility framework. Single dependency.

3. **Real keystrokes, not paste** - type_text uses cliclick which types character by character. This works naturally with any application.

4. **Act-then-observe pattern** - action tools can return a screenshot after executing, reducing round-trips.

5. **AppleScript escape hatch** - run_applescript provides unlimited extensibility for anything the dedicated tools don't cover.

6. **execFile over exec** - all subprocess calls use execFile with argument arrays to prevent shell injection.

## Prerequisites

- macOS (any recent version)
- Node.js 18+
- `brew install cliclick`
- System Settings > Privacy & Security:
  - Accessibility enabled for terminal/Claude Code
  - Screen Recording enabled for terminal/Claude Code

## Self-Optimization Notes

Since this is built for me (Claude):
- Tool descriptions should be detailed enough that I know exactly what parameters to use
- Error messages should be actionable - tell me what went wrong and how to fix it
- Screenshot resolution should balance quality vs token cost (scale down large displays)
- The coordinate system should be clearly documented in tool descriptions so I can accurately target UI elements
