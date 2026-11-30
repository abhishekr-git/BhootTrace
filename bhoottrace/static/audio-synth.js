// BhootTrace 1.0 — procedural sound sources for the Audio_Director.
//
// Every sound in the game is computed here as plain sample arrays. Nothing is
// loaded from a file or a network service (Requirement 36.8). The functions are
// pure (seeded random numbers, no Web Audio), so Node can render and check them;
// audio-director.js copies the arrays into AudioBuffers.
//
// Each renderer takes the sample rate and returns { channels: [Float32Array, …] }
// normalised to a peak below 1.0, so every source leaves headroom before the
// bus gains and the master limiter (Requirement 37.5).
//
// Techniques, kept deliberately simple:
//   - modal synthesis: a strike excites a set of damped sine "modes"
//     (bells, telephone gongs, raindrops, wood);
//   - filtered noise with envelopes (rain, paper, pen, breath of air);
//   - stick-slip pulse trains through wood modes (creaks, floorboards);
//   - seamless loops by an equal-power crossfade of the tail into the head.

const TAU = Math.PI * 2;

/** Seeded random numbers in [0, 1) (mulberry32), so a sound renders the same every time. */
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// --- small DSP helpers --------------------------------------------------------

function blank(sampleRate, seconds, count = 1) {
  const length = Math.max(1, Math.round(sampleRate * seconds));
  return Array.from({ length: count }, () => new Float32Array(length));
}

/**
 * Add one damped sine mode starting at sample `start`: amplitude `amp`, falling
 * 60 dB over `t60` seconds. A rotating phasor keeps it cheap. Modes above
 * 0.45 × sample rate are skipped so nothing aliases.
 */
function addMode(out, start, sampleRate, freq, amp, t60, phase = 0) {
  if (freq <= 0 || freq >= sampleRate * 0.45 || amp === 0) return;
  const w = (TAU * freq) / sampleRate;
  const r = Math.exp(-6.907755 / (t60 * sampleRate));
  const c = Math.cos(w) * r;
  const s = Math.sin(w) * r;
  let re = Math.cos(phase) * amp;
  let im = Math.sin(phase) * amp;
  const end = Math.min(out.length, start + Math.ceil(t60 * sampleRate * 1.1));
  for (let n = Math.max(0, start); n < end; n += 1) {
    out[n] += im;
    const next = re * c - im * s;
    im = re * s + im * c;
    re = next;
  }
}

/** A short noise click (a contact, a drop hitting glass, a paper fibre letting go). */
function addClick(out, start, sampleRate, amp, decaySeconds, random) {
  const length = Math.ceil(decaySeconds * sampleRate * 5);
  const k = Math.exp(-1 / (decaySeconds * sampleRate));
  let env = amp;
  for (let n = Math.max(0, start); n < Math.min(out.length, start + length); n += 1) {
    out[n] += (random() * 2 - 1) * env;
    env *= k;
  }
}

/** One-pole low-pass in place. */
function lowPass(data, sampleRate, cutoff) {
  const a = 1 - Math.exp((-TAU * cutoff) / sampleRate);
  let y = 0;
  for (let n = 0; n < data.length; n += 1) {
    y += a * (data[n] - y);
    data[n] = y;
  }
  return data;
}

/** One-pole high-pass in place (the input minus its low-passed copy). */
function highPass(data, sampleRate, cutoff) {
  const a = 1 - Math.exp((-TAU * cutoff) / sampleRate);
  let y = 0;
  for (let n = 0; n < data.length; n += 1) {
    y += a * (data[n] - y);
    data[n] -= y;
  }
  return data;
}

function biquadCoefficients(type, sampleRate, freq, q) {
  const w0 = (TAU * Math.min(freq, sampleRate * 0.45)) / sampleRate;
  const cos = Math.cos(w0);
  const alpha = Math.sin(w0) / (2 * q);
  let b0;
  let b1;
  let b2;
  if (type === 'lowpass') {
    b0 = (1 - cos) / 2; b1 = 1 - cos; b2 = (1 - cos) / 2;
  } else if (type === 'highpass') {
    b0 = (1 + cos) / 2; b1 = -(1 + cos); b2 = (1 + cos) / 2;
  } else { // bandpass, 0 dB peak
    b0 = alpha; b1 = 0; b2 = -alpha;
  }
  const a0 = 1 + alpha;
  return [b0 / a0, b1 / a0, b2 / a0, (-2 * cos) / a0, (1 - alpha) / a0];
}

/**
 * RBJ biquad in place. `freq` may be a function of time in seconds for a sweep
 * (coefficients are refreshed every 32 samples).
 */
function biquad(data, sampleRate, type, freq, q) {
  const sweep = typeof freq === 'function';
  let [b0, b1, b2, a1, a2] = biquadCoefficients(type, sampleRate, sweep ? freq(0) : freq, q);
  let x1 = 0; let x2 = 0; let y1 = 0; let y2 = 0;
  for (let n = 0; n < data.length; n += 1) {
    if (sweep && n % 32 === 0) [b0, b1, b2, a1, a2] = biquadCoefficients(type, sampleRate, freq(n / sampleRate), q);
    const x = data[n];
    const y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1; x1 = x; y2 = y1; y1 = y;
    data[n] = y;
  }
  return data;
}

function fillNoise(data, random) {
  for (let n = 0; n < data.length; n += 1) data[n] = random() * 2 - 1;
  return data;
}

/** Scale every channel together so the loudest sample is `peak`. */
function normalise(channels, peak) {
  let max = 0;
  for (const data of channels) {
    for (let n = 0; n < data.length; n += 1) {
      const v = Math.abs(data[n]);
      if (v > max) max = v;
    }
  }
  if (max > 0) {
    const k = peak / max;
    for (const data of channels) for (let n = 0; n < data.length; n += 1) data[n] *= k;
  }
  return { channels };
}

/** Short fades at both ends so a one-shot never starts or stops with a click. */
function fadeEdges(channels, sampleRate, inSeconds, outSeconds) {
  for (const data of channels) {
    const fadeIn = Math.min(data.length, Math.round(inSeconds * sampleRate));
    const fadeOut = Math.min(data.length, Math.round(outSeconds * sampleRate));
    for (let n = 0; n < fadeIn; n += 1) data[n] *= n / fadeIn;
    for (let n = 0; n < fadeOut; n += 1) data[data.length - 1 - n] *= n / fadeOut;
  }
  return channels;
}

