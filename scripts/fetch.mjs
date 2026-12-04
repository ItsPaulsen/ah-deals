// The hourly run: fetch the auction house, rank the deals, write them encrypted for the page,
// and add this hour to the price history.
//
//   data/history.json.gz   lowest price per item per hour, 14 days (kept in the Actions cache,
//                          not in git: it's big and changes every hour)
//   data/items.json        item names, quality and vendor price, looked up once per item
//   data/watch-days.json   the watch list's two weeks of daily prices (scripts/watch.mjs)
//   holdings.json          what the user holds to sell, by hand: [{ id, name, units, paid, bought,
//                          and optionally sellAt, until (a plan), soldHalf }]
//   data/tsm.json          TradeSkillMaster's price files: what sells (scripts/tsm.mjs)
//   site/data/deals.enc.json  what the page shows, encrypted with AH_PASSWORD
//
// Settings come from the environment (.env locally, secrets in the Action).

import fs from 'node:fs/promises';
import { gzipSync, gunzipSync } from 'node:zlib';
import { env, get, dynamicNs, staticNs, pool } from './blizzard.mjs';
import { findDeals, addHour, RULES } from './deals.mjs';
import { encrypt } from './box.mjs';
import { fetchWatch, kitRows, craftFlips, holdFlips, holdingRows, notHeld, weekTiming, RAID_IDS } from './watch.mjs';
import { fetchTsm, salesFor } from './tsm.mjs';
import { addToRecord, updateTiming } from './weekparts.mjs';
import { snapshot, boughtSince, tradeOf, daysToSell, slideOf, capToPace, lineOf } from './sales.mjs';
import { riskOf, offered, RISK } from './risk.mjs';
import { updateFloods, backInDays } from './floods.mjs';
import { callsNow, updateCalls } from './calls.mjs';

const root = new URL('..', import.meta.url);
const file = (path) => new URL(path, root);
const ITEM_LOOKUPS_PER_RUN = 3000;

const namespace = env('AH_NAMESPACE');
const ruleset = env('AH_RULESET');
const house = env('AH_HOUSE');
const password = env('AH_PASSWORD');

async function readJson(path, fallback, gz = false) {
  try {
    const raw = await fs.readFile(file(path));
    return JSON.parse(gz ? gunzipSync(raw) : raw);
  } catch (err) {
    if (err.code === 'ENOENT') return fallback;
    throw err;
  }
}

// ── Listings ──────────────────────────────────────────────────────────────
// Forever: one auction house per ruleset and faction, region-wide. Gear and other single
// items are in the house's list, stackable goods in its commodities list.
const base = `/data/wow/ruleset/${ruleset}/auctions/${house}`;
const [single, stacks] = await Promise.all([get(base, dynamicNs(namespace)), get(`${base}/commodities`, dynamicNs(namespace))]);
if (!single) throw new Error(`No auction data for ruleset ${ruleset}, house ${house}: run npm run probe`);
const auctions = [...(single.auctions || []), ...(stacks?.auctions || [])];

const now = Math.floor(Date.now() / 1000);
// Gear variants (a random suffix such as "of the Monkey") are priced apart, by their bonus
const keyOf = (a) => `${a.item.id}${a.item.bonus_lists?.length ? `:${[...a.item.bonus_lists].sort((x, y) => x - y).join('.')}` : ''}`;
const byKey = {};
for (const a of auctions) {
  const qty = a.quantity || 1;
  const unit = a.unit_price || Math.floor((a.buyout || 0) / qty);
  if (!unit) continue; // bid only: can't be bought outright
  const prices = (byKey[keyOf(a)] ||= new Map());
  prices.set(unit, (prices.get(unit) || 0) + qty);
}
const listings = {};
for (const [key, prices] of Object.entries(byKey)) {
  listings[key] = [...prices].sort((a, b) => a[0] - b[0]);
}
console.log(`${Object.keys(listings).length} items and variants, ${auctions.length} auctions`);

