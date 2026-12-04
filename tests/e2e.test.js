// 用真的瀏覽器（手機尺寸）操作網站。
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, devices } from 'playwright';
import { tempDataDir, chromiumOptions } from './helpers.js';

const { cleanup } = tempDataDir();
const { createServer } = await import('../scripts/dev-server.js');
let server, base, browser;

before(async () => {
  server = createServer();
  await new Promise((r) => server.listen(0, r));
  base = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch(chromiumOptions());
});
after(async () => { await browser?.close(); server?.close(); cleanup(); });

const FIXED_NOW = new Date('2026-12-04T10:00:00+08:00'); // 資料截止日

async function phone() {
  const ctx = await browser.newContext({ ...devices['iPhone 13'], locale: 'zh-TW', timezoneId: 'Asia/Taipei' });
  const page = await ctx.newPage();
  await page.clock.setFixedTime(FIXED_NOW);
  return { ctx, page };
}

test('第一次進入要選名字，之後記住，可以換人', async () => {
  const { ctx, page } = await phone();
  await page.goto(base);
  const dlg = page.getByRole('dialog');
  await assert.doesNotReject(dlg.waitFor());
  // 還沒選之前按 Esc 關不掉
  await page.keyboard.press('Escape');
  assert.ok(await dlg.isVisible());
  await dlg.getByRole('button', { name: '劉巧文' }).click();
  await page.getByRole('button', { name: '切換身分' }).getByText('劉巧文').waitFor();
  // 重新整理後不會再問
  await page.reload();
  await page.getByRole('button', { name: '切換身分' }).getByText('劉巧文').waitFor();
  assert.equal(await dlg.isVisible(), false);
  // 換人
  await page.getByRole('button', { name: '切換身分' }).click();
  await dlg.getByRole('button', { name: '宋昀芹' }).click();
  await page.getByRole('button', { name: '切換身分' }).getByText('宋昀芹').waitFor();
  await page.reload();
  await page.getByRole('button', { name: '切換身分' }).getByText('宋昀芹').waitFor();
  await ctx.close();
});

async function as(name) {
  const { ctx, page } = await phone();
  await page.addInitScript((n) => localStorage.setItem('xiangban-me', n), name);
  await page.goto(base);
  return { ctx, page };
}
const getDb = async () => (await fetch(`${base}/api/data`)).json();

test('我的：顯示下一個日期，可以快速新增自己的待辦並勾選完成', async () => {
  const { ctx, page } = await as('魏辰安');
  const next = page.getByTestId('next-event');
  await next.waitFor();
  assert.match(await next.innerText(), /18[\s\S]*天後[\s\S]*新北社區第一場小活動/, '12/4 到 12/22 是 18 天');
  await page.getByLabel('新增一件我的待辦').fill('寫活動流程表');
  await page.getByRole('button', { name: '＋ 新增', exact: true }).click();
  const box = page.getByRole('checkbox', { name: '完成：寫活動流程表' });
  await box.waitFor();
  assert.match(await page.getByTestId('my-count').innerText(), /^1\s*件/);
  await box.check();
  await page.getByText('完成了！已通知大家').waitFor();
  await page.getByText('已完成（1）').waitFor();
  const db = await getDb();
  const t = db.tasks.find((x) => x.title === '寫活動流程表');
  assert.equal(t.assignee, '魏辰安');
  assert.equal(t.status, '已完成');
  assert.ok(db.activity.some((a) => a.type === 'task_done' && a.refId === t.id && a.actor === '魏辰安'), '完成會記錄成提醒');
  await ctx.close();
});

