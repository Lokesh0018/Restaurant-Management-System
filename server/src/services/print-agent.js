// Print agent: a small program on a Windows PC in the restaurant (server/print-agent/EuphoriaPrintAgent.ps1) that
// fetches print jobs from this server and sends them to the kitchen (KOT) network printer and to the bill printer
// plugged into that PC. The online server cannot reach the restaurant's network; the agent calls out to it instead,
// so it works behind any router with no setup. Jobs are ESC/POS bytes, queued in print_jobs.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { db } from '../db.js';
import { ROOT } from '../config.js';
import { HttpError, getSettings } from './common.js';
import { emit } from '../realtime.js';
import { ascii, escpos, paperCols, isLanAddress, payQrBitmap } from './receipt.js';
import { billHtml } from '../../../web/src/billHtml.js'; // the same bill page the browser prints

const ONLINE_MS = 45000; // the agent asks at least every ~25 s
const JOB_TTL_S = 120; // a slip the agent did not pick up within 2 minutes is dropped, never printed late
const HOLD_MS = 25000; // how long a poll waits for a job before answering "nothing"
const bell = new EventEmitter();
bell.setMaxListeners(100);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const hash = (key) => crypto.createHash('sha256').update(String(key)).digest('hex');

/** Tables and settings columns this feature needs (run once at start, safe to repeat). */
export async function ensurePrintTables() {
  await db.query(`CREATE TABLE IF NOT EXISTS print_jobs (
    id bigint NOT NULL AUTO_INCREMENT PRIMARY KEY,
    target enum('kitchen','bill') NOT NULL,
    dest varchar(160) NOT NULL DEFAULT '',
    label varchar(120) NOT NULL DEFAULT '',
    data mediumblob NOT NULL,
    status enum('pending','sent','done','failed','expired') NOT NULL DEFAULT 'pending',
    error varchar(300) NULL,
    created_by int NULL,
    created_at datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    taken_at datetime(3) NULL,
    done_at datetime(3) NULL,
    KEY print_jobs_status (status, id)
  )`);
  await db.query(`CREATE TABLE IF NOT EXISTS print_agent (
    id tinyint NOT NULL PRIMARY KEY,
    key_hash char(64) NULL,
    seen_at datetime(3) NULL,
    info text NULL
  )`);
  await db.query('INSERT IGNORE INTO print_agent (id) VALUES (1)');
  const { rows } = await db.query(
    "SELECT COUNT(*) AS n FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'settings' AND column_name = 'bill_printer'");
  if (!rows[0].n) {
    await db.query(`ALTER TABLE settings ADD COLUMN bill_printer varchar(120) NULL AFTER printer_auto,
      ADD COLUMN bill_paper int NOT NULL DEFAULT 80 AFTER bill_printer`);
  }
  // how bills reach the wired printer: 'driver' (its Windows driver, any printer) or 'raw' (ESC/POS straight to a thermal printer)
  const { rows: hasMode } = await db.query(
    "SELECT COUNT(*) AS n FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'settings' AND column_name = 'bill_mode'");
  if (!hasMode[0].n) await db.query("ALTER TABLE settings ADD COLUMN bill_mode varchar(10) NOT NULL DEFAULT 'driver' AFTER bill_paper");
  const { rows: hasFormat } = await db.query(
    "SELECT COUNT(*) AS n FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'print_jobs' AND column_name = 'format'");
  if (!hasFormat[0].n) await db.query("ALTER TABLE print_jobs ADD COLUMN format varchar(10) NOT NULL DEFAULT 'escpos' AFTER dest");
  // keep the table small: finished jobs older than a week go
  await db.query("DELETE FROM print_jobs WHERE created_at < UTC_TIMESTAMP(3) - INTERVAL 7 DAY");
}

// ---------------------------------------------------------------- agent state
async function agentRow() {
  return db.one('SELECT key_hash, seen_at, info FROM print_agent WHERE id = 1');
}

/** Online, last seen, and what the agent reported (PC name, its printers, its default printer). */
export async function agentStatus() {
  const a = await agentRow();
  let info = {};
  try { info = a?.info ? JSON.parse(a.info) : {}; } catch { info = {}; }
  const seen = a?.seen_at ? new Date(a.seen_at) : null;
  return { hasKey: !!a?.key_hash, online: !!seen && Date.now() - seen.getTime() < ONLINE_MS, seenAt: seen, ...info };
}

