// Copy Lab backtest engine. Runs in the browser (window.CopyLab) and in Node (require).
// Honest-by-construction rules:
//  - Point-in-time: a trader qualifies for a trade opened at T using only their trades
//    whose hold window had fully finished before T (openAt + window < T).
//  - Returns are Centaur's trader-side fixed-window returns (%), minus a flat fee per trade.
//  - Equity is non-leveraged: with hold H days, capital is split into H sleeves; each day's
//    new trades get one sleeve (1/H of capital), equal-weighted, and it is returned H days later.
(function (root) {
  "use strict";

  const DAY = 86400;
  const WINDOWS = {
    "1D": { col: 4, sec: DAY, days: 1 },
    "7D": { col: 5, sec: 7 * DAY, days: 7 },
    "30D": { col: 6, sec: 30 * DAY, days: 30 },
  };
  const MAJORS = ["BTC", "ETH", "SOL"];
  const MIN_N = 30; // below this we don't draw curves or draw conclusions
  const BOOTSTRAP_RESAMPLES = 1000;
  const CAP_MIN_DENOM = 20; // max-share cap uses max(copied so far, 20) as the denominator
  const UNKNOWN_RE = /\bunknown\b|\baggregat|\banonymous\b|\bvarious\b|\bcompilation\b/i;
  const SKILL_BUCKETS = [
    { label: "<40%", lo: -Infinity, hi: 40 },
    { label: "40–50%", lo: 40, hi: 50 },
    { label: "50–60%", lo: 50, hi: 60 },
    { label: "60%+", lo: 60, hi: Infinity },
  ];

  const DEFAULT_RULES = {
    mode: "copy", // "copy" winners, or "fade" losers (take the opposite side)
    qualify: true, // false = copy every trade (the "Copy ALL" line)
    window: "7D",
    minWinRate: 55, // copy mode: qualify at or above this win rate (%)
    fadeBelow: 40, // fade mode: qualify below this win rate (%)
    minTrades: 10, // minimum scored trades before T
    direction: "all", // all | long | short  (the side WE take)
    assets: "all", // all | majors | custom
    customTickers: [],
    feePct: 0.1, // round-trip fee per trade, in %
    includeUnknown: false, // include "unknown"/aggregate channels in qualification
    maxSharePct: 0, // 0 = off; else cap any trader's share of copied trades (point-in-time)
  };

  const PRESETS = {
    majors: {
      name: "Proven majors",
      desc: "Traders with 60%+ win rate, copying only BTC, ETH and SOL calls.",
      rules: { mode: "copy", minWinRate: 60, assets: "majors" },
    },
    specialists: {
      name: "High-volume specialists",
      desc: "55%+ win rate, but only traders with 30+ scored trades.",
      rules: { mode: "copy", minTrades: 30 },
    },
    fade: {
      name: "Fade the crowd",
      desc: "Take the opposite side of traders whose win rate is below 40%.",
      warning: "Mostly a short bet in a falling market — not trader skill.",
      rules: { mode: "fade", fadeBelow: 40 },
    },
  };

  function normRules(r) {
    const out = Object.assign({}, DEFAULT_RULES, r || {});
    if (!WINDOWS[out.window]) out.window = "7D";
    out.qualify = out.qualify !== false;
    out.minTrades = Math.max(1, Math.floor(Number(out.minTrades) || 1));
    out.minWinRate = Number(out.minWinRate);
    out.fadeBelow = Number(out.fadeBelow);
    out.feePct = Math.max(0, Number(out.feePct) || 0);
    out.maxSharePct = Math.min(100, Math.max(0, Number(out.maxSharePct) || 0));
    out.includeUnknown = !!out.includeUnknown;
    out.customTickers = (out.customTickers || []).map((x) => String(x).trim().toUpperCase()).filter(Boolean);
    return out;
  }

  // ---------- caches ----------
  const cache = typeof WeakMap !== "undefined" ? new WeakMap() : null;
  function dataCache(data) {
    let c = cache && cache.get(data);
    if (!c) {
      c = {};
      if (cache) cache.set(data, c);
    }
    return c;
  }

  // Traders whose name looks like an unknown/aggregate channel.
  function excludedTraders(data) {
    const c = dataCache(data);
    if (!c.excluded) {
      c.excluded = new Set();
      for (const [id, t] of Object.entries(data.traders || {})) if (UNKNOWN_RE.test(t.name || "")) c.excluded.add(Number(id));
    }
    return c.excluded;
  }

  // Per-trader track record index: sorted maturity times + prefix win counts.
  function buildIndex(data, window) {
    const w = WINDOWS[window];
    const by = new Map();
    for (const tr of data.trades) {
      const r = tr[w.col];
      if (r == null) continue;
      let a = by.get(tr[1]);
      if (!a) by.set(tr[1], (a = []));
      a.push([tr[0] + w.sec, r > 0 ? 1 : 0]); // matures at openAt + window; win = return > 0
    }
    const out = new Map();
    for (const [id, a] of by) {
      a.sort((x, y) => x[0] - y[0]);
      const m = new Float64Array(a.length);
      const pw = new Int32Array(a.length + 1);
      for (let i = 0; i < a.length; i++) {
        m[i] = a[i][0];
        pw[i + 1] = pw[i] + a[i][1];
      }
      out.set(id, { m, pw });
    }
    return out;
  }
  function getIndex(data, window) {
    const c = dataCache(data);
    c.index = c.index || {};
    if (!c.index[window]) c.index[window] = buildIndex(data, window);
    return c.index[window];
  }

  // Trader's record using only trades that matured strictly before T.
  function recordAt(index, traderId, T) {
    const rec = index.get(traderId);
    if (!rec) return { n: 0, wins: 0 };
    let lo = 0, hi = rec.m.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (rec.m[mid] < T) lo = mid + 1;
      else hi = mid;
    }
    return { n: lo, wins: rec.pw[lo] };
  }

  function qualifies(rec, rules) {
    if (rec.n < rules.minTrades) return false;
    const wr = (100 * rec.wins) / rec.n;
    return rules.mode === "fade" ? wr < rules.fadeBelow : wr >= rules.minWinRate;
  }

  function assetFilter(rules) {
    if (rules.assets === "majors") {
      const s = new Set(MAJORS);
      return (t) => s.has(t);
    }
    if (rules.assets === "custom") {
      const s = new Set(rules.customTickers);
      return (t) => s.has(t);
    }
    return () => true;
  }

  const flip = (d) => (d === "L" ? "S" : "L");
  const sideOk = (side, rules) => rules.direction === "all" || (rules.direction === "long" ? side === "L" : side === "S");

  // ---------- stats ----------
  function mulberry32(a) {
    return function () {
      a |= 0;
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function bootstrapCI(arr, seed) {
    const n = arr.length;
    if (n < 2) return null;
    const rng = mulberry32(seed);
    const B = BOOTSTRAP_RESAMPLES;
    const means = new Float64Array(B);
    for (let b = 0; b < B; b++) {
      let s = 0;
      for (let i = 0; i < n; i++) s += arr[(rng() * n) | 0];
      means[b] = s / n;
    }
    means.sort();
    return [means[Math.floor(0.025 * B)], means[Math.ceil(0.975 * B) - 1]];
  }

  function meanCI(values, seed, withCI = true) {
    const n = values.length;
    if (!n) return { n: 0, mean: null, ci: null };
    let s = 0;
    for (const v of values) s += v;
    return { n, mean: s / n, ci: withCI ? bootstrapCI(Float64Array.from(values), seed) : null };
  }

  // Non-leveraged equity: H sleeves of 1/H capital. On day d the sleeve (d - firstDay) mod H
  // receives back its cohort from day d-H (if any), then funds day d's new trades (if any).
  // A sleeve with no trades that day stays in cash. Cohorts are carried at cost until they finish.
  function equityCurve(items, H) {
    if (!items.length) return { daily: [], total: null, maxDD: null };
    const byDay = new Map();
    for (const x of items) {
      const d = Math.floor(x.t / DAY);
      const e = byDay.get(d);
      if (e) { e.s += x.net; e.c++; } else byDay.set(d, { s: x.net, c: 1 });
    }
    const days = [...byDay.keys()].sort((a, b) => a - b);
    const first = days[0], last = days[days.length - 1] + H;
    const sleeves = new Float64Array(H).fill(1 / H);
    const pending = new Array(H).fill(null);
    const daily = [];
    let peak = 1, maxDD = 0, eq = 1;
    for (let d = first; d <= last; d++) {
      const s = (d - first) % H;
      if (pending[s] != null) {
        sleeves[s] *= Math.max(0, 1 + pending[s] / 100);
        pending[s] = null;
      }
      const e = byDay.get(d);
      if (e) pending[s] = e.s / e.c;
      eq = 0;
      for (let i = 0; i < H; i++) eq += sleeves[i];
      if (eq > peak) peak = eq;
      if (peak > 0) maxDD = Math.max(maxDD, (peak - eq) / peak);
      daily.push([d, eq]);
    }
    return { daily, total: 100 * (eq - 1), maxDD: 100 * maxDD };
  }

  function topShare(items, k = 4) {
    const cnt = new Map();
    for (const x of items) cnt.set(x.trader, (cnt.get(x.trader) || 0) + 1);
    const sorted = [...cnt].sort((a, b) => b[1] - a[1]);
    const top = sorted.slice(0, k);
    const sum = top.reduce((s, [, c]) => s + c, 0);
    return { pct: items.length ? (100 * sum) / items.length : null, top: top.map(([id, c]) => ({ id, pct: (100 * c) / items.length })) };
  }

  function summarize(items, seed, H, withCI = true) {
    const n = items.length;
    const eqc = equityCurve(items, H);
    if (!n) return { n: 0, winRate: null, mean: null, ci: null, total: null, maxDD: null, daily: [], traders: 0, concentration: topShare([]) };
    let wins = 0;
    const traders = new Set();
    for (const x of items) {
      if (x.net > 0) wins++;
      traders.add(x.trader);
    }
    const mc = meanCI(items.map((x) => x.net), seed, withCI);
    return {
      n,
      winRate: (100 * wins) / n,
      mean: mc.mean,
      ci: mc.ci,
      total: eqc.total,
      maxDD: eqc.maxDD,
      daily: eqc.daily,
      traders: traders.size,
      concentration: topShare(items),
    };
  }

  function selectTrades(data, rules) {
    const w = WINDOWS[rules.window];
    const index = getIndex(data, rules.window);
    const okAsset = assetFilter(rules);
    const excl = rules.includeUnknown ? null : excludedTraders(data);
    const sign = rules.mode === "fade" ? -1 : 1;
    const cap = rules.maxSharePct / 100;
    const counts = new Map();
    let copied = 0, capped = 0;
    const all = [], strat = [];
    for (const tr of data.trades) {
      const r = tr[w.col];
      if (r == null) continue;
      if (!okAsset(tr[2])) continue;
      const side = sign === 1 ? tr[3] : flip(tr[3]);
      if (!sideOk(side, rules)) continue;
      const item = { t: tr[0], net: sign * r - rules.feePct, trader: tr[1], side };
      all.push(item);
      let q;
      if (!rules.qualify) q = true;
      else q = !(excl && excl.has(tr[1])) && qualifies(recordAt(index, tr[1], tr[0]), rules);
      if (q && cap > 0) {
        const c = counts.get(tr[1]) || 0;
        if (c + 1 > cap * Math.max(copied + 1, CAP_MIN_DENOM)) { q = false; capped++; }
      }
      if (q) {
        strat.push(item);
        counts.set(tr[1], (counts.get(tr[1]) || 0) + 1);
        copied++;
      }
    }
    return { all, strat, capped };
  }

  // BTC price per day, forward-filled.
  function btcPrices(data, startDay, endDay) {
    const map = new Map(data.btc || []);
    let last = null;
    for (const [d, p] of data.btc || []) if (d <= startDay) last = p;
    const out = [];
    for (let d = startDay; d <= endDay; d++) {
      if (map.has(d)) last = map.get(d);
      out.push(last);
    }
    return out;
  }

  function btcBench(data, startDay, endDay, H) {
    const prices = btcPrices(data, startDay, endDay);
    let base = null, peak = 0, maxDD = 0;
    const curve = prices.map((p) => {
      if (p == null) return null;
      if (base == null) base = p;
      const eq = p / base;
      if (eq > peak) peak = eq;
      maxDD = Math.max(maxDD, (peak - eq) / peak);
      return eq;
    });
    const lastEq = curve.filter((x) => x != null).pop();
    // average H-day buy-and-hold return for entries from startDay to endDay - H
    const holds = [];
    for (let i = 0; i + H < prices.length; i++) if (prices[i] && prices[i + H]) holds.push(100 * (prices[i + H] / prices[i] - 1));
    const hold = meanCI(holds, 0, false);
    return { total: lastEq == null ? null : 100 * (lastEq - 1), maxDD: base == null ? null : 100 * maxDD, curve, avgHold: hold.mean, holdN: hold.n };
  }

  function alignCurve(daily, startDay, endDay) {
    const map = new Map(daily);
    const out = [];
    let eq = 1;
    for (let d = startDay; d <= endDay; d++) {
      if (map.has(d)) eq = map.get(d);
      out.push(eq);
    }
    return out;
  }

  function byDirection(items, seed, H, withCI) {
    return {
      long: summarize(items.filter((x) => x.side === "L"), seed + 1, H, withCI),
      short: summarize(items.filter((x) => x.side === "S"), seed + 2, H, withCI),
    };
  }

  // opts.lite: skip CIs on halves and direction splits (for the leaderboard)
  function runBacktest(data, rulesIn, opts = {}) {
    const rules = normRules(rulesIn);
    const H = WINDOWS[rules.window].days;
    const ci2 = !opts.lite;
    const { all, strat, capped } = selectTrades(data, rules);
    // Same period for every line: from the strategy's first copied trade to the last scored entry.
    const dataStart = Date.parse(data.dataRange.start) / 1000;
    const periodStart = strat.length ? strat[0].t : all.length ? all[0].t : dataStart;
    const periodEnd = all.length ? all[all.length - 1].t : periodStart;
    const allInPeriod = all.filter((x) => x.t >= periodStart);
    const mid = (periodStart + periodEnd) / 2;

    const startDay = Math.floor(periodStart / DAY);
    const todayDay = Math.floor(Date.parse(data.generatedAt) / 1000 / DAY);
    const endDay = Math.min(Math.floor(periodEnd / DAY) + H, todayDay);
    const midDay = Math.floor(mid / DAY);

    const strategy = summarize(strat, 11, H);
    const copyAll = summarize(allInPeriod, 22, H);
    const halves = [
      { label: "First half", from: periodStart, to: mid, d0: startDay, d1: midDay + H },
      { label: "Second half", from: mid, to: Infinity, d0: midDay, d1: endDay },
    ].map((h, i) => ({
      label: h.label,
      from: h.from,
      to: Math.min(h.to, periodEnd),
      strategy: summarize(strat.filter((x) => x.t >= h.from && x.t < h.to), 33 + i, H, ci2),
      copyAll: summarize(allInPeriod.filter((x) => x.t >= h.from && x.t < h.to), 44 + i, H, ci2),
      btc: btcBench(data, h.d0, Math.min(h.d1, todayDay), H),
    }));

    const btc = btcBench(data, startDay, endDay, H);
    const labels = [];
    for (let d = startDay; d <= endDay; d++) labels.push(d);

    return {
      rules,
      H,
      benchLabel: !rules.qualify ? "Copy ALL traders" : rules.mode === "fade" ? "Fade ALL traders" : "Copy ALL traders",
      period: { start: periodStart, end: periodEnd, mid },
      strategy,
      copyAll,
      btc,
      halves,
      capped,
      directions: { strategy: byDirection(strat, 55, H, ci2), copyAll: byDirection(allInPeriod, 66, H, ci2) },
      enough: strategy.n >= MIN_N,
      labels,
      series: {
        strategy: alignCurve(strategy.daily, startDay, endDay),
        copyAll: alignCurve(copyAll.daily, startDay, endDay),
        btc: btc.curve,
      },
    };
  }

  // "Skill or luck?": bucket every candidate trade by the trader's point-in-time win rate,
  // separately for longs and shorts, and show the forward return (trader-side, before fees).
  function skillOrLuck(data, rulesIn) {
    const rules = normRules(rulesIn);
    const w = WINDOWS[rules.window];
    const index = getIndex(data, rules.window);
    const okAsset = assetFilter(rules);
    const excl = rules.includeUnknown ? null : excludedTraders(data);
    const vals = { L: SKILL_BUCKETS.map(() => []), S: SKILL_BUCKETS.map(() => []) };
    for (const tr of data.trades) {
      const r = tr[w.col];
      if (r == null || !okAsset(tr[2]) || (excl && excl.has(tr[1]))) continue;
      const rec = recordAt(index, tr[1], tr[0]);
      if (rec.n < rules.minTrades) continue;
      const wr = (100 * rec.wins) / rec.n;
      const b = SKILL_BUCKETS.findIndex((x) => wr >= x.lo && wr < x.hi);
      vals[tr[3]][b].push(r);
    }
    const mk = (side, seedBase) => SKILL_BUCKETS.map((b, i) => ({ label: b.label, ...meanCI(vals[side][i], seedBase + i) }));
    const longs = mk("L", 100), shorts = mk("S", 200);

    // one data-driven sentence
    const f = (x) => (x == null ? "—" : (x > 0 ? "+" : "") + x.toFixed(2) + "%");
    const cmp = (rows) => {
      const lo = rows[0], hi = rows[rows.length - 1];
      if (lo.n < MIN_N || hi.n < MIN_N) return { ok: false, lo, hi };
      const diff = hi.mean - lo.mean;
      const clear = hi.ci && lo.ci ? (diff > 0 ? hi.ci[0] > lo.ci[1] : hi.ci[1] < lo.ci[0]) : false;
      return { ok: true, lo, hi, diff, clear };
    };
    const L = cmp(longs), S = cmp(shorts);
    const part = (name, c) =>
      `${name}: traders with a 60%+ past win rate averaged ${f(c.hi.mean)} (n=${c.hi.n}) vs ${f(c.lo.mean)} for those under 40% (n=${c.lo.n})`;
    // verdict: "yes" (better on both sides, beyond noise), "weak" (better on both, overlapping CIs),
    // "no" (worse on both sides, or the pattern flips by side), "unclear" (too few trades)
    let sentence, verdict, verdictText;
    if (!L.ok || !S.ok) {
      verdict = "unclear";
      verdictText = !L.ok && !S.ok
        ? "Not enough trades in the lowest and highest win-rate groups to judge (needs 30+ in each)."
        : "Only one side has enough trades, so treat this as inconclusive.";
    } else if (L.diff > 0 && S.diff > 0 && L.clear && S.clear) {
      verdict = "yes";
      verdictText = "On both sides, a higher past win rate predicted better returns by more than noise. That looks like real skill.";
    } else if (L.diff > 0 && S.diff > 0) {
      verdict = "weak";
      verdictText = "Higher past win rates did a bit better on both sides, but the 95% ranges overlap, so this is weak evidence of skill.";
    } else if (L.diff < 0 && S.diff < 0) {
      verdict = "no";
      verdictText = "Traders with higher past win rates did worse on both sides, so past win rate didn't predict future returns.";
    } else {
      verdict = "no";
      verdictText = "The pattern flips between longs and shorts, so past win rate looks more like luck or market timing than skill.";
    }
    if (!L.ok && !S.ok) sentence = verdictText;
    else {
      const parts = [L.ok ? part("Longs", L) : "Longs: too few trades to compare", S.ok ? part("shorts", S) : "shorts: too few trades to compare"];
      sentence = `${parts.join("; ")}. ${verdictText}`;
    }
    return {
      window: rules.window, buckets: SKILL_BUCKETS.map((b) => b.label), longs, shorts, sentence, minN: MIN_N,
      verdict, verdictText, compare: { long: L, short: S },
    };
  }

  // Open positions from traders who qualify as of data.generatedAt.
  function liveNow(data, rulesIn) {
    const rules = normRules(rulesIn);
    const index = getIndex(data, rules.window);
    const T = Date.parse(data.generatedAt) / 1000;
    const okAsset = assetFilter(rules);
    const excl = rules.includeUnknown ? null : excludedTraders(data);
    const sign = rules.mode === "fade" ? -1 : 1;
    const ok = (id, rec) => !(excl && excl.has(id)) && qualifies(rec, rules);
    let qualifiedTraders = 0;
    for (const id of index.keys()) if (ok(id, recordAt(index, id, T))) qualifiedTraders++;
    const rows = [];
    for (const [t, traderId, ticker, dir, cur] of data.open) {
      if (!okAsset(ticker)) continue;
      const ourSide = sign === 1 ? dir : flip(dir);
      if (!sideOk(ourSide, rules)) continue;
      const rec = recordAt(index, traderId, T);
      if (!ok(traderId, rec)) continue;
      rows.push({ t, traderId, ticker, traderSide: dir, ourSide, ret: cur == null ? null : sign * cur, winRate: (100 * rec.wins) / rec.n, n: rec.n });
    }
    rows.sort((a, b) => b.t - a.t);
    return { rows, qualifiedTraders, asOf: data.generatedAt };
  }

  // Leaderboard: 3 presets + Copy all + Hold BTC, all with the default 7D hold and fee.
  function leaderboard(data) {
    const rows = [];
    for (const [key, p] of Object.entries(PRESETS)) {
      const res = runBacktest(data, p.rules, { lite: true });
      rows.push({ key, name: p.name, warning: p.warning || null, res, total: res.strategy.total, maxDD: res.strategy.maxDD, n: res.strategy.n, mean: res.strategy.mean, ci: res.strategy.ci, secondHalf: res.halves[1].strategy.total });
    }
    const all = runBacktest(data, { qualify: false }, { lite: true });
    rows.push({ key: "all", name: "Copy ALL traders", res: all, total: all.strategy.total, maxDD: all.strategy.maxDD, n: all.strategy.n, mean: all.strategy.mean, ci: all.strategy.ci, secondHalf: all.halves[1].strategy.total });
    rows.push({ key: "btc", name: "Hold BTC", res: all, total: all.btc.total, maxDD: all.btc.maxDD, n: null, mean: all.btc.avgHold, ci: null, secondHalf: all.halves[1].btc.total, isBtc: true });
    return rows;
  }

  const api = {
    DAY, WINDOWS, MAJORS, DEFAULT_RULES, PRESETS, MIN_N, MIN_N_FOR_CURVE: MIN_N, BOOTSTRAP_RESAMPLES, CAP_MIN_DENOM, UNKNOWN_RE, SKILL_BUCKETS,
    normRules, getIndex, recordAt, qualifies, excludedTraders, runBacktest, skillOrLuck, liveNow, leaderboard,
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.CopyLab = api;
})(typeof window !== "undefined" ? window : globalThis);
