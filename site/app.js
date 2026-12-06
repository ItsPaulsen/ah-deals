// Opens data/deals.enc.json with the password (decrypted here, never sent anywhere) and lists
// the deals. The login is remembered in this browser for 30 days: the password as a key that
// can't be read back, kept in IndexedDB.

import { itemTips, itemTooltip, tooltipBody } from './item-tips.mjs';
import { menu } from './menu.mjs';

// The data: from a secret gist the hourly run writes (scripts/publish-gist.mjs), so new data
// isn't a Vercel deploy; the copy deployed with the site when the gist can't be reached. The
// gist's latest file, by its raw URL (GitHub's cache keeps it up to about 5 minutes)
const GIST = '499cdde52b6ad8cee6bdb32fcf53775c';
const DATA = 'data/deals.enc.json';
const SOURCES = GIST ? [`https://gist.githubusercontent.com/ItsPaulsen/${GIST}/raw/deals.enc.json`, DATA] : [DATA];
// The encrypted box, or null when there's none: a source that can't be reached, or doesn't hold
// one yet (the gist starts as {}), gives way to the next
async function fetchBox() {
  for (const url of SOURCES) {
    const box = await fetch(url, { cache: 'no-cache' }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    if (box?.iv && box?.data) return box;
  }
  return null;
}
const REMEMBER_DAYS = 30;
const FLAG = 'ah-remembered';

const $ = (id) => document.getElementById(id);
const root = document.documentElement;

// ── Decryption ──────────────────────────────────────────────────────────────
const passwordKey = (password) => crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']);

// Throws 'missing' when there's no data yet, and an OperationError when the key doesn't open it.
// The file's iv changes with every new encryption: what the page checks for new data by
let shownIv = null;
async function open(base) {
  const box = await fetchBox();
  if (!box) throw new Error('missing');
  shownIv = box.iv;
  const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: unb64(box.salt), iterations: box.iterations, hash: 'SHA-256' },
    base, { name: 'AES-GCM', length: 256 }, false, ['decrypt'],
  );
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(box.iv) }, key, unb64(box.data));
  return JSON.parse(new TextDecoder().decode(plain));
}

// ── Remembered login ────────────────────────────────────────────────────────
function store(mode, fn) {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('ah-deals', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('login');
    req.onerror = () => reject(req.error);
    req.onsuccess = () => {
      const tx = req.result.transaction('login', mode);
      const r = fn(tx.objectStore('login'));
      tx.oncomplete = () => { req.result.close(); resolve(r.result); };
      tx.onerror = () => reject(tx.error);
    };
  });
}
function remember(key) {
  const until = Date.now() + REMEMBER_DAYS * 864e5;
  try { localStorage.setItem(FLAG, String(until)); } catch { /* storage blocked */ }
  return store('readwrite', (s) => s.put({ key, until }, 'login')).catch(() => {});
}
function forget() {
  try { localStorage.removeItem(FLAG); } catch { /* storage blocked */ }
  return store('readwrite', (s) => s.delete('login')).catch(() => {});
}

// ── Formatting ──────────────────────────────────────────────────────────────
// As the game shows money: each amount followed by its coin. 1,029● · 46● 4● · 30● 5● · 80●.
// From 100g up, silver is noise. Screen readers get the words ("46 gold 4 silver").
const COINS = { g: 'gold', s: 'silver', c: 'copper' };
function money(copper) {
  const c = Math.round(copper);
  const g = Math.floor(c / 10000);
  const s = Math.floor((c % 10000) / 100);
  const k = c % 100;
  const parts = g >= 100 ? [[g, 'g']]
    : g ? [[g, 'g'], [s, 's']]
    : s ? [[s, 's'], [k, 'c']]
    : [[k, 'c']];
  const shown = parts.filter(([n], i) => n || i === 0);
  const words = shown.map(([n, u]) => `${n.toLocaleString('en-GB')} ${COINS[u]}`).join(' ');
  const html = shown.map(([n, u]) => `${n.toLocaleString('en-GB')}<i class="coin coin--${u}"></i>`).join(' ');
  return `<span class="money" role="img" aria-label="${words}">${html}</span>`;
}

// Money in words for labels and titles: 36 gold 50 silver
const plain = (copper) => money(copper).match(/aria-label="([^"]*)"/)[1];

