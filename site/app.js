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
setInterval(() => { if (data) showMeta(); }, 60 * 1000);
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
const TABS = ['flips', 'kit', 'bought']; // flips: the Buy tab. Watch went 7 Dec (less is more)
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
const LINED = ['kit', 'bought']; // the tabs that draw lines
// Which raid kit: the hunter's melee or ranged build (the user, 11 Dec), kept on this browser.
// Each kit row says which kits it's in (scripts/watch.mjs KIT); a row without (older data) is in all
const KIT_PICK = 'ah-kit';
const KITS = { melee: 'Melee', ranged: 'Ranged' };
// A cheap kit picked before they went (11 Dec): its build's kit
let kitPick = (() => { try { const k = (localStorage.getItem(KIT_PICK) || '').replace('-cheap', ''); return KITS[k] ? k : 'melee'; } catch { return 'melee'; } })();
let range = (() => { try { const r = localStorage.getItem(RANGE); return RANGES[r] ? r : '3d'; } catch { return '3d'; } })();
// The row's line over the chosen period, or null before there's one. It ends at the price now,
// the price the row shows: its hours are smoothed over 3 (scripts/sales.mjs lineOf), which hid a
// jump in the last hour or two (the user, 6 Dec: Arthas' Tears at +181% beside a flat line)
const lineFor = (d) => {
  const l = d.line?.slice(-RANGES[range].hours);
  if (!(l?.length >= 2)) return null;
  return d.now ? [...l.slice(0, -1), d.now] : l;
};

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

