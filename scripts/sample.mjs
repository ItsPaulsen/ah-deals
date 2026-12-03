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
].sort((a, b) => b.profit - a.profit);
const vendor = [
  row(4338, 'Mageweave Cloth', 'common', 40, 80, 3200, 250, 6800),
  row(14047, 'Runecloth', 'common', 120, 300, 36000, 400, 12000),
];

const page = {
  snapshot: Math.floor(Date.now() / 1000) - 1500,
  hours: mode === 'early' ? 5 : 168,
  rules: RULES,
  flips: mode ? [] : flips,
  vendor: mode === 'empty' ? [] : vendor,
};
await fs.mkdir(new URL('../site/data/', import.meta.url), { recursive: true });
await fs.writeFile(new URL('../site/data/deals.enc.json', import.meta.url), JSON.stringify(await encrypt('sample', page)));
console.log(`Sample deals written (${mode || 'full'}). Password: sample`);
