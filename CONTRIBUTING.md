# Contributing to MacWright

Thanks for helping improve MacWright. This project controls a real macOS desktop, so reliability and explicit verification matter more than clever abstractions.

## Development setup

```bash
npm install
npm run build
./setup.sh --doctor
```

Required local permissions depend on what you are testing:

- Accessibility: mouse, keyboard, scroll, AX/native UI, focus/resize window tools
- Screen Recording: screenshots, `screen_parse`, visual verification, `wait_for_change`
- Safari "Allow JavaScript from Apple Events": Safari JS tools
- OmniParser on port 8650: `screen_parse` only

## Before opening a PR

Run the checks that match your change:

```bash
npm run ci       # build + schema checks, safe in CI
npm test         # local real-desktop smoke suite
./setup.sh --doctor
```

If you changed screen parsing or visual fallback behavior, also run:

```bash
node test/screen-parse-schema.cjs
npx -y mcporter list --stdio "node $(pwd)/dist/index.js" --name macwright --schema --output json > /tmp/macwright-tools.json
```

If you changed window management, verify real behavior through mcporter, for example:

```bash
npx -y mcporter call --stdio "node $(pwd)/dist/index.js" --name macwright resize_window --args '{"app":"Finder","x":100,"y":156,"width":800,"height":600}' --output json
npx -y mcporter call --stdio "node $(pwd)/dist/index.js" --name macwright resize_window --args '{"app":"Finder","x":130}' --output json
npx -y mcporter call --stdio "node $(pwd)/dist/index.js" --name macwright resize_window --args '{"app":"DefinitelyNotARealAppXYZ","x":1}' --output json
```

## Community standards

By participating in this project, you agree to follow the `CODE_OF_CONDUCT.md`.

## Coding guidelines

- Keep changes surgical and easy to review.
- Reuse shared helpers in `src/utils/**` and `src/tools/window/ax-helpers.ts`.
- Prefer semantic Accessibility automation where possible, visual/screen-first fallback when AX is weak, and raw coordinates only as the last universal layer.
- Always expose verification signals when a tool mutates UI state: screenshot, `verifyChange`, `confirmText`, returned bounds, or another observable state.
- Do not claim exact window bounds if macOS or the app clamps the request; return requested and actual values.
- Avoid introducing dependencies unless they materially improve reliability.

## CI note

GitHub Actions cannot grant macOS TCC permissions the way a real local agent session can. CI therefore runs build and MCP schema checks. The real desktop smoke suite remains a local release gate.
