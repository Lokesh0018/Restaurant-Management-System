import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const here = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(here, '..', '..');
// .env lives in the project root, whatever folder the server is started from
dotenv.config({ path: path.join(ROOT, '.env') });

export const config = {
  port: Number(process.env.PORT || 4000),
  // Public base URL printed inside the QR codes, e.g. https://order.myrestaurant.in
  publicUrl: process.env.PUBLIC_URL || `http://localhost:${process.env.PORT || 4000}`,
  // PostgreSQL connection. When empty, an embedded PostgreSQL (PGlite) in server/.data is used.
  databaseUrl: process.env.DATABASE_URL || '',
  // Redis connection. When empty, events and timers run in-process (fine for one server).
  redisUrl: process.env.REDIS_URL || '',
  // Demo mode: staff get the easy demo PINs (9999, 1111, 2001…) and the home page shows them.
  // Off by default in production, where every new staff member gets a random PIN instead.
  demoMode: process.env.DEMO_MODE ? process.env.DEMO_MODE === 'true' : process.env.NODE_ENV !== 'production',
  // Behind a reverse proxy (Caddy / nginx) set TRUST_PROXY=1 so the real visitor IP is used for login limits.
  trustProxy: process.env.TRUST_PROXY ? Number(process.env.TRUST_PROXY) || process.env.TRUST_PROXY : false,
  jwtSecret: process.env.JWT_SECRET || 'dev-only-change-me',
  qrSecret: process.env.QR_SECRET || 'dev-only-qr-secret-change-me',
  schemaFile: path.join(ROOT, 'database', 'schema.sql'),
  upgradesFile: path.join(ROOT, 'database', 'upgrades.sql'),
  dataDir: path.join(ROOT, 'server', '.data', 'pglite'),
  webDist: path.join(ROOT, 'web', 'dist'),
};

if (process.env.NODE_ENV === 'production' &&
    (config.jwtSecret.startsWith('dev-only') || config.qrSecret.startsWith('dev-only'))) {
  console.error('Set JWT_SECRET and QR_SECRET in .env before running in production.');
  process.exit(1);
}
