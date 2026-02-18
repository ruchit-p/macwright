# MacWright - Ralph Loop Build Prompt

You are building **MacWright**, a TypeScript MCP server that gives Claude full desktop control on macOS. You are in a Ralph Loop - this same prompt will be fed to you repeatedly. Your previous work persists in files and git history.

## First: Assess Current State

Before doing ANYTHING, run these checks:

```bash
# 1. What iteration am I on?
cat PROGRESS.md 2>/dev/null || echo "NO_PROGRESS_FILE"

# 2. Does it build?
npm run build 2>&1 | tail -5

# 3. What tools are registered? (if built)
echo '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2024-11-05","capabilities":{},"clientInfo":{"name":"test","version":"1.0"}}}
{"jsonrpc":"2.0","id":2,"method":"tools/list","params":{}}' | node dist/index.js 2>/dev/null | grep -o '"name":"[^"]*"' | sort
```

Read `PROGRESS.md` to understand what's been done. If it doesn't exist, you're on iteration 1.

## The Rules

1. **Fix before advance.** If `npm run build` fails, fix the build errors before doing anything else.
2. **One task per iteration.** Complete one task, test it, commit it, update PROGRESS.md, then exit.
3. **Always test.** After every change, run `npm run build`. After adding a tool, verify it appears in `tools/list`.
4. **Always commit.** Every iteration that changes code must end with a git commit.
5. **Update PROGRESS.md last.** After committing code, update PROGRESS.md with what you did and what's next.

## Task Priority Order

Work through these in order. Skip tasks already marked done in PROGRESS.md.

### Phase 1: Foundation
- [ ] **T1: Scaffold** - Create package.json, tsconfig.json, .gitignore, src/index.ts with empty McpServer. Run `npm install && npm run build`. Verify it compiles.
- [ ] **T2: Exec utility** - Create src/utils/exec.ts with `execCommand()` using `execFile` (NOT exec). Build.

### Phase 2: Core Tools (each is one task)
- [ ] **T3: screenshot** - src/tools/screenshot.ts. Uses `/usr/sbin/screencapture -x -t png`. Returns base64 image content. Register in index.ts.
- [ ] **T4: click** - src/tools/mouse.ts. Uses `cliclick c:x,y`. Register click in index.ts.
- [ ] **T5: double_click, right_click, move_mouse, drag** - Add to mouse.ts. `cliclick dc:`, `rc:`, `m:`, `dd:/du:`. Register all in index.ts.
- [ ] **T6: type_text** - src/tools/keyboard.ts. Uses `cliclick t:"text"`. Register in index.ts.
- [ ] **T7: press_key** - Add to keyboard.ts. Maps named keys (return, tab, escape, arrows, f1-f12) and modifiers (cmd, ctrl, alt, shift) to cliclick `kd:/kp:/ku:` commands. Register in index.ts.
- [ ] **T8: scroll** - src/tools/scroll.ts. Move mouse with cliclick, then JXA `CGEventCreateScrollWheelEvent` via osascript. Register in index.ts.

### Phase 3: Management Tools
- [ ] **T9: open_app** - src/tools/window.ts. Uses `/usr/bin/open -a`. Register in index.ts.
- [ ] **T10: focus_window, list_windows, get_frontmost_app** - Add to window.ts. Uses AppleScript via osascript. Register all in index.ts.
- [ ] **T11: get_screen_size** - src/tools/screen.ts. JXA with NSScreen. Register in index.ts.
- [ ] **T12: get_clipboard, set_clipboard** - src/tools/clipboard.ts. Uses pbpaste/pbcopy. Register in index.ts.
- [ ] **T13: run_applescript** - src/tools/applescript.ts. Uses osascript -e. Register in index.ts.
- [ ] **T14: wait** - src/tools/wait.ts. Simple setTimeout promise. Register in index.ts.

