// Reads one sport's daily "Player stat picks" post on Real (realapp.com/<sport>/<YYYY-MM-DD>, signed in) and returns
// every closed poll's results list: [place, player, votes, hit 1/0]. Read only: it clicks the post and each poll's
// "View results" link, and closes the window again. Run it in the page (Claude in Chrome javascript tool):
//   await (<this file's function>)("nba","2026-12-20")
// Each poll in the summary has a gap count: players the list skipped over. It must be 0 (the reader tries once more by itself).
// It also keeps each day in the page's localStorage.__dres so nothing is lost between pages; tools/save_daily.ps1
// takes that object ({"sport|day":{post,polls:[{t,r}]}}) and saves it to data/dstats_X.json.
(async (sport, day) => {
  const S = ms => new Promise(r => setTimeout(r, ms));
  // a row reads "place / name / votes"; a player without a photo has his initials on a line of their own, and big counts have a comma ("1,011 votes")
  const RX = /^(\d+)\n(?:[^\n]{1,4}\n)?([^\n]+)\n([\d,]+) votes?$/, T = d => (d.innerText || '').trim();
  const rowsOnScreen = () => [...document.querySelectorAll('div')].filter(d => d.children.length > 0 && RX.test(T(d)));
  const readPoll = async (btn, prevFirst) => {
    btn.click();
    for (let k = 0; k < 40; k++) { const a = rowsOnScreen(); if (a.length && a[0].innerText !== prevFirst) break; await S(200) }
    const rows = new Map();
    let sc = rowsOnScreen()[0];
    while (sc && !(sc.scrollHeight > sc.clientHeight + 20 && /auto|scroll/.test(getComputedStyle(sc).overflowY))) sc = sc.parentElement;
    const first = (rowsOnScreen()[0] || {}).innerText;
    const grab = () => rowsOnScreen().forEach(d => { const m = T(d).match(RX), v = parseInt(m[3].replace(/,/g, '')); rows.set(m[1] + '|' + m[2] + '|' + v, [+m[1], m[2], v, d.querySelector('svg') ? 1 : 0]) });
    for (let k = 0; k < 250; k++) { grab(); if (!sc) break; const b = sc.scrollTop; sc.scrollTop += 350; await S(90); if (sc.scrollTop === b) { await S(200); grab(); break } }
    document.body.click(); document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    for (let k = 0; k < 20; k++) { if (!rowsOnScreen().length) break; await S(150) }
    return { first, r: [...rows.values()].sort((a, b) => a[0] - b[0]) };
  };
  // rows the list must have but we did not read: each place is 1 + the number of players above it, so a jump means someone was skipped
  const gapOf = r => { let g = 0, last = 0; r.forEach((x, i) => { if (x[0] !== last) { g += Math.max(0, x[0] - 1 - i - g); last = x[0] } }); return g };
  const findPost = () => [...document.querySelectorAll('div')].find(d => /^Player stat picks\s*\n?\s*\d/.test((d.innerText || '').trim()) && d.innerText.length < 40);
  for (let i = 0; i < 30; i++) { if (findPost()) break; await S(300) }
  const el = findPost(); if (!el) return { sport, day, none: true };
  el.scrollIntoView(); el.click();
  for (let i = 0; i < 25; i++) { if (/Players to hit/.test(document.body.innerText)) break; await S(300) }
  await S(700);
  const t = document.body.innerText, i0 = t.indexOf('Players to hit');
  const titles = [...t.slice(i0, i0 + 700).matchAll(/\n(\d+\+ [^\n]+)\n/g)].map(m => m[1]);
  // the page has other hidden "View results" links: the poll ones are the last visible ones
  const buttons = () => [...document.querySelectorAll('div')].filter(d => d.innerText === 'View results' && ![...d.querySelectorAll('div')].some(c => c.innerText === 'View results') && d.getBoundingClientRect().width > 0).slice(-titles.length);
  const out = []; let prev = null;
  for (let idx = 0; idx < titles.length; idx++) {
    const b = buttons(); if (b.length < titles.length) { out.push({ t: titles[idx], open: true }); continue }
    let p = await readPoll(b[idx], prev);
    if (!p.r.length || p.first === prev || gapOf(p.r)) { await S(500); p = await readPoll(buttons()[idx], prev) }
    prev = p.first; out.push({ t: titles[idx], r: p.r });
  }
  const rec = { sport, day, post: location.pathname, polls: out };
  const db = JSON.parse(localStorage.__dres || '{}'); db[sport + '|' + day] = rec; localStorage.__dres = JSON.stringify(db);
  return { sport, day, post: location.pathname, polls: out.map(p => ({ t: p.t, n: p.r ? p.r.length : 0, v: p.r ? p.r.reduce((s, x) => s + x[2], 0) : 0, h: p.r ? p.r.filter(x => x[3]).length : 0, gap: p.r ? gapOf(p.r) : 0 })) };
})