// Units bought since the last snapshot, per item (scripts/sales.mjs)
const auctionsNow = { ts: now, auctions: snapshot(auctions, keyOf) };
const lowestNow = Object.fromEntries(Object.entries(listings).map(([key, ps]) => [key, ps[0][0]]));

// ── Item names and vendor prices ──────────────────────────────────────────
const items = await readJson('data/items.json', {});
const itemIds = [...new Set(Object.keys(listings).map((key) => key.split(':')[0]))];
// Forever's item data lacks some older items (Destiny, Alabaster Breastplate); Classic Era's
// (classic1x) has them with the same vendor prices. Not "classic" (progression Classic) or
// retail: their vendor prices differ, up to 1.75x. One found nowhere is marked and tried
// again after a week.
const ITEM_SOURCES = [staticNs(namespace), staticNs('classic1x')];
const RETRY_AFTER = 7 * 86400;
const missing = itemIds
  // Also those looked up before the class was kept (4 Dec): flips need it (scripts/deals.mjs)
  .filter((id) => !items[id] || (items[id].notFound ? items[id].notFound < Date.now() / 1000 - RETRY_AFTER : items[id].cls === undefined))
  .slice(0, ITEM_LOOKUPS_PER_RUN);
let notFound = 0;
await pool(missing, 16, async (id) => {
  let item = null;
  for (const ns of ITEM_SOURCES) {
    item = await get(`/data/wow/item/${id}`, ns);
    if (item) break;
  }
  if (!item) {
    notFound++;
    items[id] = { name: `Item ${id}`, quality: 'common', sell: 0, notFound: Math.floor(Date.now() / 1000) };
    return;
  }
  items[id] = {
    name: item.name || `Item ${id}`,
    quality: (item.quality?.type || 'common').toLowerCase(),
    sell: item.sell_price || 0,
    cls: item.item_class?.id ?? null,
  };
});
if (missing.length) console.log(`Looked up ${missing.length} items${notFound ? `, ${notFound} not found` : ''}`);

// ── Deals, against the history before this hour ───────────────────────────
// Blizzard updates about once an hour; a run that gets the same snapshot again (a manual run,
// a slow update) compares with the hours before it and doesn't add it twice
const saved = await readJson('data/history.json.gz', { hours: [], items: {} }, true);
const fingerprint = `${auctions.length}:${auctions.reduce((max, a) => Math.max(max, a.id), 0)}`;
const repeat = saved.fingerprint === fingerprint && saved.hours.length > 0;
const history = repeat ? dropLastHour(saved) : saved;
const { flips } = findDeals(listings, history, items);
await fs.mkdir(file('data/'), { recursive: true });
const watch = await fetchWatch(file('data/watch-days.json'));
// What sells (TSM): on each watch row, for the hold flips
const tsm = await fetchTsm(file('data/tsm.json'));
for (const r of watch || []) { const s = salesFor(tsm, r.id); if (s) r.sales = s; }

// Floods (scripts/floods.mjs): noted each hour; a flooded row says so, and once enough have
// cleared, how long they usually take
if (watch) {
  let floods = { open: {}, done: [] };
  try { floods = JSON.parse(await fs.readFile(file('log/floods.json'), 'utf8')); } catch { /* none yet */ }
  floods = updateFloods(floods, watch, now);
  await fs.mkdir(file('log/'), { recursive: true });
  await fs.writeFile(file('log/floods.json'), `${JSON.stringify(floods, null, 1)}\n`);
  const days = backInDays(floods);
  for (const r of watch) if (floods.open[r.id]) r.flood = { days };
}

