/* The new pages around the picks: home (scores and lines), game center, standings, practice slip, My board, search, alerts.
   Everything shown comes from ESPN's public feeds (scores, DraftKings lines, standings) or from files this site already saves in data/.
   When a feed has no number, the page says so: nothing is filled in. The picks themselves are still in index.html. */
(function () {
  "use strict";
  const O = window.HPOdds, API = "https://site.api.espn.com/apis/", SITE = API + "site/v2/sports/";
  const el = id => document.getElementById(id);
  const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const MIN = 6e4, HOUR = 36e5, DAY = 864e5;

  /* ---------- leagues ---------- */
  // p: ESPN path; lg: this site's own sport letter (picks pages); full: the whole slate for sports where ESPN shows only the top games
  const LEAGUES = {
    nba: { n: "NBA", p: "basketball/nba", lg: "n", props: "basketball/leagues/nba", t: "nba" },
    nfl: { n: "NFL", p: "football/nfl", lg: "l", props: "football/leagues/nfl", t: "fb" },
    nhl: { n: "NHL", p: "hockey/nhl", lg: "h", props: "hockey/leagues/nhl", t: "nhl" },
    mlb: { n: "MLB", p: "baseball/mlb", t: "mlb" },
    cfb: { n: "College football", p: "football/college-football", lg: "c", full: "groups=80&limit=200", t: "col" },
    cbb: { n: "Men's college basketball", p: "basketball/mens-college-basketball", lg: "m", full: "groups=50&limit=400", t: "col" },
    wcbb: { n: "Women's college basketball", p: "basketball/womens-college-basketball", lg: "w", full: "groups=50&limit=400", t: "col" },
    epl: { n: "Premier League", p: "soccer/eng.1", lg: "f", t: "fc" }, ucl: { n: "Champions League", p: "soccer/uefa.champions", lg: "f", t: "fc" },
    liga: { n: "La Liga", p: "soccer/esp.1", lg: "f", t: "fc" }, bund: { n: "Bundesliga", p: "soccer/ger.1", lg: "f", t: "fc" },
    seri: { n: "Serie A", p: "soccer/ita.1", lg: "f", t: "fc" }, lig1: { n: "Ligue 1", p: "soccer/fra.1", lg: "f", t: "fc" }, mls: { n: "MLS", p: "soccer/usa.1", lg: "f", t: "fc" }
  };
  const SPORTS = [["nba", "NBA", ["nba"]], ["nfl", "NFL", ["nfl"]], ["nhl", "NHL", ["nhl"]], ["mlb", "MLB", ["mlb"]], ["cfb", "CFB", ["cfb"]], ["cbb", "CBB", ["cbb"]], ["wcbb", "WCBB", ["wcbb"]], ["fc", "Soccer", ["epl", "ucl", "liga", "bund", "seri", "lig1", "mls"]]];
  const isFc = l => LEAGUES[l].t === "fc";
  const sportOf = l => SPORTS.find(s => s[2].includes(l))[0];

  /* ---------- saved on this device ---------- */
  const store = {
    get(k, d) { try { const v = JSON.parse(localStorage.getItem("hp-ui-" + k)); return v == null ? d : v; } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem("hp-ui-" + k, JSON.stringify(v)); return true; } catch (e) { toast("This browser is out of storage, so that was not saved."); return false; } }
  };
  const PDEF = { theme: "dark", odds: "american", unit: "$", refresh: 30, sports: SPORTS.map(s => s[0]), alerts: { start: false, final: false, move: false }, remind: 0 };
  let prefs = Object.assign({}, PDEF, store.get("prefs", {}));
  if (!Array.isArray(prefs.sports) || !prefs.sports.length) prefs.sports = PDEF.sports.slice();
  prefs.alerts = Object.assign({}, PDEF.alerts, prefs.alerts);
  let favs = store.get("favs", {}), tickets = store.get("tickets", []), limit = store.get("limit", {});
  let slip = Object.assign({ mode: "single", legs: [], stakes: {}, pstake: "" }, store.get("slip", {}));
  const savePrefs = () => store.set("prefs", prefs), saveSlip = () => store.set("slip", slip);

  /* ---------- formats ---------- */
  const time = t => new Date(t).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const dayName = (off, long) => (off === 0 ? "Today" : off === 1 ? "Tomorrow" : off === -1 ? "Yesterday" : new Date(Date.now() + off * DAY).toLocaleDateString([], long ? { weekday: "long", month: "long", day: "numeric" } : { weekday: "short", day: "numeric" }));
  const startDay = t => { const a = new Date(t), b = new Date(); a.setHours(12, 0, 0, 0); b.setHours(12, 0, 0, 0); const n = Math.round((a - b) / DAY); return n >= -1 && n <= 1 ? dayName(n) : a.toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" }); };
  const ymd = d => d.getFullYear() + String(d.getMonth() + 1).padStart(2, "0") + String(d.getDate()).padStart(2, "0");
  const dayOf = off => { const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() + off); return ymd(d); };
  const etDay = t => new Date(t).toLocaleDateString("en-CA", { timeZone: "America/New_York" }).replace(/-/g, "");
  const sign = x => (x > 0 ? "+" : "") + x;
  const price = am => (am == null ? "–" : prefs.odds === "decimal" ? O.toDecimal(am).toFixed(2) : sign(am));
  const money = x => { const a = Math.abs(x).toLocaleString([], { minimumFractionDigits: 2, maximumFractionDigits: 2 }); return (x < 0 ? "-" : "") + (prefs.unit === "$" ? "$" + a : a + " units"); };
  const pct = p => Math.round(p * 100) + "%";
  const until = ms => { const m = Math.max(0, Math.round(ms / MIN)); return m < 1 ? "now" : m < 60 ? m + " min" : m < 1440 ? Math.floor(m / 60) + " h " + (m % 60) + " min" : Math.floor(m / 1440) + " d " + Math.floor((m % 1440) / 60) + " h"; };
  const icon = (n, c) => `<svg class="i ${c || ""}" aria-hidden="true"><use href="#i-${n}"/></svg>`;
  const okLogo = u => (/^https:\/\/a\.espncdn\.com\//.test(u || "") ? u : "");
  const isDark = () => prefs.theme === "dark" || (prefs.theme === "system" && matchMedia("(prefers-color-scheme:dark)").matches);
  // college logos come in a version for dark backgrounds (black marks would vanish); the featured cards are always dark
  const logo = (t, s, dk) => (t.logo ? `<img src="${esc((dk || isDark() ? t.logo.replace("/ncaa/500/", "/ncaa/500-dark/") : t.logo).replace(/^https:\/\/a\.espncdn\.com\/i\//, "https://a.espncdn.com/combiner/i?img=/i/") + (t.logo.includes("combiner") ? "" : `&w=${s * 2}&h=${s * 2}`))}" width="${s}" height="${s}" alt="" loading="lazy" decoding="async">` : `<span class="nolg" style="width:${s}px;height:${s}px" aria-hidden="true">${esc((t.ab || "?").slice(0, 3))}</span>`);

  function toast(msg) {
    const b = el("toasts"), d = document.createElement("div");
    d.className = "toast"; d.textContent = msg; b.appendChild(d); while (b.children.length > 3) b.firstChild.remove();
    setTimeout(() => d.remove(), 6000);
  }
  // draws only when something changed, and gives the keyboard focus back to the same control
  const drawn = new WeakMap();
  function put(node, html, hide) {
    if (!node) return; node.hidden = !!hide; if (drawn.get(node) === html) return;
    const a = document.activeElement, k = a && node.contains(a) && a.dataset ? a.dataset.k : null, val = k && a.tagName === "INPUT" ? a.selectionStart : null;
    const open = [...node.querySelectorAll("details[data-d]")].map(d => [d.dataset.d, d.open]);
    node.innerHTML = html; drawn.set(node, html);
    open.forEach(([d, o]) => { const n = node.querySelector(`details[data-d="${CSS.escape(d)}"]`); if (n) n.open = o; });
    if (k) { const n = node.querySelector(`[data-k="${CSS.escape(k)}"]`); if (n) { n.focus({ preventScroll: true }); if (val != null) try { n.setSelectionRange(val, val); } catch (e) { } } }
  }

  /* ---------- requests: one at a time per address, with a time limit ---------- */
  const flying = {};
  function getJSON(u) {
    if (flying[u]) return flying[u];
    const c = new AbortController(), t = setTimeout(() => c.abort(), 15000), ask = () => fetch(u, { signal: c.signal }).then(r => { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); });
    // ESPN now and then answers a good address with an error once, so it is asked a second time
    return flying[u] = ask().catch(e => { if (e.name === "AbortError" || !u.startsWith("https:")) throw e; return new Promise(ok => setTimeout(ok, 800)).then(ask); }).finally(() => { clearTimeout(t); delete flying[u]; });
  }

  /* ---------- scoreboard ---------- */
  // one side of one market: {line, odds, oline, oodds}; null when the book has no price
  function side(s, noLine) {
    if (!s) return null; const c = s.close || {}, o = s.open || {}, odds = O.parseOdds(c.odds), line = noLine ? null : O.parseLine(c.line);
    if (odds == null || (!noLine && line == null)) return null;
    return { line, odds, oline: noLine ? null : O.parseLine(o.line), oodds: O.parseOdds(o.odds) };
  }
  function readOdds(o) {
    if (!o) return null; const m = o.moneyline || {}, p = o.pointSpread || {}, t = o.total || {};
    const r = { book: ((o.provider || {}).name || "Sportsbook").replace("Draft Kings", "DraftKings"), ml: { a: side(m.away, 1), h: side(m.home, 1), d: side(m.draw, 1) }, sp: { a: side(p.away), h: side(p.home) }, to: { o: side(t.over), u: side(t.under) } };
    return [r.ml.a, r.ml.h, r.sp.a, r.sp.h, r.to.o, r.to.u].some(Boolean) ? r : null;
  }
  const hex = c => (/^[0-9a-f]{6}$/i.test(c || "") ? "#" + c : null);
  function readTeam(c, lg) {
    const t = c.team || {}, rk = (c.curatedRank || {}).current, rec = (c.records || []).find(r => r.type === "total") || (c.records || [])[0];
    return { id: String(t.id), lg, ab: t.abbreviation || "", n: t.displayName || t.name || "TBD", short: t.shortDisplayName || t.displayName || "TBD", logo: okLogo(t.logo), col: hex(t.color), rec: rec ? rec.summary : "", rank: rk > 0 && rk <= 25 ? rk : null, score: c.score == null || c.score === "" ? null : Number(c.score), win: !!c.winner };
  }
  function readGame(e, lg) {
    const c = (e.competitions || [])[0]; if (!c) return null; const H = (c.competitors || []).find(x => x.homeAway === "home"), A = (c.competitors || []).find(x => x.homeAway === "away"); if (!H || !A) return null;
    const st = e.status || c.status || {}, ty = st.type || {}, name = ty.name || "", br = c.broadcasts || [], nat = br.filter(b => b.market === "national").flatMap(b => b.names || []);
    const off = /POSTPONED|CANCEL|SUSPENDED|ABANDON|FORFEIT/.test(name);
    return { gk: lg + ":" + e.id, lg, id: String(e.id), start: Date.parse(e.date), tbd: c.timeValid === false, state: ty.state || "pre", off, detail: ty.shortDetail || ty.description || "", done: ty.state === "post" && !!ty.completed && !off,
      reg: !isFc(lg) || /^STATUS_(FULL_TIME|FINAL)$/.test(name),   // soccer bets count 90 minutes, so extra-time scores are not graded by themselves
      nat, tv: (nat.length ? nat : br.flatMap(b => b.names || [])).slice(0, 2).join(", "), note: ((c.notes || [])[0] || {}).headline || "", venue: (c.venue || {}).fullName || "", neutral: !!c.neutralSite, a: readTeam(A, lg), h: readTeam(H, lg), o: readOdds((c.odds || []).find(Boolean)) };
  }
  const B = {};   // "nba|20261229" -> {at, tried, err, games}
  try { const s = JSON.parse(sessionStorage.getItem("hp-ui-board")); if (s) Object.keys(s).forEach(k => { if (Date.now() - s[k].at < 12 * HOUR) B[k] = s[k]; }); } catch (e) { }
  const bkey = (lg, day, full) => lg + (full ? "!" : "") + "|" + day;
  const allGames = () => { const m = new Map(); Object.values(B).sort((x, y) => x.at - y.at).forEach(b => b.games.forEach(g => m.set(g.gk, g))); return m; };
  const flash = {};   // price that just changed: "gk|mk|side" -> {d, t}
  async function loadBoard(k, force) {
    const b = B[k], [l, day] = k.split("|"), full = l.endsWith("!"), lg = l.replace("!", ""), L = LEAGUES[lg];
    if (!force && b && Date.now() - Math.max(b.at || 0, b.tried || 0) < 10000) return;
    const box = B[k] = b || { at: 0, games: [] }; box.tried = Date.now();
    try {
      const j = await getJSON(SITE + L.p + "/scoreboard?dates=" + day + (full && L.full ? "&" + L.full : ""));
      if (!j || !Array.isArray(j.events)) throw new Error("no games list");
      const games = j.events.map(e => { try { return readGame(e, lg); } catch (x) { return null; } }).filter(Boolean).sort((x, y) => x.start - y.start), old = new Map(box.games.map(g => [g.gk, g]));
      games.forEach(g => { const p = old.get(g.gk); if (p) compare(p, g); });
      box.games = games; box.at = Date.now(); box.err = null;
    } catch (e) { box.err = e.name === "AbortError" ? "took too long" : /HTTP/.test(e.message) ? "answered with an error" : "could not be reached"; }
  }
  function compare(p, g) {
    if (p.o && g.o && g.state === "pre") [["ml", "a"], ["ml", "h"], ["ml", "d"], ["sp", "a"], ["sp", "h"], ["to", "o"], ["to", "u"]].forEach(([m, s]) => {
      const x = p.o[m][s], y = g.o[m][s]; if (!x || !y || (x.odds === y.odds && x.line === y.line)) return;
      flash[g.gk + "|" + m + "|" + s] = { d: x.line !== y.line ? (y.line > x.line ? "up" : "dn") : (O.toDecimal(y.odds) > O.toDecimal(x.odds) ? "up" : "dn"), t: Date.now() };
    });
    alertsFor(p, g);
  }
  const saveBoard = () => { try { const d = [dayOf(0), dayOf(1)], s = {}; Object.keys(B).forEach(k => { if (B[k].at && d.includes(k.split("|")[1]) && !k.includes("!")) s[k] = { at: B[k].at, games: B[k].games }; }); sessionStorage.setItem("hp-ui-board", JSON.stringify(s)); } catch (e) { } };

  /* ---------- home ---------- */
  const H = { day: 0, sport: "all", more: {}, ready: false };
  const homeLeagues = () => (H.sport === "all" ? SPORTS.filter(s => prefs.sports.includes(s[0])) : SPORTS.filter(s => s[0] === H.sport)).flatMap(s => s[2]);
  const keysFor = off => homeLeagues().map(l => bkey(l, dayOf(off), H.sport !== "all" && LEAGUES[l].full));
  const gamesOf = off => keysFor(off).flatMap(k => (B[k] ? B[k].games : []));
  const settled = off => keysFor(off).every(k => B[k] && (B[k].at || B[k].err));
  const open = g => g.state === "pre" && !g.off && g.start > Date.now() - 10 * MIN;
  // late in the day little is left, so tomorrow's games join in
  const thin = () => H.day === 0 && settled(0) && gamesOf(0).filter(g => open(g) || g.state === "in").length < 3;
  const wanted = () => keysFor(H.day).concat(thin() ? keysFor(1) : []);
  async function pool(keys, force) { const q = keys.slice(); await Promise.all([1, 2, 3, 4, 5, 6].map(async () => { while (q.length) { await loadBoard(q.shift(), force); draw(); } })); }
  let busy = false;
  async function refresh(force, asked) {   // asked: the visitor changed the day or sport, so it does not wait for a refresh already under way
    if (busy && !force && !asked) return; busy = true;
    try { await pool(wanted().filter(k => force || due(k)), force); if (thin()) await pool(keysFor(1).filter(k => force || due(k)), false); } finally { busy = false; }
    saveBoard(); draw(); drawSlip(); if (dlg.open && GC) drawGame(); loadPicks();
  }
  // how often one league is asked again: live games at the chosen speed, close to the start every minute, otherwise every 5 minutes
  function due(k) {
    const b = B[k]; if (!b || !b.at) return !b || Date.now() - (b.tried || 0) > MIN; if (b.err && Date.now() - b.tried < MIN) return false;
    if (!prefs.refresh) return false; const now = Date.now(), live = b.games.some(g => g.state === "in" || (open(g) && g.start < now)), soon = b.games.some(g => open(g) && g.start - now < 15 * MIN), left = b.games.some(g => open(g));
    return now - b.at >= (live ? prefs.refresh * 1000 : soon ? MIN : left || !b.games.length ? 5 * MIN : 30 * MIN) - 500;
  }
  const isFav = t => !!favs[t.lg + ":" + t.id];
  const star = t => `<button type="button" class="star${isFav(t) ? " on" : ""}" data-fav="${esc(t.lg + ":" + t.id)}" data-k="fav-${esc(t.lg + t.id)}" aria-pressed="${isFav(t)}" aria-label="${isFav(t) ? "Remove" : "Add"} ${esc(t.n)} ${isFav(t) ? "from" : "to"} favorites">${icon("star")}</button>`;
  const winPct = t => { const m = /^(\d+)-(\d+)/.exec(t.rec); return m && +m[1] + +m[2] ? +m[1] / (+m[1] + +m[2]) : .5; };
  // featured order: your teams, then live games, national TV, ranked teams and good records (ESPN does not say how popular a game is)
  const worth = g => (isFav(g.a) || isFav(g.h) ? 100 : 0) + (g.state === "in" ? 30 : 0) + (g.nat.length ? 18 : 0) + [g.a, g.h].reduce((s, t) => s + (t.rank ? 14 - t.rank * .3 : 0) + winPct(t) * 14, 0) + (g.note ? 6 : 0) + (g.o ? 5 : 0);

  const MK = { sp: "Spread", to: "Total", ml: "Moneyline", prop: "Player prop" };
  function legOf(g, mk, s) {
    const q = g.o && g.o[mk] && g.o[mk][s]; if (!q) return null; const t = s === "h" ? g.h : g.a;
    return { k: g.gk + "|" + mk + "|" + s, gk: g.gk, lg: g.lg, mk, side: s, line: q.line, odds: q.odds, three: !!(g.o.ml && g.o.ml.d), start: g.start, game: g.a.ab + " @ " + g.h.ab,
      name: mk === "ml" ? (s === "d" ? "Draw" : t.short) : mk === "sp" ? t.short + " " + (q.line === 0 ? "PK" : sign(q.line)) : (s === "o" ? "Over " : "Under ") + q.line };
  }
  function oddsBtn(g, mk, s) {
    const l = legOf(g, mk, s), q = l && g.o[mk][s]; if (!l) return `<span class="ob none" aria-label="No ${MK[mk].toLowerCase()} posted">–</span>`;
    const f = flash[l.k], fl = f && Date.now() - f.t < 45000 ? " fl-" + f.d : "", on = slip.legs.some(x => x.k === l.k), moved = q.oline != null && q.oline !== q.line, pm = !moved && q.oodds != null && q.oodds !== q.odds;
    const d = moved ? (q.line > q.oline ? "up" : "dn") : pm ? (O.toDecimal(q.odds) > O.toDecimal(q.oodds) ? "up" : "dn") : "";
    const was = q.oodds == null ? "" : `opened ${q.oline != null ? (mk === "sp" ? sign(q.oline) : q.oline) + " at " : ""}${price(q.oodds)}`, main = mk === "ml" ? "" : `<b>${mk === "to" ? (s === "o" ? "O " : "U ") + q.line : q.line === 0 ? "PK" : sign(q.line)}</b>`;
    return `<button type="button" class="ob${on ? " on" : ""}${fl}" data-add="${esc(l.k)}" data-k="${esc(l.k)}" aria-pressed="${on}" title="${esc(was)}" aria-label="${esc(`${l.name} ${MK[mk]} at ${price(q.odds)}${was && d ? ", " + was : ""}`)}">${main}<span class="${mk === "ml" ? "ml" : "px"}">${price(q.odds)}</span>${d ? `<i class="mv ${d}" aria-hidden="true"></i>` : ""}</button>`;
  }
  const rank = t => (t.rank ? `<small class="rk">${t.rank}</small> ` : "");
  const teamLine = (t, g, sc, dk) => `<span class="tm${g.done && !t.win ? " lost" : ""}">${logo(t, 24, dk)}<span class="tn">${rank(t)}${esc(t.short)}${t.rec ? ` <small>${esc(t.rec)}</small>` : ""}</span>${sc && t.score != null ? `<b class="sc">${t.score}</b>` : ""}</span>`;
  const when = g => (g.off ? esc(g.detail) : g.state === "in" ? `<span class="live">Live</span> ${esc(g.detail)}` : g.state === "post" ? esc(g.detail) : g.tbd ? "Time to be set" : time(g.start));

  function lineRow(g) {
    const d = g.o && g.o.ml.d;
    return `<article class="lr"><div class="lt"><button type="button" class="gopen" data-game="${g.gk}" data-k="g-${g.gk}" aria-label="${esc(`${g.a.n} at ${g.h.n}, game center`)}"><span class="lw">${when(g)}${g.tv ? ` · ${esc(g.tv)}` : ""}</span>${teamLine(g.a, g)}${teamLine(g.h, g)}${d ? '<span class="tm dr">Draw</span>' : ""}</button></div>
<div class="oc">${oddsBtn(g, "sp", "a")}${oddsBtn(g, "sp", "h")}</div><div class="oc">${oddsBtn(g, "to", "o")}${oddsBtn(g, "to", "u")}</div><div class="oc">${oddsBtn(g, "ml", "a")}${oddsBtn(g, "ml", "h")}${d ? oddsBtn(g, "ml", "d") : ""}</div></article>`;
  }
  function boardHtml(list, title) {
    const by = {}; list.forEach(g => (by[g.lg] = by[g.lg] || []).push(g));
    return Object.keys(LEAGUES).filter(l => by[l]).map(l => { const k = title + l, all = by[l], n = H.more[k] || H.sport !== "all" ? all.length : 4;
      return `<div class="card lb"><div class="lh"><h3>${esc(LEAGUES[l].n)}${LEAGUES[l].full && H.sport === "all" ? " <small>top games</small>" : ""}</h3><span>Spread</span><span>Total</span><span>${isFc(l) ? "Winner" : "Money"}</span></div>${all.slice(0, n).map(lineRow).join("")}${all.length > n ? `<button type="button" class="wide-b" data-more="${esc(k)}">Show ${all.length - n} more</button>` : ""}</div>`; }).join("");
  }
  const tile = g => `<button type="button" class="tile" data-game="${g.gk}" data-k="t-${g.gk}"><span class="lw">${when(g)}<em>${esc(H.sport === "all" ? LEAGUES[g.lg].n.replace("college basketball", "CBB").replace("College football", "CFB") : g.tv)}</em></span>${teamLine(g.a, g, g.state !== "pre")}${teamLine(g.h, g, g.state !== "pre")}</button>`;
  // both sides' chances by the moneyline with the book's margin taken out
  function chance(g) { const m = g.o && g.o.ml; if (!m || !m.a || !m.h || (isFc(g.lg) && !m.d)) return null; const p = O.noVig([m.a.odds, m.h.odds].concat(m.d ? [m.d.odds] : [])); return { a: p[0], h: p[1], d: p[2] }; }
  const chanceBar = (g, c) => `<div class="cb"><span>${esc(g.a.ab)} ${pct(c.a)}</span>${c.d ? `<span>Draw ${pct(c.d)}</span>` : ""}<span>${esc(g.h.ab)} ${pct(c.h)}</span><i aria-hidden="true"><b style="width:${c.a * 100}%"></b>${c.d ? `<u style="width:${c.d * 100}%"></u>` : ""}</i></div>`;
  function heroMain(g) {
    const c = chance(g), t = x => `<div class="ht">${logo(x, 72, 1)}<b>${rank(x)}${esc(x.short)}</b><small>${esc(x.rec)}</small></div>`, far = startDay(g.start) !== "Today";
    const mid = g.state === "pre" ? `<b class="hv">${g.tbd ? "TBD" : time(g.start)}</b><small>${g.start > Date.now() ? "Starts in " + until(g.start - Date.now()) : "Starting"}</small>` : `<b class="hv">${g.a.score} – ${g.h.score}</b><small>${esc(g.detail)}</small>`;
    return `<article class="hm" style="--ca:${g.a.col || "#26324a"};--ch:${g.h.col || "#3a2a22"}"><div class="hk"><span class="tag">${g.state === "in" ? '<span class="live">Live</span>' : g.state === "post" ? "Final" : isFav(g.a) || isFav(g.h) ? "Your team" : far ? startDay(g.start) : "Featured"}</span><span>${esc(LEAGUES[g.lg].n)}${g.note ? " · " + esc(g.note) : ""}${g.tv ? " · " + esc(g.tv) : ""}</span></div>
<div class="hs">${t(g.a)}<div class="hmid">${mid}</div>${t(g.h)}</div>${g.state === "pre" && c ? chanceBar(g, c) : ""}
${g.state === "pre" && g.o ? `<div class="ho">${[["sp", "a", "h"], ["to", "o", "u"], ["ml", "a", "h"]].map(([m, x, y]) => `<div><small>${MK[m]}</small><div>${oddsBtn(g, m, x)}${oddsBtn(g, m, y)}</div></div>`).join("")}</div>` : ""}
<button type="button" class="hb" data-game="${g.gk}" data-k="h-${g.gk}">Open game center</button></article>`;
  }
  const heroSide = g => `<button type="button" class="hside" data-game="${g.gk}" data-k="hs-${g.gk}" style="--ca:${g.a.col || "#26324a"};--ch:${g.h.col || "#3a2a22"}"><span class="lw">${startDay(g.start) !== "Today" && g.state === "pre" ? startDay(g.start) + " " : ""}${when(g)}<em>${esc(LEAGUES[g.lg].n)}</em></span>${teamLine(g.a, g, g.state !== "pre", 1)}${teamLine(g.h, g, g.state !== "pre", 1)}${g.o && g.o.sp.h ? `<span class="hl">${esc(g.h.ab)} ${sign(g.o.sp.h.line)}${g.o.to.o ? ` · Total ${g.o.to.o.line}` : ""}</span>` : ""}</button>`;

  function draw() {
    if (document.body.dataset.tab !== "home" || document.hidden) return;
    put(el("h-days"), [-1, 0, 1, 2, 3, 4, 5, 6].map(n => `<button type="button" data-day="${n}" data-k="d${n}" aria-pressed="${H.day === n}">${dayName(n)}</button>`).join(""));
    put(el("h-sports"), [["all", "All sports"]].concat(SPORTS.filter(s => prefs.sports.includes(s[0]) || H.sport === s[0])).map(s => { const live = s[2] ? s[2].reduce((n, l) => n + (B[bkey(l, dayOf(0))] || { games: [] }).games.filter(g => g.state === "in").length, 0) : 0;
      return `<button type="button" data-sport="${s[0]}" data-k="s${s[0]}" aria-pressed="${H.sport === s[0]}">${s[1]}${live ? ` <span class="lvn">${live} live</span>` : ""}</button>`; }).join(""));
    const add = thin(), today = gamesOf(H.day), next = add ? gamesOf(1) : [], keys = wanted(), bad = keys.filter(k => B[k] && B[k].err), ats = keys.map(k => B[k] && B[k].at).filter(Boolean), loading = !settled(H.day);
    put(el("h-fresh"), (ats.length ? `Updated ${new Date(Math.max(...ats)).toLocaleTimeString([], { hour: "numeric", minute: "2-digit", second: "2-digit" })}` : "Loading games…") + ` <button type="button" class="lnk" data-act="refresh" data-k="rf">Refresh</button>`);
    put(el("h-note"), bad.length ? `<p class="warnbox">${esc([...new Set(bad.map(k => LEAGUES[k.split("|")[0].replace("!", "")].n))].join(", "))}: ESPN ${esc(B[bad[0]].err)}. ${bad.some(k => B[k].at) ? `Showing what was loaded at ${time(Math.min(...bad.filter(k => B[k].at).map(k => B[k].at)))}.` : "Those games are missing below."} <button type="button" class="lnk" data-act="refresh">Try again</button></p>` : "", !bad.length);
    const cand = today.filter(g => open(g) || g.state === "in").concat(next.filter(open)).sort((x, y) => worth(y) - worth(x)), top = cand.length ? cand.slice(0, 3) : today.filter(g => g.done).sort((x, y) => worth(y) - worth(x)).slice(0, 3);
    put(el("h-hero"), !top.length && loading ? '<div class="sk big"></div><div class="sk"></div><div class="sk"></div>' : top.length ? heroMain(top[0]) + (top.length > 1 ? `<div class="hsides">${top.slice(1).map(heroSide).join("")}</div>` : "") : `<div class="card none-b"><h2>No games ${H.day === 0 ? "today" : "on this day"}</h2><p>${H.sport === "mlb" ? "Baseball is out of season. Standings show the last season." : "Try another day or sport above."}</p></div>`);
    const live = today.filter(g => g.state === "in").sort((x, y) => worth(y) - worth(x));
    put(el("h-live"), `<div class="sh"><h2><span class="live">Live</span> now</h2><p>Lines close when a game starts. This feed has no live betting prices.</p></div><div class="tiles">${live.map(tile).join("")}</div>`, !live.length);
    const pre = today.filter(open), nx = next.filter(open), b = nx.concat(pre).find(g => g.o);
    put(el("h-board"), (pre.length ? `<div class="sh"><h2>${H.day === 0 ? "Coming up today" : dayName(H.day, 1)}</h2><p>${b ? `Pregame lines from ${esc(b.o.book)}. <i class="mv up"></i><i class="mv dn"></i> moved since opening.` : "No lines posted yet."}</p></div>${boardHtml(pre, "a")}` : "") + (nx.length ? `<div class="sh"><h2>Tomorrow</h2><p>${b && !pre.length ? `Pregame lines from ${esc(b.o.book)}. <i class="mv up"></i><i class="mv dn"></i> moved since opening.` : ""}</p></div>${boardHtml(nx, "b")}` : "") || (loading ? '<div class="sk"></div><div class="sk"></div>' : today.length ? '<p class="empty">No more games to come here. Pick a later day above for the next ones.</p>' : ""));
    const mv = pre.concat(nx).map(g => { const m = g.o && g.o.ml; if (!m || !m.a || !m.h || m.d || m.a.oodds == null || m.h.oodds == null) return null; const now = O.noVig([m.a.odds, m.h.odds])[1], was = O.noVig([m.a.oodds, m.h.oodds])[1], up = now > was; return { g, d: Math.abs(now - was), t: up ? g.h : g.a, now: up ? now : 1 - now, was: up ? was : 1 - was }; }).filter(x => x && x.d >= .02).sort((x, y) => y.d - x.d).slice(0, 6);
    put(el("h-moves"), `<div class="sh"><h2>Biggest line moves</h2><p>Win chance from the moneyline, at opening and now, with the book's margin taken out.</p></div><div class="card mvs">${mv.map(x => `<button type="button" class="mvr" data-game="${x.g.gk}" data-k="m-${x.g.gk}">${logo(x.t, 24)}<span><b>${esc(x.t.short)}</b> <small>${esc(x.g.a.ab)} @ ${esc(x.g.h.ab)}, ${esc(LEAGUES[x.g.lg].n)}</small></span><span class="mvn">${pct(x.was)} <span aria-label="to">→</span> <b>${pct(x.now)}</b></span></button>`).join("")}</div>`, !mv.length);
    const fin = today.filter(g => g.state === "post" || g.off).sort((x, y) => worth(y) - worth(x)), fn = H.more.fin ? fin.length : 8;
    put(el("h-final"), `<div class="sh"><h2>Results</h2><p>${fin.length} game${fin.length === 1 ? "" : "s"}</p></div><div class="tiles">${fin.slice(0, fn).map(tile).join("")}</div>${fin.length > fn ? `<button type="button" class="wide-b" data-more="fin">Show all ${fin.length} results</button>` : ""}`, !fin.length);
    drawFavs(); drawPicks();
  }
  function drawFavs() {
    const L = Object.values(favs), G = [...allGames().values()].filter(g => g.start > Date.now() - 18 * HOUR || g.state === "in").sort((x, y) => x.start - y.start);
    put(el("h-favs"), `<div class="sh"><h2>Your teams</h2><p><button type="button" class="lnk" data-act="search">Add a team</button></p></div><div class="tiles">${L.map(t => { const m = G.filter(g => [g.a, g.h].some(x => x.lg === t.lg && x.id === t.id)), g = m.find(x => x.state === "in") || m.find(open) || m[m.length - 1];
      return g ? tile(g) : `<div class="tile still"><span class="lw">${esc(LEAGUES[t.lg] ? LEAGUES[t.lg].n : "")}</span><span class="tm">${logo(t, 24)}<span class="tn">${esc(t.n)}</span></span><small>No game in the days loaded</small></div>`; }).filter((x, i, a) => a.indexOf(x) === i).join("")}</div>`, !L.length);
  }

  /* ---------- the site's own player picks, from the hourly files in data/track ---------- */
  let TR = { at: 0, day: "", d: {} };
  async function loadPicks() {
    const day = new Date().toLocaleDateString("en-CA"); if (TR.day === day && Date.now() - TR.at < 20 * MIN) return; TR = { at: Date.now(), day, d: TR.day === day ? TR.d : {} };
    const lgs = [...new Set(homeLeagues().filter(l => LEAGUES[l].lg && (B[bkey(l, dayOf(0))] || { games: [] }).games.some(open)).map(l => LEAGUES[l].lg))];
    await Promise.all(lgs.map(async l => { try { TR.d[l] = await getJSON(`data/track/${l}/${day}.json?t=${Math.floor(Date.now() / 6e5)}`); } catch (e) { } })); drawPicks();
  }
  function drawPicks() {
    const N = { n: "NBA", h: "NHL", l: "NFL", c: "CFB", m: "CBB", w: "WCBB", f: "Soccer" }, rows = [];
    if (H.day === 0) Object.keys(TR.d).forEach(l => { const T = TR.d[l]; if (!T || !T.polls || (H.sport !== "all" && !homeLeagues().some(x => LEAGUES[x].lg === l))) return;
      T.polls.forEach(p => { if (!p.posted) return; /* not posted by Real: the line is only a guess */ const r = p.r.find(r => r[8] !== "out" && r[8] !== "wait" && T.games[r[2]] && Date.parse(T.games[r[2]].s) > Date.now()); if (r) rows.push({ l, p, r, g: T.games[r[2]], at: Date.parse(T.at) }); }); });
    rows.sort((x, y) => (y.r[11] || 0) - (x.r[11] || 0));
    put(el("h-picks"), rows.length ? `<div class="sh"><h2>Our top player picks</h2><p>Best expected karma in each of Real's daily polls. Saved ${time(Math.min(...rows.map(r => r.at)))}.</p></div><div class="tiles">${rows.slice(0, 6).map(x => `<button type="button" class="tile pk" data-league="${x.l}" data-to="psp" data-k="p-${x.l}${esc(x.p.stat)}"><span class="lw">${esc(x.p.k + "+ " + x.p.stat.toLowerCase())}<em>${N[x.l]}</em></span><b>${esc(x.r[0])}</b><small>${esc(x.g.aa || x.g.a)} @ ${esc(x.g.ha || x.g.h)}, ${time(Date.parse(x.g.s))}</small><span class="pkn"><span><b>${pct(x.r[3])}</b> to hit</span><span><b>${Math.round(x.r[10])}</b> karma if it hits</span></span></button>`).join("")}</div>` : "", !rows.length);
  }

  /* ---------- game center ---------- */
  let GC = null;
  const dlg = el("dlg-game");
  function openGame(gk) { const g = allGames().get(gk); if (!g) return; GC = { gk, tab: "lines", sum: null, err: null, props: null }; if (!dlg.open) dlg.showModal(); drawGame(); loadGame(); }
  async function loadGame() {
    const me = GC, g = allGames().get(me.gk);
    try { me.sum = await getJSON(SITE + LEAGUES[g.lg].p + "/summary?event=" + g.id); me.at = Date.now(); me.err = null; } catch (e) { me.err = "Could not load this game's details. The score and lines above are from the last update."; }
    if (GC === me && dlg.open) drawGame();
  }
  const tbl = (head, rows, cls) => `<div class="wrap"><table class="${cls || ""}"><thead><tr>${head.map(h => `<th scope="col">${h}</th>`).join("")}</tr></thead><tbody>${rows.map(r => `<tr>${r.map((c, i) => (i ? `<td>${c}</td>` : `<th scope="row">${c}</th>`)).join("")}</tr>`).join("")}</tbody></table></div>`;
  function drawGame() {
    const g = allGames().get(GC.gk), S = GC.sum; if (!g) return;
    const pre = open(g), hasProps = pre && LEAGUES[g.lg].props, tabs = [["lines", "Lines"], ["stats", "Stats"]].concat(hasProps ? [["props", "Player props"]] : [], [["inj", "Injuries"], ["form", "Recent form"]]);
    const t = x => `<div class="ht">${logo(x, 64, 1)}<b>${rank(x)}${esc(x.n)}</b><small>${esc(x.rec)}</small>${star(x)}</div>`;
    let body = "";
    if (GC.tab === "lines") body = linesHtml(g, S); else if (GC.tab === "props") body = propsHtml(g);
    else if (!S) body = GC.err ? `<p class="warnbox">${GC.err} <button type="button" class="lnk" data-act="gcretry">Try again</button></p>` : '<div class="sk"></div>';
    else body = GC.tab === "stats" ? statsHtml(g, S) : GC.tab === "inj" ? injHtml(g, S) : formHtml(g, S);
    put(dlg, `<div class="hm gc" style="--ca:${g.a.col || "#26324a"};--ch:${g.h.col || "#3a2a22"}"><div class="hk"><span class="tag">${g.state === "in" ? '<span class="live">Live</span>' : g.state === "post" ? "Final" : "Pregame"}</span><span>${esc(LEAGUES[g.lg].n)}${g.venue ? " · " + esc(g.venue) : ""}${g.tv ? " · " + esc(g.tv) : ""}</span><button type="button" class="ic cl" data-act="close" data-k="close" aria-label="Close">${icon("x")}</button></div>
<div class="hs">${t(g.a)}<div class="hmid">${g.state === "pre" ? `<b class="hv">${g.tbd ? "TBD" : time(g.start)}</b><small>${new Date(g.start).toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" })}</small>` : `<b class="hv">${g.a.score} – ${g.h.score}</b><small>${esc(g.detail)}</small>`}</div>${t(g.h)}</div></div>
<div class="chips gt" role="group" aria-label="Game center sections">${tabs.map(([k, n]) => `<button type="button" data-gt="${k}" data-k="gt${k}" aria-pressed="${GC.tab === k}">${n}</button>`).join("")}</div><div class="gb">${body}</div>
<div class="gf">${GC.at ? `Details updated ${time(GC.at)}. ` : ""}Source: ESPN.${LEAGUES[g.lg].lg ? ` <button type="button" class="lnk" data-league="${LEAGUES[g.lg].lg}" data-to="today">See our ${esc(LEAGUES[g.lg].t === "fc" ? "soccer" : LEAGUES[g.lg].n)} picks</button>` : ""}</div>`);
  }
  function linescore(g, S) {
    const c = ((((S || {}).header || {}).competitions || [])[0] || {}).competitors || [], q = s => (c.find(x => x.homeAway === s) || {}).linescores || [], a = q("away"), h = q("home"), n = Math.max(a.length, h.length); if (!n || g.state === "pre") return "";
    const col = i => (isFc(g.lg) ? ["1st half", "2nd half", "Extra 1", "Extra 2"][i] || i + 1 : LEAGUES[g.lg].t === "nhl" ? (i > 2 ? "OT" : i + 1) : g.lg === "cbb" && i > 1 ? "OT" : /nba|wcbb|nfl|cfb/.test(g.lg) && i > 3 ? "OT" : i + 1), r = (t, x) => [esc(t.ab), ...Array.from({ length: n }, (_, i) => esc((x[i] || {}).displayValue || "–")), `<b>${t.score}</b>`];
    return tbl(["Team", ...Array.from({ length: n }, (_, i) => col(i)), "Total"], [r(g.a, a), r(g.h, h)], "ctr");
  }
  function linesHtml(g, S) {
    const pre = open(g), o = pre ? g.o : readOdds(((S || {}).pickcenter || []).find(Boolean)) || g.o; let h = linescore(g, S);
    const wp = S && g.state === "in" && (S.winprobability || []).slice(-1)[0];
    if (wp && isFinite(wp.homeWinPercentage)) { const x = { h: wp.homeWinPercentage, a: 1 - wp.homeWinPercentage - (wp.tiePercentage || 0) }; h += `<h3>Win chance right now, by ESPN</h3>${chanceBar(g, x)}`; }
    if (!o) return h + `<p class="empty">${S || pre ? "No sportsbook lines in ESPN's feed for this game." : GC.err ? GC.err : "Loading…"}</p>`;
    const f = (q, m) => (!q || q.odds == null ? "–" : `${m === "ml" || q.line == null ? "" : (m === "sp" ? (q.line === 0 ? "PK" : sign(q.line)) : q.line) + " "}<small>${price(q.odds)}</small>`), was = q => q && { line: q.oline, odds: q.oodds }, G = Object.assign({}, g, { o });
    const rows = [["sp", "a", g.a.short], ["sp", "h", g.h.short], ["to", "o", "Over"], ["to", "u", "Under"], ["ml", "a", g.a.short], ["ml", "h", g.h.short]].concat(o.ml.d ? [["ml", "d", "Draw"]] : []);
    h += `<h3>${esc(o.book)} ${pre ? "pregame lines" : "closing lines"}</h3>${pre ? "" : '<p class="empty">This game has started, so these are the last pregame prices. Live prices are not available here.</p>'}` + ["sp", "to", "ml"].map(m => `<h4>${MK[m]}</h4>` + tbl(["Side", "Opened", pre ? "Now" : "Closed"].concat(pre ? [""] : []), rows.filter(r => r[0] === m).map(([, s, n]) => { const q = o[m][s]; return [esc(n), f(was(q), m), f(q, m)].concat(pre ? [oddsBtn(G, m, s)] : []); }), "ln")).join("");
    const c = pre && chance(g); if (c) h += `<h3>Win chance from the moneyline</h3>${chanceBar(g, c)}<p class="empty">The book's margin is taken out. This is the market's view, not our model.</p>`;
    const pd = S && S.predictor, ph = pd && pd.homeTeam && parseFloat(pd.homeTeam.gameProjection); if (pre && ph > 0) h += `<h3>ESPN's matchup predictor</h3>${chanceBar(g, { h: ph / 100, a: 1 - ph / 100 })}`;
    return h + (pre ? booksHtml(g) : "");
  }
  // the five books, from the odds the visitor loaded with their own key on the picks page (no request is made here)
  function booksHtml(g) {
    const L = LEAGUES[g.lg]; if (!L.lg) return ""; let D = null; try { D = JSON.parse(localStorage.getItem("hp-odds" + (L.lg === "m" ? "" : "-" + L.lg))); } catch (e) { }
    const nz = s => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]/g, ""), head = "<h3>Compare sportsbooks</h3>";
    if (!D || !Array.isArray(D.events)) return head + `<p class="empty">To compare Pinnacle, FanDuel, BetMGM, Bovada and DraftKings, load odds with your own free key under <button type="button" class="lnk" data-league="${L.lg}" data-to="today">Game picks, Sportsbook odds</button>.</p>`;
    const e = D.events.find(e => Math.abs(Date.parse(e.commence_time) - g.start) < 3 * HOUR && nz(e.home_team) === nz(g.h.n) && nz(e.away_team) === nz(g.a.n)); if (!e) return head + '<p class="empty">This game is not in the odds you last loaded.</p>';
    const mk = (b, k, n) => { const m = (b.markets || []).find(m => m.key === k); return m && (m.outcomes || []).find(o => o.name === n); }, N = { pinnacle: "Pinnacle", fanduel: "FanDuel", betmgm: "BetMGM", bovada: "Bovada", draftkings: "DraftKings" }, bs = (e.bookmakers || []).filter(b => N[b.key]);
    const cols = [["spreads", e.away_team, g.a.ab], ["spreads", e.home_team, g.h.ab], ["totals", "Over", "Over"], ["totals", "Under", "Under"], ["h2h", e.away_team, g.a.ab + " to win"], ["h2h", e.home_team, g.h.ab + " to win"]].filter(c => bs.some(b => mk(b, c[0], c[1])));
    // best: the friendliest line first, then the best price at that line
    const val = (c, o) => (c[0] === "h2h" ? 0 : (c[1] === "Over" ? -o.point : o.point) * 1000) + O.toDecimal(o.price), best = cols.map(c => Math.max(...bs.map(b => mk(b, c[0], c[1])).filter(Boolean).map(o => val(c, o))));
    return head + tbl(["Book", ...cols.map(c => esc(c[2]))], bs.map(b => [N[b.key], ...cols.map((c, i) => { const o = mk(b, c[0], c[1]); return o ? `<span class="${val(c, o) === best[i] ? "best" : ""}">${o.point == null ? "" : (c[0] === "spreads" ? sign(o.point) : o.point) + " "}<small>${price(o.price)}</small></span>` : "–"; })]), "ln") + `<p class="empty">Loaded ${new Date(D.fetched).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}. The best number in each column is marked.${Date.now() - D.fetched > 6 * HOUR ? " <b class=\"neg\">These are old: refresh them before you compare.</b>" : ""}</p>`;
  }
  function statsHtml(g, S) {
    const T = ((S.boxscore || {}).teams || []), q = s => { const t = T.find(x => x.homeAway === s) || T.find(x => String((x.team || {}).id) === g[s === "home" ? "h" : "a"].id), l = (t && t.statistics) || []; return l.flatMap(x => (x.stats ? x.stats.map(y => ({ label: y.displayName || y.name, displayValue: y.displayValue })) : [x])); };
    const a = q("away"), h = q("home"), seen = new Set(), rows = a.map(x => { const n = x.label || x.name, y = h.find(z => (z.label || z.name) === n); if (!y || seen.has(n)) return null; seen.add(n); const p = parseFloat(x.displayValue), r = parseFloat(y.displayValue), s = p >= 0 && r >= 0 && p + r > 0 ? p / (p + r) * 100 : null;
      return `<div class="st"><b>${esc(x.displayValue)}</b><span>${esc(n)}</span><b>${esc(y.displayValue)}</b>${s == null ? "" : `<i aria-hidden="true"><u style="width:${s}%"></u></i>`}</div>`; }).filter(Boolean);
    const L = S.leaders || [], cat = {}; L.forEach(t => (t.leaders || []).forEach(c => { const x = (c.leaders || [])[0]; if (x && x.athlete) (cat[c.displayName] = cat[c.displayName] || {})[String((t.team || {}).id)] = `${esc(x.athlete.displayName)}<br><small>${esc(x.displayValue)}</small>`; }));
    const ls = Object.keys(cat).slice(0, 6);
    return `<h3>${g.state === "pre" ? "Season so far" : "Team stats"}</h3>` + (rows.length ? `<div class="sts"><div class="st hd"><b>${esc(g.a.ab)}</b><span></span><b>${esc(g.h.ab)}</b></div>${rows.slice(0, 26).join("")}</div>` : '<p class="empty">ESPN has no team stats for this game yet.</p>') + (ls.length ? `<h3>Leaders</h3>` + tbl(["", esc(g.a.ab), esc(g.h.ab)], ls.map(c => [esc(c), cat[c][g.a.id] || "–", cat[c][g.h.id] || "–"])) : "");
  }
  function injHtml(g, S) {
    const L = S.injuries || []; return [g.a, g.h].map(t => { const x = L.find(i => String((i.team || {}).id) === t.id), r = (x && x.injuries) || []; return `<h3>${esc(t.n)}</h3>` + (r.length ? tbl(["Player", "Status", "Updated"], r.map(i => [`${esc((i.athlete || {}).displayName)} <small>${esc((((i.athlete || {}).position) || {}).abbreviation || "")}</small>`, `<span class="${/^out|reserve/i.test(i.status) ? "neg" : "pass"}">${esc(i.status)}</span>${i.details && i.details.type ? ` <small>${esc(i.details.type)}</small>` : ""}`, i.date ? new Date(i.date).toLocaleDateString([], { month: "short", day: "numeric" }) : "–"])) : '<p class="empty">No injuries listed by ESPN. That does not always mean everyone is healthy.</p>'); }).join("");
  }
  function formHtml(g, S) {
    const L = S.lastFiveGames || [], ss = (S.seasonseries || []).find(x => x.summary); return (ss ? `<p>${esc(ss.title || "Season series")}: <b>${esc(ss.summary)}</b></p>` : "") + [g.a, g.h].map(t => { const x = L.find(i => String((i.team || {}).id) === t.id), r = (x && x.events) || []; return `<h3>${esc(t.n)}</h3>` + (r.length ? tbl(["Result", "Opponent", "Score", "Date"], r.map(e => [`<b class="${e.gameResult === "W" ? "pos" : e.gameResult === "L" ? "neg" : ""}">${esc(e.gameResult || "–")}</b>`, `${esc(e.atVs || "")} ${esc((e.opponent || {}).displayName || (e.opponent || {}).abbreviation || "")}`, esc(e.score), new Date(e.gameDate).toLocaleDateString([], { month: "short", day: "numeric" })])) : `<p class="empty">ESPN lists recent games only before the start${t.rec ? `. Record: ${esc(t.rec)}` : ""}.</p>`); }).join("");
  }
  const ROSTER = {};
  async function loadProps() {
    const me = GC, g = allGames().get(me.gk), L = LEAGUES[g.lg]; me.props = { st: "load" }; drawGame();
    try {
      if (!ROSTER[g.lg]) { const j = await getJSON("data/rosters_" + L.lg + ".json"), m = {}; Object.values(j.teams || {}).forEach(t => t.players.forEach(p => { if (p[2]) m[p[2]] = p[0]; })); ROSTER[g.lg] = m; }
      let it = [], n = 1; for (let p = 1; p <= n && p < 5; p++) { const j = await getJSON(`https://sports.core.api.espn.com/v2/sports/${L.props}/events/${g.id}/competitions/${g.id}/odds/100/propBets?limit=1000&page=${p}`); n = j.pageCount || 1; it = it.concat(j.items || []); }
      const T = {}; it.forEach(i => { const id = (/athletes\/(\d+)/.exec((i.athlete || {}).$ref || "") || [])[1], who = id && ROSTER[g.lg][id], ty = (i.type || {}).name, cur = (i.current || {}).target, line = cur ? cur.value : null, od = O.parseOdds(((i.odds || {}).american || {}).value); if (!who || !ty) return; const k = who + "|" + line; ((T[ty] = T[ty] || {})[k] = T[ty][k] || { who, line, od: [] }).od.push(od); });
      me.props = { st: "ok", T, at: Date.now() }; me.ptype = ["Total Points", "Anytime Goalscorer", "Total Passing Yards"].find(x => T[x]) || Object.keys(T).sort()[0];
    } catch (e) { me.props = { st: "err" }; }
    if (GC === me && dlg.open) drawGame();
  }
  function propsHtml(g) {
    const P = GC.props; if (!P || P.st === "load") return '<div class="sk"></div>'; if (P.st === "err") return '<p class="warnbox">Player props could not be loaded. They may not be posted yet. <button type="button" class="lnk" data-act="props">Try again</button></p>';
    const ty = Object.keys(P.T).sort(); if (!ty.length) return '<p class="empty">DraftKings has not posted player props for this game yet.</p>'; const c = P.T[GC.ptype] || {}, rows = Object.values(c).sort((x, y) => x.who.localeCompare(y.who) || x.line - y.line), yes = rows.every(r => r.od.length < 2);
    const b = (r, i) => { const od = r.od[i]; if (od == null) return "–"; const nm = `${r.who} ${yes ? (r.line == null || /^to |anytime/i.test(GC.ptype) ? "" : r.line + "+ ") : (i ? "under " : "over ") + r.line + " "}${GC.ptype.replace(/^Total | Milestones$/g, "").toLowerCase()}`, k = `${g.gk}|prop|${GC.ptype}~${r.who}~${r.line}~${i}`, on = slip.legs.some(x => x.k === k); PROP[k] = { k, gk: g.gk, lg: g.lg, mk: "prop", side: "p", line: r.line, odds: od, start: g.start, game: g.a.ab + " @ " + g.h.ab, name: nm }; return `<button type="button" class="ob${on ? " on" : ""}" data-add="${esc(k)}" data-k="${esc(k)}" aria-pressed="${on}" aria-label="${esc(nm + " at " + price(od))}"><span class="ml">${price(od)}</span></button>`; };
    return `<label for="ptype">Prop</label><select id="ptype">${ty.map(t => `<option${t === GC.ptype ? " selected" : ""}>${esc(t)}</option>`).join("")}</select>` + tbl(["Player", "Line"].concat(yes ? ["Price"] : ["Over", "Under"]), rows.map(r => [esc(r.who), r.line == null ? "–" : r.line + (yes && !/^to |anytime/i.test(GC.ptype) ? "+" : ""), b(r, 0)].concat(yes ? [] : [b(r, 1)])), "ln") + `<p class="empty">DraftKings prices from ESPN's feed, loaded ${time(P.at)}. Player props in your slip have to be graded by hand.</p>`;
  }
  const PROP = {};

  /* ---------- practice slip ---------- */
  const legNow = l => { if (l.mk === "prop") return null; const g = allGames().get(l.gk); return g ? { g, n: open(g) ? legOf(g, l.mk, l.side) : null } : null; };
  const closed = l => { const g = allGames().get(l.gk); return g ? !open(g) : l.start <= Date.now(); };
  const stakeOf = v => { const n = parseFloat(v); return n > 0 && isFinite(n) ? O.cents(n) : 0; };
  function addLeg(k) {
    const i = slip.legs.findIndex(x => x.k === k); if (i >= 0) { slip.legs.splice(i, 1); delete slip.stakes[k]; slipChanged(); return; }
    let l = PROP[k]; if (!l) { const [gk, mk, s] = k.split("|"), g = allGames().get(gk); l = g && open(g) ? legOf(g, mk, s) : null; } if (!l) { toast("That line has closed."); return; }
    if (slip.legs.length >= 15) { toast("A slip holds up to 15 picks."); return; }
    if (l.mk !== "prop") slip.legs = slip.legs.filter(x => !(x.gk === l.gk && x.mk === l.mk));   // the other side of the same market is replaced
    slip.legs.push(Object.assign({}, l)); slipChanged(); if (!wideSlip()) toast(l.name + " added to your slip");
  }
  function slipChanged() { saveSlip(); drawSlip(); draw(); if (dlg.open) drawGame(); }
  const wideSlip = () => document.body.dataset.tab === "home" && matchMedia("(min-width:1180px)").matches;
  const today0 = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d.getTime(); };
  // counted when a pick is saved, so deleting one does not hand its stake back
  const usedNow = () => { const u = store.get("used", {}); return u.day === today0() ? u : { day: today0(), sum: 0 }; }, stakedToday = () => usedNow().sum;
  const limitNow = () => { if (limit.next && Date.now() >= limit.next.at) { limit = { v: limit.next.v }; store.set("limit", limit); } return limit.v || 0; };
  function slipSum() {
    const L = slip.legs.filter(l => !closed(l)), par = slip.mode === "parlay", same = par && new Set(L.map(l => l.gk)).size < L.length;
    if (par) { const st = stakeOf(slip.pstake), p = L.length > 1 && !same ? O.parlay(L.map(l => l.odds), st) : null; return { L, par, same, stake: p ? st : 0, win: p ? p.profit : 0, p }; }
    return { L, par, stake: O.cents(L.reduce((s, l) => s + stakeOf(slip.stakes[l.k]), 0)), win: O.cents(L.reduce((s, l) => s + O.profit(stakeOf(slip.stakes[l.k]), l.odds), 0)) };
  }
  const sumHtml = s => `${s.p ? `<div><span>Combined price</span><b>${price(s.p.american)}</b></div>` : ""}<div><span>Total stake</span><b>${money(s.stake)}</b></div><div><span>Profit if ${s.par ? "it" : "all"} win${s.par ? "s" : ""}</span><b class="pos">${money(s.win)}</b></div><div><span>Paid back, stake included</span><b>${money(s.stake + s.win)}</b></div>`;
  function drawSlip() {
    document.querySelectorAll("[data-cnt]").forEach(x => { x.textContent = slip.legs.length; x.classList.toggle("z", !slip.legs.length); });
    const s = slipSum(), changed = slip.legs.filter(l => { const w = legNow(l); return w && w.n && (w.n.odds !== l.odds || w.n.line !== l.line); });
    const row = l => { const w = legNow(l), cl = closed(l), ch = changed.includes(l), st = stakeOf(slip.stakes[l.k]); return `<li class="${cl ? "off" : ""}"><div class="sl1"><b>${esc(l.name)}</b><span>${price(l.odds)}</span><button type="button" class="ic" data-rm="${esc(l.k)}" data-k="rm${esc(l.k)}" aria-label="Remove ${esc(l.name)}">${icon("x")}</button></div><small>${MK[l.mk]} · ${esc(l.game)} · ${cl ? "closed, the game has started" : new Date(l.start).toLocaleString([], { weekday: "short", hour: "numeric", minute: "2-digit" })}</small>
${ch && !cl ? `<div class="chg">Now ${esc(w.n.name)} at ${price(w.n.odds)} <button type="button" class="lnk" data-accept="${esc(l.k)}">Use the new price</button></div>` : ""}${s.par || cl ? "" : `<div class="stk"><label>Stake <input inputmode="decimal" type="text" autocomplete="off" data-stake="${esc(l.k)}" data-k="st${esc(l.k)}" value="${esc(slip.stakes[l.k] || "")}" placeholder="0.00"></label><span data-win="${esc(l.k)}">${st ? "wins " + money(O.profit(st, l.odds)) : `needs ${(O.implied(l.odds) * 100).toFixed(1)}% to break even`}</span></div>`}</li>`; };
    put(el("slip"), `<div class="slh"><h2>Practice slip</h2><button type="button" class="ic cl2" data-act="slip" data-k="slc" aria-label="Close slip">${icon("x")}</button></div><p class="empty">Plan and track picks. No bet is placed and no money moves.</p>` + (slip.legs.length ? `<div class="chips two" role="group" aria-label="Slip type"><button type="button" data-mode="single" data-k="ms" aria-pressed="${!s.par}">Singles</button><button type="button" data-mode="parlay" data-k="mp" aria-pressed="${s.par}">Parlay</button></div>
<ul class="legs">${slip.legs.map(row).join("")}</ul>${s.par ? (s.same ? '<p class="warnbox">Two picks are from the same game. Books price those together, so a combined price cannot be worked out here.</p>' : s.L.length < 2 ? '<p class="empty">Add at least two open picks for a parlay.</p>' : `<div class="stk"><label>Stake <input inputmode="decimal" type="text" autocomplete="off" data-stake="*" data-k="st*" value="${esc(slip.pstake)}" placeholder="0.00"></label><span>needs ${(1 / s.p.decimal * 100).toFixed(1)}% to break even</span></div>`) : ""}
<div class="sum" id="slsum">${sumHtml(s)}</div><button type="button" class="p" data-act="track" data-k="trk">Save to My board</button><button type="button" class="lnk" data-act="clear" data-k="clr">Clear slip</button>` : `<div class="none-b">${icon("slip", "big")}<p>Tap any price to add it here.</p></div>`));
  }
  function track() {
    const s = slipSum(); if (!s.stake) { toast(s.par ? "Add two picks from different games and a stake." : "Type a stake first."); return; }
    const lim = limitNow(); if (lim && stakedToday() + s.stake > lim) { toast(`That goes over your daily limit of ${money(lim)}. You have ${money(Math.max(0, lim - stakedToday()))} left today.`); return; }
    const leg = l => ({ k: l.k, gk: l.gk, lg: l.lg, mk: l.mk, side: l.side, line: l.line, odds: l.odds, three: l.three, start: l.start, game: l.game, name: l.name, res: null }), mk = (legs, stake) => ({ id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), at: Date.now(), legs: legs.map(leg), stake, status: "open", net: 0 });
    const add = s.par ? [mk(s.L, s.stake)] : s.L.filter(l => stakeOf(slip.stakes[l.k])).map(l => mk([l], stakeOf(slip.stakes[l.k])));
    const u = usedNow(); store.set("used", { day: u.day, sum: O.cents(u.sum + s.stake) }); tickets = add.concat(tickets).slice(0, 1000); store.set("tickets", tickets); slip = { mode: slip.mode, legs: s.par ? [] : slip.legs.filter(l => !add.some(t => t.legs[0].k === l.k)), stakes: {}, pstake: "" }; slipChanged(); toast(`${add.length} pick${add.length > 1 ? "s" : ""} saved to My board.`); drawMy();
  }
  // results: only from final scores in ESPN's feed; props, extra-time soccer and called-off games are left for the visitor to mark
  let graded = 0;
  async function grade(force) {
    if (!force && Date.now() - graded < 10 * MIN) return; graded = Date.now(); const need = tickets.filter(t => t.status === "open").flatMap(t => t.legs).filter(l => !l.res && l.mk !== "prop" && Date.now() - l.start > 90 * MIN && LEAGUES[l.lg]); if (!need.length) return;
    for (const k of new Set(need.map(l => bkey(l.lg, etDay(l.start), LEAGUES[l.lg].full)))) await loadBoard(k);
    const G = allGames(); let n = 0; need.forEach(l => { const g = G.get(l.gk); if (g && g.done && g.reg && g.a.score != null) { const r = O.gradeLeg(l, { a: g.a.score, h: g.h.score }); if (r) { l.res = r; n++; } } }); if (n) { settleAll(); toast(`${n} saved pick${n > 1 ? "s" : ""} graded from the final scores.`); }
  }
  function settleAll() { tickets.forEach(t => { if (t.status === "open") Object.assign(t, O.settle(t)); }); store.set("tickets", tickets); drawMy(); }

  /* ---------- My board ---------- */
  let sure = "";   // a button that needs a second press
  const SURE = (k, txt, again) => `<button type="button" data-sure="${k}" data-k="su${k}" class="${sure === k ? "danger" : ""}">${sure === k ? again : txt}</button>`;
  function drawMy() {
    if (document.body.dataset.tab !== "my") return; const done = tickets.filter(t => t.status !== "open"), op = tickets.filter(t => t.status === "open"), w = done.filter(t => t.status === "W").length, l = done.filter(t => t.status === "L").length, p = done.length - w - l, net = O.cents(done.reduce((s, t) => s + t.net, 0)), st = done.filter(t => t.status !== "P").reduce((s, t) => s + t.stake, 0), lim = limitNow(), A = prefs.alerts;
    const tk = t => `<li><div class="sl1"><b>${t.legs.length > 1 ? t.legs.length + "-pick parlay" : esc(t.legs[0].name)}</b><span class="${t.status === "W" ? "pos" : t.status === "L" ? "neg" : ""}">${t.status === "open" ? "Open" : t.status === "W" ? "+" + money(t.net) : t.status === "L" ? money(t.net) : "Push"}</span></div>${t.legs.map(x => `<small>${t.legs.length > 1 ? esc(x.name) + " · " : ""}${MK[x.mk]} · ${esc(x.game)} · ${price(x.odds)} · ${new Date(x.start).toLocaleDateString([], { month: "short", day: "numeric" })}${x.res ? ` · ${{ W: "won", L: "lost", P: "push" }[x.res]}` : ""}</small>${!x.res && Date.now() - x.start > (x.mk === "prop" ? 2 : 8) * HOUR ? `<span class="mk">Result: ${["W", "L", "P"].map(r => `<button type="button" class="x" data-res="${t.id}|${esc(x.k)}|${r}">${{ W: "Won", L: "Lost", P: "Push" }[r]}</button>`).join(" ")}</span>` : ""}`).join("")}<small>Stake ${money(t.stake)} <button type="button" class="lnk" data-del="${t.id}">Delete</button></small></li>`;
    const by = {}; done.forEach(t => { const k = t.legs.length > 1 ? "Parlays" : LEAGUES[t.legs[0].lg] ? LEAGUES[t.legs[0].lg].n : "Other"; (by[k] = by[k] || []).push(t); });
    const sel = (id, v, o) => `<select id="${id}" data-pref="${id}" data-k="${id}">${o.map(([x, n]) => `<option value="${x}"${String(v) === String(x) ? " selected" : ""}>${n}</option>`).join("")}</select>`, chk = (d, on, n) => `<label class="ck"><input type="checkbox" ${d} ${on ? "checked" : ""}> ${n}</label>`;
    put(el("tab-my"), `<h2 class="pg">My board</h2><p class="empty">Everything here is saved only in this browser. There is no account, so no password or personal details to protect.</p>
<div class="hstat"><div><b>${w}-${l}${p ? "-" + p : ""}</b><span>Wins and losses${p ? ", pushes" : ""}</span></div><div><b class="${net > 0 ? "pos" : net < 0 ? "neg" : ""}">${money(net)}</b><span>Net on graded picks</span></div><div><b>${st ? sign(+(net / st * 100).toFixed(1)) + "%" : "–"}</b><span>Return on stake</span></div><div><b>${op.length}</b><span>Open picks</span></div></div>
<div class="my"><section class="card"><h2>Saved picks</h2>${tickets.length ? `<ul class="legs">${op.concat(done).slice(0, H.more.tk ? 1000 : 12).map(tk).join("")}</ul>${tickets.length > 12 && !H.more.tk ? '<button type="button" class="wide-b" data-more="tk">Show all</button>' : ""}` : '<p class="empty">Nothing saved yet. Add prices to the slip on the home page, type a stake, and press Save to My board. Finished games are graded for you.</p>'}
${Object.keys(by).length > 1 ? "<h3>By sport</h3>" + tbl(["Sport", "Picks", "Won", "Net"], Object.keys(by).map(k => [esc(k), by[k].length, by[k].filter(t => t.status === "W").length, money(O.cents(by[k].reduce((s, t) => s + t.net, 0)))])) : ""}</section>
<section class="card"><h2>Favorite teams</h2>${Object.keys(favs).length ? `<ul class="fv">${Object.keys(favs).map(k => `<li>${logo(favs[k], 28)}<span>${esc(favs[k].n)}<small>${esc((LEAGUES[favs[k].lg] || {}).n)}</small></span>${star(favs[k])}</li>`).join("")}</ul>` : '<p class="empty">No favorites yet. Their games go first on the home page.</p>'}<button type="button" data-act="search">Find a team</button></section>
<section class="card"><h2>Alerts</h2><p class="empty">For your favorite teams, while this site is open in a tab. Without a server the site cannot reach you once it is closed.</p>${chk('data-alert="start"', A.start, "Game starts within 10 minutes")}${chk('data-alert="final"', A.final, "Final score")}${chk('data-alert="move"', A.move, "Spread or total moves by a point or more (half a goal in soccer and hockey)")}<p class="empty">${"Notification" in window ? (Notification.permission === "granted" ? "Browser notifications are on." : Notification.permission === "denied" ? "This browser blocks notifications from the site, so alerts show on the page only." : "Alerts show on the page. Turning one on also asks to use browser notifications.") : "This browser has no notifications, so alerts show on the page only."}</p></section>
<section class="card" id="m-limits"><h2>Limits and breaks</h2><p class="empty">These cover this site on this browser only. For real accounts, use the limits and self-exclusion in your sportsbook or your state's program.</p>
<label for="lim">Daily stake limit for the practice slip</label><div class="inl"><input id="lim" inputmode="decimal" type="text" data-k="lim" value="${lim || ""}" placeholder="No limit"><button type="button" data-act="limit">Save limit</button></div><p class="empty">${lim ? `${money(stakedToday())} of ${money(lim)} used today. ` : ""}${limit.next ? `Changes to ${limit.next.v ? money(limit.next.v) : "no limit"} on ${new Date(limit.next.at).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}.` : "A lower limit starts now. A higher one starts after 24 hours."}</p>
<label for="remind">Remind me how long I have been here</label>${sel("remind", prefs.remind, [[0, "Off"], [30, "Every 30 minutes"], [60, "Every hour"]])}
<p class="lb2">Take a break. The site stays closed in this browser until it ends, and it cannot be undone here.</p><div class="btns">${SURE("b1", "24 hours", "Start 24-hour break")}${SURE("b7", "7 days", "Start 7-day break")}${SURE("b30", "30 days", "Start 30-day break")}</div></section>
<section class="card"><h2>Preferences</h2><div class="row"><div><label for="theme">Theme</label>${sel("theme", prefs.theme, [["dark", "Dark"], ["light", "Light"], ["system", "Same as my device"]])}</div><div><label for="odds">Odds on the new pages</label>${sel("odds", prefs.odds, [["american", "American (-110)"], ["decimal", "Decimal (1.91)"]])}</div><div><label for="refresh">Live scores refresh</label>${sel("refresh", prefs.refresh, [[20, "Every 20 seconds"], [30, "Every 30 seconds"], [60, "Every minute"], [0, "Only when I press Refresh"]])}</div><div><label for="unit">Stakes in</label>${sel("unit", prefs.unit, [["$", "Dollars"], ["u", "Units"]])}</div></div><p class="lb2">Sports on the home page</p><div class="cks">${SPORTS.map(s => chk(`data-hs1="${s[0]}"`, prefs.sports.includes(s[0]), s[1])).join("")}</div></section>
<section class="card"><h2>Your data</h2><p class="empty">Scores and lines are requested straight from ESPN, which sees your IP address like any site you visit. The backup file holds your saved picks, favorites and preferences, never your odds key or GitHub token. Deleting keeps your limit and any break.</p><div class="btns"><button type="button" data-act="export">Download backup</button><label class="btn">Load backup<input type="file" id="imp" accept="application/json,.json" class="vh"></label>${SURE("wipe", "Delete saved picks and settings", "Press again to delete")}</div></section></div>`);
  }
  function onBreak() { return store.get("break", 0) > Date.now(); }
  function drawBreak() {
    const on = onBreak(), x = el("brk"); if (!on) { if (x) { x.remove(); document.body.classList.remove("onbreak"); } return; } if (x) return;
    document.querySelectorAll("dialog[open]").forEach(d => d.close()); const d = document.createElement("div"); d.id = "brk"; d.setAttribute("role", "alertdialog"); d.setAttribute("aria-label", "You are on a break");
    d.innerHTML = `<div><h2>You are on a break</h2><p>The site opens again on ${new Date(store.get("break", 0)).toLocaleString([], { weekday: "long", month: "long", day: "numeric", hour: "numeric", minute: "2-digit" })}.</p><p>If you want to talk to someone, call or text <a href="tel:18004262537">1-800-GAMBLER</a>. It is free and confidential, day and night.</p></div>`; document.body.appendChild(d); document.body.classList.add("onbreak");
  }

  /* ---------- alerts ---------- */
  const sent = (() => { try { return new Set(JSON.parse(sessionStorage.getItem("hp-ui-sent") || "[]")); } catch (e) { return new Set(); } })(), base = {};
  function tell(id, msg) { if (sent.has(id)) return; sent.add(id); try { sessionStorage.setItem("hp-ui-sent", JSON.stringify([...sent].slice(-200))); } catch (e) { } toast(msg); try { if ("Notification" in window && Notification.permission === "granted" && document.hidden) new Notification("Hardwood Picks", { body: msg, icon: "ui/icon.svg", tag: id }); } catch (e) { } }
  function alertsFor(p, g) {
    const A = prefs.alerts; if (!isFav(g.a) && !isFav(g.h)) return; const nm = g.a.short + " at " + g.h.short;
    if (A.start && open(g) && g.start - Date.now() < 10 * MIN) tell("s" + g.gk, `${nm} starts at ${time(g.start)}.`); if (A.final && p.state === "in" && g.done) tell("f" + g.gk, `Final: ${g.a.short} ${g.a.score}, ${g.h.short} ${g.h.score}.`);
    if (A.move && g.o && open(g)) [["sp", "h", g.h.short + " spread"], ["to", "o", "Total"]].forEach(([m, s, n]) => { const q = g.o[m][s], k = g.gk + m; if (!q) return; if (base[k] == null) base[k] = p.o && p.o[m][s] ? p.o[m][s].line : q.line; if (Math.abs(q.line - base[k]) >= (isFc(g.lg) || g.lg === "nhl" ? .5 : 1)) { tell("m" + k + q.line, `${nm}: ${n} moved from ${base[k]} to ${q.line}.`); base[k] = q.line; } });
  }

  /* ---------- standings ---------- */
  const COLS = { nba: [["W", "wins"], ["L", "losses"], ["Pct", "winPercent"], ["GB", "gamesBehind"], ["Home", "Home"], ["Away", "Road"], ["Last 10", "Last Ten Games"], ["Streak", "streak"]], fb: [["W", "wins"], ["L", "losses"], ["T", "ties"], ["Pct", "winPercent"], ["For", "pointsFor"], ["Against", "pointsAgainst"], ["Diff", "pointDifferential"], ["Streak", "streak"]], nhl: [["GP", "gamesPlayed"], ["W", "wins"], ["L", "losses"], ["OTL", "otLosses"], ["Pts", "points"], ["Diff", "pointsDiff"], ["Streak", "streak"]], mlb: [["W", "wins"], ["L", "losses"], ["Pct", "winPercent"], ["GB", "gamesBehind"], ["Diff", "pointDifferential"], ["Last 10", "Last Ten Games"], ["Streak", "streak"]], fc: [["GP", "gamesPlayed"], ["W", "wins"], ["D", "ties"], ["L", "losses"], ["For", "pointsFor"], ["Against", "pointsAgainst"], ["GD", "pointDifferential"], ["Pts", "points"]], col: [["Overall", "overall"], ["Home", "Home"], ["Away", "Road"], ["Diff", "pointDifferential"], ["Streak", "streak"]] };
  const CONF = { cfb: [[8, "SEC"], [5, "Big Ten"], [4, "Big 12"], [1, "ACC"], [9, "Pac-12"], [151, "American"], [17, "Mountain West"], [37, "Sun Belt"], [15, "MAC"], [12, "Conference USA"]], cbb: [[23, "SEC"], [7, "Big Ten"], [8, "Big 12"], [2, "ACC"], [4, "Big East"], [21, "Pac-12"], [3, "Atlantic 10"], [62, "American"], [44, "Mountain West"], [29, "West Coast"], [18, "Missouri Valley"]] }; CONF.wcbb = CONF.cbb;
  const ST = { lg: "nba", conf: {}, d: {}, err: {} };
  const stKey = l => l + (CONF[l] ? ":" + (ST.conf[l] || CONF[l][0][0]) : "");
  async function getStand(l) {
    const k = stKey(l); if (ST.d[k] && Date.now() - ST.d[k].at < 30 * MIN) return ST.d[k]; const j = await getJSON(API + "v2/sports/" + LEAGUES[l].p + "/standings" + (CONF[l] ? "?group=" + k.split(":")[1] : "")), out = [];
    (function walk(n) { if (n.standings && (n.standings.entries || []).length) out.push({ n: n.name, r: n.standings.entries.map(e => { const s = {}, v = {}; (e.stats || []).forEach(x => { if (!(x.name in s)) { s[x.name] = x.displayValue; v[x.name] = x.value; } }); return { t: { id: String(e.team.id), lg: l, n: e.team.displayName, short: e.team.shortDisplayName, ab: e.team.abbreviation, logo: okLogo(((e.team.logos || [])[0] || {}).href) }, s, v }; }) }); (n.children || []).forEach(walk); })(j);
    if (!out.length) throw new Error("empty"); const y = LEAGUES[l].t; out.forEach(g => g.r.sort((a, b) => (y === "fc" ? (a.v.rank || 99) - (b.v.rank || 99) : y === "col" ? (b.v.leagueWinPercent || 0) - (a.v.leagueWinPercent || 0) || (b.v.winPercent || 0) - (a.v.winPercent || 0) || (b.v.wins || 0) - (a.v.wins || 0) : (a.v.playoffSeed || 99) - (b.v.playoffSeed || 99)))); return ST.d[k] = { at: Date.now(), g: out };
  }
  async function drawStand(retry) {
    const l = ST.lg, k = stKey(l), D = ST.d[k]; put(el("s-lg"), Object.keys(LEAGUES).map(x => `<button type="button" data-stl="${x}" data-k="stl${x}" aria-pressed="${x === l}">${esc(LEAGUES[x].n.replace("Men's college basketball", "CBB").replace("Women's college basketball", "WCBB").replace("College football", "CFB"))}</button>`).join(""));
    const pick = CONF[l] ? `<label for="s-conf">Conference</label><select id="s-conf" data-k="sconf" style="max-width:280px">${CONF[l].map(([i, n]) => `<option value="${i}"${k.endsWith(":" + i) ? " selected" : ""}>${n}</option>`).join("")}</select>` : "", C = COLS[LEAGUES[l].t].filter(c => !D || D.g.some(g => g.r.some(r => r.s[c[1]] != null && r.s[c[1]] !== "")));
    if (D) put(el("s-body"), pick + D.g.map(g => `<section class="card"><h3>${esc(g.n)}</h3>${tbl(["Team"].concat(C.map(c => c[0])), g.r.map((r, i) => [`<span class="tm"><span class="ps">${i + 1}</span>${logo(r.t, 24)}<span class="tn"><span class="lgn">${esc(r.t.n)}</span><span class="abn">${esc(r.t.ab)}</span></span>${star(r.t)}</span>`].concat(C.map(c => esc(r.s[c[1]] == null || r.s[c[1]] === "" ? "–" : r.s[c[1]])))), "stt")}</section>`).join("") + `<p class="empty">From ESPN, loaded ${time(D.at)}.${l === "mlb" ? " Between seasons this is the most recent season." : ""}</p>`);
    else if (ST.err[k] && !retry) put(el("s-body"), pick + '<p class="warnbox">Standings could not be loaded. <button type="button" class="lnk" data-act="stand">Try again</button></p>'); else put(el("s-body"), pick + '<div class="sk big"></div>');
    if (!D || Date.now() - D.at > 30 * MIN) { if (ST.err[k] && !retry) return; try { await getStand(l); ST.err[k] = 0; } catch (e) { ST.err[k] = 1; if (D) return; } if (stKey(ST.lg) === k) drawStand(); }
  }

  /* ---------- search ---------- */
  const find = el("dlg-find"); let TEAMS = {};
  const teamsKnown = () => { const m = Object.assign({}, TEAMS, favs); allGames().forEach(g => [g.a, g.h].forEach(t => { if (t.n !== "TBD") m[t.lg + ":" + t.id] = t; })); Object.values(ST.d).forEach(d => d.g.forEach(g => g.r.forEach(r => m[r.t.lg + ":" + r.t.id] = r.t))); return m; };
  async function openFind() {
    find.innerHTML = `<div class="fh"><label class="vh" for="fq">Search teams, games and pages</label><input id="fq" type="search" placeholder="Search teams, games and pages" autocomplete="off"><button type="button" class="ic" data-act="close" aria-label="Close">${icon("x")}</button></div><div id="fr"></div>`; if (!find.open) find.showModal(); el("fq").focus(); drawFind();
    const c = store.get("teams", null); if (c && Date.now() - c.at < 7 * DAY) { TEAMS = c.m; drawFind(); return; }
    await Promise.all(["nba", "nfl", "nhl", "mlb", "epl"].map(l => getStand(l).catch(() => null))); const m = {}; ["nba", "nfl", "nhl", "mlb", "epl"].forEach(l => ST.d[l] && ST.d[l].g.forEach(g => g.r.forEach(r => m[l + ":" + r.t.id] = r.t))); if (Object.keys(m).length > 100) { TEAMS = m; store.set("teams", { at: Date.now(), m }); } if (find.open) drawFind();
  }
  function drawFind() {
    const q = (el("fq") ? el("fq").value : "").trim().toLowerCase(), hit = s => q && s.toLowerCase().includes(q), T = Object.values(teamsKnown()).filter(t => hit(t.n) || (q && t.ab.toLowerCase() === q)).sort((x, y) => x.n.toLowerCase().indexOf(q) - y.n.toLowerCase().indexOf(q)).slice(0, 10), G = [...allGames().values()].filter(g => (g.state === "in" || open(g)) && [g.a, g.h].some(t => hit(t.n) || t.ab.toLowerCase() === q)).slice(0, 6), P = [...document.querySelectorAll("#mainnav button")].filter(b => !b.hidden && (!q || hit(b.textContent)));
    put(el("fr"), (G.length ? `<h3>Games</h3>${G.map(g => `<button type="button" class="fi" data-game="${g.gk}">${logo(g.a, 24)}${logo(g.h, 24)}<span>${esc(g.a.short)} at ${esc(g.h.short)}<small>${esc(LEAGUES[g.lg].n)}, ${when(g)}</small></span></button>`).join("")}` : "") + (T.length ? `<h3>Teams</h3>${T.map(t => `<div class="fi">${logo(t, 24)}<span>${esc(t.n)}<small>${esc(LEAGUES[t.lg].n)}</small></span>${star(t)}</div>`).join("")}` : "") + (P.length ? `<h3>Pages</h3>${P.map(b => `<button type="button" class="fi" data-go="${b.dataset.tab}">${esc(b.textContent)}</button>`).join("")}` : "") || '<p class="empty">Nothing found. College teams show up when they play, or once you open their conference in Standings.</p>');
  }
  function openMore() { const m = el("dlg-more"); m.innerHTML = `<div class="fh"><h2>More</h2><button type="button" class="ic" data-act="close" aria-label="Close">${icon("x")}</button></div>` + [...document.querySelectorAll("#mainnav button")].filter(b => !b.hidden && !["home", "today", "psp"].includes(b.dataset.tab)).map(b => `<button type="button" class="fi" data-go="${b.dataset.tab}">${esc(b.textContent)}</button>`).join(""); m.showModal(); }

  /* ---------- moving around ---------- */
  function go(tab, sec) { document.querySelectorAll("dialog[open]").forEach(d => d.close()); openSlip(false); window.showTab(tab); if (sec) setTimeout(() => { const s = el(sec); if (s) s.scrollIntoView({ block: "start" }); }, 30); else window.scrollTo(0, 0); }
  function openSlip(on) { const b = document.body.classList, v = on == null ? !b.contains("slipopen") : on; b.toggle("slipopen", v); el("b-slip").setAttribute("aria-expanded", String(v)); if (v) { const x = el("slip").querySelector("button"); if (x && !wideSlip()) x.focus(); } }
  function onTab(t) {
    const n = el("tb-" + t); if (n) document.title = t === "home" ? "Hardwood Picks: scores, lines and picks" : n.textContent + " – Hardwood Picks"; document.querySelectorAll(".dock [data-go]").forEach(b => (b.dataset.go === t ? b.setAttribute("aria-current", "page") : b.removeAttribute("aria-current")));
    if (t === "home") { draw(); refresh(); } else if (t === "stand") drawStand(); else if (t === "my") { sure = ""; drawMy(); grade(); }
  }
  const setTheme = () => { if (prefs.theme === "system") delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = prefs.theme; };
  function useLeague(l, to) { try { localStorage.setItem("hp-league", l); } catch (e) { } let cur = ""; const on = document.querySelector("#lgbar .on"); if (on) cur = on.id.slice(3); if (cur === l) { go(to); return; } location.hash = to; location.reload(); }
  function download() { const d = { app: "hardwood-picks", v: 1, at: new Date().toISOString(), prefs, favs, tickets, limit }, a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([JSON.stringify(d, null, 1)], { type: "application/json" })); a.download = "hardwood-picks-backup.json"; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); }
  async function restore(f) {
    try { const j = JSON.parse(await f.text()); if (j.app !== "hardwood-picks" || !Array.isArray(j.tickets)) throw 0; const okLeg = l => l && LEAGUES[l.lg] && MK[l.mk] && isFinite(l.odds) && isFinite(l.start) && typeof l.k === "string" && typeof l.name === "string";
      const ok = j.tickets.filter(t => t && /^[a-z0-9]+$/.test(t.id) && isFinite(t.at) && t.stake > 0 && isFinite(t.net) && ["open", "W", "L", "P"].includes(t.status) && Array.isArray(t.legs) && t.legs.length && t.legs.every(okLeg)), have = new Set(tickets.map(t => t.id)); tickets = ok.filter(t => !have.has(t.id)).concat(tickets).sort((a, b) => b.at - a.at); store.set("tickets", tickets);
      Object.keys(j.favs || {}).forEach(k => { const t = j.favs[k]; if (t && LEAGUES[t.lg] && t.n) favs[t.lg + ":" + t.id] = { id: String(t.id), lg: t.lg, n: String(t.n), short: String(t.short || t.n), ab: String(t.ab || ""), logo: okLogo(t.logo) }; }); store.set("favs", favs); drawMy(); toast("Backup loaded. Your limits were left as they are.");
    } catch (e) { toast("That file is not a Hardwood Picks backup."); }
  }
  const ACT = {
    refresh: () => refresh(true), close: () => document.querySelectorAll("dialog[open]").forEach(d => d.close()), slip: () => openSlip(false), track, search: openFind, props: loadProps, gcretry: () => { GC.err = null; drawGame(); loadGame(); }, stand: () => drawStand(true), export: download,
    clear: () => { slip = { mode: slip.mode, legs: [], stakes: {}, pstake: "" }; slipChanged(); },
    limit: () => { const raw = el("lim").value.trim(), v = stakeOf(raw), cur = limitNow(); if (raw && !v) { toast("Type an amount above 0, or leave it empty for no limit."); return; } if (v && (!cur || v <= cur)) limit = { v }; else if (cur && v !== cur) limit = { v: cur, next: { v, at: Date.now() + DAY } }; store.set("limit", limit); drawMy(); toast("Limit saved."); }
  };
  const SUREDO = { b1: () => brk(1), b7: () => brk(7), b30: () => brk(30), wipe: () => { ["prefs", "favs", "tickets", "slip", "teams"].forEach(k => { try { localStorage.removeItem("hp-ui-" + k); } catch (e) { } }); location.reload(); } };
  const brk = d => { store.set("break", Date.now() + d * DAY); drawBreak(); };

  document.addEventListener("click", e => {
    const t = e.target.closest("button,[data-game]"); if (!t) { if (e.target.tagName === "DIALOG") e.target.close(); return; } const d = t.dataset;
    if (d.fav) { const x = teamsKnown()[d.fav]; if (favs[d.fav]) delete favs[d.fav]; else if (x) favs[d.fav] = { id: x.id, lg: x.lg, n: x.n, short: x.short, ab: x.ab, logo: x.logo }; store.set("favs", favs); draw(); if (dlg.open) drawGame(); if (find.open) drawFind(); if (!el("tab-stand").hidden) drawStand(); drawMy(); }
    else if (d.add) addLeg(d.add); else if (d.game) { if (find.open) find.close(); openGame(d.game); } else if (d.go) go(d.go, d.sec);
    else if (d.day) { H.day = +d.day; H.more = {}; draw(); refresh(false, true); } else if (d.sport) { H.sport = d.sport; H.more = {}; draw(); refresh(false, true); } else if (d.more) { H.more[d.more] = 1; draw(); drawMy(); }
    else if (d.gt) { GC.tab = d.gt; if (d.gt === "props" && !GC.props) loadProps(); else drawGame(); } else if (d.league) useLeague(d.league, d.to); else if (d.stl) { ST.lg = d.stl; drawStand(true); }
    else if (d.mode) { slip.mode = d.mode; slipChanged(); } else if (d.rm) { slip.legs = slip.legs.filter(l => l.k !== d.rm); delete slip.stakes[d.rm]; slipChanged(); }
    else if (d.accept) { const l = slip.legs.find(x => x.k === d.accept), w = l && legNow(l); if (w && w.n) { Object.assign(l, { odds: w.n.odds, line: w.n.line, name: w.n.name }); slipChanged(); } }
    else if (d.res) { const [id, ...r] = d.res.split("|"), res = r.pop(), k = r.join("|"), x = tickets.find(y => y.id === id), l = x && x.legs.find(y => y.k === k); if (l) { l.res = res; settleAll(); } } else if (d.del) { tickets = tickets.filter(x => x.id !== d.del); store.set("tickets", tickets); drawMy(); }
    else if (d.sure) { if (sure === d.sure) { sure = ""; SUREDO[d.sure](); } else { sure = d.sure; drawMy(); setTimeout(() => { if (sure === d.sure) { sure = ""; drawMy(); } }, 6000); } }
    else if (d.act && ACT[d.act]) ACT[d.act](); else if (t.id === "brand") go("home"); else if (t.id === "b-search") openFind(); else if (t.id === "b-slip" || t.id === "d-slip") openSlip(); else if (t.id === "d-more") openMore();
  });
  document.addEventListener("input", e => { const t = e.target; if (t.id === "fq") drawFind(); const k = t.dataset && t.dataset.stake; if (!k) return; const v = t.value.replace(",", "."); if (k === "*") slip.pstake = v; else slip.stakes[k] = v; saveSlip(); const s = slipSum(); el("slsum").innerHTML = sumHtml(s); const l = slip.legs.find(x => x.k === k), w = l && el("slip").querySelector(`[data-win="${CSS.escape(k)}"]`); if (w) w.textContent = stakeOf(v) ? "wins " + money(O.profit(stakeOf(v), l.odds)) : `needs ${(O.implied(l.odds) * 100).toFixed(1)}% to break even`; drawn.delete(el("slip")); });
  document.addEventListener("change", e => {
    const t = e.target, d = t.dataset || {}; if (t.id === "ptype") { GC.ptype = t.value; drawGame(); } else if (t.id === "s-conf") { ST.conf[ST.lg] = +t.value; drawStand(true); } else if (t.id === "imp" && t.files[0]) { restore(t.files[0]); t.value = ""; }
    else if (d.pref) { prefs[d.pref] = /^\d+$/.test(t.value) ? +t.value : t.value; savePrefs(); setTheme(); drawMy(); drawSlip(); } else if (d.alert) { prefs.alerts[d.alert] = t.checked; savePrefs(); if (t.checked && "Notification" in window && Notification.permission === "default") Notification.requestPermission().then(drawMy).catch(() => { }); }
    else if (d.hs1) { const s = new Set(prefs.sports); if (t.checked) s.add(d.hs1); else s.delete(d.hs1); if (!s.size) { t.checked = true; toast("Keep at least one sport."); return; } prefs.sports = SPORTS.map(x => x[0]).filter(x => s.has(x)); savePrefs(); H.sport = "all"; }
  });
  document.addEventListener("keydown", e => {
    const t = e.target; if ((e.key === "Enter" || e.key === " ") && t.matches && t.matches("tr.gm,tr.sl")) { e.preventDefault(); const id = t.dataset.gid || t.dataset.sl; t.click(); const n = [...document.querySelectorAll("#today tr")].find(r => (r.dataset.gid || r.dataset.sl) === id); if (n) n.focus(); }
    else if (e.key === "/" && !/INPUT|TEXTAREA|SELECT/.test(t.tagName) && !document.querySelector("dialog[open]")) { e.preventDefault(); openFind(); } else if (e.key === "Escape" && document.body.classList.contains("slipopen") && !document.querySelector("dialog[open]")) { openSlip(false); el("b-slip").focus(); }
  });
  // the picks table keeps its open state for screen readers
  el("today").addEventListener("click", e => { const r = e.target.closest("tr.gm"), n = r && r.nextElementSibling; if (n && n.classList.contains("gd")) r.setAttribute("aria-expanded", String(!n.hidden)); });
  document.addEventListener("hp-tab", e => onTab(e.detail));
  document.addEventListener("visibilitychange", () => { if (!document.hidden) { drawBreak(); if (document.body.dataset.tab === "home") { draw(); refresh(); } } });
  document.addEventListener("error", e => { if (e.target.tagName === "IMG" && e.target.closest("#content,dialog,#slip")) e.target.style.visibility = "hidden"; }, true);

  /* ---------- clock ---------- */
  const began = Date.now(); let said = 0, tick = 0;
  setInterval(() => {
    tick++; if (onBreak() !== !!el("brk")) drawBreak(); if (onBreak()) return; const A = prefs.alerts, watch = (A.start || A.final || A.move) && Object.keys(favs).length;
    if (!document.hidden) { if (document.body.dataset.tab === "home") { refresh(); if (tick % 3 === 0) draw(); } if (dlg.open && GC) { const g = allGames().get(GC.gk); if (g && g.state === "in" && prefs.refresh && Date.now() - (GC.at || 0) > Math.max(30, prefs.refresh) * 1000) loadGame(); } }
    if (watch && (document.hidden || document.body.dataset.tab !== "home") && tick % 12 === 0) pool([...new Set(Object.values(favs).map(t => t.lg))].filter(l => LEAGUES[l]).map(l => bkey(l, dayOf(0), LEAGUES[l].full)));
    if (tick % 60 === 0) grade(); if (prefs.remind && Math.floor((Date.now() - began) / MIN / prefs.remind) > said) { said++; toast(`You have been here for ${until(Date.now() - began)}.`); }
  }, 10000);

  drawBreak(); drawSlip(); onTab(document.body.dataset.tab); setTimeout(() => grade(), 4000);
  window.HPUI = { games: allGames, readGame };   // for checks in the console
})();
