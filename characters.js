'use strict';
/* THE LAST DOOR - character module (blueprint upgrade).
   Original procedural models only: primitives + canvas textures, no external assets.
   Loaded after game.js. Top level only defines the API and caches; scene, THREE and
   the other game globals are first touched when one of the builders is called.

   Characters:
   - Antagonist: THE GHOST (in life Ananya) - female spirit, long black hair over
     her face, torn stained white dress, pale skin, dark eyes, bare feet, ~1.68m.
     The internal antagonist object is still named `Keeper` (cross-file contract);
     installKeeperModel()/animateKeeperModel() build and pose the ghost.
   - Protagonist FP body: ARIF (~25) - dark casual jacket over a shirt, jeans,
     shoes, messenger bag strap + hip satchel, flashlight in the left hand.

   Facing conventions (important for every pose below):
   - Ghost local forward is +Z. Her anatomical LEFT is therefore local +X and
     her RIGHT is local -X.
   - Player local forward is -Z. The player's LEFT is local -X (flashlight)
     and RIGHT is local +X (free hand / propMount).
   Rotation signs follow from that: a hanging limb swings toward ghost-forward
   with rotation.x < 0, and toward player-forward with rotation.x > 0.

   Ghost contract consumption (game.js sets group.position at the feet and yaw
   BEFORE calling animateKeeperModel(dt, speed) each frame):
   - Keeper.appearT (0..1): drives material opacity. 0 = fully invisible
     (rig hidden, light off), 1 = fully solid, in between = fade with flicker
     noise/dropouts. stunT > 0 adds heavy extra flicker on top.
   - Keeper.crawlAmt (0..1): blends the whole standing/glide pose into the
     all-fours crawl pose (spine near-horizontal, head up facing forward,
     alternating arm/leg crawl cycle, hair hanging down).
   - Keeper.state: 'inactive','appear','patrol','investigate','search',
     'chase','crawl','vanish' selects pose flavour (glide / head-cock /
     unnatural head turns / reaching chase / backwards spine arch on appear).
   - Keeper.attackAnimT (>0 counts down over ~0.55s): lunge + two-arm swipe.
   - Keeper.stunT (>0): recoil + head shake + flicker. */

var FPBody = null;
var CHAR_CACHE = { geo: {}, tex: {}, mats: null, ghostMats: null };

/* ------------------------------------------------------------------ helpers */
function charClamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
function charLerp(a, b, t) { return a + (b - a) * t; }
function charDamp(cur, target, rate, dt) {
  return cur + (target - cur) * (1 - Math.exp(-rate * dt));
}
function charSmooth(t) { t = charClamp(t, 0, 1); return t * t * (3 - 2 * t); }
/* Deterministic pseudo-random for canvas grain, so screenshots are stable. */
function charSeedRand(seed) {
  var s = seed >>> 0;
  return function () {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}
/* Step hash for flicker/twitch noise: stable within each time step. */
function charHash(n) {
  var s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
}
function charGeo(key, make) {
  if (!CHAR_CACHE.geo[key]) CHAR_CACHE.geo[key] = make();
  return CHAR_CACHE.geo[key];
}
function charUnitBox() {
  return charGeo('box', function () { return new THREE.BoxGeometry(1, 1, 1); });
}
function charUnitSphere() {
  return charGeo('sphere', function () { return new THREE.SphereGeometry(1, 14, 10); });
}
function charLowSphere() {
  return charGeo('sphereLow', function () { return new THREE.SphereGeometry(1, 10, 8); });
}
function charUnitCyl() {
  return charGeo('cyl', function () { return new THREE.CylinderGeometry(0.5, 0.5, 1, 12); });
}
function charTaperCyl(rTop, rBottom, h, seg) {
  var key = 'tc' + rTop.toFixed(3) + '_' + rBottom.toFixed(3) + '_' + h.toFixed(3) + '_' + (seg || 10);
  return charGeo(key, function () {
    return new THREE.CylinderGeometry(rTop, rBottom, h, seg || 10);
  });
}
function charMesh(parent, geo, material, x, y, z, sx, sy, sz, rx, ry, rz, cast) {
  var m = new THREE.Mesh(geo, material);
  m.position.set(x || 0, y || 0, z || 0);
  m.scale.set(sx == null ? 1 : sx, sy == null ? 1 : sy, sz == null ? 1 : sz);
  m.rotation.set(rx || 0, ry || 0, rz || 0);
  m.castShadow = !!cast;
  m.receiveShadow = false;
  parent.add(m);
  return m;
}
function charBox(parent, material, w, h, d, x, y, z, rx, ry, rz, cast) {
  return charMesh(parent, charUnitBox(), material, x, y, z, w, h, d, rx, ry, rz, cast);
}
function charEll(parent, material, rx2, ry2, rz2, x, y, z, rx, ry, rz, cast) {
  return charMesh(parent, charUnitSphere(), material, x, y, z, rx2, ry2, rz2, rx, ry, rz, cast);
}
function charEllLow(parent, material, rx2, ry2, rz2, x, y, z, rx, ry, rz) {
  return charMesh(parent, charLowSphere(), material, x, y, z, rx2, ry2, rz2, rx, ry, rz, false);
}
/* Elliptical cylinder: rx/rz are radii, h is height, axis is local Y. */
function charCyl(parent, material, rx2, h, rz2, x, y, z, rx, ry, rz, cast) {
  return charMesh(parent, charUnitCyl(), material, x, y, z, rx2 * 2, h, rz2 * 2, rx, ry, rz, cast);
}
function charTorus(parent, material, radius, tube, x, y, z, rx, ry, rz, arc) {
  var key = 'tor' + radius.toFixed(3) + '_' + tube.toFixed(3) + '_' + (arc ? arc.toFixed(2) : 'full');
  var geo = charGeo(key, function () {
    return new THREE.TorusGeometry(radius, tube, 8, 18, arc || Math.PI * 2);
  });
  return charMesh(parent, geo, material, x, y, z, 1, 1, 1, rx, ry, rz, false);
}
function charGroup(parent, x, y, z) {
  var g = new THREE.Group();
  g.position.set(x || 0, y || 0, z || 0);
  if (parent) parent.add(g);
  return g;
}
/* Leaner limb for the ghost: one tapered segment + joint cap at the far end
   only (the near joint is covered by a shoulder/knee mass). Keeps mesh count
   down so ghost + FP body stay well under budget. */
function charSlimLimb(joint, length, rTop, rBottom, material, cast) {
  var seg = new THREE.Mesh(charTaperCyl(rTop, rBottom, length, 10), material);
  seg.position.y = -length / 2;
  seg.scale.z = 0.92;
  seg.castShadow = !!cast;
  joint.add(seg);
  charEllLow(joint, material, rBottom, rBottom * 0.92, rBottom * 0.92, 0, -length, 0);
  return seg;
}

/* Single tapered segment hanging toward -Y, no joint caps: for fingers and
   ghost limbs whose joints are covered by neighbouring masses. */
function charSeg(joint, length, rTop, rBottom, material, cast) {
  var seg = new THREE.Mesh(charTaperCyl(rTop, rBottom, length, 8), material);
  seg.position.y = -length / 2;
  seg.scale.z = 0.9;
  seg.castShadow = !!cast;
  joint.add(seg);
  return seg;
}

/* ------------------------------------------------------- textures/materials */
function charTex(name, w, h, draw) {
  if (CHAR_CACHE.tex[name]) return CHAR_CACHE.tex[name];
  var t = null;
  if (typeof makeTex === 'function') {
    t = makeTex(w, h, draw, 1, 1);
  } else {
    var c = document.createElement('canvas'); c.width = w; c.height = h;
    draw(c.getContext('2d'), w, h);
    t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.encoding = THREE.sRGBEncoding;
  }
  CHAR_CACHE.tex[name] = t;
  return t;
}
function charGrain(x, w, h, n, alpha, rnd) {
  for (var i = 0; i < n; i++) {
    x.fillStyle = 'rgba(' + (rnd() < 0.5 ? '0,0,0' : '255,246,230') + ',' + (rnd() * alpha).toFixed(3) + ')';
    x.fillRect(rnd() * w, rnd() * h, 1 + rnd() * 2, 1 + rnd() * 2);
  }
}
function charStd(map, color, rough, extra) {
  var opts = { map: map || null, color: color == null ? 0xffffff : color,
    roughness: rough == null ? 0.92 : rough, metalness: 0.02 };
  if (extra) for (var k in extra) opts[k] = extra[k];
  return new THREE.MeshStandardMaterial(opts);
}

/* Arif (FP body) materials. */
function charMats() {
  if (CHAR_CACHE.mats) return CHAR_CACHE.mats;
  var skinTex = charTex('skin', 128, 128, function (x, w, h) {
    var rnd = charSeedRand(101), g = x.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, '#c79f78'); g.addColorStop(0.55, '#b98f68'); g.addColorStop(1, '#a87c58');
    x.fillStyle = g; x.fillRect(0, 0, w, h);
    for (var i = 0; i < 40; i++) {
      x.fillStyle = 'rgba(' + (rnd() < 0.6 ? '122,84,52' : '214,178,140') + ',' + (0.04 + rnd() * 0.08) + ')';
      x.beginPath(); x.ellipse(rnd() * w, rnd() * h, 3 + rnd() * 11, 2 + rnd() * 7, rnd() * 3, 0, 7); x.fill();
    }
    charGrain(x, w, h, 700, 0.05, rnd);
  });
  /* Dark casual jacket: charcoal-navy woven fabric, panel seams, faint wear. */
  var jacketTex = charTex('arifJacket', 128, 128, function (x, w, h) {
    var rnd = charSeedRand(1111);
    x.fillStyle = '#262a30'; x.fillRect(0, 0, w, h);
    for (var i = 0; i < w; i += 3) {
      x.fillStyle = i % 6 ? 'rgba(200,214,232,0.05)' : 'rgba(0,0,0,0.20)';
      x.fillRect(i, 0, 1, h);
    }
    for (var j = 0; j < h; j += 4) { x.fillStyle = 'rgba(0,0,0,0.10)'; x.fillRect(0, j, w, 1); }
    x.fillStyle = 'rgba(0,0,0,0.35)';
    x.fillRect(30, 0, 2, h); x.fillRect(96, 0, 2, h); // panel seams
    x.fillStyle = 'rgba(210,220,235,0.10)';
    x.fillRect(32, 0, 1, h); x.fillRect(98, 0, 1, h); // stitch highlight
    for (var k = 0; k < 12; k++) { // rain-damp patches from the storm
      x.fillStyle = 'rgba(' + (rnd() < 0.5 ? '10,12,16' : '74,84,98') + ',' + (0.06 + rnd() * 0.09) + ')';
      x.beginPath(); x.ellipse(rnd() * w, rnd() * h, 6 + rnd() * 16, 9 + rnd() * 22, 0, 0, 7); x.fill();
    }
    charGrain(x, w, h, 800, 0.05, rnd);
  });
  /* Shirt under the jacket: warm grey with a faint woven stripe. */
  var shirtTex = charTex('arifShirt', 128, 128, function (x, w, h) {
    var rnd = charSeedRand(1212);
    x.fillStyle = '#8d8578'; x.fillRect(0, 0, w, h);
    for (var i = 0; i < w; i += 18) { x.fillStyle = 'rgba(84,76,64,0.30)'; x.fillRect(i, 0, 4, h); }
    for (var j = 0; j < h; j += 5) { x.fillStyle = 'rgba(255,250,238,0.05)'; x.fillRect(0, j, w, 1); }
    for (var k = 0; k < 10; k++) {
      x.fillStyle = 'rgba(70,62,50,' + (0.04 + rnd() * 0.07) + ')';
      x.beginPath(); x.ellipse(rnd() * w, rnd() * h, 5 + rnd() * 13, 7 + rnd() * 16, 0, 0, 7); x.fill();
    }
    charGrain(x, w, h, 650, 0.05, rnd);
  });
  /* Jeans: indigo denim, diagonal twill, faded thighs. */
  var jeansTex = charTex('arifJeans', 128, 128, function (x, w, h) {
    var rnd = charSeedRand(1313);
    x.fillStyle = '#2e3d55'; x.fillRect(0, 0, w, h);
    x.strokeStyle = 'rgba(150,175,210,0.16)'; x.lineWidth = 1;
    for (var i = -h; i < w; i += 4) {
      x.beginPath(); x.moveTo(i, 0); x.lineTo(i + h * 0.6, h); x.stroke();
    }
    x.strokeStyle = 'rgba(8,12,22,0.22)';
    for (var j = -h; j < w; j += 4) {
      x.beginPath(); x.moveTo(j + 2, 0); x.lineTo(j + 2 + h * 0.6, h); x.stroke();
    }
    for (var k = 0; k < 8; k++) { // fade / wear
      x.fillStyle = 'rgba(168,188,216,' + (0.05 + rnd() * 0.08) + ')';
      x.beginPath(); x.ellipse(rnd() * w, rnd() * h, 8 + rnd() * 18, 14 + rnd() * 26, 0, 0, 7); x.fill();
    }
    charGrain(x, w, h, 800, 0.05, rnd);
  });
  var leatherTex = charTex('leather', 128, 128, function (x, w, h) {
    var rnd = charSeedRand(707);
    x.fillStyle = '#5a4030'; x.fillRect(0, 0, w, h);
    for (var i = 0; i < 90; i++) {
      x.strokeStyle = 'rgba(' + (rnd() < 0.5 ? '30,20,12' : '150,112,76') + ',' + (0.12 + rnd() * 0.22) + ')';
      x.beginPath();
      var xx = rnd() * w, yy = rnd() * h;
      x.moveTo(xx, yy); x.lineTo(xx + rnd() * 26 - 13, yy + rnd() * 10 - 5); x.stroke();
    }
    charGrain(x, w, h, 700, 0.06, rnd);
  });
  var canvasTex = charTex('satchel', 128, 128, function (x, w, h) {
    var rnd = charSeedRand(808);
    x.fillStyle = '#6d5b3d'; x.fillRect(0, 0, w, h);
    for (var i = 0; i < w; i += 4) { x.fillStyle = 'rgba(0,0,0,0.10)'; x.fillRect(i, 0, 1, h); }
    for (var j = 0; j < h; j += 4) { x.fillStyle = 'rgba(255,240,210,0.06)'; x.fillRect(0, j, w, 1); }
    charGrain(x, w, h, 900, 0.07, rnd);
  });

  var M = {
    skinShadow: charStd(null, 0x9c7552, 0.78),
    playerSkin: charStd(skinTex, 0xd9b48f, 0.68),
    undershirt: charStd(null, 0xcfc4ae, 0.95),
    jacket: charStd(jacketTex, 0xffffff, 0.94),
    jacketDark: charStd(jacketTex, 0x8b939e, 0.96),
    jacketCuff: charStd(null, 0x1c1f24, 0.97),
    playerShirt: charStd(shirtTex, 0xffffff, 0.94),
    jeans: charStd(jeansTex, 0xffffff, 0.95),
    jeansDark: charStd(jeansTex, 0x93a3b8, 0.96),
    leather: charStd(leatherTex, 0xffffff, 0.82),
    shoe: charStd(null, 0x33373d, 0.80),
    shoeSole: charStd(null, 0xcac2b2, 0.90),
    satchel: charStd(canvasTex, 0xffffff, 0.97),
    strap: charStd(leatherTex, 0x8a6c50, 0.85),
    brass: charStd(null, 0xb08a3e, 0.34, { metalness: 0.72 }),
    ironDark: charStd(null, 0x24272a, 0.52, { metalness: 0.6 }),
    button: charStd(null, 0x2a2622, 0.5, { metalness: 0.25 }),
    zipper: charStd(null, 0x565d64, 0.38, { metalness: 0.75 }),
    flashBody: charStd(null, 0x2e3236, 0.42, { metalness: 0.62 }),
    flashGrip: charStd(null, 0x1d1f22, 0.72, { metalness: 0.2 }),
    lens: charStd(null, 0x9aa4a8, 0.18, {
      metalness: 0.1, emissive: 0xffe2ae, emissiveIntensity: 0.04 }),
    reflector: charStd(null, 0xd8dde0, 0.16, { metalness: 0.85 })
  };
  CHAR_CACHE.mats = M;
  return M;
}

