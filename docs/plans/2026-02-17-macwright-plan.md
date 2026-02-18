# MacWright Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Build a TypeScript MCP server that gives Claude full desktop control on macOS via 18 tools (screenshot, mouse, keyboard, windows, clipboard, AppleScript).

**Architecture:** stdio-based MCP server using `@modelcontextprotocol/sdk`. Shells out to `screencapture` (built-in), `cliclick` (brew), `osascript` (built-in), and `pbcopy`/`pbpaste` (built-in) via `execFile` (never exec). Claude's own vision handles UI understanding.

**Tech Stack:** TypeScript, `@modelcontextprotocol/sdk`, `zod`, Node.js `child_process.execFile`

**Important:** All subprocess calls use `execFile` with argument arrays to prevent shell injection. Never use `exec`.

---

### Task 1: Project Scaffolding

**Files:**
- Create: `package.json`
- Create: `tsconfig.json`
- Create: `src/index.ts` (minimal server that starts)
- Create: `.gitignore`

**Step 1: Create package.json**

```json
{
  "name": "macwright",
  "version": "0.1.0",
  "description": "Mac desktop control MCP server for Claude",
  "type": "module",
  "main": "dist/index.js",
  "scripts": {
    "build": "tsc",
    "start": "node dist/index.js",
    "dev": "tsc --watch"
  },
  "dependencies": {
    "@modelcontextprotocol/sdk": "^1.12.0",
    "zod": "^3.25.0"
  },
  "devDependencies": {
    "@types/node": "^22.0.0",
    "typescript": "^5.8.0"
  }
}
```

**Step 2: Create tsconfig.json**

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "Node16",
    "moduleResolution": "Node16",
    "outDir": "dist",
    "rootDir": "src",
    "strict": true,
    "esModuleInterop": true,
    "skipLibCheck": true,
    "declaration": true
  },
  "include": ["src/**/*"]
}
```

**Step 3: Create .gitignore**

```
node_modules/
dist/
*.tgz
```

**Step 4: Create minimal src/index.ts**

```typescript
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";

const server = new McpServer({
  name: "macwright",
  version: "0.1.0",
});

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error("MacWright MCP server running on stdio");
}

main().catch((err) => {
  console.error("Fatal error:", err);
  process.exit(1);
});
```

**Step 5: Install dependencies and build**

Run: `npm install && npm run build`
Expected: Clean compile, `dist/index.js` exists.

**Step 6: Smoke-test the server**

Run: `echo '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2024-11-05","capabilities":{},"clientInfo":{"name":"test","version":"1.0"}}}' | node dist/index.js 2>/dev/null | head -c 500`
Expected: JSON response containing `"name":"macwright"`.

**Step 7: Install cliclick**

Run: `brew install cliclick`
Expected: `cliclick -V` prints a version number.

**Step 8: Commit**

```bash
git add package.json tsconfig.json src/index.ts .gitignore package-lock.json
git commit -m "feat: scaffold MacWright MCP server project"
```

---

### Task 2: Exec Utility

**Files:**
- Create: `src/utils/exec.ts`

This is the foundation. Every tool uses this to call external commands safely via execFile (not exec).

**Step 1: Create src/utils/exec.ts**

```typescript
import { execFile as execFileCb } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFileCb);

export interface ExecResult {
  stdout: string;
  stderr: string;
  exitCode: number;
}

export async function execCommand(
  command: string,
  args: string[],
  options?: { timeout?: number; input?: string }
): Promise<ExecResult> {
  try {
    const result = await execFileAsync(command, args, {
      timeout: options?.timeout ?? 10000,
      maxBuffer: 50 * 1024 * 1024,
      ...(options?.input !== undefined
        ? { input: options.input, stdio: ["pipe", "pipe", "pipe"] as unknown as undefined }
        : {}),
    });
    return { stdout: result.stdout, stderr: result.stderr, exitCode: 0 };
  } catch (err: unknown) {
    const e = err as { stdout?: string; stderr?: string; code?: number | string };
    return {
      stdout: e.stdout ?? "",
      stderr: e.stderr ?? String(err),
      exitCode: typeof e.code === "number" ? e.code : 1,
    };
  }
}
```

**Step 2: Build and verify**

Run: `npm run build`
Expected: Clean compile.

**Step 3: Commit**

```bash
git add src/utils/exec.ts
git commit -m "feat: add execFile utility for safe subprocess calls"
```

---

### Task 3: Screenshot Tool

**Files:**
- Create: `src/tools/screenshot.ts`
- Modify: `src/index.ts` (register tool)

**Step 1: Create src/tools/screenshot.ts**

```typescript
import { z } from "zod";
import { readFile, unlink } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { randomUUID } from "node:crypto";
import { execCommand } from "../utils/exec.js";

