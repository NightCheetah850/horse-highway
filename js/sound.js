'use strict';

/* =====================================================================
   SOUND — everything is synthesised with the Web Audio API
   A quiet pre-dawn: slow pads, a finger-picked guitar, a flute now and then, crickets, a few early
   birds and a rooster far away. The horse (hooves, breath, tack) sits on top of the music; the
   traffic is kept well down.
   ===================================================================== */
const VOICES = 8;                       // spatial engine voices for the nearest vehicles
const HEARING_RANGE = 150;              // m
const BEAT = 0.9;                       // s: about 67 beats a minute
const BAR = BEAT * 8;                   // each chord lasts eight beats

// Am9 – Fmaj7 – Cmaj7 – G6/9, as MIDI notes: the pad, the guitar's strings (low to high), flute notes
const CHORDS = [
  { pad: [45, 52, 59, 60, 64], pick: [45, 52, 57, 60, 64, 67, 71], flute: [76, 79, 81, 83, 79] },
  { pad: [41, 48, 57, 60, 64], pick: [41, 48, 53, 57, 60, 64, 69], flute: [77, 81, 76, 84, 79] },
  { pad: [48, 55, 59, 64, 67], pick: [48, 55, 60, 64, 67, 71, 76], flute: [79, 83, 76, 84, 79] },
  { pad: [43, 50, 57, 59, 62], pick: [43, 50, 55, 59, 62, 69, 71], flute: [74, 76, 79, 81, 71] },
];
const PICKING = [0, 2, 3, 4, 5, 4, 3, 2, 1, 2, 3, 4, 6, 4, 3, 2];    // two bars of eighth notes
// The four hooves, in the order they land: the hind ones are heavier and duller, the fore ones sharper.
const HOOVES = [
  { knock: 236, weight: 1.0, level: 0.8 },
  { knock: 268, weight: 0.9, level: 0.9 },
  { knock: 342, weight: 0.65, level: 1.0 },
  { knock: 385, weight: 0.55, level: 0.9 },
];
const HOOF_VARIANTS = 6;                // each hoof has several knocks, so no two strides sound alike
const HOOF_RMS = 0.20;                  // the loudness every knock is brought to
const TAU = Math.PI * 2;
const BELL_PARTIALS = [[1, 1, 1.4], [2, 0.3, 0.9], [2.76, 0.13, 0.6], [5.4, 0.04, 0.3]]; // ratio, level, decay

const audio = { ctx: null, nodes: null, voices: [], song: null, muted: false, timer: 0, chordIndex: 0, nextChord: 0, nextBird: 0, nextRooster: 0, nextCall: 0, nextSnort: 0 };
const nearest = Array.from({ length: VOICES }, () => ({ vehicle: null, distance: 0, voice: null }));
const midiHz = (note) => 440 * Math.pow(2, (note - 69) / 12);

function gainNode(value, ...outputs) {
  const node = audio.ctx.createGain();
  node.gain.value = value;
  for (const out of outputs) node.connect(out);
  return node;
}
function filterNode(type, frequency, q, output) {
  const node = audio.ctx.createBiquadFilter();
  node.type = type;
  node.frequency.value = frequency;
  node.Q.value = q;
  node.connect(output);
  return node;
}
function oscillator(type, frequency, output) {
  const node = audio.ctx.createOscillator();
  node.type = type;
  node.frequency.value = frequency;
  node.connect(output);
  return node;
}
function ramp(param, value, seconds) {
  const t = audio.ctx.currentTime;
  param.cancelScheduledValues(t);
  param.setValueAtTime(param.value, t);
  param.linearRampToValueAtTime(value, t + seconds);
}
function disposeWhenDone(source, ...nodes) {
  source.onended = () => { source.disconnect(); for (const n of nodes) n.disconnect(); };
}
function panner(value, output) {
  if (!audio.ctx.createStereoPanner) return output;
  const node = audio.ctx.createStereoPanner();
  node.pan.value = value;
  node.connect(output);
  return node;
}

/** White, pink or brown noise that loops without a click. */
function noiseBuffer(seconds, colour) {
  const rate = audio.ctx.sampleRate, length = Math.floor(rate * seconds), fade = Math.floor(rate * 0.05);
  const raw = new Float32Array(length + fade);
  let b0 = 0, b1 = 0, b2 = 0, brown = 0;
  for (let i = 0; i < raw.length; i++) {
    const white = Math.random() * 2 - 1;
    if (colour === 'pink') {
      b0 = 0.99765 * b0 + white * 0.099046;
      b1 = 0.963 * b1 + white * 0.2965164;
      b2 = 0.57 * b2 + white * 1.0526913;
      raw[i] = (b0 + b1 + b2 + white * 0.1848) * 0.16;
    } else if (colour === 'brown') {
      brown = (brown + white * 0.02) / 1.02;
      raw[i] = brown * 3.2;
    } else raw[i] = white;
  }
  const buffer = audio.ctx.createBuffer(1, length, rate), data = buffer.getChannelData(0);
  data.set(raw.subarray(0, length));
  for (let i = 0; i < fade; i++) data[i] = raw[i] * (i / fade) + raw[length + i] * (1 - i / fade);
  return buffer;
}
/** Impulse response of an open, airy space: decaying stereo noise that darkens as it fades. */
function impulseBuffer(seconds) {
  const rate = audio.ctx.sampleRate, length = Math.floor(rate * seconds);
  const buffer = audio.ctx.createBuffer(2, length, rate);
  for (let c = 0; c < 2; c++) {
    const data = buffer.getChannelData(c);
    let low = 0;
    for (let i = 0; i < length; i++) {
      const k = i / length;
      low += ((Math.random() * 2 - 1) - low) * (0.6 - 0.48 * k);
      data[i] = low * Math.pow(1 - k, 2.6) * Math.min(1, i / (rate * 0.012));
    }
  }
  return buffer;
}

