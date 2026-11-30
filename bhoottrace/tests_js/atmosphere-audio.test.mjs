// Task 13.2: atmosphere audio. Thunder cadence and suppression, the lightning event,
// evidence chime and knock triggers, the wind and tension drone, determinism.
// The engine runs against a minimal fake AudioContext and fake timers (no real waiting).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DRONE, THUNDER, createAudioDirector, droneTarget, initialPlanContext, planCues, thunderBlockReason,
  thunderSchedule, windTarget,
} from '../static/audio-director.js';
import { RENDERERS } from '../static/audio-synth.js';

// --- fakes ----------------------------------------------------------------------

class FakeParam {
  constructor(value) { this.value = value; this.events = []; }
  setValueAtTime(value, time) { this.events.push({ type: 'set', value, time }); this.value = value; }
  linearRampToValueAtTime(value, time) { this.events.push({ type: 'linear', value, time }); this.value = value; }
  cancelScheduledValues(time) { this.events.push({ type: 'cancel', time }); }
}

function fakeAudio() {
  const instances = [];
  class FakeAudioContext {
    constructor() {
      this.sampleRate = 48000; this.currentTime = 0; this.state = 'running'; this.nodes = [];
      this.destination = this.node('destination'); this.listener = {};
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
  }
  return { FakeAudioContext, instances };
}

function fakeTimers() {
  const items = [];
  return {
    items,
    setTimeout(fn, ms) { const item = { fn, ms, done: false, unref() {} }; items.push(item); return item; },
    clearTimeout(item) { if (item) item.done = true; },
    /** Fire the oldest pending timer (the thunder one when `long`, else the wind start). */
    fire(long = true) {
      const item = items.find((t) => !t.done && (t.ms >= 5000) === long);
      assert.ok(item, 'a pending timer');
      item.done = true;
      item.fn();
      return item.ms;
    },
  };
}

function engine({ settings = {} } = {}) {
  const { FakeAudioContext, instances } = fakeAudio();
  const timers = fakeTimers();
  const flashes = [];
  const audio = createAudioDirector({
    AudioContext: FakeAudioContext, settings: { prerender: false, ...settings }, timers,
    emit: (name, detail) => flashes.push({ name, detail }),
  });
  const state = (name, lighting = 'A') => audio.handle({ type: 'state', state: name, camera: 'DESK', lighting });
  return { audio, timers, flashes, instances, state };
}
const thunders = (audio) => audio.log.filter((entry) => entry.id === 'A-THUNDER');
const state = (name, lighting = 'A') => ({ type: 'state', state: name, camera: 'DESK', lighting });
const ev = (name, extra = {}) => ({ type: 'story-event', name, ...extra });

// --- the schedule ------------------------------------------------------------------

test('thunder schedule: seeded, first roll 8–15 s after unlock, later rolls at least 12 s apart', () => {
  const take = (seed) => { const next = thunderSchedule(seed); return Array.from({ length: 40 }, next); };
  const a = take(THUNDER.seed);
  assert.deepEqual(take(THUNDER.seed), a, 'the same seed gives the same timetable');
  assert.notDeepEqual(take(THUNDER.seed + 1), a);
  assert.ok(a[0].gapMs >= 8000 && a[0].gapMs <= 15000, `first gap ${a[0].gapMs}`);
  for (const { gapMs, delayMs } of a.slice(1)) assert.ok(gapMs >= 12000, `gap ${gapMs}`);
  for (const { delayMs } of a) assert.ok(delayMs >= THUNDER.soundDelayMinMs && delayMs <= THUNDER.soundDelayMaxMs);
  assert.ok(new Set(a.slice(1).map((x) => x.gapMs)).size > 20, 'irregular, not a metronome');
});

test('thunder, wind and the drone are refused or silent where the story says', () => {
  const night = planCues(state('CHECK_IN_READY'), planCues(state('ARRIVAL'), initialPlanContext()).context).context;
  assert.equal(thunderBlockReason(night), null);
  assert.equal(windTarget(night), 1);
  for (const silent of ['ACKNOWLEDGEMENT_LOST', 'RETRY_DECISION']) {
    const context = planCues(state(silent), night).context;
    assert.equal(thunderBlockReason(context), 'intentional-silence', silent);
    assert.equal(droneTarget(context), 0, silent);
  }
  assert.equal(thunderBlockReason(planCues(state('ERROR_RECOVERY'), night).context), 'error-recovery');
  assert.equal(thunderBlockReason(initialPlanContext()), 'no-storm', 'before the night begins');
  const dawn = planCues(state('EXORCISM', 'C'), planCues(ev('REPAIR_VERIFICATION_PASSED'), night).context).context;
  assert.equal(thunderBlockReason(dawn), 'no-storm', 'the rain has been told to fade');
  assert.equal(windTarget(dawn), 0);
  assert.equal(droneTarget(dawn), 0);
  assert.equal(thunderBlockReason({ ...night, lighting: 'C' }), 'storm-fading');
});

test('tension drone rises with the apparition, dips at ROOT_CAUSE_DISCOVERED, returns, and ends at the exorcism', () => {
  const at = (name) => droneTarget({ ...initialPlanContext(), state: name });
  assert.equal(at('DUPLICATE_CONFIRMED'), 0);
  assert.equal(at('APPARITION_MANIFESTED'), 1);
  assert.equal(at('BHOOT_VISION_READY'), 1);
  assert.ok(at('ROOT_CAUSE_DISCOVERED') < 0.2, 'the approved tension dip');
  assert.ok(at('REPAIR_DECISION') > at('ROOT_CAUSE_DISCOVERED') && at('REPAIR_DECISION') < 1, 'it returns in the repair');
  assert.equal(at('EXORCISM'), 0);
  assert.equal(at('CASE_COMPLETE'), 0);
});

// --- the engine --------------------------------------------------------------------

test('first thunder: flash event at the cue, roll after delayMs, peak at most −12 dBFS, on the ambience bus', () => {
  const { audio, timers, flashes, instances, state: go } = engine();
  go('ARRIVAL');
  audio.unlock();
  const ctx = instances[0];
  assert.equal(thunders(audio).length, 0, 'nothing before the first gap');
  ctx.currentTime = 10;
  const gap = timers.fire();
  assert.ok(gap >= 8000 && gap <= 15000, 'first roll 8–15 s after unlock');
  const [cue] = thunders(audio);
  assert.ok(cue && cue.audible && cue.bus === 'ambience');
  assert.equal(flashes.length, 1);
  assert.equal(flashes[0].name, 'bhoot:thunder');
  const { delayMs } = flashes[0].detail;
  assert.ok(delayMs >= 700 && delayMs <= 2200);
  assert.ok(Math.abs(cue.startAt - (10 + delayMs / 1000)) < 0.01, 'the roll arrives after the flash');
  const peakDb = cue.gainDb + 20 * Math.log10(0.9); // the rendered roll is normalised to 0.9
  assert.ok(peakDb <= -12, `peak ${peakDb} dBFS`);
  const roll = RENDERERS.thunderRoll(16000, 31);
  let peak = 0;
  for (const v of roll.channels[0]) peak = Math.max(peak, Math.abs(v));
  assert.ok(peak <= 0.9 + 1e-6 && Number.isFinite(peak));
  assert.ok(roll.channels[0].length / 16000 >= 6, 'a long roll, not a crack');
});

test('thunder is suppressed in the Intentional_Silence states and after the exorcism; no flash either', () => {
  const { audio, timers, flashes, instances, state: go } = engine();
  go('ARRIVAL');
  audio.unlock();
  instances[0].currentTime = 20;
  go('ACKNOWLEDGEMENT_LOST');
  timers.fire();
  go('RETRY_DECISION');
  timers.fire();
  assert.equal(thunders(audio).length, 0);
  assert.equal(flashes.length, 0);
  assert.deepEqual(audio.blocked.filter((b) => b.id === 'A-THUNDER').map((b) => b.reason), ['intentional-silence', 'intentional-silence']);
  go('CARBON_EVIDENCE');
  timers.fire();
  assert.equal(thunders(audio).length, 1, 'thunder returns when the silence ends');
  assert.equal(flashes.length, 1);
  audio.handle(ev('REPAIR_VERIFICATION_PASSED'));
  go('EXORCISM', 'C');
  timers.fire();
  assert.equal(thunders(audio).length, 1, 'no thunder after the exorcism');
  assert.equal(flashes.length, 1);
});

test('thunder is deterministic and at least 12 s apart; reduced intensity halves it', () => {
  const run = (settings) => {
    const { audio, timers, instances, state: go } = engine({ settings });
    go('ARRIVAL');
    audio.unlock();
    const gaps = [];
    for (let i = 0; i < 6; i += 1) {
      instances[0].currentTime += 20;
      gaps.push(timers.fire());
    }
    return { gaps, log: thunders(audio) };
  };
  const a = run({});
  assert.deepEqual(run({}).gaps, a.gaps);
  assert.equal(a.log.length, 6);
  assert.ok(a.gaps.slice(1).every((gap) => gap >= 12000));
  const quiet = run({ reducedIntensity: true });
  assert.deepEqual(quiet.gaps, a.gaps, 'the timetable does not change');
  assert.ok(Math.abs(quiet.log[0].gain / a.log[0].gain - 0.5) < 0.01, 'half the amplitude');
});

test('muted: the flash still happens, no roll is scheduled', () => {
  const { audio, timers, flashes, instances, state: go } = engine();
  go('ARRIVAL');
  audio.unlock();
  audio.setMuted(true);
  instances[0].currentTime = 12;
  timers.fire();
  assert.equal(flashes.length, 1);
  assert.equal(thunders(audio)[0].audible, false);
});

test('wind starts after the gesture, ducks with the silence bus, and fades out in the dawn; the drone follows the story', () => {
  const { audio, timers, instances, state: go } = engine();
  go('ARRIVAL');
  audio.unlock();
  const ctx = instances[0];
  const loopGain = () => ctx.nodes.filter((n) => n.kind === 'source' && n.loop && n.starts.length).map((n) => n.outputs[0].outputs[0]);
  const before = loopGain().length;
  timers.fire(false); // the wind's start delay
  assert.equal(loopGain().length, before + 1, 'the wind loop');
  const wind = loopGain().at(-1);
  assert.ok(Math.abs(wind.gain.value - 1) < 1e-9 && wind.gain.events.some((e) => e.type === 'linear' && e.value === 1));
  go('DUPLICATE_CONFIRMED');
  assert.equal(loopGain().length, before + 1, 'no drone before the apparition');
  go('APPARITION_MANIFESTED');
  const drone = loopGain().at(-1);
  assert.equal(loopGain().length, before + 2);
  const last = () => drone.gain.events.filter((e) => e.type === 'linear').at(-1);
  assert.equal(last().value, 1);
  ctx.currentTime = 30;
  go('ROOT_CAUSE_DISCOVERED');
  assert.ok(last().value < 0.2 && Math.abs(last().time - (30 + DRONE.dipMs / 1000)) < 1e-6, 'a quick dip');
  go('REPAIR_DECISION');
  assert.ok(last().value > 0.3, 'it returns');
  audio.handle(ev('REPAIR_VERIFICATION_PASSED'));
  go('EXORCISM', 'C');
  assert.equal(last().value, 0, 'the drone is gone at the exorcism');
  assert.equal(wind.gain.events.filter((e) => e.type === 'linear').at(-1).value, 0, 'the wind fades in the dawn');
});

// --- evidence feedback ---------------------------------------------------------------

test('evidence chime on CARBON_EVIDENCE_REVEALED and CAUSE_IDENTIFIED, knock on CAUSE_REJECTED, at the object', () => {
  const night = planCues(state('CHECK_IN_READY'), planCues(state('ARRIVAL'), initialPlanContext()).context).context;
  const one = (event) => planCues(event, night).cues.filter((cue) => cue.op === 'play');
  const [carbon] = one(ev('CARBON_EVIDENCE_REVEALED', { state: 'RETRY_DECISION' }));
  assert.deepEqual([carbon.id, carbon.variant], ['S-SLIP', 'chime'], 'the story sends it while RETRY_DECISION still holds; the choice ended the silence');
  assert.equal(carbon.position.length, 3);
  const [found] = one(ev('CAUSE_IDENTIFIED'));
  assert.deepEqual([found.id, found.variant], ['S-SLIP', 'chime']);
  const [bell] = one(ev('CAUSE_REJECTED', { choice: 'bell' }));
  const [slip] = one(ev('CAUSE_REJECTED', { choice: 'first-slip' }));
  assert.deepEqual([bell.variant, slip.variant], ['knock', 'knock']);
  assert.notDeepEqual(bell.position, slip.position, 'the knock comes from the pointed object');
  for (const cue of [carbon, found, bell, slip]) assert.deepEqual(cue.buses, ['sfx']);
});

test('no evidence chime or knock in the Intentional_Silence states or ERROR_RECOVERY', () => {
  const night = planCues(state('CHECK_IN_READY'), planCues(state('ARRIVAL'), initialPlanContext()).context).context;
  for (const name of ['ACKNOWLEDGEMENT_LOST', 'RETRY_DECISION', 'ERROR_RECOVERY']) {
    const context = planCues(state(name), night).context;
    for (const event of [ev('CAUSE_IDENTIFIED'), ev('CAUSE_REJECTED', { choice: 'bell' })]) {
      const result = planCues(event, context);
      assert.deepEqual(result.cues, [], `${event.name} in ${name}`);
      assert.equal(result.blocked.length, 1);
    }
  }
});

test('engine plays the chime and the knock with their own sources and a position', () => {
  const { audio, instances, state: go } = engine();
  go('ARRIVAL');
  audio.unlock();
  go('CHECK_IN_READY');
  const [chime] = audio.handle(ev('CAUSE_IDENTIFIED'));
  const [knock] = audio.handle(ev('CAUSE_REJECTED', { choice: 'bell' }));
  assert.ok(chime.audible && knock.audible);
  assert.ok(chime.gainDb <= 0 && knock.gainDb <= -3, 'headroom kept (levels from the 13.3 audit)');
  assert.equal(instances[0].nodes.filter((n) => n.kind === 'panner').length >= 2, true);
});

test('footsteps stay behind the listener and are a little more present than before', () => {
  const { audio, instances, state: go } = engine();
  go('ARRIVAL');
  audio.unlock();
  go('CHECK_IN_READY');
  audio.handle(ev('DUPLICATE_RECORD_CONFIRMED'));
  const foot = audio.handle({ type: 'presentation', phase: 'start', name: 'duplicate', state: 'DUPLICATE_CONFIRMED' });
  const steps = foot.find((entry) => entry.id === 'S-FOOT');
  assert.equal(steps.steps.length, 3);
  assert.ok(steps.gainDb >= -9 && steps.gainDb <= -6, `level ${steps.gainDb} dB`);
  assert.ok(steps.steps.every((step) => step.position[2] > 1.3), 'all behind a desk listener looking toward −Z');
  const away = steps.steps.map((step) => Math.hypot(step.position[0], step.position[2] - 0.5));
  assert.ok(away[0] > away[1] && away[1] > away[2], `each step is closer than the last: ${away.map((d) => d.toFixed(2))}`);
  assert.ok(instances[0].nodes.filter((n) => n.kind === 'biquad').length >= 3, 'darker tone for the "behind" cue');
});

test('new sound sources render finite, normalised and repeatably', () => {
  for (const [name, rate] of [['thunderRoll', 16000], ['windBed', 16000], ['evidenceChime', 48000], ['dullKnock', 24000], ['tensionDrone', 16000]]) {
    const a = RENDERERS[name](rate);
    const b = RENDERERS[name](rate);
    let peak = 0;
    for (const v of a.channels[0]) { assert.ok(Number.isFinite(v)); peak = Math.max(peak, Math.abs(v)); }
    assert.ok(peak > 0.5 && peak <= 0.91, `${name} peak ${peak}`);
    assert.deepEqual(a.channels[0].slice(0, 500), b.channels[0].slice(0, 500), `${name} repeats`);
  }
});
