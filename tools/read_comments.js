// Reads the comments under one of Real's daily "Player stat picks" posts (signed in), to see which players people are giving away.
// Read only: it only scrolls the comments and clicks nothing. It never votes, comments or reacts, and it does not return who wrote a comment.
// Run it on the post's own page, https://www.realapp.com/<post id> (Claude in Chrome javascript tool):
//   await (<this file's function>)("nba","2026-12-29")
// Returns {sport, day, post, total, read, c:[...]}, {closed:true} once every poll is closed, or {fail:"why"}. total is Real's own count and includes the replies, which are not
// read (they are chatter). Each part of c is up to 900 characters: comments joined by " || ", each one "line / line / line~upvotes".
// tools/save_comments.ps1 takes {"sport|day":{total,read,c}} and saves it to data/leaks_X.json.
(async (sport, day) => {
  const S = ms => new Promise(r => setTimeout(r, ms));
  const leaves = () => [...document.querySelectorAll('div,span')].filter(e => !e.children.length);
  const txt = e => (e.textContent || '').trim();
  const head = () => leaves().find(e => txt(e) === 'Comments');
  const post = location.pathname;
  for (let i = 0; i < 40 && !(head() && /Players to hit/.test(document.body.innerText)); i++) await S(300);
  const h = head(); if (!h || !/Players to hit/.test(document.body.innerText)) return { sport, day, post, fail: 'the post did not open' };
  if (!/Closes in/.test(document.body.innerText) && /\bClosed\b/.test(document.body.innerText)) return { sport, day, post, closed: true };
  for (let i = 0; i < 25 && !leaves().some(e => txt(e) === 'reply'); i++) await S(300);
  const total = +((h.parentElement.innerText || '').replace(/,/g, '').match(/\d+/) || [0])[0];
  if (!total) return { sport, day, post, total: 0, read: 0, c: [] };
  let box = h; while (box && !(box.scrollHeight > box.clientHeight + 20 && /auto|scroll/.test(getComputedStyle(box).overflowY))) box = box.parentElement;
  box = box || document.body;
  const seen = new Map();
  const grab = () => leaves().filter(e => txt(e) === 'reply' && box.contains(e)).forEach(e => {
    const foot = e.parentElement && e.parentElement.parentElement, b = foot && foot.parentElement; if (!b) return;
    const kids = [...b.children], at = kids.indexOf(foot); if (at < 1) return;
    const lines = kids.slice(1, at).flatMap(k => (k.innerText || '').split('\n')).map(s => s.replace(/~|\|\|/g, ' ').replace(/\s+/g, ' ').trim()).filter(s => s && !/^(#[\d.,]+k?|\+\d+)$/i.test(s));
    const up = ((foot.innerText || '').split('\n').map(s => s.trim()).pop() || '').match(/^\d+$/), key = (kids[0].innerText || '') + '|' + lines.join('/');
    seen.set(key, lines.join(' / ').slice(0, 200) + '~' + (up ? up[0] : 0));
  });
  let still = 0;
  for (let i = 0; i < 70 && still < 4; i++) {
    const n = seen.size, y = box.scrollTop; grab();
    box.scrollTop = y + box.clientHeight * .7; await S(700); grab();
    still = seen.size > n || box.scrollTop > y + 5 ? 0 : still + 1;
  }
  const c = []; [...seen.values()].filter(x => /[A-Za-z]{2}.*~/.test(x)).slice(0, 150).forEach(x => { const l = c.length - 1; if (l >= 0 && c[l].length + x.length < 896) c[l] += ' || ' + x; else c.push(x) });
  return { sport, day, post, total, read: seen.size, c };
})
