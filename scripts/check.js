// Sanity checks for the backtest engine. Run with:  npm run check
const path = require("node:path");
const assert = require("node:assert");
const E = require(path.join(__dirname, "..", "public", "engine.js"));
const data = require(path.join(__dirname, "..", "public", "data.json"));

const pct = (x, d = 2) => (x == null ? "—" : (x > 0 ? "+" : "") + x.toFixed(d) + "%");
const ci = (c) => (c ? `[${pct(c[0])}, ${pct(c[1])}]` : "—");
const day = (s) => new Date(s * 1000).toISOString().slice(0, 10);
const name = (id) => data.traders[id]?.name ?? id;

// ---------- 1. unit tests on synthetic data ----------
{
  const mk = (trades) => ({ trades, traders: {}, btc: [], dataRange: { start: "2026-01-01T00:00:00Z" }, generatedAt: "2026-03-01T00:00:00Z" });
  const t0 = Date.parse("2026-01-10T12:00:00Z") / 1000;
  // one +10% trade per day for 14 days, 7D hold, no fee, no qualification
  const trades = Array.from({ length: 14 }, (_, i) => [t0 + i * 86400, 1, "X", "L", 10, 10, 10]);
  const r7 = E.runBacktest(mk(trades), { qualify: false, feePct: 0, window: "7D" });
  // each of 7 sleeves is used twice -> 1.1^2 -> +21%
  assert.ok(Math.abs(r7.strategy.total - 21) < 1e-9, "7D non-leveraged total should be +21%, got " + r7.strategy.total);
  const r1 = E.runBacktest(mk(trades), { qualify: false, feePct: 0, window: "1D" });
  assert.ok(Math.abs(r1.strategy.total - (Math.pow(1.1, 14) - 1) * 100) < 1e-6, "1D should compound daily");
  // a single trade at 7D only moves 1/7 of capital
  const one = E.runBacktest(mk([trades[0]]), { qualify: false, feePct: 0, window: "7D" });
  assert.ok(Math.abs(one.strategy.total - 10 / 7) < 1e-9, "single 7D trade should move equity by 10/7 %");
  console.log("Unit tests: non-leveraged equity OK (7D sleeves, 1D compounding, single trade = 1/H)");
}

// ---------- 2. look-ahead check ----------
{
  const rules = E.normRules({});
  const w = E.WINDOWS[rules.window];
  const index = E.getIndex(data, rules.window);
  let mismatches = 0;
  for (let k = 0; k < 2000; k++) {
    const tr = data.trades[(Math.random() * data.trades.length) | 0];
    let n = 0, wins = 0;
    for (const o of data.trades) {
      if (o[1] !== tr[1] || o[w.col] == null) continue;
      if (o[0] + w.sec < tr[0]) { n++; if (o[w.col] > 0) wins++; }
    }
    const rec = E.recordAt(index, tr[1], tr[0]);
    if (rec.n !== n || rec.wins !== wins) mismatches++;
  }
  console.log(`Look-ahead check: 2000 random trades, ${mismatches} mismatches vs brute force`);
  console.log(`Excluded as unknown/aggregate: ${[...E.excludedTraders(data)].map(name).join(", ") || "none"}`);
}

// ---------- 3. headline ----------
const def = E.runBacktest(data, {});
{
  const s = def.strategy, a = def.copyAll;
  console.log(`\n=== HEADLINE (default rules, 7D) ===  period ${day(def.period.start)} -> ${day(def.period.end)}`);
  console.log(`Top traders : ${pct(s.mean)} per trade  CI ${ci(s.ci)}  n=${s.n} (${s.traders} traders)`);
  console.log(`Copy all    : ${pct(a.mean)} per trade  CI ${ci(a.ci)}  n=${a.n}`);
  console.log(`BTC 7D hold : ${pct(def.btc.avgHold)} average over ${def.btc.holdN} start days`);
  for (const h of def.halves) console.log(`  ${h.label.padEnd(11)} top ${pct(h.strategy.mean)} (n=${h.strategy.n})  vs all ${pct(h.copyAll.mean)}  vs BTC 7D ${pct(h.btc.avgHold)}`);
  const c = s.concentration;
  console.log(`Concentration: top 4 traders = ${c.pct.toFixed(0)}% of copied trades (${c.top.map((t) => `${name(t.id)} ${t.pct.toFixed(0)}%`).join(", ")})`);
}

// ---------- 4. skill or luck ----------
{
  const sl = E.skillOrLuck(data, {});
  console.log(`\n=== SKILL OR LUCK (7D, trader-side forward return before fees) ===`);
  for (const [side, rows] of [["Longs", sl.longs], ["Shorts", sl.shorts]]) {
    console.log(side);
    for (const b of rows) console.log(`  ${b.label.padEnd(7)} n=${String(b.n).padStart(4)}  mean=${pct(b.mean)}  CI=${ci(b.ci)}${b.n < 30 ? "  (n<30)" : ""}`);
  }
  console.log("Sentence:", sl.sentence);
}

// ---------- 5. leaderboard ----------
{
  console.log(`\n=== LEADERBOARD (non-leveraged, 7D hold, 0.10% fee) ===`);
  console.log("Strategy".padEnd(26) + "Total".padStart(9) + "MaxDD".padStart(8) + "n".padStart(7) + "  Avg/trade [95% CI]".padEnd(34) + "2nd half");
  for (const r of E.leaderboard(data)) {
    console.log(
      r.name.padEnd(26) + pct(r.total, 1).padStart(9) + ("-" + (r.maxDD ?? 0).toFixed(1) + "%").padStart(8) + String(r.n ?? "—").padStart(7) +
        `  ${pct(r.mean)} ${r.isBtc ? "(avg 7D hold)" : ci(r.ci)}`.padEnd(34) + pct(r.secondHalf, 1)
    );
  }
}

// ---------- 6. direction splits ----------
{
  console.log(`\n=== BY DIRECTION (side we take) ===`);
  const runs = [["Default", {}], ...Object.values(E.PRESETS).map((p) => [p.name, p.rules])];
  for (const [label, rules] of runs) {
    const r = E.runBacktest(data, rules);
    const d = r.directions.strategy;
    const f = (s) => `${pct(s.mean)} n=${s.n} total ${pct(s.total, 1)}`;
    console.log(`${label.padEnd(24)} all: ${f(r.strategy)} | long: ${f(d.long)} | short: ${f(d.short)}`);
  }
  const r30 = E.runBacktest(data, { window: "30D" });
  console.log(`\n30D default strategy n = ${r30.strategy.n} (UI disables 30D below 100)`);
  const capped = E.runBacktest(data, { maxSharePct: 10 });
  console.log(`Max share 10%: n=${capped.strategy.n} (dropped ${capped.capped}), mean ${pct(capped.strategy.mean)} CI ${ci(capped.strategy.ci)}, top4 ${capped.strategy.concentration.pct.toFixed(0)}%`);
  const inc = E.runBacktest(data, { includeUnknown: true });
  console.log(`Include unknown traders: n=${inc.strategy.n}, mean ${pct(inc.strategy.mean)}`);
}
