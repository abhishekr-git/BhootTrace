// Player-paced audio: the waiting telephone, the apparition and root-cause cues, and the
// Bhoot_Vision inspection sounds. Planner tests are pure; the engine runs against a minimal
// fake AudioContext and fake timers (no real waiting, nothing is actually heard).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  APPARITION_POSITION, BELL_CUES, INSPECT_POSITIONS, WAITING_PHONE, createAudioDirector, droneTarget,
  initialPlanContext, planCues, planReRing,
} from '../static/audio-director.js';
import { RENDERERS } from '../static/audio-synth.js';
import { CUE_SHEET, T14_LABELS } from '../static/story-data.js';

// --- fakes ----------------------------------------------------------------------

class FakeParam {
  constructor(value) { this.value = value; this.events = []; }
  setValueAtTime(value, time) { this.events.push({ type: 'set', value, time }); this.value = value; }
  linearRampToValueAtTime(value, time) { this.events.push({ type: 'linear', value, time }); this.value = value; }
  cancelScheduledValues(time) { this.events.push({ type: 'cancel', time }); }
}

function fakeContextClass() {
  return class FakeAudioContext {
    constructor() {
      this.sampleRate = 48000; this.currentTime = 0; this.state = 'running'; this.nodes = [];
      this.destination = this.node('destination'); this.listener = {};
    }
    node(kind, params = {}) {
      const node = { kind, outputs: [], connect(target) { this.outputs.push(target); return target; }, disconnect() { this.outputs = []; } };
      for (const [name, value] of Object.entries(params)) node[name] = new FakeParam(value);
      this.nodes.push(node);
      return node;
    }
    createGain() { return this.node('gain', { gain: 1 }); }
    createBufferSource() {
      const node = this.node('source', { playbackRate: 1 });
      Object.assign(node, { loop: false, starts: [], stopAt: null, start(time = 0) { this.starts.push(time); }, stop(time = 0) { this.stopAt = time; } });
      return node;
    }
    createOscillator() { return Object.assign(this.node('oscillator', { frequency: 440 }), { start() {}, stop() {} }); }
    createDynamicsCompressor() { return this.node('compressor', { threshold: -24, knee: 30, ratio: 12, attack: 0.003, release: 0.25 }); }
    createAnalyser() { return Object.assign(this.node('analyser'), { fftSize: 2048, getFloatTimeDomainData(data) { data.fill(0); } }); }
    createPanner() { return Object.assign(this.node('panner', { positionX: 0, positionY: 0, positionZ: 0 }), { panningModel: 'equalpower' }); }
    createBiquadFilter() { return Object.assign(this.node('biquad', { frequency: 350, Q: 1, gain: 0 }), { type: 'lowpass' }); }
    createBuffer(count, length, sampleRate) {
      const channels = Array.from({ length: count }, () => new Float32Array(length));
      return { numberOfChannels: count, length, sampleRate, duration: length / sampleRate, getChannelData: (i) => channels[i] };
    }
    resume() { return Promise.resolve(); }
    suspend() { return Promise.resolve(); }
    close() { return Promise.resolve(); }
  };
}

function fakeTimers() {
  const items = [];
  return {
    items,
    setTimeout(fn, ms) { const item = { fn, ms, done: false, unref() {} }; items.push(item); return item; },
    clearTimeout(item) { if (item) item.done = true; },
    pendingRings: () => items.filter((t) => !t.done && t.ms === WAITING_PHONE.intervalMs),
    fireRing() {
      const [item] = this.pendingRings();
      assert.ok(item, 'a pending re-ring timer');
      item.done = true;
      item.fn();
    },
  };
}

function engine(settings = {}) {
  const Base = fakeContextClass();
  const contexts = [];
  const Context = class extends Base { constructor() { super(); contexts.push(this); } };
  const timers = fakeTimers();
  const listeners = new Map();
  const events = { addEventListener: (name, fn) => listeners.set(name, fn), removeEventListener: (name) => listeners.delete(name) };
  const audio = createAudioDirector({
    AudioContext: Context, settings: { prerender: false, ...settings }, timers, events, emit: () => {},
  });
  return { audio, timers, listeners, contexts };
}

