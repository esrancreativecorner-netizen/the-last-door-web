'use strict';
/* THE LAST DOOR - opening cutscene (original, all procedural).
   Arif's motorbike dies on a night road; a storm drives him to Chowdhury
   House, a two-storey Victorian haunted bungalow (portico + balcony above
   the main door, matching the in-game mansion) whose door opens by itself
   and locks behind him.
   Loaded after game.js / characters.js / props.js / audio-v2.js.
   API: buildCutscene() startCutscene(onDone) updateCutscene(dt)
        skipCutscene() seekCutscene(t) cutsceneActive() cutsceneTime()
        CUTSCENE_DURATION
   Everything visual is a deterministic function of timeline t (seconds),
   so seekCutscene(t) reproduces any frame without prior state. */
var CUTSCENE_DURATION = 60;

/* ---------------- small helpers (cs-prefixed: no global collisions) ------ */
function csSS(a, b, t) { var u = clamp((t - a) / (b - a), 0, 1); return u * u * (3 - 2 * u); }
function csSeg(t, a, b) { return clamp((t - a) / (b - a), 0, 1); }
function csLerp3(a, b, k) { return [lerp(a[0], b[0], k), lerp(a[1], b[1], k), lerp(a[2], b[2], k)]; }
function csKeys(t, keys) { /* [[time,value],...] smoothstep between keys */
  if (t <= keys[0][0]) return keys[0][1];
  for (var i = 1; i < keys.length; i++) {
    if (t <= keys[i][0]) return lerp(keys[i - 1][1], keys[i][1], csSS(keys[i - 1][0], keys[i][0], t));
  }
  return keys[keys.length - 1][1];
}
function csAngLerp(a, b, k) {
  var d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2; if (d < -Math.PI) d += Math.PI * 2;
  return a + d * k;
}
var csSeed = 1234567;
function csRnd() { csSeed = (csSeed * 1103515245 + 12345) & 0x7fffffff; return csSeed / 0x7fffffff; }
function csRR(a, b) { return a + csRnd() * (b - a); }
function csStd(color, rough, extra) {
  var m = new THREE.MeshStandardMaterial({ color: color, roughness: rough == null ? 0.92 : rough, metalness: 0.02 });
  if (extra) for (var k in extra) m[k] = extra[k];
  return m;
}
function csGroup(parent, x, y, z) {
  var g = new THREE.Group(); g.position.set(x || 0, y || 0, z || 0);
  if (parent) parent.add(g); return g;
}
function csBox(parent, w, h, d, material, x, y, z, rx, ry, rz) {
  var m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
  m.position.set(x || 0, y || 0, z || 0); m.rotation.set(rx || 0, ry || 0, rz || 0);
  m.receiveShadow = true; if (parent) parent.add(m); return m;
}
function csCyl(parent, r1, r2, h, material, x, y, z, rx, ry, rz, seg) {
  var m = new THREE.Mesh(new THREE.CylinderGeometry(r1, r2, h, seg || 10), material);
  m.position.set(x || 0, y || 0, z || 0); m.rotation.set(rx || 0, ry || 0, rz || 0);
  m.receiveShadow = true; if (parent) parent.add(m); return m;
}
function csSph(parent, r, material, x, y, z, sx, sy, sz) {
  var m = new THREE.Mesh(new THREE.SphereGeometry(r, 14, 11), material);
  m.position.set(x || 0, y || 0, z || 0); m.scale.set(sx || 1, sy || 1, sz || 1);
  m.receiveShadow = true; if (parent) parent.add(m); return m;
}
function csTube(parent, ax, ay, az, bx, by, bz, r, material) {
  var a = new THREE.Vector3(ax, ay, az), b = new THREE.Vector3(bx, by, bz);
  var len = a.distanceTo(b);
  var m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, len, 8), material);
  m.position.copy(a).add(b).multiplyScalar(0.5);
  m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.sub(a).normalize());
  m.receiveShadow = true; if (parent) parent.add(m); return m;
}
function csPlane(parent, w, h, material, x, y, z, rx, ry, rz) {
  var m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), material);
  m.position.set(x || 0, y || 0, z || 0); m.rotation.set(rx || 0, ry || 0, rz || 0);
  m.receiveShadow = true; if (parent) parent.add(m); return m;
}
/* One InstancedMesh from [{p:[x,y,z], r:[rx,ry,rz], s:[sx,sy,sz], c:hex}].
   Keeps the whole set under ~600 meshes on SwiftShader / Vega 7. */
function csInst(parent, geo, material, list, cast) {
  var im = new THREE.InstancedMesh(geo, material, Math.max(1, list.length));
  var dummy = new THREE.Object3D(), col = null;
  for (var i = 0; i < list.length; i++) {
    var it = list[i];
    dummy.position.set(it.p[0], it.p[1], it.p[2]);
    var r = it.r || [0, 0, 0]; dummy.rotation.set(r[0], r[1], r[2]);
    var sc = it.s || [1, 1, 1]; dummy.scale.set(sc[0], sc[1], sc[2]);
    dummy.updateMatrix(); im.setMatrixAt(i, dummy.matrix);
    if (it.c != null) { if (!col) col = new THREE.Color(); im.setColorAt(i, col.setHex(it.c)); }
  }
  im.count = list.length;
  im.frustumCulled = false; /* r128 culls instanced meshes by geometry bounds only */
  im.castShadow = !!cast; im.receiveShadow = true;
  if (parent) parent.add(im);
  return im;
}

/* ---------------- state --------------------------------------------------- */
var csState = {
  built: false, active: false, t: 0, lastT: 0, onDone: null, finished: true,
  group: null, hero: null, bike: null, doorL: null, doorR: null, gateLeaf: null,
  rain: null, rainMat: null, splash: null, splashMat: null, rainSeeds: null, splashSeeds: null,
  moonLight: null, boltLight: null, ambLight: null, skyMat: null, starMat: null,
  windowGlowMat: null, windowGlowLight: null, interiorLight: null,
  trees: [], puddleMat: null, fogPlanes: [], fogSprites: [], fogSpriteMat: null,
  canopy: null, canopyData: [], branches: null, branchData: [], heroMats: null,
  dom: null, audio: null, events: [], saved: null,
  eDownAt: -1, keyHandlers: null, phaseTable: null, phaseStep: 0.05
};
var CS_OFF = { x: 220, z: 220 }; /* exterior set origin, far from the mansion */

/* ---------------- procedural textures ------------------------------------- */
function csTextures() {
  var T = {};
  T.asphalt = makeTex(256, 256, function (x, w, h) {
    x.fillStyle = '#23262b'; x.fillRect(0, 0, w, h);
    for (var i = 0; i < 2600; i++) {
      x.fillStyle = 'rgba(' + (140 + Math.random() * 80 | 0) + ',' + (150 + Math.random() * 80 | 0) + ',170,' + (Math.random() * 0.13) + ')';
      x.fillRect(Math.random() * w, Math.random() * h, 1.6, 1.6);
    }
    for (var j = 0; j < 14; j++) { /* cracks + patches */
      x.strokeStyle = 'rgba(8,9,11,.7)'; x.lineWidth = 1.4; x.beginPath();
      var px = Math.random() * w, py = Math.random() * h; x.moveTo(px, py);
      for (var s = 0; s < 5; s++) { px += rand(-26, 26); py += rand(-26, 26); x.lineTo(px, py); }
      x.stroke();
      x.fillStyle = 'rgba(12,13,16,.35)'; x.fillRect(Math.random() * w, Math.random() * h, rand(20, 60), rand(14, 40));
    }
  }, 14, 1.4);
  T.earth = makeTex(256, 256, function (x, w, h) {
    x.fillStyle = '#1c2016'; x.fillRect(0, 0, w, h);
    for (var i = 0; i < 3200; i++) {
      var g = 26 + Math.random() * 46;
      x.fillStyle = 'rgba(' + (g * 0.55 | 0) + ',' + (g | 0) + ',' + (g * 0.4 | 0) + ',' + (0.25 + Math.random() * 0.5) + ')';
      x.fillRect(Math.random() * w, Math.random() * h, 1.4, rand(2, 5));
    }
    for (var j = 0; j < 22; j++) {
      x.fillStyle = 'rgba(16,14,10,.4)'; x.beginPath();
      x.ellipse(Math.random() * w, Math.random() * h, rand(8, 30), rand(5, 16), Math.random() * 3, 0, 7); x.fill();
    }
  }, 26, 18);
  T.plaster = makeTex(512, 512, function (x, w, h) {
    x.fillStyle = '#8d8272'; x.fillRect(0, 0, w, h);
    var i, j;
    for (i = 0; i < 90; i++) { /* weathered tonal patches */
      x.fillStyle = 'rgba(' + (96 + Math.random() * 60 | 0) + ',' + (88 + Math.random() * 48 | 0) + ',' + (70 + Math.random() * 36 | 0) + ',.35)';
      x.beginPath(); x.ellipse(Math.random() * w, Math.random() * h, rand(14, 70), rand(10, 50), Math.random() * 3, 0, 7); x.fill();
    }
    for (i = 0; i < 46; i++) { /* peeling: exposed brick + pale flake edge */
      var px = Math.random() * w, py = Math.random() * h, pw = rand(16, 74), ph = rand(12, 54);
      x.fillStyle = '#5e3d30'; x.fillRect(px, py, pw, ph);
      x.fillStyle = 'rgba(122,74,54,.9)';
      for (var by = py + 2; by < py + ph - 4; by += 9)
        for (var bx = px + ((by / 9 | 0) % 2) * 11; bx < px + pw - 12; bx += 22)
          x.fillRect(bx, by, 19, 6.5);
      x.strokeStyle = 'rgba(196,186,164,.85)'; x.lineWidth = 2.4; x.strokeRect(px, py, pw, ph);
      x.fillStyle = 'rgba(30,26,20,.35)'; x.fillRect(px, py + ph, pw, rand(8, 30));
    }
    for (i = 0; i < 60; i++) { /* rain streaks + mould */
      var sx = Math.random() * w;
      var gr = x.createLinearGradient(0, 0, 0, h);
      gr.addColorStop(0, 'rgba(28,30,24,.4)'); gr.addColorStop(1, 'rgba(28,30,24,0)');
      x.fillStyle = gr; x.fillRect(sx, Math.random() * h * 0.4, rand(2, 7), rand(60, 300));
    }
    for (i = 0; i < 26; i++) { /* cracks */
      x.strokeStyle = 'rgba(24,20,16,.75)'; x.lineWidth = 1.3; x.beginPath();
      var cx = Math.random() * w, cy = Math.random() * h; x.moveTo(cx, cy);
      for (j = 0; j < 6; j++) { cx += rand(-16, 16); cy += rand(6, 30); x.lineTo(cx, cy); }
      x.stroke();
    }
    for (i = 0; i < 2400; i++) {
      x.fillStyle = 'rgba(20,18,14,' + (Math.random() * 0.16) + ')';
      x.fillRect(Math.random() * w, Math.random() * h, 1.6, 1.6);
    }
  }, 3, 1.6);
  T.stone = makeTex(256, 256, function (x, w, h) {
    x.fillStyle = '#3a3d3a'; x.fillRect(0, 0, w, h);
    for (var ry = 0; ry < 4; ry++) for (var rx = 0; rx < 3; rx++) {
      var v = 52 + Math.random() * 22;
      x.fillStyle = 'rgb(' + (v | 0) + ',' + (v + 4 | 0) + ',' + (v - 2 | 0) + ')';
      x.fillRect(rx * 86 + 3 + (ry % 2) * 20 - 10, ry * 64 + 3, 80, 58);
    }
    for (var i = 0; i < 1800; i++) {
      x.fillStyle = 'rgba(10,12,10,' + (Math.random() * 0.25) + ')';
      x.fillRect(Math.random() * w, Math.random() * h, 1.8, 1.8);
    }
    for (var j = 0; j < 30; j++) { /* moss in joints */
      x.fillStyle = 'rgba(46,74,36,.5)'; x.beginPath();
      x.ellipse(Math.random() * w, Math.random() * h, rand(4, 14), rand(2, 6), 0, 0, 7); x.fill();
    }
  }, 1.2, 7);
  T.roof = makeTex(256, 256, function (x, w, h) {
    x.fillStyle = '#33302e'; x.fillRect(0, 0, w, h);
    for (var ry = 0; ry < 8; ry++) for (var rx = 0; rx < 8; rx++) {
      var broken = Math.random() < 0.21, mossy = Math.random() < 0.16;
      x.fillStyle = broken ? '#121116' : mossy ? 'rgb(52,66,42)' :
        'rgb(' + (64 + Math.random() * 26 | 0) + ',' + (52 + Math.random() * 18 | 0) + ',' + (46 + Math.random() * 14 | 0) + ')';
      x.fillRect(rx * 32 + 1.5, ry * 32 + 1.5, 29, 29);
      x.fillStyle = 'rgba(0,0,0,.4)'; x.fillRect(rx * 32 + 1.5, ry * 32 + 26, 29, 5);
    }
  }, 8, 3);
  T.shirt = makeTex(128, 128, function (x, w, h) { /* Arif's pale shirt, fine stripes */
    x.fillStyle = '#b7bcb4'; x.fillRect(0, 0, w, h);
    for (var i = 0; i < w; i += 10) {
      x.fillStyle = 'rgba(84,96,104,.5)'; x.fillRect(i, 0, 2.2, h);
      x.fillStyle = 'rgba(230,232,222,.45)'; x.fillRect(i + 5, 0, 1.4, h);
    }
    for (i = 0; i < 700; i++) {
      x.fillStyle = 'rgba(70,74,70,' + (Math.random() * 0.12) + ')';
      x.fillRect(Math.random() * w, Math.random() * h, 1.5, 1.5);
    }
  }, 2, 2);
  T.jacket = makeTex(128, 128, function (x, w, h) { /* dark casual jacket cloth */
    x.fillStyle = '#262b33'; x.fillRect(0, 0, w, h);
    for (var i = 0; i < w; i += 3) {
      x.fillStyle = i % 6 ? 'rgba(255,255,255,.045)' : 'rgba(0,0,0,.22)';
      x.fillRect(i, 0, 1.4, h); x.fillRect(0, i, w, 1.4);
    }
    for (i = 0; i < 26; i++) { /* scuffs / rain spots */
      x.fillStyle = 'rgba(12,14,18,.35)'; x.beginPath();
      x.ellipse(Math.random() * w, Math.random() * h, rand(3, 12), rand(2, 7), Math.random() * 3, 0, 7); x.fill();
    }
  }, 2, 2);
  T.shutter = makeTex(64, 160, function (x, w, h) { /* louvred shutter, one panel mesh */
    x.fillStyle = '#43331f'; x.fillRect(0, 0, w, h);
    for (var y = 8; y < h - 8; y += 11) {
      x.fillStyle = 'rgba(112,86,54,.9)'; x.fillRect(7, y, w - 14, 5);
      x.fillStyle = 'rgba(10,7,4,.85)'; x.fillRect(7, y + 5, w - 14, 4);
    }
    x.strokeStyle = '#2c2013'; x.lineWidth = 7; x.strokeRect(3, 3, w - 6, h - 6);
    x.strokeStyle = 'rgba(44,32,19,.95)'; x.lineWidth = 8;
    x.beginPath(); x.moveTo(5, h - 8); x.lineTo(w - 5, 10); x.stroke(); /* Z brace */
    for (var i = 0; i < 260; i++) {
      x.fillStyle = 'rgba(16,20,14,' + (Math.random() * 0.4) + ')';
      x.fillRect(Math.random() * w, Math.random() * h, rand(1, 4), rand(1, 6));
    }
  });
  T.curtain = makeTex(96, 160, function (x, w, h) { /* torn, stained curtain */
    x.clearRect(0, 0, w, h);
    for (var i = 0; i < w; i += 4) {
      var fold = 0.55 + 0.45 * Math.sin(i * 0.55);
      x.fillStyle = 'rgba(' + (168 * fold | 0) + ',' + (156 * fold | 0) + ',' + (128 * fold | 0) + ',.96)';
      var hem = h - 14 - Math.abs(Math.sin(i * 0.23)) * 34 - (i > w * 0.62 ? 26 : 0);
      x.fillRect(i, 0, 4, hem);
    }
    for (i = 0; i < 30; i++) { /* damp stains + holes */
      x.fillStyle = 'rgba(74,66,44,.4)'; x.beginPath();
      x.ellipse(Math.random() * w, Math.random() * h, rand(3, 13), rand(5, 20), 0, 0, 7); x.fill();
    }
    x.globalCompositeOperation = 'destination-out';
    for (i = 0; i < 9; i++) {
      x.beginPath(); x.ellipse(Math.random() * w, rand(h * 0.35, h), rand(2, 6), rand(4, 13), 0.3, 0, 7); x.fill();
    }
    x.globalCompositeOperation = 'source-over';
  });
  T.crack = makeTex(96, 96, function (x, w, h) { /* radial cracked-glass overlay */
    x.clearRect(0, 0, w, h);
    x.strokeStyle = 'rgba(190,208,228,.85)';
    for (var i = 0; i < 9; i++) {
      var a = i / 9 * Math.PI * 2 + rand(-0.2, 0.2);
      x.lineWidth = rand(0.8, 1.7); x.beginPath(); x.moveTo(48, 48);
      var px = 48, py = 48;
      for (var s2 = 0; s2 < 3; s2++) {
        px += Math.cos(a + rand(-0.25, 0.25)) * rand(9, 17);
        py += Math.sin(a + rand(-0.25, 0.25)) * rand(9, 17);
        x.lineTo(px, py);
      }
      x.stroke();
    }
    [13, 24, 36].forEach(function (r) {
      x.lineWidth = 0.9; x.beginPath();
      x.arc(48, 48, r, rand(0, 2), rand(3.4, 6)); x.stroke();
    });
  });
  T.sign = makeTex(256, 96, function (x, w, h) {
    x.fillStyle = '#2c2a26'; x.fillRect(0, 0, w, h);
    x.strokeStyle = 'rgba(190,168,120,.8)'; x.lineWidth = 3; x.strokeRect(6, 6, w - 12, h - 12);
    x.fillStyle = '#c9b586'; x.font = 'bold 25px Georgia,serif'; x.textAlign = 'center';
    x.fillText('CHOWDHURY HOUSE', w / 2, 46);
    x.font = '15px Georgia,serif'; x.fillStyle = 'rgba(201,181,134,.75)';
    x.fillText('· EST. 1889 ·', w / 2, 72);
    for (var i = 0; i < 500; i++) {
      x.fillStyle = 'rgba(10,10,8,' + (Math.random() * 0.5) + ')';
      x.fillRect(Math.random() * w, Math.random() * h, rand(1, 5), rand(1, 3));
    }
  });
  T.rain = makeTex(16, 64, function (x, w, h) {
    var g = x.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, 'rgba(190,212,240,0)'); g.addColorStop(0.35, 'rgba(190,212,240,.85)');
    g.addColorStop(1, 'rgba(190,212,240,0)');
    x.fillStyle = g;
    x.beginPath(); x.moveTo(9, 0); x.lineTo(11, 0); x.lineTo(6, h); x.lineTo(4, h); x.closePath(); x.fill();
  });
  T.glow = makeTex(64, 64, function (x, w, h) {
    var g = x.createRadialGradient(32, 32, 2, 32, 32, 31);
    g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.35, 'rgba(255,255,255,.45)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    x.fillStyle = g; x.fillRect(0, 0, w, h);
  });
  T.sky = makeTex(64, 256, function (x, w, h) {
    var g = x.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, '#060a18'); g.addColorStop(0.55, '#0a1120');
    g.addColorStop(0.82, '#101a2a'); g.addColorStop(1, '#0b1018');
    x.fillStyle = g; x.fillRect(0, 0, w, h);
  });
  T.leaf = makeTex(64, 64, function (x, w, h) {
    x.clearRect(0, 0, w, h);
    for (var i = 0; i < 42; i++) {
      var g = 34 + Math.random() * 40;
      x.fillStyle = 'rgba(' + (g * 0.5 | 0) + ',' + (g | 0) + ',' + (g * 0.45 | 0) + ',.95)';
      x.save(); x.translate(Math.random() * w, Math.random() * h); x.rotate(Math.random() * 3);
      x.beginPath(); x.ellipse(0, 0, rand(4, 8), rand(2, 3.6), 0, 0, 7); x.fill(); x.restore();
    }
  });
  T.grass = makeTex(64, 64, function (x, w, h) {
    x.clearRect(0, 0, w, h);
    for (var i = 0; i < 46; i++) {
      var g = 40 + Math.random() * 52, bx = Math.random() * w;
      x.strokeStyle = 'rgba(' + (g * 0.55 | 0) + ',' + (g | 0) + ',' + (g * 0.4 | 0) + ',.95)';
      x.lineWidth = 1.8; x.beginPath(); x.moveTo(bx, h);
      x.quadraticCurveTo(bx + rand(-4, 4), h * 0.5, bx + rand(-11, 11), rand(0, h * 0.4)); x.stroke();
    }
  });
  return T;
}

