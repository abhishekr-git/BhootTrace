// The slow build before the second guest (task 13.3): what the Audio_Director plans, and what effects.js does on
// the same clock. The figure itself stays the apparition presentation's job.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { ANTICIPATION, FOOTSTEPS, KEY_FALL_MS, POSITIONS, ANCHOR_POSES, initialPlanContext, planCues } from '../static/audio-director.js';

const STATIC = path.resolve(import.meta.dirname, '../static');
const threeUrl = pathToFileURL(path.join(STATIC, 'vendor/three/three.module.js')).href;
register(`data:text/javascript,${encodeURIComponent(`
  export async function resolve(specifier, context, next) {
    if (specifier === 'three') return { url: ${JSON.stringify(threeUrl)}, shortCircuit: true };
    return next(specifier, context);
  }`)}`);
const THREE = await import('three');
const { createTextureLibrary } = await import('../static/geometry/textures.js');
const { createMaterialLibrary } = await import('../static/geometry/materials.js');
const { buildHeroObjects } = await import('../static/geometry/hero.js');
const { buildRoom } = await import('../static/geometry/room.js');
const { createEffects } = await import('../static/effects.js');

/** Plan the duplicate: the story-event, then the presentation. Returns every cue with its start time in ms. */
function planDuplicate(reducedMotion) {
  let context = { ...initialPlanContext(), reducedMotion, state: 'DUPLICATE_CONFIRMED' };
  const cues = [];
  for (const message of [
    { type: 'story-event', name: 'DUPLICATE_RECORD_CONFIRMED', state: 'DUPLICATE_CONFIRMED' },
    { type: 'presentation', phase: 'start', name: 'duplicate', state: 'DUPLICATE_CONFIRMED' },
  ]) {
    const result = planCues(message, context);
    context = result.context;
    cues.push(...result.cues);
  }
  const bell = cues.find((c) => c.id === 'S-MUFFLED').delayMs;
  const at = (c) => (c.after === 'S-MUFFLED' ? bell + c.delayMs : c.delayMs);
  return { cues, at, bell };
}

test('full anticipation: a held beat, the muffled bell, three steps that come closer, a tick, the key, in 5–6 s', () => {
  const { cues, at, bell } = planDuplicate(false);
  const A = ANTICIPATION.full;
  const hush = cues.find((c) => c.id === 'S-SILENCE');
  assert.equal(hush.variant, 'hush');
  assert.ok(hush.duck.db <= -12 && hush.autoReleaseMs >= 1000, 'a real beat of near-silence, at least 12 dB down');
  assert.equal(hush.creak, null, 'no creak: it is not the incident silence');
  assert.ok(bell >= hush.autoReleaseMs, 'the bell comes after the held beat');
  const steps = cues.find((c) => c.id === 'S-FOOT');
  assert.equal(steps.steps.length, 3);
  const listener = ANCHOR_POSES.GUESTBOOK.position;
  const away = steps.steps.map((s) => Math.hypot(s.position[0] - listener[0], s.position[2] - listener[2]));
  assert.ok(away[0] > away[1] && away[1] > away[2], `each step is closer: ${away.map((d) => d.toFixed(2))}`);
  assert.ok(at(steps) >= bell + 500, 'the steps follow the bell');
  const tick = cues.find((c) => c.variant === 'hook');
  const clink = cues.find((c) => c.variant === 'clink');
  assert.deepEqual(tick.position, [...POSITIONS.missingHook], 'the tick is at the empty hook');
  assert.equal(at(tick), A.keyTickMs);
  assert.equal(at(clink), A.keyFallMs + KEY_FALL_MS, 'the clink lands with the fall');
  assert.equal(A.keyFallMs - A.keyTickMs, 600, 'the tick is 0.6 s before the key falls');
  assert.ok(at(clink) >= 5000 && at(clink) <= 6200, `the key lands at ${at(clink)} ms`);
  assert.ok(at(steps) + steps.steps.at(-1).offsetMs < A.keyTickMs, 'the steps are done before the tick');
});

test('reduced motion: no hush, no tick, everything inside 1.5 s', () => {
  const { cues, at } = planDuplicate(true);
  assert.ok(!cues.some((c) => c.id === 'S-SILENCE' || c.variant === 'hook'));
  const last = Math.max(...cues.map((c) => at(c) + (c.steps ? c.steps.at(-1).offsetMs : 0)));
  assert.ok(last <= 1500, `last sound at ${last} ms`);
  assert.equal(FOOTSTEPS.length, 3);
});

