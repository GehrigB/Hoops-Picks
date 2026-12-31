/* How accurate are the projected places? Compares every place the page projected before the games (data/track/X/DAY.json, saved by tools/track.js) and every payout
   guess for the polls inside a game (data/plog_X.json) with where Real's own lists put the player (data/dstats_X.json and data/results_X.json, saved by the poll
   readers), and writes data/accuracy.json for accuracy.html. Runs after every grading in the "Track every player" job:  node tools/accuracy.js
   It only reads the saved files: nothing here changes a projection. What counts:
     verified   Real's finished list has the player, for the same stat and the same line, and the projection was saved before the day's first game
     unlisted   the list is finished but nobody picked him: he has no place, so he is counted apart and never as right
     pending    Real's list has not been read yet (up to a week)
     missed     he is not verified to have played that day (data/participation, tools/verify_polls.ps1): his place says how people voted, not how good the
                projection for a game he plays is, so it is counted apart
     not usable saved after the first game, another line than Real's, no projection, or a list that was never read */
(function (root) {
  "use strict";
  const LGS = { n: "NBA", h: "NHL", l: "NFL", c: "College football", m: "Men's college basketball", w: "Women's college basketball", f: "Soccer" };
  const SF = lg => lg === "m" ? "" : "_" + lg;
  // the projection's own changes, by when they went live. From v149 on the saved file names its version itself (v)
  const VERS = [["v108", "2026-12-21T00:00:00Z", "First learned projection"], ["v127", "2026-12-27T17:30:25Z", "Crowding, football and soccer learn too"], ["v132", "2026-12-28T22:07:47Z", "NBA: size of the night"],
    ["v134", "2026-12-28T23:12:55Z", "Deep places pulled in"], ["v149", null, "NBA and NHL: unlisted players count less"], ["v152", null, "Only players verified to have played count"], ["v160", null, "Learns from up to 60 poll days instead of 14"], ["v162", null, "Places depend on who else is on the slate"]];
  const versOf = T => { if (T.v) return T.v; let v = VERS[0][0]; VERS.forEach(x => { if (x[1] && T.at >= x[1].slice(0, 19)) v = x[0] }); return v };
  // ---- names: the same letters; else the same without Jr. or III; else the same start of the first name and the same last name, when only one fits
  const LET = { "ø": "o", "ł": "l", "đ": "d", "ð": "d", "ı": "i", "ß": "ss", "æ": "ae", "œ": "oe", "þ": "th" }, SFX = /[\s,]+(jr|sr|ii|iii|iv|v)\.?$/i;
  const key = n => String(n || "").toLowerCase().replace(/[øłđðıßæœþ]/g, c => LET[c]).normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z]/g, "");
  const bare = n => key(String(n).replace(SFX, "")), short = n => { const a = String(n).replace(SFX, "").trim().split(/\s+/); return key(a[0]).slice(0, 3) + "|" + key(a[a.length - 1]) };
  function finder(rows, nameOf, others) {   // rows of Real's list -> look a player up
    const by = f => { const m = new Map(); rows.forEach(r => { const k = f(nameOf(r)); m.set(k, m.has(k) ? null : r) }); return m }, a = by(key), b = by(bare), c = by(short), taken = new Set(others.map(key));
    return n => { const k = key(n); if (a.has(k)) return a.get(k); for (const [m, q] of [[b, bare(n)], [c, short(n)]]) { const r = m.get(q); if (r && !taken.has(key(nameOf(r)))) return r } return null }
  }
  function statOf(lg, t) {
    t = String(t).toLowerCase();
    if (lg === "h") return /shot/.test(t) ? "Shots on goal" : /point/.test(t) ? "Points" : /hit/.test(t) ? "Hits" : /save/.test(t) ? "Saves" : /goal/.test(t) ? "Goals" : /assist/.test(t) ? "Assists" : null;
    if (lg === "l" || lg === "c") return /total yards|rushing \+ receiving/.test(t) ? "Rush+Rec yards" : /reception/.test(t) ? "Receptions" : /\btd\b|touchdown/.test(t) ? "Anytime TD" : /receiving yards/.test(t) ? "Receiving yards" : /rushing yards/.test(t) ? "Rushing yards" : /passing yards/.test(t) ? "Passing yards" : null;
    if (lg === "f") return /goal/.test(t) ? "Goals" : /assist/.test(t) ? "Assists" : /chance/.test(t) ? "Chances created" : /save/.test(t) ? "Saves" : /shot/.test(t) ? "Shots on target" : null;
    return /point/.test(t) ? "Points" : /rebound/.test(t) ? "Rebounds" : /assist/.test(t) ? "Assists" : /three/.test(t) ? "3-pointers made" : null;
  }
  // ---- numbers
  const sum = a => a.reduce((s, x) => s + x, 0), avg = a => a.length ? sum(a) / a.length : null, rd = (x, n) => x == null || !isFinite(x) ? null : Math.round(x * n) / n;
  const med = a => { if (!a.length) return null; a = a.slice().sort((x, y) => x - y); const m = a.length >> 1; return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2 };
  const cdf = z => { const t = 1 / (1 + .2316419 * Math.abs(z)), d = .3989423 * Math.exp(-z * z / 2), p = d * t * (.3193815 + t * (-.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274)))); return z > 0 ? 1 - p : p };
  const off = r => Math.abs(Math.round(r.pr) - r.ac);   // places are whole numbers, so the projection is rounded first
  function stats(R) {
    const e = R.map(off), n = e.length; if (!n) return { n: 0 }; const w = k => rd(100 * e.filter(x => x <= k).length / n, 10);
    // bias: + means projected too deep (he was more popular than projected). x: the usual size of the miss as a factor (1.5: half as deep again, or two thirds)
    return { n, exact: w(0), w1: w(1), w3: w(3), w5: w(5), mae: rd(avg(e), 10), med: med(e), bias: rd(avg(R.map(r => r.pr - r.ac)), 10), x: rd(Math.exp(avg(R.map(r => Math.abs(Math.log(r.pr / r.ac))))), 100),
      deep: rd(100 * R.filter(r => Math.round(r.pr) > r.ac).length / n, 10), high: rd(100 * R.filter(r => Math.round(r.pr) < r.ac).length / n, 10) };
  }
  const group = (R, f) => { const o = {}; R.forEach(r => (o[f(r)] = o[f(r)] || []).push(r)); return o };
  const table = (R, f) => Object.entries(group(R, f)).map(([k, a]) => Object.assign({ k }, stats(a)));
  const addDay = (d, n) => new Date(Date.parse(d + "T12:00:00Z") + n * 864e5).toISOString().slice(0, 10);

  // was he verified to have played? e: the poll's entry in data/participation/X.json; no entry means it was not checked
  const played = (e, n) => { if (!e || !e.ok) return false; if (!e.k) Object.defineProperty(e, "k", { value: new Set(Object.keys(e.x || {}).map(key)) }); return !e.k.has(key(n)) };
  // one sport's daily polls -> rows and what happened to each poll
  function daily(lg, tracks, D, W) {
    const rows = [], polls = [], today = new Date().toISOString().slice(0, 10);
    tracks.forEach(T => { const v = versOf(T), first = Math.min(...T.games.map(g => Date.parse(g.s))), late = T.late || Date.parse(T.at) >= first, day = (D.days || {})[T.day];
      T.polls.forEach(po => {
        const L = day ? (day.polls || []).filter(p => statOf(lg, p.t) === po.stat) : [], P = L.find(p => +(/^\d+/.exec(p.t) || [0])[0] === po.k) || L[0], real = P ? +(/^\d+/.exec(P.t) || [0])[0] : po.real;
        const C = po.r.filter(r => r[8] !== "out" && r[8] !== "wait"), old = !P && po.real != null;   // old: the list has left the readers' file; the places graded at the time are kept in the saved day
        const why = late ? "late" : !P && !old ? (T.day >= addDay(today, -7) && lg !== "w" ? "pending" : "noresult") : real !== po.k ? "line" : null;
        const find = P ? finder(P.r, x => x[1], po.r.map(r => r[0])) : null, q = { d: T.day, lg, stat: po.stat, k: po.k, v, n: C.length, why, ver: 0, un: 0, np: 0, list: P ? P.r.length : null };
        const order = C.slice().sort((a, b) => b[3] - a[3]);
        C.forEach((r, i) => { if (r[9] == null) { q.np++; return } if (why) return;
          const m = P ? find(r[0]) : null, ac = m ? m[0] : r[13] != null ? r[13] : null;   // the page's own match is the fallback (soccer nicknames)
          const o = { d: T.day, lg, stat: po.stat, name: r[0], pr: Math.max(1, r[9]), ac, sd: (po.sds ? po.sds[po.r.indexOf(r)] : po.sd) || null, v, spot: i + 1, p: r[3], src: r[6], sat: m ? !played((W.daily || {})[T.day + "|" + P.t], m[1]) : r.length > 12 && r[12] === null, gone: order.indexOf(r) + 1, poll: lg + T.day + po.stat };
          if (ac == null) q.un++; else q.ver++; rows.push(o) });
        polls.push(q);
      }) });
    return { rows, polls };
  }
  // the player polls inside a game: the page guesses what a hit would pay (10 karma a place, up to 100), so its place is a guess from 1 to 10, where 10 is "10th or later"
  function ingame(lg, log, res, W) {
    const rows = [], c = { n: 0, ver: 0, un: 0, out: 0, late: 0, pending: 0, noresult: 0 }, now = Date.now();
    Object.values(log).forEach(e => { if (!/^(player|pgoal|passist)$/.test(e.kind) || e.ds || !e.pollId || !(e.pts > 0)) return; const st = Date.parse(e.start); if (st > now) return; c.n++;
      if (e.ts > st) { c.late++; return } const P = (res.polls || {})[String(e.pollId)]; if (!P) { c[now - st < 7 * 864e5 ? "pending" : "noresult"]++; return }
      const m = finder(P.r, x => x.n, [])(e.name); if (!m) { c.un++; return } if (!played((W.polls || {})[String(e.pollId)], m.n)) { c.out++; return } c.ver++;
      rows.push({ d: P.d, lg, stat: e.kind === "pgoal" ? "Anytime goal" : e.kind === "passist" ? "Anytime assist" : e.stat, name: e.name, pr: Math.max(1, Math.min(10, e.pts / 10)), ac: Math.min(10, m.p) }) });
    return { rows, c };
  }
  // how sure it was: from the day the spread of a projection is saved (sd, v127) it is a full forecast: the logarithm of his place is normal around the projection
  function forecast(R) {
    const F = R.filter(r => r.sd), V = F.filter(r => r.ac != null); if (V.length < 50) return null;
    const cover = z => rd(100 * V.filter(r => Math.abs(Math.log(r.ac / r.pr)) <= z * r.sd).length / V.length, 10);
    const T = F.map(r => ({ q: cdf((Math.log(20.5) - Math.log(r.pr)) / r.sd), y: r.ac != null && r.ac <= 20 ? 1 : 0, poll: r.poll })), base = {}, g = group(T, t => t.poll); Object.keys(g).forEach(k => base[k] = avg(g[k].map(t => t.y)));
    const cl = q => Math.min(.995, Math.max(.005, q)), ll = (q, y) => -Math.log(y ? cl(q) : 1 - cl(q));
    const crps = r => { const z = Math.log(r.ac / r.pr) / r.sd; return r.sd * (z * (2 * cdf(z) - 1) + 2 * .3989423 * Math.exp(-z * z / 2) - .5641896) };
    return { n: V.length, all: F.length, r60: cover(.8416), r80: cover(1.2816), r95: cover(1.96), crps: rd(avg(V.map(crps)), 1000), point: rd(avg(V.map(r => Math.abs(Math.log(r.ac / r.pr)))), 1000),
      brier: rd(avg(T.map(t => (t.q - t.y) ** 2)), 1e4), brier0: rd(avg(T.map(t => (base[t.poll] - t.y) ** 2)), 1e4), log: rd(avg(T.map(t => ll(t.q, t.y))), 1e3), log0: rd(avg(T.map(t => ll(base[t.poll], t.y))), 1e3),
      bins: [0, .05, .2, .4, .6, .8].map((a, i, A) => { const b = i < 5 ? A[i + 1] : 1.01, x = T.filter(t => t.q >= a && t.q < b); return { a, b: Math.min(1, b), n: x.length, said: rd(100 * avg(x.map(t => t.q)), 10), was: rd(100 * avg(x.map(t => t.y)), 10) } }) };
  }
  function build(src) {
    let rows = [], polls = []; const ing = [], ingC = {}, reader = { lists: 0, rows: 0, bad: 0 };
    Object.keys(LGS).forEach(lg => { const s = src[lg]; if (!s) return; const a = daily(lg, s.tracks, s.dstats || {}, s.part || {}); rows = rows.concat(a.rows); polls = polls.concat(a.polls);
      const b = ingame(lg, s.plog || {}, s.results || {}, s.part || {}); ing.push(...b.rows); ingC[lg] = b.c;
      // the readers' lists themselves: a place must be 1 + the number of players with more votes (1 more where Real's "No one" row was left out)
      Object.values((s.dstats || {}).days || {}).forEach(D => (D.polls || []).forEach(P => { reader.lists++; reader.rows += P.r.length; let b = 0; P.r.forEach(x => { const g = x[0] - 1 - P.r.filter(y => y[2] > x[2]).length; if (g < 0 || g > 1) b = 1 }); reader.bad += b })) });
    const VA = rows.filter(r => r.ac != null); rows = rows.filter(r => !r.sat); const V = rows.filter(r => r.ac != null), U = rows.filter(r => r.ac == null), top = V.filter(r => r.spot <= 8), cnt = f => sum(polls.filter(f).map(p => p.n - p.np)), days = [...new Set(V.map(r => r.d))].sort();
    const totals = { saved: sum(polls.map(p => p.n)), verified: V.length, missed: VA.length - V.length, unlisted: U.length, pending: cnt(p => p.why === "pending"), late: cnt(p => p.why === "late"), line: cnt(p => p.why === "line"), noresult: cnt(p => p.why === "noresult"), noproj: sum(polls.map(p => p.np)), polls: polls.filter(p => !p.why).length, days: days.length };
    // a simple guess to beat: everyone in the order of his chance to hit (1st likeliest = 1st place)
    const simple = V.map(r => ({ pr: r.gone, ac: r.ac }));
    const cat = table(V, r => r.lg + "|" + r.stat).map(x => { const g = V.filter(r => r.lg + "|" + r.stat === x.k); return Object.assign(x, { days: new Set(g.map(r => r.d)).size }) });
    // trend and warnings: the miss is compared as a factor, which does not depend on how long the lists were that day
    const lerr = r => Math.abs(Math.log(r.pr / r.ac)), trend = Object.entries(group(V, r => r.d + "|" + r.lg)).map(([k, a]) => Object.assign({ d: k.split("|")[0], lg: k.split("|")[1] }, stats(a))).sort((a, b) => a.d < b.d ? -1 : a.d > b.d ? 1 : 0);
    const alerts = []; Object.entries(group(V, r => r.d)).forEach(([d, a]) => trend.push(Object.assign({ d, lg: "all" }, stats(a)))); trend.sort((a, b) => a.d < b.d ? -1 : a.d > b.d ? 1 : 0); Object.keys(LGS).forEach(lg => { const P = Object.values(group(V.filter(r => r.lg === lg), r => r.poll)).map(a => ({ d: a[0].d, e: avg(a.map(lerr)) })), ds = [...new Set(P.map(p => p.d))].sort(); if (!ds.length) return;
      if (ds.length < 6) { alerts.push({ lg, s: "wait", days: ds.length }); return }
      const cut = ds[ds.length - 3], A = P.filter(p => p.d >= cut).map(p => p.e), B = P.filter(p => p.d < cut).map(p => p.e), va = a => sum(a.map(x => (x - avg(a)) ** 2)) / Math.max(1, a.length - 1), se = Math.sqrt(va(A) / A.length + va(B) / B.length), t = se > 0 ? (avg(A) - avg(B)) / se : 0;
      alerts.push({ lg, s: t > 2 && avg(A) > avg(B) * 1.1 ? "worse" : t < -2 ? "better" : "steady", days: ds.length, now: rd(Math.exp(avg(A)), 100), was: rd(Math.exp(avg(B)), 100) }) });
    const odd = V.filter(r => Math.min(r.pr, r.ac) <= 20 && Math.abs(Math.log(r.pr / r.ac)) >= Math.log(4) && Math.abs(r.pr - r.ac) >= 15).sort((a, b) => a.d < b.d ? 1 : a.d > b.d ? -1 : lerr(b) - lerr(a));
    const byP = Object.values(group(V, r => r.lg + "|" + key(r.name))).map(a => Object.assign({ lg: a[0].lg, name: a[0].name, days: new Set(a.map(r => r.d)).size, f: rd(Math.exp(avg(a.map(r => Math.log(r.pr / r.ac)))), 100), same: Math.max(a.filter(r => r.pr > r.ac).length, a.filter(r => r.pr < r.ac).length) }, stats(a)));
    // "always the same way": at least 6 polls on 2 days, all missed in one direction by a third or more. With this many players some do that by luck
    const lean = byP.filter(x => x.n >= 6 && x.days >= 2 && x.same === x.n && Math.abs(Math.log(x.f)) >= Math.log(1.33)).sort((a, b) => Math.abs(Math.log(b.f)) - Math.abs(Math.log(a.f)));
    const depth = r => { const p = Math.round(r.pr); return p <= 5 ? "1-5" : p <= 10 ? "6-10" : p <= 20 ? "11-20" : p <= 40 ? "21-40" : p <= 80 ? "41-80" : "81+" };
    // the same player in the same stat on different days: does the projection move the way his real place moves?
    let mv = 0, ok = 0; Object.values(group(V, r => r.lg + r.stat + key(r.name))).forEach(a => { a.sort((x, y) => x.d < y.d ? -1 : 1); for (let i = 1; i < a.length; i++) { const p = Math.log(a[i].pr / a[i - 1].pr), q = Math.log(a[i].ac / a[i - 1].ac); if (Math.abs(q) < .1 || Math.abs(p) < .01) continue; mv++; if (p * q > 0) ok++ } });
    return { updated: new Date().toISOString(), rules: 1, totals, reader, all: stats(V), unlistedLast: stats(rows.map(r => ({ pr: r.pr, ac: r.ac != null ? r.ac : (polls.find(p => p.lg + p.d + p.stat === r.poll) || {}).list + 1 })).filter(r => isFinite(r.ac))), shown: stats(top), first: stats(V.filter(r => r.spot === 1)), simple: stats(simple),
      sport: table(V, r => r.lg), shownSport: table(top, r => r.lg), cat, depth: table(V, depth), src: table(V, r => r.src === 0 ? "his own games" : r.src === 3 ? "Real's past polls" : "sportsbook lines"), sat: table(VA, r => r.sat ? "did not play" : "played"),
      version: table(V, r => r.v + "|" + r.lg).map(x => Object.assign(x, { days: new Set(V.filter(r => r.v + "|" + r.lg === x.k).map(r => r.d)).size })), versions: VERS.map(v => [v[0], v[2]]), trend, forecast: forecast(rows), alerts, odd: odd.slice(0, 40).map(r => ({ d: r.d, lg: r.lg, stat: r.stat, name: r.name, pr: Math.round(r.pr), ac: r.ac })), oddN: odd.length,
      players: byP.filter(x => x.n >= 4).sort((a, b) => b.n - a.n || a.mae - b.mae).slice(0, 600).map(x => ({ lg: x.lg, name: x.name, n: x.n, mae: x.mae, w5: x.w5, f: x.f })), lean: lean.slice(0, 40).map(x => ({ lg: x.lg, name: x.name, n: x.n, f: x.f, mae: x.mae })), leanN: lean.length, playersN: byP.length, moves: { n: mv, ok },
      ingame: { all: stats(ing), sport: table(ing, r => r.lg), counts: ingC }, polls: polls.map(p => [p.d, p.lg, p.stat, p.k, p.v, p.n, p.ver, p.un, p.why || ""]) };
  }
  root.HPAcc = { build, LGS, SF, statOf, finder, stats };
  if (typeof module !== "undefined" && typeof process !== "undefined" && require.main === module) {
    const fs = require("fs"), path = require("path"), dir = path.join(__dirname, "..", "data"), read = f => { try { return JSON.parse(fs.readFileSync(path.join(dir, f), "utf8").replace(/^\uFEFF/, "")) } catch (e) { if (e.code === "ENOENT") return null; throw new Error(f + ": " + e.message) } }, src = {};
    Object.keys(LGS).forEach(lg => { const d = path.join(dir, "track", lg); src[lg] = { tracks: fs.existsSync(d) ? fs.readdirSync(d).filter(f => /^\d{4}-\d\d-\d\d\.json$/.test(f)).sort().map(f => read("track/" + lg + "/" + f)) : [], dstats: read("dstats" + SF(lg) + ".json"), results: read("results" + SF(lg) + ".json"), part: read("participation/" + lg + ".json"), plog: read("plog" + SF(lg) + ".json") } });
    const o = build(src), was = read("accuracy.json"), core = x => JSON.stringify(Object.assign({}, x, { updated: 0 }));
    if (was && core(was) === core(o)) console.log("accuracy: nothing new"); else { fs.writeFileSync(path.join(dir, "accuracy.json"), JSON.stringify(o)); console.log("accuracy: " + o.totals.verified + " verified, " + o.totals.pending + " pending") }
    o.alerts.filter(a => a.s === "worse").forEach(a => console.log("::warning::" + LGS[a.lg] + " places are getting worse: off by a factor of " + a.now + ", was " + a.was));
  }
})(typeof window !== "undefined" ? window : globalThis);