/** A new agent key (the old agent stops working) and the agent script with it and this server's address filled in. */
export async function newAgentScript(serverUrl) {
  const key = crypto.randomBytes(24).toString('base64url');
  await db.query('UPDATE print_agent SET key_hash = $1, seen_at = NULL WHERE id = 1', [hash(key)]);
  const tpl = fs.readFileSync(path.join(ROOT, 'server', 'print-agent', 'EuphoriaPrintAgent.ps1'), 'utf8');
  return tpl.replace('__SERVER__', serverUrl.replace(/\/+$/, '')).replace('__KEY__', key);
}

/** Express middleware for the agent's own requests: Authorization: Bearer <key>. */
export async function requireAgent(req, res, next) {
  try {
    const key = /^Bearer (.+)$/.exec(req.get('authorization') || '')?.[1];
    const a = await agentRow();
    const ok = key && a?.key_hash && crypto.timingSafeEqual(Buffer.from(hash(key)), Buffer.from(a.key_hash));
    if (!ok) return res.status(401).json({ error: 'This print agent was replaced or removed. Download it again from Admin > Settings > Printers.' });
    next();
  } catch (e) { next(e); }
}

/** The agent asks for work: record that it is alive, then answer with jobs as soon as there are some (or after ~25 s). */
export async function agentPoll(req) {
  const b = req.body || {};
  const info = {
    computer: String(b.computer || '').slice(0, 60),
    version: String(b.version || '').slice(0, 20),
    printers: (Array.isArray(b.printers) ? b.printers : []).map((p) => String(p).slice(0, 120)).slice(0, 40),
    defaultPrinter: b.defaultPrinter ? String(b.defaultPrinter).slice(0, 120) : null,
    // driver, port and offline flag of each printer (agent 1.1+), to help pick the right one in Settings
    details: (Array.isArray(b.details) ? b.details : []).slice(0, 40).map((d) => ({
      name: String(d?.name || '').slice(0, 120), driver: String(d?.driver || '').slice(0, 120),
      port: String(d?.port || '').slice(0, 60), offline: !!d?.offline,
    })),
  };
  await db.query('UPDATE print_agent SET seen_at = UTC_TIMESTAMP(3), info = $1 WHERE id = 1', [JSON.stringify(info)]);
  await db.query(`UPDATE print_jobs SET status = 'expired', error = 'The print agent did not pick it up in time'
    WHERE status = 'pending' AND created_at < UTC_TIMESTAMP(3) - INTERVAL ${JOB_TTL_S} SECOND`);
  let gone = false;
  req.on('close', () => { gone = true; });
  const until = Date.now() + Math.min(HOLD_MS, Math.max(0, Number(b.wait ?? HOLD_MS)));
  for (;;) {
    const pending = await db.many("SELECT id, target, dest, format, label, data FROM print_jobs WHERE status = 'pending' ORDER BY id LIMIT 5");
    const jobs = [];
    for (const j of pending) {
      // claim each job, so a second agent (or a retried poll) never prints it twice
      const { rowCount } = await db.query("UPDATE print_jobs SET status = 'sent', taken_at = UTC_TIMESTAMP(3) WHERE id = $1 AND status = 'pending'", [j.id]);
      if (rowCount) jobs.push({ id: j.id, target: j.target, dest: j.dest, format: j.format, label: j.label, data: Buffer.from(j.data).toString('base64') });
    }
    if (jobs.length || gone || Date.now() >= until) return { jobs };
    // wake at once for a job queued in this process, and check again every 2 s for one queued in another
    await new Promise((resolve) => {
      const t = setTimeout(done, 2000);
      function done() { clearTimeout(t); bell.off('job', done); resolve(); }
      bell.once('job', done);
    });
    if (gone) return { jobs: [] };
  }
}

/** The agent reports how a job went. */
export async function agentResult(id, body) {
  const ok = !!body?.ok;
  const error = ok ? null : String(body?.error || 'The printer did not print it').slice(0, 300);
  const job = await db.one("SELECT id, target, label FROM print_jobs WHERE id = $1 AND status = 'sent'", [Number(id)]);
  if (!job) return { ok: true };
  await db.query('UPDATE print_jobs SET status = $1, error = $2, done_at = UTC_TIMESTAMP(3) WHERE id = $3', [ok ? 'done' : 'failed', error, job.id]);
  if (!ok) emit('alert', { level: 'warn', text: `${job.label} not printed: ${error}` }, ['admin']);
  return { ok: true };
}

