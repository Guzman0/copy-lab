// Phase 1 data probe for Copy Lab.
// Run with:  node scripts/probe.js
// Reads CENTAUR_API_KEY from .env (never printed), calls the Centaur v2 API,
// prints a summary and saves raw responses to data/raw/.

const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const RAW_DIR = path.join(ROOT, "data", "raw");
const BASE = "https://api.centaur.io";
const MAX_PAGES = 300; // safety cap: rate limit is 1000 requests/hour

// ---------- setup ----------
try {
  process.loadEnvFile(path.join(ROOT, ".env"));
} catch {
  console.error("Could not read .env in the project root.");
  process.exit(1);
}
const API_KEY = process.env.CENTAUR_API_KEY;
if (!API_KEY) {
  console.error("CENTAUR_API_KEY is missing from .env.");
  process.exit(1);
}
fs.mkdirSync(RAW_DIR, { recursive: true });

let requestCount = 0;

async function api(pathAndQuery) {
  for (let attempt = 1; attempt <= 3; attempt++) {
    requestCount++;
    const res = await fetch(BASE + pathAndQuery, {
      headers: { "x-api-key": API_KEY, accept: "application/json" },
    });
    if (res.status === 429 || res.status === 503) {
      const wait = Number(res.headers.get("retry-after")) || 5;
      console.warn(`  ${res.status} on ${pathAndQuery}, waiting ${wait}s...`);
      await new Promise((r) => setTimeout(r, wait * 1000));
      continue;
    }
    const body = await res.json().catch(() => null);
    if (!res.ok) {
      // Print status and error body only (never request headers).
      throw new Error(`${res.status} ${pathAndQuery}: ${JSON.stringify(body)}`);
    }
    return body;
  }
  throw new Error(`Gave up after retries: ${pathAndQuery}`);
}

function save(name, data) {
  fs.writeFileSync(path.join(RAW_DIR, name), JSON.stringify(data, null, 2));
  console.log(`  saved data/raw/${name}`);
}

function header(t) {
  console.log("\n" + "=".repeat(70) + "\n" + t + "\n" + "=".repeat(70));
}

async function pageAll(basePath, label) {
  const all = [];
  let cursor = null;
  let pages = 0;
  let hasMore = true;
  while (hasMore && pages < MAX_PAGES) {
    const sep = basePath.includes("?") ? "&" : "?";
    const q = cursor ? `${sep}cursor=${encodeURIComponent(cursor)}` : "";
    const body = await api(basePath + q);
    const { results, meta } = body.data;
    all.push(...results);
    pages++;
    hasMore = meta.hasMore;
    cursor = meta.nextCursor;
    if (pages % 10 === 0) console.log(`  ${label}: ${pages} pages, ${all.length} rows...`);
    if (hasMore && !cursor) break;
  }
  return { rows: all, pages, complete: !hasMore };
}

