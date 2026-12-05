'use strict';
// Password hashing (scrypt) and cookie sessions stored in the database.
const crypto = require('node:crypto');
const repo = require('./db');
const { COOKIE_SECURE, SESSION_DAYS } = require('./config');

const COOKIE = 'sam_session';

function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 });
  return `scrypt$${salt.toString('base64')}$${hash.toString('base64')}`;
}

function verifyPassword(password, stored) {
  const [kind, saltB64, hashB64] = String(stored).split('$');
  if (kind !== 'scrypt' || !saltB64 || !hashB64) return false;
  const expected = Buffer.from(hashB64, 'base64');
  const actual = crypto.scryptSync(password, Buffer.from(saltB64, 'base64'), expected.length, { N: 16384, r: 8, p: 1 });
  return crypto.timingSafeEqual(expected, actual);
}

function parseCookies(header) {
  const out = {};
  for (const part of String(header || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

function cookieHeader(value, maxAgeSeconds) {
  return [
    `${COOKIE}=${encodeURIComponent(value)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAgeSeconds}`,
    COOKIE_SECURE ? 'Secure' : '',
  ].filter(Boolean).join('; ');
}

async function createSession(userId) {
  const id = crypto.randomBytes(32).toString('base64url');
  const maxAge = SESSION_DAYS * 24 * 3600;
  await repo.purgeSessions(Date.now());
  await repo.insertSession(id, userId, Date.now() + maxAge * 1000);
  return cookieHeader(id, maxAge);
}

async function currentUser(req) {
  const id = parseCookies(req.headers.cookie)[COOKIE];
  if (!id) return null;
  const s = await repo.sessionById(id, Date.now());
  if (!s) return null;
  const user = await repo.userById(s.user_id);
  return user ? { ...user, sessionId: id } : null;
}

async function destroySession(req) {
  const id = parseCookies(req.headers.cookie)[COOKIE];
  if (id) await repo.deleteSession(id);
  return cookieHeader('', 0);
}

// Simple in-memory brake on repeated failed logins from one address.
const failures = new Map();
function loginAllowed(ip) {
  const f = failures.get(ip);
  if (!f) return true;
  if (Date.now() - f.first > 15 * 60 * 1000) { failures.delete(ip); return true; }
  return f.count < 10;
}
function noteLoginFailure(ip) {
  const f = failures.get(ip);
  if (!f || Date.now() - f.first > 15 * 60 * 1000) failures.set(ip, { first: Date.now(), count: 1 });
  else f.count += 1;
}
function clearLoginFailures(ip) { failures.delete(ip); }

module.exports = { hashPassword, verifyPassword, createSession, currentUser, destroySession, loginAllowed, noteLoginFailure, clearLoginFailures };
