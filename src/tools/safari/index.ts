import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { registerSafariNavigationTools } from "./navigation.js";
import { registerSafariElementTools } from "./elements.js";
import { registerSafariFormTools } from "./forms.js";
import { registerSafariPageSnapshotTools } from "./page-snapshot.js";
import { registerSafariScrollingTools } from "./scrolling.js";
import { registerSafariTabTools } from "./tabs.js";
import { registerSafariPageReadingTools } from "./page-reading.js";
import { registerSafariWaitingTools } from "./waiting.js";

export function registerSafariTools(server: McpServer) {
  registerSafariNavigationTools(server);
  registerSafariElementTools(server);
  registerSafariFormTools(server);
  registerSafariScrollingTools(server);
  registerSafariTabTools(server);
  registerSafariPageSnapshotTools(server);
  registerSafariPageReadingTools(server);
  registerSafariWaitingTools(server);
}
