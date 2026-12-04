// 用真的瀏覽器（手機尺寸）操作網站。
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, devices } from 'playwright';
import { tempDataDir, chromiumOptions } from './helpers.js';

const { cleanup } = tempDataDir();
const { createServer } = await import('../server.js');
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

test('首頁：倒數、進行中、最新更新都有內容', async () => {
  const { ctx, page } = await phone();
  await page.addInitScript(() => localStorage.setItem('xiangban-me', '魏辰安'));
  await page.goto(base);
  const cd = page.getByTestId('countdown');
  await cd.waitFor();
  const text = await cd.innerText();
  assert.match(text, /18\s*天後/, '12/4 到 12/22 是 18 天');
  assert.match(text, /新北社區第一場小活動/);
  assert.match(text, /已確定/, '狀態要有文字，不能只有顏色');
  assert.match(await page.getByTestId('ongoing').innerText(), /依二審意見收斂方向/);
  const ups = page.getByTestId('updates');
  assert.match(await ups.innerText(), /老五老基金會石岡日照中心/);
  assert.match(await ups.innerText(), /新北社區/);
  await ctx.close();
});

test('首頁：本週待辦可以直接勾選完成，而且會存起來', async () => {
  // 先新增一筆本週到期的待辦（週六 12/5）
  const res = await fetch(`${base}/api/data`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'save', col: 'todos', item: { title: '買湯圓食材', due: '2026-12-05', owner: '宋昀芹' } }) });
  const { item } = await res.json();
  const { ctx, page } = await phone();
  await page.addInitScript(() => localStorage.setItem('xiangban-me', '魏辰安'));
  await page.goto(base);
  const box = page.getByRole('checkbox', { name: '完成：買湯圓食材' });
  await box.check();
  await page.getByText('已完成 ✓').waitFor();
  const db = await (await fetch(`${base}/api/data`)).json();
  const saved = db.todos.find((t) => t.id === item.id);
  assert.equal(saved.status, '已完成');
  assert.equal(saved.updatedBy, '魏辰安', '記錄是誰改的');
  await ctx.close();
});

test('五個分頁都在，點了會切換', async () => {
  const { ctx, page } = await phone();
  await page.addInitScript(() => localStorage.setItem('xiangban-me', '魏辰安'));
  await page.goto(base);
  for (const name of ['時程', '動態', '待辦', '資料庫', '首頁']) {
    await page.getByRole('link', { name, exact: true }).click();
    await page.locator(`.tabs a[aria-current="page"]:text-is("${name}")`).waitFor();
  }
  await ctx.close();
});

test('手機上字夠大（≥16px）、按鈕夠大（≥44px）', async () => {
  const { ctx, page } = await phone();
  await page.addInitScript(() => localStorage.setItem('xiangban-me', '魏辰安'));
  await page.goto(base);
  await page.getByTestId('countdown').waitFor();
  const small = await page.evaluate(() => [...document.querySelectorAll('main *, header *')]
    .filter((el) => el.childNodes.length && [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()))
    .filter((el) => parseFloat(getComputedStyle(el).fontSize) < 14.4) // 標籤與附註最小 0.85rem ≈ 14.45px
    .map((el) => el.textContent.trim().slice(0, 20)));
  assert.deepEqual(small, []);
  const body = await page.evaluate(() => parseFloat(getComputedStyle(document.querySelector('.update-text')).fontSize));
  assert.ok(body >= 16, `內文 ${body}px`);
  const tabs = await page.locator('.tabs a').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().height));
  assert.ok(tabs.every((h) => h >= 44), `分頁高度 ${tabs}`);
  const headerH = await page.locator('.bar').evaluate((e) => e.getBoundingClientRect().height);
  assert.ok(headerH < 60, `標題列只能一行（${headerH}px）`);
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
