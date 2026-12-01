// Tests for the Camera_Director (task 8.6; Requirements 31.1–31.5, 40.6, 58.6).
// Pure math runs as-is; the room, hero objects and the frustum checks use the real
// vendored Three.js (a resolve hook maps 'three' as in textures.test.mjs) with a
// minimal 2D-canvas stand-in, since Node has no <canvas>.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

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
const { STORY_STATES, STATE_DEFINITIONS, PATHS } = await import('../static/story-data.js');
const cd = await import('../static/camera-director.js');
const { ANCHORS, ANCHOR_NAMES, ROOM_LIMITS, createCameraDirector, anchorForState, openingDollyPose, normaliseBoxes, boxesContaining, insideRoom } = cd;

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
const hero = buildHeroObjects({ THREE, materials, createCanvas: canvasStub });
const room = buildRoom({ THREE, materials, preset: 'LOW', createCanvas: canvasStub });
// Furniture boxes: every room box and each hero object's box (not their union "all").
const obstacles = [...room.bounds, ...Object.entries(hero.bounds).filter(([k]) => k !== 'all').map(([name, box]) => ({ name: `hero-${name}`, box }))];
const boxes = normaliseBoxes(obstacles);

const W = 1280;
const H = 720;
function camera(pose, aspect = W / H) {
  const c = new THREE.PerspectiveCamera(pose.fov, aspect, 0.05, 30);
  c.position.set(...pose.position);
  c.lookAt(...pose.target);
  c.updateMatrixWorld(true);
  c.updateProjectionMatrix();
  return c;
}
/** Screen-space NDC of a world point (x, y in [−1,1] when on screen; z in (−1,1) in front). */
const ndc = (c, p) => new THREE.Vector3(...p).project(c);
const onScreen = (c, p) => { const v = ndc(c, p); return v.z > -1 && v.z < 1 && Math.abs(v.x) <= 1 && Math.abs(v.y) <= 1; };
function boxCorners(box) {
  const out = [];
  for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) for (const z of [box.min.z, box.max.z]) out.push([x, y, z]);
  return out;
}
/** Run update() in 1/60 s steps until the promise settles; returns elapsed ms. */
async function runToEnd(cam, promise) {
  let settled = null;
  promise.then((r) => { settled = r; });
  let ms = 0;
  for (let i = 0; i < 400 && !settled; i++) { cam.update(1 / 60); ms += 1000 / 60; await Promise.resolve(); }
  await promise;
  return { ms, result: settled };
}
const clean = (p) => insideRoom(p) && boxesContaining(p, boxes).length === 0;

test('the table has the 11 design anchors plus the wide Bhoot_Vision framing, in order inside the room', () => {
  for (const n of ['OPENING', 'DESK', 'TELEPHONE', 'SLIP', 'BELL', 'GUESTBOOK', 'CARBON', 'MIRROR', 'BHOOT_VISION', 'REPAIR', 'RESTORED', 'BHOOT_VISION_WIDE']) {
    assert.ok(ANCHORS[n], n);
  }
  assert.deepEqual(ROOM_LIMITS.min, [-3.3, 0.3, -2.8]);
  assert.deepEqual(ROOM_LIMITS.max, [3.3, 3.2, 2.8]);
});

test('every anchor, and the opening dolly, is inside the room and outside every furniture box', () => {
  for (const n of ANCHOR_NAMES) assert.ok(clean(ANCHORS[n].position), `${n}: ${[...ANCHORS[n].position]} in ${boxesContaining(ANCHORS[n].position, boxes)}`);
  for (let i = 0; i <= 10; i++) assert.ok(clean(openingDollyPose((i / 10) * cd.OPENING_DOLLY_S).position), `dolly ${i}`);
  const cam = createCameraDirector({ obstacles });
  assert.deepEqual(cam.report().invalid, []);
  assert.ok(cam.report().obstacles >= 20);
});

