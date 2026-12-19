'use strict';
/* THE LAST DOOR - original first-person horror. All art/audio procedural.
   Arif / The Ghost (Ananya) / the Chowdhury mansion. Two floors + cellar.
   Three.js r128 (MIT). Blueprint upgrade round (held build). */
const $=id=>document.getElementById(id);
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const lerp=(a,b,t)=>a+(b-a)*t;
const dist2D=(a,b)=>Math.hypot(a.x-b.x,a.z-b.z);
const rand=(a,b)=>a+Math.random()*(b-a);
const FH=3.4; // first-floor height; ground y=0, first floor y=FH, cellar z>50 y=0

/* ---------------- difficulty ---------------- */
const DIFF={
 easy:  {sight:13, hear:11, search:14, chaseMem:9,  keeperSpeed:2.0,  chaseSpeed:3.1,  battDrain:0.55, hints:true,  label:'Easy'},
 medium:{sight:16, hear:15, search:24, chaseMem:14, keeperSpeed:2.3,  chaseSpeed:3.5,  battDrain:0.85, hints:true,  label:'Medium'},
 hard:  {sight:19, hear:18, search:36, chaseMem:20, keeperSpeed:2.6,  chaseSpeed:3.9,  battDrain:1.25, hints:false, label:'Hard'}
};

/* ---------------- game state ---------------- */
const G={
 mode:'menu', diff:'medium', started:false,
 player:{pos:null,yaw:Math.PI,pitch:0,health:100,stamina:100,battery:100,flash:false,hasFlash:false,crouch:false,hidden:null,noise:0,speedNow:0,bobT:0,stepAcc:0,matches:12,matchT:0},
 inv:{}, flags:{}, puzzles:{}, clues:{}, visited:{}, checkpoint:{x:0,y:0,z:12.7,yaw:0,area:'Entrance Hall'},
 objective:'', area:'Entrance Hall', time:0, valveTimer:-1, bellSeq:[], symbolSeq:[], bookSeq:[], musicSeq:[], musicPlayed:false,
 settings:{sens:1,music:0.7,sfx:0.9,amb:0.8,bright:1,bob:true,body:true},
 keeperActive:false
};
function has(id){return (G.inv[id]||0)>0;}
function give(id,n){G.inv[id]=(G.inv[id]||0)+(n||1); toast('Picked up: '+ITEMS[id].name); onKeyPickup(id);}
function take(id,n){G.inv[id]=Math.max(0,(G.inv[id]||0)-(n||1));}

const ITEMS={
 flashlight:{name:'Flashlight',desc:'Battery-powered. F toggles it.'},
 matches:{name:'Matches',desc:'Strike with M. A small flame, briefly.'},
 battery:{name:'AA Battery',desc:'Restores flashlight charge.',use:'battery'},
 brassKey:{name:'Brass Entrance Key',desc:'Opens the door from the Entrance Hall.'},
 silverKey:{name:'Silver Cellar Key',desc:'Opens the cellar stair door in the Kitchen.'},
 fuse:{name:'Fuse',desc:'For the fuse box in the Storage Room.'},
 diary:{name:"Ananya's Diary",desc:'Her own hand. A truth clue.'},
 labNote:{name:'Cellar Note',desc:'What was done below the house. A truth clue.'},
 record1:{name:'Family Record',desc:'The Chowdhury family book. A truth clue.'},
 record2:{name:'Hidden Letter',desc:'Never sent. A truth clue.'},
 photo:{name:'Family Photograph',desc:'The Chowdhurys, 1962. One face scratched out.'},
 bell:{name:'Brass Bell',desc:'It called the house to dinner. One of the ritual objects.'},
 candle:{name:'Black Candle',desc:'One of the ritual objects.'},
 gear:{name:'Iron Gear',desc:'Heavy. It fits a crank shaft.'},
 crankHandle:{name:'Crank Handle',desc:'Useless alone — it needs its gear.'},
 crank:{name:'Assembled Crank',desc:'Gear and handle, whole again.'},
 bandage:{name:'Bandage',desc:'Restores health.',use:'bandage'},
 chalice:{name:'Silver Chalice',desc:'Tarnished. One of the ritual objects.'}
};

/* ---------------- procedural audio (fallback; audio-v2.js overrides) ---------------- */
const AU={ctx:null};
function audioInit(){
 if(AU.ctx)return;
 const C=new (window.AudioContext||window.webkitAudioContext)(); AU.ctx=C;
 AU.master=C.createGain(); AU.master.gain.value=1; AU.master.connect(C.destination);
 AU.music=C.createGain(); AU.sfx=C.createGain(); AU.amb=C.createGain();
 [AU.music,AU.sfx,AU.amb].forEach(g=>g.connect(AU.master));
 applyVolumes();
 const drone=C.createOscillator(),dg=C.createGain(),df=C.createBiquadFilter();
 drone.type='sine'; drone.frequency.value=52; df.type='lowpass'; df.frequency.value=160; dg.gain.value=0.055;
 drone.connect(df); df.connect(dg); dg.connect(AU.amb); drone.start();
 const drone2=C.createOscillator(),dg2=C.createGain();
 drone2.type='triangle'; drone2.frequency.value=78.5; dg2.gain.value=0.02;
 drone2.connect(dg2); dg2.connect(AU.amb); drone2.start();
 const nb=noiseBuffer(4),ns=C.createBufferSource(),nf=C.createBiquadFilter(),ng=C.createGain(),lfo=C.createOscillator(),lg=C.createGain();
 ns.buffer=nb; ns.loop=true; nf.type='bandpass'; nf.frequency.value=420; nf.Q.value=0.6; ng.gain.value=0.028;
 lfo.frequency.value=0.07; lg.gain.value=0.016; lfo.connect(lg); lg.connect(ng.gain);
 ns.connect(nf); nf.connect(ng); ng.connect(AU.amb); ns.start(); lfo.start();
 if(typeof installPhysicalAudio==='function')installPhysicalAudio();
}
function noiseBuffer(sec){const C=AU.ctx,b=C.createBuffer(1,C.sampleRate*sec,C.sampleRate),d=b.getChannelData(0);
 for(let i=0;i<d.length;i++)d[i]=Math.random()*2-1; return b;}
function applyVolumes(){if(!AU.ctx)return;AU.music.gain.value=G.settings.music*0.9;AU.sfx.gain.value=G.settings.sfx;AU.amb.gain.value=G.settings.amb;}
function noteTone(freq,vol,bus,dur){
 if(!AU.ctx)return; const C=AU.ctx,t=C.currentTime;
 [1,2.76,5.4].forEach((m,i)=>{const o=C.createOscillator(),g=C.createGain();
  o.type='sine';o.frequency.value=freq*m;g.gain.setValueAtTime(vol/(i+1),t);
  g.gain.exponentialRampToValueAtTime(0.0001,t+(dur||1.8));o.connect(g);g.connect(bus||AU.sfx);o.start(t);o.stop(t+(dur||1.8)+0.1);});
}
function sfxNoise(dur,freq,vol,type){
 if(!AU.ctx)return;const C=AU.ctx,t=C.currentTime,s=C.createBufferSource(),f=C.createBiquadFilter(),g=C.createGain();
 s.buffer=noiseBuffer(dur+0.1);f.type=type||'lowpass';f.frequency.value=freq;
 g.gain.setValueAtTime(vol,t);g.gain.exponentialRampToValueAtTime(0.0001,t+dur);
 s.connect(f);f.connect(g);g.connect(AU.sfx);s.start(t);s.stop(t+dur+0.1);
}
function sfxTone(freq,dur,vol,type,slideTo){
 if(!AU.ctx)return;const C=AU.ctx,t=C.currentTime,o=C.createOscillator(),g=C.createGain();
 o.type=type||'sine';o.frequency.setValueAtTime(freq,t);
 if(slideTo)o.frequency.exponentialRampToValueAtTime(slideTo,t+dur);
 g.gain.setValueAtTime(vol,t);g.gain.exponentialRampToValueAtTime(0.0001,t+dur);
 o.connect(g);g.connect(AU.sfx);o.start(t);o.stop(t+dur+0.1);
}
const SFX={
 step(run,crouch){sfxNoise(0.11,crouch?260:(run?620:430),crouch?0.03:(run?0.16:0.085));},
 keeperStep(vol){sfxNoise(0.2,900,vol*0.05,'bandpass');},
 door(){sfxTone(96,0.65,0.10,'sawtooth',58);sfxNoise(0.4,900,0.035,'bandpass');},
 locked(){sfxTone(150,0.13,0.13,'square',110);setTimeout(()=>sfxTone(130,0.13,0.11,'square',95),130);},
 unlock(){sfxTone(2100,0.09,0.08,'sine');setTimeout(()=>sfxTone(1300,0.16,0.12,'sine',700),100);sfxNoise(0.12,1800,0.06,'highpass');},
 pickup(){noteTone(880,0.10,AU.sfx,0.7);},
 paper(){sfxNoise(0.28,2600,0.06,'highpass');},
 click(){sfxTone(1600,0.06,0.08,'sine');},
 success(){[523.25,659.25,783.99].forEach((f,i)=>setTimeout(()=>noteTone(f,0.13,AU.sfx,1.6),i*150));},
 fail(){sfxTone(196,0.5,0.14,'triangle',147);},
 stinger(){[110,116.5,220,466].forEach(f=>sfxTone(f,1.5,0.16,'sawtooth',f*0.94));sfxNoise(0.9,2400,0.12,'highpass');},
 heart(intensity){sfxTone(58,0.16,0.35*intensity,'sine',40);setTimeout(()=>sfxTone(52,0.13,0.25*intensity,'sine',38),190);},
 bell(){noteTone(1567,0.20,AU.sfx,2.6);noteTone(2093,0.08,AU.sfx,1.8);},
 valve(){sfxNoise(0.5,700,0.10,'bandpass');sfxTone(240,0.45,0.06,'triangle',180);},
 power(){sfxTone(50,1.2,0.20,'sawtooth',100);setTimeout(()=>sfxTone(120,0.8,0.08,'sine'),250);},
 hum(vol){ if(vol<0.02)return; const seq=[440,523.25,493.88,440,392,329.63];
   const f=seq[Math.floor(G.time*0.7)%seq.length]; sfxTone(f,1.1,vol*0.10,'sine'); },
 whisper(vol){sfxNoise(1.4,1800,vol*0.10,'bandpass');},
 scream(vol){sfxTone(900,1.2,vol*0.22,'sawtooth',1600);sfxNoise(1.1,2600,vol*0.12,'bandpass');},
 ghostAppear(vol){sfxNoise(0.7,1200,vol*0.12,'bandpass');sfxTone(587,1.0,vol*0.10,'sine',622);},
 envCreak(vol){sfxTone(rand(60,100),1.1,vol*0.08,'sawtooth',rand(45,70));},
 distantThud(vol){sfxTone(64,0.5,vol*0.22,'sine',38);},
 clockTick(vol){sfxNoise(0.04,2200,vol*0.14,'highpass');},
 lightSwitch(on){sfxNoise(0.05,on?3200:2100,0.12,'highpass');},
 pictureFall(){sfxNoise(0.3,700,0.2);sfxNoise(0.5,3600,0.08,'highpass');},
 rockingChair(vol){sfxTone(80,0.8,vol*0.07,'sawtooth',60);}
};

/* ---------------- canvas textures ---------------- */
function makeTex(w,h,fn,rx,ry){
 const c=document.createElement('canvas');c.width=w;c.height=h;fn(c.getContext('2d'),w,h);
 const t=new THREE.CanvasTexture(c);t.wrapS=t.wrapT=THREE.RepeatWrapping;t.repeat.set(rx||1,ry||1);
 t.encoding=THREE.sRGBEncoding;return t;
}
function grain(x,w,h,n,alpha){for(let i=0;i<n;i++){x.fillStyle=`rgba(${Math.random()<0.5?0:255},${Math.random()<0.5?0:245},230,${Math.random()*alpha})`;
 x.fillRect(Math.random()*w,Math.random()*h,rand(1,3),rand(1,3));}}
function cracks(x,w,h,n){x.strokeStyle='rgba(18,14,10,.55)';for(let i=0;i<n;i++){x.lineWidth=rand(0.6,1.6);
 x.beginPath();let px=Math.random()*w,py=Math.random()*h*0.5;x.moveTo(px,py);
 for(let s=0;s<7;s++){px+=rand(-26,26);py+=rand(8,34);x.lineTo(px,py);}x.stroke();}}
const TEX={};
function buildTextures(){
 TEX.wallpaper=makeTex(256,256,(x,w,h)=>{x.fillStyle='#4a4034';x.fillRect(0,0,w,h);
  for(let i=0;i<w;i+=32){x.fillStyle=i%64?'#54483a':'#41382c';x.fillRect(i,0,16,h);
   x.fillStyle='rgba(190,160,100,.20)';x.fillRect(i+14,0,2,h);}
  for(let i=0;i<26;i++){x.fillStyle='rgba(20,16,10,.10)';x.beginPath();x.ellipse(Math.random()*w,Math.random()*h,rand(4,16),rand(8,26),0,0,7);x.fill();}
  cracks(x,w,h,4);grain(x,w,h,900,0.05);},3,1.4);
 TEX.wallDark=makeTex(256,256,(x,w,h)=>{x.fillStyle='#332c24';x.fillRect(0,0,w,h);
  for(let i=0;i<w;i+=32){x.fillStyle=i%64?'#3a322a':'#2b251e';x.fillRect(i,0,16,h);}
  cracks(x,w,h,5);grain(x,w,h,1100,0.06);},3,1.4);
 TEX.plaster=makeTex(256,256,(x,w,h)=>{x.fillStyle='#6e6353';x.fillRect(0,0,w,h);
  for(let i=0;i<40;i++){x.fillStyle=`rgba(${Math.random()<0.5?40:150},${120},90,.10)`;
   x.beginPath();x.ellipse(Math.random()*w,Math.random()*h,rand(8,42),rand(6,30),rand(0,3),0,7);x.fill();}
  for(let i=0;i<14;i++){x.fillStyle='rgba(24,20,14,.22)';x.fillRect(Math.random()*w,0,rand(2,7),rand(30,150));}
  cracks(x,w,h,9);grain(x,w,h,1600,0.08);},4,2);
 TEX.woodFloor=makeTex(256,256,(x,w,h)=>{x.fillStyle='#4d3822';x.fillRect(0,0,w,h);
  for(let y=0;y<h;y+=42){x.fillStyle=['#573f27','#48331f','#513a24'][(y/42)%3|0];x.fillRect(0,y,w,40);
   x.fillStyle='rgba(0,0,0,.55)';x.fillRect(0,y+40,w,2);
   for(let i=0;i<34;i++){x.strokeStyle='rgba(30,20,10,.35)';x.beginPath();const yy=y+Math.random()*38;
    x.moveTo(0,yy);x.bezierCurveTo(w*0.3,yy+rand(-3,3),w*0.7,yy+rand(-3,3),w,yy);x.stroke();}
   x.fillStyle='rgba(0,0,0,.5)';x.fillRect(((y*7)%w),y,2,40);}
  grain(x,w,h,500,0.04);},4,4);
 TEX.tile=makeTex(256,256,(x,w,h)=>{x.fillStyle='#5c6158';x.fillRect(0,0,w,h);
  for(let i=0;i<=4;i++){for(let j=0;j<=4;j++){x.fillStyle=(i+j)%2?'#666b60':'#565b52';x.fillRect(i*64+2,j*64+2,60,60);}}
  cracks(x,w,h,3);grain(x,w,h,1600,0.09);},3,3);
 TEX.carpet=makeTex(256,256,(x,w,h)=>{x.fillStyle='#4c1f22';x.fillRect(0,0,w,h);
  x.strokeStyle='rgba(200,160,90,.5)';x.lineWidth=4;x.strokeRect(14,14,w-28,h-28);
  x.strokeStyle='rgba(200,160,90,.28)';x.strokeRect(34,34,w-68,h-68);
  for(let i=0;i<8;i++)for(let j=0;j<8;j++){x.save();x.translate(32+i*28,32+j*28);x.rotate(Math.PI/4);
   x.fillStyle='rgba(200,160,90,.20)';x.fillRect(-6,-6,12,12);x.restore();}
  grain(x,w,h,2200,0.07);},2,2);
 TEX.stone=makeTex(256,256,(x,w,h)=>{x.fillStyle='#33322f';x.fillRect(0,0,w,h);
  for(let y=0;y<h;y+=52){const off=(y/52)%2?42:0;for(let xx=-1;xx<4;xx++){
   x.fillStyle=['#3b3a36','#2e2d2a','#403f3a'][(xx+y)%3<0?0:(xx+y)%3];x.fillRect(xx*84+off+3,y+3,78,46);}}
  grain(x,w,h,2400,0.10);},3,1.4);
 TEX.wood=makeTex(256,256,(x,w,h)=>{x.fillStyle='#4a3420';x.fillRect(0,0,w,h);
  for(let i=0;i<70;i++){x.strokeStyle=`rgba(${Math.random()<0.5?20:110},${60},30,.35)`;x.beginPath();
   const yy=Math.random()*h;x.moveTo(0,yy);x.bezierCurveTo(w*.3,yy+rand(-5,5),w*.7,yy+rand(-5,5),w,yy);x.stroke();}
  grain(x,w,h,500,0.04);},1,1);
 TEX.paper=makeTex(128,160,(x,w,h)=>{x.fillStyle='#d9cba6';x.fillRect(0,0,w,h);
  x.strokeStyle='rgba(70,55,35,.75)';for(let y=26;y<h-14;y+=13){x.beginPath();x.moveTo(13,y);
   x.lineTo(w-13-rand(0,34),y+rand(-1.5,1.5));x.stroke();}grain(x,w,h,300,0.08);});
 TEX.books=makeTex(256,128,(x,w,h)=>{x.fillStyle='#241a10';x.fillRect(0,0,w,h);
  const cols=['#6b2d28','#2d4a5e','#5e4a22','#3d5a34','#54406e','#7a5a30','#402e2e','#2e5248'];
  let xx=2;while(xx<w-10){const bw=rand(9,20);x.fillStyle=cols[Math.random()*cols.length|0];
   x.fillRect(xx,rand(4,16),bw,h-14);x.fillStyle='rgba(220,190,120,.65)';x.fillRect(xx+2,20,bw-4,3);
   x.fillRect(xx+2,h-24,bw-4,3);xx+=bw+2;}grain(x,w,h,400,0.05);},2,1);
 TEX.web=makeTex(256,256,(x,w,h)=>{x.clearRect(0,0,w,h);
  x.strokeStyle='rgba(220,225,235,.5)';x.lineWidth=1;
  for(let i=0;i<=8;i++){const a=i/8*Math.PI/2;x.beginPath();x.moveTo(0,0);
   x.lineTo(Math.cos(a)*w,Math.sin(a)*h);x.stroke();}
  for(let r=22;r<w;r+=24){x.beginPath();
   for(let i=0;i<=8;i++){const a=i/8*Math.PI/2,rr=r*(0.92+0.08*Math.sin(i*2.1));
    const px=Math.cos(a)*rr,py=Math.sin(a)*rr;i?x.lineTo(px,py):x.moveTo(px,py);}x.stroke();}});
 TEX.brokenGlass=makeTex(128,192,(x,w,h)=>{x.fillStyle='#0a1018';x.fillRect(0,0,w,h);
  x.fillStyle='rgba(140,175,215,.20)';x.beginPath();x.moveTo(0,0);x.lineTo(w*0.7,0);
  x.lineTo(w*0.45,h*0.4);x.lineTo(w*0.2,h*0.25);x.lineTo(0,h*0.5);x.closePath();x.fill();
  x.strokeStyle='rgba(190,215,245,.55)';x.lineWidth=1.4;
  for(let i=0;i<9;i++){x.beginPath();x.moveTo(w*0.45,h*0.4);
   x.lineTo(rand(0,w),rand(0,h));x.stroke();}
  grain(x,w,h,200,0.05);});
 TEX.grass=makeTex(256,256,(x,w,h)=>{x.fillStyle='#1c2416';x.fillRect(0,0,w,h);
  for(let i=0;i<2600;i++){x.strokeStyle=`rgba(${40+Math.random()*40},${70+Math.random()*50},30,.7)`;
   const px=Math.random()*w,py=Math.random()*h;x.beginPath();x.moveTo(px,py);
   x.lineTo(px+rand(-3,3),py-rand(4,11));x.stroke();}
  grain(x,w,h,700,0.06);},10,10);
 buildPictureTextures();
}
/* The five blueprint wall pictures, canvas-painted. */
function figurePaint(x,cx,cy,s,dress,skin,hair){
 x.fillStyle=dress;x.beginPath();x.moveTo(cx-26*s,cy+86*s);x.lineTo(cx-11*s,cy+6*s);
 x.lineTo(cx+11*s,cy+6*s);x.lineTo(cx+26*s,cy+86*s);x.closePath();x.fill();
 x.fillStyle=skin;x.beginPath();x.ellipse(cx,cy-14*s,13*s,17*s,0,0,7);x.fill();
 x.fillStyle=hair;x.beginPath();x.ellipse(cx,cy-24*s,15*s,13*s,0,Math.PI,0);x.fill();
 x.fillRect(cx-16*s,cy-24*s,7*s,44*s);x.fillRect(cx+9*s,cy-24*s,7*s,44*s);
}
function buildPictureTextures(){
 const sepia=(x,w,h)=>{const g=x.createRadialGradient(w/2,h/2,40,w/2,h/2,w*0.85);
  g.addColorStop(0,'#4d4232');g.addColorStop(1,'#171208');x.fillStyle=g;x.fillRect(0,0,w,h);};
 // 1. Old family portrait (dining, fuse behind it)
 TEX.picFamily=makeTex(320,256,(x,w,h)=>{sepia(x,w,h);
  x.fillStyle='#241a10';x.fillRect(0,h-52,w,52);
  figurePaint(x,86,104,1.05,'#2c2c34','#c8a888','#14100c');
  figurePaint(x,160,96,1.15,'#5e2430','#d8b898','#0d0a08');
  figurePaint(x,232,104,1.05,'#33302a','#c8a888','#1a140e');
  figurePaint(x,160,150,0.62,'#d8d2c2','#e0c0a0','#0d0a08');
  x.strokeStyle='rgba(10,8,6,.9)';x.lineWidth=3;
  for(let i=0;i<12;i++){x.beginPath();x.moveTo(160+rand(-16,16),80+rand(-14,14));
   x.lineTo(160+rand(-16,16),80+rand(-14,14));x.stroke();}
  grain(x,w,h,1100,0.07);});
 // 2. Mysterious woman (dressing room) — eyes follow: 3 variants
 const woman=(eyeDx)=>makeTex(256,320,(x,w,h)=>{
  x.fillStyle='#100d14';x.fillRect(0,0,w,h);
  const g=x.createRadialGradient(w/2,130,20,w/2,160,190);
  g.addColorStop(0,'rgba(120,105,80,.85)');g.addColorStop(1,'rgba(10,8,12,0)');
  x.fillStyle=g;x.fillRect(0,0,w,h);
  figurePaint(x,128,150,1.9,'#cfc8b8','#e6dcc8','#050505');
  x.fillStyle='#050505';x.beginPath();x.moveTo(96,52);x.quadraticCurveTo(128,30,160,52);
  x.lineTo(168,240);x.lineTo(140,240);x.lineTo(132,110);x.lineTo(116,240);x.lineTo(88,240);
  x.closePath();x.fill();
  x.fillStyle='#0a0a0c';
  x.beginPath();x.ellipse(112+eyeDx,104,7,9,0,0,7);x.fill();
  x.beginPath();x.ellipse(144+eyeDx,104,7,9,0,0,7);x.fill();
  x.fillStyle='rgba(230,225,210,.85)';
  x.beginPath();x.arc(112+eyeDx*1.6,102,1.8,0,7);x.fill();
  x.beginPath();x.arc(144+eyeDx*1.6,102,1.8,0,7);x.fill();
  x.fillStyle='rgba(90,40,40,.8)';x.fillRect(120,138,16,3);
  grain(x,w,h,1000,0.06);});
 TEX.picWomanC=woman(0);TEX.picWomanL=woman(-4);TEX.picWomanR=woman(4);
 // 3. Old mansion photograph (entrance hall)
 TEX.picMansion=makeTex(320,256,(x,w,h)=>{sepia(x,w,h);
  x.fillStyle='#8a7c5e';x.fillRect(0,0,w,120);
  x.fillStyle='#3a3226';x.fillRect(0,180,w,76);
  x.fillStyle='#5e5340';x.fillRect(60,70,200,118);
  x.fillStyle='#2e2820';x.beginPath();x.moveTo(48,72);x.lineTo(160,26);x.lineTo(272,72);x.fill();
  x.fillStyle='#241e16';
  for(let i=0;i<5;i++){x.fillRect(78+i*38,86,20,30);x.fillRect(78+i*38,132,20,34);}
  x.fillRect(146,138,28,50);
  x.fillStyle='#e8e2d2';x.beginPath();x.ellipse(198,100,6,11,0,0,7);x.fill();
  x.fillStyle='#0a0a0a';x.beginPath();x.ellipse(198,90,6,7,0,0,7);x.fill();
  x.fillStyle='rgba(240,230,200,.75)';x.font='15px Georgia';x.fillText('Chowdhury House — 1962',66,238);
  grain(x,w,h,1300,0.09);});
 // 4. Disturbing childhood photograph (child's room)
 TEX.picChild=makeTex(256,320,(x,w,h)=>{sepia(x,w,h);
  x.fillStyle='#2a2118';x.fillRect(0,h-70,w,70);
  figurePaint(x,84,120,1.25,'#33302a','#c8a888','#14100c');
  figurePaint(x,172,120,1.25,'#4a3040','#d8b898','#0d0a08');
  figurePaint(x,128,168,0.85,'#e2dccb','#e8dcc4','#050505');
  x.fillStyle='rgba(20,16,12,.55)';x.beginPath();x.ellipse(128,140,15,18,0,0,7);x.fill();
  x.fillStyle='#0a0a0c';
  x.beginPath();x.ellipse(122,138,3.4,4.6,0,0,7);x.fill();
  x.beginPath();x.ellipse(134,138,3.4,4.6,0,0,7);x.fill();
  grain(x,w,h,1200,0.08);});
 // 5. Damaged family photograph (master bedroom) — torn, she is cut out
 TEX.picDamaged=makeTex(320,256,(x,w,h)=>{sepia(x,w,h);
  x.fillStyle='#241a10';x.fillRect(0,h-52,w,52);
  figurePaint(x,80,104,1.05,'#2c2c34','#c8a888','#14100c');
  figurePaint(x,238,104,1.05,'#33302a','#c8a888','#1a140e');
  x.fillStyle='#0d0a06';x.beginPath();x.moveTo(128,40);x.lineTo(186,58);x.lineTo(176,150);
  x.lineTo(196,214);x.lineTo(122,214);x.lineTo(140,140);x.lineTo(118,84);x.closePath();x.fill();
  x.strokeStyle='rgba(220,205,170,.6)';x.lineWidth=2;x.stroke();
  cracks(x,w,h,3);grain(x,w,h,1500,0.09);});
 TEX.painting=makeTex(256,320,(x,w,h)=>{const g=x.createLinearGradient(0,0,0,h);
  g.addColorStop(0,'#2c2a33');g.addColorStop(1,'#17141c');x.fillStyle=g;x.fillRect(0,0,w,h);
  x.fillStyle='#0e0d12';x.fillRect(30,210,196,80);
  x.beginPath();x.moveTo(20,212);x.lineTo(128,140);x.lineTo(236,212);x.fill();
  x.fillStyle='#c9a24d';[[70,238],[118,238],[168,238],[118,196]].forEach(p=>x.fillRect(p[0],p[1],13,18));
  x.fillStyle='#e6ddc8';x.beginPath();x.arc(196,58,24,0,7);x.fill();
  x.fillStyle='#141118';x.beginPath();x.ellipse(128,300,34,52,0,0,7);x.fill();
  x.fillStyle='#d8c9a8';x.beginPath();x.arc(128,238,15,0,7);x.fill();
  grain(x,w,h,900,0.06);});
}