/**
 * One hoof on tarmac, layered the way a real strike is: the crack of the shoe, a little gravel, the
 * ring of the metal, the hollow knock of the hoof wall, a second touch as the shoe rocks, and the
 * ground underneath. Every knock gets its own random grit, and is brought to the same loudness.
 *
 * Rewritten to be more physically realistic:
 *   - transient is a short high-passed click (was low-passed noise, too soft)
 *   - hoof-wall knock has a pitch drop (the cavity is compressed as the hoof loads)
 *   - metal ring level is cut roughly in half (was dominating the mix)
 *   - road resonance is now an explicit filtered-noise layer
 *   - body thump is a separate low sine that only hind hooves (weight > 0.7) really produce
 *   - harmonics of the knock decay faster than the fundamental (modal damping)
 */
function* hoofBuffer(spec) {
  const rate = audio.ctx.sampleRate, length = Math.floor(rate * 0.32);
  const buffer = audio.ctx.createBuffer(1, length, rate), data = buffer.getChannelData(0);
  const keep = (tau) => Math.exp(-1 / (rate * tau));
  const knock = spec.knock * rand(0.92, 1.08);

  // Metallic shoe ring — 4 high modes, kept subtle so the knock and the thump carry the sound
  const ringHz = [1900, 2900, 4200, 5900].map((f) => f * rand(0.92, 1.08));
  const ringLevel = [0.14, 0.10, 0.07, 0.035];
  const ringKeep = [0.011, 0.008, 0.006, 0.004].map((tau) => keep(tau * rand(0.8, 1.2)));
  const ring = [1, 1, 1, 1];

  // Transient crack: very short, high-passed noise
  const kTransient = keep(0.0014);
  let transient = 1;

  // Grit particles (crushed asphalt grains under the shoe)
  const gritCount = 6 + ((Math.random() * 5) | 0);
  const grits = Array.from({ length: gritCount }, () => ({
    at: rand(0.0005, 0.014),
    level: rand(0.12, 0.45),
    hz: rand(1400, 5200),
    tau: rand(0.0008, 0.0025),
  }));
  let gritEnv = 1;

  // Road resonance (band-passed noise, quick decay)
  const kRoad = keep(0.018);
  let road = 1;

  // Hoof-wall knock envelope (pitch drop applied inside the loop)
  const kKnock = keep(0.028);
  let knockEnv = 1;

  // Body thump envelope (low sine carrying the horse's weight)
  const kThump = keep(0.042);
  let thumpEnv = 1;

  const flam = rand(0.007, 0.014);

  let low = 0, band1 = 0, band2 = 0, sum = 0;
  for (let i = 0; i < length; i++) {
    const t = i / rate, white = Math.random() * 2 - 1;
    low += (white - low) * 0.25;
    band1 += (white - band1) * 0.32;
    band2 += (band1 - band2) * 0.07;

    // 1. Transient: the crack of the shoe
    let v = (white - low) * 1.1 * transient;
    transient *= kTransient;

    // 2. Grit: crushed asphalt, with a handful of individual stones
    v += (band1 - band2) * 0.8 * gritEnv;
    gritEnv *= keep(0.007);
    for (const g of grits) {
      if (t >= g.at && t < g.at + 0.012) {
        v += Math.sin(TAU * g.hz * (t - g.at)) * g.level * Math.exp(-(t - g.at) / g.tau);
      }
    }

    // 3. Road resonance: the ground vibrating under the hoof
    v += (band2 - low) * 0.6 * road;
    road *= kRoad;

    // 4. Hoof-wall knock: pitch drops as the cavity loads, harmonics damp faster than fundamental
    const kf = knock * (1 + 0.14 * Math.exp(-t / 0.011));
    v += Math.sin(TAU * kf * t) * 0.85 * knockEnv;
    v += Math.sin(TAU * kf * 2.23 * t) * 0.28 * knockEnv * knockEnv;
    v += Math.sin(TAU * kf * 3.71 * t) * 0.12 * knockEnv * knockEnv * knockEnv;
    knockEnv *= kKnock;

    // 5. Body thump: low sine carrying weight, only prominent on heavy (hind) hooves
    const thumpHz = 58 + 50 * Math.exp(-t / 0.028);
    v += Math.sin(TAU * thumpHz * t) * 0.85 * spec.weight * thumpEnv;
    thumpEnv *= kThump;

    // 6. Metal ring (subtle)
    for (let k = 0; k < 4; k++) {
      v += Math.sin(TAU * ringHz[k] * t) * ringLevel[k] * ring[k];
      ring[k] *= ringKeep[k];
    }

    // 7. Flam: the shoe rocking on its toe for an instant
    if (t >= flam) {
      const dt = t - flam;
      v += ((white - low) * 0.22 + Math.sin(TAU * knock * 1.55 * dt) * 0.18) * Math.exp(-dt / 0.003) * Math.exp(-dt / 0.005);
    }

    data[i] = v * Math.min(1, i / (rate * 0.0003));
    sum += data[i] * data[i];
    if (i % 3072 === 3071) yield;
  }
  const scale = HOOF_RMS / (Math.sqrt(sum / length) || 1);
  for (let i = 0; i < length; i++) data[i] = Math.tanh(data[i] * scale);   // peaks rounded, never clipped
  return buffer;
}

/**
 * An animal call by additive synthesis: the harmonics of a gliding pitch, coloured by a few fixed
 * resonances (throat and nose), plus breath, some roughness and, if asked, a high squeal.
 */
