/* Slate-adjusted placement on the page: feeds tonight's players to the slate engine (ui/slate.js) and draws the section under the daily picks.
   The engine's weights are learned and tested each morning by tools/track.js (data/slate/X.json). While that file is missing, or its own test says it is not
   clearly closer than the older formula ("on": 0), nothing here changes a pick and the older formula is used as before. */
let SLM = null, SLDONE = false, SLH = null, SLHK = "", SLV = {}, SLST = null, SLXOPEN = new Set(), SLALL = false, SLT = null, SLTT = 0;
const slOn = () => !!(SLM && SLM.on && SLM.ver === HPSlate.VER && SLM.M && SLM.sp);
function slLoad() { fetch("data/slate/" + LG + ".json", { cache: "no-cache" }).then(r => r.ok ? r.json() : null).then(j => { SLM = j; SLDONE = true; if (j) try { dailyRender() } catch (e) { } }).catch(() => { SLDONE = true }) }
// every past poll with who could be picked that day, as the engine wants it
const slSig = g => g ? [g.l1, g.l3, g.star, g.hot] : null;
const slPast = () => plPast(60).map(s => { const X = (DSI[s.stat] || []).find(x => x.day === s.day); return X && { day: s.day, stat: s.stat, k: X.k, G: s.G, rows: X.rows, C: s.C.map(c => ({ key: c.key, p: c.p, game: c.game, tm: c.tm, sig: slSig(c.sig), row: c.row ? 1 : 0, hit: c.hit, place: c.place })), src: s } }).filter(Boolean);
function slHist() { const k = PLMK + "|" + KNV; if (SLHK === k) return SLH; SLHK = k; SLH = null; try { const S = slPast(); if (S.length >= 6) SLH = HPSlate.build(S, true) } catch (e) { console.error(e) } return SLH }
// rows: one poll's players, likeliest hitter first, already placed by the older formula
function slCore(rows, po, G) {
  const id = po.day + "|" + po.stat; delete SLV[id]; if (!slOn() || !rows.length || !slHist()) return; const Z = HPSlate;
  const s = { day: po.day, stat: po.stat, k: po.k, G, C: rows.map(r => ({ key: r.key, p: r.p, game: r.gid, tm: r.tm, sig: slSig(r.sig) })) }; Z.feats(SLH, s); const mx = Math.max(30, Math.exp(s.Lh)) * 1.25;
  s.C.forEach((c, i) => { if (!c.f) return; const r = rows[i], l = Z.place(SLM.M, s, c.f, Math.log(Math.max(1, r.place))), q = Z.quants(SLM.sp, l), cap = x => Math.max(1, Math.min(mx, Math.exp(x)));
    r.old = r.place; r.place = Math.exp(l); r.lo = cap(q[3]); r.hi = cap(q[15]); r.lsd = (q[15] - q[3]) / 1.683; r.top20 = Z.chance(q, 20); r.top10 = Z.chance(q, 10); r.pts = Z.karma(q, mx); r.ev = r.p * r.pts * (SLM.trim || 1); r.sl = { f: c.f, l, q } });
  SLV[id] = { s, rows: rows.slice() } }

