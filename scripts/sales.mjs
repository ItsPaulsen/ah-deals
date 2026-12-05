// What sold here, estimated hour by hour. Blizzard's snapshot lists every auction with its id and
// time left, but not whether one that's gone was bought, cancelled or expired. So, between two
// snapshots an hour apart:
// - Expired: only auctions that had little time left can have. One that had over 2 hours left
//   (LONG, VERY_LONG) and is gone was bought or cancelled. SHORT and MEDIUM ones aren't counted.
// - Bought or cancelled: buyers take the cheapest first; sellers cancel to post lower (undercut).
//   So a gone auction priced at or under the cheapest one left (or the last of its item) was
//   bought; one priced over it may have been cancelled to undercut, and is counted as gone only.
// - Part of a stack: commodity auctions can be partly bought; the same id with fewer units.
// A rough count, low rather than high (a buyer who also took dearer ones isn't counted for
// those), but the same each hour, so it shows when buying picks up or stops.
// The previous snapshot is kept in data/auctions-last.json.gz (the Actions cache).

const LONG = new Set(['LONG', 'VERY_LONG']);
const MAX_GAP = 2.5 * 3600; // over this between snapshots, LONG ones could have run out: no count

// The snapshot as { auction id: [key, unit price, quantity, long (1/0)] }
export function snapshot(auctions, keyOf) {
  const out = {};
  for (const a of auctions) {
    const qty = a.quantity || 1;
    const unit = a.unit_price || Math.floor((a.buyout || 0) / qty);
    if (!unit) continue;
    out[a.id] = [keyOf(a), unit, qty, LONG.has(a.time_left) ? 1 : 0];
  }
  return out;
}

// { bought: { key: units }, cancelled: { key: units } } between the last snapshot and this one;
// null when there's no last one, or it's too old to tell. lowest: { key: cheapest unit price now }
// Cancelled: gone with time left, priced over the cheapest left: a seller taking it down to post
// lower (or a buyer who also took dearer ones: then it's a sale missed, the rarer case)
export function boughtSince(last, now, lowest) {
  if (typeof last?.ts !== 'number' || now.ts - last.ts > MAX_GAP || now.ts <= last.ts) return null;
  const bought = {};
  const cancelled = {};
  const add = (to, key, n) => { to[key] = (to[key] || 0) + n; };
  for (const [id, [key, unit, qty, long]] of Object.entries(last.auctions)) {
    if (key.includes(':')) continue;
    const left = now.auctions[id];
    // Part of a stack bought: the same auction, fewer units (only buyers take some)
    if (left) { if (left[2] < qty) add(bought, key, qty - left[2]); continue; }
    if (!long) continue;
    add(!lowest[key] || unit <= lowest[key] ? bought : cancelled, key, qty);
  }
  return { bought, cancelled };
}

// How an item trades here over the last `hours` hours that could be told (history: scripts/deals.mjs
// addHour, with told, sold and cancelled), or null with under MIN_TOLD of them:
//   boughtPerDay     units bought a day here
//   cancelledPerDay  units taken down a day (mostly to undercut)
//   churn            the share of what left that was taken down, not bought (0.7: undercut war)
//   turnover         a day's buying over the units usually up (0.5: half the stock sells a day)
const MIN_TOLD = 24;
export function tradeOf(history, key, hours = 72) {
  // Every row is as long as history.hours (addHour), so the last `hours` line up
  const from = Math.max(0, history.hours.length - hours);
  const told = (history.told || []).slice(from);
  const n = told.filter(Boolean).length;
  if (n < MIN_TOLD) return null;
  const sum = (row) => (row || []).slice(from).reduce((t, v, i) => t + (told[i] ? v : 0), 0);
  const bought = sum(history.sold?.[key]);
  const cancelled = sum(history.cancelled?.[key]);
  const units = (history.units?.[key] || []).slice(-hours).filter(Boolean).sort((a, b) => a - b);
  const usualUnits = units.length ? units[units.length >> 1] : 0;
  const perDay = (x) => Math.round((x * 24) / n * 10) / 10;
  return {
    boughtPerDay: perDay(bought),
    cancelledPerDay: perDay(cancelled),
    churn: bought + cancelled ? Math.round((cancelled / (bought + cancelled)) * 100) / 100 : null,
    turnover: usualUnits ? Math.round(((bought * 24) / n / usualUnits) * 100) / 100 : null,
  };
}

// Days until n units sell at `price`: everything for sale under that price goes first (buyers
// take the cheapest), then yours, at the pace things are bought here (boughtPerDay, tradeOf).
// prices: this hour's listings for the item, [[unit price, units], ...]. listed: the n are
// among them already (a flip: you buy the cheap ones and repost them at the price, so the queue
// is what's under the price, whoever holds it); else they're added (what you hold).
// Null without a pace (under a day of told hours, or nothing bought)
export function daysToSell(prices, price, n, boughtPerDay, listed = false) {
  if (!boughtPerDay || !price) return null;
  const under = (prices || []).filter(([p]) => p < price).reduce((t, [, q]) => t + q, 0);
  return Math.round(((listed ? Math.max(under, n) : under + n) / boughtPerDay) * 10) / 10;
}