// Buy rows (the Flip list, renamed 7 Dec) read as the job: buy under this price, then sell at the
// usual. No amount (the user, 7 Dec: "dont tell me the amount to buy... up to me with the little
// gold i have"), so prices are each (feedback: each, not total): right, the profit on one after
// the cut and what that is on the gold put in. The list still caps what it counts at what sells
// here in 2 days (capToPace), so the days to sell hold for a sensible buy. All in grey, as the
// line under a name is everywhere. Why a hold buy should sell for more later on pointing at it
// How long until it sells, at the pace things are bought here (scripts/sales.mjs): on buys. Within the day it's "sells today"; else rough days. None until
// there's a day of pace
const sellsIn = (d) => (typeof d.days !== 'number' ? '' : d.days < 1 ? ' · sells today' : ` · sells in ~${Math.round(d.days)} day${Math.round(d.days) === 1 ? '' : 's'}`);
// The Bought tab (holdings.json): a Watch row for each thing bought, the newest first. No call
// leads it (the user, 4 Dec: no "Sell 5", "Hold 10"): under the name how many and what was paid
// each, no date or what it's for (5 Dec); right, the price now each (the same unit as paid) and
// under it what they'd make sold now, after the cut, in the ticker's place and size: green up,
// warning colour down. Raid kit stock's figure is what it's worth against paid
const SELL = { sell: 'Sell now', half: 'Sell half now', cut: 'Sell now, cut the loss' };
function boughtRow(d) {
  // The calls on this tab, only on the odd row that should sell, so in the text colour (grey
  // subtitles otherwise): up 30% or more on a day ago (it almost always falls back: jumpOf), else
  // the hold-and-sell rules (holdingRows: got there, a small win from day 4, cut by day 7). Why
  // on pointing at it
  const said = d.jump ? `Sell now, up ${Math.round(d.jump * 100)}% today` : SELL[d.call];
  const why = !d.jump && d.why?.length ? ` title="${esc(d.why.join(', '))}"` : '';
  const sell = said ? `<span class="row__do"${why}>${said}</span> · ` : '';
  const sub = `${sell}${d.units.toLocaleString('en-GB')} bought · paid ${silver(d.paid)} each`;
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
const riskHtml = (r) => (r && r.level !== 'low' ? `<span class="row__risk row__risk--${esc(r.level)}" title="${esc((r.why || []).join(', '))}">${RISK_WORD[r.level] || ''}</span>` : '');
function rowHtml(d) {
  return `<li><div class="row">
    ${iconHtml(d)}
    <div class="row__text">
      <div class="row__title"><span class="row__name q-${esc(d.quality)}">${esc(d.name)}</span>${riskHtml(d.risk)}</div>
      <div class="row__sub"${d.hold && d.why?.length ? ` title="Why: ${esc(d.why.join(', '))}"` : ''}>Buy under ${money(d.maxPrice)} · ${d.hold ? 'hold, then sell at' : 'sell at'} ${money(d.usual)}${sellsIn(d)}</div>
    </div>
    <div class="row__money">
      <div class="row__profit">+${money(Math.round(d.profit / d.units))}</div>
      <div class="row__cost">each${d.cost ? ` · +${Math.round((d.profit / d.cost) * 100)}%` : ''}</div>
    </div>
  </div></li>`;
}

// The raid kit: what to do about each thing brought to raids, short enough for one line. The
// call reads as the job, in grey as the Buy tab's rows (every row has one): buy now, or wait a
// day when it just jumped; and, when crafting is cheaper than buying it, that, as the thing to do.
// Prices here to the silver: copper is noise beside a call
const silver = (copper) => money(copper >= 100 ? Math.round(copper / 100) * 100 : copper);
// Things nobody has listed aren't shown, as on Watch, unless their mats are known (the Natural
// flasks before they're out): then what the mats cost, so you know what one will cost to make
const CALL = {
  none: () => 'Not on sale yet',
  // Buying now is the default, so it says nothing (the user, 11 Dec: "remove buy now, annoying")
  buy: () => '',
  // Up 30% or more on a day ago: it almost always falls back the next day (scripts/watch.mjs kitCall)
  jumped: () => 'Wait a day, it jumped',
  // From data older than 7 Dec, for the hour until the next run
  wait: (d) => (d.good ? `Wait for ${silver(d.good)}` : ''),
};
// The info icon after a protection potion's name (the user, 11 Dec): where it's used, a raid a
// line with its bosses ("Hyjal Summit: Kathris"), in the item tooltip's panel. Nothing else has one
const INFO_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 1 0 18 0a9 9 0 0 0 -18 0"/><path d="M12 9h.01"/><path d="M11 12h1v4h1"/></svg>';
const kitInfo = (d) => d.for.split(' · ').map((t) => `<p class="info-tip__line">${esc(t)}</p>`).join('');

const CRAFT_SAVES = 2000; // 20s each: less isn't worth the time crafting

function kitRow(d) {
  // Craftable: whether to (the user, 11 Dec: "Dont craft" when it costs more, not nothing; and
  // crafting takes time, so only when it saves 20s or more each); not listed, what the mats
  // cost; no recipe, nothing
  const craft = !d.mats?.cost ? ''
    : !d.now ? `Mats cost ${silver(d.mats.cost)}`
    : d.now - d.mats.cost >= CRAFT_SAVES ? `Craft for ${silver(d.mats.cost)}` : 'Don’t craft';
  // A call only when it isn't "buy now" (a call this page doesn't know, from other code: buy),
  // in the text colour as the odd row needing attention
  const call = (CALL[d.call] || CALL.buy)(d);
  const sub = [call && `<span class="row__do">${esc(call)}</span>`, craft].filter(Boolean).join(' · ');
  const info = d.for ? `<span class="row__info" tabindex="0" role="button" aria-label="Where ${esc(d.name)} is used" data-item="${esc(d.id)}">${INFO_ICON}</span>` : '';
  return `<li><div class="row row--watch">
    ${iconHtml(d)}
    <div class="row__text">
      <div class="row__title"><div class="row__name q-${esc(d.quality)}">${esc(d.name)}</div>${info}</div>
      ${sub ? `<div class="row__sub">${sub}</div>` : ''}
    </div>
    ${sparkline(d)}
    <div class="row__money">
      <div class="row__now">${d.now ? money(d.now) : ''}</div>
      ${ticker(d)}
    </div>
  </div></li>`;
}

// The kit by group (the user, 11 Dec: "res potions go together"), each under its name, no count
// (the user: not needed): the header the Watch tab had, without the fold. Rows from data without groups: no headers
function kitHtml(rows) {
  let html = '';
  let last = null;
  for (const d of rows) {
    if (d.group && d.group !== last) html += `<li class="group"><h2 class="group__title">${esc(d.group)}</h2></li>`;
    last = d.group;
    html += kitRow(d);
  }
  return html;
}

function emptyText() {
  const r = data.rules;
  if (tab === 'bought') return 'Nothing here yet. Tell Claude what you bought, how many and what you paid each, and it shows here.';
  if (tab === 'kit' && data.kit?.length) return 'Nothing in this kit is on sale right now.';
  if (tab !== 'flips') return 'Forever AH couldn’t be reached this hour. Prices come back next hour.';
  if (data.hours < r.minHistory) {
    return `Flips show up once there are ${r.minHistory} hours of price history. ${data.hours} so far.`;
  }
  // The answer, not the rules (the user, 14 Dec: there's more to a buy now than 85% and selling
  // fast: floods, slides, other houses), which would only grow out of date here
  return 'Nothing safe to buy right now. Checked every hour.';
}

// Under the card: only what a number needs (the cut) and the credits the sources ask for. No
// advice or timing in words (the user, 7 Dec: less is more, trust the calls): a call that
// matters is the row's call. The Forever AH credit moved to the kit when Watch went (7 Dec)
const NOTES = {
  // TSM's terms: credit it, with a link, wherever its data is shown (the hold flips)
  flips: (r) => `Profit after the ${Math.round(r.cut * 100)}% auction cut.${data.flips?.some((d) => d.hold) ? ' Sales: pricing data from <a href="https://tradeskillmaster.com" target="_blank" rel="noopener">TradeSkillMaster</a>.' : ''}`,
  kit: () => `Prices from <a href="https://forever-ah.com" target="_blank" rel="noopener">Forever AH</a> and Blizzard.`,
  bought: (r) => `Beneath the price: what they’d make sold now, after the ${Math.round(r.cut * 100)}% auction cut.`,
};

function render() {
  // Bought shows only while something is held (the user, 8 Dec: "remove them, aka the tab when
  // it is empty"); left open on it, the page goes back to Buy, and remembers that, so the next
  // load doesn't show Bought first (the tab is hidden in the page until this says it's held)
  const held = !!data.bought?.length;
  if (tab === 'bought' && !held) {
    tab = 'flips';
    try { localStorage.setItem(TAB, tab); } catch { /* storage blocked */ }
  }
  document.querySelector('.tab[data-tab="bought"]').hidden = !held;
  // The kit: only what's for sale (or can be crafted) and in the kit picked
  const rows = (data[tab] || []).filter((d) => tab !== 'kit' || ((d.now || d.mats?.cost) && (!d.kits || d.kits.includes(kitPick))));
  const note = NOTES[tab](data.rules);
  $('note').innerHTML = note;
  $('note').hidden = !note;
  $('list').innerHTML = !rows.length ? `<li class="empty-row"><p class="empty">${emptyText()}</p></li>`
    : tab === 'kit' ? kitHtml(rows)
    : tab === 'bought' ? rows.map(boughtRow).join('')
    : rows.map(rowHtml).join('');
  for (const t of document.querySelectorAll('.tab')) {
    t.setAttribute('aria-selected', String(t.dataset.tab === tab));
  }
  $('range').hidden = !LINED.includes(tab);
  $('kitpick').hidden = tab !== 'kit';
}

// "Updated … ago"; when Forever AH couldn't be reached this hour, an info icon after it says the
// prices are the last it gave (the page isn't left empty)
const staleText = () => `Forever AH couldn’t be reached this hour. These are its prices from ${ago(data.watchFrom)}; new ones come next hour.`;
function showMeta() {
  const info = data.watchFrom ? ` <span class="row__info top__info" tabindex="0" role="button" aria-label="Prices are from an earlier hour">${INFO_ICON}</span>` : '';
  $('meta').innerHTML = `Updated ${esc(ago(data.snapshot))}${info}`;
}

let liveKey = null; // the key that opened the page, kept to open new data with
function show(page, key) {
  data = page;
  if (key) liveKey = key;
  showMeta();
  root.classList.add('is-unlocked');
  render();
}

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

// A protection potion's raids and bosses (kitInfo), in the item tooltip's panel, beside its icon
itemTips({
  root: $('list'),
  pop: $('info-pop'),
  target: (e) => e.target.closest?.('.row__info'),
  content: async (el) => {
    const d = (data.kit || []).find((r) => String(r.id) === el.dataset.item);
    // The lines alone, at the tooltip's text size: the potion's name is beside the icon already
    return { quality: 'common', name: '', html: d?.for ? kitInfo(d) : '', short: true };
  },
  side: () => 'right',
});

// Why the prices are an hour old (showMeta), under the icon
itemTips({
  root: $('meta'),
  pop: $('info-pop'),
  target: (e) => e.target.closest?.('.top__info'),
  content: async () => ({ quality: 'common', name: '', html: `<p class="info-tip__line">${esc(staleText())}</p>`, short: true }),
  side: () => 'below',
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

menu($('kitpick'), {
  label: 'Raid kit for',
  value: kitPick,
  options: Object.entries(KITS).map(([value, label]) => ({ value, label })),
  compactIcon: 'flask',
  align: 'end',
  onChange: (v) => {
    kitPick = v;
    try { localStorage.setItem(KIT_PICK, kitPick); } catch { /* storage blocked */ }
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
