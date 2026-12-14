const $=id=>document.getElementById(id);
const ui={panel:$('duo-dialog'),open:$('duo-open'),close:$('duo-close'),name:$('duo-heading'),desc:$('duo-desc'),create:$('duo-new'),join:$('duo-join'),linkbox:$('duo-invite'),link:$('duo-link'),copy:$('duo-copy'),players:$('duo-players'),you:$('duo-you'),other:$('duo-friend'),ready:$('duo-ready'),rematch:$('duo-rematch'),msg:$('duo-state'),hud:$('duo-race-hud'),race:$('duo-race-status'),gap:$('duo-gap'),progress:$('duo-progress'),quit:$('duo-quit')};
const token=/^[0-9a-f]{32}$/;
const relay=document.querySelector('meta[name=roadster-race-relay]')?.content;
const root=relay?new URL('/api/race/rooms',relay):new URL('./api/race/rooms',location.href);
const getInvite=()=>new URLSearchParams(location.hash.slice(1)).get('race');
const putInvite=id=>{const url=new URL(location.href);url.hash=id?'race='+id:'';history.replaceState(null,'',url);};
const link=id=>{const u=new URL(location.href);u.hash='race='+id;return u.href;};
const game=()=>window.__roadsterDuo;
let session=null,room=null,rawInvite=token.test(getInvite()??'')?getInvite():null, generation=0;
let stage='idle',seq=0,timer=0,offset=0,lastRemoteAt=0,lastRemoteSeq=-1, busy=false,stopped=false;
const show=(n,value)=>{n.hidden=!value;};
const text=(n,t)=>{if(n.textContent!==t)n.textContent=t;};
const msg=t=>text(ui.msg,t);
function localGet(id){try{const x=JSON.parse(sessionStorage.getItem('duo:'+id));return token.test(x?.key??'')&&[0,1].includes(x.seat)?x:null;}catch{return null;}}
function save(){try{sessionStorage.setItem('duo:'+session.room,JSON.stringify(session));}catch{}}
function forget(){try{if(session)sessionStorage.removeItem('duo:'+session.room);}catch{}}
async function call(suffix,payload={},key){
 const url=new URL(root); if(suffix)url.pathname+='/'+suffix;
 const ts=Date.now(),ctl=new AbortController();const guard=setTimeout(()=>ctl.abort(),6500);
 try{
  const res=await fetch(url,{method:'POST',headers:{'content-type':'application/json',...(key?{authorization:'Bearer '+key}:{})},body:JSON.stringify(payload),signal:ctl.signal,cache:'no-store',credentials:'same-origin'});
  const p=await res.json();if(!res.ok)throw Object.assign(new Error(p.error||'Race service unavailable.'),{status:res.status});
  if(Number.isFinite(p.now))offset=p.now-(ts+Date.now())/2;return p;
 }finally{clearTimeout(guard);}
}
function panel(){
 if(!ui.panel.open)ui.panel.showModal();
}
function present(){
 const active=!!session&&!!room;
 show(ui.create,!active&&!rawInvite);
 show(ui.join,!active&&!!rawInvite);
 show(ui.linkbox,active&&session.seat===0&&!room.start);
 show(ui.players,active);
 show(ui.ready,active&&!room.start&&!room.result);
 show(ui.rematch,active&&!!room.result&&session.seat===0);
 show(ui.hud,active&&stage==='running');
 if(active){
  if(ui.link.value!==link(session.room))ui.link.value=link(session.room);
  text(ui.you,room.ready?'You · ready':'You');
  text(ui.other,!room.otherPresent?'Waiting for friend':!room.peerOnline?'Friend disconnected':room.otherReady?'Friend · ready':'Friend joined');
  ui.ready.disabled=!room.otherPresent||!room.peerOnline||room.ready||!game()||busy;
  text(ui.ready,room.ready?'Waiting for friend':'Ready to drive');
  ui.rematch.disabled=busy;
 }
 if(room?.result){
  const label=room.result.winner===null?'Draw':room.result.winner===session.seat?'You win':'Friend wins';
  text(ui.name,label);
  text(ui.desc,room.result.reason==='finish'?'First to finish the 800 m sprint.':room.result.reason==='crash'?'One driver crashed out.':room.result.reason==='disconnect'?'One driver lost their connection.':room.result.reason==='forfeit'?'One driver left the race.':'Race decided by distance.');
  msg(session.seat===0?'Start a rematch or close the room.':'Waiting for the host to start a rematch.');
 }else{
  text(ui.name,'Race a friend');
  text(ui.desc,rawInvite&&!active?'A friend invited you to an 800 m sprint.':'Two drivers. An 800 m coastal sprint. Share one invite link.');
  if(room?.start&&stage!=='running')msg('Get ready…');
  else if(active&&!room.start&&room.otherPresent&&!game())msg('Waiting for the game’s 3D renderer to load…');
  else if(active&&!room.start&&!room.otherPresent)msg('Send the invite to one friend.');
  else if(active&&!room.start)msg('Both players must tap Ready.');
 }
}
function setView(p){
 const changed=room&&p.round!==room.round;
 room=p;
 if(changed){stage='lobby';seq=0;lastRemoteSeq=-1;lastRemoteAt=0;game()?.finish();if(session){session.driving=false;save();}panel();}
 if(room.opponent&&room.opponent.seq!==lastRemoteSeq){lastRemoteSeq=room.opponent.seq;lastRemoteAt=performance.now()-room.opponent.age;}
 if(room.result&&!stopped){stopped=true;stage='result';game()?.stop();panel();}
 if(changed)stopped=false;
 present();
}
function schedule(ms){
 clearTimeout(timer);
 const mark=generation;
 timer=setTimeout(()=>tick(mark),ms);
}
async function tick(mark){
 if(mark!==generation||!session)return;
 if(busy){schedule(200);return;}
 try{
  let p=null;
  if(stage==='running'&&!room?.result&&game()){
   const s=game().snap();
   if([s.s,s.x,s.y,s.v,s.roll].every(Number.isFinite))p={seq:seq++,s:s.s,x:s.x,y:s.y,v:s.v,roll:s.roll,ended:s.ended};
  }
  const packet=await call(session.room+'/sync',{round:room?.round,p},session.key);
  if(mark!==generation)return;
  if(session.driving&&stage==='lobby'&&packet.start&&!packet.result){await close(true);panel();msg('That race ended when this tab reloaded. Create a new room for a rematch.');return;}
  setView(packet);schedule(room.start&&!room.result?230:850);
 }catch(e){
  if(mark!==generation)return;
  if(e.status===403||e.status===404){await close(false);panel();msg(e.message);return;}
  if(stage==='running')text(ui.gap,'Reconnecting…');else msg(e.status?e.message:'Connection interrupted. Reconnecting…');
  schedule(700);
 }
}
function animate(){
 if(session&&room?.start&&!room.result&&(stage==='lobby'||stage==='countdown')){
  const left=room.start-(Date.now()+offset);
  if(left>0){stage='countdown';msg('Starting in '+Math.ceil(left/1000)+'…');}
  else if(game()){
   game().start();stage='running';session.driving=true;save();if(ui.panel.open)ui.panel.close();present();
   text(ui.race,'800 m SPRINT');schedule(0);
  }
 }
 if(stage==='running'&&game()){
  const m=game().snap(),dist=Math.round(m.s);
  ui.progress.value=Math.min(800,dist);
  const p=room?.opponent;
  let lead=p?Math.round(m.s-p.s):null;
  text(ui.gap,!room?.peerOnline?'Friend offline':lead===null?'Syncing opponent…':Math.abs(lead)<3?'Neck and neck':lead>0?'Ahead '+lead+' m':'Behind '+(-lead)+' m');
 }
 requestAnimationFrame(animate);
}
window.__roadsterDuoTick=(dt)=>{
 if(stage!=='running'||!room?.opponent||!game()){game()?.draw(null,dt);return;}
 const p=room.opponent,age=Math.min(.32,Math.max(0,(performance.now()-lastRemoteAt)/1000));
 const online=room.peerOnline&&performance.now()-lastRemoteAt<2800;
 game().draw(online?{...p,s:p.s+(p.ended?0:p.v*age)}:null,dt);
};
function begin(id,p){
 session={room:id,key:p.key,seat:p.seat};
 room=p;save();putInvite(id);stage='lobby';game()?.lobby();seq=0;stopped=false;lastRemoteSeq=-1;present();schedule(170);
}
async function action(mode){
 if(busy)return;busy=true;const mark=generation;
 const b=mode==='new'?ui.create:ui.join;b.disabled=true;
 try{
  const p=await call(mode==='new'?'':rawInvite+'/join');
  if(mark!==generation)return;
  begin(p.room,p);msg(mode==='new'?'Room created. Share the invite.':'Joined. Tap Ready when you’re set.');
 }catch(e){if(mark===generation)msg(e.status?e.message:'Couldn’t reach the race server. Try again.');}
 finally{busy=false;b.disabled=false;if(session)present();}
}
async function control(mode){
 if(!session||busy)return;
 busy=true;const mark=generation;present();
 try{
  if(mode==='ready')game()?.unlock();
  const p=await call(session.room+'/sync',{round:room.round,[mode]:true},session.key);
  if(mark===generation)setView(p);
 }catch(e){if(mark===generation)msg(e.status?e.message:'Connection interrupted. Try again.');}
 finally{busy=false;present();}
}
async function close(notify=true){
 const prev=session,info=room;
 generation++;clearTimeout(timer);stage='idle';game()?.finish();forget();session=null;room=null;rawInvite=null;stopped=false;putInvite(null);
 if(ui.panel.open)ui.panel.close();present();
 if(notify&&prev){
  call(prev.room+'/sync',{round:info?.round,leave:true},prev.key).catch(()=>{});
 }
}
ui.open.onclick=()=>{panel();present();};
ui.close.onclick=()=>close();
ui.panel.addEventListener('cancel',e=>{e.preventDefault();close();});
ui.create.onclick=()=>action('new');ui.join.onclick=()=>action('join');
ui.ready.onclick=()=>control('ready');ui.rematch.onclick=()=>control('rematch');
ui.quit.onclick=()=>close();
ui.copy.onclick=async()=>{
 try{await navigator.clipboard.writeText(ui.link.value);msg('Invite copied. Send it to your friend.');}
 catch{ui.link.select();msg('Select and copy the invite link.');}
};
if(rawInvite){
 panel();
 const saved=localGet(rawInvite);
 if(saved){session={room:rawInvite,...saved};stage='lobby';schedule(50);}
 present();
}
window.addEventListener('keydown',e=>{
 if(ui.panel.open&&e.code==='Space'&&!['BUTTON','INPUT'].includes(e.target?.tagName)){e.stopImmediatePropagation();e.preventDefault();}
 if(stage==='running'&&['Escape','KeyP'].includes(e.code)){e.stopImmediatePropagation();e.preventDefault();}
},true);
document.addEventListener('click',e=>{
 if(stage==='running'&&e.target.closest?.('#bP,#again,#restart,#quit')){e.preventDefault();e.stopImmediatePropagation();}
},true);
setTimeout(()=>{if(ui.panel.open&&!game()&&(!session||!room?.start))msg('3D game not ready. If this persists, use a WebGL-enabled browser.');},14000);
setInterval(()=>{if(room&&!room.start&&!room.result&&ui.panel.open)present();},650);
requestAnimationFrame(animate);
