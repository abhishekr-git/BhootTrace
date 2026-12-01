// responsive-camera.js — the camera framing for narrow and short screens (mobile pass 2).
//
// Pure math on plain arrays, no THREE, no DOM: it runs in Node (tests_js/responsive-camera.test.mjs) and in the
// renderer. The anchors in camera-director.js are composed for a 16:9 window. This module decides, for the
// actual window, how far to pull the camera back from an anchor and how far to tilt it so that the objects
// that anchor is about land inside the free band between the top Case Board and the bottom action buttons.
//
//   const adj  = anchorAdjustment("GUESTBOOK", { width: 360, height: 800 });  // { back, shift, ... }
//   const pose = responsivePose(designPose, { width: 360, height: 800 }, { from: "DESK", to: "GUESTBOOK", t: 0.4 });
//
// Layers (each leaves a 16:9 desktop untouched, exactly):
//   1. portraitPose (camera-director.js) keeps the designed HORIZONTAL field of view as the window narrows.
//   2. anchorAdjustment finds, per anchor, the smallest dolly-back (back >= 1) at which the anchor's key objects
//      (ANCHOR_FOCUS) lie inside the safe rectangle, plus a small look shift that centres them in the free band.
//      An anchor with `fill` (the YOUR REPAIR card) instead dollies IN until the object is big enough to read.
//   3. responsivePose applies it, blended between the two anchors while the camera moves, so a transition never jumps.
//
// strength(view) is 0 on a desktop-shaped window (aspect >= DESKTOP_ASPECT and at least COMPACT_HEIGHT tall):
// responsivePose then returns exactly what portraitPose returns, which at 16:9 and wider is the pose itself.

import { ANCHORS, clampToRoom, portraitPose } from "./camera-director.js";

/** At and above this aspect (and COMPACT_HEIGHT tall) nothing here changes the framing. */
export const DESKTOP_ASPECT = 1.55;
/** At and below this aspect the framing is fully adjusted (a ramp in between keeps a resize smooth). */
export const FULL_ASPECT = 1.45;
/** A window shorter than this (a phone on its side) always gets the safe-rectangle fit, whatever its width. */
export const COMPACT_HEIGHT = 520;
export const MAX_BACK = 2.6;
export const MIN_FILL_BACK = 0.3;
/** The most the look may be tilted to centre the objects in the free band (half-heights; 1 = the screen edge). */
export const MAX_SHIFT = 0.3;

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const lerp = (a, b, t) => a * (1 - t) + b * t; // exact at t = 0 and t = 1
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a) => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

// --- The view ------------------------------------------------------------------

/** { width, height, aspect } from a size, an { width, height } or a bare aspect (taken as a tall-enough window). */
export function viewOf(input, height) {
  if (typeof input === "number" && Number.isFinite(height)) return { width: input, height, aspect: input / Math.max(1, height) };
  if (typeof input === "number") return { width: input * 900, height: 900, aspect: input };
  const width = Number(input?.width) || 1280;
  const h = Number(input?.height) || 720;
  return { width, height: h, aspect: width / h };
}

/** 0 on a desktop-shaped window, 1 on a phone (portrait, or on its side), a smooth ramp for a tablet in between. */
export function strength(input) {
  const v = viewOf(input);
  if (v.height < COMPACT_HEIGHT) return 1;
  if (v.aspect >= DESKTOP_ASPECT) return 0;
  return clamp((DESKTOP_ASPECT - v.aspect) / (DESKTOP_ASPECT - FULL_ASPECT), 0, 1);
}

/**
 * Where key objects may sit, as fractions of the view ({ left, right, top, bottom } = the margins to keep clear).
 * The top margin is the compact Case Board and the gear, the bottom margin the action buttons and captions.
 * Sides keep 6 percent. A tablet or desktop-sized window keeps only the side margin and a little at the top and bottom.
 */
