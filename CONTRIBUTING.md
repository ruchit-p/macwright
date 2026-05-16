# Contributing to MacWright

Thanks for helping improve MacWright. The project is TypeScript on Node.js and targets macOS desktop automation through MCP.

## Setup

```bash
npm install
npm run build
npm run test:schema
```

On a Mac, run the permission doctor:

```bash
./setup.sh --doctor
```

## Test matrix

- `npm run test:schema`: cross-platform MCP startup and tool-catalog validation. Required for all PRs.
- `npm run test:macos-smoke`: native desktop smoke tests. Requires macOS, `cliclick`, and granted permissions.
- `./setup.sh --doctor`: verifies the controlling app can actually automate the desktop.

## Development guidelines

- Keep changes surgical and avoid unrelated formatting churn.
- Rebuild before testing MCP behavior: `npm run build`.
- Prefer semantic controls over coordinates: Safari DOM tools, then Accessibility API tools, then visual fallback, then raw input.
- Add or update tests when changing behavior.
- Tool descriptions matter. Include when to use the tool, coordinate system, required parameters, defaults, and verification guidance.
- Return actionable errors for missing macOS dependencies or permissions. Do not let missing executables become long timeouts.

## Pull requests

Please include:

- What changed and why.
- Commands run and results.
- Whether native macOS smoke testing was performed.
- Screenshots or logs for UI behavior changes when useful.

## Community standards

By participating in this project, you agree to follow the `CODE_OF_CONDUCT.md`.
