import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { spawn } from "node:child_process";
import { homedir } from "node:os";
import { execCommand, textResult, errorResult } from "../utils/exec.js";
import { afterAction, captureScreenHash } from "../utils/capture.js";
import { pollAXConfirmText, pollAXConfirmGoneText } from "./window/ax-helpers.js";

function runCommand(
  command: string,
  opts: { cwd?: string; timeout: number; input?: string; env?: Record<string, string>; shell?: string }
): Promise<{ stdout: string; stderr: string; exitCode: number; timedOut: boolean }> {
  return new Promise((resolve) => {
    const shellBin = opts.shell || "/bin/zsh";
    const child = spawn(shellBin, ["-c", command], {
      cwd: opts.cwd,
      env: opts.env ? { ...process.env, ...opts.env } : process.env,
      detached: true,
    });

    let stdout = "";
    let stderr = "";
    let timedOut = false;
    let settled = false;

    const finish = (value: { stdout: string; stderr: string; exitCode: number; timedOut: boolean }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(value);
    };

    const timer = setTimeout(() => {
      timedOut = true;
      try {
        process.kill(-child.pid!, "SIGTERM");
      } catch {
        child.kill("SIGTERM");
      }
      setTimeout(() => {
        try { process.kill(-child.pid!, "SIGKILL"); } catch { /* already exited */ }
      }, 1000).unref();
      finish({ stdout, stderr, exitCode: 124, timedOut });
    }, opts.timeout);

    child.stdout.on("data", (d: Buffer) => { stdout += d.toString(); });
    child.stderr.on("data", (d: Buffer) => { stderr += d.toString(); });

    child.on("error", (err) => {
      finish({
        stdout,
        stderr: `${stderr}${stderr ? "\n" : ""}Failed to start shell ${shellBin}: ${err.message}`,
        exitCode: 127,
        timedOut: false,
      });
    });

    child.on("close", (code) => {
      finish({ stdout, stderr, exitCode: code ?? 1, timedOut });
    });

    if (opts.input !== undefined) {
      child.stdin.write(opts.input);
      child.stdin.end();
    } else {
      child.stdin.end();
    }
  });
}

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
          .describe("Shell command to execute (runs via /bin/zsh -c by default)"),
        shell: z.string().optional()
          .describe("Shell to use (e.g. '/bin/bash', '/bin/zsh', '/usr/local/bin/fish'). Defaults to /bin/zsh."),
        cwd: z
          .string()
          .optional()
          .describe(
            "Working directory for the command. Defaults to the MCP server's working directory."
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
        env: z
          .record(z.string())
          .optional()
          .describe("Extra environment variables to set (merged with existing env). Example: {NODE_ENV: 'production', DEBUG: '1'}"),
        background: z.boolean().optional()
          .describe("If true, start the command in the background and return immediately with the PID. The process runs detached. Use for long-running tasks like starting servers."),
        maxOutput: z.number().int().min(1024).max(500000).optional()
          .describe("Max bytes per output stream (stdout/stderr) before truncation. Default 51200 (50KB). Increase for commands with large output."),
        tail: z.number().int().min(1).max(1000).optional()
          .describe("Only return the last N lines of stdout. Useful for log files and long output."),
        head: z.number().int().min(1).max(1000).optional()
          .describe("Only return the first N lines of stdout. Useful for commands with headers (e.g. 'df -h') or long lists where you only need the top entries. Cannot combine with tail."),
        outputFilter: z.string().optional()
          .describe("Regex pattern (case-insensitive) to filter stdout: only lines matching the pattern are returned. E.g. outputFilter:'python' filters 'ps aux' to Python processes. Cannot combine with tail (tail is applied first if both). Also filters stderr if filterStderr:true."),
        filterStderr: z.boolean().optional()
          .describe("If true, also apply outputFilter to stderr lines. Default: only filters stdout. Requires outputFilter."),
        retries: z.number().int().min(1).max(10).optional()
          .describe("Retry command up to N times if it exits with non-zero code. 2s delay between retries. Useful for flaky network commands."),
        wait: z.number().optional()
          .describe("Milliseconds to wait after command completes. Useful for letting UI settle before screenshot."),
        notify: z.boolean().optional()
          .describe("If true, send a macOS notification when the command completes. Shows exit code and elapsed time. Useful for long-running commands."),
        screenshot: z.boolean().optional()
          .describe("If true, capture a screenshot after the command completes."),
        verifyChange: z.boolean().optional()
          .describe("If true, captures a screen hash before and after the command to detect whether the UI changed. Returns screenChanged:bool in result. Adds ~400ms overhead. Cannot combine with background."),
        confirmText: z.string().optional()
          .describe("After the command completes, poll the AX tree until this text APPEARS (or timeout). Returns confirmText:{confirmed,confirmedAfterMs?}. Useful when shell commands trigger UI changes (notifications, dialogs). Cannot combine with background."),
        confirmTextTimeout: z.number().int().min(100).optional()
          .describe("Max ms to wait for confirmText to appear (default 3000). Requires confirmText."),
        confirmGoneText: z.string().optional()
          .describe("After the command completes, poll the AX tree until this text DISAPPEARS (or timeout). Returns confirmGoneText:{confirmGone,confirmGoneAfterMs?}. Cannot combine with background."),
        confirmGoneTextTimeout: z.number().int().min(100).optional()
          .describe("Max ms to wait for confirmGoneText to disappear (default 3000). Requires confirmGoneText."),
        confirmApp: z.string().optional()
          .describe("App to poll AX tree in for confirmText/confirmGoneText. Defaults to frontmost app."),
        parseJSON: z.boolean().optional()
          .describe("If true, try to parse stdout as JSON and return it as pretty-printed JSON. Useful for commands that output JSON (jq, system_profiler -json, npm ls --json, etc.). On parse failure, returns raw stdout instead with a parse error note. Conflicts with tail/head/outputFilter (those truncate/filter the JSON)."),
        parseTable: z.boolean().optional()
          .describe("If true, parse stdout as a whitespace-aligned table (first line = headers, rest = data rows). Returns {columns:[...], rows:[{...}], count:N} as pretty-printed JSON. Uses column-position alignment so last columns with spaces (like COMMAND in 'ps aux') are captured correctly. Useful for: ps aux, df -h, ls -la, netstat, top -l1, system_profiler. Cannot combine with parseJSON, tail, head, or outputFilter."),
      }),
    },
    async ({ command, shell: shellPath, cwd, timeout, input, env, background, maxOutput, tail, head, outputFilter, filterStderr, retries, wait, notify, screenshot, verifyChange, confirmText: shellConfirmText, confirmTextTimeout: shellConfirmTextTimeout, confirmGoneText: shellConfirmGoneText, confirmGoneTextTimeout: shellConfirmGoneTextTimeout, confirmApp, parseJSON, parseTable }) => {
      if (shellConfirmTextTimeout !== undefined && shellConfirmText === undefined) {
        return errorResult("confirmTextTimeout requires confirmText.");
      }
      if (shellConfirmGoneTextTimeout !== undefined && shellConfirmGoneText === undefined) {
        return errorResult("confirmGoneTextTimeout requires confirmGoneText.");
      }
      if (filterStderr && !outputFilter) {
        return errorResult("filterStderr requires outputFilter — provide a regex pattern to filter with.");
      }
      if (head !== undefined && tail !== undefined) {
        return errorResult("Cannot combine head and tail — both limit the returned lines. Use head for first N lines, tail for last N lines.");
      }
      if (parseTable && parseJSON) {
        return errorResult("Cannot combine parseTable and parseJSON — both try to parse stdout as structured data. Use parseTable for whitespace-aligned columns, parseJSON for JSON output.");
      }
      if (parseTable && (tail || head || outputFilter)) {
        return errorResult("Cannot combine parseTable with tail/head/outputFilter — those modify the raw output before parsing, which would corrupt column alignment. Run command without those params and use parseTable.");
      }
      // Validate background mode conflicts
      if (background) {
        const ignored = [input && "input", retries && "retries", tail && "tail", maxOutput && "maxOutput", notify && "notify", wait && "wait", screenshot && "screenshot", verifyChange && "verifyChange", shellConfirmText && "confirmText", shellConfirmGoneText && "confirmGoneText"].filter(Boolean);
        if (ignored.length) {
          return errorResult(`background:true returns immediately — cannot use ${ignored.join(", ")} (they require waiting for output).`);
        }
      }
      const shellBin = shellPath || "/bin/zsh";
      // Expand tilde in cwd (Node spawn does not expand ~ automatically)
      const resolvedCwd = cwd?.startsWith("~/") ? homedir() + cwd.slice(1) : cwd === "~" ? homedir() : cwd;
      // Background mode: start process detached and return PID immediately.
      // Wait one event-loop turn so spawn errors (for example, missing shell) can be
      // reported as MCP errors instead of becoming unhandled ChildProcess errors.
      if (background) {
        const child = spawn(shellBin, ["-c", command], {
          cwd: resolvedCwd,
          env: env ? { ...process.env, ...env } : process.env,
          detached: true,
          stdio: "ignore",
        });
        const spawnError = await new Promise<Error | null>((resolve) => {
          let settled = false;
          const finish = (err: Error | null) => {
            if (settled) return;
            settled = true;
            resolve(err);
          };
          child.once("error", finish);
          setImmediate(() => finish(null));
        });
        if (spawnError) {
          return errorResult(`Failed to start background shell ${shellBin}: ${spawnError.message}`);
        }
        child.unref();
        return textResult(JSON.stringify({ background: true, pid: child.pid, command }));
      }

      const shellBeforeHash = verifyChange ? await captureScreenHash() : "";
      const t0 = Date.now();
      let result = await runCommand(command, {
        cwd: resolvedCwd,
        timeout: timeout ?? 30000,
        input,
        env,
        shell: shellBin,
      });
      // Retry on non-zero exit if retries specified
      if (retries && result.exitCode !== 0 && !result.timedOut) {
        for (let r = 0; r < retries; r++) {
          await new Promise(resolve => setTimeout(resolve, 2000));
          result = await runCommand(command, { cwd: resolvedCwd, timeout: timeout ?? 30000, input, env, shell: shellBin });
          if (result.exitCode === 0 || result.timedOut) break;
        }
      }
      const elapsed = Date.now() - t0;

      // Apply tail: keep only last N lines of stdout
      if (tail && result.stdout) {
        const lines = result.stdout.split("\n");
        if (lines.length > tail) {
          result.stdout = `... (${lines.length - tail} lines omitted)\n` + lines.slice(-tail).join("\n");
        }
      }

      // Apply head: keep only first N lines of stdout
      if (head && result.stdout) {
        const lines = result.stdout.split("\n");
        if (lines.length > head) {
          result.stdout = lines.slice(0, head).join("\n") + `\n... (${lines.length - head} lines omitted)`;
        }
      }

      // Apply outputFilter: keep only lines matching the regex pattern (case-insensitive)
      if (outputFilter) {
        let filterRe: RegExp;
        try { filterRe = new RegExp(outputFilter, "i"); } catch { return errorResult(`outputFilter: invalid regex pattern: ${outputFilter}`); }
        if (result.stdout) {
          const filtered = result.stdout.split("\n").filter(l => filterRe.test(l));
          result.stdout = filtered.join("\n");
        }
        if (filterStderr && result.stderr) {
          const filteredErr = result.stderr.split("\n").filter(l => filterRe.test(l));
          result.stderr = filteredErr.join("\n");
        }
      }

      const MAX_OUTPUT = maxOutput ?? 50 * 1024; // 50KB per stream default
      const truncate = (s: string, label: string) => {
        if (s.length > MAX_OUTPUT) return `${s.slice(0, MAX_OUTPUT)}\n... (truncated ${Math.round((s.length - MAX_OUTPUT) / 1024)}KB from ${label})`;
        return s.trimEnd();
      };

      // parseJSON: try to parse stdout as JSON and pretty-print it
      if (parseJSON && result.stdout.trim() && !result.timedOut) {
        try {
          const parsed = JSON.parse(result.stdout.trim());
          result.stdout = JSON.stringify(parsed, null, 2);
        } catch (e) {
          result.stdout = result.stdout + `\n(parseJSON: failed to parse — ${(e as Error).message})`;
        }
      }

      // parseTable: parse whitespace-aligned table using column-position alignment from header
      if (parseTable && result.stdout.trim() && !result.timedOut) {
        const rawLines = result.stdout.trimEnd().split("\n").filter(l => l.trim().length > 0);
        if (rawLines.length >= 2) {
          const headerLine = rawLines[0];
          const headers: string[] = [];
          const positions: number[] = [];
          const headerRe = /\S+/g;
          let m: RegExpExecArray | null;
          while ((m = headerRe.exec(headerLine)) !== null) {
            headers.push(m[0]);
            positions.push(m.index);
          }
          if (headers.length >= 2) {
            const rows = rawLines.slice(1).map(line => {
              const obj: Record<string, string> = {};
              for (let i = 0; i < headers.length; i++) {
                const start = positions[i];
                const end = i < headers.length - 1 ? positions[i + 1] : undefined;
                // trim() handles right-aligned columns (leading spaces) and trailing spaces
                const cell = (end !== undefined ? line.slice(start, end) : line.slice(start)).trim();
                obj[headers[i]] = cell;
              }
              return obj;
            });
            result.stdout = JSON.stringify({ columns: headers, rows, count: rows.length }, null, 2);
          } else {
            result.stdout = result.stdout + "\n(parseTable: header had fewer than 2 columns — raw output returned)";
          }
        } else {
          result.stdout = result.stdout + "\n(parseTable: need at least 2 lines (header + data) — raw output returned)";
        }
      }

      const parts: string[] = [];
      if (result.timedOut) parts.push(`Command timed out after ${elapsed}ms.`);
      if (result.stdout.trim()) parts.push(`stdout:\n${truncate(result.stdout, "stdout")}`);
      if (result.stderr.trim()) parts.push(`stderr:\n${truncate(result.stderr, "stderr")}`);
      // Always show exit code when non-zero so caller can interpret (e.g. grep exit 1 = no matches)
      if (result.exitCode !== 0) parts.push(`exit code: ${result.exitCode}`);
      // Show timing for slow commands (>1s) to help diagnose performance
      if (elapsed >= 1000) parts.push(`(${(elapsed / 1000).toFixed(1)}s)`);

      const text = parts.join("\n\n") || "(no output)";
      // Only mark as error for timeouts — non-zero exit codes like grep(1)/diff(1)/test(1) are
      // legitimate results, not tool failures. Caller can check "exit code: N" in the text.
      const isError = result.timedOut;

      // Parallelize: notification + afterAction (both independent post-command operations)
      const notifPromise = notify
        ? (() => { const status = result.timedOut ? "timed out" : (result.exitCode === 0 ? "completed" : `exit ${result.exitCode}`);
          return execCommand("/usr/bin/osascript", ["-e", `display notification ${JSON.stringify(`${status} (${(elapsed / 1000).toFixed(1)}s)`)} with title "Shell Command" subtitle ${JSON.stringify(command.slice(0, 60))}`], { timeout: 3000 }).catch(() => {}); })()
        : Promise.resolve();
      const [, extra] = await Promise.all([notifPromise, afterAction(wait, screenshot)]);
      let shellChangeNote = "";
      if (verifyChange && shellBeforeHash) {
        await new Promise(r => setTimeout(r, 300));
        const afterHash = await captureScreenHash();
        shellChangeNote = ` screenChanged:${afterHash !== "" && afterHash !== shellBeforeHash}`;
      }
      // confirmText: poll AX tree until specified text APPEARS after command runs
      const shellConfirmInfo = shellConfirmText !== undefined
        ? await pollAXConfirmText(shellConfirmText, { app: confirmApp, timeoutMs: shellConfirmTextTimeout })
        : undefined;
      // confirmGoneText: poll AX tree until specified text DISAPPEARS after command runs
      const shellConfirmGoneInfo = shellConfirmGoneText !== undefined
        ? await pollAXConfirmGoneText(shellConfirmGoneText, { app: confirmApp, timeoutMs: shellConfirmGoneTextTimeout })
        : undefined;
      const shellConfirmNote = shellConfirmInfo ? `\nconfirmText: ${JSON.stringify(shellConfirmInfo)}` : "";
      const shellConfirmGoneNote = shellConfirmGoneInfo ? `\nconfirmGoneText: ${JSON.stringify(shellConfirmGoneInfo)}` : "";
      return isError ? errorResult(text + shellChangeNote + shellConfirmNote + shellConfirmGoneNote, ...extra) : textResult(text + shellChangeNote + shellConfirmNote + shellConfirmGoneNote, ...extra);
    }
  );
}
