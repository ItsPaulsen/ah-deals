// TradeSkillMaster's public price files (tradeskillmaster.com/public-data): free, no key. The
// one thing Blizzard's data can't tell us is what actually sells; TSM's region file has it,
// from its addon users' sales:
//   avgSalePrice  what it sold for, on average
//   soldPerDay    how many sold a day, all of EU Forever
//   saleRate      the share of listings that sold (0.45 = 45%)
// Its realm file has its market value for our house, a check on our own usual price.
//
// Their terms: credit "Pricing data from TradeSkillMaster" with a link wherever it's shown
// (site/app.js), download each file at most once per update (asked with its ETag: an
// unchanged file isn't sent again), and don't sell or republish the data in bulk.
// Cached in data/tsm.json (the Actions cache, with the history).

import fs from 'node:fs/promises';

const BASE = 'https://public-data.tradeskillmaster.com/forever/eu';
const FILES = { region: `${BASE}/region/items.csv`, realm: `${BASE}/realm/pvp-horde/items.csv` };

// One CSV line into fields; names can hold commas, in quotes
function fields(line) {
  const out = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quoted) {
      if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') quoted = false; else cur += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { out.push(cur); cur = ''; } else cur += c;
  }
  out.push(cur);
  return out;
}

// The file as { itemId: { column: number } }, numbers only (names come from Blizzard)
export function parseCsv(text) {
  const [head, ...lines] = text.trim().split(/\r?\n/);
  const cols = fields(head);
  const out = {};
  for (const line of lines) {
    const f = fields(line);
    const row = {};
    cols.forEach((c, i) => { if (c !== 'itemId' && c !== 'name' && c !== 'updatedAt' && f[i] !== '') row[c] = Number(f[i]); });
    out[f[0]] = row;
  }
  return out;
}

// Both files, from the cache when TSM hasn't updated them. Null when TSM can't be reached and
// nothing is cached: the page goes on without its sales
export async function fetchTsm(cacheFile) {
  let cache = {};
  try { cache = JSON.parse(await fs.readFile(cacheFile, 'utf8')); } catch { /* first run */ }
  for (const [key, url] of Object.entries(FILES)) {
    try {
      const res = await fetch(url, { headers: cache[key]?.etag ? { 'If-None-Match': cache[key].etag } : {} });
      if (res.status === 304) continue;
      if (!res.ok) throw new Error(`${res.status}`);
      cache[key] = { etag: res.headers.get('etag'), items: parseCsv(await res.text()) };
      console.log(`TSM: new ${key} file`);
    } catch (err) {
      console.log(`TSM ${key} skipped: ${err.message}`);
    }
  }
  await fs.writeFile(cacheFile, JSON.stringify(cache));
  return cache.region ? cache : null;
}

// A watch row's sales, from the region file; nothing when TSM doesn't have the item
export function salesFor(tsm, id) {
  const r = tsm?.region?.items?.[id];
  if (!r?.soldPerDay) return null;
  return { avg: r.avgSalePrice || 0, perDay: r.soldPerDay, rate: r.saleRate || 0 };
}
