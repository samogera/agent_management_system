'use strict';
/* Sub-Agent Manager — browser app (no build step, no framework). */

// ---------- small helpers ----------
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
const MAX_BYTES = 5 * 1024 * 1024;
const ALLOWED = ['pdf', 'jpg', 'jpeg', 'png', 'doc', 'docx', 'xls', 'xlsx'];
const extOf = name => (String(name).split('.').pop() || '').toLowerCase();
const fmtBytes = b => b >= 1048576000 ? +(b / 1073741824).toFixed(2) + ' GB' : b >= 1048576 ? +(b / 1048576).toFixed(1) + ' MB' : b >= 1024 ? Math.round(b / 1024) + ' KB' : b + ' B';
const parseDate = s => new Date(String(s).replace(' ', 'T') + (String(s).includes('Z') ? '' : 'Z'));
const fmtDate = s => {
  const d = parseDate(s); const now = new Date();
  const days = Math.floor((now - d) / 86400000);
  if (days < 1 && d.getDate() === now.getDate()) return 'today';
  if (days < 2) return 'yesterday';
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric' });
};
const STATUS_COLOR = { Active: '#1d1d1f', Suspended: '#d97706', Closed: '#a1a1a6' };
const DOT_COLOR = { Active: '#34c759', Suspended: '#ff9f0a', Closed: '#aeaeb2' };
const KENYA = [[-4.8, 33.8], [5.1, 42.0]];
const TILE_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const TILE_ATTR = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';

const I = {
  home: '<span class="ico ico-home" aria-hidden="true"></span>',
  users: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.8-3.6 3.4-5.5 6.5-5.5s5.7 1.9 6.5 5.5"/><path d="M16 4.6a3.5 3.5 0 0 1 0 6.8M18 14.8c1.9.7 3.1 2.4 3.5 5.2"/></svg>',
  folder: '<span class="ico ico-folder" aria-hidden="true"></span>',
  plus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>',
  search: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>',
  map: '<span class="ico ico-map" aria-hidden="true"></span>',
  list: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01"/></svg>',
  pin: '<span class="ico ico-pin" aria-hidden="true"></span>',
  lock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>',
  x: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg>',
  chev: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="m9 6 6 6-6 6"/></svg>',
  down: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4v11M7 10l5 5 5-5M5 20h14"/></svg>',
  up: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 16V5M7 10l5-5 5 5M5 20h14"/></svg>',
  edit: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M4 20h4L19 9l-4-4L4 16z"/></svg>',
  phone: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2"/></svg>',
  doc: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M14 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8z"/><path d="M14 3v5h5M9 13h6M9 17h4"/></svg>',
  gps: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/></svg>',
  bell: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M6 8a6 6 0 0 1 12 0c0 7 3 8 3 8H3s3-1 3-8"/><path d="M10.3 20a2 2 0 0 0 3.4 0"/></svg>',
  menu: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 7h16M4 12h16M4 17h16"/></svg>',
  logout: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 17l5-5-5-5M15 12H4"/></svg>',
  gear: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg>',
  trash: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg>',
  zoom: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5M11 8v6M8 11h6"/></svg>',
};

function toast(msg, isErr = false) {
  const t = $('#toast');
  t.textContent = msg; t.className = 'show' + (isErr ? ' err' : '');
  clearTimeout(toast.t); toast.t = setTimeout(() => { t.className = ''; }, 3200);
}

async function api(path, opts = {}) {
  const init = { method: opts.method || 'GET', headers: { ...(opts.headers || {}) }, credentials: 'same-origin' };
  if (opts.json !== undefined) { init.headers['Content-Type'] = 'application/json'; init.body = JSON.stringify(opts.json); }
  if (opts.form) init.body = opts.form;
  const res = await fetch(path, init);
  let data = null;
  try { data = await res.json(); } catch { /* empty body */ }
  if (res.status === 401 && path !== '/api/login' && !init.headers['X-Link-Token']) { state.me = null; renderLogin(); throw Object.assign(new Error('Please sign in.'), { status: 401 }); }
  if (!res.ok) throw Object.assign(new Error((data && data.error) || 'Something went wrong.'), { status: res.status, field: data && data.field });
  return data;
}

// Upload with progress (fetch has no upload progress).
function upload(path, form, onProgress, headers = {}) {
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open('POST', path);
    Object.entries(headers).forEach(([k, v]) => x.setRequestHeader(k, v));
    x.upload.onprogress = e => e.lengthComputable && onProgress && onProgress(e.loaded / e.total);
    x.onload = () => {
      let d = null; try { d = JSON.parse(x.responseText); } catch { /* ignore */ }
      if (x.status >= 200 && x.status < 300) resolve(d);
      else reject(Object.assign(new Error((d && d.error) || 'Upload failed.'), { status: x.status }));
    };
    x.onerror = () => reject(new Error('Upload failed. Check your connection.'));
    x.send(form);
  });
}

function checkLocalFile(file) {
  if (!ALLOWED.includes(extOf(file.name))) return 'Only PDF, JPG, PNG, Word and Excel files.';
  if (file.size > MAX_BYTES) return `Too large (${fmtBytes(file.size)}). Max 5 MB.`;
  if (file.size === 0) return 'The file is empty.';
  return null;
}

const MIME = { pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', doc: 'application/msword', xls: 'application/vnd.ms-excel',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' };

// Send a file as a new document (agentId) or a new version (docId).
// On Vercel the file goes straight to private Blob storage, then the app checks and records it.
async function sendDocument({ agentId, docId, file, categoryId, newCategory, title, onProgress, linkToken }) {
  const fields = {};
  const headers = linkToken ? { 'X-Link-Token': linkToken } : {};
  if (!docId) { if (newCategory) fields.new_category = newCategory; else fields.category_id = categoryId; if (title) fields.title = title; }
  if (state.config.uploadMode === 'direct') {
    const { upload: blobUpload } = await import('/vendor/blob-client.js');
    const ext = extOf(file.name);
    const pathname = `docs/${crypto.randomUUID()}.${ext}`;
    await blobUpload(pathname, file, {
      access: 'private', handleUploadUrl: '/api/uploads/token', contentType: MIME[ext], headers,
      onUploadProgress: p => onProgress && onProgress(p.percentage / 100),
    });
    const target = linkToken ? '/api/link/documents/confirm' : docId ? `/api/documents/${docId}/versions/confirm` : `/api/agents/${agentId}/documents/confirm`;
    return api(target, { method: 'POST', headers, json: { ...fields, pathname, original_name: file.name } });
  }
  const fd = new FormData();
  Object.entries(fields).forEach(([k, v]) => fd.append(k, v));
  fd.append('file', file);
  const target = linkToken ? '/api/link/documents' : docId ? `/api/documents/${docId}/versions` : `/api/agents/${agentId}/documents`;
  return upload(target, fd, onProgress, headers);
}

const hasLeaflet = () => typeof window.L !== 'undefined' && typeof window.L.map === 'function';
const tiles = () => L.tileLayer(TILE_URL, { attribution: TILE_ATTR, maxZoom: 19, className: 'soft-tiles', referrerPolicy: 'strict-origin-when-cross-origin' });
const pinIcon = (color = '#1d1d1f', size = 30) => L.divIcon({
  className: 'pin', iconSize: [size, size * 1.27], iconAnchor: [size / 2, size * 1.27], popupAnchor: [0, -size],
  html: `<svg width="${size}" height="${size * 1.27}" viewBox="0 0 30 38"><path d="M15 37C6 26 1 20 1 14a14 14 0 1 1 28 0c0 6-5 12-14 23z" fill="${color}" stroke="#fff" stroke-width="2.5"/><circle cx="15" cy="14" r="5" fill="#fff"/></svg>`,
});

// ---------- state & routing ----------
const state = { me: null, config: { uploadMode: 'server' }, agents: null, categories: null, cleanup: [] };

function invalidate() { state.agents = null; state.categories = null; }
async function getAgents() { if (!state.agents) state.agents = await api('/api/agents'); return state.agents; }
async function getCategories() { if (!state.categories) state.categories = await api('/api/categories'); return state.categories; }

function go(hash) { if (location.hash === hash) route(); else location.hash = hash; }

