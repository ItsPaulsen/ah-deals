// Hotfixes and builds, before their prices move (the user, 18 Dec: the 17 Dec hotfix doubled herbs
// per node; Black Lotus went 15g to 8g in a day). Every Forever change lands on foreverchanges.pro,
// whose feed (one small request, every few hours) says what each changed in a paragraph. Each new
// entry is kept in log/patches.json with the items it names: by name ("Swiftstrike Steak"), or by
// the group it names ("herbs", "mana potions", "raid flasks").
//
// Whether a drop after a hotfix is a dip that comes back or a new level is not known yet: the 11 Dec
// recipe cut (fewer herbs in flasks) dipped herbs and they came back, says the user; the 17 Dec one
// adds supply and may stay down. So nothing is shown for it: each named item that falls 20% under its
// price the day before is paper traded ("patch"), sold if it's back near that price within 3 days.
// The paper ledger keeps the score (scripts/paper.mjs)

import fs from 'node:fs/promises';

const FEED = 'https://foreverchanges.pro/patch-notes/feed.xml';
const HOUR = 3600;
const DAY = 24 * HOUR;
// Asked every 3 hours; patches kept a month; a drop counts for a week after the patch, at 20% under
// the day before, sold at 90% of that day's price ("patch") or 20% over what it was bought at
// ("patch bounce")
export const PATCH = { every: 3 * HOUR, keep: 30 * DAY, days: 7, drop: 0.8, back: 0.9, bounce: 1.2 };

// The herbs by name (the item data kept has no subclass): Classic's, and Forever's own
export const HERBS = ['Peacebloom', 'Silverleaf', 'Earthroot', 'Mageroyal', 'Briarthorn', 'Stranglekelp', 'Bruiseweed',
  'Wild Steelbloom', 'Grave Moss', 'Kingsblood', 'Liferoot', 'Fadeleaf', 'Goldthorn', "Khadgar's Whisker",
  'Wintersbite', 'Firebloom', 'Purple Lotus', "Arthas' Tears", 'Sungrass', 'Blindweed', 'Ghost Mushroom',
  'Gromsblood', 'Golden Sansam', 'Dreamfoil', 'Mountain Silversage', 'Plaguebloom', 'Icecap', 'Black Lotus',
  'Demonsage', 'Marefoil', 'Death Lotus'];
// A group the text names, and the item names in it
const GROUPS = [
  [/\bherbs?\b|herbalism/i, (n) => HERBS.includes(n)],
  [/\bmana potions?\b/i, (n) => / Mana Potion$/.test(n)],
  [/\bhealing potions?\b/i, (n) => / Healing Potion$/.test(n)],
  [/\bflasks?\b/i, (n) => /^Flask of /.test(n)],
  [/\belixirs?\b/i, (n) => /^Elixir of |Elixir$/.test(n)],
];

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", '#39': "'" };
const unescape = (s) => s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
  .replace(/&(amp|lt|gt|quot|apos|#39);/g, (_, e) => ENTITIES[e])
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
  .replace(/<[^>]+>/g, ' ');

// The feed's entries: { guid, at (unix), title, link, text }
export function parseFeed(xml) {
  return [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].map(([, body]) => {
    const tag = (t) => unescape((body.match(new RegExp(`<${t}[^>]*>([\\s\\S]*?)</${t}>`)) || [])[1] || '').trim();
    return { guid: tag('guid') || tag('link'), at: Math.floor(Date.parse(tag('pubDate')) / 1000) || 0, title: tag('title'), link: tag('link'), text: tag('description') };
  }).filter((e) => e.guid && e.at);
}

// The items an entry names, from the items the auction house has (id → name): whole names, then groups.
// Typographic apostrophes as plain ones, so "Arthas’ Tears" matches
export function itemsNamed(entry, names) {
  const text = `${entry.title} ${entry.text}`.replace(/[’‘]/g, "'");
  const groups = GROUPS.filter(([re]) => re.test(text)).map(([, inGroup]) => inGroup);
  const ids = [];
  for (const [id, name] of Object.entries(names)) {
    if (!name || name.length < 5 || /^Craftsman's Writ/.test(name)) continue;
    const named = text.includes(name) && new RegExp(`\\b${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}s?\\b`).test(text);
    if (named || groups.some((inGroup) => inGroup(name))) ids.push(Number(id));
  }
  return ids.sort((a, b) => a - b);
}

async function fetchFeed() {
  const res = await fetch(FEED, { headers: { 'User-Agent': 'ah-deals (a personal price tool)' }, signal: AbortSignal.timeout(30000) });
  if (!res.ok) throw new Error(`feed ${res.status}`);
  return res.text();
}

// The log after this run: new live entries (not PTR: not on the realms) with the items they name.
// The feed asked at most every 3 hours; down, the log as it was
export async function patchWatch(file, now, names, get = fetchFeed) {
  let log = { at: 0, seen: [], patches: [] };
  try { log = JSON.parse(await fs.readFile(file, 'utf8')); } catch { /* first run */ }
  if (now - log.at < PATCH.every) return log;
  try {
    const entries = parseFeed(await get());
    const seen = new Set(log.seen);
    const fresh = entries.filter((e) => !seen.has(e.guid) && !/^PTR\b/.test(e.title));
    const added = fresh.map((e) => ({ guid: e.guid, at: e.at, title: e.title, link: e.link, ids: itemsNamed(e, names) }));
    const patches = [...log.patches, ...added].filter((p) => now - p.at < PATCH.keep).sort((a, b) => a.at - b.at);
    log = { at: now, seen: [...new Set([...log.seen, ...entries.map((e) => e.guid)])].slice(-200), patches };
    for (const p of added) console.log(`Patch: ${p.title}, ${p.ids.length} items named`);
  } catch (err) {
    console.log(`Patch notes skipped: ${err.message}`);
  }
  // Written every time, so the workflow always has it to commit
  await fs.writeFile(file, `${JSON.stringify(log, null, 1)}\n`);
  return log;
}

// When each item's usual price starts over: the end of the UTC day of the newest hotfix naming it
// (deals.mjs findDeals counts only the hours after it). { id: time }
export function patchResets(log) {
  const out = {};
  for (const p of log?.patches || []) {
    const end = (Math.floor(p.at / DAY) + 1) * DAY;
    for (const id of p.ids) out[id] = Math.max(out[id] || 0, end);
  }
  return out;
}

// Paper trades for this hour: each item a patch of the last week names, 20% or more under its price
// the UTC day before the patch (before(id, day)), to sell back at 90% of that. One per item: the
// newest patch naming it
export function patchOpens(log, priceOf, before, nameOf, now) {
  const out = new Map();
  for (const p of [...(log?.patches || [])].sort((a, b) => b.at - a.at)) {
    if (now - p.at > PATCH.days * DAY) continue;
    const day = new Date((p.at - DAY) * 1000).toISOString().slice(0, 10);
    for (const id of p.ids) {
      if (out.has(id)) continue;
      const was = before(id, day);
      const price = priceOf(id);
      if (!was || !price || price > was * PATCH.drop) continue;
      out.set(id, [
        { id, name: nameOf(id), why: 'patch', price, target: Math.round(was * PATCH.back) },
        // The other bet (19 Dec): after a supply change the old price doesn't come back, but a
        // panic drop overshoots the new level and bounces. Both scored side by side
        { id, name: nameOf(id), why: 'patch bounce', price, target: Math.round(price * PATCH.bounce) },
      ]);
    }
  }
  return [...out.values()].flat();
}
