// Development-only asset preparation. Requires ffmpeg + ffprobe on PATH.
// Generated contact sheets are cropped in row-major order and upscaled to UHD.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { ROOT } from './config.js';
import { EUPHORIA_ITEMS, EUPHORIA_PHOTO_DIR } from './euphoria-menu.js';

function run(exe, args) {
  const r = spawnSync(exe, args, { encoding: 'utf8', windowsHide: true });
  if (r.error || r.status !== 0) throw new Error(r.error?.message || r.stderr);
  return r.stdout;
}
fs.mkdirSync(EUPHORIA_PHOTO_DIR, { recursive: true });
const sheets = new Map();
const order = JSON.parse(fs.readFileSync(path.join(ROOT, 'database/euphoria-image-order.json'), 'utf8'));
const records = [];
for (const [count, item] of EUPHORIA_ITEMS.entries()) {
  const index = order.indexOf(item.name);
  if (index < 0) throw new Error(`No image cell assigned: ${item.name}`);
  const batch = Math.floor(index / 16) + 1;
  const prefix = path.join(ROOT, `database/euphoria-sheet-${String(batch).padStart(2, '0')}`);
  if (process.argv.includes('--available') && !fs.existsSync(`${prefix}.b64`)) continue;
  const file = path.join(EUPHORIA_PHOTO_DIR, item.photo);
  if (process.argv.includes('--missing') && fs.existsSync(file)) {
    records.push({ name: item.name, file: item.photo, width: 3840, height: 2160, bytes: fs.statSync(file).size, sheet: batch });
    continue;
  }
  let sheet = sheets.get(batch);
  if (!sheet) {
    const file = `${prefix}.png`;
    fs.writeFileSync(file, Buffer.from(fs.readFileSync(`${prefix}.b64`, 'utf8').trim(), 'base64'));
    const { streams: [info] } = JSON.parse(run('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'json', file]));
    sheet = { file, ...info };
    sheets.set(batch, sheet);
  }
  const col = index % 4, row = Math.floor((index % 16) / 4);
  const x = Math.round(col * sheet.width / 4), y = Math.round(row * sheet.height / 4);
  const w = Math.round((col + 1) * sheet.width / 4) - x;
  const h = Math.round((row + 1) * sheet.height / 4) - y;
  run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-i', sheet.file, '-vf',
    `crop=${w}:${h}:${x}:${y},scale=3840:2160:flags=lanczos`, '-frames:v', '1',
    '-c:v', 'libwebp', '-quality', '82', '-compression_level', '4', '-threads', '1', file]);
  const bytes = fs.statSync(file).size;
  if (bytes > 1.5 * 1024 * 1024) throw new Error(`${item.photo} exceeds database image limit`);
  records.push({ name: item.name, file: item.photo, width: 3840, height: 2160, bytes, sheet: batch });
  console.log(`[${count + 1}/${EUPHORIA_ITEMS.length}] ${item.photo}`);
}
fs.writeFileSync(path.join(EUPHORIA_PHOTO_DIR, 'manifest.json'), JSON.stringify({
  source: 'AI-generated illustrative dish images',
  processing: 'Contact-sheet cells cropped and Lanczos-upscaled to 3840x2160; not native 4K detail.',
  images: records,
}, null, 2) + '\n');
fs.writeFileSync(path.join(EUPHORIA_PHOTO_DIR, 'credits.json'), JSON.stringify(Object.fromEntries(
  EUPHORIA_ITEMS.map(item => [item.photo.replace(/\.webp$/, ''), { credit: 'AI-generated illustrative dish image' }])
), null, 2) + '\n');
