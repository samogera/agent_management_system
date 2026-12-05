'use strict';
// Sub-Agent Manager: a small, dependency-free web app for managing M-Pesa sub-agents.
// Run with: node server.js   (Node.js 22.5 or newer)
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { Readable } = require('node:stream');

const config = require('./lib/config');
const { db, q, tx, AGENT_FIELDS, listDocuments, stats, search } = require('./lib/db');
const auth = require('./lib/auth');
const files = require('./lib/files');

const PUBLIC_DIR = path.join(config.ROOT, 'public');

// ---------- helpers ----------
class HttpError extends Error {
  constructor(status, message, extra) { super(message); this.status = status; this.extra = extra; }
}

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'same-origin',
  'X-Frame-Options': 'DENY',
  'Content-Security-Policy': [
    "default-src 'self'",
    "script-src 'self' https://unpkg.com",
    "style-src 'self' 'unsafe-inline' https://unpkg.com https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com",
    "img-src 'self' data: blob: https://*.basemaps.cartocdn.com https://unpkg.com",
    "connect-src 'self' https://nominatim.openstreetmap.org",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join('; '),
};

function send(res, status, body, headers = {}) {
  const isBuf = Buffer.isBuffer(body);
  const payload = isBuf || typeof body === 'string' ? body : JSON.stringify(body);
  res.writeHead(status, {
    ...SECURITY_HEADERS,
    'Content-Type': isBuf || typeof body === 'string' ? 'text/plain; charset=utf-8' : 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...headers,
  });
  res.end(payload);
}

async function readBody(req, limit) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new HttpError(413, 'The upload is too large. Files must be 5 MB or less.');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function readJson(req) {
  const buf = await readBody(req, 256 * 1024);
  if (!buf.length) return {};
  try { return JSON.parse(buf.toString('utf8')); } catch { throw new HttpError(400, 'Invalid JSON.'); }
}

async function readForm(req, limit) {
  const declared = Number(req.headers['content-length'] || 0);
  if (declared > limit) throw new HttpError(413, 'The upload is too large. Files must be 5 MB or less.');
  const body = await readBody(req, limit);
  const request = new Request('http://local/upload', { method: 'POST', headers: { 'content-type': req.headers['content-type'] || '' }, body });
  try { return await request.formData(); } catch { throw new HttpError(400, 'Could not read the uploaded form.'); }
}

const str = (v, max = 200) => String(v ?? '').trim().slice(0, max);
const NUMBER_RE = /^[A-Za-z0-9-]{1,30}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const STATUSES = ['Active', 'Suspended', 'Closed'];

// Clean and check the editable sub-agent fields. `partial` allows missing fields (for edits).
function cleanAgent(input, { partial = false } = {}) {
  const out = {};
  for (const f of AGENT_FIELDS) {
    if (!(f in input)) continue;
    if (f === 'lat' || f === 'lng') {
      const v = input[f];
      if (v === null || v === '' || v === undefined) { out[f] = null; continue; }
      const n = Number(v);
      const max = f === 'lat' ? 90 : 180;
      if (!Number.isFinite(n) || Math.abs(n) > max) throw new HttpError(400, 'Coordinates are not valid.', { field: 'coords' });
      out[f] = Math.round(n * 1e6) / 1e6;
    } else {
      out[f] = str(input[f], f === 'notes' ? 2000 : 200);
    }
  }
  if (!partial || 'name' in out) {
    if (!out.name) throw new HttpError(400, 'Shop name is required.', { field: 'name' });
  }
  if ('status' in out && !STATUSES.includes(out.status)) throw new HttpError(400, 'Status must be Active, Suspended or Closed.', { field: 'status' });
  if (out.email && !EMAIL_RE.test(out.email)) throw new HttpError(400, 'Email address is not valid.', { field: 'email' });
  if (('lat' in out) !== ('lng' in out) || (out.lat === null) !== (out.lng === null)) {
    throw new HttpError(400, 'Give both latitude and longitude, or neither.', { field: 'coords' });
  }
  return out;
}

function cleanNumbers(input) {
  const store = str(input.store_number, 30);
  const agent = str(input.agent_number, 30);
  if (!store) throw new HttpError(400, 'Store number is required.', { field: 'store_number' });
  if (!agent) throw new HttpError(400, 'Agent number is required.', { field: 'agent_number' });
  if (!NUMBER_RE.test(store)) throw new HttpError(400, 'Store number can only contain letters, digits and dashes.', { field: 'store_number' });
  if (!NUMBER_RE.test(agent)) throw new HttpError(400, 'Agent number can only contain letters, digits and dashes.', { field: 'agent_number' });
  return { store, agent };
}

