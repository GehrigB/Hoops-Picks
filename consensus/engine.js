/* The math of the consensus lab. No input or output here: run.js, test.html and consensus.html all use this one file. Rules: PLAN.md.
   Engine A pools the books' prices of one match. Engine B weights the books by how good they were before. Engine C joins the two.
   Every prediction for day d uses only matches played on day d - EMBARGO or earlier. */
(function (root) {
  "use strict";
  const VERSION = "lab-1.0.0", EMBARGO = 4, EPS = 1e-9;
  const SPLIT = { warm: ["1920", "2021"], val: ["2122", "2223", "2324"], test: ["2425", "2526", "2627"], testEnd: "2026-12-27" };
  const NAMES = { B365: "Bet365", BW: "bwin", IW: "Interwetten", PS: "Pinnacle", VC: "VC Bet", WH: "William Hill", BF: "Betfair Sportsbook", "1XB": "1xBet", BMGM: "BetMGM", CL: "Coral", LB: "Ladbrokes", BFD: "Betfred", BV: "BetVictor", PP: "Paddy Power", SKB: "Sky Bet", BFE: "Betfair Exchange", AVG: "Published market average" };
  const MARKETS = {
    x12: { name: "Match winner", out: ["Home", "Draw", "Away"], books: ["B365", "BW", "IW", "PS", "VC", "WH", "BF", "1XB", "BMGM", "CL", "LB", "BFD", "BV", "PP", "SKB", "BFE"], cols: (b, c) => ["H", "D", "A"].map(x => b + (c ? "C" : "") + x), res: m => m.hg > m.ag ? 0 : m.hg === m.ag ? 1 : 2 },
    ou25: { name: "Over/under 2.5 goals", out: ["Over", "Under"], books: ["B365", "PS", "BFE"], cols: (b, c) => [">2.5", "<2.5"].map(x => (b === "PS" ? "P" : b) + (c ? "C" : "") + x), res: m => m.hg + m.ag > 2.5 ? 0 : 1 }
  };
  const DEVIG = ["prop", "power", "shin"];

  // ---------- small tools
  const dayNum = s => Math.round(Date.parse(s + "T00:00:00Z") / 864e5), dayStr = d => new Date(d * 864e5).toISOString().slice(0, 10), weekOf = d => Math.floor((d + 3) / 7);
  const hash = s => { let a = 0x811c9dc5, b = 0x1000193; for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 16777619); b = Math.imul(b ^ c, 2246822519) } return ((a >>> 0).toString(16).padStart(8, "0") + (b >>> 0).toString(16).padStart(8, "0")) };
  const rng = seed => () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296 };
  const median = a => { const s = [...a].sort((x, y) => x - y), n = s.length; return n ? (n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) : NaN };
  const quant = (a, q) => { const s = [...a].sort((x, y) => x - y), p = (s.length - 1) * q, i = Math.floor(p); return s.length ? s[i] + ((s[i + 1] ?? s[i]) - s[i]) * (p - i) : NaN };
  const wmedian = (v, w) => { const ix = v.map((_, i) => i).sort((a, b) => v[a] - v[b]), t = w.reduce((a, b) => a + b, 0); let c = 0; for (let j = 0; j < ix.length; j++) { c += w[ix[j]]; if (Math.abs(c - t / 2) < 1e-12 * t && j + 1 < ix.length) return (v[ix[j]] + v[ix[j + 1]]) / 2; if (c > t / 2) return v[ix[j]] } return NaN };
  const normCdf = z => { const t = 1 / (1 + .2316419 * Math.abs(z)), d = .3989422804 * Math.exp(-z * z / 2), p = d * t * (.31938153 + t * (-.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429)))); return z > 0 ? 1 - p : p };

  // ---------- margin removal: decimal odds -> chances that add up to 1
  function devig(odds, how) {
    const q = odds.map(o => 1 / o), s = q.reduce((a, b) => a + b, 0);
    if (how === "power") { let lo = .2, hi = 5; for (let i = 0; i < 40; i++) { const k = (lo + hi) / 2; let t = 0; for (const x of q) t += Math.pow(x, k); if (t > 1) lo = k; else hi = k } const p = q.map(x => Math.pow(x, (lo + hi) / 2)), t = p.reduce((a, b) => a + b, 0); return p.map(x => x / t) }
    if (how === "shin" && s > 1) { const f = z => q.map(x => (Math.sqrt(z * z + 4 * (1 - z) * x * x / s) - z) / (2 * (1 - z))); let lo = 0, hi = .5; for (let i = 0; i < 40; i++) { const z = (lo + hi) / 2; if (f(z).reduce((a, b) => a + b, 0) > 1) lo = z; else hi = z } const p = f((lo + hi) / 2), t = p.reduce((a, b) => a + b, 0); return p.map(x => x / t) }
    return q.map(x => x / s);
  }
  // a price set is used only when every price is there and the margin is believable
  const usable = o => o.every(x => x > 1 && x < 1001) && (s => s > .97 && s < 1.3)(o.reduce((a, x) => a + 1 / x, 0));

  // ---------- data
  function parseCsv(txt) {
    const L = txt.replace(/^\uFEFF|^\u00EF\u00BB\u00BF/, "").split(/\r?\n/), split = l => l.includes('"') ? (l.match(/("([^"]|"")*"|[^,]*)(,|$)/g) || []).map(x => x.replace(/,$/, "").replace(/^"|"$/g, "")) : l.split(",");
    const H = split(L[0]).map(x => x.trim()); return L.slice(1).filter(l => l.replace(/,/g, "").trim()).map(l => { const v = split(l), o = {}; H.forEach((h, i) => { if (h && v[i] !== undefined && v[i] !== "") o[h] = v[i].trim() }); return o });
  }
  const isoDate = s => { const m = /^(\d\d?)\/(\d\d?)\/(\d{2,4})$/.exec(s || ""); return m ? `${m[3].length === 2 ? "20" + m[3] : m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}` : null };
  // one row of football-data.co.uk -> a match with every book's early (o) and closing (c) prices
  function toMatch(r, season) {
    const date = isoDate(r.Date); if (!date || !r.HomeTeam || !r.AwayTeam || !r.Div) return null;
    const hg = parseInt(r.FTHG, 10), ag = parseInt(r.FTAG, 10), m = { id: [r.Div, date, r.HomeTeam, r.AwayTeam].join("|"), div: r.Div, date, time: r.Time || null, home: r.HomeTeam, away: r.AwayTeam, season, hg: isNaN(hg) ? null : hg, ag: isNaN(ag) ? null : ag, o: {}, c: {} };
    for (const k in MARKETS) { const M = MARKETS[k]; m.o[k] = {}; m.c[k] = {}; for (const b of [...M.books, "AVG"]) { const n = b === "AVG" ? "Avg" : b, a = M.cols(n, 0).map(x => parseFloat(r[x])), z = M.cols(n, 1).map(x => parseFloat(r[x])); if (a.some(x => x > 0)) m.o[k][b] = a; if (z.some(x => x > 0)) m.c[k][b] = z } }
    return m;
  }
  // matches -> flat arrays for one market, in date order. Rows without a result (upcoming) are kept and never learned from
  function build(matches, mk) {
    const M = MARKETS[mk], K = M.out.length, seen = new Set(), bad = { duplicate: 0, malformed: 0, noPrice: 0 }, rows = [];
    for (const m of matches) {
      if (seen.has(m.id)) { bad.duplicate++; continue } seen.add(m.id);
      const u = {}; let n = 0; for (const b of M.books) { const o = m.o[mk][b]; if (!o) continue; if (usable(o)) { u[b] = o; n++ } else bad.malformed++ }
      if (!n) { bad.noPrice++; continue } rows.push([m, u]);
    }
    rows.sort((a, b) => a[0].date < b[0].date ? -1 : a[0].date > b[0].date ? 1 : a[0].id < b[0].id ? -1 : 1);
    const N = rows.length, B = M.books.length, divs = [...new Set(rows.map(r => r[0].div))].sort();
    const D = { mk, K, B, N, books: M.books, divs, bad, id: rows.map(r => r[0].id), m: rows.map(r => r[0]), day: new Int32Array(N), week: new Int32Array(N), div: new Int16Array(N), season: rows.map(r => r[0].season), y: new Int8Array(N), nb: new Int16Array(N),
      lp: Object.fromEntries(DEVIG.map(d => [d, new Float32Array(N * B * K).fill(NaN)])), mar: new Float32Array(N * B).fill(NaN), avg: Object.fromEntries(DEVIG.map(d => [d, new Float32Array(N * K).fill(NaN)])), close: new Float32Array(N * K).fill(NaN), clp: new Float32Array(N * B * K).fill(NaN) };
    rows.forEach(([m, u], i) => {
      D.day[i] = dayNum(m.date); D.week[i] = weekOf(D.day[i]); D.div[i] = divs.indexOf(m.div); D.y[i] = m.hg == null ? -1 : M.res(m);
      M.books.forEach((b, j) => { const o = u[b]; if (!o) return; D.nb[i]++; D.mar[i * B + j] = o.reduce((a, x) => a + 1 / x, 0) - 1; for (const d of DEVIG) devig(o, d).forEach((p, k) => D.lp[d][(i * B + j) * K + k] = Math.log(Math.max(EPS, p))) });
      const a = m.o[mk].AVG; if (a && usable(a)) for (const d of DEVIG) devig(a, d).forEach((p, k) => D.avg[d][i * K + k] = Math.log(p));
      const s = new Array(K).fill(0); let n = 0; M.books.forEach((b, j) => { const o = m.c[mk][b]; if (o && usable(o)) { n++; devig(o, "power").forEach((p, k) => { const l = Math.log(Math.max(EPS, p)); s[k] += l; D.clp[(i * B + j) * K + k] = l }) } });
      if (n) { const e = s.map(x => Math.exp(x / n)), t = e.reduce((x, y) => x + y, 0); e.forEach((x, k) => D.close[i * K + k] = x / t) }
    });
    return D;
  }

  // ---------- pooling helpers on match i: w[j] = weight of book j (0 = not used)
  function pool(D, lp, i, w, log, P) {
    const { B, K } = D; let t = 0; for (let k = 0; k < K; k++) P[i * K + k] = 0;
    for (let j = 0; j < B; j++) { const x = lp[(i * B + j) * K]; if (!(w[j] > 0) || x !== x) continue; t += w[j]; for (let k = 0; k < K; k++) { const l = lp[(i * B + j) * K + k]; P[i * K + k] += w[j] * (log ? l : Math.exp(l)) } }
    if (!(t > 0)) { for (let k = 0; k < K; k++) P[i * K + k] = NaN; return }
    let s = 0; for (let k = 0; k < K; k++) { const v = P[i * K + k] / t; s += P[i * K + k] = log ? Math.exp(v) : v } for (let k = 0; k < K; k++) P[i * K + k] /= s;
  }
  const record = (D, rec, i, w) => { if (!rec) return; const { B, K } = D; let t = 0; for (let j = 0; j < B; j++) { const l = D.lp.prop[(i * B + j) * K]; if (l === l) t += w[j] } for (let j = 0; j < B; j++) { const l = D.lp.prop[(i * B + j) * K]; rec[i * B + j] = l === l && t > 0 ? w[j] / t : 0 } };

  // ---------- Engine A: today's prices only
  function runA(D, c, rec) {
    const { N, B, K } = D, P = new Float32Array(N * K), lp = D.lp[c.devig], w = new Float64Array(B);
    if (c.agg === "avgcol") { for (let i = 0; i < N * K; i++) P[i] = Math.exp(D.avg[c.devig][i]); return P }
    const sub = c.books ? c.books.map(b => D.books.indexOf(b)) : null;
    for (let i = 0; i < N; i++) {
      const av = []; for (let j = 0; j < B; j++) if (lp[(i * B + j) * K] === lp[(i * B + j) * K] && (!sub || sub.includes(j))) av.push(j);
      if (sub && av.length < sub.length) { for (let k = 0; k < K; k++) P[i * K + k] = NaN; continue }
      w.fill(0); for (const j of av) w[j] = c.lam ? Math.exp(-c.lam * D.mar[i * B + j]) : 1;
      if (c.agg === "median" || c.agg === "wmedian") { let s = 0; for (let k = 0; k < K; k++) { const v = av.map(j => Math.exp(lp[(i * B + j) * K + k])); s += P[i * K + k] = c.agg === "median" ? median(v) : wmedian(v, av.map(j => w[j])) } for (let k = 0; k < K; k++) P[i * K + k] /= s; record(D, rec, i, w); continue }
      if (c.agg === "trim" && av.length >= 4) { const v = av.map(j => [lp[(i * B + j) * K], j]).sort((a, b) => a[0] - b[0]); w[v[0][1]] = 0; w[v[v.length - 1][1]] = 0 }
      if (c.tau && av.length >= 3) { for (const j of outliers(av, j => lp.subarray((i * B + j) * K, (i * B + j) * K + K), K, c.tau)) w[j] = 0 }
      pool(D, lp, i, w, c.agg === "log", P); record(D, rec, i, w);
    }
    return P;
  }
  // books whose log chance is more than tau robust deviations from the median on any outcome (never fewer than 2 books left)
  function outliers(av, get, K, tau) { const out = new Set(); for (let k = 0; k < K; k++) { const v = av.map(j => get(j)[k]), md = median(v), mad = Math.max(.008, 1.4826 * median(v.map(x => Math.abs(x - md)))); av.forEach((j, a) => { if (Math.abs(v[a] - md) > tau * mad) out.add(j) }) } return av.length - out.size >= 2 ? out : new Set() }

  // ---------- Engine B: weights from earlier matches
  // each book's score minus the equal pool's score on the same match, so books that priced different matches stay comparable
  function excess(D, dv, metric) {
    const key = dv + metric; D.ex = D.ex || {}; if (D.ex[key]) return D.ex[key]; const { N, B, K } = D, lp = D.lp[dv], E = new Float32Array(N * B).fill(NaN), eq = new Float32Array(N * K), w = new Float64Array(B).fill(1);
    for (let i = 0; i < N; i++) { pool(D, lp, i, w, true, eq); const y = D.y[i]; if (y < 0) continue; if (metric === "close" && !(D.close[i * K] > 0)) continue;
      for (let j = 0; j < B; j++) { const o = (i * B + j) * K; if (lp[o] !== lp[o]) continue; let e = 0; if (metric === "close") for (let k = 0; k < K; k++) e += D.close[i * K + k] * (Math.log(eq[i * K + k]) - lp[o + k]); else e = Math.log(eq[i * K + y]) - lp[o + y]; E[i * B + j] = e } }
    return D.ex[key] = E;
  }
  // running score of every book, overall and by league, as known EMBARGO days before each match. fn(i, S, n, SL, nL) is called in date order
  function walk(D, E, c, fn) {
    const { N, B } = D, G = D.divs.length, S = new Float64Array(B), n = new Float64Array(B), SL = new Float64Array(B * G), nL = new Float64Array(B * G); let a = 0, z = 0, T = N ? D.day[0] : 0;
    const add = (i, f) => { for (let j = 0; j < B; j++) { const e = E[i * B + j]; if (e !== e) continue; S[j] += f * e; n[j] += f; const g = D.div[i] * B + j; SL[g] += f * e; nL[g] += f } };
    for (let i = 0; i < N; i++) { const d = D.day[i];
      if (d !== T) { if (c.hl) { const f = Math.pow(.5, (d - T) / c.hl); for (const A of [S, n, SL, nL]) for (let q = 0; q < A.length; q++) A[q] *= f } T = d }
      while (a < N && D.day[a] <= d - EMBARGO) { add(a, c.hl ? Math.pow(.5, (d - D.day[a]) / c.hl) : 1); a++ }
      if (c.win) while (z < a && D.day[z] < d - c.win) { add(z, -1); z++ }
      fn(i, S, n, SL, nL) }
  }
  function runB(D, c, rec) {
    const { N, B, K } = D, P = new Float32Array(N * K), lp = D.lp[c.devig], w = new Float64Array(B), SHR = c.shr || 500, SHL = 1000;
    if (c.kind === "eg") {   // weights that are nudged straight toward lower loss after every match, always pulled a little back to equal
      const W = new Float64Array(B).fill(1), Q = new Float32Array(N * K); let a = 0;
      for (let i = 0; i < N; i++) {
        while (a < N && D.day[a] <= D.day[i] - EMBARGO) { const y = D.y[a]; if (y >= 0 && (c.metric !== "close" || D.close[a * K] > 0)) { pool(D, lp, a, W, true, Q); let t = 0, s = 0, q = 0; const g = [];
          for (let j = 0; j < B; j++) { const o = (a * B + j) * K; if (lp[o] !== lp[o]) continue; let v = 0; for (let k = 0; k < K; k++) v += (Q[a * K + k] - (c.metric === "close" ? D.close[a * K + k] : +(k === y))) * lp[o + k]; g.push([j, v]); t += W[j]; q++ }
          const mg = g.reduce((x, v) => x + v[1], 0) / (q || 1); g.forEach(([j, v]) => { W[j] *= Math.exp(-c.lr * Math.max(-3, Math.min(3, v - mg))); s += W[j] }); g.forEach(([j]) => { W[j] = (1 - c.share) * W[j] * t / s + c.share * t / q }) } a++ }
        pool(D, lp, i, W, true, P); record(D, rec, i, W) }
      return P }
    walk(D, excess(D, c.devig, c.metric), c, (i, S, n, SL, nL) => {
      const est = j => { const g = S[j] / (n[j] + SHR); return c.scope === "league" ? (SL[D.div[i] * B + j] + SHL * g) / (nL[D.div[i] * B + j] + SHL) : g };
      if (c.kind === "top") { const av = []; for (let j = 0; j < B; j++) if (lp[(i * B + j) * K] === lp[(i * B + j) * K]) av.push([est(j), j]); av.sort((x, y) => x[0] - y[0]); w.fill(0); av.slice(0, c.k).forEach(x => w[x[1]] = 1) }
      else for (let j = 0; j < B; j++) w[j] = Math.exp(-c.eta * est(j));
      pool(D, lp, i, w, c.lin ? false : true, P); record(D, rec, i, w) });
    return P;
  }

  // ---------- Engine C: joins A's and B's walk-forward predictions, never the outcomes they are judged on
  function joint(K, a, b, i, ta, tb, out) { let s = 0; for (let k = 0; k < K; k++) s += out[k] = Math.exp(ta * Math.log(a[i * K + k]) + (tb ? tb * Math.log(b[i * K + k]) : 0)); for (let k = 0; k < K; k++) out[k] /= s }
  function runC(D, c, a, b, rec) {
    const { N, K } = D, P = new Float32Array(N * K), o = new Float64Array(K), ok = i => a[i * K] > 0 && b[i * K] > 0;
    if (c.kind === "fixed") { for (let i = 0; i < N; i++) { joint(K, a, b, i, 1 - c.alpha, c.alpha, o); for (let k = 0; k < K; k++) P[i * K + k] = o[k]; if (rec) rec[i] = [1 - c.alpha, c.alpha] } return P }
    if (c.kind === "bma") {   // Bayesian model averaging over a grid of mixes, with older matches fading
      const G = [0, .25, .5, .75, 1], L = new Float64Array(G.length); let x = 0, T = N ? D.day[0] : 0;
      for (let i = 0; i < N; i++) { const d = D.day[i]; if (d !== T) { const f = Math.pow(.5, (d - T) / c.hl); for (let g = 0; g < G.length; g++) L[g] *= f; T = d }
        while (x < N && D.day[x] <= d - EMBARGO) { if (D.y[x] >= 0 && ok(x)) G.forEach((al, g) => { joint(K, a, b, x, 1 - al, al, o); L[g] += Math.log(o[D.y[x]]) * Math.pow(.5, (d - D.day[x]) / c.hl) }); x++ }
        const mx = Math.max(...L), w = Array.from(L, v => Math.exp(v - mx)), t = w.reduce((p, q) => p + q, 0); for (let k = 0; k < K; k++) P[i * K + k] = 0; G.forEach((al, g) => { joint(K, a, b, i, 1 - al, al, o); for (let k = 0; k < K; k++) P[i * K + k] += o[k] * w[g] / t });
        if (rec) { const m = G.reduce((s, al, g) => s + al * w[g] / t, 0); rec[i] = [1 - m, m] } }
      return P }
    // stacking: a small regression on both sets of log chances, refitted every 28 days, held near its starting point by a ridge penalty.
    // temp: the control that only stretches or shrinks A's chances, so that a gain from recalibration is not credited to B
    const two = c.kind === "stack", G = c.scope === "league" ? D.divs.length : 0, start = two ? [.5, .5] : [1, 0]; let cur = [], next = -1e9;
    const fit = (g, end, t0) => { let t = t0.slice(); for (let it = 0; it < 4; it++) { let g0 = c.ridge * (t[0] - t0[0]), g1 = c.ridge * (t[1] - t0[1]), h00 = c.ridge, h11 = c.ridge, h01 = 0;
        for (let i = 0; i < end; i++) { const y = D.y[i]; if (y < 0 || (g >= 0 && D.div[i] !== g) || !ok(i)) continue; joint(K, a, b, i, t[0], t[1], o); let ma = 0, mb = 0, saa = 0, sbb = 0, sab = 0;
          for (let k = 0; k < K; k++) { const la = Math.log(a[i * K + k]), lb = two ? Math.log(b[i * K + k]) : 0; ma += o[k] * la; mb += o[k] * lb; saa += o[k] * la * la; sbb += o[k] * lb * lb; sab += o[k] * la * lb; if (k === y) { g0 -= la; g1 -= lb } }
          g0 += ma; g1 += mb; h00 += saa - ma * ma; h11 += sbb - mb * mb; h01 += sab - ma * mb }
        const det = h00 * h11 - h01 * h01, s0 = (h11 * g0 - h01 * g1) / det, s1 = (h00 * g1 - h01 * g0) / det; t = [t[0] - s0, two ? t[1] - s1 : 0]; if (Math.abs(s0) + Math.abs(s1) < 1e-5) break } return t };
    let e = 0; for (let i = 0; i < N; i++) { const d = D.day[i]; if (d >= next) { while (e < N && D.day[e] <= d - EMBARGO) e++; const all = fit(-1, e, start); cur = [all]; for (let g = 0; g < G; g++) cur.push(fit(g, e, all)); next = d + 28 }
      const t = G ? cur[1 + D.div[i]] : cur[0]; joint(K, a, b, i, t[0], t[1], o); for (let k = 0; k < K; k++) P[i * K + k] = o[k]; if (rec) rec[i] = t }
    return P;
  }

  // ---------- configurations. cx = how complicated (lower is simpler): decides ties
  const PRICE_ONLY = { x12: ["B365", "BW", "IW", "PS", "VC", "WH"], ou25: ["B365", "PS"] };
  const BASE = { eng: "A", agg: "mean", devig: "prop", cx: 0 };
  const cid = c => { const { cx, ...r } = c; return c.eng + "-" + hash(JSON.stringify(Object.keys(r).sort().map(k => [k, r[k]]))).slice(0, 8) };
  function configs(mk) {
    const A = [], B = []; let dx = { prop: 0, power: 1, shin: 1 };
    for (const devig of DEVIG) { const z = dx[devig]; A.push({ eng: "A", agg: "mean", devig, cx: z }, { eng: "A", agg: "log", devig, cx: 1 + z }, { eng: "A", agg: "median", devig, cx: 1 + z }, { eng: "A", agg: "trim", devig, cx: 2 + z }, { eng: "A", agg: "avgcol", devig, cx: 1 + z });
      for (const tau of [2, 3, 5]) A.push({ eng: "A", agg: "log", tau, devig, cx: 3 + z }); for (const lam of [10, 30]) A.push({ eng: "A", agg: "log", lam, devig, cx: 3 + z }); A.push({ eng: "A", agg: "wmedian", lam: 30, devig, cx: 4 + z });
      const U = PRICE_ONLY[mk]; U.forEach(b => A.push({ eng: "A", agg: "mean", books: [b], devig, cx: z })) }
    const U = PRICE_ONLY[mk]; for (let i = 0; i < U.length; i++) for (let j = i + 1; j < U.length; j++) { A.push({ eng: "A", agg: "log", books: [U[i], U[j]], devig: "power", cx: 2 }); for (let k = j + 1; k < U.length; k++) A.push({ eng: "A", agg: "log", books: [U[i], U[j], U[k]], devig: "power", cx: 2 }) }
    const MEM = [{ hl: 90 }, { hl: 365 }, { hl: 1095 }, { win: 365 }, {}];
    for (const devig of ["prop", "power"]) for (const metric of ["result", "close"]) { for (const m of MEM) { for (const eta of [100, 300, 1000]) for (const scope of ["all", "league"]) B.push({ eng: "B", kind: "soft", metric, ...m, eta, scope, devig, cx: 5 + (scope === "league" ? 2 : 0) + (m.hl || m.win ? 1 : 0) + dx[devig] }); }
      for (const k of [1, 2, 3]) for (const m of [{ hl: 365 }, {}]) B.push({ eng: "B", kind: "top", k, metric, ...m, devig, scope: "all", cx: 5 + (m.hl ? 1 : 0) + dx[devig] });
      for (const lr of [.002, .01]) for (const share of [.0005, .005]) B.push({ eng: "B", kind: "eg", lr, share, metric, devig, cx: 7 + dx[devig] }) }
    const C = [{ eng: "C", kind: "fixed", alpha: .25, cx: 10 }, { eng: "C", kind: "fixed", alpha: .5, cx: 10 }, { eng: "C", kind: "fixed", alpha: .75, cx: 10 }, { eng: "C", kind: "bma", hl: 180, cx: 12 }, { eng: "C", kind: "bma", hl: 730, cx: 12 }];
    for (const ridge of [50, 500]) for (const scope of ["all", "league"]) C.push({ eng: "C", kind: "stack", ridge, scope, cx: scope === "all" ? 13 : 15 }); C.push({ eng: "C", kind: "temp", ridge: 50, scope: "all", control: true, cx: 9 });
    return { A, B, C };
  }
  const runCfg = (D, c, a, b, rec) => c.eng === "A" ? runA(D, c, rec) : c.eng === "B" ? runB(D, c, rec) : runC(D, c, a, b, rec);
  function label(c) {
    const dv = { prop: "proportional", power: "power", shin: "Shin" }[c.devig], mem = c.hl ? `, half-life ${c.hl} days` : c.win ? `, last ${c.win} days` : ", all past matches", mt = c.metric === "close" ? "closeness to the closing price" : "past results";
    if (c.eng === "A") return (c.books ? c.books.map(b => NAMES[b]).join(" + ") : { mean: "Average", log: "Log-odds average", median: "Median", wmedian: "Weighted median", trim: "Average without the highest and lowest", avgcol: "Published average of the whole market" }[c.agg]) + (c.lam ? `, low-margin books count more (${c.lam})` : "") + (c.tau ? `, outliers dropped at ${c.tau}` : "") + ` · ${dv}`;
    if (c.eng === "B") return (c.kind === "top" ? `Best ${c.k} book${c.k > 1 ? "s" : ""} by ${mt}${mem}` : c.kind === "eg" ? `Self-adjusting weights, ${mt}, step ${c.lr}, pull ${c.share}` : `Weights from ${mt}${mem}, strength ${c.eta}${c.scope === "league" ? ", by league" : ""}${c.lin ? ", plain average" : ""}`) + ` · ${dv}`;
    return c.kind === "fixed" ? `Fixed mix: ${Math.round(100 - c.alpha * 100)}% consensus, ${Math.round(c.alpha * 100)}% performance` : c.kind === "bma" ? `Bayesian mix, half-life ${c.hl} days` : c.kind === "stack" ? `Regression mix, penalty ${c.ridge}${c.scope === "league" ? ", by league" : ""}` : "Control: consensus, only recalibrated";
  }

  // ---------- scoring
  const inTest = (D, i) => SPLIT.test.includes(D.season[i]) && D.m[i].date <= SPLIT.testEnd;
  const maskOf = (D, f) => { const m = new Uint8Array(D.N); for (let i = 0; i < D.N; i++) if (D.y[i] >= 0 && f(i)) m[i] = 1; return m };
  const lossOf = (D, P) => { const L = new Float32Array(D.N).fill(NaN); for (let i = 0; i < D.N; i++) if (D.y[i] >= 0) { const p = P[i * D.K + D.y[i]]; if (p > 0) L[i] = -Math.log(p) } return L };
  function metrics(D, P, mask) {
    const { K } = D; let n = 0, ll = 0, br = 0, hit = 0; const bp = new Float64Array(10), by = new Float64Array(10), bn = new Float64Array(10);
    for (let i = 0; i < D.N; i++) { if (!mask[i] || !(P[i * K] > 0)) continue; n++; let mx = 0; for (let k = 0; k < K; k++) { const p = P[i * K + k], y = +(k === D.y[i]); if (y) ll -= Math.log(p); br += (p - y) ** 2; if (p > P[i * K + mx]) mx = k; const b = Math.min(9, Math.floor(p * 10)); bp[b] += p; by[b] += y; bn[b]++ } if (mx === D.y[i]) hit++ }
    let ece = 0; const cal = []; for (let b = 0; b < 10; b++) if (bn[b]) { ece += Math.abs(bp[b] - by[b]) / (n * K); cal.push([bp[b] / bn[b], by[b] / bn[b], bn[b]]) }
    return { n, ll: ll / n, brier: br / n, rmse: Math.sqrt(br / n / K), acc: hit / n, ece, cal };
  }
  // how much lower the loss of a is than that of b (positive = a is better), with whole weeks as blocks
  function compare(D, a, b, mask, boot, seed) {
    const W = new Map(); let n = 0, s = 0; for (let i = 0; i < D.N; i++) { if (!mask[i]) continue; const d = b[i] - a[i]; if (d !== d) continue; n++; s += d; const w = W.get(D.week[i]) || [0, 0]; w[0] += d; w[1]++; W.set(D.week[i], w) }
    const V = [...W.values()], m = s / n, q = V.length; let v = 0; V.forEach(x => v += (x[0] - m * x[1]) ** 2); const se = Math.sqrt(v * q / Math.max(1, q - 1)) / n, t = se > 0 ? m / se : 0, r = { n, weeks: q, gain: m, se, t, p: 2 * (1 - normCdf(Math.abs(t))) };
    if (boot) { const R = rng(seed || 7), x = []; for (let j = 0; j < boot; j++) { let d = 0, k = 0; for (let h = 0; h < q; h++) { const z = V[Math.floor(R() * q)]; d += z[0]; k += z[1] } x.push(d / k) } r.lo = quant(x, .025); r.hi = quant(x, .975) }
    return r;
  }
  const holm = ps => { const ix = ps.map((p, i) => i).sort((a, b) => ps[a] - ps[b]), o = []; let m = 0; ix.forEach((i, r) => { m = Math.max(m, Math.min(1, ps[i] * (ps.length - r))); o[i] = m }); return o };

  // ---------- step 1: score everything on the validation seasons and pick. The test seasons are not looked at
  const valMask = D => maskOf(D, i => SPLIT.val.includes(D.season[i]));
  function pick(D, L, list, mask) {   // the simplest configuration within one standard error of the best
    const cov = x => { let n = 0, t = 0; for (let i = 0; i < D.N; i++) if (mask[i]) { t++; if (L[x][i] === L[x][i]) n++ } return n / t };
    const ok = list.filter(c => !c.books && !c.control && cov(cid(c)) > .95), sc = ok.map(c => { let s = 0, n = 0; const l = L[cid(c)]; for (let i = 0; i < D.N; i++) if (mask[i] && l[i] === l[i]) { s += l[i]; n++ } return s / n });
    const best = sc.indexOf(Math.min(...sc)), near = ok.map((c, i) => [c, sc[i], i === best ? { gain: 0, se: 0 } : compare(D, L[cid(ok[best])], L[cid(c)], mask)]).filter(x => x[2].gain <= x[2].se + 1e-12);
    near.sort((a, b) => a[0].cx - b[0].cx || a[1] - b[1]); return { best: ok[best], pick: near[0][0], near: near.length };
  }
  function research(D, extra, locked) {
    const mask = valMask(D), cf = configs(D.mk), L = {}, P = {}, all = []; (extra || []).forEach(c => cf[c.eng].push(c)); const base = lossOf(D, runA(D, BASE));
    const done = c => { const id = cid(c); if (L[id]) return; const p = runCfg(D, c, P.a, P.b); L[id] = lossOf(D, p); const m = metrics(D, p, mask), g = compare(D, L[id], base, mask); all.push({ id, c, ll: m.ll, brier: m.brier, acc: m.acc, ece: m.ece, n: m.n, gain: g.gain, se: g.se, p: g.p }) };
    const champ = {}; for (const e of ["A", "B"]) { cf[e].forEach(done); champ[e] = locked ? { pick: locked[e] } : pick(D, L, cf[e], mask); P[e.toLowerCase()] = runCfg(D, champ[e].pick) }
    cf.C.forEach(done); champ.C = locked ? { pick: locked.C } : pick(D, L, cf.C, mask); if (locked) all.forEach(x => { const v = compare(D, L[x.id], L[cid(locked[x.c.eng])], mask); x.vc = v.gain; x.vcSe = v.se }); const h = holm(all.map(x => x.p)); all.forEach((x, i) => x.ph = h[i]); all.sort((a, b) => b.gain - a.gain); return { all, champ };
  }

  // new candidates: small random changes to the best tested configurations, eight a week for each market, never one that was tried before
  function mutate(mk, tested, gen, week) {
    const R = rng(week * 31 + mk.length), pickOf = a => a[Math.floor(R() * a.length)], seen = new Set([...tested.map(x => x.id), ...gen.map(cid)]), top = tested.filter(x => !x.c.books && !x.c.control && x.c.agg !== "avgcol").sort((a, b) => b.gain - a.gain).slice(0, 25), out = [];
    const G = { tau: [1.5, 2.5, 4, 7], lam: [5, 20, 50, 80], hl: [45, 180, 540, 730, 1460], win: [180, 540, 730], eta: [50, 200, 600, 2000, 4000], shr: [100, 1500, 4000], lr: [.0005, .004, .02], share: [.0001, .001, .02], alpha: [.1, .35, .6, .85, .9], ridge: [20, 150, 2000], k: [4, 5] };
    for (let i = 0; i < 400 && out.length < 8 && top.length; i++) { const c = Object.assign({}, pickOf(top).c), ks = Object.keys(G).filter(k => c[k] !== undefined || (k === "shr" && c.eng === "B" && c.kind !== "eg")); if (c.eng === "B" && c.kind === "soft" && R() < .15) c.lin = 1; else if (c.eng !== "C" && R() < .2) c.devig = pickOf(DEVIG); else if (ks.length) { const k = pickOf(ks); c[k] = pickOf(G[k]) } else continue; const id = cid(c); if (!seen.has(id)) { seen.add(id); out.push(c) } } return out;
  }

  // ---------- step 2: the locked champions on the test seasons
  function exam(D, champ) {
    const mask = maskOf(D, i => inTest(D, i)), val = valMask(D), a = runCfg(D, champ.A), b = runCfg(D, champ.B), P = { base: runA(D, BASE), A: a, B: b, C: runCfg(D, champ.C, a, b), ctl: runC(D, { kind: "temp", ridge: 50, scope: "all" }, a, b) }, L = {}; for (const k in P) L[k] = lossOf(D, P[k]);
    const L0 = lossOf(D, D.close), out = { n: 0, m: {}, vs: {}, seasons: {}, leagues: {}, close: compare(D, L0, L.base, mask, 2000), val: {} }; for (const k in P) out.m[k] = metrics(D, P[k], mask); out.n = out.m.base.n;
    for (const [x, y] of [["A", "base"], ["B", "base"], ["C", "base"], ["C", "A"], ["C", "B"], ["B", "A"], ["ctl", "A"]]) { out.vs[x + ">" + y] = compare(D, L[x], L[y], mask, 2000); out.val[x + ">" + y] = compare(D, L[x], L[y], val) }
    for (const s of SPLIT.test) { const m = maskOf(D, i => inTest(D, i) && D.season[i] === s); out.seasons[s] = Object.fromEntries(["A", "B", "C"].map(k => [k, compare(D, L[k], L.base, m)])) }
    D.divs.forEach((v, g) => { const m = maskOf(D, i => inTest(D, i) && D.div[i] === g); out.leagues[v] = Object.fromEntries(["A", "B", "C"].map(k => [k, compare(D, L[k], L.base, m, 500)])) }); return out;
  }
  // the rules of PLAN.md, one by one. ph: Holm-corrected p values
  function judge(x, e, ph, same) {
    const g = x.vs[e + ">base"], S = Object.values(x.seasons).map(s => s[e]).filter(s => s.n >= 1000), G = Object.values(x.leagues).map(s => s[e]).filter(s => s.n >= 100), r = [];
    if (same) return { official: false, same: true, rules: [["Different from the baseline", false, "The pick is the baseline itself"]] };
    r.push(["At least 2,000 matches", g.n >= 2000, g.n.toLocaleString("en-US")], ["Better than the baseline, corrected p under .05", g.gain > 0 && ph[e + ">base"] < .05, "p " + ph[e + ">base"].toFixed(4)],
      ["Gain is at least 10% of what the closing price adds", g.gain >= .1 * x.close.gain && x.close.gain > 0, Math.round(100 * g.gain / x.close.gain) + "%"], ["Calibration error at most .015 and not worse than the baseline", x.m[e].ece <= .015 && x.m[e].ece <= x.m.base.ece + .002, x.m[e].ece.toFixed(4) + " against " + x.m.base.ece.toFixed(4)],
      ["Better in every full test season", S.length > 0 && S.every(s => s.gain > 0), S.filter(s => s.gain > 0).length + " of " + S.length], ["Better in at least 60% of leagues", G.filter(s => s.gain > 0).length >= .6 * G.length, G.filter(s => s.gain > 0).length + " of " + G.length],
      ["Kept at least half of its validation gain", g.gain >= .5 * x.val[e + ">base"].gain, (g.gain * 1e4).toFixed(1) + " now, " + (x.val[e + ">base"].gain * 1e4).toFixed(1) + " before"]);
    if (e === "C") for (const o of ["A", "B"]) r.push([`Better than the engine ${o} pick, corrected p under .05`, x.vs["C>" + o].gain > 0 && ph["C>" + o] < .05, "p " + ph["C>" + o].toFixed(4)]);
    return { official: r.every(q => q[1]), rules: r };
  }

  // ---------- each book on its own: three different questions, never mixed
  function bookCards(D, mask) {
    const { N, B, K } = D, Er = excess(D, "power", "result"), Ec = excess(D, "power", "close"); return D.books.map((b, j) => { const P = new Float32Array(N * K).fill(NaN), Q = new Float32Array(N * K).fill(NaN); let n = 0, mg = 0; const zero = new Float32Array(N), er = new Float32Array(N).fill(NaN), ec = new Float32Array(N).fill(NaN);
      for (let i = 0; i < N; i++) { if (!mask[i]) continue; const o = (i * B + j) * K; if (D.lp.power[o] !== D.lp.power[o]) continue; n++; mg += D.mar[i * B + j]; er[i] = Er[i * B + j]; ec[i] = Ec[i * B + j]; for (let k = 0; k < K; k++) { P[i * K + k] = Math.exp(D.lp.power[o + k]); Q[i * K + k] = Math.exp(D.clp[o + k]) } }
      if (n < 200) return n ? { b, n, small: true } : null; const m = metrics(D, P, mask), c = metrics(D, Q, mask), r = compare(D, er, zero, mask), k = compare(D, ec, zero, mask); return { b, n, margin: mg / n, ll: m.ll, brier: m.brier, ece: m.ece, res: r.gain, resSe: r.se, clv: k.gain, clvSe: k.se, closeLl: c.n ? c.ll : null } }).filter(Boolean);
  }

  // ---------- spread, total and player lines, where books post different numbers: q = [{book, line, w, age (minutes)}]
  function lineConsensus(q, o) {
    o = o || {}; const seen = new Set(), used = [], flags = []; for (const x of q) { const why = !isFinite(x.line) || x.line === null ? "malformed" : x.suspended ? "suspended" : seen.has(x.book) ? "duplicate" : x.age > (o.maxAge || 180) ? "stale" : null; if (why) { flags.push([x.book, why]); continue } seen.add(x.book); used.push(x) }
    if (!used.length) return { n: 0, flags }; const v = used.map(x => x.line), md = median(v), mad = Math.max(o.minDev || .5, 1.4826 * median(v.map(x => Math.abs(x - md)))), keep = used.filter(x => Math.abs(x.line - md) <= (o.tau || 3) * mad); used.filter(x => !keep.includes(x)).forEach(x => flags.push([x.book, "outlier"]));
    const k = keep.map(x => x.line), w = keep.map(x => x.w == null ? 1 : x.w), t = w.reduce((a, b) => a + b, 0), mean = k.reduce((a, b) => a + b, 0) / k.length;
    return { n: k.length, median: median(k), mean, weighted: t > 0 ? k.reduce((a, x, i) => a + x * w[i], 0) / t : mean, wmedian: wmedian(k, w), sd: k.length > 1 ? Math.sqrt(k.reduce((a, x) => a + (x - mean) ** 2, 0) / (k.length - 1)) : null, iqr: quant(k, .75) - quant(k, .25), oldest: Math.max(...keep.map(x => x.age || 0)), flags };
  }

  root.LAB = { VERSION, EMBARGO, SPLIT, NAMES, MARKETS, DEVIG, BASE, dayNum, dayStr, weekOf, hash, rng, median, quant, wmedian, devig, usable, parseCsv, toMatch, build, runA, runB, runC, runCfg, outliers, excess, configs, cid, label, metrics, lossOf, maskOf, valMask, inTest, compare, holm, pick, research, mutate, exam, judge, bookCards, lineConsensus };
  if (typeof module !== "undefined") module.exports = root.LAB;
})(typeof globalThis !== "undefined" ? globalThis : this);
