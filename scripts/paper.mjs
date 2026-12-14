// Paper trading: would listening to this page have made gold? (the user, 14 Dec: "if i listened to
// you i would win or lose"). For Claude to vet its own calls, not shown on the page: asked, it lists
// what was missed (`npm run learn`). Every hour each buy the page shows is "bought" here at its price,
// and sold the first hour the price is at its sell-at, or after 3 days at whatever it is then, less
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
export function paperOpen({ id, name, why, price, units, target }, now) {
  const n = units || Math.floor(PAPER.stake / price);
  if (!price || !target || n < 1) return null;
  return { id, name, why, at: now, buy: price, units: n, target, last: price, buyUntil: now };
}

// Back-to-back hours (a run can be late, or two in one hour)
const next = (then, now) => now - then <= 1.5 * HOUR;

// The ledger after this hour. opens: this hour's buys and candidates; priceOf(id): the lowest price
// listed now, or 0. One open trade per item and why. Sold at the first price at its sell-at, after
// the cut; or on day 3 at the last price seen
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
    if (p && p >= t.target) open.push({ ...t, sellFrom: now, sellUntil: now, sell: p });
    else if (now - t.at >= PAPER.days * DAY) close(t, t.last);
    else open.push(t);
  }
  for (const o of opens) {
    if (open.some((t) => t.id === o.id && t.why === o.why)) continue;
    const t = paperOpen(o, now);
    if (t) open.push(t);
  }
  return { open, done };
}

// Per why: trades closed, how many made gold, the gold made or lost, and on what was spent
export function paperSummary(ledger) {
  const out = {};
  for (const t of ledger?.done || []) {
    const s = (out[t.why] ||= { trades: 0, won: 0, profit: 0, spent: 0 });
    s.trades += 1;
    if (t.profit > 0) s.won += 1;
    s.profit += t.profit;
    s.spent += t.units * t.buy;
  }
  return out;
}
