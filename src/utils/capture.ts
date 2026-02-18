import { readFile, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execCommand } from "./exec.js";

/** Capture a screenshot and return MCP image content blocks to append to a response. */
export async function captureScreenshot(): Promise<
  Array<{ type: "image"; data: string; mimeType: string } | { type: "text"; text: string }>
> {
  const tmpFile = join(tmpdir(), `macwright-capture-${Date.now()}.jpg`);
  try {
    const result = await execCommand("/usr/sbin/screencapture", ["-x", "-t", "jpg", tmpFile], {
      timeout: 15000,
    });
    if (result.exitCode !== 0) {
      return [{ type: "text", text: `(screenshot failed: ${result.stderr})` }];
    }
    // Downscale to 1280px width
    const info = await execCommand("/usr/bin/sips", ["-g", "pixelWidth", tmpFile], { timeout: 5000 });
    const widthMatch = info.stdout.match(/pixelWidth:\s*(\d+)/);
    const currentWidth = widthMatch ? parseInt(widthMatch[1], 10) : 0;
    if (currentWidth > 1280) {
      await execCommand("/usr/bin/sips", ["--resampleWidth", "1280", tmpFile], { timeout: 10000 });
    }
    const imageBuffer = await readFile(tmpFile);
    const sizeKB = Math.round(imageBuffer.length / 1024);
    return [
      { type: "image", data: imageBuffer.toString("base64"), mimeType: "image/jpeg" },
      { type: "text", text: `Screenshot captured (${sizeKB}KB jpg)` },
    ];
  } finally {
    await unlink(tmpFile).catch(() => {});
  }
}
