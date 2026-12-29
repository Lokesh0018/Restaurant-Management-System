// Database adapter for MySQL 8 (mysql2). Exposes a tiny API: query(text, params), tx(fn), exec(sql).
//
// Queries in this code base use numbered placeholders ($1, $2 …). They are turned into mysql2 "?"
// placeholders here, so a number may be used more than once and an array value expands to a list,
// e.g. "id IN ($1)" with [1, 2, 3] becomes "id IN (1, 2, 3)". Pass JSON column values as JSON strings.
//
// Every query result is { rows, rowCount, insertId }: rows for SELECT, rowCount = rows changed or found.
// All times are stored in UTC (the session time zone is set to +00:00 on every connection).
import fs from 'node:fs';
import mysql from 'mysql2/promise';
import { config } from './config.js';

let pool;

/** "$1 … $n" → "?" with the parameter list rebuilt in order of use. */
function toMysql(text, params = []) {
  const values = [];
  const sql = text.replace(/\$(\d+)/g, (_, n) => {
    const v = params[Number(n) - 1];
    if (Array.isArray(v)) {
      if (!v.length) return 'NULL'; // "x IN (NULL)" matches nothing
      values.push(...v);
      return v.map(() => '?').join(', ');
    }
    values.push(v === undefined ? null : v);
    return '?';
  });
  return [sql, values];
}

function wrapResult(r) {
  if (Array.isArray(r)) return { rows: r, rowCount: r.length };
  return { rows: [], rowCount: r.affectedRows, insertId: r.insertId };
}

// The status trigger signals SQLSTATE 45000 for an invalid status change: report it as a check violation.
function mapError(e) {
  if (e && e.sqlState === '45000') e.code = '23514';
  return e;
}

async function run(conn, text, params) {
  const [sql, values] = toMysql(text, params);
  try {
    const [r] = await conn.query(sql, values);
    return wrapResult(r);
  } catch (e) {
    throw mapError(e);
  }
}

// TINYINT(1) columns come back as true / false (as they did with PostgreSQL booleans).
function typeCast(field, next) {
  if (field.type === 'TINY' && field.length === 1) {
    const v = field.string();
    return v === null ? null : v === '1';
  }
  return next();
}