// Item icons as on Selskap: Forever names them by file number, which only Blizzard's image
// server has; older names (inv_misc_...) come from Wowhead's
const iconUrl = (icon) => (/^\d+$/.test(icon)
  ? `https://render.worldofwarcraft.com/eu/icons/56/${icon}.jpg`
  : `https://wow.zamimg.com/images/wow/icons/large/${icon}.jpg`);
// Focusable, so the keyboard reaches its tooltip too; named for screen readers
const iconHtml = (d) => `<span class="item-icon qb-${esc(d.quality)}" tabindex="0" role="img" aria-label="${esc(d.name)}" data-item="${esc(d.id)}" data-quality="${esc(d.quality)}"${d.icon ? ` style="background-image:url('${iconUrl(esc(d.icon))}')"` : ''}></span>`;

// New data without reloading: every few minutes while the page is in view, and on coming back to
// it, the file is fetched; when it's new (another iv) it's opened and drawn in place. The
// fetch runs hourly at :25, so this finds it within minutes. "Updated … ago" keeps counting
const CHECK_MS = 3 * 60 * 1000;
async function refresh() {
  if (!liveKey || document.hidden) return;
  try {
    const box = await fetchBox();
    if (!box || box.iv === shownIv) return;
    show(await open(liveKey));
  } catch { /* offline or mid-deploy: next time */ }
}
setInterval(refresh, CHECK_MS);
setInterval(() => { if (data) $('meta').textContent = `Updated ${ago(data.snapshot)}`; }, 60 * 1000);
document.addEventListener('visibilitychange', refresh);

const esc = (s) => String(s).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));

function ago(ts) {
  const min = Math.round((Date.now() / 1000 - ts) / 60);
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  const h = Math.round(min / 60);
  return h === 1 ? '1 hour ago' : `${h} hours ago`;
}

// ── Rendering ───────────────────────────────────────────────────────────────
let data = null;
// The tab last shown, kept across reloads on this browser
const TAB = 'ah-tab';
const TABS = ['flips', 'watch', 'kit', 'bought'];
let tab = (() => { try { const t = localStorage.getItem(TAB); return TABS.includes(t) ? t : 'flips'; } catch { return 'flips'; } })();
// How far back the lines and the % beside them go: the user's pick, kept on this browser (5 Dec).
// 3 days by default: a flip's span. The data holds a week of hours (scripts/sales.mjs lineOf);
// the calls (cheap, high) don't change with it, they keep their own rules
const RANGE = 'ah-range';
const RANGES = {
  '1d': { hours: 24, words: 'last day', label: '1 day' },
  '3d': { hours: 72, words: 'last 3 days', label: '3 days' },
  '1w': { hours: 168, words: 'last week', label: '1 week' },
};
const LINED = ['watch', 'kit', 'bought']; // the tabs that draw lines
let range = (() => { try { const r = localStorage.getItem(RANGE); return RANGES[r] ? r : '3d'; } catch { return '3d'; } })();
// The row's line over the chosen period, or null before there's one. It ends at the price now,
// the price the row shows: its hours are smoothed over 3 (scripts/sales.mjs lineOf), which hid a
// jump in the last hour or two (the user, 6 Dec: Arthas' Tears at +181% beside a flat line)
const lineFor = (d) => {
  const l = d.line?.slice(-RANGES[range].hours);
  if (!(l?.length >= 2)) return null;
  return d.now ? [...l.slice(0, -1), d.now] : l;
};

// The Watch tab: rows grouped by what to do with them, buy first. Items nobody has listed
// aren't shown; they turn up once someone lists them (the Hyjal herbs in raid week)
const GROUPS = [
  { label: 'cheap', title: 'Cheap now' },
  { label: 'high', title: 'High now' },
  { label: 'normal', title: 'Usual price' },
];
const RAIDS_OPEN = Date.UTC(2026, 11, 9);

// Under the card, on Watch and Flip: when raids open, while that's still ahead, and what that
// means for trading. Guides and forum reports (2026-12-04): raid consumables spike in the
// opening week, then fall back within 1–2 weeks as stockpiles come out. So sell them then,
// don't stock up on them now (Distilled Wisdom was already 36g against a usual 21g)
const raidNote = () => (Date.now() < RAIDS_OPEN ? 'Raids open Wednesday 9 December. ' : '');
const raidTip = () => (Date.now() < RAIDS_OPEN
  ? 'Raids open Wednesday 9 December: raid consumables usually peak that week and fall back after. Sell them then, don’t stock up now. ' : '');

