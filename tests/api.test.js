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
  assert.equal(db.decisions.length, 5);
  assert.equal(db.todos.length, 6);
  assert.equal(db.posts.length, 2);
  assert.equal(db.files.length, 0);
  assert.ok(db.todos.every((t) => t.owner === ''), '負責人先留空');
  const reminders = db.events.filter((e) => e.status === '推估').map((e) => e.date).sort();
  assert.deepEqual(reminders, ['2027-02-08', '2027-03-15', '2027-04-21']);
  // 再讀一次不會重複匯入
  assert.equal((await get()).events.length, 21);
});

test('新增：只有標題是必填', async () => {
  const bad = await post({ action: 'save', col: 'todos', item: { title: '   ' } });
  assert.equal(bad.status, 400);
  assert.match(bad.body.error, /標題/);
  const ok = await post({ action: 'save', col: 'todos', item: { title: '買湯圓', author: '劉巧文' } });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.item.status, '未開始');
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
  const { body } = await post({ action: 'save', col: 'decisions', item: { title: '要刪的問題' } });
  const del = await post({ action: 'delete', col: 'decisions', id: body.item.id });
  assert.equal(del.status, 200);
  assert.ok(!(await get()).decisions.some((d) => d.id === body.item.id));
});

test('三個人同時存檔，資料不會互相蓋掉', async () => {
  const before = (await get()).posts.length;
  await Promise.all(Array.from({ length: 15 }, (_, i) => post({ action: 'save', col: 'posts', item: { text: `同時貼文 ${i}` } })));
  assert.equal((await get()).posts.length, before + 15);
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
