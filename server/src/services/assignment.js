// Waiter assignment: first to accept serves the table
//  1. a new table starts with no waiter and shows up for every waiter on shift ("Accept a table")
//  2. the first waiter to tap Accept claims it; everyone else sees it disappear (a late tap gets "already taken")
//  3. that waiter keeps the table for the whole visit: later orders, serving, bill, close and the guests' feedback
//  4. only a manager can move a table to another waiter (or clock a waiter out, which puts their tables back up for grabs)
import { db } from '../db.js';
import { emit } from '../realtime.js';
import { HttpError, sessionById, broadcastTable } from './common.js';

/** Inside a transaction: set the session's waiter and log the assignment. Returns assignment id. */
export async function assignInTx(q, sessionId, waiterId, reason, score = null, by = null) {
  await q.query('UPDATE table_sessions SET waiter_id = $2 WHERE id = $1', [sessionId, waiterId]);
  const { insertId } = await q.query(
    `INSERT INTO waiter_assignments(table_session_id, waiter_id, reason, score, assigned_by, acknowledged_at)
     VALUES ($1,$2,$3,$4,$5, now())`, [sessionId, waiterId, reason, score, by]);
  return insertId;
}

/** After commit: tell the new waiter, the old waiter and every other waiter (the table left the "accept" list). */
export async function afterAssign({ assignmentId, sessionId, tableNo, waiterId, previousWaiterId, reason }) {
  emit('waiter.assigned', { tableNo, sessionId, assignmentId, reason }, [`waiter:${waiterId}`]);
  if (previousWaiterId && previousWaiterId !== waiterId) {
    emit('waiter.unassigned', { tableNo, sessionId }, [`waiter:${previousWaiterId}`]);
  }
  emit('table.claimed', { tableNo, sessionId }, ['waiters']);
  broadcastTable(tableNo, waiterId);
}

/** A table with no waiter yet: every waiter on shift is asked to accept it. */
export function announceWaiting(tableNo, sessionId) {
  emit('table.waiting', { tableNo, sessionId }, ['waiters']);
}

/** Waiter taps "Accept": the first one wins, atomically. */
export async function claimTable(sessionId, user) {
  const s = await sessionById(sessionId);
  if (!s || s.closed_at) throw new HttpError(404, 'This table is already closed');
  if (s.waiter_id === user.id) return s;
  const onShift = await db.one(
    'SELECT 1 AS ok FROM shifts WHERE staff_id = $1 AND clock_out_at IS NULL AND NOT on_break', [user.id]);
  if (!onShift) throw new HttpError(409, 'Clock in to accept tables');

  const id = await db.tx(async (q) => {
    // only succeeds while nobody has the table, so two waiters tapping at once can't both get it
    const r = await q.query(
      'UPDATE table_sessions SET waiter_id = $2 WHERE id = $1 AND waiter_id IS NULL AND closed_at IS NULL', [sessionId, user.id]);
    if (!r.rowCount) return null;
    return assignInTx(q, sessionId, user.id, 'claim');
  });
  if (!id) {
    const now = await sessionById(sessionId);
    throw new HttpError(409, now?.waiter_name
      ? `Table ${s.table_no} was already accepted by ${now.waiter_name}`
      : `Table ${s.table_no} is no longer open`);
  }
  await afterAssign({ assignmentId: id, sessionId, tableNo: s.table_no, waiterId: user.id, reason: 'claim' });
  emit('admin.changed', {}, ['admin']);
  return sessionById(sessionId);
}

/** Waiter clocked out by a manager: their open tables go back to the "accept" list for the other waiters. */
export async function releaseTablesOf(waiterId) {
  const open = await db.many(
    `SELECT ts.id, t.table_no FROM table_sessions ts JOIN restaurant_tables t ON t.id = ts.table_id
     WHERE ts.closed_at IS NULL AND ts.waiter_id = $1`, [waiterId]);
  for (const s of open) {
    await db.query('UPDATE table_sessions SET waiter_id = NULL WHERE id = $1 AND waiter_id = $2', [s.id, waiterId]);
    emit('waiter.unassigned', { tableNo: s.table_no, sessionId: s.id }, [`waiter:${waiterId}`]);
    emit('alert', { level: 'warn', text: `Table ${s.table_no} needs a new waiter: it is waiting for someone to accept it` }, ['admin']);
    announceWaiting(s.table_no, s.id);
    broadcastTable(s.table_no, null);
  }
}
