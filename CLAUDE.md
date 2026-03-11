# LinuxWright

## What is this?
LinuxWright is a Linux MCP server for desktop automation, ported from MacWright (macOS).
Target: X11 (Xvfb for headless), Ubuntu.

## Porting Loop
This project is being ported via ralph-loop. Read `progress.md` for:
- Current porting status (which files are done/remaining)
- Linux command equivalents for every macOS API
- Per-file porting instructions
- Test results and lessons learned

## Key Commands
- Build: `npm run build`
- Test: `npm test`
- Docker test: `docker compose run --rm test`
- Docker shell: `docker compose run --rm shell`

## Architecture
- MCP server using @modelcontextprotocol/sdk
- Tools registered via `registerXxxTools(server)` pattern
- Each tool: Zod schema → async handler → textResult/errorResult
- Platform commands via `execCommand()` in src/utils/exec.ts

## Linux Tools
- Mouse/keyboard: xdotool
- Screenshots: import (ImageMagick) + convert/identify
- Clipboard: xclip -selection clipboard
- Windows: wmctrl + xdotool
- Screen info: xrandr
- Accessibility: AT-SPI2 via dbus-next
- Browser: Playwright CLI+Skills (npx playwright-cli)
- Shell: /bin/bash
- Notifications: notify-send

## Browser Automation
Do NOT create Safari-equivalent tools. Browser automation is handled by:
- Playwright CLI+Skills (`npx playwright-cli open/click/type/snapshot/...`)
- The existing Playwright MCP plugin (already installed)

## Sub-agents
Custom sub-agents in .claude/agents/ for parallel porting:
- port-file: General file porter (any non-AT-SPI2 file)
- port-atspi: AT-SPI2 specialist (accessibility tools)
- verify-build: Build verifier
- verify-docker: Docker test runner
- cleanup: File remover and import fixer
