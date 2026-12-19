/* THE LAST DOOR blueprint round - drawers/cabinets + grabbable props physics.
   Classic script, loaded AFTER game.js and characters.js. Top level only
   defines globals; everything runs at call time against the game globals
   (THREE, scene, camera, MAT/MATS, TEX, mat, box, colliders, G, Keeper,
   SFX, toast, clamp, lerp, rand, keeperInvestigate(x,z,y),
   groundHeightAt(x,z,curY), FH, addInteractable/addInteract,
   optional triggerReach / FPBody.propMount).
   TWO FLOORS: ground y=0, first floor y=FH (3.4), basement z62..84 y=0.
   All support surfaces and drawer units carry ABSOLUTE Y. Physics is
   floor-aware via groundHeightAt (guarded; fallback floor y=0).
   Procedural primitives only; geometries/materials are cached and shared
   so the whole module stays cheap on integrated graphics (Vega 7). */

/* ---------------- public state (integration reads heldProp) ---------------- */
const Props = [];        // every grabbable prop object
const Drawers = [];      // every drawer / cabinet-door unit
const DrawerRefs = {};   // named units: pz01, pz03, study, kitchen, ...
let heldProp = null;     // prop currently in the player's hand, or null
let propInspecting = false;

/* ---------------- internal state / caches ---------------- */
let _propsBuilt = false;
let _inspectLastRotate = -10;
const _propGeoCache = {};
const _propMatCache = {};
let _PropSurfaces = [];  // {minX,maxX,minZ,maxZ,top} support AABBs (tables etc.)

/* Material-kind physics: restitution, ground friction rate, roll factor,
   noise scale for Keeper distraction. Tin/glass lively, book/cardboard dead. */
const _PROP_KINDS = {
 tin:       {rest:0.46, fric:1.1, roll:1.00, noise:1.00},
 glass:     {rest:0.36, fric:1.4, roll:0.90, noise:1.00},
 ceramic:   {rest:0.28, fric:2.2, roll:0.55, noise:0.90},
 metal:     {rest:0.34, fric:1.6, roll:0.50, noise:1.00},
 kolshi:    {rest:0.24, fric:2.6, roll:0.45, noise:0.85},
 wood:      {rest:0.20, fric:3.2, roll:0.30, noise:0.60},
 book:      {rest:0.07, fric:6.0, roll:0.18, noise:0.35},
 cardboard: {rest:0.05, fric:5.0, roll:0.12, noise:0.30},
 wax:       {rest:0.12, fric:4.5, roll:0.25, noise:0.25}
};
/* SFX kind mapping: audio has no 'wax' voice, so wax impacts/rolls/grabs
   reuse the soft 'book' thud instead of falling back to wood. */
function _sfxKind(kind){ return kind === 'wax' ? 'book' : kind; }
/* type -> label, material kind, physics radius r, half-height hh (origin is
   the prop centre; builders build with base at y=0, total height ~2*hh). */
const _PROP_TYPES = {
 tin:     {name:'tin can',        kind:'tin',       r:0.055, hh:0.058},
 bottle:  {name:'glass bottle',   kind:'glass',     r:0.050, hh:0.150},
 jar:     {name:'jar',            kind:'glass',     r:0.058, hh:0.075},
 book:    {name:'book',           kind:'book',      r:0.135, hh:0.024},
 box:     {name:'cardboard box',  kind:'cardboard', r:0.250, hh:0.170},
 crate:   {name:'wooden crate',   kind:'wood',      r:0.260, hh:0.150},
 plate:   {name:'ceramic plate',  kind:'ceramic',   r:0.115, hh:0.018},
 mug:     {name:'mug',            kind:'ceramic',   r:0.060, hh:0.048},
 wrench:  {name:'wrench',         kind:'metal',     r:0.125, hh:0.016},
 block:   {name:'wooden block',   kind:'wood',      r:0.090, hh:0.062},
 kolshi:  {name:'kolshi pitcher', kind:'kolshi',    r:0.120, hh:0.175},
 vase:    {name:'vase',           kind:'ceramic',   r:0.075, hh:0.170},
 candle:  {name:'candle',         kind:'wax',       r:0.055, hh:0.110},
 clock:   {name:'mantel clock',   kind:'wood',      r:0.140, hh:0.160},
 key:     {name:'old brass key',  kind:'metal',     r:0.055, hh:0.012}
};

/* ---------------- small helpers ---------------- */
function _sfx(name, args){
 try{
  if(typeof SFX !== 'undefined' && SFX && typeof SFX[name] === 'function')
   SFX[name].apply(SFX, args || []);
  else return false;
  return true;
 }catch(e){ return false; }
}
function _pm(color, rough, metal, opacity){
 const key = color + '|' + (rough == null ? 0.9 : rough) + '|' +
             (metal || 0) + '|' + (opacity == null ? 1 : opacity);
 if(!_propMatCache[key]){
  const m = new THREE.MeshStandardMaterial({
   color:color, roughness:(rough == null ? 0.9 : rough),
   metalness:(metal || 0.02),
   transparent:(opacity != null && opacity < 1),
   opacity:(opacity == null ? 1 : opacity)});
  _propMatCache[key] = m;
 }
 return _propMatCache[key];
}
function _pgBox(w, h, d){
 const k = 'b' + w + ',' + h + ',' + d;
 if(!_propGeoCache[k]) _propGeoCache[k] = new THREE.BoxGeometry(w, h, d);
 return _propGeoCache[k];
}
function _pgCyl(rt, rb, h, seg){
 const k = 'c' + rt + ',' + rb + ',' + h + ',' + (seg || 14);
 if(!_propGeoCache[k]) _propGeoCache[k] = new THREE.CylinderGeometry(rt, rb, h, seg || 14);
 return _propGeoCache[k];
}
function _pgSph(r){
 const k = 's' + r;
 if(!_propGeoCache[k]) _propGeoCache[k] = new THREE.SphereGeometry(r, 16, 12);
 return _propGeoCache[k];
}
function _pgTorus(r, t, arc){
 const k = 't' + r + ',' + t + ',' + (arc || 0);
 if(!_propGeoCache[k])
  _propGeoCache[k] = new THREE.TorusGeometry(r, t, 8, 20, arc || Math.PI * 2);
 return _propGeoCache[k];
}
function _pgLathe(points, seg){
 const k = 'L' + points.map(function(q){ return q[0] + ',' + q[1]; }).join(';');
 if(!_propGeoCache[k])
  _propGeoCache[k] = new THREE.LatheGeometry(
   points.map(function(q){ return new THREE.Vector2(q[0], q[1]); }), seg || 18);
 return _propGeoCache[k];
}
function _pMesh(geo, material, x, y, z, parent){
 const m = new THREE.Mesh(geo, material);
 m.position.set(x || 0, y || 0, z || 0);
 m.castShadow = false; m.receiveShadow = true; // perf: no prop shadow casters
 if(parent) parent.add(m);
 return m;
}
function _pBox(w, h, d, material, x, y, z, parent){
 return _pMesh(_pgBox(w, h, d), material, x, y, z, parent);
}
function _sharedMat(name){
 try{
  if(typeof MATS !== 'undefined' && MATS && MATS[name] && MATS[name].isMaterial) return MATS[name];
  if(typeof MAT !== 'undefined' && MAT && MAT[name] && MAT[name].isMaterial) return MAT[name];
 }catch(e){}
 return null;
}
function _woodMat(){ return _sharedMat('wood') || _pm(0x6a4a2c, 0.92); }
function _darkWoodMat(){ return _sharedMat('darkWood') || _pm(0x4a3420, 0.92); }
/* Floor height of the first floor (game.js provides FH; 3.4 default). */
function _FH(){ return (typeof FH !== 'undefined' && isFinite(FH)) ? FH : 3.4; }
/* Floor height under (x,z) for a prop currently at curY. Ramp-aware via
   game.js groundHeightAt; guarded so stub tests without it get y=0. */
function _groundY(x, z, curY){
 try{
  if(typeof groundHeightAt === 'function'){
   const y = groundHeightAt(x, z, curY);
   if(isFinite(y)) return y;
  }
 }catch(e){}
 return 0;
}
/* Interactable registration: prefer the blueprint addInteractable(x,y,z,
   radius,label,fn,cond,opts); fall back to v2 addInteract. Normalises the
   return value so .pos/.prop/.priority always exist for prompt selection. */
function _addInteractable(x, y, z, radius, label, fn, cond, opts){
 let it = null;
 try{
  if(typeof addInteractable === 'function')
   it = addInteractable(x, y, z, radius, label, fn, cond, opts || {});
  else if(typeof addInteract === 'function')
   it = addInteract(x, y, z, radius, label, fn, cond);
 }catch(e){ it = null; }
 if(!it || typeof it !== 'object') it = {};
 if(!it.pos) it.pos = new THREE.Vector3(x, y, z);
 return it;
}
/* Push a Y-banded collider straight into colliders[] (the contract array),
   so drawer colliders are floor-correct regardless of addCollider's
   signature in game.js. horiz: unit width runs along X. */