/**
 * Make a seamless loop: the last `fadeSeconds` are crossfaded (equal power, for
 * uncorrelated noise) into the head, and the buffer is shortened by that much.
 */
function seamless(channels, sampleRate, fadeSeconds) {
  const fade = Math.round(fadeSeconds * sampleRate);
  return channels.map((data) => {
    const length = data.length - fade;
    const out = data.slice(0, length);
    for (let n = 0; n < fade; n += 1) {
      const a = (n / fade) * (Math.PI / 2);
      out[n] = data[n] * Math.sin(a) + data[length + n] * Math.cos(a);
    }
    return out;
  });
}

/** Stick-slip pulses through a set of wood modes: the body of every creak. */
function addCreak(out, sampleRate, random, { start, seconds, rateLow, rateHigh, modes, gain }) {
  const tuned = modes.map(([freq, amp, t60]) => [freq * (0.94 + 0.12 * random()), amp, t60]);
  let t = 0;
  while (t < seconds) {
    const x = t / seconds;
    const shape = Math.sin(Math.PI * x);
    const rate = rateLow + (rateHigh - rateLow) * shape ** 1.5;
    const amp = gain * shape ** 0.8 * (0.55 + 0.45 * random());
    const index = Math.floor((start + t) * sampleRate);
    for (const [freq, modeAmp, t60] of tuned) addMode(out, index, sampleRate, freq, amp * modeAmp, t60, random() * TAU);
    t += (1 / rate) * (0.8 + 0.4 * random());
  }
}

// --- rain: three layers (roof patter, window streak, low rumble) -------------

/** Many small drops: bright ticks on the glass and sill, duller and denser ones on the roof. Stereo loop. */
export function rainPatter(sampleRate, seed = 11, seconds = 6) {
  const random = rng(seed);
  const fade = 0.5;
  const [left, right] = blank(sampleRate, seconds + fade, 2);
  const layers = [
    { rate: 170, low: 1800, high: 6200, t60Low: 0.004, t60High: 0.012, gain: 1.0, click: 0.35 }, // glass and sill
    { rate: 300, low: 450, high: 1700, t60Low: 0.012, t60High: 0.035, gain: 0.4, click: 0.1 }, // roof, muffled by the ceiling
  ];
  for (const layer of layers) {
    const count = Math.round((layer.rate * left.length) / sampleRate);
    for (let i = 0; i < count; i += 1) {
      const start = Math.floor(random() * left.length);
      const amp = layer.gain * (0.04 + 0.96 * random() ** 4); // many small drops, a few big ones
      const freq = layer.low * (layer.high / layer.low) ** random();
      const t60 = layer.t60Low + (layer.t60High - layer.t60Low) * random();
      const pan = random() * (Math.PI / 2);
      const phase = random() * TAU;
      addMode(left, start, sampleRate, freq, amp * Math.cos(pan), t60, phase);
      addMode(right, start, sampleRate, freq * 1.003, amp * Math.sin(pan), t60, phase);
      addClick(pan < Math.PI / 4 ? left : right, start, sampleRate, amp * layer.click, 0.0006, random);
    }
  }
  for (const data of [left, right]) {
    highPass(data, sampleRate, 380);
    lowPass(data, sampleRate, 7500);
  }
  return normalise(seamless([left, right], sampleRate, fade), 0.9);
}

/** Water running down the window: soft band-limited noise with slow rivulet flutter. Stereo loop. */
export function rainStreak(sampleRate, seed = 13, seconds = 7) {
  const random = rng(seed);
  const fade = 0.6;
  const channels = blank(sampleRate, seconds + fade, 2);
  const flutter = lowPass(fillNoise(new Float32Array(channels[0].length), random), sampleRate, 3);
  let flutterPeak = 0;
  for (const v of flutter) flutterPeak = Math.max(flutterPeak, Math.abs(v));
  for (const data of channels) {
    fillNoise(data, random);
    biquad(data, sampleRate, 'bandpass', 1700, 0.55);
    lowPass(data, sampleRate, 5200);
    highPass(data, sampleRate, 420);
    for (let n = 0; n < data.length; n += 1) data[n] *= 0.78 + 0.22 * (flutter[n] / (flutterPeak || 1));
  }
  return normalise(seamless(channels, sampleRate, fade), 0.9);
}

/** Distant storm body: brown noise kept between about 45 and 200 Hz, never boomy. Mono loop. */
export function rainRumble(sampleRate, seed = 17, seconds = 8) {
  const random = rng(seed);
  const fade = 0.8;
  const [data] = blank(sampleRate, seconds + fade, 1);
  let y = 0;
  for (let n = 0; n < data.length; n += 1) {
    y = 0.997 * y + 0.03 * (random() * 2 - 1);
    data[n] = y;
  }
  lowPass(data, sampleRate, 200);
  biquad(data, sampleRate, 'highpass', 45, 0.7);
  return normalise(seamless([data], sampleRate, fade), 0.9);
}

// --- bells --------------------------------------------------------------------

const BELL_FREQ = 1318.5; // the reception bell's prime partial (about E6)

// Inharmonic partials of a small struck brass dome: [ratio, amplitude, T60 seconds].
const BELL_MODES = [
  [0.5, 0.16, 6.5], // hum
  [1.0, 1.0, 5.2], // prime
  [2.01, 0.42, 3.8],
  [2.76, 0.58, 3.1],
  [3.99, 0.22, 2.1],
  [5.4, 0.27, 1.5],
  [6.93, 0.12, 0.95],
  [8.93, 0.07, 0.6],
];

/**
 * Clear_Bell: a bright, sustained brass strike. Each partial has a slightly
 * detuned twin, as real bells split their modes, which gives the slow shimmer
 * of a long decay. About 5.5 s including the tail.
 */
