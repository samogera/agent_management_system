'use strict';
// Sub-Agent Manager: a small web app for managing M-Pesa sub-agents.
//  - Locally / on a server:  node server.js          (SQLite + files on disk)
//  - On Vercel:              api/index.js uses `handler` (Postgres + private Vercel Blob)
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const config = require('./lib/config');
const repo = require('./lib/db');
const auth = require('./lib/auth');
const { storage, checkContent, cleanName, isStoredName, extOf, UploadError, ALLOWED_MIMES } = require('./lib/files');

const PUBLIC_DIR = path.join(config.ROOT, 'public');

// ---------- helpers ----------
class HttpError extends Error {
  constructor(status, message, extra) { super(message); this.status = status; this.extra = extra; }
}

const CSP = [
  "default-src 'self'",
  "script-src 'self' https://unpkg.com",
  "style-src 'self' 'unsafe-inline' https://unpkg.com https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com",
  "img-src 'self' data: blob: https://tile.openstreetmap.org https://unpkg.com",
  "connect-src 'self' https://nominatim.openstreetmap.org https://vercel.com https://*.vercel-storage.com",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join('; ');
const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin', // OpenStreetMap tiles and search require a Referer
  'X-Frame-Options': 'DENY',
  'Content-Security-Policy': CSP,
};

function send(res, status, body, headers = {}) {
  const isText = typeof body === 'string';
  res.writeHead(status, {
    ...SECURITY_HEADERS,
    'Content-Type': isText ? 'text/plain; charset=utf-8' : 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...headers,
  });
  res.end(isText ? body : JSON.stringify(body));
}

async function readBody(req, limit) {
  const chunks = []; let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new HttpError(413, 'The upload is too large. Files must be 5 MB or less.');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function readJson(req) {
  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) return req.body; // already parsed by host
  const buf = await readBody(req, 256 * 1024);
  if (!buf.length) return {};
  try { return JSON.parse(buf.toString('utf8')); } catch { throw new HttpError(400, 'Invalid JSON.'); }
}

async function readForm(req, limit) {
  if (Number(req.headers['content-length'] || 0) > limit) throw new HttpError(413, 'The upload is too large. Files must be 5 MB or less.');
  const body = await readBody(req, limit);
  const request = new Request('http://local/upload', { method: 'POST', headers: { 'content-type': req.headers['content-type'] || '' }, body });
  try { return await request.formData(); } catch { throw new HttpError(400, 'Could not read the uploaded form.'); }
}

const str = (v, max = 200) => String(v ?? '').trim().slice(0, max);
const NUMBER_RE = /^[A-Za-z0-9-]{1,30}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const STATUSES = ['Active', 'Suspended', 'Closed'];

