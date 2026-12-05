'use strict';
// Create a login, or reset its password if the email already exists.
// Usage: npm run create-user -- admin@example.com "a strong password" "Your Name"
const { q } = require('../lib/db');
const { hashPassword } = require('../lib/auth');

const [email, password, name = ''] = process.argv.slice(2);
if (!email || !password) {
  console.error('Usage: npm run create-user -- <email> <password> [name]');
  process.exit(1);
}
if (password.length < 10) {
  console.error('Use a password of at least 10 characters.');
  process.exit(1);
}
const hash = hashPassword(password);
if (q.userByEmail.get(email)) {
  q.updateUserPassword.run(hash, email);
  console.log(`Password reset for ${email}.`);
} else {
  q.insertUser.run(email, name, hash);
  console.log(`User ${email} created.`);
}
