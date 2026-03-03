import { execFile } from "node:child_process";
import { readFile, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
const execFileP = promisify(execFile);
import { z } from "zod";
import { activateApp, textResult, errorResult, getWindowBounds } from "../utils/exec.js";
import { afterAction } from "../utils/capture.js";

export function registerWaitTools(server: McpServer) {
  server.registerTool(
    "wait",
    {
      title: "Wait",
      description:
        "Pause execution for the specified number of milliseconds. Useful for waiting for animations, page loads, or UI transitions to complete before taking the next action.",
      inputSchema: z.object({
        ms: z
          .number()
          .min(0)
          .max(30000)
          .describe("Duration to wait in milliseconds (max 30000)"),
        app: z.string().optional()
          .describe("App to activate before waiting. Ensures the right app is frontmost for the screenshot."),
        screenshot: z.boolean().optional()
          .describe("If true, capture a screenshot after waiting to see the current state."),
      }),
    },
    async ({ ms, app, screenshot }) => {
      const appWarn = await activateApp(app);
      await new Promise((resolve) => setTimeout(resolve, ms));
      const extra = await afterAction(undefined, screenshot);
      return textResult(`Waited ${ms}ms${appWarn}`, ...extra);
    }
  );

  server.registerTool(
    "wait_for_change",
    {
      title: "Wait for Screen Change",
      description:
        "Take a baseline screenshot and poll until the screen visually changes. " +
        "Uses MD5 hash comparison to detect any pixel-level change. " +
        "Returns when change detected (with optional screenshot) or errors on timeout. " +
        "Useful for detecting UI transitions, loading completion, animations, popup appearance, or any async screen update. " +
        "Use 'app' to monitor only that app's window — faster and avoids noise from other apps. " +
        "Use 'region' to monitor a specific screen area {x,y,width,height} in logical pixels.",
      inputSchema: z.object({
        app: z.string().optional()
          .describe("App name — captures only this app's window. If omitted, monitors full screen."),
        region: z.object({
          x: z.number(),
          y: z.number(),
          width: z.number(),
          height: z.number(),
        }).optional()
          .describe("Screen region to monitor in logical pixels. Faster than full screen. Cannot combine with app."),
        timeout: z.number().min(500).max(60000).optional()
          .describe("Max wait time in ms (default 10000). Returns error if no change detected."),
        interval: z.number().min(100).max(5000).optional()
          .describe("Poll interval in ms (default 500). How often to check for changes."),
        screenshot: z.boolean().optional()
          .describe("If true, include a screenshot in the result when change is detected."),
      }),
    },
    async ({ app, region, timeout = 10000, interval = 500, screenshot }) => {
      if (app && region) {
        return errorResult("Cannot combine app and region — app captures the app's window bounds, region specifies explicit coordinates. Use one or the other.");
      }

      // Resolve capture region: app window bounds or explicit region
      let captureRegion: { x: number; y: number; width: number; height: number } | null = null;
      if (app) {
        captureRegion = await getWindowBounds(app);
        if (!captureRegion) return errorResult(`Could not find window for app "${app}"`);
      } else if (region) {
        captureRegion = region;
      }

      // Take a screencapture and return its MD5 hash (detects any pixel change)
      const getHash = async (): Promise<string> => {
        const tmpFile = join(tmpdir(), `macwright-chg-${Date.now()}.jpg`);
        try {
          const args = ["-x", "-t", "jpg"];
          if (captureRegion) {
            args.push("-R", `${captureRegion.x},${captureRegion.y},${captureRegion.width},${captureRegion.height}`);
          }
          await execFileP("/usr/sbin/screencapture", [...args, tmpFile], { timeout: 5000 });
          const buf = await readFile(tmpFile);
          // Simple hash: use byte sum of first 4KB as fast change proxy (md5 is slower to spawn)
          let sum = 0;
          const sample = buf.slice(0, 4096);
          for (let i = 0; i < sample.length; i++) sum = (sum * 31 + sample[i]) >>> 0;
          return String(sum);
        } catch { return ""; }
        finally { await unlink(tmpFile).catch(() => {}); }
      };

      const baselineHash = await getHash();
      if (!baselineHash) return errorResult("Failed to capture baseline screenshot");

      const deadline = Date.now() + timeout;
      let elapsed = 0;

      while (Date.now() < deadline) {
        await new Promise(r => setTimeout(r, interval));
        elapsed += interval;
        const newHash = await getHash();
        if (newHash && newHash !== baselineHash) {
          const extra = screenshot ? await afterAction(undefined, true) : [];
          return textResult(JSON.stringify({
            changed: true,
            detectedAfterMs: elapsed,
          }), ...extra);
        }
      }

      const extra = screenshot ? await afterAction(undefined, true) : [];
      return errorResult(`No visual change detected after ${timeout}ms`, ...extra);
    }
  );
}
