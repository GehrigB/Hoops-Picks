/* The full record of the daily picks: loaded only by index.html?track=X (X: league letter), which tools/track.ps1 opens with nobody watching.
   1. record: every player the page has a chance for, in every poll of the day, saved before the games (data/track/X/DAY.json)
   2. grade:  what each of them really did, from the ESPN box scores already saved in data/ (the number itself, not only hit or miss)
   3. learn:  how the chances given compare with what happened, and a correction for each stat (data/calib_X.json), used only if it
              made the chances closer on days it had not seen
   4. contest: what rival formulas would have picked from the saved chances, and the karma they earned (data/lab_X.json)
   5. slate:   the slate engine (ui/slate.js) learns from every finished poll, and is only switched on while it beats the older formula (data/slate/X.json)
   6. models:  the competing models (ui/models.js): every model's guess is saved before the games (data/models/X/DAY.json), graded afterwards, and all are tested on
               every saved day (data/models/X.json). None of this changes a pick: only data/models/active.json decides which model the site uses
   7. popularity: how often each player will be picked (ui/popularity.js). Saved before the games (data/popularity/pred/X/DAY.json), graded with the final votes, and
               tested on every saved day (data/popularity/model/X.json). It changes no pick either */
const TKNOW=Date.now(),tkR=(x,n)=>x==null||!isFinite(x)?null:Math.round(x*n)/n,tkLg=p=>Math.log(p/(1-p)),tkEx=z=>1/(1+Math.exp(-z)),tkCl=p=>Math.max(.004,Math.min(.985,p));
const tkGet=async u=>{try{const r=await fetch(u+"?t="+TKNOW,{cache:"no-store"});return r.ok?await r.json():null}catch(e){return null}};
const tkAdd=(day,n)=>new Date(new Date(day+"T12:00:00Z").getTime()+n*864e5).toISOString().slice(0,10);
// ---- 1. record
// a row: [name, college player id, game number, chance to hit, chance if he plays (as the formula gave it), chance he plays, where it came from (0 his own games,
//         1 DraftKings' line, 2 other sportsbooks, 3 Real's past polls), his own games' chance if both are known, status (5: in the NBA's starting five), place, karma, value, then (after the games) his real number (null: did not play), place on Real's list]
const tkSrc=r=>r.dk?1:/^his last/.test(r.src)?0:/^Real/.test(r.src)?3:2;
// ESPN's site does not answer a browser with nobody at it, so track.ps1 downloads its injury list and scoreboards the way the other jobs do and leaves them here
let TKIN=null;const tkFetch=window.fetch.bind(window);
window.fetch=(u,o)=>{const s=String(u);if(TKIN&&s.startsWith(ESPNB)){const q=new URL(s),k=q.pathname.split("/sports/")[1]+"|"+(q.searchParams.get("dates")||q.searchParams.get("event")||"");return Promise.resolve(TKIN[k]?new Response(JSON.stringify(TKIN[k])):new Response("",{status:404}))}return tkFetch(u,o)};
let TKDK="";
async function tkRecord(day){const all=dsGames(day),gs=all.filter(x=>x.start>Date.now()+6e4);if(!gs.length)return null;
  const old=await tkGet("data/track/"+LG+"/"+day+".json"),lock=Math.min(...all.map(x=>x.start));
  if(lock<=Date.now()&&old)return null;   // the polls have closed and the day is already saved: keep what was known before
  RLOFF=true;for(let i=0;i<120&&LSBUSY;i++)await new Promise(r=>setTimeout(r,250));LSBUSY=true;   // let the page's own check finish, then keep it from starting another
  DKP={};DKE={};LSG={};LSI={ts:0,ok:false,by:{}};await lsInj(1);await lsGoalies(day,0);await lsFives(0);await lsOuts(0);await dkAll(gs);TKDK=DKT?gs.filter(x=>Object.keys((DKP[x.id]||{on:{}}).on).length).length+" of "+gs.length+" games with DraftKings lines":"";
  if(LG==="f")for(const x of gs)await lsLineup(x);plTrain();
  TKMD=[];TKPP=[];TKPG=await tkGet("data/popularity/model/"+LG+".json");const G=new Map(all.map((x,i)=>[x.id,i])),polls=dsPolls(day).map(po=>{const c=dsCands(po,gs),md=tkModels(po,G,all),sl=c.some(r=>r.lsd);if(md)TKMD.push(md);try{const pp=md&&tkPop(po,c,md);if(pp)TKPP.push(pp)}catch(e){console.error(e)}
    // with the slate engine on, old: what the older formula alone said, and sds: how sure each place is, both in the order of r
    return Object.assign({stat:po.stat,k:po.k,posted:po.posted?1:0,sd:c.length&&c[0].lo&&PLM?tkR(PLM.sd,1e3):undefined,mx:Math.round(plMax(po.stat,null,gs.length)),r:[...c,...c.left].map(r=>[r.name,r.pid||0,G.get(r.gid),tkR(r.live.s==="out"||r.live.s==="wait"?r.p*(r.play==null?1:r.play):r.p,1e3),tkR(r.p0,1e4),tkR(r.play0,1e3),tkSrc(r),tkR(r.own,1e4),r.five?"5":r.live.s,tkR(r.place,10),tkR(r.pts,1),tkR(r.ev,10)])},sl?{sd:tkR(avg(c.filter(r=>r.lsd).map(r=>r.lsd)),1e3),old:c.map(r=>tkR(r.old,10)),sds:c.map(r=>tkR(r.lsd,100))}:{})}).filter(p=>p.r.length);
  if(!polls.length)return null;
  polls.forEach(p=>tkMoves(p,((old&&old.polls)||[]).find(q=>q.stat===p.stat&&q.k===p.k)));
  return {day,v:typeof PLVER==="undefined"?undefined:PLVER,at:new Date().toISOString(),late:lock<=Date.now()?1:0,noinj:LSPATH&&!LSI.ok?1:undefined,games:all.map(x=>({id:x.id,s:new Date(x.start).toISOString(),a:x.a.name,h:x.h.name,aa:x.a.abbr,ha:x.h.abbr})),polls}}
