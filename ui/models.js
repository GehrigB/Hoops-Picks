/* Competing models for where a player lands on Real's daily list. They use the same past polls and the same players, so they can be compared fairly.
     A history   only his own past places and votes, pulled toward the average while he has few polls
     B slate     A + how big the slate is and how strong the competition is
     C context   B + chance to hit, line, form, rank on his team, how popular his team and game are
     E votes     guesses each player's share of the votes, then plays the whole poll out many times: places, ties and chances come from the same lists
     P current   what the site uses: the slate engine with the older formula (ui/slate.js, index.html)
     D hybrid    a mix of the five above. Its weights are learned from days none of them had seen, starting from equal weights
   Everything known about a day comes from earlier days only. Places count votes: 1 = most picked. Nothing here estimates a past vote count or list size: those are saved.
   Used by tools/track.js (tests, learns, saves forecasts), ui/placement.js (only when a model is made the active one in data/models/active.json) and models.html. */
(function (root) {
  "use strict";
  const Z = root.HPSlate, VER = "m1", DAY = 864e5, ln = Math.log, ex = Math.exp, avg = Z.avg, IDS = ["A", "B", "C", "E", "P"], ALL = ["A", "B", "C", "D", "E", "P"], TOPS = [5, 10, 25, 50];
  const clamp = (x, a, b) => x < a ? a : x > b ? b : x;
  const NAMES = { A: "History", B: "Slate-adjusted", C: "Player context", D: "Hybrid", E: "Vote simulation", P: "Current site model" };
  // what each model looks at. Own facts (h...) are worked out here, the others in ui/slate.js
  const HN = ["average place", "average place in other stats", "average vote share", "last place", "average of last 3", "average of last 10", "how often listed", "polls in this stat", "polls in other stats", "recent change"], TN = ["team popularity", "game popularity", "popular teams on the slate"];
  const SLATE = [3, 4, 23, 26, 27, 30, 32], REST = Z.FN.map((_, i) => i).filter(i => !SLATE.includes(i));
  const FEATS = { A: HN, B: [...HN, ...SLATE.map(i => Z.FN[i])], C: [...HN, ...SLATE.map(i => Z.FN[i]), ...REST.map(i => Z.FN[i]), ...TN] };
  const vec = { A: c => c.h, B: c => c.h.concat(SLATE.map(i => c.f[i])), C: c => c.h.concat(SLATE.map(i => c.f[i]), REST.map(i => c.f[i]), c.t) }; vec.E = vec.C; FEATS.E = FEATS.C;

  // ---------- what was known before a day ----------
  const history = () => ({ Z: Z.history(), P: new Map(), T: new Map(), S: {}, all: { s: 0, n: 0 } });
  const dec = (L, td, half) => { let s = 0, w = 0; for (const x of L) { const u = Math.pow(.5, (td - x.t) / DAY / half); s += u * x.v; w += u } return [s, w] };
  function facts(H, s) {
    Z.feats(H.Z, s); const td = Date.parse(s.day), st = H.S[s.stat] || { l: [], T: [] }, base = st.l.length ? avg(st.l.slice(-14)) : 3, bs = st.sh && st.sh.length ? avg(st.sh.slice(-14)) : -5;
    s.T = st.T.length ? ex(avg(st.T.slice(-10).map(ln))) : 2000; s.typ = base;
    const tp = {}, tk = c => String(c.tm), pop = k => { if (k in tp) return tp[k]; const [a, w] = dec((H.T.get(s.stat + "|" + k) || []).slice(-20), td, 20); return tp[k] = (a - 2 * 3.5) / (w + 2) };
    const teams = new Map(); s.C.forEach(c => { if (!teams.has(c.game)) teams.set(c.game, new Set()); teams.get(c.game).add(tk(c)) });
    const gp = new Map([...teams].map(([g, t]) => [g, ln([...t].reduce((a, k) => a + ex(pop(k)), 0))])), TP = [...new Set(s.C.map(tk))].map(pop), big = ln(1 + TP.filter(x => x > -3).length);
    s.C.forEach(c => {
      if (!c.f) { c.h = null; return } const R = H.P.get(c.key) || [], own = [], oth = []; for (const r of R) (r.stat === s.stat ? own : oth).push(r);
      const O = own.slice(-40), [a, w] = dec(O.map(r => ({ t: r.t, v: r.l })), td, 15), [b, u] = dec(oth.slice(-60).map(r => ({ t: r.t, v: r.l - r.b })), td, 15), [v, q] = dec(O.map(r => ({ t: r.t, v: r.sh })), td, 15), [li, lw] = dec(O.map(r => ({ t: r.t, v: r.on })), td, 15);
      const k = n => { const x = O.slice(-n); return (x.reduce((z, r) => z + r.l, 0) + 2 * base) / (x.length + 2) }, last = O[O.length - 1];   // every average counts two ordinary polls too, so one lucky night cannot carry a player
      c.h = [(a + 2 * base) / (w + 2), b / (u + 2), (v + 2 * bs) / (q + 2), last ? last.l : NaN, k(3), k(10), (li + .6) / (lw + 1), ln(1 + O.length), ln(1 + oth.length), O.length > 5 ? avg(O.slice(-3).map(r => r.pct)) - avg(O.slice(-13, -3).map(r => r.pct)) : 0];
      c.t = [pop(tk(c)), gp.get(c.game), big] });
    return s }
  function add(H, s) {
    const t = Date.parse(s.day), N = s.rows.length, V = s.rows.reduce((a, r) => a + r.votes, 0), last = Z.lastPlace(s.rows), S = H.S[s.stat] = H.S[s.stat] || { l: [], T: [], sh: [] }, put = (k, r) => { const a = H.P.get(k); r = Object.assign({ t, day: s.day, stat: s.stat, n: N, G: s.G, b: s.typ }, r); a ? a.push(r) : H.P.set(k, [r]) };
    const by = new Map(s.rows.map(r => [r.key, r])), tm = new Map(), ls = []; s.last = last; s.V = V;
    s.C.forEach(c => { const r = by.get(c.key); if (!c.row) c.place = last; c.votes = r ? r.votes : 0; if (r) tm.set(String(c.tm), (tm.get(String(c.tm)) || 0) + r.share); else if (!tm.has(String(c.tm))) tm.set(String(c.tm), 0); if (r || c.p > .1) ls.push([ln(c.place), ln(Math.max(.4, c.votes) / V)]) });
    s.C.forEach(c => { if (!by.has(c.key) && c.p > .1) put(c.key, { l: ln(last), sh: ln(.4 / V), on: 0, place: null, pct: 0 }) });
    s.rows.forEach(r => { if (!r.sat && !r.ns) put(r.key, { l: ln(r.place), sh: ln(r.share), on: 1, place: r.place, pct: 1 - (r.place - 1) / N }) });
    tm.forEach((v, k) => { const K = s.stat + "|" + k, a = H.T.get(K), x = { t, v: ln(v + .002) }; a ? a.push(x) : H.T.set(K, [x]) });
    if (ls.length) { S.l.push(avg(ls.map(x => x[0]))); S.sh.push(avg(ls.map(x => x[1]))) } S.T.push(V); Z.add(H.Z, s, s.rows) }
  function build(S) { const H = history(), by = {}; S.forEach(s => (by[s.day] = by[s.day] || []).push(s)); Object.keys(by).sort().forEach(d => { by[d].forEach(s => facts(H, s)); by[d].forEach(s => add(H, s)) }); return H }

  // ---------- learners: half a straight-line formula that odd nights do not move, half boosted trees ----------
  const BO = { n: 110, lr: .07, depth: 4, l2: 10, min: 30 };
  function two(X, y, w) { return { lin: Z.median(X, y, w, 40), a: Z.boost(X, y, w, BO) } }
  const ask = (M, x) => .4 * Z.linPred(M.lin, x) + .6 * Z.boostPred(M.a, x);
  const usable = S => S.flatMap(s => s.C.filter(c => c.f && c.h).map(c => ({ s, c })));
  function fit(R) { const w = R.map(r => .2 + r.c.p), M = {}; for (const m of ["A", "B", "C"]) M[m] = two(R.map(r => vec[m](r.c)), R.map(r => ln(r.c.place) - (m === "A" ? 0 : r.s.Lh)), w);
    M.E = two(R.map(r => vec.E(r.c)), R.map(r => clamp(ln(Math.max(.4, r.c.votes) / r.s.V) - r.c.f[22], -4, 4)), w); return M }
  const top = s => ln(Math.max(30, ex(s.Lh)) * 1.25);
  // how far vote shares land from the guess, for small and large shares apart. U: [[guess, real]] from unseen days
  const SB = [-8, -7, -6, -5, -4, -3]; function noise(U) { return SB.map(b => { let a = 8 * .7, n = 8; U.forEach(([m, y]) => { const w = ex(-(((m - b) / .6) ** 2) / 2); if (w > .05) { a += w * (y - m) ** 2; n += w } }); return +Math.sqrt(a / n).toFixed(3) }) }
  const sdAt = (T, m) => { const z = clamp(m - SB[0], 0, SB.length - 1.001), i = Math.floor(z); return T[i] * (1 - z + i) + T[i + 1] * (z - i) };
  // plays tonight's poll N times. Players nobody is likely to pick take part too, with the share their history says
  function simulate(s, mu, sd, N) {
    const n = s.C.length, r = Z.rng(Date.parse(s.day) / DAY + s.stat.length * 977), out = s.C.map(() => []), v = new Int32Array(n), x = new Float64Array(n), V = Math.round(s.T), cnt = new Int32Array(V * 2 + 2); let spare = null;
    const g = () => { if (spare != null) { const q = spare; spare = null; return q } const a = Math.sqrt(-2 * ln(1 - r())), b = 6.283185307 * r(); spare = a * Math.sin(b); return a * Math.cos(b) };
    const pois = l => { if (l > 25) return Math.max(0, Math.round(l + Math.sqrt(l) * g())); let k = 0, p = r(), q = ex(-l); while (p > q) { k++; p *= r() } return k };
    for (let t = 0; t < N; t++) { let S = 0; for (let i = 0; i < n; i++) S += x[i] = ex(mu[i] + sd[i] * g()); cnt.fill(0); let mx = 0; for (let i = 0; i < n; i++) { const k = Math.min(V * 2, pois(V * x[i] / S)); v[i] = k; if (k > mx) mx = k; cnt[k]++ }
      let c = 0; const pl = {}; for (let k = mx; k >= 1; k--) if (cnt[k]) { pl[k] = c + 1; c += cnt[k] } const end = pl[1] || c + 1; for (let i = 0; i < n; i++) if (out[i]) out[i].push(v[i] ? pl[v[i]] : end) }
    return out.map(a => a.sort((p, q) => p - q)) }
  const mid = a => { const k = a.length >> 1; return Math.max(1, (a[k - 1] + a[k]) / 2) };
  // Real lists only players with a vote. Small shares are shrunk together until the expected number of players with a vote is the expected list length (ui/slate.js works that out from past lists)
  const NZ = [-1.4, -.67, 0, .67, 1.4];
  function fitLen(mu, sd, V, want) { const m0 = Math.max(...mu), len = g => { let S = 0; const q = mu.map((m, i) => { const a = m0 + g * (m - m0); S += ex(a + sd[i] ** 2 / 2); return a }); let n = 0; q.forEach((a, i) => { for (const z of NZ) n += .2 * (1 - ex(-V * ex(a + sd[i] * z) / S)) }); return n }; let lo = .6, hi = 3; for (let t = 0; t < 18; t++) { const g = (lo + hi) / 2; if (len(g) > want) lo = g; else hi = g } return mu.map(m => m0 + lo * (m - m0)) }
  // every model's guess for one poll. P (the site's own place, as a logarithm) is handed in. -> {A: [...], B: ..., E: ...} in the order of s.C (null: no guess), sim: the simulated places
  function guess(M, s, P, nz, N) { const o = { A: [], B: [], C: [], E: [], P: [] }, mx = top(s), mu = [], sd = []; s.C.forEach((c, i) => { const on = c.f && c.h; for (const m of ["A", "B", "C"]) o[m].push(on ? clamp(ask(M[m], vec[m](c)) + (m === "A" ? 0 : s.Lh), 0, mx) : null); o.P.push(on && P[i] != null ? P[i] : null); const u = on ? c.f[22] + clamp(ask(M.E, vec.E(c)), -4, 4) : c.e.st - s.D; mu.push(u); sd.push(sdAt(nz, u)) });
    const sim = simulate(s, fitLen(mu, sd, s.T, ex(s.Lh)), sd, N || 200); s.C.forEach((c, i) => o.E.push(c.f && c.h ? ln(mid(sim[i])) : null)); o.mu = mu; o.sim = sim; return o }

  // ---------- the hybrid's weights: never negative, adding up to 1, and pulled to equal weights while there is little evidence ----------
  function weights(R) { const k = IDS.length, G = IDS.map(() => Array(k).fill(0)); let n = 0; R.forEach(r => { const w = r.w; n += w; for (let a = 0; a < k; a++) for (let b = 0; b < k; b++) G[a][b] += w * clamp(r.g[a] - r.y, -2, 2) * clamp(r.g[b] - r.y, -2, 2) }); if (n < 60) return null;   // no hybrid before there is something to learn from
    const lam = 20 / n; let W = IDS.map(() => 1 / k); for (let t = 0; t < 600; t++) { const g = W.map((_, a) => G[a].reduce((s, x, b) => s + x * W[b], 0) / n + lam * (W[a] - 1 / k)); W = W.map((x, a) => x * ex(-1.5 * g[a])); const s = W.reduce((a, b) => a + b, 0); W = W.map(x => x / s) } return W.map(x => +x.toFixed(4)) }
  const mix = (W, g) => { let s = 0, t = 0; g.forEach((x, i) => { if (x != null) { s += W[i] * x; t += W[i] } }); return t ? s / t : null };

  // ---------- grading ----------
  const ranks = a => { const o = a.map((v, i) => i).sort((p, q) => a[p] - a[q]), r = []; for (let i = 0; i < o.length;) { let j = i; while (j < o.length && a[o[j]] === a[o[i]]) j++; for (let k = i; k < j; k++) r[o[k]] = (i + j - 1) / 2; i = j } return r };
  function spearman(a, b) { if (a.length < 3) return null; const x = ranks(a), y = ranks(b), mx = avg(x), my = avg(y); let s = 0, p = 0, q = 0; x.forEach((v, i) => { s += (v - mx) * (y[i] - my); p += (v - mx) ** 2; q += (y[i] - my) ** 2 }); return p && q ? s / Math.sqrt(p * q) : null }
  function kendall(a, b) { const n = a.length; if (n < 3) return null; let s = 0, p = 0, q = 0; for (let i = 0; i < n; i++) for (let j = 0; j < i; j++) { const x = Math.sign(a[i] - a[j]), y = Math.sign(b[i] - b[j]); s += x * y; p += x * x; q += y * y } return p && q ? s / Math.sqrt(p * q) : null }   // tau-b: ties are counted fairly
  // one poll, one model. L: [{l: guess (logarithm), place, on: on the list, p, hit, q: 19 quantiles or null, ch: chances of TOPS, near: the models together have him in the top 25}]
  function score(L, N) {
    const A = L.filter(r => r.l != null), O = A.filter(r => r.on), e = r => Math.abs(ex(r.l) - r.place), o = { n: O.length, ab: 0, sq: 0, lg: 0, w5: 0, n25: 0, a25: 0, m: A.length, all: 0 }; if (!O.length) return null;
    O.forEach(r => { const d = e(r); o.ab += d; o.sq += d * d; o.lg += Math.abs(r.l - ln(r.place)); if (d <= 5) o.w5++ }); A.forEach(r => { o.all += e(r); if (r.near) { o.n25++; o.a25 += e(r) } });
    o.sp = spearman(O.map(r => r.l), O.map(r => r.place)); o.kt = kendall(O.map(r => r.l), O.map(r => r.place)); const s = A.slice().sort((a, b) => a.l - b.l); o.t5 = s.slice(0, 5).filter(r => r.on && r.place <= 5).length; o.t10 = s.slice(0, 10).filter(r => r.on && r.place <= 10).length;
    const Q = A.filter(r => r.q); o.cn = Q.length; o.c60 = Q.filter(r => r.place >= ex(r.q[3]) - .5 && r.place <= ex(r.q[15]) + .5).length; o.c90 = Q.filter(r => r.place >= ex(r.q[0]) - .5 && r.place <= ex(r.q[18]) + .5).length;
    o.br = TOPS.map((c, j) => N > c ? Q.reduce((a, r) => a + (r.ch[j] - (r.place <= c ? 1 : 0)) ** 2, 0) : null);
    // karma the 5 best-valued picks earned under Real's checked payout (10 a place to 20th, then +1), with this model's places
    const K = A.filter(r => r.p > .15).map(r => ({ r, v: r.p * (r.q ? avg(r.q.map(x => Z.pay(Math.max(1, ex(x))))) : Z.pay(Math.max(1, ex(r.l)))) })).sort((a, b) => b.v - a.v).slice(0, 5); o.kn = K.length; o.k = K.reduce((a, x) => a + (x.r.hit ? Z.pay(x.r.place) : 0), 0);
    Object.keys(o).forEach(k => { if (typeof o[k] === "number") o[k] = +o[k].toFixed(3) }); o.br = o.br.map(x => x == null ? null : +x.toFixed(3)); return o }
  const calib = () => TOPS.map(() => [...Array(10)].map(() => [0, 0, 0]));
  const tally = (B, r, N) => { if (r.q && r.l != null) TOPS.forEach((c, j) => { if (N <= c) return; const b = B[j][Math.min(9, Math.floor(r.ch[j] * 10))]; b[0]++; b[1] += r.ch[j]; b[2] += r.place <= c ? 1 : 0 }) };

  // how much worse model C gets on unseen days when one fact is shuffled between players: what it really leans on
  function weigh(M, R, imp) { if (R.length < 100) return; const r = Z.rng(5), X = R.map(q => vec.C(q.c)), y = R.map(q => ln(q.c.place) - q.s.Lh), e0 = X.map((x, i) => Math.abs(ask(M.C, x) - y[i])), n = X.length; imp.forEach((o, j) => { let s = 0; for (let i = 0; i < n; i++) { const x = X[i].slice(); x[j] = X[Math.floor(r() * n)][j]; s += Math.abs(ask(M.C, x) - y[i]) - e0[i] } o[0] += s; o[1] += n }) }
  // walk forward through every day saved: a model never sees the day it guesses or any later one. s.b.l: the older formula's guess for that day, made the same way
  function contest(S, o) {
    o = Object.assign({ first: 8, step: 5, sims: 200 }, o); build(S); const days = [...new Set(S.map(s => s.day))].sort(), first = Math.min(o.first, Math.max(5, Math.floor(days.length / 3))), R = usable(S), polls = [], past = {}, U = []; ALL.forEach(m => past[m] = []); const stack = [], cal = {}, imp = FEATS.C.map(() => [0, 0]); let seen = []; ALL.forEach(m => cal[m] = calib());
    let M = null, PM = null, sp = {}, nz = SB.map(() => .84), W = null, cutoff = null; const cuts = S.map(s => s.pool).sort((a, b) => a - b), cut = [1, 2].map(k => cuts[Math.floor(k * cuts.length / 3)]);
    days.slice(first).forEach((d, i) => {
      if (i % o.step === 0) { const Q = R.filter(r => r.s.day < d); if (Q.length >= 300) { if (M) weigh(M, seen, imp); seen = []; M = fit(Q); PM = Z.fit(Q); cutoff = days[days.indexOf(d) - 1]; ALL.forEach(m => sp[m] = Z.spread(past[m])); if (U.length > 200) nz = noise(U); W = weights(stack) } } if (!M) return;
      const back = []; S.forEach(s => { if (s.day !== d || !s.b) return; s.C.forEach(c => { if (c.f && c.h) seen.push({ s, c }) }); const P = s.C.map((c, j) => c.f ? Z.place(PM, s, c.f, s.b.l[j]) : null), g = guess(M, s, P, nz, o.sims); g.D = s.C.map((c, j) => W && c.f && c.h ? mix(W, IDS.map(m => g[m][j])) : null); if (o.each) o.each(s, g);
        const N = s.rows.length, rec = { d, stat: s.stat, G: s.G, pool: s.pool, N, sz: s.pool <= cut[0] ? 0 : s.pool <= cut[1] ? 1 : 2, cut: cutoff, s: {} }, near = s.C.map((c, j) => avg(ALL.map(m => g[m][j]).filter(x => x != null)) <= ln(25));
        ALL.forEach(m => { const L = s.C.map((c, j) => { const l = g[m][j]; if (l == null) return { l }; const q = sp[m] ? Z.quants(sp[m], l) : null, r = { l, place: c.place, on: c.row, p: c.p, hit: c.hit, near: near[j], q, ch: q && TOPS.map(t => Z.chance(q, t)) }; tally(cal[m], r, N); back.push([m, { l, y: ln(c.place), w: .2 + c.p }]); return r }); rec.s[m] = score(L, N) });
        s.C.forEach((c, j) => { if (g.P[j] != null) back.push([0, { g: IDS.map(m => g[m][j]), y: ln(c.place), w: .2 + c.p }]); if (c.f && c.votes) back.push([1, [g.mu[j], ln(c.votes / s.V)]]) }); if (ALL.every(m => rec.s[m])) polls.push(rec) });
      back.forEach(([m, r]) => m === 0 ? stack.push(r) : m === 1 ? U.push(r) : past[m].push(r)) });   // the day's results become known only after all its guesses
    return { polls, cal, cut, imp, past, U, stack, R, days } }
  // what tomorrow's guesses use: learned from everything so far. Same data in, same weights out (the seeds are fixed)
  function learn(S, o) { const C = contest(S, o); if (C.polls.length < 6) return null; const M = fit(C.R), sp = {}; ALL.forEach(m => sp[m] = Z.spread(C.past[m])); return { C, W: { ver: VER, cutoff: C.days[C.days.length - 1], rows: C.R.length, M, sp, nz: noise(C.U), w: weights(C.stack), cut: C.cut } } }

  // tonight: s.C is complete (facts already worked out by facts()). P: the site's places (logarithms)
  function tonight(W, s, P) { const g = guess(W.M, s, P, W.nz, 400); g.D = s.C.map((c, j) => c.f && c.h ? mix(W.w, IDS.map(m => g[m][j])) : null);
    const R = s.C.map((c, j) => { if (!c.f || !c.h) return null; const o = { l: {}, q: {}, ch: {} }; ALL.forEach(m => { const l = g[m][j]; if (l == null) return; o.l[m] = l; o.q[m] = W.sp[m] ? Z.quants(W.sp[m], l) : null; o.ch[m] = o.q[m] && TOPS.map(t => Z.chance(o.q[m], t)) }); return o }); R.mu = g.mu; return R }

  // ---------- leaderboard ----------
  const KEYS = ["n", "ab", "sq", "lg", "w5", "n25", "a25", "m", "all", "t5", "t10", "cn", "c60", "c90", "kn", "k"];
  function sum(P, m) { const o = { polls: 0, sp: [], kt: [] }; KEYS.forEach(k => o[k] = 0); const D = new Set(); P.forEach(r => { const s = r.s[m]; if (!s) return; o.polls++; D.add(r.d); KEYS.forEach(k => o[k] += s[k] || 0); if (s.sp != null) o.sp.push(s.sp); if (s.kt != null) o.kt.push(s.kt) }); if (!o.n) return null; const f = (x, n) => x == null || !isFinite(x) ? null : +x.toFixed(n);
    return { days: D.size, polls: o.polls, n: o.n, mae: f(o.ab / o.n, 2), rmse: f(Math.sqrt(o.sq / o.n), 2), lg: f(o.lg / o.n, 3), w5: f(100 * o.w5 / o.n, 1), mae25: o.n25 ? f(o.a25 / o.n25, 2) : null, all: f(o.all / o.m, 2), sp: f(avg(o.sp), 3), kt: f(avg(o.kt), 3), t5: f(20 * o.t5 / o.polls, 1), t10: f(10 * o.t10 / o.polls, 1), c60: o.cn ? f(100 * o.c60 / o.cn, 1) : null, c90: o.cn ? f(100 * o.c90 / o.cn, 1) : null, karma: o.kn ? f(o.k / o.kn, 1) : null } }
  // a model against the current one, one number per day: players of one day are ranked against each other, so they never count as separate proof
  function against(P, m, num, den, base) { const g = {}; P.forEach(r => { const a = r.s[m], b = r.s[base || "P"]; if (!a || !b || !a[den] || !b[den]) return; const x = g[r.d] = g[r.d] || [0, 0, 0, 0]; x[0] += a[num]; x[1] += a[den]; x[2] += b[num]; x[3] += b[den] }); const D = Object.values(g).map(x => x[0] / x[1] - x[2] / x[3]); if (D.length < 2) return { days: D.length, t: 0, mean: D[0] || 0, lo: null, hi: null, better: 0 };
    const mean = avg(D), se = Math.sqrt(D.reduce((s, x) => s + (x - mean) ** 2, 0) / (D.length - 1) / D.length), tq = 1.96 + 2.5 / (D.length - 1); return { days: D.length, mean: +mean.toFixed(3), t: se > 1e-9 ? +(mean / se).toFixed(2) : 0, lo: +(mean - tq * se).toFixed(3), hi: +(mean + tq * se).toFixed(3), better: D.filter(x => x < 0).length } }
  const RULE = { days: 14, t: -2 };
  // live: forecasts saved before the games. Only those can make a model ready, and even then a person decides
  function status(m, active, back, live) { if (m === active) return "active"; const a = against(live, m, "a25", "n25", active), b = against(live, m, "ab", "n", active), k = against(live, m, "k", "kn", active), h = against(back, m, "ab", "n", active); if (a.days >= RULE.days && a.t <= RULE.t && b.mean <= 0 && k.mean >= 0) return "ready"; if ((h.days >= 8 && h.t >= 2) || (a.days >= 8 && a.t >= 2)) return "under"; return "experimental" }
  // the numbers on the leaderboard, for replayed or live polls
  function board(P, cut) { const out = {}, D = [...new Set(P.map(r => r.d))].sort(), late = new Set(D.slice(-7)); ALL.forEach(m => { const o = sum(P, m); if (!o) return; o.recent = sum(P.filter(r => late.has(r.d)), m); o.size = [0, 1, 2].map(z => sum(P.filter(r => r.sz === z), m)); o.stat = {}; [...new Set(P.map(r => r.stat))].forEach(s => o.stat[s] = sum(P.filter(r => r.stat === s), m)); o.vs = { all: against(P, m, "ab", "n"), top: against(P, m, "a25", "n25"), karma: against(P, m, "k", "kn") }; out[m] = o }); return { from: D[0], to: D[D.length - 1], days: D.length, polls: P.length, cut, m: out } }
  root.HPModels = { board, VER, IDS, ALL, NAMES, FEATS, TOPS, RULE, history, facts, add, build, fit, guess, tonight, contest, learn, weights, mix, simulate, score, sum, against, status, spearman, kendall, usable, vec, calib, tally };
})(typeof window !== "undefined" ? window : globalThis);