async function route() {
  if (!state.me) return;
  state.cleanup.forEach(fn => { try { fn(); } catch { /* ignore */ } });
  state.cleanup = [];
  closeModal();
  const h = location.hash.replace(/^#/, '') || '/';
  const parts = h.split('?')[0].split('/').filter(Boolean);
  const params = new URLSearchParams(h.split('?')[1] || '');
  $$('.nav a').forEach(a => a.classList.toggle('active', a.dataset.nav === (parts[0] || 'home')));
  $('.shell')?.classList.remove('nav-open');
  const view = $('#view');
  view.innerHTML = '<div class="empty">Loading…</div>';
  window.scrollTo(0, 0);
  try {
    if (!parts.length) await viewHome(view);
    else if (parts[0] === 'agents' && parts[1] === 'new') await viewAgentForm(view);
    else if (parts[0] === 'agents' && parts[1]) await viewAgent(view, Number(parts[1]), params);
    else if (parts[0] === 'agents') await viewAgents(view, params);
    else if (parts[0] === 'documents') await viewDocuments(view, params);
    else if (parts[0] === 'settings') await viewSettings(view);
    else view.innerHTML = '<div class="empty">Page not found. <a href="#/">Go home</a></div>';
  } catch (e) {
    if (e.status !== 401) view.innerHTML = `<div class="empty">${esc(e.message)}</div>`;
  }
}

// ---------- login ----------
function renderLogin() {
  $('#app').innerHTML = `
  <div class="login"><form class="card" id="loginForm" novalidate>
    <div><img class="login-logo" src="/favicon.svg" alt="" width="52" height="52"><h1>Sub-Agent Manager</h1><p class="muted" style="margin:4px 0 0">Sign in to continue</p></div>
    <div class="field"><label for="le">Email</label><input class="input" id="le" type="email" autocomplete="username" required></div>
    <div class="field"><label for="lp">Password</label><input class="input" id="lp" type="password" autocomplete="current-password" required></div>
    <div id="lerr" class="error-box" hidden></div>
    ${state.config.setupNeeded ? '<p class="muted" style="margin:0;font-size:13px">No account exists yet. Create one with <code>npm run create-user</code>.</p>' : ''}
    <button class="btn primary block" type="submit">Sign in</button>
  </form></div>`;
  $('#le').focus();
  $('#loginForm').addEventListener('submit', async e => {
    e.preventDefault();
    const btn = e.target.querySelector('button'); btn.disabled = true;
    try {
      state.me = await api('/api/login', { method: 'POST', json: { email: $('#le').value, password: $('#lp').value } });
      renderShell(); route();
    } catch (err) { const box = $('#lerr'); box.textContent = err.message; box.hidden = false; btn.disabled = false; }
  });
}

function renderSetup() {
  $('#app').innerHTML = `
  <div class="login"><form class="card" id="setupForm" novalidate>
    <div><h1>Welcome</h1><p class="muted" style="margin:4px 0 0">Create the admin account. You need the one-time setup code.</p></div>
    <div class="field"><label for="sc">Setup code</label><input class="input" id="sc" autocomplete="one-time-code" required></div>
    <div class="field"><label for="sn">Your name</label><input class="input" id="sn" autocomplete="name"></div>
    <div class="field"><label for="se">Email</label><input class="input" id="se" type="email" autocomplete="username" required></div>
    <div class="field"><label for="sp">Password <span class="muted">(at least 10 characters)</span></label><input class="input" id="sp" type="password" autocomplete="new-password" required minlength="10"></div>
    <div id="serr" class="error-box" hidden></div>
    <button class="btn primary block" type="submit">Create account</button>
  </form></div>`;
  $('#sc').focus();
  $('#setupForm').addEventListener('submit', async e => {
    e.preventDefault();
    const btn = e.target.querySelector('button'); btn.disabled = true;
    try {
      state.me = await api('/api/setup', { method: 'POST', json: { code: $('#sc').value.trim(), name: $('#sn').value, email: $('#se').value, password: $('#sp').value } });
      state.config.setupNeeded = false; renderShell(); route();
    } catch (err) { const box = $('#serr'); box.textContent = err.message; box.hidden = false; btn.disabled = false; }
  });
}

// ---------- shell: sidebar + Spotlight search ----------
function renderShell() {
  const initials = (state.me.name || state.me.email).split(/[\s@.]+/).filter(Boolean).slice(0, 2).map(s => s[0].toUpperCase()).join('');
  $('#app').innerHTML = `
  <div class="shell">
    <aside class="sidebar" aria-label="Main menu">
      <div class="brand"><img src="/favicon.svg" alt="" width="26" height="26">Sub-Agent Manager</div>
      <nav class="nav">
        <a href="#/" data-nav="home"><span class="nav-ic blue">${I.home}</span>Home</a>
        <a href="#/agents" data-nav="agents"><span class="nav-ic green">${I.map}</span>Sub-agents<span class="count" id="navCount"></span></a>
        <a href="#/documents" data-nav="documents"><span class="nav-ic orange">${I.folder}</span>Documents</a>
        <a href="#/settings" data-nav="settings"><span class="nav-ic grey">${I.gear}</span>Settings</a>
      </nav>
      <a class="btn primary add-btn" href="#/agents/new">${I.plus}Add sub-agent</a>
      <div class="spacer"></div>
      <div class="me"><div class="avatar">${esc(initials)}</div>
        <div class="who"><div style="font-weight:600">${esc(state.me.name || 'Admin')}</div><div class="muted">${esc(state.me.email)}</div></div>
        <button class="icon-btn" id="logout" title="Sign out" aria-label="Sign out">${I.logout}</button>
      </div>
    </aside>
    <div class="main">
      <header class="topbar">
        <button class="icon-btn menu-btn" id="menuBtn" aria-label="Open menu">${I.menu}</button>
        <div class="search" id="spot">
          <label class="search-field">${I.search}
            <span class="sr">Search sub-agents and documents</span>
            <input id="spotInput" type="search" placeholder="Search" autocomplete="off" role="combobox" aria-expanded="false" aria-controls="spotPop">
            <kbd id="spotKbd">${/Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl'} K</kbd>
          </label>
          <div class="search-pop" id="spotPop" role="listbox"></div>
        </div>
        <div class="bell-wrap">
          <button class="icon-btn bell" id="bellBtn" aria-label="Alerts" aria-haspopup="true" aria-expanded="false">${I.bell}<span class="bell-count" id="bellCount" hidden>0</span></button>
          <div class="bell-pop" id="bellPop" hidden>
            <div class="bell-head"><b>Alerts</b><button class="link-btn" id="bellSeen">Mark all seen</button></div>
            <div id="bellList"></div>
          </div>
        </div>
      </header>
      <main class="view" id="view"></main>
    </div>
  </div>`;
  $('#logout').onclick = async () => { clearInterval(state.alertTimer); await api('/api/logout', { method: 'POST' }).catch(() => {}); state.me = null; invalidate(); renderLogin(); };
  $('#menuBtn').onclick = () => $('.shell').classList.toggle('nav-open');
  setupSpotlight();
  const bellPop = $('#bellPop'), bellBtn = $('#bellBtn');
  bellBtn.onclick = e => { e.stopPropagation(); bellPop.hidden = !bellPop.hidden; bellBtn.setAttribute('aria-expanded', !bellPop.hidden); if (!bellPop.hidden) refreshAlerts(); };
  bellPop.addEventListener('click', e => { if (e.target.closest('a')) bellPop.hidden = true; });
  document.addEventListener('click', e => { if (!e.target.closest('.bell-wrap')) bellPop.hidden = true; });
  $('#bellSeen').onclick = async () => { await api('/api/alerts/seen', { method: 'POST' }); await refreshAlerts(); if (!location.hash || location.hash === '#/') route(); };
  refreshAlerts();
  clearInterval(state.alertTimer);
  state.alertTimer = setInterval(() => refreshAlerts({ notify: true }), 60000);
  getAgents().then(a => { $('#navCount').textContent = a.length; }).catch(() => {});
}

function setupSpotlight() {
  const box = $('#spot'), input = $('#spotInput'), pop = $('#spotPop');
  let items = [], active = 0;
  const open = on => { box.classList.toggle('open', on); input.setAttribute('aria-expanded', on); };
  const paint = () => $$('.sp-item', pop).forEach((el, i) => el.classList.toggle('active', i === active));
  const run = debounce(async term => {
    if (!term) { open(false); return; }
    let r;
    try { r = await api('/api/search?q=' + encodeURIComponent(term)); } catch { return; }
    if (input.value.trim() !== term) return;
    items = [
      ...r.agents.map(a => ({ href: `#/agents/${a.id}`, icon: I.users, t: a.name, s: `Store ${a.store_number} · Agent ${a.agent_number}${a.area ? ' · ' + a.area : ''}`, group: 'Sub-agents' })),
      ...r.documents.map(d => ({ href: `#/agents/${d.agent_id}?folder=${d.category_id}`, icon: I.doc, t: d.title, s: `${d.agent_name} · ${d.category}`, group: 'Documents' })),
    ];
    active = 0;
    let html = '', last = '';
    items.forEach((it, i) => {
      if (it.group !== last) { html += `<div class="sp-head">${it.group}</div>`; last = it.group; }
      html += `<a class="sp-item" role="option" href="${it.href}" data-i="${i}"><span class="sp-icon">${it.icon}</span><span style="min-width:0"><div class="t">${esc(it.t)}</div><div class="s">${esc(it.s)}</div></span></a>`;
    });
    pop.innerHTML = html || `<div class="sp-empty">No results for “${esc(term)}”</div>`;
    paint(); open(true);
  }, 160);
  input.addEventListener('input', () => run(input.value.trim()));
  input.addEventListener('focus', () => { if (input.value.trim()) run(input.value.trim()); });
  input.addEventListener('keydown', e => {
    if (e.key === 'ArrowDown') { e.preventDefault(); active = Math.min(active + 1, items.length - 1); paint(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); active = Math.max(active - 1, 0); paint(); }
    else if (e.key === 'Enter' && items[active]) { e.preventDefault(); go(items[active].href); input.value = ''; open(false); input.blur(); }
    else if (e.key === 'Escape') { input.value = ''; open(false); input.blur(); }
  });
  pop.addEventListener('mousemove', e => { const el = e.target.closest('.sp-item'); if (el) { active = Number(el.dataset.i); paint(); } });
  pop.addEventListener('click', e => { if (e.target.closest('.sp-item')) { input.value = ''; open(false); } });
  document.addEventListener('click', e => { if (!box.contains(e.target)) open(false); });
}
document.addEventListener('keydown', e => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { const i = $('#spotInput'); if (i) { e.preventDefault(); i.focus(); i.select(); } }
});

// ---------- Home dashboard ----------
async function viewHome(view) {
  const [s, al] = await Promise.all([api('/api/stats'), api('/api/alerts')]);
  const by = Object.fromEntries(s.byStatus.map(x => [x.status, x.n]));
  const active = by.Active || 0;
  const hour = new Date().getHours();
  const greet = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
  const first = (state.me.name || '').split(' ')[0];
  const st = s.storage; const left = Math.max(0, 100 - st.pct);
  const t = s.todo;
  const unread = al.items.filter(i => i.unread);
  const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

  // One line, written from the data
  const parts = [];
  if (unread.length) parts.push(`${plural(unread.length, 'new submission')} to review`);
  if (t.noLocationCount) parts.push(`${t.noLocationCount} without a map pin`);
  if (t.noAgreementCount) parts.push(`${t.noAgreementCount} missing an agreement`);
  const summary = parts.length ? parts.join(' · ') : 'Everything is up to date.';

  const items = [
    ...unread.map(i => ({ dot: 'blue', title: `${i.agent_name} sent new details`, sub: `Store ${i.store_number} · ${fmtDate(i.at)}${i.docs ? ' · ' + plural(i.docs, 'document') : ''}`, href: `#/agents/${i.agent_id}`, btn: 'Review' })),
    ...t.noLocation.map(a => ({ dot: 'amber', title: `Add the location of ${a.name}`, sub: `Store ${a.store_number} · no map pin yet`, href: `#/agents/${a.id}`, btn: 'Send link' })),
    ...t.noAgreement.map(a => ({ dot: 'violet', title: `Upload the agreement for ${a.name}`, sub: `Store ${a.store_number}${a.area ? ' · ' + a.area : ''}`, href: `#/agents/${a.id}`, btn: 'Open' })),
    ...t.openLinks.slice(0, 3).map(l => ({ dot: 'grey', title: `Waiting for ${l.name}`, sub: `Link sent ${fmtDate(l.created_at)}`, href: `#/agents/${l.id}`, btn: 'View' })),
  ];
  const totalItems = unread.length + t.noLocationCount + t.noAgreementCount + t.openLinks.length;
  const pc = n => s.total ? Math.round(n / s.total * 100) : 0;
  const bar = (label, value, pct, color, note) => `
    <div class="bar-item"><div class="bar-top"><span>${label}</span><span class="num">${value}</span></div>
    <div class="meter-bar"><span style="width:${Math.max(1, pct).toFixed(1)}%;background:${color}"></span></div>${note ? `<div class="bar-note">${note}</div>` : ''}</div>`;
  const warnColor = (pct, c) => pct >= 90 ? '#e5484d' : pct >= 75 ? '#f5a524' : c;

  view.innerHTML = `
  <div class="dash">
    <header class="dash-hello">
      <div class="date">${new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}</div>
      <h1>${greet}${first ? ', ' + esc(first) : ''}</h1>
      <p class="dash-sub">${esc(summary)}</p>
    </header>

    <div class="dash-row r2">
      <a class="tile green" href="#/agents?view=list">
        <span class="tile-tag">Sub-agents</span>
        <div class="big-num">${s.total}</div>
        <div class="tile-foot">${active} active · ${s.areas} areas</div>
      </a>
      <a class="tile ${st.level === 'ok' ? 'orange' : 'red'}" href="#/documents">
        <span class="tile-tag">Storage left</span>
        <div class="big-num">${Math.floor(left)}<small>%</small></div>
        <div class="tile-foot">${fmtBytes(Math.max(0, st.limit - st.bytes))} free</div>
      </a>
      <section class="card">
        <div class="card-head"><h2>Coverage</h2><a class="link-btn" href="#/agents">Open map</a></div>
        ${bar('On the map', `${pc(s.total - t.noLocationCount)}%`, pc(s.total - t.noLocationCount), '#0a84ff')}
        ${bar('Agreement on file', `${pc(s.total - t.noAgreementCount)}%`, pc(s.total - t.noAgreementCount), '#8b5cf6')}
        ${bar('Active', `${pc(active)}%`, pc(active), '#30c060')}
      </section>
    </div>

    <div class="dash-row r3">
      <section class="card">
        <div class="card-head"><h2>Needs you${totalItems ? ` <span class="count-badge">${totalItems}</span>` : ''}</h2>${unread.length ? '<button class="link-btn" id="markRead">Mark submissions seen</button>' : ''}</div>
        ${items.length ? items.slice(0, 6).map(x => `
          <a class="need" href="${x.href}"><span class="need-dot ${x.dot}"></span><span class="grow"><span class="t">${esc(x.title)}</span><span class="s">${esc(x.sub)}</span></span><span class="need-go">${x.btn} ›</span></a>`).join('')
          + (totalItems > Math.min(6, items.length) ? `<a class="need-more" href="#/agents?view=list">${totalItems - Math.min(6, items.length)} more</a>` : '')
        : '<div class="empty-note">You\'re all caught up.</div>'}
      </section>
      <section class="card">
        <div class="card-head"><h2>Storage</h2><a class="link-btn" href="#/documents">Documents</a></div>
        ${bar('Documents', `${fmtBytes(st.bytes)} <span class="muted">of ${fmtBytes(st.limit)}</span>`, st.pct, warnColor(st.pct, '#0a84ff'), plural(s.documents, 'file'))}
        ${bar('Database', `${fmtBytes(st.dbBytes)} <span class="muted">of ${fmtBytes(st.dbLimit)}</span>`, st.dbPct, warnColor(st.dbPct, '#8b5cf6'))}
        ${st.level !== 'ok' ? `<div class="warn-box">${st.level === 'critical' ? 'Storage is almost full.' : 'Storage is filling up.'} Uploads stop for 30 days if the free limit is passed. Delete old versions or upgrade the plan.</div>` : ''}
      </section>
    </div>
  </div>`;
  refreshAlerts();
  $('#markRead')?.addEventListener('click', async () => { await api('/api/alerts/seen', { method: 'POST' }); refreshAlerts(); route(); });
}

