import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './config.js';
import { EUPHORIA_ITEMS, EUPHORIA_MENU, EUPHORIA_PHOTO_DIR } from './euphoria-menu.js';

test('new plain PDF has 144 unique items in 13 categories, with all source cells assigned', () => {
  assert.equal(EUPHORIA_MENU.source, 'Euphoria Fine Dine - Plain Menu List.pdf');
  assert.equal(EUPHORIA_MENU.categories.length, 13);
  assert.equal(EUPHORIA_ITEMS.length, 144);
  assert.equal(new Set(EUPHORIA_ITEMS.map(i => i.name)).size, 144);
  const sourceOrder = JSON.parse(fs.readFileSync(path.join(ROOT, 'database/euphoria-image-order.json'), 'utf8'));
  for (const item of EUPHORIA_ITEMS) {
    assert.ok(sourceOrder.includes(item.name), item.name);
    assert.ok(item.price > 0 && Number.isInteger(item.price), item.name);
    assert.equal(typeof item.isVeg, 'boolean');
  }
});

test('revised prices and newly added dishes match the latest PDF', () => {
  const expected = {
    'Manchurian':210, 'Apollo Fish':289, 'Chilli Prawns':299, 'Tandoori Chicken (Full)':449,
    'Mixed Veg Curry':319, 'Paneer Kaju Biryani':249, 'Koyeeta Chicken':319,
    'Corn Fried Rice':219, 'Mushroom Noodles':149,
    'Euphoria Special Chicken Biryani':339, 'Special Mutton Biryani':419,
    'Guntur Special Chicken Dum Biryani':359, 'Guntur Special Chicken Fry Biryani':379,
    'Guntur Special Gongura Chicken Biryani':389, 'Mutton Kheema with Coconut (Kobbari Annam)':439,
    'Crispy Baby Corn':219, 'Chicken Nuggets Sticks':279,
    'Rajugari Chicken Fry with Kobbari Annam':349, 'Lemon Soda':89, 'Sweet Lemon Soda':89,
  };
  for (const [name, price] of Object.entries(expected)) assert.equal(EUPHORIA_ITEMS.find(i=>i.name===name)?.price, price, name);
  for (const old of ['Chicken Majestic','Chicken Drumsticks','Royyala Karam with Pulav Rice','Ice Cream','Apricot Delight']) {
    assert.ok(!EUPHORIA_ITEMS.some(i=>i.name===old), old);
  }
  assert.equal(EUPHORIA_ITEMS.filter(i=>i.name==='Koyeeta Chicken').length, 1);
});

test('every image is UHD 16:9 WebP and fits the database upload limit', () => {
  for (const item of EUPHORIA_ITEMS) {
    const data = fs.readFileSync(path.join(EUPHORIA_PHOTO_DIR,item.photo));
    assert.ok(data.length > 1000 && data.length <= 1.5*1024*1024, item.name);
    assert.equal(data.toString('ascii',0,4), 'RIFF');
    assert.equal(data.toString('ascii',8,12), 'WEBP');
    // ffmpeg/libwebp emits a lossy VP8 keyframe. Read the encoded frame dimensions.
    assert.equal(data.toString('ascii',12,16), 'VP8 ');
    assert.equal(data.subarray(23,26).toString('hex'), '9d012a');
    assert.equal(data.readUInt16LE(26) & 0x3fff, 3840, item.name);
    assert.equal(data.readUInt16LE(28) & 0x3fff, 2160, item.name);
  }
});
