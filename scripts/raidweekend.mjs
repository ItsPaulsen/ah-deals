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
export const RAID = { over: 1.05, target: 1.2 };

// Friday 08:00 to Saturday 22:00, the user's time
export function raidWeekend(now) {
  const p = Object.fromEntries(local.formatToParts(new Date(now * 1000)).map(({ type, value }) => [type, value]));
  return (p.weekday === 'Fri' || p.weekday === 'Sat') && +p.hour >= 8 && +p.hour < 22;
}

// The buys this hour among ids: watch rows not dearer than 1.05x their week's middle, with what's
// listed up to that price. listings: { id: [[price, units]…] }, cheapest first
export function raidBuys(rows, ids, listings, now, cut) {
  if (!raidWeekend(now)) return [];
  return (rows || []).flatMap((r) => {
    const week = (r.line || []).slice(-168).filter((p) => p > 0);
    if (!ids.includes(r.id) || !r.now || week.length < 72) return [];
    const most = Math.round(median(week) * RAID.over);
    if (r.now > most) return [];
    // Not up the whole way to 1.05x: what's within 5% of the price now, so the 20% is on what's paid
    const cheap = (listings[String(r.id)] || []).filter(([p]) => p <= Math.min(most, r.now * 1.05));
    if (!cheap.length) return [];
    const units = cheap.reduce((t, [, q]) => t + q, 0);
    const cost = cheap.reduce((t, [p, q]) => t + p * q, 0);
    const usual = Math.round(r.now * RAID.target);
    return [{ id: r.id, name: r.name, quality: r.quality, icon: r.icon, raid: true, units, cost, maxPrice: cheap.at(-1)[0], usual, profit: Math.round(units * usual * (1 - cut) - cost) }];
  });
}
