// 每一種資料能存哪些欄位、哪些選項。前端也有一份同樣的選項（public/config.js）。
export const EVENT_TYPES = ['展覽', '審查', '專案', '活動', '其他'];
export const EVENT_STATUS = ['已完成', '已確定', '建議', '待確認', '推估'];
export const TASK_STATUS = ['未開始', '進行中', '已完成'];
export const TASK_LEVELS = ['緊急', '重要', '一般'];
export const TASK_KINDS = ['任務', '待決定'];
export const FILE_CATEGORIES = ['訪談', '合作單位', '簡報', '設計稿', '企劃書', '其他'];

const str = (max) => (v) => (v == null ? '' : String(v).slice(0, max).trim());
const date = (v) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : '');
const oneOf = (list, fallback) => (v) => (list.includes(v) ? v : fallback);
const bool = (v) => v === true;
const url = (v) => { const s = str(1000)(v); return /^https?:\/\/\S+$/i.test(s) ? s : ''; }; // 只收網址，避免 javascript: 之類
const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const attachment = (v) => {
  if (!v || typeof v !== 'object' || typeof v.pathname !== 'string' || !v.pathname.startsWith('files/')) return null;
  return { pathname: v.pathname.slice(0, 500), name: str(200)(v.name), size: num(v.size), contentType: str(100)(v.contentType) };
};

export const SCHEMAS = {
  events: {
    required: 'title',
    fields: {
      title: str(200), date: date, endDate: date, dateText: str(60),
      type: oneOf(EVENT_TYPES, '其他'), status: oneOf(EVENT_STATUS, '待確認'), note: str(1000),
    },
  },
  tasks: {
    required: 'title',
    fields: {
      title: str(300), note: str(2000), level: oneOf(TASK_LEVELS, '一般'), kind: oneOf(TASK_KINDS, '任務'),
      assignee: str(40), due: date, status: oneOf(TASK_STATUS, '未開始'),
      options: str(1000), result: str(1000), author: str(40),
    },
  },
  files: {
    required: 'title',
    fields: {
      title: str(200), category: oneOf(FILE_CATEGORIES, '其他'), link: url, attachment,
      note: str(1000), author: str(40),
    },
  },
  // 分工：每個人的負責範圍。title 存成員名字。
  profiles: {
    required: 'title',
    fields: { title: str(40), scope: str(2000) },
  },
  // 私訊
  messages: {
    required: 'text',
    message: '請輸入訊息',
    fields: { from: str(40), to: str(40), text: str(2000) },
  },
};

export const MAX_MESSAGES = 2000; // 私訊只保留最近 2000 則

export const COLLECTIONS = Object.keys(SCHEMAS);

/** 清理一筆資料：只留允許的欄位。缺必填欄位時丟出錯誤。 */
export function clean(col, input, existing = null) {
  const schema = SCHEMAS[col];
  if (!schema) throw new UserError('不認得的資料類型');
  const out = {};
  for (const [key, fn] of Object.entries(schema.fields)) {
    if (input && key in input) out[key] = fn(input[key]);
    else if (existing && key in existing) out[key] = existing[key];
    else out[key] = fn(undefined);
  }
  if (!out[schema.required]) throw new UserError(schema.message || '請填寫標題');
  return out;
}

export class UserError extends Error {}
