// Demo data so the system works on first run: menu + staff (PINs listed in README).
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { config } from './config.js';
import { db } from './db.js';
import { syncDemoMenu } from './demo-menu.js';

// name, role, pin, sections owned. Two waiters per section so the round robin has someone to rotate between.
export const DEMO_STAFF = [
  ['Manager', 'MANAGER', '9999', []],
  ['Chef', 'CHEF', '1111', []],
  ['Waiter W1', 'WAITER', '2001', ['A']],
  ['Waiter W2', 'WAITER', '2002', ['B']],
  ['Waiter W3', 'WAITER', '2003', ['C']],
  ['Waiter W4', 'WAITER', '2004', ['A']],
  ['Waiter W5', 'WAITER', '2005', ['B']],
  ['Waiter W6', 'WAITER', '2006', ['C']],
];

/** A random 6-digit PIN (used outside demo mode, so nobody can guess 9999). */
export function randomPin() {
  return String(crypto.randomInt(100000, 1000000));
}

/**
 * Add demo staff that don't exist yet (matched by name). Existing staff are left as they are.
 * In demo mode they get the demo PINs; otherwise each gets a random PIN, printed once to the log.
 */
export async function syncDemoStaff() {
  let added = 0;
  const printed = [];
  for (const [name, role, demoPin, sections] of DEMO_STAFF) {
    if (await db.one('SELECT 1 FROM staff WHERE lower(name) = lower($1)', [name])) continue;
    const pin = config.demoMode ? demoPin : randomPin();
    if (!config.demoMode) printed.push(`  ${name.padEnd(12)} ${pin}`);
    const { insertId } = await db.query('INSERT INTO staff(name, role, pin_hash) VALUES ($1,$2,$3)',
      [name, role, bcrypt.hashSync(pin, 8)]);
    const s = { id: insertId };
    for (const sec of sections) {
      await db.query('INSERT INTO section_owners(section_id, staff_id) SELECT id, $2 FROM sections WHERE name=$1', [sec, s.id]);
    }
    added++;
  }
  if (printed.length) {
    console.log('\n[seed] Staff PINs. Write these down now: they are shown only once.');
    console.log('       Change any of them with:  npm run set-pin -- "<name>" <new PIN>');
    console.log(printed.join('\n') + '\n');
  }
  return added;
}

export async function seedIfEmpty() {
  const { n } = await db.one('SELECT COUNT(*) AS n FROM staff');
  if (n > 0) return;
  console.log('[seed] adding demo menu and staff');
  await syncDemoMenu();
  await syncDemoStaff();
}
