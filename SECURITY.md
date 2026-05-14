# Security Policy

MacWright is local-first macOS automation software. It does not require a hosted service, but it can control your desktop, read UI state, take screenshots, access the clipboard, and run shell commands when an MCP client invokes those tools.

## Supported versions

Until the project reaches 1.0, security fixes target the latest `main` branch.

## Reporting a vulnerability

Please report security issues privately instead of opening a public issue with exploit details.

- Preferred: use GitHub private vulnerability reporting if it is enabled for this repository; otherwise email the maintainer listed in the GitHub profile for this repository.
- Include: affected commit/version, macOS version, steps to reproduce, impact, and whether the issue requires local user approval/TCC permissions.

## Security model

MacWright assumes:

- The user intentionally configured an MCP client to launch MacWright.
- macOS TCC permissions are granted manually by the user to the controlling app.
- MCP clients and models are trusted to request tools on the user's behalf.

MacWright does not try to bypass macOS permissions. If Accessibility, Screen Recording, Automation, or Safari JavaScript-from-Apple-Events permissions are missing, tools should fail or return guidance rather than silently escalating.

## High-risk tools

These tools can have broad local effects and should be exposed only to trusted MCP clients:

- `run_shell`
- `run_applescript`
- Mouse/keyboard tools such as `click`, `type_text`, `press_key`, `drag`
- Screenshot and screen parsing tools
- Clipboard tools

For safer deployments, configure your MCP client or agent policy to require approval before high-impact tool calls.