// the day's first places are kept (first), and every later save that changed something notes what did (hist): who dropped out or came in, how far places moved
// on average since the save before (mv) and since the first one (since), and the biggest moves [name, from, to]
function tkMoves(p,q){const on=x=>x.r.filter(r=>r[8]!=="out"&&r[8]!=="wait"&&r[9]!=null),A=on(p),now=new Map(A.map(r=>[r[0],r[9]]));if(!q||!q.first){p.first=A.map(r=>[r[0],r[9]]);p.n0=A.length;return}
  p.first=q.first;p.n0=q.n0;const was=new Map(on(q).map(r=>[r[0],r[9]])),likely=new Set([...on(q),...A].filter(r=>r[3]>.06).map(r=>r[0])),D=[...now].filter(([n])=>was.has(n)).map(([n,v])=>[n,was.get(n),v]),F=p.first.filter(([n])=>now.has(n)).map(([n,v])=>Math.abs(now.get(n)-v)),mv=D.length?avg(D.map(x=>Math.abs(x[2]-x[1]))):0;
  const out=[...was.keys()].filter(n=>!now.has(n)&&likely.has(n)),inn=[...now.keys()].filter(n=>!was.has(n)&&likely.has(n));p.hist=q.hist||[];
  if(out.length||inn.length||mv>=.1)p.hist=[...p.hist,{at:new Date().toISOString().slice(0,16),n:A.length,out:out.slice(0,12),in:inn.slice(0,12),mv:tkR(mv,10),since:tkR(F.length?avg(F):0,10),top:D.sort((x,y)=>Math.abs(y[2]-y[1])-Math.abs(x[2]-x[1])).slice(0,3)}].slice(-24);
  if(!p.hist.length)delete p.hist}
// ---- 2. grade: undefined: that game's box score is not in yet; null: it is, and he is not in it
function tkActual(r,g,stat){const t=new Date(g.s),et=new Date(t-5*36e5).toISOString().slice(0,10),near=d=>d===et||d===tkAdd(et,1)||d===tkAdd(et,-1);
  if(LG==="m"||LG==="w"){const u=t.toISOString().slice(0,10),a=byPlayer.get(String(r[1]))||byPlayer.get(r[1]);if(!a||!a.length)return undefined;const f=STATF[stat],x=a.find(y=>y.date===u);if(x)return f(x);
    const T=a[a.length-1].team;cbMiss(a);return Object.values(CBT[T]||{}).includes(u)?null:undefined}
  const T=LG==="f"?FCT:FRM;if(!T)return undefined;const s=[{name:g.a,abbr:g.aa},{name:g.h,abbr:g.ha}],id=s.map(x=>LG==="f"?(fcTeam(x.name)||{}).id:fmId(x));let seen=false;
  for(const i of [0,1]){const m=id[i]&&T[id[i]]&&T[id[i]].m.find(m=>near(m.d)&&(!id[1-i]||String(m.v)===String(id[1-i])));if(!m)continue;seen=true;
    const k=dsK(r[0]),p=m.p.find(p=>dsK(p[0])===k)||m.p.find(p=>lsSame(p[0],r[0]));if(!p)continue;
    if(LG==="f"){const v=p[FCIX[stat]];return v<0?undefined:v}return FMS[stat]?FMS[stat].f(p):undefined}
  return seen?null:undefined}
function tkGrade(T){let ch=0,open=0;T.polls.forEach(po=>{const P=(DSI[po.stat]||[]).find(P=>P.day===T.day);
  po.r.forEach(r=>{if(r.length<13){const v=tkActual(r,T.games[r[2]],po.stat);if(v===undefined){open++;return}r[12]=v;ch++}
    if(P&&r[13]==null){const k=LG==="f"?fcListed(dsK(r[0])):dsK(r[0]),q=P.rows.find(x=>x.key===k);if(q){r[13]=q.place;ch++}}});if(P&&po.real!==P.k){po.real=P.k;ch++}});
  T.open=open;return ch}
// ---- 3. learn
// past games run through today's formula, each player's chance worked out only from the games before that day: [{d, stat, k, p, y, n: name}]
function tkReplay(back){const out=[],pol={};(DSDEF[LG]||[]).forEach(([s,k])=>pol[s]=new Set([k]));Object.values(DSI).flat().forEach(P=>(pol[P.stat]=pol[P.stat]||new Set()).add(P.k));
  const from=tkAdd(new Date().toISOString().slice(0,10),-back),ks={};Object.entries(pol).forEach(([s,x])=>{const a=[...x].sort((p,q)=>p-q);ks[s]=[...new Set([a[0],a[a.length>>1],a[a.length-1]])]});
  if(LG==="m"||LG==="w"){const E=cbEnv();byPlayer.forEach(g=>g.forEach((r,i)=>{if(i<4||r.date<from)return;const h=g.slice(0,i),op=(E.opp[r.game]||{})[r.team];Object.keys(ks).forEach(s=>{if(!CBQ[s])return;const f=STATF[s],a=avg(h.slice(-8).map(f));
      ks[s].forEach(k=>{if(a<k*.5)return;const p=cbHit(h,s,k,op,r.date);if(p!=null)out.push({d:r.date,stat:s,k,p,y:f(r)>=k?1:0,n:r.pid})})})}));return out}
  const F=LG==="f"?FCT:FRM;if(!F)return out;const days=[...new Set(Object.values(F).flatMap(t=>t.m.map(m=>m.d)))].filter(d=>d>=from).sort();
  try{days.forEach(day=>{if(LG==="f"){const cut={};Object.entries(F).forEach(([id,t])=>cut[id]={n:t.n,m:t.m.filter(m=>m.d<day)});FCT=cut;fcfReset()}
    Object.entries(F).forEach(([id,t])=>t.m.forEach(m=>{if(m.d!==day)return;const on=new Map(m.p.map(p=>[p[0],p]));Object.keys(ks).forEach(s=>ks[s].forEach(k=>{
      const c=LG==="f"?(FCIX[s]&&FCT[id].m.length>=3?fcfTeam({id,m:FCT[id].m},FCT[m.v]?{id:m.v,m:FCT[m.v].m}:null,s,k,null):[]):FMS[s]?fmTeamCands(id,m.v,m.h,s,k,day):[];
      c.forEach(o=>{const a=on.get(o.name);if(!a){if(LG==="f")out.push({d:day,stat:s,k,p:o.p,y:0,n:o.name});return}   // the soccer chance already counts matches he does not get on the field
        const v=LG==="f"?a[FCIX[s]]:FMS[s].f(a);if(v>=0||LG!=="f")out.push({d:day,stat:s,k,p:o.p,y:v>=k?1:0,n:o.name})})}))}))})}
  finally{if(LG==="f"){FCT=F;fcfReset()}}
  return out}