export function clearBell(sampleRate, seed = 3) {
  const random = rng(seed);
  const [data] = blank(sampleRate, 5.5, 1);
  for (const [ratio, amp, t60] of BELL_MODES) {
    const freq = BELL_FREQ * ratio;
    const beat = 0.7 + 0.35 * ratio; // Hz between the twin modes
    addMode(data, 0, sampleRate, freq, amp, t60, random() * TAU);
    addMode(data, 0, sampleRate, freq + beat, amp * 0.55, t60 * 0.9, random() * TAU);
  }
  // The striker's metallic tick.
  const tick = new Float32Array(Math.round(sampleRate * 0.02));
  addClick(tick, 0, sampleRate, 0.35, 0.0015, random);
  highPass(tick, sampleRate, 2500);
  for (let n = 0; n < tick.length; n += 1) data[n] += tick[n];
  addMode(data, 0, sampleRate, BELL_FREQ * 11.7, 0.08, 0.05);
  fadeEdges([data], sampleRate, 0, 0.5);
  return normalise([data], 0.9);
}

/**
 * Muffled_Bell: the same bell struck with something resting on it. Short,
 * low-passed, and slightly out of tune with itself (each partial mistuned a few
 * per cent and the whole bell about 50 cents flat), with a dull contact thud.
 */
export function muffledBell(sampleRate, seed = 5) {
  const random = rng(seed);
  const [data] = blank(sampleRate, 1.0, 1);
  const base = BELL_FREQ * 0.972;
  const modes = [[1.0, 1.0, 0.42], [2.01 * 1.03, 0.33, 0.28], [2.76 * 0.968, 0.4, 0.22], [3.99 * 1.024, 0.12, 0.14], [5.4 * 0.981, 0.07, 0.09]];
  for (const [ratio, amp, t60] of modes) {
    const freq = base * ratio;
    addMode(data, 0, sampleRate, freq, amp, t60, random() * TAU);
    addMode(data, 0, sampleRate, freq + 4 + 3 * random(), amp * 0.7, t60 * 0.85, random() * TAU); // rough beating
  }
  const thud = new Float32Array(Math.round(sampleRate * 0.12));
  addClick(thud, 0, sampleRate, 0.9, 0.012, random);
  lowPass(lowPass(thud, sampleRate, 380), sampleRate, 380);
  addMode(thud, 0, sampleRate, 230, 0.35, 0.08);
  for (let n = 0; n < thud.length; n += 1) data[n] += thud[n];
  biquad(data, sampleRate, 'lowpass', 1700, 0.7);
  biquad(data, sampleRate, 'lowpass', 2200, 0.6);
  highPass(data, sampleRate, 90);
  fadeEdges([data], sampleRate, 0, 0.2);
  return normalise([data], 0.9);
}

// --- the antique telephone ----------------------------------------------------

/** Length of the rendered telephone ring, ring-out included (two bursts end at 2.3 s). */
export const TELEPHONE_RING_SECONDS = 2.75;

/**
 * Mechanical ringer: a hammer swinging about 20 times a second between two
 * small gongs, in two bursts (TELEPHONE_RING_SECONDS with the ring-out).
 */
export function telephoneRing(sampleRate, seed = 7) {
  const random = rng(seed);
  const [data] = blank(sampleRate, TELEPHONE_RING_SECONDS, 1);
  const gongs = [
    { freq: 1210, modes: [[1, 1.0, 0.7], [2.71, 0.42, 0.34], [5.2, 0.18, 0.16]] },
    { freq: 1365, modes: [[1, 1.0, 0.62], [2.68, 0.38, 0.3], [5.05, 0.16, 0.15]] },
  ];
  const bursts = [[0.0, 1.0], [1.35, 2.3]];
  const rate = 20;
  for (const [from, to] of bursts) {
    let k = 0;
    for (let t = from; t < to; t += 1 / rate) {
      const gong = gongs[k % 2];
      k += 1;
      const rise = Math.min(1, 0.45 + (t - from) / 0.08);
      const amp = 0.2 * rise * (0.8 + 0.4 * random());
      const index = Math.floor(t * sampleRate);
      for (const [ratio, modeAmp, t60] of gong.modes) {
        addMode(data, index, sampleRate, gong.freq * ratio * (1 + 0.002 * (random() - 0.5)), amp * modeAmp, t60, random() * TAU);
      }
      addClick(data, index, sampleRate, amp * 0.25, 0.0012, random); // hammer contact
    }
  }
  highPass(data, sampleRate, 300);
  lowPass(data, sampleRate, 7000);
  fadeEdges([data], sampleRate, 0.002, 0.2);
  return normalise([data], 0.9);
}

/**
 * The receiver lifting off its cradle as the Telephone_Recording starts: the
 * switch-hook click, a dull Bakelite knock and the faint touch of the ringer
 * gongs (about 0.25 s).
 */
export function receiverLift(sampleRate, seed = 73) {
  const random = rng(seed);
  const [data] = blank(sampleRate, 0.25, 1);
  const click = new Float32Array(Math.round(sampleRate * 0.01));
  addClick(click, 0, sampleRate, 0.8, 0.0007, random);
  highPass(click, sampleRate, 2000);
  for (let n = 0; n < click.length; n += 1) data[n] += click[n];
  const knock = Math.floor(0.012 * sampleRate);
  for (const [freq, amp, t60] of [[190, 0.7, 0.07], [430, 0.45, 0.05], [910, 0.2, 0.03]]) {
    addMode(data, knock, sampleRate, freq, amp, t60, random() * TAU);
  }
  for (const [freq, amp] of [[1210, 0.05], [1365, 0.04]]) addMode(data, knock, sampleRate, freq, amp, 0.25, random() * TAU);
  highPass(data, sampleRate, 90);
  fadeEdges([data], sampleRate, 0.0005, 0.05);
  return normalise([data], 0.8);
}

// --- the investigator's voice: Placeholder_Bed and runtime treatments ----------

/**
 * Placeholder_Bed (design §7.3, Requirement 36.19, 36.20): a wordless stand-in
 * for a Spoken_Line that has no recording yet, exactly `seconds` long.
 *
 * It is a filtered line hiss plus a murmur: noise through two broad, slowly
 * drifting resonances, shaped by a syllable-rate envelope that is grouped into
 * one phrase per sentence (`phrases` are the sentences' word counts, so the
 * pauses fall where the Subtitle's sentence breaks are). There is no pitched
 * (voiced) source, no formant transition and no speech synthesis, so nothing in
 * it can be heard as a word.
 */