/* ---------------- environment: sky, ground, road, trees, gate ------------ */
function csBuildEnvironment(g, T) {
  /* sky dome + stars + moon */
  csState.skyMat = new THREE.MeshBasicMaterial({ map: T.sky, side: THREE.BackSide, fog: false });
  var sky = new THREE.Mesh(new THREE.SphereGeometry(96, 20, 13), csState.skyMat);
  sky.position.set(0, 6, -8); g.add(sky);
  var starN = 420, starPos = new Float32Array(starN * 3);
  for (var i = 0; i < starN; i++) {
    var th = csRnd() * Math.PI * 2, ph = Math.acos(csRR(0.12, 1));
    starPos[i * 3] = Math.sin(ph) * Math.cos(th) * 92;
    starPos[i * 3 + 1] = Math.cos(ph) * 92 + 4;
    starPos[i * 3 + 2] = Math.sin(ph) * Math.sin(th) * 92 - 8;
  }
  var starGeo = new THREE.BufferGeometry();
  starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
  csState.starMat = new THREE.PointsMaterial({ color: 0xbccbe8, size: 0.55, sizeAttenuation: true, transparent: true, opacity: 0.75, fog: false, depthWrite: false });
  g.add(new THREE.Points(starGeo, csState.starMat));
  var moonMat = new THREE.MeshBasicMaterial({ color: 0xe6ecf6, fog: false });
  var moon = new THREE.Mesh(new THREE.CircleGeometry(3.0, 26), moonMat);
  moon.position.set(-40, 37, -78); moon.lookAt(0, 2, 6); g.add(moon);
  var craterMat = new THREE.MeshBasicMaterial({ color: 0xb9c4d6, fog: false, transparent: true, opacity: 0.75 });
  [[-0.9, 0.7, 0.55], [0.8, -0.5, 0.72], [0.25, 1.25, 0.38], [-1.35, -0.9, 0.42]].forEach(function (c) {
    var cr = new THREE.Mesh(new THREE.CircleGeometry(c[2], 14), craterMat);
    cr.position.set(c[0], c[1], 0.02); moon.add(cr);
  });
  var moonGlow = new THREE.Sprite(new THREE.SpriteMaterial({ map: T.glow, color: 0x9fb4d8, transparent: true, opacity: 0.5, fog: false, depthWrite: false }));
  moonGlow.scale.set(17, 17, 1); moonGlow.position.copy(moon.position); g.add(moonGlow);
  var moonHalo = new THREE.Sprite(new THREE.SpriteMaterial({ map: T.glow, color: 0x7288b4, transparent: true, opacity: 0.2, fog: false, depthWrite: false }));
  moonHalo.scale.set(38, 38, 1); moonHalo.position.copy(moon.position); g.add(moonHalo);
  /* ragged storm clouds (dark translucent slabs drifting with wind) */
  csState.clouds = [];
  var cloudMat = new THREE.MeshBasicMaterial({ color: 0x04060a, transparent: true, opacity: 0.88, fog: false, depthWrite: false });
  for (i = 0; i < 9; i++) {
    var cl = csSph(g, 1, cloudMat, csRR(-70, 70), csRR(30, 44), csRR(-80, 26), csRR(16, 30), csRR(2.2, 3.6), csRR(7, 12));
    cl.receiveShadow = false; csState.clouds.push(cl);
  }
  /* distant hills */
  csInst(g, new THREE.ConeGeometry(1, 1, 9), csStd(0x11161c, 1),
    [[-58, -74, 46, 15], [-8, -84, 60, 19], [48, -76, 50, 14], [82, -40, 42, 12], [-84, -34, 44, 12]]
      .map(function (hh) { return { p: [hh[0], hh[3] / 2 - 1.5, hh[1]], s: [hh[2], hh[3], hh[2] * 0.55] }; }));
  /* ground */
  var ground = new THREE.Mesh(new THREE.PlaneGeometry(230, 170),
    new THREE.MeshStandardMaterial({ map: T.earth, color: 0x8a9478, roughness: 0.96 }));
  ground.rotation.x = -Math.PI / 2; ground.position.set(0, -0.03, -14);
  ground.receiveShadow = true; g.add(ground);
  /* wet road along X at z=0 */
  var road = new THREE.Mesh(new THREE.PlaneGeometry(150, 6.6),
    new THREE.MeshStandardMaterial({ map: T.asphalt, color: 0xb9c2cc, roughness: 0.34, metalness: 0.12 }));
  road.rotation.x = -Math.PI / 2; road.position.set(-8, 0.0, 0);
  road.receiveShadow = true; g.add(road);
  var lineMat = csStd(0x9aa0a4, 0.6);
  [-3.05, 3.05].forEach(function (z) { csBox(g, 150, 0.012, 0.14, lineMat, -8, 0.012, z); });
  var dashGeo = new THREE.BoxGeometry(1.7, 0.012, 0.15);
  var dashes = new THREE.InstancedMesh(dashGeo, csStd(0xb8b4a2, 0.6), 34);
  var dummy = new THREE.Object3D();
  for (i = 0; i < 34; i++) {
    dummy.position.set(-74 + i * 4.4, 0.012, 0); dummy.rotation.set(0, 0, 0); dummy.updateMatrix();
    dashes.setMatrixAt(i, dummy.matrix);
  }
  dashes.receiveShadow = true; dashes.frustumCulled = false; g.add(dashes);
  /* puddles (specular, catch headlamp + lightning) */
  csState.puddleMat = new THREE.MeshStandardMaterial({ color: 0x24344a, roughness: 0.05, metalness: 0.62, transparent: true, opacity: 0.92 });
  csInst(g, new THREE.CircleGeometry(0.5, 18), csState.puddleMat,
    [[-16, 1.8, 2.6], [-6, -1.6, 1.9], [1.5, 2.1, 2.2], [7, -1.9, 1.6], [4.8, -8.5, 1.1],
     [3.3, -15, 1.3], [4.9, -20.5, 1.0], [-2.8, 4.6, 1.7], [10, 1.4, 2.0], [4.1, -11.8, 1.5],
     [3.8, -18.2, 1.2], [4.3, -22.8, 1.35], [-3.5, -9.5, 1.8], [11.5, -13.5, 1.6], [0.5, -6.8, 1.3]]
      .map(function (p) { return { p: [p[0], 0.016, p[1]], r: [-Math.PI / 2, 0, 0], s: [p[2], p[2] * 0.62, 1] }; }));
  /* reflector posts along the road */
  var postList = [], refList = [];
  for (i = 0; i < 9; i++) {
    var px = -44 + i * 11;
    postList.push({ p: [px, 0.42, -3.75] }, { p: [px + 5.5, 0.42, 3.75] });
    refList.push({ p: [px, 0.78, -3.7] }, { p: [px + 5.5, 0.78, 3.7] });
  }
  csInst(g, new THREE.BoxGeometry(0.09, 0.85, 0.09), csStd(0x6d7276, 0.7), postList);
  csInst(g, new THREE.BoxGeometry(0.13, 0.1, 0.05),
    csStd(0x8c2a22, 0.4, { emissive: 0x5a140c, emissiveIntensity: 0.7 }), refList);
  /* grass tufts (instanced crossed cards) */
  var tuftMat = new THREE.MeshStandardMaterial({ map: T.grass, transparent: true, alphaTest: 0.32, side: THREE.DoubleSide, roughness: 1, color: 0xa8b490 });
  var tufts = new THREE.InstancedMesh(new THREE.PlaneGeometry(0.85, 0.55), tuftMat, 920);
  for (i = 0; i < 920; i++) {
    var side = csRnd() < 0.5 ? -1 : 1, pick = csRnd();
    if (pick < 0.34) dummy.position.set(4 + side * csRR(1.15, 3.6), 0.24, csRR(-23.6, -4.6));
    else if (pick < 0.5) dummy.position.set(csRR(-13, 20), 0.24, csRR(-25.9, -23.9)); /* facade base */
    else if (pick < 0.62) dummy.position.set(csRR(-14.5, 20.5), 0.24, csRR(-6.6, -4.5)); /* wall + gate */
    else dummy.position.set(csRR(-52, 42), 0.24, side * csRR(3.7, 9.5) + (side < 0 ? csRR(-7, 0) : 0));
    dummy.rotation.set(0, csRnd() * Math.PI, 0);
    var sc = csRR(0.75, 1.6); dummy.scale.set(sc, sc, sc); dummy.updateMatrix();
    tufts.setMatrixAt(i, dummy.matrix);
  }
  dummy.scale.set(1, 1, 1); dummy.frustumCulled = false; g.add(tufts);
  /* trees: instanced trunks + canopy blobs (wind sway in csApplyFrame);
     bare dead trees keep real branch meshes so their crowns can creak-sway */
  csState.trees = [];
  csState.canopyData = [];
  csState.branchData = [];
  var trunkMat = csStd(0x2e241b, 1);
  var trunkList = [], canopyCols = [0x16241a, 0x1b2c1e, 0x122016, 0x1e2a18];
  function tree(x, z, s, dead) {
    var lean = csRR(-0.05, 0.05);
    trunkList.push({ p: [x, 1.7 * s, z], r: [0, csRnd() * 3, lean], s: [s, s, s] });
    var pivot = [x - lean * 3.2 * s, 3.3 * s, z], phase = csRnd() * 6.28;
    if (dead) { /* branch segments instanced as one mesh, swayed per-frame */
      for (var b = 0; b < 6; b++) {
        var a = b / 6 * Math.PI * 2 + csRR(-0.4, 0.4);
        var mx = Math.cos(a) * csRR(0.9, 1.6) * s, my = csRR(0.8, 1.7) * s, mz = Math.sin(a) * csRR(0.9, 1.6) * s;
        csState.branchData.push(
          { px: pivot[0], py: pivot[1], pz: pivot[2], phase: phase,
            ax: 0, ay: -0.15, az: 0, bx: mx, by: my, bz: mz, r: 0.045 * s },
          { px: pivot[0], py: pivot[1], pz: pivot[2], phase: phase,
            ax: mx, ay: my, az: mz,
            bx: mx + Math.cos(a + 0.55) * csRR(0.6, 1.0) * s, by: my + csRR(0.55, 1.05) * s,
            bz: mz + Math.sin(a + 0.55) * csRR(0.6, 1.0) * s, r: 0.024 * s },
          { px: pivot[0], py: pivot[1], pz: pivot[2], phase: phase,
            ax: mx * 0.62, ay: my * 0.62, az: mz * 0.62,
            bx: mx * 0.62 + Math.cos(a - 0.7) * 0.55 * s, by: my * 0.62 + csRR(0.5, 0.9) * s,
            bz: mz * 0.62 + Math.sin(a - 0.7) * 0.55 * s, r: 0.018 * s });
      }
    } else {
      for (var c = 0; c < 4; c++) {
        csState.canopyData.push({
          px: pivot[0], py: pivot[1], pz: pivot[2], phase: phase,
          ox: csRR(-0.9, 0.9) * s, oy: csRR(0.2, 1.25) * s, oz: csRR(-0.9, 0.9) * s,
          r: csRR(1.15, 1.7) * s, sy: csRR(0.78, 0.95), col: canopyCols[c % 4]
        });
      }
    }
  }
  var treeSpots = [
    [-30, -6.5, 1.25], [-21, -7.5, 1.05], [-13, -6.2, 1.35], [-6.5, -8.5, 1.0], [12.5, -7, 1.2],
    [20, -6.4, 1.05], [28, -8, 1.3], [-26, 6.8, 1.15], [-17, 7.6, 1.3], [-9, 6.6, 1.0],
    [3.2, 8.8, 1.2], [9, 6.8, 1.05], [17, 7.8, 1.25], [25, 6.6, 1.1], [-36, -5.8, 1.1],
    [34, 6.2, 1.2], [-6.5, -14, 1.15], [14.5, -12.5, 1.05], [-4, -19, 1.2], [12, -20, 1.1],
    [-9.5, -24, 1.0], [18.5, -23, 1.15]
  ];
  treeSpots.forEach(function (p) { tree(p[0], p[1], p[2], false); });
  tree(-8.5, -21.5, 1.3, true);    /* dead trees haunting the garden */
  tree(16.8, -19.5, 1.1, true);
  tree(-2.2, -16.5, 0.95, true);
  tree(10.8, -15.8, 0.85, true);
  tree(-11, 5.6, 0.95, true);
  tree(7.5, -24.6, 0.8, true);     /* gaunt sapling by the portico */
  csInst(g, new THREE.CylinderGeometry(0.13, 0.25, 3.4, 7), trunkMat, trunkList, true);
  /* matrices filled by csApplyFrame (sway); zero-scale until first frame */
  csState.branches = csInst(g, new THREE.CylinderGeometry(1, 0.82, 1, 6), trunkMat,
    csState.branchData.map(function (b) { return { p: [b.px, b.py, b.pz], s: [0, 0, 0] }; }), true);
  csState.canopy = csInst(g, new THREE.SphereGeometry(1, 12, 9),
    new THREE.MeshStandardMaterial({ color: 0x8f9c86, roughness: 1 }),
    csState.canopyData.map(function (b) {
      return { p: [b.px + b.ox, b.py + b.oy, b.pz + b.oz], s: [b.r, b.r * b.sy, b.r], c: b.col };
    }), true);
  /* boundary wall + iron gate at z=-5.5, gap at path x=4 */
  var wallMat = new THREE.MeshStandardMaterial({ map: T.plaster, color: 0x7e7668, roughness: 0.98 });
  csBox(g, 17.4, 1.5, 0.4, wallMat, -6.1, 0.75, -5.5);
  csBox(g, 15.4, 1.5, 0.4, wallMat, 13.3, 0.75, -5.5);
  csBox(g, 17.4, 0.16, 0.56, csStd(0x4c4a44, 0.9), -6.1, 1.56, -5.5);
  csBox(g, 15.4, 0.16, 0.56, csStd(0x4c4a44, 0.9), 13.3, 1.56, -5.5);
  var ironMat = csStd(0x22262b, 0.55, { metalness: 0.55 });
  [2.55, 5.45].forEach(function (px) { /* gate pillars */
    csBox(g, 0.62, 2.5, 0.62, wallMat, px, 1.25, -5.5);
    csBox(g, 0.8, 0.2, 0.8, csStd(0x57534a, 0.9), px, 2.6, -5.5);
    csSph(g, 0.21, csStd(0x6a655a, 0.9), px, 2.9, -5.5);
  });
  var sign = csPlane(g, 1.7, 0.64, new THREE.MeshStandardMaterial({ map: T.sign, roughness: 0.85 }), 1.55, 1.35, -5.24);
  sign.rotation.z = -0.045;
  function gateLeaf(hingeX, dir) {
    var leaf = csGroup(g, hingeX, 0, -5.5);
    var bars = [], finials = [];
    for (var b = 0; b < 7; b++) {
      bars.push({ p: [dir * (0.18 + b * 0.19), 1.02, 0] });
      finials.push({ p: [dir * (0.18 + b * 0.19), 2.04, 0], s: [1, b % 2 ? 0.72 : 1.15, 1] });
    }
    csInst(leaf, new THREE.CylinderGeometry(0.022, 0.022, 1.85, 6), ironMat, bars);
    csInst(leaf, new THREE.ConeGeometry(0.048, 0.2, 6), ironMat, finials);
    csBox(leaf, 1.36, 0.07, 0.05, ironMat, dir * 0.68, 1.78, 0);
    csBox(leaf, 1.36, 0.07, 0.05, ironMat, dir * 0.68, 0.34, 0);
    csBox(leaf, 1.5, 0.06, 0.045, ironMat, dir * 0.68, 1.06, 0, 0, 0, dir * 0.62);
    var scroll = new THREE.Mesh(new THREE.TorusGeometry(0.21, 0.024, 7, 20), ironMat);
    scroll.position.set(dir * 0.68, 1.42, 0); leaf.add(scroll);
    var scroll2 = new THREE.Mesh(new THREE.TorusGeometry(0.12, 0.02, 7, 16), ironMat);
    scroll2.position.set(dir * 0.68, 0.72, 0); leaf.add(scroll2);
    return leaf;
  }
  var gateL = gateLeaf(2.9, 1); gateL.rotation.y = 0.62;     /* left leaf hangs ajar, inward */
  csState.gateLeaf = gateLeaf(5.1, -1);                        /* right leaf swings in wind */
  /* rusty chain + padlock dangling from the swinging leaf */
  csTube(csState.gateLeaf, -1.28, 1.55, 0.05, -1.05, 1.28, 0.12, 0.018, ironMat);
  csTube(csState.gateLeaf, -1.05, 1.28, 0.12, -0.82, 1.5, 0.05, 0.018, ironMat);
  csBox(csState.gateLeaf, 0.11, 0.14, 0.05, csStd(0x6e5a30, 0.5, { metalness: 0.65 }), -1.05, 1.16, 0.12, 0, 0, 0.2);
  /* iron fence on the boundary wall + side fences running to the house */
  var pickets = [], px2, pz2;
  for (px2 = -14.6; px2 < 2.45; px2 += 0.44) if (csRnd() > 0.07) pickets.push({ p: [px2, 1.92, -5.5], r: [0, 0, csRR(-0.03, 0.03)] });
  for (px2 = 5.65; px2 < 20.9; px2 += 0.44) if (csRnd() > 0.07) pickets.push({ p: [px2, 1.92, -5.5], r: [0, 0, csRR(-0.03, 0.03)] });
  for (pz2 = -6.0; pz2 > -23.5; pz2 -= 0.5) {
    if (csRnd() > 0.1) pickets.push({ p: [-14.8, 1.18, pz2], r: [csRR(-0.03, 0.03), 0, 0] });
    if (csRnd() > 0.1) pickets.push({ p: [21.0, 1.18, pz2], r: [csRR(-0.03, 0.03), 0, 0] });
  }
  csInst(g, new THREE.CylinderGeometry(0.02, 0.02, 0.78, 5), ironMat, pickets);
  csBox(g, 17.2, 0.05, 0.04, ironMat, -6.1, 2.14, -5.5);
  csBox(g, 15.2, 0.05, 0.04, ironMat, 13.3, 2.14, -5.5);
  csBox(g, 0.36, 0.82, 18.2, wallMat, -14.8, 0.41, -14.6);
  csBox(g, 0.36, 0.82, 18.2, wallMat, 21.0, 0.41, -14.6);
  csBox(g, 0.04, 0.05, 18.2, ironMat, -14.8, 1.42, -14.6);
  csBox(g, 0.04, 0.05, 18.2, ironMat, 21.0, 1.42, -14.6);
  /* stone path from gate to steps */
  var path = new THREE.Mesh(new THREE.PlaneGeometry(2.3, 18.4),
    new THREE.MeshStandardMaterial({ map: T.stone, color: 0xa9aea4, roughness: 0.42, metalness: 0.08 }));
  path.rotation.x = -Math.PI / 2; path.position.set(4, 0.014, -14.7);
  path.receiveShadow = true; g.add(path);
  var slabs = [];
  for (var pz3 = -6.4; pz3 > -23.4; pz3 -= 0.98) {
    [-0.52, 0.52].forEach(function (off) {
      if (csRnd() < 0.09) return;                            /* missing slab, mud below */
      slabs.push({
        p: [4 + off + csRR(-0.05, 0.05), 0.035 + csRR(0, 0.02), pz3 + csRR(-0.05, 0.05)],
        r: [csRR(-0.045, 0.045), csRR(-0.05, 0.05), csRR(-0.04, 0.04)],
        c: [0x64685f, 0x555a52, 0x6e7268, 0x4c514a][(csRnd() * 4) | 0]
      });
    });
  }
  csInst(g, new THREE.BoxGeometry(0.96, 0.055, 0.88),
    new THREE.MeshStandardMaterial({ color: 0x9aa096, roughness: 0.5, metalness: 0.06 }), slabs);
  /* overgrown garden: instanced bushes choking wall, path and facade */
  var bushes = [], bushCols = [0x18281a, 0x1e301e, 0x14200f, 0x24351f];
  function bush(x, z, r) {
    bushes.push({ p: [x, r * 0.52, z], r: [0, csRnd() * 3.14, 0],
      s: [r, r * csRR(0.55, 0.8), r * csRR(0.8, 1.05)], c: bushCols[(csRnd() * 4) | 0] });
  }
  for (i = 0; i < 15; i++) bush(csRR(-13.5, 20), csRR(-6.7, -6.05), csRR(0.5, 1.05));
  for (i = 0; i < 13; i++) {
    var bx2 = csRR(-11.5, 19.5);
    if (bx2 > 1.2 && bx2 < 6.8) bx2 += 7;                    /* keep the steps clear */
    bush(bx2, csRR(-25.6, -24.7), csRR(0.55, 1.15));
  }
  for (i = 0; i < 14; i++) bush(4 + (csRnd() < 0.5 ? -1 : 1) * csRR(1.7, 3.1), csRR(-22.5, -7), csRR(0.45, 0.95));
  bush(2.1, -6.3, 0.85); bush(5.95, -6.3, 0.95); bush(-8.5, -20.6, 0.8); bush(16.8, -18.6, 0.75);
  csInst(g, new THREE.SphereGeometry(1, 11, 8),
    new THREE.MeshStandardMaterial({ color: 0x87927c, roughness: 1 }), bushes, true);
  var bushLeaves = [];
  bushes.forEach(function (b) {
    for (var li = 0; li < 4; li++)
      bushLeaves.push({ p: [b.p[0] + csRR(-0.7, 0.7) * b.s[0], b.p[1] + csRR(0.1, 0.75) * b.s[0],
        b.p[2] + csRR(-0.7, 0.7) * b.s[0]], r: [csRR(-0.7, 0.7), csRnd() * 3.14, csRR(-0.5, 0.5)],
        s: [csRR(1.1, 2.0), csRR(1.1, 2.0), 1] });
  });
  csInst(g, new THREE.PlaneGeometry(0.62, 0.62),
    new THREE.MeshStandardMaterial({ map: T.leaf, transparent: true, alphaTest: 0.3,
      side: THREE.DoubleSide, roughness: 1, color: 0x8fa07c }), bushLeaves);
  /* fallen dead branch across the garden edge */
  var branchMat = csStd(0x2e241b, 1);
  csTube(g, 1.15, 0.1, -13.2, 2.45, 0.16, -12.1, 0.055, branchMat);
  csTube(g, 1.9, 0.14, -12.6, 2.7, 0.3, -13.3, 0.03, branchMat);
  csTube(g, 1.5, 0.12, -12.9, 1.35, 0.42, -11.9, 0.026, branchMat);
  /* low drifting ground-fog sheets */
  csState.fogPlanes = [];
  var fogMat = new THREE.MeshBasicMaterial({ color: 0x8fa3c0, transparent: true, opacity: 0.055, depthWrite: false, side: THREE.DoubleSide });
  for (i = 0; i < 7; i++) {
    var fp = csPlane(g, csRR(16, 30), csRR(5, 9), fogMat, csRR(-26, 26), csRR(0.35, 0.8), csRR(-24, 6), -Math.PI / 2, 0, csRnd() * 3);
    fp.receiveShadow = false; fp.userData.baseX = fp.position.x; fp.userData.ph = csRnd() * 6.28;
    csState.fogPlanes.push(fp);
  }
  csState.fogSprites = [];
  csState.fogSpriteMat = new THREE.SpriteMaterial({ map: T.glow, color: 0x93a7c4,
    transparent: true, opacity: 0.07, depthWrite: false });
  [[-9, -17, 26, 5.5], [9, -12, 24, 5], [4, -22.5, 30, 6], [-16, -6, 22, 4.5],
   [16, -20, 26, 5.5], [0, 2.5, 28, 4.5], [-6, -10, 20, 4], [13, -6.5, 20, 4.2],
   [4, -25.8, 26, 4.6]].forEach(function (f) {
    var sp = new THREE.Sprite(csState.fogSpriteMat);
    sp.scale.set(f[2], f[3], 1);
    sp.position.set(f[0], f[3] * 0.32, f[1]);
    sp.userData.baseX = f[0]; sp.userData.ph = csRnd() * 6.28;
    g.add(sp); csState.fogSprites.push(sp);
  });
}

