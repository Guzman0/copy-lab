# Copy Lab

[![Build and deploy](https://github.com/Guzman0/copy-lab/actions/workflows/deploy.yml/badge.svg)](https://github.com/Guzman0/copy-lab/actions/workflows/deploy.yml) · Built for the **Centaur Builder Challenge** on the [Centaur API](https://centaur.io)

**Would copying the best verified traders on Centaur actually have made money?**
Copy Lab replays every call tracked by Centaur, copies only the traders who had a good record *at that moment*, and checks the result against copying everyone and simply holding BTC.

**Live site:** https://guzman0.github.io/copy-lab/ (rebuilt from the Centaur API every 30 minutes) · [Try it](https://guzman0.github.io/copy-lab/#try) · [Live now](https://guzman0.github.io/copy-lab/#live) · [How it works](https://guzman0.github.io/copy-lab/#how)

**Demo video:** _link coming with the submission post on X_

## What we found (snapshot, 16 Dec 2026; the live site has today's numbers)
- **A high win rate did not predict the next trade.** Over the next 7 days, traders with a 60%+ win rate did better than traders under 40% on longs (−2.56% vs −3.95%) but *worse* on shorts (+4.11% vs +5.10%). The pattern flips by side, so past win rate looks like market timing, not skill.
- **Copying top traders (55%+ win rate, 7-day hold, 0.10% fee) averaged a small loss:** −0.78% per trade (95% CI −1.57% to +0.02%, so only just short of clearly negative; n = 751), vs −1.92% copying everyone and −5.05% for a 7-day BTC hold over the same period. It beat copy-all in both halves, but about 55% of that gap comes from shorting more often (31% vs 22% shorts) while BTC fell ~43%.
- **"Fade the crowd" (+2.42% per trade) is mostly a short bet in a falling market:** its long side lost 5.20% per trade.

![Results: the headline and the three answers](docs/results-hero.png)

| Did they beat the market? Did they beat luck? | Try your own rules | Live now |
|---|---|---|
| ![Answer cards](docs/results-cards.png) | ![Rule builder and $1,000 result](docs/try.png) | ![Open positions from qualifying traders](docs/live.png) |

> Paper-only analysis of past calls. **Not financial advice.**

---

## How it works

1. **Pick rules:** minimum win rate, minimum scored trades, hold window (1D/7D), direction, assets, fee, optional max share per trader.
2. **Point-in-time qualification:** for each trade opened at time T, the trader's win rate is computed only from their trades whose hold window had *finished* before T. No look-ahead.
3. **Copy, equal size:** every trade by a qualifying trader is copied and held for the window, minus the fee. "Fade" mode takes the opposite side.
4. **Score honestly:**
   - average net return per trade, with a 95% bootstrap confidence interval (1,000 resamples)
   - a non-leveraged equity index: H-day hold → H sleeves of 1/H capital each
   - max drawdown
   - out-of-sample halves
   - long/short split
5. **Skill or luck?** Candidate trades are grouped by the trader's win rate at the time (<40, 40–50, 50–60, 60%+), separately for longs and shorts. If past win rate meant skill, returns would rise with it on *both* sides.
6. **Live now:** the open positions of traders who qualify today under your rules, with links to their X profiles where they have one.

## Why Centaur data is essential

- **Verified, timestamped calls.** Every position has an exact `openAt` and an entry price quoted at that minute, captured from the trader's public posts (X / Telegram). Traders don't report their own results, so nobody can go back and edit history.
- **Fixed-window returns that are already trader-side.** Centaur scores each call at 1, 7 and 30 days, and for shorts a positive return means the short made money. We checked this against price moves: 206 of 210 short trades matched, and the 4 that didn't came from our rough price estimate, not the API. Open positions matched 257 out of 257.
- **Identity mapping.** `/v2/traders` links each trader ID to its source handle, and `/v2/assets` links each asset ID to a ticker, so results can be traced back to real public accounts.

Without this, you would have to scrape posts, parse calls and price them yourself, and you'd end up with exactly the self-reported, survivorship-heavy numbers this project is trying to avoid.

## Data lineage

```
Centaur API v2                     scripts/build-data.js            public/data.json           browser
─────────────────                  ─────────────────────            ────────────────           ───────────────
GET /v2/positions  (history)  ─┐                                    generatedAt, dataRange     engine.js  (backtest,
GET /v2/positions/open        ─┼─► page through all (cursor), ───►  traders {id: name,     ──► skill-or-luck, live,
GET /v2/traders               ─┤   map ids → handle / ticker,       handle, platform}          leaderboard)
GET /v2/assets                ─┘   round to 2dp, BTC daily median   trades, open, btc          app.js     (UI, charts)
```

- The raw API responses are kept in `data/raw/`, which is gitignored.
- `data.json` is about 340 KB, and its schema is written inside the file itself.
- `public/summary.js` turns the engine's results into the headline and leaderboard text. On every deploy, `scripts/bake-static.js` writes that text into `index.html`, so the page shows real numbers even without JavaScript.
- The GitHub Actions workflow (`.github/workflows/deploy.yml`) runs build-data → check → bake → deploy every 30 minutes. If the API call fails, the run fails loudly and the last deployed site stays up.
- `scripts/check.js` checks the engine: unit tests for the equity method, a brute-force look-ahead test, and every headline number.

## Run locally (under 10 minutes)

You need **Node.js 21 or newer**. There are no npm packages to install.

```bash
# 1. put your key in a .env file in the project root (never committed)
echo CENTAUR_API_KEY=your_key_here > .env

# 2. build the data (≈55 API requests; limit is 1000/hour)
npm run build-data

# 3. sanity checks + headline numbers in the terminal
npm run check

# 4. preview at http://localhost:8080
npm start
```

## Method & limits

**Why this isn't overfit**
- **Point-in-time rule:** a trader only qualifies on trades whose window had already finished, and a brute-force test confirms it.
- **Out-of-sample halves:** every result is shown separately for each half of the period.
- **Confidence intervals:** every average comes with a 95% range. Caveat: the bootstrap resamples individual trades; trades by the same trader or on the same days move together, so the true range is probably somewhat wider. A trader-clustered bootstrap is the next improvement.
- **Sample-size limits:** no curve or verdict below 30 trades, and the 30-day hold stays off until there's enough data.
- **Pre-registered defaults:** 55% win rate, 10 trades, 7-day hold, 0.10% fee were fixed before looking at results, and the headline only uses them. Rules you change on the site are exploratory.

**Known limits**
- **One falling market:** about 90 days of data (the API's limit), most of it while BTC fell sharply.
- **No exit prices:** Centaur doesn't publish exits, so every trade is held for a fixed window.
- **Costs:** a flat 0.10% fee per trade, with no slippage, copy delay or funding costs.
- **BTC price is estimated** from the median entry price of BTC calls each day, not an exchange feed.
- **Coverage:** the exact trader count and date range are shown on the site's Method tab and in `data.json`.
- **Survivorship:** only traders Centaur tracks today are included.
- **Trader concentration:** a few prolific traders can dominate the results. The top-4 share is shown, and you can cap it.
- **Excluded channel:** "UNKNOWN TRADER" (an aggregate or unknown channel) is left out of qualification by default.

## License

MIT, see [LICENSE](LICENSE).

## Not financial advice

Copy Lab is an educational, paper-only analysis of past public calls. Past results, real or simulated, don't predict future returns. Don't trade on this.
