import { readFile, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { execCommand } from "../utils/exec.js";

export function registerScreenshotTools(server: McpServer) {
  server.registerTool(
    "screenshot",
    {
      title: "Screenshot",
      description:
        "Capture a screenshot of the screen or a region. Returns a base64-encoded image. Defaults to JPEG at 1280px width for fast, compact results. Use region params (x, y, width, height) to capture just part of the screen - much faster and smaller for focused areas.",
      inputSchema: z.object({
        format: z
          .enum(["png", "jpg"])
          .optional()
          .default("jpg")
          .describe("Image format. 'jpg' is ~10x smaller than 'png' on retina."),
        maxWidth: z
          .number()
          .optional()
          .default(1280)
          .describe("Max width in pixels. Defaults to 1280. Set 0 for full resolution."),
        x: z.number().optional().describe("Region capture: X origin (top-left)"),
        y: z.number().optional().describe("Region capture: Y origin (top-left)"),
        width: z.number().optional().describe("Region capture: width in pixels"),
        height: z.number().optional().describe("Region capture: height in pixels"),
      }),
    },
    async ({ format, maxWidth, x, y, width, height }) => {
      const ext = format === "png" ? "png" : "jpg";
      const tmpFile = join(tmpdir(), `macwright-screenshot-${Date.now()}.${ext}`);
      try {
        // Wake display if sleeping to avoid black screenshot
        await execCommand("caffeinate", ["-u", "-t", "1"], { timeout: 3000 });
        const args = ["-x", "-t", ext];
        // Region capture if all 4 params provided
        if (
          x !== undefined &&
          y !== undefined &&
          width !== undefined &&
          height !== undefined
        ) {
          args.push("-R", `${x},${y},${width},${height}`);
        }
        args.push(tmpFile);

        const result = await execCommand("/usr/sbin/screencapture", args, {
          timeout: 15000,
        });
        if (result.exitCode !== 0) {
          return {
            content: [
              { type: "text", text: `Screenshot failed: ${result.stderr}` },
            ],
            isError: true,
          };
        }
        // Downscale if image is wider than maxWidth (default 1280px, 0 to disable)
        if (maxWidth && maxWidth > 0) {
          // Check current width first to avoid upscaling
          const info = await execCommand(
            "/usr/bin/sips",
            ["-g", "pixelWidth", tmpFile],
            { timeout: 5000 }
          );
          const widthMatch = info.stdout.match(/pixelWidth:\s*(\d+)/);
          const currentWidth = widthMatch ? parseInt(widthMatch[1], 10) : 0;
          if (currentWidth > maxWidth) {
            await execCommand(
              "/usr/bin/sips",
              ["--resampleWidth", String(maxWidth), tmpFile],
              { timeout: 10000 }
            );
          }
        }

        // Get final dimensions for reporting
        let dimStr = "";
        try {
          const dimInfo = await execCommand(
            "/usr/bin/sips",
            ["-g", "pixelWidth", "-g", "pixelHeight", tmpFile],
            { timeout: 3000 }
          );
          const wm = dimInfo.stdout.match(/pixelWidth:\s*(\d+)/);
          const hm = dimInfo.stdout.match(/pixelHeight:\s*(\d+)/);
          if (wm && hm) dimStr = ` ${wm[1]}×${hm[1]}`;
        } catch { /* ignore */ }

        const imageBuffer = await readFile(tmpFile);
        const base64String = imageBuffer.toString("base64");
        const mimeType = format === "png" ? "image/png" : "image/jpeg";
        const sizeKB = Math.round(imageBuffer.length / 1024);
        // Check if screen is locked (screenshot will show lock screen, not app)
        let lockWarning = "";
        try {
          const ioreg = await execCommand("/usr/sbin/ioreg", ["-n", "Root", "-d1", "-c", "IORegistryEntry", "-a"], { timeout: 2000 });
          if (ioreg.stdout.includes("<key>CGSSessionScreenIsLocked</key>") && ioreg.stdout.includes("<true/>")) {
            lockWarning = "\n⚠️ Screen is LOCKED — this shows the lock screen, not the active app. Native clicks/keystrokes will go to the lock screen. JS-based Safari tools still work.";
          }
        } catch { /* ignore */ }
        return {
          content: [
            { type: "image", data: base64String, mimeType },
            { type: "text", text: `Screenshot captured (${sizeKB}KB ${ext}${dimStr})${lockWarning}` },
          ],
        };
      } finally {
        await unlink(tmpFile).catch(() => {});
      }
    }
  );
}