// (hockey and NFL lines are read differently from v126 on, so chances saved up to Dec 27, 2026 say nothing about today's formula)
// corrected chance = curve(a + b x the chance on the log-odds scale); a pull toward "no change" (a 0, b 1) keeps a few odd nights from moving it
function tkFit(R,L){let a=0,b=1;for(let i=0;i<12;i++){let g0=L*a,g1=L*(b-1),h0=L,h1=L,h2=0;R.forEach(r=>{const w=r.w||1,q=tkEx(a+b*r.z),e=w*(q-r.y),v=w*q*(1-q);g0+=e;g1+=e*r.z;h0+=v;h1+=v*r.z*r.z;h2+=v*r.z});
    const D=h0*h1-h2*h2;if(!(D>0))break;const da=(h1*g0-h2*g1)/D,db=(h0*g1-h2*g0)/D;a-=da;b-=db;if(Math.abs(da)+Math.abs(db)<1e-6)break}return {a,b}}
const tkLoss=(p,y)=>-Math.log(y?p:1-p);
// is it closer on days it had not seen? Each of the later days is scored with a correction learned only from the days before it
function tkTest(R,L){const D=[...new Set(R.map(r=>r.d))].sort(),by={};R.forEach(r=>(by[r.d]=by[r.d]||[]).push(r));const G=[];let o=0,c=0,n=0,past=[];
  D.forEach((d,i)=>{const T=by[d];if(i>=Math.max(3,D.length*.4)&&T.length){const f=tkFit(past,L);let x=0;T.forEach(r=>{const A=tkLoss(tkEx(r.z),r.y),B=tkLoss(tkCl(tkEx(f.a+f.b*r.z)),r.y);x+=A-B;o+=A;c+=B;n++});G.push(x)}past=past.concat(by[d])});
  const m=G.length?avg(G):0,se=G.length>2?Math.sqrt(G.reduce((s,x)=>s+(x-m)*(x-m),0)/(G.length-1)/G.length):Infinity;return {n,days:G.length,old:n?o/n:0,cor:n?c/n:0,t:se>0?m/se:0}}
// the corrections: one per stat for chances from a player's own games ("own") and from DraftKings' line ("dk"), and one for the chance he plays at all.
// "on" only with enough checked players and days, and only while it is clearly closer (t: average gain per day over its usual swing)
function tkLearn(R){const L=30,out={n:R.length,days:new Set(R.map(r=>r.d)).size};if(R.length<200)return Object.assign(out,{on:0});
  const T=tkTest(R,L),F=tkFit(R,L);return Object.assign(out,{a:tkR(F.a,1e4),b:tkR(F.b,1e4),old:tkR(T.old,1e4),cor:tkR(T.cor,1e4),t:tkR(T.t,100),said:tkR(avg(R.map(r=>tkEx(r.z))),1e4),hit:tkR(avg(R.map(r=>r.y)),1e4),on:T.t>=2&&T.days>=6&&T.n>=300&&F.b>.3&&F.b<2?1:0})}