/* Ghost materials: a SEPARATE set (never shared with the FP body) so appearT
   can fade every one of them. All are transparent-capable with a slight cold
   emissive so she reads in darkness; base opacity is remembered per material
   in rig.fadeMats at install time. */
function charGhostMats() {
  if (CHAR_CACHE.ghostMats) return CHAR_CACHE.ghostMats;
  var paleTex = charTex('ghostSkin', 128, 128, function (x, w, h) {
    var rnd = charSeedRand(2121), g = x.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, '#ddd6ca'); g.addColorStop(0.55, '#cfc7b8'); g.addColorStop(1, '#bdb2a0');
    x.fillStyle = g; x.fillRect(0, 0, w, h);
    for (var i = 0; i < 52; i++) { // grey-blue corpse mottling
      x.fillStyle = 'rgba(' + (rnd() < 0.55 ? '116,124,128' : '232,226,214') + ',' + (0.05 + rnd() * 0.11) + ')';
      x.beginPath(); x.ellipse(rnd() * w, rnd() * h, 3 + rnd() * 12, 2 + rnd() * 8, rnd() * 3, 0, 7); x.fill();
    }
    x.strokeStyle = 'rgba(96,104,118,0.30)'; x.lineWidth = 1;
    for (var j = 0; j < 16; j++) { // faint veins
      var xx = rnd() * w, yy = rnd() * h;
      x.beginPath(); x.moveTo(xx, yy);
      x.bezierCurveTo(xx + rnd() * 16 - 8, yy + 12, xx + rnd() * 20 - 10, yy + 26, xx + rnd() * 14 - 7, yy + 40);
      x.stroke();
    }
    charGrain(x, w, h, 600, 0.04, rnd);
  });
  /* Old white dress: yellowed cloth, grime streaks, heavy staining toward the
     hem (canvas bottom = skirt hem via UVs), dark damp patches. */
  var dressTex = charTex('ghostDress', 256, 256, function (x, w, h) {
    var rnd = charSeedRand(2222), g = x.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, '#d9d2c0'); g.addColorStop(0.5, '#c9c0aa'); g.addColorStop(1, '#a3967c');
    x.fillStyle = g; x.fillRect(0, 0, w, h);
    for (var i = 0; i < w; i += 3) { // weave
      x.fillStyle = i % 6 ? 'rgba(255,252,240,0.05)' : 'rgba(60,52,38,0.10)';
      x.fillRect(i, 0, 1, h);
    }
    for (var s = 0; s < 34; s++) { // vertical grime / water streaks
      var sx = rnd() * w;
      x.fillStyle = 'rgba(' + (rnd() < 0.6 ? '88,76,56' : '52,48,40') + ',' + (0.05 + rnd() * 0.13) + ')';
      x.fillRect(sx, rnd() * h * 0.4, 2 + rnd() * 6, h * (0.35 + rnd() * 0.65));
    }
    for (var k = 0; k < 46; k++) { // stains, denser and darker near the hem
      var yy = h * (0.35 + rnd() * 0.65);
      x.fillStyle = 'rgba(' + (rnd() < 0.5 ? '92,70,44' : '58,50,40') + ',' + (0.07 + rnd() * 0.16) + ')';
      x.beginPath(); x.ellipse(rnd() * w, yy, 5 + rnd() * 22, 7 + rnd() * 26, rnd() * 0.6, 0, 7); x.fill();
    }
    for (var p = 0; p < 10; p++) { // dark damp / mildew patches low on the skirt
      x.fillStyle = 'rgba(40,42,36,' + (0.10 + rnd() * 0.14) + ')';
      x.beginPath(); x.ellipse(rnd() * w, h * (0.72 + rnd() * 0.28), 8 + rnd() * 20, 6 + rnd() * 14, 0, 0, 7); x.fill();
    }
    x.fillStyle = 'rgba(70,60,44,0.55)'; // filthy hem band
    x.fillRect(0, h - 10, w, 10);
    charGrain(x, w, h, 1400, 0.06, rnd);
  });
  var hairTex = charTex('ghostHair', 128, 128, function (x, w, h) {
    var rnd = charSeedRand(2323);
    x.fillStyle = '#0c0b0d'; x.fillRect(0, 0, w, h);
    for (var i = 0; i < 340; i++) {
      var xx = rnd() * w;
      x.strokeStyle = 'rgba(' + (rnd() < 0.72 ? '38,36,44' : '96,100,116') + ',' + (0.25 + rnd() * 0.5) + ')';
      x.lineWidth = rnd() < 0.15 ? 2 : 1;
      x.beginPath(); x.moveTo(xx, -4);
      x.bezierCurveTo(xx + rnd() * 7 - 3.5, h * 0.35, xx + rnd() * 9 - 4.5, h * 0.7, xx + rnd() * 11 - 5.5, h + 4);
      x.stroke();
    }
  });
  function ghostStd(map, color, rough, extra) {
    var opts = { transparent: true, opacity: 1, depthWrite: true,
      emissive: 0x232a30, emissiveIntensity: 0.55 };
    if (extra) for (var k in extra) opts[k] = extra[k];
    return charStd(map, color, rough, opts);
  }
  var M = {
    skin: ghostStd(paleTex, 0xffffff, 0.66),
    skinPlain: ghostStd(null, 0xd3cab9, 0.66),
    skinShadow: ghostStd(null, 0xa89c88, 0.74),
    hollow: ghostStd(null, 0x6e6455, 0.85, { emissive: 0x14161a, emissiveIntensity: 0.4 }),
    lip: ghostStd(null, 0x5e4a4c, 0.62, { emissive: 0x1a1216, emissiveIntensity: 0.4 }),
    mouthDark: ghostStd(null, 0x120d0e, 0.92, { emissive: 0x000000, emissiveIntensity: 0 }),
    socket: ghostStd(null, 0x17141a, 0.9, { emissive: 0x05060a, emissiveIntensity: 0.5 }),
    eyeBlack: ghostStd(null, 0x060608, 0.22, { emissive: 0x0a0c14, emissiveIntensity: 0.7 }),
    irisPale: new THREE.MeshBasicMaterial({ color: 0xb9c4cc, transparent: true, opacity: 1 }),
    nail: ghostStd(null, 0x8d8474, 0.55),
    hair: ghostStd(hairTex, 0xffffff, 0.96, {
      side: THREE.DoubleSide, emissive: 0x11141c, emissiveIntensity: 0.6 }),
    hairMass: ghostStd(hairTex, 0xb8bcc4, 0.97, { emissive: 0x11141c, emissiveIntensity: 0.55 }),
    dress: ghostStd(dressTex, 0xffffff, 0.96, {
      side: THREE.DoubleSide, emissive: 0x2c2f2c, emissiveIntensity: 0.62 }),
    dressDark: ghostStd(dressTex, 0xa8a294, 0.97, {
      side: THREE.DoubleSide, emissive: 0x22251f, emissiveIntensity: 0.55 })
  };
  CHAR_CACHE.ghostMats = M;
  return M;
}

