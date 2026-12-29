// Swings of the Natural flasks and their herbs (the user, 29 Dec: they go up and down almost every
// day, yet none is ever on Buy; they want what's good to buy and sell on the page). The four that did
// well are shown, marked a guess ("swing"); all are paper traded ("swing, not shown").
//
// They do swing, but half of it is hindsight. Of 36 rules tried on 45 days here, most lost from 9 to
// 18 Dec (raids opening) and most made gold from 19 Dec. This one, since 9 Dec: Marefoil 7 of 7,
// Demonsage 2 of 2, Aggression 3 of 3, Precision 2 of 3, but Death Lotus 1 of 6 (mean -33%). A
// handful each, and the rule picked afterwards: the log has to say which are worth showing

import { awake } from './raidweekend.mjs';

const median = (xs) => { const v = [...xs].sort((a, b) => a - b); const m = v.length >> 1; return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2; };

// Flasks of Natural Aggression and Precision, Death Lotus, Demonsage, Marefoil, Mountain Silversage, Dreamfoil
export const SWING_IDS = [274274, 274275, 248822, 248821, 248823, 13465, 13463];
export const SWING_SHOWN = [248823, 248821, 274274, 274275]; // Marefoil, Demonsage, both flasks
export const SWING = { hours: 72, least: 36, below: 0.9, target: 1.15 }; // sold by day 3, as all paper trades

// The candidates this hour: watch rows 10% or more under the middle of their last three days
export function swingBuys(rows, now) {
  if (!awake(now)) return [];
  return (rows || []).filter((r) => SWING_IDS.includes(r.id) && r.now).flatMap((r) => {
    const past = (r.line || []).slice(-SWING.hours).filter((p) => p > 0);
    if (past.length < SWING.least || r.now > SWING.below * median(past)) return [];
    return [{ id: r.id, name: r.name, price: r.now, target: Math.round(r.now * SWING.target) }];
  });
}

// Those shown on Buy, with what's listed within 2% of the price now, cheapest first
export function swingFlips(rows, listings, now, cut) {
  return swingBuys(rows, now).filter((b) => SWING_SHOWN.includes(b.id)).flatMap((b) => {
    const cheap = (listings[String(b.id)] || []).filter(([p]) => p <= b.price * 1.02);
    if (!cheap.length) return [];
    const r = rows.find((x) => x.id === b.id);
    const units = cheap.reduce((t, [, q]) => t + q, 0);
    const cost = cheap.reduce((t, [p, q]) => t + p * q, 0);
    return [{
      id: b.id, name: b.name, quality: r.quality, icon: r.icon, swing: true,
      units, cost, maxPrice: cheap.at(-1)[0], usual: b.target, profit: Math.round(units * b.target * (1 - cut) - cost),
      why: ['10% or more under its last three days', 'a guess: few trades behind it yet'],
    }];
  });
}
