# LinuxWright Porting Loop

## Primary Objective
Port MacWright (macOS MCP server, 72 tools) to LinuxWright (Linux, X11/Xvfb).
Two metrics: **Build** (TypeScript compiles?) and **Function** (tools work in Docker/Xvfb?).

Browser automation is handled by **Playwright CLI+Skills** (not Safari). Do NOT create Safari replacement tools.

## Current Phase: 1
## Current Item: 1
## Status: NOT_STARTED

---

## Porting Reference — macOS → Linux Commands

### Mouse (cliclick → xdotool)
| macOS (cliclick) | Linux (xdotool) |
|------------------|-----------------|
| `cliclick c:X,Y` | `xdotool mousemove X Y && xdotool click 1` |
| `cliclick dc:X,Y` | `xdotool mousemove X Y && xdotool click --repeat 2 --delay 100 1` |
| `cliclick rc:X,Y` | `xdotool mousemove X Y && xdotool click 3` |
| `cliclick tc:X,Y` | `xdotool mousemove X Y && xdotool click --repeat 3 --delay 100 1` |
| `cliclick m:X,Y` | `xdotool mousemove X Y` |
| `cliclick p:` | `xdotool getmouselocation` → parse `x:N y:N screen:S window:W` |
| `cliclick dd:X,Y` (mousedown) | `xdotool mousemove X Y mousedown 1` |
| `cliclick du:X,Y` (mouseup) | `xdotool mousemove X2 Y2 mouseup 1` |
| `cliclick w:MS` | `sleep MS/1000` or `xdotool sleep MS/1000` |
| `cliclick kd:cmd` / `ku:cmd` | `xdotool keydown super` / `xdotool keyup super` |

### Keyboard (AppleScript key codes → xdotool key names)
| macOS key code | xdotool key name |
|----------------|-----------------|
| 36 (return) | `Return` |
| 48 (tab) | `Tab` |
| 49 (space) | `space` |
| 51 (delete/backspace) | `BackSpace` |
| 117 (forward-delete) | `Delete` |
| 53 (escape) | `Escape` |
| 126 (arrow-up) | `Up` |
| 125 (arrow-down) | `Down` |
| 123 (arrow-left) | `Left` |
| 124 (arrow-right) | `Right` |
| 115 (home) | `Home` |
| 119 (end) | `End` |
| 116 (page-up) | `Page_Up` |
| 121 (page-down) | `Page_Down` |
| 76 (numpad enter) | `KP_Enter` |
| 122-106 (f1-f16) | `F1`-`F16` |

**Modifier mapping:**
| macOS | xdotool |
|-------|---------|
| `cmd` / `command down` | `super` |
| `ctrl` / `control down` | `ctrl` |
| `alt` / `option down` | `alt` |
| `shift` / `shift down` | `shift` |
| `fn` | (no equivalent — remove or ignore) |

**Key combos:** `xdotool key super+c` (for Cmd+C), `xdotool key ctrl+shift+a` (for Ctrl+Shift+A)
**Type text:** `xdotool type --clearmodifiers -- "text"` or clipboard paste: `echo "text" | xclip -selection clipboard && xdotool key ctrl+v`

### Screenshots (screencapture/sips → ImageMagick)
| macOS | Linux |
|-------|-------|
| `screencapture -x -t jpg FILE` | `import -window root -silent FILE` |
| `screencapture -R X,Y,W,H FILE` | capture full then `convert FILE -crop WxH+X+Y CROPPED` |
| `screencapture -C FILE` (with cursor) | `scrot --cursor FILE` |
| `sips -Z 1280 FILE` (resize, no upscale) | `convert FILE -resize 1280x\> FILE` |
| `sips -s formatOptions 75 FILE` | `convert FILE -quality 75 FILE` |
| `sips -g pixelWidth -g pixelHeight FILE` | `identify -format '%wx%h' FILE` |
| `sips -m .../Gray.icc FILE` (grayscale) | `convert FILE -colorspace Gray FILE` |
| App-specific: `screencapture -l WINID` | `import -window WINID FILE` (get WID from `xdotool search --name "app"`) |

