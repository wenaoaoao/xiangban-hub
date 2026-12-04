import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { tempDataDir } from './helpers.js';

const { cleanup } = tempDataDir();
after(cleanup);
const data = await import('../api/data.js');
const file = await import('../api/file.js');

const get = async () => (await data.GET()).json();
const post = async (body) => {
  const res = await data.POST(new Request('http://x/api/data', { method: 'POST', body: JSON.stringify(body) }));
  return { status: res.status, body: await res.json() };
};

test('第一次讀取會自動匯入種子資料', async () => {
  const db = await get();
  assert.equal(db.mode, 'local');
  assert.equal(db.events.length, 21, '18 筆時程＋3 筆提醒');
  assert.equal(db.tasks.filter((t) => t.kind === '任務').length, 6);
  assert.equal(db.tasks.filter((t) => t.kind === '待決定').length, 5);
  assert.ok(db.tasks.every((t) => t.assignee === ''), '負責人先留空');
  assert.ok(db.tasks.every((t) => t.level === '一般'), '分級先全部一般');
  assert.deepEqual(db.files.filter((f) => f.category === '合作單位').map((f) => f.title).sort(),
    ['老五老基金會石岡日照中心', '新竹縣新埔鎮新北社區'].sort());
  const reminders = db.events.filter((e) => e.status === '推估').map((e) => e.date).sort();
  assert.deepEqual(reminders, ['2027-02-08', '2027-03-15', '2027-04-21']);
  // 再讀一次不會重複匯入
  assert.equal((await get()).events.length, 21);
});

test('新增：只有標題是必填', async () => {
  const bad = await post({ action: 'save', col: 'tasks', item: { title: '   ' } });
  assert.equal(bad.status, 400);
  assert.match(bad.body.error, /標題/);
  const ok = await post({ action: 'save', col: 'tasks', item: { title: '買湯圓', author: '劉巧文' } });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.item.status, '未開始');
  assert.equal(ok.body.item.level, '一般');
  assert.equal(ok.body.item.assignee, '');
  assert.equal(ok.body.item.author, '劉巧文');
  assert.ok(ok.body.item.id && ok.body.item.createdAt);
});

test('修改只改到傳入的欄位，不認得的欄位與選項會被擋掉', async () => {
  const { body } = await post({ action: 'save', col: 'events', item: { title: '測試活動', date: '2027-01-15', type: '活動', status: '已確定', hacker: 'x' } });
  assert.equal(body.item.hacker, undefined);
  const edited = await post({ action: 'save', col: 'events', item: { id: body.item.id, status: '亂寫' , note: '改了備註' } });
  assert.equal(edited.body.item.title, '測試活動');
  assert.equal(edited.body.item.date, '2027-01-15');
  assert.equal(edited.body.item.status, '待確認', '不認得的狀態改成待確認');
  assert.equal(edited.body.item.note, '改了備註');
});

test('刪除', async () => {
  const { body } = await post({ action: 'save', col: 'tasks', item: { title: '要刪的問題', kind: '待決定' } });
  const del = await post({ action: 'delete', col: 'tasks', id: body.item.id });
  assert.equal(del.status, 200);
  assert.ok(!(await get()).tasks.some((d) => d.id === body.item.id));
});

test('三個人同時存檔，資料不會互相蓋掉', async () => {
  const before = (await get()).tasks.length;
  await Promise.all(Array.from({ length: 15 }, (_, i) => post({ action: 'save', col: 'tasks', item: { title: `同時新增 ${i}` } })));
  assert.equal((await get()).tasks.length, before + 15);
});

test('不認得的資料類型會被拒絕', async () => {
  assert.equal((await post({ action: 'save', col: 'users', item: { title: 'x' } })).status, 400);
});

test('檔案下載只能讀 files/ 底下，擋掉 ../ 路徑', async () => {
  for (const p of ['db.json', 'files/../db.json', '../etc/passwd']) {
    const res = await file.GET(new Request(`http://x/api/file?p=${encodeURIComponent(p)}`));
    assert.equal(res.status, 404, p);
  }
});

test('認領、分配、完成任務都會留下提醒紀錄', async () => {
  const { body } = await post({ action: 'save', col: 'tasks', item: { title: '借爐具', updatedBy: '魏辰安' } });
  const id = body.item.id;
  await post({ action: 'save', col: 'tasks', item: { id, assignee: '劉巧文', updatedBy: '劉巧文' } });   // 認領
  await post({ action: 'save', col: 'tasks', item: { id, assignee: '宋昀芹', updatedBy: '劉巧文' } });   // 分配給別人
  await post({ action: 'save', col: 'tasks', item: { id, status: '已完成', updatedBy: '宋昀芹' } });     // 完成
  await post({ action: 'save', col: 'tasks', item: { id, note: '只改說明', updatedBy: '宋昀芹' } });     // 不需提醒
  const acts = (await get()).activity.filter((a) => a.refId === id).map((a) => [a.type, a.actor, a.target]);
  assert.deepEqual(acts, [
    ['task_new', '魏辰安', ''],
    ['task_claim', '劉巧文', ''],
    ['task_assign', '劉巧文', '宋昀芹'],
    ['task_done', '宋昀芹', ''],
  ]);
});

test('新增日程也會留下提醒紀錄', async () => {
  const { body } = await post({ action: 'save', col: 'events', item: { title: '場勘', date: '2026-12-28', updatedBy: '宋昀芹' } });
  const a = (await get()).activity.find((x) => x.refId === body.item.id);
  assert.equal(a.type, 'event_new');
  assert.equal(a.actor, '宋昀芹');
});

test('私訊：要有內容，欄位會清理', async () => {
  const bad = await post({ action: 'save', col: 'messages', item: { from: '劉巧文', to: '宋昀芹', text: '  ' } });
  assert.equal(bad.status, 400);
  assert.equal(bad.body.error, '請輸入訊息');
  const ok = await post({ action: 'save', col: 'messages', item: { from: '劉巧文', to: '宋昀芹', text: '嗨', hack: 1 } });
  assert.equal(ok.body.item.text, '嗨');
  assert.equal(ok.body.item.hack, undefined);
  assert.deepEqual(ok.body.activity, []);
});

test('資料庫連結只收 http(s) 網址', async () => {
  const bad = await post({ action: 'save', col: 'files', item: { title: 'x', link: 'javascript:alert(1)' } });
  assert.equal(bad.body.item.link, '');
  const ok = await post({ action: 'save', col: 'files', item: { title: 'y', link: 'https://example.com/a' } });
  assert.equal(ok.body.item.link, 'https://example.com/a');
});

test('記錄本月雲端寫入次數（大檔上傳算多次）', async () => {
  const before = (await get()).usage?.writes || 0;
  await post({ action: 'save', col: 'tasks', item: { title: '算一次' } });
  await post({ action: 'save', col: 'files', item: { title: '大檔', attachment: { pathname: 'files/x.mp4', name: 'x.mp4', size: 25 * 1024 * 1024 } } });
  const db = await get();
  assert.match(db.usage.month, /^\d{4}-\d{2}$/);
  assert.equal(db.usage.writes - before, 1 + (1 + 4 + 2), '25MB 分 4 段：開始＋4 段＋結束，再加存檔一次');
});

test('在 Vercel 上沒設定 Blob：回傳清楚的設定說明（503）', async () => {
  process.env.VERCEL = '1';
  try {
    const res = await data.GET();
    assert.equal(res.status, 503);
    assert.match((await res.json()).error, /Storage 建立 Blob/);
  } finally { delete process.env.VERCEL; }
});