/* -------- Chowdhury House: two-storey Victorian haunted bungalow -------- */
/* Front plane z=-27, centre x=4, plinth top y=0.9, portico columns z=-25.2 */
function csArchShape(w, h) {
  var s = new THREE.Shape(), r = w / 2;
  s.moveTo(-r, 0); s.lineTo(-r, h - r);
  s.absarc(0, h - r, r, Math.PI, 0, true);
  s.lineTo(r, 0); s.closePath();
  return s;
}
function csBuildFacade(g, T) {
  var plaster = new THREE.MeshStandardMaterial({ map: T.plaster, color: 0xb2a894, roughness: 0.97 });
  var plasterDark = new THREE.MeshStandardMaterial({ map: T.plaster, color: 0x716556, roughness: 0.98 });
  var trim = csStd(0x8d8271, 0.94);
  var trimDark = csStd(0x6e6656, 0.96);
  var woodDark = csStd(0x3d2c1e, 0.9);
  var woodMid = csStd(0x54402c, 0.9);
  var ironMat = csStd(0x22262b, 0.55, { metalness: 0.55 });
  var glassMat = new THREE.MeshStandardMaterial({ color: 0x0a111c, roughness: 0.16, metalness: 0.5, emissive: 0x0a1220, emissiveIntensity: 0.28 });
  var blackMat = new THREE.MeshBasicMaterial({ color: 0x010102 });

  /* main block + stone plinth (two floors: ground y0.9-4.6, first y4.6-9.4,
     matching the in-game mansion; balcony above the main entrance door) */
  var block = csBox(g, 32, 8.6, 12.5, plaster, 4, 5.2, -33.25);
  block.castShadow = true;
  var stoneMat = new THREE.MeshStandardMaterial({ map: T.stone, color: 0x9aa096, roughness: 0.95 });
  csBox(g, 33, 0.95, 13.4, stoneMat, 4, 0.45, -33.1);
  csBox(g, 33.2, 0.18, 13.6, trimDark, 4, 0.98, -33.1);
  var damp = csPlane(g, 32.6, 1.15, new THREE.MeshBasicMaterial({ color: 0x0d110d,
    transparent: true, opacity: 0.42, depthWrite: false }), 4, 0.52, -26.36);
  damp.receiveShadow = false;
  /* Victorian quoins on the front corners + dentil rows under the cornices */
  var quoins = [], dentils = [], qi, di;
  for (qi = 0; qi < 15; qi++) {
    var qy = 1.35 + qi * 0.56, qoff = qi % 2 ? 0.14 : -0.05;
    quoins.push({ p: [-11.88 + qoff, qy, -26.93] }, { p: [19.88 - qoff, qy, -26.93] });
  }
  csInst(g, new THREE.BoxGeometry(0.72, 0.44, 0.2), trim, quoins);
  for (di = 0; di < 58; di++) {
    var dx = -11.6 + di * 0.55;
    dentils.push({ p: [dx, 8.92, -26.88] });
    if (dx < -5.9 || dx > 13.9) dentils.push({ p: [dx, 4.34, -26.88] });
  }
  csInst(g, new THREE.BoxGeometry(0.24, 0.3, 0.2), trimDark, dentils);
  /* side return wings, slightly lower and set back */
  csBox(g, 5.5, 6.4, 10, plasterDark, -13.4, 4.1, -34.5);
  csBox(g, 5.5, 6.4, 10, plasterDark, 21.4, 4.1, -34.5);
  /* cornices */
  csBox(g, 32.7, 0.34, 13.2, trim, 4, 4.62, -33.25);
  csBox(g, 32.9, 0.42, 13.4, trim, 4, 9.42, -33.25);
  csBox(g, 32.4, 0.2, 12.9, trimDark, 4, 9.08, -33.25);
  /* roof: two broken-tile slabs + ridge + chimney */
  var roofMat = new THREE.MeshStandardMaterial({ map: T.roof, color: 0x8d8578, roughness: 0.95 });
  var roofF = csBox(g, 33.4, 0.16, 8.6, roofMat, 4, 10.85, -30.1, 0.42, 0, 0);
  var roofB = csBox(g, 33.4, 0.16, 8.6, roofMat, 4, 10.85, -36.4, -0.42, 0, 0);
  roofF.castShadow = roofB.castShadow = true;
  csBox(g, 33.4, 0.3, 0.5, trimDark, 4, 12.32, -33.25);
  csBox(g, 1.1, 2.6, 1.1, plasterDark, 14.5, 12.2, -34.5);
  csBox(g, 1.4, 0.24, 1.4, trimDark, 14.5, 13.55, -34.5);
  csBox(g, 1.0, 1.7, 1.0, plasterDark, -6.5, 11.9, -35.5, 0, 0, 0.04);
  csCyl(g, 0.17, 0.21, 0.62, csStd(0x6e4a38, 0.95), 14.28, 13.95, -34.5, 0, 0, 0, 10);
  csCyl(g, 0.17, 0.21, 0.62, csStd(0x6e4a38, 0.95), 14.74, 13.9, -34.5, 0, 0, 0.16, 10);
  csCyl(g, 0.16, 0.2, 0.55, csStd(0x62422f, 0.95), -6.5, 12.95, -35.5, 0, 0, -0.1, 10);
  /* slipped + missing tiles scattered over the front slope (instanced) */
  var roofPatches = [], rpi;
  for (rpi = 0; rpi < 64; rpi++) {
    var sAlong = csRR(-3.7, 3.7), hole = csRnd() < 0.55;
    roofPatches.push({
      p: [4 + csRR(-15.8, 15.8), 10.85 - sAlong * 0.408 + 0.1, -30.1 + sAlong * 0.913 + 0.045],
      r: [0.42, 0, hole ? 0 : csRR(-0.35, 0.35)],
      s: [csRR(0.7, 1.5), 1, csRR(0.8, 1.6)],
      c: hole ? 0x0e0d12 : [0x5d4c3e, 0x4c4038, 0x3f4a34][(csRnd() * 3) | 0]
    });
  }
  csInst(g, new THREE.BoxGeometry(0.56, 0.05, 0.72),
    new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.97 }), roofPatches);
  var ridgeTiles = [];
  for (rpi = 0; rpi < 58; rpi++) {
    if (csRnd() < 0.12) continue;                            /* gaps in the ridge */
    ridgeTiles.push({ p: [-11.8 + rpi * 0.56, 12.5, -33.25],
      r: [0, 0, csRnd() < 0.2 ? csRR(-0.22, 0.22) : 0] });
  }
  csInst(g, new THREE.BoxGeometry(0.5, 0.17, 0.58), trimDark, ridgeTiles);
  /* two gabled dormers, one boarded, one with a broken pane */
  [-7, 15].forEach(function (dx2, dIdx) {
    var dorm = csGroup(g, dx2, 9.85, -28.75);
    csBox(dorm, 1.35, 1.55, 1.15, plasterDark, 0, 0.72, 0);
    csBox(dorm, 0.95, 0.09, 1.45, roofMat, -0.36, 1.72, 0, 0, 0, 0.62);
    csBox(dorm, 0.95, 0.09, 1.45, roofMat, 0.36, 1.72, 0, 0, 0, -0.62);
    var dWin = csPlane(dorm, 0.72, 1.05, glassMat, 0, 0.78, 0.59);
    dWin.receiveShadow = false;
    csBox(dorm, 0.86, 0.09, 0.06, trimDark, 0, 1.35, 0.6);
    csBox(dorm, 0.86, 0.09, 0.06, trimDark, 0, 0.2, 0.6);
    if (dIdx === 0) {
      csBox(dorm, 1.05, 0.2, 0.05, woodMid, 0, 0.95, 0.64, 0, 0, 0.42);
      csBox(dorm, 1.05, 0.2, 0.05, woodDark, 0, 0.55, 0.64, 0, 0, -0.3);
    } else {
      var dCrack = csPlane(dorm, 0.66, 0.66, new THREE.MeshBasicMaterial({ map: T.crack,
        transparent: true, depthWrite: false }), 0.05, 0.85, 0.61);
      dCrack.receiveShadow = false;
    }
  });
  /* sagging gutter + downpipes, one snapped */
  csTube(g, -12, 9.52, -26.52, 4, 9.4, -26.52, 0.07, ironMat);
  csTube(g, 4, 9.4, -26.52, 20, 9.52, -26.52, 0.07, ironMat);
  csTube(g, 11.8, 9.44, -26.52, 13.1, 8.55, -26.35, 0.06, ironMat); /* torn length hanging */
  csTube(g, -11.55, 9.45, -26.6, -11.55, 1.1, -26.6, 0.055, ironMat);
  csTube(g, 19.55, 9.45, -26.6, 19.55, 4.6, -26.6, 0.055, ironMat);
  /* central pediment with broken circular vent */
  var pedShape = new THREE.Shape();
  pedShape.moveTo(-6.4, 0); pedShape.lineTo(6.4, 0); pedShape.lineTo(0, 2.1); pedShape.closePath();
  var ped = new THREE.Mesh(new THREE.ExtrudeGeometry(pedShape, { depth: 0.55, bevelEnabled: false }), plaster);
  ped.position.set(4, 9.62, -27.35); ped.castShadow = true; g.add(ped);
  var pedTrimL = csBox(g, 7.1, 0.24, 0.8, trim, 0.85, 10.72, -27.05, 0, 0, 0.316);
  var pedTrimR = csBox(g, 7.1, 0.24, 0.8, trim, 7.15, 10.72, -27.05, 0, 0, -0.316);
  pedTrimL.castShadow = pedTrimR.castShadow = true;
  var vent = new THREE.Mesh(new THREE.CircleGeometry(0.52, 20), blackMat);
  vent.position.set(4, 10.28, -26.78); g.add(vent);
  var ventRing = new THREE.Mesh(new THREE.TorusGeometry(0.52, 0.07, 8, 22), trim);
  ventRing.position.copy(vent.position); g.add(ventRing);
  for (var vi = 0; vi < 4; vi++) csBox(g, 0.95, 0.07, 0.05, woodDark, 4, 10.02 + vi * 0.18, -26.74, vi === 1 ? 0.5 : 0.08, 0, vi === 2 ? -0.35 : 0);

  /* portico: six columns, entablature, balcony above */
  var colX = [-5, -1.4, 2.2, 5.8, 9.4, 13];
  csInst(g, new THREE.BoxGeometry(0.78, 0.34, 0.78), trimDark,
    colX.map(function (cx) { return { p: [cx, 1.08, -25.2] }; }));
  csInst(g, new THREE.CylinderGeometry(0.25, 0.29, 3.05, 14), trim,
    colX.map(function (cx) { return { p: [cx, 2.78, -25.2] }; }), true);
  csInst(g, new THREE.CylinderGeometry(0.34, 0.27, 0.22, 14), trim,
    colX.map(function (cx) { return { p: [cx, 4.4, -25.2] }; }));
  csInst(g, new THREE.BoxGeometry(0.74, 0.2, 0.74), trim,
    colX.map(function (cx) { return { p: [cx, 4.6, -25.2] }; }));
  /* one column is cracked and banded with rusty iron straps */
  [1.7, 2.9].forEach(function (sy) {
    var strap = new THREE.Mesh(new THREE.TorusGeometry(0.295, 0.028, 7, 18), ironMat);
    strap.position.set(9.4, sy, -25.2); strap.rotation.x = Math.PI / 2; g.add(strap);
  });
  csBox(g, 19.6, 0.5, 0.9, trim, 4, 4.95, -25.2);           /* entablature */
  csBox(g, 19.9, 0.18, 1.1, trimDark, 4, 5.28, -25.2);
  csBox(g, 19.6, 0.22, 2.3, plasterDark, 4, 5.42, -26.05);  /* balcony slab */
  /* balustrade: rails + instanced balusters, a few missing/broken */
  csBox(g, 19.6, 0.11, 0.16, trim, 4, 6.42, -25.02);
  csBox(g, 19.6, 0.1, 0.14, trimDark, 4, 5.62, -25.02);
  [-5.72, 13.72].forEach(function (sx) {                    /* balcony side returns */
    csBox(g, 0.16, 0.11, 2.0, trim, sx, 6.42, -26.0);
    csBox(g, 0.14, 0.1, 2.0, trimDark, sx, 5.62, -26.0);
    csBox(g, 0.24, 0.95, 0.24, trim, sx, 5.98, -25.05);     /* newel posts */
    csSph(g, 0.15, trimDark, sx, 6.58, -25.05);
  });
  var balList = [], bx, bz;
  for (bx = -5.55; bx <= 13.55; bx += 0.235) {
    var broken = (bx > 6.9 && bx < 7.7) || (bx > -3.4 && bx < -3.0);
    balList.push({ p: [bx, broken ? 5.72 : 6.02, -25.02],
      r: [broken ? 0.5 : 0, 0, broken ? 0.35 : 0], s: [1, broken ? 0.42 : 1, 1] });
  }
  [-5.72, 13.72].forEach(function (sx) {
    for (bz = -26.85; bz <= -25.25; bz += 0.235) {
      var bBroken = sx > 0 && bz > -26.2 && bz < -25.8;
      balList.push({ p: [sx, bBroken ? 5.72 : 6.02, bz],
        r: [bBroken ? 0.45 : 0, 0, 0], s: [1, bBroken ? 0.42 : 1, 1] });
    }
  });
  var dummy = new THREE.Object3D();
  csInst(g, new THREE.CylinderGeometry(0.045, 0.065, 0.72, 7), trim, balList);
  /* stone corbels carrying the balcony slab */
  var corbels = [];
  for (bx = -5.2; bx <= 13.4; bx += 1.86)
    corbels.push({ p: [bx, 5.08, -25.55], r: [0.5, 0, 0] });
  csInst(g, new THREE.BoxGeometry(0.2, 0.55, 0.75), trimDark, corbels);
  /* fallen baluster chunk on the steps */
  csCyl(g, 0.05, 0.07, 0.5, trim, 5.6, 0.32, -23.9, Math.PI / 2.2, 0, 0.7, 7);

  /* entrance steps with cheek walls */
  for (var si = 0; si < 5; si++)
    csBox(g, 4.6, 0.18, 0.42, plasterDark, 4, 0.09 + si * 0.18, -23.75 - si * 0.34);
  csBox(g, 0.4, 0.55, 2.6, plasterDark, 1.55, 0.55, -24.5, -0.32, 0, 0);
  csBox(g, 0.4, 0.55, 2.6, plasterDark, 6.45, 0.55, -24.5, -0.32, 0, 0);

  /* arched windows with broken shutters / boards */
  function windowUnit(x, y, opts) {
    opts = opts || {};
    var w = 1.35, h = 2.5, grp = csGroup(g, x, y, -26.94);
    var frame = new THREE.Mesh(new THREE.ShapeGeometry(csArchShape(w + 0.3, h + 0.24)), trim);
    frame.position.set(0, -0.1, 0.0); grp.add(frame);
    var glass = new THREE.Mesh(new THREE.ShapeGeometry(csArchShape(w, h)), opts.glow ? csState.windowGlowMat : glassMat);
    glass.position.set(0, 0, 0.045); grp.add(glass);
    csBox(grp, 0.07, h - 0.5, 0.05, woodDark, 0, (h - 0.5) / 2, 0.08);
    csBox(grp, w - 0.1, 0.07, 0.05, woodDark, 0, h * 0.42, 0.08);
    csBox(grp, w - 0.1, 0.07, 0.05, woodDark, 0, h * 0.74, 0.08);
    csBox(grp, w + 0.5, 0.14, 0.3, trimDark, 0, -0.14, 0.1);       /* sill */
    /* damp streak under sill */
    var streak = csPlane(grp, w * 0.8, 1.15,
      new THREE.MeshBasicMaterial({ color: 0x14161a, transparent: true, opacity: 0.4, depthWrite: false }),
      0, -0.72, 0.02);
    streak.receiveShadow = false;
    if (opts.curtain) { /* torn curtain hanging inside the glass */
      var curt = csPlane(grp, w * 0.92, h * 0.94,
        new THREE.MeshStandardMaterial({ map: T.curtain, transparent: true, alphaTest: 0.35,
          side: THREE.DoubleSide, roughness: 1, color: 0xb8ac94 }),
        opts.curtainSide || 0, h * 0.5, 0.058);
      curt.receiveShadow = false;
    }
    if (opts.broken) { /* jagged black hole where the pane has fallen in */
      var holeShape = new THREE.Shape(), ha;
      for (ha = 0; ha <= 9; ha++) {
        var ang = ha / 9 * Math.PI * 2, rad = (ha % 2 ? 0.3 : 0.46) * (opts.broken === 2 ? 1.25 : 1);
        var hx = Math.cos(ang) * rad * 0.82 + 0.14, hy = Math.sin(ang) * rad + 1.5;
        if (ha === 0) holeShape.moveTo(hx, hy); else holeShape.lineTo(hx, hy);
      }
      var hole = new THREE.Mesh(new THREE.ShapeGeometry(holeShape), blackMat);
      hole.position.z = 0.066; grp.add(hole);
    }
    function shutter(side, mode) {
      if (mode === 'gone') return null;                      /* torn off long ago */
      var hinge = csGroup(grp, side * (w / 2 + 0.06), 0, 0.12);
      var panel = csBox(hinge, 0.62, 2.12, 0.045,
        new THREE.MeshStandardMaterial({ map: T.shutter, roughness: 0.95, color: 0xa89880 }),
        side * 0.31, h / 2 - 0.12, 0);
      panel.castShadow = true;
      if (mode === 'open') hinge.rotation.y = -side * 2.45;
      else if (mode === 'ajar') hinge.rotation.y = -side * 0.85;
      else if (mode === 'hanging') { hinge.rotation.y = -side * 0.4; hinge.rotation.z = side * 0.34; }
      else if (mode === 'shut') hinge.rotation.y = -side * 0.06;
      return hinge;
    }
    shutter(-1, opts.left || 'open');
    shutter(1, opts.right || 'ajar');
    if (opts.boarded) {
      csBox(grp, 1.9, 0.24, 0.06, woodMid, 0, 0.65, 0.22, 0, 0, 0.38);
      csBox(grp, 1.9, 0.24, 0.06, woodDark, 0, 1.35, 0.22, 0, 0, -0.3);
      csBox(grp, 1.7, 0.22, 0.06, woodMid, 0, 1.95, 0.22, 0, 0, 0.14);
      csBox(grp, 0.22, 2.3, 0.055, woodDark, -0.42, 1.25, 0.24, 0, 0, 0.06);
    }
    if (opts.cracked) { /* radial crack star on the glass */
      var crack = csPlane(grp, 0.95, 0.95, new THREE.MeshBasicMaterial({ map: T.crack,
        transparent: true, depthWrite: false }), 0.16, 1.55, 0.07);
      crack.receiveShadow = false;
    }
    return grp;
  }
  csState.windowGlowMat = new THREE.MeshStandardMaterial({
    color: 0x1a140c, roughness: 0.3, emissive: 0xff9a3c, emissiveIntensity: 0
  });
  /* ground floor (y = sill base) */
  windowUnit(-9.6, 1.55, { left: 'hanging', right: 'open', cracked: true, broken: 1 });
  windowUnit(-6.2, 1.55, { left: 'shut', right: 'ajar', curtain: true, curtainSide: -0.14 });
  windowUnit(-2.6, 1.55, { left: 'open', right: 'gone', boarded: true, broken: 2 });
  windowUnit(10.6, 1.55, { left: 'ajar', right: 'hanging', cracked: true, curtain: true, curtainSide: 0.16 });
  windowUnit(14.0, 1.55, { left: 'gone', right: 'shut', curtain: true });
  windowUnit(17.4, 1.55, { left: 'open', right: 'open', boarded: true, broken: 1 });
  /* upper floor */
  windowUnit(-9.6, 5.85, { left: 'ajar', right: 'hanging', broken: 2 });
  windowUnit(-6.2, 5.85, { left: 'shut', right: 'shut', cracked: true, curtain: true, curtainSide: 0.12 });
  windowUnit(-2.6, 5.85, { left: 'gone', right: 'ajar', boarded: true });
  windowUnit(10.6, 5.85, { left: 'open', right: 'ajar', glow: true, curtain: true, curtainSide: -0.2 });
  windowUnit(14.0, 5.85, { left: 'hanging', right: 'gone', boarded: true, broken: 1 });
  windowUnit(17.4, 5.85, { left: 'ajar', right: 'shut', curtain: true, curtainSide: -0.1 });
  csState.windowGlowLight = new THREE.PointLight(0xff9a3c, 0, 9, 1.8);
  csState.windowGlowLight.position.set(10.6, 7.0, -25.6); g.add(csState.windowGlowLight);
  /* balcony door (upper centre, behind balustrade) */
  var bDoor = csGroup(g, 4, 5.53, -26.94);
  var bFrame = new THREE.Mesh(new THREE.ShapeGeometry(csArchShape(1.7, 2.9)), trim);
  bFrame.position.set(0, -0.08, 0); bDoor.add(bFrame);
  var bGlass = new THREE.Mesh(new THREE.ShapeGeometry(csArchShape(1.42, 2.72)), glassMat);
  bGlass.position.set(0, 0, 0.045); bDoor.add(bGlass);
  csBox(bDoor, 0.08, 2.5, 0.05, woodDark, 0, 1.25, 0.08);
  csBox(bDoor, 1.3, 0.08, 0.05, woodDark, 0, 1.5, 0.08);
  var bCurt = csPlane(bDoor, 1.15, 2.45, new THREE.MeshStandardMaterial({ map: T.curtain,
    transparent: true, alphaTest: 0.35, side: THREE.DoubleSide, roughness: 1, color: 0xa99c82 }),
    0.14, 1.32, 0.058);
  bCurt.receiveShadow = false;
  var bShut = csGroup(bDoor, -0.78, 0, 0.12); bShut.rotation.y = 2.2; bShut.rotation.z = 0.16;
  csBox(bShut, 0.62, 2.3, 0.045, new THREE.MeshStandardMaterial({ map: T.shutter,
    roughness: 0.95, color: 0xa89880 }), -0.31, 1.3, 0);

  /* grand double front door on pivots, fanlight above, black interior */
  csBox(g, 0.34, 3.5, 0.34, trim, 3.02, 2.65, -26.9);
  csBox(g, 0.34, 3.5, 0.34, trim, 4.98, 2.65, -26.9);
  csBox(g, 2.5, 0.36, 0.4, trim, 4, 4.52, -26.9);
  var fanShape = new THREE.Shape();
  fanShape.absarc(0, 0, 0.82, 0, Math.PI, false); fanShape.closePath();
  var fan = new THREE.Mesh(new THREE.ShapeGeometry(fanShape), glassMat);
  fan.position.set(4, 4.02, -26.93); g.add(fan);
  var fanRing = new THREE.Mesh(new THREE.TorusGeometry(0.82, 0.06, 8, 24, Math.PI), trim);
  fanRing.position.copy(fan.position); g.add(fanRing);
  for (var fi = 0; fi < 5; fi++) {
    var fa = fi / 4 * Math.PI;
    csBox(g, 0.045, 0.8, 0.04, woodDark, 4 + Math.cos(fa) * 0.4, 4.02 + Math.sin(fa) * 0.4, -26.9, 0, 0, fa - Math.PI / 2);
  }
  /* doorway darkness + interior shell Arif steps into */
  csBox(g, 1.9, 3.3, 0.1, blackMat, 4, 2.55, -27.06);
  var inMat = csStd(0x0c0d10, 1);
  csBox(g, 6.4, 0.12, 5.4, inMat, 4, 0.86, -29.6);            /* interior floor */
  csBox(g, 6.4, 4.4, 0.2, inMat, 4, 3.0, -32.2);              /* back wall */
  csBox(g, 0.2, 4.4, 5.4, inMat, 0.9, 3.0, -29.6);
  csBox(g, 0.2, 4.4, 5.4, inMat, 7.1, 3.0, -29.6);
  csBox(g, 6.4, 0.2, 5.4, inMat, 4, 5.1, -29.6);
  /* faint far doorway silhouette inside */
  csBox(g, 1.1, 2.5, 0.06, new THREE.MeshBasicMaterial({ color: 0x05070c }), 5.6, 2.15, -32.05);
  csState.interiorLight = new THREE.PointLight(0x5a76a8, 0, 7, 1.7);
  csState.interiorLight.position.set(4, 2.9, -29.4); g.add(csState.interiorLight);
  function doorLeaf(hingeX, dir) {
    var pivot = csGroup(g, hingeX, 0.92, -27.0);
    var leaf = csGroup(pivot, dir * 0.39, 0, 0);
    var slab = csBox(leaf, 0.78, 3.08, 0.09, woodDark, 0, 1.54, 0);
    slab.castShadow = true;
    [2.42, 1.55, 0.68].forEach(function (py) { /* raised panels */
      csBox(leaf, 0.56, 0.68, 0.045, woodMid, 0, py, 0.062);
      csBox(leaf, 0.44, 0.54, 0.03, woodDark, 0, py, 0.085);
    });
    csBox(leaf, 0.78, 0.14, 0.11, ironMat, 0, 0.1, 0.01);    /* kick plate */
    var knob = csSph(leaf, 0.055, csStd(0x8a6f34, 0.35, { metalness: 0.8 }), -dir * 0.3, 1.12, 0.11);
    knob.castShadow = false;
    csCyl(leaf, 0.028, 0.028, 0.1, ironMat, -dir * 0.3, 1.12, 0.05, Math.PI / 2, 0, 0, 8);
    var ring = new THREE.Mesh(new THREE.TorusGeometry(0.085, 0.016, 8, 18), ironMat);
    ring.position.set(-dir * 0.3, 0.94, 0.1); ring.rotation.x = 0.25; leaf.add(ring);
    var studs = [];
    for (var st = 0; st < 9; st++) studs.push({ p: [dir * 0.33, 0.35 + st * 0.32, 0.055] });
    csInst(leaf, new THREE.SphereGeometry(0.022, 7, 6), ironMat, studs);
    return pivot;
  }
  csState.doorL = doorLeaf(3.22, 1);
  csState.doorR = doorLeaf(4.78, -1);
  /* porch lantern, long dead, hanging crooked by the door */
  var lant = csGroup(g, 2.35, 3.6, -26.55); lant.rotation.z = 0.13;
  csCyl(lant, 0.016, 0.016, 0.5, ironMat, 0, 0.28, 0, 0, 0, 0, 6);
  csBox(lant, 0.24, 0.06, 0.24, ironMat, 0, 0.02, 0);
  csBox(lant, 0.19, 0.3, 0.19, new THREE.MeshStandardMaterial({ color: 0x2a2418, roughness: 0.3, emissive: 0x000000 }), 0, -0.17, 0);
  csBox(lant, 0.24, 0.05, 0.24, ironMat, 0, -0.34, 0);
  var lant2 = csGroup(g, 5.68, 3.42, -26.55); lant2.rotation.z = -0.42; /* smashed twin */
  csCyl(lant2, 0.014, 0.014, 0.34, ironMat, 0, 0.2, 0, 0, 0, 0.3, 6);
  csBox(lant2, 0.22, 0.05, 0.22, ironMat, 0, 0.0, 0);
  csBox(lant2, 0.17, 0.2, 0.17, ironMat, 0.03, -0.14, 0, 0.2, 0, 0.35);
  /* cracked stone urns flanking the steps, one toppled */
  [[1.15, 0], [6.85, 1]].forEach(function (u) {
    var urn = csGroup(g, u[0], u[1] ? 0.3 : 0.92, -24.55);
    if (u[1]) urn.rotation.z = 1.85;
    csCyl(urn, 0.3, 0.17, 0.52, trimDark, 0, 0.28, 0, 0, 0, 0, 12);
    csCyl(urn, 0.34, 0.3, 0.1, trim, 0, 0.56, 0, 0, 0, 0, 12);
    csCyl(urn, 0.16, 0.2, 0.14, trimDark, 0, 0.02, 0, 0, 0, 0, 10);
    if (!u[1]) csSph(urn, 0.3, csStd(0x18281a, 1), 0, 0.72, 0, 1, 0.62, 1); /* dead shrub */
  });

  /* vines crawling up the facade + instanced leaves */
  var vineMat = csStd(0x2c2419, 1);
  var leafSpots = [];
  function vine(x0, topY, spread) {
    var pts = [], x = x0;
    for (var y = 0.2; y < topY; y += 0.55) {
      x += csRR(-spread, spread);
      pts.push(new THREE.Vector3(x, y, -26.86 + csRR(0, 0.1)));
      if (csRnd() < 0.75) leafSpots.push([x + csRR(-0.35, 0.35), y + csRR(-0.2, 0.3), -26.78]);
    }
    var curve = new THREE.CatmullRomCurve3(pts);
    var tube = new THREE.Mesh(new THREE.TubeGeometry(curve, 26, 0.035, 5), vineMat);
    g.add(tube);
    /* a side tendril */
    var mid = pts[Math.floor(pts.length * 0.55)];
    var pts2 = [mid.clone()];
    for (var s = 1; s <= 4; s++) {
      var p = mid.clone(); p.x += s * csRR(0.2, 0.42); p.y += s * csRR(0.12, 0.3); p.z += 0.04;
      pts2.push(p); leafSpots.push([p.x, p.y, -26.76]);
    }
    g.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts2), 12, 0.022, 5), vineMat));
  }
  vine(-11.2, 8.8, 0.3); vine(-7.9, 6.4, 0.36); vine(0.9, 5.6, 0.3);
  vine(7.6, 7.8, 0.34); vine(12.1, 6.0, 0.3); vine(18.9, 9.0, 0.3); vine(-4.4, 4.6, 0.26);
  var leafMat = new THREE.MeshStandardMaterial({ map: T.leaf, transparent: true, alphaTest: 0.3, side: THREE.DoubleSide, roughness: 1, color: 0x9db08a });
  var leaves = new THREE.InstancedMesh(new THREE.PlaneGeometry(0.62, 0.62), leafMat, leafSpots.length);
  leafSpots.forEach(function (p, idx) {
    dummy.position.set(p[0], p[1], p[2]);
    dummy.rotation.set(csRR(-0.4, 0.4), csRR(-0.5, 0.5), csRnd() * 3.14);
    var sc = csRR(0.8, 1.7); dummy.scale.set(sc, sc, sc); dummy.updateMatrix();
    leaves.setMatrixAt(idx, dummy.matrix);
  });
  dummy.scale.set(1, 1, 1); dummy.frustumCulled = false; g.add(leaves);
  /* rubble + fallen shutter + broken pot by the steps */
  var rubble = [];
  for (var ri = 0; ri < 18; ri++)
    rubble.push({ p: [csRR(-4, 12), 0.07, csRR(-24.7, -22.4)],
      r: [csRnd(), csRnd() * 3, csRnd()], s: [csRR(0.5, 1.5), csRR(0.4, 1), csRR(0.5, 1.3)],
      c: [0x5d584e, 0x6e675a, 0x4c4840, 0x7a7264][(csRnd() * 4) | 0] });
  csInst(g, new THREE.BoxGeometry(0.3, 0.2, 0.28),
    new THREE.MeshStandardMaterial({ color: 0x8f8a80, roughness: 1 }), rubble, true);
  var fallen = csGroup(g, 8.6, 0.06, -24.3); fallen.rotation.set(-Math.PI / 2.15, 0, 0.5);
  csBox(fallen, 0.62, 2.12, 0.045, new THREE.MeshStandardMaterial({ map: T.shutter,
    roughness: 0.95, color: 0x9a8a74 }), 0, 0.9, 0);
  csCyl(g, 0.3, 0.2, 0.42, csStd(0x6e4530, 0.95), 1.3, 0.21, -24.9, 0, 0, 1.35, 10);
}

