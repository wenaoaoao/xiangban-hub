// 用假的 Vercel Blob 模擬雲端：讀到的 ETag 格式和寫入要的不同時，也要能存檔，而且不會蓋掉別人的修改。
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

class BlobPreconditionFailedError extends Error {}
let content = null; let version = 0; let lastModified = 0; let puts = 0;
const fake = (weakTag) => ({
  BlobPreconditionFailedError,
  async get() {
    if (content === null) return null;
    return { statusCode: 200, stream: new Response(content).body,
      blob: { etag: weakTag ? `W/"v${version}"` : `"v${version}"`, uploadedAt: new Date(Math.floor(lastModified / 1000) * 1000) } };
  },
  async head() { return { etag: `"v${version}"`, size: Buffer.byteLength(content), uploadedAt: new Date(lastModified).toISOString() }; },
  async put(_p, body, opts) {
    puts++;
    if (content !== null && !opts.allowOverwrite) throw new Error('This blob already exists');
    if (opts.ifMatch && opts.ifMatch !== `"v${version}"`) throw new BlobPreconditionFailedError('precondition failed');
    content = body; version++; lastModified = Date.now();
    return { etag: `"v${version}"` };
  },
  async del() {},
});

let store, data;
before(async () => {
  process.env.BLOB_READ_WRITE_TOKEN = 'test-only-not-real';
  store = await import('../lib/store.js');
  data = await import('../api/data.js');
});
after(() => { delete process.env.BLOB_READ_WRITE_TOKEN; store.__setBlobForTest(null); });

const post = async (body) => {
  const res = await data.POST(new Request('http://x/api/data', { method: 'POST', body: JSON.stringify(body) }));
  return { status: res.status, body: await res.json() };
};

for (const weak of [true, false]) {
  test(`雲端存檔：ETag ${weak ? '是弱格式 W/"…"' : '格式一致'} 也能新增、刪除，同時存檔不會遺失`, async () => {
    content = null; version = 0; puts = 0;
    store.__setBlobForTest(fake(weak));
    const db = await (await data.GET()).json();
    assert.equal(db.mode, 'cloud');
    assert.equal(db.tasks.length, 11);

    const add = await post({ action: 'save', col: 'tasks', item: { title: '雲端新增' } });
    assert.equal(add.status, 200, JSON.stringify(add.body));
    const del = await post({ action: 'delete', col: 'tasks', id: add.body.item.id });
    assert.equal(del.status, 200, JSON.stringify(del.body));

    const results = await Promise.all(Array.from({ length: 6 }, (_, i) => post({ action: 'save', col: 'tasks', item: { title: `同時 ${i}` } })));
    assert.ok(results.every((r) => r.status === 200), JSON.stringify(results.map((r) => r.body)));
    const final = await (await data.GET()).json();
    assert.equal(final.tasks.filter((t) => t.title.startsWith('同時')).length, 6, '一筆都沒少');
    assert.equal(final.tasks.some((t) => t.title === '雲端新增'), false);
  });
}
