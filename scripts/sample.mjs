// Writes made-up deals to site/data/deals.enc.json with the password "sample", to work on the
// page without the API. The next real fetch overwrites it; don't commit it.
//   npm run sample [-- empty | early]

import fs from 'node:fs/promises';
import { encrypt } from './box.mjs';
import { RULES } from './deals.mjs';

const mode = process.argv[2];
const row = (id, name, quality, units, maxPrice, cost, usual, profit) => ({ id, name, quality, units, maxPrice, cost, usual, profit });

const flips = [
  row(12803, 'Powerful Mojo', 'common', 70, 13000, 870000, 20000, 460000),
  row(15048, 'Blue Dragonscale Breastplate', 'rare', 2, 250000, 500000, 400000, 260000),
  row(287045, 'Ancient Mattock', 'rare', 14, 100000, 1400000, 179100, 982000),
  row(13487, 'Recipe: Transmute Water to Undeath', 'uncommon', 19, 59800, 1136200, 120000, 1029800),
  row(20554, 'Plans: Darkrune Breastplate', 'rare', 23, 30000, 690000, 70000, 839500),
  row(15138, 'Heavy Silithid Carapace', 'common', 100, 3000, 300000, 6000, 270000),
  row(13446, 'Major Healing Potion', 'common', 160, 1450, 224000, 2400, 140800),
  { ...row(248823, 'Marefoil', 'common', 300, 16400, 4900000, 18860, 475000), swing: true, why: ['10% or more under its last three days', 'a guess: few trades behind it yet'] },
  { ...row(7070, 'Elemental Water', 'common', 400, 700, 280000, 880, 54400), dip: true },
  { ...row(274274, 'Flask of Natural Aggression', 'uncommon', 6, 360000, 2160000, 414000, 199800), swing: true, why: ['a guess'] },
].sort((a, b) => b.profit - a.profit);
const sells = [{ id: 248821, name: 'Demonsage', quality: 'common', price: 23400, buy: 18500 }];

// The week runs from weekLow to weekHigh in a made-up shape
const shape = [0.6, 0.9, 0.7, 1, 0.4, 0.2, 0];
const w = (id, name, quality, note, now, listed, weekLow, weekHigh, value60, label) => ({
  id, name, quality, note, now, listed, weekLow, weekHigh, value60, label,
  listedUsual: Math.round(listed * 1.4),
  week: weekLow ? shape.map((f) => Math.round(weekLow + f * (weekHigh - weekLow))) : [],
});
const watch = [
  w(7076, 'Essence of Earth', 'uncommon', 'Crafting mat', 24000, 610, 33000, 47000, 41000, 'cheap'),
  w(12360, 'Arcanite Bar', 'uncommon', 'Crafting mat', 349000, 270, 370000, 401000, 454000, 'cheap'),
  w(7078, 'Essence of Fire', 'uncommon', 'Fire mat', 15165, 839, 14000, 19000, 13865, 'normal'),
  w(15407, 'Cured Rugged Hide', 'common', 'Tier 0.5', 239888, 322, 239000, 281000, 295868, 'normal'),
  w(248823, 'Marefoil', 'common', 'Hyjal flask herb', 0, 0, 0, 0, 0, 'none'),
  w(13510, 'Flask of the Titans', 'common', 'Raid flask', 369998, 274, 211000, 384000, 282440, 'high'),
];

const kit = [
  { ...w(13452, 'Elixir of the Mongoose', 'common', 'Raid elixir', 41000, 120, 38000, 52000, 45000, 'normal'), call: 'soon', good: 42000, mats: { cost: 36500, parts: [['Mountain Silversage', 2], ['Plaguebloom', 2], ['Crystal Vial', 1]] } },
  { ...w(13444, 'Major Mana Potion', 'common', 'Raid mana', 48000, 80, 54000, 61000, 50000, 'cheap'), call: 'buy', good: 50000, mats: { cost: 0, parts: [] } },
  { ...w(274274, 'Flask of Natural Aggression', 'common', 'Raid flask', 0, 0, 0, 0, 0, 'none'), call: 'none', good: 0, mats: null },
];

const page = {
  snapshot: Math.floor(Date.now() / 1000) - 1500,
  hours: mode === 'early' ? 5 : 168,
  rules: RULES,
  flips: mode ? [] : flips,
  sells: mode ? [] : sells,
  watch: mode === 'empty' ? null : watch,
  kit: mode === 'empty' ? null : kit,
};
await fs.mkdir(new URL('../site/data/', import.meta.url), { recursive: true });
await fs.writeFile(new URL('../site/data/deals.enc.json', import.meta.url), JSON.stringify(await encrypt('sample', page)));
console.log(`Sample deals written (${mode || 'full'}). Password: sample`);
