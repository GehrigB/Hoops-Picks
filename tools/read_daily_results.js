// Reads one sport's daily "Player stat picks" post on Real (realapp.com/<sport>/<YYYY-MM-DD>, signed in) and returns
// every closed poll's results list: [place, player, votes, hit 1/0]. Read only: it clicks the post and each poll's
// "View results" link, and closes the window again. Run it in the page (Claude in Chrome javascript tool):
//   await (<this file's function>)("nba","2026-12-20")
// Each poll in the summary has a gap count: players the list skipped over. It must be 0 (the reader tries again by itself).
// It also counts rows missing at the end of the list, judged by the list's height.
// {none:true}    the day page loaded, its Posts list is there and has no such post (or Real has no such page): nothing to collect.
//                A "Page Not Found" title is not enough: Real also puts it on days that do have the post (CBB Dec 27, 2026)
// {unsure:true}  the page or the post did not load as expected: this is NOT an empty day, open the page again (see why)
// A poll with odd:true has a title the page cannot use yet ("N+ stat" is what it knows): check it by hand before saving it.
// It also keeps each day in the page's localStorage.__dres so nothing is lost between pages; tools/save_daily.ps1
// takes that object ({"sport|day":{post,polls:[{t,r}]}}) and saves it to data/dstats_X.json.
(async (sport, day, opt) => {
  const o = Object.assign({ wait: 20000, tries: 3 }, opt || {});
  const S = ms => new Promise(r => setTimeout(r, ms));
  // a row reads "place / name / votes"; a player without a photo has his initials on a line of their own, and big counts have a comma ("1,011 votes")
  const RX = /^(\d+)\n(?:[^\n]{1,4}\n)?([^\n]+)\n([\d,]+) votes?$/, T = d => (d.innerText || '').trim();
  const rowsOnScreen = () => [...document.querySelectorAll('div')].filter(d => d.children.length > 0 && RX.test(T(d)));
  const readPoll = async (btn, prevFirst) => {
    performance.clearResourceTimings(); btn.click();
    for (let k = 0; k < 40; k++) { const a = rowsOnScreen(); if (a.length && a[0].innerText !== prevFirst) break; await S(200) }
    const rows = new Map();
    let sc = rowsOnScreen()[0];
    while (sc && !(sc.scrollHeight > sc.clientHeight + 20 && /auto|scroll/.test(getComputedStyle(sc).overflowY))) sc = sc.parentElement;
    const first = (rowsOnScreen()[0] || {}).innerText;
    const grab = () => rowsOnScreen().forEach(d => { const m = T(d).match(RX), v = parseInt(m[3].replace(/,/g, '')); rows.set(m[1] + '|' + m[2] + '|' + v, [+m[1], m[2], v, d.querySelector('svg') ? 1 : 0]) });
    for (let k = 0; k < 250; k++) { grab(); if (!sc) break; const b = sc.scrollTop; sc.scrollTop += Math.min(350, sc.clientHeight * .5); sc.dispatchEvent(new Event('scroll')); await S(90); if (sc.scrollTop === b) { await S(200); grab(); break } }
    // the list's height says how many rows it has: fewer read means some were not drawn, also at the end, where the places cannot show it
    const one = rowsOnScreen()[0], rh = one ? one.getBoundingClientRect().height : 0, room = sc && rh > 20 ? Math.floor((sc.scrollHeight - 90) / rh) : 0, cut = Math.max(0, room - rows.size);
    const id = (performance.getEntriesByType('resource').map(e => e.name.match(/\/polls\/(\d+)\/results/)).filter(Boolean).pop() || [])[1];
    document.body.click(); document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    for (let k = 0; k < 20; k++) { if (!rowsOnScreen().length) break; await S(150) }
    return { first, id, cut, r: [...rows.values()].sort((a, b) => a[0] - b[0]) };
  };
  // rows the list must have but we did not read: each place is 1 + the number of players above it, so a jump means someone was skipped
  const gapOf = r => { let g = 0, last = 0; r.forEach((x, i) => { if (x[0] !== last) { g += Math.max(0, x[0] - 1 - i - g); last = x[0] } }); return g };
  // ---- the post, whatever its exact name and with or without a comment count behind it
  const leaves = (rx, root) => [...(root || document).querySelectorAll('div,span,a,button')].filter(d => !d.children.length && rx.test(T(d)) && d.getBoundingClientRect().width > 0);
  const NAME = /^(player stat|daily stat|daily player|stat pick|player pick|player poll)[a-z ]*$/i;
  const findPost = () => { const l = leaves(NAME)[0]; if (!l) return null; let e = l; while (e.parentElement && T(e.parentElement).length < 45 && NAME.test(T(e.parentElement).split('\n')[0])) e = e.parentElement; return e };
  const gone = () => /page not found/i.test(document.title + document.body.innerText.slice(0, 2500));
  const listed = () => { const h = leaves(/^Posts$/)[0]; let b = h; while (b && T(b).split('\n').length < 4) b = b.parentElement; return !!b };
  let quiet = 0; for (const t0 = Date.now(); Date.now() - t0 < o.wait;) { if (findPost()) break; if (listed() && ++quiet > 10) break; await S(300) }
  const el = findPost(); if (!el) return gone() || listed() ? { sport, day, none: true } : { sport, day, unsure: true, why: 'the Posts list did not load' };
  const from = location.pathname; el.scrollIntoView(); el.click();
  // ---- its polls: each one is the box around a "View results" link and / or a "Select a player..." box
  const VR = /^(view|see|show) results$/i, BOX = /^(select|choose|pick) (a|your) player/i, HEAD = /players? to hit|these stats/i, STAT = /^\d+\+ \S/;
  const polls = () => {
    const root = (() => { let r = leaves(HEAD).pop(); while (r && r !== document.body && !leaves(VR, r).length && !leaves(BOX, r).length) r = r.parentElement; return r })(); if (!root) return [];
    // every poll of the post hangs under the same box: go up while that brings in more polls and nothing else (the comments)
    let R = root; while (R.parentElement && R.parentElement !== document.body && !/(^|\n)Comments(\n|$)/.test(T(R.parentElement)) && T(R.parentElement).length < 4000 && leaves(VR, R.parentElement).length + leaves(BOX, R.parentElement).length <= 40) R = R.parentElement;
    const out = [], nv = d => leaves(VR, d).length, nb = d => leaves(BOX, d).length;
    [...leaves(VR, R), ...leaves(BOX, R)].forEach(a => { let c = a; while (c !== R && c.parentElement !== R && nv(c.parentElement) <= 1 && nb(c.parentElement) <= 1 && !HEAD.test(T(c.parentElement))) c = c.parentElement;
      if (out.some(p => p.c === c || p.c.contains(c) || c.contains(p.c))) return; const L = T(c).split('\n').map(x => x.trim()).filter(x => x && !VR.test(x) && !BOX.test(x) && !/^(closed|open)\b/i.test(x));
      const t = L.find(x => STAT.test(x)) || L[L.length - 1]; if (t) out.push({ c, t, odd: !STAT.test(t), btn: leaves(VR, c)[0] }) });
    return out.sort((a, b) => a.c.getBoundingClientRect().top - b.c.getBoundingClientRect().top) };
  let n = -1, same = 0; for (const t0 = Date.now(); Date.now() - t0 < o.wait;) { const k = polls().length; if (k && k === n) { if (++same >= 3) break } else { same = 0; n = k } await S(300) }
  const L = polls(); if (!L.length) return { sport, day, unsure: true, why: location.pathname === from ? 'the post did not open' : 'no polls seen in the post', post: location.pathname };
  const out = []; let prev = null; const ids = new Set();
  for (let idx = 0; idx < L.length; idx++) {
    const now = () => polls()[idx], q = { t: L[idx].t }; if (L[idx].odd) q.odd = true;
    if (!now() || !now().btn) { out.push({ ...q, open: true }); continue }
    let p; for (let k = 0; k < o.tries; k++) { if (k) await S(500 * k); if (!now() || !now().btn) continue; p = await readPoll(now().btn, prev); if (p.r.length && p.first !== prev && !gapOf(p.r) && !p.cut && !(p.id && ids.has(p.id))) break }
    if (!p) { out.push({ ...q, open: true }); continue }
    if (p.id) { q.id = +p.id; ids.add(p.id) } if (p.cut) q.cut = p.cut; prev = p.first; out.push({ ...q, r: p.r });
  }
  const rec = { sport, day, post: location.pathname, polls: out };
  const db = JSON.parse(localStorage.__dres || '{}'); db[sport + '|' + day] = rec; localStorage.__dres = JSON.stringify(db);
  return { sport, day, post: location.pathname, polls: out.map(p => ({ t: p.t, id: p.id, odd: p.odd, open: p.open, n: p.r ? p.r.length : 0, v: p.r ? p.r.reduce((s, x) => s + x[2], 0) : 0, h: p.r ? p.r.filter(x => x[3]).length : 0, gap: p.r ? gapOf(p.r) + (p.cut || 0) : 0 })) };
})