function _addUnitCollider(x, z, w, d, ry, y0, y1){
 try{
  if(typeof colliders === 'undefined' || !Array.isArray(colliders)) return null;
  const horiz = Math.abs(Math.cos(ry || 0)) > 0.5;
  const hw = (horiz ? w : d) / 2, hd = (horiz ? d : w) / 2;
  const c = {minX:x - hw, maxX:x + hw, minZ:z - hd, maxZ:z + hd, y0:y0, y1:y1};
  colliders.push(c);
  return c;
 }catch(e){ return null; }
}
function _paperMat(){
 if(!_propMatCache.paper)
  _propMatCache.paper = (typeof TEX !== 'undefined' && TEX.paper && typeof mat === 'function')
   ? mat(TEX.paper) : _pm(0xd9cba6, 0.95);
 return _propMatCache.paper;
}
function _easeInOut(t){ return t * t * (3 - 2 * t); }
/* Mantel-clock face: hands stopped at 11:47 (story time). Cached texture. */
function _clockFaceMat(){
 if(_propMatCache.clockFace) return _propMatCache.clockFace;
 let m = null;
 try{
  const cv = document.createElement('canvas'); cv.width = cv.height = 256;
  const c = cv.getContext('2d'), cx = 128, cy = 128;
  c.fillStyle = '#e6dcc0'; c.beginPath(); c.arc(cx, cy, 126, 0, 7); c.fill();
  c.strokeStyle = '#5a4630'; c.lineWidth = 6;
  c.beginPath(); c.arc(cx, cy, 118, 0, 7); c.stroke();
  c.fillStyle = '#3a2e20'; c.font = 'bold 30px Georgia, serif';
  c.textAlign = 'center'; c.textBaseline = 'middle';
  const numerals = ['XII','I','II','III','IIII','V','VI','VII','VIII','IX','X','XI'];
  for(let i = 0; i < 12; i++){
   const a = i / 12 * Math.PI * 2;
   c.fillText(numerals[i], cx + Math.sin(a) * 92, cy - Math.cos(a) * 92);
   c.save(); c.translate(cx, cy); c.rotate(a);
   c.fillRect(-2, -116, 4, 14); c.restore();
  }
  function hand(angle, len, wdt){
   c.save(); c.translate(cx, cy); c.rotate(angle);
   c.fillStyle = '#241a10';
   c.beginPath(); c.moveTo(-wdt, 14); c.lineTo(0, -len); c.lineTo(wdt, 14);
   c.closePath(); c.fill(); c.restore();
  }
  hand((11 + 47 / 60) / 12 * Math.PI * 2, 62, 7);   // hour hand, 11:47
  hand(47 / 60 * Math.PI * 2, 96, 5);               // minute hand
  c.fillStyle = '#8a6a2e'; c.beginPath(); c.arc(cx, cy, 9, 0, 7); c.fill();
  const tex = new THREE.CanvasTexture(cv);
  m = new THREE.MeshStandardMaterial({map:tex, roughness:0.6});
 }catch(e){ m = _pm(0xe6dcc0, 0.6); }
 _propMatCache.clockFace = m;
 return m;
}
/* Soft radial glow sprite material for candle flames (shared). */
function _glowMat(){
 if(_propMatCache.glow) return _propMatCache.glow;
 let m = null;
 try{
  const cv = document.createElement('canvas'); cv.width = cv.height = 128;
  const c = cv.getContext('2d');
  const grad = c.createRadialGradient(64, 64, 2, 64, 64, 64);
  grad.addColorStop(0, 'rgba(255,214,140,0.95)');
  grad.addColorStop(0.35, 'rgba(255,160,60,0.45)');
  grad.addColorStop(1, 'rgba(255,120,30,0)');
  c.fillStyle = grad; c.fillRect(0, 0, 128, 128);
  m = new THREE.SpriteMaterial({map:new THREE.CanvasTexture(cv),
   blending:THREE.AdditiveBlending, depthWrite:false, transparent:true,
   opacity:0.75});
 }catch(e){
  m = new THREE.SpriteMaterial({color:0xffb84d, transparent:true, opacity:0.5,
   blending:THREE.AdditiveBlending, depthWrite:false});
 }
 _propMatCache.glow = m;
 return m;
}
function _now(){ return (typeof G !== 'undefined' && G && G.time) || 0; }

/* ---------------- prop mesh builders (base at y=0, centred on x/z) ---------------- */
const _BOOK_COLS = [0x6b2d28, 0x2d4a5e, 0x5e4a22, 0x3d5a34, 0x54406e, 0x7a3a2a];
const _CAN_COLS  = [0x8a3324, 0x2d5a4a, 0x74551f, 0x3a4a6e, 0x6e2d3a];
const _MUG_COLS  = [0x7a8a92, 0x8a5a3a, 0x4a5e6e, 0x6e4a52];
const _GLASS_COLS = [0x2d5a34, 0x6e4a1f, 0x2d4a5e, 0x3a5a2d];
const _VASE_COLS  = [0x3d5a6e, 0x6e3a3a, 0x4a5e46, 0x5e4a6e];

