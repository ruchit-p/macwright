// Cross-platform MCP schema test. Verifies the server starts, initializes, and exposes the expected tool catalog.
// Run: node test/schema.cjs

const { spawn } = require("child_process");
const path = require("path");

const expectedTools = [
  "screenshot", "screen_parse", "click", "double_click", "right_click", "triple_click", "move_mouse", "drag",
  "get_mouse_position", "hover_and_wait", "inspect_element", "type_text", "press_key", "scroll", "open_app",
  "focus_window", "list_windows", "resize_window", "get_frontmost_app", "close_window", "minimize_window",
  "fullscreen_window", "quit_app", "dismiss_sheet", "navigate_file_dialog", "get_selected_text", "click_menu_item",
  "ax_click", "ax_action", "ax_drag", "ax_read_table", "read_ui", "open_spotlight", "wait_for_ui",
  "navigate_system_pref", "get_screen_size", "get_clipboard", "set_clipboard", "run_applescript", "wait",
  "wait_for_change", "send_notification", "safari_url", "safari_navigate_back", "safari_navigate_forward",
  "safari_reload", "safari_js", "find_element", "click_element", "focus_element", "scroll_to_element",
  "hover_element", "click_text", "get_form_fields", "fill_form", "scroll_page", "drag_element", "scroll_element",
  "safari_tabs", "get_page_info", "page_snapshot", "get_table_data", "get_page_text", "get_links",
  "get_element_attr", "is_element_visible", "screenshot_element", "wait_for_element", "wait_for_function",
  "wait_for_url", "wait_for_text", "run_shell",
];

function fail(message, child) {
  if (child) child.kill();
  console.error(`FAIL: ${message}`);
  process.exit(1);
}

const child = spawn("node", [path.join(__dirname, "..", "dist", "index.js")], { stdio: ["pipe", "pipe", "pipe"] });
let stdout = "";
let stderr = "";
let listed = false;

child.stderr.on("data", (d) => { stderr += d.toString(); });
child.on("error", (err) => fail(`could not start server: ${err.message}`));

child.stdout.on("data", (data) => {
  stdout += data.toString();
  for (const line of stdout.split("\n")) {
    if (!line.trim()) continue;
    let msg;
    try { msg = JSON.parse(line); } catch { continue; }
    if (msg.id !== 2 || listed) continue;
    listed = true;
    const tools = msg.result?.tools || [];
    const names = tools.map((t) => t.name).sort();
    const missing = expectedTools.filter((name) => !names.includes(name));
    const extras = names.filter((name) => !expectedTools.includes(name));
    const withoutDescription = tools.filter((t) => !t.description || t.description.length < 20).map((t) => t.name);
    const withoutSchema = tools.filter((t) => !t.inputSchema || t.inputSchema.type !== "object").map((t) => t.name);
    if (missing.length || extras.length || withoutDescription.length || withoutSchema.length) {
      fail(JSON.stringify({ missing, extras, withoutDescription, withoutSchema }, null, 2), child);
    }
    console.log(`PASS: schema exposes ${tools.length} tools with descriptions and object input schemas`);
    child.kill();
    process.exit(0);
  }
});

child.stdin.write(JSON.stringify({
  jsonrpc: "2.0",
  id: 1,
  method: "initialize",
  params: {
    protocolVersion: "2024-11-05",
    capabilities: {},
    clientInfo: { name: "schema-test", version: "1.0" },
  },
}) + "\n");
child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");
child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} }) + "\n");

setTimeout(() => {
  fail(`timed out waiting for tools/list. stderr: ${stderr.slice(0, 500)}`, child);
}, 10000);