test('10 sampled points of every 4A/4B consecutive-anchor transition (and every anchor pair) are clean', () => {
  const cam = createCameraDirector({ obstacles });
  const pairs = new Set();
  for (const route of [PATHS['4A'], PATHS['4B']]) {
    for (let i = 1; i < route.length; i++) {
      const from = anchorForState(route[i - 1], { current: 'DESK' });
      const to = anchorForState(route[i], { current: 'DESK' });
      if (from && to && from !== to) pairs.add(`${from}>${to}`);
    }
  }
  assert.ok(pairs.size >= 10, `${pairs.size} pairs`);
  for (const a of ANCHOR_NAMES) for (const b of ANCHOR_NAMES) if (a !== b) pairs.add(`${a}>${b}`);
  for (const pair of pairs) {
    const [from, to] = pair.split('>');
    const pts = cam.samplePath(from, to, 10);
    assert.equal(pts.length, 10);
    pts.forEach((p, i) => assert.ok(clean(p), `${pair} sample ${i}: ${p.map((v) => v.toFixed(2))} ${boxesContaining(p, boxes)}`));
  }
});

test('moves last 0.4–1.2 s with ease-in-out cubic; requested durations are clamped', async () => {
  assert.equal(cd.easeInOutCubic(0), 0);
  assert.equal(cd.easeInOutCubic(1), 1);
  assert.ok(Math.abs(cd.easeInOutCubic(0.5) - 0.5) < 1e-12);
  assert.ok(cd.easeInOutCubic(0.25) < 0.25 && cd.easeInOutCubic(0.75) > 0.75);
  for (const name of ANCHOR_NAMES) {
    const cam = createCameraDirector({ obstacles });
    await cam.moveTo('DESK', { reducedMotion: true });
    const { ms, result } = await runToEnd(cam, cam.moveTo(name));
    if (name === 'DESK') continue;
    assert.ok(ms >= 400 - 17 && ms <= 1200 + 17, `${name}: ${ms.toFixed(0)} ms`);
    assert.deepEqual(result, { anchor: name, completed: true, skipped: false });
    assert.deepEqual(cam.pose().position, [...ANCHORS[name].position]);
    assert.equal(cam.report().lastTransition.kind, 'ease');
  }
  for (const [asked, want] of [[50, 400], [5000, 1200], [700, 700]]) {
    const cam = createCameraDirector({ obstacles });
    cam.moveTo('DESK', { reducedMotion: true });
    cam.moveTo('CARBON', { durationMs: asked });
    assert.equal(cam.report().lastTransition.durationMs, want);
  }
  // Mid-move poses stay between the two anchors and inside the room.
  const cam = createCameraDirector({ obstacles });
  cam.moveTo('DESK', { reducedMotion: true });
  cam.moveTo('MIRROR');
  const mid = cam.update(0.5);
  assert.equal(mid.moving, true);
  assert.ok(mid.position[0] > ANCHORS.DESK.position[0] && mid.position[0] < ANCHORS.MIRROR.position[0]);
});

test('Reduced_Motion cuts at once (≤ 0.3 s, no dolly, no shake or bob)', async () => {
  const cam = createCameraDirector({ obstacles, reducedMotion: true });
  const result = await cam.moveTo('TELEPHONE');
  assert.deepEqual(cam.pose().position, [...ANCHORS.TELEPHONE.position]);
  assert.equal(result.completed, true);
  const t = cam.report().lastTransition;
  assert.ok(t.durationMs <= 300 && t.reducedMotion === true, JSON.stringify(t));
  const before = cam.pose();
  for (let i = 0; i < 60; i++) cam.update(1 / 60);
  assert.deepEqual(cam.pose().position, before.position, 'no bob while holding');
  cam.startOpeningDolly({ reducedMotion: true });
  const p0 = cam.update(0).position;
  assert.deepEqual(cam.update(30).position, p0, 'no dolly under Reduced_Motion');
});

test('the opening dolly is slow, stays in the room and holds at its end', () => {
  const cam = createCameraDirector({ obstacles });
  cam.startOpeningDolly();
  const start = cam.update(0).position;
  const later = cam.update(2).position;
  const moved = Math.hypot(...later.map((v, i) => v - start[i]));
  assert.ok(moved > 0 && moved < 0.2, `moved ${moved} m in 2 s`);
  const end = cam.update(100).position;
  assert.deepEqual(end, [...cd.OPENING_DOLLY_END.position]);
  assert.deepEqual(cam.update(5).position, end);
});

