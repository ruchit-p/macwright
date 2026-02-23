import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { execCommand } from "../utils/exec.js";
import { afterAction, afterActionSchema } from "../utils/capture.js";

// Cache all display bounds for coordinate validation (logical pixels)
type DisplayBounds = { x: number; y: number; w: number; h: number };
let _allDisplays: DisplayBounds[] | null = null;
async function getAllDisplayBounds(): Promise<DisplayBounds[]> {
  if (_allDisplays) return _allDisplays;
  try {
    const r = await execCommand("/usr/bin/osascript", ["-l", "JavaScript", "-e",
      `ObjC.import('AppKit');var ss=$.NSScreen.screens;var r=[];var mh=ss.objectAtIndex(0).frame.size.height;for(var i=0;i<ss.count;i++){var f=ss.objectAtIndex(i).frame;r.push({x:f.origin.x,y:mh-f.origin.y-f.size.height,w:f.size.width,h:f.size.height})}JSON.stringify(r)`
    ], { timeout: 3000 });
    if (r.exitCode === 0) _allDisplays = JSON.parse(r.stdout.trim());
  } catch { /* ignore */ }
  return _allDisplays || [{ x: 0, y: 0, w: 1728, h: 952 }];
}

function coordWarning(x: number, y: number, displays: DisplayBounds[]): string {
  // Check if coords fall on ANY display
  for (const d of displays) {
    if (x >= d.x && y >= d.y && x <= d.x + d.w && y <= d.y + d.h) {
      return "";
    }
  }
  const main = displays[0];
  return ` (WARNING: coords outside all displays — main is ${main.w}×${main.h}. If using screenshot coords, convert: screen_x = screenshot_x / scale)`;
}

// Activate target app if specified
async function activateApp(app?: string): Promise<void> {
  if (app) {
    await execCommand("/usr/bin/osascript", ["-e",
      `tell application "System Events" to set frontmost of process ${JSON.stringify(app)} to true`
    ], { timeout: 3000 });
  }
}

// cliclick modifier key names
const CLICLICK_MOD_MAP: Record<string, string> = {
  cmd: "cmd", ctrl: "ctrl", alt: "alt", shift: "shift", fn: "fn",
};

// Build cliclick args with modifier key down/up wrapping
function buildClickArgs(clickCmd: string, modifiers?: string[]): string[] {
  const args: string[] = [];
  if (modifiers && modifiers.length > 0) {
    for (const mod of modifiers) args.push(`kd:${CLICLICK_MOD_MAP[mod] || mod}`);
  }
  args.push(clickCmd);
  if (modifiers && modifiers.length > 0) {
    for (const mod of [...modifiers].reverse()) args.push(`ku:${CLICLICK_MOD_MAP[mod] || mod}`);
  }
  return args;
}

const modifiersSchema = z.array(z.enum(["cmd", "ctrl", "alt", "shift", "fn"])).optional()
  .describe("Modifier keys to hold while clicking (e.g. ['cmd'] for Cmd-click, ['shift'] for Shift-click)");
const appSchema = z.string().optional()
  .describe("App to click in. If provided, activates this app first to ensure it's frontmost.");

// Resolve window-relative coordinates to absolute screen coords
async function resolveWindowRelative(rawX: number, rawY: number, app?: string, windowRelative?: boolean): Promise<[number, number]> {
  if (!windowRelative || !app) return [rawX, rawY];
  const winScript = `tell application "System Events" to tell process ${JSON.stringify(app)} to get position of window 1`;
  const wr = await execCommand("/usr/bin/osascript", ["-e", winScript], { timeout: 3000 });
  if (wr.exitCode === 0) {
    const nums = wr.stdout.match(/-?\d+/g)?.map(Number);
    if (nums && nums.length >= 2) return [nums[0] + rawX, nums[1] + rawY];
  }
  return [rawX, rawY];
}

