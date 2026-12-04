// GET  /api/data            → 全部資料
// POST /api/data {action:'save', col, item}   → 新增或修改一筆
// POST /api/data {action:'delete', col, id}   → 刪除一筆（附檔一起刪）
import crypto from 'node:crypto';
import { readAll, mutate, deleteFile, isCloud } from '../lib/store.js';
import { clean, COLLECTIONS, UserError, MAX_MESSAGES } from '../lib/schema.js';
import { describeChange, record } from '../lib/activity.js';

const json = (data, status = 200) => new Response(JSON.stringify(data), {
  status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
});

export async function GET() {
  try {
    const db = await readAll();
    return json({ events: [], tasks: [], files: [], profiles: [], messages: [], activity: [], ...db, mode: isCloud() ? 'cloud' : 'local' });
  } catch (e) {
    console.error(e);
    return json({ error: '讀取資料失敗，請稍後再試' }, 500);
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
      const saved = await mutate((db) => {
        db[col] ||= [];
        const now = new Date().toISOString();
        const updatedBy = String(input.updatedBy || '').slice(0, 40);
        const idx = input.id ? db[col].findIndex((x) => x.id === input.id) : -1;
        if (idx >= 0) {
          const before = db[col][idx];
          const item = { ...before, ...clean(col, input, before), updatedAt: now, updatedBy };
          db[col][idx] = item;
          return { item, activity: record(db, describeChange(col, before, item, updatedBy), now) };
        }
        const item = { id: crypto.randomUUID().slice(0, 12), ...clean(col, input), createdAt: now, updatedAt: now, updatedBy };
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
    return json({ error: '存檔失敗，請稍後再試' }, 500);
  }
}
