// Tests for the reception room (task 8.3; Requirements 11.6, 28.1-28.3, 55.8,
// 60.1, 60.7). The room is built with the real vendored Three.js: a resolve hook
// maps the import-map specifier 'three' to static/vendor/three/three.module.js,
// as in textures.test.mjs. Node has no <canvas>, so the material library gets the
// same minimal 2D-canvas stand-in, and the room's printed faces (clock dial, date
// card, notes) take their no-canvas path; the browser check covers real canvases.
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
const { createMaterialLibrary, MATERIAL_NAMES } = await import('../static/geometry/materials.js');
const room3d = await import('../static/geometry/room.js');
const {
  buildRoom, ROOM, DESK, HOOK_COUNT, MISSING_HOOK, HOOK_SPACING, MISSING_HOOK_POSITION, GROUNDED_OBJECTS,
  HERO_SLOTS, DATE_TEXT, objectBox,
} = room3d;

/** A 2D canvas stand-in for Node: keeps the ImageData passed to putImageData. */
function canvasStandIn(width, height) {
  return {
    width,
    height,
    getContext: () => ({
      createImageData: (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
      putImageData(image) { this.image = image; },
    }),
  };
}

function build(preset) {
  const textures = createTextureLibrary({ THREE, preset, createCanvas: canvasStandIn });
  const materials = createMaterialLibrary({ THREE, textures });
  const room = buildRoom({ THREE, materials, preset });
  return { textures, materials, room };
}

const builds = { LOW: build('LOW'), BALANCED: build('BALANCED') };
const { room, materials } = builds.BALANCED;
const V = (p) => new THREE.Vector3(...p);
const within = (actual, expected, tol, what) =>
  assert.ok(Math.abs(actual - expected) <= tol, `${what}: ${actual.toFixed(4)} is not ${expected} ± ${tol}`);
const near = (actual, expected, rel, what) => within(actual, expected, expected * rel, what);
const meshes = (object) => {
  const out = [];
  object.traverse((o) => o.isMesh && out.push(o));
  return out;
};
const isUnder = (o, ancestor) => {
  for (let p = o; p; p = p.parent) if (p === ancestor) return true;
  return false;
};

// Design §3.1 camera anchors (position, target, FOV).
const CAMERA_ANCHORS = {
  OPENING: [[0, 1.75, 2.6], [0, 1.2, -1.0], 55], DESK: [[0, 1.55, 1.3], [0, 1.0, -0.4], 50],
  TELEPHONE: [[-0.55, 1.45, 0.7], [-0.9, 1.05, -0.15], 45], SLIP: [[0.05, 1.35, 0.7], [0, 1.0, 0.08], 42],
  BELL: [[0.5, 1.4, 0.6], [0.72, 1.05, -0.05], 45], GUESTBOOK: [[0, 1.5, 0.5], [0, 1.02, -0.2], 45],
  CARBON: [[0, 1.45, 0.55], [0, 1.0, 0.05], 44], MIRROR: [[1.1, 1.55, 0.2], [3.4, 1.6, -0.6], 50],
  BHOOT_VISION: [[0, 1.45, 0.6], [-0.2, 1.1, -0.3], 52], REPAIR: [[0.05, 1.4, 0.6], [0, 1.0, 0.15], 46],
  RESTORED: [[0, 1.6, 1.6], [0, 1.2, -0.8], 55],
};

test('room is 7 x 6 x 3.5 m (±5%) with floor, walls and ceiling, at every preset', () => {
  for (const [preset, { room: r }] of Object.entries(builds)) {
    const floor = objectBox(THREE, r.objects.floor);
    const size = floor.getSize(new THREE.Vector3());
    near(size.x, 7, 0.05, `${preset} floor width`);
    near(size.z, 6, 0.05, `${preset} floor depth`);
    within(floor.max.y, 0, 1e-6, `${preset} floor level`);
    const ceiling = objectBox(THREE, r.objects.ceiling);
    near(ceiling.min.y, 3.5, 0.05, `${preset} ceiling height`);
    const walls = objectBox(THREE, r.objects.walls);
    within(walls.min.x, -3.5, 1e-6, 'west wall');
    within(walls.max.x, 3.5, 1e-6, 'east wall');
    within(walls.max.y, 3.5, 1e-6, 'wall height');
    assert.ok(walls.min.z <= -3 && walls.max.z >= 3, 'north and south walls');
    assert.deepEqual([ROOM.width, ROOM.depth, ROOM.height], [7, 6, 3.5]);
  }
});

test('one room, no corridors: everything indoors stays inside the walls, outdoors only behind the north window', () => {
  const t = ROOM.wallThickness + 0.06;
  const shell = new THREE.Box3(V([-3.5 - t, -1e-6, -3 - t]), V([3.5 + t, ROOM.height + 0.04, 3 + t]));
  const outdoors = room.objects.outdoors;
  for (const m of meshes(room.group)) {
    const box = objectBox(THREE, m, { decals: true });
    if (isUnder(m, outdoors)) {
      assert.equal(m.userData.outdoor, true, `${m.name} is marked outdoor`);
      assert.ok(box.max.z <= ROOM.min[2] - ROOM.wallThickness + 1e-6, `${m.name} lies beyond the north wall`);
    } else {
      assert.ok(shell.containsBox(box), `${m.name} stays inside the room shell`);
    }
  }
});

test('desk top at Y = 1.00 ± 0.01, 2.4 x 0.8 m (±15%), centred at the §2.2 position', () => {
  for (const [preset, { room: r }] of Object.entries(builds)) {
    const top = objectBox(THREE, r.objects.deskTop);
    within(top.max.y, DESK.top, 0.01, `${preset} desk top`);
    const desk = objectBox(THREE, r.objects.desk);
    const size = desk.getSize(new THREE.Vector3());
    near(size.x, 2.4, 0.15, 'desk width');
    near(size.z, 0.8, 0.15, 'desk depth');
    const c = desk.getCenter(new THREE.Vector3());
    within(c.x, 0, 0.02, 'desk x');
    within(c.z, -0.2, 0.02, 'desk z');
    within(desk.min.y, 0, 0.01, 'desk on the floor');
  }
});

test('Table 10 sizes: mirror, oil lamp and reception chair within tolerance', () => {
  const glass = objectBox(THREE, room.objects.mirrorGlass).getSize(new THREE.Vector3());
  near(glass.z, 0.5, 0.15, 'mirror glass width');
  near(glass.y, 0.8, 0.15, 'mirror glass height');
  const glassBox = objectBox(THREE, room.objects.mirrorGlass);
  near(glassBox.getCenter(new THREE.Vector3()).y, 1.6, 0.15, 'mirror centre height');
  const frame = objectBox(THREE, room.objects.mirror);
  near((glassBox.min.z - frame.min.z), 0.08, 0.15, 'mirror frame width (bottom-front side)');
  near((frame.max.z - glassBox.max.z), 0.08, 0.15, 'mirror frame width (back side)');
  const lamp = objectBox(THREE, room.objects.lampBody).getSize(new THREE.Vector3());
  near(lamp.y, 0.3, 0.15, 'oil lamp height with chimney');
  const chair = objectBox(THREE, room.objects.chair);
  near(chair.max.y, 0.95, 0.15, 'chair back top');
  const seat = meshes(room.objects.chair).find((m) => !m.userData.decal);
  assert.ok(seat, 'chair mesh');
  // The seat board is the highest flat part below 0.5 m: probe straight down onto it.
  const ray = new THREE.Raycaster(V([0.0, 0.6, -1.05]), V([0, -1, 0]));
  const hit = ray.intersectObject(room.objects.chair, true).find((h) => !h.object.userData.decal);
  near(hit.point.y, 0.45, 0.15, 'chair seat height');
});

test('key rack: 8 hooks, hook index 3 empty at the §2.2 point, 7 keys and 7 tags on the others', () => {
  const rack = room.objects.keyRack;
  const hooks = rack.userData.hooks;
  assert.equal(hooks.length, HOOK_COUNT);
  assert.equal(rack.userData.missingHook, MISSING_HOOK);
  hooks.forEach((h, i) => assert.equal(h.occupied, i !== MISSING_HOOK, `hook ${i} occupancy`));
  assert.ok(hooks[MISSING_HOOK].position.distanceTo(V(MISSING_HOOK_POSITION)) < 0.001, 'missing hook at (-2.05, 1.70, -2.95)');
  assert.ok(room.anchors.missingHook.distanceTo(V(MISSING_HOOK_POSITION)) < 1e-9);
  for (let i = 1; i < HOOK_COUNT; i++) within(hooks[i].position.x - hooks[i - 1].position.x, HOOK_SPACING, 1e-9, `hook spacing ${i}`);
  for (const inst of [room.objects.rackKeys, room.objects.rackTags]) {
    assert.ok(inst.isInstancedMesh);
    assert.equal(inst.count, HOOK_COUNT - 1, `${inst.name}: 7 instances`);
    const used = new Set();
    const m = new THREE.Matrix4();
    for (let i = 0; i < inst.count; i++) {
      inst.getMatrixAt(i, m);
      const p = new THREE.Vector3().setFromMatrixPosition(m);
      inst.localToWorld(p);
      const nearest = hooks.reduce((best, h) => (h.position.distanceTo(p) < best.position.distanceTo(p) ? h : best));
      assert.ok(nearest.position.distanceTo(p) < 0.01, `${inst.name} ${i} hangs on a hook`);
      assert.notEqual(nearest.index, MISSING_HOOK, `${inst.name} ${i} is not on hook 3`);
      used.add(nearest.index);
    }
    assert.deepEqual([...used].sort(), [0, 1, 2, 4, 5, 6, 7]);
  }
});

test('the clock reads 11:59 and the date card says 31 October', () => {
  const norm = (a) => ((a % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
  const hour = norm(-room.objects.clockHourHand.rotation.z);
  const minute = norm(-room.objects.clockMinuteHand.rotation.z);
  within(hour, ((11 + 59 / 60) / 12) * 2 * Math.PI, 1e-9, 'hour hand angle');
  within(minute, (59 / 60) * 2 * Math.PI, 1e-9, 'minute hand angle');
  assert.equal(room.objects.calendar.userData.text, DATE_TEXT);
  assert.equal(DATE_TEXT, '31 October');
  const card = meshes(room.objects.calendar).find((m) => m.material.userData.variant === 'calendarCard');
  assert.ok(card && card.material.map && card.material.map !== materials.get('paper').map, 'date card has its printed face');
  room.setClockTime(0, 1);
  within(norm(-room.objects.clockMinuteHand.rotation.z), (1 / 60) * 2 * Math.PI, 1e-9, 'hands move past 12');
  room.setClockTime(23, 59);
});

test('every mesh uses a library material (shared, or a clone that keeps the library maps); none is a flat default', () => {
  for (const [preset, { room: r, materials: lib }] of Object.entries(builds)) {
    let shared = 0;
    let variants = 0;
    for (const m of meshes(r.group)) {
      const mat = m.material;
      assert.ok(!Array.isArray(mat), `${m.name}: one material`);
      assert.equal(mat.userData.library, 'bhoottrace', `${preset} ${m.name}: library material`);
      assert.ok(MATERIAL_NAMES.includes(mat.userData.materialType), `${m.name}: ${mat.userData.materialType}`);
      const libMat = lib.get(mat.userData.materialType);
      if (mat === libMat) shared++;
      else {
        variants++;
        assert.equal(mat.userData.variantOf, mat.userData.materialType, `${m.name}: variant of its type`);
        assert.equal(mat.type, libMat.type, `${m.name}: same material class as the library`);
      }
      if (m.userData.decal) {
        assert.equal(mat.userData.materialType, 'contactShadow', `${m.name}: decal material`);
        continue;
      }
      assert.ok(['MeshStandardMaterial', 'MeshPhysicalMaterial'].includes(mat.type), `${m.name}: PBR (${mat.type})`);
      assert.ok(mat.map, `${m.name}: colour map`);
      assert.ok(mat.roughnessMap || mat.normalMap, `${m.name}: roughness or normal map`);
      if (mat !== libMat) assert.equal(mat.roughnessMap, libMat.roughnessMap, `${m.name}: keeps the library roughness map`);
    }
    assert.ok(shared > variants, `${preset}: most meshes share library materials (${shared} shared, ${variants} variants)`);
  }
});

test('every grounded object has a contact-shadow decal', () => {
  for (const name of GROUNDED_OBJECTS) {
    const o = room.objects[name];
    assert.ok(o, `object ${name}`);
    const decals = meshes(o).filter((m) => m.userData.decal);
    assert.ok(decals.length >= 1, `${name} has a contact shadow`);
    for (const d of decals) {
      assert.equal(d.castShadow, false);
      assert.equal(d.material.depthWrite, false);
    }
  }
});

test('every object rests within 1 cm of its support (floor, a wall, the joist or the stool)', () => {
  const surfaces = { 'y:min': [0], 'z:min': [ROOM.min[2]], 'x:max': [ROOM.max[0]], 'y:max': [ROOM.joistBottom] };
  const supported = Object.entries(room.objects).filter(([, o]) => o.userData?.support);
  const names = supported.map(([n]) => n);
  for (const n of [...GROUNDED_OBJECTS, 'door', 'mirrorChip']) assert.ok(names.includes(n), `${n} declares its support`);
  for (const [name, o] of supported) {
    const s = o.userData.support;
    const box = objectBox(THREE, o);
    if (s.object) {
      const under = objectBox(THREE, room.objects[s.object]);
      within(box.min.y, under.max.y, 0.01, `${name} on ${s.object}`);
      const c = box.getCenter(new THREE.Vector3());
      assert.ok(c.x > under.min.x && c.x < under.max.x && c.z > under.min.z && c.z < under.max.z, `${name} is over its support`);
      continue;
    }
    const key = `${s.axis}:${s.side}`;
    assert.ok(surfaces[key]?.includes(s.value), `${name}: ${s.surface} is a room surface`);
    within(box[s.side][s.axis], s.value, 0.01, `${name} against the ${s.surface}`);
  }
  // The lamp hangs from a joist directly above it.
  const lamp = room.anchors.lampFlame;
  const ray = new THREE.Raycaster(lamp.clone().setY(3.0), V([0, 1, 0]));
  const hit = ray.intersectObject(room.objects.architecture, false)[0];
  assert.ok(hit && Math.abs(hit.point.y - ROOM.joistBottom) < 0.005, 'a joist is right above the oil lamp');
});

test('bounds: furniture AABBs exported, inside the room, and no camera anchor inside one', () => {
  const names = room.bounds.map((b) => b.name);
  for (const n of ['desk', 'chair', 'lanternStool', 'lantern', 'oilLamp', 'keyRack', 'clock', 'calendar', 'mirror']) assert.ok(names.includes(n), `bounds include ${n}`);
  assert.ok(names.filter((n) => n.startsWith('post-')).length === 6, 'six posts');
  const roomBox = new THREE.Box3(V(ROOM.min), V(ROOM.max)).expandByScalar(0.06);
  for (const { name, box } of room.bounds) {
    assert.ok(box.isBox3 && !box.isEmpty(), `${name} box`);
    assert.ok(roomBox.containsBox(box), `${name} inside the room`);
  }
  const desk = room.bounds.find((b) => b.name === 'desk').box;
  within(desk.max.y, 1.0, 0.01, 'desk bound top');
  const clamp = new THREE.Box3(V([-3.3, 0.3, -2.8]), V([3.3, 3.2, 2.8]));
  for (const [anchor, [pos]] of Object.entries(CAMERA_ANCHORS)) {
    const p = V(pos);
    assert.ok(clamp.containsPoint(p), `${anchor} inside the camera volume`);
    for (const { name, box } of room.bounds) assert.ok(!box.containsPoint(p), `${anchor} is not inside ${name}`);
  }
});

test('opening composition shows every Requirement 11.6 cue, unoccluded by the room, from the OPENING anchor', (t) => {
  const o = room.objects;
  // The chair's highest vertex (a finial or the crest rail), aimed 2 cm below.
  const chairTop = new THREE.Vector3(0, -Infinity, 0);
  for (const m of meshes(o.chair).filter((x) => !x.userData.decal)) {
    const pos = m.geometry.getAttribute('position');
    const p = new THREE.Vector3();
    for (let i = 0; i < pos.count; i++) {
      p.fromBufferAttribute(pos, i).applyMatrix4(m.matrixWorld);
      if (p.y > chairTop.y) chairTop.copy(p);
    }
  }
  chairTop.y -= 0.02;
  const cues = {
    'clock at 11:59': [o.clock, room.anchors.clock],
    '31 October date card': [o.calendar, room.anchors.calendar],
    'rain-covered window': [o.window, V([0.12, 1.45, -3.2])],
    'lit oil lamp': [o.oilLamp, room.anchors.lampFlame],
    'empty reception chair': [o.chair, chairTop],
    'missing-key hook': [o.keyRack, room.anchors.missingHook],
    'Halloween lantern': [o.lantern, room.anchors.lantern],
  };
  const view = (position, target, aspect) => {
    const camera = new THREE.PerspectiveCamera(55, aspect, 0.05, 200);
    camera.position.set(...position);
    camera.lookAt(...target);
    camera.updateMatrixWorld(true);
    return Object.entries(cues).map(([cue, [object, point]]) => {
      const ndc = point.clone().project(camera);
      const dir = point.clone().sub(camera.position).normalize();
      const hits = new THREE.Raycaster(camera.position, dir, 0.05, 100).intersectObject(room.group, true).filter((h) => !h.object.userData.decal);
      return { cue, ndc, inFrame: Math.abs(ndc.x) < 0.97 && Math.abs(ndc.y) < 0.97 && ndc.z < 1, first: hits[0]?.object, visible: !!hits[0] && isUnder(hits[0].object, object) };
    });
  };
  for (const aspect of [16 / 9, 4 / 3]) {
    for (const r of view([0, 1.75, 2.6], [0, 1.2, -1.0], aspect)) {
      assert.ok(r.inFrame, `OPENING ${aspect.toFixed(2)}: ${r.cue} in frame (${r.ndc.x.toFixed(2)}, ${r.ndc.y.toFixed(2)})`);
      assert.ok(r.visible, `OPENING: ${r.cue} is the first thing hit, not ${r.first?.name}`);
    }
  }
  // For the camera director (task 8.6): which cues stay framed at the end of the dolly.
  const dolly = view([0, 1.75, 1.2], [0, 1.2, -1.0], 16 / 9);
  t.diagnostic(`dolly end (0, 1.75, 1.2) looking at (0, 1.2, -1.0): ${dolly.map((r) => `${r.cue} ${r.inFrame && r.visible ? 'shown' : 'not framed'}`).join('; ')}`);
});

test('depth layers and draw calls are reported for the renderer checks', (t) => {
  const cam = V([0, 1.75, 2.6]);
  const d = (name) => objectBox(THREE, room.objects[name]).distanceToPoint(cam);
  const fore = d('desk');
  const middle = Math.min(d('chair'), d('oilLamp'));
  const back = new THREE.Box3(V([-3.5, 0, -3.0]), V([3.5, 3.5, -2.99])).distanceToPoint(cam);
  t.diagnostic(`OPENING nearest points: desk ${fore.toFixed(2)} m, chair/lamp ${middle.toFixed(2)} m (chair ${d('chair').toFixed(2)}, lamp ${d('oilLamp').toFixed(2)}), north wall ${back.toFixed(2)} m`);
  assert.ok(fore < middle && middle < back, 'foreground, middle ground and background in order');
  assert.ok(back - middle >= 1, 'background at least 1 m behind the middle ground');
  for (const [preset, { room: r }] of Object.entries(builds)) {
    const s = r.stats();
    t.diagnostic(`${preset}: ${s.drawCalls} draw calls (main pass), ${s.meshes} meshes, ${s.instances} instances, ${s.triangles} triangles, ${s.materials} materials, ${s.roomTextures} room textures`);
    assert.ok(s.drawCalls < 150, `${preset}: under 150 draw calls`);
    assert.equal(s.drawCalls, builds.LOW.room.stats().drawCalls, 'same objects at every preset');
  }
});

test('anchors: lamp flame, window, mirror, entrance and the §2.2 desk slots for hero.js', () => {
  const a = room.anchors;
  assert.ok(a.lampFlame.distanceTo(V([0.45, 2.3, -0.7])) < 1e-6);
  assert.ok(a.window.distanceTo(V([0, 1.6, -2.98])) < 1e-6);
  assert.ok(a.mirror.distanceTo(V([3.4, 1.6, -0.6])) < 1e-6);
  assert.ok(a.entrance.distanceTo(V([0, 0, 3])) < 1e-6);
  assert.ok(a.lantern.y > 0.55 && a.lantern.y < 0.85, 'lantern glow on the stool');
  for (const [k, p] of Object.entries(HERO_SLOTS)) assert.ok(a.heroSlots[k].distanceTo(V(p)) < 1e-9, k);
  assert.equal(a.deskTopY, 1.0);
  assert.ok(a.rainVolume.max.z < -3.3, 'rain falls outside the window');
  room.update(0.016, 1.234);
  assert.ok(room.objects.lampFlame.scale.y > 0.9 && room.objects.lampFlame.scale.y < 1.1, 'flame breathes gently');
});

test('dispose frees the room geometries, its own materials and textures, but not the shared library', () => {
  const { room: r, materials: lib, textures } = build('LOW');
  const parent = new THREE.Group();
  parent.add(r.group);
  const own = new Set();
  const geometries = new Set();
  for (const m of meshes(r.group)) {
    geometries.add(m.geometry);
    if (m.material !== lib.get(m.material.userData.materialType)) own.add(m.material);
  }
  const disposed = new Set();
  for (const x of [...own, ...geometries]) x.addEventListener('dispose', () => disposed.add(x));
  let libraryDisposed = false;
  lib.get('wood').addEventListener('dispose', () => (libraryDisposed = true));
  r.dispose();
  assert.equal(r.group.parent, null, 'removed from the scene');
  for (const x of own) assert.ok(disposed.has(x), `${x.name} disposed`);
  for (const g of geometries) assert.ok(disposed.has(g), 'geometry disposed');
  assert.equal(libraryDisposed, false, 'shared library materials stay alive');
  assert.ok(lib.get('wood'), 'library still usable');
  lib.dispose();
  textures.dispose();
});
