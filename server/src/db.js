// Database adapter: real PostgreSQL (DATABASE_URL) or embedded PostgreSQL (PGlite) for local use.
// Both expose the same tiny API: query(text, params), tx(fn), exec(sql).
import fs from 'node:fs';
import { config } from './config.js';

let impl;

export async function initDb() {
  if (config.databaseUrl) {
    const { default: pg } = await import('pg');
    // return numeric/bigint as JS numbers (amounts are small)
    pg.types.setTypeParser(1700, (v) => (v === null ? null : Number(v)));
    pg.types.setTypeParser(20, (v) => (v === null ? null : Number(v)));
    const pool = new pg.Pool({ connectionString: config.databaseUrl, max: 10 });
    impl = {
      kind: 'postgres',
      query: (text, params) => pool.query(text, params),
      exec: (sql) => pool.query(sql),
      close: () => pool.end(),
      async tx(fn) {
        const client = await pool.connect();
        try {
          await client.query('BEGIN');
          const out = await fn({ query: (t, p) => client.query(t, p) });
          await client.query('COMMIT');
          return out;
        } catch (e) {
          await client.query('ROLLBACK').catch(() => {});
          throw e;
        } finally {
          client.release();
        }
      },
    };
  } else {
    const { PGlite, types } = await import('@electric-sql/pglite');
    fs.mkdirSync(config.dataDir, { recursive: true });
    const parsers = { [types.NUMERIC]: (v) => (v === null ? null : Number(v)), [types.INT8]: (v) => Number(v) };
    const pglite = new PGlite(config.dataDir, { parsers });
    await pglite.waitReady;
    impl = {
      kind: 'pglite',
      query: (text, params) => pglite.query(text, params),
      exec: (sql) => pglite.exec(sql),
      close: () => pglite.close(),
      tx: (fn) => pglite.transaction((t) => fn({ query: (q, p) => t.query(q, p) })),
    };
  }

  const { rows } = await impl.query(`SELECT to_regclass('public.settings') AS t`);
  if (!rows[0].t) {
    console.log('[db] empty database → running database/schema.sql');
    await impl.exec(fs.readFileSync(config.schemaFile, 'utf8'));
  }
  // upgrades for databases created by an older schema.sql
  await impl.query('ALTER TABLE menu_items ADD COLUMN IF NOT EXISTS is_archived boolean NOT NULL DEFAULT false');
  await impl.query(`CREATE TABLE IF NOT EXISTS menu_images (
    menu_item_id int PRIMARY KEY REFERENCES menu_items(id) ON DELETE CASCADE,
    mime text NOT NULL CHECK (mime IN ('image/jpeg', 'image/png', 'image/webp')),
    data bytea NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT now())`);
  await impl.query('ALTER TABLE menu_images ADD COLUMN IF NOT EXISTS credit text');
  await impl.query('ALTER TABLE menu_images ADD COLUMN IF NOT EXISTS source_url text');
  await impl.exec(fs.readFileSync(config.upgradesFile, 'utf8')); // options, stock, offers, feedback, UPI, bill details
  console.log(`[db] connected (${impl.kind})`);
  return impl;
}

export const db = {
  close: () => impl?.close(),
  query: (t, p) => impl.query(t, p),
  tx: (fn) => impl.tx(fn),
  async one(t, p) {
    const { rows } = await impl.query(t, p);
    return rows[0] || null;
  },
  async many(t, p) {
    const { rows } = await impl.query(t, p);
    return rows;
  },
};

// Run fn inside a transaction with app.staff_id set, so the status trigger records who did it.
export function txAs(staffId, fn) {
  return db.tx(async (tx) => {
    await tx.query(`SELECT set_config('app.staff_id', $1, true)`, [staffId ? String(staffId) : '']);
    return fn(tx);
  });
}
