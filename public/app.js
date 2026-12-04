import { MEMBERS, TASK_LEVELS, TASK_KINDS, EVENT_TYPES, EVENT_STATUS, FILE_CATEGORIES } from './config.js';

// ---------- 小工具 ----------
const $ = (s, el = document) => el.querySelector(s);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parse = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
export const today = () => ymd(new Date());
const daysBetween = (a, b) => Math.round((parse(b) - parse(a)) / 86400000);
const WEEK = '日一二三四五六';
function fmtDate(s, withYear) {
  if (!s) return '日期未定';
  const d = parse(s);
  const y = withYear || d.getFullYear() !== new Date().getFullYear() ? `${d.getFullYear()}/` : '';
  return `${y}${d.getMonth() + 1}/${d.getDate()}（${WEEK[d.getDay()]}）`;
}
// 「已確定／已完成」而且有日期：一律顯示真正的日期，不再用「不確定」的文字
const SURE = ['已確定', '已完成'];
const fuzzyText = (e) => (e.dateText && !(e.date && SURE.includes(e.status)) ? e.dateText : '');
function eventWhen(e) {
  if (fuzzyText(e)) return e.dateText;
  if (e.endDate && e.endDate !== e.date) return `${fmtDate(e.date)} – ${fmtDate(e.endDate).replace(/^\d{4}\//, '')}`;
  return fmtDate(e.date);
}
function timeAgo(iso) {
  const s = (Date.now() - new Date(iso)) / 1000;
  if (s < 60) return '剛剛';
  if (s < 3600) return `${Math.floor(s / 60)} 分鐘前`;
  if (s < 86400) return `${Math.floor(s / 3600)} 小時前`;
  if (s < 86400 * 7) return `${Math.floor(s / 86400)} 天前`;
  return fmtDate(ymd(new Date(iso)));
}
const chip = (status) => `<span class="chip s-${esc(status)}">${esc(status)}</span>`;
let toastTimer;
function toast(msg) {
  const el = $('#toast'); el.textContent = msg; el.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('show'), 2500);
}

// ---------- 我是誰 ----------
const ME_KEY = 'xiangban-me';
const getMe = () => localStorage.getItem(ME_KEY) || '';
function renderMe() {
  const me = getMe();
  $('#me-btn').innerHTML = me ? `${esc(me)} ▾` : '選擇我是誰';
}
function askWho() {
  const dlg = $('#who');
  $('#who-list').innerHTML = MEMBERS.map((m) => `<button type="button" aria-pressed="${m === getMe()}" data-name="${esc(m)}">${esc(m)}</button>`).join('');
  if (!dlg.open) dlg.showModal();
}
$('#who-list').addEventListener('click', (ev) => {
  const b = ev.target.closest('button[data-name]'); if (!b) return;
  localStorage.setItem(ME_KEY, b.dataset.name);
  $('#who').close(); renderMe();
  if (DB) { initSeen(); initDmSeen(); notify(); }
  render(); toast(`你好，${b.dataset.name}`);
});
// 還沒選人之前不能關掉視窗
$('#who').addEventListener('cancel', (ev) => { if (!getMe()) ev.preventDefault(); });
$('#me-btn').addEventListener('click', askWho);