const state = (name, extra = {}) => ({ type: 'state', state: name, camera: 'DESK', lighting: 'A', ...extra });
const ev = (name, extra = {}) => ({ type: 'story-event', name, ...extra });
const ring = { type: 'presentation', phase: 'start', name: 'camera-to-desk', state: 'ARRIVAL' };
const label = (i, at = 'REALITY_REVEAL') => ({ type: 'presentation', phase: 'start', name: 't14-label', state: at,
  detail: { label: T14_LABELS[i], eventId: `E${i}`, position: i + 1, total: 6 } });
const run = (messages, context = initialPlanContext()) => {
  const out = { cues: [], blocked: [], context };
  for (const message of messages) {
    const step = planCues(message, out.context);
    out.cues.push(...step.cues);
    out.blocked.push(...step.blocked);
    out.context = step.context;
  }
  return out;
};
const night = () => run([state('ARRIVAL')]).context;
const paced = (id) => (cue) => cue.id === id && cue.op === 'play';
const sheetIds = new Set(CUE_SHEET.map((row) => row.id));

// --- 1. the waiting telephone --------------------------------------------------------

test('re-ring plan: 3 soft re-rings, each quieter, none after the limit, none once lifted or after ARRIVAL', () => {
  const waiting = night();
  const rings = [1, 2, 3].map((n) => planReRing(waiting, n).cues);
  for (const [i, cues] of rings.entries()) {
    assert.equal(cues.length, 1);
    const [cue] = cues;
    assert.deepEqual([cue.id, cue.variant, cue.buses, cue.duck, cue.dbOffset], ['S-RING', 're-ring', ['sfx'], null, -3 * (i + 1)]);
    assert.deepEqual(cue.position, [...CUE_SHEET.find((r) => r.id === 'S-RING').position]);
  }
  assert.equal(planReRing(waiting, 4).blocked[0].reason, 're-ring-limit');
  assert.equal(WAITING_PHONE.intervalMs, 7000);
  assert.equal(WAITING_PHONE.max, 3);
  const lifted = run([ev('RECEIVER_LIFTED')], waiting).context;
  assert.equal(planReRing(lifted, 1).blocked[0].reason, 'receiver-lifted');
  for (const other of ['WARNING', 'ERROR_RECOVERY', 'ACKNOWLEDGEMENT_LOST', 'RETRY_DECISION']) {
    const context = run([state(other)], waiting).context;
    assert.deepEqual(planReRing(context, 1).cues, [], other);
    assert.equal(planReRing(context, 1).blocked[0].reason, 'not-waiting', other);
  }
});

test('RECEIVER_LIFTED: one receiver click, the ring tail fades within 150 ms, and WARNING plans no second click', () => {
  const lifted = run([ev('RECEIVER_LIFTED', { state: 'ARRIVAL' })], night());
  const [click] = lifted.cues;
  assert.deepEqual([click.id, click.variant, click.buses, click.fadeRingMs], ['S-RING', 'receiver-lift', ['sfx'], 150]);
  assert.ok(click.fadeRingMs <= 150);
  assert.equal(lifted.context.lifted, true);
  assert.deepEqual(run([ev('RECEIVER_LIFTED')], lifted.context).cues, [], 'no second click');
  assert.equal(run([state('WARNING')], lifted.context).cues.length, 0);
  assert.equal(run([state('READY')], lifted.context).context.lifted, false, 'a new night starts fresh');
});

test('timed mode is unchanged: ARRIVAL rings once with its presentation, WARNING plans nothing', () => {
  const timed = run([state('ARRIVAL'), ring, state('WARNING')]);
  assert.deepEqual(timed.cues.filter((cue) => cue.id === 'S-RING').map((cue) => [cue.trigger, cue.variant, cue.duck.bus]),
    [['presentation:camera-to-desk', undefined, 'ambience']]);
  assert.equal(timed.context.lifted, false);
});

test('engine: re-rings every 7 s, three at most, each quieter; RECEIVER_LIFTED stops them and fades the ring', () => {
  const { audio, timers } = engine();
  audio.unlock();
  audio.handle(state('ARRIVAL'));
  audio.handle(ring);
  assert.equal(timers.pendingRings().length, 1);
  const reRings = () => audio.log.filter((entry) => entry.variant === 're-ring');
  timers.fireRing();
  timers.fireRing();
  assert.deepEqual(reRings().map((entry) => [entry.n, entry.gainDb, entry.audible]), [[1, -17, true], [2, -20, true]]);
  assert.equal(timers.pendingRings().length, 1);
  audio.handle(ev('RECEIVER_LIFTED', { state: 'ARRIVAL' }));
  assert.equal(timers.pendingRings().length, 0, 'the next re-ring is cancelled');
  const clicks = audio.log.filter((entry) => entry.variant === 'receiver-lift');
  assert.equal(clicks.length, 1);
  assert.equal(clicks[0].trigger, 'event:RECEIVER_LIFTED');
  audio.handle(state('WARNING'));
  assert.equal(audio.log.filter((entry) => entry.variant === 'receiver-lift').length, 1, 'WARNING adds no second click');
  audio.dispose();
});

