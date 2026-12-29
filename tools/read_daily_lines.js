// Reads the lines of one sport's daily "Player stat picks" post on Real (realapp.com/<sport>/<YYYY-MM-DD>, signed in):
// the poll titles, such as "24+ points". Real usually posts them a day ahead. Read only: it clicks the post and nothing else.
// Run it on the sport's day page (Claude in Chrome javascript tool):
//   await (<this file's function>)("nba","2026-12-22")
// Returns {sport, day, post, polls:["24+ points", ...]}, {none:true} when the page loaded and that day has no post yet, or
// {unsure:true, why} when the page or the post did not load (open it again: this is not an empty day).
// odd: titles in the post that are not "N+ stat"; report them, the page cannot use them yet.
// tools/save_lines.ps1 takes {"sport|day":{post,polls}} and saves it to data/dlines_X.json.
(async (sport, day, opt) => {
  const o = Object.assign({ wait: 20000 }, opt || {});
  const S = ms => new Promise(r => setTimeout(r, ms)), T = d => (d.innerText || '').trim();
  const leaves = (rx, root) => [...(root || document).querySelectorAll('div,span,a,button')].filter(d => !d.children.length && rx.test(T(d)) && d.getBoundingClientRect().width > 0);
  const NAME = /^(player stat|daily stat|daily player|stat pick|player pick|player poll)[a-z ]*$/i;
  const findPost = () => { const l = leaves(NAME)[0]; if (!l) return null; let e = l; while (e.parentElement && T(e.parentElement).length < 45 && NAME.test(T(e.parentElement).split('\n')[0])) e = e.parentElement; return e };
  const gone = () => /page not found/i.test(document.title + document.body.innerText.slice(0, 2500));
  const listed = () => { const h = leaves(/^Posts$/)[0]; let b = h; while (b && T(b).split('\n').length < 4) b = b.parentElement; return !!b };
  let quiet = 0; for (const t0 = Date.now(); Date.now() - t0 < o.wait;) { if (findPost()) break; if (listed() && ++quiet > 10) break; await S(300) }
  const el = findPost(); if (!el) return gone() || listed() ? { sport, day, none: true } : { sport, day, unsure: true, why: 'the Posts list did not load' };
  el.scrollIntoView(); el.click();
  // the post's own text: from its heading to its comments
  const HEAD = /players? to hit|these stats/i, UI = /^(select|choose|pick) (a|your) player|^(view|see|show) results$|^closed\b|^open\b/i;
  const text = () => { const h = leaves(HEAD).pop(); if (!h) return null; let b = h; while (b.parentElement && !/\nComments(\n|$)/.test(T(b))) b = b.parentElement; const t = T(b), i = t.lastIndexOf(T(h)), j = t.indexOf('\nComments', i); return t.slice(i, j < 0 ? i + 3000 : j).split('\n').slice(1).map(x => x.trim()).filter(Boolean) };
  let n = '', same = 0; for (const t0 = Date.now(); Date.now() - t0 < o.wait;) { const k = (text() || []).filter(x => /^\d+\+ \S/.test(x)).join(); if (k && k === n) { if (++same >= 3) break } else { same = 0; n = k } await S(300) }
  const L = text() || [], polls = L.filter(x => /^\d+\+ \S/.test(x)), odd = L.filter((x, i) => !/^\d+\+ \S/.test(x) && !UI.test(x) && UI.test(L[i - 1] || '') && /^(select|choose|pick)/i.test(L[i - 1]));
  if (!polls.length && !odd.length) return { sport, day, unsure: true, why: 'no polls seen in the post', post: location.pathname };
  return { sport, day, post: location.pathname, polls, odd: odd.length ? odd : undefined };
})
