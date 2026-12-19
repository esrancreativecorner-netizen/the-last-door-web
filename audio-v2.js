/* THE LAST DOOR v2.0 — physical audio module (audio-v2.js)
   Loaded by a classic <script> tag AFTER game.js. Top-level code only
   defines functions/objects; nothing runs until installPhysicalAudio()
   is called at the end of audioInit() (after the AU buses exist).

   No external samples. Everything is Web Audio synthesis:
   - Modal synthesis: banks of decaying sine partials at inharmonic
     ratios, per material (tin, kolshi, glass, wood, ...).
   - Karplus-Strong generated buffers for piano-string body.
   - Filtered white/pink noise for friction, rustle, footsteps, air.
   - Stick-slip friction models for door/drawer creaks (wandering
     sawtooth + band-passed noise with irregular amplitude pulses).
   - Generated stereo convolution reverb (noise-decay impulse).
   All composition is original (D-minor score written for this game).

   Routing: SFX voices -> internal chain -> AU.sfx (slider/mute apply).
            Score + tension -> internal chain -> AU.music.
   Reverb returns land on the same bus as their dry signal, so the
   music/sfx sliders control their own wet tails too. */

/* ------------------------------------------------------------------ */
/* Module state (single object, prefixed names avoid collisions)       */
/* ------------------------------------------------------------------ */
const PA2 = {
  installed: false,
  ctx: null,
  sfxIn: null, sfxVerbIn: null,          // dry input / reverb send (SFX)
  musIn: null, musVerbIn: null, duck: null, // score input / send / mode duck
  tensionGain: null, tensionFilter: null, tensionVal: 0, lastPulse: 0,
  noiseWhite: null, noisePink: null,
  ksCache: {}, ksCount: 0,
  scoreTimer: null, nextBarTime: 0, barIdx: 0,
  foot: 0, humIdx: 0, lastRoll: {}, clockAlt: 0, ghostStep: 0
};

/* ------------------------------------------------------------------ */
/* Small utilities (fall back gracefully if a global is missing)       */
/* ------------------------------------------------------------------ */
function paClamp(v, a, b) {
  if (typeof clamp === 'function') return clamp(v, a, b);
  return Math.max(a, Math.min(b, v));
}
function paR(a, b) {
  if (typeof rand === 'function') return rand(a, b);
  return a + Math.random() * (b - a);
}
function paPick(arr) { return arr[Math.floor(Math.random() * arr.length)]; }
function paMidi(m) { return 440 * Math.pow(2, (m - 69) / 12); }
function paReady() {
  return typeof AU !== 'undefined' && !!AU && !!AU.ctx &&
         PA2.installed && PA2.ctx === AU.ctx;
}
function paNow() { return PA2.ctx.currentTime; }

/* Connect a voice output to the SFX or music chain, with a reverb send. */
function paConnect(node, wet, dest) {
  if (dest === 'mus') {
    node.connect(PA2.musIn);
    if (wet > 0) {
      var sm = PA2.ctx.createGain(); sm.gain.value = wet;
      node.connect(sm); sm.connect(PA2.musVerbIn);
    }
  } else {
    node.connect(PA2.sfxIn);
    if (wet > 0) {
      var ss = PA2.ctx.createGain(); ss.gain.value = wet;
      node.connect(ss); ss.connect(PA2.sfxVerbIn);
    }
  }
}

/* Percussive gain envelope: fast attack, exponential decay. */
function paEnv(t, peak, attack, decay) {
  var g = PA2.ctx.createGain();
  peak = Math.max(peak, 0.0002);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(peak, t + Math.max(attack, 0.001));
  g.gain.exponentialRampToValueAtTime(0.0001, t + attack + Math.max(decay, 0.01));
  return g;
}

/* ------------------------------------------------------------------ */
/* Generated buffers: white noise, pink noise, reverb impulse, KS     */
/* ------------------------------------------------------------------ */
function paMakeNoiseBuffers(C) {
  var len = Math.floor(C.sampleRate * 3);
  var white = C.createBuffer(1, len, C.sampleRate);
  var wd = white.getChannelData(0);
  for (var i = 0; i < len; i++) wd[i] = Math.random() * 2 - 1;
  PA2.noiseWhite = white;
  /* Pink-ish noise (Paul Kellet filter) for friction / rustle / air. */
  var pink = C.createBuffer(1, len, C.sampleRate);
  var pd = pink.getChannelData(0);
  var b0 = 0, b1 = 0, b2 = 0;
  for (var j = 0; j < len; j++) {
    var w = Math.random() * 2 - 1;
    b0 = 0.99765 * b0 + w * 0.0990460;
    b1 = 0.96300 * b1 + w * 0.2965164;
    b2 = 0.57000 * b2 + w * 1.0526913;
    pd[j] = (b0 + b1 + b2 + w * 0.1848) * 0.22;
  }
  PA2.noisePink = pink;
}

/* Stereo noise-decay impulse: warm (one-pole smoothed), ~3.2 s tail,
   a few sparse early reflections. One IR shared by both convolvers. */
function paMakeImpulse(C) {
  var dur = 3.2, len = Math.floor(C.sampleRate * dur);
  var buf = C.createBuffer(2, len, C.sampleRate);
  for (var ch = 0; ch < 2; ch++) {
    var d = buf.getChannelData(ch), last = 0;
    for (var i = 0; i < len; i++) {
      var p = i / len;
      var decay = Math.pow(1 - p, 2.7);
      var white = Math.random() * 2 - 1;
      last = last * 0.68 + white * 0.32;      /* darken the tail */
      d[i] = last * decay * 0.9;
    }
    /* early reflections */
    [0.031, 0.057, 0.089, 0.137, 0.191].forEach(function (tap, k) {
      var idx = Math.floor((tap + ch * 0.007) * C.sampleRate);
      if (idx < len) d[idx] += (k % 2 ? -1 : 1) * 0.22 * Math.pow(0.72, k);
    });
  }
  return buf;
}

/* Karplus-Strong plucked-string buffer, cached per pitch. Excitation
   is a low-passed noise burst; the feedback loop is the classic
   two-sample average with a frequency-dependent damping factor. */
function paKSBuffer(freq, dur) {
  var key = Math.round(12 * Math.log2(freq / 440)) + ':' + Math.round(dur * 2);
  if (PA2.ksCache[key]) return PA2.ksCache[key];
  if (PA2.ksCount > 48) { PA2.ksCache = {}; PA2.ksCount = 0; }
  var C = PA2.ctx, sr = C.sampleRate;
  var len = Math.floor(sr * dur);
  var buf = C.createBuffer(1, len, sr);
  var d = buf.getChannelData(0);
  var N = Math.max(2, Math.round(sr / freq));
  var damp = paClamp(0.9985 - freq / 160000, 0.9915, 0.9978);
  var last = 0, i;
  for (i = 0; i < N && i < len; i++) {           /* excitation burst */
    var w = Math.random() * 2 - 1;
    last = last * 0.55 + w * 0.45;
    d[i] = last * (1 - i / N * 0.35);
  }
  for (i = N; i < len; i++) {
    var prev = (i - N - 1 >= 0) ? d[i - N - 1] : d[i - N];
    d[i] = damp * 0.5 * (d[i - N] + prev);
  }
  PA2.ksCache[key] = buf; PA2.ksCount++;
  return buf;
}

/* ------------------------------------------------------------------ */
/* Core voices                                                         */
/* ------------------------------------------------------------------ */

/* Modal bank: modes = [[ratio, amp, decaySec], ...] over a base freq.
   opts: {pitchDrop (end/start freq factor), bright (high-mode weight),
          type (oscillator type), detune (cents spread)}            */
function paModal(t, base, modes, vol, wet, dest, opts) {
  opts = opts || {};
  var C = PA2.ctx;
  var out = C.createGain(); out.gain.value = 1;
  paConnect(out, wet || 0, dest);
  var bright = (opts.bright === undefined) ? 1 : opts.bright;
  modes.forEach(function (m, i) {
    var ratio = m[0], amp = m[1], decay = m[2];
    var w = (i === 0) ? 1 : (0.3 + 0.7 * bright);
    var f = base * ratio * paR(0.998, 1.002);
    if (f > 16000) return;
    var o = C.createOscillator();
    o.type = opts.type || 'sine';
    o.frequency.setValueAtTime(f, t);
    if (opts.pitchDrop) {
      o.frequency.exponentialRampToValueAtTime(
        Math.max(20, f * opts.pitchDrop), t + Math.min(decay, 0.25));
    }
    if (opts.detune) o.detune.value = paR(-opts.detune, opts.detune);
    var g = paEnv(t, vol * amp * w, 0.002, decay * paR(0.85, 1.15));
    o.connect(g); g.connect(out);
    o.start(t); o.stop(t + decay + 0.15);
  });
  return out;
}

/* Filtered noise burst. opts: {pink, freqEnd, attack, q, rate} */
function paNoise(t, dur, vol, type, freq, wet, dest, opts) {
  opts = opts || {};
  var C = PA2.ctx;
  var src = C.createBufferSource();
  src.buffer = opts.pink ? PA2.noisePink : PA2.noiseWhite;
  src.loop = true;
  src.playbackRate.value = (opts.rate || 1) * paR(0.94, 1.06);
  var f = C.createBiquadFilter();
  f.type = type || 'lowpass';
  f.frequency.setValueAtTime(freq * paR(0.92, 1.08), t);
  if (opts.freqEnd) {
    f.frequency.exponentialRampToValueAtTime(Math.max(30, opts.freqEnd), t + dur);
  }
  f.Q.value = opts.q || 0.7;
  var g = paEnv(t, vol, opts.attack || 0.004, dur);
  src.connect(f); f.connect(g);
  paConnect(g, wet || 0, dest);
  src.start(t, paR(0, 2.2));
  src.stop(t + dur + 0.15);
  return g;
}

/* Single oscillator tone with optional slide / low-pass. */
function paTone(t, freq, dur, vol, type, wet, dest, opts) {
  opts = opts || {};
  var C = PA2.ctx;
  var o = C.createOscillator();
  o.type = type || 'sine';
  o.frequency.setValueAtTime(freq, t);
  if (opts.slideTo) o.frequency.exponentialRampToValueAtTime(opts.slideTo, t + dur);
  if (opts.detune) o.detune.value = opts.detune;
  var g = paEnv(t, vol, opts.attack || 0.005, dur);
  if (opts.lp) {
    var f = C.createBiquadFilter();
    f.type = 'lowpass'; f.frequency.value = opts.lp;
    o.connect(f); f.connect(g);
  } else {
    o.connect(g);
  }
  paConnect(g, wet || 0, dest);
  o.start(t); o.stop(t + dur + 0.15);
  return o;
}