test('skip() jumps to the destination at once and settles the move without side effects', async () => {
  const cam = createCameraDirector({ obstacles });
  cam.moveTo('DESK', { reducedMotion: true });
  const p = cam.moveTo('RESTORED');
  cam.update(0.1);
  assert.equal(cam.pose().moving, true);
  const pose = cam.skip();
  assert.deepEqual(pose.position, [...ANCHORS.RESTORED.position]);
  assert.deepEqual(pose.target, [...ANCHORS.RESTORED.target]);
  assert.equal(pose.moving, false);
  assert.deepEqual(await p, { anchor: 'RESTORED', completed: true, skipped: true });
  assert.equal(cam.report().lastTransition.skipped, true);
  assert.deepEqual(cam.skip().position, [...ANCHORS.RESTORED.position]); // nothing running: harmless
});

test('a newer move replaces a running one; an unknown anchor throws', async () => {
  const cam = createCameraDirector({ obstacles });
  cam.moveTo('DESK', { reducedMotion: true });
  const first = cam.moveTo('MIRROR');
  cam.update(0.2);
  const second = cam.moveTo('SLIP');
  assert.equal((await first).completed, false);
  const { result } = await runToEnd(cam, second);
  assert.equal(result.completed, true);
  assert.throws(() => cam.moveTo('NOPE'), RangeError);
});

test('a path through furniture uses its hand-placed waypoint, or degrades to a cut', async () => {
  const wall = { name: 'test-block', box: { min: [-0.1, 1.3, 0.5], max: [0.1, 1.5, 0.7] } };
  const via = { 'TELEPHONE>BELL': [[-0.1, 1.9, 0.6]] };
  const blocked = createCameraDirector({ obstacles: [wall] });
  await blocked.moveTo('TELEPHONE', { reducedMotion: true });
  await blocked.moveTo('BELL');
  assert.match(blocked.report().lastTransition.kind, /blocked/);
  assert.deepEqual(blocked.pose().position, [...ANCHORS.BELL.position]);
  for (const [from, to] of [['TELEPHONE', 'BELL'], ['BELL', 'TELEPHONE']]) {
    const cam = createCameraDirector({ obstacles: [wall], waypoints: via });
    await cam.moveTo(from, { reducedMotion: true });
    const run = cam.moveTo(to);
    assert.equal(cam.report().lastTransition.waypoints, 1);
    assert.equal(cam.report().lastTransition.kind, 'ease');
    cam.samplePath(from, to, 10).forEach((p) => assert.equal(boxesContaining(p, normaliseBoxes([wall])).length, 0));
    await runToEnd(cam, run);
    assert.deepEqual(cam.pose().position, [...ANCHORS[to].position]);
  }
});

test('anchorForState maps every Story_State from STATE_DEFINITIONS[].camera', () => {
  for (const state of STORY_STATES) {
    const def = STATE_DEFINITIONS[state];
    assert.ok(def, state);
    if (def.camera === 'HOLD') {
      assert.equal(anchorForState(state), null);
      assert.equal(anchorForState(state, { current: 'BELL' }), 'BELL');
    } else {
      assert.equal(anchorForState(state), def.camera, state);
      assert.ok(ANCHORS[anchorForState(state)], state);
    }
  }
  assert.equal(anchorForState('CHECK_IN_READY', { focus: true }), 'SLIP');
  assert.equal(anchorForState('CHECK_IN_READY'), 'DESK');
  assert.equal(anchorForState('REALITY_REVEAL', { wide: true }), 'BHOOT_VISION_WIDE');
  assert.equal(anchorForState('NOT_A_STATE'), null);
});

test('RETRY_DECISION frames the silent bell and both choice targets', () => {
  const anchor = ANCHORS[anchorForState('RETRY_DECISION')];
  const c = camera({ position: [...anchor.position], target: [...anchor.target], fov: anchor.fov });
  const bell = hero.bounds.bell;
  for (const p of boxCorners(bell)) assert.ok(onScreen(c, p), `bell corner ${p}`);
  for (const event of ['CHOOSE_NEW_SLIP', 'CHOOSE_CARBON']) {
    const hits = hero.hits.filter((h) => h.userData.interaction === event);
    assert.ok(hits.length > 0, event);
    for (const h of hits) {
      hero.group.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(h, true);
      for (const p of boxCorners(box)) assert.ok(onScreen(c, p), `${event} ${h.userData.target} corner ${p}`);
    }
  }
  for (const name of ['freshSlipPad', 'carbon']) for (const p of boxCorners(hero.bounds[name])) assert.ok(onScreen(c, p), name);
});