/* ---------------- motorbike (forward = local +Z) -------------------------- */
function csBuildBike(g, T) {
  var bike = csGroup(g, -36, 0, 0.9);
  var lean = csGroup(bike, 0, 0, 0);            /* roll onto the side stand */
  var paint = new THREE.MeshStandardMaterial({ color: 0x6e1f24, roughness: 0.32, metalness: 0.35 });
  var chrome = new THREE.MeshStandardMaterial({ color: 0xb9c2c9, roughness: 0.24, metalness: 0.85 });
  var steel = csStd(0x565d63, 0.45, { metalness: 0.7 });
  var darkMetal = csStd(0x2b2f33, 0.55, { metalness: 0.55 });
  var rubber = csStd(0x141517, 0.95);
  var seatMat = csStd(0x1d1a18, 0.75);

  function wheel() {
    var w = csGroup(null, 0, 0, 0);
    var tyre = new THREE.Mesh(new THREE.TorusGeometry(0.265, 0.068, 10, 26), rubber);
    tyre.rotation.y = Math.PI / 2; tyre.castShadow = true; w.add(tyre);
    var rim = new THREE.Mesh(new THREE.TorusGeometry(0.205, 0.02, 8, 24), chrome);
    rim.rotation.y = Math.PI / 2; w.add(rim);
    var spokes = [];
    for (var s = 0; s < 10; s++) {
      var a = s / 10 * Math.PI * 2;
      spokes.push({ p: [0, Math.sin(a) * 0.1, Math.cos(a) * 0.1], r: [Math.PI / 2 - a, 0, 0] });
    }
    csInst(w, new THREE.CylinderGeometry(0.007, 0.007, 0.2, 5), chrome, spokes);
    csCyl(w, 0.045, 0.045, 0.09, darkMetal, 0, 0, 0, 0, 0, Math.PI / 2, 10);
    var disc = csCyl(w, 0.11, 0.11, 0.016, steel, -0.045, 0, 0, 0, 0, Math.PI / 2, 18);
    disc.castShadow = false;
    return w;
  }
  var wheelR = wheel(); wheelR.position.set(0, 0.333, -0.68); lean.add(wheelR);
  /* swingarm + rear shocks + chain */
  csTube(lean, -0.07, 0.36, -0.68, -0.07, 0.42, -0.08, 0.028, darkMetal);
  csTube(lean, 0.07, 0.36, -0.68, 0.07, 0.42, -0.08, 0.028, darkMetal);
  csTube(lean, -0.11, 0.4, -0.62, -0.12, 0.78, -0.34, 0.032, chrome);
  csTube(lean, 0.11, 0.4, -0.62, 0.12, 0.78, -0.34, 0.032, chrome);
  csTube(lean, 0.085, 0.38, -0.66, 0.085, 0.4, -0.02, 0.02, csStd(0x191b1d, 0.7, { metalness: 0.4 }));
  /* frame spine + down tube + cradle */
  csTube(lean, 0, 0.92, 0.4, 0, 0.84, -0.34, 0.035, paint);
  csTube(lean, 0, 0.9, 0.42, 0, 0.34, 0.14, 0.034, paint);
  csTube(lean, 0, 0.34, 0.14, 0, 0.3, -0.3, 0.03, paint);
  csTube(lean, -0.09, 0.8, -0.36, -0.09, 0.42, -0.1, 0.026, paint);
  csTube(lean, 0.09, 0.8, -0.36, 0.09, 0.42, -0.1, 0.026, paint);
  /* fuel tank + cap + knee pads */
  var tank = csSph(lean, 0.5, paint, 0, 0.86, 0.06, 0.42, 0.34, 0.78);
  tank.castShadow = true;
  csCyl(lean, 0.045, 0.045, 0.035, chrome, 0, 1.03, 0.16, 0.25, 0, 0, 12);
  csSph(lean, 0.5, rubber, -0.17, 0.8, -0.02, 0.1, 0.2, 0.42);
  csSph(lean, 0.5, rubber, 0.17, 0.8, -0.02, 0.1, 0.2, 0.42);
  /* seat + rear rack + tail */
  var seat = csBox(lean, 0.34, 0.13, 0.78, seatMat, 0, 0.82, -0.42);
  seat.castShadow = true;
  csBox(lean, 0.3, 0.05, 0.3, darkMetal, 0, 0.86, -0.86);
  csTube(lean, -0.13, 0.86, -0.98, -0.13, 0.62, -0.82, 0.018, steel);
  csTube(lean, 0.13, 0.86, -0.98, 0.13, 0.62, -0.82, 0.018, steel);
  var tailMat = new THREE.MeshStandardMaterial({ color: 0x4a0f0c, roughness: 0.3, emissive: 0xff2a1a, emissiveIntensity: 1.6 });
  csBox(lean, 0.16, 0.09, 0.06, tailMat, 0, 0.74, -0.99);
  var tailGlow = new THREE.Sprite(new THREE.SpriteMaterial({ map: T.glow, color: 0xff4030, transparent: true, opacity: 0.55, depthWrite: false }));
  tailGlow.scale.set(0.42, 0.42, 1); tailGlow.position.set(0, 0.74, -1.06); lean.add(tailGlow);
  /* side panels + battery box */
  csBox(lean, 0.05, 0.26, 0.44, paint, -0.17, 0.62, -0.34);
  csBox(lean, 0.05, 0.26, 0.44, paint, 0.17, 0.62, -0.34);
  /* engine block with cooling fins + covers */
  var engine = csBox(lean, 0.34, 0.34, 0.46, darkMetal, 0, 0.4, -0.02);
  engine.castShadow = true;
  for (var f = 0; f < 5; f++) csBox(lean, 0.3, 0.028, 0.3, steel, 0, 0.56 + f * 0.055, 0.1, 0.32, 0, 0);
  csCyl(lean, 0.13, 0.13, 0.05, steel, -0.19, 0.4, -0.06, 0, 0, Math.PI / 2, 16);
  csCyl(lean, 0.1, 0.1, 0.05, darkMetal, 0.19, 0.42, -0.02, 0, 0, Math.PI / 2, 16);
  csCyl(lean, 0.05, 0.05, 0.04, chrome, -0.2, 0.52, 0.12, 0, 0, Math.PI / 2, 10);
  /* exhaust: header curving down + long muffler (camera side, local -X) */
  csTube(lean, -0.1, 0.62, 0.24, -0.17, 0.42, 0.3, 0.037, chrome);
  csTube(lean, -0.17, 0.42, 0.3, -0.2, 0.3, 0.05, 0.037, chrome);
  csTube(lean, -0.2, 0.3, 0.05, -0.21, 0.3, -0.34, 0.04, chrome);
  var muffler = csCyl(lean, 0.062, 0.075, 0.62, chrome, -0.22, 0.33, -0.62, Math.PI / 2 - 0.06, 0, 0, 14);
  muffler.castShadow = true;
  csCyl(lean, 0.045, 0.045, 0.05, darkMetal, -0.22, 0.35, -0.94, Math.PI / 2 - 0.06, 0, 0, 12);
  /* foot pegs + brake/gear levers */
  csCyl(lean, 0.028, 0.028, 0.17, rubber, -0.24, 0.34, 0.02, 0, 0, Math.PI / 2, 8);
  csCyl(lean, 0.028, 0.028, 0.17, rubber, 0.24, 0.34, 0.02, 0, 0, Math.PI / 2, 8);
  csTube(lean, -0.16, 0.36, -0.1, -0.26, 0.3, 0.16, 0.016, steel);
  /* kick starter lever (camera side) on its own pivot */
  var kickLever = csGroup(lean, -0.2, 0.42, -0.16);
  csTube(kickLever, 0, 0, 0, -0.13, 0.05, -0.2, 0.02, steel);
  csCyl(kickLever, 0.026, 0.026, 0.15, rubber, -0.17, 0.06, -0.24, 0, 0, Math.PI / 2, 8);
  /* side stand */
  csTube(lean, -0.14, 0.34, -0.18, -0.34, 0.02, -0.3, 0.02, darkMetal);
  /* rear fender arc */
  var fenderR = new THREE.Mesh(new THREE.TorusGeometry(0.37, 0.045, 8, 18, 1.9), paint);
  fenderR.position.set(0, 0.333, -0.68); fenderR.rotation.y = Math.PI / 2; fenderR.rotation.x = 0.4;
  fenderR.scale.z = 1; lean.add(fenderR);

  /* steering assembly: fork, front wheel, bars, headlamp (turns as one) */
  var steer = csGroup(lean, 0, 0.95, 0.42);
  csTube(steer, -0.07, 0.02, 0.0, -0.07, -0.62, 0.3, 0.03, chrome);
  csTube(steer, 0.07, 0.02, 0.0, 0.07, -0.62, 0.3, 0.03, chrome);
  csTube(steer, -0.07, -0.3, 0.16, -0.07, -0.62, 0.3, 0.042, paint);
  csTube(steer, 0.07, -0.3, 0.16, 0.07, -0.62, 0.3, 0.042, paint);
  var wheelF = wheel(); wheelF.position.set(0, -0.617, 0.3); steer.add(wheelF);
  var fenderF = new THREE.Mesh(new THREE.TorusGeometry(0.37, 0.04, 8, 18, 1.7), paint);
  fenderF.position.copy(wheelF.position); fenderF.rotation.y = Math.PI / 2; fenderF.rotation.x = -0.5;
  steer.add(fenderF);
  /* handlebar, grips, levers, mirror, instrument pod */
  csTube(steer, 0, 0.06, -0.02, 0, 0.13, -0.1, 0.028, steel);
  csTube(steer, -0.31, 0.15, -0.13, 0.31, 0.15, -0.13, 0.021, chrome);
  csTube(steer, -0.31, 0.15, -0.13, -0.36, 0.14, -0.2, 0.02, chrome);
  csTube(steer, 0.31, 0.15, -0.13, 0.36, 0.14, -0.2, 0.02, chrome);
  csCyl(steer, 0.03, 0.03, 0.15, rubber, -0.345, 0.145, -0.175, 0.5, 0, Math.PI / 2 - 0.35, 10);
  csCyl(steer, 0.03, 0.03, 0.15, rubber, 0.345, 0.145, -0.175, 0.5, 0, Math.PI / 2 + 0.35, 10);
  csTube(steer, -0.27, 0.13, -0.12, -0.34, 0.1, 0.02, 0.01, chrome);
  csTube(steer, 0.27, 0.13, -0.12, 0.34, 0.1, 0.02, 0.01, chrome);
  csTube(steer, -0.3, 0.16, -0.14, -0.4, 0.38, -0.18, 0.012, steel);
  var mirror = csBox(steer, 0.15, 0.1, 0.025, darkMetal, -0.42, 0.42, -0.19, 0, 0.35, 0.1);
  csBox(steer, 0.13, 0.08, 0.01, chrome, -0.428, 0.42, -0.205, 0, 0.35, 0.1);
  mirror.castShadow = false;
  csCyl(steer, 0.055, 0.06, 0.06, darkMetal, 0, 0.17, -0.08, 0.9, 0, 0, 12);
  csCyl(steer, 0.045, 0.045, 0.012, csStd(0xd8dcc8, 0.3, { emissive: 0x55553f, emissiveIntensity: 0.5 }), 0, 0.19, -0.105, 0.9, 0, 0, 12);
  /* indicators */
  var indMat = csStd(0x7a4a12, 0.35, { emissive: 0xcc7714, emissiveIntensity: 0.35 });
  csSph(steer, 0.035, indMat, -0.2, 0.02, 0.12, 1, 1, 1.4);
  csSph(steer, 0.035, indMat, 0.2, 0.02, 0.12, 1, 1, 1.4);
  /* headlamp housing + lens + real spotlight + visible beam cone */
  csTube(steer, -0.09, -0.02, 0.05, -0.05, -0.04, 0.14, 0.016, steel);
  csTube(steer, 0.09, -0.02, 0.05, 0.05, -0.04, 0.14, 0.016, steel);
  var lampShell = csCyl(steer, 0.105, 0.085, 0.15, darkMetal, 0, -0.03, 0.17, Math.PI / 2, 0, 0, 16);
  lampShell.castShadow = true;
  var lensMat = new THREE.MeshStandardMaterial({ color: 0xfff2cf, roughness: 0.2, emissive: 0xffdf9e, emissiveIntensity: 2.4 });
  csCyl(steer, 0.092, 0.092, 0.025, lensMat, 0, -0.03, 0.25, Math.PI / 2, 0, 0, 16);
  var lampGlow = new THREE.Sprite(new THREE.SpriteMaterial({ map: T.glow, color: 0xffdf9e, transparent: true, opacity: 0.85, depthWrite: false }));
  lampGlow.scale.set(0.85, 0.85, 1); lampGlow.position.set(0, -0.03, 0.32); steer.add(lampGlow);
  var headlamp = new THREE.SpotLight(0xffdf9e, 2.9, 34, 0.42, 0.55, 1.15);
  headlamp.position.set(0, -0.03, 0.28);
  headlamp.castShadow = true;
  headlamp.shadow.mapSize.set(1024, 1024);
  headlamp.shadow.bias = -0.0006;
  headlamp.shadow.camera.near = 0.4; headlamp.shadow.camera.far = 36;
  steer.add(headlamp);
  headlamp.target.position.set(0, -0.55, 15); steer.add(headlamp.target);
  var beamTex = makeTex(16, 128, function (x, w, h) {
    var gr = x.createLinearGradient(0, 0, 0, h);
    gr.addColorStop(0, 'rgba(255,226,160,.9)'); gr.addColorStop(1, 'rgba(255,226,160,0)');
    x.fillStyle = gr; x.fillRect(0, 0, w, h);
  });
  var beamMat = new THREE.MeshBasicMaterial({
    map: beamTex, transparent: true, opacity: 0.15, blending: THREE.AdditiveBlending,
    depthWrite: false, side: THREE.DoubleSide, fog: false
  });
  var beam = new THREE.Mesh(new THREE.ConeGeometry(2.7, 10.5, 20, 1, true), beamMat);
  beam.rotation.x = -Math.PI / 2 - 0.035;      /* apex at lamp, opening forward */
  beam.position.set(0, -0.22, 5.45);
  steer.add(beam);
  bike.traverse(function (o) { if (o.isMesh && o.material !== beamMat) o.castShadow = o.castShadow || false; });
  return {
    root: bike, lean: lean, steer: steer, wheelF: wheelF, wheelR: wheelR,
    headlamp: headlamp, beamMat: beamMat, lensMat: lensMat, lampGlow: lampGlow,
    tailMat: tailMat, tailGlow: tailGlow, kickLever: kickLever
  };
}

