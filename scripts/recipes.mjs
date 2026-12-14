// New recipes, before their materials rise (the user, 14 Dec: Demonsage went 0g39 to 1g85 once the
// Natural flasks were out). Once a day, every WoW Forever recipe in one request (Umbral Market,
// umbralmarket.com/forever: "Data by Umbral Market", read here, never shown or passed on), against
// yesterday's. A recipe that wasn't there yesterday is new demand for its materials; it matters most
// for one with few other uses (Marefoil, Demonsage), little for one in dozens (Essence of Water).
// A guess until the call log (log/calls.json, call "recipe") says how often they rose

import fs from 'node:fs/promises';

const API = 'https://umbralmarket.com/api/forever/v1';
const DAY = 24 * 3600;
// Flagged for two weeks; only materials in 5 recipes or fewer; bought up to 20g, at no more than
// 10% over its usual (not after it's risen), to sell 50% over its usual to start with (under both
// known cases from the Natural flasks: Marefoil +80%, Demonsage +375%), then what's learned (learnedRise)
export const NEW_RECIPE = { days: 14, maxUses: 5, budget: 200000, notUp: 1.1, rise: 1.5 };

export async function fetchRecipes() {
  const res = await fetch(`${API}/recipes`, {
    headers: { 'User-Agent': 'ah-deals (a personal price tool)', 'Accept-Encoding': 'gzip' },
    signal: AbortSignal.timeout(60000),
  });
  if (!res.ok) throw new Error(`Umbral ${res.status}`);
  return (await res.json()).recipes;
}

// How many recipes use each material
export function usesOf(recipes) {
  const uses = {};
  for (const r of recipes) for (const [id] of r.reagents || []) uses[id] = (uses[id] || 0) + 1;
  return uses;
}

// Yesterday's against today's: { id: { recipe, since, uses } } for each few-use material of a recipe
// that's new today, added to those still within their two weeks
export function flagNew(before, recipes, flagged, now) {
  const known = new Set(before);
  const uses = usesOf(recipes);
  const out = Object.fromEntries(Object.entries(flagged || {}).filter(([, f]) => now - f.since < NEW_RECIPE.days * DAY));
  for (const r of recipes) {
    if (known.has(r.spell)) continue;
    for (const [id] of r.reagents || []) {
      if (uses[id] <= NEW_RECIPE.maxUses && !out[id]) out[id] = { recipe: r.name, since: now, uses: uses[id] };
    }
  }
  return out;
}

// The flagged materials, the recipe list asked for once a UTC day (file keeps the last list's spells).
// The first day only keeps the list: nothing is new against nothing. Umbral down: yesterday's flags
export async function recipeWatch(file, now, get = fetchRecipes) {
  let saved = null;
  try { saved = JSON.parse(await fs.readFile(file, 'utf8')); } catch { /* first run */ }
  const day = Math.floor(now / DAY);
  if (saved?.day === day) return saved.flagged;
  try {
    const recipes = await get();
    const flagged = saved ? flagNew(saved.spells, recipes, saved.flagged, now) : {};
    const fresh = Object.keys(flagged).filter((id) => !saved?.flagged?.[id]);
    if (fresh.length) console.log(`New recipes: ${fresh.map((id) => `${id} (${flagged[id].recipe})`).join(', ')}`);
    await fs.writeFile(file, JSON.stringify({ day, spells: recipes.map((r) => r.spell), flagged }));
    return flagged;
  } catch (err) {
    console.log(`Recipes skipped: ${err.message}`);
    return saved?.flagged || {};
  }
}

// The rise to sell at, learned: how high new recipes' materials actually went within a week of being
// flagged (log/calls.json, call "recipe": the higher of 3 and 7 days on), the median of those seen.
// Until three are known, the starting guess. Kept between +20% and 3x, so one odd case can't run away
export function learnedRise(calls, start = NEW_RECIPE.rise) {
  const seen = (calls?.done || []).filter((c) => c.call === 'recipe' && c.price > 0)
    .map((c) => Math.max(c.after3 || 0, c.after7 || 0) / c.price).sort((a, b) => a - b);
  if (seen.length < 3) return start;
  const mid = seen[Math.floor(seen.length / 2)];
  return Math.min(3, Math.max(1.2, mid));
}

// A buy for each flagged material that hasn't risen yet and sells: 20s+ profit each, as every buy, but
// under 1g each too (the user, 14 Dec: new-recipe herbs start cheap, Demonsage at 0g39). Shown with
// the hold buys; why says it's a new recipe
export function recipeFlips(rows, flagged, { cut, minProfit, minEach = 0 }, rise = NEW_RECIPE.rise, perDayMin = 20) {
  return rows.flatMap((r) => {
    const f = flagged?.[r.id];
    if (!f || !r.now || !r.usual || !r.sales || r.sales.perDay < perDayMin) return [];
    if (r.now > r.usual * NEW_RECIPE.notUp) return [];
    const sell = Math.round(r.usual * rise);
    const each = sell * (1 - cut) - r.now;
    if (each < minEach) return [];
    const units = Math.min(Math.floor(r.sales.perDay / 10), Math.floor(NEW_RECIPE.budget / r.now));
    const profit = Math.round(units * each);
    if (units < 1 || profit < minProfit) return [];
    return [{
      id: r.id, name: r.name, quality: r.quality, icon: r.icon, hold: true, recipe: f.recipe,
      units, maxPrice: r.now, usual: sell, cost: units * r.now, profit,
      why: [`new recipe: ${f.recipe}`, `used in ${f.uses} recipe${f.uses === 1 ? '' : 's'}`, 'a guess, being tested'],
    }];
  });
}
