import { execFile as execFileCb } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFileCb);

// NOTE: Do NOT add stdin `input` support here. execFile does not close stdin
// properly for programs that read until EOF (e.g. pbcopy), causing them to hang.
// For stdin piping, use spawn() with explicit stdin.write() + stdin.end().
// See src/utils/pbcopy.ts and src/tools/shell.ts for correct stdin patterns.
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
