import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findDeals, flooded, addHour, RULES } from './deals.mjs';

const items = {
  1: { name: 'Powerful Mojo', quality: 'common', sell: 0, cls: 7 },
  2: { name: 'Elixir of the Mongoose', quality: 'common', sell: 0, cls: 0 },
  3: { name: 'Vendor Thing', quality: 'common', sell: 5000, cls: 7 },
  4: { name: 'Standard Issue Shield', quality: 'uncommon', sell: 0, cls: 4 },
  5: { name: 'Cat Figurine', quality: 'common', sell: 0, cls: 15 },
  6: { name: 'Plans: Thorium Belt', quality: 'uncommon', sell: 0, cls: 9 },
  7: { name: 'Looked up before classes', quality: 'common', sell: 0 },
  8: { name: 'Iron Bar', quality: 'common', sell: 0, cls: 7 },
};

// 75 hours of steady prices: Mojo 2g, Elixir 40g, Thing 1g
function steadyHistory() {
  let h = { hours: [], items: {} };
  for (let i = 0; i < 75; i++) {
    h = addHour(h, 1000000 + i * 3600, { 1: [[20000, 80]], 2: [[400000, 7]], 3: [[10000, 20]] });
  }
  return h;
}

test('flips buy everything under 80% of usual, profit after the cut', () => {
  const listings = { 1: [[12000, 40], [13000, 30], [19000, 10]], 2: [[250000, 2], [400000, 5]] };
  const { flips } = findDeals(listings, steadyHistory(), items);
  assert.deepEqual(flips.map((f) => f.name), ['Powerful Mojo', 'Elixir of the Mongoose']);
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

test('small profits are left out', () => {
  // One Mojo at 1.3g, worth 2g x 0.95: 0.6g, under the 1g floor
  const { flips } = findDeals({ 1: [[13000, 1]] }, steadyHistory(), items);
  assert.equal(flips.length, 0);
  assert.ok(RULES.minProfit > 100);
});

test('history keeps 14 days and drops items no longer seen', () => {
  let h = { hours: [], items: {} };
  h = addHour(h, 0, { 9: [[500, 1]] });
  h = addHour(h, 15 * 86400, { 1: [[100, 1]] });
  assert.deepEqual(h.hours, [15 * 86400]);
  assert.deepEqual(Object.keys(h.items), ['1']);
  // Units listed each hour too, from history without them; not for gear variants
  h = addHour({ hours: [0], items: { 1: [100] } }, 3600, { 1: [[100, 3], [120, 4]], '2:7': [[900, 1]] });
  assert.deepEqual(h.units, { 1: [0, 7] });
});

import { label } from './watch.mjs';

test('watch labels: cheap under the week, high at its top', () => {
  const week = [100, 120, 110, 130, 105];
  assert.equal(label(90, week), 'cheap');
  assert.equal(label(100, week), 'normal');
  assert.equal(label(129, week), 'normal');
  assert.equal(label(130, week), 'high');
  assert.equal(label(90, [100, 120]), 'normal'); // too few days to say
});

import { kitCall, kitRows } from './watch.mjs';

test('raid kit: buy at a good price, soon when climbing, else wait', () => {
  const flat = [100, 100, 100, 100, 100];
  const line = Array(48).fill(100);
  assert.equal(kitCall(110, line).call, 'buy'); // over its usual: waiting rarely brings it back (7 Dec)
  assert.equal(kitCall(140, line).call, 'jumped'); // up 40% on a day ago: wait a day
  assert.equal(kitCall(0, line).call, 'none');
});

test('raid kit: mats cost only when every mat is listed', () => {
  const row = (id, now) => ({ id, name: `I${id}`, now, week: [] });
  const rows = [row(13452, 500), row(13465, 100), row(13466, 50)];
  const mongoose = kitRows(rows).find((r) => r.id === 13452).mats;
  assert.equal(mongoose.cost, 2 * 100 + 2 * 50 + 450); // the vial at the vendor's price
  assert.equal(kitRows(rows.slice(0, 2)).find((r) => r.id === 13452).mats.cost, 0);
});

import { updateFloods, backInDays } from './floods.mjs';

test('floods: start at double the listings and a lower price, end when the price is back', () => {
  const week = [200, 210, 220, 200, 215];
  const hour = (now, listed) => [{ id: 1, now, listed, listedUsual: 400, week }];
  let log = updateFloods({ open: {}, done: [] }, hour(110, 1400), 0);
  assert.ok(log.open[1]);
  log = updateFloods(log, hour(150, 900), 86400);
  assert.ok(log.open[1]); // still down
  log = updateFloods(log, hour(195, 450), 3 * 86400);
  assert.deepEqual(log.done, [{ id: 1, start: 0, days: 3, back: true }]);
  assert.equal(backInDays(log), null); // one isn't enough to say
  log.done.push({ id: 2, days: 2, back: true }, { id: 3, days: 5, back: true });
  assert.equal(backInDays(log), 3);
  assert.deepEqual(updateFloods({ open: {}, done: [] }, hour(190, 1400), 0).open, {}); // price held
});

import { updateCalls, summary } from './calls.mjs';

test('calls: noted once a day, checked 3 and 7 days on', () => {
  const D = 86400;
  let log = updateCalls({ open: [], done: [] }, [{ id: 1, call: 'cheap', price: 100 }], {}, 0);
  log = updateCalls(log, [{ id: 1, call: 'cheap', price: 100 }], {}, 3600); // same day: once
  assert.equal(log.open.length, 1);
  log = updateCalls(log, [], { 1: 120 }, 3 * D);
  assert.equal(log.open[0].after3, 120);
  log = updateCalls(log, [], { 1: 90 }, 7 * D);
  assert.deepEqual(log.done, [{ id: 1, call: 'cheap', price: 100, day: 0, after3: 120, after7: 90 }]);
  const s = summary(log).cheap;
  assert.deepEqual([s.right3, s.checked3, s.right7, s.checked7, s.change7], [1, 1, 0, 1, -0.1]);
});

import { usualPrice, fromHours } from './watch.mjs';

test('usual price: two weeks, recent days count more, one odd day does not move it', () => {
  assert.equal(usualPrice([300, 300]), 0); // too few days
  assert.equal(usualPrice(Array(14).fill(320)), 320);
  // A slow slide (Essence of Earth): the old high days count less than the recent ones
  const slide = [380, 375, 370, 360, 350, 340, 335, 330, 325, 322, 320, 318, 315, 312];
  assert.ok(usualPrice(slide) < 340);
  // One spike day does nothing
  assert.equal(usualPrice([320, 320, 320, 320, 320, 320, 900]), 320);
});

test('hours: 14 days of prices, the week for the line, the most listed in 3 days', () => {
  const hours = [];
  for (let d = 1; d <= 16; d++) {
    const day = `2026-11-${String(d + 10).padStart(2, '0')}`;
    hours.push([`${day}T10`, 100 + d, d === 15 ? 950 : 200], [`${day}T11`, 100 + d, 200]);
  }
  const h = fromHours(hours, '2026-11-26T11:30:00Z');
  assert.equal(h.days.length, 14); // the 26th is today: left out
  assert.equal(h.week.length, 7);
  assert.equal(h.days.at(-1), 115);
  assert.equal(h.peak, 950);
});

import { isClearing } from './floods.mjs';

test('flood clearing: was flooded, much of it gone, the price still low', () => {
  const essence = { now: 25000, usual: 35000, listed: 418, listedUsual: 225, listedPeak: 1137 };
  assert.equal(isClearing(essence), true);
  assert.equal(isClearing({ ...essence, listed: 923, listedPeak: 923 }), false); // still flooding
  assert.equal(isClearing({ ...essence, listed: 968, listedUsual: 130, listedPeak: 1924 }), false); // half gone, still 7x (Mojo)
  assert.equal(isClearing({ ...essence, now: 31000 }), false); // the price has nearly caught up (89%)
  assert.equal(isClearing({ ...essence, listedPeak: 350 }), false); // never was a flood
});

import { holdFlips } from './watch.mjs';
import { parseCsv } from './tsm.mjs';

test('tsm files: numbers by item, names with commas in quotes', () => {
  const csv = 'itemId,name,avgSalePrice,saleRate,soldPerDay,updatedAt\n7076,Essence of Earth,36480,0.455,127.4,2026-12-03T01:02:23Z\n1,"Oil, Brilliant",5,0.5,2,x\n';
  assert.deepEqual(parseCsv(csv), { 7076: { avgSalePrice: 36480, saleRate: 0.455, soldPerDay: 127.4 }, 1: { avgSalePrice: 5, saleRate: 0.5, soldPerDay: 2 } });
});

test('hold flips: cheap, sells well, worth the wait; not while a flood grows', () => {
  const rules = { cut: 0.05, minProfit: 10000 };
  const essence = { id: 7076, name: 'Essence of Earth', now: 25000, usual: 35000, label: 'cheap', clearing: true, flood: { days: null },
    sales: { avg: 36480, perDay: 127.4, rate: 0.455 } };
  const [f] = holdFlips([essence], rules);
  assert.equal(f.units, 12); // a tenth of a day's sales, under 50g
  assert.equal(f.usual, 35000); // the lower of usual and the sale average
  assert.equal(f.profit, Math.round(12 * (35000 * 0.95 - 25000)));
  assert.equal(holdFlips([{ ...essence, clearing: false }], rules).length, 0); // flood still growing
  assert.equal(holdFlips([{ ...essence, sales: { ...essence.sales, rate: 0.2 } }], rules).length, 0); // barely sells
  assert.equal(holdFlips([{ ...essence, now: 31000 }], rules).length, 0); // not worth holding
  assert.equal(holdFlips([{ ...essence, label: 'normal' }], rules).length, 0);
  assert.equal(holdFlips([{ ...essence, clearing: false, flood: null, listed: 968, listedUsual: 130 }], rules).length, 0); // 7x listed, not logged yet
  assert.deepEqual(f.why, ['the flood is selling off', '29% under its usual', 'about 127 sell a day', '46% of listings sell']);
  // A slow slide with units piled up: left out; a sharp drop, or not piled up, stays
  const slid = { ...essence, listed: 400, listedUsual: 200 };
  assert.equal(holdFlips([{ ...slid, slide: 0.95 }], rules).length, 0);
  assert.equal(holdFlips([{ ...slid, slide: 0.8 }], rules).length, 1); // a sharp drop: bought back
  assert.equal(holdFlips([{ ...slid, slide: 0.95, listed: 250 }], rules).length, 1); // not piled up
});

import { holdingRows, notHeld } from './watch.mjs';

test('holdings: sell once it is back, hold while under or flooded, no more hold flips for them', () => {
  const rules = { cut: 0.05 };
  const essence = { id: 7076, name: 'Essence of Earth', now: 25000, usual: 35000, listed: 418, listedUsual: 225, clearing: true, sales: { avg: 36480 } };
  const mojo = { id: 12804, name: 'Powerful Mojo', now: 9100, usual: 20500, listed: 968, listedUsual: 130, flood: { days: null }, sales: { avg: 21411 } };
  const held = [{ id: 7076, units: 10, paid: 27000 }, { id: 12804, units: 21, paid: 9900 }];
  const [e, m] = holdingRows([essence, mojo], held, rules);
  assert.deepEqual([e.call, e.usual, e.profit], ['hold', 35000, Math.round(10 * (35000 * 0.95 - 27000))]);
  assert.equal(m.call, 'hold');
  assert.match(m.why[0], /flooded/);
  const [back] = holdingRows([{ ...essence, now: 36000 }], held, rules);
  assert.deepEqual([back.call, back.usual, back.units], ['half', 36000, 5]); // half, at the price now
  const [jump] = holdingRows([{ ...essence, now: 47500 }], held, rules); // 4g75 against 3g50: a jump
  assert.deepEqual([jump.call, jump.units, jump.usual], ['sell', 10, 47500]);
  assert.equal(holdingRows([{ ...essence, now: 36000, label: 'high' }], held, rules)[0].call, 'sell'); // cheap then, high now
  // Cut the loss: never back above what was paid; not into a dip or a growing flood, until a week
  const cutRow = (h, r, today) => holdingRows([r], [h], rules, today)[0];
  const dear = { id: 7076, units: 10, paid: 36000, bought: '2026-12-03' };
  assert.equal(cutRow(dear, essence, '2026-12-04').call, 'hold'); // 2g50 is a dip (71% of 3g50): not then
  const out = { ...essence, now: 30000 };
  assert.equal(cutRow(dear, out, '2026-12-04').call, 'cut'); // 3g50 after the cut is under 3g60 paid
  assert.ok(cutRow(dear, out, '2026-12-04').profit < 0);
  // Take the small win: from day 4, sell when it's no loss after the cut (3g00 → 2g85 over 2g70)
  const week = { id: 7076, units: 10, paid: 27000, bought: '2026-12-03' };
  // Step down: full 3g50 to day 2; day 3 half way to no loss (2g84 21c): 3g17 11c; day 4 no loss
  const wait = cutRow(week, out, '2026-12-05');
  assert.deepEqual([wait.call, wait.usual], ['hold', 35000]);
  const step = cutRow(week, out, '2026-12-06');
  assert.deepEqual([step.call, step.usual], ['hold', 31711]); // 3g00 isn't there yet
  const there = cutRow(week, { ...out, now: 32000 }, '2026-12-06');
  assert.deepEqual([there.call, there.units], ['sell', 10]); // all of it: a step down isn't a climb
  assert.equal(cutRow(week, { ...out, now: 32000 }, '2026-12-05').call, 'hold'); // day 2: not yet
  const small = cutRow(week, out, '2026-12-07');
  assert.deepEqual([small.call, small.units, small.usual], ['sell', 10, 30000]);
  assert.ok(small.profit > 0);
  assert.equal(cutRow(week, { ...out, now: 28000 }, '2026-12-07').call, 'hold'); // 2g80 → 2g66: a loss, not yet
  assert.equal(cutRow(week, essence, '2026-12-09').call, 'hold'); // day 6, in a dip
  assert.equal(cutRow(week, essence, '2026-12-10').call, 'cut'); // a week: out, dip or not
  const mojoHeld = { id: 12804, units: 21, paid: 9900, bought: '2026-12-03' };
  assert.equal(cutRow(mojoHeld, mojo, '2026-12-09').call, 'hold'); // still flooded: not yet
  assert.equal(cutRow(mojoHeld, mojo, '2026-12-10').call, 'cut'); // a week: out, flood or not
  // A plan: its own price and day; never cut before that day
  const lotus = { id: 248822, now: 91000, usual: 66800, listed: 536, listedUsual: 353, sales: { avg: 70000 } };
  const plan = { id: 248822, units: 5, paid: 88989, bought: '2026-12-04', sellAt: 110000, until: '2026-12-23' };
  const p1 = cutRow(plan, lotus, '2026-12-04');
  assert.deepEqual([p1.call, p1.usual], ['hold', 110000]);
  assert.equal(cutRow(plan, { ...lotus, now: 112000 }, '2026-12-10').call, 'half');
  // Half sold: ride while it climbs, sell the rest 10% off its high; never over a vendor's 45g
  const rest = { ...plan, units: 3, soldHalf: true };
  const ride = holdingRows([{ ...lotus, now: 140000 }], [rest], rules, '2026-12-12', { 248822: 140000 })[0];
  assert.deepEqual([ride.call, ride.usual], ['ride', 126000]);
  assert.equal(holdingRows([{ ...lotus, now: 125000 }], [rest], rules, '2026-12-13', { 248822: 140000 })[0].call, 'sell');
  assert.equal(cutRow({ ...plan, sellAt: 600000 }, lotus, '2026-12-04').usual, 450000);
  assert.equal(cutRow(plan, lotus, '2026-12-23').call, 'cut'); // the day came, and it isn't there
  // Raid kit stock: kept whatever the price, worth now against paid (no cut)
  const kept = cutRow({ id: 248822, units: 5, paid: 88989, bought: '2026-12-04', keep: true }, { ...lotus, now: 60000 }, '2026-12-30');
  assert.deepEqual([kept.call, kept.units, kept.usual, kept.profit], ['keep', 5, 60000, 5 * (60000 - 88989)]);
  assert.equal(notHeld([{ id: 7076, hold: true }, { id: 1, hold: true }, { id: 7076 }], held).length, 2);
});

import { riskOf, offered } from './risk.mjs';

test('risk: the riskiest reason decides, in plain words', () => {
  const sells = { avg: 36000, perDay: 300, rate: 0.6 };
  assert.equal(riskOf({ units: 5, usual: 35000, lasted: true }, sells).level, 'low');
  assert.equal(riskOf({ units: 5, usual: 35000, lasted: false }, sells).level, 'medium'); // may be gone
  assert.equal(riskOf({ units: 50, usual: 35000, lasted: true }, sells).level, 'low'); // the amount is the user's call (7 Dec)
  assert.equal(riskOf({ units: 5, usual: 35000, hold: true }, sells).level, 'medium');
  assert.deepEqual(riskOf({ units: 1, usual: 35000 }, { avg: 36000, perDay: 4, rate: 0.6 }), { level: 'high', why: ['sells slowly: about 4 a day across EU'] });
  assert.equal(riskOf({ units: 1, usual: 35000 }, null).level, 'high');
  // Only low risk and unrated are offered
  assert.deepEqual([{ risk: { level: 'high' } }, { risk: { level: 'medium' } }, { risk: { level: 'low' } }, {}].map(offered), [false, false, true, true]);
});

test('flips: lasted when it was as cheap an hour ago', () => {
  let h = { hours: [], items: {} };
  for (let i = 0; i < 74; i++) h = addHour(h, 1000000 + i * 3600, { 1: [[i === 73 ? 10000 : 20000, 50]] });
  const { flips } = findDeals({ 1: [[10000, 5]] }, h, items);
  assert.equal(flips[0].lasted, true);
});

import { callsNow } from './calls.mjs';

test('calls: rising for any watch item climbing all week and still up today, once each', () => {
  const up = { id: 5, now: 160, label: 'high', week: [94, 93, 95, 110, 131, 151, 149] };
  const fell = { ...up, id: 6, now: 140 }; // under yesterday: not still rising
  const calls = callsNow([up, fell], [{ id: 5, call: 'soon', now: 160 }]);
  assert.deepEqual(calls.filter((c) => c.call === 'rising').map((c) => c.id), [5]);
});

import { weekTiming, partOfWeek } from './watch.mjs';

test('week timing: cheapest and dearest part of the week, in CET waking hours', () => {
  assert.equal(partOfWeek(new Date('2026-12-06T19:00:00Z')), 'Sunday evening'); // 20:00 CET
  assert.equal(partOfWeek(new Date('2026-12-06T02:00:00Z')), null); // 03:00: asleep
  // Two weeks, hourly: 100 most of the time, 94 Sunday evenings, 106 Wednesday afternoons
  const rows = [];
  for (let t = Date.parse('2026-11-20T00:00:00Z'); t < Date.parse('2026-12-04T00:00:00Z'); t += 3600000) {
    const part = partOfWeek(new Date(t));
    rows.push([new Date(t).toISOString().slice(0, 13), part === 'Sunday evening' ? 94 : part === 'Wednesday afternoon' ? 106 : 100, 10]);
  }
  const both = { 1: rows, 2: rows.map(([h, p, q]) => [h, p * 2, q]) };
  assert.deepEqual(weekTiming(both, [1, 2]), { cheap: { part: 'Sunday evening', off: -6 }, dear: { part: 'Wednesday afternoon', off: 6 } });
  const flat = { 1: rows.map(([h, , q]) => [h, 100, q]) };
  assert.equal(weekTiming(flat, [1]), null); // nothing worth waiting for
});

import { slotOf, addToRecord, predict, updateTiming, timingSummary } from './weekparts.mjs';

test('weekly timing: parts of the week in CET, calls made Monday morning, checked after Sunday', () => {
  const at = (iso) => Date.parse(iso) / 1000;
  assert.deepEqual(slotOf(at('2026-11-30T08:00:00Z')), { week: '2026-11-30', slot: 0 }); // Mon 09:00
  assert.deepEqual(slotOf(at('2026-12-06T20:00:00Z')), { week: '2026-11-30', slot: 20 }); // Sun 21:00
  assert.equal(slotOf(at('2026-12-01T02:00:00Z')), null); // night
  // Three weeks, every waking hour: item 1 at 80 Monday mornings, 120 Wednesday afternoons, 100 else
  let rec = { weeks: {}, cur: null };
  const price = (s) => (s === 0 ? 80 : s === 7 ? 120 : 100);
  for (let t = at('2026-11-16T00:00:00Z'); t < at('2026-12-07T00:00:00Z'); t += 3600) {
    const s = slotOf(t);
    rec = addToRecord(rec, t, s ? { 1: price(s.slot), 2: 100 } : {});
  }
  assert.equal(rec.weeks['2026-11-23'][1][0], 80);
  const calls = predict(rec, '2026-11-30');
  assert.deepEqual(calls.map((c) => [c.id, c.buy, c.sell]), [[1, 0, 7]]); // item 2 never moves
  assert.equal(calls[0].gain, 0.42); // 120 x 0.95 / 80, to the percent
  // The log: calls only in the week's first part; checked once the next week has started
  let log = updateTiming({ open: {}, done: [] }, rec, at('2026-11-30T10:00:00Z'));
  assert.equal(log.open['2026-11-30'].length, 1);
  assert.deepEqual(updateTiming({ open: {}, done: [] }, rec, at('2026-12-01T10:00:00Z')).open, {}); // Tuesday: too late
  log = updateTiming(log, rec, at('2026-12-07T08:00:00Z'));
  assert.deepEqual([log.done[0].real, log.done[0].week], [0.43, '2026-11-30']);
  assert.deepEqual(timingSummary(log), { checked: 1, won: 1, middle: 0.43, predicted: 0.42 });
});

import { safePrice } from './watch.mjs';

test('the price to count on: the usual, or lower after a fortnight that swung wide', () => {
  // Mojo, 20 Nov to 3 Dec: a cheap week, then a dear one
  const mojo = [12200, 11000, 10600, 10000, 11300, 13300, 19100, 21500, 25000, 21600, 23200, 20500, 22500, 16000];
  assert.equal(safePrice(mojo, 19700), 13300);
  const steady = [34000, 35000, 36000, 37000, 46000, 45000, 36000]; // Essence of Earth: 3g40–4g60
  assert.equal(safePrice(steady, 35000), 35000);
  assert.equal(safePrice(mojo.slice(0, 5), 11000), 11000); // too few days: the usual
});

import { snapshot, boughtSince, tradeOf } from './sales.mjs';

test('bought: long auctions gone at or under the cheapest left; dearer ones may be undercut cancels', () => {
  const key = (a) => String(a.item.id);
  const last = { ts: 0, auctions: snapshot([
    { id: 1, item: { id: 7 }, quantity: 5, unit_price: 300, time_left: 'LONG' }, // bought
    { id: 2, item: { id: 7 }, quantity: 4, unit_price: 347, time_left: 'VERY_LONG' }, // cancelled to undercut
    { id: 3, item: { id: 7 }, quantity: 9, unit_price: 290, time_left: 'SHORT' }, // may have expired
    { id: 4, item: { id: 8 }, quantity: 2, unit_price: 100, time_left: 'LONG' }, // the last of item 8: bought
    { id: 5, item: { id: 7 }, quantity: 1, unit_price: 310, time_left: 'LONG' }, // still there
  ], key) };
  const now = { ts: 3600, auctions: snapshot([
    { id: 5, item: { id: 7 }, quantity: 1, unit_price: 310, time_left: 'LONG' },
    { id: 6, item: { id: 7 }, quantity: 4, unit_price: 344, time_left: 'VERY_LONG' },
  ], key) };
  last.auctions[9] = ['7', 305, 10, 1]; // 10 at 3g05, 6 of them bought
  now.auctions[9] = ['7', 305, 4, 1];
  assert.deepEqual(boughtSince(last, now, { 7: 305 }), { bought: { 7: 11, 8: 2 }, cancelled: { 7: 4 } });
  assert.equal(boughtSince(last, { ...now, ts: 4 * 3600 }, { 7: 305 }), null); // too long between
  assert.equal(boughtSince(null, now, {}), null);
  const h = addHour({ hours: [0], items: { 7: [300] } }, 3600, { 7: [[310, 1]] }, 14, { bought: { 7: 5 }, cancelled: { 7: 4 } });
  assert.deepEqual([h.sold, h.cancelled, h.told], [{ 7: [0, 5] }, { 7: [0, 4] }, [0, 1]]);
  // Three days of hours: each hour 2 bought and 6 taken down, 40 up: an undercut war
  let w = { hours: [], items: {} };
  for (let i = 0; i < 72; i++) w = addHour(w, i * 3600, { 7: [[300, 40]] }, 14, i ? { bought: { 7: 2 }, cancelled: { 7: 6 } } : null);
  assert.deepEqual(tradeOf(w, '7'), { boughtPerDay: 48, cancelledPerDay: 144, churn: 0.75, turnover: 1.2 });
  assert.equal(tradeOf(addHour({ hours: [], items: {} }, 0, { 7: [[300, 40]] }), '7'), null); // too few hours told
  assert.equal(riskOf({ units: 5, usual: 300, trade: { churn: 0.85, boughtPerDay: 48 } }, { avg: 300, perDay: 500, rate: 0.5 }).level, 'high');
});

import { daysToSell } from './sales.mjs';

test('days to sell: what is under the price goes first, at the pace bought here', () => {
  const prices = [[300, 50], [320, 30], [350, 100], [400, 20]];
  assert.equal(daysToSell(prices, 350, 10, 40), 2.3); // 80 under 3g50, plus 10 held, at 40 a day
  assert.equal(daysToSell(prices, 350, 50, 40, true), 2); // a flip: the 50 bought are among the 80 under
  assert.equal(daysToSell(prices, 300, 10, 40), 0.3); // at the cheapest: just yours
  assert.equal(daysToSell(prices, 350, 10, 0), null); // no pace yet
  assert.equal(riskOf({ units: 5, usual: 350, days: 9 }, { avg: 350, perDay: 500, rate: 0.5 }).level, 'high');
  assert.equal(riskOf({ units: 5, usual: 350, days: 4 }, { avg: 350, perDay: 500, rate: 0.5 }).level, 'high'); // over 3 days: sold too late (14 Dec)
  assert.equal(riskOf({ units: 5, usual: 350, days: 2.5 }, { avg: 350, perDay: 500, rate: 0.5 }).level, 'medium');
});

import { slideOf, capToPace } from './sales.mjs';

test('slide: the last 3 hours against 6 hours before; buys capped at 2 days of buying here', () => {
  const history = { items: { 7: [400, 410, 390, 0, 0, 0, 380, 370, 372] } };
  assert.equal(slideOf(history, '7'), 0.93); // 372 over 400
  assert.equal(slideOf({ items: { 7: [0, 0, 0, 380] } }, '7'), null);
  // A flip of 100 at up to 2g50, 20 bought a day here: the cheapest 40
  const flip = { id: 7, units: 100, cost: 23000, maxPrice: 250, usual: 400 };
  const prices = [[200, 30], [240, 30], [250, 40], [300, 5]];
  const c = capToPace(flip, prices, 20, 0.05);
  assert.deepEqual([c.units, c.cost, c.maxPrice, c.of], [40, 30 * 200 + 10 * 240, 240, 100]);
  assert.equal(c.profit, Math.round(40 * 400 * 0.95 - 8400));
  assert.equal(capToPace(flip, prices, null, 0.05), flip); // no pace yet: as it was
  assert.equal(capToPace(flip, prices, 60, 0.05), flip); // sells fast enough
  const hold = capToPace({ hold: true, units: 12, maxPrice: 25000, usual: 35000, why: ['29% under its usual'] }, [], 3.4, 0.05);
  assert.deepEqual([hold.units, hold.cost], [6, 150000]);
  assert.deepEqual(hold.why, ['29% under its usual', '6 of 12 cheap: about 2 days of what sells here']);
});

test('flips: only goods people use up; no gear, junk, recipes, smelted bars, or items of unknown class', () => {
  let h = { hours: [], items: {} };
  const steady = Object.fromEntries([4, 5, 6, 7, 8].map((id) => [id, [[400000, 5]]]));
  for (let i = 0; i < 15; i++) h = addHour(h, 1000000 + i * 3600, steady);
  const cheap = Object.fromEntries([4, 5, 6, 7, 8].map((id) => [id, [[40000, 5]]]));
  assert.equal(findDeals(cheap, h, items).flips.length, 0);
});

import { lineOf, LINE_HOURS } from './sales.mjs';

test('line: a week hour by hour, each the middle of 3 hours, ending this hour; gaps carry on', () => {
  const hourOf = (k) => new Date(Date.UTC(2026, 11, 5, 10) - k * 3600000).toISOString().slice(0, 13);
  const hours = Array.from({ length: 200 }, (_, i) => [hourOf(199 - i), 300, 10]); // oldest first
  hours[190][1] = 50; // one odd cheap hour: smoothed away
  hours.splice(195, 1); // an hour not listed: carries the last
  hours[hours.length - 1][1] = 280;
  const line = lineOf(hours, hourOf(0));
  assert.equal(line.length, LINE_HOURS);
  assert.ok(line.every((p) => p >= 280));
  assert.equal(line.at(-1), 300); // the middle of 300, 300, 280
  assert.equal(lineOf(hours.slice(-5), hourOf(0)), null); // under 12 hours
  assert.equal(lineOf([], hourOf(0)), null);
});

import { boughtRows } from './watch.mjs';
test('Bought: no call unless it says sell, the newest first; sold now after the cut, raid kit stock without it', () => {
  const rows = [{ id: 1, name: 'Mojo', now: 9000, label: 'cheap' }, { id: 2, name: 'Lotus', now: 100000 }];
  const holdings = [
    { id: 1, units: 21, paid: 9900, bought: '2026-12-03' },
    { id: 2, units: 5, paid: 88989, bought: '2026-12-04', keep: true },
    { id: 3, name: 'Gone', units: 2, paid: 500, bought: '2026-12-01' },
  ];
  const out = boughtRows(rows, holdings, { cut: 0.05 }, '2026-12-04');
  assert.deepEqual(out.map((r) => r.id), [2, 1, 3]);
  assert.equal(out[1].profit, Math.round(21 * (9000 * 0.95 - 9900))); // a loss
  assert.equal(out[0].profit, 5 * (100000 - 88989));
  assert.equal(out[2].profit, null); // nobody selling it now
  assert.equal(out[2].name, 'Gone');
  assert.ok(out.every((r) => !('call' in r)));
});

import { freshDip } from './sales.mjs';

test('cheap: a dip against its 3 days too, not a new level', () => {
  const line = [4400, 4380, 4390, 4400];
  assert.equal(freshDip({ now: 4390, line }), false); // salt, flat for 3 days at its low: 0%
  assert.equal(freshDip({ now: 4100, line }), true); // 6% under its 3 days
  assert.equal(freshDip({ now: 4390 }), true); // no line yet: the week decides
  assert.equal(freshDip({ now: 4390, line: [...Array(96).fill(5000), ...line] }), true); // the 3 days, not the week before them
});

import { steady } from './sales.mjs';

test('steady: a full week within 15% of its middle; left off Watch until it moves', () => {
  const week = Array.from({ length: LINE_HOURS }, (_, i) => 4400 + (i % 10) * 40); // 4400–4760
  assert.equal(steady(week), true);
  assert.equal(steady([...week.slice(1), 3400]), false); // dropped 25%: it moved
  assert.equal(steady(week.slice(-72)), false); // under a week: can't tell
  assert.equal(steady(null), false);
});

import { recentUsual } from './deals.mjs';
test('the usual leans on recent days: a week at 100 after a week at 200 reads near 100', () => {
  const hours = [...Array(168).fill(200), ...Array(168).fill(100)];
  const u = recentUsual(hours);
  assert.ok(u === 100, `usual ${u}`);
  assert.equal(recentUsual(Array(30).fill(100)), 0); // under 3 days: left to the plain median
});

import { holdsEarned } from './calls.mjs';
test('hold buys wait until the cheap call has proved itself in the log', () => {
  const c = (n, right) => Array.from({ length: n }, (_, i) => ({ id: i, call: 'cheap', price: 100, day: 1, after3: i < right ? 110 : 90 }));
  assert.equal(holdsEarned({ open: c(21, 11), done: [] }), false); // 7 Dec: about half
  assert.equal(holdsEarned({ open: c(20, 18), done: [] }), false); // too few
  assert.equal(holdsEarned({ open: c(40, 28), done: [] }), true);  // 70% of 40
});

import { jumpOf } from './watch.mjs';
test('a holding up 30% on a day ago says sell now', () => {
  const line = Array(48).fill(100);
  assert.equal(jumpOf(140, line), 0.4);
  assert.equal(jumpOf(125, line), 0);
  assert.equal(jumpOf(140, line.slice(0, 10)), 0); // too short to tell
});

test('a buy never counts on selling over a vendor price (Black Lotus at 45g)', () => {
  let h = { hours: [], items: {} };
  for (let i = 0; i < 75; i++) h = addHour(h, 1000000 + i * 3600, { 13468: [[600000, 5]] }); // usual 60g
  const lotus = { 13468: { name: 'Black Lotus', quality: 'uncommon', sell: 1000, cls: 7 } };
  // 40g is 67% of its 60g usual, but 89% of the 45g vendor price: not a buy
  assert.equal(findDeals({ 13468: [[400000, 5]] }, h, lotus).flips.length, 0);
  assert.equal(findDeals({ 13468: [[300000, 5]] }, h, lotus).flips[0].usual, 450000);
});

test('Bought: the odd row that should sell says so; held a week, it sells whatever the price', () => {
  const rows = [{ id: 1, name: 'Mojo', now: 9000, usual: 12000, week: [] }];
  const h = [{ id: 1, units: 21, paid: 9900, bought: '2026-12-03' }];
  assert.ok(!('call' in boughtRows(rows, h, { cut: 0.05 }, '2026-12-05')[0])); // day 2, under where it sells: hold
  assert.equal(boughtRows(rows, h, { cut: 0.05 }, '2026-12-10')[0].call, 'cut'); // day 7
  const back = [{ ...rows[0], now: 12500 }];
  assert.equal(boughtRows(back, h, { cut: 0.05 }, '2026-12-05')[0].call, 'half'); // got there
  assert.ok(!('call' in boughtRows(rows, [{ ...h[0], keep: true }], { cut: 0.05 }, '2026-12-10')[0])); // kit stock: kept
});

test('no buys worth copper: at least 1g each and 20s profit each; never Waylaid Crates or writs', () => {
  let h = { hours: [], items: {} };
  for (let i = 0; i < 75; i++) h = addHour(h, 1000000 + i * 3600, { 20: [[1000, 500]], 21: [[30000, 10]], 22: [[50000, 10]], 23: [[40000, 10]] });
  const its = {
    20: { name: 'Linen Cloth', quality: 'common', cls: 7 },
    21: { name: 'Waylaid Crate: Expert Parts', quality: 'common', cls: 7 },
    22: { name: 'Elemental Fire', quality: 'common', cls: 7 },
    23: { name: 'Craftsman\u2019s Writ - Thick Leather', quality: 'common', cls: 7 },
  };
  // 10s usual, bought at 5s: 500 of them would make 21g, but 4s75 each is copper work
  const { flips } = findDeals({ 20: [[500, 500]], 21: [[15000, 10]], 22: [[30000, 10]], 23: [[20000, 10]] }, h, its);
  assert.deepEqual(flips.map((f) => f.name), ['Elemental Fire']);
});

test('no buy in a flood: listings piled 1.2x over their week (Essence of Earth as Hyjal opened)', () => {
  let h = { hours: [], items: {} };
  for (let i = 0; i < 75; i++) h = addHour(h, 1000000 + i * 3600, { 30: [[26000, 480]], 31: [[26000, 480]] });
  const its = { 30: { name: 'Essence of Earth', quality: 'common', cls: 7 }, 31: { name: 'Essence of Water', quality: 'common', cls: 7 } };
  const now = { 30: [[17400, 400], [26000, 845]], 31: [[17400, 40], [26000, 440]] };
  assert.deepEqual(findDeals(now, h, its).flips.map((f) => f.name), ['Essence of Water']);
  assert.equal(flooded(undefined, now[30], 1.2), false); // no units known yet: no call
});

import { wholeDays, dayRecord } from './daily.mjs';
test('daily record: whole UTC days only, mats and consumables, sold when every hour was told', () => {
  const day = 1765324800; // 2025-12-10 00:00 UTC
  let h = { hours: [], items: {} };
  for (let i = 0; i < 30; i++) {
    h = addHour(h, day + i * 3600, { 1: [[20000 + i, 10]], 4: [[5000, 1]], '1:99': [[1, 1]] }, 14, { bought: { 1: 2 }, cancelled: {} });
  }
  assert.deepEqual(wholeDays(h.hours, day + 30 * 3600), [day]); // the 6 hours of the 11th aren't a day yet
  const rec = dayRecord(h, day, items);
  assert.equal(rec.day, '2025-12-10');
  assert.deepEqual(Object.keys(rec.items), ['1']); // no gear (4), no gear variants
  assert.deepEqual(rec.items[1], [20012, 20000, 20023, 10, 48]);
  h.told[0] = 0; // an hour that couldn't be told: sold unknown
  assert.equal(dayRecord(h, day, items).items[1][4], -1);
});

test('raid kit: two hunter kits, melee and ranged', () => {
  const ids = [12404, 20747, 12820, 13452, 13444, 250341, 9206, 12217, 274275];
  const kit = kitRows(ids.map((id) => ({ id, name: String(id), now: 100 })));
  const inKit = (k) => kit.filter((r) => r.kits.includes(k)).map((r) => r.id).sort();
  assert.deepEqual(inKit('melee'), [12404, 12820, 13452, 9206, 12217, 274275].sort()); // stone, Firewater, Mongoose, Strength, chili, Natural Precision: no mana (Resourcefulness)
  assert.deepEqual(inKit('ranged'), [13444, 13452, 20747, 250341].sort()); // Lesser Mana Oil, Major Mana, Mageblood; no Strength or chili
  // In groups, in the kit's order: elixirs, potions, the weapon, the rest
  assert.deepEqual([...new Set(kit.map((r) => r.group))], ['Flask', 'Elixirs', 'Potions', 'Food', 'Stones', 'Oils', 'Other']);
});

test('raid kit: of two firewaters, only the cheaper shows, crafting counted', () => {
  const rows = (distilled, sage, grom) => [
    { id: 12820, name: 'Winterfall Firewater', now: 8100 },
    { id: 246948, name: 'Distilled Firewater', now: distilled },
    { id: 3819, name: 'Wintersbite', now: sage },
    { id: 8846, name: 'Gromsblood', now: grom },
  ];
  const shown = (r) => kitRows(r).filter((k) => k.or === 'firewater').map((k) => k.name);
  assert.deepEqual(shown(rows(32800, 3900, 8400)), ['Winterfall Firewater']); // 0g81 against 3g28 (2g40 to craft, 4 + 1 from 11 Dec)
  assert.deepEqual(shown(rows(32800, 1000, 1000)), ['Distilled Firewater']); // its mats fall: craft it for 0g50 (4 + 1 at 0g10, a vial)
  assert.deepEqual(shown(rows(0, 3900, 8400)), ['Winterfall Firewater']); // none listed and dear to craft
  assert.deepEqual(shown(rows(8500, 1000, 2960)), ['Winterfall Firewater']); // a 0g70 craft saves only 15s on its 0g85 listing: not worth crafting, and 0g85 is dearer than 0g81
});

test('other houses: a cheap raid item falling on two of four houses is a change for everyone, not a dip', async () => {
  const { fallsElsewhere, fallingEverywhere, cheapEverywhere } = await import('./houses.mjs');
  const real = globalThis.fetch;
  let n = 0;
  // Gromsblood down 25% on the first two houses, 5% on the rest; Black Lotus down on one only; a variant ignored
  globalThis.fetch = async () => {
    n += 1;
    // market value now: Titans 20g on every house (week 30g: a third under), Lotus 10g (week 10g)
    const rows = [[8846, '', n <= 2 ? -25 : -5, 700], [13468, '', n === 1 ? -30 : 2, 100000], [13468, '12', -50, 1], [13510, '', null, 200000]];
    return { ok: true, json: async () => ({ fields: ['id', 'bkey', 'chg24', 'mkt'], rows }) };
  };
  try {
    const week = { 13510: 300000, 13468: 100000 };
    const falls = await fallsElsewhere([8846, 13468, 13510], [week, week, week, week], 0);
    assert.equal(n, 4); // one request a house
    assert.equal(fallingEverywhere(falls, 8846), true);
    assert.equal(fallingEverywhere(falls, 13468), false);
    assert.equal(fallingEverywhere(falls, 13510), false); // no change known
    assert.equal(cheapEverywhere(falls, 13510), true); // a third under its week on all four
    assert.equal(cheapEverywhere(falls, 13468), false); // at its week
    assert.equal(cheapEverywhere(falls, 8846), false); // no week known
    globalThis.fetch = async () => ({ ok: false, status: 503 });
    const none = await fallsElsewhere([8846], null, 0);
    assert.equal(none, null);
    assert.equal(fallingEverywhere(none, 8846), false); // Umbral down: judged on our house alone
  } finally {
    globalThis.fetch = real;
  }
});

test('other houses: each house\'s week is the median of its last 7 whole days, asked once a day', async () => {
  const { panelWeeks } = await import('./houses.mjs');
  const os = await import('node:os');
  const path = await import('node:path');
  const file = path.join(os.tmpdir(), `panel-weeks-${process.pid}.json`);
  const real = globalThis.fetch;
  let n = 0;
  const row = (mkt) => [mkt, mkt, mkt, 50];
  // 9 days, the last today's: the week is days 1–7; today's crash isn't in it; 4 days known is too few
  globalThis.fetch = async () => {
    n += 1;
    return { ok: true, json: async () => ({ days: [0, 1, 2, 3, 4, 5, 6, 7, 8], items: {
      13510: [row(1), row(10), row(20), row(30), row(40), row(50), row(60), row(70), row(1)],
      8846: [null, null, null, null, row(5), row(5), row(5), row(5), row(5)],
    } }) };
  };
  try {
    const weeks = await panelWeeks(file, 1000, 0);
    assert.equal(n, 4);
    assert.equal(weeks[0][13510], 40);
    assert.equal(weeks[0][8846], undefined);
    await panelWeeks(file, 1000 + 3600, 0); // an hour on: from the file
    assert.equal(n, 4);
  } finally {
    globalThis.fetch = real;
    const fs = await import('node:fs/promises');
    await fs.rm(file, { force: true });
  }
});

test('new recipes: a new recipe flags its few-use materials for two weeks, the first day none', async () => {
  const { flagNew, recipeWatch, recipeFlips, NEW_RECIPE } = await import('./recipes.mjs');
  const os = await import('node:os');
  const path = await import('node:path');
  const fs = await import('node:fs/promises');
  const D = 86400;
  const old = [{ spell: 1, name: 'Old Potion', reagents: [[7080, 1], [8925, 1]] }];
  // Essence of Water (7080) in 6 recipes: too many uses to matter. Marefoil (248823): one
  const many = Array.from({ length: 5 }, (_, k) => ({ spell: 10 + k, name: `Enchant ${k}`, reagents: [[7080, 1], [8925, 1]] })); // and a vial in 7
  const flask = { spell: 2, name: 'Flask of Natural Precision', reagents: [[248823, 12], [7080, 1], [8925, 1]] };
  const flagged = flagNew([1, 10, 11, 12, 13, 14], [...old, ...many, flask], {}, 100 * D);
  assert.deepEqual(Object.keys(flagged), ['248823']);
  assert.equal(flagged[248823].recipe, 'Flask of Natural Precision');
  assert.deepEqual(flagNew([1, 2, 10, 11, 12, 13, 14], [...old, ...many, flask], flagged, 113 * D), flagged); // still within two weeks
  assert.deepEqual(flagNew([1, 2, 10, 11, 12, 13, 14], [...old, ...many, flask], flagged, 114 * D), {}); // gone after

  const file = path.join(os.tmpdir(), `recipes-${process.pid}.json`);
  try {
    let asked = 0;
    const get = async () => { asked += 1; return asked === 1 ? [...old, ...many] : [...old, ...many, flask]; };
    assert.deepEqual(await recipeWatch(file, 100 * D, get), {}); // first day: only kept
    assert.deepEqual(await recipeWatch(file, 100 * D + 3600, get), {}); // same day: not asked again
    assert.equal(asked, 1);
    assert.deepEqual(Object.keys(await recipeWatch(file, 101 * D, get)), ['248823']);
    const down = async () => { throw new Error('503'); };
    assert.deepEqual(Object.keys(await recipeWatch(file, 102 * D, down)), ['248823']); // Umbral down: yesterday's
  } finally {
    await fs.rm(file, { force: true });
  }

  const rules = { cut: 0.05, minProfit: 10000, minPrice: 10000, minEach: 2000 };
  const row = (now, usual) => ({ id: 248823, name: 'Marefoil', now, usual, sales: { perDay: 300 } });
  const [buy] = recipeFlips([row(12000, 12000)], flagged, rules);
  assert.equal(buy.usual, 18000); // sells 50% over its usual
  assert.equal(buy.units, Math.floor(NEW_RECIPE.budget / 12000)); // 20g of it
  assert.match(buy.why.join(', '), /new recipe: Flask of Natural Precision/);
  assert.deepEqual(recipeFlips([row(14000, 12000)], flagged, rules), []); // already up 17%: too late
  assert.equal(recipeFlips([row(6000, 6000)], flagged, rules).length, 1); // 0g60: under 1g is fine here (sold at 0g90, 0g86 after the cut: 26s each)
  assert.deepEqual(recipeFlips([row(3000, 3000)], flagged, rules), []); // 0g30: 13s each, under 20s
});

test('new recipes: the rise to sell at is learned from how high flagged materials went', async () => {
  const { learnedRise } = await import('./recipes.mjs');
  const done = (price, after3, after7) => ({ call: 'recipe', price, after3, after7 });
  assert.equal(learnedRise({ done: [done(100, 180, 150), done(100, 400, 300)] }), 1.5); // two seen: the starting guess
  assert.equal(learnedRise({ done: [done(100, 180, 150), done(100, 400, 300), done(100, 110, 130)] }), 1.8); // median of 1.8, 4, 1.3
  assert.equal(learnedRise({ done: [done(100, 100, 90), done(100, 105, 95), done(100, 95, 100)] }), 1.2); // flat: never under +20%
  assert.equal(learnedRise({ done: [done(100, 900, 0), done(100, 800, 0), done(100, 700, 0)] }), 3); // nor over 3x
  assert.equal(learnedRise({ done: [{ call: 'cheap', price: 100, after7: 900 }] }), 1.5); // only recipe calls count
});

test('paper: bought as the page says, sold at the sell-at or on day 3, after the cut; with its windows', async () => {
  const { paperHour, paperSummary, PAPER } = await import('./paper.mjs');
  const H = 3600;
  const prices = new Map();
  const priceOf = (id) => prices.get(id) || 0;
  const step = (l, h, opens = []) => paperHour(l, opens, priceOf, h * H, 0.05);
  // Hour 0: a buy shown (10 at 1g, sell at 1g30), a cheap one not shown (20g stake at 2g)
  let l = step({ open: [], done: [] }, 0, [
    { id: 1, name: 'A', why: 'buy', price: 10000, units: 10, target: 13000 },
    { id: 2, name: 'B', why: 'cheap here', price: 20000, target: 25000 },
  ]);
  assert.equal(l.open[1].units, PAPER.stake / 20000);
  // A still at 1g for 2 hours (the buy window), then up; at its sell-at from hour 5 to hour 7
  prices.set(1, 10000); l = step(l, 1); l = step(l, 2);
  prices.set(1, 11000); l = step(l, 3);
  prices.set(1, 13000); l = step(l, 5);
  prices.set(1, 13500); l = step(l, 6, [{ id: 1, name: 'A', why: 'buy', price: 13500, units: 10, target: 13000 }]); // not doubled
  prices.set(1, 12000); l = step(l, 7);
  const [a] = l.done;
  assert.deepEqual([a.buyUntil / H, a.sellFrom / H, a.sellUntil / H, a.sell], [2, 5, 6, 13000]);
  assert.equal(a.profit, 23500); // 10 × (1g30 less 5%) − 10g
  // Day 3: B never got there; none listed now: sold at its last price, 1g80: 10 × 1g71 − 20g
  prices.set(2, 18000); l = step(l, 8);
  prices.delete(2); l = step(l, 72);
  assert.equal(l.done[1].profit, -29000);
  // A one-hour spike isn't a sale (22 Dec): C jumps 30x for an hour, then back; two hours in a row
  // sell at the lower of the two
  l = step(l, 73, [{ id: 3, name: 'C', why: 'cheap here', price: 300, target: 400 }]);
  prices.set(3, 9000); l = step(l, 74);
  prices.set(3, 350); l = step(l, 75);
  assert.equal(l.done.length, 2);
  assert.equal(l.open.find((t) => t.id === 3).seen, undefined);
  prices.set(3, 500); l = step(l, 76);
  prices.set(3, 450); l = step(l, 77);
  const c = l.open.find((t) => t.id === 3);
  assert.deepEqual([c.sellFrom / H, c.sell], [76, 450]);
  l = { open: l.open.filter((t) => t.id !== 3), done: l.done };
  assert.deepEqual(paperSummary(l), {
    buy: { trades: 1, won: 1, profit: 23500, spent: 100000, spikes: 0, open: 0, openNow: 0 },
    'cheap here': { trades: 1, won: 0, profit: -29000, spent: 200000, spikes: 0, open: 0, openNow: 0 },
  });
  // An old one-hour spike is only counted; an open trade at what it'd make sold now
  const spike = { why: 'buy', units: 10, buy: 100, sell: 9000, sellFrom: 5, sellUntil: 5, profit: 84500 };
  assert.deepEqual(paperSummary({ done: [spike], open: [{ why: 'buy', units: 10, buy: 1000, last: 800 }] }), {
    buy: { trades: 0, won: 0, profit: 0, spent: 0, spikes: 1, open: 1, openNow: -2400 },
  });
});

test('cheap items flip on the profit each, with no price floor (16 Dec: herbs at 0g40)', () => {
  let h = { hours: [], items: {} };
  for (let i = 0; i < 75; i++) h = addHour(h, 1000000 + i * 3600, { 1: [[7000, 900]] });
  // 0g40 against a usual 0g70: 0g26 each after the cut, over the 20s each
  const [mojo] = findDeals({ 1: [[4000, 500]] }, h, items).flips;
  assert.equal(mojo.name, 'Powerful Mojo');
  assert.equal(mojo.profit, 500 * (7000 * 0.95 - 4000));
  // 0g56: 0g10 each, under it
  assert.equal(findDeals({ 1: [[5600, 500]] }, h, items).flips.length, 0);
  // A herb at 0g56 is a buy all the same (22 Dec): 0g10 each, judged on the total
  const herbs = { ...items, 1: { ...items[1], name: 'Dreamfoil' } };
  const [foil] = findDeals({ 1: [[5600, 500]] }, h, herbs).flips;
  assert.equal(foil.name, 'Dreamfoil');
  assert.equal(foil.small, true); // paper traded, not shown (23 Dec)
  assert.equal('small' in mojo, false);
  assert.equal(foil.profit, 500 * (7000 * 0.95 - 5600));
});

test('patch notes: entries, the items they name, and paper trades on a drop after one', async () => {
  const { parseFeed, itemsNamed, patchOpens, patchWatch, PATCH } = await import('./patches.mjs');
  const xml = `<rss><channel>
    <item><title>Hotfix, December 17, 2026</title><link>https://x/#17</link><guid isPermaLink="false">h-17</guid>
      <pubDate>Thu, 17 Dec 2026 12:00:00 GMT</pubDate><description>They double the herbs per node, make mana potions drop more and cut Arthas’ Tears &amp; Swiftstrike Steak.</description></item>
    <item><title>PTR: Build 2</title><guid>p-2</guid><pubDate>Wed, 16 Dec 2026 12:00:00 GMT</pubDate><description>Herbs.</description></item>
  </channel></rss>`;
  const entries = parseFeed(xml);
  assert.equal(entries.length, 2);
  assert.equal(entries[0].guid, 'h-17');
  assert.match(entries[0].text, /Tears & Swiftstrike/);
  const names = { 13463: 'Dreamfoil', 8836: "Arthas' Tears", 13444: 'Major Mana Potion', 250072: 'Swiftstrike Steak', 12404: 'Dense Sharpening Stone', 99: "Craftsman's Writ: Major Mana Potion" };
  // Herbs and mana potions by group, the steak by name, the writ and the stone not
  assert.deepEqual(itemsNamed(entries[0], names), [8836, 13444, 13463, 250072]);

  const at = entries[0].at;
  const log = { patches: [{ guid: 'h-17', at, ids: [8836, 13463] }] };
  const before = (id, day) => (day === '2026-12-16' ? { 8836: 5000, 13463: 9000 }[id] : 0);
  const name = (id) => names[id];
  // Arthas' Tears 30% under the day before: a paper buy to sell at 90% of it; Dreamfoil only 10% under
  const opens = patchOpens(log, (id) => ({ 8836: 3500, 13463: 8100 }[id]), before, name, at + 3600);
  assert.deepEqual(opens, [
    { id: 8836, name: "Arthas' Tears", why: 'patch', price: 3500, target: 4500 },
    { id: 8836, name: "Arthas' Tears", why: 'patch bounce', price: 3500, target: 4200 },
  ]);
  assert.deepEqual(patchOpens(log, () => 3500, before, name, at + (PATCH.days + 1) * 86400), []); // a week on: no more

  const { default: fs } = await import('node:fs/promises');
  const { default: os } = await import('node:os');
  const { default: path } = await import('node:path');
  const file = path.join(os.tmpdir(), `patches-${process.pid}.json`);
  await fs.rm(file, { force: true });
  let asked = 0;
  const get = async () => { asked++; return xml; };
  const first = await patchWatch(file, at + 3600, names, get);
  assert.deepEqual(first.patches.map((p) => p.guid), ['h-17']); // PTR left out
  await patchWatch(file, at + 7200, names, get);
  assert.equal(asked, 1); // not again within 3 hours
  const down = await patchWatch(file, at + 5 * 3600, names, async () => { throw new Error('down'); });
  assert.deepEqual(down.patches.map((p) => p.guid), ['h-17']); // down: the log as it was
  assert.ok(JSON.parse(await fs.readFile(file, 'utf8')).patches.length); // and still written
  await fs.rm(file, { force: true });
});

test('raid kit: falling while over its usual price for what its mats cost now', async () => {
  const { matsRatio, kitRows: rowsOf } = await import('./watch.mjs');
  const mats = [[13465, 2], [13466, 2], [8925, 1]]; // Mongoose: Silversage, Plaguebloom, a vendor vial (450)
  const day = (price, sage, plague) => ({ price, 13465: sage, 13466: plague });
  // A week at 1.10x its mats (2 x 100 + 2 x 50 + 450 = 750)
  const week = Array(6).fill(day(825, 100, 50));
  assert.equal(matsRatio(mats, week), 1.1);
  assert.equal(matsRatio(mats, week.slice(0, 3)), 0); // too few days
  assert.equal(matsRatio(mats, [...week.slice(0, 3), day(1200, 100, 50), day(600, 100, 50)]), 0); // swings: says nothing

  // The herbs halve: mats 600, so about 660; at 825 it's still falling to it
  const rows = (now) => [{ id: 13452, name: 'Mongoose', now, week: [] }, { id: 13465, name: 'Sage', now: 50, week: [] }, { id: 13466, name: 'Plague', now: 25, week: [] }];
  const mongoose = (now) => rowsOf(rows(now), { 13452: 1.1 }).find((r) => r.id === 13452);
  assert.equal(mongoose(825).call, 'falling');
  assert.equal(mongoose(825).fair, 660);
  assert.equal(mongoose(680).call, 'buy'); // there already
  assert.equal(rowsOf(rows(825)).find((r) => r.id === 13452).call, 'buy'); // no usual multiple: no call
});

test('raid kit: when crafting, the mats still falling are waited on', async () => {
  const { kitRows: rowsOf, fellToday } = await import('./watch.mjs');
  const line = (from, to) => [...Array(24).fill(from), ...Array(24).fill(to)];
  assert.equal(fellToday({ now: 80, line: line(100, 80) }).toFixed(2), "-0.20");
  assert.equal(fellToday({ now: 80, line: [100] }), 0); // under a day of hours: nothing said
  // Mongoose: Silversage down 25% since yesterday, Plaguebloom flat
  const rows = [{ id: 13452, name: 'Mongoose', now: 5000, week: [] },
    { id: 13465, name: 'Mountain Silversage', now: 75, line: line(100, 75), week: [] },
    { id: 13466, name: 'Plaguebloom', now: 50, line: line(50, 50), week: [] }];
  assert.deepEqual(rowsOf(rows).find((r) => r.id === 13452).mats.wait, ['Mountain Silversage']);
  rows[1].line = line(90, 75); // down 17%: not a crash, buy it now
  assert.equal(rowsOf(rows).find((r) => r.id === 13452).mats.wait, undefined);
});

test('a hotfix starts the usual price over: the old level is no reason to buy (23 Dec, Blindweed)', async () => {
  const { patchResets } = await import('./patches.mjs');
  const DAY = 86400;
  const at = 20000 * DAY; // a UTC midnight
  assert.deepEqual(patchResets({ patches: [{ at: at - 5 * DAY, ids: [1, 2] }, { at: at - DAY / 2, ids: [1] }] }), { 1: at, 2: at - 4 * DAY });
  assert.deepEqual(patchResets(null), {});
  // 10 days at 6g, then `n` hours at 3g since the hotfix
  const run = (n, price, resets) => {
    let h = { hours: [], items: {} };
    for (let i = -240; i < n; i++) h = addHour(h, at + i * 3600, { 1: [[i < 0 ? 60000 : 30000, 900]] });
    return findDeals({ 1: [[price, 100]] }, h, items, RULES, resets).flips;
  };
  assert.equal(run(100, 41000, {})[0].usual, 60000); // the fault: 4g1 against the old 6g
  assert.equal(run(100, 41000, { 1: at }).length, 0);
  assert.equal(run(100, 20000, { 1: at })[0].usual, 30000); // a real dip under the new level
  assert.equal(run(60, 20000, { 1: at }).length, 0); // under 3 days since: can't tell yet
  assert.equal(run(100, 41000, { 2: at })[0].usual, 60000); // another item's hotfix
});

test('wowsims: the consumables each spec uses, what changed, and only changed files read', async () => {
  const { consumablesIn, simChanges, simWatch, SIM } = await import('./simwatch.mjs');
  const { summary, updateCalls } = await import('./calls.mjs');
  const ts = 'flaskId: Consumables.FlaskOfTheTitans.id,\n  // foodId: Consumables.SagesTea.id,\nelixirIds: [Consumables.ElixirOfTheMongoose.id, Consumables.GiftOfArthas.id]';
  assert.deepEqual(consumablesIn('rogue/dps/presets.ts', ts), ['elixirofthemongoose', 'flaskofthetitans', 'giftofarthas']);
  const siml = 'gear:\n  neck choker\n\nconsumables:\n  flask flask_of_the_titans\n  potions full_moonshine,\n      minor_mana_potion\n  elixir gift_of_arthas,\n      elixir_of_the_mongoose\n\nsim: iterations 1';
  assert.deepEqual(consumablesIn('hunter/dps/defaults.siml', siml), ['elixirofthemongoose', 'flaskofthetitans', 'giftofarthas']);

  const names = { 13510: 'Flask of the Titans', 274275: 'Flask of Natural Precision', 9088: 'Gift of Arthas' };
  const f = (keys) => ({ sha: keys.join(), keys });
  const before = { 'rogue/dps/presets.ts': f(['flaskofthetitans', 'giftofarthas']) };
  // Moved to another file of the same spec: no change; a spec new to the sim: a setup
  const after = { 'rogue/dps/defaults.siml': f(['flaskofnaturalprecision', 'giftofarthas']), 'mage/dps/presets.ts': f(['giftofarthas']) };
  assert.deepEqual(simChanges(before, after, names, 5).map((c) => [c.spec, c.dir, c.id]), [['rogue/dps', 'added', 274275], ['rogue/dps', 'dropped', 13510]]);

  const [fs, os, path] = await Promise.all([import('node:fs/promises'), import('node:os'), import('node:path')]);
  const file = path.join(await fs.mkdtemp(path.join(os.tmpdir(), 'sim-')), 'w.json');
  let asked = [];
  let sha = 'a';
  let text = ts;
  const read = async (url, json) => {
    asked.push(json ? 'tree' : 'file');
    return json ? { tree: [{ type: 'blob', path: 'rogue/dps/presets.ts', sha }, { type: 'blob', path: 'rogue/dps/spec.ts', sha }] } : text;
  };
  const t0 = 1000000;
  assert.deepEqual(await simWatch(file, t0, names, read), []); // the first run only learns
  assert.deepEqual(await simWatch(file, t0 + 3600, names, read), []); // not due
  assert.deepEqual(asked, ['tree', 'file']);
  asked = [];
  await simWatch(file, t0 + SIM.every, names, read);
  assert.deepEqual(asked, ['tree']); // nothing changed: no file read
  sha = 'b'; text = ts.replace('FlaskOfTheTitans', 'FlaskOfNaturalPrecision');
  assert.deepEqual(await simWatch(file, t0 + 2 * SIM.every, names, async () => { throw new Error('403'); }), []); // down
  const news = await simWatch(file, t0 + 2 * SIM.every, names, read);
  assert.deepEqual(news.map((c) => `${c.dir} ${c.id}`), ['added 274275', 'dropped 13510']);

  // The calls: added is right when the price went up, dropped when it went down
  const D = 86400;
  let log = updateCalls({ open: [], done: [] }, [{ id: 1, call: 'sim added', price: 100 }, { id: 2, call: 'sim dropped', price: 100 }], {}, 10 * D);
  log = updateCalls(log, [], { 1: 120, 2: 80 }, 13 * D);
  assert.deepEqual([summary(log)['sim added'].right3, summary(log)['sim dropped'].right3], [1, 1]);
});

test('raid weekend: Marefoil and Demonsage bought Friday or Saturday unless dear, sold 20% up', async () => {
  const { raidCut, raidBuys, SCARCE } = await import('./raidweekend.mjs');
  const at = (s) => Date.parse(s) / 1000;
  assert.equal(raidCut(at('2027-01-01T06:59:00Z')), 0); // Friday 07:59 in Oslo
  assert.equal(raidCut(at('2027-01-01T07:25:00Z')), 1.05);
  assert.equal(raidCut(at('2027-01-02T20:25:00Z')), 1.05); // Saturday 21:25
  assert.equal(raidCut(at('2027-01-02T21:25:00Z')), 0);
  assert.equal(raidCut(at('2027-01-03T12:00:00Z')), 0); // Sunday: too late
  const row = (now, id = 248823) => ({ id, name: 'Marefoil', now, line: Array(168).fill(18000) });
  const listings = { 248823: [[17000, 100], [17800, 50], [18500, 900]] };
  const fri = at('2027-01-01T09:25:00Z');
  const [f] = raidBuys([row(17000)], SCARCE, listings, fri, 0.05);
  assert.deepEqual([f.units, f.maxPrice, f.usual, f.raid], [150, 17800, 20400, true]);
  assert.equal(f.profit, 150 * 20400 * 0.95 - (100 * 17000 + 50 * 17800));
  assert.equal(raidBuys([row(28000)], SCARCE, listings, fri, 0.05).length, 0); // jumped already
  assert.equal(raidBuys([row(17000, 8839)], SCARCE, listings, fri, 0.05).length, 0); // not one of them
  assert.equal(raidBuys([row(17000)], SCARCE, listings, at('2026-12-30T09:25:00Z'), 0.05).length, 0); // Wednesday
});

test('raid herbs midweek: only 10% under their week, held on paper to Sunday 22:00', async () => {
  const { raidCut, raidSunday, raidBuys, SCARCE } = await import('./raidweekend.mjs');
  const { paperHour } = await import('./paper.mjs');
  const at = (s) => Date.parse(s) / 1000;
  const mon = at('2026-12-28T09:25:00Z');
  const sunday = at('2027-01-03T21:00:00Z'); // 22:00 in Oslo
  assert.equal(raidCut(mon), 0.9);
  assert.equal(raidSunday(mon), sunday);
  assert.equal(raidSunday(at('2027-01-02T20:25:00Z')), sunday);
  const row = (now) => ({ id: 248823, name: 'Marefoil', now, line: Array(168).fill(20000) });
  const buys = (now) => raidBuys([row(now)], SCARCE, { 248823: [[now, 100]] }, mon, 0.05);
  assert.equal(buys(18500).length, 0);
  const [f] = buys(17900);
  assert.equal(f.until, sunday);
  const open = { id: f.id, name: f.name, why: 'raid weekend', price: f.maxPrice, units: f.units, target: f.usual, until: f.until };
  let l = paperHour(null, [open], () => 17900, mon, 0.05);
  l = paperHour(l, [], () => 17900, mon + 5 * 86400, 0.05); // past day 3: still held
  assert.equal(l.open.length, 1);
  l = paperHour(l, [], () => 19000, sunday + 1500, 0.05);
  assert.deepEqual([l.open.length, l.done[0].sell], [0, 19000]);
});

test('firewater: Wintersbite is a buy only once Winterfall stays scarce, and never when dear', async () => {
  const { firewaterBuys } = await import('./firewater.mjs');
  const now = Date.parse('2026-12-29T11:25:00Z') / 1000;
  const stock = (...units) => units.map((u, i) => [new Date((now - (units.length - 1 - i) * 3600) * 1000).toISOString().slice(0, 13), 14000, u]);
  const rows = (w, distilled = 14000) => [
    { id: 3819, name: 'Wintersbite', now: w, line: Array(168).fill(2200) },
    { id: 246948, now: distilled }, { id: 8846, now: 3900 },
  ];
  const listings = { 3819: [[2200, 700], [2250, 900], [2900, 5000]] };
  const buy = (s, r) => firewaterBuys(r, s, listings, now, 0.05);
  const low = stock(800, 700, 900, 750, 600, 700);
  const [f] = buy(low, rows(2200));
  assert.deepEqual([f.units, f.maxPrice, f.usual, f.firewater], [1000, 2250, 2860, true]);
  assert.equal(f.profit, Math.round(1000 * 2860 * 0.95 - (700 * 2200 + 300 * 2250)));
  assert.equal(buy(stock(3000, 2800, 2600, 2400, 1500, 700), rows(2200)).length, 0); // one evening's low
  assert.equal(buy(stock(700, 700), rows(2200)).length, 0); // too few hours to say
  assert.equal(buy(low, rows(2800)).length, 0); // jumped already
  assert.equal(buy(low, rows(2200, 12000)).length, 0); // more than Distilled can carry
  assert.equal(buy(low, []).length, 0);
});

test('firewater early: one scarce hour is enough, but never when dear', async () => {
  const { firewaterBuys, EARLY, FIRE } = await import('./firewater.mjs');
  const now = Date.parse('2026-12-29T11:25:00Z') / 1000;
  const rows = (w) => [
    { id: 3819, name: 'Wintersbite', now: w, line: Array(168).fill(2200) },
    { id: 246948, now: 14000 }, { id: 8846, now: 3900 },
  ];
  const buy = (stock, w = 2200, sign = EARLY) => firewaterBuys(rows(w), stock, { 3819: [[2200, 700]] }, now, 0.05, sign);
  const dip = [['2026-12-29T10', 14000, 3000], ['2026-12-29T11', 14000, 1400]];
  assert.equal(buy(dip).length, 1);
  assert.equal(buy(dip, 2200, FIRE).length, 0); // the page's own rule still waits
  assert.equal(buy([['2026-12-29T10', 14000, 1400], ['2026-12-29T11', 14000, 1500]]).length, 0); // back already
  assert.equal(buy([['2026-12-29T10', 14000, 1400]]).length, 0); // nothing for this hour
  assert.equal(buy(dip, 2800).length, 0); // jumped already
});

test('swing: a flask 10% under its three days is paper traded, one at least', async () => {
  const { swingBuys } = await import('./swing.mjs');
  const { paperHour } = await import('./paper.mjs');
  const noon = Date.parse('2026-12-29T11:25:00Z') / 1000;
  const row = (now, line = Array(168).fill(400000)) => [{ id: 274274, name: 'Flask of Natural Aggression', now, line }];
  const [f] = swingBuys(row(350000), noon);
  assert.deepEqual([f.price, f.target], [350000, 402500]);
  const l = paperHour(null, [{ ...f, why: 'swing, not shown' }], () => 350000, noon, 0.05);
  assert.equal(l.open[0].units, 1); // dearer than the 20g stake
  assert.equal(swingBuys(row(370000), noon).length, 0); // not cheap enough
  assert.equal(swingBuys(row(350000, Array(20).fill(400000)), noon).length, 0); // too little known
  assert.equal(swingBuys(row(350000), noon + 12 * 3600).length, 0); // the middle of the night
  assert.equal(swingBuys([{ ...row(350000)[0], id: 13510 }], noon).length, 0); // not one of these
});

test('swing on the page: the ones that did well, then a sell once at the price', async () => {
  const { swingFlips } = await import('./swing.mjs');
  const { paperHour, sellsNow } = await import('./paper.mjs');
  const noon = Date.parse('2026-12-29T11:25:00Z') / 1000;
  const r = (id, now) => ({ id, name: String(id), quality: 'common', now, line: Array(168).fill(20000) });
  const listings = { 248823: [[16800, 5], [17000, 10], [17500, 99]], 248822: [[15000, 9]] };
  const got = swingFlips([r(248823, 17000), r(248822, 15000), r(248821, 15000)], listings, noon, 0.05);
  assert.deepEqual(got.map((f) => f.id), [248823]); // not Death Lotus; Demonsage has none listed
  const [f] = got;
  assert.deepEqual([f.units, f.maxPrice, f.usual, f.swing], [15, 17000, 19550, true]);
  assert.equal(f.profit, Math.round(15 * 19550 * 0.95 - (5 * 16800 + 10 * 17000)));
  const open = (why) => ({ id: f.id, name: f.name, why, price: f.maxPrice, units: f.units, target: f.usual });
  const l = paperHour(null, [open('swing'), open('swing, not shown')], () => 17000, noon, 0.05);
  assert.equal(sellsNow(l, () => 19000).length, 0); // not there yet
  assert.deepEqual(sellsNow(l, () => 20000), [{ id: 248823, name: '248823', price: 20000, buy: 17000 }]);
  assert.equal(sellsNow(paperHour(null, [open('swing, not shown')], () => 17000, noon, 0.05), () => 20000).length, 0); // never told to buy it
});

test('dips: cheap here, worth 10% after the cut, no herbs, not cheap everywhere', async () => {
  const { dipFlips } = await import('./dips.mjs');
  const r = (o) => ({ id: 7070, name: 'Elemental Water', quality: 'common', label: 'cheap', now: 10000, usual: 13000, ...o });
  const got = (o, l = { 7070: [[9900, 5], [10100, 10], [11000, 50]], 13468: [[400000, 3]] }) => dipFlips([r(o)], l, 0.05);
  const [f] = got();
  assert.deepEqual([f.units, f.maxPrice, f.usual, f.dip], [15, 10100, 13000, true]);
  assert.equal(f.profit, Math.round(15 * 13000 * 0.95 - (5 * 9900 + 10 * 10100)));
  assert.equal(got({ label: 'normal' }).length, 0);
  assert.equal(got({ everywhere: true }).length, 0);
  assert.equal(got({ usual: 11000 }).length, 0); // too little to gain
  assert.equal(got({ name: 'Sungrass' }).length, 0); // a herb
  assert.equal(got({ id: 13468, name: 'Lotus', now: 400000, usual: 600000 }).length, 0); // a vendor sells it for 45g
  assert.equal(got({}, {}).length, 0);
});