export const screenshotSchema = z.object({
  region: z
    .object({
      x: z.number().describe("X coordinate of top-left corner"),
      y: z.number().describe("Y coordinate of top-left corner"),
      width: z.number().describe("Width in pixels"),
      height: z.number().describe("Height in pixels"),
    })
    .optional()
    .describe("Optional region to capture. Omit for full screen."),
});

export type ScreenshotInput = z.infer<typeof screenshotSchema>;

export async function screenshot(input: ScreenshotInput) {
  const filePath = join(tmpdir(), `macwright-${randomUUID()}.png`);

  const args = ["-x", "-t", "png"];
  if (input.region) {
    const { x, y, width, height } = input.region;
    args.push("-R", `${x},${y},${width},${height}`);
  }
  args.push(filePath);

  const result = await execCommand("/usr/sbin/screencapture", args);
  if (result.exitCode !== 0) {
    return {
      content: [
        {
          type: "text" as const,
          text: `Screenshot failed: ${result.stderr}. Make sure Screen Recording permission is granted.`,
        },
      ],
    };
  }

  try {
    const imageBuffer = await readFile(filePath);
    const base64 = imageBuffer.toString("base64");
    await unlink(filePath).catch(() => {});

    const desc = input.region
      ? `Region: ${input.region.x},${input.region.y} ${input.region.width}x${input.region.height}`
      : "Full screen";

    return {
      content: [
        { type: "image" as const, data: base64, mimeType: "image/png" },
        { type: "text" as const, text: `Screenshot captured. ${desc}` },
      ],
    };
  } catch {
    return {
      content: [
        {
          type: "text" as const,
          text: "Screenshot file not created. Check Screen Recording permission in System Settings > Privacy & Security.",
        },
      ],
    };
  }
}
```

**Step 2: Register in src/index.ts**

Add imports and register the tool after server creation:

```typescript
import { screenshotSchema, screenshot } from "./tools/screenshot.js";

server.registerTool(
  "screenshot",
  {
    title: "Screenshot",
    description:
      "Take a screenshot of the full screen or a specific region. Returns a PNG image. Use this to see what is currently on screen before deciding where to click.",
    inputSchema: screenshotSchema,
  },
  async (input) => screenshot(input)
);
```

**Step 3: Build**

Run: `npm run build`
Expected: Clean compile.

**Step 4: Manual test via MCP inspector (optional)**

Run: `npx @modelcontextprotocol/inspector node dist/index.js`
Expected: Browser opens, shows `screenshot` tool, can invoke it.

**Step 5: Commit**

```bash
git add src/tools/screenshot.ts src/index.ts
git commit -m "feat: add screenshot tool"
```

---

### Task 4: Mouse Tools (click, double_click, right_click, move_mouse, drag)

**Files:**
- Create: `src/tools/mouse.ts`
- Modify: `src/index.ts` (register 5 tools)

**Step 1: Create src/tools/mouse.ts**

```typescript
import { z } from "zod";
import { execCommand } from "../utils/exec.js";

const CLICLICK = "cliclick";

const coordSchema = z.object({
  x: z.number().describe("X coordinate in screen pixels"),
  y: z.number().describe("Y coordinate in screen pixels"),
});

export const clickSchema = coordSchema;
export const doubleClickSchema = coordSchema;
export const rightClickSchema = coordSchema;
export const moveMouseSchema = coordSchema;

export const dragSchema = z.object({
  startX: z.number().describe("Starting X coordinate"),
  startY: z.number().describe("Starting Y coordinate"),
  endX: z.number().describe("Ending X coordinate"),
  endY: z.number().describe("Ending Y coordinate"),
});

async function cliclickAction(
  action: string
): Promise<{ content: Array<{ type: "text"; text: string }> }> {
  const result = await execCommand(CLICLICK, [action]);
  if (result.exitCode !== 0) {
    return {
      content: [
        {
          type: "text",
          text: `Action failed: ${result.stderr}. Ensure Accessibility permission is granted and cliclick is installed (brew install cliclick).`,
        },
      ],
    };
  }
  return {
    content: [{ type: "text", text: `Done: ${action}` }],
  };
}

