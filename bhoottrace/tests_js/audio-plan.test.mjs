// Audio_Director: the pure cue planner and an engine smoke test (task 10.4), and the
// voice path, now disabled (task 10.5 re-scoped: no spoken dialogue ships).
// Requirements 11.3, 20.3, 20.4, 36.1, 36.3, 36.4, 36.5, 36.6, 36.7, 36.9–36.15, 36.18–36.21,
// 37.3, 54.4, 54.6, 55.5, 55.6, 57.4, 62.10.
//
// The planner runs over the real Story_Director's records for branch 4A and 4B
// (fake Desk_Server from support.mjs), so the rules are checked against the
// messages the game actually emits. The engine runs against a minimal fake
// AudioContext that records nodes, parameter automation and buffers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createClock, createFakeApi, runPath } from './support.mjs';
import { T08_DELAY_MS, createStoryDirector } from '../static/story-director.js';
import { CUE_SHEET, DELIVERY, MANDATORY_SPOKEN_SECONDS, spokenSeconds } from '../static/story-data.js';
import { createDialogue } from '../static/dialogue.js';
import {
  ANCHOR_POSES, BELL_CUES, SILENCE_STATES, VOICE_ENABLED, createAudioDirector, initialPlanContext,
  planCue, planCues, speechMs,
} from '../static/audio-director.js';

const START = [{ type: 'HEALTH_OK' }, { type: 'ASSETS_READY' }, 'ENTER', 'SELECT_SLIP'];
const CHOICES = {
  '4A': [...START, 'CHOOSE_NEW_SLIP', 'ACTIVATE_LENS', 'CHOOSE_REUSE_SLIP'],
  '4B': [...START, 'CHOOSE_CARBON', 'CHOOSE_RECONSTRUCT', 'ACTIVATE_LENS', 'CHOOSE_REUSE_SLIP'],
};
const SHEET = Object.fromEntries(CUE_SHEET.map((row) => [row.id, row]));
const SPOKEN = ['D-01', 'D-02', 'D-06', 'D-07', 'D-11', 'D-12'];

async function playBranch(branch) {
  const clock = createClock();
  const fake = createFakeApi({ clock });
  const director = createStoryDirector({ api: fake.api, clock });
  await runPath(director, CHOICES[branch], { clock, stopAt: ['CASE_COMPLETE', 'ERROR_RECOVERY'] });
  assert.equal(director.state, 'CASE_COMPLETE', `${branch} reaches CASE_COMPLETE`);
  return director.records;
}

/** Run the planner over a record list, keeping the state each cue was planned in. */
function planRecords(records) {
  let context = initialPlanContext();
  const planned = [];
  const blocked = [];
  records.forEach((record, index) => {
    const result = planCues(record, context);
    context = result.context;
    for (const cue of result.cues) planned.push({ cue, index, state: context.state });
    for (const item of result.blocked) blocked.push({ ...item, index });
  });
  return { planned, blocked, context };
}

const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** Behind the camera: the point lies on the far side of the anchor's horizontal view direction. */
function behind(anchor, point) {
  const { position, target } = ANCHOR_POSES[anchor];
  const forward = [target[0] - position[0], target[2] - position[2]];
  return forward[0] * (point[0] - position[0]) + forward[1] * (point[2] - position[2]) < 0;
}

const recordIndex = (records, predicate) => records.findIndex(predicate);

test('Intentional_Silence: ambience ≥12 dB down within 0.5 s, held ≥1.5 s before T-08, one wood creak', () => {
  const { cues } = planCues({ type: 'state', state: 'ACKNOWLEDGEMENT_LOST', camera: 'BELL', lighting: 'A' }, initialPlanContext());
  assert.deepEqual(cues.map((cue) => cue.id), ['S-SILENCE']);
  const [silence] = cues;
  assert.equal(silence.duck.bus, 'ambience');
  assert.ok(silence.duck.db <= -12, `duck ${silence.duck.db} dB`);
  assert.ok(silence.duck.attackMs <= 500, `reached within ${silence.duck.attackMs} ms`);
  assert.ok(silence.duck.minHoldMs >= 1500);
  assert.ok(silence.duck.attackMs + silence.duck.minHoldMs <= T08_DELAY_MS, 'held 1.5 s before T-08 appears');
  assert.ok(silence.creak && silence.creak.position, 'one wood creak');
  assert.deepEqual(silence.buses, ['ambience', 'sfx']);
});