// ---------- 資料 ----------
let DB = null;
async function api(method, body) {
  const res = await fetch('/api/data', { method, headers: body ? { 'content-type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || '連線失敗，請稍後再試'), { detail: data.detail || '' });
  return data;
}
let loadError = '';
async function load() { DB = await api('GET'); loadError = ''; }
async function remove(col, id) {
  await api('POST', { action: 'delete', col, id });
  DB[col] = DB[col].filter((x) => x.id !== id);
}
async function save(col, item) {
  const { item: saved, activity = [] } = await api('POST', { action: 'save', col, item: { ...item, author: item.id ? item.author : (item.author || getMe()), updatedBy: getMe() } });
  (DB.activity ||= []).push(...activity);
  const list = DB[col]; const i = list.findIndex((x) => x.id === saved.id);
  if (i >= 0) list[i] = saved; else list.push(saved);
  return saved;
}

// ---------- 任務共用 ----------
const LEVEL_ORDER = Object.fromEntries(TASK_LEVELS.map((l, i) => [l, i]));
const byPriority = (a, b) => (LEVEL_ORDER[a.level] - LEVEL_ORDER[b.level])
  || (a.due || '9999').localeCompare(b.due || '9999') || a.createdAt.localeCompare(b.createdAt);
// 分級：形狀＋文字（▲ 緊急、■ 重要、● 一般），不只靠顏色
const SHAPE = { 緊急: 'tri', 重要: 'sq', 一般: 'ci' };
const shape = (level, cls = '') => `<svg class="shape-i ${cls}" aria-hidden="true"><use href="#i-${SHAPE[level] || 'ci'}"/></svg>`;
const lv = (level) => `<span class="lv lv-${esc(level)}">${shape(level)}${esc(level)}</span>`;
const memberOptions = (selected, emptyLabel = '未分配') => [`<option value="">${emptyLabel}</option>`,
  ...MEMBERS.map((m) => `<option value="${esc(m)}" ${m === selected ? 'selected' : ''}>${esc(m)}</option>`)].join('');
const short = (name) => (name.length >= 3 ? name.slice(1) : name); // 魏辰安 → 辰安

function dueText(x) {
  if (!x.due) return '';
  const late = x.status !== '已完成' && x.due < today();
  return `<span class="${late ? 'overdue' : ''}">${late ? '已過期・' : '截止 '}${esc(fmtDate(x.due))}</span>`;
}

/** 「我的」清單中的一列 */
function taskRow(x) {
  const done = x.status === '已完成';
  return `<li class="row bar-${esc(x.level)} ${done ? 'done' : ''}" data-task="${esc(x.id)}">
    <input class="check" type="checkbox" data-done="${esc(x.id)}" ${done ? 'checked' : ''} aria-label="完成：${esc(x.title)}">
    <div class="body">
      <div class="t" data-edit="${esc(x.id)}" role="button" tabindex="0">${esc(x.title)}</div>
      ${x.kind === '待決定' || x.due ? `<div class="sub">${x.kind === '待決定' ? '<span>待決定</span>' : ''}${dueText(x)}</div>` : ''}
    </div>
    ${lv(x.level)}
  </li>`;
}

/** 「任務」看板中的一張卡 */
function taskCard(x) {
  const done = x.status === '已完成';
  const meta = [x.kind === '待決定' ? '<span>待決定</span>' : '', dueText(x),
    x.assignee ? `<span class="who">負責：${esc(x.assignee)}</span>` : ''].filter(Boolean).join('');
  return `<li class="kc bar-${esc(x.level)} ${done ? 'done' : ''}" data-task="${esc(x.id)}">
    <div class="kc-top">
      <input class="check" type="checkbox" data-done="${esc(x.id)}" ${done ? 'checked' : ''} aria-label="完成：${esc(x.title)}">
      <div class="body"><div class="t" data-edit="${esc(x.id)}" role="button" tabindex="0">${esc(x.title)}</div>
        ${meta ? `<div class="sub">${meta}</div>` : ''}</div>
    </div>
    ${done ? '' : `<div class="ac">
      ${x.assignee !== getMe() ? `<button class="pill dark" type="button" data-claim="${esc(x.id)}">我來做</button>` : ''}
      <select class="pill" data-assign="${esc(x.id)}" aria-label="分配給：${esc(x.title)}">${memberOptions(x.assignee, x.assignee ? '取消分配' : '交給…')}</select>
    </div>`}
  </li>`;
}

// ---------- 我的 ----------
function nextEvent(t) {
  return DB.events
    .filter((e) => e.date && e.date >= t && !fuzzyText(e) && e.status !== '已完成' && e.status !== '推估')
    .sort((a, b) => a.date.localeCompare(b.date))[0];
}
function viewMe() {
  const me = getMe();
  const t = today();
  const mine = DB.tasks.filter((x) => x.assignee === me);
  const open = mine.filter((x) => x.status !== '已完成').sort(byPriority);
  const done = mine.filter((x) => x.status === '已完成').sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const late = open.filter((x) => x.due && x.due < t).length;
  const unassigned = DB.tasks.filter((x) => !x.assignee && x.status !== '已完成').length;
  const load = MEMBERS.map((m) => [m, DB.tasks.filter((x) => x.assignee === m && x.status !== '已完成').length]);
  const maxLoad = Math.max(1, ...load.map(([, n]) => n));
  const ev = nextEvent(t);
  const d = ev && daysBetween(t, ev.date);
  return `
    <div class="bento">
      ${ev ? `<a class="tile t-red" href="#schedule" data-testid="next-event">
        <div><div class="k">下一個日期</div><div class="num">${d === 0 ? '今天' : `${d}<small>天後</small>`}</div></div>
        <div class="ev"><b>${esc(ev.title)}</b><span>${esc(fmtDate(ev.date))}</span></div>
        <svg class="deco" style="right:-34px;top:-40px" aria-hidden="true"><use href="#i-ci"/></svg></a>` : ''}
      <div class="tile t-yel"><div class="k">我的待辦</div><div class="num" data-testid="my-count">${open.length}<small>件</small></div>
        <div class="sub">${late ? `${late} 件已過期` : open.length ? '都還沒過期' : '目前沒有'}</div>
        <svg class="deco sq" aria-hidden="true"><use href="#i-sq"/></svg></div>
      <a class="tile t-blu" href="#tasks"><div class="k">沒人認領</div><div class="num">${unassigned}<small>件</small></div>
        <div class="sub">去任務頁認領 →</div>
        <svg class="deco tri" aria-hidden="true"><use href="#i-tri"/></svg></a>
      <div class="tile t-wht"><div class="k">大家手上的待辦</div>
        <div class="bars">${load.map(([m, n]) => `<div class="load"><span>${esc(short(m))}</span><i style="--w:${Math.round((n / maxLoad) * 100)}%"></i><b>${n}</b></div>`).join('')}</div></div>
    </div>
    <div class="sec"><h2>我的待辦</h2></div>
    <form class="quick" data-quick>
      <input type="text" name="title" placeholder="新增一件我的待辦" aria-label="新增一件我的待辦" maxlength="300">
      <button class="pill dark" type="submit">＋ 新增</button>
    </form>
    ${open.length ? `<ul class="list panel" data-testid="my-tasks">${open.map(taskRow).join('')}</ul>`
      : `<div class="panel empty" data-testid="my-tasks">沒有待辦。可以到 <a href="#tasks">任務</a> 認領一件。</div>`}
    ${done.length ? `<details class="done-box"><summary>已完成（${done.length}）</summary>
      <ul class="list panel">${done.map(taskRow).join('')}</ul></details>` : ''}`;
}

// ---------- 任務 ----------
let taskFilter = 'open-unassigned';
const FILTERS = [
  ['open-unassigned', '沒人認領', (x) => !x.assignee && x.status !== '已完成'],
  ['open-all', '全部', (x) => x.status !== '已完成'],
  ['done', '已完成', (x) => x.status === '已完成'],
];
function viewTasks() {
  const chips = FILTERS.map(([k, label, fn]) => `<button type="button" data-filter="${k}" aria-pressed="${k === taskFilter}">${label} <b>${DB.tasks.filter(fn).length}</b></button>`).join('');
  const [, , fn] = FILTERS.find(([k]) => k === taskFilter);
  const list = DB.tasks.filter(fn);
  let body;
  if (taskFilter === 'done') {
    const sorted = list.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    body = sorted.length ? `<ul class="list panel" data-testid="task-list">${sorted.map(taskRow).join('')}</ul>`
      : '<div class="panel empty" data-testid="task-list">還沒有完成的任務。</div>';
  } else {
    const cols = TASK_LEVELS.map((l) => {
      const items = list.filter((x) => x.level === l).sort(byPriority);
      return `<section class="col col-${l}" aria-label="${l}">
        <h3>${shape(l)}${l}<small>${items.length}</small></h3>
        ${items.length ? `<ul class="list">${items.map(taskCard).join('')}</ul>` : '<p class="col-empty">沒有</p>'}
      </section>`;
    }).join('');
    body = list.length ? `<div class="cols" data-testid="task-list">${cols}</div><p class="hint">← 左右滑動看其他分級</p>`
      : `<div class="panel empty" data-testid="task-list">${taskFilter === 'open-unassigned' ? '所有任務都有人認領了！' : '沒有任務。'}</div>`;
  }
  return `
    <div class="sec"><h2>全部任務</h2><button class="pill dark" type="button" data-new-task>＋ 新增任務</button></div>
    <div class="chips" role="group" aria-label="篩選">${chips}</div>
    ${body}`;
}

// ---------- 任務表單 ----------
function openTaskForm(task = null) {
  const x = task || { title: '', level: '一般', kind: '任務', assignee: '', due: '', note: '', options: '', result: '' };
  const dlg = $('#form');
  dlg.innerHTML = `
    <form method="dialog" data-col="tasks" data-id="${esc(x.id || '')}">
      <h2 id="form-title">${task ? '編輯任務' : '新增任務'}</h2>
      <label class="field"><span>標題 <em>必填</em></span><input type="text" name="title" value="${esc(x.title)}" maxlength="300" required></label>
      <fieldset class="lv-pick"><legend>分級</legend>
        ${TASK_LEVELS.map((l) => `<label class="lv lv-${l}"><input type="radio" name="level" value="${l}" ${l === x.level ? 'checked' : ''}>${shape(l)}${l}</label>`).join('')}
      </fieldset>
      <label class="field"><span>負責人</span><select name="assignee">${memberOptions(x.assignee)}</select></label>
      <label class="field"><span>截止日</span><input type="date" name="due" value="${esc(x.due)}"></label>
      <label class="field"><span>類型</span><select name="kind">${TASK_KINDS.map((k) => `<option ${k === x.kind ? 'selected' : ''}>${k}</option>`).join('')}</select></label>
      <label class="field"><span>說明</span><textarea name="note" maxlength="2000">${esc(x.note)}</textarea></label>
      <div data-decision ${x.kind === '待決定' ? '' : 'hidden'}>
        <label class="field"><span>選項</span><textarea name="options" maxlength="1000">${esc(x.options)}</textarea></label>
        <label class="field"><span>決定結果</span><textarea name="result" maxlength="1000">${esc(x.result)}</textarea></label>
      </div>
      <div class="form-acts">
        <button class="pill dark grow" type="submit" value="save">儲存</button>
        <button class="pill" type="button" data-close>取消</button>
        ${task ? '<button class="pill danger" type="button" data-delete>刪除</button>' : ''}
      </div>
    </form>`;
  dlg.showModal();
}
$('#form').addEventListener('change', (ev) => {
  if (ev.target.name === 'file') {
    const f = ev.target.files[0]; const t = ev.target.form.elements.title;
    if (f) $('.file-name', ev.target.form).textContent = `${f.name}・${fmtSize(f.size)}`;
    if (f && !t.value.trim()) t.value = f.name.replace(/\.[^.]+$/, '');
    if (f && f.size > MAX_MB * 1024 * 1024) toast(`檔案超過 ${MAX_MB} MB，請壓縮或改貼雲端連結`);
  }
  if (ev.target.name === 'kind') $('[data-decision]', $('#form')).hidden = ev.target.value !== '待決定';
});
$('#form').addEventListener('click', async (ev) => {
  if (ev.target.closest('[data-close]')) return $('#form').close();
  if (ev.target.closest('[data-delete]')) {
    const { col, id } = $('form', $('#form')).dataset;
    if (!confirm(col === 'files' ? '確定要刪除這筆資料嗎？上傳的檔案會一起刪除，無法復原。' : `確定要刪除這個${col === 'events' ? '日程' : '任務'}嗎？刪除後無法復原。`)) return;
    try { await remove(col, id); $('#form').close(); toast('已刪除'); render(); } catch (e) { toast(e.message); }
  }
});
$('#form').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const form = ev.target;
  if (form.dataset.col === 'files') return submitFileForm(form);
  const data = Object.fromEntries(new FormData(form));
  if (!data.title.trim()) return toast('請填寫標題');
  const { col, id } = form.dataset;
  const old = id ? DB[col].find((x) => x.id === id) : null;
  if (col === 'events' && data.endDate && data.date && data.endDate < data.date) return toast('結束日不能早於開始日');
  if (col === 'events' && data.date && SURE.includes(data.status)) {
    // 日期確定了：清掉「不確定」的文字；結束日和開始日同一天就不用存
    data.dateText = '';
    if (data.endDate === data.date) data.endDate = '';
  }
  if (col === 'events' && data.endDate && !data.date) return toast('有結束日的話，請也填開始日');
  const btn = $('[type=submit]', form); btn.disabled = true;
  try {
    await save(col, { ...(old || {}), ...data });
    $('#form').close(); toast(id || col === 'profiles' ? '已儲存' : '已新增'); render();
  } catch (e) { toast(e.message); btn.disabled = false; }
});

// ---------- 完整日程 ----------
let evType = '全部';
let evStatus = '全部';
const isPast = (e, t) => Boolean(e.date) && (e.endDate || e.date) < t;
const isNow = (e, t) => Boolean(e.date && e.endDate) && e.date <= t && e.endDate >= t;
const statusChip = (s) => `<span class="st st-${esc(s)}">${esc(s)}</span>`;

function dateBlock(e, withMonth = false) {
  if (!e.date) return '<div class="db"><span class="db-s">未定</span></div>';
  const d = parse(e.date);
  if (fuzzyText(e)) return `<div class="db"><span class="db-s">${esc(e.dateText.replace(/^\d{4}\//, '').replace(/^(\d+)\s+(?=\D)/, '$1 月')).replace(/^(\d+ ?月)(?=\S)/, '$1<br>')}</span></div>`;
  const end = e.endDate && e.endDate !== e.date ? parse(e.endDate) : null;
  const day = end ? `${d.getDate()}<i>–</i>${end.getMonth() === d.getMonth() ? end.getDate() : `${end.getMonth() + 1}/${end.getDate()}`}` : d.getDate();
  return `<div class="db"><span class="db-n ${end ? 'range' : ''}">${day}</span><span class="db-w">${withMonth ? `${d.getFullYear() !== parse(today()).getFullYear() ? `${d.getFullYear()}/` : ''}${d.getMonth() + 1} 月` : end ? '' : `星期${WEEK[d.getDay()]}`}</span></div>`;
}
function eventRow(e, t, withMonth = false) {
  const now = isNow(e, t);
  return `<li class="ev-row ${isPast(e, t) ? 'past' : ''} ${now ? 'now' : ''}" data-event="${esc(e.id)}">
    ${dateBlock(e, withMonth)}
    <div class="body">
      <div class="t" data-edit-event="${esc(e.id)}" role="button" tabindex="0">${esc(e.title)}</div>
      <div class="sub">${now ? '<span class="now-tag">進行中</span>' : ''}${statusChip(e.status)}<span class="ty">${esc(e.type)}</span></div>
      ${e.note ? `<div class="note">${esc(e.note)}</div>` : ''}
    </div>
  </li>`;
}
function viewSchedule() {
  const t = today();
  const match = (e) => (evType === '全部' || e.type === evType) && (evStatus === '全部' || e.status === evStatus);
  const list = DB.events.filter(match).sort((a, b) => (a.date || '9999').localeCompare(b.date || '9999') || a.title.localeCompare(b.title));
  const past = list.filter((e) => isPast(e, t));
  const rest = list.filter((e) => !isPast(e, t));
  const groups = [];
  for (const e of rest) {
    const key = e.date ? e.date.slice(0, 7) : 'none';
    let g = groups.find((x) => x.key === key);
    if (!g) groups.push((g = { key, items: [] }));
    g.items.push(e);
  }
  const monthTitle = (key) => {
    if (key === 'none') return '<h3 class="month">日期未定</h3>';
    const [y, m] = key.split('-').map(Number);
    return `<h3 class="month"><b>${m}</b>月<small>${y}</small></h3>`;
  };
  const chipRow = (label, all, cur, attr) => `<div class="chips scroll" role="group" aria-label="${label}">
    ${['全部', ...all].map((v) => `<button type="button" ${attr}="${v}" aria-pressed="${v === cur}">${v === '全部' ? `${label}：全部` : v}</button>`).join('')}</div>`;
  return `
    <div class="sec"><h2>完整日程</h2><button class="pill dark" type="button" data-new-event>＋ 新增日程</button></div>
    ${chipRow('類型', EVENT_TYPES, evType, 'data-ev-type')}
    ${chipRow('狀態', EVENT_STATUS, evStatus, 'data-ev-status')}
    <div data-testid="event-list">
    ${past.length ? `<details class="past-box"><summary>已經過去的 ${past.length} 筆</summary>
      <ul class="list panel">${past.map((e) => eventRow(e, t, true)).join('')}</ul></details>` : ''}
    <p class="today-line"><span>今天 ${esc(fmtDate(t))}</span></p>
    ${groups.length ? groups.map((g) => `${monthTitle(g.key)}<ul class="list panel">${g.items.map((e) => eventRow(e, t)).join('')}</ul>`).join('')
      : '<div class="panel empty">沒有符合的日程。</div>'}
    </div>`;
}

function openEventForm(ev = null) {
  const x = ev || { title: '', date: '', endDate: '', dateText: '', type: '活動', status: '待確認', note: '' };
  const opts = (list, cur) => list.map((v) => `<option ${v === cur ? 'selected' : ''}>${v}</option>`).join('');
  $('#form').innerHTML = `
    <form method="dialog" data-col="events" data-id="${esc(x.id || '')}">
      <h2 id="form-title">${ev ? '編輯日程' : '新增日程'}</h2>
      <label class="field"><span>事項 <em>必填</em></span><input type="text" name="title" value="${esc(x.title)}" maxlength="200" required></label>
      <div class="two">
        <label class="field"><span>日期</span><input type="date" name="date" value="${esc(x.date)}"></label>
        <label class="field"><span>結束日（選填）</span><input type="date" name="endDate" value="${esc(x.endDate)}"></label>
      </div>
      <label class="field"><span>日期還不確定？寫在這裡<small class="muted">（改成「已確定」後會自動清掉）</small></span><input type="text" name="dateText" value="${esc(x.dateText)}" maxlength="60" placeholder="例如：12 月下旬、2/20 或 2/21"></label>
      <div class="two">
        <label class="field"><span>類型</span><select name="type">${opts(EVENT_TYPES, x.type)}</select></label>
        <label class="field"><span>狀態</span><select name="status">${opts(EVENT_STATUS, x.status)}</select></label>
      </div>
      <label class="field"><span>備註</span><textarea name="note" maxlength="1000">${esc(x.note)}</textarea></label>
      <div class="form-acts">
        <button class="pill dark grow" type="submit">儲存</button>
        <button class="pill" type="button" data-close>取消</button>
        ${ev ? '<button class="pill danger" type="button" data-delete>刪除</button>' : ''}
      </div>
    </form>`;
  $('#form').showModal();
}


// ---------- 提醒 ----------
const POLL_MS = 3 * 60 * 1000; // 開著時每 3 分鐘查一次
const seenKey = () => `xiangban-seen:${getMe()}`;     // 看過提醒頁到哪一筆（伺服器時間）
const poppedKey = () => `xiangban-popped:${getMe()}`; // 跳出通知到哪一筆
const upKey = () => `xiangban-upcoming:${getMe()}`;   // 今天已提醒過的即將到來事項
const newestAt = () => (DB.activity || []).reduce((m, a) => (a.createdAt > m ? a.createdAt : m), '');
const fromOthers = (after) => (DB.activity || []).filter((a) => a.actor !== getMe() && a.createdAt > after);
const unreadCount = () => fromOthers(localStorage.getItem(seenKey()) || '').length;
const memberIdx = (name) => Math.max(0, MEMBERS.indexOf(name)) % 3;
const avatar = (name, cls = '') => `<span class="av av-${memberIdx(name)} ${cls}" aria-hidden="true">${esc(short(name || '？').slice(0, 1))}</span>`;
const you = (name) => (name === getMe() ? '你' : short(name || '有人'));

function initSeen() {
  // 第一次以某個身分開啟：從現在開始算，不把以前的全部跳出來
  const now = newestAt();
  if (localStorage.getItem(seenKey()) === null) localStorage.setItem(seenKey(), now);
  if (localStorage.getItem(poppedKey()) === null) localStorage.setItem(poppedKey(), now);
}

function describe(a) {
  const t = `「${esc(a.title)}」`;
  switch (a.type) {
    case 'task_new': return a.target && a.target !== a.actor ? `新增任務${t}，交給 <b>${esc(you(a.target))}</b>` : `新增了任務${t}`;
    case 'task_done': return `完成了${t}`;
    case 'task_claim': return `認領了${t}`;
    case 'task_assign': return `把${t}交給 <b>${esc(you(a.target))}</b>`;
    case 'task_unassign': return `把${t}放回任務池`;
    case 'event_new': return `新增了日程${t}`;
    default: return `更新了${t}`;
  }
}
const ICON = { task_done: '✓', task_claim: '▲', task_assign: '→', task_new: '＋', event_new: '●', task_unassign: '↩' };

/** 接下來 7 天：日程，以及還沒完成、快到期或已過期的任務 */
function upcoming(t = today()) {
  const out = [];
  for (const e of DB.events) {
    if (!e.date || e.status === '已完成') continue;
    const d = daysBetween(t, e.date);
    if ((d >= 0 && d <= 7) || isNow(e, t)) out.push({ kind: 'event', id: e.id, title: e.title, days: Math.max(d, 0), now: isNow(e, t), who: '', item: e });
  }
  for (const x of DB.tasks) {
    if (!x.due || x.status === '已完成') continue;
    const d = daysBetween(t, x.due);
    if (d <= 7) out.push({ kind: 'task', id: x.id, title: x.title, days: d, who: x.assignee, item: x });
  }
  return out.sort((a, b) => a.days - b.days);
}
function whenLabel(u) {
  if (u.now) return '進行中';
  if (u.days < 0) return `過期 ${-u.days} 天`;
  if (u.days === 0) return u.kind === 'task' ? '今天截止' : '今天';
  if (u.days === 1) return u.kind === 'task' ? '明天截止' : '明天';
  return `${u.days} 天後`;
}

function viewAlerts() {
  const t = today();
  const seen = localStorage.getItem(seenKey()) || '';
  const up = upcoming(t);
  const upHtml = up.length ? up.map((u) => `
    <li class="up ${u.days < 0 ? 'late' : ''} ${u.who === getMe() ? 'mine' : ''}" data-open="${u.kind}:${esc(u.id)}" tabindex="0">
      <span class="up-when">${whenLabel(u)}</span>
      <span class="body"><span class="t">${esc(u.title)}</span>
        <span class="sub">${u.kind === 'event' ? `日程・${esc(eventWhen(u.item))}` : `<span>任務・${u.who ? (u.who === getMe() ? '<b class="who">你負責</b>' : esc(u.who)) : '還沒人認領'}</span>`}</span></span>
    </li>`).join('') : '<li class="panel-empty">接下來 7 天沒有排定的事。</li>';

  const acts = [...(DB.activity || [])].sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1)).slice(0, 80);
  const groups = { 新的: [], 今天: [], 這週: [], 更早: [] };
  const now = Date.now();
  for (const a of acts) {
    const isNew = a.actor !== getMe() && a.createdAt > seen;
    const age = (now - new Date(a.createdAt)) / 86400000;
    groups[isNew ? '新的' : ymd(new Date(a.createdAt)) === t ? '今天' : age < 7 ? '這週' : '更早'].push({ ...a, isNew });
  }
  const feed = Object.entries(groups).filter(([, l]) => l.length).map(([name, l]) => `
    <h3 class="fd-h">${name}</h3>
    <ul class="list panel feed">${l.map((a) => `
      <li class="fd ${a.isNew ? 'new' : ''} ${a.target === getMe() ? 'to-me' : ''}" data-open="${a.refCol === 'events' ? 'event' : 'task'}:${esc(a.refId)}" tabindex="0">
        ${avatar(a.actor)}
        <span class="body"><span class="fd-t"><b>${esc(you(a.actor))}</b> ${describe(a)}</span>
          <span class="sub">${timeAgo(a.createdAt)}</span></span>
        <span class="fd-ic fd-${esc(a.type)}" aria-hidden="true">${ICON[a.type] || '•'}</span>
      </li>`).join('')}</ul>`).join('');

  // 打開提醒頁就算看過了
  localStorage.setItem(seenKey(), newestAt() > seen ? newestAt() : seen);
  setTimeout(updateBadge);
  return `
    <div class="sec"><h2>即將到來</h2><span class="muted small">7 天內</span></div>
    <ul class="list panel ups" data-testid="upcoming">${upHtml}</ul>
    <div class="sec"><h2>動態</h2></div>
    <div data-testid="feed">${feed || '<div class="panel empty">還沒有動態。有人新增、認領或完成任務時會出現在這裡。</div>'}</div>`;
}

