// GET /api/file?p=files/...        → 在瀏覽器打開（圖片、PDF、音檔）
// GET /api/file?p=files/...&dl=1   → 下載
import { getFile } from '../lib/store.js';

export async function GET(request) {
  const url = new URL(request.url);
  const p = url.searchParams.get('p') || '';
  if (!p.startsWith('files/') || p.includes('..')) return new Response('找不到檔案', { status: 404 });
  const f = await getFile(p);
  if (!f) return new Response('找不到檔案', { status: 404 });
  const name = url.searchParams.get('name') || p.split('/').pop();
  // 只有安全的格式能直接在瀏覽器打開；其他（例如網頁檔）一律下載，避免被當成網頁執行。
  const safeInline = /^(image\/(png|jpeg|gif|webp)|application\/pdf|audio\/|video\/)/.test(f.contentType || '');
  const disp = url.searchParams.get('dl') || !safeInline ? 'attachment' : 'inline';
  const headers = {
    'content-type': f.contentType || 'application/octet-stream',
    'content-disposition': `${disp}; filename*=UTF-8''${encodeURIComponent(name)}`,
    'x-content-type-options': 'nosniff',
    'cache-control': 'private, no-cache',
  };
  if (f.size) headers['content-length'] = String(f.size);
  return new Response(f.stream, { headers });
}