for (const branch of ['4A', '4B']) {
  test(`${branch}: every planned cue is a Cue_Sheet row with its bus, in the story order`, async () => {
    const records = await playBranch(branch);
    const { planned, blocked } = planRecords(records);
    assert.deepEqual(blocked, [], 'no rule had to refuse a cue on the main path');
    for (const { cue } of planned) {
      assert.ok(SHEET[cue.id], `${cue.id} is in the Cue_Sheet`);
      assert.deepEqual(cue.buses, [...SHEET[cue.id].buses], `${cue.id} bus`);
    }
    const first = (id, op = null) => planned.find(({ cue }) => cue.id === id && (op === null || cue.op === op));
    assert.equal(first('A-RAIN', 'start').state, 'ARRIVAL');
    assert.equal(first('A-RAIN', 'start').cue.trigger, 'action:T-04');
    // The ring moved to the ARRIVAL camera move (task 10.5), before D-01 is said.
    assert.equal(first('S-RING').state, 'ARRIVAL');
    assert.equal(first('S-RING').cue.trigger, 'presentation:camera-to-desk');
    assert.equal(SHEET['S-RING'].trigger.state, 'ARRIVAL');
    const d01 = recordIndex(records, (r) => r.type === 'line' && r.id === 'D-01');
    assert.ok(first('S-RING').index < d01, 'the ring is planned before D-01 is said');
    assert.equal(first('S-SILENCE').state, 'ACKNOWLEDGEMENT_LOST');
    assert.ok(first('S-SLIP') && first('S-PEN'), 'slip and pen sounds');
    assert.equal(Boolean(first('S-CARBON')), branch === '4B', 'the carbon lift sounds only in 4B');
    assert.equal(first('S-LENS').cue.trigger, 'event:BHOOT_VISION_ACTIVATED');
    assert.equal(first('S-HELD').cue.op, 'silent', 'the Held_Bell makes no sound');
    const dawn = first('A-MORN', 'start');
    assert.equal(dawn.state, 'EXORCISM');
    const rainOut = planned.find(({ cue }) => cue.id === 'A-RAIN' && cue.op === 'stop');
    assert.equal(rainOut.index, dawn.index, 'the rain fades as the morning starts');
    assert.ok(rainOut.cue.fadeMs >= 2000, `rain fade ${rainOut.cue.fadeMs} ms`);
    // line messages plan no voice: dialogue.js requests each Spoken_Line through speak() once.
    assert.deepEqual(planned.filter(({ cue }) => cue.op === 'speak'), []);
  });

  test(`${branch}: no bell, confirming sound or buzzer in ACKNOWLEDGEMENT_LOST or RETRY_DECISION`, async () => {
    const records = await playBranch(branch);
    const { planned } = planRecords(records);
    const inSilence = planned.filter(({ state }) => SILENCE_STATES.includes(state));
    assert.ok(inSilence.length > 0);
    for (const { cue } of inSilence) {
      assert.ok(!BELL_CUES.includes(cue.id), `${cue.id} in the silence`);
      if (cue.op === 'play' || cue.op === 'speak') assert.equal(cue.id, 'S-SILENCE', `${cue.id} in the silence`);
    }
    // Even a cue the host asks for directly is refused there.
    for (const state of SILENCE_STATES) {
      const context = { ...initialPlanContext(), state, duplicate: true, verified: true };
      for (const id of ['S-MUFFLED', 'S-CLEAR', 'S-SLIP', 'S-PEN']) {
        const { cues, blocked } = planCue(id, {}, context);
        assert.deepEqual(cues, [], `${id} in ${state}`);
        assert.equal(blocked[0].reason, 'intentional-silence');
      }
    }
  });

  test(`${branch}: the Muffled_Bell rings on DUPLICATE_RECORD_CONFIRMED, then 2–3 footsteps behind the camera`, async () => {
    const records = await playBranch(branch);
    const { planned } = planRecords(records);
    const bells = planned.filter(({ cue }) => cue.id === 'S-MUFFLED');
    assert.equal(bells.length, 1);
    const confirmed = recordIndex(records, (r) => r.type === 'story-event' && r.name === 'DUPLICATE_RECORD_CONFIRMED');
    assert.equal(bells[0].index, confirmed);
    assert.deepEqual(bells[0].cue.position, [...SHEET['S-MUFFLED'].position], 'at the bell');
    const steps = planned.filter(({ cue }) => cue.id === 'S-FOOT');
    assert.equal(steps.length, 1);
    assert.ok(steps[0].index > bells[0].index, 'footsteps after the bell');
    assert.equal(steps[0].state, 'DUPLICATE_CONFIRMED');
    assert.equal(steps[0].cue.after, 'S-MUFFLED');
    assert.ok(steps[0].cue.delayMs > 0, 'they start after the bell has sounded');
    const points = steps[0].cue.steps.map((step) => step.position);
    assert.ok(points.length >= 2 && points.length <= 3, `${points.length} footsteps`);
    for (let i = 1; i < points.length; i += 1) {
      assert.ok(distance(points[i - 1], points[i]) >= 1.5, `steps ${i - 1}→${i} are ${distance(points[i - 1], points[i]).toFixed(2)} m apart`);
    }
    for (const point of points) {
      for (const anchor of ['SLIP', 'GUESTBOOK']) assert.ok(behind(anchor, point), `${point} behind the ${anchor} camera`);
      assert.ok(Math.abs(point[0]) <= 3.5 && Math.abs(point[2]) <= 3.0, `${point} inside the room`);
    }
  });

  test(`${branch}: the Clear_Bell only in EXORCISM, after REPAIR_VERIFICATION_PASSED`, async () => {
    const records = await playBranch(branch);
    const { planned } = planRecords(records);
    const passed = recordIndex(records, (r) => r.type === 'story-event' && r.name === 'REPAIR_VERIFICATION_PASSED');
    assert.ok(passed >= 0);
    const clear = planned.filter(({ cue }) => cue.id === 'S-CLEAR');
    assert.equal(clear.length, 1);
    assert.ok(clear[0].index > passed);
    assert.equal(clear[0].state, 'EXORCISM');
    for (const { cue, index } of planned) {
      if (['S-CLEAR', 'A-MORN', 'V-D11', 'V-D12'].includes(cue.id) && cue.op !== 'stop') assert.ok(index > passed, `${cue.id} after the pass`);
    }
  });
}