/* ---------------- three.js scene ---------------- */
let renderer,scene,camera,flashLight,ambLight,hemiLight,matchLight,candleLight;
const colliders=[];      // {minX,maxX,minZ,maxZ,y0,y1}
const interactables=[];  // {pos,radius,label,cond,action,enabled,prop,mesh,priority}
const doors=[];          // {pivot,col,knob,open,locked,keyId,name,angle,target,px,py,pz}
const dynLights=[];      // point lights with userData {base,room,on,flicker,kind,bulb}
const roomLights={};     // room name -> dynLight entry (switchable)
function initThree(){
 renderer=new THREE.WebGLRenderer({antialias:true,powerPreference:'high-performance'});
 renderer.setPixelRatio(Math.min(window.devicePixelRatio||1,1.25));
 renderer.setSize(innerWidth,innerHeight);
 renderer.shadowMap.enabled=true; renderer.shadowMap.type=THREE.PCFShadowMap;
 renderer.outputEncoding=THREE.sRGBEncoding;
 renderer.toneMapping=THREE.ACESFilmicToneMapping;
 renderer.toneMappingExposure=1.05;
 $('game').appendChild(renderer.domElement);
 scene=new THREE.Scene(); scene.background=new THREE.Color(0x04060a);
 scene.fog=new THREE.FogExp2(0x07090e,0.038);
 camera=new THREE.PerspectiveCamera(72,innerWidth/innerHeight,0.08,160);
 scene.add(camera);
 ambLight=new THREE.AmbientLight(0x2a3040,0.55); scene.add(ambLight);
 hemiLight=new THREE.HemisphereLight(0x39415a,0x14100c,0.35); scene.add(hemiLight);
 flashLight=new THREE.SpotLight(0xffe6b8,0,26,0.52,0.45,1.1);
 flashLight.castShadow=true; flashLight.shadow.mapSize.set(1024,1024);
 flashLight.shadow.bias=-0.0004; scene.add(flashLight); scene.add(flashLight.target);
 matchLight=new THREE.PointLight(0xff9a3c,0,7.5,1.8); scene.add(matchLight);
 candleLight=new THREE.PointLight(0xffa050,0,6.5,1.8); scene.add(candleLight);
 addEventListener('resize',()=>{camera.aspect=innerWidth/innerHeight;camera.updateProjectionMatrix();
  renderer.setSize(innerWidth,innerHeight);});
}
function mat(tex,color,rough){return new THREE.MeshStandardMaterial({map:tex||null,color:color||0xffffff,roughness:rough==null?0.92:rough,metalness:0.02});}
function box(w,h,d,material,x,y,z,parent){
 const m=new THREE.Mesh(new THREE.BoxGeometry(w,h,d),material);
 m.position.set(x,y,z); m.castShadow=false; m.receiveShadow=true;
 (parent||scene).add(m); return m;
}
function cyl(rt,rb,h,material,x,y,z,parent,seg){
 const m=new THREE.Mesh(new THREE.CylinderGeometry(rt,rb,h,seg||12),material);
 m.position.set(x,y,z); m.receiveShadow=true; (parent||scene).add(m); return m;
}
function addCollider(cx,cz,w,d,y0,y1){
 const c={minX:cx-w/2,maxX:cx+w/2,minZ:cz-d/2,maxZ:cz+d/2,
  y0:(y0==null?-1:y0),y1:(y1==null?99:y1)};
 colliders.push(c);return c;
}
function wallRun(x1,z1,x2,z2,material,yBase,h){
 const H=h||FH, yb=yBase||0, horiz=Math.abs(z2-z1)<0.01;
 const len=horiz?Math.abs(x2-x1):Math.abs(z2-z1);
 if(len<0.01)return;
 const cx=(x1+x2)/2,cz=(z1+z2)/2;
 const m=box(horiz?len:0.3,H,horiz?0.3:len,material,cx,yb+H/2,cz);
 m.castShadow=true;
 addCollider(cx,cz,horiz?len:0.3,horiz?0.3:len,yb,yb+H);
 return m;
}
function wallGap(x1,z1,x2,z2,material,gaps,yBase){
 const yb=yBase||0, horiz=Math.abs(z2-z1)<0.01;
 let pts=[horiz?x1:z1,horiz?x2:z2].sort((a,b)=>a-b);
 let segs=[[pts[0],pts[1]]];
 (gaps||[]).forEach(g=>{const out=[];segs.forEach(s=>{
   if(g-0.625>s[0])out.push([s[0],Math.min(s[1],g-0.625)]);
   if(g+0.625<s[1])out.push([Math.max(s[0],g+0.625),s[1]]);});segs=out;});
 segs.forEach(s=>{ if(s[1]-s[0]<0.05)return;
   if(horiz)wallRun(s[0],z1,s[1],z1,material,yb); else wallRun(x1,s[0],x1,s[1],material,yb); });
 (gaps||[]).forEach(g=>{ // lintel above door gap (door 2.2 high)
   if(horiz)box(1.25,FH-2.2,0.3,material,g,yb+2.2+(FH-2.2)/2,z1);
   else box(0.3,FH-2.2,1.25,material,x1,yb+2.2+(FH-2.2)/2,g);});
}
function addInteract(x,y,z,radius,label,action,cond){
 const it={pos:new THREE.Vector3(x,y,z),radius:radius,label:label,action:action,cond:cond||(()=>true),enabled:true};
 interactables.push(it); return it;
}
function toast(msg,long){
 const t=$('toast'); t.textContent=msg; t.style.opacity=1;
 clearTimeout(t._h); t._h=setTimeout(()=>t.style.opacity=0,long?5200:3000);
}
function setObjective(txt){G.objective=txt;$('objectiveText').textContent=txt;}

/* ---------------- floor plan ---------------- */
// fl: 0 ground, 1 first floor, 'b' cellar. y = floor base height.
const ROOMS=[
 {name:'Entrance Hall',x1:-10,x2:10,z1:8,z2:14,fl:0,floor:'woodFloor',wall:'wallpaper'},
 {name:'Living Room',x1:-18,x2:-10,z1:8,z2:14,fl:0,floor:'carpet',wall:'wallpaper'},
 {name:'Dining Room',x1:10,x2:18,z1:8,z2:14,fl:0,floor:'woodFloor',wall:'wallpaper'},
 {name:'Main Corridor',x1:-18,x2:18,z1:4,z2:8,fl:0,floor:'carpet',wall:'wallDark'},
 {name:'Staircase Hall',x1:-18,x2:-4,z1:-4,z2:4,fl:0,floor:'woodFloor',wall:'wallDark'},
 {name:'Inner Corridor',x1:-4,x2:4,z1:-14,z2:4,fl:0,floor:'woodFloor',wall:'wallDark'},
 {name:'Storage Room',x1:4,x2:10,z1:-4,z2:4,fl:0,floor:'tile',wall:'wallDark'},
 {name:'Kitchen',x1:10,x2:18,z1:-4,z2:4,fl:0,floor:'tile',wall:'wallDark'},
 {name:'Secret Room',x1:-18,x2:-4,z1:-14,z2:-4,fl:0,floor:'stone',wall:'stone'},
 {name:'Bathroom',x1:4,x2:10,z1:-14,z2:-4,fl:0,floor:'tile',wall:'tile'},
 {name:'Pantry',x1:10,x2:18,z1:-14,z2:-4,fl:0,floor:'tile',wall:'wallDark'},
 {name:'Master Bedroom',x1:-18,x2:-10,z1:8,z2:14,fl:1,floor:'carpet',wall:'wallpaper'},
 {name:'Upper Gallery',x1:-10,x2:10,z1:8,z2:14,fl:1,floor:'woodFloor',wall:'wallpaper'},
 {name:'Balcony',x1:-6,x2:6,z1:14,z2:15.8,fl:1,floor:'stone',wall:'plaster'},
 {name:'Guest Bedroom',x1:10,x2:18,z1:8,z2:14,fl:1,floor:'carpet',wall:'wallpaper'},
 {name:'Upper Corridor',x1:-18,x2:18,z1:4,z2:8,fl:1,floor:'carpet',wall:'wallDark'},
 {name:'Landing',x1:-18,x2:-10,z1:-4,z2:4,fl:1,floor:'woodFloor',wall:'wallDark'},
 {name:"Child's Room",x1:-18,x2:-10,z1:-14,z2:-4,fl:1,floor:'woodFloor',wall:'wallpaper'},
 {name:'Study',x1:-10,x2:-4,z1:-4,z2:4,fl:1,floor:'carpet',wall:'wallpaper'},
 {name:'Dressing Room',x1:-10,x2:-4,z1:-14,z2:-4,fl:1,floor:'carpet',wall:'wallpaper'},
 {name:'Hidden Corridor',x1:-4,x2:4,z1:-14,z2:4,fl:1,floor:'woodFloor',wall:'wallDark'},
 {name:'Bathroom (Upstairs)',x1:4,x2:10,z1:-4,z2:4,fl:1,floor:'tile',wall:'tile'},
 {name:'Linen Closet',x1:4,x2:10,z1:-14,z2:-4,fl:1,floor:'woodFloor',wall:'wallDark'},
 {name:'Locked Room',x1:10,x2:18,z1:-14,z2:4,fl:1,floor:'woodFloor',wall:'wallDark'},
 {name:'Basement',x1:-12,x2:12,z1:62,z2:74,fl:'b',floor:'stone',wall:'stone'},
 {name:'Hidden Laboratory',x1:-12,x2:-2,z1:74,z2:84,fl:'b',floor:'tile',wall:'stone'},
 {name:'Ritual Chamber',x1:2,x2:12,z1:74,z2:84,fl:'b',floor:'stone',wall:'stone'},
 {name:'Lower Passage',x1:-2,x2:2,z1:74,z2:84,fl:'b',floor:'stone',wall:'stone'}
];
function floorBand(y,z){ if(z>50)return 'b'; return y>FH/2?1:0; }
function roomAt(x,z,y){
 const fl=floorBand(y||0,z);
 for(const r of ROOMS)if(r.fl===fl&&x>=r.x1&&x<=r.x2&&z>=r.z1&&z<=r.z2)return r.name;
 return '';
}
function surfaceAt(x,z,y){
 const fl=floorBand(y||0,z);
 for(const r of ROOMS)if(r.fl===fl&&x>=r.x1&&x<=r.x2&&z>=r.z1&&z<=r.z2){
  if(r.floor==='woodFloor')return 'wood';
  if(r.floor==='stone')return 'stone';
  if(r.floor==='tile')return 'tile';
  return 'carpet';
 }
 return 'wood';
}
/* Floor height at (x,z) given current feet height curY. Stair ramp is
   continuous; elsewhere the band of curY decides (balustrades/walls keep
   the player from entering the stairwell void or falling off the balcony). */
function groundHeightAt(x,z,curY){
 if(z>50)return 0;
 if(x>=-17.95&&x<=-16.05&&z>=-3.4&&z<=3.2){
  const ramp=clamp((3.2-z)/6.6,0,1)*FH;
  if(Math.abs((curY||0)-ramp)<1.35)return ramp;
 }
 if(x>=-6&&x<=6&&z>14&&z<=15.8)return (curY||0)>FH/2?FH:0;
 if(x>=-18&&x<=18&&z>=-14&&z<=14)return (curY||0)>FH/2?FH:0;
 return 0;
}

let MATS={};
function buildLevel(){
 buildTextures();
 MATS={wallpaper:mat(TEX.wallpaper),wallDark:mat(TEX.wallDark),woodFloor:mat(TEX.woodFloor),
  tile:mat(TEX.tile),carpet:mat(TEX.carpet),stone:mat(TEX.stone),wood:mat(TEX.wood),
  plaster:mat(TEX.plaster),darkWood:mat(TEX.wood,0x9a744e),ceil:mat(null,0x39332b),
  metal:mat(null,0x707a80,0.42),brass:mat(null,0xc49a48,0.32),cloth:mat(null,0x6d5268),
  white:mat(null,0xd8d0be),black:mat(null,0x1d1d22),leather:mat(null,0x4a2f22,0.72),
  velvet:mat(null,0x51304a,0.98),sage:mat(null,0x66705c,0.9),iron:mat(null,0x23262b,0.5)};
 const roomTints={'Entrance Hall':0xffe2b8,'Living Room':0xe8c8d8,'Dining Room':0xffd9a0,
  'Main Corridor':0xc8d2e8,'Staircase Hall':0xcfe0b8,'Inner Corridor':0xd8c8e8,
  'Storage Room':0xd8d0b8,'Kitchen':0xd8ecc8,'Secret Room':0xb8a8c8,'Bathroom':0xbfe8e2,
  'Pantry':0xe8dcb8,'Master Bedroom':0xc8d4f0,'Upper Gallery':0xffe2b8,'Guest Bedroom':0xf0d0c8,
  'Upper Corridor':0xc8d2e8,'Landing':0xcfe0b8,"Child's Room":0xf0d8e8,'Study':0xbfe0d8,
  'Dressing Room':0xe8d0e0,'Hidden Corridor':0x9a90b8,'Bathroom (Upstairs)':0xbfe8e2,
  'Linen Closet':0xd8d0b8,'Locked Room':0xc8d8e8,'Basement':0xb8c4d8,
  'Hidden Laboratory':0xb8f0e2,'Ritual Chamber':0xf0b8a8,'Lower Passage':0xc4c8d8,'Balcony':0xaebfd8};
 ROOMS.forEach(r=>{
  const w=r.x2-r.x1,d=r.z2-r.z1,cx=(r.x1+r.x2)/2,cz=(r.z1+r.z2)/2;
  const yb=r.fl===1?FH:0;
  const floorMat=MATS[r.floor].clone();floorMat.color=new THREE.Color(roomTints[r.name]||0xffffff);
  if(r.name==='Landing'){
   // floor excludes the stairwell void (x -18..-16)
   const fl=new THREE.Mesh(new THREE.PlaneGeometry(6,8),floorMat);
   fl.rotation.x=-Math.PI/2;fl.position.set(-13,FH,0);fl.receiveShadow=true;scene.add(fl);
   const fl2=new THREE.Mesh(new THREE.PlaneGeometry(2,0.6),floorMat);
   fl2.rotation.x=-Math.PI/2;fl2.position.set(-17,FH,3.7);fl2.receiveShadow=true;scene.add(fl2);
  }else if(r.name!=='Balcony'){
   const fl=new THREE.Mesh(new THREE.PlaneGeometry(w,d),floorMat);
   fl.rotation.x=-Math.PI/2;fl.position.set(cx,yb,cz);fl.receiveShadow=true;scene.add(fl);
  }
  if(r.fl!=='b'&&r.name!=='Balcony'){
   // ceiling: ground rooms ceiling is the slab underside; first floor has its own.
   // Staircase Hall ceiling excludes the stairwell void.
   if(r.name==='Staircase Hall'){
    const ce=new THREE.Mesh(new THREE.PlaneGeometry(12,8),MATS.ceil);
    ce.rotation.x=Math.PI/2;ce.position.set(-10,FH,0);scene.add(ce);
    const ce2=new THREE.Mesh(new THREE.PlaneGeometry(2,0.6),MATS.ceil);
    ce2.rotation.x=Math.PI/2;ce2.position.set(-17,FH,3.7);scene.add(ce2);
   }else{
    const ce=new THREE.Mesh(new THREE.PlaneGeometry(w,d),MATS.ceil);
    ce.rotation.x=Math.PI/2;ce.position.set(cx,yb+FH,cz);scene.add(ce);
   }
   // ceiling detail: beams + cornice strip
   const beams=Math.max(1,Math.floor(d/3));
   for(let i=0;i<beams;i++){
    const bz=r.z1+(i+0.5)*(d/beams);
    if(r.name==='Staircase Hall'&&bz<3.4)continue;
    box(w,0.14,0.18,MATS.darkWood,cx,yb+FH-0.07,bz);
   }
  }
  if(r.fl==='b'){
   const ce=new THREE.Mesh(new THREE.PlaneGeometry(w,d),MATS.stone);
   ce.rotation.x=Math.PI/2;ce.position.set(cx,3.2,cz);scene.add(ce);
  }
 });
 const W=MATS.wallpaper,WD=MATS.wallDark,ST=MATS.stone;
 /* ---- ground floor walls (y 0..FH) ---- */
 wallGap(-18,14,18,14,W,[0],0);              // south, front door
 wallGap(-18,-14,18,-14,WD,[],0);
 wallGap(-18,-14,-18,14,WD,[],0);
 wallGap(18,-14,18,14,WD,[],0);
 wallGap(-18,8,18,8,W,[-14,0,14],0);
 wallGap(-18,4,18,4,WD,[-14,0,7,14],0);
 wallGap(-18,-4,18,-4,WD,[-14,0,7,14],0);    // bookshelf -14, inner corridor 0, bathroom 7, pantry arch 14
 wallGap(-10,8,-10,14,W,[11],0);
 wallGap(10,8,10,14,W,[11],0);
 wallGap(-4,-14,-4,4,WD,[0],0);              // staircase hall side door z=0
 wallGap(4,-14,4,4,WD,[-9],0);               // bathroom door from inner corridor
 wallGap(10,-14,10,4,WD,[],0);
 /* ---- first floor walls (y FH..2FH) ---- */
 wallGap(-18,14,18,14,W,[0],FH);             // south, balcony door
 wallGap(-18,-14,18,-14,WD,[],FH);
 wallGap(-18,-14,-18,14,WD,[],FH);
 wallGap(18,-14,18,14,WD,[],FH);
 wallGap(-18,8,18,8,W,[-14,0,14],FH);
 wallGap(-18,4,18,4,WD,[-14,-7,7,14],FH);
 wallGap(-18,-4,10,-4,WD,[-14,-7,0,7],FH);   // child's / dressing / hidden corridor / linen
 wallGap(-10,8,-10,14,W,[11],FH);
 wallGap(10,8,10,14,W,[11],FH);
 wallGap(-10,-14,-10,4,WD,[0],FH);           // landing|study door z=0
 wallGap(-4,-14,-4,4,WD,[0],FH);             // study|hidden panel z=0
 wallGap(4,-14,4,4,WD,[0],FH);               // hidden|bathroom panel z=0
 wallGap(10,-14,10,4,WD,[],FH);
 /* ---- cellar shell ---- */
 wallGap(-12,62,12,62,ST,[],0); wallGap(-12,84,12,84,ST,[],0);
 wallGap(-12,62,-12,84,ST,[],0); wallGap(12,62,12,84,ST,[],0);
 wallGap(-12,74,12,74,ST,[-7,0,7],0);
 wallGap(-2,74,-2,84,ST,[],0); wallGap(2,74,2,84,ST,[],0);
 buildStaircase(); buildBalcony(); buildExterior();
 buildDoors(); buildFurniture(); buildPictures(); buildItemsAndNotes();
 buildKeeper(); buildPlayerBody(); buildDrawersAndProps();
 buildLighting(); buildAtmosphere();
 if(typeof buildCutscene==='function')buildCutscene();
}
/* Staircase: straight flight along the west wall of the Staircase Hall.
   Ramp x -17.9..-16.1, bottom z=3.2 (y0), top z=-3.4 (yFH). */
function buildStaircase(){
 const steps=17, run=6.6/steps, rise=FH/steps;
 for(let i=0;i<steps;i++){
  const z=3.2-(i+0.5)*run, y=(i+1)*rise;
  const s=box(1.8,rise+0.06,run+0.04,i%2?MATS.darkWood:MATS.wood,-17,y-rise/2,z);
  s.castShadow=true;
 }
 // stringer + newel posts
 const ang=Math.atan2(FH,6.6);
 const str=box(0.08,0.34,7.5,MATS.darkWood,-16.12,FH/2+0.1,-0.1);str.rotation.x=ang;
 [[-16.15,3.35,0],[-16.15,-3.55,FH]].forEach(p=>{
  box(0.16,1.15,0.16,MATS.darkWood,p[0],p[2]+0.57,p[1]);
  const ball=new THREE.Mesh(new THREE.SphereGeometry(0.11,10,10),MATS.brass);
  ball.position.set(p[0],p[2]+1.22,p[1]);scene.add(ball);});
 // handrail following the ramp + balusters
 const rail=box(0.07,0.07,7.5,MATS.wood,-16.15,FH/2+1.02,-0.1);rail.rotation.x=ang;
 for(let i=0;i<=10;i++){
  const z=3.1-i*0.64, y=clamp((3.2-z)/6.6,0,1)*FH;
  cyl(0.028,0.04,0.95,MATS.darkWood,-16.15,y+0.48,z,scene,7);
 }
 // segmented balustrade colliders along the open (east) side of the ramp
 for(let i=0;i<6;i++){
  const z0=1.8-i*0.87, zc=z0-0.435;
  const y=clamp((3.2-zc)/6.6,0,1)*FH;
  addCollider(-16.05,zc,0.22,0.9,y-0.25,y+1.05);
 }
 // landing balustrade around the stairwell void (gap at top exit z<-2.2)
 addCollider(-16.05,0.6,0.22,5.6,FH,FH+1.05);
 box(0.09,0.08,5.6,MATS.wood,-16.05,FH+1.02,0.6);
 box(0.07,0.06,5.6,MATS.darkWood,-16.05,FH+0.12,0.6);
 for(let i=0;i<=12;i++)cyl(0.028,0.04,0.9,MATS.darkWood,-16.05,FH+0.55,-2.1+i*0.45,scene,7);
 // under-stair closet door (visual) + runner on steps
 box(0.05,1.5,0.8,MATS.darkWood,-16.08,0.75,2.9);
 const runner=box(1.1,0.03,7.4,MATS.carpet,-17,FH/2+0.06,-0.1);runner.rotation.x=ang;
}
function buildBalcony(){
 // slab + corbels + iron railing (walkable, colliders keep the player in)
 box(12.4,0.18,2.1,MATS.stone,0,FH-0.09,14.95);
 for(let i=0;i<7;i++)box(0.24,0.5,0.5,MATS.plaster,-5.4+i*1.8,FH-0.42,14.55);
 addCollider(0,15.78,12.4,0.24,FH,FH+1.1);
 addCollider(-6.05,14.95,0.24,2.0,FH,FH+1.1);
 addCollider(6.05,14.95,0.24,2.0,FH,FH+1.1);
 const rail=(x,z,w,d)=>{box(w,0.07,d,MATS.iron,x,FH+1.04,z);box(w,0.05,d,MATS.iron,x,FH+0.1,z);};
 rail(0,15.78,12.4,0.08);rail(-6.05,14.95,0.08,2.0);rail(6.05,14.95,0.08,2.0);
 for(let x=-6;x<=6.01;x+=0.42)cyl(0.02,0.02,0.94,MATS.iron,x,FH+0.57,15.78,scene,6);
 for(let z=14.2;z<=15.7;z+=0.42){
  cyl(0.02,0.02,0.94,MATS.iron,-6.05,FH+0.57,z,scene,6);
  cyl(0.02,0.02,0.94,MATS.iron,6.05,FH+0.57,z,scene,6);}
 // planters with dead plants
 [-4.6,4.6].forEach(x=>{box(1.1,0.42,0.5,MATS.stone,x,FH+0.21,15.35);
  addCollider(x,15.35,1.1,0.5,FH,FH+0.45);
  for(let i=0;i<6;i++){const tw=cyl(0.012,0.02,rand(0.4,0.75),MATS.black,x+rand(-0.4,0.4),FH+0.6,15.35+rand(-0.14,0.14),scene,5);
   tw.rotation.z=rand(-0.4,0.4);}});
}
/* Exterior south of the house: facade dressing, portico, garden, iron gate,
   dead trees, fence, moon. Seen from the balcony and south windows. */
