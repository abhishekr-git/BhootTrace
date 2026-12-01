// BhootTrace 1.0 ("The Guest Who Never Left"): the 3D renderer (task 8.5).
//
//   import { createRenderer } from "/static/renderer3d.js";
//   const r = createRenderer(canvas, "BALANCED", { reducedMotion: false });
//   r.on("firstFrame", ({ ms }) => ...);   // room drawn; Hero_Objects follow in later frames
//   r.start();
//   await r.ready;                         // Hero_Objects built, materials warmed
//   r.setLightingState("B", { durationMs: 2500 });
//   r.setCameraPose({ position: [0, 1.55, 1.3], target: [0, 1, -0.4], fov: 50 });
//   r.setEnabledInteractions(["SELECT_SLIP"]);
//   const event = r.pick(x, y);            // x, y: CSS px from the canvas's top-left
//
// Returns { scene, camera, renderer, room, hero, setLightingState(name, { durationMs }),
// getLightingState(), setCameraPose({ position, target, fov }), play(effect, data),
// registerEffect(name, fn), setEnabledInteractions(events), pulse(eventName), interactiveObjects(),
// pick(x, y), pickAny(x, y, events?), hover(x, y), sceneReport(), invalidateShadows(), resize(), start(),
// stop(), ready, on(event, cb), off(event, cb), dispose() }.
//
// Events: "firstFrame" { ms, drawCalls, triangles } (replayed to late listeners),
// "ready", "contextlost", "contextrestored".
//
// Effects: registerEffect(name, fn); fn(ctx, data) may return nothing (done), a Promise,
// or a ticker (dt, elapsedSeconds) => true when finished. ctx = { THREE, scene, camera,
// renderer, room, hero, lights, setLightingState, invalidateShadows }. play() resolves
// true when the effect finishes and false for an unknown name. Built in: "flash"
// (moonlight flash, { intensity, durationMs }) and "lampDim" ({ to, durationMs }).
//
// Light rig (Lighting_States A, B, C are plain data in LIGHTING_STATES):
//   lamp     PointLight at room.anchors.lampFlame, warm; shadows at BALANCED (1024) and HIGH (2048)
//   window   SpotLight from room.anchors.windowLight through the window: cold moonlight in A and B,
//            warm dawn in C; shadows at HIGH only (2048)
//   lantern  PointLight at room.anchors.lantern, no shadow
//   mirror   PointLight beside the mirror, cold glow only in B, no shadow
//   hemi     HemisphereLight fill; FogExp2 and exposure per state; procedural PMREM environment
// LOW has no shadow-casting light (contact-shadow decals still show at every preset).
//
// Quality (quality-controller.js): the second argument is a Graphics mode, "AUTO" | "LOW" | "BALANCED" | "HIGH".
// An explicit preset behaves exactly as before. AUTO on a desktop is BALANCED. AUTO on a phone starts with a
// smaller canvas buffer, a small shadow map, no antialiasing and thinner rain and dust, and adapts the buffer
// size to the measured frame time. Only the WebGL canvas buffer is scaled; its CSS size stays the full viewport.
//   r.setQualityMode("LOW")      apply a mode live; returns { mode, preset, needsReload } (antialiasing and
//                                texture detail are fixed when the page loads, so they may need a reload)
//   r.setFrameHook(fn)           fn(nowMs) runs inside the single frame loop, just before each render
//   r.on("qualitychange", cb)    { mode, preset, tier, resolutionScale, pixelRatio, reason }
import * as THREE from "three";
import { responsivePose } from "./responsive-camera.js";
import {
  ATMOSPHERE_COUNTS, PIXEL_RATIO_CAP, QUALITY_MODES, SHADOW_MAP_SIZE, createQualityController, detectDevice, effectiveRatio, knobsFor, planQuality,
} from "./quality-controller.js";
import { buildRoom } from "./geometry/room.js";
import { buildHeroObjects } from "./geometry/hero.js";
import { createMaterialLibrary, MATERIAL_NAMES } from "./geometry/materials.js";

export { ATMOSPHERE_COUNTS, PIXEL_RATIO_CAP, SHADOW_MAP_SIZE }; // the presets live in quality-controller.js now
export const MIN_TARGET_PX = 44;

const hex = (h) => new THREE.Color(h);
const COOL_FLASH = new THREE.Color(0xc4d6ff);
export const LIGHTNING = Object.freeze({ riseMs: 70, fallMs: 170, minGapMs: 8000 }); // one soft flash, at most 240 ms

/** Lighting_States as data. Intensities are candela (point/spot) or unitless (hemisphere). */
export const LIGHTING_STATES = Object.freeze({
  // A: warm oil-lamp key, cold moonlight through the window, light haze.
  A: {
    lampColor: hex(0xffa850), lampIntensity: 10, lampFlicker: 0.07, lampInstability: 0,
    moonColor: hex(0x86a3e6), moonIntensity: 46, moonAngle: 0.3,
    hemiSky: hex(0x1d2744), hemiGround: hex(0x140e0a), hemiIntensity: 0.5,
    lanternColor: hex(0xff8a30), lanternIntensity: 1.8,
    mirrorColor: hex(0x9fc0ff), mirrorIntensity: 0,
    fogColor: hex(0x0d111d), fogDensity: 0.045, exposure: 1.0, envIntensity: 0.32,
  },
  // B: haunting. Cooler, higher contrast, faint cold glow near the mirror, unsteady lamp.
  B: {
    lampColor: hex(0xd69a68), lampIntensity: 3.4, lampFlicker: 0.2, lampInstability: 0.7,
    moonColor: hex(0x5a82e6), moonIntensity: 66, moonAngle: 0.3,
    hemiSky: hex(0x0d1a3c), hemiGround: hex(0x08080c), hemiIntensity: 0.24,
    lanternColor: hex(0xd8702c), lanternIntensity: 0.8,
    mirrorColor: hex(0x8fc0ff), mirrorIntensity: 6.5,
    fogColor: hex(0x050a1a), fogDensity: 0.072, exposure: 0.86, envIntensity: 0.2,
  },
  // C: dawn. Warm directional light through the window, less haze, steady lamp.
  C: {
    lampColor: hex(0xffb870), lampIntensity: 3.5, lampFlicker: 0, lampInstability: 0,
    moonColor: hex(0xffd8a0), moonIntensity: 190, moonAngle: 0.42,
    hemiSky: hex(0x6a6f88), hemiGround: hex(0x2b2520), hemiIntensity: 0.85,
    lanternColor: hex(0xff9c48), lanternIntensity: 0.7,
    mirrorColor: hex(0x9fc0ff), mirrorIntensity: 0,
    fogColor: hex(0x7d6e68), fogDensity: 0.02, exposure: 1.1, envIntensity: 0.5,
  },
});

