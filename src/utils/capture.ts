import { readFile, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { execCommand, errorResult } from "./exec.js";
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

/** Return an error result with optional screenshot. */
export async function screenshotError(msg: string, screenshot?: boolean) {
  const extra = screenshot ? await captureScreenshot() : [];
  return errorResult(msg, ...extra);
}

/** Wake display if sleeping (caffeinate -u sends user-activity assertion). Cached for 5s. */
let _lastWake = 0;
export async function wakeDisplay(): Promise<void> {
  const now = Date.now();
  if (now - _lastWake < 5000) return; // recently woken, skip
  _lastWake = now;
  await execCommand("caffeinate", ["-u", "-t", "1"], { timeout: 3000 });
}

/** Capture a screenshot and return MCP image content blocks to append to a response. */
async function captureScreenshot(): Promise<
  Array<{ type: "image"; data: string; mimeType: string } | { type: "text"; text: string }>
> {
  await wakeDisplay();

  const tmpFile = join(tmpdir(), `macwright-capture-${Date.now()}.jpg`);
  try {
    const result = await execCommand("/usr/sbin/screencapture", ["-x", "-t", "jpg", tmpFile], {
      timeout: 15000,
    });
    if (result.exitCode !== 0) {
      return [{ type: "text", text: `(screenshot failed: ${result.stderr})` }];
    }
    // Get dimensions and downscale to 1280px width if needed
    let dimStr = "";
    const info = await execCommand("/usr/bin/sips", ["-g", "pixelWidth", "-g", "pixelHeight", tmpFile], { timeout: 5000 });
    const wm = info.stdout.match(/pixelWidth:\s*(\d+)/);
    const hm = info.stdout.match(/pixelHeight:\s*(\d+)/);
    if (wm && hm) {
      const origW = parseInt(wm[1], 10);
      if (origW > 1280) {
        await execCommand("/usr/bin/sips", ["--resampleWidth", "1280", tmpFile], { timeout: 10000 });
        // Compute new height proportionally (sips maintains aspect ratio)
        const newH = Math.round(parseInt(hm[1], 10) * 1280 / origW);
        dimStr = ` 1280×${newH}`;
      } else {
        dimStr = ` ${wm[1]}×${hm[1]}`;
      }
    }
    // Parallelize: file read + lock check (independent)
    const [imageBuffer, locked] = await Promise.all([readFile(tmpFile), isScreenLocked()]);
    const sizeKB = Math.round(imageBuffer.length / 1024);
    const lockWarning = locked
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
