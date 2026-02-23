import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { registerWindowManagementTools } from "./management.js";
import { registerNativeUITools } from "./native-ui.js";
import { registerReadUITool } from "./read-ui.js";
import { registerSystemTools } from "./system.js";
import { registerWindowActionTools } from "./window-actions.js";

export function registerWindowTools(server: McpServer) {
  registerWindowManagementTools(server);
  registerWindowActionTools(server);
  registerNativeUITools(server);
  registerReadUITool(server);
  registerSystemTools(server);
}
