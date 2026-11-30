// Tests for the incident and duplicate effects (task 10.1; Requirements 12–17, 33).
// Real vendored Three.js (a resolve hook maps 'three' as in hero.test.mjs), a stand-in 2D
// canvas, a fake renderer that steps tickers at once and a fake audio. A real Story_Director
// with the fake Desk_Server drives the messages; effects.js sees only those messages.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { createClock, createFakeApi, flush, runPath } from './support.mjs';
import { RECONSTRUCTION_LABEL, createStoryDirector } from '../static/story-director.js';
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

/** A renderer stand-in: tickers are stepped at once (0.05 s) and abandoned after 12 virtual seconds. */
function fakeRenderer() {
  const effects = new Map();
  const calls = [];
  return {
    scene: new THREE.Scene(),
    calls,
    registerEffect: (name, fn) => effects.set(name, fn),
    setLightingState: (name, opts) => { calls.push(['lighting', name, opts]); return Promise.resolve(); },
    async play(name, data) {
      calls.push(['play', name]);
      const fn = effects.get(name);
      if (!fn) return false;
      const ticker = fn({}, data);
      if (typeof ticker !== 'function') return true;
      for (let el = 0; el < 12; el += 0.05) if (ticker(0.05, el + 0.05)) return true;
      return true;
    },
  };
}

function setup(opts = {}) {
  const hero = buildHeroObjects({ THREE, materials, createCanvas: canvasStub });
  const room = buildRoom({ THREE, materials, preset: 'LOW', createCanvas: canvasStub });
  const renderer = fakeRenderer();
  const done = [];
  const fx = createEffects({
    THREE, renderer, room, hero, camera: {}, audio: { cue() { throw new Error('effects must not play audio'); } },
    onDone: (name) => done.push(name), reducedMotion: true, createCanvas: canvasStub, ...opts,
  });
  const clock = createClock();
  const fake = createFakeApi({ clock });
  const director = createStoryDirector({ api: fake.api, clock });
  const seen = [];
  director.on((m) => {
    seen.push(m);
    // nothing carrying a Slip_Id may be drawn before the director issued one
    const issued = seen.filter((x) => x.type === 'slip').length;
    const drawn = ['slip1', 'slip2'].filter((n) => !hero.surfaces[n].isBlank() && hero.surfaces[n].content().slipId && !hero.surfaces[n].content().slipId.blank);
    assert.ok(drawn.length <= issued, `Slip_Id drawn before it was issued (${drawn} vs ${issued})`);
    fx.handle(m);
  });
  return { hero, room, renderer, fx, clock, fake, director, done, seen };
}
const INCIDENT = [{ type: 'HEALTH_OK' }, { type: 'ASSETS_READY' }, 'ENTER', 'SELECT_SLIP'];
const PATH_4A = [...INCIDENT, 'CHOOSE_NEW_SLIP'];
const PATH_4B = [...INCIDENT, 'CHOOSE_CARBON', 'CHOOSE_RECONSTRUCT'];
const STOP = { stopAt: ['BHOOT_VISION_READY', 'ERROR_RECOVERY'] };
const lines = (hero, surface, block) => hero.surfaces[surface].content()[block]?.lines.join(' ') ?? '';
const idx = (log, effect) => log.findIndex((e) => e.effect === effect);