export function placeholderBed(sampleRate, seed = 67, { seconds = 3, phrases = [1] } = {}) {
  const random = rng(seed);
  const [data] = blank(sampleRate, seconds, 1);
  const length = data.length;
  const total = length / sampleRate;

  // The murmur envelope: phrases of overlapping raised-cosine "syllables".
  const env = new Float32Array(length);
  const weights = phrases.length > 0 ? phrases.map((w) => Math.max(1, w)) : [1];
  const lead = Math.min(0.08, total * 0.05);
  const tail = Math.min(0.12, total * 0.05);
  const gap = weights.length > 1 ? Math.min(0.35, (total * 0.25) / (weights.length - 1)) : 0;
  const speaking = Math.max(0.1, total - lead - tail - gap * (weights.length - 1));
  const sum = weights.reduce((a, b) => a + b, 0);
  let phraseStart = lead;
  for (const weight of weights) {
    const span = (speaking * weight) / sum;
    let t = phraseStart;
    while (t < phraseStart + span - 0.06) {
      const syllable = Math.min(0.11 + 0.13 * random(), phraseStart + span - t);
      const amp = (0.45 + 0.55 * random()) * (1 - 0.3 * ((t - phraseStart) / span)); // falls across the phrase
      const from = Math.floor(t * sampleRate);
      const count = Math.floor(syllable * sampleRate);
      for (let n = 0; n < count && from + n < length; n += 1) env[from + n] = Math.max(env[from + n], amp * Math.sin((Math.PI * n) / count) ** 2);
      t += syllable * (0.7 + 0.3 * random());
    }
    phraseStart += span + gap;
  }
  lowPass(lowPass(env, sampleRate, 25), sampleRate, 25); // no clicks between syllables

  const low = biquad(fillNoise(new Float32Array(length), random), sampleRate, 'bandpass', (t) => 520 + 90 * Math.sin(TAU * 0.31 * t), 1.4);
  const high = biquad(fillNoise(new Float32Array(length), random), sampleRate, 'bandpass', (t) => 1450 + 220 * Math.sin(TAU * 0.23 * t + 1), 2.2);
  const hiss = fillNoise(new Float32Array(length), random);
  highPass(hiss, sampleRate, 900);
  lowPass(hiss, sampleRate, 5000);
  for (let n = 0; n < length; n += 1) data[n] = (low[n] * 0.8 + high[n] * 0.45) * env[n] * 2.2 + hiss[n] * 0.12;
  lowPass(data, sampleRate, 3800);
  highPass(data, sampleRate, 140);
  fadeEdges([data], sampleRate, 0.03, 0.05);
  return normalise([data], 0.7);
}

/**
 * Impulse response of a faint glassy room for the Lens_Engravings voice (D-06,
 * D-07): a short, bright decay with a few ringing glass modes, like a voice
 * heard through the lens (stereo, about 1.4 s).
 */
export function glassRoomImpulse(sampleRate, seed = 79, seconds = 1.4) {
  const random = rng(seed);
  const channels = blank(sampleRate, seconds, 2);
  channels.forEach((data, ear) => {
    for (let n = 0; n < data.length; n += 1) {
      const t = n / sampleRate;
      data[n] = (random() * 2 - 1) * Math.exp((-6.9 * t) / 0.9) * 0.35;
    }
    highPass(data, sampleRate, 600);
    for (const [freq, amp, t60] of [[1567.98, 0.18, 1.1], [2349.3, 0.22, 0.95], [3530, 0.14, 0.7], [5640, 0.07, 0.4]]) {
      addMode(data, Math.floor(0.004 * sampleRate), sampleRate, freq * (ear === 1 ? 1.002 : 1), amp, t60, random() * TAU);
    }
    data[0] += 0.6; // the direct sound, so the convolver keeps the voice's onset
  });
  fadeEdges(channels, sampleRate, 0, 0.1);
  return normalise(channels, 0.8);
}

/**
 * The bell's recording mechanism turning under D-11 and D-12: very soft surface
 * crackle and a slow, gentle tick (a seamless mono loop, about 4 s).
 */
export function mechanismCrackle(sampleRate, seed = 83, seconds = 4) {
  const random = rng(seed);
  const fade = 0.3;
  const [data] = blank(sampleRate, seconds + fade, 1);
  const count = Math.round(22 * (seconds + fade));
  for (let i = 0; i < count; i += 1) {
    addClick(data, Math.floor(random() * data.length), sampleRate, 0.05 + 0.25 * random() ** 3, 0.0004, random);
  }
  for (let t = 0.2; t < seconds + fade; t += 0.77) { // the mechanism's slow tick
    addMode(data, Math.floor(t * sampleRate), sampleRate, 2900 + 200 * random(), 0.12, 0.02, random() * TAU);
    addMode(data, Math.floor(t * sampleRate), sampleRate, 640, 0.15, 0.04, random() * TAU);
  }
  highPass(data, sampleRate, 400);
  lowPass(data, sampleRate, 6000);
  return normalise(seamless([data], sampleRate, fade), 0.6);
}

// --- wood ---------------------------------------------------------------------

const WOOD_MODES = [[190, 0.5, 0.09], [430, 1.0, 0.07], [820, 0.75, 0.05], [1390, 0.4, 0.035], [2250, 0.18, 0.02]];

/** One slow creak of the old desk or floor, about 1.1 s. */
export function woodCreak(sampleRate, seed = 19, seconds = 1.1) {
  const random = rng(seed);
  const [data] = blank(sampleRate, seconds + 0.15, 1);
  addCreak(data, sampleRate, random, { start: 0.02, seconds, rateLow: 20, rateHigh: 68, modes: WOOD_MODES, gain: 0.3 });
  highPass(data, sampleRate, 120);
  fadeEdges([data], sampleRate, 0.01, 0.12);
  return normalise([data], 0.9);
}

/**
 * One footstep on old floorboards: a soft low heel thump, a lighter toe, and
 * (usually) a short board creak. The thump stays above 45 Hz and is low-passed
 * so it reads as weight, not as a boom.
 */