function* voiceBuffer({ seconds, pitch, level, formants, breath = 0.2, rough = 0.01, squeal = 0 }) {
  const rate = 24000, length = Math.floor(rate * seconds);
  const buffer = audio.ctx.createBuffer(1, length, rate), data = buffer.getChannelData(0);
  const shape = new Float32Array(64);
  let phase = 0, high = 0, wobble = 0, band1 = 0, band2 = 0, count = 1, peak = 0;
  for (let i = 0; i < length; i++) {
    const t = i / rate;
    wobble += (Math.random() * 2 - 1 - wobble) * 0.03;
    const f0 = pitch(t) * (1 + rough * wobble * 5);
    if (i % 48 === 0) {                                          // re-colour the harmonics every couple of milliseconds
      count = Math.max(1, Math.min(64, Math.floor(10000 / f0)));
      for (let n = 1; n <= count; n++) {
        let colour = 0.05;
        for (const [centre, width, gain] of formants) colour += gain * Math.exp(-(((n * f0 - centre) / width) ** 2));
        shape[n - 1] = Math.pow(n, -1.05) * colour;
      }
    }
    phase += (TAU * f0) / rate;
    const c2 = 2 * Math.cos(phase);                              // sin((n+1)x) = 2cos(x)·sin(nx) − sin((n−1)x)
    let before = 0, now = Math.sin(phase), v = shape[0] * now;
    for (let n = 2; n <= count; n++) {
      const next = c2 * now - before;
      v += shape[n - 1] * next;
      before = now;
      now = next;
    }
    if (squeal) { high += (TAU * f0 * 2.76) / rate; v += squeal * 0.55 * Math.sin(high + 2 * Math.sin(phase * 0.5)); }
    const white = Math.random() * 2 - 1;
    band1 += (white - band1) * 0.3;
    band2 += (band1 - band2) * 0.1;
    v += breath * (band1 - band2) * 4;
    data[i] = v * level(t);
    peak = Math.max(peak, Math.abs(data[i]));
    if (i % 6144 === 6143) yield;
  }
  const scale = 0.85 / (peak || 1);
  for (let i = 0; i < length; i++) data[i] *= scale;
  return buffer;
}
const easeOut = (x) => 1 - (1 - clamp(x, 0, 1)) ** 2;
const CROW = [[0, 0.2, 520, 600, 0.75], [0.24, 0.44, 610, 700, 0.85], [0.48, 0.9, 650, 940, 1], [0.95, 1.95, 930, 560, 0.95]];   // from, to, Hz, Hz, level
const CALLS = {
  /** A long, rising whinny that trails off in little puffs. */
  whinny: () => voiceBuffer({
    seconds: 1.9,
    pitch: (t) => (t < 0.26 ? lerp(330, 700, easeOut(t / 0.26))
      : t < 0.9 ? lerp(700, 560, (t - 0.26) / 0.64) * (1 + 0.025 * Math.sin(t * 40))
      : lerp(560, 230, smooth(0.9, 1.9, t))),
    level: (t) => smooth(0, 0.07, t) * (1 - smooth(1, 1.9, t)) * (t > 1.1 ? 0.72 + 0.28 * Math.sin(t * 44) : 1),
    formants: [[760, 260, 1], [1750, 420, 0.75], [3100, 700, 0.4]],
    breath: 0.25, rough: 0.012, squeal: 0.12,
  }),
  /** The low, soft huffing a horse makes to a friend. */
  nicker: () => voiceBuffer({
    seconds: 1.1,
    pitch: (t) => lerp(215, 165, smooth(0, 1.1, t)) * (1 + 0.04 * Math.sin(t * 90)),
    level: (t) => { const pulse = 0.55 + 0.45 * Math.sin(t * TAU * 13 + 1); return smooth(0, 0.12, t) * (1 - smooth(0.6, 1.1, t)) * pulse * pulse; },
    formants: [[500, 200, 1], [1200, 350, 0.5]],
    breath: 0.35, rough: 0.02,
  }),
  /** The scream of a horse that has just been hit. */
  scream: () => voiceBuffer({
    seconds: 1.4,
    pitch: (t) => (t < 0.2 ? lerp(430, 1240, easeOut(t / 0.2))
      : t < 0.75 ? lerp(1240, 930, (t - 0.2) / 0.55) * (1 + 0.03 * Math.sin(t * 52))
      : lerp(930, 380, smooth(0.75, 1.4, t))),
    level: (t) => smooth(0, 0.04, t) * (1 - smooth(0.8, 1.4, t)),
    formants: [[900, 300, 1], [2300, 520, 0.9], [3600, 800, 0.5]],
    breath: 0.32, rough: 0.03, squeal: 0.35,
  }),
  /** Cock-a-doodle-doo, as heard from a farm across the fields. */
  rooster: () => voiceBuffer({
    seconds: 2,
    pitch: (t) => {
      for (const [from, to, f0, f1] of CROW) {
        if (t <= to) return lerp(f0, f1, clamp((t - from) / (to - from), 0, 1)) * (to - from > 0.8 ? 1 + 0.03 * Math.sin(t * 75) * clamp((t - from) / (to - from), 0, 1) : 1);
      }
      return 560;
    },
    level: (t) => { for (const [from, to, , , gain] of CROW) if (t >= from - 0.02 && t <= to + 0.03) return gain * smooth(from - 0.02, from + 0.03, t) * (1 - smooth(to - 0.03, to + 0.03, t)); return 0; },
    formants: [[820, 300, 1], [1700, 450, 0.9], [2900, 650, 0.45]],
    breath: 0.12, rough: 0.02,
  }),
};
/** Crickets: short trains of pulses on a few high pitches, rendered as a seamless loop. */
function cricketBuffer() {
  const rate = audio.ctx.sampleRate, seconds = 3.4, length = Math.floor(rate * seconds);
  const buffer = audio.ctx.createBuffer(1, length, rate), data = buffer.getChannelData(0);
  for (const [hz, level, period, start] of [[3900, 0.3, 0.83, 0.1], [4350, 0.24, 1.07, 0.5], [4900, 0.19, 1.31, 0.3]]) {
    for (let at = start; at + 0.2 < seconds; at += period) {
      const pulses = 3 + ((Math.random() * 2) | 0);
      for (let p = 0; p < pulses; p++) {
        const from = Math.floor((at + p * 0.034) * rate), size = Math.floor(rate * 0.016);
        for (let i = 0; i < size; i++) data[from + i] += Math.sin(TAU * hz * (1 + 0.01 * p) * (i / rate)) * Math.sin((Math.PI * i) / size) ** 2 * level;
      }
    }
  }
  return buffer;
}
/** The hooves and the voices take a moment to render, so they are made a piece at a time and the first tap never stalls. */
function buildCalls() {
  const hoof = (foot) => function* () { audio.nodes.clops[foot].push(yield* hoofBuffer(HOOVES[foot])); };
  const call = (name) => function* () { audio.nodes.calls[name] = yield* CALLS[name](); };
  const jobs = [];
  for (let foot = 0; foot < HOOVES.length; foot++) jobs.push(hoof(foot));
  jobs.push(call('scream'));
  for (let v = 1; v < HOOF_VARIANTS; v++) for (let foot = 0; foot < HOOVES.length; foot++) jobs.push(hoof(foot));
  jobs.push(call('nicker'), call('whinny'), call('rooster'));
  let current = null;
  const step = () => {
    if (!audio.ctx) return;
    if (!current) {
      const next = jobs.shift();
      if (!next) return;
      current = next();
    }
    if (current.next().done) current = null;
    setTimeout(step, 6);
  };
  setTimeout(step, 50);
}
const plucks = new Map();
/** A plucked nylon string (Karplus-Strong), rendered once per note and then re-used. */
function pluckBuffer(note) {
  let pluck = plucks.get(note);
  if (pluck) return pluck;
  const rate = audio.ctx.sampleRate, freq = midiHz(note), period = Math.round(rate / freq + 0.5);
  const length = Math.floor(rate * 2.4);
  const buffer = audio.ctx.createBuffer(1, length, rate), data = buffer.getChannelData(0);
  let low = 0, mean = 0, peak = 0;
  for (let i = 0; i < period; i++) { low += (Math.random() * 2 - 1 - low) * 0.45; data[i] = low; mean += low / period; }
  for (let i = 0; i < period; i++) { data[i] -= mean; peak = Math.max(peak, Math.abs(data[i])); }
  for (let i = 0; i < period; i++) data[i] /= peak || 1;
  const keep = Math.pow(0.001, 1 / (freq * 2.6));                            // about 2.6 s to die away
  for (let i = period; i < length; i++) data[i] = keep * 0.5 * (data[i - period] + data[i - period + 1]);
  for (let i = 0; i < 96; i++) data[i] *= i / 96;
  pluck = { buffer, tune: (freq * (period - 0.5)) / rate };                   // exact pitch via playback rate
  plucks.set(note, pluck);
  return pluck;
}
function loopSource(buffer, output, offset = 0) {
  const node = audio.ctx.createBufferSource();
  node.buffer = buffer;
  node.loop = true;
  node.connect(output);
  node.start(0, offset);
  return node;
}