/* Soft body thud: pitch-dropping sine + low-passed noise. */
function paThud(t, vol, freq, wet, dest) {
  paTone(t, freq * paR(0.94, 1.06), 0.2, vol, 'sine', wet, dest,
         { slideTo: freq * 0.52, attack: 0.003 });
  paNoise(t, 0.09, vol * 0.55, 'lowpass', 420, wet, dest, { pink: true });
}

/* Tiny mechanical click (latch, switch, ratchet tooth). */
function paClick(t, vol, freq, wet) {
  paNoise(t, 0.028, vol, 'bandpass', freq || 2400, wet || 0.08, 'sfx', { q: 1.6 });
  paTone(t, (freq || 2400) * 0.62, 0.03, vol * 0.35, 'triangle', wet || 0.08, 'sfx');
}

/* Stick-slip friction: a sawtooth whose pitch random-walks between
   f0..f1 through a wandering band-pass, amplitude broken into
   irregular pulses (grip-release-grip), plus matching friction noise.
   This is the door-creak / drawer-slide / valve-squeak model. */
function paStickSlip(t, dur, vol, f0, f1, filterBase, wet, dest) {
  var C = PA2.ctx;
  var o = C.createOscillator(); o.type = 'sawtooth';
  var src = C.createBufferSource();
  src.buffer = PA2.noisePink; src.loop = true;
  var f = C.createBiquadFilter();
  f.type = 'bandpass'; f.Q.value = 7;
  var g = C.createGain(); g.gain.value = 0.0001;
  var ng = C.createGain(); ng.gain.value = 0.35;
  o.connect(f); src.connect(ng); ng.connect(f); f.connect(g);
  paConnect(g, wet || 0.2, dest);
  var steps = Math.max(4, Math.floor(dur / 0.055));
  var freq = paR(f0, f1);
  o.frequency.setValueAtTime(freq, t);
  f.frequency.setValueAtTime(filterBase * paR(0.85, 1.15), t);
  g.gain.setValueAtTime(0.0001, t);
  for (var i = 1; i <= steps; i++) {
    var tt = t + (dur * i) / steps;
    freq = paClamp(freq * paR(0.82, 1.22), Math.min(f0, f1) * 0.8, Math.max(f0, f1) * 1.25);
    o.frequency.linearRampToValueAtTime(freq, tt);
    f.frequency.linearRampToValueAtTime(filterBase * paR(0.7, 1.45), tt);
    var env = Math.sin(Math.PI * i / steps);        /* swell then settle */
    var pulse = (Math.random() < 0.3) ? 0.15 : paR(0.55, 1); /* stick dips */
    g.gain.linearRampToValueAtTime(Math.max(0.0002, vol * env * pulse), tt);
  }
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur + 0.06);
  o.start(t); o.stop(t + dur + 0.12);
  src.start(t, paR(0, 2)); src.stop(t + dur + 0.12);
}

/* Struck bell: classic inharmonic partial set (hum, prime, tierce,
   quint, nominal...) with long decays + strike noise. */
function paBell(t, freq, vol, wet, dest) {
  paModal(t, freq, [
    [0.5, 0.55, 3.4], [1.0, 1.0, 2.7], [1.19, 0.5, 1.9], [1.5, 0.42, 1.5],
    [2.0, 0.36, 1.1], [2.74, 0.22, 0.7], [3.36, 0.12, 0.45], [4.07, 0.07, 0.3]
  ], vol, wet, dest, {});
  paNoise(t, 0.04, vol * 0.5, 'bandpass', freq * 2.1, wet, dest, { q: 1.2 });
}

/* Piano-like note: Karplus-Strong string body + inharmonic partials
   + hammer noise. Velocity brightens the low-pass, as on a real piano. */
function paPiano(t, freq, vel, wet, dest) {
  var C = PA2.ctx;
  vel = paClamp(vel === undefined ? 0.6 : vel, 0.02, 1);
  var peak = 0.24 * vel;
  var dur = paClamp(380 / freq, 0.9, 3.0);
  var src = C.createBufferSource();
  src.buffer = paKSBuffer(freq, Math.min(dur + 0.4, 3.4));
  var lp = C.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.value = 1500 + vel * 3600 + freq * 1.2;
  var g = paEnv(t, peak * 0.85, 0.003, dur);
  src.connect(lp); lp.connect(g);
  paConnect(g, wet, dest);
  src.start(t); src.stop(t + dur + 0.2);
  paModal(t, freq, [
    [1, 0.55, dur], [2.0, 0.26, dur * 0.55],
    [3.01, 0.11, dur * 0.32], [4.16, 0.05, dur * 0.18]
  ], peak, wet, dest, { bright: 0.4 + vel * 0.6 });
  paNoise(t, 0.035, peak * 0.35, 'bandpass', 850 + freq * 1.4, wet * 0.5, dest, { q: 0.9 });
}

/* ------------------------------------------------------------------ */
/* Materials — distinct modal signature per kind                       */
/* modes: [ratio, amp, decay]; noise: [dur, type, freq, q, volFactor]  */
/* ------------------------------------------------------------------ */
const PA_MATERIALS = {
  /* Empty tin can: bright inharmonic shell modes, long-ish metallic
     ring, hard noise tick. Extra flex rattles added in paMaterial. */
  tin:       { base: 660,  vol: 0.50, wet: 0.28, thud: 190, thudVol: 0.25,
               modes: [[1, 0.9, 0.44], [1.47, 0.72, 0.35], [2.09, 0.56, 0.27],
                       [2.94, 0.43, 0.20], [4.21, 0.30, 0.13], [5.63, 0.18, 0.08]],
               noise: [0.07, 'bandpass', 5200, 0.8, 0.55] },
  /* Kolshi / pitcher: hollow vessel — low body resonance, cavity
     pitch-drop, short dull tap. Earthenware, not bright metal. */
  kolshi:    { base: 228,  vol: 0.58, wet: 0.32, thud: 130, thudVol: 0.4,
               modes: [[1, 1.0, 0.68], [2.02, 0.46, 0.42], [2.74, 0.28, 0.27],
                       [3.91, 0.15, 0.15]],
               noise: [0.05, 'lowpass', 850, 0.7, 0.5] },
  ceramic:   { base: 1240, vol: 0.44, wet: 0.30, thud: 240, thudVol: 0.18,
               modes: [[1, 0.9, 0.40], [1.51, 0.55, 0.29], [2.33, 0.35, 0.18],
                       [3.17, 0.20, 0.10]],
               noise: [0.04, 'bandpass', 3400, 1.0, 0.5] },
  /* Glass bottle clink: high, pure, long ring (bell-like ratios). */
  glass:     { base: 2090, vol: 0.40, wet: 0.38, thud: 300, thudVol: 0.10,
               modes: [[1, 0.85, 0.95], [2.76, 0.50, 0.55], [5.40, 0.28, 0.30],
                       [8.10, 0.12, 0.15]],
               noise: [0.03, 'highpass', 6000, 0.7, 0.35] },
  wood:      { base: 176,  vol: 0.62, wet: 0.18, thud: 105, thudVol: 0.7,
               modes: [[1, 1.0, 0.17], [2.42, 0.40, 0.10], [3.91, 0.18, 0.06]],
               noise: [0.07, 'lowpass', 750, 0.7, 0.6] },
  /* Book: almost all thud — dead low modes, soft page flutter. */
  book:      { base: 96,   vol: 0.66, wet: 0.12, thud: 78, thudVol: 0.85,
               modes: [[1, 1.0, 0.11], [1.83, 0.35, 0.07]],
               noise: [0.13, 'lowpass', 480, 0.7, 0.7] },
  cardboard: { base: 132,  vol: 0.58, wet: 0.14, thud: 92, thudVol: 0.55,
               modes: [[1, 0.9, 0.12], [2.13, 0.40, 0.08], [3.40, 0.15, 0.04]],
               noise: [0.09, 'bandpass', 620, 1.0, 0.65] },
  metal:     { base: 842,  vol: 0.48, wet: 0.30, thud: 170, thudVol: 0.3,
               modes: [[1, 0.9, 0.78], [1.34, 0.65, 0.62], [1.98, 0.50, 0.46],
                       [2.87, 0.35, 0.31], [4.16, 0.20, 0.19]],
               noise: [0.05, 'bandpass', 4200, 0.9, 0.5] },
  plastic:   { base: 438,  vol: 0.50, wet: 0.16, thud: 150, thudVol: 0.35,
               modes: [[1, 0.9, 0.10], [1.92, 0.45, 0.06], [3.24, 0.20, 0.035]],
               noise: [0.045, 'bandpass', 1750, 1.0, 0.55] },
  paper:     { base: 0,    vol: 0.50, wet: 0.10, thud: 0, thudVol: 0,
               modes: [],
               noise: [0.18, 'highpass', 2400, 0.7, 0.8] },
  leather:   { base: 112,  vol: 0.55, wet: 0.12, thud: 84, thudVol: 0.8,
               modes: [[1, 0.9, 0.14], [1.70, 0.25, 0.08]],
               noise: [0.10, 'lowpass', 420, 0.7, 0.65] }
};

function paMaterialKind(kind) {
  var k = String(kind || 'wood').toLowerCase();
  if (PA_MATERIALS[k]) return k;
  if (k.indexOf('tin') >= 0 || k.indexOf('can') >= 0) return 'tin';
  if (k.indexOf('kolshi') >= 0 || k.indexOf('pitcher') >= 0 ||
      k.indexOf('jug') >= 0 || k.indexOf('vessel') >= 0) return 'kolshi';
  if (k.indexOf('glass') >= 0 || k.indexOf('bottle') >= 0) return 'glass';
  if (k.indexOf('ceramic') >= 0 || k.indexOf('plate') >= 0 ||
      k.indexOf('cup') >= 0 || k.indexOf('mug') >= 0) return 'ceramic';
  if (k.indexOf('book') >= 0) return 'book';
  if (k.indexOf('card') >= 0 || k.indexOf('box') >= 0) return 'cardboard';
  if (k.indexOf('paper') >= 0 || k.indexOf('note') >= 0 ||
      k.indexOf('photo') >= 0) return 'paper';
  if (k.indexOf('leather') >= 0 || k.indexOf('bag') >= 0) return 'leather';
  if (k.indexOf('plastic') >= 0) return 'plastic';
  if (k.indexOf('metal') >= 0 || k.indexOf('key') >= 0 ||
      k.indexOf('iron') >= 0 || k.indexOf('gear') >= 0) return 'metal';
  return 'wood';
}

