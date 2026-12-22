// Dish options (spice level, half / full, extras) and "portions left" stock.
import { HttpError, round2 } from './common.js';

const MAX_GROUPS = 6;
const MAX_CHOICES = 12;

/** Clean the options a manager typed in the menu editor. Throws a readable error if something is wrong. */
export function cleanOptions(raw) {
  if (raw == null || raw === '') return [];
  if (!Array.isArray(raw)) throw new HttpError(400, 'Options must be a list');
  if (raw.length > MAX_GROUPS) throw new HttpError(400, `At most ${MAX_GROUPS} option groups per dish`);
  const names = new Set();
  return raw.map((g) => {
    const name = String(g?.name ?? '').trim().slice(0, 30);
    if (!name) throw new HttpError(400, 'Every option group needs a name, e.g. Spice level');
    if (names.has(name.toLowerCase())) throw new HttpError(400, `Option group "${name}" is listed twice`);
    names.add(name.toLowerCase());
    const labels = new Set();
    const choices = (Array.isArray(g.choices) ? g.choices : []).map((c) => {
      const label = String(c?.label ?? '').trim().slice(0, 30);
      const price = round2(Number(c?.price || 0));
      if (!label) throw new HttpError(400, `Every choice in "${name}" needs a name`);
      if (!Number.isFinite(price) || Math.abs(price) > 100000) throw new HttpError(400, `Check the price of "${label}"`);
      if (labels.has(label.toLowerCase())) throw new HttpError(400, `"${label}" is listed twice in "${name}"`);
      labels.add(label.toLowerCase());
      return { label, price };
    });
    if (!choices.length) throw new HttpError(400, `Add at least one choice to "${name}"`);
    if (choices.length > MAX_CHOICES) throw new HttpError(400, `At most ${MAX_CHOICES} choices in "${name}"`);
    return { name, required: Boolean(g.required), multi: Boolean(g.multi), choices };
  });
}

/**
 * Check what the guest picked against the dish's option groups.
 * Returns { picked: [{ group, label, price }], extra } where extra is added to the dish price.
 */
export function pickOptions(menuItem, chosen) {
  const groups = menuItem.options || [];
  const list = Array.isArray(chosen) ? chosen : [];
  const picked = [];
  for (const g of groups) {
    const mine = list.filter((c) => c && c.group === g.name);
    const labels = [...new Set(mine.map((c) => String(c.label)))];
    if (g.required && !labels.length) throw new HttpError(400, `Choose ${g.name.toLowerCase()} for ${menuItem.name}`);
    if (!g.multi && labels.length > 1) throw new HttpError(400, `Pick only one ${g.name.toLowerCase()} for ${menuItem.name}`);
    for (const label of labels) {
      const c = g.choices.find((x) => x.label === label);
      if (!c) throw new HttpError(409, `"${label}" is no longer offered for ${menuItem.name}. Please pick again.`);
      picked.push({ group: g.name, label: c.label, price: Number(c.price) });
    }
  }
  if (list.some((c) => !groups.some((g) => g.name === c?.group))) {
    throw new HttpError(409, `The options for ${menuItem.name} changed. Please pick again.`);
  }
  const extra = round2(picked.reduce((n, c) => n + c.price, 0));
  if (Number(menuItem.price) + extra < 0) throw new HttpError(400, `Check the options of ${menuItem.name}`);
  return { picked, extra };
}

/** Put portions back when an order that took them is cancelled or rejected. */
export async function restoreStock(q, orderId) {
  // MySQL applies SET left to right, so is_available is decided from the old stock_left first
  const r = await q.query(
    `UPDATE menu_items m
     JOIN (SELECT menu_item_id, SUM(qty) AS qty FROM order_items WHERE order_id = $1 GROUP BY menu_item_id) x
       ON x.menu_item_id = m.id
     SET m.is_available = CASE WHEN m.stock_left = 0 AND NOT m.is_archived THEN true ELSE m.is_available END,
         m.stock_left = m.stock_left + x.qty
     WHERE m.stock_left IS NOT NULL`, [orderId]);
  return r.rowCount > 0;
}