test('the opening composition keeps lamp, desk, window, mirror hint, clock, lantern and key hook in frame over 3 depth layers', () => {
  const key = [
    ['lamp', [0.45, 2.3, -0.7], 'mid'], ['chair', [0, 0.9, -1.05], 'mid'], ['desk', [0, 1.0, -0.2], 'near'],
    ['window', [0, 1.6, -2.98], 'far'], ['mirror', [3.44, 1.6, -0.6], 'mid'], ['clock', [1.9, 2.25, -3], 'far'],
    ['lantern', [-1.95, 0.7, -2.6], 'far'], ['hook', [-2.05, 1.7, -3], 'far'],
  ];
  for (const t of [0, 6, 12, 18, cd.OPENING_DOLLY_S]) {
    const c = camera({ ...openingDollyPose(t), fov: ANCHORS.OPENING.fov });
    const layers = new Set();
    for (const [name, p, layer] of key) {
      assert.ok(onScreen(c, p), `${name} at t=${t}: ${ndc(c, p).toArray().map((v) => v.toFixed(2))}`);
      layers.add(layer);
    }
    assert.ok(layers.size >= 3);
  }
});

test('ARRIVAL moves toward the telephone within 0.4–1.2 s', async () => {
  const cam = createCameraDirector({ obstacles });
  cam.startOpeningDolly();
  const phone = [-0.9, 1.15, -0.15];
  const d0 = Math.hypot(...cam.pose().position.map((v, i) => v - phone[i]));
  const { ms } = await runToEnd(cam, cam.moveTo(anchorForState('ARRIVAL')));
  const d1 = Math.hypot(...cam.pose().position.map((v, i) => v - phone[i]));
  assert.ok(d1 < d0 && ms >= 383 && ms <= 1217, `${d0} → ${d1} in ${ms}`);
});

test('evidence text is large enough at the evidence poses (em height at 1280×720)', () => {
  const rows = hero.legibility({
    anchors: ANCHORS,
    surfacesByAnchor: {
      SLIP: ['slip1', 'slip2'], GUESTBOOK: ['pageLeft', 'pageRight'], CARBON: ['carbon'],
      TELEPHONE: ['telephoneNote'], BHOOT_VISION: ['lensNote', 'lensEngraving'],
    },
  });
  // emPx is the line's font size in screen pixels (cap height ≈ 0.7 em). Target ≥16 px for the key lines.
  // Limitations: slip body text ("main") reaches 12 px; the lens note 14 px; the lens engraving (a 7 cm
  // lens) stays small by design and is checked only for being in frame.
  const need = [
    ['SLIP', ['slip1', 'slip2'], ['slipId', 'signature'], 16],
    ['SLIP', ['slip1', 'slip2'], ['main'], 12],
    // Only pageRight carries the two entries and D-03; the GUESTBOOK pose is shifted right so the landing key (x 0.3) is in frame too.
    ['GUESTBOOK', ['pageRight'], ['entry1', 'entry2', 'warning'], 16],
    ['CARBON', ['carbon'], ['entries', 'main'], 16],
    ['TELEPHONE', ['telephoneNote'], ['main'], 16],
    ['BHOOT_VISION', ['lensNote'], ['main'], 14],
  ];
  for (const [anchor, surfaces, blocks, min] of need) {
    for (const s of surfaces) for (const b of blocks) {
      const r = rows.find((x) => x.anchor === anchor && x.surface === s && x.block === b);
      assert.ok(r, `${anchor} ${s} ${b} measured`);
      assert.ok(r.inView, `${anchor} ${s} ${b} in view`);
      assert.ok(r.emPx >= min, `${anchor} ${s} ${b}: ${r.emPx.toFixed(1)} px < ${min}`);
    }
  }
  assert.ok(rows.filter((r) => r.surface === 'lensEngraving').every((r) => r.inView));
});

