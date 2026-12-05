'use strict';
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');

module.exports = {
  ROOT,
  PORT: Number(process.env.PORT) || 3000,
  HOST: process.env.HOST || '127.0.0.1',
  DATA_DIR: path.resolve(process.env.DATA_DIR || path.join(ROOT, 'data')),
  // Set COOKIE_SECURE=true when the app is served over HTTPS (recommended in production).
  COOKIE_SECURE: process.env.COOKIE_SECURE === 'true',
  SESSION_DAYS: Number(process.env.SESSION_DAYS) || 14,
  MAX_FILE_BYTES: 5 * 1024 * 1024,
};
