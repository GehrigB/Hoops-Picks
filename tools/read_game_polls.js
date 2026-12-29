// Reads the pre-game player polls of one finished game on Real: open the game's page (realapp.com/<code>, signed in), then run
//   await (<this file's function>)("cfb","2026-12-19")
// It opens the gear menu's "Polls" window, goes through the WHOLE list in overlapping steps (the page only draws a few polls at a time, and a
// player poll can sit anywhere in the list, not only at the end), and reads each player poll's "View results" list with its poll id.
// Read only: it clicks the gear, "Polls" and "View results", and closes the windows again. It never touches a poll's answer box, and it makes
// no request of its own: the poll id comes from the browser's list of what the page itself loaded.
// With {mid:true} it also reads the results of the player polls posted during the game (kind midgame). They are kept apart: never used for a player's usual place.
// If it returns more:true it ran out of time: run it again on the same page, it carries on where it was.
//
// How a poll is found (any one is enough):  results  a "View results" link      box  a "Select a player..." box      row  anything else in the list
//                                           that reads like a poll (reported to be checked by hand, never saved)
// kind: player   a pre-game player poll: read               verify   a player poll with wording not seen before: read, but not to be saved before a check
//       midgame  posted during the game (its title names a score or a period)      other  team, over/under and draft polls
// status of the game: "ok" everything read; "none" the window says there are no polls; "partial" some poll was not read (see fail);
//                     "failed" the window could not be read; "stop" signed out, a robot check or a rate limit: stop the run
// Results are kept in localStorage.__gres[<sport>|<day>|<code>]: polls {id,t,kind,r:[[place,player,votes]]}
(async (sport, day, opt) => {
  const o = Object.assign({ ms: 32000, tries: 2, passes: 2, step: .5, pause: 900, mid: false, skip: null }, opt || {}), t0 = Date.now(), late = () => Date.now() - t0 > o.ms;
  const S = ms => new Promise(r => setTimeout(r, ms)), T = d => (d.innerText || '').trim(), W = d => d.getBoundingClientRect().width > 0;
  const code = location.pathname.replace(/^\//, ''), KEY = sport + '|' + day + '|' + code;
  const load = () => { try { return JSON.parse(localStorage.__gres || '{}') } catch (e) { return {} } };
  const rec = load()[KEY] || { sport, day, code, game: document.title.replace(/ \|.*/, ''), polls: [], cards: [] };
  if (rec.status && rec.status !== 'more') { rec.cards = []; rec.listed = 0 }   // run again on purpose: go through the list afresh, but keep what was read
  const keep = () => { const d = load(); d[KEY] = rec; localStorage.__gres = JSON.stringify(d) };
  const leaves = (rx, root) => [...(root || document).querySelectorAll('div,span,a,button')].filter(d => !d.children.length && rx.test(T(d)) && W(d));
  const press = d => (d.closest('[tabindex],[role=button],button,a') || d).click();
  const scroller = d => { for (; d && d !== document.body; d = d.parentElement) if (/auto|scroll/.test(getComputedStyle(d).overflowY)) return d; return null };
  // a covered or background window draws nothing by itself after a scroll: say it happened
  const go = (d, y) => { d.scrollTop = y; d.dispatchEvent(new Event('scroll')) };
  const VR = /^(view|see|show) (the )?(poll )?results$/i, BOX = /^(select|choose|pick) (a|an|your|the) (player|scorer|name)\b.*$/i, EMPTY = /nothing to see here/i;
  const stopWhy = () => { const t = document.title + '\n' + document.body.innerText.slice(0, 1500); return /verify you are human|just a moment|captcha/i.test(t) ? 'robot check' : /too many requests/i.test(document.body.innerText) ? 'rate limit' : leaves(/^Login with Real/i).length ? 'signed out' : '' };
  // ---- the Polls window
  const box = () => { let w = leaves(/^Leaderboard$/).pop(); if (w) { while (w && w !== document.body) { const p = w.parentElement; if (!p || p === document.body) break; const has = [...p.querySelectorAll('div')].some(d => /auto|scroll/.test(getComputedStyle(d).overflowY)); w = p; if (has || EMPTY.test(T(p))) return p.getBoundingClientRect().width < innerWidth * .97 ? p : null } } return null };
  const list = w => { const a = leaves(VR, w)[0] || leaves(BOX, w)[0] || leaves(EMPTY, w)[0]; return (a && scroller(a)) || [...w.querySelectorAll('div')].find(d => /auto|scroll/.test(getComputedStyle(d).overflowY)) };
  const menuItem = () => { let p = leaves(/^Slowmode$/).pop(); while (p && !leaves(/^Polls$/, p).length) p = p.parentElement; return p ? leaves(/^Polls$/, p)[0] : null };
  // the bar at the bottom of the feed holds exactly two icons, the chat bubble and the gear, in a low box of their own. Nothing else will do: while the
  // page is still loading, the feed's own icons (comment, share) can be in that spot, and those must never be clicked
  const gear = () => { for (const s of document.querySelectorAll('svg')) { const r = s.getBoundingClientRect(); if (r.width < 14 || r.width > 40 || r.bottom < innerHeight - 90 || r.bottom > innerHeight + 2) continue;
    let b = s.parentElement; while (b && b !== document.body && b.querySelectorAll('svg').length < 2) b = b.parentElement; if (!b || b === document.body) continue;
    const q = b.getBoundingClientRect(), two = [...b.querySelectorAll('svg')], x = two.map(i => i.getBoundingClientRect()); if (two.length === 2 && !T(b) && q.height < 90 && Math.abs(x[0].top - x[1].top) < 4 && Math.abs(x[0].left - x[1].left) > 80) return x[0].left > x[1].left ? two[0] : two[1] } return null };
  const open = async () => {
    for (let k = 0; k < 3; k++) {
      if (box()) return true;
      if (!menuItem()) {
        let g = null; for (let i = 0; i < 60; i++) { g = gear(); if (g) { await S(400); if (gear() === g) break; g = null } await S(250) }
        if (!g) return false;
        const c = g.closest('[tabindex],[role=button],button') || g.parentElement; c.click ? c.click() : g.parentElement.click();
        for (let i = 0; i < 12 && !menuItem(); i++) await S(200);
      }
      const m = menuItem(); if (m) press(m);
      for (let i = 0; i < 30; i++) { const w = box(); if (w && (EMPTY.test(T(w)) || leaves(VR, w).length || leaves(BOX, w).length)) return true; await S(250) }
    }
    return !!box();
  };
  // ---- the polls on screen
  const UI = /^(closed|open|view results|see results|empty|no one)$|^(select|choose|pick) (a|an|your) (player|scorer|name)/i;
  const MID = /\bafter \d+\s*-\s*\d+|\b(after|before|during|by|in|until|end of|rest of)\b.*\b(q[1-4]|p[1-3]|[12]h|\d?ot|[1-4](st|nd|rd|th)|half|halftime|period|quarter|overtime|int(ermission)?)\b|\b(next|rest of|remaining)\b/i;
  const PLAIN = /^players? to (get|score|record|have|make|hit) (\d+\+ .+|an? (goal|assist|td|touchdown|point|rebound|three|shot|save|hit))( in (this|the) game)?$|^anytime (goal|td|touchdown)( scorer)?$/i;
  const kindOf = (t, lines, how) => {
    if (/^draft\b/i.test(t) || lines.filter(x => /^empty$/i.test(x)).length > 2) return 'other';
    const pick = how === 'box' || lines.some(x => BOX.test(x)), pct = lines.filter(x => /^\d+%/.test(x)).length, pl = /\bplayers?\b|\bscorer\b|^anytime\b|^who\b/i.test(t);
    if (!pick && (pct >= 2 || !pl)) return /^(total|pick the|spread|more |team |over|under|will )/i.test(t) || pct >= 2 ? 'other' : 'verify';
    if (MID.test(t)) return 'midgame';
    return PLAIN.test(t) ? 'player' : 'verify' };
  const cards = w => { const sc = list(w), out = new Map(); if (!sc) return out;
    const anchors = [...leaves(VR, sc).map(a => [a, 'results']), ...leaves(BOX, sc).map(a => [a, 'box'])], nv = d => leaves(VR, d).length, nb = d => leaves(BOX, d).length, boxes = [];
    anchors.forEach(([a, how]) => { let c = a; while (c.parentElement && c.parentElement !== sc && nv(c.parentElement) <= 1 && nb(c.parentElement) <= 1 && !/ask Real Bot/i.test(T(c.parentElement))) c = c.parentElement;
      if (boxes.some(b => b.c === c)) return; const L = T(c).split('\n').map(x => x.trim()).filter(Boolean), t = L.find(x => !UI.test(x)) || ''; boxes.push({ c }); if (!t) return;
      out.set(L.join('|'), { key: L.join('|'), t, how, kind: kindOf(t, L, how), closed: L.some(x => VR.test(x)), el: c }) });
    // what is left in the list and still reads like a poll: a layout the two rules above do not know
    const par = boxes.length ? boxes[0].c.parentElement : null; const P = par && boxes.every(b => b.c.parentElement === par || b.c.contains(par)) ? par : null;
    let rows = P ? [...P.children] : []; if (!boxes.length) { let c = sc; while (c.children.length === 1) c = c.children[0]; rows = [...c.children] }
    rows.forEach(r => { const x = T(r); if (!x || boxes.some(b => b.c === r || r.contains(b.c) || b.c.contains(r)) || /ask Real Bot/i.test(x) || EMPTY.test(x)) return;
      const L = x.split('\n').map(y => y.trim()).filter(Boolean); if (/\bplayer|scorer|\bpoll\b|\bvotes?\b|\bclosed\b|results|\d+\+ |\?$|\d+%/im.test(x)) out.set(L.join('|'), { key: L.join('|'), t: L[0], how: 'row', kind: L.filter(y => /^\d+%/.test(y)).length >= 2 ? 'other' : 'verify', closed: /closed/i.test(x), el: r }) });
    return out };
  // is something drawn in the middle of the window, or is it still an empty space?
  const drawn = sc => { const q = sc.getBoundingClientRect(), y = q.top + q.height / 2; return sc.scrollHeight < q.height + 5 || [...sc.querySelectorAll('div')].some(d => { if (d.children.length || !T(d)) return false; const r = d.getBoundingClientRect(); return r.bottom > y - 200 && r.top < y + 200 }) };
  const botLast = sc => { const top = d => d.getBoundingClientRect().top, b = leaves(/ask Real Bot/i, sc).map(top); return b.length > 0 && ![...leaves(VR, sc), ...leaves(BOX, sc)].some(d => top(d) > Math.max(...b)) };
  // go down the whole list, half a window at a time, until the end stays the end. The last thing in it is Real's "Ask Real Bot" card; after some games it is a card such as "Halftime: ask Real Bot", which counts only at the very bottom
  const walk = async f => { const w = box(); if (!w) return false; let sc = list(w); if (!sc) return EMPTY.test(T(w)); go(sc, 0); await S(350);
    for (let k = 0, end = 0; k < 200; k++) { if (!sc.isConnected) { sc = box() && list(box()); if (!sc) return false } for (let i = 0; i < 12 && !drawn(sc); i++) { sc.dispatchEvent(new Event('scroll')); await S(200) } if (!drawn(sc)) rec.blank = 1;
      if (/Ask Real Bot/.test(T(sc)) || (sc.scrollHeight <= sc.clientHeight + 5 && drawn(sc) && cards(box()).size)) rec.end = 1; if (await f(cards(box())) === true) return true;
      const b = sc.scrollTop, h = sc.scrollHeight; go(sc, b + Math.max(120, sc.clientHeight * o.step)); await S(280); if (sc.scrollTop <= b + 1 && sc.scrollHeight <= h) { if (++end >= 3) { if (botLast(sc)) rec.end = 1; break } await S(350) } else end = 0 }
    return true };
  // ---- one results window
  const RX = /^(\d+)\n(?:[^\n]{1,4}\n)?([^\n]+)\n([\d,]+) votes?$/;
  const resBox = () => { let p = leaves(/^Poll results$/i).pop(); while (p && p !== document.body && ![...p.querySelectorAll('div')].some(d => /auto|scroll/.test(getComputedStyle(d).overflowY))) p = p.parentElement; return p && p !== document.body ? p : null };
  const rowsIn = d => d ? [...d.querySelectorAll('div')].filter(x => x.children.length && RX.test(T(x))) : [];
  const gapOf = r => r.reduce((g, x) => g + (x[0] === 1 + r.filter(y => y[2] > x[2]).length ? 0 : 1), 0);
  const shut = async () => { for (let k = 0; k < 3 && resBox(); k++) { if (k < 2) (document.activeElement || document.body).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true })); else document.body.click(); for (let i = 0; i < 10 && resBox(); i++) await S(120) } };
  const readOne = async card => {
    const b = leaves(VR, card.el)[0]; if (!b) return { why: 'no results link' };
    performance.clearResourceTimings(); press(b);
    for (let k = 0; k < 40 && !rowsIn(resBox()).length; k++) await S(200);
    const rows = new Map(), grab = () => rowsIn(resBox()).forEach(d => { const m = T(d).match(RX), v = +m[3].replace(/,/g, ''); rows.set(m[1] + '|' + m[2] + '|' + v, [+m[1], m[2], v]) });
    grab(); const sc = rowsIn(resBox())[0] && scroller(rowsIn(resBox())[0]);
    if (sc) for (let k = 0, end = 0; k < 250; k++) { grab(); const y = sc.scrollTop; go(sc, y + Math.min(350, sc.clientHeight * .5)); await S(100); if (sc.scrollTop <= y + 1) { if (++end >= 2) break; await S(250) } else end = 0 } grab();
    // the list's height says how many rows it has: fewer read means its end or its middle was not drawn (places alone do not show a lost end)
    const one = rowsIn(resBox())[0], rh = one ? one.getBoundingClientRect().height : 0, room = sc && rh > 20 ? Math.floor((sc.scrollHeight - 90) / rh) : 0;
    const ids = [...new Set(performance.getEntriesByType('resource').map(e => (e.name.match(/\/polls\/(\d+)\/results/) || [])[1]).filter(Boolean))];
    await shut(); const r = [...rows.values()].sort((a, b) => a[0] - b[0] || b[2] - a[2]);
    return { id: ids.length === 1 ? +ids[0] : null, r, why: !r.length ? 'empty results list' : ids.length !== 1 ? (ids.length ? 'two poll ids at once' : 'no poll id') : gapOf(r) ? gapOf(r) + ' places do not add up' : r.length < room ? 'only ' + r.length + ' of about ' + room + ' rows were drawn' : '' } };
  // ---- run
  const done = status => { rec.status = status; keep(); const c = rec.cards;
    return { sport, day, code, game: rec.game, status, more: status === 'more' || undefined, why: rec.why || undefined, seen: c.length, player: c.filter(x => x.kind === 'player').length, midgame: c.filter(x => x.kind === 'midgame').length, other: c.filter(x => x.kind === 'other').length,
      polls: rec.polls.map(p => ({ id: p.id, t: p.t, kind: p.kind, n: p.r.length, v: p.r.reduce((s, x) => s + x[2], 0) })), fail: c.filter(x => x.why).map(x => ({ t: x.t, why: x.why })), verify: c.filter(x => x.kind === 'verify').map(x => ({ t: x.t, how: x.how, text: x.key.slice(0, 160) })), fallback: c.filter(x => x.how !== 'results').length, warn: [rec.end || status === 'none' || status === 'failed' ? '' : 'the end of the list was not seen', rec.blank ? 'part of the list stayed blank' : ''].filter(Boolean).join('; ') || undefined } };
  rec.why = ''; rec.end = rec.status === 'more' ? rec.end : 0; rec.blank = rec.status === 'more' ? rec.blank : 0; let w = stopWhy(); if (w) { rec.why = w; return done('stop') }
  if (!await open()) { rec.why = stopWhy() || 'the Polls window did not open'; return done(stopWhy() ? 'stop' : 'failed') }
  const note = m => m.forEach(c => { if (!rec.cards.some(x => x.key === c.key)) rec.cards.push({ key: c.key, t: c.t, how: c.how, kind: c.kind, closed: c.closed, read: rec.polls.some(p => p.key === c.key) ? 1 : 0 }) });
  const wanted = c => (o.mid ? /^(player|verify|midgame)$/ : /^(player|verify)$/).test(c.kind) && !c.read && !(o.skip && o.skip.test && o.skip.test(c.kind));
  const take = (c, got) => { c.n = (c.n || 0) + 1; c.why = got.why;
    if (!got.why) { c.read = 1; c.why = ''; const old = rec.polls.findIndex(p => p.id === got.id), P = { id: got.id, key: c.key, t: c.t, kind: c.kind, r: got.r }; if (old >= 0) rec.polls[old] = P; else rec.polls.push(P) }
    else if (got.why === 'no poll id') c.n = o.tries;   // only a fresh tab shows it again
    keep() };
  // what is on screen is read right away, so the list is not gone through again for every poll
  const visit = async m => { note(m); while (!late() && box()) { let hit = null; for (const [k, h] of cards(box())) { const c = rec.cards.find(x => x.key === k); if (c && wanted(c) && !c.n && c.closed && leaves(VR, h.el).length) { hit = [c, h]; break } } if (!hit) return; take(hit[0], await readOne(hit[1])); if (stopWhy()) return true; await S(o.pause) } return true };
  // the list is gone through until a whole pass shows nothing new
  if (!rec.listed) { for (let p = 0, n = -1; p < o.passes + 2 && (p < o.passes || rec.cards.length !== n); p++) { n = rec.cards.length; const w2 = await walk(visit); w = stopWhy(); if (w) { rec.why = w; return done('stop') } if (late()) return done('more'); if ((!w2 || !box()) && !await open()) break } rec.listed = 1; keep() }
  if (!rec.cards.length) { const e = box() && EMPTY.test(T(box())); if (!e) { rec.listed = 0; rec.why = 'the Polls window is empty but does not say so' } return done(e ? 'none' : 'failed') }
  // a poll that was caught while it was being drawn shows up a second time, without its buttons: the whole copy is the one that counts
  rec.cards = rec.cards.filter(c => !(c.how === 'row' && rec.cards.some(x => x !== c && x.how !== 'row' && x.t === c.t))); keep();
  for (const c of rec.cards) {
    if (!wanted(c)) continue;
    if (!c.closed) { c.why = c.how === 'row' ? 'layout not known: look at it by hand' : 'still open'; continue }
    while (!c.read && (c.n || 0) < o.tries) {
      if (late()) { return done('more') }
      if (!box() && !await open()) { c.why = 'the Polls window did not open again'; break }
      let got = null; await walk(async m => { note(m); const h = m.get(c.key); if (h && leaves(VR, h.el).length) { got = await readOne(h); return true } });
      if (!got) { c.n = (c.n || 0) + 1; c.why = 'not found again in the list'; keep(); continue }
      take(c, got); w = stopWhy(); if (w) { rec.why = w; return done('stop') } await S(o.pause) }
  }
  return done(rec.cards.some(x => x.why) || !rec.end || rec.blank ? 'partial' : 'ok');
})