/* One physical impact. impact ~0..1 (physics passes decaying values
   for successive bounces, so a dropped tin can clatters naturally).
   opts: {vol, pitch, wet, delay}. Every hit is pitch/volume jittered. */
function paMaterial(kind, impact, opts) {
  if (!paReady()) return;
  opts = opts || {};
  var name = paMaterialKind(kind);
  var m = PA_MATERIALS[name];
  var imp = paClamp(impact === undefined ? 0.6 : impact, 0.03, 1.4);
  var t = paNow() + (opts.delay || 0);
  var vol = m.vol * (0.12 + 0.88 * Math.pow(imp, 1.15)) *
            (opts.vol || 1) * paR(0.86, 1.14);
  var pitch = (opts.pitch || 1) * paR(0.95, 1.05);
  var wet = (opts.wet === undefined) ? m.wet : opts.wet;
  var bright = paClamp(imp, 0.1, 1);

  if (name === 'paper') { paPaperRustle(t, vol, wet); return; }

  paModal(t, m.base * pitch, m.modes, vol, wet, 'sfx',
          { bright: bright, pitchDrop: (name === 'wood' || name === 'book' ||
            name === 'cardboard' || name === 'leather') ? 0.82 : 0 });
  var n = m.noise;
  paNoise(t, n[0], vol * n[4] * (0.5 + 0.5 * imp), n[1], n[2] * pitch,
          wet * 0.6, 'sfx', { q: n[3] });
  if (m.thudVol > 0) paThud(t, vol * m.thudVol, m.thud * pitch, wet * 0.5, 'sfx');

  /* Material character extras */
  if (name === 'tin') {
    /* Shell flexing: 2-4 tiny delayed pings as the can dents/settles. */
    var rattles = 2 + Math.floor(Math.random() * 3);
    for (var i = 0; i < rattles; i++) {
      var rt = t + paR(0.02, 0.09) + i * paR(0.015, 0.05);
      paModal(rt, m.base * pitch * paR(1.1, 1.9),
              [[1, 0.7, 0.16], [1.63, 0.45, 0.11], [2.71, 0.25, 0.07]],
              vol * paR(0.12, 0.3) * imp, wet, 'sfx', { bright: bright });
      paNoise(rt, 0.02, vol * 0.12 * imp, 'highpass', 4500, wet * 0.5, 'sfx');
    }
  } else if (name === 'kolshi') {
    /* Hollow cavity "bloop": air resonance gliding down. */
    paTone(t, 330 * pitch, 0.22, vol * 0.5, 'sine', wet, 'sfx',
           { slideTo: 185 * pitch, attack: 0.004 });
    paNoise(t, 0.06, vol * 0.3, 'bandpass', 720 * pitch, wet, 'sfx', { q: 3.5 });
  } else if (name === 'glass') {
    if (Math.random() < 0.45) {  /* secondary clink as it rocks */
      paModal(t + paR(0.05, 0.13), m.base * pitch * paR(1.02, 1.12),
              [[1, 0.8, 0.6], [2.76, 0.4, 0.35]],
              vol * 0.28 * imp, wet, 'sfx', {});
    }
  } else if (name === 'book') {
    paNoise(t + 0.03, 0.16, vol * 0.22, 'highpass', 2800, wet, 'sfx',
            { pink: true, attack: 0.02 });   /* page flutter */
  } else if (name === 'cardboard') {
    paNoise(t + 0.02, 0.1, vol * 0.25, 'highpass', 3200, wet, 'sfx',
            { pink: true, attack: 0.01 });   /* corrugation crinkle */
  } else if (name === 'leather') {
    if (Math.random() < 0.5) {
      paStickSlip(t + 0.02, 0.14, vol * 0.10, 700, 1150, 1500, wet, 'sfx');
    }
  }
}

/* Paper handling: layered crinkle pulses with sweeping band-pass. */
function paPaperRustle(t, vol, wet) {
  var pulses = 3 + Math.floor(Math.random() * 3);
  for (var i = 0; i < pulses; i++) {
    var pt = t + i * paR(0.035, 0.075);
    paNoise(pt, paR(0.07, 0.14), vol * paR(0.35, 0.7), 'bandpass',
            paR(1900, 3400), wet, 'sfx',
            { pink: true, q: 0.8, attack: 0.012, freqEnd: paR(1200, 2200) });
  }
  paNoise(t, 0.22, vol * 0.3, 'highpass', 2600, wet, 'sfx',
          { pink: true, attack: 0.03 });
}

/* ------------------------------------------------------------------ */
/* Footsteps                                                           */
/* ------------------------------------------------------------------ */
function paSurfaceName(surface) {
  var s = String(surface || 'wood').toLowerCase();
  if (s.indexOf('carpet') >= 0 || s.indexOf('rug') >= 0) return 'carpet';
  if (s.indexOf('tile') >= 0 || s.indexOf('kitchen') >= 0 ||
      s.indexOf('bath') >= 0 || s.indexOf('marble') >= 0) return 'tile';
  if (s.indexOf('stone') >= 0 || s.indexOf('concrete') >= 0 ||
      s.indexOf('basement') >= 0 || s.indexOf('cement') >= 0 ||
      s.indexOf('brick') >= 0) return 'stone';
  return 'wood';  /* wood, woodFloor, floorboards, default */
}

/* One footstep. vol already includes distance/run/crouch scaling. */
function paFootstep(t, surface, vol, heavy) {
  var footPitch = (PA2.foot++ % 2 === 0) ? 1 : paR(0.93, 0.97); /* L/R differ */
  if (surface === 'wood') {
    paThud(t, vol * 0.75, 118 * footPitch, 0.16, 'sfx');
    paNoise(t, 0.08, vol * 0.5, 'lowpass', 720, 0.12, 'sfx', { pink: true });
    paModal(t, 168 * footPitch, [[1, 0.7, 0.13], [2.42, 0.3, 0.08]],
            vol * 0.4, 0.16, 'sfx', { pitchDrop: 0.85 });
    if (Math.random() < (heavy ? 0.45 : 0.3)) {   /* floorboard creak */
      paStickSlip(t + 0.02, paR(0.14, 0.3), vol * 0.13, 65, 125, 620, 0.2, 'sfx');
    }
  } else if (surface === 'stone') {
    paThud(t, vol * 0.65, 92 * footPitch, 0.2, 'sfx');
    paNoise(t, 0.045, vol * 0.55, 'bandpass', 2300, 0.18, 'sfx', { q: 1.1 });
    paNoise(t + 0.015, 0.09, vol * 0.22, 'highpass', 3400, 0.15, 'sfx',
            { pink: true });                       /* grit */
  } else if (surface === 'carpet') {
    paThud(t, vol * 0.5, 76 * footPitch, 0.06, 'sfx');
    paNoise(t, 0.11, vol * 0.42, 'lowpass', 380, 0.05, 'sfx',
            { pink: true, attack: 0.012 });
  } else { /* tile */
    paThud(t, vol * 0.55, 104 * footPitch, 0.3, 'sfx');
    paNoise(t, 0.035, vol * 0.6, 'bandpass', 3100, 0.3, 'sfx', { q: 1.4 });
    paModal(t, 1960 * footPitch, [[1, 0.6, 0.22], [2.76, 0.3, 0.12]],
            vol * 0.13, 0.34, 'sfx', {});
  }
}

/* ------------------------------------------------------------------ */
/* Background score — original D-minor horror-ambient composition.     */
/* Slow piano (KS + partials), detuned string-pad chords, sparse       */
/* distant bell. One chord per bar; two composed melodic phrases       */
/* alternate, with occasional sparse/rest bars.                        */
/* ------------------------------------------------------------------ */
const PA_BEAT = 1.55;                 /* seconds per beat (slow, ~39bpm) */
const PA_BAR = PA_BEAT * 4;
/* pad/bass as MIDI notes: Dm(add9) - Bbmaj7 - Gm7 - A7 */
const PA_CHORDS = [
  { bass: 38, pad: [50, 53, 57, 64] },
  { bass: 34, pad: [46, 53, 57, 62] },
  { bass: 43, pad: [50, 55, 58, 65] },
  { bass: 33, pad: [52, 55, 61, 64] }
];
/* Melody phrases, [beat, midi, velocity] per bar. Written for this
   game; not the music-box puzzle tune, not any existing melody. */
const PA_PHRASES = [
  [ /* Phrase A — descending, questioning */
    [[0, 69, 0.55], [1.5, 65, 0.45], [2.5, 64, 0.40], [3.5, 62, 0.38]],
    [[0.5, 62, 0.42], [2, 65, 0.45], [3, 69, 0.40]],
    [[0, 67, 0.50], [1.5, 70, 0.48], [3, 69, 0.42]],
    [[0.5, 67, 0.44], [2, 64, 0.40], [3.5, 61, 0.36]]
  ],
  [ /* Phrase B — higher, more exposed */
    [[0, 74, 0.52], [1, 72, 0.40], [2, 69, 0.46], [3, 65, 0.40]],
    [[0, 67, 0.44], [2, 62, 0.42], [3.5, 65, 0.38]],
    [[0.5, 70, 0.50], [2, 69, 0.44], [3, 67, 0.40]],
    [[0, 64, 0.42], [1.5, 61, 0.40], [3, 69, 0.34]]
  ]
];

/* String pad note: two detuned saws through a dark low-pass,
   very slow attack/release so chords melt into each other. */
function paPadNote(t, midi, dur, vol) {
  var C = PA2.ctx, freq = paMidi(midi);
  var lp = C.createBiquadFilter();
  lp.type = 'lowpass'; lp.frequency.value = 620; lp.Q.value = 0.4;
  var g = C.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + 2.4);
  g.gain.setValueAtTime(vol, t + Math.max(2.5, dur - 2.4));
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur + 1.6);
  lp.connect(g);
  paConnect(g, 0.55, 'mus');
  [-5, 4].forEach(function (cents) {
    var o = C.createOscillator();
    o.type = 'sawtooth'; o.frequency.value = freq; o.detune.value = cents;
    o.connect(lp); o.start(t); o.stop(t + dur + 1.8);
  });
}

