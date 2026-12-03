// Lists Forever's rulesets and auction houses, with how much each house has listed.
//   npm run probe
//
// Forever has one auction house per ruleset and faction, region-wide. The house ids are the
// same under every ruleset, so the API can't say which house is which ruleset: compare a few
// prices with what you see in game. On EU, PvP Horde is house 113 (checked 3 Dec 2026 against
// flask and Mooncloth prices).

import { get, dynamicNs, env } from './blizzard.mjs';

const ns = dynamicNs(env('AH_NAMESPACE', 'forever'));
const rulesets = await get('/data/wow/ruleset/index', ns);
if (!rulesets) {
  console.log(`${ns}: no rulesets. Is AH_NAMESPACE right?`);
  process.exit(1);
}
for (const { id } of rulesets.rulesets) {
  const r = await get(`/data/wow/ruleset/${id}`, ns);
  console.log(`Ruleset ${id}: ${r?.name}`);
}

const first = rulesets.rulesets[0].id;
const houses = await get(`/data/wow/ruleset/${first}/auctions/index`, ns);
console.log('\nAuction houses (listings, then stackable goods):');
for (const h of houses.auctions) {
  const base = `/data/wow/ruleset/${first}/auctions/${h.id}`;
  const [single, stacks] = await Promise.all([get(base, ns), get(`${base}/commodities`, ns)]);
  console.log(`  ${String(h.id).padStart(4)}  ${h.name.padEnd(26)} ${String(single?.auctions?.length || 0).padStart(7)}  ${String(stacks?.auctions?.length || 0).padStart(7)}`);
}
