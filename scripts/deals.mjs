import { HERBS } from './patches.mjs';
// What's smart to buy, from the current listings and the price history.
//
// Flip: every unit priced at or under BELOW x its usual price, resold at the usual price less
// the auction cut. Usual = the median of the lowest price in each earlier hour it was listed.

export const RULES = {
  // 80% (5 Dec, was 70%): tested on a month of history (170 items, bought when a dip held an
  // hour, sold on the step-down): ~93% won at every line from 60% to 85%; 70% found 2 a day at
  // a median +45%, 80% 4.6 a day at +25%, about 40% more in all, and fewer slow ones. 85% made
  // a little more again but on a +19% median, thin against undercuts and a usual that's off.
  // 85% (7 Dec): the user found the list always empty; the win rate held at 85% in that test
  below: 0.85,       // buy when priced at or under 85% of usual
  // 72 (7 Dec, was 12): three days listed before an item can be a buy. A new zone's goods (Mount
  // Hyjal opens 9 Dec) are dearest their first 1–3 days and fall as everyone farms them: with
  // 12 hours, the launch price was "usual" and the slide a buy. Three days is also the least the
  // recent usual (recentUsual) needs
  minHistory: 72,    // earlier hours an item must have been listed before it can be a buy
  minProfit: 10000,  // 1g: smaller profits aren't worth the trip
  // Worth it per unit (the user, 7 Dec: "copper and silver for nothing ... we would need to be 100
  // and sell 100 to just earn 1 gold"): 20s profit each after the cut, so 5 make a gold. No price
  // floor any more (the user, 16 Dec: a herb makes ~0g20 each, but a low price means more bought
  // and sold a day, so more gold; Demonsage at 0g36 and Marefoil at 0g45 were kept off by a 1g
  // floor and went to 2g37 and 1g75). The trade is judged by its total: minTotal
  minEach: 2000,     // 20s profit each
  // The gold a buy makes in all, after the cut, on as many as sell here in 2 days (capToPace).
  // 10g: a guess at what's worth the trip; plain buys only (hold and new-recipe buys are small by design)
  minTotal: 100000,  // 10g
  // A flood isn't a dip (10 Dec: Essence of Earth fell from 2g60 to 1g74 as Hyjal opened and its
  // listings went from ~480 to 1,245; the user: "dropping a lot, so strange"). Tested on 35 days
  // of 65 watched items (74 buys at 85%): with listings under 1.2x their week's usual, 96% were
  // back at the usual within 3 days; at 1.2x and over, 62%: new supply sets a new, lower price
  flood: 1.2,        // no buy while 1.2x or more of the usual units are listed
  cut: 0.05,         // the faction auction house's cut on a sale
  top: 50,           // rows per list
};

// Only goods people use up and buy again: consumables, trade goods (mats), reagents, ammo
// (Blizzard item classes 0, 5, 6, 7). Not gear (weapons, armour, bags: one buyer who wants that
// exact piece, crafted ones posted by every crafter), not recipes or crafting plans (one buyer
// per crafter, once), not misc and quest items (Cat Figurine, Unearthed Bands: found junk).
// The user, 4 Dec: "these wont sell ... maybe just remove all gear items". An item whose class
// isn't known yet (looked up before the class was kept) is left out until it is.
export const FLIP_CLASSES = new Set([0, 5, 6, 7]);
// Nor smelted bars (Iron Bar, Thorium Bar): the user, 5 Dec, "remove smelted bars"; every
// miner smelts and posts them. By name, as the item data kept has no subclass
const BAR = / Bar$/;
// Never Waylaid Crates (the user, 7 Dec): opened for their contents, not bought to resell. Nor
// Craftsman's Writs (the user, 10 Dec): handed in for a quest's gold, so they never sell over
// that; a cheap one is snipers' ground, not a resale
// Delicate Arcanite Converter and Salt Shaker: the user never flips them (12 Dec)
const NEVER = /^(Waylaid Crate|Craftsman.s Writ|Delicate Arcanite Converter$|Salt Shaker$)/;

const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

