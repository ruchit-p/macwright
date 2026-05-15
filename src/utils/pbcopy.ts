import { spawn } from "node:child_process";

/** Copy text to system clipboard via pbcopy (spawn-based, handles stdin EOF correctly). */
export function pbcopyText(text: string, timeout = 5000): Promise<{ exitCode: number; stderr: string }> {
  return new Promise((resolve) => {
    const child = spawn("/usr/bin/pbcopy", [], { stdio: ["pipe", "ignore", "pipe"] });
    let stderr = "";
    let settled = false;
    const finish = (result: { exitCode: number; stderr: string }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };
    child.stderr.on("data", (d: Buffer) => { stderr += d.toString(); });
    const timer = setTimeout(() => {
      child.kill();
      finish({ exitCode: 1, stderr: "Timeout writing to pbcopy" });
    }, timeout);
    child.on("error", (err) => {
      finish({ exitCode: 127, stderr: `Failed to start /usr/bin/pbcopy: ${err.message}. MacWright requires macOS for clipboard writes.` });
    });
    child.on("close", (code) => {
      finish({ exitCode: code ?? 1, stderr });
    });
    child.stdin.write(text);
    child.stdin.end();
  });
}