/* ------------- protagonist Arif, ~25 (forward = local +Z) ---------------- */
function csBuildHero(g, T) {
  var skin = new THREE.MeshStandardMaterial({ color: 0x9a6a4a, roughness: 0.58 });
  var skinDark = new THREE.MeshStandardMaterial({ color: 0x85583c, roughness: 0.62 });
  var hairMat = new THREE.MeshStandardMaterial({ color: 0x14100d, roughness: 0.5 });
  var shirtMat = new THREE.MeshStandardMaterial({ map: T.shirt, color: 0xe8e6da, roughness: 0.92 });
  var shirtPlain = new THREE.MeshStandardMaterial({ color: 0xaeb4ac, roughness: 0.92 });
  var jacketMat = new THREE.MeshStandardMaterial({ map: T.jacket, color: 0x9aa2ae, roughness: 0.86, side: THREE.DoubleSide });
  var jacketDark = new THREE.MeshStandardMaterial({ color: 0x1b1f26, roughness: 0.9 });
  var jeans = new THREE.MeshStandardMaterial({ color: 0x2c3548, roughness: 0.95 });
  var shoeMat = csStd(0x2b2e34, 0.78);
  var bagMat = csStd(0x484b35, 0.95);
  var bagDark = csStd(0x333626, 0.95);
  csState.heroMats = { shirt: shirtMat, shirtPlain: shirtPlain, jacket: jacketMat,
    jacketDark: jacketDark, skin: skin, hair: hairMat, jeans: jeans };

  var root = csGroup(g, -36, 0, 0.9);
  var hips = csGroup(root, 0, 0.93, 0);
  var pelvis = csSph(hips, 0.5, jeans, 0, 0.02, 0, 0.36, 0.27, 0.28);
  pelvis.castShadow = true;
  csBox(hips, 0.3, 0.07, 0.21, csStd(0x241a12, 0.8), 0, 0.13, 0);          /* belt */
  csBox(hips, 0.07, 0.05, 0.02, csStd(0x9a7f42, 0.4, { metalness: 0.7 }), 0, 0.13, 0.11);

  var torso = csGroup(hips, 0, 0.1, 0);
  var chest = csCyl(torso, 0.158, 0.14, 0.46, shirtMat, 0, 0.24, 0, 0, 0, 0, 14);
  chest.scale.z = 0.72; chest.castShadow = true;
  var shouldersBar = csSph(torso, 0.5, jacketMat, 0, 0.44, 0, 0.48, 0.25, 0.32);
  shouldersBar.castShadow = true;
  csBox(torso, 0.045, 0.38, 0.015, shirtPlain, 0, 0.23, 0.118);             /* shirt placket */
  for (var bt = 0; bt < 4; bt++)
    csSph(torso, 0.013, csStd(0x4a4238, 0.5), 0, 0.37 - bt * 0.1, 0.13);
  /* open jacket shell: partial cylinder leaving the shirt visible at the chest.
     Front is +Z = theta 0, so the gap is centred on theta 0. */
  var shell = new THREE.Mesh(
    new THREE.CylinderGeometry(0.182, 0.162, 0.5, 16, 1, true, 0.58, Math.PI * 2 - 1.16), jacketMat);
  shell.position.set(0, 0.235, 0); shell.scale.z = 0.74; shell.castShadow = true;
  torso.add(shell);
  var hem = new THREE.Mesh(
    new THREE.CylinderGeometry(0.168, 0.168, 0.075, 16, 1, true, 0.58, Math.PI * 2 - 1.16), jacketDark);
  hem.position.set(0, 0.005, 0); hem.scale.z = 0.74; torso.add(hem);
  [-1, 1].forEach(function (sd) {                                            /* lapels + zip edges */
    var lapel = csBox(torso, 0.085, 0.34, 0.02, jacketDark, sd * 0.105, 0.33, 0.118, -0.1, sd * 0.42, sd * 0.24);
    lapel.castShadow = true;
    csBox(torso, 0.022, 0.42, 0.016, csStd(0x3c434e, 0.45, { metalness: 0.55 }),
      sd * 0.088, 0.2, 0.122, 0, sd * 0.3, sd * 0.05);                      /* zip tape */
    csBox(torso, 0.11, 0.045, 0.025, jacketDark, sd * 0.125, 0.1, 0.1, 0, sd * 0.5, 0); /* pocket flaps */
    csBox(torso, 0.09, 0.03, 0.02, jacketDark, sd * 0.135, 0.36, 0.085, 0, sd * 0.62, sd * 0.18);
  });
  var collar = new THREE.Mesh(                                               /* jacket collar, up at the back */
    new THREE.CylinderGeometry(0.105, 0.13, 0.11, 14, 1, true, 0.85, Math.PI * 2 - 1.7), jacketDark);
  collar.position.set(0, 0.52, -0.005); collar.scale.z = 0.82; collar.rotation.x = -0.12;
  torso.add(collar);
  csBox(torso, 0.16, 0.05, 0.02, shirtPlain, 0, 0.475, 0.095, 0.5, 0, 0);   /* shirt collar V */
  /* messenger bag on his back-left hip + strap across the chest */
  var bag = csGroup(torso, -0.27, -0.1, -0.04); bag.rotation.set(0.08, 0.5, 0.1);
  var bagBody = csBox(bag, 0.31, 0.37, 0.14, bagMat, 0, 0, 0); bagBody.castShadow = true;
  csBox(bag, 0.32, 0.19, 0.155, bagDark, 0, 0.12, 0.005);                    /* flap */
  csBox(bag, 0.2, 0.16, 0.03, bagDark, 0, -0.08, 0.085);                    /* front pocket */
  csBox(bag, 0.08, 0.1, 0.02, csStd(0x8a7a4a, 0.45, { metalness: 0.6 }), 0, 0.02, 0.1);
  csBox(bag, 0.05, 0.3, 0.02, bagDark, -0.1, 0.05, 0.09);
  csBox(bag, 0.05, 0.3, 0.02, bagDark, 0.1, 0.05, 0.09);
  var strap = csBox(torso, 0.055, 0.82, 0.018, bagDark, 0.01, 0.24, 0.145, 0, 0, 0.62);
  strap.castShadow = false;
  csBox(torso, 0.055, 0.64, 0.018, bagDark, -0.04, 0.27, -0.145, 0, 0, 0.62);
  csBox(torso, 0.075, 0.09, 0.025, csStd(0x8a7a4a, 0.45, { metalness: 0.6 }),
    -0.09, 0.38, 0.15, 0, 0, 0.62);                                          /* strap buckle */

  /* head with face + hair */
  var neck = csGroup(torso, 0, 0.52, 0.01);
  csCyl(neck, 0.052, 0.06, 0.11, skinDark, 0, 0.02, 0, 0, 0, 0, 10);
  var head = csGroup(neck, 0, 0.1, 0);
  var skull = csSph(head, 0.5, skin, 0, 0.09, 0, 0.235, 0.29, 0.255);
  skull.castShadow = true;
  csSph(head, 0.5, skin, 0, -0.015, 0.028, 0.19, 0.17, 0.2);                /* jaw/cheeks */
  csSph(head, 0.5, skinDark, 0, 0.045, 0.125, 0.045, 0.075, 0.06);          /* nose */
  csSph(head, 0.5, skin, -0.118, 0.07, 0, 0.035, 0.07, 0.055);              /* ears */
  csSph(head, 0.5, skin, 0.118, 0.07, 0, 0.035, 0.07, 0.055);
  var eyeWhite = csStd(0xe8e2d4, 0.35), irisMat = csStd(0x1c120a, 0.25);
  [-1, 1].forEach(function (s) {
    csSph(head, 0.5, eyeWhite, s * 0.046, 0.105, 0.108, 0.032, 0.026, 0.02);
    csSph(head, 0.5, irisMat, s * 0.046, 0.105, 0.124, 0.015, 0.017, 0.01);
    var brow = csBox(head, 0.055, 0.013, 0.02, hairMat, s * 0.048, 0.148, 0.112, 0, 0, -s * 0.14);
    brow.castShadow = false;
  });
  csBox(head, 0.052, 0.011, 0.014, csStd(0x6e4034, 0.6), 0, -0.045, 0.112);  /* mouth */
  csBox(head, 0.04, 0.012, 0.012, csStd(0x8a5546, 0.6), 0, -0.06, 0.108);    /* lower lip */
  csBox(head, 0.07, 0.02, 0.02, hairMat, 0, -0.028, 0.108);                 /* moustache shadow */
  [-1, 1].forEach(function (sd) {
    csSph(head, 0.5, skinDark, sd * 0.017, 0.012, 0.132, 0.016, 0.012, 0.014); /* nostrils */
    csSph(head, 0.5, skin, sd * 0.082, 0.028, 0.082, 0.045, 0.04, 0.04);      /* cheekbones */
    csSph(head, 0.5, csStd(0xffffff, 0.2), sd * 0.04, 0.112, 0.13, 0.007, 0.007, 0.005); /* eye shine */
    csBox(head, 0.02, 0.07, 0.03, hairMat, sd * 0.112, 0.045, 0.045);         /* sideburns */
  });
  csSph(head, 0.5, skin, 0, -0.085, 0.07, 0.055, 0.045, 0.05);               /* chin */
  var hairCap = csSph(head, 0.5, hairMat, 0, 0.135, -0.022, 0.252, 0.27, 0.27);
  hairCap.castShadow = true;
  csBox(head, 0.2, 0.07, 0.06, hairMat, 0, 0.205, 0.085, 0.35, 0, 0.04);    /* fringe sweep */
  csBox(head, 0.16, 0.055, 0.1, hairMat, 0.035, 0.245, 0.03, 0.18, 0, -0.16); /* swept quiff */
  csBox(head, 0.05, 0.04, 0.14, hairMat, -0.085, 0.225, -0.01, 0.1, 0, 0.22); /* parting ridge */
  csBox(head, 0.045, 0.17, 0.1, hairMat, -0.115, 0.1, -0.01);               /* side hair */
  csBox(head, 0.045, 0.17, 0.1, hairMat, 0.115, 0.1, -0.01);
  csBox(head, 0.19, 0.2, 0.05, hairMat, 0, 0.08, -0.115);                   /* back hair */

  function hand(parent, side) {
    var wrist = csGroup(parent, 0, -0.28, 0);
    var palm = csBox(wrist, 0.075, 0.1, 0.032, skin, 0, -0.045, 0);
    palm.castShadow = true;
    var fingers = [];
    for (var fi = 0; fi < 4; fi++) {
      var fg = csGroup(wrist, -0.027 + fi * 0.018, -0.095, 0);
      csCyl(fg, 0.0085, 0.0075, 0.055, skin, 0, -0.026, 0, 0, 0, 0, 6);
      var tip = csGroup(fg, 0, -0.055, 0);
      csCyl(tip, 0.0075, 0.0065, 0.04, skinDark, 0, -0.018, 0, 0, 0, 0, 6);
      fg.rotation.x = -0.35; tip.rotation.x = -0.5;
      fingers.push(fg);
    }
    var thumb = csGroup(wrist, side * 0.042, -0.04, 0.012);
    thumb.rotation.set(-0.5, 0, side * 0.7);
    csCyl(thumb, 0.009, 0.008, 0.055, skin, 0, -0.026, 0, 0, 0, 0, 6);
    return { wrist: wrist, fingers: fingers };
  }
  function arm(side) { /* side: +1 left (+X), -1 right */
    var shoulder = csGroup(torso, side * 0.21, 0.45, 0);
    csSph(shoulder, 0.5, jacketMat, 0, 0.01, 0, 0.16, 0.17, 0.16);
    var upper = csCyl(shoulder, 0.058, 0.05, 0.3, jacketMat, 0, -0.15, 0, 0, 0, 0, 10);
    upper.castShadow = true;
    var elbow = csGroup(shoulder, 0, -0.3, 0);
    csSph(elbow, 0.05, jacketMat, 0, 0, 0);
    var fore = csCyl(elbow, 0.047, 0.04, 0.28, jacketMat, 0, -0.14, 0, 0, 0, 0, 10);
    fore.castShadow = true;
    csCyl(elbow, 0.044, 0.042, 0.06, jacketDark, 0, -0.265, 0, 0, 0, 0, 10);  /* jacket cuff */
    var h = hand(elbow, side);
    return { shoulder: shoulder, elbow: elbow, wrist: h.wrist, fingers: h.fingers };
  }
  function leg(side) {
    var hip = csGroup(hips, side * 0.1, -0.04, 0);
    var thigh = csCyl(hip, 0.082, 0.062, 0.45, jeans, 0, -0.225, 0, 0, 0, 0, 11);
    thigh.castShadow = true;
    var knee = csGroup(hip, 0, -0.45, 0);
    csSph(knee, 0.06, jeans, 0, 0, 0.01);
    var shin = csCyl(knee, 0.055, 0.042, 0.45, jeans, 0, -0.225, 0, 0, 0, 0, 11);
    shin.castShadow = true;
    csCyl(knee, 0.048, 0.05, 0.07, csStd(0x232b3c, 0.95), 0, -0.42, 0, 0, 0, 0, 10); /* cuff */
    var ankle = csGroup(knee, 0, -0.45, 0);
    var shoe = csBox(ankle, 0.095, 0.07, 0.27, shoeMat, 0, -0.045, 0.055);
    shoe.castShadow = true;
    csSph(ankle, 0.5, shoeMat, 0, -0.05, 0.17, 0.095, 0.065, 0.1);
    csSph(ankle, 0.5, csStd(0x8f9296, 0.85), 0, -0.058, 0.185, 0.088, 0.05, 0.07); /* toe cap */
    csBox(ankle, 0.1, 0.028, 0.29, csStd(0xb9b4a6, 0.9), 0, -0.088, 0.055);   /* pale sole */
    for (var lc = 0; lc < 3; lc++)
      csBox(ankle, 0.062, 0.012, 0.02, csStd(0xd6d2c6, 0.85), 0, -0.012, 0.045 + lc * 0.045, -0.25, 0, 0);
    return { hip: hip, knee: knee, ankle: ankle };
  }
  var armL = arm(1), armR = arm(-1), legL = leg(1), legR = leg(-1);
  return {
    root: root, hips: hips, torso: torso, head: head,
    armL: armL, armR: armR, legL: legL, legR: legR
  };
}