function numberConflicts(store, agent) {
  const s = store ? q.agentByStore.get(store) : null;
  const a = agent ? q.agentByAgentNo.get(agent) : null;
  return {
    store_number: s ? `Already used by ${s.name} (store ${s.store_number}).` : null,
    agent_number: a ? `Already used by ${a.name} (store ${a.store_number}).` : null,
  };
}

function createAgent(input) {
  const { store, agent } = cleanNumbers(input);
  const fields = cleanAgent({ status: 'Active', ...input });
  const conflicts = numberConflicts(store, agent);
  if (conflicts.store_number) throw new HttpError(409, conflicts.store_number, { field: 'store_number' });
  if (conflicts.agent_number) throw new HttpError(409, conflicts.agent_number, { field: 'agent_number' });
  const cols = ['store_number', 'agent_number', ...Object.keys(fields)];
  const vals = [store, agent, ...Object.values(fields)];
  const r = db.prepare(`INSERT INTO sub_agents (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`).run(...vals);
  return q.agentById.get(r.lastInsertRowid);
}

function getCategory(form) {
  const newName = str(form.get('new_category'), 60);
  if (newName) {
    const existing = q.categoryByName.get(newName);
    if (existing) return existing;
    const r = q.insertCategory.run(newName);
    return q.categoryById.get(r.lastInsertRowid);
  }
  const cat = q.categoryById.get(Number(form.get('category_id')));
  if (!cat) throw new HttpError(400, 'Choose a category for this document.', { field: 'category' });
  return cat;
}

async function fileFromForm(form) {
  const file = form.get('file');
  if (!file || typeof file === 'string') throw new HttpError(400, 'Choose a file to upload.', { field: 'file' });
  const buffer = Buffer.from(await file.arrayBuffer());
  try {
    const { ext, mime } = files.checkFile(file.name, buffer);
    return { buffer, ext, mime, name: files.cleanName(file.name) };
  } catch (e) {
    if (e instanceof files.UploadError) throw new HttpError(400, e.message, { field: 'file' });
    throw e;
  }
}

// If saving the database record fails, remove the file we just wrote.
function withCleanup(stored, fn) {
  try { return fn(); } catch (e) { fs.rmSync(files.filePath(stored), { force: true }); throw e; }
}

function documentDetail(id) {
  const doc = q.documentById.get(id);
  if (!doc) return null;
  return { ...doc, versions: q.versionsForDoc.all(id) };
}

// Minimal CSV parser (handles quotes, commas and new lines inside quotes).
function parseCsv(text) {
  const rows = []; let row = []; let cell = ''; let inQ = false;
  text = text.replace(/^﻿/, '');
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQ) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') inQ = false;
      else cell += c;
    } else if (c === '"') inQ = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows.filter(r => r.some(v => v.trim() !== ''));
}

const CSV_ALIASES = { latitude: 'lat', longitude: 'lng', long: 'lng', shop_name: 'name', store_no: 'store_number', agent_no: 'agent_number', store: 'store_number', agent: 'agent_number', id_no: 'id_number' };