test('the Clear_Bell and the dawn are refused without a passed verification or outside the ending', () => {
  const exorcism = { type: 'state', state: 'EXORCISM', camera: 'RESTORED', lighting: 'C' };
  const unverified = planCues(exorcism, initialPlanContext());
  assert.deepEqual(unverified.cues.filter((cue) => cue.op !== 'stop').map((cue) => cue.id), []);
  assert.deepEqual(unverified.blocked.map((item) => [item.id, item.reason]),
    [['S-CLEAR', 'before-verification'], ['A-MORN', 'before-verification']]);
  const verified = planCues(exorcism, { ...initialPlanContext(), verified: true });
  assert.deepEqual(verified.cues.map((cue) => cue.id), ['S-CLEAR', 'A-MORN', 'A-RAIN']);
  const early = planCue('S-CLEAR', {}, { ...initialPlanContext(), state: 'REPAIR_VERIFICATION_PENDING', verified: true });
  assert.equal(early.blocked[0].reason, 'outside-ending');
  const failed = planCues({ type: 'story-event', name: 'REPAIR_VERIFICATION_FAILED', state: 'REPAIR_VERIFICATION_PENDING' },
    { ...initialPlanContext(), verified: true });
  assert.equal(failed.context.verified, false);
  assert.equal(planCue('S-CLEAR', {}, { ...failed.context, state: 'EXORCISM' }).blocked[0].reason, 'before-verification');
  assert.equal(planCue('S-MUFFLED', {}, { ...initialPlanContext(), state: 'ERROR_RECOVERY', duplicate: true }).blocked[0].reason,
    'error-recovery');
});

