// Smoke test: verify all tools are registered and respond without errors
// Run: node test/smoke.cjs

const { spawn } = require("child_process");
const path = require("path");

if (process.platform !== "darwin" && process.env.MACWRIGHT_RUN_NATIVE_SMOKE !== "1") {
  console.log("SKIP: native smoke tests require macOS permissions. Run `npm run test:macos-smoke` on a configured Mac.");
  process.exit(0);
}

const TOOLS = [
  // Core
  ["screenshot", {}],
  ["get_screen_size", {}],
  ["get_frontmost_app", {}],
  ["list_windows", {}],
  // Clipboard
  ["get_clipboard", {}],
  ["set_clipboard", { text: "smoke-test" }],
  // Mouse
  ["get_mouse_position", {}],
  ["click", { x: 1, y: 1 }],
  ["move_mouse", { x: 100, y: 100 }],
  ["double_click", { x: 1, y: 1 }],
  ["right_click", { x: 1, y: 1 }],
  ["drag", { startX: 1, startY: 1, endX: 2, endY: 2 }],
  ["scroll", { x: 500, y: 500, amount: 0 }],
  // Keyboard
  ["type_text", { text: "" }],
  ["press_key", { key: "esc" }],
  // Windows
  ["open_app", { name: "Finder" }],
  ["focus_window", { app: "Finder" }],
  ["resize_window", { app: "Finder", x: 100, y: 100, width: 800, height: 600 }],
  // System
  ["run_applescript", { script: 'return "ok"' }],
  ["wait", { ms: 10 }],
  ["send_notification", { title: "Smoke Test", message: "Running" }],
  // Shell
  ["run_shell", { command: "echo smoke-ok" }],
  // Safari tools (require Safari running + JS permission — skip if not available)
  // These are excluded from smoke to keep tests lightweight
];

let passed = 0;
let failed = 0;
let idx = 0;

function runTest() {
  if (idx >= TOOLS.length) {
    console.log(`\n${passed}/${passed + failed} passed`);
    process.exit(failed > 0 ? 1 : 0);
    return;
  }

  const [toolName, toolArgs] = TOOLS[idx++];
  const start = Date.now();

  const child = spawn("node", [path.join(__dirname, "..", "dist", "index.js")], {
    stdio: ["pipe", "pipe", "pipe"],
  });

  let stdout = "";
  let done = false;

  child.stdout.on("data", (data) => {
    stdout += data.toString();
    const lines = stdout.split("\n");
    for (const line of lines) {
      try {
        const j = JSON.parse(line);
        if (j.id === 2 && !done) {
          done = true;
          const elapsed = Date.now() - start;
          const isError = j.result?.isError || j.error;
          const outputText = JSON.stringify(j.result ?? j.error ?? "");
          const hasInvalidObjectString = outputText.includes("[object Ref]") || outputText.includes("[object Object]");
          if (isError || hasInvalidObjectString) {
            const reason = hasInvalidObjectString ? "invalid object string in output" : "tool error";
            console.log(`FAIL: ${toolName} (${elapsed}ms) - ${reason}`);
            failed++;
          } else {
            console.log(`PASS: ${toolName} (${elapsed}ms)`);
            passed++;
          }
          child.kill();
          runTest();
        }
      } catch (e) {}
    }
  });

  child.stdin.write(
    JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2024-11-05",
        capabilities: {},
        clientInfo: { name: "smoke", version: "1.0" },
      },
    }) + "\n"
  );

  child.stdin.write(
    JSON.stringify({
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: { name: toolName, arguments: toolArgs },
    }) + "\n"
  );

  setTimeout(() => {
    if (!done) {
      done = true;
      console.log(`TIMEOUT: ${toolName}`);
      failed++;
      child.kill();
      runTest();
    }
  }, 15000);
}

console.log(`Running smoke tests for ${TOOLS.length} tools...\n`);
runTest();
