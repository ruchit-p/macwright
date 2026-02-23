import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { execCommand } from "../../utils/exec.js";
import { afterAction, captureScreenshot } from "../../utils/capture.js";
import { runSafariJS, pollForElement, getCurrentPageUrl, buildElementCheckJS, buildVisibleTextJS, findElementScreenCoords, isSafariNotRunning, SAFARI_NOT_RUNNING_MSG } from "./helpers.js";

export function registerSafariScrollingTools(server: McpServer) {
  server.registerTool(
    "scroll_page",
    {
      title: "Scroll Web Page",
      description:
        "Scroll the current Safari page using JavaScript window.scrollBy() or scrollTo(). Works regardless of which app is frontmost — no focus required. Use this instead of scroll for web pages. Returns new scroll position and a preview of visible text content. Use `pages` param to scroll by viewport heights (e.g. pages:1 = one screenful down, pages:-1 = one screenful up).",
      inputSchema: z.object({
        x: z
          .number()
          .optional()
          .describe("Horizontal scroll in pixels. Positive = right, negative = left. Default 0."),
        y: z
          .number()
          .optional()
          .describe("Vertical scroll in pixels. Positive = down, negative = up. Default 0."),
        pages: z
          .number()
          .optional()
          .describe("Scroll by viewport heights instead of pixels. pages:1 = one screenful down, pages:-1 = one screenful up. Keeps 10% overlap for reading context. Overrides y when set."),
        smooth: z
          .boolean()
          .optional()
          .describe("Use smooth scrolling animation. Default false (instant)."),
        absolute: z
          .boolean()
          .optional()
          .describe("If true, scroll to absolute position (scrollTo) instead of relative (scrollBy). Default false."),
        wait: z
          .number()
          .optional()
          .describe("Milliseconds to wait after scrolling. Useful for letting content load."),
        screenshot: z
          .boolean()
          .optional()
          .describe("If true, capture a screenshot after scrolling."),
      }),
    },
    async ({ x, y, pages, smooth, absolute, wait, screenshot }) => {
      const px = x ?? 0;
      const behavior = smooth ? "smooth" : "instant";
      const fn = absolute ? "scrollTo" : "scrollBy";
      // pages param: scroll by viewport heights with 10% overlap for reading context
      const pyExpr = pages !== undefined
        ? `Math.round(${pages} * window.innerHeight * 0.9)`
        : String(y ?? 0);
      const code = `(function(){var _py=${pyExpr};window.${fn}({top:_py,left:${px},behavior:'${behavior}'});var o={x:Math.round(window.scrollX),y:Math.round(window.scrollY),ph:document.documentElement.scrollHeight,vh:window.innerHeight,scrolledY:_py};${buildVisibleTextJS(300, "window.innerHeight")}return JSON.stringify(o)})()`;
      const result = await runSafariJS(code, 5000);
      if (result.exitCode !== 0) {
        const stderr = result.stderr;
        let message = `Scroll failed: ${stderr}`;
        if (stderr.includes("Allow JavaScript from Apple Events")) {
          message = "Safari JavaScript blocked. Enable: Develop > Developer Settings > Allow JavaScript from Apple Events.";
        } else if (isSafariNotRunning(stderr)) {
          message = SAFARI_NOT_RUNNING_MSG;
        }
        return { content: [{ type: "text", text: message }], isError: true };
      }
      let scrollX = 0, scrollY = 0, pageHeight = 0, viewportHeight = 0, scrolledY = 0;
      let visibleText = "";
      let currentHeading = "";
      let nextHeading = "";
      try {
        const d = JSON.parse(result.stdout.trim());
        scrollX = d.x; scrollY = d.y; pageHeight = d.ph; viewportHeight = d.vh; scrolledY = d.scrolledY ?? 0;
        visibleText = d.visibleText || "";
        currentHeading = d.currentHeading || "";
        nextHeading = d.nextHeading || "";
      } catch {
        // Fallback for old format
        [scrollX, scrollY] = result.stdout.trim().split(",").map(Number);
      }
      // Boundary indicators
      const atTop = scrollY === 0;
      const atBottom = pageHeight > 0 && scrollY + viewportHeight >= pageHeight - 1;
      const pct = pageHeight > viewportHeight ? Math.round(scrollY / (pageHeight - viewportHeight) * 100) : 100;
      const boundary = atTop && atBottom ? " (page fits in viewport)" : atTop ? " (at top)" : atBottom ? " (at bottom)" : ` (${pct}%)`;
      const py = pages !== undefined ? scrolledY : (y ?? 0);
      const pagesNote = pages !== undefined ? ` (${pages} page${Math.abs(pages) !== 1 ? "s" : ""} = ${scrolledY}px)` : "";
      const headingNote = currentHeading ? `\nSection: ${currentHeading}` : "";
      const nextHeadingNote = nextHeading ? `\nNext: ${nextHeading}` : "";
      const textNote = visibleText ? `\nVisible: ${visibleText}` : "";
      const totalPages = viewportHeight > 0 ? Math.ceil(pageHeight / viewportHeight) : 1;
      const currentPage = viewportHeight > 0 ? Math.floor(scrollY / viewportHeight) + 1 : 1;
      const pageNote = totalPages > 1 ? ` [page ${currentPage}/${totalPages}]` : "";
      const extra = await afterAction(wait, screenshot);
      return {
        content: [
          {
            type: "text",
            text: `Scrolled page ${absolute ? "to" : "by"} (${px}px, ${py}px)${pagesNote}. Position: scrollX=${scrollX}, scrollY=${scrollY}${boundary}${pageNote}${headingNote}${nextHeadingNote}${textNote}`,
          },
          ...extra,
        ],
      };
    }
  );

  server.registerTool(
    "drag_element",
    {
      title: "Drag DOM Element",
      description:
        "Drag one DOM element to another in Safari — drag-and-drop automation using CSS selectors. Scrolls both elements into view, computes their screen coordinates, then performs the drag. Auto-detects drag method: HTML5 DragEvent API for draggable='true' elements, native mouse drag for others (jQuery UI, Sortable.js). Reports which method was used.",
      inputSchema: z.object({
        startSelector: z.string().describe("CSS selector of the element to drag from"),
        endSelector: z.string().describe("CSS selector of the element to drag to (drop target)"),
        timeout: z.number().optional().describe("Auto-wait: max milliseconds to wait for both start and end elements to appear. Polls every 200ms. Useful for AJAX-loaded content."),
        wait: z.number().optional().describe("Milliseconds to wait after drag. Useful for animations."),
        screenshot: z.boolean().optional().describe("If true, capture screenshot after drag."),
      }),
    },
    async ({ startSelector, endSelector, timeout, wait, screenshot }) => {
      // Auto-wait for both elements if timeout specified
      if (timeout) {
        const startCheck = buildElementCheckJS(`document.querySelector(${JSON.stringify(startSelector)})`);
        if (!await pollForElement(startCheck, timeout)) {
          const pageUrl = await getCurrentPageUrl();
          return { content: [{ type: "text", text: `Timeout: start element "${startSelector}" not found after ${timeout}ms${pageUrl ? ` (on ${pageUrl})` : ""}` }], isError: true };
        }
        const endCheck = buildElementCheckJS(`document.querySelector(${JSON.stringify(endSelector)})`);
        if (!await pollForElement(endCheck, timeout)) {
          const pageUrl = await getCurrentPageUrl();
          return { content: [{ type: "text", text: `Timeout: end element "${endSelector}" not found after ${timeout}ms${pageUrl ? ` (on ${pageUrl})` : ""}` }], isError: true };
        }
      }
      // findElementScreenCoords scrolls into view by default
      const start = await findElementScreenCoords(startSelector);
      if ("error" in start) { const errShot = screenshot ? await captureScreenshot() : []; return { content: [{ type: "text", text: `Start element: ${start.error}` }, ...errShot], isError: true }; }

      const end = await findElementScreenCoords(endSelector);
      if ("error" in end) { const errShot = screenshot ? await captureScreenshot() : []; return { content: [{ type: "text", text: `End element: ${end.error}` }, ...errShot], isError: true }; }

      // Check if source element has draggable="true" — only HTML5 DnD elements use DragEvent API.
      // jQuery UI, Sortable.js etc. use mouse events and won't respond to synthetic DragEvents.
      const checkDraggable = `document.querySelector(${JSON.stringify(startSelector)})?.draggable===true`;
      const draggableResult = await runSafariJS(checkDraggable, 3000);
      const isDraggable = draggableResult.exitCode === 0 && draggableResult.stdout.trim() === "true";

      let webDnD = false;
      if (isDraggable) {
        // HTML5 DragEvent API — must run BEFORE native cliclick on draggable elements
        // (native mouse drag triggers browser's real DnD system, causing double-swap)
        const dragJS = `(function(){
  var src=document.querySelector(${JSON.stringify(startSelector)});
  var tgt=document.querySelector(${JSON.stringify(endSelector)});
  if(!src||!tgt)return "no-elements";
  var dt=new DataTransfer();
  // Intercept setData/getData: synthetic DataTransfer may not persist data across events
  // (browser security model restricts getData on synthetic DragEvents in some engines)
  var _store={};
  var _origSet=dt.setData.bind(dt);
  dt.setData=function(t,d){_store[t]=d;try{_origSet(t,d)}catch(e){}};
  var _origGet=dt.getData.bind(dt);
  dt.getData=function(t){return _store[t]!==undefined?_store[t]:_origGet(t)};
  src.dispatchEvent(new DragEvent("dragstart",{bubbles:true,cancelable:true,dataTransfer:dt}));
  tgt.dispatchEvent(new DragEvent("dragenter",{bubbles:true,cancelable:true,dataTransfer:dt}));
  tgt.dispatchEvent(new DragEvent("dragover",{bubbles:true,cancelable:true,dataTransfer:dt}));
  tgt.dispatchEvent(new DragEvent("drop",{bubbles:true,cancelable:true,dataTransfer:dt}));
  src.dispatchEvent(new DragEvent("dragend",{bubbles:true,cancelable:true,dataTransfer:dt}));
  return "ok";
})()`;
        const jsResult = await runSafariJS(dragJS, 5000);
        webDnD = jsResult.exitCode === 0 && jsResult.stdout.trim() === "ok";
      }

      // Native cliclick drag for non-draggable elements (jQuery UI, Sortable.js) or native apps
      if (!webDnD) {
        const dragResult = await execCommand("cliclick", [`dd:${start.x},${start.y}`, `dm:${end.x},${end.y}`, `du:${end.x},${end.y}`]);
        if (dragResult.exitCode !== 0) return { content: [{ type: "text", text: `Drag failed: ${dragResult.stderr}` }], isError: true };
      }

      const extra = await afterAction(wait, screenshot);
      const obj: Record<string, unknown> = { dragged: startSelector, to: endSelector, from: { x: start.x, y: start.y }, to_coords: { x: end.x, y: end.y }, method: webDnD ? "dragEvent" : "native" };
      if (start.hidden) obj.startHidden = true;
      if (end.hidden) obj.endHidden = true;
      if (start.obscuredBy) obj.startObscuredBy = start.obscuredBy;
      if (end.obscuredBy) obj.endObscuredBy = end.obscuredBy;
      return {
        content: [
          { type: "text", text: JSON.stringify(obj) },
          ...extra,
        ],
      };
    }
  );

  server.registerTool(
    "scroll_element",
    {
      title: "Scroll DOM Element",
      description:
        "Scroll a specific DOM element (overflow container) in Safari — for scrolling inside a div with overflow:auto/scroll, not the page. Returns new scrollTop/scrollLeft.",
      inputSchema: z.object({
        selector: z.string().describe("CSS selector for the scrollable container element"),
        y: z.number().optional().describe("Vertical scroll amount in pixels (positive=down, negative=up). Default 0."),
        x: z.number().optional().describe("Horizontal scroll amount in pixels. Default 0."),
        absolute: z.boolean().optional().describe("If true, scroll to absolute position instead of relative. Default false."),
        wait: z.number().optional().describe("Milliseconds to wait after scrolling. Useful for letting content load or animations settle."),
        screenshot: z.boolean().optional().describe("If true, capture screenshot after scrolling."),
      }),
    },
    async ({ selector, y = 0, x = 0, absolute, wait, screenshot }) => {
      const selectorJson = JSON.stringify(selector);
      const fn = absolute ? "scrollTo" : "scrollBy";
      const jsCode = `(function(){try{var el=document.querySelector(${selectorJson});if(!el){var _sc=[];document.querySelectorAll("*").forEach(function(e){var s=getComputedStyle(e);if((s.overflow==="auto"||s.overflow==="scroll"||s.overflowY==="auto"||s.overflowY==="scroll")&&e.scrollHeight>e.clientHeight+10){var id=e.id?"#"+e.id:e.className?"."+e.className.split(" ")[0]:e.tagName.toLowerCase();_sc.push(id)}});var diag=_sc.length>0?". Scrollable containers: "+_sc.slice(0,5).join(", "):"";return JSON.stringify({error:"Not found: "+${selectorJson}+diag+" (on "+location.href+")"})}el.${fn}({top:${y},left:${x},behavior:"instant"});var st=Math.round(el.scrollTop),sl=Math.round(el.scrollLeft),sh=el.scrollHeight,ch=el.clientHeight;var o={scrollTop:st,scrollLeft:sl};if(sh>ch){var atB=st+ch>=sh-1;if(st===0)o.position="top";else if(atB)o.position="bottom";else o.position=Math.round(st/(sh-ch)*100)+"%";}return JSON.stringify(o);}catch(e){return JSON.stringify({error:e.message+" (on "+location.href+")"});}})()`;
      const result = await runSafariJS(jsCode, 5000);
      if (result.exitCode !== 0) return { content: [{ type: "text", text: `Failed: ${result.stderr}` }], isError: true };
      const output = result.stdout.trim();
      try {
        const data = JSON.parse(output);
        if (data.error) return { content: [{ type: "text", text: data.error }], isError: true };
      } catch {}
      const extra = await afterAction(wait, screenshot);
      return { content: [{ type: "text", text: output }, ...extra] };
    }
  );
}
