import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

export function registerWaitTools(server: McpServer) {
  server.registerTool(
    "wait",
    {
      title: "Wait",
      description:
        "Pause execution for the specified number of milliseconds. Useful for waiting for animations, page loads, or UI transitions to complete before taking the next action.",
      inputSchema: z.object({
        ms: z
          .number()
          .min(0)
          .max(30000)
          .describe("Duration to wait in milliseconds (max 30000)"),
      }),
    },
    async ({ ms }) => {
      await new Promise((resolve) => setTimeout(resolve, ms));
      return {
        content: [{ type: "text", text: `Waited ${ms}ms` }],
      };
    }
  );
}
