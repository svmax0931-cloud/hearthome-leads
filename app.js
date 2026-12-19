/* 心巢｜桃園房東開發 PWA 前端（M2）。純靜態，不含任何金鑰。
 * 所有資料都經 Apps Script Web App（POST，Content-Type: text/plain 以避免 CORS 預檢）。
 * 規則：不自動傳訊息給房東；私訊與 LINE 一律由業務本人複製後手動送出。 */
'use strict';

const CFG = window.APP_CONFIG || {};
const $ = function (id) { return document.getElementById(id); };
const FB_VERSION = '10.14.1';
const PROPERTY_TYPES = ['分租套房', '獨立套房', '三房兩廳', '二房一廳', '整棟', '旅館'];
const CITY_AREAS = {
  '桃園市': ['桃園區', '龜山區', '中壢區', '八德區', '蘆竹區', '平鎮區', '楊梅區', '大溪區', '大園區', '龍潭區', '新屋區', '觀音區', '復興區']
};
const state = { idToken: '', exp: 0, email: '', gname: '', acc: null, page: '', timer: null, loginWaiters: [] };

/* ---------- 小工具 ---------- */
function el(tag, props) {
  const e = document.createElement(tag);
  if (props) Object.keys(props).forEach(function (k) {
    const v = props[k];
    if (v === false || v == null) return;
    if (k === 'class') e.className = v;
    else if (k === 'text') e.textContent = v;
    else if (k.indexOf('on') === 0) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v === true ? '' : v);
  });
  Array.prototype.slice.call(arguments, 2).forEach(function add(c) {
    if (c == null || c === false) return;
    if (Array.isArray(c)) { c.forEach(add); return; }
    e.append(c.nodeType ? c : document.createTextNode(String(c)));
  });
  return e;
}
const ERR = {
  not_registered: '這個 Google 帳號還沒註冊', pending_approval: '帳號還在等管理者核准', disabled: '帳號已停用', forbidden: '你沒有權限做這件事',
  invalid_id_token: '登入逾時，請重新登入', wrong_audience: '登入設定與後端不一致（OAUTH_CLIENT_ID）', missing_id_token: '請先登入', email_unverified: 'Google 帳號信箱未驗證',
  server_error: '伺服器忙碌或出錯，請稍後再試', bad_result: '通話結果不正確', not_found: '找不到這筆資料', bad_state: '這筆目前的狀態不能做這個動作',
  bad_appointment: '看屋時間格式不正確', bad_method: '請選擇委託方式', bad_phone: '電話格式不正確', name_required: '請填姓名', bad_url: '網址裡找不到 591 物件編號',
  past_deadline: '已超過今晚截止時間，只能填後天以後', date_not_future: '只能填明天以後的日期', bad_count: '筆數請填 0～200 或留空', network: '連不上伺服器，請檢查網路',
  bad_response: '伺服器回應格式不對（可能是 Web App 網址或部署版本有誤）', owner_only: '只有擁有者可以做這件事', intake_manual_mode: '目前是手動輸入模式'
};
function errText(code) { return ERR[code] || ('操作失敗：' + code); }
let toastTimer = null;
function toast(msg, isErr) {
  const t = $('toast'); t.textContent = msg; t.className = 'toast' + (isErr ? ' err' : '');
  clearTimeout(toastTimer); toastTimer = setTimeout(function () { t.classList.add('hidden'); }, isErr ? 6000 : 3500);
}
function show(id, on) { $(id).classList.toggle('hidden', !on); }
function pad2(n) { return ('0' + n).slice(-2); }
function todayLocal() { const d = new Date(); return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); }
function tomorrowLocal() { const d = new Date(Date.now() + 86400000); return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); }
function daysBetween(a, b) { return Math.round((new Date(b + 'T00:00:00') - new Date(a + 'T00:00:00')) / 86400000); }
function jwtPayload(t) { try { return JSON.parse(decodeURIComponent(escape(atob(t.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))))); } catch (e) { return null; } }
function isStandalone() { return window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true; }
function platform() { const u = navigator.userAgent; if (/iPhone|iPad|iPod/.test(u)) return 'ios'; if (/Android/.test(u)) return 'android'; return 'desktop'; }

/* ---------- Sheet（底部彈窗） ---------- */
function openSheet(title, body) {
  const s = $('sheet'); s.replaceChildren(el('h2', { text: title }), body);
  show('sheet', true); show('sheetMask', true);
}
function closeSheet() { show('sheet', false); show('sheetMask', false); $('sheet').replaceChildren(); }

/* ---------- API ---------- */
function configOk() { return CFG.WEB_APP_URL && CFG.GOOGLE_CLIENT_ID; }
async function ensureToken() {
  if (state.idToken && state.exp - Date.now() > 120000) return;
  await refreshToken();
}
function refreshToken() {
  return new Promise(function (resolve, reject) {
    if (!window.google || !google.accounts || !google.accounts.id) { reject(new Error('invalid_id_token')); return; }
    const timer = setTimeout(function () { reject(new Error('invalid_id_token')); }, 9000);
    state.loginWaiters.push(function (ok) { clearTimeout(timer); ok ? resolve() : reject(new Error('invalid_id_token')); });
    google.accounts.id.prompt();
  });
}
async function api(route, body, retried) {
  await ensureToken();
  let res, txt;
  try {
    res = await fetch(CFG.WEB_APP_URL, { method: 'POST', redirect: 'follow', headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(Object.assign({}, body || {}, { route: route, idToken: state.idToken })) });
    txt = await res.text();
  } catch (e) { return { ok: false, error: 'network' }; }
  let json;
  try { json = JSON.parse(txt); } catch (e) { return { ok: false, error: 'bad_response' }; }
  if (json && json.ok === false && json.error === 'invalid_id_token' && !retried) {
    try { state.exp = 0; await refreshToken(); return api(route, body, true); } catch (e) { logoutUi('登入逾時，請重新登入'); return json; }
  }
  return json;
}
async function call(route, body, okMsg) {
  const r = await api(route, body);
  if (!r || r.ok === false) { toast(errText(r && r.error), true); return null; }
  noteApiWrite(route, r);
  if (okMsg) toast(okMsg);
  return r;
}

/* ---------- 免費快取加速：前端分頁快取（Stale-While-Revalidate，2026-12-19） ----------
 * 只快取唯讀的列表／總覽查詢；staff.phone.get（每次查看都要留紀錄）、staff.leadDetail 不快取。
 * 記憶體 Map＋sessionStorage，鍵含登入信箱；換帳號或登出時全部清空。
 * 切分頁時若有 5 分鐘內的快取，先立刻顯示上次畫面，再背景重拉；資料有變且仍停在該頁才重繪。
 * 任何寫入成功後清空快取，之後 70 秒內的查詢帶 fresh 請後端略過快取；手動「重新整理」也略過快取。 */
const API_CACHE_TTL_MS = 5 * 60 * 1000;
const API_CACHE_PREFIX = 'hhc1:';
const CACHEABLE_ROUTES = {
  'staff.worklist': 1, 'staff.contacted': 1, 'admin.leads': 1, 'admin.users': 1, 'admin.overview': 1,
  'staff.dashboard': 1, 'staff.appointments': 1, 'staff.conditionGet': 1, 'admin.questions': 1
};
const READ_ONLY_ROUTES = Object.assign({ 'staff.phone.get': 1, 'staff.leadDetail': 1, 'me.account': 1, 'staff.followups': 1, 'admin.audit': 1, 'admin.settings': 1 }, CACHEABLE_ROUTES);
const apiCacheMem = new Map();
let apiCacheOwner = '';
let apiCacheGen = 0;          // 每次清空快取就加 1，背景重拉回來時若已變動就不寫回
let swrPaintOnly = 0;         // >0 表示正在用背景拿到的新資料重繪，這次讀取不再觸發背景重拉
const swrInflight = {};
state.forceFresh = false;
state.freshUntil = 0;