export function safeRect(input) {
  const v = viewOf(input);
  const phone = v.width < 600 || v.height < COMPACT_HEIGHT;
  const landscapePhone = v.height < COMPACT_HEIGHT && v.aspect > 1;
  const top = phone ? (landscapePhone ? 0.17 : clamp(96 / v.height, 0.1, 0.16)) : 0.1;
  const bottom = phone ? (landscapePhone ? 0.22 : clamp(118 / v.height, 0.12, 0.2)) : 0.12;
  return { left: 0.06, right: 0.06, top, bottom };
}

// --- What each anchor is about -------------------------------------------------

// World-space boxes [min, max] of the desk objects, copied from hero.js bounds (the browser check compares them with the live ones).
const BOX = Object.freeze({
  telephone: [[-1.002, 1, -0.222], [-0.828, 1.291, -0.077]],
  telephoneNote: [[-0.803, 1, -0.01], [-0.687, 1.002, 0.08]],
  lens: [[-0.598, 1, 0.019], [-0.405, 1.017, 0.135]],
  lensNote: [[-0.647, 1, 0.031], [-0.56, 1.017, 0.166]],
  guestbook: [[-0.158, 1, -0.332], [0.158, 1.015, -0.108]],
  carbon: [[-0.093, 1, 0.022], [0.065, 1.001, 0.134]],
  slip1: [[-0.078, 1.001, 0.016], [0.078, 1.002, 0.124]],
  slip2: [[0.197, 1, 0.057], [0.353, 1.002, 0.167]],
  freshSlipPad: [[0.386, 1, 0.039], [0.545, 1.005, 0.151]],
  roomToken: [[0.228, 1, -0.154], [0.369, 1.004, -0.109]],
  deskCard: [[0.449, 1, -0.221], [0.551, 1.035, -0.159]],
  bell: [[0.675, 1, -0.095], [0.765, 1.069, -0.005]],
  repairSlipNew: [[-0.247, 1, 0.047], [-0.093, 1.002, 0.153]],
  repairSlipOriginal: [[0.093, 1, 0.047], [0.247, 1.002, 0.153]],
  // The apparition stands by the mirror (hit box centre 3, 1, -0.55).
  apparition: [[2.75, 1, -0.75], [3.25, 1.85, -0.35]],
});
export const FOCUS_BOXES = BOX;

/** The objects each anchor is about (BOX names). `fill`: dolly IN until the object is at least this share of the safe width (or height). */
export const ANCHOR_FOCUS = Object.freeze({
  DESK: Object.freeze({ objects: ["telephone", "guestbook", "slip1"] }),
  TELEPHONE: Object.freeze({ objects: ["telephone", "telephoneNote"] }),
  SLIP: Object.freeze({ objects: ["slip1", "slip2"] }),
  BELL: Object.freeze({ objects: ["bell", "freshSlipPad", "carbon"] }),
  GUESTBOOK: Object.freeze({ objects: ["guestbook", "roomToken"] }),
  CARBON: Object.freeze({ objects: ["carbon", "slip1"] }),
  MIRROR: Object.freeze({ objects: ["apparition"] }),
  BHOOT_VISION: Object.freeze({ objects: ["lens", "lensNote"] }),
  BHOOT_VISION_WIDE: Object.freeze({ objects: ["lens", "slip1", "slip2", "guestbook"] }),
  REPAIR: Object.freeze({ objects: ["repairSlipNew", "repairSlipOriginal"] }),
  RESTORED: Object.freeze({ objects: ["guestbook", "bell"] }),
  RESULT: Object.freeze({ objects: ["deskCard"], fill: Object.freeze({ width: 0.62, height: 0.34 }) }),
});

const cornersOf = ([lo, hi]) => {
  const out = [];
  for (let i = 0; i < 8; i++) out.push([i & 1 ? hi[0] : lo[0], i & 2 ? hi[1] : lo[1], i & 4 ? hi[2] : lo[2]]);
  return out;
};

// --- Projection ------------------------------------------------------------------