test('engine: a third re-ring is the last; state change or mute stops the chain; timed WARNING still clicks once', () => {
  const full = engine();
  full.audio.unlock();
  full.audio.handle(state('ARRIVAL'));
  full.audio.handle(ring);
  for (let i = 0; i < 3; i += 1) full.timers.fireRing();
  assert.equal(full.timers.pendingRings().length, 0, 'no fourth re-ring');
  assert.equal(full.audio.log.filter((entry) => entry.variant === 're-ring').length, 3);
  full.audio.dispose();

  const moved = engine();
  moved.audio.unlock();
  moved.audio.handle(state('ARRIVAL'));
  moved.audio.handle(ring);
  moved.audio.handle(state('WARNING'));
  assert.equal(moved.timers.pendingRings().length, 0);
  assert.deepEqual(moved.audio.log.filter((entry) => entry.variant === 'receiver-lift').map((entry) => entry.trigger), ['state:WARNING']);
  moved.audio.dispose();

  const muted = engine();
  muted.audio.unlock();
  muted.audio.handle(state('ARRIVAL'));
  muted.audio.handle(ring);
  muted.audio.setMuted(true);
  assert.equal(muted.timers.pendingRings().length, 0);
  muted.audio.dispose();
});

test('engine: the ring tail is faded by RECEIVER_LIFTED (gain to 0 within 150 ms, source stopped)', () => {
  const { audio, contexts } = engine();
  audio.unlock();
  audio.handle(state('ARRIVAL'));
  audio.handle(ring);
  const [ctx] = contexts;
  ctx.currentTime = 0.5; // the 2.75 s ring is still sounding
  audio.handle(ev('RECEIVER_LIFTED', { state: 'ARRIVAL' }));
  assert.ok(audio.log.some((entry) => entry.variant === 'receiver-lift' && entry.audible));
  const faded = ctx.nodes.filter((node) => node.kind === 'gain'
    && node.gain.events.some((e) => e.type === 'linear' && e.value === 0 && Math.abs(e.time - 0.65) < 1e-9));
  assert.equal(faded.length, 1, 'one gain ramps to 0 at +150 ms');
  assert.ok(ctx.nodes.some((node) => node.kind === 'source' && node.stopAt !== null && node.stopAt <= 0.5 + 0.16 + 1e-9));
  audio.dispose();
});

// --- 2–3. the apparition and the root cause --------------------------------------------

test('APPARITION_INSPECTED: a brief cold swell and chime on sfx at the figure, once, no jumpscare cue', () => {
  const { cues, blocked } = run([ev('APPARITION_INSPECTED', { page: 1, slip: 2, receipt: 3, guest: 'x', state: 'APPARITION_MANIFESTED' })], night());
  assert.deepEqual(blocked, []);
  assert.equal(cues.length, 1);
  const [cue] = cues;
  assert.deepEqual([cue.id, cue.variant, cue.buses, cue.position], ['S-SLIP', 'swell', ['sfx'], [...APPARITION_POSITION]]);
  assert.deepEqual(cue.position, [3.0, 1.2, -0.55]);
  assert.ok(sheetIds.has(cue.id));
  assert.equal(RENDERERS.apparitionSwell(24000).channels[0].length / 24000 < 2.5, true, 'brief');
  const again = run([ev('APPARITION_INSPECTED'), ev('APPARITION_INSPECTED')], night());
  assert.equal(again.cues.length, 1, 'once per night');
});

