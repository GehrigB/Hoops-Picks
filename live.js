/* Live polls: chances for the polls Real posts during a game, worked out from ESPN's live score, clock and box score and from DraftKings' live line
   (also in ESPN's feed). Real's own live polls need a login and may not be read by a program, so the poll's stat and number are typed in by hand. */
const LVPATH={n:"basketball/nba",h:"hockey/nhl",l:"football/nfl",c:"football/college-football",m:"basketball/mens-college-basketball",w:"basketball/womens-college-basketball"}[LG]||null;
// q: minutes in a period, n: periods. S, T: spread of the final margin and total around what was expected at the start; c, d: what is left of each at the very end (overtime, fouling)
const LVG={n:{q:12,n:4,ot:5,S:15,T:16.5,c:2,d:5},m:{q:20,n:2,ot:5,S:11.5,T:16.5,c:2,d:5},w:{q:10,n:4,ot:5,S:13,T:15,c:2,d:4},l:{q:15,n:4,ot:10,S:12.5,T:12.8,c:2.5,d:4.5},c:{q:15,n:4,ot:0,S:14,T:14.7,c:2.5,d:3},h:{q:20,n:3,ot:5,S:2.4,T:2.4,c:.1,d:.1}}[LG]||null;
const LVBB=LG==="n"||LG==="m"||LG==="w";
// B: minutes his usual rate counts against today's (basketball);
// G: how many games his usual numbers count against today's (hockey, football); a, b: spread (variance = a x mean + b x mean squared)
const LVS=LVBB?{"Points":{B:40,a:1.4,b:.06,v:[.06,.58,.36],r:.42},"Rebounds":{B:60,a:1.3,b:.17,r:.17},"Assists":{B:140,a:1.1,b:.06,r:.09},"3-pointers made":{B:200,a:1.15,b:.28,r:.05},"Made field goals":{B:125,a:1.45,b:.09,r:.16}}
  :LG==="h"?{"Shots on goal":{G:20,a:1.05,b:.12},"Points":{G:11,a:1,b:0},"Goals":{G:18,a:1,b:0},"Assists":{G:35,a:1.05,b:0},"Hits":{G:4.25,a:1,b:.22},"Saves":{G:.6,a:1.03,b:.11}}
  :{"Rush+Rec yards":{G:8,a:LG==="l"?20:26,b:.32},"Receptions":{G:8.5,a:1.3,b:.05},"Anytime TD":{G:18,a:1,b:.6}};
/* Tuned on older finished games replayed play by play and compared with later ones: 142 NBA (Dec 2 to 24, 2026), 156 NHL (Dec 2 to 22) and 127 NFL games
   (Oct 22 to Dec 21). Chances given and what happened were mostly within 3 points; NFL yards run a few points low. College players use the NBA and NFL settings and
   were not checked. The spreads of the final margin and total come from 142 NBA, 170 college, 146 NFL, 180 college football and 149 NHL games (women's is a guess).
   Player against player: 1,960 NBA pairs at halftime of 140 games; the side given 65% won 65%, 85% won 87%. */
let LVMSG="",LVE=[],LVID=null,LVD=null,LVTS=0,LVBUSY=false,LVERR="",LVPC={},LVIN={};
const lvNum=x=>{const v=parseFloat(String(x==null?"":x).replace(/^[ou]/i,""));return isFinite(v)?v:null};

/* ---------- the formulas ---------- */
// minutes played and left, from ESPN's period and clock
function lvClock(per,clock,plays){const g=LVG,p=String(clock||"0:00").split(":"),full=g.q*g.n,ot=per>g.n;let left=p.length>1?+p[0]+(+p[1])/60:(+p[0]||0)/60;
  if(LG==="h"&&plays&&plays.length){const z=plays[plays.length-1],c=z&&z.period&&z.period.number===per&&String((z.clock||{}).displayValue||"").split(":");if(c&&c.length===2)left=Math.max(0,(ot?g.ot:g.q)-(+c[0]+(+c[1])/60))}   // hockey's play list counts up
  const len=ot?g.ot:g.q,el=ot?full+(per-g.n-1)*g.ot+(len-left):(per-1)*g.q+(g.q-left),rem=ot?left:full-el;
  const brk=!ot&&per<g.n&&left<.05;   // between periods: the next one is what counts now
  return {el:Math.max(0,el),rem:Math.max(0,rem),per,left:brk?g.q:Math.max(0,left),full,ot,brk}}
// basketball: his expected share of the next w minutes. Starts from his usual minutes and today's; stars play more in a close finish and sit in a blowout;
// and whoever is on the court now (on: 1, 0, null not known) most likely stays there for the next few minutes
const LVM={A:3.4,h0:.8,h1:.3,mid:.44,tau:2};
function lvShare(m0,min,ck,w,margin,on,M=LVM){const T=ck.full,z=Math.abs(margin||0)/Math.sqrt(Math.max(.75,ck.rem)),late=Math.min(1,T/4/Math.max(.1,ck.rem));
  let s=Math.max(.01,Math.min(.95,(m0/T*M.A+min/T)/(M.A+ck.el/T)));const x=Math.log(s/(1-s))+late*Math.max(-1.5,Math.min(1.5,(m0/T-M.mid)*5))*Math.max(-3,M.h0-M.h1*z);s=1/(1+Math.exp(-x));
  if(on==null||!(w>0))return s;return s+((on?1:0)-s)*M.tau/w*(1-Math.exp(-w/M.tau))}
