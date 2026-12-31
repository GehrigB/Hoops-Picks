/* The slate engine: where will a player land on Real's daily list, given who he is up against that day?
   A place is a rank by VOTES in one daily poll (one stat, one line, one day), 1 = most picked. It is not a rank by points scored. So the "competition" is every other
   player people could pick that day, and the same popularity is worth another place on a 3-game day than on a 14-game day.
     strength    log share of the votes + how much popularity was on that day's slate. A 5% share against ten stars counts for more than 5% on an empty night
     difficulty  the strength of the 15 most popular players of the day, compared with everything else on it
     pool        players with a real chance to hit (6% or more). Follows the length of Real's list better than the number of games does
   Everything known about a day comes from earlier days only: feats() reads the history H, add() puts the finished day into it afterwards.
   Used by index.html (tonight's places), ui/placement.js (the section on the page) and tools/track.js (learns and tests each morning). */
(function (root) {
  "use strict";
  const VER = "s1", DAY = 864e5, ln = Math.log, ex = Math.exp, MINP = .06, MIX = .6;   // MIX: weight of this engine; the rest is the older formula, which makes other mistakes
  const clamp = (x, a, b) => x < a ? a : x > b ? b : x, lgt = p => { p = clamp(p, .003, .99); return ln(p / (1 - p)) }, avg = a => a.length ? a.reduce((s, x) => s + x, 0) / a.length : NaN;
  const FN = ["usual place for his share", "hit chance", "hit chance rank", "games", "players in the pool", "strength in this stat", "strength in other stats", "polls in this stat", "polls in other stats", "hit last game", "hits in last 3", "star", "hot", "rank in his game", "rank on his team", "equally likely players", "average percentile", "median percentile", "how often listed", "average place for the list", "strength rank", "popularity above him", "expected share", "difficulty", "trend", "line", "percentile on similar slates", "expected list length", "share of the hit chances", "days since last poll", "big or small slates", "expected rank", "similar slates seen"];
  const GROUPS = [["his popularity in past polls", [0, 5, 6, 7, 8, 16, 17, 18, 19, 20, 22, 24, 29, 31]], ["his chance to hit", [1, 2, 25, 28]], ["size of the slate", [3, 4, 27]], ["strength of the competition", [21, 23, 13, 14, 15]], ["his record on slates like this", [26, 30, 32]], ["form and star power", [9, 10, 11, 12]]];
  const pay = pl => pl <= 1 ? 10 : pl <= 20 ? 10 * pl : 180 + pl;
  const history = () => ({ P: new Map(), L: [], D: 0, n: 0 });
  // the place of somebody nobody picked: a vote for him ties him with the players who have one vote
  const lastPlace = rows => { let m = rows.length + 1; rows.forEach(r => { if (r.votes <= 1 && r.place < m) m = r.place }); return m };
  function listLen(H, stat, G, pool) {   // logarithm of the expected list length: a line in the size of the pool and the number of games, this stat's lists first
    const X = H.L, q = ln(1 + pool), g = ln(Math.max(1, G)); if (X.length < 4) return ln(Math.max(20, pool * 1.1));
    let mq = 0, mg = 0, my = 0, w = 0; const u = x => x.stat === stat ? 1 : .15; X.forEach(x => { const k = u(x); mq += k * x.q; mg += k * x.g; my += k * x.n; w += k }); mq /= w; mg /= w; my /= w;
    let a = 1, b = 0, c = 1, y1 = .5, y2 = .3; X.forEach(x => { const k = u(x), d = x.q - mq, e = x.g - mg, y = x.n - my; a += k * d * d; b += k * d * e; c += k * e * e; y1 += k * d * y; y2 += k * e * y });
    const t = a * c - b * b; return my + (y1 * c - y2 * b) / t * (q - mq) + (y2 * a - y1 * b) / t * (g - mg) }
  // s: {day, stat, k, G, C: [{key, p, game, tm, sig}] likeliest hitter first}. Fills c.f (what the models look at) and c.e (what the page shows)
  function feats(H, s, lite) {
    const C = s.C, td = Date.parse(s.day), n = C.length, pool = C.filter(c => c.p > MINP).length, g = ln(Math.max(1, s.G)), q = ln(1 + pool), Lh = listLen(H, s.stat, s.G, pool), Dav = H.n ? H.D / H.n : 0;
    const same = H.L.filter(x => x.stat === s.stat).slice(-14), PP = same.length >= 2 ? same : H.L.slice(-14), wp = PP.map(x => .05 + ex(-(((x.q - q) / .5) ** 2) / 2)), W = wp.reduce((a, b) => a + b, 0) || 1;
    const gr = {}, tr = {}, E = []; let near = 0, sumP = 0; C.forEach(c => { if (c.p > MINP) sumP += c.p });
    C.forEach((c, i) => {
      const tk = c.game + "|" + c.tm; gr[c.game] = (gr[c.game] || 0) + 1; tr[tk] = (tr[tk] || 0) + 1; while (near < n && C[near].p > c.p * .8) near++;
      let pr = 0; PP.forEach((x, j) => pr += wp[j] * ln(i < x.s.length ? x.s[i] : .0008)); pr = (PP.length ? pr / W : ln(1 / (i + 5))) + Dav;   // what the n-th likeliest hitter usually gets
      let sa = 0, sn = 0, so = 0, sm = 0, pw = 0, pp = 0, lw = 0, lp = 0, sw = 0, sp = 0, last = null; const R = H.P.get(c.key) || [], ps = [], qs = [];
      for (let j = Math.max(0, R.length - 60); j < R.length; j++) {
        const r = R[j], w = Math.pow(.93, (td - r.t) / DAY), own = r.stat === s.stat, u = w * (own ? 1 : .25), v = u * ex(-(((r.q - q) / .4) ** 2) / 2);
        if (r.a != null) { if (own) { sa += w * r.a; sn += w; last = r } else { so += w * r.a; sm += w } lw += u }
        pw += u; pp += u * r.pct; lp += u * r.rl; sw += v; sp += v * r.pct; if (own) ps.push(r.pct); qs.push([r.q, r.pct, u]) }
      ps.sort((a, b) => a - b); let sl = 0;
      if (qs.length > 3) { let w = 0, a = 0, b = 0, d = 0, e = 0; qs.forEach(z => { w += z[2]; a += z[2] * z[0]; b += z[2] * z[1] }); a /= w; b /= w; qs.forEach(z => { d += z[2] * (z[0] - a) * (z[1] - b); e += z[2] * (z[0] - a) ** 2 }); sl = d / (e + 1) }
      E.push({ st: (sa + .35 * so + pr) / (sn + .35 * sm + 1), sa: (sa + pr) / (sn + 1), so: (so + pr) / (sm + 1), sn, sm, last, pct: (pp + .2) / (pw + .5), med: ps.length ? ps[ps.length >> 1] : NaN, li: (lw + .6) / (pw + 1), lp: lp / (pw + 1), sim: (sp + .5 * (pp + .2) / (pw + .5)) / (sw + .5), sw, sl, rg: gr[c.game], rt: tr[tk], near, ago: last ? Math.min(30, (td - last.t) / DAY) : 31 }) });
    let M = 0; E.forEach((e, i) => { if (C[i].p > .02) M += ex(e.st) }); M = M || 1; const D = ln(M), ord = E.map((e, i) => i).sort((a, b) => E[b].st - E[a].st), S = ord.map(i => E[i].st), dif = (avg(S.slice(0, 15)) || 0) - D; let cum = 0;
    ord.forEach((i, r) => { E[i].rk = r; E[i].above = cum / M; cum += ex(E[i].st) });
    if (lite) { C.forEach((c, i) => { c.e = E[i]; c.f = null }); return Object.assign(s, { pool, D, dif, Lh, q, g }) }   // the page only needs the history, not what past polls looked like to the models
    C.forEach((c, i) => {
      const e = c.e = E[i], z = c.sig || [NaN, NaN, NaN, NaN]; c.f = null; if (c.p <= MINP) return; const sh = ex(e.st - D); let bl = 0;
      PP.forEach((x, j) => { let lo = 0, hi = x.o.length; while (lo < hi) { const m = (lo + hi) >> 1; if (x.o[m] > sh) lo = m + 1; else hi = m } bl += wp[j] * ln(lo * Math.sqrt((1 + pool) / (1 + x.pool)) + 1) }); bl = PP.length ? bl / W : ln(i + 1);
      let er = 1; for (let j = 0; j < S.length; j++) { const d = (S[j] - e.st) / .9; er += d > 4 ? 1 : d < -4 ? 0 : 1 / (1 + ex(-1.7 * d)) }   // everybody who could beat him, each with the chance that he does
      e.er = Math.max(1, er - .5);
      c.f = [bl, lgt(c.p), ln(i + 1), g, q, e.sa, e.so, e.sn / (e.sn + 1), e.sm / (e.sm + 1), z[0], z[1], z[2], z[3], ln(e.rg), ln(e.rt), ln(Math.max(1, e.near)), e.pct, e.med, e.li, e.lp, ln(e.rk + 1), e.above, e.st - D, dif, e.last ? e.last.a - e.sa : 0, ln(1 + s.k), e.sim, Lh, ln(c.p / (sumP || 1)), ln(1 + e.ago), e.sl, ln(e.er), e.sw / (e.sw + 1)] });
    Object.assign(s, { pool, D, dif, Lh, q, g }); return s }
  // the finished day goes into the history. rows: Real's list [{key, place, share, sat, ns}]; he played but nobody picked him: he counts as last
  function add(H, s, rows) {
    const t = Date.parse(s.day), N = rows.length, seen = new Set(), put = (k, r) => { const a = H.P.get(k); r = Object.assign({ t, day: s.day, stat: s.stat, q: s.q, n: N, G: s.G, pool: s.pool, dif: s.dif }, r); a ? a.push(r) : H.P.set(k, [r]) };
    rows.forEach(r => { seen.add(r.key); if (!r.sat && !r.ns) put(r.key, { a: ln(Math.max(1e-4, r.share)) + s.D, place: r.place, pct: 1 - (r.place - 1) / Math.max(1, N), rl: ln(r.place) - ln(N) }) });
    s.C.forEach(c => { if (!seen.has(c.key) && c.p > .1) put(c.key, { a: null, place: null, pct: 0, rl: ln((N + 1) / N) }) });
    const sh = rows.map(r => r.share); H.L.push({ day: s.day, stat: s.stat, q: s.q, g: s.g, G: s.G, n: ln(N), pool: s.pool, s: sh, o: sh.slice().sort((a, b) => b - a), dif: s.dif }); H.D += s.D; H.n++ }
  // past polls [{day, stat, k, G, C, rows}] -> history, with the features of each poll worked out from the days before it
  function build(S, lite) { const H = history(), by = {}; S.forEach(s => (by[s.day] = by[s.day] || []).push(s)); Object.keys(by).sort().forEach(d => { by[d].forEach(s => feats(H, s, lite)); by[d].forEach(s => { s.last = lastPlace(s.rows); s.C.forEach(c => { if (!c.row) c.place = s.last }); add(H, s, s.rows) }) }); return H }

  // ---------- models ----------
  function solve(A, b) { const d = b.length; A = A.map((r, i) => [...r, b[i]]); for (let a = 0; a < d; a++) { let p = a; for (let i = a + 1; i < d; i++) if (Math.abs(A[i][a]) > Math.abs(A[p][a])) p = i; [A[a], A[p]] = [A[p], A[a]]; for (let i = 0; i < d; i++) if (i !== a) { const f = A[i][a] / A[a][a]; if (f) for (let c = a; c <= d; c++) A[i][c] -= f * A[a][c] } } return A.map((r, i) => r[d] / r[i]) }
  function scaler(X, w) { const d = X[0].length, mu = Array(d).fill(0), sd = Array(d).fill(1); for (let j = 0; j < d; j++) { let a = 0, b = 0, c = 0; X.forEach((x, i) => { const v = x[j]; if (v === v) { a += w[i] * v; b += w[i] } }); mu[j] = b ? a / b : 0; X.forEach((x, i) => { const v = x[j]; if (v === v) c += w[i] * (v - mu[j]) ** 2 }); const q = Math.sqrt(c / (b || 1)); sd[j] = q > 1e-6 ? q : 1 } return { mu, sd } }
  const scale = (m, x) => { const o = new Float64Array(x.length + 1); o[0] = 1; for (let j = 0; j < x.length; j++) { const v = x[j]; o[j + 1] = v === v && v != null ? clamp((v - m.mu[j]) / m.sd[j], -4, 4) : 0 } return o };
  const linPred = (m, x) => { const z = scale(m, x); let s = 0; for (let a = 0; a < z.length; a++) s += z[a] * m.B[a]; return s };
  function ridge(X, y, w, lam, m) { m = m || scaler(X, w); const Z = X.Z && X.Zm === m ? X.Z : X.map(x => scale(m, x)), d = Z[0].length, A = [...Array(d)].map(() => new Float64Array(d)), b = Array(d).fill(0); X.Z = Z; X.Zm = m;
    Z.forEach((z, i) => { const u = w[i]; for (let a = 0; a < d; a++) { const q = u * z[a]; if (!q) continue; const T = A[a]; for (let c = a; c < d; c++) T[c] += q * z[c]; b[a] += q * y[i] } }); for (let a = 0; a < d; a++) { for (let c = 0; c < a; c++) A[a][c] = A[c][a]; if (a) A[a][a] += lam }
    return { mu: m.mu, sd: m.sd, B: solve(A.map(r => [...r]), b) } }
  function median(X, y, w, lam) { const sc = scaler(X, w); let m = ridge(X, y, w, lam, sc); for (let k = 0; k < 6; k++) { const u = X.Z.map((z, i) => { let s = 0; for (let a = 0; a < z.length; a++) s += z[a] * m.B[a]; return w[i] / Math.max(.08, Math.abs(y[i] - s)) }); m = ridge(X, y, u, lam, sc) } return m }   // median regression: a few odd nights do not move it
  const NB = 32;
  function cutsOf(X) { const d = X[0].length, out = []; for (let j = 0; j < d; j++) { const v = Float64Array.from(X.map(x => x[j]).filter(x => x === x)).sort(), c = []; for (let b = 1; b < NB - 1; b++) { const q = v[Math.floor(b * v.length / (NB - 1))]; if (q !== undefined && (!c.length || q > c[c.length - 1])) c.push(+q.toPrecision(5)) } out.push(c) } return out }
  const binOf = (cuts, x) => { const o = new Uint8Array(cuts.length); for (let j = 0; j < cuts.length; j++) { const v = x[j]; if (v !== v || v == null) continue; const c = cuts[j]; let lo = 0, hi = c.length; while (lo < hi) { const m = (lo + hi) >> 1; if (c[m] <= v) lo = m + 1; else hi = m } o[j] = lo + 1 } return o };
  const rng = s => () => { s |= 0; s = s + 0x6D2B79F5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296 };
  // a tree is [column, bin, left, right] or a number
  function tree(Xb, g, h, all, o, r) { const d = Xb[0].length; const go = (idx, dep) => { let G = 0, S = 0; for (const i of idx) { G += g[i]; S += h[i] } const leaf = +(-G / (S + o.l2)).toFixed(4); if (!dep || idx.length < 2 * o.min) return leaf; let best = 1e-6, bj = -1, bb = 0; const par = G * G / (S + o.l2), hg = new Float64Array(NB + 1), hh = new Float64Array(NB + 1), hn = new Int32Array(NB + 1);
      for (let j = 0; j < d; j++) { if (r() > o.col) continue; hg.fill(0); hh.fill(0); hn.fill(0); for (const i of idx) { const b = Xb[i][j]; hg[b] += g[i]; hh[b] += h[i]; hn[b]++ } let a = 0, c = 0, n = 0; for (let b = 0; b < NB; b++) { a += hg[b]; c += hh[b]; n += hn[b]; if (n < o.min) continue; if (idx.length - n < o.min) break; const q = a * a / (c + o.l2) + (G - a) * (G - a) / (S - c + o.l2) - par; if (q > best) { best = q; bj = j; bb = b } } }
      if (bj < 0) return leaf; const L = [], R = []; for (const i of idx) (Xb[i][bj] <= bb ? L : R).push(i); return [bj, bb, go(L, dep - 1), go(R, dep - 1)] }; return go(all, o.depth) }
  const walk = (t, x) => { while (typeof t !== "number") t = x[t[0]] <= t[1] ? t[2] : t[3]; return t };
  // gradient-boosted trees; the loss grows like the distance itself, so big misses do not dominate
  function boost(X, y, w, o) { o = Object.assign({ n: 120, lr: .07, depth: 4, l2: 8, min: 25, col: .5, sub: .7, seed: 7 }, o); const cuts = o.cuts || cutsOf(X), Xb = X.map(x => binOf(cuts, x)), n = X.length, F = new Float64Array(n), g = new Float64Array(n), h = new Float64Array(n), T = [], r = rng(o.seed); let a = 0, b = 0; for (let i = 0; i < n; i++) { a += w[i] * y[i]; b += w[i] } const f0 = a / b; F.fill(f0);
    for (let t = 0; t < o.n; t++) { for (let i = 0; i < n; i++) { const e = F[i] - y[i], q = Math.sqrt(1 + (e / .3) ** 2); g[i] = w[i] * e / q; h[i] = w[i] / q } const idx = []; for (let i = 0; i < n; i++) if (r() < o.sub) idx.push(i); const T1 = tree(Xb, g, h, idx, o, r); T.push(T1); for (let i = 0; i < n; i++) F[i] += o.lr * walk(T1, Xb[i]) } return { f0, lr: o.lr, cuts, T } }
  const boostPred = (m, x, b) => { b = b || binOf(m.cuts, x); let s = 0; for (const t of m.T) s += walk(t, b); return m.f0 + m.lr * s };
  // R: [{s, c}] from past days. The models learn log(place / expected list length), so a place on a short list and one on a long list teach the same thing
  function fit(R) { const X = R.map(r => r.c.f), w = R.map(r => .2 + r.c.p), y = R.map(r => ln(r.c.place) - r.s.Lh), lin = median(X, y, w, 30), a = boost(X, y, w, {}), b = boost(X, y, w, { seed: 99, depth: 5, min: 40, col: .35, lr: .06, cuts: a.cuts });
    const typ = X[0].map((_, j) => { const v = X.map(x => x[j]).filter(x => x === x).sort((p, q) => p - q); return v.length ? +v[v.length >> 1].toPrecision(5) : null }); return { lin, a, b, typ } }
  const raw = (M, f) => .25 * linPred(M.lin, f) + .375 * boostPred(M.a, f) + .375 * boostPred(M.b, f);
  // logarithm of the projected place. old: the older formula's (null: this engine alone)
  const place = (M, s, f, old, mix) => { mix = mix == null ? MIX : mix; const l = clamp(raw(M, f) + s.Lh, 0, ln(Math.max(30, ex(s.Lh)) * 1.25)); return old == null ? l : mix * l + (1 - mix) * old };

  // ---------- how sure is it? ----------
  // QS: how far real places were from the projections on days it had not seen, for shallow and deep projections apart
  const QS = [.05, .1, .15, .2, .25, .3, .35, .4, .45, .5, .55, .6, .65, .7, .75, .8, .85, .9, .95], GRID = [...Array(16)].map((_, i) => i * .4);
  function spread(E) { if (E.length < 200) return null; return GRID.map(g => { const L = E.map(r => ({ w: ex(-(((r.l - g) / .35) ** 2) / 2) * r.w + 1e-5, e: r.y - r.l })).sort((a, b) => a.e - b.e), W = L.reduce((s, r) => s + r.w, 0), o = []; let c = 0; for (const r of L) { c += r.w; while (o.length < QS.length && c >= QS[o.length] * W) o.push(+r.e.toFixed(3)) } while (o.length < QS.length) o.push(+L[L.length - 1].e.toFixed(3)); return o }) }
  const quants = (T, l) => { const z = clamp(l / .4, 0, GRID.length - 1.001), i = Math.floor(z), f = z - i; return QS.map((_, j) => Math.max(0, l + T[i][j] * (1 - f) + T[i + 1][j] * f)) };
  function chance(q, c) { const t = ln(c + .5); let k = q.findIndex(v => v > t); if (k < 0) return .98; if (!k) return Math.max(.005, .05 * ex((t - q[0]) * 3)); return QS[k - 1] + .05 * (t - q[k - 1]) / Math.max(1e-6, q[k] - q[k - 1]) }   // chance of c-th or higher
  const karma = (q, mx) => avg(q.map(v => pay(Math.min(mx, ex(v)))));

  // ---------- learning and testing, each morning ----------
  const usable = S => S.flatMap(s => s.C.filter(c => c.f).map(c => ({ s, c })));
  // walk forward: every test day is projected by a model that only saw the days before it (learned again every `step` days). b on a poll: the older formula's own forecast for that day
  function forward(S, o) { const days = [...new Set(S.map(s => s.day))].sort(); o = Object.assign({ first: Math.min(8, Math.max(4, Math.floor(days.length / 3))), last: 999, step: 4 }, o); const T = days.slice(Math.max(o.first, days.length - o.last)), R = usable(S), out = []; let M = null;
    T.forEach((d, i) => { if (i % o.step === 0) { const Q = R.filter(r => r.s.day < d); M = Q.length >= 300 ? fit(Q) : null } if (!M) return; S.forEach(s => { if (s.day !== d || !s.b) return; s.C.forEach((c, j) => { if (c.f) out.push({ d, s, c, y: ln(c.place), old: s.b.l[j], l: place(M, s, c.f, s.b.l[j]), alone: place(M, s, c.f, null) }) }) }) }); return out }
  // one number per day, so that players of one day (who are ranked against each other) never count as independent proof
  function versus(P, f) { const g = {}; P.forEach(r => (g[r.d] = g[r.d] || []).push(f(r))); const D = Object.values(g).map(avg), m = avg(D), se = Math.sqrt(D.reduce((s, x) => s + (x - m) ** 2, 0) / Math.max(1, D.length - 1) / D.length); return { days: D.length, better: D.filter(x => x < 0).length, t: se > 0 ? m / se : 0, mean: m } }
  function learn(S, o) { build(S); const P = forward(S, Object.assign({ last: 24, step: 6 }, o)), R = usable(S); if (R.length < 300 || P.length < 200) return null;
    const E = P.map(r => ({ l: r.l, y: r.y, w: .2 + r.c.p })), sp = spread(E), ab = (r, l) => Math.abs(ex(l) - r.c.place), L = P.filter(r => r.c.row), v = versus(P, r => Math.abs(r.l - r.y) - Math.abs(r.old - r.y)), vm = versus(P, r => ab(r, r.l) - ab(r, r.old)), rd = (x, n) => +x.toFixed(n), days = [...new Set(P.map(r => r.d))].sort();
    const stat = (Q, f) => ({ n: Q.length, now: rd(avg(Q.map(r => ab(r, r.l))), 2), was: rd(avg(Q.map(r => ab(r, r.old))), 2) }), by = f => { const g = {}; P.forEach(r => (g[f(r)] = g[f(r)] || []).push(r)); return Object.fromEntries(Object.entries(g).map(([k, Q]) => [k, stat(Q)])) };
    // the best-looking picks are partly the luckiest guesses: their value is trimmed to what such picks have really earned (60 picks at face value mixed in)
    const G = {}; let said = 0, real = 0, np = 0; P.forEach(r => (G[r.d + "|" + r.s.stat] = G[r.d + "|" + r.s.stat] || []).push(r)); Object.values(G).forEach(A => { A.forEach(r => r.v = r.c.p * karma(quants(sp, r.l), Math.max(30, ex(r.s.Lh)) * 1.25)); A.sort((a, b) => b.v - a.v).slice(0, 8).forEach(r => { said += r.v; real += r.c.hit ? pay(r.c.place) : 0; np++ }) });
    const trim = said > 0 ? clamp((real + 60 * said / np) / (said + 60 * said / np), .5, 1) : 1;
    const cut = [1, 2].map(k => { const a = S.map(s => s.pool).sort((x, y) => x - y); return a[Math.floor(k * a.length / 3)] }), size = p => p <= cut[0] ? "small" : p <= cut[1] ? "medium" : "large";
    return { ver: VER, on: v.t <= -2 && vm.mean < 0 && v.days >= 6 ? 1 : 0, M: fit(R), sp, cut, trim: rd(trim, 3), np, test: { from: days[0], to: days[days.length - 1], days: v.days, better: v.better, t: rd(v.t, 1), all: stat(P), listed: stat(L), log: [rd(avg(P.map(r => Math.abs(r.l - r.y))), 3), rd(avg(P.map(r => Math.abs(r.old - r.y))), 3)], stat: by(r => r.s.stat), size: by(r => size(r.s.pool)), day: by(r => r.d) }, polls: S.length, seen: R.length } }
  // the reason for a place: what it would be if one group of facts were ordinary (the middle of everything learned from)
  function why(M, s, f, l) { const b = raw(M, f); return GROUPS.map(([n, ix]) => { const x = f.slice(); ix.forEach(j => x[j] = M.typ[j] == null ? NaN : M.typ[j]); const d = b - raw(M, x) + (ix.includes(27) ? s.Lh - M.typ[27] : 0); return { n, d: ex(l) * (1 - ex(-MIX * d)) } }).sort((a, b) => Math.abs(b.d) - Math.abs(a.d)) }
  // his record by size of slate, and what happened on the past slates most like this one
  function profile(H, s, key, cut) { const R = (H.P.get(key) || []).filter(r => r.stat === s.stat), size = r => r.pool <= cut[0] ? 0 : r.pool <= cut[1] ? 1 : 2, pc = a => a.length ? { n: a.length, pct: avg(a.map(r => r.pct)), place: avg(a.filter(r => r.place != null).map(r => r.place)) } : null, pl = R.filter(r => r.place != null).map(r => r.place).sort((a, b) => a - b), m = avg(R.map(r => r.pct));
    const dist = r => ((r.q - s.q) / .4) ** 2 + ((r.dif - s.dif) / .25) ** 2, seen = R.length;
    return { n: seen, listed: pl.length, avg: avg(pl), med: pl.length ? pl[pl.length >> 1] : null, best: pl[0], worst: pl[pl.length - 1], pct: m, sd: seen > 2 ? Math.sqrt(avg(R.map(r => (r.pct - m) ** 2))) : null, top: [5, 10, 25].map(k => pl.filter(x => x <= k).length), size: [0, 1, 2].map(k => pc(R.filter(r => size(r) === k))), recent: pc(R.slice(-5)), like: R.map(r => ({ r, d: dist(r) })).sort((a, b) => a.d - b.d).slice(0, 5).filter(x => x.d < 6).map(x => x.r), slates: H.L.filter(x => x.stat === s.stat && dist(x) < 2).length } }
  root.HPSlate = { VER, FN, MINP, MIX, QS, history, build, feats, add, fit, raw, place, quants, chance, karma, spread, forward, versus, learn, why, profile, lastPlace, ridge, linPred, median, boost, boostPred, cutsOf, binOf, tree, walk, rng, scaler, scale, solve, pay, avg };
})(typeof window !== "undefined" ? window : globalThis);