/* ---------------- rain + splashes ----------------------------------------- */
function csBuildRain(g, T) {
  var N = 2600;
  csState.rainSeeds = new Float32Array(N * 4);
  for (var i = 0; i < N; i++) {
    csState.rainSeeds[i * 4] = csRR(-15, 15);
    csState.rainSeeds[i * 4 + 1] = csRR(0, 15);
    csState.rainSeeds[i * 4 + 2] = csRR(-15, 15);
    csState.rainSeeds[i * 4 + 3] = csRR(9.5, 13.5);
  }
  var geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(N * 3), 3));
  csState.rainMat = new THREE.PointsMaterial({
    map: T.rain, color: 0xbdd2ec, size: 0.52, sizeAttenuation: true,
    transparent: true, opacity: 0, depthWrite: false
  });
  csState.rain = new THREE.Points(geo, csState.rainMat);
  csState.rain.frustumCulled = false;
  g.add(csState.rain);
  var M = 380;
  csState.splashSeeds = new Float32Array(M * 3);
  for (i = 0; i < M; i++) {
    var a = csRnd() * Math.PI * 2, r = Math.sqrt(csRnd()) * 10;
    csState.splashSeeds[i * 3] = Math.cos(a) * r;
    csState.splashSeeds[i * 3 + 1] = Math.sin(a) * r;
    csState.splashSeeds[i * 3 + 2] = csRnd();
  }
  var sgeo = new THREE.BufferGeometry();
  sgeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(M * 3), 3));
  csState.splashMat = new THREE.PointsMaterial({
    map: T.glow, color: 0xaec6e2, size: 0.13, sizeAttenuation: true,
    transparent: true, opacity: 0, depthWrite: false
  });
  csState.splash = new THREE.Points(sgeo, csState.splashMat);
  csState.splash.frustumCulled = false;
  g.add(csState.splash);
}

/* ---------------- timeline: positions ------------------------------------- */
function csBikeX(t) {
  if (t < 6) return lerp(-36, -9.5, t / 6);
  if (t < 9.5) { var u = (t - 6) / 3.5; return -9.5 + 7.7 * (1 - Math.pow(1 - u, 2.2)); }
  return -1.8;
}
/* hero keyframes [t, x, z, groundY, easeToNext] */
var CS_HERO_KEYS = [
  [9.5, -1.8, 0.9, 0, 's'], [11.2, -2.55, 2.05, 0, 's'], [12.0, -2.35, 1.72, 0, 'l'],
  [16.8, -2.35, 1.72, 0, 's'], [17.5, -2.28, 1.6, 0, 'l'], [22.4, -2.28, 1.6, 0, 's'],
  [23.4, -2.6, 2.4, 0, 'l'], [28.5, -2.6, 2.4, 0, 's'], [29.2, -2.3, 2.05, 0, 'l'],
  [30.8, 0.0, -0.4, 0, 'l'], [32.6, 2.5, -3.5, 0, 'l'], [34.0, 4.0, -5.9, 0, 'l'],
  [36.0, 4.0, -9.3, 0, 'l'], [38.0, 4.0, -12.5, 0, 'l'], [38.8, 4.0, -14.3, 0, 'l'],
  [40.8, 4.0, -20.3, 0, 'l'], [41.9, 4.0, -23.35, 0, 's'], [43.3, 4.0, -26.05, 0.9, 'l'],
  [54.5, 4.0, -26.05, 0.9, 's'], [55.4, 4.0, -26.95, 0.9, 'l'], [56.6, 4.0, -28.6, 0.9, 'l'],
  [60, 4.0, -28.6, 0.9, 'l']
];
var CS_YAW_KEYS = [
  [0, 1.571], [9.5, 1.571], [11.2, 2.55], [22.4, 2.55], [23.4, 0.55], [25.8, 0.35],
  [26.6, 2.92], [28.5, 2.92], [30.2, 2.42], [32.6, 2.5], [34.0, 3.05], [35.0, 3.142], [60, 3.142]
];
function csHeroPos(t) {
  if (t < 9.5) return { x: csBikeX(t), z: 0.9, y: 0 };
  var K = CS_HERO_KEYS;
  if (t >= K[K.length - 1][0]) { var L = K[K.length - 1]; return { x: L[1], z: L[2], y: L[3] }; }
  for (var i = 1; i < K.length; i++) {
    if (t <= K[i][0]) {
      var a = K[i - 1], b = K[i], u = (t - a[0]) / (b[0] - a[0]);
      var k = a[4] === 's' ? u * u * (3 - 2 * u) : u;
      return { x: lerp(a[1], b[1], k), z: lerp(a[2], b[2], k), y: lerp(a[3], b[3], k) };
    }
  }
  return { x: 4, z: -28.6, y: 0.9 };
}
function csHeroYaw(t) {
  var K = CS_YAW_KEYS;
  if (t <= K[0][0]) return K[0][1];
  for (var i = 1; i < K.length; i++)
    if (t <= K[i][0]) return csAngLerp(K[i - 1][1], K[i][1], csSS(K[i - 1][0], K[i][0], t));
  return K[K.length - 1][1];
}
function csHeroSpeed(t) {
  var e = 0.06, a = csHeroPos(Math.max(0, t - e)), b = csHeroPos(Math.min(CUTSCENE_DURATION, t + e));
  return Math.hypot(b.x - a.x, b.z - a.z) / (2 * e);
}
/* gait phase table: integral of speed * stride frequency, deterministic */
function csBuildPhaseTable() {
  var step = csState.phaseStep, n = Math.ceil(CUTSCENE_DURATION / step) + 1;
  var table = new Float32Array(n), phase = 0;
  for (var i = 0; i < n; i++) {
    var t = i * step, sp = (t > 28.4 && t < 43.6) || t > 54.4 ? csHeroSpeed(t) : 0;
    var k = sp > 2.3 ? 2.05 : 4.1;                 /* phase per metre */
    if (i > 0) phase += sp * step * k;
    table[i] = phase;
  }
  csState.phaseTable = table;
}
function csPhase(t) {
  var table = csState.phaseTable; if (!table) return 0;
  var f = clamp(t / csState.phaseStep, 0, table.length - 1.001);
  var i = Math.floor(f);
  return lerp(table[i], table[i + 1], f - i);
}

/* ---------------- weather / light curves ---------------------------------- */
function csRainI(t) { return clamp(csSS(24, 27, t) * 0.22 + csSS(30, 36, t) * 0.23 + csSS(38, 39.5, t) * 0.55, 0, 1); }
function csWindI(t) {
  return clamp(0.12 + csSS(22.5, 27, t) * 0.5 + csSS(38, 40, t) * 0.3 +
    0.1 * Math.sin(t * 0.7) + 0.06 * Math.sin(t * 1.9 + 2), 0, 1);
}
function csWet(t) { return clamp(csSS(24, 30, t) * 0.3 + csSS(38, 44, t) * 0.7, 0, 1); }
var CS_FLASHES = [[23.2, 1], [26.8, 1], [34.6, 0.7], [41.2, 0.85], [47.0, 1], [52.9, 0.75], [56.1, 0.5]];
function csLightning(t) {
  var I = 0;
  for (var i = 0; i < CS_FLASHES.length; i++) {
    var dt = t - CS_FLASHES[i][0];
    if (dt < 0 || dt > 1.1) continue;
    var v = Math.exp(-dt * 9) + 0.72 * Math.exp(-Math.pow(dt - 0.19, 2) / 0.004) +
      0.42 * Math.exp(-Math.pow(dt - 0.45, 2) / 0.012);
    I = Math.max(I, CS_FLASHES[i][1] * v);
  }
  return clamp(I, 0, 1);
}
function csHeadlampI(t) {
  if (t < 6.3) return 1;
  if (t > 8.6) return 0;
  var step = Math.floor(t * 14);
  var h = Math.abs(Math.sin(step * 12.9898) * 43758.5453) % 1;
  var dying = (t - 6.3) / 2.3;
  return h > dying * 0.78 ? 0.45 + 0.55 * h : 0.03;
}
function csDoorAngle(t) {
  var a = csSS(48.9, 49.7, t) * 0.07;                       /* creaks ajar by itself */
  a = lerp(a, 1.85, csSS(51.8, 54.6, t));                   /* swings open at his touch */
  if (t > 56.55) {                                          /* slams shut behind him */
    var u = csSeg(t, 56.55, 56.9);
    a = 1.85 * (1 - u * u);
    if (t > 56.9) a = Math.max(0, 0.02 * Math.sin((t - 56.9) * 30) * Math.exp(-(t - 56.9) * 6));
  }
  return a;
}

/* ---------------- poses --------------------------------------------------- */
var CS_POSE_FIELDS = ['hipY', 'hipX', 'hipZ', 'lean', 'twist', 'headX', 'headY',
  'shLX', 'shLZ', 'shRX', 'shRZ', 'elL', 'elR',
  'hipLX', 'hipLZ', 'hipRX', 'hipRZ', 'kneeL', 'kneeR', 'ankL', 'ankR'];
function csPoseBase() {
  return {
    hipY: 0.93, hipX: 0, hipZ: 0, lean: 0.04, twist: 0, headX: 0, headY: 0,
    shLX: 0.06, shLZ: 0.1, shRX: 0.06, shRZ: 0.1, elL: 0.18, elR: 0.18,
    hipLX: 0.02, hipLZ: 0.03, hipRX: 0.02, hipRZ: 0.03,
    kneeL: 0.05, kneeR: 0.05, ankL: 0, ankR: 0
  };
}
function csBlendPose(a, b, k) {
  var out = {};
  for (var i = 0; i < CS_POSE_FIELDS.length; i++) {
    var f = CS_POSE_FIELDS[i]; out[f] = lerp(a[f], b[f], k);
  }
  return out;
}
function csRidePose(t) {
  var p = csPoseBase();
  p.hipY = 0.88 + Math.sin(t * 13) * 0.008 + Math.sin(t * 5.7) * 0.006;
  p.hipZ = -0.2; p.lean = 0.3; p.headX = -0.22;
  p.shLX = p.shRX = 0.84; p.shLZ = p.shRZ = 0.2; p.elL = p.elR = 0.24;
  p.hipLX = p.hipRX = 0.92; p.hipLZ = p.hipRZ = 0.2;
  p.kneeL = p.kneeR = 1.5; p.ankL = p.ankR = -0.55;
  p.twist = Math.sin(t * 0.9) * 0.03;
  p.headY = Math.sin(t * 0.45) * 0.14;
  if (t > 6) { /* engine dying: he looks down at it, shakes the bars a little */
    var k = csSS(6.2, 7.4, t);
    p.headX = lerp(p.headX, 0.38, k); p.lean = lerp(p.lean, 0.42, k);
    p.twist += Math.sin(t * 9) * 0.03 * k;
  }
  return p;
}
function csCrouchPose(t) {
  var p = csPoseBase();
  p.hipY = 0.5; p.hipZ = -0.08; p.lean = 0.68; p.headX = 0.42;
  p.hipLX = 0.55; p.kneeL = 2.15; p.ankL = 0.9;            /* left knee down */
  p.hipRX = 1.5; p.kneeR = 1.85; p.ankR = -0.35;           /* right foot planted */
  p.hipLZ = 0.16; p.hipRZ = 0.22;
  p.shLX = 0.62; p.elL = 0.55; p.shLZ = 0.24;              /* left hand on knee */
  p.shRX = 1.08 + Math.sin(t * 2.3) * 0.13;                /* right hand working at engine */
  p.elR = 0.3 + Math.cos(t * 2.3) * 0.16; p.shRZ = 0.12;
  p.headY = Math.sin(t * 0.8) * 0.16;
  var check = csSS(14.4, 14.9, t) * (1 - csSS(15.6, 16.1, t)); /* checks the tank, shakes bike */
  p.shRX = lerp(p.shRX, 1.55, check); p.elR = lerp(p.elR, 0.15, check);
  p.headX = lerp(p.headX, -0.05, check); p.lean = lerp(p.lean, 0.42, check);
  return p;
}
function csKickStancePose() {
  var p = csPoseBase();
  p.hipY = 0.9; p.lean = 0.3; p.headX = 0.34;
  p.shLX = 0.78; p.elL = 0.3; p.shLZ = 0.3;                /* hands braced on the bike */
  p.shRX = 0.7; p.elR = 0.42; p.shRZ = 0.16;
  p.hipLX = 0.1; p.kneeL = 0.14; p.hipLZ = 0.08;
  p.hipRX = 0.42; p.kneeR = 0.7; p.hipRZ = 0.14; p.ankR = -0.3;
  return p;
}
var CS_KICKS = [17.9, 19.7, 21.5];
function csKickAmount(t) { /* 0 = stance, 1 = leg raised, 2 = stomped down */
  for (var i = 0; i < CS_KICKS.length; i++) {
    var u = t - CS_KICKS[i];
    if (u < 0 || u > 1.25) continue;
    if (u < 0.38) return csSS(0, 0.38, u);
    if (u < 0.58) return 1 + csSS(0.38, 0.58, u);
    return 2 * (1 - csSS(0.58, 1.25, u));
  }
  return 0;
}
function csGaitPose(t, speed) {
  var p = csPoseBase(), ph = csPhase(t);
  var run = csSS(2.0, 2.9, speed);
  var amp = lerp(0.55, 0.98, run) * clamp(speed / 1.5, 0.25, 1);
  var sL = Math.sin(ph), sR = Math.sin(ph + Math.PI);
  p.hipLX = amp * sL; p.hipRX = amp * sR;
  p.kneeL = 0.12 + lerp(0.75, 1.85, run) * Math.pow(Math.max(0, Math.sin(ph - 0.7)), 1.4);
  p.kneeR = 0.12 + lerp(0.75, 1.85, run) * Math.pow(Math.max(0, Math.sin(ph + Math.PI - 0.7)), 1.4);
  p.ankL = -0.25 * Math.sin(ph + 0.6); p.ankR = -0.25 * Math.sin(ph + Math.PI + 0.6);
  p.hipY = 0.92 - lerp(0.03, 0.06, run) + Math.abs(Math.cos(ph)) * lerp(0.035, 0.085, run);
  p.lean = lerp(0.1, 0.34, run);
  p.twist = 0.09 * Math.sin(ph) * (1 + run);
  var armAmp = lerp(0.5, 0.95, run) * clamp(speed / 1.5, 0.25, 1);
  p.shLX = armAmp * sR + lerp(0.05, 0.25, run);
  p.shRX = armAmp * sL + lerp(0.05, 0.25, run);
  p.elL = p.elR = lerp(0.45, 1.25, run);
  p.shLZ = p.shRZ = lerp(0.12, 0.2, run);
  p.headX = lerp(0.02, 0.14, run);
  p.headY = Math.sin(t * 0.6) * 0.08 * (1 - run);
  if (csRainI(t) > 0.55) { p.headX += 0.16; p.lean += 0.05; } /* head down into the rain */
  return p;
}
function csPoseAt(t) {
  var stand = csPoseBase();
  if (t < 9.5) return csRidePose(t);
  if (t < 11.2) { /* dismount: swing right leg over, step down */
    var u = csSeg(t, 9.5, 11.2);
    var p = csBlendPose(csRidePose(9.5), stand, csSS(9.7, 11.1, t));
    p.hipRZ += Math.sin(u * Math.PI) * 1.05;
    p.hipRX += Math.sin(u * Math.PI) * 0.55;
    p.kneeR += Math.sin(u * Math.PI) * 0.7;
    p.hipY -= Math.sin(u * Math.PI) * 0.1;
    p.shLX = lerp(p.shLX, 0.55, csSS(10.2, 11.0, t));      /* hand stays on bar, then lets go */
    p.headX = 0.18;
    return p;
  }
  if (t < 12.2) return csBlendPose(stand, csCrouchPose(t), csSS(11.2, 12.2, t));
  if (t < 16.8) return csCrouchPose(t);
  if (t < 17.5) return csBlendPose(csCrouchPose(t), csKickStancePose(), csSS(16.8, 17.5, t));
  if (t < 22.4) { /* kick-start attempts */
    var kp = csKickStancePose(), amt = csKickAmount(t);
    if (amt <= 1) {           /* raising the leg onto the lever */
      kp.hipRX = lerp(kp.hipRX, 0.95, amt); kp.kneeR = lerp(kp.kneeR, 1.75, amt);
      kp.hipY = lerp(kp.hipY, 0.94, amt); kp.lean = lerp(kp.lean, 0.36, amt);
    } else {                  /* stomping down */
      var d = amt - 1;
      kp.hipRX = lerp(0.95, 0.12, d); kp.kneeR = lerp(1.75, 0.18, d);
      kp.hipY = lerp(0.94, 0.84, d); kp.lean = lerp(0.36, 0.46, d);
      kp.headX = lerp(kp.headX, 0.5, d);
    }
    var shake = csSS(22.0, 22.4, t);
    kp.headY = Math.sin(t * 7) * 0.12 * shake;             /* head shake: nothing */
    return kp;
  }
  if (t < 23.4) {
    var lp = csPoseBase();
    lp.lean = 0.02; lp.headX = -0.18; lp.shLZ = lp.shRZ = 0.34; lp.shLX = lp.shRX = 0.22;
    return csBlendPose(csKickStancePose(), lp, csSS(22.4, 23.4, t));
  }
  if (t < 28.5) { /* thunder: look around for shelter, shield eyes, spot the house */
    var q = csPoseBase();
    q.lean = 0.03;
    q.headY = csKeys(t, [[23.4, 0], [24.1, -0.85], [25.0, 0.8], [25.9, -0.4], [26.6, 0.1], [28.5, 0.05]]);
    q.headX = csKeys(t, [[23.4, -0.3], [24.6, -0.42], [26.2, -0.1], [28.5, -0.06]]);
    var shield = csSS(23.45, 23.8, t) * (1 - csSS(24.5, 25.0, t));
    q.shRX = lerp(0.14, 2.25, shield); q.elR = lerp(0.3, 1.95, shield); q.shRZ = lerp(0.16, 0.3, shield);
    q.shLX = 0.16; q.elL = 0.4; q.shLZ = 0.3;
    var wipe = csSS(27.6, 28.0, t) * (1 - csSS(28.2, 28.6, t)); /* wipes drizzle from face */
    q.shLX = lerp(q.shLX, 1.9, wipe); q.elL = lerp(q.elL, 2.1, wipe);
    q.hipY = 0.93 + Math.sin(t * 1.7) * 0.006;
    return q;
  }
  if (t < 43.6) { /* walk, then run through the rain, up the steps */
    var gait = csGaitPose(t, csHeroSpeed(t));
    if (t < 29.4) return csBlendPose(csPoseAt(28.49), gait, csSS(28.5, 29.4, t));
    if (t > 42.7) {
      var dp = csPoseBase();
      dp.lean = 0.12; dp.headX = 0.22;
      return csBlendPose(gait, dp, csSS(42.7, 43.6, t));
    }
    return gait;
  }
  if (t < 54.5) { /* soaked before the door; hug himself, look up, reach, touch */
    var r = csPoseBase();
    var wet = csWet(t);
    r.lean = 0.13; r.headX = 0.24;
    r.shLX = 0.52; r.shLZ = -0.42; r.elL = 2.05;           /* arms crossed against the cold */
    r.shRX = 0.46; r.shRZ = -0.5; r.elR = 2.15;
    r.hipY = 0.915 + Math.sin(t * 2.6) * 0.008;            /* hard breathing */
    r.shLZ += Math.sin(t * 23) * 0.02 * wet;               /* shiver */
    r.shRZ += Math.cos(t * 27) * 0.02 * wet;
    var lookUp = csSS(44.6, 45.4, t) * (1 - csSS(47.6, 48.4, t));
    r.headX = lerp(r.headX, -0.38, lookUp);
    r.headY = Math.sin(t * 0.5) * 0.3 * lookUp;
    var startle = csSS(48.9, 49.15, t) * (1 - csSS(50.2, 50.8, t));
    r.headX = lerp(r.headX, 0.05, startle);                /* freezes at the creak */
    r.hipY -= startle * 0.02;
    var reach = csSS(50.5, 51.9, t);
    r.shRX = lerp(r.shRX, 1.42, reach); r.shRZ = lerp(r.shRZ, 0.08, reach);
    r.elR = lerp(r.elR, 0.1, reach);
    r.shLX = lerp(r.shLX, 0.3, reach); r.elL = lerp(r.elL, 0.7, reach); r.shLZ = lerp(r.shLZ, 0.2, reach);
    r.lean = lerp(r.lean, 0.2, reach);
    r.headX = lerp(r.headX, 0.12, reach);
    var peer = csSS(52.6, 53.6, t);                        /* peers into the black gap */
    r.headY = lerp(r.headY, 0.22, peer); r.lean = lerp(r.lean, 0.3, peer);
    return r;
  }
  if (t < 56.6) { /* steps inside, feeling his way */
    var e = csGaitPose(t, Math.max(0.55, csHeroSpeed(t)));
    e.shLX = 0.55; e.elL = 0.35; e.shRX = 0.62; e.elR = 0.3;
    e.lean = 0.16; e.headX = 0.1;
    if (t < 55.3) return csBlendPose(csPoseAt(54.49), e, csSS(54.5, 55.3, t));
    return e;
  }
  var inside = csPoseBase();
  inside.lean = 0.1; inside.shLX = inside.shRX = 0.4; inside.elL = inside.elR = 0.5;
  inside.headY = Math.sin(t * 1.2) * 0.3;                  /* turns toward the slammed door */
  return csBlendPose(csPoseAt(56.59), inside, csSS(56.6, 57.2, t));
}
function csApplyPose(hero, p) {
  hero.hips.position.set(p.hipX, p.hipY, p.hipZ);
  hero.torso.rotation.set(p.lean, p.twist, 0);
  hero.head.rotation.set(p.headX, p.headY, 0);
  hero.armL.shoulder.rotation.set(-p.shLX, 0, p.shLZ);
  hero.armR.shoulder.rotation.set(-p.shRX, 0, -p.shRZ);
  hero.armL.elbow.rotation.x = -p.elL;
  hero.armR.elbow.rotation.x = -p.elR;
  hero.legL.hip.rotation.set(-p.hipLX, 0, p.hipLZ);
  hero.legR.hip.rotation.set(-p.hipRX, 0, -p.hipRZ);
  hero.legL.knee.rotation.x = p.kneeL;
  hero.legR.knee.rotation.x = p.kneeR;
  hero.legL.ankle.rotation.x = p.ankL;
  hero.legR.ankle.rotation.x = p.ankR;
}