export async function click(input: z.infer<typeof clickSchema>) {
  return cliclickAction(`c:${input.x},${input.y}`);
}

export async function doubleClick(input: z.infer<typeof doubleClickSchema>) {
  return cliclickAction(`dc:${input.x},${input.y}`);
}

export async function rightClick(input: z.infer<typeof rightClickSchema>) {
  return cliclickAction(`rc:${input.x},${input.y}`);
}

export async function moveMouse(input: z.infer<typeof moveMouseSchema>) {
  return cliclickAction(`m:${input.x},${input.y}`);
}

export async function drag(input: z.infer<typeof dragSchema>) {
  const result = await execCommand(CLICLICK, [
    `dd:${input.startX},${input.startY}`,
    `du:${input.endX},${input.endY}`,
  ]);
  if (result.exitCode !== 0) {
    return {
      content: [{ type: "text", text: `Drag failed: ${result.stderr}` }],
    };
  }
  return {
    content: [
      {
        type: "text",
        text: `Dragged from (${input.startX},${input.startY}) to (${input.endX},${input.endY})`,
      },
    ],
  };
}
```

**Step 2: Register all 5 mouse tools in src/index.ts**

```typescript
import {
  clickSchema, click,
  doubleClickSchema, doubleClick,
  rightClickSchema, rightClick,
  moveMouseSchema, moveMouse,
  dragSchema, drag,
} from "./tools/mouse.js";

server.registerTool("click", {
  title: "Click",
  description: "Left-click at the given screen coordinates (x, y). Use screenshot first to identify the target position.",
  inputSchema: clickSchema,
}, async (input) => click(input));

server.registerTool("double_click", {
  title: "Double Click",
  description: "Double-click at the given screen coordinates (x, y). Use for opening files, selecting words, etc.",
  inputSchema: doubleClickSchema,
}, async (input) => doubleClick(input));

server.registerTool("right_click", {
  title: "Right Click",
  description: "Right-click (context menu) at the given screen coordinates (x, y).",
  inputSchema: rightClickSchema,
}, async (input) => rightClick(input));

server.registerTool("move_mouse", {
  title: "Move Mouse",
  description: "Move the mouse cursor to screen coordinates (x, y) without clicking.",
  inputSchema: moveMouseSchema,
}, async (input) => moveMouse(input));

server.registerTool("drag", {
  title: "Drag",
  description: "Click and drag from (startX, startY) to (endX, endY). Use for moving windows, selecting text regions, slider controls.",
  inputSchema: dragSchema,
}, async (input) => drag(input));
```

**Step 3: Build**

Run: `npm run build`
Expected: Clean compile.

**Step 4: Commit**

```bash
git add src/tools/mouse.ts src/index.ts
git commit -m "feat: add mouse tools (click, double_click, right_click, move, drag)"
```

---

### Task 5: Keyboard Tools (type_text, press_key)

**Files:**
- Create: `src/tools/keyboard.ts`
- Modify: `src/index.ts` (register 2 tools)

**Step 1: Create src/tools/keyboard.ts**

```typescript
import { z } from "zod";
import { execCommand } from "../utils/exec.js";

const CLICLICK = "cliclick";

export const typeTextSchema = z.object({
  text: z
    .string()
    .describe(
      "The text to type. Each character is sent as a real keystroke, not pasted."
    ),
});

const MODIFIER_MAP: Record<string, string> = {
  cmd: "cmd", command: "cmd",
  ctrl: "ctrl", control: "ctrl",
  alt: "alt", option: "alt",
  shift: "shift",
  fn: "fn",
};

const KEY_MAP: Record<string, string> = {
  return: "return", enter: "return",
  tab: "tab",
  escape: "esc", esc: "esc",
  delete: "delete", backspace: "delete",
  forward_delete: "fwd-delete",
  space: "space",
  up: "arrow-up", down: "arrow-down",
  left: "arrow-left", right: "arrow-right",
  home: "home", end: "end",
  pageup: "page-up", pagedown: "page-down",
  f1: "f1", f2: "f2", f3: "f3", f4: "f4",
  f5: "f5", f6: "f6", f7: "f7", f8: "f8",
  f9: "f9", f10: "f10", f11: "f11", f12: "f12",
};