// ---------- alerts (bell) ----------
let lastUnread = null;
async function refreshAlerts({ notify = false } = {}) {
  let al; try { al = await api('/api/alerts'); } catch { return; }
  const badge = $('#bellCount'); if (!badge) return;
  badge.textContent = al.unread; badge.hidden = !al.unread;
  if (notify && lastUnread !== null && al.unread > lastUnread) {
    const n = al.items.find(i => i.unread);
    toast(n ? `${n.agent_name} sent their details` : 'New alert');
  }
  lastUnread = al.unread;
  const st = al.storage;
  const rows = [];
  if (st.level !== 'ok') rows.push(`<a class="al-item warn" href="#/documents"><span class="al-ic">${I.folder}</span><span><div class="t">${st.level === 'critical' ? 'Storage almost full' : 'Storage filling up'}</div><div class="s">${Math.round(st.pct)}% of documents space used</div></span></a>`);
  al.items.slice(0, 12).forEach(i => rows.push(`<a class="al-item${i.unread ? ' unread' : ''}" href="#/agents/${i.agent_id}"><span class="al-ic">${I.pin}</span><span style="min-width:0"><div class="t">${esc(i.agent_name)} sent their details</div><div class="s">Store ${esc(i.store_number)}${i.docs ? ` · ${i.docs} document${i.docs === 1 ? '' : 's'}` : ''} · ${esc(fmtDate(i.at))}</div></span></a>`));
  $('#bellList').innerHTML = rows.join('') || '<div class="sp-empty">No alerts yet. You will see sub-agent submissions here.</div>';
}

// ---------- Sub-agents: map + list ----------
async function viewAgents(view, params) {
  const agents = await getAgents();
  const mode = params.get('view') === 'list' ? 'list' : 'map';
  const areas = [...new Set(agents.map(a => a.area).filter(Boolean))].sort();
  view.innerHTML = `
  <div class="page-head">
    <div><h1>Sub-agents</h1><p>${agents.length} sub-agents${areas.length ? ` in ${areas.length} areas` : ''}</p></div>
    <div class="row">
      <div class="seg" role="group" aria-label="View">
        <button class="${mode === 'map' ? 'on' : ''}" data-mode="map" aria-pressed="${mode === 'map'}">${I.map}Map</button>
        <button class="${mode === 'list' ? 'on' : ''}" data-mode="list" aria-pressed="${mode === 'list'}">${I.list}List</button>
      </div>
      ${mode === 'list' ? `<button class="btn" id="importBtn">${I.up}Import CSV</button><button class="btn" id="exportBtn">${I.down}Export</button>` : ''}
      <a class="btn primary" href="#/agents/new">${I.plus}Add sub-agent</a>
    </div>
  </div>
  <div id="agentsBody"></div>`;
  $$('.seg button', view).forEach(b => b.onclick = () => go(b.dataset.mode === 'list' ? '#/agents?view=list' : '#/agents'));
  const body = $('#agentsBody');
  if (mode === 'list') renderAgentList(body, agents, areas, params);
  else renderAgentMap(body, agents);
}