// ---------------------------------------------------------------- queueing jobs
function offline(msg) {
  const e = new HttpError(409, msg);
  e.code = 'PRINT_OFFLINE';
  return e;
}

/** Queue ESC/POS bytes for a printer. Throws 409 PRINT_OFFLINE when no agent is running, so the page can use the print window. */
export async function queueJob({ target, dest = '', format = 'escpos', label, bytes, by = null }) {
  const st = await agentStatus();
  if (!st.online) throw offline(st.hasKey
    ? 'The print agent on the restaurant PC is not running.'
    : 'No print agent is set up yet (Admin > Settings > Printers).');
  const { insertId } = await db.query('INSERT INTO print_jobs (target, dest, format, label, data, created_by) VALUES ($1, $2, $3, $4, $5, $6)',
    [target, dest, format, String(label).slice(0, 120), bytes, by]);
  bell.emit('job');
  return insertId;
}

/** Wait up to `ms` for the agent to print a job: { status: 'done' | 'failed' | 'queued', error }. */
export async function waitForJob(id, ms = 9000) {
  const until = Date.now() + ms;
  for (;;) {
    const j = await db.one('SELECT status, error FROM print_jobs WHERE id = $1', [id]);
    if (!j) return { status: 'failed', error: 'The print job disappeared' };
    if (['done', 'failed', 'expired'].includes(j.status)) return { status: j.status === 'done' ? 'done' : 'failed', error: j.error };
    if (Date.now() >= until) return { status: 'queued' };
    await sleep(400);
  }
}

/** Where the kitchen printer is, from Settings; 409 when no IP address is set. */
export function kitchenDest(st, host = st.printer_host, port = st.printer_port) {
  const h = String(host || '').trim();
  if (!h) throw offline('No kitchen printer IP address is set (Admin > Settings > Printers).');
  if (!isLanAddress(h)) throw new HttpError(400, 'The kitchen printer IP must be a local network address, e.g. 192.168.1.23');
  const p = Number(port || 9100);
  if (!Number.isInteger(p) || p < 1 || p > 65535) throw new HttpError(400, 'Printer port is a number from 1 to 65535 (usually 9100)');
  return `${h}:${p}`;
}

// ---------------------------------------------------------------- kitchen slip
const clip = (s, n) => String(s ?? '').trim().slice(0, n);

/** Check and tidy a kitchen slip sent by the page: { place, who, ref, lines: [{ qty, name, sub }], by }. */
export function cleanSlip(b = {}) {
  const lines = (Array.isArray(b.lines) ? b.lines : []).slice(0, 200).map((l) => ({
    qty: Math.max(1, Math.min(999, Math.round(Number(l?.qty) || 1))),
    name: clip(l?.name, 120),
    sub: clip(l?.sub, 200),
  })).filter((l) => l.name);
  if (!lines.length) throw new HttpError(400, 'The kitchen slip has no dishes');
  const place = clip(b.place, 40);
  if (!place) throw new HttpError(400, 'The kitchen slip needs a table or parcel');
  return { place, who: clip(b.who, 80), ref: clip(b.ref, 80), by: clip(b.by, 40), lines };
}

/** Receipt rows for a kitchen slip: table or parcel in large type, then each dish with its quantity, no prices. */
export function kitchenRows(s, cols, timeZone = 'Asia/Kolkata') {
  const rows = [];
  const text = (t, o = {}) => rows.push({ kind: 'text', s: ascii(t), ...o });
  const half = Math.floor(cols / 2);
  const wrapTo = (t, n) => {
    const out = []; let line = '';
    for (const w of ascii(t).split(/\s+/).filter(Boolean)) {
      if (!line) line = w.slice(0, n);
      else if (line.length + 1 + w.length <= n) line += ' ' + w;
      else { out.push(line); line = w.slice(0, n); }
    }
    if (line) out.push(line);
    return out;
  };
  const when = new Intl.DateTimeFormat('en-IN', { timeZone, day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: true }).format(new Date());
  text('KITCHEN', { bold: true, center: true });
  for (const l of wrapTo(s.place, half)) text(l, { size: 'title', bold: true, center: true });
  if (s.who) for (const l of wrapTo(s.who, cols)) text(l, { center: true });
  rows.push({ kind: 'rule' });
  const right = ascii(when);
  const left = ascii(s.ref).slice(0, Math.max(0, cols - right.length - 1));
  text(left.padEnd(cols - right.length) + right);
  rows.push({ kind: 'rule' });
  for (const l of s.lines) {
    const q = `${l.qty}x `;
    const name = wrapTo(l.name, half - q.length);
    text(q + (name[0] || ''), { size: 'big', bold: true });
    for (const more of name.slice(1)) text(' '.repeat(q.length) + more, { size: 'big', bold: true });
    if (l.sub) for (const sl of wrapTo(l.sub, cols - 4)) text('    ' + sl);
    rows.push({ kind: 'gap' });
  }
  rows.push({ kind: 'rule' });
  const qty = s.lines.reduce((n, l) => n + l.qty, 0);
  text(`${s.lines.length} dish${s.lines.length === 1 ? '' : 'es'} - ${qty} item${qty === 1 ? '' : 's'}${s.by ? ` - ${s.by}` : ''}`, { center: true });
  return rows;
}