function buildExterior(){
 const g=new THREE.Group();scene.add(g);
 // facade skin (damaged plaster) over the south wall, both floors,
 // split around the front door (ground) and balcony door (first floor)
 const skinL=box(17.45,2*FH,0.18,MATS.plaster,-9.48,FH,14.24,g);skinL.castShadow=true;
 const skinR=box(17.45,2*FH,0.18,MATS.plaster,9.48,FH,14.24,g);skinR.castShadow=true;
 box(1.5,FH-2.25,0.18,MATS.plaster,0,2.25+(FH-2.25)/2,14.24,g);
 box(1.5,FH-2.25,0.18,MATS.plaster,0,FH+2.25+(FH-2.25)/2,14.24,g);
 // cornices + plinth
 box(36.8,0.34,0.5,MATS.plaster,0,FH+0.05,14.3,g);
 box(36.8,0.42,0.55,MATS.plaster,0,2*FH-0.1,14.3,g);
 box(36.8,0.9,0.5,mat(TEX.stone),0,0.45,14.3,g);
 // roof silhouette: two pitched slabs + ridge + chimneys
 const roofMat=mat(null,0x2c2622,0.97);
 const r1=box(37.4,0.16,9.4,roofMat,0,2*FH+1.55,10.4,g);r1.rotation.x=0.42;r1.castShadow=true;
 const r2=box(37.4,0.16,9.4,roofMat,0,2*FH+1.55,3.4,g);r2.rotation.x=-0.42;
 box(37.4,0.3,0.5,roofMat,0,2*FH+3.35,6.9,g);
 [[-11,6],[9,8]].forEach(p=>{box(1.1,2.4,1.1,MATS.plaster,p[0],2*FH+3.1,p[1],g);
  box(1.4,0.24,1.4,MATS.plaster,p[0],2*FH+4.4,p[1],g);});
 // gable ends
 [-18.2,18.2].forEach(x=>{
  const sh=new THREE.Shape();sh.moveTo(-14,0);sh.lineTo(14,0);sh.lineTo(0,3.4);sh.closePath();
  const m=new THREE.Mesh(new THREE.ExtrudeGeometry(sh,{depth:0.3,bevelEnabled:false}),MATS.plaster);
  m.rotation.y=Math.PI/2;m.position.set(x,2*FH,0);g.add(m);});
 // portico columns under the balcony
 [-5,-3,-1,1,3,5].forEach(x=>{
  box(0.7,0.34,0.7,MATS.plaster,x,0.17,15.6,g);
  cyl(0.23,0.27,FH-0.5,MATS.plaster,x,FH/2+0.05,15.6,g,12);
  box(0.66,0.2,0.66,MATS.plaster,x,FH-0.32,15.6,g);});
 box(12.4,0.34,1.5,MATS.plaster,0,FH-0.05,15.35,g);
 // garden ground + cracked path to the gate
 const ground=new THREE.Mesh(new THREE.PlaneGeometry(90,60),mat(TEX.grass,0x8a9a7a));
 ground.rotation.x=-Math.PI/2;ground.position.set(0,-0.02,40);ground.receiveShadow=true;g.add(ground);
 for(let i=0;i<11;i++){
  const slab=box(rand(1.7,2.3),0.07,1.5,mat(TEX.stone),rand(-0.25,0.25),0.02,16.6+i*1.75,g);
  slab.rotation.y=rand(-0.06,0.06);}
 // overgrown bushes + weed tufts
 const bushMat=mat(null,0x22301c,1);
 for(let i=0;i<42;i++){
  const x=rand(-26,26),z=rand(16,36);
  if(Math.abs(x)<2.2&&z<36)continue;
  const b=new THREE.Mesh(new THREE.SphereGeometry(rand(0.5,1.25),7,6),bushMat);
  b.position.set(x,rand(0.25,0.6),z);b.scale.y=0.72;b.castShadow=true;g.add(b);}
 for(let i=0;i<70;i++){
  const x=rand(-24,24),z=rand(15,35);
  const t=cyl(0.01,0.05,rand(0.35,0.8),mat(null,0x2e4023,1),x,0.3,z,g,5);
  t.rotation.z=rand(-0.25,0.25);}
 // dead trees (recursive bare branches)
 function deadTree(x,z,s){
  const tree=new THREE.Group();tree.position.set(x,0,z);g.add(tree);
  (function branch(parent,y,len,rad,depth){
   const b=cyl(rad*0.62,rad,len,MATS.black,0,len/2,0,parent,6);b.castShadow=true;
   if(depth<=0)return;
   const n=depth>2?3:2;
   for(let i=0;i<n;i++){
    const sub=new THREE.Group();sub.position.y=len*rand(0.75,1);
    sub.rotation.set(rand(-0.75,0.75),rand(0,6.28),rand(-0.75,0.75));
    parent.add(sub);branch(sub,0,len*rand(0.58,0.75),rad*0.62,depth-1);}
  })(tree,0,2.6*s,0.3*s,4);
 }
 deadTree(-13,24,1.25);deadTree(15,27,1.1);deadTree(-21,32,1.4);
 deadTree(22,20,0.95);deadTree(9,34,1.2);deadTree(-8,33,1.0);
 // iron entrance gate + fence + stone pillars
 const fenceZ=36;
 for(let x=-30;x<=30;x+=0.55){
  if(Math.abs(x)<2.6)continue;
  cyl(0.025,0.025,1.7,MATS.iron,x,0.85,fenceZ,g,5);}
 [0.45,1.25].forEach(y=>{box(27.4,0.06,0.06,MATS.iron,-16.3,y,fenceZ,g);
  box(27.4,0.06,0.06,MATS.iron,16.3,y,fenceZ,g);});
 [-2.9,2.9].forEach(x=>{box(0.85,2.5,0.85,MATS.plaster,x,1.25,fenceZ,g);
  box(1.05,0.26,1.05,MATS.plaster,x,2.62,fenceZ,g);
  const orb=new THREE.Mesh(new THREE.SphereGeometry(0.3,10,10),MATS.plaster);
  orb.position.set(x,3.0,fenceZ);g.add(orb);});
 function gateLeaf(hx,dir,openAng){
  const leaf=new THREE.Group();leaf.position.set(hx,0,fenceZ);leaf.rotation.y=openAng;g.add(leaf);
  for(let i=0;i<=6;i++)cyl(0.03,0.03,2.1,MATS.iron,dir*i*0.42,1.05,0,leaf,5);
  [0.35,1.15,1.95].forEach(y=>box(2.6,0.07,0.07,MATS.iron,dir*1.26,y,0,leaf));
  for(let i=0;i<=6;i++){const fin=cyl(0.001,0.05,0.24,MATS.iron,dir*i*0.42,2.22,0,leaf,6);}
 }
 gateLeaf(-2.45,1,0.5);   // left leaf ajar
 gateLeaf(2.45,-1,-0.12); // right leaf nearly shut
 // moon + glow
 const moon=new THREE.Mesh(new THREE.CircleGeometry(2.6,28),
  new THREE.MeshBasicMaterial({color:0xe8eef8,fog:false}));
 moon.position.set(-26,30,95);moon.lookAt(0,4,14);g.add(moon);
 const glowTex=makeTex(128,128,(x,w,h)=>{const gr=x.createRadialGradient(64,64,4,64,64,64);
  gr.addColorStop(0,'rgba(200,220,255,.55)');gr.addColorStop(1,'rgba(200,220,255,0)');
  x.fillStyle=gr;x.fillRect(0,0,w,h);});
 const glow=new THREE.Sprite(new THREE.SpriteMaterial({map:glowTex,transparent:true,
  blending:THREE.AdditiveBlending,depthWrite:false,fog:false}));
 glow.scale.set(26,26,1);glow.position.copy(moon.position);g.add(glow);
 // ground fog banks in the garden
 const fogTex=makeTex(256,64,(x,w,h)=>{const gr=x.createLinearGradient(0,0,0,h);
  gr.addColorStop(0,'rgba(170,190,220,0)');gr.addColorStop(0.55,'rgba(170,190,220,.26)');
  gr.addColorStop(1,'rgba(170,190,220,0)');x.fillStyle=gr;x.fillRect(0,0,w,h);
  const side=x.createLinearGradient(0,0,w,0);
  side.addColorStop(0,'rgba(0,0,0,1)');side.addColorStop(0.25,'rgba(0,0,0,0)');
  side.addColorStop(0.75,'rgba(0,0,0,0)');side.addColorStop(1,'rgba(0,0,0,1)');
  x.globalCompositeOperation='destination-out';x.fillStyle=side;x.fillRect(0,0,w,h);});
 for(let i=0;i<7;i++){
  const f=new THREE.Mesh(new THREE.PlaneGeometry(rand(16,30),rand(1.6,2.6)),
   new THREE.MeshBasicMaterial({map:fogTex,transparent:true,depthWrite:false,side:THREE.DoubleSide}));
  f.position.set(rand(-16,16),rand(0.5,1.1),rand(18,34));f.renderOrder=4;g.add(f);}
}

/* ---------------- lighting + light switches ---------------- */
const pendulums=[], dustSystems=[], flickerFixtures=[];
function addRoomLight(room,x,y,z,color,base,dist,flicker){
 const p=new THREE.PointLight(color,0,dist||13,1.6);
 p.position.set(x,y,z);scene.add(p);
 p.userData={base:base,room:room,on:false,flicker:!!flicker,kind:'room',seed:Math.random()*10};
 dynLights.push(p);roomLights[room]=p;return p;
}
function chandelier(x,y,z,room){
 const g=new THREE.Group();g.position.set(x,y,z);scene.add(g);
 cyl(0.02,0.02,0.7,MATS.iron,0,0.35,0,g,6);
 const ring=new THREE.Mesh(new THREE.TorusGeometry(0.55,0.035,8,24),MATS.brass);
 ring.rotation.x=Math.PI/2;g.add(ring);
 const bulbMat=new THREE.MeshBasicMaterial({color:0x3a3226});
 for(let i=0;i<6;i++){const a=i/6*Math.PI*2;
  cyl(0.025,0.03,0.16,MATS.white,Math.cos(a)*0.55,0.1,Math.sin(a)*0.55,g,6);
  const b=new THREE.Mesh(new THREE.SphereGeometry(0.035,8,8),bulbMat);
  b.position.set(Math.cos(a)*0.55,0.22,Math.sin(a)*0.55);g.add(b);}
 if(room&&roomLights[room])roomLights[room].userData.bulbMat=bulbMat;
 return g;
}
function wallLamp(x,y,z,ry,room){
 const g=new THREE.Group();g.position.set(x,y,z);g.rotation.y=ry;scene.add(g);
 box(0.09,0.3,0.05,MATS.brass,0,0,0,g);
 const arm=cyl(0.018,0.018,0.3,MATS.brass,0,0.05,0.14,g,6);arm.rotation.x=Math.PI/2.4;
 const shade=cyl(0.09,0.15,0.16,mat(null,0x7a4a3a,0.9),0,0.16,0.26,g,10);
 const bulbMat=new THREE.MeshBasicMaterial({color:0x3a3226});
 const b=new THREE.Mesh(new THREE.SphereGeometry(0.045,8,8),bulbMat);
 b.position.set(0,0.1,0.26);g.add(b);
 if(room&&roomLights[room]&&!roomLights[room].userData.bulbMat)
  roomLights[room].userData.bulbMat=bulbMat;
 return g;
}
function ceilingBulb(x,y,z,room){
 cyl(0.015,0.015,0.4,MATS.black,x,y+0.2,z,scene,5);
 const bulbMat=new THREE.MeshBasicMaterial({color:0x3a3226});
 const b=new THREE.Mesh(new THREE.SphereGeometry(0.06,10,10),bulbMat);
 b.position.set(x,y,z);scene.add(b);
 if(room&&roomLights[room])roomLights[room].userData.bulbMat=bulbMat;
}
function addLightSwitch(room,x,y,z,ry){
 const g=new THREE.Group();g.position.set(x,y,z);g.rotation.y=ry||0;scene.add(g);
 box(0.11,0.17,0.03,MATS.white,0,0,0,g);
 const nub=box(0.04,0.07,0.035,MATS.black,0,0,0.02,g);
 addInteract(x,y,z,1.7,()=>{
   const L=roomLights[room];
   if(!G.flags.powerOn)return 'Light switch (no power) [E]';
   return (L&&L.userData.on?'Turn off ':'Turn on ')+'the '+room+' light [E]';
 },()=>{
   if(typeof triggerReach==='function')triggerReach();
   const L=roomLights[room];
   if(!G.flags.powerOn){SFX.lightSwitch(false);
    if(!G.flags.switchHint){G.flags.switchHint=true;
     toast('Click. Nothing. The house has no power — the fuse box is in the Storage Room.',true);}
    else toast('No power.');
    return;}
   if(L){L.userData.on=!L.userData.on;SFX.lightSwitch(L.userData.on);
    nub.rotation.x=L.userData.on?-0.35:0.35;
    toast(room+' light '+(L.userData.on?'on.':'off.'));}
 });
}
function buildLighting(){
 const moon=new THREE.DirectionalLight(0x8fb4e8,0.5);
 moon.position.set(-14,22,34);moon.target.position.set(2,0,-4);
 scene.add(moon);scene.add(moon.target);
 // room lights (off until power restored; switches per room)
 addRoomLight('Entrance Hall',0,2.75,11,0xffc978,0.95,14);chandelier(0,2.72,11,'Entrance Hall');
 addRoomLight('Living Room',-14,2.6,11,0xffb36b,0.7,12);ceilingBulb(-14,2.85,11,'Living Room');
 addRoomLight('Dining Room',14,2.7,11,0xffd9a0,0.8,13);chandelier(14,2.68,11,'Dining Room');
 addRoomLight('Main Corridor',0,2.8,6,0xffc27d,0.75,16,true);
 wallLamp(-9,2.3,7.8,Math.PI,'Main Corridor');wallLamp(9,2.3,7.8,Math.PI,'Main Corridor');
 addRoomLight('Staircase Hall',-11,2.9,0,0xffd28a,0.8,15);chandelier(-11,2.85,0,'Staircase Hall');
 addRoomLight('Kitchen',14,2.8,0,0xbdd7ff,0.65,13);ceilingBulb(14,2.95,0,'Kitchen');
 addRoomLight('Master Bedroom',-14,FH+2.6,11,0xffc9a0,0.7,12);ceilingBulb(-14,FH+2.85,11,'Master Bedroom');
 addRoomLight('Upper Gallery',0,FH+2.75,11,0xffc978,0.9,14);chandelier(0,FH+2.72,11,'Upper Gallery');
 addRoomLight('Guest Bedroom',14,FH+2.6,11,0xffb36b,0.7,12);ceilingBulb(14,FH+2.85,11,'Guest Bedroom');
 addRoomLight('Upper Corridor',0,FH+2.8,6,0xffc27d,0.75,16,true);
 wallLamp(-9,FH+2.3,7.8,Math.PI,'Upper Corridor');wallLamp(9,FH+2.3,7.8,Math.PI,'Upper Corridor');
 addRoomLight('Study',-7,FH+2.7,0,0xffd28a,0.75,12);ceilingBulb(-7,FH+2.9,0,'Study');
 addRoomLight('Locked Room',14,FH+2.8,-4,0xbdd7ff,0.7,14,true);ceilingBulb(14,FH+2.95,-4,'Locked Room');
 addRoomLight("Child's Room",-14,FH+2.6,-9,0xffc9d8,0.6,11,true);ceilingBulb(-14,FH+2.85,-9,"Child's Room");
 addRoomLight('Basement',0,2.8,68,0xff9a55,0.7,14);
 addRoomLight('Hidden Laboratory',-7,2.7,79,0x9fe8d2,0.65,12);
 // ritual + secret candle lights (always lit, flicker)
 [[5.2,0.8,77.2],[8.8,0.8,80.2],[-14,1.25,-11]].forEach(p=>{
  const f=new THREE.PointLight(0xff9a40,0.55,6,2);f.position.set(p[0],p[1],p[2]);scene.add(f);
  f.userData={base:0.55,on:true,flicker:true,kind:'candle',seed:Math.random()*10};
  dynLights.push(f);});
 // switches by doors
 addLightSwitch('Entrance Hall',1.1,1.35,8.25,0);
 addLightSwitch('Living Room',-10.25,1.35,10.1,Math.PI/2);
 addLightSwitch('Dining Room',10.25,1.35,12.5,-Math.PI/2);
 addLightSwitch('Main Corridor',1.1,1.35,7.75,Math.PI);
 addLightSwitch('Staircase Hall',-13.1,1.35,4.25,Math.PI);
 addLightSwitch('Kitchen',12.5,1.35,4.25,Math.PI);
 addLightSwitch('Master Bedroom',-13.1,FH+1.35,8.25,0);
 addLightSwitch('Upper Gallery',1.1,FH+1.35,8.25,0);
 addLightSwitch('Guest Bedroom',12.5,FH+1.35,8.25,0);
 addLightSwitch('Upper Corridor',1.1,FH+1.35,7.75,Math.PI);
 addLightSwitch('Study',-6.7,FH+1.35,4.25,Math.PI);
 addLightSwitch('Locked Room',12.5,FH+1.35,4.25,Math.PI);
 addLightSwitch("Child's Room",-13.1,FH+1.35,-3.75,0);
 buildWindows();
}
function buildWindows(){
 const frameMat=mat(TEX.wood,0x6e5136,0.8);
 const shaftTex=makeTex(128,256,(x,w,h)=>{
  const g=x.createLinearGradient(0,0,0,h);
  g.addColorStop(0,'rgba(190,216,255,0.85)');g.addColorStop(0.55,'rgba(150,190,240,0.28)');
  g.addColorStop(1,'rgba(130,170,230,0)');x.fillStyle=g;x.fillRect(0,0,w,h);
  const side=x.createLinearGradient(0,0,w,0);
  side.addColorStop(0,'rgba(0,0,0,1)');side.addColorStop(0.22,'rgba(0,0,0,0)');
  side.addColorStop(0.78,'rgba(0,0,0,0)');side.addColorStop(1,'rgba(0,0,0,1)');
  x.globalCompositeOperation='destination-out';x.fillStyle=side;x.fillRect(0,0,w,h);});
 const shaftMat=new THREE.MeshBasicMaterial({map:shaftTex,transparent:true,opacity:0.12,
  blending:THREE.AdditiveBlending,depthWrite:false,side:THREE.DoubleSide});
 const curtainMat=mat(null,0x4d2c3a,0.98);
 function windowUnit(x,y,z,ry,opts){
  opts=opts||{};
  const g=new THREE.Group();g.position.set(x,y,z);g.rotation.y=ry;scene.add(g);
  box(1.42,2.05,0.10,frameMat,0,1.78,0,g);
  const paneMat=opts.broken?mat(TEX.brokenGlass):
   new THREE.MeshBasicMaterial({color:opts.warm?0x7d94b4:0x5f7fa8});
  const pane=new THREE.Mesh(new THREE.PlaneGeometry(1.18,1.82),paneMat);
  pane.position.set(0,1.78,0.065);g.add(pane);
  box(0.055,1.82,0.035,frameMat,0,1.78,0.085,g);
  box(1.18,0.055,0.035,frameMat,0,1.78,0.085,g);
  box(1.58,0.09,0.22,frameMat,0,0.72,0.08,g);
  if(opts.boarded){
   [-0.5,0,0.5].forEach((dy,i)=>{const p=box(1.6,0.24,0.05,MATS.wood,0,1.78+dy,0.14,g);
    p.rotation.z=(i-1)*0.14;});
  }else{
   [-0.82,0.82].forEach(dx=>{const c=box(0.34,2.35,0.12,curtainMat,dx,1.72,0.14,g);
    c.rotation.z=dx>0?-0.045:0.045;});
   box(2.0,0.07,0.07,MATS.brass,0,2.94,0.14,g);
  }
  if(opts.shaft){
   const shaft=new THREE.Mesh(new THREE.PlaneGeometry(1.25,4.4),shaftMat);
   shaft.position.set(0,1.35,1.55);shaft.rotation.x=1.02;shaft.renderOrder=3;g.add(shaft);
   const s2=shaft.clone();s2.rotation.z=0.5;s2.position.x=0.18;g.add(s2);
  }
  return g;
 }
 // ground south (local +Z after PI = into house)
 windowUnit(-6,0,13.82,Math.PI,{shaft:true});windowUnit(6,0,13.82,Math.PI,{shaft:true});
 windowUnit(-14,0,13.82,Math.PI,{});windowUnit(14,0,13.82,Math.PI,{warm:true,broken:true});
 // first floor south
 windowUnit(-14,FH,13.82,Math.PI,{shaft:true});windowUnit(14,FH,13.82,Math.PI,{});
 windowUnit(-6,FH,13.82,Math.PI,{});windowUnit(6,FH,13.82,Math.PI,{broken:true});
 // west / east
 windowUnit(-17.82,0,0,Math.PI/2,{shaft:true});
 windowUnit(-17.82,FH,-9,Math.PI/2,{boarded:true});
 windowUnit(17.82,0,1.8,-Math.PI/2,{});
 windowUnit(17.82,FH,-9,-Math.PI/2,{broken:true});
 // north
 windowUnit(-14,0,-13.82,0,{boarded:true});
 windowUnit(-14,FH,-13.82,0,{});
 windowUnit(-7,FH,-13.82,0,{warm:true});
 windowUnit(14,FH,-13.82,0,{boarded:true});
 // facade windows on the exterior skin (seen from balcony/garden side)
 const facadeWin=(x,y,broken)=>{
  const g=new THREE.Group();g.position.set(x,y,14.36);scene.add(g);
  box(1.5,2.15,0.12,mat(TEX.plaster,0x9a8f78),0,1.78,0,g);
  const pane=new THREE.Mesh(new THREE.PlaneGeometry(1.22,1.88),
   broken?mat(TEX.brokenGlass):new THREE.MeshBasicMaterial({color:0x141c28}));
  pane.position.set(0,1.78,0.07);g.add(pane);
  box(0.06,1.88,0.04,MATS.black,0,1.78,0.09,g);
  box(1.22,0.06,0.04,MATS.black,0,1.78,0.09,g);
  box(1.7,0.12,0.24,mat(TEX.plaster,0x9a8f78),0,0.66,0.06,g);
 };
 [-14,-6,6,14].forEach(x=>facadeWin(x,0,x===14));
 [-14,-6,6,14].forEach(x=>facadeWin(x,FH,x===6));
}

/* ---------------- doors ---------------- */
function makeDoor(x,z,rotY,opts){
 opts=opts||{};
 const yb=opts.y||0;
 const pivot=new THREE.Group();pivot.position.set(x,yb,z);pivot.rotation.y=rotY;scene.add(pivot);
 const slabMat=opts.panel?MATS.wallDark:(opts.mat||MATS.darkWood);
 const slab=box(1.2,2.2,0.09,slabMat,0.6,1.1,0,pivot);slab.castShadow=true;
 if(!opts.panel){
  box(0.34,0.5,0.03,MATS.wood,0.6,1.55,0.06,pivot);box(0.34,0.5,0.03,MATS.wood,0.6,0.65,0.06,pivot);
  box(0.34,0.5,0.03,MATS.wood,0.6,1.55,-0.06,pivot);box(0.34,0.5,0.03,MATS.wood,0.6,0.65,-0.06,pivot);
 }
 const knob=new THREE.Mesh(new THREE.SphereGeometry(opts.panel?0.035:0.055,10,10),MATS.brass);
 knob.position.set(1.08,1.05,opts.panel?0.07:0.09);pivot.add(knob);
 if(!opts.panel){const knob2=knob.clone();knob2.position.z=-0.09;pivot.add(knob2);}
 // frame
 const horiz=Math.abs(Math.sin(rotY))<0.5;
 const cx=x+0.6*Math.cos(rotY),cz=z-0.6*Math.sin(rotY);
 const col=addCollider(cx,cz,horiz?1.25:0.35,horiz?0.35:1.25,yb,yb+2.2);
 const door={pivot:pivot,col:col,knob:knob,open:false,locked:!!opts.locked,keyId:opts.keyId||null,
  name:opts.name||'Door',angle:0,target:0,angleVel:0,rattleT:0,baseRot:rotY,
  electronic:!!opts.electronic,special:opts.special||null,panel:!!opts.panel,px:cx,py:yb,pz:cz};
 doors.push(door);
 addInteract(cx,yb+1.1,cz,2.1,()=>doorLabel(door),()=>toggleDoor(door));
 return door;
}
function doorLabel(d){
 if(d.special==='front')return G.flags.frontOpen?'Step outside':(G.flags.crankInstalled?'Turn the crank — open THE LAST DOOR':'The Last Door (sealed)');
 if(d.panel)return (d.open?'Close the panel [E]':'Push the wall panel [E]');
 if(d.locked)return d.name+' (locked) [E]';
 return (d.open?'Close ':'Open ')+d.name+' [E]';
}
function toggleDoor(d){
 if(typeof triggerReach==='function')triggerReach();
 if(d.special==='front'){frontDoorAction(d);return;}
 if(d.locked){
  d.rattleT=0.5;
  if(d.electronic){
   if(G.flags.powerOn){d.locked=false;SFX.unlock();toast('The electronic lock clicks open.');openDoor(d);}
   else{SFX.locked();toast('Electronic lock — dead. It needs power.');}
  }else if(d.keyId&&has(d.keyId)){
   if(d.keyId==='brassKey'&&!G.player.hasFlash){SFX.locked();
    toast('Too dark to go deeper. Find a torch in the Entrance Hall first.',true);return;}
   d.locked=false;SFX.unlock();toast('Unlocked with the '+ITEMS[d.keyId].name+'.');
   if(d.keyId==='brassKey'&&!G.keeperActive)startKeeper();
   openDoor(d);return;
  }else{SFX.locked();toast('Locked.'+(DIFF[G.diff].hints&&d.keyId?' You need a key.':''));return;}
  return;
 }
 const moving=Math.abs(d.angleVel)>0.28||(Math.abs(d.angle-d.target)>0.09&&d.angle>0.12&&d.angle<1.72);
 if(moving){d.target=d.angle;d.open=d.angle>0.2;SFX.door(false);return;}
 if(d.angle>1.12){d.open=false;d.target=0;SFX.door(false);}
 else openDoor(d);
}
function openDoor(d){d.open=true;d.target=1.85;SFX.door(true);
 if(G.keeperActive&&Keeper.state==='patrol'&&dist2D(Keeper.pos,G.player.pos)<DIFF[G.diff].hear*0.55
    &&Math.abs(Keeper.pos.y-G.player.pos.y)<1.8)
  keeperInvestigate(G.player.pos.x,G.player.pos.z,G.player.pos.y);}