function _buildPropMesh(type, variant){
 const v = Math.abs((variant || 0) | 0), g = new THREE.Group();
 const brass = _pm(0xb08a3e, 0.38, 0.65), steel = _pm(0x8a9298, 0.42, 0.7),
       darkSteel = _pm(0x3c4146, 0.55, 0.55), cream = _pm(0xd9cba6, 0.95);
 if(type === 'tin'){
  _pMesh(_pgCyl(0.046, 0.046, 0.110, 16), steel, 0, 0.058, 0, g);
  _pMesh(_pgCyl(0.048, 0.048, 0.062, 16), _pm(_CAN_COLS[v % _CAN_COLS.length], 0.75), 0, 0.055, 0, g);
  _pMesh(_pgCyl(0.049, 0.049, 0.012, 16), cream, 0, 0.082, 0, g);
  _pMesh(_pgCyl(0.040, 0.040, 0.008, 16), _pm(0xb8bec2, 0.35, 0.75), 0, 0.115, 0, g);
  const rim = _pMesh(_pgTorus(0.044, 0.006), steel, 0, 0.112, 0, g); rim.rotation.x = Math.PI / 2;
  const rim2 = _pMesh(_pgTorus(0.044, 0.006), steel, 0, 0.007, 0, g); rim2.rotation.x = Math.PI / 2;
 }else if(type === 'bottle'){
  const glass = _pm(_GLASS_COLS[v % _GLASS_COLS.length], 0.18, 0.05, 0.82);
  _pMesh(_pgCyl(0.042, 0.044, 0.160, 14), glass, 0, 0.080, 0, g);
  _pMesh(_pgCyl(0.016, 0.042, 0.045, 14), glass, 0, 0.182, 0, g);
  _pMesh(_pgCyl(0.016, 0.016, 0.060, 10), glass, 0, 0.235, 0, g);
  _pMesh(_pgCyl(0.020, 0.020, 0.015, 10), glass, 0, 0.272, 0, g);
  _pMesh(_pgCyl(0.013, 0.015, 0.028, 10), _pm(0xa8845a, 0.95), 0, 0.288, 0, g); // cork
  _pMesh(_pgCyl(0.045, 0.045, 0.070, 14), cream, 0, 0.082, 0, g);               // label
  _pMesh(_pgCyl(0.046, 0.046, 0.010, 14), _pm(0x8a3324, 0.8), 0, 0.122, 0, g);
 }else if(type === 'jar'){
  const glass = _pm(0x8a6a3a, 0.2, 0.05, 0.78);
  _pMesh(_pgCyl(0.046, 0.046, 0.080, 14), _pm(0x5e2a22, 0.9), 0, 0.045, 0, g); // contents
  _pMesh(_pgCyl(0.052, 0.052, 0.115, 14), glass, 0, 0.058, 0, g);
  _pMesh(_pgCyl(0.040, 0.052, 0.020, 14), glass, 0, 0.125, 0, g);
  _pMesh(_pgCyl(0.045, 0.045, 0.028, 14), brass, 0, 0.142, 0, g);              // lid
 }else if(type === 'book'){
  const cover = _pm(_BOOK_COLS[v % _BOOK_COLS.length], 0.82);
  _pBox(0.160, 0.008, 0.230, cover, 0, 0.004, 0, g);
  _pBox(0.150, 0.032, 0.215, cream, 0.006, 0.024, 0, g);                        // pages
  _pBox(0.160, 0.008, 0.230, cover, 0, 0.044, 0, g);
  _pBox(0.018, 0.048, 0.230, cover, -0.071, 0.024, 0, g);                       // spine
  _pBox(0.100, 0.004, 0.032, _pm(0xc8a75a, 0.5, 0.4), 0.01, 0.050, -0.05, g);   // title band
 }else if(type === 'box'){
  const card = _pm(0x9a7a52, 1.0), cardDark = _pm(0x7d6240, 1.0);
  _pBox(0.340, 0.320, 0.340, card, 0, 0.160, 0, g);
  const f1 = _pBox(0.340, 0.015, 0.165, cardDark, 0, 0.328, -0.086, g); f1.rotation.x = 0.07;
  const f2 = _pBox(0.340, 0.015, 0.165, cardDark, 0, 0.328,  0.086, g); f2.rotation.x = -0.07;
  _pBox(0.070, 0.012, 0.350, _pm(0xc9b18a, 0.9), 0, 0.336, 0, g);               // tape
  _pBox(0.120, 0.090, 0.006, cream, -0.05, 0.190, 0.172, g);                    // shipping label
  _pBox(0.344, 0.030, 0.344, cardDark, 0, 0.018, 0, g);                         // base band
 }else if(type === 'crate'){
  const wood = _woodMat(), dark = _darkWoodMat();
  _pBox(0.360, 0.030, 0.360, dark, 0, 0.015, 0, g);
  [[-1,-1],[1,-1],[-1,1],[1,1]].forEach(function(c){
   _pBox(0.045, 0.300, 0.045, dark, c[0] * 0.157, 0.150, c[1] * 0.157, g); });
  [0.085, 0.215].forEach(function(y){
   _pBox(0.360, 0.060, 0.025, wood, 0, y,  0.167, g);
   _pBox(0.360, 0.060, 0.025, wood, 0, y, -0.167, g);
   _pBox(0.025, 0.060, 0.360, wood,  0.167, y, 0, g);
   _pBox(0.025, 0.060, 0.360, wood, -0.167, y, 0, g); });
  _pBox(0.375, 0.035, 0.040, dark, 0, 0.292,  0.167, g);
  _pBox(0.375, 0.035, 0.040, dark, 0, 0.292, -0.167, g);
  _pBox(0.040, 0.035, 0.375, dark,  0.167, 0.292, 0, g);
  _pBox(0.040, 0.035, 0.375, dark, -0.167, 0.292, 0, g);
 }else if(type === 'plate'){
  const cer = _pm(0xd8d2c2, 0.35);
  _pMesh(_pgCyl(0.070, 0.055, 0.012, 18), cer, 0, 0.006, 0, g);
  _pMesh(_pgCyl(0.115, 0.075, 0.020, 18), cer, 0, 0.016, 0, g);
  const rim = _pMesh(_pgTorus(0.108, 0.010), _pm(0x9fb0ba, 0.35), 0, 0.026, 0, g);
  rim.rotation.x = Math.PI / 2;
  _pMesh(_pgCyl(0.080, 0.080, 0.004, 18), _pm(0xc4cdd2, 0.3), 0, 0.027, 0, g);
 }else if(type === 'mug'){
  const cer = _pm(_MUG_COLS[v % _MUG_COLS.length], 0.4);
  _pMesh(_pgCyl(0.048, 0.042, 0.095, 16), cer, 0, 0.048, 0, g);
  _pMesh(_pgCyl(0.042, 0.042, 0.006, 16), _pm(0x2a1a10, 0.6), 0, 0.092, 0, g); // coffee
  const handle = _pMesh(_pgTorus(0.032, 0.009, Math.PI), cer, 0.047, 0.050, 0, g);
  handle.rotation.z = -Math.PI / 2;
  const foot = _pMesh(_pgTorus(0.040, 0.007), cer, 0, 0.008, 0, g); foot.rotation.x = Math.PI / 2;
 }else if(type === 'wrench'){
  _pBox(0.040, 0.014, 0.190, steel, 0, 0.010, -0.010, g);
  _pMesh(_pgCyl(0.048, 0.048, 0.018, 14), steel, 0, 0.011, 0.115, g);           // open-end head
  _pBox(0.030, 0.020, 0.055, darkSteel, 0.012, 0.011, 0.148, g);                // jaw notch
  const ring = _pMesh(_pgTorus(0.032, 0.011), steel, 0, 0.011, -0.125, g);
  ring.rotation.x = Math.PI / 2;                                                // ring end
  [-0.055, -0.025, 0.005].forEach(function(z){
   _pBox(0.044, 0.006, 0.010, darkSteel, 0, 0.019, z, g); });                  // grip ridges
 }else if(type === 'block'){
  _pBox(0.124, 0.124, 0.124, _woodMat(), 0, 0.062, 0, g);
  _pBox(0.090, 0.010, 0.090, _darkWoodMat(), 0, 0.127, 0, g);
  _pBox(0.128, 0.028, 0.128, _darkWoodMat(), 0, 0.030, 0, g);
 }else if(type === 'kolshi'){
  // Bangladeshi pitcher profile: round belly, shoulder, neck, flared rim, handle.
  const copper = _pm(0x9a6a3a, 0.42, 0.62), copperDark = _pm(0x6e4a28, 0.5, 0.55);
  _pMesh(_pgCyl(0.065, 0.072, 0.030, 16), copperDark, 0, 0.015, 0, g);          // base ring
  const belly = _pMesh(_pgSph(0.115), copper, 0, 0.115, 0, g);
  belly.scale.set(1, 0.82, 1);
  const band = _pMesh(_pgTorus(0.112, 0.008), copperDark, 0, 0.115, 0, g);
  band.rotation.x = Math.PI / 2;                                                // belly band
  _pMesh(_pgCyl(0.050, 0.095, 0.070, 16), copper, 0, 0.225, 0, g);              // shoulder
  _pMesh(_pgCyl(0.048, 0.048, 0.070, 16), copper, 0, 0.285, 0, g);              // neck
  const rim = _pMesh(_pgTorus(0.055, 0.014), copperDark, 0, 0.325, 0, g);
  rim.rotation.x = Math.PI / 2;                                                 // rim
  _pMesh(_pgCyl(0.045, 0.045, 0.010, 16), _pm(0x1c1410, 0.9), 0, 0.320, 0, g); // dark mouth
  const handle = _pMesh(_pgTorus(0.070, 0.013, Math.PI), copperDark, 0.105, 0.220, 0, g);
  handle.rotation.z = -Math.PI / 2;
 }else if(type === 'vase'){
  // Tall ceramic vase: lathe profile, glazed colour by variant.
  const cer = _pm(_VASE_COLS[v % _VASE_COLS.length], 0.28);
  _pMesh(_pgLathe([[0.001,0],[0.048,0],[0.052,0.012],[0.070,0.055],
                   [0.076,0.105],[0.064,0.170],[0.042,0.225],[0.034,0.270],
                   [0.036,0.305],[0.050,0.332],[0.052,0.340],[0.040,0.340]]),
         cer, 0, 0, 0, g);
  const band = _pMesh(_pgTorus(0.070, 0.007), _pm(0xc8a75a, 0.45, 0.4), 0, 0.140, 0, g);
  band.rotation.x = Math.PI / 2;                                   // gilt band
  const lip = _pMesh(_pgTorus(0.047, 0.008), cer, 0, 0.338, 0, g);
  lip.rotation.x = Math.PI / 2;
  _pMesh(_pgCyl(0.038, 0.038, 0.008, 16), _pm(0x14100c, 0.95), 0, 0.332, 0, g); // dark mouth
 }else if(type === 'candle'){
  // Wax candle in a brass holder. Flame group starts hidden; the
  // coordinator owns lighting (interact + point light) and calls
  // setCandleLit(prop, on). g.userData.flame is wired up in _addProp.
  _pMesh(_pgCyl(0.056, 0.062, 0.014, 18), brass, 0, 0.007, 0, g);  // dish
  const dishRim = _pMesh(_pgTorus(0.058, 0.007), brass, 0, 0.014, 0, g);
  dishRim.rotation.x = Math.PI / 2;
  _pMesh(_pgCyl(0.016, 0.026, 0.035, 12), brass, 0, 0.030, 0, g);  // stem
  _pMesh(_pgCyl(0.036, 0.026, 0.030, 14), brass, 0, 0.058, 0, g);  // cup
  const wax = _pm(0xe8dcc2, 0.55);
  _pMesh(_pgCyl(0.027, 0.029, 0.125, 14), wax, 0, 0.125, 0, g);    // candle body
  _pMesh(_pgCyl(0.029, 0.027, 0.012, 14), _pm(0xf2e8d2, 0.5), 0, 0.190, 0, g); // melted top
  [[0.026,0.160,0.006],[-0.020,0.140,0.018],[0.004,0.172,-0.026]].forEach(function(d){
   const drip = _pMesh(_pgSph(0.009), wax, d[0], d[1], d[2], g);
   drip.scale.set(0.8, 2.2, 0.8);                                  // wax drips
  });
  _pMesh(_pgCyl(0.0025, 0.0025, 0.018, 6), _pm(0x1a120a, 0.95), 0, 0.200, 0, g); // wick
  const flame = new THREE.Group();
  flame.position.set(0, 0.222, 0);
  const outer = _pMesh(_pgSph(0.020),
   new THREE.MeshBasicMaterial({color:0xff9a2e, transparent:true, opacity:0.85}),
   0, 0, 0, flame);
  outer.scale.set(0.62, 1.85, 0.62); outer.receiveShadow = false;
  const core = _pMesh(_pgSph(0.011),
   new THREE.MeshBasicMaterial({color:0xffe9b0, transparent:true, opacity:0.95}),
   0, -0.008, 0, flame);
  core.scale.set(0.6, 1.7, 0.6); core.receiveShadow = false;
  const glow = new THREE.Sprite(_glowMat());
  glow.scale.set(0.42, 0.42, 1); glow.position.y = 0.01;
  flame.add(glow);
  flame.visible = false;
  g.add(flame);
  g.userData.flame = flame;
 }else if(type === 'clock'){
  // Mantel clock: wood case, arched top, glass front, face stopped 11:47.
  const wood = _darkWoodMat(), trim = _woodMat();
  _pBox(0.320, 0.035, 0.130, trim, 0, 0.018, 0, g);                // plinth
  _pBox(0.290, 0.230, 0.110, wood, 0, 0.150, 0, g);                // case
  const arch = _pMesh(_pgCyl(0.145, 0.145, 0.110, 20), wood, 0, 0.265, 0, g);
  arch.rotation.x = Math.PI / 2;                                   // arched top
  const archTrim = _pMesh(_pgTorus(0.145, 0.012, Math.PI), trim, 0, 0.265, 0.056, g);
  [-0.125, 0.125].forEach(function(x){
   _pMesh(_pgSph(0.020), brass, x, 0.012, 0.045, g);              // bun feet
   _pBox(0.028, 0.230, 0.020, trim, x * 1.08, 0.150, 0.052, g);   // pilasters
  });
  const face = _pMesh(_pgCyl(0.108, 0.108, 0.014, 24), _clockFaceMat(), 0, 0.205, 0.052, g);
  face.rotation.x = Math.PI / 2;
  const bezel = _pMesh(_pgTorus(0.110, 0.011), brass, 0, 0.205, 0.062, g);
  const glass = _pMesh(_pgCyl(0.104, 0.104, 0.004, 24),
   _pm(0xcfe0e8, 0.08, 0.05, 0.16), 0, 0.205, 0.066, g);
  glass.rotation.x = Math.PI / 2; glass.receiveShadow = false;
  _pBox(0.150, 0.055, 0.012, trim, 0, 0.062, 0.056, g);            // lower panel
  const knob = _pMesh(_pgSph(0.013), brass, 0, 0.062, 0.068, g);
  knob.scale.set(1, 1, 0.7);
 }else if(type === 'key'){
  // Small old brass key, lying flat (bow, shaft, collar, bit teeth).
  const bow = _pMesh(_pgTorus(0.030, 0.0085), brass, -0.048, 0.010, 0, g);
  bow.rotation.x = Math.PI / 2;
  const bowIn = _pMesh(_pgTorus(0.018, 0.005), brass, -0.048, 0.010, 0, g);
  bowIn.rotation.x = Math.PI / 2;
  const shaft = _pMesh(_pgCyl(0.0075, 0.0075, 0.095, 10), brass, 0.018, 0.010, 0, g);
  shaft.rotation.z = Math.PI / 2;
  const collar = _pMesh(_pgTorus(0.013, 0.006), brass, -0.012, 0.010, 0, g);
  collar.rotation.y = Math.PI / 2;
  _pBox(0.016, 0.010, 0.034, brass, 0.058, 0.008, 0.013, g);       // bit plate
  _pBox(0.014, 0.010, 0.016, brass, 0.062, 0.008, 0.034, g);       // tooth
  _pBox(0.014, 0.010, 0.012, brass, 0.046, 0.008, 0.032, g);       // tooth
 }
 return g;
}

/* ---------------- drawers & cabinets ----------------
   Local space: front faces +Z, group origin on the floor at unit centre.
   opts: id,name,x,z,ry,w,h,d,yBase,inset,tall,locked,contents,interact,
         collider,slide */
function _drawerContents(parent, kind, w, trayY, d){
 const paper = _paperMat();
 function papers(x, z, ry){
  const pw = Math.min(0.30, Math.max(0.16, w - 0.34));
  const pd = Math.min(0.40, Math.max(0.20, d - 0.18));
  for(let i = 0; i < 3; i++){
   const p = _pBox(pw, 0.008, pd, paper, x + (i - 1) * 0.02, trayY + 0.006 + i * 0.009, z, parent);
   p.rotation.y = ry + (i - 1) * 0.16;
  }
 }
 function deco(type, x, z, s, ry){
  const m = _buildPropMesh(type, (x * 10 + z * 7) | 0);
  m.position.set(x, trayY, z); m.scale.set(s, s, s); m.rotation.y = ry || 0;
  parent.add(m); return m;
 }
 const hw = Math.max(0.12, w / 2 - 0.24);
 if(kind === 'papers'){ papers(0, 0, 0.08); }
 else if(kind === 'bookPapers'){ deco('book', -hw * 0.7, 0, 1.15, 0.2); papers(hw * 0.75, 0, -0.1); }
 else if(kind === 'bottlePapers'){ deco('bottle', -hw, -0.04, 0.72, 0); papers(hw * 0.55, 0.02, 0.12); }
 else if(kind === 'jarCloth'){
  deco('jar', -hw, 0, 0.9, 0); deco('tin', hw * 0.4, -0.05, 1, 0);
  const cloth = _pMesh(_pgSph(0.11), _pm(0x5a4a5e, 1), hw, trayY + 0.045, 0.05, parent);
  cloth.scale.set(1.25, 0.45, 1);
 }
 else if(kind === 'boxPapers'){ deco('box', -hw * 0.65, 0, 0.55, 0.15); papers(hw * 0.8, 0, 0.05); }
 else if(kind === 'bottles'){
  deco('bottle', -hw, 0, 0.8, 0); deco('jar', 0, -0.03, 0.95, 0); deco('mug', hw, 0.02, 1, 2.4);
 }
 else if(kind === 'plates'){
  deco('plate', -hw * 0.6, 0, 1, 0);
  const p2 = deco('plate', -hw * 0.6, 0, 1, 0.4); p2.position.y = trayY + 0.028;
  deco('jar', hw * 0.8, 0, 0.9, 0);
 }
 else if(kind === 'tools'){
  deco('wrench', -hw * 0.5, 0, 0.9, 0.4); deco('tin', hw * 0.8, -0.04, 1, 0);
  papers(hw * 0.1, 0.08, -0.06);
 }
 else { papers(0, 0, 0); }
}

