/* The consensus lab's job.  node consensus/run.js           collect prices, predict matches that have not started, grade finished ones, write the report
                             node consensus/run.js research  the same, then try new configurations on the validation seasons (weekly)
   Files in data/consensus: obs, pred and log are only ever added to. A saved prediction is never changed. Rules: PLAN.md */
(function (root) {
  "use strict";
  const node = typeof module !== "undefined", LAB = root.LAB || require("./engine.js"), SRC = root.SOURCES || require("./sources.js");
  const DIR = "data/consensus/", MKS = ["x12", "ou25"], r4 = x => x == null || x !== x ? null : Math.round(x * 1e4) / 1e4, r6 = x => x == null || x !== x ? null : Math.round(x * 1e6) / 1e6;
  const lines = t => (t || "").split("\n").filter(Boolean).map(l => JSON.parse(l));
  const slim = g => g && ({ n: g.n, weeks: g.weeks, gain: r6(g.gain), se: r6(g.se), p: r4(g.p), lo: r6(g.lo), hi: r6(g.hi) });
  const slimM = m => ({ n: m.n, ll: r6(m.ll), brier: r6(m.brier), acc: r4(m.acc), ece: r4(m.ece), cal: m.cal.map(c => [r4(c[0]), r4(c[1]), c[2]]) });

  async function main(io, mode) {
    const iso = new Date(io.now).toISOString(), month = iso.slice(0, 7), logs = [], log = (what, text) => logs.push({ t: iso, what, text });
    const J = async (f, d) => { const t = await io.read(DIR + f); return t ? JSON.parse(t) : d }, champs = await J("champions.json"), man = await J("manifest.json", { files: {} });
    const status = {}; let M, up = { matches: [], modified: null };
    M = await SRC.footballData.history(io, man, log);
    try { up = await SRC.footballData.upcoming(io); status["football-data"] = { ok: true, matches: M.length, modified: up.modified } } catch (e) { log("failed", e.message); status["football-data"] = { ok: false, matches: M.length, why: e.message } }

    // ---- 1. save today's prices, only when something changed. Matches that already started are never saved as if they were early prices
    const known = new Set(M.filter(m => m.hg != null).map(m => m.id)), open = m => m.ko && Date.parse(m.ko) - 5 * 6e4 > io.now, fresh = up.matches.filter(m => open(m) && !known.has(m.id));
    const obsAll = []; for (const f of await io.list(DIR + "obs/")) obsAll.push(...lines(await io.read(DIR + "obs/" + f))); const last = {}; obsAll.forEach(o => last[o.id] = o);
    const newObs = []; for (const m of fresh) { const h = LAB.hash(JSON.stringify(m.o)); if (last[m.id] && last[m.id].h === h) continue; const o = { t: iso, src: "football-data", srcTime: up.modified, id: m.id, ko: m.ko, h, o: m.o }; newObs.push(o); last[m.id] = o }
    if (newObs.length) await io.append(DIR + `obs/${month}.jsonl`, newObs.map(x => JSON.stringify(x)).join("\n") + "\n");
    const key = io.env(SRC.oddsApi.key); if (key) { try { const s = await SRC.oddsApi.snapshots(io, key, log); if (s.length) await io.append(DIR + `us/${month}.jsonl`, s.map(x => JSON.stringify(x)).join("\n") + "\n"); status["odds-api"] = { ok: s.length > 0, matches: s.length } } catch (e) { log("failed", "odds-api: " + String(e.message).replace(key, "***")); status["odds-api"] = { ok: false } } } else status["odds-api"] = { ok: false, off: true };

    // ---- 2. predict. Same code as the test: upcoming matches are rows without a result at the end
    const have = new Set(M.map(m => m.id)), rows = M.concat(fresh.filter(m => !have.has(m.id))), D = {}, preds = []; for (const f of await io.list(DIR + "pred/")) preds.push(...lines(await io.read(DIR + "pred/" + f)));
    const done = new Set(preds.map(p => [p.id, p.mk, p.role].join("#"))), newP = [], run = {};
    for (const mk of MKS) {
      const d = D[mk] = LAB.build(rows, mk), c = champs[mk], cfg = { base: LAB.BASE, A: c.A, B: c.B, C: c.C }; (champs.challengers || []).filter(x => x.mk === mk).forEach(x => cfg[x.role] = x.c);
      const P = {}, W = {}; for (const role of Object.keys(cfg)) { W[role] = cfg[role].eng === "C" ? [] : new Float32Array(d.N * d.B); P[role] = LAB.runCfg(d, cfg[role], P.A, P.B, W[role]) } run[mk] = { cfg, P, W };
      const F = new Map(fresh.map(m => [m.id, m])); for (let i = 0; i < d.N; i++) { const m = F.get(d.id[i]); if (!m || d.y[i] >= 0) continue;
        for (const role in cfg) { if (done.has([m.id, mk, role].join("#")) || !(P[role][i * d.K] > 0)) continue; const w = cfg[role].eng === "C" ? { A: r4(W[role][i][0]), B: r4(W[role][i][1]) } : Object.fromEntries(d.books.map((b, j) => [b, r4(W[role][i * d.B + j])]).filter(x => x[1] > 0));
          newP.push({ t: iso, id: m.id, ko: m.ko, mk, role, cfg: LAB.cid(cfg[role]), v: LAB.VERSION, obs: last[m.id].h, w, p: Array.from(P[role].subarray(i * d.K, i * d.K + d.K), r6) }) } }
    }
    if (newP.length) await io.append(DIR + `pred/${month}.jsonl`, newP.map(x => JSON.stringify(x)).join("\n") + "\n"); preds.push(...newP);

    // ---- 3. grade the saved predictions. The live record is the only proof for anything chosen after the test seasons were opened
    const R = new Map(M.filter(m => m.hg != null).map(m => [m.id, m])), live = {}; let waiting = 0, voided = 0; const ids = new Set(preds.map(p => p.id)); ids.forEach(id => { if (!R.has(id)) { if (LAB.dayNum(id.split("|")[1]) < io.now / 864e5 - 10) voided++; else waiting++ } });
    for (const mk of MKS) { const d = D[mk], at = new Map(d.id.map((x, i) => [x, i])), L = {}, roles = [...new Set(preds.filter(p => p.mk === mk).map(p => p.role))]; live[mk] = {};
      for (const role of roles) { const l = L[role] = new Float32Array(d.N).fill(NaN); for (const p of preds) if (p.mk === mk && p.role === role && p.t < p.ko) { const i = at.get(p.id); if (i !== undefined && d.y[i] >= 0) l[i] = -Math.log(p.p[d.y[i]]) } }
      const all = LAB.maskOf(d, () => true), cl = L.base ? LAB.compare(d, LAB.lossOf(d, d.close), L.base, all) : null; for (const role of roles) { let n = 0, s = 0; L[role].forEach(x => { if (x === x) { n++; s += x } }); const g = role === "base" || !n ? null : LAB.compare(d, L[role], L.base, all, n > 50 ? 2000 : 0); live[mk][role] = { n, ll: n ? r6(s / n) : null, vs: slim(g), cfg: LAB.cid(run[mk].cfg[role] || {}), enough: n >= 2000 } }
      const rs = roles.filter(r => live[mk][r].vs), h = LAB.holm(rs.map(r => live[mk][r].vs.p)); rs.forEach((r, i) => { const x = live[mk][r]; x.ph = r4(h[i]); x.ready = x.enough && x.vs.gain > 0 && h[i] < .05 && cl && x.vs.gain >= .1 * cl.gain }) }

    // ---- 4. the one look at the test seasons, kept as it was
    let exam = await J("exam.json"); if (!exam) { const X = {}, k = [], p = []; for (const mk of MKS) { X[mk] = LAB.exam(D[mk], champs[mk]); for (const v in X[mk].vs) if (v !== "ctl>A") { k.push([mk, v]); p.push(X[mk].vs[v].p) } }
      const h = LAB.holm(p); exam = { opened: iso, engine: LAB.VERSION }; for (const mk of MKS) { const x = X[mk], ph = {}; k.forEach(([m, v], i) => { if (m === mk) ph[v] = h[i] });
        exam[mk] = { n: x.n, close: slim(x.close), m: Object.fromEntries(Object.entries(x.m).map(([a, b]) => [a, slimM(b)])), vs: Object.fromEntries(Object.entries(x.vs).map(([a, b]) => [a, Object.assign(slim(b), { ph: r4(ph[a]), val: r6(x.val[a].gain) })])), seasons: Object.fromEntries(Object.entries(x.seasons).map(([s, v]) => [s, Object.fromEntries(Object.entries(v).map(([a, b]) => [a, slim(b)]))])), leagues: Object.fromEntries(Object.entries(x.leagues).map(([s, v]) => [s, Object.fromEntries(Object.entries(v).map(([a, b]) => [a, slim(b)]))])), verdict: Object.fromEntries(["A", "B", "C"].map(e => [e, LAB.judge(x, e, ph, LAB.cid(champs[mk][e]) === LAB.cid(LAB.BASE))])) } }
      await io.write(DIR + "exam.json", JSON.stringify(exam)); log("exam", "the test seasons were scored for the locked champions") }

    // ---- 5. weekly: new candidates, always kept in the record, good or bad
    let ex = await J("experiments.json"); if (mode === "research" || !ex) { const gen = (ex && ex.generated) || { x12: [], ou25: [] }, was = ex ? Object.fromEntries(MKS.map(mk => [mk, new Map(ex[mk].map(x => [x.id, x.first]))])) : null, nw = { updated: iso, engine: LAB.VERSION, period: "validation seasons 2021-22 to 2023-24", generated: gen }; champs.challengers = champs.challengers || [];
      for (const mk of MKS) { if (ex) gen[mk].push(...LAB.mutate(mk, ex[mk], gen[mk], LAB.weekOf(Math.floor(io.now / 864e5)))); const r = LAB.research(D[mk], gen[mk], champs[mk]);
        nw[mk] = r.all.map(x => ({ id: x.id, c: x.c, n: x.n, ll: r6(x.ll), brier: r6(x.brier), ece: r4(x.ece), gain: r6(x.gain), se: r6(x.se), ph: r4(x.ph), vc: r6(x.vc), vcSe: r6(x.vcSe), first: (was && was[mk].get(x.id)) || iso.slice(0, 10), status: x.c.control ? "control" : x.c.books && x.c.books.length ? "book set, for study only" : ["A", "B", "C"].some(e => LAB.cid(champs[mk][e]) === x.id) ? "champion of its engine" : "tested" }));
        // a new idea that beats its engine's champion clearly on validation is only allowed to compete live; it can never win on old data
        for (const e of ["A", "B", "C"]) if (!champs.challengers.some(x => x.mk === mk && x.c.eng === e)) { const b = nw[mk].filter(x => x.c.eng === e && !x.c.books && !x.c.control && x.status === "tested" && x.vcSe > 0 && x.vc > 2 * x.vcSe).sort((a, z) => z.vc - a.vc)[0]; if (b) { champs.challengers.push({ mk, role: e + "2", c: b.c, since: iso }); b.status = "challenger, judged live"; log("challenger", `${mk} ${b.id}`) } } }
      nw.candidates = [...(ex && ex.candidates || []), { at: iso, tried: nw.x12.length + nw.ou25.length }]; ex = nw; await io.write(DIR + "experiments.json", JSON.stringify(ex)); await io.write(DIR + "champions.json", JSON.stringify(champs, null, 1)); log("research", `${nw.x12.length + nw.ou25.length} configurations scored on validation`) }

    // ---- 6. the report for consensus.html
    const rep = { updated: iso, engine: LAB.VERSION, status, matches: M.length, resultsTo: M.reduce((a, m) => m.hg != null && m.date > a ? m.date : a, ""), live, liveMeta: { predictions: preds.length, matches: ids.size, waiting, voided, since: preds.length ? preds[0].t : null }, experiments: { updated: ex.updated, n: MKS.reduce((a, k) => a + ex[k].length, 0) }, mk: {} };
    for (const mk of MKS) { const d = D[mk], { P, W, cfg } = run[mk], end = LAB.dayNum(rep.resultsTo), yr = LAB.maskOf(d, i => d.day[i] > end - 365), base = LAB.lossOf(d, P.base), months = {}, roll = {};
      for (const role in cfg) roll[role] = { id: LAB.cid(cfg[role]), label: LAB.label(cfg[role]), m: slimM(LAB.metrics(d, P[role], yr)), vs: role === "base" ? null : slim(LAB.compare(d, LAB.lossOf(d, P[role]), base, yr, 1000)) };
      for (let i = 0; i < d.N; i++) { const q = d.m[i].date.slice(0, 7); if (q < "2021-07") continue; const x = months[q] = months[q] || { n: 0, A: new Float64Array(d.B), B: new Float64Array(d.B) }; x.n++; for (const e of ["A", "B"]) for (let j = 0; j < d.B; j++) x[e][j] += W[e][i * d.B + j] }
      const wh = Object.entries(months).sort((a, b) => a[0] < b[0] ? -1 : 1).map(([q, x]) => [q, ...["A", "B"].map(e => Object.fromEntries(d.books.map((b, j) => [b, Math.round(x[e][j] / x.n * 1000) / 1000]).filter(z => z[1] > 0)))]);
      const seasons = [...new Set(d.season)].filter(s => !LAB.SPLIT.warm.includes(s)), card = m => LAB.bookCards(d, m).map(b => b.small ? b : { b: b.b, n: b.n, margin: r4(b.margin), ll: r6(b.ll), brier: r6(b.brier), rmse: r4(Math.sqrt(b.brier / d.K)), ece: r4(b.ece), res: r6(b.res), resSe: r6(b.resSe), clv: r6(b.clv), clvSe: r6(b.clvSe), closeLl: r6(b.closeLl) });
      rep.mk[mk] = { roll, bad: d.bad, books: card(yr), bookSeasons: Object.fromEntries(seasons.map(s => [s, card(LAB.maskOf(d, i => d.season[i] === s)).filter(b => !b.small).map(b => [b.b, b.n, b.res, b.resSe, b.clv, b.clvSe])])), weights: wh } }
    rep.next = fresh.sort((a, b) => a.ko < b.ko ? -1 : 1).slice(0, 80).map(m => ({ id: m.id, ko: m.ko, mk: Object.fromEntries(MKS.map(mk => { const d = D[mk], i = d.id.indexOf(m.id); if (i < 0) return null; const av = d.books.map((b, j) => j).filter(j => d.lp.power[(i * d.B + j) * d.K] === d.lp.power[(i * d.B + j) * d.K]), v = av.map(j => Math.exp(d.lp.power[(i * d.B + j) * d.K])), mean = v.reduce((a, x) => a + x, 0) / v.length, out = LAB.outliers(av, j => d.lp.power.subarray((i * d.B + j) * d.K, (i * d.B + j + 1) * d.K), d.K, 3), saved = {}; preds.filter(p => p.id === m.id && p.mk === mk).forEach(p => saved[p.role] = { p: p.p.map(r4), w: p.w, t: p.t });
      return [mk, { n: v.length, sd: v.length > 1 ? r4(Math.sqrt(v.reduce((a, x) => a + (x - mean) ** 2, 0) / (v.length - 1))) : null, iqr: r4(LAB.quant(v, .75) - LAB.quant(v, .25)), out: [...out].map(j => d.books[j]), o: Object.fromEntries(av.map(j => [d.books[j], m.o[mk][d.books[j]]])), saved }] }).filter(Boolean)) }));
    log("run", `${newObs.length} new price sets, ${newP.length} new predictions, ${waiting} matches waiting for a result`); man.updated = iso;
    await io.write(DIR + "manifest.json", JSON.stringify(man)); await io.write(DIR + "report.json", JSON.stringify(rep)); await io.append(DIR + `log/${month}.jsonl`, logs.map(x => JSON.stringify(x)).join("\n") + "\n"); return { rep, logs };
  }
  root.RUN = { main };
  if (node && require.main === module) {
    const fs = require("fs"), path = require("path"), base = path.join(__dirname, ".."), cache = path.join(base, ".lab-cache"), P = f => path.join(base, f), mk = f => fs.mkdirSync(path.dirname(f), { recursive: true }), rd = f => fs.existsSync(f) ? fs.readFileSync(f, "utf8") : null, wait = ms => new Promise(r => setTimeout(r, ms));
    const io = { now: Date.now(), env: k => process.env[k] || null, read: async f => rd(P(f)), write: async (f, t) => { mk(P(f)); fs.writeFileSync(P(f) + ".tmp", t); fs.renameSync(P(f) + ".tmp", P(f)) }, append: async (f, t) => { mk(P(f)); fs.appendFileSync(P(f), t) }, list: async d => fs.existsSync(P(d)) ? fs.readdirSync(P(d)).filter(x => x.endsWith(".jsonl")).sort() : [],
      cacheRead: async f => rd(path.join(cache, f)), cacheWrite: async (f, t) => { mk(path.join(cache, f)); fs.writeFileSync(path.join(cache, f), t) },
      fetch: async (u, once) => { let r = { status: 0, text: "" }; for (let i = 0; i < (once ? 1 : 3); i++) { await wait(300 + i * 4000); try { const q = await fetch(u, { headers: { "User-Agent": "personal-hoops-picks/1.0 (a few requests per day)" }, signal: AbortSignal.timeout(45000) }); r = { status: q.status, text: Buffer.from(await q.arrayBuffer()).toString("utf8"), modified: q.headers.get("last-modified"), headers: Object.fromEntries(q.headers) }; if (q.status === 200 || (q.status >= 400 && q.status < 500 && q.status !== 429)) break } catch (e) { r = { status: 0, text: "" } } } return r } };
    main(io, process.argv[2]).then(x => x.logs.forEach(l => console.log(l.what + ": " + l.text))).catch(e => { console.error("::error::" + e.message); process.exit(1) });
  } else if (node) module.exports = root.RUN;
})(typeof globalThis !== "undefined" ? globalThis : this);
