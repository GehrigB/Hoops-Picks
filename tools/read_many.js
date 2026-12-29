// Goes through a list of Real pages by itself, one at a time and at a person's pace, so a whole day needs one call instead of one per game.
// Run it on any realapp.com page (signed in, the tab in front), with read_day.js stored in localStorage.__rday and read_game_polls.js in localStorage.__rgame:
//   (0,eval)(localStorage.__rmany)([["day","cbb","2026-12-29"],["game","nfl","2026-12-28","XWyTmIDFPoG"]], {pick:"unread"}); "started"
// It returns at once and works on; look now and then with:  window.__many
//   {state:"run" | "finished" | "stop: <why>", done, left, at, last:[the last pages]}
// Each page is loaded in a frame that fills the tab, and the same two readers as always read it there. Read only, as they are.
//   "day"  reads the sport's day page and keeps its whole list of games. pick then adds games of that day to the list:
//          "none" (default) no games   "all" every finished game   "unread" those with no finished read in this browser   a number N: the N most viewed
//   "game" reads one game's Polls window. mid:true also opens the results of player polls posted during the game
// It stops at once when Real shows a sign-in page, a robot check or a rate limit, and after 5 failed pages in a row. A page that failed is tried once more at the end, not again.
// Results are kept in localStorage: __mday {"cbb|2026-12-29":{n,s,post,at,games:[[code,name,state]]}}   __mgame {"cbb|2026-12-29|<code>":{t,s,p,m,o,w,at,polls:[{id,t,kind,r}]}}
(async (list, opt) => {
  const o = Object.assign({ pick: 'none', mid: false, pause: 1300, load: 20000, box: 0 }, opt || {}), S = ms => new Promise(r => setTimeout(r, ms));
  const get = k => { try { return JSON.parse(localStorage[k] || '{}') } catch (e) { return {} } }, put = (k, id, v) => { const d = get(k); d[id] = v; localStorage[k] = JSON.stringify(d) };
  const slug = { nba: 'nba', nhl: 'nhl', nfl: 'nfl', cfb: 'ncaaf', cbb: 'ncaam', wcbb: 'ncaaw', fc: 'soccer' }, now = () => new Date().toISOString().slice(0, 19);
  if (window.__many && window.__many.state === 'run') return 'already running';
  const M = window.__many = { state: 'run', done: 0, left: list.length, at: '', last: [], bad: 0, t0: Date.now() }, q = list.map(x => x.slice()), again = new Set();
  const say = x => { M.last.push(x); if (M.last.length > 12) M.last.shift() };
  let f = document.getElementById('__mf'); if (f) f.remove();
  f = document.createElement('iframe'); f.id = '__mf'; f.style.cssText = 'position:fixed;left:0;top:0;width:100vw;height:100vh;z-index:99999;border:0;background:#000'; document.body.append(f);
  // always the full address: Real's pages name another site as their base
  const open = async p => { f.src = 'about:blank'; await S(150); f.src = location.origin + p; const t0 = Date.now();
    while (Date.now() - t0 < o.load) { await S(200); try { const w = f.contentWindow; if (w.location.pathname === p && w.document.readyState === 'complete' && w.document.body && w.document.body.innerText.length > 200) { await S(500); return w } } catch (e) { } } return null };
  // Real's tile "56 | WSU | 57 | Nevada | Final | 11.2k" as "WSU 56-57 Nevada", with the number of views. A school without a logo has its initials before the score, so the names are looked for behind the numbers
  const tile = t => { const a = t.split(' | '), p = [], v = (t.match(/\| ([\d.]+)(k|m)?(?: \||$)/) || []); for (let i = 0; i < a.length - 1 && p.length < 2; i++) if (/^\d+$/.test(a[i]) && !/^[\d.]+(k|m)?$/.test(a[i + 1])) p.push([a[i], a[++i]]); return { name: p.length === 2 ? p[0][1] + ' ' + p[0][0] + '-' + p[1][0] + ' ' + p[1][1] : t.slice(0, 60), views: +(v[1] || 0) * (v[2] === 'k' ? 1e3 : v[2] === 'm' ? 1e6 : 1) } };
  try {
    while (q.length) {
      if (M.halt) { M.state = 'stop: asked to'; break }
      const it = q.shift(), [kind, sport, day, code] = it, id = sport + '|' + day + (code ? '|' + code : ''); M.left = q.length; M.at = kind + ' ' + id;
      const w = await open(kind === 'day' ? '/' + slug[sport] + '/' + day : '/' + code); let r = null, why = '';
      if (!w) why = 'the page did not load';
      else try { r = await w.eval(kind === 'day' ? localStorage.__rday : localStorage.__rgame)(sport, day, kind === 'day' ? {} : { ms: 240000, mid: o.mid, skip: it[4] }) } catch (e) { why = 'the reader stopped: ' + String(e).slice(0, 120) }
      if (r && r.status === 'stop') { M.state = 'stop: ' + r.why; break }
      const good = r && (kind === 'day' ? /^(ok|not found)$/ : /^(ok|none)$/).test(r.status);
      if (kind === 'day' && good) {
        const g = (r.games || []).map(x => ({ c: x[0].slice(1), st: x[1], ...tile(x[2]) }));
        put('__mday', id, { n: g.length, s: r.status, post: !!r.statPost, verify: r.verify, at: now(), games: g.map(x => [x.c, x.name, x.st]) });
        const have = get('__mgame'), done = g.filter(x => x.st === 'done'), todo = o.pick === 'all' ? done : o.pick === 'unread' ? done.filter(x => !/^(ok|none)$/.test((have[id + '|' + x.c] || {}).s)) : +o.pick ? done.sort((a, b) => b.views - a.views).slice(0, +o.pick) : [];
        q.unshift(...todo.map(x => ['game', sport, day, x.c])); say(id + ' ' + g.length + ' games' + (r.statPost ? ', daily post' : ''));
      } else if (kind === 'game' && r) {
        const all = JSON.parse(localStorage.__gres || '{}'), rec = all[id] || { polls: [] }; delete all[id]; localStorage.__gres = JSON.stringify(all);   // the reader's own record holds every line of the window: only the results are kept
        put('__mgame', id, { t: r.game, s: r.status, seen: r.seen, p: r.player, m: r.midgame, o: r.other, w: r.why || (r.fail || []).map(x => x.t + ': ' + x.why).join('; ') || r.warn || '', v: (r.verify || []).map(x => x.t), at: now(), polls: rec.polls.map(p => ({ id: p.id, t: p.t, kind: p.kind, r: p.r })) });
        say(id + ' ' + r.status + ' p' + r.player + ' m' + r.midgame + ' read ' + rec.polls.length);
      }
      if (good) M.bad = 0; else { say(id + ' NOT READ ' + (why || r.why || r.status)); if (kind === 'game' && !r) put('__mgame', id, { t: '', s: 'failed', w: why, at: now(), polls: [] }); if (!again.has(id)) { again.add(id); q.push(it) } if (++M.bad >= 5) { M.state = 'stop: 5 pages in a row were not read'; break } }
      M.done++; M.left = q.length; await S(o.pause + Math.random() * 500);
    }
    if (M.state === 'run') M.state = 'finished';
  } catch (e) { M.state = 'stop: ' + String(e && e.stack || e).slice(0, 300) }
  M.sec = Math.round((Date.now() - M.t0) / 1000); f.remove();
})