function makeVoice(bus, rumble) {
  const ctx = audio.ctx, spatial = ctx.createPanner();
  spatial.panningModel = 'HRTF';
  spatial.distanceModel = 'inverse';
  spatial.refDistance = 5;
  spatial.rolloffFactor = 1.35;
  spatial.maxDistance = 200;
  spatial.connect(bus);
  const level = gainNode(0, spatial);
  const filter = filterNode('lowpass', 300, 0.7, level);
  const saw = oscillator('sawtooth', 70, gainNode(0.3, filter));
  const sub = oscillator('sine', 35, gainNode(0.6, filter));
  saw.start();
  sub.start();
  loopSource(rumble, gainNode(0.55, filter), Math.random() * rumble.duration);
  return { panner: spatial, level, filter, saw, sub, serial: 0, keep: false };
}

/** A fresh set of inputs for the music, so a restart can fade the old one away. */
function makeSong() {
  const { music, padFilter } = audio.nodes;
  return { pads: gainNode(1, padFilter), lead: gainNode(1, music) };
}

function initAudio(context) {
  audio.ctx = context;
  const ctx = context;
  const compressor = ctx.createDynamicsCompressor();
  compressor.threshold.value = -14;
  compressor.knee.value = 20;
  compressor.ratio.value = 3.5;
  compressor.attack.value = 0.006;
  compressor.release.value = 0.25;
  compressor.connect(ctx.destination);
  const master = gainNode(0.85, compressor);

  const convolver = ctx.createConvolver();
  convolver.buffer = impulseBuffer(2.8);
  convolver.connect(gainNode(0.55, master));
  const reverb = gainNode(1, convolver);

  // every sound of the world passes these two, so pausing can silence it in one move
  const world = gainNode(audio.muted ? 0 : 1, master);
  const worldWet = gainNode(audio.muted ? 0 : 1, reverb);
  const sfx = gainNode(0.8, master, gainNode(0.4, reverb));

  const duck = gainNode(1, world, gainNode(0.6, worldWet));       // dips when you crash
  const music = gainNode(0.3, duck);
  const padFilter = filterNode('lowpass', 2100, 0.3, music);
  const padLfo = oscillator('sine', 0.05, gainNode(500, padFilter.frequency));
  padLfo.start();
  const birds = gainNode(0.24, world, gainNode(0.5, worldWet));  // wildlife bus: new dawn birds + rooster

  const pink = noiseBuffer(5, 'pink');
  const wind = gainNode(0.06, world);
  const windFilter = filterNode('bandpass', 430, 0.55, wind);
  loopSource(pink, windFilter);
  const gust = oscillator('sine', 0.07, gainNode(160, windFilter.frequency));
  const swell = oscillator('sine', 0.113, gainNode(0.016, wind.gain));
  gust.start();
  swell.start();
  const air = gainNode(0, world);                                 // air rushing by, grows with speed
  loopSource(pink, filterNode('highpass', 1700, 0.5, air), 2.3);

  const hooves = gainNode(0.72, world, gainNode(0.16, worldWet));
  const hoofPan = [panner(-0.16, hooves), panner(0.16, hooves)];
  // the median barrier and the guard rails throw a faint echo of every hoof back
  const echo = ctx.createDelay(0.3), echoTone = filterNode('lowpass', 3000, 0.5, world);
  echo.delayTime.value = 0.075;
  echo.connect(echoTone);
  echoTone.connect(gainNode(0.24, echo));
  hooves.connect(gainNode(0.2, echo));
  const horse = gainNode(1, world, gainNode(0.2, worldWet));      // breath and the jingle of the tack
  const insects = gainNode(0.06, world, gainNode(0.3, worldWet));
  const crickets = cricketBuffer();
  loopSource(crickets, filterNode('lowpass', 7000, 0.4, panner(-0.6, insects)), 0.7);
  loopSource(crickets, filterNode('lowpass', 7000, 0.4, panner(0.6, insects)), 2.1);
  const sides = [panner(-0.75, world), panner(0.75, world)];

  const engines = gainNode(0.14, world);
  const rumble = noiseBuffer(2.3, 'brown');
  audio.voices = Array.from({ length: VOICES }, () => makeVoice(engines, rumble));

  const listener = ctx.listener;                 // the rider's head, looking down the road
  if (listener.positionX) {
    listener.positionX.value = 0; listener.positionY.value = 1.7; listener.positionZ.value = 0;
    listener.forwardX.value = 0; listener.forwardY.value = 0; listener.forwardZ.value = -1;
    listener.upX.value = 0; listener.upY.value = 1; listener.upZ.value = 0;
  } else {
    listener.setPosition(0, 1.7, 0);
    listener.setOrientation(0, 0, -1, 0, 1, 0);
  }

  audio.nodes = { master, compressor, reverb, world, worldWet, sfx, duck, music, padFilter, birds, wind, air, hooves, hoofPan, horse, sides, engines,
    pink, noise: noiseBuffer(0.4, 'white'), thump: noiseBuffer(0.8, 'brown'), clops: HOOVES.map(() => []), calls: {} };
  audio.song = makeSong();
  audio.nextSnort = ctx.currentTime + rand(6, 14);
  buildCalls();
  setInterval(scheduleMusic, 250);
}