const NUMBER_KEYS = ["lampIntensity", "lampFlicker", "lampInstability", "moonIntensity", "moonAngle", "hemiIntensity",
  "lanternIntensity", "mirrorIntensity", "fogDensity", "exposure", "envIntensity"];
const COLOR_KEYS = ["lampColor", "moonColor", "hemiSky", "hemiGround", "lanternColor", "mirrorColor", "fogColor"];
const MIN_BLEND_MS = 1000;
const MAX_BLEND_MS = 4000;
const DEFAULT_BLEND_MS = 2500;

function modeOf(mode) {
  const name = mode == null ? "BALANCED" : String(mode).toUpperCase();
  if (!QUALITY_MODES.includes(name)) throw new RangeError(`unknown Graphics_Preset "${mode}"`);
  return name;
}
const smooth = (x) => x * x * (3 - 2 * x);

// Smooth 1-D value noise in [0, 1] for the flame.
const hash = (n) => { const s = Math.sin(n * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); };
function vnoise(x) {
  const i = Math.floor(x);
  const f = x - i;
  const u = f * f * (3 - 2 * f);
  return hash(i) * (1 - u) + hash(i + 1) * u;
}
/** Organic flicker multiplier: slow drift, mid wobble, fast shimmer; rare dips when unstable. */
function flameFactor(t, amplitude, unstable) {
  if (amplitude <= 0 && unstable <= 0) return 1;
  let f = 1 + amplitude * (0.9 * (vnoise(t * 1.7) - 0.5) + 0.7 * (vnoise(t * 6.3 + 11) - 0.5) + 0.35 * (vnoise(t * 17 + 29) - 0.5));
  if (unstable > 0) {
    const dip = Math.max(0, (vnoise(t * 2.3 + 53) - 0.72) / 0.28);
    f -= unstable * dip * dip * 0.9;
    f += unstable * 0.5 * (vnoise(t * 31 + 7) - 0.5);
  }
  return Math.max(0.05, f);
}

const asVec3 = (v, fallback) => (v == null ? fallback.clone() : Array.isArray(v) ? new THREE.Vector3(...v) : new THREE.Vector3(v.x, v.y, v.z));

/** A small procedural environment (gradient dome, warm lamp panel, cold window panel) for brass and mirror. */
function buildEnvironment(renderer) {
  const env = new THREE.Scene();
  const disposables = [];
  const dome = new THREE.SphereGeometry(10, 24, 12);
  const pos = dome.getAttribute("position");
  const colors = new Float32Array(pos.count * 3);
  const lo = new THREE.Color(0x0c0907);
  const mid = new THREE.Color(0x232a3c);
  const hi = new THREE.Color(0x0e1220);
  const c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i) / 10;
    if (y < 0) c.copy(mid).lerp(lo, -y);
    else c.copy(mid).lerp(hi, y);
    c.toArray(colors, i * 3);
  }
  dome.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  const domeMat = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide });
  env.add(new THREE.Mesh(dome, domeMat));
  disposables.push(dome, domeMat);

  const panel = (w, h, rgb, position, lookAt) => {
    const g = new THREE.PlaneGeometry(w, h);
    const m = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, toneMapped: false });
    m.color.setRGB(...rgb);
    const mesh = new THREE.Mesh(g, m);
    mesh.position.set(...position);
    mesh.lookAt(...lookAt);
    env.add(mesh);
    disposables.push(g, m);
  };
  panel(3, 3, [7, 4.2, 2], [0.5, 6, -1], [0, 0, 0]); // warm lamp
  panel(5, 3, [2.2, 3.2, 5.5], [0, 2.5, -8], [0, 1.5, 0]); // cold window
  panel(2, 4, [1.2, 1.8, 3.2], [-8, 2, 1], [0, 1.5, 0]); // cold side bounce
  panel(4, 1.5, [1.6, 0.9, 0.45], [0, 0.6, 7], [0, 1.2, 0]); // warm low bounce

  const pmrem = new THREE.PMREMGenerator(renderer);
  const target = pmrem.fromScene(env, 0.04);
  pmrem.dispose();
  for (const d of disposables) d.dispose();
  return target;
}

