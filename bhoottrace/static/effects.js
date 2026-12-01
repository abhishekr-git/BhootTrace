// BhootTrace 1.0 ("The Guest Who Never Left"): the incident, duplicate, repair and ending
// effects (tasks 10.1 and 10.3).
//
//   const fx = createEffects({ THREE, renderer, room, hero, camera, audio, dispatch, onDone,
//                              reducedMotion, createCanvas, requestCamera });
//   requestCamera(anchorName) is optional: the verified beat asks for the RESULT close-up of the desk card, then RESTORED.
//   director.on((message) => fx.handle(message));   // the ONLY input: Story_Director messages
//
// Returns { handle(message), setReducedMotion(bool), finish(), idle(), done(name), apparition,
//           log, dispose() }.
//   - handle() reacts to `state`, `story-event`, `presentation` (phase "start") and `line`
//     messages. It never sees a raw backend response: every value drawn (guest, Slip_Id,
//     Receipt, Saved_Time) comes from a director message, so nothing is drawn before the
//     director has it.
//   - Presentations this file owns: camera-to-desk, note, signing, carbon-lift, duplicate,
//     apparition, and (task 10.3) wrong-repair-warning, rewind, held-bell, verified, exorcism.
//     When one finishes, `onDone(name)` is called, `done(name)` resolves and, if a `dispatch`
//     function was given, { type: "ANIMATION_DONE", name } is dispatched. Use `dispatch` or
//     `onDone` in the host, not both. The director waits for the ANIMATION_DONE of rewind,
//     held-bell, verified and exorcism (and of every 10.1 presentation); wrong-repair-warning
//     needs none but sends it. t14-label belongs to bhoot-vision.js and is ignored here.
//   - Repair and ending (task 10.3), all from director messages only: REPAIR_DECISION (state),
//     D-08..D-10 and T-17 (lines), REPAIR_SELECTED, SAFE_REPLAY_STARTED,
//     IDEMPOTENT_RETRY_CONFIRMED, REPAIR_VERIFICATION_PASSED / _FAILED (story events), and
//     CASE_COMPLETE (state). The ending visuals run only after REPAIR_VERIFICATION_PASSED, one after the
//     other with nothing covering the room: the verified result on the desk card and the dissolution
//     (presentation `verified`), then the Clear_Bell, the clock and the dawn (presentation `exorcism`),
//     then the final note (D-11, D-12), which the director starts only when the scene has landed.
//     D-11 and D-12 are never spoken: they are written on a note wired to the bell.
//     Optional host hooks used when present: renderer.setRainIntensity(v) / room.setRainIntensity(v).
//   - `log` holds { effect, state, event } for every executed effect (QA log).
//   - Audio: the cue planner in audio-director.js already covers S-RING, S-PEN, S-CARBON,
//     S-FOOT, S-MUFFLED and S-SILENCE from the same messages, so this file plays no sound.
//   - Reduced motion: transitions are short fades or cuts, nothing shakes, nothing flashes.
//   - apparition: { group, setOpacity(v), setReveal(v), dissolve(t), reveal(ms), hide(), state },
//     state is hidden | manifesting | manifested | dissolving | dissolved.
import { ANTICIPATION, KEY_FALL_MS, RING_MS } from "./audio-director.js";
import { RECONSTRUCTION_LABEL } from "./story-director.js";
import { SCRIPT_LINES } from "./story-data.js";

export const OWNED_PRESENTATIONS = Object.freeze([
  "camera-to-desk", "note", "signing", "carbon-lift", "duplicate", "apparition",
  "wrong-repair-warning", "rewind", "held-bell", "verified", "exorcism",
]);
export const DISSOLVE_MS = 4500; // Requirement 20.2: 2 to 6 s
export const CLEAR_BELL_MS = 2600;
export const DAWN_MS = 3500;
export const CLOCK_MS = 3200;
export const VERIFIED_READ_MS = 2200;  // "Your repair: 2 attempts · 1 operation · 1 record" stays readable before the dissolution
export const DAWN_AFTER_BELL_MS = 1500; // the dawn begins while the Clear_Bell's tail still rings (the tail is CLEAR_BELL_MS)
const CLOCK_FROM_MIN = 23 * 60 + 59; // the clock stands at 11:59; it passes 12:00 and reaches 12:01
const STORED = Object.freeze({ // the first incident's papers, put in order beside the guestbook
  slip1: [-0.36, 1.0006, -0.30], slip2: [-0.36, 1.0006, -0.17], carbon: [-0.27, 1.0, -0.04],
});
const BELL_NOTE_SPOT = Object.freeze([0.83, 1.0014, 0.035]);
const REDUCED_MAX_MS = 180;
const APPARITION_REVEAL_MS = 2200; // fades in over at least 1 s (Requirement 15.4)
const APPARITION_SPOT = Object.freeze([3.0, 0, -0.55]); // in front of the east-wall mirror
// Where the second guest fades in the ending: behind the desk's right end, inside the RESTORED camera's view
// (the mirror spot is far outside it). The figure walks here from the mirror as it dissolves.
const DISSOLVE_STAGE = Object.freeze([1.05, 0, -0.6]);
const MIRROR_CAMERA = Object.freeze([1.1, 1.55, 0.2]);
const TWEEN = "fx.tween";
const IDLE = "fx.apparitionIdle";

const smooth = (k) => k * k * (3 - 2 * k);
const lerp = (a, b, k) => a + (b - a) * k;
const clamp01 = (k) => Math.min(1, Math.max(0, k));

// ---- the spectral figure -----------------------------------------------------------------
const NOISE_GLSL = `
float hash(vec3 p){ p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float vnoise(vec3 x){
  vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(hash(i), hash(i + vec3(1,0,0)), f.x), mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x), mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y), f.z);
}`;
const BODY_VERT = `
varying vec3 vN; varying vec3 vV; varying vec3 vW;
void main(){
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vN = normalize(normalMatrix * normal); vV = -mv.xyz; vW = (modelMatrix * vec4(position, 1.0)).xyz;
  gl_Position = projectionMatrix * mv;
}`;
const BODY_FRAG = `
uniform float uTime, uReveal, uOpacity, uDissolve; uniform vec3 uTint, uEdge;
varying vec3 vN; varying vec3 vV; varying vec3 vW;
${NOISE_GLSL}
void main(){
  float h = clamp(vW.y / 1.8, 0.0, 1.0);
  float n = vnoise(vW * 3.2 + vec3(0.0, -uTime * 0.12, uTime * 0.05));
  float n2 = vnoise(vW * 8.0 + vec3(uTime * 0.06));
  float r = uReveal * (1.0 - uDissolve);
  float e = r * 1.55 - h * 0.9 - n * 0.45;           // rises from the feet; noise eats the edge
  if (e < 0.0) discard;
  float fres = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), 2.2);
  float mist = smoothstep(0.30, 0.44, n2);           // partially obscured: patchy mist ("patch" is reserved in GLSL ES 3.00)
  float a = (0.10 + 0.90 * fres) * mix(0.35, 1.0, mist) * smoothstep(0.0, 0.25, e) * uOpacity * (0.75 + 0.25 * n);
  a *= mix(0.5, 1.0, smoothstep(0.0, 0.5, h));
  vec3 col = mix(uTint, uEdge, fres) * (0.6 + 0.8 * fres);
  // While it dissolves, the noise edge burns bright as it eats the figure: the dissolve reads as a dissolve.
  float rim = uDissolve > 0.001 ? 1.0 - smoothstep(0.0, 0.16, e) : 0.0;
  a = max(a, rim * 0.55 * uOpacity);
  col = mix(col, uEdge * 1.05, rim);
  gl_FragColor = vec4(col, a);
}`;
const WISP_VERT = `
attribute float aSeed; attribute vec3 aBase; uniform float uTime, uDissolve, uSize; varying float vA;
void main(){
  float life = fract(aSeed + uTime * 0.05 * (0.6 + aSeed));
  vec3 p = aBase; p.y += life * 0.45;
  p.x += sin(uTime * 0.3 + aSeed * 20.0) * 0.05; p.z += cos(uTime * 0.27 + aSeed * 17.0) * 0.05;
  p += normalize(vec3(aBase.x, 0.2, aBase.z)) * uDissolve * (0.6 + aSeed) * 1.2; p.y += uDissolve * 0.8 * aSeed;
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = uSize * (1.0 - 0.5 * life) / max(0.1, -mv.z);
  vA = sin(life * 3.14159) * (1.0 - uDissolve * 0.7);
}`;
const WISP_FRAG = `
uniform float uOpacity, uReveal; uniform vec3 uTint; varying float vA;
void main(){
  float d = length(gl_PointCoord - 0.5);
  float a = smoothstep(0.5, 0.0, d) * vA * uOpacity * smoothstep(0.3, 0.9, uReveal);
  gl_FragColor = vec4(uTint, a * 0.55);
}`;