// who is on the court, from this period's substitutions and plays: player id -> 1 or 0. Nobody is known for sure until he does something or is replaced
function lvCourt(plays,per){const on={};(plays||[]).forEach(p=>{if(!p.period||p.period.number!==per)return;const id=(p.participants||[]).map(a=>String((a.athlete||{}).id)),t=(p.type||{}).text||"";
  if(/Substitution/i.test(t)){if(/enters the game for/i.test(p.text||"")){on[id[0]]=1;if(id[1])on[id[1]]=0}else if(/subbing (in|out)/i.test(p.text||""))on[id[0]]=/subbing in/i.test(p.text)?1:0}
  else if(!/technical|timeout|ejection/i.test(t))id.forEach(i=>{if(!(i in on))on[i]=1})});return on}
// how much more of a stat he is expected to get in the next w minutes. pr: {mu, mn} usual full game, d: {cur, min} so far today
function lvMean(stat,pr,d,ck,w,margin){const S=LVS[stat],T=ck.full,e=ck.el;if(!S)return 0;
  if(LVBB){const m0=pr?Math.max(3,pr.mn):Math.min(T*.6,e>0?d.min/e*T:8),rt=pr?pr.mu/Math.max(3,pr.mn):S.r*.7;
    return (rt*S.B+d.cur)/(S.B+d.min)*lvShare(m0,d.min,ck,w,margin,d.on)*w}
  return ((pr?pr.mu:0)*S.G+d.cur)/(S.G+e/T)*w/T}
// basketball points come in ones, twos and threes (v: how often each), so small numbers are worked out basket by basket
function lvPts(need,mu,S){const v=S.v,l=mu/(v[0]+2*v[1]+3*v[2]),V=S.a*l+S.b*l*l;let d=[1],s=0,t0=1;
  for(let n=0;n<need;n++){const t1=cntTail(n+1,l,V);s+=(t0-t1)*d.reduce((x,y)=>x+y,0);t0=t1;const e=Array(need).fill(0);d.forEach((q,i)=>v.forEach((r,j)=>{if(i+j+1<need)e[i+j+1]+=q*r}));d=e}return Math.max(0,1-s)}
// chance he gets `need` more when `mu` more are expected
const lvHit=(stat,need,mu)=>{if(need<=0)return 1;const S=LVS[stat];return mu<=0?0:Math.min(.99,S.v?lvPts(Math.ceil(need),mu,S):cntTail(Math.ceil(need),mu,S.a*mu+S.b*mu*mu))};
const lvDevig=(a,b)=>a==null||b==null?.5:impl(a)/(impl(a)+impl(b));
// expected final margin (home) and total with their spread. L: {hs, as, live, pre}, live/pre: {sp (home's line), so, sa, t, to, tu, mh, ma}
function lvGame(L,ck){const g=LVG,f=ck.ot?ck.rem/ck.full:ck.rem/ck.full,sm=Math.sqrt(g.S*g.S*f+g.c*g.c),st=Math.sqrt(g.T*g.T*f+g.d*g.d),cl=p=>Math.max(.05,Math.min(.95,p));
  const v=L.live||{},p=L.pre||{},o={sm,st,src:"",f};
  if(v.sp!=null){o.m=-v.sp+sm*invcdf(cl(lvDevig(v.so,v.sa)));o.src="live"}else if(p.sp!=null){o.m=L.hs-L.as-p.sp*f;o.src="pre"}
  if(v.t!=null){o.t=Math.max(L.hs+L.as,v.t+st*invcdf(cl(lvDevig(v.to,v.tu))));o.tsrc="live"}else if(p.t!=null){o.t=L.hs+L.as+p.t*f;o.tsrc="pre"}
  o.w=v.mh!=null&&v.ma!=null?lvDevig(v.mh,v.ma):null;o.wsrc=o.w!=null?"live":"pre";
  if(o.w==null&&LG==="h"&&p.mh!=null&&p.t!=null){const q=lvDevig(p.mh,p.ma),tl=p.t*f,d=1.9*(q-.5)*2*f,lh=Math.max(.01,(tl+d)/2),la=Math.max(.01,(tl-d)/2),P=(l,k)=>Math.exp(-l+k*Math.log(l)-lgam(k+1));let win=0,tie=0;
    for(let i=0;i<12;i++)for(let j=0;j<12;j++){const x=P(lh,i)*P(la,j),z=L.hs-L.as+i-j;if(z>0)win+=x;else if(z===0)tie+=x}o.w=win+tie*q}
  else if(o.w==null&&o.m!=null)o.w=cdf(o.m/sm);
  return o}