function paScheduleBar(t, barIdx) {
  var chord = PA_CHORDS[barIdx % 4];
  var cycle = Math.floor(barIdx / 4);
  var phrase = PA_PHRASES[cycle % 2];
  var restCycle = (cycle % 3 === 2);   /* every 3rd cycle: near-silence */
  /* String drone chord */
  chord.pad.forEach(function (m) { paPadNote(t, m, PA_BAR, 0.020); });
  paPadNote(t, chord.bass + 12, PA_BAR, 0.016);
  /* Low piano root, sometimes the fifth late in the bar */
  paPiano(t + paR(0, 0.04), paMidi(chord.bass), 0.5, 0.5, 'mus');
  if (!restCycle && Math.random() < 0.55) {
    paPiano(t + 2.5 * PA_BEAT + paR(-0.03, 0.05),
            paMidi(chord.bass + 19), 0.32, 0.5, 'mus');
  }
  /* Melody */
  var notes = phrase[barIdx % 4];
  notes.forEach(function (n, i) {
    if (restCycle && i > 0) return;
    if (!restCycle && i > 0 && Math.random() < 0.14) return; /* breathing room */
    var nt = t + n[0] * PA_BEAT + paR(-0.03, 0.05);          /* humanise */
    paPiano(nt, paMidi(n[1]), n[2] * paR(0.85, 1.1), 0.6, 'mus');
    if (Math.random() < 0.16) {                              /* grace note */
      paPiano(nt - 0.22, paMidi(n[1] + paPick([2, 3, -2])), n[2] * 0.45, 0.6, 'mus');
    }
  });
  /* Distant bell, a few times per cycle, far away in the house */
  if (barIdx % 4 === 2 && Math.random() < 0.75) {
    paBell(t + paR(0, 3) * PA_BEAT, paMidi(paPick([74, 69, 65])),
           0.045, 0.95, 'mus');
  }
  /* Rare distant female hum woven into the score (Ananya's theme) —
     very quiet, wet, on a chord tone; likelier in the rest cycles. */
  if (Math.random() < (restCycle ? 0.4 : 0.16)) {
    paFemaleHum(t + paR(0, 2.5) * PA_BEAT,
                paMidi(paPick(chord.pad) + 12), 0.02, paR(2.2, 3.2),
                0.85, 'mus', 0.25);
  }
  /* Occasional high string harmonic shimmer */
  if (Math.random() < 0.3) {
    paTone(t + paR(0, 3.4) * PA_BEAT, paMidi(paPick(chord.pad) + 24),
           2.6, 0.012, 'sine', 0.8, 'mus', { attack: 0.7 });
  }
}

function paScoreTick() {
  if (!paReady()) return;
  var now = paNow();
  /* Duck under overlays/pause/death; full in menu and gameplay. */
  var mode = (typeof G !== 'undefined' && G) ? G.mode : 'playing';
  var duck = (mode === 'playing' || mode === 'menu') ? 1 :
             (mode === 'dead' ? 0.14 : 0.34);
  PA2.duck.gain.setTargetAtTime(duck, now, 0.6);
  if (PA2.nextBarTime < now - 0.25) PA2.nextBarTime = now + 0.12; /* tab slept */
  while (PA2.nextBarTime < now + 0.7) {          /* lookahead scheduling */
    paScheduleBar(PA2.nextBarTime, PA2.barIdx);
    PA2.nextBarTime += PA_BAR;
    PA2.barIdx++;
  }
}

/* ------------------------------------------------------------------ */
/* Tension layer — dissonant string cluster + low pulse, gain driven   */
/* every frame by updateMusicTension(dt) from Keeper state.            */
/* ------------------------------------------------------------------ */
function paBuildTension(C) {
  var filter = C.createBiquadFilter();
  filter.type = 'lowpass'; filter.frequency.value = 380; filter.Q.value = 2.2;
  var gain = C.createGain(); gain.gain.value = 0;
  filter.connect(gain);
  gain.connect(AU.music);
  var send = C.createGain(); send.gain.value = 0.35;
  gain.connect(send); send.connect(PA2.musVerbIn);
  /* Minor-second cluster over the tonic: D / Eb / A, slightly detuned */
  [[146.83, 0.5], [155.56, 0.42], [220.0, 0.3], [233.08, 0.2]].forEach(function (v) {
    [-6, 5].forEach(function (cents) {
      var o = C.createOscillator();
      o.type = 'sawtooth'; o.frequency.value = v[0]; o.detune.value = cents;
      var og = C.createGain(); og.gain.value = v[1] * 0.16;
      o.connect(og); og.connect(filter); o.start();
    });
  });
  var sub = C.createOscillator();
  sub.type = 'sine'; sub.frequency.value = 73.42;
  var subG = C.createGain(); subG.gain.value = 0.22;
  sub.connect(subG); subG.connect(filter); sub.start();
  /* Slow filter breathing */
  var lfo = C.createOscillator(); lfo.frequency.value = 0.13;
  var lfoG = C.createGain(); lfoG.gain.value = 110;
  lfo.connect(lfoG); lfoG.connect(filter.frequency); lfo.start();
  PA2.tensionGain = gain;
  PA2.tensionFilter = filter;
  PA2.tensionVal = 0;
}

/* Called every frame by integration. Smooths toward a target derived
   from Keeper suspicion/state/proximity; routes through AU.music so
   the music slider and mute always apply. */
function updateMusicTension(dt) {
  if (!paReady()) return;
  var target = 0;
  var active = (typeof G !== 'undefined' && G && G.keeperActive) &&
               typeof Keeper !== 'undefined' && Keeper &&
               Keeper.state && Keeper.state !== 'inactive';
  if (active && G.mode === 'playing') {
    if (Keeper.state === 'chase') target = 1;
    else if (Keeper.state === 'search') target = 0.55;
    else if (Keeper.state === 'investigate') target = 0.45;
    else target = paClamp(Keeper.suspicion || 0, 0, 1) * 0.6;
    if (G.player && G.player.pos && Keeper.pos) {
      var dx = G.player.pos.x - Keeper.pos.x;
      var dz = G.player.pos.z - Keeper.pos.z;
      var dist = Math.hypot(dx, dz);
      target = Math.max(target, paClamp(1 - dist / 16, 0, 1) * 0.4);
      if (Keeper.state === 'chase') target = 1;
    }
  }
  var rate = (target > PA2.tensionVal) ? 1.9 : 0.45;  /* rise fast, ebb slow */
  PA2.tensionVal += (target - PA2.tensionVal) *
                    Math.min(1, Math.max(dt || 0.016, 0) * rate);
  var v = PA2.tensionVal, now = paNow();
  PA2.tensionGain.gain.setTargetAtTime(Math.pow(v, 1.4) * 0.38, now, 0.12);
  PA2.tensionFilter.frequency.setTargetAtTime(360 + v * 1500, now, 0.2);
  /* Score pulls back a little as tension takes over */
  PA2.musIn.gain.setTargetAtTime(0.85 - v * 0.3, now, 0.4);
  /* Low pulse under high tension (heartbeat-like, through music bus) */
  if (v > 0.5 && now - PA2.lastPulse > (1.0 - v * 0.45)) {
    PA2.lastPulse = now;
    paThud(now, 0.16 * v, 56, 0.3, 'mus');
    paThud(now + 0.21, 0.10 * v, 50, 0.3, 'mus');
  }
}

/* ------------------------------------------------------------------ */
/* Ghost voice helpers — all synthesized, no samples.                  */
/* Whisper = formant-filtered noise in syllable envelopes (no voicing, */
/* so it stays unintelligible). Hum/scream = sawtooth voice source     */
/* through vowel formants + vibrato, soft-clipped / gain-staged.       */
/* ------------------------------------------------------------------ */

/* Output node with optional stereo pan, routed to a bus + reverb send. */
function paPanOut(wet, dest, pan) {
  var C = PA2.ctx;
  var out = C.createGain(); out.gain.value = 1;
  if (pan && C.createStereoPanner) {
    var p = C.createStereoPanner();
    p.pan.value = paClamp(pan, -1, 1);
    out.connect(p);
    paConnect(p, wet || 0, dest);
  } else {
    paConnect(out, wet || 0, dest);
  }
  return out;
}

/* Female vowel formant sets [F1,F2,F3] (Hz), scaled per call. */
const PA_FORMANTS = [
  [730, 1090, 2440], [530, 1840, 2480], [570, 840, 2410],
  [440, 1020, 2240], [660, 1720, 2410], [490, 1350, 2390]
];

/* Breathy unintelligible whisper at time t. vol 0..1, pan -1..1. */
function paWhisperAt(t, vol, pan) {
  var C = PA2.ctx;
  var master = paPanOut(0.42, 'sfx', pan);
  var scale = paR(0.9, 1.14);              /* a different throat each time */
  /* Underlying breath hiss, swelling under the syllables. */
  var bSrc = C.createBufferSource();
  bSrc.buffer = PA2.noisePink; bSrc.loop = true;
  var bHp = C.createBiquadFilter();
  bHp.type = 'highpass'; bHp.frequency.value = 1700;
  var bG = C.createGain();
  var total = paR(1.25, 1.9);
  bG.gain.setValueAtTime(0.0001, t);
  bG.gain.exponentialRampToValueAtTime(0.05 * vol, t + 0.25);
  bG.gain.exponentialRampToValueAtTime(0.0001, t + total);
  bSrc.connect(bHp); bHp.connect(bG); bG.connect(master);
  bSrc.start(t, paR(0, 2)); bSrc.stop(t + total + 0.1);
  /* Syllables: noise through three formant band-passes, each with a
     speech-like attack/decay and a wandering vowel. */
  var cursor = t + paR(0.02, 0.1);
  var end = t + total;
  while (cursor < end - 0.12) {
    var dur = paR(0.11, 0.27);
    var vowel = paPick(PA_FORMANTS);
    var src = C.createBufferSource();
    src.buffer = PA2.noiseWhite; src.loop = true;
    src.playbackRate.value = paR(0.92, 1.08);
    var g = C.createGain();
    var peak = 0.42 * vol * paR(0.55, 1);
    g.gain.setValueAtTime(0.0001, cursor);
    g.gain.exponentialRampToValueAtTime(Math.max(peak, 0.0002),
                                        cursor + paR(0.03, 0.06));
    g.gain.exponentialRampToValueAtTime(0.0001, cursor + dur);
    g.connect(master);
    var gains = [1.0, 0.55, 0.3];
    for (var i = 0; i < 3; i++) {
      var bp = C.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(vowel[i] * scale, cursor);
      /* Formant glide toward the next vowel — speech-like movement. */
      bp.frequency.exponentialRampToValueAtTime(
        paPick(PA_FORMANTS)[i] * scale, cursor + dur);
      bp.Q.value = paR(5, 9);
      var fg = C.createGain(); fg.gain.value = gains[i];
      src.connect(bp); bp.connect(fg); fg.connect(g);
    }
    src.start(cursor, paR(0, 2.2)); src.stop(cursor + dur + 0.05);
    cursor += dur + paR(0.03, 0.16);       /* irregular gaps */
  }
}

