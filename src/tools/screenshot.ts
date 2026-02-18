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
        "Capture a screenshot of the entire screen. Returns a base64-encoded image. By default captures as JPEG (much smaller than PNG on retina displays). Use format='png' only when you need pixel-perfect accuracy.",
      inputSchema: z.object({
        format: z
          .enum(["png", "jpg"])
          .optional()
          .default("jpg")
          .describe("Image format. 'jpg' is ~10x smaller than 'png' on retina displays."),
        maxWidth: z
          .number()
          .optional()
          .default(1280)
          .describe("Maximum width in pixels. Defaults to 1280 for fast, compact images. Set higher (e.g. 2560) for more detail, or 0 to disable downscaling."),
      }),
    },
    async ({ format, maxWidth }) => {
      const ext = format === "png" ? "png" : "jpg";
      const tmpFile = join(tmpdir(), `macwright-screenshot-${Date.now()}.${ext}`);
      try {
        const result = await execCommand(
          "/usr/sbin/screencapture",
          ["-x", "-t", ext, tmpFile],
          { timeout: 15000 }
        );
        if (result.exitCode !== 0) {
          return {
            content: [
              {
                type: "text",
                text: `Screenshot failed: ${result.stderr}`,
              },
            ],
            isError: true,
          };
        }
        // Downscale (default 1280px, 0 to disable)
        if (maxWidth && maxWidth > 0) {
          await execCommand(
            "/usr/bin/sips",
            ["--resampleWidth", String(maxWidth), tmpFile],
            { timeout: 10000 }
          );
        }

        const imageBuffer = await readFile(tmpFile);
        const base64String = imageBuffer.toString("base64");
        const mimeType = format === "png" ? "image/png" : "image/jpeg";
        const sizeKB = Math.round(imageBuffer.length / 1024);
        return {
          content: [
            { type: "image", data: base64String, mimeType },
            { type: "text", text: `Screenshot captured (${sizeKB}KB ${ext})` },
          ],
        };
      } finally {
        await unlink(tmpFile).catch(() => {});
      }
    }
  );
}