function _makeDrawerUnit(o){
 const w = o.w, h = o.h, d = o.d, yBase = o.yBase || 0;
 const floorY = o.floorY || 0; // absolute floor Y (0 ground, FH first floor)
 const group = new THREE.Group();
 group.position.set(o.x, floorY, o.z); group.rotation.y = o.ry || 0;
 scene.add(group);
 const bodyMat = _darkWoodMat(), trimMat = _woodMat(), brass = _pm(0xb08a3e, 0.38, 0.65);
 const t = 0.045;
 if(o.inset){
  // Housing cheeks under an existing desk/table/counter.
  _pBox(t, h, d, bodyMat, -(w / 2 - t / 2), yBase + h / 2, 0, group);
  _pBox(t, h, d, bodyMat,  (w / 2 - t / 2), yBase + h / 2, 0, group);
  _pBox(w, t, d, bodyMat, 0, yBase + t / 2, 0, group);
  _pBox(w, h, t, bodyMat, 0, yBase + h / 2, -(d / 2 - t / 2), group);
 }else{
  // Hollow cabinet body: top, bottom, sides, back, front frame.
  _pBox(w, t, d, bodyMat, 0, yBase + h - t / 2, 0, group);
  _pBox(w, t, d, bodyMat, 0, yBase + t / 2, 0, group);
  _pBox(t, h, d, bodyMat, -(w / 2 - t / 2), yBase + h / 2, 0, group);
  _pBox(t, h, d, bodyMat,  (w / 2 - t / 2), yBase + h / 2, 0, group);
  _pBox(w, h, t, bodyMat, 0, yBase + h / 2, -(d / 2 - t / 2), group);
  _pBox(w + 0.06, 0.05, d + 0.06, trimMat, 0, yBase + h + 0.025, 0, group); // top lip
  if(yBase < 0.05) _pBox(w - 0.08, 0.07, d - 0.08, trimMat, 0, 0.035, 0, group); // plinth
 }
 // Drawer front / tray geometry (tall cabinets: drawer up top, cupboard below).
 let frontH, frontY, trayY;
 if(o.tall){
  frontH = 0.48; frontY = yBase + h - 0.32; trayY = yBase + h - 0.58;
  const lowH = h - 0.64;
  _pBox(w - 0.06, lowH, 0.04, trimMat, 0, yBase + lowH / 2 + 0.03, d / 2 - 0.01, group);
  _pBox(w - 0.24, lowH - 0.18, 0.02, bodyMat, 0, yBase + lowH / 2 + 0.03, d / 2 + 0.012, group);
  const knob = _pMesh(_pgSph(0.032), brass, w / 2 - 0.14, yBase + lowH - 0.05, d / 2 + 0.05, group);
  knob.scale.set(1, 1, 0.8);
 }else{
  frontH = h - 0.14; frontY = yBase + h / 2; trayY = yBase + 0.10;
 }
 const slide = new THREE.Group(); group.add(slide);
 _pBox(w - 0.06, frontH, 0.045, trimMat, 0, frontY, d / 2 - 0.01, slide);            // front panel
 _pBox(w - 0.24, Math.max(0.08, frontH - 0.18), 0.02, bodyMat, 0, frontY, d / 2 + 0.016, slide); // molding
 const handle = _pMesh(_pgCyl(0.016, 0.016, Math.min(0.42, w * 0.45), 10), brass,
                       0, frontY + frontH * 0.18, d / 2 + 0.075, slide);
 handle.rotation.z = Math.PI / 2;
 [-1, 1].forEach(function(s){
  const mount = _pMesh(_pgCyl(0.011, 0.011, 0.055, 8), brass,
                       s * Math.min(0.42, w * 0.45) * 0.42, frontY + frontH * 0.18, d / 2 + 0.045, slide);
  mount.rotation.x = Math.PI / 2;
 });
 // Sliding tray: bottom, sides, back (contents ride along, revealed on open).
 _pBox(w - 0.14, 0.03, d - 0.12, trimMat, 0, trayY - 0.015, -0.02, slide);
 _pBox(0.03, 0.16, d - 0.12, bodyMat, -(w / 2 - 0.085), trayY + 0.08, -0.02, slide);
 _pBox(0.03, 0.16, d - 0.12, bodyMat,  (w / 2 - 0.085), trayY + 0.08, -0.02, slide);
 _pBox(w - 0.14, 0.16, 0.03, bodyMat, 0, trayY + 0.08, -(d / 2 - 0.075), slide);
 _drawerContents(slide, o.contents || 'papers', w, trayY, d);
 if(o.locked){
  // Locked presentation for pz01: brass plate, padlock body + shackle, keyhole.
  _pBox(0.16, 0.20, 0.02, brass, 0, frontY - frontH * 0.22, d / 2 + 0.03, slide);
  _pBox(0.11, 0.13, 0.045, _pm(0x555c60, 0.45, 0.6), 0, frontY - frontH * 0.30, d / 2 + 0.065, slide);
  const shackle = _pMesh(_pgTorus(0.042, 0.011, Math.PI), _pm(0x8a9298, 0.4, 0.7),
                         0, frontY - frontH * 0.30 + 0.065, d / 2 + 0.065, slide);
  shackle.rotation.z = 0;
  _pMesh(_pgCyl(0.014, 0.014, 0.02, 10), _pm(0x111114, 0.8), 0, frontY - frontH * 0.30, d / 2 + 0.09, slide)
   .rotation.x = Math.PI / 2;
 }
 const drawer = {id:o.id, name:o.name, kind:'drawer', group:group, slideGroup:slide,
  open:false, t:0, target:0, slideDist:(o.slide == null ? Math.min(0.52, d - 0.18) : o.slide),
  x:o.x, y:floorY + frontY, z:o.z, ry:o.ry || 0, floorY:floorY,
  topY:floorY + yBase + h + (o.inset ? 0 : 0.05), interact:null};
 Drawers.push(drawer); DrawerRefs[o.id] = drawer;
 if(o.collider)
  drawer.collider = _addUnitCollider(o.x, o.z, w, d, o.ry || 0,
                                     floorY + yBase, floorY + yBase + h + 0.05);
 if(o.interact){
  const fx = Math.sin(o.ry || 0), fz = Math.cos(o.ry || 0);
  const it = _addInteractable(o.x + fx * (d / 2 + 0.18), floorY + frontY,
   o.z + fz * (d / 2 + 0.18), 1.9,
   function(){ return (drawer.open ? 'Close ' : 'Open ') + drawer.name + ' [E]'; },
   function(){ toggleDrawer(drawer); }, null,
   {drawer:drawer, mesh:group, priority:4});
  it.priority = 4; it.drawer = drawer; drawer.interact = it;
 }
 return drawer;
}

/* Hinged kitchen wall cabinet. Front faces +Z; hinge 'left'|'right'. */
function _makeWallCabinet(o){
 const w = o.w, h = o.h, d = o.d, yBase = o.yBase;
 const floorY = o.floorY || 0;
 const group = new THREE.Group();
 group.position.set(o.x, floorY, o.z); group.rotation.y = o.ry || 0;
 scene.add(group);
 const bodyMat = _darkWoodMat(), trimMat = _woodMat(), brass = _pm(0xb08a3e, 0.38, 0.65);
 const t = 0.04;
 _pBox(w, t, d, bodyMat, 0, yBase + h - t / 2, 0, group);
 _pBox(w, t, d, bodyMat, 0, yBase + t / 2, 0, group);
 _pBox(t, h, d, bodyMat, -(w / 2 - t / 2), yBase + h / 2, 0, group);
 _pBox(t, h, d, bodyMat,  (w / 2 - t / 2), yBase + h / 2, 0, group);
 _pBox(w, h, t, bodyMat, 0, yBase + h / 2, -(d / 2 - t / 2), group);
 _pBox(w - 0.08, 0.03, d - 0.08, trimMat, 0, yBase + h * 0.52, 0, group); // mid shelf
 // Contents revealed when the door swings: plates/jars below, bottle/mug above.
 _drawerContents(group, o.contents || 'plates', w, yBase + t, d);
 const top = _buildPropMesh('bottle', o.x | 0);
 top.position.set(-w * 0.22, yBase + h * 0.52 + 0.015, 0); top.scale.set(0.62, 0.62, 0.62);
 group.add(top);
 const mug = _buildPropMesh('mug', (o.x * 3) | 0);
 mug.position.set(w * 0.24, yBase + h * 0.52 + 0.015, 0.02); mug.rotation.y = 2.2;
 group.add(mug);
 const hingeLeft = o.hinge !== 'right';
 const pivot = new THREE.Group();
 pivot.position.set(hingeLeft ? -w / 2 : w / 2, yBase + h / 2, d / 2);
 group.add(pivot);
 const doorX = hingeLeft ? w / 2 : -w / 2;
 _pBox(w - 0.03, h - 0.05, 0.04, trimMat, doorX, 0, 0.01, pivot);
 _pBox(w - 0.22, h - 0.26, 0.02, bodyMat, doorX, 0, 0.04, pivot);
 const knob = _pMesh(_pgSph(0.033), brass, hingeLeft ? w - 0.13 : -(w - 0.13), 0, 0.075, pivot);
 knob.scale.set(1, 1, 0.8);
 [-0.3, 0.3].forEach(function(dy){
  _pBox(0.05, 0.11, 0.03, brass, 0, dy * h, 0.01, pivot); }); // hinge plates
 const drawer = {id:o.id, name:o.name, kind:'cabinetDoor', group:group, pivot:pivot,
  open:false, t:0, target:0, angle:(hingeLeft ? -1.85 : 1.85),
  x:o.x, y:floorY + yBase + h / 2, z:o.z, ry:o.ry || 0, floorY:floorY,
  topY:floorY + yBase + h, interact:null};
 Drawers.push(drawer); DrawerRefs[o.id] = drawer;
 const fx = Math.sin(o.ry || 0), fz = Math.cos(o.ry || 0);
 const it = _addInteractable(o.x + fx * (d / 2 + 0.22), floorY + yBase + h / 2,
  o.z + fz * (d / 2 + 0.22), 2.0,
  function(){ return (drawer.open ? 'Close ' : 'Open ') + drawer.name + ' [E]'; },
  function(){ toggleDrawer(drawer); }, null,
  {drawer:drawer, mesh:group, priority:4});
 it.priority = 4; it.drawer = drawer; drawer.interact = it;
 return drawer;
}

