// The hourly run: fetch the auction house, rank the deals, write them encrypted for the page,
// and add this hour to the price history.
//
//   data/history.json.gz   lowest price per item per hour, 14 days (kept in the Actions cache,
//                          not in git: it's big and changes every hour)
//   data/items.json        item names, quality and vendor price, looked up once per item
//   data/watch-days.json   the watch list's two weeks of daily prices (scripts/watch.mjs)
//   data/tsm.json          TradeSkillMaster's price files: what sells (scripts/tsm.mjs)
//   site/data/deals.enc.json  what the page shows, encrypted with AH_PASSWORD
//
// Settings come from the environment (.env locally, secrets in the Action).

import fs from 'node:fs/promises';
import { gzipSync, gunzipSync } from 'node:zlib';
import { env, get, dynamicNs, staticNs, pool } from './blizzard.mjs';
import { findDeals, addHour, RULES, FLIP_CLASSES } from './deals.mjs';
import { raidBuys, SCARCE, RAID_PAPER } from './raidweekend.mjs';
import { firewaterBuys, EARLY, FIRE } from './firewater.mjs';
import { swingBuys, swingFlips } from './swing.mjs';
import { dipFlips } from './dips.mjs';
import { simWatch, SIM } from './simwatch.mjs';
import { patchWatch, patchOpens, patchResets, PATCH, HERBS } from './patches.mjs';
import { encrypt } from './box.mjs';
import { paperHour, sellsNow } from './paper.mjs';
import { recipeWatch, recipeFlips, learnedRise } from './recipes.mjs';
import { fallsElsewhere, fallingEverywhere, cheapEverywhere, panelWeeks } from './houses.mjs';
import { fetchWatch, kitRows, holdFlips, weekTiming, RAID_IDS, KIT, matsRatio } from './watch.mjs';
import { fetchTsm, salesFor } from './tsm.mjs';
import { addToRecord, updateTiming } from './weekparts.mjs';
import { snapshot, boughtSince, tradeOf, daysToSell, slideOf, capToPace, freshDip } from './sales.mjs';
import { riskOf, offered, RISK } from './risk.mjs';
import { updateFloods, backInDays, isFlood } from './floods.mjs';
import { callsNow, updateCalls, holdsEarned } from './calls.mjs';
import { wholeDays, dayName, dayRecord } from './daily.mjs';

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
const { flips } = findDeals(listings, history, items, RULES, patchResets(await readJson('log/patches.json', null)));
await fs.mkdir(file('data/'), { recursive: true });
// What the user bought (holdings.json, by hand: [{ id, name, units, paid (each, copper), bought
// (day), keep (raid kit stock) }]): priced with the watch list, shown on the Bought tab
const holdings = await readJson('holdings.json', []);
// New recipes' few-use materials (scripts/recipes.mjs), priced with the watch list
const flagged = await recipeWatch(file('data/recipes.json'), now);
const newMats = Object.keys(flagged).map(Number).filter((id) => !holdings.some((h) => h.id === id)).map((id) => ({ id }));
const fresh = await fetchWatch(file('data/watch-days.json'), [...holdings, ...newMats]);
// Forever AH down this hour: the last rows it gave (data/watch-last.json), so Watch, the kit and
// Bought aren't empty; the page says how old they are. Floods and calls skip that hour
const last = fresh ? null : await readJson('data/watch-last.json', null);
const watch = fresh || last?.rows || null;
const watchFrom = fresh ? undefined : last?.at;
if (!fresh && last) console.log(`Watch list: last hour's rows, from ${last.at}`);
// What sells (TSM): on each watch row, for the hold flips
const tsm = await fetchTsm(file('data/tsm.json'));
for (const r of watch || []) { const s = salesFor(tsm, r.id); if (s) r.sales = s; }