function updateDoors(dt){
 doors.forEach(d=>{
  const prev=d.angle;
  let target=d.target;
  if(target<d.angle&&d.angle<0.6){
   const pNear=G.player.pos&&Math.abs(d.py-G.player.pos.y)<1.5&&
    Math.hypot(d.px-G.player.pos.x,d.pz-G.player.pos.z)<0.78;
   const kNear=G.keeperActive&&Math.abs(d.py-Keeper.pos.y)<1.5&&
    Math.hypot(d.px-Keeper.pos.x,d.pz-Keeper.pos.z)<0.78;
   if(pNear||kNear)target=Math.max(target,0.4);
  }
  const stiffness=30,damping=7.4;
  d.angleVel+=((target-d.angle)*stiffness-d.angleVel*damping)*dt;
  d.angle+=d.angleVel*dt;
  if(d.angle<0){d.angle=0;if(d.angleVel<-1.1&&SFX.doorClose)SFX.doorClose();d.angleVel*=-0.16;}
  if(d.angle>2.08){d.angle=2.08;d.angleVel*=-0.14;}
  if(prev>0.09&&d.angle<=0.09&&d.target===0&&SFX.doorClose)SFX.doorClose();
  if(d.target===0&&d.angle<0.04&&Math.abs(d.angleVel)<0.08){d.angle=0;d.angleVel=0;d.open=false;}
  let rattle=0;
  if(d.rattleT>0){d.rattleT-=dt;
   rattle=Math.sin(G.time*58)*0.04*Math.min(1,Math.max(0,d.rattleT)*3);
   if(d.knob)d.knob.rotation.z=Math.sin(G.time*72)*0.3*Math.max(0,d.rattleT);
  }else if(d.knob)d.knob.rotation.z=0;
  d.pivot.rotation.y=d.baseRot+d.angle+rattle;
  const closed=d.angle<0.22;
  if(closed&&!d.col._in){colliders.push(d.col);d.col._in=true;}
  if(!closed&&d.col._in){const i=colliders.indexOf(d.col);if(i>=0)colliders.splice(i,1);d.col._in=false;}
 });
}
let frontDoor=null,lockedRoomDoor=null,basementDoor=null;
function buildDoors(){
 // ground floor
 frontDoor=makeDoor(-0.6,14,0,{locked:true,name:'The Last Door',special:'front',mat:MATS.wood});
 makeDoor(-0.6,8,0,{locked:true,keyId:'brassKey',name:'Hall Door'});
 makeDoor(-10,11.6,Math.PI/2,{name:'Living Room Door'});
 makeDoor(10,10.4,-Math.PI/2,{name:'Dining Room Door'});
 makeDoor(-14.6,8,0,{name:'Corridor Door'});
 makeDoor(13.4,8,0,{name:'Corridor Door'});
 makeDoor(-14.6,4,0,{name:'Staircase Hall Door'});
 makeDoor(-0.6,4,0,{name:'Inner Corridor Door'});
 makeDoor(6.4,4,0,{name:'Storage Door'});
 makeDoor(13.4,4,0,{name:'Kitchen Door'});
 makeDoor(-4,0.6,Math.PI/2,{name:'Staircase Hall Side Door'});
 makeDoor(6.4,-4,0,{name:'Bathroom Door'});
 makeDoor(4,-8.4,-Math.PI/2,{name:'Bathroom Door'});
 // first floor
 makeDoor(-0.6,14,0,{y:FH,name:'Balcony Door'});
 makeDoor(-14.6,8,0,{y:FH,name:'Master Bedroom Door'});
 makeDoor(-0.6,8,0,{y:FH,name:'Gallery Door'});
 makeDoor(13.4,8,0,{y:FH,name:'Guest Bedroom Door'});
 makeDoor(-10,11.6,Math.PI/2,{y:FH,name:'Master Bedroom Door'});
 makeDoor(10,10.4,-Math.PI/2,{y:FH,name:'Guest Bedroom Door'});
 makeDoor(-14.6,4,0,{y:FH,name:'Landing Door'});
 makeDoor(-7.6,4,0,{y:FH,name:'Study Door'});
 makeDoor(6.4,4,0,{y:FH,name:'Bathroom Door'});
 lockedRoomDoor=makeDoor(13.4,4,0,{y:FH,locked:true,electronic:true,name:'Locked Room Door',mat:MATS.metal});
 makeDoor(-14.6,-4,0,{y:FH,name:"Child's Room Door"});
 makeDoor(-7.6,-4,0,{y:FH,name:'Dressing Room Door'});
 makeDoor(6.4,-4,0,{y:FH,name:'Linen Closet Door'});
 makeDoor(-10,0.6,Math.PI/2,{y:FH,name:'Study Door'});
 makeDoor(-4,0.6,Math.PI/2,{y:FH,panel:true,name:'Wall Panel'});
 makeDoor(4,-0.6,-Math.PI/2,{y:FH,panel:true,name:'Wall Panel'});
 // cellar
 makeDoor(-7.6,74,0,{name:'Laboratory Door',mat:MATS.metal});
 makeDoor(-0.6,74,0,{name:'Passage Door',mat:MATS.metal});
 makeDoor(6.4,74,0,{name:'Ritual Chamber Door'});
}

/* ---------------- furniture ---------------- */
function table(x,z,w,d,ry,y){const g=new THREE.Group();g.position.set(x,y||0,z);g.rotation.y=ry||0;scene.add(g);
 box(w,0.08,d,MATS.darkWood,0,0.76,0,g);
 [[-1,-1],[1,-1],[-1,1],[1,1]].forEach(c=>box(0.09,0.76,0.09,MATS.wood,c[0]*(w/2-0.1),0.38,c[1]*(d/2-0.1),g));
 const horiz=Math.abs(Math.cos(ry||0))>0.5;
 addCollider(x,z,horiz?w:d,horiz?d:w,y||0,(y||0)+0.82);return g;}
function chair(x,z,ry,y){const g=new THREE.Group();g.position.set(x,y||0,z);g.rotation.y=ry||0;scene.add(g);
 box(0.46,0.06,0.44,MATS.wood,0,0.47,0,g);box(0.46,0.62,0.06,MATS.wood,0,0.8,-0.2,g);
 [[-1,-1],[1,-1],[-1,1],[1,1]].forEach(c=>box(0.06,0.47,0.06,MATS.darkWood,c[0]*0.18,0.23,c[1]*0.17,g));
 addCollider(x,z,0.5,0.5,y||0,(y||0)+0.9);return g;}
function armchair(x,z,ry,y,color){const g=new THREE.Group();g.position.set(x,y||0,z);g.rotation.y=ry||0;scene.add(g);
 const m=mat(null,color||0x51304a,0.98);
 box(0.85,0.42,0.8,m,0,0.32,0,g);box(0.85,0.75,0.2,m,0,0.75,-0.32,g);
 box(0.18,0.55,0.8,m,-0.42,0.55,0,g);box(0.18,0.55,0.8,m,0.42,0.55,0,g);
 box(0.62,0.14,0.6,mat(null,0x6d5268,0.98),0,0.55,0.04,g);
 addCollider(x,z,0.95,0.9,y||0,(y||0)+1.0);return g;}
function sofa(x,z,ry,y,color){const g=new THREE.Group();g.position.set(x,y||0,z);g.rotation.y=ry||0;scene.add(g);
 const m=mat(null,color||0x4a3548,0.98);
 box(2.3,0.45,0.95,m,0,0.34,0,g);box(2.3,0.8,0.22,m,0,0.8,-0.38,g);
 box(0.24,0.62,0.95,m,-1.12,0.6,0,g);box(0.24,0.62,0.95,m,1.12,0.6,0,g);
 [-0.55,0.55].forEach(dx=>box(1.0,0.15,0.78,mat(null,0x5e4258,0.98),dx,0.6,0.03,g));
 const horiz=Math.abs(Math.cos(ry||0))>0.5;
 addCollider(x,z,horiz?2.5:1.05,horiz?1.05:2.5,y||0,(y||0)+1.05);return g;}
function bed(x,z,ry,y,small){const g=new THREE.Group();g.position.set(x,y||0,z);g.rotation.y=ry||0;scene.add(g);
 const W=small?1.05:1.5,L=small?1.9:2.3;
 box(W,0.35,L,MATS.wood,0,0.3,0,g);box(W-0.1,0.22,L-0.15,MATS.white,0,0.55,0,g);
 box(W-0.1,0.1,L*0.56,MATS.cloth,0,0.62,L*0.16,g);box(W*0.56,0.16,0.45,MATS.white,0,0.66,-L/2+0.37,g);
 box(W,1.05,0.1,MATS.darkWood,0,0.72,-L/2-0.03,g);
 box(W,0.55,0.08,MATS.darkWood,0,0.45,L/2+0.02,g);
 const horiz=Math.abs(Math.cos(ry||0))>0.5;
 addCollider(x,z,horiz?W+0.1:L+0.15,horiz?L+0.15:W+0.1,y||0,(y||0)+0.85);return g;}
function shelf(x,z,ry,w,y){const g=new THREE.Group();g.position.set(x,y||0,z);g.rotation.y=ry||0;scene.add(g);
 const W=w||2.4;box(W,2.5,0.34,MATS.darkWood,0,1.25,-0.05,g);
 for(let i=0;i<4;i++){const b=new THREE.Mesh(new THREE.PlaneGeometry(W-0.16,0.42),mat(TEX.books));
  b.position.set(0,0.42+i*0.56,0.13);g.add(b);box(W-0.1,0.05,0.3,MATS.wood,0,0.18+i*0.56,0,g);}
 const horiz=Math.abs(Math.cos(ry||0))>0.5;
 addCollider(x,z,horiz?W:0.45,horiz?0.45:W,y||0,(y||0)+2.5);return g;}
function wardrobe(x,z,ry,y){const g=new THREE.Group();g.position.set(x,y||0,z);g.rotation.y=ry||0;scene.add(g);
 box(1.35,2.35,0.65,MATS.darkWood,0,1.17,0,g);
 box(0.6,2.05,0.04,MATS.wood,-0.32,1.15,0.34,g);box(0.6,2.05,0.04,MATS.wood,0.32,1.15,0.34,g);
 const k1=new THREE.Mesh(new THREE.SphereGeometry(0.035,8,8),MATS.brass);
 k1.position.set(-0.06,1.1,0.38);g.add(k1);
 const k2=k1.clone();k2.position.x=0.06;g.add(k2);
 box(1.45,0.12,0.72,MATS.wood,0,2.4,0,g);
 const horiz=Math.abs(Math.cos(ry||0))>0.5;
 addCollider(x,z,horiz?1.45:0.75,horiz?0.75:1.45,y||0,(y||0)+2.4);
 const fx=x+Math.sin(ry||0)*0.95,fz=z+Math.cos(ry||0)*0.95;
 addInteract(fx,(y||0)+1.1,fz,1.7,()=>G.player.hidden?'Leave the wardrobe [E]':'Hide in the wardrobe [E]',
  ()=>toggleHide('wardrobe',x,z,y||0));
 return g;}
function rug(x,z,w,d,y){const m=new THREE.Mesh(new THREE.PlaneGeometry(w,d),MATS.carpet);
 m.rotation.x=-Math.PI/2;m.position.set(x,(y||0)+0.015,z);m.receiveShadow=true;scene.add(m);}
function crate(x,z,s,y,ry){const m=box(s,s,s,MATS.wood,x,(y||0)+s/2,z);m.rotation.y=ry||0;
 addCollider(x,z,s,s,y||0,(y||0)+s);return m;}
function grandfatherClock(x,z,ry,y){
 const g=new THREE.Group();g.position.set(x,y||0,z);g.rotation.y=ry||0;scene.add(g);
 box(0.62,2.25,0.38,MATS.darkWood,0,1.12,0,g);
 box(0.7,0.14,0.44,MATS.wood,0,2.32,0,g);
 const face=new THREE.Mesh(new THREE.CircleGeometry(0.21,24),mat(null,0xe2d6b8,0.6));
 face.position.set(0,1.92,0.2);g.add(face);
 const ring=new THREE.Mesh(new THREE.TorusGeometry(0.21,0.025,8,24),MATS.brass);
 ring.position.copy(face.position);g.add(ring);
 // hands stopped near 11:47
 const h1=box(0.025,0.13,0.01,MATS.black,0,1.92,0.21,g);h1.rotation.z=-5.85;
 const h2=box(0.018,0.19,0.01,MATS.black,0,1.92,0.21,g);h2.rotation.z=-4.92;
 box(0.4,0.95,0.03,new THREE.MeshStandardMaterial({color:0x8fa8b8,roughness:0.15,metalness:0.6,transparent:true,opacity:0.35}),0,1.05,0.19,g);
 const pend=new THREE.Group();pend.position.set(0,1.45,0.1);g.add(pend);
 cyl(0.012,0.012,0.75,MATS.brass,0,-0.37,0,pend,6);
 const bob=cyl(0.09,0.09,0.03,MATS.brass,0,-0.78,0,pend,16);bob.rotation.x=Math.PI/2;
 pendulums.push(pend);
 const horiz=Math.abs(Math.cos(ry||0))>0.5;
 addCollider(x,z,horiz?0.7:0.45,horiz?0.45:0.7,y||0,(y||0)+2.3);
 addInteract(x,(y||0)+1.4,z,1.8,'Grandfather clock — stopped at 11:47 [E]',()=>{
  toast('The pendulum still swings, but the hands have not moved since 11:47. That night.',true);
  if(SFX.clockTick)SFX.clockTick(0.8);});
 return g;
}
function mirrorUnit(x,y,z,ry,w,h){
 const g=new THREE.Group();g.position.set(x,y,z);g.rotation.y=ry;scene.add(g);
 box((w||1.1)+0.12,(h||1.5)+0.12,0.06,MATS.brass,0,0,-0.02,g);
 const mir=new THREE.Mesh(new THREE.PlaneGeometry(w||1.1,h||1.5),
  new THREE.MeshStandardMaterial({color:0x9fb4c0,roughness:0.12,metalness:0.85}));
 mir.position.z=0.02;g.add(mir);
 return {group:g,mirror:mir};
}
function bathtub(x,z,ry,y){
 const g=new THREE.Group();g.position.set(x,y||0,z);g.rotation.y=ry||0;scene.add(g);
 box(1.9,0.62,0.95,MATS.white,0,0.36,0,g);
 box(1.7,0.1,0.75,mat(null,0x4a5a60,0.4),0,0.62,0,g);
 [[-0.8,-0.35],[0.8,-0.35],[-0.8,0.35],[0.8,0.35]].forEach(c=>
  cyl(0.04,0.05,0.18,MATS.iron,c[0],0.09,c[1],g,8));
 cyl(0.03,0.03,0.5,MATS.metal,-0.85,0.85,0,g,8);
 const horiz=Math.abs(Math.cos(ry||0))>0.5;
 addCollider(x,z,horiz?2.0:1.05,horiz?1.05:2.0,y||0,(y||0)+0.7);return g;
}
function sinkUnit(x,z,ry,y){
 const g=new THREE.Group();g.position.set(x,y||0,z);g.rotation.y=ry||0;scene.add(g);
 box(0.6,0.82,0.55,MATS.white,0,0.41,0,g);
 box(0.66,0.08,0.6,MATS.white,0,0.86,0,g);
 cyl(0.025,0.025,0.3,MATS.metal,0,1.02,-0.18,g,8);
 addCollider(x,z,0.66,0.62,y||0,(y||0)+0.92);return g;
}
function buildFurniture(){
 /* ---- ground floor ---- */
 // Entrance Hall
 table(-3.4,12.6,2.2,1);chair(-3.4,11.7,Math.PI);
 rug(0,11.2,4.4,3.4);
 box(2.6,1.05,0.7,MATS.darkWood,3.6,0.52,13.2);addCollider(3.6,13.2,2.6,0.7,0,1.05);
 grandfatherClock(8.9,13.3,Math.PI,0);
 armchair(-8.6,9.2,0.7,0);armchair(8.6,9.2,-0.7,0);
 table(-8.6,10.6,0.7,0.7);table(8.6,10.6,0.7,0.7);
 // Living Room
 rug(-14,11,5.4,4.2);
 sofa(-14,13.05,Math.PI,0);armchair(-17,10.6,Math.PI/2,0,0x3d4a3a);armchair(-11,10.6,-Math.PI/2,0,0x3d4a3a);
 table(-14,11.2,1.7,0.95); // coffee table (top ~0.8; props child uses own surface)
 box(0.5,1.5,2.2,MATS.stone,-17.7,0.75,11);addCollider(-17.7,11,0.55,2.2,0,1.5); // fireplace
 box(0.3,0.8,1.1,MATS.black,-17.55,0.45,11);
 const ember=new THREE.Mesh(new THREE.SphereGeometry(0.3,8,6),
  new THREE.MeshBasicMaterial({color:0x5a2408}));
 ember.scale.set(0.7,0.4,1.6);ember.position.set(-17.5,0.16,11);scene.add(ember);
 shelf(-11.2,13.65,Math.PI,2.2);
 wardrobe(-17.2,8.9,Math.PI/2,0);
 // Dining Room
 rug(14,11,5.6,4.4);
 table(14,11,3.2,1.5);[-1.2,0,1.2].forEach(dx=>{chair(14+dx,9.9,0);chair(14+dx,12.1,Math.PI);});
 box(2.2,0.95,0.6,MATS.darkWood,16.6,0.48,13.3);addCollider(16.6,13.3,2.2,0.6,0,0.95);
 armchair(11,13.1,-0.6,0,0x5e4a22);
 // Main Corridor
 rug(-9,6,11,2.4);rug(9,6,11,2.4);
 table(-17.3,6,0.8,1.6);table(17.3,6,0.8,1.6);
 // Staircase Hall (library)
 rug(-10.5,0,7,5);
 shelf(-12.5,-3.68,0,3);shelf(-7.5,-3.68,0,3.4);shelf(-5.2,3.68,Math.PI,2.2);
 shelf(-10.5,3.68,Math.PI,3);
 table(-9,0.5,2.4,1.2);chair(-9,1.5,Math.PI);chair(-9,-0.5,0);
 armchair(-13.5,2.6,2.6,0,0x3d4a3a);armchair(-6,2.4,-2.4,0);
 grandfatherClock(-4.7,-3.3,0.5,0);
 // Inner Corridor
 rug(0,-5,2.4,13);
 table(3.4,-12.8,0.9,0.7);
 // Storage
 shelf(4.5,0,Math.PI/2,3.4);shelf(9.5,1.5,-Math.PI/2,3);
 crate(7.8,3.1,1.1,0);crate(6.4,3.2,0.9,0,0.4);crate(5.2,-3.1,1.0,0);
 crate(8.9,-3.2,0.8,0,0.2);crate(8.9,-3.2,0.65,0.8,0.7);
 // Kitchen + Pantry
 box(6.4,0.95,0.8,MATS.metal,14,0.48,-3.4);addCollider(14,-3.4,6.4,0.8,0,0.95);
 box(0.8,0.95,4.6,MATS.metal,17.4,0.48,0.6);addCollider(17.4,0.6,0.8,4.6,0,0.95);
 box(1.0,1.05,0.9,MATS.black,11.2,0.52,-3.35);addCollider(11.2,-3.35,1.0,0.9,0,1.05); // stove
 table(13.4,1.6,1.7,1);chair(12.6,1.6,Math.PI/2);chair(14.2,1.6,-Math.PI/2);
 shelf(17.65,-8,-Math.PI/2,3.4);shelf(17.65,-12,-Math.PI/2,3);
 shelf(10.45,-9,Math.PI/2,3.4);
 crate(14,-12.8,1.1,0);crate(15.4,-12.9,0.85,0,0.3);crate(14,-11.2,0.7,0,0.9);
 // Bathroom (ground)
 bathtub(5.6,-12.9,0,0);sinkUnit(9.3,-13.35,0,0);
 mirrorUnit(9.3,1.75,-13.8,0,0.9,1.2);
 box(0.5,0.75,0.45,MATS.white,4.7,0.38,-9.5);addCollider(4.7,-9.5,0.55,0.5,0,0.8);
 // Secret Room
 rug(-11,-9,8,5);
 table(-14,-11,2.4,1.2);chair(-14,-9.9,Math.PI);
 crate(-17,-5.2,1.1,0);crate(-15.6,-5.1,0.85,0,0.4);crate(-6,-13,1.2,0);
 crate(-7.6,-12.9,0.8,0,0.2);crate(-16.8,-13,0.95,0,0.6);
 shelf(-11,-13.68,0,3.4);
 box(1.6,0.9,0.9,MATS.stone,-8,0.45,-6.2);addCollider(-8,-6.2,1.6,0.9,0,0.9);
 /* ---- first floor ---- */
 // Master Bedroom
 rug(-14,11,FH?5.4:5.4,4.2,FH);
 bed(-16.4,11,Math.PI/2,FH);
 table(-17.25,9.15,0.62,0.62,0,FH);table(-17.25,12.85,0.62,0.62,0,FH);
 wardrobe(-11,13.35,Math.PI,FH);
 table(-11,8.85,1.7,0.62,0,FH);chair(-11,9.7,Math.PI,FH);
 armchair(-11.2,11.6,-Math.PI/2,FH,0x4a3548);
 // Upper Gallery
 rug(0,11,9,4.2,FH);
 table(-6,8.75,1.8,0.55,0,FH);table(6,8.75,1.8,0.55,0,FH);
 armchair(-8.6,12.6,2.7,FH);armchair(8.6,12.6,-2.7,FH);
 sofa(0,9.6,0,FH,0x3d4a3a);
 // Guest Bedroom
 rug(14,11,5.4,4.2,FH);
 bed(16.4,11,-Math.PI/2,FH);
 table(17.25,9.15,0.62,0.62,0,FH);table(17.25,12.85,0.62,0.62,0,FH);
 wardrobe(11,13.35,Math.PI,FH);
 table(11.4,8.9,1.5,0.7,0,FH);chair(11.4,9.75,Math.PI,FH);
 // Upper Corridor
 rug(-9,6,11,2.4,FH);rug(9,6,11,2.4,FH);
 table(-17.3,6,0.8,1.6,0,FH);table(17.3,6,0.8,1.6,0,FH);
 // Landing
 rug(-13,0,5.5,6,FH);
 shelf(-10.45,-1.8,-Math.PI/2,3,FH);shelf(-10.45,1.8,-Math.PI/2,3,FH);
 armchair(-12.6,2.7,2.8,FH,0x3d4a3a);table(-11.6,2.9,0.7,0.7,0,FH);
 grandfatherClock(-17.4,3.45,Math.PI,FH);
 // Study (piano + music box)
 rug(-7,0,4.6,6,FH);
 table(-7,2.8,1.9,0.95,0,FH);chair(-7,1.95,Math.PI,FH);
 shelf(-9.7,-1.8,Math.PI/2,3,FH);shelf(-9.7,1.2,Math.PI/2,2.2,FH);
 const piano=new THREE.Group();piano.position.set(-7,FH,-2.9);scene.add(piano);
 box(1.55,1.08,0.6,MATS.black,0,0.54,0,piano);
 box(1.45,0.06,0.42,MATS.white,0,0.74,0.42,piano);
 for(let i=0;i<14;i++)box(0.055,0.03,0.24,MATS.black,-0.62+i*0.095,0.78,0.44,piano);
 box(1.55,0.1,0.66,MATS.darkWood,0,1.12,0,piano);
 addCollider(-7,-2.9,1.65,0.85,FH,FH+1.15);
 chair(-7,-1.9,Math.PI,FH);
 // Hidden Corridor
 rug(0,-5,3,13,FH);
 crate(-2.9,-12.6,1.0,FH);crate(2.9,-12.7,0.85,FH,0.4);crate(3,-10.8,0.7,FH);
 crate(-3.1,2.8,0.9,FH,0.2);
 // Bathroom (upstairs)
 bathtub(5.6,2.9,0,FH);sinkUnit(9.3,1.2,-Math.PI/2,FH);
 // mirror with writing on east wall (PZ08 clue) — built in items
 box(0.5,0.75,0.45,MATS.white,4.7,FH+0.38,-2.6);addCollider(4.7,-2.6,0.55,0.5,FH,FH+0.8);
 // Linen Closet
 shelf(4.45,-9,Math.PI/2,3.4,FH);shelf(9.55,-9,-Math.PI/2,3.4,FH);
 crate(7,-13,1.0,FH);crate(7,-11.6,0.75,FH,0.5);
 // Locked Room
 rug(14,-5,5.6,9,FH);
 table(14,1.6,2.2,1.05,0,FH);chair(14,0.7,Math.PI,FH);
 shelf(17.65,-2,-Math.PI/2,3.2,FH);shelf(10.45,-8,Math.PI/2,3.4,FH);
 box(0.95,1.55,0.95,MATS.metal,16.9,FH+0.78,-12.7);addCollider(16.9,-12.7,0.95,0.95,FH,FH+1.55); // safe
 table(12.2,-12.9,1.7,0.8,0,FH);
 crate(11,-5.5,0.95,FH);crate(17,-6.5,0.8,FH,0.3);
 // Child's Room
 rug(-14,-9,5.4,5,FH);
 bed(-16.7,-12.4,0,FH,true);
 table(-16.9,-8.2,0.62,0.62,0,FH);
 box(1.5,0.55,0.7,MATS.wood,-11.6,FH+0.28,-13.2);addCollider(-11.6,-13.2,1.5,0.7,FH,FH+0.55); // toy box
 table(-12.2,-8.4,0.95,0.95,0,FH);chair(-12.2,-7.5,Math.PI,FH);
 // rocking chair (animated scare)
 const rock=new THREE.Group();rock.position.set(-13.6,FH,-6.2);rock.rotation.y=2.7;scene.add(rock);
 box(0.55,0.06,0.5,MATS.wood,0,0.46,0,rock);
 box(0.55,0.85,0.06,MATS.wood,0,0.92,-0.24,rock);
 [[-0.24],[0.24]].forEach(c=>{const r=box(0.06,0.06,0.95,MATS.darkWood,c[0],0.05,0,rock);});
 [[-0.24,-0.18],[0.24,-0.18],[-0.24,0.18],[0.24,0.18]].forEach(c=>
  box(0.05,0.46,0.05,MATS.darkWood,c[0],0.24,c[1],rock));
 window.__rockingChair=rock;
 addCollider(-13.6,-6.2,0.7,0.9,FH,FH+1.0);
 // Dressing Room
 wardrobe(-9.55,-8,Math.PI/2,FH);wardrobe(-9.55,-11.2,Math.PI/2,FH);
 table(-5.2,-13.25,1.5,0.6,0,FH);chair(-5.2,-12.45,Math.PI,FH);
 mirrorUnit(-5.2,FH+1.75,-13.8,0,1.0,1.3);
 armchair(-5.4,-7,2.9,FH,0x5e4258);
 // under-bed hiding (master bedroom)
 addInteract(-15.2,FH+0.5,11,1.6,()=>G.player.hidden?'Crawl out [E]':'Hide under the bed [E]',
  ()=>toggleHide('bed',-16.4,11,FH));
 /* ---- cellar ---- */
 [-8,-3,3].forEach(x=>crate(x,64,1.2,0));
 table(-6,70,2.6,1.2);
 box(4.5,1.6,1.1,MATS.metal,8,0.8,63.2);addCollider(8,63.2,4.5,1.1,0,1.6); // boiler
 cyl(0.28,0.28,2.6,MATS.metal,6.2,1.3,63.2,scene,12);
 table(-7,79,3.4,1.3);table(-7,82.4,3.4,1.1);shelf(-11.7,79,Math.PI/2,3.4);
 box(1.4,2.0,0.8,MATS.metal,-3.2,1.0,82.8);addCollider(-3.2,82.8,1.4,0.8,0,2.0);
 box(2.2,1.05,1.1,MATS.stone,7,0.52,81.8);addCollider(7,81.8,2.2,1.1,0,1.05); // altar
 const ring=new THREE.Mesh(new THREE.RingGeometry(1.7,1.95,40),
  new THREE.MeshBasicMaterial({color:0x8a2f28,side:THREE.DoubleSide}));
 ring.rotation.x=-Math.PI/2;ring.position.set(7,0.02,78.6);scene.add(ring);
 [[4.6,76.4],[9.4,76.4],[4.6,81],[9.4,81]].forEach(p=>{
  cyl(0.06,0.08,0.5,MATS.white,p[0],0.25,p[1],scene,8);
  const flame=new THREE.Mesh(new THREE.ConeGeometry(0.035,0.12,8),
   new THREE.MeshBasicMaterial({color:0xffb84d}));
  flame.position.set(p[0],0.56,p[1]);scene.add(flame);});
 // secret room candles (visual)
 [[-14.6,-11.2],[-13.4,-10.8]].forEach(p=>{
  cyl(0.05,0.07,0.34,MATS.white,p[0],0.97,p[1],scene,8);
  const flame=new THREE.Mesh(new THREE.ConeGeometry(0.03,0.11,8),
   new THREE.MeshBasicMaterial({color:0xffb84d}));
  flame.position.set(p[0],1.2,p[1]);scene.add(flame);});
}
/* ---------------- wall pictures + atmosphere ---------------- */
const pictureMeshes={};
function pictureUnit(tex,x,y,z,ry,w,h,noteKey,label){
 const g=new THREE.Group();g.position.set(x,y,z);g.rotation.y=ry;scene.add(g);
 box(w+0.16,h+0.16,0.07,MATS.brass,0,0,-0.02,g);
 box(w+0.08,h+0.08,0.05,MATS.darkWood,0,0,0,g);
 const p=new THREE.Mesh(new THREE.PlaneGeometry(w,h),mat(tex));
 p.position.z=0.035;g.add(p);
 if(noteKey){
  const fx=x+Math.sin(ry)*0.7,fz=z+Math.cos(ry)*0.7;
  addInteract(fx,y,fz,2.0,(label||'Examine the picture')+' [E]',()=>{
   if(typeof triggerReach==='function')triggerReach();
   SFX.paper();G.clues[noteKey]=true;openNote(noteKey);});
 }
 return {group:g,canvas:p};
}
function buildPictures(){
 // 1. Old family portrait — Dining Room south wall (fuse behind it, PZ06)
 pictureMeshes.family=pictureUnit(TEX.picFamily,11.6,1.95,13.8,Math.PI,1.9,1.5,null);
 // 2. Mysterious woman — Dressing Room east wall (eyes follow)
 pictureMeshes.woman=pictureUnit(TEX.picWomanC,-4.2,FH+1.85,-9,-Math.PI/2,1.05,1.35,'picWoman','Examine the portrait of the woman');
 // 3. Old mansion photograph — Entrance Hall west wall
 pictureMeshes.mansion=pictureUnit(TEX.picMansion,-9.8,1.9,11,Math.PI/2,1.6,1.28,'picMansion','Examine the old photograph');
 // 4. Disturbing childhood photograph — Child's Room north wall
 pictureMeshes.child=pictureUnit(TEX.picChild,-14,FH+1.8,-13.8,0,1.0,1.28,'picChild','Examine the childhood photograph');
 // 5. Damaged family photograph — Master Bedroom south wall (falls by itself)
 pictureMeshes.damaged=pictureUnit(TEX.picDamaged,-14,FH+1.9,13.8,Math.PI,1.7,1.36,'picDamaged','Examine the damaged photograph');
 // generic paintings / portraits
 pictureUnit(TEX.painting,9.8,1.85,11,-Math.PI/2,1.1,1.4,'picGeneric','Examine the painting');
 pictureUnit(TEX.painting,-14,1.85,13.8,Math.PI,1.2,1.5,null);
 pictureUnit(TEX.painting,-11,1.85,4.2,0,1.0,1.3,null);
 pictureUnit(TEX.painting,11,1.85,4.2,0,1.0,1.3,null);
 pictureUnit(TEX.painting,0,1.9,4.2,0,1.5,1.9,null);
 pictureUnit(TEX.painting,-3.8,1.85,-5,Math.PI/2,1.0,1.3,null);
 pictureUnit(TEX.painting,3.8,1.85,-11,-Math.PI/2,1.0,1.3,null);
 pictureUnit(TEX.painting,-11,FH+1.85,4.2,0,1.0,1.3,null);
 pictureUnit(TEX.painting,11,FH+1.85,4.2,0,1.0,1.3,null);
 pictureUnit(TEX.painting,0,FH+1.9,7.8,Math.PI,1.5,1.9,null);
 pictureUnit(TEX.painting,-9.8,FH+1.85,11,Math.PI/2,1.1,1.4,null);
 pictureUnit(TEX.painting,9.8,FH+1.85,11,-Math.PI/2,1.1,1.4,null);
 pictureUnit(TEX.painting,0,FH+1.85,-13.8,0,1.1,1.4,'picHidden','Examine the faded portrait');
 pictureUnit(TEX.painting,-17.8,1.85,-9,Math.PI/2,1.2,1.5,null);
}
function buildAtmosphere(){
 // spider webs in corners
 const webMat=new THREE.MeshBasicMaterial({map:TEX.web,transparent:true,opacity:0.55,
  depthWrite:false,side:THREE.DoubleSide});
 function web(x,y,z,ry,rz,s){
  const m=new THREE.Mesh(new THREE.PlaneGeometry(s||1.1,s||1.1),webMat);
  m.position.set(x,y,z);m.rotation.set(0,ry||0,rz||0);m.renderOrder=2;scene.add(m);}
 web(-17.7,3.0,13.7,Math.PI/4,0,1.3);web(17.7,3.0,13.7,-Math.PI/4,0,1.2);
 web(-17.7,3.05,-3.7,Math.PI/4,0,1.4);web(3.7,3.0,-13.7,-Math.PI/4,0,1.2);
 web(-3.7,3.0,3.7,Math.PI/4,0,1.1);web(17.7,3.0,-13.7,-Math.PI/4,0,1.3);
 web(-17.7,FH+3.0,-13.7,Math.PI/4,0,1.4);web(3.7,FH+3.05,-13.7,-Math.PI/4,0,1.5);
 web(-3.7,FH+3.05,-13.7,Math.PI/4,0,1.5);web(17.7,FH+3.0,13.7,-Math.PI/4,0,1.2);
 web(-17.7,FH+3.0,13.7,Math.PI/4,0,1.2);web(0,FH+3.1,-6,0,0,1.6);
 web(-11.7,2.9,83.7,Math.PI/4,0,1.4);web(11.7,2.9,83.7,-Math.PI/4,0,1.4);
 web(-17.7,2.6,-13.7,Math.PI/4,0,1.6);
 // dust motes drifting in the house (both floors + cellar)
 function dust(cx,cy,cz,w,h,d,n){
  const pos=new Float32Array(n*3);
  for(let i=0;i<n;i++){pos[i*3]=cx+rand(-w/2,w/2);pos[i*3+1]=cy+rand(0,h);pos[i*3+2]=cz+rand(-d/2,d/2);}
  const geo=new THREE.BufferGeometry();
  geo.setAttribute('position',new THREE.BufferAttribute(pos,3));
  const pts=new THREE.Points(geo,new THREE.PointsMaterial({color:0xd8c9a8,size:0.02,
   transparent:true,opacity:0.5,depthWrite:false}));
  scene.add(pts);dustSystems.push(pts);
 }
 dust(0,0.2,9,32,2.8,9,260);dust(-8,0.2,-5,20,2.8,16,220);dust(12,0.2,-5,12,2.8,16,140);
 dust(0,FH+0.2,9,32,2.8,9,260);dust(-8,FH+0.2,-5,20,2.8,16,220);dust(12,FH+0.2,-5,12,2.8,16,140);
 dust(0,0.2,73,22,2.6,20,180);
}