// his place on Real's list once the poll's results are saved; a player nobody picked comes after the whole list
function tkPlace(r,po,day){if(r[13]!=null)return r[13];const P=(DSI[po.stat]||[]).find(P=>P.day===day),q=P&&P.rows.find(x=>lsSame(x.name,r[0]));return q?q.place:P?P.rows.length+1:Math.max(0,...po.r.map(x=>x[13]||0))+1}
function tkCalib(days){const back={m:21,w:21,l:100,c:75}[LG]||40,live=[],play=[],sum={},bk=Array.from({length:10},()=>[0,0,0]);
  days.forEach(T=>T.polls.forEach(po=>{const S=sum[po.stat]=sum[po.stat]||{n:0,said:0,hit:0,dnp:0,top:{n:0,said:0,hit:0,ev:0,karma:0,open:0}};
    po.r.filter(r=>r.length>12).forEach(r=>{const v=r[12],y=v!=null&&v>=po.k?1:0,ok=r[8]!=="out"&&r[8]!=="wait";
      if(r[4]!=null&&(v!=null||LG==="f")&&r[6]<2&&!(r[6]&&(LG==="h"||LG==="l")&&T.day<="2026-12-27"))live.push({d:T.day,stat:po.stat,src:r[6]?"dk":"own",z:tkLg(tkCl(r[4])),y});
      if(r[5]!=null&&(r[8]==="ok"||r[8]==="?"))play.push({d:T.day,z:tkLg(tkCl(r[5])),y:v!=null?1:0,n:r[0]});
      if(!ok)return;S.n++;S.said+=r[3];S.hit+=y;if(v==null)S.dnp++;const b=bk[Math.min(9,Math.floor(r[3]*10))];b[0]++;b[1]+=r[3];b[2]+=y});
    po.r.filter(r=>r[8]!=="out"&&r[8]!=="wait").slice(0,5).forEach(r=>{if(r.length<13)return;const y=r[12]!=null&&r[12]>=po.k,t=S.top;t.n++;t.said+=r[3];if(y)t.hit++;
      // expected and earned karma count the same players: none of a poll's until Real's places are in (a miss must not count before a hit can), and none if Real asked for another line or never posted it
      if(po.real==null){if(T.day>=tkAdd(dayKey(new Date()),-7))t.open++;return}if(po.real!==po.k)return;t.ev+=r[11]||0;if(y)t.karma+=plPay(tkPlace(r,po,T.day))})}));
  const done=new Set(live.filter(r=>r.src==="own").map(r=>r.d)),seed=tkReplay(back).filter(r=>!done.has(r.d)).map(r=>({d:r.d,stat:r.stat,src:"own",z:tkLg(tkCl(r.p)),y:r.y})),all=[...seed,...live],stats={};
  [...new Set(all.map(r=>r.stat))].forEach(s=>{stats[s]={own:tkLearn(all.filter(r=>r.stat===s&&r.src==="own"))};const d=live.filter(r=>r.stat===s&&r.src==="dk");if(d.length)stats[s].dk=tkLearn(d)});
  const seen=new Set(),P=play.filter(r=>{const k=r.d+r.n;return !seen.has(k)&&seen.add(k)});   // once per player and day, not once per stat
  Object.values(sum).forEach(S=>{S.said=tkR(S.said,10);S.top.said=tkR(S.top.said,100);S.top.ev=tkR(S.top.ev,1)});
  return {updated:new Date().toISOString(),replayed:seed.length,days:days.filter(T=>T.polls.some(p=>p.r.some(r=>r.length>12))).length,stats,play:P.length?tkLearn(P):null,sum,bk:bk.map(b=>[b[0],tkR(b[1],10),b[2]])}}
// ---- 4. the karma contest (KF in index.html): what each formula would have picked from the chances saved before the games, and the karma it earned.
// A poll is scored once, when every player's result and Real's places are in, and never changed after that. Grind's settings for a day come only from earlier days
function tkGrindFit(R){const d=4,b=KFB.slice(),L=200,X=R.map(r=>[1,tkLg(tkCl(r.p)),r.l-3.5,r.s]);for(let it=0;it<12;it++){const A=[...Array(d)].map((_,i)=>[...Array(d)].map((_,j)=>i===j?L:0)),g=b.map((v,i)=>L*(v-KFB[i]));
    X.forEach((x,n)=>{const q=tkEx(x.reduce((s,v,i)=>s+v*b[i],0)),v=q*(1-q);for(let i=0;i<d;i++){g[i]+=(q-R[n].y)*x[i];for(let j=0;j<d;j++)A[i][j]+=v*x[i]*x[j]}});
    const M=A.map((r,i)=>[...r,g[i]]);for(let i=0;i<d;i++)for(let j=0;j<d;j++)if(j!==i){const f=M[j][i]/M[i][i];for(let k=i;k<=d;k++)M[j][k]-=f*M[i][k]}
    let mv=0;for(let i=0;i<d;i++){const s=M[i][d]/M[i][i];b[i]-=s;mv+=Math.abs(s)}if(mv<1e-6)break}return b.every(isFinite)?b.map(x=>tkR(x,1e4)):KFB}
// the same for the game polls and the player polls inside each game: the picks were saved in the pick log (data/plog_X.json) before each game.
// A player poll is scored once Real's places for it are saved; np counts the finished ones without places: [polls, hits by the EV formula, hits by Grind]
async function tkGames(out,old){PLOG=(await tkGet("data/plog"+SF+".json"))||{};HIST=(await tkGet("data/history"+SF+".json"))||HIST;if(PRO)NBBOX=((await tkGet(LG==="n"?"data/nba_box_n.json":"data/box"+SF+".json"))||{}).games||NBBOX;await loadPlace();
  out.game=Object.assign({},old.game);out.ing=Object.assign({},old.ing);out.np=[0,0,0];let ch=0;const fc=LG==="f";
  if(NOMIN)Object.values(out.game).forEach(q=>Object.values(q.r).forEach(r=>{if(!/, bet 10$/.test(r[0]))return;r[0]=r[0].replace(/bet 10$/,"bet 0");if(r[4]<0)r[4]=0;ch++}));   // scored with a minimum bet of 10 before v125: a miss cost nothing
  Object.entries(PLOG).forEach(([id,e])=>{const key=dayKey(new Date(e.start))+"|"+id;
    if(kgIs(e,"game")&&!out.game[key]){const f=fc?FCFIN[e.gid]:finalOf(e.gid);if(!f)return;
      const one=(s,p,b,ao)=>{const w=fc?fcGrade(Object.assign({},e,{bs:s}),f):e.kind==="ml"?(f.home===f.away?"P":(f.home>f.away)===(s==="H")?"W":"L"):gradeSide(e.kind,s,e.line,f);
        return [kgSide(e,s,b),p,w==="W"?1:0,null,w==="W"?tkR((b?e.mx||100:Math.max(10,minOf(e)))*payM(ao),10):w==="L"?(b?-(e.mx||100):-minOf(e)||0):0]};
      const r={page:one(e.bs,e.bp,e.bb,e.ao),grind:one(e.gs,e.gp,e.gb,e.gao)};if(e.cs)r.ce=one(e.cs,e.cp,e.cb,e.cao);out.game[key]={t:kgPoll(e),r};ch++}
    if(kgIs(e,"ing")&&!out.ing[key]){const f=fc?FCFIN[e.gid]:finalOf(e.gid);if(!f)return;const G=Object.assign({},e,{name:e.gk[0],p:e.gk[1],pts:e.gk[2],pid:e.gk[4]});
      const own=x=>{const v=tkActual([x.name],{s:e.start,a:e.a.name,h:e.h.name,aa:e.a.abbr,ha:e.h.abbr},e.kind==="pgoal"?"Goals":"Assists");return v===undefined?null:v>=1?"W":"L"};   // soccer: ESPN's match records
      const one=x=>{const r=fc?own(x)||fcScored(x,f):(ppResult(x)||{}).res;if(!r)return null;const a=fc?fcActual(x):plActual(x),y=r==="W"?1:0;return {est:a.est,r:[x.name,x.p,y,a.place||(a.est?null:"last"),y?a.pts:0]}},A=one(e),B=one(G);if(!A||!B)return;
      if(A.est||B.est){out.np[0]++;out.np[1]+=A.r[2];out.np[2]+=B.r[2];return}out.ing[key]={t:kgPoll(e),r:{page:A.r,grind:B.r}};ch++}});
  return ch||JSON.stringify(old.np||[0,0,0])!==JSON.stringify(out.np)}