// ---------- routes ----------
const routes = [];
const route = (method, pattern, handler, opts = {}) => {
  const keys = [];
  const re = new RegExp('^' + pattern.replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([^/]+)'; }) + '$');
  routes.push({ method, re, keys, handler, public: !!opts.public });
};

route('POST', '/api/login', async (req, res) => {
  const ip = req.socket.remoteAddress || '';
  if (!auth.loginAllowed(ip)) throw new HttpError(429, 'Too many attempts. Try again in 15 minutes.');
  const { email, password } = await readJson(req);
  const user = q.userByEmail.get(str(email, 200));
  if (!user || !auth.verifyPassword(String(password || ''), user.password_hash)) {
    auth.noteLoginFailure(ip);
    throw new HttpError(401, 'Email or password is incorrect.');
  }
  auth.clearLoginFailures(ip);
  send(res, 200, { id: user.id, email: user.email, name: user.name }, { 'Set-Cookie': auth.createSession(user.id) });
}, { public: true });

route('POST', '/api/logout', async (req, res) => {
  send(res, 200, { ok: true }, { 'Set-Cookie': auth.destroySession(req) });
}, { public: true });

route('GET', '/api/me', async (req, res, { user }) => send(res, 200, { id: user.id, email: user.email, name: user.name }));

route('GET', '/api/stats', async (req, res) => send(res, 200, stats()));

route('GET', '/api/search', async (req, res, { url }) => {
  const term = str(url.searchParams.get('q'), 80);
  send(res, 200, term ? search(term) : { agents: [], documents: [] });
});

route('GET', '/api/agents', async (req, res) => send(res, 200, q.allAgents.all()));

route('GET', '/api/agents/check', async (req, res, { url }) => {
  const store = str(url.searchParams.get('store'), 30);
  const agent = str(url.searchParams.get('agent'), 30);
  send(res, 200, numberConflicts(store, agent));
});

route('POST', '/api/agents', async (req, res) => {
  const agent = createAgent(await readJson(req));
  send(res, 201, agent);
});

route('GET', '/api/agents/:id', async (req, res, { params }) => {
  const agent = q.agentById.get(Number(params.id));
  if (!agent) throw new HttpError(404, 'Sub-agent not found.');
  send(res, 200, { ...agent, documents: listDocuments({ agentId: agent.id }) });
});

route('PATCH', '/api/agents/:id', async (req, res, { params }) => {
  const id = Number(params.id);
  const current = q.agentById.get(id);
  if (!current) throw new HttpError(404, 'Sub-agent not found.');
  const input = await readJson(req);
  if (('store_number' in input && str(input.store_number) !== current.store_number) ||
      ('agent_number' in input && str(input.agent_number) !== current.agent_number)) {
    throw new HttpError(400, 'Store and agent numbers are locked and cannot be changed.');
  }
  const fields = cleanAgent(input, { partial: true });
  const keys = Object.keys(fields);
  if (keys.length) {
    db.prepare(`UPDATE sub_agents SET ${keys.map(k => `${k} = ?`).join(', ')}, updated_at = datetime('now') WHERE id = ?`)
      .run(...Object.values(fields), id);
  }
  send(res, 200, q.agentById.get(id));
});

route('GET', '/api/categories', async (req, res) => send(res, 200, q.categories.all()));

route('POST', '/api/categories', async (req, res) => {
  const name = str((await readJson(req)).name, 60);
  if (!name) throw new HttpError(400, 'Give the category a name.', { field: 'name' });
  if (q.categoryByName.get(name)) throw new HttpError(409, 'That category already exists.', { field: 'name' });
  const r = q.insertCategory.run(name);
  send(res, 201, q.categoryById.get(r.lastInsertRowid));
});

route('GET', '/api/documents', async (req, res, { url }) => {
  send(res, 200, listDocuments({
    categoryId: Number(url.searchParams.get('category')) || undefined,
    search: str(url.searchParams.get('q'), 80) || undefined,
  }));
});

route('GET', '/api/documents/:id', async (req, res, { params }) => {
  const doc = documentDetail(Number(params.id));
  if (!doc) throw new HttpError(404, 'Document not found.');
  send(res, 200, doc);
});

const UPLOAD_LIMIT = config.MAX_FILE_BYTES + 64 * 1024; // file plus form overhead

route('POST', '/api/agents/:id/documents', async (req, res, { params, user }) => {
  const agent = q.agentById.get(Number(params.id));
  if (!agent) throw new HttpError(404, 'Sub-agent not found.');
  const form = await readForm(req, UPLOAD_LIMIT);
  const f = await fileFromForm(form);
  const title = str(form.get('title'), 160) || f.name.replace(/\.[^.]+$/, '');
  const stored = files.saveFile(f.ext, f.buffer);
  const docId = withCleanup(stored, () => tx(() => {
    const cat = getCategory(form);
    const r = q.insertDocument.run(agent.id, cat.id, title);
    q.insertVersion.run(r.lastInsertRowid, 1, f.name, stored, f.mime, f.buffer.length, user.id);
    return r.lastInsertRowid;
  }));
  send(res, 201, documentDetail(docId));
});

route('POST', '/api/documents/:id/versions', async (req, res, { params, user }) => {
  const id = Number(params.id);
  if (!q.documentById.get(id)) throw new HttpError(404, 'Document not found.');
  const form = await readForm(req, UPLOAD_LIMIT);
  const f = await fileFromForm(form);
  const stored = files.saveFile(f.ext, f.buffer);
  withCleanup(stored, () => tx(() => {
    const v = q.nextVersion.get(id).v;
    q.insertVersion.run(id, v, f.name, stored, f.mime, f.buffer.length, user.id);
    q.touchDocument.run(id);
  }));
  send(res, 201, documentDetail(id));
});

route('GET', '/api/files/:id', async (req, res, { params, url }) => {
  const v = q.versionById.get(Number(params.id));
  if (!v) throw new HttpError(404, 'File not found.');
  const p = files.filePath(v.stored_name);
  if (!fs.existsSync(p)) throw new HttpError(404, 'File is missing from storage.');
  const inline = url.searchParams.get('inline') === '1' && /^(application\/pdf|image\/(png|jpeg))$/.test(v.mime);
  const ascii = v.original_name.replace(/[^\x20-\x7e]/g, '_');
  res.writeHead(200, {
    ...SECURITY_HEADERS,
    'Content-Type': v.mime,
    'Content-Length': v.size,
    'Cache-Control': 'private, max-age=0, no-store',
    'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(v.original_name)}`,
  });
  fs.createReadStream(p).pipe(res);
});

route('POST', '/api/import', async (req, res) => {
  const form = await readForm(req, 2 * 1024 * 1024);
  const file = form.get('file');
  if (!file || typeof file === 'string') throw new HttpError(400, 'Choose a CSV file.');
  const rows = parseCsv(await file.text());
  if (rows.length < 2) throw new HttpError(400, 'The CSV file has no rows.');
  const headers = rows[0].map(h => {
    const k = h.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
    return CSV_ALIASES[k] || k;
  });
  if (!headers.includes('store_number') || !headers.includes('agent_number') || !headers.includes('name')) {
    throw new HttpError(400, 'The CSV needs store_number, agent_number and name columns.');
  }
  let created = 0; const errors = [];
  rows.slice(1).forEach((r, i) => {
    const input = {};
    headers.forEach((h, j) => { input[h] = r[j] ?? ''; });
    if (!input.status) delete input.status;
    if (input.lat === '' && input.lng === '') { delete input.lat; delete input.lng; }
    try { createAgent(input); created++; } catch (e) {
      errors.push({ row: i + 2, message: e instanceof HttpError ? e.message : 'Could not save this row.' });
    }
  });
  send(res, 200, { created, errors });
});

// ---------- static files ----------
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.csv': 'text/csv; charset=utf-8', '.webmanifest': 'application/manifest+json' };

function serveStatic(req, res, pathname) {
  let rel = decodeURIComponent(pathname);
  if (rel === '/' || !path.extname(rel)) rel = '/index.html';
  const p = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!p.startsWith(PUBLIC_DIR + path.sep) || !fs.existsSync(p) || !fs.statSync(p).isFile()) return send(res, 404, 'Not found');
  res.writeHead(200, {
    ...SECURITY_HEADERS,
    'Content-Type': MIME[path.extname(p)] || 'application/octet-stream',
    'Cache-Control': rel === '/index.html' ? 'no-cache' : 'public, max-age=3600',
  });
  fs.createReadStream(p).pipe(res);
}

