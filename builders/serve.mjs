// Shows the site folder on this computer, for trying it out.   node serve.mjs [port]
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const site = path.join(path.dirname(fileURLToPath(import.meta.url)), 'site'), port = Number(process.argv[2] ?? 4060), kinds = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml' };
http.createServer((q, r) => { const name = path.basename(new URL(q.url, 'http://x').pathname) || 'index.html', kind = kinds[path.extname(name)]; if (!kind || !fs.existsSync(path.join(site, name))) { r.writeHead(404); return r.end(); } r.writeHead(200, { 'content-type': `${kind}; charset=utf-8`, 'cache-control': 'no-store' }); r.end(fs.readFileSync(path.join(site, name))); }).listen(port, '127.0.0.1', () => console.log(`Your site: http://localhost:${port}`));