// ---------- the competing models (ui/models.js) ----------
// data/models/active.json says which model the site uses in each sport. "P" is the one above. Nothing changes it by itself: to switch, or to go back, edit that file
let MDA = null, MDW = null, MDH = null, MDHK = "", MDS = {};
const mdOn = () => (MDA && MDA[LG]) || "P";
async function mdLoad() { const get = u => fetch(u, { cache: "no-cache" }).then(r => r.ok ? r.json() : null).catch(() => null), a = await get("data/models/active.json") || {}; if ((a[LG] || "P") !== "P" || TRK === LG) MDW = await get("data/models/" + LG + "_w.json"); MDA = a; if (MDW && mdOn() !== "P") try { dailyRender() } catch (e) { } }
function mdHist() { const k = PLMK + "|" + KNV; if (MDHK === k) return MDH; MDHK = k; MDH = null; try { const S = slPast(); if (S.length >= 12) MDH = HPModels.build(S) } catch (e) { console.error(e) } return MDH }
// every model's guess for one poll: [{l, q, ch} or null] in the order of x.s.C, or null when nothing is learned yet
function mdAsk(x) { const H = MDW && MDW.ver === HPModels.VER && mdHist(); if (!H) return null; if (!x.out) { HPModels.facts(H, x.s); x.out = HPModels.tonight(MDW, x.s, x.P) } return x.out }
function mdApply(rows, po, G, sig) {
  const id = mdOn(); if (TRK !== LG && id === "P") return; const T = PRO || LG === "f" ? plGames(po.stat) : null, tm = r => { const g = T && T.get(r.key); return g && g.tm || r.tm };   // the team as the past polls name it
  const x = MDS[po.day + "|" + po.stat] = { s: { day: po.day, stat: po.stat, k: po.k, G, C: rows.map((r, i) => ({ key: r.key, p: r.p, game: r.gid, tm: tm(r), sig: sig[i] })) }, rows: rows.slice(), P: rows.map(r => Math.log(Math.max(1, r.place))) };
  if (id === "P") return; const O = mdAsk(x); if (!O) return; const mx = Math.max(30, Math.exp(x.s.Lh)) * 1.25, cap = v => Math.max(1, Math.min(mx, Math.exp(v)));
  O.forEach((o, i) => { const r = rows[i], q = o && o.q[id]; if (!q) return; r.place = Math.exp(o.l[id]); r.lo = cap(q[3]); r.hi = cap(q[15]); r.lsd = (q[15] - q[3]) / 1.683; r.top10 = o.ch[id][1]; r.top20 = HPSlate.chance(q, 20); r.pts = HPSlate.karma(q, mx); r.ev = r.p * r.pts * (SLM && SLM.trim || 1); delete r.sl }) }
function slApply(rows, po, G) { const sig = rows.map(r => slSig(r.sig)); slCore(rows, po, G); try { mdApply(rows, po, G, sig) } catch (e) { console.error(e) } }

// ---------- the section ----------
const slPct = x => Math.round(100 * x) + "%", slN = x => x == null || !isFinite(x) ? "–" : Math.round(x);
function slHard(s) { if (s.pool < 15) return { b: 0, w: "only " + s.pool + " likely hitters to pick from" }; const L = SLH.L.filter(x => x.stat === s.stat).map(x => x.dif); if (L.length < 5) return null; const b = L.filter(x => x < s.dif).length / L.length; return { b, w: b > .8 ? "much stronger than usual" : b > .6 ? "stronger than usual" : b >= .4 ? "about average" : b >= .2 ? "weaker than usual" : "much weaker than usual" } }
const slSize = s => s.pool <= SLM.cut[0] ? "small" : s.pool <= SLM.cut[1] ? "medium" : "large";
function slWhy(v, r) {
  const Z = HPSlate, s = v.s, P = Z.profile(SLH, s, r.key, SLM.cut), W = Z.why(SLM.M, s, r.sl.f, r.sl.l).filter(x => Math.abs(x.d) >= .5), sz = ["small", "medium", "large"], o = n => dsOrd(Math.round(n));
  let h = `<p><b>Why ${o(r.place)}?</b> ` + (W.length ? "Compared with an ordinary player on an ordinary day: " + W.map(x => `${esc(x.n)} <span class="nw">${x.d < 0 ? "moves him up" : "moves him down"} ${Math.abs(x.d) < 1.5 ? "about 1 place" : Math.round(Math.abs(x.d)) + " places"}</span>`).join("; ") + "." : "Everything about him is close to ordinary for this sport.") + ` The older formula alone said ${o(r.old)}.</p>`;
  h += P.n ? `<p><b>His record in ${esc(dsLabel(s.stat, s.k)).replace(/^\d+\+?\s*/, "")} polls</b> (${P.n} he played, on the list in ${P.listed})${P.listed ? `: average ${o(P.avg)}, middle ${o(P.med)}, best ${o(P.best)}, worst ${o(P.worst)}. In the top 5 ${P.top[0]} time${P.top[0] === 1 ? "" : "s"}, top 10 ${P.top[1]}, top 25 ${P.top[2]}.` : ": nobody picked him."} He finishes ahead of ${slPct(P.pct)} of the list on average${P.sd != null ? `, give or take ${Math.round(100 * P.sd)} points` : ""}${P.recent && P.n > 5 ? `, and ${slPct(P.recent.pct)} in his last 5` : ""}.</p>` : "<p>He has no saved poll in this stat yet, so his popularity comes from his chance to hit and his other stats.</p>";
  if (P.n) h += `<table class="slt"><thead><tr><th>Slate size</th><th>Polls</th><th>Ahead of</th><th>Average place</th></tr></thead><tbody>${P.size.map((x, i) => `<tr${sz[i] === slSize(s) ? ' class="now"' : ""}><td>${sz[i][0].toUpperCase() + sz[i].slice(1)}${sz[i] === slSize(s) ? " (this one)" : ""}</td><td>${x ? x.n : 0}</td><td>${x ? slPct(x.pct) : "–"}</td><td>${x ? slN(x.place) : "–"}</td></tr>`).join("")}</tbody></table>`;
  if (P.like.length) h += `<p><b>His closest past slates:</b> ${P.like.map(x => `${x.day.slice(5).replace("-", "/")} (${x.G} games, ${x.pool} players): ${x.place ? o(x.place) + " of " + x.n : "not picked"}`).join("; ")}.</p>`;
  return h }
