import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { execCommand, textResult, errorResult } from "../../utils/exec.js";
import { afterAction } from "../../utils/capture.js";
import { runSafariJS } from "./helpers.js";

export function registerSafariPageSnapshotTools(server: McpServer) {
  server.registerTool(
    "get_page_info",
    {
      title: "Get Page Info",
      description:
        "Get the current Safari page's title, URL, ready state, h1, brief text preview, link count, form field count, and scroll position in one call. Lighter than page_snapshot — useful for quick page identification after navigation.",
      inputSchema: z.object({}),
    },
    async () => {
      const jsCode = `(function(){try{var o={title:document.title,url:location.href,readyState:document.readyState};var h1=document.querySelector("h1");if(h1)o.h1=(h1.innerText||h1.textContent||"").replace(/\\s+/g," ").trim().slice(0,80);o.links=document.querySelectorAll("a[href]").length;var ff=document.querySelectorAll("input:not([type=hidden]):not([type=submit]):not([type=button]):not([type=reset]):not([type=image]),textarea,select").length;if(ff)o.formFields=ff;var sh=document.documentElement.scrollHeight,vh=window.innerHeight;if(sh>vh+10){var sy=Math.round(window.scrollY);var mx=sh-vh;var _pos=mx<=0?"fits":sy<=0?"top":(sy+vh>=sh-1?"bottom":Math.round(sy/mx*100)+"%");var _tp2=vh>0?Math.ceil(sh/vh):1;if(_tp2>1){var _cp2=Math.min(Math.floor(sy/vh)+1,_tp2);o.scroll=_pos+" (page "+_cp2+"/"+_tp2+")"}else{o.scroll=_pos}}var _me=document.querySelector("main")||document.querySelector("article")||document.querySelector("[role='main']")||document.body;var _tp="";var _pp=_me.querySelectorAll("p");for(var _i=0;_i<_pp.length;_i++){var _t=(_pp[_i].innerText||"").trim();if(_t.length>=60){_tp=_t.slice(0,200);break}}if(!_tp){var _ss2=[];_me.querySelectorAll("script,style,noscript").forEach(function(s){_ss2.push({e:s,p:s.parentNode,n:s.nextSibling});s.remove()});_tp=(_me.innerText||"").replace(/[ \\t]+/g," ").replace(/\\n{3,}/g,"\\n\\n").trim().slice(0,200);_ss2.forEach(function(s){if(s.n)s.p.insertBefore(s.e,s.n);else s.p.appendChild(s.e)})}if(_tp){var _ls=_tp.lastIndexOf(" ");if(_ls>160)_tp=_tp.slice(0,_ls);o.textPreview=_tp}return JSON.stringify(o)}catch(e){return JSON.stringify({error:e.message+" (on "+location.href+")"})}})()`;
      const jsResult = await runSafariJS(jsCode, 5000);

      if (jsResult.exitCode === 0) {
        try {
          const parsed = JSON.parse(jsResult.stdout.trim());
          if (parsed.error) return errorResult(parsed.error);
          return textResult(jsResult.stdout.trim());
        } catch { /* fall through */ }
      }

      // Fallback: single AppleScript for URL + title (combined to avoid 2 osascript calls)
      const fallbackScript = `tell application "Safari"\nset u to URL of current tab of window 1\nset t to name of current tab of window 1\nreturn u & (ASCII character 9) & t\nend tell`;
      const fallbackResult = await execCommand("/usr/bin/osascript", ["-e", fallbackScript], { timeout: 3000 });
      if (fallbackResult.exitCode === 0) {
        const dlm = "\t";
        const idx = fallbackResult.stdout.indexOf(dlm);
        const url = idx >= 0 ? fallbackResult.stdout.slice(0, idx) : fallbackResult.stdout.trim();
        const title = idx >= 0 ? fallbackResult.stdout.slice(idx + 1).trim() : null;
        return textResult(JSON.stringify({ url, title: title || null, readyState: null }));
      }

      return errorResult(`Failed to get page info`);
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
      const jsCode = `(function(){try{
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
}catch(e){return JSON.stringify({error:e.message+" (on "+location.href+")"})}})()`;
      // Parallelize: JS snapshot + screenshot (JS doesn't modify DOM visually, screenshot is independent)
      const [result, extra] = await Promise.all([runSafariJS(jsCode), afterAction(undefined, screenshot)]);
      if (result.exitCode !== 0) {
        // Fallback to AppleScript for basic info
        const urlScript = `tell application "Safari" to get URL of current tab of window 1`;
        const urlResult = await execCommand("/usr/bin/osascript", ["-e", urlScript], { timeout: 3000 });
        return errorResult(JSON.stringify({ url: urlResult.stdout.trim(), title: null, error: result.stderr }));
      }
      const output = result.stdout.trim();
      try { const d = JSON.parse(output); if (d.error) return errorResult(d.error); } catch {}
      return textResult(output, ...extra);
    }
  );
}