// chance that more than x is scored / that the home side beats its line; a whole-number line can also push
function lvOver(o,L,x){const lo=Math.floor(x),whole=Number.isInteger(x);
  if(LG==="h"){const cur=L.hs+L.as,mu=Math.max(.01,o.t-cur),T=k=>k<=0?1:cntTail(k,mu,mu);return {w:T(lo+1-cur),l:1-T((whole?x:lo+1)-cur)}}
  const hi=whole?x+.5:x,l2=whole?x-.5:x,cur=L.hs+L.as;return {w:cur>x?1:1-cdf((hi-o.t)/o.st),l:cur>x?0:cdf((l2-o.t)/o.st)}}
function lvCover(o,line){const x=-line,w=Number.isInteger(x);return {w:1-cdf(((w?x+.5:x)-o.m)/o.sm),l:cdf(((w?x-.5:x)-o.m)/o.sm)}}

/* ---------- ESPN's box score and each player's usual numbers ---------- */
function lvBox(j,comp){const out=[],g=(k,s,n)=>{const i=k.indexOf(n);return i<0?0:lvNum(String(s[i]||"0").split(/[-\/:]/)[0])||0};
  ((j.boxscore||{}).players||[]).forEach(t=>{const tid=String(t.team.id),by={};(t.statistics||[]).forEach(b=>{const k=b.keys||[];(b.athletes||[]).forEach(a=>{const s=a.stats||[],n=(a.athlete||{}).displayName;if(!n)return;
    const r=by[n]=by[n]||{name:n,id:String(a.athlete.id||""),tid,min:0,c:{},out:false};
    if(LVBB){if(a.didNotPlay||a.ejected)r.out=true;if(!s.length)return;r.min=g(k,s,"minutes");const pf=g(k,s,"fouls");if(pf>=(LG==="n"?6:5))r.out=true;r.pf=pf;
      const p3=k.find(x=>/^threePoint.*Made/.test(x))||"";r.c={"Points":g(k,s,"points"),"Rebounds":g(k,s,"rebounds"),"Assists":g(k,s,"assists"),"3-pointers made":g(k,s,p3),"Made field goals":g(k,s,k.find(x=>/^fieldGoalsMade/.test(x))||"")}}
    else if(LG==="h"){if(!s.length)return;r.min=g(k,s,"timeOnIce");if(b.name==="goalies"){r.g=1;r.c={"Saves":g(k,s,"saves")}}else{const G=g(k,s,"goals"),A=g(k,s,"assists");r.c={"Shots on goal":g(k,s,"shotsTotal"),"Goals":G,"Assists":A,"Points":G+A,"Hits":g(k,s,"hits")}}}
    else{const c=r.c,add=(x,v)=>c[x]=(c[x]||0)+v;if(!s.length)return;
      if(b.name==="rushing"){add("Rush+Rec yards",g2(k,s,"rushingYards"));add("Anytime TD",g(k,s,"rushingTouchdowns"));r.used=1}
      if(b.name==="receiving"){add("Rush+Rec yards",g2(k,s,"receivingYards"));add("Receptions",g(k,s,"receptions"));add("Anytime TD",g(k,s,"receivingTouchdowns"));r.used=1}}})});
    out.push(...Object.values(by).filter(r=>LVBB||LG==="h"||r.used))});return out}
const g2=(k,s,n)=>{const i=k.indexOf(n);return i<0?0:+s[i]||0};   // yards can be negative
function lvUsual(id,rows){const S=LVS;if(!rows||!rows.length)return null;const L=rows.slice(-15).reverse();let w=0,m=0;const s={};L.forEach((r,i)=>{const u=Math.pow(.92,i);w+=u;m+=u*(+r.min||0);Object.keys(S).forEach(k=>{if(STATF[k])s[k]=(s[k]||0)+u*(STATF[k](r)||0)})});
  const o={mn:m/w,mu:{}};Object.keys(s).forEach(k=>o.mu[k]=s[k]/w);o.mu["Made field goals"]=(o.mu["Points"]||0)*.37;return o}
// one stat's usual numbers for both teams: Map of player key -> {name, mu, mn, tid}
function lvPrior(ids,stat,before){const key=ids.join("|")+stat+(before||"");if(LVPC[key]&&LVPC[key].size)return LVPC[key];const M=new Map(),st=stat==="Made field goals"?"Points":stat,x=stat===st?1:.37;
  if(PRO)[[ids[0],ids[1],1],[ids[1],ids[0],0]].forEach(([a,b,h])=>{(FRM?fmTeamCands(a,b,h,st,1,before):[]).forEach(o=>M.set(a+dsK(o.name),{name:o.name,mu:o.mu*x,mn:o.mn||0,tid:a,miss:o.miss}))});
  return LVPC[key]=M}
