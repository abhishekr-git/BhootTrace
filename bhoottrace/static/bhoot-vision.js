// BhootTrace 1.0 — Bhoot_Vision (tasks 10.2 and 13.4; Requirements 18, 26.2, 55.2).
//
//   const vision = createBhootVision({ THREE, renderer, room, hero, camera, container,
//                                      audio, reducedMotion, lowPreset, onDone, requestCamera, frameSource });
//   frameSource(fn) -> unsubscribe   optional: share the host's frame loop (fn(dtSeconds) once per frame)
//                                    instead of running a second requestAnimationFrame loop
//   director.on((m) => vision.handle(m));          // it reacts to Story_Director messages only
//   vision.onDone((name) => director.dispatch({ type: "ANIMATION_DONE", name })); // returns unsubscribe
//   vision.update(dtSeconds)                       // call once per frame (or let the built-in rAF loop run)
//   vision.skip()                                  // SKIP: finish the current label reveal now (while waiting: inspect it)
//   playerPaced (option, default false = the timed reveal): each t14-label WAITS for the player. The target
//   object gets a pulsing ring and a tag; the player clicks it (host: vision.inspectAt(clientX, clientY) -> bool),
//   or presses the native button .bv-inspect in the chain strip. .bv-quicktour reveals the remaining steps in order.
//   vision.waitingFor() -> null | { index, label, objectName, phrase, screen: {x, y} | null }
//   vision.inspect() -> bool (the button's action); vision.quickTour() -> bool
//   vision.setPreset("LOW" | "BALANCED" | "HIGH"), vision.setReducedMotion(bool)
//   vision.report()  -> { active, state, shown: [{ index, label, lines }], missing, notes, lens, swapped }
//   vision.rawEvidence()  -> { events, entries } (also kept in a hidden <details>; never shown in the guided view)
//   vision.dispose()
//   requestCamera(anchorName) is optional (the host passes cameraDirector.moveTo): MIRROR frames the
//   apparition for the last reveal, BELL the bell node, BHOOT_VISION_WIDE the desk for the others. Absent: nothing moves.
//
// WHAT THE PLAYER SEES (one step at a time, in T-14 order):
//   * a "case chain" strip, bottom centre: six nodes FIRST SLIP -> ... -> DUPLICATE MANIFESTATION.
//     The current node is expanded and lit, finished nodes shrink to ticked chips, future nodes are dim;
//   * ONE callout for the current object (two lines: what happened in plain words, then the technical meaning with
//     the real value), placed beside
//     the projected object by layoutCallouts() so it never overlaps the HUD zones or another callout;
//   * a thin path through the real objects: slip -> record -> broken Bell_Line -> new slip -> second record
//     -> spectral thread to the apparition. The current segment is drawn with a travelling pulse, finished
//     ones stay dim-lit. After the last node the ROOT_CAUSE_DISCOVERED legend card appears.
//
// TECHNIQUE (no second render pass; renderer3d.js is untouched): a DOM overlay (a circular
// ring that follows the lens's projected screen position, plus an SVG layer for the path and leader lines).
// Revealed Hero_Objects (slip1, guestbook, bell, slip2) and any object inside the circle swap their
// meshes' materials to a spectral override (a translucent additive ghost plus a wireframe shell); LOW
// uses the wireframe material alone, no glow, no path lines, only text. Originals are kept in a Map and
// restored on exit/dispose. The lens (hero.objects.lensRaise) rises toward the camera, hovers over the
// object being revealed, and its inner ring turns. The S-LENS audio comes from the audio planner
// (audio-director.js); this module plays nothing. All text uses textContent.
// The apparition is the mesh effects.js builds (a group named "apparition" in renderer.scene); only when
// no such mesh exists a simple ring marker is drawn at its spot.
//
// Reveal data comes only from the BHOOT_VISION_ACTIVATED story-event (events, entries, labels,
// missing). Nothing is inferred: a value absent from the reads is shown as "not in the record".

import { T14_LABELS } from "./story-data.js";

const SVG_NS = "http://www.w3.org/2000/svg";
const VISION_STATES = ["BHOOT_VISION_READY", "REALITY_REVEAL", "ROOT_CAUSE_DISCOVERED"];
const LISTED = ["slip1", "guestbook", "bell", "slip2"];
const REVEAL_SECONDS = 2.6; // each node is on screen long enough to read two lines
const REVEAL_SECONDS_LAST = 3.4;
const REVEAL_SECONDS_REDUCED = 1.2;
const NOT_IN_RECORD = "not in the record";
const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
const CYAN = "#7ef0ff";
const RED = "#ff8a7a";
const VIOLET = "#d9b8ff";
const AMBER = "#ffb070";
const APPARITION_SPOT = [3.0, 0.9, -0.55]; // in front of the east-wall mirror (effects.js builds the mesh)
const LEGEND = [
  "GUESTBOOK = the database",
  "BELL = the acknowledgement",
  "SLIP NUMBER = identifies the operation",
  "GHOST = the unintended extra record",
  "Same stay, two operation IDs → two records.",
];
// The causal story as five plain statements that fill up as the player inspects (T-14 steps 1-2 -> 1, 3 -> 2, ...).
// Each has a shape mark as well as text, so nothing depends on colour. The real values go in the small print.
const LADDER = [
  { mark: "✓", text: "Your first signature was saved.", steps: [0, 1] },
  { mark: "✕", text: "Its confirmation was lost.", steps: [2] },
  { mark: "→", text: "A fresh slip started a separate operation.", steps: [3] },
  { mark: "+", text: "That operation created another record.", steps: [4] },
  { mark: "◎", text: "That record is the ghost.", steps: [5] },
];
const LADDER_OF_STEP = [0, 0, 1, 2, 3, 4];
// The what-if beat after the sixth step: why reusing the first slip works.
export const WHAT_IF = Object.freeze({
  label: "Same slip again → the server recognises it → still 1 record",
  caveat: "…because the server remembers each slip number. Only a server that checks can do this.",
});
const GREEN = "#8dffb0";
const WHAT_IF_SECONDS = 0.9;
const PACED_SECONDS = 1.4; // player-paced: the path draws, then the director moves on; the callout stays
const PACED_SECONDS_LAST = 2.2;
const PACED_SECONDS_REDUCED = 0.6;
const STRIP_BOTTOM_PACED = 24; // px: player-paced keeps the strip at the very bottom so it never covers the desk objects
const HIT_RADIUS = 56; // px: a generous click target around the highlighted object (>= 44)
const RING_RADIUS = 44;
// What the player is asked to inspect, per chain node (the Hero_Object name, and the words on the button).
const TARGET_OBJECT = ["slip1", "guestbook", "bell", "slip2", "guestbook", "apparition"];
const TARGET_PHRASE = ["the first slip", "the guestbook's first entry", "the bell", "the new slip",
  "the guestbook's second entry", "the apparition"];
// Chain node -> the object it points at, the Hero_Object whose materials go spectral, and its path segment.
const NODE_KEYS = ["slip1", "record1", "bell", "slip2", "record2", "apparition"];
const SWAP_OF = { slip1: "slip1", record1: "guestbook", bell: "bell", slip2: "slip2", record2: "guestbook", apparition: null };
const SEGMENTS = { // node index -> [from, to, kind]
  1: ["slip1", "record1", "line"],
  2: ["record1", "bell", "broken"], // the confirmation travels toward the bell and the Bell_Line breaks
  3: ["bell", "slip2", "line"],
  4: ["slip2", "record2", "line"],
  5: ["record2", "apparition", "thread"],
};
const BREAK_AT = 0.55;
// The wide desk framing cuts the bell off at the right edge, so the bell node uses the BELL anchor.
const CAMERA_FOR = { 2: "BELL", 5: "MIRROR" };

const hashRef = (value) => (value === null || value === undefined ? NOT_IN_RECORD : `#${value}`);
const damp = (rate, dt) => 1 - Math.exp(-rate * dt);
const clamp = (x, lo, hi) => Math.min(Math.max(x, lo), Math.max(lo, hi));

// --- layout (pure; unit-tested) --------------------------------------------------------------------

export const rectsIntersect = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** The HUD rectangles callouts must keep clear of, for a viewport { w, h } (plus any extra ones). */
export function reservedZones({ w, h }, extra = []) {
  const narrow = w < 700;
  return [
    { x: 0, y: 0, w: Math.min(320, w), h: 230 },                                   // case board, top-left
    narrow ? { x: 0, y: 0, w, h: 140 } : { x: Math.round(w * 0.1), y: 0, w: Math.round(w * 0.8), h: 140 }, // captions band
    { x: 0, y: Math.max(0, h - 90), w, h: Math.min(90, h) },                       // controls band
    { x: Math.max(0, w - 60), y: 0, w: Math.min(60, w), h: 60 },                   // settings gear
    ...extra,
  ];
}