// Floods (scripts/floods.mjs): noted each hour; a flooded row says so, and once enough have
// cleared, how long they usually take
if (fresh) {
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
// Cheap only when it's a dip against those 3 days too, not a new level (scripts/sales.mjs freshDip)
for (const r of watch || []) if (r.label === 'cheap' && !r.clearing && !freshDip(r)) r.label = 'normal';
// Nor when it's falling on other houses too (scripts/houses.mjs): a change for everyone, not a dip.
// Asked only when something here is cheap, and only for this hour's rows
const cheapNow = fresh ? fresh.filter((r) => r.label === 'cheap') : [];
// Also when it's flooded here and as cheap against their week on other houses: the market as a whole
// sliding to a new level (back to usual within a week 24% of the time), not a dip
// Buys too (all items, 14 Dec: cheap on other houses as well, back to usual within a week 70%; here
// only, 78%): none that's cheap or falling everywhere
const ask = [...cheapNow.map((r) => r.id), ...flips.map((f) => f.id)];
const weeks = ask.length ? await panelWeeks(file('data/panel-weeks.json'), now).catch((err) => console.log(`Other houses' weeks skipped: ${err.message}`)) : null;
const falls = ask.length ? await fallsElsewhere(ask, weeks) : null;
const buys = flips.length;
const beforeHouses = [...flips];
const fallingOrCheap = (id) => fallingEverywhere(falls, id) || cheapEverywhere(falls, id);
flips.splice(0, flips.length, ...flips.filter((f) => !fallingEverywhere(falls, f.id) && !cheapEverywhere(falls, f.id)));
if (falls && buys > flips.length) console.log(`Other houses: ${buys - flips.length} of ${buys} buys cheap everywhere`);
const floodedHere = (r) => r.flood || r.clearing || isFlood(r, r.usual);
for (const r of cheapNow) {
  if (fallingEverywhere(falls, r.id) || (floodedHere(r) && cheapEverywhere(falls, r.id))) Object.assign(r, { label: 'normal', everywhere: true });
}
if (falls) console.log(`Other houses: ${cheapNow.filter((r) => r.everywhere).length} of ${cheapNow.length} cheap falling everywhere`);
// The raid kit, from the watch rows (icons and all)
// Each crafted kit item's usual price against its mats, from the last week of the long record
// (log/daily): while it's well over that on today's mats, it's still falling (scripts/watch.mjs FALL)
const dailyFiles = (await fs.readdir(file('log/daily/')).catch(() => [])).filter((f) => /^\d{4}-\d\d-\d\d\.json$/.test(f)).sort().slice(-7);
const week = await Promise.all(dailyFiles.map((f) => readJson(`log/daily/${f}`, null).then((d) => d?.items || {})));
const ratios = Object.fromEntries(KIT.filter((k) => k.mats).map((k) => [k.id, matsRatio(k.mats, week.map((d) => ({
  price: d[k.id]?.[0] || 0, ...Object.fromEntries(k.mats.map(([m]) => [m, d[m]?.[0] || 0])),
})))]));
const kit = watch && kitRows(watch, ratios);
if (fresh) await fs.writeFile(file('data/watch-last.json'), JSON.stringify({ at: now, rows: fresh }));

// What the auction house has in the classes that flip, by name: for the hotfixes and WoWSims
const names = {};
for (const key of Object.keys(listings)) {
  const id = key.split(':')[0];
  if (FLIP_CLASSES.has(items[id]?.cls)) names[id] = items[id].name;
}
// Consumables a spec took up or dropped in WoWSims since the last look (scripts/simwatch.mjs)
const simNews = fresh ? await simWatch(file('log/wowsims.json'), now, names) : [];

// Calls (scripts/calls.mjs): each noted once a day, checked 3 and 7 days on
let calls = { open: [], done: [] };
if (fresh) {
  try { calls = JSON.parse(await fs.readFile(file('log/calls.json'), 'utf8')); } catch { /* none yet */ }
  const prices = Object.fromEntries(watch.filter((r) => r.now).map((r) => [r.id, r.now]));
  // WoWSims' items aren't all watched: those at the lowest listed
  for (const { id } of [...simNews, ...calls.open.filter((c) => /^sim /.test(c.call))]) prices[id] ||= listings[String(id)]?.[0]?.[0];
  const simCalls = simNews.filter((c) => prices[c.id]).map((c) => ({ id: c.id, call: `sim ${c.dir}`, price: prices[c.id], spec: c.spec }));
  // Each new recipe's material, from the day it's flagged: did it rise? (scripts/recipes.mjs)
  const recipeCalls = watch.filter((r) => flagged[r.id] && r.now).map((r) => ({ id: r.id, call: 'recipe', price: r.now }));
  calls = updateCalls(calls, [...callsNow(watch, kit), ...recipeCalls, ...simCalls], prices, now);
  await fs.writeFile(file('log/calls.json'), `${JSON.stringify(calls)}\n`);
}
// Hold flips go with the flips, the best first: cheap now, sold once it's back (scripts/watch.mjs)
// How each trades here (scripts/sales.mjs): bought or taken down to undercut, the last 3 days
for (const r of watch || []) Object.assign(r, { trade: tradeOf(history, String(r.id)), slide: slideOf(history, String(r.id)) });
if (watch && holdsEarned(calls)) flips.push(...holdFlips(watch, RULES));
// New recipes: shown before they're proven (the user, 14 Dec: by the time it's news it's too late),
// small and marked a guess; the call log keeps the score
if (fresh) flips.push(...recipeFlips(fresh, flagged, RULES, learnedRise(calls)).filter((f) => !flips.some((o) => o.id === f.id)));
// Raid weekends (scripts/raidweekend.mjs): Marefoil and Demonsage before Sunday's raids
if (fresh) flips.push(...raidBuys(fresh, SCARCE, listings, now, RULES.cut).filter((f) => !flips.some((o) => o.id === f.id)));
// The hourly fortnight of prices (data/watch-days.json), for the raid kit's timing and firewater's stock
const daysCache = await readJson('data/watch-days.json', { items: {} });
// Winterfall Firewater running out: Wintersbite for Distilled (scripts/firewater.mjs)
if (fresh) flips.push(...firewaterBuys(fresh, daysCache.items?.[FIRE.winterfall], listings, now, RULES.cut));
// Swings of the Natural flasks, Marefoil and Demonsage (scripts/swing.mjs)
if (fresh) flips.push(...swingFlips(fresh, listings, now, RULES.cut).filter((f) => !flips.some((o) => o.id === f.id)));
// Dips sold back in a day or two (scripts/dips.mjs)
if (fresh) flips.push(...dipFlips(fresh, listings, RULES.cut).filter((f) => !flips.some((o) => o.id === f.id)));
flips.sort((a, b) => b.profit - a.profit);
// What the user bought is on its own tab (Bought), not on Flip: held items flip like anything
// else, as a new deal on them is worth seeing (the user, 4 Dec 2026)
// How many to buy: no more than 2 days of what's bought here (scripts/sales.mjs capToPace)
flips.splice(0, flips.length, ...flips.map((f) => capToPace(f, listings[String(f.id)], tradeOf(history, String(f.id))?.boughtPerDay, RULES.cut))
  .filter((f) => f.units >= 1 && f.profit >= (f.hold ? RULES.minProfit : RULES.minTotal)));
// Days to sell (scripts/sales.mjs): each buy at its sell price, from how fast things are bought here
for (const f of flips) {
  f.days = daysToSell(listings[String(f.id)], f.usual, f.units, tradeOf(history, String(f.id))?.boughtPerDay, true);
}
// Hold flips that would take over a week to sell aren't worth the wait (scripts/risk.mjs)
flips.splice(0, flips.length, ...flips.filter((f) => !((f.hold || f.swing || f.dip) && f.days > RISK.slowDays)));
// Risk on every buy (scripts/risk.mjs), from TSM's sales for that item; only low risk is offered
// (none when TSM couldn't be reached: "no sales data" on everything would mislead)
if (tsm) for (const f of flips.filter((x) => !x.raid && !x.firewater && !x.swing && !x.dip)) f.risk = riskOf({ ...f, trade: f.trade || tradeOf(history, String(f.id)) }, salesFor(tsm, f.id));
flips.splice(0, flips.length, ...flips.filter(offered));
// Most herbs aren't on the page, but paper traded as if they were: "herb", or "small herb" under 20s
// each (deals.mjs `small`). 25 Dec: of 112 herb paper trades 20% won, median -24%, and all four
// shown lost, as herb prices keep finding new lows after the 17 Dec hotfix. No crash check saves
// them: falling on yesterday, sliding 2-3 days, or most herbs falling, those kept lost as often.
// On other items the same checks change nothing and drop buys that won (Torbernite, Righteous
// Orb), so there's none. Back on the page once "herb" pays
// Marefoil and Demonsage are (27 Dec): few spawns and flasks to fill, their dips came back 9 of 10
// times over six weeks
const herbs = flips.filter((f) => HERBS.includes(f.name) && !f.firewater && (f.small || !SCARCE.includes(f.id)));
flips.splice(0, flips.length, ...flips.filter((f) => !herbs.includes(f)));

// Paper trading (scripts/paper.mjs): the buys shown, and those skipped or not shown, "bought" and
// sold by the rules, so the log says whether listening to the page makes gold
let sells = []; // shown buys now at their price to sell at
if (fresh) {
  // Hotfixes (scripts/patches.mjs): each new one with the items it names; each named item's drop after it is paper traded ("patch")
  const patchLog = await patchWatch(file('log/patches.json'), now, names);
  // An item's middle price on a UTC day, from the long record (log/daily): the days before this
  // week's patches
  const daily = {};
  for (const p of patchLog.patches) {
    const day = new Date((p.at - 86400) * 1000).toISOString().slice(0, 10);
    if (now - p.at <= PATCH.days * 86400 && !(day in daily)) daily[day] = (await readJson(`log/daily/${day}.json`, null))?.items || {};
  }
  const before = (id, day) => daily[day]?.[id]?.[0] || 0;
  const ledger = await readJson('log/paper.json', { open: [], done: [] });
  const lowest = (id) => listings[String(id)]?.[0]?.[0] || 0;
  const watchNow = new Map(fresh.map((r) => [r.id, r.now]));
  const priceOf = (id) => watchNow.get(id) || lowest(id);
  const why = (f) => (f.firewater ? 'firewater' : f.swing ? 'swing' : f.dip ? 'dip' : f.raid ? 'raid weekend' : f.recipe ? 'recipe' : f.hold ? 'hold' : 'buy');
  const opens = [
    ...flips.map((f) => ({ id: f.id, name: f.name, why: why(f), price: f.maxPrice, units: f.units, target: f.usual, until: f.until })),
    ...herbs.map((f) => ({ id: f.id, name: f.name, why: f.small ? 'small herb' : 'herb', price: f.maxPrice, units: f.units, target: f.usual })),
    ...beforeHouses.filter((f) => fallingOrCheap(f.id)).map((f) => ({ id: f.id, name: f.name, why: 'skipped buy, everywhere', price: f.maxPrice, target: f.usual })),
    ...fresh.filter((r) => r.now && r.usual && !flips.some((f) => f.id === r.id) && (r.label === 'cheap' || r.everywhere))
      .map((r) => ({ id: r.id, name: r.name, why: r.everywhere ? 'cheap here, everywhere' : 'cheap here', price: r.now, target: r.usual })),
    ...raidBuys(fresh, RAID_PAPER, listings, now, RULES.cut).map((f) => ({ id: f.id, name: f.name, why: 'raid weekend, not shown', price: f.maxPrice, target: f.usual, until: f.until })),
    ...firewaterBuys(fresh, daysCache.items?.[FIRE.winterfall], listings, now, RULES.cut, EARLY).map((f) => ({ id: f.id, name: f.name, why: 'firewater early, not shown', price: f.maxPrice, target: f.usual, until: f.until })),
    ...swingBuys(fresh, now).filter((f) => !flips.some((o) => o.swing && o.id === f.id)).map((f) => ({ ...f, why: 'swing, not shown' })),
    ...simNews.filter((c) => c.dir === 'added').map((c) => ({ id: c.id, name: c.name, why: 'sim added', price: priceOf(c.id), target: Math.round(priceOf(c.id) * SIM.target) })),
    ...patchOpens(patchLog, priceOf, before, (id) => items[id]?.name || `Item ${id}`, now),
  ];
  const next = paperHour(ledger, opens, priceOf, now, RULES.cut);
  sells = sellsNow(next, priceOf).map((s) => {
    const r = fresh.find((x) => x.id === s.id) || items[s.id] || {};
    return { ...s, quality: r.quality || 'common', icon: r.icon };
  });
  await fs.writeFile(file('log/paper.json'), `${JSON.stringify(next)}\n`);
  console.log(`Paper: ${next.open.length} open, ${next.done.length - (ledger.done?.length || 0)} closed this hour`);
}

const page = {
  snapshot: repeat ? saved.hours[saved.hours.length - 1] : now,
  hours: history.hours.length,
  rules: RULES,
  flips,
  sells,
  watch,
  kit,
  watchFrom, // set when the watch rows are an earlier hour's (Forever AH down)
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
  // The long record (scripts/daily.mjs): each whole day not yet written, names alongside
  await fs.mkdir(file('log/daily/'), { recursive: true });
  const written = new Set(await fs.readdir(file('log/daily/')));
  const names = await readJson('log/daily/names.json', {});
  for (const day of wholeDays(next.hours, now)) {
    if (written.has(`${dayName(day)}.json`)) continue;
    const rec = dayRecord(next, day, items);
    for (const id of Object.keys(rec.items)) names[id] = items[id]?.name;
    await fs.writeFile(file(`log/daily/${rec.day}.json`), `${JSON.stringify(rec)}\n`);
    console.log(`Daily record: ${rec.day}, ${Object.keys(rec.items).length} items`);
  }
  await fs.writeFile(file('log/daily/names.json'), `${JSON.stringify(names, null, 0)}\n`);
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
