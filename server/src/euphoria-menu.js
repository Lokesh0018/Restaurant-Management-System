import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './config.js';
import { slug } from './import-menu-photos.js';

export const EUPHORIA_MENU = JSON.parse(fs.readFileSync(path.join(ROOT, 'database/euphoria-menu.json'), 'utf8'));
export const EUPHORIA_PHOTO_DIR = path.join(ROOT, 'database/euphoria-photos');
export const EUPHORIA_ITEMS = EUPHORIA_MENU.categories.flatMap((category, sort) =>
  category.items.map(([name, price, veg]) => ({
    name, price, isVeg: veg ?? category.veg, category: category.name, sort,
    station: category.name === 'Coolers' ? 'bar' : 'kitchen',
    prep: /Coolers|Desserts/.test(category.name) ? 5 : /Biryani|Tandoori/.test(category.name) ? 20 : 15,
    photo: `${slug(name)}.webp`,
  })));

/** Install the approved PDF catalog once; keep IDs and old order references intact.
 * Subsequent starts preserve all edits made by restaurant staff.
 */
export async function installEuphoriaMenu(db, { force = false } = {}) {
  const version = `euphoria-${EUPHORIA_MENU.updated}-${EUPHORIA_MENU.revision}`;
  await db.query(`CREATE TABLE IF NOT EXISTS menu_catalog_imports (
    version varchar(100) PRIMARY KEY, imported_at datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6)
  )`);
  if (!force && await db.one('SELECT version FROM menu_catalog_imports WHERE version = $1', [version])) return { skipped: true };
  // Read and validate every asset before making menu changes.
  const photos = new Map(EUPHORIA_ITEMS.map(item => {
    const file = path.join(EUPHORIA_PHOTO_DIR, item.photo);
    const data = fs.readFileSync(file);
    if (data.length > 1.5 * 1024 * 1024 || data.toString('ascii', 0, 4) !== 'RIFF' || data.toString('ascii', 8, 12) !== 'WEBP') {
      throw new Error(`Invalid menu photo: ${item.photo}`);
    }
    return [item.name, data];
  }));
  return db.tx(async tx => {
    const one = async (sql, params) => (await tx.query(sql, params)).rows[0];
    // A transaction lock prevents two starting servers from importing simultaneously.
    const reservation = await tx.query('INSERT IGNORE INTO menu_catalog_imports(version) VALUES ($1)', [version]);
    if (!force && !reservation.rowCount) return { skipped: true };
    await tx.query('SELECT version FROM menu_catalog_imports WHERE version = $1 FOR UPDATE', [version]);
    // Replace the complete active menu, preserving rows referenced by previous orders.
    await tx.query('UPDATE menu_items SET is_archived=true WHERE NOT is_archived');
    let added = 0, updated = 0;
    for (const [sort, category] of EUPHORIA_MENU.categories.entries()) {
      const existing = await one('SELECT id FROM menu_categories WHERE lower(name) = lower($1)', [category.name]);
      if (existing) await tx.query('UPDATE menu_categories SET sort_order = $2 WHERE id = $1', [existing.id, sort]);
      else await tx.query('INSERT INTO menu_categories(name, sort_order) VALUES ($1, $2)', [category.name, sort]);
    }
    for (const item of EUPHORIA_ITEMS) {
      const category = await one('SELECT id FROM menu_categories WHERE lower(name) = lower($1)', [item.category]);
      const existing = await one('SELECT id FROM menu_items WHERE lower(name) = lower($1) ORDER BY is_archived, id LIMIT 1', [item.name]);
      let id = existing?.id;
      if (existing) {
        await tx.query(`UPDATE menu_items SET category_id=$2, name=$3, price=$4, is_veg=$5,
          station=$6, is_archived=false, is_available=true, stock_left=NULL, options=$7 WHERE id=$1`,
        [id, category.id, item.name, item.price, item.isVeg, item.station, '[]']);
        updated++;
      } else {
        id = (await tx.query(`INSERT INTO menu_items(category_id,name,price,is_veg,prep_minutes,station,options)
          VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [category.id, item.name, item.price, item.isVeg, item.prep, item.station, '[]'])).insertId;
        added++;
      }
      await tx.query(`INSERT INTO menu_images(menu_item_id,mime,data,credit,source_url)
        VALUES ($1,'image/webp',$2,$3,NULL) ON DUPLICATE KEY UPDATE mime=VALUES(mime),data=VALUES(data),
        credit=VALUES(credit),source_url=NULL,updated_at=CURRENT_TIMESTAMP(6)`,
      [id, photos.get(item.name), 'AI-generated illustrative dish image']);
    }
    return { added, updated, photos: photos.size, categories: EUPHORIA_MENU.categories.length };
  });
}
