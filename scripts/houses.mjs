// Other Forever auction houses, as a check on a dip here (Umbral Market's free API: umbralmarket.com/forever,
// "Data by Umbral Market"; only read here, never shown or passed on).
//
// Backtests, 14 Dec, a month of daily prices from 16 houses:
// - A raid item down 25%+ in a day came back 20% within 3 days 63% of the time when the drop was its
//   own house's (not flooded), but only 36–48% when it fell on two or more of four other houses that
//   day: a change for everyone (a Blizzard change, a new supply), not a dip.
// - A raid item 15%+ under its week, flooded, and as cheap against their week on two of four other
//   houses, was back at its usual within 7 days 24% of the time (here only: 50%). The market as a
//   whole sliding to a new level (after raid week, the crates' new herbs), not a dip to buy.

import fs from 'node:fs/promises';

const API = 'https://umbralmarket.com/api/forever/v1';
// Four other houses, one request each an hour (Umbral asks for no more): EU PvP Alliance, EU PvE Horde,
// US PvP Horde, US PvP Alliance. Ours is EU PvP Horde (set A, house 113)
const PANEL = [['eu', 'A', 'alliance', 110], ['eu', 'B', 'horde', 114], ['us', 'A', 'horde', 113], ['us', 'A', 'alliance', 110]];
export const WIDE = { fall: -20, below: 0.85, houses: 2 }; // 20%+ down in 24 hours, or 15% under the week, on two of the four
const HEADERS = { 'User-Agent': 'ah-deals (a personal price tool)', 'Accept-Encoding': 'gzip' };
const DAY = 24 * 3600;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function getJson(path) {
  const res = await fetch(`${API}${path}`, { headers: HEADERS, signal: AbortSignal.timeout(60000) });
  if (!res.ok) throw new Error(`Umbral ${res.status}`);
  return res.json();
}

// Each panel house's week: the median market value of the last 7 whole days, per item. Asked once a
// day (four requests), kept in file
export async function panelWeeks(file, now, wait = 2000) {
  let saved = null;
  try { saved = JSON.parse(await fs.readFile(file, 'utf8')); } catch { /* first run */ }
  if (saved && now - saved.at < DAY) return saved.weeks;
  const weeks = [];
  for (const [region, , , house] of PANEL) {
    const { days, items } = await getJson(`/history?region=${region}&house=${house}`);
    const today = days.length - 1; // today so far: not a whole day
    const week = {};
    for (const [id, rows] of Object.entries(items)) {
      const mkt = rows.slice(Math.max(0, today - 7), today).filter(Boolean).map((r) => r[1]).filter((v) => v > 0).sort((a, b) => a - b);
      if (mkt.length >= 5) week[id] = mkt[Math.floor(mkt.length / 2)];
    }
    weeks.push(week);
    await sleep(wait);
  }
  await fs.writeFile(file, JSON.stringify({ at: now, weeks }));
  return weeks;
}

// For each id: on how many panel houses it fell 20%+ in the last 24 hours (falls), and on how many it's
// 15%+ under that house's week (cheap, when weeks are known). Null when Umbral can't be reached: then
// nothing changes, the dip is judged on our house alone
export async function fallsElsewhere(ids, weeks = null, wait = 2000) {
  const want = new Set(ids.map(Number));
  const out = new Map([...want].map((id) => [id, { falls: 0, cheap: 0 }]));
  try {
    for (const [k, [region, set, faction]] of PANEL.entries()) {
      const { fields, rows } = await getJson(`/items?region=${region}&set=${set}&faction=${faction}`);
      const [id, bkey, chg, mkt] = ['id', 'bkey', 'chg24', 'mkt'].map((f) => fields.indexOf(f));
      for (const r of rows) {
        if (!want.has(r[id]) || r[bkey]) continue;
        const o = out.get(r[id]);
        if (r[chg] != null && r[chg] <= WIDE.fall) o.falls += 1;
        const week = weeks?.[k]?.[r[id]];
        if (week && r[mkt] && r[mkt] <= week * WIDE.below) o.cheap += 1;
      }
      await sleep(wait);
    }
    return out;
  } catch (err) {
    console.log(`Other houses skipped: ${err.message}`);
    return null;
  }
}

export const fallingEverywhere = (seen, id) => (seen?.get(Number(id))?.falls ?? 0) >= WIDE.houses;
export const cheapEverywhere = (seen, id) => (seen?.get(Number(id))?.cheap ?? 0) >= WIDE.houses;
