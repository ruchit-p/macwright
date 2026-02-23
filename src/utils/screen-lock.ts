import { execCommand } from "./exec.js";

// Cache screen lock state for 2 seconds (ioreg call takes ~50ms)
let _lockCache: { value: boolean; expires: number } | null = null;

/** Check if the macOS screen is locked via ioreg (cached 2s). */
export async function isScreenLocked(): Promise<boolean> {
  const now = Date.now();
  if (_lockCache && now < _lockCache.expires) return _lockCache.value;
  try {
    const result = await execCommand("/usr/sbin/ioreg", ["-n", "Root", "-d1", "-a"], { timeout: 3000 });
    const locked = result.stdout.includes("<key>CGSSessionScreenIsLocked</key>") && result.stdout.includes("<true/>");
    _lockCache = { value: locked, expires: now + 2000 };
    return locked;
  } catch {
    _lockCache = { value: false, expires: now + 2000 };
    return false;
  }
}