/* ------------------------------------------------------------------- hands */
/* Hand hanging from a wrist group: palm extends toward -Y, palm side is +Z,
   fingers curl toward +Z. thumbSign is the local X side the thumb sits on.
   Used for Arif's FP hands (detailed, v2 quality). */
function charHand(wrist, M, skinMat, thumbSign, scale) {
  var s = scale || 1;
  var hand = charGroup(wrist, 0, 0, 0);
  hand.scale.set(s, s, s);
  // wrist stub + palm (rounded, slightly cupped)
  charEll(hand, skinMat, 0.046, 0.062, 0.026, 0, -0.072, 0.002);
  charEllLow(hand, skinMat, 0.040, 0.046, 0.022, 0, -0.104, 0.006); // finger mound
  charEllLow(hand, M.skinShadow, 0.026, 0.040, 0.020, thumbSign * 0.034, -0.062, 0.008); // thenar pad
  var fingers = [];
  var xs = [-0.033, -0.011, 0.011, 0.033];
  var lens = [0.052, 0.060, 0.056, 0.044]; // index..pinky total reach
  for (var i = 0; i < 4; i++) {
    var base = charGroup(hand, xs[i], -0.122, 0.006);
    var l1 = lens[i] * 0.55, l2 = lens[i] * 0.45;
    var r = i === 3 ? 0.0095 : 0.011;
    charSlimLimb(base, l1, r, r * 0.88, skinMat, false);
    var mid = charGroup(base, 0, -l1, 0);
    charSeg(mid, l2, r * 0.88, r * 0.66, skinMat, false);
    // fingernail on the back (-Z) of the fingertip
    charEllLow(mid, M.undershirt, r * 0.62, l2 * 0.34, 0.0035, 0, -l2 * 0.72, -r * 0.82);
    fingers.push({ base: base, mid: mid });
  }
  // thumb: two segments angled out from the palm side
  var thumbBase = charGroup(hand, thumbSign * 0.042, -0.052, 0.010);
  thumbBase.rotation.z = thumbSign * 0.72;
  thumbBase.rotation.x = -0.28;
  charSlimLimb(thumbBase, 0.040, 0.0135, 0.0115, skinMat, false);
  var thumbMid = charGroup(thumbBase, 0, -0.040, 0);
  charSeg(thumbMid, 0.034, 0.0115, 0.009, skinMat, false);
  return { group: hand, fingers: fingers, thumbBase: thumbBase, thumbMid: thumbMid,
    thumbSign: thumbSign };
}
function charCurlHand(hand, curl, spread) {
  if (!hand) return;
  var c = charClamp(curl, 0, 1);
  for (var i = 0; i < hand.fingers.length; i++) {
    var f = hand.fingers[i];
    f.base.rotation.x = -c * 1.25 - 0.06;
    f.base.rotation.z = (i - 1.5) * 0.07 * (spread || 0) * (1 - c);
    f.mid.rotation.x = -c * 1.05 - 0.05;
  }
  hand.thumbBase.rotation.x = -0.28 - c * 0.55;
  hand.thumbMid.rotation.x = -0.15 - c * 0.7;
}
/* The ghost's hand: elongated palm, unnaturally long thin fingers with dark
   nails. Same {fingers, thumbBase, thumbMid} shape so charCurlHand works;
   curl amounts fed to it are kept small (claw, never a fist). */
function charGhostHand(wrist, M, thumbSign) {
  var hand = charGroup(wrist, 0, 0, 0);
  charEllLow(hand, M.skin, 0.026, 0.038, 0.020, 0, -0.020, 0);          // wrist
  charEll(hand, M.skin, 0.036, 0.066, 0.020, 0, -0.082, 0.002);         // long palm
  var fingers = [];
  var xs = [-0.027, -0.009, 0.009, 0.027];
  var lens = [0.105, 0.118, 0.110, 0.088]; // far too long
  for (var i = 0; i < 4; i++) {
    var base = charGroup(hand, xs[i], -0.140, 0.004);
    var l1 = lens[i] * 0.52, l2 = lens[i] * 0.48;
    var r = i === 3 ? 0.0072 : 0.0084;
    charSeg(base, l1, r, r * 0.82, M.skin, false);
    var mid = charGroup(base, 0, -l1, 0);
    charSeg(mid, l2, r * 0.82, r * 0.45, M.skin, false);
    charEllLow(mid, M.nail, r * 0.55, l2 * 0.30, 0.003, 0, -l2 * 0.80, -r * 0.70);
    fingers.push({ base: base, mid: mid });
  }
  var thumbBase = charGroup(hand, thumbSign * 0.034, -0.062, 0.008);
  thumbBase.rotation.z = thumbSign * 0.66;
  thumbBase.rotation.x = -0.24;
  charSeg(thumbBase, 0.052, 0.0105, 0.0088, M.skin, false);
  var thumbMid = charGroup(thumbBase, 0, -0.052, 0);
  charSeg(thumbMid, 0.046, 0.0088, 0.0058, M.skin, false);
  return { group: hand, fingers: fingers, thumbBase: thumbBase, thumbMid: thumbMid,
    thumbSign: thumbSign };
}

/* ------------------------------------------------------------ ghost pieces */
/* Hair strand ribbon: unit width/height, origin at the scalp end, hanging
   toward -Y, tapering to a point, with a slight backward bow. Scaled per
   strand (x = width, y = length). DoubleSide hair material. */
