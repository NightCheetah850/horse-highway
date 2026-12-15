'use strict';

/* =====================================================================
   AUDIO — everything is synthesised with the Web Audio API
   A spring morning: soft pads, a finger-picked guitar, a flute now and then and birds in the
   trees. The horse's clip-clop sits on top of the music; the traffic is kept well down.
   ===================================================================== */
const VOICES = 8;                       // spatial engine voices for the nearest vehicles
const HEARING_RANGE = 150;              // m
const BEAT = 0.8;                       // s: 75 beats a minute
const BAR = BEAT * 8;                   // each chord lasts eight beats

// Dmaj9 – A/C# – Bm7 – Gmaj7, as MIDI notes: the pad, the guitar's strings (low to high), flute notes
const CHORDS = [
  { pad: [50, 57, 61, 64, 66], pick: [50, 57, 62, 66, 69, 73, 76], flute: [78, 81, 76, 85, 81] },
  { pad: [49, 57, 61, 64, 69], pick: [49, 57, 61, 64, 69, 73, 76], flute: [76, 81, 85, 81, 76] },
  { pad: [47, 54, 57, 62, 66], pick: [47, 54, 57, 62, 66, 69, 74], flute: [74, 78, 81, 78, 83] },
  { pad: [43, 55, 59, 62, 66], pick: [43, 50, 59, 62, 66, 71, 74], flute: [83, 78, 74, 71, 78] },
];
const PICKING = [0, 2, 3, 4, 5, 4, 3, 2, 1, 2, 3, 4, 6, 4, 3, 2];    // two bars of eighth notes
const CLOP_PITCH = [520, 590, 690, 760];                              // Hz: hind hooves knock lower
const CLOP_ACCENT = [0.72, 0.84, 1.0, 0.86];                          // ...which gives the ke-to-prak
const BELL_PARTIALS = [[1, 1, 1.4], [2, 0.3, 0.9], [2.76, 0.13, 0.6], [5.4, 0.04, 0.3]]; // ratio, level, decay

const audio = { ctx: null, nodes: null, voices: [], song: null, muted: false, timer: 0, chordIndex: 0, nextChord: 0, nextBird: 0 };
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
/** One hoof on the road: a hollow wooden knock, the click of the shoe and a little weight under it. */
function clopBuffer(pitch) {
  const rate = audio.ctx.sampleRate, length = Math.floor(rate * 0.16);
  const buffer = audio.ctx.createBuffer(1, length, rate), data = buffer.getChannelData(0);
  let low = 0, peak = 0;
  for (let i = 0; i < length; i++) {
    const t = i / rate, white = Math.random() * 2 - 1;
    low += (white - low) * 0.3;
    let v = Math.sin(2 * Math.PI * pitch * t) * Math.exp(-t / 0.026)
      + Math.sin(2 * Math.PI * pitch * 1.53 * t) * 0.62 * Math.exp(-t / 0.017)
      + Math.sin(2 * Math.PI * pitch * 2.71 * t) * 0.34 * Math.exp(-t / 0.01);
    v += (white - low) * 0.9 * Math.exp(-t / 0.0032);                       // shoe on stone
    v += Math.sin(2 * Math.PI * (165 - 320 * t) * t) * 0.55 * Math.exp(-t / 0.028);
    data[i] = v * Math.min(1, i / (rate * 0.0007));
    peak = Math.max(peak, Math.abs(data[i]));
  }
  for (let i = 0; i < length; i++) data[i] *= 0.9 / peak;
  return buffer;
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
  const birds = gainNode(0.3, world, gainNode(0.5, worldWet));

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

  const hooves = gainNode(0.68, world, gainNode(0.1, worldWet));
  const hoofPan = [panner(-0.16, hooves), panner(0.16, hooves)];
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

  audio.nodes = { master, compressor, reverb, world, worldWet, sfx, duck, music, padFilter, birds, wind, air, hooves, hoofPan, sides, engines,
    pink, noise: noiseBuffer(0.4, 'white'), thump: noiseBuffer(0.8, 'brown'), clops: CLOP_PITCH.map(clopBuffer) };
  audio.song = makeSong();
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

/* ---------- the music of a spring morning ---------- */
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
    env.gain.linearRampToValueAtTime(peak, t + 1.8 + i * 0.12);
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
    if (i % 8 && Math.random() < 0.1) continue;               // leave a little air
    const level = (i % 8 === 0 ? 0.36 : i % 2 ? 0.17 : 0.24) * rand(0.85, 1.1);
    pluck(chord.pick[PICKING[i]], t + i * (BEAT / 2) + rand(0, 0.018), level);
  }
  if (index % 2 === 1 || (index > 0 && Math.random() < 0.35)) {
    let at = t + BEAT * (Math.random() < 0.5 ? 1 : 2);
    const count = 3 + ((Math.random() * 3) | 0), from = (Math.random() * chord.flute.length) | 0;
    for (let i = 0; i < count; i++) {
      const length = i === count - 1 ? BEAT * 2 : BEAT * (Math.random() < 0.6 ? 1 : 0.5);
      flute(chord.flute[(from + i) % chord.flute.length], at, length);
      at += length;
    }
  }
}