export const pressKeySchema = z.object({
  key: z
    .string()
    .describe(
      "Key to press. Named keys: return, tab, escape, delete, space, up, down, left, right, home, end, pageup, pagedown, f1-f12. Or a single character like 'a', 'z', '1'."
    ),
  modifiers: z
    .array(z.string())
    .optional()
    .describe(
      "Modifier keys to hold: cmd, ctrl, alt, shift. Example: ['cmd', 'shift'] for Cmd+Shift."
    ),
});

export async function typeText(input: z.infer<typeof typeTextSchema>) {
  const result = await execCommand(CLICLICK, [`t:${input.text}`]);
  if (result.exitCode !== 0) {
    return {
      content: [
        { type: "text" as const, text: `Type failed: ${result.stderr}` },
      ],
    };
  }
  return {
    content: [
      {
        type: "text" as const,
        text: `Typed ${input.text.length} characters`,
      },
    ],
  };
}

export async function pressKey(input: z.infer<typeof pressKeySchema>) {
  const keyName = KEY_MAP[input.key.toLowerCase()] ?? input.key;
  const mods = (input.modifiers ?? []).map(
    (m) => MODIFIER_MAP[m.toLowerCase()] ?? m
  );

  const actions: string[] = [];
  for (const mod of mods) actions.push(`kd:${mod}`);
  actions.push(`kp:${keyName}`);
  for (const mod of [...mods].reverse()) actions.push(`ku:${mod}`);

  const result = await execCommand(CLICLICK, actions);
  if (result.exitCode !== 0) {
    return {
      content: [
        { type: "text" as const, text: `Key press failed: ${result.stderr}` },
      ],
    };
  }

  const desc =
    mods.length > 0 ? `${mods.join("+")}+${keyName}` : keyName;
  return {
    content: [{ type: "text" as const, text: `Pressed: ${desc}` }],
  };
}
```

**Step 2: Register in src/index.ts**

```typescript
import {
  typeTextSchema, typeText,
  pressKeySchema, pressKey,
} from "./tools/keyboard.js";

server.registerTool("type_text", {
  title: "Type Text",
  description: "Type text using real keystrokes (not clipboard paste). Each character is pressed individually, like a human typing. Works in any focused application.",
  inputSchema: typeTextSchema,
}, async (input) => typeText(input));

server.registerTool("press_key", {
  title: "Press Key",
  description: "Press a key with optional modifiers. Use for keyboard shortcuts (e.g. Cmd+C), navigation (arrows, tab), or special keys (return, escape). Modifiers: cmd, ctrl, alt, shift.",
  inputSchema: pressKeySchema,
}, async (input) => pressKey(input));
```

**Step 3: Build**

Run: `npm run build`
Expected: Clean compile.

**Step 4: Commit**

```bash
git add src/tools/keyboard.ts src/index.ts
git commit -m "feat: add keyboard tools (type_text, press_key)"
```

---

### Task 6: Scroll Tool

**Files:**
- Create: `src/tools/scroll.ts`
- Modify: `src/index.ts`

**Step 1: Create src/tools/scroll.ts**

Uses cliclick to position the mouse, then JXA (JavaScript for Automation) to generate CGEvent scroll wheel events.

```typescript
import { z } from "zod";
import { execCommand } from "../utils/exec.js";

export const scrollSchema = z.object({
  x: z.number().describe("X coordinate to scroll at (mouse position)"),
  y: z.number().describe("Y coordinate to scroll at (mouse position)"),
  direction: z
    .enum(["up", "down", "left", "right"])
    .describe("Scroll direction"),
  amount: z
    .number()
    .default(3)
    .describe(
      "Number of scroll steps (default: 3). Higher = more scrolling."
    ),
});

