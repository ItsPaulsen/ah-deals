// What's smart to buy, from the current listings and the price history.
//
// Flip: every unit priced at or under BELOW x its usual price, resold at the usual price less
// the auction cut. Usual = the median of the lowest price in each earlier hour it was listed.
// Vendor: every unit priced under what a vendor pays for it.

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
// items:    { itemId: { name, quality, sell } }
export function findDeals(listings, history, items, rules = RULES) {
  const flips = [];
  const vendor = [];

  for (const [key, prices] of Object.entries(listings)) {
    const id = key.split(':')[0];
    const info = items[id] || {};
    const base = { id: Number(id), name: info.name || `Item ${id}`, quality: info.quality || 'common' };

    if (info.sell) {
      const under = prices.filter(([p]) => p < info.sell);
      const profit = under.reduce((sum, [p, q]) => sum + (info.sell - p) * q, 0);
      if (under.length && profit >= rules.minProfit) {
        vendor.push({ ...base, ...totals(under), usual: info.sell, profit });
      }
    }

    const past = (history.items[key] || []).filter((p) => p > 0);
    if (past.length < rules.minHistory) continue;
    const usual = median(past);
    const cheap = prices.filter(([p]) => p <= usual * rules.below);
    if (!cheap.length) continue;
    const t = totals(cheap);
    const profit = Math.round(t.units * usual * (1 - rules.cut) - t.cost);
    if (profit < rules.minProfit) continue;
    flips.push({ ...base, ...t, usual: Math.round(usual), profit });
  }

  const byProfit = (a, b) => b.profit - a.profit;
  return {
    flips: flips.sort(byProfit).slice(0, rules.top),
    vendor: vendor.sort(byProfit).slice(0, rules.top),
  };
}

function totals(rows) {
  return {
    units: rows.reduce((s, [, q]) => s + q, 0),
    cost: rows.reduce((s, [p, q]) => s + p * q, 0),
    maxPrice: rows[rows.length - 1][0],
  };
}

// Adds this hour's lowest prices to the history and drops hours older than `days`
export function addHour(history, ts, listings, days = 14) {
  const next = { hours: [...history.hours, ts], items: {} };
  const width = next.hours.length;
  for (const [id, row] of Object.entries(history.items)) next.items[id] = [...row, 0];
  for (const [id, prices] of Object.entries(listings)) {
    const row = next.items[id] || new Array(width).fill(0);
    row[width - 1] = prices[0][0];
    next.items[id] = row;
  }
  const keepFrom = next.hours.findIndex((h) => h >= ts - days * 86400);
  if (keepFrom > 0) {
    next.hours = next.hours.slice(keepFrom);
    for (const id of Object.keys(next.items)) {
      next.items[id] = next.items[id].slice(keepFrom);
      if (next.items[id].every((p) => p === 0)) delete next.items[id];
    }
  }
  return next;
}
