// Risk on every buy (Flip tab): low, medium or high, with the reasons in plain words. For a
// new trader: how likely it is to get stuck holding something, or to sell for less.
// The riskiest reason decides it.
//
// sales: TSM's region sales (scripts/tsm.mjs): { avg, perDay, rate }; null when TSM has none
// f:     the flip: units, usual (where it's sold), trade (how it trades here, or null),
//        clearing (a flood selling off), hold (sold
//        in days, not now), lasted (a quick flip: as cheap an hour ago too; false when it's new
//        this hour, and likely gone by the time it's seen)

// Thresholds from goldmaking guides (2026-12-04): TSM's own flipping example buys only above a
// 0.20 sale rate; under 0.10–0.15 "sits for days"; under 0.05 is the classic trap. Guides
// disagree (0.05 to 0.2), so: high under 0.15, medium under 0.25
export const RISK = {
  slowPerDay: 20,    // fewer sold a day across EU than this: slow
  slowRate: 0.15,    // a smaller share of listings sell than this: high
  okRate: 0.25,      // under this: medium
  // How it trades here (scripts/sales.mjs tradeOf): the share of what leaves the AH that's taken
  // down to post lower rather than bought. First guesses (4 Dec 2026), to check against what
  // learn shows once there are weeks of it: Essence of Earth's undercut war is the kind to avoid
  war: 0.8,          // at or over: high, an undercut war
  churn: 0.6,        // at or over: medium
  // Days to sell all of it here (scripts/sales.mjs daysToSell): gold tied up, and more time for
  // the price to turn. Over okDays: medium; over slowDays: high, and no hold buy
  // 14 Dec, 412 calls checked: a local dip was right 56% after 3 days but 40% after 7 (the market
  // sliding after raid week): a buy has to be sold within 3 days, so none that takes longer
  okDays: 2,
  slowDays: 3,
};

const ORDER = { low: 0, medium: 1, high: 2 };

export function riskOf(f, sales) {
  const out = [];
  const add = (level, why) => out.push({ level, why });
  if (!sales) add('high', 'no sales data: no telling if it sells');
  else {
    if (sales.perDay < RISK.slowPerDay) add('high', `sells slowly: about ${Math.round(sales.perDay)} a day across EU`);
    if (sales.rate < RISK.slowRate) add('high', `only ${Math.round(sales.rate * 100)}% of listings sell`);
    else if (sales.rate < RISK.okRate) add('medium', `only ${Math.round(sales.rate * 100)}% of listings sell`);
    // No more "N is a lot" or "sells for N% more here" (7 Dec): the user picks how many, and the
    // usual is measured on this house, where the 85% buys were tested; TSM's average is across
    // every EU Forever realm, and a check against it was never tested. On 4 Dec those two made
    // most of the medium ratings that emptied the list
  }
  const t = f.trade;
  if (t?.churn !== null && t?.churn !== undefined) {
    const pct = `${Math.round(t.churn * 100)}% of what leaves is taken down to undercut, not bought`;
    if (t.churn >= RISK.war) add('high', `an undercut war here: ${pct}`);
    else if (t.churn >= RISK.churn) add('medium', `lots of undercutting here: ${pct}`);
  }
  if (f.days > RISK.slowDays) add('high', `about ${Math.round(f.days)} days to sell it all here`);
  else if (f.days > RISK.okDays) add('medium', `about ${Math.round(f.days)} days to sell it all here`);
  if (f.lasted === false) add('medium', 'only just listed: someone may buy it first');
  if (f.clearing) add('medium', 'a flood is selling off: it may dip again');
  if (f.hold) add('medium', 'you hold it for days: prices move fast this early in the game');
  if (!out.some((o) => o.level !== 'low')) add('low', sales ? `sells well: about ${Math.round(sales.perDay)} a day, ${Math.round(sales.rate * 100)}% of listings` : 'sells well');
  const level = out.reduce((l, o) => (ORDER[o.level] > ORDER[l] ? o.level : l), 'low');
  return { level, why: out.filter((o) => o.level === level).map((o) => o.why) };
}

// Only low risk is offered (the user's call, 4 Dec 2026). That evening 24 of 50 flips were high
// (mostly Craftsman's Writs selling under 20 a day across EU) and 26 medium (mostly the two EU
// checks: "N% more here", "a lot for EU's daily sales"), 1 low. Unrated buys (TSM unreachable)
// stay: no rating isn't a bad rating
export const offered = (f) => !f.risk || f.risk.level === 'low';
