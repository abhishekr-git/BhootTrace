// Tests for the procedural textures and the material library (task 8.2;
// Requirements 28.7, 60.2, 60.7, 60.11). The pixel generators run as they do in
// the browser. The material tests load the real vendored Three.js: a resolve hook
// maps the import-map specifier 'three' to static/vendor/three/three.module.js.
// Node has no <canvas>, so those tests pass a minimal 2D-canvas stand-in that
// only stores the ImageData it is given; the browser sanity check covers real
// canvases and WebGL.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import {
  TEXTURE_SPECS, generateTextureData, textureSize, makeRng, fbm,
} from '../static/geometry/texture-gen.js';

const STATIC = path.resolve(import.meta.dirname, '../static');
const threeUrl = pathToFileURL(path.join(STATIC, 'vendor/three/three.module.js')).href;
register(`data:text/javascript,${encodeURIComponent(`
  export async function resolve(specifier, context, next) {
    if (specifier === 'three') return { url: ${JSON.stringify(threeUrl)}, shortCircuit: true };
    return next(specifier, context);
  }`)}`);
const THREE = await import('three');
const { createTextureLibrary, normalisePreset, PRESET_TEXTURE_SIZE } = await import('../static/geometry/textures.js');
const { createMaterialLibrary, MATERIAL_NAMES, scaleUv } = await import('../static/geometry/materials.js');

const NAMES = Object.keys(TEXTURE_SPECS);
const SURFACES = NAMES.filter((n) => n !== 'contactShadow');
const SIZE = 64;

const gen = (name, seed = 7, size = SIZE) => generateTextureData(name, { width: size * TEXTURE_SPECS[name].aspect, height: size, seed });

/** Standard deviation of one RGBA channel. */
function channelStd(bytes, channel) {
  let sum = 0;
  let sq = 0;
  const n = bytes.length / 4;
  for (let i = channel; i < bytes.length; i += 4) {
    sum += bytes[i];
    sq += bytes[i] * bytes[i];
  }
  const mean = sum / n;
  return Math.sqrt(Math.max(0, sq / n - mean * mean));
}
const luminanceStd = (bytes) => {
  const lum = new Uint8ClampedArray(bytes.length);
  for (let i = 0; i < bytes.length; i += 4) lum[i] = 0.2126 * bytes[i] + 0.7152 * bytes[i + 1] + 0.0722 * bytes[i + 2];
  return channelStd(lum, 0);
};
const channelRange = (bytes, channel) => {
  let lo = 255;
  let hi = 0;
  for (let i = channel; i < bytes.length; i += 4) {
    if (bytes[i] < lo) lo = bytes[i];
    if (bytes[i] > hi) hi = bytes[i];
  }
  return [lo / 255, hi / 255];
};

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

test('the seeded generator and fBm are deterministic and fBm spans [0, 1]', () => {
  const a = makeRng(42);
  const b = makeRng(42);
  const seqA = Array.from({ length: 5 }, a);
  assert.deepEqual(seqA, Array.from({ length: 5 }, b));
  assert.notDeepEqual(seqA, Array.from({ length: 5 }, makeRng(43)));
  const f = fbm(128, 128, 4, 4, 4, 0.5, 9);
  assert.deepEqual(f, fbm(128, 128, 4, 4, 4, 0.5, 9));
  assert.equal(Math.min(...f), 0);
  assert.equal(Math.max(...f), 1);
});

test('each texture set is deterministic per seed, whatever was generated before it', () => {
  for (const name of NAMES) {
    const first = gen(name, 7);
    for (const other of NAMES) gen(other, 3); // unrelated work in between
    const again = gen(name, 7);
    assert.deepEqual(again.color, first.color, `${name} colour`);
    assert.deepEqual(again.data, first.data, `${name} data`);
    assert.deepEqual(again.normal, first.normal, `${name} normal`);
    assert.notDeepEqual(gen(name, 8).color, first.color, `${name} changes with the seed`);
  }
});

