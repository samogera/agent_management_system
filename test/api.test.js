'use strict';
// End-to-end API tests. Run: npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'sam-test-'));
const repo = require('../lib/db');
const { hashPassword } = require('../lib/auth');
const { server, parseCsv } = require('../server');

// TEST_PG=1 runs the whole suite against a local Postgres (see test/pg-shim.js).
if (process.env.TEST_PG) {
  const pool = require('./pg-shim').createPool(process.env.TEST_PG_ARGS.split(' '));
  repo.usePgPool(pool);
}

let base, cookie = '';
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');

async function call(method, p, { json, form, headers = {} } = {}) {
  const init = { method, headers: { cookie, ...headers } };
  if (json) { init.headers['content-type'] = 'application/json'; init.body = JSON.stringify(json); }
  if (form) init.body = form;
  const res = await fetch(base + p, init);
  const set = res.headers.get('set-cookie');
  if (set) cookie = set.split(';')[0];
  const text = await res.text();
  let body = text; try { body = JSON.parse(text); } catch { /* not json */ }
  return { status: res.status, body, headers: res.headers };
}
const fileForm = (name, buf, extra = {}) => {
  const fd = new FormData();
  for (const [k, v] of Object.entries(extra)) fd.append(k, v);
  fd.append('file', new Blob([buf]), name);
  return fd;
};

test.before(async () => {
  const d = await repo.ready();
  if (d.dialect === 'pg') {
    await d.exec('TRUNCATE users, sessions, sub_agents, documents, document_versions, categories RESTART IDENTITY CASCADE');
    await d.run('INSERT INTO categories (name, created_at) VALUES (?, ?)', ['Agreements', repo.now()]);
  }
  await repo.insertUser('admin@example.com', 'Admin', hashPassword('correct-horse-1'));
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(async () => { server.close(); await repo.close(); fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true }); });

test('setup screen is off once a user exists', async () => {
  const c = await call('GET', '/api/config');
  assert.equal(c.body.setupNeeded, false); assert.equal(c.body.uploadMode, 'server');
  assert.equal((await call('POST', '/api/setup', { json: { code: 'x', email: 'a@b.co', password: '0123456789' } })).status, 403);
});

test('requires sign-in', async () => {
  assert.equal((await call('GET', '/api/agents')).status, 401);
  assert.equal((await call('POST', '/api/login', { json: { email: 'admin@example.com', password: 'wrong' } })).status, 401);
  assert.equal((await call('POST', '/api/login', { json: { email: 'admin@example.com', password: 'correct-horse-1' } })).status, 200);
  assert.equal((await call('GET', '/api/me')).body.email, 'admin@example.com');
});

let agentId;
test('creates a sub-agent with unique numbers', async () => {
  const r = await call('POST', '/api/agents', { json: { store_number: '104221', agent_number: '300512', name: 'Rongai Cash Hub', phone: '0711904337', area: 'Rongai', county: 'Kajiado', lat: -1.3962, lng: 36.7594 } });
  assert.equal(r.status, 201); agentId = r.body.id;
  const dupStore = await call('POST', '/api/agents', { json: { store_number: '104221', agent_number: '999', name: 'Other' } });
  assert.equal(dupStore.status, 409); assert.equal(dupStore.body.field, 'store_number');
  const dupAgent = await call('POST', '/api/agents', { json: { store_number: '555', agent_number: '300512', name: 'Other' } });
  assert.equal(dupAgent.status, 409); assert.equal(dupAgent.body.field, 'agent_number');
  const missing = await call('POST', '/api/agents', { json: { agent_number: '1', name: 'x' } });
  assert.equal(missing.status, 400); assert.equal(missing.body.field, 'store_number');
  const check = await call('GET', '/api/agents/check?store=104221&agent=1');
  assert.match(check.body.store_number, /Rongai Cash Hub/); assert.equal(check.body.agent_number, null);
});