/* ---------------- cinematic camera ---------------------------------------- */
function csCameraAt(t) {
  var H = csHeroPos(t), bx = csBikeX(t), P, T, u;
  var yaw = csHeroYaw(t), dir = [Math.sin(yaw), Math.cos(yaw)];
  if (t < 6) {                       /* tracking side shot, headlamp cutting the dark */
    P = [bx + 2.1, 1.55 + Math.sin(t * 0.8) * 0.08, 8.7]; T = [bx + 0.7, 1.0, 0.9];
  } else if (t < 9.5) {              /* swings to front-side as the engine dies */
    u = csSS(6, 9.5, t);
    P = [bx + lerp(2.1, 5.4, u), lerp(1.55, 1.3, u), lerp(8.7, 6.1, u)];
    T = [bx + 0.4, 0.9, 0.9];
  } else if (t < 12.5) {             /* dismount */
    u = csSS(9.5, 12.5, t);
    P = csLerp3([3.6, 1.7, 7.2], [1.6, 1.45, 6.2], u); T = [-2.15, 0.85, 1.35];
  } else if (t < 17) {               /* crouch-fix close-up */
    u = csSS(12.5, 17, t);
    P = csLerp3([0.9, 1.3, 5.2], [0.2, 1.05, 4.5], u); T = [-2.2, 0.62, 1.45];
  } else if (t < 22.5) {             /* kick-start profile */
    u = csSS(17, 22.5, t);
    P = csLerp3([1.4, 1.4, 5.9], [2.5, 1.65, 6.6], u); T = [-2.1, 0.9, 1.3];
  } else if (t < 26) {               /* look around, lightning behind him */
    var a = lerp(0.78, -0.55, csSS(22.5, 26, t));
    P = [H.x + Math.sin(a) * 4.7, 1.95, H.z + Math.cos(a) * 4.7];
    T = [H.x, 1.42, H.z];
  } else if (t < 28.5) {             /* reveal: pan from Arif to Chowdhury House */
    u = csSS(26, 28.5, t);
    P = csLerp3([-6.9, 2.5, 8.3], [-7.6, 3.6, 9.6], u);
    T = csLerp3([H.x, 1.4, H.z], [3.8, 4.7, -27], csSS(26.1, 27.3, t));
  } else if (t < 32.5) {             /* follow behind-side as he walks */
    P = [H.x - dir[0] * 4.9 + dir[1] * 1.7, 2.15, H.z - dir[1] * 4.9 - dir[0] * 1.7];
    T = [H.x + dir[0] * 2.2, 1.25, H.z + dir[1] * 2.2];
  } else if (t < 36) {               /* front tracking through the gate */
    P = [H.x + dir[0] * 4.7 + dir[1] * 1.15, 1.78, H.z + dir[1] * 4.7 - dir[0] * 1.15];
    T = [H.x, 1.35, H.z];
  } else if (t < 38.8) {             /* side tracking up the path */
    P = [H.x - 6.7, 1.68, H.z + 0.9]; T = [H.x, 1.28, H.z];
  } else if (t < 41.9) {             /* run: behind-side, house looming ahead */
    P = [H.x + 2.3, 1.95, H.z + 5.4]; T = [4, 3.0, -27];
  } else if (t < 44.5) {             /* up the steps to the door */
    u = csSS(41.9, 44.5, t);
    P = csLerp3([6.6, 2.2, -18.6], [6.1, 2.65, -21.6], u); T = [4, 2.05, -26.6];
  } else if (t < 48.5) {             /* facade arc: Victorian bungalow reveal */
    u = csSS(44.5, 48.5, t);
    P = csLerp3([16.5, 3.6, -13.2], [-8.5, 4.6, -14.2], u); T = [4, 4.6, -27];
  } else if (t < 51) {               /* door two-shot, it creaks ajar */
    u = csSS(48.5, 51, t);
    P = csLerp3([7.8, 2.75, -22.4], [7.3, 2.65, -23.0], u); T = [4, 2.1, -26.7];
  } else if (t < 54.5) {             /* hand touches; door opens by itself */
    u = csSS(51, 54.5, t);
    P = csLerp3([6.4, 2.6, -23.7], [5.95, 2.5, -24.5], u); T = [4.25, 2.15, -26.95];
  } else {                           /* he steps into blackness; door slams */
    u = csSS(54.5, 57.5, t);
    P = csLerp3([5.7, 2.65, -23.6], [5.25, 2.55, -24.7], u); T = [4, 2.0, -27.8];
  }
  return { pos: P, target: T };
}

/* ---------------- subtitles / fade ---------------------------------------- */
var CS_SUBS = [
  [6.8, 9.4, '“No… no, no. Not now. Not here.”'],
  [12.4, 16.4, '“Come on. Just a little further — that’s all I ask.”'],
  [20.7, 22.5, '“Dead. Completely dead.”'],
  [23.9, 26.1, '“That storm is coming straight for me. I need shelter — anywhere.”'],
  [27.0, 28.7, '“There. A house… old, but a roof is a roof.”'],
  [32.9, 34.7, '“Hello? Is anyone home?”'],
  [39.0, 40.7, '“Rain — run, Arif, run!”'],
  [44.7, 47.9, '“Chowdhury House… this place looks like it died a hundred years ago.”'],
  [49.4, 50.9, '“Did that door just… move on its own?”'],
  [52.3, 54.4, '“Hello…? I’m only sheltering from the rain.”'],
  [57.6, 59.7, '“The door… it locked itself.”']
];
function csSubtitleAt(t) {
  for (var i = 0; i < CS_SUBS.length; i++) {
    var s = CS_SUBS[i];
    if (t >= s[0] && t <= s[1])
      return { text: s[2], opacity: Math.min(csSS(s[0], s[0] + 0.3, t), 1 - csSS(s[1] - 0.3, s[1], t)) };
  }
  return { text: '', opacity: 0 };
}
function csFadeAt(t) {
  return Math.max(1 - csSS(0, 1.4, t), csSS(55.6, 57.15, t));
}

/* ---------------- apply one deterministic frame --------------------------- */
var csTmpColor = null, csDummyObj = null, csTmpVec = null, csUpVec = null;
function csApplyFrame(t) {
  var st = csState;
  if (!st.built) return;
  var H = csHeroPos(t), bx = csBikeX(t);
  var rain = csRainI(t), wind = csWindI(t), bolt = csLightning(t), wet = csWet(t);

  /* bike */
  var bike = st.bike;
  bike.root.position.set(bx, 0, 0.9);
  bike.root.rotation.y = Math.PI / 2;
  var leanAmt = t < 9.5 ? Math.sin(t * 0.9) * 0.018 : lerp(0.02, 0.105, csSS(10.3, 11.3, t));
  if (t > 14.4 && t < 16.1) leanAmt += Math.sin(t * 26) * 0.012 * csSS(14.4, 14.9, t) * (1 - csSS(15.6, 16.1, t));
  var kickAmt = csKickAmount(t);
  if (kickAmt > 1) leanAmt += (kickAmt - 1) * 0.02;
  bike.lean.rotation.z = leanAmt;
  bike.steer.rotation.y = t < 9.5 ? Math.sin(t * 0.7) * 0.03 : lerp(0, 0.3, csSS(9.8, 11.2, t));
  var wheelAngle = (bx + 36) / 0.333;
  bike.wheelF.rotation.x = wheelAngle;
  bike.wheelR.rotation.x = wheelAngle;
  bike.kickLever.rotation.x = kickAmt <= 1 ? lerp(-0.55, -0.95, kickAmt) : lerp(-0.95, 0.75, kickAmt - 1);
  var lamp = csHeadlampI(t);
  bike.headlamp.intensity = 2.9 * lamp;
  bike.beamMat.opacity = 0.15 * lamp;
  bike.lensMat.emissiveIntensity = 2.4 * lamp;
  bike.lampGlow.material.opacity = 0.85 * lamp;
  var tailOn = t < 8.6 ? 1 : 0.08;
  bike.tailMat.emissiveIntensity = 1.6 * tailOn;
  bike.tailGlow.material.opacity = 0.55 * tailOn;

  /* hero */
  var hero = st.hero;
  hero.root.position.set(H.x, H.y, H.z);
  hero.root.rotation.y = csHeroYaw(t);
  csApplyPose(hero, csPoseAt(t));
  var curl = t < 22.4 ? 0.85 : (t > 50.5 && t < 54.5 ? 0.12 : 0.4);
  [hero.armL, hero.armR].forEach(function (a) {
    a.fingers.forEach(function (f) { f.rotation.x = -0.15 - curl * 0.75; });
  });
  if (st.heroMats) { /* gets soaked: cloth darkens, skin/hair gain sheen */
    if (!csTmpColor) csTmpColor = new THREE.Color();
    st.heroMats.shirt.color.setHex(0xe8e6da).lerp(csTmpColor.setHex(0x8d8f88), wet);
    st.heroMats.shirtPlain.color.setHex(0xaeb4ac).lerp(csTmpColor.setHex(0x646a64), wet);
    st.heroMats.jacket.color.setHex(0x9aa2ae).lerp(csTmpColor.setHex(0x4c525c), wet);
    st.heroMats.jacket.roughness = lerp(0.86, 0.5, wet);
    st.heroMats.jacketDark.color.setHex(0x1b1f26).lerp(csTmpColor.setHex(0x0d1015), wet);
    st.heroMats.jeans.color.setHex(0x2c3548).lerp(csTmpColor.setHex(0x171d29), wet);
    st.heroMats.skin.roughness = lerp(0.58, 0.3, wet);
    st.heroMats.hair.roughness = lerp(0.5, 0.24, wet);
  }

  /* door, gate, window glow, interior */
  var da = csDoorAngle(t);
  st.doorL.rotation.y = da;
  st.doorR.rotation.y = -da;
  st.gateLeaf.rotation.y = -0.22 - csSS(33.8, 34.8, t) * 0.55 + Math.sin(t * 0.9 + 1) * 0.07 * wind;
  var glow = (t > 26.8 && t < 31.5)
    ? (0.55 + 0.3 * Math.sin(t * 23) * Math.sin(t * 7.1)) * csSS(26.8, 27.4, t) * (1 - csSS(30.4, 31.5, t)) : 0;
  st.windowGlowMat.emissiveIntensity = glow * 1.5;
  st.windowGlowLight.intensity = glow * 0.85;
  st.interiorLight.intensity = csSS(51.8, 54.6, t) * (1 - csSS(56.55, 56.95, t)) * 0.55;

  /* lights + sky */
  st.moonLight.intensity = 0.42 * (1 - csSS(23, 30, t) * 0.55) + bolt * 0.25;
  st.boltLight.intensity = bolt * 2.6;
  st.ambLight.intensity = 0.16 + bolt * 0.55;
  st.skyMat.color.setScalar(1 + bolt * 2.4);
  st.starMat.opacity = 0.75 * (1 - csSS(22.5, 28, t)) * (1 - bolt);
  st.puddleMat.opacity = 0.82 + rain * 0.16;
  st.trees.forEach(function (crown) {
    crown.rotation.z = Math.sin(t * 1.25 + crown.userData.phase) * 0.022 * (0.3 + wind * 1.5);
    crown.rotation.x = Math.cos(t * 0.95 + crown.userData.phase) * 0.014 * (0.3 + wind * 1.5);
  });
  st.clouds.forEach(function (cl, i) {
    cl.position.x += 0; /* position is a pure function of t below */
    cl.position.x = ((i * 23.7 + t * (1.1 + wind * 2.4)) % 170) - 85;
  });
  st.fogPlanes.forEach(function (fp) {
    fp.position.x = fp.userData.baseX + Math.sin(t * 0.11 + fp.userData.ph) * 3.2;
    fp.material.opacity = 0.04 + rain * 0.035;
  });
  if (st.fogSpriteMat) st.fogSpriteMat.opacity = 0.05 + rain * 0.045;
  st.fogSprites.forEach(function (sp) {
    sp.position.x = sp.userData.baseX + Math.sin(t * 0.09 + sp.userData.ph) * 2.6 + wind * 1.2;
  });
  if (st.canopy && st.canopyData.length) { /* leafy crowns sway in the wind */
    if (!csDummyObj) csDummyObj = new THREE.Object3D();
    var swayK = 0.3 + wind * 1.5;
    for (var ci = 0; ci < st.canopyData.length; ci++) {
      var b = st.canopyData[ci];
      var rz = Math.sin(t * 1.25 + b.phase) * 0.022 * swayK;
      var rx = Math.cos(t * 0.95 + b.phase) * 0.014 * swayK;
      var y1 = b.oy * Math.cos(rx) - b.oz * Math.sin(rx);
      var z1 = b.oy * Math.sin(rx) + b.oz * Math.cos(rx);
      csDummyObj.position.set(b.px + b.ox * Math.cos(rz) - y1 * Math.sin(rz),
        b.py + b.ox * Math.sin(rz) + y1 * Math.cos(rz), b.pz + z1);
      csDummyObj.rotation.set(rx, 0, rz);
      csDummyObj.scale.set(b.r, b.r * b.sy, b.r);
      csDummyObj.updateMatrix();
      st.canopy.setMatrixAt(ci, csDummyObj.matrix);
    }
    st.canopy.instanceMatrix.needsUpdate = true;
  }
  if (st.branches && st.branchData.length) { /* dead crowns creak in the wind */
    if (!csDummyObj) csDummyObj = new THREE.Object3D();
    if (!csTmpVec) { csTmpVec = new THREE.Vector3(); csUpVec = new THREE.Vector3(0, 1, 0); }
    var bSwayK = 0.3 + wind * 1.5;
    for (var bi2 = 0; bi2 < st.branchData.length; bi2++) {
      var br = st.branchData[bi2];
      var brz = Math.sin(t * 1.25 + br.phase) * 0.022 * bSwayK;
      var brx = Math.cos(t * 0.95 + br.phase) * 0.014 * bSwayK;
      var cX = Math.cos(brx), sX = Math.sin(brx), cZ = Math.cos(brz), sZ = Math.sin(brz);
      var ay1 = br.ay * cX - br.az * sX, az1 = br.ay * sX + br.az * cX;
      var by1 = br.by * cX - br.bz * sX, bz1 = br.by * sX + br.bz * cX;
      var ax2 = br.ax * cZ - ay1 * sZ, ay2 = br.ax * sZ + ay1 * cZ;
      var bx2 = br.bx * cZ - by1 * sZ, by2 = br.bx * sZ + by1 * cZ;
      csTmpVec.set(bx2 - ax2, by2 - ay2, bz1 - az1);
      var blen = csTmpVec.length() || 0.001;
      csDummyObj.position.set(br.px + (ax2 + bx2) / 2, br.py + (ay2 + by2) / 2, br.pz + (az1 + bz1) / 2);
      csDummyObj.quaternion.setFromUnitVectors(csUpVec, csTmpVec.normalize());
      csDummyObj.scale.set(br.r, blen, br.r);
      csDummyObj.updateMatrix();
      st.branches.setMatrixAt(bi2, csDummyObj.matrix);
    }
    st.branches.instanceMatrix.needsUpdate = true;
  }

  /* rain points around the hero, recycled deterministically */
  var rp = st.rain.geometry.attributes.position, seeds = st.rainSeeds;
  var drift = wind * 3.4;
  for (var i = 0; i < rp.count; i++) {
    var sx = seeds[i * 4], sy = seeds[i * 4 + 1], sz = seeds[i * 4 + 2], fall = seeds[i * 4 + 3];
    var yy = ((sy - t * fall) % 15 + 15) % 15;
    var xx = ((sx + t * drift + 15) % 30 + 30) % 30 - 15;
    rp.setXYZ(i, H.x + xx, H.y + yy - 0.4, H.z + sz);
  }
  rp.needsUpdate = true;
  st.rain.geometry.setDrawRange(0, Math.floor(rp.count * clamp(rain * 1.15, 0, 1)));
  st.rainMat.opacity = 0.62 * clamp(rain * 1.6, 0, 1);
  var sp = st.splash.geometry.attributes.position, sseeds = st.splashSeeds;
  for (i = 0; i < sp.count; i++) {
    var pulse = (t * 2.6 + sseeds[i * 3 + 2]) % 1;
    sp.setXYZ(i, H.x + sseeds[i * 3], H.y + 0.03 + pulse * 0.07, H.z + sseeds[i * 3 + 1]);
  }
  sp.needsUpdate = true;
  st.splashMat.opacity = 0.5 * rain;
  st.splash.geometry.setDrawRange(0, Math.floor(sp.count * rain));

  /* camera */
  var cam = csCameraAt(t);
  camera.position.set(cam.pos[0] + CS_OFF.x, cam.pos[1], cam.pos[2] + CS_OFF.z);
  camera.lookAt(cam.target[0] + CS_OFF.x, cam.target[1], cam.target[2] + CS_OFF.z);

  /* DOM: letterbox, subtitle, fade, skip hint */
  if (st.dom) {
    var barH = (7 * csSS(0, 0.9, t)).toFixed(2) + 'vh';
    st.dom.top.style.height = barH;
    st.dom.bottom.style.height = barH;
    var sub = csSubtitleAt(t);
    if (st.dom.subText !== sub.text) { st.dom.sub.textContent = sub.text; st.dom.subText = sub.text; }
    st.dom.sub.style.opacity = sub.opacity.toFixed(3);
    st.dom.fade.style.opacity = csFadeAt(t).toFixed(3);
    var hintO = csSS(1.6, 2.4, t) * (1 - csSS(55, 56.5, t)) * 0.85;
    st.dom.hint.style.opacity = hintO.toFixed(3);
    if (st.eDownAt >= 0) {
      var held = clamp((performance.now() - st.eDownAt) / 800, 0, 1);
      st.dom.hint.textContent = 'Skipping… ' + Math.round(held * 100) + '%';
    } else if (st.dom.hintText !== 'skip') {
      st.dom.hint.textContent = 'Hold E or press Esc to skip';
      st.dom.hintText = 'skip';
    }
  }
  csAudioUpdate(t, rain, wind);
}