function _applyDrawer(dr){
 const e = _easeInOut(clamp(dr.t, 0, 1));
 if(dr.kind === 'cabinetDoor'){ if(dr.pivot) dr.pivot.rotation.y = e * dr.angle; }
 else if(dr.slideGroup) dr.slideGroup.position.z = e * dr.slideDist;
}

/* toggleDrawer(drawer, forceOpen): toggle, or force open/closed when
   forceOpen is given. Accepts the drawer object or a DrawerRefs key.
   Returns the new open state. */
function toggleDrawer(drawer, forceOpen){
 const dr = (typeof drawer === 'string') ? DrawerRefs[drawer] : drawer;
 if(!dr) return false;
 const next = (forceOpen === undefined || forceOpen === null) ? !dr.open : !!forceOpen;
 if(next === dr.open && forceOpen !== undefined && forceOpen !== null) return dr.open;
 dr.open = next; dr.target = next ? 1 : 0;
 if(dr.kind === 'cabinetDoor'){
  if(!_sfx('cabinet', [next]) && !_sfx('drawer', [next])) _sfx('door', []);
 }else{
  if(!_sfx('drawer', [next])) _sfx('door', []); // wood friction slide
 }
 return dr.open;
}

/* openDrawerUnit(id, instant): force a drawer/cabinet open by DrawerRefs
   id (or object). instant snaps the slide/door to fully open. */
function openDrawerUnit(id, instant){
 const dr = (typeof id === 'string') ? DrawerRefs[id] : id;
 if(!dr) return false;
 toggleDrawer(dr, true);
 if(instant){ dr.t = dr.target = 1; _applyDrawer(dr); }
 return dr;
}

/* ---------------- grabbable props ---------------- */
let _propSeq = 0;
function _addProp(type, x, surfaceY, z, yaw, variant){
 const def = _PROP_TYPES[type];
 const group = new THREE.Group();
 group.position.set(x, surfaceY + def.hh, z);
 group.rotation.y = yaw || 0;
 const inner = _buildPropMesh(type, variant);
 inner.position.y = -def.hh;
 group.add(inner); scene.add(group);
 const prop = {
  id:type + '_' + (++_propSeq), type:type, name:def.name, kind:def.kind,
  group:group, inner:inner, r:def.r, hh:def.hh,
  vel:new THREE.Vector3(), angVel:new THREE.Vector3(),
  restYaw:yaw || 0, sleeping:true, grounded:true, supportY:surfaceY,
  held:false, heldMode:null, inspectYaw:0, inspectPitch:0,
  rollAcc:0, impactCd:0, noiseCd:0, sleepT:0, interact:null,
  userData:{lit:false}, flame:(inner.userData && inner.userData.flame) || null,
  flamePhase:(variant || 0) * 1.73,
  init:{x:x, y:surfaceY + def.hh, z:z, yaw:yaw || 0, supportY:surfaceY}
 };
 const it = _addInteractable(x, surfaceY + def.hh, z, 2.0,
  function(){ return 'Grab ' + prop.name + ' [E]'; },
  function(){ grabProp(prop); },
  function(){ return !prop.held && !heldProp; },
  {prop:prop, mesh:group, priority:10});
 it.prop = prop;          // integration: prompt selection reads it.prop
 it.priority = 10;        // lower = preferred; puzzles/doors win unless aiming here
 it.isProp = true;
 prop.interact = it;
 Props.push(prop);
 return prop;
}

/* setCandleLit(prop, on): toggle a candle prop's flame mesh + lit flag.
   The coordinator owns the light interactable and the actual point light;
   this only drives the visible flame/glow. Accepts prop object or id. */
function setCandleLit(prop, on){
 const p = (typeof prop === 'string')
  ? Props.filter(function(q){ return q.id === prop; })[0] : prop;
 if(!p || p.type !== 'candle') return false;
 if(!p.userData) p.userData = {};
 p.userData.lit = !!on;
 if(p.flame) p.flame.visible = !!on;
 return p.userData.lit;
}

/* ---------------- build ----------------
   Called once from buildLevel after props/items/Keeper/player body. */
function buildDrawersAndProps(){
 if(_propsBuilt) return {props:Props.length, drawers:Drawers.length};
 _propsBuilt = true;
 const F = _FH(); // first-floor Y (3.4); all tops below are ABSOLUTE

 /* Support surfaces props can rest on: [cx, cz, w, d, absoluteTopY].
    Furniture anchors for the coordinator: desks/tables 0.80 local,
    nightstands 0.62, sideboards 0.95, counters 0.95, coffee table 0.55,
    dresser/console 0.92, vanity 0.78, child table 0.65, beds 0.67.
    First-floor tops are F + local height. */
 _PropSurfaces = [
  // --- ground floor (y=0) ---
  [-4.5,12.25,2.2,1.0,0.80], [3.6,13.6,2.6,0.6,0.95],        // entrance desk (pz01), console
  [-14,11,1.6,0.9,0.55], [-17.55,11,0.5,1.8,0.95],            // living coffee table, sideboard
  [-14,13.1,2.6,1.0,0.88],                                    // living sofa
  [14,11,3.2,1.5,0.80], [17.55,11,0.5,2.0,0.95],              // dining table, sideboard
  [-11,0,2.4,1.2,0.80], [-4.6,0,0.55,1.5,0.90],               // staircase-hall reading table, pz03 cabinet
  [14,-3.55,6.4,0.8,0.95], [17.55,0.6,0.8,4.6,0.95],          // kitchen counters N/E
  [14,1.6,1.7,1.0,0.80],                                      // kitchen table
  [7,-3.65,1.4,0.55,1.03], [8.6,2.8,1.1,1.1,1.10],            // storage unit, crate stack
  [6.2,3.0,0.9,0.9,0.90],                                     // storage crate
  [-14,-11,1.8,1.0,0.80],                                     // secret room table
  [7,-13.7,1.1,0.45,0.92], [5.6,-12.6,1.9,0.95,0.66],         // bathroom cabinet, tub
  [9.3,-13.5,0.55,0.55,0.86],                                 // bathroom sink
  [16,-13.65,3.0,0.6,0.95],                                   // pantry shelf counter
  // --- first floor (y=F) ---
  [-17.6,8.8,0.45,0.62,F+0.62], [-14,13.72,1.6,0.5,F+0.92],   // master nightstand, dresser
  [-15.8,11,1.6,2.4,F+0.67],                                  // master bed
  [0,13.7,2.4,0.55,F+0.92], [0,10.5,2.0,0.8,F+0.55],          // gallery console, bench
  [17.6,8.8,0.45,0.62,F+0.62], [14,13.55,1.9,0.8,F+0.80],     // guest nightstand, desk
  [15.8,11,1.6,2.4,F+0.67],                                   // guest bed
  [-14,0,1.8,0.9,F+0.80],                                     // landing table
  [-7,-3.5,1.9,0.85,F+0.80], [-5.2,2.8,1.5,0.55,F+1.05],      // study desk, piano
  [14,-2,2.0,1.0,F+0.80], [17.55,-6,0.5,1.2,F+1.30],          // locked-room desk, filing cabinet
  [16.8,-12.8,0.9,0.9,F+1.50],                                // locked-room safe
  [-14,-9,1.4,0.9,F+0.65], [-16,-12,1.3,2.1,F+0.55],          // child's table, child's bed
  [-7,-13.72,1.5,0.55,F+0.78],                                // dressing vanity
  [9.3,-3.5,0.55,0.55,F+0.86], [5.6,-2.6,1.9,0.95,F+0.66],    // FF bathroom sink, tub
  [7,-13.65,2.4,0.6,F+0.95],                                  // linen closet shelf
  // --- basement (z62..84, y=0; v2 coords kept) ---
  [-6,70,2.6,1.2,0.80], [-8,64,1.2,1.2,1.20], [-3,64,1.2,1.2,1.20], [3,64,1.2,1.2,1.20],
  [8,63.2,4.5,1.1,1.60],                                      // workbench table/crates/boiler
  [-7,79,3.4,1.3,0.80], [-7,82.4,3.4,1.1,0.80],               // lab tables
  [7,81.8,2.2,1.1,1.05]                                       // altar
 ].map(function(s){
  return {minX:s[0] - s[2] / 2, maxX:s[0] + s[2] / 2,
          minZ:s[1] - s[3] / 2, maxZ:s[1] + s[3] / 2, top:s[4]};
 });

 /* --- Puzzle drawers: visual only, NO competing interactable.
        Coordinator toggles them on solve (pz01 code 1962, pz03 symbols). --- */
 _makeDrawerUnit({id:'pz01', name:'desk drawer', x:-4.5, z:12.25, ry:Math.PI,
  w:1.35, h:0.52, d:0.82, yBase:0.16, inset:true, locked:true,
  contents:'boxPapers', interact:false, slide:0.48});          // Entrance Hall desk, front -Z
 _makeDrawerUnit({id:'pz03', name:'quiet drawer', x:-4.6, z:0, ry:-Math.PI / 2,
  w:1.5, h:0.85, d:0.55, yBase:0, contents:'bookPapers',
  interact:false, collider:true, slide:0.42});                 // Staircase Hall east wall, front -X

 /* --- Freely openable drawers/cabinets (with interactables) --- */
 // Ground floor
 _makeDrawerUnit({id:'livingSideboard', name:'sideboard drawer', x:-17.55, z:11, ry:Math.PI / 2,
  w:1.8, h:0.90, d:0.5, yBase:0, contents:'bookPapers', interact:true, collider:true});
 _makeDrawerUnit({id:'diningSideboard', name:'sideboard drawer', x:17.55, z:11, ry:-Math.PI / 2,
  w:2.0, h:0.90, d:0.5, yBase:0, contents:'plates', interact:true, collider:true});
 _makeDrawerUnit({id:'storage', name:'storage cabinet drawer', x:7, z:-3.65, ry:0,
  w:1.4, h:0.98, d:0.55, yBase:0, tall:true, contents:'boxPapers', interact:true, collider:true});
 _makeDrawerUnit({id:'kitchen', name:'kitchen cabinet drawer', x:12.4, z:-3.55, ry:0,
  w:1.1, h:0.62, d:0.72, yBase:0.22, inset:true, contents:'jarCloth', interact:true});
 _makeDrawerUnit({id:'bathroom', name:'bathroom cabinet drawer', x:7, z:-13.7, ry:0,
  w:1.1, h:0.87, d:0.45, yBase:0, contents:'bottles', interact:true, collider:true});
 /* Hinged kitchen wall cabinets above the north counter. */
 _makeWallCabinet({id:'kitchenWallLeft', name:'wall cabinet', x:12.3, z:-3.72, ry:0,
  w:0.88, h:0.88, d:0.36, yBase:1.52, hinge:'left', contents:'plates'});
 _makeWallCabinet({id:'kitchenWallRight', name:'wall cabinet', x:15.5, z:-3.72, ry:0,
  w:0.88, h:0.88, d:0.36, yBase:1.52, hinge:'right', contents:'bottles'});
 // First floor (floorY = F)
 _makeDrawerUnit({id:'masterNightstand', name:'nightstand drawer', x:-17.6, z:8.8, ry:Math.PI / 2,
  w:0.62, h:0.57, d:0.45, yBase:0, floorY:F, contents:'bookPapers', interact:true, collider:true});
 _makeDrawerUnit({id:'masterDresser', name:'dresser drawer', x:-14, z:13.72, ry:Math.PI,
  w:1.6, h:0.87, d:0.5, yBase:0, floorY:F, contents:'bottlePapers', interact:true, collider:true});
 _makeDrawerUnit({id:'guestNightstand', name:'nightstand drawer', x:17.6, z:8.8, ry:-Math.PI / 2,
  w:0.62, h:0.57, d:0.45, yBase:0, floorY:F, contents:'bookPapers', interact:true, collider:true});
 _makeDrawerUnit({id:'guestDesk', name:'desk drawer', x:13.45, z:13.55, ry:Math.PI,
  w:0.78, h:0.50, d:0.70, yBase:0.18, floorY:F, inset:true, contents:'bookPapers', interact:true});
 _makeDrawerUnit({id:'study', name:'study desk drawer', x:-7.55, z:-3.5, ry:0,
  w:0.78, h:0.50, d:0.75, yBase:0.18, floorY:F, inset:true, contents:'bottlePapers', interact:true});
 _makeDrawerUnit({id:'lockedFiling', name:'filing cabinet drawer', x:17.55, z:-6, ry:-Math.PI / 2,
  w:1.2, h:1.25, d:0.5, yBase:0, floorY:F, tall:true, contents:'boxPapers', interact:true, collider:true});
 _makeDrawerUnit({id:'dressingVanity', name:'vanity drawer', x:-7, z:-13.72, ry:0,
  w:0.9, h:0.45, d:0.45, yBase:0.25, floorY:F, inset:true, contents:'jarCloth', interact:true});
 // Basement workbench (v2 table coords)
 _makeDrawerUnit({id:'basementWorkbench', name:'workbench drawer', x:-6.6, z:70, ry:0,
  w:0.9, h:0.50, d:0.90, yBase:0.18, inset:true, contents:'tools', interact:true});
 DrawerRefs.studyDesk = DrawerRefs.study;
 DrawerRefs.kitchenDrawer = DrawerRefs.kitchen;
 DrawerRefs.bathroomCabinet = DrawerRefs.bathroom;
 DrawerRefs.storageCabinet = DrawerRefs.storage;
 DrawerRefs.workbench = DrawerRefs.basementWorkbench;

 /* --- Grabbable props: [type, x, absoluteSurfaceY, z, yaw?] ---
    45 props across ground / first floor / basement, clear of puzzle
    interact points, doorways, the staircase ramp and patrol nodes.
    Props add no colliders. Candles start unlit (userData.lit=false). */
 const placements = [
  // ground floor
  ['book',    2.80, 0.95, 13.40], ['tin',     4.50, 0.95, 13.35],   // entrance console
  ['mug',   -14.40, 0.55, 10.80], ['book',  -17.55, 0.95, 10.40],   // living coffee table/sideboard
  ['tin',   -11.20, 0,    13.30],                                   // living floor
  ['plate',  13.00, 0.80, 10.60], ['plate',  15.10, 0.80, 11.40],   // dining table
  ['bottle', 15.35, 0.80, 10.50], ['vase',   17.55, 0.95, 10.40],   // dining table/sideboard
  ['clock', -11.70, 0.80, -0.30], ['book',  -10.30, 0.80,  0.35],   // staircase-hall reading table
  ['bottle',-15.00, 0,    -3.20],                                   // staircase-hall floor
  ['kolshi', 13.00, 0.95, -3.55, 2.4],                              // kitchen counter
  ['jar',    14.60, 0.95, -3.60], ['plate',  15.60, 0.95, -3.45],
  ['tin',    17.55, 0.95, -1.20],                                   // kitchen east counter
  ['bottle', 13.70, 0.80,  1.35],                                   // kitchen table
  ['box',     8.90, 0,    -2.40], ['crate',   5.20, 0,    -2.60],   // storage floor
  ['candle',-14.00, 0.80,-11.00],                                   // secret room table
  ['jar',     9.15, 0.86,-13.55],                                   // bathroom sink
  // first floor (surfaceY = F + local)
  ['vase',   -6.00, F+0.80,  8.75], ['book',   6.00, F+0.80,  8.75], // gallery console
  ['clock', -11.00, F+0.80,  8.85],                                 // master dresser
  ['mug',   -17.60, F+0.62,  8.80], ['book', -15.80, F+0.67, 10.60], // master nightstand/bed
  ['bottle', 17.60, F+0.62,  8.80], ['book',  14.50, F+0.80, 13.55], // guest nightstand/desk
  ['key',    -7.30, F+0.80,  2.80, 0.6], ['book', -6.70, F+0.80,  2.80], // study desk
  ['candle', 13.50, F+0.80,  1.60], ['tin',   17.55, F+1.30, -6.30], // locked desk/filing top
  ['candle',-12.20, F+0.80, -8.40], ['block',-13.00, F,     -11.50], // child's table/floor
  ['book',  -16.00, F+0.55,-11.60],                                 // child's bed
  ['mug',    -7.40, F+0.78,-13.72], ['jar',   -6.60, F+0.78,-13.72], // dressing vanity
  ['jar',     9.30, F+0.86, -3.50],                                 // FF bathroom sink
  // basement
  ['box',    -9.50, 0,    66.50], ['bottle', -6.80, 0.80, 69.70],   // floor/workbench
  ['wrench', -5.40, 0.80, 70.20, 0.7], ['block', 5.50, 0,  68.50],  // workbench/floor
  ['jar',    -8.20, 0.80, 78.70], ['bottle', -6.00, 0.80, 82.60],   // lab tables
  ['plate',   9.80, 0,    83.20]                                    // ritual chamber floor
 ];
 placements.forEach(function(p, i){
  _addProp(p[0], p[1], p[2], p[3],
           (p[4] == null ? (i * 1.37) % 6.283 : p[4]), i);
 });
 return {props:Props.length, drawers:Drawers.length};
}

