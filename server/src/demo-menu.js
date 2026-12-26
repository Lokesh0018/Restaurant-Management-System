// Demo menu shown on every table's QR page. Used on first start (seed.js) and by
// `npm run seed:demo`, which adds any missing items to an existing database.
// Each item: [name, price, isVeg, prepMinutes, description]
import { db } from './db.js';
import { EUPHORIA_MENU } from './euphoria-menu.js';


// Demo dishes come with no options (spice level, half / full, extras): the admin adds any a dish needs
// from Menu. demoOptions() is kept so older callers still work; it returns none.
const SPICE = { name: 'Spice level', required: true, multi: false, choices: [{ label: 'Mild', price: 0 }, { label: 'Medium', price: 0 }, { label: 'Hot', price: 0 }] };
const portion = (price) => ({ name: 'Portion', required: true, multi: false,
  choices: [{ label: 'Full', price: 0 }, { label: 'Half', price: -Math.round((price * 0.4) / 10) * 10 }] });
export function demoOptions(category, name, price) {
  if (!WITH_OPTIONS) return [];
  if (category === 'Rice & Biryani' && /biryani|pulao|fried rice/i.test(name)) return [portion(price), SPICE];
  if (category === 'Main Course') {
    const extras = /paneer/i.test(name) ? [{ label: 'Extra paneer', price: 60 }] : /chicken|mutton|fish/i.test(name) ? [{ label: 'Extra piece', price: 80 }] : [];
    return [SPICE, ...(extras.length ? [{ name: 'Extras', required: false, multi: true, choices: [...extras, { label: 'Extra gravy', price: 40 }] }] : [])];
  }
  if (category === 'Starters' || category === 'Chinese') return [SPICE];
  if (category === 'Breads' && /naan|roti|paratha/i.test(name)) return [{ name: 'Extras', required: false, multi: true, choices: [{ label: 'Extra butter', price: 15 }] }];
  if (/gulab jamun|gajar halwa|brownie/i.test(name)) return [{ name: 'Add on', required: false, multi: true, choices: [{ label: 'Scoop of vanilla ice cream', price: 50 }] }];
  return [];
}

const WITH_OPTIONS = false;

export const DEMO_MENU = EUPHORIA_MENU.categories.map(category => [category.name, category.items.map(([name, price, veg]) => [name, price, veg ?? category.veg, /Coolers|Desserts/.test(category.name) ? 5 : 15, ''])]);

/**
 * Add whatever is missing from DEMO_MENU. Existing items keep their price and availability;
 * an existing item only gets the demo description if it has none.
 * Returns { categories, added, described }.
 */
export async function syncDemoMenu() {
  let categories = 0;
  let added = 0;
  let described = 0;
  for (const [sort, [catName, items]] of DEMO_MENU.entries()) {
    let cat = await db.one('SELECT id FROM menu_categories WHERE lower(name) = lower($1)', [catName]);
    if (!cat) {
      cat = { id: (await db.query('INSERT INTO menu_categories(name, sort_order) VALUES ($1, $2)', [catName, sort])).insertId };
      categories++;
    } else {
      await db.query('UPDATE menu_categories SET sort_order = $2 WHERE id = $1', [cat.id, sort]);
    }
    const station = catName === 'Coolers' ? 'bar' : 'kitchen';
    for (const [name, price, isVeg, prep, description] of items) {
      const existing = await db.one('SELECT id, description, options FROM menu_items WHERE lower(name) = lower($1) AND NOT is_archived', [name]);
      const opts = demoOptions(catName, name, price);
      if (existing && opts.length && !(existing.options || []).length) {
        await db.query('UPDATE menu_items SET options = $2 WHERE id = $1', [existing.id, JSON.stringify(opts)]);
      }
      if (existing) {
        if (!existing.description) {
          await db.query('UPDATE menu_items SET description = $2 WHERE id = $1', [existing.id, description]);
          described++;
        }
        continue;
      }
      await db.query(
        `INSERT INTO menu_items(category_id, name, description, price, is_veg, prep_minutes, station, options)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [cat.id, name, description, price, isVeg, prep, station, JSON.stringify(demoOptions(catName, name, price))]);
      added++;
    }
  }
  return { categories, added, described };
}