// What a vendor sells for: nobody pays more on the auction house, so it's a ceiling on any
// price to sell at. Mister Graphed, the goblin black market in Powderfuse Port (Riverglades,
// 78 51), sells Black Lotus, Death Lotus and Arcane Crystal for 50g each, without running out;
// 45g with the Bartering perk's 10% off, so the lower (the user, Undermine, conquestcapped.com
// and gamewave.fr, 2026-12-04; mostly written in beta). Blizzard's own purchase_price for them
// (40s, 60s) is a placeholder. Here for buys and holdings alike (watch.mjs)
export const VENDOR_CAP = { 13468: 450000, 248822: 450000, 12363: 450000 }; // Black Lotus, Death Lotus, Arcane Crystal

// The usual price, leaning on the last days: each day's middle lowest price (24-hour blocks back
// from now), weighted half as much a week further back, and the weighted middle of those (as
// watch.mjs usualPrice). A plain 14-day median lagged a moving market: after raid week, as
// consumables fall back, it would still sit high and call the slide a buy. Tested 7 Dec (month
// of history, buys at 85%): won 93% either way, but fewer lost over 10% (1.9% vs 3.7%), and more
// found. 0 with under 3 days listed: then the plain median
const HALF_LIFE = 7;
export function recentUsual(hours) {
  const days = [];
  for (let end = hours.length; end > 0; end -= 24) {
    const v = hours.slice(Math.max(0, end - 24), end).filter((p) => p > 0);
    days.unshift(v.length ? median(v) : 0);
  }
  const w = days.map((p, i) => [p, 0.5 ** ((days.length - 1 - i) / HALF_LIFE)]).filter(([p]) => p).sort((a, b) => a[0] - b[0]);
  if (w.length < 3) return 0;
  const half = w.reduce((t, [, x]) => t + x, 0) / 2;
  let acc = 0;
  for (const [p, x] of w) { acc += x; if (acc >= half) return p; }
  return 0;
}

// Listed now against the week's usual units listed (rules.flood): false until 3 days are known
export function flooded(units, prices, over) {
  const week = (units || []).slice(-168).filter((n) => n > 0);
  if (week.length < 72) return false;
  return prices.reduce((t, [, q]) => t + q, 0) >= over * median(week);
}

// listings: { key: [[unitPrice, quantity], ...] } sorted cheapest first. The key is the item
//           id, or "id:bonus" for a gear variant
// history:  { hours: [ts...], items: { itemId: [lowest price per hour, 0 = not listed] } },
//           the current hour not included
// items:    { itemId: { name, quality } }
// resets:   { itemId: time } a hotfix named it (patches.mjs patchResets): what it cost before then
//           says nothing about now. Its usual is the lower of all hours and those since, and it's
//           no buy until minHistory hours since are known. 23 Dec: Blindweed sat at 0g25-0g30
//           from 18 Dec but its usual still read 0g48 from before the herb hotfix, so 0g41 was a
//           buy; Sungrass and Firebloom too. Tested on the 17 buys shown: those three go, the 12
//           that reached their price stay. A plain 3-day cap on every item dropped 10 of the 12
export function findDeals(listings, history, items, rules = RULES, resets = {}) {
  const flips = [];

  for (const [key, prices] of Object.entries(listings)) {
    const id = key.split(':')[0];
    const info = items[id] || {};
    if (!FLIP_CLASSES.has(info.cls) || BAR.test(info.name || '') || NEVER.test(info.name || '')) continue;
    const base = { id: Number(id), name: info.name || `Item ${id}`, quality: info.quality || 'common' };

    const past = (history.items[key] || []).filter((p) => p > 0);
    if (past.length < rules.minHistory) continue;
    // Never over what a vendor sells it for (the goblin black market's lotus): nobody pays more here
    let since = Infinity;
    if (resets[id]) {
      const after = history.items[key].filter((_, i) => history.hours[i] >= resets[id]);
      const listed = after.filter((p) => p > 0);
      if (listed.length < rules.minHistory) continue;
      since = recentUsual(after) || median(listed);
    }
    const usual = Math.min(recentUsual(history.items[key] || []) || median(past), since, VENDOR_CAP[id] || Infinity);
    const cheap = prices.filter(([p]) => p <= usual * rules.below);
    if (!cheap.length) continue;
    if (flooded(history.units?.[key], prices, rules.flood)) continue;
    const t = totals(cheap);
    const profit = Math.round(t.units * usual * (1 - rules.cut) - t.cost);
    if (profit < rules.minProfit) continue;
    // Not for herbs (the user, 22 Dec: "a herb that is 0.5g and drops to 0.4g ... is worth buying";
    // the dip that pays depends on the price). Not proven: the 22 Dec test (68% back) sold at
    // the best of the next 3 days. Selling only at the usual, else on day 3 (23 Dec, 18 days): 3 of
    // 34 got there and 22 lost; with resets 5 trades, 4 lost. Their
    // gold comes from volume, which minTotal (10g in all, on what sells in 2 days) judges
    // 23 Dec: so marked `small`, and paper traded only (fetch.mjs, "small herb"), until that pays
    const small = profit / t.units < rules.minEach;
    if (small && !HERBS.includes(info.name)) continue;
    // Already this cheap an hour ago: it lasted, so it's likely still there when looked at.
    // Data comes hourly and the user isn't always on: a listing that just appeared is often
    // bought within minutes (scripts/risk.mjs)
    const last = (history.items[key] || []).at(-1);
    const lasted = last > 0 && last <= usual * rules.below;
    flips.push({ ...base, ...t, usual: Math.round(usual), profit, lasted, ...(small && { small }) });
  }

  return { flips: flips.sort((a, b) => b.profit - a.profit).slice(0, rules.top) };
}