function renderAgentList(body, agents, areas, params) {
  body.innerHTML = `
  <div class="card">
    <div class="row" style="padding:14px">
      <label class="search-field" style="flex:1 1 260px">${I.search}<span class="sr">Filter</span><input id="lf" type="search" placeholder="Filter by store no., agent no., name or phone"></label>
      <label class="sr" for="la">Area</label><select class="input" id="la" style="width:auto"><option value="">All areas</option>${areas.map(a => `<option>${esc(a)}</option>`).join('')}</select>
      <label class="sr" for="ls">Status</label><select class="input" id="ls" style="width:auto"><option value="">All status</option><option>Active</option><option>Suspended</option><option>Closed</option></select>
    </div>
    <div class="table-wrap"><table class="list"><thead><tr><th>Store no.</th><th>Agent no.</th><th>Name</th><th>Area</th><th>Phone</th><th>Documents</th><th>Status</th></tr></thead><tbody id="lt"></tbody></table></div>
    <div class="muted" style="padding:12px 16px" id="lc"></div>
  </div>`;
  $('#ls').value = params.get('status') || '';
  const paint = () => {
    const f = $('#lf').value.trim().toLowerCase(), area = $('#la').value, st = $('#ls').value;
    const rows = agents.filter(a => (!area || a.area === area) && (!st || a.status === st) &&
      (!f || [a.store_number, a.agent_number, a.name, a.phone, a.area].some(v => String(v || '').toLowerCase().includes(f))));
    $('#lt').innerHTML = rows.map(a => `<tr class="clickable" data-id="${a.id}" tabindex="0">
      <td class="num" style="font-weight:600">${esc(a.store_number)}</td><td class="num">${esc(a.agent_number)}</td>
      <td><a href="#/agents/${a.id}">${esc(a.name)}</a></td><td>${esc(a.area)}</td><td class="num muted">${esc(a.phone)}</td>
      <td class="muted">${a.doc_count}</td><td><span class="pill ${esc(a.status)}">${esc(a.status)}</span></td></tr>`).join('') ||
      '<tr><td colspan="7"><div class="empty">No sub-agents match.</div></td></tr>';
    $('#lc').textContent = `Showing ${rows.length} of ${agents.length}`;
  };
  ['input', 'change'].forEach(ev => ['#lf', '#la', '#ls'].forEach(s => $(s).addEventListener(ev, paint)));
  $('#lt').addEventListener('click', e => { if (e.target.closest('a')) return; const tr = e.target.closest('tr[data-id]'); if (tr) go(`#/agents/${tr.dataset.id}`); });
  $('#lt').addEventListener('keydown', e => { const tr = e.target.closest('tr[data-id]'); if (tr && e.key === 'Enter') go(`#/agents/${tr.dataset.id}`); });
  paint();
  $('#exportBtn').onclick = () => {
    const cols = ['store_number', 'agent_number', 'name', 'status', 'phone', 'area', 'county', 'lat', 'lng'];
    const csv = [cols.join(','), ...agents.map(a => cols.map(c => `"${String(a[c] ?? '').replace(/"/g, '""')}"`).join(','))].join('\n');
    const url = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv' }));
    const link = Object.assign(document.createElement('a'), { href: url, download: 'sub-agents.csv' });
    link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  $('#importBtn').onclick = openImport;
}

function renderAgentMap(body, agents) {
  body.innerHTML = `<div class="map-wrap"><div class="map" id="bigMap"></div>
    <div class="map-legend"><span><i style="background:#1d1d1f"></i>Active</span><span><i style="background:#d97706"></i>Suspended</span><span><i style="background:#a1a1a6"></i>Closed</span></div>
    <div id="floatSlot"></div></div>`;
  if (!hasLeaflet()) { $('#bigMap').innerHTML = '<div class="map-fallback">The map could not load. Check your internet connection and refresh.</div>'; return; }
  const map = L.map('bigMap', { zoomControl: true, attributionControl: true }).fitBounds(KENYA);
  map.zoomControl.setPosition('topleft');
  tiles().addTo(map);
  state.cleanup.push(() => map.remove());
  const placed = agents.filter(a => a.lat != null && a.lng != null);
  const cluster = L.markerClusterGroup({
    showCoverageOnHover: false, zoomToBoundsOnClick: false, maxClusterRadius: 56, spiderfyOnMaxZoom: false,
    iconCreateFunction: c => {
      const n = c.getChildCount(); const d = n >= 50 ? 48 : n >= 20 ? 42 : n >= 10 ? 36 : 32;
      return L.divIcon({ className: '', iconSize: [d, d], html: `<div class="cluster" style="width:${d}px;height:${d}px">${n}</div>` });
    },
  });
  let selectedEl = null;
  const select = el => { selectedEl?.classList.remove('sel'); selectedEl = el; el?.classList.add('sel'); };
  placed.forEach(a => {
    const m = L.marker([a.lat, a.lng], { icon: pinIcon(STATUS_COLOR[a.status]), title: a.name, keyboard: true });
    m.agent = a;
    m.on('click', () => { select(null); showAgentCard(a, map); });
    cluster.addLayer(m);
  });
  cluster.on('clusterclick', e => {
    const list = e.layer.getAllChildMarkers().map(m => m.agent);
    select(e.layer._icon?.querySelector('.cluster'));
    showClusterPanel(list, () => e.layer.zoomToBounds({ padding: [60, 60] }));
  });
  map.addLayer(cluster);
  if (placed.length) map.fitBounds(cluster.getBounds(), { padding: [50, 50], maxZoom: 12 });
  map.on('click', () => { $('#floatSlot').innerHTML = ''; select(null); });
  const missing = agents.length - placed.length;
  if (missing) {
    const note = L.control({ position: 'bottomright' });
    note.onAdd = () => Object.assign(L.DomUtil.create('div', 'map-legend'), { style: 'position:static', innerHTML: `<span>${missing} without a pin · <a href="#/agents?view=list">list</a></span>` });
    note.addTo(map);
  }
}

function mostCommon(arr) {
  const c = {}; arr.forEach(v => { if (v) c[v] = (c[v] || 0) + 1; });
  return Object.entries(c).sort((a, b) => b[1] - a[1])[0]?.[0] || 'This area';
}

function showClusterPanel(list, zoom) {
  list.sort((a, b) => a.name.localeCompare(b.name));
  const area = mostCommon(list.map(a => a.area));
  const counts = { Active: 0, Suspended: 0, Closed: 0 }; list.forEach(a => counts[a.status]++);
  const slot = $('#floatSlot');
  slot.innerHTML = `<aside class="float" aria-label="Sub-agents in this area">
    <div class="float-head"><div><div class="eyebrow">Area</div><h2>${esc(area)}</h2>
      <div class="muted" style="font-size:13px;margin-top:2px">${list.length} sub-agents · ${counts.Active} active${counts.Suspended ? ` · ${counts.Suspended} suspended` : ''}</div></div>
      <button class="icon-btn" data-close aria-label="Close">${I.x}</button></div>
    <div class="float-search"><label class="search-field">${I.search}<span class="sr">Search this area</span><input type="search" placeholder="Search in ${esc(area)}" id="fq"></label></div>
    <div class="float-body" id="fl"></div>
    <div class="float-foot"><button class="btn small" id="fz">${I.zoom}Zoom in here</button></div>
  </aside>`;
  const paint = () => {
    const f = $('#fq').value.trim().toLowerCase();
    $('#fl').innerHTML = list.filter(a => !f || [a.name, a.store_number, a.agent_number].some(v => String(v).toLowerCase().includes(f)))
      .map(a => `<a class="agent-row" href="#/agents/${a.id}"><span class="dot" style="background:${DOT_COLOR[a.status]}"></span>
        <span class="grow"><div class="t">${esc(a.name)}</div><div class="s num">Store ${esc(a.store_number)} · Agent ${esc(a.agent_number)}</div></span>${I.chev}</a>`).join('') ||
      '<div class="empty">No matches</div>';
  };
  $('#fq').addEventListener('input', paint); paint();
  $('[data-close]', slot).onclick = () => { slot.innerHTML = ''; };
  $('#fz').onclick = zoom;
}

function showAgentCard(a) {
  const slot = $('#floatSlot');
  slot.innerHTML = `<aside class="float compact" aria-label="${esc(a.name)}">
    <div class="float-head"><div><div class="eyebrow">${esc([a.area, a.county].filter(Boolean).join(', ') || 'Sub-agent')}</div><h2>${esc(a.name)}</h2>
      <div style="margin-top:8px"><span class="pill ${esc(a.status)}">${esc(a.status)}</span></div></div>
      <button class="icon-btn" data-close aria-label="Close">${I.x}</button></div>
    <div class="agent-card">
      <div class="row"><span class="chip">${I.lock}<span class="muted">Store</span><b class="num">${esc(a.store_number)}</b></span><span class="chip">${I.lock}<span class="muted">Agent</span><b class="num">${esc(a.agent_number)}</b></span></div>
      <dl class="kv"><dt>Phone</dt><dd>${a.phone ? `<a href="tel:${esc(a.phone.replace(/\s/g, ''))}">${esc(a.phone)}</a>` : '—'}</dd><dt>Documents</dt><dd>${a.doc_count}</dd></dl>
      <div class="row"><a class="btn primary" style="flex:1" href="#/agents/${a.id}">Open profile</a>${a.phone ? `<a class="btn" href="tel:${esc(a.phone.replace(/\s/g, ''))}" aria-label="Call">${I.phone}</a>` : ''}</div>
    </div></aside>`;
  $('[data-close]', slot).onclick = () => { slot.innerHTML = ''; };
}

function openImport() {
  const m = openModal('Import sub-agents from CSV', `
    <p class="muted" style="margin:0">In Excel, choose <b>File › Save As › CSV</b>. Required columns: <code>store_number</code>, <code>agent_number</code>, <code>name</code>. Optional: status, owner, operator, phone, alt_phone, email, id_number, area, county, landmark, latitude, longitude.</p>
    <a href="/import-template.csv" download>Download a template</a>
    <input type="file" accept=".csv,text/csv" id="csvFile" class="input" style="padding:7px">
    <div id="impOut"></div>`, `<button class="btn" data-close>Cancel</button><button class="btn primary" id="impGo">Import</button>`);
  $('#impGo', m).onclick = async () => {
    const f = $('#csvFile', m).files[0]; if (!f) return toast('Choose a CSV file first.', true);
    const fd = new FormData(); fd.append('file', f);
    $('#impGo', m).disabled = true;
    try {
      const r = await api('/api/import', { method: 'POST', form: fd });
      invalidate();
      $('#impOut', m).innerHTML = `<div class="file-line">${r.created} sub-agents added.</div>` +
        (r.errors.length ? `<div class="error-box" style="margin-top:8px">${r.errors.slice(0, 20).map(e => `Row ${e.row}: ${esc(e.message)}`).join('<br>')}${r.errors.length > 20 ? `<br>…and ${r.errors.length - 20} more` : ''}</div>` : '');
      $('#impGo', m).textContent = 'Done'; $('#impGo', m).disabled = false; $('#impGo', m).onclick = () => { closeModal(); route(); };
    } catch (e) { $('#impOut', m).innerHTML = `<div class="error-box">${esc(e.message)}</div>`; $('#impGo', m).disabled = false; }
  };
}

// ---------- 3D folders ----------
function folderHtml(cat, { on = false, href = '', index = 0 } = {}) {
  const n = cat.doc_count;
  const tag = href ? 'a' : 'button';
  return `<${tag} class="folder${on ? ' on' : ''}" ${href ? `href="${href}"` : 'type="button"'} data-cat="${cat.id}" aria-pressed="${on}">
    <span class="f3d fc-${index % 5}">
      <span class="tab"></span><span class="back"></span>
      ${n > 0 ? '<span class="paper p1"><i></i><i></i><i style="width:85%"></i></span>' : ''}
      ${n > 1 ? '<span class="paper p2"><i></i><i></i><i style="width:80%"></i></span>' : ''}
      <span class="front">${cat.updated ? `<span class="badge">Updated ${esc(fmtDate(cat.updated))}</span>` : ''}</span>
    </span>
    <div class="name">${esc(cat.name)}</div>
    <div class="meta">${n} document${n === 1 ? '' : 's'}${cat.bytes ? ' · ' + fmtBytes(cat.bytes) : ''}</div>
  </${tag}>`;
}
const newFolderHtml = () => `<button class="folder" type="button" data-newcat>
  <span class="f3d fc-new empty"><span class="tab"></span><span class="back"></span><span class="front">${I.plus}</span></span>
  <div class="name">New category</div><div class="meta">e.g. Permits, IDs, Reports</div></button>`;

function newCategoryModal(onDone) {
  const m = openModal('New category', `<div class="field"><label for="ncn">Name</label><input class="input" id="ncn" maxlength="60" placeholder="e.g. Business permits"></div><div id="ncErr"></div>`,
    `<button class="btn" data-close>Cancel</button><button class="btn primary" id="ncGo">Create</button>`);
  const inp = $('#ncn', m); inp.focus();
  const go_ = async () => {
    try { const c = await api('/api/categories', { method: 'POST', json: { name: inp.value } }); state.categories = null; closeModal(); toast(`Category “${c.name}” created`); onDone(c); }
    catch (e) { $('#ncErr', m).innerHTML = `<div class="error-box">${esc(e.message)}</div>`; }
  };
  $('#ncGo', m).onclick = go_;
  inp.addEventListener('keydown', e => { if (e.key === 'Enter') go_(); });
}

// ---------- Profile ----------
function thumbHtml(name) {
  const e = extOf(name);
  const cls = ['jpg', 'jpeg', 'png'].includes(e) ? 'img' : ['doc', 'docx'].includes(e) ? 'word' : ['xls', 'xlsx'].includes(e) ? 'xls' : '';
  return `<span class="thumb" aria-hidden="true"><i></i><i></i><i style="width:90%"></i><i style="width:95%"></i><i style="width:60%"></i><b class="${cls}">${esc(e.toUpperCase().slice(0, 4))}</b></span>`;
}

async function viewAgent(view, id, params) {
  const [a, cats] = await Promise.all([api(`/api/agents/${id}`), getCategories()]);
  const docsByCat = {};
  a.documents.forEach(d => { (docsByCat[d.category_id] = docsByCat[d.category_id] || []).push(d); });
  const agentCats = cats.map(c => {
    const docs = docsByCat[c.id] || [];
    return { ...c, doc_count: docs.length, bytes: docs.reduce((s, d) => s + d.size, 0), updated: docs[0]?.updated_at };
  });
  let openCat = Number(params.get('folder')) || agentCats.find(c => c.doc_count)?.id || agentCats[0]?.id;
  const tel = p => esc(String(p).replace(/\s/g, ''));
  const loc = [a.landmark, a.area].filter(Boolean).join(', ') + (a.county ? ` · ${a.county} County` : '');
  view.innerHTML = `
  <div class="crumbs"><a href="#/agents">Sub-agents</a><span aria-hidden="true">›</span><span style="color:var(--ink)">${esc(a.name)}</span></div>
  <div class="profile">
    <div>
      <div class="p-head">
        <div>
          <div class="row"><h1>${esc(a.name)}</h1><span class="pill ${esc(a.status)}">${esc(a.status)}</span></div>
          ${loc.trim() ? `<div class="p-loc">${I.pin}${esc(loc)}</div>` : ''}
          ${a.self_updated_at ? `<div class="self-badge">${I.folder}Updated by the sub-agent ${esc(fmtDate(a.self_updated_at))}</div>` : ''}
          <div class="row" style="margin-top:14px">
            <span class="chip" title="Locked: never changes">${I.lock}<span class="muted">Store no.</span><b class="num">${esc(a.store_number)}</b></span>
            <span class="chip" title="Locked: never changes">${I.lock}<span class="muted">Agent no.</span><b class="num">${esc(a.agent_number)}</b></span>
          </div>
        </div>
        <div class="row" style="align-items:flex-start"><button class="icon-btn danger-ic" id="delBtn" title="Delete sub-agent" aria-label="Delete sub-agent">${I.trash}</button><button class="btn" id="editBtn">${I.edit}Edit details</button><button class="btn primary" id="uploadBtn">${I.up}Upload document</button></div>
      </div>
      <div class="section-title">Folders</div>
      <div class="folders" id="folders"></div>
      <div id="docArea"></div>
    </div>
    <aside class="card aside" aria-label="About this sub-agent">
      <section><h2>Contact<button class="icon-btn" id="editBtn2" aria-label="Edit contact">${I.edit}</button></h2>
        <dl class="kv">
          <dt>Owner</dt><dd>${esc(a.owner) || '—'}</dd>
          <dt>Operator</dt><dd>${esc(a.operator) || '—'}</dd>
          <dt>Phone</dt><dd>${a.phone ? `<a href="tel:${tel(a.phone)}">${esc(a.phone)}</a>` : '—'}</dd>
          <dt>Alt. phone</dt><dd>${a.alt_phone ? `<a href="tel:${tel(a.alt_phone)}">${esc(a.alt_phone)}</a>` : '—'}</dd>
          <dt>Email</dt><dd>${a.email ? `<a href="mailto:${esc(a.email)}">${esc(a.email)}</a>` : '—'}</dd>
          <dt>ID no.</dt><dd>${esc(a.id_number) || '—'}</dd>
          <dt>Since</dt><dd>${esc(parseDate(a.created_at).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' }))}</dd>
        </dl></section>
      <section><h2>Location</h2>
        ${a.lat != null ? `<div class="mini-map" id="miniMap"></div>
          <p style="margin:10px 0 2px">${esc(a.landmark || a.area || '')}</p>
          <p class="muted num" style="margin:0;font-size:13px">${a.lat.toFixed(5)}, ${a.lng.toFixed(5)}</p>
          <div class="row" style="margin-top:10px"><a href="https://www.google.com/maps/dir/?api=1&destination=${a.lat},${a.lng}" target="_blank" rel="noopener">Directions</a></div>`
        : `<p class="muted" style="margin:0">No map pin yet. <a href="#" id="addPin">Add location</a></p>`}
      </section>
      <section><h2>Self-update link</h2>${linkStatusHtml(a)}</section>
      ${a.notes ? `<section><h2>Notes</h2><p style="margin:0;white-space:pre-wrap">${esc(a.notes)}</p></section>` : ''}
    </aside>
  </div>`;

  const paintFolders = () => {
    $('#folders').innerHTML = agentCats.map((c, i) => folderHtml(c, { on: c.id === openCat, index: i })).join('') + newFolderHtml();
    const cat = agentCats.find(c => c.id === openCat);
    const docs = docsByCat[openCat] || [];
    $('#docArea').innerHTML = cat ? `
      <div class="section-title">${esc(cat.name)}<small>PDF, JPG, PNG, Word, Excel · max 5 MB</small></div>
      <div class="card" style="padding:4px 16px">
        ${docs.length ? docs.map(d => `<div class="doc" data-doc="${d.id}">
          ${thumbHtml(d.original_name)}
          <div class="grow"><div class="t">${esc(d.title)}</div><div class="s">${esc(d.original_name)} · ${fmtBytes(d.size)} · version ${d.version} · ${esc(fmtDate(d.updated_at))}</div></div>
          <div class="row">
            <a class="btn small" href="/api/files/${d.version_id}?inline=1" target="_blank" rel="noopener">Open</a>
            <a class="btn small" href="/api/files/${d.version_id}" download>${I.down}Download</a>
            <button class="btn small" data-newver="${d.id}">${I.up}New version</button>
            ${d.version > 1 ? `<button class="btn small" data-versions="${d.id}">Versions</button>` : ''}
          </div><div class="versions" hidden></div></div>`).join('')
          : `<div class="empty">No documents in ${esc(cat.name)} yet. <a href="#" data-upload-here>Upload one</a></div>`}
      </div>` : '';
  };
  paintFolders();

  $('#folders').addEventListener('click', e => {
    if (e.target.closest('[data-newcat]')) return newCategoryModal(c => go(`#/agents/${id}?folder=${c.id}`));
    const f = e.target.closest('[data-cat]'); if (!f) return;
    openCat = Number(f.dataset.cat); paintFolders();
  });
  $('#docArea').addEventListener('click', async e => {
    if (e.target.closest('[data-upload-here]')) { e.preventDefault(); return uploadModal(a, openCat); }
    const nv = e.target.closest('[data-newver]');
    if (nv) {
      const doc = a.documents.find(d => d.id === Number(nv.dataset.newver));
      return uploadModal(a, doc.category_id, doc);
    }
    const vb = e.target.closest('[data-versions]');
    if (vb) {
      const box = vb.closest('.doc').querySelector('.versions');
      if (!box.hidden) { box.hidden = true; return; }
      const d = await api(`/api/documents/${vb.dataset.versions}`);
      box.innerHTML = d.versions.map(v => `<div><span>Version ${v.version} · ${esc(v.original_name)} · ${fmtBytes(v.size)} · ${esc(fmtDate(v.uploaded_at))}</span><a href="/api/files/${v.id}" download>Download</a></div>`).join('');
      box.hidden = false;
    }
  });
  $('#uploadBtn').onclick = () => uploadModal(a, openCat);
  $('#linkNew')?.addEventListener('click', () => createLinkModal(a));
  $('#linkCancel')?.addEventListener('click', async () => {
    if (!confirm('Cancel this link? The sub-agent will no longer be able to use it.')) return;
    await api(`/api/agents/${a.id}/links/cancel`, { method: 'POST' }); toast('Link cancelled'); route();
  });
  $('#editBtn').onclick = $('#editBtn2').onclick = () => editAgentModal(a);
  $('#delBtn').onclick = () => deleteAgentModal(a);
  if (state.pendingLink === a.id) { state.pendingLink = null; createLinkModal(a); }
  $('#addPin')?.addEventListener('click', e => { e.preventDefault(); editAgentModal(a); });

  if (a.lat != null && hasLeaflet()) {
    const mm = L.map('miniMap', { zoomControl: false, attributionControl: false, dragging: false, scrollWheelZoom: false, doubleClickZoom: false, boxZoom: false, keyboard: false, touchZoom: false })
      .setView([a.lat, a.lng], 16);
    tiles().addTo(mm);
    L.marker([a.lat, a.lng], { icon: pinIcon(STATUS_COLOR[a.status]) }).addTo(mm);
    state.cleanup.push(() => mm.remove());
  } else if (a.lat != null) $('#miniMap').innerHTML = '<div class="map-fallback">Map unavailable offline</div>';
}

// ---------- private self-update links ----------
function linkStatusHtml(a) {
  const l = a.link;
  const intro = '<p class="muted" style="margin:0 0 10px;font-size:13px">Send the sub-agent a private link. On their phone they confirm contact details, set the exact shop location and upload documents. Their answers update this profile.</p>';
  if (!l) return intro + `<button class="btn primary small" id="linkNew">${I.pin}Create private link</button>`;
  const lines = {
    open: `<div class="link-state open">Link sent · open until ${esc(new Date(l.expires_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }))}</div>`,
    submitted: `<div class="link-state done">${I.folder}Submitted ${esc(fmtDate(l.submitted_at))}</div>`,
    expired: '<div class="link-state">The last link expired without being used</div>',
    cancelled: '<div class="link-state">The last link was cancelled</div>',
  };
  return intro + lines[l.state] + `<div class="row" style="margin-top:10px"><button class="btn small" id="linkNew">${l.state === 'open' ? 'Create a new link' : 'Send a new link'}</button>${l.state === 'open' ? '<button class="btn small" id="linkCancel">Cancel link</button>' : ''}</div>`;
}

function intlPhone(p) {
  const d = String(p || '').replace(/\D/g, '');
  if (/^0[17]\d{8}$/.test(d)) return '254' + d.slice(1);
  if (/^254[17]\d{8}$/.test(d)) return d;
  return '';
}

const isPlaceholder = a => a.name === `Store ${a.store_number}`;
async function createLinkModal(a) {
  let r;
  try { r = await api(`/api/agents/${a.id}/links`, { method: 'POST' }); } catch (e) { return toast(e.message, true); }
  const url = `${location.origin}/s#${r.token}`;
  const msg = `Hello ${a.owner || a.operator || ''}, please fill in the details for ${isPlaceholder(a) ? 'your M-Pesa shop' : a.name} (store ${a.store_number}). Open this private link at your shop, set your exact location, upload your documents and press Submit: ${url}`.replace(/\s+,/, ',');
  const phone = intlPhone(a.phone);
  const m = openModal('Private link ready', `
    <p class="muted" style="margin:0">Anyone with this link can update ${esc(a.name)}, so send it only to the sub-agent. It works once and expires in 14 days. It is shown only now; you can always create a new one.</p>
    <div class="field"><label for="plink">Link</label><input class="input" id="plink" readonly value="${esc(url)}"></div>
    <div class="row">
      <button class="btn primary" id="plCopy">Copy link</button>
      <a class="btn" target="_blank" rel="noopener" href="https://wa.me/${phone}?text=${encodeURIComponent(msg)}">Send on WhatsApp</a>
      <a class="btn" href="sms:${phone ? '+' + phone : ''}?&body=${encodeURIComponent(msg)}">Send by SMS</a>
    </div>`, `<button class="btn" data-close>Done</button>`);
  $('#plCopy', m).onclick = async () => {
    try { await navigator.clipboard.writeText(url); toast('Link copied'); } catch { $('#plink', m).select(); document.execCommand('copy'); toast('Link copied'); }
  };
  m._cleanup = [() => route()];
}

// The page a sub-agent opens from their private link (/s#key). No sign-in.
async function renderSubmit() {
  const token = location.hash.replace(/^#/, '');
  const H = { 'X-Link-Token': token };
  const app = $('#app');
  const shell = inner => `<div class="sub-page"><div class="sub-brand"><img src="/favicon.svg" alt="" width="22" height="22">Sub-Agent Manager</div>${inner}</div>`;
  let d;
  try { d = await api('/api/link', { headers: H }); } catch (e) {
    app.innerHTML = shell(`<div class="card sub-card sub-end"><span class="sub-big">${I.home}</span><h1>Link not available</h1><p class="muted">${esc(e.message)}</p></div>`);
    return;
  }
  state.config.uploadMode = d.uploadMode;
  const ag = d.agent;
  const v = k => esc(ag[k] ?? '');
  app.innerHTML = shell(`
    <div class="card sub-card">
      <div class="sub-head"><span class="sub-icon">${I.home}</span><div><h1>${isPlaceholder(ag) ? 'Your M-Pesa shop' : esc(ag.name)}</h1>
        <div class="row" style="margin-top:8px"><span class="chip">${I.lock}<span class="muted">Store</span><b class="num">${esc(ag.store_number)}</b></span><span class="chip">${I.lock}<span class="muted">Agent</span><b class="num">${esc(ag.agent_number)}</b></span></div></div></div>
      <p class="muted" style="margin:14px 0 0">Please check your contact details, set your shop's exact location and upload your documents. Then press <b>Submit</b>.</p>
    </div>
    <section class="card sub-card form-section"><h2><span class="sub-step">1</span>Shop and contact details</h2>
      <div class="field"><label for="fName">Shop name *</label><input class="input" id="fName" maxlength="200" value="${isPlaceholder(ag) ? '' : v('name')}" placeholder="The name of your M-Pesa shop"></div>
      <div class="grid2">
        <div class="field"><label for="fOwner">Owner</label><input class="input" id="fOwner" maxlength="200" value="${v('owner')}" autocomplete="name"></div>
        <div class="field"><label for="fOperator">Operator</label><input class="input" id="fOperator" maxlength="200" value="${v('operator')}"></div>
        <div class="field"><label for="fPhone">Phone *</label><input class="input" id="fPhone" type="tel" maxlength="30" value="${v('phone')}" autocomplete="tel"></div>
        <div class="field"><label for="fAlt">Other phone</label><input class="input" id="fAlt" type="tel" maxlength="30" value="${v('alt_phone')}"></div>
        <div class="field"><label for="fEmail">Email</label><input class="input" id="fEmail" type="email" maxlength="200" value="${v('email')}" autocomplete="email"></div>
        <div class="field"><label for="fId">ID number</label><input class="input" id="fId" maxlength="40" value="${v('id_number')}"></div>
      </div></section>
    <section class="card sub-card form-section"><h2><span class="sub-step">2</span>Shop location ${I.pin}</h2>
      <p class="muted" style="margin:-6px 0 0;font-size:13px">Best: stand at the shop with your phone and tap <b>Use my current location</b>. Then check the pin is exactly on your shop.</p>
      ${locationPickerHtml()}</section>
    <section class="card sub-card form-section"><h2><span class="sub-step">3</span>Documents ${I.folder}</h2>
      <div class="field" style="max-width:320px"><label for="sCat">Type of document</label><select class="input" id="sCat">${d.categories.map(c => `<option value="${c.id}">${esc(c.name)}</option>`).join('')}</select></div>
      <div class="drop" id="sDrop" tabindex="0" role="button" aria-label="Choose files or take a photo"><span class="sub-icon" style="margin:0 auto">${I.folder}</span><div class="t">Tap to choose a file or take a photo</div><div class="muted" style="font-size:12px">PDF, JPG, PNG, Word, Excel · max 5 MB each</div></div>
      <input type="file" id="sFiles" multiple hidden accept=".pdf,.jpg,.jpeg,.png,.doc,.docx,.xls,.xlsx,image/*">
      <div id="sList" style="display:flex;flex-direction:column;gap:6px"></div></section>
    <div id="sErr"></div>
    <button class="btn primary block sub-submit" id="sGo">Submit details</button>
    <p class="muted" style="text-align:center;font-size:12px;margin:10px 0 30px">This private link works once and expires ${esc(new Date(d.expires_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' }))}.</p>`);
  const picker = mountLocationPicker(app, ag);
  const list = $('#sList');
  const line = (name, sizeTxt, status, cls = '') => `<div class="file-line ${cls}"><span><b>${esc(name)}</b>${sizeTxt ? ' · ' + sizeTxt : ''}</span><span>${status}</span></div>`;
  list.innerHTML = d.documents.map(x => line(x.original_name, fmtBytes(x.size), `${esc(x.category)} ✓`)).join('');
  let busy = 0;
  const addFiles = async files => {
    for (const f of files) {
      const err = checkLocalFile(f);
      const el = document.createElement('div');
      el.innerHTML = line(f.name, fmtBytes(f.size), err ? esc(err) : 'Uploading…', err ? 'bad' : '');
      list.appendChild(el.firstElementChild);
      const row = list.lastElementChild;
      if (err) continue;
      busy++;
      try {
        await sendDocument({ file: f, categoryId: $('#sCat').value, linkToken: token,
          onProgress: p => { row.lastElementChild.textContent = `Uploading ${Math.round(p * 100)}%`; } });
        row.lastElementChild.textContent = 'Uploaded ✓';
      } catch (e) { row.classList.add('bad'); row.lastElementChild.textContent = e.message; }
      busy--;
    }
  };
  $('#sDrop').onclick = () => $('#sFiles').click();
  $('#sDrop').onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $('#sFiles').click(); } };
  $('#sFiles').onchange = e => { addFiles([...e.target.files]); e.target.value = ''; };
  $('#sDrop').ondragover = e => { e.preventDefault(); $('#sDrop').classList.add('over'); };
  $('#sDrop').ondragleave = () => $('#sDrop').classList.remove('over');
  $('#sDrop').ondrop = e => { e.preventDefault(); $('#sDrop').classList.remove('over'); addFiles([...e.dataTransfer.files]); };

  $('#sGo').onclick = async () => {
    const g = id => $(`#${id}`).value.trim();
    const loc = picker.value();
    const data = { name: g('fName'), owner: g('fOwner'), operator: g('fOperator'), phone: g('fPhone'), alt_phone: g('fAlt'), email: g('fEmail'), id_number: g('fId'), ...loc };
    $$('.input.bad').forEach(i => i.classList.remove('bad'));
    const bad = (id, msg) => { $(`#${id}`).classList.add('bad'); $(`#${id}`).scrollIntoView({ block: 'center' }); $('#sErr').innerHTML = `<div class="error-box">${esc(msg)}</div>`; };
    if (!data.name) return bad('fName', 'Please enter the shop name.');
    if (!data.phone) return bad('fPhone', 'Please enter a phone number.');
    if (data.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email)) return bad('fEmail', 'Email address is not valid.');
    if (data.lat == null) return bad('locCoords', 'Please set the shop location: tap "Use my current location", search, or tap the map.');
    if (busy) return toast('Please wait for the uploads to finish.', true);
    $('#sGo').disabled = true; $('#sGo').textContent = 'Sending…';
    try {
      await api('/api/link/submit', { method: 'POST', headers: H, json: data });
      picker.destroy();
      app.innerHTML = shell(`<div class="card sub-card sub-end"><span class="sub-big">${I.folder}</span><h1>Thank you!</h1><p class="muted">Your details for ${esc(data.name)} were sent. You can close this page.</p></div>`);
      window.scrollTo(0, 0);
    } catch (e) {
      $('#sGo').disabled = false; $('#sGo').textContent = 'Submit details';
      $('#sErr').innerHTML = `<div class="error-box">${esc(e.message)}</div>`;
    }
  };
}

