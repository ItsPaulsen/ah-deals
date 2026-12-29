// Dips held a day or two: a watched item cheap here and not everywhere, sold back at its usual.
//
// The page never showed these: holdFlips are always "medium" risk (risk.mjs) and only low is
// offered. The paper log had bought them all along as "cheap here" (the user, 29 Dec: weeks of data
// and almost nothing on Buy). Counted strictly (one trade an item per three days, sold at the target
// and never over it, one-hour spikes left out), 14 to 28 Dec, no herbs, 10%+ to gain after the cut:
// 71 trades, 70% won, middle +13%, mean +10%, worst -66%, half sold within 14 hours. Herbs won 48%
// and lost 9%; those cheap on the other houses too won 54%: both stay off

import { HERBS } from './patches.mjs';
import { VENDOR_CAP } from './deals.mjs';

export const DIP = { minGain: 0.1 };

export function dipFlips(rows, listings, cut) {
  return (rows || []).flatMap((r) => {
    if (r.label !== 'cheap' || r.everywhere || !r.now || !r.usual || HERBS.includes(r.name)) return [];
    const usual = Math.min(r.usual, VENDOR_CAP[r.id] || Infinity);
    if (usual * (1 - cut) < r.now * (1 + DIP.minGain)) return [];
    const cheap = (listings[String(r.id)] || []).filter(([p]) => p <= r.now * 1.02);
    if (!cheap.length) return [];
    const units = cheap.reduce((t, [, q]) => t + q, 0);
    const cost = cheap.reduce((t, [p, q]) => t + p * q, 0);
    return [{ id: r.id, name: r.name, quality: r.quality, icon: r.icon, dip: true, units, cost, maxPrice: cheap.at(-1)[0], usual, profit: Math.round(units * usual * (1 - cut) - cost) }];
  });
}
