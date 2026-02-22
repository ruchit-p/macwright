import { execCommand } from "./exec.js";

/** Check if the macOS screen is locked via ioreg. */
export async function isScreenLocked(): Promise<boolean> {
  try {
    const result = await execCommand("/usr/sbin/ioreg", ["-n", "Root", "-d1", "-a"], { timeout: 3000 });
    return result.stdout.includes("<key>CGSSessionScreenIsLocked</key>") && result.stdout.includes("<true/>");
  } catch { return false; }
}
