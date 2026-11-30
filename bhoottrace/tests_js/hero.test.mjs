// Tests for the Hero_Objects and Investigator media (task 8.4; Requirements 4.3,
// 28.2, 28.9, 33.2, 54.2, 60.1, 60.5, 60.7). The geometry is built with the real
// vendored Three.js: a resolve hook maps the import-map specifier 'three' to
// static/vendor/three/three.module.js (as in textures.test.mjs). Node has no
// <canvas>, so a stand-in 2D context stores the texture pixels it is given and
// records every fillText call; the browser check covers real canvases and WebGL.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { PACED_INTERACTIONS, STATE_DEFINITIONS, SCRIPT_LINES } from '../static/story-data.js';
import { createRng } from './support.mjs';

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
const {
  buildHeroObjects, REFERENCE_DIMENSIONS, DESK_TOP_Y, DESK_TOP_FOOTPRINT, HERO_INTERACTIONS, HERO_LAYOUT,
} = await import('../static/geometry/hero.js');

// --- a 2D canvas stand-in -----------------------------------------------------

/** Canvas stand-in: texture pixels via putImageData; text calls recorded in canvas.calls. */
function canvasStub(width, height) {
  const canvas = { width, height, calls: [] };
  let font = '10px serif';
  const ctx = {
    createImageData: (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
    putImageData(image) { this.image = image; },
    get font() { return font; },
    set font(v) { font = v; },
    fillStyle: '#000',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    measureText: (text) => ({ width: text.length * Number(/([\d.]+)px/.exec(font)[1]) * 0.55 }),
    fillText: (text, x, y) => canvas.calls.push({ op: 'fillText', text, x, y, font }),
    clearRect: () => canvas.calls.push({ op: 'clearRect' }),
    clip: () => canvas.calls.push({ op: 'clip' }),
    setTransform() {}, save() {}, restore() {}, translate() {}, rotate() {}, beginPath() {}, rect() {},
  };
  canvas.getContext = () => ctx;
  return canvas;
}
const texts = (surface) => surface.canvas.calls.filter((c) => c.op === 'fillText').map((c) => c.text);
const resetCalls = (h) => { for (const s of Object.values(h.surfaces)) s.canvas.calls.length = 0; };

function build(preset = 'LOW') {
  const textures = createTextureLibrary({ THREE, preset, createCanvas: canvasStub });
  const materials = createMaterialLibrary({ THREE, textures });
  const hero = buildHeroObjects({ THREE, materials, createCanvas: canvasStub });
  return { hero, materials, textures };
}
const { hero, materials } = build('LOW');

// --- measuring helpers ----------------------------------------------------------

/** Box of a root's visible geometry (no hit boxes, decals or text overlays) in the root's own frame. */
function localBox(root, pick = () => true) {
  root.updateWorldMatrix(true, true);
  const inverse = root.matrixWorld.clone().invert();
  const box = new THREE.Box3();
  const tmp = new THREE.Box3();
  const m = new THREE.Matrix4();
  root.traverse((o) => {
    if (!o.isMesh || o.userData.hit || o.userData.decal || o.userData.overlay || !pick(o)) return;
    o.geometry.computeBoundingBox();
    box.union(tmp.copy(o.geometry.boundingBox).applyMatrix4(m.multiplyMatrices(inverse, o.matrixWorld)));
  });
  assert.ok(!box.isEmpty(), `${root.name}: nothing measured`);
  return box;
}
const sizeOf = (root, pick) => localBox(root, pick).getSize(new THREE.Vector3());
const named = (...names) => (o) => names.includes(o.name);
const TOL = REFERENCE_DIMENSIONS.tolerance;
function near(actual, reference, label) {
  assert.ok(Math.abs(actual - reference) <= reference * TOL,
    `${label}: ${(actual * 100).toFixed(2)} cm is outside ${(reference * 100).toFixed(1)} cm ± ${TOL * 100} %`);
}
function worldBox(root) {
  root.updateWorldMatrix(true, true);
  const box = new THREE.Box3();
  const tmp = new THREE.Box3();
  root.traverse((o) => {
    if (!o.isMesh || o.userData.hit) return;
    o.geometry.computeBoundingBox();
    box.union(tmp.copy(o.geometry.boundingBox).applyMatrix4(o.matrixWorld));
  });
  return box;
}
const isUnder = (o, ancestor) => {
  for (let x = o; x; x = x.parent) if (x === ancestor) return true;
  return false;
};
const shown = (o) => {
  for (let x = o; x; x = x.parent) if (!x.visible && !x.userData.hit) return false;
  return true;
};

const OBJECTS = ['telephone', 'receiver', 'guestbook', 'pageLeft', 'pageRight', 'slip1', 'slip2', 'freshSlipPad', 'carbon', 'pen',
  'bell', 'striker', 'lens', 'lensNote', 'annotatedSlip', 'roomToken', 'repairSlipNew', 'repairSlipOriginal'];
const PARTS = { telephoneBody: 'telephone', receiver: 'telephone', carbonHinge: 'carbon', striker: 'bell', lensRaise: 'lens', lensInnerRing: 'lens',
  lensNoteFlip: 'lensNote', annotatedFlip: 'annotatedSlip', pageTurn: 'guestbook', penBody: 'pen', pageLeft: 'guestbook', pageRight: 'guestbook' };
const SURFACES = ['slip1', 'slip2', 'repairSlipNew', 'repairSlipOriginal', 'annotatedSlip', 'carbon', 'pageLeft', 'pageRight',
  'lensNote', 'lensEngraving', 'roomTokenTag', 'telephoneNote', 'deskCard'];

// --- tests ------------------------------------------------------------------------

test('builds every Hero_Object, animatable part and text surface named in the API', () => {
  for (const name of OBJECTS) assert.ok(hero.objects[name]?.isObject3D, `objects.${name}`);
  for (const [part, owner] of Object.entries(PARTS)) {
    assert.ok(hero.objects[part]?.isObject3D, `objects.${part}`);
    assert.equal(hero.objects[owner].getObjectByName(part), hero.objects[part], `${part} is a named child of ${owner}`);
  }
  assert.deepEqual(Object.keys(hero.surfaces).sort(), [...SURFACES].sort());
  for (const name of Object.keys(HERO_LAYOUT)) assert.ok(isUnder(hero.objects[name], hero.group), `${name} is in the group`);
  assert.ok(hero.bounds.all.isBox3 && !hero.bounds.all.isEmpty());
  assert.equal(hero.preset, 'LOW');
});

test('Table 10 sizes are within ±15 % and paper is modelled 0.3–1 mm thick', () => {
  const o = hero.objects;
  const R = REFERENCE_DIMENSIONS;
  const book = sizeOf(o.guestbook);
  near(book.x, R.guestbook.spreadWidth, 'guestbook open spread width');
  near(book.z, R.guestbook.spreadDepth, 'guestbook open spread depth');
  near(2 * localBox(o.guestbook, named('guestbook:pageBlocks')).max.y, R.guestbook.closedThickness, 'guestbook closed thickness');
  for (const slip of ['slip1', 'slip2', 'repairSlipNew', 'repairSlipOriginal', 'annotatedSlip', 'freshSlipPad']) {
    const s = sizeOf(o[slip], named(`${slip}:paper`));
    near(s.x, R.slip.width, `${slip} width`);
    near(s.z, R.slip.depth, `${slip} depth`);
  }
  const carbon = sizeOf(o.carbon, named('carbon:paper'));
  near(carbon.x, R.carbon.width, 'carbon width');
  near(carbon.z, R.carbon.depth, 'carbon depth');
  const bell = sizeOf(o.bell);
  near(bell.x, R.bell.baseDiameter, 'bell base diameter');
  near(bell.y, R.bell.height, 'bell height with the striker');
  near(sizeOf(o.telephone).y, R.telephone.height, 'telephone height');
  const base = sizeOf(o.telephone, named('telephone:base'));
  near(base.x, R.telephone.baseDiameter, 'telephone base diameter (x)');
  near(base.z, R.telephone.baseDiameter, 'telephone base diameter (z)');
  near(sizeOf(o.lens, named('lens:glass')).x, R.lens.glassDiameter, 'lens glass diameter');
  near(sizeOf(o.lensRaise).x, R.lens.length, 'lens length with the handle');
  const pen = sizeOf(o.penBody);
  near(pen.x, R.pen.length, 'pen length');
  near(pen.y, R.pen.diameter, 'pen diameter');
  near(sizeOf(o.roomToken, named('roomToken:key')).x, R.roomToken.keyLength, 'room key length');
  near(sizeOf(o.roomToken, named('roomToken:tag')).x, R.roomToken.tagLength, 'room key tag length');

  let sheets = 0;
  hero.group.traverse((m) => {
    if (m.userData.paperThickness === undefined || !m.isMesh) return;
    sheets++;
    const t = m.userData.paperThickness;
    const [lo, hi] = R.slip.thickness;
    assert.ok(t >= lo && t <= hi, `${m.name}: ${t * 1000} mm`);
    const modelled = m.geometry.parameters?.height ?? sizeOf(m).y; // thin boxes, or the extruded tags
    assert.ok(Math.abs(modelled - t) < 1e-6, `${m.name}: geometry is ${modelled * 1000} mm thick`);
  });
  assert.ok(sheets >= 12, `${sheets} paper sheets measured`);
  // A slight rest bend: slip edges lift about a millimetre above the centre.
  const slip = hero.sheets.slip1;
  assert.ok(slip.bend().amount > 0 && slip.bend().amount <= 0.002, 'slip1 has a slight bend');
});

test('every object rests on the desk top (Y = 1.00) within 1 cm and inside its footprint', () => {
  const F = DESK_TOP_FOOTPRINT;
  for (const name of Object.keys(HERO_LAYOUT)) {
    const box = worldBox(hero.objects[name]);
    assert.ok(box.min.y >= DESK_TOP_Y - 1e-4 && box.min.y <= DESK_TOP_Y + 0.01, `${name} bottom at y = ${box.min.y.toFixed(4)}`);
    assert.ok(box.min.x >= F.minX && box.max.x <= F.maxX && box.min.z >= F.minZ && box.max.z <= F.maxZ,
      `${name} footprint x ${box.min.x.toFixed(3)}..${box.max.x.toFixed(3)} z ${box.min.z.toFixed(3)}..${box.max.z.toFixed(3)}`);
  }
  // Left to right as design §2.2: telephone, lens and note, guestbook centre, slip/pen, bell.
  const x = (n) => hero.objects[n].position.x;
  assert.ok(x('telephone') < x('lens') && x('lens') < x('guestbook') && x('guestbook') < x('pen') && x('pen') < x('bell'));
  assert.ok(Math.abs(x('guestbook')) < 0.01 && Math.abs(x('slip1')) < 0.01, 'guestbook and slip are central');
  // The Room_Token starts hidden at its landing spot; it falls from the empty hook.
  assert.equal(hero.objects.roomToken.visible, false);
  assert.deepEqual(hero.objects.roomToken.userData.dropFrom, [-2.05, 1.7, -2.95]);
});

test('every interactive object has an invisible, raycastable hit mesh named with a story-data event', () => {
  const events = new Set();
  for (const state of Object.values(STATE_DEFINITIONS)) for (const i of state.interactions) events.add(i.event);
  for (const items of Object.values(PACED_INTERACTIONS)) for (const i of items) events.add(i.event);
  assert.ok(hero.hits.length >= Object.keys(HERO_INTERACTIONS).length);
  for (const h of hero.hits) {
    assert.ok(events.has(h.userData.interaction), `${h.name}: ${h.userData.interaction} is a story-data interaction`);
    assert.equal(h.visible, false, `${h.name} is invisible`);
    assert.equal(h.material.visible, false);
    assert.ok(isUnder(h, hero.objects[h.userData.target]), `${h.name} belongs to ${h.userData.target}`);
  }
  for (const [event, target] of Object.entries(HERO_INTERACTIONS)) {
    assert.ok(hero.hits.some((h) => h.userData.interaction === event && isUnder(h, hero.objects[target])), `${event} on ${target}`);
  }
  // Moving parts carry their hits: the lens hit rides lensRaise, the reconstruct hit the carbon hinge.
  assert.ok(hero.hits.some((h) => h.userData.interaction === 'ACTIVATE_LENS' && isUnder(h, hero.objects.lensRaise)));
  assert.ok(hero.hits.some((h) => h.userData.interaction === 'CHOOSE_RECONSTRUCT' && isUnder(h, hero.objects.carbonHinge)));

  // A ray straight down onto the slip picks SELECT_SLIP although the hit box is invisible.
  const ray = new THREE.Raycaster(new THREE.Vector3(0, 1.6, 0.07), new THREE.Vector3(0, -1, 0));
  const picked = ray.intersectObjects(hero.activeHits(['SELECT_SLIP']), false);
  assert.equal(picked[0]?.object.userData.interaction, 'SELECT_SLIP');
  // Hidden objects offer no hit until shown: the repair slips appear in REPAIR_DECISION.
  const active = hero.activeHits().map((h) => h.userData.interaction);
  assert.ok(!active.includes('CHOOSE_CREATE_SLIP') && !active.includes('CHOOSE_REUSE_SLIP'));
  assert.ok(active.includes('SELECT_SLIP') && active.includes('ACTIVATE_LENS') && active.includes('CHOOSE_CARBON'));
  // The hit report measures every hit from its anchors.
  const rows = hero.hitReport();
  for (const h of hero.hits) assert.ok(rows.some((r) => r.interaction === h.userData.interaction), h.name);
  const slipAtSlip = rows.find((r) => r.interaction === 'SELECT_SLIP' && r.anchor === 'SLIP');
  assert.ok(slipAtSlip.widthPx >= 44 && slipAtSlip.heightPx >= 44, JSON.stringify(slipAtSlip));
});

test('surfaces start blank and every Table 5 medium is in place but unreadable', () => {
  for (const [name, s] of Object.entries(hero.surfaces)) {
    assert.equal(s.isBlank(), true, `${name} is blank`);
    assert.deepEqual(s.drawn(), [], `${name} drew nothing`);
    assert.deepEqual(texts(s), [], `${name}: no fillText at build time`);
    assert.ok(s.canvas.calls.some((c) => c.op === 'clearRect'), `${name} was cleared`);
  }
  const o = hero.objects;
  for (const name of ['telephone', 'guestbook', 'carbon', 'lens', 'lensNote', 'annotatedSlip', 'bell']) {
    assert.ok(shown(o[name]), `${name} (${o[name].userData.medium}) is in the opening composition`);
  }
  // Face-down media: the written side faces the desk.
  assert.ok(Math.abs(o.lensNoteFlip.rotation.z - Math.PI) < 1e-9 && Math.abs(o.annotatedFlip.rotation.z - Math.PI) < 1e-9);
  for (const name of ['lensNote', 'annotatedSlip', 'carbon']) {
    assert.ok(hero.surfaces[name].uvToWorld(0.5, 0.5).normal.y < -0.9, `${name} text side faces down`);
  }
  const rows = hero.legibility();
  for (const name of ['lensNote', 'annotatedSlip', 'carbon']) {
    assert.ok(rows.filter((r) => r.surface === name).every((r) => !r.facing && r.text === null), `${name} unreadable from its anchor`);
  }
  assert.ok(rows.some((r) => r.anchor === 'SLIP' && r.surface === 'slip1' && r.block === 'slipId'));
  assert.ok(rows.some((r) => r.anchor === 'CARBON' && r.surface === 'carbon'));
});

test('setText draws only the given strings, wraps by splitting at spaces and reveals with progress', () => {
  const slip = hero.surfaces.slip1;
  resetCalls(hero);
  hero.setText('slip1', { block: 'slipId', lines: ['S-1'], style: 'typed' });
  assert.deepEqual(texts(slip), ['S-1']);
  for (const [name, s] of Object.entries(hero.surfaces)) if (name !== 'slip1') assert.equal(s.isBlank(), true, `${name} still blank`);

  // progress 0 draws nothing for that block; 0.5 clips the signature part-way.
  resetCalls(hero);
  hero.setText('slip1', { block: 'signature', lines: ['Kiro'], style: 'ink', progress: 0 });
  assert.deepEqual(texts(slip), ['S-1']);
  assert.equal(slip.inkHead('signature'), null);
  resetCalls(hero);
  const half = hero.surfaces.slip1.setProgress('signature', 0.5);
  assert.deepEqual(texts(slip).sort(), ['Kiro', 'S-1']);
  assert.ok(slip.canvas.calls.some((c) => c.op === 'clip'), 'a partial line is clipped');
  assert.equal(half.progress, 0.5);
  const head = slip.inkHead('signature');
  assert.ok(head && head.distanceTo(hero.objects.slip1.getWorldPosition(new THREE.Vector3())) < 0.1, 'the ink head is on the slip');
  assert.ok(Math.abs(head.y - (DESK_TOP_Y + 0.0012)) < 0.002);

  // A long Written_Line wraps into contiguous pieces of itself.
  resetCalls(hero);
  const d04 = SCRIPT_LINES['D-04'].text;
  const result = hero.setText('carbon', { block: 'margin', lines: [d04], style: 'handwritten' });
  assert.ok(result.lines.length > 1, 'D-04 wraps on the carbon margin');
  assert.equal(result.lines.join(' '), d04);
  assert.deepEqual(texts(hero.surfaces.carbon), result.lines);
  for (const s of Object.values(hero.surfaces)) s.clear();

  // Generated lines: whatever is written, fillText only ever receives pieces of it.
  const rng = createRng(8_4);
  const alphabet = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-.,:—\'"<>&/';
  const names = Object.keys(hero.surfaces);
  for (let run = 0; run < 40; run++) {
    const name = rng.pick(names);
    const s = hero.surfaces[name];
    const block = rng.pick(s.blocks);
    const lines = Array.from({ length: rng.int(1, 3) }, () => Array.from({ length: rng.int(1, 9) },
      () => Array.from({ length: rng.int(1, 14) }, () => rng.pick([...alphabet])).join('')).join(' '));
    const style = rng.pick(['ink', 'handwritten', 'typed', 'engraved']);
    resetCalls(hero);
    const r = hero.setText(name, { block, lines, style, progress: rng.next() < 0.3 ? rng.next() : 1 });
    for (const t of texts(s)) assert.ok(lines.some((l) => l.includes(t)), `${name}/${block}: "${t}" is not part of the given lines`);
    for (const other of names) if (other !== name) assert.deepEqual(texts(hero.surfaces[other]), [], `${other} untouched`);
    // The block's pieces, in order, rebuild the lines.
    let i = 0;
    for (const line of lines) {
      const pieces = [];
      while (pieces.join(' ') !== line && i < r.lines.length) pieces.push(r.lines[i++]);
      assert.equal(pieces.join(' '), line, `${name}/${block} rebuilds "${line}"`);
    }
    hero.clearText(name);
    assert.equal(s.isBlank(), true);
  }
  for (const s of Object.values(hero.surfaces)) s.clear();

  assert.throws(() => hero.setText('slip1', { block: 'nope', lines: ['x'] }), RangeError);
  assert.throws(() => hero.setText('slip1', { lines: [42] }), TypeError);
  assert.throws(() => hero.setText('slip1', { lines: ['x'], style: 'neon' }), RangeError);
  assert.throws(() => hero.setText('mirror', { lines: ['x'] }), RangeError);
  for (const s of Object.values(hero.surfaces)) assert.equal(s.isBlank(), true);
});

test('no flat materials: every mesh uses a library material; brass is brass and paper is paper', () => {
  const library = new Set(materials.built().map((n) => materials.get(n)));
  let counted = 0;
  hero.group.traverse((m) => {
    if (!m.isMesh) return;
    counted++;
    if (m.userData.hit) {
      assert.equal(m.material.visible, false, m.name);
      return;
    }
    assert.ok(m.material.map, `${m.name}: has a colour map`);
    if (m.userData.overlay) {
      assert.equal(m.material.map, hero.surfaces[m.userData.surface].texture, `${m.name}: its own canvas`);
      assert.ok(m.material.roughnessMap && m.material.normalMap, `${m.name}: roughness and normal maps`);
      assert.equal(m.material.type, 'MeshStandardMaterial');
      return;
    }
    assert.ok(library.has(m.material), `${m.name}: a shared library material (${m.material.name})`);
    assert.equal(m.material, materials.get(m.userData.materialType));
    if (m.userData.decal) {
      assert.equal(m.material, materials.get('contactShadow'));
      return;
    }
    assert.ok(['MeshStandardMaterial', 'MeshPhysicalMaterial'].includes(m.material.type), `${m.name}: PBR`);
    assert.ok(m.material.roughnessMap || m.material.normalMap, `${m.name}: roughness or normal map`);
  });
  assert.ok(counted > 40, `${counted} meshes`);
  const byName = (n) => hero.group.getObjectByName(n);
  for (const n of ['bell:dome', 'bell:striker', 'lens:ring', 'lens:innerRing', 'telephone:brass', 'telephone:receiverRing', 'pen:trim', 'roomToken:key', 'roomToken:ring', 'lensNote:eyelet']) {
    assert.equal(byName(n).material, materials.get('brass'), `${n} is brass`);
  }
  for (const [n, type] of [['slip1:paper', 'slipPaper'], ['slip2:paper', 'slipPaper'], ['annotatedSlip:paper', 'slipPaper'], ['freshSlipPad:stack', 'slipPaper'],
    ['guestbook:pageRight', 'pagePaper'], ['guestbook:pageLeft', 'pagePaper'], ['guestbook:pageBlocks', 'paper'], ['carbon:paper', 'carbon'],
    ['lensNote:tag', 'paper'], ['roomToken:tag', 'paper'], ['telephoneNote:paper', 'paper'], ['deskCard:paper', 'paper'], ['guestbook:cover', 'leather'], ['lens:glass', 'glass']]) {
    assert.equal(byName(n).material, materials.get(type), `${n} is ${type}`);
  }
  // Every Hero_Object root is grounded by a contact-shadow decal (Requirement 60.7).
  for (const name of Object.keys(HERO_LAYOUT)) {
    const decal = hero.objects[name].userData.contactShadow;
    assert.ok(decal?.isMesh && decal.material === materials.get('contactShadow'), `${name} has a contact shadow`);
  }
});

test('dispose frees geometry, text canvases and overlay materials but leaves the material library', () => {
  const { hero: h, materials: lib, textures } = build('LOW');
  const scene = new THREE.Scene();
  scene.add(h.group);
  const events = [];
  h.group.getObjectByName('bell:dome').geometry.addEventListener('dispose', () => events.push('geometry'));
  h.surfaces.slip1.texture.addEventListener('dispose', () => events.push('texture'));
  h.surfaces.slip1.material.addEventListener('dispose', () => events.push('overlay'));
  h.dispose();
  h.dispose();
  assert.deepEqual(events.sort(), ['geometry', 'overlay', 'texture']);
  assert.equal(h.group.parent, null);
  assert.equal(h.surfaces.slip1.canvas.width, 0);
  assert.throws(() => h.setText('slip1', { lines: ['x'] }), /disposed/);
  assert.ok(lib.get('brass').map, 'the library is still usable');
  lib.dispose();
  textures.dispose();
  assert.throws(() => buildHeroObjects({ THREE }), TypeError);
  assert.throws(() => buildHeroObjects({ THREE, materials: lib, preset: 'ULTRA' }), RangeError);
});
test('the cause challenge: the bell, the first slip and the second slip each carry a generous hit, at least 44 px from DESK', () => {
  for (const [event, target] of [['CHOOSE_CAUSE_BELL', 'bell'], ['CHOOSE_CAUSE_FIRST_SLIP', 'slip1'], ['CHOOSE_CAUSE_SECOND_SLIP', 'slip2']]) {
    assert.equal(HERO_INTERACTIONS[event], target);
    assert.ok(hero.hits.some((h) => h.userData.interaction === event && isUnder(h, hero.objects[target])), event);
    const row = hero.hitReport().find((r) => r.interaction === event && r.anchor === 'DESK');
    assert.ok(row.inView && row.widthPx >= 44 && row.heightPx >= 44, JSON.stringify(row));
  }
  // SELECT_SLIP keeps its own hit on slip1: the renderer enables hits by event name.
  assert.equal(hero.hits.filter((h) => h.userData.target === 'slip1').length, 2);
});
