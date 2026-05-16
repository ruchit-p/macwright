---
name: macwright
description: Use when controlling, setting up, developing, debugging, or extending the MacWright macOS desktop automation MCP server. Covers setup/doctor, permissions, visual fallback control, Accessibility API usage, mcporter calls, and reliability verification.
version: 1.0.0
author: MacWright
license: MIT
metadata:
  tags: [macos, desktop-automation, mcp, accessibility, screenshots, omniparser]
---

# MacWright Skill

## Overview

MacWright is an MCP server for native macOS desktop control. It provides tools for screenshots, mouse, keyboard, scroll, clipboard, windows, native Accessibility UI, Safari automation, AppleScript, and shell commands.

Use this skill when an agent needs to operate the Mac natively, debug MacWright, or improve its tools. The core principle is layered control: semantic Accessibility first, visual screen fallback second, raw mouse/keyboard as the last universal layer, and verification after every action.

## Quick Setup

```bash
cd <macwright-repo>
./setup.sh                         # install deps, build, run checks
./setup.sh --doctor                # checks only; no install/build
./setup.sh --open-settings         # open relevant macOS Privacy panes
./setup.sh --install-omniparser    # run omniparser/setup.sh too
./setup.sh --start-omniparser      # start OmniParser after checks
```

macOS permissions cannot be silently bypassed by normal scripts. The setup script preflights, opens the right Privacy panes, and verifies readiness, but the user must manually approve permissions and restart the controlling app.

Required permissions:

| Permission | Needed for |
|---|---|
| Accessibility | mouse, keyboard, scroll, AX read/click, window focus/resize via System Events |
| Screen Recording | screenshots, `screen_parse`, visual verification, `wait_for_change` |
| Input Monitoring / Automation prompts | may appear for keyboard events, Apple Events, or target apps |
| Safari JavaScript from Apple Events | Safari JS tools |

## Build and Test

```bash
npm run build
npm test
./setup.sh --doctor
```

`npm test` runs portable schema validation. Use `npm run test:macos-smoke` for native desktop smoke coverage on a configured Mac.

The MCP server runs from `dist/index.js`. After changing TypeScript, rebuild and restart any running MCP server before testing through MCP.

## Calling MacWright with mcporter

```bash
# List tools/schema
npx -y mcporter list --stdio "node $(pwd)/dist/index.js" --name macwright --schema --output json

# Call a tool
npx -y mcporter call --stdio "node $(pwd)/dist/index.js" --name macwright <tool> --args '{...}' --output json
```

## Native Control Decision Tree

1. If the app exposes useful Accessibility elements, use semantic tools:
   - `read_ui`
   - `ax_click`
   - `ax_action`
   - `wait_for_ui`
2. If AX is weak, custom-rendered, or incomplete, use visual fallback:
   - `screenshot`
   - `screen_parse`
   - coordinate `click`/`double_click`/`right_click`
   - `verifyChange`, `screenshotAfterClick`, `wait_for_change`
3. If neither semantic nor visual targeting is enough, use keyboard/mouse primitives:
   - `press_key`
   - `type_text`
   - `scroll`
   - hotkeys and clipboard
4. Always verify the result.

## Screen-First Visual Fallback Pattern

Use this for apps where Accessibility labels are missing or unreliable:

```json
{
  "app": "SomeApp",
  "text": "Save",
  "clickAfter": "Save",
  "waitAfterClick": 500,
  "verifyChange": true,
  "screenshotAfterClick": true
}
```

This parses the app visually, clicks the best matching element, waits, then verifies via screen hash and optional screenshot. It does not rely on AX labels after the target is visually found.

Caveats:
- `screen_parse` requires OmniParser running on port 8650.
- It is slower than AX tools.
- `clickedElement.screenChanged:false` is a signal for follow-up verification, not absolute proof the click failed.
- Prefer app/window/region screenshots to reduce image size and noise.

## Window Management Pattern

For `resize_window` and related window tools:

- Use System Events / Accessibility APIs for reads and writes.
- Avoid app-level JXA/AppleScript bounds APIs like `Application(app).windows[n].bounds`; they can hang for Finder and non-scriptable apps.
- Return requested and actual bounds.
- If macOS/app minimum size, menu bar, Dock, or fullscreen rules constrain the request, expose constraint info instead of treating it as silent failure.

Verification examples:

```bash
npx -y mcporter call --stdio "node $(pwd)/dist/index.js" --name macwright resize_window --args '{"app":"Finder","x":100,"y":156,"width":800,"height":600}' --output json
npx -y mcporter call --stdio "node $(pwd)/dist/index.js" --name macwright resize_window --args '{"app":"Finder","x":130}' --output json
npx -y mcporter call --stdio "node $(pwd)/dist/index.js" --name macwright resize_window --args '{"app":"DefinitelyNotARealAppXYZ","x":1}' --output json
```

## Development Patterns

- Add tools with `server.registerTool(...)` in the relevant `src/tools/**` module.
- Register new tool modules from `src/index.ts`.
- Use Zod input schemas with clear descriptions; agents rely heavily on schema text.
- Use shared helpers instead of duplicating behavior:
  - `execCommand`
  - `afterAction`
  - `captureScreenHash`
  - `getWindowBounds`
  - `activateApp`
- Return structured JSON text when possible.
- For action tools, support `wait`, `screenshot`, and/or visual verification when practical.
- Fail loudly with actionable errors for permission/setup problems.

## Verification for Screen/Visual Changes

```bash
npm run build
node test/screen-parse-schema.cjs
npm test
npm run test:macos-smoke
npx -y mcporter list --stdio "node $(pwd)/dist/index.js" --name macwright --schema --output json > /tmp/macwright-tools.json
python3 - <<'PY'
import json
j=json.load(open('/tmp/macwright-tools.json'))
t=next(t for t in j['tools'] if t['name']=='screen_parse')
props=t['inputSchema']['properties']
print({k: k in props for k in ['verifyChange','waitAfterClick','screenshotAfterClick']})
PY
```

## Common Pitfalls

1. Grant permissions to the controlling app that launches MacWright, not a random terminal.
2. Restart the controlling app after changing TCC permissions.
3. Coordinates are logical screen pixels, not Retina physical pixels.
4. Screenshot pixel coordinates may need `screenshotCoords:true` when fed back into click/scroll tools.
5. `focus_window` brings an app forward but does not focus a text field; click or AX-focus the field before typing.
6. Some successful actions produce no visible screen hash change; follow up with screenshot/AX read when needed.
7. Screen Recording is required for visual fallback. Without it, screen-based loops cannot be reliable.
8. OmniParser is optional but required for `screen_parse`.

## PR Checklist

Before opening a PR:

- [ ] `npm run build` passes.
- [ ] `npm test` passes.
- [ ] `npm run test:macos-smoke` passes if native desktop behavior changed.
- [ ] `./setup.sh --doctor` is considered for setup/permission changes.
- [ ] Relevant mcporter smoke calls pass for changed tools.
- [ ] Schema descriptions are clear enough for LLM/tool callers.
- [ ] No unrelated generated files or local dirty files are committed.