/** Must run inside a tap or key press: browsers only allow sound after one. */
function unlockAudio() {
  const Context = window.AudioContext || window.webkitAudioContext;
  if (!Context) return;
  try {
    if (!audio.ctx) initAudio(new Context());
    if (audio.ctx.state !== 'running') audio.ctx.resume().then(scheduleMusic).catch(() => {});
    else scheduleMusic();
  } catch (err) { /* a silent game is better than no game */ }
}
const audible = () => audio.ctx !== null && audio.ctx.state === 'running';

/* ---------- the music of the hour before dawn ---------- */
function bell(freq, t, level, output) {
  for (const [ratio, amp, decay] of BELL_PARTIALS) {
    const env = gainNode(0, output);
    env.gain.setValueAtTime(0, t);
    env.gain.linearRampToValueAtTime(level * amp, t + 0.012);
    env.gain.exponentialRampToValueAtTime(0.0004, t + decay);
    const osc = oscillator('sine', freq * ratio, env);
    disposeWhenDone(osc, env);
    osc.start(t);
    osc.stop(t + decay + 0.05);
  }
}
function pad(notes, t) {
  const end = t + BAR + 2.2;
  notes.forEach((note, i) => {
    const env = gainNode(0, audio.song.pads), peak = i === 0 ? 0.13 : 0.055;
    env.gain.setValueAtTime(0, t);
    env.gain.linearRampToValueAtTime(peak, t + 2.6 + i * 0.16);
    env.gain.setValueAtTime(peak, t + BAR - 0.4);
    env.gain.linearRampToValueAtTime(0, end);
    for (const [type, cents] of i === 0 ? [['sine', 0]] : [['triangle', -6], ['sine', 7]]) {
      const osc = oscillator(type, midiHz(note), env);
      osc.detune.value = cents;
      disposeWhenDone(osc, ...(type === 'sine' ? [env] : []));
      osc.start(t);
      osc.stop(end);
    }
  });
}
function pluck(note, t, level) {
  const { buffer, tune } = pluckBuffer(note);
  const source = audio.ctx.createBufferSource();
  source.buffer = buffer;
  source.playbackRate.value = tune;
  const env = gainNode(level, audio.song.lead);
  source.connect(env);
  disposeWhenDone(source, env);
  source.start(t);
}
function flute(note, t, length) {
  const f = midiHz(note), env = gainNode(0, audio.song.lead);
  env.gain.setValueAtTime(0, t);
  env.gain.linearRampToValueAtTime(0.13, t + 0.11);
  env.gain.linearRampToValueAtTime(0.1, t + length * 0.8);
  env.gain.linearRampToValueAtTime(0, t + length + 0.18);
  const main = oscillator('sine', f, env), over = oscillator('sine', f * 2, gainNode(0.1, env));
  const depth = gainNode(0, main.frequency), vibrato = oscillator('sine', 5.1, depth);
  depth.gain.setValueAtTime(0, t + 0.15);
  depth.gain.linearRampToValueAtTime(f * 0.007, t + 0.55);
  const breathLevel = gainNode(0.16, env), breathFilter = filterNode('bandpass', f * 2, 6, breathLevel);
  const breath = audio.ctx.createBufferSource();
  breath.buffer = audio.nodes.pink;
  breath.connect(breathFilter);
  disposeWhenDone(main, depth, breathFilter, breathLevel, env);
  for (const node of [main, over, vibrato]) { node.start(t); node.stop(t + length + 0.25); }
  breath.start(t, Math.random() * 3, length + 0.25);
}
/** Eight beats of one chord: the pad, the guitar picking through it, sometimes a flute phrase. */
function playBar(index, t) {
  const chord = CHORDS[index % CHORDS.length];
  pad(chord.pad, t);
  for (let i = 0; i < PICKING.length; i++) {
    if (i % 8 && Math.random() < 0.18) continue;              // leave plenty of air
    const level = (i % 8 === 0 ? 0.3 : i % 2 ? 0.14 : 0.2) * rand(0.85, 1.1);
    pluck(chord.pick[PICKING[i]], t + i * (BEAT / 2) + rand(0, 0.018), level);
  }
  if (index % 4 === 3 || (index > 1 && Math.random() < 0.22)) {
    let at = t + BEAT * (Math.random() < 0.5 ? 1 : 2);
    const count = 3 + ((Math.random() * 3) | 0), from = (Math.random() * chord.flute.length) | 0;
    for (let i = 0; i < count; i++) {
      const length = i === count - 1 ? BEAT * 2 : BEAT * (Math.random() < 0.6 ? 1 : 0.5);
      flute(chord.flute[(from + i) % chord.flute.length], at, length);
      at += length;
    }
  }
}

/* ---------- new dawn chorus: softer, sparser, more atmospheric ---------- */
function chirp(t, length, f0, f1, level, output, attack = 0.008) {
  const env = gainNode(0, output);
  env.gain.setValueAtTime(0, t);
  env.gain.linearRampToValueAtTime(level, t + attack);
  env.gain.exponentialRampToValueAtTime(0.0006, t + length);
  const osc = oscillator('sine', f0, env);
  osc.frequency.setValueAtTime(f0, t);
  osc.frequency.exponentialRampToValueAtTime(f1, t + length);
  disposeWhenDone(osc, env);
  osc.start(t);
  osc.stop(t + length + 0.03);
  return osc;
}
/**
 * Replaces the old birdCall(). Four call families, each with a distance cue (low-pass cut-off),
 * a soft near/far level, and a narrowed pan for distant birds. Calls are deliberately different
 * from the previous version: softer coos, melodic warbles, sharp chirps, descending trills.
 */
