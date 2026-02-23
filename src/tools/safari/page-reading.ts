import { readFile, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { execCommand } from "../../utils/exec.js";
import { afterAction, captureScreenshot } from "../../utils/capture.js";
import { runSafariJS, pollForElement, getCurrentPageUrl, getPageNav, waitForPageReady, buildFindElJS, buildElementCheckJS, buildErrDiagJS, buildTimeoutDiagJS, runTimeoutDiag, buildTextMatchJS, findElementScreenCoords } from "./helpers.js";

export function registerSafariPageReadingTools(server: McpServer) {
  server.registerTool(
    "get_page_info",
    {
      title: "Get Page Info",
      description:
        "Get the current Safari page's title, URL, ready state, h1, brief text preview, link count, form field count, and scroll position in one call. Lighter than page_snapshot — useful for quick page identification after navigation.",
      inputSchema: z.object({}),
    },
    async () => {
      const jsCode = `(function(){var o={title:document.title,url:location.href,readyState:document.readyState};var h1=document.querySelector("h1");if(h1)o.h1=(h1.innerText||h1.textContent||"").replace(/\\s+/g," ").trim().slice(0,80);o.links=document.querySelectorAll("a[href]").length;var ff=document.querySelectorAll("input:not([type=hidden]):not([type=submit]):not([type=button]):not([type=reset]):not([type=image]),textarea,select").length;if(ff)o.formFields=ff;var sh=document.documentElement.scrollHeight,vh=window.innerHeight;if(sh>vh+10){var sy=Math.round(window.scrollY);var mx=sh-vh;var _pos=mx<=0?"fits":sy<=0?"top":(sy+vh>=sh-1?"bottom":Math.round(sy/mx*100)+"%");var _tp2=vh>0?Math.ceil(sh/vh):1;if(_tp2>1){var _cp2=Math.min(Math.floor(sy/vh)+1,_tp2);o.scroll=_pos+" (page "+_cp2+"/"+_tp2+")"}else{o.scroll=_pos}}var _me=document.querySelector("main")||document.querySelector("article")||document.querySelector("[role='main']")||document.body;var _tp="";var _pp=_me.querySelectorAll("p");for(var _i=0;_i<_pp.length;_i++){var _t=(_pp[_i].innerText||"").trim();if(_t.length>=60){_tp=_t.slice(0,200);break}}if(!_tp){var _ss2=[];_me.querySelectorAll("script,style,noscript").forEach(function(s){_ss2.push({e:s,p:s.parentNode,n:s.nextSibling});s.remove()});_tp=(_me.innerText||"").replace(/[ \\t]+/g," ").replace(/\\n{3,}/g,"\\n\\n").trim().slice(0,200);_ss2.forEach(function(s){if(s.n)s.p.insertBefore(s.e,s.n);else s.p.appendChild(s.e)})}if(_tp){var _ls=_tp.lastIndexOf(" ");if(_ls>160)_tp=_tp.slice(0,_ls);o.textPreview=_tp}return JSON.stringify(o)})()`;
      const jsResult = await runSafariJS(jsCode, 5000);

      if (jsResult.exitCode === 0) {
        try {
          JSON.parse(jsResult.stdout.trim()); // validate JSON
          return { content: [{ type: "text", text: jsResult.stdout.trim() }] };
        } catch { /* fall through */ }
      }

      // Fallback: AppleScript for URL and title
      const urlScript = `tell application "Safari" to get URL of current tab of window 1`;
      const urlResult = await execCommand("/usr/bin/osascript", ["-e", urlScript], { timeout: 3000 });
      if (urlResult.exitCode === 0) {
        const titleScript = `tell application "Safari" to get name of current tab of window 1`;
        const titleResult = await execCommand("/usr/bin/osascript", ["-e", titleScript], { timeout: 3000 });
        return { content: [{ type: "text", text: JSON.stringify({ url: urlResult.stdout.trim(), title: titleResult.stdout.trim() || null, readyState: null }) }] };
      }

      return { content: [{ type: "text", text: `Failed to get page info` }], isError: true };
    }
  );

  server.registerTool(
    "page_snapshot",
    {
      title: "Page Snapshot",
      description:
        "Get a comprehensive snapshot of the current Safari page in one call: URL, title, h1, meta description, visible text preview, link count, primary nav links (from <nav> element — text + path), form field count + labels (for fill_form), image count, table count, scroll position, viewport size, page heading outline (h1-h3 with IDs for scroll_to_element), and visible buttons. Use at the start of automation to understand what page is loaded, its structure, and what actions are available. Buttons with identical text are merged with a count field (e.g. {text:'Add to basket', count:20}). Also detects: open dialogs, alert/status live regions ([role='alert'], [role='status'], [aria-live] with content), <details> disclosure widgets, selected text, focused element (tag/id/value/selector for debugging form interactions), and iframes.",
      inputSchema: z.object({
        screenshot: z.boolean().optional().describe("If true, capture a screenshot along with the snapshot data."),
        textPreviewLength: z.number().optional().describe("Max characters for the text preview. Default 500. Increase for content-heavy pages when you need more context (e.g. 2000)."),
      }),
    },
    async ({ screenshot, textPreviewLength }) => {
      const tpLen = textPreviewLength ?? 500;
      const jsCode = `(function(){
  var _tpLen=${tpLen};
  function _vis(el){var s=getComputedStyle(el);if(s.display==="none"||s.visibility==="hidden"||s.opacity==="0")return false;if(!(el.offsetParent!==null||s.position==="fixed"||s.position==="sticky"))return false;if(el.offsetWidth<2&&el.offsetHeight<2)return false;return true;}
  var url=window.location.href;
  var title=document.title;
  var h1s=Array.from(document.querySelectorAll("h1"));var h1el=h1s.find(_vis)||h1s[0]||null;var h1=h1el?(h1el.innerText||h1el.textContent||"").replace(/\\s+/g," ").trim():null;
  var desc=(document.querySelector('meta[name="description"]')||document.querySelector('meta[property="og:description"]'))?.getAttribute("content")||null;
  var _m=document.querySelector("main"),_a=document.querySelector("article"),_rm=document.querySelector("[role='main']"),_c=document.querySelector("#content,.content,[id*='main-content']");var _mainEl=(_m&&_a&&_m.contains(_a))?_a:(_m||_a||_rm||_c||document.body);var _ss=[];_mainEl.querySelectorAll("script,style,noscript").forEach(function(s){_ss.push({e:s,p:s.parentNode,n:s.nextSibling});s.remove()});var textSample="";var _paras=_mainEl.querySelectorAll("p");for(var _pi=0;_pi<_paras.length;_pi++){var _pt=(_paras[_pi].innerText||"").trim();if(_pt.length>=80){textSample=_pt.slice(0,_tpLen);if(textSample.length>=_tpLen){var _ls2=textSample.lastIndexOf(" ");if(_ls2>_tpLen*0.8)textSample=textSample.slice(0,_ls2)}break}}if(!textSample)textSample=(_mainEl?.innerText||"").slice(0,_tpLen*4).replace(/[ \\t]+/g," ").replace(/\\n{3,}/g,"\\n\\n").trim().slice(0,_tpLen);if(textSample.length>=_tpLen){var _ls=textSample.lastIndexOf(" ");if(_ls>_tpLen*0.8)textSample=textSample.slice(0,_ls)}_ss.forEach(function(s){if(s.n)s.p.insertBefore(s.e,s.n);else s.p.appendChild(s.e)});
  var linkCount=document.querySelectorAll("a[href]").length;
  var _navs=document.querySelectorAll("nav,[role='navigation']");var navLinks=null;if(_navs.length>0){var _bestNav=null,_bestC=0;var _candidates=[];_navs.forEach(function(n){if(!_vis(n))return;var c=n.querySelectorAll("a[href]").length;if(c>=2)_candidates.push({el:n,c:c,top:n.getBoundingClientRect().top})});_candidates.sort(function(a,b){return a.top-b.top});var _siteNav=_candidates.find(function(c){return c.c>=2&&c.c<=30});if(!_siteNav&&_candidates.length>0)_siteNav=_candidates[0];if(_siteNav){_bestNav=_siteNav.el;_bestC=_siteNav.c}if(_bestNav&&_bestC>=2){navLinks=Array.from(_bestNav.querySelectorAll("a[href]")).slice(0,10).map(function(a){var t=(a.innerText||a.textContent||"").replace(/\\s+/g," ").trim().slice(0,30);if(!t)return null;var h=a.getAttribute("href")||"";var short=h.startsWith("/")?h.split("?")[0]:"";return short?t+" ("+short+")":t}).filter(Boolean)}}
  var _ffAll=document.querySelectorAll("input:not([type=hidden]):not([type=submit]):not([type=button]):not([type=reset]):not([type=image]),textarea,select");var _ffVis=Array.from(_ffAll).filter(_vis);var formFields=_ffVis.length;var _ffHidden=_ffAll.length-formFields;
  var imgCount=document.querySelectorAll("img").length;var _imgInfo=null;if(imgCount>0){var _imgEls=Array.from(document.querySelectorAll("img")).filter(function(i){return i.offsetWidth>=40&&i.offsetHeight>=40});if(_imgEls.length>0){_imgInfo=_imgEls.slice(0,5).map(function(i){var o={};var alt=(i.alt||"").trim();if(alt)o.alt=alt.slice(0,60);else{var src=i.getAttribute("src")||"";var fn=src.split("/").pop().split("?")[0];if(fn)o.src=fn.slice(0,40)}o.size=i.offsetWidth+"x"+i.offsetHeight;if(i.complete&&i.naturalWidth===0)o.broken=true;return o});if(_imgEls.length>5)_imgInfo.push({total:_imgEls.length})}}
  var _tbls=document.querySelectorAll("table");var tableCount=_tbls.length;var tableInfo=null;if(tableCount>0){tableInfo=Array.from(_tbls).slice(0,8).map(function(t,i){var _allR=t.querySelectorAll("tbody tr,tr").length;var _hdrR=t.querySelectorAll("thead tr").length;var o={rows:_allR-_hdrR};var cap=t.querySelector("caption");if(cap)o.caption=(cap.innerText||"").replace(/\\s+/g," ").trim().slice(0,60);if(t.id)o.selector="#"+t.id;else if(t.className){var cls=t.className.split(/\\s+/).filter(Boolean)[0];if(cls)o.selector="."+cls;}var ths=t.querySelectorAll("thead th,tr:first-child th");if(ths.length>0){o.headers=Array.from(ths).slice(0,8).map(function(h){var c=h.cloneNode(true);c.querySelectorAll("sup").forEach(function(s){s.remove()});return(c.innerText||c.textContent||"").replace(/\\s+/g," ").trim().slice(0,30)}).filter(Boolean);if(ths.length>8)o.columns=ths.length;}else{var _brs=t.querySelectorAll("tbody tr");if(!_brs.length)_brs=t.querySelectorAll("tr");var _kvc=0;for(var _bj=0;_bj<Math.min(_brs.length,5);_bj++){var _bTh=_brs[_bj].querySelectorAll("th"),_bTd=_brs[_bj].querySelectorAll("td");if(_bTh.length===1&&_bTd.length>=1&&_bTd.length<=2)_kvc++}if(_kvc>=2)o.type="key-value"}return o});if(tableCount>8)tableInfo.push({total:tableCount});}
  var _ifrEls=document.querySelectorAll("iframe,frame");var iframeCount=_ifrEls.length;var _ifrInfo=null;if(iframeCount>0){_ifrInfo=Array.from(_ifrEls).slice(0,5).map(function(f){var o={};if(f.id)o.id=f.id;if(f.name)o.name=f.name;var src=f.getAttribute("src")||"";if(src){var short=src.startsWith("/")?src.split("?")[0]:src.length>60?src.slice(0,60)+"...":src;o.src=short}try{var bd=f.contentWindow&&f.contentWindow.document.body;if(bd){var t=(bd.innerText||"").trim().slice(0,60);if(t)o.text=t}}catch(e){o.crossOrigin=true}return o});if(iframeCount>5)_ifrInfo.push({total:iframeCount})}
  var readyState=document.readyState;
  var scrollX=Math.round(window.scrollX);
  var scrollY=Math.round(window.scrollY);
  var viewportWidth=window.innerWidth;
  var viewportHeight=window.innerHeight;
  var pageHeight=document.documentElement.scrollHeight;
  var _hAll=Array.from(document.querySelectorAll("h1,h2,h3")).filter(_vis);var _hTotal=_hAll.length;var headings=_hAll.slice(0,25).map(function(h){var o={level:h.tagName.toLowerCase(),text:(h.innerText||h.textContent||"").replace(/\\s+/g," ").trim().slice(0,80)};if(h.id)o.id=h.id;else if(h.parentElement&&h.parentElement.id&&h===h.parentElement.querySelector(":scope>h1,:scope>h2,:scope>h3,:scope>h4,:scope>h5,:scope>h6"))o.id=h.parentElement.id;if(!o.id){var _ha=h.querySelector("a[id]")||(h.parentElement?h.parentElement.querySelector(":scope>a[id]"):null);if(_ha)o.id=_ha.id}return o});if(_hTotal>25)headings.push({total:_hTotal});
  var _btnSel="button,input[type='submit'],input[type='button'],[role='button']";var _mc=document.querySelector("main,[role='main'],article");var _mcSet=new Set(_mc?Array.from(_mc.querySelectorAll(_btnSel)):[]);var _allEls=Array.from(document.querySelectorAll(_btnSel)).filter(_vis);var _seen={};var btns=[];_allEls.forEach(function(el){if(el.type==="checkbox"||el.type==="radio")return;var t=(el.innerText||el.textContent||"").replace(/\\s+/g," ").trim()||el.getAttribute("aria-label")||el.value||null;if(!t)return;t=t.slice(0,50);if(_seen[t]){_seen[t].count=(_seen[t].count||1)+1}else{var o={text:t};if(el.id)o.id=el.id;if(el.type&&el.type!=="button")o.type=el.type;if(el.disabled)o.disabled=true;if(_mcSet.has(el))o._m=1;_seen[t]=o;btns.push(o)}});btns.sort(function(a,b){return(b._m||0)-(a._m||0)});btns.forEach(function(b){delete b._m});var _btnTotal=btns.length;btns=btns.slice(0,10);if(_btnTotal>10)btns.push({total:_btnTotal})
  var formLabels=[];
  var _ffForLabels=_ffVis.filter(function(f){var t=(f.type||"").toLowerCase();return(t!=="checkbox"&&t!=="radio")||!!f.closest("form")});
  if(_ffForLabels.length>0){var _flSeen={};_ffForLabels.slice(0,20).forEach(function(f){var tag=f.tagName.toLowerCase();var type=f.type||tag;var label=null;if(f.id){var lbl=document.querySelector('label[for="'+CSS.escape(f.id)+'"]');if(lbl)label=lbl.textContent.trim();}if(!label){var pl=f.closest("label");if(pl){var t="";for(var _cn=0;_cn<pl.childNodes.length;_cn++){var _nd=pl.childNodes[_cn];if(_nd.nodeType===3)t+=_nd.textContent}t=t.trim();if(!t)t=pl.textContent.trim();if(t)label=t;}}if(!label&&f.placeholder)label=f.placeholder;if(!label&&f.getAttribute("aria-label"))label=f.getAttribute("aria-label");if(!label&&f.name)label=f.name;if(!label){var _ns2=f.nextSibling;if(_ns2&&_ns2.nodeType===3){var _nt2=_ns2.textContent.trim().replace(/\\s+/g," ").slice(0,60);if(_nt2)label=_nt2}if(!label){var _ps2=f.previousSibling;if(_ps2&&_ps2.nodeType===3){var _pt2=_ps2.textContent.trim().replace(/\\s+/g," ").slice(0,60);if(_pt2)label=_pt2}}}if(label)label=label.replace(/\\s+/g," ").trim().slice(0,60);var _flKey=(label||"")+"|"+type;if(_flSeen[_flKey])return;_flSeen[_flKey]=1;var suffix="("+type;if(tag==="select"){var opts=Array.from(f.options).filter(function(o){return o.value}).map(function(o){return o.text.trim()}).slice(0,5);if(opts.length>0){suffix="("+(f.multiple?"multi-select":"select")+": "+opts.join("|")+(f.options.length>5?"| ..."+f.options.length+" total":"")+""}if(f.multiple){var _ms=Array.from(f.selectedOptions).map(function(o){return o.text.trim()});if(_ms.length>0)suffix+=" = "+_ms.join(", ")}else{var sv=f.options[f.selectedIndex]?.text.trim();if(sv)suffix+=" = "+sv}}else if(type==="checkbox"||type==="radio"){if(f.checked)suffix+=": checked"}else{var cv=f.value;if(cv)suffix+=": "+cv.slice(0,20)+(cv.length>20?"...":"")}suffix+=")";formLabels.push(label?(label+" "+suffix):suffix);});}
  formLabels=formLabels.filter(function(v,i,a){return a.indexOf(v)===i});if(_ffForLabels.length>20)formLabels.push("{total:"+_ffForLabels.length+"}");
  var sel=window.getSelection();var selectedText=sel&&sel.toString()?sel.toString().slice(0,200):null;
  var _dlgSet=new Set();var _dlgs=[];Array.from(document.querySelectorAll('dialog[open],[role="dialog"],[role="alertdialog"]')).forEach(function(d){if(_vis(d)||d.hasAttribute("open")){_dlgSet.add(d);_dlgs.push(d)}});if(_dlgs.length===0){var _mcs=document.querySelectorAll('.modal,.dialog,.popup,.lightbox,[class*="modal"],[class*="Modal"],[class*="dialog"],[class*="Dialog"]');Array.from(_mcs).forEach(function(m){if(!_dlgSet.has(m)&&_vis(m)){var s=getComputedStyle(m);if(s.position==="fixed"||s.position==="absolute"){_dlgSet.add(m);_dlgs.push(m)}}})}_dlgs=_dlgs.slice(0,3).map(function(d){var o={};var t=(d.innerText||"").replace(/\\s+/g," ").trim().slice(0,100);if(t)o.text=t;if(d.id)o.id=d.id;var cn=d.className;if(cn&&typeof cn==="string"){var mc=cn.match(/modal|dialog|popup|lightbox/i);if(mc)o.class=mc[0].toLowerCase()}return o});
  var _alerts=Array.from(document.querySelectorAll('[role="alert"],[role="status"],[aria-live]:not([aria-live="off"])')).filter(function(a){return (a.innerText||"").trim().length>0&&_vis(a)}).slice(0,5).map(function(a){var o={role:a.getAttribute("role")||a.getAttribute("aria-live")||"live",text:(a.innerText||"").replace(/\\s+/g," ").trim().slice(0,150)};if(a.id)o.id=a.id;return o});
  var _details=document.querySelectorAll("details");var detailsCount=_details.length;var detailsInfo=null;if(detailsCount>0){detailsInfo=Array.from(_details).slice(0,10).map(function(d){var s=d.querySelector("summary");var o={summary:s?(s.innerText||"").replace(/\\s+/g," ").trim().slice(0,60):"(no summary)",open:d.open};if(d.id)o.id=d.id;return o});if(detailsCount>10)detailsInfo.push({total:detailsCount});}
  var _ae=document.activeElement;var focusedElement=null;if(_ae&&_ae!==document.body&&_ae!==document.documentElement){var _fo={tag:_ae.tagName.toLowerCase()};if(_ae.id)_fo.id=_ae.id;if(_ae.name)_fo.name=_ae.name;var _ft=(_ae.type||"").toLowerCase();if(_ft)_fo.type=_ft;if(_ae.placeholder)_fo.placeholder=_ae.placeholder.slice(0,30);var _fv=_ae.value;if(_fv!==undefined&&_fv!=="")_fo.value=_fv.slice(0,50);var _sel=_ae.id?"#"+CSS.escape(_ae.id):(_ae.name?_ae.tagName.toLowerCase()+"[name="+JSON.stringify(_ae.name)+"]":null);if(_sel)_fo.selector=_sel;focusedElement=_fo;}
  var _maxScroll=pageHeight-viewportHeight;var _scrollPos=_maxScroll<=0?"fits":scrollY<=0?"top":(scrollY+viewportHeight>=pageHeight-1?"bottom":Math.round(scrollY/_maxScroll*100)+"%");
  var _sp=viewportHeight>0?Math.ceil(pageHeight/viewportHeight):1;var _cp=viewportHeight>0?Math.min(Math.floor(scrollY/viewportHeight)+1,_sp):1;
  var _scrollObj={x:scrollX,y:scrollY,position:_scrollPos};if(_sp>1)_scrollObj.page=_cp+"/"+_sp;
  var snap={url,title,textPreview:textSample,links:linkCount,scroll:_scrollObj,viewport:{width:viewportWidth,height:viewportHeight},pageHeight};if(h1)snap.h1=h1;if(desc)snap.description=desc;if(formFields>0||_ffHidden>0){snap.formFields=formFields;if(_ffHidden>0)snap.hiddenFormFields=_ffHidden;}if(_imgInfo)snap.images=_imgInfo;else if(imgCount>0)snap.images=imgCount;if(tableInfo)snap.tables=tableInfo;else if(tableCount>0)snap.tables=tableCount;if(btns.length>0)snap.buttons=btns;if(readyState!=="complete")snap.readyState=readyState;if(headings.length>0)snap.headings=headings;if(_ifrInfo)snap.iframes=_ifrInfo;else if(iframeCount>0)snap.iframes=iframeCount;if(_dlgs.length>0)snap.dialogs=_dlgs;if(_alerts.length>0)snap.alerts=_alerts;if(detailsInfo)snap.details=detailsInfo;
  if(navLinks&&navLinks.length>0)snap.nav=navLinks;
  if(formLabels.length>0)snap.formLabels=formLabels;
  if(selectedText)snap.selectedText=selectedText;
  if(focusedElement)snap.focusedElement=focusedElement;
  return JSON.stringify(snap);
})()`;
      const result = await runSafariJS(jsCode);
      if (result.exitCode !== 0) {
        // Fallback to AppleScript for basic info
        const urlScript = `tell application "Safari" to get URL of current tab of window 1`;
        const urlResult = await execCommand("/usr/bin/osascript", ["-e", urlScript], { timeout: 3000 });
        return { content: [{ type: "text", text: JSON.stringify({ url: urlResult.stdout.trim(), title: null, error: result.stderr }) }], isError: true };
      }
      const extra = await afterAction(undefined, screenshot);
      return { content: [{ type: "text", text: result.stdout.trim() }, ...extra] };
    }
  );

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
        const checkCode = `(function(){var el=document.querySelector(${JSON.stringify(checkSel)});return el?"found":"not found"})()`;
        if (!await pollForElement(checkCode, timeout)) {
          const pageUrl = await getCurrentPageUrl();
          return { content: [{ type: "text", text: `Timeout: table "${checkSel}" not found after ${timeout}ms${pageUrl ? ` (on ${pageUrl})` : ""}` }], isError: true };
        }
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
      const result = await runSafariJS(jsCode);
      if (result.exitCode !== 0) return { content: [{ type: "text", text: `JS error: ${result.stderr}` }], isError: true };
      const output = result.stdout.trim();
      try {
        const data = JSON.parse(output);
        if (data.error) return { content: [{ type: "text", text: data.error }], isError: true };
        return { content: [{ type: "text", text: output }] };
      } catch {
        return { content: [{ type: "text", text: output }] };
      }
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
      if (viewport) {
        const jsCode = `(function(){var vh=window.innerHeight;var _ct=document.querySelector("main")||document.querySelector("article")||document.querySelector("[role='main']")||document.body;var _ss=[];_ct.querySelectorAll("script,style,noscript").forEach(function(s){_ss.push({e:s,p:s.parentNode,n:s.nextSibling});s.remove()});var _fc=new Map();function _isFixed(el){if(_fc.has(el))return _fc.get(el);var p=el;while(p&&p!==_ct){var ps=getComputedStyle(p).position;if(ps==="fixed"||ps==="sticky"){_fc.set(el,true);return true}if(_fc.has(p)){var r2=_fc.get(p);_fc.set(el,r2);return r2}p=p.parentElement}_fc.set(el,false);return false}var _ch=null;var _allH=_ct.querySelectorAll("h1,h2,h3");for(var _hi=0;_hi<_allH.length;_hi++){if(_isFixed(_allH[_hi]))continue;var _ht=(_allH[_hi].innerText||"").replace(/\\s+/g," ").trim();if(!_ht)continue;var _hr=_allH[_hi].getBoundingClientRect();if(_hr.bottom<=0){_ch=_ht.slice(0,80)}else if(_hr.top<vh&&_hr.height>0){_ch=_ht.slice(0,80);break}else{break}}var _els=_ct.querySelectorAll("h1,h2,h3,h4,h5,h6,p,li,td,th,pre,blockquote,figcaption,dt,dd,span.mw-headline,div.mw-heading");var _tx=[];var _len=0;for(var i=0;i<_els.length&&_len<${maxLength};i++){if(_isFixed(_els[i]))continue;var r=_els[i].getBoundingClientRect();if(r.bottom>0&&r.top<vh&&r.height>0){var t=(_els[i].innerText||"").replace(/[ \\t]+/g," ").replace(/\\n{3,}/g,"\\n\\n").trim();if(t.length>5&&!_tx.includes(t)){_tx.push(t);_len+=t.length}}}_ss.forEach(function(s){if(s.n)s.p.insertBefore(s.e,s.n);else s.p.appendChild(s.e)});var o={viewport:true,scrollY:Math.round(window.scrollY),elements:_tx.length};if(_ch)o.currentHeading=_ch;var _nh=null;for(var _ni=0;_ni<_allH.length;_ni++){if(_isFixed(_allH[_ni]))continue;var _nht=(_allH[_ni].innerText||"").replace(/\\s+/g," ").trim();if(!_nht)continue;var _nr=_allH[_ni].getBoundingClientRect();if(_nr.top>=vh){_nh=_nht.slice(0,80);break}}if(_nh)o.nextHeading=_nh;var sh=document.documentElement.scrollHeight;var mx=sh-vh;o.position=mx<=0?"fits":window.scrollY<=0?"top":(window.scrollY+vh>=sh-1?"bottom":Math.round(window.scrollY/mx*100)+"%");var text=_tx.join("\\n").slice(0,${maxLength});return JSON.stringify({meta:o,text:text})})()`;
        const result = await runSafariJS(jsCode, 10000);
        if (result.exitCode !== 0) return { content: [{ type: "text", text: `Failed: ${result.stderr}` }], isError: true };
        let parsed: { meta?: Record<string, unknown>; text?: string };
        try { parsed = JSON.parse(result.stdout.trim()); } catch { return { content: [{ type: "text", text: result.stdout.trim() || "(no text)" }] }; }
        const meta = parsed.meta ? JSON.stringify(parsed.meta) + "\n" : "";
        return { content: [{ type: "text", text: meta + (parsed.text || "(no text)") }] };
      }
      // Auto-wait for selector element if timeout specified
      if (timeout && selector) {
        const checkCode = `(function(){var el=document.querySelector(${JSON.stringify(selector)});return el?"found":"not found"})()`;
        if (!await pollForElement(checkCode, timeout)) {
          const pageUrl = await getCurrentPageUrl();
          return { content: [{ type: "text", text: `Timeout: element "${selector}" not found after ${timeout}ms${pageUrl ? ` (on ${pageUrl})` : ""}` }], isError: true };
        }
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
        if (result.exitCode !== 0) return { content: [{ type: "text", text: `Failed: ${result.stderr}` }], isError: true };
        let parsed: { text?: string; heading?: string; sections?: number; error?: string };
        try { parsed = JSON.parse(result.stdout.trim()); } catch { return { content: [{ type: "text", text: result.stdout.trim() || "(no text)" }] }; }
        if (parsed.error) return { content: [{ type: "text", text: parsed.error }], isError: true };
        const sectionMeta: Record<string, unknown> = {};
        if (parsed.heading) sectionMeta.heading = parsed.heading;
        if (parsed.sections) sectionMeta.parts = parsed.sections;
        if (parsed.text) sectionMeta.length = parsed.text.length;
        return { content: [{ type: "text", text: (Object.keys(sectionMeta).length ? JSON.stringify(sectionMeta) + "\n" : "") + (parsed.text || "(no text)") }] };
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
        if (result.exitCode !== 0) return { content: [{ type: "text", text: `Failed: ${result.stderr}` }], isError: true };
        let parsed: { error?: string; count?: number; total?: number; texts?: string[] };
        try { parsed = JSON.parse(result.stdout.trim()); } catch { return { content: [{ type: "text", text: result.stdout.trim() || "(no text)" }] }; }
        if (parsed.error) return { content: [{ type: "text", text: parsed.error }], isError: true };
        return { content: [{ type: "text", text: JSON.stringify(parsed) }] };
      }

      const target = selector ? `document.querySelector(${JSON.stringify(selector)})` : `document.body`;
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
        return { content: [{ type: "text", text: `Failed: ${result.stderr}` }], isError: true };
      }
      let parsed: { text?: string; error?: string; hiddenReason?: string; textContentLen?: number };
      try { parsed = JSON.parse(result.stdout.trim()); } catch { return { content: [{ type: "text", text: result.stdout.trim() || "(no text)" }] }; }
      if (parsed.error) return { content: [{ type: "text", text: parsed.error }], isError: true };
      if (!parsed.text && parsed.hiddenReason) {
        return { content: [{ type: "text", text: `(no visible text — element has ${parsed.hiddenReason}, ${parsed.textContentLen} chars hidden)` }] };
      }
      return { content: [{ type: "text", text: parsed.text || "(no text)" }] };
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
      const result = await runSafariJS(jsCode);
      if (result.exitCode !== 0) return { content: [{ type: "text", text: `JS error: ${result.stderr}` }], isError: true };
      const linksOutput = result.stdout.trim();
      try { const d = JSON.parse(linksOutput); if (d.error) return { content: [{ type: "text", text: d.error }], isError: true }; } catch {}
      return { content: [{ type: "text", text: linksOutput }] };
    }
  );

  server.registerTool(
    "get_form_fields",
    {
      title: "Get Form Fields",
      description:
        "Discover all form input fields (inputs, textareas, selects — excludes buttons) on the current Safari page. Returns each field's tag, type, name, id, placeholder, current value, and a reliable CSS selector for targeting. Useful for understanding a form's structure before using fill_form. For buttons, use page_snapshot.",
      inputSchema: z.object({
        selector: z.string().optional().describe("CSS selector to scope the search (e.g. 'form', '#login-form'). Default: entire page."),
      }),
    },
    async ({ selector }) => {
      const scope = selector ? `document.querySelector(${JSON.stringify(selector)})` : `document`;
      const jsCode = `(function() {try{
  var root = ${scope};
  if (!root) return JSON.stringify({error: "Scope not found: " + ${JSON.stringify(selector || "document")} + " (on " + location.href + ")"});
  var _allF = Array.from(root.querySelectorAll("input:not([type=hidden]):not([type=submit]):not([type=button]):not([type=reset]):not([type=image]),textarea,select"));
  var _visF = _allF.filter(function(el){var s=getComputedStyle(el);if(s.visibility==="hidden"||s.opacity==="0"||s.display==="none")return false;return el.offsetParent!==null||s.position==="fixed"||s.position==="sticky"});
  var _hiddenCount = _allF.length - _visF.length;
  var fields = _visF.map(function(el) {
    var tag = el.tagName.toLowerCase();
    var lbl=el.id?document.querySelector("label[for="+JSON.stringify(el.id)+"]"):null;if(!lbl)lbl=el.closest("label");
    var lblText=null;if(lbl){var _lt="";for(var _li=0;_li<lbl.childNodes.length;_li++){if(lbl.childNodes[_li].nodeType===3)_lt+=lbl.childNodes[_li].textContent}_lt=_lt.trim();if(!_lt)_lt=lbl.textContent.trim();lblText=_lt.replace(/\\s+/g," ").slice(0,60)}
    if(!lblText&&!el.placeholder){var _ns=el.nextSibling;while(_ns&&_ns.nodeType!==3&&_ns.nodeType!==1)_ns=_ns.nextSibling;if(_ns&&_ns.nodeType===3){var _nt=_ns.textContent.trim().replace(/\\s+/g," ").slice(0,60);if(_nt)lblText=_nt}if(!lblText){var _ps=el.previousSibling;while(_ps&&_ps.nodeType!==3&&_ps.nodeType!==1)_ps=_ps.previousSibling;if(_ps&&_ps.nodeType===3){var _pt=_ps.textContent.trim().replace(/\\s+/g," ").slice(0,60);if(_pt)lblText=_pt}}}
    var obj = {tag: tag, type: el.type || tag, selector: null};if(el.name)obj.name=el.name;if(el.id)obj.id=el.id;if(lblText)obj.label=lblText;if(el.placeholder)obj.placeholder=el.placeholder;if(el.required)obj.required=true;if(el.disabled)obj.disabled=true;
    // Build a reliable CSS selector for this field
    if (el.id) { obj.selector = "#" + el.id; }
    else if (el.name && (el.type === "radio" || el.type === "checkbox")) { obj.selector = tag + "[name=" + JSON.stringify(el.name) + "][value=" + JSON.stringify(el.value) + "]"; }
    else if (el.name) { obj.selector = tag + "[name=" + JSON.stringify(el.name) + "]"; }
    else {
      var anc=el.parentElement;while(anc&&!anc.id&&anc!==document.body&&anc!==document.documentElement)anc=anc.parentElement;
      var sameTag=Array.from(el.parentElement.children).filter(function(c){return c.tagName===el.tagName;});
      var idx=sameTag.indexOf(el)+1;var nthPart=sameTag.length>1?tag+":nth-of-type("+idx+")":tag;
      if(anc&&anc.id&&anc!==document.body){obj.selector="#"+CSS.escape(anc.id)+" "+nthPart;}
      else if(document.querySelectorAll(nthPart).length<=1){obj.selector=nthPart;}
      else{obj.selector=(el.parentElement.id?"#"+CSS.escape(el.parentElement.id)+" > ":el.parentElement.tagName.toLowerCase()+" > ")+tag+":nth-of-type("+idx+")";}
    }
    if (el.tagName === "SELECT") {
      obj.options = Array.from(el.options).map(function(o){return {value:o.value,text:o.text.trim()};});
      if(el.multiple){obj.multiple=true;obj.value=Array.from(el.selectedOptions).map(function(o){return o.value})}else{obj.value = el.value;}
    } else if (el.type === "checkbox" || el.type === "radio") {
      obj.value = el.value; if(el.checked)obj.checked=true;
    } else {
      if(el.value)obj.value=el.value;
      if(el.min)obj.min=el.min;if(el.max)obj.max=el.max;if(el.step)obj.step=el.step;
    }
    return obj;
  });
  var _out = {count: fields.length, fields: fields};
  if (_hiddenCount > 0) _out.hiddenFields = _hiddenCount;
  return JSON.stringify(_out);
}catch(e){return JSON.stringify({error:e.message+" (on "+location.href+")"});}})()`;
      const result = await runSafariJS(jsCode);
      if (result.exitCode !== 0) return { content: [{ type: "text", text: `JS error: ${result.stderr}` }], isError: true };
      const fieldsOutput = result.stdout.trim();
      try { const d = JSON.parse(fieldsOutput); if (d.error) return { content: [{ type: "text", text: d.error }], isError: true }; } catch {}
      return { content: [{ type: "text", text: fieldsOutput }] };
    }
  );

  server.registerTool(
    "fill_form",
    {
      title: "Fill Form Fields in Safari",
      description:
        "Fill multiple form fields in the current Safari page at once. Each field can be identified by CSS selector or label text (case-insensitive substring match against label, placeholder, name, id, or aria-label). Supports text inputs, checkboxes, radio buttons, and select dropdowns. For <select multiple>, use comma-separated values (e.g. 'Red, Blue, Purple'). Triggers input/change events so frameworks (React, Vue, etc.) detect the changes. Much faster than filling fields one-by-one.",
      inputSchema: z.object({
        fields: z
          .array(
            z.object({
              selector: z.string().optional().describe("CSS selector for the field"),
              label: z.string().optional().describe("Find field by label text, placeholder, name, id, or aria-label (alternative to selector). Case-insensitive substring match."),
              value: z.string().describe("Value to set. For checkboxes: 'true'/'false'. For selects: the option value or text."),
              type: z.enum(["text", "checkbox", "radio", "select"]).optional().describe("Field type. If omitted, auto-detects from DOM element (select, checkbox, radio, or text input/textarea)."),
            })
          )
          .describe("Array of fields to fill"),
        timeout: z.number().optional().describe("Auto-wait: max milliseconds to wait for ALL specified fields to exist before filling. Polls every 200ms. Useful for SPAs where form fields appear after AJAX calls."),
        submit: z.boolean().optional().describe("If true, press Enter on the last filled text field after filling. Useful for search boxes and forms that submit on Enter. Dispatches KeyboardEvent so React/Vue/etc. detect it."),
        waitUntil: z.enum(["load", "domcontentloaded"]).optional().describe("Wait for page to reach this state after submitting (requires submit:true). Reports navigatedTo URL and pageTitle. 'load' = full page load, 'domcontentloaded' = DOM ready."),
        wait: z.number().optional().describe("Milliseconds to wait after filling. Useful for letting the page react."),
        screenshot: z.boolean().optional().describe("If true, capture screenshot after filling."),
      }),
    },
    async ({ fields, timeout, submit, waitUntil, wait, screenshot }) => {
      // Validate each field has selector or label
      for (const f of fields) {
        if (!f.selector && !f.label) {
          return { content: [{ type: "text", text: "Each field must have either 'selector' or 'label'" }], isError: true };
        }
      }

      // Label finder function (shared between timeout check and fill operations)
      const needsLabel = fields.some(f => f.label && !f.selector);
      const labelFn = `function _fbl(l,v){var ll=l.toLowerCase();var fb=null;var labels=document.querySelectorAll("label");for(var i=0;i<labels.length;i++){if(labels[i].textContent.trim().toLowerCase().includes(ll)){var el=null;if(labels[i].htmlFor){el=document.getElementById(labels[i].htmlFor);}if(!el){el=labels[i].querySelector("input,select,textarea");}if(el){var t=(el.type||"").toLowerCase();if((t==="radio"||t==="checkbox")&&v!=="true"&&v!=="false"&&v!==el.value){if(!fb)fb=el;continue;}return el;}}}var phs=document.querySelectorAll("input[placeholder],textarea[placeholder]");for(var i=0;i<phs.length;i++){if(phs[i].placeholder.toLowerCase().includes(ll))return phs[i];}var all=document.querySelectorAll("input:not([type=hidden]),select,textarea");for(var i=0;i<all.length;i++){if((all[i].name&&all[i].name.toLowerCase().includes(ll))||(all[i].id&&all[i].id.toLowerCase().includes(ll)))return all[i];var al=all[i].getAttribute("aria-label");if(al&&al.toLowerCase().includes(ll))return all[i];}for(var i=0;i<all.length;i++){var _ns=all[i].nextSibling;if(_ns&&_ns.nodeType===3&&_ns.textContent.trim().toLowerCase().includes(ll))return all[i];var _ps=all[i].previousSibling;if(_ps&&_ps.nodeType===3&&_ps.textContent.trim().toLowerCase().includes(ll))return all[i];}return fb;}`;

      // Auto-wait for all fields to exist if timeout specified
      if (timeout) {
        const checks = fields.map(f => {
          if (f.selector) return `document.querySelector(${JSON.stringify(f.selector)})`;
          return `_fbl(${JSON.stringify(f.label!)},${JSON.stringify(f.value)})`;
        });
        const labelPrefix = needsLabel ? labelFn + ";" : "";
        const checkCode = `(function(){${labelPrefix}${checks.map(c => `if(!${c})return"not found"`).join(";")}; return"found"})()`;
        const found = await pollForElement(checkCode, timeout);
        if (!found) {
          // Identify which fields are missing
          const diagChecks = fields.map(f => {
            const expr = f.selector ? `document.querySelector(${JSON.stringify(f.selector)})` : `_fbl(${JSON.stringify(f.label!)},${JSON.stringify(f.value)})`;
            const label = f.selector || f.label!;
            return `if(!${expr})m.push(${JSON.stringify(label)})`;
          });
          const diagCode = `(function(){${labelPrefix}var m=[];${diagChecks.join(";")}; return m.join(", ")})()`;
          const diagResult = await runSafariJS(diagCode, 3000);
          const missing = diagResult.exitCode === 0 ? diagResult.stdout.trim() : "unknown";
          const pageUrl = await getCurrentPageUrl();
          const errShot = screenshot ? await captureScreenshot() : [];
          return { content: [{ type: "text", text: `Timeout (${timeout}ms): fields not found: ${missing}${pageUrl ? ` (on ${pageUrl})` : ""}` }, ...errShot], isError: true };
        }
      }

      const ops = fields.map(f => {
        // Determine element-finding expression and error message
        const valJson = JSON.stringify(f.value);
        const findExpr = f.selector
          ? `document.querySelector(${JSON.stringify(f.selector)})`
          : `_fbl(${JSON.stringify(f.label!)},${valJson})`;
        const errMsg = f.selector
          ? `"Element not found: "+${JSON.stringify(f.selector)}`
          : `(function(){var msg="No field found for label: "+${JSON.stringify(f.label!)};var avail=[];document.querySelectorAll("label").forEach(function(l){var t=l.textContent.trim().replace(/\\s+/g," ").slice(0,30);if(t&&avail.indexOf(t)<0)avail.push(t)});document.querySelectorAll("input[placeholder],textarea[placeholder]").forEach(function(f){var t=f.placeholder.slice(0,30);if(t&&avail.indexOf(t)<0)avail.push(t)});if(avail.length)msg+=". Available: "+avail.slice(0,10).join(", ");return msg})()`;
        if (f.type === "checkbox" || f.type === "radio") {
          // value "true" = check, "false" = uncheck, or match el.value (e.g. "large" for radio value="large")
          return `(function(){var el=${findExpr};if(!el)throw new Error(${errMsg});var v=${valJson};el.checked=(v==="true"||v===el.value);el.dispatchEvent(new Event('change',{bubbles:true}));_rp(el);})()`;
        } else if (f.type === "select") {
          return `(function(){var el=${findExpr};if(!el)throw new Error(${errMsg});_fsel(el,${valJson});_rp(el);})()`;
        } else if (f.type && f.type !== "text") {
          return `(function(){var el=${findExpr};if(!el)throw new Error(${errMsg});_ftxt(el,${valJson});_rp(el);})()`;
        } else {
          // Auto-detect type from DOM when type is omitted or "text"
          return `(function(){var el=${findExpr};if(!el)throw new Error(${errMsg});var v=${valJson};var tag=el.tagName.toLowerCase();var itype=(el.type||"").toLowerCase();if(tag==="select"){_fsel(el,v);}else if(itype==="checkbox"||itype==="radio"){if(v!=="true"&&v!=="false"&&v!==el.value){if(itype==="radio"&&el.name){var grp=document.querySelectorAll("input[type=radio][name="+JSON.stringify(el.name)+"]");for(var ri=0;ri<grp.length;ri++){if(grp[ri].value===v||grp[ri].value.toLowerCase()===v.toLowerCase()){el=grp[ri];break;}}if(el.value!==v&&el.value.toLowerCase()!==v.toLowerCase()){var avail=Array.from(grp).map(function(r){return r.value}).join(", ");throw new Error("Radio group "+JSON.stringify(el.name)+" has no value "+JSON.stringify(v)+". Available: "+avail);}}else{throw new Error("Found "+itype+" (value="+JSON.stringify(el.value)+") but value "+JSON.stringify(v.substring(0,30))+" does not match. Use type:\\'radio\\' or a specific selector.");}}el.checked=(v==="true"||v===el.value||el.value.toLowerCase()===v.toLowerCase());el.dispatchEvent(new Event("change",{bubbles:true}));}else{_ftxt(el,v);}_rp(el);})()`;

        }
      });

      // If submit requested, add Enter keydown on last text field + requestSubmit
      if (submit) {
        const lastTextField = [...fields].reverse().find(f => !f.type || f.type === "text");
        if (lastTextField) {
          const findExpr = lastTextField.selector
            ? `document.querySelector(${JSON.stringify(lastTextField.selector)})`
            : `_fbl(${JSON.stringify(lastTextField.label!)},${JSON.stringify(lastTextField.value)})`;
          ops.push(`(function(){var el=${findExpr};if(el){var kp={key:"Enter",code:"Enter",keyCode:13,which:13,bubbles:true,cancelable:true};el.dispatchEvent(new KeyboardEvent("keydown",kp));el.dispatchEvent(new KeyboardEvent("keypress",kp));el.dispatchEvent(new KeyboardEvent("keyup",kp));var fm=el.closest("form");if(fm&&fm.requestSubmit)fm.requestSubmit()}})()`);
        } else {
          // No text field — still submit the form via the last field's closest form
          const lastField = fields[fields.length - 1];
          const findExpr = lastField.selector
            ? `document.querySelector(${JSON.stringify(lastField.selector)})`
            : `_fbl(${JSON.stringify(lastField.label!)},${JSON.stringify(lastField.value)})`;
          ops.push(`(function(){var el=${findExpr};if(el){var fm=el.closest("form");if(fm&&fm.requestSubmit)fm.requestSubmit()}})()`);
        }
      }

      // Wrap all ops in try/catch — 'do JavaScript' silently swallows JS exceptions (exit 0)
      const needsSelect = fields.some(f => f.type === "select" || !f.type || f.type === "text");
      const selectFn = `function _fsel(el,v){var opts=el.options;function _fm(val){for(var i=0;i<opts.length;i++){if(opts[i].value===val||opts[i].text===val)return i;}var vl=val.toLowerCase();for(var i=0;i<opts.length;i++){if(opts[i].text.trim().toLowerCase()===vl||opts[i].value.toLowerCase()===vl)return i;}return -1;}if(el.multiple){var vals=v.split(",").map(function(s){return s.trim()}).filter(Boolean);for(var i=0;i<opts.length;i++)opts[i].selected=false;var nf=[];vals.forEach(function(val){var idx=_fm(val);if(idx>=0)opts[idx].selected=true;else nf.push(val)});if(nf.length){var avail=Array.from(opts).filter(function(o){return o.value}).map(function(o){return o.text.trim()||o.value}).slice(0,8).join(", ");throw new Error("No option matching "+JSON.stringify(nf.join(", "))+". Available: "+avail);}}else{var idx=_fm(v);if(idx<0){var avail=Array.from(opts).filter(function(o){return o.value}).map(function(o){return o.text.trim()||o.value}).slice(0,8).join(", ");throw new Error("No option matching "+JSON.stringify(v)+". Available: "+avail+(opts.length>8?" ("+opts.length+" total)":""));}el.value=opts[idx].value;}el.dispatchEvent(new Event("change",{bubbles:true}));}`;
      const textFn = `function _ftxt(el,v){el.focus();var proto=el instanceof HTMLTextAreaElement?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;var setter=Object.getOwnPropertyDescriptor(proto,"value");if(setter&&setter.set){setter.set.call(el,v);}else{el.value=v;}el.dispatchEvent(new InputEvent("input",{bubbles:true,inputType:"insertText",data:v}));el.dispatchEvent(new Event("change",{bubbles:true}));}`;
      const prefix = (needsLabel ? labelFn + ";" : "") + (needsSelect ? selectFn + ";" : "") + textFn + `;var _r=[];function _rp(el){var info=el.tagName.toLowerCase()+(el.id?"#"+el.id:el.name?"["+el.name+"]":"");var t=(el.type||"").toLowerCase();if(t==="checkbox"||t==="radio")info+="="+(el.checked?"checked":"unchecked");else if(el.tagName==="SELECT"){if(el.multiple){var _sv=Array.from(el.selectedOptions).map(function(o){return o.text.trim()});info+="="+JSON.stringify(_sv.join(", "))}else{var so=el.options[el.selectedIndex];info+="="+JSON.stringify(so?so.text.trim():"")}}else{var cv=el.value||"";info+="="+JSON.stringify(cv.length>30?cv.slice(0,30)+"...":cv)}if(el.disabled)info+=" (DISABLED)";_r.push(info)};`;
      const innerCode = prefix + ops.join(";");
      // Include location.href for waitUntil previousUrl detection (before submit navigates away)
      const jsCode = submit && waitUntil
        ? `(function(){try{var _u=location.href;${innerCode};return JSON.stringify({r:_r,u:_u})}catch(e){return "error:"+e.message}})()`
        : `(function(){try{${innerCode};return JSON.stringify(_r)}catch(e){return "error:"+e.message}})()`;
      const result = await runSafariJS(jsCode, 15000);
      if (result.exitCode !== 0) {
        const pageUrl = await getCurrentPageUrl();
        const errShot = screenshot ? await captureScreenshot() : [];
        return { content: [{ type: "text", text: `Fill failed: ${result.stderr}${pageUrl ? ` (on ${pageUrl})` : ""}` }, ...errShot], isError: true };
      }
      const jsResult = result.stdout.trim();
      if (jsResult.startsWith("error:")) {
        const pageUrl = await getCurrentPageUrl();
        const errShot = screenshot ? await captureScreenshot() : [];
        return { content: [{ type: "text", text: `Fill error: ${jsResult.slice(6)}${pageUrl ? ` (on ${pageUrl})` : ""}` }, ...errShot], isError: true };
      }
      // Parse matched element info from JS result
      let matched: string[] = [];
      let prevUrl: string | undefined;
      try {
        const parsed = JSON.parse(jsResult);
        if (submit && waitUntil && parsed.r) {
          matched = parsed.r;
          prevUrl = parsed.u;
        } else {
          matched = parsed;
        }
      } catch {}

      // If waitUntil specified with submit, wait for navigation
      let navInfo = "";
      if (submit && waitUntil) {
        const readyInfo = await waitForPageReady(waitUntil, 150, prevUrl);
        const nav = await getPageNav();
        if (nav) navInfo = `, navigatedTo: ${nav.url}, pageTitle: ${JSON.stringify(nav.title)}${nav.h1 ? `, pageH1: ${JSON.stringify(nav.h1)}` : ""}`;
        if (readyInfo) navInfo += ` ${readyInfo}`;
      }

      const extra = await afterAction(wait, screenshot);
      const submitNote = submit ? " (submitted)" : "";
      const fieldDescs = fields.map((f, i) => {
        const key = f.selector || `[label: ${f.label}]`;
        const el = matched[i];
        return el ? `${key} → ${el}` : key;
      });
      return {
        content: [
          { type: "text", text: `Filled ${fields.length} field(s): ${fieldDescs.join(", ")}${submitNote}${navInfo}` },
          ...extra,
        ],
      };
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
        const result = await runSafariJS(jsCode);
        if (result.exitCode !== 0) return { content: [{ type: "text", text: `JS error: ${result.stderr}` }], isError: true };
        const output = result.stdout.trim();
        try { const d = JSON.parse(output); if (d.error) return { content: [{ type: "text", text: d.error }], isError: true }; } catch {}
        return { content: [{ type: "text", text: output }] };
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
      const result = await runSafariJS(jsCode);
      if (result.exitCode !== 0) {
        return { content: [{ type: "text", text: `JS error: ${result.stderr}` }], isError: true };
      }
      const output = result.stdout.trim();
      try { const d = JSON.parse(output); if (d.error) return { content: [{ type: "text", text: d.error }], isError: true }; } catch {}
      return { content: [{ type: "text", text: output }] };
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
      const result = await runSafariJS(jsCode, 5000);
      if (result.exitCode !== 0) return { content: [{ type: "text", text: `JS error: ${result.stderr}` }], isError: true };
      const output = result.stdout.trim();
      try { const d = JSON.parse(output); if (d.error) return { content: [{ type: "text", text: d.error }], isError: true }; } catch {}
      return { content: [{ type: "text", text: output }] };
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
        const checkCode = buildElementCheckJS(findElExpr);
        if (!await pollForElement(checkCode, timeout)) {
          const selectorJson = JSON.stringify(selector);
          const filterDesc = `${textFilter ? ` with text "${textFilter}"` : ""}${hrefFilter ? ` with href "${hrefFilter}"` : ""}`;
          const diag = await runTimeoutDiag(selectorJson, textFilter, hrefFilter);
          const pageUrl = await getCurrentPageUrl();
          return { content: [{ type: "text", text: `Timeout: element "${selector}"${filterDesc} not found after ${timeout}ms${diag}${pageUrl ? ` (on ${pageUrl})` : ""}` }], isError: true };
        }
      }
      if (waitMs) await new Promise(r => setTimeout(r, waitMs));
      // findElementScreenCoords scrolls into view by default (scroll=true)
      const result = await findElementScreenCoords(selector, textFilter, true, hrefFilter, index);
      if ("error" in result) {
        return { content: [{ type: "text", text: result.error }], isError: true };
      }
      if (result.hidden) {
        return { content: [{ type: "text", text: `Element "${selector}" is hidden (zero size) — cannot screenshot` }], isError: true };
      }
      const x = result.left - padding;
      const y = result.top - padding;
      const w = result.width + padding * 2;
      const h = result.height + padding * 2;
      const ext = format === "png" ? "png" : "jpg";
      const tmpFile = join(tmpdir(), `macwright-elem-${Date.now()}.${ext}`);
      try {
        // Wake display if sleeping to avoid black screenshot
        await execCommand("caffeinate", ["-u", "-t", "1"], { timeout: 3000 });
        const captureResult = await execCommand(
          "/usr/sbin/screencapture",
          ["-x", "-t", ext, "-R", `${x},${y},${w},${h}`, tmpFile],
          { timeout: 10000 }
        );
        if (captureResult.exitCode !== 0) {
          return { content: [{ type: "text", text: `Screenshot failed: ${captureResult.stderr}` }], isError: true };
        }
        const imageBuffer = await readFile(tmpFile);
        const base64String = imageBuffer.toString("base64");
        const mimeType = format === "png" ? "image/png" : "image/jpeg";
        const sizeKB = Math.round(imageBuffer.length / 1024);
        return {
          content: [
            { type: "image", data: base64String, mimeType },
            { type: "text", text: `Element "${selector}" screenshot (${sizeKB}KB ${ext}) at screen (${x},${y}) ${w}x${h}${result.text ? ` — "${result.text.slice(0, 60)}"` : ""}${result.total ? ` (${result.total} matches — showing first)` : ""}` },
          ],
        };
      } finally {
        await unlink(tmpFile).catch(() => {});
      }
    }
  );
}
