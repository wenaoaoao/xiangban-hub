// 把 @vercel/blob 的瀏覽器上傳函式打包成一個檔案，放進 public/vendor。
// 只有升級 @vercel/blob 時才需要重跑：npm run vendor
import { build } from 'esbuild';
await build({
  stdin: { contents: "export { upload } from '@vercel/blob/client';", resolveDir: process.cwd(), loader: 'js' },
  bundle: true, format: 'esm', platform: 'browser', minify: true,
  outfile: 'public/vendor/blob-client.js',
});
console.log('ok: public/vendor/blob-client.js');
