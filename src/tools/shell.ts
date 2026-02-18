import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { exec } from "node:child_process";
import { promisify } from "node:util";

const execAsync = promisify(exec);

export function registerShellTools(server: McpServer) {
  server.registerTool(
    "run_shell",
    {
      title: "Run Shell Command",
      description:
        "Execute a shell command and return stdout, stderr, and exit code. Much faster than using Terminal+clipboard. Runs in /bin/zsh by default. Supports working directory (cwd), timeout, and stdin input. Use for file operations, system info, script execution, and any shell automation task.",
      inputSchema: z.object({
        command: z
          .string()
          .describe("Shell command to execute (runs via /bin/zsh -c)"),
        cwd: z
          .string()
          .optional()
          .describe(
            "Working directory for the command. Defaults to home directory (~)."
          ),
        timeout: z
          .number()
          .optional()
          .default(30000)
          .describe("Timeout in milliseconds. Default 30000 (30s)."),
        input: z
          .string()
          .optional()
          .describe("Optional stdin input to pipe into the command."),
      }),
    },
    async ({ command, cwd, timeout, input }) => {
      try {
        const opts: Parameters<typeof execAsync>[1] & { input?: string } = {
          timeout: timeout ?? 30000,
          maxBuffer: 50 * 1024 * 1024,
          shell: "/bin/zsh",
        };
        if (cwd) opts.cwd = cwd;
        if (input !== undefined) opts.input = input;

        const { stdout: rawOut, stderr: rawErr } = await execAsync(command, opts);
        const stdout = String(rawOut ?? "");
        const stderr = String(rawErr ?? "");
        const parts: string[] = [];
        if (stdout.trim()) parts.push(`stdout:\n${stdout.trimEnd()}`);
        if (stderr.trim()) parts.push(`stderr:\n${stderr.trimEnd()}`);
        return {
          content: [{ type: "text", text: parts.join("\n\n") || "(no output)" }],
        };
      } catch (err: unknown) {
        const e = err as {
          stdout?: string;
          stderr?: string;
          code?: number | string;
          message?: string;
          killed?: boolean;
        };
        const exitCode = typeof e.code === "number" ? e.code : 1;
        const parts: string[] = [];
        if (e.killed) parts.push("Command timed out.");
        if (e.stdout) parts.push(`stdout:\n${String(e.stdout).trimEnd()}`);
        if (e.stderr) parts.push(`stderr:\n${String(e.stderr).trimEnd()}`);
        parts.push(`exit code: ${exitCode}`);
        return {
          content: [
            {
              type: "text",
              text: parts.join("\n\n") || e.message || String(err),
            },
          ],
          isError: true,
        };
      }
    }
  );
}
