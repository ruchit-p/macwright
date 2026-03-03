import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { execCommand, textResult, errorResult } from "../utils/exec.js";
import { pbcopyText } from "../utils/pbcopy.js";

export function registerClipboardTools(server: McpServer) {
  server.registerTool(
    "get_clipboard",
    {
      title: "Get Clipboard",
      description:
        "Read the current contents of the system clipboard. Supports plain text (default) and HTML formats.",
      inputSchema: z.object({
        format: z.enum(["text", "html", "image", "types", "files", "clear"]).optional().default("text")
          .describe("Clipboard format: 'text' (default) for plain text, 'html' for HTML content, 'image' for image data, 'types' to list all available clipboard types, 'files' to list file paths (when files are copied in Finder with Cmd+C), 'clear' to empty the clipboard."),
        maxLength: z.number().int().min(1).optional()
          .describe("Truncate text/html output to this many characters. Useful when clipboard may contain very large content. Shows total length and truncation note."),
      }),
    },
    async ({ format, maxLength }) => {
      if (maxLength !== undefined && (format === "clear" || format === "types" || format === "image" || format === "files")) {
        return errorResult(`maxLength only applies to text/html formats — '${format}' does not produce truncatable text output. Remove maxLength, or use format:'text' or format:'html'.`);
      }
      if (format === "clear") {
        const script = `ObjC.import('AppKit');$.NSPasteboard.generalPasteboard.clearContents;'cleared'`;
        await execCommand("/usr/bin/osascript", ["-l", "JavaScript", "-e", script], { timeout: 3000 });
        return textResult("Clipboard cleared");
      }
      if (format === "types") {
        const script = `ObjC.import('AppKit');var pb=$.NSPasteboard.generalPasteboard;var types=pb.types.js.map(t=>ObjC.unwrap(t));JSON.stringify(types)`;
        const result = await execCommand("/usr/bin/osascript", ["-l", "JavaScript", "-e", script], { timeout: 5000 });
        if (result.exitCode !== 0) return errorResult(`Failed to read clipboard types: ${result.stderr}`);
        let types: string[];
        try { types = JSON.parse(result.stdout.trim()); } catch { return errorResult(`Failed to parse clipboard types`); }
        return textResult(JSON.stringify({ types, count: types.length }));
      }
      if (format === "files") {
        // Read file URLs from clipboard (set by Finder Cmd+C or drag-and-drop)
        const script = `ObjC.import('AppKit');ObjC.import('Foundation');` +
          `var pb=$.NSPasteboard.generalPasteboard;` +
          `var types=pb.types.js.map(t=>ObjC.unwrap(t));` +
          `var hasFiles=types.some(t=>t==='public.file-url'||t==='NSFilenamesPboardType');` +
          `if(!hasFiles){JSON.stringify({files:[],count:0})}else{` +
          `var items=pb.readObjectsForClasses_options($.NSArray.arrayWithObject($.NSURL.class),$.NSDictionary.dictionary);` +
          `var files=[];` +
          `if(items&&items.count>0){for(var i=0;i<items.count;i++){var u=items.objectAtIndex(i);if(u.isFileURL){files.push(ObjC.unwrap(u.path));}}}` +
          `JSON.stringify({files,count:files.length})}`;
        const result = await execCommand("/usr/bin/osascript", ["-l", "JavaScript", "-e", script], { timeout: 5000 });
        if (result.exitCode !== 0) return errorResult(`Failed to read file clipboard: ${result.stderr}`);
        let parsed: { files: string[]; count: number };
        try { parsed = JSON.parse(result.stdout.trim()); } catch { return errorResult(`Failed to parse file clipboard data`); }
        if (parsed.count === 0) return textResult("No files on clipboard (clipboard contains text, image, or is empty)");
        return textResult(JSON.stringify(parsed));
      }
      if (format === "image") {
        // Use JXA + AppKit to read image from clipboard and encode as base64
        const script = `ObjC.import('AppKit');` +
          `var pb=$.NSPasteboard.generalPasteboard;` +
          `var types=pb.types.js.map(t=>ObjC.unwrap(t));` +
          `var imgType=types.find(t=>t==='public.png'||t==='public.tiff'||t==='com.apple.pict');` +
          `if(!imgType){JSON.stringify({error:'no image'})}else{` +
          `var data=pb.dataForType(imgType);` +
          `if(!data||data.length===0){JSON.stringify({error:'empty image'})}else{` +
          // Convert to PNG if TIFF
          `var img=$.NSImage.alloc.initWithData(data);` +
          `var tiff=img.TIFFRepresentation;` +
          `var rep=$.NSBitmapImageRep.imageRepWithData(tiff);` +
          `var png=rep.representationUsingTypeProperties($.NSBitmapImageFileTypePNG,$.NSDictionary.dictionary);` +
          `var b64=png.base64EncodedStringWithOptions(0);` +
          `JSON.stringify({base64:ObjC.unwrap(b64),size:png.length})}}`;
        const result = await execCommand("/usr/bin/osascript", ["-l", "JavaScript", "-e", script], { timeout: 10000 });
        if (result.exitCode !== 0) return errorResult(`Failed to read image clipboard: ${result.stderr}`);
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        let parsed: any;
        try { parsed = JSON.parse(result.stdout.trim()); } catch { return errorResult(`Failed to parse image clipboard data`); }
        if (parsed.error) return textResult(`No image on clipboard (${parsed.error})`);
        const sizeKB = Math.round(parsed.size / 1024);
        return textResult(`Clipboard image (${sizeKB}KB PNG)`, { type: "image" as const, data: parsed.base64, mimeType: "image/png" });
      }
      if (format === "html") {
        // Use AppleScript to get HTML clipboard data
        const script = `use framework "AppKit"
set pb to current application's NSPasteboard's generalPasteboard()
set htmlData to pb's dataForType:(current application's NSPasteboardTypeHTML)
if htmlData is missing value then return "NO_HTML"
set htmlStr to (current application's NSString's alloc()'s initWithData:htmlData encoding:(current application's NSUTF8StringEncoding)) as text
return htmlStr`;
        const result = await execCommand("/usr/bin/osascript", ["-e", script], { timeout: 5000 });
        if (result.exitCode !== 0) return errorResult(`Failed to read HTML clipboard: ${result.stderr}`);
        if (result.stdout.trim() === "NO_HTML") return textResult("No HTML content on clipboard");
        let htmlOut = result.stdout;
        if (maxLength && htmlOut.length > maxLength) {
          htmlOut = htmlOut.slice(0, maxLength) + `\n... (truncated, ${result.stdout.length} total chars)`;
        }
        return textResult(htmlOut);
      }
      const result = await execCommand("/usr/bin/pbpaste", []);
      if (result.exitCode !== 0) return errorResult(`Failed to read clipboard: ${result.stderr}`);
      let textOut = result.stdout;
      if (maxLength && textOut.length > maxLength) {
        textOut = textOut.slice(0, maxLength) + `\n... (truncated, ${result.stdout.length} total chars)`;
      }
      return textResult(textOut);
    }
  );

  server.registerTool(
    "set_clipboard",
    {
      title: "Set Clipboard",
      description:
        "Set the system clipboard contents. Supports plain text and HTML. When HTML is provided, both HTML and plain text are set so paste works in both rich and plain text editors.",
      inputSchema: z.object({
        text: z.string().optional().describe("Text to copy to the clipboard (plain text). Required unless 'file' or 'image' is provided."),
        html: z.string().optional().describe("HTML content to also set on clipboard. When pasting into rich text editors (Mail, Notes, Pages), the HTML formatting is preserved."),
        file: z.string().optional().describe("File path to copy to clipboard as a file reference. Finder and other apps can then paste the file. Shell ~ expansion is supported."),
        image: z.string().optional().describe("Image file path to copy image DATA to clipboard. The image is loaded and placed on the clipboard so it can be pasted into image editors, chat apps, etc. Supports PNG, JPEG, TIFF. Shell ~ expansion supported."),
      }),
    },
    async ({ text, html, file, image }) => {
      const modes = [text && "text", file && "file", image && "image"].filter(Boolean);
      if (modes.length > 1) {
        return errorResult(`Cannot combine ${modes.join(" and ")} — each sets the clipboard differently. Use only one.`);
      }
      if (html && !text) {
        return errorResult("html requires text — both are set on the clipboard together (rich + plain text).");
      }
      // Image data to clipboard
      if (image) {
        const script = `ObjC.import('AppKit');ObjC.import('Foundation');` +
          `var path=${JSON.stringify(image)};` +
          `if(path.startsWith('~'))path=ObjC.unwrap($.NSString.stringWithString(path).stringByExpandingTildeInPath);` +
          `var fm=$.NSFileManager.defaultManager;` +
          `if(!fm.fileExistsAtPath(path)){JSON.stringify({error:'File not found: '+path})}else{` +
          `var data=$.NSData.dataWithContentsOfFile(path);` +
          `var img=$.NSImage.alloc.initWithData(data);` +
          `if(!img){JSON.stringify({error:'Not a valid image: '+path})}else{` +
          `var pb=$.NSPasteboard.generalPasteboard;pb.clearContents();` +
          `pb.writeObjectsForPasteboardWriting($.NSArray.arrayWithObject(img));` +
          `var sz=img.size;JSON.stringify({ok:true,width:sz.width,height:sz.height})}}`;
        const result = await execCommand("/usr/bin/osascript", ["-l", "JavaScript", "-e", script], { timeout: 10000 });
        if (result.exitCode !== 0) return errorResult(`Failed to copy image: ${result.stderr}`);
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        let parsed: any;
        try { parsed = JSON.parse(result.stdout.trim()); } catch { return errorResult(`Failed to parse image copy result`); }
        if (parsed.error) return errorResult(parsed.error);
        return textResult(`Image copied to clipboard (${parsed.width}×${parsed.height})`);
      }
      if (file) {
        // Copy file reference to clipboard so Finder can paste it
        const script = `ObjC.import('AppKit');ObjC.import('Foundation');` +
          `var pb=$.NSPasteboard.generalPasteboard;pb.clearContents();` +
          `var path=${JSON.stringify(file)};` +
          `if(path.startsWith('~'))path=ObjC.unwrap($.NSString.stringWithString(path).stringByExpandingTildeInPath);` +
          `var url=$.NSURL.fileURLWithPath(path);` +
          `var fm=$.NSFileManager.defaultManager;` +
          `if(!fm.fileExistsAtPath(path)){JSON.stringify({error:'File not found: '+path})}else{` +
          `pb.writeObjectsForPasteboardWriting($.NSArray.arrayWithObject(url));` +
          `JSON.stringify({ok:true,path:ObjC.unwrap($.NSString.stringWithString(path))})}`;
        const result = await execCommand("/usr/bin/osascript", ["-l", "JavaScript", "-e", script], { timeout: 5000 });
        if (result.exitCode !== 0) return errorResult(`Failed to copy file: ${result.stderr}`);
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        let parsed: any;
        try { parsed = JSON.parse(result.stdout.trim()); } catch { return errorResult(`Failed to parse file copy result`); }
        if (parsed.error) return errorResult(parsed.error);
        return textResult(`File copied to clipboard: ${parsed.path}`);
      }
      if (!text) return errorResult("Either 'text', 'file', or 'image' is required");
      if (html) {
        // Use AppleScript to set both plain text and HTML on clipboard
        const script = `use framework "AppKit"
set pb to current application's NSPasteboard's generalPasteboard()
pb's clearContents()
pb's setString:${JSON.stringify(text)} forType:(current application's NSPasteboardTypeString)
set htmlData to (current application's NSString's stringWithString:${JSON.stringify(html)})'s dataUsingEncoding:(current application's NSUTF8StringEncoding)
pb's setData:htmlData forType:(current application's NSPasteboardTypeHTML)
return "OK"`;
        const result = await execCommand("/usr/bin/osascript", ["-e", script], { timeout: 5000 });
        if (result.exitCode !== 0) return errorResult(`Failed to set HTML clipboard: ${result.stderr}`);
        return textResult(`Clipboard set with HTML (${text.length} text chars, ${html.length} HTML chars)`);
      }
      const result = await pbcopyText(text);
      if (result.exitCode !== 0) return errorResult(`Failed to set clipboard: ${result.stderr}`);
      return textResult(`Clipboard set (${text.length} characters)`);
    }
  );
}
