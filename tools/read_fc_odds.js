// Reads the odds Real shows on one soccer match page before kickoff (realapp.com/<code>, signed in, "Feed" tab). Read only: it clicks nothing and asks Real for nothing;
// it takes what is on the screen, and the match id, the poll ids and the time from the browser's own list of what the page loaded.
//   await (<this file's function>)()     then save the answers with tools/save_fc_odds.ps1
// { gid, away, home, t: when Real sent the prices (seconds since 1970), polls: [ids on the page], win: {H,D,A}, btts: {Y,N}, tot: {L} }. A poll that is not up, or shows no price, is null.
// Open the page fresh for every read: Real does not reload the prices of a page that is already open.
(async (opt) => {
  const o = Object.assign({ wait: 15000 }, opt || {}), S = ms => new Promise(r => setTimeout(r, ms)), T = d => (d.innerText || '').trim();
  const leaf = rx => [...document.querySelectorAll('div,span')].filter(d => !d.children.length && rx.test(T(d)) && d.getBoundingClientRect().width > 0);
  const stop = () => /verify you are human|just a moment|captcha/i.test(document.title + document.body.innerText.slice(0, 1500)) ? 'robot check' : /too many requests/i.test(document.body.innerText) ? 'rate limit' : leaf(/^Login with Real/i).length ? 'signed out' : '';
  const price = s => { const m = String(s || '').replace(/[\u2212\u2013]/g, '-').match(/^([+-]\d{3,5})$/); return m ? +m[1] : null };
  // the lines of one poll: from its question to "Closes in ..."
  const poll = rx => { const h = leaf(rx)[0]; if (!h) return null; let c = h; while (c && c !== document.body && !/\n(Closes|Closed)\b/.test(T(c))) c = c.parentElement; if (!c || c === document.body) return null;
    const L = T(c).split('\n').map(x => x.trim()).filter(Boolean), i = L.findIndex(x => rx.test(x)), e = L.findIndex((x, n) => n > i && /^(Closes|Closed)\b/.test(x)); return { q: L[i], open: /^Closes/.test(L[e]), L: L.slice(i + 1, e) } };
  const W = /^Pick the winner$/, B = /^Will both teams score\?$/, G = /^Total goals (\d+(?:\.\d+)?)$/;
  let key = '', same = 0; for (const t0 = Date.now(); Date.now() - t0 < o.wait;) { const w = stop(); if (w) return { status: 'stop', why: w }; const k = JSON.stringify([poll(W), poll(B), poll(G)]); if (k === key && poll(W)) { if (++same >= 3) break } else { same = 0; key = k } await S(400) }
  const res = performance.getEntriesByType('resource'), ids = [...new Set(res.map(e => (e.name.match(/\/games\/(\d+)\/sport\/soccer\/feed/) || [])[1]).filter(Boolean))], P = res.map(e => [(e.name.match(/\/polls\/(\d+)(?:\?|$)/) || [])[1], e.responseEnd || e.startTime]).filter(x => x[0]);
  const m = document.body.innerText.match(/(?:^|\n)([A-Z0-9]{2,5}) @ ([A-Z0-9]{2,5})(?:\n|$)/); if (ids.length !== 1 || !m || !P.length) return { status: 'unsure', why: ids.length !== 1 ? ids.length + ' match ids on the page: open it in a fresh tab' : !m ? 'teams not found' : 'no polls loaded' };
  const out = { status: 'ok', gid: ids[0], away: m[1], home: m[2], t: Math.floor((performance.timeOrigin + Math.min(...P.map(x => x[1]))) / 1000), polls: [...new Set(P.map(x => +x[0]))], win: null, btts: null, tot: null };
  const w = poll(W); if (w && w.open) { const at = n => { const i = w.L.findIndex(x => x.toUpperCase() === n.toUpperCase()); return i < 0 ? null : price(w.L[i + 1]) }; out.win = { H: at(out.home), D: at('Draw'), A: at(out.away) } }
  const b = poll(B); if (b && b.open) { const s = b.L.join(' '), at = n => price((s.match(new RegExp('\\b' + n + '\\s+([+\\-\\u2212]\\d{3,5})')) || [])[1]); out.btts = { Y: at('Yes'), N: at('No') } }
  const g = poll(G); if (g && g.open) out.tot = { L: +g.q.match(G)[1], priced: g.L.some(x => /[+\-\u2212]\d{3,}/.test(x)) };
  return out })
