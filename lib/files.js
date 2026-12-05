'use strict';
// File checks and storage.
//  - "disk":  files saved in DATA_DIR/uploads (own computer or server); the browser uploads through the app.
//  - "blob":  files saved in a PRIVATE Vercel Blob store; the browser uploads straight to Blob
//             (Vercel limits request bodies to 4.5 MB, so 5 MB files cannot pass through the app).
const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { Readable } = require('node:stream');
const { DATA_DIR, MAX_FILE_BYTES, USE_BLOB } = require('./config');

const OLE = b => b.length > 8 && b.readUInt32BE(0) === 0xD0CF11E0;
const ZIP = b => b.length > 4 && b[0] === 0x50 && b[1] === 0x4B;
// extension -> [mime, check on the first bytes]
const TYPES = {
  pdf: ['application/pdf', b => b.subarray(0, 5).toString('latin1') === '%PDF-'],
  jpg: ['image/jpeg', b => b[0] === 0xFF && b[1] === 0xD8 && b[2] === 0xFF],
  jpeg: ['image/jpeg', b => b[0] === 0xFF && b[1] === 0xD8 && b[2] === 0xFF],
  png: ['image/png', b => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]))],
  docx: ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', ZIP],
  xlsx: ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', ZIP],
  doc: ['application/msword', OLE],
  xls: ['application/vnd.ms-excel', OLE],
};
const ALLOWED_MIMES = [...new Set(Object.values(TYPES).map(t => t[0]))];

class UploadError extends Error {}

const extOf = name => path.extname(String(name || '')).slice(1).toLowerCase();

// Check name, size and the file's first bytes.
function checkContent(name, head, size) {
  const ext = extOf(name);
  const type = TYPES[ext];
  if (!type) throw new UploadError('Only PDF, JPG, PNG, Word and Excel files can be uploaded.');
  if (!size) throw new UploadError('The file is empty.');
  if (size > MAX_FILE_BYTES) throw new UploadError('The file is larger than 5 MB.');
  if (!type[1](head)) throw new UploadError(`This file does not look like a real .${ext} file.`);
  return { ext, mime: type[0] };
}

function cleanName(name) {
  const base = path.basename(String(name || 'file')).replace(/[\u0000-\u001f"\\/]/g, '').trim();
  return base.slice(0, 180) || 'file';
}

// Names we generate: disk "uuid.ext", blob "docs/uuid.ext"
const STORED_RE = /^(docs\/)?[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(pdf|jpe?g|png|docx?|xlsx?)$/;
const isStoredName = s => STORED_RE.test(String(s));

// ---------- disk ----------
const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
const disk = {
  mode: 'server',
  async save(ext, buffer) {
    fs.mkdirSync(UPLOAD_DIR, { recursive: true });
    const stored = `${crypto.randomUUID()}.${ext}`;
    fs.writeFileSync(path.join(UPLOAD_DIR, stored), buffer, { flag: 'wx' });
    return stored;
  },
  async open(stored) {
    if (!isStoredName(stored)) throw new Error('bad stored name');
    const p = path.join(UPLOAD_DIR, path.basename(stored));
    if (!fs.existsSync(p)) return null;
    return { stream: fs.createReadStream(p), size: fs.statSync(p).size };
  },
  async remove(stored) {
    if (isStoredName(stored)) fs.rmSync(path.join(UPLOAD_DIR, path.basename(stored)), { force: true });
  },
};

// ---------- Vercel Blob (private) ----------
const blob = {
  mode: 'direct',
  async save(ext, buffer, mime) {
    const { put } = require('@vercel/blob');
    const stored = `docs/${crypto.randomUUID()}.${ext}`;
    await put(stored, buffer, { access: 'private', contentType: mime, addRandomSuffix: false });
    return stored;
  },
  async open(stored) {
    if (!isStoredName(stored)) throw new Error('bad stored name');
    const { get } = require('@vercel/blob');
    const r = await get(stored, { access: 'private' });
    if (!r || !r.stream) return null;
    return { stream: Readable.fromWeb(r.stream), size: r.blob && r.blob.size };
  },
  // Size, type and first bytes of a file the browser uploaded directly.
  async inspect(stored) {
    if (!isStoredName(stored)) throw new UploadError('Unknown upload.');
    const { head, get } = require('@vercel/blob');
    const meta = await head(stored).catch(() => null);
    if (!meta) throw new UploadError('The upload was not found. Please try again.');
    const r = await get(stored, { access: 'private' });
    const reader = r.stream.getReader();
    const parts = []; let got = 0;
    while (got < 16) { const { value, done } = await reader.read(); if (done) break; parts.push(Buffer.from(value)); got += value.length; }
    reader.cancel().catch(() => {});
    return { size: meta.size, head: Buffer.concat(parts).subarray(0, 16) };
  },
  async remove(stored) {
    if (!isStoredName(stored)) return;
    const { del } = require('@vercel/blob');
    await del(stored).catch(() => {});
  },
};

const storage = USE_BLOB ? blob : disk;

module.exports = { storage, checkContent, cleanName, isStoredName, extOf, UploadError, TYPES, ALLOWED_MIMES, UPLOAD_DIR };
