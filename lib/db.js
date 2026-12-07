'use strict';
// Tables and queries. Works on SQLite (default) or Postgres (when DATABASE_URL is set).
const path = require('node:path');
const fs = require('node:fs');
const { DATA_DIR, DATABASE_URL, ON_VERCEL } = require('./config');
const { sqliteAdapter, pgAdapter, pgPoolFromUrl } = require('./sql');

const now = () => new Date().toISOString();

const SQLITE_SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY, email TEXT NOT NULL, name TEXT NOT NULL DEFAULT '',
  password_hash TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE UNIQUE INDEX IF NOT EXISTS users_email_lower ON users (lower(email));
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS sub_agents (
  id INTEGER PRIMARY KEY,
  store_number TEXT NOT NULL UNIQUE, agent_number TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'Active' CHECK (status IN ('Active','Suspended','Closed')),
  owner TEXT NOT NULL DEFAULT '', operator TEXT NOT NULL DEFAULT '', phone TEXT NOT NULL DEFAULT '',
  alt_phone TEXT NOT NULL DEFAULT '', email TEXT NOT NULL DEFAULT '', id_number TEXT NOT NULL DEFAULT '',
  area TEXT NOT NULL DEFAULT '', county TEXT NOT NULL DEFAULT '', landmark TEXT NOT NULL DEFAULT '',
  lat REAL, lng REAL, notes TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TRIGGER IF NOT EXISTS sub_agents_numbers_locked
BEFORE UPDATE OF store_number, agent_number ON sub_agents
WHEN NEW.store_number IS NOT OLD.store_number OR NEW.agent_number IS NOT OLD.agent_number
BEGIN SELECT RAISE(ABORT, 'Store and agent numbers cannot be changed'); END;
CREATE TABLE IF NOT EXISTS categories (id INTEGER PRIMARY KEY, name TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE UNIQUE INDEX IF NOT EXISTS categories_name_lower ON categories (lower(name));
CREATE TABLE IF NOT EXISTS documents (
  id INTEGER PRIMARY KEY, sub_agent_id INTEGER NOT NULL REFERENCES sub_agents(id) ON DELETE CASCADE,
  category_id INTEGER NOT NULL REFERENCES categories(id), title TEXT NOT NULL,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS document_versions (
  id INTEGER PRIMARY KEY, document_id INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  version INTEGER NOT NULL, original_name TEXT NOT NULL, stored_name TEXT NOT NULL UNIQUE,
  mime TEXT NOT NULL, size INTEGER NOT NULL, uploaded_by INTEGER REFERENCES users(id),
  uploaded_at TEXT NOT NULL, UNIQUE (document_id, version));
CREATE INDEX IF NOT EXISTS idx_documents_agent ON documents(sub_agent_id);
CREATE INDEX IF NOT EXISTS idx_versions_doc ON document_versions(document_id);
CREATE INDEX IF NOT EXISTS idx_agents_area ON sub_agents(area);
CREATE TABLE IF NOT EXISTS agent_links (
  id INTEGER PRIMARY KEY, sub_agent_id INTEGER NOT NULL REFERENCES sub_agents(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL, expires_at INTEGER NOT NULL,
  submitted_at TEXT, revoked INTEGER NOT NULL DEFAULT 0, created_by INTEGER REFERENCES users(id));
CREATE INDEX IF NOT EXISTS idx_links_agent ON agent_links(sub_agent_id);
CREATE TABLE IF NOT EXISTS user_state (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, alerts_seen_at TEXT);
`;

const PG_SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY, email TEXT NOT NULL, name TEXT NOT NULL DEFAULT '',
  password_hash TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE UNIQUE INDEX IF NOT EXISTS users_email_lower ON users (lower(email));
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires_at BIGINT NOT NULL);
CREATE TABLE IF NOT EXISTS sub_agents (
  id SERIAL PRIMARY KEY,
  store_number TEXT NOT NULL UNIQUE, agent_number TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'Active' CHECK (status IN ('Active','Suspended','Closed')),
  owner TEXT NOT NULL DEFAULT '', operator TEXT NOT NULL DEFAULT '', phone TEXT NOT NULL DEFAULT '',
  alt_phone TEXT NOT NULL DEFAULT '', email TEXT NOT NULL DEFAULT '', id_number TEXT NOT NULL DEFAULT '',
  area TEXT NOT NULL DEFAULT '', county TEXT NOT NULL DEFAULT '', landmark TEXT NOT NULL DEFAULT '',
  lat DOUBLE PRECISION, lng DOUBLE PRECISION, notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE OR REPLACE FUNCTION sub_agents_numbers_locked() RETURNS trigger AS $fn$
BEGIN
  IF NEW.store_number IS DISTINCT FROM OLD.store_number OR NEW.agent_number IS DISTINCT FROM OLD.agent_number THEN
    RAISE EXCEPTION 'Store and agent numbers cannot be changed';
  END IF;
  RETURN NEW;
END $fn$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS sub_agents_numbers_locked ON sub_agents;
CREATE TRIGGER sub_agents_numbers_locked BEFORE UPDATE ON sub_agents
  FOR EACH ROW EXECUTE FUNCTION sub_agents_numbers_locked();
CREATE TABLE IF NOT EXISTS categories (id SERIAL PRIMARY KEY, name TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE UNIQUE INDEX IF NOT EXISTS categories_name_lower ON categories (lower(name));
CREATE TABLE IF NOT EXISTS documents (
  id SERIAL PRIMARY KEY, sub_agent_id INTEGER NOT NULL REFERENCES sub_agents(id) ON DELETE CASCADE,
  category_id INTEGER NOT NULL REFERENCES categories(id), title TEXT NOT NULL,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS document_versions (
  id SERIAL PRIMARY KEY, document_id INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  version INTEGER NOT NULL, original_name TEXT NOT NULL, stored_name TEXT NOT NULL UNIQUE,
  mime TEXT NOT NULL, size INTEGER NOT NULL, uploaded_by INTEGER REFERENCES users(id),
  uploaded_at TEXT NOT NULL, UNIQUE (document_id, version));
CREATE INDEX IF NOT EXISTS idx_documents_agent ON documents(sub_agent_id);
CREATE INDEX IF NOT EXISTS idx_versions_doc ON document_versions(document_id);
CREATE INDEX IF NOT EXISTS idx_agents_area ON sub_agents(area);
CREATE TABLE IF NOT EXISTS agent_links (
  id SERIAL PRIMARY KEY, sub_agent_id INTEGER NOT NULL REFERENCES sub_agents(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL, expires_at BIGINT NOT NULL,
  submitted_at TEXT, revoked INTEGER NOT NULL DEFAULT 0, created_by INTEGER REFERENCES users(id));
CREATE INDEX IF NOT EXISTS idx_links_agent ON agent_links(sub_agent_id);
CREATE TABLE IF NOT EXISTS user_state (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, alerts_seen_at TEXT);
`;

let db = null;
let readyPromise = null;
let testPool = null;

// Tests can supply a Postgres-compatible pool.
function usePgPool(pool) { testPool = pool; }

function connect() {
  if (db) return db;
  if (!testPool && !DATABASE_URL && ON_VERCEL) {
    throw Object.assign(new Error('No database is connected. In Vercel, open the project, go to Storage, and connect a Neon Postgres database.'), { status: 503 });
  }
  if (testPool || DATABASE_URL) db = pgAdapter(testPool || pgPoolFromUrl(DATABASE_URL));
  else {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    db = sqliteAdapter(path.join(DATA_DIR, 'app.db'));
  }
  return db;
}

async function ready() {
  if (!readyPromise) {
    readyPromise = (async () => {
      const d = connect();
      if (d.dialect === 'pg') {
        // An advisory lock stops two cold starts from creating tables at the same moment.
        await d.tx(async t => { await t.exec('SELECT pg_advisory_xact_lock(7311001)'); await t.exec(PG_SCHEMA); });
      } else await d.exec(SQLITE_SCHEMA);
      const agreements = await d.get('SELECT id FROM categories WHERE lower(name) = lower(?)', ['Agreements']);
      if (!agreements) await d.run('INSERT INTO categories (name, created_at) VALUES (?, ?)', ['Agreements', now()]).catch(() => {});
      return d;
    })().catch(e => { readyPromise = null; throw e; });
  }
  return readyPromise;
}

const AGENT_FIELDS = ['name', 'status', 'owner', 'operator', 'phone', 'alt_phone', 'email', 'id_number', 'area', 'county', 'landmark', 'lat', 'lng', 'notes'];

const DOC_SELECT = `SELECT d.id, d.title, d.category_id, c.name AS category, d.created_at, d.updated_at,
    s.id AS agent_id, s.name AS agent_name, s.store_number, s.agent_number,
    v.id AS version_id, v.version, v.original_name, v.mime, v.size, v.uploaded_at
  FROM documents d
  JOIN categories c ON c.id = d.category_id
  JOIN sub_agents s ON s.id = d.sub_agent_id
  JOIN document_versions v ON v.document_id = d.id
    AND v.version = (SELECT MAX(version) FROM document_versions WHERE document_id = d.id)`;

const repo = {
  ready,
  now,
  AGENT_FIELDS,

  // users & sessions
  userByEmail: email => connect().get('SELECT * FROM users WHERE lower(email) = lower(?)', [email]),
  userById: id => connect().get('SELECT id, email, name FROM users WHERE id = ?', [id]),
  async countUsers() { return (await connect().get('SELECT COUNT(*) AS n FROM users')).n; },
  insertUser: (email, name, hash) => connect().get('INSERT INTO users (email, name, password_hash, created_at) VALUES (?, ?, ?, ?) RETURNING id', [email, name, hash, now()]),
  updateUserPassword: (hash, email) => connect().run('UPDATE users SET password_hash = ? WHERE lower(email) = lower(?)', [hash, email]),
  insertSession: (id, userId, exp) => connect().run('INSERT INTO sessions (id, user_id, expires_at) VALUES (?, ?, ?)', [id, userId, exp]),
  sessionById: (id, t) => connect().get('SELECT * FROM sessions WHERE id = ? AND expires_at > ?', [id, t]),
  deleteSession: id => connect().run('DELETE FROM sessions WHERE id = ?', [id]),
  updateUser: (id, email, name, hash) => connect().run('UPDATE users SET email = ?, name = ?, password_hash = ? WHERE id = ?', [email, name, hash, id]),
  deleteUserSessions: id => connect().run('DELETE FROM sessions WHERE user_id = ?', [id]),
  purgeSessions: t => connect().run('DELETE FROM sessions WHERE expires_at <= ?', [t]),

  // sub-agents
  agentById: id => connect().get('SELECT * FROM sub_agents WHERE id = ?', [id]),
  agentByStore: n => connect().get('SELECT id, name, store_number FROM sub_agents WHERE store_number = ?', [n]),
  agentByAgentNo: n => connect().get('SELECT id, name, store_number FROM sub_agents WHERE agent_number = ?', [n]),
  allAgents: () => connect().all(`SELECT s.id, s.store_number, s.agent_number, s.name, s.status, s.phone, s.area, s.county, s.lat, s.lng, s.created_at,
      (SELECT COUNT(*) FROM documents d WHERE d.sub_agent_id = s.id) AS doc_count
    FROM sub_agents s ORDER BY s.store_number`),
  async insertAgent(store, agent, fields) {
    const t = now();
    const cols = ['store_number', 'agent_number', ...Object.keys(fields), 'created_at', 'updated_at'];
    const vals = [store, agent, ...Object.values(fields), t, t];
    const r = await connect().get(`INSERT INTO sub_agents (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')}) RETURNING id`, vals);
    return repo.agentById(r.id);
  },
  async updateAgent(id, fields) {
    const keys = Object.keys(fields);
    if (keys.length) {
      await connect().run(`UPDATE sub_agents SET ${keys.map(k => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`, [...Object.values(fields), now(), id]);
    }
    return repo.agentById(id);
  },

  // categories
  categories: () => connect().all(`SELECT c.id, c.name,
      (SELECT COUNT(*) FROM documents d WHERE d.category_id = c.id) AS doc_count,
      (SELECT COALESCE(SUM(v.size), 0) FROM document_versions v JOIN documents d ON d.id = v.document_id WHERE d.category_id = c.id) AS bytes
    FROM categories c ORDER BY CASE WHEN lower(c.name) = 'agreements' THEN 0 ELSE 1 END, c.name`),
  categoryById: id => connect().get('SELECT * FROM categories WHERE id = ?', [id]),
  categoryByName: name => connect().get('SELECT * FROM categories WHERE lower(name) = lower(?)', [name]),
  async insertCategory(name, d = connect()) {
    const r = await d.get('INSERT INTO categories (name, created_at) VALUES (?, ?) RETURNING id', [name, now()]);
    return d.get('SELECT * FROM categories WHERE id = ?', [r.id]);
  },

  // documents
  // Creates a document with its first version. `category` is { id } or { newName }.
  createDocument({ agentId, category, title, file, userId }) {
    return connect().tx(async t => {
      let catId = category.id;
      if (category.newName) {
        const existing = await t.get('SELECT id FROM categories WHERE lower(name) = lower(?)', [category.newName]);
        catId = existing ? existing.id : (await repo.insertCategory(category.newName, t)).id;
      } else if (!(await t.get('SELECT id FROM categories WHERE id = ?', [catId]))) {
        throw Object.assign(new Error('Choose a category for this document.'), { status: 400, field: 'category' });
      }
      const ts = now();
      const d = await t.get('INSERT INTO documents (sub_agent_id, category_id, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?) RETURNING id', [agentId, catId, title, ts, ts]);
      await t.run(`INSERT INTO document_versions (document_id, version, original_name, stored_name, mime, size, uploaded_by, uploaded_at)
        VALUES (?, 1, ?, ?, ?, ?, ?, ?)`, [d.id, file.name, file.stored, file.mime, file.size, userId, ts]);
      return d.id;
    });
  },
  addVersion({ documentId, file, userId }) {
    return connect().tx(async t => {
      const ts = now();
      const v = (await t.get('SELECT COALESCE(MAX(version), 0) + 1 AS v FROM document_versions WHERE document_id = ?', [documentId])).v;
      await t.run(`INSERT INTO document_versions (document_id, version, original_name, stored_name, mime, size, uploaded_by, uploaded_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, [documentId, v, file.name, file.stored, file.mime, file.size, userId, ts]);
      await t.run('UPDATE documents SET updated_at = ? WHERE id = ?', [ts, documentId]);
      return v;
    });
  },
  documentById: id => connect().get(`SELECT d.*, c.name AS category, s.name AS agent_name, s.store_number, s.agent_number
    FROM documents d JOIN categories c ON c.id = d.category_id JOIN sub_agents s ON s.id = d.sub_agent_id WHERE d.id = ?`, [id]),
  versionsForDoc: id => connect().all('SELECT id, version, original_name, mime, size, uploaded_at FROM document_versions WHERE document_id = ? ORDER BY version DESC', [id]),
  versionById: id => connect().get('SELECT * FROM document_versions WHERE id = ?', [id]),

  listDocuments({ agentId, categoryId, search, limit = 500 } = {}) {
    const where = []; const args = [];
    if (agentId) { where.push('d.sub_agent_id = ?'); args.push(agentId); }
    if (categoryId) { where.push('d.category_id = ?'); args.push(categoryId); }
    if (search) {
      where.push('(d.title LIKE ? OR s.name LIKE ? OR s.store_number LIKE ? OR s.agent_number LIKE ?)');
      const like = `%${search}%`; args.push(like, like, like, like);
    }
    return connect().all(`${DOC_SELECT} ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
      ORDER BY d.updated_at DESC, d.id DESC LIMIT ${Math.max(1, Number(limit) | 0)}`, args);
  },

  async stats() {
    const d = connect();
    const one = async sql => (await d.get(sql)).n;
    const [total, byStatus, areas, byArea, documents, bytes, withoutLocation, recentAgents, recentDocuments] = await Promise.all([
      one('SELECT COUNT(*) AS n FROM sub_agents'),
      d.all('SELECT status, COUNT(*) AS n FROM sub_agents GROUP BY status'),
      one("SELECT COUNT(DISTINCT area) AS n FROM sub_agents WHERE area <> ''"),
      d.all("SELECT CASE WHEN area = '' THEN 'No area' ELSE area END AS area, COUNT(*) AS n FROM sub_agents GROUP BY 1 ORDER BY 2 DESC, 1 LIMIT 8"),
      one('SELECT COUNT(*) AS n FROM documents'),
      one('SELECT COALESCE(SUM(size), 0) AS n FROM document_versions'),
      one('SELECT COUNT(*) AS n FROM sub_agents WHERE lat IS NULL OR lng IS NULL'),
      d.all('SELECT id, store_number, agent_number, name, status, area, created_at FROM sub_agents ORDER BY created_at DESC, id DESC LIMIT 6'),
      repo.listDocuments({ limit: 6 }),
    ]);
    return { total, byStatus, areas, byArea, documents, bytes, withoutLocation, recentAgents, recentDocuments };
  },

  async search(term) {
    const like = `%${term}%`;
    const agents = await connect().all(`SELECT id, store_number, agent_number, name, status, area FROM sub_agents
      WHERE store_number LIKE ? OR agent_number LIKE ? OR name LIKE ? OR area LIKE ? OR county LIKE ? OR phone LIKE ? OR owner LIKE ? OR operator LIKE ?
      ORDER BY CASE WHEN store_number = ? OR agent_number = ? THEN 0 WHEN name LIKE ? THEN 1 ELSE 2 END, name LIMIT 8`,
    [like, like, like, like, like, like, like, like, term, term, `${term}%`]);
    const documents = await repo.listDocuments({ search: term, limit: 5 });
    return { agents, documents };
  },

  // private self-update links (only a SHA-256 fingerprint of the key is stored)
  async createLink(agentId, hash, expiresAt, userId) {
    return connect().tx(async t => {
      await t.run('UPDATE agent_links SET revoked = 1 WHERE sub_agent_id = ? AND submitted_at IS NULL AND revoked = 0', [agentId]);
      return t.get('INSERT INTO agent_links (sub_agent_id, token_hash, created_at, expires_at, created_by) VALUES (?, ?, ?, ?, ?) RETURNING id, created_at, expires_at', [agentId, hash, now(), expiresAt, userId]);
    });
  },
  linkByHash: hash => connect().get('SELECT * FROM agent_links WHERE token_hash = ?', [hash]),
  latestLink: agentId => connect().get('SELECT id, created_at, expires_at, submitted_at, revoked FROM agent_links WHERE sub_agent_id = ? ORDER BY id DESC LIMIT 1', [agentId]),
  lastSubmission: agentId => connect().get('SELECT submitted_at FROM agent_links WHERE sub_agent_id = ? AND submitted_at IS NOT NULL ORDER BY submitted_at DESC LIMIT 1', [agentId]),
  revokeLinks: agentId => connect().run('UPDATE agent_links SET revoked = 1 WHERE sub_agent_id = ? AND submitted_at IS NULL', [agentId]),
  // Deletes a sub-agent with its documents and links; returns the stored file names to remove.
  async deleteAgent(id) {
    return connect().tx(async t => {
      const files = await t.all('SELECT v.stored_name FROM document_versions v JOIN documents d ON d.id = v.document_id WHERE d.sub_agent_id = ?', [id]);
      const r = await t.get('DELETE FROM sub_agents WHERE id = ? RETURNING id', [id]);
      return r ? files.map(f => f.stored_name) : null;
    });
  },
  // Removes every sub-agent, document, link and extra category. Admin accounts stay.
  async clearAll() {
    return connect().tx(async t => {
      const files = await t.all('SELECT stored_name FROM document_versions');
      await t.run('DELETE FROM document_versions');
      await t.run('DELETE FROM documents');
      await t.run('DELETE FROM agent_links');
      await t.run('DELETE FROM sub_agents');
      await t.run("DELETE FROM categories WHERE lower(name) <> 'agreements'");
      await t.run('DELETE FROM user_state');
      return files.map(f => f.stored_name);
    });
  },
  async submitLink(linkId, agentId, fields) {
    return connect().tx(async t => {
      const keys = Object.keys(fields); const ts = now();
      if (keys.length) await t.run(`UPDATE sub_agents SET ${keys.map(k => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`, [...Object.values(fields), ts, agentId]);
      const r = await t.get('UPDATE agent_links SET submitted_at = ? WHERE id = ? AND submitted_at IS NULL AND revoked = 0 RETURNING id', [ts, linkId]);
      if (!r) throw Object.assign(new Error('This link has already been used.'), { status: 410 });
      return ts;
    });
  },

  // dashboard extras
  async dbBytes() {
    const d = connect();
    if (d.dialect === 'pg') return (await d.get('SELECT pg_database_size(current_database()) AS n')).n;
    const pc = d.raw.prepare('PRAGMA page_count').get().page_count, ps = d.raw.prepare('PRAGMA page_size').get().page_size;
    return pc * ps;
  },
  async todo() {
    const d = connect();
    const [noLocation, noLocationCount, noAgreement, noAgreementCount, openLinks] = await Promise.all([
      d.all("SELECT id, name, store_number, area FROM sub_agents WHERE (lat IS NULL OR lng IS NULL) AND status <> 'Closed' ORDER BY name LIMIT 4"),
      d.get("SELECT COUNT(*) AS n FROM sub_agents WHERE (lat IS NULL OR lng IS NULL) AND status <> 'Closed'"),
      d.all(`SELECT s.id, s.name, s.store_number, s.area FROM sub_agents s WHERE s.status <> 'Closed' AND NOT EXISTS (
        SELECT 1 FROM documents x JOIN categories c ON c.id = x.category_id WHERE x.sub_agent_id = s.id AND lower(c.name) = 'agreements') ORDER BY s.name LIMIT 4`),
      d.get(`SELECT COUNT(*) AS n FROM sub_agents s WHERE s.status <> 'Closed' AND NOT EXISTS (
        SELECT 1 FROM documents x JOIN categories c ON c.id = x.category_id WHERE x.sub_agent_id = s.id AND lower(c.name) = 'agreements')`),
      d.all(`SELECT l.created_at, l.expires_at, s.id, s.name, s.store_number FROM agent_links l JOIN sub_agents s ON s.id = l.sub_agent_id
        WHERE l.submitted_at IS NULL AND l.revoked = 0 AND l.expires_at > ? ORDER BY l.created_at DESC LIMIT 10`, [Date.now()]),
    ]);
    return { noLocation, noLocationCount: noLocationCount.n, noAgreement, noAgreementCount: noAgreementCount.n, openLinks };
  },
  recentSubmissions: () => connect().all(`SELECT l.id, l.submitted_at, s.id AS agent_id, s.name AS agent_name, s.store_number, s.area,
      (SELECT COUNT(*) FROM documents x WHERE x.sub_agent_id = s.id AND x.created_at >= l.created_at) AS docs
    FROM agent_links l JOIN sub_agents s ON s.id = l.sub_agent_id WHERE l.submitted_at IS NOT NULL ORDER BY l.submitted_at DESC LIMIT 20`),
  async alertsSeenAt(userId) { const r = await connect().get('SELECT alerts_seen_at FROM user_state WHERE user_id = ?', [userId]); return r ? r.alerts_seen_at : null; },
  markAlertsSeen: userId => connect().run(`INSERT INTO user_state (user_id, alerts_seen_at) VALUES (?, ?)
    ON CONFLICT (user_id) DO UPDATE SET alerts_seen_at = excluded.alerts_seen_at`, [userId, now()]),

  usePgPool,
  connect,
  async close() { if (db) await db.close(); db = null; readyPromise = null; },
};

module.exports = repo;