/* ---------------- synthesized audio (AU buses, fully guarded) ------------- */
function csAudioReady() { return typeof AU !== 'undefined' && AU && AU.ctx; }
function csNoiseBuffer(C, sec) {
  var b = C.createBuffer(1, Math.floor(C.sampleRate * sec), C.sampleRate);
  var d = b.getChannelData(0);
  for (var i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  return b;
}
function csAudioStart() {
  csAudioStop();
  if (!csAudioReady()) return;
  var C = AU.ctx;
  var ambBus = AU.amb || AU.master || C.destination;
  var sfxBus = AU.sfx || AU.master || C.destination;
  var A = { sources: [], noise: csNoiseBuffer(C, 3) };
  A.out = C.createGain(); A.out.gain.value = 1; A.out.connect(ambBus);
  /* engine: saw + sub through lowpass, putter LFO on the gain */
  A.engOsc = C.createOscillator(); A.engOsc.type = 'sawtooth'; A.engOsc.frequency.value = 64;
  A.engSub = C.createOscillator(); A.engSub.type = 'square'; A.engSub.frequency.value = 32;
  var subGain = C.createGain(); subGain.gain.value = 0.55;
  A.engFilter = C.createBiquadFilter(); A.engFilter.type = 'lowpass'; A.engFilter.frequency.value = 540;
  A.engGain = C.createGain(); A.engGain.gain.value = 0;
  A.putterLfo = C.createOscillator(); A.putterLfo.type = 'sine'; A.putterLfo.frequency.value = 19;
  A.putterDepth = C.createGain(); A.putterDepth.gain.value = 0;
  A.engOsc.connect(A.engFilter); A.engSub.connect(subGain); subGain.connect(A.engFilter);
  A.engFilter.connect(A.engGain); A.engGain.connect(sfxBus);
  A.putterLfo.connect(A.putterDepth); A.putterDepth.connect(A.engGain.gain);
  /* wind: looped noise through a wandering bandpass */
  A.windSrc = C.createBufferSource(); A.windSrc.buffer = A.noise; A.windSrc.loop = true;
  A.windFilter = C.createBiquadFilter(); A.windFilter.type = 'bandpass';
  A.windFilter.frequency.value = 420; A.windFilter.Q.value = 0.55;
  A.windGain = C.createGain(); A.windGain.gain.value = 0;
  var windLfo = C.createOscillator(); windLfo.frequency.value = 0.09;
  var windLfoDepth = C.createGain(); windLfoDepth.gain.value = 130;
  windLfo.connect(windLfoDepth); windLfoDepth.connect(A.windFilter.frequency);
  A.windSrc.connect(A.windFilter); A.windFilter.connect(A.windGain); A.windGain.connect(A.out);
  /* rain: looped noise, highpassed patter */
  A.rainSrc = C.createBufferSource(); A.rainSrc.buffer = A.noise; A.rainSrc.loop = true;
  A.rainSrc.playbackRate.value = 1.37;
  var rainHp = C.createBiquadFilter(); rainHp.type = 'highpass'; rainHp.frequency.value = 1350;
  var rainLp = C.createBiquadFilter(); rainLp.type = 'lowpass'; rainLp.frequency.value = 6800;
  A.rainGain = C.createGain(); A.rainGain.gain.value = 0;
  A.rainSrc.connect(rainHp); rainHp.connect(rainLp); rainLp.connect(A.rainGain); A.rainGain.connect(A.out);
  [A.engOsc, A.engSub, A.putterLfo, A.windSrc, A.rainSrc, windLfo].forEach(function (s) {
    try { s.start(); } catch (e) { /* already started */ }
    A.sources.push(s);
  });
  csState.audio = A;
}
function csAudioStop() {
  var A = csState.audio;
  if (!A) return;
  csState.audio = null;
  A.sources.forEach(function (s) { try { s.stop(); } catch (e) { /* noop */ } });
  [A.out, A.engGain, A.windGain, A.rainGain].forEach(function (n) {
    if (n) try { n.disconnect(); } catch (e) { /* noop */ }
  });
}
function csEngineLevel(t) {
  if (t < 6) return { level: 0.15, freq: 64 + Math.sin(t * 6.3) * 3 };
  if (t > 8.6) return { level: 0, freq: 30 };
  var u = (t - 6) / 2.6;
  var gate = (Math.sin(t * 21) + Math.sin(t * 7.7 + 1.3)) > (u * 1.5 - 0.4) ? 1 : 0.12;
  return { level: 0.16 * (1 - u * 0.75) * gate, freq: lerp(62, 33, u) + Math.sin(t * 17) * 4 };
}
function csAudioUpdate(t, rain, wind) {
  var A = csState.audio;
  if (!A || !csAudioReady()) return;
  var muffle = 1 - csSS(56.9, 57.7, t) * 0.68;             /* door locked: storm outside */
  var endFade = 1 - csSS(59.2, 60, t) * 0.85;
  A.out.gain.value = endFade;
  var eng = csEngineLevel(t);
  A.engGain.gain.value = eng.level;
  A.putterDepth.gain.value = eng.level * 0.72;
  A.putterLfo.frequency.value = 11 + eng.freq * 0.14;
  A.engOsc.frequency.value = eng.freq;
  A.engSub.frequency.value = eng.freq * 0.5;
  A.engFilter.frequency.value = 320 + eng.freq * 4.2;
  A.windGain.gain.value = (0.012 + wind * 0.15) * muffle;
  A.windFilter.frequency.value = 330 + wind * 520;
  A.rainGain.gain.value = rain * 0.21 * muffle;
}
function csSfxBus() { return AU.sfx || AU.master || AU.ctx.destination; }
function csThunder(vol) {
  if (!csAudioReady()) return;
  var C = AU.ctx, t = C.currentTime;
  var src = C.createBufferSource(); src.buffer = csState.audio ? csState.audio.noise : csNoiseBuffer(C, 3);
  var f = C.createBiquadFilter(); f.type = 'lowpass';
  f.frequency.setValueAtTime(430, t);
  f.frequency.exponentialRampToValueAtTime(52, t + 2.4);
  var g = C.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(0.5 * vol, t + 0.07);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 2.9);
  src.connect(f); f.connect(g); g.connect(csSfxBus());
  src.start(t); src.stop(t + 3);
  var sub = C.createOscillator(); sub.type = 'sine'; sub.frequency.value = 37;
  var sg = C.createGain();
  sg.gain.setValueAtTime(0.0001, t);
  sg.gain.exponentialRampToValueAtTime(0.22 * vol, t + 0.12);
  sg.gain.exponentialRampToValueAtTime(0.0001, t + 2.2);
  sub.connect(sg); sg.connect(csSfxBus());
  sub.start(t); sub.stop(t + 2.3);
}
function csSputter() { /* kick-start: chuffs, catches nothing, dies */
  if (!csAudioReady()) return;
  var C = AU.ctx, t = C.currentTime;
  var o = C.createOscillator(); o.type = 'sawtooth';
  o.frequency.setValueAtTime(96, t);
  o.frequency.exponentialRampToValueAtTime(36, t + 0.55);
  var f = C.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 620;
  var g = C.createGain();
  g.gain.setValueAtTime(0.0001, t);
  for (var i = 0; i < 5; i++) {
    var pt = t + 0.05 + i * 0.1;
    g.gain.linearRampToValueAtTime(0.17 * (1 - i * 0.16), pt);
    g.gain.linearRampToValueAtTime(0.02, pt + 0.055);
  }
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.62);
  o.connect(f); f.connect(g); g.connect(csSfxBus());
  o.start(t); o.stop(t + 0.7);
  csNoiseHit(0.09, 750, 0.1, 'bandpass');
}
function csNoiseHit(dur, freq, vol, type) {
  if (!csAudioReady()) return;
  var C = AU.ctx, t = C.currentTime;
  var src = C.createBufferSource();
  src.buffer = csState.audio ? csState.audio.noise : csNoiseBuffer(C, 1);
  var f = C.createBiquadFilter(); f.type = type || 'lowpass'; f.frequency.value = freq;
  var g = C.createGain();
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  src.connect(f); f.connect(g); g.connect(csSfxBus());
  src.start(t, Math.random() * 1.5); src.stop(t + dur + 0.05);
}
function csCreak(vol, dur) {
  if (!csAudioReady()) return;
  var C = AU.ctx, t = C.currentTime;
  var o = C.createOscillator(); o.type = 'sawtooth';
  o.frequency.setValueAtTime(150, t);
  o.frequency.linearRampToValueAtTime(88, t + dur * 0.55);
  o.frequency.linearRampToValueAtTime(64, t + dur);
  var f = C.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 760; f.Q.value = 4.5;
  var g = C.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + dur * 0.3);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(f); f.connect(g); g.connect(csSfxBus());
  o.start(t); o.stop(t + dur + 0.05);
  csNoiseHit(dur * 0.8, 1900, vol * 0.32, 'bandpass');
}
function csThud(vol) {
  if (!csAudioReady()) return;
  var C = AU.ctx, t = C.currentTime;
  var o = C.createOscillator(); o.type = 'sine';
  o.frequency.setValueAtTime(58, t);
  o.frequency.exponentialRampToValueAtTime(29, t + 0.4);
  var g = C.createGain();
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.5);
  o.connect(g); g.connect(csSfxBus());
  o.start(t); o.stop(t + 0.55);
  csNoiseHit(0.16, 320, vol * 0.8, 'lowpass');
}
function csTrySfx(name, arg) {
  try {
    if (typeof SFX !== 'undefined' && SFX && typeof SFX[name] === 'function') { SFX[name](arg); return true; }
  } catch (e) { /* fall through to synth */ }
  return false;
}

/* ---------------- event cues ---------------------------------------------- */
function csBuildEvents() {
  var ev = [];
  function at(t, fn) { ev.push({ t: t, fn: fn }); }
  [6.8, 7.55, 8.25].forEach(function (t) {
    at(t, function () { csNoiseHit(0.13, 460, 0.26, 'lowpass'); csThud(0.1); }); /* backfire pops */
  });
  CS_KICKS.forEach(function (t) { at(t + 0.42, csSputter); });
  var thunderDelays = [0.5, 1.4, 1.0, 0.8, 1.2, 0.7, 0.6];
  CS_FLASHES.forEach(function (fl, i) {
    at(fl[0] + thunderDelays[i], function () { csThunder(fl[1]); });
  });
  at(34.15, function () { csCreak(0.05, 0.7); });                       /* gate groans */
  at(48.95, function () { csCreak(0.085, 1.15); });                     /* door creaks ajar alone */
  at(51.85, function () { if (!csTrySfx('door', true)) csCreak(0.16, 1.9); });
  at(54.7, function () { csCreak(0.05, 0.8); });                        /* hinges settle */
  at(56.88, function () { if (!csTrySfx('doorClose')) csThud(0.5); else csThud(0.22); });
  at(57.35, function () { if (!csTrySfx('locked')) { csNoiseHit(0.06, 2100, 0.14, 'highpass'); } });
  /* wet footfalls from the gait phase table */
  var table = csState.phaseTable, step = csState.phaseStep, lastStep = -1;
  if (table) {
    for (var i = 0; i < table.length; i++) {
      var t = i * step, sIdx = Math.floor(table[i] / Math.PI);
      if (sIdx !== lastStep) {
        lastStep = sIdx;
        if (t > 28.6 && t < 43.4 || t > 54.6 && t < 56.6) {
          (function (tt) {
            var sp = csHeroSpeed(tt);
            if (sp < 0.55) return;
            var wet = csRainI(tt);
            at(tt, function () {
              csNoiseHit(0.1, 380 + sp * 130, 0.035 + sp * 0.02, 'lowpass');
              if (wet > 0.3) csNoiseHit(0.14, 1500, 0.03 * wet, 'bandpass');
            });
          })(t);
        }
      }
    }
  }
  ev.sort(function (a, b) { return a.t - b.t; });
  csState.events = ev;
}
function csResetEventIdx(t) {
  var idx = 0;
  while (idx < csState.events.length && csState.events[idx].t <= t) idx++;
  csState.eventIdx = idx;
}

/* ---------------- DOM overlay --------------------------------------------- */
function csDomCreate() {
  csDomRemove();
  var root = document.createElement('div');
  root.id = 'cs-overlay';
  root.style.cssText = 'position:fixed;inset:0;z-index:60;pointer-events:none;overflow:hidden;';
  function div(css) {
    var d = document.createElement('div');
    d.style.cssText = css; root.appendChild(d); return d;
  }
  var fade = div('position:absolute;inset:0;background:#000;opacity:1;');
  var top = div('position:absolute;left:0;right:0;top:0;height:0;background:#000;');
  var bottom = div('position:absolute;left:0;right:0;bottom:0;height:0;background:#000;');
  var sub = div('position:absolute;left:6%;right:6%;bottom:11.5vh;text-align:center;' +
    'color:#ece4d0;font:italic 500 21px/1.35 Georgia,"Times New Roman",serif;' +
    'text-shadow:0 2px 10px rgba(0,0,0,.95),0 0 3px rgba(0,0,0,.9);opacity:0;');
  var hint = div('position:absolute;right:20px;bottom:8.6vh;color:rgba(232,232,232,.8);' +
    'font:13px/1.3 system-ui,sans-serif;text-shadow:0 1px 6px rgba(0,0,0,.9);opacity:0;');
  document.body.appendChild(root);
  csState.dom = { root: root, fade: fade, top: top, bottom: bottom, sub: sub, hint: hint, subText: null, hintText: null };
}
function csDomRemove() {
  if (csState.dom && csState.dom.root && csState.dom.root.parentNode)
    csState.dom.root.parentNode.removeChild(csState.dom.root);
  csState.dom = null;
}

/* ---------------- scene state save / restore ------------------------------ */
function csSceneEnter() {
  if (csState.saved) return;
  var saved = { fov: camera.fov, exposure: renderer ? renderer.toneMappingExposure : 1 };
  if (scene.fog) {
    saved.fogDensity = scene.fog.density;
    saved.fogColor = scene.fog.color.getHex();
  } else {
    scene.fog = new THREE.FogExp2(0x0a0f18, 0.011);
    saved.fogCreated = true;
  }
  if (scene.background && scene.background.isColor) saved.bg = scene.background.getHex();
  csState.saved = saved;
  scene.fog.density = 0.011;
  scene.fog.color.setHex(0x0a0f18);
  if (scene.background && scene.background.isColor) scene.background.setHex(0x070b14);
  camera.fov = 58; camera.updateProjectionMatrix();
  if (renderer) renderer.toneMappingExposure = 1.14;
}
function csSceneExit() {
  var saved = csState.saved;
  if (!saved) return;
  csState.saved = null;
  if (saved.fogCreated) scene.fog = null;
  else if (scene.fog) { scene.fog.density = saved.fogDensity; scene.fog.color.setHex(saved.fogColor); }
  if (saved.bg != null && scene.background && scene.background.isColor) scene.background.setHex(saved.bg);
  camera.fov = saved.fov; camera.updateProjectionMatrix();
  if (renderer) renderer.toneMappingExposure = saved.exposure;
}

/* ---------------- skip input ---------------------------------------------- */
function csKeysOn() {
  csKeysOff();
  var down = function (e) {
    if (!csState.active) return;
    if (e.code === 'Escape') { skipCutscene(); return; }
    if (e.code === 'KeyE' && !e.repeat && csState.eDownAt < 0)
      csState.eDownAt = performance.now();
  };
  var up = function (e) {
    if (e.code === 'KeyE') {
      csState.eDownAt = -1;
      if (csState.dom) csState.dom.hintText = null;
    }
  };
  window.addEventListener('keydown', down);
  window.addEventListener('keyup', up);
  csState.keyHandlers = { down: down, up: up };
}
function csKeysOff() {
  if (!csState.keyHandlers) return;
  window.removeEventListener('keydown', csState.keyHandlers.down);
  window.removeEventListener('keyup', csState.keyHandlers.up);
  csState.keyHandlers = null;
  csState.eDownAt = -1;
}

/* ---------------- public API ---------------------------------------------- */
function buildCutscene() {
  if (csState.built) return;
  if (typeof scene === 'undefined' || !scene) return;
  csSeed = 1234567;
  var T = csTextures();
  var g = csGroup(scene, CS_OFF.x, 0, CS_OFF.z);
  csState.group = g;
  csState.ambLight = new THREE.AmbientLight(0x33405c, 0.16);
  g.add(csState.ambLight);
  csState.moonLight = new THREE.DirectionalLight(0x8fa8d8, 0.34);
  csState.moonLight.position.set(-34, 42, 26);
  csState.moonLight.target.position.set(4, 0, -14);
  g.add(csState.moonLight); g.add(csState.moonLight.target);
  csState.boltLight = new THREE.DirectionalLight(0xcfe0ff, 0);
  csState.boltLight.position.set(36, 44, 30);
  csState.boltLight.target.position.set(2, 2, -24);
  g.add(csState.boltLight); g.add(csState.boltLight.target);
  csBuildEnvironment(g, T);
  csBuildFacade(g, T);
  csState.bike = csBuildBike(g, T);
  csState.hero = csBuildHero(g, T);
  csBuildRain(g, T);
  csBuildPhaseTable();
  csBuildEvents();
  g.visible = false;
  csState.built = true;
  csApplyFrame(0);
}
function csActivate() {
  buildCutscene();
  if (!csState.built) return false;
  csState.group.visible = true;
  csSceneEnter();
  if (!csState.dom) csDomCreate();
  csKeysOn();
  csState.active = true;
  csState.finished = false;
  return true;
}
function startCutscene(onDone) {
  if (!csActivate()) { if (onDone) onDone(); return; }
  csState.onDone = onDone || null;
  csState.t = 0; csState.lastT = 0;
  csResetEventIdx(0);
  csAudioStart();
  csApplyFrame(0);
}
function updateCutscene(dt) {
  if (!csState.active || csState.finished) return;
  dt = clamp(dt || 0, 0, 0.05);
  csState.lastT = csState.t;
  csState.t = Math.min(CUTSCENE_DURATION, csState.t + dt);
  while (csState.eventIdx < csState.events.length &&
         csState.events[csState.eventIdx].t <= csState.t) {
    try { csState.events[csState.eventIdx].fn(); } catch (e) { /* audio cue failed; keep going */ }
    csState.eventIdx++;
  }
  csApplyFrame(csState.t);
  if (csState.eDownAt >= 0 && performance.now() - csState.eDownAt >= 800) {
    skipCutscene();
    return;
  }
  if (csState.t >= CUTSCENE_DURATION) csFinish();
}
function seekCutscene(t) {
  if (!csState.active) { if (!csActivate()) return; }
  csState.t = clamp(t || 0, 0, CUTSCENE_DURATION);
  csState.lastT = csState.t;
  csResetEventIdx(csState.t);
  csApplyFrame(csState.t);
}
function skipCutscene() {
  if (csState.active && !csState.finished) csFinish();
}
function csFinish() {
  if (csState.finished) return;
  csState.finished = true;
  csState.active = false;
  csAudioStop();
  csKeysOff();
  csDomRemove();
  if (csState.group) csState.group.visible = false;
  csSceneExit();
  var cb = csState.onDone;
  csState.onDone = null;
  if (cb) cb();
}
function cutsceneActive() { return !!csState.active; }
function cutsceneTime() { return csState.t; }