async function tkLab(days){const old=(await tkGet("data/lab"+SF+".json"))||{polls:{}},out={updated:new Date().toISOString(),b:KFB,wait:0,polls:Object.assign({},old.polls)},past=[],pd=new Set(),recent=tkAdd(dayKey(new Date()),-4);let ch=0;
  const fit=()=>pd.size>=3&&past.length>=300?tkGrindFit(past):KFB;
  for(const T of days){if(T.late)continue;const b=fit(),add=[];
    T.polls.forEach(po=>{const key=T.day+"|"+po.stat,P=(DSI[po.stat]||[]).find(P=>P.day===T.day);if(!P){if(!out.polls[key]&&T.day>=recent)out.wait++;return}if(P.k!==po.k)return;   // Real asked for another line than the saved one: not a fair test
      const rows=po.r.filter(r=>r[8]!=="out"&&r[8]!=="wait");if(rows.some(r=>r.length<13)){if(!out.polls[key]&&T.day>=recent)out.wait++;return}if(!rows.length)return;
      const R=rows.map(r=>{let pl=r[13];if(pl==null){const q=P.rows.find(x=>lsSame(x.name,r[0]));pl=q?q.place:P.rows.length+1}   // nobody picked him: he comes after the whole list
        return {name:r[0],p:r[3],place:r[9],pts:r[10],ev:r[11],y:r[12]!=null&&r[12]>=po.k?1:0,pl}});
      R.forEach(r=>{if(r.p>.06&&r.place)add.push({p:r.p,l:Math.log(Math.max(1,r.place)),s:Math.log(r.pl)-Math.log(Math.max(1,r.place)),y:r.y})});
      const o=out.polls[key]=out.polls[key]||{k:po.k,n:R.length,r:{}};
      Object.keys(KF).forEach(id=>{if(o.r[id])return;const t=kfTop(id,R,{sd:po.sd,mx:po.mx||plMax(po.stat),b},3),pay=r=>r.y?plPay(r.pl):0;o.r[id]=[t[0].name,t[0].p,t[0].y,t[0].pl,pay(t[0]),tkR(avg(t.map(pay)),10)];ch++})});
    if(add.length){past.push(...add);pd.add(T.day)}}
  out.b=fit();const gm=await tkGames(out,old);return ch||gm||JSON.stringify(old.b)!==JSON.stringify(out.b)||old.wait!==out.wait?out:null}
// ---- 5. the slate engine. The older formula is run forward again (each past day from the days before it), so both are compared on the same unseen days.
// data/slate/X.json is what the page uses now; data/slate/X_log.json keeps one line for every version ever learned (the weights themselves stay in the repository's history)
function tkOldForward(S){const days=[...new Set(S.map(s=>s.day))].sort(),PR=FB||LG==="f"?PLP:null,raw=S.map(s=>s.src);
  days.slice(2).forEach(D=>{const use=new Set(days.filter(d=>d<D).slice(-PLWIN)),R=[];raw.forEach(s=>{if(use.has(s.day)&&plFeat(s.C,s.stat,s.G,s.day,use,.06))s.C.forEach(r=>{if(r.p>.06)R.push({x:r.x,p:r.p,place:r.place,row:r.row})})});
    if(R.length<(PR?60:250))return;const M=plFit(R,PR);S.forEach(s=>{if(s.day!==D)return;const q=s.src;if(!plFeat(q.C,q.stat,q.G,D,use))return;const mx=plMax(q.stat,use,q.G)*PLCAP;s.b={l:plOrder(q.C.map(r=>M.pred(r.x))).map(plDeep).map(l=>Math.max(0,Math.min(Math.log(mx),l)))}})})}
// the places saved before the games on days the engine was live, against what the older formula alone would have shown
function tkSlateLive(days){const P=[];days.forEach(T=>{if(T.late)return;T.polls.forEach(po=>{if(po.old)po.r.forEach((r,i)=>{if(r[13]!=null&&r[12]!==null&&r[9]!=null&&po.old[i]!=null&&(po.real==null||po.real===po.k))P.push({d:T.day,a:Math.abs(r[9]-r[13]),b:Math.abs(po.old[i]-r[13])})})})});if(!P.length)return null;
  const v=HPSlate.versus(P,x=>x.a-x.b),D=P.map(x=>x.d).sort();return {days:v.days,better:v.better,t:tkR(v.t,10),n:P.length,now:tkR(avg(P.map(x=>x.a)),100),was:tkR(avg(P.map(x=>x.b)),100),from:D[0],to:D[D.length-1]}}
