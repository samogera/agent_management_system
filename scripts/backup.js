'use strict';
// Back up the SQLite database and uploaded files (own computer / server mode).
// Usage: npm run backup            -> backups/<date>/
//        BACKUP_DIR=/mnt/backups BACKUP_KEEP=30 npm run backup
// On Vercel, the data is in Neon (which keeps its own point-in-time history) and files are in Vercel Blob.
const fs = require('node:fs');
const path = require('node:path');
const repo = require('../lib/db');
const { DATA_DIR, ROOT, DATABASE_URL } = require('../lib/config');

(async () => {
  if (DATABASE_URL) { console.error('DATABASE_URL is set: use Neon\'s dashboard (Backup & restore) or pg_dump for the Postgres database.'); process.exit(1); }
  const d = await repo.ready();
  const stamp = new Date().toISOString().slice(0, 16).replace(/:/g, '');
  const dir = path.join(path.resolve(process.env.BACKUP_DIR || path.join(ROOT, 'backups')), stamp);
  fs.mkdirSync(dir, { recursive: true });
  d.raw.exec(`VACUUM INTO '${path.join(dir, 'app.db').replace(/'/g, "''")}'`); // consistent copy while the app runs
  const uploads = path.join(DATA_DIR, 'uploads');
  if (fs.existsSync(uploads)) fs.cpSync(uploads, path.join(dir, 'uploads'), { recursive: true });
  const keep = Number(process.env.BACKUP_KEEP) || 14;
  const parent = path.dirname(dir);
  const old = fs.readdirSync(parent).filter(n => /^\d{4}-\d{2}-\d{2}T\d{4}$/.test(n)).sort().slice(0, -keep);
  for (const n of old) fs.rmSync(path.join(parent, n), { recursive: true, force: true });
  console.log(`Backup written to ${dir}${old.length ? ` (removed ${old.length} older backups)` : ''}`);
  await repo.close();
})().catch(e => { console.error(e.message); process.exit(1); });
