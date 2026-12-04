// 大檔案從瀏覽器直接上傳到 Vercel Blob：這裡只負責發一張短期的「上傳許可」，檔案本身不經過這裡。
import { handleUpload } from '@vercel/blob/client';

export const MAX_UPLOAD_MB = 100;

export async function POST(request) {
  if (!process.env.BLOB_READ_WRITE_TOKEN) {
    return Response.json({ error: '還沒設定雲端儲存（BLOB_READ_WRITE_TOKEN）' }, { status: 503 });
  }
  try {
    const body = await request.json();
    const result = await handleUpload({
      body, request,
      onBeforeGenerateToken: async (pathname) => {
        if (!pathname.startsWith('files/') || pathname.includes('..')) throw new Error('檔名不正確');
        return { addRandomSuffix: true, maximumSizeInBytes: MAX_UPLOAD_MB * 1024 * 1024 };
      },
    });
    return Response.json(result);
  } catch (e) {
    return Response.json({ error: e.message }, { status: 400 });
  }
}
