// GET  /api/data            → 全部資料
// POST /api/data {action:'save', col, item}   → 新增或修改一筆
// POST /api/data {action:'delete', col, id}   → 刪除一筆（附檔一起刪）
import crypto from 'node:crypto';
import { readAll, mutate, deleteFile, isCloud, NotConfigured } from '../lib/store.js';
import { clean, COLLECTIONS, UserError, MAX_MESSAGES } from '../lib/schema.js';
import { describeChange, record } from '../lib/activity.js';

const SETUP_HINT = '雲端儲存還沒設定好：請到 Vercel 專案的 Storage 建立 Blob（選 Private、勾選 read-write token），再到 Deployments 按 Redeploy。';
// 出錯時附上簡短原因，方便排查（不含金鑰）
const fail = (e, msg) => (e instanceof NotConfigured
  ? json({ error: SETUP_HINT }, 503)
  : json({ error: msg, detail: `${e.name}: ${String(e.message).slice(0, 200)}` }, 500));

const json = (data, status = 200) => new Response(JSON.stringify(data), {
  status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
});

// 新上傳的檔案大約用掉幾次雲端寫入（大檔分段上傳：開始＋每段＋結束）
function uploadOps(before, after) {
  if (!after?.pathname || after.pathname === before?.pathname) return 0;
  const part = 8 * 1024 * 1024;
  return after.size > part ? Math.ceil(after.size / part) + 2 : 1;
}

export async function GET() {
  try {
    const db = await readAll();
    return json({ events: [], tasks: [], files: [], profiles: [], messages: [], activity: [], ...db, mode: isCloud() ? 'cloud' : 'local' });
  } catch (e) {
    console.error(e);
    return fail(e, '讀取資料失敗，請稍後再試');
  }
}

export async function POST(request) {
  let body;
  try { body = await request.json(); } catch { return json({ error: '格式錯誤' }, 400); }
  const { action, col } = body || {};
  if (!COLLECTIONS.includes(col)) return json({ error: '不認得的資料類型' }, 400);
  try {
    if (action === 'save') {
      const input = body.item || {};
      const saved = await mutate((db, ctx) => {
        db[col] ||= [];
        const now = new Date().toISOString();
        const updatedBy = String(input.updatedBy || '').slice(0, 40);
        const idx = input.id ? db[col].findIndex((x) => x.id === input.id) : -1;
        if (idx >= 0) {
          const before = db[col][idx];
          const item = { ...before, ...clean(col, input, before), updatedAt: now, updatedBy };
          ctx.extraOps = uploadOps(before.attachment, item.attachment);
          db[col][idx] = item;
          return { item, activity: record(db, describeChange(col, before, item, updatedBy), now) };
        }
        const item = { id: crypto.randomUUID().slice(0, 12), ...clean(col, input), createdAt: now, updatedAt: now, updatedBy };
        ctx.extraOps = uploadOps(null, item.attachment);
        db[col].push(item);
        if (col === 'messages' && db.messages.length > MAX_MESSAGES) db.messages.splice(0, db.messages.length - MAX_MESSAGES);
        return { item, activity: record(db, describeChange(col, null, item, updatedBy || item.author), now) };
      });
      return json(saved);
    }
    if (action === 'delete') {
      const removed = await mutate((db) => {
        const list = db[col] || [];
        const idx = list.findIndex((x) => x.id === body.id);
        return idx >= 0 ? list.splice(idx, 1)[0] : null;
      });
      if (removed?.attachment?.pathname) {
        try { await deleteFile(removed.attachment.pathname); } catch (e) { console.error('刪除檔案失敗', e); }
      }
      return json({ ok: true });
    }
    return json({ error: '不認得的動作' }, 400);
  } catch (e) {
    if (e instanceof UserError) return json({ error: e.message }, 400);
    console.error(e);
    return fail(e, '存檔失敗，請稍後再試');
  }
}
