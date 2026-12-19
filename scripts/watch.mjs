// The watch list: raid and Tier 0.5 items, each priced against its own week, so it shows when
// one is cheap to stock up on or high enough to sell. Prices come from Forever AH
// (forever-ah.com: free, no key, about one request a second; credit it and Blizzard's API).
//
// Prices are the "price to buy a few": where the cheapest tenth of the units listed ends (p10),
// so one cheap auction doesn't make an item look cheap, and today and the week are the same
// kind of price.
// Hourly: one market request for every item (price now, units listed).
// Daily: each item's last two weeks, hour by hour (price to buy a few, units listed), cached in
// data/watch-days.json. Each day's price is the middle of its hours; units listed are
// compared with the same hour on the days before, as more are listed in the evening.
// Usual price: the last 14 days, recent days counting more, one odd day not moving it (as TSM's
// market value). A plain week's middle lagged a slow slide: Essence of Earth's "usual 3g50"
// when it had sat near 3g20 for a fortnight.

import fs from 'node:fs/promises';
import { isClearing, isFlood } from './floods.mjs';
import { RISK } from './risk.mjs';
import { VENDOR_CAP } from './deals.mjs';
import { sliding, lineOf, steady } from './sales.mjs';

const API = 'https://forever-ah.com';
const HOUSE = 21; // Forever AH's key for EU house 113, PvP Horde
const DAYS_REFRESH = 20 * 3600; // re-pull the week once it's this old (seconds)
const DAYS_VERSION = 4; // the cache's shape: [hour ('2026-12-03T20'), price to buy a few, units listed]

const median = (xs) => { const v = [...xs].sort((a, b) => a - b); const m = v.length >> 1; return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2; };

// note: why it's on the list (for us; the page doesn't show it)
export const WATCH = [
  { id: 13510, note: 'Raid flask' },
  { id: 13512, note: 'Raid flask' },
  { id: 13511, note: 'Raid flask' },
  { id: 13468, note: 'Flask herb' },
  { id: 13463, note: 'Flask herb' },
  { id: 8846, note: 'Flask herb' },
  { id: 13457, note: 'Onyxia fire resistance' },
  { id: 7068, note: 'Fire potions' },
  { id: 7070, note: 'Crafting mat', name: 'Elemental Water' },
  { id: 7069, note: 'Crafting mat', name: 'Elemental Air' },
  { id: 7067, note: 'Crafting mat', name: 'Elemental Earth' },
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
  { id: 7080, note: 'Crafting mat', name: 'Essence of Water' },
  { id: 7082, note: 'Crafting mat', name: 'Essence of Air' },
  { id: 12803, note: 'Crafting mat', name: 'Living Essence' },
  { id: 12808, note: 'Crafting mat', name: 'Essence of Undeath' },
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
  // What WoWSims' Forever presets use (2026-12-03; the hunter's and most casters'), and the
  // herbs they're made from. Some aren't made yet (their recipes come from raids): they show
  // once someone lists one
  { id: 274274, note: 'Raid flask', name: 'Flask of Natural Aggression', quality: 'uncommon' },
  { id: 274273, note: 'Raid flask', name: 'Flask of Natural Accuracy', quality: 'uncommon' },
  { id: 274275, note: 'Raid flask', name: 'Flask of Natural Precision', quality: 'uncommon' },
  { id: 274276, note: 'Raid flask', name: 'Flask of Natural Swiftness', quality: 'uncommon' },
  { id: 250341, note: 'Raid elixir' },
  { id: 250335, note: 'Raid elixir' },
  { id: 21546, note: 'Raid elixir' },
  { id: 250943, note: 'Raid potion' },
  { id: 250937, note: 'Raid potion' },
  { id: 250072, note: 'Raid food' },
  { id: 12217, note: 'Raid food' },
  { id: 18262, note: 'Weapon stone', name: 'Elemental Sharpening Stone' },
  { id: 20748, note: 'Weapon oil', name: 'Brilliant Mana Oil' },
  { id: 20749, note: 'Weapon oil', name: 'Brilliant Wizard Oil' },
  { id: 18588, note: 'Explosive' },
  { id: 10646, note: 'Explosive' },
  { id: 13465, note: 'Flask and elixir herb' },
  { id: 13466, note: 'Mongoose herb' },
  { id: 13467, note: 'Mana potion herb' },
  { id: 8845, note: 'Shadow Power herb' },
  { id: 8831, note: 'Oil and elixir herb' },
  { id: 8836, note: 'Raid consumable herb', name: "Arthas' Tears" },
  { id: 8839, note: 'Raid consumable herb', name: 'Blindweed' },
  { id: 20747, note: 'Weapon oil', name: 'Lesser Mana Oil' },
  // The user's own goods (Skinning, Leatherworking, the Salt Shaker): what they gather or make,
  // so a jump says sell (Warbear Leather on 4 Dec: 0g70, its usual 0g46). From 4 Dec
  { id: 249429, note: 'Your skins', name: 'Pristine Scale' },
  { id: 249428, note: 'Your skins', name: 'Pristine Hide' },
  { id: 249427, note: 'Your skins', name: 'Pristine Leather' },
  { id: 248824, note: 'Your skins', name: 'Fel Hide' },
  { id: 248825, note: 'Your skins', name: 'Fel Leather' },
  { id: 8170, note: 'Your skins', name: 'Rugged Leather' },
  { id: 15419, note: 'Your skins', name: 'Warbear Leather' },
  { id: 15417, note: 'Your skins', name: 'Devilsaur Leather' },
  { id: 15416, note: 'Your skins', name: 'Black Dragonscale' },
  { id: 15409, note: 'Your salt', name: 'Refined Deeprock Salt' },
  // The hunter's kit beyond the above (WoWSims Forever hunter presets, defaults.siml, 11 Dec 2026)
  // and protection potions for the bosses that hit with one school (KIT, below). Not Juju Might,
  // Ground Scorpok Assay or Demonic Rune: Forever binds them on pickup, never on the auction house
  { id: 9206, note: 'Hunter elixir', name: 'Elixir of Greater Strength' },
  { id: 12404, note: 'Weave weapon stone', name: 'Dense Sharpening Stone' },
  { id: 20745, note: 'Turret weapon oil', name: 'Minor Mana Oil' },
  { id: 13459, note: 'Protection', name: 'Greater Shadow Protection Potion' },
  { id: 13458, note: 'Protection', name: 'Greater Nature Protection Potion' },
  { id: 13456, note: 'Protection', name: 'Greater Frost Protection Potion' },
  { id: 13461, note: 'Protection', name: 'Greater Arcane Protection Potion' },
  { id: 12820, note: 'Cheap melee hunter', name: 'Winterfall Firewater' },
  { id: 246948, note: 'Cheap melee hunter', name: 'Distilled Firewater' },
  { id: 3819, note: 'Firewater mat', name: 'Wintersbite', hidden: true },
  // Mats for the kit's crafts (recipes from Wowhead's Forever tooltips, 11 Dec), priced, not shown
  { id: 8838, note: 'Greater Strength mat', name: 'Sungrass', hidden: true },
  { id: 12365, note: 'Stone mat', name: 'Dense Stone', hidden: true },
  { id: 12202, note: 'Steak mat', name: 'Tiger Meat', hidden: true },
  { id: 12037, note: 'Chili mat', name: 'Mystery Meat', hidden: true },
  { id: 4402, note: 'Chili mat', name: 'Small Flame Sac', hidden: true },
  { id: 3824, note: 'Protection mat', name: 'Shadow Oil', hidden: true },
  // Priced for the raid kit's mats only, not shown on the Watch tab
  { id: 14344, note: 'Oil mat', name: 'Large Brilliant Shard', hidden: true },
  { id: 11176, note: 'Oil mat', name: 'Dream Dust', hidden: true },
  { id: 13464, note: 'Natural flask mat', name: 'Golden Sansam', hidden: true },
];