test('the choice targets stay in view and tappable at the poses that offer them', () => {
  const rows = hero.hitReport({ anchors: ANCHORS });
  for (const r of rows.filter((x) => ['TELEPHONE', 'SLIP', 'BELL', 'CARBON', 'BHOOT_VISION', 'REPAIR'].includes(x.anchor))) {
    assert.ok(r.inView, `${r.interaction} from ${r.anchor}`);
  }
  const slip = rows.find((r) => r.interaction === 'SELECT_SLIP' && r.anchor === 'SLIP');
  assert.ok(slip.widthPx >= 44 && slip.heightPx >= 44, JSON.stringify(slip));
  for (const event of ['CHOOSE_NEW_SLIP', 'CHOOSE_CARBON']) {
    const r = rows.find((x) => x.interaction === event && x.anchor === 'BELL');
    assert.ok(r.widthPx >= 44 && r.heightPx >= 44, JSON.stringify(r));
  }
});

test('report() returns the anchors and the last transition', async () => {
  const cam = createCameraDirector({ obstacles });
  assert.equal(cam.report().lastTransition, null);
  await cam.moveTo('GUESTBOOK', { reducedMotion: true });
  const r = cam.report();
  assert.equal(Object.keys(r.anchors).length, ANCHOR_NAMES.length);
  assert.equal(r.lastTransition.to, 'GUESTBOOK');
  assert.equal(r.current.anchor, 'GUESTBOOK');
});

// --- portrait compensation (owner feedback: the bell was cut off on phones) ---------------------

test('portraitPose: unchanged at 16:9, keeps the designed horizontal FOV on a phone, stays in the room', async () => {
  const { portraitPose, ANCHORS, ANCHOR_NAMES, ROOM_LIMITS, PORTRAIT_FOV_LIMIT, DESIGN_ASPECT } = await import('../static/camera-director.js');
  const hfov = (fov, aspect) => 2 * Math.atan(Math.tan((fov * Math.PI) / 360) * aspect);
  for (const name of ANCHOR_NAMES) {
    const a = ANCHORS[name];
    const wide = portraitPose(a, DESIGN_ASPECT);
    assert.deepEqual([wide.position, wide.fov], [a.position, a.fov], name);
    const phone = portraitPose(a, 390 / 844);
    assert.ok(phone.fov >= a.fov && phone.fov <= PORTRAIT_FOV_LIMIT + 1e-9, name);
    // the horizontal FOV seen from the designed distance is kept: a wider angle or a camera moved back
    const d0 = Math.hypot(...a.position.map((v, i) => v - a.target[i]));
    const d1 = Math.hypot(...phone.position.map((v, i) => v - a.target[i]));
    const designedWidth = d0 * Math.tan(hfov(a.fov, DESIGN_ASPECT) / 2);
    const phoneWidth = d1 * Math.tan(hfov(phone.fov, 390 / 844) / 2);
    if (phone.position.some((v, i) => v === ROOM_LIMITS.min[i] || v === ROOM_LIMITS.max[i])) continue; // pulled back to a room wall (the far OPENING view): best effort
    assert.ok(phoneWidth >= designedWidth * 0.97, `${name}: ${phoneWidth} < ${designedWidth}`);
    for (let i = 0; i < 3; i++) assert.ok(phone.position[i] >= ROOM_LIMITS.min[i] && phone.position[i] <= ROOM_LIMITS.max[i], name);
  }
});

// --- the blend the renderer frames a narrow window with (mobile pass 2) ---------------------------------------
test('pose().blend names the anchors a pose lies between: { to } once arrived, { from, to, t } while moving', async () => {
  const { createCameraDirector } = await import('../static/camera-director.js');
  const cam = createCameraDirector({});
  cam.startOpeningDolly({ reducedMotion: true });
  assert.deepEqual(cam.pose().blend, { to: 'OPENING' });
  cam.moveTo('DESK');
  const early = cam.update(0.2).blend;
  assert.equal(early.from, 'OPENING');
  assert.equal(early.to, 'DESK');
  assert.ok(early.t > 0 && early.t < 1, String(early.t));
  const later = cam.update(0.3).blend;
  assert.ok(later.t > early.t);
  cam.update(5);
  assert.deepEqual(cam.pose().blend, { to: 'DESK' });
  cam.moveTo('BELL', { reducedMotion: true }); // a cut
  assert.deepEqual(cam.pose().blend, { to: 'BELL' });
});