function buildApparition(THREE) {
  const uniforms = {
    uTime: { value: 0 }, uReveal: { value: 0 }, uOpacity: { value: 1 }, uDissolve: { value: 0 },
    uTint: { value: new THREE.Color(0x7f9fd6) }, uEdge: { value: new THREE.Color(0xe4f0ff) },
  };
  const bodyMat = new THREE.ShaderMaterial({
    uniforms, vertexShader: BODY_VERT, fragmentShader: BODY_FRAG,
    transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
  });
  const group = new THREE.Group();
  group.name = "apparition";
  group.position.set(...APPARITION_SPOT);
  group.rotation.y = -Math.PI / 2; // faces west, towards the desk
  group.visible = false;
  const geos = [];
  const part = (geo, x, y, z, rz = 0, sx = 1, sy = 1, sz = 1) => {
    geos.push(geo);
    const m = new THREE.Mesh(geo, bodyMat);
    m.position.set(x, y, z);
    m.rotation.z = rz;
    m.scale.set(sx, sy, sz);
    m.renderOrder = 6;
    group.add(m);
    return m;
  };
  const profile = [[0.001, 0], [0.12, 0.02], [0.2, 0.15], [0.23, 0.55], [0.17, 0.95], [0.17, 1.15], [0.2, 1.35], [0.17, 1.45], [0.06, 1.52], [0.05, 1.56]]
    .map(([x, y]) => new THREE.Vector2(x, y));
  part(new THREE.LatheGeometry(profile, 10), 0, 0, 0);                         // coat and trunk
  part(new THREE.CapsuleGeometry(0.065, 0.3, 3, 8), 0, 1.42, 0, Math.PI / 2);  // shoulders
  part(new THREE.CapsuleGeometry(0.05, 0.55, 3, 6), -0.25, 1.08, 0, 0.06);     // arms hang slack
  part(new THREE.CapsuleGeometry(0.05, 0.55, 3, 6), 0.25, 1.08, 0, -0.06);
  part(new THREE.SphereGeometry(0.105, 10, 8), 0, 1.67, 0.01, 0, 0.85, 1.1, 0.95); // a faceless head
  // wisps
  const COUNT = 40;
  const base = new Float32Array(COUNT * 3);
  const seed = new Float32Array(COUNT);
  let s = 7;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < COUNT; i++) {
    const a = rnd() * Math.PI * 2;
    const r = 0.12 + rnd() * 0.3;
    base.set([Math.cos(a) * r, 0.15 + rnd() * 1.6, Math.sin(a) * r], i * 3);
    seed[i] = rnd();
  }
  const wispGeo = new THREE.BufferGeometry();
  wispGeo.setAttribute("position", new THREE.BufferAttribute(base.slice(), 3));
  wispGeo.setAttribute("aBase", new THREE.BufferAttribute(base, 3));
  wispGeo.setAttribute("aSeed", new THREE.BufferAttribute(seed, 1));
  const wispMat = new THREE.ShaderMaterial({
    uniforms: { ...uniforms, uSize: { value: 38 } }, vertexShader: WISP_VERT, fragmentShader: WISP_FRAG,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  });
  const wisps = new THREE.Points(wispGeo, wispMat);
  wisps.frustumCulled = false;
  wisps.renderOrder = 7;
  group.add(wisps);
  // A low drift of breath-mist at the feet: the same wisp shaders, a flat ring close to the floor.
  const MIST = 22;
  const mistBase = new Float32Array(MIST * 3);
  const mistSeed = new Float32Array(MIST);
  for (let i = 0; i < MIST; i++) {
    const a = rnd() * Math.PI * 2;
    const r = 0.1 + rnd() * 0.55;
    mistBase.set([Math.cos(a) * r, 0.03 + rnd() * 0.1, Math.sin(a) * r], i * 3);
    mistSeed[i] = rnd();
  }
  const mistGeo = new THREE.BufferGeometry();
  mistGeo.setAttribute("position", new THREE.BufferAttribute(mistBase.slice(), 3));
  mistGeo.setAttribute("aBase", new THREE.BufferAttribute(mistBase, 3));
  mistGeo.setAttribute("aSeed", new THREE.BufferAttribute(mistSeed, 1));
  const mistMat = new THREE.ShaderMaterial({
    uniforms: { ...uniforms, uSize: { value: 70 } }, vertexShader: WISP_VERT, fragmentShader: WISP_FRAG,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  });
  const mist = new THREE.Points(mistGeo, mistMat);
  mist.name = "apparitionMist";
  mist.frustumCulled = false;
  mist.renderOrder = 7;
  group.add(mist);

  // Player-paced mode: an invisible, generous hit box round the whole figure (INSPECT_APPARITION).
  // It rides the group, so it moves and turns with the figure and is active only while the figure is shown.
  const hit = new THREE.Mesh(new THREE.BoxGeometry(1.3, 2.2, 1.1), new THREE.MeshBasicMaterial({ visible: false }));
  hit.name = "hit:INSPECT_APPARITION";
  hit.position.set(0, 1.0, 0);
  hit.visible = false;
  hit.userData = { hit: true, interaction: "INSPECT_APPARITION", target: "apparition" };
  group.add(hit);
  const baseTint = uniforms.uTint.value.clone();
  const baseEdge = uniforms.uEdge.value.clone();
  const coldTint = new THREE.Color(0xb8e6ff);
  const coldEdge = new THREE.Color(0xffffff);
  const sync = () => { group.visible = uniforms.uReveal.value > 0.001 && uniforms.uOpacity.value > 0.001 && uniforms.uDissolve.value < 0.999; };
  const api = {
    group, uniforms, hit, linked: null, state: "hidden",
    /** 0 = its usual pale blue, 1 = a faint cold flash (the inspection pulse). */
    setCold(v) {
      uniforms.uTint.value.copy(baseTint).lerp(coldTint, clamp01(v) * 0.7);
      uniforms.uEdge.value.copy(baseEdge).lerp(coldEdge, clamp01(v));
    },
    setOpacity(v) { uniforms.uOpacity.value = clamp01(v); sync(); },
    setReveal(v) { uniforms.uReveal.value = clamp01(v); sync(); },
    /** 0 = whole, 1 = gone: noise eats the figure from the head down and the wisps drift away. */
    dissolve(t) { uniforms.uDissolve.value = clamp01(t); sync(); },
    reveal: null, // set by createEffects (needs the tween)
    hide() { uniforms.uReveal.value = 0; uniforms.uDissolve.value = 0; api.state = "hidden"; sync(); },
    dispose() { for (const g of [...geos, wispGeo, mistGeo, hit.geometry]) g.dispose(); hit.material.dispose(); bodyMat.dispose(); wispMat.dispose(); mistMat.dispose(); },
  };
  return api;
}