function slSection(day, polls) {
  if (!slOn()) return ""; const A = polls.filter(p => SLV[day + "|" + p.stat]); if (!A.length) return ""; const po = A.find(p => p.stat === SLST) || A[0], v = SLV[day + "|" + po.stat], s = v.s, H = slHard(s), R = v.rows.filter(r => r.sl).sort((a, b) => a.place - b.place), Lh = Math.max(20, Math.exp(s.Lh)), T = SLM.test, n = SLALL ? R.length : 15, sim = SLH.L.filter(x => x.stat === s.stat && ((x.q - s.q) / .4) ** 2 + ((x.dif - s.dif) / .25) ** 2 < 2).sort((a, b) => Math.abs(a.q - s.q) - Math.abs(b.q - s.q));
  const pct = r => Math.max(0, Math.min(1, 1 - (r.place - 1) / Lh)), seen = r => (SLH.P.get(r.key) || []).filter(x => x.stat === s.stat);
  const by = r => { const x = HPSlate.profile(SLH, s, r.key, SLM.cut); return `<td>${x.like.length ? slN(HPSlate.avg(x.like.map(q => q.place || q.n + 1))) : "–"}</td><td>${x.size[0] ? slPct(x.size[0].pct) : "–"}</td><td>${x.size[2] ? slPct(x.size[2].pct) : "–"}</td>` };
  let h = `<p class="sub">Where each player should finish among everyone people can pick that day. A place counts votes, not stats: 1st is the most picked. Tap a player for the reasons.</p>`;
  h += `<div class="tabs" role="group" aria-label="Stat">${A.map(p => `<button type="button" data-slst="${esc(p.stat)}" class="${p === po ? "on" : ""}">${esc(dsLabel(p.stat, p.k))}</button>`).join("")}</div>`;
  h += `<dl class="slf"><div><dt>Slate</dt><dd>${s.G} game${s.G === 1 ? "" : "s"}, ${slSize(s)}</dd></div><div><dt>Players in the running</dt><dd>${s.pool}</dd></div><div><dt>Expected list</dt><dd>about ${Math.round(Lh)}</dd></div><div><dt>Competition</dt><dd>${H ? H.w : "too few polls to say"}</dd></div></dl>`;
  h += `<p class="sub">${sim.length ? `Most like ${sim.slice(0, 3).map(x => x.day.slice(5).replace("-", "/") + " (" + x.G + " games, " + Math.round(Math.exp(x.n)) + " on the list)").join(", ")}${sim.length > 3 ? ` and ${sim.length - 3} more` : ""}.` : "No past slate is close to this one, so the projections lean on the general pattern."}<span id="slmv"></span></p>`;
  h += `<div class="wrap"><table class="slp"><thead><tr><th>Player</th><th>Place</th><th>Likely range</th><th>Ahead of</th><th>Top 20</th><th>Similar slates</th><th>Small slates</th><th>Large slates</th><th>Polls</th></tr></thead><tbody>${R.slice(0, n).map(r => { const o = SLXOPEN.has(po.stat + r.key);
    return `<tr><td><button type="button" class="lnk" data-slp="${esc(po.stat + r.key)}" aria-expanded="${o}">${esc(r.name)}</button></td><td><b>${dsOrd(Math.round(r.place))}</b></td><td>${Math.round(r.lo)}–${Math.round(r.hi)}</td><td>${slPct(pct(r))}</td><td>${slPct(r.top20)}</td>${by(r)}<td>${seen(r).length}</td></tr>` + (o ? `<tr class="slw"><td colspan="9"><div>${slWhy(v, r)}</div></td></tr>` : "") }).join("")}</tbody></table></div>`;
  if (R.length > 15) h += `<button type="button" id="slall">${SLALL ? "Show the first 15" : `Show all ${R.length}`}</button>`;
  h += `<p class="sub">Likely range: 60% of real places land inside it. Ahead of: the share of the list he should beat. Similar slates: his average place on the past days most like this one. Small and large slates: the share of the list he beat there; look at Polls before trusting it.</p>`;
  h += `<p class="sub">Tested on ${T.days} days (${T.from.slice(5).replace("-", "/")} to ${T.to.slice(5).replace("-", "/")}), each projected from earlier days only: off by ${T.listed.now.toFixed(1)} places on average, against ${T.listed.was.toFixed(1)} for the older formula, and closer on ${T.better} of ${T.days} days.${SLM.live && SLM.live.days ? ` Live since ${SLM.live.from.slice(5).replace("-", "/")}: ${SLM.live.now.toFixed(1)} against ${SLM.live.was.toFixed(1)}.` : ""} It learns again whenever new results are saved, and switches itself off if it stops being closer.</p>`;
  return dsDet("slate", false, `Slate-adjusted placement <small>${s.G} game${s.G === 1 ? "" : "s"}, ${s.pool} players${H && s.pool >= 15 ? ", competition " + H.w : ""}</small>`, h) }