export function footstep(sampleRate, seed = 23) {
  const random = rng(seed);
  const [data] = blank(sampleRate, 0.6, 1);
  const thump = (start, f0, f1, amp, tau) => {
    let phase = 0;
    const from = Math.floor(start * sampleRate);
    for (let n = 0; n < Math.round(tau * 6 * sampleRate); n += 1) {
      const t = n / sampleRate;
      const freq = f1 + (f0 - f1) * Math.exp(-t / 0.03);
      phase += (TAU * freq) / sampleRate;
      const env = Math.min(1, t / 0.003) * Math.exp(-t / tau);
      if (from + n < data.length) data[from + n] += Math.sin(phase) * amp * env;
    }
    const noise = new Float32Array(Math.round(tau * 4 * sampleRate));
    addClick(noise, 0, sampleRate, amp * 0.6, tau * 0.5, random);
    lowPass(lowPass(noise, sampleRate, 320), sampleRate, 320);
    for (let n = 0; n < noise.length && from + n < data.length; n += 1) data[from + n] += noise[n];
  };
  thump(0, 105 + 15 * random(), 58, 0.9, 0.035); // heel
  const toe = 0.075 + 0.03 * random();
  thump(toe, 140, 80, 0.32, 0.02); // toe
  if (random() < 0.8) {
    addCreak(data, sampleRate, random, {
      start: 0.05 + 0.03 * random(), seconds: 0.16 + 0.14 * random(), rateLow: 35, rateHigh: 62,
      modes: [[310, 1.0, 0.05], [720, 0.7, 0.04], [1180, 0.35, 0.03]], gain: 0.07,
    });
  }
  lowPass(data, sampleRate, 2400);
  biquad(data, sampleRate, 'highpass', 42, 0.7);
  fadeEdges([data], sampleRate, 0.001, 0.08);
  return normalise([data], 0.9);
}

// --- paper and ink --------------------------------------------------------------

/** A fountain pen signing a name: short scratchy strokes with grainy paper texture, about 1.2 s. */
export function penScratch(sampleRate, seed = 29, seconds = 1.2) {
  const random = rng(seed);
  const [data] = blank(sampleRate, seconds, 1);
  const grain = Math.round(sampleRate * 0.0015);
  let t = 0.02;
  while (t < seconds - 0.08) {
    const length = 0.05 + 0.13 * random();
    const from = Math.floor(t * sampleRate);
    const count = Math.floor(length * sampleRate);
    let g = 1;
    for (let n = 0; n < count && from + n < data.length; n += 1) {
      if (n % grain === 0) g = 0.3 + 0.7 * random();
      const env = Math.sin((Math.PI * n) / count) ** 0.7;
      data[from + n] += (random() * 2 - 1) * env * g * 0.6;
    }
    addClick(data, from, sampleRate, 0.15, 0.0008, random); // the nib touching down
    t += length + 0.015 + 0.05 * random();
  }
  biquad(data, sampleRate, 'bandpass', 3800, 0.9);
  highPass(data, sampleRate, 1200);
  fadeEdges([data], sampleRate, 0.005, 0.03);
  return normalise([data], 0.8);
}

/** The registration slip sliding across the wooden desk, ending in a soft pat (about 0.45 s). */
export function slipSlide(sampleRate, seed = 31, seconds = 0.45) {
  const random = rng(seed);
  const [data] = blank(sampleRate, seconds, 1);
  const friction = lowPass(fillNoise(new Float32Array(data.length), random), sampleRate, 30);
  for (let n = 0; n < data.length; n += 1) {
    const t = n / sampleRate;
    const env = Math.min(1, t / 0.06) * Math.min(1, Math.max(0, (seconds - 0.05 - t) / 0.15));
    data[n] = (random() * 2 - 1) * env * (0.8 + 2.5 * friction[n]);
  }
  biquad(data, sampleRate, 'bandpass', 1600, 0.6);
  lowPass(data, sampleRate, 6000);
  const pat = new Float32Array(Math.round(sampleRate * 0.05));
  addClick(pat, 0, sampleRate, 0.5, 0.006, random);
  lowPass(pat, sampleRate, 500);
  const at = Math.floor((seconds - 0.07) * sampleRate);
  for (let n = 0; n < pat.length && at + n < data.length; n += 1) data[at + n] += pat[n];
  highPass(data, sampleRate, 150);
  fadeEdges([data], sampleRate, 0.003, 0.02);
  return normalise([data], 0.8);
}

/** A slip picked up or set aside for a choice: a quick crisp paper lift (about 0.32 s). */
export function slipChoice(sampleRate, seed = 37, seconds = 0.32) {
  const random = rng(seed);
  const [data] = blank(sampleRate, seconds, 1);
  for (let n = 0; n < data.length; n += 1) {
    const t = n / sampleRate;
    data[n] = (random() * 2 - 1) * Math.min(1, t / 0.012) * Math.exp(-t / 0.07);
  }
  for (let i = 0; i < 5; i += 1) addClick(data, Math.floor((0.01 + 0.11 * random()) * sampleRate), sampleRate, 0.4, 0.0005, random);
  biquad(data, sampleRate, 'bandpass', 2800, 0.8);
  highPass(data, sampleRate, 400);
  fadeEdges([data], sampleRate, 0.002, 0.03);
  return normalise([data], 0.8);
}

/** The carbon sheet peeling away from the slip: fine crackle plus the air of the lift (about 1 s). */
export function carbonLift(sampleRate, seed = 41, seconds = 1.0) {
  const random = rng(seed);
  const [crackle] = blank(sampleRate, seconds, 1);
  let t = 0.01;
  while (t < seconds - 0.1) {
    const x = Math.min(1, t / 0.7);
    const rate = 15 + 150 * Math.sin(Math.PI * x) ** 2;
    addClick(crackle, Math.floor(t * sampleRate), sampleRate, 0.15 + 0.85 * random() ** 2, 0.0006, random);
    t += (1 / rate) * (0.5 + random());
  }
  highPass(crackle, sampleRate, 1500);
  const [air] = blank(sampleRate, seconds, 1);
  fillNoise(air, random);
  lowPass(lowPass(air, sampleRate, 1200), sampleRate, 1200);
  for (let n = 0; n < air.length; n += 1) air[n] *= 2.2 * Math.sin((Math.PI * n) / air.length) ** 2;
  for (let n = 0; n < crackle.length; n += 1) crackle[n] = crackle[n] * 0.6 + air[n];
  fadeEdges([crackle], sampleRate, 0.005, 0.05);
  return normalise([crackle], 0.8);
}

