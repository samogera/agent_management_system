'use strict';
// SQLite database: schema, migrations and queries.
const path = require('node:path');
const fs = require('node:fs');
const { DatabaseSync } = require('node:sqlite');
const { DATA_DIR } = require('./config');

fs.mkdirSync(DATA_DIR, { recursive: true });
const db = new DatabaseSync(path.join(DATA_DIR, 'app.db'));

db.exec(`
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
PRAGMA busy_timeout = 5000;

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name TEXT NOT NULL DEFAULT '',
  password_hash TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sub_agents (
  id INTEGER PRIMARY KEY,
  store_number TEXT NOT NULL UNIQUE,
  agent_number TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'Active' CHECK (status IN ('Active','Suspended','Closed')),
  owner TEXT NOT NULL DEFAULT '',
  operator TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  alt_phone TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  id_number TEXT NOT NULL DEFAULT '',
  area TEXT NOT NULL DEFAULT '',
  county TEXT NOT NULL DEFAULT '',
  landmark TEXT NOT NULL DEFAULT '',
  lat REAL,
  lng REAL,
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Store and agent numbers are permanent: the database refuses any change to them.
CREATE TRIGGER IF NOT EXISTS sub_agents_numbers_locked
BEFORE UPDATE OF store_number, agent_number ON sub_agents
WHEN NEW.store_number IS NOT OLD.store_number OR NEW.agent_number IS NOT OLD.agent_number
BEGIN
  SELECT RAISE(ABORT, 'Store and agent numbers cannot be changed');
END;

CREATE TABLE IF NOT EXISTS categories (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS documents (
  id INTEGER PRIMARY KEY,
  sub_agent_id INTEGER NOT NULL REFERENCES sub_agents(id) ON DELETE CASCADE,
  category_id INTEGER NOT NULL REFERENCES categories(id),
  title TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS document_versions (
  id INTEGER PRIMARY KEY,
  document_id INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  original_name TEXT NOT NULL,
  stored_name TEXT NOT NULL UNIQUE,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL,
  uploaded_by INTEGER REFERENCES users(id),
  uploaded_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (document_id, version)
);

CREATE INDEX IF NOT EXISTS idx_documents_agent ON documents(sub_agent_id);
CREATE INDEX IF NOT EXISTS idx_versions_doc ON document_versions(document_id);
CREATE INDEX IF NOT EXISTS idx_agents_area ON sub_agents(area);

INSERT OR IGNORE INTO categories (name) VALUES ('Agreements');
`);

const AGENT_FIELDS = ['name', 'status', 'owner', 'operator', 'phone', 'alt_phone', 'email', 'id_number', 'area', 'county', 'landmark', 'lat', 'lng', 'notes'];

function tx(fn) {
  db.exec('BEGIN IMMEDIATE');
  try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; }
}

const q = {
  // users and sessions
  userByEmail: db.prepare('SELECT * FROM users WHERE email = ?'),
  userById: db.prepare('SELECT id, email, name FROM users WHERE id = ?'),
  insertUser: db.prepare('INSERT INTO users (email, name, password_hash) VALUES (?, ?, ?)'),
  updateUserPassword: db.prepare('UPDATE users SET password_hash = ? WHERE email = ?'),
  countUsers: db.prepare('SELECT COUNT(*) AS n FROM users'),
  insertSession: db.prepare('INSERT INTO sessions (id, user_id, expires_at) VALUES (?, ?, ?)'),
  sessionById: db.prepare('SELECT * FROM sessions WHERE id = ? AND expires_at > ?'),
  deleteSession: db.prepare('DELETE FROM sessions WHERE id = ?'),
  purgeSessions: db.prepare('DELETE FROM sessions WHERE expires_at <= ?'),

  // sub-agents
  agentById: db.prepare('SELECT * FROM sub_agents WHERE id = ?'),
  agentByStore: db.prepare('SELECT id, name, store_number FROM sub_agents WHERE store_number = ?'),
  agentByAgentNo: db.prepare('SELECT id, name, store_number FROM sub_agents WHERE agent_number = ?'),
  allAgents: db.prepare(`SELECT s.id, s.store_number, s.agent_number, s.name, s.status, s.phone, s.area, s.county, s.lat, s.lng, s.created_at,
      (SELECT COUNT(*) FROM documents d WHERE d.sub_agent_id = s.id) AS doc_count
    FROM sub_agents s ORDER BY s.store_number`),

  // categories
  categories: db.prepare(`SELECT c.id, c.name,
      (SELECT COUNT(*) FROM documents d WHERE d.category_id = c.id) AS doc_count,
      (SELECT COALESCE(SUM(v.size),0) FROM document_versions v JOIN documents d ON d.id = v.document_id WHERE d.category_id = c.id) AS bytes
    FROM categories c ORDER BY CASE WHEN c.name = 'Agreements' THEN 0 ELSE 1 END, c.name`),
  categoryById: db.prepare('SELECT * FROM categories WHERE id = ?'),
  categoryByName: db.prepare('SELECT * FROM categories WHERE name = ?'),
  insertCategory: db.prepare('INSERT INTO categories (name) VALUES (?)'),

  // documents
  insertDocument: db.prepare('INSERT INTO documents (sub_agent_id, category_id, title) VALUES (?, ?, ?)'),
  touchDocument: db.prepare("UPDATE documents SET updated_at = datetime('now') WHERE id = ?"),
  documentById: db.prepare(`SELECT d.*, c.name AS category, s.name AS agent_name, s.store_number, s.agent_number
    FROM documents d JOIN categories c ON c.id = d.category_id JOIN sub_agents s ON s.id = d.sub_agent_id WHERE d.id = ?`),
  insertVersion: db.prepare(`INSERT INTO document_versions (document_id, version, original_name, stored_name, mime, size, uploaded_by)
    VALUES (?, ?, ?, ?, ?, ?, ?)`),
  nextVersion: db.prepare('SELECT COALESCE(MAX(version), 0) + 1 AS v FROM document_versions WHERE document_id = ?'),
  versionsForDoc: db.prepare('SELECT id, version, original_name, mime, size, uploaded_at FROM document_versions WHERE document_id = ? ORDER BY version DESC'),
  versionById: db.prepare('SELECT * FROM document_versions WHERE id = ?'),
};