/* ---- story: notes, items, puzzles ---- */
const NOTE_TEXTS={
 photo:{t:'Torn Photograph',b:'The Chowdhury family on the steps of the house, 1962.\nOn the back, in faded ink:\n\n"Father, Mother, Debashish — and his wife."\n\nHer face has been scratched out, again and again,\nuntil the paper tore.'},
 deskNote:{t:'Servant\'s Ledger',b:'Last entry, 1962:\n\n"Madam Ananya has gone to her father\'s house.\nThat is what we are to say.\nThe master has cut the power to the east wing.\nNo one is to open the room upstairs.\nNo one is to answer if something knocks."'},
 picMansion:{t:'Old Photograph — 1962',b:'The house in better days. Every window curtained.\n\nLook closer: in the upstairs window, a woman in white\nstands watching the camera. Her hair covers her face.\n\nThe photograph was taken the week after she\nsupposedly "went away".'},
 picWoman:{t:'Portrait of a Woman',b:'No nameplate. Long black hair, a white dress,\neyes that seem to follow you around the room.\n\nSomeone has polished the frame recently.\nThe rest of the room is thick with dust.'},
 picChild:{t:'Childhood Photograph',b:'A family portrait. Between the parents stands a\nlittle girl in a white dress, perfectly still.\n\nHer face is blurred — not by age. By scratching.\nUnderneath, a child has written:\n\n"mamma still stands behind us"'},
 picDamaged:{t:'Damaged Family Photograph',b:'The Chowdhurys at dinner. The photograph has been\ntorn with great care — one figure cut out entirely.\n\nOnly the edge of a white sleeve remains,\nand a long strand of black hair.'},
 picGeneric:{t:'Painting',b:'The house at night, one window lit.\nIn the garden, a figure in white.\n\nYou do not remember seeing her there a moment ago.'},
 picHidden:{t:'Faded Portrait',b:'A woman in a white dress, painted over in grey.\nBeneath the paint, her eyes were left untouched.\n\nThey are looking at the door behind you.'},
 livingNote:{t:'Note under a teacup',b:'"The floor by the window sings when you step on it.\nI hid the silver key where the house sings.\nIf she walks tonight, do not run. Running is loud.\n— R."'},
 diningNote:{t:'Place Card',b:'The table is still set for the family.\nThe card at the empty place reads only:\n\n"ANANYA"\n\nThe plate is clean. The glass is full of dust.'},
 kitchenNote:{t:'Kitchen List',b:'"Meals at the bell. Her tray to the upstairs room.\nNo knives above the stairs.\nCellar door stays locked — silver key only.\nShe has stopped eating. She has stopped knocking.\nGod forgive us, we were relieved."'},
 libraryBook:{t:'Marginalia',b:'In the margin of a hymn book, a woman\'s hand:\n\n"Bell first, then Moon.\nKey turns, Star last.\nThat is how the quiet drawer opens.\nI keep my diary where they cannot burn it."'},
 studyNote:{t:'Study Note',b:'"Her music box still plays. Four notes.\nPlay them back on the piano and the box\nwill give up what it keeps.\n\nShe hums it in the corridor. She is always\nin the corridor."'},
 storageNote:{t:'Electrician\'s Tag',b:'"Fuse first. Then breakers in order:\nTWO — ONE — THREE.\nDo it wrong and start again.\n— 1962"'},
 mirrorNote:{t:'Mirror Writing',b:'Written backwards in soap on the mirror.\nHeld to the light it reads:\n\n"The safe remembers the year she came\nas a bride, and the steps to her door:\n48 — 15"'},
 masterNote:{t:'Unsent Apology',b:'"Ananya,\nWhat was said at the table was a lie and I knew it.\nFather locked the door. I held the key and said nothing.\nEvery night I hear you in the corridor and I am\ntoo much a coward to open my door.\n— Debashish"'},
 guestNote:{t:'Child\'s Drawing',b:'A crayon house. Two floors, every window black.\nBehind the biggest window, a woman with long hair.\nUnder it, in careful letters:\n\n"mamma is still in her room"'},
 childNote:{t:'Note in the Toy Box',b:'"They took mamma\'s things but not her chair.\nIt rocks when nobody sits in it.\nI am not scared. She is only looking for\nthe way out, same as us."'},
 dressingNote:{t:'Dressing Room Note',b:'Her saris still hang here, folded by a servant\nwho died forty years ago. Her brush still holds\nlong black hair.\n\nNothing in this room has been touched.\nNothing in this room is dusty.'},
 lockedNote:{t:'Servant\'s Log',b:'"Third week. The knocking has stopped.\nThe master says she has gone to her father\'s house.\nThe safe code is unchanged.\nI am leaving through the—"\n\nThe entry ends mid-word.'},
 secretNote:{t:'Note Behind the Shelf',b:'"We could not bury her in the garden.\nThe neighbours would ask. So she is below,\nwhere the old well shaft goes down.\n\nIf anyone finds this: ring her tune where\nshe lies, with the bell, the candle, the cup.\nLet her go. We never did."'},
 hiddenNote:{t:'Wall Scratches',b:'Scratched into the plaster, low down,\nas if by someone crawling:\n\n"LET ME OUT LET ME OUT LET ME OUT"'},
 basementNote:{t:'Valve Plate',b:'Rusted plate above the pipes:\n\n"DRAIN ORDER: RED — BLUE — BLACK.\nFinish before the pressure returns,\nor begin again."'},
 labNoteText:{t:'Cellar Note',b:'"The chamber below was never a chapel.\nIt is where they put her, in the old well shaft,\nand sealed the floor above her.\n\nShe does not want revenge. She wants the door.\nRing the bell in her tune, in that room,\nand perhaps the house will finally let her go."'},
 ritualNote:{t:'Ritual Diagram',b:'Three objects on the altar:\nthe BELL that called her to dinner,\nthe CANDLE that watched her door,\nthe CHALICE from her wedding.\n\n"Then ring her tune, and open the last door."'}
};
function noteMesh(x,y,z,ry){const m=new THREE.Mesh(new THREE.PlaneGeometry(0.34,0.44),mat(TEX.paper));
 m.rotation.x=-Math.PI/2;m.rotation.z=ry||0;m.position.set(x,y,z);scene.add(m);return m;}
function addNote(x,y,z,key){
 noteMesh(x,y,z,rand(0,3));
 addInteract(x,y,z,1.9,'Read [E]',()=>{SFX.paper();G.clues[key]=true;openNote(key);});
}
function addItemPickup(x,y,z,id,label){
 const g=new THREE.Group();g.position.set(x,y,z);scene.add(g);
 box(0.22,0.14,0.22,new THREE.MeshStandardMaterial({color:0xc8a75a,emissive:0x664d14,roughness:0.4}),0,0,0,g);
 const it=addInteract(x,y,z,1.8,'Take '+(label||ITEMS[id].name)+' [E]',()=>{
   give(id);SFX.pickup();scene.remove(g);it.enabled=false;updateObjective();});
 it.mesh=g;return it;
}
function symbolTexture(name){
 const c=document.createElement('canvas');c.width=c.height=128;const x=c.getContext('2d');
 x.strokeStyle='#2a1e08';x.fillStyle='#2a1e08';x.lineWidth=9;x.lineCap='round';
 if(name==='Moon'){x.beginPath();x.arc(58,64,38,0.6,5.7);x.stroke();
  x.beginPath();x.arc(82,64,32,0.6,5.7,true);x.stroke();}
 else if(name==='Star'){x.beginPath();for(let i=0;i<10;i++){const a=-Math.PI/2+i*Math.PI/5,r=i%2?17:42;
  const px=64+Math.cos(a)*r,py=64+Math.sin(a)*r;i?x.lineTo(px,py):x.moveTo(px,py);}x.closePath();x.fill();}
 else if(name==='Key'){x.beginPath();x.arc(44,64,24,0,7);x.stroke();
  x.beginPath();x.moveTo(66,64);x.lineTo(112,64);x.moveTo(96,64);x.lineTo(96,86);
  x.moveTo(112,64);x.lineTo(112,80);x.stroke();}
 else{x.beginPath();x.moveTo(64,22);x.lineTo(88,78);x.lineTo(40,78);x.closePath();x.fill();
  x.fillRect(34,78,60,9);x.beginPath();x.arc(64,98,9,0,7);x.fill();}
 return new THREE.CanvasTexture(c);
}
function solvePuzzle(id,msg){if(G.puzzles[id])return;G.puzzles[id]=true;SFX.success();
 toast(msg||'Something in the house changes…',true);updateObjective();saveGame(true);}