function updateBadge() {
  const b = $('#badge'); if (!b || !DB || !getMe()) return;
  const n = location.hash === '#alerts' ? 0 : unreadCount();
  b.hidden = !n; b.textContent = n > 9 ? '9+' : String(n);
  $('.tabs a[data-tab="alerts"]').setAttribute('aria-label', n ? `提醒，${n} 則新動態` : '提醒');
  const d = unreadDm(); const bd = $('#badge-dm');
  bd.hidden = !d; bd.textContent = d > 9 ? '9+' : String(d);
  $('.tabs a[data-tab="team"]').setAttribute('aria-label', d ? `分工，${d} 則未讀私訊` : '分工');
}

/** 跳出通知：別人的新動態，以及今天、明天的事（每天每件只跳一次） */
function notify() {
  if (!DB || !getMe()) return;
  const msgs = [];
  const popped = localStorage.getItem(poppedKey()) || '';
  const dmPopped = localStorage.getItem(dmPoppedKey()) || '';
  const dms = (DB.messages || []).filter((m) => m.to === getMe() && m.from !== getMe() && m.createdAt > dmPopped && m.from !== chatWith);
  for (const m of [...dms].reverse()) msgs.push({ who: m.from, chat: m.from, html: `<b>${esc(short(m.from))}</b> 傳訊息給你：${esc(m.text.slice(0, 60))}` });
  const newestDm = (DB.messages || []).reduce((a, m) => (m.createdAt > a ? m.createdAt : a), '');
  if (newestDm > dmPopped) localStorage.setItem(dmPoppedKey(), newestDm);
  for (const a of fromOthers(popped).reverse()) msgs.push({ who: a.actor, html: `<b>${esc(you(a.actor))}</b> ${describe(a)}` });
  if (newestAt() > popped) localStorage.setItem(poppedKey(), newestAt());

  const t = today();
  let state; try { state = JSON.parse(localStorage.getItem(upKey())) || {}; } catch { state = {}; }
  if (state.day !== t) state = { day: t, ids: [] };
  for (const u of upcoming(t)) {
    const soon = u.kind === 'event' ? u.days <= 1 && !u.now : u.who === getMe() && u.days <= 1;
    if (!soon || state.ids.includes(u.id)) continue;
    state.ids.push(u.id);
    msgs.push({ who: '', html: `<b>${whenLabel(u)}</b>　${esc(u.title)}` });
  }
  localStorage.setItem(upKey(), JSON.stringify(state));
  if (msgs.length) showPop(msgs);
}

