// Expenses: what the restaurant spends (stock, salaries, rent, power, gas, repairs…), so Reports can show the
// money left after costs. Admins, managers and the super admin add, edit and remove entries.
import express from 'express';
import { db } from '../db.js';
import { requireRole, ROLES } from '../auth.js';
import { HttpError } from '../services/common.js';

export const EXPENSE_CATEGORIES = ['ingredients', 'salaries', 'rent', 'utilities', 'gas', 'maintenance', 'packaging', 'marketing', 'other'];
const METHODS = ['cash', 'upi', 'card', 'bank'];
const DAY = /^\d{4}-\d{2}-\d{2}$/;

export const expensesApi = express.Router();
expensesApi.use(requireRole(ROLES.manager));
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res)).then((out) => { if (!res.headersSent) res.json(out ?? { ok: true }); }, next);

const SELECT = `SELECT e.id, DATE_FORMAT(e.spent_on, '%Y-%m-%d') AS spent_on, e.category, e.amount, e.method, e.paid_by, e.paid_to, e.note,
  e.created_at, e.updated_at, c.name AS created_by, u.name AS updated_by
  FROM expenses e LEFT JOIN staff c ON c.id = e.created_by LEFT JOIN staff u ON u.id = e.updated_by`;
const shape = (e) => e && { ...e, amount: Number(e.amount) };

function input(b, partial = false) {
  const out = {};
  const has = (k) => b[k] !== undefined;
  if (!partial || has('spentOn')) {
    const d = String(b.spentOn || '');
    if (!DAY.test(d) || Number.isNaN(Date.parse(d))) throw new HttpError(400, 'Pick the date of the expense');
    out.spent_on = d;
  }
  if (!partial || has('category')) {
    if (!EXPENSE_CATEGORIES.includes(b.category)) throw new HttpError(400, 'Pick a category');
    out.category = b.category;
  }
  if (!partial || has('amount')) {
    const a = Math.round(Number(b.amount) * 100) / 100;
    if (!(a > 0) || a > 99999999) throw new HttpError(400, 'Enter an amount above zero');
    out.amount = a;
  }
  if (!partial || has('method')) {
    const m = b.method || 'cash';
    if (!METHODS.includes(m)) throw new HttpError(400, 'Payment method must be cash, UPI, card or bank transfer');
    out.method = m;
  }
  if (!partial || has('paidBy')) out.paid_by = String(b.paidBy ?? '').trim().slice(0, 100) || null;
  if (!partial || has('paidTo')) out.paid_to = String(b.paidTo ?? '').trim().slice(0, 100) || null;
  if (!partial || has('note')) out.note = String(b.note ?? '').trim().slice(0, 300) || null;
  return out;
}

// every expense in a date range (both ends included), newest first
expensesApi.get('/', wrap(async (req) => {
  const today = new Date().toISOString().slice(0, 10);
  const from = DAY.test(req.query.from || '') ? req.query.from : today;
  const to = DAY.test(req.query.to || '') ? req.query.to : from;
  if (from > to) throw new HttpError(400, 'The start date is after the end date');
  const rows = await db.many(`${SELECT} WHERE e.spent_on BETWEEN $1 AND $2 ORDER BY e.spent_on DESC, e.id DESC LIMIT 2000`, [from, to]);
  return { from, to, categories: EXPENSE_CATEGORIES, expenses: rows.map(shape) };
}));

expensesApi.post('/', wrap(async (req) => {
  const f = input(req.body || {});
  const ins = await db.query(
    'INSERT INTO expenses(spent_on, category, amount, method, paid_by, paid_to, note, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)',
    [f.spent_on, f.category, f.amount, f.method, f.paid_by, f.paid_to, f.note, req.user.id]);
  return shape(await db.one(`${SELECT} WHERE e.id = $1`, [ins.insertId]));
}));

// managers add and view expenses; changing or removing one is for admins and the super admin
const OWNERS = ['ADMIN', 'SUPER_ADMIN'];
const ownerOnly = (req, res, next) => (OWNERS.includes(req.user?.role)
  ? next()
  : res.status(403).json({ error: 'Only an admin can edit or remove an expense. Managers can add expenses.' }));

expensesApi.patch('/:id', ownerOnly, wrap(async (req) => {
  const id = Number(req.params.id);
  const f = input(req.body || {}, true);
  const cols = Object.keys(f);
  if (!cols.length) throw new HttpError(400, 'Nothing to change');
  const upd = await db.query(
    `UPDATE expenses SET ${cols.map((c, i) => `${c} = $${i + 2}`).join(', ')}, updated_by = $${cols.length + 2} WHERE id = $1`,
    [id, ...cols.map((c) => f[c]), req.user.id]);
  if (!upd.rowCount) throw new HttpError(404, 'Expense not found');
  return shape(await db.one(`${SELECT} WHERE e.id = $1`, [id]));
}));

expensesApi.delete('/:id', ownerOnly, wrap(async (req) => {
  const e = await db.one(`${SELECT} WHERE e.id = $1`, [Number(req.params.id)]);
  if (!e) throw new HttpError(404, 'Expense not found');
  await db.query('DELETE FROM expenses WHERE id = $1', [e.id]);
  return shape(e);
}));
