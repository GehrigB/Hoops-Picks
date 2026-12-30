/* Soccer: the odds the Real Sports App shows against the chance our own blend gives. The two never mix:
   a quote  comes from Real only:            {st, why, ts, src, o:{H,D,A} | {Y,N} | {O,U}}
   a chance comes from our blend only:       p, from 0 to 1
   FCX.compare is the one place where they meet; the screen, the pick log and the tests all use its numbers. */
const FCX=(()=>{
  const SIDES={win:["H","D","A"],btts:["Y","N"],tot:["O","U"]},H=36e5;
  const okP=o=>typeof o==="number"&&isFinite(o)&&Math.abs(o)>=100&&Math.abs(o)<=10000;
  const dec=o=>o>0?1+o/100:1+100/-o,impl=o=>1/dec(o),r4=x=>Math.round(x*1e4)/1e4;
  // "" when the prices of one poll can be true. All sides together are more than 100%: the rest is the bookmaker's margin
  const bad=(k,o)=>{const v=SIDES[k].map(s=>o&&o[s]);if(v.every(x=>x==null))return "no price";if(!v.every(okP))return "a side has no valid price";const s=v.reduce((a,x)=>a+impl(x),0);return s<1||s>1.3?"the prices add up to "+Math.round(100*s)+"%":""};
  // a price counts as current for 3 hours, and for 1 hour once kickoff is less than 3 hours away
  const maxAge=(start,now)=>start-now<3*H?H:3*H;
  // the newest thing Real said about this poll. An older price is never used in its place, not even when the newest answer is "no price"
  function pick(k,cands,start,now){
    const c=cands.filter(x=>x&&x.ts&&x.ts<=now+12e4&&x.ts<start).sort((a,b)=>b.ts-a.ts)[0];
    if(!c)return {st:"none",why:"Real's odds have not been read yet"};
    const w=bad(k,c.o);if(w)return {st:"none",ts:c.ts,src:c.src,why:w==="no price"?"Real shows no odds right now":"Real's odds could not be verified ("+w+")"};
    if(now>=start)return {st:"closed",ts:c.ts,src:c.src,o:c.o,why:"the match has started"};
    if(now-c.ts>maxAge(start,now))return {st:"old",ts:c.ts,src:c.src,o:c.o,why:"Real's odds were last read "+Math.floor((now-c.ts)/H)+" hours ago"};
    return {st:"ok",ts:c.ts,src:c.src,o:c.o,why:""}}
  // one selection. EV = chance x decimal odds - 1, with exactly the odds on screen
  function compare(p,o,side,k){if(!(p>0&&p<1)||bad(k,o))return null;const am=o[side],sum=SIDES[k].reduce((a,s)=>a+impl(o[s]),0),im=impl(am),fair=im/sum;
    return {am,dec:dec(am),impl:im,fair,margin:sum-1,p,edge:p-im,fairEdge:p-fair,ev:p*dec(am)-1}}
  /* the record of one pick. pub: how it stood when it was first published with current odds, never changed again. oh: every price Real showed since the pick was first seen.
     bh: every chance our blend gave. Prices and chances are kept in two lists, and new ones only go behind the old ones */
  const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
  function track(old,x,now){const oh=((old||{}).oh||[]).slice(),bh=((old||{}).bh||[]).slice();let pub=(old||{}).pub||null;const q=x.q||{},lo=oh[oh.length-1],lb=bh[bh.length-1];
    if((q.st==="ok"||(q.st==="none"&&q.ts&&lo&&lo.o))&&(!lo||q.ts>lo.t)){const o=q.st==="ok"?q.o:null;if(!lo||!same(lo.o,o))oh.push({t:q.ts,o,src:q.src})}
    if(x.own&&x.p>0&&x.p<1&&(!lb||lb.s!==x.side||Math.abs(lb.p-x.p)>.005||(lb.l==null?null:lb.l)!==(x.line==null?null:x.line)))bh.push({t:now,s:x.side,p:r4(x.p),...(x.line==null?{}:{l:x.line})});
    if(!pub&&x.ready&&x.cmp)pub={t:now,s:x.side,p:r4(x.p),am:x.cmp.am,ot:q.ts,src:q.src,im:r4(x.cmp.impl),fair:r4(x.cmp.fair),edge:r4(x.cmp.edge),ev:r4(x.cmp.p*x.cmp.dec-1)};
    return {...(pub?{pub}:{}),...(oh.length?{oh}:{}),...(bh.length?{bh}:{})}}
  // the same pick saved on two devices: the newer one counts, the earliest publication stays, and both histories are kept
  function join(l,q){const n=q.ts>l.ts?q:l;if(!["pub","oh","bh"].some(k=>l[k]||q[k]))return n;
    const line=(k,v)=>{const a=[...(l[k]||[]),...(q[k]||[])].sort((x,y)=>x.t-y.t),o=[];a.forEach(x=>{const z=o[o.length-1];if(!z||!same(v(z),v(x)))o.push(x)});return o};
    const pub=[l.pub,q.pub].filter(Boolean).sort((a,b)=>a.t-b.t)[0],oh=line("oh",x=>x.o),bh=line("bh",x=>[x.s,x.p,x.l]);
    const j={...n,...(pub?{pub}:{}),...(oh.length?{oh}:{}),...(bh.length?{bh}:{})};return same(j,l)?l:j}
  return {SIDES,okP,dec,impl,bad,maxAge,pick,compare,track,join}})();
if(typeof module!=="undefined")module.exports=FCX;
