import { MEMBERS, TASK_LEVELS, TASK_KINDS } from './config.js';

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
function eventWhen(e) {
  if (e.dateText) return e.dateText;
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
  $('#me-btn').innerHTML = me ? `<b>${esc(me)}</b> · 換人` : '選擇我是誰';
}
function askWho() {
  const dlg = $('#who');
  $('#who-list').innerHTML = MEMBERS.map((m) => `<button type="button" aria-pressed="${m === getMe()}" data-name="${esc(m)}">${esc(m)}</button>`).join('');
  if (!dlg.open) dlg.showModal();
}
$('#who-list').addEventListener('click', (ev) => {
  const b = ev.target.closest('button[data-name]'); if (!b) return;
  localStorage.setItem(ME_KEY, b.dataset.name);
  $('#who').close(); renderMe(); render(); toast(`你好，${b.dataset.name}`);
});
// 還沒選人之前不能關掉視窗
$('#who').addEventListener('cancel', (ev) => { if (!getMe()) ev.preventDefault(); });
$('#me-btn').addEventListener('click', askWho);

// ---------- 資料 ----------
let DB = null;
async function api(method, body) {
  const res = await fetch('/api/data', { method, headers: body ? { 'content-type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || '連線失敗，請稍後再試');
  return data;
}
async function load() { DB = await api('GET'); }
async function remove(col, id) {
  await api('POST', { action: 'delete', col, id });
  DB[col] = DB[col].filter((x) => x.id !== id);
}
async function save(col, item) {
  const { item: saved } = await api('POST', { action: 'save', col, item: { ...item, author: item.id ? item.author : (item.author || getMe()), updatedBy: getMe() } });
  const list = DB[col]; const i = list.findIndex((x) => x.id === saved.id);
  if (i >= 0) list[i] = saved; else list.push(saved);
  return saved;
}

// ---------- 任務共用 ----------
const LEVEL_ORDER = Object.fromEntries(TASK_LEVELS.map((l, i) => [l, i]));
const byPriority = (a, b) => (LEVEL_ORDER[a.level] - LEVEL_ORDER[b.level])
  || (a.due || '9999').localeCompare(b.due || '9999') || a.createdAt.localeCompare(b.createdAt);
const lv = (level) => `<span class="lv lv-${esc(level)}">${esc(level)}</span>`;
const memberOptions = (selected, emptyLabel = '未分配') => [`<option value="">${emptyLabel}</option>`,
  ...MEMBERS.map((m) => `<option value="${esc(m)}" ${m === selected ? 'selected' : ''}>${esc(m)}</option>`)].join('');

function taskCard(x, { mine = false } = {}) {
  const t = today();
  const done = x.status === '已完成';
  const dueHtml = x.due ? `<span class="${!done && x.due < t ? 'overdue' : ''}">${!done && x.due < t ? '已過期・' : ''}截止 ${esc(fmtDate(x.due))}</span>` : '';
  const who = x.assignee ? `<span class="who">負責：${esc(x.assignee)}</span>` : '<span class="who none">未分配</span>';
  let acts = '';
  if (!mine && !done) {
    acts = `<div class="acts">
      ${x.assignee !== getMe() ? `<button class="btn primary" type="button" data-claim="${esc(x.id)}">我來做</button>` : ''}
      <select data-assign="${esc(x.id)}" aria-label="分配給：${esc(x.title)}">${memberOptions(x.assignee, x.assignee ? '取消分配' : '分配給…')}</select>
    </div>`;
  }
  return `<li class="task bar-${esc(x.level)} ${done ? 'done' : ''}" data-task="${esc(x.id)}">
    <div class="top-row">
      <input class="check" type="checkbox" data-done="${esc(x.id)}" ${done ? 'checked' : ''} aria-label="完成：${esc(x.title)}">
      <div class="body">
        <div class="t" data-edit="${esc(x.id)}" role="button" tabindex="0">${esc(x.title)}</div>
        <div class="sub">${lv(x.level)}${x.kind === '待決定' ? '<span class="kind">待決定</span>' : ''}${mine ? '' : who}${dueHtml}</div>
      </div>
    </div>${acts}</li>`;
}

// ---------- 我的 ----------
function nextEvent(t) {
  return DB.events
    .filter((e) => e.date && e.date >= t && !e.dateText && e.status !== '已完成' && e.status !== '推估')
    .sort((a, b) => a.date.localeCompare(b.date))[0];
}
function viewMe() {
  const me = getMe();
  const t = today();
  const mine = DB.tasks.filter((x) => x.assignee === me);
  const open = mine.filter((x) => x.status !== '已完成').sort(byPriority);
  const done = mine.filter((x) => x.status === '已完成').sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const unassigned = DB.tasks.filter((x) => !x.assignee && x.status !== '已完成').length;
  const ev = nextEvent(t);
  const d = ev && daysBetween(t, ev.date);
  return `
    <section class="intro">
      <p class="eyebrow">${esc(me)}</p>
      <p class="hello">${open.length ? `你有 <b class="num">${open.length}</b> 件待辦` : '目前沒有待辦'}</p>
      <p class="intro-sub">${unassigned ? `<a href="#tasks">${unassigned} 件任務還沒人認領</a>` : '所有任務都有人負責了'}</p>
    </section>
    ${ev ? `<a class="next" href="#schedule" data-testid="next-event">
      <span class="eyebrow">下一個日期</span>
      <span class="next-row"><span class="n">${d === 0 ? '今天' : `${d}<small>天後</small>`}</span>
      <span class="next-t"><span class="t">${esc(ev.title)}</span><span class="muted">${esc(fmtDate(ev.date))}</span></span></span></a>` : ''}
    <h2 class="label">我的待辦</h2>
    <form class="quick" data-quick>
      <input type="text" name="title" placeholder="新增一件我的待辦" aria-label="新增一件我的待辦" maxlength="300">
      <button class="btn primary" type="submit">新增</button>
    </form>
    ${open.length ? `<ul class="list task-list" data-testid="my-tasks">${open.map((x) => taskCard(x, { mine: true })).join('')}</ul>`
      : `<div class="empty" data-testid="my-tasks">沒有待辦。可以到 <a href="#tasks">任務</a> 認領一件。</div>`}
    ${done.length ? `<details class="done-box"><summary>已完成（${done.length}）</summary>
      <ul class="list task-list">${done.map((x) => taskCard(x, { mine: true })).join('')}</ul></details>` : ''}`;
}

// ---------- 任務 ----------
let taskFilter = 'open-unassigned';
const FILTERS = [
  ['open-unassigned', '未分配', (x) => !x.assignee && x.status !== '已完成'],
  ['open-all', '全部', (x) => x.status !== '已完成'],
  ['done', '已完成', (x) => x.status === '已完成'],
];
function viewTasks() {
  const seg = FILTERS.map(([k, label, fn]) => `<button type="button" data-filter="${k}" aria-pressed="${k === taskFilter}">${label}（${DB.tasks.filter(fn).length}）</button>`).join('');
  const [, , fn] = FILTERS.find(([k]) => k === taskFilter);
  const list = DB.tasks.filter(fn).sort(taskFilter === 'done' ? (a, b) => b.updatedAt.localeCompare(a.updatedAt) : byPriority);
  return `
    <div class="head-row"><h2 class="label">全部任務</h2><button class="btn primary" type="button" data-new-task>＋ 新增任務</button></div>
    <div class="seg" role="group" aria-label="篩選">${seg}</div>
    ${list.length ? `<ul class="list task-list" data-testid="task-list">${list.map((x) => taskCard(x)).join('')}</ul>`
      : `<div class="empty" data-testid="task-list">${taskFilter === 'open-unassigned' ? '所有任務都有人認領了' : '沒有任務。'}</div>`}
`;
}

// ---------- 任務表單 ----------
function openTaskForm(task = null) {
  const x = task || { title: '', level: '一般', kind: '任務', assignee: '', due: '', note: '', options: '', result: '' };
  const dlg = $('#form');
  dlg.innerHTML = `
    <form method="dialog" data-task-form="${esc(x.id || '')}">
      <h2 id="form-title">${task ? '編輯任務' : '新增任務'}</h2>
      <label class="field"><span>標題 <em>必填</em></span><input type="text" name="title" value="${esc(x.title)}" maxlength="300" required></label>
      <fieldset class="lv-pick"><legend>分級</legend>
        ${TASK_LEVELS.map((l) => `<label class="lv lv-${l}"><input type="radio" name="level" value="${l}" ${l === x.level ? 'checked' : ''}>${l}</label>`).join('')}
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
        <button class="btn primary grow" type="submit" value="save">儲存</button>
        <button class="btn" type="button" data-close>取消</button>
        ${task ? '<button class="btn danger" type="button" data-delete>刪除</button>' : ''}
      </div>
    </form>`;
  dlg.showModal();
}
$('#form').addEventListener('change', (ev) => {
  if (ev.target.name === 'kind') $('[data-decision]', $('#form')).hidden = ev.target.value !== '待決定';
});
$('#form').addEventListener('click', async (ev) => {
  if (ev.target.closest('[data-close]')) return $('#form').close();
  if (ev.target.closest('[data-delete]')) {
    const id = $('[data-task-form]', $('#form')).dataset.taskForm;
    if (!confirm('確定要刪除這個任務嗎？刪除後無法復原。')) return;
    try { await remove('tasks', id); $('#form').close(); toast('已刪除'); render(); } catch (e) { toast(e.message); }
  }
});
$('#form').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const form = ev.target;
  const data = Object.fromEntries(new FormData(form));
  if (!data.title.trim()) return toast('請填寫標題');
  const id = form.dataset.taskForm;
  const old = id ? DB.tasks.find((x) => x.id === id) : null;
  const btn = $('[type=submit]', form); btn.disabled = true;
  try {
    await save('tasks', { ...(old || {}), ...data });
    $('#form').close(); toast(id ? '已儲存' : '已新增'); render();
  } catch (e) { toast(e.message); btn.disabled = false; }
});

// ---------- 其他分頁（之後的步驟） ----------
const PLACEHOLDER = (name) => `<div class="placeholder"><h2 class="label">${name}</h2><p class="muted">這一頁下一步會做好。</p></div>`;
const VIEWS = {
  me: viewMe,
  schedule: () => PLACEHOLDER('完整日程'),
  tasks: viewTasks,
  team: () => PLACEHOLDER('分工與私訊'),
  alerts: () => PLACEHOLDER('提醒'),
};

function render() {
  const tab = location.hash.slice(1).split('?')[0];
  const name = VIEWS[tab] ? tab : 'me';
  document.querySelectorAll('.tabs a').forEach((a) => a.removeAttribute('aria-current'));
  $(`.tabs a[data-tab="${name}"]`).setAttribute('aria-current', 'page');
  $('#view').innerHTML = DB && getMe() ? VIEWS[name]() : '<p class="loading">載入中…</p>';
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
  const ed = ev.target.closest('[data-edit]');
  if (ed) return openTaskForm(DB.tasks.find((x) => x.id === ed.dataset.edit));
});
$('#view').addEventListener('keydown', (ev) => {
  const ed = ev.target.closest('[data-edit]');
  if (ed && (ev.key === 'Enter' || ev.key === ' ')) { ev.preventDefault(); openTaskForm(DB.tasks.find((x) => x.id === ed.dataset.edit)); }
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
load().then(render).catch((e) => { $('#view').innerHTML = `<div class="card empty">${esc(e.message)}　<button class="btn" onclick="location.reload()">重新整理</button></div>`; });