// --- the Bhoot_Vision lens ------------------------------------------------------

/**
 * Lens activation: breath-like noise through a resonant band that sweeps up
 * from about 300 Hz to 2.9 kHz, ending in a small glass ring (about 1.5 s).
 */
export function lensSweep(sampleRate, seed = 43, seconds = 1.5) {
  const random = rng(seed);
  const [data] = blank(sampleRate, seconds, 1);
  fillNoise(data, random);
  biquad(data, sampleRate, 'bandpass', (t) => 300 * (2900 / 300) ** Math.min(1, t / 1.0), 9);
  for (let n = 0; n < data.length; n += 1) {
    const t = n / sampleRate;
    data[n] *= Math.min(1, t / 0.15) * (t < 1.0 ? 1 : Math.exp(-(t - 1.0) / 0.12)) * 4;
  }
  const ring = Math.floor(0.95 * sampleRate);
  for (const [freq, amp, t60] of [[2349, 0.5, 1.1], [3530, 0.3, 0.7], [5640, 0.14, 0.35]]) addMode(data, ring, sampleRate, freq, amp, t60);
  fadeEdges([data], sampleRate, 0.01, 0.1);
  return normalise([data], 0.85);
}

/**
 * The Bhoot_Vision transition motif: three soft glass-harmonica notes (D5, F5,
 * C#5) with slow attacks and gentle vibrato, slightly detuned between the ears.
 * Pure, breathy tones with no hard edges, so it does not read as an electronic beep.
 */
export function lensMotif(sampleRate, seed = 47, seconds = 2.6) {
  const random = rng(seed);
  const channels = blank(sampleRate, seconds, 2);
  const notes = [[587.33, 0.0, 0.8], [698.46, 0.3, 0.75], [554.37, 0.66, 1.0]];
  const partials = [[1, 1.0, 1.9], [2, 0.16, 1.0], [3, 0.05, 0.6]];
  channels.forEach((data, ear) => {
    for (const [freq, start, gain] of notes) {
      const from = Math.floor(start * sampleRate);
      const vibratoPhase = random() * TAU;
      for (const [mult, amp, t60] of partials) {
        const f = freq * mult + (ear === 1 ? 1.3 : 0);
        if (f >= sampleRate * 0.45) continue;
        let phase = random() * TAU;
        for (let n = 0; from + n < data.length; n += 1) {
          const t = n / sampleRate;
          const env = (1 - Math.exp(-t / 0.05)) * Math.exp((-6.9 * t) / t60);
          if (env < 1e-4 && t > 0.2) break;
          phase += (TAU * f * (1 + 0.003 * Math.sin(TAU * 5 * t + vibratoPhase))) / sampleRate;
          data[from + n] += Math.sin(phase) * amp * gain * env;
        }
      }
    }
  });
  fadeEdges(channels, sampleRate, 0.002, 0.3);
  return normalise(channels, 0.8);
}

// --- dawn -----------------------------------------------------------------------

/** The calm morning bed: a soft, warm wash of air (no rain). Stereo loop. */
export function morningAir(sampleRate, seed = 53, seconds = 9) {
  const random = rng(seed);
  const fade = 0.8;
  const channels = blank(sampleRate, seconds + fade, 2);
  for (const data of channels) {
    fillNoise(data, random);
    lowPass(lowPass(data, sampleRate, 800), sampleRate, 1400);
    highPass(data, sampleRate, 150);
  }
  return normalise(seamless(channels, sampleRate, fade), 0.9);
}

/** Soft birdsong outside the window: three distant birds, short phrases of chirps. Stereo loop. */
export function birdsong(sampleRate, seed = 59, seconds = 16) {
  const random = rng(seed);
  const fade = 0.5;
  const channels = blank(sampleRate, seconds + fade, 2);
  const voices = [
    { pan: 0.25, level: 0.6, base: 3400, cutoff: 6000 },
    { pan: 0.8, level: 0.45, base: 4200, cutoff: 5000 },
    { pan: 0.55, level: 0.3, base: 2700, cutoff: 3500 },
  ];
  for (const voice of voices) {
    const [mono] = blank(sampleRate, seconds + fade, 1);
    let t = random() * 2;
    while (t < seconds - 1) {
      const count = 2 + Math.floor(random() * 5);
      const rising = random() < 0.5;
      for (let k = 0; k < count; k += 1) {
        const length = 0.05 + 0.09 * random();
        const f0 = voice.base * (0.9 + 0.2 * random());
        const sweep = 600 + 900 * random();
        const from = Math.floor(t * sampleRate);
        const total = Math.floor(length * sampleRate);
        let phase = 0;
        for (let n = 0; n < total && from + n < mono.length; n += 1) {
          const u = n / total;
          const freq = rising ? f0 + sweep * Math.sin(Math.PI * u) : f0 + sweep * (1 - u);
          phase += (TAU * freq) / sampleRate;
          const env = Math.sin(Math.PI * u) ** 2;
          const second = 2 * freq < sampleRate * 0.45 ? 0.08 * Math.sin(2 * phase) : 0;
          mono[from + n] += (Math.sin(phase) + second) * env * voice.level;
        }
        t += length + 0.04 + 0.08 * random();
      }
      t += 2.5 + 3.5 * random();
    }
    lowPass(mono, sampleRate, voice.cutoff);
    const left = Math.cos(voice.pan * (Math.PI / 2));
    const right = Math.sin(voice.pan * (Math.PI / 2));
    for (let n = 0; n < mono.length; n += 1) {
      channels[0][n] += mono[n] * left;
      channels[1][n] += mono[n] * right;
    }
  }
  return normalise(seamless(channels, sampleRate, fade), 0.8);
}

// --- the real connection, not the story ----------------------------------------

/**
 * Connection_Status: the low, steady purr of the desk lamp burning low, with a
 * faint hiss and a slow flicker. A continuous presence, so it can never be
 * mistaken for the Intentional_Silence (a drop) or the silent bell
 * (Requirement 62.10). Every partial completes whole cycles in the 4 s loop.
 */