/* ---------------- grab / drop / throw / inspect ---------------- */
function _propMount(){
 try{
  if(typeof FPBody !== 'undefined' && FPBody && FPBody.propMount) return FPBody.propMount;
 }catch(e){}
 return null;
}
function _camBasis(){
 const q = camera.quaternion;
 return {
  fwd:new THREE.Vector3(0, 0, -1).applyQuaternion(q),
  right:new THREE.Vector3(1, 0, 0).applyQuaternion(q),
  up:new THREE.Vector3(0, 1, 0).applyQuaternion(q)
 };
}
function _reach(){
 try{ if(typeof triggerReach === 'function') triggerReach(); }catch(e){}
}
function grabProp(prop){
 if(!prop || !prop.group) return false;
 if(heldProp === prop) return true;
 if(heldProp) dropHeldProp();
 heldProp = prop; prop.held = true; prop.sleeping = false; prop.grounded = false;
 prop.vel.set(0, 0, 0); prop.angVel.set(0, 0, 0);
 prop.inspectYaw = 0; prop.inspectPitch = 0; propInspecting = false;
 const s = prop.r > 0.2 ? 0.82 : (prop.type === 'kolshi' ? 0.9 : 1);
 prop.group.scale.set(s, s, s);
 const mount = _propMount();
 if(mount){ prop.heldMode = 'mount'; mount.add(prop.group); prop.group.position.set(0, 0, 0); }
 else prop.heldMode = 'camera';
 _sfx('grab', [_sfxKind(prop.kind)]);
 _reach();
 return true;
}
function _releaseHeld(vel, spin){
 const prop = heldProp;
 if(!prop) return false;
 if(prop.group.parent && prop.group.parent !== scene) scene.attach(prop.group);
 else if(!prop.group.parent) scene.add(prop.group);
 // Place it just in front of the player so it never spawns inside the body.
 const b = _camBasis();
 prop.group.position.copy(camera.position)
  .add(b.fwd.multiplyScalar(0.55 + prop.r))
  .add(new THREE.Vector3(0, -0.18, 0));
 prop.group.scale.set(1, 1, 1);
 prop.held = false; prop.heldMode = null; heldProp = null; propInspecting = false;
 prop.vel.copy(vel); prop.angVel.copy(spin);
 prop.sleeping = false; prop.grounded = false; prop.sleepT = 0;
 if(Math.hypot(vel.x, vel.z) > 0.2) prop.restYaw = Math.atan2(vel.x, vel.z);
 if(prop.interact) prop.interact.pos.copy(prop.group.position);
 return true;
}
function dropHeldProp(){
 if(!heldProp) return false;
 const b = _camBasis();
 const fwdH = new THREE.Vector3(b.fwd.x, 0, b.fwd.z);
 if(fwdH.lengthSq() < 0.001) fwdH.set(0, 0, -1); else fwdH.normalize();
 const vel = fwdH.multiplyScalar(1.15); vel.y = 0.35;
 const spin = new THREE.Vector3(rand(-1.5, 1.5), rand(-1, 1), rand(-1.5, 1.5));
 _reach();
 return _releaseHeld(vel, spin);
}
function throwHeldProp(){
 if(!heldProp) return false;
 const kind = _sfxKind(heldProp.kind);
 const b = _camBasis();
 const vel = b.fwd.clone().multiplyScalar(7.4);
 vel.y += 2.0; // up arc
 const speedNow = (typeof G !== 'undefined' && G.player && G.player.speedNow) || 0;
 const fwdH = new THREE.Vector3(b.fwd.x, 0, b.fwd.z);
 if(fwdH.lengthSq() > 0.001) vel.add(fwdH.normalize().multiplyScalar(speedNow * 0.35));
 const spin = new THREE.Vector3(rand(-7, 7), rand(-4, 4), rand(-7, 7));
 _sfx('throwProp', [kind]);
 _reach();
 return _releaseHeld(vel, spin);
}
/* E-key behaviour: drop if holding, else grab the current target.
   Integration sets window.__propTarget and/or currentInteract.prop. */