let popTimer;
function showPop(msgs) {
  const el = $('#pop');
  const shown = msgs.slice(0, 2);
  el.innerHTML = shown.map((m) => `<a class="pop-card" href="${m.chat ? '#team' : '#alerts'}" ${m.chat ? `data-chat="${esc(m.chat)}"` : ''}>${m.who ? avatar(m.who) : '<span class="av av-bell" aria-hidden="true">!</span>'}<span class="pop-t">${m.html}</span></a>`).join('')
    + (msgs.length > 2 ? `<a class="pop-card more" href="#alerts">還有 ${msgs.length - 2} 則 →</a>` : '');
  el.hidden = false;
  clearTimeout(popTimer); popTimer = setTimeout(() => { el.hidden = true; }, 7000);
}

$('#pop').addEventListener('click', (ev) => {
  $('#pop').hidden = true;
  const c = ev.target.closest('[data-chat]');
  if (c) { ev.preventDefault(); location.hash = '#team'; openChat(c.dataset.chat); }
});

let lastFetch = 0;
async function refresh(force = false) {
  if (!getMe() || (!force && performance.now() - lastFetch < 60000)) return;
  lastFetch = performance.now();
  try { await load(); } catch { return; } // 網路斷了就等下次
  afterLoad();
}
function afterLoad() {
  initSeen(); initDmSeen(); notify();
  if ($('#chat').open) renderChat();
  updateBadge();
  // 正在填表單、聊天或打字時不要重畫
  const busy = $('#form').open || $('#who').open || $('#chat').open || document.activeElement?.matches('input, textarea, select');
  if (!busy) render();
}
// 為了省雲端讀取次數：30 分鐘沒碰網頁就暫停自動檢查，一碰就恢復
const IDLE_MS = 30 * 60 * 1000;
let lastTouch = performance.now();
const isIdle = () => performance.now() - lastTouch > IDLE_MS;
for (const t of ['pointerdown', 'keydown', 'scroll']) {
  window.addEventListener(t, () => { const wasIdle = isIdle(); lastTouch = performance.now(); if (wasIdle) refresh(); }, { passive: true, capture: true });
}
setInterval(() => { if (document.visibilityState === 'visible' && !isIdle()) refresh(true); }, POLL_MS);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') refresh(); });
window.addEventListener('focus', () => refresh());


