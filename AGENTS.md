# MacWright Agent Guide

MacWright is an MCP server for native macOS desktop control. Use this file as the first-stop guide for any coding agent or LLM working in this repo.

## Project Basics

- Runtime: Node.js >= 18, TypeScript.
- Server entry: `src/index.ts`.
- Tool implementations: `src/tools/**`.
- Shared helpers: `src/utils/**`.
- Built server: `dist/index.js`.
- Build: `npm run build`.
- Portable schema test: `npm test`.
- Native macOS smoke test: `npm run test:macos-smoke`.
- Setup/doctor: `./setup.sh` and `./setup.sh --doctor`.

## Setup and Permissions

Run the setup/doctor script instead of guessing what is broken:

```bash
./setup.sh                         # install deps, build, run checks
./setup.sh --doctor                # checks only; no install/build
./setup.sh --open-settings         # open relevant macOS Privacy panes
./setup.sh --install-omniparser    # also run omniparser/setup.sh
./setup.sh --start-omniparser      # start OmniParser after checks
```

macOS TCC permissions cannot be silently bypassed by normal scripts. The setup script can preflight, open the right panes, and verify readiness, but the user must manually approve permissions and then restart the controlling app.

Required/important permissions:

| Permission | Needed for |
|---|---|
| Accessibility | mouse, keyboard, scroll, AX read/click, focus/resize window via System Events |
| Screen Recording | screenshots, `screen_parse`, visual verification, `wait_for_change` |
| Input Monitoring / Automation prompts | may be requested by macOS depending on controlling app, keyboard events, Apple Events, or target app |
| Safari JavaScript from Apple Events | Safari JS tools; enable Safari Develop menu + “Allow JavaScript from Apple Events” |

## Native Control Strategy

Do not assume one API works for every app. Use a layered strategy:

1. Accessibility API for semantic native UI control when the app exposes a useful AX tree.
2. Screen-first visual fallback when AX is weak: screenshot or `screen_parse` -> click/type/shortcut -> visual verification.
3. Raw mouse/keyboard/clipboard/hotkeys as the lowest-level universal layer.
4. Always verify the result with `verifyChange`, `screenshot`, `screenshotAfterClick`, `wait_for_change`, `read_ui`, or another parse.

For hard-to-control apps, prefer a screen-first action loop:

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

Treat `clickedElement.screenChanged:false` as a verification signal, not proof of failure. Some successful actions do not visibly change the sampled screen.

## Development Rules

- Make surgical changes. Do not reformat unrelated files.
- If changing behavior, add or update tests first when practical.
- Rebuild before testing MCP behavior: `npm run build`.
- Restart any running MCP server after rebuilding. The server runs from `dist/index.js`.
- Use existing helpers (`execCommand`, `afterAction`, `captureScreenHash`, `getWindowBounds`) instead of duplicating shell/AppleScript plumbing.
- For window bounds, prefer System Events / Accessibility reads and writes. Avoid app-level AppleScript/JXA bounds APIs because Finder and non-scriptable apps can hang or behave inconsistently.
- If macOS/app constraints clamp requested window bounds, report requested + actual bounds and expose constraint info instead of pretending exact success.

## Verification Matrix

Before opening a PR:

```bash
npm run build
npm test
./setup.sh --doctor
```

If changing native desktop behavior, also run:

```bash
npm run test:macos-smoke
```

If changing visual/screen behavior:

```bash
node test/screen-parse-schema.cjs
npx -y mcporter list --stdio "node $(pwd)/dist/index.js" --name macwright --schema --output json > /tmp/macwright-tools.json
python3 - <<'PY'
import json
j=json.load(open('/tmp/macwright-tools.json'))
t=next(t for t in j['tools'] if t['name']=='screen_parse')
props=t['inputSchema']['properties']
print({k: k in props for k in ['verifyChange','waitAfterClick','screenshotAfterClick']})
PY
```

If changing window management:

```bash
npx -y mcporter call --stdio "node $(pwd)/dist/index.js" --name macwright resize_window --args '{"app":"Finder","x":100,"y":156,"width":800,"height":600}' --output json
npx -y mcporter call --stdio "node $(pwd)/dist/index.js" --name macwright resize_window --args '{"app":"Finder","x":130}' --output json
npx -y mcporter call --stdio "node $(pwd)/dist/index.js" --name macwright resize_window --args '{"app":"DefinitelyNotARealAppXYZ","x":1}' --output json
```

## Common Pitfalls

- Accessibility permission must be granted to the app launching MacWright, not just to “Terminal” in general.
- TCC permission changes often require restarting the controlling app.
- Coordinates are logical screen pixels, not Retina physical pixels.
- Screenshot outputs may be resized; use `screenshotCoords:true` when feeding screenshot pixel coordinates back into click/scroll tools.
- `screen_parse` requires OmniParser on port 8650.
- `screen_parse` can be slower than AX; use it when visual fallback is worth the latency.
- Large screenshot/image responses are expensive for LLM contexts; prefer region screenshots or tool-level verification when possible.