/** ESC/POS bytes of a kitchen slip for the kitchen printer's paper. */
export async function kitchenSlipBytes(slip) {
  const st = await getSettings();
  const cols = paperCols(st.printer_paper);
  return escpos(kitchenRows(slip, cols, st.timezone || 'Asia/Kolkata'), cols);
}

// ---------------------------------------------------------------- bills for the wired printer
// The logo and pay QR, inlined into the bill page so the agent needs nothing else to draw it.
let images = null;
function billImages() {
  if (!images) {
    const file = (name) => fs.readFileSync(path.join(ROOT, 'web', 'src', 'assets', name)).toString('base64');
    images = { logoSrc: `data:image/webp;base64,${file('bill-logo.webp')}`, qrSrc: `data:image/png;base64,${file('pay-qr.png')}` };
  }
  return images;
}
const agentAtLeast = (v, want) => {
  const [a, b] = String(v || '0').split('.').map(Number);
  const [x, y] = want.split('.').map(Number);
  return a > x || (a === x && (b || 0) >= y);
};

/**
 * A bill job for the wired printer, in the way Settings asks:
 * - 'raw': ESC/POS bytes (thermal printers that take them);
 * - 'driver': the same bill page the browser prints (format 'html', agent 1.2+ turns it into a picture with Edge and
 *   prints it through the printer's Windows driver), with the receipt rows as a fallback if that fails;
 *   agent 1.1 gets just the rows to draw (format 'layout'), agent 1.0 ESC/POS.
 * `r` is the receipt data (none for a test slip: then a sample bill is printed).
 */
export async function billJob(rows, cols, st, r = null) {
  const agent = await agentStatus();
  if (st.bill_mode === 'raw' || !agentAtLeast(agent.version, '1.1')) return { format: 'escpos', bytes: escpos(rows, cols) };
  const qr = rows.some((x) => x.kind === 'image') ? payQrBitmap(cols) : null;
  const layout = {
    cols,
    rows: rows.map((x) => (x.kind === 'image' ? { kind: 'image' } : x)),
    image: qr ? { width: qr.width, height: qr.height, data: qr.data.toString('base64') } : null,
  };
  if (!agentAtLeast(agent.version, '1.2')) return { format: 'layout', bytes: Buffer.from(JSON.stringify(layout), 'utf8') };
  const html = billHtml(r || sampleBill(st), { cur: st.currency || '₹', ...billImages() });
  return { format: 'html', bytes: Buffer.from(JSON.stringify({ html, layout }), 'utf8') };
}

/** A made-up bill for the test slip, with the restaurant's real details. */
function sampleBill(st) {
  return {
    restaurant: { name: st.restaurant_name, tagline: st.tagline, address: st.address, phone: st.phone, gstin: st.gstin, fssai: st.fssai },
    billNo: 0, place: 'Test print', issuedAt: new Date().toLocaleString('en-IN', { timeZone: st.timezone || 'Asia/Kolkata' }),
    lines: [{ name: 'Sample dish', qty: 2, rate: 100, amount: 200 }, { name: 'Another dish', qty: 1, rate: 150, amount: 150 }],
    subtotal: 350, offerDiscount: 0, extraDiscount: 0, taxPercent: Number(st.tax_percent) || 5, taxable: null,
    tax: Math.round(350 * (Number(st.tax_percent) || 5)) / 100, total: Math.round(350 * (1 + (Number(st.tax_percent) || 5) / 100)),
  };
}