// ---- effects.js on the same clock -----------------------------------------------------------
function canvasStub(width, height) {
  const canvas = { width, height };
  let font = '10px serif';
  const grad = () => ({ addColorStop() {} });
  const ctx = {
    createImageData: (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
    putImageData() {}, measureText: (t) => ({ width: t.length * 6 }),
    get font() { return font; }, set font(v) { font = v; },
    createLinearGradient: grad, createRadialGradient: grad,
  };
  for (const m of ['fillText', 'clearRect', 'clip', 'setTransform', 'save', 'restore', 'translate', 'rotate', 'beginPath', 'rect', 'fillRect', 'drawImage', 'fill', 'stroke', 'moveTo', 'lineTo', 'arc', 'scale']) ctx[m] = () => {};
  canvas.getContext = () => ctx;
  return canvas;
}
const textures = createTextureLibrary({ THREE, preset: 'LOW', createCanvas: canvasStub });
const materials = createMaterialLibrary({ THREE, textures });

function fakeRenderer() {
  const effects = new Map();
  return {
    scene: new THREE.Scene(),
    registerEffect: (name, fn) => effects.set(name, fn),
    setLightingState: () => Promise.resolve(),
    async play(name, data) {
      const fn = effects.get(name);
      if (!fn) return true; // lampDim and the like: nothing to draw here
      const ticker = fn({}, data);
      if (typeof ticker === 'function') for (let el = 0; el < 12; el += 0.05) if (ticker(0.05, el + 0.05)) break;
      return true;
    },
  };
}

async function runDuplicate(reducedMotion) {
  const hero = buildHeroObjects({ THREE, materials, createCanvas: canvasStub });
  const room = buildRoom({ THREE, materials, preset: 'LOW', createCanvas: canvasStub });
  const done = [];
  const fx = createEffects({ THREE, renderer: fakeRenderer(), room, hero, camera: {}, onDone: (n) => done.push(n), reducedMotion, createCanvas: canvasStub });
  fx.handle({ type: 'state', state: 'DUPLICATE_CONFIRMED' });
  fx.handle({
    type: 'story-event', name: 'DUPLICATE_RECORD_CONFIRMED', state: 'DUPLICATE_CONFIRMED', guest: 'Kiro',
    slips: ['S-A', 'S-B'], receipts: ['R-1', 'R-2'], savedAt: ['t1', 't2'],
  });
  fx.handle({ type: 'presentation', phase: 'start', name: 'duplicate', state: 'DUPLICATE_CONFIRMED' });
  await fx.idle();
  return { fx, hero, room, done };
}

test('effects: the duplicate presentation finishes once, in order, with the tag legible only at the end and no figure yet', async () => {
  const { fx, hero, done } = await runDuplicate(false);
  assert.deepEqual(done, ['duplicate']);
  const names = fx.log.map((e) => e.effect);
  const order = ['lightingB', 'lampFlicker', 'coldBreath', 'bellStrike', 'keyTick', 'missingKeyDrop', 'guestbookSecondEntry'];
  const positions = order.map((n) => names.indexOf(n));
  assert.ok(positions.every((p) => p >= 0), `missing in ${names}`);
  assert.ok(positions[3] < positions[4] && positions[4] < positions[5] && positions[5] < positions[6], `order ${names}`);
  assert.equal(hero.surfaces.roomTokenTag.content().main.lines.join(' '), 'RECEIPT R-2');
  assert.ok(hero.objects.roomToken.visible);
  assert.ok(!fx.apparition.group.visible, 'the figure waits for the apparition presentation');
  assert.ok(fx.apparition.group.getObjectByName('apparitionMist'), 'breath-mist at the feet');
});

test('effects: with reduced motion there is no flicker and no tick, and it still finishes once', async () => {
  const { fx, done } = await runDuplicate(true);
  assert.deepEqual(done, ['duplicate']);
  const names = fx.log.map((e) => e.effect);
  assert.ok(!names.includes('lampFlicker') && !names.includes('keyTick'));
  assert.ok(names.includes('missingKeyDrop') && names.includes('guestbookSecondEntry'));
});