// Documents with their latest version, optionally filtered.
function listDocuments({ agentId, categoryId, search, limit = 500 } = {}) {
  const where = [];
  const args = [];
  if (agentId) { where.push('d.sub_agent_id = ?'); args.push(agentId); }
  if (categoryId) { where.push('d.category_id = ?'); args.push(categoryId); }
  if (search) {
    where.push('(d.title LIKE ? OR s.name LIKE ? OR s.store_number LIKE ? OR s.agent_number LIKE ?)');
    const like = `%${search}%`; args.push(like, like, like, like);
  }
  const sql = `SELECT d.id, d.title, d.category_id, c.name AS category, d.created_at, d.updated_at,
      s.id AS agent_id, s.name AS agent_name, s.store_number, s.agent_number,
      v.id AS version_id, v.version, v.original_name, v.mime, v.size, v.uploaded_at
    FROM documents d
    JOIN categories c ON c.id = d.category_id
    JOIN sub_agents s ON s.id = d.sub_agent_id
    JOIN document_versions v ON v.document_id = d.id
      AND v.version = (SELECT MAX(version) FROM document_versions WHERE document_id = d.id)
    ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
    ORDER BY d.updated_at DESC, d.id DESC LIMIT ${Number(limit) | 0}`;
  return db.prepare(sql).all(...args);
}

function stats() {
  const one = sql => db.prepare(sql).get();
  return {
    total: one('SELECT COUNT(*) AS n FROM sub_agents').n,
    byStatus: db.prepare('SELECT status, COUNT(*) AS n FROM sub_agents GROUP BY status').all(),
    areas: one("SELECT COUNT(DISTINCT area) AS n FROM sub_agents WHERE area <> ''").n,
    byArea: db.prepare("SELECT CASE WHEN area = '' THEN 'No area' ELSE area END AS area, COUNT(*) AS n FROM sub_agents GROUP BY 1 ORDER BY n DESC, area LIMIT 8").all(),
    documents: one('SELECT COUNT(*) AS n FROM documents').n,
    bytes: one('SELECT COALESCE(SUM(size),0) AS n FROM document_versions').n,
    withoutLocation: one('SELECT COUNT(*) AS n FROM sub_agents WHERE lat IS NULL OR lng IS NULL').n,
    recentAgents: db.prepare('SELECT id, store_number, agent_number, name, status, area, created_at FROM sub_agents ORDER BY created_at DESC, id DESC LIMIT 6').all(),
    recentDocuments: listDocuments({ limit: 6 }),
  };
}

function search(term) {
  const like = `%${term}%`;
  const agents = db.prepare(`SELECT id, store_number, agent_number, name, status, area FROM sub_agents
    WHERE store_number LIKE ? OR agent_number LIKE ? OR name LIKE ? OR area LIKE ? OR county LIKE ? OR phone LIKE ? OR owner LIKE ? OR operator LIKE ?
    ORDER BY CASE WHEN store_number = ? OR agent_number = ? THEN 0 WHEN name LIKE ? THEN 1 ELSE 2 END, name LIMIT 8`)
    .all(like, like, like, like, like, like, like, like, term, term, `${term}%`);
  const documents = listDocuments({ search: term, limit: 5 });
  return { agents, documents };
}

module.exports = { db, q, tx, AGENT_FIELDS, listDocuments, stats, search };