test('footsteps never come before the Muffled_Bell, and line messages plan no voice', () => {
  const steps = planCues({ type: 'presentation', phase: 'start', name: 'duplicate', state: 'DUPLICATE_CONFIRMED' }, initialPlanContext());
  assert.deepEqual(steps.cues, []);
  assert.equal(steps.blocked[0].reason, 'before-muffled-bell');
  const ending = { ...initialPlanContext(), verified: true, clearRung: true, state: 'EXORCISM' };
  for (const id of SPOKEN) {
    for (const skipped of [true, false]) {
      const line = { type: 'line', id, state: 'EXORCISM', holdMs: skipped ? 0 : speechMs(id), ...(skipped ? { skipped } : {}) };
      assert.deepEqual(planCues(line, ending).cues, [], `${id} skipped=${skipped}`);
    }
  }
  const written = planCues({ type: 'line', id: 'D-03', state: 'DUPLICATE_CONFIRMED', holdMs: 3500 }, initialPlanContext());
  assert.deepEqual(written.cues, [], 'a Written_Line is never spoken');
});

test('the Bell_Recording (D-11, D-12) plays only after the Clear_Bell, never after the Muffled_Bell alone', () => {
  const speakD = (id, context) => planCue(`V-${id.replace('-', '')}`, { op: 'speak', line: id }, context);
  const verified = { ...initialPlanContext(), state: 'EXORCISM', verified: true };
  for (const id of ['D-11', 'D-12']) {
    assert.equal(speakD(id, verified).blocked[0]?.reason, 'before-clear-bell', `${id} before the Clear_Bell`);
    const muffled = { ...verified, duplicate: true, muffled: true };
    assert.equal(speakD(id, muffled).blocked[0]?.reason, 'before-clear-bell', `${id} after the Muffled_Bell only`);
  }
  const rung = planCues({ type: 'state', state: 'EXORCISM', camera: 'RESTORED', lighting: 'C' }, verified).context;
  assert.equal(rung.clearRung, true, 'S-CLEAR rang on entering EXORCISM');
  for (const id of ['D-11', 'D-12']) assert.deepEqual(speakD(id, rung).cues.map((cue) => cue.op), ['speak'], id);
  const night = planCues({ type: 'state', state: 'READY', camera: 'OPENING', lighting: 'A' }, rung).context;
  assert.equal(night.clearRung, false, 'a new night needs its own Clear_Bell');
});

// --- engine -------------------------------------------------------------------

class FakeParam {
  constructor(value) {
    this.value = value;
    this.events = [];
  }
  setValueAtTime(value, time) { this.events.push({ type: 'set', value, time }); this.value = value; }
  linearRampToValueAtTime(value, time) { this.events.push({ type: 'linear', value, time }); this.value = value; }
  exponentialRampToValueAtTime(value, time) { this.events.push({ type: 'exp', value, time }); this.value = value; }
  cancelScheduledValues(time) { this.events.push({ type: 'cancel', time }); }
}

