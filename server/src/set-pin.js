// Change a staff member's PIN from the server's command line.
//   npm run set-pin -- "Manager" 482913      set a PIN (4 to 8 digits)
//   npm run set-pin -- "Waiter W1" random    set a random 6-digit PIN and print it
//   npm run set-pin -- --list                list staff names
import bcrypt from 'bcryptjs';
import { initDb, db } from './db.js';
import { randomPin } from './seed.js';

const [name, pinArg] = process.argv.slice(2);
await initDb();
try {
  if (!name || name === '--list') {
    const staff = await db.many('SELECT name, role, is_active FROM staff ORDER BY role, name');
    console.log(staff.map((s) => `  ${s.name.padEnd(14)} ${s.role.toLowerCase()}${s.is_active ? '' : ' (inactive)'}`).join('\n'));
    if (!name) console.log('\nUsage: npm run set-pin -- "<name>" <4-8 digit PIN | random>');
  } else {
    const pin = pinArg === 'random' ? randomPin() : String(pinArg || '');
    if (!/^\d{4,8}$/.test(pin)) throw new Error('The PIN must be 4 to 8 digits (or the word random).');
    const s = await db.one('SELECT id, name FROM staff WHERE lower(name) = lower($1)', [name]);
    if (s) await db.query('UPDATE staff SET pin_hash = $2 WHERE id = $1', [s.id, bcrypt.hashSync(pin, 10)]);
    if (!s) throw new Error(`No staff member called "${name}". Use --list to see the names.`);
    console.log(pinArg === 'random' ? `New PIN for ${s.name}: ${pin}` : `PIN changed for ${s.name}.`);
  }
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
} finally {
  await db.close();
}
