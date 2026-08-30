const http = require('http');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname);
const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript',
  '.cjs': 'application/javascript',
  '.wasm': 'application/wasm',
  '.data': 'application/octet-stream',
  '.onnx': 'application/octet-stream',
  '.txt': 'text/plain; charset=utf-8',
  '.wav': 'audio/wav',
  '.json': 'application/json',
};

http
  .createServer((req, res) => {
    const url = decodeURIComponent((req.url || '/').split('?')[0]);
    const p = path.join(root, url === '/' ? 'index.html' : url);
    fs.readFile(p, (err, buf) => {
      if (err) {
        res.writeHead(404);
        res.end('not found: ' + url);
        return;
      }
      res.writeHead(200, {
        'Content-Type': types[path.extname(p).toLowerCase()] || 'application/octet-stream',
        'Cross-Origin-Opener-Policy': 'same-origin',
        'Cross-Origin-Embedder-Policy': 'require-corp',
      });
      res.end(buf);
    });
  })
  .listen(8123, () => {
    console.log('server on http://localhost:8123');
  });