function basis(pose) {
  const f = norm(sub(pose.target, pose.position));
  let r = cross(f, [0, 1, 0]);
  if (Math.hypot(...r) < 1e-6) r = [1, 0, 0];
  r = norm(r);
  return { f, r, u: cross(r, f) };
}

/** A world point on screen: { x, y } in 0..1 from the top left, and depth along the view axis. null when behind the camera. */
export function projectPoint(pose, aspect, point) {
  const { f, r, u } = basis(pose);
  const d = sub(point, pose.position);
  const z = dot(d, f);
  if (z < 0.02) return null;
  const t = Math.tan((pose.fov * Math.PI) / 360);
  return { x: (dot(d, r) / (z * t * aspect) + 1) / 2, y: (1 - dot(d, u) / (z * t)) / 2, depth: z };
}

/** The screen rectangle ({ x0, x1, y0, y1 } in 0..1) that holds the boxes, or null when a corner is behind the camera. */
export function screenRect(pose, aspect, boxes) {
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const box of boxes) {
    for (const c of cornersOf(box)) {
      const p = projectPoint(pose, aspect, c);
      if (!p) return null;
      x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y);
    }
  }
  return { x0, x1, y0, y1 };
}

/** The boxes an anchor is about, as [min, max] pairs ([] for an anchor without a focus). */
export function focusBoxes(name) {
  return (ANCHOR_FOCUS[name]?.objects ?? []).map((n) => BOX[n]).filter(Boolean);
}

// --- The adjustment ---------------------------------------------------------------

const IDENTITY = Object.freeze({ back: 1, shift: 0 });

/** The camera pulled back (back > 1) or in (back < 1) along its own line of sight, kept inside the room. */
function dolly(pose, back) {
  if (back === 1) return { position: [...pose.position], target: [...pose.target], fov: pose.fov };
  const away = sub(pose.position, pose.target);
  return { position: clampToRoom(add(pose.target, mul(away, back))), target: [...pose.target], fov: pose.fov };
}
/** Tilt the camera so what it looks at moves UP the screen by `shift` (in half-heights: 1 = the top edge). */
function tilt(pose, shift) {
  if (!shift) return pose;
  const { u } = basis(pose);
  const dist = Math.hypot(...sub(pose.target, pose.position));
  const k = shift * dist * Math.tan((pose.fov * Math.PI) / 360);
  return { position: pose.position, target: sub(pose.target, mul(u, k)), fov: pose.fov };
}

/**
 * The adjustment for an anchor on this view: { back, shift } plus { fits, rect } for reports and tests.
 * `pose` is the anchor's design pose. back: the smallest dolly factor (1 = none) at which every key object lies inside
 * safeRect once the look shift that centres them in the free band is applied. An anchor with `fill` dollies in instead
 * (back < 1) until its object is big enough to read. Anchors without a focus, and desktop-shaped views, get { back: 1, shift: 0 }.
 */