// Icons, only for the items the page shows, looked up once each (as Selskap does): Blizzard's
// media data, Forever's first, then Classic Era's. Forever names icons by file number, which
// only Blizzard's image server has (site/app.js builds the URL). An item with none gets ''.
const shown = [...flips, ...(watch || [])];
const noIcon = [...new Set(shown.map((d) => String(d.id)))].filter((id) => items[id]?.icon === undefined);
await pool(noIcon, 16, async (id) => {
  let icon = '';
  for (const ns of ITEM_SOURCES) {
    const media = await get(`/data/wow/media/item/${id}`, ns).catch(() => null);
    const url = media?.assets?.find((a) => a.key === 'icon')?.value;
    if (url) {
      icon = url.split('/').pop().replace(/\.jpg$/, '');
      break;
    }
  }
  items[id] = { ...(items[id] || { name: `Item ${id}`, quality: 'common', sell: 0 }), icon };
});
if (noIcon.length) console.log(`Looked up ${noIcon.length} icons`);
for (const d of shown) d.icon = items[d.id]?.icon || '';
// Each row's line: the last 3 days, hour by hour, from our own hourly record (scripts/sales.mjs)
for (const r of watch || []) { const line = lineOf(history, String(r.id), listings[String(r.id)]?.[0]?.[0]); if (line) r.line = line; }
// The raid kit, from the watch rows (icons and all)
const kit = watch && kitRows(watch);

// Calls (scripts/calls.mjs): each noted once a day, checked 3 and 7 days on
if (watch) {
  let calls = { open: [], done: [] };
  try { calls = JSON.parse(await fs.readFile(file('log/calls.json'), 'utf8')); } catch { /* none yet */ }
  const prices = Object.fromEntries(watch.filter((r) => r.now).map((r) => [r.id, r.now]));
  calls = updateCalls(calls, callsNow(watch, kit), prices, now);
  await fs.writeFile(file('log/calls.json'), `${JSON.stringify(calls)}\n`);
}
// Craft flips go with the flips, the best first
// Hold flips: cheap now, sold once it's back (scripts/watch.mjs)
// How each trades here (scripts/sales.mjs): bought or taken down to undercut, the last 3 days
for (const r of watch || []) Object.assign(r, { trade: tradeOf(history, String(r.id)), slide: slideOf(history, String(r.id)) });
if (watch) flips.push(...craftFlips(watch, RULES), ...holdFlips(watch, RULES));
flips.sort((a, b) => b.profit - a.profit);
// What the user holds goes first: sell, cut the loss, keep holding, then raid kit stock, in that order. And no hold flips
// for those (scripts/watch.mjs)
const holdings = await readJson('holdings.json', []);
const MINE_ORDER = { sell: 0, half: 1, cut: 2, ride: 3, hold: 4, keep: 5 };
// The highest price to buy a few each holding has reached since it was bought, from the hourly
// week (data/watch-days.json): what the trailing stop follows
const daysCache = await readJson('data/watch-days.json', { items: {} });
const peaks = Object.fromEntries(holdings.map((h) => [h.id, Math.max(0, ...(daysCache.items?.[h.id] || [])
  .filter(([ts]) => !h.bought || ts.slice(0, 10) >= h.bought).map(([, p]) => p))]));
const mine = watch ? holdingRows(watch, holdings, RULES, undefined, peaks).sort((a, b) => MINE_ORDER[a.call] - MINE_ORDER[b.call]) : [];
// How many to buy: no more than 2 days of what's bought here (scripts/sales.mjs capToPace)
flips.splice(0, flips.length, ...flips.map((f) => (f.craft ? f : capToPace(f, listings[String(f.id)], tradeOf(history, String(f.id))?.boughtPerDay, RULES.cut)))
  .filter((f) => f.units >= 1 && f.profit >= RULES.minProfit));