// ---------- 分工＋私訊 ----------
const profileOf = (name) => (DB.profiles || []).find((x) => x.title === name);
const dmKey = (other) => `xiangban-dm:${getMe()}:${other}`; // 和某人的對話看到哪一則
const dmPoppedKey = () => `xiangban-popped-dm:${getMe()}`;
const msgsWith = (other) => (DB.messages || []).filter((m) => (m.from === getMe() && m.to === other) || (m.from === other && m.to === getMe()))
  .sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1));
const unreadFrom = (other) => {
  const seen = localStorage.getItem(dmKey(other)) || '';
  return (DB.messages || []).filter((m) => m.from === other && m.to === getMe() && m.createdAt > seen).length;
};
const unreadDm = () => MEMBERS.filter((m) => m !== getMe()).reduce((n, m) => n + unreadFrom(m), 0);

function initDmSeen() {
  // 第一次以某個身分開啟：舊訊息不跳通知，但對話裡的未讀仍算
  if (localStorage.getItem(dmPoppedKey()) === null) {
    localStorage.setItem(dmPoppedKey(), (DB.messages || []).reduce((m, x) => (x.createdAt > m ? x.createdAt : m), ''));
  }
}

function viewTeam() {
  const me = getMe();
  const cards = MEMBERS.map((name) => {
    const mine = DB.tasks.filter((x) => x.assignee === name);
    const open = mine.filter((x) => x.status !== '已完成').sort(byPriority);
    const done = mine.length - open.length;
    const scope = profileOf(name)?.scope || '';
    const n = name === me ? 0 : unreadFrom(name);
    const head = name === me
      ? `${avatar(name, 'av-lg')}`
      : `<button class="av-btn" type="button" data-chat="${esc(name)}" aria-label="私訊 ${esc(name)}${n ? `，${n} 則未讀` : ''}">${avatar(name, 'av-lg')}${n ? `<b class="dot">${n > 9 ? '9+' : n}</b>` : ''}</button>`;
    return `<article class="mem" data-testid="member-${esc(name)}">
      <div class="mem-top">
        ${head}
        <div class="body"><h3>${esc(name)}${name === me ? '<small>（你）</small>' : ''}</h3>
          <span class="sub"><span>進行中 <b class="who">${open.length}</b></span><span>已完成 <b class="who">${done}</b></span></span></div>
        ${name === me ? '' : `<button class="pill dark" type="button" data-chat="${esc(name)}">私訊</button>`}
      </div>
      <div class="mem-scope">
        <div class="k">負責範圍</div>
        <p class="${scope ? '' : 'muted'}">${scope ? esc(scope).replace(/\n/g, '<br>') : '待補'}</p>
        <button class="link-btn" type="button" data-edit-scope="${esc(name)}">編輯負責範圍</button>
      </div>
      ${open.length ? `<ul class="mem-tasks">${open.slice(0, 3).map((x) => `<li data-edit="${esc(x.id)}" tabindex="0">${shape(x.level, `lv-c-${esc(x.level)}`)}<span>${esc(x.title)}</span></li>`).join('')}
        ${open.length > 3 ? `<li class="more">還有 ${open.length - 3} 件</li>` : ''}</ul>` : ''}
    </article>`;
  }).join('');
  return `<div class="sec"><h2>分工</h2><span class="muted small">點頭貼可以私訊</span></div><div class="mems">${cards}</div>`;
}

