// Firewater (the user, 28 Dec): Winterfall Firewater was farmed in the levelling weeks; as that runs
// out raiders turn to Distilled, 4 Wintersbite and a Gromsblood each, and Wintersbite should rise.
// They asked to be told to buy on the page.
//
// The sign is Winterfall's stock, not Distilled's price: Wintersbite follows that by the hour, so
// once it's up the cheap herbs are gone. Winterfall sells ~2,300 a day with 2,000-4,000 listed; the
// middle of six hours under 1,000 hasn't happened since raids opened (one evening hour did, 721 on
// 28 Dec: raiders buying). A guess, not proven: in November each such buy got its rise, but herbs
// were all rising then, and stock merely at half its usual won about as often as it lost. So it's
// kept to 1,000 herbs, and paper traded as "firewater"

const median = (xs) => { const v = [...xs].sort((a, b) => a - b); const m = v.length >> 1; return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2; };

export const FIRE = {
  winterfall: 12820, distilled: 246948, wintersbite: 3819, gromsblood: 8846, vial: 300,
  low: 1000, hours: 6, least: 4, over: 1.1, target: 1.3, units: 1000, days: 7,
};

// An earlier sign, paper traded only ("firewater early, not shown"; the user, 29 Dec): Winterfall
// under 1,500 this hour, not the middle of six. On 29 Dec Wintersbite went 24s to 29s while the
// middle was still 1,154. One hour's low is often just raiders buying, so it has to earn its place
export const EARLY = { low: 1500, hours: 1, least: 1 };

// The most a crafter can pay for a Wintersbite and still come out even selling Distilled
export const worthOf = (distilled, gromsblood, cut) => (distilled * (1 - cut) - gromsblood - FIRE.vial) / 4;

// The buy, or none. rows: the watch rows; stock: Winterfall's hours [[hour, price, units]…], oldest
// first; listings: { id: [[price, units]…] }, cheapest first; sign: how scarce Winterfall has to be
export function firewaterBuys(rows, stock, listings, now, cut, sign = FIRE) {
  const row = (id) => (rows || []).find((r) => r.id === id);
  const w = row(FIRE.wintersbite);
  const [distilled, gromsblood] = [row(FIRE.distilled)?.now, row(FIRE.gromsblood)?.now];
  const from = new Date((now - sign.hours * 3600) * 1000).toISOString().slice(0, 13);
  const recent = (stock || []).filter(([ts, price]) => ts > from && price).map(([, , units]) => units);
  if (recent.length < sign.least || median(recent) >= sign.low) return [];
  const week = (w?.line || []).slice(-168).filter((p) => p > 0);
  if (!w?.now || !distilled || !gromsblood || week.length < 72) return [];
  // Not once it has jumped, nor dearer than Distilled can carry
  const most = Math.round(Math.min(median(week) * FIRE.over, worthOf(distilled, gromsblood, cut)));
  if (w.now > most) return [];
  let units = 0;
  let cost = 0;
  let maxPrice = 0;
  for (const [p, q] of listings[String(w.id)] || []) {
    if (p > Math.min(most, w.now * 1.05) || units >= FIRE.units) break;
    const n = Math.min(q, FIRE.units - units);
    units += n;
    cost += n * p;
    maxPrice = p;
  }
  if (!units) return [];
  const usual = Math.round(w.now * FIRE.target);
  return [{
    id: w.id, name: w.name, quality: w.quality, icon: w.icon, firewater: true, until: now + FIRE.days * 86400,
    units, cost, maxPrice, usual, profit: Math.round(units * usual * (1 - cut) - cost),
    why: ['Winterfall Firewater is running out', 'Distilled takes 4 of these', 'a guess, so not more than 1,000'],
  }];
}