// Sliding: the lowest price now (the middle of the last 3 hours) over 6 hours before (the 3 hours
// around then), from the hourly history. Null without both. A month of history (4 Dec 2026, 180
// dips bought at 85% of usual or less, sold on the step-down; scratch entry.js): a dip that slid
// down slowly (0.9–1: under 10% in 6 hours) with units piled up (1.5x usual or more) took over
// 2 days to get back 33% of the time and lost 15%; every other dip 12% and 1%. Held in both
// halves of the month. A sharp drop is someone dumping, and gets bought back; a slow slide
// with more and more listed is the price moving down. holdFlips leaves these out (SLIDE)
export function slideOf(history, key) {
  const row = history.items?.[key] || [];
  const mid = (xs) => { const v = xs.filter(Boolean).sort((a, b) => a - b); return v.length ? v[v.length >> 1] : 0; };
  const now = mid(row.slice(-3));
  const before = mid(row.slice(-9, -6));
  return now && before ? Math.round((now / before) * 1000) / 1000 : null;
}
export const SLIDE = { from: 0.9, piled: 1.5 };
export const sliding = (r) => r.slide >= SLIDE.from && r.slide < 1 && r.listedUsual > 0 && r.listed >= SLIDE.piled * r.listedUsual;

// How many to buy: no more than PACE_DAYS of what's bought here, as a flip is sold within days
// (holdingRows steps its price down after day 2). The cheapest first. prices: this hour's
// listings for the item; a hold flip is bought at its price now. Unchanged without a pace.
export const PACE_DAYS = 2;
export function capToPace(f, prices, boughtPerDay, cut) {
  const most = Math.floor(PACE_DAYS * boughtPerDay);
  if (!boughtPerDay || f.units <= most) return f;
  let units = 0;
  let cost = 0;
  let maxPrice = f.maxPrice;
  if (f.hold) {
    units = most;
    cost = most * f.maxPrice;
  } else {
    for (const [p, q] of prices || []) {
      if (p > f.maxPrice || units >= most) break;
      const n = Math.min(q, most - units);
      units += n;
      cost += n * p;
      maxPrice = p;
    }
  }
  // The row just says how many; why fewer goes in the hover text, for whoever wonders
  const why = f.why && [...f.why, `${units} of ${f.units} cheap: about ${PACE_DAYS} days of what sells here`];
  return { ...f, units, cost, maxPrice, profit: Math.round(units * f.usual * (1 - cut) - cost), of: f.units, ...(why && { why }) };
}

// The row's line: the last LINE_HOURS (a week) of the price to buy a few (as the row's price),
// hour by hour, each the middle of it and the 2 hours before (one odd hour doesn't spike it),
// ending this hour. From forever-ah's hourly history, kept current each hour (watch.mjs
// fetchWatch). Hours it wasn't listed carry the last price. The page draws the last day, 3 days
// (the default: a flip's span) or the week of it, as the user picks (5 Dec). Null with under
// 12 hours. hours: [[hour ('2026-12-03T20', UTC), price, units], ...], oldest first
export const LINE_HOURS = 168;
export function lineOf(hours, hourNow) {
  if (!hours?.length || !hourNow) return null;
  const at = new Map(hours.map(([ts, p]) => [ts, p]));
  const end = Date.parse(`${hourNow}:00:00Z`);
  const raw = [];
  for (let k = LINE_HOURS + 1; k >= 0; k--) raw.push(at.get(new Date(end - k * 3600000).toISOString().slice(0, 13)) || 0);
  const out = [];
  let last = 0;
  for (let i = 2; i < raw.length; i++) {
    const v = raw.slice(i - 2, i + 1).filter(Boolean).sort((a, b) => a - b);
    if (v.length) last = v[v.length >> 1];
    if (last) out.push(Math.round(last));
  }
  return out.length >= 12 ? out : null;
}

// Cheap means a dip, not a new level: under every day of its week (watch.mjs label) and also at
// least 5% under the middle of its 3-day line, the % the row shows beside it. Refined Deeprock
// Salt, 5 Dec: slid for days, then flat for 3 at its new low: "Cheap now" beside 0%. A month of
// history (scratch entry3.js): dips within 5% of their 3 days took over 2 days 27% of the time
// and lost 18% (only 11 of them); the rest 14% and 2%. A flood clearing stays cheap (tested)
export const FRESH = 0.95;
export function freshDip(r) {
  if (!r.line?.length || !r.now) return true;
  const v = r.line.slice(-72).sort((a, b) => a - b);
  const m = v.length >> 1;
  const mid = v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
  return r.now <= FRESH * mid;
}

// Steady: its week of hours never strays more than STEADY from its middle, so there's nothing to
// act on (the user, 5 Dec: "items that are so very consistent it doesnt matter, we dont care to
// see", like their salt). On 5 Dec the Watch list split cleanly: 7 items within ±15% all week
// (Arcanite Bar, Mooncloth, Nexus Crystal, Cured Rugged Hide, Enchanted Leather, Refined
// Deeprock Salt, Rugged Leather), the next at ±19%, most ±30% and more. Watch leaves these out
// until they move. Needs a full week of the line
export const STEADY = 0.15;
export function steady(line) {
  if (!line || line.length < LINE_HOURS) return false;
  const v = [...line].sort((a, b) => a - b);
  const mid = v[v.length >> 1];
  return v[0] >= mid * (1 - STEADY) && v.at(-1) <= mid * (1 + STEADY);
}