test('store and agent numbers are locked; other fields can change', async () => {
  const locked = await call('PATCH', `/api/agents/${agentId}`, { json: { store_number: '1' } });
  assert.equal(locked.status, 400);
  const ok = await call('PATCH', `/api/agents/${agentId}`, { json: { name: 'Rongai Cash Hub Ltd', status: 'Suspended' } });
  assert.equal(ok.status, 200); assert.equal(ok.body.name, 'Rongai Cash Hub Ltd'); assert.equal(ok.body.store_number, '104221');
  // even direct SQL cannot change them
  await assert.rejects(repo.connect().run("UPDATE sub_agents SET store_number = 'x' WHERE id = ?", [agentId]), /cannot be changed/);
  assert.equal((await call('PATCH', `/api/agents/${agentId}`, { json: { status: 'Gone' } })).status, 400);
});

let docId, v1;
test('uploads documents with versions and enforces the 5 MB limit', async () => {
  const agreements = (await call('GET', '/api/categories')).body.find(c => c.name === 'Agreements');
  const up = await call('POST', `/api/agents/${agentId}/documents`, { form: fileForm('Signed agreement.pdf', PDF, { category_id: agreements.id }) });
  assert.equal(up.status, 201); docId = up.body.id; v1 = up.body.versions[0].id;
  assert.equal(up.body.title, 'Signed agreement');

  const v2 = await call('POST', `/api/documents/${docId}/versions`, { form: fileForm('Signed agreement v2.pdf', PDF) });
  assert.equal(v2.status, 201); assert.equal(v2.body.versions.length, 2); assert.equal(v2.body.versions[0].version, 2);

  const big = Buffer.concat([PDF, Buffer.alloc(5 * 1024 * 1024)]);
  const tooBig = await call('POST', `/api/agents/${agentId}/documents`, { form: fileForm('big.pdf', big, { category_id: agreements.id }) });
  assert.ok([400, 413].includes(tooBig.status)); assert.match(tooBig.body.error, /5 MB/);
  const huge = Buffer.concat([PDF, Buffer.alloc(8 * 1024 * 1024)]);
  assert.equal((await call('POST', `/api/agents/${agentId}/documents`, { form: fileForm('huge.pdf', huge, { category_id: agreements.id }) })).status, 413);
  const fake = await call('POST', `/api/agents/${agentId}/documents`, { form: fileForm('virus.pdf', Buffer.from('MZ not a pdf'), { category_id: agreements.id }) });
  assert.equal(fake.status, 400);
  assert.equal((await call('POST', `/api/agents/${agentId}/documents`, { form: fileForm('script.exe', PDF, { category_id: agreements.id }) })).status, 400);

  const newCat = await call('POST', `/api/agents/${agentId}/documents`, { form: fileForm('permit.pdf', PDF, { new_category: 'Permits' }) });
  assert.equal(newCat.status, 201); assert.equal(newCat.body.category, 'Permits');
  assert.equal((await call('POST', '/api/categories', { json: { name: 'permits' } })).status, 409);
});

test('downloads the original file', async () => {
  const r = await fetch(`${base}/api/files/${v1}`, { headers: { cookie } });
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-disposition'), /attachment; filename="Signed agreement.pdf"/);
  assert.deepEqual(Buffer.from(await r.arrayBuffer()), PDF);
  assert.equal((await fetch(`${base}/api/files/${v1}`)).status, 401);
});

test('search, stats and document list', async () => {
  const s = await call('GET', '/api/search?q=300512');
  assert.equal(s.body.agents[0].id, agentId);
  const st = await call('GET', '/api/stats');
  assert.equal(st.body.total, 1); assert.ok(st.body.documents >= 2);
  const docs = await call('GET', '/api/documents?q=Rongai');
  assert.equal(docs.body.length, 2);
  assert.equal(docs.body.find(d => d.id === docId).version, 2);
});

