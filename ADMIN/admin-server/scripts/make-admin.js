#!/usr/bin/env node
/**
 * Grants (or revokes) admin access to the admin portal for an existing Drauwper account.
 *
 *   node scripts/make-admin.js you@example.com           # grant
 *   node scripts/make-admin.js you@example.com --revoke  # deactivate
 *
 * Admins are rows in the archiveStaff table with role 'admin' (the same table the archive staff portal uses).
 */
require('../src/env');
const knex = require('../../server/config/knex');

async function main() {
  const [email, flag] = process.argv.slice(2);
  if (!email || email.startsWith('--')) {
    console.error('Usage: node scripts/make-admin.js <email> [--revoke]');
    process.exitCode = 1;
    return;
  }

  const user = await knex('userData').whereRaw('LOWER(email) = ?', [email.trim().toLowerCase()]).first('id', 'username', 'email');
  if (!user) {
    console.error(`No account with email ${email}. Register it in the main app first.`);
    process.exitCode = 1;
    return;
  }

  if (flag === '--revoke') {
    await knex('archiveStaff').where({ userId: user.id, role: 'admin' }).update({ active: 0 });
    console.log(`Revoked admin access for ${user.username} (${user.id}).`);
    return;
  }

  await knex.raw(
    `INSERT INTO archiveStaff (userId, role, active) VALUES (?, 'admin', 1)
     ON DUPLICATE KEY UPDATE role = 'admin', active = 1`,
    [user.id]
  );
  console.log(`${user.username} (${user.id}) is now an admin.`);
}

main()
  .catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  })
  .finally(() => knex.destroy());
