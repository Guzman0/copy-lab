// Writes the headline, leaderboard and data facts from public/data.json straight into
// public/index.html, so the page shows real numbers even before (or without) JavaScript.
// Runs in GitHub Actions after build-data; app.js then refreshes the same elements in the browser.
// Usage: node scripts/bake-static.js
"use strict";
const fs = require("fs");
const path = require("path");

const PUB = path.join(__dirname, "..", "public");
const E = require(path.join(PUB, "engine.js"));
const S = require(path.join(PUB, "summary.js"));
const data = JSON.parse(fs.readFileSync(path.join(PUB, "data.json"), "utf8"));
const file = path.join(PUB, "index.html");
let html = fs.readFileSync(file, "utf8");

// Replace the inner content of the element with this id (simple elements only, no nesting of the same tag).
function setInner(id, tag, content) {
  const re = new RegExp(`(<${tag}\\b[^>]*\\bid="${id}"[^>]*>)[\\s\\S]*?(</${tag}>)`);
  if (!re.test(html)) throw new Error(`#${id} <${tag}> not found in index.html`);
  html = html.replace(re, (_, open, close) => open + content + close);
}

// Replace the content between <!--name--> and <!--/name--> markers (for blocks with nested tags).
function setBetween(name, content) {
  const re = new RegExp(`(<!--${name}-->)[\\s\\S]*?(<!--/${name}-->)`);
  if (!re.test(html)) throw new Error(`<!--${name}--> markers not found in index.html`);
  html = html.replace(re, (_, open, close) => open + content + close);
}

const t = S.heroText(data, E);
const gen = data.generatedAt.slice(0, 16).replace("T", " ") + " UTC";
const dr = data.dataRange;

setInner("updated", "span", S.esc(`Updated ${gen} · live data from Centaur`));
setInner("hero-headline", "h1", S.esc(t.headline));
setInner("hero-skill", "p", S.esc(t.skill));
setInner("hero-sub", "p", S.esc(t.sub));
setInner("hero-sides", "p", S.esc(t.sides));
setInner("hero-retest", "p", S.esc(t.retest));
setBetween("answers", S.answersHtml(data, E));
setBetween("strip", S.liveStripHtml(data, E));
setInner("leaderboard", "table", S.leaderboardHtml(S.leaderboardRows(data, E)));
setInner("m-coverage", "span", S.esc(S.coverageText(data)));
setInner("foot-generated", "span", S.esc("generated " + gen));
setInner("method-facts", "dl", [
  ["Data source", "Centaur API v2 (positions, open positions, traders, assets)"],
  ["Date range", `${dr.start.slice(0, 10)} → ${dr.end.slice(0, 10)}`],
  ["Coverage", `${data.counts.traders} traders · ${data.counts.trades.toLocaleString("en-US")} scored calls · ${data.counts.open.toLocaleString("en-US")} open now`],
  ["Data generated", gen],
].map(([k, v]) => `<dt>${S.esc(k)}</dt><dd>${S.esc(v)}</dd>`).join(""));

fs.writeFileSync(file, html);
console.log("Baked into index.html:", t.headline);
