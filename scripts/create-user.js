'use strict';
// Create a login, or reset its password if the email already exists.
// Usage: npm run create-user -- admin@example.com "a strong password" "Your Name"
// Against the Vercel database: DATABASE_URL="postgres://..." npm run create-user -- ...
const repo = require('../lib/db');
const { hashPassword } = require('../lib/auth');

(async () => {
  const [email, password, name = ''] = process.argv.slice(2);
  if (!email || !password) { console.error('Usage: npm run create-user -- <email> <password> [name]'); process.exit(1); }
  if (password.length < 10) { console.error('Use a password of at least 10 characters.'); process.exit(1); }
  await repo.ready();
  const hash = hashPassword(password);
  if (await repo.userByEmail(email)) { await repo.updateUserPassword(hash, email); console.log(`Password reset for ${email}.`); }
  else { await repo.insertUser(email, name, hash); console.log(`User ${email} created.`); }
  await repo.close();
})().catch(e => { console.error(e.message); process.exit(1); });
