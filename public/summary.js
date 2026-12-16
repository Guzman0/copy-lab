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

  const money = (t) => (t == null || !isFinite(t) ? null : 1000 * (1 + t / 100));
  const fmtMoney = (v) => (v == null ? "—" : "$" + Math.round(v).toLocaleString("en-US"));
  const btcSpan = (data) => (data.btc.length > 1 ? 100 * (data.btc[data.btc.length - 1][1] / data.btc[0][1] - 1) : null);

  // Everything the hero, the answer cards and the bake script need, computed once from the default rules.
  function core(data, E) {
    const res = E.runBacktest(data, E.DEFAULT_RULES);
    const sl = E.skillOrLuck(data, E.DEFAULT_RULES);
    const live = E.liveNow(data, E.DEFAULT_RULES);
    const s = res.strategy, a = res.copyAll;
    const ms = money(s.total), ma = money(a.total), mb = money(res.btc.total);
    const ds = res.directions.strategy, da = res.directions.copyAll;
    const shS = s.n ? ds.short.n / s.n : 0, shA = a.n ? da.short.n / a.n : 0;
    let mixPct = null, mixAdjusted = null;
    if (shS > shA && ds.long.n && ds.short.n && a.mean != null && s.mean != null) {
      mixAdjusted = (1 - shA) * ds.long.mean + shA * ds.short.mean;
      const gap = s.mean - a.mean, fromMix = s.mean - mixAdjusted;
      if (gap > 0 && fromMix > 0) mixPct = Math.round((100 * Math.min(fromMix, gap)) / gap);
    }
    const beatAll = ms != null && ma != null && ms > ma;
    const beatBtc = ms != null && mb != null && ms > mb;
    return { res, sl, live, s, a, ms, ma, mb, ds, da, shS, shA, mixPct, mixAdjusted, beatAll, beatBtc, days: E.WINDOWS[res.rules.window].days };
  }

  // Hero lines for the default rules. Returns plain strings (no HTML).
  function heroText(data, E) {
    const c = core(data, E), r = c.res.rules, s = c.s, a = c.a, d = c.days, res = c.res, sl = c.sl;
    const out = { retest: "Copy Lab re-tests this every 30 minutes as new trades come in." };
    const btcAll = btcSpan(data);
    if (!s.n) {
      out.headline = "No trader met the default rules in this data.";
      out.skill = ""; out.sub = ""; out.sides = "";
      return out;
    }
    // Headline: the money result, then the open question
    const btcPhrase = c.mb == null ? "" : ` while holding BTC ${c.mb < 1000 ? "fell" : "grew"} to ${fmtMoney(c.mb)}`;
    out.headline = `Copying Centaur's top traders turned $1,000 into ${fmtMoney(c.ms)}${btcPhrase}. Skill or luck?`;

    // Lead: market result + luck verdict
    const vsAll = c.beatAll ? `beat copying everyone (${fmtMoney(c.ma)})` : `did worse than copying everyone (${fmtMoney(c.ma)})`;
    const vsBtc = c.beatBtc ? "They beat the market" : "They trailed holding BTC";
    const luck = {
      yes: "And a higher past win rate did predict better next trades, beyond noise.",
      weak: "A higher past win rate helped a little, but not clearly beyond luck.",
      no: `Win rate alone didn't beat luck: a higher past win rate didn't predict a better next trade${c.mixPct != null ? `, and about ${c.mixPct}% of the edge came from shorting more` : ""} in a ${btcAll == null ? "falling" : fmtPct(btcAll, 0)} market.`,
      unclear: "There aren't enough trades yet to tell whether win rate predicts the next trade.",
    }[sl.verdict];
    out.skill = `${vsBtc} and ${vsAll}. ${luck}`;

    // Detail line 1: skill-or-luck numbers
    const L = sl.compare.long, S = sl.compare.short;
    const sideTxt = (name, x) => x.ok ? `${x.diff > 0 ? "better" : "worse"} on ${name} (${fmtPct(x.hi.mean)} vs ${fmtPct(x.lo.mean)})` : `too few ${name} to compare`;
    const skillDetail = sl.verdict === "unclear" ? sl.verdictText
      : `Over the next ${plural(d, "day")}, traders with a 60%+ win rate did ${sideTxt("longs", L)} and ${sideTxt("shorts", S)} than traders under 40%. ${sl.verdictText}`;

    // Detail line 2: per-trade comparison, same period
    let verdict;
    if (s.ci && s.ci[0] > 0) verdict = "Even the low end of the 95% CI (likely range) is above zero.";
    else if (s.ci && s.ci[1] < 0) verdict = "It lost money per trade, and even the high end of the 95% CI (likely range) is below zero.";
    else verdict = "The 95% CI (likely range) includes zero.";
    const [h1, h2] = res.halves;
    const beat1 = h1.strategy.mean > h1.copyAll.mean, beat2 = h2.strategy.mean > h2.copyAll.mean;
    const halvesTxt = beat1 && beat2 ? "They beat copying everyone in both halves of the period"
      : beat1 || beat2 ? `They beat copying everyone only in the ${beat1 ? "first" : "second"} half`
      : "They did worse than copying everyone in both halves";
    out.sub = skillDetail + " " +
      `Per trade, copying top traders (${r.minWinRate}%+ win rate, ${r.minTrades}+ finished trades, ${d}-day hold) averaged ${fmtPct(s.mean)} after fees ` +
      `(95% CI ${fmtCI(s.ci)}, n = ${s.n.toLocaleString("en-US")}), vs ${fmtPct(a.mean)} copying everyone and ${fmtPct(res.btc.avgHold)} for a ${d}-day BTC hold, over the same period. ` +
      `${verdict} ${halvesTxt} (${fmtPct(h1.strategy.mean)} vs ${fmtPct(h1.copyAll.mean)}, then ${fmtPct(h2.strategy.mean)} vs ${fmtPct(h2.copyAll.mean)}).`;

    // Detail line 3: the long/short mix
    if (c.shS <= c.shA) out.sides = `Top traders shorted ${(100 * c.shS).toFixed(0)}% of the time vs ${(100 * c.shA).toFixed(0)}% for everyone, so the long/short mix doesn't explain the gap.`;
    else out.sides = `Top traders shorted more often: ${(100 * c.shS).toFixed(0)}% of their copied trades were shorts vs ${(100 * c.shA).toFixed(0)}% for everyone.` +
      (c.mixAdjusted != null && c.mixPct != null ? ` With everyone's long/short mix, their average would have been ${fmtPct(c.mixAdjusted)}, so about ${c.mixPct}% of the gap comes from shorting more in a falling market.` : "");
    return out;
  }

  // ---------- answer cards (HTML, used by the browser and the bake script) ----------
  const COL = { strategy: "#4f8cff", bench: "#19b394", btc: "#f08a3e" };
  const badge = (cls, text) => `<span class="badge ${cls}">${esc(text)}</span>`;
  function moneyRows(rows) {
    const max = Math.max(1000, ...rows.map((r) => r.v).filter((v) => v != null));
    return `<div class="money-rows">${rows.map((r) => `<div class="money-row"><span class="lbl"><span class="dot" style="background:${r.color}"></span>${esc(r.label)}</span>` +
      `<span class="val ${r.v == null ? "" : r.v >= 1000 ? "pos" : "neg"}">${fmtMoney(r.v)}</span>` +
      `<span class="bar"><i style="width:${r.v == null ? 0 : Math.max(3, (100 * r.v) / max).toFixed(1)}%;background:${r.color}"></i></span></div>`).join("")}</div>`;
  }
  function answersHtml(data, E) {
    const c = core(data, E), s = c.s, sl = c.sl, live = c.live, R = E.DEFAULT_RULES;
    const enough = s.n >= E.MIN_N;
    const market = !enough ? ["Too early", badge("neutral", "Too few trades")]
      : c.beatBtc && c.beatAll ? ["Yes", badge("good", "Beat BTC and everyone")]
      : c.beatBtc ? ["Partly", badge("warnb", "Beat BTC, not everyone")]
      : ["No", badge("bad", "Trailed BTC")];
    const A1 = `<article class="answer">
      <div class="q"><span class="num">1</span>Did copying top traders beat the market?</div>
      <div class="foot-row"><div class="a">${market[0]}</div>${market[1]}</div>
      ${moneyRows([
        { label: `Copy ${R.minWinRate}%+ win-rate traders`, v: c.ms, color: COL.strategy },
        { label: "Copy everyone", v: c.ma, color: COL.bench },
        { label: "Just hold BTC", v: c.mb, color: COL.btc },
      ])}
      <div class="body">What $1,000 became over the same period (${c.days}-day holds, ${R.feePct.toFixed(2)}% fee, no leverage).${c.ms != null && c.ms < 1000 ? " Still a loss in absolute terms, but a smaller one." : ""}</div>
      <div class="foot-row"><button class="btn primary sm" data-go="try">Try your own rules →</button><span class="muted" style="font-size:.8rem">n = ${s.n.toLocaleString("en-US")} trades</span></div>
    </article>`;

    const luckAns = { yes: ["Yes", badge("good", "Looks like skill")], weak: ["Barely", badge("warnb", "Weak evidence")], no: ["Not yet", badge("bad", "Looks like luck")], unclear: ["Too early", badge("neutral", "Too few trades")] }[sl.verdict];
    const L = sl.compare.long, S = sl.compare.short;
    const mini = (name, x) => x.ok ? `<div class="mini"><b>${name}</b>
        <div class="r"><span class="muted">60%+ win rate</span><span class="${cls(x.hi.mean)}">${fmtPct(x.hi.mean)}</span></div>
        <div class="r"><span class="muted">under 40%</span><span class="${cls(x.lo.mean)}">${fmtPct(x.lo.mean)}</span></div></div>`
      : `<div class="mini"><b>${name}</b><span class="muted">Too few trades</span></div>`;
    const why = sl.verdict === "no" && c.mixPct != null
      ? `A higher win rate didn't predict a better next trade. About ${c.mixPct}% of top traders' edge came from shorting more in a falling market.`
      : sl.verdictText;
    const A2 = `<article class="answer">
      <div class="q"><span class="num">2</span>Did they beat luck?</div>
      <div class="foot-row"><div class="a">${luckAns[0]}</div>${luckAns[1]}</div>
      <div class="mini-bars">${mini(`Longs, next ${c.days} days`, L)}${mini(`Shorts, next ${c.days} days`, S)}</div>
      <div class="body">${esc(why)}</div>
      <div class="foot-row"><button class="btn sm" data-scroll="skill">See the evidence ↓</button></div>
    </article>`;

    const A3 = `<article class="answer">
      <div class="q"><span class="num">3</span>Who's worth watching right now?</div>
      <div class="foot-row"><div><div class="big-stat">${live.qualifiedTraders}</div><div class="muted" style="font-size:.85rem">traders qualify today</div></div>
      <div style="text-align:right"><div class="big-stat">${live.rows.length}</div><div class="muted" style="font-size:.85rem">open trades</div></div></div>
      <div class="body">Traders with a ${R.minWinRate}%+ win rate (${R.minTrades}+ finished trades) and what they have open right now. Filter by the coins you hold.</div>
      <div class="foot-row"><button class="btn primary sm" data-go="live">See live trades →</button></div>
    </article>`;
    return A1 + A2 + A3;
  }

  // ---------- "open right now" strip on the Results page ----------
  function traderLabel(data, id) {
    const t = data.traders[id] || { name: `Trader ${id}` };
    const handle = t.handle && /^[A-Za-z0-9_]{1,30}$/.test(t.handle) ? t.handle : null;
    return handle ? `<a href="https://x.com/${handle}" target="_blank" rel="noopener noreferrer">@${esc(handle)}</a>` : esc(t.name);
  }
  function liveStripHtml(data, E, limit = 6) {
    const live = E.liveNow(data, E.DEFAULT_RULES);
    const rows = live.rows.slice(0, limit);
    if (!rows.length) return `<div class="empty">No qualifying trader has an open trade right now.</div>`;
    const day = (sec) => new Date(sec * 1000).toISOString().slice(0, 10);
    return `<div class="strip">${rows.map((r) => `<div class="strip-item">
        <div class="si-top"><b>${esc(r.ticker)}</b><span class="side ${r.traderSide}">${r.traderSide === "L" ? "Long" : "Short"}</span><span class="si-ret ${cls(r.ret)}">${fmtPct(r.ret)}</span></div>
        <div class="si-sub">${traderLabel(data, r.traderId)} · ${r.winRate.toFixed(0)}% win rate (n=${r.n}) · opened ${day(r.t)}</div></div>`).join("")}</div>`;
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

  return { esc, fmtPct, fmtCI, fmtDD, cls, money, fmtMoney, updatedText, heroText, answersHtml, liveStripHtml, leaderboardRows, LB_COLS, leaderboardHtml, coverageText };
});