function totals(rows) {
  return {
    units: rows.reduce((s, [, q]) => s + q, 0),
    cost: rows.reduce((s, [p, q]) => s + p * q, 0),
    maxPrice: rows[rows.length - 1][0],
  };
}

// Adds this hour's lowest prices to the history and drops hours older than `days`.
// units: the units listed each hour, per item (not gear variants), from 4 Dec 2026: what
// sellers hold back or pile in (a buyout: listed falls and the price jumps; a pile-in: listed
// climbs after a jump), to learn from once there are weeks of it
// sold, cancelled: units estimated bought, and taken down, since the hour before
// (scripts/sales.mjs boughtSince), per item, from 4 Dec. told: 1 for each hour that could be
// told (a snapshot an hour before), 0 when not: then its sold and cancelled are 0 but unknown
export function addHour(history, ts, listings, days = 14, moves = null) {
  const next = { hours: [...history.hours, ts], items: {}, units: {}, sold: {}, cancelled: {} };
  const width = next.hours.length;
  next.told = [...(history.told || new Array(width - 1).fill(0)), moves ? 1 : 0];
  for (const [id, row] of Object.entries(history.items)) next.items[id] = [...row, 0];
  for (const key of ['units', 'sold', 'cancelled']) for (const [id, row] of Object.entries(history[key] || {})) next[key][id] = [...row, 0];
  for (const [key, from] of [['sold', moves?.bought], ['cancelled', moves?.cancelled]]) {
    for (const [id, n] of Object.entries(from || {})) {
      const row = next[key][id] || new Array(width).fill(0);
      row[width - 1] = n;
      next[key][id] = row;
    }
  }
  for (const [id, prices] of Object.entries(listings)) {
    const row = next.items[id] || new Array(width).fill(0);
    row[width - 1] = prices[0][0];
    next.items[id] = row;
    if (id.includes(':')) continue;
    const units = next.units[id] || new Array(width).fill(0);
    units[width - 1] = prices.reduce((t, [, q]) => t + q, 0);
    next.units[id] = units;
  }
  const keepFrom = next.hours.findIndex((h) => h >= ts - days * 86400);
  if (keepFrom > 0) {
    next.hours = next.hours.slice(keepFrom);
    next.told = next.told.slice(keepFrom);
    for (const key of ['items', 'units', 'sold', 'cancelled']) {
      for (const id of Object.keys(next[key])) {
        next[key][id] = next[key][id].slice(keepFrom);
        if (next[key][id].every((p) => p === 0)) delete next[key][id];
      }
    }
  }
  return next;
}