async function tkSlate(days){const n=Object.values(DSI).flat().length,live=tkSlateLive(days),key=[HPSlate.VER,PLVER,n,DST.updated,live?live.n:0].join("|"),was=await tkGet("data/slate/"+LG+".json");if(!n||(was&&was.key===key))return null;
  const S=slPast();if(S.length<12)return null;tkOldForward(S);const L=HPSlate.learn(S);if(!L)return null;const T=L.test;
  // never on unless clearly closer on unseen days, and off again when the live record turns against it
  const bad=live&&live.days>=5&&live.t>=1.5?1:0;if(bad)L.on=0;const out=Object.assign({key,updated:new Date().toISOString(),live,bad},L),log=((await tkGet("data/slate/"+LG+"_log.json"))||[]);
  log.push({at:out.updated.slice(0,16),ver:L.ver,on:L.on,polls:L.polls,test:[T.from,T.to],days:T.days,better:T.better,t:T.t,listed:[T.listed.now,T.listed.was],all:[T.all.now,T.all.was],live:live?[live.days,live.now,live.was,live.t]:undefined});
  return {out,log:log.slice(-400)}}
// ---- 6. the competing models
let TKMD=[],TKPP=[],TKPG=null;
// one poll, every model. A row: [name, team, game number, chance to hit, where the chance came from, his own games' chance, places of models A to P, past polls in this stat, average place, last place, change in the share of the list he beats]
function tkModels(po,G,all){const x=MDS[po.day+"|"+po.stat],O=x&&mdAsk(x);if(!O)return null;const M=HPModels.ALL,TM=new Map(PRO||LG==="f"?all.flatMap(g=>[g.a,g.h]).map(z=>[String(LG==="f"?(fcTeam(z.name)||{}).id:fmId(z)),LG==="f"?z.name:z.abbr||z.name]):[]),tn=t=>PRO||LG==="f"?TM.get(String(t))||"":t||"",s=x.s;
  const r=[],f=[];O.forEach((o,i)=>{if(!o)return;const q=x.rows[i],R=(MDH.P.get(q.key)||[]).filter(z=>z.stat===po.stat),L=R.filter(z=>z.place);if(q.live&&(q.live.s==="out"||q.live.s==="wait"))return;
    r.push([q.name,tn(s.C[i].tm),G.get(q.gid),tkR(q.p,1e3),tkSrc(q),tkR(q.own,1e3),M.map(m=>o.l[m]==null?null:tkR(Math.exp(o.l[m]),10)),R.length,L.length?tkR(avg(L.map(z=>z.place)),10):null,L.length?L[L.length-1].place:null,R.length>5?tkR(s.C[i].h[9],100):null]);f.push([i,o.l.D])});
  // the facts behind the 30 players projected highest, so a guess can be traced later: [row, numbers in the order of HPModels.FEATS.C]
  const near=f.map((z,j)=>[j,z[0],z[1]]).sort((a,b)=>a[2]-b[2]).slice(0,30).map(([j,i])=>[j,HPModels.vec.C(s.C[i]).map(v=>v==null||!isFinite(v)?null:+(+v).toPrecision(3))]);
  return r.length?{stat:po.stat,k:po.k,posted:po.posted?1:0,G:s.G,pool:s.pool,Lh:tkR(Math.exp(s.Lh),1),T:tkR(s.T,1),dif:tkR(s.dif,100),r,x:near}:null}
const tkMdFile=(T,lock)=>({day:T.day,at:T.at,lock:new Date(lock).toISOString(),late:T.late,ver:HPModels.VER,site:T.v,active:mdOn(),trained:{through:MDW.cutoff,rows:MDW.rows,at:MDW.updated},w:MDW.w,sp:MDW.sp,cut:MDW.cut,games:T.games.map(g=>({a:g.aa,h:g.ha,s:g.s})),polls:TKMD});
// results: res[i] is his place on Real's list, 0: he played and nobody picked him, -1: he did not play. hit[i]: 1 or 0
function tkMdGrade(F,T){let ch=0;F.polls.forEach(po=>{if(po.res)return;const P=(DSI[po.stat]||[]).find(P=>P.day===F.day),t=T&&T.polls.find(q=>q.stat===po.stat&&q.k===po.k);if(!P||!t)return;if(P.k!==po.k){po.real=P.k;po.res=[];ch++;return}
    const by=new Map(P.rows.map(r=>[r.key,r])),tr=new Map(t.r.map(r=>[r[0],r])),res=[],hit=[];let wait=0;
    po.r.forEach(r=>{const k=LG==="f"?fcListed(dsK(r[0])):dsK(r[0]),q=by.get(k),z=tr.get(r[0]),v=z&&z.length>12?z[12]:undefined;if(q&&!q.sat&&!q.ns){res.push(q.place);hit.push(q.hit?1:0)}else if(q||v===null){res.push(-1);hit.push(0)}else if(v===undefined){wait++;res.push(-1);hit.push(0)}else{res.push(0);hit.push(v>=po.k?1:0)}});
    if(wait&&Date.now()-Date.parse(F.day)<5*864e5)return;   // box scores still to come: after five days the missing ones are left out
    po.res=res;po.hit=hit;po.N=P.rows.length;po.last=HPSlate.lastPlace(P.rows);ch++});return ch}
// saved guesses, scored the same way as the replay
function tkMdLive(D){const M=HPModels,out=[],cal={};M.ALL.forEach(m=>cal[m]=M.calib());D.forEach(F=>{if(F.late||F.ver!==M.VER)return;F.polls.forEach(po=>{if(!po.res||!po.res.length)return;const rec={d:F.day,stat:po.stat,G:po.G,pool:po.pool,N:po.N,sz:po.pool<=F.cut[0]?0:po.pool<=F.cut[1]?1:2,s:{}};
    M.ALL.forEach((m,a)=>{const L=[];po.r.forEach((r,i)=>{if(po.res[i]<0)return;const g=r[6].filter(v=>v!=null).map(Math.log),l=r[6][a]==null?null:Math.log(r[6][a]),q=l!=null&&F.sp[m]?HPSlate.quants(F.sp[m],l):null,z={l,place:po.res[i]||po.last,on:po.res[i]>0,p:r[3],hit:po.hit[i],near:g.length>0&&avg(g)<=Math.log(25),q,ch:q&&M.TOPS.map(t=>HPSlate.chance(q,t))};L.push(z);M.tally(cal[m],z,po.N)});rec.s[m]=M.score(L,po.N)});
    if(M.ALL.every(m=>rec.s[m]))out.push(rec)})});return {polls:out,cal}}
