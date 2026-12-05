'use strict';
// Test-only stand-in for a `pg` Pool that talks to a local Postgres through one psql process.
// It lets the test suite exercise the real Postgres SQL (schema, triggers, transactions)
// without needing npm packages. Not used by the app itself.
const { spawn } = require('node:child_process');

function literal(v) {
  if (v === null || v === undefined) return 'NULL';
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : 'NULL';
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  return `'${String(v).replace(/'/g, "''")}'`;
}

function createPool(args) {
  const p = spawn('psql', [...args, '-X', '-q', '-A', '-t', '-v', 'ON_ERROR_STOP=0'], { stdio: ['pipe', 'pipe', 'pipe'] });
  let out = '', err = '', waiting = null;
  const check = () => {
    if (!waiting) return;
    const o = out.indexOf('__END__\n'), e = err.indexOf('__END__\n');
    if (o < 0 || e < 0) return;
    const stdout = out.slice(0, o), stderr = err.slice(0, e);
    out = out.slice(o + 8); err = err.slice(e + 8);
    const w = waiting; waiting = null; w(stdout, stderr);
  };
  p.stdout.on('data', d => { out += d; check(); });
  p.stderr.on('data', d => { err += d; check(); });

  let chain = Promise.resolve();
  function query(text, params = []) {
    const sql = text.replace(/\$(\d+)/g, (_, n) => literal(params[Number(n) - 1])).trim().replace(/;\s*$/, '');
    const returnsRows = /^\s*select\b/i.test(sql) || /\breturning\b/i.test(sql);
    const wrapped = returnsRows ? `WITH __q AS (${sql}) SELECT coalesce(json_agg(__q), '[]') FROM __q` : sql;
    const run = () => new Promise((resolve, reject) => {
      waiting = (stdout, stderr) => {
        const m = stderr.match(/ERROR:\s+(.*)/);
        if (m) {
          const e = new Error(m[1]);
          if (/duplicate key/.test(m[1])) e.code = '23505';
          return reject(e);
        }
        if (!returnsRows) return resolve({ rows: [], rowCount: 0 });
        const rows = JSON.parse(stdout.trim() || '[]');
        resolve({ rows, rowCount: rows.length });
      };
      p.stdin.write(`${wrapped};\n\\echo __END__\n\\warn __END__\n`);
    });
    const r = chain.then(run, run);
    chain = r.catch(() => {});
    return r;
  }
  return {
    query,
    async connect() { return { query, release() {} }; },
    async end() { p.stdin.end(); },
  };
}

module.exports = { createPool };
