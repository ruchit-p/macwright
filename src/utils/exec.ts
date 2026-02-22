import { execFile as execFileCb } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFileCb);

export async function execCommand(
  cmd: string,
  args: string[],
  opts?: { timeout?: number; input?: string }
) {
  try {
    const { stdout, stderr } = await execFileAsync(cmd, args, {
      timeout: opts?.timeout ?? 10000,
      maxBuffer: 50 * 1024 * 1024,
      ...(opts?.input !== undefined ? { input: opts.input } : {}),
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