export function connectionHum(sampleRate, seed = 61, seconds = 4) {
  const random = rng(seed);
  const [data] = blank(sampleRate, seconds, 1);
  const partials = [[110, 0.3], [220, 1.0], [330, 0.4], [440, 0.16], [550, 0.07]];
  for (let n = 0; n < data.length; n += 1) {
    const t = n / sampleRate;
    const flicker = 0.82 + 0.11 * Math.sin(TAU * 0.5 * t) + 0.07 * Math.sin(TAU * 1.25 * t + 1);
    let v = 0;
    for (const [freq, amp] of partials) v += Math.sin(TAU * freq * t) * amp;
    data[n] = v * flicker;
  }
  const [hiss] = seamless(blank(sampleRate, seconds + 0.5, 1).map((ch) => {
    fillNoise(ch, random);
    return biquad(ch, sampleRate, 'bandpass', 1400, 0.8);
  }), sampleRate, 0.5);
  for (let n = 0; n < data.length; n += 1) data[n] += (hiss[n] || 0) * 0.35;
  return normalise([data], 0.9);
}

// --- atmosphere and evidence feedback (task 13.2) ----------------------------------
/**
 * Distant thunder: a soft low roll, never a crack. A slow-attack rumble of low-passed
 * noise with a few later swells, a faint mid layer, and a long decay (about 8 s).
 */
export function thunderRoll(sampleRate, seed = 31, seconds = 8) {
  const random = rng(seed);
  const [low, mid] = blank(sampleRate, seconds, 2);
  const swells = [{ t: 0.05, amp: 1, attack: 0.55, tau: 1.9 }];
  for (let i = 0; i < 3 + Math.floor(random() * 2); i += 1) {
    swells.push({ t: 0.9 + random() * 3.2, amp: 0.3 + 0.45 * random(), attack: 0.3 + 0.35 * random(), tau: 1.2 + random() });
  }
  const envelope = (t) => {
    let e = 0;
    for (const s of swells) {
      if (t < s.t) continue;
      const age = t - s.t;
      e += s.amp * Math.min(1, age / s.attack) ** 2 * Math.exp(-age / s.tau);
    }
    return e;
  };
  fillNoise(low, random);
  fillNoise(mid, random);
  lowPass(lowPass(low, sampleRate, 170), sampleRate, 170);
  biquad(low, sampleRate, 'highpass', 38, 0.7);
  lowPass(lowPass(mid, sampleRate, 520), sampleRate, 520);
  for (let n = 0; n < low.length; n += 1) {
    const t = n / sampleRate;
    low[n] = (low[n] * 6 + mid[n] * 0.9 * Math.exp(-t / 1.2)) * envelope(t);
  }
  fadeEdges([low], sampleRate, 0.3, 1.5);
  return normalise([low], 0.9);
}
/** Wind through the eaves: band-limited noise with slow baked gust swells (loop, about 12 s). */
export function windBed(sampleRate, seed = 37, seconds = 12) {
  const random = rng(seed);
  const fade = 1;
  const [data, whistle] = blank(sampleRate, seconds + fade, 2);
  fillNoise(data, random);
  fillNoise(whistle, random);
  lowPass(lowPass(data, sampleRate, 700), sampleRate, 700);
  highPass(data, sampleRate, 120);
  biquad(whistle, sampleRate, 'bandpass', 430, 3);
  const phase = [random() * TAU, random() * TAU, random() * TAU];
  for (let n = 0; n < data.length; n += 1) {
    const t = n / sampleRate;
    const gust = 0.55 + 0.25 * Math.sin(TAU * 0.11 * t + phase[0]) + 0.2 * Math.sin(TAU * 0.23 * t + phase[1]);
    data[n] = (data[n] + whistle[n] * 2.5 * Math.max(0, Math.sin(TAU * 0.07 * t + phase[2]))) * gust;
  }
  return normalise(seamless([data], sampleRate, fade), 0.9);
}
/** "Evidence found": a soft glass-and-brass tick, a fifth apart, short and pleasant (about 1.1 s). */
export function evidenceChime(sampleRate, seed = 71, seconds = 1.1) {
  const random = rng(seed);
  const [data] = blank(sampleRate, seconds, 1);
  const partials = [[1760, 1.0, 0.55], [2640, 0.55, 0.4], [3523, 0.28, 0.3], [5287, 0.12, 0.18], [880, 0.2, 0.7]];
  for (const [freq, amp, t60] of partials) addMode(data, 0, sampleRate, freq, amp, t60, random() * 0.5);
  addClick(data, 0, sampleRate, 0.25, 0.0008, random);
  lowPass(data, sampleRate, 9000);
  fadeEdges([data], sampleRate, 0.002, 0.1);
  return normalise([data], 0.8);
}
/** A soft dull knock on wood: the object says no (about 0.4 s). Low, short, not startling. */
export function dullKnock(sampleRate, seed = 75, seconds = 0.4) {
  const random = rng(seed);
  const [data] = blank(sampleRate, seconds, 1);
  let phase = 0;
  for (let n = 0; n < data.length; n += 1) {
    const t = n / sampleRate;
    phase += (TAU * (70 + 40 * Math.exp(-t / 0.025))) / sampleRate;
    data[n] = Math.sin(phase) * Math.min(1, t / 0.002) * Math.exp(-t / 0.06);
  }
  addMode(data, 0, sampleRate, 240, 0.35, 0.12, 0);
  addClick(data, 0, sampleRate, 0.3, 0.004, random);
  lowPass(lowPass(data, sampleRate, 900), sampleRate, 900);
  fadeEdges([data], sampleRate, 0.001, 0.06);
  return normalise([data], 0.8);
}
/**
 * A very low tension drone: a close beating pair near 55 Hz with two upper partials and a
 * dissonant minor second, built from whole cycles so the 10 s loop is seamless.
 */
export function tensionDrone(sampleRate, seed = 41, seconds = 10) {
  const [data] = blank(sampleRate, seconds, 1);
  const tones = [[55, 1], [55.7, 0.8], [110.3, 0.45], [165.5, 0.2], [116.5, 0.12]];
  for (let n = 0; n < data.length; n += 1) {
    const t = n / sampleRate;
    let v = 0;
    for (const [freq, amp] of tones) v += amp * Math.sin(TAU * freq * t + seed);
    data[n] = v * (0.8 + 0.2 * Math.sin(TAU * 0.2 * t));
  }
  return normalise([data], 0.9);
}
/**
 * The player looks at the apparition: a low cold swell (a close pair near 100 Hz that rises
 * and falls smoothly, no attack) with a soft glass chime arriving at its peak (about 1.9 s).
 */