function cleanAgent(input, { partial = false } = {}) {
  const out = {};
  for (const f of repo.AGENT_FIELDS) {
    if (!(f in input)) continue;
    if (f === 'lat' || f === 'lng') {
      const v = input[f];
      if (v === null || v === '' || v === undefined) { out[f] = null; continue; }
      const n = Number(v);
      if (!Number.isFinite(n) || Math.abs(n) > (f === 'lat' ? 90 : 180)) throw new HttpError(400, 'Coordinates are not valid.', { field: 'coords' });
      out[f] = Math.round(n * 1e6) / 1e6;
    } else out[f] = str(input[f], f === 'notes' ? 2000 : 200);
  }
  if ((!partial || 'name' in out) && !out.name) throw new HttpError(400, 'Shop name is required.', { field: 'name' });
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

async function numberConflicts(store, agent) {
  const [s, a] = await Promise.all([store ? repo.agentByStore(store) : null, agent ? repo.agentByAgentNo(agent) : null]);
  return {
    store_number: s ? `Already used by ${s.name} (store ${s.store_number}).` : null,
    agent_number: a ? `Already used by ${a.name} (store ${a.store_number}).` : null,
  };
}

async function createAgent(input) {
  const { store, agent } = cleanNumbers(input);
  const fields = cleanAgent({ status: 'Active', ...input, name: str(input.name, 200) || `Store ${store}` });
  const c = await numberConflicts(store, agent);
  if (c.store_number) throw new HttpError(409, c.store_number, { field: 'store_number' });
  if (c.agent_number) throw new HttpError(409, c.agent_number, { field: 'agent_number' });
  return repo.insertAgent(store, agent, fields);
}

function categoryFrom(getter) {
  const newName = str(getter('new_category'), 60);
  if (newName) return { newName };
  const id = Number(getter('category_id'));
  if (!id) throw new HttpError(400, 'Choose a category for this document.', { field: 'category' });
  return { id };
}

async function documentDetail(id) {
  const doc = await repo.documentById(id);
  if (!doc) return null;
  return { ...doc, versions: await repo.versionsForDoc(id) };
}

// Turn checks thrown while saving a file into friendly 400 errors.
async function guardUpload(fn) {
  try { return await fn(); } catch (e) {
    if (e instanceof UploadError) throw new HttpError(400, e.message, { field: 'file' });
    if (e.status) throw new HttpError(e.status, e.message, { field: e.field });
    throw e;
  }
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

route('GET', '/api/config', async (req, res) => {
  const users = await repo.countUsers();
  send(res, 200, { uploadMode: storage.mode, setupNeeded: users === 0, setupEnabled: users === 0 && !!config.SETUP_CODE });
}, { public: true });

// First admin account, created from the browser with the one-time SETUP_CODE.
route('POST', '/api/setup', async (req, res) => {
  if ((await repo.countUsers()) > 0) throw new HttpError(403, 'Setup is already done. Please sign in.');
  if (!config.SETUP_CODE) throw new HttpError(403, 'Setup is not enabled on this server.');
  const { code, email, password, name } = await readJson(req);
  const a = Buffer.from(String(code || '')); const b = Buffer.from(config.SETUP_CODE);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) throw new HttpError(401, 'The setup code is not correct.', { field: 'code' });
  if (!EMAIL_RE.test(str(email))) throw new HttpError(400, 'Enter a valid email.', { field: 'email' });
  if (String(password || '').length < 10) throw new HttpError(400, 'Use a password of at least 10 characters.', { field: 'password' });
  const u = await repo.insertUser(str(email), str(name, 100), auth.hashPassword(String(password)));
  send(res, 201, { id: u.id, email: str(email), name: str(name, 100) }, { 'Set-Cookie': await auth.createSession(u.id) });
}, { public: true });

route('POST', '/api/login', async (req, res) => {
  const ip = req.headers['x-forwarded-for']?.split(',')[0].trim() || req.socket?.remoteAddress || '';
  if (!auth.loginAllowed(ip)) throw new HttpError(429, 'Too many attempts. Try again in 15 minutes.');
  const { email, password } = await readJson(req);
  const user = await repo.userByEmail(str(email, 200));
  if (!user || !auth.verifyPassword(String(password || ''), user.password_hash)) {
    auth.noteLoginFailure(ip);
    throw new HttpError(401, 'Email or password is incorrect.');
  }
  auth.clearLoginFailures(ip);
  send(res, 200, { id: user.id, email: user.email, name: user.name }, { 'Set-Cookie': await auth.createSession(user.id) });
}, { public: true });

route('POST', '/api/logout', async (req, res) => {
  send(res, 200, { ok: true }, { 'Set-Cookie': await auth.destroySession(req) });
}, { public: true });

route('GET', '/api/me', async (req, res, { user }) => send(res, 200, { id: user.id, email: user.email, name: user.name }));
// Change your own name, email or password. Always needs the current password.
route('PATCH', '/api/me', async (req, res, { user }) => {
  const input = await readJson(req);
  const full = await repo.userByEmail(user.email);
  if (!auth.verifyPassword(String(input.current_password || ''), full.password_hash)) {
    throw new HttpError(403, 'Your current password is not correct.', { field: 'current_password' });
  }
  const email = 'email' in input ? str(input.email, 200) : user.email;
  const name = 'name' in input ? str(input.name, 100) : user.name;
  if (!EMAIL_RE.test(email)) throw new HttpError(400, 'Enter a valid email.', { field: 'email' });
  const other = await repo.userByEmail(email);
  if (other && other.id !== user.id) throw new HttpError(409, 'Another account already uses this email.', { field: 'email' });
  let hash = full.password_hash, headers = {};
  if (input.new_password) {
    if (String(input.new_password).length < 10) throw new HttpError(400, 'Use a new password of at least 10 characters.', { field: 'new_password' });
    hash = auth.hashPassword(String(input.new_password));
  }
  await repo.updateUser(user.id, email, name, hash);
  if (input.new_password) {
    await repo.deleteUserSessions(user.id); // sign out every other device
    headers = { 'Set-Cookie': await auth.createSession(user.id) };
  }
  send(res, 200, { id: user.id, email, name }, headers);
});
function storageInfo(bytes, dbBytes) {
  const limit = config.STORAGE_LIMIT_MB * 1048576, dbLimit = config.DB_LIMIT_MB * 1048576;
  const pct = Math.min(100, bytes / limit * 100), dbPct = Math.min(100, dbBytes / dbLimit * 100);
  const worst = Math.max(pct, dbPct);
  return { bytes, limit, pct, dbBytes, dbLimit, dbPct, level: worst >= 90 ? 'critical' : worst >= 75 ? 'warning' : 'ok' };
}

route('GET', '/api/stats', async (req, res) => {
  const [s, todo, dbBytes] = await Promise.all([repo.stats(), repo.todo(), repo.dbBytes()]);
  send(res, 200, { ...s, todo, storage: storageInfo(s.bytes, dbBytes) });
});

// Alerts: sub-agent submissions through private links, plus storage warnings.
route('GET', '/api/alerts', async (req, res, { user }) => {
  const [subs, seen, s, dbBytes] = await Promise.all([repo.recentSubmissions(), repo.alertsSeenAt(user.id), repo.stats(), repo.dbBytes()]);
  const storage = storageInfo(s.bytes, dbBytes);
  const items = subs.map(x => ({ type: 'submission', id: x.id, at: x.submitted_at, agent_id: x.agent_id, agent_name: x.agent_name, store_number: x.store_number, area: x.area, docs: x.docs, unread: !seen || x.submitted_at > seen }));
  send(res, 200, { unread: items.filter(i => i.unread).length + (storage.level !== 'ok' ? 1 : 0), items, storage });
});
route('POST', '/api/alerts/seen', async (req, res, { user }) => { await repo.markAlertsSeen(user.id); send(res, 200, { ok: true }); });
route('GET', '/api/search', async (req, res, { url }) => {
  const term = str(url.searchParams.get('q'), 80);
  send(res, 200, term ? await repo.search(term) : { agents: [], documents: [] });
});

route('GET', '/api/agents', async (req, res) => send(res, 200, await repo.allAgents()));
route('GET', '/api/agents/check', async (req, res, { url }) => {
  send(res, 200, await numberConflicts(str(url.searchParams.get('store'), 30), str(url.searchParams.get('agent'), 30)));
});
route('POST', '/api/agents', async (req, res) => send(res, 201, await createAgent(await readJson(req))));

route('GET', '/api/agents/:id', async (req, res, { params }) => {
  const agent = await repo.agentById(Number(params.id));
  if (!agent) throw new HttpError(404, 'Sub-agent not found.');
  const [documents, link, submitted] = await Promise.all([
    repo.listDocuments({ agentId: agent.id }), repo.latestLink(agent.id), repo.lastSubmission(agent.id)]);
  send(res, 200, { ...agent, documents, link: link ? linkStatus(link) : null, self_updated_at: submitted ? submitted.submitted_at : null });
});

route('PATCH', '/api/agents/:id', async (req, res, { params }) => {
  const id = Number(params.id);
  const current = await repo.agentById(id);
  if (!current) throw new HttpError(404, 'Sub-agent not found.');
  const input = await readJson(req);
  if (('store_number' in input && str(input.store_number) !== current.store_number) ||
      ('agent_number' in input && str(input.agent_number) !== current.agent_number)) {
    throw new HttpError(400, 'Store and agent numbers are locked and cannot be changed.');
  }
  send(res, 200, await repo.updateAgent(id, cleanAgent(input, { partial: true })));
});

async function removeFiles(names) {
  for (let i = 0; i < names.length; i += 20) await Promise.all(names.slice(i, i + 20).map(n => storage.remove(n)));
}
route('DELETE', '/api/agents/:id', async (req, res, { params }) => {
  const files = await repo.deleteAgent(Number(params.id));
  if (!files) throw new HttpError(404, 'Sub-agent not found.');
  await removeFiles(files);
  send(res, 200, { ok: true, files: files.length });
});
route('POST', '/api/admin/clear', async (req, res) => {
  const input = await readJson(req);
  if (input.confirm !== 'DELETE') throw new HttpError(400, 'Type DELETE to confirm.');
  const files = await repo.clearAll();
  await removeFiles(files);
  send(res, 200, { ok: true, files: files.length });
});

route('GET', '/api/categories', async (req, res) => send(res, 200, await repo.categories()));
route('POST', '/api/categories', async (req, res) => {
  const name = str((await readJson(req)).name, 60);
  if (!name) throw new HttpError(400, 'Give the category a name.', { field: 'name' });
  if (await repo.categoryByName(name)) throw new HttpError(409, 'That category already exists.', { field: 'name' });
  send(res, 201, await repo.insertCategory(name));
});

route('GET', '/api/documents', async (req, res, { url }) => {
  send(res, 200, await repo.listDocuments({
    categoryId: Number(url.searchParams.get('category')) || undefined,
    search: str(url.searchParams.get('q'), 80) || undefined,
  }));
});
route('GET', '/api/documents/:id', async (req, res, { params }) => {
  const doc = await documentDetail(Number(params.id));
  if (!doc) throw new HttpError(404, 'Document not found.');
  send(res, 200, doc);
});

// --- uploads through the app (disk mode) ---
const UPLOAD_LIMIT = config.MAX_FILE_BYTES + 64 * 1024;

async function fileFromForm(form) {
  const file = form.get('file');
  if (!file || typeof file === 'string') throw new HttpError(400, 'Choose a file to upload.', { field: 'file' });
  const buffer = Buffer.from(await file.arrayBuffer());
  const { ext, mime } = checkContent(file.name, buffer.subarray(0, 16), buffer.length);
  const stored = await storage.save(ext, buffer, mime);
  return { name: cleanName(file.name), stored, mime, size: buffer.length };
}

async function saveRecord(stored, fn) {
  try { return await fn(); } catch (e) { await storage.remove(stored); throw e; }
}

route('POST', '/api/agents/:id/documents', async (req, res, { params, user }) => {
  const agent = await repo.agentById(Number(params.id));
  if (!agent) throw new HttpError(404, 'Sub-agent not found.');
  const form = await readForm(req, UPLOAD_LIMIT);
  const docId = await guardUpload(async () => {
    const category = categoryFrom(k => form.get(k));
    const file = await fileFromForm(form);
    const title = str(form.get('title'), 160) || file.name.replace(/\.[^.]+$/, '');
    return saveRecord(file.stored, () => repo.createDocument({ agentId: agent.id, category, title, file, userId: user.id }));
  });
  send(res, 201, await documentDetail(docId));
});

route('POST', '/api/documents/:id/versions', async (req, res, { params, user }) => {
  const id = Number(params.id);
  if (!(await repo.documentById(id))) throw new HttpError(404, 'Document not found.');
  const form = await readForm(req, UPLOAD_LIMIT);
  await guardUpload(async () => {
    const file = await fileFromForm(form);
    return saveRecord(file.stored, () => repo.addVersion({ documentId: id, file, userId: user.id }));
  });
  send(res, 201, await documentDetail(id));
});

// --- uploads straight to Vercel Blob (direct mode) ---
// 1) the browser asks for a short-lived upload token
route('POST', '/api/uploads/token', async (req, res) => {
  if (storage.mode !== 'direct') throw new HttpError(400, 'Direct uploads are not enabled.');
  const body = await readJson(req);
  // Blob's "upload completed" callback carries no cookie; it is signed and handled by the library.
  if (body.type !== 'blob.upload-completed' && !(await auth.currentUser(req)) && !(await linkFromReq(req).catch(() => null))) {
    throw new HttpError(401, 'Please sign in.');
  }
  const { handleUpload } = require('@vercel/blob/client');
  try {
    const out = await handleUpload({
      body, request: req,
      onBeforeGenerateToken: async pathname => {
        if (!isStoredName(pathname) || !pathname.startsWith('docs/')) throw new Error('Invalid file name.');
        return { allowedContentTypes: ALLOWED_MIMES, maximumSizeInBytes: config.MAX_FILE_BYTES, addRandomSuffix: false, allowOverwrite: false };
      },
      onUploadCompleted: async () => { /* the browser confirms the upload itself */ },
    });
    send(res, 200, out);
  } catch (e) { throw new HttpError(400, e.message || 'Could not start the upload.'); }
}, { public: true });

// 2) after uploading, the browser confirms; we check the file before recording it
async function confirmedFile(input) {
  const stored = str(input.pathname, 120);
  const name = cleanName(input.original_name);
  if (!isStoredName(stored) || !stored.startsWith('docs/')) throw new HttpError(400, 'Unknown upload.');
  if (extOf(stored) !== extOf(name) && !(['jpg', 'jpeg'].includes(extOf(stored)) && ['jpg', 'jpeg'].includes(extOf(name)))) throw new HttpError(400, 'File type mismatch.');
  try {
    const { size, head } = await storage.inspect(stored);
    const { mime } = checkContent(name, head, size);
    return { name, stored, mime, size };
  } catch (e) { await storage.remove(stored); throw e; }
}

route('POST', '/api/agents/:id/documents/confirm', async (req, res, { params, user }) => {
  if (storage.mode !== 'direct') throw new HttpError(400, 'Direct uploads are not enabled.');
  const agent = await repo.agentById(Number(params.id));
  if (!agent) throw new HttpError(404, 'Sub-agent not found.');
  const input = await readJson(req);
  const docId = await guardUpload(async () => {
    const category = categoryFrom(k => input[k]);
    const file = await confirmedFile(input);
    const title = str(input.title, 160) || file.name.replace(/\.[^.]+$/, '');
    return saveRecord(file.stored, () => repo.createDocument({ agentId: agent.id, category, title, file, userId: user.id }));
  });
  send(res, 201, await documentDetail(docId));
});

route('POST', '/api/documents/:id/versions/confirm', async (req, res, { params, user }) => {
  if (storage.mode !== 'direct') throw new HttpError(400, 'Direct uploads are not enabled.');
  const id = Number(params.id);
  if (!(await repo.documentById(id))) throw new HttpError(404, 'Document not found.');
  const input = await readJson(req);
  await guardUpload(async () => {
    const file = await confirmedFile(input);
    return saveRecord(file.stored, () => repo.addVersion({ documentId: id, file, userId: user.id }));
  });
  send(res, 201, await documentDetail(id));
});


// ---------- private self-update links for sub-agents ----------
// The admin creates a link; the sub-agent opens /s#<key> on their phone, confirms contact
// details, sets the exact location by GPS, uploads documents and submits. One use, 14 days.
const LINK_DAYS = 14;
const hashToken = t => crypto.createHash('sha256').update(String(t)).digest('hex');
const linkStatus = l => ({
  id: l.id, created_at: l.created_at, expires_at: Number(l.expires_at), submitted_at: l.submitted_at,
  state: l.submitted_at ? 'submitted' : Number(l.revoked) ? 'cancelled' : Number(l.expires_at) < Date.now() ? 'expired' : 'open',
});

async function linkFromReq(req) {
  const token = String(req.headers['x-link-token'] || '');
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) throw new HttpError(404, 'This link is not valid. Please ask for a new one.');
  const link = await repo.linkByHash(hashToken(token));
  if (!link) throw new HttpError(404, 'This link is not valid. Please ask for a new one.');
  const st = linkStatus(link).state;
  if (st === 'submitted') throw new HttpError(410, 'These details have already been sent. Thank you! Ask for a new link if something needs changing.', { state: st });
  if (st === 'cancelled') throw new HttpError(410, 'This link was replaced or cancelled. Please ask for a new one.', { state: st });
  if (st === 'expired') throw new HttpError(410, 'This link has expired. Please ask for a new one.', { state: st });
  const agent = await repo.agentById(link.sub_agent_id);
  if (!agent) throw new HttpError(404, 'This link is not valid.');
  return { link, agent };
}

