// 每一種資料能存哪些欄位、哪些選項。前端也有一份同樣的選項（public/config.js）。
export const EVENT_TYPES = ['展覽', '審查', '專案', '活動', '其他'];
export const EVENT_STATUS = ['已完成', '已確定', '建議', '待確認', '推估'];
export const POST_TAGS = ['訪談', '合作單位', '展覽', '設計', '網站', '其他'];
export const TODO_STATUS = ['未開始', '進行中', '已完成'];
export const FILE_CATEGORIES = ['訪談', '合作單位', '簡報', '設計稿', '企劃書', '其他'];

const str = (max) => (v) => (v == null ? '' : String(v).slice(0, max).trim());
const date = (v) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : '');
const oneOf = (list, fallback) => (v) => (list.includes(v) ? v : fallback);
const bool = (v) => v === true;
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
  posts: {
    required: 'text',
    fields: { text: str(5000), tag: oneOf(POST_TAGS, '其他'), link: str(1000), attachment, author: str(40) },
  },
  todos: {
    required: 'title',
    fields: { title: str(300), owner: str(40), due: date, status: oneOf(TODO_STATUS, '未開始'), note: str(1000), author: str(40) },
  },
  decisions: {
    required: 'title',
    fields: { title: str(300), options: str(1000), result: str(1000), decided: bool, author: str(40) },
  },
  files: {
    required: 'title',
    fields: {
      title: str(200), category: oneOf(FILE_CATEGORIES, '其他'), link: str(1000), attachment,
      note: str(1000), author: str(40),
    },
  },
};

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
  if (!out[schema.required]) throw new UserError('請填寫標題');
  return out;
}

export class UserError extends Error {}
