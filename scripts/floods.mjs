// Floods: someone lists far more of an item than usual and its price drops. Each hour this
// notes when one starts and when the price comes back, in log/floods.json (committed: a few
// hundred bytes a flood, and weeks of it shouldn't be lost with the Actions cache). Over time
// that says how long a flood takes to clear, so a flooded row can say "usually back in 3 days".
//
// A flood: units listed at least double the usual at this hour, and the price to buy a few at
// most 80% of its usual (scripts/watch.mjs, usualPrice). Back: the price at 90% of that usual again. Given up after 14
// days (the item's usual price has moved on; it counts as not back).

const median = (xs) => { const v = [...xs].sort((a, b) => a - b); const m = v.length >> 1; return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2; };

const GIVE_UP = 14 * 86400;
// Past floods needed before the page says how long they take
export const ENOUGH = 3;

// A flood clearing: there was one in the last 3 days (at least double the usual listed), most
// of it has sold (listed down to 60% of the most, and under double the usual again), and the
// price is still low (at most 85% of its usual). Buy then: the supply is going and the price
// hasn't caught up. Essence of Earth, 4 Dec: 1,137 listed at most, 418 now (usually ~225),
// 2g50 against 3g50. Not Mojo the same day: half sold, but still 7 times the usual listed
export const isClearing = (r) => !!(r.now && r.usual && r.listedUsual && r.listedPeak
  && r.listedPeak >= 2 * r.listedUsual && r.listed <= 0.6 * r.listedPeak && r.listed < 2 * r.listedUsual
  && r.now <= 0.85 * r.usual);

export const isFlood = (r, usual) => r.now && usual && r.listedUsual
  && r.listed >= 2 * r.listedUsual && r.now <= 0.8 * usual;

// The log after this hour: open floods carried on, closed or started; closed ones kept.
// log: { open: { [id]: { start, price, usual } }, done: [{ id, start, days, back }] }
export function updateFloods(log, rows, now) {
  const open = { ...log.open };
  const done = [...log.done];
  for (const r of rows) {
    const usual = r.usual || (r.week?.length >= 3 ? median(r.week) : 0);
    const flood = open[r.id];
    if (flood) {
      const back = r.now && r.now >= 0.9 * flood.usual;
      if (back || now - flood.start > GIVE_UP) {
        done.push({ id: r.id, start: flood.start, days: Math.round(((now - flood.start) / 86400) * 10) / 10, back: !!back });
        delete open[r.id];
      }
    } else if (isFlood(r, usual)) {
      open[r.id] = { start: now, price: r.now, usual: Math.round(usual) };
    }
  }
  return { open, done };
}

// How long floods take to clear: the middle of the ones that came back, once there are
// enough; null before that
export function backInDays(log) {
  const back = log.done.filter((f) => f.back);
  return back.length >= ENOUGH ? Math.max(1, Math.round(median(back.map((f) => f.days)))) : null;
}