let secretShelf=null,secretShelfCol=null,secretShelfAngle=0;
function buildItemsAndNotes(){
 /* Entrance: PZ01 + torch */
 addNote(3.0,1.07,13.2,'photo');addNote(4.3,1.07,13.2,'deskNote');
 addInteract(-3.4,0.85,12.6,1.9,()=>G.puzzles.pz01?'Desk drawer [E]':'Locked desk drawer [E]',()=>{
   if(typeof triggerReach==='function')triggerReach();
   if(G.puzzles.pz01){if(typeof toggleDrawer==='function'&&DrawerRefs.pz01)toggleDrawer(DrawerRefs.pz01);
    toast('Empty now, except dust.');return;}
   openCode('DESK DRAWER — 4 DIGITS','1962',()=>{
     if(typeof toggleDrawer==='function'&&DrawerRefs.pz01)toggleDrawer(DrawerRefs.pz01,true);
     solvePuzzle('pz01','The drawer clicks open: a brass key and spare batteries.');
     give('brassKey');give('battery',2);
   },DIFF[G.diff].hints?'A date the house never forgot.':'');});
 addItemPickup(3.6,1.12,12.9,'battery');addItemPickup(-8.6,0.5,13.3,'bandage');
 const torchG=new THREE.Group();torchG.position.set(2.65,1.13,13.05);torchG.rotation.z=Math.PI/2;scene.add(torchG);
 const torchBody=new THREE.Mesh(new THREE.CylinderGeometry(0.045,0.05,0.34,12),MATS.metal);torchG.add(torchBody);
 const torchHead=new THREE.Mesh(new THREE.CylinderGeometry(0.075,0.055,0.1,12),MATS.black);
 torchHead.position.y=0.21;torchG.add(torchHead);
 const torchIt=addInteract(2.65,1.13,13.05,1.9,'Take the torch / flashlight [E]',()=>{
   G.player.hasFlash=true;G.flags.lightsOut=false;give('flashlight');G.player.flash=true;
   if(SFX.grab)SFX.grab('metal');else SFX.pickup();
   scene.remove(torchG);torchIt.enabled=false;
   toast('A torch. Now the house has edges again. Find the desk drawer key.',true);
   updateObjective();saveGame(true);});
 torchIt.mesh=torchG;torchIt.priority=-1;
 /* Living: PZ02 */
 addNote(-14,0.84,11.2,'livingNote');
 const fb=box(1.1,0.05,0.5,MATS.wood,-12.2,0.03,9.2);
 addInteract(-12.2,0.3,9.2,1.7,()=>G.puzzles.pz02?'Loose floorboard (empty)':'Loose floorboard [E]',()=>{
   if(G.puzzles.pz02){toast('Only dust and a dead moth.');return;}
   solvePuzzle('pz02','Under the board: the Silver Cellar Key.');give('silverKey');fb.rotation.z=0.5;});
 addItemPickup(-16.8,0.5,12.8,'battery');
 /* Dining: PZ06 family portrait + candle */
 addNote(14,0.84,11,'diningNote');
 addInteract(11.6,1.9,13.15,2.1,()=>G.puzzles.pz06?'Examine the family portrait [E]':'Examine the large portrait [E]',()=>{
   if(typeof triggerReach==='function')triggerReach();
   if(G.puzzles.pz06){SFX.paper();G.clues.picFamily=true;openNote('photo');return;}
   solvePuzzle('pz06','Behind the portrait — a fuse, hidden in the frame. Her scratched-out face watches you take it.');
   give('fuse');});
 addItemPickup(16.6,1.05,13.3,'candle');addItemPickup(11,0.5,13.4,'battery');
 /* Kitchen: chalice, cellar door, stopped clock */
 addNote(13.4,0.84,1.6,'kitchenNote');
 addItemPickup(16.9,1.05,-3.2,'chalice');addItemPickup(11.2,1.05,-3.4,'bandage');
 basementDoor=makeDoor(17.75,1.0,-Math.PI/2,{locked:true,keyId:'silverKey',name:'Cellar Stair Door',mat:MATS.metal});
 addInteract(17.25,1.1,1.0,2.0,()=>basementDoor.locked?'Cellar stair door (locked) [E]':'Descend to the cellar [E]',()=>{
   if(basementDoor.locked){toggleDoor(basementDoor);return;}
   teleportPlayer(10,71,Math.PI,'Basement',0);
   G.checkpoint={x:10,y:0,z:71,yaw:Math.PI,area:'Basement'};
   toast('Checkpoint — the cellar.',true);saveGame(true);});
 const wclock=new THREE.Group();wclock.position.set(11,2.25,-3.8);scene.add(wclock);
 const wface=new THREE.Mesh(new THREE.CircleGeometry(0.3,24),mat(null,0xe2d6b8,0.6));
 wclock.add(wface);
 const wring=new THREE.Mesh(new THREE.TorusGeometry(0.3,0.035,8,24),MATS.darkWood);wclock.add(wring);
 const wh1=box(0.03,0.18,0.01,MATS.black,0,0,0.02,wclock);wh1.rotation.z=-5.85;
 const wh2=box(0.02,0.26,0.01,MATS.black,0,0,0.02,wclock);wh2.rotation.z=-4.92;
 addInteract(11,2.0,-3.3,1.8,'Kitchen clock — stopped at 11:47 [E]',()=>{
  toast('Every clock in this house stopped at 11:47. The night she died.',true);});
 addItemPickup(14,0.5,-12.8,'bandage');addItemPickup(15.4,1.0,-12.9,'battery');
 /* Staircase Hall: PZ03 symbols + PZ04 books + secret shelf */
 addNote(-9,0.84,0.5,'libraryBook');
 const symNames=['Bell','Moon','Key','Star'];
 symNames.forEach((s,i)=>{
  const bx=-4.22,bz=-1.8+i*1.2;
  box(0.08,0.42,0.42,MATS.brass,bx,1.5,bz);
  const glyph=new THREE.Mesh(new THREE.PlaneGeometry(0.34,0.34),
   new THREE.MeshBasicMaterial({map:symbolTexture(s),transparent:true}));
  glyph.position.set(bx-0.05,1.5,bz);glyph.rotation.y=-Math.PI/2;scene.add(glyph);
  addInteract(bx-0.3,1.5,bz,1.8,'Symbol panel: '+s+' [E]',()=>{
   if(typeof triggerReach==='function')triggerReach();
   if(G.puzzles.pz03){if(typeof toggleDrawer==='function'&&DrawerRefs.pz03)toggleDrawer(DrawerRefs.pz03);
     toast('The quiet drawer slides on its runners.');return;}
   noteTone([1567,880,1174,1318][i],0.14,AU.sfx,1.4);
   G.symbolSeq.push(s);
   const want=['Bell','Moon','Key','Star'];
   if(G.symbolSeq[G.symbolSeq.length-1]!==want[G.symbolSeq.length-1]){
     G.symbolSeq=[];SFX.fail();toast('A dull click. The panel resets.');return;}
   if(G.symbolSeq.length===4){
     if(typeof toggleDrawer==='function'&&DrawerRefs.pz03)toggleDrawer(DrawerRefs.pz03,true);
     solvePuzzle('pz03','The quiet drawer slides open — her diary inside.');
     give('diary');scareDiary();}
   else toast('Click… ('+G.symbolSeq.length+'/4)');
  });});
 const bookYears=[1924,1974,1889,1962];
 bookYears.forEach((yr,i)=>{
  const bx=-15.1+i*0.75;
  box(0.16,0.52,0.3,new THREE.MeshStandardMaterial({color:[0x6b2d28,0x2d4a5e,0x5e4a22,0x3d5a34][i],roughness:0.8}),bx,1.35,-3.42);
  addInteract(bx,1.35,-3.05,1.7,'Old book — spine dated '+yr+' [E]',()=>{
   if(typeof triggerReach==='function')triggerReach();
   if(G.puzzles.pz04){toast('The shelf stands open.');return;}
   SFX.paper();G.bookSeq.push(yr);
   const want=[1889,1924,1962,1974];
   if(G.bookSeq[G.bookSeq.length-1]!==want[G.bookSeq.length-1]){
     G.bookSeq=[];SFX.fail();toast('The books slide back. Wrong order.');return;}
   if(G.bookSeq.length===4){
     solvePuzzle('pz04','A bookshelf swings inward — a secret room behind the library wall.');
     openSecretShelf();}
   else toast('The shelf shifts… ('+G.bookSeq.length+'/4)');
  });});
 // secret bookshelf (swings open on PZ04)
 secretShelf=new THREE.Group();secretShelf.position.set(-14.68,0,-3.72);scene.add(secretShelf);
 const ssBody=box(1.36,2.5,0.34,MATS.darkWood,0.68,1.25,0,secretShelf);
 for(let i=0;i<4;i++){
  const b=new THREE.Mesh(new THREE.PlaneGeometry(1.2,0.42),mat(TEX.books));
  b.position.set(0.68,0.42+i*0.56,0.18);secretShelf.add(b);
  box(1.26,0.05,0.3,MATS.wood,0.68,0.18+i*0.56,0,secretShelf);}
 secretShelfCol=addCollider(-14,-3.72,1.4,0.5,0,2.5);
 addInteract(-14,1.3,-3.1,1.9,()=>G.puzzles.pz04?'Secret Room doorway':'A bookshelf, oddly cold [E]',()=>{
   if(!G.puzzles.pz04){toast('Cold air breathes through the shelves. Something is behind this.');return;}
   toast('The secret room. She was hidden here.');});
 addItemPickup(-16.9,0.5,3.2,'battery');
 /* Secret Room */
 addNote(-14,0.84,-11,'secretNote');
 addItemPickup(-6.2,0.5,-13.2,'battery');addItemPickup(-16.8,0.5,-5.6,'bandage');
 const trap=box(1.1,0.08,1.1,MATS.iron,-8,0.04,-12);
 const trapRing=new THREE.Mesh(new THREE.TorusGeometry(0.16,0.025,8,18),MATS.iron);
 trapRing.rotation.x=Math.PI/2;trapRing.position.set(-8,0.1,-12);scene.add(trapRing);
 addInteract(-8,0.5,-12,1.9,'Iron trapdoor — descend below [E]',()=>{
   teleportPlayer(-10.5,79,Math.PI/2,'Hidden Laboratory',0);
   toast('The shaft exhales you into the rooms below.',true);});
 /* Storage: PZ05 */
 addNote(6.4,0.95,3.2,'storageNote');
 addItemPickup(7.8,1.25,3.1,'crankHandle');
 box(0.12,0.8,0.6,MATS.metal,9.78,1.6,0);
 addInteract(9.5,1.6,0,1.8,()=>G.flags.powerOn?'Fuse box (humming)':(G.flags.fuseIn?'Fuse box — breakers waiting':'Fuse box [E]'),()=>{
   if(typeof triggerReach==='function')triggerReach();
   if(G.flags.powerOn){toast('The house hums with power.');return;}
   if(G.flags.fuseIn){toast('Now the breakers: '+(DIFF[G.diff].hints?'TWO — ONE — THREE.':'in the right order.'));return;}
   if(!has('fuse')){SFX.locked();toast('A fuse is missing. The house is dead.');return;}
   take('fuse');G.flags.fuseIn=true;G.breakerSeq=[];SFX.click();
   toast('Fuse seated. Now the breakers, in order.',true);});
 [1,2,3].forEach(n=>{
  const bz=-0.55+(n-1)*0.55;
  box(0.1,0.22,0.16,n===2?MATS.brass:MATS.metal,9.72,1.05,bz);
  addInteract(9.45,1.05,bz,1.6,'Breaker '+['ONE','TWO','THREE'][n-1]+' [E]',()=>{
   if(typeof triggerReach==='function')triggerReach();
   if(G.flags.powerOn||!G.flags.fuseIn){SFX.click();return;}
   SFX.click();G.breakerSeq=G.breakerSeq||[];G.breakerSeq.push(n);
   const want=[2,1,3];
   if(G.breakerSeq[G.breakerSeq.length-1]!==want[G.breakerSeq.length-1]){
     G.breakerSeq=[];SFX.fail();toast('A spark. The breakers trip — start again.');return;}
   if(G.breakerSeq.length===3){G.flags.powerOn=true;SFX.power();powerRestored();
     solvePuzzle('pz05','Power floods the house. Lights wake — and somewhere upstairs, a lock clicks.');}
   else toast('Clunk… ('+G.breakerSeq.length+'/3)');
  });});
 /* first floor rooms */
 addNote(-11,FH+0.84,8.85,'masterNote');
 addItemPickup(-11.55,FH+0.92,8.85,'record1');
 addItemPickup(-17.25,FH+0.92,9.15,'battery');
 addNote(11.4,FH+0.84,8.9,'guestNote');
 addInteract(17.35,FH+1.5,10.6,1.8,()=>G.puzzles.pz10?'Hidden compartment (open)':'Wall scratches, oddly regular [E]',()=>{
   if(typeof triggerReach==='function')triggerReach();
   if(G.puzzles.pz10){toast('Empty. Someone scratched from inside.');return;}
   solvePuzzle('pz10','A compartment clicks open behind the plaster.');give('record2');});
 addNote(-12.2,FH+0.84,-8.4,'childNote');
 addItemPickup(-11.6,FH+0.68,-13.2,'battery');
 addNote(-5.2,FH+0.84,-13.25,'dressingNote');
 addItemPickup(-5.6,FH+0.92,-13.25,'bandage');
 addItemPickup(7,FH+0.5,-13,'battery');addItemPickup(7,FH+1.15,-11.6,'bandage');
 addInteract(0,FH+1.2,-13.45,1.9,'Read the wall scratches [E]',()=>{
   SFX.paper();G.clues.hiddenNote=true;openNote('hiddenNote');});
 // Study: PZ07 music box + piano
 addNote(-7,FH+0.84,2.8,'studyNote');
 const MUSIC=[659.25,523.25,783.99,440];
 const mb=box(0.34,0.18,0.26,MATS.darkWood,-7.55,FH+0.9,2.62);
 cyl(0.05,0.05,0.05,MATS.brass,-7.55,FH+1.02,2.62,scene,10);
 addInteract(-7.55,FH+0.95,2.62,1.8,'Wind the music box [E]',()=>{
   if(typeof triggerReach==='function')triggerReach();
   G.musicPlayed=true;G.musicSeq=[];
   MUSIC.forEach((f,i)=>setTimeout(()=>{if(SFX.pianoNote)SFX.pianoNote(f,0.5);else noteTone(f,0.16,AU.sfx,2.2);},i*620));
   toast('The music box plays four notes… her tune. Remember them.',true);});
 ['E','C','G','A'].forEach((n,i)=>{
  const px=-7.55+i*0.37;
  box(0.32,0.05,0.4,MATS.white,px,FH+0.82,-2.32);
  addInteract(px,FH+0.85,-2.15,1.6,'Piano key '+n+' [E]',()=>{
   if(typeof triggerReach==='function')triggerReach();
   const freq=MUSIC[i];if(SFX.pianoNote)SFX.pianoNote(freq,0.55);else noteTone(freq,0.16,AU.sfx,2.0);
   if(G.puzzles.pz07)return;
   if(!G.musicPlayed){toast('Wind the music box first.');return;}
   G.musicSeq.push(freq);
   if(G.musicSeq[G.musicSeq.length-1]!==MUSIC[G.musicSeq.length-1]){
     G.musicSeq=[];SFX.fail();toast('Wrong note. The tune breaks.');return;}
   if(G.musicSeq.length===4){solvePuzzle('pz07','Inside the music box: the Brass Bell.');give('bell');}
   else toast('… ('+G.musicSeq.length+'/4)');
  });});
 addItemPickup(-9.2,FH+0.5,3.3,'battery');
 // Bathroom upstairs: mirror writing (PZ08 clue) + scare
 mirrorUnit(9.8,FH+1.75,1.2,-Math.PI/2,1.0,1.4);
 addInteract(9.35,FH+1.6,1.2,1.8,'Read the mirror writing [E]',()=>{
   SFX.paper();G.clues.mirrorNote=true;openNote('mirrorNote');scareMirror();});
 addItemPickup(9.3,FH+0.98,1.2,'bandage');addItemPickup(5.6,FH+0.78,2.9,'battery');
 // Locked Room: safe PZ08
 addNote(14,FH+0.84,1.6,'lockedNote');
 addInteract(16.9,FH+1.2,-11.95,1.9,()=>G.puzzles.pz08?'Safe (open)':'Wall safe — 4-digit code [E]',()=>{
   if(typeof triggerReach==='function')triggerReach();
   if(G.puzzles.pz08){toast('Empty, except a smell of iron.');return;}
   openCode('WALL SAFE — 4 DIGITS','4815',()=>{
     solvePuzzle('pz08','Inside the safe: an Iron Gear.');give('gear');
   },DIFF[G.diff].hints?'The mirror remembers: 48 — 15.':'');});
 addItemPickup(17.3,FH+0.5,-6.5,'battery');
 // Balcony: look at the gate
 addInteract(0,FH+1.3,15.3,2.0,'Look down at the gate [E]',()=>{
   toast('Your bike lies dead beyond the iron gate. The storm is still rising. The only way out is through her house.',true);
   if(SFX.envCreak)SFX.envCreak(0.5);});
 /* cellar: PZ11 valves */
 addNote(-6,0.84,70,'basementNote');
 const valveCols=[['RED',0xa03028,-4],['BLUE',0x2d4a8e,0],['BLACK',0x222226,4]];
 valveCols.forEach(v=>{
  const wheel=new THREE.Mesh(new THREE.TorusGeometry(0.34,0.06,8,20),
   new THREE.MeshStandardMaterial({color:v[1],roughness:0.5,metalness:0.4}));
  wheel.position.set(v[2],1.35,62.45);scene.add(wheel);
  box(0.18,1.35,0.18,MATS.metal,v[2],0.67,62.45);addCollider(v[2],62.45,0.4,0.4,0,1.4);
  addInteract(v[2],1.35,62.9,2.0,'Turn the '+v[0]+' valve [E]',()=>{
   if(typeof triggerReach==='function')triggerReach();
   if(G.puzzles.pz11){toast('The pipes are quiet now.');return;}
   SFX.valve();
   if(G.valveTimer<0){G.valveTimer=DIFF[G.diff].label==='Easy'?90:(DIFF[G.diff].label==='Hard'?45:60);
     G.valveSeq=[];toast('Pressure screams through the pipes — finish the order, quickly!',true);}
   G.valveSeq=G.valveSeq||[];G.valveSeq.push(v[0]);
   const want=['RED','BLUE','BLACK'];
   if(G.valveSeq[G.valveSeq.length-1]!==want[G.valveSeq.length-1]){
     G.valveSeq=[];G.valveTimer=-1;SFX.fail();toast('Wrong valve — pressure resets. Begin again.');return;}
   if(G.valveSeq.length===3){G.valveTimer=-1;G.flags.valvesDone=true;
     solvePuzzle('pz11','Somewhere above, a counterweight drops. The Last Door can move.');}
   else toast('The pipe shudders… ('+G.valveSeq.length+'/3)');
  });});
 addInteract(10,1.1,73.2,2.0,'Climb back to the Kitchen [E]',()=>{
   teleportPlayer(16.4,1.6,-Math.PI/2,'Kitchen',0);});
 addItemPickup(-10.8,0.5,72.8,'battery');addItemPickup(11,0.5,64.5,'bandage');
 addNote(-7,0.84,79,'labNoteText');
 addItemPickup(-8.6,0.9,82.4,'labNote');addItemPickup(-4.2,0.5,75.2,'battery');
 addInteract(-11.5,1.3,79,2.0,'Climb back to the Secret Room [E]',()=>{
   teleportPlayer(-14,-8,0,'Secret Room',0);
   toast('You climb back into the secret room.',true);});
 addNote(7,1.12,81.8,'ritualNote');
 addInteract(7,1.1,80.9,2.1,()=>altarLabel(),()=>altarAction());
}
function openSecretShelf(){
 if(secretShelfCol){const i=colliders.indexOf(secretShelfCol);
  if(i>=0)colliders.splice(i,1);secretShelfCol=null;}
 SFX.door(true);if(SFX.envCreak)SFX.envCreak(0.8);
}
function powerRestored(){
 // lights come on in lived-in rooms; hers stay dark/flickering
 ['Entrance Hall','Living Room','Dining Room','Main Corridor','Staircase Hall','Kitchen',
  'Master Bedroom','Upper Gallery','Guest Bedroom','Upper Corridor','Study','Locked Room',
  "Child's Room",'Basement','Hidden Laboratory'].forEach(r=>{
   if(roomLights[r])roomLights[r].userData.on=true;});
 setTimeout(()=>{if(SFX.distantThud)SFX.distantThud(0.7);},900);
}
function altarLabel(){
 if(G.flags.bellRung)return 'The altar — the house is listening';
 if(G.puzzles.pz09)return 'Ring the bell in her tune [E]';
 const placed=G.flags.ritualPlaced||[];
 return 'Altar — place the ritual objects ('+placed.length+'/3) [E]';
}
function altarAction(){
 if(typeof triggerReach==='function')triggerReach();
 if(G.flags.bellRung){toast('The silence after the bell is different. Kinder.');return;}
 if(G.puzzles.pz09){
   if(!G.puzzles.pz07){toast('You do not know her tune. The music box knows.');return;}
   G.bellSeq=[];G.flags.ringing=true;
   toast('Ring her tune: press 1=E, 2=C, 3=G, 4=A in the music-box order.',true);return;}
 G.flags.ritualPlaced=G.flags.ritualPlaced||[];
 const need=['bell','candle','chalice'];
 const next=need.find(id=>has(id)&&!G.flags.ritualPlaced.includes(id));
 if(!next){toast('The altar waits for: '+need.filter(id=>!G.flags.ritualPlaced.includes(id)).map(id=>ITEMS[id].name).join(', ')+'.');return;}
 take(next);G.flags.ritualPlaced.push(next);SFX.pickup();
 toast('You place the '+ITEMS[next].name+' on the altar. ('+G.flags.ritualPlaced.length+'/3)');
 if(G.flags.ritualPlaced.length===3){
   solvePuzzle('pz09','The three objects sit in the candlelight. Behind you, someone breathes.');
   scareAltar();}
 updateObjective();
}
function frontDoorAction(d){
 if(G.flags.frontOpen){finishGame();return;}
 if(!G.flags.valvesDone){SFX.locked();
  toast('The Last Door. Sealed by a counterweight mechanism — something below must release it.',true);return;}
 if(!G.flags.crankInstalled){
  if(has('crank')){take('crank');G.flags.crankInstalled=true;SFX.unlock();
   toast('The assembled crank seats into the mechanism. Turn it.',true);updateObjective();}
  else{SFX.locked();toast('A crank socket, empty. The handle and its gear are somewhere in this house.',true);}
  return;}
 G.flags.frontOpen=true;G.puzzles.pz12=true;d.locked=false;openDoor(d);SFX.power();
 toast('The Last Door swings open onto the storm…',true);updateObjective();
 setTimeout(()=>{if(G.mode==='playing')finishGame();},2600);
}
function teleportPlayer(x,z,yaw,area,y){
 G.player.pos.set(x,y||0,z);G.player.yaw=yaw;G.area=area;$('areaName').textContent=area;
 SFX.door();fadeBlink();
}
function fadeBlink(){const f=$('fadeBlack');f.style.transition='none';f.style.opacity=1;
 requestAnimationFrame(()=>{f.style.transition='opacity .9s';f.style.opacity=0;});}

/* ---------------- The Ghost (internal name: Keeper) ---------------- */
const Keeper={group:null,pos:new THREE.Vector3(-14,0,6),yaw:0,state:'inactive',path:[],
 suspicion:0,lastKnown:null,loseT:0,searchT:0,stunT:0,stepAcc:0,patrolIdx:0,repathT:0,
 sawHide:false,attackCd:0,humT:0,speedNow:0,attackAnimT:0,appearT:0,crawlAmt:0,
 stateT:0,nextState:null,scare:false,floorT:0,relocateCd:0,visible:false};
// nodes: [x, z, floorBand]
const NODES={
 entrance:[0,11,0],living:[-14,11,0],dining:[14,11,0],
 corrW:[-14,6,0],corrC:[0,6,0],corrE:[14,6,0],corrStorage:[7,6,0],
 stairDoor:[-14,2,0],stairHall:[-10,0,0],stairBottom:[-15,3.4,0],stairMid:[-17,0,0],
 inner:[0,-5,0],innerN:[0,-11,0],bathDoor:[2.5,-9,0],bathG:[7,-9,0],
 storage:[7,0,0],kitchen:[14,0,0],pantry:[14,-9,0],
 secretDoor:[-14,-2,0],secret:[-13,-9,0],
 stairTop:[-17,-3.2,1],landing:[-13,-2,1],landingS:[-14,2.5,1],childDoor:[-14,-2.5,1],
 child:[-14,-9,1],studyDoorW:[-11.5,0,1],study:[-7,0,1],dressing:[-7,-9,1],
 hiddenDoor:[-2,0,1],hidden:[0,-6,1],hiddenN:[0,-12,1],
 bathF1:[7,0,1],linen:[7,-9,1],locked:[14,-2,1],lockedN:[14,-10,1],
 corrUW:[-14,6,1],corrStudy:[-7,6,1],corrUC:[0,6,1],corrBath:[7,6,1],corrUE:[14,6,1],
 master:[-14,11,1],gallery:[0,11,1],balcony:[0,14.9,1],guest:[14,11,1],
 bEntry:[10,71,'b'],bMid:[0,68,'b'],bWest:[-8,68,'b'],lab:[-7,79,'b'],
 ritual:[7,79,'b'],passage:[0,79,'b']};
const EDGES={};
function link(a,b){(EDGES[a]=EDGES[a]||[]).push(b);(EDGES[b]=EDGES[b]||[]).push(a);}
[['entrance','corrC'],['entrance','living'],['entrance','dining'],
 ['corrC','corrW'],['corrC','corrStorage'],['corrStorage','corrE'],['corrC','inner'],
 ['corrW','living'],['corrW','stairDoor'],['stairDoor','stairHall'],
 ['corrE','dining'],['corrE','kitchen'],['corrStorage','storage'],
 ['stairHall','stairBottom'],['stairBottom','stairMid'],['stairMid','stairTop'],
 ['stairHall','inner'],['stairHall','secretDoor'],['secretDoor','secret'],
 ['inner','innerN'],['inner','bathDoor'],['bathDoor','bathG'],['storage','bathG'],
 ['kitchen','pantry'],
 ['stairTop','landing'],['landing','landingS'],['landing','childDoor'],['childDoor','child'],
 ['landing','studyDoorW'],['studyDoorW','study'],['landingS','corrUW'],
 ['study','corrStudy'],['study','dressing'],['study','hiddenDoor'],
 ['hiddenDoor','hidden'],['hidden','hiddenN'],['hiddenDoor','bathF1'],
 ['bathF1','linen'],['bathF1','corrBath'],['locked','lockedN'],['locked','corrUE'],
 ['corrUW','corrStudy'],['corrStudy','corrUC'],['corrUC','corrBath'],['corrBath','corrUE'],
 ['corrUW','master'],['corrUC','gallery'],['corrUE','guest'],
 ['master','gallery'],['gallery','guest'],['gallery','balcony'],
 ['bEntry','bMid'],['bMid','bWest'],['bMid','passage'],['bWest','lab'],
 ['lab','passage'],['passage','ritual']].forEach(e=>link(e[0],e[1]));
const PATROL={0:['corrW','stairHall','corrW','corrC','inner','corrC','corrStorage','storage',
   'corrStorage','corrE','kitchen','corrE','dining','corrE','corrC','entrance','corrC','living','corrW'],
 1:['landing','corrUW','master','corrUW','corrStudy','study','corrStudy','corrUC','gallery',
   'corrUC','corrBath','bathF1','corrBath','corrUE','guest','corrUE','corrUC','corrUW','landingS','landing'],
 b:['bMid','bWest','lab','passage','ritual','passage','bMid','bEntry']};