export function apparitionSwell(sampleRate, seed = 81, seconds = 1.9) {
  const random = rng(seed);
  const [data] = blank(sampleRate, seconds, 1);
  const tones = [[98, 1], [103.8, 0.8], [196.5, 0.3]];
  for (let n = 0; n < data.length; n += 1) {
    const t = n / sampleRate;
    const env = Math.sin(Math.PI * Math.min(1, t / seconds)) ** 2; // slow in, slow out
    let v = 0;
    for (const [freq, amp] of tones) v += amp * Math.sin(TAU * freq * t);
    data[n] = v * env * 0.5;
  }
  const chime = blank(sampleRate, seconds, 1)[0];
  for (const [freq, amp, t60] of [[1320, 0.6, 0.7], [1980, 0.3, 0.5], [660, 0.2, 0.8]]) {
    addMode(chime, 0, sampleRate, freq, amp, t60, random() * 0.5);
  }
  lowPass(chime, sampleRate, 6000);
  const lag = Math.round(0.55 * sampleRate);
  for (let n = 0; n + lag < data.length; n += 1) data[n + lag] += chime[n] * 0.35;
  fadeEdges([data], sampleRate, 0.05, 0.25);
  return normalise([data], 0.7);
}

/**
 * A warm resolving tone, consonant (root, fifth, octave and a major third) with brass-like
 * harmonics and a soft glass shimmer: relief and curiosity, quiet (about 2.4 s).
 */
export function warmResolve(sampleRate, seed = 83, seconds = 2.4) {
  const random = rng(seed);
  const [data] = blank(sampleRate, seconds, 1);
  const voices = [[220, 1], [330, 0.6], [440, 0.5], [554.4, 0.3]];
  const phases = voices.map(() => random() * TAU);
  for (let n = 0; n < data.length; n += 1) {
    const t = n / sampleRate;
    const env = Math.min(1, t / 0.18) * Math.exp(-t / 0.9); // soft swell-in, long decay
    let v = 0;
    voices.forEach(([freq, amp], i) => {
      for (let h = 1; h <= 4; h += 1) v += (amp / h ** 1.6) * Math.sin(TAU * freq * h * t + phases[i] * h);
    });
    data[n] = v * env;
  }
  lowPass(data, sampleRate, 3200);
  fadeEdges([data], sampleRate, 0.01, 0.3);
  return normalise([data], 0.7);
}

/**
 * One stitch of thread pulled through paper: a low soft thud and a very short thread hiss,
 * then nothing for the rest of the clip, so the gap itself is heard (about 1 s). No bell.
 */
export function stitchLow(sampleRate, seed = 85, seconds = 1.0) {
  const random = rng(seed);
  const [data] = blank(sampleRate, seconds, 1);
  let phase = 0;
  for (let n = 0; n < data.length; n += 1) {
    const t = n / sampleRate;
    phase += (TAU * (62 + 30 * Math.exp(-t / 0.04))) / sampleRate;
    data[n] = Math.sin(phase) * Math.min(1, t / 0.004) * Math.exp(-t / 0.11);
  }
  const thread = blank(sampleRate, seconds, 1)[0];
  addClick(thread, Math.round(0.07 * sampleRate), sampleRate, 0.5, 0.012, random);
  highPass(thread, sampleRate, 2500);
  lowPass(thread, sampleRate, 7000);
  for (let n = 0; n < data.length; n += 1) data[n] += thread[n] * 0.35;
  lowPass(data, sampleRate, 1800);
  fadeEdges([data], sampleRate, 0.002, 0.05);
  return normalise([data], 0.8);
}
/** The empty hook: one faint metallic tick, as if something small shifted on it (about 0.2 s). */
export function hookTick(sampleRate, seed = 87, seconds = 0.2) {
  const random = rng(seed);
  const [data] = blank(sampleRate, seconds, 1);
  for (const [freq, amp, t60] of [[3150, 1.0, 0.045], [5230, 0.5, 0.03], [7400, 0.2, 0.02]]) {
    addMode(data, 0, sampleRate, freq, amp, t60, random() * TAU);
  }
  addClick(data, 0, sampleRate, 0.3, 0.0006, random);
  highPass(data, sampleRate, 1800);
  fadeEdges([data], sampleRate, 0.0005, 0.03);
  return normalise([data], 0.7);
}

/** The Missing_Key landing on the desk: a short bright clink over a dull wood tap (about 0.7 s). */
export function keyClink(sampleRate, seed = 89, seconds = 0.7) {
  const random = rng(seed);
  const [data] = blank(sampleRate, seconds, 1);
  for (const [freq, amp, t60] of [[2300, 1.0, 0.2], [3900, 0.55, 0.14], [6100, 0.25, 0.08], [1450, 0.35, 0.25]]) {
    addMode(data, 0, sampleRate, freq, amp, t60, random() * TAU);
    addMode(data, Math.round(0.07 * sampleRate), sampleRate, freq * 1.012, amp * 0.35, t60 * 0.8, random() * TAU); // the second bounce
  }
  addMode(data, 0, sampleRate, 190, 0.6, 0.05, 0); // the wood under it
  addClick(data, 0, sampleRate, 0.3, 0.001, random);
  highPass(data, sampleRate, 140);
  fadeEdges([data], sampleRate, 0.0005, 0.12);
  return normalise([data], 0.8);
}

/** Every renderer by name, for the engine's buffer cache and the tests. */
export const RENDERERS = Object.freeze({
  apparitionSwell, warmResolve, stitchLow, hookTick, keyClink,
  rainPatter, rainStreak, rainRumble, clearBell, muffledBell, telephoneRing, receiverLift, woodCreak, footstep,
  penScratch, slipSlide, slipChoice, carbonLift, lensSweep, lensMotif, morningAir, birdsong, connectionHum,
  placeholderBed, glassRoomImpulse, mechanismCrackle, thunderRoll, windBed, evidenceChime, dullKnock, tensionDrone,
});
 