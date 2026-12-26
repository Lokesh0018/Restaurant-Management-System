import { db, initDb } from './db.js';
import { installEuphoriaMenu } from './euphoria-menu.js';

try {
  await initDb();
  console.log('[euphoria] ', await installEuphoriaMenu(db, { force: process.argv.includes('--force') }));
} catch (error) {
  console.error('[euphoria] Import failed:', error.message || error.code || 'Database connection unavailable');
  process.exitCode = 1;
} finally {
  await db.close();
}