/* Soft wordless female hum note. peak is absolute gain; dest 'sfx'|'mus'. */
function paFemaleHum(t, freq, peak, dur, wet, dest, bright) {
  var C = PA2.ctx;
  var o = C.createOscillator(); o.type = 'sawtooth';
  o.frequency.setValueAtTime(freq * paR(0.994, 1.0), t);
  o.frequency.exponentialRampToValueAtTime(freq, t + 0.22); /* settle in */
  var vib = C.createOscillator(); vib.frequency.value = paR(4.6, 5.4);
  var vibG = C.createGain();
  vibG.gain.setValueAtTime(0.0001, t);
  vibG.gain.exponentialRampToValueAtTime(freq * 0.007, t + dur * 0.5);
  vib.connect(vibG); vibG.connect(o.frequency);
  var lp = C.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.value = 620 + (bright || 0.5) * 750; lp.Q.value = 0.5;
  var g = C.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(Math.max(peak, 0.0002), t + 0.2);
  g.gain.setValueAtTime(Math.max(peak, 0.0002), t + Math.max(0.25, dur - 0.3));
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(lp); lp.connect(g);
  [[620, 4, 0.45], [1150, 6, 0.24], [2450, 8, 0.08]].forEach(function (fm) {
    var bp = C.createBiquadFilter();
    bp.type = 'bandpass'; bp.frequency.value = fm[0] * paR(0.95, 1.05);
    bp.Q.value = fm[1];
    var fg = C.createGain(); fg.gain.value = fm[2];
    o.connect(bp); bp.connect(fg); fg.connect(g);
  });
  /* A little breath around the tone so she never sounds like an organ. */
  var bSrc = C.createBufferSource();
  bSrc.buffer = PA2.noisePink; bSrc.loop = true;
  var bBp = C.createBiquadFilter();
  bBp.type = 'bandpass'; bBp.frequency.value = 1500; bBp.Q.value = 0.7;
  var bG = C.createGain();
  bG.gain.setValueAtTime(0.0001, t);
  bG.gain.exponentialRampToValueAtTime(peak * 0.16, t + 0.25);
  bG.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  bSrc.connect(bBp); bBp.connect(bG); bG.connect(g);
  paConnect(g, wet, dest);
  o.start(t); o.stop(t + dur + 0.1);
  vib.start(t); vib.stop(t + dur + 0.1);
  bSrc.start(t, paR(0, 2)); bSrc.stop(t + dur + 0.1);
}

