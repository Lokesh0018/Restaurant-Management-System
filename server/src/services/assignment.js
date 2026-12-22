// Waiter Assignment Engine: round robin per new table, inside the table's section
//  1. pool = on-shift waiters (not on break) who own the table's section;
//     if none of them is on shift → all on-shift waiters (overflow)
//  2. next = the waiter in the pool whose last table was given out longest ago
//     (never given one yet → first; tie → lowest staff id), so tables go W1 → W4 → W1 → W4 …
//  3. that waiter keeps the table for the whole visit (later orders, serving, bill, close)
//  4. waiter must acknowledge within ack_timeout_sec or the table moves to the next waiter in turn
import { db } from '../db.js';
import { emit } from '../realtime.js';
import { schedule, onJob } from '../scheduler.js';
import { getSettings, broadcastTable } from './common.js';

const MAX_AUTO_REASSIGN = 2;
const ROTATION_LOCK = 731100; // advisory lock key: one table is handed out at a time

/**
 * The rotation for a section, next waiter first. Every on-shift waiter is listed;
 * `inSection` says whether the pool was the section's owners or everybody (overflow).
 */
export async function rotationFor(q, sectionId, exclude = []) {
  const all = (await q.query('SELECT waiter_id, name, last_assigned_at FROM waiter_load')).rows
    .filter((w) => !exclude.includes(w.waiter_id));
  const owners = new Set((await q.query('SELECT staff_id FROM section_owners WHERE section_id = $1', [sectionId]))
    .rows.map((r) => r.staff_id));
  const inSection = all.filter((w) => owners.has(w.waiter_id));
  const pool = inSection.length ? inSection : all;
  const t = (d) => (d ? new Date(d).getTime() : 0);
  pool.sort((a, b) => t(a.last_assigned_at) - t(b.last_assigned_at) || a.waiter_id - b.waiter_id);
  return { order: pool, inSection: inSection.length > 0 };
}

/** Inside a transaction: the next waiter in turn for a table in this section (or null if nobody is on shift). */
export async function pickWaiter(q, sectionId, exclude = []) {
  // held until commit, so two tables opened at the same moment never get the same waiter
  await q.query('SELECT pg_advisory_xact_lock($1)', [ROTATION_LOCK]);
  const { order } = await rotationFor(q, sectionId, exclude);
  return order[0] ? { ...order[0], score: null } : null;
}

/** Inside a transaction: set the session's waiter and log the assignment. Returns assignment id. */
export async function assignInTx(q, sessionId, waiterId, reason, score = null, by = null) {
  await q.query('UPDATE table_sessions SET waiter_id = $2 WHERE id = $1', [sessionId, waiterId]);
  const { rows } = await q.query(
    `INSERT INTO waiter_assignments(table_session_id, waiter_id, reason, score, assigned_by)
     VALUES ($1,$2,$3,$4,$5) RETURNING id`, [sessionId, waiterId, reason, score, by]);
  return rows[0].id;
}

/** After commit: notify the waiter and start the acknowledge timer. */
export async function afterAssign({ assignmentId, sessionId, tableNo, waiterId, previousWaiterId, reason }) {
  const s = await getSettings();
  emit('waiter.assigned', { tableNo, sessionId, assignmentId, reason }, [`waiter:${waiterId}`]);
  if (previousWaiterId && previousWaiterId !== waiterId) {
    emit('waiter.unassigned', { tableNo, sessionId }, [`waiter:${previousWaiterId}`]);
  }
  broadcastTable(tableNo, waiterId);
  if (reason !== 'manual') await schedule('ackTimeout', { assignmentId }, s.ack_timeout_sec * 1000);
}

export async function acknowledge(assignmentId, user) {
  const a = await db.one('SELECT * FROM waiter_assignments WHERE id = $1', [assignmentId]);
  if (!a || a.waiter_id !== user.id) return false;
  await db.query('UPDATE waiter_assignments SET acknowledged_at = now() WHERE id = $1 AND acknowledged_at IS NULL', [assignmentId]);
  emit('admin.changed', {}, ['admin']);
  return true;
}

