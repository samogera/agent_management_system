'use strict';
// Build step for Vercel: bundles the Vercel Blob browser uploader into public/vendor/.
// Locally (no @vercel/blob installed) it does nothing; the app then uploads through the server.
const path = require('node:path');
const fs = require('node:fs');

let esbuild;
try { require.resolve('@vercel/blob/client'); esbuild = require('esbuild'); } catch {
  console.log('Skipping Blob uploader bundle (run `npm install` to include it).');
  process.exit(0);
}
const out = path.join(__dirname, '..', 'public', 'vendor', 'blob-client.js');
fs.mkdirSync(path.dirname(out), { recursive: true });
esbuild.buildSync({
  stdin: { contents: "export { upload } from '@vercel/blob/client';", resolveDir: path.join(__dirname, '..'), loader: 'js' },
  bundle: true, format: 'esm', platform: 'browser', target: 'es2020', minify: true, outfile: out, legalComments: 'none',
});
console.log('Built', path.relative(process.cwd(), out));
