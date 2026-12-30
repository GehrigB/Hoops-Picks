/* Data providers of the consensus lab, one adapter each. To add one: write an object like these and list it in ALL.
   io.fetch(url) gives {status, text, modified, headers}; it retries and waits by itself (run.js). */
(function (root) {
  "use strict";
  const LAB = root.LAB || require("./engine.js");
  const DIVS = { E0: "Premier League", E1: "Championship", E2: "League One", E3: "League Two", EC: "National League", SC0: "Scottish Premiership", SC1: "Scottish Championship", SC2: "Scottish League One", SC3: "Scottish League Two", D1: "Bundesliga", D2: "2. Bundesliga", I1: "Serie A", I2: "Serie B", SP1: "La Liga", SP2: "Segunda División", F1: "Ligue 1", F2: "Ligue 2", N1: "Eredivisie", B1: "Belgian Pro League", P1: "Primeira Liga", T1: "Süper Lig", G1: "Greek Super League" };
  const lastSunday = (y, m) => { const d = new Date(Date.UTC(y, m + 1, 0)); d.setUTCDate(d.getUTCDate() - d.getUTCDay()); return d.getTime() + 36e5 };
  // the archive writes kickoffs in British time
  function ukToUtc(date, time) { if (!/^\d\d?:\d\d$/.test(time || "")) return null; const t = Date.parse(`${date}T${time.padStart(5, "0")}:00Z`), y = +date.slice(0, 4), s = t - 36e5; return new Date(s >= lastSunday(y, 2) && s < lastSunday(y, 9) ? s : t).toISOString() }
  const seasonOf = now => { const d = new Date(now), y = d.getUTCFullYear() - (d.getUTCMonth() < 6 ? 1 : 0); return String(y % 100).padStart(2, "0") + String((y + 1) % 100).padStart(2, "0") };
  const seasonsTo = s => { const o = []; for (let y = 19; ; y++) { const k = String(y).padStart(2, "0") + String(y + 1).padStart(2, "0"); o.push(k); if (k === s || y > 60) return o } };

  const footballData = {
    id: "football-data", name: "football-data.co.uk", sports: "Soccer, 22 leagues", key: null, divs: DIVS,
    // finished seasons come from the cache; only this season is asked for again
    async history(io, man, log) {
      const cur = seasonOf(io.now), jobs = [], M = []; let miss = 0; for (const s of seasonsTo(cur)) for (const d in DIVS) jobs.push([s, d]);
      for (const [s, d] of jobs) {
        const f = `${s}-${d}.csv`, old = man.files[f]; let t = s === cur ? null : await io.cacheRead(f);
        if (t && old && LAB.hash(t.replace(/^\uFEFF/, "")) !== old.hash) t = null;
        if (!t) { const r = await io.fetch(`https://www.football-data.co.uk/mmz4281/${s}/${d}.csv`); if (r.status !== 200 || !/^\W*Div,/.test(r.text)) { log("missing", `${f} (${r.status})`); miss++; const c = await io.cacheRead(f); if (!c) continue; t = c } else { t = r.text; await io.cacheWrite(f, t) } }
        t = t.replace(/^\uFEFF/, ""); const h = LAB.hash(t), rows = LAB.parseCsv(t).map(r => LAB.toMatch(r, s)).filter(Boolean); if (old && old.hash !== h && s !== cur) log("source changed", `${f}: a finished season was edited by the provider`); if (!old || old.hash !== h) man.files[f] = { hash: h, rows: rows.length, at: new Date(io.now).toISOString() }; M.push(...rows);
      }
      if (miss > jobs.length * .2) throw new Error(`${miss} of ${jobs.length} files could not be read`); return M;
    },
    async upcoming(io) {
      const r = await io.fetch("https://www.football-data.co.uk/fixtures.csv"); if (r.status !== 200 || !/^\W*Div,/.test(r.text)) throw new Error("upcoming matches could not be read (" + r.status + ")");
      return { modified: r.modified || null, matches: LAB.parseCsv(r.text).map(x => LAB.toMatch(x, seasonOf(io.now))).filter(m => m && DIVS[m.div]).map(m => Object.assign(m, { hg: null, ag: null, ko: ukToUtc(m.date, m.time) })) };
    }
  };

  /* The Odds API: many US books. Off until the key is saved as the GitHub secret ODDS_API_KEY. A run costs 3 credits a sport; it stops while RESERVE credits are left */
  const oddsApi = {
    id: "odds-api", name: "The Odds API", key: "ODDS_API_KEY", RESERVE: 100, sports: "NBA, NFL, NHL, college",
    list: ["basketball_nba", "americanfootball_nfl", "icehockey_nhl", "basketball_ncaab", "americanfootball_ncaaf"],
    async snapshots(io, key, log) {
      const out = []; for (const s of this.list) {
        const r = await io.fetch(`https://api.the-odds-api.com/v4/sports/${s}/odds?regions=us&markets=h2h,spreads,totals&oddsFormat=decimal&apiKey=${encodeURIComponent(key)}`, true);
        if (r.status !== 200) { log("odds-api", `${s}: refused (${r.status})`); if (r.status === 401 || r.status === 429) break; continue }
        out.push(...this.parse(JSON.parse(r.text), s, io.now)); const left = parseFloat(r.headers && r.headers["x-requests-remaining"]); if (left < this.RESERVE) { log("odds-api", `stopped with ${left} credits left`); break } }
      return out },
    // one line per game: every book's prices and lines, with the time the book last changed them. Started games are left out
    parse(j, sport, now) { return j.filter(e => Date.parse(e.commence_time) > now).map(e => ({ t: new Date(now).toISOString(), src: "odds-api", sport, id: e.id, ko: e.commence_time, home: e.home_team, away: e.away_team, q: (e.bookmakers || []).flatMap(b => (b.markets || []).map(m => [b.key, m.key, m.last_update || b.last_update, m.outcomes.map(o => [o.name === e.home_team ? "H" : o.name === e.away_team ? "A" : o.name[0], o.price, o.point ?? null])])) })) },
    // the consensus line of one market: spreads from the home team's side, totals from the over's
    lines(ev, mk) { const side = mk === "totals" ? "O" : "H"; return LAB.lineConsensus(ev.q.filter(x => x[1] === mk).map(x => { const o = x[3].find(y => y[0] === side); return { book: x[0], line: o ? o[2] : NaN, age: (Date.parse(ev.t) - Date.parse(x[2])) / 6e4 } })) }
  };
  root.SOURCES = { ALL: [footballData, oddsApi], footballData, oddsApi, DIVS, ukToUtc, seasonOf, seasonsTo };
  if (typeof module !== "undefined") module.exports = root.SOURCES;
})(typeof globalThis !== "undefined" ? globalThis : this);
