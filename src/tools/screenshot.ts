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
        "Capture a screenshot of the entire screen. Returns the image as base64-encoded PNG. Use this to see what's currently displayed on screen before taking actions.",
      inputSchema: z.object({}),
    },
    async () => {
      const tmpFile = join(tmpdir(), `macwright-screenshot-${Date.now()}.png`);
      try {
        const result = await execCommand(
          "/usr/sbin/screencapture",
          ["-x", "-t", "png", tmpFile],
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
        const imageBuffer = await readFile(tmpFile);
        const base64String = imageBuffer.toString("base64");
        return {
          content: [
            { type: "image", data: base64String, mimeType: "image/png" },
            { type: "text", text: "Screenshot captured" },
          ],
        };
      } finally {
        await unlink(tmpFile).catch(() => {});
      }
    }
  );
}