test('every surface set has an opaque colour map that is not a flat colour, a varying roughness channel and unit normals', () => {
  for (const name of SURFACES) {
    const t = gen(name, 7, 128);
    const n = t.width * t.height;
    for (const bytes of [t.color, t.data, t.normal]) {
      assert.equal(bytes.length, n * 4, name);
      assert.ok(bytes.every((v, i) => i % 4 !== 3 || v === 255), `${name}: alpha is 255`);
    }
    assert.ok(luminanceStd(t.color) > 1.5, `${name}: colour varies (std ${luminanceStd(t.color).toFixed(2)})`);
    assert.ok(channelStd(t.data, 1) > 1.5, `${name}: roughness varies (std ${channelStd(t.data, 1).toFixed(2)})`);
    for (let i = 0; i < t.normal.length; i += 4) {
      const x = t.normal[i] / 127.5 - 1;
      const y = t.normal[i + 1] / 127.5 - 1;
      const z = t.normal[i + 2] / 127.5 - 1;
      assert.ok(z > 0.2, `${name}: normal faces out`);
      assert.ok(Math.abs(Math.hypot(x, y, z) - 1) < 0.03, `${name}: normal is unit length`);
    }
  }
});

test('material ranges: brass is metal with roughness 0.25-0.6, paper is rough, glass is mostly smooth', () => {
  const brass = gen('brass', 7, 128);
  const [rLo, rHi] = channelRange(brass.data, 1);
  assert.ok(rLo >= 0.24 && rHi <= 0.61, `brass roughness ${rLo}-${rHi}`);
  assert.ok(rHi - rLo > 0.15, 'brass roughness varies with tarnish');
  assert.ok(channelRange(brass.data, 2)[0] >= 0.7, 'brass metalness stays high under tarnish');
  for (const name of ['paper', 'slipPaper', 'pagePaper']) {
    assert.ok(channelRange(gen(name, 7, 128).data, 1)[0] >= 0.75, `${name} roughness is high`);
  }
  const glass = gen('glass', 7, 128).data;
  let smooth = 0;
  for (let i = 1; i < glass.length; i += 4) if (glass[i] < 0.15 * 255) smooth++;
  assert.ok(smooth / (glass.length / 4) > 0.5, 'most of the glass is smooth');
});

test('the noise sources wrap: the step across each edge is no sharper than any step inside', () => {
  const steps = (f, w, h) => {
    let inner = 0;
    let wrapU = 0;
    let wrapV = 0;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w - 1; x++) inner = Math.max(inner, Math.abs(f[y * w + x + 1] - f[y * w + x]));
      wrapU = Math.max(wrapU, Math.abs(f[y * w] - f[y * w + w - 1]));
    }
    for (let x = 0; x < w; x++) {
      for (let y = 0; y < h - 1; y++) inner = Math.max(inner, Math.abs(f[(y + 1) * w + x] - f[y * w + x]));
      wrapV = Math.max(wrapV, Math.abs(f[x] - f[(h - 1) * w + x]));
    }
    return { inner, wrapU, wrapV };
  };
  for (const [w, h, cx, cy, oct] of [[128, 128, 4, 4, 4], [256, 128, 3, 40, 3], [128, 128, 20, 20, 1]]) {
    const s = steps(fbm(w, h, cx, cy, oct, 0.5, 5), w, h);
    assert.ok(s.wrapU <= s.inner + 1e-6 && s.wrapV <= s.inner + 1e-6, `fbm ${w}x${h} cells ${cx}x${cy}: ${JSON.stringify(s)}`);
  }
});