test('4A: effects follow the story and nothing duplicate-related appears early', async () => {
  const { hero, fx, clock, fake, director, done } = setup();
  await runPath(director, PATH_4A, { clock, ...STOP });
  await flush();
  await fx.idle();
  const names = fx.log.map((e) => e.effect);
  const order = ['telephoneRing', 'receiverLift', 'telephoneNote', 'deskCard', 'slipSign:first', 'penStops', 'slipAside', 'slipSign:second',
    'bellStrike', 'missingKeyDrop', 'guestbookSecondEntry', 'guestbookWarning', 'lightingB', 'apparition'];
  for (const name of order) assert.ok(names.some((n) => n.startsWith(name)), `missing effect ${name}: ${names}`);
  const positions = ['telephoneRing', 'receiverLift', 'slipSign:first', 'penStops', 'slipSign:second', 'bellStrike', 'missingKeyDrop', 'guestbookSecondEntry', 'apparition'].map((n) => idx(fx.log, n));
  assert.deepEqual([...positions].sort((a, b) => a - b), positions, `effect order ${names}`);
  for (const e of fx.log) assert.ok(e.state && e.event, JSON.stringify(e));
  // nothing duplicate-related before DUPLICATE_RECORD_CONFIRMED
  const confirmed = idx(fx.log, 'lightingB'); // the first effect of the duplicate sequence
  for (const late of ['missingKeyDrop', 'guestbookFirstEntry', 'guestbookSecondEntry', 'guestbookWarning', 'apparition', 'lightingB']) {
    assert.ok(idx(fx.log, late) >= confirmed, `${late} ran before DUPLICATE_RECORD_CONFIRMED`);
  }
  assert.equal(fx.log.find((e) => e.effect === 'apparition').event, 'APPARITION_MANIFESTED');
  assert.ok(!names.includes('reconstructionLabel:guestbook'));
  // the drawn values are the stored rows
  const [page] = fake.pages();
  const [first, second] = fake.entries(page);
  assert.equal(lines(hero, 'slip1', 'slipId'), first.slip);
  assert.equal(lines(hero, 'slip2', 'slipId'), second.slip);
  assert.match(lines(hero, 'pageRight', 'entry1'), new RegExp(`${first.slip}.*RECEIPT ${first.receipt}`));
  assert.match(lines(hero, 'pageRight', 'entry2'), new RegExp(`${second.slip}.*RECEIPT ${second.receipt}`));
  assert.ok(lines(hero, 'pageRight', 'entry2').includes(String(second.saved_at)));
  assert.equal(lines(hero, 'roomTokenTag', 'main'), `RECEIPT ${second.receipt}`);
  assert.equal(lines(hero, 'slip1', 'signature'), 'Kiro');
  assert.match(lines(hero, 'telephoneNote', 'main'), /LAST INVESTIGATION/);
  assert.match(lines(hero, 'pageRight', 'warning'), /remember you twice/);
  assert.ok(hero.objects.roomToken.visible);
  assert.equal(fx.apparition.state, 'manifested');
  assert.ok(fx.apparition.group.visible);
  assert.deepEqual([...new Set(done)].sort(), ['apparition', 'camera-to-desk', 'duplicate', 'note', 'signing']);
});

test('the Slip_Id is empty until the director issues it, and the second signature waits for the duplicate', async () => {
  const { hero, fx, clock, director, seen } = setup();
  await runPath(director, INCIDENT, { clock, stopAt: ['CHECK_IN_PENDING'] });
  await flush();
  const before = seen.filter((m) => m.type === 'slip').length;
  assert.equal(before, 1);
  assert.equal(hero.surfaces.slip2.content().slipId?.blank ?? true, true);
  assert.ok(hero.surfaces.pageRight.isBlank());
  assert.ok(hero.surfaces.slip1.content().slipId && !hero.surfaces.slip1.content().slipId.blank);
  void fx;
});

test('SM-2: the silence dims the lamp and chills the window, with no Apparition or key', async () => {
  const { hero, renderer, fx, clock, director } = setup();
  await runPath(director, INCIDENT, { clock, stopAt: ['RETRY_DECISION'] });
  await flush();
  await fx.idle();
  const names = fx.log.map((e) => e.effect);
  assert.ok(names.includes('lampDims') && names.includes('stormChill') && names.includes('bellStill'));
  assert.ok(!names.some((n) => ['apparition', 'bellStrike', 'missingKeyDrop', 'guestbookSecondEntry'].includes(n)));
  assert.ok(renderer.scene.getObjectByName('windowChill').material.opacity > 0.1);
  assert.ok(!fx.apparition.group.visible);
  assert.ok(!hero.objects.roomToken.visible);
});

