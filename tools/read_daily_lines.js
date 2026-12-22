// Reads the lines of one sport's daily "Player stat picks" post on Real (realapp.com/<sport>/<YYYY-MM-DD>, signed in):
// the poll titles, such as "24+ points". Real usually posts them a day ahead. Read only: it clicks the post and nothing else.
// Run it on the sport's day page (Claude in Chrome javascript tool):
//   await (<this file's function>)("nba","2026-12-22")
// Returns {sport, day, post, polls:["24+ points", ...]} or {sport, day, none:true} when that day has no post yet.
// tools/save_lines.ps1 takes {"sport|day":{post,polls}} and saves it to data/dlines_X.json.
(async (sport, day) => {
  const S = ms => new Promise(r => setTimeout(r, ms));
  const findPost = () => [...document.querySelectorAll('div')].find(d => /^Player stat picks\s*\n?\s*\d/.test((d.innerText || '').trim()) && d.innerText.length < 40);
  for (let i = 0; i < 30; i++) { if (findPost()) break; await S(300) }
  const el = findPost(); if (!el) return { sport, day, none: true };
  el.scrollIntoView(); el.click();
  for (let i = 0; i < 25; i++) { if (/Players to hit/.test(document.body.innerText)) break; await S(300) }
  await S(700);
  const t = document.body.innerText, i0 = t.indexOf('Players to hit');
  if (i0 < 0) return { sport, day, none: true, post: location.pathname };
  const polls = [...t.slice(i0, i0 + 700).matchAll(/\n(\d+\+ [^\n]+)\n/g)].map(m => m[1]);
  return { sport, day, post: location.pathname, polls };
})
