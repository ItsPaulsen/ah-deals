// Calls: were they right? Once a day per item, each call the page makes (cheap, high, a flood
// clearing, and rising: the raid kit's "Buy now, rising" and any watch item climbing all week) is noted with its price, then checked 3 and 7 days on. Kept
// in log/calls.json (committed, as floods: a few KB a month). Read with `npm run learn`.
//
// Right means: cheap or clearing, the price went up; high, it went down; rising, it went on up (so
// buying then beat waiting).

import { stillRising } from './watch.mjs';

const DAY = 86400;
const median = (xs) => { const v = [...xs].sort((a, b) => a - b); const m = v.length >> 1; return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2; };

// The calls in this hour's rows: watch labels and the kit's rising ones
export function callsNow(watch, kit) {
  const out = watch.filter((r) => r.now && (r.label === 'cheap' || r.label === 'high')).map((r) => ({ id: r.id, call: r.clearing ? 'clearing' : r.label, price: r.now }));
  // Cheap here but cheap or falling on other houses too (scripts/houses.mjs): not called, but logged
  // as "everywhere", so the log keeps saying whether skipping them is right
  for (const r of watch.filter((x) => x.now && x.everywhere)) out.push({ id: r.id, call: 'everywhere', price: r.now });
  // Rising: every watch item climbing all week and still climbing today (stillRising, as the
  // kit's "Buy now, rising"), not only the kit's. Logged, not shown
  // yet: learn says whether things that rise here keep rising (momentum) before it's a buy
  const rising = (r) => r.week?.length >= 6 && stillRising(r.now, r.week);
  const ids = new Set();
  for (const r of [...(kit || []).filter((k) => k.call === 'soon'), ...watch.filter(rising)]) {
    if (ids.has(r.id)) continue;
    ids.add(r.id);
    out.push({ id: r.id, call: 'rising', price: r.now });
  }
  // Kit items over their usual multiple of today's mats (scripts/watch.mjs FALL): does it fall?
  for (const k of (kit || []).filter((x) => x.call === 'falling' && x.now)) out.push({ id: k.id, call: 'falling', price: k.now });
  return out;
}

// The log after this hour. log: { open: [{ id, call, day, price, after3? }], done: [... after7] }
// day: the UTC day it was made (one call per item, call and day). prices: { id: price now }
export function updateCalls(log, calls, prices, now) {
  const day = Math.floor(now / DAY);
  const open = [];
  const done = [...log.done];
  for (const c of log.open) {
    const p = prices[c.id];
    const next = { ...c };
    if (p && next.after3 === undefined && day - c.day >= 3) next.after3 = p;
    if (p && day - c.day >= 7) done.push({ ...next, after7: p });
    else if (day - c.day < 14) open.push(next); // not listed for a week after: dropped
  }
  for (const c of calls) {
    if (!open.some((o) => o.id === c.id && o.call === c.call && o.day === day)) open.push({ ...c, day });
  }
  return { open, done };
}

const right = (c, after) => (c.call === 'high' || c.call === 'sim dropped' ? after < c.price : after > c.price);

// Per call: how many have been checked, how often they were right after 3 and 7 days, and the
// middle price change after 7 (as a fraction)
export function summary(log) {
  const out = {};
  for (const call of ['cheap', 'clearing', 'high', 'rising', 'everywhere', 'recipe', 'sim added', 'sim dropped']) {
    const all = [...log.done, ...log.open].filter((c) => c.call === call);
    const at3 = all.filter((c) => c.after3 !== undefined);
    const at7 = log.done.filter((c) => c.call === call);
    out[call] = {
      checked3: at3.length,
      right3: at3.filter((c) => right(c, c.after3)).length,
      checked7: at7.length,
      right7: at7.filter((c) => right(c, c.after7)).length,
      change7: at7.length ? Math.round(median(at7.map((c) => c.after7 / c.price - 1)) * 100) / 100 : null,
    };
  }
  return out;
}

// Hold buys (watch.mjs holdFlips) rest on the "cheap" call coming true, so they're only offered
// once the log shows it does: at least PROOF.min cheap and clearing calls checked after 3 days,
// PROOF.rate of them right. On 7 Dec it stood at 10 of 21 (48%): a coin flip, so off. The 85%
// buys are offered as before: tested on a month of history (scripts/deals.mjs RULES)
export const PROOF = { min: 30, rate: 0.6 };
export function holdsEarned(log) {
  const s = summary(log);
  const checked = s.cheap.checked3 + s.clearing.checked3;
  return checked >= PROOF.min && (s.cheap.right3 + s.clearing.right3) / checked >= PROOF.rate;
}
