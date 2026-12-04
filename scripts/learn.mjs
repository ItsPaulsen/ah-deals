// What the logs have learned so far: how often each call was right, and how floods clear.
// `npm run learn` (pulls the newest logs first)

import fs from 'node:fs/promises';
import { summary } from './calls.mjs';
import { backInDays } from './floods.mjs';
import { timingSummary, partName } from './weekparts.mjs';

const read = async (f, empty) => { try { return JSON.parse(await fs.readFile(new URL(`../log/${f}`, import.meta.url), 'utf8')); } catch { return empty; } };
const calls = await read('calls.json', { open: [], done: [] });
const floods = await read('floods.json', { open: {}, done: [] });

const WORDS = { cheap: 'Cheap (price went up after)', clearing: 'Flood clearing (price went up after)', high: 'High (price went down after)', rising: 'Rising (kept rising after)' };
console.log(`Calls: ${calls.open.length} waiting, ${calls.done.length} checked a week on`);
for (const [call, s] of Object.entries(summary(calls))) {
  const pct = (a, b) => (b ? `${Math.round((a / b) * 100)}%` : '–');
  console.log(`  ${WORDS[call]}: right ${pct(s.right3, s.checked3)} after 3 days (${s.checked3}), ${pct(s.right7, s.checked7)} after 7 (${s.checked7})${s.change7 === null ? '' : `, middle change ${Math.round(s.change7 * 100)}%`}`);
}
const back = floods.done.filter((f) => f.back);
console.log(`Floods: ${Object.keys(floods.open).length} open, ${back.length} back, ${floods.done.length - back.length} not back in 14 days; usually back in ${backInDays(floods) ?? '(not enough yet)'} days`);

// Weekly timing (scripts/weekparts.mjs): Monday's calls, checked after the week
const timing = await read('timing.json', { open: {}, done: [] });
const t = timingSummary(timing);
const waiting = Object.values(timing.open).flat().length;
console.log(`Weekly timing: ${waiting} calls this week${t ? `; ${t.checked} checked, made money ${Math.round((t.won / t.checked) * 100)}%, middle ${Math.round(t.middle * 100)}% after the cut (predicted ${Math.round(t.predicted * 100)}%)` : ', none checked yet'}`);
const byId = new Map();
for (const d of timing.done.filter((x) => x.real !== null)) byId.set(d.id, [...(byId.get(d.id) || []), d]);
for (const [id, ds] of [...byId].filter(([, ds]) => ds.length >= 2).sort((a, b) => b[1].length - a[1].length).slice(0, 10)) {
  const won = ds.filter((d) => d.real > 0).length;
  console.log(`  item ${id}: ${won} of ${ds.length} weeks made money (buy ${partName(ds.at(-1).buy)}, sell ${partName(ds.at(-1).sell)})`);
}

