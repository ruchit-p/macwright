import { spawn } from "node:child_process";

/** Copy text to system clipboard via pbcopy (spawn-based, handles stdin EOF correctly). */
export function pbcopyText(text: string, timeout = 5000): Promise<{ exitCode: number; stderr: string }> {
  return new Promise((resolve) => {
    const child = spawn("/usr/bin/pbcopy", [], { stdio: ["pipe", "ignore", "pipe"] });
    let stderr = "";
    child.stderr.on("data", (d: Buffer) => { stderr += d.toString(); });
    const timer = setTimeout(() => {
      child.kill();
      resolve({ exitCode: 1, stderr: "Timeout" });
    }, timeout);
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ exitCode: code ?? 1, stderr });
    });
    child.stdin.write(text);
    child.stdin.end();
  });
}