function apiCacheEmail() { return String(state.email || '').toLowerCase(); }
function apiCacheKey(route, body) {
  const b = Object.assign({}, body || {}); delete b.fresh;
  return API_CACHE_PREFIX + apiCacheEmail() + ':' + route + ':' + JSON.stringify(b, Object.keys(b).sort());
}
function clearApiCache() {
  apiCacheMem.clear();
  apiCacheGen++;
  state.approvedUsers = null;
  try {
    const drop = [];
    for (let i = 0; i < sessionStorage.length; i++) { const k = sessionStorage.key(i); if (k && k.indexOf(API_CACHE_PREFIX) === 0) drop.push(k); }
    drop.forEach(function (k) { sessionStorage.removeItem(k); });
  } catch (e) { /* 私密瀏覽 */ }
}
function syncApiCacheOwner() {
  const em = apiCacheEmail();
  if (apiCacheOwner !== em) { clearApiCache(); apiCacheOwner = em; }
}
function readApiCache(route, body) {
  if (!CACHEABLE_ROUTES[route] || !apiCacheEmail()) return null;
  syncApiCacheOwner();
  const k = apiCacheKey(route, body);
  let ent = apiCacheMem.get(k) || null;
  if (!ent) {
    try { ent = JSON.parse(sessionStorage.getItem(k) || 'null'); } catch (e) { ent = null; }
    if (ent) apiCacheMem.set(k, ent);
  }
  if (!ent || !ent.t || !ent.data || Date.now() - ent.t > API_CACHE_TTL_MS) return null;
  if (ent.email !== apiCacheEmail()) return null;
  return ent;
}
function writeApiCache(route, body, data) {
  if (!CACHEABLE_ROUTES[route] || !data || data.ok === false || !apiCacheEmail()) return;
  syncApiCacheOwner();
  const k = apiCacheKey(route, body);
  const ent = { t: Date.now(), email: apiCacheEmail(), data: data, json: JSON.stringify(data) };
  apiCacheMem.set(k, ent);
  try { sessionStorage.setItem(k, JSON.stringify(ent)); } catch (e) { /* 容量不足就只用記憶體 */ }
}
function noteApiWrite(route, result) {
  if (READ_ONLY_ROUTES[route]) return;
  if (!result || result.ok === false) return;
  clearApiCache();
  state.freshUntil = Date.now() + 70000;
}
function wantFresh() { return !!state.forceFresh || Date.now() < (state.freshUntil || 0); }
function userBusyEditing() {
  try {
    const sheet = $('sheet');
    if (sheet && !sheet.classList.contains('hidden')) return true;
    const a = document.activeElement;
    if (a && $('view').contains(a) && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) return true;
    if ($('view').querySelector('details[open]')) return true;
  } catch (e) { /* ignore */ }
  return false;
}
/** 唯讀查詢：有快取就立刻回傳快取並背景重拉；onFresh(data) 在背景拿到不同資料時呼叫。 */
async function apiCached(route, body, onFresh) {
  body = body || {};
  if (!CACHEABLE_ROUTES[route]) return api(route, body);
  const ent = state.forceFresh ? null : readApiCache(route, body);
  if (ent) {
    const k = apiCacheKey(route, body);
    if (swrPaintOnly === 0 && !swrInflight[k]) { // 背景更新後的重繪只讀快取，不再次背景重拉
      swrInflight[k] = true;
      const gen = apiCacheGen, page = state.page, email = apiCacheEmail();
      api(route, Object.assign({}, body, wantFresh() ? { fresh: true } : {})).then(function (fresh) {
        if (gen !== apiCacheGen || email !== apiCacheEmail()) return;
        if (!fresh || fresh.ok === false) return;
        const changed = JSON.stringify(fresh) !== ent.json;
        writeApiCache(route, body, fresh);
        if (changed && state.page === page && typeof onFresh === 'function' && !userBusyEditing()) {
          swrPaintOnly++;
          Promise.resolve().then(function () { return onFresh(fresh); }).catch(function () { /* ignore */ }).then(function () { swrPaintOnly--; });
        }
      }).catch(function () { /* 背景更新失敗就維持舊畫面 */ }).then(function () { delete swrInflight[k]; });
    }
    return ent.data;
  }
  const fresh = await api(route, Object.assign({}, body, wantFresh() ? { fresh: true } : {}));
  writeApiCache(route, body, fresh);
  return fresh;
}
/** 手動「重新整理」：略過前後端快取，重抓最新資料。 */
function forceRefresh(fn) {
  state.forceFresh = true;
  clearApiCache();
  return Promise.resolve().then(fn).then(function (v) { state.forceFresh = false; return v; }, function (e) { state.forceFresh = false; throw e; });
}

/* ---------- 登入 ---------- */
function onCredential(resp) {
  const p = jwtPayload(resp.credential);
  if (!p) { state.loginWaiters.splice(0).forEach(function (f) { f(false); }); return; }
  state.idToken = resp.credential; state.exp = (p.exp || 0) * 1000; state.email = (p.email || '').toLowerCase(); state.gname = p.name || '';
  syncApiCacheOwner();
  try { sessionStorage.setItem('idToken', state.idToken); } catch (e) { /* 私密瀏覽 */ }
  const waiters = state.loginWaiters.splice(0);
  if (waiters.length) { waiters.forEach(function (f) { f(true); }); return; }
  afterLogin();
}
function initGoogle() {
  if (!window.google || !google.accounts || !google.accounts.id) { setTimeout(initGoogle, 300); return; }
  google.accounts.id.initialize({ client_id: CFG.GOOGLE_CLIENT_ID, callback: onCredential, auto_select: true, cancel_on_tap_outside: false });
  google.accounts.id.renderButton($('googleBtn'), { theme: 'outline', size: 'large', text: 'signin_with', locale: 'zh-TW' });
  let saved = ''; try { saved = sessionStorage.getItem('idToken') || ''; } catch (e) { /* ignore */ }
  const p = saved ? jwtPayload(saved) : null;
  if (p && p.exp * 1000 - Date.now() > 120000) { onCredential({ credential: saved }); return; }
  google.accounts.id.prompt();
}
function logoutUi(msg) {
  if (window.google && google.accounts && google.accounts.id) google.accounts.id.disableAutoSelect();
  try { sessionStorage.removeItem('idToken'); } catch (e) { /* ignore */ }
  state.idToken = ''; state.exp = 0; state.acc = null; clearInterval(state.timer);
  clearApiCache(); apiCacheOwner = ''; state.email = ''; state.freshUntil = 0; state.ct.data = null;
  ['screenRegister', 'screenPending', 'screenDisabled', 'view', 'nav'].forEach(function (id) { show(id, false); });
  show('btnLogout', false); $('who').textContent = '尚未登入'; show('screenLogin', true); $('loginMsg').textContent = msg || '';
}
async function afterLogin() {
  show('screenLogin', false); $('who').textContent = state.gname + '（' + state.email + '）'; show('btnLogout', true);
  const r = await api('me.account', {});
  if (!r || r.ok === false) { logoutUi(errText(r && r.error)); return; }
  state.acc = r;
  ['screenRegister', 'screenPending', 'screenDisabled', 'view', 'nav'].forEach(function (id) { show(id, false); });
  if (r.status === 'unregistered') { $('regEmail').textContent = state.email; show('screenRegister', true); return; }
  if (r.status === '待核准') { show('screenPending', true); return; }
  if (r.status === '停用' || r.enabled === false) { show('screenDisabled', true); return; }
  startApp();
}

/* ---------- 主程式與選單 ---------- */
const isAdmin = function () { return state.acc && state.acc.role === 'admin'; };
const PAGES = [
  { id: 'today', label: '今日名單' }, { id: 'contacted', label: '已打追蹤' }, { id: 'cond', label: '明天條件' }, { id: 'appts', label: '約看' }, { id: 'dash', label: '成效' },
  { id: 'a-over', label: '總覽', admin: true }, { id: 'a-leads', label: '審核', admin: true }, { id: 'a-users', label: '帳號', admin: true },
  { id: 'a-audit', label: '紀錄', admin: true }, { id: 'a-set', label: '設定', admin: true }, { id: 'more', label: '通知／安裝' }
];
function startApp() {
  const nav = $('nav'); nav.replaceChildren();
  PAGES.filter(function (p) { return !p.admin || isAdmin(); }).forEach(function (p) {
    nav.append(el('button', { type: 'button', 'data-page': p.id, text: p.label, onclick: function () { go(p.id); } }));
  });
  show('nav', true); show('view', true);
  go(isAdmin() ? 'a-over' : 'today');
  clearInterval(state.timer);
  state.timer = setInterval(function () { if (document.visibilityState === 'visible' && state.page === 'today') renderToday(true); }, Math.max(60, Number(CFG.REFRESH_SECONDS) || 300) * 1000);
}
function go(id) {
  state.page = id;
  Array.prototype.forEach.call($('nav').children, function (b) { b.classList.toggle('on', b.getAttribute('data-page') === id); });
  const map = { today: renderToday, contacted: renderContacted, cond: renderCond, appts: renderAppts, dash: renderDash, 'a-over': renderOverview, 'a-leads': renderLeads,
    'a-users': renderUsers, 'a-audit': renderAudit, 'a-set': renderSettings, more: renderMore };
  if (!pageHasFreshCache(id)) $('view').replaceChildren(el('p', { class: 'hint', text: '讀取中…' }));
  (map[id] || renderToday)();
}
const PAGE_CACHE_ROUTE = { today: ['staff.worklist', {}], contacted: ['staff.contacted', {}], appts: ['staff.appointments', {}], dash: ['staff.dashboard', { period: 'week' }],
  'a-over': ['admin.overview', {}], 'a-leads': ['admin.leads', {}], 'a-users': ['admin.users', {}], cond: ['staff.conditionGet', null] };