function grabOrDropProp(){
 if(heldProp) return dropHeldProp();
 let target = null;
 try{
  if(typeof window !== 'undefined' && window.__propTarget)
   target = window.__propTarget.prop || window.__propTarget;
 }catch(e){}
 if(!target){
  try{
   if(typeof currentInteract !== 'undefined' && currentInteract && currentInteract.prop)
    target = currentInteract.prop;
  }catch(e){}
 }
 if(!target || !target.group || target.held) return false;
 if(typeof G !== 'undefined' && G.player && G.player.pos){
  const dx = target.group.position.x - G.player.pos.x;
  const dz = target.group.position.z - G.player.pos.z;
  const dy = target.group.position.y - (G.player.pos.y || 0);
  if(dx * dx + dz * dz > 3.4 * 3.4 || Math.abs(dy) > 2.6) return false; // no cross-floor grabs
 }
 return grabProp(target);
}
function setInspecting(on){
 propInspecting = !!on && !!heldProp;
 if(propInspecting) _inspectLastRotate = _now();
 return propInspecting;
}
function rotateHeld(dx, dy){
 if(!heldProp) return false;
 heldProp.inspectYaw += (dx || 0) * 0.01;
 heldProp.inspectPitch = clamp(heldProp.inspectPitch + (dy || 0) * 0.01, -1.4, 1.4);
 _inspectLastRotate = _now();
 return true;
}

/* ---------------- physics ---------------- */
function _floorOffset(prop){
 // Centre height above the supporting surface for the current orientation:
 // hh when upright/flat, r when lying on its side, blended between.
 const q = prop.group.quaternion;
 const upY = 1 - 2 * (q.x * q.x + q.z * q.z);
 const side = Math.sqrt(Math.max(0, 1 - upY * upY));
 return prop.hh * Math.abs(upY) + prop.r * side;
}
function _supportAt(prop, prevBottom){
 // Highest support under the prop that it was above/on last step: either a
 // furniture surface (absolute top Y) or the floor itself at this (x,z) -
 // ground 0, first floor FH, staircase ramp height, basement 0 - via
 // groundHeightAt(x,z,propY). Surfaces above the prop's previous bottom
 // are ignored, so a prop thrown under a table falls to the floor instead
 // of snapping onto the tabletop, and a ground-floor tabletop can never
 // outrank the first-floor slab (floor candidate FH wins upstairs).
 const p = prop.group.position, m = prop.r * 0.35;
 let best = {top:_groundY(p.x, p.z, p.y), isFloor:true};
 for(let i = 0; i < _PropSurfaces.length; i++){
  const s = _PropSurfaces[i];
  if(s.top > prevBottom + 0.04) continue;
  if(p.x < s.minX - m || p.x > s.maxX + m || p.z < s.minZ - m || p.z > s.maxZ + m) continue;
  if(s.top > best.top) best = s;
 }
 return best;
}
function _impact(prop, speed, wall){
 if(speed < 0.55 || prop.impactCd > 0) return;
 prop.impactCd = 0.09;
 _sfx('propImpact', [_sfxKind(prop.kind), speed]);
 // Stealth distraction: a hard landing is heard, scaled by impact/material.
 const hard = wall ? 2.7 : 2.4;
 if(speed < hard || prop.noiseCd > 0) return;
 prop.noiseCd = 1.5; // one distraction call per prop per landing burst
 const radius = clamp(6 + speed * 1.6, 6, 16) * _PROP_KINDS[prop.kind].noise;
 try{
  if(typeof G !== 'undefined' && G.keeperActive &&
     typeof Keeper !== 'undefined' && Keeper && Keeper.pos &&
     typeof keeperInvestigate === 'function'){
   const p = prop.group.position;
   // Same area = same side of the basement split AND same floor band
   // (y > FH/2 = first floor; basement counts as the ground band).
   const band = function(y){ return y > _FH() / 2 ? 1 : 0; };
   const sameArea = (Keeper.pos.z > 50) === (p.z > 50) &&
                    band(Keeper.pos.y || 0) === band(p.y);
   const d = Math.hypot(Keeper.pos.x - p.x, Keeper.pos.z - p.z,
                        (Keeper.pos.y || 0) - p.y);
   if(sameArea && d < radius) keeperInvestigate(p.x, p.z, p.y);
  }
 }catch(e){}
}
function _collideWalls(prop, supportSurf){
 const p = prop.group.position, r = prop.r;
 const rest = _PROP_KINDS[prop.kind].rest;
 if(typeof colliders === 'undefined' || !Array.isArray(colliders)) return;
 const localY = p.y - _groundY(p.x, p.z, p.y); // height above LOCAL floor
 for(let i = 0; i < colliders.length; i++){
  const c = colliders[i];
  if(p.x < c.minX - r || p.x > c.maxX + r || p.z < c.minZ - r || p.z > c.maxZ + r) continue;
  // Y-band: skip colliders on the other floor. Absent y0/y1 = full height.
  const cy0 = (c.y0 == null ? -Infinity : c.y0);
  const cy1 = (c.y1 == null ?  Infinity : c.y1);
  if(cy1 < p.y - prop.hh || cy0 > p.y + prop.hh) continue;
  const w = c.maxX - c.minX, d = c.maxZ - c.minZ;
  const thin = Math.min(w, d) < 0.45; // walls/doors always collide
  if(!thin){
   if(localY >= 1.05) continue; // thick furniture: props can land on tables (any floor)
   // Resting/supported on a surface that overlaps this furniture: no push-out
   // from the very table/counter the prop is sitting on.
   if(supportSurf && !supportSurf.isFloor &&
      prop.supportY > _groundY(p.x, p.z, p.y) + 0.3 &&
      c.minX < supportSurf.maxX && c.maxX > supportSurf.minX &&
      c.minZ < supportSurf.maxZ && c.maxZ > supportSurf.minZ) continue;
  }
  const nx = clamp(p.x, c.minX, c.maxX), nz = clamp(p.z, c.minZ, c.maxZ);
  const dx = p.x - nx, dz = p.z - nz, d2 = dx * dx + dz * dz;
  if(d2 >= r * r) continue;
  let ux, uz;
  if(d2 > 1e-8){
   const dist = Math.sqrt(d2); ux = dx / dist; uz = dz / dist;
   p.x = nx + ux * r; p.z = nz + uz * r;
  }else{
   // Centre inside the AABB: push out along smallest penetration.
   const pl = p.x - c.minX, pr = c.maxX - p.x, pt = p.z - c.minZ, pb = c.maxZ - p.z;
   const m = Math.min(pl, pr, pt, pb);
   if(m === pl){ ux = -1; uz = 0; p.x = c.minX - r; }
   else if(m === pr){ ux = 1; uz = 0; p.x = c.maxX + r; }
   else if(m === pt){ ux = 0; uz = -1; p.z = c.minZ - r; }
   else { ux = 0; uz = 1; p.z = c.maxZ + r; }
  }
  const vn = prop.vel.x * ux + prop.vel.z * uz;
  if(vn < 0){
   prop.vel.x -= (1 + rest * 0.65) * vn * ux;
   prop.vel.z -= (1 + rest * 0.65) * vn * uz;
   prop.vel.x *= 0.92; prop.vel.z *= 0.92;
   prop.angVel.y += rand(-1.5, 1.5);
   _impact(prop, -vn, true);
   prop.sleeping = false;
  }
 }
}
let _dq = null, _settleQ = null, _settleE = null; // reused scratch objects
function _stepProp(prop, h){
 const p = prop.group.position;
 if(prop.sleeping){
  // Wake only if the support vanished (rolled/carried off an edge, restore...).
  // Floor-aware: support is the slab/ramp/furniture top at this (x,z,propY),
  // so a prop asleep upstairs or on the staircase stays asleep.
  const bottom = p.y - _floorOffset(prop);
  const surf = _supportAt(prop, bottom);
  prop.supportY = surf.top;
  if(bottom > prop.supportY + 0.035){ prop.sleeping = false; prop.grounded = false; }
  else{
   if(bottom < prop.supportY - 0.035) p.y = prop.supportY + _floorOffset(prop); // never sunk in slab
   return;
  }
 }
 const kind = _PROP_KINDS[prop.kind];
 prop.impactCd = Math.max(0, prop.impactCd - h);
 prop.noiseCd = Math.max(0, prop.noiseCd - h);
 const prevBottom = p.y - _floorOffset(prop);
 prop.vel.y -= 14 * h; // snappy gravity
 const sp = prop.vel.length();
 if(sp > 15) prop.vel.multiplyScalar(15 / sp);
 p.x += prop.vel.x * h; p.y += prop.vel.y * h; p.z += prop.vel.z * h;
 // Spin.
 const av = prop.angVel.length();
 if(av > 0.01){
  if(!_dq){ _dq = new THREE.Quaternion(); }
  _dq.setFromAxisAngle(
   new THREE.Vector3(prop.angVel.x / av, prop.angVel.y / av, prop.angVel.z / av), av * h);
  prop.group.quaternion.premultiply(_dq).normalize();
 }
 const surf = _supportAt(prop, prevBottom);
 prop.supportY = surf.top;
 _collideWalls(prop, surf);
 // Ground / support-surface contact.
 const floorY = prop.supportY + _floorOffset(prop);
 if(p.y <= floorY + 0.001 && prop.vel.y <= 0.5){
  const impact = Math.max(0, -prop.vel.y);
  p.y = floorY;
  if(impact > 1.05 && impact * kind.rest > 0.85){
   prop.vel.y = impact * kind.rest; // bounce
   prop.vel.x *= (1 - Math.min(0.6, kind.fric * 0.08));
   prop.vel.z *= (1 - Math.min(0.6, kind.fric * 0.08));
   prop.angVel.x += rand(-2, 2) * kind.roll;
   prop.angVel.z += rand(-2, 2) * kind.roll;
   prop.grounded = false;
   _impact(prop, impact, false);
  }else{
   if(impact > 0.55) _impact(prop, impact, false);
   prop.vel.y = 0; prop.grounded = true;
  }
 }else if(p.y > floorY + 0.02){
  prop.grounded = false;
 }
 const hSpeed = Math.hypot(prop.vel.x, prop.vel.z);
 if(prop.grounded){
  const damp = Math.exp(-kind.fric * h);
  prop.vel.x *= damp; prop.vel.z *= damp;
  if(hSpeed < 0.05){ prop.vel.x = 0; prop.vel.z = 0; }
  // Rolling: angular velocity about the horizontal axis perpendicular to travel.
  if(hSpeed > 0.08){
   const axisX = prop.vel.z / hSpeed, axisZ = -prop.vel.x / hSpeed; // up x velDir
   const mag = Math.min(14, hSpeed / Math.max(0.03, prop.r)) * kind.roll;
   const k = 1 - Math.exp(-8 * h);
   prop.angVel.x += (axisX * mag - prop.angVel.x) * k;
   prop.angVel.y *= Math.exp(-4 * h);
   prop.angVel.z += (axisZ * mag - prop.angVel.z) * k;
   if(kind.roll > 0.4 && hSpeed > 0.6){
    prop.rollAcc += hSpeed * h;
    if(prop.rollAcc > 0.55){ prop.rollAcc = 0; _sfx('propRoll', [_sfxKind(prop.kind), hSpeed]); }
   }
  }else{
   prop.angVel.multiplyScalar(Math.exp(-6 * h));
  }
  // Settle upright/flat once slow (no jitter, clean resting pose).
  if(hSpeed < 0.4){
   if(!_settleQ){ _settleQ = new THREE.Quaternion(); _settleE = new THREE.Euler(); }
   _settleE.set(0, prop.restYaw, 0);
   _settleQ.setFromEuler(_settleE);
   prop.group.quaternion.slerp(_settleQ, Math.min(1, 5 * h));
   p.y = prop.supportY + _floorOffset(prop);
  }
  if(hSpeed < 0.08 && prop.angVel.length() < 0.6){
   prop.sleepT += h;
   if(prop.sleepT > 0.25){
    prop.vel.set(0, 0, 0); prop.angVel.set(0, 0, 0);
    prop.sleeping = true; prop.sleepT = 0;
    if(!_settleQ){ _settleQ = new THREE.Quaternion(); _settleE = new THREE.Euler(); }
    _settleE.set(0, prop.restYaw, 0);
    prop.group.quaternion.setFromEuler(_settleE); // clean final rest pose
    p.y = prop.supportY + prop.hh;
   }
  }else prop.sleepT = 0;
 }else{
  prop.vel.x *= Math.exp(-0.12 * h); prop.vel.z *= Math.exp(-0.12 * h); // air drag
  prop.angVel.multiplyScalar(Math.exp(-0.4 * h));
  prop.sleepT = 0;
 }
 // Safety net: never tunnel out of the world or go NaN.
 if(!(p.y > -3) || p.y > 14 || Math.abs(p.x) > 40 || p.z < -30 || p.z > 110){
  p.set(prop.init.x, prop.init.y, prop.init.z);
  prop.vel.set(0, 0, 0); prop.angVel.set(0, 0, 0);
  prop.group.rotation.set(0, prop.init.yaw, 0);
  prop.sleeping = true; prop.grounded = true;
 }
 if(prop.interact) prop.interact.pos.copy(p);
}
/* updateInspect(dt): inspect auto-rotate. Called by updatePropsAndDrawers;
   coordinator should not call both in the same frame. */