test('4B: the carbon lifts with the returned values and D-04; the reconstruction is labelled and tinted', async () => {
  const { hero, renderer, fx, clock, fake, director } = setup();
  await runPath(director, PATH_4B, { clock, ...STOP });
  await flush();
  await fx.idle();
  const names = fx.log.map((e) => e.effect);
  for (const n of ['carbonLift', 'carbonEvidence', 'carbonMargin', 'reconstructionLabel:guestbook', 'reconstructionLabel:apparition', 'apparition']) {
    assert.ok(names.includes(n), `missing ${n}: ${names}`);
  }
  assert.ok(names.indexOf('carbonLift') < names.indexOf('bellStrike'));
  const [incident] = fake.pages();
  const [row] = fake.entries(incident);
  const carbon = lines(hero, 'carbon', 'entries');
  assert.ok(carbon.includes(row.slip) && carbon.includes(String(row.receipt)) && carbon.includes(String(row.saved_at)), carbon);
  assert.match(lines(hero, 'carbon', 'margin'), /Silence didn't mean/);
  assert.ok(Math.abs(hero.objects.carbonHinge.rotation.x + (130 * Math.PI) / 180) < 1e-6);
  assert.equal(lines(hero, 'pageRight', 'header'), RECONSTRUCTION_LABEL);
  assert.ok(renderer.scene.getObjectByName('reconstructionLabel'));
  assert.ok(hero.surfaces.pageRight.mesh.parent.getObjectByName('reconstructionTint'));
  const reconstruction = fake.pages().find((p) => fake.kindOf(p) === 'reconstruction');
  const [a, b] = fake.entries(reconstruction);
  assert.match(lines(hero, 'pageRight', 'entry2'), new RegExp(`${b.slip}.*RECEIPT ${b.receipt}`));
  assert.match(lines(hero, 'pageRight', 'entry1'), new RegExp(a.slip));
});

test('4A has no reconstruction label', async () => {
  const { hero, renderer, fx, clock, director } = setup();
  await runPath(director, PATH_4A, { clock, ...STOP });
  await flush();
  await fx.idle();
  assert.equal(lines(hero, 'pageRight', 'header'), '');
  assert.equal(renderer.scene.getObjectByName('reconstructionLabel'), undefined);
});

test('ERROR_RECOVERY triggers no effect', async () => {
  const { fx, clock, fake, director } = setup();
  fake.inject('checkIn', 'http-409', { when: ({ fault }) => fault === 'send-receipt' });
  await runPath(director, PATH_4A, { clock, ...STOP });
  await flush();
  await fx.idle();
  assert.equal(director.state, 'ERROR_RECOVERY');
  const before = fx.log.length;
  fx.handle({ type: 'presentation', phase: 'start', name: 'duplicate', state: 'ERROR_RECOVERY' });
  fx.handle({ type: 'story-event', name: 'ACKNOWLEDGEMENT_LOST', state: 'ERROR_RECOVERY' });
  await fx.idle();
  assert.equal(fx.log.length, before);
  assert.ok(!fx.log.some((e) => ['apparition', 'bellStrike', 'missingKeyDrop'].includes(e.effect)));
});

test('apparition hooks: opacity, reveal and dissolve', async () => {
  const { fx } = setup();
  const a = fx.apparition;
  assert.ok(!a.group.visible);
  a.setReveal(0.6); a.setOpacity(1);
  assert.ok(a.group.visible);
  a.dissolve(1);
  assert.ok(!a.group.visible);
  a.dissolve(0.4);
  assert.equal(a.uniforms.uDissolve.value, 0.4);
  a.setOpacity(0);
  assert.ok(!a.group.visible);
});

test('a finished tween dispatches ANIMATION_DONE when a dispatch function is given', async () => {
  const sent = [];
  const { fx } = setup({ dispatch: (e) => sent.push(e) });
  fx.handle({ type: 'presentation', phase: 'start', name: 'note', state: 'ARRIVAL' });
  await fx.done('note');
  assert.deepEqual(sent, [{ type: 'ANIMATION_DONE', name: 'note' }]);
});

// ---- task 10.3: the repair and the ending (Requirements 19-21, 55) ----
const { DISSOLVE_MS, CLEAR_BELL_MS, CLOCK_MS, DAWN_MS, VERIFIED_READ_MS, DAWN_AFTER_BELL_MS } = await import('../static/effects.js');
const REPAIR = ['ACTIVATE_LENS', 'CHOOSE_REUSE_SLIP'];
const END = { stopAt: ['CASE_COMPLETE', 'ERROR_RECOVERY'] };
const SUCCESS = ['apparitionDissolve', 'clearBellStrike', 'clockPast12', 'lightingC', 'dawnLight', 'stormFades', 'finalNote:D-11', 'finalNote:D-12', 'softBell', 'caseComplete'];
const FORBIDDEN = /delet|remov|undo|erase/i;

/** A canvas that records every string drawn with fillText (the final note is drawn by effects.js itself). */
function spyCanvas(drawn) {
  return (w, h) => {
    const canvas = canvasStub(w, h);
    const ctx = canvas.getContext();
    ctx.fillText = (text) => drawn.push(String(text));
    return canvas;
  };
}
function allSurfaceText(hero) {
  const out = [];
  for (const surface of Object.values(hero.surfaces)) {
    for (const block of Object.values(surface.content())) out.push(...(block?.lines ?? []));
  }
  return out.map(String);
}
function snapshotAtPassed(director, fx, hero, room, renderer) {
  const snap = {};
  director.on((m) => {
    if (m.type === 'story-event' && m.name === 'REPAIR_VERIFICATION_PASSED') {
      snap.log = fx.log.map((e) => e.effect);
      snap.dissolve = fx.apparition.uniforms.uDissolve.value;
      snap.state = fx.apparition.state;
      snap.time = { ...room.objects.clock.userData.time };
      snap.lighting = renderer.calls.filter((c) => c[0] === 'lighting').map((c) => c[1]);
      snap.note = renderer.scene.getObjectByName('bellNote');
      snap.dawn = renderer.scene.getObjectByName('dawnGlow');
      snap.striker = hero.objects.striker.position.y;
    }
  });
  return snap;
}

for (const branch of ['4A', '4B']) {
  test(`${branch}: no ending effect before REPAIR_VERIFICATION_PASSED; the dissolve, Clear_Bell, dawn and note follow it`, async () => {
    const drawn = [];
    const { hero, room, renderer, fx, clock, fake, director, done } = setup({ createCanvas: spyCanvas(drawn), reducedMotion: false });
    const snap = snapshotAtPassed(director, fx, hero, room, renderer);
    const clockBefore = { ...room.objects.clock.userData.time };
    await runPath(director, [...(branch === '4A' ? PATH_4A : PATH_4B), ...REPAIR], { clock, ...END });
    await flush();
    await fx.idle();
    assert.equal(director.state, 'CASE_COMPLETE');
    // before PASSED: nothing of the ending, the haunting and State B stand
    for (const name of SUCCESS) assert.ok(!snap.log.includes(name), `${name} before REPAIR_VERIFICATION_PASSED`);
    assert.equal(snap.state, 'manifested');
    assert.equal(snap.dissolve, 0);
    assert.deepEqual(snap.time, clockBefore);
    assert.ok(!snap.lighting.includes('C') && snap.lighting.at(-1) === 'B');
    assert.equal(snap.note, undefined);
    assert.ok(!snap.dawn || snap.dawn.material.opacity === 0);
    assert.ok(snap.striker > hero.objects.striker.userData.rest.position[1] + 0.004, 'the Held_Bell is raised while verification is pending');
    // after: the ending, each once, in the exorcism
    const names = fx.log.map((e) => e.effect);
    for (const name of SUCCESS) assert.equal(names.filter((n) => n === name).length, 1, `${name}: ${names}`);
    // the scene lands in order: the verified result and the dissolution (REPAIR_VERIFIED), then the Clear_Bell, the clock and
    // the dawn (EXORCISM), and only then the handwritten final message; nothing is shown over the room in between
    for (const name of ['repairResult', 'apparitionDissolve']) assert.equal(fx.log.find((e) => e.effect === name).state, 'REPAIR_VERIFIED', name);
    for (const name of ['clearBellStrike', 'clockPast12', 'lightingC', 'keyHookEmpty']) assert.equal(fx.log.find((e) => e.effect === name).state, 'EXORCISM', name);
    const order = ['repairResult', 'apparitionDissolve', 'clearBellStrike', 'clockPast12', 'lightingC', 'stormFades', 'finalNote:D-11', 'finalNote:D-12', 'caseComplete', 'softBell'];
    const at = order.map((name) => names.indexOf(name));
    assert.deepEqual(at, [...at].sort((x, y) => x - y), `ending order: ${names}`);
    assert.ok(names.indexOf('chosenSlipGlow') >= 0 && names.indexOf('chosenSlipGlow') < names.indexOf('repairResult'), 'the chosen slip glows through the replay');
    assert.equal(renderer.scene.getObjectByName('chosenSlipGlow'), undefined, 'and the glow is gone by the end');
    assert.match(lines(hero, 'deskCard', 'main'), /YOUR REPAIR[\s\S]*2 attempts[\s\S]*1 operation[\s\S]*1 record/);
    // minimal un-obscured durations: dissolution >= 4.5 s, the dawn with the clock and storm >= 3.5 s, the bell's tail rings under it
    assert.ok(DISSOLVE_MS >= 4500 && DISSOLVE_MS <= 6000 && CLEAR_BELL_MS > 1500);
    assert.ok(DAWN_MS >= 3500 && CLOCK_MS >= 3000 && VERIFIED_READ_MS >= 2000 && DAWN_AFTER_BELL_MS < CLEAR_BELL_MS);
    assert.equal(fx.apparition.state, 'dissolved');
    assert.equal(fx.apparition.uniforms.uDissolve.value, 1);
    assert.ok(!fx.apparition.group.visible);
    assert.equal(renderer.scene.getObjectByName('apparitionBurst').material.opacity, 0);
    assert.deepEqual(renderer.calls.filter((c) => c[0] === 'lighting').at(-1), ['lighting', 'C', { durationMs: 3500 }]);
    assert.ok(renderer.scene.getObjectByName('dawnGlow').material.opacity > 0.2);
    assert.deepEqual(room.objects.clock.userData.time, { hours: 0, minutes: 1 });
    assert.equal(hero.objects.striker.position.y, hero.objects.striker.userData.rest.position[1]);
    assert.ok(hero.objects.roomToken.visible); // the one Room_Token stays on the desk; no key returns to the hook
    // one Room_Token with the Original_Receipt, the replay page's single Entry
    const replay = fake.pages().find((p) => fake.kindOf(p) === 'replay');
    const [row] = fake.entries(replay);
    assert.equal(lines(hero, 'roomTokenTag', 'main'), `RECEIPT ${row.receipt}`);
    assert.match(lines(hero, 'pageRight', 'entry1'), new RegExp(`${row.slip}.*RECEIPT ${row.receipt}`));
    assert.equal(lines(hero, 'repairSlipOriginal', 'slipId'), row.slip);
    assert.equal(lines(hero, 'repairSlipOriginal', 'signature'), 'Kiro');
    assert.match(lines(hero, 'pageRight', 'header'), /REPAIR/);
    // the earlier duplicate Entries are still shown, as stored
    const dupPage = fake.pages().find((p) => fake.kindOf(p) === (branch === '4A' ? 'incident' : 'reconstruction'));
    const [a, b] = fake.entries(dupPage);
    assert.match(lines(hero, 'pageLeft', 'entry1'), new RegExp(`${a.slip}.*RECEIPT ${a.receipt}`));
    assert.match(lines(hero, 'pageLeft', 'entry2'), new RegExp(`${b.slip}.*RECEIPT ${b.receipt}`));
    assert.match(lines(hero, 'pageLeft', 'header'), /STILL STORED/);
    assert.match(lines(hero, 'pageLeft', 'warning'), /remember you twice/);
    // the final note is written only now, and nothing says deleted, removed or undone
    assert.ok(drawn.some((t) => t.includes('defeat a ghost')) && drawn.some((t) => t.includes('remembering you twice')));
    for (const text of [...drawn, ...allSurfaceText(hero)]) assert.doesNotMatch(text, FORBIDDEN, text);
    assert.ok(names.includes('slipSign:replay') && names.includes('slipSign:safeRetry'));
    assert.equal(names.filter((n) => n === 'bellStill').length, branch === '4A' ? 2 : 3, 'the Bell_Line fails again in the replay');
    assert.ok(names.includes('deskRewind') && names.includes('guestbookReplayPage'));
    for (const name of ['rewind', 'held-bell', 'verified', 'exorcism']) assert.ok(done.includes(name), `${name} not done: ${done}`);
  });
}

test('REPAIR_DECISION: the Annotated_Slip between the choice slips, the wrong choice warns, the right one reveals D-10 and T-17', async () => {
  const { hero, renderer, fx, clock, fake, director } = setup();
  await runPath(director, [...PATH_4B, 'ACTIVATE_LENS'], { clock, stopAt: ['REPAIR_DECISION'] });
  await flush();
  await fx.idle();
  const o = hero.objects;
  assert.ok(Math.abs(o.annotatedFlip.rotation.z) < 1e-6, 'the Annotated_Slip is face-up');
  assert.ok(Math.abs(o.annotatedSlip.position.x) < 1e-6 && Math.abs(o.annotatedSlip.position.z - 0.105) < 1e-6);
  assert.ok(o.repairSlipNew.visible && o.repairSlipOriginal.visible);
  const rest = (n) => o[n].userData.rest.position;
  for (const n of ['repairSlipNew', 'repairSlipOriginal']) assert.ok(o[n].position.distanceTo(new THREE.Vector3(...rest(n))) < 1e-6, n);
  const reconstruction = fake.pages().find((p) => fake.kindOf(p) === 'reconstruction');
  assert.equal(lines(hero, 'repairSlipOriginal', 'slipId'), fake.entries(reconstruction)[0].slip);
  assert.equal(lines(hero, 'repairSlipNew', 'slipId'), 'FRESH SLIP'); // 10.1's reconstruction slip is reset
  assert.match(lines(hero, 'annotatedSlip', 'main'), /MY SECOND SLIP.*which slip should you use/);
  assert.doesNotMatch(lines(hero, 'annotatedSlip', 'main'), /new slip tells/);
  // T-15
  await runPath(director, ['CHOOSE_CREATE_SLIP'], { clock, stopAt: ['SAFE_REPLAY_PENDING'] });
  await flush();
  await fx.idle();
  assert.ok(fx.log.some((e) => e.effect === 'wrongRepairWarning'));
  assert.match(lines(hero, 'annotatedSlip', 'main'), /A new slip tells the guesthouse/);
  assert.ok(o.repairSlipNew.visible && !fx.log.some((e) => e.effect === 'repairSelected'));
  assert.ok(!renderer.scene.getObjectByName('coldFlush:annotatedSlip'), 'the flush ends');
  assert.ok(!fx.log.some((e) => SUCCESS.includes(e.effect)));
  // T-16
  await runPath(director, ['CHOOSE_REUSE_SLIP'], { clock, stopAt: ['SAFE_REPLAY_PENDING'] });
  await flush();
  await fx.idle();
  assert.match(lines(hero, 'annotatedSlip', 'main'), /Keep the identity of the original operation/);
  assert.match(lines(hero, 'deskCard', 'main'), /IDEMPOTENCY/);
  assert.ok(fx.log.some((e) => e.effect === 'repairSelected'));
  assert.ok(!o.repairSlipNew.visible);
});

test('Held_Bell stays raised while the verifier is slow; no ending effect, no sound', async () => {
  const { hero, fx, clock, fake, director, renderer } = setup();
  fake.inject('verify', 'reply', { delayMs: 5000 });
  await runPath(director, [...PATH_4A, ...REPAIR], { clock, stopAt: ['REPAIR_VERIFICATION_PENDING'] });
  await flush();
  await fx.idle();
  const st = hero.objects.striker;
  assert.ok(fx.log.some((e) => e.effect === 'heldBell'));
  assert.ok(st.position.y > st.userData.rest.position[1] + 0.005, 'striker raised');
  assert.ok(fx.apparition.group.visible && !renderer.calls.some((c) => c[0] === 'lighting' && c[1] === 'C'));
  assert.ok(hero.objects.roomToken.visible); // the one Room_Token (Original_Receipt) is on the desk
  assert.ok(!fx.log.some((e) => SUCCESS.includes(e.effect)));
  await runPath(director, [], { clock, ...END });
  await flush();
  await fx.idle();
  assert.equal(director.state, 'CASE_COMPLETE');
});

test('REPAIR_VERIFICATION_FAILED: the Held_Bell settles without ringing; the apparition and State B stay', async () => {
  const { hero, renderer, room, fx, clock, fake, director } = setup();
  fake.inject('verify', 'verify-failed');
  const clockBefore = { ...room.objects.clock.userData.time };
  await runPath(director, [...PATH_4A, ...REPAIR], { clock, ...END });
  await flush();
  await fx.idle();
  assert.equal(director.state, 'ERROR_RECOVERY');
  const st = hero.objects.striker;
  assert.ok(fx.log.some((e) => e.effect === 'heldBellSettles' && e.event === 'REPAIR_VERIFICATION_FAILED'));
  assert.equal(st.position.y, st.userData.rest.position[1]);
  assert.ok(!fx.log.some((e) => e.effect === 'clearBellStrike'));
  assert.equal(fx.apparition.state, 'manifested');
  assert.ok(fx.apparition.group.visible);
  assert.equal(renderer.calls.filter((c) => c[0] === 'lighting').at(-1)[1], 'B');
  assert.deepEqual(room.objects.clock.userData.time, clockBefore);
  assert.ok(!fx.log.some((e) => SUCCESS.includes(e.effect)));
  assert.equal(renderer.scene.getObjectByName('bellNote'), undefined);
});

test('the verified presentation dissolves nothing and writes no result without REPAIR_VERIFICATION_PASSED', async () => {
  const { renderer, fx } = setup();
  fx.handle({ type: 'state', state: 'REPAIR_VERIFIED' });
  fx.handle({ type: 'presentation', phase: 'start', name: 'verified', state: 'REPAIR_VERIFIED', detail: { counts: { request_attempts: 2, logical_operations: 1, entries: 1 } } });
  await fx.idle();
  assert.deepEqual(fx.log.map((e) => e.effect), ['verifiedBeat']);
  assert.equal(fx.apparition.state, 'hidden');
  assert.equal(renderer.scene.getObjectByName('apparitionBurst'), undefined);
});
test('the exorcism presentation does nothing without REPAIR_VERIFICATION_PASSED', async () => {
  const { renderer, fx } = setup();
  fx.handle({ type: 'state', state: 'EXORCISM' });
  fx.handle({ type: 'presentation', phase: 'start', name: 'exorcism', state: 'EXORCISM' });
  fx.handle({ type: 'line', id: 'D-11', text: 'You didn\'t defeat a ghost.', state: 'EXORCISM' });
  await fx.idle();
  assert.equal(fx.log.length, 0);
  assert.equal(renderer.scene.getObjectByName('bellNote'), undefined);
});