function nodeY(n){return NODES[n][2]===1?FH:0;}
function nearestNode(x,z,band){
 let best=null,bd=1e9;
 for(const k in NODES){if(NODES[k][2]!==band)continue;
  const d=Math.hypot(NODES[k][0]-x,NODES[k][1]-z);if(d<bd){bd=d;best=k;}}
 return best;
}
function findPath(sx,sz,sy,tx,tz,ty){
 const sBand=floorBand(sy||0,sz),tBand=floorBand(ty||0,tz);
 const s=nearestNode(sx,sz,sBand),t=nearestNode(tx,tz,tBand);
 if(!s||!t)return[{x:tx,z:tz,y:ty||0}];
 const prev={[s]:null},q=[s];
 while(q.length){const n=q.shift();if(n===t)break;
  (EDGES[n]||[]).forEach(m=>{if(!(m in prev)){prev[m]=n;q.push(m);}});}
 if(!(t in prev))return[{x:tx,z:tz,y:ty||0}];
 const path=[];let cur=t;
 while(cur){path.unshift({x:NODES[cur][0],z:NODES[cur][1],y:nodeY(cur)});cur=prev[cur];}
 path.push({x:tx,z:tz,y:ty||0});return path;
}
function buildKeeper(){installKeeperModel();Keeper.group.visible=false;Keeper.appearT=0;}
function ghostFacePlayer(){
 Keeper.yaw=Math.atan2(G.player.pos.x-Keeper.pos.x,G.player.pos.z-Keeper.pos.z);
}
function ghostAppearAt(x,y,z,nextState,scare){
 Keeper.pos.set(x,y,z);Keeper.state='appear';Keeper.stateT=0;
 Keeper.nextState=nextState||'patrol';Keeper.scare=!!scare;
 Keeper.path=[];Keeper.speedNow=0;Keeper.group.visible=true;Keeper.visible=true;
 ghostFacePlayer();
 const pd=dist2D(Keeper.pos,G.player.pos);
 if(SFX.ghostAppear)SFX.ghostAppear(clamp(1-pd/20,0.15,1));
}
function ghostVanish(nextState){
 if(Keeper.state==='vanish')return;
 Keeper.state='vanish';Keeper.stateT=0;Keeper.nextState=nextState||'inactive';
 Keeper.speedNow=0;
}
function startKeeper(){
 if(G.keeperActive)return;G.keeperActive=true;
 // first apparition: end of the main corridor, staring, then gone
 ghostAppearAt(-16.2,0,6,'patrol',true);
 Keeper.stateT=-2.2; // hold the stare before patrol begins
 setTimeout(()=>{toast('A woman in white stands at the end of the corridor. Her hair covers her face.',true);
  if(SFX.whisper)SFX.whisper(0.7,-0.6);},700);
 setTimeout(()=>{if(G.keeperActive&&Keeper.state==='patrol')
  toast('She is gone. But the house is not empty. Do not let her see you.',true);},5200);
}
function keeperInvestigate(x,z,y){
 if(!G.keeperActive||Keeper.state==='chase'||Keeper.scare)return;
 if(Keeper.state==='appear'||Keeper.state==='vanish')return;
 Keeper.state='investigate';Keeper.lastKnown={x:x,z:z,y:y||0};
 Keeper.path=findPath(Keeper.pos.x,Keeper.pos.z,Keeper.pos.y,x,z,y||0);
}
function ghostRelocateNearPlayer(){
 // dynamic spawning with purpose: after key pickups she haunts your floor
 if(!G.keeperActive||Keeper.state==='chase'||Keeper.scare)return;
 if(Keeper.relocateCd>0)return;
 const P=G.player,band=floorBand(P.pos.y,P.pos.z);
 if(floorBand(Keeper.pos.y,Keeper.pos.z)===band&&dist2D(Keeper.pos,P.pos)<14)return;
 Keeper.relocateCd=25;
 const cands=Object.keys(NODES).filter(k=>NODES[k][2]===band&&
  Math.hypot(NODES[k][0]-P.pos.x,NODES[k][1]-P.pos.z)>10);
 if(!cands.length)return;
 const n=cands[Math.random()*cands.length|0];
 ghostVanish('relocate');
 Keeper.relocateTo={x:NODES[n][0],y:nodeY(n),z:NODES[n][1]};
 if(SFX.whisper)SFX.whisper(0.55,Math.random()<0.5?-0.8:0.8);
}
function onKeyPickup(id){
 if(['silverKey','gear','diary','crank','bell'].includes(id))ghostRelocateNearPlayer();
}
function losBlocked(ax,ay,az,bx,by,bz){
 const eyeA=ay+1.55,eyeB=by+1.55;
 for(const c of colliders){
  if(c.y1<Math.min(eyeA,eyeB)-0.35)continue;      // low furniture does not block sight
  if(c.y0>Math.max(eyeA,eyeB)+0.2)continue;       // other floor
  if(segRect(ax,az,bx,bz,c))return true;
 }return false;
}
function segRect(ax,az,bx,bz,c){
 const pad=0.06,minX=c.minX+pad,maxX=c.maxX-pad,minZ=c.minZ+pad,maxZ=c.maxZ-pad;
 if(minX>=maxX||minZ>=maxZ)return false;
 let t0=0,t1=1;const dx=bx-ax,dz=bz-az;
 const p=[-dx,dx,-dz,dz],q=[ax-minX,maxX-ax,az-minZ,maxZ-az];
 for(let i=0;i<4;i++){if(Math.abs(p[i])<1e-9){if(q[i]<0)return false;}
  else{const r=q[i]/p[i];if(p[i]<0){if(r>t1)return false;if(r>t0)t0=r;}
  else{if(r<t0)return false;if(r<t1)t1=r;}}}
 return t1>t0+0.02&&t0<0.98;
}
function collideMove(pos,dx,dz,radius){
 pos.x+=dx;pos.z+=dz;
 for(let iter=0;iter<2;iter++)for(const c of colliders){
  if(c.y1<=pos.y+0.35||c.y0>=pos.y+1.7)continue; // other floor / overhead
  const nx=clamp(pos.x,c.minX,c.maxX),nz=clamp(pos.z,c.minZ,c.maxZ);
  const ddx=pos.x-nx,ddz=pos.z-nz,d2=ddx*ddx+ddz*ddz;
  if(d2<radius*radius){
   if(d2>1e-8){const d=Math.sqrt(d2);pos.x=nx+ddx/d*radius;pos.z=nz+ddz/d*radius;}
   else{
    const pl=pos.x-c.minX,pr=c.maxX-pos.x,pt=pos.z-c.minZ,pb=c.maxZ-pos.z;
    const m=Math.min(pl,pr,pt,pb);
    if(m===pl)pos.x=c.minX-radius;else if(m===pr)pos.x=c.maxX+radius;
    else if(m===pt)pos.z=c.minZ-radius;else pos.z=c.maxZ+radius;
   }
  }
 }
}
function keeperMove(dt,speed){
 if(!Keeper.path||!Keeper.path.length){Keeper.speedNow=0;return true;}
 Keeper.speedNow=speed;
 const t=Keeper.path[0],dx=t.x-Keeper.pos.x,dz=t.z-Keeper.pos.z,d=Math.hypot(dx,dz);
 if(d<0.45){Keeper.path.shift();return Keeper.path.length===0;}
 const vx=dx/d*speed*dt,vz=dz/d*speed*dt;
 collideMove(Keeper.pos,vx,vz,0.42);
 Keeper.yaw=Math.atan2(dx,dz);
 Keeper.stepAcc+=speed*dt;
 if(Keeper.stepAcc>1.9){Keeper.stepAcc=0;
  const pd=dist2D(Keeper.pos,G.player.pos);
  SFX.keeperStep(clamp(1.15-pd/22,0,1),surfaceAt(Keeper.pos.x,Keeper.pos.z,Keeper.pos.y));}
 return false;
}
function updateKeeper(dt){
 if(!G.keeperActive)return;
 const D=DIFF[G.diff],P=G.player;
 Keeper.relocateCd=Math.max(0,Keeper.relocateCd-dt);
 Keeper.attackCd=Math.max(0,Keeper.attackCd-dt);
 // feet follow floor/ramp
 const gy=groundHeightAt(Keeper.pos.x,Keeper.pos.z,Keeper.pos.y);
 Keeper.pos.y+=(gy-Keeper.pos.y)*Math.min(1,dt*7);
 const pd=dist2D(Keeper.pos,P.pos),dy=Math.abs(Keeper.pos.y-P.pos.y);
 const pd3=Math.hypot(pd,dy*1.3);
 const pBand=floorBand(P.pos.y,P.pos.z),kBand=floorBand(Keeper.pos.y,Keeper.pos.z);
 // cellar separation: she cannot path between house and cellar; she reappears
 if(pBand!==kBand&&(pBand==='b'||kBand==='b')&&!Keeper.scare&&
    Keeper.state!=='appear'&&Keeper.state!=='vanish'){
  Keeper.floorT+=dt;
  if(Keeper.floorT>5){Keeper.floorT=0;
   const dest=pBand==='b'?{x:10,y:0,z:71}:{x:14,y:0,z:0};
   ghostVanish('relocate');Keeper.relocateTo=dest;
   if(SFX.whisper)SFX.whisper(0.6,0);}
 }else Keeper.floorT=0;
 // perception
 let canSee=false;
 if(!Keeper.scare&&Keeper.appearT>0.6&&!P.hidden&&pd<D.sight&&dy<1.9){
  const ang=Math.atan2(P.pos.x-Keeper.pos.x,P.pos.z-Keeper.pos.z);
  let da=Math.abs(((ang-Keeper.yaw+Math.PI*3)%(Math.PI*2))-Math.PI);
  const fov=P.flash?1.25:0.98;
  if(da<fov&&!losBlocked(Keeper.pos.x,Keeper.pos.y,Keeper.pos.z,P.pos.x,P.pos.y,P.pos.z))canSee=true;
  if(pd<2.2&&!losBlocked(Keeper.pos.x,Keeper.pos.y,Keeper.pos.z,P.pos.x,P.pos.y,P.pos.z))canSee=true;
 }
 if(P.hidden&&Keeper.sawHide&&pd<3&&dy<1.6&&Keeper.state==='chase')canSee=true;
 if(canSee){
  const rate=clamp(2.2-pd/D.sight*1.7,0.35,2.2)*(P.crouch?0.55:1)*(P.flash?1.35:1);
  Keeper.suspicion=clamp(Keeper.suspicion+rate*dt,0,1);
  Keeper.lastKnown={x:P.pos.x,z:P.pos.z,y:P.pos.y};Keeper.loseT=0;
 }else{
  Keeper.suspicion=clamp(Keeper.suspicion-dt*0.10,0,1);
  if(Keeper.state==='chase')Keeper.loseT+=dt;
 }
 if(!Keeper.scare&&P.noise>0&&Keeper.state!=='chase'&&
    pd3<Math.min(D.hear,P.noise*(dy>1.9?0.55:1))){
  Keeper.suspicion=clamp(Keeper.suspicion+dt*0.8,0,1);
  if(P.noise>9||Keeper.suspicion>0.55)keeperInvestigate(P.pos.x,P.pos.z,P.pos.y);
 }
 if(Keeper.suspicion>=1&&Keeper.state!=='chase'&&Keeper.stunT<=0&&!Keeper.scare){
  Keeper.state='chase';Keeper.crawlAmt=0;
  if(SFX.scream)SFX.scream(0.85);else SFX.stinger();
  toast('SHE HAS SEEN YOU — RUN!',true);
 }
 if(Keeper.stunT>0){Keeper.stunT-=dt;Keeper.speedNow=0;}
 else switch(Keeper.state){
  case 'appear':{
   Keeper.stateT+=dt;Keeper.appearT=clamp(Keeper.appearT+dt/1.1,0,1);
   Keeper.speedNow=0;
   if(Keeper.scare)ghostFacePlayer();
   if(Keeper.stateT>0&&Keeper.appearT>=1){
    Keeper.state=Keeper.nextState||'patrol';Keeper.stateT=0;
    if(Keeper.state==='patrol'){Keeper.scare=false;Keeper.path=[];}
    if(Keeper.state==='crawl'){
     Keeper.path=findPath(Keeper.pos.x,Keeper.pos.z,Keeper.pos.y,P.pos.x,P.pos.z,P.pos.y);}
    if(Keeper.state==='chase'){Keeper.scare=false;
     if(SFX.scream)SFX.scream(0.8);toast('SHE HAS SEEN YOU — RUN!',true);}
   }
   break;}
  case 'vanish':{
   Keeper.stateT+=dt;Keeper.appearT=clamp(Keeper.appearT-dt/0.8,0,1);
   Keeper.speedNow=0;
   if(Keeper.appearT<=0){
    Keeper.group.visible=false;Keeper.visible=false;Keeper.scare=false;Keeper.crawlAmt=0;
    if(Keeper.nextState==='relocate'&&Keeper.relocateTo){
     const r=Keeper.relocateTo;Keeper.relocateTo=null;
     ghostAppearAt(r.x,r.y,r.z,'patrol',false);
    }else Keeper.state='inactive';
   }
   break;}
  case 'crawl':{
   Keeper.crawlAmt=clamp(Keeper.crawlAmt+dt*1.6,0,1);
   Keeper.repathT-=dt;
   if(Keeper.repathT<=0){Keeper.repathT=0.7;
    Keeper.path=findPath(Keeper.pos.x,Keeper.pos.z,Keeper.pos.y,P.pos.x,P.pos.z,P.pos.y);}
   keeperMove(dt,1.55);
   if(pd<2.3||keeperMoveDone()){ghostVanish('inactive');
    if(SFX.whisper)SFX.whisper(0.9,0);
    toast('She was crawling. Then she was not there at all.',true);}
   break;}
  case 'patrol':{
   Keeper.crawlAmt=clamp(Keeper.crawlAmt-dt*2,0,1);
   if(keeperMove(dt,D.keeperSpeed)){
    const list=PATROL[kBand]||PATROL[0];
    Keeper.patrolIdx=(Keeper.patrolIdx+1)%list.length;
    const n=NODES[list[Keeper.patrolIdx]];
    Keeper.path=findPath(Keeper.pos.x,Keeper.pos.z,Keeper.pos.y,n[0],n[1],nodeY(list[Keeper.patrolIdx]));
   }break;}
  case 'investigate':{
   if(keeperMove(dt,D.keeperSpeed*1.25)){
    Keeper.state='search';Keeper.searchT=D.search*0.55;Keeper.path=[];
   }break;}
  case 'search':{
   Keeper.searchT-=dt;Keeper.yaw+=Math.sin(G.time*0.9)*dt*1.1;
   if(!Keeper.path.length&&Math.random()<dt*0.35){
    const a=rand(0,Math.PI*2),r=rand(2,5.5);
    const tx=Keeper.lastKnown?Keeper.lastKnown.x+Math.cos(a)*r:Keeper.pos.x;
    const tz=Keeper.lastKnown?Keeper.lastKnown.z+Math.sin(a)*r:Keeper.pos.z;
    const ty=Keeper.lastKnown?Keeper.lastKnown.y:Keeper.pos.y;
    Keeper.path=findPath(Keeper.pos.x,Keeper.pos.z,Keeper.pos.y,tx,tz,ty);
   }
   keeperMove(dt,D.keeperSpeed*0.9);
   if(Keeper.searchT<=0){Keeper.state='patrol';Keeper.path=[];Keeper.suspicion=0;Keeper.sawHide=false;}
   break;}
  case 'chase':{
   Keeper.crawlAmt=clamp(Keeper.crawlAmt-dt*3,0,1);
   Keeper.repathT-=dt;
   const tx=canSee?P.pos.x:(Keeper.lastKnown?Keeper.lastKnown.x:P.pos.x);
   const tz=canSee?P.pos.z:(Keeper.lastKnown?Keeper.lastKnown.z:P.pos.z);
   const ty=canSee?P.pos.y:(Keeper.lastKnown?Keeper.lastKnown.y:P.pos.y);
   if(Keeper.repathT<=0){Keeper.repathT=0.55;
    Keeper.path=findPath(Keeper.pos.x,Keeper.pos.z,Keeper.pos.y,tx,tz,ty);}
   keeperMove(dt,D.chaseSpeed);
   if(pd<1.25&&dy<1.6&&Keeper.attackCd<=0)keeperAttack();
   if(!canSee&&Keeper.loseT>D.chaseMem){
    Keeper.state='search';Keeper.searchT=D.search;Keeper.suspicion=0.55;Keeper.path=[];
    toast('You have lost her. Stay quiet…',true);
   }
   break;}
 }
 function keeperMoveDone(){return !Keeper.path||!Keeper.path.length;}
 // she opens unlocked doors in her way (same floor)
 if(Keeper.appearT>0.5)doors.forEach(d=>{
  if(!d.open&&!d.locked&&Math.abs(d.py-Keeper.pos.y)<1.5&&
     Math.hypot(d.px-Keeper.pos.x,d.pz-Keeper.pos.z)<1.5)openDoor(d);});
 if(Keeper.state==='search'&&!Keeper.path.length)Keeper.speedNow=0;
 const g=Keeper.group;g.position.copy(Keeper.pos);g.rotation.y=Keeper.yaw;
 animateKeeperModel(dt,Keeper.speedNow||0);
 // humming / whisper tell
 Keeper.humT-=dt;
 if(Keeper.humT<=0){Keeper.humT=3.2;
  if(pd3<19&&Keeper.state!=='chase'&&Keeper.appearT>0.5)SFX.hum(clamp(1-pd3/19,0,1));}
}
function keeperAttack(){
 const P=G.player;Keeper.attackCd=4;Keeper.stunT=2.2;Keeper.attackAnimT=0.55;
 Keeper.state='search';Keeper.searchT=DIFF[G.diff].search*0.6;
 Keeper.suspicion=0.5;Keeper.sawHide=false;
 P.health-=45;if(SFX.scream)SFX.scream(0.7);else SFX.stinger();
 const dx=P.pos.x-Keeper.pos.x,dz=P.pos.z-Keeper.pos.z,d=Math.max(0.3,Math.hypot(dx,dz));
 collideMove(P.pos,dx/d*1.6,dz/d*1.6,0.36);
 if(P.hidden){P.hidden=null;$('hideVignette').classList.add('hidden');}
 if(P.health<=0){P.health=0;die();}
 else toast('Her hand is ice. Break away and hide! ('+Math.round(P.health)+' health)',true);
}
function die(){
 G.mode='dead';document.exitPointerLock&&document.exitPointerLock();
 $('death').classList.remove('hidden');
 if(SFX.scream)SFX.scream(1);else SFX.stinger();
}
function respawn(){
 const c=G.checkpoint;P_reset(c.x,c.z,c.yaw,c.y||0);
 G.player.health=100;G.player.stamina=100;G.player.hidden=null;
 $('hideVignette').classList.add('hidden');$('death').classList.add('hidden');
 Keeper.state='patrol';Keeper.suspicion=0;Keeper.path=[];Keeper.sawHide=false;
 Keeper.speedNow=0;Keeper.attackAnimT=0;Keeper.scare=false;Keeper.crawlAmt=0;
 Keeper.appearT=1;Keeper.group.visible=G.keeperActive;
 const band=floorBand(G.player.pos.y,G.player.pos.z);
 const home=band==='b'?[-8,0,68]:(band===1?[-13,FH,-2]:[-14,0,6]);
 Keeper.pos.set(home[0],home[1],home[2]);
 G.mode='playing';lockPointer();
 toast('You wake at the checkpoint. The house is quiet — for now.',true);
}
function P_reset(x,z,yaw,y){G.player.pos.set(x,y||0,z);G.player.yaw=yaw;G.player.pitch=0;}
function toggleHide(kind,x,z,y){
 const P=G.player;
 if(typeof dropHeldProp==='function'&&typeof heldProp!=='undefined'&&heldProp)dropHeldProp();
 if(P.hidden){P.hidden=null;$('hideVignette').classList.add('hidden');SFX.door();toast('You slip out.');return;}
 if(Keeper.state==='chase'&&dist2D(Keeper.pos,P.pos)<9&&Math.abs(Keeper.pos.y-P.pos.y)<1.8&&
    !losBlocked(Keeper.pos.x,Keeper.pos.y,Keeper.pos.z,P.pos.x,P.pos.y,P.pos.z)){
  Keeper.sawHide=true;toast('She saw you climb in!',true);SFX.stinger();}
 P.hidden=kind;$('hideVignette').classList.remove('hidden');SFX.door();
 toast(kind==='bed'?'Under the bed. Hold your breath.':'Inside the wardrobe. Hold your breath.',true);
}
/* ---- story scare beats (controlled, not random) ---- */
function scareDiary(){
 if(G.flags.scareDiary)return;G.flags.scareDiary=true;
 setTimeout(()=>{if(SFX.whisper)SFX.whisper(0.85,-0.9);
  toast('A whisper, right behind you: "…that is mine…"',true);
  flickerBoost('Staircase Hall',2.5);},600);
}
function scareMirror(){
 if(G.flags.scareMirror)return;G.flags.scareMirror=true;
 setTimeout(()=>{if(SFX.ghostAppear)SFX.ghostAppear(0.55);
  if(SFX.whisper)SFX.whisper(0.7,0.5);
  toast('For a moment, someone stood behind you in the glass. Hair over her face.',true);},400);
}
function scareAltar(){
 if(G.flags.scareAltar)return;G.flags.scareAltar=true;
 if(SFX.whisper)SFX.whisper(0.9,0);
 if(G.keeperActive&&Keeper.state!=='chase')
  ghostAppearAt(0,0,79,'patrol',true),Keeper.stateT=-2.0;
 toast('In the passage doorway, she stands watching the altar.',true);
}
function onEnterArea(area){
 G.visited[area]=true;
 const P=G.player;
 if(area==='Main Corridor'&&!G.keeperActive&&G.puzzles.pz01)startKeeper();
 if(area==='Staircase Hall'&&G.puzzles.pz01&&G.checkpoint.area!=='Staircase Hall'){
  G.checkpoint={x:-10,y:0,z:2,yaw:0,area:'Staircase Hall'};
  toast('Checkpoint — the staircase hall.',true);saveGame(true);}
 if(area==='Landing'&&!G.flags.cpLanding){G.flags.cpLanding=true;
  G.checkpoint={x:-13,y:FH,z:2,yaw:0,area:'Landing'};
  toast('Checkpoint — the first floor. She walks here too.',true);saveGame(true);}
 if(area==='Hidden Corridor'&&!G.flags.scareCrawl&&G.keeperActive&&Keeper.state!=='chase'){
  G.flags.scareCrawl=true;
  ghostAppearAt(0,FH,-12.5,'crawl',true);
  if(SFX.whisper)SFX.whisper(0.8,0);
  toast('Something is crawling in the hidden corridor…',true);}
 if(area==='Balcony'&&!G.flags.scareBalcony&&G.keeperActive&&Keeper.state!=='chase'){
  G.flags.scareBalcony=true;
  ghostAppearAt(3.6,FH,15.15,'patrol',true);Keeper.stateT=-3.2;Keeper.yaw=0;
  toast('She stands at the railing, looking at the gate. As if she is still waiting to leave.',true);}
 if(area==='Locked Room'&&!G.flags.scareLocked&&G.keeperActive){
  G.flags.scareLocked=true;
  ghostAppearAt(14,FH,-11,'chase',false);
  toast('This was her room. She remembers.',true);}
 if(area==='Master Bedroom'&&G.flags.powerOn&&!G.flags.scarePicture){
  G.flags.scarePicture=true;
  setTimeout(()=>{fallDamagedPicture();},1400);}
 if(area==="Child's Room"&&!G.flags.scareRocking){
  G.flags.scareRocking=true;G.flags.rockingT=7;
  if(SFX.rockingChair)SFX.rockingChair(0.8);
  setTimeout(()=>{if(SFX.whisper)SFX.whisper(0.6,-0.5);
   toast('The rocking chair moves by itself. Slowly. As if someone just stood up.',true);},900);}
 if(area==='Secret Room'&&!G.flags.scareSecret){
  G.flags.scareSecret=true;
  if(SFX.whisper)SFX.whisper(0.75,0.7);
  toast('The secret room. The air smells of earth and old flowers.',true);}
}
let damagedPictureFallen=false;
function fallDamagedPicture(){
 if(damagedPictureFallen||!pictureMeshes.damaged)return;
 damagedPictureFallen=true;
 const g=pictureMeshes.damaged.group;
 g.rotation.x=-0.5;g.position.y-=1.15;g.position.z-=0.35;
 if(SFX.pictureFall)SFX.pictureFall();
 setTimeout(()=>{if(SFX.whisper)SFX.whisper(0.7,0.4);
  toast('The damaged photograph fell by itself. The torn place where she stood faces up.',true);},500);
}
const flickerBoosts={};
function flickerBoost(room,secs){flickerBoosts[room]=Math.max(flickerBoosts[room]||0,secs);}

/* ---------------- player + input ---------------- */
const keys={};
let currentInteract=null,codeState=null,settingsReturn='menu';
function lockPointer(){if(renderer&&renderer.domElement.requestPointerLock)renderer.domElement.requestPointerLock();}
document.addEventListener('pointerlockchange',()=>{
 const locked=document.pointerLockElement===renderer.domElement;
 if(!locked&&G.mode==='playing'){G.mode='paused';$('pause').classList.remove('hidden');}
});
document.addEventListener('mousemove',e=>{
 if(G.mode!=='playing'||document.pointerLockElement!==renderer.domElement)return;
 if(keys.KeyQ&&typeof heldProp!=='undefined'&&heldProp&&typeof rotateHeld==='function'){
  rotateHeld(e.movementX,e.movementY);return;
 }
 G.player.yaw-=e.movementX*0.0021*G.settings.sens;
 G.player.pitch=clamp(G.player.pitch-e.movementY*0.0021*G.settings.sens,-1.35,1.35);
});
document.addEventListener('mousedown',e=>{
 if(G.mode!=='playing'||document.pointerLockElement!==renderer.domElement)return;
 if(e.button===0&&typeof heldProp!=='undefined'&&heldProp&&typeof throwHeldProp==='function'){
  if(typeof triggerReach==='function')triggerReach();throwHeldProp();
 }
});
document.addEventListener('keydown',e=>{
 keys[e.code]=true;
 if(codeState){codeKey(e);return;}
 if(G.flags.ringing&&['Digit1','Digit2','Digit3','Digit4'].includes(e.code)){bellKey(e.code);return;}
 if(G.mode==='playing'){
  if(e.code==='KeyQ'&&typeof setInspecting==='function')setInspecting(true);
  if(e.code==='KeyR'&&typeof heldProp!=='undefined'&&heldProp&&typeof throwHeldProp==='function'){
   if(typeof triggerReach==='function')triggerReach();throwHeldProp();}
  else if(e.code==='KeyE'){
   const holding=typeof heldProp!=='undefined'&&heldProp;
   if(holding&&(!currentInteract||currentInteract.prop)){
    if(typeof triggerReach==='function')triggerReach();
    if(typeof dropHeldProp==='function')dropHeldProp();
   }else if(currentInteract){
    if(typeof triggerReach==='function')triggerReach();
    currentInteract.action();
   }
  }
  if(e.code==='KeyF')toggleFlash();
  if(e.code==='KeyM')strikeMatch();
  if(e.code==='Tab'||e.code==='KeyI'){e.preventDefault();openInventory();}
  if(e.code==='KeyC'||e.code==='ControlLeft')G.player.crouch=!G.player.crouch;
 }
 else if(G.mode==='overlay'){
  if(e.code==='Tab'||e.code==='KeyI'||e.code==='Escape')closeOverlays(true);
  if(e.code==='KeyE')closeOverlays(true);
 }
});
document.addEventListener('keyup',e=>{keys[e.code]=false;
 if(e.code==='KeyQ'&&typeof setInspecting==='function')setInspecting(false);});
function playMatchStrike(){
 if(!AU.ctx)return;const C=AU.ctx,t=C.currentTime;
 const src=C.createBufferSource();src.buffer=noiseBuffer(0.5);
 const f=C.createBiquadFilter();f.type='bandpass';f.Q.value=1.1;
 f.frequency.setValueAtTime(900,t);f.frequency.exponentialRampToValueAtTime(3400,t+0.16);
 f.frequency.exponentialRampToValueAtTime(700,t+0.42);
 const g=C.createGain();g.gain.setValueAtTime(0.0001,t);
 g.gain.exponentialRampToValueAtTime(0.22,t+0.13);
 g.gain.exponentialRampToValueAtTime(0.05,t+0.3);
 g.gain.exponentialRampToValueAtTime(0.0001,t+0.5);
 src.connect(f);f.connect(g);g.connect(AU.sfx);src.start(t);src.stop(t+0.55);
}
function strikeMatch(){
 const P=G.player;
 if(P.matchT>0){toast('The match is already burning.');return;}
 if(P.matches<=0){toast('No matches left.');SFX.click();return;}
 P.matches--;G.inv.matches=P.matches;P.matchT=18;playMatchStrike();
 toast('Match lit ('+P.matches+' left). "Hello? Is anyone here?"',true);
}
function toggleFlash(){
 const P=G.player;
 if(!P.hasFlash){toast('You have no flashlight yet.');return;}
 if(!P.flash&&P.battery<=0){toast('The battery is dead. Find an AA battery.');SFX.click();return;}
 P.flash=!P.flash;SFX.click();
}
function updatePlayer(dt){
 const P=G.player;
 let mx=0,mz=0;
 if(keys.KeyW)mz+=1;if(keys.KeyS)mz-=1;if(keys.KeyA)mx-=1;if(keys.KeyD)mx+=1;
 const moving=(mx||mz)&&!P.hidden;
 const wantRun=(keys.ShiftLeft||keys.ShiftRight)&&moving&&!P.crouch;
 const running=wantRun&&P.stamina>1;
 let speed=P.crouch?1.55:(running?5.1:3.15);
 if(running)P.stamina=Math.max(0,P.stamina-dt*24);
 else P.stamina=Math.min(100,P.stamina+dt*(moving?9:15));
 P.speedNow=moving?speed:0;
 P.noise=!moving?0:(P.crouch?2.0:(running?13.5:6.0));
 if(moving){
  const len=Math.hypot(mx,mz);mx/=len;mz/=len;
  const sin=Math.sin(P.yaw),cos=Math.cos(P.yaw);
  const fx=-sin,fz=-cos,rx=cos,rz=-sin;
  const vx=(fx*mz+rx*mx)*speed*dt,vz=(fz*mz+rz*mx)*speed*dt;
  collideMove(P.pos,vx,vz,0.36);
  P.stepAcc+=speed*dt;P.bobT+=dt*(running?11:8);
  const stride=running?2.5:2.0;
  if(P.stepAcc>stride){P.stepAcc=0;SFX.step(surfaceAt(P.pos.x,P.pos.z,P.pos.y),running,P.crouch);}
 }
 // feet follow floor / staircase ramp
 const gy=groundHeightAt(P.pos.x,P.pos.z,P.pos.y);
 if(Math.abs(gy-P.pos.y)>1.6)P.pos.y=gy;
 else P.pos.y+=(gy-P.pos.y)*Math.min(1,dt*11);
 if(P.flash){
  P.battery=Math.max(0,P.battery-dt*DIFF[G.diff].battDrain*0.62);
  if(P.battery<=0){P.flash=false;toast('The flashlight dies.');SFX.click();}
 }
 const eyeH=P.hidden?1.25:(P.crouch?1.08:1.62);
 const bob=(G.settings.bob&&moving)?Math.sin(P.bobT)*0.035:0;
 camera.position.set(P.pos.x,P.pos.y+eyeH+bob,P.pos.z);
 camera.rotation.order='YXZ';camera.rotation.y=P.yaw;camera.rotation.x=P.pitch;
 const flick=P.battery<18&&P.flash?(Math.random()<0.12?0.25:1):1;
 flashLight.intensity=P.flash?1.35*flick*G.settings.bright:0;
 if(typeof getFlashlightWorld==='function'&&P.hasFlash)getFlashlightWorld(flashLight.position);
 else flashLight.position.copy(camera.position);
 const dir=new THREE.Vector3();camera.getWorldDirection(dir);
 flashLight.target.position.copy(camera.position).add(dir.multiplyScalar(9));
 if(P.matchT>0){P.matchT-=dt;
  if(P.matchT<=0){P.matchT=0;toast('The match burns out.');}}
 matchLight.position.copy(camera.position).add(dir.clone().multiplyScalar(0.45));
 matchLight.position.y-=0.18;
 matchLight.intensity=P.matchT>0?(0.95+Math.sin(G.time*23)*0.14+Math.random()*0.16)*G.settings.bright:0;
 const ar=roomAt(P.pos.x,P.pos.z,P.pos.y);
 if(ar&&ar!==G.area){G.area=ar;$('areaName').textContent=ar;onEnterArea(ar);}
 currentInteract=null;let best=1e9;
 const fwd=new THREE.Vector3();camera.getWorldDirection(fwd);
 for(const it of interactables){
  if(!it.enabled||!it.cond())continue;
  const ix=it.prop?it.prop.group.position.x:it.pos.x;
  const iy=it.prop?it.prop.group.position.y:it.pos.y;
  const iz=it.prop?it.prop.group.position.z:it.pos.z;
  if(Math.abs(iy-(P.pos.y+1.2))>1.75)continue; // not through floors/ceilings
  const d=Math.hypot(ix-P.pos.x,iz-P.pos.z);
  if(d>it.radius)continue;
  const dx=ix-P.pos.x,dz=iz-P.pos.z,dl=Math.max(0.001,Math.hypot(dx,dz));
  const dot=(dx/dl)*fwd.x+(dz/dl)*fwd.z;
  if(it.prop){if(dot<0.55&&d>0.75)continue;}
  else if(dot<0.25&&d>0.9)continue;
  const score=d+(it.priority||0)*0.85-dot*0.4;
  if(score<best){best=score;currentInteract=it;}
 }
 const pr=$('prompt');
 const holding=typeof heldProp!=='undefined'&&heldProp;
 if(holding&&(!currentInteract||currentInteract.prop)){
  pr.textContent='Drop [E] · Throw [Click / R] · Inspect [hold Q + mouse]';
  pr.classList.remove('hidden');
 }else if(currentInteract){
  pr.textContent=typeof currentInteract.label==='function'?currentInteract.label():currentInteract.label;
  pr.classList.remove('hidden');
 }else pr.classList.add('hidden');
 $('healthFill').style.width=P.health+'%';
 $('staminaFill').style.width=P.stamina+'%';
 $('batteryFill').style.width=P.battery+'%';
 $('batteryCount').textContent=has('battery')?('×'+G.inv.battery+' spare'):'';
 const kd=G.keeperActive?Math.hypot(dist2D(Keeper.pos,P.pos),Math.abs(Keeper.pos.y-P.pos.y)*1.3):99;
 const danger=Keeper.state==='chase'?1:clamp(Keeper.suspicion,0,1)*0.8+clamp(1-kd/14,0,1)*0.35;
 $('dangerVignette').style.boxShadow='inset 0 0 180px rgba(160,0,0,'+(danger*0.55)+')';
 G.heartT=(G.heartT||0)-dt;
 if(danger>0.25&&G.heartT<=0){G.heartT=lerp(1.15,0.5,danger);SFX.heart(danger);}
 if(G.valveTimer>0){G.valveTimer-=dt;
  if(G.valveTimer<=0){G.valveTimer=-1;G.valveSeq=[];SFX.fail();
   toast('The pressure returns. The valves reset — begin again.',true);}}
 G.minimapT=(G.minimapT||0)-dt;
 if(G.minimapT<=0){G.minimapT=0.12;drawMinimap();}
}
/* ---------------- atmosphere update ---------------- */
let envT=14,whisperT=30,clockT=0,eyeT=0;
function updateLighting(dt,dark){
 const ghostRoom=G.keeperActive&&Keeper.appearT>0.4?
  roomAt(Keeper.pos.x,Keeper.pos.z,Keeper.pos.y):null;
 for(const room in flickerBoosts){
  flickerBoosts[room]-=dt;if(flickerBoosts[room]<=0)delete flickerBoosts[room];}
 dynLights.forEach(L=>{
  const u=L.userData;
  let f=1;
  if(u.flicker||flickerBoosts[u.room]){
   f=0.9+Math.sin(G.time*11+u.seed*7)*0.07+(Math.random()<0.03?-0.45:0);
   if(flickerBoosts[u.room]&&Math.random()<0.16)f*=rand(0.1,0.6);
  }
  if(u.kind==='candle')f=0.88+Math.sin(G.time*13+u.seed*9)*0.12+Math.random()*0.08;
  // lights die/flicker as she nears
  if(ghostRoom&&u.room===ghostRoom&&u.kind==='room'){
   const pd=dist2D(Keeper.pos,G.player.pos);
   if(pd<9)f*=clamp(pd/9,0.12,1)*(Math.random()<0.1?0.25:1);
  }
  L.intensity=(u.on?u.base:0)*0.72*f*G.settings.bright*dark;
  if(u.bulbMat){
   const on=u.on&&L.intensity>0.03;
   u.bulbMat.color.setHex(on?0xffd9a0:0x3a3226);
  }
 });
}
function updateAtmosphere(dt){
 // pendulum clocks
 pendulums.forEach((p,i)=>{p.rotation.z=Math.sin(G.time*2.2+i*1.7)*0.32;});
 // dust drift
 dustSystems.forEach((d,i)=>{d.rotation.y=Math.sin(G.time*0.02+i)*0.01;
  d.position.y=Math.sin(G.time*0.13+i*2)*0.05;});
 // secret bookshelf swing
 if(secretShelf){
  const target=G.puzzles.pz04?-1.85:0;
  secretShelfAngle+=(target-secretShelfAngle)*Math.min(1,dt*2.2);
  secretShelf.rotation.y=secretShelfAngle;
 }
 // rocking chair scare
 const rock=window.__rockingChair;
 if(rock){
  if(G.flags.rockingT>0){G.flags.rockingT-=dt;
   rock.rotation.x=Math.sin(G.time*2.4)*0.09*Math.min(1,G.flags.rockingT);}
  else rock.rotation.x*=0.95;
 }
 // mysterious woman: eyes follow the player
 eyeT-=dt;
 if(eyeT<=0){eyeT=0.4;
  if(pictureMeshes.woman&&G.player.pos){
   const dz=G.player.pos.z-(-9);
   const tex=Math.abs(dz)<1.2?TEX.picWomanC:(dz>0?TEX.picWomanL:TEX.picWomanR);
   if(pictureMeshes.woman.canvas.material.map!==tex){
    pictureMeshes.woman.canvas.material.map=tex;
    pictureMeshes.woman.canvas.material.needsUpdate=true;}
  }
 }
 // lightable candle props: auto-light when held (matches), light follows
 try{
  const held=(typeof heldProp!=='undefined')?heldProp:null;
  if(held&&held.type==='candle'&&held.userData&&!held.userData.lit&&
     typeof setCandleLit==='function'){
   setCandleLit(held,true);
   toast('You light the candle from your matches. It gutters — she is near, or the house is breathing.',true);
  }
  let lit=null;
  if(typeof Props!=='undefined')for(const p of Props){
   if(p.type==='candle'&&p.userData&&p.userData.lit){lit=p;break;}}
  if(lit){
   candleLight.position.copy(lit.group.position);candleLight.position.y+=0.22;
   candleLight.intensity=(0.62+Math.sin(G.time*15)*0.1+Math.random()*0.1)*G.settings.bright;
  }else candleLight.intensity=0;
 }catch(e){candleLight.intensity=0;}
 if(G.mode!=='playing')return;
 // environmental sounds: house settling, distant thuds
 envT-=dt;
 if(envT<=0){envT=rand(16,40);
  if(Math.random()<0.65){if(SFX.envCreak)SFX.envCreak(rand(0.3,0.8));}
  else if(SFX.distantThud)SFX.distantThud(rand(0.35,0.8));}
 // ghost whispers (spatial pan toward her), not during chase
 whisperT-=dt;
 if(whisperT<=0){whisperT=rand(24,48);
  if(G.keeperActive&&Keeper.state!=='chase'&&Keeper.appearT>0.4&&SFX.whisper){
   const P=G.player;
   const ang=Math.atan2(Keeper.pos.x-P.pos.x,Keeper.pos.z-P.pos.z);
   let da=((ang-P.yaw+Math.PI*3)%(Math.PI*2))-Math.PI;
   const pan=clamp(Math.sin(da),-1,1);
   const pd=dist2D(Keeper.pos,P.pos);
   SFX.whisper(clamp(1-pd/26,0.18,0.85),pan);
  }}
 // grandfather clock tick when near
 clockT-=dt;
 if(clockT<=0){clockT=1;
  const P=G.player;
  const d1=Math.hypot(P.pos.x-8.9,P.pos.z-13.3)+Math.abs(P.pos.y)*2;
  const d2=Math.hypot(P.pos.x+4.7,P.pos.z+3.3)+Math.abs(P.pos.y)*2;
  const d3=Math.hypot(P.pos.x+17.4,P.pos.z-3.45)+Math.abs(P.pos.y-FH)*2;
  const d=Math.min(d1,d2,d3);
  if(d<7&&SFX.clockTick)SFX.clockTick(clamp(1-d/7,0,1)*0.8);
 }
}
/* ---------------- minimap ---------------- */
function drawMinimap(){
 const cv=$('minimap');if(!cv)return;
 const x=cv.getContext('2d'),W=cv.width,H=cv.height;
 x.clearRect(0,0,W,H);
 x.fillStyle='rgba(6,5,4,.62)';x.fillRect(0,0,W,H);
 x.strokeStyle='rgba(168,135,74,.55)';x.strokeRect(0.5,0.5,W-1,H-1);
 const P=G.player;if(!P.pos)return;
 const band=floorBand(P.pos.y,P.pos.z);
 const cellar=band==='b';
 const minX=cellar?-12:-18,maxX=cellar?12:18;
 const minZ=cellar?62:-14,maxZ=cellar?84:15.8;
 const sx=v=>6+(v-minX)/(maxX-minX)*(W-12);
 const sz=v=>6+(v-minZ)/(maxZ-minZ)*(H-12);
 ROOMS.forEach(r=>{
  if(r.fl!==band)return;
  const visited=G.visited[r.name]||r.name===G.area;
  x.fillStyle=r.name===G.area?'rgba(200,167,90,.5)':(visited?'rgba(150,135,105,.34)':'rgba(90,80,65,.13)');
  x.fillRect(sx(r.x1),sz(r.z1),sx(r.x2)-sx(r.x1),sz(r.z2)-sz(r.z1));
  x.strokeStyle='rgba(20,16,10,.8)';
  x.strokeRect(sx(r.x1),sz(r.z1),sx(r.x2)-sx(r.x1),sz(r.z2)-sz(r.z1));
 });
 if(!cellar){ // staircase marker
  x.fillStyle='rgba(230,220,195,.8)';
  x.fillRect(sx(-17.9),sz(-3.4),sx(-16.1)-sx(-17.9),sz(3.2)-sz(-3.4));
 }
 // player arrow (yaw: forward = (-sin,-cos) in xz; map z flipped)
 const px=sx(P.pos.x),py=sz(P.pos.z);
 const fx=-Math.sin(P.yaw),fz=-Math.cos(P.yaw);
 x.save();x.translate(px,py);x.rotate(Math.atan2(fz,fx));
 x.fillStyle='#ffe9b8';x.beginPath();
 x.moveTo(6,0);x.lineTo(-4,-3.6);x.lineTo(-4,3.6);x.closePath();x.fill();
 x.restore();
 x.fillStyle='rgba(169,154,122,.95)';x.font='9px Georgia';
 x.fillText(cellar?'CELLAR':(band===1?'FIRST FLOOR':'GROUND FLOOR'),7,H-5);
}
/* ---------------- UI ---------------- */
function showOnly(id){['menu','howto','settings','pause','intro','noteOverlay','codeOverlay','inventory','death','ending']
 .forEach(x=>$(x).classList.toggle('hidden',x!==id));}
