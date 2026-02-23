import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { registerWindowManagementTools } from "./management.js";
import { registerNativeUITools } from "./native-ui.js";
import { registerReadUITool } from "./read-ui.js";
import { registerSystemTools } from "./system.js";

export function registerWindowTools(server: McpServer) {
  registerWindowManagementTools(server);
  registerNativeUITools(server);
  registerReadUITool(server);
  registerSystemTools(server);
}
