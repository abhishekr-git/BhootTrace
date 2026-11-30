// Bhoot_Vision (task 10.2; Requirements 18.2–18.5, 18.9–18.11, 26.2). A real Story_Director and the
// fake Desk_Server drive the real vendored Three.js hero objects; the DOM is a minimal stand-in.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { createClock, createFakeApi, runPath, flush } from './support.mjs';
import { createStoryDirector } from '../static/story-director.js';
import { T14_LABELS } from '../static/story-data.js';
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
const { createBhootVision } = await import('../static/bhoot-vision.js');

function canvasStub(width, height) {
  const canvas = { width, height };
  const ctx = {
    createImageData: (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
    putImageData() {}, font: '10px serif', fillStyle: '#000', textAlign: 'left', textBaseline: 'alphabetic',
    measureText: (text) => ({ width: text.length * 6 }), fillText() {}, clearRect() {}, clip() {},
    setTransform() {}, save() {}, restore() {}, translate() {}, rotate() {}, beginPath() {}, rect() {},
  };
  canvas.getContext = () => ctx;
  return canvas;
}
class FakeEl {
  constructor(tag) { this.tag = tag; this.children = []; this.parent = null; this.style = {}; this.attrs = {}; this.textContent = ''; this.listeners = {}; }
  addEventListener(type, fn) { (this.listeners[type] ??= []).push(fn); }
  click() { for (const fn of this.listeners.click ?? []) fn({}); }
  focus() { fakeDocument.activeElement = this; }
  get ownerDocument() { return fakeDocument; }
  appendChild(child) { child.parent = this; this.children.push(child); return child; }
  removeChild(child) { this.children = this.children.filter((c) => c !== child); child.parent = null; }
  remove() { this.parent?.removeChild(this); }
  setAttribute(k, val) { this.attrs[k] = val; }
}
const fakeDocument = { activeElement: null, createElement: (tag) => new FakeEl(tag), createElementNS: (ns, tag) => new FakeEl(tag) };
const walk = (el, out = []) => { out.push(el); el.children.forEach((c) => walk(c, out)); return out; };

function makeScene(preset, options = {}) {
  const textures = createTextureLibrary({ THREE, preset: 'LOW', createCanvas: canvasStub });
  const hero = buildHeroObjects({ THREE, materials: createMaterialLibrary({ THREE, textures }), createCanvas: canvasStub });
  hero.group.updateMatrixWorld(true);
  const camera = new THREE.PerspectiveCamera(26, 1280 / 720, 0.05, 20);
  camera.position.set(-0.42, 1.27, 0.46);
  camera.lookAt(-0.5, 1.0, 0.07);
  camera.updateMatrixWorld(true);
  const container = new FakeEl('div');
  container.clientWidth = 1280; container.clientHeight = 720;
  const vision = createBhootVision({ THREE, hero, camera, container, lowPreset: preset === 'LOW', ...options });
  return { hero, vision, container, camera };
}
const materialMap = (hero) => {
  const map = new Map();
  hero.group.traverse((o) => { if (o.isMesh && !o.userData.visionTemp) map.set(o, o.material); });
  return map;
};
const INCIDENT = [{ type: 'HEALTH_OK' }, { type: 'ASSETS_READY' }, 'ENTER', 'SELECT_SLIP'];
const BRANCH = { '4A': ['CHOOSE_NEW_SLIP'], '4B': ['CHOOSE_CARBON', 'CHOOSE_RECONSTRUCT'] };

async function play(branch, { preset = 'BALANCED', api = (fake) => fake.api } = {}) {
  const clock = createClock();
  const fake = createFakeApi({ clock });
  const director = createStoryDirector({ api: api(fake), clock });
  const { hero, vision, container } = makeScene(preset);
  const before = materialMap(hero);
  const lensBefore = hero.objects.lensRaise.position.toArray();
  const seen = { atRoot: null, atFirst: null, active: [] };
  vision.onDone((name) => queueMicrotask(() => director.dispatch({ type: 'ANIMATION_DONE', name })));
  director.on((m) => {
    vision.handle(m);
    if (m.type === 'state') seen.active.push([m.state, vision.isActive()]);
    if (m.type === 'state' && m.state === 'ROOT_CAUSE_DISCOVERED') { seen.atRoot = vision.report(); seen.rootText = walk(container).map((e) => e.textContent); }
    if (m.type !== 'presentation' || m.phase !== 'start') return;
    if (m.name !== 't14-label') { queueMicrotask(() => director.dispatch({ type: 'ANIMATION_DONE', name: m.name })); return; }
    for (let n = 0; vision.report().busy && n < 100; n += 1) vision.update(0.1);
    if (m.detail.index === 0) {
      let overridden = false;
      hero.objects.slip1.traverse((o) => { if (o.isMesh && (o.material.wireframe || o.children.some((c) => c.userData.visionTemp))) overridden = true; });
      seen.atFirst = overridden;
    }
  });
  await runPath(director, [...INCIDENT, ...BRANCH[branch], 'ACTIVATE_LENS'], { clock, handshake: [], stopAt: ['REPAIR_DECISION', 'ERROR_RECOVERY'] });
  return { fake, director, hero, vision, container, before, lensBefore, seen };
}
test('requestCamera: desk framing, BELL for the bell node, MIRROR for the apparition, desk again afterwards', async () => {
  const calls = [];
  const clock = createClock();
  const fake = createFakeApi({ clock });
  const director = createStoryDirector({ api: fake.api, clock });
  const { vision: wired } = makeScene('BALANCED', { requestCamera: (name) => calls.push(name) });
  wired.onDone((name) => queueMicrotask(() => director.dispatch({ type: 'ANIMATION_DONE', name })));
  director.on((m) => {
    wired.handle(m);
    if (m.type !== 'presentation' || m.phase !== 'start') return;
    if (m.name !== 't14-label') { queueMicrotask(() => director.dispatch({ type: 'ANIMATION_DONE', name: m.name })); return; }
    wired.skip();
  });
  await runPath(director, [...INCIDENT, 'CHOOSE_NEW_SLIP', 'ACTIVATE_LENS'], { clock, handshake: [], stopAt: ['REPAIR_DECISION', 'ERROR_RECOVERY'] });
  assert.equal(director.state, 'REPAIR_DECISION');
  assert.deepEqual(calls, ['BHOOT_VISION_WIDE', 'BELL', 'BHOOT_VISION_WIDE', 'MIRROR', 'BHOOT_VISION_WIDE', 'BHOOT_VISION_WIDE']); // the last: re-framed with the what-if arrow
  wired.dispose();
});

function assertDiscoveries(text, { fake, page, slips, e1, e2 }) {
  assert.match(text[0], new RegExp(`^Your signature was saved\\. \\| Slip ${slips[0]} = the operation's ID · request, event #${eventId(fake, page, 'check-in-received', slips[0])}$`));
  assert.match(text[1], new RegExp(`^The guestbook kept it\\. \\| Entry #${e1.receipt} saved \\(committed to the database\\)$`));
  assert.match(text[2], new RegExp(`^The confirmation never reached you\\. \\| The server's reply was withheld, event #${fake.events(page).find((e) => e.kind === 'reply-withheld').id} — saved ≠ confirmed$`));
  assert.match(text[3], new RegExp(`^A fresh slip means a different operation\\. \\| Slip ${slips[1]} · a new operation ID for the same stay$`));
  assert.match(text[4], new RegExp(`^The second operation made a second record\\. \\| Entry #${e2.receipt} saved$`));
  assert.match(text[5], new RegExp(`^That extra record is the second guest\\. \\| SECOND GUEST = record #${e2.receipt} \\(slip ${slips[1]}\\) — it never arrived, it's only a record$`));
}
const settle = (vision, n = 40) => { for (let i = 0; i < n; i += 1) vision.update(0.1); };
const eventId = (fake, page, kind, slip) => fake.events(page).find((e) => e.kind === kind && e.slip === slip).id;

for (const branch of ['4A', '4B']) {
  test(`${branch}: labels appear in T-14 order with the stored values; originals restored on exit`, async () => {
    const run = await play(branch);
    const { fake, director, vision, hero } = run;
    assert.equal(director.state, 'REPAIR_DECISION');
    const { page, slips } = director.context.duplicate;
    const [e1, e2] = fake.entries(page);
    const shown = run.seen.atRoot.shown;
    assert.deepEqual(shown.map((s) => s.label), T14_LABELS);
    const text = shown.map((s) => s.lines.join(' | '));
    assertDiscoveries(text, { fake, page, slips, e1, e2 });
    assert.equal(run.seen.atFirst, true, 'the first slip is spectral during its reveal');
    assert.ok(run.seen.atRoot.swapped.length > 0);
    assert.ok(run.seen.atRoot.legend.some((t) => t.startsWith('GUESTBOOK = the database')));
    // the plain-language ladder: five statements, each with a shape mark and the real values in small print (steps 1-2 -> 1, 3 -> 2, ...)
    const { ladder, whatIf } = run.seen.atRoot;
    assert.deepEqual(ladder.map((r) => r.text), ['Your first signature was saved.', 'Its confirmation was lost.',
      'A fresh slip started a separate operation.', 'That operation created another record.', 'That record is the ghost.']);
    assert.ok(ladder.every((r) => r.mark.length === 1 && r.small.length > 0));
    assert.ok(ladder[0].small.join(' ').includes(slips[0]) && ladder[0].small.join(' ').includes(`#${e1.receipt}`));
    assert.ok(ladder[2].small.join(' ').includes(slips[1]) && ladder[3].small.join(' ').includes(`#${e2.receipt}`));
    // the what-if beat: the first slip again, recognised by the server, still one record, with the honest caveat
    assert.equal(whatIf.label, 'Same slip again → the server recognises it → still 1 record');
    assert.equal(whatIf.caveat, '…because the server remembers each slip number. Only a server that checks can do this.');
    assert.ok(run.seen.rootText.includes(whatIf.label), 'the label is drawn on screen');
    assert.deepEqual(run.seen.active.find(([s]) => s === 'REPAIR_DECISION'), ['REPAIR_DECISION', false]);
    // exit: nothing is left swapped and the lens is back where it was
    settle(vision);
    assert.equal(vision.isActive(), false);
    for (const [mesh, material] of run.before) assert.equal(mesh.material, material, mesh.name);
    let temps = 0;
    hero.objects.slip1.traverse((o) => { if (o.userData.visionTemp) temps += 1; });
    assert.equal(temps, 0);
    assert.deepEqual(hero.objects.lensRaise.position.toArray().map((x) => +x.toFixed(4)), run.lensBefore.map((x) => +x.toFixed(4)));
    assert.deepEqual(walk(run.container).filter((e) => e.tag === 'div' && e.textContent).length, 0);
    vision.dispose();
  });
}

test('LOW preset: same labels, order and values; wireframe material only', async () => {
  const full = await play('4A');
  const low = await play('4A', { preset: 'LOW' });
  assert.deepEqual(low.seen.atRoot.shown, full.seen.atRoot.shown);
  assert.equal(low.seen.atFirst, true);
  full.vision.dispose();
  low.vision.dispose();
});

test('a missing source is shown as missing and nothing is fabricated', async () => {
  let traces = 0;
  const api = (fake) => ({
    ...fake.api,
    trace: async (page) => {
      const result = await fake.api.trace(page);
      traces += 1;
      return traces === 2 ? { ...result, body: result.body.filter((e) => e.kind !== 'reply-withheld') } : result;
    },
  });
  const run = await play('4A', { api });
  const report = run.vision.report();
  assert.equal(run.director.state, 'ERROR_RECOVERY');
  assert.deepEqual(report.missing, ['CONFIRMATION LOST']);
  assert.deepEqual(report.shown.map((s) => s.label), T14_LABELS.filter((l) => l !== 'CONFIRMATION LOST'));
  assert.deepEqual(report.notes, ['CONFIRMATION LOST — missing source']);
  const everything = report.shown.map((s) => s.lines.join(' ')).join(' ');
  assert.doesNotMatch(everything, /BELL|withheld|MUFFLED/i);
  assert.equal(run.vision.isActive(), true);
  run.vision.dispose();
});

// --- playerPaced: the player inspects each highlighted object; nothing advances on a timer ----------------
// The director here is the default one (the playerPaced director adds gates such as PICK_UP_RECEIVER and
// SKIP_RECORDING owned by another module): only the vision holds back ANIMATION_DONE until the inspection.
async function startPaced({ options = {} } = {}) {
  const clock = createClock();
  const fake = createFakeApi({ clock });
  const director = createStoryDirector({ api: fake.api, clock });
  const { hero, vision, container, camera } = makeScene('BALANCED', { playerPaced: true, ...options });
  const before = materialMap(hero);
  // frame the desk objects so the projected targets are on screen
  const box = new THREE.Box3();
  for (const name of ['slip1', 'guestbook', 'bell', 'slip2']) box.expandByObject(hero.objects[name]);
  const centre = box.getCenter(new THREE.Vector3());
  camera.position.set(centre.x, centre.y + 0.5, centre.z + 1.1);
  camera.lookAt(centre);
  camera.updateMatrixWorld(true);
  vision.onDone((name) => queueMicrotask(() => director.dispatch({ type: 'ANIMATION_DONE', name })));
  director.on((m) => {
    vision.handle(m);
    if (m.type === 'presentation' && m.phase === 'start' && m.name !== 't14-label') {
      queueMicrotask(() => director.dispatch({ type: 'ANIMATION_DONE', name: m.name }));
    }
  });
  const stopAt = ['REPAIR_DECISION', 'ERROR_RECOVERY'];
  await runPath(director, [...INCIDENT, 'CHOOSE_NEW_SLIP', 'ACTIVATE_LENS'], { clock, handshake: [], stopAt });
  const advance = async () => { await flush(); await runPath(director, [], { clock, handshake: [], stopAt }); };
  const frames = (n = 40, dt = 0.1) => { for (let i = 0; i < n; i += 1) vision.update(dt); };
  const buttons = (name) => walk(container).filter((e) => e.tag === 'button' && e.className === name);
  return { clock, fake, director, hero, vision, container, before, advance, frames, buttons };
}

test('playerPaced: the reveal waits for the player, even after ten minutes of fake time', async () => {
  const run = await startPaced();
  const { vision, clock, director } = run;
  run.frames(5);
  assert.deepEqual({ ...vision.waitingFor(), screen: null }, { index: 0, label: 'FIRST SLIP', objectName: 'slip1', phrase: 'the first slip', screen: null });
  assert.equal(vision.report().shown.length, 0);
  clock.advance(10 * 60 * 1000);
  run.frames(600, 1);
  await run.advance();
  assert.equal(vision.waitingFor()?.index, 0);
  assert.equal(vision.report().shown.length, 0);
  assert.notEqual(director.state, 'REPAIR_DECISION');
  const [button] = run.buttons('bv-inspect');
  assert.equal(button.textContent, 'Inspect: the first slip');
  assert.equal(button.tag, 'button');
  assert.equal(run.buttons('bv-quicktour').length, 1);
  // a click elsewhere does nothing (a gentle re-pulse only)
  assert.equal(vision.inspectAt(3, 3), false);
  assert.equal(vision.waitingFor()?.index, 0);
  assert.equal(vision.report().shown.length, 0);
  vision.dispose();
});

for (const branch of ['click', 'button']) {
  test(`playerPaced: inspecting each object by ${branch} reveals the six discoveries in order with the fake's values`, async () => {
    const run = await startPaced();
    const { vision, fake, director } = run;
    const seenWaiting = [];
    let atRoot = null;
    director.on((m) => { if (m.type === 'state' && m.state === 'ROOT_CAUSE_DISCOVERED') atRoot = vision.report(); });
    for (let n = 0; n < 20 && vision.waitingFor(); n += 1) {
      run.frames(5);
      const waiting = vision.waitingFor();
      seenWaiting.push(waiting.label);
      assert.equal(vision.report().shown.length, waiting.index, 'nothing is revealed before its inspection');
      if (branch === 'click') {
        assert.equal(vision.inspectAt(-5000, -5000), false, 'a miss never inspects');
        assert.equal(vision.waitingFor().index, waiting.index);
        if (waiting.screen) assert.equal(vision.inspectAt(waiting.screen.x, waiting.screen.y), true);
        else { // off the frame (no camera moves in this test): screen is null and the Inspect button is the way
          assert.equal(waiting.objectName, 'apparition');
          run.buttons('bv-inspect')[0].click();
        }
      } else {
        const [button] = run.buttons('bv-inspect');
        assert.ok(button.textContent.startsWith('Inspect: '));
        button.click();
      }
      assert.equal(vision.waitingFor(), null);
      assert.equal(vision.report().shown.length, waiting.index + 1, 'the discovery shows at once');
      run.frames(40);
      await run.advance();
    }
    assert.deepEqual(seenWaiting, T14_LABELS);
    assert.equal(director.state, 'REPAIR_DECISION');
    const { page, slips } = director.context.duplicate;
    const [e1, e2] = fake.entries(page);
    const shown = atRoot.shown;
    assert.deepEqual(shown.map((s) => s.label), T14_LABELS);
    assertDiscoveries(shown.map((s) => s.lines.join(' | ')), { fake, page, slips, e1, e2 });
    vision.dispose();
  });
}

test('playerPaced: Quick tour reveals the remaining steps in order; the legend card follows the last one', async () => {
  const run = await startPaced();
  const { vision, director } = run;
  run.frames(5);
  run.buttons('bv-inspect')[0].click(); // the player inspects the first slip, then takes the quick tour
  run.frames(40);
  await run.advance();
  assert.equal(vision.waitingFor().index, 1);
  const [tour] = run.buttons('bv-quicktour');
  assert.equal(tour.textContent, 'Quick tour');
  let atRoot = null;
  director.on((m) => { if (m.type === 'state' && m.state === 'ROOT_CAUSE_DISCOVERED') atRoot = vision.report(); });
  tour.click();
  for (let n = 0; n < 60 && director.state !== 'REPAIR_DECISION'; n += 1) {
    run.frames(10, 0.5);
    await run.advance();
  }
  assert.equal(director.state, 'REPAIR_DECISION');
  assert.deepEqual(atRoot.shown.map((s) => s.label), T14_LABELS);
  assert.equal(atRoot.quick, true);
  assert.equal(atRoot.legend.at(-1), 'Same stay, two operation IDs → two records.');
  assert.ok(atRoot.legend[0].startsWith('GUESTBOOK = the database'));
  vision.dispose();
});

test('playerPaced: skip() inspects a waiting step and finishes it; the card stays until the vision exits', async () => {
  const run = await startPaced();
  const { vision, director } = run;
  run.frames(5);
  vision.skip();
  assert.equal(vision.waitingFor(), null);
  assert.deepEqual(vision.report().shown.map((s) => s.label), [T14_LABELS[0]]);
  await run.advance();
  assert.equal(vision.waitingFor()?.index, 1);
  for (let n = 0; n < 12 && vision.waitingFor(); n += 1) { vision.skip(); await run.advance(); }
  assert.equal(director.state, 'REPAIR_DECISION');
  vision.dispose();
});

test('default mode (no playerPaced): no inspect buttons, no waiting, the reveal runs on its own', async () => {
  const run = await play('4A');
  assert.equal(run.vision.waitingFor(), null);
  assert.equal(run.vision.inspectAt(10, 10), false);
  assert.equal(walk(run.container).filter((e) => e.tag === 'button').length, 0);
  assert.equal(run.director.state, 'REPAIR_DECISION');
  run.vision.dispose();
});

test('playerPaced: when the director moves on before an inspection, the missed step is shown as seen', async () => {
  const run = await startPaced();
  const { vision, director } = run;
  run.frames(5);
  const labels = director.records.find((r) => r.type === 'story-event' && r.name === 'BHOOT_VISION_ACTIVATED').labels;
  vision.handle({ type: 'presentation', name: 't14-label', phase: 'start', detail: labels[1] });
  assert.equal(vision.waitingFor().index, 1);
  assert.deepEqual(vision.report().shown.map((s) => s.index), [0]);
  vision.dispose();
});
