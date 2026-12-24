// Demo menu shown on every table's QR page. Used on first start (seed.js) and by
// `npm run seed:demo`, which adds any missing items to an existing database.
// Each item: [name, price, isVeg, prepMinutes, description]
import { db } from './db.js';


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

export const DEMO_MENU = [
  ['Starters', [
    ['Paneer Tikka', 240, true, 15, 'Cottage cheese cubes marinated in spiced yogurt, grilled in the tandoor'],
    ['Hara Bhara Kabab', 190, true, 12, 'Spinach, peas and potato patties with mint chutney'],
    ['Veg Spring Rolls', 180, true, 10, 'Crispy rolls stuffed with stir-fried vegetables'],
    ['Gobi Manchurian', 200, true, 12, 'Crispy cauliflower tossed in a tangy Indo-Chinese sauce'],
    ['Crispy Corn', 170, true, 10, 'Golden fried sweet corn with pepper and spring onion'],
    ['Chicken 65', 260, false, 15, 'Spicy deep-fried chicken with curry leaves and chillies'],
    ['Chicken Tikka', 280, false, 18, 'Boneless chicken marinated overnight, char-grilled'],
    ['Tandoori Chicken (Half)', 320, false, 22, 'Classic red tandoori chicken with onion and lemon'],
    ['Fish Fingers', 290, false, 14, 'Crumb-fried fish strips with tartare dip'],
  ]],
  ['Soups', [
    ['Tomato Shorba', 140, true, 8, 'Spiced tomato soup with coriander'],
    ['Sweet Corn Soup', 150, true, 8, 'Creamy sweet corn soup with vegetables'],
    ['Hot & Sour Veg Soup', 150, true, 8, 'Peppery soup with vegetables, soy and vinegar'],
    ['Lemon Coriander Soup', 140, true, 8, 'Light clear soup with lemon and fresh coriander'],
    ['Chicken Manchow Soup', 170, false, 10, 'Spicy chicken soup topped with crispy noodles'],
  ]],
  ['Main Course', [
    ['Paneer Butter Masala', 280, true, 18, 'Paneer in a rich, creamy tomato and butter gravy'],
    ['Kadai Paneer', 270, true, 16, 'Paneer with capsicum and onion in kadai masala'],
    ['Palak Paneer', 260, true, 16, 'Paneer cubes in a smooth spinach gravy'],
    ['Dal Tadka', 180, true, 12, 'Yellow lentils tempered with ghee, cumin and garlic'],
    ['Dal Makhani', 230, true, 15, 'Slow-cooked black lentils with butter and cream'],
    ['Chana Masala', 210, true, 14, 'Chickpeas in a tangy onion-tomato masala'],
    ['Mix Veg Curry', 220, true, 14, 'Seasonal vegetables in a homestyle gravy'],
    ['Butter Chicken', 320, false, 20, 'Tandoori chicken in a velvety butter-tomato gravy'],
    ['Chicken Tikka Masala', 330, false, 20, 'Grilled chicken tikka in a spiced onion-tomato gravy'],
    ['Mutton Rogan Josh', 380, false, 25, 'Kashmiri-style slow-cooked mutton curry'],
    ['Fish Curry', 340, false, 20, 'Coastal fish curry with coconut and tamarind'],
  ]],
  ['Rice & Biryani', [
    ['Veg Biryani', 240, true, 20, 'Fragrant basmati rice layered with vegetables and spices'],
    ['Veg Pulao', 190, true, 15, 'Mildly spiced basmati rice with vegetables'],
    ['Jeera Rice', 150, true, 10, 'Basmati rice tempered with cumin'],
    ['Steamed Rice', 120, true, 8, 'Plain steamed basmati rice'],
    ['Chicken Biryani', 300, false, 22, 'Hyderabadi dum biryani with tender chicken, served with raita'],
    ['Mutton Biryani', 380, false, 25, 'Slow-cooked dum biryani with mutton, served with raita'],
    ['Egg Biryani', 260, false, 18, 'Biryani rice with boiled eggs and masala'],
  ]],
  ['Chinese', [
    ['Veg Hakka Noodles', 190, true, 12, 'Wok-tossed noodles with vegetables'],
    ['Schezwan Noodles', 210, true, 12, 'Spicy noodles in Schezwan sauce'],
    ['Veg Fried Rice', 190, true, 12, 'Wok-fried rice with vegetables and soy'],
    ['Paneer Chilli', 240, true, 14, 'Paneer tossed with capsicum, onion and chilli sauce'],
    ['Chicken Fried Rice', 230, false, 14, 'Wok-fried rice with chicken and egg'],
    ['Chilli Chicken', 270, false, 15, 'Crispy chicken tossed with green chillies and soy'],
  ]],
  ['Breads', [
    ['Tandoori Roti', 30, true, 5, 'Whole-wheat bread baked in the tandoor'],
    ['Butter Naan', 50, true, 6, 'Soft leavened bread brushed with butter'],
    ['Garlic Naan', 70, true, 6, 'Naan topped with garlic and coriander'],
    ['Laccha Paratha', 60, true, 7, 'Flaky layered whole-wheat paratha'],
    ['Aloo Kulcha', 90, true, 8, 'Tandoor bread stuffed with spiced potato'],
    ['Cheese Naan', 110, true, 8, 'Naan stuffed with melted cheese'],
  ]],
  ['Beverages', [
    ['Masala Chai', 40, true, 4, 'Spiced Indian tea with milk'],
    ['Filter Coffee', 60, true, 4, 'South Indian filter coffee'],
    ['Buttermilk', 60, true, 3, 'Chilled spiced buttermilk'],
    ['Fresh Lime Soda', 70, true, 3, 'Sweet, salted or mixed'],
    ['Soft Drink', 50, true, 1, 'Chilled 300 ml'],
    ['Sweet Lassi', 90, true, 3, 'Thick sweet yogurt drink'],
    ['Mango Lassi', 110, true, 3, 'Yogurt blended with Alphonso mango'],
    ['Cold Coffee', 140, true, 4, 'Blended coffee with milk and ice cream'],
    ['Virgin Mojito', 150, true, 4, 'Mint, lime and soda mocktail'],
  ]],
  ['Desserts', [
    ['Gulab Jamun', 90, true, 2, 'Two warm milk dumplings in sugar syrup'],
    ['Rasmalai', 120, true, 2, 'Soft cheese dumplings in saffron milk'],
    ['Gajar Halwa', 130, true, 3, 'Slow-cooked carrot pudding with nuts'],
    ['Kulfi', 100, true, 2, 'Traditional Indian ice cream, malai flavour'],
    ['Ice Cream', 100, true, 2, 'Two scoops: vanilla, chocolate or strawberry'],
    ['Brownie with Ice Cream', 180, true, 4, 'Warm chocolate brownie with vanilla ice cream'],
  ]],
];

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
    const station = catName === 'Beverages' ? 'bar' : 'kitchen';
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