test('tileable sets wrap seamlessly: the wrap edge is about as sharp as the sharpest step inside', () => {
  // Inside steps include real joints (tile edges, board seams). The wrap edge
  // may itself be such a joint, so it gets 50% slack; an unwrapped texture
  // jumps between unrelated rows and exceeds that.
  for (const name of SURFACES.filter((n) => TEXTURE_SPECS[n].tileable)) {
    const t = gen(name, 7, 128);
    const { width: w, height: h } = t;
    const px = (x, y, c) => t.color[(y * w + x) * 4 + c];
    const colStep = (a, b) => {
      let d = 0;
      for (let y = 0; y < h; y++) for (let c = 0; c < 3; c++) d += Math.abs(px(a, y, c) - px(b, y, c));
      return d / (h * 3);
    };
    const rowStep = (a, b) => {
      let d = 0;
      for (let x = 0; x < w; x++) for (let c = 0; c < 3; c++) d += Math.abs(px(x, a, c) - px(x, b, c));
      return d / (w * 3);
    };
    let colMax = 0;
    for (let x = 0; x < w - 1; x++) colMax = Math.max(colMax, colStep(x, x + 1));
    let rowMax = 0;
    for (let y = 0; y < h - 1; y++) rowMax = Math.max(rowMax, rowStep(y, y + 1));
    assert.ok(colStep(w - 1, 0) <= colMax * 1.5 + 0.5, `${name}: U seam ${colStep(w - 1, 0).toFixed(2)} vs ${colMax.toFixed(2)}`);
    assert.ok(rowStep(h - 1, 0) <= rowMax * 1.5 + 0.5, `${name}: V seam ${rowStep(h - 1, 0).toFixed(2)} vs ${rowMax.toFixed(2)}`);
  }
});

test('the contact shadow is black, darkest at the centre and clear at the rim', () => {
  const t = generateTextureData('contactShadow', { width: 256, height: 256, seed: 7 });
  assert.equal(t.data, null);
  assert.equal(t.normal, null);
  const alpha = (x, y) => t.color[(y * 256 + x) * 4 + 3];
  assert.ok(t.color.every((v, i) => i % 4 === 3 || v === 0), 'RGB is black');
  assert.ok(alpha(128, 128) > 200, 'dense core');
  assert.equal(alpha(0, 0), 0);
  assert.equal(alpha(0, 128), 0);
  for (let x = 129; x < 255; x += 4) assert.ok(alpha(x + 4, 128) <= alpha(x, 128) + 1, `alpha falls off at x=${x}`);
});

test('preset sizes: 256 / 512 / 1024, the desk top twice as wide, ink half size (min 256), shadow fixed', () => {
  assert.deepEqual(PRESET_TEXTURE_SIZE, { LOW: 256, BALANCED: 512, HIGH: 1024 });
  assert.deepEqual(textureSize('wood', 512), [512, 512]);
  assert.deepEqual(textureSize('wood', 256), [256, 256]);
  assert.deepEqual(textureSize('deskTop', 512), [1024, 512]);
  assert.deepEqual(textureSize('ink', 512), [256, 256]);
  assert.deepEqual(textureSize('ink', 1024), [512, 512]);
  assert.deepEqual(textureSize('contactShadow', 1024), [256, 256]);
  assert.equal(normalisePreset(undefined), 'BALANCED');
  assert.equal(normalisePreset('low'), 'LOW');
  assert.throws(() => normalisePreset('ULTRA'), RangeError);
  assert.throws(() => generateTextureData('marble', { width: 64, height: 64 }), RangeError);
});