export async function scroll(input: z.infer<typeof scrollSchema>) {
  // Move mouse to position first
  const moveResult = await execCommand("cliclick", [
    `m:${input.x},${input.y}`,
  ]);
  if (moveResult.exitCode !== 0) {
    return {
      content: [
        {
          type: "text" as const,
          text: `Failed to move mouse: ${moveResult.stderr}`,
        },
      ],
    };
  }

  let scrollY = 0;
  let scrollX = 0;
  switch (input.direction) {
    case "up":
      scrollY = input.amount;
      break;
    case "down":
      scrollY = -input.amount;
      break;
    case "left":
      scrollX = input.amount;
      break;
    case "right":
      scrollX = -input.amount;
      break;
  }

  // JXA to create scroll wheel events via CGEvent
  const script = [
    "ObjC.import('Quartz');",
    `var event = $.CGEventCreateScrollWheelEvent(null, 0, 2, ${scrollY}, ${scrollX});`,
    "$.CGEventPost($.kCGHIDEventTap, event);",
  ].join(" ");

  const result = await execCommand("/usr/bin/osascript", [
    "-l",
    "JavaScript",
    "-e",
    script,
  ]);
  if (result.exitCode !== 0) {
    return {
      content: [
        { type: "text" as const, text: `Scroll failed: ${result.stderr}` },
      ],
    };
  }

  return {
    content: [
      {
        type: "text" as const,
        text: `Scrolled ${input.direction} ${input.amount} steps at (${input.x},${input.y})`,
      },
    ],
  };
}
```

**Step 2: Register in src/index.ts**

```typescript
import { scrollSchema, scroll } from "./tools/scroll.js";

server.registerTool("scroll", {
  title: "Scroll",
  description: "Scroll at a screen position. Moves the mouse to (x, y) then scrolls in the given direction. Use amount to control distance (default 3).",
  inputSchema: scrollSchema,
}, async (input) => scroll(input));
```

**Step 3: Build**

Run: `npm run build`
Expected: Clean compile.

**Step 4: Commit**

```bash
git add src/tools/scroll.ts src/index.ts
git commit -m "feat: add scroll tool"
```

---

### Task 7: Window Management Tools

**Files:**
- Create: `src/tools/window.ts`
- Modify: `src/index.ts` (register 4 tools)

**Step 1: Create src/tools/window.ts**

```typescript
import { z } from "zod";
import { execCommand } from "../utils/exec.js";

export const openAppSchema = z.object({
  appName: z
    .string()
    .describe(
      "Application name, e.g. 'Safari', 'Finder', 'Terminal', 'Visual Studio Code'"
    ),
});

export const focusWindowSchema = z.object({
  appName: z
    .string()
    .describe("Application name to bring to front"),
});

export async function openApp(input: z.infer<typeof openAppSchema>) {
  const result = await execCommand("/usr/bin/open", ["-a", input.appName]);
  if (result.exitCode !== 0) {
    return {
      content: [
        {
          type: "text" as const,
          text: `Failed to open ${input.appName}: ${result.stderr}`,
        },
      ],
    };
  }
  return {
    content: [
      { type: "text" as const, text: `Opened ${input.appName}` },
    ],
  };
}

export async function focusWindow(
  input: z.infer<typeof focusWindowSchema>
) {
  const script = `tell application "${input.appName.replace(/"/g, '\\"')}" to activate`;
  const result = await execCommand("/usr/bin/osascript", ["-e", script]);
  if (result.exitCode !== 0) {
    return {
      content: [
        {
          type: "text" as const,
          text: `Failed to focus ${input.appName}: ${result.stderr}`,
        },
      ],
    };
  }
  return {
    content: [
      { type: "text" as const, text: `Focused ${input.appName}` },
    ],
  };
}

export async function listWindows() {
  const script = `
tell application "System Events"
  set windowList to ""
  repeat with proc in (every process whose visible is true)
    set appName to name of proc
    try
      repeat with w in (every window of proc)
        set winName to name of w
        set {xPos, yPos} to position of w
        set {winWidth, winHeight} to size of w
        set windowList to windowList & appName & " | " & winName & " | pos:" & xPos & "," & yPos & " | size:" & winWidth & "x" & winHeight & linefeed
      end repeat
    end try
  end repeat
  return windowList
end tell`;
  const result = await execCommand("/usr/bin/osascript", ["-e", script]);
  if (result.exitCode !== 0) {
    return {
      content: [
        {
          type: "text" as const,
          text: `Failed to list windows: ${result.stderr}`,
        },
      ],
    };
  }
  return {
    content: [
      {
        type: "text" as const,
        text: result.stdout.trim() || "No visible windows found",
      },
    ],
  };
}

export async function getFrontmostApp() {
  const script = `
tell application "System Events"
  set frontApp to first process whose frontmost is true
  set appName to name of frontApp
  set winName to ""
  try
    set winName to name of front window of frontApp
  end try
  return appName & " | " & winName
end tell`;
  const result = await execCommand("/usr/bin/osascript", ["-e", script]);
  if (result.exitCode !== 0) {
    return {
      content: [
        {
          type: "text" as const,
          text: `Failed to get frontmost app: ${result.stderr}`,
        },
      ],
    };
  }
  return {
    content: [{ type: "text" as const, text: result.stdout.trim() }],
  };
}
```

**Step 2: Register all 4 window tools in src/index.ts**

```typescript
import {
  openAppSchema, openApp,
  focusWindowSchema, focusWindow,
  listWindows,
  getFrontmostApp,
} from "./tools/window.js";