test('任務：未分配清單可以認領、分配給別人', async () => {
  const { ctx, page } = await as('劉巧文');
  await page.locator('.tabs').getByRole('link', { name: '任務', exact: true }).click();
  await page.getByRole('button', { name: /^沒人認領 11$/ }).waitFor();
  // 認領
  const card = page.locator('[data-task="seed-t1"]');
  await card.getByRole('button', { name: '我來做' }).click();
  await page.getByText('已認領，加到你的待辦了').waitFor();
  await page.getByRole('button', { name: /^沒人認領 10$/ }).waitFor();
  // 分配給宋昀芹
  await page.getByLabel('分配給：與老五老再談').selectOption('宋昀芹');
  await page.getByText('已分配給 宋昀芹').waitFor();
  const db = await getDb();
  assert.equal(db.tasks.find((x) => x.id === 'seed-t1').assignee, '劉巧文');
  assert.equal(db.tasks.find((x) => x.id === 'seed-t3').assignee, '宋昀芹');
  const assign = db.activity.find((a) => a.type === 'task_assign' && a.refId === 'seed-t3');
  assert.equal(assign.actor, '劉巧文'); assert.equal(assign.target, '宋昀芹');
  // 認領的任務出現在「我的」
  await page.locator('.tabs').getByRole('link', { name: '我的', exact: true }).click();
  await page.getByRole('checkbox', { name: '完成：確認 12/22 新北社區活動細節' }).waitFor();
  await ctx.close();
});

test('任務：新增時可以選分級，緊急的排最前面；可以編輯、刪除', async () => {
  const { ctx, page } = await as('宋昀芹');
  await page.goto(`${base}/#tasks`);
  await page.getByRole('button', { name: '＋ 新增任務' }).click();
  const dlg = page.getByRole('dialog');
  await dlg.getByLabel('標題').fill('訂 12/22 交通');
  await dlg.getByText('緊急', { exact: true }).click();
  await dlg.getByRole('button', { name: '儲存' }).click();
  await page.getByText('已新增').waitFor();
  const first = page.getByTestId('task-list').locator('li').first();
  assert.match(await first.innerText(), /訂 12\/22 交通/);
  assert.match(await first.getAttribute('class'), /bar-緊急/);
  assert.match(await first.locator('xpath=ancestor::section[1]').locator('h3').innerText(), /緊急/, '放在「緊急」欄');
  // 編輯
  await first.getByText('訂 12/22 交通').click();
  await dlg.getByLabel('標題').fill('訂 12/22 交通（租車）');
  await dlg.getByRole('button', { name: '儲存' }).click();
  await page.getByText('已儲存').waitFor();
  await page.getByText('訂 12/22 交通（租車）').waitFor();
  // 刪除
  page.once('dialog', (d) => d.accept());
  await page.getByText('訂 12/22 交通（租車）').click();
  await dlg.getByRole('button', { name: '刪除' }).click();
  await page.getByText('已刪除').waitFor();
  assert.ok(!(await getDb()).tasks.some((x) => x.title.startsWith('訂 12/22 交通')));
  await ctx.close();
});

test('五個分頁都在，點了會切換', async () => {
  const { ctx, page } = await as('魏辰安');
  for (const name of ['日程', '任務', '分工', '提醒', '我的']) {
    await page.locator('.tabs').getByRole('link', { name, exact: true }).click();
    await page.locator(`.tabs a[aria-current="page"]:has-text("${name}")`).waitFor();
  }
  await ctx.close();
});

test('手機上內文 16px、標籤至少 12px、按鈕夠大（≥44px）', async () => {
  const { ctx, page } = await phone();
  await page.addInitScript(() => localStorage.setItem('xiangban-me', '魏辰安'));
  await page.goto(`${base}/#tasks`);
  await page.getByTestId('task-list').waitFor();
  const small = await page.evaluate(() => [...document.querySelectorAll('main *, header *')]
    .filter((el) => el.childNodes.length && [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()))
    .filter((el) => parseFloat(getComputedStyle(el).fontSize) < 12) // 標籤與附註最小 0.75rem = 12px
    .map((el) => el.textContent.trim().slice(0, 20)));
  assert.deepEqual(small, []);
  const body = await page.evaluate(() => parseFloat(getComputedStyle(document.querySelector('.kc .t')).fontSize));
  assert.ok(body >= 16, `內文 ${body}px`);
  const big = await page.locator('.tabs a, .kc button, .kc select, .chips button').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().height));
  assert.ok(big.every((h) => h >= 44), `按鈕高度 ${big}`);
  const lines = await page.locator('.brand, .me').evaluateAll((els) => els.map((e) => {
    const r = document.createRange(); r.selectNodeContents(e);
    return new Set([...r.getClientRects()].map((x) => Math.round(x.top))).size;
  }));
  assert.ok(lines.every((n) => n === 1), `標題列只能一行（${lines}）`);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  assert.equal(overflow, false, '手機上不能左右滑');
  await ctx.close();
});

