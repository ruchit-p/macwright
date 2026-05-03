// Verify screen_parse exposes screen-first post-click verification controls.
// Run: node test/screen-parse-schema.cjs

const { spawn } = require("child_process");
const path = require("path");

function request(child, msg) {
  child.stdin.write(JSON.stringify(msg) + "\n");
}

const child = spawn("node", [path.join(__dirname, "..", "dist", "index.js")], {
  stdio: ["pipe", "pipe", "pipe"],
});

let stdout = "";
let listed = false;
const timeout = setTimeout(() => {
  console.error("Timed out waiting for tools/list");
  child.kill();
  process.exit(1);
}, 10000);

child.stdout.on("data", (data) => {
  stdout += data.toString();
  for (const line of stdout.split("\n")) {
    if (!line.trim()) continue;
    let msg;
    try { msg = JSON.parse(line); } catch { continue; }
    if (msg.id !== 2 || listed) continue;
    listed = true;
    clearTimeout(timeout);
    const tools = msg.result?.tools || [];
    const screenParse = tools.find((t) => t.name === "screen_parse");
    if (!screenParse) throw new Error("screen_parse tool missing");
    const props = screenParse.inputSchema?.properties || {};
    for (const key of ["verifyChange", "waitAfterClick", "screenshotAfterClick"]) {
      if (!props[key]) {
        console.error(`Missing screen_parse input property: ${key}`);
        child.kill();
        process.exit(1);
      }
    }
    console.log("PASS: screen_parse exposes screen-first click verification controls");
    child.kill();
    process.exit(0);
  }
});

child.stderr.on("data", (data) => process.stderr.write(data));

request(child, {
  jsonrpc: "2.0",
  id: 1,
  method: "initialize",
  params: {
    protocolVersion: "2024-11-05",
    capabilities: {},
    clientInfo: { name: "schema-test", version: "1.0" },
  },
});
request(child, { jsonrpc: "2.0", id: 2, method: "tools/list", params: {} });
