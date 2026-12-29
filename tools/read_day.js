// Lists everything on one sport's day page on Real (realapp.com/<sport>/<YYYY-MM-DD>, signed in): every game with its address and state,
// and every post, so the results task knows what there is to collect before it starts. Read only: it clicks the "All" filter and
// "Show all N games", nothing else. Run it on the day page (Claude in Chrome javascript tool):
//   await (<this file's function>)("cfb","2026-12-19")
// status: "ok"          the page loaded; games and posts are complete
//         "not found"   Real says "Page Not Found" and shows no posts and no games, even after the full wait: nothing to collect.
//                       The title alone proves nothing: Real also puts it on days that do have games and polls (CBB Dec 27, 2026)
//         "unsure"      the page did not load as expected: do NOT take the day as empty, open it again
//         "stop"        signed out, a robot check or a rate limit: stop the run
// statPost: true when the day has a "Player stat picks" post. verify: posts with an unknown name that could hold player polls.
// A game's state is "done", "live", "pre" or "?" (look at it by hand).
(async (sport, day, opt) => {
  const o = Object.assign({ wait: 15000, settle: 3 }, opt || {});
  const S = ms => new Promise(r => setTimeout(r, ms)), T = d => (d.innerText || '').trim();
  const leaves = rx => [...document.querySelectorAll('div,span,a,button')].filter(d => !d.children.length && rx.test(T(d)) && d.getBoundingClientRect().width > 0);
  const stopWhy = () => { const t = document.title + '\n' + document.body.innerText.slice(0, 3000); return /verify you are human|just a moment|captcha/i.test(t) ? 'robot check' : /too many requests|\b429\b.*error|error.*\b429\b/i.test(t) ? 'rate limit' : leaves(/^Login with Real/i).length ? 'signed out' : '' };
  const DONE = /\b(final|ft|aet|full.?time|pens?|postponed|ppd|cancel+ed|abandoned|forfeit)\b/i, LIVE = /\b(q[1-4]|p[1-3]|ot|[1-4](st|nd|rd|th)|half|ht|int)\b|\d'/i, PRE = /\b\d{1,2}(:\d\d)?\s*(am|pm)\b/i;
  // a game's address is one short code; its tile holds two teams and a status, which plays and posts do not
  const games = () => { const m = new Map();
    document.querySelectorAll('a[href]').forEach(a => { const p = new URL(a.href, location.href).pathname, t = T(a).replace(/\s*\n\s*/g, ' | '); if (!/^\/[A-Za-z0-9]{8,16}$/.test(p) || !t || t.length > 160 || /^([A-Z]{1,5} \| )?\d+\s*-\s*\d+ \||^[A-Z]\.[^|]*\||·/.test(t)) return;   // plays start with "24-17", players with "J. Name"
      const st = DONE.test(t) ? 'done' : PRE.test(t) ? 'pre' : LIVE.test(t) ? 'live' : '?'; if (st === '?' && t.split(' | ').length < 4) return; if (st === '?' && /\| (goals?|ast|sot|xG|pts|reb|yds?|td|sv|hits?|sog)\b/i.test(t)) return;   // a player with his statistics
      if (!m.has(p)) m.set(p, { p, t, st }) });
    return [...m.values()] };
  const posts = () => { const h = leaves(/^Posts$/)[0]; if (!h) return null; let b = h; while (b && T(b).split('\n').length < 3) b = b.parentElement;
    if (!b) return null; const L = T(b).split('\n').map(x => x.trim()), i = L.indexOf('Posts'), out = []; for (const x of L.slice(i + 1)) { if (/^(Top plays|View more|Power ranking|Top [A-Z]|Games)/.test(x)) break; if (!/^[\d.,]+k?$|^\d+[smhdwy]$|^now$/i.test(x) && x) out.push(x) } return out };
  const gone = () => /page not found/i.test(document.title + document.body.innerText.slice(0, 2500));
  let key = '', same = 0, clicked = [];
  for (const t0 = Date.now(); Date.now() - t0 < o.wait;) {

    const w = stopWhy(); if (w) return { sport, day, status: 'stop', why: w };
    // the filter row of the college pages opens on ranked teams only
    const all = leaves(/^All$/).find(d => { let p = d; for (let i = 0; i < 6 && p; i++) { p = p.parentElement; if (p && /\b(T25|P6|SEC)\b/.test(T(p)) && T(p).length < 200) return true } return false });
    if (all && !clicked.includes('All')) { all.click(); clicked.push('All'); await S(1200) }
    const more = leaves(/^(show|view|see) (all|more)\b.*\bgames?\b/i)[0];
    if (more && clicked.length < 6) { clicked.push(T(more)); more.click(); await S(1200) }
    const k = games().length + '|' + (posts() || []).length; if (k === key && k !== '0|0') same++; else { same = 0; key = k }
    if (same >= (posts() ? o.settle : o.settle * 4)) break; await S(500);   // women's college days have games but no posts at all: wait longer before believing it
  }
  if (!games().length && !posts() && gone()) return { sport, day, status: 'not found' };
  const g = games(), ps = posts(), KNOWN = /^(daily draft|weekly draft|daily streak|dog of the day|pool of the day|game of the day|cfp bracket|bracket|player stat picks)\b/i, STAT = /^player stat|^daily stat|stat picks/i;
  const want = clicked.map(x => +(x.match(/\d+/) || [0])[0]).reduce((a, b) => Math.max(a, b), 0);
  const noGames = /no games|nothing to see here/i.test(document.body.innerText.slice(0, 4000));
  const ok = (g.length || noGames || gone()) && (ps || g.length) && g.length >= want;
  return { sport, day, status: ok ? 'ok' : 'unsure', why: ok ? (ps ? '' : 'no Posts list (usual for WCBB)') : !ps ? 'no games and no Posts list on the page' : g.length < want ? g.length + ' of ' + want + ' games shown' : 'no games on the page', n: g.length, notDone: g.filter(x => x.st !== 'done').length, clicked,
    statPost: !!(ps || []).find(x => STAT.test(x)), posts: ps, verify: (ps || []).filter(x => !KNOWN.test(x) && !STAT.test(x)), games: g.map(x => [x.p, x.st, x.t.slice(0, 70)]) };
})