function openScopeForm(name) {
  const p = profileOf(name);
  const dlg = $('#form');
  dlg.innerHTML = `<form data-col="profiles" data-id="${esc(p?.id || '')}">
    <h2 id="form-title">${esc(name)} 的負責範圍</h2>
    <input type="hidden" name="title" value="${esc(name)}">
    <label class="field"><span>負責範圍</span><textarea name="scope" maxlength="2000" rows="6" placeholder="例如：據點聯絡、活動流程、簡報設計">${esc(p?.scope || '')}</textarea></label>
    <div class="form-acts"><button class="pill" type="button" data-close>取消</button><span class="grow"></span><button class="pill dark" type="submit">儲存</button></div>
  </form>`;
  dlg.showModal();
}

let chatWith = '';
function renderChat() {
  const list = msgsWith(chatWith);
  const log = $('#chat-log');
  const atBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 40;
  let lastDay = '';
  log.innerHTML = list.length ? list.map((m) => {
    const d = ymd(new Date(m.createdAt));
    const day = d !== lastDay ? `<div class="chat-day">${d === today() ? '今天' : fmtDate(d)}</div>` : '';
    lastDay = d;
    const time = new Date(m.createdAt).toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit', hour12: false });
    return `${day}<div class="bub ${m.from === getMe() ? 'out' : 'in'}"><p>${esc(m.text).replace(/\n/g, '<br>')}</p><time>${time}</time></div>`;
  }).join('') : `<p class="chat-empty">還沒有訊息。打聲招呼吧！</p>`;
  if (atBottom || !log.dataset.ready) log.scrollTop = log.scrollHeight;
  log.dataset.ready = '1';
  const newest = list.filter((m) => m.from === chatWith).reduce((a, m) => (m.createdAt > a ? m.createdAt : a), '');
  if (newest > (localStorage.getItem(dmKey(chatWith)) || '')) localStorage.setItem(dmKey(chatWith), newest);
  updateBadge();
}
function openChat(name) {
  chatWith = name;
  $('#chat-av').innerHTML = avatar(name);
  $('#chat-title').textContent = name;
  delete $('#chat-log').dataset.ready;
  renderChat();
  $('#chat').showModal();
  $('#chat-form').elements.text.focus();
  refresh(true);
}
$('#chat').addEventListener('click', (ev) => { if (ev.target.closest('[data-chat-close]')) $('#chat').close(); });
$('#chat').addEventListener('close', () => { chatWith = ''; render(); });
$('#chat-form').addEventListener('keydown', (ev) => {
  // 電腦上按 Enter 送出、Shift+Enter 換行；手機輸入法選字時不送出
  if (ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing && matchMedia('(pointer: fine)').matches) { ev.preventDefault(); $('#chat-form').requestSubmit(); }
});
$('#chat-form').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const box = ev.target.elements.text;
  const text = box.value.trim();
  if (!text) return;
  const btn = $('[type=submit]', ev.target); btn.disabled = true;
  try {
    await save('messages', { from: getMe(), to: chatWith, text });
    box.value = ''; renderChat(); $('#chat-log').scrollTop = $('#chat-log').scrollHeight;
  } catch (e) { toast(e.message); }
  btn.disabled = false; box.focus();
});
// 對話開著時，每 30 秒看一次有沒有新訊息
setInterval(() => { if ($('#chat').open && document.visibilityState === 'visible' && !isIdle()) refresh(true); }, 30000);

