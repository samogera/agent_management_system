'use strict';
// Make a dated backup of the database and all uploaded files.
// Usage: npm run backup            -> backups/2026-12-05T0300/
//        BACKUP_DIR=/mnt/backups npm run backup
const fs = require('node:fs');
const path = require('node:path');
const { db } = require('../lib/db');
const { DATA_DIR, ROOT } = require('../lib/config');

const stamp = new Date().toISOString().slice(0, 16).replace(/:/g, '');
const dir = path.join(path.resolve(process.env.BACKUP_DIR || path.join(ROOT, 'backups')), stamp);
fs.mkdirSync(dir, { recursive: true });

// VACUUM INTO writes a consistent copy even while the app is running.
const dbCopy = path.join(dir, 'app.db');
db.exec(`VACUUM INTO '${dbCopy.replace(/'/g, "''")}'`);
fs.cpSync(path.join(DATA_DIR, 'uploads'), path.join(dir, 'uploads'), { recursive: true });

const keep = Number(process.env.BACKUP_KEEP) || 14;
const parent = path.dirname(dir);
const old = fs.readdirSync(parent).filter(n => /^\d{4}-\d{2}-\d{2}T\d{4}$/.test(n)).sort().slice(0, -keep);
for (const n of old) fs.rmSync(path.join(parent, n), { recursive: true, force: true });

console.log(`Backup written to ${dir}${old.length ? ` (removed ${old.length} older backups)` : ''}`);