function charStrandGeo() {
  return charGeo('hairStrand', function () {
    var rows = 6, pos = [], uv = [], idx = [];
    for (var r = 0; r <= rows; r++) {
      var f = r / rows;
      var halfW = 0.5 * (1 - f * 0.88) * (1 - f * f * 0.25);
      var y = -f, z = -f * f * 0.16;
      pos.push(-halfW, y, z, halfW, y, z);
      uv.push(0, 1 - f, 1, 1 - f);
      if (r < rows) {
        var a = r * 2;
        idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
    }
    var g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    g.computeVertexNormals();
    return g;
  });
}
/* Dress skirt: flared cone from waist (y=0) to a jagged torn hem (y=-1,
   scaled per use). Hem height varies per segment with a few deep tears;
   radius wobbles so the silhouette is cloth, not a lampshade. UV v runs
   1 at the waist to 0 at the hem so dress stains land at the bottom. */
function charSkirtGeo() {
  return charGeo('ghostSkirt', function () {
    var segs = 30, rings = 5, pos = [], uv = [], idx = [], rnd = charSeedRand(4242);
    var hemDrop = [], wob = [];
    for (var s = 0; s <= segs; s++) {
      var a = (s % segs) / segs * Math.PI * 2;
      // jagged hem: base unevenness + two deep tears (front-left, back-right)
      var tear = Math.max(0, Math.sin(a * 1.0 + 2.2)) > 0.93 ? 0.16 : 0;
      tear += Math.max(0, Math.sin(a * 1.0 - 1.1)) > 0.95 ? 0.20 : 0;
      hemDrop.push(0.90 + rnd() * 0.10 - tear);
      wob.push(1 + Math.sin(a * 7) * 0.035 + Math.sin(a * 13 + 1.3) * 0.022);
    }
    for (var r = 0; r <= rings; r++) {
      var f = r / rings;                       // 0 waist -> 1 hem
      var rad = charLerp(0.155, 0.335, Math.pow(f, 0.82));
      for (var s2 = 0; s2 <= segs; s2++) {
        var a2 = s2 / segs * Math.PI * 2;
        var rr = rad * charLerp(1, wob[s2], f);
        var y = -f * (r === rings ? hemDrop[s2] : charLerp(1, hemDrop[s2], f * f));
        pos.push(Math.cos(a2) * rr, y, Math.sin(a2) * rr * 0.86);
        uv.push(s2 / segs * 2, 1 - f);
      }
    }
    for (var r2 = 0; r2 < rings; r2++) {
      for (var s3 = 0; s3 < segs; s3++) {
        var a3 = r2 * (segs + 1) + s3, b3 = a3 + segs + 1;
        idx.push(a3, b3, a3 + 1, a3 + 1, b3, b3 + 1);
      }
    }
    var g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    g.computeVertexNormals();
    return g;
  });
}

/* Gaunt female face toward local +Z; hair is added by the caller so strand
   pivots can be collected for sway. Head pivot at the neck top: crown ~+0.34,
   chin ~-0.02 in head space. */
function charGhostHead(head, M) {
  var face = {};
  charEll(head, M.skin, 0.108, 0.152, 0.120, 0, 0.175, -0.006, 0, 0, 0, true); // skull
  charEll(head, M.skin, 0.096, 0.092, 0.100, 0, 0.238, 0.012);                 // forehead
  var jaw = charGroup(head, 0, 0.108, 0.006);
  charEll(jaw, M.skin, 0.080, 0.092, 0.090, 0, -0.040, 0.010);
  charEllLow(jaw, M.skin, 0.042, 0.044, 0.052, 0, -0.104, 0.032);              // pointed chin
  face.jaw = jaw;
  [-1, 1].forEach(function (sd) {
    charEll(head, M.skin, 0.042, 0.036, 0.036, sd * 0.068, 0.128, 0.078);      // cheekbone
    charEllLow(head, M.hollow, 0.036, 0.052, 0.028, sd * 0.072, 0.072, 0.064); // sunken cheek
    // dark disturbing eye: bruised socket, black eyeball, pinpoint pale iris
    charEllLow(head, M.socket, 0.034, 0.030, 0.020, sd * 0.046, 0.212, 0.098);
    var eye = charGroup(head, sd * 0.046, 0.210, 0.108);
    charEllLow(eye, M.eyeBlack, 0.021, 0.020, 0.013, 0, 0, 0);
    var gaze = charGroup(eye, 0, 0, 0.009);
    charEllLow(gaze, M.irisPale, 0.0058, 0.0058, 0.004, 0, 0.001, 0.004);
    charEllLow(head, M.hollow, 0.030, 0.009, 0.012, sd * 0.048, 0.182, 0.102); // under-eye shadow
    if (sd < 0) { face.eyeR = eye; face.gazeR = gaze; }
    else { face.eyeL = eye; face.gazeL = gaze; }
  });
  // thin nose: bridge, tip, nostril shadow
  charBox(head, M.skin, 0.026, 0.092, 0.024, 0, 0.198, 0.112, 0.28, 0, 0);
  charEll(head, M.skin, 0.020, 0.024, 0.028, 0, 0.144, 0.128);
  [-1, 1].forEach(function (sd) {
    charEllLow(head, M.mouthDark, 0.006, 0.005, 0.005, sd * 0.011, 0.122, 0.130);
  });
  // mouth: dark, slightly open, bloodless lips - she never quite closes it
  var mouth = charGroup(head, 0, 0.080, 0.104);
  charEllLow(mouth, M.mouthDark, 0.024, 0.016, 0.010, 0, -0.002, 0.004);
  charEllLow(mouth, M.lip, 0.028, 0.007, 0.011, 0, 0.014, 0.002);
  charEllLow(mouth, M.lip, 0.024, 0.009, 0.012, 0, -0.018, 0.003);
  face.mouth = mouth;
  return face;
}

/* ============================================================= GHOST MODEL */
function installKeeperModel() {
  var M = charGhostMats();
  if (Keeper.group && Keeper.group.parent) Keeper.group.parent.remove(Keeper.group);

  var group = new THREE.Group();
  var rig = charGroup(group, 0, 0, 0); // hover bob / lunge offsets live here
  rig.scale.set(0.97, 0.97, 0.97); // crown lands ~1.68m
  rig.anim = { phase: 0, crawlPhase: 0, move: 0, chase: 0, search: 0, stun: 0,
    attack: 0, arch: 0, crawl: 0, lookYaw: 0, lookRoll: 0, appearShown: -1 };

  /* ---- hips / pelvis (under the dress) ---- */
  var hips = charGroup(rig, 0, 0.90, 0);
  charEll(hips, M.dressDark, 0.150, 0.110, 0.118, 0, 0.010, 0, 0, 0, 0, true);

  /* ---- dress skirt: torn jagged hem, own pivot so it can sway/drape ---- */
  var skirtPivot = charGroup(hips, 0, 0.075, 0);
  var skirt = charMesh(skirtPivot, charSkirtGeo(), M.dress,
    0, 0, 0, 1, 0.82, 1, 0, 0, 0, true); // hem reaches ~y 0.15-0.23 at rest
  // a few hanging torn strips below the hem line, swaying on their own pivots
  var hemStrips = [];
  [[0.16, 0.20, 0.20], [-0.20, 0.13, 0.26], [0.02, 0.27, 0.17],
   [-0.10, -0.24, 0.24], [0.24, -0.14, 0.20]].forEach(function (cfg, i) {
    var pivot = charGroup(skirtPivot, cfg[0], -0.68, cfg[1]);
    charMesh(pivot, charStrandGeo(), M.dressDark, 0, 0, 0, 0.075, cfg[2], 1, 0, i * 1.1, 0, false);
    pivot.userData.phase = i * 1.37;
    hemStrips.push(pivot);
  });

  /* ---- torso: dress bodice, waist sash, neckline ---- */
  var torso = charGroup(hips, 0, 0.05, 0); // waist pivot, abs y ~0.95
  var abdomen = charMesh(torso, charTaperCyl(0.148, 0.160, 0.24, 14), M.dress,
    0, 0.10, 0, 1, 1, 0.76, 0, 0, 0, true);
  var chest = charMesh(torso, charTaperCyl(0.168, 0.146, 0.26, 14), M.dress,
    0, 0.29, 0, 1, 1, 0.74, 0, 0, 0, true);
  charEll(torso, M.dress, 0.172, 0.082, 0.118, 0, 0.400, 0, 0, 0, 0, true); // shoulder line
  charCyl(torso, M.dressDark, 0.162, 0.052, 0.124, 0, 0.015, 0, 0, 0, 0, true); // waist sash
  charTorus(torso, M.dressDark, 0.082, 0.014, 0, 0.425, 0.018, Math.PI / 2 - 0.35, 0, 0); // neckline trim
  charEllLow(torso, M.skin, 0.070, 0.055, 0.045, 0, 0.415, 0.038);          // pale upper chest in the neckline

  /* ---- neck + head + hair ---- */
  var neck = charGroup(torso, 0, 0.425, 0.004); // abs y ~1.38
  charCyl(neck, M.skin, 0.040, 0.12, 0.038, 0, 0.020, 0);
  charEllLow(neck, M.skinShadow, 0.058, 0.036, 0.050, 0, -0.028, 0.006); // throat hollow
  var head = charGroup(neck, 0, 0.055, 0.006); // pivot abs y ~1.43
  head.scale.set(0.86, 0.86, 0.86);            // crown lands ~1.70m overall
  var face = charGhostHead(head, M);

  // hair cap + back mass, then the strand curtain over the face
  var capGeo = charGeo('ghostHairCap', function () {
    return new THREE.SphereGeometry(1, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.66);
  });
  charMesh(head, capGeo, M.hairMass, 0, 0.190, -0.018, 0.122, 0.132, 0.122, -0.42, 0, 0, true);
  charEll(head, M.hairMass, 0.112, 0.170, 0.066, 0, 0.085, -0.092, 0.10, 0, 0, true); // back hair mass
  var hairStrands = [];
  function strand(x, y, z, w, len, baseRx, baseRz) {
    var pivot = charGroup(head, x, y, z);
    charMesh(pivot, charStrandGeo(), M.hair, 0, 0, 0, w, len, 1, 0, 0, 0, false);
    pivot.rotation.x = baseRx; pivot.rotation.z = baseRz;
    hairStrands.push({ pivot: pivot, baseRx: baseRx, baseRz: baseRz, len: len,
      phase: hairStrands.length * 0.83 });
    return pivot;
  }
  /* Front curtain: strands fall in front of the face, clustered at the sides
     with a few thin ones over the centre - eyes glint through the gaps. */
  [[-0.098, 0.055, 0.52], [-0.078, 0.045, 0.60], [-0.056, 0.036, 0.47],
   [-0.034, 0.026, 0.55], [-0.012, 0.020, 0.42], [0.014, 0.022, 0.50],
   [0.038, 0.030, 0.58], [0.060, 0.038, 0.45], [0.082, 0.048, 0.62],
   [0.100, 0.058, 0.50]].forEach(function (cfg) {
    strand(cfg[0], 0.295, 0.098 - Math.abs(cfg[0]) * 0.35, cfg[1], cfg[2],
      0.10, -cfg[0] * 1.1);
  });
  // side falls past the shoulders
  [-1, 1].forEach(function (sd) {
    strand(sd * 0.118, 0.262, 0.030, 0.062, 0.72, 0.04, sd * -0.10);
    strand(sd * 0.122, 0.240, -0.038, 0.058, 0.80, 0.02, sd * -0.13);
  });
  // back falls to the waist
  [[-0.085, 0.86], [-0.045, 0.94], [0, 0.90], [0.045, 0.96], [0.085, 0.84]].forEach(function (cfg) {
    strand(cfg[0], 0.268, -0.098, 0.066, cfg[1], -0.06, -cfg[0] * 0.8);
  });

  /* ---- arms: torn short dress sleeves, thin pale arms, long fingers ---- */
  function ghostArm(side) { // side: +1 anatomical left (+X), -1 right (-X)
    var shoulder = charGroup(torso, side * 0.178, 0.385, 0.004);
    charEll(shoulder, M.dress, 0.066, 0.072, 0.066, side * 0.008, 0.010, 0, 0, 0, 0, true);
    // torn sleeve cap over the upper arm
    charMesh(shoulder, charTaperCyl(0.058, 0.074, 0.13, 10), M.dress,
      0, -0.055, 0, 1, 1, 0.92, 0, 0, side * 0.05, true);
    charSeg(shoulder, 0.300, 0.042, 0.034, M.skin, true); // upper arm
    var elbow = charGroup(shoulder, 0, -0.300, 0);
    charEllLow(elbow, M.skin, 0.034, 0.034, 0.032, 0, 0, -0.004);
    charSeg(elbow, 0.275, 0.032, 0.024, M.skin, true);    // forearm
    var wrist = charGroup(elbow, 0, -0.285, 0);
    var hand = charGhostHand(wrist, M, side > 0 ? -1 : 1);
    return { shoulder: shoulder, elbow: elbow, wrist: wrist, hand: hand, side: side };
  }
  var armL = ghostArm(1);
  var armR = ghostArm(-1);
  charCurlHand(armL.hand, 0.18, 0.5);
  charCurlHand(armR.hand, 0.18, 0.5);

  /* ---- legs + bare feet (mostly under the skirt; they show in the crawl) ---- */
  function ghostLeg(side) {
    var hip = charGroup(hips, side * 0.088, -0.040, 0);
    charSeg(hip, 0.390, 0.064, 0.048, M.skin, false); // thigh
    var knee = charGroup(hip, 0, -0.390, 0);
    charEllLow(knee, M.skin, 0.046, 0.046, 0.046, 0, 0, 0.012);
    charSeg(knee, 0.375, 0.044, 0.030, M.skin, false); // shin
    var ankle = charGroup(knee, 0, -0.385, 0); // abs y ~0.085 at rest
    charEll(ankle, M.skin, 0.038, 0.030, 0.085, 0, -0.052, 0.045); // foot toward +Z
    charEllLow(ankle, M.skinShadow, 0.034, 0.026, 0.038, 0, -0.058, -0.028); // heel
    var toeLens = [0.034, 0.030, 0.027, 0.023, 0.018];
    for (var i = 0; i < 5; i++) { // toes, big toe toward the midline
      var tx = (side > 0 ? -1 : 1) * (0.026 - i * 0.0135);
      charEllLow(ankle, M.skin, 0.0095 - i * 0.0009, 0.0085, toeLens[i] * 0.55,
        tx, -0.068, 0.118 + toeLens[i] * 0.32);
    }
    return { hip: hip, knee: knee, ankle: ankle, side: side };
  }
  var legL = ghostLeg(1);
  var legR = ghostLeg(-1);

  /* ---- one dim cold light so she carries a faint presence in the dark ---- */
  var ghostLight = new THREE.PointLight(0xbfd2e4, 0, 7, 1.8);
  ghostLight.position.set(0, 1.22, 0.30);
  rig.add(ghostLight);

  /* ---- rig bookkeeping ---- */
  rig.hips = hips; rig.torso = torso; rig.neck = neck; rig.head = head; rig.face = face;
  rig.chest = chest; rig.abdomen = abdomen;
  rig.skirtPivot = skirtPivot; rig.skirt = skirt; rig.hemStrips = hemStrips;
  rig.hairStrands = hairStrands;
  rig.shoulderL = armL.shoulder; rig.elbowL = armL.elbow; rig.wristL = armL.wrist; rig.handL = armL.hand;
  rig.shoulderR = armR.shoulder; rig.elbowR = armR.elbow; rig.wristR = armR.wrist; rig.handR = armR.hand;
  rig.hipL = legL.hip; rig.kneeL = legL.knee; rig.ankleL = legL.ankle;
  rig.hipR = legR.hip; rig.kneeR = legR.knee; rig.ankleR = legR.ankle;
  rig.ghostLight = ghostLight;
  // every ghost material + its solid-state opacity, for appearT fading
  rig.fadeMats = [];
  for (var mk in M) rig.fadeMats.push({ mat: M[mk], base: M[mk].opacity });
  rig.shadowMeshes = [];
  group.traverse(function (o) { if (o.isMesh && o.castShadow) rig.shadowMeshes.push(o); });

  group.position.copy(Keeper.pos);
  group.rotation.y = Keeper.yaw || 0;
  group.visible = false;
  scene.add(group);

  Keeper.group = group;
  Keeper.rig = rig;
  Keeper.ghostLight = ghostLight;
  Keeper.armL = armL.shoulder;
  Keeper.armR = armR.shoulder;
  if (Keeper.attackAnimT == null) Keeper.attackAnimT = 0;
  if (Keeper.appearT == null) Keeper.appearT = 0;
  if (Keeper.crawlAmt == null) Keeper.crawlAmt = 0;
  animateKeeperModel(0.016, 0); // settle into the idle pose before first show
  group.visible = false;
  return group;
}

/* ========================================================== GHOST ANIMATION */
function animateKeeperModel(dt, speed) {
  var rig = Keeper.rig;
  if (!rig || !Keeper.group) return;
  dt = charClamp(dt == null ? 0.016 : dt, 0, 0.1);
  var state = Keeper.state || 'inactive';
  if (speed == null || isNaN(speed)) {
    speed = state === 'chase' ? 3.4 : (state === 'investigate' ? 2.2 :
      (state === 'patrol' || state === 'search' ? 1.5 :
        (state === 'crawl' ? 1.8 : 0)));
  }
  speed = Math.max(0, speed);
  var t = (typeof G !== 'undefined' && G.time != null) ? G.time : 0;
  var A = rig.anim;

  if (Keeper.attackAnimT > 0) Keeper.attackAnimT = Math.max(0, Keeper.attackAnimT - dt);
  var attackP = Keeper.attackAnimT > 0 ? 1 - charClamp(Keeper.attackAnimT / 0.55, 0, 1) : 1;
  // wind-up, strike, hold, retract
  var attackTarget = 0;
  if (Keeper.attackAnimT > 0) {
    if (attackP < 0.22) attackTarget = -0.35 * charSmooth(attackP / 0.22);
    else if (attackP < 0.48) attackTarget = charLerp(-0.35, 1, charSmooth((attackP - 0.22) / 0.26));
    else if (attackP < 0.72) attackTarget = 1;
    else attackTarget = 1 - charSmooth((attackP - 0.72) / 0.28);
  }

  var chaseTarget = state === 'chase' ? 1 : 0;
  var searchTarget = (state === 'search' || state === 'investigate') ? 1 : 0;
  var stunTarget = Keeper.stunT > 0 ? 1 : 0;
  var archTarget = state === 'appear' ? 1 : 0;
  var crawlTarget = charClamp(Keeper.crawlAmt == null ? 0 : Keeper.crawlAmt, 0, 1);
  var moveTarget = charClamp(speed / 1.9, 0, 1);
  A.move = charDamp(A.move, moveTarget, 5.0, dt);
  A.chase = charDamp(A.chase, chaseTarget, 4.5, dt);
  A.search = charDamp(A.search, searchTarget, 4.0, dt);
  A.stun = charDamp(A.stun, stunTarget, stunTarget ? 11 : 3.2, dt);
  A.arch = charDamp(A.arch, archTarget, archTarget ? 3.4 : 2.4, dt);
  A.crawl = charDamp(A.crawl, crawlTarget, 6.5, dt);
  if (Math.abs(A.crawl - crawlTarget) < 0.002) A.crawl = crawlTarget;
  A.attack = charDamp(A.attack, attackTarget, 16, dt);

  // glide phase from distance travelled (dress/hair sway, barely-there feet)
  var cycleLen = charLerp(1.35, 2.0, A.chase);
  if (speed > 0.02) A.phase += dt * speed * (Math.PI * 2 / cycleLen);
  else A.phase = charDamp(A.phase, Math.round(A.phase / Math.PI) * Math.PI, 3.0, dt);
  // crawl cycle also distance-driven, shorter stride
  if (speed > 0.02 && A.crawl > 0.03) A.crawlPhase += dt * speed * (Math.PI * 2 / 1.05);
  var ph = A.phase, sinP = Math.sin(ph), cosP = Math.cos(ph);
  var cp = A.crawlPhase, sinC = Math.sin(cp), cosC = Math.cos(cp);
  var move = A.move, chase = A.chase, search = A.search, stun = A.stun;
  var atk = A.attack, atkFwd = Math.max(0, atk), arch = A.arch, crawl = A.crawl;
  // she barely breathes: a slow, wrong swell, faster when hunting
  var breath = Math.sin(t * 0.9) * (1 - move * 0.5) + Math.sin(t * 2.6) * chase * 0.4;

  /* Occasional twitch / head-snap: a brief deterministic jerk every few
     seconds, more frequent in a chase. Never smooth, never rhythmic. */
  var twitchPeriod = chase > 0.5 ? 1.7 : 3.4;
  var twSlot = Math.floor(t / twitchPeriod);
  var twFrac = t / twitchPeriod - twSlot;
  var twitch = 0, twitchYaw = 0, twitchRoll = 0;
  if (twFrac < 0.045 && charHash(twSlot * 3.7) > 0.30) {
    twitch = Math.sin(Math.PI * twFrac / 0.045);
    twitchYaw = (charHash(twSlot * 7.1) - 0.5) * 1.15 * twitch;
    twitchRoll = (charHash(twSlot * 11.3) - 0.5) * 0.85 * twitch;
  }

  /* ---- root / hips / torso: hover-glide, not footsteps ---- */
  var hover = 0.022 + Math.sin(t * 1.35) * 0.012 + Math.sin(ph * 2) * 0.010 * move;
  rig.position.y = hover * (1 - crawl) - atkFwd * 0.012 - stun * 0.020;
  rig.position.z = atk * 0.22 - stun * 0.15; // lunge / recoil, local only
  rig.rotation.z = sinP * 0.022 * move + Math.sin(t * 0.6) * 0.010 * (1 - move);
  rig.rotation.y = sinP * 0.030 * move;

  var hipsY = 0.90 + breath * 0.003 - move * 0.004 - chase * 0.010 - stun * 0.030;
  rig.hips.position.y = charLerp(hipsY, 0.43, crawl);
  rig.hips.position.z = crawl * -0.06;
  rig.hips.rotation.y = sinP * 0.050 * move * (1 - crawl) + sinC * 0.10 * crawl;
  rig.hips.rotation.z = -sinP * 0.028 * move * (1 - crawl) + sinC * 0.07 * crawl;
  rig.hips.rotation.x = charLerp(0.02 + chase * 0.06 + stun * 0.10, 1.12, crawl);

  /* Spine: near-still upright glide; backwards arch while materialising;
     near-horizontal in the crawl. +x pitches the chest toward +Z. */
  var lean = 0.045 + breath * 0.010 + move * 0.035 + chase * 0.16 + atk * 0.26
    - stun * 0.20 - arch * 0.42;
  rig.torso.rotation.x = charLerp(lean, 0.30, crawl);
  rig.torso.rotation.y = (-sinP * 0.045 * move + search * Math.sin(t * 0.5) * 0.07
    - atkFwd * 0.14) * (1 - crawl) + sinC * 0.08 * crawl;
  rig.torso.rotation.z = (sinP * 0.020 * move + stun * 0.06 + arch * 0.08) * (1 - crawl)
    + sinC * 0.05 * crawl;
  var chestScale = 1 + breath * 0.013;
  rig.chest.scale.x = chestScale; rig.chest.scale.z = 0.74 * (1 + breath * 0.018);
  rig.abdomen.scale.x = 1 + breath * 0.007;

  /* ---- head: unnatural stillness, cocked tilt, too-far search turns ---- */
  var lookTarget = 0, rollTarget = 0.16 + Math.sin(t * 0.23) * 0.07; // resting tilt
  var lookPitch = 0.10 - chase * 0.06 + stun * 0.42 + atkFwd * 0.16 - arch * 0.62;
  if (state === 'search') {
    // slow sweep, pauses at extremes that are too far for a living neck
    lookTarget = Math.tanh(2.0 * Math.sin(t * 0.52)) * 1.12;
    rollTarget = 0.30 + Math.sin(t * 0.52 + 0.9) * 0.22;
    lookPitch += Math.sin(t * 0.38 + 1.2) * 0.12;
  } else if (state === 'investigate') {
    // head cocked hard toward the sound, small hunting adjustments
    lookTarget = Math.tanh(2.4 * Math.sin(t * 0.85)) * 0.52 + Math.sin(t * 2.1) * 0.05;
    rollTarget = 0.46 + Math.sin(t * 0.85) * 0.10;
    lookPitch += Math.sin(t * 0.8) * 0.06 - 0.02;
  } else if (state === 'chase') {
    lookTarget = Math.sin(t * 1.9) * 0.09;
    rollTarget = 0.24 + Math.sin(t * 1.3) * 0.10;
  } else if (state === 'appear' || state === 'vanish') {
    lookTarget = Math.sin(t * 0.4) * 0.10;
    rollTarget = 0.34;
  } else {
    lookTarget = Math.sin(t * 0.30) * 0.20 * (1 - move) + Math.sin(t * 0.17) * 0.08;
  }
  A.lookYaw = charDamp(A.lookYaw, lookTarget, state === 'investigate' ? 6.5 : 3.8, dt);
  A.lookRoll = charDamp(A.lookRoll, rollTarget, 3.2, dt);
  var headShake = stun * Math.sin(t * 31) * 0.045 * charClamp(Keeper.stunT || 0, 0, 1);
  /* Crawl: head wrenched up to face forward despite the horizontal spine. */
  rig.head.rotation.y = charLerp(
    A.lookYaw * (1 - stun * 0.6) + twitchYaw + headShake,
    Math.sin(cp * 0.5) * 0.14 + twitchYaw * 0.6, crawl);
  rig.head.rotation.x = charLerp(
    lookPitch - lean * 0.40 + Math.cos(ph * 2) * 0.008 * move,
    -1.48 + Math.sin(cp) * 0.07, crawl);
  rig.head.rotation.z = charLerp(
    A.lookRoll + twitchRoll + stun * 0.12,
    0.20 + Math.sin(cp) * 0.08 + twitchRoll * 0.6, crawl);
  rig.neck.rotation.x = charLerp(-lean * 0.22 + stun * 0.16 - arch * 0.20, -0.18, crawl);

  // face: gaze drifts against the head turn; jaw hangs, opens on attack
  var gazeX = charClamp(-A.lookYaw * 0.010, -0.009, 0.009);
  var gazeY = -0.002 - chase * 0.003 + stun * 0.004;
  rig.face.gazeL.position.set(gazeX, gazeY, 0.009);
  rig.face.gazeR.position.set(gazeX, gazeY, 0.009);
  rig.face.jaw.rotation.x = 0.10 + chase * 0.14 + atkFwd * 0.34 + arch * 0.16
    + Math.max(0, breath) * 0.03 + stun * 0.18 + crawl * 0.10;
  rig.face.mouth.position.y = 0.080 - chase * 0.005 - atkFwd * 0.012;

  /* ---- legs: feet barely move - she glides, toes dragging ---- */
  function poseLeg(hip, knee, ankle, phaseOff, side) {
    var p = ph + phaseOff;
    var swing = -Math.sin(p) * 0.11 * move * (1 - chase * 0.4); // whisper of a step
    hip.rotation.x = charLerp(
      swing - stun * 0.10 - atkFwd * (phaseOff === 0 ? 0.16 : -0.10),
      -0.50 + Math.sin(cp + phaseOff) * 0.28, crawl); // thigh always angled back-down
    hip.rotation.z = side * charLerp(0.030, 0.16, crawl);
    knee.rotation.x = charLerp(
      0.05 + Math.pow(Math.max(0, Math.cos(p)), 1.5) * 0.16 * move + stun * 0.22,
      0.78 - Math.sin(cp + phaseOff) * 0.30, crawl); // shin trails along the ground
    ankle.rotation.x = charLerp(
      0.42 + Math.sin(p) * 0.10 * move, // plantar-flexed, toes trailing below the hem
      0.55 + Math.cos(cp + phaseOff) * 0.18, crawl);
  }
  poseLeg(rig.hipL, rig.kneeL, rig.ankleL, Math.PI, 1); // diagonal crawl gait
  poseLeg(rig.hipR, rig.kneeR, rig.ankleR, 0, -1);

  /* ---- arms: hanging/slightly raised glide, reaching chase, swipe, crawl ---- */
  var reach = Math.max(chase * 0.85, atkFwd);
  function poseArm(sh, el, wr, hand, side, phaseOff) {
    var p = ph + phaseOff;
    // standing/glide pose for this arm
    var glideX = -0.16 - search * 0.14 + Math.sin(p) * 0.07 * move + breath * 0.012
      - arch * 0.55 - stun * 0.70;
    var glideZ = side * (0.15 + search * 0.08 + arch * 0.55 + stun * 0.45);
    var reachX = -1.42 + Math.sin(p) * 0.14 * chase - atkFwd * 0.38;
    var reachZ = side * charLerp(0.24, 0.05, atkFwd); // swipe crosses inward
    var standX = charLerp(glideX, reachX, reach) + (atk < 0 ? -atk * 0.45 : 0);
    var standZ = charLerp(glideZ, reachZ, reach);
    var standEl = charLerp(-0.14 - search * 0.20 - arch * 0.30 - stun * 0.40,
      -0.10 - chase * 0.08 + atkFwd * 0.06, reach);
    // crawl pose: arm planted under the shoulder, alternating reach
    var crawlSwing = Math.sin(cp + phaseOff);
    // torso is near-horizontal, so -1.55 puts the arm just forward of vertical;
    // swing+ = planted/pushing back, swing- = reaching forward
    var crawlX = -1.55 + crawlSwing * 0.48;
    var crawlEl = -0.45 - Math.max(0, crawlSwing) * 0.35 + Math.max(0, -crawlSwing) * 0.15;
    sh.rotation.x = charLerp(standX, crawlX, crawl);
    sh.rotation.z = charLerp(standZ, side * 0.20, crawl);
    sh.rotation.y = charLerp(side * -0.06 - reach * side * 0.10, side * -0.04, crawl);
    el.rotation.x = charLerp(standEl, crawlEl, crawl);
    el.rotation.z = side * 0.04;
    wr.rotation.x = charLerp(
      charLerp(0.30, -0.22, reach) - stun * 0.35 - arch * 0.30, // limp droop -> claw
      -0.62 - crawlSwing * 0.23, crawl); // fingers splay forward on the floor
    wr.rotation.z = side * -0.06;
    charCurlHand(hand,
      charLerp(charLerp(0.16 + search * 0.08, 0.34, chase) + atkFwd * 0.22 - stun * 0.08,
        0.18, crawl),
      charLerp(0.55, 1, reach));
  }
  poseArm(rig.shoulderL, rig.elbowL, rig.wristL, rig.handL, 1, 0);
  poseArm(rig.shoulderR, rig.elbowR, rig.wristR, rig.handR, -1, Math.PI);

  /* ---- dress skirt + torn hem strips sway ---- */
  rig.skirtPivot.rotation.x = charLerp(
    Math.sin(ph - 0.7) * 0.045 * move + chase * 0.10 + atkFwd * 0.12
      - stun * 0.05 + Math.sin(t * 1.15) * 0.016,
    -1.00 + Math.sin(cp) * 0.06, crawl); // counter-pitched: drapes, not through the floor
  rig.skirtPivot.rotation.z = Math.cos(ph - 0.4) * 0.035 * move
    + Math.sin(t * 0.85) * 0.014 + sinC * 0.05 * crawl;
  rig.skirt.scale.y = charLerp(0.82, 0.42, crawl); // dress bunches up on all fours
  for (var i = 0; i < rig.hemStrips.length; i++) {
    var strip = rig.hemStrips[i], sp = strip.userData.phase;
    strip.position.y = charLerp(-0.68, -0.34, crawl); // follow the bunched skirt
    strip.scale.y = charLerp(1, 0.55, crawl);
    strip.rotation.x = Math.sin(ph + sp) * 0.14 * move + chase * 0.22
      + Math.sin(t * 1.6 + sp) * 0.05 - crawl * 0.35;
    strip.rotation.z = Math.cos(ph + sp) * 0.10 * move + Math.sin(t * 1.25 + sp) * 0.04;
  }

  /* ---- hair: sway, stream in a chase, hang down in the crawl ---- */
  var hairStream = move * 0.16 + chase * 0.34 + atkFwd * 0.18;
  for (var j = 0; j < rig.hairStrands.length; j++) {
    var hs = rig.hairStrands[j];
    hs.pivot.rotation.x = hs.baseRx + Math.sin(t * 1.25 + hs.phase) * 0.038
      + Math.sin(ph + hs.phase) * 0.05 * move + hairStream
      - arch * 0.30 + crawl * 0.38 + twitch * 0.10;
    hs.pivot.scale.y = charLerp(1, 0.62, crawl); // hair pools, not through the floor
    hs.pivot.rotation.z = hs.baseRz + Math.sin(t * 0.9 + hs.phase * 1.3) * 0.045
      + Math.cos(ph + hs.phase) * 0.04 * move + sinC * 0.06 * crawl;
  }

  /* ---- appearT: opacity with flicker noise; stun adds heavy flicker ---- */
  var appearT = charClamp(Keeper.appearT == null ? 0 : Keeper.appearT, 0, 1);
  var factor = appearT;
  if (appearT > 0 && appearT < 1) {
    var fn = charHash(Math.floor(t * 26) * 1.618);
    factor = appearT * (0.45 + 0.55 * fn);
    if (fn < 0.16) factor *= 0.22; // dropout frames while materialising
  }
  if (stun > 0.02) {
    var sn = charHash(Math.floor(t * 34) * 2.39);
    factor *= charLerp(1, 0.25 + 0.75 * sn, stun);
    if (sn < 0.20) factor *= charLerp(1, 0.15, stun);
  }
  factor = charClamp(factor, 0, 1);
  rig.visible = factor > 0.012;
  if (Math.abs(factor - A.appearShown) > 0.004) {
    A.appearShown = factor;
    for (var m = 0; m < rig.fadeMats.length; m++) {
      rig.fadeMats[m].mat.opacity = rig.fadeMats[m].base * factor;
    }
    var castOn = factor > 0.45;
    for (var s2 = 0; s2 < rig.shadowMeshes.length; s2++) {
      rig.shadowMeshes[s2].castShadow = castOn;
    }
  }
  rig.ghostLight.intensity = 0.45 * factor;
  rig.ghostLight.position.y = charLerp(1.22, 0.62, crawl);
  rig.ghostLight.position.z = charLerp(0.30, 0.55, crawl);
}

/* ============================================================= PLAYER BODY */
/* Arif, first-person: dark casual jacket (open over a shirt), jeans, shoes,
   messenger bag strap + hip satchel, flashlight in the left hand, grabbed
   prop in the right. Animation behaviour is unchanged from v2. */
function buildPlayerBody() {
  var M = charMats();
  if (FPBody && FPBody.group && FPBody.group.parent) FPBody.group.parent.remove(FPBody.group);

  var group = new THREE.Group();
  var rig = charGroup(group, 0, 0, 0);

  var hips = charGroup(rig, 0, 0.98, 0);
  charEll(hips, M.jeans, 0.185, 0.125, 0.135, 0, 0.010, 0.005); // pelvis in jeans
  charCyl(hips, M.leather, 0.192, 0.055, 0.142, 0, 0.085, 0.002);     // belt
  charBox(hips, M.brass, 0.062, 0.042, 0.018, 0, 0.085, -0.140);      // buckle (front = -Z)

  /* ---- torso: open dark jacket over a shirt. Top stays below eye. ---- */
  var torso = charGroup(hips, 0, 0.06, 0); // waist pivot abs y ~1.04
  var abdomen = charMesh(torso, charTaperCyl(0.195, 0.180, 0.26, 12), M.jacket,
    0, 0.11, 0, 1, 1, 0.72, 0, 0, 0, false);
  var chest = charMesh(torso, charTaperCyl(0.218, 0.196, 0.30, 12), M.jacket,
    0, 0.31, 0, 1, 1, 0.70, 0, 0, 0, false);
  charEll(torso, M.jacket, 0.228, 0.088, 0.145, 0, 0.435, 0); // shoulders, top ~1.52 abs
  // shirt front showing in the open jacket (-Z)
  charBox(torso, M.playerShirt, 0.150, 0.44, 0.042, 0, 0.265, -0.130, 0.05, 0, 0, false);
  charBox(torso, M.playerShirt, 0.105, 0.14, 0.038, 0, 0.455, -0.120, 0.10, 0, 0);
  [0.38, 0.29, 0.20].forEach(function (by) { // shirt buttons
    charEllLow(torso, M.button, 0.009, 0.009, 0.006, 0, by, -0.154 + Math.abs(by - 0.30) * 0.05);
  });
  [-1, 1].forEach(function (sd) {
    // jacket front panels folded back from the opening, zipper tape + teeth
    charBox(torso, M.jacket, 0.075, 0.40, 0.026, sd * 0.108, 0.270, -0.138, 0.05, sd * -0.28, sd * -0.10);
    charBox(torso, M.jacketDark, 0.030, 0.40, 0.020, sd * 0.082, 0.270, -0.152, 0.05, sd * -0.12, sd * -0.06);
    charBox(torso, M.zipper, 0.010, 0.38, 0.010, sd * 0.070, 0.265, -0.158, 0.05, 0, sd * -0.04);
    // collar / lapel at the throat
    charBox(torso, M.jacket, 0.075, 0.105, 0.024, sd * 0.068, 0.472, -0.112, 0.20, sd * -0.30, sd * -0.48);
    // zip chest pocket + side pocket welt
    charBox(torso, M.zipper, 0.085, 0.012, 0.014, sd * 0.140, 0.360, -0.118, 0.06, sd * -0.35, sd * 0.22);
  });
  charBox(torso, M.zipper, 0.020, 0.045, 0.012, -0.068, 0.075, -0.160, 0.15, 0, 0.25); // zip pull
  // stand collar around the neck opening (no head/neck: it would block view)
  charMesh(torso, charTaperCyl(0.108, 0.134, 0.080, 12), M.jacketDark,
    0, 0.488, 0.008, 1, 1, 0.80, -0.08, 0, 0, false);
  charEllLow(torso, M.playerSkin, 0.052, 0.040, 0.040, 0, 0.478, -0.045); // throat hint in the collar
  // diagonal satchel strap: right shoulder -> left hip, across the chest front
  var strap = charBox(torso, M.strap, 0.062, 0.72, 0.020, -0.018, 0.225, -0.164, 0.04, 0, -0.62);
  charBox(torso, M.brass, 0.055, 0.070, 0.026, 0.055, 0.330, -0.174, 0.04, 0, -0.62); // strap buckle

  /* ---- satchel on the left hip ---- */
  var satchel = charGroup(hips, -0.265, -0.045, -0.045);
  satchel.rotation.z = 0.06; satchel.rotation.y = 0.30;
  charBox(satchel, M.satchel, 0.205, 0.240, 0.105, 0, -0.075, 0);
  charBox(satchel, M.leather, 0.215, 0.115, 0.115, 0, 0.005, -0.004, 0.10, 0, 0); // flap
  charBox(satchel, M.strap, 0.045, 0.150, 0.020, 0, -0.055, -0.066);              // flap strap
  charBox(satchel, M.brass, 0.058, 0.052, 0.024, 0, -0.105, -0.070);              // buckle
  charBox(satchel, M.leather, 0.190, 0.028, 0.110, 0, -0.198, 0);                 // base trim
  charTorus(satchel, M.brass, 0.030, 0.007, 0.085, 0.055, -0.030, 0, 0.5, 0);     // strap ring

  /* ---- arms: jacket sleeves with ribbed cuffs, detailed hands ---- */
  function playerArm(side) { // side: -1 left (-X, flashlight), +1 right (+X, free)
    var shoulder = charGroup(torso, side * 0.238, 0.425, -0.005);
    charEll(shoulder, M.jacket, 0.084, 0.084, 0.084, side * 0.010, 0.004, 0);
    charSlimLimb(shoulder, 0.285, 0.070, 0.058, M.jacket, false); // upper arm, jacket sleeve
    var elbow = charGroup(shoulder, 0, -0.285, 0);
    charSlimLimb(elbow, 0.245, 0.056, 0.046, M.jacket, false); // forearm, jacket sleeve
    charMesh(elbow, charTaperCyl(0.052, 0.058, 0.065, 10), M.jacketCuff,
      0, -0.242, 0, 1, 1, 0.92, 0, 0, 0, false); // ribbed cuff
    charCyl(elbow, M.playerShirt, 0.042, 0.026, 0.039, 0, -0.280, 0); // shirt cuff peeking out
    var wrist = charGroup(elbow, 0, -0.290, 0);
    // left thumb toward centre (+X), right thumb toward centre (-X)
    var hand = charHand(wrist, M, M.playerSkin, side < 0 ? 1 : -1, 1.0);
    return { shoulder: shoulder, elbow: elbow, wrist: wrist, hand: hand, side: side };
  }
  var armL = playerArm(-1);
  var armR = playerArm(1);
  charCurlHand(armL.hand, 0.82, 0);
  charCurlHand(armR.hand, 0.30, 0.35);

  /* ---- flashlight gripped in the left hand, pointing forward (-Z) ---- */
  var flash = new THREE.Group();
  flash.position.set(0.004, -0.075, 0.018);
  flash.rotation.x = Math.PI - 0.10; // lens (+Y in flash space) -> wrist-local -Y, through the fist
  charMesh(flash, charTaperCyl(0.030, 0.033, 0.165, 12), M.flashBody, 0, -0.010, 0, 1, 1, 1, 0, 0, 0, false);
  [-0.045, -0.005].forEach(function (gy) { // grip rings
    charTorus(flash, M.flashGrip, 0.0345, 0.006, 0, gy, 0, Math.PI / 2, 0, 0);
  });
  charMesh(flash, charTaperCyl(0.052, 0.034, 0.075, 14), M.flashBody, 0, 0.105, 0, 1, 1, 1, 0, 0, 0, false); // head
  charTorus(flash, M.ironDark, 0.052, 0.007, 0, 0.140, 0, Math.PI / 2, 0, 0); // bezel
  charCyl(flash, M.reflector, 0.046, 0.012, 0.046, 0, 0.136, 0);
  var lens = charCyl(flash, M.lens, 0.040, 0.010, 0.040, 0, 0.144, 0);
  charEllLow(flash, M.lens, 0.013, 0.010, 0.013, 0, 0.140, 0); // bulb dome
  charCyl(flash, M.flashGrip, 0.034, 0.028, 0.034, 0, -0.104, 0); // tail cap
  charBox(flash, M.flashGrip, 0.020, 0.045, 0.014, 0, 0.038, 0.034); // thumb switch
  charTorus(flash, M.strap, 0.042, 0.006, 0.030, -0.120, 0, 0.4, 0.7, 0); // wrist lanyard
  var lensTip = charGroup(flash, 0, 0.155, 0);
  armL.wrist.add(flash);
  flash.visible = false;

  // prop mount in the free right hand
  var propMount = charGroup(armR.wrist, 0, -0.085, -0.055);
  propMount.rotation.x = -0.25;

  /* ---- legs in jeans + shoes (visible looking down) ---- */
  function playerLeg(side) {
    var hip = charGroup(hips, side * 0.108, -0.045, 0);
    charSlimLimb(hip, 0.42, 0.088, 0.066, M.jeans, false); // thigh
    var knee = charGroup(hip, 0, -0.42, 0);
    charEllLow(knee, M.jeans, 0.060, 0.058, 0.058, 0, 0, -0.016);
    charSlimLimb(knee, 0.40, 0.058, 0.044, M.jeans, false); // shin
    charMesh(knee, charTaperCyl(0.050, 0.056, 0.055, 10), M.jeansDark,
      0, -0.378, 0, 1, 1, 0.94, 0, 0, 0, false); // jeans turn-up over the shoe
    var ankle = charGroup(knee, 0, -0.405, 0); // abs y ~0.11 at rest, sole bottom on y=0
    charCyl(ankle, M.undershirt, 0.046, 0.045, 0.044, 0, 0.010, 0.004); // sock
    charBox(ankle, M.shoe, 0.098, 0.068, 0.245, 0, -0.055, -0.045);     // shoe toward -Z
    charEll(ankle, M.shoe, 0.050, 0.036, 0.068, 0, -0.058, -0.158);     // toe
    charBox(ankle, M.shoeSole, 0.104, 0.026, 0.262, 0, -0.097, -0.048); // pale sole, bottom on y=0
    charBox(ankle, M.jacketCuff, 0.102, 0.018, 0.045, 0, -0.030, -0.070, 0.25, 0, 0); // lace band
    return { hip: hip, knee: knee, ankle: ankle, side: side };
  }
  var legL = playerLeg(-1);
  var legR = playerLeg(1);

  rig.hips = hips; rig.torso = torso; rig.chest = chest; rig.abdomen = abdomen;
  rig.shoulderL = armL.shoulder; rig.elbowL = armL.elbow; rig.wristL = armL.wrist; rig.handL = armL.hand;
  rig.shoulderR = armR.shoulder; rig.elbowR = armR.elbow; rig.wristR = armR.wrist; rig.handR = armR.hand;
  rig.hipL = legL.hip; rig.kneeL = legL.knee; rig.ankleL = legL.ankle;
  rig.hipR = legR.hip; rig.kneeR = legR.knee; rig.ankleR = legR.ankle;
  rig.satchel = satchel; rig.strap = strap;

  // FP parts sit close to the near plane; never let frustum culling pop them.
  group.traverse(function (o) { o.frustumCulled = false; o.castShadow = false; });
  group.visible = false;
  scene.add(group);

  FPBody = {
    group: group, rig: rig,
    handL: armL.wrist, handR: armR.wrist,
    handPartsL: armL.hand, handPartsR: armR.hand,
    propMount: propMount,
    flashlightMesh: flash, flashlightLens: lens, lensTip: lensTip,
    reachT: 0, reachDur: 0.45,
    inspectT: 0, inspectAmt: 0, inspecting: false,
    phase: 0, crouchAmt: 0, sprintAmt: 0, moveAmt: 0,
    flashAmt: (typeof G !== 'undefined' && G.player && G.player.hasFlash) ? 1 : 0
  };
  return FPBody;
}

function triggerReach() {
  if (FPBody) FPBody.reachT = FPBody.reachDur || 0.45;
}
function getFlashlightWorld(outPos) {
  var out = outPos || new THREE.Vector3();
  if (FPBody && FPBody.lensTip) {
    FPBody.lensTip.updateWorldMatrix(true, false);
    return FPBody.lensTip.getWorldPosition(out);
  }
  if (typeof G !== 'undefined' && G.player && G.player.pos) {
    out.set(G.player.pos.x, (G.player.pos.y || 0) + 1.35, G.player.pos.z);
  } else out.set(0, 1.35, 0);
  return out;
}

/* ========================================================== PLAYER ANIMATION */
function updatePlayerBody(dt) {
  if (!FPBody || !FPBody.group) return;
  var P = (typeof G !== 'undefined') ? G.player : null;
  var mode = (typeof G !== 'undefined') ? G.mode : 'menu';
  if (!P || !P.pos) { FPBody.group.visible = false; return; }
  dt = charClamp(dt == null ? 0.016 : dt, 0, 0.1);

  var show = (mode === 'playing' || mode === 'paused') && !P.hidden;
  FPBody.group.visible = show;
  // Sit the body slightly behind/below the eye so the chest and shoulders
  // frame the bottom edge instead of filling the view centre.
  var backX = Math.sin(P.yaw || 0) * 0.15, backZ = Math.cos(P.yaw || 0) * 0.15;
  FPBody.group.position.set(P.pos.x + backX, (P.pos.y || 0) - 0.04, P.pos.z + backZ);
  FPBody.group.rotation.y = P.yaw || 0;
  FPBody.group.scale.set(0.94, 0.94, 0.94);
  if (!show || mode === 'paused') return;

  var rig = FPBody.rig;
  var t = G.time || 0;
  var speed = Math.max(0, P.speedNow || 0);
  var bobOn = !G.settings || G.settings.bob !== false;
  var sprintTarget = (speed > 4.1 && !P.crouch) ? 1 : 0;
  FPBody.sprintAmt = charDamp(FPBody.sprintAmt, sprintTarget, 6, dt);
  FPBody.crouchAmt = charDamp(FPBody.crouchAmt, P.crouch ? 1 : 0, 8, dt);
  FPBody.moveAmt = charDamp(FPBody.moveAmt, charClamp(speed / 3.0, 0, 1), 6, dt);
  FPBody.flashAmt = charDamp(FPBody.flashAmt, P.hasFlash ? 1 : 0, 8, dt);
  var crouch = FPBody.crouchAmt, sprint = FPBody.sprintAmt, move = FPBody.moveAmt;

  // gait phase from distance travelled
  var cycleLen = charLerp(1.5, 2.45, sprint) * (1 - crouch * 0.35);
  if (speed > 0.02) FPBody.phase += dt * speed * (Math.PI * 2 / cycleLen);
  else FPBody.phase = charDamp(FPBody.phase, Math.round(FPBody.phase / Math.PI) * Math.PI, 3.5, dt);
  var ph = FPBody.phase, sinP = Math.sin(ph), cosP = Math.cos(ph);

  // reach / inspect envelopes
  var reachEnv = 0;
  if (FPBody.reachT > 0) {
    FPBody.reachT = Math.max(0, FPBody.reachT - dt);
    var rp = 1 - FPBody.reachT / (FPBody.reachDur || 0.45);
    reachEnv = Math.pow(Math.sin(Math.PI * charClamp(rp, 0, 1)), 0.8);
  }
  if (FPBody.inspectT > 0) FPBody.inspectT = Math.max(0, FPBody.inspectT - dt);
  FPBody.inspectAmt = charDamp(FPBody.inspectAmt,
    (FPBody.inspectT > 0 || FPBody.inspecting) ? 1 : 0, 6, dt);
  var inspect = FPBody.inspectAmt;

  var breath = Math.sin(t * 1.7) * (1 - move * 0.6) + Math.sin(t * 4.4) * sprint * 0.5;
  var bobY = bobOn ? (0.5 + 0.5 * Math.cos(ph * 2)) * 0.022 * move * (1 + sprint * 0.5) : 0;
  rig.position.y = bobY - crouch * 0.02;
  rig.rotation.z = bobOn ? Math.sin(ph) * 0.016 * move : 0;
  rig.rotation.y = sinP * 0.030 * move - reachEnv * 0.10;

  /* ---- hips / torso ---- */
  rig.hips.position.y = charLerp(0.98, 0.765, crouch) + breath * 0.004 - move * 0.010;
  rig.hips.position.z = crouch * 0.090; // hips sit back in a crouch
  rig.hips.rotation.y = sinP * 0.075 * move;
  rig.hips.rotation.z = -sinP * 0.038 * move;
  // forward lean is rotation.x < 0 for the -Z-facing player
  rig.torso.rotation.x = -(0.045 + move * 0.05 + sprint * 0.17 + crouch * 0.40 + reachEnv * 0.10)
    + breath * 0.010;
  rig.torso.rotation.y = -sinP * 0.065 * move - reachEnv * 0.14 + inspect * 0.08;
  rig.torso.rotation.z = sinP * 0.026 * move;
  var chestScale = 1 + breath * 0.014;
  rig.chest.scale.x = chestScale;
  rig.chest.scale.z = 0.70 * (1 + breath * 0.02);
  rig.satchel.rotation.x = Math.sin(ph - 0.7) * 0.10 * move + crouch * 0.08;
  rig.satchel.rotation.z = 0.06 + Math.cos(ph - 0.4) * 0.07 * move;

  /* ---- legs ---- */
  var legAmp = (0.50 + sprint * 0.36) * move * (1 - crouch * 0.45);
  function poseLeg(hip, knee, ankle, phaseOff, side) {
    var p = ph + phaseOff;
    // rotation.x > 0 swings the leg forward (-Z); knee folds with rotation.x < 0
    hip.rotation.x = Math.sin(p) * legAmp + crouch * 0.92;
    hip.rotation.z = side * (0.030 + crouch * 0.10);
    var kneeBend = 0.06 + Math.pow(Math.max(0, Math.cos(p)), 1.4) * (0.65 + sprint * 0.5) * move
      + crouch * 1.52;
    knee.rotation.x = -kneeBend;
    ankle.rotation.x = charClamp(-(hip.rotation.x - kneeBend) * 0.85
      - Math.max(0, -Math.sin(p)) * 0.28 * move, -0.60, 0.55);
  }
  poseLeg(rig.hipL, rig.kneeL, rig.ankleL, 0, -1);
  poseLeg(rig.hipR, rig.kneeR, rig.ankleR, Math.PI, 1);

  /* ---- arms ---- */
  var pitchFollow = charClamp(P.pitch || 0, -1.1, 1.1) * 0.30;
  var armAmp = (0.38 + sprint * 0.42) * move * (1 - crouch * 0.35);
  var sway = bobOn ? Math.sin(ph * 2 - 0.6) * 0.040 * move : 0;

  // left arm holds the flashlight up at the lower-left frame edge
  var flashPose = FPBody.flashAmt;
  rig.shoulderL.rotation.x = charLerp(0.38, 0.82, flashPose)
    - sinP * armAmp * charLerp(1, 0.34, flashPose)
    + pitchFollow + crouch * 0.18 + sprint * 0.10 + sway + breath * 0.012;
  rig.shoulderL.rotation.z = charLerp(-0.24, -0.44, flashPose) - sprint * 0.06;
  rig.shoulderL.rotation.y = 0.10;
  rig.elbowL.rotation.x = charLerp(0.42, 1.14, flashPose)
    + Math.max(0, sinP) * armAmp * 0.35 + crouch * 0.12;
  rig.elbowL.rotation.z = -0.05;
  rig.wristL.rotation.x = charLerp(0.05, -0.34, flashPose) + sway * 0.7;
  rig.wristL.rotation.z = 0.06;
  charCurlHand(FPBody.handPartsL, charLerp(0.30, 0.84, flashPose), 0.1);
  FPBody.flashlightMesh.visible = !!P.hasFlash;
  FPBody.flashlightMesh.rotation.z = bobOn ? Math.sin(ph * 2 - 1.1) * 0.05 * move : 0;
  if (FPBody.flashlightLens.material) {
    FPBody.flashlightLens.material.emissiveIntensity = P.flash ? 2.4 : 0.04;
  }

  // right arm: counter-swing, sprint pump, reach and inspect poses
  var holding = (typeof heldProp !== 'undefined' && heldProp) ? 1 : 0;
  var rightBase = 0.46 + sinP * armAmp + pitchFollow * 0.6 + crouch * 0.22 + breath * 0.012;
  if (holding) rightBase = charLerp(rightBase, 0.98 + pitchFollow, 0.92);
  rig.shoulderR.rotation.x = charLerp(rightBase, 1.45, Math.max(reachEnv, inspect * 0.82))
    + sprint * Math.max(0, sinP) * 0.22 * (1 - holding);
  rig.shoulderR.rotation.z = charLerp(0.34 + sprint * 0.08, 0.10, reachEnv) - inspect * 0.16 - holding * 0.10;
  rig.shoulderR.rotation.y = charLerp(-0.08, -0.20, Math.max(reachEnv, inspect));
  rig.elbowR.rotation.x = charLerp(
    charLerp(0.42 + Math.max(0, -sinP) * armAmp * 0.55 + sprint * 0.35 + crouch * 0.15, 1.18, holding),
    0.06, reachEnv) + inspect * 0.55;
  rig.elbowR.rotation.z = 0.05;
  rig.wristR.rotation.x = charLerp(-0.06, -0.34, reachEnv) + inspect * 0.30;
  rig.wristR.rotation.y = charLerp(-0.35, 0.0, Math.max(reachEnv, inspect));
  charCurlHand(FPBody.handPartsR,
    charLerp(0.30 + sprint * 0.18, 0.62, reachEnv) + inspect * 0.25,
    charLerp(0.35, 0.9, reachEnv));
  FPBody.propMount.rotation.x = -0.25 + reachEnv * 0.20 + inspect * 0.45;
  FPBody.propMount.rotation.y = inspect * Math.sin(t * 1.4) * 0.35;
}