// ---------- 資料庫 ----------
const MAX_MB = 100; // 和 api/upload.js 一致
let fileCat = '全部';
const fmtSize = (n) => (!n ? '' : n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(n < 10 * 1024 * 1024 ? 1 : 0)} MB`);
const fileUrl = (a, dl) => `/api/file?p=${encodeURIComponent(a.pathname)}${dl ? `&dl=1&name=${encodeURIComponent(a.name || '')}` : ''}`;
const canPreview = (a) => /^(image\/(png|jpeg|gif|webp)|application\/pdf|audio\/|video\/)/.test(a?.contentType || '');
function kindOf(f) {
  const a = f.attachment; const t = a?.contentType || ''; const ext = (a?.name || '').split('.').pop().toLowerCase();
  if (!a) return f.link ? ['連結', 'k-link'] : ['筆記', 'k-note'];
  if (t === 'application/pdf') return ['PDF', 'k-pdf'];
  if (t.startsWith('image/') || ['heic', 'ai', 'psd', 'svg'].includes(ext)) return ['圖', 'k-img'];
  if (t.startsWith('audio/')) return ['音', 'k-av'];
  if (t.startsWith('video/') || ['mov'].includes(ext)) return ['影', 'k-av'];
  if (['ppt', 'pptx', 'key'].includes(ext)) return ['簡報', 'k-doc'];
  if (['doc', 'docx', 'pages', 'txt'].includes(ext)) return ['文件', 'k-doc'];
  if (['xls', 'xlsx', 'csv', 'numbers'].includes(ext)) return ['表格', 'k-doc'];
  if (['zip', 'rar', '7z'].includes(ext)) return ['壓縮', 'k-doc'];
  return [ext.toUpperCase().slice(0, 4) || '檔', 'k-doc'];
}

function viewFiles() {
  const all = [...(DB.files || [])].sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
  const count = (c) => (c === '全部' ? all.length : all.filter((f) => f.category === c).length);
  const list = fileCat === '全部' ? all : all.filter((f) => f.category === fileCat);
  const chips = ['全部', ...FILE_CATEGORIES].map((c) => `<button type="button" data-file-cat="${c}" aria-pressed="${c === fileCat}">${c} ${count(c)}</button>`).join('');
  const rows = list.map((f) => {
    const [k, cls] = kindOf(f);
    const a = f.attachment;
    const acts = [
      a ? `<a class="pill dark" href="${fileUrl(a, true)}" download>下載</a>` : '',
      a && canPreview(a) ? `<a class="pill" href="${fileUrl(a)}" target="_blank" rel="noopener">開啟</a>` : '',
      f.link ? `<a class="pill ${a ? '' : 'dark'}" href="${esc(f.link)}" target="_blank" rel="noopener noreferrer">開啟連結</a>` : '',
    ].join('');
    return `<li class="fl">
      <span class="kind ${cls}" aria-hidden="true">${esc(k)}</span>
      <div class="body">
        <div class="t" data-edit-file="${esc(f.id)}" tabindex="0" role="button">${esc(f.title)}</div>
        <div class="sub"><span>${esc(f.category)}</span>${a ? `<span>${esc(fmtSize(a.size))}</span>` : ''}${f.author ? `<span>${esc(short(f.author))}</span>` : ''}<span>${esc(fmtDate(ymd(new Date(f.updatedAt || f.createdAt))))}</span></div>
        ${f.note ? `<p class="fl-note">${esc(f.note).replace(/\n/g, '<br>')}</p>` : ''}
        ${acts ? `<div class="fl-acts">${acts}</div>` : ''}
      </div>
    </li>`;
  }).join('');
  return `
    <div class="sec"><h2>資料庫</h2><button class="pill dark" type="button" data-new-file>＋ 上傳</button></div>
    <div class="chips scroll" role="group" aria-label="分類">${chips}</div>
    ${list.length ? `<ul class="list panel" data-testid="file-list">${rows}</ul>` : `<div class="panel empty" data-testid="file-list">這個分類還沒有東西。</div>`}
    ${usagePanel()}
    <div class="sec"><h2>匯出全部資料</h2></div>
    <div class="panel export">
      <p>定期下載一份備份比較安心。JSON 是完整備份；CSV 可以用 Excel 或 Google 試算表打開。</p>
      <div class="ex-btns">
        <button class="pill dark" type="button" data-export="json">全部（JSON）</button>
        <button class="pill" type="button" data-export="events">日程 CSV</button>
        <button class="pill" type="button" data-export="tasks">任務 CSV</button>
        <button class="pill" type="button" data-export="files">資料庫清單 CSV</button>
        <button class="pill" type="button" data-export="messages">私訊 CSV</button>
      </div>
      <p class="muted small">上傳的檔案本身不在匯出檔裡，請在上面逐一下載。</p>
    </div>`;
}

function usagePanel() {
  if (DB.mode !== 'cloud') return '';
  const LIMIT = 2000;
  const month = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 7);
  const n = DB.usage?.month === month ? DB.usage.writes : 0;
  const pct = Math.min(100, Math.round((n / LIMIT) * 100));
  const warn = pct >= 80;
  return `<div class="sec"><h2>本月雲端用量</h2></div>
    <div class="panel usage ${warn ? 'warn' : ''}" data-testid="usage">
      <div class="load"><span>寫入</span><i style="--w:${pct}%"></i><b>${pct}%</b></div>
      <p class="small">約 ${n} ／ ${LIMIT} 次（免費方案每月上限）。每次存檔、傳私訊、上傳都算。
      ${warn ? '<b>快用完了：這個月請少傳私訊、改用 LINE，存檔前先想好再按。超過的話雲端會停用 30 天。</b>' : ''}</p>
    </div>`;
}

function openFileForm(f = null) {
  const x = f || { title: '', category: fileCat === '全部' ? '其他' : fileCat, link: '', note: '', attachment: null };
  const a = x.attachment;
  const dlg = $('#form');
  dlg.innerHTML = `<form data-col="files" data-id="${esc(x.id || '')}" novalidate>
    <h2 id="form-title">${f ? '編輯資料' : '上傳／新增資料'}</h2>
    <label class="field"><span>檔案${a ? '（選新檔案會取代舊的）' : ''}</span>
      ${a ? `<span class="cur-file">目前：${esc(a.name)}・${esc(fmtSize(a.size))}</span>` : ''}
      <span class="file-pick"><input type="file" name="file" class="file-in" aria-label="選擇檔案"><span class="pill dark" aria-hidden="true">選擇檔案</span><span class="file-name">${a ? '換一個檔案' : '還沒選檔案（最大 100 MB）'}</span></span></label>
    <label class="field"><span>名稱 <em>必填</em></span><input type="text" name="title" value="${esc(x.title)}" maxlength="200"></label>
    <label class="field"><span>分類</span><select name="category">${FILE_CATEGORIES.map((c) => `<option ${c === x.category ? 'selected' : ''}>${c}</option>`).join('')}</select></label>
    <label class="field"><span>或貼上連結（雲端硬碟、Canva…）</span><input type="text" name="link" inputmode="url" value="${esc(x.link)}" placeholder="https://"></label>
    <label class="field"><span>備註</span><textarea name="note" maxlength="1000">${esc(x.note)}</textarea></label>
    <div class="up-prog" hidden><progress max="100" value="0"></progress><span>上傳中 0%</span></div>
    <div class="form-acts">${f ? '<button class="pill danger" type="button" data-delete>刪除</button>' : ''}<span class="grow"></span>
      <button class="pill" type="button" data-close>取消</button><button class="pill dark" type="submit">${f ? '儲存' : '上傳'}</button></div>
  </form>`;
  dlg.showModal();
}

function uploadLocal(file, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `/__local/upload?name=${encodeURIComponent(file.name)}`);
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(Math.round((e.loaded / e.total) * 100));
    xhr.onload = () => (xhr.status === 200 ? resolve(JSON.parse(xhr.responseText)) : reject(new Error('上傳失敗')));
    xhr.onerror = () => reject(new Error('上傳失敗，請檢查網路'));
    xhr.send(file);
  });
}
async function uploadFile(file, onProgress) {
  if (DB.mode !== 'cloud') {
    const r = await uploadLocal(file, onProgress);
    return { pathname: r.pathname, contentType: r.contentType };
  }
  const { upload } = await import('./vendor/blob-client.js');
  const safe = file.name.replace(/[\\/?#%]/g, '_');
  const r = await upload(`files/${safe}`, file, {
    access: 'private', handleUploadUrl: '/api/upload', multipart: file.size > 8 * 1024 * 1024,
    onUploadProgress: (e) => onProgress(Math.round(e.percentage)),
  });
  return { pathname: r.pathname, contentType: r.contentType || file.type };
}

async function submitFileForm(form) {
  const data = Object.fromEntries(new FormData(form));
  const file = form.elements.file.files[0];
  const title = data.title.trim() || (file ? file.name.replace(/\.[^.]+$/, '') : '');
  if (!title) return toast('請填寫名稱，或選一個檔案');
  let link = data.link.trim();
  if (link && !/^https?:\/\//i.test(link)) link = `https://${link}`;
  if (file && file.size > MAX_MB * 1024 * 1024) return toast(`檔案超過 ${MAX_MB} MB，請壓縮或改貼雲端連結`);
  const { id } = form.dataset;
  const old = id ? DB.files.find((x) => x.id === id) : null;
  form.querySelectorAll('button, input, select, textarea').forEach((el) => { el.disabled = true; });
  const prog = $('.up-prog', form);
  try {
    let attachment = old?.attachment || null;
    if (file) {
      prog.hidden = false;
      const r = await uploadFile(file, (pct) => { $('progress', prog).value = pct; $('span', prog).textContent = `上傳中 ${pct}%`; });
      attachment = { pathname: r.pathname, name: file.name, size: file.size, contentType: r.contentType || file.type || '' };
    }
    await save('files', { ...(old || {}), title, category: data.category, link, note: data.note, attachment });
    $('#form').close(); toast(id ? '已儲存' : '已上傳'); render();
  } catch (e) {
    toast(e.message || '上傳失敗');
    form.querySelectorAll('button, input, select, textarea').forEach((el) => { el.disabled = false; });
    prog.hidden = true;
  }
}

