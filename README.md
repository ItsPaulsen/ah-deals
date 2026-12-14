# AH Deals

What's smart to buy on the PvP Horde EU auction house (WoW Forever), at
[ah.kristianpaulsen.com](https://ah.kristianpaulsen.com). Private: the page asks for a password.

Static site, no build step, no packages. A GitHub Action fetches the auction house from
Blizzard's API every hour, ranks the deals and commits them encrypted with the password.
Vercel serves `site/`, and the page decrypts the deals in the browser.

## What it lists

- **Buy:** items at 85% or less of their usual price, at least 1g each and 20s profit each (no gear, recipes, junk, smelted bars, Waylaid Crates or Craftsman’s Writs), and not while listings have piled up to 1.2x their usual (a flood sets a new, lower price). Usual is the median lowest price over
  the last 14 days. Each row shows how many to buy, up to what price, the cost, and the profit
  after the 5% auction cut if you resell at the usual price. Flips show up after 12 hours of
  history.

- **New recipes:** once a day the full recipe list (one request, Umbral Market) is compared with
  yesterday's. A new recipe's materials used in 5 recipes or fewer are flagged for two weeks;
  one that hasn't risen yet and sells is a small hold buy (20g), sold 50% over its usual (under 1g each is fine here, 20s profit each still). A
  guess, marked so, scored in the call log ("recipe").
- **Paper trading:** every buy shown is "bought" at its price and "sold" the first hour it's at
  its sell-at, or on day 3 at whatever it is then, after the cut (log/paper.json). Skipped and
  unshown dips are traded the same way with 20g each, to check the skipping. Not on the page:
  `npm run learn` lists the results, with when each could be bought and sold.
- **Not a dip when it's everywhere:** no buy, and no "cheap" on Watch, when the item is falling on
  other Forever houses too (20%+ in a day on two of four), or is as cheap against their week there
  (on Watch: when it's flooded here as well). That's the market moving, not a dip. Other houses' prices:
  [Data by Umbral Market](https://umbralmarket.com/forever), read once an hour, never shown.

How fast an item sells isn't in the data, so check slow-moving gear before buying a lot of it.

## Where things are

| | |
|---|---|
| `site/` | The page, served as it is |
| `site/data/deals.enc.json` | The deals, encrypted; written by the hourly run |
| `scripts/fetch.mjs` | The hourly run |
| `scripts/deals.mjs` | The ranking rules |
| `scripts/probe.mjs` | Lists Forever's rulesets and auction houses in the API |
| `.github/workflows/fetch.yml` | Runs the fetch every hour |
| `log/daily/` | The long record: each day's price, units listed and sold per consumable and trade good, kept for good to study (`scripts/daily.mjs`) |

The price history (`data/`) lives in the Actions cache, not in git. If it's ever lost,
flips come back after 12 hourly runs.

## Run locally

Copy `.env.example` to `.env` and fill in the secrets. The settings are already right for
PvP Horde EU: Forever has one auction house per ruleset and faction for the whole region, and
PvP Horde is house 113. `npm run probe` lists the others.

```bash
npm run fetch
```

```bash
npm run serve
```

`npm run sample` writes made-up deals (password `sample`) to work on the page without the
API; `npm run sample -- early` and `-- empty` show the empty states. Don't commit a sample file.

```bash
npm test
```