/* ------------------------------------------------------------------ */
/* SFX implementation (replaces the const SFX object's methods)        */
/* ------------------------------------------------------------------ */
function paInstallSfx() {
  if (typeof SFX === 'undefined' || !SFX) return;

  /* Player footsteps. v2: step(surface, run, crouch).
     Old call step(run, crouch) with booleans is tolerated. */
  SFX.step = function (surface, run, crouch) {
    if (!paReady()) return;
    if (typeof surface === 'boolean') { crouch = run; run = surface; surface = 'wood'; }
    var vol = crouch ? 0.10 : (run ? 0.42 : 0.24);
    paFootstep(paNow(), paSurfaceName(surface), vol * paR(0.88, 1.12), !!run);
  };

  /* The Ghost gliding: faint dress rustle + occasional bare-foot slap.
     keeperStep(vol[, surface]) — much quieter than the old boots at the
     same vol, but still an audible proximity tell. No keys, no thud. */
  SFX.keeperStep = function (vol, surface) {
    if (!paReady()) return;
    vol = paClamp(vol === undefined ? 0.6 : vol, 0, 1);
    if (vol < 0.015) return;
    var t = paNow(), C = PA2.ctx;
    var surf = paSurfaceName(surface || 'wood');
    /* Dress rustle: soft pink-noise swish, band sweeping down as the
       fabric settles. Slow attack — she does not strike the floor. */
    var src = C.createBufferSource();
    src.buffer = PA2.noisePink; src.loop = true;
    src.playbackRate.value = paR(0.9, 1.05);
    var f = C.createBiquadFilter();
    f.type = 'bandpass'; f.Q.value = 0.8;
    f.frequency.setValueAtTime(paR(950, 1250), t);
    f.frequency.exponentialRampToValueAtTime(paR(420, 560), t + 0.38);
    var g = C.createGain();
    var peak = 0.11 * vol;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + paR(0.07, 0.12));
    g.gain.exponentialRampToValueAtTime(0.0001, t + paR(0.34, 0.46));
    src.connect(f); f.connect(g);
    paConnect(g, 0.34, 'sfx');
    src.start(t, paR(0, 2)); src.stop(t + 0.55);
    /* Bare foot meets the floor only sometimes (every ~3rd glide, or
       by chance) — a soft skin slap, loudest on tile, absent on carpet. */
    PA2.ghostStep++;
    var slap = surf !== 'carpet' &&
               (PA2.ghostStep % 3 === 0 || Math.random() < 0.22);
    if (slap) {
      var st = t + paR(0.05, 0.14);
      var slapVol = (surf === 'tile' ? 0.10 : surf === 'stone' ? 0.08 : 0.07) * vol;
      paNoise(st, 0.055, slapVol, 'lowpass', surf === 'tile' ? 1500 : 750,
              0.3, 'sfx', { pink: true, attack: 0.004 });
      if (surf === 'wood') {
        paModal(st, 150 * paR(0.94, 1.04), [[1, 0.7, 0.1], [2.42, 0.25, 0.06]],
                slapVol * 0.55, 0.26, 'sfx', { pitchDrop: 0.88 });
        if (Math.random() < 0.3) {          /* board complains, faintly */
          paStickSlip(st + 0.02, paR(0.12, 0.24), 0.035 * vol, 60, 115, 560, 0.3, 'sfx');
        }
      } else if (surf === 'tile') {
        paModal(st, 1750, [[1, 0.6, 0.16], [2.76, 0.25, 0.09]],
                slapVol * 0.3, 0.36, 'sfx', {});
      }
    }
  };

  /* Door: latch click, stick-slip wooden creak, hinge squeak.
     door(opening); bare door() means opening (old call sites). */
  SFX.door = function (opening) {
    if (!paReady()) return;
    if (opening === undefined) opening = true;
    var t = paNow();
    paClick(t, 0.16, 2100, 0.15);                       /* latch */
    paMaterial('metal', 0.22, { vol: 0.35, pitch: 1.6, delay: 0.01 });
    var dur = opening ? paR(0.8, 1.05) : paR(0.55, 0.75);
    paStickSlip(t + 0.05, dur, 0.16, opening ? 62 : 118,
                opening ? 128 : 66, 720, 0.3, 'sfx');   /* wood creak */
    paNoise(t + 0.05, dur, 0.05, 'bandpass', 480, 0.25, 'sfx',
            { pink: true, q: 0.8, attack: 0.08, freqEnd: 300 });
    if (Math.random() < 0.85) {                         /* hinge squeak */
      var st = t + paR(0.12, 0.4);
      var f0 = paR(1350, 1900);
      paTone(st, f0, paR(0.25, 0.5), 0.028, 'sine', 0.3, 'sfx',
             { slideTo: f0 * paR(0.78, 1.18), attack: 0.06 });
    }
    if (!opening) {                                     /* meets the frame */
      paThud(t + dur + 0.03, 0.30, 96, 0.22, 'sfx');
      paClick(t + dur + 0.05, 0.18, 1900, 0.18);
    }
  };

  SFX.doorClose = function () {
    if (!paReady()) return;
    var t = paNow();
    paNoise(t, 0.16, 0.06, 'lowpass', 520, 0.15, 'sfx',
            { pink: true, attack: 0.03 });             /* displaced air */
    paThud(t + 0.05, 0.34, 94, 0.24, 'sfx');            /* soft frame thud */
    paModal(t + 0.05, 164, [[1, 0.8, 0.16], [2.42, 0.3, 0.09]],
            0.20, 0.2, 'sfx', { pitchDrop: 0.85 });
    paClick(t + 0.09, 0.20, 1850, 0.2);                 /* latch seats */
    paMaterial('metal', 0.18, { vol: 0.3, pitch: 1.5, delay: 0.1 });
  };

  /* Locked door tried: handle jiggle, bolt rattle, dull wood knock. */
  SFX.locked = function () {
    if (!paReady()) return;
    var t = paNow();
    paClick(t, 0.15, 2300, 0.12);
    paClick(t + 0.09, 0.12, 1950, 0.12);
    paClick(t + 0.17, 0.14, 2400, 0.12);
    for (var i = 0; i < 4; i++) {                       /* bolt rattle */
      paModal(t + 0.05 + i * paR(0.03, 0.055), paR(1500, 2300),
              [[1, 0.8, 0.09], [1.47, 0.45, 0.06]],
              0.07 * paR(0.6, 1.1), 0.18, 'sfx', {});
    }
    paMaterial('wood', 0.55, { vol: 0.75, pitch: 0.9, delay: 0.22 });
  };

  /* Unlock: key scrape in, ratchet turn, bolt clunk, spring ping. */
  SFX.unlock = function () {
    if (!paReady()) return;
    var t = paNow();
    paNoise(t, 0.20, 0.09, 'bandpass', 2600, 0.12, 'sfx',
            { q: 1.4, attack: 0.02, freqEnd: 1700 });   /* key insertion scrape */
    paClick(t + 0.16, 0.13, 2600, 0.12);
    for (var i = 0; i < 4; i++) {                       /* ratchet clicks */
      paClick(t + 0.30 + i * 0.075, 0.11 + i * 0.02, 1750 + i * 260, 0.14);
    }
    paThud(t + 0.64, 0.26, 120, 0.2, 'sfx');            /* bolt clunk */
    paMaterial('metal', 0.5, { vol: 0.55, pitch: 0.8, delay: 0.64 });
    paModal(t + 0.68, 2900, [[1, 0.7, 0.3], [1.51, 0.35, 0.18]],
            0.05, 0.3, 'sfx', {});                      /* spring ping */
  };

  /* Pickup: handling sound matched to the item kind when given. */
  SFX.pickup = function (kind) {
    if (!paReady()) return;
    var t = paNow(), k = String(kind || '').toLowerCase();
    if (k.indexOf('key') >= 0 || k.indexOf('gear') >= 0 ||
        k.indexOf('crank') >= 0) {
      for (var i = 0; i < 3; i++) {                     /* metal jingle */
        paModal(t + i * paR(0.03, 0.06), paR(2800, 4200),
                [[1, 0.8, 0.18], [1.47, 0.4, 0.11]],
                0.07 * paR(0.6, 1.1), 0.25, 'sfx', {});
      }
      paNoise(t, 0.08, 0.05, 'bandpass', 900, 0.1, 'sfx', { pink: true });
    } else if (k.indexOf('bell') >= 0) {
      paBell(t, paMidi(74), 0.10, 0.4, 'sfx');
    } else if (k.indexOf('paper') >= 0 || k.indexOf('note') >= 0 ||
               k.indexOf('diary') >= 0 || k.indexOf('photo') >= 0 ||
               k.indexOf('record') >= 0 || k.indexOf('book') >= 0) {
      paPaperRustle(t, 0.30, 0.12);
    } else if (k.indexOf('battery') >= 0 || k.indexOf('fuse') >= 0 ||
               k.indexOf('flash') >= 0) {
      paMaterial('plastic', 0.35, { vol: 0.6 });
      paClick(t + 0.05, 0.08, 1500, 0.08);
    } else if (k.indexOf('candle') >= 0 || k.indexOf('bandage') >= 0) {
      paMaterial('cardboard', 0.3, { vol: 0.55 });
    } else if (k) {
      paMaterial(paMaterialKind(k), 0.32, { vol: 0.6 });
    } else {
      /* Bare pickup(): soft cloth/leather handling + faint warm tap */
      paNoise(t, 0.14, 0.07, 'lowpass', 900, 0.1, 'sfx',
              { pink: true, attack: 0.02 });
      paMaterial('leather', 0.28, { vol: 0.5, delay: 0.03 });
    }
  };

  SFX.paper = function () {
    if (!paReady()) return;
    paPaperRustle(paNow(), 0.42, 0.14);
  };

  /* Switch / UI click: two-stage plastic snap. */
  SFX.click = function () {
    if (!paReady()) return;
    var t = paNow();
    paClick(t, 0.20, 2600, 0.06);
    paMaterial('plastic', 0.3, { vol: 0.4, pitch: 1.7, delay: 0.012 });
    paClick(t + 0.035, 0.12, 1900, 0.06);
  };

  /* Puzzle solved: warm resolving piano figure + soft bell. */
  SFX.success = function () {
    if (!paReady()) return;
    var t = paNow();
    [62, 65, 69].forEach(function (m, i) {
      paPiano(t + i * 0.17, paMidi(m), 0.55, 0.45, 'sfx');
    });
    paBell(t + 0.36, paMidi(74), 0.07, 0.5, 'sfx');
  };

  /* Puzzle failed: dull dissonant low piano + thud. */
  SFX.fail = function () {
    if (!paReady()) return;
    var t = paNow();
    paPiano(t, paMidi(50), 0.5, 0.3, 'sfx');
    paPiano(t + 0.02, paMidi(51), 0.42, 0.3, 'sfx');
    paThud(t, 0.16, 84, 0.15, 'sfx');
  };

  /* Stinger: bowed dissonant cluster scrape + sub thump. */
  SFX.stinger = function () {
    if (!paReady()) return;
    var t = paNow(), C = PA2.ctx;
    var lp = C.createBiquadFilter();
    lp.type = 'lowpass'; lp.Q.value = 1.2;
    lp.frequency.setValueAtTime(2600, t);
    lp.frequency.exponentialRampToValueAtTime(480, t + 1.5);
    var g = paEnv(t, 0.20, 0.015, 1.6);
    lp.connect(g);
    paConnect(g, 0.55, 'sfx');
    [50, 51, 57, 63].forEach(function (m) {
      [-7, 6].forEach(function (cents) {
        var o = C.createOscillator();
        o.type = 'sawtooth';
        o.frequency.setValueAtTime(paMidi(m) * paR(1.0, 1.01), t);
        o.frequency.exponentialRampToValueAtTime(paMidi(m) * 0.94, t + 1.5);
        o.detune.value = cents;
        var og = C.createGain(); og.gain.value = 0.16;
        o.connect(og); og.connect(lp);
        o.start(t); o.stop(t + 1.8);
      });
    });
    paNoise(t, 0.7, 0.10, 'bandpass', 1900, 0.4, 'sfx',
            { q: 0.9, attack: 0.01, freqEnd: 800 });    /* bow scrape */
    paThud(t, 0.42, 58, 0.3, 'sfx');
  };

  /* Heartbeat lub-dub; intensity 0..1 scales volume and weight. */
  SFX.heart = function (intensity) {
    if (!paReady()) return;
    var v = paClamp(intensity === undefined ? 0.7 : intensity, 0, 1);
    if (v < 0.02) return;
    var t = paNow();
    paThud(t, 0.55 * v, 62, 0.12, 'sfx');
    paThud(t + paR(0.17, 0.21), 0.38 * v, 54, 0.12, 'sfx');
  };

  SFX.bell = function () {
    if (!paReady()) return;
    paBell(paNow(), paMidi(74) * paR(0.999, 1.001), 0.24, 0.5, 'sfx');
  };

  /* Valve wheel: squeaking stick-slip turn, ratchet, steam hiss. */
  SFX.valve = function () {
    if (!paReady()) return;
    var t = paNow();
    paStickSlip(t, 0.65, 0.07, 820, 1380, 1900, 0.25, 'sfx');
    for (var i = 0; i < 5; i++) paClick(t + 0.08 + i * 0.12, 0.07, 1500, 0.15);
    paNoise(t + 0.15, 0.75, 0.09, 'bandpass', 1100, 0.3, 'sfx',
            { q: 0.8, attack: 0.1, freqEnd: 2400 });    /* pressure hiss */
    paMaterial('metal', 0.4, { vol: 0.5, pitch: 0.7, delay: 0.7 });
  };

  /* Power restored: breaker clunk, relay, mains hum swell, whine. */
  SFX.power = function () {
    if (!paReady()) return;
    var t = paNow();
    paClick(t, 0.24, 1300, 0.15);
    paThud(t, 0.30, 88, 0.2, 'sfx');
    paClick(t + 0.22, 0.16, 2100, 0.15);                /* relay */
    paTone(t + 0.24, 50, 1.5, 0.13, 'sawtooth', 0.15, 'sfx',
           { attack: 0.08, lp: 320 });
    paTone(t + 0.24, 100, 1.4, 0.09, 'sine', 0.15, 'sfx', { attack: 0.1 });
    paTone(t + 0.3, 880, 0.9, 0.018, 'sine', 0.2, 'sfx',
           { slideTo: 1420, attack: 0.25 });            /* rising whine */
    paNoise(t + 0.24, 0.5, 0.035, 'bandpass', 3000, 0.2, 'sfx',
            { attack: 0.05 });                          /* contact buzz */
  };

  /* The Ghost humming to herself: soft wordless female hum (proximity
     tell; vol is the proximity the caller computed, so nearer = brighter
     and drier). Sometimes the hum breaks into a whisper fragment. */
  SFX.hum = function (vol) {
    if (!paReady()) return;
    vol = paClamp(vol === undefined ? 0.5 : vol, 0, 1);
    if (vol < 0.02) return;
    var t = paNow();
    var seq = [69, 72, 71, 69, 67, 64, 67, 69];  /* A C B A G E G A */
    var freq = paMidi(seq[PA2.humIdx++ % seq.length]);
    var dur = paR(0.95, 1.25);
    paFemaleHum(t, freq, 0.115 * vol, dur,
                0.3 + (1 - vol) * 0.45, 'sfx', vol);
    if (Math.random() < 0.35) {              /* hum frays into whispering */
      paWhisperAt(t + dur * paR(0.55, 0.8), vol * paR(0.45, 0.7),
                  paR(-0.5, 0.5));
    }
  };

  /* ---- New v2 interaction sounds ---- */

  SFX.material = function (kind, impact, opts) { paMaterial(kind, impact, opts); };

  SFX.propImpact = function (kind, impact) {
    paMaterial(kind, impact, { wet: 0.3 });
  };

  /* Grabbing a prop: brief handling noise + very soft material tap. */
  SFX.grab = function (kind) {
    if (!paReady()) return;
    var t = paNow(), name = paMaterialKind(kind);
    if (name === 'paper') { paPaperRustle(t, 0.3, 0.1); return; }
    if (name === 'leather' || name === 'book' || name === 'cardboard') {
      paNoise(t, 0.13, 0.08, 'lowpass', 800, 0.08, 'sfx',
              { pink: true, attack: 0.02 });
    } else {
      paNoise(t, 0.07, 0.05, 'bandpass', 1400, 0.1, 'sfx', { pink: true });
    }
    paMaterial(name, 0.16, { vol: 0.55, delay: 0.02 });
  };

  /* Rolling prop: wobbling filtered noise; tin/glass add micro-pings.
     Throttled per kind so per-frame calls do not stack. */
  SFX.propRoll = function (kind, volume) {
    if (!paReady()) return;
    var name = paMaterialKind(kind);
    var now = paNow();
    if (PA2.lastRoll[name] && now - PA2.lastRoll[name] < 0.16) return;
    PA2.lastRoll[name] = now;
    var vol = paClamp(volume === undefined ? 0.5 : volume, 0, 1) * 0.30;
    if (vol < 0.01) return;
    var t = now, dur = 0.55;
    var conf = {
      tin: [2800, 'bandpass', 2.2], glass: [1600, 'bandpass', 1.6],
      metal: [2100, 'bandpass', 1.8], ceramic: [1900, 'bandpass', 1.8],
      kolshi: [520, 'bandpass', 1.2], wood: [420, 'lowpass', 0.8],
      book: [340, 'lowpass', 0.8], cardboard: [460, 'bandpass', 0.9],
      plastic: [950, 'bandpass', 1.2], paper: [1500, 'bandpass', 0.8],
      leather: [300, 'lowpass', 0.8]
    }[name];
    /* amplitude wobble as the prop rocks over its rim */
    var C = PA2.ctx;
    var src = C.createBufferSource();
    src.buffer = PA2.noisePink; src.loop = true;
    var f = C.createBiquadFilter();
    f.type = conf[1]; f.frequency.value = conf[0] * paR(0.9, 1.1); f.Q.value = conf[2];
    var g = C.createGain();
    g.gain.setValueAtTime(0.0001, t);
    var steps = 7;
    for (var i = 1; i <= steps; i++) {
      var env = Math.sin(Math.PI * i / steps);
      g.gain.linearRampToValueAtTime(
        Math.max(0.0002, vol * env * paR(0.45, 1)), t + dur * i / steps);
    }
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur + 0.05);
    src.connect(f); f.connect(g);
    paConnect(g, 0.22, 'sfx');
    src.start(t, paR(0, 2)); src.stop(t + dur + 0.1);
    if (name === 'tin' || name === 'glass' || name === 'metal') {
      var pings = 3 + Math.floor(Math.random() * 4);
      for (var j = 0; j < pings; j++) {
        paMaterial(name, paR(0.08, 0.22),
                   { vol: vol * 1.6, delay: (j / pings) * dur * paR(0.8, 1) });
      }
    }
  };

  /* Drawer: wood-on-wood friction slide, contents shift, stop thud. */
  SFX.drawer = function (opening) {
    if (!paReady()) return;
    if (opening === undefined) opening = true;
    var t = paNow(), dur = opening ? paR(0.5, 0.65) : paR(0.42, 0.55);
    paClick(t, 0.10, 1700, 0.1);                        /* handle */
    paStickSlip(t + 0.03, dur, 0.10, 90, 170, 540, 0.18, 'sfx');
    paNoise(t + 0.03, dur, 0.075, 'bandpass', 640, 0.15, 'sfx',
            { pink: true, q: 0.7, attack: 0.06, freqEnd: opening ? 420 : 760 });
    if (Math.random() < 0.6) {                          /* contents shift */
      paMaterial(paPick(['glass', 'metal', 'paper']), 0.14,
                 { vol: 0.4, delay: dur * paR(0.4, 0.8) });
    }
    paThud(t + dur + 0.04, opening ? 0.20 : 0.30, 100, 0.18, 'sfx');
    paMaterial('wood', 0.4, { vol: 0.6, delay: dur + 0.04 });
  };

  /* Cabinet: small hinge creak, hollow body knock, latch. */
  SFX.cabinet = function (opening) {
    if (!paReady()) return;
    if (opening === undefined) opening = true;
    var t = paNow();
    paClick(t, 0.13, 2000, 0.12);
    paStickSlip(t + 0.04, paR(0.35, 0.5), 0.09,
                opening ? 110 : 170, opening ? 185 : 105, 840, 0.22, 'sfx');
    paMaterial('kolshi', 0.22, { vol: 0.4, pitch: 0.75, delay: 0.05 });
    if (!opening) {
      paThud(t + 0.48, 0.24, 98, 0.2, 'sfx');
      paClick(t + 0.52, 0.15, 1800, 0.15);
    }
  };

  /* Rattling a door that will not move: handle, bolt, frame knock. */
  SFX.doorRattle = function () {
    if (!paReady()) return;
    var t = paNow();
    for (var i = 0; i < 3; i++) {
      var bt = t + i * paR(0.11, 0.16);
      paClick(bt, 0.15, paR(1900, 2500), 0.14);
      paMaterial('wood', 0.42, { vol: 0.65, pitch: paR(0.85, 0.98), delay: bt - t + 0.015 });
      paModal(bt + 0.02, paR(1400, 2100), [[1, 0.8, 0.08]],
              0.06, 0.16, 'sfx', {});
    }
  };

  /* Thrown prop whoosh: band-passed noise sweeping up then down. */
  SFX.throwWhoosh = function () {
    if (!paReady()) return;
    var t = paNow(), C = PA2.ctx;
    var src = C.createBufferSource();
    src.buffer = PA2.noisePink; src.loop = true;
    var f = C.createBiquadFilter();
    f.type = 'bandpass'; f.Q.value = 1.1;
    f.frequency.setValueAtTime(380, t);
    f.frequency.exponentialRampToValueAtTime(1650, t + 0.16);
    f.frequency.exponentialRampToValueAtTime(460, t + 0.42);
    var g = C.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.20, t + 0.15);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.45);
    src.connect(f); f.connect(g);
    paConnect(g, 0.12, 'sfx');
    src.start(t, paR(0, 2)); src.stop(t + 0.55);
  };

  /* Piano / music-box note for integration use (freq in Hz). */
  SFX.pianoNote = function (freq, vel) {
    if (!freq || freq < 20) return;
    if (!paReady()) {
      if (typeof AU !== 'undefined' && AU && AU.ctx &&
          typeof noteTone === 'function') {
        noteTone(freq, 0.12 * (vel || 0.7), AU.sfx, 2.0);
      }
      return;
    }
    paPiano(paNow(), freq, vel === undefined ? 0.7 : vel, 0.4, 'sfx');
  };

  /* ---- Blueprint ghost + house sounds (all synthesized) ---- */

  /* Spatial whisper: breathy, unintelligible, formant noise syllables.
     whisper(vol, pan) — pan -1 (left) .. 1 (right), ~1.2-1.9 s. */
  SFX.whisper = function (vol, pan) {
    if (!paReady()) return;
    vol = paClamp(vol === undefined ? 0.6 : vol, 0, 1);
    if (vol < 0.015) return;
    paWhisperAt(paNow(), vol, paClamp(pan || 0, -1, 1));
  };

  /* Female ghost scream: formant-swept sawtooth voice + breath noise,
     pitch rises then falls over ~1.4 s, soft-clipped and gain-staged
     (peak ~0.3 at vol 1, before the SFX compressor) so it frightens
     without clipping. Heavy reverb send. */
  SFX.scream = function (vol) {
    if (!paReady()) return;
    vol = paClamp(vol === undefined ? 0.8 : vol, 0, 1);
    if (vol < 0.015) return;
    var C = PA2.ctx, t = paNow(), dur = 1.45;
    var f0 = paR(580, 680), fPeak = f0 * paR(1.75, 1.95), fEnd = f0 * 0.78;
    /* Soft clipper for a torn-throat edge without harsh square waves. */
    var shaper = C.createWaveShaper();
    var curve = new Float32Array(256);
    for (var i = 0; i < 256; i++) {
      var x = i / 127.5 - 1;
      curve[i] = Math.tanh(2.2 * x) * 0.82;
    }
    shaper.curve = curve;
    var g = C.createGain();
    var peak = 0.30 * vol;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + 0.07);
    g.gain.setValueAtTime(peak, t + 0.55);
    g.gain.exponentialRampToValueAtTime(peak * 0.35, t + 1.05);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    shaper.connect(g);
    paConnect(g, 0.65, 'sfx');
    /* Tremor: amplitude LFO on a pre-gain, faster as she peaks. */
    var trem = C.createGain(); trem.gain.value = 0.82;
    var lfo = C.createOscillator();
    lfo.frequency.setValueAtTime(9, t);
    lfo.frequency.linearRampToValueAtTime(14, t + 0.5);
    lfo.frequency.linearRampToValueAtTime(8, t + dur);
    var lfoG = C.createGain(); lfoG.gain.value = 0.18;
    lfo.connect(lfoG); lfoG.connect(trem.gain);
    trem.connect(shaper);
    /* Voice source: two detuned saws, fundamental + octave ghost. */
    [[1, 0.62], [1.004, 0.5], [2.0, 0.16]].forEach(function (v) {
      var o = C.createOscillator(); o.type = 'sawtooth';
      o.frequency.setValueAtTime(f0 * v[0], t);
      o.frequency.exponentialRampToValueAtTime(fPeak * v[0], t + 0.38);
      o.frequency.setValueAtTime(fPeak * v[0] * paR(0.98, 1.01), t + 0.62);
      o.frequency.exponentialRampToValueAtTime(fEnd * v[0], t + dur);
      var og = C.createGain(); og.gain.value = v[1];
      /* Formants sweep open (mouth opens) then close as it dies. */
      var bp1 = C.createBiquadFilter();
      bp1.type = 'bandpass'; bp1.Q.value = 2.2;
      bp1.frequency.setValueAtTime(760, t);
      bp1.frequency.exponentialRampToValueAtTime(1350, t + 0.4);
      bp1.frequency.exponentialRampToValueAtTime(620, t + dur);
      var bp2 = C.createBiquadFilter();
      bp2.type = 'bandpass'; bp2.Q.value = 3.5;
      bp2.frequency.setValueAtTime(1150, t);
      bp2.frequency.exponentialRampToValueAtTime(2400, t + 0.4);
      bp2.frequency.exponentialRampToValueAtTime(980, t + dur);
      var lp = C.createBiquadFilter();
      lp.type = 'lowpass'; lp.frequency.value = 4200;
      o.connect(og);
      og.connect(bp1); bp1.connect(trem);
      og.connect(bp2); bp2.connect(trem);
      og.connect(lp); lp.connect(trem);
      o.start(t); o.stop(t + dur + 0.1);
    });
    lfo.start(t); lfo.stop(t + dur + 0.1);
    /* Breath tearing through it. */
    paNoise(t, dur * 0.85, 0.10 * vol, 'bandpass', 1900, 0.55, 'sfx',
            { q: 0.8, attack: 0.05, freqEnd: 900 });
    /* Whispered tail as the scream collapses — she is still there. */
    if (Math.random() < 0.6) {
      paWhisperAt(t + dur * 0.82, vol * 0.4, paR(-0.4, 0.4));
    }
  };

  /* Apparition: reverse-breath swell (noise sucking inward, band rising)
     cut by a dissonant minor-2nd cluster sting + soft sub thump. */
  SFX.ghostAppear = function (vol) {
    if (!paReady()) return;
    vol = paClamp(vol === undefined ? 0.7 : vol, 0, 1);
    if (vol < 0.015) return;
    var C = PA2.ctx, t = paNow();
    var src = C.createBufferSource();
    src.buffer = PA2.noisePink; src.loop = true;
    var f = C.createBiquadFilter();
    f.type = 'bandpass'; f.Q.value = 1.4;
    f.frequency.setValueAtTime(340, t);
    f.frequency.exponentialRampToValueAtTime(2100, t + 0.62);
    var g = C.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.20 * vol, t + 0.62); /* swell */
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.78);     /* cut */
    src.connect(f); f.connect(g);
    paConnect(g, 0.6, 'sfx');
    src.start(t, paR(0, 2)); src.stop(t + 0.9);
    /* Minor-2nd cluster (D/Eb + octave) as she resolves into view. */
    [587.33, 622.25, 1174.66, 1244.51].forEach(function (fr, i) {
      paTone(t + 0.6, fr * paR(0.998, 1.002), 1.15, (i < 2 ? 0.075 : 0.04) * vol,
             i < 2 ? 'triangle' : 'sine', 0.75, 'sfx',
             { attack: 0.012, slideTo: fr * 0.985 });
    });
    paThud(t + 0.6, 0.22 * vol, 62, 0.5, 'sfx');
    if (Math.random() < 0.5) {               /* a breath where she stands */
      paWhisperAt(t + 0.72, vol * 0.45, paR(-0.6, 0.6));
    }
  };

  /* House settling: slow distant wood creak, low and muffled, sometimes
     answered by a second smaller creak elsewhere in the frame. */
  SFX.envCreak = function (vol) {
    if (!paReady()) return;
    vol = paClamp(vol === undefined ? 0.5 : vol, 0, 1);
    if (vol < 0.015) return;
    var t = paNow(), dur = paR(0.9, 1.7);
    paStickSlip(t, dur, 0.13 * vol, paR(44, 62), paR(78, 105), 360, 0.45, 'sfx');
    paNoise(t, dur, 0.035 * vol, 'lowpass', 300, 0.4, 'sfx',
            { pink: true, attack: 0.25 });
    if (Math.random() < 0.45) {
      paStickSlip(t + dur * paR(0.6, 1.1), paR(0.4, 0.8), 0.06 * vol,
                  58, 96, 430, 0.5, 'sfx');
    }
  };

  /* Muffled thud from another room/floor: almost all low end, long
     wet tail, faint delayed echo as it travels through the house. */
  SFX.distantThud = function (vol) {
    if (!paReady()) return;
    vol = paClamp(vol === undefined ? 0.5 : vol, 0, 1);
    if (vol < 0.015) return;
    var t = paNow();
    paTone(t, paR(66, 78), 0.34, 0.42 * vol, 'sine', 0.7, 'sfx',
           { slideTo: 38, attack: 0.006 });
    paNoise(t, 0.14, 0.16 * vol, 'lowpass', 190, 0.65, 'sfx', { pink: true });
    paTone(t + paR(0.16, 0.24), 54, 0.26, 0.14 * vol, 'sine', 0.75, 'sfx',
           { slideTo: 34, attack: 0.01 });
  };

  /* Single mechanical clock tick; tick/tock timbres alternate. Call
     once per second (or per half-second for a faster clock). */
  SFX.clockTick = function (vol) {
    if (!paReady()) return;
    vol = paClamp(vol === undefined ? 0.5 : vol, 0, 1);
    if (vol < 0.015) return;
    var t = paNow();
    var tock = (PA2.clockAlt++ % 2 === 1);
    paClick(t, 0.20 * vol, tock ? 1650 : 2250, 0.14);
    paModal(t, tock ? 720 : 940, [[1, 0.8, 0.07], [2.42, 0.3, 0.04]],
            0.10 * vol, 0.16, 'sfx', { pitchDrop: 0.9 });
    paNoise(t + 0.008, 0.02, 0.05 * vol, 'bandpass', tock ? 2900 : 3600,
            0.1, 'sfx', { q: 2 });
  };

  /* Wall light switch: crisp two-stage snap; ON is brighter/higher
     than OFF, with a faint contact buzz on ON. */
  SFX.lightSwitch = function (on) {
    if (!paReady()) return;
    var t = paNow();
    paClick(t, on ? 0.24 : 0.19, on ? 3300 : 2150, 0.1);
    paMaterial('plastic', 0.32, { vol: 0.45, pitch: on ? 2.0 : 1.5, delay: 0.01 });
    paClick(t + 0.032, on ? 0.15 : 0.12, on ? 2400 : 1650, 0.1);
    if (on) {
      paNoise(t + 0.04, 0.07, 0.018, 'bandpass', 3000, 0.12, 'sfx',
              { q: 1.2, attack: 0.005 });
    }
  };

  /* A framed picture falls: scrape, wood frame clatter, glass tinkle
     scattering, final thud as it settles face-down. */
  SFX.pictureFall = function () {
    if (!paReady()) return;
    var t = paNow();
    paNoise(t, 0.22, 0.07, 'bandpass', 900, 0.2, 'sfx',
            { pink: true, q: 1, attack: 0.02, freqEnd: 500 }); /* slides off hook */
    paMaterial('wood', 0.85, { vol: 0.9, pitch: 1.15, delay: 0.24 });
    paMaterial('wood', 0.5, { vol: 0.7, pitch: 0.95, delay: 0.36 });
    var shards = 5 + Math.floor(Math.random() * 4);
    for (var i = 0; i < shards; i++) {
      paModal(t + 0.26 + i * paR(0.02, 0.07), paR(2600, 5200),
              [[1, 0.85, paR(0.3, 0.7)], [2.76, 0.4, 0.25]],
              paR(0.03, 0.09), 0.4, 'sfx', {});
    }
    paNoise(t + 0.26, 0.3, 0.06, 'highpass', 5200, 0.35, 'sfx',
            { pink: true, attack: 0.01 });
    paThud(t + 0.52, 0.26, 88, 0.25, 'sfx');
  };

  /* Empty rocking chair: ~3 slow rhythmic wood creaks, easing off,
     with a faint runner knock at each turn of the rock. */
  SFX.rockingChair = function (vol) {
    if (!paReady()) return;
    vol = paClamp(vol === undefined ? 0.5 : vol, 0, 1);
    if (vol < 0.015) return;
    var t = paNow();
    for (var i = 0; i < 3; i++) {
      var rt = t + i * paR(0.82, 0.95);
      var fade = 1 - i * 0.22;
      paStickSlip(rt, paR(0.42, 0.55), 0.11 * vol * fade,
                  66, 118, 520, 0.34, 'sfx');
      paStickSlip(rt + 0.44, paR(0.3, 0.42), 0.07 * vol * fade,
                  112, 70, 470, 0.34, 'sfx');
      paMaterial('wood', 0.16 * fade, { vol: 0.5 * vol, pitch: 0.8,
                                        delay: (rt - t) + 0.42 });
    }
  };

  /* Conditional fallbacks only: if game.js already defines any of these,
     its version is kept untouched; these fill gaps so callers never hit
     an undefined method. */
  if (typeof SFX.doorOpen !== 'function') {
    SFX.doorOpen = function () { SFX.door(true); };
  }
  if (typeof SFX.doorCreak !== 'function') {
    SFX.doorCreak = function (vol) {
      if (!paReady()) return;
      var v = paClamp(vol === undefined ? 0.6 : vol, 0, 1);
      paStickSlip(paNow(), paR(0.7, 1.1), 0.15 * v, 60, 125, 700, 0.3, 'sfx');
    };
  }
  if (typeof SFX.heartbeat !== 'function') {
    SFX.heartbeat = function (intensity) { SFX.heart(intensity); };
  }
  if (typeof SFX.piano !== 'function') {
    SFX.piano = function (note, vel) {
      if (!note) return;
      SFX.pianoNote(note < 130 ? paMidi(note) : note, vel);
    };
  }
  if (typeof SFX.matchStrike !== 'function') {
    SFX.matchStrike = function () {
      if (!paReady()) return;
      var t = paNow();
      paNoise(t, 0.16, 0.16, 'bandpass', 2600, 0.12, 'sfx',
              { q: 0.9, attack: 0.01, freqEnd: 1400 });
      paNoise(t + 0.1, 0.35, 0.07, 'highpass', 3200, 0.15, 'sfx',
              { pink: true, attack: 0.03 });
    };
  }
  if (typeof SFX.flashlightClick !== 'function') {
    SFX.flashlightClick = function (on) { SFX.lightSwitch(on !== false); };
  }
  if (typeof SFX.hide !== 'function') {
    SFX.hide = function () {
      if (!paReady()) return;
      var t = paNow();
      paNoise(t, 0.4, 0.09, 'lowpass', 700, 0.15, 'sfx',
              { pink: true, attack: 0.06 });
      paStickSlip(t + 0.05, 0.3, 0.04, 70, 120, 560, 0.2, 'sfx');
    };
  }
}