function dawnBird(t) {
  const kind = Math.random();
  const distance = rand(0.25, 1.0);
  const pan = rand(-0.9, 0.9) * (0.5 + 0.5 * (1 - distance));
  const level = rand(0.18, 0.42) * (1 - distance * 0.55);
  const out = panner(pan, audio.nodes.birds);
  const cutoff = 1800 + (1 - distance) * 5500;
  const far = filterNode('lowpass', cutoff, 0.5, out);

  let last;
  if (kind < 0.30) {
    // soft two-note coo (bulbul / dove-like, low and gentle)
    const f = rand(480, 680);
    chirp(t, 0.28, f, f * 1.12, level * 0.7, far, 0.08);
    last = chirp(t + 0.42, 0.5, f * 1.18, f * 1.02, level * 0.85, far, 0.10);
  } else if (kind < 0.60) {
    // melodic warble: a few notes with pitch bends
    const count = 4 + ((Math.random() * 3) | 0);
    const base = rand(1500, 2600);
    let at = t;
    for (let i = 0; i < count; i++) {
      const f0 = base * rand(0.85, 1.25);
      const f1 = f0 * rand(0.75, 1.3);
      const len = rand(0.08, 0.18);
      last = chirp(at, len, f0, f1, level * rand(0.5, 0.85), far, 0.015);
      at += len + rand(0.02, 0.08);
    }
  } else if (kind < 0.82) {
    // one to three sharp chirps
    const count = 1 + ((Math.random() * 3) | 0);
    const high = rand(4200, 5600);
    for (let i = 0; i < count; i++) {
      const up = Math.random() < 0.5;
      last = chirp(t + i * rand(0.09, 0.16), 0.055,
        up ? high * 0.68 : high, up ? high : high * 0.63,
        level * 0.7, far, 0.004);
    }
  } else {
    // descending trill
    const count = 6 + ((Math.random() * 5) | 0);
    const base = rand(2400, 3400);
    for (let i = 0; i < count; i++) {
      const f = base * (1 - i * 0.045);
      const env = Math.sin((Math.PI * (i + 1)) / (count + 1));
      last = chirp(t + i * 0.065, 0.05, f, f * 0.92, level * 0.55 * env, far, 0.008);
    }
  }

  if (last) {
    const done = last.onended;
    last.onended = () => {
      if (done) done();
      setTimeout(() => {
        far.disconnect();
        if (out !== audio.nodes.birds) out.disconnect();
      }, 500);
    };
  }
}
function scheduleMusic() {
  if (!audible()) return;
  const now = audio.ctx.currentTime;
  if (audio.nextChord < now) audio.nextChord = now + 0.05;
  while (audio.nextChord < now + 1) {
    playBar(audio.chordIndex++, audio.nextChord);
    audio.nextChord += BAR;
  }
  // dawn chorus: sparser than before, with occasional small clusters
  if (audio.nextBird < now) audio.nextBird = now + rand(2.5, 6);
  while (audio.nextBird < now + 1) {
    dawnBird(audio.nextBird);
    if (Math.random() < 0.2) dawnBird(audio.nextBird + rand(0.4, 1.2));
    audio.nextBird += rand(4, 11);
  }
  if (audio.nextRooster < now) audio.nextRooster = now + rand(10, 25);
  if (audio.nextRooster < now + 1) {
    rooster(audio.nextRooster);
    audio.nextRooster += rand(28, 70);
  }
  if (audio.nextCall < now) audio.nextCall = now + rand(35, 70);
  if (audio.nextCall < now + 1) {
    horseCall(audio.nextCall);
    audio.nextCall += rand(50, 110);
  }
}

