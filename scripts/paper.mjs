// Paper trading: would listening to this page have made gold? (the user, 14 Dec: "if i listened to
// you i would win or lose"). For Claude to vet its own calls, not shown on the page: asked, it lists
// what was missed (`npm run learn`). Every hour each buy the page shows is "bought" here at its price,
// and sold once the price is at its sell-at two hours in a row, or after 3 days at whatever it is then, less
// the auction cut. Alongside, the ones the page skipped or doesn't show (a watched item cheap here,
// or cheap everywhere, a buy dropped for that) are bought the same way with 20g each, so the log
// also says whether the skipping is right.
//
// Each trade keeps its windows (the user: "i cant do this every hour of the day"): how long the
// buy price lasted (at → buyUntil), and how long it could be sold at the sell-at (sellFrom →
// sellUntil), followed up to a day after it got there.

const DAY = 24 * 3600;
const HOUR = 3600;
export const PAPER = { stake: 200000, days: 3, follow: DAY, slack: 1.02 }; // 20g for the ones not shown; sold by day 3

// The trade opened for a buy or a candidate: shown buys at their units, others at the stake
export function paperOpen({ id, name, why, price, units, target, until }, now) {
  // At least one: a Natural flask costs more than the stake, so none was ever traded (found 29 Dec)
  const n = units || Math.max(1, Math.floor(PAPER.stake / price));
  if (!price || !target || n < 1) return null;
  return { id, name, why, at: now, buy: price, units: n, target, last: price, buyUntil: now, ...(until && { until }) };
}

// Back-to-back hours (a run can be late, or two in one hour)
const next = (then, now) => now - then <= 1.5 * HOUR;

// The ledger after this hour. opens: this hour's buys and candidates; priceOf(id): the lowest price
// listed now, or 0. One open trade per item and why. Sold at the first price at its sell-at, after
// the cut; or on day 3 at the last price seen (until: a time of its own, as raid herbs' Sunday)
export function paperHour(ledger, opens, priceOf, now, cut) {
  const open = [];
  const done = [...(ledger?.done || [])];
  const close = (t, sell) => done.push({ ...t, sell, profit: Math.round(t.units * (sell * (1 - cut) - t.buy)) });
  for (const t0 of ledger?.open || []) {
    const p = priceOf(t0.id) || 0;
    const t = { ...t0, last: p || t0.last };
    if (t.sellFrom) {
      // Sold: how long it stayed there
      if (p >= t.target && next(t.sellUntil, now) && now - t.sellFrom < PAPER.follow) open.push({ ...t, sellUntil: now });
      else close(t, t.sell);
      continue;
    }
    if (p && p <= t.buy * PAPER.slack && next(t.buyUntil, now)) t.buyUntil = now;
    // At the sell-at two hours in a row before it counts as sold, at the lower of the two (the user,
    // 22 Dec, from Goonberg Terminal's rule that a rise shows in two scans): one odd listing or an
    // hour's buyout isn't a price anyone sells hundreds at (Mystery Meat, Pristine Leather and Hyjal
    // Berries "sold" at one-hour spikes of 10-30x, +450-530g each on paper)
    if (p && p >= t.target) {
      if (t.seen && next(t.seen.at, now)) {
        const { seen, ...rest } = t;
        open.push({ ...rest, sellFrom: seen.at, sellUntil: now, sell: Math.min(seen.price, p) });
      } else open.push({ ...t, seen: { at: now, price: p } });
      continue;
    }
    delete t.seen;
    if (t.until ? now >= t.until : now - t.at >= PAPER.days * DAY) close(t, t.last);
    else open.push(t);
  }
  for (const o of opens) {
    if (open.some((t) => t.id === o.id && t.why === o.why)) continue;
    const t = paperOpen(o, now);
    if (t) open.push(t);
  }
  return { open, done };
}

// What the page said to buy and is now at its sell-at: the page says to sell it (the user, 29 Dec).
// One row an item, from the cheapest it was shown at
export const SHOWN = ['buy', 'hold', 'recipe', 'raid weekend', 'firewater', 'swing', 'dip'];
export function sellsNow(ledger, priceOf) {
  const out = new Map();
  for (const t of ledger?.open || []) {
    const price = priceOf(t.id) || 0;
    if (!SHOWN.includes(t.why) || !price || price < t.target) continue;
    if (!out.has(t.id) || t.buy < out.get(t.id).buy) out.set(t.id, { id: t.id, name: t.name, price, buy: t.buy });
  }
  return [...out.values()];
}

// Per why: trades closed, how many made gold, the gold made or lost, and on what was spent. Those
// sold on a one-hour spike, from before two hours were needed (22 Dec), are only counted (spikes):
// they made a third of the paper gold. A win closes in hours and a loss on day 3, so the closed
// ones alone look too good (23 Dec: 12 of 12 buys won, while all 5 open were under water): the open
// ones are counted too, at what they'd make or lose sold now (openNow)
const NONE = { trades: 0, won: 0, profit: 0, spent: 0, spikes: 0, open: 0, openNow: 0 };
export function paperSummary(ledger, cut = 0.05) {
  const out = {};
  for (const t of ledger?.done || []) {
    const s = (out[t.why] ||= { ...NONE });
    if (t.sellFrom && t.sellUntil === t.sellFrom) { s.spikes += 1; continue; }
    s.trades += 1;
    if (t.profit > 0) s.won += 1;
    s.profit += t.profit;
    s.spent += t.units * t.buy;
  }
  for (const t of ledger?.open || []) {
    const s = (out[t.why] ||= { ...NONE });
    s.open += 1;
    s.openNow += Math.round(t.units * ((t.sell || t.last) * (1 - cut) - t.buy));
  }
  return out;
}
