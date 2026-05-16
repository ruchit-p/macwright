# MacWright

## What Is This?

MacWright is an MCP server for reliable native macOS desktop control from AI agents. It targets macOS, uses Node.js and TypeScript, and exposes tools for screenshots, mouse, keyboard, scroll, clipboard, window management, native Accessibility UI automation, Safari automation, AppleScript, shell commands, notifications, waits, and visual UI parsing.

This is not a Linux desktop automation server. The core tools depend on macOS APIs and commands such as Accessibility/System Events, AppleScript/JXA, Safari Apple Events, `screencapture`, `pbcopy`/`pbpaste`, and `cliclick`.

## Key Commands

- Build: `npm run build`
- Portable schema validation: `npm test`
- Native macOS smoke tests: `npm run test:macos-smoke`
- Setup and permission doctor: `./setup.sh`
- Checks only: `./setup.sh --doctor`
- Open macOS Privacy panes: `./setup.sh --open-settings`

## Requirements

- macOS, tested on Apple Silicon.
- Node.js >= 18.
- `cliclick`, installed by `./setup.sh` or manually with `brew install cliclick`.
- Optional OmniParser server on port 8650 for `screen_parse`.

Required macOS permissions are granted to the app that launches MacWright, not to MacWright itself:

- Accessibility for mouse, keyboard, scroll, native UI reads/clicks, and window control.
- Screen Recording for screenshots, visual verification, `wait_for_change`, and `screen_parse`.
- Automation prompts for AppleScript, System Events, Safari, and app-specific control.
- Input Monitoring may be requested by macOS for some keyboard/input paths.
- Safari JavaScript from Apple Events is required for Safari JS tools.

After changing macOS privacy permissions, restart the controlling app before retesting.

## Architecture

- Server entry: `src/index.ts`.
- Tool implementations: `src/tools/**`.
- Shared helpers: `src/utils/**`.
- Built server: `dist/index.js`.
- Tools are registered through `registerXxxTools(server)` functions.
- Tool inputs use Zod schemas; descriptions are part of the public MCP contract and should stay clear and actionable.

## Native Control Strategy

Prefer the highest-level reliable path:

1. Safari DOM tools for web pages.
2. Accessibility API tools for native macOS UI when the AX tree is useful.
3. Screenshot or `screen_parse` visual fallback when AX is weak.
4. Raw mouse, keyboard, clipboard, and hotkeys as the universal fallback.
5. Verify important actions with `wait_for_ui`, `wait_for_change`, screenshots, `verifyChange`, or a follow-up read.

Coordinates are logical macOS screen pixels, not Retina physical pixels. When using coordinates from a resized screenshot, pass `screenshotCoords:true` where supported.

## Development Rules

- Keep changes surgical; do not reformat unrelated files.
- Rebuild before testing MCP behavior: `npm run build`.
- Restart any running MCP server after rebuilding.
- Use existing helpers such as `execCommand`, `afterAction`, `captureScreenHash`, `getWindowBounds`, and `activateApp`.
- Return actionable errors for missing macOS dependencies or permissions.
- If macOS or an app clamps requested window bounds, report requested and actual bounds rather than pretending exact sizing worked.

## Verification

Before opening a PR, run:

```bash
npm run build
npm test
./setup.sh --doctor
```

For native behavior changes, also run on a configured Mac:

```bash
npm run test:macos-smoke
```

For visual/screen behavior changes, include:

```bash
node test/screen-parse-schema.cjs
npx -y mcporter list --stdio "node $(pwd)/dist/index.js" --name macwright --schema --output json > /tmp/macwright-tools.json
```