/**
 * Place callouts next to their anchors without overlap.
 *   items:    [{ id, anchor: {x, y}, w, h, prefer? }]   (anchor = projected object, screen px)
 *   viewport: { w, h };  reserved: [{ x, y, w, h }]
 * Returns, in item order, { id, x, y, w, h, side, leader: {x, y}, anchor } with every rectangle inside the
 * viewport (margin px), clear of `reserved`, of the anchor and of the callouts placed before it. Candidates
 * go around the anchor (the preferred side first); if none is free, the free spot nearest the anchor is
 * used, and only if the viewport is full is the least-overlapping candidate returned (placed: false).
 */
export function layoutCallouts(items, viewport, reserved = [], { margin = 8, gap = 28, pad = 6, step = 6 } = {}) {
  const W = viewport.w;
  const H = viewport.h;
  const inflate = (r) => ({ x: r.x - pad, y: r.y - pad, w: r.w + pad * 2, h: r.h + pad * 2 });
  const pass = (list, packed) => {
    const placed = [];
    const out = [];
    for (const item of list) {
      const w = Math.min(item.w, Math.max(0, W - margin * 2));
      const h = item.h;
      const ax = clamp(item.anchor.x, margin, W - margin);
      const ay = clamp(item.anchor.y, margin, H - margin);
      const blockers = [...reserved, ...placed.map(inflate)];
      const fit = (x, y) => ({ x: clamp(x, margin, W - margin - w), y: clamp(y, margin, H - margin - h), w, h });
      const clearOfAnchor = (r) => !(ax > r.x - 14 && ax < r.x + r.w + 14 && ay > r.y - 14 && ay < r.y + r.h + 14);
      const clear = (r) => !blockers.some((b) => rectsIntersect(r, b));
      const free = (r) => clearOfAnchor(r) && clear(r);
      const sides = ["right", "left", "above", "below"];
      if (item.prefer && sides.includes(item.prefer)) sides.sort((a, b) => (a === item.prefer ? -1 : b === item.prefer ? 1 : 0));
      const candidates = [];
      for (const side of sides) {
        for (const k of [0, -1, 1, -2, 2]) {
          const r = side === "right" ? fit(ax + gap, ay - h / 2 + k * h * 0.55)
            : side === "left" ? fit(ax - gap - w, ay - h / 2 + k * h * 0.55)
              : side === "above" ? fit(ax - w / 2 + k * w * 0.5, ay - gap - h)
                : fit(ax - w / 2 + k * w * 0.5, ay + gap);
          candidates.push({ ...r, side });
        }
      }
      // Next to the anchor if possible; else the free spot nearest to it; a crowded viewport may force a
      // callout over its own anchor (never over another callout or a HUD zone).
      const scan = (accept) => {
        let best = null;
        let bestDistance = Infinity;
        for (let y = margin; y <= H - margin - h; y += step) {
          for (let x = margin; x <= W - margin - w; x += step) {
            const r = { x, y, w, h };
            if (!accept(r)) continue;
            const d = Math.hypot(x + w / 2 - ax, y + h / 2 - ay);
            if (d < bestDistance) { bestDistance = d; best = { ...r, side: null }; }
          }
        }
        if (!best) return null;
        // Slide to the nearer neighbour so the leftover gaps stay in one piece for the callouts still to come.
        const slide = (dir) => {
          let t = 0;
          const ok = (d) => { const y = best.y + dir * d; return y >= margin && y <= H - margin - h && clear({ ...best, y }); };
          while (t < 400 && ok(t + 1)) t += 1;
          return t;
        };
        const [up, down] = [slide(-1), slide(1)];
        best.y += up <= down ? -up : down;
        return best;
      };
      let chosen = packed ? (scan(free) ?? scan(clear)) : (candidates.find(free) ?? scan(free) ?? candidates.find(clear) ?? scan(clear));
      let ok = true;
      if (!chosen) { // the viewport is full: least overlap, reported honestly
        ok = false;
        const cost = (r) => blockers.reduce((sum, b) => sum + (rectsIntersect(r, b)
          ? (Math.min(r.x + r.w, b.x + b.w) - Math.max(r.x, b.x)) * (Math.min(r.y + r.h, b.y + b.h) - Math.max(r.y, b.y)) : 0), 0);
        chosen = candidates.reduce((best, r) => (cost(r) < cost(best) ? r : best), candidates[0]);
      }
      const rect = { x: chosen.x, y: chosen.y, w, h };
      placed.push(rect);
      out.push({
        id: item.id, ...rect, side: chosen.side, placed: ok, anchor: { x: ax, y: ay },
        leader: { x: clamp(ax, rect.x, rect.x + rect.w), y: clamp(ay, rect.y, rect.y + rect.h) },
      });
    }
    return out;
  };
  const greedy = pass(items, false);
  if (greedy.every((r) => r.placed)) return greedy;
  // Crowded (a narrow screen): pack top to bottom instead, and give the results back in item order.
  const order = items.map((item, i) => i).sort((a, b) => items[a].anchor.y - items[b].anchor.y);
  const packedOut = pass(order.map((i) => items[i]), true);
  if (!packedOut.every((r) => r.placed)) return greedy;
  return items.map((item) => packedOut.find((r) => r.id === item.id));
}

// Liang–Barsky: the part of segment a-b inside rect { w, h } at the origin, or null.
function clipLine(a, b, w, h) {
  let t0 = 0;
  let t1 = 1;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  for (const [p, q] of [[-dx, a.x], [dx, w - a.x], [-dy, a.y], [dy, h - a.y]]) {
    if (p === 0) { if (q < 0) return null; continue; }
    const r = q / p;
    if (p < 0) { if (r > t1) return null; if (r > t0) t0 = r; } else { if (r < t0) return null; if (r < t1) t1 = r; }
  }
  return { a: { x: a.x + dx * t0, y: a.y + dy * t0 }, b: { x: a.x + dx * t1, y: a.y + dy * t1 }, cutA: t0 > 0, cutB: t1 < 1 };
}