/** `decode(ctx, data)` stands in for decodeAudioData: return an AudioBuffer or throw. */
function fakeAudio({ decode = () => { throw new Error('EncodingError'); } } = {}) {
  const instances = [];
  class FakeAudioContext {
    constructor() {
      this.sampleRate = 48000;
      this.currentTime = 0;
      this.state = 'running';
      this.nodes = [];
      this.buffers = [];
      this.destination = this.node('destination');
      this.listener = {};
      for (const axis of ['positionX', 'positionY', 'positionZ', 'forwardX', 'forwardY', 'forwardZ', 'upX', 'upY', 'upZ']) {
        this.listener[axis] = new FakeParam(0);
      }
      instances.push(this);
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
    createOscillator() {
      const node = this.node('oscillator', { frequency: 440 });
      Object.assign(node, { start() {}, stop(time = 0) { this.stopAt = time; } });
      return node;
    }
    createDynamicsCompressor() { return this.node('compressor', { threshold: -24, knee: 30, ratio: 12, attack: 0.003, release: 0.25 }); }
    createAnalyser() { return Object.assign(this.node('analyser'), { fftSize: 2048, getFloatTimeDomainData(data) { data.fill(0); } }); }
    createPanner() { return Object.assign(this.node('panner', { positionX: 0, positionY: 0, positionZ: 0 }), { panningModel: 'equalpower' }); }
    createBiquadFilter() { return Object.assign(this.node('biquad', { frequency: 350, Q: 1, gain: 0 }), { type: 'lowpass' }); }
    createWaveShaper() { return Object.assign(this.node('shaper'), { curve: null, oversample: 'none' }); }
    createConvolver() { return Object.assign(this.node('convolver'), { buffer: null, normalize: true }); }
    createDelay() { return this.node('delay', { delayTime: 0 }); }
    decodeAudioData(data) {
      try {
        return Promise.resolve(decode(this, data));
      } catch (err) {
        return Promise.reject(err);
      }
    }
    createBuffer(count, length, sampleRate) {
      const channels = Array.from({ length: count }, () => new Float32Array(length));
      const buffer = { numberOfChannels: count, length, sampleRate, duration: length / sampleRate, getChannelData: (i) => channels[i] };
      this.buffers.push(buffer);
      return buffer;
    }
    resume() { this.state = 'running'; return Promise.resolve(); }
    suspend() { this.state = 'suspended'; return Promise.resolve(); }
    close() { this.state = 'closed'; return Promise.resolve(); }
  }
  return { FakeAudioContext, instances };
}

const sourcesOf = (ctx) => ctx.nodes.filter((node) => node.kind === 'source' && node.starts.length > 0);

test('engine without Web Audio is a silent no-op that still logs its cues', () => {
  const audio = createAudioDirector({ AudioContext: undefined, settings: { prerender: false } });
  assert.equal(audio.supported, false);
  assert.equal(audio.unlock(), false);
  const entries = audio.handle({ type: 'presentation', phase: 'start', name: 'camera-to-desk', state: 'ARRIVAL' });
  assert.equal(entries[0].id, 'S-RING');
  assert.equal(entries[0].audible, false);
  assert.equal(entries[0].reason, 'unsupported');
  assert.equal(audio.duck('ambience', -12, 300), false);
  assert.equal(audio.meter(), null);
  assert.equal(audio.speak('D-01', { holdMs: 6800 }).audible, false);
  audio.setMuted(true);
  audio.setVolume(0.5);
  audio.setReducedIntensity(true);
  audio.setListener(ANCHOR_POSES.DESK);
  audio.dispose();
  assert.deepEqual(audio.handle({ type: 'state', state: 'EXORCISM' }), []);
});

test('engine: no AudioContext before the gesture, then buses, beds, silence, bells and footsteps on a whole 4B run', async () => {
  const { FakeAudioContext, instances } = fakeAudio();
  const audio = createAudioDirector({ AudioContext: FakeAudioContext, settings: { prerender: false } });
  assert.equal(audio.muted, false, 'the Sound setting is on by default');
  audio.handle({ type: 'state', state: 'READY', camera: 'OPENING', lighting: 'A' });
  const locked = audio.handle({ type: 'state', state: 'ARRIVAL', camera: 'DESK', lighting: 'A' });
  assert.equal(instances.length, 0, 'nothing is created before T-04');
  assert.deepEqual([locked[0].id, locked[0].audible, locked[0].reason], ['A-RAIN', false, 'locked']);

  assert.equal(audio.unlock(), true); // the T-04 click
  assert.equal(instances.length, 1);
  const ctx = instances[0];
  const loops = sourcesOf(ctx).filter((node) => node.loop);
  assert.equal(loops.length, 4, 'three rain layers and the Connection_Status hum');
  audio.handle({ type: 'health', ok: true });
  assert.equal(loops.filter((node) => node.stopAt !== null).length, 1, 'the hum stops once the server answers');

  // Follow a rain layer to the ambience bus's story duck: layer gain → bed → bus input → side → duck.
  const rain = loops[0];
  const duck = rain.outputs[0].outputs[0].outputs[0].outputs[0].outputs[0];
  ctx.currentTime = 10;
  const [silence] = audio.handle({ type: 'state', state: 'ACKNOWLEDGEMENT_LOST', camera: 'BELL', lighting: 'A' });
  assert.deepEqual([silence.id, silence.bus, silence.audible], ['S-SILENCE', 'ambience/sfx', true]);
  const down = duck.gain.events.find((event) => event.type === 'linear' && event.value <= 10 ** (-12 / 20));
  assert.ok(down && down.time <= 10.5, 'ambience at least 12 dB down within 0.5 s');
  const creak = sourcesOf(ctx).filter((node) => !node.loop && node.starts[0] > 10.5 && node.starts[0] < 11.5);
  assert.equal(creak.length, 1, 'one wood creak');
  audio.handle({ type: 'state', state: 'RETRY_DECISION', camera: 'BELL', lighting: 'A' });
  ctx.currentTime = 11;
  audio.handle({ type: 'state', state: 'CARBON_EVIDENCE', camera: 'CARBON', lighting: 'A' });
  const back = duck.gain.events.find((event) => event.type === 'set' && event.time >= 11.79);
  assert.ok(back, 'the slow return waits for the 1.5 s hold');

  // A whole 4B run through the same engine: every player and bed runs without error.
  const records = await playBranch('4B');
  for (const record of records) {
    ctx.currentTime = 20 + (record.at ?? 0) / 1000;
    audio.handle(record);
  }
  const played = audio.log.filter((entry) => entry.op === 'play');
  for (const entry of audio.log) {
    assert.ok(SHEET[entry.id], `${entry.id} is in the Cue_Sheet`);
    for (const key of ['id', 'trigger', 'bus', 'gain']) assert.ok(key in entry, `${entry.id} logs ${key}`);
  }
  for (const id of ['S-RING', 'S-SLIP', 'S-PEN', 'S-SILENCE', 'S-CARBON', 'S-MUFFLED', 'S-FOOT', 'S-LENS', 'S-CLEAR']) {
    assert.ok(played.some((entry) => entry.id === id && entry.audible), `${id} played`);
  }
  const bell = played.find((entry) => entry.id === 'S-MUFFLED');
  const steps = played.find((entry) => entry.id === 'S-FOOT');
  assert.ok(steps.startAt > bell.startAt, 'footsteps start after the Muffled_Bell');
  assert.equal(ctx.nodes.filter((node) => node.kind === 'panner').length > 0, true, 'positioned through PannerNodes');
  assert.equal(audio.log.find((entry) => entry.id === 'S-HELD').audible, false);

  // Headroom: every rendered source is finite and peaks below full scale.
  for (const buffer of ctx.buffers) {
    for (let i = 0; i < buffer.numberOfChannels; i += 1) {
      let peak = 0;
      for (const v of buffer.getChannelData(i)) {
        assert.ok(Number.isFinite(v));
        peak = Math.max(peak, Math.abs(v));
      }
      assert.ok(peak > 0 && peak < 0.95, `peak ${peak}`);
    }
  }

  // Muted: cues are logged but nothing new starts; a skipped line never reaches audio.
  audio.setMuted(true);
  const before = sourcesOf(ctx).length;
  const muted = audio.cue('S-SLIP');
  assert.deepEqual([muted.audible, muted.reason], [false, 'muted']);
  assert.equal(sourcesOf(ctx).length, before);
  const logged = audio.log.length;
  assert.equal(audio.speak('D-02', { skipped: true, holdMs: 0 }), null);
  assert.equal(audio.log.length, logged);
  audio.dispose();
  assert.equal(ctx.state, 'closed');
});

test('engine: with Sound off, the gesture creates nothing', () => {
  const { FakeAudioContext, instances } = fakeAudio();
  const audio = createAudioDirector({ AudioContext: FakeAudioContext, settings: { sound: false, prerender: false } });
  assert.equal(audio.unlock(), false);
  assert.equal(instances.length, 0);
  audio.dispose();
});

// --- the voice path is disabled (owner decision, 30 Nov 2026) ---------------------------------

test('no spoken dialogue: speak() is a logged no-op, no recording or bed starts or is fetched, and 4A and 4B reach CASE_COMPLETE', async () => {
  assert.equal(VOICE_ENABLED, false);
  assert.equal(MANDATORY_SPOKEN_SECONDS, 0);
  assert.equal(spokenSeconds(SPOKEN), 0);
  for (const id of SPOKEN) {
    assert.equal(DELIVERY[id].delivery, 'Written', `${id} is read, not heard`);
    assert.ok(DELIVERY[id].readingEstimate >= 2.5, `${id} stays on screen at least 2.5 s`);
  }
  for (const branch of ['4A', '4B']) {
    const fetched = [];
    const lineEnds = [];
    const { FakeAudioContext, instances } = fakeAudio();
    const audio = createAudioDirector({
      AudioContext: FakeAudioContext, settings: { prerender: false }, onLineEnd: (id) => lineEnds.push(id),
      assets: { voice: { 'D-01': { path: 'assets/voice/D-01.mp3' } } },
      fetch: (url) => { fetched.push(url); return Promise.reject(new Error('voice assets must never be fetched')); },
    });
    audio.unlock();
    const ctx = instances[0];
    const clock = createClock();
    const director = createStoryDirector({ api: createFakeApi({ clock }).api, clock });
    const dialogue = createDialogue({ audio, dispatch: director.dispatch });
    director.on((record) => { ctx.currentTime = (record.at ?? 0) / 1000; });
    director.on(audio.handle);
    director.on(dialogue.handle);
    await runPath(director, CHOICES[branch], { clock, stopAt: ['CASE_COMPLETE', 'ERROR_RECOVERY'] });
    assert.equal(director.state, 'CASE_COMPLETE', `${branch} needs no voice`);

    const started = sourcesOf(ctx).length;
    const entry = audio.speak('D-01', { kind: 'Investigator', holdMs: 5000 });
    assert.deepEqual([entry.audible, entry.reason, entry.op], [false, 'voice-disabled', 'speak']);
    assert.equal(sourcesOf(ctx).length, started, 'no recording or Placeholder_Bed started');
    assert.deepEqual([fetched, lineEnds, audio.speaking], [[], [], null]);
    assert.deepEqual(audio.log.filter((item) => item.op === 'speak' && item.audible), []);
    // One ring with the ARRIVAL camera move; WARNING only lifts the receiver (no second ring).
    const rings = audio.log.filter((item) => item.id === 'S-RING');
    assert.deepEqual(rings.map((item) => [item.trigger, item.variant]),
      [['presentation:camera-to-desk', null], ['state:WARNING', 'receiver-lift']]);
    audio.dispose();
  }
});