// ---------- upload (new document or new version) ----------
async function uploadModal(agent, categoryId, doc = null) {
  const cats = await getCategories();
  const isVersion = !!doc;
  const m = openModal(isVersion ? `New version of “${doc.title}”` : `Upload to ${agent.name}`, `
    ${isVersion ? `<p class="muted" style="margin:0">The current file stays in the version history.</p>` : `
    <div class="grid2">
      <div class="field"><label for="upCat">Category</label><select class="input" id="upCat">${cats.map(c => `<option value="${c.id}" ${c.id === categoryId ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}<option value="new">+ New category…</option></select></div>
      <div class="field"><label for="upTitle">Title <span class="muted">(optional)</span></label><input class="input" id="upTitle" maxlength="160" placeholder="Uses the file name"></div>
    </div>
    <div class="field" id="newCatField" hidden><label for="upNewCat">New category name</label><input class="input" id="upNewCat" maxlength="60"></div>`}
    <div class="drop" id="drop" tabindex="0" role="button" aria-label="Choose a file">${I.up}<div class="t">Drop a file here or click to choose</div><div class="muted" style="font-size:12px">PDF, JPG, PNG, Word, Excel · max 5 MB</div></div>
    <input type="file" id="upFile" hidden accept=".pdf,.jpg,.jpeg,.png,.doc,.docx,.xls,.xlsx">
    <div id="upInfo"></div><div class="progress" id="upProg" hidden><span></span></div>`,
  `<button class="btn" data-close>Cancel</button><button class="btn primary" id="upGo" disabled>Upload</button>`);
  let file = null;
  const setFile = f => {
    const err = checkLocalFile(f);
    file = err ? null : f;
    $('#upInfo', m).innerHTML = `<div class="file-line${err ? ' bad' : ''}"><span><b>${esc(f.name)}</b> · ${fmtBytes(f.size)}</span><span>${err ? esc(err) : 'Ready'}</span></div>`;
    $('#upGo', m).disabled = !file;
  };
  const drop = $('#drop', m), input = $('#upFile', m);
  drop.onclick = () => input.click();
  drop.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); input.click(); } };
  input.onchange = () => input.files[0] && setFile(input.files[0]);
  drop.ondragover = e => { e.preventDefault(); drop.classList.add('over'); };
  drop.ondragleave = () => drop.classList.remove('over');
  drop.ondrop = e => { e.preventDefault(); drop.classList.remove('over'); if (e.dataTransfer.files[0]) setFile(e.dataTransfer.files[0]); };
  $('#upCat', m)?.addEventListener('change', e => { $('#newCatField', m).hidden = e.target.value !== 'new'; });
  $('#upGo', m).onclick = async () => {
    const opts = { file, agentId: agent.id, docId: isVersion ? doc.id : null };
    if (!isVersion) {
      const c = $('#upCat', m).value;
      if (c === 'new') { if (!$('#upNewCat', m).value.trim()) return toast('Name the new category.', true); opts.newCategory = $('#upNewCat', m).value.trim(); }
      else opts.categoryId = c;
      opts.title = $('#upTitle', m).value.trim();
    }
    $('#upGo', m).disabled = true;
    const prog = $('#upProg', m); prog.hidden = false;
    try {
      const d = await sendDocument({ ...opts, onProgress: p => { prog.firstElementChild.style.width = Math.round(p * 100) + '%'; } });
      invalidate(); closeModal();
      toast(isVersion ? `Version ${d.versions[0].version} uploaded` : 'Document uploaded');
      go(`#/agents/${agent.id}?folder=${d.category_id}`);
    } catch (e) { toast(e.message, true); $('#upGo', m).disabled = false; prog.hidden = true; }
  };
}

