// The watch list: raid and Tier 0.5 items, each priced against its own week, so it shows when
// one is cheap to stock up on or high enough to sell. Prices come from Forever AH
// (forever-ah.com: free, no key, about one request a second; credit it and Blizzard's API).
//
// Hourly: one market request for every item (current price, 14- and 60-day value).
// Daily: each item's daily medians for the last 7 days, cached in data/watch-days.json.

import fs from 'node:fs/promises';

const API = 'https://forever-ah.com';
const HOUSE = 21; // Forever AH's key for EU house 113, PvP Horde
const DAYS_REFRESH = 20 * 3600; // re-pull the week once it's this old (seconds)

// note: why it's on the list, shown on the row
export const WATCH = [
  { id: 13510, note: 'Raid flask' },
  { id: 13512, note: 'Raid flask' },
  { id: 13511, note: 'Raid flask' },
  { id: 13468, note: 'Flask herb' },
  { id: 13463, note: 'Flask herb' },
  { id: 8846, note: 'Flask herb' },
  { id: 13457, note: 'Onyxia fire resistance' },
  { id: 7068, note: 'Fire potions' },
  { id: 7078, note: 'Fire mat' },
  { id: 13452, note: 'Raid elixir' },
  { id: 13454, note: 'Raid elixir' },
  { id: 9264, note: 'Raid elixir' },
  { id: 13442, note: 'Raid potion' },
  { id: 13444, note: 'Raid potion' },
  { id: 13455, note: 'Raid potion' },
  { id: 20520, note: 'Raid mana' },
  { id: 20750, note: 'Weapon oil' },
  { id: 12360, note: 'Crafting mat' },
  { id: 12363, note: 'Crafting mat' },
  { id: 20725, note: 'Enchanting' },
  { id: 7076, note: 'Crafting mat' },
  { id: 12804, note: 'Crafting mat' },
  { id: 12811, note: 'Crafting mat' },
  { id: 15407, note: 'Tier 0.5' },
  { id: 14342, note: 'Tier 0.5' },
  { id: 11371, note: 'Tier 0.5' },
  { id: 12810, note: 'Tier 0.5' },
  { id: 248822, note: 'Hyjal flask herb' },
  { id: 248821, note: 'Hyjal flask herb' },
  { id: 248823, note: 'Hyjal flask herb' },
  { id: 274030, note: 'Hyjal tier mat', name: 'Malleable Essence of Nature' },
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function get(path) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await fetch(API + path, { headers: { 'User-Agent': 'ah-deals (personal, hourly)' } });
    if (res.status === 429) {
      await sleep((Number(res.headers.get('retry-after')) || 5) * 1000);
      continue;
    }
    if (!res.ok) throw new Error(`Forever AH ${path}: ${res.status}`);
    return res.json();
  }
  throw new Error(`Forever AH ${path}: rate limited`);
}

// Cheap: under every day's median this week, and not above its 60-day value (a week can sit
// high: Mooncloth was "under its week" at 68g with a 60-day value of 59g).
// High: at or over the week's highest. Else normal.
export function label(now, week, value60 = 0) {
  if (!now || week.length < 3) return 'normal';
  if (now < Math.min(...week) && (!value60 || now <= value60)) return 'cheap';
  if (now >= Math.max(...week)) return 'high';
  return 'normal';
}

const ORDER = { cheap: 0, normal: 1, high: 2 };

// Rows for the page, or null when Forever AH can't be reached (the page says so)
export async function fetchWatch(daysFile) {
  try {
    const ids = WATCH.map((w) => w.id).join(',');
    const market = await get(`/v1/houses/${HOUSE}/market?ids=${ids}&limit=${WATCH.length}`);
    const byId = new Map(market.rows.map((r) => [r.item.item_id, r]));

    // The week, once a day, one item a second
    let days = {};
    try { days = JSON.parse(await fs.readFile(daysFile, 'utf8')); } catch { /* first run */ }
    const now = Math.floor(Date.now() / 1000);
    if (!days.fetched || now - days.fetched > DAYS_REFRESH) {
      const from = new Date((now - 8 * 86400) * 1000).toISOString();
      const items = {};
      for (const { id } of WATCH) {
        await sleep(1100);
        const h = await get(`/v1/houses/${HOUSE}/items/${id}/history?resolution=day&from=${from}`).catch(() => null);
        // Whole days only: today's is still moving
        const today = new Date().toISOString().slice(0, 10);
        items[id] = (h?.points || []).filter((p) => !p.ts.startsWith(today)).slice(-7).map((p) => p.median_unit);
      }
      days = { fetched: now, items };
      await fs.writeFile(daysFile, JSON.stringify(days));
      console.log('Watch list: pulled the week for each item');
    }

    const rows = WATCH.map(({ id, note, name }) => {
      const r = byId.get(id);
      const week = days.items?.[id] || [];
      const price = r?.current?.min_unit || 0;
      return {
        id,
        note,
        name: r?.item?.name || name || `Item ${id}`,
        quality: (r?.item?.quality || 'common').toLowerCase(),
        now: price,
        listed: r?.current?.quantity || 0,
        weekLow: week.length ? Math.min(...week) : 0,
        weekHigh: week.length ? Math.max(...week) : 0,
        week, // daily medians, oldest first: the row's line
        value60: r?.stats?.historical_value || 0,
        label: price ? label(price, week, r?.stats?.historical_value) : 'none',
      };
    });
    return rows.sort((a, b) => (ORDER[a.label] ?? 3) - (ORDER[b.label] ?? 3));
  } catch (err) {
    console.log(`Watch list skipped: ${err.message}`);
    return null;
  }
}
