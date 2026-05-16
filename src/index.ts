#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { registerScreenshotTools } from "./tools/screenshot.js";
import { registerMouseTools } from "./tools/mouse.js";
import { registerKeyboardTools } from "./tools/keyboard.js";
import { registerScrollTools } from "./tools/scroll.js";
import { registerWindowTools } from "./tools/window/index.js";
import { registerScreenTools } from "./tools/screen.js";
import { registerClipboardTools } from "./tools/clipboard.js";
import { registerAppleScriptTools } from "./tools/applescript.js";
import { registerWaitTools } from "./tools/wait.js";
import { registerNotificationTools } from "./tools/notification.js";
import { registerSafariTools } from "./tools/safari/index.js";
import { registerShellTools } from "./tools/shell.js";

const server = new McpServer({
  name: "macwright",
  version: "0.1.0",
});

registerScreenshotTools(server);
registerMouseTools(server);
registerKeyboardTools(server);
registerScrollTools(server);
registerWindowTools(server);
registerScreenTools(server);
registerClipboardTools(server);
registerAppleScriptTools(server);
registerWaitTools(server);
registerNotificationTools(server);
registerSafariTools(server);
registerShellTools(server);

const transport = new StdioServerTransport();
await server.connect(transport);