test('ROOT_CAUSE_ACKNOWLEDGED: one warm resolving tone; the drone stays at its dip until REPAIR_DECISION', () => {
  const atRoot = run([state('ROOT_CAUSE_DISCOVERED')], night());
  assert.equal(droneTarget(atRoot.context), 0.08);
  const acknowledged = run([ev('ROOT_CAUSE_ACKNOWLEDGED', { state: 'ROOT_CAUSE_DISCOVERED' })], atRoot.context);
  const [cue] = acknowledged.cues;
  assert.deepEqual([cue.id, cue.variant, cue.buses], ['S-SLIP', 'warm', ['sfx']]);
  assert.equal(acknowledged.cues.length, 1);
  assert.equal(droneTarget(acknowledged.context), 0.08, 'no rise');
  // Even an acknowledgement carrying an earlier state must not lift the drone again.
  const stale = run([ev('ROOT_CAUSE_ACKNOWLEDGED', { state: 'REALITY_REVEAL' })], atRoot.context);
  assert.equal(droneTarget(stale.context), 0.08);
  assert.equal(droneTarget(run([state('REPAIR_DECISION')], acknowledged.context).context), 0.5, 'returns only at the repair');
  assert.equal(droneTarget(run([state('REALITY_REVEAL')], night()).context), 1, 'unchanged before the root cause');
  assert.equal(run([ev('ROOT_CAUSE_ACKNOWLEDGED'), ev('ROOT_CAUSE_ACKNOWLEDGED')], atRoot.context).cues.length, 1);
});

// --- 4. Bhoot_Vision inspections -----------------------------------------------------

test('inspection cues: rising ticks, a low stitch on CONFIRMATION LOST (no bell), a resolve on the sixth', () => {
  const { cues, blocked } = run([0, 1, 2, 3, 4, 5].map(label), night());
  assert.deepEqual(blocked, []);
  assert.deepEqual(cues.map((cue) => cue.variant), ['tick', 'tick', 'stitch', 'tick', 'tick', 'resolve']);
  assert.deepEqual(cues.map((cue) => cue.step), [0, 1, 2, 3, 4, 5]);
  const ticks = cues.filter((cue) => cue.variant === 'tick').map((cue) => cue.rate);
  assert.equal(ticks[0], 1);
  assert.deepEqual([...ticks].sort((a, b) => a - b), ticks, 'pitch rises with the step');
  assert.ok(ticks.every((rate) => rate >= 1 && rate < 1.3), 'slightly');
  for (const cue of cues) {
    assert.deepEqual([cue.id, cue.buses], ['S-SLIP', ['sfx']]);
    assert.ok(sheetIds.has(cue.id) && !BELL_CUES.includes(cue.id));
    assert.equal(cue.afterLens, true, 'waits for the lens sound');
  }
  cues.forEach((cue, i) => assert.deepEqual(cue.position, [...INSPECT_POSITIONS[i]]));
  assert.equal(T14_LABELS[2], 'CONFIRMATION LOST');
});

test('inspection: the window event and the t14-label presentation cue a step once; a known position is used', () => {
  const event = { type: 'inspect', index: 1, label: T14_LABELS[1], worldPosition: [0.4, 1.0, -0.1] };
  const both = run([event, label(1)], night());
  assert.equal(both.cues.length, 1);
  assert.deepEqual(both.cues[0].position, [0.4, 1.0, -0.1]);
  assert.equal(run([label(1), event], night()).cues.length, 1, 'either order');
  assert.equal(run([{ type: 'inspect', index: 4 }], night()).cues[0].step, 4, 'the index alone is enough');
  assert.deepEqual(run([{ type: 'inspect', index: 9 }, { type: 'inspect' }], night()).cues, [], 'unknown steps are ignored');
  const retry = run([label(0), ev('BHOOT_VISION_ACTIVATED'), label(0)], night());
  assert.equal(retry.cues.filter((cue) => cue.variant === 'tick').length, 2, 'a RETRY_READ shows the steps again');
});

// --- 6. silence, errors, levels ---------------------------------------------------------

test('nothing new plays in the Intentional_Silence states or ERROR_RECOVERY', () => {
  for (const name of ['ACKNOWLEDGEMENT_LOST', 'RETRY_DECISION', 'ERROR_RECOVERY']) {
    const context = run([state(name)], night()).context;
    const result = run([
      ev('APPARITION_INSPECTED'), ev('ROOT_CAUSE_ACKNOWLEDGED'), label(0, name), label(2, name), label(5, name), { type: 'inspect', index: 1 },
    ], context);
    assert.deepEqual(result.cues.filter((cue) => cue.id !== 'S-SILENCE'), [], name);
    assert.ok(result.blocked.length >= 5, name);
    assert.ok(result.blocked.every((item) => ['intentional-silence', 'error-recovery'].includes(item.reason)), name);
    assert.deepEqual(planReRing(context, 1).cues, [], name);
  }
});

