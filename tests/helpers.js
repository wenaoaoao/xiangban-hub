import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

/** 每個測試檔用一個全新的暫存資料夾，不會動到真正的資料。 */
export function tempDataDir() {
  const dir = mkdtempSync(path.join(tmpdir(), 'xiangban-test-'));
  process.env.XB_DATA_DIR = dir;
  delete process.env.BLOB_READ_WRITE_TOKEN; // 測試一律用本機儲存
  return { dir, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

/** 有預裝的 Chromium 就用它，否則用 Playwright 自己的。 */
export function chromiumOptions() {
  const pre = '/opt/pw-browsers/chromium';
  return existsSync(pre) && !process.env.PW_USE_BUNDLED ? { executablePath: pre } : {};
}
