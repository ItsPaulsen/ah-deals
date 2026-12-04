// What sold here, estimated hour by hour. Blizzard's snapshot lists every auction with its id and
// time left, but not whether one that's gone was bought, cancelled or expired. So, between two
// snapshots an hour apart:
// - Expired: only auctions that had little time left can have. One that had over 2 hours left
//   (LONG, VERY_LONG) and is gone was bought or cancelled. SHORT and MEDIUM ones aren't counted.
// - Bought or cancelled: buyers take the cheapest first; sellers cancel to post lower (undercut).
//   So a gone auction priced at or under the cheapest one left (or the last of its item) was
//   bought; one priced over it may have been cancelled to undercut, and is counted as gone only.
// - Part of a stack: commodity auctions can be partly bought; the same id with fewer units.
// A rough count, low rather than high (a buyer who also took dearer ones isn't counted for
// those), but the same each hour, so it shows when buying picks up or stops.
// The previous snapshot is kept in data/auctions-last.json.gz (the Actions cache).

const LONG = new Set(['LONG', 'VERY_LONG']);
const MAX_GAP = 2.5 * 3600; // over this between snapshots, LONG ones could have run out: no count

// The snapshot as { auction id: [key, unit price, quantity, long (1/0)] }
export function snapshot(auctions, keyOf) {
  const out = {};
  for (const a of auctions) {
    const qty = a.quantity || 1;
    const unit = a.unit_price || Math.floor((a.buyout || 0) / qty);
    if (!unit) continue;
    out[a.id] = [keyOf(a), unit, qty, LONG.has(a.time_left) ? 1 : 0];
  }
  return out;
}

// { key: units estimated bought } between the last snapshot and this one; null when there's no
// last one, or it's too old to tell. lowest: { key: cheapest unit price now }
export function boughtSince(last, now, lowest) {
  if (typeof last?.ts !== 'number' || now.ts - last.ts > MAX_GAP || now.ts <= last.ts) return null;
  const bought = {};
  for (const [id, [key, unit, qty, long]] of Object.entries(last.auctions)) {
    if (key.includes(':')) continue;
    const left = now.auctions[id];
    // Part of a stack bought: the same auction, fewer units (only buyers take some)
    if (left) { if (left[2] < qty) bought[key] = (bought[key] || 0) + qty - left[2]; continue; }
    if (long && (!lowest[key] || unit <= lowest[key])) bought[key] = (bought[key] || 0) + qty;
  }
  return bought;
}