route('POST', '/api/agents/:id/links', async (req, res, { params, user }) => {
  const agent = await repo.agentById(Number(params.id));
  if (!agent) throw new HttpError(404, 'Sub-agent not found.');
  const token = crypto.randomBytes(32).toString('base64url');
  const l = await repo.createLink(agent.id, hashToken(token), Date.now() + LINK_DAYS * 864e5, user.id);
  send(res, 201, { token, link: linkStatus({ ...l, submitted_at: null, revoked: 0 }) });
});

route('POST', '/api/agents/:id/links/cancel', async (req, res, { params }) => {
  await repo.revokeLinks(Number(params.id));
  send(res, 200, { ok: true });
});

const LINK_FIELDS = ['name', 'owner', 'operator', 'phone', 'alt_phone', 'email', 'id_number', 'area', 'county', 'landmark', 'lat', 'lng'];
const pick = (o, keys) => Object.fromEntries(keys.filter(k => k in o).map(k => [k, o[k]]));

route('GET', '/api/link', async (req, res) => {
  const { link, agent } = await linkFromReq(req);
  const docs = (await repo.listDocuments({ agentId: agent.id })).filter(d => d.created_at >= link.created_at || d.updated_at >= link.created_at);
  send(res, 200, {
    agent: { name: agent.name, store_number: agent.store_number, agent_number: agent.agent_number, ...pick(agent, LINK_FIELDS) },
    categories: (await repo.categories()).map(c => ({ id: c.id, name: c.name })),
    documents: docs.map(d => ({ id: d.id, title: d.title, category: d.category, original_name: d.original_name, size: d.size })),
    expires_at: Number(link.expires_at), uploadMode: storage.mode,
  });
}, { public: true });

