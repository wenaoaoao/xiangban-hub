import { MEMBERS } from './config.js';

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
/** 本週（週一到週日） */
function weekRange(t = today()) {
  const d = parse(t);
  const mon = new Date(d); mon.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  const sun = new Date(mon); sun.setDate(mon.getDate() + 6);
  return [ymd(mon), ymd(sun)];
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
  $('#me-btn').innerHTML = me ? `我是 <b>${esc(me)}</b> · 換人` : '選擇我是誰';
}
function askWho() {
  const dlg = $('#who');
  $('#who-list').innerHTML = MEMBERS.map((m) => `<button type="button" aria-pressed="${m === getMe()}" data-name="${esc(m)}">${esc(m)}</button>`).join('');
  if (!dlg.open) dlg.showModal();
}
$('#who-list').addEventListener('click', (ev) => {
  const b = ev.target.closest('button[data-name]'); if (!b) return;
  localStorage.setItem(ME_KEY, b.dataset.name);
  $('#who').close(); renderMe(); toast(`你好，${b.dataset.name}`);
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
async function save(col, item) {
  const { item: saved } = await api('POST', { action: 'save', col, item: { ...item, author: item.id ? item.author : (item.author || getMe()), updatedBy: getMe() } });
  const list = DB[col]; const i = list.findIndex((x) => x.id === saved.id);
  if (i >= 0) list[i] = saved; else list.push(saved);
  return saved;
}

// ---------- 首頁 ----------
function nextEvents(t) {
  return DB.events
    .filter((e) => e.date && e.date >= t && !e.dateText && e.status !== '已完成' && e.status !== '推估')
    .sort((a, b) => a.date.localeCompare(b.date));
}
function ongoing(t) {
  return DB.events.filter((e) => e.date && e.endDate && e.date <= t && e.endDate >= t && e.status !== '已完成');
}
function weekTodos(t) {
  const [, sun] = weekRange(t);
  return DB.todos.filter((x) => x.due && x.due <= sun && (x.status !== '已完成' || x.due >= t))
    .sort((a, b) => a.due.localeCompare(b.due));
}
function latestUpdates() {
  const posts = DB.posts.map((p) => ({ kind: 'post', at: p.createdAt, who: p.author, tag: p.tag, text: p.text }));
  const files = DB.files.map((f) => ({ kind: 'file', at: f.createdAt, who: f.author, tag: f.category, text: `上傳了「${f.title}」` }));
  return [...posts, ...files].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 5);
}

function viewHome() {
  const t = today();
  const [next, ...after] = nextEvents(t);
  const now = ongoing(t);
  const todos = weekTodos(t);
  const undated = DB.todos.filter((x) => !x.due && x.status !== '已完成').length;
  const ups = latestUpdates();

  const nowHtml = now.length ? `<div class="card now-box" data-testid="ongoing"><b>進行中</b>　${now.map((e) => `${esc(e.title)}（${esc(eventWhen(e))}）`).join('、')}</div>` : '';
  const nextHtml = next ? `
    <div class="card countdown" data-testid="countdown">
      <div class="label">下一個重要日期</div>
      <div class="days">${daysBetween(t, next.date) === 0 ? '就是今天' : `${daysBetween(t, next.date)}<small>天後</small>`}</div>
      <div class="title">${esc(next.title)}</div>
      <div class="meta"><span>${esc(eventWhen(next))}</span>${chip(next.status)}${next.note ? `<span>${esc(next.note)}</span>` : ''}</div>
    </div>
    ${after.length ? `<ul class="list card after" aria-label="接下來">${after.slice(0, 3).map((e) => `<li><span class="d">${esc(eventWhen(e))}</span>${esc(e.title)}</li>`).join('')}</ul>` : ''}`
    : '<div class="card empty">接下來沒有已排定的日期。</div>';

  const todoHtml = todos.length
    ? `<ul class="list card rows" data-testid="week-todos">${todos.map((x) => `
        <li class="${x.status === '已完成' ? 'done' : ''}">
          <input class="check" type="checkbox" data-done="${esc(x.id)}" ${x.status === '已完成' ? 'checked' : ''} aria-label="完成：${esc(x.title)}">
          <div class="body"><div class="t">${esc(x.title)}</div>
            <div class="sub"><span>${x.due < t && x.status !== '已完成' ? '⚠ 已過期 ' : ''}截止 ${esc(fmtDate(x.due))}</span><span>${esc(x.owner || '未指定負責人')}</span></div></div>
        </li>`).join('')}</ul>`
    : `<div class="card empty" data-testid="week-todos">本週沒有到期的待辦。</div>`;

  const upHtml = ups.length
    ? `<ul class="list card rows" data-testid="updates">${ups.map((u) => `
        <li><div class="body">
          <div class="sub"><span class="tag">${esc(u.tag)}</span><span>${esc(u.who || '—')}</span><span>${esc(timeAgo(u.at))}</span></div>
          <div class="update-text">${esc(u.text)}</div></div></li>`).join('')}</ul>`
    : '<div class="card empty" data-testid="updates">還沒有任何更新。</div>';

  return `
    <section class="section">${nowHtml}${nextHtml}</section>
    <section class="section">
      <div class="section-head"><h2>本週待辦</h2><a href="#todos">全部待辦${undated ? `（${undated} 項沒有截止日）` : ''} →</a></div>
      ${todoHtml}
    </section>
    <section class="section">
      <div class="section-head"><h2>最新更新</h2><a href="#posts">所有動態 →</a></div>
      ${upHtml}
    </section>`;
}

const PLACEHOLDER = (name) => `<div class="card placeholder"><h2>${name}</h2><p class="muted">這一頁下一步會做好。</p></div>`;
const VIEWS = {
  home: viewHome,
  timeline: () => PLACEHOLDER('時程'),
  posts: () => PLACEHOLDER('動態'),
  todos: () => PLACEHOLDER('待辦與決定'),
  files: () => PLACEHOLDER('資料庫'),
};

function render() {
  const tab = (location.hash.slice(1) || 'home').split('?')[0];
  const name = VIEWS[tab] ? tab : 'home';
  document.querySelectorAll('.tabs a').forEach((a) => a.toggleAttribute('aria-current', false));
  $(`.tabs a[data-tab="${name}"]`).setAttribute('aria-current', 'page');
  $('#view').innerHTML = DB ? VIEWS[name]() : '<p class="loading">載入中…</p>';
}

$('#view').addEventListener('change', async (ev) => {
  const box = ev.target.closest('[data-done]'); if (!box) return;
  const item = DB.todos.find((x) => x.id === box.dataset.done);
  box.disabled = true;
  try {
    await save('todos', { ...item, status: box.checked ? '已完成' : '未開始' });
    toast(box.checked ? '已完成 ✓' : '已改回未完成');
  } catch (e) { toast(e.message); }
  render();
});

window.addEventListener('hashchange', () => { render(); window.scrollTo(0, 0); });

renderMe();
if (!getMe()) askWho();
render();
load().then(render).catch((e) => { $('#view').innerHTML = `<div class="card empty">${esc(e.message)}　<button class="btn" onclick="location.reload()">重新整理</button></div>`; });
