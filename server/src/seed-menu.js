// npm run seed:demo  →  add the demo menu items and demo staff that are missing from the database in .env.
// Safe to run more than once; nothing that already exists is changed.
// Open screens update live through Redis when the server uses it.
import { initDb, db } from './db.js';
import { config } from './config.js';
import { syncDemoMenu } from './demo-menu.js';
import { syncDemoStaff } from './seed.js';

await initDb();
const r = await syncDemoMenu();
const staff = await syncDemoStaff();
console.log(`[seed:demo] menu: ${r.added} items and ${r.categories} categories added, ${r.described} descriptions filled in`);
console.log(`[seed:demo] staff: ${staff} added`);

if (config.redisUrl) {
  // tell running servers (and through them every open screen) that the menu and staff changed
  const { Emitter } = await import('@socket.io/redis-emitter').catch(() => ({}));
  if (Emitter) {
    const { default: Redis } = await import('ioredis');
    const redis = new Redis(config.redisUrl);
    const e = new Emitter(redis);
    e.to(['admin', 'kitchen', 'customers']).emit('menu.changed', {});
    e.to(['admin']).emit('admin.changed', {});
    await redis.quit();
  }
}
await db.close();
