import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { activateApp } from "../utils/exec.js";
import { afterAction } from "../utils/capture.js";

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
        app: z.string().optional()
          .describe("App to activate before waiting. Ensures the right app is frontmost for the screenshot."),
        screenshot: z.boolean().optional()
          .describe("If true, capture a screenshot after waiting to see the current state."),
      }),
    },
    async ({ ms, app, screenshot }) => {
      const appWarn = await activateApp(app);
      await new Promise((resolve) => setTimeout(resolve, ms));
      const extra = await afterAction(undefined, screenshot);
      return {
        content: [{ type: "text", text: `Waited ${ms}ms${appWarn}` }, ...extra],
      };
    }
  );
}