server.registerTool("open_app", {
  title: "Open App",
  description: "Launch a macOS application by name. Examples: 'Safari', 'Finder', 'Terminal', 'Visual Studio Code', 'Notes'.",
  inputSchema: openAppSchema,
}, async (input) => openApp(input));

server.registerTool("focus_window", {
  title: "Focus Window",
  description: "Bring an application's window to the front (activate it). Use list_windows first to see what's available.",
  inputSchema: focusWindowSchema,
}, async (input) => focusWindow(input));

server.registerTool("list_windows", {
  title: "List Windows",
  description: "List all visible windows with their app name, window title, position, and size. Use to understand what's on screen.",
  inputSchema: z.object({}),
}, async () => listWindows());

server.registerTool("get_frontmost_app", {
  title: "Get Frontmost App",
  description: "Get the name of the currently active (frontmost) application and its window title.",
  inputSchema: z.object({}),
}, async () => getFrontmostApp());
```

**Step 3: Build**

Run: `npm run build`
Expected: Clean compile.

**Step 4: Commit**

```bash
git add src/tools/window.ts src/index.ts
git commit -m "feat: add window management tools (open_app, focus_window, list_windows, get_frontmost_app)"
```

---

### Task 8: Screen Size, Clipboard, AppleScript, Wait Tools

**Files:**
- Create: `src/tools/screen.ts`
- Create: `src/tools/clipboard.ts`
- Create: `src/tools/applescript.ts`
- Create: `src/tools/wait.ts`
- Modify: `src/index.ts` (register 5 tools)

**Step 1: Create src/tools/screen.ts**

```typescript
import { z } from "zod";
import { execCommand } from "../utils/exec.js";

export async function getScreenSize() {
  const script = [
    "ObjC.import('AppKit');",
    "var screen = $.NSScreen.mainScreen;",
    "var frame = screen.frame;",
    "var sf = screen.backingScaleFactor;",
    "JSON.stringify({",
    "  width: frame.size.width,",
    "  height: frame.size.height,",
    "  scaleFactor: sf,",
    "  pixelWidth: frame.size.width * sf,",
    "  pixelHeight: frame.size.height * sf",
    "});",
  ].join(" ");

  const result = await execCommand("/usr/bin/osascript", [
    "-l", "JavaScript", "-e", script,
  ]);
  if (result.exitCode !== 0) {
    return {
      content: [
        {
          type: "text" as const,
          text: `Failed to get screen size: ${result.stderr}`,
        },
      ],
    };
  }
  return {
    content: [{ type: "text" as const, text: result.stdout.trim() }],
  };
}
```

**Step 2: Create src/tools/clipboard.ts**

```typescript
import { z } from "zod";
import { execCommand } from "../utils/exec.js";

export const setClipboardSchema = z.object({
  text: z.string().describe("Text to copy to the clipboard"),
});

export async function getClipboard() {
  const result = await execCommand("/usr/bin/pbpaste", []);
  return {
    content: [{ type: "text" as const, text: result.stdout }],
  };
}

export async function setClipboard(
  input: z.infer<typeof setClipboardSchema>
) {
  const result = await execCommand("/usr/bin/pbcopy", [], {
    input: input.text,
  });
  if (result.exitCode !== 0) {
    return {
      content: [
        {
          type: "text" as const,
          text: `Failed to set clipboard: ${result.stderr}`,
        },
      ],
    };
  }
  return {
    content: [
      {
        type: "text" as const,
        text: `Clipboard set (${input.text.length} chars)`,
      },
    ],
  };
}
```

**Step 3: Create src/tools/applescript.ts**

```typescript
import { z } from "zod";
import { execCommand } from "../utils/exec.js";

export const runAppleScriptSchema = z.object({
  script: z
    .string()
    .describe(
      "AppleScript code to execute. Use for advanced automation not covered by other tools."
    ),
});