export function anchorAdjustment(name, input, pose) {
  const view = viewOf(input);
  const focus = ANCHOR_FOCUS[name];
  const k = strength(view);
  if (!focus || !pose || k === 0) return { ...IDENTITY, fits: true, rect: null };
  const boxes = focusBoxes(name);
  const safe = safeRect(view);
  const base = portraitPose(pose, view.aspect);
  const free = { x0: safe.left, x1: 1 - safe.right, y0: safe.top, y1: 1 - safe.bottom };
  const inner = 0.01; // search with a little room to spare, so the tilt cannot push an edge back out
  const band = { x0: free.x0 + inner, x1: free.x1 - inner, y0: free.y0 + inner, y1: free.y1 - inner };
  const shiftFor = (r) => clamp((((r.y0 + r.y1) / 2) - (band.y0 + band.y1) / 2) * 2, -MAX_SHIFT, MAX_SHIFT); // positive moves the view UP
  /** The pose at this dolly factor with the centring tilt, and where the key objects land. */
  const trial = (back) => {
    const dollied = dolly(base, back);
    const r0 = screenRect(dollied, view.aspect, boxes);
    if (!r0) return null;
    const shift = shiftFor(r0);
    const rect = screenRect(tilt(dollied, shift), view.aspect, boxes);
    return rect ? { back, shift, rect } : null;
  };
  const inside = (t) => !!t && t.rect.x0 >= band.x0 && t.rect.x1 <= band.x1 && t.rect.y0 >= band.y0 && t.rect.y1 <= band.y1;
  const readable = (t) => !!t && ((t.rect.x1 - t.rect.x0) >= focus.fill.width * (band.x1 - band.x0) || (t.rect.y1 - t.rect.y0) >= focus.fill.height * (band.y1 - band.y0));
  const search = (ok, lo, hi) => { // ok(lo) is false, ok(hi) is true: the boundary
    for (let i = 0; i < 30; i++) { const mid = (lo + hi) / 2; if (ok(trial(mid))) hi = mid; else lo = mid; }
    return hi;
  };
  let back = 1;
  if (focus.fill) {
    // Dolly in until the object is big enough to read, but never past the safe edges.
    if (!readable(trial(1))) {
      if (!readable(trial(MIN_FILL_BACK))) back = MIN_FILL_BACK;
      else {
        let lo = MIN_FILL_BACK, hi = 1; // readable at lo, not at hi
        for (let i = 0; i < 30; i++) { const mid = (lo + hi) / 2; if (readable(trial(mid))) lo = mid; else hi = mid; }
        back = lo;
      }
    }
  } else if (!inside(trial(1))) {
    back = inside(trial(MAX_BACK)) ? search(inside, 1, MAX_BACK) : MAX_BACK;
  }
  const chosen = trial(back);
  const out = { back: lerp(1, back, k), shift: lerp(0, chosen ? chosen.shift : 0, k) };
  const final = screenRect(tilt(dolly(base, out.back), out.shift), view.aspect, boxes);
  const fits = !!final && final.x0 >= free.x0 - 1e-6 && final.x1 <= free.x1 + 1e-6 && final.y0 >= free.y0 - 1e-6 && final.y1 <= free.y1 + 1e-6;
  return { ...out, fits, rect: final };
}

/**
 * The pose to draw for a design pose on this view. `blend` is { from, to, t } (anchor names and the eased progress)
 * while the camera moves, or { to } / a bare anchor name once it has arrived. The design pose is never modified.
 */
export function responsivePose(designPose, input, blend = null) {
  const view = viewOf(input);
  const base = portraitPose(designPose, view.aspect);
  if (strength(view) === 0 || !blend) return base;
  const b = typeof blend === "string" ? { to: blend } : blend;
  const to = b.to ? adjustmentFor(b.to, view) : IDENTITY;
  const from = b.from && b.t != null ? adjustmentFor(b.from, view) : to;
  const t = b.t == null ? 1 : clamp(b.t, 0, 1);
  const back = lerp(from.back, to.back, t);
  const shift = lerp(from.shift, to.shift, t);
  return tilt(dolly(base, back), shift);
}

// The adjustment depends on the anchor's own pose, so it is found from ANCHORS once per anchor and view size.
const cache = new Map();
export function adjustmentFor(name, input) {
  const view = viewOf(input);
  const key = `${name}|${Math.round(view.width)}x${Math.round(view.height)}`;
  let hit = cache.get(key);
  if (!hit) {
    const anchor = ANCHORS[name];
    hit = anchor ? anchorAdjustment(name, view, anchor) : { ...IDENTITY, fits: true, rect: null };
    if (cache.size > 64) cache.clear();
    cache.set(key, hit);
  }
  return hit;
}

/** The pose the camera shows once it has arrived at an anchor, on this view (for checks and tests). */
export function anchorView(name, input) {
  const anchor = ANCHORS[name];
  if (!anchor) return null;
  return responsivePose(anchor, input, { to: name });
}