function lvRows(D,stat,k,w,from){const pr=PRO?lvPrior(D.ids,stat):null,out=[],seen=new Set(),mar=D.hs-D.as;
  const one=(r,p)=>{const cur=r.c[stat]||0,need=from?k:k-cur,mu=lvMean(stat,p,{cur,min:r.min,on:LVBB?D.on[r.id]:null},D.ck,w,mar);out.push({on:LVBB?D.on[r.id]:null,name:r.name,tid:r.tid,cur,min:r.min,pf:r.pf,need,mu,p:lvHit(stat,need,mu),known:!!p})};
  D.box.forEach(r=>{const key=r.tid+dsK(r.name);seen.add(key);if(r.out||(LG==="h"&&!!r.g!==(stat==="Saves")))return;let p=null;
    if(PRO){p=pr.get(key);if(!p)for(const [q,v] of pr)if(v.tid===r.tid&&lsSame(v.name,r.name)){p=v;seen.add(q);break}}
    else{const u=lvUsual(r.id,byPlayer.get(r.id));if(u)p={mu:u.mu[stat]||0,mn:u.mn}}
    if(LVBB&&!r.min&&D.ck.el>D.ck.full*.4)return;   // has not been on the court by now: not in today's plans
    if(LG==="h"&&!r.min)return;one(r,p)});
  if(FB&&pr)pr.forEach((v,q)=>{if(seen.has(q)||v.miss)return;const i=LSI.by[dsK(v.name)];if(i&&i.s==="O")return;one({name:v.name,tid:v.tid,c:{},min:0},v)});   // football lists a player only once he has touched the ball
  return out.sort((a,b)=>b.p-a.p||b.mu-a.mu)}
const LVB=(j,which)=>{const p=(j.pickcenter||[]).find(p=>p.pointSpread||p.total||p.moneyline);if(!p)return null;const x=(a,s)=>((((p[a]||{})[s]||{})[which])||{}),o={sp:lvNum(x("pointSpread","home").line),so:lvNum(x("pointSpread","home").odds),sa:lvNum(x("pointSpread","away").odds),
  t:lvNum(x("total","over").line),to:lvNum(x("total","over").odds),tu:lvNum(x("total","under").odds),mh:lvNum(x("moneyline","home").odds),ma:lvNum(x("moneyline","away").odds)};return o.sp==null&&o.t==null&&o.mh==null?null:o};
function lvParse(j){const c=j.header.competitions[0],H=c.competitors.find(x=>x.homeAway==="home"),A=c.competitors.find(x=>x.homeAway==="away"),s=c.status,ck=lvClock(s.period||1,s.displayClock,j.plays);
  return {ids:[String(H.team.id),String(A.team.id)],h:H.team.abbreviation,a:A.team.abbreviation,hs:+H.score||0,as:+A.score||0,state:s.type.state,detail:s.type.shortDetail||s.type.detail,ck,box:lvBox(j),on:LVBB&&!ck.brk?lvCourt(j.plays,s.period||1):{},live:null,pre:LVB(j,"close")}}

/* DraftKings' live line. The one inside ESPN's game summary can sit unchanged for ten minutes, so it is never used; this feed moves with the game.
   A line that stays exactly the same for 2.5 game minutes while points are scored is treated as old too. */
const LVCORE={n:"basketball/leagues/nba",h:"hockey/leagues/nhl",l:"football/leagues/nfl",c:"football/leagues/college-football",m:"basketball/leagues/mens-college-basketball",w:"basketball/leagues/womens-college-basketball"}[LG];
let LVSEEN={};
async function lvLine(id){try{const r=await fetch(`https://sports.core.api.espn.com/v2/sports/${LVCORE}/events/${id}/competitions/${id}/odds/200?z=${Date.now()}`,{cache:"no-store"});if(!r.ok)return null;const j=await r.json(),n=x=>lvNum((x||{}).american),h=(j.homeTeamOdds||{}).current||{},a=(j.awayTeamOdds||{}).current||{},c=j.current||{};
  const o={sp:n(h.pointSpread),so:n(h.spread),sa:n(a.spread),t:n(c.total),to:n(c.over),tu:n(c.under),mh:n(h.moneyLine),ma:n(a.moneyLine)};return o.sp==null&&o.t==null&&o.mh==null?null:o}catch(e){return null}}
function lvFresh(id,o,D){if(!o)return null;const k=JSON.stringify(o),pts=D.hs+D.as,s=LVSEEN[id];if(!s||s.k!==k){LVSEEN[id]={k,el:D.ck.el,pts}}else if(D.ck.el-s.el>2.5&&pts!==s.pts)return null;
  if(o.t!=null&&o.t<pts)return null;return o}

// player against player: chance that a ends with more than b (w), fewer (l) or the same (t). a, b: {mu: how much more is expected, cur: what counts already}
function lvDist(stat,mu){const S=LVS[stat],T=k=>k<=0?1:mu<=0?0:S.v?lvPts(k,mu,S):cntTail(k,mu,S.a*mu+S.b*mu*mu),n=Math.ceil(mu+6*Math.sqrt(S.a*mu+S.b*mu*mu)*(S.v?2:1)+3),o=[];let p=1;for(let k=0;k<n;k++){const q=T(k+1);o.push(Math.max(0,p-q));p=q}o[n-1]+=Math.max(0,p);return o}
function lvDuel(stat,a,b){const A=lvDist(stat,a.mu),B=lvDist(stat,b.mu),o={w:0,l:0,t:0},c=Math.round(b.cur-a.cur),cum=[0];B.forEach((p,i)=>cum.push(cum[i]+p));
  A.forEach((p,i)=>{const j=i-c,lo=j<=0?0:cum[Math.min(j,B.length)],eq=j>=0&&j<B.length?B[j]:0;o.w+=p*lo;o.t+=p*eq;o.l+=p*Math.max(0,1-lo-eq)});return o}