/* ---------- birds in the trees ---------- */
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
/** A few kinds of call, each from its own direction and distance. */
function birdCall(t) {
  const near = rand(0.3, 1), out = panner(rand(-0.9, 0.9), audio.nodes.birds);
  const kind = Math.random();
  let last;
  if (kind < 0.4) {                                             // a sparrow chattering
    const count = 2 + ((Math.random() * 4) | 0), high = rand(3900, 5200);
    for (let i = 0; i < count; i++) {
      const up = Math.random() < 0.3;
      last = chirp(t + i * rand(0.095, 0.13), 0.07, up ? high * 0.66 : high, up ? high : high * 0.62, near * 0.7, out);
    }
  } else if (kind < 0.65) {                                     // a warbler's trill
    const count = 8 + ((Math.random() * 7) | 0), base = rand(3300, 4300);
    for (let i = 0; i < count; i++) {
      const f = base * (i % 2 ? 1.14 : 1) * (1 - i * 0.006);
      last = chirp(t + i * 0.056, 0.05, f, f * 0.93, near * 0.45 * Math.sin((Math.PI * (i + 1)) / (count + 1)) + 0.05, out);
    }
  } else if (kind < 0.86) {                                     // two clear notes: "fee-bee"
    const f = rand(3500, 3950);
    chirp(t, 0.34, f, f * 0.985, near * 0.55, out, 0.05);
    last = chirp(t + 0.42, 0.46, f * 0.83, f * 0.815, near * 0.5, out, 0.05);
  } else {                                                      // a dove, far off
    const f = rand(480, 540);
    chirp(t, 0.26, f, f * 1.05, near * 0.55, out, 0.07);
    chirp(t + 0.34, 0.5, f * 1.12, f * 1.03, near * 0.75, out, 0.1);
    last = chirp(t + 0.95, 0.4, f * 1.02, f * 0.97, near * 0.5, out, 0.09);
  }
  if (out !== audio.nodes.birds) {
    const done = last.onended;
    last.onended = () => { done(); setTimeout(() => out.disconnect(), 200); };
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
  if (audio.nextBird < now) audio.nextBird = now + rand(0.3, 0.9);
  while (audio.nextBird < now + 1) {
    birdCall(audio.nextBird);
    audio.nextBird += rand(1.2, 3.6);
  }
}

/* ---------- one-shots ---------- */
/** `delay` places the knock inside the current frame, so the gallop keeps perfect time. */
function hoofClop(foot, delay = 0) {
  if (!audible() || audio.muted) return;
  const t = audio.ctx.currentTime + 0.012 + delay;
  const source = audio.ctx.createBufferSource();
  source.buffer = audio.nodes.clops[foot];
  source.playbackRate.value = rand(0.95, 1.05);
  const env = gainNode(CLOP_ACCENT[foot] * rand(0.88, 1.1), audio.nodes.hoofPan[foot % 2]);
  source.connect(env);
  disposeWhenDone(source, env);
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
/** A startled whinny. */
function neigh(t) {
  const env = gainNode(0, audio.nodes.sfx);
  env.gain.setValueAtTime(0, t);
  env.gain.linearRampToValueAtTime(0.2, t + 0.07);
  env.gain.setValueAtTime(0.2, t + 0.55);
  env.gain.exponentialRampToValueAtTime(0.0006, t + 1.15);
  const low = filterNode('bandpass', 1050, 2.2, env), high = filterNode('bandpass', 2500, 3.5, env);
  const voice = oscillator('sawtooth', 620, low);
  voice.connect(high);
  voice.frequency.setValueAtTime(640, t);
  voice.frequency.linearRampToValueAtTime(1240, t + 0.14);
  voice.frequency.linearRampToValueAtTime(930, t + 0.45);
  voice.frequency.exponentialRampToValueAtTime(360, t + 1.15);
  const depth = gainNode(110, voice.frequency), flutter = oscillator('sine', 11.5, depth);
  disposeWhenDone(voice, depth, low, high, env);
  for (const node of [voice, flutter]) { node.start(t); node.stop(t + 1.2); }
}
/** The collision: the blow itself, crumpling metal, glass, a whinny and the skid. */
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
  neigh(t + 0.14);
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