export async function runAppleScript(
  input: z.infer<typeof runAppleScriptSchema>
) {
  const result = await execCommand("/usr/bin/osascript", ["-e", input.script], {
    timeout: 30000,
  });
  if (result.exitCode !== 0) {
    return {
      content: [
        {
          type: "text" as const,
          text: `AppleScript error: ${result.stderr}`,
        },
      ],
    };
  }
  return {
    content: [
      {
        type: "text" as const,
        text: result.stdout.trim() || "(no output)",
      },
    ],
  };
}
```

**Step 4: Create src/tools/wait.ts**

```typescript
import { z } from "zod";

export const waitSchema = z.object({
  ms: z
    .number()
    .min(0)
    .max(30000)
    .describe(
      "Milliseconds to wait (max 30000). Use to wait for UI animations or app startup."
    ),
});

export async function wait(input: z.infer<typeof waitSchema>) {
  await new Promise((resolve) => setTimeout(resolve, input.ms));
  return {
    content: [{ type: "text" as const, text: `Waited ${input.ms}ms` }],
  };
}
```

**Step 5: Register all 5 remaining tools in src/index.ts**

```typescript
import { getScreenSize } from "./tools/screen.js";
import { setClipboardSchema, getClipboard, setClipboard } from "./tools/clipboard.js";
import { runAppleScriptSchema, runAppleScript } from "./tools/applescript.js";
import { waitSchema, wait } from "./tools/wait.js";

server.registerTool("get_screen_size", {
  title: "Get Screen Size",
  description: "Get the main display resolution (points and pixels) and scale factor. Use to understand coordinate space before clicking.",
  inputSchema: z.object({}),
}, async () => getScreenSize());

server.registerTool("get_clipboard", {
  title: "Get Clipboard",
  description: "Read the current clipboard (pasteboard) contents as text.",
  inputSchema: z.object({}),
}, async () => getClipboard());

server.registerTool("set_clipboard", {
  title: "Set Clipboard",
  description: "Write text to the clipboard. Use before Cmd+V if you need to paste specific content.",
  inputSchema: setClipboardSchema,
}, async (input) => setClipboard(input));

server.registerTool("run_applescript", {
  title: "Run AppleScript",
  description: "Execute arbitrary AppleScript. Escape hatch for advanced automation: control any scriptable app, show dialogs, manipulate files. Returns script output.",
  inputSchema: runAppleScriptSchema,
}, async (input) => runAppleScript(input));

server.registerTool("wait", {
  title: "Wait",
  description: "Pause for a specified number of milliseconds. Use after actions that trigger animations or loading (e.g. opening an app, clicking a menu).",
  inputSchema: waitSchema,
}, async (input) => wait(input));
```

**Step 6: Build**

Run: `npm run build`
Expected: Clean compile. All 18 tools registered.

**Step 7: Full smoke test - list all tools**

Run: `echo -e '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2024-11-05","capabilities":{},"clientInfo":{"name":"test","version":"1.0"}}}\n{"jsonrpc":"2.0","id":2,"method":"tools/list","params":{}}' | node dist/index.js 2>/dev/null`
Expected: JSON listing all 18 tools.

**Step 8: Commit**

```bash
git add src/tools/screen.ts src/tools/clipboard.ts src/tools/applescript.ts src/tools/wait.ts src/index.ts
git commit -m "feat: add screen, clipboard, applescript, and wait tools (18/18 complete)"
```

---

### Task 9: Configure for Claude Code

**Step 1: Add MCP server to Claude Code settings**

Add to `~/.claude/settings.json` under `mcpServers`:

```json
{
  "macwright": {
    "command": "node",
    "args": ["/Users/mini/Documents/projects/macwright/dist/index.js"]
  }
}
```

**Step 2: Verify in a new Claude Code session**

Start a new Claude Code session and verify that the 18 macwright tools appear.

---

### Task 10: Self-Test via Ralph Loop

**Step 1: Start Ralph Loop for iterative testing and improvement**

Test each tool category in order:
1. `get_screen_size` - verify resolution data
2. `screenshot` - verify image returns and is readable
3. `list_windows` - verify window list
4. `get_frontmost_app` - verify active app
5. `open_app` - open Notes, verify with screenshot
6. `click` - click in Notes text area, verify
7. `type_text` - type "Hello MacWright", verify with screenshot
8. `press_key` - Cmd+A to select all, verify
9. `get_clipboard` / `set_clipboard` - round-trip test
10. `scroll` - scroll a document
11. `drag` - drag a window
12. `run_applescript` - display a dialog
13. `wait` - verify delay works

Fix any issues discovered during testing and commit fixes.