// how much the day's changes (injuries, lineups, prices) have moved the projections since they were first saved (data/track, every hour)
async function slMoves(day, stat) { const e = document.getElementById("slmv"); if (!e) return; if (!SLT || SLT.day !== day || Date.now() - SLTT > 6e5) { SLTT = Date.now(); SLT = await fetch("data/track/" + LG + "/" + day + ".json?t=" + Date.now(), { cache: "no-store" }).then(r => r.ok ? r.json() : null).catch(() => null) || { day, polls: [] } }
  const q = SLT.polls.find(p => p.stat === stat), L = q && q.hist, x = document.getElementById("slmv"); if (!x || !L || !L.length) return; const out = [...new Set(L.flatMap(h => h.out))], mv = L[L.length - 1].since;
  x.textContent = ` Since the first projection of the day${out.length ? `, ${out.length} player${out.length === 1 ? "" : "s"} dropped out (${out.slice(0, 3).join(", ")}${out.length > 3 ? "…" : ""}) and` : ""} places have moved by ${mv.toFixed(1)} on average.` }
function slWire(b, day, polls) { const again = () => { try { dailyRender() } catch (e) { } };
  b.querySelectorAll("[data-slst]").forEach(x => x.onclick = () => { SLST = x.dataset.slst; again() });
  b.querySelectorAll("[data-slp]").forEach(x => x.onclick = () => { const k = x.dataset.slp; SLXOPEN.has(k) ? SLXOPEN.delete(k) : SLXOPEN.add(k); again(); const y = [...document.querySelectorAll("[data-slp]")].find(z => z.dataset.slp === k); if (y) y.focus({ preventScroll: true }) });
  const a = document.getElementById("slall"); if (a) a.onclick = () => { SLALL = !SLALL; again() };
  const d = b.querySelector('details[data-dk="slate"]'); if (d) { const go = () => { if (!d.open) return; const on = b.querySelector("[data-slst].on"); if (on) slMoves(day, on.dataset.slst) }; go(); d.addEventListener("toggle", go) } }