function updateInspect(dt){
 if(heldProp && propInspecting && _now() - _inspectLastRotate > 0.4)
  heldProp.inspectYaw += dt * 0.9; // slow auto-rotate while inspecting
}
function _updateHeld(dt){
 const prop = heldProp;
 if(!prop) return;
 const speedNow = (typeof G !== 'undefined' && G.player && G.player.speedNow) || 0;
 const t = _now();
 const swayX = Math.sin(t * 2.1) * 0.008 * (1 + speedNow * 0.35);
 const swayY = Math.cos(t * 2.7) * 0.006 * (1 + speedNow * 0.35);
 if(!_settleQ){ _settleQ = new THREE.Quaternion(); _settleE = new THREE.Euler(); }
 // Hand tilt + inspect rotation.
 _settleE.set(-0.35 + prop.inspectPitch, 0.5 + prop.inspectYaw,
              0.15 + Math.sin(t * 1.7) * 0.02 * (1 + speedNow * 0.3), 'YXZ');
 _settleQ.setFromEuler(_settleE);
 const mount = _propMount();
 if(mount){
  if(prop.group.parent !== mount) mount.add(prop.group);
  prop.heldMode = 'mount';
  prop.group.position.set(swayX, swayY, 0);
  prop.group.quaternion.copy(_settleQ);
 }else{
  // Camera-relative fallback (camera is not in the scene graph).
  prop.heldMode = 'camera';
  const b = _camBasis();
  prop.group.position.copy(camera.position)
   .add(b.fwd.multiplyScalar(0.52 + prop.r * 0.6))
   .add(b.right.multiplyScalar(0.27 + swayX))
   .add(b.up.multiplyScalar(-0.24 + swayY));
  prop.group.quaternion.copy(camera.quaternion).multiply(_settleQ);
 }
 if(prop.interact) prop.interact.pos.copy(prop.group.position);
}

/* ---------------- per-frame update ---------------- */
function updatePropsAndDrawers(dt){
 if(!_propsBuilt) return;
 dt = clamp(dt || 0, 0, 0.05);
 // Held prop drops automatically if the player hides or dies.
 try{
  if(heldProp && typeof G !== 'undefined' && G.player &&
     (G.player.hidden || G.mode === 'dead')) dropHeldProp();
 }catch(e){}
 for(let i = 0; i < Drawers.length; i++){
  const dr = Drawers[i];
  if(dr.t !== dr.target){
   const rate = dt / (dr.kind === 'cabinetDoor' ? 0.65 : 0.85);
   dr.t = dr.target > dr.t ? Math.min(dr.target, dr.t + rate)
                           : Math.max(dr.target, dr.t - rate);
   _applyDrawer(dr);
  }
 }
 updateInspect(dt);
 _updateHeld(dt);
 // Lit candle flames flicker (cheap: only lit candles, shared materials).
 const tNow = _now();
 for(let i = 0; i < Props.length; i++){
  const cp = Props[i];
  if(cp.type === 'candle' && cp.userData && cp.userData.lit && cp.flame){
   const fl = 1 + Math.sin(tNow * 11 + cp.flamePhase) * 0.10 +
              Math.sin(tNow * 23.7 + cp.flamePhase * 2.1) * 0.06;
   cp.flame.scale.set(1 / Math.sqrt(fl), fl, 1 / Math.sqrt(fl));
   cp.flame.rotation.z = Math.sin(tNow * 7.3 + cp.flamePhase) * 0.06;
  }
 }
 if(dt > 0){
  const steps = Math.min(6, Math.max(1, Math.ceil(dt / (1 / 90))));
  const h = dt / steps;
  for(let s = 0; s < steps; s++)
   for(let i = 0; i < Props.length; i++)
    if(!Props[i].held) _stepProp(Props[i], h);
 }
}

/* ---------------- save / load / reset ---------------- */
function _r4(n){ return Math.round(n * 10000) / 10000; }
function serializePropsDrawers(){
 const drawers = {};
 Drawers.forEach(function(dr){ drawers[dr.id] = !!dr.open; });
 return {
  v:2, // v2 adds type + candle lit; y is absolute (round-trips floors)
  drawers:drawers,
  props:Props.map(function(p){
   const pos = p.group.position, q = p.group.quaternion;
   const rec = {id:p.id, type:p.type, x:_r4(pos.x), y:_r4(pos.y), z:_r4(pos.z),
           qx:_r4(q.x), qy:_r4(q.y), qz:_r4(q.z), qw:_r4(q.w),
           sleeping:!!p.sleeping, restYaw:_r4(p.restYaw)};
   if(p.type === 'candle') rec.lit = !!(p.userData && p.userData.lit);
   return rec;
  }),
  held:heldProp ? heldProp.id : null
 };
}
function restorePropsDrawers(data){
 if(!data || typeof data !== 'object' || !_propsBuilt) return false; // old saves: no-op
 if(heldProp) dropHeldProp();
 if(data.drawers){
  Drawers.forEach(function(dr){
   if(Object.prototype.hasOwnProperty.call(data.drawers, dr.id)){
    dr.open = !!data.drawers[dr.id];
    dr.target = dr.open ? 1 : 0; dr.t = dr.target;
    _applyDrawer(dr);
   }
  });
 }
 const byId = {};
 Props.forEach(function(p){ byId[p.id] = p; });
 if(Array.isArray(data.props)){
  data.props.forEach(function(s){
   const p = s && byId[s.id];
   if(!p) return;
   if(p.group.parent && p.group.parent !== scene) scene.attach(p.group);
   p.group.scale.set(1, 1, 1);
   // Tolerant of missing fields (old saves): fall back to the prop's
   // initial placement, never to y=0 (that would drop upstairs props
   // through the slab).
   p.group.position.set(s.x == null ? p.init.x : +s.x,
                        s.y == null ? p.init.y : +s.y,
                        s.z == null ? p.init.z : +s.z);
   if(s.qw != null) p.group.quaternion.set(+s.qx || 0, +s.qy || 0, +s.qz || 0, +s.qw || 1).normalize();
   p.vel.set(0, 0, 0); p.angVel.set(0, 0, 0);
   p.held = false; p.heldMode = null;
   p.sleeping = s.sleeping !== false; p.grounded = p.sleeping; p.sleepT = 0;
   if(s.restYaw != null) p.restYaw = +s.restYaw || 0;
   if(p.type === 'candle') setCandleLit(p, !!s.lit);
   p.supportY = _supportAt(p, p.group.position.y - _floorOffset(p)).top;
   if(p.interact) p.interact.pos.copy(p.group.position);
  });
 }
 if(data.held && byId[data.held]) grabProp(byId[data.held]);
 return true;
}
function resetPropsDrawers(){
 if(!_propsBuilt) return false;
 if(heldProp){
  const p = heldProp;
  if(p.group.parent && p.group.parent !== scene) scene.attach(p.group);
  p.held = false; p.heldMode = null; heldProp = null;
 }
 propInspecting = false;
 Drawers.forEach(function(dr){
  dr.open = false; dr.target = 0; dr.t = 0; _applyDrawer(dr);
 });
 Props.forEach(function(p){
  if(p.group.parent && p.group.parent !== scene) scene.attach(p.group);
  p.group.scale.set(1, 1, 1);
  p.group.position.set(p.init.x, p.init.y, p.init.z);
  p.group.rotation.set(0, p.init.yaw, 0);
  p.vel.set(0, 0, 0); p.angVel.set(0, 0, 0);
  p.restYaw = p.init.yaw; p.inspectYaw = 0; p.inspectPitch = 0;
  p.supportY = p.init.supportY;
  if(p.type === 'candle') setCandleLit(p, false);
  p.held = false; p.heldMode = null;
  p.sleeping = true; p.grounded = true; p.sleepT = 0; p.rollAcc = 0;
  if(p.interact) p.interact.pos.copy(p.group.position);
 });
 return true;
}

/* ---------------- blueprint contract aliases ----------------
   v2 names above stay canonical (existing game.js calls them); these are
   the blueprint-round names the coordinator codes against. Same functions,
   no behaviour difference. */
const dropProp = dropHeldProp;
const throwProp = throwHeldProp;
const updateProps = updatePropsAndDrawers;
const serializeProps = serializePropsDrawers;
const restoreProps = restorePropsDrawers;
const resetProps = resetPropsDrawers;
const setInspect = setInspecting;
/* inspectActive / inspectProp as live getters (bare identifiers resolve
   through the global object in classic scripts). */
try{
 const _g = (typeof window !== 'undefined') ? window : globalThis;
 if(!Object.getOwnPropertyDescriptor(_g, 'inspectActive'))
  Object.defineProperty(_g, 'inspectActive',
   {configurable:true, get:function(){ return propInspecting; }});
 if(!Object.getOwnPropertyDescriptor(_g, 'inspectProp'))
  Object.defineProperty(_g, 'inspectProp',
   {configurable:true, get:function(){ return propInspecting ? heldProp : null; }});
}catch(e){}