// Small seeded random numbers so the haze and the rain look the same on every run.
function seeded(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const DUST_OPACITY = Object.freeze({ A: 0.45, B: 0.7, C: 0.3 });

/**
 * Slow dust motes in the lamp's light (one Points draw, off at LOW) and rain streaks
 * outside the window (one LineSegments draw). Both are moved on the CPU: a few hundred points.
 */
function createAtmosphere({ anchors, presetName, reducedMotion }) {
  const counts = ATMOSPHERE_COUNTS[presetName];
  const group = new THREE.Group();
  group.name = "atmosphere";
  const disposables = [];
  const random = seeded(1031);
  let dust = null;
  let rain = null;
  let rainLevel = 1;
  let dustOpacity = DUST_OPACITY.A;
  let dustTarget = DUST_OPACITY.A;
  const centre = anchors.lampFlame.clone().add(new THREE.Vector3(0, 0.12, 0.1));
  const half = new THREE.Vector3(0.85, 0.55, 0.75);
  const halfXyz = [half.x, half.y, half.z];
  let activeDust = counts.dust; // how many of the built particles are drawn and moved (setDensity)
  let activeRain = counts.rain;

  if (counts.dust > 0) {
    const n = counts.dust;
    const positions = new Float32Array(n * 3);
    const colors = new Float32Array(n * 3);
    const drift = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      positions.set([(random() * 2 - 1) * half.x, (random() * 2 - 1) * half.y, (random() * 2 - 1) * half.z], i * 3);
      drift.set([(random() - 0.5) * 0.03, 0.006 + random() * 0.014, (random() - 0.5) * 0.03], i * 3);
      const b = 0.35 + 0.65 * random();
      colors.set([b, b * 0.92, b * 0.8], i * 3);
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    let map = null;
    if (typeof document !== "undefined") {
      const c = document.createElement("canvas");
      c.width = c.height = 32;
      const g = c.getContext("2d");
      const grad = g.createRadialGradient(16, 16, 0, 16, 16, 16);
      grad.addColorStop(0, "rgba(255,255,255,1)");
      grad.addColorStop(1, "rgba(255,255,255,0)");
      g.fillStyle = grad;
      g.fillRect(0, 0, 32, 32);
      map = new THREE.CanvasTexture(c);
      map.colorSpace = THREE.SRGBColorSpace;
    }
    const material = new THREE.PointsMaterial({
      size: 0.016, vertexColors: true, map, transparent: true, opacity: dustOpacity, depthWrite: false,
      blending: THREE.AdditiveBlending, fog: false, sizeAttenuation: true,
    });
    dust = new THREE.Points(geometry, material);
    dust.name = "dustMotes";
    dust.position.copy(centre);
    dust.frustumCulled = false;
    dust.userData = { positions, drift };
    group.add(dust);
    disposables.push(geometry, material, map);
  }

  if (counts.rain > 0) {
    const box = anchors.rainVolume;
    const size = box.getSize(new THREE.Vector3());
    const n = counts.rain;
    const heads = new Float32Array(n * 3);
    const lengths = new Float32Array(n);
    const speeds = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      heads.set([box.min.x + random() * size.x, box.min.y + random() * size.y, box.min.z + random() * size.z], i * 3);
      lengths[i] = 0.14 + 0.2 * random();
      speeds[i] = 5.5 + 3 * random();
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(n * 6), 3));
    const material = new THREE.LineBasicMaterial({ color: 0xa9bde0, transparent: true, opacity: 0.32, depthWrite: false, fog: false });
    rain = new THREE.LineSegments(geometry, material);
    rain.name = "rainStreaks";
    rain.frustumCulled = false;
    rain.userData = { heads, lengths, speeds, box, size };
    group.add(rain);
    disposables.push(geometry, material);
  }

  /** Show a share (0 to 1) of the built rain streaks and dust motes. */
  function setDensity({ rain: rainShare = 1, dust: dustShare = 1 } = {}) {
    activeRain = rain ? Math.round(rain.userData.lengths.length * Math.min(1, Math.max(0, rainShare))) : 0;
    activeDust = dust ? Math.round(dust.userData.positions.length / 3 * Math.min(1, Math.max(0, dustShare))) : 0;
    if (rain) rain.geometry.setDrawRange(0, activeRain * 2);
    if (dust) {
      dust.geometry.setDrawRange(0, activeDust);
      dust.visible = activeDust > 0;
    }
  }

  function update(dt, lightingName, speedScale = 1) {
    if (dust && activeDust > 0) {
      dustTarget = DUST_OPACITY[lightingName] ?? DUST_OPACITY.A;
      dustOpacity += (dustTarget - dustOpacity) * Math.min(1, dt * 1.2);
      dust.material.opacity = dustOpacity;
      const { positions, drift } = dust.userData;
      const k = dt * (reducedMotion ? 0.25 : 1) * speedScale;
      for (let i = 0; i < activeDust * 3; i += 3) {
        positions[i] += drift[i] * k;
        positions[i + 1] += drift[i + 1] * k;
        positions[i + 2] += drift[i + 2] * k;
        for (let a = 0; a < 3; a++) {
          const h = halfXyz[a];
          if (positions[i + a] > h) positions[i + a] -= 2 * h;
          else if (positions[i + a] < -h) positions[i + a] += 2 * h;
        }
      }
      dust.geometry.attributes.position.needsUpdate = true;
    }
    if (rain) {
      rain.visible = rainLevel > 0.01 && activeRain > 0;
      rain.material.opacity = 0.32 * rainLevel;
      if (rain.visible) {
        const { heads, lengths, speeds, box, size } = rain.userData;
        const out = rain.geometry.attributes.position.array;
        const fall = reducedMotion ? 0.4 : 1;
        for (let i = 0; i < activeRain; i++) {
          heads[i * 3 + 1] -= speeds[i] * dt * fall;
          heads[i * 3] -= speeds[i] * dt * fall * 0.12;
          if (heads[i * 3 + 1] < box.min.y) {
            heads[i * 3 + 1] += size.y;
            heads[i * 3] = box.min.x + ((heads[i * 3] - box.min.x + size.x * 3) % size.x);
          }
          const o = i * 6;
          out[o] = heads[i * 3]; out[o + 1] = heads[i * 3 + 1]; out[o + 2] = heads[i * 3 + 2];
          out[o + 3] = heads[i * 3] + lengths[i] * 0.12; out[o + 4] = heads[i * 3 + 1] + lengths[i]; out[o + 5] = heads[i * 3 + 2];
        }
        rain.geometry.attributes.position.needsUpdate = true;
      }
    }
  }

  return {
    group,
    update,
    setDensity,
    setRain: (v) => { rainLevel = Math.min(1, Math.max(0, Number.isFinite(v) ? v : 1)); },
    get rain() { return rainLevel; },
    get dustCount() { return dust ? activeDust : 0; },
    get streakCount() { return rain ? activeRain : 0; },
    dispose() { for (const d of disposables) d?.dispose?.(); group.removeFromParent(); },
  };
}

function materialsOf(object) {
  const out = [];
  object.traverse((o) => {
    if (!o.material) return;
    for (const m of Array.isArray(o.material) ? o.material : [o.material]) out.push(m);
  });
  return out;
}

