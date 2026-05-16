import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { textResult, errorResult } from "../../utils/exec.js";
import { afterAction, screenshotError } from "../../utils/capture.js";
import { runSafariJS, runSafariAndReturn, pollForElement, getCurrentPageUrl, getPageNav, waitForPageReady } from "./helpers.js";

export function registerSafariFormTools(server: McpServer) {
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
      return runSafariAndReturn(jsCode);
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
      if (waitUntil && !submit) {
        return errorResult("waitUntil requires submit:true — it waits for page load after form submission.");
      }
      // Validate each field has selector or label
      for (const f of fields) {
        if (!f.selector && !f.label) {
          return errorResult("Each field must have either 'selector' or 'label'");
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
          // Parallelize: diagnostic + getCurrentPageUrl (both independent reads)
          const [diagResult, pageUrl] = await Promise.all([runSafariJS(diagCode, 3000), getCurrentPageUrl()]);
          const missing = diagResult.exitCode === 0 ? diagResult.stdout.trim() : "unknown";
          return screenshotError(`Timeout (${timeout}ms): fields not found: ${missing}${pageUrl ? ` (on ${pageUrl})` : ""}`, screenshot);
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
          // For radio: if value doesn't match, search radio group for matching value
          return `(function(){var el=${findExpr};if(!el)throw new Error(${errMsg});var v=${valJson};if(v==="true"||v==="false"){el.checked=(v==="true");}else if(v===el.value){el.checked=true;}else if(el.type==="radio"&&el.name){var grp=document.querySelectorAll("input[type=radio][name="+JSON.stringify(el.name)+"]");var found=false;for(var i=0;i<grp.length;i++){if(grp[i].value===v){grp[i].checked=true;el=grp[i];found=true;break;}}if(!found){var avail=Array.from(grp).map(function(r){return r.value}).join(", ");throw new Error("Radio group "+JSON.stringify(el.name)+" has no value "+JSON.stringify(v)+". Available: "+avail);}}else{throw new Error("Value "+JSON.stringify(v)+" does not match element value "+JSON.stringify(el.value));}el.dispatchEvent(new Event('change',{bubbles:true}));_rp(el);})()`;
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
        // Parallelize: URL fetch + screenshot (independent)
        const [pageUrl, extra] = await Promise.all([getCurrentPageUrl(), afterAction(undefined, screenshot)]);
        return errorResult(`Fill failed: ${result.stderr}${pageUrl ? ` (on ${pageUrl})` : ""}`, ...extra);
      }
      const jsResult = result.stdout.trim();
      if (jsResult.startsWith("error:")) {
        // Parallelize: URL fetch + screenshot (independent)
        const [pageUrl, extra] = await Promise.all([getCurrentPageUrl(), afterAction(undefined, screenshot)]);
        return errorResult(`Fill error: ${jsResult.slice(6)}${pageUrl ? ` (on ${pageUrl})` : ""}`, ...extra);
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
      let readyInfo = "";
      if (submit && waitUntil) {
        readyInfo = await waitForPageReady(waitUntil, 150, prevUrl);
      }
      // Parallelize: getPageNav + afterAction (both read-only after page load)
      const [nav, extra] = await Promise.all([
        submit && waitUntil ? getPageNav() : Promise.resolve(null),
        afterAction(wait, screenshot),
      ]);
      if (nav) navInfo = `, navigatedTo: ${nav.url}, pageTitle: ${JSON.stringify(nav.title)}${nav.h1 ? `, pageH1: ${JSON.stringify(nav.h1)}` : ""}`;
      if (readyInfo) navInfo += ` ${readyInfo}`;
      const submitNote = submit ? " (submitted)" : "";
      const fieldDescs = fields.map((f, i) => {
        const key = f.selector || `[label: ${f.label}]`;
        const el = matched[i];
        return el ? `${key} → ${el}` : key;
      });
      return textResult(`Filled ${fields.length} field(s): ${fieldDescs.join(", ")}${submitNote}${navInfo}`, ...extra);
    }
  );
}