// The ticker under the price: the change over the chosen period, from the start of its line to now
// (the user, 4 Dec: the game moves too fast for a 2-week number; Distilled Wisdom's flat line
// beside +63% read wrong). The calls keep the longer history (scripts/watch.mjs): the number is
// for scanning by eye. An arrow that follows the line: right and down when under, right and up
// when over. Coloured by the call, like the line
const median = (xs) => { const v = [...xs].sort((x, y) => x - y); const m = v.length >> 1; return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2; };
const ARROW = {
  down: '<svg class="tick__arrow" viewBox="0 0 12 12" aria-hidden="true"><path d="M3 3l6 6M9 4v5H4"/></svg>',
  up: '<svg class="tick__arrow" viewBox="0 0 12 12" aria-hidden="true"><path d="M3 9l6-6M4 3h5v5"/></svg>',
};
// The change over the chosen period (1d, 3d, 1w): the price now against the line's first point,
// as a fraction (-0.11 = down 11%). The way Coinbase and stock apps do it, so the % is the line's
// start to its end (the user, 6 Dec: against the period's middle read wrong). Before there's a
// line, against its usual (2 weeks), or the week's middle for older data; null without either
const offWeek = (d) => {
  const line = lineFor(d);
  const base = line ? line[0] : d.usual || (d.week?.length >= 2 ? median(d.week) : 0);
  return d.now && base ? d.now / base - 1 : null;
};

function ticker(d) {
  const off = offWeek(d);
  if (off === null) return '';
  const pct = Math.round(off * 100);
  const words = lineFor(d)
    ? (pct ? `${pct < 0 ? 'Down' : 'Up'} ${Math.abs(pct)}% over the ${RANGES[range].words}` : `No change over the ${RANGES[range].words}`)
    : (pct ? `${Math.abs(pct)}% ${pct < 0 ? 'under' : 'over'} its usual` : 'At its usual');
  return `<div class="tick tick--${esc(d.label)}" role="img" aria-label="${words}">${pct ? ARROW[pct < 0 ? 'down' : 'up'] : ''}${Math.abs(pct)}%</div>`;
}