// ---------- server ----------
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://local');
  try {
    if (!url.pathname.startsWith('/api/')) {
      if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Method not allowed');
      return serveStatic(req, res, url.pathname);
    }
    // Block cross-site writes: a browser always sends Origin on these requests.
    if (req.method !== 'GET' && req.headers.origin) {
      const originHost = (() => { try { return new URL(req.headers.origin).host; } catch { return ''; } })();
      if (originHost !== req.headers.host) throw new HttpError(403, 'Cross-site request blocked.');
    }
    for (const r of routes) {
      if (r.method !== req.method) continue;
      const m = r.re.exec(url.pathname);
      if (!m) continue;
      const params = Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])]));
      const user = r.public ? null : auth.currentUser(req);
      if (!r.public && !user) throw new HttpError(401, 'Please sign in.');
      return await r.handler(req, res, { params, url, user });
    }
    throw new HttpError(404, 'Not found.');
  } catch (e) {
    if (e instanceof HttpError) return send(res, e.status, { error: e.message, ...(e.extra || {}) });
    if (String(e.message).includes('UNIQUE constraint failed')) return send(res, 409, { error: 'That store or agent number is already in use.' });
    if (String(e.message).includes('cannot be changed')) return send(res, 400, { error: e.message });
    console.error(e);
    if (!res.headersSent) send(res, 500, { error: 'Something went wrong on the server.' });
    else res.destroy();
  }
});

if (require.main === module) {
  server.listen(config.PORT, config.HOST, () => {
    console.log(`Sub-Agent Manager running at http://${config.HOST}:${config.PORT}`);
    if (q.countUsers.get().n === 0) console.log('No users yet. Create one with: npm run create-user -- you@example.com "a strong password" "Your Name"');
  });
}

module.exports = { server, parseCsv };