test('不讓搜尋引擎收錄：每頁 noindex、robots.txt、標頭', async () => {
  const res = await fetch(base);
  assert.match(res.headers.get('x-robots-tag'), /noindex/);
  assert.match(await res.text(), /<meta name="robots" content="noindex/);
  const robots = await fetch(`${base}/robots.txt`);
  assert.match(await robots.text(), /Disallow: \//);
  const apiRes = await fetch(`${base}/api/data`);
  assert.match(apiRes.headers.get('x-robots-tag'), /noindex/);
});

test('日程：有全部種子資料、可篩選、過去的變淡、可新增編輯刪除', async () => {
  const { ctx, page } = await as('劉巧文');
  await page.goto(`${base}/#schedule`);
  const list = page.getByTestId('event-list');
  await list.waitFor();
  // 過去的收在「已經過去的」裡，展開後全部 21 筆種子都看得到（加上前面測試新增的）
  await page.getByText(/已經過去的 \d+ 筆/).click();
  for (const title of ['校外展場地租借完成', '第二次審查會', '新一代設計展：正式撤展', '提醒：校外展詳細時間表約此時公告（展前一個月）']) {
    await list.getByText(title, { exact: true }).waitFor();
  }
  const past = list.locator('.ev-row', { hasText: '第一次審查會' });
  assert.ok(Number(await past.evaluate((e) => getComputedStyle(e).opacity)) < 0.6, '過去的日期變淡');
  const now = list.locator('.ev-row', { hasText: '依二審意見收斂方向' });
  assert.match(await now.innerText(), /進行中/);
  // 篩選：類型＝審查、狀態＝待確認 → 只剩第三次審查會
  await page.getByRole('button', { name: '審查', exact: true }).click();
  await page.getByRole('button', { name: '待確認', exact: true }).click();
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="event-list"] .ev-row').length === 1);
  assert.match(await list.innerText(), /第三次審查會/);
  await page.getByRole('button', { name: '類型：全部' }).click();
  await page.getByRole('button', { name: '狀態：全部' }).click();
  // 新增
  await page.getByRole('button', { name: '＋ 新增日程' }).click();
  const dlg = page.getByRole('dialog');
  await dlg.getByLabel('事項').fill('新北社區試煮湯圓');
  await dlg.getByLabel('日期', { exact: true }).fill('2026-12-18');
  await dlg.getByLabel('類型').selectOption('活動');
  await dlg.getByRole('button', { name: '儲存' }).click();
  await page.getByText('已新增').waitFor();
  const row = list.locator('.ev-row', { hasText: '新北社區試煮湯圓' });
  assert.match(await row.innerText(), /待確認/);
  // 結束日早於開始日會擋下
  await row.getByText('新北社區試煮湯圓').click();
  await dlg.getByLabel('結束日（選填）').fill('2026-12-10');
  await dlg.getByRole('button', { name: '儲存' }).click();
  await page.getByText('結束日不能早於開始日').waitFor();
  await dlg.getByLabel('結束日（選填）').fill('');
  await dlg.getByLabel('狀態').selectOption('已確定');
  await dlg.getByRole('button', { name: '儲存' }).click();
  await page.getByText('已儲存').waitFor();
  assert.match(await row.innerText(), /已確定/);
  // 刪除
  page.once('dialog', (d) => d.accept());
  await row.getByText('新北社區試煮湯圓').click();
  await dlg.getByRole('button', { name: '刪除' }).click();
  await page.getByText('已刪除').waitFor();
  const db = await getDb();
  assert.ok(!db.events.some((e) => e.title === '新北社區試煮湯圓'));
  assert.ok(db.activity.some((a) => a.type === 'event_new' && a.title === '新北社區試煮湯圓' && a.actor === '劉巧文'), '新增日程會留下提醒紀錄');
  await ctx.close();
});

test('提醒：別人的動作會跳出通知、紅點計數，提醒頁有動態和即將到來', async () => {
  const post = (body) => fetch(`${base}/api/data`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.json());
  // 一件今天截止、交給宋昀芹的任務（開網頁時要提醒一次）
  await post({ action: 'save', col: 'tasks', item: { title: '交場勘照片', assignee: '宋昀芹', due: '2026-12-04', updatedBy: '宋昀芹', author: '宋昀芹' } });

  const ctx = await browser.newContext({ ...devices['iPhone 13'], locale: 'zh-TW', timezoneId: 'Asia/Taipei' });
  const page = await ctx.newPage();
  await page.clock.install({ time: FIXED_NOW });
  await page.addInitScript(() => localStorage.setItem('xiangban-me', '宋昀芹'));
  await page.goto(base);
  const pop = page.locator('#pop');
  await pop.getByText('今天截止').waitFor();
  assert.match(await pop.innerText(), /交場勘照片/);
  assert.equal(await page.locator('#badge').isVisible(), false, '一開始沒有未讀');

  // 魏辰安在別的手機上：把一件任務交給宋昀芹、完成一件任務
  const db = await getDb();
  const t5 = db.tasks.find((x) => x.id === 'seed-t5');
  const t6 = db.tasks.find((x) => x.id === 'seed-t6');
  await post({ action: 'save', col: 'tasks', item: { ...t5, assignee: '宋昀芹', updatedBy: '魏辰安' } });
  const done = await post({ action: 'save', col: 'tasks', item: { ...t6, status: '已完成', updatedBy: '魏辰安' } });
  assert.equal(done.activity[0].type, 'task_done', '存檔時回傳新的動態');

  // 3 分鐘後自動檢查 → 跳出通知、紅點 2
  await page.clock.runFor(3 * 60 * 1000 + 1000);
  await pop.getByText(`把「${t5.title}」交給`).waitFor();
  assert.match(await pop.innerText(), new RegExp(`完成了「${t6.title.replace(/[()（）?？]/g, '.')}」`));
  await page.locator('#badge', { hasText: '2' }).waitFor();
  assert.equal(await page.locator('.tabs a[data-tab="alerts"]').getAttribute('aria-label'), '提醒，2 則新動態');

  // 提醒頁：新的兩則在最上面，紅點消失
  await page.locator('.tabs').getByRole('link', { name: /提醒/ }).click();
  const feed = page.getByTestId('feed');
  await feed.getByText('新的').waitFor();
  assert.equal(await feed.locator('.fd.new').count(), 2);
  assert.match(await feed.locator('.fd.new').first().innerText(), /辰安/);
  assert.equal(await page.locator('#badge').isVisible(), false);
  const up = page.getByTestId('upcoming');
  assert.match(await up.innerText(), /今天截止[\s\S]*交場勘照片[\s\S]*你負責/);

  // 點動態可以打開那件任務
  await feed.locator('.fd', { hasText: t5.title }).first().click();
  assert.equal(await page.locator('#form [name="title"]').inputValue(), t5.title);
  await page.keyboard.press('Escape');

  // 重新整理：同一天不會重複提醒，也沒有新的未讀
  await page.reload();
  await feed.waitFor();
  await page.clock.runFor(500);
  assert.equal(await pop.isVisible(), false);
  assert.equal(await page.locator('#badge').isVisible(), false);
  await ctx.close();
});

test('分工：負責範圍可編輯（預設待補），點頭貼可以私訊，對方會收到通知', async () => {
  const open = async (name) => {
    const ctx = await browser.newContext({ ...devices['iPhone 13'], locale: 'zh-TW', timezoneId: 'Asia/Taipei' });
    const page = await ctx.newPage();
    await page.clock.install({ time: FIXED_NOW });
    await page.addInitScript((n) => localStorage.setItem('xiangban-me', n), name);
    await page.goto(`${base}/#team`);
    await page.getByTestId(`member-${name}`).waitFor();
    return { ctx, page };
  };
  const a = await open('劉巧文');
  const b = await open('宋昀芹');

  // 三張卡、預設待補；編輯自己的負責範圍
  for (const m of ['魏辰安', '劉巧文', '宋昀芹']) assert.match(await a.page.getByTestId(`member-${m}`).innerText(), /負責範圍\s*待補/);
  await a.page.getByTestId('member-劉巧文').getByRole('button', { name: '編輯負責範圍' }).click();
  await a.page.locator('#form textarea[name="scope"]').fill('據點聯絡、活動流程');
  await a.page.locator('#form').getByRole('button', { name: '儲存' }).click();
  await a.page.getByTestId('member-劉巧文').getByText('據點聯絡、活動流程').waitFor();
  assert.equal(await a.page.getByTestId('member-劉巧文').getByRole('button', { name: '私訊' }).count(), 0, '自己不能私訊自己');

  // 巧文點昀芹的頭貼 → 私訊
  await a.page.getByTestId('member-宋昀芹').getByRole('button', { name: '私訊 宋昀芹' }).click();
  const chatA = a.page.locator('#chat');
  await chatA.getByText('還沒有訊息').waitFor();
  await chatA.getByRole('textbox', { name: '輸入訊息' }).fill('週六可以去場勘嗎？');
  await chatA.getByRole('button', { name: '送出' }).click();
  await chatA.locator('.bub.out', { hasText: '週六可以去場勘嗎？' }).waitFor();

  // 昀芹：3 分鐘內收到通知、分工紅點 1
  await b.page.clock.runFor(3 * 60 * 1000 + 1000);
  await b.page.locator('#pop').getByText('巧文 傳訊息給你：週六可以去場勘嗎？').waitFor();
  await b.page.locator('#badge-dm', { hasText: '1' }).waitFor();
  // 別人的負責範圍也看得到
  await b.page.getByTestId('member-劉巧文').getByText('據點聯絡、活動流程').waitFor();
  await b.page.getByTestId('member-劉巧文').getByRole('button', { name: '私訊 劉巧文，1 則未讀' }).click();
  const chatB = b.page.locator('#chat');
  await chatB.locator('.bub.in', { hasText: '週六可以去場勘嗎？' }).waitFor();
  assert.equal(await b.page.locator('#badge-dm').isVisible(), false, '看過就沒有紅點');
  await chatB.getByRole('textbox', { name: '輸入訊息' }).fill('可以！');
  await chatB.getByRole('button', { name: '送出' }).click();
  await chatB.locator('.bub.out', { hasText: '可以！' }).waitFor();

  // 巧文的對話視窗開著：30 秒內看到回覆，而且不會再跳通知
  await a.page.clock.runFor(31000);
  await chatA.locator('.bub.in', { hasText: '可以！' }).waitFor();
  assert.equal(await a.page.locator('#pop').isVisible(), false);

  const db = await getDb();
  assert.deepEqual(db.messages.map((m) => [m.from, m.to, m.text]), [['劉巧文', '宋昀芹', '週六可以去場勘嗎？'], ['宋昀芹', '劉巧文', '可以！']]);
  assert.equal(db.activity.filter((x) => x.refCol === 'messages').length, 0, '私訊不會出現在公開動態');
  await a.ctx.close(); await b.ctx.close();
});

test('資料庫：上傳 25MB 檔案、分類、下載、刪除；匯出 JSON 與 CSV', async () => {
  const { ctx, page } = await as('魏辰安');
  await page.getByRole('link', { name: '資料庫' }).click();
  await page.getByTestId('file-list').waitFor();
  // 種子：合作單位 2 筆
  await page.getByRole('button', { name: '合作單位 2' }).click();
  await page.getByTestId('file-list').getByText('老五老基金會石岡日照中心').waitFor();

  // 上傳 25MB（名稱自動帶入檔名）
  const big = Buffer.alloc(25 * 1024 * 1024, 7);
  await page.getByRole('button', { name: '＋ 上傳' }).click();
  const form = page.locator('#form');
  await form.locator('input[type=file]').setInputFiles({ name: '第一次訪談錄音.m4a', mimeType: 'audio/mp4', buffer: big });
  assert.equal(await form.getByLabel('名稱').inputValue(), '第一次訪談錄音');
  await form.getByLabel('分類').selectOption('訪談');
  await form.getByRole('button', { name: '上傳' }).click();
  await page.getByText('已上傳').waitFor();
  await page.getByRole('button', { name: '訪談 1' }).click();
  const row = page.getByTestId('file-list').locator('.fl', { hasText: '第一次訪談錄音' });
  assert.match(await row.innerText(), /25 MB/);

  // 下載：內容一樣大、會下載成原檔名
  const href = await row.getByRole('link', { name: '下載' }).getAttribute('href');
  const res = await fetch(base + href);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-disposition'), /attachment; filename\*=UTF-8''%E7%AC%AC/);
  assert.equal((await res.arrayBuffer()).byteLength, big.length);

  // 只貼連結也可以；沒有 https:// 會自動補上
  await page.getByRole('button', { name: '＋ 上傳' }).click();
  await form.getByLabel('名稱').fill('期中簡報');
  await form.getByLabel('分類').selectOption('簡報');
  await form.getByLabel(/貼上連結/).fill('www.canva.com/design/abc');
  await form.getByRole('button', { name: '上傳' }).click();
  await page.getByText('已上傳').waitFor();
  const db = await getDb();
  assert.equal(db.files.find((f) => f.title === '期中簡報').link, 'https://www.canva.com/design/abc');

  // 匯出
  await page.getByRole('button', { name: '全部 4' }).click();
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: '全部（JSON）' }).click()]);
  assert.equal(dl.suggestedFilename(), 'xiangban-backup-2026-12-04.json');
  const backup = JSON.parse(await (await import('node:fs/promises')).readFile(await dl.path(), 'utf8'));
  assert.ok(backup.events.length >= 21 && backup.tasks.length >= 11 && backup.files.length === 4);
  const [csv] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: '任務 CSV' }).click()]);
  const text = await (await import('node:fs/promises')).readFile(await csv.path(), 'utf8');
  assert.equal(csv.suggestedFilename(), 'xiangban-tasks-2026-12-04.csv');
  assert.ok(text.startsWith('﻿標題,種類,分級,負責人,截止日,狀態'), 'Excel 用的 BOM 和中文欄名');
  assert.match(text, /各項工作的負責人（分工表）/);

  // 刪除：檔案一起刪掉
  page.once('dialog', (d) => d.accept());
  await page.getByTestId('file-list').getByText('第一次訪談錄音').click();
  await form.getByRole('button', { name: '刪除' }).click();
  await page.getByText('已刪除').waitFor();
  assert.equal((await fetch(base + href)).status, 404);
  await ctx.close();
});