test('every material is a shared PBR material with colour, roughness and normal maps tagged with the right colour spaces', () => {
  const textures = createTextureLibrary({ THREE, preset: 'LOW', createCanvas: canvasStandIn });
  const materials = createMaterialLibrary({ THREE, textures });
  assert.deepEqual(materials.list(), MATERIAL_NAMES);
  for (const name of MATERIAL_NAMES) {
    const m = materials.get(name);
    assert.equal(materials.get(name), m, `${name} is shared`);
    assert.ok(m.map, `${name} has a colour map`);
    assert.equal(m.map.image.width >= 256 && m.map.image.height >= 256, true, `${name} map at least 256² at LOW`);
    if (name === 'contactShadow') {
      assert.equal(m.type, 'MeshBasicMaterial');
      assert.equal(m.transparent, true);
      assert.equal(m.depthWrite, false);
      assert.equal(m.userData.decal, true);
      continue;
    }
    assert.ok(['MeshStandardMaterial', 'MeshPhysicalMaterial'].includes(m.type), `${name}: ${m.type}`);
    assert.equal(m.map.colorSpace, THREE.SRGBColorSpace, `${name} colour map is sRGB`);
    assert.equal(m.roughnessMap.colorSpace, THREE.NoColorSpace, `${name} roughness map is data`);
    assert.equal(m.normalMap.colorSpace, THREE.NoColorSpace, `${name} normal map is data`);
    assert.equal(m.aoMap, m.roughnessMap, `${name} uses the data map's R channel as AO`);
    assert.equal(m.userData.decal, false);
    assert.equal(m.map.wrapS, TEXTURE_SPECS[m.userData.textureSet].tileable ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping);
  }
  for (const name of ['brass', 'mirror']) {
    assert.equal(materials.get(name).metalness, 1);
    assert.equal(materials.get(name).metalnessMap, materials.get(name).roughnessMap);
  }
  assert.equal(materials.get('glass').transparent, true);
  const report = materials.report();
  assert.equal(report.length, MATERIAL_NAMES.length);
  assert.ok(report.filter((r) => !r.decal).every((r) => r.map && r.roughnessMap && r.normalMap));
  materials.dispose();
  textures.dispose();
});

test('repeatFor gives real-world tiling, scaleUv applies it, and dispose frees materials and owned textures', () => {
  const materials = createMaterialLibrary({ THREE, preset: 'LOW', textures: createTextureLibrary({ THREE, preset: 'LOW', createCanvas: canvasStandIn }) });
  assert.deepEqual(materials.repeatFor('floor', 7, 6), [7 / 1.2, 6 / 1.2]);
  assert.deepEqual(materials.repeatFor('leather', 0.16, 0.23), [1, 1]);
  assert.equal(materials.built().length, 0, 'repeatFor generates nothing');
  const geometry = scaleUv(new THREE.PlaneGeometry(7, 6), materials.repeatFor('floor', 7, 6));
  const uv = geometry.getAttribute('uv');
  const maxU = Math.max(...Array.from({ length: uv.count }, (_, i) => uv.getX(i)));
  assert.ok(Math.abs(maxU - 7 / 1.2) < 1e-6);

  // Without a texture library, the material library makes its own and disposes it too.
  const owning = createMaterialLibrary({ THREE, preset: 'LOW' });
  assert.equal(owning.textures.preset, 'LOW');
  owning.dispose();
  assert.throws(() => owning.get('brass'), /disposed/);
  assert.throws(() => owning.textures.get('brass'), /disposed/);

  const textures = createTextureLibrary({ THREE, preset: 'LOW', createCanvas: canvasStandIn });
  const lib = createMaterialLibrary({ THREE, textures });
  const brass = lib.get('brass');
  const events = [];
  brass.addEventListener('dispose', () => events.push('material'));
  textures.get('brass').map.addEventListener('dispose', () => events.push('map'));
  lib.dispose();
  assert.deepEqual(events, ['material'], 'a borrowed texture library stays alive');
  textures.dispose();
  assert.deepEqual(events, ['material', 'map']);
  assert.throws(() => textures.get('brass'), /disposed/);
  assert.throws(() => lib.get('nope'), /disposed/);
  assert.throws(() => createMaterialLibrary({ THREE, textures: createTextureLibrary({ THREE, createCanvas: canvasStandIn }) }).get('marble'), RangeError);
});

test('anisotropy follows the renderer maximum and the preset cap', () => {
  const renderer = { capabilities: { getMaxAnisotropy: () => 16 } };
  const low = createTextureLibrary({ THREE, preset: 'LOW', renderer, createCanvas: canvasStandIn });
  const high = createTextureLibrary({ THREE, preset: 'HIGH', renderer: { capabilities: { getMaxAnisotropy: () => 4 } }, createCanvas: canvasStandIn });
  assert.equal(low.get('ink').map.anisotropy, 2);
  assert.equal(high.anisotropy, 4);
  low.setAnisotropy(8);
  assert.equal(low.get('ink').map.anisotropy, 8);
  low.dispose();
  high.dispose();
});