### Clipboard (pbcopy/pbpaste/NSPasteboard → xclip)
| macOS | Linux |
|-------|-------|
| `pbpaste` | `xclip -selection clipboard -o` |
| `pbcopy` (stdin pipe) | pipe to `xclip -selection clipboard` |
| NSPasteboard HTML type | `xclip -selection clipboard -t text/html -o` |
| NSPasteboard image (TIFF/PNG) | `xclip -selection clipboard -t image/png -o` |
| NSPasteboard file URLs | `xclip -selection clipboard -t text/uri-list -o` |
| NSPasteboard TARGETS (list types) | `xclip -selection clipboard -t TARGETS -o` |
| NSPasteboard clearContents | `echo -n '' | xclip -selection clipboard` |
| Set HTML clipboard | `echo '<b>html</b>' | xclip -selection clipboard -t text/html` |
| Set image clipboard | `xclip -selection clipboard -t image/png -i FILE.png` |

### Window Management (osascript/System Events → wmctrl/xdotool)
| macOS | Linux |
|-------|-------|
| `osascript 'tell System Events to set frontmost of process "App" to true'` | `xdotool search --name "App" windowactivate` |
| `osascript 'get {position, size} of window 1'` | `xdotool getwindowgeometry WID` → parse `Position: X,Y` + `Geometry: WxH` |
| NSScreen.screens (JXA) | `xrandr --current` → parse `HDMI-1 connected 1920x1080+0+0` |
| `/usr/bin/open -a AppName` | Launch directly: `appname &` or `xdg-open file_or_url` |
| `/usr/bin/open -a AppName file` | `xdg-open file` or `appname file &` |
| `wmctrl -a "title"` | Focus/activate window by title |
| `wmctrl -l -p` | List all windows: WID DESKTOP PID HOSTNAME TITLE |
| `wmctrl -r "title" -e 0,X,Y,W,H` | Move/resize window |
| `wmctrl -c "title"` | Close window (graceful, WM_DELETE_WINDOW) |
| `wmctrl -r :ACTIVE: -b toggle,fullscreen` | Toggle fullscreen |
| `xdotool windowminimize WID` | Minimize window |
| `xdotool getactivewindow` | Get active window ID |
| `xdotool getactivewindow getwindowname` | Get active window title |
| `xdotool getactivewindow getwindowpid` | Get active window PID |
| `/proc/PID/comm` | Get process name from PID |

### Scrolling (CGEvent → xdotool wheel)
| macOS | Linux |
|-------|-------|
| CGEvent scroll up | `xdotool click 4` (one notch up) |
| CGEvent scroll down | `xdotool click 5` (one notch down) |
| CGEvent scroll left | `xdotool click 6` (one notch left) |
| CGEvent scroll right | `xdotool click 7` (one notch right) |
| Smooth scroll (3-line chunks) | `xdotool click --repeat N --delay 30 4` |
| Scroll with modifier | `xdotool keydown ctrl && xdotool click 5 && xdotool keyup ctrl` |

### Notifications
| macOS | Linux |
|-------|-------|
| `osascript -e 'display notification "msg" with title "title"'` | `notify-send "title" "msg"` |

### Shell
| macOS | Linux |
|-------|-------|
| `/bin/zsh` (default shell) | `/bin/bash` |