// ---- the effects -------------------------------------------------------------------------
export function createEffects({
  THREE, renderer, room, hero, camera = null, audio = null, dispatch = null, onDone = null,
  reducedMotion = false, createCanvas = null, requestCamera = null,
} = {}) {
  if (!THREE || !renderer || !hero) throw new TypeError("createEffects needs THREE, renderer and hero");
  void camera; void audio; // the host moves the camera; the audio planner plays every cue
  const objects = hero.objects;
  const log = [];
  const active = new Set();
  const pending = new Set();
  const doneBy = new Map();
  let reduced = !!reducedMotion;
  let disposed = false;
  let state = null;
  const ctx = {
    slips: { incident: 0, reconstruction: 0, replay: 0 }, slipObj: {}, pending: null, dup: null, carbon: null, appar: null,
    dupReady: Promise.resolve(), carbonReady: Promise.resolve(), noteLines: [], slip1Aside: false, lampDimmed: false,
    // task 10.3
    repairReady: Promise.resolve(), annoLines: [], replaySlip: null, replayGuest: null, held: false, passed: false,
    exorcised: false, finalLines: [], clearBellAt: null, glowOn: false,
  };
  const extras = []; // meshes this module adds to the scene

  renderer.registerEffect?.(TWEEN, (_c, data) => (_dt, el) => data.step(el));
  renderer.registerEffect?.(IDLE, (_c, data) => (dt) => data.step(dt));

  const note = (effect, event) => { log.push({ effect, state, event }); };

  /** Run onFrame(eased 0..1) over ms through the renderer's ticker; resolves when done. */
  function tween(ms, onFrame, { ease = smooth } = {}) {
    const d = reduced ? Math.min(ms, REDUCED_MAX_MS) : ms;
    return new Promise((resolve) => {
      const rec = { finished: false, finish() { rec.finished = true; } };
      active.add(rec);
      const end = () => { active.delete(rec); onFrame(1); resolve(); };
      if (d <= 0 || disposed || typeof renderer.play !== "function") { end(); return; }
      const step = (el) => {
        if (disposed) { active.delete(rec); resolve(); return true; }
        if (rec.finished) { end(); return true; }
        const k = clamp01(el / (d / 1000));
        onFrame(ease(k));
        if (k >= 1) { end(); return true; }
        return false;
      };
      Promise.resolve(renderer.play(TWEEN, { step })).then((ok) => { if (ok === false) end(); });
    });
  }
  const wait = (ms) => tween(ms, () => {});
  const track = (promise) => { pending.add(promise); promise.finally(() => pending.delete(promise)); return promise; };

  // ---- text ----
  /** Write lines into a block, revealing them from `from` to 1 like handwriting (or a short fade). */
  async function write(surface, block, lines, { style, from = 0, ms } = {}) {
    const s = hero.surfaces[surface];
    if (!s) return;
    const chars = lines.reduce((n, l) => n + (typeof l === "string" ? l : l.text).length, 0);
    s.setText({ block, lines, style, progress: from });
    await tween(ms ?? clamp01(chars / 60) * 1800 + 600, (k) => s.setProgress(block, lerp(from, 1, k)));
  }
  const put = (surface, block, lines, style) => hero.surfaces[surface]?.setText({ block, lines, style, progress: 1 });

  // ---- poses ----
  const posOf = (o) => o.position.clone();
  function moveTo(o, { pos, rotY, ms = 500, lift = 0 }) {
    const p0 = posOf(o);
    const r0 = o.rotation.y;
    return tween(ms, (k) => {
      o.position.set(lerp(p0.x, pos[0], k), lerp(p0.y, pos[1], k) + Math.sin(Math.PI * k) * lift, lerp(p0.z, pos[2], k));
      if (rotY !== undefined) o.rotation.y = lerp(r0, rotY, k);
    });
  }
  const restOf = (o) => o.userData.rest;
  function reveal(o) { o.visible = true; }
  function penDown() {
    const pen = objects.pen;
    const rest = restOf(pen);
    if (!pen || !rest) return Promise.resolve();
    const b0 = objects.penBody.rotation.z;
    const p0 = posOf(pen);
    return tween(500, (k) => {
      pen.position.set(lerp(p0.x, rest.position[0], k), lerp(p0.y, rest.position[1], k), lerp(p0.z, rest.position[2], k));
      pen.rotation.y = lerp(pen.rotation.y, rest.rotationY, k);
      objects.penBody.rotation.z = lerp(b0, 0, k);
    });
  }
  const setLamp = (to, durationMs) => (reduced ? Promise.resolve() : Promise.resolve(renderer.play?.("lampDim", { to, durationMs })));

  // ---- the apparition ----
  const apparition = buildApparition(THREE);
  renderer.scene?.add(apparition.group);
  hero.registerHit?.(apparition.hit); // renderer3d's activeHits(events) now finds INSPECT_APPARITION
  let idleStarted = false;
  function startIdle() {
    if (idleStarted || typeof renderer.play !== "function") return;
    idleStarted = true;
    renderer.play(IDLE, { step: (dt) => { if (!disposed && !reduced) apparition.uniforms.uTime.value += dt; updateColdLight(); return disposed; } });
  }
  // The cold that comes with the second guest: frost on the mirror glass (grows in the anticipation) and a
  // faint spill of mirror light on the desk's right end (follows the reveal). Both fade as the figure dissolves.
  let frost = null;
  let frostLevel = 0;
  let spill = null;
  function glowTexture(rim) {
    const make = createCanvas ?? ((w, h) => Object.assign(document.createElement("canvas"), { width: w, height: h }));
    const canvas = make(128, 128);
    const g = canvas.getContext("2d");
    if (!g?.createRadialGradient) return null;
    const grad = g.createRadialGradient(64, 64, rim ? 26 : 0, 64, 64, 64);
    grad.addColorStop(0, rim ? "rgba(255,255,255,0.04)" : "rgba(255,255,255,1)");
    grad.addColorStop(rim ? 0.6 : 0.45, rim ? "rgba(255,255,255,0.3)" : "rgba(255,255,255,0.4)");
    grad.addColorStop(1, rim ? "rgba(255,255,255,1)" : "rgba(255,255,255,0)");
    g.fillStyle = grad;
    g.fillRect(0, 0, 128, 128);
    const tex = new THREE.CanvasTexture(canvas);
    if (THREE.SRGBColorSpace) tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }
  function coldMesh(name, width, height, color, rim) {
    const mat = new THREE.MeshBasicMaterial({
      color, map: glowTexture(rim), transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending,
      polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3,
    });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(width, height), mat);
    mesh.name = name;
    mesh.renderOrder = 5;
    renderer.scene?.add(mesh);
    extras.push(mesh);
    return mesh;
  }
  function ensureColdLight() {
    const glass = room?.anchors?.mirrorGlass;
    if (!frost && glass && Number.isFinite(glass.x)) {
      frost = coldMesh("mirrorFrost", 0.46, 0.76, 0xa8cdff, true);
      frost.position.copy(glass).add(new THREE.Vector3(-0.004, 0, 0)); // just off the glass, facing into the room
      frost.rotation.y = -Math.PI / 2;
    }
    if (!spill) {
      spill = coldMesh("mirrorSpill", 1.3, 0.8, 0x8fb8ff, false);
      spill.rotation.x = -Math.PI / 2; // lies on the desk top (Y = 1.00)
      spill.position.set(0.5, 1.003, -0.1);
    }
  }
  function updateColdLight() {
    const u = apparition.uniforms;
    const alive = 1 - u.uDissolve.value;
    const shown = smooth(clamp01(u.uReveal.value)) * alive * u.uOpacity.value;
    if (spill) spill.material.opacity = 0.2 * shown;
    if (frost) frost.material.opacity = 0.5 * frostLevel * alive;
  }
  apparition.reveal = (ms = APPARITION_REVEAL_MS) => {
    startIdle();
    apparition.group.position.set(...APPARITION_SPOT); // a new night: back at the mirror
    apparition.group.rotation.y = -Math.PI / 2;
    apparition.setCold(0);
    apparition.state = "manifesting";
    apparition.dissolve(0);
    apparition.setOpacity(1);
    return tween(ms, (k) => apparition.setReveal(k), { ease: (k) => k }).then(() => { apparition.state = "manifested"; });
  };
  let label = null;
  function showLabel(text) {
    const make = createCanvas ?? ((w, h) => Object.assign(document.createElement("canvas"), { width: w, height: h }));
    const canvas = make(1024, 128);
    const g = canvas.getContext("2d");
    g.clearRect?.(0, 0, 1024, 128);
    g.font = "600 44px ui-monospace, Menlo, monospace";
    g.textAlign = "center";
    g.fillStyle = "#9cc0ff";
    g.fillText(text, 512, 78);
    const tex = new THREE.CanvasTexture(canvas);
    const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0 });
    label = new THREE.Mesh(new THREE.PlaneGeometry(1.1, 0.14), mat);
    label.name = "reconstructionLabel";
    label.position.set(APPARITION_SPOT[0] - 0.05, 0.62, APPARITION_SPOT[2] + 0.55);
    label.lookAt(...MIRROR_CAMERA);
    label.userData.text = text;
    renderer.scene?.add(label);
    extras.push(label);
    return tween(900, (k) => { mat.opacity = k * 0.9; });
  }

  // cold window chill for the silence
  let chill = null;
  function ensureChill() {
    if (chill) return chill;
    const mat = new THREE.MeshBasicMaterial({ color: 0x6f93d8, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending });
    chill = new THREE.Mesh(new THREE.PlaneGeometry(2.2, 1.5), mat);
    chill.name = "windowChill";
    chill.position.set(0, 1.6, -2.93);
    renderer.scene?.add(chill);
    extras.push(chill);
    return chill;
  }

  // ---- ARRIVAL / WARNING ----
  async function arrival() {
    const body = objects.telephoneBody;
    const recv = objects.receiver;
    const bodyRest = body ? body.rotation.z : 0;
    const recvY = recv?.userData.rest?.position[1] ?? 0;
    note("telephoneRing", "presentation:camera-to-desk");
    if (!reduced) {
      setLamp(0.8, 400).then(() => setLamp(1, 800)); // the lamp flickers once, slowly
      note("lampFlicker", "presentation:camera-to-desk");
    }
    await tween(reduced ? 200 : RING_MS, (k) => {
      if (reduced || !body) return;
      const t = k * (RING_MS / 1000);
      const ph = (t % 1.15) / 0.85;
      const env = ph < 1 ? Math.sin(Math.PI * ph) : 0;
      body.rotation.z = bodyRest + 0.012 * env * Math.sin(2 * Math.PI * 16 * t);
      if (recv) recv.position.y = recvY + 0.0012 * env * Math.sin(2 * Math.PI * 28 * t);
    }, { ease: (k) => k });
    if (body) body.rotation.z = bodyRest;
    if (recv) recv.position.y = recvY;
    note("receiverLift", "presentation:camera-to-desk");
    if (recv) {
      await tween(650, (k) => { recv.rotation.z = 0.38 * k; recv.position.y = recvY + 0.014 * k; });
    }
  }

  async function noteSettle() {
    const n = objects.telephoneNote;
    note("telephoneNote", "presentation:note");
    if (!n) return;
    const y = n.position.y;
    await tween(450, (k) => { n.position.y = y + 0.004 * Math.sin(Math.PI * k); });
  }

  /** The note beside the telephone: T-05 typed, D-01 and D-02 in the investigator's hand. */
  async function noteLine(m) {
    const typed = m.id === "T-05";
    if (typed) { // the stamped heading arrives after the two handwritten lines and sits above them
      note("noteText:T-05", "line:T-05");
      ctx.noteLines.unshift({ text: m.text, style: "typed" });
      put("telephoneNote", "main", ctx.noteLines);
      return;
    }
    const before = ctx.noteLines.reduce((n, l) => n + l.text.length, 0);
    ctx.noteLines.push({ text: m.text, style: typed ? "typed" : "handwritten" });
    const total = ctx.noteLines.reduce((n, l) => n + l.text.length, 0);
    note("noteText:" + m.id, `line:${m.id}`);
    if (m.skipped) { put("telephoneNote", "main", ctx.noteLines); return; }
    await write("telephoneNote", "main", ctx.noteLines, { from: before / total, ms: clamp01(m.text.length / 60) * 1600 + 500 });
  }

  // ---- signing ----
  const SLIDE_FORWARD = [0.0, 1.0, 0.12];
  const ASIDE = [-0.17, 1.0006, 0.0];
  function slipFor(kind, index) {
    if (kind === "incident") return index === 0 ? "slip1" : "slip2";
    // 4B: the reconstruction's second slip is the one the cause challenge points at ("slip2" carries that hit and the glow),
    // so it must be the paper the player sees in front; the first one is set aside on the spare slip.
    if (kind === "reconstruction") return index === 0 ? "repairSlipNew" : "slip2";
    if (kind === "replay") return "repairSlipOriginal"; // the one replay slip (the Safe_Retry reuses it)
    return null;
  }
  function drawSlipId(m) {
    if (disposed) return;
    const idx = ctx.slips[m.session] ?? 0;
    ctx.slips[m.session] = idx + 1;
    const name = slipFor(m.session, idx);
    if (!name || !objects[name]) return;
    ctx.slipObj[m.session] = ctx.slipObj[m.session] ?? [];
    ctx.slipObj[m.session][idx] = name;
    if (m.session === "replay") { ctx.replaySlip = m.slip; return; } // drawn when the desk has rewound
    if (idx === 0 && m.session === "reconstruction") hero.surfaces[name]?.clear();
    reveal(objects[name]);
    note("slipId:" + name, "slip");
    hero.surfaces[name]?.clear("signature");
    put(name, "slipId", [m.slip], "typed");
  }
  async function slideAside(name) {
    const o = objects[name];
    if (!o) return;
    await moveTo(o, { pos: ASIDE, rotY: -0.25, ms: 600, lift: 0.01 });
  }
  async function signing() {
    const p = ctx.pending;
    if (!p) return;
    ctx.pending = null;
    const idx = (ctx.slipObj[p.session] ?? []).indexOf(p.name);
    const second = p.kind === "UNSAFE_RETRY_REQUESTED";
    const slip = objects[p.name];
    const surf = hero.surfaces[p.name];
    if (!slip || !surf || !objects.pen) return;
    if (p.session === "replay") { await retrace(slip, surf); return; } // the Safe_Retry: same slip, same ink
    if (second) {
      note("slipAside", "UNSAFE_RETRY_REQUESTED");
      const prev = slipFor(p.session, idx - 1);
      if (prev) await slideAside(prev);
    }
    note(second ? "slipSign:second" : "slipSign:first", p.kind);
    await moveTo(slip, { pos: SLIDE_FORWARD, rotY: 0, ms: 550 });
    await inkSignature(slip, surf, p.guest);
  }

  /** The pen goes to the slip and writes the name in ink; it ends lifted off, held above the ink. */
  async function inkSignature(slip, surf, guest) {
    const pen = objects.pen;
    const body = objects.penBody;
    surf.setText({ block: "signature", lines: [guest], style: "ink", progress: 0.03 });
    const toLocal = (w) => pen.parent.worldToLocal(w.clone());
    const head = () => { const h = surf.inkHead("signature"); return h ? toLocal(h) : slip.position.clone(); };
    const p0 = posOf(pen);
    const tilt0 = body.rotation.z;
    const start = head();
    await tween(450, (k) => {
      pen.position.set(lerp(p0.x, start.x, k), lerp(p0.y, start.y, k) + Math.sin(Math.PI * k) * 0.03, lerp(p0.z, start.z, k));
      body.rotation.z = lerp(tilt0, 0.9, k);
    });
    await tween(1500, (k) => {
      surf.setProgress("signature", lerp(0.03, 1, k));
      const h = head();
      pen.position.set(h.x, h.y, h.z);
    }, { ease: (k) => k });
    const end = posOf(pen);
    await tween(300, (k) => { pen.position.y = end.y + 0.025 * k; }); // lifted off, held above the ink
  }

  /** The Safe_Retry signs again on the same replay slip: the pen returns to the ink and presses, nothing new is written. */
  async function retrace(slip, surf) {
    const pen = objects.pen;
    const body = objects.penBody;
    note("slipSign:safeRetry", "CHECK_IN_REQUESTED");
    const h = surf.inkHead("signature");
    const target = h ? pen.parent.worldToLocal(h.clone()) : slip.position.clone();
    const p0 = posOf(pen);
    const tilt0 = body.rotation.z;
    await tween(450, (k) => {
      pen.position.set(lerp(p0.x, target.x, k), lerp(p0.y, target.y, k) + Math.sin(Math.PI * k) * 0.025, lerp(p0.z, target.z, k));
      body.rotation.z = lerp(tilt0, 0.9, k);
    });
    await tween(700, (k) => { pen.position.y = target.y + 0.006 * Math.abs(Math.sin(Math.PI * 2 * k)); }, { ease: (k) => k }); // two presses
    await tween(300, (k) => { pen.position.y = target.y + 0.025 * k; });
  }

  // ---- ACKNOWLEDGEMENT_LOST ----
  async function acknowledgementLost() {
    note("penStops", "ACKNOWLEDGEMENT_LOST");
    note("bellStill", "ACKNOWLEDGEMENT_LOST");
    note("lampDims", "ACKNOWLEDGEMENT_LOST");
    note("stormChill", "ACKNOWLEDGEMENT_LOST");
    ctx.lampDimmed = true;
    setLamp(0.45, 1800);
    const mat = ensureChill().material;
    const recv = objects.receiver;
    const rz = recv ? recv.rotation.z : 0;
    const ry = recv?.position.y ?? 0;
    const restY = recv?.userData.rest?.position[1] ?? ry;
    await Promise.all([
      penDown(),
      tween(1800, (k) => { mat.opacity = 0.16 * k; }), // the window and rain feel colder
      tween(900, (k) => { // the line dies: the receiver sags back onto its cradle
        if (!recv) return;
        recv.rotation.z = rz * (1 - k);
        recv.position.y = lerp(ry, restY, k);
      }),
    ]);
  }

  // ---- DUPLICATE_RECORD_CONFIRMED ----
  function entryLines(guest, slip, receipt, savedAt) {
    return [
      { text: guest, style: "ink" },
      { text: `SLIP ${slip}  RECEIPT ${receipt}`, style: "typed", size: 0.0055 },
      { text: `SAVED ${savedAt ?? ""}`.trim(), style: "typed", size: 0.0055 },
    ];
  }
  function tintPage(surfaceName) {
    const s = hero.surfaces[surfaceName];
    if (!s?.mesh?.parent) return;
    const mat = new THREE.MeshBasicMaterial({
      color: 0x7fa4ff, transparent: true, opacity: 0.16, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4,
    });
    const tint = new THREE.Mesh(s.mesh.geometry, mat);
    tint.position.copy(s.mesh.position);
    tint.quaternion.copy(s.mesh.quaternion);
    tint.scale.copy(s.mesh.scale);
    tint.name = "reconstructionTint";
    tint.userData.sharedGeometry = true;
    s.mesh.parent.add(tint);
    extras.push(tint);
  }
  async function strike() {
    note("bellStrike", "DUPLICATE_RECORD_CONFIRMED");
    const st = objects.striker;
    if (!st) return;
    const y = st.userData.rest.position[1];
    const press = st.userData.travel.press;
    if (reduced) { st.position.y = y; return; }
    await tween(90, (k) => { st.position.y = y + press * k; });
    await tween(260, (k) => { st.position.y = y + press * (1 - k) * (1 + 0.35 * Math.cos(k * 14)) * Math.exp(-3 * k); });
    st.position.y = y;
  }
  async function keyDrop(receipt, { effect = "missingKeyDrop", event = "DUPLICATE_RECORD_CONFIRMED", tagAfterLanding = false } = {}) {
    const token = objects.roomToken;
    if (!token) return;
    note(effect, event);
    if (tagAfterLanding) hero.surfaces.roomTokenTag?.clear(); // the tag becomes legible only once the key has landed
    else put("roomTokenTag", "main", [`RECEIPT ${receipt}`], "typed");
    const from = token.userData.dropFrom;
    const to = token.userData.rest.position;
    token.visible = true;
    await tween(KEY_FALL_MS, (k) => {
      const fall = k * k; // gravity: slow at the hook, quick at the desk
      token.position.set(lerp(from[0], to[0], k), lerp(from[1], to[1], fall) + Math.sin(Math.PI * k) * 0.35, lerp(from[2], to[2], k));
      token.rotation.y = token.userData.rest.rotationY + (1 - k) * 2.2;
      token.rotation.z = (1 - k) * 0.9;
    }, { ease: (k) => k });
    token.rotation.z = 0;
    await tween(180, (k) => { token.position.y = to[1] + 0.006 * Math.sin(Math.PI * k); });
    if (tagAfterLanding) await write("roomTokenTag", "main", [`RECEIPT ${receipt}`], { style: "typed", ms: 500 });
  }
  /** The lamp stutters through a few dips and settles: the held beat before the Muffled_Bell (none when reduced). */
  async function lampFlicker() {
    if (reduced) { await setLamp(1, 300); return; }
    note("lampFlicker", "DUPLICATE_RECORD_CONFIRMED");
    for (const [to, ms] of [[0.5, 140], [0.95, 110], [0.3, 160], [0.8, 120], [1, 700]]) await setLamp(to, ms);
  }
  /** A breath of cold: frost creeps in from the mirror's edges while the lighting turns cold. */
  async function coldBreath() {
    ensureColdLight();
    note("coldBreath", "DUPLICATE_RECORD_CONFIRMED");
    await wait(300);
    await tween(1800, (k) => { frostLevel = k; });
  }
  async function duplicate() {
    const m = ctx.dup;
    if (!m) return;
    let release;
    ctx.dupReady = new Promise((r) => { release = r; });
    ctx.lampDimmed = false;
    const A = reduced ? ANTICIPATION.reduced : ANTICIPATION.full; // audio-director.js plays the sounds on the same clock
    startIdle();
    const lighting = renderer.setLightingState?.("B", { durationMs: reduced ? 300 : 2500 });
    note("lightingB", "DUPLICATE_RECORD_CONFIRMED");
    const flicker = lampFlicker();
    const breath = coldBreath();
    if (chill) tween(1500, (k) => { chill.material.opacity = 0.16 * (1 - 0.5 * k); });
    penDown();
    const rec = !!m.reconstruction;
    if (rec) {
      note("reconstructionLabel:guestbook", "DUPLICATE_RECORD_CONFIRMED");
      put("pageRight", "header", [m.label ?? RECONSTRUCTION_LABEL], "typed");
      tintPage("pageRight");
    }
    // A held beat, then the Muffled_Bell strikes and the first entry is written while the steps come closer.
    const bell = (async () => {
      await wait(A.bellMs);
      await strike();
      await wait(350);
      note("guestbookFirstEntry", "DUPLICATE_RECORD_CONFIRMED");
      await write("pageRight", "entry1", entryLines(m.guest, m.slips[0], m.receipts[0], m.savedAt?.[0]), { ms: 900 });
    })();
    // The key: a tick at the empty hook (sound only), then it falls as the second entry is written.
    const key = (async () => {
      await wait(A.keyTickMs ?? A.keyFallMs);
      if (A.keyTickMs !== null) {
        note("keyTick", "DUPLICATE_RECORD_CONFIRMED");
        await wait(A.keyFallMs - A.keyTickMs);
      }
      const drop = keyDrop(m.receipts[1], { tagAfterLanding: true });
      await bell;
      note("guestbookSecondEntry", "DUPLICATE_RECORD_CONFIRMED");
      await Promise.all([drop, write("pageRight", "entry2", entryLines(m.guest, m.slips[1], m.receipts[1], m.savedAt?.[1]), { ms: 1100 })]);
    })();
    await Promise.all([key, flicker, breath, lighting]);
    release();
  }
  async function warningLine(m) {
    await ctx.dupReady;
    note("guestbookWarning", "line:D-03");
    if (m.skipped) { put("pageRight", "warning", [m.text], "handwritten"); return; }
    await write("pageRight", "warning", [m.text], { style: "handwritten", ms: 1800 });
  }

  // ---- APPARITION_MANIFESTED ----
  async function manifest() {
    const m = ctx.appar;
    apparition.linked = m ? { slip: m.slip, receipt: m.receipt } : null; // the second Entry (Requirement 17.1)
    note("apparition", "APPARITION_MANIFESTED");
    const tasks = [apparition.reveal(reduced ? REDUCED_MAX_MS : APPARITION_REVEAL_MS)];
    if (m?.reconstruction) {
      note("reconstructionLabel:apparition", "APPARITION_MANIFESTED");
      tasks.push(showLabel(m.label ?? RECONSTRUCTION_LABEL));
    }
    await Promise.all(tasks);
    await wait(600);
  }

  // ---- APPARITION_INSPECTED (player-paced mode) ----
  // The figure slowly turns towards the camera and a faint cold pulse runs through it (none when reduced).
  async function apparitionInspected() {
    note("apparitionInspected", "APPARITION_INSPECTED");
    const g = apparition.group;
    const from = g.rotation.y;
    const want = Math.atan2(MIRROR_CAMERA[0] - g.position.x, MIRROR_CAMERA[2] - g.position.z);
    const to = from + Math.atan2(Math.sin(want - from), Math.cos(want - from)); // the short way round
    await tween(2000, (k) => {
      g.rotation.y = lerp(from, to, k);
      if (!reduced) apparition.setCold(Math.sin(Math.PI * k));
    });
    apparition.setCold(0);
  }
  // ---- CARBON_EVIDENCE_REVEALED ----
  async function carbonLift() {
    const m = ctx.carbon;
    let release;
    ctx.carbonReady = new Promise((r) => { release = r; });
    const hinge = objects.carbonHinge;
    if (m && hinge) {
      note("slipAside", "CARBON_EVIDENCE_REVEALED");
      await slideAside("slip1");
      note("carbonLift", "CARBON_EVIDENCE_REVEALED");
      const lines = [`SLIP ${m.slip}`, `RECEIPT ${m.receipt}`, `SAVED ${m.savedAt ?? ""}`.trim()];
      put("carbon", "entries", lines, "typed");
      note("carbonEvidence", "CARBON_EVIDENCE_REVEALED");
      await tween(1300, (k) => { hinge.rotation.x = -(130 * Math.PI / 180) * k; });
    }
    release();
  }
  async function marginLine(m) {
    await ctx.carbonReady;
    note("carbonMargin", "line:D-04");
    if (m.skipped) { put("carbon", "margin", [m.text], "handwritten"); return; }
    await write("carbon", "margin", [m.text], { style: "handwritten", ms: 1600 });
  }

  // ---- REPAIR_DECISION (task 10.3) ----
  const CHOICE_FROM_FRONT = 0.16;
  const textOf = (id) => SCRIPT_LINES[id].text;

  /** A soft cold flush over a slip's writing: one slow ramp up and down, never a flash. */
  async function flush(surfaceName, ms) {
    const s = hero.surfaces[surfaceName];
    if (!s?.mesh?.parent) return;
    const mat = new THREE.MeshBasicMaterial({
      color: 0x86b4ff, transparent: true, opacity: 0, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -5, polygonOffsetUnits: -5,
    });
    const tint = new THREE.Mesh(s.mesh.geometry, mat);
    tint.position.copy(s.mesh.position);
    tint.quaternion.copy(s.mesh.quaternion);
    tint.scale.copy(s.mesh.scale);
    tint.name = `coldFlush:${surfaceName}`;
    s.mesh.parent.add(tint);
    await tween(ms, (k) => { mat.opacity = 0.3 * Math.sin(Math.PI * k); });
    tint.parent?.remove(tint);
    mat.dispose();
  }

  /** The Annotated_Slip lies face-up between the two choice slips; the first incident's papers make room. */
  async function repairDecision() {
    note("repairDecision", "state:REPAIR_DECISION");
    const dup = ctx.dup;
    ctx.annoLines = [];
    const tasks = [];
    for (const name of ["slip1", "slip2", "carbon"]) {
      const o = objects[name];
      if (o) tasks.push(moveTo(o, { pos: STORED[name], rotY: restOf(o)?.rotationY, ms: 700 }));
    }
    const hinge = objects.carbonHinge;
    if (hinge) { const h0 = hinge.rotation.x; tasks.push(tween(900, (k) => { hinge.rotation.x = lerp(h0, 0, k); })); }
    tasks.push(penDown());
    for (const name of ["repairSlipNew", "repairSlipOriginal"]) { // the choice slips (reset: 10.1 used repairSlipNew in 4B)
      const o = objects[name];
      if (!o) continue;
      hero.surfaces[name]?.clear();
      const r = restOf(o);
      if (!o.visible) o.position.set(r.position[0], r.position[1], r.position[2] + CHOICE_FROM_FRONT);
      o.visible = true;
      tasks.push(moveTo(o, { pos: r.position, rotY: r.rotationY, ms: 700 }));
    }
    put("repairSlipNew", "slipId", ["FRESH SLIP"], "typed");
    put("repairSlipNew", "main", [textOf("T-15")], "typed");
    if (dup?.slips?.[0]) put("repairSlipOriginal", "slipId", [dup.slips[0]], "typed"); // the first slip's real Slip_Id
    put("repairSlipOriginal", "main", [textOf("T-16")], "typed");
    const ann = objects.annotatedSlip;
    const flip = objects.annotatedFlip;
    if (ann) {
      const pose = ann.userData.poses?.repair ?? { x: 0, z: 0.105, rotY: 0 };
      tasks.push(moveTo(ann, { pos: [pose.x, ann.userData.rest.position[1], pose.z], rotY: (pose.rotY * Math.PI) / 180, ms: 900, lift: 0.05 }));
    }
    if (flip) { const f0 = flip.rotation.z; tasks.push(tween(900, (k) => { flip.rotation.z = lerp(f0, 0, k); })); }
    await Promise.all(tasks);
  }

  /** D-08, D-09, D-10 are handwritten on the investigator's own second slip, one under the other. */
  async function annoLine(m) {
    await ctx.repairReady;
    if (ctx.annoLines.length === 0) ctx.annoLines.push({ text: "MY SECOND SLIP, THAT NIGHT", style: "handwritten" });
    const before = ctx.annoLines.reduce((n, l) => n + l.text.length, 0);
    ctx.annoLines.push({ text: m.text, style: "handwritten" });
    const total = ctx.annoLines.reduce((n, l) => n + l.text.length, 0);
    note(`annotatedSlip:${m.id}`, `line:${m.id}`);
    if (m.skipped) { put("annotatedSlip", "main", ctx.annoLines); return; }
    await write("annotatedSlip", "main", ctx.annoLines, { from: ctx.annoLines.length === 2 ? 0 : before / total, ms: clamp01(m.text.length / 60) * 1600 + 500 });
  }

  /** T-17 on the desk card. */
  async function termLine(m) {
    await ctx.repairReady;
    note("deskCard:T-17", "line:T-17");
    if (m.skipped) { put("deskCard", "main", [{ text: m.text, style: "typed" }]); return; }
    await write("deskCard", "main", [{ text: m.text, style: "typed" }], { ms: 1200 });
  }

  /** T-15: a subtle visual warning. The slip flushes cold and the lamp flickers once, softly. */
  async function wrongRepair() {
    note("wrongRepairWarning", "presentation:wrong-repair-warning");
    if (!reduced) {
      note("lampFlicker", "presentation:wrong-repair-warning");
      setLamp(0.72, 350).then(() => setLamp(1, 900));
    }
    await Promise.all([flush("annotatedSlip", 1600), flush("repairSlipNew", 1600)]);
  }

  /** T-16: the new-slip choice is set aside; the original slip stays. */
  async function chooseOriginal() {
    note("repairSelected", "REPAIR_SELECTED");
    track(chosenSlipGlow()); // the player's choice stays lit on the desk until the repair is verified
    const o = objects.repairSlipNew;
    if (!o) return;
    await moveTo(o, { pos: [-0.38, 1.0006, 0.1], rotY: -0.3, ms: 600 });
    o.visible = false;
  }
  const GLOW = "fx.chosenSlipGlow";
  renderer.registerEffect?.(GLOW, (_c, data) => (dt, el) => data.step(dt, el));
  /** A soft warm glow over the slip the player chose to reuse, through the whole replay (never a flash). */
  async function chosenSlipGlow() {
    const slip = objects.repairSlipOriginal;
    if (!slip || typeof renderer.play !== "function" || ctx.glowOn) return;
    note("chosenSlipGlow", "REPAIR_SELECTED");
    ctx.glowOn = true;
    const mat = new THREE.MeshBasicMaterial({
      map: haloMap(), color: 0xffc47a, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false, fog: false,
    });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(0.34, 0.34), mat);
    mesh.name = "chosenSlipGlow";
    mesh.rotation.x = -Math.PI / 2;
    mesh.renderOrder = 6;
    renderer.scene?.add(mesh);
    extras.push(mesh);
    let level = 0;
    await renderer.play(GLOW, {
      step: (dt, el) => {
        if (disposed) return true;
        level += ((ctx.glowOn && slip.visible ? 1 : 0) - level) * Math.min(1, dt * 2.5);
        if (!ctx.glowOn && level < 0.01) return true;
        const box = visibleBox(slip);
        if (!box.isEmpty()) {
          const c = box.getCenter(new THREE.Vector3());
          mesh.position.set(c.x, box.max.y + 0.004, c.z);
        }
        mat.opacity = level * (reduced ? 0.55 : 0.5 + 0.12 * Math.sin(el * 2.4));
        return false;
      },
    });
    mesh.parent?.remove(mesh);
    const at = extras.indexOf(mesh);
    if (at >= 0) extras.splice(at, 1);
    mesh.geometry.dispose();
    mat.dispose();
  }

  // ---- SAFE_REPLAY: the desk rewinds ----
  /** The guestbook turns to a fresh page labelled as the repaired replay; the earlier entries stay on the left page. */
  async function turnToReplayPage(history) {
    const dup = ctx.dup;
    const slips = history?.slips ?? dup?.slips;
    const receipts = history?.receipts ?? dup?.receipts;
    const guest = history?.guest ?? dup?.guest;
    let swapped = false;
    const swap = () => {
      if (swapped) return;
      swapped = true;
      note("guestbookReplayPage", "presentation:rewind");
      hero.surfaces.pageLeft?.clear();
      if (slips && receipts) {
        put("pageLeft", "header", ["EARLIER ENTRIES, STILL STORED"], "typed");
        put("pageLeft", "entry1", entryLines(guest, slips[0], receipts[0], dup?.savedAt?.[0]));
        put("pageLeft", "entry2", entryLines(guest, slips[1], receipts[1], dup?.savedAt?.[1]));
        put("pageLeft", "warning", [textOf("D-03")], "handwritten");
      }
      hero.surfaces.pageRight?.clear();
      put("pageRight", "header", [textOf("T-18")], "typed");
    };
    const leaf = objects.pageTurn;
    if (leaf && !reduced) {
      leaf.visible = true;
      await tween(1500, (k) => { leaf.rotation.z = Math.PI * k; if (k >= 0.5) swap(); });
      leaf.visible = false;
      leaf.rotation.z = 0;
    }
    swap();
  }

  async function rewind(m) {
    note("deskRewind", "presentation:rewind");
    const tasks = [];
    for (const name of ["slip1", "carbon"]) {
      const o = objects[name];
      const r = restOf(o);
      if (o && r) tasks.push(moveTo(o, { pos: r.position, rotY: r.rotationY, ms: 900 }));
    }
    tasks.push(penDown());
    const token = objects.roomToken;
    if (token?.visible) { // the earlier key rises back towards its hook
      const y0 = token.position.y;
      const home = token.userData.rest.position;
      tasks.push(tween(800, (k) => { token.position.y = y0 + 0.6 * k * k; }).then(() => {
        token.visible = false;
        token.position.set(home[0], home[1], home[2]);
      }));
    }
    hero.surfaces.roomTokenTag?.clear();
    const name = "repairSlipOriginal";
    hero.surfaces[name]?.clear("signature");
    await Promise.all(tasks);
    await turnToReplayPage(m.detail?.history ?? null);
    const slip = objects[name];
    const surf = hero.surfaces[name];
    if (slip && surf && ctx.replaySlip) {
      slip.visible = true;
      surf.clear();
      put(name, "slipId", [ctx.replaySlip], "typed"); // drawn only now that the director has issued it
      note("slipSign:replay", "SAFE_REPLAY_STARTED");
      await inkSignature(slip, surf, ctx.replayGuest ?? "");
    }
  }

  /** IDEMPOTENT_RETRY_CONFIRMED: one Room_Token with the Original_Receipt, and the replay page's one Entry. */
  async function retryConfirmed(m) {
    await (doneBy.get("rewind") ?? Promise.resolve()); // the desk has finished rewinding first
    const receipt = m.originalReceipt ?? m.receipt;
    const drop = keyDrop(receipt, { effect: "replayRoomToken", event: "IDEMPOTENT_RETRY_CONFIRMED" });
    note("guestbookReplayEntry", "IDEMPOTENT_RETRY_CONFIRMED");
    const entry = write("pageRight", "entry1", [
      { text: m.guest ?? ctx.replayGuest ?? "", style: "ink" },
      { text: `SLIP ${m.slip}  RECEIPT ${receipt}`, style: "typed", size: 0.0055 },
    ], { ms: 900 });
    await Promise.all([drop, entry]);
  }

  // ---- the Held_Bell ----
  const HOLD = "fx.heldBell";
  renderer.registerEffect?.(HOLD, (_c, data) => (dt, el) => data.step(dt, el));
  async function heldBell() {
    const st = objects.striker;
    if (!st) return;
    note("heldBell", "presentation:held-bell");
    requestCamera?.("BELL"); // the REPAIR view does not frame the bell: show the striker held up (REPAIR_VERIFIED moves on to RESTORED)
    const y = st.userData.rest.position[1];
    const raise = st.userData.travel.raise;
    const from = st.position.y;
    ctx.held = true;
    await tween(900, (k) => { st.position.y = lerp(from, y + raise, k); });
    if (typeof renderer.play === "function" && ctx.held) { // a barely visible tremor: tension, no sound
      renderer.play(HOLD, {
        step: (_dt, el) => {
          if (disposed || !ctx.held) return true;
          st.position.y = y + raise + (reduced ? 0 : 0.00025 * Math.sin(el * 9) * Math.sin(el * 2.3));
          return false;
        },
      });
    }
  }
  /** REPAIR_VERIFICATION_FAILED: the striker comes down slowly and the bell never rings. */
  async function settleBell() {
    const st = objects.striker;
    note("heldBellSettles", "REPAIR_VERIFICATION_FAILED");
    ctx.held = false;
    requestCamera?.("REPAIR");
    if (!st) return;
    const y = st.userData.rest.position[1];
    const from = st.position.y;
    await tween(2400, (k) => { st.position.y = lerp(from, y, k); });
  }

  // ---- EXORCISM (only after REPAIR_VERIFICATION_PASSED) ----
  function makeBurst(stage) {
    const N = 140;
    const pos = new Float32Array(N * 3);
    const from = new Float32Array(N * 3);
    const to = new Float32Array(N * 3);
    const delay = new Float32Array(N);
    const arc = new Float32Array(N);
    const base = new THREE.Vector3(...stage);
    const slip = objects.slip1;
    const target = slip ? slip.getWorldPosition(new THREE.Vector3()) : new THREE.Vector3(0, 1, 0.07);
    let s = 11;
    const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < N; i++) {
      const a = rnd() * Math.PI * 2;
      const r = rnd() * 0.25;
      from.set([base.x + Math.cos(a) * r, 0.15 + rnd() * 1.55, base.z + Math.sin(a) * r], i * 3);
      to.set([target.x + (rnd() - 0.5) * 0.08, target.y + 0.02, target.z + (rnd() - 0.5) * 0.06], i * 3);
      delay[i] = rnd() * 0.45;
      arc[i] = 0.2 + rnd() * 0.5;
    }
    pos.set(from);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    const mat = new THREE.PointsMaterial({
      color: 0xa9c8ff, size: 0.045, map: haloMap(), transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, sizeAttenuation: true,
    });
    const points = new THREE.Points(geo, mat);
    points.name = "apparitionBurst";
    points.frustumCulled = false;
    points.renderOrder = 8;
    renderer.scene?.add(points);
    extras.push(points);
    return {
      points,
      update(k) { // 0..1 over the dissolution: the figure's motes drift to the original slip and fade there
        for (let i = 0; i < N; i++) {
          const t = clamp01((k - delay[i]) / (1 - delay[i]));
          const e = t * t * (3 - 2 * t);
          for (let c = 0; c < 3; c++) pos[i * 3 + c] = lerp(from[i * 3 + c], to[i * 3 + c], e);
          pos[i * 3 + 1] += Math.sin(Math.PI * e) * arc[i];
        }
        geo.attributes.position.needsUpdate = true;
        mat.opacity = Math.min(k / 0.12, 1, (1 - k) / 0.18) * 0.85;
      },
    };
  }
  async function dissolution() {
    note("apparitionDissolve", "presentation:verified");
    const burst = makeBurst(DISSOLVE_STAGE);
    const home = apparition.group.position.clone();
    const homeTurn = apparition.group.rotation.y;
    apparition.state = "dissolving";
    await wait(250);
    await tween(DISSOLVE_MS, (k) => {
      const g = smooth(clamp01(k / 0.25)); // it walks out of the mirror's corner into the lamplight, then fades
      apparition.group.position.set(lerp(home.x, DISSOLVE_STAGE[0], g), home.y, lerp(home.z, DISSOLVE_STAGE[2], g));
      apparition.group.rotation.y = lerp(homeTurn, 0, g); // and turns to face the room
      apparition.dissolve(k);
      burst.update(k);
      if (label) label.material.opacity = 0.9 * (1 - k);
    }, { ease: (k) => k });
    burst.points.material.opacity = 0;
    apparition.state = "dissolved";
  }
  /** The Clear_Bell: one full strike, the bell rings out and sways; it starts with the planner's S-CLEAR. */
  async function clearBell() {
    const st = objects.striker;
    const bell = objects.bell;
    note("clearBellStrike", "presentation:exorcism");
    ctx.clearBellAt = log.length;
    if (!st) return;
    const y = st.userData.rest.position[1];
    const press = st.userData.travel.press;
    const from = st.position.y;
    await tween(110, (k) => { st.position.y = lerp(from, y + press, k); }, { ease: (k) => k });
    await tween(CLEAR_BELL_MS, (k) => {
      const decay = Math.exp(-3.2 * k);
      st.position.y = y + press * decay * (0.5 + 0.5 * Math.cos(k * 28));
      if (bell && !reduced) bell.rotation.z = 0.03 * decay * Math.sin(k * 34);
    }, { ease: (k) => k });
    st.position.y = y;
    if (bell) bell.rotation.z = 0;
  }
  async function clockPast() {
    note("clockPast12", "presentation:exorcism");
    if (!room?.setClockTime) return;
    await tween(CLOCK_MS, (k) => {
      const t = CLOCK_FROM_MIN + 2 * k;
      room.setClockTime(Math.floor(t / 60) % 24, t % 60);
    }, { ease: (k) => k });
    room.setClockTime(0, 1); // 12:01
  }
  let dawnGlow = null;
  function ensureDawn() {
    if (dawnGlow) return dawnGlow;
    const mat = new THREE.MeshBasicMaterial({ color: 0xffc283, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending });
    dawnGlow = new THREE.Mesh(new THREE.PlaneGeometry(2.2, 1.5), mat);
    dawnGlow.name = "dawnGlow";
    dawnGlow.position.set(0, 1.6, -2.915);
    renderer.scene?.add(dawnGlow);
    extras.push(dawnGlow);
    return dawnGlow;
  }
  function rainMaterials() {
    const out = [];
    room?.objects?.windowGlass?.traverse?.((o) => {
      for (const m of [].concat(o.material ?? [])) if (m.transparent) out.push({ m, from: m.opacity });
    });
    return out;
  }
  /** Lighting_State C, the storm fading, warm light through the window. */
  async function dawn() {
    note("lightingC", "presentation:exorcism");
    const lighting = renderer.setLightingState?.("C", { durationMs: reduced ? 300 : DAWN_MS });
    note("stormFades", "presentation:exorcism");
    note("dawnLight", "presentation:exorcism");
    ctx.lampDimmed = false;
    setLamp(1, 1500);
    const glow = ensureDawn().material;
    const cold = chill ? chill.material : null;
    const cold0 = cold ? cold.opacity : 0;
    const rain = rainMaterials();
    await Promise.all([lighting, tween(DAWN_MS, (k) => {
      glow.opacity = 0.24 * k;
      if (cold) cold.opacity = cold0 * (1 - k);
      for (const r of rain) r.m.opacity = lerp(r.from, r.from * 0.3, k);
      renderer.setRainIntensity?.(1 - k);
      room?.setRainIntensity?.(1 - k);
    })]);
  }
  /** "Your repair: 2 attempts · 1 operation · 1 record": the verifier's real counts, on the desk card. */
  function repairResult(counts) {
    const n = (value, one, many) => `${value} ${value === 1 ? one : many}`;
    if (![counts?.request_attempts, counts?.logical_operations, counts?.entries].every(Number.isInteger)) return null;
    return `Your repair: ${n(counts.request_attempts, "attempt", "attempts")} · ${n(counts.logical_operations, "operation", "operations")} · ${n(counts.entries, "record", "records")}`;
  }
  /**
   * REPAIR_VERIFIED (presentation "verified"): the measured result on the desk card, time to read it, then the
   * apparition's dissolution. The Clear_Bell follows in the `exorcism` presentation. Only after the dual gate.
   */
  async function verifiedBeat(m) {
    note("verifiedBeat", "presentation:verified");
    if (!ctx.passed) { await wait(600); return; }
    const result = repairResult(m.detail?.counts);
    if (result) {
      note("repairResult", "presentation:verified");
      requestCamera?.("RESULT"); // close on the card so the counts read; the room view returns before the dissolution
      const [attempts, operations, records] = result.replace("Your repair: ", "").split(" · ");
      // A phone also gets the same three figures as a large card (result-sheet.js); nothing here waits for it.
      if (typeof globalThis.dispatchEvent === "function" && typeof CustomEvent === "function") globalThis.dispatchEvent(new CustomEvent("bhoot:repair-result", { detail: { attempts, operations, records } }));
      await write("deskCard", "main", [{ text: "YOUR REPAIR", style: "typed", size: 0.0052 }, ...[attempts, operations, records].map((text) => ({ text, style: "typed", size: 0.0068 }))], { ms: 900 });
    }
    await wait(VERIFIED_READ_MS);
    if (result) requestCamera?.("RESTORED");
    ctx.glowOn = false; // the chosen slip's glow fades as the figure goes
    await dissolution();
  }
  async function exorcism() {
    if (!ctx.passed) return; // the dual gate: nothing of the ending without REPAIR_VERIFICATION_PASSED
    ctx.exorcised = true;
    ctx.held = false;
    note("keyHookEmpty", "presentation:exorcism"); // the hook stays empty: no key appears
    const bell = clearBell(); // one full strike and its tail; the dawn begins under the tail
    await wait(DAWN_AFTER_BELL_MS);
    await Promise.all([bell, clockPast(), dawn()]);
  }

  // ---- the "identify the cause" feedback (task 13.2) ----
  let haloTexture = null;
  function haloMap() {
    if (haloTexture) return haloTexture;
    const make = createCanvas ?? ((w, h) => Object.assign(document.createElement("canvas"), { width: w, height: h }));
    const canvas = make(64, 64);
    const g = canvas.getContext("2d");
    const grad = g.createRadialGradient?.(32, 32, 0, 32, 32, 32);
    if (grad) {
      grad.addColorStop(0, "rgba(255,255,255,1)");
      grad.addColorStop(0.55, "rgba(255,255,255,0.35)");
      grad.addColorStop(1, "rgba(255,255,255,0)");
      g.fillStyle = grad;
      g.fillRect(0, 0, 64, 64);
    }
    haloTexture = new THREE.CanvasTexture(canvas);
    return haloTexture;
  }
  /** The visible box of a hero object (hit boxes, decals and highlights do not count). */
  function visibleBox(object) {
    const box = new THREE.Box3();
    object.updateWorldMatrix?.(true, true);
    object.traverse((o) => {
      if (!o.isMesh || !o.visible || o.userData.hit || o.userData.decal || o.userData.highlight) return;
      box.union(new THREE.Box3().setFromObject(o));
    });
    return box;
  }
  /** A soft halo of light over `object` for `ms`: opacity follows shape(k) × peak. No rapid flashing. */
  async function halo(object, { color, ms, peak, shape }) {
    if (!object || !object.visible) return;
    const box = visibleBox(object);
    if (box.isEmpty()) return;
    const size = box.getSize(new THREE.Vector3());
    const centre = box.getCenter(new THREE.Vector3());
    const side = Math.max(size.x, size.z) * 1.9 + 0.05;
    const mat = new THREE.MeshBasicMaterial({
      map: haloMap(), color, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false, fog: false,
    });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(side, side), mat);
    mesh.name = "causeHalo";
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(centre.x, box.max.y + 0.004, centre.z);
    mesh.renderOrder = 6;
    renderer.scene?.add(mesh);
    extras.push(mesh);
    await tween(ms, (k) => { mat.opacity = peak * shape(k); });
    mesh.parent?.remove(mesh);
    const at = extras.indexOf(mesh);
    if (at >= 0) extras.splice(at, 1);
    mesh.geometry.dispose();
    mat.dispose();
  }
  const bump = (k) => Math.sin(Math.PI * clamp01(k)) ** 2; // up and down once, smooth
  /** CAUSE_IDENTIFIED: the second slip and the Missing_Key glow warmly for about 1.5 s. */
  function causeIdentified() {
    note("causeGlow", "CAUSE_IDENTIFIED");
    const warm = { color: 0xffc47a, ms: 1500, peak: 0.8, shape: bump };
    return Promise.all([halo(objects.slip2, warm), halo(objects.roomToken, warm)]);
  }
  /** CAUSE_REJECTED: the pointed object (the bell or the first slip) flickers cold and shakes a little. */
  async function causeRejected(m) {
    const target = m.choice === "first-slip" ? objects.slip1 : m.choice === "bell" ? objects.bell : null;
    if (!target) return;
    note(`causeShake:${m.choice}`, "CAUSE_REJECTED");
    const base = posOf(target);
    // two slow pulses (about 3 Hz), well under the flash limit; one pulse when motion is reduced
    const flicker = reduced ? bump : (k) => bump(k * 2 % 1) * (1 - 0.35 * k);
    const shake = reduced ? Promise.resolve() : tween(450, (k) => {
      target.position.x = base.x + 0.0016 * Math.sin(k * 30) * (1 - k);
      if (k >= 1) target.position.x = base.x;
    }, { ease: (k) => k });
    await Promise.all([halo(target, { color: 0x8fb4ff, ms: reduced ? 300 : 700, peak: 0.5, shape: flicker }), shake]);
    target.position.x = base.x;
  }
  // ---- the final note wired to the bell (D-11, D-12: read, never spoken) ----
  let bellNote = null;
  function ensureBellNote() {
    if (bellNote) return bellNote;
    const make = createCanvas ?? ((w, h) => Object.assign(document.createElement("canvas"), { width: w, height: h }));
    const W = 512;
    const H = 320;
    const canvas = make(W, H);
    const g = canvas.getContext("2d");
    const tex = new THREE.CanvasTexture(canvas);
    if (THREE.SRGBColorSpace) tex.colorSpace = THREE.SRGBColorSpace;
    const mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.92, transparent: true, opacity: 0 });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(0.11, 0.0688), mat);
    mesh.name = "bellNote";
    mesh.rotation.order = "YXZ";
    mesh.rotation.set(-Math.PI / 2, 0.3, 0);
    mesh.position.set(...BELL_NOTE_SPOT);
    const start = new THREE.Vector3(BELL_NOTE_SPOT[0] - 0.05, 1.0035, BELL_NOTE_SPOT[2] - 0.012);
    const end = new THREE.Vector3(0.72 + 0.046, 1.0045, -0.05 + 0.012);
    const mid = start.clone().lerp(end, 0.5).add(new THREE.Vector3(0, 0.0012, 0.01));
    const wireMat = new THREE.MeshStandardMaterial({ color: 0xb8903f, metalness: 0.8, roughness: 0.4, transparent: true, opacity: 0 });
    const wire = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3([start, mid, end]), 12, 0.0012, 5), wireMat);
    wire.name = "bellNoteWire";
    renderer.scene?.add(mesh);
    renderer.scene?.add(wire);
    extras.push(mesh, wire);
    const entries = [];
    const wrap = (text) => {
      const words = text.split(" ");
      const out = [];
      let cur = "";
      for (const w of words) {
        const next = cur ? `${cur} ${w}` : w;
        if (cur && g.measureText(next).width > W - 56) { out.push(cur); cur = w; } else cur = next;
      }
      if (cur) out.push(cur);
      return out;
    };
    const draw = () => {
      g.fillStyle = "#e9dec2";
      g.fillRect(0, 0, W, H);
      g.fillStyle = "#2b2118";
      g.font = 'italic 34px "Segoe Script", "Bradley Hand", "Noteworthy", cursive';
      g.textAlign = "left";
      let y = 76;
      for (const e of entries) {
        let left = e.shown;
        for (const row of wrap(e.text)) {
          if (left <= 0) break;
          g.fillText(row.slice(0, left), 28, y);
          left -= row.length + 1;
          y += 46;
        }
        y += 16;
      }
      tex.needsUpdate = true;
    };
    bellNote = {
      entries, draw, mesh,
      setOpacity(v) { mat.opacity = v; wireMat.opacity = v; },
      opacity: () => mat.opacity,
    };
    draw();
    return bellNote;
  }
  async function finalLine(m) {
    if (!ctx.exorcised) return; // nothing is shown before the ending
    note(`finalNote:${m.id}`, `line:${m.id}`);
    const n = ensureBellNote();
    const entry = { id: m.id, text: m.text, shown: m.skipped ? m.text.length : 0 };
    n.entries.push(entry);
    ctx.finalLines.push(m.id);
    if (m.skipped) { n.setOpacity(1); n.draw(); return; }
    n.draw();
    await tween(500, (k) => n.setOpacity(Math.max(n.opacity(), k)));
    await tween(clamp01(m.text.length / 60) * 1600 + 600, (k) => { entry.shown = Math.round(m.text.length * k); n.draw(); });
  }

  /** CASE_COMPLETE: the camera (host) settles on the original slip; the bell answers once, softly. */
  async function caseComplete() {
    note("caseComplete", "state:CASE_COMPLETE");
    const tasks = [];
    const slip = objects.slip1;
    const r = slip && restOf(slip);
    if (r) tasks.push(moveTo(slip, { pos: r.position, rotY: r.rotationY, ms: 700 }));
    const st = objects.striker;
    const bell = objects.bell;
    if (st) {
      note("softBell", "state:CASE_COMPLETE");
      const y = st.userData.rest.position[1];
      const press = st.userData.travel.press * 0.35;
      tasks.push(tween(1800, (k) => {
        st.position.y = y + press * Math.exp(-2.4 * k) * (0.5 + 0.5 * Math.cos(k * 14));
        if (bell && !reduced) bell.rotation.z = 0.01 * Math.exp(-2.4 * k) * Math.sin(k * 20);
      }, { ease: (k) => k }).then(() => { st.position.y = y; if (bell) bell.rotation.z = 0; }));
    }
    await Promise.all(tasks);
  }

  // ---- message routing ----
  function finishPresentation(name, promise) {
    const run = track(promise.catch(() => {}).then(() => {
      if (disposed) return;
      onDone?.(name);
      dispatch?.({ type: "ANIMATION_DONE", name });
    }));
    doneBy.set(name, run);
  }
  function present(m) {
    switch (m.name) {
      case "camera-to-desk": return finishPresentation(m.name, arrival());
      case "note": return finishPresentation(m.name, noteSettle());
      case "signing": return finishPresentation(m.name, signing());
      case "carbon-lift": return finishPresentation(m.name, carbonLift());
      case "duplicate": return finishPresentation(m.name, duplicate());
      case "apparition": return finishPresentation(m.name, manifest());
      case "wrong-repair-warning": return finishPresentation(m.name, wrongRepair());
      case "rewind": return finishPresentation(m.name, rewind(m));
      case "held-bell": return finishPresentation(m.name, heldBell());
      case "verified": return finishPresentation(m.name, verifiedBeat(m));
      case "exorcism": return finishPresentation(m.name, exorcism());
      default: return undefined; // t14-label belongs to bhoot-vision.js
    }
  }
  function storyEvent(m) {
    switch (m.name) {
      case "CHECK_IN_REQUESTED":
      case "UNSAFE_RETRY_REQUESTED": {
        const name = slipFor(m.session, ctx.slips[m.session] - 1);
        if (name) ctx.pending = { kind: m.name, guest: m.guest, session: m.session, name, safeRetry: !!m.safeRetry };
        break;
      }
      case "ACKNOWLEDGEMENT_LOST": track(acknowledgementLost()); break;
      case "DUPLICATE_RECORD_CONFIRMED": ctx.dup = m; break;
      case "APPARITION_MANIFESTED": ctx.appar = m; break;
      case "APPARITION_INSPECTED": track(apparitionInspected()); break;
      case "CARBON_EVIDENCE_REVEALED": ctx.carbon = m; break;
      case "CAUSE_IDENTIFIED": track(causeIdentified()); break;
      case "CAUSE_REJECTED": track(causeRejected(m)); break;
      case "REPAIR_SELECTED": track(chooseOriginal()); break;
      case "SAFE_REPLAY_STARTED": ctx.replayGuest = m.guest ?? ctx.replayGuest; break;
      case "IDEMPOTENT_RETRY_CONFIRMED": track(retryConfirmed(m)); break;
      case "REPAIR_VERIFICATION_PASSED": ctx.passed = true; break;
      case "REPAIR_VERIFICATION_FAILED": track(settleBell()); break;
      default: break;
    }
  }
  function line(m) {
    if (m.id === "D-01" || m.id === "D-02" || m.id === "T-05") track(noteLine(m));
    else if (m.id === "D-03" || m.id === "A-01") track(warningLine(m)); // A-01: player-paced, written beside D-03
    else if (m.id === "D-04") track(marginLine(m));
    else if (m.id === "D-08" || m.id === "D-09" || m.id === "D-10") track(annoLine(m));
    else if (m.id === "T-17") track(termLine(m));
    else if (m.id === "D-11" || m.id === "D-12") track(finalLine(m));
  }

  /** CHECK_IN_READY: the desk card T-06 is drawn (the slip highlight comes from the enabled interactions). */
  function deskCard() {
    note("deskCard", "state:CHECK_IN_READY");
    track(write("deskCard", "main", [SCRIPT_LINES["T-06"].text], { style: "typed", ms: 900 }));
  }

  function handle(m) {
    if (disposed || !m || typeof m !== "object") return;
    if (m.type === "state") {
      state = m.state;
      if (state === "CHECK_IN_READY" && hero.surfaces.deskCard?.isBlank()) deskCard();
      else if (state === "REPAIR_DECISION") ctx.repairReady = track(repairDecision());
      else if (state === "CASE_COMPLETE" && ctx.exorcised) track(caseComplete());
      return;
    }
    if (state === "ERROR_RECOVERY") return; // the story is paused: nothing new appears (Requirement 43.8)
    switch (m.type) {
      case "slip": drawSlipId(m); break;
      case "story-event": storyEvent(m); break;
      case "presentation": if (m.phase === "start") present(m); break;
      case "line": line(m); break;
      default: break;
    }
  }

  return {
    handle,
    log,
    apparition,
    setReducedMotion(value) { reduced = !!value; },
    /** Jump every running transition to its end (SKIP). */
    finish() { for (const rec of [...active]) rec.finish(); },
    /** Resolves when no effect is running. */
    async idle() { while (pending.size > 0) await Promise.allSettled([...pending]); },
    done(name) { return doneBy.get(name) ?? Promise.resolve(); },
    dispose() {
      disposed = true;
      for (const rec of [...active]) rec.finish();
      renderer.scene?.remove(apparition.group);
      apparition.dispose();
      for (const o of extras) { o.parent?.remove(o); if (!o.userData.sharedGeometry) o.geometry?.dispose(); o.material?.map?.dispose(); o.material?.dispose(); }
    },
  };
}