// ---------- main ----------
async function main() {
  // 1. First page of positions
  header("1. GET /v2/positions?limit=200 (first page)");
  const first = await api("/v2/positions?limit=200");
  save("positions_first_page.json", first);
  const fr = first.data.results;
  console.log("results on page:", fr.length);
  console.log("meta.hasMore:", first.data.meta.hasMore);
  console.log("meta:", JSON.stringify(first.data.meta));
  console.log("3 sample positions:");
  for (const p of fr.slice(0, 3)) console.log(JSON.stringify(p, null, 2));

  // 2. Page through all positions
  header("2. Paging through ALL positions");
  const { rows: positions, pages, complete } = await pageAll("/v2/positions?limit=200", "positions");
  save("positions_all.json", positions);
  console.log(`pages fetched: ${pages}${complete ? " (complete)" : ` (STOPPED at cap of ${MAX_PAGES}, data incomplete)`}`);
  console.log("total positions:", positions.length);
  const opens = positions.map((p) => p.openAt).filter(Boolean).sort();
  console.log("earliest openAt:", opens[0]);
  console.log("latest openAt:  ", opens[opens.length - 1]);
  const traderIds = new Set(positions.map((p) => p.traderId));
  const assetIds = new Set(positions.map((p) => p.assetId));
  console.log("unique traderIds:", traderIds.size);
  console.log("unique assetIds: ", assetIds.size);
  const dirCount = {};
  for (const p of positions) dirCount[p.direction] = (dirCount[p.direction] || 0) + 1;
  console.log("by direction:", JSON.stringify(dirCount));
  for (const w of ["1D", "7D", "30D"]) {
    const statuses = {};
    for (const p of positions) {
      const s = p.timeBasedPerformances?.[w]?.status ?? "null";
      statuses[s] = (statuses[s] || 0) + 1;
    }
    console.log(`window ${w}: ready = ${statuses.ready || 0}   all statuses: ${JSON.stringify(statuses)}`);
  }
  const ready1D = positions
    .map((p) => p.timeBasedPerformances?.["1D"]?.returnPercentage)
    .filter((x) => typeof x === "number");
  if (ready1D.length) {
    const absMed = ready1D.map(Math.abs).sort((a, b) => a - b)[Math.floor(ready1D.length / 2)];
    console.log(`1D returnPercentage: min ${Math.min(...ready1D)}, max ${Math.max(...ready1D)}, median |x| ${absMed}`);
    console.log("  (helps tell if values are percent like 2.5 or fractions like 0.025)");
  }

  // 3. Open positions
  header("3. GET /v2/positions/open (all pages)");
  const { rows: openPos, complete: openComplete } = await pageAll("/v2/positions/open?limit=200", "open");
  save("positions_open.json", openPos);
  console.log("open positions:", openPos.length, openComplete ? "(complete)" : "(capped)");
  for (const p of openPos.slice(0, 2)) console.log(JSON.stringify(p, null, 2));

  // 4. Trader identities
  header("4. GET /v2/traders (trader identities, all pages)");
  const { rows: traders } = await pageAll("/v2/traders?limit=200", "traders");
  save("traders.json", traders);
  console.log("traders:", traders.length);
  for (const t of traders.slice(0, 2)) console.log(JSON.stringify(t, null, 2));
  const traderMap = new Map(traders.map((t) => [t.id, t]));
  const platforms = {};
  for (const t of traders) {
    const k = t.source?.platform ?? "none";
    platforms[k] = (platforms[k] || 0) + 1;
  }
  console.log("by source platform:", JSON.stringify(platforms));
  const posTradersCovered = [...traderIds].filter((id) => traderMap.has(id)).length;
  const posTradersWithX = [...traderIds].filter(
    (id) => traderMap.get(id)?.source?.platform === "X" && traderMap.get(id)?.source?.handle
  ).length;
  console.log(`position traderIds found in directory: ${posTradersCovered}/${traderIds.size}; with an X handle: ${posTradersWithX}`);

  // 5. Assets
  header("5. GET /v2/assets (all pages)");
  const { rows: assets } = await pageAll("/v2/assets?limit=200", "assets");
  save("assets.json", assets);
  console.log("assets:", assets.length);
  for (const a of assets.slice(0, 2)) console.log(JSON.stringify(a, null, 2));
  const assetMap = new Map(assets.map((a) => [a.id, a]));
  const posAssetsCovered = [...assetIds].filter((id) => assetMap.has(id)).length;
  console.log(`position assetIds found in asset list: ${posAssetsCovered}/${assetIds.size}`);
  const tickerOf = (id) => {
    const a = assetMap.get(id);
    return a?.instruments?.find((i) => i.isMain)?.ticker ?? a?.symbol ?? `asset#${id}`;
  };

  // 6. Short-position sign check
  header("6. SHORT sign check: is returnPercentage trader-side or raw price change?");
  const findings = { historyTest: null, openTest: null };

  // 6a. History: use openPrice of other positions on the same instrument,
  //     opened ~24h later, as a proxy for the price 1 day later.
  const byInstrument = new Map();
  for (const p of positions) {
    if (p.openPrice == null || p.openPriceInstrumentId == null) continue;
    if (!byInstrument.has(p.openPriceInstrumentId)) byInstrument.set(p.openPriceInstrumentId, []);
    byInstrument.get(p.openPriceInstrumentId).push(p);
  }
  for (const list of byInstrument.values()) list.sort((a, b) => Date.parse(a.openAt) - Date.parse(b.openAt));
  const TOL = 3 * 3600 * 1000; // accept a proxy price within 3h of open+24h

  function priceNear(instrumentId, t) {
    const list = byInstrument.get(instrumentId) || [];
    let best = null;
    for (const q of list) {
      const d = Math.abs(Date.parse(q.openAt) - t);
      if (d <= TOL && (!best || d < best.d)) best = { d, price: q.openPrice, at: q.openAt };
    }
    return best;
  }

  const tally = { short: { agreeTrader: 0, agreeRaw: 0, n: 0 }, long: { agreeTrader: 0, agreeRaw: 0, n: 0 } };
  const examples = [];
  for (const p of positions) {
    const perf = p.timeBasedPerformances?.["1D"];
    if (perf?.status !== "ready" || p.openPrice == null || !p.openPrice) continue;
    const later = priceNear(p.openPriceInstrumentId, Date.parse(p.openAt) + 24 * 3600 * 1000);
    if (!later) continue;
    const rawChange = (later.price - p.openPrice) / p.openPrice;
    if (Math.abs(rawChange) < 0.01) continue; // ignore tiny moves where noise dominates
    const r = perf.returnPercentage;
    if (r === 0) continue;
    const traderSide = p.direction === "short" ? -rawChange : rawChange;
    const t = tally[p.direction];
    t.n++;
    if (Math.sign(r) === Math.sign(traderSide)) t.agreeTrader++;
    if (Math.sign(r) === Math.sign(rawChange)) t.agreeRaw++;
    if (p.direction === "short" && examples.length < 8) {
      examples.push({
        id: p.id, asset: tickerOf(p.assetId), openAt: p.openAt, openPrice: p.openPrice,
        priceAbout1DLater: later.price, rawPriceChangePct: +(rawChange * 100).toFixed(2),
        returnPercentage1D: r,
      });
    }
  }
  console.log("Method: price ~1 day later = openPrice of another position on the same instrument opened within 3h of open+24h.");
  console.log("Only moves >1% counted. Longs are a control group (both readings should agree for them).");
  console.log("short:", JSON.stringify(tally.short));
  console.log("long: ", JSON.stringify(tally.long));
  console.log("short examples:");
  console.table(examples);
  findings.historyTest = { tally, examples };

  // 6b. Open positions: compare currentReturnPercentage with prices directly.
  const openShorts = openPos.filter(
    (p) => p.direction === "short" && p.openPrice && p.currentPrice != null && p.currentReturnPercentage != null
  );
  let oAgreeTrader = 0, oAgreeRaw = 0, oN = 0;
  const oEx = [];
  for (const p of openShorts) {
    const raw = (p.currentPrice - p.openPrice) / p.openPrice;
    if (Math.abs(raw) < 0.005 || p.currentReturnPercentage === 0) continue;
    oN++;
    if (Math.sign(p.currentReturnPercentage) === Math.sign(-raw)) oAgreeTrader++;
    if (Math.sign(p.currentReturnPercentage) === Math.sign(raw)) oAgreeRaw++;
    if (oEx.length < 6) oEx.push({
      id: p.id, asset: tickerOf(p.assetId), openPrice: p.openPrice, currentPrice: p.currentPrice,
      rawPriceChangePct: +(raw * 100).toFixed(2), currentReturnPercentage: p.currentReturnPercentage,
    });
  }
  console.log(`\nOpen shorts checked: ${oN}; sign matches trader-side: ${oAgreeTrader}; matches raw price change: ${oAgreeRaw}`);
  console.table(oEx);
  findings.openTest = { n: oN, agreeTrader: oAgreeTrader, agreeRaw: oAgreeRaw, examples: oEx };
  save("short_sign_check.json", findings);

  header("Done");
  console.log(`API requests made this run: ${requestCount}`);
}

main().catch((e) => {
  console.error("FAILED:", e.message);
  if (e.cause) console.error("  cause:", e.cause.code || "", e.cause.message || e.cause);
  if (e.cause?.code === "UND_ERR_CONNECT_TIMEOUT")
    console.error("  -> Could not reach api.centaur.io at all (network/firewall/VPN), not an API key problem.");
  process.exit(1);
});
