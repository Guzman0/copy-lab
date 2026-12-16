// Copy Lab UI. Depends on engine.js (window.CopyLab) and Chart.js (optional).
(async function () {
  "use strict";
  const E = window.CopyLab;
  const $ = (id) => document.getElementById(id);
  const SITE_URL = "copylab.example"; // placeholder until deployed
  const COLORS = {
    strategy: "#338ced", bench: "#00a888", btc: "#e76624", // equity chart
    long: "#9887ef", short: "#e24d8b", // skill chart (validated pair on dark surface)
    grid: "#2e3035", text: "#9c9c9c",
  };
  const MIN_30D = 100; // enable the 30D hold once the default strategy has this many finished trades

  // ---------- helpers ----------
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const fmtPct = (x, d = 2) => (x == null || !isFinite(x) ? "—" : (x > 0 ? "+" : x < 0 ? "−" : "") + Math.abs(x).toFixed(d) + "%");
  const fmtCI = (ci) => (ci ? `${fmtPct(ci[0])} to ${fmtPct(ci[1])}` : "—");
  const fmtDD = (x) => (x == null ? "—" : x === 0 ? "0.0%" : "−" + x.toFixed(1) + "%");
  const fmtWR = (x) => (x == null ? "—" : x.toFixed(1) + "%");
  const cls = (x) => (x == null ? "" : x > 0 ? "pos" : x < 0 ? "neg" : "");
  const dayStr = (d) => new Date(d * 86400000).toISOString().slice(0, 10);
  const secStr = (s) => new Date(s * 1000).toISOString().slice(0, 10);
  const windowDays = (w) => E.WINDOWS[w].days;
  const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
  const traderName = (id) => data.traders[id]?.name ?? `Trader ${id}`;

  // ---------- load data ----------
  let data;
  try {
    const res = await fetch("data.json", { cache: "no-store" });
    if (!res.ok) throw new Error("HTTP " + res.status);
    data = await res.json();
  } catch (e) {
    $("hero-headline").textContent = "Could not load data.json. Run “npm run build-data” first.";
    return;
  }

  // ---------- rules form ----------
  const F = {
    mode: $("mode"), window: $("window"), minWinRate: $("minWinRate"), fadeBelow: $("fadeBelow"),
    minTrades: $("minTrades"), direction: $("direction"), assets: $("assets"), customTickers: $("customTickers"),
    fee: $("fee"), maxSharePct: $("maxSharePct"), includeUnknown: $("includeUnknown"),
  };
  function readRules() {
    return E.normRules({
      mode: F.mode.value,
      window: F.window.value,
      minWinRate: Number(F.minWinRate.value),
      fadeBelow: Number(F.fadeBelow.value),
      minTrades: Number(F.minTrades.value),
      direction: F.direction.value,
      assets: F.assets.value,
      customTickers: F.customTickers.value.split(/[\s,]+/),
      feePct: Number(F.fee.value),
      maxSharePct: Number(F.maxSharePct.value),
      includeUnknown: F.includeUnknown.checked,
    });
  }
  function writeRules(r) {
    r = E.normRules(r);
    F.mode.value = r.mode; F.window.value = r.window; F.minWinRate.value = r.minWinRate; F.fadeBelow.value = r.fadeBelow;
    F.minTrades.value = r.minTrades; F.direction.value = r.direction; F.assets.value = r.assets;
    F.customTickers.value = r.customTickers.join(", "); F.fee.value = r.feePct.toFixed(2);
    F.maxSharePct.value = r.maxSharePct; F.includeUnknown.checked = r.includeUnknown;
    syncVisibility();
  }
  function syncVisibility() {
    const fade = F.mode.value === "fade";
    $("row-minWinRate").hidden = fade;
    $("row-fadeBelow").hidden = !fade;
    $("row-custom").hidden = F.assets.value !== "custom";
  }

  // 30D hold: disable until enough 30-day trades have finished
  const n30 = E.runBacktest(data, { window: "30D" }, { lite: true }).strategy.n;
  if (n30 < MIN_30D) {
    const opt = F.window.querySelector('option[value="30D"]');
    opt.disabled = true;
    opt.textContent = "30 days (not enough data yet)";
    $("note-30d").textContent = `Not enough finished 30-day trades yet (n=${n30}).`;
    $("note-30d").hidden = false;
  }

  function describeRules(r) {
    const who = r.mode === "fade" ? `Fade traders below ${r.fadeBelow}% win rate` : `Copy traders with ${r.minWinRate}%+ win rate`;
    const assets = r.assets === "majors" ? "BTC/ETH/SOL" : r.assets === "custom" ? r.customTickers.join("/") || "no tickers" : "all assets";
    const dir = r.direction === "all" ? "long & short" : r.direction + " only";
    const extra = [r.maxSharePct ? `max ${r.maxSharePct}% per trader` : "", r.includeUnknown ? "incl. unknown channels" : ""].filter(Boolean).join(" · ");
    return `${who} · ${r.minTrades}+ scored trades · hold ${windowDays(r.window)}d · ${dir} · ${assets} · ${r.feePct.toFixed(2)}% fee${extra ? " · " + extra : ""}`;
  }

  // ---------- hero (always default rules) ----------
  function renderHero(res) {
    const r = res.rules, s = res.strategy, a = res.copyAll, d = windowDays(r.window);

    // Line 1: does a high win rate predict the next trade? (Skill-or-luck, longs and shorts apart)
    const sl = E.skillOrLuck(data, E.DEFAULT_RULES);
    const btcAll = data.btc.length > 1 ? 100 * (data.btc[data.btc.length - 1][1] / data.btc[0][1] - 1) : null;
    const spanDays = Math.round((Date.parse(data.dataRange.end) - Date.parse(data.dataRange.start)) / 86400000);
    const answer = { yes: "yes", weak: "barely", no: "no", unclear: "too early to tell" }[sl.verdict];
    $("hero-headline").textContent =
      `Does a high win rate on Centaur predict the next trade? In the last ${spanDays} days (BTC ${fmtPct(btcAll, 0)}), ${answer}.`;
    const L = sl.compare.long, S = sl.compare.short;
    const sideTxt = (name, c) => c.ok
      ? `${c.diff > 0 ? "better" : "worse"} on ${name} (${fmtPct(c.hi.mean)} vs ${fmtPct(c.lo.mean)})`
      : `too few ${name} to compare`;
    $("hero-skill").textContent = sl.verdict === "unclear"
      ? sl.verdictText
      : `Over the next ${plural(d, "day")}, traders with a 60%+ win rate did ${sideTxt("longs", L)} and ${sideTxt("shorts", S)} than traders under 40%. ${sl.verdictText}`;

    // Line 2: per-trade comparison, same period
    if (!s.n) { $("hero-sub").textContent = "No trader met the default rules in this data."; return; }
    let verdict;
    if (s.ci && s.ci[0] > 0) verdict = "Even the low end of the 95% range is above zero.";
    else if (s.ci && s.ci[1] < 0) verdict = "It lost money, and even the high end of the 95% range is below zero.";
    else verdict = "The 95% range includes zero.";
    const [h1, h2] = res.halves;
    const beat1 = h1.strategy.mean > h1.copyAll.mean, beat2 = h2.strategy.mean > h2.copyAll.mean;
    const halvesTxt = beat1 && beat2 ? "They beat copying everyone in both halves of the period"
      : beat1 || beat2 ? `They beat copying everyone only in the ${beat1 ? "first" : "second"} half`
      : "They did worse than copying everyone in both halves";
    $("hero-sub").textContent =
      `Copying top traders (${r.minWinRate}%+ win rate) for ${plural(d, "day")} averaged ${fmtPct(s.mean)} per trade after fees ` +
      `(95% CI ${fmtCI(s.ci)}, n = ${s.n.toLocaleString()}), vs ${fmtPct(a.mean)} copying everyone and ${fmtPct(res.btc.avgHold)} for a ${d}-day BTC hold, over the same period. ` +
      `${verdict} ${halvesTxt} (${fmtPct(h1.strategy.mean)} vs ${fmtPct(h1.copyAll.mean)}, then ${fmtPct(h2.strategy.mean)} vs ${fmtPct(h2.copyAll.mean)}).`;

    // Line 3: the gap is partly the long/short mix
    const ds = res.directions.strategy, da = res.directions.copyAll;
    const shS = ds.short.n / s.n, shA = da.short.n / a.n;
    let mixTxt = "";
    if (ds.long.n && ds.short.n && a.mean != null) {
      const mixAdjusted = (1 - shA) * ds.long.mean + shA * ds.short.mean; // top traders' side returns, everyone's mix
      const gap = s.mean - a.mean, fromMix = s.mean - mixAdjusted;
      if (gap > 0 && fromMix > 0) mixTxt = ` With everyone's long/short mix, their average would have been ${fmtPct(mixAdjusted)}, so about ${Math.round((100 * Math.min(fromMix, gap)) / gap)}% of the gap comes from shorting more in a falling market.`;
    }
    $("hero-sides").textContent =
      `Top traders shorted more often: ${(100 * shS).toFixed(0)}% of their copied trades were shorts vs ${(100 * shA).toFixed(0)}% for everyone.` + mixTxt;
    if (shS <= shA) $("hero-sides").textContent = `Top traders shorted ${(100 * shS).toFixed(0)}% of the time vs ${(100 * shA).toFixed(0)}% for everyone, so the long/short mix doesn't explain the gap.`;

    $("hero-retest").textContent = "Copy Lab re-tests this every 30 minutes as new trades come in.";
  }

  // ---------- equity chart ----------
  let chart = null;
  function drawChart(res) {
    const empty = $("chart-empty"), canvas = $("chart");
    if (!res.enough) {
      canvas.hidden = true;
      empty.hidden = false;
      empty.textContent = `Not enough trades to judge (n = ${res.strategy.n}). Loosen the rules to get at least ${E.MIN_N}.`;
      if (chart) { chart.destroy(); chart = null; }
      return;
    }
    if (typeof Chart === "undefined") {
      canvas.hidden = true; empty.hidden = false;
      empty.textContent = "Chart library failed to load (offline?). The tables below still show every number.";
      return;
    }
    canvas.hidden = false; empty.hidden = true;
    const toPct = (arr) => arr.map((v) => (v == null ? null : +(100 * (v - 1)).toFixed(2)));
    const labels = res.labels.map(dayStr);
    const datasets = [
      { label: "Strategy", data: toPct(res.series.strategy), borderColor: COLORS.strategy, backgroundColor: COLORS.strategy },
      { label: `${res.benchLabel} (same period)`, data: toPct(res.series.copyAll), borderColor: COLORS.bench, backgroundColor: COLORS.bench },
      { label: "Hold BTC (same period)", data: toPct(res.series.btc), borderColor: COLORS.btc, backgroundColor: COLORS.btc, borderDash: [5, 4] },
    ].map((d) => ({ ...d, borderWidth: 2, pointRadius: 0, pointHoverRadius: 4, tension: 0, spanGaps: true }));
    if (chart) {
      chart.data.labels = labels;
      chart.data.datasets = datasets;
      chart.update();
      return;
    }
    chart = new Chart(canvas, {
      type: "line",
      data: { labels, datasets },
      options: {
        responsive: true, maintainAspectRatio: false, animation: false,
        interaction: { mode: "index", intersect: false },
        plugins: {
          legend: { labels: { color: "#efefef", usePointStyle: true, pointStyle: "line", boxWidth: 24 } },
          tooltip: { callbacks: { label: (c) => `${c.dataset.label}: ${fmtPct(c.parsed.y, 1)}` } },
        },
        scales: {
          x: { ticks: { color: COLORS.text, maxTicksLimit: 8, maxRotation: 0 }, grid: { display: false } },
          y: { ticks: { color: COLORS.text, callback: (v) => v + "%" }, grid: { color: COLORS.grid }, title: { display: true, text: "Cumulative return (no leverage)", color: COLORS.text } },
        },
      },
    });
  }

  // ---------- results ----------
  const card = (k, v, s, c = "") => `<div class="card"><div class="k">${esc(k)}</div><div class="v ${c}">${v}</div><div class="s">${s || "&nbsp;"}</div></div>`;

  function renderResults(res) {
    const s = res.strategy, a = res.copyAll;
    const pill = $("sample-pill");
    pill.textContent = `n = ${s.n.toLocaleString()} trades · ${s.traders} traders · ${secStr(res.period.start)} → ${secStr(res.period.end)}`;
    pill.classList.toggle("warn", s.n < E.MIN_N);

    drawChart(res);
    $("chart-note").textContent =
      `No leverage: with a ${res.H}-day hold the money is split into ${res.H} equal pots. Each day's new trades get one pot, at most 1/${res.H} of capital, and it comes back ${res.H} days later. ` +
      `Trades are valued at cost until their window ends, because Centaur has no prices in between.`;

    $("cards").innerHTML = [
      card("Trades copied", s.n.toLocaleString(), `${s.traders} traders qualified`),
      card("Win rate (net)", fmtWR(s.winRate), `${res.benchLabel}: ${fmtWR(a.winRate)}`),
      card("Avg net return / trade", fmtPct(s.mean), `95% CI ${fmtCI(s.ci)}`, cls(s.mean)),
      card("Total return", fmtPct(s.total, 1), `${res.benchLabel}: ${fmtPct(a.total, 1)}`, cls(s.total)),
      card("Max drawdown", fmtDD(s.maxDD), `BTC: ${fmtDD(res.btc.maxDD)}`),
    ].join("");

    const c = s.concentration;
    $("concentration").innerHTML = s.n
      ? `<strong>Top 4 traders = ${c.pct.toFixed(0)}% of copied trades</strong>: ${c.top.map((t) => `${esc(traderName(t.id))} ${t.pct.toFixed(0)}%`).join(", ")}.` +
        (res.rules.maxSharePct ? ` Max-share cap of ${res.rules.maxSharePct}% dropped ${res.capped.toLocaleString()} trades.` : "")
      : "";

    const row = (name, color, x, isBtc) => `<tr>
      <td><span class="swatch" style="background:${color}"></span>${esc(name)}</td>
      <td>${isBtc ? "—" : x.n.toLocaleString()}</td>
      <td>${isBtc ? "—" : fmtWR(x.winRate)}</td>
      <td class="${cls(isBtc ? x.avgHold : x.mean)}">${fmtPct(isBtc ? x.avgHold : x.mean)}${isBtc ? ` <span class="muted">avg ${res.H}d hold</span>` : ""}</td>
      <td>${isBtc ? "—" : fmtCI(x.ci)}</td>
      <td class="${cls(x.total)}">${fmtPct(x.total, 1)}</td>
      <td>${fmtDD(x.maxDD)}</td></tr>`;
    $("compare").innerHTML = `<thead><tr><th>Line</th><th>Trades</th><th>Win rate</th><th>Avg net / trade</th><th>95% CI</th><th>Total return</th><th>Max DD</th></tr></thead>
      <tbody>${row("Strategy", COLORS.strategy, s)}${row(`${res.benchLabel} (same period as strategy)`, COLORS.bench, a)}${row("Hold BTC (same period as strategy)", COLORS.btc, res.btc, true)}</tbody>`;

    const drow = (label, x) => `<tr><td>${label}</td><td>${x.n.toLocaleString()}${x.n && x.n < E.MIN_N ? ' <span class="muted">(n&lt;30)</span>' : ""}</td>
      <td>${fmtWR(x.winRate)}</td><td class="${cls(x.mean)}">${fmtPct(x.mean)}</td><td>${fmtCI(x.ci)}</td><td class="${cls(x.total)}">${fmtPct(x.total, 1)}</td><td>${fmtDD(x.maxDD)}</td></tr>`;
    const ds = res.directions.strategy, da = res.directions.copyAll;
    $("directions").innerHTML = `<thead><tr><th>Line · side</th><th>Trades</th><th>Win rate</th><th>Avg net / trade</th><th>95% CI</th><th>Total return</th><th>Max DD</th></tr></thead><tbody>
      ${drow("Strategy · all", s)}${drow("Strategy · long", ds.long)}${drow("Strategy · short", ds.short)}
      ${drow(esc(res.benchLabel) + " · all <span class=\"muted\">(same period)</span>", a)}${drow(esc(res.benchLabel) + " · long <span class=\"muted\">(same period)</span>", da.long)}${drow(esc(res.benchLabel) + " · short <span class=\"muted\">(same period)</span>", da.short)}</tbody>`;

    const hrow = (h) => {
      const hs = h.strategy, ha = h.copyAll;
      const small = hs.n < E.MIN_N ? ` <span class="muted">(n&lt;30)</span>` : "";
      const edge = hs.mean != null && ha.mean != null ? hs.mean - ha.mean : null;
      return `<tr><td>${esc(h.label)} <span class="muted">${secStr(h.from)} → ${secStr(h.to)}</span></td>
        <td>${hs.n.toLocaleString()}${small}</td><td>${fmtWR(hs.winRate)}</td>
        <td class="${cls(hs.mean)}">${fmtPct(hs.mean)}</td><td>${fmtCI(hs.ci)}</td>
        <td class="${cls(ha.mean)}">${fmtPct(ha.mean)}</td><td class="${cls(edge)}">${fmtPct(edge)}</td>
        <td class="${cls(hs.total)}">${fmtPct(hs.total, 1)}</td></tr>`;
    };
    $("halves").innerHTML = `<thead><tr><th>Half</th><th>Trades</th><th>Win rate</th><th>Avg net / trade</th><th>95% CI</th><th>${esc(res.benchLabel)} avg</th><th>Edge vs benchmark</th><th>Total return</th></tr></thead>
      <tbody>${res.halves.map(hrow).join("")}</tbody>`;
  }

  // ---------- skill or luck ----------
  let skillChart = null;
  function renderSkill(rules) {
    const sl = E.skillOrLuck(data, rules);
    const total = sl.longs.reduce((s, b) => s + b.n, 0) + sl.shorts.reduce((s, b) => s + b.n, 0);
    $("skill-pill").textContent = `${windowDays(sl.window)}-day hold · ${total.toLocaleString()} candidate trades`;
    $("skill-sentence").textContent = sl.sentence;

    const trow = (side, rows) => rows.map((b) => `<tr><td>${side} · ${esc(b.label)}</td><td>${b.n.toLocaleString()}${b.n < sl.minN ? ' <span class="muted">(n&lt;30)</span>' : ""}</td>
      <td class="${cls(b.mean)}">${fmtPct(b.mean)}</td><td>${fmtCI(b.ci)}</td></tr>`).join("");
    $("skill-table").innerHTML = `<thead><tr><th>Side · past win rate</th><th>Trades</th><th>Avg forward return</th><th>95% CI</th></tr></thead>
      <tbody>${trow("Longs", sl.longs)}${trow("Shorts", sl.shorts)}</tbody>`;

    if (typeof Chart === "undefined") return;
    const mk = (label, rows, color) => ({
      label, data: rows.map((b) => (b.mean == null ? null : +b.mean.toFixed(2))),
      backgroundColor: rows.map((b) => (b.n < sl.minN ? color + "55" : color)),
      borderRadius: 4, borderSkipped: "start", barPercentage: 0.8, categoryPercentage: 0.7, meta: rows,
    });
    const datasets = [mk("Longs", sl.longs, COLORS.long), mk("Shorts", sl.shorts, COLORS.short)];
    const labels = sl.buckets.map((b) => `Past win rate ${b}`);
    if (skillChart) {
      skillChart.data.labels = labels;
      skillChart.data.datasets = datasets;
      skillChart.update();
      return;
    }
    skillChart = new Chart($("skill-chart"), {
      type: "bar",
      data: { labels, datasets },
      options: {
        responsive: true, maintainAspectRatio: false, animation: false,
        interaction: { mode: "nearest", intersect: true },
        plugins: {
          legend: { labels: { color: "#efefef", boxWidth: 14 } },
          tooltip: {
            callbacks: {
              label: (c) => {
                const b = c.dataset.meta[c.dataIndex];
                return `${c.dataset.label}: ${fmtPct(b.mean)} (95% CI ${fmtCI(b.ci)}, n=${b.n}${b.n < sl.minN ? ", too few" : ""})`;
              },
            },
          },
        },
        scales: {
          x: { ticks: { color: COLORS.text }, grid: { display: false } },
          y: { ticks: { color: COLORS.text, callback: (v) => v + "%" }, grid: { color: COLORS.grid }, title: { display: true, text: "Avg forward return (trader-side)", color: COLORS.text } },
        },
      },
    });
  }

  // ---------- live now ----------
  function traderCell(id) {
    const t = data.traders[id] || { name: `Trader ${id}` };
    const handle = t.handle && /^[A-Za-z0-9_]{1,30}$/.test(t.handle) ? t.handle : null;
    if (handle) return `<a href="https://x.com/${handle}" target="_blank" rel="noopener noreferrer">@${esc(handle)}</a> <span class="muted">${esc(t.name)}</span>`;
    return `${esc(t.name)} <span class="muted">${esc(t.platform ? t.platform.charAt(0) + t.platform.slice(1).toLowerCase() : "")}</span>`;
  }

  function renderLive(rules) {
    const live = E.liveNow(data, rules);
    const mine = new Set($("myTokens").value.split(/[\s,]+/).map((x) => x.trim().toUpperCase()).filter(Boolean));
    const rows = mine.size ? live.rows.filter((r) => mine.has(r.ticker)) : live.rows;
    const fade = rules.mode === "fade";
    $("live-pill").textContent = `${rows.length} open positions · ${live.qualifiedTraders} traders qualify today`;
    $("live-note").textContent =
      `Open positions from traders who qualify today under your current rules (${describeRules(rules)}). ` +
      `Track records use only trades whose ${windowDays(rules.window)}-day window had finished by ${live.asOf.slice(0, 16).replace("T", " ")} UTC. ` +
      `Current return is a live mark, before fees${fade ? ", shown for the faded (opposite) side" : ""}.`;
    const LIMIT = 300;
    const body = rows.slice(0, LIMIT).map((r) => `<tr>
      <td>${secStr(r.t)}</td><td style="text-align:left">${traderCell(r.traderId)}</td><td>${esc(r.ticker)}</td>
      <td>${r.traderSide === "L" ? "Long" : "Short"}</td>${fade ? `<td>${r.ourSide === "L" ? "Long" : "Short"}</td>` : ""}
      <td class="${cls(r.ret)}">${fmtPct(r.ret)}</td><td>${r.winRate.toFixed(0)}%</td><td>${r.n}</td></tr>`).join("");
    $("live").innerHTML = `<thead><tr><th>Opened</th><th style="text-align:left">Trader</th><th>Ticker</th><th>Trader side</th>${fade ? "<th>Your side</th>" : ""}<th>Current return</th><th>Win rate</th><th>n</th></tr></thead>
      <tbody>${body || `<tr><td colspan="8" class="muted">No open positions match.</td></tr>`}</tbody>` +
      (rows.length > LIMIT ? `<tfoot><tr><td colspan="8" class="muted">Showing the ${LIMIT} most recent of ${rows.length}.</td></tr></tfoot>` : "");
  }

  // ---------- share card ----------
  function shareCard(title, res, warning) {
    const W = 1200, H = 630;
    const c = document.createElement("canvas");
    c.width = W; c.height = H;
    const g = c.getContext("2d");
    const font = (w, s) => `${w} ${s}px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`;
    g.fillStyle = "#111214"; g.fillRect(0, 0, W, H);
    g.fillStyle = "#191919"; g.fillRect(40, 40, W - 80, H - 80);
    g.fillStyle = "#efefef"; g.font = font(800, 34); g.fillText("Copy", 80, 105);
    const cw = g.measureText("Copy").width;
    g.fillStyle = COLORS.strategy; g.fillText("Lab", 80 + cw, 105);
    g.fillStyle = "#9c9c9c"; g.font = font(400, 22); g.fillText("Would copying verified traders have made money?", 80, 140);

    g.fillStyle = "#efefef"; g.font = font(700, 40); g.fillText(title, 80, 205);
    g.fillStyle = "#9c9c9c"; g.font = font(400, 20);
    let y = wrapText(g, describeRules(res.rules), 80, 240, W - 160, 26);
    if (warning) { g.fillStyle = "#f3b0b0"; g.font = font(600, 20); y = wrapText(g, "⚠ " + warning, 80, y + 30, W - 160, 26); }

    const s = res.strategy, a = res.copyAll;
    g.fillStyle = s.mean >= 0 ? "#0aac23" : "#eb6263"; g.font = font(800, 72);
    g.fillText(fmtPct(s.mean), 80, 380);
    g.fillStyle = "#efefef"; g.font = font(400, 24);
    g.fillText("average net return per trade", 80, 415);
    g.fillStyle = "#9c9c9c"; g.font = font(400, 21);
    g.fillText(`95% CI ${fmtCI(s.ci)}  ·  n = ${s.n.toLocaleString()} trades, ${s.traders} traders  ·  total ${fmtPct(s.total, 1)} (no leverage)`, 80, 455);
    const d = res.directions.strategy;
    g.fillText(`Long side ${fmtPct(d.long.mean)} (n=${d.long.n})  ·  Short side ${fmtPct(d.short.mean)} (n=${d.short.n})`, 80, 488);
    g.fillText(`${res.benchLabel}: ${fmtPct(a.mean)} / trade  ·  Hold BTC: ${fmtPct(res.btc.total, 1)}`, 80, 521);
    if (s.n < E.MIN_N) { g.fillStyle = "#eb6263"; g.fillText("Not enough trades to judge.", 80, 552); }

    g.fillStyle = "#9c9c9c"; g.font = font(400, 17);
    g.fillText(`${SITE_URL}  ·  Data: Centaur API, ${secStr(res.period.start)} → ${secStr(res.period.end)}  ·  Paper only, not financial advice`, 80, H - 66);

    const link = document.createElement("a");
    link.download = `copylab-${title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.png`;
    link.href = c.toDataURL("image/png");
    link.click();
  }
  function wrapText(g, text, x, y, maxW, lh) {
    let line = "";
    for (const word of text.split(" ")) {
      const test = line ? line + " " + word : word;
      if (g.measureText(test).width > maxW && line) { g.fillText(line, x, y); line = word; y += lh; }
      else line = test;
    }
    if (line) g.fillText(line, x, y);
    return y;
  }

  // ---------- presets ----------
  const presetRules = (key) => E.normRules(Object.assign({}, E.DEFAULT_RULES, E.PRESETS[key].rules));
  const presetResults = {};
  for (const key of Object.keys(E.PRESETS)) presetResults[key] = E.runBacktest(data, presetRules(key));
  $("presets").innerHTML = Object.entries(E.PRESETS).map(([key, p]) => {
    const res = presetResults[key], s = res.strategy, d = res.directions.strategy;
    const resTxt = s.n
      ? `<span class="${cls(s.mean)}">${fmtPct(s.mean)}</span> / trade · CI ${fmtCI(s.ci)} · n = ${s.n}${s.n < E.MIN_N ? " (too few)" : ""}`
      : "No qualifying trades";
    const sides = s.n ? `Long side <span class="${cls(d.long.mean)}">${fmtPct(d.long.mean)}</span> (n=${d.long.n}) · Short side <span class="${cls(d.short.mean)}">${fmtPct(d.short.mean)}</span> (n=${d.short.n})` : "";
    return `<div class="preset"><h3>${esc(p.name)}</h3><p>${esc(p.desc)}</p>
      ${p.warning ? `<div class="warn-label" role="note">⚠ ${esc(p.warning)}</div>` : ""}
      <div class="res">${resTxt}</div><div class="sides">${sides}</div>
      <div class="row"><button class="btn" data-load="${key}">Load rules</button><button class="btn ghost" data-share="${key}">Share card</button></div></div>`;
  }).join("");
  $("presets").addEventListener("click", (e) => {
    const load = e.target.closest("[data-load]");
    const share = e.target.closest("[data-share]");
    if (load) { writeRules(presetRules(load.dataset.load)); update(); }
    if (share) {
      const key = share.dataset.share;
      shareCard(E.PRESETS[key].name, presetResults[key], E.PRESETS[key].warning);
    }
  });

  // ---------- leaderboard ----------
  const fullDays = Math.round((Date.parse(data.dataRange.end) - Date.parse(data.dataRange.start)) / 86400000);
  const LB = E.leaderboard(data).map((r) =>
    r.key === "all" || r.key === "btc" ? { ...r, name: `${r.name} (full ${fullDays} days)` } : { ...r, name: `${r.name} (own period)` }
  );
  const LB_COLS = [
    { key: "name", label: "Strategy", fmt: (r) => `${esc(r.name)}${r.warning ? ` <span class="warn-label tag" title="${esc(r.warning)}">short bet</span>` : ""}` },
    { key: "total", label: "Total return", fmt: (r) => `<span class="${cls(r.total)}">${fmtPct(r.total, 1)}</span>` },
    { key: "maxDD", label: "Max drawdown", fmt: (r) => fmtDD(r.maxDD), asc: true },
    { key: "n", label: "Trades", fmt: (r) => (r.n == null ? "—" : r.n.toLocaleString()) },
    { key: "mean", label: "Avg / trade (95% CI)", fmt: (r) => `<span class="${cls(r.mean)}">${fmtPct(r.mean)}</span> <span class="muted">${r.isBtc ? "avg 7d hold" : fmtCI(r.ci)}</span>` },
    { key: "secondHalf", label: "2nd half", fmt: (r) => `<span class="${cls(r.secondHalf)}">${fmtPct(r.secondHalf, 1)}</span>` },
  ];
  let lbSort = { key: "total", asc: false };
  function renderLeaderboard() {
    const rows = [...LB].sort((a, b) => {
      const x = a[lbSort.key], y = b[lbSort.key];
      if (x == null && y == null) return 0;
      if (x == null) return 1;
      if (y == null) return -1;
      const c = typeof x === "string" ? x.localeCompare(y) : x - y;
      return lbSort.asc ? c : -c;
    });
    $("leaderboard").innerHTML =
      `<thead><tr>${LB_COLS.map((c) => `<th data-key="${c.key}" class="${lbSort.key === c.key ? "sorted" + (lbSort.asc ? " asc" : "") : ""}" aria-sort="${lbSort.key === c.key ? (lbSort.asc ? "ascending" : "descending") : "none"}">${c.label}</th>`).join("")}</tr></thead>` +
      `<tbody>${rows.map((r) => `<tr>${LB_COLS.map((c) => `<td>${c.fmt(r)}</td>`).join("")}</tr>`).join("")}</tbody>`;
  }
  $("leaderboard").addEventListener("click", (e) => {
    const th = e.target.closest("th[data-key]");
    if (!th) return;
    const key = th.dataset.key;
    const col = LB_COLS.find((c) => c.key === key);
    lbSort = lbSort.key === key ? { key, asc: !lbSort.asc } : { key, asc: key === "name" || !!col.asc };
    renderLeaderboard();
  });
  renderLeaderboard();

  // ---------- wiring ----------
  let timer = null;
  function update() {
    clearTimeout(timer);
    timer = setTimeout(() => {
      syncVisibility();
      const rules = readRules();
      renderResults(E.runBacktest(data, rules));
      renderSkill(rules);
      renderLive(rules);
    }, 120);
  }
  Object.values(F).forEach((el) => el.addEventListener(el.type === "checkbox" ? "change" : "input", update));
  $("myTokens").addEventListener("input", () => renderLive(readRules()));
  $("reset").addEventListener("click", () => { writeRules(E.DEFAULT_RULES); update(); });
  $("share-current").addEventListener("click", () => shareCard("My rules", E.runBacktest(data, readRules())));

  document.querySelectorAll(".tab").forEach((btn) => btn.addEventListener("click", () => {
    document.querySelectorAll(".tab").forEach((b) => { b.classList.toggle("active", b === btn); b.setAttribute("aria-selected", b === btn); });
    document.querySelectorAll(".tab-panel").forEach((p) => (p.hidden = p.id !== "tab-" + btn.dataset.tab));
    if (btn.dataset.tab !== "backtest") window.scrollTo({ top: $("tab-" + btn.dataset.tab).offsetTop - 70 });
  }));

  renderHero(E.runBacktest(data, E.DEFAULT_RULES));

  // "Updated" badge
  function renderUpdated() {
    const t = Date.parse(data.generatedAt);
    const mins = Math.max(0, Math.round((Date.now() - t) / 60000));
    const ago = mins < 60 ? `${mins} min ago` : mins < 48 * 60 ? `${Math.round(mins / 60)} h ago` : `${Math.round(mins / 1440)} days ago`;
    $("updated").textContent = `Updated ${data.generatedAt.slice(0, 16).replace("T", " ")} UTC · ${ago} · live data from Centaur`;
  }
  renderUpdated();
  setInterval(renderUpdated, 60000);

  // method facts
  const dr = data.dataRange;
  const excluded = [...E.excludedTraders(data)].map(traderName);
  $("m-excluded").textContent = excluded.length ? excluded.join(", ") : "none";
  $("m-capdenom").textContent = E.CAP_MIN_DENOM;
  $("m-coverage").textContent =
    `${data.counts.traders} traders, ${data.counts.trades.toLocaleString()} scored calls and ${data.counts.open.toLocaleString()} open positions, ` +
    `opened ${dr.start.slice(0, 10)} → ${dr.end.slice(0, 10)}`;
  $("method-facts").innerHTML = [
    ["Data source", "Centaur API v2 (positions, open positions, traders, assets)"],
    ["Date range", `${dr.start.slice(0, 10)} → ${dr.end.slice(0, 10)}`],
    ["History note", dr.note || "—"],
    ["Coverage", `${data.counts.traders} traders · ${data.counts.trades.toLocaleString()} scored calls · ${data.counts.open.toLocaleString()} open now`],
    ["Default fee", `${E.DEFAULT_RULES.feePct.toFixed(2)}% per trade (round trip)`],
    ["Confidence interval", `95%, ${E.BOOTSTRAP_RESAMPLES.toLocaleString()} bootstrap resamples of per-trade returns`],
    ["Data generated", data.generatedAt.replace("T", " ").slice(0, 16) + " UTC"],
  ].map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join("");
  $("foot-generated").textContent = "generated " + data.generatedAt.slice(0, 16).replace("T", " ") + " UTC";

  writeRules(E.DEFAULT_RULES);
  update();
})();