function pageHasFreshCache(id) {
  const p = PAGE_CACHE_ROUTE[id];
  if (!p) return false;
  const body = p[1] === null ? { day: tomorrowLocal() } : p[1];
  return !!readApiCache(p[0], body);
}
function setView() {
  const nodes = [];
  (function collect(c) {
    if (c == null || c === false) return;
    if (Array.isArray(c)) { c.forEach(collect); return; }
    nodes.push(c.nodeType ? c : document.createTextNode(String(c)));
  })(Array.prototype.slice.call(arguments));
  $('view').replaceChildren.apply($('view'), nodes);
}

/* ---------- 今日名單 ---------- */
function goalCard(r) {
  const goal = Number(r.goal) || 0, cur = Number(r.current) || 0;
  const pct = goal ? Math.min(100, Math.round(cur * 100 / goal)) : 0;
  return el('div', { class: 'goal' }, el('div', { class: 'big', text: r.goalText || ('今日目標 ' + goal + ' 間、目前 ' + cur + ' 間、建議撥打 ' + (r.suggestedCalls || '-') + ' 通') }),
    el('div', { class: 'bar' }, el('i', { style: 'width:' + pct + '%' })),
    el('div', { class: 'hint', style: 'color:#d6e8dc', text: '「開發進來」＝房東同意委託招租（簽委託書，或你用 LINE 傳委託書內容後房東回覆同意）。' }));
}
function seenKey() { return 'seen:' + state.email + ':' + todayLocal(); }
function afterBehind() { const t = String(CFG.BEHIND_CHECK_HHMM || '15:00').split(':'); const d = new Date(); return d.getHours() * 60 + d.getMinutes() >= Number(t[0]) * 60 + Number(t[1] || 0); }
async function loadApprovedUsers(force, onFresh) {
  if (!isAdmin()) return [];
  // 不再只用記憶體變數：改由 apiCached 決定（有快取就直接用，沒有才向後端讀），背景更新後的重繪才會拿到新的業務清單
  const r = await apiCached('admin.users', {}, onFresh || null);
  if (r && r.ok !== false && Array.isArray(r.items)) {
    state.approvedUsers = r.items.filter(function (u) { return u.status === '已核准'; });
    return state.approvedUsers;
  }
  return state.approvedUsers || [];
}
function assignRow(lead, onDone) {
  if (!isAdmin()) return null;
  const users = Array.isArray(state.approvedUsers) ? state.approvedUsers : [];
  const curEmail = String(lead.ownerEmail || lead.staffEmail || '').toLowerCase();
  const curName = String(lead.salesName || lead.staffName || '');
  const sel = el('select', { class: 'assign-sel' },
    el('option', { value: '', text: curName ? ('目前：' + curName + '（改派請選…）') : '選擇要派給哪位業務…' }),
    users.map(function (u) {
      const label = (u.name || u.email) + (u.role === 'admin' ? '（管理）' : '');
      const opt = el('option', { value: u.email, text: label });
      if ((curEmail && String(u.email || '').toLowerCase() === curEmail) || (!curEmail && curName && u.name === curName)) opt.selected = true;
      return opt;
    }));
  const btn = el('button', { type: 'button', class: 'assign-btn', text: '派給業務', onclick: async function () {
    const to = sel.value;
    if (!to) { toast('請先選擇要派給哪位業務', true); return; }
    const picked = users.find(function (u) { return u.email === to; });
    const label = picked ? (picked.name || picked.email) : to;
    btn.disabled = true;
    const res = await call('admin.reassign', { id: lead.id, to: to }, '已派給 ' + label);
    btn.disabled = false;
    if (res && typeof onDone === 'function') onDone();
  } });
  return el('div', { class: 'assign-row' }, el('span', { class: 'assign-k', text: '派發' }), sel, btn);
}
async function renderToday(silent) {
  const redraw = function () { if (state.page === 'today') return renderToday(true); };
  const [r] = await Promise.all([apiCached('staff.worklist', {}, redraw), loadApprovedUsers(false, redraw)]);
  if (state.page !== 'today') return;
  if (!r || r.ok === false) { if (!silent) setView(el('p', { class: 'err', text: errText(r && r.error) })); return; }
  let seen = null; try { seen = JSON.parse(localStorage.getItem(seenKey()) || 'null'); } catch (e) { seen = null; }
  const ids = r.items.map(function (i) { return i.id; });
  const extra = {};
  if (seen && afterBehind()) r.items.forEach(function (i) { if (seen.ids.indexOf(i.id) < 0) extra[i.id] = true; });
  try { localStorage.setItem(seenKey(), JSON.stringify({ ids: seen ? Array.from(new Set(seen.ids.concat(ids))) : ids })); } catch (e) { /* ignore */ }
  const overdue = r.items.filter(function (i) { return i.overdue; });
  const due = r.items.filter(function (i) { return !i.overdue && i.due; });
  const rest = r.items.filter(function (i) { return !i.overdue && !i.due; });
  const group = function (title, arr) { return arr.length ? [el('div', { class: 'grp', text: title + '（' + arr.length + '）' }), arr.map(function (i) { return leadCard(i, extra[i.id]); })] : null; };
  setView(goalCard(r),
    el('div', { class: 'row' }, el('button', { type: 'button', text: '重新整理', onclick: function () { forceRefresh(function () { return renderToday(); }); } }), el('button', { type: 'button', text: '＋ 貼 591 連結加入', onclick: manualAddSheet })),
    group('逾期追蹤（優先）', overdue), group('今天到期', due), group('新名單／進行中', rest),
    r.items.length ? null : el('div', { class: 'card' }, '目前沒有要聯絡的名單。'),
    el('p', { class: 'hint', text: '超過今日建議通數的新名單會自動順延到明天，不會漏。下午 ' + (CFG.BEHIND_CHECK_HHMM || '15:00') + ' 若今天進度落後，系統會自動補一批，補進來的會標「午後補單」。' }));
}
function leadCard(i, isExtra) {
  const today = todayLocal();
  const od = i.overdue && i.nextDay ? daysBetween(i.nextDay, today) : 0;
  const badges = [
    od > 0 ? el('span', { class: 'badge red', text: '逾期 ' + od + ' 天' }) : null,
    (!i.overdue && i.due) ? el('span', { class: 'badge amber', text: '今天到期' }) : null,
    i.isNew ? el('span', { class: 'badge green', text: '新名單' }) : null,
    isExtra ? el('span', { class: 'badge amber', text: '午後補單' }) : null,
    i.rentOpportunity ? el('span', { class: 'badge green', text: '代租機會' }) : null,
    el('span', { class: 'badge', text: i.status })
  ];
  const meta = [i.area, i.address, i.layout, i.cost ? ('$' + i.cost) : '', i.ownerName ? ('屋主 ' + i.ownerName) : ''].filter(Boolean).join('・');
  const title = i.url ? el('a', { href: i.url, target: '_blank', rel: 'noopener noreferrer', text: i.title || i.id }) : (i.title || i.id);
  return el('div', { class: 'card lead' }, el('div', null, badges), el('h3', null, title), el('div', { class: 'meta', text: meta }),
    i.advice ? el('div', { class: 'advice', text: '建議：' + i.advice + (i.nextDay ? '（追蹤日 ' + i.nextDay + '）' : '') }) : null,
    i.note ? el('div', { class: 'meta', text: '備註：' + i.note }) : null,
    el('div', { class: 'row' },
      (function () {
        const notePhone = extractPhoneFromNote(i.note);
        const canCall = !!(i.hasPhone || notePhone);
        return el('button', { type: 'button', class: 'primary', text: canCall ? '撥打電話' : '補電話', onclick: function () {
          if (notePhone) { triggerDirectCall(i.id, notePhone); return; }
          i.hasPhone ? dialSheet(i) : phoneSheet(i);
        } });
      })(),
      el('button', { type: 'button', text: '回報結果', onclick: function () { resultSheet(i); } }),
      el('button', { type: 'button', text: '已委託', onclick: function () { entrustSheet(i); } }),
      el('button', { type: 'button', text: '文案／紀錄', onclick: function () { detailSheet(i); } })),
    assignRow(i, function () { renderToday(); }));
}

