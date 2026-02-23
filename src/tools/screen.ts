import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { execCommand } from "../utils/exec.js";

export function registerScreenTools(server: McpServer) {
  server.registerTool(
    "get_screen_size",
    {
      title: "Get Screen Size",
      description:
        "Get the screen resolution of all displays. Returns main display info plus any additional displays " +
        "with their origin coordinates (for multi-monitor coordinate mapping). " +
        "Origin (0,0) is top-left of main display. Secondary displays have negative/positive origins relative to main.",
      inputSchema: z.object({}),
    },
    async () => {
      const script = `
ObjC.import('AppKit');
var screens = $.NSScreen.screens;
var count = screens.count;
var mainH = screens.objectAtIndex(0).frame.size.height;
var result = [];
for (var i = 0; i < count; i++) {
  var s = screens.objectAtIndex(i);
  var f = s.frame;
  var vf = s.visibleFrame;
  var sf = s.backingScaleFactor;
  var d = {
    width: f.size.width,
    height: f.size.height,
    x: f.origin.x,
    y: mainH - f.origin.y - f.size.height,
  };
  if (sf > 1) d.scaleFactor = sf;
  if (i === 0) d.main = true;
  d.visibleArea = {
    x: vf.origin.x,
    y: mainH - vf.origin.y - vf.size.height,
    width: vf.size.width,
    height: vf.size.height
  };
  result.push(d);
}
// Detect dark mode
var isDark = false;
try {
  var ud = $.NSUserDefaults.standardUserDefaults;
  var style = ud.stringForKey('AppleInterfaceStyle');
  if (style && ObjC.unwrap(style) === 'Dark') isDark = true;
} catch(e) {}
// Detect Dock position and autohide
var dock = {};
try {
  var dockDefaults = $.NSUserDefaults.alloc.initWithSuiteName('com.apple.dock');
  var orient = dockDefaults.stringForKey('orientation');
  if (orient) dock.position = ObjC.unwrap(orient);
  dock.autohide = dockDefaults.boolForKey('autohide');
  var tileSize = dockDefaults.floatForKey('tilesize');
  if (tileSize > 0) dock.tileSize = tileSize;
} catch(e) {}
var out = result.length === 1 ? result[0] : {displays: result, count: count};
if (isDark) out.darkMode = true;
if (dock.position) out.dock = dock;
JSON.stringify(out);
`;
      const result = await execCommand(
        "/usr/bin/osascript",
        ["-l", "JavaScript", "-e", script],
        { timeout: 5000 }
      );
      if (result.exitCode !== 0) {
        return {
          content: [
            {
              type: "text",
              text: `Failed to get screen size: ${result.stderr}`,
            },
          ],
          isError: true,
        };
      }
      return {
        content: [{ type: "text", text: result.stdout.trim() }],
      };
    }
  );
}