// a poll copied from Real: which game, stat, players and bet limits. Real does not say in it what the question counts
const lvAb=(a,b)=>{const f=x=>({WAS:"WSH",WSH:"WSH"}[String(x).toUpperCase()]||String(x).toUpperCase());a=f(a);b=f(b);return a===b||(Math.min(a.length,b.length)>=2&&(a.startsWith(b)||b.startsWith(a)))};
const lvWho=(box,label)=>{const m=String(label||"").trim().match(/^(\S+?)\.?\s+(.+)$/);if(!m)return null;const l=dsK(m[2]),L=box.filter(r=>dsK(r.name)[0]===dsK(m[1])[0]&&dsK(r.name.split(" ").slice(1).join(" "))===l);return L.length===1?L[0]:null};
const lvStatOf=s=>{s=String(s||"").toLowerCase();const t=/three|3/.test(s)?"3-pointers made":/field.?goal/.test(s)?"Made field goals":/^(point|pts)/.test(s)?"Points":/reb/.test(s)?"Rebounds":/assist/.test(s)?"Assists":/shot/.test(s)?"Shots on goal":/save/.test(s)?"Saves":/hit/.test(s)?"Hits":/goal/.test(s)?"Goals":/recep/.test(s)?"Receptions":/touchdown|td/.test(s)?"Anytime TD":/rush.*rec|scrimmage|total.?yard/.test(s)?"Rush+Rec yards":null;return t&&LVS[t]?t:null};
async function lvPaste(txt){let p;try{p=JSON.parse(txt);p=p.poll||p}catch(e){return "That is not a whole poll. Copy it again from the first { to the last }."}
  if(!p||!Array.isArray(p.options))return "There is no poll in that text.";const sp=PRO?PRO.sport:LG==="w"?null:"ncaam";if(sp&&p.sport&&p.sport!==sp)return `That is a ${String(p.sport).toUpperCase()} poll. Switch to that league at the top and paste it again.`;
  const e=LVE.find(e=>e.state==="in"&&lvAb(e.h,p.homeTeamKey)&&lvAb(e.a,p.awayTeamKey));if(!e)return `${p.awayTeamKey} @ ${p.homeTeamKey} is not live on ESPN right now.`;
  if(e.id!==LVID||!LVD||LVD.id!==e.id){LVID=e.id;for(let i=0;i<40&&LVBUSY;i++)await new Promise(r=>setTimeout(r,250));await lvLoad(true);if(!LVD||LVD.id!==e.id)return "ESPN did not answer. Try again."}
  const I=lvIn(),x=p.additionalInfo||{},n=v=>typeof v==="number"&&isFinite(v)?v:null;I.max=p.canWager===false?0:n(p.maxWager)!=null?p.maxWager:100;I.min=n(p.minWager)||0;I.lock=p.locksAt?+new Date(p.locksAt):null;
  const bet=I.max>0?`bets from ${I.min} to ${I.max}`:"no betting";
  if(!x.isHeadToHead||p.options.length!==2){I.d1=I.d2=null;return `Bet limits loaded (${bet}). This kind of poll can't be read in full yet, so fill in the rest by hand.`}
  const st=lvStatOf(x.stat),A=p.options.map(o=>lvWho(LVD.box,o.label));if(!st)return `Bet limits loaded (${bet}), but this tab has no "${x.stat}" stat.`;
  const od=p.options.map(o=>n(o.odds)!=null?o.odds:n((o.additionalInfo||{}).odds));Object.assign(I,{ds:st,d1:A[0]?A[0].name:null,d2:A[1]?A[1].name:null,do1:od[0],do2:od[1]});
  const no=p.options.filter((o,i)=>!A[i]).map(o=>o.label);return no.length?`Could not match ${no.join(" and ")} to ESPN's box score. Choose by hand below.`:`Loaded: ${A[0].name} or ${A[1].name}, ${st.toLowerCase()}, ${bet}.`}

/* ---------- the tab ---------- */
async function lvList(){const d=new Date(),day=x=>new Date(x).toLocaleDateString("en-CA",{timeZone:"America/New_York"}).replace(/-/g,""),grp=LG==="m"||LG==="w"?"&groups=50":LG==="c"?"&groups=80":"";
  const days=[...new Set([day(d),day(d-5*36e5)])],E=[];   // games that run past midnight in the East stay listed
  for(const x of days){const r=await fetch(ESPNB+LVPATH+"/scoreboard?limit=400&dates="+x+grp,{cache:"no-store"});if(!r.ok)throw 0;((await r.json()).events||[]).forEach(e=>{const c=e.competitions[0],t=s=>c.competitors.find(y=>y.homeAway===s)||{team:{}};
    if(!E.some(y=>y.id===e.id))E.push({id:e.id,start:+new Date(e.date),state:e.status.type.state,det:e.status.type.shortDetail,h:t("home").team.abbreviation,a:t("away").team.abbreviation,hs:t("home").score,as:t("away").score})})}
  LVE=E.sort((a,b)=>a.start-b.start)}