function extractPhoneFromNote(note) {
  const s = String(note || '');
  const m = s.match(/(?:電話|手機|聯絡|Tel|TEL)[：:\s]*([0-9][0-9\-\s]{7,13}[0-9])/)
    || s.match(/(09\d{2}[-\s]?\d{3}[-\s]?\d{3})/)
    || s.match(/(0[2-8][-\s]?\d{3,4}[-\s]?\d{4})/);
  return m ? m[1].trim() : '';
}
function cleanTelNumber(phone) {
  return String(phone || '').replace(/[^0-9+*#]/g, '');
}
function triggerDirectCall(leadId, phone) {
  const clean = cleanTelNumber(phone);
  if (!clean) return false;
  try { sessionStorage.setItem('pendingCallLead', leadId); } catch (e) { /* ignore */ }
  window.location.href = 'tel:' + clean;
  return true;
}
async function dialSheet(i) {
  const r = await call('staff.phone.get', { id: i.id });
  if (!r) return;
  const phone = r.phone || extractPhoneFromNote(i.note);
  if (!phone) { phoneSheet(i); return; }
  const clean = cleanTelNumber(phone);
  triggerDirectCall(i.id, phone);
  const a = el('a', { class: 'telbtn', href: 'tel:' + clean, text: '若未自動撥出，點此撥給 ' + (i.ownerName || '房東') + '（' + phone + '）',
    onclick: function () { try { sessionStorage.setItem('pendingCallLead', i.id); } catch (e) { /* ignore */ } } });
  openSheet('撥打電話', el('div', null, el('p', { class: 'hint', text: '已喚起手機撥號。打完回到這裡，會自動跳出回報視窗。' }), a,
    el('div', { class: 'row' }, el('button', { type: 'button', text: '修改電話', onclick: function () { phoneSheet(i); } }), el('button', { type: 'button', text: '關閉', onclick: closeSheet }))));
}
function phoneSheet(i) {
  const inp = el('input', { inputmode: 'tel', placeholder: '0912345678' });
  openSheet('房東電話', el('div', null, el('p', { class: 'hint', text: '只有你和管理者看得到，修改都有紀錄。' }), el('label', null, '電話', inp),
    el('div', { class: 'row' }, el('button', { type: 'button', class: 'primary', text: '儲存', onclick: async function () {
      const r = await call('staff.phone.set', { id: i.id, phone: inp.value.trim() }, '已儲存');
      if (r) { closeSheet(); refreshCurrent(); }
    } }), el('button', { type: 'button', text: '取消', onclick: closeSheet }))));
}
const FULL_RESULTS = ['未接通', '接通－有興趣', '接通－考慮中', '接通－已約看', '接通－房東已自行租出', '接通－暫不需要', '接通－拒絕'];
function resultSheet(i) {
  let chosen = '';
  const extra = el('div');
  const note = el('textarea', { placeholder: '備註（選填）' });
  const sel = el('select', null, el('option', { value: '', text: '更多結果…' }), FULL_RESULTS.map(function (x) { return el('option', { value: x, text: x }); }));
  const submit = el('button', { type: 'button', class: 'primary', text: '送出', disabled: true, onclick: async function () {
    const body = { id: i.id, result: chosen, note: note.value.trim() };
    const ap = extra.querySelector('[name=appt]'), pl = extra.querySelector('[name=place]'), ro = extra.querySelector('[name=rentedOn]'), tm = extra.querySelector('[name=term]');
    if (ap && ap.value) body.appointmentAt = ap.value.replace('T', ' ');
    if (pl && pl.value) body.place = pl.value;
    if (ro && ro.value) body.rentedOn = ro.value;
    if (tm && tm.value) body.termMonths = Number(tm.value);
    submit.disabled = true;
    const r = await call('staff.call', body);
    submit.disabled = false;
    if (!r) return;
    closeSheet(); toast('已記錄。' + (r.advice ? '建議：' + r.advice : '') + (r.nextDay ? '（' + r.nextDay + '）' : ''));
    refreshCurrent();
  } });
  const pick = function (val) {
    chosen = val; submit.disabled = !val; extra.replaceChildren();
    if (val === '已約看' || val === '接通－已約看') extra.append(el('label', null, '看屋時間（選填，填了會排前一天與前一小時提醒）', el('input', { type: 'datetime-local', name: 'appt' })), el('label', null, '看屋地點（選填）', el('input', { name: 'place', placeholder: i.address || '' })));
    if (val === '接通－房東已自行租出') extra.append(el('label', null, '大約出租日（不確定可留空，系統會 7 天後再問）', el('input', { type: 'date', name: 'rentedOn' })), el('label', null, '租期（月，預設 12）', el('input', { type: 'number', name: 'term', min: '1', max: '60', placeholder: '12' })));
  };
  const quick = el('div', { class: 'quick' }, (i.quickResults || ['拒絕', '未接通', '有興趣', '暫不需要', '已約看']).map(function (k) {
    return el('button', { type: 'button', text: k, onclick: function () { sel.value = ''; pick(k); Array.prototype.forEach.call(quick.children, function (b) { b.classList.toggle('primary', b.textContent === k); }); } });
  }));
  sel.addEventListener('change', function () { Array.prototype.forEach.call(quick.children, function (b) { b.classList.remove('primary'); }); pick(sel.value); });
  openSheet('通話結果：' + (i.title || i.id), el('div', null, quick, el('label', null, '其他結果', sel), extra, el('label', null, '備註', note),
    el('div', { class: 'row' }, submit, el('button', { type: 'button', text: '取消', onclick: closeSheet }))));
}
function entrustSheet(i) {
  const dt = el('input', { type: 'date', value: todayLocal() });
  const m1 = el('input', { type: 'radio', name: 'em', value: '簽委託書', checked: true }), m2 = el('input', { type: 'radio', name: 'em', value: 'LINE同意' });
  openSheet('回報已委託（開發進來）', el('div', null,
    el('p', { class: 'hint', text: '房東同意委託招租才算：(a) 現場簽委託出租委託書，或 (b) 不簽，但你確認設備屋況後，用 LINE 把委託書內容傳給房東、房東回覆同意。LINE 由你本人手動傳，系統不會替你發任何訊息。' }),
    el('label', null, m1, '簽委託書'), el('label', null, m2, 'LINE同意'), el('label', null, '同意日期', dt),
    el('div', { class: 'row' }, el('button', { type: 'button', class: 'primary', text: '確認已委託', onclick: async function () {
      const r = await call('staff.markEntrusted', { id: i.id, method: m2.checked ? 'LINE同意' : '簽委託書', agreedOn: dt.value }, '已記錄為已委託');
      if (r) { closeSheet(); refreshCurrent(); }
    } }), el('button', { type: 'button', text: '取消', onclick: closeSheet }))));
}
async function copyText(t) {
  try { await navigator.clipboard.writeText(t); return true; } catch (e) {
    const ta = el('textarea', { style: 'position:fixed;opacity:0' }); ta.value = t; document.body.append(ta); ta.select();
    let ok = false; try { ok = document.execCommand('copy'); } catch (e2) { ok = false; } ta.remove(); return ok;
  }
}
async function detailSheet(i) {
  const r = await call('staff.leadDetail', { id: i.id });
  if (!r) return;
  const L = r.lead;
  openSheet(L.title || L.id, el('div', null,
    L.draft ? el('div', null, el('h3', { text: '私訊文案' }), el('div', { class: 'pre', text: L.draft }),
      el('div', { class: 'row' }, el('button', { type: 'button', class: 'primary', text: '複製文案', onclick: async function () { toast((await copyText(L.draft)) ? '已複製，請自己貼到 LINE／591 傳送' : '複製失敗，請長按文字手動複製', false); } })),
      el('p', { class: 'hint', text: '系統不會替你傳給房東，請你本人貼上送出。' })) : el('p', { class: 'hint', text: '沒有文案。' }),
    el('h3', { text: '通話紀錄' }),
    r.calls.length ? el('table', null, r.calls.map(function (c) { return el('tr', null, el('td', { text: c.at.slice(5, 16) }), el('td', { text: c.result }), el('td', { text: c.note || '' })); })) : el('p', { class: 'hint', text: '還沒有通話。' }),
    el('div', { class: 'row' }, el('button', { type: 'button', text: '關閉', onclick: closeSheet }))));
}
function manualAddSheet() {
  const f = el('form', null, ['url:591 連結（必填）', 'title:標題', 'area:地點', 'address:地址或路段', 'layout:格局坪數', 'cost:合計費用', 'ownerName:屋主名稱'].map(function (s) {
    const p = s.split(':'); return el('label', null, p[1], el('input', { name: p[0], required: p[0] === 'url' }));
  }), el('div', { class: 'row' }, el('button', { type: 'submit', class: 'primary', text: '加入' }), el('button', { type: 'button', text: '取消', onclick: closeSheet })));
  f.addEventListener('submit', async function (e) {
    e.preventDefault();
    const o = {}; new FormData(f).forEach(function (v, k) { o[k] = String(v).trim(); });
    const r = await call('staff.manualAdd', o);
    if (!r) return;
    closeSheet(); toast(r.duplicate ? '這筆已經在名單裡' : '已加入，等管理者審核'); renderToday();
  });
  openSheet('貼 591 連結加入', el('div', null, el('p', { class: 'hint', text: '591 自動抓取失敗時用。加入後要管理者核准文案，系統不會在 591 發任何東西。' }), f));
}
document.addEventListener('visibilitychange', function () {
  if (document.visibilityState !== 'visible' || !state.idToken || (state.page !== 'today' && state.page !== 'contacted')) return;
  let id = null; try { id = sessionStorage.getItem('pendingCallLead'); sessionStorage.removeItem('pendingCallLead'); } catch (e) { id = null; }
  const page = state.page;
  (page === 'contacted' ? renderContacted() : renderToday(true)).then(function () {
    if (state.page !== page) return;
    if (!id) return;
    api('staff.leadDetail', { id: id }).then(function (r) { if (r && r.ok) resultSheet({ id: id, title: r.lead.title, address: r.lead.address, quickResults: ['拒絕', '未接通', '有興趣', '暫不需要', '已約看'] }); });
  });
});

/* ---------- 已打追蹤（階段 28） ---------- */
const CONTACTED_FILTERS = [['all', '全部'], ['noanswer', '未接通'], ['connected', '有人接'], ['booked', '已約成'], ['entrusted', '已委託']];
state.ct = { q: '', filter: 'all', data: null };
function refreshCurrent() {
  if (state.page === 'contacted') { state.ct.data = null; renderContacted(false); }
  else renderToday();
}
async function renderContacted(keep) {
  if (!keep || !state.ct.data) {
    const redraw = function () { if (state.page === 'contacted') { state.ct.data = null; return renderContacted(false); } };
    const [r] = await Promise.all([apiCached('staff.contacted', {}, redraw), loadApprovedUsers(false, redraw)]);
    if (state.page !== 'contacted') return;
    if (!r || r.ok === false) {
      const msg = r && r.error === 'unknown_route' ? '後端尚未更新「已打追蹤」，請管理者更新 m2routes.gs 並重新部署。' : errText(r && r.error);
      setView(el('p', { class: 'err', text: msg })); return;
    }
    state.ct.data = r;
  }
  const data = state.ct.data;
  const search = el('input', { type: 'search', placeholder: '搜尋房東姓名、標題、地址、備註', value: state.ct.q });
  const chips = el('div', { class: 'chips' });
  const listBox = el('div');
  const countEl = el('p', { class: 'hint' });
  function matchQ(i, q) {
    if (!q) return true;
    return [i.ownerName, i.title, i.address, i.area, i.note, i.staffName].concat((i.recentCalls || []).map(function (c) { return c.note; }))
      .some(function (v) { return String(v || '').toLowerCase().indexOf(q) >= 0; });
  }
  function passFilter(i, f) {
    if (f === 'noanswer') return !i.connected;
    if (f === 'connected') return !!i.connected;
    if (f === 'booked') return !!i.booked;
    if (f === 'entrusted') return !!i.entrusted;
    return true;
  }
  function draw() {
    const q = state.ct.q.trim().toLowerCase();
    const base = data.items.filter(function (i) { return matchQ(i, q); });
    chips.replaceChildren.apply(chips, CONTACTED_FILTERS.map(function (f) {
      const n = base.filter(function (i) { return passFilter(i, f[0]); }).length;
      return el('button', { type: 'button', class: state.ct.filter === f[0] ? 'chip on' : 'chip', text: f[1] + ' ' + n, onclick: function () { state.ct.filter = f[0]; draw(); } });
    }));
    const shown = base.filter(function (i) { return passFilter(i, state.ct.filter); });
    countEl.textContent = (data.scope === 'all' ? '全部業務' : '我負責的') + '・共 ' + data.items.length + ' 位聯絡過的房東，目前顯示 ' + shown.length + ' 位';
    listBox.replaceChildren.apply(listBox, shown.length ? shown.map(contactedCard) : [el('div', { class: 'card' }, data.items.length ? '沒有符合條件的房東。' : '還沒有打過電話的房東。回報通話結果後，就會出現在這裡。')]);
  }
  search.addEventListener('input', function () { state.ct.q = search.value; draw(); });
  draw();
  setView(el('div', { class: 'card' }, el('h2', { text: '已打追蹤' }), search, chips, countEl,
      el('div', { class: 'row' }, el('button', { type: 'button', text: '重新整理', onclick: function () { forceRefresh(function () { return renderContacted(); }); } }))),
    listBox,
    el('p', { class: 'hint', text: '電話不會直接顯示在清單上；點「查看／撥打電話」才會顯示號碼，每次查看都有紀錄。' }));
}
function contactedCard(i) {
  const entrusted = !!i.entrusted;
  const badges = [
    el('span', { class: 'badge ' + (i.connected ? 'green' : 'red'), text: i.connected ? '✔ 有人接（已接通）' : '✘ 未接通' }),
    el('span', { class: 'badge ' + (i.booked ? 'green' : ''), text: i.booked ? '✔ 已約成' : '未約成' }),
    entrusted ? el('span', { class: 'badge green', text: '已委託' + (i.entrustMethod ? '（' + i.entrustMethod + '）' : '') }) : null,
    el('span', { class: 'badge', text: '狀態：' + (i.status || '-') }),
    i.nextDay ? el('span', { class: 'badge ' + (i.nextDay <= todayLocal() ? 'amber' : ''), text: '下次追蹤 ' + i.nextDay }) : null
  ];
  const meta = [i.area, i.address].filter(Boolean).join('・');
  const link = i.url ? el('a', { class: 'lnk591', href: i.url, target: '_blank', rel: 'noopener noreferrer', text: '🔗 開啟 591 物件頁' }) : el('span', { class: 'hint', text: '（沒有 591 連結）' });
  const calls = i.recentCalls || [];
  return el('div', { class: 'card lead ct' },
    el('div', null, badges),
    el('h3', null, i.title || i.id),
    meta ? el('div', { class: 'meta', text: meta }) : null,
    el('div', { class: 'ct-line' }, el('span', { class: 'ct-k', text: '591 連結' }), link),
    el('div', { class: 'ct-line' }, el('span', { class: 'ct-k', text: '房東姓名' }), el('span', { text: i.ownerName || '（未填）' })),
    el('div', { class: 'ct-line' }, el('span', { class: 'ct-k', text: '房東電話' }),
      (function () {
        const notePhone = extractPhoneFromNote(i.note);
        const canCall = !!(i.hasPhone || notePhone);
        return el('button', { type: 'button', class: 'primary small', text: notePhone ? ('📞 撥打 ' + notePhone) : (i.hasPhone ? '📞 撥打電話' : '＋ 補電話'), onclick: function () {
          if (notePhone) { triggerDirectCall(i.id, notePhone); return; }
          i.hasPhone ? dialSheet(i) : phoneSheet(i);
        } });
      })()),
    (isAdmin() || i.staffName) ? el('div', { class: 'ct-line' }, el('span', { class: 'ct-k', text: '負責業務' }), el('span', { text: i.staffName || '（未指派）' })) : null,
    el('div', { class: 'ct-line' }, el('span', { class: 'ct-k', text: '最後通話' }), el('span', { text: (i.lastCallAt ? i.lastCallAt.slice(0, 16) : '—') + '・' + (i.lastResult || '尚無結果') + '・共 ' + (i.callCount || 0) + ' 通' })),
    el('div', { class: 'note-box' }, el('b', { text: '備註：' }), i.note || '（無）'),
    calls.length ? el('div', { class: 'calls' }, el('div', { class: 'hint', text: '最近通話紀錄' }),
      el('table', null, calls.map(function (c) { return el('tr', null, el('td', { text: String(c.at || '').slice(5, 16) }), el('td', { text: c.result }), el('td', { text: c.note || '' })); }))) : null,
    el('div', { class: 'row' },
      el('button', { type: 'button', class: 'primary', text: '回報／補備註', onclick: function () { resultSheet(i); } }),
      entrusted ? null : el('button', { type: 'button', text: '已委託', onclick: function () { entrustSheet(i); } }),
      el('button', { type: 'button', text: '完整紀錄', onclick: function () { detailSheet(i); } })),
    assignRow(i, function () { renderContacted(false); }));
}

/* ---------- 明天條件 ---------- */
function parseList(raw) {
  return String(raw || '').split(/[、,，\s]+/).map(function (s) { return s.trim(); }).filter(Boolean);
}
function makeMultiSelect(opts) {
  const summary = el('summary');
  const listEl = el('div', { class: 'msel-list' });
  const box = el('details', { class: 'msel' }, summary, listEl);
  let items = [], allCb = null, cbs = [];
  function updateSummary() {
    if (allCb && allCb.checked) { summary.textContent = opts.allLabel; return; }
    const picked = cbs.filter(function (c) { return c.checked; }).map(function (c) { return c.value; });
    summary.textContent = picked.length ? picked.join('、') : (opts.emptyLabel || '請選擇');
  }
  function setOptions(newItems, initialRaw) {
    items = newItems.slice();
    listEl.replaceChildren();
    cbs = [];
    const tokens = parseList(initialRaw);
    const isAll = !tokens.length ? !!opts.defaultAll : (tokens.indexOf('全部') >= 0 || tokens.indexOf('全部都抓') >= 0 || (items.length && items.every(function (x) { return tokens.indexOf(x) >= 0; })));
    allCb = el('input', { type: 'checkbox', checked: isAll });
    allCb.addEventListener('change', function () {
      if (allCb.checked) cbs.forEach(function (c) { c.checked = false; });
      updateSummary();
    });
    listEl.append(el('label', { class: 'msel-all' }, allCb, opts.allLabel));
    items.forEach(function (name) {
      const cb = el('input', { type: 'checkbox', value: name, checked: !isAll && tokens.indexOf(name) >= 0 });
      cb.addEventListener('change', function () {
        if (cb.checked && allCb) allCb.checked = false;
        if (!cbs.some(function (c) { return c.checked; }) && allCb && opts.fallbackAll) allCb.checked = true;
        updateSummary();
      });
      cbs.push(cb);
      listEl.append(el('label', null, cb, name));
    });
    updateSummary();
  }
  function getValue() {
    if (allCb && allCb.checked) return opts.allValue !== undefined ? opts.allValue : items.join('、');
    return cbs.filter(function (c) { return c.checked; }).map(function (c) { return c.value; }).join('、');
  }
  setOptions(opts.items || [], opts.initial || '');
  return { el: box, setOptions: setOptions, getValue: getValue };
}
async function renderCond(dayArg) {
  const day = typeof dayArg === 'string' ? dayArg : tomorrowLocal();
  const r = await apiCached('staff.conditionGet', { day: day }, function () {
    // 使用者正在填表時不重繪，避免蓋掉尚未送出的內容
    if (state.page === 'cond' && !userBusyEditing()) renderCond(day);
  });
  if (state.page !== 'cond') return;
  if (!r || r.ok === false) { setView(el('p', { class: 'err', text: errText(r && r.error) })); return; }
  const m = r.mine || {}, d = r.defaultCondition || {};
  const v = function (k) { return m[k] !== undefined && m[k] !== '' && m[k] !== null ? m[k] : ''; };
  const typeSel = makeMultiSelect({
    items: PROPERTY_TYPES,
    initial: v('type') || d.type || '全部',
    allLabel: '全部（6 種房型全抓）',
    allValue: '全部',
    defaultAll: true,
    fallbackAll: true
  });
  const cities = Object.keys(CITY_AREAS);
  const initAreaRaw = v('area') || d.area || '桃園區、龜山區';
  const initTokens = parseList(initAreaRaw);
  let initCity = cities[0];
  cities.forEach(function (c) {
    if (CITY_AREAS[c].some(function (a) { return initTokens.indexOf(a) >= 0; })) initCity = c;
  });
  const citySel = el('select', { name: 'city' }, cities.map(function (c) { return el('option', { value: c, text: c, selected: c === initCity }); }));
  const areaSel = makeMultiSelect({
    items: CITY_AREAS[initCity],
    initial: initAreaRaw,
    allLabel: '全部（全' + initCity + '）',
    emptyLabel: '請選擇行政區',
    defaultAll: false,
    fallbackAll: false
  });
  citySel.addEventListener('change', function () {
    const c = citySel.value;
    areaSel.setOptions(CITY_AREAS[c] || [], '');
  });
  const f = el('form', { class: 'card' }, el('h2', { text: '填開發條件' }),
    el('label', null, '適用日', el('input', { type: 'date', name: 'day', value: r.day, min: tomorrowLocal() })),
    el('div', { class: 'field' }, el('span', { class: 'field-lbl', text: '物件類型（點選展開可複選）' }), typeSel.el),
    el('label', null, '縣市', citySel),
    el('div', { class: 'field' }, el('span', { class: 'field-lbl', text: '行政區（點選展開可複選）' }), areaSel.el),
    el('label', null, '租金上限（空白＝不限）', el('input', { name: 'rentMax', inputmode: 'numeric', value: v('rentMax') })),
    el('label', null, '範圍公里（空白＝用行政區）', el('input', { name: 'km', inputmode: 'decimal', value: v('km') })),
    el('label', null, '想要的筆數（空白＝不限）', el('input', { name: 'count', inputmode: 'numeric', value: v('count') })),
    el('label', null, '備註', el('input', { name: 'note', value: v('note') })),
    el('label', null, el('input', { type: 'checkbox', name: 'paused', checked: !!m.paused }), '這天暫停開發'),
    el('div', { class: 'row' }, el('button', { type: 'submit', class: 'primary', text: '送出' })));
  f.elements.day.addEventListener('change', function () { renderCond(f.elements.day.value); });
  f.addEventListener('submit', async function (e) {
    e.preventDefault();
    const fd = f.elements;
    const areaVal = areaSel.getValue();
    if (!fd.paused.checked && !areaVal) { toast('請至少選擇一個行政區', true); return; }
    const res = await call('staff.condition', { day: fd.day.value, type: typeSel.getValue(), area: areaVal, rentMax: fd.rentMax.value.trim(), km: fd.km.value.trim(),
      count: fd.count.value.trim(), note: fd.note.value.trim(), paused: fd.paused.checked }, '已儲存');
    if (res) renderCond(fd.day.value);
  });
  setView(el('div', { class: 'card' }, el('h3', { text: '怎麼運作' }),
    el('p', { class: 'hint', text: '截止時間每天 ' + r.deadline + '。沒填就套用預設條件' + (r.defaultCondition ? '（' + (d.area || '') + '；' + (d.type || '') + '；租金不限、筆數不限）' : '（目前沒有啟用的預設條件）') + '。' + (r.allowed ? '' : '這天已超過截止：' + errText(r.reason)) })), f);
}

/* ---------- 約看 ---------- */
async function renderAppts() {
  const r = await apiCached('staff.appointments', {}, function () { if (state.page === 'appts') renderAppts(); });
  if (state.page !== 'appts') return;
  if (!r || r.ok === false) { setView(el('p', { class: 'err', text: errText(r && r.error) })); return; }
  setView(el('div', { class: 'card' }, el('h2', { text: '約看行程' }),
    r.items.length ? el('table', null, r.items.map(function (a) { return el('tr', null, el('td', { text: a.start.slice(5, 16) }), el('td', { text: a.title || a.leadId }), el('td', { text: a.place }), el('td', { text: a.status })); })) : el('p', { class: 'hint', text: '目前沒有約看。通話結果選「已約看」並填看屋時間就會出現在這裡。' })));
}

/* ---------- 成效 ---------- */
async function renderDash(period) {
  period = typeof period === 'string' ? period : 'week';
  const r = await apiCached('staff.dashboard', { period: period }, function () { if (state.page === 'dash') renderDash(period); });
  if (state.page !== 'dash') return;
  if (!r || r.ok === false) { setView(el('p', { class: 'err', text: errText(r && r.error) })); return; }
  const t = r.total || {};
  setView(goalCard(r),
    el('div', { class: 'row' }, [['today', '今天'], ['week', '本週'], ['month', '本月']].map(function (p) { return el('button', { type: 'button', class: period === p[0] ? 'primary' : '', text: p[1], onclick: function () { renderDash(p[0]); } }); })),
    el('div', { class: 'card' }, el('h3', { text: r.from + ' ～ ' + r.to }),
      el('p', { text: '撥打 ' + (t.calls || 0) + '　接通 ' + (t.connected || 0) + '（' + (t.rate || 0) + '%）　有興趣 ' + (t.interested || 0) + '　約看 ' + (t.viewing || 0) + '　已委託 ' + (t.signed || 0) })),
    (r.per && r.per.length > 1) ? el('div', { class: 'card' }, el('table', null, el('tr', null, ['業務', '撥打', '接通率', '委託', '今日'].map(function (h) { return el('th', { text: h }); })),
      r.per.map(function (x) { return el('tr', null, el('td', { text: x.name || x.email }), el('td', { text: x.calls }), el('td', { text: x.rate + '%' }), el('td', { text: x.signed }), el('td', { text: (x.current != null ? x.current : '-') + '/' + (x.goal != null ? x.goal : '-') })); }))) : null);
}

/* ---------- 管理者：總覽 ---------- */
async function renderOverview() {
  const r = await apiCached('admin.overview', {}, function () { if (state.page === 'a-over') renderOverview(); });
  if (state.page !== 'a-over') return;
  if (!r || r.ok === false) { setView(el('p', { class: 'err', text: errText(r && r.error) })); return; }
  const kv = function (label, n, page) { return el('button', { type: 'button', class: n ? 'primary' : '', text: label + ' ' + n, onclick: function () { go(page); } }); };
  setView(el('div', { class: 'card' }, el('h2', { text: '今日總覽 ' + r.today }), el('div', { class: 'row' },
    kv('待審文案', r.pendingLeads, 'a-leads'), kv('已核准待貼', r.approvedToSend, 'a-leads'), kv('待核准帳號', r.pendingUsers, 'a-users'), kv('未回提問', r.openQuestions, 'a-over')),
    el('p', { class: 'hint', text: r.sendEnabled ? '推播／寄信：已開啟' : '推播／寄信：目前關閉（M2 測試階段，不會對外發送）' })),
    el('div', { class: 'card' }, el('h3', { text: '業務進度' + (r.pastScan ? '' : '（尚未到掃描時間）') }),
      r.people.length ? el('table', null, el('tr', null, ['業務', '今日', '建議通數', '名單', '已開'].map(function (h) { return el('th', { text: h }); })),
        r.people.map(function (p) { return el('tr', { style: p.red ? 'color:#b42318;font-weight:700' : '' }, el('td', { text: p.name + (p.red ? ' ⚠' : '') }), el('td', { text: p.current + '/' + p.goal }), el('td', { text: p.suggestedCalls }), el('td', { text: p.worklistCount }), el('td', { text: p.opened ? '是' : '否' })); })) : el('p', { class: 'hint', text: '還沒有已開通的業務。' })),
    r.openQuestions ? await questionsCard() : null);
}
async function questionsCard() {
  const r = await apiCached('admin.questions', {}, function () { if (state.page === 'a-over') renderOverview(); });
  if (!r || r.ok === false) return null;
  return el('div', { class: 'card' }, el('h3', { text: '未回提問' }), r.items.map(function (q) {
    return el('div', null, el('div', { text: q.by + '：' + q.text }), el('div', { class: 'hint', text: q.at + (q.leadId ? '　' + q.leadId : '') }),
      el('button', { type: 'button', text: '標記已回', onclick: async function () { if (await call('admin.answerQuestion', { id: q.id }, '已標記')) renderOverview(); } }));
  }));
}

/* ---------- 管理者：審核 ---------- */
function leadsEdited() {
  try {
    return Array.prototype.some.call($('view').querySelectorAll('textarea'), function (t) { return t.value !== (t.defaultValue || ''); });
  } catch (e) { return false; }
}
async function renderLeads() {
  const redraw = function () {
    // 審核頁有可編輯的文案，只要有任何輸入框內容被改過就不自動重繪
    if (state.page !== 'a-leads' || leadsEdited()) return;
    renderLeads();
  };
  const [r] = await Promise.all([apiCached('admin.leads', {}, redraw), loadApprovedUsers(false, redraw)]);
  if (state.page !== 'a-leads') return;
  if (!r || r.ok === false) { setView(el('p', { class: 'err', text: errText(r && r.error) })); return; }
  const cards = r.items.map(function (l) {
    const ta = el('textarea', { text: l.draft || '' }); ta.value = l.draft || '';
    const pending = l.status === '待核准文案';
    return el('div', { class: 'card lead' }, el('div', null, el('span', { class: 'badge ' + (pending ? 'amber' : 'green'), text: l.status }), el('span', { class: 'badge', text: l.source || '' })),
      el('h3', null, l.url ? el('a', { href: l.url, target: '_blank', rel: 'noopener noreferrer', text: l.title || l.id }) : (l.title || l.id)),
      el('div', { class: 'meta', text: [l.area, l.address, l.layout, l.cost ? '$' + l.cost : '', l.salesName ? '負責 ' + l.salesName : '未指派'].filter(Boolean).join('・') }),
      el('label', null, '私訊文案（可修改後核准）', ta),
      el('div', { class: 'row' }, pending ? [
        el('button', { type: 'button', class: 'primary', text: '核准', onclick: async function () { if (await call('admin.approveLead', { id: l.id, draft: ta.value }, '已核准')) renderLeads(); } }),
        el('button', { type: 'button', text: '略過', onclick: async function () { if (await call('admin.skipLead', { id: l.id }, '已略過')) renderLeads(); } })
      ] : [
        el('button', { type: 'button', text: '複製文案', onclick: async function () { toast((await copyText(ta.value)) ? '已複製，請自己貼上送出' : '複製失敗', false); } }),
        el('button', { type: 'button', class: 'primary', text: '我已手動貼出（標記已留言）', onclick: async function () { if (await call('admin.markCommented', { id: l.id }, '已標記已留言')) renderLeads(); } })
      ]),
      assignRow(l, function () { renderLeads(); }));
  });
  const idIn = el('input', { placeholder: 'HL-12345678' }), toIn = el('input', { placeholder: '業務姓名或信箱' });
  const pendingN = r.items.filter(function (l) { return l.status === '待核准文案'; }).length;
  const approveAll = pendingN > 0 ? el('div', { class: 'card approve-all' },
    el('button', { type: 'button', class: 'primary approve-all-btn', text: '全部核准（' + pendingN + ' 筆）', onclick: async function () {
      if (!window.confirm('確定要一次核准目前全部 ' + pendingN + ' 筆待審名單嗎？核准後將進入 591 私訊發送佇列。')) return;
      const res = await call('admin.approveAllLeads', {}, '已全部核准');
      if (res) renderLeads();
    } }),
    el('p', { class: 'hint', text: '一次核准目前全部待審文案；核准前請先確認各筆文案內容。' })) : null;
  setView(el('div', { class: 'card' }, el('h2', { text: '文案審核（' + r.total + '）' }), el('p', { class: 'hint', text: '核准後系統會自動透過你的 591 帳號送出「向屋主提問」並標記已留言；也可直接下拉指派給業務。' })), approveAll, cards,
    el('div', { class: 'card' }, el('h3', { text: '改派名單' }), el('label', null, '列ID', idIn), el('label', null, '改派給', toIn),
      el('button', { type: 'button', text: '改派', onclick: async function () { if (await call('admin.reassign', { id: idIn.value.trim(), to: toIn.value.trim() }, '已改派')) { idIn.value = ''; toIn.value = ''; } } })));
}

/* ---------- 管理者：帳號 ---------- */
async function renderUsers() {
  const r = await apiCached('admin.users', {}, function () { if (state.page === 'a-users') renderUsers(); });
  if (state.page !== 'a-users') return;
  if (!r || r.ok === false) { setView(el('p', { class: 'err', text: errText(r && r.error) })); return; }
  setView(el('div', { class: 'card' }, el('h2', { text: '帳號核准' }), el('p', { class: 'hint', text: '新人用 Google 登入註冊後會出現在這裡，核准才能使用。' }),
    r.items.map(function (u) {
      return el('div', { class: 'card' }, el('strong', { text: u.name }), ' ', el('span', { class: 'badge', text: u.role }), el('span', { class: 'badge ' + (u.status === '已核准' ? 'green' : (u.status === '待核准' ? 'amber' : 'red')), text: u.status }),
        el('div', { class: 'hint', text: u.email + (u.notifyStatus ? '　通知：' + u.notifyStatus : '') }),
        el('div', { class: 'row' }, u.status !== '已核准' ? el('button', { type: 'button', class: 'primary', text: '核准', onclick: async function () { state.approvedUsers = null; if (await call('admin.approveUser', { email: u.email, role: u.role === 'admin' ? 'admin' : 'sales' }, '已核准')) renderUsers(); } }) : null,
          (u.status === '已核准' && u.email !== state.email) ? el('button', { type: 'button', class: 'danger', text: '停用', onclick: async function () { if (confirm('確定停用 ' + u.name + '？')) { state.approvedUsers = null; if (await call('admin.disableUser', { email: u.email }, '已停用')) renderUsers(); } } }) : null));
    })));
}

/* ---------- 管理者：紀錄、設定 ---------- */
async function renderAudit() {
  const r = await api('admin.audit', { limit: 100 });
  if (state.page !== 'a-audit') return;
  if (!r || r.ok === false) { setView(el('p', { class: 'err', text: errText(r && r.error) })); return; }
  setView(el('div', { class: 'card' }, el('h2', { text: '操作紀錄（最近 100 筆）' }), el('p', { class: 'hint', text: '電話一律不會寫進紀錄。' }),
    el('table', null, r.items.map(function (a) { return el('tr', null, el('td', { text: String(a.at).slice(5, 16) }), el('td', { text: a.action }), el('td', { text: (a.actor || '').split('@')[0] }), el('td', { text: a.entityId })); }))));
}
async function renderSettings() {
  const r = await api('admin.settings', {});
  if (state.page !== 'a-set') return;
  if (!r || r.ok === false) { setView(el('p', { class: 'err', text: errText(r && r.error) })); return; }
  setView(el('div', { class: 'card' }, el('h2', { text: '系統設定' }), el('p', { class: 'hint', text: '例如 daily_signed_goal（每人每天目標，預設 2）、call_cap_min／max（建議通數上下限）、behind_check_time（午後補單時間）。' }),
    r.items.filter(function (s) { return s.key.indexOf('first_sweep_done:') !== 0 && s.key !== 'behind_check_ran_on'; }).map(function (s) {
      const inp = el('input', { value: s.value });
      return el('label', null, s.key + (s.note ? '（' + s.note + '）' : ''), inp, el('button', { type: 'button', text: '儲存', onclick: async function () { await call('admin.setSetting', { key: s.key, value: inp.value.trim() }, '已儲存'); } }));
    })));
}

/* ---------- 通知與安裝 ---------- */
async function enablePush() {
  const msg = $('pushMsg');
  try {
    if (!('serviceWorker' in navigator) || !('Notification' in window)) { msg.textContent = platform() === 'ios' ? 'iPhone 要先「加入主畫面」，從主畫面圖示開啟後才能開推播（需 iOS 16.4 以上）。' : '這個瀏覽器不支援網頁推播。'; return; }
    if (platform() === 'ios' && !isStandalone()) { msg.textContent = '請先用 Safari「分享 → 加入主畫面」，再從主畫面圖示開啟本頁後按這個按鈕。'; return; }
    if (!CFG.FIREBASE || !CFG.FIREBASE.projectId || !CFG.VAPID_PUBLIC_KEY) { msg.textContent = 'config.js 尚未填入 Firebase 設定與 VAPID 公開金鑰。'; return; }
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') { msg.textContent = '你沒有允許通知。請到手機設定 → 通知 → 心巢開發 開啟。'; return; }
    const reg = await navigator.serviceWorker.register('firebase-messaging-sw.js');
    await navigator.serviceWorker.ready;
    const A = await import('https://www.gstatic.com/firebasejs/' + FB_VERSION + '/firebase-app.js');
    const M = await import('https://www.gstatic.com/firebasejs/' + FB_VERSION + '/firebase-messaging.js');
    if (!(await M.isSupported())) { msg.textContent = '這個瀏覽器不支援 Firebase 推播。'; return; }
    const app = A.getApps().length ? A.getApp() : A.initializeApp(CFG.FIREBASE);
    const messaging = M.getMessaging(app);
    const token = await M.getToken(messaging, { vapidKey: CFG.VAPID_PUBLIC_KEY, serviceWorkerRegistration: reg });
    if (!token) { msg.textContent = '拿不到推播代碼，請稍後再試。'; return; }
    M.onMessage(messaging, function (p) { const d = (p && p.data) || {}; toast((d.title || '通知') + '：' + (d.body || '')); });
    const r = await call('staff.registerPush', { token: token, platform: platform() + (isStandalone() ? '-pwa' : '-web') }, '已開啟推播');
    msg.textContent = r ? '已開啟。目前系統仍在測試階段，管理者開啟發送後才會收到通知。' : '註冊失敗，請再按一次。';
  } catch (e) { msg.textContent = '開啟失敗：' + (e && e.message ? e.message : e); }
}
function renderMore() {
  const p = platform();
  const q = el('textarea', { placeholder: '想問管理者的事（只有管理者看得到）' });
  setView(el('div', { class: 'card' }, el('h2', { text: '推播通知' }),
    el('p', { class: 'hint', text: '狀態：' + ('Notification' in window ? ('權限 ' + Notification.permission) : '不支援') + '；' + (isStandalone() ? '已從主畫面開啟' : '尚未從主畫面開啟') }),
    el('button', { type: 'button', class: 'primary', text: '開啟網頁推播', onclick: enablePush }), el('p', { id: 'pushMsg', class: 'err' })),
    el('div', { class: 'card' }, el('h2', { text: '安裝到手機主畫面' }),
      p !== 'android' ? el('div', null, el('h3', { text: 'iPhone（iOS 16.4 以上）' }), el('ol', null, el('li', { text: '用 Safari 開這個網址（不要用 LINE 或 Chrome 內建瀏覽器）' }), el('li', { text: '點下方「分享」按鈕 → 「加入主畫面」→ 「加入」' }), el('li', { text: '從主畫面「心巢開發」圖示打開，再到本頁按「開啟網頁推播」並選允許' }))) : null,
      p !== 'ios' ? el('div', null, el('h3', { text: 'Android（Chrome）' }), el('ol', null, el('li', { text: '用 Chrome 開這個網址' }), el('li', { text: '右上角 ⋮ → 「安裝應用程式」或「加到主畫面」' }), el('li', { text: '從主畫面圖示打開，再按「開啟網頁推播」並選允許' }))) : null),
    el('div', { class: 'card' }, el('h2', { text: '問管理者' }), q, el('div', { class: 'row' }, el('button', { type: 'button', text: '送出', onclick: async function () {
      if (!q.value.trim()) return; if (await call('staff.question', { text: q.value.trim() }, '已送出')) q.value = '';
    } }))),
    el('div', { class: 'card' }, el('p', { class: 'hint', text: '版本：M2。系統不會自動傳訊息給房東；LINE 與私訊都由你本人手動發送。' })));
}

/* ---------- 啟動 ---------- */
$('formRegister').addEventListener('submit', async function (e) {
  e.preventDefault();
  const fd = new FormData(e.target);
  const r = await api('me.register', { name: String(fd.get('name')).trim(), phone: String(fd.get('phone')).trim() });
  noteApiWrite('me.register', r);
  $('registerMsg').textContent = (!r || r.ok === false) ? errText(r && r.error) : '';
  if (r && r.ok) afterLogin();
});
$('btnRecheck').addEventListener('click', afterLogin);
$('btnReregister').addEventListener('click', function () { $('regEmail').textContent = state.email; show('screenDisabled', false); show('screenRegister', true); });
$('btnLogout').addEventListener('click', function () { logoutUi(''); });
$('sheetMask').addEventListener('click', closeSheet);
if ('serviceWorker' in navigator) window.addEventListener('load', function () { navigator.serviceWorker.register('firebase-messaging-sw.js').catch(function () { /* 安裝體驗用，失敗不影響使用 */ }); });
if (!configOk()) show('screenSetup', true);
else { show('screenLogin', true); initGoogle(); }
