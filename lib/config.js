'use strict';
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const onVercel = !!process.env.VERCEL;

module.exports = {
  ROOT,
  PORT: Number(process.env.PORT) || 3000,
  HOST: process.env.HOST || '127.0.0.1',
  // SQLite and local files live here when no DATABASE_URL / Blob store is set.
  DATA_DIR: path.resolve(process.env.DATA_DIR || path.join(ROOT, 'data')),
  // Postgres connection (Neon on Vercel sets DATABASE_URL automatically).
  DATABASE_URL: process.env.DATABASE_URL || process.env.POSTGRES_URL || '',
  // Use Vercel Blob for files when its token is present (set automatically when a Blob store is connected).
  USE_BLOB: !!process.env.BLOB_READ_WRITE_TOKEN || process.env.STORAGE === 'blob',
  ON_VERCEL: onVercel,
  // Secure cookies whenever we run on HTTPS (always on Vercel).
  COOKIE_SECURE: process.env.COOKIE_SECURE === 'true' || onVercel,
  SESSION_DAYS: Number(process.env.SESSION_DAYS) || 14,
  // One-time code needed to create the first admin account from the browser.
  SETUP_CODE: process.env.SETUP_CODE || '',
  MAX_FILE_BYTES: 5 * 1024 * 1024,
  // Storage limits shown on the dashboard (Vercel Hobby includes 1 GB of Blob storage).
  STORAGE_LIMIT_MB: Number(process.env.STORAGE_LIMIT_MB) || 1024,
  DB_LIMIT_MB: Number(process.env.DB_LIMIT_MB) || 512,
};
