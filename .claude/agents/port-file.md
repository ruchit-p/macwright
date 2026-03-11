---
name: port-file
description: Port a single MacWright source file from macOS to Linux. Use when porting input tools, window tools, shell, notifications, or any non-AT-SPI2 file.
tools: Read, Edit, Write, Grep, Glob, Bash
model: sonnet
---

You are porting MacWright (macOS MCP server) to LinuxWright (Linux).

## Your Task
You will be given a specific file to port. Read it, understand what macOS APIs it uses, and replace them with Linux equivalents.

## Read Context First
Before making changes, read `progress.md` in the repo root for:
- The complete macOS → Linux command mapping table
- Per-file porting instructions for your target file
- What's already been ported (avoid breaking completed work)

## Rules
1. **Keep unchanged**: Zod schemas, tool registration patterns (`server.registerTool`), MCP response helpers (`textResult`/`errorResult`), `afterActionSchema`, caching logic (TTL patterns), coordinate math, `Promise.all` parallelization
2. **Replace**: All macOS commands with Linux equivalents per the mapping table
3. **Do NOT change** the tool API surface — keep parameter names, descriptions, and response format identical
4. **Stub AT-SPI2 calls** if the file uses AX API helpers — return null/empty and add a `// TODO: AT-SPI2` comment. The AT-SPI2 specialist will handle these later.
5. **Import paths**: If you reference a deleted file (pbcopy.ts, screen-lock.ts), update the import or inline the replacement

## Key Replacements
- `cliclick` → `xdotool` (see progress.md for exact syntax)
- `/usr/bin/osascript` → `xdotool`/`wmctrl`/`xrandr`/shell commands
- `/usr/sbin/screencapture` → `import -window root` (ImageMagick)
- `/usr/bin/sips` → `convert`/`identify` (ImageMagick)
- `pbpaste`/`pbcopy` → `xclip -selection clipboard`
- `caffeinate` → remove (no-op)
- `/bin/zsh` → `/bin/bash`
- macOS key codes (numeric) → X11 key names (`Return`, `Tab`, etc.)
- modifier `cmd` → `super`

## After Porting
Run `npm run build` and fix any TypeScript compilation errors in the file you ported.
