// What's smart to buy, from the current listings and the price history.
//
// Flip: every unit priced at or under BELOW x its usual price, resold at the usual price less
// the auction cut. Usual = the median of the lowest price in each earlier hour it was listed.

export const RULES = {
  below: 0.7,        // flip when priced at or under 70% of usual
  minHistory: 12,    // earlier hours an item must have been listed before it can flip
  minProfit: 10000,  // 1g: smaller profits aren't worth the trip
  cut: 0.05,         // the faction auction house's cut on a sale
  top: 50,           // rows per list
};

const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

// listings: { key: [[unitPrice, quantity], ...] } sorted cheapest first. The key is the item
//           id, or "id:bonus" for a gear variant
// history:  { hours: [ts...], items: { itemId: [lowest price per hour, 0 = not listed] } },
//           the current hour not included
// items:    { itemId: { name, quality } }
export function findDeals(listings, history, items, rules = RULES) {
  const flips = [];

  for (const [key, prices] of Object.entries(listings)) {
    const id = key.split(':')[0];
    const info = items[id] || {};
    const base = { id: Number(id), name: info.name || `Item ${id}`, quality: info.quality || 'common' };

    const past = (history.items[key] || []).filter((p) => p > 0);
    if (past.length < rules.minHistory) continue;
    const usual = median(past);
    const cheap = prices.filter(([p]) => p <= usual * rules.below);
    if (!cheap.length) continue;
    const t = totals(cheap);
    const profit = Math.round(t.units * usual * (1 - rules.cut) - t.cost);
    if (profit < rules.minProfit) continue;
    // Already this cheap an hour ago: it lasted, so it's likely still there when looked at.
    // Data comes hourly and the user isn't always on: a listing that just appeared is often
    // bought within minutes (scripts/risk.mjs)
    const last = (history.items[key] || []).at(-1);
    const lasted = last > 0 && last <= usual * rules.below;
    flips.push({ ...base, ...t, usual: Math.round(usual), profit, lasted });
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
// sold: units estimated bought since the hour before (scripts/sales.mjs), per item, from 4 Dec;
// null for an hour it couldn't be told (stored as 0 then, as hours it sold none)
export function addHour(history, ts, listings, days = 14, sold = null) {
  const next = { hours: [...history.hours, ts], items: {}, units: {}, sold: {} };
  const width = next.hours.length;
  for (const [id, row] of Object.entries(history.items)) next.items[id] = [...row, 0];
  for (const key of ['units', 'sold']) for (const [id, row] of Object.entries(history[key] || {})) next[key][id] = [...row, 0];
  for (const [id, n] of Object.entries(sold || {})) {
    const row = next.sold[id] || new Array(width).fill(0);
    row[width - 1] = n;
    next.sold[id] = row;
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
    for (const key of ['items', 'units', 'sold']) {
      for (const id of Object.keys(next[key])) {
        next[key][id] = next[key][id].slice(keepFrom);
        if (next[key][id].every((p) => p === 0)) delete next[key][id];
      }
    }
  }
  return next;
}
