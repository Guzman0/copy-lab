// Copy Lab text summary: the hero lines and the leaderboard table, built from data.json.
// Shared by the browser (app.js) and by scripts/bake-static.js, which writes the same text
// into index.html at build time so the page reads correctly even without JavaScript.
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.CopyLabSummary = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const fmtPct = (x, d = 2) => (x == null || !isFinite(x) ? "—" : (x > 0 ? "+" : x < 0 ? "−" : "") + Math.abs(x).toFixed(d) + "%");
  const fmtCI = (ci) => (ci ? `${fmtPct(ci[0])} to ${fmtPct(ci[1])}` : "—");
  const fmtDD = (x) => (x == null ? "—" : x === 0 ? "0.0%" : "−" + x.toFixed(1) + "%");
  const cls = (x) => (x == null ? "" : x > 0 ? "pos" : x < 0 ? "neg" : "");
  const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
  const spanDays = (data) => Math.round((Date.parse(data.dataRange.end) - Date.parse(data.dataRange.start)) / 86400000);

  function updatedText(data, now = Date.now()) {
    const mins = Math.max(0, Math.round((now - Date.parse(data.generatedAt)) / 60000));
    const ago = mins < 60 ? `${mins} min ago` : mins < 48 * 60 ? `${Math.round(mins / 60)} h ago` : `${Math.round(mins / 1440)} days ago`;
    return `Updated ${data.generatedAt.slice(0, 16).replace("T", " ")} UTC · ${ago} · live data from Centaur`;
  }

  // Hero lines for the default rules. Returns plain strings (no HTML).
  function heroText(data, E) {
    const res = E.runBacktest(data, E.DEFAULT_RULES);
    const r = res.rules, s = res.strategy, a = res.copyAll, d = E.WINDOWS[r.window].days;
    const out = { retest: "Copy Lab re-tests this every 30 minutes as new trades come in." };

    // Line 1: does a high win rate predict the next trade? (Skill-or-luck, longs and shorts apart)
    const sl = E.skillOrLuck(data, E.DEFAULT_RULES);
    const btcAll = data.btc.length > 1 ? 100 * (data.btc[data.btc.length - 1][1] / data.btc[0][1] - 1) : null;
    const answer = { yes: "yes", weak: "barely", no: "no", unclear: "too early to tell" }[sl.verdict];
    out.headline = `Does a high win rate on Centaur predict the next trade? In the last ${spanDays(data)} days (BTC ${fmtPct(btcAll, 0)}), ${answer}.`;
    const L = sl.compare.long, S = sl.compare.short;
    const sideTxt = (name, c) => c.ok
      ? `${c.diff > 0 ? "better" : "worse"} on ${name} (${fmtPct(c.hi.mean)} vs ${fmtPct(c.lo.mean)})`
      : `too few ${name} to compare`;
    out.skill = sl.verdict === "unclear"
      ? sl.verdictText
      : `Over the next ${plural(d, "day")}, traders with a 60%+ win rate did ${sideTxt("longs", L)} and ${sideTxt("shorts", S)} than traders under 40%. ${sl.verdictText}`;

    // Line 2: per-trade comparison, same period
    if (!s.n) { out.sub = "No trader met the default rules in this data."; out.sides = ""; return out; }
    let verdict;
    if (s.ci && s.ci[0] > 0) verdict = "Even the low end of the 95% range is above zero.";
    else if (s.ci && s.ci[1] < 0) verdict = "It lost money, and even the high end of the 95% range is below zero.";
    else verdict = "The 95% range includes zero.";
    const [h1, h2] = res.halves;
    const beat1 = h1.strategy.mean > h1.copyAll.mean, beat2 = h2.strategy.mean > h2.copyAll.mean;
    const halvesTxt = beat1 && beat2 ? "They beat copying everyone in both halves of the period"
      : beat1 || beat2 ? `They beat copying everyone only in the ${beat1 ? "first" : "second"} half`
      : "They did worse than copying everyone in both halves";
    out.sub =
      `Copying top traders (${r.minWinRate}%+ win rate) for ${plural(d, "day")} averaged ${fmtPct(s.mean)} per trade after fees ` +
      `(95% CI ${fmtCI(s.ci)}, n = ${s.n.toLocaleString("en-US")}), vs ${fmtPct(a.mean)} copying everyone and ${fmtPct(res.btc.avgHold)} for a ${d}-day BTC hold, over the same period. ` +
      `${verdict} ${halvesTxt} (${fmtPct(h1.strategy.mean)} vs ${fmtPct(h1.copyAll.mean)}, then ${fmtPct(h2.strategy.mean)} vs ${fmtPct(h2.copyAll.mean)}).`;

    // Line 3: the gap is partly the long/short mix
    const ds = res.directions.strategy, da = res.directions.copyAll;
    const shS = ds.short.n / s.n, shA = da.short.n / a.n;
    if (shS <= shA) {
      out.sides = `Top traders shorted ${(100 * shS).toFixed(0)}% of the time vs ${(100 * shA).toFixed(0)}% for everyone, so the long/short mix doesn't explain the gap.`;
    } else {
      let mixTxt = "";
      if (ds.long.n && ds.short.n && a.mean != null) {
        const mixAdjusted = (1 - shA) * ds.long.mean + shA * ds.short.mean; // top traders' side returns, everyone's mix
        const gap = s.mean - a.mean, fromMix = s.mean - mixAdjusted;
        if (gap > 0 && fromMix > 0) mixTxt = ` With everyone's long/short mix, their average would have been ${fmtPct(mixAdjusted)}, so about ${Math.round((100 * Math.min(fromMix, gap)) / gap)}% of the gap comes from shorting more in a falling market.`;
      }
      out.sides = `Top traders shorted more often: ${(100 * shS).toFixed(0)}% of their copied trades were shorts vs ${(100 * shA).toFixed(0)}% for everyone.` + mixTxt;
    }
    return out;
  }

  // ---------- leaderboard ----------
  function leaderboardRows(data, E) {
    const full = spanDays(data);
    return E.leaderboard(data).map((r) =>
      r.key === "all" || r.key === "btc" ? { ...r, name: `${r.name} (full ${full} days)` } : { ...r, name: `${r.name} (own period)` }
    );
  }
  const LB_COLS = [
    { key: "name", label: "Strategy", fmt: (r) => `${esc(r.name)}${r.warning ? ` <span class="warn-label tag" title="${esc(r.warning)}">short bet</span>` : ""}` },
    { key: "total", label: "Total return", fmt: (r) => `<span class="${cls(r.total)}">${fmtPct(r.total, 1)}</span>` },
    { key: "maxDD", label: "Max drawdown (worst drop)", fmt: (r) => fmtDD(r.maxDD), asc: true },
    { key: "n", label: "Trades (n)", fmt: (r) => (r.n == null ? "—" : r.n.toLocaleString("en-US")) },
    { key: "mean", label: "Avg / trade · 95% CI (likely range)", fmt: (r) => `<span class="${cls(r.mean)}">${fmtPct(r.mean)}</span> <span class="muted">${r.isBtc ? "avg 7d hold" : fmtCI(r.ci)}</span>` },
    { key: "secondHalf", label: "2nd half (out-of-sample)", fmt: (r) => `<span class="${cls(r.secondHalf)}">${fmtPct(r.secondHalf, 1)}</span>` },
  ];
  function leaderboardHtml(rows, sort = { key: "total", asc: false }) {
    const sorted = [...rows].sort((a, b) => {
      const x = a[sort.key], y = b[sort.key];
      if (x == null && y == null) return 0;
      if (x == null) return 1;
      if (y == null) return -1;
      const c = typeof x === "string" ? x.localeCompare(y) : x - y;
      return sort.asc ? c : -c;
    });
    return `<thead><tr>${LB_COLS.map((c) => `<th data-key="${c.key}" class="${sort.key === c.key ? "sorted" + (sort.asc ? " asc" : "") : ""}" aria-sort="${sort.key === c.key ? (sort.asc ? "ascending" : "descending") : "none"}">${c.label}</th>`).join("")}</tr></thead>` +
      `<tbody>${sorted.map((r) => `<tr>${LB_COLS.map((c) => `<td>${c.fmt(r)}</td>`).join("")}</tr>`).join("")}</tbody>`;
  }

  function coverageText(data) {
    const dr = data.dataRange;
    return `${data.counts.traders} traders, ${data.counts.trades.toLocaleString("en-US")} scored calls and ${data.counts.open.toLocaleString("en-US")} open positions, opened ${dr.start.slice(0, 10)} → ${dr.end.slice(0, 10)}`;
  }

  return { esc, fmtPct, fmtCI, fmtDD, cls, updatedText, heroText, leaderboardRows, LB_COLS, leaderboardHtml, coverageText };
});