const tkCal=c=>Object.fromEntries(Object.entries(c).map(([m,T])=>[m,T.map(B=>B.map(b=>[b[0],tkR(b[1],10),b[2]]))]));
// ---- 7. how often each player will be picked. A row: [name, team, chance to hit, guessed share of the players' votes in percent, guessed votes, place the site projects, karma if he hits, value of the pick, then the three simpler guesses of his share: usual, slate, vote model]
// These five stay apart on purpose: a player few people pick is only worth picking when his own chance to hit is good enough, and the last number already weighs both
function tkPop(po,c,md){const x=MDS[po.day+"|"+po.stat],mu=x&&x.out&&x.out.mu;if(!mu)return null;const s=x.s,sh=HPPop.shares(s,mu,TKPG&&TKPG.ver===HPPop.VER?TKPG.w:null),live=new Map(c.map(r=>[r.key,r])),tm=new Map(md.r.map(r=>[r[0],r[1]]));
  const r=s.C.map((z,i)=>[i,live.get(z.key)]).filter(z=>z[1]&&z[1].live.s!=="out"&&z[1].live.s!=="wait").map(([i,q])=>[q.name,tm.get(q.name)||"",tkR(q.p,1e3),tkR(100*sh.X[i],1e3),tkR(s.T*sh.X[i],10),tkR(q.place,10),tkR(q.pts,1),tkR(q.ev,10),tkR(100*sh.H[i],1e3),tkR(100*sh.S[i],1e3),tkR(100*sh.V[i],1e3)]).sort((a,b)=>b[3]-a[3]).slice(0,120);
  return r.length?{stat:po.stat,k:po.k,posted:po.posted?1:0,T:Math.round(s.T),pool:s.pool,r}:null}
const tkPopFile=(T,lock)=>({day:T.day,at:T.at,lock:new Date(lock).toISOString(),late:T.late,ver:HPPop.VER,target:"final votes for players, without No one",w:TKPG&&TKPG.ver===HPPop.VER?TKPG.w:HPPop.W0,trained:{through:MDW.cutoff},polls:TKPP});
// the final votes: res[i] is how many he got. 0 is a real zero here: the list is complete and he is not on it
function tkPopGrade(F){let ch=0;F.polls.forEach(po=>{if(po.res)return;const P=(DSI[po.stat]||[]).find(P=>P.day===F.day);if(!P)return;if(P.k!==po.k){po.real=P.k;po.res=[];ch++;return}const by=new Map(P.rows.map(r=>[r.key,r.votes]));po.res=po.r.map(r=>by.get(LG==="f"?fcListed(dsK(r[0])):dsK(r[0]))||0);po.V=P.rows.reduce((a,r)=>a+r.votes,0);po.N=P.rows.length;ch++});return ch}
// guesses saved after the first game began are never counted
function tkPopLive(D){const out=[];D.forEach(F=>{if(F.late||F.ver!==HPPop.VER||Date.parse(F.at)>Date.parse(F.lock))return;F.polls.forEach(po=>{if(!po.res||!po.res.length)return;const near=new Set(po.r.map((r,i)=>[i,(r[10]+1e-5)*(r[8]+1e-5)*(r[9]+1e-5)]).sort((a,b)=>b[1]-a[1]).slice(0,25).map(x=>x[0])),q=c=>po.r.map(r=>r[c]/100),inc=HPPop.incOf({H:q(8),S:q(9),V:q(10)},po.T,po.res),rec={d:F.day,stat:po.stat,pool:po.pool,T:po.T,V:po.V,N:po.N,s:{}};[["H",8],["S",9],["V",10],["X",3]].forEach(([m,c])=>rec.s[m]=HPPop.grade(q(c),po.T,po.res,po.V,near,inc));out.push(rec)})});return out}
async function tkLearnModels(D,PD){const M=HPModels,live=tkMdLive(D),n=Object.values(DSI).flat().length,key=[M.VER,HPSlate.VER,PLVER,n,DST.updated,live.polls.length].join("|"),was=await tkGet("data/models/"+LG+".json");const pw=await tkGet("data/popularity/model/"+LG+".json"),pl=tkPopLive(PD||[]),pk=[HPPop.VER,key,pl.length].join("|");if(!n||(was&&was.key===key&&pw&&pw.key===pk))return null;
  const S=slPast();if(S.length<12)return null;tkOldForward(S);const ear=HPPop.listener(5),L=M.learn(S,{each:ear.each});if(!L)return null;const C=L.C,act=mdOn(),at=new Date().toISOString(),back=M.board(C.polls,C.cut),now=live.polls.length?M.board(live.polls,C.cut):null,st={};M.ALL.forEach(m=>st[m]=M.status(m,act,C.polls,live.polls));
  const tot=C.imp.reduce((s,x)=>s+Math.max(0,x[0]),0)||1,out={key,updated:at,ver:M.VER,active:act,rule:M.RULE,status:st,trained:{through:L.W.cutoff,rows:L.W.rows},w:L.W.w,replay:back,live:now,cal:tkCal(C.cal),calLive:now?tkCal(live.cal):null,
    days:C.days.filter(d=>C.polls.some(p=>p.d===d)).map(d=>{const P=C.polls.filter(p=>p.d===d);return [d,P[0].G,...M.ALL.map(m=>(M.sum(P,m)||{}).mae)]}),
    imp:C.imp.map((x,i)=>[M.FEATS.C[i],tkR(100*Math.max(0,x[0])/tot,10)]).sort((a,b)=>b[1]-a[1])};
  const log=((await tkGet("data/models/"+LG+"_log.json"))||[]);log.push({at:at.slice(0,16),ver:M.VER,site:PLVER,active:act,through:L.W.cutoff,rows:L.W.rows,w:L.W.w,days:back.days,mae:M.ALL.map(m=>back.m[m].mae),live:now?[now.days,...M.ALL.map(m=>now.m[m].mae)]:undefined,status:M.ALL.map(m=>st[m])});
  const pop=ear.polls.length?{key:pk,updated:at,ver:HPPop.VER,w:ear.last(),through:L.W.cutoff,replay:HPPop.board(ear.polls),live:HPPop.board(pl),facts:HPPop.facts(S)}:null;
  return {out,w:Object.assign({updated:at},L.W),log:log.slice(-400),pop}}