async function lvLoad(force){if(!LVPATH||LVBUSY||(!force&&Date.now()-LVTS<15e3))return;LVBUSY=true;const want=LVID;
  try{if(force||!LVE.length||Date.now()-(LVE.ts||0)>45e3){await lvList();LVE.ts=Date.now()}
    const live=LVE.filter(e=>e.state==="in");if(!LVID||!live.some(e=>e.id===LVID))LVID=live.length?live[0].id:null;
    if(LVID){const [r,line]=await Promise.all([fetch(ESPNB+LVPATH+"/summary?event="+LVID,{cache:"no-store"}),lvLine(LVID)]);if(!r.ok)throw 0;const D=lvParse(await r.json());D.live=lvFresh(LVID,line,D);D.id=LVID;D.at=Date.now();LVD=D}else LVD=null;
    LVERR=""}catch(e){LVERR="ESPN did not answer, trying again shortly."}
  LVTS=Date.now();LVBUSY=false;if(want&&LVID!==want&&LVE.some(e=>e.id===want&&e.state==="in"))return lvLoad(true);lvDraw()}
const lvPct=p=>(p*100).toFixed(p>.995||p<.005?1:0)+"%",lvIn=()=>LVIN[LVID]=LVIN[LVID]||{win:100,miss:100,max:100,min:0};
// even money unless the poll shows other odds: the better of the biggest bet and the smallest one (a free pick still wins 10)
function lvBet(w,l,o){const I=lvIn(),p=w/(w+l||1),m=payM(o),M=I.max==null?100:I.max,n=I.min||0,hi=M*(w*m-l),lo=Math.max(10,n)*m*w-n*l,go=M>n&&hi>lo&&p>=impl(betThr());return {go,ev:go?hi:lo,bet:go?M:n}}
function lvSide(name,x,o){const b=lvBet(x.w,x.l,o);return `<tr><td>${esc(name)}</td><td><b>${lvPct(x.w/(x.w+x.l||1))}</b></td><td class="${b.go?"pos":"empty"}">Bet ${b.bet}</td><td>${b.ev>=0?"+":""}${b.ev.toFixed(0)}</td></tr>`}
function lvGameHtml(){const D=LVD,I=lvIn(),o=lvGame(D,D.ck),flip=x=>({w:x.l,l:x.w}),tb=(t,rows)=>`<div class="wrap" style="margin-top:6px"><table><thead><tr><th>${t}</th><th>Chance</th><th>Bet</th><th>Expected karma</th></tr></thead><tbody>${rows}</tbody></table></div>`;let h="";
  const sp=I.sp!=null?I.sp:D.live&&D.live.sp,to=I.to!=null?I.to:D.live&&D.live.t;
  if(o.w!=null)h+=tb("Winner",lvSide(D.a+" to win",{w:1-o.w,l:o.w},I.oa)+lvSide(D.h+" to win",{w:o.w,l:1-o.w},I.oh));
  if(LG!=="h"&&sp!=null&&o.m!=null){const c=lvCover(o,sp);h+=tb("Spread"+(I.sp==null?" (DraftKings' live line)":""),lvSide(D.a+" "+sgn(-sp),flip(c),null)+lvSide(D.h+" "+sgn(sp),c,null))}
  if(to!=null&&o.t!=null){const c=lvOver(o,D,to);h+=tb("Total"+(I.to==null?" (DraftKings' live line)":""),lvSide("Over "+to,c,null)+lvSide("Under "+to,flip(c),null))}
  const L=D.live;return h+`<p class="empty" style="margin:6px 0 0"><small>${L?`From DraftKings' live line: ${L.sp!=null?`${esc(D.h)} ${sgn(L.sp)}`:""}${L.t!=null?`, total ${L.t}`:""}.`:D.pre?"No fresh live line right now, so this uses the score, the clock and the line before the game. Treat it as rougher.":"No sportsbook line for this game."} Chances assume even money.</small></p>`}
function lvPlayHtml(){const D=LVD,I=lvIn(),stat=I.stat&&LVS[I.stat]?I.stat:Object.keys(LVS)[0],k=stat==="Anytime TD"&&!I.k?1:I.k;if(!k)return `<p class="empty">Type the number from the poll to rank the players.</p>`;
  const w=I.by==="per"?D.ck.left:D.ck.rem;if(PRO&&!FRM)return `<p class="empty">Loading the players' recent games…</p>`;
  const R=lvRows(D,stat,k,w,I.from==="now"),win=+I.win||0,miss=+I.miss||0;
  const done=R.filter(r=>r.need<=0),L=R.filter(r=>r.need>0&&r.p>=.01).slice(0,12);
  return (done.length?`<p class="empty" style="margin:6px 0"><small>Already there: ${done.map(r=>`${esc(r.name)} (${r.cur})`).join(", ")}.</small></p>`:"")+(L.length?`<div class="wrap" style="margin-top:6px"><table><thead><tr><th>Player</th><th>Chance</th><th>So far</th><th>Needs</th>${LVBB?"<th>Min</th>":""}<th>Expected karma</th></tr></thead><tbody>${L.map(r=>{const ev=r.p*win-(1-r.p)*miss;
    return `<tr><td>${esc(r.name)} <small class="empty">${esc(r.tid===D.ids[0]?D.h:D.a)}${r.known?"":", few games on file"}</small></td><td><b>${lvPct(r.p)}</b></td><td>${r.cur}</td><td>${r.need} more</td>${LVBB?`<td>${r.min}${r.on===1?` <small class="pos">on court</small>`:r.on===0?` <small class="empty">bench</small>`:""}${r.pf>=(LG==="n"?4:3)?` <small class="neg">${r.pf} fouls</small>`:""}</td>`:""}<td class="${ev>=0?"pos":"neg"}">${ev>=0?"+":""}${ev.toFixed(0)}</td></tr>`}).join("")}</tbody></table></div>`:`<p class="empty">Nobody else has a real chance at that number.</p>`)+
    (miss>0?`<p class="empty" style="margin:6px 0 0"><small>With ${win} for a hit and ${miss} lost on a miss, a pick needs better than ${lvPct(miss/(win+miss||1))}.</small></p>`:"")}
function lvDuelHtml(){const D=LVD,I=lvIn(),st=I.ds&&LVS[I.ds]?I.ds:Object.keys(LVS)[0];if(PRO&&!FRM)return "";if(!I.d1||!I.d2)return `<p class="empty">Choose two players, or paste the poll above.</p>`;if(I.d1===I.d2)return `<p class="empty">Choose two different players.</p>`;
  const f=(from,w)=>{const R=lvRows(D,st,1,w,from),z=[I.d1,I.d2].map(n=>R.find(r=>r.name===n));if(!z[0]||!z[1])return null;const [a,b]=z.map(r=>({mu:r.mu,cur:from?0:r.cur}));return {z,d:lvDuel(st,a,b)}};
  const T=(t,q)=>q?`<div class="wrap" style="margin-top:6px"><table><thead><tr><th>${t}</th><th>Chance</th><th>Bet</th><th>Expected karma</th></tr></thead><tbody>${lvSide(I.d1,q.d,I.do1)}${lvSide(I.d2,{w:q.d.l,l:q.d.w},I.do2)}</tbody></table></div><p class="empty" style="margin:2px 0 0"><small>A tie: ${lvPct(q.d.t)}, counted as no win and no loss.</small></p>`:"";
  const g=f(false,D.ck.rem),n=f(true,D.ck.rem),q=D.ck.left>0&&D.ck.left<D.ck.rem?f(true,D.ck.left):null;if(!g)return `<p class="empty">One of them is out of the game or has not played, so there is no fair chance to give.</p>`;
  return `<p class="empty" style="margin:6px 0 0">So far: ${g.z.map(r=>`${esc(r.name)} ${r.cur}`).join(", ")}.${I.lock?` The pasted poll ${I.lock>Date.now()?"closes":"closed"} at ${new Date(I.lock).toLocaleTimeString([],{hour:"numeric",minute:"2-digit"})}.`:""} Use the table that matches the poll's question.</p>`+T("Whole game total",g)+T("Only from now to the end",n)+(q?T("Only from now to the end of "+(D.ck.brk?"the next ":"this ")+(LG==="h"?"period":LG==="m"?"half":"quarter"),q):"")}
function lvOut(){if(!LVD)return;const a=$("lvgame"),b=$("lvplay");if(a)a.innerHTML=lvGameHtml();if(b)b.innerHTML=lvPlayHtml();const c=$("lvduel");if(c)c.innerHTML=lvDuelHtml()}
function lvHead(){const D=LVD,e=$("lvhead");if(e)e.innerHTML=`<b style="font-size:20px">${esc(D.a)} ${D.as}, ${esc(D.h)} ${D.hs}</b> <span class="empty">${esc(D.detail)}, read ${new Date(D.at).toLocaleTimeString([],{hour:"numeric",minute:"2-digit",second:"2-digit"})}</span>`}
function lvDraw(){const box=$("livebody");if(!box||$("tab-live").hidden)return;const live=LVE.filter(e=>e.state==="in"),next=LVE.find(e=>e.state==="pre"&&e.start>Date.now()-36e5);
  const bar=live.map(e=>`<button type="button" class="${e.id===LVID?"p":""}" data-lv="${esc(e.id)}">${esc(e.a)} ${esc(e.as)} @ ${esc(e.h)} ${esc(e.hs)} <small>${esc(e.det)}</small></button>`).join("");
  if(!LVD){box.dataset.id="";box.innerHTML=`<p class="empty">${LVERR||(LVE.length||LVTS?`No games are live right now.${next?` Next: ${esc(next.a)} @ ${esc(next.h)}, ${new Date(next.start).toLocaleTimeString([],{hour:"numeric",minute:"2-digit"})}.`:""}`:"Loading live games…")}</p>`;return}
  if(box.dataset.id!==LVD.id){const I=lvIn(),v=x=>x==null?"":esc(x),op=(L,s)=>L.map(([a,b])=>`<option value="${a}"${a===s?" selected":""}>${b}</option>`).join(""),per=LG==="h"?"period":LG==="m"?"half":"quarter";box.dataset.id=LVD.id;
    box.innerHTML=`<div class="btns" id="lvbar" style="margin:0 0 12px"></div><p id="lvhead" style="margin:0 0 4px"></p><p class="empty" id="lverr" style="margin:0"></p>
<details id="lvpbox" style="margin:12px 0 0"><summary style="cursor:pointer">Paste a poll from Real</summary><textarea id="lv-paste" placeholder='{"poll": ...}' style="margin-top:8px"></textarea><div class="btns" style="margin-top:8px"><button type="button" class="p" id="lv-go">Read poll</button></div></details><p class="empty" id="lvpst" style="margin:6px 0 0"></p>
<div class="row"><div><label for="lv-max">Biggest bet the poll allows</label><input id="lv-max" type="number" min="0" step="1" value="${v(I.max)}"></div><div><label for="lv-min">Smallest bet</label><input id="lv-min" type="number" min="0" step="1" value="${v(I.min)}"></div></div>
<h3 style="margin:16px 0 4px">Player against player</h3>
<div class="row"><div><label for="lv-d1">Player</label><select id="lv-d1"></select></div><div><label for="lv-d2">Against</label><select id="lv-d2"></select></div></div>
<div class="row"><div><label for="lv-ds">Who gets more</label><select id="lv-ds">${op(Object.keys(LVS).map(s=>[s,s]),I.ds)}</select></div><div></div></div>
<div id="lvduel"></div>
<h3 style="margin:16px 0 4px">Player to get X+</h3>
<div class="row"><div><label for="lv-stat">Stat</label><select id="lv-stat">${op(Object.keys(LVS).map(s=>[s,s]),I.stat)}</select></div><div><label for="lv-k">Number in the poll (5 for 5+)</label><input id="lv-k" type="number" min="1" step="1" value="${v(I.k)}"></div></div>
<div class="row"><div><label for="lv-by">By the end of</label><select id="lv-by">${op([["game","the game"],["per","this "+per+" (the next one during a break)"]],I.by)}</select></div><div><label for="lv-from">Counting</label><select id="lv-from">${op([["all","his whole game so far"],["now","only from now on"]],I.from)}</select></div></div>
<div class="row"><div><label for="lv-win">Karma for a hit</label><input id="lv-win" type="number" min="0" step="1" value="${v(I.win)}"></div><div><label for="lv-miss">Karma lost on a miss</label><input id="lv-miss" type="number" min="0" step="1" value="${v(I.miss)}"></div></div>
<div id="lvplay"></div>
<h3 style="margin:20px 0 4px">Game polls</h3>
<div class="row">${LG==="h"?"":`<div><label for="lv-sp">Real's live spread, ${esc(LVD.h)}'s number</label><input id="lv-sp" type="number" step="0.5" value="${v(I.sp)}" placeholder="blank = DraftKings"></div>`}<div><label for="lv-to">Real's live total</label><input id="lv-to" type="number" step="0.5" value="${v(I.to)}" placeholder="blank = DraftKings"></div></div>
<div class="row"><div><label for="lv-oa">Poll odds, ${esc(LVD.a)} to win (blank = even)</label><input id="lv-oa" type="number" step="1" value="${v(I.oa)}" placeholder="+100"></div><div><label for="lv-oh">Poll odds, ${esc(LVD.h)} to win (blank = even)</label><input id="lv-oh" type="number" step="1" value="${v(I.oh)}" placeholder="+100"></div></div>
<div id="lvgame"></div>`;
    ["ds","d1","d2"].forEach(f=>$("lv-"+f).onchange=e=>{const I=lvIn();I[f]=e.target.value||null;if(f!=="ds"){I.do1=I.do2=null}lvOut()});
    $("lv-go").onclick=async()=>{const m=await lvPaste($("lv-paste").value);LVMSG=m;$("livebody").dataset.id="";lvDraw()};
    ["stat","by","from"].forEach(f=>$("lv-"+f).onchange=e=>{lvIn()[f]=e.target.value;lvOut()});["k","win","miss","max","min","sp","to","oa","oh"].forEach(f=>{const e=$("lv-"+f);if(e)e.oninput=()=>{lvIn()[f]=lvNum(e.value);lvOut()}})}
  $("lvbar").innerHTML=bar;$("lvbar").querySelectorAll("[data-lv]").forEach(b=>b.onclick=()=>{LVID=b.dataset.lv;LVE.ts=Date.now();lvLoad(true)});
  $("lverr").textContent=LVERR;$("lvpst").textContent=LVMSG;
  const PL=LVD.box.filter(r=>!r.out&&(r.min||!LVBB)).sort((a,b)=>a.tid===b.tid?b.min-a.min:a.tid===LVD.ids[1]?-1:1),sig=PL.map(r=>r.name).sort().join();["d1","d2"].forEach(f=>{const e=$("lv-"+f),s=lvIn()[f];if(e.dataset.s===sig||document.activeElement===e)return;e.dataset.s=sig;
    e.innerHTML=`<option value="">Choose</option>`+PL.map(r=>`<option value="${esc(r.name)}">${esc(r.name)} (${esc(r.tid===LVD.ids[0]?LVD.h:LVD.a)})</option>`).join("");e.value=s||""});lvHead();lvOut()}
function lvOpen(){lvDraw();lvLoad()}
setInterval(()=>{const t=$("tab-live");if(t&&!t.hidden&&!document.hidden)lvLoad()},20e3);