// ---------- modal ----------
function openModal(title, body, foot, { wide = false } = {}) {
  closeModal();
  const back = document.createElement('div');
  back.className = 'modal-back'; back.id = 'modal';
  back.innerHTML = `<div class="modal${wide ? ' wide' : ''}" role="dialog" aria-modal="true" aria-labelledby="modalTitle">
    <div class="modal-head"><h2 id="modalTitle">${esc(title)}</h2><button class="icon-btn" data-close aria-label="Close">${I.x}</button></div>
    <div class="modal-body">${body}</div><div class="modal-foot">${foot}</div></div>`;
  back.addEventListener('mousedown', e => { if (e.target === back) closeModal(); });
  back.addEventListener('click', e => { if (e.target.closest('[data-close]')) closeModal(); });
  document.body.appendChild(back);
  return back;
}
function closeModal() {
  const m = $('#modal'); if (!m) return;
  m.remove(); // remove first so a cleanup that re-renders cannot loop back here
  (m._cleanup || []).forEach(fn => fn());
}
document.addEventListener('keydown', e => { if (e.key === 'Escape' && $('#modal')) closeModal(); });

// ---------- location picker (GPS, place search, click/drag pin) ----------
function locationPickerHtml(p = 'loc') {
  return `
  <div class="loc-tools">
    <div class="loc-search"><label class="search-field" style="height:40px">${I.search}<span class="sr">Search a place</span>
      <input id="${p}Q" type="search" placeholder="Search the shop or a nearby place, e.g. Tumaini Supermarket Rongai" autocomplete="off"></label>
      <div class="loc-results" id="${p}R" role="listbox"></div></div>
    <button class="btn" type="button" id="${p}Gps">${I.pin}Use my current location</button>
  </div>
  <div class="loc-note" id="${p}Note">Standing at the shop? Use your phone's GPS. Or search, or click the map to drop the pin.</div>
  <div class="loc-map" id="${p}Map"></div>
  <div class="grid3">
    <div class="field"><label for="${p}Area">Area or town</label><input class="input" id="${p}Area" maxlength="200"></div>
    <div class="field"><label for="${p}County">County</label><input class="input" id="${p}County" maxlength="200"></div>
    <div class="field"><label for="${p}Coords">Coordinates</label><input class="input num" id="${p}Coords" placeholder="-1.2864, 36.8172"></div>
  </div>
  <div class="field"><label for="${p}Landmark">Street or landmark</label><input class="input" id="${p}Landmark" maxlength="200" placeholder="e.g. Next to Tumaini Supermarket, Magadi Road"></div>`;
}

