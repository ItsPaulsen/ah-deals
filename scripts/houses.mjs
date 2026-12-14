// Other Forever auction houses, as a check on a dip here (Umbral Market's free API: umbralmarket.com/forever,
// "Data by Umbral Market"; only read here, never shown or passed on).
//
// Backtest, 14 Dec, a month of daily prices from 16 houses: a raid item down 25%+ in a day came back
// 20% within 3 days 63% of the time when the drop was its own house's (not flooded), but only 36–48%
// when the same item fell on two or more of four other houses that day: a change for everyone (a
// Blizzard change, a new supply), a new level, not a dip. So a cheap raid item that's falling
// everywhere isn't a buy.

const API = 'https://umbralmarket.com/api/forever/v1';
// Four other houses, one request each an hour (Umbral asks for no more): EU PvP Alliance, EU PvE Horde,
// US PvP Horde, US PvP Alliance. Ours is EU PvP Horde (set A)
const PANEL = [['eu', 'A', 'alliance'], ['eu', 'B', 'horde'], ['us', 'A', 'horde'], ['us', 'A', 'alliance']];
export const WIDE = { fall: -20, houses: 2 }; // 20%+ down in 24 hours, on two of the four

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// For each id, on how many of the panel's houses it fell 20%+ in the last 24 hours; null when Umbral
// can't be reached (then nothing changes: the dip is judged on our house alone, as before)
export async function fallsElsewhere(ids, wait = 2000) {
  const want = new Set(ids.map(Number));
  const falls = new Map([...want].map((id) => [id, 0]));
  try {
    for (const [region, set, faction] of PANEL) {
      const res = await fetch(`${API}/items?region=${region}&set=${set}&faction=${faction}`, {
        headers: { 'User-Agent': 'ah-deals (a personal price tool)', 'Accept-Encoding': 'gzip' },
        signal: AbortSignal.timeout(30000),
      });
      if (!res.ok) throw new Error(`Umbral ${res.status}`);
      const { fields, rows } = await res.json();
      const [id, bkey, chg] = ['id', 'bkey', 'chg24'].map((f) => fields.indexOf(f));
      for (const r of rows) if (want.has(r[id]) && !r[bkey] && r[chg] <= WIDE.fall) falls.set(r[id], falls.get(r[id]) + 1);
      await sleep(wait);
    }
    return falls;
  } catch (err) {
    console.log(`Other houses skipped: ${err.message}`);
    return null;
  }
}

export const fallingEverywhere = (falls, id) => (falls?.get(Number(id)) ?? 0) >= WIDE.houses;