export async function initDb() {
  if (!config.databaseUrl) {
    throw new Error('Set DATABASE_URL in .env, e.g. mysql://root:password@localhost:3306/restaurant');
  }
  const url = new URL(config.databaseUrl);
  const database = decodeURIComponent(url.pathname.replace(/^\//, '')) || 'restaurant';
  const base = {
    host: url.hostname, port: Number(url.port || 3306),
    user: decodeURIComponent(url.username), password: decodeURIComponent(url.password),
    charset: 'utf8mb4', timezone: 'Z', decimalNumbers: true, supportBigNumbers: true, typeCast,
  };

  // create the database on first run
  // (MariaDB, used by many hosts, has no utf8mb4_0900_ai_ci; a hosted database already exists and
  // its user may not be allowed to create databases, so neither failure stops the start)
  const admin = await mysql.createConnection(base);
  const dbName = database.replace(/`/g, '');
  try {
    await admin.query(`CREATE DATABASE IF NOT EXISTS \`${dbName}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci`);
  } catch {
    try { await admin.query(`CREATE DATABASE IF NOT EXISTS \`${dbName}\` CHARACTER SET utf8mb4`); }
    catch (e) { console.warn(`[db] could not create database "${dbName}" (${e.code}); using it as it is`); }
  }
  await admin.end();

  pool = mysql.createPool({ ...base, database, connectionLimit: 10, multipleStatements: true, dateStrings: false });
  pool.pool.on('connection', (c) => c.query("SET time_zone = '+00:00'"));

  const { rows } = await db.query(
    "SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = 'settings'");
  if (!rows[0].n) {
    console.log('[db] empty database → running database/schema.sql');
    await pool.query(fs.readFileSync(config.schemaFile, 'utf8'));
  }
  // databases made before email login: add staff.email, rename pin_hash → password_hash
  const { rows: hasEmail } = await db.query(
    "SELECT COUNT(*) AS n FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'staff' AND column_name = 'email'");
  if (!hasEmail[0].n) {
    console.log('[db] upgrading staff table for email + password login');
    await pool.query('ALTER TABLE staff ADD COLUMN email varchar(190) UNIQUE AFTER name, RENAME COLUMN pin_hash TO password_hash');
  }
  // databases made before the tagline setting
  const { rows: hasTag } = await db.query(
    "SELECT COUNT(*) AS n FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'settings' AND column_name = 'tagline'");
  if (!hasTag[0].n) {
    await pool.query("ALTER TABLE settings ADD COLUMN tagline varchar(150) DEFAULT 'Multicuisine Restaurant · Indian · Chinese · Tandoori · Biryani' AFTER currency");
    await pool.query("UPDATE settings SET tagline = 'Multicuisine Restaurant · Indian · Chinese · Tandoori · Biryani' WHERE id = 1");
  }
  // databases made before the Google review link setting
  const { rows: hasGoogle } = await db.query(
    "SELECT COUNT(*) AS n FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'settings' AND column_name = 'google_review_url'");
  if (!hasGoogle[0].n) await pool.query('ALTER TABLE settings ADD COLUMN google_review_url varchar(300) AFTER upi_name');
  // databases made before the bill printer setting (network KOT printer on the restaurant's LAN)
  const { rows: hasPrinter } = await db.query(
    "SELECT COUNT(*) AS n FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'settings' AND column_name = 'printer_host'");
  if (!hasPrinter[0].n) {
    await pool.query(`ALTER TABLE settings ADD COLUMN printer_host varchar(40) AFTER google_review_url,
      ADD COLUMN printer_port int NOT NULL DEFAULT 9100 AFTER printer_host,
      ADD COLUMN printer_paper int NOT NULL DEFAULT 80 AFTER printer_port,
      ADD COLUMN printer_auto boolean NOT NULL DEFAULT false AFTER printer_paper`);
  }
  // databases made before waiters accepted tables themselves: allow the 'claim' assignment reason
  const { rows: reasonCol } = await db.query(
    "SELECT COLUMN_TYPE AS t FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'waiter_assignments' AND column_name = 'reason'");
  if (reasonCol[0] && !String(reasonCol[0].t).includes("'claim'")) {
    await pool.query("ALTER TABLE waiter_assignments MODIFY reason enum('claim','auto','manual','reassign_timeout','reassign_clockout','clock_in') NOT NULL");
  }
  // parcels (takeaway): one hidden "parcel" table holds any number of open parcel visits, each with a parcel no. and the
  // customer's name / phone. open_flag ignores parcels, so many can be open at once.
  const { rows: hasParcel } = await db.query(
    "SELECT COUNT(*) AS n FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'table_sessions' AND column_name = 'kind'");
  if (!hasParcel[0].n) {
    console.log('[db] adding parcels (takeaway orders)');
    await pool.query("ALTER TABLE restaurant_tables ADD COLUMN kind enum('dine','parcel') NOT NULL DEFAULT 'dine'");
    await pool.query(`ALTER TABLE table_sessions ADD COLUMN kind enum('dine','parcel') NOT NULL DEFAULT 'dine' AFTER table_id,
      ADD COLUMN parcel_no int NULL AFTER kind, ADD COLUMN customer_name varchar(80) NULL AFTER parcel_no,
      ADD COLUMN customer_phone varchar(20) NULL AFTER customer_name`);
    await pool.query(`ALTER TABLE table_sessions MODIFY COLUMN open_flag tinyint
      GENERATED ALWAYS AS (IF(closed_at IS NULL AND kind = 'dine', 1, NULL)) STORED`);
  }
  // dishes: GST on or off per dish (the bill charges GST only on dishes with it on)
  const { rows: hasGst } = await db.query(
    "SELECT COUNT(*) AS n FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'menu_items' AND column_name = 'gst_applicable'");
  if (!hasGst[0].n) {
    console.log('[db] adding GST on/off per dish');
    await pool.query('ALTER TABLE menu_items ADD COLUMN gst_applicable boolean NOT NULL DEFAULT true AFTER is_veg');
  }
  const { rows: hasTaxable } = await db.query(
    "SELECT COUNT(*) AS n FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'bills' AND column_name = 'taxable'");
  if (!hasTaxable[0].n) {
    await pool.query('ALTER TABLE bills ADD COLUMN taxable decimal(10,2) NULL AFTER tax');
  }
  // bills: the manager's own discount (percent or amount) next to the running offer
  const { rows: hasExtra } = await db.query(
    "SELECT COUNT(*) AS n FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'bills' AND column_name = 'extra_discount'");
  if (!hasExtra[0].n) {
    console.log('[db] adding manual bill discounts');
    await pool.query(`ALTER TABLE bills ADD COLUMN offer_discount decimal(10,2) NOT NULL DEFAULT 0 AFTER offer_text,
      ADD COLUMN extra_discount decimal(10,2) NOT NULL DEFAULT 0 AFTER offer_discount,
      ADD COLUMN extra_kind varchar(10) NULL AFTER extra_discount,
      ADD COLUMN extra_value decimal(10,2) NULL AFTER extra_kind,
      ADD COLUMN extra_note varchar(60) NULL AFTER extra_value`);
    await pool.query('UPDATE bills SET offer_discount = discount');
  }
  // once per database: take the demo options (spice level, half / full, extras) off every dish; the admin adds
  // back any a dish needs from Menu. Past orders keep what guests picked (order_items.options is not touched).
  const { rows: hasOptReset } = await db.query(
    "SELECT COUNT(*) AS n FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'settings' AND column_name = 'options_reset_at'");
  if (!hasOptReset[0].n) {
    await pool.query('ALTER TABLE settings ADD COLUMN options_reset_at datetime NULL');
    const { rows: cleared } = await db.query("UPDATE menu_items SET options = JSON_ARRAY() WHERE JSON_LENGTH(options) > 0");
    await pool.query('UPDATE settings SET options_reset_at = UTC_TIMESTAMP() WHERE id = 1');
    console.log(`[db] removed dish options from ${cleared?.affectedRows ?? 'all'} dishes`);
  }
  // once per database (24 Dec 2026, asked by the owner): clear the bills only, so sales amounts start from zero and
  // bill numbers restart at 1. Orders, sessions, feedback, the menu and everything else stay.
  const { rows: hasBillsReset } = await db.query(
    "SELECT COUNT(*) AS n FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'settings' AND column_name = 'bills_reset_at'");
  if (!hasBillsReset[0].n) {
    const conn = await pool.getConnection();
    try {
      await conn.query('SET FOREIGN_KEY_CHECKS = 0');
      await conn.query('TRUNCATE TABLE bills'); // also resets bill_no to 1
    } finally {
      await conn.query('SET FOREIGN_KEY_CHECKS = 1').catch(() => {});
      conn.release();
    }
    await pool.query('ALTER TABLE settings ADD COLUMN bills_reset_at datetime NULL');
    await pool.query('UPDATE settings SET bills_reset_at = UTC_TIMESTAMP() WHERE id = 1');
    console.log('[db] bills cleared: sales start from zero; bill numbers restart at 1');
  }
  // once per database (25 Dec 2026, handover to the client): clear every bill and the orders behind them, so the
  // Bills page and every money figure in Reports and the dashboard start from zero, and bill and parcel numbers
  // restart at 1. The menu (and its prices), settings, staff, tables, QR codes, offers, feedback and shifts stay.
  const { rows: hasHandover } = await db.query(
    "SELECT COUNT(*) AS n FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'settings' AND column_name = 'handover_reset_at'");
  if (!hasHandover[0].n) {
    const conn = await pool.getConnection();
    try {
      await conn.query('SET FOREIGN_KEY_CHECKS = 0');
      for (const t of ['bills', 'order_status_history', 'order_items', 'orders', 'waiter_assignments', 'table_sessions']) {
        await conn.query(`TRUNCATE TABLE ${t}`);
      }
    } finally {
      await conn.query('SET FOREIGN_KEY_CHECKS = 1').catch(() => {});
      conn.release();
    }
    await pool.query('ALTER TABLE settings ADD COLUMN handover_reset_at datetime NULL');
    await pool.query('UPDATE settings SET handover_reset_at = UTC_TIMESTAMP() WHERE id = 1');
    console.log('[db] handover: bills and orders cleared; sales start from zero; bill numbers restart at 1');
  }
  // super admin: the SUPER_ADMIN role, remote sign-out and the activity log
  const { rows: roleCol } = await db.query(
    "SELECT column_type AS t FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'staff' AND column_name = 'role'");
  if (!String(roleCol[0]?.t || '').includes('SUPER_ADMIN')) {
    await pool.query("ALTER TABLE staff MODIFY role enum('SUPER_ADMIN','ADMIN','MANAGER','CHEF','EXPO','WAITER','CASHIER') NOT NULL");
    console.log('[db] staff: SUPER_ADMIN role added');
  }
  const { rows: hasTokensAfter } = await db.query(
    "SELECT COUNT(*) AS n FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'staff' AND column_name = 'tokens_after'");
  if (!hasTokensAfter[0].n) await pool.query('ALTER TABLE staff ADD COLUMN tokens_after datetime NULL AFTER is_active');
  // a bill paid partly by cash, partly by UPI or card: [{ method, amount, ref }]; payment_method is then 'split'
  const { rows: hasSplit } = await db.query(
    "SELECT COUNT(*) AS n FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'bills' AND column_name = 'payment_split'");
  if (!hasSplit[0].n) {
    await pool.query('ALTER TABLE bills ADD COLUMN payment_split text NULL AFTER payment_ref');
    console.log('[db] bills: payment_split added');
  }
  await pool.query(`CREATE TABLE IF NOT EXISTS activity_log (
    id bigint AUTO_INCREMENT PRIMARY KEY, at datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6), staff_id int NULL,
    email varchar(190), action varchar(40) NOT NULL, detail varchar(300), method varchar(8), path varchar(200), status smallint,
    ip varchar(64), INDEX (at), INDEX (staff_id), INDEX (action))`);
  await pool.query(`CREATE TABLE IF NOT EXISTS expenses (
    id int AUTO_INCREMENT PRIMARY KEY, spent_on date NOT NULL, category varchar(30) NOT NULL, amount decimal(12,2) NOT NULL,
    method varchar(10) NOT NULL DEFAULT 'cash', paid_to varchar(100), note varchar(300),
    created_by int NULL, updated_by int NULL,
    created_at datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6), updated_at datetime(6) NULL ON UPDATE CURRENT_TIMESTAMP(6),
    INDEX (spent_on), INDEX (category))`);
  // who paid it (the owner, a manager…), as typed; added after the table first shipped
  const { rows: hasPaidBy } = await db.query(
    "SELECT COUNT(*) AS n FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'expenses' AND column_name = 'paid_by'");
  if (!hasPaidBy[0].n) await pool.query('ALTER TABLE expenses ADD COLUMN paid_by varchar(100) NULL AFTER method');
  console.log(`[db] connected (mysql ${url.hostname}:${base.port}/${database})`);
}

export const db = {
  close: () => pool?.end(),
  query: (t, p) => run(pool, t, p),
  async tx(fn) {
    const conn = await pool.getConnection();
    try {
      await conn.query('SET @app_staff_id = NULL');
      await conn.beginTransaction();
      const out = await fn({ query: (t, p) => run(conn, t, p) });
      await conn.commit();
      return out;
    } catch (e) {
      await conn.rollback().catch(() => {});
      throw e;
    } finally {
      conn.release();
    }
  },
  async one(t, p) {
    const { rows } = await db.query(t, p);
    return rows[0] || null;
  },
  async many(t, p) {
    const { rows } = await db.query(t, p);
    return rows;
  },
};

// Run fn inside a transaction with @app_staff_id set, so the status trigger records who did it.
export function txAs(staffId, fn) {
  return db.tx(async (tx) => {
    await tx.query('SET @app_staff_id = $1', [staffId ? String(staffId) : null]);
    return fn(tx);
  });
}