function mountLocationPicker(root, initial = {}, p = 'loc') {
  const el = id => $(`#${p}${id}`, root);
  el('Area').value = initial.area || ''; el('County').value = initial.county || ''; el('Landmark').value = initial.landmark || '';
  let lat = initial.lat ?? null, lng = initial.lng ?? null;
  const note = (msg, cls = '') => { el('Note').textContent = msg; el('Note').className = 'loc-note ' + cls; };
  const setCoordsInput = () => { el('Coords').value = lat != null ? `${lat.toFixed(6)}, ${lng.toFixed(6)}` : ''; };
  setCoordsInput();
  let map = null, marker = null;
  if (hasLeaflet()) {
    map = L.map(el('Map'), { zoomControl: true });
    tiles().addTo(map);
    if (lat != null) map.setView([lat, lng], 16); else map.fitBounds(KENYA);
    setTimeout(() => map.invalidateSize(), 60);
    map.on('click', e => setPoint(e.latlng.lat, e.latlng.lng, { reverse: true }));
  } else el('Map').innerHTML = '<div class="map-fallback">The map could not load. You can still type coordinates below.</div>';

  function placeMarker() {
    if (!map || lat == null) return;
    if (!marker) {
      marker = L.marker([lat, lng], { draggable: true, icon: pinIcon('#0a66d8', 34) }).addTo(map);
      marker.on('dragend', () => { const ll = marker.getLatLng(); setPoint(ll.lat, ll.lng, { reverse: true, keepView: true }); });
    } else marker.setLatLng([lat, lng]);
  }
  placeMarker();

  async function reverse(keepNote = false) {
    try {
      const r = await fetch(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&addressdetails=1&zoom=18&lat=${lat}&lon=${lng}`, { headers: { 'Accept-Language': 'en' } });
      const j = await r.json(); const ad = j.address || {};
      const area = ad.suburb || ad.neighbourhood || ad.town || ad.village || ad.city || ad.hamlet || '';
      const county = (ad.county || ad.state || '').replace(/ County$/i, '');
      if (area) el('Area').value = area;
      if (county) el('County').value = county;
      if (!el('Landmark').value && (ad.road || j.name)) el('Landmark').value = [j.name, ad.road].filter(Boolean).filter((v, i, arr) => arr.indexOf(v) === i).join(', ');
      if (!keepNote) note('Pin set. Area and county filled in from the map; you can edit them.', 'ok');
    } catch { if (!keepNote) note('Pin set. Fill in the area and county.', 'ok'); }
  }
  let circle = null;
  function showAccuracy(radius) {
    if (!map) return;
    if (circle) circle.remove();
    circle = radius ? L.circle([lat, lng], { radius, color: '#0a66d8', weight: 1, fillColor: '#0a66d8', fillOpacity: 0.1, interactive: false }).addTo(map) : null;
  }
  function setPoint(la, ln, { reverse: rev = false, keepView = false, zoom = 17, accuracy = 0 } = {}) {
    lat = Math.round(la * 1e6) / 1e6; lng = Math.round(ln * 1e6) / 1e6;
    setCoordsInput(); placeMarker(); showAccuracy(accuracy);
    if (map && !keepView) map.setView([lat, lng], Math.max(map.getZoom(), zoom));
    if (rev) reverse();
  }

  el('Coords').addEventListener('change', () => {
    const v = el('Coords').value.trim();
    if (!v) { lat = lng = null; if (marker) { marker.remove(); marker = null; } return; }
    const m = v.match(/^\s*(-?\d+(?:\.\d+)?)\s*[, ]\s*(-?\d+(?:\.\d+)?)\s*$/);
    if (!m || Math.abs(+m[1]) > 90 || Math.abs(+m[2]) > 180) { note('Coordinates should look like -1.2864, 36.8172', 'err'); return; }
    setPoint(+m[1], +m[2], { reverse: true });
  });

  // GPS: keep listening for up to 20 seconds and keep the most precise reading,
  // because the first fix (often from Wi-Fi or cell towers) can be hundreds of metres off.
  const gpsBtn = el('Gps'); const gpsLabel = gpsBtn.innerHTML;
  let watchId = null, stopTimer = null, best = null;
  const stopGps = () => {
    if (watchId != null) navigator.geolocation.clearWatch(watchId);
    watchId = null; clearTimeout(stopTimer); gpsBtn.disabled = false; gpsBtn.innerHTML = gpsLabel;
  };
  const finishGps = () => {
    stopGps();
    if (!best) return note('Could not get your location. Try again outside, or search instead.', 'err');
    const acc = Math.round(best.coords.accuracy);
    reverse(true);
    note(acc <= 30
      ? `Location found, accurate to about ${acc} m. Drag the pin if it is not exactly on the shop.`
      : `Location found, but only accurate to about ${acc} m (this device is guessing from Wi-Fi or mobile towers). For the exact spot, press the button again on a phone at the shop with GPS on, or drag the pin.`,
    acc <= 30 ? 'ok' : 'err');
  };
  gpsBtn.addEventListener('click', () => {
    if (!navigator.geolocation) return note('This device cannot share its location.', 'err');
    if (!window.isSecureContext) return note('Location only works on a secure (https) address.', 'err');
    stopGps(); best = null;
    gpsBtn.disabled = true; gpsBtn.innerHTML = `${I.pin}Locating…`;
    note('Finding your location… allow location access if your browser asks.');
    watchId = navigator.geolocation.watchPosition(pos => {
      if (!best || pos.coords.accuracy < best.coords.accuracy) {
        best = pos;
        setPoint(pos.coords.latitude, pos.coords.longitude, { zoom: 18, accuracy: pos.coords.accuracy });
        note(`Getting a precise fix… now accurate to about ${Math.round(pos.coords.accuracy)} m`);
      }
      if (pos.coords.accuracy <= 12) finishGps();
    }, err => {
      stopGps();
      note(err.code === 1 ? 'Location permission was denied. Allow location for this site in your browser settings, or search instead.' : 'Could not get your location. Try again outside, or search instead.', 'err');
    }, { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 });
    stopTimer = setTimeout(finishGps, 20000);
  });

  const results = el('R'); let found = [];
  const searchPlaces = debounce(async term => {
    if (term.length < 3) { results.classList.remove('open'); return; }
    try {
      const r = await fetch(`https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&limit=6&countrycodes=ke&q=${encodeURIComponent(term)}`, { headers: { 'Accept-Language': 'en' } });
      found = await r.json();
    } catch { found = []; }
    results.innerHTML = found.length ? found.map((f, i) => {
      const [first, ...rest] = f.display_name.split(', ');
      return `<button type="button" data-i="${i}"><div class="t">${esc(f.name || first)}</div><div class="s">${esc(rest.slice(0, 4).join(', '))}</div></button>`;
    }).join('') : '<div class="sp-empty">No places found. Try a nearby landmark.</div>';
    results.classList.add('open');
  }, 450);
  el('Q').addEventListener('input', e => searchPlaces(e.target.value.trim()));
  results.addEventListener('click', e => {
    const b = e.target.closest('button[data-i]'); if (!b) return;
    const f = found[Number(b.dataset.i)];
    results.classList.remove('open'); el('Q').value = f.name || f.display_name.split(',')[0];
    setPoint(+f.lat, +f.lon, { reverse: true });
  });
  const outside = e => { if (!e.target.closest('.loc-search')) results.classList.remove('open'); };
  document.addEventListener('click', outside);

  return {
    value: () => ({ area: el('Area').value.trim(), county: el('County').value.trim(), landmark: el('Landmark').value.trim(), lat, lng }),
    destroy: () => { stopGps(); document.removeEventListener('click', outside); map?.remove(); },
  };
}

// ---------- add / edit sub-agent ----------
function agentFieldsHtml(a = {}, { withName = true } = {}) {
  const v = k => esc(a[k] ?? '');
  return `
  <section class="card form-section"><h2>Details</h2>
    <div class="grid2">
      ${withName ? `<div class="field"><label for="fName">Shop name *</label><input class="input" id="fName" maxlength="200" value="${v('name')}" placeholder="e.g. Kitengela Pay Point"></div>` : ''}
      <div class="field"><label for="fStatus">Status</label><select class="input" id="fStatus">${['Active', 'Suspended', 'Closed'].map(s => `<option ${a.status === s ? 'selected' : ''}>${s}</option>`).join('')}</select></div>
    </div></section>
  <section class="card form-section"><h2>Contact</h2>
    <div class="grid2">
      <div class="field"><label for="fOwner">Owner</label><input class="input" id="fOwner" maxlength="200" value="${v('owner')}"></div>
      <div class="field"><label for="fOperator">Operator</label><input class="input" id="fOperator" maxlength="200" value="${v('operator')}"></div>
      <div class="field"><label for="fPhone">Phone</label><input class="input" id="fPhone" type="tel" maxlength="30" value="${v('phone')}" placeholder="07XX XXX XXX"></div>
      <div class="field"><label for="fAlt">Alt. phone</label><input class="input" id="fAlt" type="tel" maxlength="30" value="${v('alt_phone')}"></div>
      <div class="field"><label for="fEmail">Email</label><input class="input" id="fEmail" type="email" maxlength="200" value="${v('email')}"></div>
      <div class="field"><label for="fId">ID number</label><input class="input" id="fId" maxlength="40" value="${v('id_number')}"></div>
    </div></section>
  <section class="card form-section"><h2>Location</h2>${locationPickerHtml()}</section>
  <section class="card form-section"><h2>Notes</h2><label class="sr" for="fNotes">Notes</label><textarea class="input" id="fNotes" maxlength="2000">${v('notes')}</textarea></section>`;
}

function readAgentFields(root, picker) {
  const g = id => $(`#${id}`, root).value.trim();
  const loc = picker.value();
  return { name: g('fName'), status: g('fStatus'), owner: g('fOwner'), operator: g('fOperator'), phone: g('fPhone'), alt_phone: g('fAlt'), email: g('fEmail'), id_number: g('fId'), notes: g('fNotes'), ...loc };
}

function validateAgent(root, data) {
  $$('.input.bad', root).forEach(i => i.classList.remove('bad'));
  const bad = (id, msg) => { $(`#${id}`, root).classList.add('bad'); $(`#${id}`, root).focus(); toast(msg, true); return false; };
  if ('name' in data && !data.name && !root.dataset.quick) return bad('fName', 'Shop name is required.');
  if (data.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email)) return bad('fEmail', 'Email address is not valid.');
  return true;
}

async function viewAgentForm(view) {
  const cats = await getCategories();
  view.dataset.quick = '1';
  state.cleanup.push(() => { delete view.dataset.quick; });
  view.innerHTML = `
  <div class="add-wrap">
    <div class="page-head" style="margin:0"><div><h1>Add sub-agent</h1><p>Only the store and agent numbers are needed. Send a private link and the sub-agent fills in the rest.</p></div></div>
    <section class="card form-section"><h2>Store and agent number</h2>
      <div class="grid2">
        <div class="field"><label for="fStore">Store number *</label><input class="input num" id="fStore" maxlength="30" inputmode="numeric" autocomplete="off" autofocus><div class="hint" id="hStore">Must be unique · locked once saved</div></div>
        <div class="field"><label for="fAgent">Agent number *</label><input class="input num" id="fAgent" maxlength="30" inputmode="numeric" autocomplete="off"><div class="hint" id="hAgent">Must be unique · locked once saved</div></div>
      </div>
      <div class="field"><label for="fName">Shop name <span class="muted" style="font-weight:400">(optional)</span></label><input class="input" id="fName" maxlength="200" placeholder="Leave empty and the sub-agent adds it"></div>
    </section>
    <details class="more card" id="more"><summary>Add more details yourself <span class="muted">contact, location, documents</span></summary>
      <div class="more-body">
        ${agentFieldsHtml({ status: 'Active' }, { withName: false })}
        <section class="card form-section"><h2>Documents</h2>
          <div class="field" style="max-width:320px"><label for="fCat">Save files in</label><select class="input" id="fCat">${cats.map(c => `<option value="${c.id}">${esc(c.name)}</option>`).join('')}</select></div>
          <div class="drop" id="fDrop" tabindex="0" role="button" aria-label="Choose files">${I.up}<div class="t">Drop files here or click to choose</div><div class="muted" style="font-size:12px">PDF, JPG, PNG, Word, Excel · max 5 MB each</div></div>
          <input type="file" id="fFiles" multiple hidden accept=".pdf,.jpg,.jpeg,.png,.doc,.docx,.xls,.xlsx"><div id="fList" style="display:flex;flex-direction:column;gap:6px"></div></section>
      </div>
    </details>
    <div id="formErr"></div>
    <div class="row" style="justify-content:flex-end"><a class="btn" href="#/agents">Cancel</a><button class="btn" id="saveBtn">Save</button><button class="btn primary" id="saveLinkBtn">Save and send link</button></div>
  </div>`;
  const picker = mountLocationPicker(view);
  state.cleanup.push(() => picker.destroy());
  $('#more').addEventListener('toggle', () => window.dispatchEvent(new Event('resize')));

  // live uniqueness check
  const check = debounce(async () => {
    if (!$('#fStore')) return; // page was left
    const s = $('#fStore').value.trim(), a = $('#fAgent').value.trim();
    if (!s && !a) return;
    const r = await api(`/api/agents/check?store=${encodeURIComponent(s)}&agent=${encodeURIComponent(a)}`).catch(() => null);
    if (!r || !$('#fStore')) return;
    const show = (inp, hint, val, msg) => {
      if (!val) { hint.textContent = 'Must be unique'; hint.className = 'hint'; inp.classList.remove('bad'); return; }
      hint.textContent = msg || 'Available'; hint.className = 'hint ' + (msg ? 'err' : 'ok'); inp.classList.toggle('bad', !!msg);
    };
    show($('#fStore'), $('#hStore'), s, r.store_number); show($('#fAgent'), $('#hAgent'), a, r.agent_number);
  }, 300);
  $('#fStore').addEventListener('input', check); $('#fAgent').addEventListener('input', check);

  // files
  let files = [];
  const paintFiles = () => {
    $('#fList').innerHTML = files.map((f, i) => { const err = checkLocalFile(f); return `<div class="file-line${err ? ' bad' : ''}"><span><b>${esc(f.name)}</b> · ${fmtBytes(f.size)}</span><span>${err ? esc(err) : ''} <button class="icon-btn" data-rm="${i}" aria-label="Remove ${esc(f.name)}" type="button">${I.x}</button></span></div>`; }).join('');
  };
  const addFiles = list => { files = files.concat([...list]); paintFiles(); };
  $('#fDrop').onclick = () => $('#fFiles').click();
  $('#fDrop').onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $('#fFiles').click(); } };
  $('#fFiles').onchange = e => { addFiles(e.target.files); e.target.value = ''; };
  $('#fDrop').ondragover = e => { e.preventDefault(); $('#fDrop').classList.add('over'); };
  $('#fDrop').ondragleave = () => $('#fDrop').classList.remove('over');
  $('#fDrop').ondrop = e => { e.preventDefault(); $('#fDrop').classList.remove('over'); addFiles(e.dataTransfer.files); };
  $('#fList').onclick = e => { const b = e.target.closest('[data-rm]'); if (b) { files.splice(Number(b.dataset.rm), 1); paintFiles(); } };

  const save = async withLink => {
    const btn = withLink ? $('#saveLinkBtn') : $('#saveBtn'); const label = btn.textContent;
    const data = { store_number: $('#fStore').value.trim(), agent_number: $('#fAgent').value.trim(), ...readAgentFields(view, picker) };
    if (!data.store_number) { $('#fStore').classList.add('bad'); $('#fStore').focus(); return toast('Store number is required.', true); }
    if (!data.agent_number) { $('#fAgent').classList.add('bad'); $('#fAgent').focus(); return toast('Agent number is required.', true); }
    if (!validateAgent(view, data)) return;
    if (files.some(checkLocalFile)) return toast('Remove the files marked in red first.', true);
    btn.disabled = true; btn.textContent = 'Saving…';
    try {
      const created = await api('/api/agents', { method: 'POST', json: data });
      let failed = 0;
      const catId = $('#fCat').value;
      for (const f of files) {
        try { await sendDocument({ agentId: created.id, file: f, categoryId: catId }); } catch { failed++; }
      }
      invalidate();
      toast(failed ? `Saved. ${failed} file(s) could not be uploaded.` : `Store ${created.store_number} added`, !!failed);
      if (withLink) state.pendingLink = created.id;
      go(`#/agents/${created.id}`);
    } catch (e) {
      btn.disabled = false; btn.textContent = label;
      const map = { store_number: 'fStore', agent_number: 'fAgent', name: 'fName', email: 'fEmail', coords: 'locCoords' };
      if (e.field && map[e.field]) { $(`#${map[e.field]}`).classList.add('bad'); $(`#${map[e.field]}`).focus(); }
      $('#formErr').innerHTML = `<div class="error-box">${esc(e.message)}</div>`;
    }
  };
  $('#saveBtn').onclick = () => save(false);
  $('#saveLinkBtn').onclick = () => save(true);
}