async function tkMain(what){const files=[],log=[],today=dayKey(new Date()),dir="data/track/"+LG+"/",ready=()=>SLDONE&&MDA&&DST&&PART&&(LG==="f"?FCT&&Object.keys(FCG||{}).length:PRO?FRM&&ROS&&SCHED:byPlayer.size&&SCHED);
  for(let i=0;i<120&&!ready();i++)await new Promise(r=>setTimeout(r,500));await new Promise(r=>setTimeout(r,2500));
  if(!DST||!(LG==="f"?FCT:PRO?FRM:byPlayer.size))return {err:"the data did not load"};
  if(what!=="grade")try{TKIN=(await tkGet("data/track/_in.json"))||{};DSGC={};await dsGameCounts();const T=await tkRecord(today);if(T){files.push([dir+today+".json",T]);if(TKMD.length){files.push(["data/models/"+LG+"/"+today+".json",tkMdFile(T,Math.min(...T.games.map(g=>Date.parse(g.s))))]);log.push("models: "+TKMD.reduce((s,p)=>s+p.r.length,0)+" guesses by 6 models")}if(TKPP.length){files.push(["data/popularity/pred/"+LG+"/"+today+".json",tkPopFile(T,Math.min(...T.games.map(g=>Date.parse(g.s))))]);log.push("popularity: "+TKPP.reduce((s,p)=>s+p.r.length,0)+" guesses")}log.push("recorded "+T.polls.reduce((s,p)=>s+p.r.length,0)+" chances in "+T.polls.length+" polls"+(TKDK?", "+TKDK:"")+(T.late?" (polls already closed: later games only)":"")+(T.noinj?" (WITHOUT ESPN's injury list)":""))}else log.push("nothing new to record today")}catch(e){log.push("record failed: "+e.message)}
  if(what!=="record"){const days=[];const MD=[],PD=[];let ch=0,open=0,n=0;
    for(let i=1;i<=60;i++){const d=tkAdd(today,-i),T=await tkGet(dir+d+".json");if(!T)continue;const old=T.open;if(i<=10){const c=tkGrade(T);if(c||old!==T.open){ch++;files.push([dir+d+".json",T])}n+=c;open+=T.open}try{const F=await tkGet("data/models/"+LG+"/"+d+".json");if(F){if(i<=10&&tkMdGrade(F,T))files.push(["data/models/"+LG+"/"+d+".json",F]);MD.push(F)}}catch(e){log.push("models: "+d+" not graded: "+e.message)}try{const F=await tkGet("data/popularity/pred/"+LG+"/"+d+".json");if(F){if(i<=10&&tkPopGrade(F))files.push(["data/popularity/pred/"+LG+"/"+d+".json",F]);PD.push(F)}}catch(e){log.push("popularity: "+d+" not graded: "+e.message)}days.push(T)}
    days.sort((a,b)=>a.day<b.day?-1:1);if(ch||!CAL||Date.now()-new Date(CAL.updated)>20*36e5)files.push(["data/calib"+SF+".json",tkCalib(days)]);   // nothing new: leave the file alone
    try{const s=await tkSlate(days);if(s){files.push(["data/slate/"+LG+".json",s.out],["data/slate/"+LG+"_log.json",s.log]);const t=s.out.test;log.push("slate engine "+(s.out.on?"on":"OFF")+": "+t.listed.now+" places off, older formula "+t.listed.was+", closer on "+t.better+" of "+t.days+" days"+(s.out.bad?" (WORSE on the live record)":""))}}catch(e){log.push("slate engine failed: "+e.message)}
    try{const m=await tkLearnModels(MD,PD);if(m){if(m.pop){files.push(["data/popularity/model/"+LG+".json",m.pop]);const b=m.pop.replay.m;log.push("popularity: "+b.X.top_mae+" votes off on the 25 most popular, his usual share "+b.H.top_mae+", slate engine "+b.S.top_mae)}files.push(["data/models/"+LG+".json",m.out],["data/models/"+LG+"_w.json",m.w],["data/models/"+LG+"_log.json",m.log]);log.push("models: "+HPModels.ALL.map(x=>x+" "+m.out.replay.m[x].mae).join(", ")+" places off on "+m.out.replay.days+" replayed days, "+(m.out.live?m.out.live.days:0)+" live days"+(Object.values(m.out.status).includes("ready")?". READY to take over: "+Object.entries(m.out.status).filter(z=>z[1]==="ready").map(z=>z[0]).join(", "):""))}}catch(e){log.push("models failed: "+e.message)}
    const lab=await tkLab(days);if(lab){files.push(["data/lab"+SF+".json",lab]);log.push("contest: "+Object.keys(lab.polls).length+" daily polls scored, "+lab.wait+" waiting; "+Object.keys(lab.game).length+" game polls; "+Object.keys(lab.ing).length+" in-game player polls, "+lab.np[0]+" without places")}
    log.push("graded: "+n+" new results on "+ch+" days, "+open+" still waiting for a box score")}
  return {files:files.map(f=>[f[0],JSON.stringify(f[1])]),log}}
tkMain(new URLSearchParams(location.search).get("do")).catch(e=>({err:String(e&&e.stack||e)})).then(o=>{const p=document.createElement("pre");p.id="trackout";p.textContent="TRACK["+btoa(unescape(encodeURIComponent(JSON.stringify(o))))+"]TRACK";document.body.appendChild(p)});
