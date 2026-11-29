// Dragon Realms authoritative server. Clients send intents only; all rules run here.
const http=require('http'),fs=require('fs'),crypto=require('crypto'),{WebSocketServer}=require('ws');
const N=48,CAP=30000,FILE=process.env.STATE_FILE||'state.json',PORT=process.env.PORT||8080;
// world generation (must match the client)
const H=(x,y)=>{let h=Math.imul(x+1,374761393)^Math.imul(y+7,668265263);h=Math.imul(h^h>>>13,1274126177);return((h^h>>>16)>>>0)/4294967296};
const tile=(x,y)=>{const h=H(x,y),l=1+Math.floor(H(y+99,x+13)*5);
  if(h<.06)return{t:'node',r:'fwsg'[Math.floor(H(x*3,y*7)*4)],l};if(h<.08)return{t:'lair',l};return{t:'grass'}};
const lairMax=l=>4000*l*l,rate=(p,r)=>1+1.5*p.b[r],tcap=p=>200+300*p.b.k,upCost=l=>Math.round(150*l*1.5**l);

let S={players:{},marches:{},lairs:{},taken:{},chat:{}},dirty=1;
try{Object.assign(S,JSON.parse(fs.readFileSync(FILE,'utf8')))}catch{}
const now=Date.now,conns=new Map();
const send=(w,o)=>w.readyState===1&&w.send(JSON.stringify(o));
const tell=(id,m)=>(conns.get(id)||[]).forEach(w=>send(w,{t:'msg',m}));
const clean=(s,n)=>String(s||'').replace(/[<>&"'`]/g,'').trim().slice(0,n);
function settle(p){const dt=(now()-p.t)/1000;for(const r of'fwsg')p[r]=Math.min(CAP,p[r]+dt*rate(p,r));p.t=now()}
function say(n,m,sys){const id=now()+Math.random().toString(36).slice(2,5);S.chat[id]={id,t:now(),n,m,sys:sys?1:0};
  const k=Object.keys(S.chat).sort();if(k.length>60)delete S.chat[k[0]];dirty=1}

function arrive(m){
  const t=now(),p=S.players[m.u],n=m.tr,key=m.tx+','+m.ty;let loot={},tr=n,msg='';
  if(m.k==='gather'){const tl=tile(m.tx,m.ty),tk=S.taken[key];
    if(tk&&tk.until>t)msg='Node was already depleted';
    else{const a=Math.round(n*15*(1+.4*tl.l));loot[tl.r]=a;S.taken[key]={until:t+45e3};msg=`Gathered ${a} ${{f:"food",w:"wood",s:"stone",g:"gold"}[tl.r]}`}
  }else if(m.k==='dragon'){
    const l=tile(m.tx,m.ty).l,dmg=Math.round(n*14*(1+.1*p.b.k));let rec=S.lairs[key],dealt=0,killed=0;
    if(!rec||(rec.hp<=0&&rec.until<=t))rec={hp:lairMax(l),until:0};
    if(rec.hp>0){dealt=Math.min(dmg,rec.hp);rec.hp-=dealt;if(rec.hp<=0){rec.until=t+9e4;killed=1}}
    S.lairs[key]=rec;tr=Math.max(0,n-Math.ceil(n*(.12+.06*l)));loot={g:Math.round(dealt*.5),f:Math.round(dealt*.3)};
    if(killed){loot.g+=l*2500;loot.s=l*1500;msg=`Dragon slain! +${loot.g} gold`;say('',`${p.name} slew a level ${l} dragon`,1)}
    else msg=dealt?`Dealt ${dealt} damage, lost ${n-tr} troops`:'Dragon already dead';
  }else{
    const d=S.players[m.tu];if(d)settle(d);
    if(!d||d.shield>t)msg='Target is shielded or gone';
    else{const a=n*(1+.1*p.b.k),df=d.troops*(1+.1*d.b.k)*1.1,w=a>df,ld=Math.floor(d.troops*(w?.5:.25*a/df));
      d.troops-=ld;if(w)for(const r of'fwsg'){const x=Math.floor(d[r]*.2);d[r]-=x;loot[r]=x}
      tr=Math.max(0,n-Math.ceil(n*(w?.2*df/a:.6)));msg=w?'Victory! Raid loot is on its way home':'Defeat: your army was repelled';
      tell(d.id,`${p.name} ${w?'raided':'attacked'} your keep`);say('',`${p.name} ${w?'raided':'failed to break'} ${d.name}`,1)}
  }
  tell(m.u,msg);
  if(tr<=0&&!Object.values(loot).some(v=>v>0))delete S.marches[m.id];
  else Object.assign(m,{ret:1,t0:t,t1:t+(m.t1-m.t0),tr,loot});
}
function home(m){const p=S.players[m.u];if(p){settle(p);p.troops+=m.tr;for(const r in m.loot||{})p[r]=Math.min(CAP,p[r]+m.loot[r])}delete S.marches[m.id]}

function handle(w,d){
  if(d.t==='hello'){if(typeof d.s!=='string'||d.s.length<16||d.s.length>200)return;
    w.id=crypto.createHash('sha256').update(d.s).digest('hex').slice(0,12);
    if(!conns.has(w.id))conns.set(w.id,new Set());conns.get(w.id).add(w);
    send(w,{t:'welcome',id:w.id});dirty=1;return}
  const id=w.id;if(!id)return;const p=S.players[id],err=m=>tell(id,m);
  if(d.t==='join'){if(p)return;let x,y,i=0;
    do{x=1+(Math.random()*(N-2)|0);y=1+(Math.random()*(N-2)|0)}
    while((tile(x,y).t!=='grass'||Object.values(S.players).some(q=>Math.hypot(q.x-x,q.y-y)<2))&&++i<2000);
    if(i>=2000)return err('World is full');
    S.players[id]={id,name:clean(d.name,14)||'Lord'+(Math.random()*999|0),tag:clean(d.tag,4).toUpperCase(),x,y,f:1500,w:1500,s:1000,g:800,t:now(),troops:100,b:{f:1,w:1,s:1,g:1,k:1},shield:now()+18e4};
    dirty=1;return}
  if(!p)return;settle(p);dirty=1;
  if(d.t==='up'){if(!'fwsgk'.includes(d.r)||d.r.length!==1)return;const c=upCost(p.b[d.r]);
    if(p.w<c||p.s<c)return err(`Need ${c} wood and ${c} stone`);p.w-=c;p.s-=c;p.b[d.r]++;err('Upgraded')}
  else if(d.t==='train'){const n=d.n;if(!Number.isInteger(n)||n<1||n>100)return;
    if(p.troops+n>tcap(p))return err('Barracks full: upgrade them');
    if(p.f<5*n||p.g<3*n)return err(`Need ${5*n} food and ${3*n} gold`);p.f-=5*n;p.g-=3*n;p.troops+=n;err(`Trained ${n} troops`)}
  else if(d.t==='chat'){const t=now();if(t-(w.ch||0)<800)return;w.ch=t;const m=clean(d.m,120);if(m)say(p.name,m)}
  else if(d.t==='march'){const{k,n}=d,x=d.tx,y=d.ty;
    if(!['gather','dragon','city'].includes(k)||![x,y,n].every(Number.isInteger)||x<0||y<0||x>=N||y>=N||n<1||n>p.troops)return err('Invalid march');
    if(Object.values(S.marches).filter(m=>m.u===id).length>=3)return err('Max 3 marches at once');
    const tl=tile(x,y);let tu='';
    if((k==='gather'&&tl.t!=='node')||(k==='dragon'&&tl.t!=='lair'))return err('Invalid target');
    if(k==='city'){const q=Object.values(S.players).find(q=>q.x===x&&q.y===y);
      if(!q||q.id===id)return err('Invalid target');if(q.shield>now())return err('Target is under newbie shield');
      tu=q.id;tell(tu,`⚠ ${p.name} is marching on your keep!`)}
    const dur=Math.max(3000,Math.hypot(x-p.x,y-p.y)*1500),mid=id+now();
    p.troops-=n;S.marches[mid]={id:mid,u:id,n:p.name,tag:p.tag,fx:p.x,fy:p.y,tx:x,ty:y,t0:now(),t1:now()+dur,tr:n,ret:0,k,tu,loot:{}};
    err(`March sent (${Math.round(dur/1000)}s each way)`)}
}

const server=http.createServer((q,r)=>{r.writeHead(200);r.end('Dragon Realms server OK')});
const wss=new WebSocketServer({server,maxPayload:2048,verifyClient:i=>!process.env.ORIGIN||i.origin===process.env.ORIGIN});
wss.on('connection',w=>{
  w.win=0;w.cnt=0;
  w.on('message',b=>{const t=now();if(t-w.win>1000){w.win=t;w.cnt=0}if(++w.cnt>20)return;
    let d;try{d=JSON.parse(b)}catch{return}if(d&&typeof d==='object')handle(w,d)});
  w.on('close',()=>{const s=conns.get(w.id);if(s){s.delete(w);if(!s.size)conns.delete(w.id)}});
  send(w,{t:'state',now:now(),s:S});
});
setInterval(()=>{const t=now();
  for(const id in S.marches){const m=S.marches[id];if(t<m.t1)continue;m.ret?home(m):arrive(m);dirty=1}
  if(dirty){dirty=0;const j=JSON.stringify({t:'state',now:t,s:S});wss.clients.forEach(w=>w.readyState===1&&w.send(j))}},250);
setInterval(()=>{const t=now();for(const k in S.taken)if(S.taken[k].until<t)delete S.taken[k];
  for(const k in S.lairs)if(S.lairs[k].hp<=0&&S.lairs[k].until<t)delete S.lairs[k]},30000);
setInterval(()=>wss.clients.forEach(w=>w.ping()),25000);
const save=()=>{try{fs.writeFileSync(FILE+'.tmp',JSON.stringify(S));fs.renameSync(FILE+'.tmp',FILE)}catch(e){console.error(e)}};
setInterval(save,10000);['SIGTERM','SIGINT'].forEach(s=>process.on(s,()=>{save();process.exit()}));
server.listen(PORT,()=>console.log('Dragon Realms server on :'+PORT));
