import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findDeals, addHour, RULES } from './deals.mjs';

const items = {
  1: { name: 'Powerful Mojo', quality: 'common', sell: 0 },
  2: { name: 'Blue Dragonscale Breastplate', quality: 'rare', sell: 0 },
  3: { name: 'Vendor Thing', quality: 'common', sell: 5000 },
};

// 15 hours of steady prices: Mojo 2g, Breastplate 40g, Thing 1g
function steadyHistory() {
  let h = { hours: [], items: {} };
  for (let i = 0; i < 15; i++) {
    h = addHour(h, 1000000 + i * 3600, { 1: [[20000, 50]], 2: [[400000, 5]], 3: [[10000, 20]] });
  }
  return h;
}

test('flips buy everything under 70% of usual, profit after the cut', () => {
  const listings = { 1: [[12000, 40], [13000, 30], [19000, 10]], 2: [[250000, 2], [400000, 5]] };
  const { flips } = findDeals(listings, steadyHistory(), items);
  assert.deepEqual(flips.map((f) => f.name), ['Powerful Mojo', 'Blue Dragonscale Breastplate']);
  // 70 units for 87g, worth 70 x 2g x 0.95 = 133g
  assert.equal(flips[0].units, 70);
  assert.equal(flips[0].cost, 870000);
  assert.equal(flips[0].maxPrice, 13000);
  assert.equal(flips[0].profit, 460000);
  // 2 for 50g, worth 2 x 40g x 0.95 = 76g
  assert.equal(flips[1].profit, 260000);
});

test('no flips without enough history', () => {
  const short = { hours: [1, 2], items: { 1: [20000, 20000] } };
  assert.equal(findDeals({ 1: [[1000, 99]] }, short, items).flips.length, 0);
});

test('hours an item was not listed do not count as history', () => {
  const h = { hours: Array(20).fill(0), items: { 1: [...Array(10).fill(0), ...Array(10).fill(20000)] } };
  assert.equal(findDeals({ 1: [[1000, 99]] }, h, items).flips.length, 0);
});

test('vendor deals: units under the vendor price', () => {
  const { vendor } = findDeals({ 3: [[3000, 10], [10000, 20]] }, { hours: [], items: {} }, items);
  assert.equal(vendor.length, 1);
  assert.equal(vendor[0].units, 10);
  assert.equal(vendor[0].profit, 20000);
});

test('small profits are left out', () => {
  const { vendor } = findDeals({ 3: [[4900, 1]] }, { hours: [], items: {} }, items);
  assert.equal(vendor.length, 0);
  assert.ok(RULES.minProfit > 100);
});

test('history keeps 14 days and drops items no longer seen', () => {
  let h = { hours: [], items: {} };
  h = addHour(h, 0, { 9: [[500, 1]] });
  h = addHour(h, 15 * 86400, { 1: [[100, 1]] });
  assert.deepEqual(h.hours, [15 * 86400]);
  assert.deepEqual(Object.keys(h.items), ['1']);
});

import { label } from './watch.mjs';

test('watch labels: cheap under the week, high at its top', () => {
  const week = [100, 120, 110, 130, 105];
  assert.equal(label(90, week), 'cheap');
  assert.equal(label(100, week), 'normal');
  assert.equal(label(129, week), 'normal');
  assert.equal(label(130, week), 'high');
  assert.equal(label(90, [100, 120]), 'normal'); // too few days to say
  assert.equal(label(90, week, 80), 'normal');   // under its week, but over its 60 days
  assert.equal(label(90, week, 95), 'cheap');
});