// Days to sell (scripts/sales.mjs): each buy at its sell price, each holding that says sell at
// its price; from how fast things are bought here
for (const f of [...flips, ...mine]) {
  const pace = tradeOf(history, String(f.id))?.boughtPerDay;
  if (f.mine) {
    if (['sell', 'half', 'cut'].includes(f.call)) f.days = daysToSell(listings[String(f.id)], f.usual, f.units, pace);
  } else if (!f.craft) f.days = daysToSell(listings[String(f.id)], f.usual, f.units, pace, true);
}
// Hold flips that would take over a week to sell aren't worth the wait (scripts/risk.mjs)
flips.splice(0, flips.length, ...flips.filter((f) => !(f.hold && f.days > RISK.slowDays)));
// Risk on every buy (scripts/risk.mjs), from TSM's sales for that item; only low risk is offered
// (none when TSM couldn't be reached: "no sales data" on everything would mislead)
if (tsm) for (const f of flips) f.risk = riskOf({ ...f, trade: f.trade || tradeOf(history, String(f.id)) }, salesFor(tsm, f.id));
flips.splice(0, flips.length, ...mine, ...notHeld(flips.filter(offered), holdings));

const page = {
  snapshot: repeat ? saved.hours[saved.hours.length - 1] : now,
  hours: history.hours.length,
  rules: RULES,
  flips,
  watch,
  kit,
  // When in the week raid consumables are cheapest and dearest (scripts/watch.mjs), for the kit
  kitTiming: weekTiming(daysCache.items || {}, RAID_IDS),
};
await fs.mkdir(file('site/data/'), { recursive: true });
await fs.writeFile(file('site/data/deals.enc.json'), JSON.stringify(await encrypt(password, page)));
console.log(`${flips.length} flips, ${watch ? watch.length : 'no'} watched items (history: ${history.hours.length} hours)`);

// ── Save ──────────────────────────────────────────────────────────────────
await fs.mkdir(file('data/'), { recursive: true });
await fs.writeFile(file('data/items.json'), JSON.stringify(items));
if (repeat) {
  console.log('Same snapshot as last run: history unchanged');
} else {
  const moves = boughtSince(await readJson('data/auctions-last.json.gz', null, true), auctionsNow, lowestNow);
  const total = (m) => Object.values(m).reduce((t, n) => t + n, 0);
  console.log(moves ? `Since the last snapshot: ${total(moves.bought)} units bought, ${total(moves.cancelled)} taken down` : 'Bought: no snapshot an hour before to compare');
  const next = { ...addHour(history, now, listings, 14, moves), fingerprint };
  await fs.writeFile(file('data/history.json.gz'), gzipSync(JSON.stringify(next)));
  await fs.writeFile(file('data/auctions-last.json.gz'), gzipSync(JSON.stringify(auctionsNow)));
}

// ── Weekly timing (scripts/weekparts.mjs) ─────────────────────────────────
// Each busy item's price by part of the week, and each Monday's calls checked after the week.
// Busy: at least 20 sold a day across EU (TSM). Started from a month of Forever AH's history
// for 170 busy items (log/weekparts-seed.json) when there's no record yet
if (!repeat && tsm) {
  const record = await readJson('data/weekparts.json', null) || await readJson('log/weekparts-seed.json', { weeks: {}, cur: null });
  const prices = {};
  for (const [key, ps] of Object.entries(listings)) if (!key.includes(':') && (salesFor(tsm, key)?.perDay || 0) >= 20) prices[key] = ps[0][0];
  const next = addToRecord(record, now, prices);
  await fs.writeFile(file('data/weekparts.json'), JSON.stringify(next));
  console.log(`Weekly timing: ${Object.keys(prices).length} busy items this hour, ${Object.keys(next.weeks).length} weeks kept`);
  const timing = updateTiming(await readJson('log/timing.json', { open: {}, done: [] }), next, now);
  await fs.writeFile(file('log/timing.json'), `${JSON.stringify(timing)}\n`);
}

function dropLastHour(h) {
  const drop = (rows) => Object.fromEntries(Object.entries(rows || {})
    .map(([key, row]) => [key, row.slice(0, -1)]).filter(([, row]) => row.some((p) => p > 0)));
  return { hours: h.hours.slice(0, -1), items: drop(h.items), units: drop(h.units), sold: drop(h.sold), cancelled: drop(h.cancelled), told: (h.told || []).slice(0, -1) };
}
