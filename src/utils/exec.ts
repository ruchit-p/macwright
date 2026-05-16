import { execFile as execFileCb } from "node:child_process";
import { existsSync } from "node:fs";
import { promisify } from "node:util";

const execFileAsync = promisify(execFileCb);

// MCP response helpers — reduce { content: [{ type: "text", text }] } boilerplate
type ContentBlock = { type: "text"; text: string } | { type: "image"; data: string; mimeType: string };
export function textResult(text: string, ...extra: ContentBlock[]) {
  return { content: [{ type: "text" as const, text }, ...extra] };
}
export function errorResult(text: string, ...extra: ContentBlock[]) {
  return { content: [{ type: "text" as const, text }, ...extra], isError: true as const };
}

// NOTE: Do NOT add stdin `input` support here. execFile does not close stdin
// properly for programs that read until EOF (e.g. pbcopy), causing them to hang.
// For stdin piping, use spawn() with explicit stdin.write() + stdin.end().
// See src/utils/pbcopy.ts and src/tools/shell.ts for correct stdin patterns.
// Shared: bring an app's process to frontmost (no-op if app is undefined)
// Returns a warning string if activation fails (e.g. app not running), empty string on success
// Uses a 500ms cache per app — if we just activated it, skip the osascript call
let _lastActivateApp = "";
let _lastActivateTs = 0;
export async function activateApp(app?: string): Promise<string> {
  if (!app) return "";
  const now = Date.now();
  if (app === _lastActivateApp && now - _lastActivateTs < 500) return "";
  const r = await execCommand("/usr/bin/osascript", ["-e",
    `tell application "System Events" to set frontmost of process ${JSON.stringify(app)} to true`
  ], { timeout: 3000 });
  if (r.exitCode !== 0) {
    if (r.stderr.includes("Can\u2019t get process") || r.stderr.includes("Can't get process")) {
      return ` (warning: "${app}" is not running — use open_app to launch it first)`;
    }
    return ` (warning: failed to activate ${app})`;
  }
  _lastActivateApp = app;
  _lastActivateTs = now;
  return "";
}

// Format clipboard text with length prefix, truncating if >500 chars
export function formatClipboard(text: string): string {
  return `\nClipboard (${text.length} chars): ${text.length > 500 ? text.slice(0, 500) + "..." : text}`;
}

// Format modifier keys for display (e.g. " [cmd+shift]")
export function formatModifiers(modifiers?: string[]): string {
  return modifiers?.length ? ` [${modifiers.join("+")}]` : "";
}

// Build cliclick args with modifier key-down/key-up wrapping.
// Accepts single command string or array (for hold: dd+w+du).
export function buildCliclickArgs(cmds: string | string[], modifiers?: string[]): string[] {
  const args: string[] = [];
  if (modifiers?.length) for (const m of modifiers) args.push(`kd:${m}`);
  if (Array.isArray(cmds)) args.push(...cmds); else args.push(cmds);
  if (modifiers?.length) for (const m of [...modifiers].reverse()) args.push(`ku:${m}`);
  return args;
}

// Get an app's window position + size via AX API. Returns null on failure.
// If app is undefined, queries frontmost app. windowIndex is 1-based.
// Cached per "app:windowIndex" with 1s TTL — windows rarely move between rapid tool calls.
const _windowBoundsCache = new Map<string, { result: { x: number; y: number; width: number; height: number } | null; ts: number }>();
export async function getWindowBounds(app?: string, windowIndex = 1): Promise<{ x: number; y: number; width: number; height: number } | null> {
  if (app) {
    const key = `${app}:${windowIndex}`;
    const cached = _windowBoundsCache.get(key);
    if (cached && Date.now() - cached.ts < 1_000) return cached.result;
  }
  const script = app
    ? `tell application "System Events" to tell process ${JSON.stringify(app)} to get {position, size} of window ${windowIndex}`
    : `tell application "System Events"\nset fp to first application process whose frontmost is true\ntell fp\nreturn {position, size} of window ${windowIndex}\nend tell\nend tell`;
  const r = await execCommand("/usr/bin/osascript", ["-e", script], { timeout: 3000 });
  if (r.exitCode !== 0) {
    if (app) _windowBoundsCache.set(`${app}:${windowIndex}`, { result: null, ts: Date.now() });
    return null;
  }
  const nums = r.stdout.match(/-?\d+/g)?.map(Number);
  if (!nums || nums.length < 4) return null;
  const result = { x: nums[0], y: nums[1], width: nums[2], height: nums[3] };
  if (app) _windowBoundsCache.set(`${app}:${windowIndex}`, { result, ts: Date.now() });
  return result;
}