route('POST', '/api/link/documents', async (req, res) => {
  const { agent } = await linkFromReq(req);
  const form = await readForm(req, UPLOAD_LIMIT);
  await guardUpload(async () => {
    const category = categoryFrom(k => (k === 'new_category' ? '' : form.get(k))); // existing categories only
    const file = await fileFromForm(form);
    return saveRecord(file.stored, () => repo.createDocument({ agentId: agent.id, category, title: file.name.replace(/\.[^.]+$/, ''), file, userId: null }));
  });
  send(res, 201, { ok: true });
}, { public: true });

route('POST', '/api/link/documents/confirm', async (req, res) => {
  if (storage.mode !== 'direct') throw new HttpError(400, 'Direct uploads are not enabled.');
  const { agent } = await linkFromReq(req);
  const input = await readJson(req);
  await guardUpload(async () => {
    const category = categoryFrom(k => (k === 'new_category' ? '' : input[k])); // existing categories only
    const file = await confirmedFile(input);
    return saveRecord(file.stored, () => repo.createDocument({ agentId: agent.id, category, title: file.name.replace(/\.[^.]+$/, ''), file, userId: null }));
  });
  send(res, 201, { ok: true });
}, { public: true });

route('POST', '/api/link/submit', async (req, res) => {
  const { link, agent } = await linkFromReq(req);
  const input = pick(await readJson(req), LINK_FIELDS);
  const fields = cleanAgent(input, { partial: true });
  if (!fields.phone) throw new HttpError(400, 'Phone number is required.', { field: 'phone' });
  if (fields.lat == null || fields.lng == null) throw new HttpError(400, 'Please set the shop location on the map.', { field: 'coords' });
  await repo.submitLink(link.id, agent.id, fields);
  send(res, 200, { ok: true });
}, { public: true });

