import { readFile, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { execCommand, errorResult, getAllDisplayBounds } from "./exec.js";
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

/** Capture a lightweight screen hash for change detection. Returns hash string or "" on failure. */
export async function captureScreenHash(): Promise<string> {
  const tmpF = join(tmpdir(), `macwright-hash-${Date.now()}.jpg`);
  try {
    await execCommand("/usr/sbin/screencapture", ["-x", "-t", "jpg", tmpF], { timeout: 5000 });
    const buf = await readFile(tmpF);
    let h = 0;
    for (let i = 0; i < buf.length; i += 256) { h = (h * 31 + buf[i]) >>> 0; }
    return String(h);
  } catch { return ""; }
  finally { await unlink(tmpF).catch(() => {}); }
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
    // Single sips call: resize to max 1280px + set quality 75 + read final dimensions
    // -Z: no upscaling, -s formatOptions 75: explicit JPEG quality (~20% smaller than sips default ~85)
    let dimStr = "";
    let scaleNote = "";
    // Parallelize: sips resize+dims + display bounds (display cache is 30s TTL, so usually free)
    const [info, displays] = await Promise.all([
      execCommand("/usr/bin/sips", ["-Z", "1280", "-s", "formatOptions", "75", "-g", "pixelWidth", "-g", "pixelHeight", tmpFile], { timeout: 10000 }),
      getAllDisplayBounds(),
    ]);
    const wm = info.stdout.match(/pixelWidth:\s*(\d+)/);
    const hm = info.stdout.match(/pixelHeight:\s*(\d+)/);
    if (wm && hm) {
      dimStr = ` ${wm[1]}×${hm[1]}`;
      const imgW = parseInt(wm[1], 10);
      const screenW = displays[0]?.width ?? 0;
      if (screenW > 0 && imgW > 0 && imgW < screenW) {
        const scale = (screenW / imgW).toFixed(2);
        scaleNote = `. Coords: multiply by ${scale} (${imgW}px → ${screenW}px screen)`;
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
      { type: "text", text: `Screenshot captured (${sizeKB}KB jpg${dimStr})${scaleNote}${lockWarning}` },
    ];
  } finally {
    await unlink(tmpFile).catch(() => {});
  }
}
