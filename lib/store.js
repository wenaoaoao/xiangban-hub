// 資料存放：
// - 雲端（Vercel 上，有 BLOB_READ_WRITE_TOKEN 時）：全部資料存在私人 Blob 的 db.json，
//   讀取時略過快取，寫入時用 ETag 比對，避免兩個人同時存檔互相覆蓋。
// - 本機（開發與測試）：存在 .data/ 資料夾。
import { promises as fs } from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { seedData } from './seed.js';

const DB_PATH = 'db.json';
export const isCloud = () => Boolean(process.env.BLOB_READ_WRITE_TOKEN);
const localDir = () => process.env.XB_DATA_DIR || path.join(process.cwd(), '.data');

class Conflict extends Error {}

// ---------- 雲端 ----------
// 測試時可以換成假的 Blob（模擬雲端的行為）
let blobImpl = null;
const blob = () => blobImpl || import('@vercel/blob');
export const __setBlobForTest = (impl) => { blobImpl = impl; };
// ETag 可能帶引號或 W/ 前綴（經過壓縮時），比對前先統一格式
const normTag = (t) => String(t || '').replace(/^W\//, '').replace(/"/g, '');

const cloud = {
  async read() {
    const { get } = await blob();
    // 要求不壓縮，避免拿到「弱」ETag
    const r = await get(DB_PATH, { access: 'private', useCache: false, headers: { 'accept-encoding': 'identity' } });
    if (!r || r.statusCode !== 200) return null;
    const text = await new Response(r.stream).text();
    return { db: JSON.parse(text), etag: { tag: r.blob.etag, size: Buffer.byteLength(text), at: +r.blob.uploadedAt } };
  },
  async write(db, etag) {
    const { put, head, BlobPreconditionFailedError } = await blob();
    const attempt = (ifMatch) => put(DB_PATH, JSON.stringify(db), {
      access: 'private', contentType: 'application/json', addRandomSuffix: false,
      allowOverwrite: Boolean(ifMatch), ...(ifMatch ? { ifMatch } : {}), cacheControlMaxAge: 60,
    });
    const isConflict = (e) => e instanceof BlobPreconditionFailedError || /already exists|precondition/i.test(e.message);
    try {
      await attempt(etag?.tag || null);
    } catch (e) {
      if (!isConflict(e) || !etag) throw isConflict(e) ? new Conflict() : e;
      // 讀到的 ETag 格式可能和寫入時要的不同：用 head() 取得正式的 ETag，
      // 確認雲端上的仍是我們讀到的那一版（ETag 相同，或大小與時間都相同），才用它再寫一次
      const h = await head(DB_PATH).catch(() => null);
      const same = h && (normTag(h.etag) === normTag(etag.tag)
        || (h.size === etag.size && Math.abs(+new Date(h.uploadedAt) - etag.at) < 1000));
      if (!same || h.etag === etag.tag) throw new Conflict();
      try { await attempt(h.etag); } catch (e2) { throw isConflict(e2) ? new Conflict() : e2; }
    }
  },
  async getFile(pathname) {
    const { get } = await blob();
    const r = await get(pathname, { access: 'private' });
    if (!r || r.statusCode !== 200) return null;
    return { stream: r.stream, contentType: r.blob.contentType, size: r.blob.size };
  },
  async deleteFile(pathname) {
    const { del } = await blob();
    await del(pathname);
  },
};

// ---------- 本機 ----------
let localLock = Promise.resolve();
const local = {
  file: () => path.join(localDir(), 'db.json'),
  async read() {
    try {
      const text = await fs.readFile(local.file(), 'utf8');
      return { db: JSON.parse(text), etag: crypto.createHash('md5').update(text).digest('hex') };
    } catch (e) {
      if (e.code === 'ENOENT') return null;
      throw e;
    }
  },
  async write(db, etag) {
    const run = async () => {
      const cur = await local.read();
      if ((cur?.etag || null) !== (etag || null)) throw new Conflict();
      await fs.mkdir(localDir(), { recursive: true });
      // 先寫到暫存檔再改名，讀的人才不會讀到寫到一半的檔案
      const tmp = `${local.file()}.${process.pid}.${Date.now()}.tmp`;
      await fs.writeFile(tmp, JSON.stringify(db, null, 1));
      await fs.rename(tmp, local.file());
    };
    const p = localLock.then(run, run);
    localLock = p.catch(() => {});
    return p;
  },
  filePath(pathname) {
    const p = path.join(localDir(), path.normalize(pathname));
    if (!p.startsWith(path.join(localDir(), 'files') + path.sep)) throw new Error('bad path');
    return p;
  },
  async saveFile(pathname, buffer) {
    const p = local.filePath(pathname);
    await fs.mkdir(path.dirname(p), { recursive: true });
    await fs.writeFile(p, buffer);
  },
  async getFile(pathname) {
    try {
      const buf = await fs.readFile(local.filePath(pathname));
      return { stream: buf, contentType: guessType(pathname), size: buf.length };
    } catch { return null; }
  },
  async deleteFile(pathname) {
    await fs.rm(local.filePath(pathname), { force: true });
  },
};

export class NotConfigured extends Error {}
// 在 Vercel 上卻沒有 Blob 金鑰：本機模式在雲端存不了檔（唯讀），直接說清楚
const backend = () => {
  if (isCloud()) return cloud;
  if (process.env.VERCEL) throw new NotConfigured('雲端儲存還沒設定好');
  return local;
};

/** 讀全部資料；第一次使用時自動匯入種子資料。 */
export async function readAll() {
  for (let i = 0; i < 5; i++) {
    const cur = await backend().read();
    if (cur) return cur.db;
    try { await backend().write(seedData(), null); } catch (e) { if (!(e instanceof Conflict)) throw e; }
  }
  throw new Error('無法建立資料');
}

/** 記錄本月大約用了幾次「雲端寫入」（Vercel Blob 免費方案每月 2,000 次），顯示在資料庫頁。 */
export const MONTHLY_WRITES = 2000;
function countWrites(db, n) {
  const month = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 7); // 台灣時間的年月
  if (db.usage?.month !== month) db.usage = { month, writes: 0 };
  db.usage.writes += n;
}

/** 修改資料：fn 拿到目前資料並直接修改，回傳值會傳回呼叫端。遇到同時寫入會自動重試。 */
export async function mutate(fn) {
  for (let i = 0; i < 8; i++) {
    let cur = await backend().read();
    if (!cur) { await readAll(); cur = await backend().read(); }
    const db = cur.db;
    const ctx = { extraOps: 0 };
    const result = await fn(db, ctx);
    countWrites(db, 1 + ctx.extraOps);
    try {
      await backend().write(db, cur.etag);
      return result;
    } catch (e) {
      if (!(e instanceof Conflict)) throw e;
      await new Promise((r) => setTimeout(r, 100 + Math.random() * 300));
    }
  }
  throw new Error('同時有太多人在存檔，請再試一次');
}

export const getFile = (p) => backend().getFile(p);
export const deleteFile = (p) => backend().deleteFile(p);
export const saveLocalFile = (p, buf) => local.saveFile(p, buf);

const TYPES = { pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp',
  mp3: 'audio/mpeg', m4a: 'audio/mp4', wav: 'audio/wav', mp4: 'video/mp4', txt: 'text/plain; charset=utf-8' };
export function guessType(name) {
  const ext = String(name).split('.').pop().toLowerCase();
  return TYPES[ext] || 'application/octet-stream';
}
