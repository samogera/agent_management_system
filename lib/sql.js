'use strict';
// One small async database interface over two engines:
//  - SQLite (built into Node) for running on your own computer or server
//  - PostgreSQL (e.g. Neon on Vercel) when DATABASE_URL is set
// Queries are written once with `?` placeholders; the Postgres adapter
// rewrites them to $1, $2… and makes LIKE case-insensitive (ILIKE),
// matching SQLite's behaviour.

function toPg(sql) {
  let i = 0;
  return sql.replace(/\?/g, () => `$${++i}`).replace(/\bLIKE\b/g, 'ILIKE');
}

// ---------- SQLite ----------
function sqliteAdapter(file) {
  const { DatabaseSync } = require('node:sqlite');
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  const cache = new Map();
  const stmt = sql => { let s = cache.get(sql); if (!s) { s = db.prepare(sql); cache.set(sql, s); } return s; };
  // One connection: while a transaction runs, other callers wait.
  let lock = Promise.resolve();
  const api = {
    dialect: 'sqlite',
    raw: db,
    async all(sql, params = []) { return stmt(sql).all(...params); },
    async get(sql, params = []) { return stmt(sql).get(...params) || null; },
    async run(sql, params = []) { return stmt(sql).run(...params); },
    async exec(sql) { db.exec(sql); },
  };
  const wrapped = {};
  for (const k of ['all', 'get', 'run', 'exec']) wrapped[k] = async (...a) => { await lock; return api[k](...a); };
  return {
    ...api, ...wrapped,
    async tx(fn) {
      let release;
      const prev = lock;
      lock = new Promise(r => { release = r; });
      await prev;
      db.exec('BEGIN IMMEDIATE');
      try { const r = await fn(api); db.exec('COMMIT'); return r; }
      catch (e) { db.exec('ROLLBACK'); throw e; }
      finally { release(); }
    },
    async close() { db.close(); },
  };
}

// ---------- PostgreSQL ----------
function pgAdapter(pool) {
  const wrap = q => ({
    dialect: 'pg',
    async all(sql, params = []) { return (await q(toPg(sql), params)).rows; },
    async get(sql, params = []) { return (await q(toPg(sql), params)).rows[0] || null; },
    async run(sql, params = []) { const r = await q(toPg(sql), params); return { changes: r.rowCount }; },
    async exec(sql) { await q(sql, []); },
  });
  return {
    ...wrap((t, p) => pool.query(t, p)),
    async tx(fn) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const r = await fn(wrap((t, p) => client.query(t, p)));
        await client.query('COMMIT');
        return r;
      } catch (e) { await client.query('ROLLBACK').catch(() => {}); throw e; }
      finally { client.release(); }
    },
    async close() { await pool.end(); },
  };
}

function pgPoolFromUrl(url) {
  const pg = require('pg');
  // Return BIGINT and NUMERIC as JavaScript numbers (counts, sums).
  pg.types.setTypeParser(20, v => Number(v));
  pg.types.setTypeParser(1700, v => Number(v));
  return new pg.Pool({
    connectionString: url,
    max: 3,
    idleTimeoutMillis: 10000,
    ssl: /sslmode=disable/.test(url) || /@(localhost|127\.0\.0\.1)[:/]/.test(url) ? false : { rejectUnauthorized: true },
  });
}

module.exports = { sqliteAdapter, pgAdapter, pgPoolFromUrl, toPg };
