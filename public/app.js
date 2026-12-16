// Copy Lab UI. Depends on engine.js (window.CopyLab), summary.js and Chart.js (optional).
// Presentation only: every number comes from engine.js, unchanged.
(async function () {
  "use strict";
  const E = window.CopyLab;
  const Sm = window.CopyLabSummary;
  const $ = (id) => document.getElementById(id);
  const SITE_URL = "guzman0.github.io/copy-lab";
  const COLORS = {
    strategy: "#4f8cff", bench: "#19b394", btc: "#f08a3e",
    long: "#a78bfa", short: "#38bdf8", // skill chart: neutral pair (not good/bad colours)
    grid: "rgba(150,160,185,0.12)", text: "#9aa3b5",
  };
  const MIN_30D = 100; // enable the 30D hold once the default strategy has this many finished trades
  const GUIDE_KEY = "copylab-guide-seen-v1";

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
  const money = (totalPct) => (totalPct == null || !isFinite(totalPct) ? null : 1000 * (1 + totalPct / 100));
  const fmtMoney = (v) => (v == null ? "—" : "$" + Math.round(v).toLocaleString("en-US"));
  const store = {
    get(k) { try { return window.localStorage.getItem(k); } catch (e) { return null; } },
    set(k, v) { try { window.localStorage.setItem(k, v); } catch (e) { /* storage unavailable */ } },
  };
  function verdict(s) {
    if (!s || !s.n || s.n < E.MIN_N) return { cls: "neutral", text: "Too few trades to judge" };
    if (s.total > 0) return { cls: "good", text: "Made money" };
    if (s.total < 0) return { cls: "bad", text: "Lost money" };
    return { cls: "neutral", text: "Broke even" };
  }
  const badge = (v) => `<span class="badge ${v.cls}">${esc(v.text)}</span>`;
  function moneyRows(rows) {
    const vals = rows.map((r) => r.v).filter((v) => v != null);
    const max = Math.max(1000, ...vals);
    return `<div class="money-rows">${rows.map((r) => `
      <div class="money-row"><span class="lbl"><span class="dot" style="background:${r.color}"></span>${esc(r.label)}</span>
      <span class="val ${r.v == null ? "" : r.v >= 1000 ? "pos" : "neg"}">${fmtMoney(r.v)}</span>
      <span class="bar"><i style="width:${r.v == null ? 0 : Math.max(3, (100 * r.v) / max).toFixed(1)}%;background:${r.color}"></i></span></div>`).join("")}</div>`;
  }

  // ---------- load data ----------
  let data;
  try {
    const res = await fetch("data.json", { cache: "no-store" });
    if (!res.ok) throw new Error("HTTP " + res.status);
    data = await res.json();
  } catch (e) {
    $("hero-headline").textContent = "Could not load the data. Please refresh in a minute.";
    $("answers").innerHTML = "";
    return;
  }

  // ---------- rules state ----------
  const S = { mode: "copy", window: "7D", assets: "all" };
  const F = {
    minWinRate: $("minWinRate"), fadeBelow: $("fadeBelow"), minTrades: $("minTrades"),
    customTickers: $("customTickers"), direction: $("direction"), fee: $("fee"),
    maxSharePct: $("maxSharePct"), includeUnknown: $("includeUnknown"),
  };
  function readRules() {
    return E.normRules({
      mode: S.mode, window: S.window, assets: S.assets,
      minWinRate: Number(F.minWinRate.value), fadeBelow: Number(F.fadeBelow.value), minTrades: Number(F.minTrades.value),
      direction: F.direction.value, customTickers: F.customTickers.value.split(/[\s,]+/),
      feePct: Number(F.fee.value), maxSharePct: Number(F.maxSharePct.value), includeUnknown: F.includeUnknown.checked,
    });
  }
  function setSeg(key, val) {
    S[key] = val;
    document.querySelectorAll(`.seg-btn[data-set="${key}"]`).forEach((b) => {
      const on = b.dataset.val === val;
      b.classList.toggle("active", on);
      b.setAttribute("aria-checked", on);
    });
  }
  function writeRules(r) {
    r = E.normRules(r);
    setSeg("mode", r.mode); setSeg("window", r.window); setSeg("assets", r.assets);
    F.minWinRate.value = r.minWinRate; F.fadeBelow.value = r.fadeBelow; F.minTrades.value = r.minTrades;
    F.customTickers.value = r.customTickers.join(", "); F.direction.value = r.direction;
    F.fee.value = r.feePct.toFixed(2); F.maxSharePct.value = r.maxSharePct; F.includeUnknown.checked = r.includeUnknown;
    syncUI();
  }
  function syncUI() {
    const fade = S.mode === "fade";
    $("row-minWinRate").hidden = fade;
    $("row-fadeBelow").hidden = !fade;
    $("row-custom").hidden = S.assets !== "custom";
    $("lbl-minWinRate").innerHTML = `Traders who win <b>${F.minWinRate.value}%+</b> of the time`;
    $("lbl-fadeBelow").innerHTML = `Bet against traders who win under <b>${F.fadeBelow.value}%</b>`;
    $("lbl-minTrades").innerHTML = `…with at least <b>${F.minTrades.value}</b> finished trades on record`;
  }

  // 30D hold: disable until enough 30-day trades have finished
  const n30 = E.runBacktest(data, { window: "30D" }, { lite: true }).strategy.n;
  if (n30 < MIN_30D) {
    const b = $("btn-30d");
    b.disabled = true;
    b.title = `Not enough finished 30-day trades yet (n=${n30})`;
    $("note-30d").textContent = `30 days is off for now: not enough finished 30-day trades yet (n=${n30}). It switches on automatically at ${MIN_30D}.`;
    $("note-30d").hidden = false;
  }

  function describeRules(r) {
    const who = r.mode === "fade" ? `Fade traders below ${r.fadeBelow}% win rate` : `Copy traders with ${r.minWinRate}%+ win rate`;
    const assets = r.assets === "majors" ? "BTC/ETH/SOL" : r.assets === "custom" ? r.customTickers.join("/") || "no tickers" : "all assets";
    const dir = r.direction === "all" ? "long & short" : r.direction + " only";
    const extra = [r.maxSharePct ? `max ${r.maxSharePct}% per trader` : "", r.includeUnknown ? "incl. unknown channels" : ""].filter(Boolean).join(" · ");
    return `${who} · ${r.minTrades}+ scored trades · hold ${windowDays(r.window)}d · ${dir} · ${assets} · ${r.feePct.toFixed(2)}% fee${extra ? " · " + extra : ""}`;
  }

  // ---------- hero + three answers (default rules) ----------
  const DEF = E.runBacktest(data, E.DEFAULT_RULES);
  const DEF_SKILL = E.skillOrLuck(data, E.DEFAULT_RULES);
  const DEF_LIVE = E.liveNow(data, E.DEFAULT_RULES);

  function renderHero() {
    const t = Sm.heroText(data, E);
    $("hero-headline").textContent = t.headline;
    $("hero-skill").textContent = t.skill;
    $("hero-sub").textContent = t.sub;
    $("hero-sides").textContent = t.sides;
    $("hero-retest").textContent = t.retest;
  }

  function renderAnswers() {
    const s = DEF.strategy, a = DEF.copyAll, b = DEF.btc;
    const ms = money(s.total), ma = money(a.total), mb = money(b.total);
    const v = verdict(s);
    const lessBad = s.mean != null && a.mean != null && s.mean > a.mean;
    const ds = DEF.directions.strategy, da = DEF.directions.copyAll;
    const shS = s.n ? (100 * ds.short.n) / s.n : 0, shA = a.n ? (100 * da.short.n) / a.n : 0;

    const A1 = `<article class="answer">
      <div class="q"><span class="num">1</span>Did copying top traders make money?</div>
      <div class="foot-row"><div class="a">${ms == null ? "—" : ms >= 1000 ? "Yes" : "No"}${lessBad && ms != null && ms < 1000 ? ", but it lost less" : ""}</div>${badge(v)}</div>
      ${moneyRows([
        { label: `Copy ${DEF.rules.minWinRate}%+ win-rate traders`, v: ms, color: COLORS.strategy },
        { label: "Copy everyone", v: ma, color: COLORS.bench },
        { label: "Just hold BTC", v: mb, color: COLORS.btc },
      ])}
      <div class="body">What $1,000 became over the same period (7-day holds, 0.10% fee, no leverage). Top traders shorted more often (${shS.toFixed(0)}% vs ${shA.toFixed(0)}%), which helped in a falling market.</div>
      <div class="foot-row"><button class="btn primary sm" data-go="try">Try your own rules →</button><span class="muted" style="font-size:.8rem">n = ${s.n.toLocaleString()} trades</span></div>
    </article>`;

    const L = DEF_SKILL.compare.long, Sh = DEF_SKILL.compare.short;
    const ans = { yes: "Yes", weak: "Barely", no: "Not yet", unclear: "Too early to tell" }[DEF_SKILL.verdict];
    const vb = { yes: { cls: "good", text: "Looks like skill" }, weak: { cls: "warnb", text: "Weak evidence" }, no: { cls: "bad", text: "Looks like luck" }, unclear: { cls: "neutral", text: "Too few trades" } }[DEF_SKILL.verdict];
    const mini = (name, c) => c.ok ? `<div class="mini"><b>${name}</b>
        <div class="r"><span class="muted">60%+ win rate</span><span class="${cls(c.hi.mean)}">${fmtPct(c.hi.mean)}</span></div>
        <div class="r"><span class="muted">under 40%</span><span class="${cls(c.lo.mean)}">${fmtPct(c.lo.mean)}</span></div></div>`
      : `<div class="mini"><b>${name}</b><span class="muted">Too few trades</span></div>`;
    const A2 = `<article class="answer">
      <div class="q"><span class="num">2</span>Does a high win rate predict the next trade?</div>
      <div class="foot-row"><div class="a">${ans}</div>${badge(vb)}</div>
      <div class="mini-bars">${mini("Longs, next 7 days", L)}${mini("Shorts, next 7 days", Sh)}</div>
      <div class="body">${esc(DEF_SKILL.verdictText)}</div>
      <div class="foot-row"><button class="btn sm" data-scroll="skill">See the evidence ↓</button></div>
    </article>`;

    const A3 = `<article class="answer">
      <div class="q"><span class="num">3</span>Who's worth watching right now?</div>
      <div class="foot-row"><div><div class="big-stat">${DEF_LIVE.qualifiedTraders}</div><div class="muted" style="font-size:.85rem">traders qualify today</div></div>
      <div style="text-align:right"><div class="big-stat">${DEF_LIVE.rows.length}</div><div class="muted" style="font-size:.85rem">open trades</div></div></div>
      <div class="body">Traders with a ${E.DEFAULT_RULES.minWinRate}%+ win rate (${E.DEFAULT_RULES.minTrades}+ finished trades) and what they're holding now. Filter by the coins you own.</div>
      <div class="foot-row"><button class="btn primary sm" data-go="live">See live trades →</button></div>
    </article>`;
    $("answers").innerHTML = A1 + A2 + A3;
  }

  // ---------- equity chart ----------
  let chart = null;
  function drawChart(res) {
    const empty = $("chart-empty"), canvas = $("chart");
    if (!res.enough) {
      canvas.hidden = true; empty.hidden = false;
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
    const toUsd = (arr) => arr.map((v) => (v == null ? null : +(1000 * v).toFixed(2)));
    const labels = res.labels.map(dayStr);
    const datasets = [
      { label: "Your rules", data: toUsd(res.series.strategy), borderColor: COLORS.strategy, backgroundColor: "rgba(79,140,255,0.10)", fill: "origin", borderWidth: 2.5 },
      { label: "Copy everyone (same period)", data: toUsd(res.series.copyAll), borderColor: COLORS.bench, backgroundColor: COLORS.bench, borderWidth: 2 },
      { label: "Hold BTC (same period)", data: toUsd(res.series.btc), borderColor: COLORS.btc, backgroundColor: COLORS.btc, borderDash: [5, 4], borderWidth: 2 },
    ].map((d) => ({ ...d, pointRadius: 0, pointHoverRadius: 4, tension: 0.15, spanGaps: true }));
    if (chart) { chart.data.labels = labels; chart.data.datasets = datasets; chart.update(); return; }
    chart = new Chart(canvas, {
      type: "line",
      data: { labels, datasets },
      options: {
        responsive: true, maintainAspectRatio: false, animation: { duration: 250 },
        interaction: { mode: "index", intersect: false },
        plugins: {
          legend: { position: "bottom", labels: { color: "#d6dbe6", usePointStyle: true, pointStyle: "line", boxWidth: 26, padding: 16 } },
          tooltip: { callbacks: { label: (c) => `${c.dataset.label}: ${fmtMoney(c.parsed.y)} (${fmtPct(c.parsed.y / 10 - 100, 1)})` } },
        },
        scales: {
          x: { ticks: { color: COLORS.text, maxTicksLimit: window.innerWidth < 600 ? 4 : 7, maxRotation: 0 }, grid: { display: false } },
          y: { ticks: { color: COLORS.text, callback: (v) => "$" + v.toLocaleString("en-US") }, grid: { color: COLORS.grid } },
        },
      },
    });
  }

  // ---------- try-it results ----------
  const card = (k, v, s, c = "") => `<div class="card"><div class="k">${k}</div><div class="v ${c}">${v}</div><div class="s">${s || "&nbsp;"}</div></div>`;

  function renderResultHero(res) {
    const s = res.strategy, a = res.copyAll, H = res.H;
    const ms = money(s.total), ma = money(a.total), mb = money(res.btc.total);
    const v = verdict(s);
    let sent;
    if (!s.n) sent = "No trader met these rules. Try a lower win rate or fewer required trades.";
    else if (s.n < E.MIN_N) sent = `Only ${s.n} trades matched, which is too few to judge. Loosen the rules to get at least ${E.MIN_N}.`;
    else {
      const ci = s.ci;
      const luck = ci && ci[0] < 0 && ci[1] > 0 ? " The 95% CI (likely range) per trade includes zero, so on its own this could be luck." : ci && ci[0] > 0 ? " Even the low end of the 95% CI (likely range) is above zero." : " Even the high end of the 95% CI (likely range) is below zero.";
      sent = `Copying ${plural(s.traders, "qualifying trader")} (holding each trade ${plural(H, "day")}) would have turned $1,000 into ${fmtMoney(ms)}. ` +
        `Copying everyone: ${fmtMoney(ma)}. Holding BTC: ${fmtMoney(mb)}. Average ${fmtPct(s.mean)} per trade after fees.${luck}`;
    }
    $("result-hero").innerHTML = `
      <div class="rh-top">${badge(v)}<span class="rh-rules">${esc(describeRules(res.rules))}</span></div>
      <div class="rh-money ${ms == null ? "" : ms >= 1000 ? "pos" : "neg"}"><small>$1,000 →</small>${fmtMoney(ms)}</div>
      <div class="rh-vs">${moneyRows([
        { label: "Your rules", v: ms, color: COLORS.strategy },
        { label: "Copy everyone", v: ma, color: COLORS.bench },
        { label: "Hold BTC", v: mb, color: COLORS.btc },
      ])}</div>
      <p class="rh-sent">${esc(sent)}</p>`;
  }

  function renderResults(res) {
    const s = res.strategy, a = res.copyAll;
    const pill = $("sample-pill");
    pill.textContent = `n = ${s.n.toLocaleString()} trades · ${s.traders} traders · ${secStr(res.period.start)} → ${secStr(res.period.end)}`;
    pill.classList.toggle("warn", s.n < E.MIN_N);
    renderResultHero(res);
    drawChart(res);
    $("chart-note").textContent =
      `No leverage: with a ${res.H}-day hold the money is split into ${res.H} equal pots. Each day's new trades get one pot (at most 1/${res.H} of the money), and it comes back ${res.H} days later. ` +
      `Trades are valued at cost until their window ends, because Centaur has no prices in between.`;

    $("cards").innerHTML = [
      card("Trades copied (n)", s.n.toLocaleString(), `${s.traders} traders qualified`),
      card("Win rate (net)", fmtWR(s.winRate), `Copy everyone: ${fmtWR(a.winRate)}`),
      card(`Avg net / trade <span class="tip" tabindex="0" data-tip="95% CI = the likely range for the true average, from 1,000 bootstrap resamples.">i</span>`, fmtPct(s.mean), `95% CI (likely range) ${fmtCI(s.ci)}`, cls(s.mean)),
      card("Total return", fmtPct(s.total, 1), `Copy everyone: ${fmtPct(a.total, 1)}`, cls(s.total)),
      card("Max drawdown (worst drop)", fmtDD(s.maxDD), `BTC: ${fmtDD(res.btc.maxDD)}`),
    ].join("");

    const c = s.concentration;
    $("concentration").innerHTML = s.n
      ? `<strong>Top 4 traders = ${c.pct.toFixed(0)}% of copied trades</strong>: ${c.top.map((t) => `${esc(traderName(t.id))} ${t.pct.toFixed(0)}%`).join(", ")}.` +
        (res.rules.maxSharePct ? ` Max-share cap of ${res.rules.maxSharePct}% dropped ${res.capped.toLocaleString()} trades.` : " You can cap this in Advanced settings.")
      : "";

    const row = (name, color, x, isBtc) => `<tr>
      <td><span class="swatch" style="background:${color}"></span>${esc(name)}</td>
      <td>${isBtc ? "—" : x.n.toLocaleString()}</td>
      <td>${isBtc ? "—" : fmtWR(x.winRate)}</td>
      <td class="${cls(isBtc ? x.avgHold : x.mean)}">${fmtPct(isBtc ? x.avgHold : x.mean)}${isBtc ? ` <span class="muted">avg ${res.H}d hold</span>` : ""}</td>
      <td>${isBtc ? "—" : fmtCI(x.ci)}</td>
      <td class="${cls(x.total)}">${fmtPct(x.total, 1)}</td>
      <td>${fmtMoney(money(x.total))}</td>
      <td>${fmtDD(x.maxDD)}</td></tr>`;
    const head = `<th>Trades (n)</th><th>Win rate</th><th>Avg net / trade</th><th>95% CI (likely range)</th><th>Total return</th><th>$1,000 →</th><th>Max DD (worst drop)</th>`;
    $("compare").innerHTML = `<thead><tr><th>Line</th>${head}</tr></thead>
      <tbody>${row("Your rules", COLORS.strategy, s)}${row(`${res.benchLabel} (same period as strategy)`, COLORS.bench, a)}${row("Hold BTC (same period as strategy)", COLORS.btc, res.btc, true)}</tbody>`;

    const drow = (label, x) => `<tr><td>${label}</td><td>${x.n.toLocaleString()}${x.n && x.n < E.MIN_N ? ' <span class="muted">(n&lt;30)</span>' : ""}</td>
      <td>${fmtWR(x.winRate)}</td><td class="${cls(x.mean)}">${fmtPct(x.mean)}</td><td>${fmtCI(x.ci)}</td><td class="${cls(x.total)}">${fmtPct(x.total, 1)}</td><td>${fmtMoney(money(x.total))}</td><td>${fmtDD(x.maxDD)}</td></tr>`;
    const ds = res.directions.strategy, da = res.directions.copyAll;
    $("directions").innerHTML = `<thead><tr><th>Line · side</th>${head}</tr></thead><tbody>
      ${drow("Your rules · all", s)}${drow("Your rules · long", ds.long)}${drow("Your rules · short", ds.short)}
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
    $("halves").innerHTML = `<thead><tr><th>Half</th><th>Trades (n)</th><th>Win rate</th><th>Avg net / trade</th><th>95% CI (likely range)</th><th>${esc(res.benchLabel)} avg</th><th>Edge vs benchmark</th><th>Total return</th></tr></thead>
      <tbody>${res.halves.map(hrow).join("")}</tbody>`;
  }

  // ---------- skill or luck (follows the current rules) ----------
  let skillChart = null;
  function renderSkill(rules) {
    const sl = E.skillOrLuck(data, rules);
    const total = sl.longs.reduce((s, b) => s + b.n, 0) + sl.shorts.reduce((s, b) => s + b.n, 0);
    $("skill-pill").textContent = `${windowDays(sl.window)}-day hold · ${total.toLocaleString()} candidate trades`;
    $("skill-sentence").textContent = sl.sentence;
    const trow = (side, rows) => rows.map((b) => `<tr><td>${side} · ${esc(b.label)}</td><td>${b.n.toLocaleString()}${b.n < sl.minN ? ' <span class="muted">(n&lt;30)</span>' : ""}</td>
      <td class="${cls(b.mean)}">${fmtPct(b.mean)}</td><td>${fmtCI(b.ci)}</td></tr>`).join("");
    $("skill-table").innerHTML = `<thead><tr><th>Side · past win rate</th><th>Trades (n)</th><th>Avg forward return</th><th>95% CI (likely range)</th></tr></thead>
      <tbody>${trow("Longs", sl.longs)}${trow("Shorts", sl.shorts)}</tbody>`;
    if (typeof Chart === "undefined") return;
    const mk = (label, rows, color) => ({
      label, data: rows.map((b) => (b.mean == null ? null : +b.mean.toFixed(2))),
      backgroundColor: rows.map((b) => (b.n < sl.minN ? color + "55" : color)),
      borderRadius: 6, borderSkipped: "start", barPercentage: 0.8, categoryPercentage: 0.7, meta: rows,
    });
    const datasets = [mk("Longs", sl.longs, COLORS.long), mk("Shorts", sl.shorts, COLORS.short)];
    const labels = sl.buckets.map((b) => `Past win rate ${b}`);
    if (skillChart) { skillChart.data.labels = labels; skillChart.data.datasets = datasets; skillChart.update(); return; }
    skillChart = new Chart($("skill-chart"), {
      type: "bar",
      data: { labels, datasets },
      options: {
        responsive: true, maintainAspectRatio: false, animation: { duration: 250 },
        interaction: { mode: "nearest", intersect: true },
        plugins: {
          legend: { position: "bottom", labels: { color: "#d6dbe6", boxWidth: 14, padding: 16 } },
          tooltip: { callbacks: { label: (c) => { const b = c.dataset.meta[c.dataIndex]; return `${c.dataset.label}: ${fmtPct(b.mean)} (95% CI ${fmtCI(b.ci)}, n=${b.n}${b.n < sl.minN ? ", too few" : ""})`; } } },
        },
        scales: {
          x: { ticks: { color: COLORS.text }, grid: { display: false } },
          y: { ticks: { color: COLORS.text, callback: (v) => v + "%" }, grid: { color: COLORS.grid }, title: { display: true, text: "Avg return over the next hold (trader-side)", color: COLORS.text } },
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
  const sidePill = (s) => `<span class="side ${s}">${s === "L" ? "Long" : "Short"}</span>`;
  function renderLive(rules) {
    const live = E.liveNow(data, rules);
    const mine = new Set($("myTokens").value.split(/[\s,]+/).map((x) => x.trim().toUpperCase()).filter(Boolean));
    document.querySelectorAll("#token-chips .chip[data-tok]").forEach((c) => c.classList.toggle("on", !!c.dataset.tok && mine.has(c.dataset.tok)));
    const rows = mine.size ? live.rows.filter((r) => mine.has(r.ticker)) : live.rows;
    const fade = rules.mode === "fade";
    const up = rows.filter((r) => r.ret > 0).length;
    $("live-pill").innerHTML = `<div class="stat"><b>${live.qualifiedTraders}</b><span>traders qualify</span></div>
      <div class="stat"><b>${rows.length}</b><span>open trades${mine.size ? " in your coins" : ""}</span></div>
      <div class="stat"><b class="${rows.length ? (up / rows.length >= 0.5 ? "pos" : "neg") : ""}">${rows.length ? Math.round((100 * up) / rows.length) + "%" : "—"}</b><span>currently in profit</span></div>`;
    $("live-note").textContent =
      `Current rules: ${describeRules(rules)}. Track records use only trades whose ${windowDays(rules.window)}-day window had finished by ${live.asOf.slice(0, 16).replace("T", " ")} UTC. ` +
      `Current return is a live mark, before fees${fade ? ", shown for the faded (opposite) side" : ""}.`;
    const LIMIT = 300;
    const shown = rows.slice(0, LIMIT);
    if (!shown.length) { $("live").innerHTML = `<div class="empty">No open trades match. ${mine.size ? "Try other coins or clear the filter." : "Try looser rules in the Try it tab."}</div>`; return; }
    const table = `<div class="table-scroll"><table class="data"><thead><tr><th>Opened</th><th style="text-align:left">Trader</th><th>Coin</th><th>Trader side</th>${fade ? "<th>Your side</th>" : ""}<th>Current return</th><th>Win rate</th><th>Trades (n)</th></tr></thead><tbody>` +
      shown.map((r) => `<tr><td>${secStr(r.t)}</td><td style="text-align:left">${traderCell(r.traderId)}</td><td><b>${esc(r.ticker)}</b></td>
      <td>${sidePill(r.traderSide)}</td>${fade ? `<td>${sidePill(r.ourSide)}</td>` : ""}
      <td class="${cls(r.ret)}">${fmtPct(r.ret)}</td><td>${r.winRate.toFixed(0)}%</td><td>${r.n}</td></tr>`).join("") +
      `</tbody>${rows.length > LIMIT ? `<tfoot><tr><td colspan="8" class="muted">Showing the ${LIMIT} most recent of ${rows.length}.</td></tr></tfoot>` : ""}</table></div>`;
    const cardsHtml = `<div class="lcards">${shown.slice(0, 120).map((r) => `<div class="lcard">
      <div class="t1"><b>${esc(r.ticker)}</b>${sidePill(fade ? r.ourSide : r.traderSide)}</div><div class="ret ${cls(r.ret)}">${fmtPct(r.ret)}</div>
      <div class="t2">${traderCell(r.traderId)} · ${r.winRate.toFixed(0)}% win rate (n=${r.n}) · opened ${secStr(r.t)}</div></div>`).join("")}
      ${rows.length > 120 ? `<p class="note">Showing 120 of ${rows.length}. Filter by coin to narrow it down.</p>` : ""}</div>`;
    $("live").innerHTML = table + cardsHtml;
  }

  // ---------- share card ----------
  function shareCard(title, res, warning) {
    const W = 1200, H = 630;
    const c = document.createElement("canvas");
    c.width = W; c.height = H;
    const g = c.getContext("2d");
    const font = (w, s) => `${w} ${s}px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`;
    const grd = g.createLinearGradient(0, 0, W, H);
    grd.addColorStop(0, "#111827"); grd.addColorStop(1, "#0b0d12");
    g.fillStyle = grd; g.fillRect(0, 0, W, H);
    g.fillStyle = "#4f8cff"; g.fillRect(0, 0, W, 6);
    g.fillStyle = "#eef1f7"; g.font = font(800, 34); g.fillText("Copy", 70, 95);
    const cw = g.measureText("Copy").width;
    g.fillStyle = "#4f8cff"; g.fillText("Lab", 70 + cw, 95);
    g.fillStyle = "#9aa3b5"; g.font = font(400, 22); g.fillText("Would copying verified traders on Centaur have made money?", 70, 130);
    g.fillStyle = "#eef1f7"; g.font = font(700, 40); g.fillText(title, 70, 200);
    g.fillStyle = "#9aa3b5"; g.font = font(400, 20);
    let y = wrapText(g, describeRules(res.rules), 70, 236, W - 140, 26);
    if (warning) { g.fillStyle = "#fcd34d"; g.font = font(600, 20); y = wrapText(g, "⚠ " + warning, 70, y + 30, W - 140, 26); }
    const s = res.strategy, a = res.copyAll;
    const ms = money(s.total);
    g.fillStyle = ms != null && ms >= 1000 ? "#22c55e" : "#f05d6c"; g.font = font(800, 76);
    g.fillText(`$1,000 → ${fmtMoney(ms)}`, 70, 375);
    g.fillStyle = "#d6dbe6"; g.font = font(400, 24);
    g.fillText(`${fmtPct(s.mean)} avg net per trade · 95% CI ${fmtCI(s.ci)} · n = ${s.n.toLocaleString()} trades`, 70, 418);
    g.fillStyle = "#9aa3b5"; g.font = font(400, 21);
    const d = res.directions.strategy;
    g.fillText(`Long side ${fmtPct(d.long.mean)} (n=${d.long.n})  ·  Short side ${fmtPct(d.short.mean)} (n=${d.short.n})`, 70, 458);
    g.fillText(`Copy everyone: $1,000 → ${fmtMoney(money(a.total))}  ·  Hold BTC: $1,000 → ${fmtMoney(money(res.btc.total))}`, 70, 492);
    if (s.n < E.MIN_N) { g.fillStyle = "#f05d6c"; g.fillText("Not enough trades to judge.", 70, 526); }
    g.fillStyle = "#6f7890"; g.font = font(400, 17);
    g.fillText(`${SITE_URL}  ·  Data: Centaur API, ${secStr(res.period.start)} → ${secStr(res.period.end)}  ·  Paper only, not financial advice`, 70, H - 50);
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
  let activePreset = null;
  function renderPresets() {
    $("presets").innerHTML = Object.entries(E.PRESETS).map(([key, p]) => {
      const res = presetResults[key], s = res.strategy, d = res.directions.strategy;
      const ms = money(s.total);
      const resTxt = s.n ? `${fmtPct(s.mean)} / trade · 95% CI ${fmtCI(s.ci)} · n = ${s.n}${s.n < E.MIN_N ? " (too few)" : ""}` : "No qualifying trades";
      const sides = s.n ? `Long side ${fmtPct(d.long.mean)} (n=${d.long.n}) · Short side ${fmtPct(d.short.mean)} (n=${d.short.n})` : "";
      return `<div class="preset${activePreset === key ? " active" : ""}"><h3>${esc(p.name)} ${badge(verdict(s))}</h3><p>${esc(p.desc)}</p>
        ${p.warning ? `<div class="warn-label" role="note">⚠ ${esc(p.warning)}</div>` : ""}
        <div class="money ${ms == null ? "" : ms >= 1000 ? "pos" : "neg"}">$1,000 → ${fmtMoney(ms)}</div>
        <div class="res">${resTxt}</div><div class="sides">${sides}</div>
        <div class="row"><button class="btn primary sm" data-load="${key}">Try this</button><button class="btn ghost sm" data-share="${key}">⤓ Share card</button></div></div>`;
    }).join("");
  }
  renderPresets();
  $("presets").addEventListener("click", (e) => {
    const load = e.target.closest("[data-load]");
    const share = e.target.closest("[data-share]");
    if (load) {
      activePreset = load.dataset.load;
      writeRules(presetRules(activePreset)); renderPresets(); update();
      $("result-hero").scrollIntoView({ behavior: "smooth", block: "start" });
    }
    if (share) shareCard(E.PRESETS[share.dataset.share].name, presetResults[share.dataset.share], E.PRESETS[share.dataset.share].warning);
  });

  // ---------- leaderboard ----------
  const LB = Sm.leaderboardRows(data, E);
  const LB_COLS = Sm.LB_COLS;
  let lbSort = { key: "total", asc: false };
  const renderLeaderboard = () => { $("leaderboard").innerHTML = Sm.leaderboardHtml(LB, lbSort); };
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
      syncUI();
      const rules = readRules();
      renderResults(E.runBacktest(data, rules));
      renderSkill(rules);
      renderLive(rules);
    }, 90);
  }
  const userChanged = () => { if (activePreset) { activePreset = null; renderPresets(); } update(); };
  document.querySelectorAll(".seg-btn[data-set]").forEach((b) => b.addEventListener("click", () => {
    if (b.disabled) return;
    setSeg(b.dataset.set, b.dataset.val);
    userChanged();
  }));
  Object.values(F).forEach((el) => el.addEventListener(el.type === "checkbox" ? "change" : "input", () => { syncUI(); userChanged(); }));
  $("myTokens").addEventListener("input", () => renderLive(readRules()));
  $("token-chips").addEventListener("click", (e) => {
    const c = e.target.closest(".chip");
    if (!c) return;
    const inp = $("myTokens");
    if (!c.dataset.tok) inp.value = "";
    else {
      const set = new Set(inp.value.split(/[\s,]+/).map((x) => x.trim().toUpperCase()).filter(Boolean));
      set.has(c.dataset.tok) ? set.delete(c.dataset.tok) : set.add(c.dataset.tok);
      inp.value = [...set].join(", ");
    }
    renderLive(readRules());
  });
  $("reset").addEventListener("click", () => { activePreset = null; renderPresets(); writeRules(E.DEFAULT_RULES); update(); });
  $("share-current").addEventListener("click", () => shareCard("My rules", E.runBacktest(data, readRules())));

  // tabs and in-page navigation
  const TABS = ["results", "try", "live", "how"];
  function showTab(name, push = true) {
    if (!TABS.includes(name)) name = "results";
    document.querySelectorAll(".tab").forEach((b) => { const on = b.dataset.tab === name; b.classList.toggle("active", on); b.setAttribute("aria-selected", on); });
    document.querySelectorAll(".tab-panel").forEach((p) => (p.hidden = p.id !== "tab-" + name));
    document.body.classList.toggle("on-results", name === "results");
    if (push && location.hash !== "#" + name) history.replaceState(null, "", "#" + name);
    window.scrollTo({ top: 0 });
  }
  document.querySelectorAll(".tab").forEach((btn) => btn.addEventListener("click", () => showTab(btn.dataset.tab)));
  document.addEventListener("click", (e) => {
    const go = e.target.closest("[data-go]");
    if (go) { e.preventDefault(); showTab(go.dataset.go); return; }
    const sc = e.target.closest("[data-scroll]");
    if (sc) { const el = $(sc.dataset.scroll); if (el) el.scrollIntoView({ behavior: "smooth", block: "start" }); }
  });
  window.addEventListener("hashchange", () => showTab(location.hash.slice(1), false));

  // ---------- quick guide ----------
  const guide = $("guide");
  const steps = [...guide.querySelectorAll(".gstep")];
  let gi = 0, lastFocus = null;
  function guideStep(i) {
    gi = Math.max(0, Math.min(steps.length - 1, i));
    steps.forEach((s, k) => (s.hidden = k !== gi));
    [...$("guide-dots").children].forEach((d, k) => d.classList.toggle("on", k === gi));
    $("guide-back").hidden = gi === 0;
    $("guide-skip").hidden = gi === steps.length - 1;
    $("guide-next").textContent = gi === steps.length - 1 ? "Try it now →" : "Next";
  }
  function openGuide() { lastFocus = document.activeElement; guide.hidden = false; guideStep(0); $("guide-next").focus(); }
  function closeGuide() { guide.hidden = true; store.set(GUIDE_KEY, "1"); if (lastFocus && lastFocus.focus) lastFocus.focus(); }
  $("open-guide").addEventListener("click", openGuide);
  $("reopen-guide").addEventListener("click", openGuide);
  $("guide-next").addEventListener("click", () => { if (gi === steps.length - 1) { closeGuide(); showTab("try"); } else guideStep(gi + 1); });
  $("guide-back").addEventListener("click", () => guideStep(gi - 1));
  $("guide-skip").addEventListener("click", closeGuide);
  guide.querySelectorAll("[data-close]").forEach((el) => el.addEventListener("click", closeGuide));
  document.addEventListener("keydown", (e) => {
    if (guide.hidden) return;
    if (e.key === "Escape") closeGuide();
    if (e.key === "ArrowRight") $("guide-next").click();
    if (e.key === "ArrowLeft" && gi > 0) guideStep(gi - 1);
  });

  // ---------- static bits ----------
  function renderUpdated() { $("updated").textContent = Sm.updatedText(data); }
  renderUpdated();
  setInterval(renderUpdated, 60000);
  const dr = data.dataRange;
  const excluded = [...E.excludedTraders(data)].map(traderName);
  $("m-excluded").textContent = excluded.length ? excluded.join(", ") : "none";
  $("m-capdenom").textContent = E.CAP_MIN_DENOM;
  $("m-coverage").textContent = Sm.coverageText(data);
  $("method-facts").innerHTML = [
    ["Data source", "Centaur API v2 (positions, open positions, traders, assets)"],
    ["Date range", `${dr.start.slice(0, 10)} → ${dr.end.slice(0, 10)}`],
    ["History note", dr.note || "—"],
    ["Coverage", `${data.counts.traders} traders · ${data.counts.trades.toLocaleString()} scored calls · ${data.counts.open.toLocaleString()} open now`],
    ["Default fee", `${E.DEFAULT_RULES.feePct.toFixed(2)}% per trade (round trip)`],
    ["95% CI (likely range)", `${E.BOOTSTRAP_RESAMPLES.toLocaleString()} bootstrap resamples of per-trade returns`],
    ["Data generated", data.generatedAt.replace("T", " ").slice(0, 16) + " UTC (refreshes every 30 min)"],
  ].map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join("");
  $("foot-generated").textContent = "generated " + data.generatedAt.slice(0, 16).replace("T", " ") + " UTC";

  renderHero();
  renderAnswers();
  writeRules(E.DEFAULT_RULES);
  update();
  showTab(location.hash.slice(1) || "results", false);
  if (!store.get(GUIDE_KEY)) openGuide();
})();