test('讀取失敗時顯示原因，選完名字也不會卡在「載入中」', async () => {
  const { ctx, page } = await phone();
  await page.route('**/api/data', (r) => r.fulfill({ status: 503, json: { error: '雲端儲存還沒設定好：測試' } }));
  await page.goto(base);
  await page.getByRole('dialog').getByRole('button', { name: '劉巧文' }).click();
  await page.getByText('雲端儲存還沒設定好：測試').waitFor();
  await page.getByRole('button', { name: '重新整理' }).waitFor();
  await ctx.close();
});

test('日程：不確定的日期改成「已確定」後，顯示真正的日期', async () => {
  const { ctx, page } = await as('劉巧文');
  await page.goto(`${base}/#schedule`);
  const list = page.getByTestId('event-list');
  const row = list.locator('.ev-row', { hasText: '第三次審查會' });
  assert.equal(await row.locator('.db-s').count(), 1, '一開始是不確定的虛線框');
  await row.getByText('第三次審查會', { exact: true }).click();
  const form = page.locator('#form');
  await form.getByLabel('日期', { exact: true }).fill('2027-01-04');
  await form.getByLabel('結束日（選填）').fill('2027-01-04');
  await form.getByLabel('狀態').selectOption('已確定');
  await form.getByRole('button', { name: '儲存' }).click();
  await page.getByText('已儲存').waitFor();
  assert.equal(await row.locator('.db-s').count(), 0, '不再是虛線框');
  assert.equal(await row.locator('.db-n').innerText(), '4');
  assert.match(await row.locator('.db-w').innerText(), /星期一/);
  const e = (await getDb()).events.find((x) => x.title === '第三次審查會');
  assert.deepEqual([e.date, e.endDate, e.dateText, e.status], ['2027-01-04', '', '', '已確定']);
  await ctx.close();
});