test('private self-update link: open, upload, submit once', async () => {
  const created = await call('POST', `/api/agents/${agentId}/links`);
  assert.equal(created.status, 201); assert.match(created.body.token, /^[A-Za-z0-9_-]{43}$/);
  const H = { 'x-link-token': created.body.token };
  const saved = cookie; cookie = ''; // the sub-agent is not signed in
  const info = await call('GET', '/api/link', { headers: H });
  assert.equal(info.status, 200); assert.equal(info.body.agent.store_number, '104221');
  assert.equal(info.body.agent.password_hash, undefined);
  assert.equal((await call('GET', '/api/link', { headers: { 'x-link-token': 'x'.repeat(43) } })).status, 404);
  const cats = info.body.categories;
  const up = await call('POST', '/api/link/documents', { headers: H, form: fileForm('ID copy.pdf', PDF, { category_id: cats[0].id }) });
  assert.equal(up.status, 201);
  assert.equal((await call('POST', '/api/link/documents', { headers: H, form: fileForm('x.pdf', PDF, { new_category: 'Sneaky' }) })).status, 400);
  assert.equal((await call('POST', '/api/link/submit', { headers: H, json: { phone: '0711000000' } })).status, 400); // no location
  const sub = await call('POST', '/api/link/submit', { headers: H, json: { phone: '0711 000 000', owner: 'Peter O', lat: -1.39, lng: 36.76, area: 'Rongai', store_number: 'HACK', agent_number: 'HACK', name: 'Rongai Pay Point' } });
  assert.equal(sub.status, 200);
  assert.equal((await call('GET', '/api/link', { headers: H })).status, 410); // used once
  cookie = saved;
  const a = await call('GET', `/api/agents/${agentId}`);
  assert.equal(a.body.phone, '0711 000 000'); assert.equal(a.body.store_number, '104221'); assert.notEqual(a.body.agent_number, 'HACK'); assert.equal(a.body.name, 'Rongai Pay Point');
  assert.equal(a.body.link.state, 'submitted'); assert.ok(a.body.self_updated_at);
  assert.ok(a.body.documents.some(d => d.title === 'ID copy'));
  // a new link cancels the previous open one
  const l1 = (await call('POST', `/api/agents/${agentId}/links`)).body.token;
  await call('POST', `/api/agents/${agentId}/links`);
  assert.equal((await call('GET', '/api/link', { headers: { 'x-link-token': l1 } })).status, 410);
});

test('alerts show link submissions until marked seen; stats report storage', async () => {
  const al = await call('GET', '/api/alerts');
  assert.equal(al.status, 200);
  assert.ok(al.body.unread >= 1);
  const item = al.body.items.find(i => i.type === 'submission');
  assert.ok(item); assert.equal(item.agent_id, agentId); assert.equal(item.unread, true);
  assert.equal((await call('POST', '/api/alerts/seen')).status, 200);
  const after = await call('GET', '/api/alerts');
  assert.equal(after.body.unread, 0);
  assert.equal(after.body.items[0].unread, false);
  const st = await call('GET', '/api/stats');
  assert.ok(st.body.storage.limit > 0); assert.ok(st.body.storage.bytes > 0);
  assert.ok(['ok', 'warning', 'critical'].includes(st.body.storage.level));
  assert.ok(st.body.todo);
});

test('imports sub-agents from CSV and reports bad rows', async () => {
  const csv = 'Store No,Agent No,Name,Phone,Latitude,Longitude\n200001,400001,"Nyali Pay Point, Mombasa",0722000000,-4.04,39.67\n104221,400002,Duplicate store,,,\n200003,400003,,,,\n200004,,No agent number,,,\n';
  const r = await call('POST', '/api/import', { form: fileForm('agents.csv', Buffer.from(csv)) });
  assert.equal(r.status, 200); assert.equal(r.body.created, 2); assert.equal(r.body.errors.length, 2);
  assert.deepEqual(parseCsv('a,"b ""c""",d\n1,2,3'), [['a', 'b "c"', 'd'], ['1', '2', '3']]);
});

test('blocks cross-site writes and path tricks', async () => {
  assert.equal((await call('POST', '/api/categories', { json: { name: 'X' }, headers: { origin: 'https://evil.example' } })).status, 403);
  const r = await fetch(`${base}/..%2f..%2fserver.js`);
  assert.equal(r.status, 404);
});

