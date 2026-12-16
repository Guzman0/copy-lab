// Builds public/data.json for the Copy Lab site.
// Run with:  npm run build-data   (or: node scripts/build-data.js)
// Reads CENTAUR_API_KEY from .env. The key is never printed or saved.

const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const RAW_DIR = path.join(ROOT, "data", "raw");
const OUT = path.join(ROOT, "public", "data.json");
const BASE = "https://api.centaur.io";
const REQUESTED_START = "2025-12-01T00:00:00Z";
const MAX_REQUESTS = 900; // API allows 1000/hour; leave headroom

// Locally the key comes from .env; in GitHub Actions it comes from the CENTAUR_API_KEY secret.
if (!process.env.CENTAUR_API_KEY) {
  try {
    process.loadEnvFile(path.join(ROOT, ".env"));
  } catch {
    /* no .env file: fine if the variable is set another way */
  }
}
const API_KEY = process.env.CENTAUR_API_KEY;
if (!API_KEY) {
  console.error("CENTAUR_API_KEY is not set (add it to .env locally, or as a GitHub Actions secret).");
  process.exit(1);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let requestCount = 0;

async function api(p) {
  for (let attempt = 1; attempt <= 4; attempt++) {
    if (requestCount >= MAX_REQUESTS) {
      throw new Error(`Stopped at ${MAX_REQUESTS} requests to stay under the 1000/hour limit.`);
    }
    requestCount++;
    let res;
    try {
      res = await fetch(BASE + p, {
        headers: { "x-api-key": API_KEY, accept: "application/json" },
        signal: AbortSignal.timeout(30000),
      });
    } catch (e) {
      if (attempt < 4) {
        console.warn(`  network error (${e.cause?.code || e.name}), retrying...`);
        await sleep(2000 * attempt);
        continue;
      }
      throw e;
    }
    if (res.status === 429 || res.status === 503) {
      const wait = Number(res.headers.get("retry-after")) || 10;
      if (wait > 120) throw new Error(`Rate limited: the API says retry in ${wait}s.`);
      console.warn(`  ${res.status}, waiting ${wait}s...`);
      await sleep(wait * 1000);
      continue;
    }
    const body = await res.json().catch(() => null);
    if (!res.ok) {
      const err = new Error(`${res.status} ${p.split("?")[0]}: ${JSON.stringify(body?.error ?? body)}`);
      err.status = res.status;
      throw err;
    }
    return body;
  }
  throw new Error(`Gave up after retries: ${p.split("?")[0]}`);
}

async function pageAll(basePath, label) {
  const rows = [];
  let cursor = null, hasMore = true, pages = 0, firstMeta = null;
  while (hasMore) {
    const sep = basePath.includes("?") ? "&" : "?";
    const body = await api(basePath + (cursor ? `${sep}cursor=${encodeURIComponent(cursor)}` : ""));
    const { results, meta } = body.data;
    if (!firstMeta) firstMeta = meta;
    rows.push(...results);
    pages++;
    hasMore = meta.hasMore;
    cursor = meta.nextCursor;
    if (pages % 10 === 0) console.log(`  ${label}: ${pages} pages, ${rows.length} rows...`);
    if (hasMore && !cursor) break;
  }
  console.log(`  ${label}: ${rows.length} rows in ${pages} pages`);
  return { rows, pages, firstMeta };
}

const r2 = (x) => (x == null || !Number.isFinite(x) ? null : Math.round(x * 100) / 100);
const toSec = (iso) => Math.floor(Date.parse(iso) / 1000);
const median = (a) => {
  const s = [...a].sort((x, y) => x - y);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

async function main() {
  fs.mkdirSync(RAW_DIR, { recursive: true });

  // 1. History, trying to extend back to REQUESTED_START
  console.log(`1/4 Position history (asking for data since ${REQUESTED_START})`);
  let hist, historyNote = "extended request accepted";
  try {
    hist = await pageAll(`/v2/positions?limit=200&startTime=${encodeURIComponent(REQUESTED_START)}`, "history");
  } catch (e) {
    if (e.status === 400 || e.status === 422) {
      console.warn("  API rejected the extended startTime:", e.message);
      console.warn("  Falling back to the default 90-day window.");
      historyNote = "extended request rejected; default 90-day window";
      hist = await pageAll("/v2/positions?limit=200", "history");
    } else throw e;
  }
  const applied = hist.firstMeta?.appliedTimeRange || {};
  console.log(`  API applied range: ${applied.startTime} -> ${applied.endTime}`);
  if (applied.startTime && Date.parse(applied.startTime) > Date.parse(REQUESTED_START) + 86400000) {
    historyNote = `API capped history: asked from ${REQUESTED_START.slice(0, 10)}, got from ${applied.startTime.slice(0, 10)}`;
    console.warn(`  NOTE: ${historyNote}`);
  }

  // de-duplicate by id (safety against page overlap)
  const posById = new Map(hist.rows.map((p) => [p.id, p]));
  const positions = [...posById.values()];

  console.log("2/4 Open positions");
  const open = (await pageAll("/v2/positions/open?limit=200", "open")).rows;
  console.log("3/4 Traders");
  const traders = (await pageAll("/v2/traders?limit=200", "traders")).rows;
  console.log("4/4 Assets");
  const assets = (await pageAll("/v2/assets?limit=200", "assets")).rows;

  fs.writeFileSync(path.join(RAW_DIR, "build_positions.json"), JSON.stringify(positions));
  fs.writeFileSync(path.join(RAW_DIR, "build_open.json"), JSON.stringify(open));
  fs.writeFileSync(path.join(RAW_DIR, "build_traders.json"), JSON.stringify(traders));
  fs.writeFileSync(path.join(RAW_DIR, "build_assets.json"), JSON.stringify(assets));

  // Maps
  const tickerOf = new Map();
  for (const a of assets) {
    const main = a.instruments?.find((i) => i.isMain);
    tickerOf.set(a.id, String(main?.ticker ?? a.symbol ?? `#${a.id}`).toUpperCase());
  }
  const traderById = new Map(traders.map((t) => [t.id, t]));

  // Trades
  const dir = (d) => (d === "short" ? "S" : "L");
  const rd = (p, w) => {
    const x = p.timeBasedPerformances?.[w];
    return x?.status === "ready" ? r2(x.returnPercentage) : null;
  };
  let skippedNoReturn = 0;
  const trades = [];
  for (const p of positions) {
    const r1 = rd(p, "1D"), r7 = rd(p, "7D"), r30 = rd(p, "30D");
    if (r1 == null && r7 == null && r30 == null) { skippedNoReturn++; continue; }
    trades.push([toSec(p.openAt), p.traderId, tickerOf.get(p.assetId) ?? `#${p.assetId}`, dir(p.direction), r1, r7, r30]);
  }
  trades.sort((a, b) => a[0] - b[0]);

  const openRows = open
    .map((p) => [toSec(p.openAt), p.traderId, tickerOf.get(p.assetId) ?? `#${p.assetId}`, dir(p.direction), r2(p.currentReturnPercentage)])
    .sort((a, b) => a[0] - b[0]);

  // Traders actually referenced
  const usedIds = new Set([...trades.map((t) => t[1]), ...openRows.map((t) => t[1])]);
  const traderOut = {};
  for (const id of usedIds) {
    const t = traderById.get(id);
    const platform = t?.source?.platform ?? null;
    traderOut[id] = {
      name: t?.name ?? `Trader ${id}`,
      handle: platform === "X" ? t?.source?.handle ?? null : null,
      platform,
    };
  }

  // BTC daily series (median openPrice per UTC day of BTC positions on the main instrument)
  const btcAsset = assets.find((a) => tickerOf.get(a.id) === "BTC" && a.resolvedAssetClass === "crypto");
  const btcMain = btcAsset?.instruments?.find((i) => i.isMain)?.id;
  const okQuote = new Set(["USDT", "USD", "USDC"]);
  const byDay = new Map();
  for (const p of positions) {
    // instrument id is null on many BTC calls; accept null or the main instrument (not ETFs like IBIT)
    if (!btcAsset || p.assetId !== btcAsset.id) continue;
    if (p.openPriceInstrumentId != null && p.openPriceInstrumentId !== btcMain) continue;
    if (!(p.openPrice > 0) || !okQuote.has(p.quoteSymbol)) continue;
    const d = Math.floor(toSec(p.openAt) / 86400);
    if (!byDay.has(d)) byDay.set(d, []);
    byDay.get(d).push(p.openPrice);
  }
  // today's point from live mark prices
  const generatedAt = new Date().toISOString();
  const today = Math.floor(toSec(generatedAt) / 86400);
  const liveBtc = open.filter((p) => btcAsset && p.assetId === btcAsset.id && p.currentPrice > 0).map((p) => p.currentPrice);
  if (liveBtc.length) byDay.set(today, liveBtc);
  const btc = [...byDay.entries()].sort((a, b) => a[0] - b[0]).map(([d, prices]) => [d, r2(median(prices))]);

  const opens = positions.map((p) => p.openAt).sort();
  const out = {
    generatedAt,
    schema: {
      trades: "[openAt unix seconds, traderId, ticker, direction L|S, ret1D %, ret7D %, ret30D %] (returns trader-side, null if not ready)",
      open: "[openAt unix seconds, traderId, ticker, direction L|S, currentReturn % trader-side]",
      btc: "[UTC day number (unix seconds / 86400), median BTC price]",
    },
    dataRange: {
      start: opens[0],
      end: opens[opens.length - 1],
      requestedStart: REQUESTED_START,
      appliedStart: applied.startTime ?? null,
      note: historyNote,
    },
    counts: {
      positions: positions.length,
      trades: trades.length,
      skippedNoReturn,
      open: openRows.length,
      traders: Object.keys(traderOut).length,
      btcDays: btc.length,
    },
    traders: traderOut,
    trades,
    open: openRows,
    btc,
  };
  fs.writeFileSync(OUT, JSON.stringify(out));

  console.log("\nWrote public/data.json");
  console.log(`  size: ${(fs.statSync(OUT).size / 1024).toFixed(0)} KB`);
  console.log(`  data range: ${out.dataRange.start} -> ${out.dataRange.end} (${historyNote})`);
  console.log(`  counts: ${JSON.stringify(out.counts)}`);
  console.log(`  API requests this run: ${requestCount}`);
}

main().catch((e) => {
  console.error("FAILED:", e.message);
  if (e.cause) console.error("  cause:", e.cause.code || "", e.cause.message || e.cause);
  process.exit(1);
});
