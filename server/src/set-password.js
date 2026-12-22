// Change a staff member's login password from the server's command line.
//   npm run set-password -- admin@gmail.com NewPass@2026   set a password (8 characters or more)
//   npm run set-password -- chef@gmail.com random          set a random password and print it
//   npm run set-password -- --list                         list staff logins
import { initDb, db } from './db.js';
import { randomPassword, hashPassword, MIN_PASSWORD } from './seed.js';

const [email, pwArg] = process.argv.slice(2);
await initDb();
try {
  if (!email || email === '--list') {
    const staff = await db.many('SELECT name, role, email, is_active FROM staff ORDER BY role, name');
    console.log(staff.map((s) => `  ${String(s.email || '(no email)').padEnd(24)} ${s.name.padEnd(12)} ${s.role.toLowerCase()}${s.is_active ? '' : ' (inactive)'}`).join('\n'));
    if (!email) console.log('\nUsage: npm run set-password -- <email> <new password | random>');
  } else {
    const password = pwArg === 'random' ? randomPassword() : String(pwArg || '');
    if (password.length < MIN_PASSWORD) throw new Error(`The password must be at least ${MIN_PASSWORD} characters (or the word random).`);
    const s = await db.one('SELECT id, name FROM staff WHERE email = $1', [email.trim().toLowerCase()]);
    if (!s) throw new Error(`No staff member with the email "${email}". Use --list to see them.`);
    await db.query('UPDATE staff SET password_hash = $2 WHERE id = $1', [s.id, hashPassword(password)]);
    console.log(pwArg === 'random' ? `New password for ${email}: ${password}` : `Password changed for ${s.name} (${email}).`);
  }
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
} finally {
  await db.close();
}