### Phase 4: Verification
- [ ] **T15: Full smoke test** - Verify all 18 tools appear in tools/list output. Fix any that are missing.
- [ ] **T16: MCP Inspector test** - Run `npx @modelcontextprotocol/inspector node dist/index.js` and document the result.

## Architecture Reference

```
src/
  index.ts              # McpServer setup, all tool registrations
  tools/
    screenshot.ts       # screencapture wrapper -> base64 PNG image
    mouse.ts            # click, double_click, right_click, move_mouse, drag
    keyboard.ts         # type_text, press_key
    scroll.ts           # scroll via JXA CGEvent
    window.ts           # open_app, focus_window, list_windows, get_frontmost_app
    screen.ts           # get_screen_size
    clipboard.ts        # get_clipboard, set_clipboard
    applescript.ts      # run_applescript
    wait.ts             # wait N ms
  utils/
    exec.ts             # execFile wrapper (NEVER use exec)
```

**MCP SDK pattern:**
```typescript
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

const server = new McpServer({ name: "macwright", version: "0.1.0" });

server.registerTool("tool_name", {
  title: "Tool Name",
  description: "What this tool does and when to use it.",
  inputSchema: z.object({ param: z.string() }),
}, async ({ param }) => {
  return { content: [{ type: "text", text: "result" }] };
});

const transport = new StdioServerTransport();
await server.connect(transport);
```

**For images (screenshot):**
```typescript
return {
  content: [
    { type: "image", data: base64String, mimeType: "image/png" },
    { type: "text", text: "Screenshot captured" },
  ],
};
```

**exec.ts pattern (MUST use execFile, NOT exec):**
```typescript
import { execFile as execFileCb } from "node:child_process";
import { promisify } from "node:util";
const execFileAsync = promisify(execFileCb);

export async function execCommand(cmd: string, args: string[], opts?: { timeout?: number; input?: string }) {
  try {
    const { stdout, stderr } = await execFileAsync(cmd, args, {
      timeout: opts?.timeout ?? 10000,
      maxBuffer: 50 * 1024 * 1024,
      ...(opts?.input !== undefined ? { input: opts.input } : {}),
    });
    return { stdout, stderr, exitCode: 0 };
  } catch (err: unknown) {
    const e = err as { stdout?: string; stderr?: string; code?: number | string };
    return { stdout: e.stdout ?? "", stderr: e.stderr ?? String(err), exitCode: typeof e.code === "number" ? e.code : 1 };
  }
}
```

**Tool descriptions should be optimized for Claude as the user.** Be specific about what each tool does, what parameters mean, and when to use it.

## cliclick Reference

```bash
cliclick c:x,y        # left click
cliclick dc:x,y       # double click
cliclick rc:x,y       # right click
cliclick m:x,y        # move mouse
cliclick dd:x1,y1 du:x2,y2  # drag
cliclick t:"text"     # type text
cliclick kp:return    # press key
cliclick kd:cmd kp:c ku:cmd  # Cmd+C
```

Named keys: `return`, `tab`, `esc`, `delete`, `fwd-delete`, `space`, `arrow-up`, `arrow-down`, `arrow-left`, `arrow-right`, `home`, `end`, `page-up`, `page-down`, `f1`-`f12`
Modifiers: `cmd`, `ctrl`, `alt`, `shift`, `fn`

## Completion

When ALL of these are true:
- `npm run build` succeeds
- tools/list returns exactly 18 tools
- All tasks T1-T16 are marked done in PROGRESS.md

Then output: `<promise>MACWRIGHT COMPLETE</promise>`

Until then, keep iterating. One task per iteration. Fix before advance.

## PROGRESS.md Format

```markdown
# MacWright Build Progress

## Completed
- [x] T1: Scaffold - iteration 1
- [x] T2: Exec utility - iteration 2

## Current
- [ ] T3: screenshot

## Issues
- (any problems encountered and how they were resolved)

## Iteration Count: 2
```