test('sign out ends the session', async () => {
  await call('POST', '/api/logout');
  assert.equal((await call('GET', '/api/me')).status, 401);
});

test('quick create with numbers only, link fills the name, delete removes files', async () => {
  await call('POST', '/api/login', { json: { email: 'admin@example.com', password: 'correct-horse-1' } });
  const c = await call('POST', '/api/agents', { json: { store_number: '990001', agent_number: '880001' } });
  assert.equal(c.status, 201); assert.equal(c.body.name, 'Store 990001');
  const id = c.body.id;
  const up = await call('POST', `/api/agents/${id}/documents`, { form: fileForm('a.pdf', PDF, { category_id: '1' }) });
  assert.equal(up.status, 201);
  const token = (await call('POST', `/api/agents/${id}/links`)).body.token;
  const empty = await call('POST', '/api/link/submit', { headers: { 'x-link-token': token }, json: { name: '', phone: '0700000000', lat: -1.3, lng: 36.8 } });
  assert.equal(empty.status, 400);
  const ok = await call('POST', '/api/link/submit', { headers: { 'x-link-token': token }, json: { name: 'Rongai Corner Shop', phone: '0700000000', lat: -1.3, lng: 36.8 } });
  assert.equal(ok.status, 200);
  assert.equal((await call('GET', `/api/agents/${id}`)).body.name, 'Rongai Corner Shop');
  const files = fs.readdirSync(path.join(process.env.DATA_DIR, 'uploads')).length;
  const del = await call('DELETE', `/api/agents/${id}`);
  assert.equal(del.status, 200); assert.equal(del.body.files, 1);
  assert.equal(fs.readdirSync(path.join(process.env.DATA_DIR, 'uploads')).length, files - 1);
  assert.equal((await call('GET', `/api/agents/${id}`)).status, 404);
  assert.equal((await call('DELETE', `/api/agents/${id}`)).status, 404);
  // numbers are free again
  assert.equal((await call('POST', '/api/agents', { json: { store_number: '990001', agent_number: '880001' } })).status, 201);
});

test('clear all data needs DELETE and keeps the admin account', async () => {
  assert.equal((await call('POST', '/api/admin/clear', { json: { confirm: 'yes' } })).status, 400);
  const r = await call('POST', '/api/admin/clear', { json: { confirm: 'DELETE' } });
  assert.equal(r.status, 200);
  assert.deepEqual((await call('GET', '/api/agents')).body, []);
  assert.equal((await call('GET', '/api/documents')).body.length ?? (await call('GET', '/api/documents')).body.items.length, 0);
  assert.equal(fs.readdirSync(path.join(process.env.DATA_DIR, 'uploads')).length, 0);
  const cats = (await call('GET', '/api/categories')).body;
  assert.deepEqual(cats.map(c => c.name), ['Agreements']);
  assert.equal((await call('GET', '/api/me')).status, 200);
  assert.equal((await call('GET', '/api/alerts')).body.unread, 0);
});

test('admin can change name, email and password with the current password', async () => {
  const bad = await call('PATCH', '/api/me', { json: { current_password: 'nope', email: 'owner@example.com' } });
  assert.equal(bad.status, 403);
  assert.equal((await call('PATCH', '/api/me', { json: { current_password: 'correct-horse-1', email: 'not-an-email' } })).status, 400);
  assert.equal((await call('PATCH', '/api/me', { json: { current_password: 'correct-horse-1', new_password: 'short' } })).status, 400);
  const ok = await call('PATCH', '/api/me', { json: { current_password: 'correct-horse-1', name: 'Samuel', email: 'owner@example.com', new_password: 'a-new-long-password' } });
  assert.equal(ok.status, 200); assert.equal(ok.body.email, 'owner@example.com');
  assert.equal((await call('GET', '/api/me')).body.name, 'Samuel'); // still signed in on this device
  assert.equal((await call('POST', '/api/login', { json: { email: 'admin@example.com', password: 'correct-horse-1' } })).status, 401);
  assert.equal((await call('POST', '/api/login', { json: { email: 'owner@example.com', password: 'a-new-long-password' } })).status, 200);
});
