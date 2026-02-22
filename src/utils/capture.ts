import { readFile, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { execCommand } from "./exec.js";
import { isScreenLocked } from "./screen-lock.js";

/** Zod schema fields for wait and screenshot params. Spread into tool inputSchema objects. */
export const afterActionSchema = {
  wait: z
    .number()
    .optional()
    .describe("Milliseconds to wait after the action. Useful for letting UI animations settle."),
  screenshot: z
    .boolean()
    .optional()
    .describe("If true, capture a screenshot after the action and include it in the response."),
};

/** Wait (if requested) then capture screenshot (if requested). Returns content blocks to append. */
export async function afterAction(wait?: number, screenshot?: boolean) {
  if (wait) await new Promise((r) => setTimeout(r, wait));
  if (screenshot) return await captureScreenshot();
  return [];
}

/** Capture a screenshot and return MCP image content blocks to append to a response. */
export async function captureScreenshot(): Promise<
  Array<{ type: "image"; data: string; mimeType: string } | { type: "text"; text: string }>
> {
  // Wake display if sleeping (caffeinate -u sends user-activity assertion, waking the screen)
  await execCommand("caffeinate", ["-u", "-t", "1"], { timeout: 3000 });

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
    // Get final dimensions
    let dimStr = "";
    try {
      const dimInfo = await execCommand("/usr/bin/sips", ["-g", "pixelWidth", "-g", "pixelHeight", tmpFile], { timeout: 3000 });
      const wm = dimInfo.stdout.match(/pixelWidth:\s*(\d+)/);
      const hm = dimInfo.stdout.match(/pixelHeight:\s*(\d+)/);
      if (wm && hm) dimStr = ` ${wm[1]}×${hm[1]}`;
    } catch { /* ignore */ }
    const imageBuffer = await readFile(tmpFile);
    const sizeKB = Math.round(imageBuffer.length / 1024);
    const lockWarning = await isScreenLocked()
      ? "\n⚠️ Screen is LOCKED — this shows the lock screen, not the active app."
      : "";
    return [
      { type: "image", data: imageBuffer.toString("base64"), mimeType: "image/jpeg" },
      { type: "text", text: `Screenshot captured (${sizeKB}KB jpg${dimStr})${lockWarning}` },
    ];
  } finally {
    await unlink(tmpFile).catch(() => {});
  }
}