/* ------------------------------------------------------------------ */
/* installPhysicalAudio — called at end of audioInit(), idempotent.    */
/* Builds reverb + chains, replaces SFX methods, starts the score      */
/* and the (silent until danger) tension layer.                        */
/* ------------------------------------------------------------------ */
function installPhysicalAudio() {
  if (typeof AU === 'undefined' || !AU || !AU.ctx || !AU.sfx || !AU.music) {
    return false;
  }
  if (PA2.installed && PA2.ctx === AU.ctx) return true;
  var C = AU.ctx;
  PA2.ctx = C;
  if (PA2.scoreTimer) { clearInterval(PA2.scoreTimer); PA2.scoreTimer = null; }
  PA2.ksCache = {}; PA2.ksCount = 0; PA2.lastRoll = {};

  paMakeNoiseBuffers(C);
  var impulse = paMakeImpulse(C);

  /* SFX chain: voices -> compressor -> AU.sfx; reverb return -> AU.sfx */
  var sfxComp = C.createDynamicsCompressor();
  sfxComp.threshold.value = -18; sfxComp.ratio.value = 6;
  sfxComp.attack.value = 0.003; sfxComp.release.value = 0.18;
  sfxComp.connect(AU.sfx);
  PA2.sfxIn = C.createGain(); PA2.sfxIn.gain.value = 0.95;
  PA2.sfxIn.connect(sfxComp);
  var sfxVerb = C.createConvolver(); sfxVerb.buffer = impulse;
  var sfxVerbRet = C.createGain(); sfxVerbRet.gain.value = 0.38;
  sfxVerb.connect(sfxVerbRet); sfxVerbRet.connect(AU.sfx);
  PA2.sfxVerbIn = C.createGain(); PA2.sfxVerbIn.gain.value = 1;
  PA2.sfxVerbIn.connect(sfxVerb);

  /* Music chain: score -> musIn -> duck -> AU.music;
     music reverb return also passes the duck. Tension feeds AU.music
     directly (its own gain is the control) with a send to music verb. */
  PA2.duck = C.createGain(); PA2.duck.gain.value = 1;
  PA2.duck.connect(AU.music);
  PA2.musIn = C.createGain(); PA2.musIn.gain.value = 0.85;
  PA2.musIn.connect(PA2.duck);
  var musVerb = C.createConvolver(); musVerb.buffer = impulse;
  var musVerbRet = C.createGain(); musVerbRet.gain.value = 0.5;
  musVerb.connect(musVerbRet); musVerbRet.connect(PA2.duck);
  PA2.musVerbIn = C.createGain(); PA2.musVerbIn.gain.value = 1;
  PA2.musVerbIn.connect(musVerb);

  paBuildTension(C);
  paInstallSfx();

  PA2.installed = true;
  PA2.barIdx = 0;
  PA2.nextBarTime = C.currentTime + 0.15;
  PA2.scoreTimer = setInterval(paScoreTick, 240);
  paScoreTick();
  return true;
}