onJob('ackTimeout', async ({ assignmentId }) => {
  const a = await db.one(
    `SELECT wa.*, ts.waiter_id AS current_waiter, ts.closed_at, t.table_no, t.section_id
     FROM waiter_assignments wa JOIN table_sessions ts ON ts.id = wa.table_session_id
     JOIN restaurant_tables t ON t.id = ts.table_id WHERE wa.id = $1`, [assignmentId]);
  if (!a || a.acknowledged_at || a.timed_out_at || a.closed_at || a.current_waiter !== a.waiter_id) return;

  const result = await db.tx(async (q) => {
    await q.query('UPDATE waiter_assignments SET timed_out_at = now() WHERE id = $1', [assignmentId]);
    // stop after 2 automatic hand-overs so a table never ping-pongs between waiters; the manager decides
    const { rows } = await q.query(
      'SELECT COUNT(*)::int AS n FROM waiter_assignments WHERE table_session_id = $1 AND timed_out_at IS NOT NULL',
      [a.table_session_id]);
    if (rows[0].n > MAX_AUTO_REASSIGN) return { capped: true };
    const next = await pickWaiter(q, a.section_id, [a.waiter_id]);
    if (!next) return null;
    const id = await assignInTx(q, a.table_session_id, next.waiter_id, 'reassign_timeout', next.score);
    return { id, next };
  });

  if (!result || result.capped) {
    emit('alert', { level: 'warn', text: `Table ${a.table_no}: no waiter has acknowledged it. Please assign one manually.` }, ['admin']);
    return;
  }
  emit('alert', { level: 'warn', text: `Table ${a.table_no}: re-assigned to ${result.next.name} (no acknowledge in time)` }, ['admin']);
  await afterAssign({ assignmentId: result.id, sessionId: a.table_session_id, tableNo: a.table_no,
    waiterId: result.next.waiter_id, previousWaiterId: a.waiter_id, reason: 'reassign_timeout' });
});

/** Waiter clocked in: give them any tables that are waiting without a waiter. */
export async function assignUnassignedTables() {
  const open = await db.many(
    `SELECT ts.id, t.table_no, t.section_id FROM table_sessions ts JOIN restaurant_tables t ON t.id = ts.table_id
     WHERE ts.closed_at IS NULL AND ts.waiter_id IS NULL ORDER BY ts.opened_at`);
  for (const s of open) {
    const r = await db.tx(async (q) => {
      const w = await pickWaiter(q, s.section_id);
      if (!w) return null;
      return { id: await assignInTx(q, s.id, w.waiter_id, 'clock_in', w.score), w };
    });
    if (!r) break;
    await afterAssign({ assignmentId: r.id, sessionId: s.id, tableNo: s.table_no, waiterId: r.w.waiter_id, reason: 'clock_in' });
  }
}

/** Waiter clocked out: move their open tables to other waiters (or leave unassigned + alert). */
export async function reassignTablesOf(waiterId) {
  const open = await db.many(
    `SELECT ts.id, t.table_no, t.section_id FROM table_sessions ts JOIN restaurant_tables t ON t.id = ts.table_id
     WHERE ts.closed_at IS NULL AND ts.waiter_id = $1`, [waiterId]);
  for (const s of open) {
    const r = await db.tx(async (q) => {
      const w = await pickWaiter(q, s.section_id, [waiterId]);
      if (!w) {
        await q.query('UPDATE table_sessions SET waiter_id = NULL WHERE id = $1', [s.id]);
        return null;
      }
      return { id: await assignInTx(q, s.id, w.waiter_id, 'reassign_clockout', w.score), w };
    });
    if (r) {
      await afterAssign({ assignmentId: r.id, sessionId: s.id, tableNo: s.table_no, waiterId: r.w.waiter_id,
        previousWaiterId: waiterId, reason: 'reassign_clockout' });
    } else {
      emit('alert', { level: 'warn', text: `Table ${s.table_no} has no waiter (nobody else on shift)` }, ['admin']);
      broadcastTable(s.table_no, null);
    }
  }
}
