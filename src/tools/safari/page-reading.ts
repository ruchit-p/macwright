import { readFile, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { execCommand, textResult, errorResult } from "../../utils/exec.js";
import { wakeDisplay } from "../../utils/capture.js";
import { runSafariJS, runSafariAndReturn, buildFindElJS, buildErrDiagJS, awaitElement, buildTextMatchJS, findElementScreenCoords } from "./helpers.js";

export function registerSafariPageReadingTools(server: McpServer) {
  server.registerTool(
    "get_table_data",
    {
      title: "Extract Table Data",
      description:
        "Extract data from an HTML table as JSON rows. Each row is an object keyed by header text (from <th>). Multi-row headers with colspan/rowspan are merged into composite keys (e.g. '8 bit - Signed'). If no headers, keys are 'col0', 'col1', etc. Key-value tables (each row has th+td) return {type:'key-value'}. Cell values truncated to 300 chars. Wide tables truncated to maxColumns (default 20) with totalColumns reported.",
      inputSchema: z.object({
        selector: z.string().optional().describe("CSS selector for the table (e.g. 'table', '#results-table'). Default: first table on page."),
        index: z.number().optional().describe("Get the Nth matching table (0-based). Default: 0 (first match). Useful when a page has multiple tables matching the selector."),
        maxRows: z.number().optional().describe("Maximum rows to return. Default: 100."),
        offset: z.number().optional().describe("Skip the first N data rows. Use with maxRows to paginate large tables (e.g. offset:10, maxRows:10 for rows 11-20). Default: 0."),
        maxColumns: z.number().optional().describe("Maximum columns to return. Default: 20. Wide tables are truncated with a totalColumns count."),
        timeout: z.number().optional().describe("Auto-wait: max milliseconds to wait for the table to appear. Polls every 200ms. Useful for AJAX-loaded tables."),
      }),
    },
    async ({ selector, index: tableIndex, maxRows, offset: rowOffset, maxColumns, timeout }) => {
      // Auto-wait for table element if timeout specified
      if (timeout) {
        const checkSel = selector || "table";
        const err = await awaitElement(`document.querySelector(${JSON.stringify(checkSel)})`, timeout, checkSel);
        if (err) return errorResult(err);
      }
      const sel = JSON.stringify(selector || "table");
      const limit = maxRows || 100;
      const skip = rowOffset || 0;
      const colLimit = maxColumns || 20;
      const idx = tableIndex ?? 0;
      const jsCode = `(function(){try{
  var _maxCols=${colLimit};
  var _allTbls=document.querySelectorAll(${sel});
  var tbl=_allTbls[${idx}]||null;
  if(_allTbls.length>1&&tbl){var _ti={tableIndex:${idx},totalTables:_allTbls.length};}
  if(!tbl&&_allTbls.length>0&&${idx}>0)return JSON.stringify({error:"Table index ${idx} out of range ("+_allTbls.length+" tables found for "+${sel}+")"});
  if(!tbl){var _at=document.querySelectorAll("table");var _info="No table found for: "+${sel};if(_at.length>0){_info+=". Page has "+_at.length+" table(s): "+Array.from(_at).slice(0,5).map(function(t,i){var s=t.id?"#"+t.id:(t.className?"."+t.className.split(" ")[0]:"table");var rows=t.querySelectorAll("tr").length;return i+":"+s+"("+rows+"r)"}).join(", ");if(_at.length>5)_info+=" ...";}return JSON.stringify({error:_info+" (on "+location.href+")"});}
  var _cap=tbl.querySelector("caption");var caption=_cap?(_cap.innerText||_cap.textContent||"").replace(/\\s+/g," ").trim().slice(0,100):null;
  var _maxCell=300;
  function cleanText(el){var ul=el.querySelector("ul,ol");if(ul){var lis=Array.from(ul.children).filter(function(c){return c.tagName==="LI"});if(lis.length>=2){var t=lis.map(function(li){return(li.innerText||"").replace(/\\s+/g," ").trim()}).filter(Boolean).join(", ");return t.length>_maxCell?t.slice(0,_maxCell)+"...":t}}var t=(el.innerText||"").replace(/\\s+/g," ").trim();return t.length>_maxCell?t.slice(0,_maxCell)+"...":t;}
  function cleanHeader(el){var c=el.cloneNode(true);c.querySelectorAll("sup").forEach(function(s){s.remove()});var t=(c.innerText||c.textContent||"").replace(/\\s+/g," ").trim();return t.length>_maxCell?t.slice(0,_maxCell)+"...":t;}
  // Separate header rows from data rows (handles thead and auto-detected headers)
  var _thead=tbl.querySelector("thead");var _hdrTrs=[];
  if(_thead)_hdrTrs=Array.from(_thead.querySelectorAll("tr"));
  var allTrs=Array.from(tbl.querySelectorAll("tbody tr"));
  if(allTrs.length===0){var _all=tbl.querySelectorAll("tr");for(var i=0;i<_all.length;i++){if(!_thead||!_thead.contains(_all[i]))allTrs.push(_all[i]);}}
  if(!_thead){for(var i=0;i<allTrs.length;i++){var _ths=allTrs[i].querySelectorAll("th"),_tds=allTrs[i].querySelectorAll("td");if(_ths.length>0&&_tds.length===0)_hdrTrs.push(allTrs[i]);else break;}}
  var _ds=_thead?0:_hdrTrs.length;
  // Key-value detection on data rows
  var kvDataRows=[];var kvSkipRows=0;
  for(var k=_ds;k<allTrs.length;k++){var kths=allTrs[k].querySelectorAll("th"),ktds=allTrs[k].querySelectorAll("td");if(kths.length===1&&ktds.length>=1&&ktds.length<=2){kvDataRows.push(allTrs[k]);}else if(kths.length===0||(kths.length===1&&ktds.length===0)){kvSkipRows++;}else{kvDataRows=[];break;}}
  if(kvDataRows.length>=2){
    var kvRows=[];var _kvSkip=${skip};
    for(var k=0;k<kvDataRows.length&&kvRows.length<${limit};k++){
      if(_kvSkip>0){_kvSkip--;continue;}
      var key=cleanHeader(kvDataRows[k].querySelector("th"));
      var tds=kvDataRows[k].querySelectorAll("td");
      var val=tds.length===1?cleanText(tds[0]):Array.from(tds).map(function(td){return cleanText(td);});
      kvRows.push({key:key,value:val});
    }
    var kvObj={type:"key-value",rowCount:kvRows.length,rows:kvRows};
    if(caption)kvObj.caption=caption;
    if(kvDataRows.length>kvRows.length+${skip})kvObj.totalRows=kvDataRows.length;
    if(${skip}>0)kvObj.offset=${skip};
    // Include column headers for key-value tables with 2+ value columns
    if(kvRows.length>0&&Array.isArray(kvRows[0].value)&&_hdrTrs.length>0){var _kvHdrs=[];var _lastHdr=_hdrTrs[_hdrTrs.length-1];var _hCells=_lastHdr.querySelectorAll("th,td");for(var _hi=1;_hi<_hCells.length&&_kvHdrs.length<kvRows[0].value.length;_hi++){_kvHdrs.push(cleanHeader(_hCells[_hi]).slice(0,40))}if(_kvHdrs.length>0)kvObj.valueHeaders=_kvHdrs;}
    if(_ti)Object.assign(kvObj,_ti);
    return JSON.stringify(kvObj);
  }
  // Multi-row header: expand colspan/rowspan into 2D grid, build composite headers
  var headers=[];
  if(_hdrTrs.length>0){
    var maxC=0;for(var r=0;r<_hdrTrs.length;r++){var _cs=_hdrTrs[r].querySelectorAll("th");var cnt=0;for(var c=0;c<_cs.length;c++)cnt+=parseInt(_cs[c].getAttribute("colspan")||"1",10);if(cnt>maxC)maxC=cnt;}
    var grid=[];for(var r=0;r<_hdrTrs.length;r++)grid.push(new Array(maxC).fill(null));
    for(var r=0;r<_hdrTrs.length;r++){var _cs=_hdrTrs[r].querySelectorAll("th");var col=0;for(var c=0;c<_cs.length;c++){while(col<maxC&&grid[r][col]!==null)col++;if(col>=maxC)break;var cspan=parseInt(_cs[c].getAttribute("colspan")||"1",10);var rspan=parseInt(_cs[c].getAttribute("rowspan")||"1",10);var txt=cleanHeader(_cs[c]);for(var dr=0;dr<rspan&&r+dr<_hdrTrs.length;dr++)for(var dc=0;dc<cspan&&col+dc<maxC;dc++)grid[r+dr][col+dc]=txt;col+=cspan;}}
    for(var col=0;col<maxC;col++){var parts=[];var seen={};for(var r=0;r<grid.length;r++){var t=grid[r][col];if(t&&!seen[t]){parts.push(t);seen[t]=true;}}headers.push(parts.join(" - ")||("col"+col));}
  }
  var _totalCols=headers.length;
  if(headers.length>_maxCols)headers=headers.slice(0,_maxCols);
  var rows=[];var _skip=${skip};
  var totalDataRows=allTrs.length-_ds;
  for(var i=_ds;i<allTrs.length&&rows.length<${limit};i++){
    if(_skip>0){_skip--;continue;}
    var cells=allTrs[i].querySelectorAll("td,th");
    if(!_totalCols&&cells.length>0)_totalCols=cells.length;
    var row={};
    var _colLim=Math.min(cells.length,_maxCols);
    for(var j=0;j<_colLim;j++){
      var hk=headers[j]||("col"+j);
      row[hk]=cleanText(cells[j]);
    }
    rows.push(row);
  }
  var rObj={headers:headers,rowCount:rows.length,rows:rows};
  if(caption)rObj.caption=caption;
  if(_hdrTrs.length>1)rObj.headerRows=_hdrTrs.length;
  if(totalDataRows>rows.length+${skip})rObj.totalRows=totalDataRows;
  if(${skip}>0)rObj.offset=${skip};
  if(_totalCols>_maxCols)rObj.totalColumns=_totalCols;
  if(_ti)Object.assign(rObj,_ti);
  return JSON.stringify(rObj);
}catch(e){return JSON.stringify({error:e.message+" (on "+location.href+")"});}})()`;
      return runSafariAndReturn(jsCode);
    }
  );

  server.registerTool(
    "get_page_text",
    {
      title: "Get Page Text",
      description:
        "Extract visible text content from the current Safari page, or from a specific CSS selector. Returns clean text stripped of scripts/styles. Useful for reading article content, scraping data, or verifying page state without needing complex safari_js code. Use timeout param with selector to wait for dynamically-loaded content (combines wait_for_element + get_page_text in one call). Use section:true to extract an entire section from a heading to the next heading of the same level — great for Wikipedia, MDN, and other documentation pages. Use viewport:true to get only the text visible on screen right now (great for page-by-page reading after scroll_page).",
      inputSchema: z.object({
        selector: z
          .string()
          .optional()
          .describe("CSS selector to extract text from (e.g. 'h1', '.article-body', '#main'). If omitted, extracts from entire page body."),
        all: z
          .boolean()
          .optional()
          .describe("If true and selector is provided, return text from ALL matching elements as a JSON array. Default false."),
        text: z
          .string()
          .optional()
          .describe("Filter elements by text content (substring match). Works in all modes: section:true targets a specific heading, all:true filters results, single mode finds first matching element."),
        section: z
          .boolean()
          .optional()
          .describe("If true, extract all content from the matched heading element to the next heading of the same level. Works with h1-h6 elements. E.g. selector='h2', text='History', section:true returns the entire History section."),
        maxLength: z
          .number()
          .optional()
          .describe("Max characters to return. Default 5000."),
        viewport: z
          .boolean()
          .optional()
          .describe("If true, return only text visible in the current viewport (what's on screen right now). Great for reading content page-by-page after scrolling. Cannot be combined with selector."),
        timeout: z
          .number()
          .optional()
          .describe("Auto-wait: max milliseconds to wait for the selector element to appear before extracting text. Polls every 200ms. Useful for AJAX-loaded content — combines wait_for_element + get_page_text in one call."),
      }),
    },
    async ({ selector, all, text: textFilter, section, maxLength = 5000, viewport, timeout }) => {
      // Viewport mode: extract text from elements visible in the current viewport
      if (viewport && selector) {
        return errorResult("Cannot use both viewport:true and selector. Use viewport:true for full-page visible text, or selector to extract from a specific element.");
      }
      if (section && !selector) {
        return errorResult("section requires selector — it extracts content from a heading element to the next same-level heading. Without selector, there is no heading to start from (e.g. selector:'h2', text:'History', section:true).");
      }
      if (all && !selector) {
        return errorResult("all requires selector — it returns text from ALL elements matching the selector. Without selector, there is nothing to match against (e.g. selector:'p', all:true).");
      }
      if (all && section) {
        return errorResult("Cannot combine all and section — section extracts content from a single heading element, all returns text from multiple matching elements. Use one or the other.");
      }
      if (timeout && !selector) {
        return errorResult("timeout requires selector — it waits for the selector element to appear before extracting text. Without selector, there is no element to wait for.");
      }
      if (textFilter && !selector && !viewport) {
        return errorResult("text filter requires selector — text narrows down which element to extract from among those matching selector. Without selector, there is nothing to filter on. Add a selector (e.g. selector:'p', text:'Python' finds the first paragraph containing 'Python'), or use viewport:true to get all visible text.");
      }
      if (viewport) {
        const jsCode = `(function(){var vh=window.innerHeight;var _ct=document.querySelector("main")||document.querySelector("article")||document.querySelector("[role='main']")||document.body;var _ss=[];_ct.querySelectorAll("script,style,noscript").forEach(function(s){_ss.push({e:s,p:s.parentNode,n:s.nextSibling});s.remove()});var _fc=new Map();function _isFixed(el){if(_fc.has(el))return _fc.get(el);var p=el;while(p&&p!==_ct){var ps=getComputedStyle(p).position;if(ps==="fixed"||ps==="sticky"){_fc.set(el,true);return true}if(_fc.has(p)){var r2=_fc.get(p);_fc.set(el,r2);return r2}p=p.parentElement}_fc.set(el,false);return false}var _ch=null;var _allH=_ct.querySelectorAll("h1,h2,h3");for(var _hi=0;_hi<_allH.length;_hi++){if(_isFixed(_allH[_hi]))continue;var _ht=(_allH[_hi].innerText||"").replace(/\\s+/g," ").trim();if(!_ht)continue;var _hr=_allH[_hi].getBoundingClientRect();if(_hr.bottom<=0){_ch=_ht.slice(0,80)}else if(_hr.top<vh&&_hr.height>0){_ch=_ht.slice(0,80);break}else{break}}var _els=_ct.querySelectorAll("h1,h2,h3,h4,h5,h6,p,li,td,th,pre,blockquote,figcaption,dt,dd,span.mw-headline,div.mw-heading");var _tx=[];var _len=0;for(var i=0;i<_els.length&&_len<${maxLength};i++){if(_isFixed(_els[i]))continue;var r=_els[i].getBoundingClientRect();if(r.bottom>0&&r.top<vh&&r.height>0){var t=(_els[i].innerText||"").replace(/[ \\t]+/g," ").replace(/\\n{3,}/g,"\\n\\n").trim();if(t.length>5&&!_tx.includes(t)){_tx.push(t);_len+=t.length}}}_ss.forEach(function(s){if(s.n)s.p.insertBefore(s.e,s.n);else s.p.appendChild(s.e)});var o={viewport:true,scrollY:Math.round(window.scrollY),elements:_tx.length};if(_ch)o.currentHeading=_ch;var _nh=null;for(var _ni=0;_ni<_allH.length;_ni++){if(_isFixed(_allH[_ni]))continue;var _nht=(_allH[_ni].innerText||"").replace(/\\s+/g," ").trim();if(!_nht)continue;var _nr=_allH[_ni].getBoundingClientRect();if(_nr.top>=vh){_nh=_nht.slice(0,80);break}}if(_nh)o.nextHeading=_nh;var sh=document.documentElement.scrollHeight;var mx=sh-vh;o.position=mx<=0?"fits":window.scrollY<=0?"top":(window.scrollY+vh>=sh-1?"bottom":Math.round(window.scrollY/mx*100)+"%");var text=_tx.join("\\n").slice(0,${maxLength});return JSON.stringify({meta:o,text:text})})()`;
        const result = await runSafariJS(jsCode, 10000);
        if (result.exitCode !== 0) return errorResult(`Failed: ${result.stderr}`);
        let parsed: { meta?: Record<string, unknown>; text?: string };
        try { parsed = JSON.parse(result.stdout.trim()); } catch { return textResult(result.stdout.trim() || "(no text)"); }
        const meta = parsed.meta ? JSON.stringify(parsed.meta) + "\n" : "";
        return textResult(meta + (parsed.text || "(no text)"));
      }
      // Auto-wait for selector element if timeout specified
      if (timeout && selector) {
        const err = await awaitElement(`document.querySelector(${JSON.stringify(selector)})`, timeout, selector);
        if (err) return errorResult(err);
      }

      // Section mode: extract all content from a heading to the next heading of same/higher level
      if (section && selector) {
        const textFilterJS = textFilter
          ? `var _els=document.querySelectorAll(${JSON.stringify(selector)});var _tf=${JSON.stringify(textFilter)};var el=null;for(var _i=0;_i<_els.length;_i++){if((_els[_i].innerText||_els[_i].textContent||"").includes(_tf)){el=_els[_i];break;}}
  if(!el)return JSON.stringify({error:"No element found for: "+${JSON.stringify(selector)}+" with text: "+${JSON.stringify(textFilter)}+" (on "+location.href+")"});`
          : `var el=document.querySelector(${JSON.stringify(selector)});
  if(!el)return JSON.stringify({error:"No element found for: "+${JSON.stringify(selector)}+" (on "+location.href+")"});`;
        const jsCode = `(function() {try{
  ${textFilterJS}
  var tag = el.tagName;
  if (!/^H[1-6]$/.test(tag)) {
    var h = el.querySelector("h1,h2,h3,h4,h5,h6");
    if (h) { el = h; tag = h.tagName; }
    else return JSON.stringify({error: "section:true requires a heading element (h1-h6). Found: " + tag.toLowerCase()});
  }
  var level = parseInt(tag[1]);
  var container = el.closest(".mw-heading") || el;
  // Detect generic heading wrappers (GitHub .markdown-heading, or any div/header that only wraps the heading)
  if (container === el && el.parentElement && /^(DIV|HEADER)$/.test(el.parentElement.tagName) && el === el.parentElement.firstElementChild) {
    var _pw = el.parentElement; var _pwt = (_pw.innerText || "").trim(); var _elt = (el.innerText || "").trim();
    if (_pwt === _elt) container = _pw;
  }
  var texts = [(el.innerText || el.textContent || "").replace(/\\s+/g," ").trim()];
  // MDN/doc sites wrap each heading+content in <section> — collect same-section siblings first, then walk parent-level siblings
  var _secParent = null;
  if (container === el && el.parentElement && el.parentElement.tagName === "SECTION" && el === el.parentElement.firstElementChild) {
    _secParent = el.parentElement;
    var _sc = el.nextElementSibling;
    while (_sc) { if (!/^(STYLE|SCRIPT|NOSCRIPT)$/.test(_sc.tagName)) { var t = _gt(_sc); if (t) texts.push(t); } _sc = _sc.nextElementSibling; }
  }
  var sib = _secParent ? _secParent.nextElementSibling : container.nextElementSibling;
  function _gt(e){var _ss=[];e.querySelectorAll("script,style,noscript").forEach(function(s){_ss.push({e:s,p:s.parentNode,n:s.nextSibling});s.remove()});var t=(e.innerText||"").trim();_ss.forEach(function(s){if(s.n)s.p.insertBefore(s.e,s.n);else s.p.appendChild(s.e)});return t;}
  while (sib) {
    if (/^(STYLE|SCRIPT|NOSCRIPT)$/.test(sib.tagName)) { sib = sib.nextElementSibling; continue; }
    var sh = sib.querySelector("h1,h2,h3,h4,h5,h6");
    if (!sh && /^H[1-6]$/.test(sib.tagName)) sh = sib;
    if (sh) {
      var sl = parseInt(sh.tagName[1]);
      if (sl <= level) break;
    }
    var t = _gt(sib);
    if (t) texts.push(t);
    sib = sib.nextElementSibling;
  }
  var text = texts.join("\\n\\n").slice(0, ${maxLength});
  return JSON.stringify({text: text, heading: tag.toLowerCase(), sections: texts.length - 1});
}catch(e){return JSON.stringify({error:e.message+" (on "+location.href+")"});}})()`;
        const result = await runSafariJS(jsCode, 15000);
        if (result.exitCode !== 0) return errorResult(`Failed: ${result.stderr}`);
        let parsed: { text?: string; heading?: string; sections?: number; error?: string };
        try { parsed = JSON.parse(result.stdout.trim()); } catch { return textResult(result.stdout.trim() || "(no text)"); }
        if (parsed.error) return errorResult(parsed.error);
        const sectionMeta: Record<string, unknown> = {};
        if (parsed.heading) sectionMeta.heading = parsed.heading;
        if (parsed.sections) sectionMeta.parts = parsed.sections;
        if (parsed.text) sectionMeta.length = parsed.text.length;
        return textResult((Object.keys(sectionMeta).length ? JSON.stringify(sectionMeta) + "\n" : "") + (parsed.text || "(no text)"));
      }

      if (all && selector) {
        // Return text from all matching elements
        const textFilterAllJS = textFilter ? `var _tf=${JSON.stringify(textFilter)};arr=arr.filter(function(el){return(el.innerText||el.textContent||"").includes(_tf)});` : "";
        const jsCode = `(function() {try{
  var arr = Array.from(document.querySelectorAll(${JSON.stringify(selector)}));
  if (!arr.length) return JSON.stringify({error: "No elements found for: " + ${JSON.stringify(selector)} + " (on " + location.href + ")"});
  var total = arr.length;
  ${textFilterAllJS}
  var texts = arr.slice(0, 100).map(function(el) {
    return (el.innerText || "").replace(/[ \\t]+/g, " ").replace(/\\n{3,}/g, "\\n\\n").trim().slice(0, ${maxLength});
  }).filter(Boolean);
  var r = {count: texts.length, total: total, texts: texts};
  ${textFilter ? `r.filter = ${JSON.stringify(textFilter)};r.matched = arr.length;` : ""}
  return JSON.stringify(r);
}catch(e){return JSON.stringify({error:e.message+" (on "+location.href+")"});}})()`;
        const result = await runSafariJS(jsCode, 15000);
        if (result.exitCode !== 0) return errorResult(`Failed: ${result.stderr}`);
        let parsed: { error?: string; count?: number; total?: number; texts?: string[] };
        try { parsed = JSON.parse(result.stdout.trim()); } catch { return textResult(result.stdout.trim() || "(no text)"); }
        if (parsed.error) return errorResult(parsed.error);
        return textResult(JSON.stringify(parsed));
      }

      const errMsg = selector
        ? textFilter
          ? `"No element found for selector: " + ${JSON.stringify(selector)} + " with text: " + ${JSON.stringify(textFilter)} + " (on " + location.href + ")"`
          : `"No element found for selector: " + ${JSON.stringify(selector)} + " (on " + location.href + ")"`
        : '"No body element"';
      // When selector targets multiple elements (e.g. 'p'), skip empty ones to find first with content
      // If textFilter is provided, also filter by text content
      const findTarget = selector
        ? textFilter
          ? `var _candidates=document.querySelectorAll(${JSON.stringify(selector)});var _tf=${JSON.stringify(textFilter)};var el=null;for(var _i=0;_i<_candidates.length;_i++){if((_candidates[_i].innerText||_candidates[_i].textContent||"").includes(_tf)){el=_candidates[_i];break;}}if(!el)el=null;`
          : `var _candidates=document.querySelectorAll(${JSON.stringify(selector)});var el=null;for(var _i=0;_i<_candidates.length;_i++){if((_candidates[_i].innerText||"").trim()){el=_candidates[_i];break;}}if(!el)el=_candidates[0]||null;`
        : `var el=document.body;`;
      const jsCode = `(function() {try{
  ${findTarget}
  if (!el) return JSON.stringify({error: ${errMsg}});
  var _ss=[];el.querySelectorAll("script,style,noscript").forEach(function(s){_ss.push({e:s,p:s.parentNode,n:s.nextSibling});s.remove()});var text = (el.innerText || "").replace(/[ \\t]+/g, " ").replace(/\\n{3,}/g, "\\n\\n").trim().slice(0, ${maxLength});_ss.forEach(function(s){if(s.n)s.p.insertBefore(s.e,s.n);else s.p.appendChild(s.e)});
  var o={text:text};if(!text){var tc=(el.textContent||"").trim();if(tc.length>0){var cs=getComputedStyle(el);o.hiddenReason=cs.visibility==="hidden"?"visibility:hidden":cs.display==="none"?"display:none":"CSS-hidden";o.textContentLen=tc.length;}}
  return JSON.stringify(o);
}catch(e){return JSON.stringify({error:e.message+" (on "+location.href+")"});}})()`;
      const result = await runSafariJS(jsCode, 15000);
      if (result.exitCode !== 0) {
        return errorResult(`Failed: ${result.stderr}`);
      }
      let parsed: { text?: string; error?: string; hiddenReason?: string; textContentLen?: number };
      try { parsed = JSON.parse(result.stdout.trim()); } catch { return textResult(result.stdout.trim() || "(no text)"); }
      if (parsed.error) return errorResult(parsed.error);
      if (!parsed.text && parsed.hiddenReason) {
        return textResult(`(no visible text — element has ${parsed.hiddenReason}, ${parsed.textContentLen} chars hidden)`);
      }
      return textResult(parsed.text || "(no text)");
    }
  );

  server.registerTool(
    "get_links",
    {
      title: "Get Page Links",
      description:
        "Extract all links (anchor tags with href) from the current Safari page. Returns each link's text and URL. Useful for understanding page navigation, finding specific links, or scraping link lists.",
      inputSchema: z.object({
        selector: z.string().optional().describe("CSS selector to scope the search (e.g. 'nav', 'main'). Default: entire page."),
        filter: z.string().optional().describe("Only include links whose URL contains this string (e.g. '/blog', 'github.com')."),
        text: z.string().optional().describe("Only include links whose text contains this string (case-insensitive substring match)."),
        maxResults: z.number().optional().describe("Maximum number of links to return. Default: 50."),
        offset: z.number().optional().describe("Skip the first N links. Use with maxResults to paginate (e.g. offset:50, maxResults:50 for links 51-100). Default: 0."),
      }),
    },
    async ({ selector, filter, text: textFilter, maxResults = 50, offset: linkOffset }) => {
      const selJson = JSON.stringify(selector || "");
      const jsCode = `(function(){try{
  var roots=${selector ? `Array.from(document.querySelectorAll(${JSON.stringify(selector)}))` : `[document]`};
  if(!roots.length)return JSON.stringify({error:"Scope not found: "+${selJson}+" (on "+location.href+")"});
  var links=[];
  var _origin=location.origin;
  roots.forEach(function(root){Array.from(root.querySelectorAll("a[href]")).forEach(function(a){var h=a.href;var t=(a.innerText||a.textContent||"").trim().replace(/\\s+/g," ").slice(0,120);if(!t){var _img=a.querySelector("img");if(_img&&_img.alt)t="[img: "+_img.alt.trim().slice(0,80)+"]"}var o={text:t,href:h.startsWith(_origin+"/")?h.slice(_origin.length):h===_origin?"/":h};if(a.title)o.title=a.title;if(a.target&&a.target!=="_self")o.target=a.target;var _al=a.getAttribute("aria-label");if(_al)o.ariaLabel=_al;links.push(o);});});
  links=links.filter(function(l){return l.href&&!l.href.startsWith("javascript:");});
  ${filter ? `links=links.filter(function(l){return l.href.includes(${JSON.stringify(filter)});});` : ""}
  ${textFilter ? `var _tf=${JSON.stringify(textFilter)}.toLowerCase();links=links.filter(function(l){return l.text.toLowerCase().includes(_tf)||(l.ariaLabel&&l.ariaLabel.toLowerCase().includes(_tf));});` : ""}
  var _seen={};var _deduped=[];links.forEach(function(l){var k=l.href;if(_seen[k]){if(l.text.length>_seen[k].text.length){_seen[k].text=l.text;if(l.title)_seen[k].title=l.title;if(l.ariaLabel)_seen[k].ariaLabel=l.ariaLabel}}else{_seen[k]=l;_deduped.push(l)}});links=_deduped;
  var total=links.length;var _skip=${linkOffset || 0};
  links=links.slice(_skip,_skip+${maxResults});
  var r={count:links.length,links:links};if(total>links.length+_skip)r.total=total;if(_skip>0)r.offset=_skip;
  return JSON.stringify(r);
}catch(e){return JSON.stringify({error:e.message+" (on "+location.href+")"});}})()`;
      return runSafariAndReturn(jsCode);
    }
  );


  server.registerTool(
    "get_element_attr",
    {
      title: "Get Element Attribute",
      description:
        "Get an attribute or property of a DOM element in Safari. Use to check form field values, checkbox state, element existence, disabled state, href, src, data-* attributes, etc. Returns null if element or attribute not found.",
      inputSchema: z.object({
        selector: z.string().describe("CSS selector for the element"),
        attribute: z
          .string()
          .describe("Attribute or property name (e.g. 'value', 'checked', 'disabled', 'href', 'src', 'textContent', 'innerHTML', 'type', 'placeholder'). Prefix with 'style.' for computed CSS properties (e.g. 'style.display', 'style.color'). Prefix with 'dataset.' for data-* attributes (e.g. 'dataset.userId' reads data-user-id). Also works with raw HTML attributes like 'data-id', 'aria-expanded'."),
        text: z.string().optional().describe("Filter elements by text content (substring match). Get attribute from element matching both selector and text."),
        href: z.string().optional().describe("Filter elements by href attribute (substring match). Get attribute from a specific link, e.g. selector='a', href='/settings'."),
        index: z.number().optional().describe("Get attribute from the Nth matching element (0-based). Default: first match."),
        all: z.boolean().optional().describe("If true, return the attribute from ALL matching elements as a JSON array. Default false (first match only)."),
      }),
    },
    async ({ selector, attribute, text: textFilter, href: hrefFilter, index, all }) => {
      if (all && index !== undefined) {
        return errorResult("Cannot combine all and index — all returns attributes from ALL matching elements as an array, index selects a single Nth element. Use one or the other: all:true for all matches, or index:N for a specific match.");
      }
      const selectorJson = JSON.stringify(selector);
      const textFilterJS = textFilter ? `${buildTextMatchJS(textFilter)}els=Array.from(els).filter(_tm);` : "";
      const hrefFilterJS = hrefFilter ? `els=Array.from(els).filter(function(el){return el.href&&el.href.includes(${JSON.stringify(hrefFilter)})});` : "";
      const { code: errDiag, ref: errDiagRef } = buildErrDiagJS(selectorJson, textFilter, hrefFilter);
      if (all) {
        const jsCode = `(function() {try{
  var els = document.querySelectorAll(${selectorJson});
  if (!els.length) return JSON.stringify({found: false, count: 0, selector: ${selectorJson}, url: location.href});
  var _ub=els;${textFilterJS}${hrefFilterJS}
  if (!els.length) {${errDiag}return JSON.stringify({found: false, count: 0, selector: ${selectorJson}, note: "no match after filter"${errDiagRef}, url: location.href});}
  var attr = ${JSON.stringify(attribute)};
  var items = Array.from(els).slice(0, 100).map(function(el) {
    var val;
    if (attr.startsWith("style.")) { val = getComputedStyle(el)[attr.slice(6)]; }
    else if (attr.startsWith("dataset.")) { val = el.dataset[attr.slice(8)]; }
    else if (attr in el) { val = el[attr]; }
    else { val = el.getAttribute(attr); }
    return val === undefined ? null : val;
  });
  return JSON.stringify({found: true, count: items.length, total: els.length, values: items});
  }catch(e){return JSON.stringify({error:e.message+" (on "+location.href+")"});}
})()`;
        return runSafariAndReturn(jsCode);
      }

      const idx = index ?? 0;
      const jsCode = `(function() {try{
  var els = document.querySelectorAll(${selectorJson});
  if (!els.length) return JSON.stringify({found: false, selector: ${selectorJson}, url: location.href});
  var _ub=els;${textFilterJS}${hrefFilterJS}
  if (!els.length) {${errDiag}return JSON.stringify({found: false, selector: ${selectorJson}, note: "no match after filter"${errDiagRef}, url: location.href});}
  var el = els[${idx}];
  if (!el) return JSON.stringify({found: false, selector: ${selectorJson}, note: "index ${idx} out of range ("+els.length+" matches)", url: location.href});
  var attr = ${JSON.stringify(attribute)};
  var val;
  if (attr.startsWith("style.")) { val = getComputedStyle(el)[attr.slice(6)]; }
  else if (attr.startsWith("dataset.")) { val = el.dataset[attr.slice(8)]; }
  else if (attr in el) { val = el[attr]; }
  else { val = el.getAttribute(attr); }
  var o = {found: true, value: val === undefined ? null : val};
  if (els.length > 1) o.total = els.length;
  return JSON.stringify(o);
  }catch(e){return JSON.stringify({error:e.message+" (on "+location.href+")"});}
})()`;
      return runSafariAndReturn(jsCode);
    }
  );

  server.registerTool(
    "is_element_visible",
    {
      title: "Check Element Visibility",
      description:
        "Check whether a DOM element exists AND is visible in the current Safari viewport. Returns {exists, visible, inViewport} — useful for conditional logic without waiting.",
      inputSchema: z.object({
        selector: z.string().describe("CSS selector for the element to check"),
        text: z.string().optional().describe("Filter by text content (substring match). Check visibility of a specific element among multiple matches."),
        href: z.string().optional().describe("Filter by href attribute (substring match). Check visibility of a specific link, e.g. selector='a', href='/dashboard'."),
        index: z.number().optional().describe("Check the Nth matching element (0-based). Default: first match."),
      }),
    },
    async ({ selector, text: textFilter, href: hrefFilter, index }) => {
      const { stmt: findEl } = buildFindElJS(selector, textFilter, hrefFilter, index);
      const jsCode = `(function(){try{
  ${findEl}
  if(!el)return JSON.stringify({exists:false,visible:false,inViewport:false});
  var style=window.getComputedStyle(el);
  var visible=style.display!=="none"&&style.visibility!=="hidden"&&style.opacity!=="0"&&(el.offsetParent!==null||style.position==="fixed"||style.position==="sticky");
  var r=el.getBoundingClientRect();
  var inViewport=r.bottom>0&&r.top<window.innerHeight&&r.right>0&&r.left<window.innerWidth;
  var o={exists:true,visible:visible,inViewport:inViewport,tag:el.tagName.toLowerCase(),text:(el.innerText||el.textContent||"").replace(/\\s+/g," ").trim().slice(0,80),rect:{top:Math.round(r.top),left:Math.round(r.left),width:Math.round(r.width),height:Math.round(r.height)}};if(!visible){if(style.display==="none")o.reason="display:none";else if(style.visibility==="hidden")o.reason="visibility:hidden";else if(style.opacity==="0")o.reason="opacity:0";else o.reason="detached (no offsetParent)";}if(r.width===0&&r.height===0)o.zeroSize=true;if(_els.length>1)o.total=_els.length;return JSON.stringify(o);
}catch(e){return JSON.stringify({error:e.message+" (on "+location.href+")"});}})()`;
      return runSafariAndReturn(jsCode, 5000);
    }
  );

  server.registerTool(
    "screenshot_element",
    {
      title: "Screenshot DOM Element",
      description:
        "Take a cropped screenshot of a specific DOM element in Safari by CSS selector. Returns just the element's region, not the full screen. Great for visual verification of specific UI components.",
      inputSchema: z.object({
        selector: z.string().describe("CSS selector for the element to screenshot"),
        text: z.string().optional().describe("Filter by text content (substring match). Disambiguate elements, e.g. selector='h2', text='Features'."),
        href: z.string().optional().describe("Filter by href attribute (substring match). Screenshot a specific link, e.g. selector='a', href='/logo'."),
        index: z.number().optional().describe("Screenshot the Nth matching element (0-based) instead of the first."),
        timeout: z.number().optional().describe("Auto-wait: max milliseconds to wait for element to appear before screenshotting. Polls every 200ms. Useful for AJAX-loaded content."),
        padding: z.number().optional().describe("Extra pixels to include around the element. Default 0."),
        format: z.enum(["png", "jpg"]).optional().default("jpg").describe("Image format. Default jpg."),
        wait: z.number().optional().describe("Milliseconds to wait before taking the screenshot. Useful for letting animations settle."),
      }),
    },
    async ({ selector, text: textFilter, href: hrefFilter, index, timeout, padding = 0, format = "jpg", wait: waitMs }) => {
      // Auto-wait for element if timeout specified
      if (timeout) {
        const { expr: findElExpr } = buildFindElJS(selector, textFilter, hrefFilter, index);
        const err = await awaitElement(findElExpr, timeout, selector, { text: textFilter, href: hrefFilter });
        if (err) return errorResult(err);
      }
      if (waitMs) await new Promise(r => setTimeout(r, waitMs));
      // findElementScreenCoords scrolls into view by default (scroll=true)
      const result = await findElementScreenCoords(selector, textFilter, true, hrefFilter, index);
      if ("error" in result) {
        return errorResult(result.error);
      }
      if (result.hidden) {
        return errorResult(`Element "${selector}" is hidden (zero size) — cannot screenshot`);
      }
      const x = result.left - padding;
      const y = result.top - padding;
      const w = result.width + padding * 2;
      const h = result.height + padding * 2;
      const ext = format === "png" ? "png" : "jpg";
      const tmpFile = join(tmpdir(), `macwright-elem-${Date.now()}.${ext}`);
      try {
        await wakeDisplay();
        const captureResult = await execCommand(
          "/usr/sbin/screencapture",
          ["-x", "-t", ext, "-R", `${x},${y},${w},${h}`, tmpFile],
          { timeout: 10000 }
        );
        if (captureResult.exitCode !== 0) {
          return errorResult(`Screenshot failed: ${captureResult.stderr}`);
        }
        const imageBuffer = await readFile(tmpFile);
        const base64String = imageBuffer.toString("base64");
        const mimeType = format === "png" ? "image/png" : "image/jpeg";
        const sizeKB = Math.round(imageBuffer.length / 1024);
        return textResult(
          `Element "${selector}" screenshot (${sizeKB}KB ${ext}) at screen (${x},${y}) ${w}x${h}${result.text ? ` — "${result.text.slice(0, 60)}"` : ""}${result.total ? ` (${result.total} matches — showing first)` : ""}`,
          { type: "image" as const, data: base64String, mimeType },
        );
      } finally {
        await unlink(tmpFile).catch(() => {});
      }
    }
  );
}