// ---------- 匯出 ----------
const csvCell = (v) => { const t = v == null ? '' : String(v); return /[",\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
const CSV_COLS = {
  events: [['title', '事項'], ['date', '日期'], ['endDate', '結束日'], ['dateText', '日期說明'], ['type', '類型'], ['status', '狀態'], ['note', '備註']],
  tasks: [['title', '標題'], ['kind', '種類'], ['level', '分級'], ['assignee', '負責人'], ['due', '截止日'], ['status', '狀態'], ['note', '備註'], ['options', '選項'], ['result', '決定結果'], ['author', '新增者']],
  files: [['title', '名稱'], ['category', '分類'], ['link', '連結'], [(f) => f.attachment?.name || '', '檔名'], [(f) => fmtSize(f.attachment?.size), '大小'], ['note', '備註'], ['author', '新增者']],
  messages: [['createdAt', '時間'], ['from', '寄件人'], ['to', '收件人'], ['text', '內容']],
};
// 檔名用英文：有些瀏覽器會把中文檔名改成 download
const NAMES = { events: 'schedule', tasks: 'tasks', files: 'files', messages: 'messages' };
function downloadText(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function exportData(what) {
  const stamp = today();
  if (what === 'json') {
    const { mode, ...data } = DB;
    return downloadText(`xiangban-backup-${stamp}.json`, JSON.stringify({ exportedAt: new Date().toISOString(), ...data }, null, 2), 'application/json');
  }
  const cols = CSV_COLS[what];
  const rows = [cols.map(([, h]) => h), ...(DB[what] || []).map((x) => cols.map(([k]) => (typeof k === 'function' ? k(x) : x[k])))];
  // 開頭加 BOM，Excel 打開中文才不會亂碼
  downloadText(`xiangban-${NAMES[what]}-${stamp}.csv`, `﻿${rows.map((r) => r.map(csvCell).join(',')).join('\r\n')}`, 'text/csv;charset=utf-8');
}
// ---------- 分頁 ----------
const VIEWS = {
  me: viewMe,
  schedule: viewSchedule,
  tasks: viewTasks,
  team: viewTeam,
  files: viewFiles,
  alerts: viewAlerts,
};

function render() {
  const tab = location.hash.slice(1).split('?')[0];
  const name = VIEWS[tab] ? tab : 'me';
  document.querySelectorAll('.tabs a, .hd-link').forEach((a) => a.removeAttribute('aria-current'));
  $(`[data-tab="${name}"]`).setAttribute('aria-current', 'page');
  $('#view').innerHTML = DB && getMe() ? VIEWS[name]()
    : loadError ? `<div class="panel empty load-err"><p>${esc(loadError)}</p><button class="pill dark" type="button" onclick="location.reload()">重新整理</button></div>`
      : '<p class="loading">載入中…</p>';
  updateBadge();
}

// ---------- 操作 ----------
async function update(id, changes, msg) {
  const item = DB.tasks.find((x) => x.id === id);
  try { await save('tasks', { ...item, ...changes }); toast(msg); } catch (e) { toast(e.message); }
  render();
}
$('#view').addEventListener('change', (ev) => {
  const box = ev.target.closest('[data-done]');
  if (box) { box.disabled = true; return update(box.dataset.done, { status: box.checked ? '已完成' : '未開始' }, box.checked ? '完成了！已通知大家 ✓' : '已改回未完成'); }
  const sel = ev.target.closest('[data-assign]');
  if (sel) { sel.disabled = true; return update(sel.dataset.assign, { assignee: sel.value }, sel.value ? `已分配給 ${sel.value}` : '已取消分配'); }
});
$('#view').addEventListener('click', (ev) => {
  const claim = ev.target.closest('[data-claim]');
  if (claim) { claim.disabled = true; return update(claim.dataset.claim, { assignee: getMe() }, '已認領，加到你的待辦了'); }
  const f = ev.target.closest('[data-filter]');
  if (f) { taskFilter = f.dataset.filter; return render(); }
  if (ev.target.closest('[data-new-task]')) return openTaskForm();
  if (ev.target.closest('[data-new-event]')) return openEventForm();
  const ty = ev.target.closest('[data-ev-type]');
  if (ty) { evType = ty.dataset.evType; return render(); }
  const st = ev.target.closest('[data-ev-status]');
  if (st) { evStatus = st.dataset.evStatus; return render(); }
  const ee = ev.target.closest('[data-edit-event]');
  if (ee) return openEventForm(DB.events.find((x) => x.id === ee.dataset.editEvent));
  const ed = ev.target.closest('[data-edit]');
  if (ed) return openTaskForm(DB.tasks.find((x) => x.id === ed.dataset.edit));
  const op = ev.target.closest('[data-open]');
  if (op) return openRef(op.dataset.open);
  const ch = ev.target.closest('[data-chat]');
  if (ch) return openChat(ch.dataset.chat);
  const fc = ev.target.closest('[data-file-cat]');
  if (fc) { fileCat = fc.dataset.fileCat; return render(); }
  if (ev.target.closest('[data-new-file]')) return openFileForm();
  const ef = ev.target.closest('[data-edit-file]');
  if (ef) return openFileForm(DB.files.find((x) => x.id === ef.dataset.editFile));
  const ex = ev.target.closest('[data-export]');
  if (ex) return exportData(ex.dataset.export);
  const sc = ev.target.closest('[data-edit-scope]');
  if (sc) return openScopeForm(sc.dataset.editScope);
});
function openRef(ref) {
  const [kind, id] = ref.split(':');
  const item = (kind === 'event' ? DB.events : DB.tasks).find((x) => x.id === id);
  if (!item) return toast('這一筆已經被刪除了');
  return kind === 'event' ? openEventForm(item) : openTaskForm(item);
}
$('#view').addEventListener('keydown', (ev) => {
  const ed = ev.target.closest('[data-edit]');
  if (ed && (ev.key === 'Enter' || ev.key === ' ')) { ev.preventDefault(); openTaskForm(DB.tasks.find((x) => x.id === ed.dataset.edit)); }
  const ee = ev.target.closest('[data-edit-event]');
  if (ee && (ev.key === 'Enter' || ev.key === ' ')) { ev.preventDefault(); openEventForm(DB.events.find((x) => x.id === ee.dataset.editEvent)); }
  const op = ev.target.closest('[data-open]');
  if (op && (ev.key === 'Enter' || ev.key === ' ')) { ev.preventDefault(); openRef(op.dataset.open); }
  const ef = ev.target.closest('[data-edit-file]');
  if (ef && (ev.key === 'Enter' || ev.key === ' ')) { ev.preventDefault(); openFileForm(DB.files.find((x) => x.id === ef.dataset.editFile)); }
});
$('#view').addEventListener('submit', async (ev) => {
  if (!ev.target.matches('[data-quick]')) return;
  ev.preventDefault();
  const input = ev.target.elements.title;
  const title = input.value.trim();
  if (!title) return toast('請先輸入內容');
  input.disabled = true;
  try { await save('tasks', { title, assignee: getMe() }); toast('已新增'); render(); $('[data-quick] input')?.focus(); }
  catch (e) { toast(e.message); input.disabled = false; }
});

window.addEventListener('hashchange', () => { render(); window.scrollTo(0, 0); });

renderMe();
if (!getMe()) askWho();
render();
lastFetch = performance.now();
load().then(afterLoad).catch((e) => {
  loadError = e.message === 'Failed to fetch' ? '連不上網路，請檢查網路後重新整理。' : `${e.message}${e.detail ? `（${e.detail}）` : ''}`;
  render();
});
