import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { registerScreenshotTools } from "./tools/screenshot.js";

const server = new McpServer({
  name: "macwright",
  version: "0.1.0",
});

registerScreenshotTools(server);

const transport = new StdioServerTransport();
await server.connect(transport);
