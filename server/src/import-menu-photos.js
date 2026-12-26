// Load dish photos from a folder into the database (table menu_images).
// A file matches a menu item by its name: "Paneer Tikka" ← paneer-tikka.jpg / .png / .webp
//
//   npm run import-photos                     load database/euphoria-photos (replaces existing photos)
//   npm run import-photos -- D:\my-photos     load another folder
//   npm run import-photos -- --missing        only items that have no photo yet
//
// An optional credits.json in the folder gives each photo's credit: { "paneer-tikka": { "credit": "...", "source": "https://..." } }.
//
// The server also runs this once by itself on a database with no photos at all (see index.js).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { db, initDb } from './db.js';
import { saveMenuImage } from './services/menu-images.js';

export const PHOTO_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../database/euphoria-photos');
export const slug = (name) => name.toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

export async function importMenuPhotos(dir = PHOTO_DIR, { onlyMissing = false, log = console.log } = {}) {
  if (!fs.existsSync(dir)) return { saved: 0, skipped: 0, unmatched: [] };
  const files = new Map();
  for (const f of fs.readdirSync(dir)) {
    const m = f.match(/^(.+)\.(jpe?g|png|webp)$/i);
    if (m) files.set(m[1].toLowerCase(), path.join(dir, f));
  }
  const credits = fs.existsSync(path.join(dir, 'credits.json')) ? JSON.parse(fs.readFileSync(path.join(dir, 'credits.json'), 'utf8')) : {};
  const items = await db.many(`SELECT m.id, m.name, (im.menu_item_id IS NOT NULL) AS has_photo
    FROM menu_items m LEFT JOIN menu_images im ON im.menu_item_id = m.id WHERE NOT m.is_archived ORDER BY m.id`);
  let saved = 0;
  let skipped = 0;
  const used = new Set();
  for (const it of items) {
    const file = files.get(slug(it.name));
    if (!file) continue;
    used.add(slug(it.name));
    if (onlyMissing && it.has_photo) { skipped++; continue; }
    try {
      const c = credits[slug(it.name)] || {};
      await saveMenuImage(it.id, fs.readFileSync(file), { credit: c.credit, sourceUrl: c.source });
      saved++;
    } catch (e) {
      log(`  ${it.name}: ${e.message}`);
    }
  }
  const unmatched = [...files.keys()].filter((k) => !used.has(k));
  return { saved, skipped, unmatched, withoutPhoto: items.filter((i) => !files.has(slug(i.name))).map((i) => i.name) };
}

// command line
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const dir = path.resolve(args.find((a) => !a.startsWith('--')) || PHOTO_DIR);
  await initDb();
  try {
    const r = await importMenuPhotos(dir, { onlyMissing: args.includes('--missing') });
    console.log(`Saved ${r.saved} photo(s) into the database${r.skipped ? `, skipped ${r.skipped} that already had one` : ''}.`);
    if (r.withoutPhoto?.length) console.log(`No photo file for: ${r.withoutPhoto.join(', ')}`);
    if (r.unmatched.length) console.log(`Files that match no menu item: ${r.unmatched.join(', ')}`);
  } catch (e) {
    console.error(e.message);
    process.exitCode = 1;
  } finally {
    await db.close();
  }
}
