import { execFile as execFileCb } from "node:child_process";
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
export async function activateApp(app?: string): Promise<string> {
  if (!app) return "";
  const r = await execCommand("/usr/bin/osascript", ["-e",
    `tell application "System Events" to set frontmost of process ${JSON.stringify(app)} to true`
  ], { timeout: 3000 });
  if (r.exitCode !== 0) {
    if (r.stderr.includes("Can\u2019t get process") || r.stderr.includes("Can't get process")) {
      return ` (warning: "${app}" is not running — use open_app to launch it first)`;
    }
    return ` (warning: failed to activate ${app})`;
  }
  return "";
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
export async function getWindowBounds(app?: string, windowIndex = 1): Promise<{ x: number; y: number; width: number; height: number } | null> {
  const script = app
    ? `tell application "System Events" to tell process ${JSON.stringify(app)} to get {position, size} of window ${windowIndex}`
    : `tell application "System Events"\nset fp to first application process whose frontmost is true\ntell fp\nreturn {position, size} of window ${windowIndex}\nend tell\nend tell`;
  const r = await execCommand("/usr/bin/osascript", ["-e", script], { timeout: 3000 });
  if (r.exitCode !== 0) return null;
  const nums = r.stdout.match(/-?\d+/g)?.map(Number);
  if (!nums || nums.length < 4) return null;
  return { x: nums[0], y: nums[1], width: nums[2], height: nums[3] };
}

// Resolve window-relative coordinates to absolute screen coords
export async function resolveWindowRelative(rawX: number, rawY: number, app?: string, windowRelative?: boolean): Promise<[number, number]> {
  if (!windowRelative || !app) return [rawX, rawY];
  const wb = await getWindowBounds(app);
  if (wb) return [wb.x + rawX, wb.y + rawY];
  return [rawX, rawY];
}

export async function execCommand(
  cmd: string,
  args: string[],
  opts?: { timeout?: number }
) {
  try {
    const { stdout, stderr } = await execFileAsync(cmd, args, {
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
