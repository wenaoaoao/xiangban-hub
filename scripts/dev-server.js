// 本機開發用的小伺服器（Vercel 上不會用到）：npm run dev → http://localhost:3000
// 會照 vercel.json 加上同樣的標頭，並把 /api/* 交給 api/ 資料夾裡的函式。
import http from 'node:http';
import { promises as fs, readFileSync } from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { Readable } from 'node:stream';
import { saveLocalFile, guessType } from '../lib/store.js';

const root = path.join(path.dirname(new URL(import.meta.url).pathname), '..');
const pub = path.join(root, 'public');
const vercelHeaders = JSON.parse(readFileSync(path.join(root, 'vercel.json'), 'utf8')).headers[0].headers;
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8', '.svg': 'image/svg+xml', '.json': 'application/json', '.png': 'image/png', '.ico': 'image/x-icon' };

async function toRequest(req) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const body = chunks.length ? Buffer.concat(chunks) : undefined;
  return new Request(`http://${req.headers.host}${req.url}`, { method: req.method, headers: req.headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : body });
}

async function send(res, response) {
  res.statusCode = response.status;
  response.headers.forEach((v, k) => res.setHeader(k, v));
  if (!response.body) return res.end();
  Readable.fromWeb(response.body).pipe(res);
}

export function createServer() {
  return http.createServer(async (req, res) => {
    for (const h of vercelHeaders) res.setHeader(h.key, h.value);
    try {
      const url = new URL(req.url, 'http://x');
      // 本機模擬上傳（雲端改用瀏覽器直接上傳到 Vercel Blob）
      if (url.pathname === '/__local/upload' && req.method === 'POST') {
        const name = (url.searchParams.get('name') || 'file').replace(/[\\/]/g, '_');
        const pathname = `files/${crypto.randomUUID().slice(0, 8)}-${name}`;
        const chunks = [];
        for await (const c of req) chunks.push(c);
        await saveLocalFile(pathname, Buffer.concat(chunks));
        res.setHeader('content-type', 'application/json');
        return res.end(JSON.stringify({ pathname, contentType: guessType(name) }));
      }
      if (url.pathname.startsWith('/api/')) {
        const name = url.pathname.slice(5).replace(/[^a-z-]/g, '');
        const mod = await import(path.join(root, 'api', `${name}.js`)).catch(() => null);
        const fn = mod?.[req.method];
        if (!fn) { res.statusCode = 404; return res.end('not found'); }
        return send(res, await fn(await toRequest(req)));
      }
      let file = path.join(pub, path.normalize(url.pathname));
      if (!file.startsWith(pub)) { res.statusCode = 403; return res.end(); }
      if (url.pathname.endsWith('/')) file = path.join(file, 'index.html');
      const data = await fs.readFile(file).catch(() => null);
      if (!data) { res.statusCode = 404; return res.end('not found'); }
      res.setHeader('content-type', MIME[path.extname(file)] || 'application/octet-stream');
      res.end(data);
    } catch (e) {
      console.error(e);
      res.statusCode = 500; res.end('server error');
    }
  });
}

if (process.argv[1] === new URL(import.meta.url).pathname) {
  const port = Number(process.env.PORT || 3000);
  createServer().listen(port, () => console.log(`時間管理大師（本機）：http://localhost:${port}`));
}