route('GET', '/api/files/:id', async (req, res, { params, url }) => {
  const v = await repo.versionById(Number(params.id));
  if (!v) throw new HttpError(404, 'File not found.');
  const f = await storage.open(v.stored_name);
  if (!f) throw new HttpError(404, 'File is missing from storage.');
  const inline = url.searchParams.get('inline') === '1' && /^(application\/pdf|image\/(png|jpeg))$/.test(v.mime);
  const ascii = v.original_name.replace(/[^\x20-\x7e]/g, '_').replace(/"/g, '');
  res.writeHead(200, {
    ...SECURITY_HEADERS,
    'Content-Type': v.mime,
    ...(f.size ? { 'Content-Length': f.size } : {}),
    'Cache-Control': 'private, no-store',
    'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(v.original_name)}`,
  });
  f.stream.on('error', () => res.destroy());
  f.stream.pipe(res);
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
  for (const [i, r] of rows.slice(1).entries()) {
    const input = {};
    headers.forEach((h, j) => { input[h] = r[j] ?? ''; });
    if (!input.status) delete input.status;
    if (input.lat === '' && input.lng === '') { delete input.lat; delete input.lng; }
    try { await createAgent(input); created++; } catch (e) {
      errors.push({ row: i + 2, message: e instanceof HttpError ? e.message : isUniqueError(e) ? 'That store or agent number is already in use.' : 'Could not save this row.' });
    }
  }
  send(res, 200, { created, errors });
});

// ---------- static files (local / server mode; Vercel serves /public itself) ----------
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.csv': 'text/csv; charset=utf-8' };

function serveStatic(req, res, pathname) {
  let rel;
  try { rel = decodeURIComponent(pathname); } catch { return send(res, 400, 'Bad request'); }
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

const isUniqueError = e => e && (e.code === '23505' || /UNIQUE constraint failed|duplicate key/.test(String(e.message)));

// ---------- request handler (used by both the local server and Vercel) ----------
async function handler(req, res) {
  const url = new URL(req.url, 'http://local');
  try {
    if (!url.pathname.startsWith('/api/')) {
      if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Method not allowed');
      return serveStatic(req, res, url.pathname);
    }
    // Block cross-site writes: browsers always send Origin on these requests.
    if (req.method !== 'GET' && req.headers.origin) {
      const originHost = (() => { try { return new URL(req.headers.origin).host; } catch { return ''; } })();
      const host = req.headers['x-forwarded-host'] || req.headers.host;
      if (originHost !== host) throw new HttpError(403, 'Cross-site request blocked.');
    }
    await repo.ready();
    for (const r of routes) {
      if (r.method !== req.method) continue;
      const m = r.re.exec(url.pathname);
      if (!m) continue;
      const params = Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])]));
      const user = r.public ? null : await auth.currentUser(req);
      if (!r.public && !user) throw new HttpError(401, 'Please sign in.');
      return await r.handler(req, res, { params, url, user });
    }
    throw new HttpError(404, 'Not found.');
  } catch (e) {
    if (res.headersSent) { res.destroy(); return; }
    if (e instanceof HttpError) return send(res, e.status, { error: e.message, ...(e.extra || {}) });
    if (e.status === 503) return send(res, 503, { error: e.message });
    if (isUniqueError(e)) return send(res, 409, { error: 'That store or agent number is already in use.' });
    if (String(e.message).includes('cannot be changed')) return send(res, 400, { error: 'Store and agent numbers cannot be changed.' });
    console.error(e);
    send(res, 500, { error: 'Something went wrong on the server.' });
  }
}

const server = http.createServer(handler);

if (require.main === module) {
  server.listen(config.PORT, config.HOST, async () => {
    console.log(`Sub-Agent Manager running at http://${config.HOST}:${config.PORT}`);
    await repo.ready();
    if ((await repo.countUsers()) === 0) console.log('No users yet. Create one with: npm run create-user -- you@example.com "a strong password" "Your Name"');
  });
}

module.exports = { server, handler, parseCsv };
