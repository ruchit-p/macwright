// Usage: node test-tool.cjs <tool_name> [json_args]
// Example: node test-tool.cjs get_screen_size
// Example: node test-tool.cjs click '{"x":100,"y":100}'

const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const toolName = process.argv[2];
const toolArgs = JSON.parse(process.argv[3] || '{}');

if (!toolName) {
  console.error('Usage: node test-tool.cjs <tool_name> [json_args]');
  process.exit(1);
}

const start = Date.now();
const child = spawn('node', ['dist/index.js'], {
  stdio: ['pipe', 'pipe', 'pipe'],
  cwd: __dirname,
});

let stdout = '';
let gotResult = false;

child.stdout.on('data', (data) => {
  stdout += data.toString();
  // Check if we got the tool call response (id:2)
  const lines = stdout.split('\n');
  for (const line of lines) {
    try {
      const j = JSON.parse(line);
      if (j.id === 2 && !gotResult) {
        gotResult = true;
        const elapsed = Date.now() - start;
        console.log(`Tool: ${toolName} | Time: ${elapsed}ms`);
        const content = j.result?.content || [];
        for (const c of content) {
          if (c.type === 'image') {
            const ext = c.mimeType === 'image/png' ? 'png' : 'jpg';
            const imgPath = path.join(__dirname, `last-screenshot.${ext}`);
            fs.writeFileSync(imgPath, Buffer.from(c.data, 'base64'));
            console.log(`  Image: ${c.mimeType}, ~${Math.round(c.data.length * 3 / 4 / 1024)}KB`);
            console.log(`  Saved: ${imgPath}`);
          } else if (c.type === 'text') {
            console.log(`  Text: ${c.text}`);
          }
        }
        if (j.result?.isError) console.log('  ERROR RESULT');
        // Kill child immediately after getting result
        child.kill();
      }
    } catch (e) { /* not JSON yet */ }
  }
});

child.stderr.on('data', (data) => { process.stderr.write(data); });

// Send initialize then tool call
child.stdin.write(JSON.stringify({
  jsonrpc: '2.0', id: 1, method: 'initialize',
  params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'test', version: '1.0' } }
}) + '\n');

child.stdin.write(JSON.stringify({
  jsonrpc: '2.0', id: 2, method: 'tools/call',
  params: { name: toolName, arguments: toolArgs }
}) + '\n');

// Safety timeout
setTimeout(() => {
  if (!gotResult) {
    console.log(`TIMEOUT after 30s`);
    child.kill();
  }
  process.exit(gotResult ? 0 : 1);
}, 30000);

child.on('close', () => {
  if (!gotResult) {
    console.log('Process closed without result');
  }
  process.exit(gotResult ? 0 : 1);
});
