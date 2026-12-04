// What the logs have learned so far: how often each call was right, and how floods clear.
// `npm run learn` (pulls the newest logs first)

import fs from 'node:fs/promises';
import { summary } from './calls.mjs';
import { backInDays } from './floods.mjs';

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