/* ---------- one-shots ---------- */
/** `delay` places the knock inside the current frame, so the gallop keeps perfect time. */
function hoofClop(foot, delay = 0) {
  if (!audible() || audio.muted) return;
  const set = audio.nodes.clops[foot];
  if (!set.length) return;                                    // still being rendered
  const t = audio.ctx.currentTime + 0.012 + delay, spec = HOOVES[foot];
  const source = audio.ctx.createBufferSource();
  source.buffer = set[(Math.random() * set.length) | 0];
  source.playbackRate.value = rand(0.96, 1.05);
  const env = gainNode(spec.level * rand(0.86, 1.1), audio.nodes.hoofPan[foot % 2]);
  source.connect(env);
  disposeWhenDone(source, env);
  source.start(t);
  if (foot === 3) {                                           // once a stride: a breath, and the jingle of the tack
    const pace = clamp((speed - MENU_SPEED) / (MAX_SPEED - MENU_SPEED), 0, 1);
    breath(t + 0.07, 0.55 + 0.45 * pace);
    if (Math.random() < 0.6) tack(t + 0.01, 0.6 + 0.4 * pace);
  }
  if (foot === 0 && t > audio.nextSnort) {                    // and now and then a snort
    audio.nextSnort = t + rand(10, 24);
    snort(t + 0.16);
  }
}
/** Air blown out through the nostrils, once every stride. */
function breath(t, strength) {
  const filter = hiss(t, 0.3, 'bandpass', 760, 0.9, 0.2 * strength * rand(0.7, 1), audio.nodes.horse, audio.nodes.pink, 0.05);
  filter.frequency.setValueAtTime(760, t);
  filter.frequency.exponentialRampToValueAtTime(380, t + 0.3);
}
function snort(t) {
  for (const [at, length, level, hz] of [[0, 0.16, 0.25, 1250], [0.2, 0.3, 0.19, 900]]) {
    const filter = hiss(t + at, length, 'bandpass', hz, 1.1, level, audio.nodes.horse, audio.nodes.noise, 0.012);
    filter.frequency.setValueAtTime(hz, t + at);
    filter.frequency.exponentialRampToValueAtTime(hz * 0.45, t + at + length);
  }
}
/** The small metal rings of the bridle and stirrups. */
function tack(t, strength) {
  for (const f of [3300, 5100, 7600]) tone(t + rand(0, 0.02), rand(0.05, 0.11), 'sine', f * rand(0.97, 1.03), f * 0.98, 0.014 * strength * rand(0.6, 1), audio.nodes.horse, 0.001);
}
/** A recorded-style call from the pre-rendered set, played into `output`. */
function playCall(name, t, level, output, rate = 1) {
  const buffer = audio.nodes.calls[name];
  if (!buffer) return;
  const source = audio.ctx.createBufferSource(), gain = gainNode(level, output);
  source.buffer = buffer;
  source.playbackRate.value = rate;
  source.connect(gain);
  disposeWhenDone(source, gain);
  source.start(t);
}
/** Every minute or so the horse says something: usually a soft nicker, sometimes a whinny. */
function horseCall(t) {
  if (Math.random() < 0.3) playCall('whinny', t, 0.16, audio.nodes.horse, rand(0.96, 1.04));
  else playCall('nicker', t, 0.22, audio.nodes.horse, rand(0.95, 1.06));
}
/** A cockerel at a farm across the fields: dull and distant. */
function rooster(t) {
  const buffer = audio.nodes.calls.rooster;
  if (!buffer) return;
  const out = panner(rand(-0.9, 0.9), audio.nodes.birds), far = filterNode('lowpass', rand(1900, 2800), 0.5, out);
  const source = audio.ctx.createBufferSource(), level = gainNode(rand(0.26, 0.42), far);
  source.buffer = buffer;
  source.playbackRate.value = rand(0.94, 1.06);
  source.connect(level);
  source.onended = () => { source.disconnect(); level.disconnect(); far.disconnect(); if (out !== audio.nodes.birds) out.disconnect(); };
  source.start(t);
}
/** A single decaying tone gliding from f0 to f1. */
function tone(t, length, type, f0, f1, level, output, attack = 0.006) {
  const env = gainNode(0, output);
  env.gain.setValueAtTime(0, t);
  env.gain.linearRampToValueAtTime(level, t + attack);
  env.gain.exponentialRampToValueAtTime(0.0005, t + length);
  const osc = oscillator(type, f0, env);
  osc.frequency.setValueAtTime(f0, t);
  osc.frequency.exponentialRampToValueAtTime(f1, t + length);
  disposeWhenDone(osc, env);
  osc.start(t);
  osc.stop(t + length + 0.05);
}
/** A burst of filtered noise; returns the filter so it can be swept. */
function hiss(t, length, type, frequency, q, level, output, buffer = audio.nodes.noise, attack = 0.005) {
  const env = gainNode(0, output);
  env.gain.setValueAtTime(0, t);
  env.gain.linearRampToValueAtTime(level, t + attack);
  env.gain.exponentialRampToValueAtTime(0.0005, t + length);
  const filter = filterNode(type, frequency, q, env);
  const source = audio.ctx.createBufferSource();
  source.buffer = buffer;
  source.loop = true;
  source.connect(filter);
  disposeWhenDone(source, filter, env);
  source.start(t, Math.random() * buffer.duration * 0.5);
  source.stop(t + length + 0.02);
  return filter;
}
/** The collision: the blow itself, crumpling metal, glass, the horse's scream and the skid. */
function crashThud() {
  if (!audible()) return;
  const t = audio.ctx.currentTime + 0.004, out = audio.nodes.sfx;
  tone(t, 0.75, 'sine', 125, 34, 0.85, out, 0.008);
  hiss(t, 0.34, 'lowpass', 520, 0.6, 0.7, out, audio.nodes.thump);
  for (let i = 0; i < 8; i++) hiss(t + (i ? rand(0.01, 0.26) : 0), rand(0.05, 0.17), 'bandpass', rand(900, 3600), 2.2, rand(0.16, 0.4), out);
  for (const f of [183, 317, 471, 826]) tone(t + 0.012, rand(0.28, 0.6), 'triangle', f * rand(0.97, 1.03), f * 0.95, 0.1, out);
  for (let i = 0; i < 10; i++) {                                // glass settling
    const f = rand(3200, 7800);
    tone(t + rand(0.05, 0.75), rand(0.05, 0.17), 'sine', f, f * 0.99, rand(0.025, 0.07), out, 0.002);
  }
  playCall('scream', t + 0.14, 0.5, out, rand(0.97, 1.03));
  hiss(t + 0.25, 1.1, 'bandpass', 640, 0.7, 0.17, out, audio.nodes.thump, 0.08);
}
/** A body meeting the road again. */
function bodyThud(strength, heavy) {
  if (!audible()) return;
  const t = audio.ctx.currentTime + 0.004, out = audio.nodes.sfx;
  tone(t, heavy ? 0.34 : 0.18, 'sine', heavy ? 108 : 165, heavy ? 40 : 72, strength * (heavy ? 0.75 : 0.32), out);
  hiss(t, heavy ? 0.3 : 0.15, 'lowpass', heavy ? 560 : 1000, 0.5, strength * (heavy ? 0.6 : 0.3), out, audio.nodes.thump);
}
/** Air pushed aside by a vehicle going by; `side` is -1 (left) or 1. */
function whoosh(side, strength, length) {
  if (!audible() || audio.muted) return;
  const t = audio.ctx.currentTime + 0.01, seconds = 0.34 + Math.min(0.35, length * 0.03);
  const filter = hiss(t, seconds, 'bandpass', 420, 0.8, 0.34 * strength, audio.nodes.sides[side < 0 ? 0 : 1], audio.nodes.pink, seconds * 0.42);
  filter.frequency.setValueAtTime(420, t);
  filter.frequency.exponentialRampToValueAtTime(1500, t + seconds * 0.42);
  filter.frequency.exponentialRampToValueAtTime(340, t + seconds);
}
/** Two small bells every so many metres. */
function milestoneChime() {
  if (!audible() || audio.muted) return;
  const t = audio.ctx.currentTime + 0.02;
  bell(midiHz(81), t, 0.09, audio.nodes.sfx);
  bell(midiHz(86), t + 0.17, 0.075, audio.nodes.sfx);
}
function gameOverChime() {
  if (!audible()) return;
  const t = audio.ctx.currentTime + 0.05;
  [[78, 0], [74, 0.34], [69, 0.72]].forEach(([note, at]) => bell(midiHz(note), t + at, 0.11, audio.nodes.sfx));
}
function countdownBell(go) {
  if (!audible()) return;
  const t = audio.ctx.currentTime + 0.01;
  if (go) {
    bell(880, t, 0.26, audio.nodes.sfx);
    bell(1108.73, t + 0.03, 0.18, audio.nodes.sfx);
  } else bell(659.25, t, 0.26, audio.nodes.sfx);
}