### Accessibility (AX API → AT-SPI2)
| macOS | Linux |
|-------|-------|
| AppleScript `tell application "System Events"` | AT-SPI2 via `dbus-next` npm package |
| AX `entire contents of window` | AT-SPI2 `GetChildCount` + `GetChildAtIndex` recursive traversal |
| AX `role`, `title`, `value`, `description` | AT-SPI2 `GetRoleName`, `GetName`, `Text.GetText`, `GetDescription` |
| AX `position`, `size` | AT-SPI2 `Component.GetPosition(0)`, `Component.GetSize()` |
| AX `perform action "AXPress"` | AT-SPI2 `Action.DoAction(0)` |
| AX `set value of el to "text"` | AT-SPI2 `EditableText.SetTextContents("text")` |
| `AXUIElementCopyElementAtPosition` (hit test) | AT-SPI2 `Component.GetAccessibleAtPoint(x, y, 0)` |

---

## Porting Queue

### Phase 1: Core Infrastructure (sequential — everything depends on these)
| # | File | Build | Function | Status | Notes |
|---|------|-------|----------|--------|-------|
| 1 | package.json | - | - | NOT_STARTED | Rename macwright→linuxwright, add dbus-next dep, update bin/keywords |
| 2 | src/index.ts | - | - | NOT_STARTED | Server name "linuxwright", remove registerSafariTools + registerAppleScriptTools |
| 3 | src/utils/exec.ts | - | - | NOT_STARTED | Replace activateApp, getWindowBounds, getAllDisplayBounds, buildCliclickArgs |
| 4 | src/utils/capture.ts | - | - | NOT_STARTED | Replace screencapture/sips/caffeinate with import/convert, remove screen-lock |
| 5 | REMOVE files | - | - | NOT_STARTED | Delete safari/*, applescript.ts, screen-lock.ts, pbcopy.ts; fix all imports |

### Phase 2: Input Tools (parallelizable — independent of each other)
| # | File | Build | Function | Status | Notes |
|---|------|-------|----------|--------|-------|
| 6 | src/tools/mouse.ts | - | - | NOT_STARTED | cliclick → xdotool, stub axHitTest |
| 7 | src/tools/keyboard.ts | - | - | NOT_STARTED | KEY_CODE_MAP → X11 names, MODIFIER_MAP, remove pbcopy import |
| 8 | src/tools/scroll.ts | - | - | NOT_STARTED | CGEvent JXA → xdotool click 4/5/6/7 |
| 9 | src/tools/clipboard.ts | - | - | NOT_STARTED | pbcopy/pbpaste/NSPasteboard → xclip |

### Phase 3: Screen/Window/Shell (parallelizable)
| # | File | Build | Function | Status | Notes |
|---|------|-------|----------|--------|-------|
| 10 | src/tools/screen.ts | - | - | NOT_STARTED | NSScreen JXA → xrandr, remove Dock info |
| 11 | src/tools/shell.ts | - | - | NOT_STARTED | /bin/zsh → /bin/bash, osascript notify → notify-send |
| 12 | src/tools/notification.ts | - | - | NOT_STARTED | osascript display notification → notify-send |
| 13 | src/tools/window/management.ts | - | - | NOT_STARTED | /usr/bin/open → xdg-open, JXA → wmctrl/xdotool |
| 14 | src/tools/window/window-actions.ts | - | - | NOT_STARTED | AX close/minimize → wmctrl, kill for quit |
| 15 | src/tools/wait.ts | - | - | NOT_STARTED | Update activateApp usage, screencapture → import |

### Phase 4: Screenshot/Vision
| # | File | Build | Function | Status | Notes |
|---|------|-------|----------|--------|-------|
| 16 | src/tools/screenshot.ts | - | - | NOT_STARTED | screencapture → import, sips → convert/identify, keep OmniParser |

### Phase 5: AT-SPI2 Accessibility (sequential — complex, dependent)
| # | File | Build | Function | Status | Notes |
|---|------|-------|----------|--------|-------|
| 17 | src/utils/atspi.ts | - | - | NOT_STARTED | NEW: D-Bus AT-SPI2 client with dbus-next |
| 18 | src/tools/window/ax-helpers.ts | - | - | NOT_STARTED | All AppleScript builders → atspi.ts calls |
| 19 | src/tools/window/native-ui.ts | - | - | NOT_STARTED | ax_click/ax_action → AT-SPI2 |
| 20 | src/tools/window/read-ui.ts | - | - | NOT_STARTED | AX tree traversal → AT-SPI2 tree |
| 21 | src/tools/window/dialog.ts | - | - | NOT_STARTED | Dialog detection → AT-SPI2, Cmd+Shift+G → Ctrl+L |
| 22 | src/tools/window/menu.ts | - | - | NOT_STARTED | Menu traversal → AT-SPI2 menu bar |
| 23 | src/tools/window/system.ts | - | - | NOT_STARTED | Spotlight → open_launcher, SysPrefs → open_settings |

### Phase 6: Setup/Polish
| # | File | Build | Function | Status | Notes |
|---|------|-------|----------|--------|-------|
| 24 | setup-linux.sh | - | - | NOT_STARTED | apt-get install deps, npm build, AT-SPI2 check |
| 25 | test/smoke.cjs | - | - | NOT_STARTED | Update for Linux tools, remove Safari/AppleScript checks |

---

## Per-File Porting Instructions

### Item 1: package.json
- Change `"name"` from `"macwright"` to `"linuxwright"`
- Change `"description"` to `"MCP server for Linux desktop control"`
- Change `"bin"` key from `"macwright"` to `"linuxwright"`
- Change `"keywords"` to `["mcp", "linux", "automation", "accessibility", "xdotool", "x11"]`
- Add dependency: `"dbus-next": "^0.10.2"`
- Change `"setup"` script to `"bash setup-linux.sh"`
- Remove `"omniparser:setup"` and `"omniparser:start"` if they reference macOS-specific paths

### Item 2: src/index.ts
- Change server name from `"macwright"` to `"linuxwright"`
- Remove: `import { registerAppleScriptTools } from "./tools/applescript.js"`
- Remove: `import { registerSafariTools } from "./tools/safari/index.js"`
- Remove: `registerAppleScriptTools(server);`
- Remove: `registerSafariTools(server);`
- Keep all other tool registrations unchanged

### Item 3: src/utils/exec.ts
Functions to REWRITE:
- `activateApp(app)`: Replace `osascript ... System Events ... set frontmost` with `xdotool search --name "${app}" windowactivate`. Parse error for "not running" warning. Keep 500ms cache.
- `getWindowBounds(app, windowIndex)`: Replace AppleScript with:
  ```
  xdotool search --name "app" → get list of window IDs
  Pick the Nth one (for windowIndex)
  xdotool getwindowgeometry WID → parse "Position: X,Y" and "Geometry: WxH"
  Return { x, y, width, height }
  ```
  Keep 1s cache per `app:windowIndex`.
- `getAllDisplayBounds()`: Replace JXA NSScreen with `xrandr --current`. Parse output lines like `HDMI-1 connected primary 1920x1080+0+0`. Extract resolution and position for each connected display. Keep 30s cache.
- `buildCliclickArgs(cmds, modifiers)` → rename to `buildXdotoolArgs(cmds, modifiers)`:
  New format: if modifiers, prepend `keydown mod1 keydown mod2`, append `keyup mod2 keyup mod1`. Map `cmd`→`super`, `ctrl`→`ctrl`, `alt`→`alt`, `shift`→`shift`. Omit `fn` (no Linux equivalent).

Functions to KEEP unchanged:
- `execCommand()` — platform-agnostic
- `textResult()`, `errorResult()` — MCP helpers
- `formatClipboard()`, `formatModifiers()` — pure string
- `resolveWindowRelative()` — pure math
- `getScreenshotScale()` — pure math
- `DisplayBounds` type — unchanged

### Item 4: src/utils/capture.ts
- Remove `import { isScreenLocked } from "./screen-lock.js"`
- `wakeDisplay()`: Replace `caffeinate -u -t 1` with no-op (just return, or `xdotool mousemove_relative 0 0`)
- `captureScreenHash()`: Replace `screencapture -x -t jpg tmpF` with `import -window root -silent tmpF`. Change tmp prefix from `macwright-hash` to `linuxwright-hash`.
- `captureScreenshot()`: Full rewrite:
  1. Capture: `import -window root /tmp/linuxwright-capture-{ts}.jpg`
  2. Resize+quality in one call: `convert tmpFile -resize 1280x\> -quality 75 tmpFile`
  3. Dimensions: `identify -format '%wx%h' tmpFile` → parse `WIDTHxHEIGHT`
  4. Remove `isScreenLocked()` call and lock warning
  5. Keep scale note computation, display bounds parallelization, base64 encoding

### Item 5: REMOVE files
Use the `cleanup` sub-agent. Delete these and fix all broken imports:
- `src/tools/safari/` (entire directory — 8+ files)
- `src/tools/applescript.ts`
- `src/utils/screen-lock.ts`
- `src/utils/pbcopy.ts`
- Update `src/index.ts` (remove safari/applescript registrations)
- Update `src/tools/keyboard.ts` (imports pbcopy.ts → inline xclip)
- Search entire `src/` for any remaining references to deleted modules

### Item 6: src/tools/mouse.ts
- Replace `import { buildCliclickArgs }` → `import { buildXdotoolArgs }` (or whatever exec.ts renames it to)
- `readMousePos()`: Replace `cliclick p:` with `xdotool getmouselocation`. Parse `x:N y:N screen:S window:W` instead of `N,N`.
- `axHitTest()`: Stub to return `null` with `// TODO: AT-SPI2 hit test`. Remove the JXA script.
- `simpleClickHandler()`: Replace `execCommand("cliclick", buildCliclickArgs(cmd, modifiers))` with xdotool equivalent. For each click type, build the xdotool command per the mapping table.
- Drag handler: Replace `dd:X1,Y1` + `w:MS` + `du:X2,Y2` with `xdotool mousemove X1 Y1 mousedown 1` + sleep + `xdotool mousemove X2 Y2 mouseup 1`.
- All AX imports (buildAXFindScript, etc.): Keep imports but note they'll be updated in Phase 5. If they cause build errors after Phase 1, stub them.

### Item 7: src/tools/keyboard.ts
- Replace `KEY_CODE_MAP` (numeric AppleScript codes) with X11 key name map:
  ```typescript
  const XDOTOOL_KEY_MAP: Record<string, string> = {
    "return": "Return", "tab": "Tab", "space": "space",
    "delete": "BackSpace", "backspace": "BackSpace",
    "esc": "Escape", "escape": "Escape",
    "fwd-delete": "Delete", "forward-delete": "Delete",
    "arrow-up": "Up", "arrow-down": "Down",
    "arrow-left": "Left", "arrow-right": "Right",
    "home": "Home", "end": "End",
    "page-up": "Page_Up", "page-down": "Page_Down",
    "f1": "F1", "f2": "F2", ... "f16": "F16",
    "enter": "KP_Enter",
  };
  ```
- Replace `MODIFIER_MAP` with `{ cmd: "super", ctrl: "ctrl", alt: "alt", shift: "shift" }`
- Remove `CLICLICK_NAMED_KEYS` set
- `pressKeyAppleScript()` → `pressKeyXdotool()`: Replace `osascript -e 'tell System Events to key code N using {mods}'` with `xdotool key [mod+]keyname`
- `buildASKeyAction()` → `buildXdotoolKeyAction()`: Return `xdotool key` string
- Type text: Replace clipboard paste via `pbcopyText` with `xclip -selection clipboard` + `xdotool key ctrl+v`
- Remove `import { pbcopyText } from "../utils/pbcopy.js"`
- AX field lookup imports: keep but they'll be stubbed until Phase 5

### Item 8: src/tools/scroll.ts
- Replace CGEvent JXA scroll with xdotool:
  ```typescript
  // Move mouse to position first
  await execCommand("xdotool", ["mousemove", String(x), String(y)]);
  // Scroll: button 4=up, 5=down, 6=left, 7=right
  const button = amount > 0 ? "5" : "4";
  const count = Math.abs(amount);
  if (smooth) {
    // 3-line chunks with delays
    const chunks = Math.ceil(count / 3);
    await execCommand("xdotool", ["click", "--repeat", String(chunks), "--delay", "30", button]);
  } else {
    await execCommand("xdotool", ["click", "--repeat", String(count), button]);
  }
  ```
- Horizontal: button "6" (left) or "7" (right)
- Modifiers: wrap with `xdotool keydown`/`keyup`
- toTop/toBottom: large scroll count (e.g., 500 clicks)
- Remove the entire `osascript -l JavaScript` CGEvent script

### Item 9: src/tools/clipboard.ts
- `get_clipboard`:
  - `text`: `xclip -selection clipboard -o`
  - `html`: `xclip -selection clipboard -t text/html -o`
  - `image`: `xclip -selection clipboard -t image/png -o` → pipe to Buffer → base64
  - `types`: `xclip -selection clipboard -t TARGETS -o`
  - `files`: `xclip -selection clipboard -t text/uri-list -o` → parse `file:///` URLs
  - `clear`: `echo -n '' | xclip -selection clipboard`
- `set_clipboard`:
  - `text`: spawn `xclip -selection clipboard`, write to stdin
  - `html`: `echo html | xclip -selection clipboard -t text/html`
  - `image`: `xclip -selection clipboard -t image/png -i filepath`
  - `file`/`files`: write `file:///path` lines as `text/uri-list`
- Remove all NSPasteboard JXA code

### Item 10: src/tools/screen.ts
- Replace JXA NSScreen query with `xrandr --current`
- Parse xrandr output: `OutputName connected [primary] WIDTHxHEIGHT+X+Y`
- Return array of `{ x, y, width, height }` for each connected display
- Dark mode: try `gsettings get org.gnome.desktop.interface color-scheme` → check for `prefer-dark`. Catch errors (not always available).
- Remove Dock info (autohide, position, tileSize) — Linux-irrelevant
- Keep screenshotScale computation

### Item 11: src/tools/shell.ts
- Change default shell from `/bin/zsh` to `/bin/bash`
- Replace notification: `osascript -e 'display notification ...'` → `notify-send "title" "message"`
- Everything else is platform-agnostic (spawn, timeout, retries, parseJSON, parseTable)

### Item 12: src/tools/notification.ts
- Replace `osascript -e 'display notification "${message}" with title "${title}"'` with `notify-send "${title}" "${message}"`
- Subtitle: append to message body (`notify-send "title" "subtitle\nmessage"`)
- Sound: remove (notify-send doesn't play sounds by default; could optionally add `paplay` but not needed)

### Item 13: src/tools/window/management.ts
- `open_app`: Replace `/usr/bin/open -a AppName` with direct launch: `which AppName && AppName &` or `xdg-open` for files/URLs. Background `-g` flag: already background with `&`. Wait for window: poll `xdotool search --name "AppName"`.
- `focus_window`: Replace `tell application "AppName" to activate` with `wmctrl -a "AppName"` or `xdotool search --name "AppName" windowactivate`
- `list_windows`: Replace JXA script with `wmctrl -l -p` + per-window `xdotool getwindowgeometry WID`. Get app name from `/proc/PID/comm`.
- `resize_window`: Replace AppleScript bounds setting with `wmctrl -r "title" -e 0,X,Y,W,H`. Minimize: `xdotool windowminimize`. Fullscreen: `wmctrl -r :ACTIVE: -b toggle,fullscreen`.
- `get_frontmost_app`: Replace JXA with `xdotool getactivewindow` + `getwindowname` + `getwindowpid` → `/proc/PID/comm`
- Keep: layout math (half/third/quarter screen), `jxaScreenBounds` → use xrandr equivalent

### Item 14: src/tools/window/window-actions.ts
- `close_window`: Replace AX close button click with `wmctrl -c "title"`
- `minimize_window`: Replace AX with `xdotool windowminimize WID`
- `fullscreen_window`: Replace AX with `wmctrl -r :ACTIVE: -b toggle,fullscreen`
- `quit_app`: Replace `osascript quit` with `kill PID` (SIGTERM). Force quit: `kill -9 PID`.

### Item 15: src/tools/wait.ts
- Update `activateApp` usage (already changed in exec.ts)
- `wait_for_change`: Replace `captureScreenHash` (already changed in capture.ts)
- Should work mostly as-is after Phase 1 changes

### Item 16: src/tools/screenshot.ts
- `screenshot` tool:
  - Full screen: `import -window root tmpFile`
  - Region: capture full, then `convert tmpFile -crop WxH+X+Y croppedFile`
  - App window: `xdotool search --name "app"` → `import -window WID tmpFile`
  - Display-specific: get display bounds from xrandr, crop to region
  - Cursor: use `scrot --cursor tmpFile` when cursor requested
  - Resize/quality/grayscale/dimensions: `convert`/`identify` per mapping table
- `screen_parse` tool:
  - OmniParser is unchanged (HTTP-based, platform-agnostic)
  - Screenshot capture changes as above
  - `queryAXElementsWithPositions`: stub until Phase 5
  - `clickAfter`/`rightClickAfter`: replace cliclick with xdotool

### Item 17: src/utils/atspi.ts (NEW FILE)
Create from scratch. Central AT-SPI2 client using `dbus-next`:
- Singleton bus connection with lazy init
- Functions: `connect()`, `getApplications()`, `getAccessibleTree()`, `findElementByText()`, `findAllElements()`, `getElementPosition()`, `getElementRole()`, `getElementText()`, `performAction()`, `getFocusedElement()`
- Cache element positions with 2s TTL
- See the port-atspi sub-agent for full API reference

### Items 18-23: AT-SPI2 Window Tools
These all follow the same pattern: replace AppleScript generation with `atspi.ts` function calls.
- `ax-helpers.ts`: Replace `buildAXFindScript` → `atspi.findElementByText()`, `buildAXFindAllScript` → `atspi.findAllElements()`, etc.
- `native-ui.ts`: Rewrite `ax_click`, `ax_action` to use new helpers
- `read-ui.ts`: Replace AppleScript tree traversal with `atspi.getAccessibleTree()`
- `dialog.ts`: Detect dialogs via AT-SPI2 ROLE_DIALOG. Change `Cmd+Shift+G` → `Ctrl+L` for file dialog.
- `menu.ts`: Traverse AT-SPI2 menu bar → menu → menu item
- `system.ts`: `open_spotlight` → `open_launcher` (rofi/xdg-open). Remove `navigate_system_pref` or simplify to `gnome-control-center`.

### Item 24: setup-linux.sh
```bash
#!/usr/bin/env bash
echo "Installing LinuxWright dependencies..."
sudo apt-get update && sudo apt-get install -y xdotool xclip wmctrl imagemagick scrot libnotify-bin xvfb at-spi2-core dbus-x11
npm install && npm run build
echo "LinuxWright installed. Add to Claude Desktop config:"
echo '  "linuxwright": { "command": "node", "args": ["'$(pwd)'/dist/index.js"] }'
```

### Item 25: test/smoke.cjs
- Remove Safari tool checks (safari_url, safari_js, etc.)
- Remove AppleScript tool checks (run_applescript)
- Update tool list to match Linux tools
- Add basic functional checks if running in Xvfb environment

---

## Test Results
_Updated each iteration_

## Key Lessons
_Accumulated during porting_