// The chosen period at a glance (3 days unless the user picks 1 day or a week): the lowest price hour by hour, smoothed over 3 hours, ending
// now (scripts/sales.mjs lineOf). Before there's a line, the week: each day's price, then
// today's. Green when cheap, red when high, grey otherwise. Its words are for screen readers;
// no hover tooltip.
// Every line on one scale, so rows compare at a glance (the user, 4 Dec: Arcanite's 10% dip
// filled its box and looked like a crash next to Mojo's 64%). Spaced by percentage (log), so a
// 10% move is the same height at 35g or 73s, up or down. Each box spans at least x to 2x
// (span), centred on the line: a 10% move is ~15% of the height, a halving fills it. Only a
// bigger swing than that stretches its own box
const SPARK = { w: 64, h: 24, pad: 2, span: Math.log(2) };
function sparkline(d) {
  const week = d.week || [];
  const line = lineFor(d);
  if (!d.now || (!line && week.length < 2)) return '<span class="spark" aria-hidden="true"></span>';
  const { w, h, pad } = SPARK;
  const points = line || [...week, d.now];
  const lo = Math.min(...points);
  const hi = Math.max(...points);
  const ln = (v) => Math.log(Math.max(v, 1));
  const mid = (ln(lo) + ln(hi)) / 2;
  const half = Math.max(SPARK.span, ln(hi) - ln(lo)) / 2;
  const y = (v) => pad + (1 - (ln(v) - (mid - half)) / (2 * half)) * (h - 2 * pad);
  const step = (w - 2 * pad) / (points.length - 1);
  const path = points.map((v, i) => `${(pad + i * step).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
  const words = line ? `The ${RANGES[range].words} ${plain(lo)} to ${plain(hi)}, now ${plain(d.now)}`
    : `This week ${plain(d.weekLow)} to ${plain(d.weekHigh)}, now ${plain(d.now)}`;
  return `<svg class="spark spark--${esc(d.label)}" viewBox="0 0 ${w} ${h}" role="img" aria-label="${words}">`
    + `<polyline points="${path}"/></svg>`;
}

// A row: the item and why it's watched; its chosen period as a line; the price now and its ticker
// Supply beside the count: "1,413 for sale, usually ~400". "For sale", not "listed" (AH jargon)
// nor a bare number (read as a price at a glance): the user's pick, 4 Dec. An arrow and a percentage
// here read as a second price change (Mojo's +231% looked like its price), so plain numbers.
// Only when it's well off its usual (a third either way): a small wobble says nothing
// A usual is a rough thing: said to one figure (968 → 1,000, 427 → 400), not as a count
const round1 = (n) => { const p = 10 ** Math.floor(Math.log10(Math.max(n, 1))); return Math.round(n / p) * p; };
function supply(d) {
  if (!d.listed || !d.listedUsual) return '';
  const off = d.listed / d.listedUsual;
  return off > 4 / 3 || off < 2 / 3 ? `, usually ~${round1(d.listedUsual).toLocaleString('en-GB')}` : '';
}

// Flooded (far more listed than usual, the price down): said first, with how long floods take to clear once enough have (scripts/floods.mjs)
const flooded = (f) => (f.days ? `Flooded, usually back in ${f.days} day${f.days === 1 ? '' : 's'}` : 'Flooded');

// A flood clearing (scripts/floods.mjs): the call to act on, in the text colour. The one place
// a subtitle isn't grey: it's on the odd row, so it stands out. On lists where every row has a
// call (Flip, the raid kit) the call stays grey, as white on every row is no emphasis at all
const clearing = '<span class="row__do">Buy now, flood clearing</span>';

// The line under the name: flooded or clearing, then the units on the auction house. Not why it's watched: the list is
// for knowing what to buy and sell, not what each thing is for
function watchRow(d) {
  const listed = d.listed ? `${d.listed.toLocaleString('en-GB')} for sale${supply(d)}` : '';
  const sub = [d.clearing ? clearing : d.flood && flooded(d.flood), listed].filter(Boolean).join(' · ');
  return `<li><div class="row row--watch">
    ${iconHtml(d)}
    <div class="row__text">
      <div class="row__name q-${esc(d.quality)}">${esc(d.name)}</div>
      <div class="row__sub">${sub}</div>
    </div>
    ${sparkline(d)}
    <div class="row__money">
      <div class="row__now">${d.now ? money(d.now) : ''}</div>
      ${ticker(d)}
    </div>
  </div></li>`;
}

// Groups fold shut from their header and stay as left, on this browser
const FOLDED = 'ah-folded';
// Usual price starts folded: a long list with nothing to do. Once a group is opened or folded,
// that's kept instead
const FOLDED_FIRST = ['normal'];
const folded = new Set((() => { try { return JSON.parse(localStorage.getItem(FOLDED)) || FOLDED_FIRST; } catch { return FOLDED_FIRST; } })());
// One chevron, pointing down when open; turned a quarter to the right when shut
const CHEVRON = '<svg class="group__chevron" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6l6 -6"/></svg>';

// Each group holds its own rows, so folding it is a change of class (animated), not a redraw
function watchHtml(rows) {
  let html = '';
  for (const g of GROUPS) {
    // The strongest call first, by the ticker's own number: the most under in Cheap now, the
    // most over in High now; Usual price from under to over. No week yet: last
    const dir = g.label === 'high' ? -1 : 1;
    // A flood clearing first of all: it's the one with a reason to buy today
    // Steady ones (a week within ±15%: scripts/sales.mjs steady) are left out until they move
    const items = rows.filter((d) => d.label === g.label && !d.hidden && !(d.steady && d.label === 'normal'))
      .sort((a, b) => (!!b.clearing - !!a.clearing) || (offWeek(a) ?? Infinity * dir) * dir - (offWeek(b) ?? Infinity * dir) * dir);
    if (!items.length) continue;
    const open = !folded.has(g.label);
    html += `<li class="group${open ? '' : ' is-shut'}">`
      + `<button class="group__toggle" type="button" data-group="${g.label}" aria-expanded="${open}" aria-controls="group-${g.label}">`
      + `<span class="group__title">${g.title}</span><span class="group__count">${items.length}</span>${CHEVRON}</button>`
      + `<div class="group__body" id="group-${g.label}"${open ? '' : ' inert'}><ul class="group__rows">${items.map(watchRow).join('')}</ul></div></li>`;
  }
  return html;
}

// Flip rows read as the job: buy this many, paying at most this each, then sell at the
// usual price. All in grey, as the line under a name is everywhere (every row has a call, so
// white on each would be no emphasis). Right: profit, and the total to pay for it
// A hold flip too, but sold once the price is back, not now: "hold, then sell at". Why it
// should sell for more later on pointing at it
// How long until it sells, at the pace things are bought here (scripts/sales.mjs): on buys. Within the day it's "sells today"; else rough days. None until
// there's a day of pace
const sellsIn = (d) => (typeof d.days !== 'number' ? '' : d.days < 1 ? ' · sells today' : ` · sells in ~${Math.round(d.days)} day${Math.round(d.days) === 1 ? '' : 's'}`);
// The Bought tab (holdings.json): a Watch row for each thing bought, the newest first. No call
// leads it (the user, 4 Dec: no "Sell 5", "Hold 10"): under the name how many and what was paid
// each, no date or what it's for (5 Dec); right, the price now each (the same unit as paid) and
// under it what they'd make sold now, after the cut, in the ticker's place and size: green up,
// warning colour down. Raid kit stock's figure is what it's worth against paid
function boughtRow(d) {
  const sub = `${d.units.toLocaleString('en-GB')} bought · paid ${silver(d.paid)} each`;
  const gain = d.profit === null ? '' : `<div class="row__gain${d.profit < 0 ? ' row__gain--loss' : ''}">${d.profit < 0 ? '−' : '+'}${money(Math.abs(d.profit))}</div>`;
  return `<li><div class="row row--watch">
    ${iconHtml(d)}
    <div class="row__text">
      <div class="row__name q-${esc(d.quality)}">${esc(d.name)}</div>
      <div class="row__sub">${sub}</div>
    </div>
    ${sparkline(d)}
    <div class="row__money">
      <div class="row__now">${d.now ? silver(d.now) : ''}</div>
      ${gain}
    </div>
  </div></li>`;
}
// Risk after the name: small, in the sub line's size and colour, so it doesn't out-shout the
// name or the profit; high risk in the warning colour, as it's the one to heed. The reasons on
// pointing at it (scripts/risk.mjs). Only low risk is offered now, so low says nothing: a tag
// on every row is noise
const RISK_WORD = { low: 'Low risk', medium: 'Medium risk', high: 'High risk' };
const riskHtml = (r) => (r && r.level !== 'low' ? `<span class="row__risk row__risk--${esc(r.level)}" title="${esc(r.why.join(', '))}">${RISK_WORD[r.level]}</span>` : '');
function rowHtml(d) {
  return `<li><div class="row">
    ${iconHtml(d)}
    <div class="row__text">
      <div class="row__title"><span class="row__name q-${esc(d.quality)}">${esc(d.name)}</span>${riskHtml(d.risk)}</div>
      <div class="row__sub"${d.hold ? ` title="Why: ${esc(d.why.join(', '))}"` : ''}>Buy ${d.units.toLocaleString('en-GB')} · max ${money(d.maxPrice)} each · ${d.hold ? 'hold, then sell at' : 'sell at'} ${money(d.usual)}${sellsIn(d)}</div>
    </div>
    <div class="row__money">
      <div class="row__profit">+${money(d.profit)}</div>
      <div class="row__cost">pay ${money(d.cost)}</div>
    </div>
  </div></li>`;
}

// The raid kit: what to do about each thing brought to raids, short enough for one line. The
// call reads as the job, in grey as Flip's "Buy 70" (every row has one). When it's a good price, the
// price it's good at; and, when crafting is cheaper than buying it, that, as the thing to do.
// Prices here to the silver: copper is noise beside a call
const silver = (copper) => money(copper >= 100 ? Math.round(copper / 100) * 100 : copper);
// Things nobody has listed aren't shown, as on Watch, unless their mats are known (the Natural
// flasks before they're out): then what the mats cost, so you know what one will cost to make
const CALL = {
  none: () => 'Not on sale yet',
  buy: () => 'Buy now',
  // Over its good price, but climbing all week: buying now beats buying higher later
  soon: () => 'Buy now, rising',
  // Rose all week, but turned down since yesterday: it may come down more
  dip: () => 'Wait, dipping',
  wait: (d) => `Wait for ${silver(d.good)}`,
};
function kitRow(d) {
  const good = d.call === 'buy' ? ` · good under ${silver(d.good)}` : '';
  // Crafting only when it's the better buy, as the thing to do instead; else not said
  const craft = !d.now && d.mats?.cost ? ` · mats cost ${silver(d.mats.cost)}`
    : d.mats?.cost && d.now && d.mats.cost < d.now ? ` · craft for ${silver(d.mats.cost)} instead` : '';
  // The mats one by one on pointing at the line (vials say they're from a vendor)
  const title = d.mats ? ` title="${esc(d.mats.parts.map(([n, c]) => `${c} ${n}`).join(', '))}"` : '';
  return `<li><div class="row row--watch">
    ${iconHtml(d)}
    <div class="row__text">
      <div class="row__name q-${esc(d.quality)}">${esc(d.name)}</div>
      <div class="row__sub"${title}>${CALL[d.call](d)}${good}${craft}</div>
    </div>
    ${sparkline(d)}
    <div class="row__money">
      <div class="row__now">${d.now ? money(d.now) : ''}</div>
      ${ticker(d)}
    </div>
  </div></li>`;
}

function emptyText() {
  const r = data.rules;
  if (tab === 'bought') return 'Nothing here yet. Tell Claude what you bought, how many and what you paid each, and it shows here.';
  if (tab !== 'flips') return 'Forever AH couldn’t be reached this hour. The watch list comes back next hour.';
  if (data.hours < r.minHistory) {
    return `Flips show up once there are ${r.minHistory} hours of price history. ${data.hours} so far.`;
  }
  return `No low-risk flips right now: nothing under ${Math.round(r.below * 100)}% of its usual price that sells fast. Checked every hour.`;
}

// When in the week raid consumables are cheapest and dearest (the last 2 weeks, in the user's
// time: scripts/watch.mjs), so the kit says when to buy; and when that's now. Nothing while
// the spread is too small to wait for (no kitTiming)
const PART_OF_WEEK = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Berlin', weekday: 'long', hour: 'numeric', hourCycle: 'h23' });
function partNow() {
  const p = Object.fromEntries(PART_OF_WEEK.formatToParts(new Date()).map(({ type, value }) => [type, value]));
  const part = [[8, 12, 'morning'], [12, 18, 'afternoon'], [18, 23, 'evening']].find(([a, b]) => +p.hour >= a && +p.hour < b);
  return part ? `${p.weekday} ${part[2]}` : null;
}
function kitTiming() {
  const t = data.kitTiming;
  if (!t) return '';
  const cheap = `${Math.abs(t.cheap.off)}% under their week`;
  const now = partNow();
  if (now === t.cheap.part) return `Now is the cheapest time of the week for raid consumables, ${cheap}. Dearest: ${t.dear.part}. `;
  if (now === t.dear.part) return `Now is the dearest time of the week for raid consumables. Cheapest: ${t.cheap.part}, ${cheap}. `;
  return `Raid consumables are cheapest ${t.cheap.part} (${cheap}) and dearest ${t.dear.part} (${t.dear.off}% over). `;
}

const NOTES = {
  // TSM's terms: credit it, with a link, wherever its data is shown (the hold flips)
  flips: (r) => `${raidTip()}Profit after the ${Math.round(r.cut * 100)}% auction cut.${data.flips?.some((d) => d.hold) ? ' Sales: pricing data from <a href="https://tradeskillmaster.com" target="_blank" rel="noopener">TradeSkillMaster</a>.' : ''}`,
  kit: () => `${kitTiming()}Good price: the lower of its usual and the 60-day value.`,
  bought: (r) => `Price now: the lowest on the auction house. Beneath it, what they’d make sold now, after the ${Math.round(r.cut * 100)}% auction cut.`,
  watch: () => `${raidNote()}Prices from <a href="https://forever-ah.com" target="_blank" rel="noopener">Forever AH</a> and Blizzard.`,
};

function render() {
  const rows = data[tab] || [];
  $('note').innerHTML = NOTES[tab](data.rules);
  $('list').innerHTML = !rows.length ? `<li class="empty-row"><p class="empty">${emptyText()}</p></li>`
    : tab === 'watch' ? watchHtml(rows)
    : tab === 'kit' ? rows.filter((d) => d.now || d.mats?.cost).map(kitRow).join('')
    : tab === 'bought' ? rows.map(boughtRow).join('')
    : rows.map(rowHtml).join('');
  for (const t of document.querySelectorAll('.tab')) {
    t.setAttribute('aria-selected', String(t.dataset.tab === tab));
  }
  $('range').hidden = !LINED.includes(tab);
}

let liveKey = null; // the key that opened the page, kept to open new data with
function show(page, key) {
  data = page;
  if (key) liveKey = key;
  $('meta').textContent = `Updated ${ago(page.snapshot)}`;
  root.classList.add('is-unlocked');
  render();
}

// Fold a group from its header. Once, on the list, which outlives its redrawn rows
$('list').addEventListener('click', (e) => {
  const toggle = e.target.closest('.group__toggle');
  if (!toggle) return;
  const group = toggle.closest('.group');
  const shut = group.classList.toggle('is-shut');
  toggle.setAttribute('aria-expanded', String(!shut));
  group.querySelector('.group__body').inert = shut;
  if (shut) folded.add(toggle.dataset.group); else folded.delete(toggle.dataset.group);
  try { localStorage.setItem(FOLDED, JSON.stringify([...folded])); } catch { /* storage blocked */ }
});

// CSS animations keep their clock running in a background tab; pause the fog there
const fog = document.querySelector('.fog');
const syncFog = () => fog?.classList.toggle('is-paused', document.hidden);
document.addEventListener('visibilitychange', syncFog);
syncFog();

// An item's tooltip on its icon, to the icon's right (the name is under it then, as on Selskap)
itemTips({
  root: $('list'),
  pop: $('item-pop'),
  target: (e) => e.target.closest?.('.item-icon'),
  content: (icon) => {
    const { item, quality } = icon.dataset;
    const name = icon.getAttribute('aria-label');
    return itemTooltip(item).then(
      (t) => ({ quality, name, ...tooltipBody(t.tooltip) }),
      () => ({ quality, name, html: '<p class="item-tip__error">Couldn’t load the details.</p>' }),
    );
  },
  side: () => 'right',
});

menu($('range'), {
  label: 'Lines over',
  value: range,
  options: Object.entries(RANGES).map(([value, r]) => ({ value, label: r.label })),
  compactIcon: 'clock',
  align: 'end',
  onChange: (v) => {
    range = v;
    try { localStorage.setItem(RANGE, range); } catch { /* storage blocked */ }
    if (data) render();
  },
});

for (const t of document.querySelectorAll('.tab')) {
  t.addEventListener('click', () => {
    tab = t.dataset.tab;
    try { localStorage.setItem(TAB, tab); } catch { /* storage blocked */ }
    render();
  });
}

// ── Login ───────────────────────────────────────────────────────────────────
const form = $('login');
const error = form.querySelector('.login__error');
const input = form.querySelector('input[type="password"]');

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  error.hidden = true;
  let key, page;
  try {
    key = await passwordKey(input.value);
    page = await open(key);
  } catch (err) {
    error.textContent = err.message === 'missing'
      ? 'No deals yet: the first hourly fetch hasn’t run.'
      : 'Wrong password.';
    error.hidden = false;
    input.select();
    return;
  }
  input.value = '';
  await remember(key);
  show(page, key);
});

$('logout').addEventListener('click', async () => {
  await forget();
  data = null;
  liveKey = null;
  $('list').innerHTML = '';
  root.classList.remove('is-unlocked');
  input.focus();
});

// A remembered login opens straight away; one that no longer opens the file (the password
// changed) or has run out goes back to the login
(async () => {
  const saved = await store('readonly', (s) => s.get('login')).catch(() => null);
  if (saved?.key && saved.until > Date.now()) {
    try {
      show(await open(saved.key), saved.key);
      remember(saved.key);
      return;
    } catch { /* fall through to the login */ }
  }
  await forget();
  root.classList.remove('is-unlocked');
  input.focus();
})();
