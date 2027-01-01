/* How often will each player be picked? A model of its own: it guesses votes, not places and not whether he hits the line.
     H usual     his own average share of the votes in this stat, nothing else
     S slate     the share the slate engine expects (ui/slate.js)
     V votes     the vote model (model E in ui/models.js, which knows his history, the slate, the line, his chance to hit, form and team)
     X mix       an average of the three, and of a sharper version of the vote model. How much each counts ("w") is learned from earlier days it had not seen.
                 This is the one the site shows: no single one of the others was best in every sport
   The guess is always for the FINAL count: Real shows no votes while a poll is open, so there is no earlier count to guess or to check against.
   Shares here are shares of the votes for players. "No one" is left out, because it was not saved on every day; the tracker's own shares do count it.
   Used by tools/track.js (tests, learns, saves guesses before the games, grades them) and popularity.html. */
(function (root) {
  "use strict";
  const Z = root.HPSlate, M = root.HPModels, VER = "p2", ln = Math.log, ex = Math.exp, avg = Z.avg, IDS = ["H", "S", "V", "X"], NAMES = { H: "His usual share", S: "Slate engine", V: "Vote model", X: "Popularity model" }, BINS = [0, .25, .5, 1, 2, 4, 8, 15];
  const norm = a => { const s = a.reduce((x, y) => x + y, 0) || 1; return a.map(x => x / s) };
  const pow = (mu, g) => { const m = Math.max(...mu); return norm(mu.map(x => ex(g * (x - m)))) };
  // shares for everybody on the slate, in the order of s.C. mu: the vote model's logarithms (HPModels guess().mu)
  const SHARP = 1.3, W0 = [.25, .25, .25, .25];
  function shares(s, mu, w) { const e = s.C.map(c => c.e.st - s.D), H = norm(s.C.map((c, i) => ex(c.h ? c.h[2] : Math.min(e[i], -6)))), S = pow(e, 1), V = pow(mu, 1), K = pow(mu, SHARP); w = w || W0; return { H, S, V, K, X: H.map((x, i) => w[0] * x + w[1] * S[i] + w[2] * V[i] + w[3] * K[i]) } }
  const votes = s => { const by = new Map(s.rows.map(r => [r.key, r.votes])); return s.C.map(c => by.get(c.key) || 0) };
  // the mix that gives the real votes of earlier, unseen polls the best chance (every poll counts the same). Pulled to equal weights while there are few polls
  function fitW(P) { let w = W0.slice(); if (P.length < 6) return w; const R = P.map(p => { const t = p.v.reduce((a, b) => a + b, 0) || 1, o = []; p.v.forEach((v, i) => { if (v) o.push([v / t, p.q[0][i], p.q[1][i], p.q[2][i], p.q[3][i]]) }); return o });
    for (let k = 0; k < 60; k++) { const n = [1.5, 1.5, 1.5, 1.5]; R.forEach(o => o.forEach(r => { const d = w[0] * r[1] + w[1] * r[2] + w[2] * r[3] + w[3] * r[4] + 1e-12; for (let j = 0; j < 4; j++) n[j] += r[0] * w[j] * r[j + 1] / d })); w = norm(n) } return w.map(x => +x.toFixed(4)) }
  // one poll graded. q: guessed shares, T: guessed number of votes, v: real votes, V: their sum, near: who counts for the "popular players" numbers (the same players for every rival, chosen before the result). inc: who counts in the averages, also the same for all
  function grade(q, T, v, V, near, inc) {
    const o = { n: 0, a: 0, s: 0, pa: 0, ps: 0, n25: 0, a25: 0, s25: 0, p25: 0, sp: null, t5: 0, b: BINS.map(() => [0, 0, 0]) };
    q.forEach((x, i) => { const d = x * T - v[i], p = 100 * (x - v[i] / V); if (inc.has(i)) { o.n++; o.a += Math.abs(d); o.s += d * d; o.pa += Math.abs(p); o.ps += p * p } if (near.has(i)) { o.n25++; o.a25 += Math.abs(d); o.s25 += d * d; o.p25 += Math.abs(p) } let b = BINS.length - 1; while (b && 100 * x < BINS[b]) b--; o.b[b][0]++; o.b[b][1] += 100 * x; o.b[b][2] += 100 * v[i] / V });
    o.sp = M.spearman(q, v); const top = a => a.map((x, i) => i).sort((i, j) => a[j] - a[i]).slice(0, 5), r = new Set(top(v)); o.t5 = top(q).filter(i => r.has(i)).length; return o }
  const incOf = (sh, T, v) => new Set(v.map((x, i) => i).filter(i => v[i] || [sh.H, sh.S, sh.V].some(q => q[i] * T >= 1)));
  const nearOf = sh => new Set(sh.S.map((x, i) => [i, ln(sh.H[i] + 1e-7) + ln(x + 1e-7) + ln(sh.V[i] + 1e-7)]).sort((a, b) => b[1] - a[1]).slice(0, 25).map(x => x[0]));
  // listens to the walk-forward test in ui/models.js: every guess it hears about was made by models that saw earlier days only, and the mix is learned from earlier days only too
  function listener(step) { const polls = [], past = []; let day = null, w = W0, k = 0, wait = []; return { polls, past,
    each(s, G) { if (s.day !== day) { past.push(...wait); wait = []; if (k++ % (step || 5) === 0) w = fitW(past.slice(-80)); day = s.day }
      const v = votes(s), V = v.reduce((a, b) => a + b, 0); if (!V) return; const sh = shares(s, G.mu, w), near = nearOf(sh), T = s.T, inc = incOf(sh, T, v), all = s.rows.reduce((a, r) => a + r.votes, 0), rec = { d: s.day, stat: s.stat, pool: s.pool, T, V: all, N: s.rows.length, s: {} };
      IDS.forEach(m => rec.s[m] = grade(sh[m], T, v, all, near, inc)); polls.push(rec); wait.push({ q: [sh.H, sh.S, sh.V, sh.K], v }) },
    last() { past.push(...wait); wait = []; return fitW(past.slice(-80)) } } }
  const f = (x, n) => x == null || !isFinite(x) ? null : +x.toFixed(n);
  function sum(P, m) { const o = { n: 0, a: 0, s: 0, pa: 0, ps: 0, n25: 0, a25: 0, s25: 0, p25: 0, t5: 0 }, sp = [], b = BINS.map(() => [0, 0, 0]); P.forEach(r => { const x = r.s[m]; if (!x) return; Object.keys(o).forEach(k => o[k] += x[k]); if (x.sp != null) sp.push(x.sp); x.b.forEach((y, i) => y.forEach((z, j) => b[i][j] += z)) }); if (!o.n) return null;
    return { n: o.n, mae: f(o.a / o.n, 2), rmse: f(Math.sqrt(o.s / o.n), 2), share_mae: f(o.pa / o.n, 3), share_rmse: f(Math.sqrt(o.ps / o.n), 3), top_mae: f(o.a25 / o.n25, 1), top_rmse: f(Math.sqrt(o.s25 / o.n25), 1), top_share: f(o.p25 / o.n25, 2), rank: f(avg(sp), 3), t5: f(20 * o.t5 / P.length, 1), cal: b.map(x => [x[0], f(x[1] / (x[0] || 1), 2), f(x[2] / (x[0] || 1), 2)]) } }
  // rival a against rival b, one number per day. Below zero: a is closer
  function against(P, a, b) { const g = {}; P.forEach(r => { const x = g[r.d] = g[r.d] || [0, 0, 0]; x[0] += r.s[a].a25; x[1] += r.s[b].a25; x[2] += r.s[a].n25 }); const D = Object.values(g).map(x => (x[0] - x[1]) / x[2]); if (D.length < 2) return null; const m = avg(D), se = Math.sqrt(D.reduce((s, x) => s + (x - m) ** 2, 0) / (D.length - 1) / D.length), q = 1.96 + 2.5 / (D.length - 1); return { days: D.length, mean: f(m, 2), lo: f(m - q * se, 2), hi: f(m + q * se, 2), better: D.filter(x => x < 0).length } }
  function board(P) { if (!P.length) return null; const D = [...new Set(P.map(r => r.d))].sort(), o = { from: D[0], to: D[D.length - 1], days: D.length, polls: P.length, m: {}, stat: {}, size_miss: f(100 * avg(P.map(r => Math.abs(r.T - r.V) / r.V)), 1) }; IDS.forEach(m => o.m[m] = sum(P, m)); [...new Set(P.map(r => r.stat))].forEach(s => { const Q = P.filter(r => r.stat === s); o.stat[s] = Object.fromEntries(IDS.map(m => [m, (sum(Q, m) || {}).top_mae])) }); o.vs = { usual: against(P, "X", "H"), slate: against(P, "X", "S"), votes: against(P, "X", "V") }; return o }
  // what the finished polls say: small against large slates, and how players of each popularity did
  const TIER = [5, 10, 20, 50, Infinity], PB = [.5, .35, .2, 0];
  function facts(S) { const cuts = S.map(s => s.pool).sort((a, b) => a - b), cut = [1, 2].map(k => cuts[Math.floor(k * cuts.length / 3)]), size = [[], [], []], tier = PB.map(() => TIER.map(() => [0, 0, 0]));
    S.forEach(s => { const r = s.rows.slice().sort((a, b) => b.votes - a.votes), V = r.reduce((a, x) => a + x.votes, 0); size[s.pool <= cut[0] ? 0 : s.pool <= cut[1] ? 1 : 2].push([V, r.length, 100 * r[0].votes / V, 100 * r.slice(0, 5).reduce((a, x) => a + x.votes, 0) / V]);
      s.C.forEach(c => { if (!c.row) return; const b = PB.findIndex(x => c.p >= x), t = tier[b][TIER.findIndex(x => c.place <= x)]; t[0]++; if (c.hit) { t[1]++; t[2] += Z.pay(c.place) } }) });
    return { cut, size: size.map(a => a.length ? [a.length, ...[0, 1, 2, 3].map(j => f(avg(a.map(x => x[j])), j < 2 ? 0 : 1))] : null), tier } }
  root.HPPop = { VER, IDS, NAMES, BINS, TIER, PB, SHARP, W0, shares, votes, fitW, grade, nearOf, incOf, listener, sum, board, facts, pow };
})(typeof window !== "undefined" ? window : globalThis);