// The usual price from daily prices (oldest first): their weighted middle, each day counting
// half as much as the one a week after it. A middle, so one odd day can't move it
const HALF_LIFE = 7; // days
export function usualPrice(days) {
  const v = days.map((p, i) => [p, 0.5 ** ((days.length - 1 - i) / HALF_LIFE)]).filter(([p]) => p).sort((a, b) => a[0] - b[0]);
  if (v.length < 3) return 0;
  const half = v.reduce((t, [, w]) => t + w, 0) / 2;
  let acc = 0;
  for (const [p, w] of v) { acc += w; if (acc >= half) return Math.round(p); }
  return 0;
}

// The price to count on selling at, for holdings and hold flips: the usual, unless the last two
// weeks swung wide (the dearest day at least SWING x the cheapest), then the 40th percentile of
// those days. Mojo on 4 Dec: 1g00–1g20 for a week, 2g–2g50 the next, usual 1g97; it only sat
// there for one week, so counting on it would wait for a price that may not come (and cut the
// loss after a week instead of selling at a fine 1g30)
const SWING = 1.6;
export function safePrice(days, usual) {
  const v = days.filter(Boolean).sort((a, b) => a - b);
  if (v.length < 7 || v.at(-1) < SWING * v[0]) return usual;
  return Math.min(usual, Math.round(v[Math.floor(0.4 * (v.length - 1))]));
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Rate limited (429): wait as asked, longer each time. Six tries: with three, a run's two-week
// pull lost random items (Black Lotus, Dreamfoil on 5 Dec), left without a line all day
async function get(path) {
  for (let attempt = 0; attempt < 6; attempt++) {
    const res = await fetch(API + path, { headers: { 'User-Agent': 'ah-deals (personal, hourly)' } });
    if (res.status === 429) {
      await sleep(Math.max(Number(res.headers.get('retry-after')) || 5, 5 * (attempt + 1)) * 1000);
      continue;
    }
    if (!res.ok) throw new Error(`Forever AH ${path}: ${res.status}`);
    return res.json();
  }
  throw new Error(`Forever AH ${path}: rate limited`);
}

// Cheap: under every day's median this week. High: at or over the week's highest. Else normal.
// Not against Forever AH's 60-day value any more (the user, 7 Dec: the market moves too fast;
// the watched items rose a median 29% in two weeks, so 60 days held cheap down at old prices)
export function label(now, week) {
  if (!now || week.length < 3) return 'normal';
  if (now < Math.min(...week)) return 'cheap';
  if (now >= Math.max(...week)) return 'high';
  return 'normal';
}

const ORDER = { cheap: 0, normal: 1, high: 2 };

// The raid kit: what the user brings as a hunter, each with what it's made from when known
// (checked against Wowhead's Forever recipe tooltips, nether.wowhead.com/forever/tooltip/spell/{id};
// ask before adding one nobody has checked).
// mats: [item id, count]
// The two kits the page picks from (the user, 11 Dec): melee hunter mostly, ranged sometimes. Each
// is WoWSims' Forever hunter preset (ui/specs/hunter/dps: sv_melee, mm, bm, defaults.siml): the
// same but the weapon, a Dense Sharpening Stone on each melee weapon, Lesser Mana Oil on a ranged
// one, and no mana on melee (2/2 Resourcefulness: no Major Mana or Greater Mageblood). Nor
// Greater Strength or Dragonbreath Chili on ranged (the user, 11 Dec: melee only, not worth it). There were
// cheap kits too (lesser protection potions, Lesser Mageblood, Superior Frenzy); the user dropped
// them the same day: only potions had cheaper versions, so the full kits only
export const CRAFT_SAVES = 2000; // 20s each: crafting takes time, less isn't worth it

export const KITS = ['melee', 'ranged'];
const MELEE = ['melee'];
const RANGED = ['ranged'];
export const KIT = [
  { id: 274274, group: 'Flask', kits: KITS, mats: [[248822, 1], [248821, 18], [13465, 6], [18256, 1]] }, // Flask of Natural Aggression: Death Lotus, Demonsage, Mountain Silversage, Imbued Vial (Wowhead's Forever tooltips, 4 Dec)
  { id: 274275, group: 'Flask', kits: MELEE, mats: [[248822, 1], [248823, 12], [13463, 9], [18256, 1]] }, // Flask of Natural Precision, for melee (the user, 12 Dec; less dodged and parried): Death Lotus, Marefoil, Dreamfoil, Imbued Vial (warcraft.wiki.gg)
  { id: 13452, group: 'Elixirs', kits: KITS, mats: [[13465, 2], [13466, 2], [8925, 1]] }, // Elixir of the Mongoose: Mountain Silversage, Plaguebloom, Crystal Vial
  { id: 9206, group: 'Elixirs', kits: MELEE, mats: [[8838, 1], [8846, 1], [8925, 1]] }, // Elixir of Greater Strength: Sungrass, Gromsblood, Crystal Vial
  { id: 250341, group: 'Elixirs', kits: RANGED, mats: [[8839, 2], [8836, 1], [8925, 1]] }, // Greater Mageblood Elixir: Blindweed, Arthas' Tears, Crystal Vial (fewer herbs from 11 Dec, Blizzard's consumable changes)
  { id: 250943, group: 'Potions', kits: KITS, mats: [[13466, 2], [8839, 2], [8925, 1]] }, // Major Frenzy Potion: Plaguebloom, Blindweed, Crystal Vial (2 Plaguebloom and a Crystal Vial from 11 Dec)
  { id: 13444, group: 'Potions', kits: RANGED, mats: [[13463, 2], [13467, 1], [8925, 1]] }, // Major Mana Potion: Dreamfoil, Icecap, Crystal Vial (2 and 1 from 11 Dec)
  { id: 250072, group: 'Food', kits: KITS, mats: [[12202, 3], [3713, 2]] }, // Swiftstrike Steak: Tiger Meat, Soothing Spices
  { id: 12217, group: 'Food', kits: MELEE, mats: [[12037, 1], [4402, 1], [2692, 1]] }, // Dragonbreath Chili: Mystery Meat, Small Flame Sac, Hot Spices
  { id: 12404, group: 'Stones', kits: MELEE, mats: [[12365, 1]] }, // Dense Sharpening Stone, one on each weapon: a Dense Stone
  // Lesser Mana Oil on ranged (the user, 11 Dec): 10 mana every 5 sec against
  // Minor's, still cheap (0g40); WoWSims' presets use Minor
  { id: 20747, group: 'Oils', kits: RANGED, mats: [[11176, 1], [8831, 1], [8925, 1]] }, // Lesser Mana Oil: Dream Dust, Purple Lotus, Crystal Vial
  // Firewater: Winterfall from the Winterfall furbolgs, or Distilled (Alchemy 250: 4 Wintersbite, 2
  // Gromsblood, a Leaded Vial), the same +35 melee attack power. Only the cheaper shows, crafting
  // counted (the user, 11 Dec: "change it if they become cheaper than the regular one")
  // On melee: Juju Might would beat it but binds on pickup (from Frostmaul E'ko); the user
  // never farms it (11 Dec)
  { id: 12820, group: 'Other', kits: MELEE, or: 'firewater' }, // Winterfall Firewater
  { id: 246948, group: 'Other', kits: MELEE, or: 'firewater', mats: [[3819, 4], [8846, 1], [3372, 1]] }, // Distilled Firewater (1 Gromsblood from 11 Dec)
  // Protection potions, last (the user, 11 Dec), each beside the bosses it's for: those whose damage is mostly that school,
  // from Warcraft Logs of full raid nights on 10 Dec (Buffy's docs/RAID-DAMAGE.md: Kathris 92%
  // Shadow; Nythus and The Wild King 82–83% magic, mostly Nature; Chillhowl and Well of Sorrow
  // mostly Frost; Anara Chillwind and Amethrax mostly Arcane). The greater ones. All potions share
  // one cooldown.
  // Each says the raid in full, then its bosses, one raid a line (the user, 11 Dec): in the info
  // icon's tooltip on the page. Recipes from Wowhead's Forever tooltips (11 Dec)
  { id: 13459, group: 'Protection potions', kits: KITS, for: 'Hyjal Summit: Kathris', mats: [[3824, 1], [13463, 1], [8925, 1]] }, // Shadow Oil, Dreamfoil, Crystal Vial
  { id: 13458, group: 'Protection potions', kits: KITS, for: 'Hyjal Summit: Nythus, The Wild King', mats: [[7067, 1], [13463, 1], [8925, 1]] }, // Elemental Earth, Dreamfoil, Crystal Vial
  { id: 13456, group: 'Protection potions', kits: KITS, for: 'Barrow Deeps: Chillhowl, Well of Sorrow', mats: [[7070, 1], [13463, 1], [8925, 1]] }, // Elemental Water, Dreamfoil, Crystal Vial
  { id: 13461, group: 'Protection potions', kits: KITS, for: 'Hyjal Summit: Anara Chillwind · Barrow Deeps: Amethrax', mats: [[11176, 1], [13463, 1], [8925, 1]] }, // Dream Dust, Dreamfoil, Crystal Vial
  { id: 13457, group: 'Protection potions', kits: KITS, for: "Onyxia's Lair", mats: [[7068, 1], [13463, 1], [8925, 1]] }, // Elemental Fire, Dreamfoil, Crystal Vial
];

const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;

// Climbing all week (the last 3 days 5% over the first 3), and still climbing today: at or
// within 3% of yesterday. A week that rose but has turned down since (Mongoose on 4 Dec: 1g21,
// 1g15, now 1g07) isn't rising any more. Shared with the calls log (scripts/calls.mjs)
export const climbedWeek = (week) => week.length >= 4 && mean(week.slice(-3)) > mean(week.slice(0, 3)) * 1.05;
export const stillRising = (now, week) => !!now && climbedWeek(week) && now >= 0.97 * week.at(-1);

// When to buy raid kit: now, unless it jumped today. The kit is things the user needs anyway, so
// the only question is whether waiting a day saves much. Tested 7 Dec (a month, potions,
// elixirs, flasks and herbs): "Wait for its usual" came back within 3 days only 33% of the time,
// and when it didn't, the price 3 days on was a median 20% higher; waiting for the middle of the
// last 2 days, 55%. After a 30% day (jumpOf) it fell back next day 87% of the time (herbs 94%),
// a median 26% down. So: jumped, wait a day; else buy now. Not listed yet: none.
// (Was: wait for a good price, and before that "Buy now, rising" / "Wait, dipping".)
export function kitCall(now, line) {
  if (!now) return { call: 'none' };
  return { call: jumpOf(now, line) ? 'jumped' : 'buy' };
}

// No craft flips: the user turns salt into Cured Rugged Hide (or not) on their own (5 Dec: "i dont
// want you to tell me").

// Hold flips: buy what's cheap now and sell it in a few days, once it's back. Only what really
// sells (TSM's sales, scripts/tsm.mjs): at least 20 a day across EU and a third of its listings,
// so it doesn't sit on the auction house. Not while a flood is still growing (Mojo on 4 Dec:
// 0g91 and falling, 7 times the usual listed); a flood clearing is the best of them.
// Sold at the lower of its usual and what it sold for on average, after the cut, and only when
// that's at least 15% over the price now: holding for days has to be worth it.
// How many: no more than a tenth of a day's sales across EU (so they sell) or HOLD_BUDGET
// minRate: TSM's flipping example buys above 0.20; a bit more, as these are held for days.
// minGain: guides aim for 15–30% after the cut
export const HOLD = { minPerDay: 20, minRate: 0.25, minGain: 0.15, budget: 500000 }; // budget: 50g
export function holdFlips(rows, { cut, minProfit, minPrice = 0, minEach = 0 }) {
  return rows.flatMap((r) => {
    const s = r.sales;
    const flooded = r.flood || isFlood(r, r.usual);
    if (!r.now || !r.usual || !s || r.hidden || r.label !== 'cheap' || (flooded && !r.clearing)) return [];
    if (s.perDay < HOLD.minPerDay || s.rate < HOLD.minRate) return [];
    // Not into an undercut war: bought cheap, it would only sell after a fight (scripts/risk.mjs)
    if (r.trade?.churn >= RISK.war) return [];
    // Not a slow slide with units piling up: those took over 2 days a third of the time (scripts/sales.mjs)
    if (sliding(r)) return [];
    const base = r.safe || r.usual;
    const sell = Math.round(s.avg ? Math.min(base, s.avg) : base);
    const each = sell * (1 - cut) - r.now;
    if (each < HOLD.minGain * r.now || r.now < minPrice || each < minEach) return [];
    const units = Math.min(Math.floor(s.perDay / 10), Math.floor(HOLD.budget / r.now));
    const profit = Math.round(units * each);
    if (units < 1 || profit < minProfit) return [];
    // Why it should sell for more later, in plain words for the row
    const why = [
      r.clearing ? 'the flood is selling off' : null,
      `${Math.round((1 - r.now / r.usual) * 100)}% under its usual`,
      `about ${Math.round(s.perDay)} sell a day`,
      `${Math.round(s.rate * 100)}% of listings sell`,
    ].filter(Boolean);
    return [{
      id: r.id, name: r.name, quality: r.quality, icon: r.icon, hold: true, clearing: !!r.clearing,
      units, maxPrice: r.now, usual: sell, cost: units * r.now, profit, why,
    }];
  });
}

// VENDOR_CAP: what a vendor sells for, a ceiling on any price to sell at (scripts/deals.mjs)

// What the user holds to sell (holdings.json, by hand: id, units, price paid each, day bought).
// Each says what to do now, and at what price:
// - Where it sells: the lower of its usual and what it sold for on average (TSM), as the hold
//   flips; or the holding's own sellAt (a plan). Never over a vendor's price (VENDOR_CAP).
// - Sell half: it's got there. Half locks the profit in; the rest rides while it climbs
//   (soldHalf in holdings.json once done; one unit just sells).
// - Sell the rest: after half is sold, once it's dropped TRAIL from its highest since it got
//   there (a trailing stop: most of a rise, without guessing the top). Or the price is past it.
// - Sell all: the highest all week (Watch's "high") and over where it sells: what was cheap
//   when bought is now high (the user's rule, 4 Dec). Or a jump, SPIKE or more over where it sells (Essence of Earth on 4 Dec: 2g87 to 4g75
//   in an hour, its usual 3g50). Someone bought the cheap ones out; others relist and it falls
//   back within hours, so it's no climb to ride. Not for a plan (sellAt): that has its own price.
// - Ride: half sold and still climbing: hold the rest, and the price it sells at if it drops.
// - Step down: a flip's price to sell at holds for STEP_FROM days, then comes down half the gain
//   a day, to no loss on day TAKE_DAYS (the user's idea, 4 Dec: "1 day has passed, maybe a 25%
//   cut"). Tested on a month of history (180 dips bought at 85% of usual, still cheap an hour
//   on): most come back within a day, so stepping down from day 0 gave away 4 points; from day 2
//   it costs 0.6, and the slow ones (15%) won 63% of the time instead of 41%, median +6% vs 0.
//   Reached after a step down, it sells all: it isn't climbing. Not for a plan (sellAt).
// - Take the small win: held TAKE_DAYS and it sells now for at least what was paid, after the
//   cut. A flip is gold tied up; the user wants it back within 4–5 days, 7 at most (4 Dec),
//   even when the win is small, to put into the next one.
// - Cut the loss: it isn't coming back above what was paid (where it sells, after the cut, is
//   under the price paid); not into a dip: a flood still growing, or the price under 80% of
//   where it sells (guides set a floor of 80–90% of market so nobody sells into a passing dip).
//   Or it's been held MAX_DAYS: sell whatever the price, dip or flood. A plan (until) is never
//   cut before its day.
// - Hold: otherwise.
// - Keep: stock for the user's own raid kit (keep: true), never to sell: it only says what it's
//   worth now against what was paid (no cut: it isn't sold). Death Lotus from 4 Dec
// peaks: { id: highest price to buy a few since it was bought } (scripts/fetch.mjs, from the
// hourly week); the price now counts too. Profit after the cut, at the price it's sold at
const STEP_FROM = 2;
const TAKE_DAYS = 4;
const MAX_DAYS = 7;
const DIP = 0.8;
const TRAIL = 0.9;
const SPIKE = 1.25;
export function holdingRows(rows, holdings, { cut }, today = new Date().toISOString().slice(0, 10), peaks = {}) {
  const byId = new Map(rows.map((r) => [r.id, r]));
  const day = (d) => new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  return holdings.flatMap(({ id, units, paid, name, bought, sellAt, until, soldHalf, keep }) => {
    const r = byId.get(id);
    if (keep) {
      if (!r?.now) return [];
      return [{
        id, name: r.name || name, quality: r.quality, icon: r.icon, mine: true, call: 'keep',
        units, held: units, paid, usual: r.now, now: r.now, profit: Math.round(units * (r.now - paid)),
        why: ['for your raid kit: kept, not sold', 'worth now against what you paid'],
      }];
    }
    if (!r?.usual || !r.now) return [];
    const base = r.safe || r.usual;
    const usualTarget = Math.round(r.sales?.avg ? Math.min(base, r.sales.avg) : base);
    let target = Math.min(sellAt || usualTarget, VENDOR_CAP[id] || Infinity);
    const patient = until && today < until;
    const flooded = (r.flood || isFlood(r, r.usual)) && !r.clearing;
    const days = bought ? Math.floor((Date.parse(today) - Date.parse(bought)) / 86400000) : 0;
    const even = Math.ceil(paid / (1 - cut));
    const stepped = !sellAt && days > STEP_FROM && target > even;
    if (stepped) target = Math.round(Math.max(even, target - (target - even) * Math.min(1, (days - STEP_FROM) / (TAKE_DAYS - STEP_FROM))));
    const underPaid = target * (1 - cut) < paid;
    const peak = Math.max(peaks[id] || 0, r.now);
    const stop = Math.round(peak * TRAIL);
    let call = 'hold';
    let n = units;
    const why = [];
    if (soldHalf && peak >= target) {
      if (r.now <= stop) {
        call = 'sell';
        why.push(`dropped from its high of ${Math.round(peak / 100) / 100}g: time to sell the rest`);
      } else {
        call = 'ride';
        why.push('still climbing: the rest rides it', `sell if it drops 10% from its high, to ${Math.round(stop / 100) / 100}g`);
      }
    } else if (!sellAt && (r.now >= SPIKE * target || (r.label === 'high' && r.now >= target))) {
      call = 'sell';
      why.push(r.now >= SPIKE * target
        ? `${Math.round((r.now / target - 1) * 100)}% over where it sells: a jump, not a climb, so sell all before it falls back`
        : 'the highest it has been all week, and over where it sells: sell all');
    } else if (r.now >= target && !flooded) {
      call = units >= 2 && !stepped ? 'half' : 'sell';
      if (call === 'half') n = Math.ceil(units / 2);
      why.push(stepped ? `held ${days} days: the price came down to take a smaller win sooner, and it's there`
        : units >= 2 ? 'it got there: half locks the profit in, the rest can ride if it keeps climbing' : 'it got there');
    } else if (!patient && days >= TAKE_DAYS && r.now * (1 - cut) >= paid) {
      call = 'sell';
      why.push(`held ${days} days: take the small win, the gold does more in the next buy`);
    } else if (!patient && ((underPaid && !flooded && r.now >= DIP * target) || days >= MAX_DAYS)) {
      call = 'cut';
      why.push(days >= MAX_DAYS ? `held ${days} days: a week is the most to hold a buy`
        : 'even back at its usual it sells for less than you paid');
    } else {
      why.push(flooded ? 'still flooded: far more listed than usual, and the price down'
        : r.now < DIP * target ? `in a dip, ${Math.round((1 - r.now / target) * 100)}% under where it sells: not the time to sell`
          : `${Math.round((1 - r.now / target) * 100)}% under where it sells`);
      if (!sellAt) why.push('the price to sell at follows its usual, checked every hour');
      if (patient) why.push(`your plan: hold until ${day(until)}, then it says cut the loss if it isn't there`);
      else if (bought) why.push(`held ${days} days: the price to sell at comes down after day ${STEP_FROM}, to no loss on day ${TAKE_DAYS}; by day ${MAX_DAYS} it sells whatever the price`);
    }
    if (VENDOR_CAP[id] && target === VENDOR_CAP[id]) why.push('the goblin black market sells it for 45–50g: nobody pays more here');
    const price = call === 'hold' ? target : call === 'ride' ? stop : r.now;
    return [{
      id, name: r.name || name, quality: r.quality, icon: r.icon, mine: true, call,
      units: n, held: units, paid, usual: price, now: r.now, profit: Math.round(n * (price * (1 - cut) - paid)), why,
    }];
  });
}

// The Bought tab: what the user bought (holdings.json), as it stands now. No call on every row
// (the user, 4 Dec 2026: no "Sell 5", "Hold 10", "Keep 5" leading the row); only the odd one that
// says sell (below): how many, when, what was paid
// each, the price now and what it would make sold now, after the cut. Raid kit stock isn't
// sold, so its worth has no cut. The newest first. Each row carries its Watch row's line
// rows: the watch rows (fetchWatch, with the bought items in extra)
// The one call it makes, on the odd row: up JUMP or more on a day ago, sell now. Tested 7 Dec (a
// month, 6-hour middles): after a 30% day, the next day was lower 87% of the time (herbs 94%),
// a median 26–28% down: mostly resets, bought out and relisted high, then undercut. As a
// fraction over a day ago (0.4 = up 40%), or 0. The line is hourly, a 3-hour middle
export const JUMP = 0.3;
export function jumpOf(now, line) {
  if (!now || !line || line.length < 30) return 0;
  const before = median(line.slice(-30, -24));
  const up = before ? now / before - 1 : 0;
  return up >= JUMP ? Math.round(up * 100) / 100 : 0;
}
// The sell calls from holdingRows, on the odd row that needs one (the user, 7 Dec: yes to the
// cut-your-losses call on Bought): sell (got there, a small win from day 4, a stepped-down
// price reached, the week's high), half (got there, two or more held), cut (won't come back,
// or held a week). Hold and ride say nothing: that's every other row
const SELL_CALLS = new Set(['sell', 'half', 'cut']);
export function boughtRows(rows, holdings, rules, today = new Date().toISOString().slice(0, 10)) {
  const { cut } = rules;
  const byId = new Map(rows.map((r) => [r.id, r]));
  const calls = new Map(holdingRows(rows, holdings, rules, today).map((h) => [h.id, h]));
  return holdings.map(({ id, name, units, paid, bought, keep }) => {
    const r = byId.get(id) || {};
    const now = r.now || 0;
    const c = calls.get(id);
    const call = !keep && SELL_CALLS.has(c?.call) ? c.call : null;
    return {
      id, name: r.name || name, quality: r.quality || 'common', icon: r.icon, units, paid, bought, keep: !!keep,
      now, usual: r.usual, label: r.label, line: r.line, week: r.week, weekLow: r.weekLow, weekHigh: r.weekHigh,
      profit: now ? Math.round(units * (now * (keep ? 1 : 1 - cut) - paid)) : null,
      jump: keep ? 0 : jumpOf(now, r.line),
      ...(call && { call, why: c.why }),
    };
  }).sort((a, b) => (b.bought || '').localeCompare(a.bought || ''));
}

// Hold flips leave out what the user already holds: buying more doubles the same bet
export const notHeld = (flips, holdings) => flips.filter((f) => !f.hold || !holdings.some((h) => h.id === f.id));


// The kit's rows, from the watch rows: each with its call (buy now, or wait a day after a jump) and, when its recipe
// is known, the mats bought now (cost 0 when one of them isn't listed). Vials come from a
// vendor, at the user's price there (2026-12-03, sold 5 at a time: 22s 50c and 2g 70s for 5)
const VENDOR = { 8925: ['Crystal Vial', 450], 18256: ['Imbued Vial', 5400], 3372: ['Leaded Vial', 40], 2692: ['Hot Spices', 40], 3713: ['Soothing Spices', 160] }; // Leaded: 2s for 5; spices: Blizzard's vendor prices
// What a kit item's mats cost, from a price for each (vendor mats at the vendor's), or 0 when one
// isn't listed
export function matsCost(mats, priceOf) {
  let cost = 0;
  for (const [mid, n] of mats || []) {
    const price = VENDOR[mid] ? VENDOR[mid][1] : priceOf(mid);
    if (!price) return 0;
    cost += n * price;
  }
  return cost;
}

// Crafted things trade at a steady multiple of what their mats cost (log/daily, 10–18 Dec: flasks,
// elixirs, Frenzy and Mana at 1.07–1.12x here; a US house's charts show the same, 19 Dec). When
// the mats fall (a hotfix: more herbs, fewer in the recipe) the price follows within a day or two:
// Frenzy 1.51x to 1.07x after 11 Dec's recipe cut, the new flasks 3.25x to 1.12x in three days.
// So while one is 5% or more over its usual multiple (the week's middle) of today's mats, it's
// still falling: wait, and it says to about what. Only where the multiple held all week (within
// 25%, the day of a drop included): the protection potions swing 0.75–1.2x and say nothing
export const FALL = { over: 1.05, steady: 1.25, minDays: 4 };
// The usual multiple from the days before today ([{ id: price }], oldest first), or 0
export function matsRatio(mats, days) {
  const seen = days.map((d) => {
    const cost = matsCost(mats, (mid) => d[mid] || 0);
    return cost && d.price ? d.price / cost : 0;
  }).filter(Boolean);
  if (seen.length < FALL.minDays || Math.max(...seen) / Math.min(...seen) > FALL.steady) return 0;
  return median(seen);
}

// A mat that fell 10% or more in a day is lower again the next day two times in three, by ~9% on
// average (log/daily, herbs and elementals 5–19 Dec: 67% against 51% for the rest; 20% or more:
// the same). So when the kit says to craft, it names the mats still crashing, 20% or more since
// this time yesterday (the user, 19 Dec: only "a really bad time to buy"); the rest are bought now
export const MAT_WAIT = 0.20;
// The change since this time yesterday, from the row's hourly line (sales.mjs lineOf), or 0
export function fellToday(r) {
  const then = r?.line?.length >= 25 ? r.line.at(-25) : 0;
  return r?.now && then ? r.now / then - 1 : 0;
}

export function kitRows(rows, ratios = {}) {
  const byId = new Map(rows.map((r) => [r.id, r]));
  const all = KIT.map(({ id, mats, kits, group, or, power, for: boss }) => {
    const r = byId.get(id);
    if (!r) return null;
    const parts = mats?.map(([mid, n]) => (VENDOR[mid]
      ? { n, name: `${VENDOR[mid][0]} (vendor)`, price: VENDOR[mid][1] }
      : { n, name: byId.get(mid)?.name || `Item ${mid}`, price: byId.get(mid)?.now || 0, fell: fellToday(byId.get(mid)) }));
    const cost = parts && parts.every((m) => m.price) ? parts.reduce((t, m) => t + m.n * m.price, 0) : 0;
    // The mats to wait on: down 20% or more since this time yesterday (MAT_WAIT)
    const wait = (parts || []).filter((m) => m.fell <= -MAT_WAIT).map((m) => m.name);
    let call = kitCall(r.now, r.line);
    const fair = cost && ratios[id] ? Math.round(cost * ratios[id]) : 0;
    if (call.call === 'buy' && fair && r.now >= fair * FALL.over) call = { call: 'falling', fair };
    return {
      ...r,
      ...call,
      kits,
      group,
      ...(or && { or, power: power || 1 }),
      ...(boss && { for: boss }),
      mats: parts ? { cost, parts: parts.map(({ name, n }) => [name, n]), ...(wait.length && { wait }) } : null,
    };
  }).filter(Boolean); // in KIT's order, by group (the user, 11 Dec): a jump says so on its row
  // Of the things that do the same (or), in each kit only the best for the gold: the cheapest to
  // get (bought, or crafted when the mats come to less) for what it does (power). One not listed
  // and not craftable doesn't count; on a tie, the one first in KIT
  // What one costs you: the craft only when it saves 20s or more (as the page says "Craft for"),
  // else the listing
  const cost = (r) => (r.mats?.cost && (!r.now || r.now - r.mats.cost >= CRAFT_SAVES) ? r.mats.cost : r.now || Infinity);
  const per = (r) => cost(r) / r.power;
  const beats = (o, r) => per(o) < per(r) || (per(o) === per(r) && all.indexOf(o) < all.indexOf(r));
  return all.map((r) => (!r.or ? r : {
    ...r,
    kits: r.kits.filter((k) => !all.some((o) => o !== r && o.or === r.or && o.kits.includes(k) && per(o) < Infinity && beats(o, r))),
  })).filter((r) => r.kits.length);
}

// From an item's hours: the last 14 whole days' prices (each the middle of its hours; today's
// is still moving), the units listed at this hour on each earlier day, and the most listed in
// the last 3 days (for a flood clearing)
export function fromHours(hours, now = new Date().toISOString()) {
  const today = now.slice(0, 10);
  const hour = now.slice(11, 13);
  const byDay = new Map();
  const counts = [];
  const since = new Date(Date.parse(now) - 3 * 86400000).toISOString().slice(0, 13);
  let peak = 0;
  for (const [ts, price, qty] of hours) {
    if (ts >= since) peak = Math.max(peak, qty);
    if (ts.startsWith(today)) continue;
    if (price) byDay.set(ts.slice(0, 10), [...(byDay.get(ts.slice(0, 10)) || []), price]);
    if (qty && ts.slice(11, 13) === hour) counts.push(qty);
  }
  const days = [...byDay.keys()].sort().slice(-14).map((d) => Math.round(median(byDay.get(d))));
  return { week: days.slice(-7), days, counts: counts.slice(-7), peak };
}

// When in the week raid consumables are cheapest and dearest, from the hourly cache (the last
// 2 weeks): each price against its item's own middle, gathered by day and part of the day in the
// user's time (CET), waking hours only (08–23). A month of history (4 Dec 2026) showed ~11%
// between Sunday evening (−5%) and Wednesday–Thursday afternoon (+6%): EU plays around 20:00
// and posts on logging in, and raids from the Wednesday reset.
// Null when the spread is under MIN_SPREAD (nothing worth waiting for) or there's too little.
// hours: { id: [[hour ('2026-12-03T20', UTC), price, units], ...] }
const PARTS = [[8, 12, 'morning'], [12, 18, 'afternoon'], [18, 23, 'evening']];
const MIN_SPREAD = 0.04;
const local = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Berlin', weekday: 'long', hour: 'numeric', hourCycle: 'h23' });
export function partOfWeek(date) {
  const p = Object.fromEntries(local.formatToParts(date).map(({ type, value }) => [type, value]));
  const part = PARTS.find(([from, to]) => +p.hour >= from && +p.hour < to);
  return part ? `${p.weekday} ${part[2]}` : null;
}
// The raid consumables it's measured on: the kit and the watch list's raid things
export const RAID_IDS = [...new Set([...KIT.map((k) => k.id), ...WATCH.filter((w) => /^(Raid|Weapon|Explosive|Onyxia)/.test(w.note)).map((w) => w.id)])];
export function weekTiming(hours, ids) {
  const byPart = new Map();
  for (const id of ids) {
    const rows = (hours[id] || []).filter(([, price]) => price);
    if (rows.length < 48) continue;
    const mid = median(rows.map(([, price]) => price));
    for (const [ts, price] of rows) {
      const r = price / mid;
      const part = partOfWeek(new Date(`${ts}:00:00Z`));
      if (part && r > 1 / 3 && r < 3) byPart.set(part, [...(byPart.get(part) || []), r]);
    }
  }
  const parts = [...byPart].filter(([, rs]) => rs.length >= 20).map(([part, rs]) => [part, median(rs) - 1]);
  if (parts.length < 10) return null;
  parts.sort((a, b) => a[1] - b[1]);
  const [cheap, dear] = [parts[0], parts.at(-1)];
  if (dear[1] - cheap[1] < MIN_SPREAD) return null;
  const round = ([part, off]) => ({ part, off: Math.round(off * 100) });
  return { cheap: round(cheap), dear: round(dear) };
}

// Rows for the page, or null when Forever AH can't be reached (the page says so)
// extra: more items to price, hidden from Watch (what the user bought: the Bought tab)
const MARKET_MAX = 100;
export async function fetchWatch(daysFile, extra = []) {
  try {
    const list = [...WATCH, ...extra.filter((e) => !WATCH.some((w) => w.id === e.id)).map(({ id, name }) => ({ id, name, hidden: true }))];
    // At most 100 items a request (Forever AH answers 400 over that: 11 Dec, at 105), one after another
    const byId = new Map();
    for (let i = 0; i < list.length; i += MARKET_MAX) {
      const part = list.slice(i, i + MARKET_MAX);
      if (i) await sleep(2000);
      const market = await get(`/v1/houses/${HOUSE}/market?ids=${part.map((w) => w.id).join(',')}&limit=${part.length}`);
      for (const r of market.rows) byId.set(r.item.item_id, r);
    }
    // An answer without prices is Forever AH down too (16 Dec, 07:25: none came back, so the kit
    // looked empty): the page keeps last hour's rows, as when it can't be reached
    const priced = list.filter(({ id }) => (byId.get(id)?.current?.p10_unit || byId.get(id)?.current?.min_unit) > 0).length;
    if (priced < list.length / 2) throw new Error(`prices for only ${priced} of ${list.length} items`);

    // Two weeks, once a day, one item a second
    let days = {};
    try { days = JSON.parse(await fs.readFile(daysFile, 'utf8')); } catch { /* first run */ }
    const now = Math.floor(Date.now() / 1000);
    // Again too when an item is new to the list (something just bought)
    // All of them every DAYS_REFRESH, or when the cache's shape changed. Between those, only the
    // ones with under a day of hours: new to the list (something just bought), or missed last
    // time. A pull that fails keeps what the item had
    const full = days.v !== DAYS_VERSION || !days.fetched || now - days.fetched > DAYS_REFRESH;
    const thin = list.filter(({ id }) => (days.items?.[id]?.length || 0) < 24);
    const pull = full ? list : thin;
    if (pull.length) {
      const from = new Date((now - 15 * 86400) * 1000).toISOString();
      const items = full && days.v !== DAYS_VERSION ? {} : { ...(days.items || {}) };
      let missed = 0;
      // Gently: one every 2 seconds (forever-ah is free and asks for about one a second; 75 items
      // once every 20 hours, else only the few that are thin)
      for (const { id } of pull) {
        await sleep(2000);
        const h = await get(`/v1/houses/${HOUSE}/items/${id}/history?resolution=hour&from=${from}`).catch(() => null);
        if (h?.points) items[id] = h.points.map((p) => [p.ts.slice(0, 13), p.p10_unit || p.min_unit || 0, p.quantity || 0]);
        else missed++;
      }
      days = { v: DAYS_VERSION, fetched: full ? now : days.fetched, items };
      await fs.writeFile(daysFile, JSON.stringify(days));
      console.log(`Watch list: pulled two weeks for ${pull.length - missed} items${missed ? `, ${missed} missed (again next run)` : ''}`);
    }
    // Each hour between the full pulls: this hour's price and units, from the market call above
    // (no extra requests), so the hours stay current for the lines (the user, 5 Dec: 1w didn't fill)
    const hourNow = new Date(now * 1000).toISOString().slice(0, 13);
    const keepFrom = new Date((now - 15 * 86400) * 1000).toISOString().slice(0, 13);
    for (const { id } of list) {
      const c = byId.get(id)?.current;
      const price = c?.p10_unit || c?.min_unit || 0;
      if (!price) continue;
      const hours = (days.items[id] || []).filter(([ts]) => ts >= keepFrom && ts !== hourNow);
      days.items[id] = [...hours, [hourNow, price, c.quantity || 0]];
    }
    await fs.writeFile(daysFile, JSON.stringify(days));

    const rows = list.map(({ id, note, name, hidden, quality }) => {
      const r = byId.get(id);
      const { week, days: daily, counts, peak } = fromHours(days.items?.[id] || []);
      const line = lineOf(days.items?.[id], hourNow);
      const price = r?.current?.p10_unit || r?.current?.min_unit || 0;
      const listed = r?.current?.quantity || 0;
      const row = {
        id,
        note,
        ...(hidden && { hidden }),
        name: r?.item?.name || name || `Item ${id}`,
        quality: (r?.item?.quality || quality || 'common').toLowerCase(), // quality: for one not listed yet
        now: price,
        listed,
        listedUsual: counts.length ? Math.round(median(counts)) : 0, // units listed at this hour, usually
        listedPeak: Math.max(peak, listed), // the most listed in the last 3 days
        usual: usualPrice(daily),
        safe: safePrice(daily, usualPrice(daily)), // the price to count on selling at
        weekLow: week.length ? Math.min(...week) : 0,
        weekHigh: week.length ? Math.max(...week) : 0,
        week, // price to buy a few each day, oldest first: the line before there are hours
        ...(line && { line }), // the last week, hour by hour (scripts/sales.mjs lineOf)
        ...(steady(line) && { steady: true }), // nothing to act on: left off Watch until it moves
        label: price ? label(price, week) : 'none',
      };
      // A flood clearing is the time to buy: shown with the cheap ones, whatever its week
      if (isClearing(row)) Object.assign(row, { clearing: true, label: 'cheap' });
      return row;
    });
    return rows.sort((a, b) => (ORDER[a.label] ?? 3) - (ORDER[b.label] ?? 3));
  } catch (err) {
    console.log(`Watch list skipped: ${err.message}`);
    return null;
  }
}
