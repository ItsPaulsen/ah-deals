// WoWSims' default consumables as a sign of demand (the user, 26 Dec: "if something changes there for
// a popular spec, the price will increase most likely, and if something is removed it will go down").
// Raiders copy what the sim uses, so an item a spec starts or stops using is noted here.
//
// Tested on 5 to 25 Dec against log/daily: 40 additions were a median 11% over the other consumables
// after 3 days, 23 of them up; 16 removals 7% over, so nothing there. Weak: 17 additions were one
// spec's first setup, and the 11 and 17 Dec hotfixes fall in the middle. Elemental Sharpening Stone
// beat the others after each spec that took it up; Flask of Natural Precision fell 18% in the 3 days
// after rogues did, with the herb hotfix. So not shown: logged as calls ("sim added", "sim dropped":
// scripts/calls.mjs) and the additions paper traded, until they say it works.
//
// One request every 3 hours lists the spec files with their hashes; only changed files are read.
// Kept in log/wowsims.json: { at, files: { path: { sha, keys } }, changes: [{ at, spec, id, name, dir }] }

import fs from 'node:fs/promises';

const TREE = 'https://api.github.com/repos/wowsims/forever/git/trees/master:ui/specs?recursive=1';
const RAW = 'https://raw.githubusercontent.com/wowsims/forever/master/ui/specs/';
const FILE = /^(\w+\/\w+)\/(presets\.ts|defaults\.siml|builds\/[^/]+\.siml)$/; // class/spec/…
// target: a paper buy sells 15% up (about 9% after the cut): a guess
export const SIM = { every: 3 * 3600, keep: 60 * 86400, target: 1.15 };

// "FlaskOfNaturalPrecision", "flask_of_natural_precision" and "Flask of Natural Precision" as one
export const keyOf = (s) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

// The consumables a spec file uses. In .siml the lists of what may be used (potions,
// conjured_items) aren't choices, so they're left out
export function consumablesIn(path, text) {
  const out = new Set();
  if (path.endsWith('.ts')) {
    for (const line of text.split('\n')) {
      if (/^\s*(\/\/|\*)/.test(line)) continue;
      for (const [, name] of line.matchAll(/\bConsumables\.(\w+)\.id\b/g)) out.add(keyOf(name));
    }
    return [...out].sort();
  }
  let inside = false;
  let field = '';
  for (const line of text.split('\n')) {
    if (/^\S/.test(line)) { inside = /^consumables:/.test(line); continue; }
    if (!inside) continue;
    const m = line.match(/^ {2}(\w+)\s+(.*)$/);
    if (m) field = m[1];
    if (field === 'potions' || field === 'conjured_items') continue;
    for (const w of (m ? m[2] : line).split(/[,\s]+/)) if (w) out.add(keyOf(w));
  }
  return [...out].sort();
}

// Each spec's consumables, all its builds together
export function bySpec(files) {
  const out = {};
  for (const [path, { keys }] of Object.entries(files)) {
    const spec = path.match(FILE)?.[1];
    if (spec) (out[spec] ||= new Set()), keys.forEach((k) => out[spec].add(k));
  }
  return out;
}

// What specs took up or dropped between two reads, of the items the auction house has (names: id →
// name). A spec new to the sim, or with nothing left, is a setup or a moved file, not a change
export function simChanges(before, after, names, now) {
  const ids = new Map(Object.entries(names).filter(([, n]) => n).map(([id, n]) => [keyOf(n), Number(id)]));
  const [a, b] = [bySpec(before), bySpec(after)];
  const out = [];
  for (const spec of Object.keys(b)) {
    if (!a[spec]?.size || !b[spec].size) continue;
    const note = (k, dir) => ids.has(k) && out.push({ at: now, spec, id: ids.get(k), name: names[ids.get(k)], dir });
    for (const k of b[spec]) if (!a[spec].has(k)) note(k, 'added');
    for (const k of a[spec]) if (!b[spec].has(k)) note(k, 'dropped');
  }
  return out;
}

// A 5xx is asked again, twice at most: one bad file would lose the whole read (26 Dec, the first run)
async function get(url, json, tries = 3) {
  const token = json && process.env.GITHUB_TOKEN;
  const res = await fetch(url, { headers: { 'User-Agent': 'ah-deals (a personal price tool)', ...(token && { Authorization: `Bearer ${token}` }) }, signal: AbortSignal.timeout(20000) });
  if (res.status >= 500 && tries > 1) {
    await new Promise((r) => setTimeout(r, 3000));
    return get(url, json, tries - 1);
  }
  if (!res.ok) throw new Error(`${res.status} ${new URL(url).host}`);
  return json ? res.json() : res.text();
}

// This hour's new changes. The first run only learns what's used. Anything failing leaves the log as
// it was, so the change is found next time
export async function simWatch(file, now, names, read = get) {
  let log = { at: 0, files: {}, changes: [] };
  try { log = JSON.parse(await fs.readFile(file, 'utf8')); } catch { /* first run */ }
  try {
    if (now - log.at >= SIM.every) {
      const tree = await read(TREE, true);
      const list = tree.tree.filter((f) => f.type === 'blob' && FILE.test(f.path));
      if (tree.truncated || !list.length) throw new Error('no spec files');
      const files = {};
      for (const f of list) {
        const had = log.files[f.path];
        files[f.path] = had?.sha === f.sha ? had : { sha: f.sha, keys: consumablesIn(f.path, await read(RAW + f.path, false)) };
      }
      const found = simChanges(log.files, files, names, now);
      log = { at: now, files, changes: [...log.changes, ...found].filter((c) => now - c.at < SIM.keep) };
      await fs.writeFile(file, `${JSON.stringify(log)}\n`);
      for (const c of found) console.log(`WoWSims: ${c.spec} ${c.dir} ${c.name}`);
      return found;
    }
  } catch (err) {
    console.log(`WoWSims skipped: ${err.message}`);
  }
  // Written every time, so the workflow always has it to commit
  await fs.writeFile(file, `${JSON.stringify(log)}\n`);
  return [];
}