function editAgentModal(a) {
  const m = openModal(`Edit ${a.name}`, `
    <div class="row"><span class="chip">${I.lock}<span class="muted">Store no.</span><b class="num">${esc(a.store_number)}</b></span><span class="chip">${I.lock}<span class="muted">Agent no.</span><b class="num">${esc(a.agent_number)}</b></span><span class="muted" style="font-size:12px">Locked: these never change</span></div>
    ${agentFieldsHtml(a)}<div id="editErr"></div>`,
  `<button class="btn" data-close>Cancel</button><button class="btn primary" id="editSave">Save changes</button>`, { wide: true });
  $$('.card.form-section', m).forEach(s => { s.classList.remove('card'); s.style.padding = '0'; });
  const picker = mountLocationPicker(m, a);
  m._cleanup = [() => picker.destroy()];
  $('#editSave', m).onclick = async () => {
    const data = readAgentFields(m, picker);
    if (!validateAgent(m, data)) return;
    $('#editSave', m).disabled = true;
    try { await api(`/api/agents/${a.id}`, { method: 'PATCH', json: data }); invalidate(); closeModal(); toast('Changes saved'); route(); }
    catch (e) { $('#editErr', m).innerHTML = `<div class="error-box">${esc(e.message)}</div>`; $('#editSave', m).disabled = false; }
  };
}

function deleteAgentModal(a) {
  const n = a.documents?.length || 0;
  const m = openModal(`Delete ${a.name}?`, `
    <p style="margin:0">This removes the sub-agent${n ? ` and their ${n} document${n === 1 ? '' : 's'} (all versions)` : ''} for good. Store ${esc(a.store_number)} and agent ${esc(a.agent_number)} become free to use again.</p>
    <div class="field"><label for="delConfirm">Type the store number <b class="num">${esc(a.store_number)}</b> to confirm</label><input class="input num" id="delConfirm" autocomplete="off"></div>`,
  `<button class="btn" data-close>Cancel</button><button class="btn danger" id="delGo" disabled>Delete</button>`);
  const inp = $('#delConfirm', m), go_ = $('#delGo', m);
  inp.focus();
  inp.oninput = () => { go_.disabled = inp.value.trim() !== a.store_number; };
  go_.onclick = async () => {
    go_.disabled = true; go_.textContent = 'Deleting…';
    try { await api(`/api/agents/${a.id}`, { method: 'DELETE' }); invalidate(); closeModal(); toast(`${a.name} deleted`); go('#/agents?view=list'); refreshNavCount(); }
    catch (e) { toast(e.message, true); go_.disabled = false; go_.textContent = 'Delete'; }
  };
}
function refreshNavCount() { getAgents().then(x => { const c = $('#navCount'); if (c) c.textContent = x.length; }).catch(() => {}); }

// ---------- Settings ----------
async function viewSettings(view) {
  const s = await api('/api/stats');
  const st = s.storage;
  view.innerHTML = `
  <div class="settings">
    <div class="page-head" style="margin:0"><div><h1>Settings</h1></div></div>
    <section class="card set-card">
      <div class="set-row"><div><div class="t">Your account</div><div class="s">${esc(state.me.name || 'Admin')} · ${esc(state.me.email)}</div></div><button class="btn small" id="acctBtn">Change name, email or password</button></div>
      <div class="set-row"><div><div class="t">Sub-agents</div><div class="s">${s.total} saved</div></div><a class="link-btn" href="#/agents?view=list">Open</a></div>
      <div class="set-row"><div><div class="t">Documents</div><div class="s">${s.documents} · ${fmtBytes(st.bytes)} of ${fmtBytes(st.limit)}</div></div><a class="link-btn" href="#/documents">Open</a></div>
      <div class="set-row"><div><div class="t">Database</div><div class="s">${fmtBytes(st.dbBytes)} of ${fmtBytes(st.dbLimit)}</div></div></div>
    </section>
    <section class="card set-card danger-zone">
      <div class="set-row"><div><div class="t">Clear all data</div><div class="s">Deletes every sub-agent, document, file, link and extra folder. Your sign-in stays. This cannot be undone.</div></div><button class="btn danger" id="clearBtn">Clear all data</button></div>
    </section>
  </div>`;
  $('#acctBtn').onclick = () => accountModal();
  $('#clearBtn').onclick = () => {
    const m = openModal('Clear all data?', `
      <p style="margin:0">This deletes <b>${s.total} sub-agents</b> and <b>${s.documents} documents</b> with all their files. Your admin account stays.</p>
      <div class="field"><label for="clrConfirm">Type <b>DELETE</b> to confirm</label><input class="input" id="clrConfirm" autocomplete="off"></div>`,
    `<button class="btn" data-close>Cancel</button><button class="btn danger" id="clrGo" disabled>Clear all data</button>`);
    const inp = $('#clrConfirm', m), b = $('#clrGo', m);
    inp.focus(); inp.oninput = () => { b.disabled = inp.value.trim() !== 'DELETE'; };
    b.onclick = async () => {
      b.disabled = true; b.textContent = 'Clearing…';
      try { await api('/api/admin/clear', { method: 'POST', json: { confirm: 'DELETE' } }); invalidate(); closeModal(); toast('All data cleared'); refreshNavCount(); refreshAlerts(); route(); }
      catch (e) { toast(e.message, true); b.disabled = false; b.textContent = 'Clear all data'; }
    };
  };
}

function accountModal() {
  const me = state.me;
  const m = openModal('Your account', `
    <div class="grid2">
      <div class="field"><label for="acName">Name</label><input class="input" id="acName" maxlength="100" value="${esc(me.name || '')}" autocomplete="name"></div>
      <div class="field"><label for="acEmail">Email (used to sign in)</label><input class="input" id="acEmail" type="email" maxlength="200" value="${esc(me.email)}" autocomplete="username"></div>
      <div class="field"><label for="acNew">New password <span class="muted" style="font-weight:400">(leave empty to keep)</span></label><input class="input" id="acNew" type="password" autocomplete="new-password" minlength="10"><div class="hint">At least 10 characters</div></div>
      <div class="field"><label for="acNew2">Repeat new password</label><input class="input" id="acNew2" type="password" autocomplete="new-password"></div>
    </div>
    <div class="field"><label for="acCur">Current password *</label><input class="input" id="acCur" type="password" autocomplete="current-password"><div class="hint">Needed to save any change. Changing the password signs out your other devices.</div></div>
    <div id="acErr"></div>`,
  `<button class="btn" data-close>Cancel</button><button class="btn primary" id="acSave">Save</button>`, { wide: true });
  const v = id => $(`#${id}`, m).value;
  $('#acSave', m).onclick = async () => {
    $$('.input.bad', m).forEach(i => i.classList.remove('bad'));
    const bad = (id, msg) => { $(`#${id}`, m).classList.add('bad'); $(`#${id}`, m).focus(); $('#acErr', m).innerHTML = `<div class="error-box">${esc(msg)}</div>`; };
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v('acEmail').trim())) return bad('acEmail', 'Enter a valid email.');
    if (v('acNew') && v('acNew').length < 10) return bad('acNew', 'Use a new password of at least 10 characters.');
    if (v('acNew') !== v('acNew2')) return bad('acNew2', 'The two new passwords are not the same.');
    if (!v('acCur')) return bad('acCur', 'Enter your current password.');
    $('#acSave', m).disabled = true;
    try {
      const u = await api('/api/me', { method: 'PATCH', json: { name: v('acName').trim(), email: v('acEmail').trim(), current_password: v('acCur'), new_password: v('acNew') || undefined } });
      state.me = { ...state.me, ...u };
      closeModal(); toast(v('acNew') ? 'Account and password saved' : 'Account saved');
      renderShell(); route();
    } catch (e) {
      $('#acSave', m).disabled = false;
      const map = { current_password: 'acCur', email: 'acEmail', new_password: 'acNew' };
      bad(map[e.field] || 'acCur', e.message);
    }
  };
}

// ---------- Documents ----------
async function viewDocuments(view, params) {
  const cats = await getCategories();
  let catId = Number(params.get('category')) || cats[0]?.id;
  view.innerHTML = `
  <div class="page-head"><div><h1>Documents</h1><p>All documents across your sub-agents</p></div>
    <label class="search-field" style="width:300px;max-width:100%">${I.search}<span class="sr">Search documents</span><input id="dq" type="search" placeholder="Search title, sub-agent, store no."></label></div>
  <div class="folders" id="dFolders"></div>
  <div id="dList"></div>`;
  const paintFolders = () => {
    const withMeta = cats.map(c => ({ ...c, updated: null }));
    $('#dFolders').innerHTML = withMeta.map((c, i) => folderHtml(c, { on: c.id === catId, index: i })).join('') + newFolderHtml();
  };
  const paintList = async () => {
    const qs = new URLSearchParams(); if (catId) qs.set('category', catId);
    const term = $('#dq').value.trim(); if (term) qs.set('q', term);
    const docs = await api('/api/documents?' + qs);
    const cat = cats.find(c => c.id === catId);
    $('#dList').innerHTML = `<div class="section-title">${esc(cat ? cat.name : 'Documents')}<small>${docs.length} document${docs.length === 1 ? '' : 's'}</small></div>
    <div class="card">${docs.length ? `<div class="table-wrap"><table class="list"><thead><tr><th></th><th>Document</th><th>Sub-agent</th><th>Store no.</th><th>Version</th><th>Size</th><th>Updated</th><th></th></tr></thead><tbody>
      ${docs.map(d => `<tr><td style="width:56px">${thumbHtml(d.original_name)}</td><td><div style="font-weight:500">${esc(d.title)}</div><div class="muted" style="font-size:12px">${esc(d.original_name)}</div></td>
        <td><a href="#/agents/${d.agent_id}?folder=${d.category_id}">${esc(d.agent_name)}</a></td><td class="num">${esc(d.store_number)}</td><td>${d.version}</td><td class="muted">${fmtBytes(d.size)}</td><td class="muted">${esc(fmtDate(d.updated_at))}</td>
        <td style="white-space:nowrap"><a class="btn small" href="/api/files/${d.version_id}" download>${I.down}Download</a></td></tr>`).join('')}</tbody></table></div>`
      : `<div class="empty">No documents here yet. Open a sub-agent's profile to upload one.</div>`}</div>`;
  };
  paintFolders(); await paintList();
  $('#dFolders').addEventListener('click', e => {
    if (e.target.closest('[data-newcat]')) return newCategoryModal(c => go(`#/documents?category=${c.id}`));
    const f = e.target.closest('[data-cat]'); if (!f) return;
    catId = Number(f.dataset.cat); paintFolders(); paintList();
  });
  $('#dq').addEventListener('input', debounce(paintList, 250));
}

// ---------- start ----------
window.addEventListener('hashchange', () => { if (!location.pathname.startsWith('/s')) route(); });
(async function start() {
  if (location.pathname === '/s' || location.pathname === '/s/') return renderSubmit();
  try { state.config = await api('/api/config'); } catch { /* keep defaults */ }
  if (state.config.setupNeeded && state.config.setupEnabled) return renderSetup();
  try { state.me = await api('/api/me'); } catch { return; }
  renderShell(); route();
})();
