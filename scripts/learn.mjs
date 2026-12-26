// What the logs have learned so far: how often each call was right, and how floods clear.
// `npm run learn` (pulls the newest logs first)

import fs from 'node:fs/promises';
import { summary } from './calls.mjs';
import { paperSummary } from './paper.mjs';
import { backInDays } from './floods.mjs';
import { timingSummary, partName } from './weekparts.mjs';

const read = async (f, empty) => { try { return JSON.parse(await fs.readFile(new URL(`../log/${f}`, import.meta.url), 'utf8')); } catch { return empty; } };
const calls = await read('calls.json', { open: [], done: [] });
const floods = await read('floods.json', { open: {}, done: [] });

const WORDS = { cheap: 'Cheap (price went up after)', clearing: 'Flood clearing (price went up after)', high: 'High (price went down after)', rising: 'Rising (kept rising after)', everywhere: 'Cheap everywhere, skipped (went up after: low is right)', recipe: 'New recipe (went up after)', 'sim added': 'Taken up by a spec in WoWSims (went up after)', 'sim dropped': 'Dropped by a spec in WoWSims (went down after)' };
console.log(`Calls: ${calls.open.length} waiting, ${calls.done.length} checked a week on`);
for (const [call, s] of Object.entries(summary(calls))) {
  const pct = (a, b) => (b ? `${Math.round((a / b) * 100)}%` : '–');
  console.log(`  ${WORDS[call]}: right ${pct(s.right3, s.checked3)} after 3 days (${s.checked3}), ${pct(s.right7, s.checked7)} after 7 (${s.checked7})${s.change7 === null ? '' : `, middle change ${Math.round(s.change7 * 100)}%`}`);
}
// Each call by the weekday it was made, right after 3 days: a factor to learn once each weekday
// has a few weeks behind it (14 Dec: Sunday's cheap calls 88%, Wednesday's 22%, but each weekday
// was then one or two days, the raid opening and Blizzard's cut among them)
const DAYS = ['Thu', 'Fri', 'Sat', 'Sun', 'Mon', 'Tue', 'Wed']; // day 0 of 1970 was a Thursday
const byDay = {};
for (const c of [...calls.done, ...calls.open].filter((x) => x.after3 !== undefined)) {
  const k = `${c.call} ${DAYS[c.day % 7]}`;
  (byDay[k] ||= []).push(c.call === 'high' ? c.after3 < c.price : c.after3 > c.price);
}
const daysLine = (call) => DAYS.map((d) => byDay[`${call} ${d}`]).map((v, k) => (v?.length >= 10 ? `${DAYS[k]} ${Math.round((v.filter(Boolean).length / v.length) * 100)}%` : null)).filter(Boolean).join(', ');
for (const call of Object.keys(WORDS)) if (daysLine(call)) console.log(`  ${call} by weekday: ${daysLine(call)}`);
// Paper trading (scripts/paper.mjs): bought as the page said, sold at its sell-at or on day 3
const paper = await read('paper.json', { open: [], done: [] });
console.log(`Paper: ${paper.open.length} open`);
for (const [why, x] of Object.entries(paperSummary(paper))) {
const gold = (c) => `${c >= 0 ? '+' : '−'}${(Math.abs(c) / 10000).toFixed(0)}g`;
  console.log(`  ${why}: ${x.trades} closed${x.trades ? `, ${Math.round((x.won / x.trades) * 100)}% made gold, ${gold(x.profit)} on ${(x.spent / 10000).toFixed(0)}g spent` : ''}; ${x.open} open, ${gold(x.openNow)} if sold now${x.spikes ? `; ${x.spikes} one-hour spikes left out` : ''}`);
}
// The last 20 closed, with their windows in the user's time (UTC+1): when the buy price lasted,
// and when it could be sold at the sell-at
const at = (ts) => new Date(ts * 1000).toLocaleString('en-GB', { timeZone: 'Europe/Oslo', weekday: 'short', hour: '2-digit', minute: '2-digit' });
const g = (c) => `${(c / 10000).toFixed(2)}g`;
for (const t of paper.done.slice(-20)) {
  const sold = t.sellFrom ? `sell ${at(t.sellFrom)}–${at(t.sellUntil)} at ${g(t.sell)}` : `never got to ${g(t.target)}, out day 3 at ${g(t.sell)}`;
  console.log(`  ${t.profit >= 0 ? '+' : '−'}${g(Math.abs(t.profit))} ${t.name} (${t.why}): buy ${at(t.at)}–${at(t.buyUntil)} at ${g(t.buy)}, ${sold}`);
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

