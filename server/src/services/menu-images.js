// Dish photos live in the database (table menu_images), so a normal database backup also backs up the photos.
import { db } from '../db.js';
import { HttpError } from './common.js';

export const MAX_IMAGE_BYTES = 1.5 * 1024 * 1024;

// Trust the file's own bytes, not its name or the browser's Content-Type.
export function sniffImage(buf) {
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.length > 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buf.length > 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}

// credit / sourceUrl: who took the photo and where it came from (left empty for the restaurant's own photos).
export async function saveMenuImage(menuItemId, buf, { credit = null, sourceUrl = null } = {}) {
  if (!Buffer.isBuffer(buf) || !buf.length) throw new HttpError(400, 'No image received');
  if (buf.length > MAX_IMAGE_BYTES) throw new HttpError(413, 'Photo is too large (max 1.5 MB)');
  const mime = sniffImage(buf);
  if (!mime) throw new HttpError(400, 'Only JPG, PNG or WebP photos are allowed');
  const item = await db.one('SELECT id FROM menu_items WHERE id = $1 AND NOT is_archived', [menuItemId]);
  if (!item) throw new HttpError(404, 'Menu item not found');
  await db.query(
    `INSERT INTO menu_images(menu_item_id, mime, data, credit, source_url) VALUES ($1, $2, $3, $4, $5)
     ON DUPLICATE KEY UPDATE mime = VALUES(mime), data = VALUES(data), credit = VALUES(credit),
       source_url = VALUES(source_url), updated_at = CURRENT_TIMESTAMP(6)`,
    [menuItemId, mime, buf, credit ? String(credit).slice(0, 300) : null, sourceUrl ? String(sourceUrl).slice(0, 500) : null],
  );
  return db.one(
    `SELECT menu_item_id, mime, LENGTH(data) AS bytes, FLOOR(UNIX_TIMESTAMP(updated_at)) AS image_v
     FROM menu_images WHERE menu_item_id = $1`, [menuItemId]);
}

export async function deleteMenuImage(menuItemId) {
  const r = await db.query('DELETE FROM menu_images WHERE menu_item_id = $1', [menuItemId]);
  if (!r.rowCount) throw new HttpError(404, 'This item has no photo');
  return { menu_item_id: menuItemId };
}

export async function readMenuImage(menuItemId) {
  const r = await db.one('SELECT mime, data, FLOOR(UNIX_TIMESTAMP(updated_at)) AS v FROM menu_images WHERE menu_item_id = $1', [menuItemId]);
  return r && { mime: r.mime, data: Buffer.from(r.data), v: Number(r.v) };
}