export function registerMouseTools(server: McpServer) {
  server.registerTool(
    "click",
    {
      title: "Click",
      description:
        "Perform a left mouse click at the specified screen coordinates (x, y). Coordinates are in LOGICAL screen pixels (not screenshot pixels). If you captured a screenshot at 1280px width on a 1728px screen, multiply screenshot coords by 1728/1280 = 1.35. " +
        "Use modifiers for Cmd-click (select multiple items), Shift-click (extend selection), etc.",
      inputSchema: z.object({
        x: z.number().describe("X coordinate in screen pixels"),
        y: z.number().describe("Y coordinate in screen pixels"),
        windowRelative: z.boolean().optional()
          .describe("If true with 'app', x/y are relative to the app window's top-left corner instead of absolute screen coordinates. Useful when working with known positions within a specific app window."),
        hitTest: z.boolean().optional()
          .describe("If true, verify the click target by doing an AX hit-test at the coordinates. Reports what app/element is at that position."),
        holdDuration: z.number().int().min(100).max(5000).optional()
          .describe("Hold mouse button for this many ms before releasing. Triggers long-press/force-click menus in Dock, toolbar items, etc. Uses mousedown-wait-mouseup pattern."),
        count: z.number().int().min(1).max(20).optional()
          .describe("Click this many times with 100ms delay between. Useful for stepper buttons, increment/decrement controls. Default: 1."),
        modifiers: modifiersSchema,
        app: appSchema,
        ...afterActionSchema,
      }),
    },
    async ({ x: rawX, y: rawY, windowRelative, hitTest, holdDuration, count: clickCount, modifiers, app, wait, screenshot }) => {
      await activateApp(app);
      const [x, y] = await resolveWindowRelative(rawX, rawY, app, windowRelative);
      const displays = await getAllDisplayBounds();
      // Long-press: mousedown, wait, mouseup (instead of click)
      const clickCmd = holdDuration
        ? [`dd:${x},${y}`, `w:${holdDuration}`, `du:${x},${y}`]
        : [`c:${x},${y}`];
      const args = holdDuration
        ? [...(modifiers?.length ? modifiers.map(m => `kd:${CLICLICK_MOD_MAP[m] || m}`) : []), ...clickCmd, ...(modifiers?.length ? [...modifiers].reverse().map(m => `ku:${CLICLICK_MOD_MAP[m] || m}`) : [])]
        : buildClickArgs(`c:${x},${y}`, modifiers);
      const totalClicks = clickCount ?? 1;
      for (let ci = 0; ci < totalClicks; ci++) {
        if (ci > 0) await new Promise(r => setTimeout(r, 100));
        const result = await execCommand("cliclick", args);
        if (result.exitCode !== 0) {
          return {
            content: [{ type: "text", text: `Click ${ci + 1}/${totalClicks} failed: ${result.stderr}` }],
            isError: true,
          };
        }
      }
      const extra = await afterAction(wait, screenshot);
      const warn = coordWarning(x, y, displays);
      const modStr = modifiers?.length ? ` [${modifiers.join("+")}]` : "";
      let hitInfo = "";
      if (hitTest) {
        try {
          const axScript = `ObjC.import('AppKit');ObjC.import('ApplicationServices');` +
            `var el=$.AXUIElementCreateSystemWide();var ref=Ref();` +
            `$.AXUIElementCopyElementAtPosition(el,${x},${y},ref);` +
            `var hit=ref[0];if(hit){var pid=Ref();$.AXUIElementGetPid(hit,pid);` +
            `var app=$.NSRunningApplication.runningApplicationWithProcessIdentifier(pid[0]);` +
            `var n=app.localizedName.js;var r=Ref();` +
            `$.AXUIElementCopyAttributeValue(hit,$.kAXRoleAttribute,r);` +
            `var role=ObjC.unwrap(r[0])||'';var t=Ref();` +
            `$.AXUIElementCopyAttributeValue(hit,$.kAXTitleAttribute,t);` +
            `var title=ObjC.unwrap(t[0])||'';JSON.stringify({app:n,role:role,title:title})}else{'null'}`;
          const axR = await execCommand("/usr/bin/osascript", ["-l", "JavaScript", "-e", axScript], { timeout: 3000 });
          if (axR.exitCode === 0 && axR.stdout.trim() !== "null") {
            const info = JSON.parse(axR.stdout.trim());
            hitInfo = ` — hit: ${info.role}${info.title ? ` "${info.title}"` : ""} in ${info.app}`;
          }
        } catch { /* ignore */ }
      }
      return {
        content: [{ type: "text", text: `Clicked${totalClicks > 1 ? ` ${totalClicks}x` : ""} at (${x}, ${y})${modStr}${hitInfo}${warn}` }, ...extra],
      };
    }
  );

  server.registerTool(
    "double_click",
    {
      title: "Double Click",
      description:
        "Perform a double left-click at the specified screen coordinates. Useful for opening files, selecting words, etc.",
      inputSchema: z.object({
        x: z.number().describe("X coordinate in screen pixels"),
        y: z.number().describe("Y coordinate in screen pixels"),
        windowRelative: z.boolean().optional()
          .describe("If true with 'app', x/y are relative to the app window's top-left corner."),
        modifiers: modifiersSchema,
        app: appSchema,
        ...afterActionSchema,
      }),
    },
    async ({ x: rawX, y: rawY, windowRelative, modifiers, app, wait, screenshot }) => {
      await activateApp(app);
      const [x, y] = await resolveWindowRelative(rawX, rawY, app, windowRelative);
      const displays = await getAllDisplayBounds();
      const args = buildClickArgs(`dc:${x},${y}`, modifiers);
      const result = await execCommand("cliclick", args);
      if (result.exitCode !== 0) {
        return {
          content: [
            { type: "text", text: `Double click failed: ${result.stderr}` },
          ],
          isError: true,
        };
      }
      const extra = await afterAction(wait, screenshot);
      const warn = coordWarning(x, y, displays);
      const modStr = modifiers?.length ? ` [${modifiers.join("+")}]` : "";
      return {
        content: [{ type: "text", text: `Double-clicked at (${x}, ${y})${modStr}${warn}` }, ...extra],
      };
    }
  );

  server.registerTool(
    "right_click",
    {
      title: "Right Click",
      description:
        "Perform a right-click (context menu click) at the specified screen coordinates.",
      inputSchema: z.object({
        x: z.number().describe("X coordinate in screen pixels"),
        y: z.number().describe("Y coordinate in screen pixels"),
        windowRelative: z.boolean().optional()
          .describe("If true with 'app', x/y are relative to the app window's top-left corner."),
        modifiers: modifiersSchema,
        app: appSchema,
        ...afterActionSchema,
      }),
    },
    async ({ x: rawX, y: rawY, windowRelative, modifiers, app, wait, screenshot }) => {
      await activateApp(app);
      const [x, y] = await resolveWindowRelative(rawX, rawY, app, windowRelative);
      const displays = await getAllDisplayBounds();
      const args = buildClickArgs(`rc:${x},${y}`, modifiers);
      const result = await execCommand("cliclick", args);
      if (result.exitCode !== 0) {
        return {
          content: [
            { type: "text", text: `Right click failed: ${result.stderr}` },
          ],
          isError: true,
        };
      }
      const extra = await afterAction(wait, screenshot);
      const warn = coordWarning(x, y, displays);
      const modStr = modifiers?.length ? ` [${modifiers.join("+")}]` : "";
      return {
        content: [{ type: "text", text: `Right-clicked at (${x}, ${y})${modStr}${warn}` }, ...extra],
      };
    }
  );

  server.registerTool(
    "triple_click",
    {
      title: "Triple Click",
      description:
        "Perform a triple-click at the specified screen coordinates. Selects an entire line or paragraph in text editors and text fields.",
      inputSchema: z.object({
        x: z.number().describe("X coordinate in screen pixels"),
        y: z.number().describe("Y coordinate in screen pixels"),
        windowRelative: z.boolean().optional()
          .describe("If true with 'app', x/y are relative to the app window's top-left corner."),
        modifiers: modifiersSchema,
        app: appSchema,
        ...afterActionSchema,
      }),
    },
    async ({ x: rawX, y: rawY, windowRelative, modifiers, app, wait, screenshot }) => {
      await activateApp(app);
      const [x, y] = await resolveWindowRelative(rawX, rawY, app, windowRelative);
      const displays = await getAllDisplayBounds();
      const args = buildClickArgs(`tc:${x},${y}`, modifiers);
      const result = await execCommand("cliclick", args);
      if (result.exitCode !== 0) {
        return {
          content: [
            { type: "text", text: `Triple click failed: ${result.stderr}` },
          ],
          isError: true,
        };
      }
      const extra = await afterAction(wait, screenshot);
      const warn = coordWarning(x, y, displays);
      const modStr = modifiers?.length ? ` [${modifiers.join("+")}]` : "";
      return {
        content: [{ type: "text", text: `Triple-clicked at (${x}, ${y})${modStr}${warn}` }, ...extra],
      };
    }
  );

  server.registerTool(
    "move_mouse",
    {
      title: "Move Mouse",
      description:
        "Move the mouse cursor to the specified screen coordinates without clicking. " +
        "Use dx/dy for relative movement from current position.",
      inputSchema: z.object({
        x: z.number().optional().describe("Absolute X coordinate. Omit if using dx/dy."),
        y: z.number().optional().describe("Absolute Y coordinate. Omit if using dx/dy."),
        dx: z.number().optional().describe("Relative horizontal movement from current position. Positive = right."),
        dy: z.number().optional().describe("Relative vertical movement from current position. Positive = down."),
        steps: z.number().int().min(2).max(100).optional()
          .describe("Number of intermediate positions for smooth movement. Creates a linear path from current to target position. Useful for triggering hover detection in native apps. Each step has a small delay (duration/steps ms)."),
        duration: z.number().int().min(50).max(5000).optional().default(300)
          .describe("Total duration in ms for smooth movement when 'steps' is provided. Default 300ms."),
        windowRelative: z.boolean().optional()
          .describe("If true with 'app', x/y are relative to the app window's top-left corner."),
        app: appSchema,
        ...afterActionSchema,
      }),
    },
    async ({ x, y, dx, dy, steps, duration, windowRelative, app, wait, screenshot }) => {
      await activateApp(app);
      const displays = await getAllDisplayBounds();
      const [resolvedX, resolvedY] = await resolveWindowRelative(x ?? 0, y ?? 0, app, windowRelative && x !== undefined);
      let finalX = windowRelative && x !== undefined ? resolvedX : (x ?? 0);
      let finalY = windowRelative && y !== undefined ? resolvedY : (y ?? 0);
      // Relative movement: get current position and add offsets
      if (dx !== undefined || dy !== undefined) {
        const posResult = await execCommand("cliclick", ["p:"]);
        if (posResult.exitCode === 0) {
          const match = posResult.stdout.match(/(\d+),(\d+)/);
          if (match) {
            finalX = parseInt(match[1], 10) + (dx ?? 0);
            finalY = parseInt(match[2], 10) + (dy ?? 0);
          }
        }
      }
      // Smooth movement: interpolate positions
      if (steps && steps >= 2) {
        // Get current position for interpolation start
        const posResult = await execCommand("cliclick", ["p:"]);
        let startX = finalX, startY = finalY;
        if (posResult.exitCode === 0) {
          const match = posResult.stdout.match(/(\d+),(\d+)/);
          if (match) {
            startX = parseInt(match[1], 10);
            startY = parseInt(match[2], 10);
          }
        }
        const stepDelay = Math.max(1, Math.floor((duration ?? 300) / steps));
        for (let i = 1; i <= steps; i++) {
          const t = i / steps;
          const ix = Math.round(startX + (finalX - startX) * t);
          const iy = Math.round(startY + (finalY - startY) * t);
          await execCommand("cliclick", [`m:${ix},${iy}`]);
          if (i < steps) await new Promise(r => setTimeout(r, stepDelay));
        }
      } else {
        const result = await execCommand("cliclick", [`m:${finalX},${finalY}`]);
        if (result.exitCode !== 0) {
          return {
            content: [
              { type: "text", text: `Move mouse failed: ${result.stderr}` },
            ],
            isError: true,
          };
        }
      }
      const extra = await afterAction(wait, screenshot);
      const warn = coordWarning(finalX, finalY, displays);
      const relNote = (dx !== undefined || dy !== undefined) ? ` (relative: dx=${dx ?? 0}, dy=${dy ?? 0})` : "";
      const smoothNote = steps ? ` (smooth: ${steps} steps)` : "";
      return {
        content: [{ type: "text", text: `Moved mouse to (${finalX}, ${finalY})${relNote}${smoothNote}${warn}` }, ...extra],
      };
    }
  );

  server.registerTool(
    "drag",
    {
      title: "Drag",
      description:
        "Click and drag from one screen coordinate to another. Useful for moving windows, selecting text regions, drawing, etc. " +
        "Use modifiers for Opt-drag (copy files in Finder), Cmd-drag (rearrange items), etc.",
      inputSchema: z.object({
        startX: z.number().describe("Starting X coordinate"),
        startY: z.number().describe("Starting Y coordinate"),
        endX: z.number().optional().describe("Ending X coordinate (absolute). Omit if using dx/dy."),
        endY: z.number().optional().describe("Ending Y coordinate (absolute). Omit if using dx/dy."),
        dx: z.number().optional().describe("Relative horizontal offset from startX (alternative to endX). Positive = right."),
        dy: z.number().optional().describe("Relative vertical offset from startY (alternative to endY). Positive = down."),
        steps: z.number().int().min(2).max(50).optional()
          .describe("Number of intermediate mouse-move steps during drag. More steps = smoother drag. Useful for sliders, drawing, and drag-sensitive UIs. Default: instant (no intermediate steps)."),
        duration: z.number().int().min(50).max(5000).optional()
          .describe("Total drag duration in ms. Implies steps if not set (1 step per 30ms). Useful for apps that need a slow, realistic drag (e.g. Finder rearrange, slider fine-tuning)."),
        windowRelative: z.boolean().optional()
          .describe("If true with 'app', all coordinates are relative to the app window's top-left corner."),
        modifiers: modifiersSchema,
        app: appSchema,
        ...afterActionSchema,
      }),
    },
    async ({ startX: rawStartX, startY: rawStartY, endX: rawEndX, endY: rawEndY, dx, dy, steps, duration, windowRelative, modifiers, app, wait, screenshot }) => {
      await activateApp(app);
      const [startX, startY] = await resolveWindowRelative(rawStartX, rawStartY, app, windowRelative);
      const displays = await getAllDisplayBounds();
      // Resolve end coordinates from absolute or relative
      const winOffsetX = startX - rawStartX; // 0 if not windowRelative
      const winOffsetY = startY - rawStartY;
      const finalEndX = rawEndX !== undefined ? (rawEndX + winOffsetX) : (startX + (dx ?? 0));
      const finalEndY = rawEndY !== undefined ? (rawEndY + winOffsetY) : (startY + (dy ?? 0));
      // Auto-compute steps from duration if duration set but steps not
      const effectiveSteps = steps ?? (duration ? Math.max(2, Math.round(duration / 30)) : undefined);
      // Build drag with modifiers: kd:mod, dd:start, [dm:mid...], du:end, ku:mod
      const args: string[] = [];
      if (modifiers && modifiers.length > 0) {
        for (const mod of modifiers) args.push(`kd:${CLICLICK_MOD_MAP[mod] || mod}`);
      }
      args.push(`dd:${startX},${startY}`);
      if (effectiveSteps && effectiveSteps > 1) {
        const delayMs = duration && effectiveSteps > 1 ? Math.round(duration / effectiveSteps) : 0;
        for (let i = 1; i < effectiveSteps; i++) {
          const t = i / effectiveSteps;
          const mx = Math.round(startX + (finalEndX - startX) * t);
          const my = Math.round(startY + (finalEndY - startY) * t);
          if (delayMs > 0) args.push(`w:${delayMs}`);
          args.push(`dm:${mx},${my}`);
        }
      }
      args.push(`du:${finalEndX},${finalEndY}`);
      if (modifiers && modifiers.length > 0) {
        for (const mod of [...modifiers].reverse()) args.push(`ku:${CLICLICK_MOD_MAP[mod] || mod}`);
      }
      const result = await execCommand("cliclick", args);
      if (result.exitCode !== 0) {
        return {
          content: [{ type: "text", text: `Drag failed: ${result.stderr}` }],
          isError: true,
        };
      }
      const extra = await afterAction(wait, screenshot);
      const warn = coordWarning(startX, startY, displays) || coordWarning(finalEndX, finalEndY, displays);
      const modStr = modifiers?.length ? ` [${modifiers.join("+")}]` : "";
      return {
        content: [
          {
            type: "text",
            text: `Dragged from (${startX}, ${startY}) to (${finalEndX}, ${finalEndY})${modStr}${warn}`,
          },
          ...extra,
        ],
      };
    }
  );

  server.registerTool(
    "get_mouse_position",
    {
      title: "Get Mouse Position",
      description:
        "Get the current mouse cursor position as screen coordinates. Useful for calibrating coordinate systems and verifying where the cursor is. " +
        "Use 'app' to also get position relative to the app window (for use with windowRelative param on click tools).",
      inputSchema: z.object({
        app: z.string().optional()
          .describe("App name. If provided, also returns coordinates relative to the app window origin (windowX, windowY)."),
        screenshot: z.boolean().optional()
          .describe("If true, capture a screenshot showing current cursor position."),
      }),
    },
    async ({ app, screenshot }) => {
      const result = await execCommand("cliclick", ["p:"]);
      if (result.exitCode !== 0) {
        return {
          content: [
            {
              type: "text",
              text: `Failed to get mouse position: ${result.stderr}`,
            },
          ],
          isError: true,
        };
      }
      const pos = result.stdout.trim();
      const [px, py] = pos.split(",").map(Number);
      // Try to identify app/element under cursor via AX hit-test
      const info: Record<string, unknown> = { x: px, y: py };
      // Add window-relative coordinates if app specified
      if (app) {
        try {
          const winScript = `tell application "System Events" to tell process ${JSON.stringify(app)} to get position of window 1`;
          const wr = await execCommand("/usr/bin/osascript", ["-e", winScript], { timeout: 3000 });
          if (wr.exitCode === 0) {
            const nums = wr.stdout.match(/-?\d+/g)?.map(Number);
            if (nums && nums.length >= 2) {
              info.windowX = px - nums[0];
              info.windowY = py - nums[1];
            }
          }
        } catch { /* ignore */ }
      }
      try {
        const axScript = `ObjC.import('AppKit');ObjC.import('ApplicationServices');` +
          `var el=$.AXUIElementCreateSystemWide();var ref=Ref();` +
          `$.AXUIElementCopyElementAtPosition(el,${px},${py},ref);` +
          `var hit=ref[0];if(hit){var pid=Ref();$.AXUIElementGetPid(hit,pid);` +
          `var app=$.NSRunningApplication.runningApplicationWithProcessIdentifier(pid[0]);` +
          `var n=app.localizedName.js;var r=Ref();` +
          `$.AXUIElementCopyAttributeValue(hit,$.kAXRoleAttribute,r);` +
          `var role=ObjC.unwrap(r[0])||'';var t=Ref();` +
          `$.AXUIElementCopyAttributeValue(hit,$.kAXTitleAttribute,t);` +
          `var title=ObjC.unwrap(t[0])||'';JSON.stringify({app:n,role:role,title:title})}else{'null'}`;
        const axR = await execCommand("/usr/bin/osascript", ["-l", "JavaScript", "-e", axScript], { timeout: 3000 });
        if (axR.exitCode === 0 && axR.stdout.trim() !== "null") {
          const axInfo = JSON.parse(axR.stdout.trim());
          if (axInfo.app) info.app = axInfo.app;
          if (axInfo.role) info.elementRole = axInfo.role;
          if (axInfo.title) info.elementTitle = axInfo.title;
        }
      } catch { /* ignore AX errors */ }
      const extra = await afterAction(undefined, screenshot);
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(info),
          },
          ...extra,
        ],
      };
    }
  );

  server.registerTool(
    "hover_and_wait",
    {
      title: "Hover and Wait",
      description:
        "Move mouse to coordinates, wait for tooltip/popover to appear, then take a screenshot. " +
        "Useful for discovering tooltip text on native macOS UI elements (toolbar icons, status items, etc.). " +
        "Also useful for triggering hover states in native apps before reading with read_ui.",
      inputSchema: z.object({
        x: z.number().describe("X coordinate in screen pixels"),
        y: z.number().describe("Y coordinate in screen pixels"),
        delay: z.number().optional().default(800).describe("Milliseconds to wait after hover for tooltip to appear. Default 800ms."),
        axRead: z.boolean().optional()
          .describe("If true, also read the AX element at hover position after waiting. Returns element role, title, and value alongside the screenshot."),
        windowRelative: z.boolean().optional()
          .describe("If true with 'app', x/y are relative to the app window's top-left corner."),
        app: appSchema,
      }),
    },
    async ({ x: rawX, y: rawY, delay: hoverDelay, axRead, windowRelative, app }) => {
      await activateApp(app);
      const [x, y] = await resolveWindowRelative(rawX, rawY, app, windowRelative);
      const displays = await getAllDisplayBounds();
      const moveResult = await execCommand("cliclick", [`m:${x},${y}`]);
      if (moveResult.exitCode !== 0) {
        return {
          content: [{ type: "text", text: `Hover failed: ${moveResult.stderr}` }],
          isError: true,
        };
      }

      // Wait for tooltip/popover to appear
      await new Promise(r => setTimeout(r, hoverDelay));

      // Read AX element at hover position if requested
      let axInfo = "";
      if (axRead) {
        try {
          const axScript = `ObjC.import('AppKit');ObjC.import('ApplicationServices');` +
            `var el=$.AXUIElementCreateSystemWide();var ref=Ref();` +
            `$.AXUIElementCopyElementAtPosition(el,${x},${y},ref);` +
            `var hit=ref[0];if(hit){var o={};` +
            `var r=Ref();$.AXUIElementCopyAttributeValue(hit,$.kAXRoleAttribute,r);o.role=ObjC.unwrap(r[0])||'';` +
            `var t=Ref();$.AXUIElementCopyAttributeValue(hit,$.kAXTitleAttribute,t);var tt=ObjC.unwrap(t[0]);if(tt)o.title=tt;` +
            `var v=Ref();$.AXUIElementCopyAttributeValue(hit,$.kAXValueAttribute,v);var vv=ObjC.unwrap(v[0]);if(vv!==null&&vv!==undefined)o.value=String(vv);` +
            `var d=Ref();$.AXUIElementCopyAttributeValue(hit,'AXDescription',d);var dd=ObjC.unwrap(d[0]);if(dd)o.description=dd;` +
            `var h=Ref();$.AXUIElementCopyAttributeValue(hit,'AXHelp',h);var hh=ObjC.unwrap(h[0]);if(hh)o.help=hh;` +
            `JSON.stringify(o)}else{'null'}`;
          const axR = await execCommand("/usr/bin/osascript", ["-l", "JavaScript", "-e", axScript], { timeout: 3000 });
          if (axR.exitCode === 0 && axR.stdout.trim() !== "null") {
            axInfo = `\nElement: ${axR.stdout.trim()}`;
          }
        } catch { /* ignore */ }
      }

      // Take screenshot to capture tooltip
      const extra = await afterAction(undefined, true);
      const warn = coordWarning(x, y, displays);
      return {
        content: [{ type: "text", text: `Hovered at (${x}, ${y}) and waited ${hoverDelay}ms${warn}${axInfo}` }, ...extra],
      };
    }
  );

  server.registerTool(
    "inspect_element",
    {
      title: "Inspect Element at Coordinates",
      description:
        "Get detailed Accessibility info about the native UI element at specific screen coordinates. " +
        "Returns app name, element role, title, value, enabled state, position, size, and available actions. " +
        "Useful for understanding what's at a specific point on screen before clicking.",
      inputSchema: z.object({
        x: z.number().describe("X coordinate in logical screen pixels"),
        y: z.number().describe("Y coordinate in logical screen pixels"),
        parent: z.boolean().optional()
          .describe("If true, also walk up the AX parent hierarchy (up to 5 levels). Shows role+title of each ancestor. Useful for understanding element context."),
        children: z.boolean().optional()
          .describe("If true, show immediate AX children of the element (role, title, value). Useful for exploring container contents at a point."),
        allAttributes: z.boolean().optional()
          .describe("If true, dump ALL AX attribute names and values. Much more verbose but useful for debugging unusual elements."),
        app: z.string().optional()
          .describe("App to inspect in. If provided, activates this app first to ensure it's frontmost."),
        windowRelative: z.boolean().optional()
          .describe("If true and 'app' is provided, treat x/y as relative to the app window origin (0,0 = top-left of window)."),
        screenshot: z.boolean().optional()
          .describe("If true, capture a screenshot alongside the element info."),
      }),
    },
    async ({ x: rawX, y: rawY, parent, children, allAttributes, app, windowRelative, screenshot }) => {
      // Activate target app if specified
      if (app) {
        await execCommand("/usr/bin/osascript", ["-e",
          `tell application "System Events" to set frontmost of process ${JSON.stringify(app)} to true`
        ], { timeout: 3000 });
      }
      // Convert window-relative coords to screen coords
      let x = rawX, y = rawY;
      if (windowRelative && app) {
        const winScript = `tell application "System Events" to tell process ${JSON.stringify(app)} to get position of window 1`;
        const wr = await execCommand("/usr/bin/osascript", ["-e", winScript], { timeout: 3000 });
        if (wr.exitCode === 0) {
          const nums = wr.stdout.match(/-?\d+/g)?.map(Number);
          if (nums && nums.length >= 2) {
            x = nums[0] + rawX;
            y = nums[1] + rawY;
          }
        }
      }
      const axScript = `ObjC.import('AppKit');ObjC.import('ApplicationServices');` +
        `var el=$.AXUIElementCreateSystemWide();var ref=Ref();` +
        `$.AXUIElementCopyElementAtPosition(el,${x},${y},ref);` +
        `var hit=ref[0];if(!hit){JSON.stringify({error:'no element'})}else{` +
        `var pid=Ref();$.AXUIElementGetPid(hit,pid);` +
        `var app=$.NSRunningApplication.runningApplicationWithProcessIdentifier(pid[0]);` +
        `var o={app:app.localizedName.js};` +
        `var attrs=['AXRole','AXTitle','AXValue','AXDescription','AXEnabled','AXPosition','AXSize','AXSubrole','AXRoleDescription','AXPlaceholderValue','AXSelectedText','AXNumberOfCharacters'];` +
        `for(var i=0;i<attrs.length;i++){try{var r=Ref();$.AXUIElementCopyAttributeValue(hit,attrs[i],r);` +
        `var v=ObjC.unwrap(r[0]);if(v!==null&&v!==undefined){` +
        `if(attrs[i]==='AXPosition'||attrs[i]==='AXSize'){v={_:ObjC.unwrap($.NSStringFromCGPoint?$.NSStringFromCGPoint(v):$.NSStringFromCGSize?$.NSStringFromCGSize(v):'')}}` +
        `o[attrs[i].replace('AX','')]=v}}catch(e){}}` +
        // Dump all attributes if requested
        (allAttributes ? `try{var allRef=Ref();$.AXUIElementCopyAttributeNames(hit,allRef);` +
          `var allNames=ObjC.unwrap(allRef[0]);if(allNames){var aa={};` +
          `for(var ai=0;ai<allNames.length;ai++){var an=ObjC.unwrap(allNames[ai]);` +
          `if(attrs.indexOf(an)>=0)continue;` +
          `try{var ar=Ref();$.AXUIElementCopyAttributeValue(hit,an,ar);` +
          `var av=ObjC.unwrap(ar[0]);if(av!==null&&av!==undefined){` +
          `if(typeof av==='object'&&av.js)av=av.js;` +
          `else if(typeof av==='object')try{av=String(av)}catch(e){av='[object]'}` +
          `aa[an.replace('AX','')]=av}}catch(e){}}` +
          `if(Object.keys(aa).length)o.allAttributes=aa}}catch(e){}` : "") +
        // Get actions
        `try{var actRef=Ref();$.AXUIElementCopyActionNames(hit,actRef);` +
        `var acts=ObjC.unwrap(actRef[0]);if(acts&&acts.length>0){o.actions=acts.map(a=>ObjC.unwrap(a))}}catch(e){}` +
        // Walk parent hierarchy
        (parent ? `try{var parents=[];var cur=hit;for(var pi=0;pi<5;pi++){` +
          `var pRef=Ref();var err=$.AXUIElementCopyAttributeValue(cur,'AXParent',pRef);` +
          `if(err!==0||!pRef[0])break;cur=pRef[0];var po={};` +
          `try{var rr=Ref();$.AXUIElementCopyAttributeValue(cur,'AXRole',rr);po.role=ObjC.unwrap(rr[0])}catch(e){}` +
          `try{var tr=Ref();$.AXUIElementCopyAttributeValue(cur,'AXTitle',tr);var tv=ObjC.unwrap(tr[0]);if(tv)po.title=tv}catch(e){}` +
          `try{var dr=Ref();$.AXUIElementCopyAttributeValue(cur,'AXSubrole',dr);var dv=ObjC.unwrap(dr[0]);if(dv)po.subrole=dv}catch(e){}` +
          `parents.push(po)}if(parents.length)o.parents=parents}catch(e){}` : "") +
        // Get children
        (children ? `try{var cRef=Ref();$.AXUIElementCopyAttributeValue(hit,'AXChildren',cRef);` +
          `var kids=ObjC.unwrap(cRef[0]);if(kids&&kids.length>0){o.children=[];` +
          `for(var ci=0;ci<Math.min(kids.length,20);ci++){var co={};var kid=kids[ci];` +
          `try{var cr=Ref();$.AXUIElementCopyAttributeValue(kid,'AXRole',cr);co.role=ObjC.unwrap(cr[0])}catch(e){}` +
          `try{var ct=Ref();$.AXUIElementCopyAttributeValue(kid,'AXTitle',ct);var ctv=ObjC.unwrap(ct[0]);if(ctv)co.title=ctv}catch(e){}` +
          `try{var cv=Ref();$.AXUIElementCopyAttributeValue(kid,'AXValue',cv);var cvv=ObjC.unwrap(cv[0]);if(cvv!==null&&cvv!==undefined)co.value=cvv}catch(e){}` +
          `o.children.push(co)}if(kids.length>20)o.childrenTruncated=kids.length}}catch(e){}` : "") +
        `JSON.stringify(o)}`;
      const result = await execCommand("/usr/bin/osascript", ["-l", "JavaScript", "-e", axScript], { timeout: 5000 });
      if (result.exitCode !== 0) {
        return {
          content: [{ type: "text", text: `Inspect failed: ${result.stderr}` }],
          isError: true,
        };
      }
      const parsed = JSON.parse(result.stdout.trim());
      if (parsed.error) {
        return {
          content: [{ type: "text", text: `No element at (${x}, ${y})` }],
        };
      }
      const extra = await afterAction(undefined, screenshot);
      return {
        content: [{ type: "text", text: JSON.stringify(parsed) }, ...extra],
      };
    }
  );
}
