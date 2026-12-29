// Raid weekends (the user, 27 Dec: Marefoil and Demonsage have few spots, and most guilds raid on
// Sunday night): bought on Friday or Saturday while not dear, sold as raiders stock up on Sunday.
//
// Tested on six weeks of hourly prices here (14 Nov to 27 Dec): the first waking hour from Friday
// 08:00 at 1.05x its week or less, sold at +20% once there two hours running, else Sunday 20-21.
// Marefoil got there 6 weekends of 6, Demonsage 4 of 5 (the miss, -42%, in November); since the
// raids opened on 9 Dec, 5 of 5. Only three raid weekends, two of them just after a hotfix's fall:
// the rest of the raid's herbs and flasks did as well (16 of 18) but are paper traded until more say so.
// They'd been left off Buy with all herbs (25 Dec); these two don't fall as the common ones do

const local = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Oslo', weekday: 'short', hour: '2-digit', hourCycle: 'h23' });
const median = (xs) => { const v = [...xs].sort((a, b) => a - b); const m = v.length >> 1; return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2; };

// Few spawns, 12 and 18 in a Natural flask: Marefoil, Demonsage. Shown on Buy, dips too
export const SCARCE = [248823, 248821];
// On paper: Flasks of Natural Precision and Aggression, Dreamfoil, Gromsblood, Sungrass, Blindweed
export const RAID_PAPER = [274275, 274274, 13463, 8846, 8838, 8839];
// Monday to Thursday too, when 10% under its week (the user, 27 Dec: happy to hold for days if it's
// cheaper then): every such hour of the six weeks got to +20% by Sunday, though nearly all of them
// were before the raids opened. At its usual price midweek it's no buy: Friday is mostly cheaper.
// Wednesday evening (the raid reset) isn't a time to sell for: bought Monday or Tuesday for it,
// Marefoil lost twice and the raid weeks gave little
export const RAID = { over: 1.05, midweek: 0.9, target: 1.2 };

const partsOf = (now) => Object.fromEntries(local.formatToParts(new Date(now * 1000)).map(({ type, value }) => [type, value]));

// 08:00 to 22:00 the user's time
export const awake = (now) => { const { hour } = partsOf(now); return +hour >= 8 && +hour < 22; };

// The most to pay now, against the week's middle: 08:00 to 22:00 the user's time, Monday to
// Saturday; 0 when it's no time to buy (nights, and Sunday itself)
export function raidCut(now) {
  const { weekday, hour } = partsOf(now);
  if (+hour < 8 || +hour >= 22 || weekday === 'Sun') return 0;
  return weekday === 'Fri' || weekday === 'Sat' ? RAID.over : RAID.midweek;
}

// The coming Sunday at 22:00, the user's time: when a paper trade of these is sold at the latest
export function raidSunday(now) {
  let t = Math.ceil(now / 3600) * 3600;
  for (let i = 0; i < 8 * 24; i++, t += 3600) {
    const { weekday, hour } = partsOf(t);
    if (weekday === 'Sun' && +hour === 22) break;
  }
  return t;
}

// The buys this hour among ids: watch rows no dearer than raidCut of their week's middle, with what's
// listed up to that price. listings: { id: [[price, units]…] }, cheapest first
export function raidBuys(rows, ids, listings, now, cut) {
  const cutoff = raidCut(now);
  if (!cutoff) return [];
  return (rows || []).flatMap((r) => {
    const week = (r.line || []).slice(-168).filter((p) => p > 0);
    if (!ids.includes(r.id) || !r.now || week.length < 72) return [];
    const most = Math.round(median(week) * cutoff);
    if (r.now > most) return [];
    // Not up the whole way to that: what's within 5% of the price now, so the 20% is on what's paid
    const cheap = (listings[String(r.id)] || []).filter(([p]) => p <= Math.min(most, r.now * 1.05));
    if (!cheap.length) return [];
    const units = cheap.reduce((t, [, q]) => t + q, 0);
    const cost = cheap.reduce((t, [p, q]) => t + p * q, 0);
    const usual = Math.round(r.now * RAID.target);
    return [{ id: r.id, name: r.name, quality: r.quality, icon: r.icon, raid: true, until: raidSunday(now), units, cost, maxPrice: cheap.at(-1)[0], usual, profit: Math.round(units * usual * (1 - cut) - cost) }];
  });
}
