// Weekly timing: does an item reliably cost less at one time of the week than another (buy
// Monday morning, sell Wednesday afternoon)? A month of history (4 Dec 2026) hinted so for
// some items (Demonsage, Dark Iron Ore, Jade, Elemental Earth), by 35–60% after the cut, but
// picked from 21 slots on 3 weeks, so maybe luck. This tracks it on weeks to come:
//
// - The record (data/weekparts.json, the Actions cache): each busy item's lowest price, as the
//   middle of each part of each week. Parts: morning 8–12, afternoon 12–18, evening 18–23, in
//   the user's time (CET); 21 a week, Monday morning first. Night hours aren't kept: the user
//   sleeps then. Half a year of weeks.
// - The log (log/timing.json, committed; read with `npm run learn`): each Monday, for items whose
//   earlier weeks agree, the cheapest and dearest part and what that should make after the cut.
//   After the week, what it really made. Only weeks predicted before they happened count.

const median = (xs) => { const v = [...xs].sort((a, b) => a - b); const m = v.length >> 1; return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2; };

const PARTS = [[8, 12], [12, 18], [18, 23]];
const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const PART_NAMES = ['morning', 'afternoon', 'evening'];
const WEEKS_KEPT = 26;
const MIN_PARTS = 15; // a week counts with at least this many of its 21 parts priced
const MIN_GAIN = 0.1; // predicted after the cut, to be worth a call
const CUT = 0.05;

export const partName = (slot) => `${DAYS[Math.floor(slot / 3)]} ${PART_NAMES[slot % 3]}`;

const cet = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'long', hour: 'numeric', hourCycle: 'h23' });
// { week: the Monday it falls in ('2026-11-30', CET), slot: 0–20 } or null at night
export function slotOf(ts) {
  const p = Object.fromEntries(cet.formatToParts(new Date(ts * 1000)).map(({ type, value }) => [type, value]));
  const part = PARTS.findIndex(([a, b]) => +p.hour >= a && +p.hour < b);
  if (part < 0) return null;
  const day = DAYS.indexOf(p.weekday);
  const monday = new Date(Date.UTC(+p.year, +p.month - 1, +p.day - day)).toISOString().slice(0, 10);
  return { week: monday, slot: day * 3 + part };
}

// The record after this hour. prices: { id: lowest price this hour } for the items to keep.
// record: { weeks: { week: { id: [21 middles, 0 = none] } }, cur: { week, slot, prices: { id: [...] } } }
export function addToRecord(record, ts, prices) {
  const next = { weeks: { ...record.weeks }, cur: record.cur };
  const at = slotOf(ts);
  const close = () => {
    const { week, slot, prices: hours } = next.cur;
    const w = { ...(next.weeks[week] || {}) };
    for (const [id, ps] of Object.entries(hours)) {
      const row = [...(w[id] || new Array(21).fill(0))];
      row[slot] = Math.round(median(ps));
      w[id] = row;
    }
    next.weeks[week] = w;
    next.cur = null;
  };
  if (next.cur && (!at || at.week !== next.cur.week || at.slot !== next.cur.slot)) close();
  if (at) {
    next.cur ||= { ...at, prices: {} };
    const hours = { ...next.cur.prices };
    for (const [id, p] of Object.entries(prices)) if (p) hours[id] = [...(hours[id] || []), p];
    next.cur = { ...next.cur, prices: hours };
  }
  const weeks = Object.keys(next.weeks).sort();
  for (const w of weeks.slice(0, Math.max(0, weeks.length - WEEKS_KEPT))) delete next.weeks[w];
  return next;
}

// Each part as a share of its week's middle, for an item's full weeks
function shares(row) {
  const priced = row.filter(Boolean);
  if (priced.length < MIN_PARTS) return null;
  const m = median(priced);
  return row.map((p) => (p ? p / m : 0));
}

// The calls for a week, from the full weeks before it only: per item, the part cheapest and
// dearest in the middle of those weeks, when each was so in every one of them (under and over
// the week's middle), and the gain after the cut at least MIN_GAIN
export function predict(record, week) {
  const before = Object.keys(record.weeks).filter((w) => w < week).sort();
  const ids = new Set(before.flatMap((w) => Object.keys(record.weeks[w])));
  const out = [];
  for (const id of ids) {
    const weeks = before.map((w) => record.weeks[w][id] && shares(record.weeks[w][id])).filter(Boolean);
    if (weeks.length < 2) continue;
    const mid = Array.from({ length: 21 }, (_, s) => (weeks.every((w) => w[s]) ? median(weeks.map((w) => w[s])) : 0));
    const slots = mid.map((v, s) => [s, v]).filter(([, v]) => v);
    if (slots.length < MIN_PARTS) continue;
    slots.sort((a, b) => a[1] - b[1]);
    const [buy, low] = slots[0];
    const [sell, high] = slots.at(-1);
    if (sell <= buy) continue; // sold after it's bought, in the same week
    if (!weeks.every((w) => w[buy] < 1 && w[sell] > 1)) continue;
    const gain = (high * (1 - CUT)) / low - 1;
    if (gain >= MIN_GAIN) out.push({ id: Number(id), buy, sell, gain: Math.round(gain * 100) / 100, weeks: weeks.length });
  }
  return out.sort((a, b) => b.gain - a.gain);
}

// The log after this hour. log: { open: { week: [calls] }, done: [{ ...call, week, real }] }.
// A week's calls are made in its first part (Monday morning), never later: a call made midweek
// would already know part of the answer. Once the week is over, each is checked: the price in
// its sell part after the cut, over the price in its buy part (null when either wasn't priced)
export function updateTiming(log, record, ts) {
  const at = slotOf(ts);
  const open = { ...log.open };
  const done = [...log.done];
  const current = at?.week || record.cur?.week;
  for (const [week, calls] of Object.entries(open)) {
    if (!current || week >= current) continue;
    for (const c of calls) {
      const row = record.weeks[week]?.[c.id];
      const real = row?.[c.buy] && row?.[c.sell] ? Math.round(((row[c.sell] * (1 - CUT)) / row[c.buy] - 1) * 100) / 100 : null;
      done.push({ ...c, week, real });
    }
    delete open[week];
  }
  if (at && at.slot === 0 && !open[at.week] && !done.some((d) => d.week === at.week)) open[at.week] = predict(record, at.week);
  return { open, done };
}

// What learn says: how often the calls made money, and the middle of what they made
export function timingSummary(log) {
  const checked = log.done.filter((d) => d.real !== null);
  if (!checked.length) return null;
  return {
    checked: checked.length,
    won: checked.filter((d) => d.real > 0).length,
    middle: median(checked.map((d) => d.real)),
    predicted: median(checked.map((d) => d.gain)),
  };
}
