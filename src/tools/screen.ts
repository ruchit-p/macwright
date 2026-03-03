import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { execCommand, textResult, errorResult, getScreenshotScale } from "../utils/exec.js";

export function registerScreenTools(server: McpServer) {
  server.registerTool(
    "get_screen_size",
    {
      title: "Get Screen Size",
      description:
        "Get the screen resolution of all displays. Returns main display info plus any additional displays " +
        "with their origin coordinates (for multi-monitor coordinate mapping). " +
        "Origin (0,0) is top-left of main display. Secondary displays have negative/positive origins relative to main.",
      inputSchema: z.object({
        app: z.string().optional()
          .describe("App name. If provided, identifies which display the app's window is on (adds 'appDisplay' to output with display index and window bounds)."),
      }),
    },
    async ({ app }) => {
      // Single JXA call: get all display info + optional app display detection
      const appLine = app
        ? `try{var _app=Application(${JSON.stringify(app)});var _ws=_app.windows();if(_ws.length>0){var _b=_ws[0].bounds();var _cx=_b.x+_b.width/2,_cy=_b.y+_b.height/2;var _di=0;for(var _ai=0;_ai<count;_ai++){var _af=screens.objectAtIndex(_ai).frame;var _ax=_af.origin.x,_ay=mainH-_af.origin.y-_af.size.height;if(_cx>=_ax&&_cx<_ax+_af.size.width&&_cy>=_ay&&_cy<_ay+_af.size.height){_di=_ai;break;}}out.appDisplay={display:_di+1,bounds:_b};}}catch(e){}`
        : "";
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
var isDark = false;
try {
  var ud = $.NSUserDefaults.standardUserDefaults;
  var style = ud.stringForKey('AppleInterfaceStyle');
  if (style && ObjC.unwrap(style) === 'Dark') isDark = true;
} catch(e) {}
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
${appLine}
JSON.stringify(out);
`;
      const result = await execCommand(
        "/usr/bin/osascript",
        ["-l", "JavaScript", "-e", script],
        { timeout: 5000 }
      );
      if (result.exitCode !== 0) return errorResult(`Failed to get screen size: ${result.stderr}`);
      // Parse result and add screenshotScale (screenshot coord → screen coord multiplier)
      try {
        const parsed = JSON.parse(result.stdout.trim()) as Record<string, unknown>;
        const mainW = (parsed.width as number) ?? ((parsed.displays as Array<{width: number}>)?.[0]?.width) ?? 1280;
        parsed.screenshotScale = parseFloat(getScreenshotScale([{ x: 0, y: 0, width: mainW, height: 0 }]).toFixed(3));
        return textResult(JSON.stringify(parsed));
      } catch {
        return textResult(result.stdout.trim());
      }
    }
  );
}
