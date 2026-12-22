// Demo data so the system works on first run: menu + staff (PINs listed in README).
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { config } from './config.js';
import { db } from './db.js';
import { syncDemoMenu } from './demo-menu.js';

// name, role, login email, demo password, sections owned, older name (PIN-login databases).
// Two waiters per section so the round robin has someone to rotate between.
// The Admin account can open every portal: Admin, Kitchen and Waiter.
export const DEMO_STAFF = [
  ['Admin', 'ADMIN', 'admin@gmail.com', 'Admin@123', [], 'Manager'],
  ['Chef', 'CHEF', 'chef@gmail.com', 'Chef@123', [], 'Chef'],
  ['Waiter W1', 'WAITER', 'waiter1@gmail.com', 'Waiter@123', ['A'], 'Waiter W1'],
  ['Waiter W2', 'WAITER', 'waiter2@gmail.com', 'Waiter@123', ['B'], 'Waiter W2'],
  ['Waiter W3', 'WAITER', 'waiter3@gmail.com', 'Waiter@123', ['C'], 'Waiter W3'],
  ['Waiter W4', 'WAITER', 'waiter4@gmail.com', 'Waiter@123', ['A'], 'Waiter W4'],
  ['Waiter W5', 'WAITER', 'waiter5@gmail.com', 'Waiter@123', ['B'], 'Waiter W5'],
  ['Waiter W6', 'WAITER', 'waiter6@gmail.com', 'Waiter@123', ['C'], 'Waiter W6'],
];

export const MIN_PASSWORD = 8;

/** A random 12-character password (used outside demo mode, so nobody can guess the demo ones). */
export function randomPassword() {
  return crypto.randomBytes(9).toString('base64url');
}

export const hashPassword = (pw) => bcrypt.hashSync(String(pw), 10);

/**
 * Add demo staff that don't exist yet (matched by email). Staff from an older PIN-login database
 * (matched by their old name, no email yet) get their email and password instead of a duplicate.
 * In demo mode they get the demo passwords; otherwise each gets a random password, printed once to the log.
 */
export async function syncDemoStaff() {
  let added = 0;
  const printed = [];
  for (const [name, role, email, demoPassword, sections, oldName] of DEMO_STAFF) {
    if (await db.one('SELECT 1 FROM staff WHERE email = $1', [email])) continue;
    const password = config.demoMode ? demoPassword : randomPassword();
    if (!config.demoMode) printed.push(`  ${email.padEnd(22)} ${password}`);
    const old = await db.one('SELECT id FROM staff WHERE email IS NULL AND lower(name) = lower($1)', [oldName]);
    if (old) {
      await db.query('UPDATE staff SET name = $2, role = $3, email = $4, password_hash = $5 WHERE id = $1',
        [old.id, name, role, email, hashPassword(password)]);
    } else {
      const { insertId } = await db.query('INSERT INTO staff(name, role, email, password_hash) VALUES ($1,$2,$3,$4)',
        [name, role, email, hashPassword(password)]);
      for (const sec of sections) {
        await db.query('INSERT INTO section_owners(section_id, staff_id) SELECT id, $2 FROM sections WHERE name=$1', [sec, insertId]);
      }
    }
    added++;
  }
  if (printed.length) {
    console.log('\n[seed] Staff passwords. Write these down now: they are shown only once.');
    console.log('       Change any of them with:  npm run set-password -- <email> <new password>');
    console.log(printed.join('\n') + '\n');
  }
  return added;
}

export async function seedIfEmpty() {
  const { n } = await db.one('SELECT COUNT(*) AS n FROM staff');
  if (n > 0) {
    await syncDemoStaff(); // gives staff from a PIN-login database their email login
    return;
  }
  console.log('[seed] adding demo menu and staff');
  await syncDemoMenu();
  await syncDemoStaff();
}