function openNote(key){
 G.mode='overlay';document.exitPointerLock&&document.exitPointerLock();
 $('noteTitle').textContent=NOTE_TEXTS[key].t;$('noteBody').textContent=NOTE_TEXTS[key].b;
 showOnly('noteOverlay');updateObjective();
}
function openCode(title,answer,onOk,hint){
 G.mode='overlay';document.exitPointerLock&&document.exitPointerLock();
 codeState={answer:answer,onOk:onOk,value:''};
 $('codeTitle').textContent=title;$('codeHint').textContent=hint||'';
 renderCode();showOnly('codeOverlay');
}
function renderCode(){
 const v=codeState.value.padEnd(4,'_').split('').join(' ');
 $('codeDisplay').textContent=v;
}
function codeKey(e){
 if(e.code.startsWith('Digit')&&codeState.value.length<4){codeState.value+=e.code.slice(5);SFX.click();renderCode();}
 else if(e.code==='Backspace'){codeState.value=codeState.value.slice(0,-1);renderCode();}
 else if(e.code==='Escape'){codeState=null;closeOverlays(true);}
 else if(e.code==='Enter'){
  if(codeState.value===codeState.answer){const ok=codeState.onOk;codeState=null;closeOverlays(true);ok();}
  else{SFX.fail();toast('Wrong code. The lock stays shut.');codeState.value='';renderCode();}
 }
}
function bellKey(code){
 const seq=[659.25,523.25,783.99,440],want=[0,1,2,3];
 const idx=['Digit1','Digit2','Digit3','Digit4'].indexOf(code);
 noteTone(seq[idx],0.18,AU.sfx,2.4);SFX.bell();
 G.bellSeq.push(idx);
 if(G.bellSeq[G.bellSeq.length-1]!==want[G.bellSeq.length-1]){
  G.bellSeq=[];SFX.fail();toast('The bell chokes on the wrong note. Again — her tune.');return;}
 if(G.bellSeq.length===4){G.flags.ringing=false;G.flags.bellRung=true;
  SFX.success();setTimeout(()=>SFX.bell(),400);
  toast('The bell sings her tune through the house. Something lets go.',true);
  ghostVanish('inactive');updateObjective();saveGame(true);}
 else toast('The bell tolls… ('+G.bellSeq.length+'/4)');
}
function openInventory(){
 G.mode='overlay';document.exitPointerLock&&document.exitPointerLock();
 const list=$('invList');list.innerHTML='';
 const ids=Object.keys(G.inv).filter(id=>G.inv[id]>0);
 if(!ids.length)list.innerHTML='<div class="noteText">Your pockets are empty.</div>';
 ids.forEach(id=>{
  const row=document.createElement('div');row.className='invItem';
  row.innerHTML='<div><div class="nm">'+ITEMS[id].name+(G.inv[id]>1?' ×'+G.inv[id]:'')+
   '</div><div class="ds">'+ITEMS[id].desc+'</div></div>';
  if(ITEMS[id].use){const b=document.createElement('button');b.textContent='USE';
   b.onclick=()=>useItem(id);row.appendChild(b);}
  list.appendChild(row);
 });
 let hint='';
 if(has('crankHandle')&&has('gear')){
  hint='The Crank Handle and Iron Gear fit together.';
  const b=document.createElement('button');b.className='btn';b.textContent='COMBINE: CRANK HANDLE + GEAR';
  b.onclick=()=>{take('crankHandle');take('gear');give('crank');SFX.unlock();openInventory();updateObjective();};
  list.appendChild(b);
 }
 $('invHint').textContent=hint;
 showOnly('inventory');
}
function useItem(id){
 if(id==='battery'){if(G.player.battery>92){toast('The flashlight battery is nearly full.');return;}
  take('battery');G.player.battery=100;SFX.click();toast('Fresh battery. The beam steadies.');}
 if(id==='bandage'){if(G.player.health>=100){toast('You are unhurt.');return;}
  take('bandage');G.player.health=Math.min(100,G.player.health+45);toast('Bandaged. ('+Math.round(G.player.health)+' health)');}
 openInventory();
}
function closeOverlays(relock){
 showOnly(null);
 if(G.started){G.mode='playing';if(relock)lockPointer();}
}
/* ---------------- objectives / endings ---------------- */
function truthCount(){return ['diary','labNote','record1','record2'].filter(id=>has(id)).length;}
function updateObjective(){
 let o;
 if(G.flags.frontOpen)o='Step outside. Do not look back.';
 else if(!G.player.hasFlash)o='No electricity. Light a match [M] and search the Entrance Hall for a torch. ('+G.player.matches+' matches)';
 else if(!G.puzzles.pz01)o='Search the Entrance Hall — the desk drawer is locked. A date the house never forgot.';
 else if(!G.keeperActive)o='Unlock the hall door with the brass key.';
 else if(!G.puzzles.pz02)o='Find a way below. Something in the Living Room sings underfoot.';
 else if(!G.flags.powerOn)o='Restore power: a fuse hides behind a portrait; the fuse box is in the Storage Room.';
 else if(!has('silverKey'))o='The cellar needs its silver key.';
 else if(!G.flags.valvesDone)o='Descend to the cellar (Kitchen stair door) and work the drain valves in order.';
 else if(!has('crank')&&!G.flags.crankInstalled)o='Assemble a crank: a handle and a gear (the Locked Room safe, upstairs), then take it to the Last Door.';
 else if(!G.flags.crankInstalled)o='Take the assembled crank to the Last Door in the Entrance Hall.';
 else o='Turn the crank. Open the Last Door.';
 const extra=[];
 if(DIFF[G.diff].hints){
  if(!G.puzzles.pz03)extra.push('Staircase Hall: the symbol panel remembers a hymn.');
  if(!G.puzzles.pz04)extra.push('Staircase Hall: old books, in the order of their years.');
  if(!G.puzzles.pz07)extra.push('Study (upstairs): play the music box tune back on the piano.');
  if(!G.puzzles.pz08)extra.push('Locked Room safe: the upstairs bathroom mirror remembers.');
  if(!G.puzzles.pz09)extra.push('Ritual altar below: bell, candle, chalice — then her tune.');
 }
 if(extra.length&&G.keeperActive)o+='\n'+extra[0];
 setObjective(o);
}
function finishGame(){
 G.mode='ending';document.exitPointerLock&&document.exitPointerLock();
 const tc=truthCount();
 let title,text;
 if(G.flags.bellRung&&tc>=3){title='SECRET ENDING — THE HOUSE LETS GO';
  text='The bell\'s tune still hangs in the cold air as you step into the rain.\n\nBehind you, every window lights at once — then, one by one, goes dark. In the doorway stands a woman in white, her hair no longer covering her face. She looks at the road, at the gate, at the morning coming up grey over the garden.\n\nThen she is simply not there, the way a held breath is not there.\n\nYou walk to your dead bike as the sun comes up. The Chowdhury house is only a house now.';}
 else if(tc===4){title='TRUTH REVEALED';
  text='You carry her diary, the family record, the hidden letter and the cellar note out into the rain — proof of what was done to Ananya Chowdhury in 1962, and where they put her.\n\nBy winter, the papers are in every newspaper in the country. The house has a name at last, and so does she.\n\nSome nights you still hear a woman humming a music-box tune. You tell yourself it is only the wind. You almost believe it.';}
 else{title='STANDARD ESCAPE';
  text='The Last Door opens and you run — through the rain, past the iron gate, down the black road until the house is only a shape behind you.\n\nYou never learned who she was. Some part of you is grateful.\n\nBut on quiet nights, a tune you almost remember plays in the next room, and a woman whispers your name from the corridor.';}
 $('endingTitle').textContent=title;$('endingText').textContent=text;
 showOnly('ending');localStorage.removeItem('lastdoor_save');
}
/* ---------------- save / load ---------------- */
function saveGame(silent){
 if(!G.started)return;
 const lightStates={};
 for(const r in roomLights)lightStates[r]=roomLights[r].userData.on;
 const data={v:3,diff:G.diff,inv:G.inv,flags:G.flags,puzzles:G.puzzles,clues:G.clues,
  visited:G.visited,checkpoint:G.checkpoint,
  pos:{x:G.player.pos.x,y:G.player.pos.y,z:G.player.pos.z},yaw:G.player.yaw,
  health:G.player.health,battery:G.player.battery,hasFlash:G.player.hasFlash,
  keeperActive:G.keeperActive,matches:G.player.matches,matchT:G.player.matchT,
  lightStates:lightStates,pictureFallen:damagedPictureFallen,
  doors:doors.map(d=>({open:d.open,locked:d.locked,angle:d.angle,target:d.target})),
  propsDrawers:(typeof serializePropsDrawers==='function'?serializePropsDrawers():null)};
 try{localStorage.setItem('lastdoor_save',JSON.stringify(data));
  if(!silent)toast('Game saved.');}catch(e){if(!silent)toast('Save failed in this browser.');}
}
function loadGame(){
 try{const raw=localStorage.getItem('lastdoor_save');if(!raw)return false;
  const d=JSON.parse(raw);
  G.diff=d.diff;G.inv=d.inv||{};G.flags=d.flags||{};G.puzzles=d.puzzles||{};
  G.clues=d.clues||{};G.visited=d.visited||{};G.checkpoint=d.checkpoint;
  G.player.health=d.health;G.player.battery=d.battery;
  G.player.hasFlash=d.hasFlash;G.player.matches=(d.matches==null?12:d.matches);
  G.player.matchT=d.matchT||0;G.inv.matches=G.player.matches;G.keeperActive=false;
  P_reset(d.pos.x,d.pos.z,d.yaw,d.pos.y||0);
  interactables.forEach(it=>{if(it.mesh){
   const lbl=typeof it.label==='string'?it.label:'';
   for(const id in ITEMS){if(has(id)&&lbl.indexOf(ITEMS[id].name)>=0&&!ITEMS[id].use){
    it.enabled=false;it.mesh.visible=false;}}}});
  if(Array.isArray(d.doors))d.doors.forEach((sd,i)=>{const door=doors[i];if(!door||!sd)return;
   door.open=!!sd.open;door.locked=!!sd.locked;door.angle=sd.angle||0;
   door.target=(sd.target==null?(door.open?1.85:0):sd.target);door.angleVel=0;});
  if(d.lightStates)for(const r in d.lightStates)
   if(roomLights[r])roomLights[r].userData.on=!!d.lightStates[r];
  if(d.pictureFallen)fallDamagedPicture();
  if(G.puzzles.pz04)openSecretShelf();
  if(d.propsDrawers&&typeof restorePropsDrawers==='function')restorePropsDrawers(d.propsDrawers);
  if(d.keeperActive){G.keeperActive=true;Keeper.state='patrol';
   Keeper.appearT=1;Keeper.group.visible=true;
   const band=floorBand(G.player.pos.y,G.player.pos.z);
   const home=band==='b'?[-8,0,68]:(band===1?[-13,FH,-2]:[-14,0,6]);
   Keeper.pos.set(home[0],home[1],home[2]);Keeper.path=[];}
  return true;
 }catch(e){return false;}
}
/* ---------------- flow ---------------- */
const INTRO=[
 'Rain. A dead motorbike. An iron gate standing open.',
 'You are Arif, twenty-five. The storm drove you into the old Chowdhury mansion — and the door locked itself behind you.',
 'No electricity. No signal. Only the matches in your pocket, and a house that has been empty since 1962.',
 'Somewhere above you, very quietly, a woman is humming a music-box tune…'
];
let introIdx=0;
function startGame(fresh){
 audioInit();if(AU.ctx.state==='suspended')AU.ctx.resume();
 if(fresh){
  G.inv={matches:12};G.flags={lightsOut:true};G.puzzles={};G.clues={};G.visited={};
  G.player.health=100;G.player.stamina=100;G.player.battery=100;
  G.player.hasFlash=false;G.player.flash=false;G.player.hidden=null;
  G.player.matches=12;G.player.matchT=0;
  G.checkpoint={x:0,y:0,z:12.7,yaw:0,area:'Entrance Hall'};
  P_reset(0,12.7,0,0);
  interactables.forEach(it=>{it.enabled=true;if(it.mesh)it.mesh.visible=true;});
  doors.forEach(d=>{
   d.locked=(d.special==='front'||d.electronic||d.name==='Hall Door'||d.name==='Cellar Stair Door');
   d.open=false;d.target=0;d.angle=0;d.angleVel=0;d.rattleT=0;});
  for(const r in roomLights)roomLights[r].userData.on=false;
  if(damagedPictureFallen&&pictureMeshes.damaged){
   const g=pictureMeshes.damaged.group;
   g.rotation.x=0;g.position.y+=1.15;g.position.z+=0.35;damagedPictureFallen=false;}
  if(!secretShelfCol&&secretShelf)
   secretShelfCol=addCollider(-14,-3.72,1.4,0.5,0,2.5);
  if(typeof resetPropsDrawers==='function')resetPropsDrawers();
  G.keeperActive=false;Keeper.state='inactive';Keeper.group.visible=false;
  Keeper.suspicion=0;Keeper.appearT=0;Keeper.crawlAmt=0;Keeper.scare=false;
  if(typeof startCutscene==='function'){
   showOnly(null);$('hud').classList.add('hidden');G.mode='cutscene';
   startCutscene(()=>{
    P_reset(0,12.7,0,0);G.area='Entrance Hall';
    beginPlay();
    toast('The door locks behind you. No electricity. Light a match [M].',true);
   });
  }else{
   introIdx=0;$('introText').textContent=INTRO[0];showOnly('intro');G.mode='intro';
  }
 }else{
  beginPlay();
 }
}
function beginPlay(){
 G.started=true;G.mode='playing';showOnly(null);
 $('hud').classList.remove('hidden');
 $('areaName').textContent=G.area=roomAt(G.player.pos.x,G.player.pos.z,G.player.pos.y)||'Entrance Hall';
 G.visited[G.area]=true;
 updateObjective();lockPointer();fadeBlink();drawMinimap();
}
function wireUI(){
 document.querySelectorAll('.diffbtn').forEach(b=>b.onclick=()=>{
  document.querySelectorAll('.diffbtn').forEach(x=>x.classList.remove('sel'));
  b.classList.add('sel');G.diff=b.dataset.diff;audioInit();SFX.click();});
 $('btnNew').onclick=()=>startGame(true);
 $('btnContinue').onclick=()=>{audioInit();if(loadGame())beginPlay();else toast('No saved game found.');};
 $('btnContinue').disabled=!localStorage.getItem('lastdoor_save');
 $('btnHow').onclick=()=>showOnly('howto');
 $('btnHowBack').onclick=()=>showOnly('menu');
 $('btnSettings').onclick=()=>{settingsReturn='menu';showOnly('settings');};
 $('btnPauseSettings').onclick=()=>{settingsReturn='pause';showOnly('settings');};
 $('btnSettingsBack').onclick=()=>showOnly(settingsReturn);
 $('btnResume').onclick=()=>{showOnly(null);G.mode='playing';lockPointer();};
 $('btnSave').onclick=()=>saveGame(false);
 $('btnQuitMenu').onclick=()=>{saveGame(true);G.mode='menu';G.started=false;
  $('hud').classList.add('hidden');showOnly('menu');
  $('btnContinue').disabled=!localStorage.getItem('lastdoor_save');};
 $('btnIntroNext').onclick=()=>{introIdx++;
  if(introIdx>=INTRO.length){beginPlay();toast('Find a way out of the Chowdhury house.',true);}
  else{$('introText').textContent=INTRO[introIdx];SFX.paper();}};
 $('btnNoteClose').onclick=()=>closeOverlays(true);
 $('btnCodeCancel').onclick=()=>{codeState=null;closeOverlays(true);};
 $('btnInvClose').onclick=()=>closeOverlays(true);
 $('btnRespawn').onclick=()=>respawn();
 $('btnEndingMenu').onclick=()=>{G.mode='menu';G.started=false;$('hud').classList.add('hidden');showOnly('menu');};
 const bind=(id,key,fn)=>{$(id).addEventListener('input',e=>{
  G.settings[key]=e.target.type==='checkbox'?e.target.checked:parseFloat(e.target.value);
  if(fn)fn();});};
 bind('setSens','sens');bind('setMusic','music',applyVolumes);bind('setSfx','sfx',applyVolumes);
 bind('setAmb','amb',applyVolumes);bind('setBright','bright');bind('setBob','bob');bind('setBody','body');
 renderer.domElement.addEventListener('click',()=>{
  if(G.mode==='playing'&&document.pointerLockElement!==renderer.domElement)lockPointer();});
}
/* ---------------- main loop / boot ---------------- */
let lastT=performance.now();
function loop(now){
 requestAnimationFrame(loop);
 const dt=Math.min(0.05,(now-lastT)/1000);lastT=now;G.time+=dt;
 if(G.mode==='cutscene'){
  if(typeof updateCutscene==='function')updateCutscene(dt);
  flashLight.intensity=0;matchLight.intensity=0;candleLight.intensity=0;
 }else if(G.mode==='menu'||G.mode==='intro'||G.mode==='ending'){
  const t=G.time*0.07;
  camera.position.set(Math.sin(t)*3.2,1.7,12.6);
  camera.lookAt(0,1.35,8);
  flashLight.intensity=0;
 }else if(G.mode==='playing'){
  updatePlayer(dt);updateKeeper(dt);
  if(typeof updatePropsAndDrawers==='function')updatePropsAndDrawers(dt);
 }
 if(typeof updatePlayerBody==='function')updatePlayerBody(dt);
 if(typeof FPBody!=='undefined'&&FPBody.group&&!G.settings.body)FPBody.group.visible=false;
 if(typeof updateMusicTension==='function')updateMusicTension(dt);
 renderer.toneMappingExposure=0.94*G.settings.bright;
 updateDoors(dt);
 const dark=G.mode==='cutscene'?0.20:((G.flags.lightsOut&&!G.player.hasFlash&&G.mode==='playing')?0.10:1);
 updateLighting(dt,dark);
 updateAtmosphere(dt);
 ambLight.intensity=0.34*G.settings.bright*dark;
 hemiLight.intensity=0.22*G.settings.bright*dark;
 renderer.render(scene,camera);
}
window.addEventListener('load',()=>{
 initThree();buildLevel();
 G.player.pos=new THREE.Vector3(0,0,11.5);
 wireUI();showOnly('menu');
 requestAnimationFrame(loop);
 setTimeout(()=>{$('fadeBlack').style.opacity=0;},350);
});
window.__LD={G:G,Keeper:Keeper,teleportPlayer:teleportPlayer,startKeeper:startKeeper,give:give,doors:doors,
 groundHeightAt:groundHeightAt,roomAt:roomAt,drawMinimap:drawMinimap,keys:keys,
 get renderer(){return renderer;},get scene(){return scene;},get camera(){return camera;},
 saveGame:saveGame,loadGame:loadGame,powerRestored:powerRestored,
 openSecretShelf:openSecretShelf,fallDamagedPicture:fallDamagedPicture,onEnterArea:onEnterArea,
 updateObjective:updateObjective,get roomLights(){return roomLights;},get doors(){return doors;},
 ghostAppearAt:ghostAppearAt,ghostVanish:ghostVanish,
 get Props(){return typeof Props!=='undefined'?Props:[];},
 get Drawers(){return typeof Drawers!=='undefined'?Drawers:[];},
 get heldProp(){return typeof heldProp!=='undefined'?heldProp:null;},
 get grabProp(){return typeof grabProp==='function'?grabProp:null;},
 get throwHeldProp(){return typeof throwHeldProp==='function'?throwHeldProp:null;},
 get toggleDrawer(){return typeof toggleDrawer==='function'?toggleDrawer:null;},
 get DrawerRefs(){return typeof DrawerRefs!=='undefined'?DrawerRefs:{};},
 strikeMatch:strikeMatch,
 get seekCutscene(){return typeof seekCutscene==='function'?seekCutscene:null;},
 get skipCutscene(){return typeof skipCutscene==='function'?skipCutscene:null;},
 get cutsceneActive(){return typeof cutsceneActive==='function'?cutsceneActive:null;}};