export function createRenderer(canvas, preset, opts = {}) {
  const t0 = performance.now();
  const device = opts.device ?? detectDevice();
  const dprNow = () => opts.devicePixelRatio ?? globalThis.devicePixelRatio ?? 1;
  let plan = planQuality(modeOf(preset), device, dprNow());
  const presetName = plan.preset; // textures and geometry detail are built with this, for the page's life
  const builtAntialias = plan.antialias; // fixed when the WebGL context is made
  let tier = 0; // Auto on a phone: 0 = medium, 1 = low
  let scale = plan.startScale; // Auto on a phone: canvas buffer scale, 0.6 to 1
  let knobs = knobsFor(plan, tier, presetName);
  let controller = null;
  const reducedMotion = Boolean(opts.reducedMotion);
  const flickerScale = opts.flicker ?? (reducedMotion ? 0.35 : 1);

  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: plan.antialias,
    powerPreference: "high-performance",
    preserveDrawingBuffer: Boolean(opts.preserveDrawingBuffer),
  });
  renderer.setPixelRatio(effectiveRatio(dprNow(), knobs.cap, scale));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1;
  renderer.shadowMap.enabled = knobs.shadowSize > 0;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.shadowMap.autoUpdate = false; // refreshed every second frame, or when invalidated

  const scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(0x0d111d, 0.045);
  scene.background = new THREE.Color(0x05070c);
  const camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.05, 40);
  camera.position.set(0, 1.55, 1.3);
  camera.lookAt(0, 1, -0.4);

  const envTarget = buildEnvironment(renderer);
  scene.environment = envTarget.texture;

  // Materials and room first: the first frame needs nothing else.
  const materials = createMaterialLibrary({ THREE, preset: presetName, renderer });
  const room = buildRoom({ THREE, materials, preset: presetName });
  scene.add(room.group);
  // The lamp's own fount and burner surround the flame light and would shadow the whole room.
  room.objects.oilLamp?.traverse((o) => { if (o.isMesh) o.castShadow = false; });
  let hero = null;

  // ---- Lights
  const { anchors } = room;
  const lamp = new THREE.PointLight(0xffa850, 10, 0, 2);
  lamp.name = "lamp";
  lamp.position.copy(anchors.lampFlame);
  const window_ = new THREE.SpotLight(0x86a3e6, 46, 0, 0.3, 0.6, 2);
  window_.name = "window";
  window_.position.copy(anchors.windowLight.position);
  window_.target.position.copy(anchors.windowLight.target);
  const lantern = new THREE.PointLight(0xff8a30, 1.8, 6, 2);
  lantern.name = "lantern";
  lantern.position.copy(anchors.lantern).add(new THREE.Vector3(0, 0.02, 0));
  const mirror = new THREE.PointLight(0x9fc0ff, 0, 4, 2);
  mirror.name = "mirror";
  mirror.position.copy(anchors.mirror).add(new THREE.Vector3(-0.45, -0.1, 0));
  const hemi = new THREE.HemisphereLight(0x1d2744, 0x140e0a, 0.5);
  hemi.name = "hemisphere";
  const lights = { lamp, window: window_, lantern, mirror, hemi };
  scene.add(lamp, window_, window_.target, lantern, mirror, hemi);

  const atmosphere = createAtmosphere({ anchors, presetName, reducedMotion });
  scene.add(atmosphere.group);
  atmosphere.setDensity(knobs);

  lamp.shadow.camera.near = 0.08;
  lamp.shadow.camera.far = 12;
  lamp.shadow.bias = -0.0006;
  lamp.shadow.normalBias = 0.02;
  lamp.shadow.radius = 3;
  window_.shadow.camera.near = 2;
  window_.shadow.camera.far = 16;
  window_.shadow.bias = -0.0004;
  window_.shadow.normalBias = 0.03;
  window_.shadow.radius = 2;
  let shadowDirty = true;

  // Shadows follow `knobs`: the lamp casts at BALANCED and HIGH (size per preset), the window light at HIGH only.
  function setCaster(light, on, size) {
    if (on && light.shadow.mapSize.x !== size) {
      light.shadow.mapSize.set(size, size);
      light.shadow.map?.dispose();
      light.shadow.map = null;
    }
    if (light.castShadow === on) return;
    light.castShadow = on;
    if (!on) { light.shadow.map?.dispose(); light.shadow.map = null; } // give the GPU memory back
  }
  function applyShadows() {
    const wasEnabled = renderer.shadowMap.enabled;
    if (knobs.shadowSize > 0) renderer.shadowMap.enabled = true;
    setCaster(lamp, knobs.shadowSize > 0, knobs.shadowSize);
    setCaster(window_, knobs.windowShadow, 2048);
    if (renderer.shadowMap.enabled !== wasEnabled) for (const m of materialsOf(scene)) m.needsUpdate = true; // shaders gain shadow code
    shadowDirty = true;
  }
  applyShadows();

  // ---- Lighting_State blending
  const cur = { ...Object.fromEntries(NUMBER_KEYS.map((k) => [k, LIGHTING_STATES.A[k]])), ...Object.fromEntries(COLOR_KEYS.map((k) => [k, LIGHTING_STATES.A[k].clone()])) };
  let stateName = "A";
  let blend = null; // { from, to, start, ms, resolve }
  let lampScale = 1; // "lampDim" effect
  let flashBoost = 0; // "flash" effect
  let thunderK = 0; // the soft lightning flash (0 to 1), from 'bhoot:thunder'
  const lightning = { start: -Infinity, last: -Infinity, count: 0 };

  function snapshot() {
    return { ...Object.fromEntries(NUMBER_KEYS.map((k) => [k, cur[k]])), ...Object.fromEntries(COLOR_KEYS.map((k) => [k, cur[k].clone()])) };
  }
  function mix(from, to, k) {
    for (const key of NUMBER_KEYS) cur[key] = from[key] + (to[key] - from[key]) * k;
    for (const key of COLOR_KEYS) cur[key].lerpColors(from[key], to[key], k);
  }

  function applyLighting(t) {
    lamp.color.copy(cur.lampColor);
    lamp.intensity = cur.lampIntensity * lampScale * flameFactor(t, cur.lampFlicker * flickerScale, cur.lampInstability * flickerScale);
    window_.color.copy(cur.moonColor);
    if (thunderK > 0) window_.color.lerp(COOL_FLASH, 0.55 * thunderK);
    window_.intensity = cur.moonIntensity * (1 + 1.5 * thunderK) + flashBoost;
    window_.angle = cur.moonAngle;
    hemi.color.copy(cur.hemiSky);
    hemi.groundColor.copy(cur.hemiGround);
    hemi.intensity = cur.hemiIntensity + 0.3 * thunderK;
    lantern.color.copy(cur.lanternColor);
    lantern.intensity = cur.lanternIntensity * (0.94 + 0.05 * Math.sin(t * 5.3) + 0.02 * Math.sin(t * 13.1 + 0.7));
    mirror.color.copy(cur.mirrorColor);
    mirror.intensity = cur.mirrorIntensity * (0.85 + 0.15 * vnoise(t * 0.9 + 3));
    scene.fog.color.copy(cur.fogColor);
    scene.fog.density = cur.fogDensity;
    scene.background.copy(cur.fogColor).multiplyScalar(0.5);
    renderer.toneMappingExposure = cur.exposure + 0.12 * thunderK;
    scene.environmentIntensity = cur.envIntensity;
  }

  function setLightingState(name, { durationMs } = {}) {
    const key = String(name).toUpperCase();
    const to = LIGHTING_STATES[key];
    if (!to) throw new RangeError(`unknown Lighting_State "${name}"`);
    const ms = durationMs === 0 ? 0 : Math.min(MAX_BLEND_MS, Math.max(MIN_BLEND_MS, durationMs ?? DEFAULT_BLEND_MS));
    if (blend) blend.resolve(false);
    stateName = key;
    if (key !== "C") atmosphere.setRain(1); // a new night: the storm is back
    shadowDirty = true;
    if (ms === 0) {
      blend = null;
      mix(to, to, 0);
      applyLighting(clockTime);
      return Promise.resolve(true);
    }
    return new Promise((resolve) => {
      blend = { from: snapshot(), to, start: performance.now(), ms, resolve };
    });
  }

  // ---- Camera
  // The pose the Camera_Director asked for. The window decides the framing: a narrow or short window renders a copy that
  // keeps the designed horizontal view, pulls back per anchor and tilts the key objects into the free band between the
  // Case Board and the buttons (responsive-camera.js). A 16:9 desktop window renders the designed pose unchanged.
  const designPose = { position: null, target: null, fov: camera.fov, blend: null };
  function applyPose() {
    if (!designPose.position || !designPose.target) return;
    // The size resize() last applied (not a fresh layout read: this runs every frame while the camera moves).
    const pose = responsivePose(designPose, sizedW > 0 ? { width: sizedW, height: sizedH } : { width: 1280, height: 720 }, designPose.blend);
    camera.position.copy(asVec3(pose.position, camera.position));
    camera.lookAt(asVec3(pose.target, new THREE.Vector3(0, 1, -0.4)));
    if (pose.fov !== camera.fov) {
      camera.fov = pose.fov;
      camera.updateProjectionMatrix();
    }
    camera.updateMatrixWorld(true);
  }
  const sameXyz = (a, b) => a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
  const sameBlend = (a, b) => (!a && !b) || (!!a && !!b && a.to === b.to && a.from === b.from && a.t === b.t);
  function setCameraPose({ position, target, fov, blend = null } = {}) {
    // The camera director sends the pose every frame; when nothing moved there is nothing to redo.
    if (Array.isArray(position) && Array.isArray(target) && designPose.position && designPose.target
      && fov === designPose.fov && sameXyz(position, designPose.position) && sameXyz(target, designPose.target) && sameBlend(blend, designPose.blend)) return;
    if (position) designPose.position = asVec3(position, camera.position).toArray();
    if (target) designPose.target = asVec3(target, new THREE.Vector3(0, 1, -0.4)).toArray();
    if (fov != null) designPose.fov = fov;
    designPose.blend = blend ? { ...blend } : null;
    if (!designPose.position || !designPose.target) {
      if (position) camera.position.copy(asVec3(position, camera.position));
      if (target) camera.lookAt(asVec3(target, new THREE.Vector3(0, 1, -0.4)));
      if (fov != null && fov !== camera.fov) { camera.fov = fov; camera.updateProjectionMatrix(); }
      camera.updateMatrixWorld(true);
      return;
    }
    applyPose();
  }

  // ---- Effects
  const effects = new Map();
  const running = []; // { ticker, resolve, elapsed }
  const effectContext = () => ({ THREE, scene, camera, renderer, room, hero, lights, setLightingState, invalidateShadows: () => { shadowDirty = true; } });
  function registerEffect(name, fn) {
    if (typeof fn !== "function") throw new TypeError("registerEffect needs a function");
    effects.set(name, fn);
  }
  function play(effect, data) {
    const fn = effects.get(effect);
    if (!fn) return Promise.resolve(false);
    shadowDirty = true;
    const out = fn(effectContext(), data);
    if (typeof out === "function") return new Promise((resolve) => running.push({ ticker: out, resolve, elapsed: 0 }));
    return Promise.resolve(out).then(() => true);
  }
  registerEffect("flash", (_ctx, { intensity = 160, durationMs = 350 } = {}) => {
    const d = Math.max(0.05, durationMs / 1000);
    return (dt, el) => {
      const k = Math.max(0, 1 - el / d);
      flashBoost = intensity * k * k * (0.8 + 0.2 * Math.sin(el * 60));
      if (el >= d) { flashBoost = 0; return true; }
      return false;
    };
  });
  registerEffect("lampDim", (_ctx, { to = 0.25, durationMs = 1500 } = {}) => {
    const from = lampScale;
    const d = Math.max(0.05, durationMs / 1000);
    return (dt, el) => {
      const k = Math.min(1, el / d);
      lampScale = from + (to - from) * (k * k * (3 - 2 * k));
      return k >= 1;
    };
  });

  // ---- Interactions
  let enabled = new Set();
  let hovered = null;
  const highlights = new Map(); // hit mesh -> Group
  const highlightGeometry = [];
  const fillMat = new THREE.MeshBasicMaterial({ color: 0xffc87a, transparent: true, opacity: 0.1, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, fog: false });
  const hoverFillMat = fillMat.clone();
  hoverFillMat.color.set(0xfff0c8);
  hoverFillMat.opacity = 0.3;
  const edgeMat = new THREE.LineBasicMaterial({ color: 0xffd9a0, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, fog: false });
  const hoverEdgeMat = edgeMat.clone();
  hoverEdgeMat.color.set(0xffffff);
  hoverEdgeMat.opacity = 0.95;

  function buildHighlights() {
    for (const hit of hero.hits) {
      const g = new THREE.Group();
      g.name = `highlight:${hit.userData.interaction}`;
      const edges = new THREE.EdgesGeometry(hit.geometry);
      highlightGeometry.push(edges);
      const fill = new THREE.Mesh(hit.geometry, fillMat);
      const line = new THREE.LineSegments(edges, edgeMat);
      fill.renderOrder = line.renderOrder = 5;
      fill.userData.highlight = line.userData.highlight = true;
      g.add(fill, line);
      g.position.copy(hit.position);
      g.quaternion.copy(hit.quaternion);
      g.scale.copy(hit.scale);
      g.visible = false;
      hit.parent.add(g);
      highlights.set(hit, g);
    }
  }
  const activeHits = () => (hero ? hero.activeHits([...enabled]) : []);
  // Enabled targets always breathe a warm rim (slow, ~3 s); hover or touch strengthens it. Reduced motion: a static soft rim.
  // Dawn (state C) is bright, so the rim is a deeper amber and a little stronger to stay visible there.
  function updateHighlights(t) {
    if (!hero) return;
    const active = new Set(activeHits());
    const still = motionReduced();
    const pulse = still ? 0.5 : 0.5 + 0.5 * Math.sin(t * 2.0);
    const dawn = stateName === "C";
    fillMat.opacity = (dawn ? 0.14 : 0.1) + 0.08 * pulse;
    edgeMat.opacity = (dawn ? 0.7 : 0.5) + 0.3 * pulse;
    edgeMat.color.set(dawn ? 0xff9a3c : 0xffd9a0);
    const nowMs = performance.now();
    const pulsing = pulsedEvents.size > 0 && nowMs < pulseUntil;
    for (const [hit, g] of highlights) {
      const on = active.has(hit);
      g.visible = on;
      if (on) {
        // A hint-ladder pulse flashes the hover look about once a second (never faster).
        const isHover = hit === hovered || (pulsing && pulsedEvents.has(hit.userData.interaction) && Math.sin(nowMs / 160) > 0);
        g.children[0].material = isHover ? hoverFillMat : fillMat;
        g.children[1].material = isHover ? hoverEdgeMat : edgeMat;
      }
    }
  }
  let pulsedEvents = new Set();
  let pulseUntil = 0;
  /** Hint ladder: flash the highlight of an enabled interaction (an event name or a list) for a couple of seconds. The caller skips it under reduced motion. */
  function pulse(eventName, ms = 2600) {
    pulsedEvents = new Set((Array.isArray(eventName) ? eventName : [eventName]).filter((e) => typeof e === "string"));
    pulseUntil = performance.now() + ms;
  }
  function setEnabledInteractions(events) {
    enabled = new Set(events ?? []);
    if (hovered && !enabled.has(hovered.userData.interaction)) hovered = null;
    canvas.style.cursor = hovered ? "pointer" : "";
  }
  const interactiveObjects = () => activeHits();

  // The canvas CSS box is the one truth for the camera aspect, the buffer, the raycasts and the object tags: the exact
  // (fractional) rectangle the browser lays out, so the picture is never stretched (a phone at 2.625 pixels per CSS pixel).
  function cssSize() {
    const rect = canvas.getBoundingClientRect?.();
    const w = rect?.width || canvas.clientWidth || (canvas.width / renderer.getPixelRatio()) || 1280;
    const h = rect?.height || canvas.clientHeight || (canvas.height / renderer.getPixelRatio()) || 720;
    return { w, h };
  }
  const corner = new THREE.Vector3();
  /** Screen rectangle (CSS px) of a hit box, plus the same rectangle grown to at least 44 x 44. */
  function screenRect(hit) {
    hit.updateWorldMatrix(true, false);
    camera.updateMatrixWorld(true);
    if (!hit.geometry.boundingBox) hit.geometry.computeBoundingBox();
    const { min, max } = hit.geometry.boundingBox;
    const { w, h } = cssSize();
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, seen = 0;
    for (let i = 0; i < 8; i++) {
      corner.set(i & 1 ? max.x : min.x, i & 2 ? max.y : min.y, i & 4 ? max.z : min.z).applyMatrix4(hit.matrixWorld);
      const view = corner.clone().applyMatrix4(camera.matrixWorldInverse);
      if (view.z > -camera.near) continue; // behind the camera
      corner.project(camera);
      const px = ((corner.x + 1) / 2) * w;
      const py = ((1 - corner.y) / 2) * h;
      x0 = Math.min(x0, px); x1 = Math.max(x1, px); y0 = Math.min(y0, py); y1 = Math.max(y1, py);
      seen++;
    }
    if (!seen) return null;
    const cx = (x0 + x1) / 2;
    const cy = (y0 + y1) / 2;
    const rw = x1 - x0;
    const rh = y1 - y0;
    const ew = Math.max(rw, MIN_TARGET_PX);
    const eh = Math.max(rh, MIN_TARGET_PX);
    return { cx, cy, width: rw, height: rh, effectiveWidth: ew, effectiveHeight: eh, effective: [cx - ew / 2, cy - eh / 2, cx + ew / 2, cy + eh / 2] };
  }

  const raycaster = new THREE.Raycaster();
  function locate(x, y, list = activeHits()) {
    if (!list.length) return null;
    const { w, h } = cssSize();
    camera.updateMatrixWorld(true);
    raycaster.setFromCamera(new THREE.Vector2((x / w) * 2 - 1, -(y / h) * 2 + 1), camera);
    const direct = raycaster.intersectObjects(list, false)[0];
    if (direct) return direct.object;
    let best = null;
    let bestD = Infinity;
    for (const hit of list) {
      const r = screenRect(hit);
      if (!r) continue;
      const [a, b, c, d] = r.effective;
      if (x < a || x > c || y < b || y > d) continue;
      const dist = Math.hypot(x - r.cx, y - r.cy);
      if (dist < bestD) { bestD = dist; best = hit; }
    }
    return best;
  }
  const pick = (x, y) => locate(x, y)?.userData.interaction ?? null;
  /** Like pick, but also finds shown objects that are not enabled (so the UI can say why a click did nothing). `events` limits the search. */
  function pickAny(x, y, events = null) {
    if (!hero) return null;
    const wanted = Array.isArray(events) ? events : undefined;
    return locate(x, y, hero.activeHits(wanted))?.userData.interaction ?? null;
  }
  function hover(x, y) {
    hovered = locate(x, y);
    canvas.style.cursor = hovered ? "pointer" : "";
    return hovered?.userData.interaction ?? null;
  }

  // ---- Events
  const listeners = new Map();
  const fired = new Map(); // events replayed to late listeners
  function emit(name, payload, replay = false) {
    if (replay) fired.set(name, payload);
    for (const cb of [...(listeners.get(name) ?? [])]) {
      try { cb(payload); } catch (e) { console.error(e); }
    }
  }
  function on(name, cb) {
    if (!listeners.has(name)) listeners.set(name, new Set());
    listeners.get(name).add(cb);
    if (fired.has(name)) queueMicrotask(() => { if (listeners.get(name)?.has(cb)) cb(fired.get(name)); });
    return () => off(name, cb);
  }
  function off(name, cb) { listeners.get(name)?.delete(cb); }

  // ---- Frame loop
  let clockTime = 0;
  let lastNow = 0;
  let lastLoopAt = 0; // the previous frame's timestamp, for the quality controller (0 after a pause)
  let frameNo = 0;
  let loopOn = false;
  let rafId = 0; // the staged start (boot)
  let loopId = 0; // the frame loop
  let frameHook = null;
  let wasPortrait = null;
  let contextLost = false;
  let disposed = false;
  let firstFrameMs = null;

  let sizedW = 0;
  let sizedH = 0;
  let sizedRatio = 0;
  function resize(width, height) {
    const size = cssSize();
    const w = Math.max(1, width ?? size.w);
    const h = Math.max(1, height ?? size.h);
    const ratio = renderer.getPixelRatio();
    // The drawing buffer is only reallocated when the box really changed (setSize clears it).
    if (Math.abs(w - sizedW) > 0.01 || Math.abs(h - sizedH) > 0.01 || ratio !== sizedRatio) {
      renderer.setSize(w, h, false);
      sizedW = w; sizedH = h; sizedRatio = ratio;
    }
    const portrait = h > w;
    if (wasPortrait !== null && portrait !== wasPortrait) controller?.reset("orientation", performance.now());
    wasPortrait = portrait;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    applyPose();
    shadowDirty = true;
    emit("resize", { width: w, height: h, aspect: w / h });
  }
  // Resizes arrive in bursts (a rotation, the address bar sliding away, a split-screen drag). The first one is applied on
  // the next frame, and a trailing one a moment later picks up the settled size (some browsers report the old size right
  // after an orientation change).
  const RESIZE_SETTLE_MS = 120;
  let resizeFrame = 0;
  let resizeTimer = 0;
  function scheduleResize(settleMs = RESIZE_SETTLE_MS) {
    if (disposed) return;
    if (!resizeFrame) resizeFrame = requestAnimationFrame(() => { resizeFrame = 0; if (!disposed) resize(); });
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => { resizeTimer = 0; if (!disposed) resize(); }, settleMs);
  }

  function renderFrame(now) {
    const dt = lastNow ? Math.min(0.1, (now - lastNow) / 1000) : 0;
    lastNow = now;
    clockTime += dt;
    if (blend) {
      const k = Math.min(1, (now - blend.start) / blend.ms);
      mix(blend.from, blend.to, k * k * (3 - 2 * k));
      shadowDirty = true;
      if (k >= 1) { const { resolve } = blend; blend = null; resolve(true); }
    }
    for (let i = running.length - 1; i >= 0; i--) {
      const e = running[i];
      e.elapsed += dt;
      shadowDirty = true;
      if (e.ticker(dt, e.elapsed)) { running.splice(i, 1); e.resolve(true); }
    }
    room.update(dt, clockTime);
    const flashAge = now - lightning.start;
    thunderK = flashAge < 0 || flashAge >= LIGHTNING.riseMs + LIGHTNING.fallMs ? 0
      : flashAge < LIGHTNING.riseMs ? smooth(flashAge / LIGHTNING.riseMs)
        : 1 - smooth((flashAge - LIGHTNING.riseMs) / LIGHTNING.fallMs);
    if (thunderK > 0) shadowDirty = true;
    atmosphere.update(dt, stateName);
    applyLighting(clockTime);
    updateHighlights(clockTime);
    renderer.shadowMap.needsUpdate = shadowDirty || frameNo % knobs.shadowEvery === 0;
    shadowDirty = false;
    renderer.render(scene, camera);
    frameNo++;
  }

  const schedule = (fn) => (rafId = requestAnimationFrame(fn));
  // The one frame loop. The host's per-frame work (camera, HUD) runs through setFrameHook, so there is one rAF, not two.
  function loop(now) {
    if (!loopOn || disposed) return;
    loopId = requestAnimationFrame(loop);
    if (document.hidden || contextLost) return;
    if (controller && lastLoopAt) controller.frame(now - lastLoopAt, now);
    lastLoopAt = now;
    if (frameHook) {
      try { frameHook(now); } catch (e) { console.error(e); }
    }
    renderFrame(now);
  }
  function start() {
    if (loopOn || disposed) return;
    loopOn = true;
    lastNow = 0;
    lastLoopAt = 0;
    loopId = requestAnimationFrame(loop);
  }
  function stop() {
    loopOn = false;
    cancelAnimationFrame(loopId);
  }
  // A hidden tab draws nothing: the loop is cancelled, and starts again when the tab is shown. The story keeps its state.
  function onVisibility() {
    lastNow = 0;
    lastLoopAt = 0;
    shadowDirty = true;
    controller?.reset(document.hidden ? "hidden" : "visible", performance.now());
    cancelAnimationFrame(loopId);
    if (!document.hidden && loopOn && !disposed) loopId = requestAnimationFrame(loop);
  }
  document.addEventListener("visibilitychange", onVisibility);
  function onLost(e) {
    e.preventDefault();
    contextLost = true;
    emit("contextlost", {});
  }
  function onRestored() {
    contextLost = false;
    lastNow = 0;
    lastLoopAt = 0;
    controller?.reset("contextrestored", performance.now());
    shadowDirty = true;
    emit("contextrestored", {});
  }
  canvas.addEventListener("webglcontextlost", onLost);
  canvas.addEventListener("webglcontextrestored", onRestored);
  const resizeObserver = typeof ResizeObserver === "function" ? new ResizeObserver(() => scheduleResize()) : null;
  resizeObserver?.observe(canvas);
  const onViewportChange = () => scheduleResize();
  const onOrientation = () => scheduleResize(350);
  globalThis.addEventListener?.("resize", onViewportChange);
  globalThis.addEventListener?.("orientationchange", onOrientation);
  globalThis.visualViewport?.addEventListener?.("resize", onViewportChange);

  // ---- Lightning: one soft cool flash per 'bhoot:thunder' (the Audio_Director sends it, and never
  // in the Intentional_Silence). Off under reduced motion, in the dawn, and at most once per 8 s.
  const motionReduced = () => reducedMotion || document.body?.dataset?.reducedEffects === "on"
    || globalThis.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches === true;
  function onThunder() {
    if (disposed || stateName === "C" || motionReduced()) return;
    const now = performance.now();
    if (now - lightning.last < LIGHTNING.minGapMs) return;
    lightning.start = lightning.last = now;
    lightning.count++;
  }
  globalThis.addEventListener?.("bhoot:thunder", onThunder);

  // ---- Quality: live changes and the Auto controller
  function qualityInfo() {
    return { mode: plan.mode, preset: knobs.preset, assetPreset: presetName, tier, resolutionScale: scale, pixelRatio: renderer.getPixelRatio(), adaptive: plan.adaptive, mobile: device.mobile };
  }
  /** Set the canvas buffer's pixel ratio. The canvas CSS size is untouched (setSize with updateStyle false), so HTML stays sharp. */
  function applyResolution() {
    const ratio = effectiveRatio(dprNow(), knobs.cap, scale);
    if (ratio === renderer.getPixelRatio()) return;
    renderer.setPixelRatio(ratio); // re-applies the last size at the new ratio
    shadowDirty = true;
  }
  function onQualityChange({ scale: nextScale, tier: nextTier, reason }) {
    scale = nextScale;
    if (nextTier !== tier) {
      tier = nextTier;
      knobs = knobsFor(plan, tier, presetName);
      applyShadows();
      atmosphere.setDensity(knobs);
    }
    applyResolution();
    emit("qualitychange", { ...qualityInfo(), reason });
  }
  function makeController() {
    controller = plan.adaptive ? createQualityController({ start: { scale, tier }, tiers: plan.tiers, onChange: onQualityChange }) : null;
    lastLoopAt = 0;
  }
  function setQualityMode(mode) {
    plan = planQuality(modeOf(mode), device, dprNow());
    tier = 0;
    scale = plan.startScale;
    knobs = knobsFor(plan, tier, presetName);
    makeController();
    applyShadows();
    atmosphere.setDensity(knobs);
    applyResolution();
    emit("qualitychange", { ...qualityInfo(), reason: "mode" });
    return { mode: plan.mode, preset: knobs.preset, needsReload: plan.antialias !== builtAntialias || plan.preset !== presetName };
  }
  makeController();

  resize();
  applyLighting(0);

  // ---- Staged start: first frame as soon as the room exists, then Hero_Objects, then warm the rest.
  let resolveReady;
  const ready = new Promise((resolve) => { resolveReady = resolve; });
  let stage = 0;
  let warmQueue = null;
  function boot(now) {
    if (disposed) return;
    if (contextLost || document.hidden) return void schedule(boot);
    if (stage === 0) {
      renderFrame(now);
      renderer.getContext().finish();
      firstFrameMs = performance.now() - t0;
      stage = 1;
      emit("firstFrame", { ms: firstFrameMs, drawCalls: renderer.info.render.calls, triangles: renderer.info.render.triangles }, true);
    } else if (stage === 1) {
      hero = buildHeroObjects({ THREE, materials, preset: presetName });
      scene.add(hero.group);
      buildHighlights();
      shadowDirty = true;
      warmQueue = MATERIAL_NAMES.filter((n) => !materials.built().includes(n));
      stage = 2;
    } else if (warmQueue.length) {
      materials.get(warmQueue.shift());
    } else {
      stage = 3;
      controller?.reset("ready", performance.now()); // the start-up hitches are not a speed measurement
      emit("ready", { ms: performance.now() - t0 }, true);
      resolveReady(true);
      return;
    }
    schedule(boot);
  }
  schedule(boot);

  // ---- Report
  function sceneReport() {
    const lightRows = [lamp, window_, lantern, mirror, hemi].map((l) => ({
      name: l.name,
      type: l.type,
      castShadow: Boolean(l.castShadow),
      intensity: Math.round(l.intensity * 100) / 100,
      shadowMapSize: l.castShadow ? [l.shadow.mapSize.x, l.shadow.mapSize.y] : null,
    }));
    const heroObjects = {};
    if (hero) {
      for (const [name, object] of Object.entries(hero.objects)) {
        let meshes = 0;
        const flags = { map: false, roughnessMap: false, normalMap: false };
        object.traverse((o) => {
          if (!o.isMesh || o.userData.hit || o.userData.decal) return;
          meshes++;
          for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
            flags.map ||= Boolean(m.map);
            flags.roughnessMap ||= Boolean(m.roughnessMap);
            flags.normalMap ||= Boolean(m.normalMap);
          }
        });
        heroObjects[name] = { meshes, ...flags };
      }
    }
    const hits = hero ? hero.hits.map((h) => {
      const r = screenRect(h);
      return {
        event: h.userData.interaction,
        name: h.name,
        active: activeHits().includes(h),
        px: r ? [Math.round(r.width), Math.round(r.height)] : null,
        effectivePx: r ? [Math.round(r.effectiveWidth), Math.round(r.effectiveHeight)] : null,
        center: r ? [Math.round(r.cx), Math.round(r.cy)] : null,
      };
    }) : [];
    const info = renderer.info;
    const buffer = renderer.getDrawingBufferSize(new THREE.Vector2());
    return {
      preset: knobs.preset,
      qualityMode: plan.mode,
      assetPreset: presetName,
      lightingState: stateName,
      pixelRatio: renderer.getPixelRatio(),
      pixelRatioCap: knobs.cap,
      resolutionScale: scale,
      drawingBufferSize: [buffer.x, buffer.y],
      antialias: builtAntialias,
      shadowEvery: knobs.shadowEvery,
      adaptation: {
        adaptive: plan.adaptive,
        mobile: device.mobile,
        reasons: device.reasons ?? [],
        tier,
        controller: controller ? controller.state() : null,
        log: controller ? controller.log : [], // the last decisions (a ring buffer)
      },
      size: cssSize(),
      toneMapping: "ACESFilmic",
      outputColorSpace: renderer.outputColorSpace,
      shadowsEnabled: renderer.shadowMap.enabled,
      lights: lightRows,
      shadowMapSizes: lightRows.filter((l) => l.castShadow).map((l) => l.shadowMapSize),
      info: { calls: info.render.calls, triangles: info.render.triangles, geometries: info.memory.geometries, textures: info.memory.textures, programs: info.programs?.length ?? 0 },
      firstFrameMs,
      frames: frameNo,
      ready: stage >= 3,
      contextLost,
      heroObjects,
      hits,
      enabledInteractions: [...enabled],
      atmosphere: { dustMotes: atmosphere.dustCount, rainStreaks: atmosphere.streakCount, rain: atmosphere.rain, lightningFlashes: lightning.count },
    };
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    stop();
    for (const e of running.splice(0)) e.resolve(false);
    blend?.resolve(false);
    document.removeEventListener("visibilitychange", onVisibility);
    globalThis.removeEventListener?.("bhoot:thunder", onThunder);
    atmosphere.dispose();
    controller = null;
    frameHook = null;
    canvas.removeEventListener("webglcontextlost", onLost);
    canvas.removeEventListener("webglcontextrestored", onRestored);
    resizeObserver?.disconnect();
    globalThis.removeEventListener?.("resize", onViewportChange);
    globalThis.removeEventListener?.("orientationchange", onOrientation);
    globalThis.visualViewport?.removeEventListener?.("resize", onViewportChange);
    cancelAnimationFrame(resizeFrame);
    clearTimeout(resizeTimer);
    canvas.style.cursor = "";
    for (const g of highlights.values()) g.removeFromParent();
    highlights.clear();
    for (const g of highlightGeometry) g.dispose();
    for (const m of [fillMat, hoverFillMat, edgeMat, hoverEdgeMat]) m.dispose();
    hero?.dispose();
    room.dispose();
    const geometries = new Set();
    const mats = new Set();
    scene.traverse((o) => {
      if (o.geometry) geometries.add(o.geometry);
      if (o.material) for (const m of Array.isArray(o.material) ? o.material : [o.material]) mats.add(m);
      if (o.isLight && o.shadow) { o.shadow.map?.dispose(); o.shadow.dispose?.(); }
    });
    for (const g of geometries) g.dispose();
    for (const m of mats) {
      for (const v of Object.values(m)) if (v && v.isTexture) v.dispose();
      m.dispose();
    }
    materials.dispose();
    envTarget.dispose();
    scene.environment = null;
    scene.clear();
    renderer.dispose();
    renderer.forceContextLoss();
    listeners.clear();
    resolveReady(false);
  }

  return {
    scene,
    camera,
    renderer,
    get room() { return room; },
    get hero() { return hero; },
    setLightingState,
    getLightingState: () => stateName,
    setRainIntensity: atmosphere.setRain,
    setQualityMode,
    getQuality: qualityInfo,
    setFrameHook: (fn) => { frameHook = typeof fn === "function" ? fn : null; },
    setCameraPose,
    play,
    registerEffect,
    setEnabledInteractions,
    pulse,
    interactiveObjects,
    pick,
    pickAny,
    hover,
    sceneReport,
    invalidateShadows: () => { shadowDirty = true; },
    resize,
    start,
    stop,
    ready,
    on,
    off,
    dispose,
  };
}
