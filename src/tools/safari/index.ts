import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { registerSafariNavigationTools } from "./navigation.js";
import { registerSafariElementTools } from "./elements.js";
import { registerSafariScrollingTools } from "./scrolling.js";
import { registerSafariPageReadingTools } from "./page-reading.js";
import { registerSafariWaitingTools } from "./waiting.js";

export function registerSafariTools(server: McpServer) {
  registerSafariNavigationTools(server);
  registerSafariElementTools(server);
  registerSafariScrollingTools(server);
  registerSafariPageReadingTools(server);
  registerSafariWaitingTools(server);
}