/* ---------- pause, resume, restart ---------- */
function muteWorld(seconds = 0.15) {
  audio.muted = true;
  if (!audio.ctx) return;
  ramp(audio.nodes.world.gain, 0, seconds);
  ramp(audio.nodes.worldWet.gain, 0, seconds);
}
function unmuteWorld(seconds = 1) {
  audio.muted = false;
  if (!audio.ctx) return;
  ramp(audio.nodes.world.gain, 1, seconds);
  ramp(audio.nodes.worldWet.gain, 1, seconds);
}
function duckMusic(level, seconds) {
  if (audio.ctx) ramp(audio.nodes.duck.gain, level, seconds);
}
function suspendAudio() {
  if (audio.ctx && audio.ctx.state === 'running') audio.ctx.suspend().catch(() => {});
}
function releaseVoices() {
  for (const voice of audio.voices) {
    voice.serial = 0;
    voice.level.gain.cancelScheduledValues(0);
    voice.level.gain.setTargetAtTime(0, audio.ctx.currentTime, 0.03);
  }
}
/** A fresh run: engines released, the tune back to its first chord. */
function resetAudio() {
  if (!audio.ctx) { audio.muted = false; return; }
  releaseVoices();
  const old = audio.song;
  ramp(old.pads.gain, 0, 0.5);
  ramp(old.lead.gain, 0, 0.5);
  setTimeout(() => { old.pads.disconnect(); old.lead.disconnect(); }, 800);
  audio.song = makeSong();
  audio.chordIndex = 0;
  audio.nextChord = 0;
  scheduleMusic();
  duckMusic(1, 0.8);
  unmuteWorld(0.8);
}

/* ---------- spatial engine hum ---------- */
function placeVoice(voice, x, z, smoothing) {
  const spatial = voice.panner, t = audio.ctx.currentTime;
  if (!spatial.positionX) { spatial.setPosition(x, 1, z); return; }
  for (const [param, value] of [[spatial.positionX, x], [spatial.positionY, 1], [spatial.positionZ, z]]) {
    if (smoothing) param.setTargetAtTime(value, t, smoothing);
    else { param.cancelScheduledValues(0); param.setValueAtTime(value, t); }
  }
}
function updateEngines() {
  const t = audio.ctx.currentTime;
  let n = 0;                                          // the closest vehicles, nearest first
  for (let i = 0; i < POOL; i++) {
    const v = vehicles[i];
    if (!v.active) continue;
    const d = Math.hypot(v.x - player.x, v.z);
    if (d > HEARING_RANGE || (n === VOICES && d >= nearest[n - 1].distance)) continue;
    let j = n < VOICES ? n++ : n - 1;
    for (; j > 0 && nearest[j - 1].distance > d; j--) {
      nearest[j].vehicle = nearest[j - 1].vehicle;
      nearest[j].distance = nearest[j - 1].distance;
    }
    nearest[j].vehicle = v;
    nearest[j].distance = d;
  }
  for (let k = 0; k < VOICES; k++) audio.voices[k].keep = false;
  for (let i = 0; i < n; i++) {                       // voices stay with their vehicle
    nearest[i].voice = null;
    for (let k = 0; k < VOICES; k++) {
      if (audio.voices[k].serial !== nearest[i].vehicle.serial) continue;
      nearest[i].voice = audio.voices[k];
      audio.voices[k].keep = true;
    }
  }
  for (let i = 0; i < n; i++) {
    const v = nearest[i].vehicle, d = nearest[i].distance, spec = VEHICLE_TYPES[v.type];
    let voice = nearest[i].voice, fresh = false;
    if (!voice) {                                     // a newcomer takes an idle voice
      for (let k = 0; k < VOICES; k++) {
        const free = audio.voices[k];
        if (!free.keep && (!voice || !free.serial)) voice = free;
      }
      if (!voice) continue;
      voice.keep = true;
      voice.serial = v.serial;
      fresh = true;
    }
    const closingZ = v.dir < 0 ? speed - v.speed : speed + v.speed;
    const radial = (v.z * closingZ) / Math.max(d, 1);             // how fast the distance changes
    const hz = spec.pitch * (0.85 + v.speed / 80) * (343 / (343 + clamp(radial, -60, 60)));
    placeVoice(voice, v.x - player.x, v.z, fresh ? 0 : 0.05);
    voice.saw.frequency.setTargetAtTime(hz, t, 0.06);
    voice.sub.frequency.setTargetAtTime(hz / 2, t, 0.06);
    voice.filter.frequency.setTargetAtTime(clamp(1700 / (1 + d / 7), 130, 900), t, 0.08);
    const close = Math.max(0, 1 - d / 9);             // a brief swell as you pass close by
    if (fresh) { voice.level.gain.cancelScheduledValues(0); voice.level.gain.setValueAtTime(0, t); }
    voice.level.gain.setTargetAtTime(spec.hum * (0.5 + close * 0.4), t, 0.09);
  }
  for (let k = 0; k < VOICES; k++) {
    const voice = audio.voices[k];
    if (voice.keep || !voice.serial) continue;
    voice.serial = 0;
    voice.level.gain.setTargetAtTime(0, t, 0.08);
  }
}
/** Called every frame; the graph itself only needs new targets 20 times a second. */
function updateAudio(dt) {
  if (!audible()) return;
  audio.timer -= dt;
  if (audio.timer > 0) return;
  audio.timer = 0.05;
  const t = audio.ctx.currentTime;
  const pace = clamp((speed - MENU_SPEED) / (MAX_SPEED - MENU_SPEED), 0, 1), moving = clamp(speed / MENU_SPEED, 0, 1);
  audio.nodes.wind.gain.setTargetAtTime((0.055 + 0.06 * pace) * (0.45 + 0.55 * moving), t, 0.4);
  audio.nodes.air.gain.setTargetAtTime(0.055 * smooth(MENU_SPEED - 8, BASE_SPEED + 10, speed), t, 0.3);
  updateEngines();
}