export function createBhootVision({
  THREE, renderer = null, room = null, hero, camera, container = null, audio = null,
  reducedMotion = false, lowPreset = false, onDone = null, requestCamera = null, playerPaced = false, frameSource = null,
} = {}) {
  if (!THREE || !hero?.objects || !camera) throw new TypeError("createBhootVision needs { THREE, hero, camera }");
  void room; void audio; // the room stays untouched; audio comes from the planner

  const doc = container?.ownerDocument ?? globalThis.document;
  const root = container ?? (() => {
    const el = doc.createElement("div");
    el.id = "vision-layer";
    doc.body.appendChild(el);
    return el;
  })();
  const make = (tag, style = {}, text = null) => {
    const el = doc.createElement(tag);
    Object.assign(el.style, style);
    if (text !== null) el.textContent = text;
    return el;
  };
  const makeSvg = (tag, attrs = {}) => {
    const el = doc.createElementNS(SVG_NS, tag);
    for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, String(value));
    return el;
  };
  // The overlay is redrawn every frame, so a write that changes nothing is skipped (each one makes the browser
  // restyle). Positions are rounded to 0.1 px so a still camera gives still values.
  const r1 = (n) => Math.round(n * 10) / 10;
  const px = (n) => `${r1(n)}px`;
  const setStyle = (el, props) => { for (const key of Object.keys(props)) { const v = String(props[key]); if (el.style[key] !== v) el.style[key] = v; } };
  const setAttr = (el, name, value) => { const v = String(value); if (!el.getAttribute || el.getAttribute(name) !== v) el.setAttribute(name, v); };
  const show = (el, on, display = "block") => { const v = on ? display : "none"; if (el.style.display !== v) el.style.display = v; };

  let low = Boolean(lowPreset);
  let reduced = Boolean(reducedMotion);
  const doneListeners = new Set();
  if (typeof onDone === "function") doneListeners.add(onDone);

  // --- DOM -----------------------------------------------------------------
  const layer = make("div", { position: "absolute", left: "0", top: "0", width: "100%", height: "100%",
    pointerEvents: "none", overflow: "hidden", display: "none" });
  const svg = makeSvg("svg", { width: "100%", height: "100%" });
  Object.assign(svg.style, { position: "absolute", left: "0", top: "0", width: "100%", height: "100%",
    display: low ? "none" : "block" });
  const circle = make("div", { position: "absolute", borderRadius: "50%", boxSizing: "border-box",
    border: "2px solid rgba(120,225,255,0.85)", background: "rgba(40,170,230,0.05)" });
  const ring = make("div", { position: "absolute", left: "8%", top: "8%", width: "84%", height: "84%",
    borderRadius: "50%", boxSizing: "border-box", border: "2px dashed rgba(170,240,255,0.65)" });
  circle.appendChild(ring);
  const labelBox = make("div", { position: "absolute", left: "0", top: "0", width: "100%", height: "100%" });
  for (const el of [svg, circle, labelBox]) el.setAttribute("aria-hidden", "true"); // the strip and status stay readable
  // The highlighted object the player is asked to inspect (player-paced): a clickable pulsing ring.
  const targetRing = make("div", { position: "absolute", display: "none", borderRadius: "50%", boxSizing: "border-box",
    border: "3px solid #ffffff", background: "rgba(126,240,255,0.1)", pointerEvents: "auto", cursor: "pointer" });
  targetRing.setAttribute("aria-hidden", "true");
  const statusBox = make("div", { position: "absolute", width: "1px", height: "1px", overflow: "hidden", clip: "rect(0 0 0 0)" });
  statusBox.setAttribute("role", "status");
  statusBox.setAttribute("aria-live", "polite");
  const chainBox = make("div", { position: "absolute", left: "50%", bottom: `${playerPaced ? STRIP_BOTTOM_PACED : 98}px`, transform: "translateX(-50%)",
    width: "max-content", maxWidth: "calc(100% - 16px)",
    display: "none", flexDirection: "column", alignItems: "center", gap: "6px", font: `14px/1.2 ${FONT}` });
  const legendBox = make("div", { position: "absolute", display: "none", boxSizing: "border-box", padding: "10px 14px",
    font: `14px/1.45 ${FONT}`, color: "#d8fbff", background: "rgba(5,20,30,0.9)",
    border: "1px solid rgba(120,225,255,0.6)", borderLeft: `4px solid ${CYAN}`, borderRadius: "4px" });
  const raw = make("details", { display: "none" });
  raw.hidden = true;
  const rawPre = make("pre");
  raw.appendChild(make("summary", {}, "Raw evidence (extended view)"));
  raw.appendChild(rawPre);
  for (const el of [svg, circle, targetRing, labelBox, chainBox, legendBox, statusBox, raw]) layer.appendChild(el);
  root.appendChild(layer);

  // --- materials -----------------------------------------------------------
  const ghostMat = new THREE.MeshBasicMaterial({ color: 0x5fd8ff, transparent: true, opacity: 0.2,
    depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
  const wireMat = new THREE.MeshBasicMaterial({ color: 0x9ff2ff, wireframe: true, transparent: true, opacity: 0.9 });
  targetRing.addEventListener?.("click", () => { vision.keepFocus = false; inspect(); });
  const swapped = new Map(); // mesh -> { material, wire }
  const swappedObjects = new Set();

  // A very simple spectral ring, used only when effects.js has put no apparition mesh in the scene.
  const marker = new THREE.Mesh(new THREE.TorusGeometry(0.16, 0.01, 8, 32), ghostMat);
  marker.visible = false;
  marker.userData.visionTemp = true;
  marker.raycast = () => {};
  const markerWire = new THREE.Mesh(marker.geometry, wireMat);
  markerWire.raycast = () => {};
  marker.add(markerWire);
  (hero.group ?? hero.objects.guestbook.parent).add(marker);

  const eligible = (mesh) => mesh.isMesh && !mesh.userData.hit && !mesh.userData.decal
    && !mesh.userData.overlay && !mesh.userData.visionTemp;

  function swapIn(name) {
    const object = hero.objects[name];
    if (!object || swappedObjects.has(name)) return;
    swappedObjects.add(name);
    object.traverse((mesh) => {
      if (!eligible(mesh)) return;
      const entry = { material: mesh.material, wire: null };
      if (low) {
        mesh.material = wireMat;
      } else {
        mesh.material = ghostMat;
        entry.wire = new THREE.Mesh(mesh.geometry, wireMat);
        entry.wire.userData.visionTemp = true;
        entry.wire.raycast = () => {};
        mesh.add(entry.wire);
      }
      swapped.set(mesh, entry);
    });
  }
  function swapOut(name) {
    const object = hero.objects[name];
    if (!object || !swappedObjects.delete(name)) return;
    for (const [mesh, entry] of [...swapped]) {
      let inside = false;
      for (let node = mesh; node; node = node.parent) if (node === object) { inside = true; break; }
      if (!inside) continue;
      mesh.material = entry.material;
      if (entry.wire) mesh.remove(entry.wire);
      swapped.delete(mesh);
    }
  }
  const swapOutAll = () => { for (const name of [...swappedObjects]) swapOut(name); };

  // --- state ---------------------------------------------------------------
  const v = new THREE.Vector3();
  const vision = {
    active: false, lastState: null, data: null, shown: [], notes: [], reveal: null, legend: false,
    cur: null, goal: null, start: null, restLocal: null, restScale: 1, restRing: 0, time: 0,
    focusKey: null, returning: false, segments: [], callouts: [], current: -1,
    done: new Set(), missingIdx: new Set(), revealed: new Set(), lastCamera: null,
    narrow: null, apparition: null, stripRect: null, tag: null,
    waiting: null, quick: false, repulse: 0, stripH: 0, stripW: 0, keepFocus: false,
    strip: { bottom: STRIP_BOTTOM_PACED, pos: "center" }, stripAt: -1,
    ladder: [], whatIf: null, panelSide: "right", panelAt: -1, panelH: 0,
  };
  const lensNode = hero.objects.lensRaise;
  const ringNode = hero.objects.lensInnerRing;

  const worldOf = (name) => hero.objects[name]?.getWorldPosition(new THREE.Vector3()) ?? new THREE.Vector3();
  function locateApparition() {
    let found = null;
    renderer?.scene?.traverse?.((o) => {
      if (!found && (o.userData?.apparition || o.name === "apparition") && !o.userData?.visionTemp) found = o;
    });
    const spot = new THREE.Vector3(...APPARITION_SPOT);
    let height = 1.7;
    if (found) {
      const box = new THREE.Box3().setFromObject(found);
      const dims = box.getSize(new THREE.Vector3());
      if (!box.isEmpty() && dims.y > 0.2 && dims.y < 4) { box.getCenter(spot); height = dims.y; }
    }
    vision.apparition = { centre: spot, height, external: Boolean(found) };
  }
  /** The world point a chain node refers to. */
  function anchorWorld(key) {
    if (key === "record1") return worldOf(hero.objects.pageLeft ? "pageLeft" : "guestbook");
    if (key === "record2") return worldOf(hero.objects.pageRight ? "pageRight" : "guestbook");
    if (key === "apparition") return (vision.apparition ?? (locateApparition(), vision.apparition)).centre.clone();
    return worldOf(key);
  }
  const size = () => ({
    w: container?.clientWidth || renderer?.domElement?.clientWidth || 1280,
    h: container?.clientHeight || renderer?.domElement?.clientHeight || 720,
  });
  const nearPlane = () => (camera.near ?? 0.05) * 2;
  function camSpace(point) { return point.clone().applyMatrix4(camera.matrixWorldInverse); }
  function toScreen(c, w, h) { v.copy(c).applyMatrix4(camera.projectionMatrix); return { x: (v.x * 0.5 + 0.5) * w, y: (-v.y * 0.5 + 0.5) * h }; }
  /** Screen position of a world point; `front` says it is in front of the camera and inside the viewport. */
  function project(point) {
    const { w, h } = size();
    const c = camSpace(point);
    const p = toScreen(c, w, h);
    const front = c.z < -nearPlane();
    return { x: p.x, y: p.y, front, visible: front && p.x >= 0 && p.x <= w && p.y >= 0 && p.y <= h };
  }
  /** Screen segment between two world points, cut at the near plane and at the viewport edge (or null). */
  function screenSegment(pa, pb) {
    const { w, h } = size();
    const ca = camSpace(pa);
    const cb = camSpace(pb);
    const zn = -nearPlane();
    const inA = ca.z < zn;
    const inB = cb.z < zn;
    if (!inA && !inB) return null;
    const a = inA ? ca : ca.clone().lerp(cb, (zn - ca.z) / (cb.z - ca.z));
    const b = inB ? cb : cb.clone().lerp(ca, (zn - cb.z) / (ca.z - cb.z));
    const clipped = clipLine(toScreen(a, w, h), toScreen(b, w, h), w, h);
    if (!clipped) return null;
    return { ...clipped, cutA: clipped.cutA || !inA, cutB: clipped.cutB || !inB };
  }

  // --- lens -----------------------------------------------------------------
  function beginLens() {
    if (vision.active) return;
    if (vision.returning) restoreLens();
    vision.active = true;
    vision.returning = false;
    layer.style.display = "block";
    lensNode.updateWorldMatrix(true, false);
    vision.restLocal = lensNode.position.clone();
    vision.restScale = lensNode.scale.x;
    vision.restRing = ringNode ? ringNode.rotation.y : 0;
    vision.cur = lensNode.getWorldPosition(new THREE.Vector3());
    vision.start = vision.cur.clone();
    vision.goal = vision.cur.clone().add(new THREE.Vector3(0, 0.25, 0.1));
    vision.time = 0;
    startLoop();
  }
  function placeLens() {
    const parent = lensNode.parent;
    parent.updateWorldMatrix(true, false);
    lensNode.position.copy(parent.worldToLocal(vision.cur.clone()));
  }
  function endLens(immediate) {
    if (!vision.active) return;
    swapOutAll();
    marker.visible = false;
    layer.style.display = "none";
    clearOverlay();
    vision.data = null;
    vision.legend = false;
    vision.reveal = null;
    vision.active = false;
    if (immediate || reduced) restoreLens();
    else {
      vision.returning = true;
      vision.goal = vision.start.clone();
    }
  }
  function restoreLens() {
    if (vision.restLocal) lensNode.position.copy(vision.restLocal);
    lensNode.scale.setScalar(vision.restScale);
    if (ringNode) ringNode.rotation.y = vision.restRing;
    vision.returning = false;
    vision.restLocal = null;
    stopLoop();
  }
  function clearOverlay() {
    for (const parent of [svg, labelBox, chainBox, legendBox]) for (const child of [...parent.children ?? []]) parent.removeChild(child);
    show(legendBox, false);
    Object.assign(vision, { ladder: [], whatIf: null, panelH: 0, panelAt: -1 });
    show(chainBox, false);
    show(targetRing, false);
    statusBox.textContent = "";
    Object.assign(vision, { callouts: [], segments: [], shown: [], notes: [], current: -1, tag: null, apparition: null,
      stripRect: null, narrow: null, waiting: null, quick: false, repulse: 0, stripH: 0 });
    vision.done.clear();
    vision.missingIdx.clear();
    vision.revealed.clear();
  }

  // --- reveal content (values from the BHOOT_VISION_ACTIVATED event only) ---------
  // Line 1: what happened, in plain words. Line 2: the technical meaning, with the real value.
  function describe(index, label) {
    const data = vision.data ?? {};
    const entryOf = (slip) => (data.entries ?? []).find((row) => row.slip === slip);
    const id = hashRef(label.eventId);
    const key = NODE_KEYS[index] ?? "apparition";
    const slip = label.slip ?? NOT_IN_RECORD;
    const record = hashRef(label.receipt ?? entryOf(label.slip)?.receipt);
    switch (index) {
      case 0: return { key, lines: ["Your signature was saved.", `Slip ${slip} = the operation's ID · request, event ${id}`] };
      case 1: return { key, lines: ["The guestbook kept it.", `Entry ${record} saved (committed to the database)`] };
      case 2: return { key, lines: ["The confirmation never reached you.",
        `The server's reply was withheld, event ${id} — saved ≠ confirmed`] };
      case 3: return { key, lines: ["A fresh slip means a different operation.", `Slip ${slip} · a new operation ID for the same stay`] };
      case 4: return { key, lines: ["The second operation made a second record.", `Entry ${record} saved`] };
      default: {
        const [, b] = label.slips ?? [];
        const [, rb] = label.receipts ?? [];
        return { key, lines: ["That extra record is the second guest.",
          `SECOND GUEST = record ${hashRef(rb)} (slip ${b ?? NOT_IN_RECORD}) — it never arrived, it's only a record`] };
      }
    }
  }

  // --- the story panel: ladder + legend ---------------------------------------------------------
  function addLadder(index, lines) {
    const slot = LADDER_OF_STEP[index];
    let row = vision.ladder.find((r) => r.slot === slot);
    if (!row) {
      row = { slot, mark: LADDER[slot].mark, text: LADDER[slot].text, small: [] };
      vision.ladder.push(row);
    }
    if (lines[1]) row.small.push(lines[1]);
    vision.newest = slot;
    renderPanel();
  }
  function renderPanel() {
    for (const child of [...legendBox.children ?? []]) legendBox.removeChild(child);
    if (!panelOn()) { show(legendBox, false); return; }
    const { w } = size();
    const narrow = w < 700;
    legendBox.setAttribute("role", "group");
    legendBox.setAttribute("aria-label", "What happened, step by step");
    legendBox.appendChild(make("div", { font: `700 11px/1.2 ${FONT}`, letterSpacing: "0.14em", color: CYAN, marginBottom: "5px" }, "WHAT HAPPENED"));
    vision.ladder.forEach((row, i) => {
      const newest = row.slot === vision.newest;
      const line = make("div", { display: "flex", gap: "8px", alignItems: "flex-start", marginTop: i ? "5px" : "0",
        marginLeft: narrow ? "0" : `${row.slot * 8}px`, opacity: newest || vision.legend ? "1" : "0.88" });
      line.setAttribute("data-step", String(row.slot + 1));
      line.appendChild(make("div", { flex: "0 0 20px", height: "20px", borderRadius: "10px", textAlign: "center", font: `700 13px/20px ${FONT}`,
        color: "#031018", background: row.slot === 1 ? AMBER : row.slot === 4 ? VIOLET : CYAN }, row.mark));
      const body = make("div", { flex: "1 1 auto", minWidth: "0" });
      body.appendChild(make("div", { font: `700 14px/1.25 ${FONT}`, color: "#ffffff" }, row.text));
      if (row.small.length && (!narrow || newest)) {
        body.appendChild(make("div", { font: `11.5px/1.3 ${FONT}`, color: "#a9d9e4", marginTop: "1px" }, row.small.join(" · ")));
      }
      line.appendChild(body);
      legendBox.appendChild(line);
    });
    if (vision.legend) {
      const grid = make("div", { display: "grid", gridTemplateColumns: "1fr 1fr", gap: "2px 10px", marginTop: "8px", paddingTop: "6px",
        borderTop: "1px solid rgba(120,225,255,0.35)", font: `11.5px/1.3 ${FONT}`, color: "#d8fbff" });
      LEGEND.slice(0, 4).forEach((text) => grid.appendChild(make("div", {}, text)));
      legendBox.appendChild(grid);
      legendBox.appendChild(make("div", { marginTop: "5px", color: CYAN, fontWeight: "700", font: `700 12.5px/1.3 ${FONT}` }, LEGEND[4]));
    }
    show(legendBox, true);
  }

  // --- callouts -----------------------------------------------------------------
  const calloutWidth = (w) => Math.min(280, w - 16);
  function estimateHeight(lines, width) {
    const perLine = Math.max(12, Math.floor((width - 26) / 7.4));
    return 18 + lines.reduce((sum, text, i) => sum + Math.ceil(text.length / perLine) * (i === 0 ? 20 : 19), 0);
  }
  function addCallout({ id, key, lines, accent = CYAN, note = false, tag = false, hint = false }) {
    const el = make("div", { position: "absolute", left: "0px", top: "0px", boxSizing: "border-box",
      padding: tag ? "5px 9px" : "8px 10px", font: `14px/1.35 ${FONT}`, color: "#d8fbff",
      background: "rgba(4,22,34,0.92)", border: "1px solid rgba(120,225,255,0.7)", borderLeft: `4px solid ${accent}`,
      borderRadius: "4px", textShadow: "none" });
    const textEls = lines.map((text, i) => el.appendChild(make("div", i === 0 && !tag
      ? { fontWeight: "700", fontSize: "15px", color: "#ffffff" } : { marginTop: i ? "2px" : "0" }, text)));
    labelBox.appendChild(el);
    const leader = makeSvg("line", { stroke: "#ffffff", "stroke-width": 1.2, opacity: 0.6, "stroke-linecap": "round" });
    svg.appendChild(leader);
    const callout = { id, el, textEls, key, lines, note, tag, hint, leader, w: 0, h: 0, sizedFor: 0, prefer: null, accent };
    vision.callouts.push(callout);
    return callout;
  }
  function removeCallouts(test) {
    vision.callouts = vision.callouts.filter((c) => {
      if (!test(c)) return true;
      c.el.parentNode?.removeChild(c.el);
      c.leader.parentNode?.removeChild(c.leader);
      return false;
    });
  }
  function measure(c, w) {
    if (c.sizedFor === w) return;
    c.sizedFor = w;
    c.w = c.tag ? Math.min(280, w - 16, Math.ceil(c.lines[0].length * 7.6 + 30)) : calloutWidth(w);
    c.el.style.width = `${c.w}px`;
    c.h = c.el.offsetHeight || estimateHeight(c.lines, c.w);
  }
  // The HUD that is really on screen (case board, captions, action buttons, skip, gear), read every 0.25 s.
  let hudCache = { at: -1, rects: [] };
  function hudRects() {
    if (!doc.querySelectorAll || vision.time - hudCache.at < 0.25) return hudCache.rects;
    const rects = [];
    for (const el of doc.querySelectorAll("#guide, #captions, #subtitles, #accessible-layer button, #accessible-layer summary, #skip-presentation, #settings-toggle")) {
      const r = el.hidden ? null : el.getBoundingClientRect?.();
      if (r && r.width >= 4 && r.height >= 4) rects.push({ x: r.left, y: r.top, w: r.width, h: r.height });
    }
    hudCache = { at: vision.time, rects };
    return rects;
  }
  const overlapArea = (a, b) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x))
    * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  function stripBox(w, h, place) {
    const sw = Math.min(vision.stripW || 720, w - 16);
    const sh = Math.max(w < 560 ? 76 : 44, vision.stripH);
    const x = place.pos === "left" ? 8 : place.pos === "right" ? w - 8 - sw : Math.round((w - sw) / 2);
    return { x, y: h - place.bottom - sh, w: sw, h: sh };
  }
  const stripRectFor = (w, h) => (playerPaced ? stripBox(w, h, vision.strip)
    : (() => { const sw = Math.min(720, w - 16); const sh = w < 560 ? 76 : 44; return { x: Math.round((w - sw) / 2), y: h - 98 - sh, w: sw, h: sh }; })());
  // Player-paced: the strip sits at the bottom, moving sideways or up when the HUD or the target ring is there.
  function placeStrip(w, h, ringRect) {
    if (!playerPaced || vision.time - vision.stripAt < 0.25) return;
    vision.stripAt = vision.time;
    const huds = panelOn() && w >= 700 ? [...hudRects(), legendRectFor(w, h)] : hudRects(); // the story panel counts too: the strip must not hide under it
    const sh = Math.max(w < 560 ? 76 : 44, vision.stripH);
    const bottoms = [STRIP_BOTTOM_PACED, ...huds.filter((r) => r.y > h * 0.4).map((r) => Math.round(h - r.y + 8)),
      ...(ringRect ? [Math.round(h - ringRect.y + 8), Math.round(h - ringRect.y - ringRect.h - 8 - sh)] : [])]
      .filter((b) => b >= STRIP_BOTTOM_PACED);
    const score = (place) => {
      const r = stripBox(w, h, place);
      return 1000 * huds.reduce((sum, q) => sum + overlapArea(r, q), 0) + 100 * (ringRect ? overlapArea(r, ringRect) : 0)
        + (place.bottom - STRIP_BOTTOM_PACED) * 40 + (place.pos === "center" ? 0 : 400) + (r.y < h * 0.35 ? 1e9 : 0);
    };
    let best = vision.strip;
    let bestScore = score(best);
    for (const bottom of bottoms) {
      for (const pos of ["center", "left", "right"]) {
        const candidate = { bottom, pos };
        const value = score(candidate);
        if (value + 2000 < bestScore) { best = candidate; bestScore = value; }
      }
    }
    vision.strip = best;
    setStyle(chainBox, { bottom: `${best.bottom}px`,
      left: best.pos === "left" ? "8px" : best.pos === "right" ? "auto" : "50%", right: best.pos === "right" ? "8px" : "auto",
      transform: best.pos === "center" ? "translateX(-50%)" : "none" });
  }
  // The story panel (the five-line ladder, then the legend): on the right under the caption band, or on the left under the
  // case board when objects sit on the right. Narrow screens: full width just below the lowest HUD control.
  const panelOn = () => vision.ladder.length > 0 || vision.legend;
  const panelBox = (w, h, side) => {
    const ph = vision.panelH || 200;
    if (w < 700) {
      const lowest = hudRects().filter((r) => r.y < h * 0.6).reduce((m, r) => Math.max(m, r.y + r.h), 228);
      return { x: 8, y: Math.round(lowest + 8), w: w - 16, h: ph };
    }
    return side === "left" ? { x: 8, y: 240, w: 300, h: ph } : { x: w - 316, y: 150, w: 300, h: ph };
  };
  const legendRectFor = (w, h) => panelBox(w, h, vision.panelSide);
  /** Pick the side whose rectangle covers fewer of the projected objects; keep the current side unless it covers one. */
  function chooseSide(w, h) {
    if (w < 700 || vision.time - vision.panelAt < 0.4) return;
    vision.panelAt = vision.time;
    const points = ["slip1", "record1", "bell", "slip2", "record2", "apparition"].map((key) => project(anchorWorld(key)))
      .filter((p) => p.visible);
    const covered = (side) => { const r = panelBox(w, h, side); return points.filter((p) => p.x > r.x - 36 && p.x < r.x + r.w + 36 && p.y > r.y - 30 && p.y < r.y + r.h + 30).length; };
    const other = vision.panelSide === "right" ? "left" : "right";
    if (covered(vision.panelSide) > covered(other)) vision.panelSide = other;
  }

  // --- case chain strip -----------------------------------------------------------
  function chip(text, kind) {
    const styles = {
      done: { color: "#bff6ff", background: "rgba(8,40,56,0.9)", border: "1px solid rgba(120,225,255,0.55)", opacity: "0.95" },
      current: { color: "#031018", background: "#7ef0ff", border: "1px solid #ffffff", fontWeight: "700",
        boxShadow: reduced || low ? "none" : "0 0 14px rgba(95,216,255,0.8)" },
      future: { color: "#8fb7c2", background: "rgba(4,22,34,0.7)", border: "1px dashed rgba(120,225,255,0.35)", opacity: "0.6" },
      missing: { color: AMBER, background: "rgba(40,22,6,0.9)", border: `1px solid ${AMBER}` },
    };
    return make("div", { display: "inline-flex", alignItems: "center", justifyContent: "center", boxSizing: "border-box",
      height: "34px", minWidth: "34px", padding: "0 10px", borderRadius: "17px", whiteSpace: "nowrap",
      font: `14px/1 ${FONT}`, ...styles[kind] }, text);
  }
  function button(className, text, primary, onClick) {
    const b = make("button", { pointerEvents: "auto", cursor: "pointer", minHeight: "44px", padding: "0 18px", borderRadius: "22px",
      boxSizing: "border-box", font: `700 14px/1.2 ${FONT}`,
      ...(primary ? { color: "#031018", background: CYAN, border: "2px solid #ffffff" }
        : { color: "#d8fbff", background: "rgba(4,22,34,0.92)", border: "1px solid rgba(120,225,255,0.7)" }) }, text);
    b.className = className;
    b.type = "button";
    b.addEventListener?.("click", () => { vision.keepFocus = true; onClick(); });
    return b;
  }
  // Player-paced controls: the native-button alternative to clicking the object, and the quick tour.
  function controlsRow() {
    const canTour = !vision.quick && !vision.legend && vision.current >= 0 && (vision.waiting || vision.reveal);
    if (!vision.waiting && !canTour) return null;
    const row = make("div", { display: "flex", alignItems: "center", justifyContent: "center", gap: "8px", flexWrap: "wrap", minHeight: "44px" });
    let inspectButton = null;
    if (vision.waiting) {
      inspectButton = row.appendChild(button("bv-inspect", `Inspect: ${vision.waiting.phrase}`, true, () => inspect()));
    }
    if (canTour) row.appendChild(button("bv-quicktour", "Quick tour", false, () => quickTour()));
    if (inspectButton && vision.keepFocus) { vision.keepFocus = false; inspectButton.focus?.(); }
    return row;
  }
  function renderChain() {
    for (const child of [...chainBox.children ?? []]) chainBox.removeChild(child);
    const { w } = size();
    const narrow = w < 560;
    vision.narrow = narrow;
    const row = make("div", { display: "flex", alignItems: "center", justifyContent: "center", gap: "4px" });
    T14_LABELS.forEach((name, i) => {
      const missing = vision.missingIdx.has(i);
      const kind = missing ? "missing" : vision.done.has(i) ? "done" : i === vision.current ? "current" : "future";
      const text = kind === "done" ? `✓ ${i + 1}` : kind === "missing" ? `✕ ${i + 1}`
        : kind === "current" && !narrow ? `${i + 1}  ${name}` : `${i + 1}`;
      if (i) row.appendChild(make("div", { width: "6px", height: "2px", background: "rgba(120,225,255,0.4)" }));
      row.appendChild(chip(text, kind));
    });
    chainBox.appendChild(row);
    let height = 34;
    if (narrow && vision.current >= 0 && !vision.done.has(vision.current)) {
      chainBox.appendChild(make("div", { padding: "5px 12px", borderRadius: "4px", font: `700 14px/1.2 ${FONT}`, color: "#031018",
        background: CYAN }, T14_LABELS[vision.current]));
      height += 34;
    }
    const controls = playerPaced ? controlsRow() : null;
    if (controls) { chainBox.appendChild(controls); height += 50; }
    vision.stripH = controls ? height : 0;
    show(chainBox, true, "flex");
  }

  // --- path ------------------------------------------------------------------------
  function addSegment(index, [from, to, kind]) {
    const color = kind === "broken" ? RED : kind === "thread" ? VIOLET : CYAN;
    const dash = kind === "broken" ? "8 6" : kind === "thread" ? "1 7" : "";
    const seg = { index, from, to, kind, color, p: 0 };
    seg.line = makeSvg("line", { stroke: color, "stroke-linecap": "round", "stroke-dasharray": dash });
    svg.appendChild(seg.line);
    if (kind === "broken") {
      seg.tail = makeSvg("line", { stroke: color, "stroke-width": 1.5, "stroke-dasharray": "2 8", "stroke-linecap": "round", opacity: 0.35 });
      seg.cross = makeSvg("path", { stroke: "#ffffff", "stroke-width": 2.5, "stroke-linecap": "round", fill: "none" });
      svg.appendChild(seg.tail);
      svg.appendChild(seg.cross);
    }
    seg.pulse = makeSvg("circle", { r: 5, fill: "#ffffff" });
    svg.appendChild(seg.pulse);
    vision.segments.push(seg);
  }
  const lerp2 = (a, b, t) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
  function placeSegment(seg) {
    const s = screenSegment(anchorWorld(seg.from), anchorWorld(seg.to));
    const els = [seg.line, seg.tail, seg.cross, seg.pulse].filter(Boolean);
    seg.screen = s;
    if (!s) { for (const el of els) show(el, false); return; }
    const current = seg.index === vision.current && !vision.done.has(seg.index);
    const cut = seg.kind === "broken" ? BREAK_AT : 1;
    const end = lerp2(s.a, s.b, seg.p * cut);
    show(seg.line, true);
    setAttr(seg.line, "x1", r1(s.a.x));
    setAttr(seg.line, "y1", r1(s.a.y));
    setAttr(seg.line, "x2", r1(end.x));
    setAttr(seg.line, "y2", r1(end.y));
    setAttr(seg.line, "stroke-width", current ? 2.5 : 1.5);
    setAttr(seg.line, "opacity", current ? 0.95 : 0.42);
    if (seg.kind === "broken") {
      const done = seg.p >= 1;
      show(seg.cross, done);
      show(seg.tail, done);
      if (done) {
        const c = lerp2(s.a, s.b, BREAK_AT + 0.03);
        setAttr(seg.cross, "d", `M${c.x - 7} ${c.y - 7}L${c.x + 7} ${c.y + 7}M${c.x + 7} ${c.y - 7}L${c.x - 7} ${c.y + 7}`);
        setAttr(seg.cross, "opacity", current ? 1 : 0.6);
        const t0 = lerp2(s.a, s.b, BREAK_AT + 0.1);
        setAttr(seg.tail, "x1", r1(t0.x));
        setAttr(seg.tail, "y1", r1(t0.y));
        setAttr(seg.tail, "x2", r1(s.b.x));
        setAttr(seg.tail, "y2", r1(s.b.y));
      }
    }
    const pulsing = current && !reduced && seg.p > 0.05;
    show(seg.pulse, pulsing);
    if (pulsing) {
      const at = lerp2(s.a, s.b, ((vision.time * 0.6) % 1) * seg.p * cut);
      setAttr(seg.pulse, "cx", r1(at.x));
      setAttr(seg.pulse, "cy", r1(at.y));
    }
  }

  function requestFor(name) {
    if (typeof requestCamera !== "function" || vision.lastCamera === name) return;
    vision.lastCamera = name;
    requestCamera(name);
  }

  // Point the lens, camera and chain at a label's object (both modes).
  function focusLabel(label) {
    const index = label.index;
    requestFor(CAMERA_FOR[index] ?? "BHOOT_VISION_WIDE");
    vision.current = index;
    vision.focusKey = NODE_KEYS[index] ?? "apparition";
    if (index === 5) {
      locateApparition();
      marker.visible = !vision.apparition.external;
    }
  }
  // The label's discovery: callout, path segment, spectral swap. Ends with onDone('t14-label').
  function playReveal(label, paced) {
    const { key, lines } = describe(label.index, label);
    const index = label.index;
    if (SWAP_OF[key]) vision.revealed.add(SWAP_OF[key]);
    removeCallouts((c) => !c.note);
    vision.tag = null;
    addCallout({ id: `step-${index}`, key, lines });
    statusBox.textContent = lines.join(". ");
    vision.shown.push({ index, label: label.label, lines: lines.slice() });
    addLadder(index, lines);
    if (index === 5) {
      const receipt = hashRef(label.receipts?.[1]);
      vision.tag = addCallout({ id: "tag-guestbook", key: "record2", lines: [`to guestbook: record ${receipt}`], accent: VIOLET, tag: true });
      show(vision.tag.el, false);
    }
    if (SEGMENTS[index] && vision.shown.some((s) => s.index === index - 1)) addSegment(index, SEGMENTS[index]);
    const last = index === 5;
    const dur = paced ? (reduced ? PACED_SECONDS_REDUCED : last ? PACED_SECONDS_LAST : PACED_SECONDS)
      : (reduced ? REVEAL_SECONDS_REDUCED : last ? REVEAL_SECONDS_LAST : REVEAL_SECONDS);
    vision.reveal = { index, t: 0, dur };
    renderChain();
    startLoop();
  }
  // The director moved on (Skip) before the player inspected the previous step: show it as seen, silently.
  function settleStale() {
    const old = vision.waiting;
    vision.waiting = null;
    show(targetRing, false);
    removeCallouts((c) => c.hint);
    if (old) { playReveal(old.label, true); vision.reveal = null; vision.done.add(old.index); }
    if (vision.reveal) { vision.done.add(vision.reveal.index); vision.reveal = null; }
    for (const seg of vision.segments) seg.p = 1;
  }
  function revealLabel(label, forceTimed = false) {
    if (vision.waiting || vision.reveal) settleStale();
    focusLabel(label);
    if (!playerPaced || vision.quick || forceTimed) { playReveal(label, false); return; }
    // Player-paced: show the target and wait for the inspection. The previous discovery stays readable.
    removeCallouts((c) => c.hint);
    const index = label.index;
    vision.waiting = { index, label, key: vision.focusKey, objectName: TARGET_OBJECT[index], phrase: TARGET_PHRASE[index] };
    addCallout({ id: `hint-${index}`, key: vision.focusKey, lines: [`Inspect ${TARGET_PHRASE[index]}`], accent: AMBER, tag: true, hint: true });
    statusBox.textContent = `Next: inspect ${TARGET_PHRASE[index]}. Press the Inspect button, or select the highlighted object.`;
    renderChain();
    startLoop();
  }
  /** The player inspects the highlighted object (button, click or skip). True when a step was waiting. */
  function inspect() {
    const waiting = vision.waiting;
    if (!waiting) return false;
    vision.waiting = null;
    show(targetRing, false);
    removeCallouts((c) => c.hint);
    playReveal(waiting.label, true);
    return true;
  }
  function quickTour() {
    if (!playerPaced || vision.quick || !vision.active) return false;
    vision.quick = true;
    if (!inspect()) renderChain();
    return true;
  }
  function finishReveal() {
    const reveal = vision.reveal;
    if (!reveal) return;
    vision.reveal = null;
    vision.done.add(reveal.index);
    for (const s of vision.segments) s.p = 1;
    if (vision.tag) { removeCallouts((c) => c === vision.tag); vision.tag = null; }
    if (reveal.index === 5 || vision.lastCamera === "MIRROR") requestFor("BHOOT_VISION_WIDE");
    renderChain();
    for (const fn of [...doneListeners]) fn("t14-label");
  }

  /** Screen position of the waiting target, and the radius that counts as a click on it. */
  function targetScreen() {
    const waiting = vision.waiting;
    if (!waiting) return null;
    camera.updateMatrixWorld();
    const { w, h } = size();
    const p = project(anchorWorld(waiting.key));
    let radius = RING_RADIUS;
    if (waiting.key === "apparition" && vision.apparition) {
      const half = new THREE.Vector3(0, vision.apparition.height / 2, 0);
      const top = project(vision.apparition.centre.clone().add(half));
      const bottom = project(vision.apparition.centre.clone().sub(half));
      radius = clamp(Math.abs(bottom.y - top.y) * 0.3, RING_RADIUS, 0.3 * Math.min(w, h));
    }
    return { x: p.x, y: p.y, front: p.front, radius };
  }
  /** A click at (clientX, clientY): true when it hit the waiting target (the step is inspected). */
  function inspectAt(clientX, clientY) {
    if (!vision.waiting) return false;
    const rect = container?.getBoundingClientRect?.() ?? { left: 0, top: 0 };
    const x = clientX - (rect.left || 0);
    const y = clientY - (rect.top || 0);
    const target = targetScreen();
    let hit = target.front && Math.hypot(x - target.x, y - target.y) <= Math.max(HIT_RADIUS, target.radius);
    const object = hero.objects[vision.waiting.objectName];
    if (!hit && object) {
      const { w, h } = size();
      const ray = new THREE.Raycaster();
      ray.setFromCamera({ x: (x / w) * 2 - 1, y: -(y / h) * 2 + 1 }, camera);
      hit = ray.intersectObject(object, true).length > 0;
    }
    if (hit) return inspect();
    vision.repulse = 1; // a gentle re-pulse of the target; nothing else happens
    return false;
  }

  // --- per-frame update -------------------------------------------------------
  function update(dt = 1 / 60) {
    if (!vision.active && !vision.returning) return;
    vision.time += dt;
    const rate = reduced ? 1000 : 5;
    if (vision.active) {
      const key = vision.focusKey;
      const base = key ? anchorWorld(key === "apparition" ? "record2" : key) : vision.start.clone().add(new THREE.Vector3(0, 0.25, 0.1));
      vision.goal = base.add(new THREE.Vector3(0, key ? 0.14 : 0, key ? 0.03 : 0));
    }
    vision.cur.lerp(vision.goal, damp(rate, dt));
    placeLens();
    const scale = vision.active ? 1.3 : vision.restScale;
    lensNode.scale.setScalar(lensNode.scale.x + (scale - lensNode.scale.x) * damp(rate, dt));
    if (ringNode && !reduced) ringNode.rotation.y += dt * 1.6;
    if (vision.returning && vision.cur.distanceTo(vision.goal) < 2e-3) { restoreLens(); return; }
    if (!vision.active) return;

    camera.updateMatrixWorld();
    const { w, h } = size();
    if (vision.narrow !== null && vision.narrow !== (w < 560)) { renderChain(); renderPanel(); }
    if (playerPaced && chainBox.offsetHeight) { vision.stripH = chainBox.offsetHeight; vision.stripW = chainBox.offsetWidth; }

    // the lens circle: over the lens, or around the apparition while it is the current node
    const lens = project(vision.cur);
    const lensRadius = Math.max(70, 0.2 * Math.min(w, h));
    let centre = lens;
    let radius = lensRadius;
    if (vision.current === 5 && vision.apparition) {
      const top = project(vision.apparition.centre.clone().add(new THREE.Vector3(0, vision.apparition.height / 2, 0)));
      const bottom = project(vision.apparition.centre.clone().add(new THREE.Vector3(0, -vision.apparition.height / 2, 0)));
      const at = project(vision.apparition.centre);
      if (at.front) { centre = at; radius = clamp(Math.abs(bottom.y - top.y) * 0.3, 70, 0.3 * Math.min(w, h)); }
    }
    show(circle, centre.front && !vision.waiting);
    setStyle(circle, { left: px(centre.x - radius), top: px(centre.y - radius), width: px(radius * 2), height: px(radius * 2) });
    const pulse = reduced || low ? 0.5 : 0.5 + 0.5 * Math.sin(vision.time * 3);
    // The glow and the ring turn smoothly, but in whole-pixel and half-degree steps: a style write per frame for a change nobody can see is wasted work.
    setStyle(circle, { boxShadow: low ? "none" : `0 0 ${Math.round(12 + 12 * pulse)}px rgba(95,216,255,0.55), inset 0 0 ${Math.round(16 + 10 * pulse)}px rgba(95,216,255,0.35)` });
    if (!reduced) setStyle(ring, { transform: `rotate(${Math.round(((vision.time * 40) % 360) * 2) / 2}deg)` });

    for (const name of LISTED) {
      const p = project(worldOf(name));
      const inside = (!vision.waiting && lens.front && Math.hypot(p.x - lens.x, p.y - lens.y) <= lensRadius) || vision.revealed.has(name);
      if (inside) swapIn(name); else swapOut(name);
    }
    if (marker.visible) {
      const p = hero.group.worldToLocal(vision.apparition.centre.clone());
      marker.position.set(p.x, p.y + (reduced ? 0 : 0.01 * Math.sin(vision.time * 2)), p.z);
      marker.rotation.y = -Math.PI / 2;
    }

    const reveal = vision.reveal;
    if (reveal) {
      reveal.t += dt;
      const progress = Math.min(1, reveal.t / (reveal.dur * 0.35));
      for (const s of vision.segments) if (s.p < 1) s.p = Math.max(s.p, reduced ? 1 : progress);
    }
    for (const seg of vision.segments) placeSegment(seg);

    // the target ring (player-paced): a restrained pulse on the object to inspect; a missed click pulses it harder
    let ringRect = null;
    const target = targetScreen();
    vision.repulse = Math.max(0, vision.repulse - dt * 2);
    if (target) {
      const visible = target.front && target.x >= -target.radius && target.x <= w + target.radius && target.y >= -target.radius && target.y <= h + target.radius;
      show(targetRing, visible);
      const beat = reduced ? 0 : 0.5 + 0.5 * Math.sin(vision.time * 3);
      const r = target.radius * (1 + 0.06 * beat + 0.25 * vision.repulse);
      setStyle(targetRing, { left: px(target.x - r), top: px(target.y - r), width: px(r * 2), height: px(r * 2),
        boxShadow: low ? "none" : `0 0 ${Math.round(10 + 12 * beat + 20 * vision.repulse)}px rgba(126,240,255,${Math.round((0.5 + 0.3 * vision.repulse) * 100) / 100}), inset 0 0 12px rgba(126,240,255,0.35)` });
      if (visible) ringRect = { x: target.x - target.radius - 4, y: target.y - target.radius - 4, w: target.radius * 2 + 8, h: target.radius * 2 + 8 };
    }

    placeStrip(w, h, ringRect);

    // edge tag: the thread to the guestbook entry leaves the picture while the mirror is framed
    if (vision.tag) {
      const seg = vision.segments.find((s) => s.kind === "thread");
      const cut = Boolean(seg?.screen?.cutA);
      show(vision.tag.el, cut);
      if (cut) {
        const s = seg.screen.a;
        const arrow = s.x <= 1 ? "◂" : s.x >= w - 1 ? "▸" : s.y <= 1 ? "▴" : "▾";
        vision.tag.textEls[0].textContent = `${arrow} ${vision.tag.lines[0]}`;
        vision.tag.edge = s;
      } else vision.tag.edge = null;
    }

    // callouts: placed beside their projected objects, clear of the HUD, the strip and each other
    const shown = vision.callouts.filter((c) => !c.tag || c.edge || c.hint);
    for (const c of vision.callouts) c.leaderOn = false; // decided below; applied once, so a still leader is not hidden and shown again every frame
    if (shown.length) {
      for (const c of vision.callouts) measure(c, w);
      const extra = [stripRectFor(w, h), ...hudRects()];
      if (ringRect) extra.push(ringRect);
      if (panelOn()) extra.push(legendRectFor(w, h));
      const items = shown.map((c) => {
        const p = c.tag && !c.hint ? c.edge : project(anchorWorld(c.key));
        return { id: c.id, anchor: p.front === false ? { x: w / 2, y: h / 2 } : { x: p.x, y: p.y }, w: c.w, h: c.h, prefer: c.prefer };
      });
      layoutCallouts(items, { w, h }, reservedZones({ w, h }, extra)).forEach((r, i) => {
        const c = shown[i];
        c.prefer = r.side;
        setStyle(c.el, { left: px(r.x), top: px(r.y) });
        const anchorOk = c.tag && !c.hint ? true : project(anchorWorld(c.key)).visible;
        c.leaderOn = anchorOk;
        setAttr(c.leader, "x1", r1(r.leader.x));
        setAttr(c.leader, "y1", r1(r.leader.y));
        setAttr(c.leader, "x2", r1(r.anchor.x));
        setAttr(c.leader, "y2", r1(r.anchor.y));
      });
    }
    for (const c of vision.callouts) show(c.leader, c.leaderOn === true);
    if (panelOn()) { vision.panelH = legendBox.offsetHeight || vision.panelH; chooseSide(w, h); placeLegend(w, h); }
    placeWhatIf(dt);
    if (reveal && reveal.t >= reveal.dur) finishReveal();
  }

  let frame = null;
  let unsubscribe = null; // when the host shares its frame loop (frameSource)
  function startLoop() {
    if (typeof frameSource === "function") {
      if (unsubscribe !== null) return;
      unsubscribe = frameSource((dt) => {
        update(Math.min(0.1, dt));
        if (!vision.active && !vision.returning) stopLoop();
      }) ?? (() => {});
      return;
    }
    if (frame !== null || typeof globalThis.requestAnimationFrame !== "function") return;
    let last = null;
    const tick = (now) => {
      const dt = last === null ? 1 / 60 : Math.min(0.1, (now - last) / 1000);
      last = now;
      // Schedule first: update() can finish a reveal, the director answers with the next one, and its
      // startLoop() must see this loop still running (else two loops run and time passes twice as fast).
      frame = globalThis.requestAnimationFrame(tick);
      update(dt);
      if (!vision.active && !vision.returning) stopLoop();
    };
    frame = globalThis.requestAnimationFrame(tick);
  }
  function stopLoop() {
    if (unsubscribe !== null) { unsubscribe(); unsubscribe = null; }
    if (frame !== null && typeof globalThis.cancelAnimationFrame === "function") globalThis.cancelAnimationFrame(frame);
    frame = null;
  }

  // --- messages ---------------------------------------------------------------
  function activated(message) {
    if (!vision.active) beginLens();
    clearOverlay();
    swapOutAll();
    marker.visible = false;
    vision.focusKey = null;
    vision.reveal = null;
    vision.lastCamera = null;
    vision.data = {
      events: message.events ?? [], entries: message.entries ?? [], labels: message.labels ?? [],
      missing: message.missing ?? [], slips: message.slips ?? [],
    };
    rawPre.textContent = JSON.stringify({ events: vision.data.events, entries: vision.data.entries }, null, 2);
    renderChain();
  }
  function placeLegend(w, h) {
    const r = legendRectFor(w, h);
    setStyle(legendBox, { left: px(r.x), top: px(r.y), width: px(r.w) });
  }
  // The what-if arrow: a dashed green curve from the second attempt (the new slip) back to the FIRST slip, with its label.
  function startWhatIf() {
    if (vision.whatIf) return;
    const path = makeSvg("path", { fill: "none", stroke: GREEN, "stroke-width": 3, "stroke-dasharray": "9 6", "stroke-linecap": "round" });
    const head = makeSvg("path", { fill: GREEN, stroke: GREEN, "stroke-width": 1, "stroke-linejoin": "round" });
    svg.appendChild(path);
    svg.appendChild(head);
    vision.whatIf = { t: reduced ? WHAT_IF_SECONDS : 0, path, head, p: 0 };
    removeCallouts((c) => c.id === "what-if");
    addCallout({ id: "what-if", key: "slip1", lines: [WHAT_IF.label, WHAT_IF.caveat], accent: GREEN, note: true });
    statusBox.textContent = `${statusBox.textContent} ${WHAT_IF.label}. ${WHAT_IF.caveat}`;
  }
  function placeWhatIf(dt) {
    const wi = vision.whatIf;
    if (!wi) return;
    wi.t = Math.min(WHAT_IF_SECONDS, wi.t + dt);
    wi.p = reduced ? 1 : wi.t / WHAT_IF_SECONDS;
    const a = project(anchorWorld("slip2"));
    const b = project(anchorWorld("slip1"));
    const ok = a.front && b.front && Math.hypot(a.x - b.x, a.y - b.y) > 12;
    show(wi.path, ok);
    show(wi.head, ok && wi.p >= 1);
    if (!ok) return;
    // a curve bowed above the straight line, so it never lies on the thin path through the same slips
    const mx = (a.x + b.x) / 2;
    const my = (a.y + b.y) / 2;
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    const bow = Math.min(70, len * 0.35);
    const c = { x: mx + ((b.y - a.y) / len) * -bow, y: my + ((b.x - a.x) / len) * bow };
    if (c.y > my) { c.x = mx - (c.x - mx); c.y = my - (c.y - my); }
    const t = wi.p;
    const end = { x: (1 - t) * (1 - t) * a.x + 2 * (1 - t) * t * c.x + t * t * b.x, y: (1 - t) * (1 - t) * a.y + 2 * (1 - t) * t * c.y + t * t * b.y };
    // de Casteljau: the part of the curve drawn so far
    const ctl = { x: a.x + (c.x - a.x) * t, y: a.y + (c.y - a.y) * t };
    wi.path.setAttribute("d", `M${a.x} ${a.y}Q${ctl.x} ${ctl.y} ${end.x} ${end.y}`);
    const ang = Math.atan2(b.y - c.y, b.x - c.x);
    const pt = (r, da) => `${b.x - Math.cos(ang + da) * r} ${b.y - Math.sin(ang + da) * r}`;
    wi.head.setAttribute("d", `M${b.x} ${b.y}L${pt(16, 0.4)}L${pt(16, -0.4)}Z`);
  }
  function showLegend() {
    if (vision.legend) return;
    vision.legend = true;
    removeCallouts((c) => c.hint || !c.note); // the ladder now carries the last discovery; only the what-if label stays
    vision.waiting = null;
    show(targetRing, false);
    for (const item of vision.shown) vision.done.add(item.index);
    renderChain();
    for (const seg of vision.segments) seg.p = 1;
    vision.lastCamera = null;
    requestFor("BHOOT_VISION_WIDE"); // the state's own framing can miss the slips: the what-if arrow needs both in view
    renderPanel();
    startWhatIf();
    const { w, h } = size();
    placeLegend(w, h);
  }
  function freezeWithMissing() {
    // The reads lack a source: show the labels that have one, mark the others as missing (18.5, 18.11).
    const have = vision.data.labels.filter((l) => !vision.shown.some((s) => s.index === l.index));
    vision.waiting = null;
    show(targetRing, false);
    removeCallouts((c) => c.hint);
    for (const label of have) revealLabel(label, true);
    vision.reveal = null;
    for (const s of vision.segments) s.p = 1;
    for (const label of vision.shown) vision.done.add(label.index);
    for (const name of vision.data.missing) {
      const index = T14_LABELS.indexOf(name);
      vision.missingIdx.add(index);
      vision.notes.push(`${name} — missing source`);
      addCallout({ id: `missing-${index}`, key: NODE_KEYS[index] ?? "record1", lines: [`${name} — missing source`], accent: AMBER, note: true });
    }
    vision.current = -1;
    renderChain();
  }

  function handle(message) {
    if (!message || typeof message !== "object") return;
    if (message.type === "state") {
      vision.lastState = message.state;
      if (message.state === "ERROR_RECOVERY") {
        if (vision.active && vision.data?.missing.length) freezeWithMissing();
        else endLens(false);
      } else if (message.state === "ROOT_CAUSE_DISCOVERED") {
        if (vision.active) showLegend();
      } else if (!VISION_STATES.includes(message.state)) endLens(false);
    } else if (message.type === "request") {
      if (message.phase === "sent" && message.method === "trace" && vision.lastState === "BHOOT_VISION_READY") beginLens();
    } else if (message.type === "story-event") {
      if (message.name === "BHOOT_VISION_ACTIVATED") activated(message);
      else if (message.name === "ROOT_CAUSE_DISCOVERED" && vision.active) showLegend();
    } else if (message.type === "presentation") {
      if (message.name === "t14-label" && message.phase === "start" && vision.active && vision.data && message.detail) {
        revealLabel(message.detail);
      }
    }
  }

  function dispose() {
    stopLoop();
    swapOutAll();
    if (vision.restLocal) restoreLens();
    vision.active = false;
    layer.remove?.();
    if (!layer.remove && layer.parent) layer.parent.removeChild(layer);
    marker.parent?.remove(marker);
    marker.geometry.dispose();
    ghostMat.dispose();
    wireMat.dispose();
    doneListeners.clear();
  }

  return {
    handle, update, dispose,
    skip() {
      if (vision.waiting) inspect();
      if (vision.reveal) { vision.reveal.t = vision.reveal.dur; update(0); }
    },
    inspect, quickTour, inspectAt,
    waitingFor() {
      const waiting = vision.waiting;
      if (!waiting) return null;
      const t = targetScreen();
      const { w, h } = size();
      // Null while the object is behind the camera or outside the frame (for example while the camera is still moving to it).
      const onScreen = !!t && t.front && t.x >= 0 && t.x <= w && t.y >= 0 && t.y <= h;
      return { index: waiting.index, label: waiting.label.label, objectName: waiting.objectName, phrase: waiting.phrase,
        screen: onScreen ? { x: t.x, y: t.y } : null };
    },
    onDone(fn) { doneListeners.add(fn); return () => doneListeners.delete(fn); },
    setPreset(name) {
      const next = String(name).toUpperCase() === "LOW";
      if (next === low) return;
      const names = [...swappedObjects];
      swapOutAll();
      low = next;
      for (const n of names) swapIn(n);
      svg.style.display = low ? "none" : "block";
    },
    setReducedMotion(value) { reduced = Boolean(value); },
    rawEvidence: () => ({ events: vision.data?.events ?? [], entries: vision.data?.entries ?? [] }),
    isActive: () => vision.active,
    report: () => ({
      active: vision.active, state: vision.lastState, busy: Boolean(vision.reveal), waiting: Boolean(vision.waiting),
      quick: vision.quick,
      shown: vision.shown.map(({ index, label, lines }) => ({ index, label, lines: lines.slice() })),
      missing: vision.data ? vision.data.missing.slice() : [], notes: vision.notes.slice(),
      legend: vision.legend ? LEGEND.slice() : [],
      ladder: vision.ladder.map((r) => ({ mark: r.mark, text: r.text, small: r.small.slice() })),
      whatIf: vision.whatIf ? { label: WHAT_IF.label, caveat: WHAT_IF.caveat } : null,
      lens: { position: lensNode.position.toArray(), scale: lensNode.scale.x },
      swapped: [...swappedObjects],
    }),
  };
}