// Resolve window-relative coordinates to absolute screen coords
export async function resolveWindowRelative(rawX: number, rawY: number, app?: string, windowRelative?: boolean): Promise<[number, number]> {
  if (!windowRelative || !app) return [rawX, rawY];
  const wb = await getWindowBounds(app);
  if (wb) return [wb.x + rawX, wb.y + rawY];
  return [rawX, rawY];
}

// Cached display bounds (all screens). Refreshes every 30s for monitor connect/disconnect.
export type DisplayBounds = { x: number; y: number; width: number; height: number };
let _allDisplays: DisplayBounds[] | null = null;
let _displaysTs = 0;
export async function getAllDisplayBounds(): Promise<DisplayBounds[]> {
  if (_allDisplays && Date.now() - _displaysTs < 30_000) return _allDisplays;
  try {
    const r = await execCommand("/usr/bin/osascript", ["-l", "JavaScript", "-e",
      `ObjC.import('AppKit');var ss=$.NSScreen.screens;var r=[];var mh=ss.objectAtIndex(0).frame.size.height;for(var i=0;i<ss.count;i++){var f=ss.objectAtIndex(i).frame;r.push({x:f.origin.x,y:mh-f.origin.y-f.size.height,width:f.size.width,height:f.size.height})}JSON.stringify(r)`
    ], { timeout: 3000 });
    if (r.exitCode === 0) {
      _allDisplays = JSON.parse(r.stdout.trim());
      _displaysTs = Date.now();
    }
  } catch { /* ignore */ }
  return _allDisplays || [{ x: 0, y: 0, width: 1728, height: 952 }];
}

// Scale factor from screenshot pixels (max 1280px wide) to logical screen coords.
// Screenshots are resized by sips -Z 1280 (no upscaling). Scale = screenW / min(screenW, 1280).
// Returns 1.0 on empty/fallback displays array.
export function getScreenshotScale(displays: DisplayBounds[]): number {
  const w = displays[0]?.width ?? 1280;
  return w / Math.min(w, 1280);
}

const COMMAND_FALLBACK_PATHS: Record<string, string[]> = {
  cliclick: ["/opt/homebrew/bin/cliclick", "/usr/local/bin/cliclick"],
};

function resolveCommandPath(cmd: string): string {
  if (cmd.includes("/")) return cmd;
  const fallbacks = COMMAND_FALLBACK_PATHS[cmd];
  if (!fallbacks) return cmd;
  for (const candidate of fallbacks) {
    if (existsSync(candidate)) return candidate;
  }
  return cmd;
}

export async function execCommand(
  cmd: string,
  args: string[],
  opts?: { timeout?: number }
) {
  const resolvedCmd = resolveCommandPath(cmd);
  try {
    const { stdout, stderr } = await execFileAsync(resolvedCmd, args, {
      timeout: opts?.timeout ?? 10000,
      maxBuffer: 50 * 1024 * 1024,
    });
    return { stdout, stderr, exitCode: 0, timedOut: false };
  } catch (err: unknown) {
    const e = err as {
      stdout?: string;
      stderr?: string;
      code?: number | string;
      killed?: boolean;
      signal?: string;
    };
    return {
      stdout: e.stdout ?? "",
      stderr: e.stderr ?? String(err),
      exitCode: typeof e.code === "number" ? e.code : 1,
      timedOut: e.killed === true,
    };
  }
}