test('every new cue is a variant of a Cue_Sheet row', () => {
  const all = run([
    state('ARRIVAL'), ring, ev('RECEIVER_LIFTED'), ev('APPARITION_INSPECTED'), ev('ROOT_CAUSE_ACKNOWLEDGED'),
    ...[0, 1, 2, 3, 4, 5].map(label),
  ]);
  assert.ok(all.cues.length >= 9);
  for (const cue of all.cues) assert.ok(sheetIds.has(cue.id), cue.id);
  assert.deepEqual(planReRing(night(), 1).cues.map((cue) => cue.id).filter((id) => !sheetIds.has(id)), []);
});

test('the new renderers are finite, quiet-peaked and non-empty', () => {
  for (const name of ['apparitionSwell', 'warmResolve', 'stitchLow']) {
    const { channels } = RENDERERS[name](24000);
    const data = channels[0];
    let peak = 0;
    for (const v of data) { assert.ok(Number.isFinite(v)); peak = Math.max(peak, Math.abs(v)); }
    assert.ok(peak > 0.3 && peak < 0.9, `${name} peak ${peak}`);
    assert.ok(data.length > 24000 * 0.5 && data.length < 24000 * 3, name);
  }
});

// --- engine smoke ----------------------------------------------------------------------

test('engine: inspections follow the player (window event), step pitch, halved when reduced, silent when muted or locked', () => {
  const { audio, listeners } = engine();
  const dispatch = (detail) => listeners.get('bhoot:inspect')({ detail });
  audio.handle(state('ARRIVAL'));
  dispatch({ index: 0, label: T14_LABELS[0] });
  assert.deepEqual(audio.log.filter((entry) => entry.id === 'S-SLIP').map((entry) => [entry.variant, entry.audible, entry.reason]), [['tick', false, 'locked']], 'locked until the gesture');
  audio.unlock();
  audio.handle(state('REALITY_REVEAL'));
  dispatch({ index: 1, label: T14_LABELS[1] });
  dispatch({ index: 2, label: T14_LABELS[2] });
  dispatch({ index: 5, label: T14_LABELS[5] });
  const heard = audio.log.filter((entry) => entry.audible && entry.id === 'S-SLIP');
  assert.deepEqual(heard.map((entry) => [entry.variant, entry.gainDb, entry.bus]),
    [['tick', -2.3, 'sfx'], ['stitch', -9.3, 'sfx'], ['resolve', -8, 'sfx']]);
  assert.ok(heard[0].rate > 1);
  assert.ok(heard.every((entry) => entry.position && entry.position.length === 3));
  audio.setReducedIntensity(true);
  audio.handle(ev('APPARITION_INSPECTED'));
  audio.handle(ev('ROOT_CAUSE_ACKNOWLEDGED'));
  const last = audio.log.slice(-2);
  assert.deepEqual(last.map((entry) => [entry.variant, entry.gainDb]), [['swell', -19], ['warm', -20]]);
  audio.setMuted(true);
  audio.handle(state('BHOOT_VISION_READY'));
  dispatch({ index: 4, label: T14_LABELS[4] });
  assert.equal(audio.log.at(-1).audible, false);
  assert.equal(audio.log.at(-1).reason, 'muted');
  audio.dispose();
  assert.equal(listeners.size, 0, 'the window listener is removed on dispose');
});

test('engine: a tick never lands on the lens sweep and motif, and nothing sounds in the silence or ERROR_RECOVERY', () => {
  const { audio, listeners } = engine();
  audio.unlock();
  audio.handle(state('ARRIVAL'));
  audio.handle(ev('BHOOT_VISION_ACTIVATED'));
  const lens = audio.log.find((entry) => entry.id === 'S-LENS');
  audio.handle(label(0));
  const tick = audio.log.find((entry) => entry.variant === 'tick');
  assert.ok(tick.startAt >= lens.startAt + 0.25 + 2.6 - 1e-6 || tick.startAt === null, `tick ${tick.startAt} lens ${lens.startAt}`);
  const before = audio.log.length;
  audio.handle(state('ERROR_RECOVERY'));
  audio.handle(ev('APPARITION_INSPECTED'));
  audio.handle(label(1, 'ERROR_RECOVERY'));
  listeners.get('bhoot:inspect')({ detail: { index: 3 } });
  assert.equal(audio.log.length, before, 'ERROR_RECOVERY plans no new sound');
  assert.ok(audio.blocked.length >= 3);
  audio.dispose();
});
