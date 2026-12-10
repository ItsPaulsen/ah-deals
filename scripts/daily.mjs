// The long record: one small file a day (log/daily/YYYY-MM-DD.json), kept for good and committed,
// so months of the market can be studied for patterns (the user, 10 Dec: "keep getting valuable
// data and see patterns for the market"). The hourly history (deals.mjs addHour) keeps 14 days in
// the Actions cache, which can't be read back from here; this record can.
//
// Each item people use up and buy again (deals.mjs FLIP_CLASSES: consumables, trade goods,
// reagents, ammo), each UTC day it was listed: [middle lowest price, cheapest, dearest (copper),
// middle units listed, units sold that day or -1 when not all hours could be told]
import { FLIP_CLASSES } from './deals.mjs';

const DAY = 86400;
const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2);
};

// Days to write: every whole UTC day the history covers (20+ hours of it), before today
export function wholeDays(hours, now) {
  const today = Math.floor(now / DAY) * DAY;
  const count = new Map();
  for (const h of hours) {
    const d = Math.floor(h / DAY) * DAY;
    if (d < today) count.set(d, (count.get(d) || 0) + 1);
  }
  return [...count].filter(([, n]) => n >= 20).map(([d]) => d);
}

export const dayName = (d) => new Date(d * 1000).toISOString().slice(0, 10);

export function dayRecord(history, day, items) {
  const at = history.hours.map((h, i) => (h >= day && h < day + DAY ? i : -1)).filter((i) => i >= 0);
  const told = at.every((i) => history.told?.[i]);
  const out = {};
  for (const [id, row] of Object.entries(history.items)) {
    if (id.includes(':') || !FLIP_CLASSES.has(items[id]?.cls)) continue;
    const p = at.map((i) => row[i]).filter((x) => x > 0);
    if (!p.length) continue;
    const u = at.map((i) => history.units?.[id]?.[i] || 0).filter((x) => x > 0);
    const sold = told ? at.reduce((t, i) => t + (history.sold?.[id]?.[i] || 0), 0) : -1;
    out[id] = [median(p), Math.min(...p), Math.max(...p), u.length ? median(u) : 0, sold];
  }
  return { day: dayName(day), hours: at.length, items: out };
}
