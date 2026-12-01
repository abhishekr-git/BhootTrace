// camera-director.js — the Camera_Director (design §3, task 8.6; Requirements
// 31.1–31.5, 40.6).
//
// One perspective camera moves between fixed, hand-placed anchors. Pure math on
// plain arrays ([x, y, z]); THREE is not needed, so it runs in Node. The renderer
// applies the pose each frame:
//
//   const cam = createCameraDirector({ obstacles: [...room.bounds, ...Object.values(hero.bounds)] });
//   cam.startOpeningDolly({ reducedMotion });              // title screen
//   await cam.moveTo('DESK', { reducedMotion });           // resolves when update() has finished it
//   // every frame:  const pose = cam.update(dtSeconds);   // { position, target, fov, anchor, moving }
//   //               renderer3d.setCameraPose(pose);
//   cam.skip();                                            // jump to the destination, nothing else
//
// Transitions are driven only by update(dt), never by requests or Story_Events, so
// they run independently of the backend (task 8.6 acceptance). There is no
// pathfinding, physics or collision resolution: anchors are fixed and checked by
// tests; a path that would cross furniture uses a hand-placed waypoint from
// WAYPOINTS (keyed by anchor pair); if neither works the move degrades to a cut.
//
// Deviations from design §3.1 (each is a framing fix; the anchor table below
// repeats the reason next to the value):
//  1. Evidence legibility: SLIP, GUESTBOOK, CARBON, TELEPHONE and BHOOT_VISION are
//     closer and have a narrower FOV so the key text is ≳16 px tall at 1280×720
//     (hero.js legibility()). Because a tight BHOOT_VISION hides the desk, the
//     design's wide framing is kept as BHOOT_VISION_WIDE (ctx.wide).
//  2. BELL frames the silent bell AND both RETRY_DECISION choice targets (fresh
//     slip pad and the carbon corner), so it sits further left and higher.
//  3. OPENING is shifted +x so the mirror shows at the right edge together with
//     the lamp, desk, window, clock, lantern and key hook (≥3 depth layers).
//  4. DESK leans a little toward the telephone, so ARRIVAL "moves toward it".

import { STATE_DEFINITIONS } from "./story-data.js";

// --- Limits ------------------------------------------------------------------

/** Camera positions stay inside this box (design §3.2). */
export const ROOM_LIMITS = Object.freeze({ min: Object.freeze([-3.3, 0.3, -2.8]), max: Object.freeze([3.3, 3.2, 2.8]) });
export const MIN_MS = 400;
export const MAX_MS = 1200;
/** Reduced_Motion: a cut (0 ms). A fade, if the renderer adds one, must stay under this. */
export const REDUCED_MAX_MS = 300;
/** Distance kept from furniture boxes, metres. */
export const CLEARANCE = 0.05;

// --- Anchors -----------------------------------------------------------------

const a = (position, target, fov, ms, note) => Object.freeze({ position: Object.freeze(position), target: Object.freeze(target), fov, ms, note });

export const ANCHORS = Object.freeze({
  // Design: (0,1.75,2.6) → (0,1.2,−1.0) fov 55. Deviation 3: shifted toward +x so the mirror hint is in frame.
  OPENING: a([0.6, 1.75, 2.6], [0.9, 1.2, -1.0], 55, 1200, "title screen start"),
  // Design: (0,1.55,1.3) → (0,1.0,−0.4). Deviation 4: leans toward the telephone.
  DESK: a([-0.15, 1.55, 1.3], [-0.3, 1.0, -0.4], 50, 1000, "ARRIVAL, CHECK_IN_READY"),
  // Design: (−0.55,1.45,0.7) → (−0.9,1.05,−0.15) fov 45. Deviation 1: closer and tighter so the note reads.
  TELEPHONE: a([-0.6, 1.3, 0.42], [-0.82, 1.08, -0.05], 30, 800, "WARNING; telephone note readable"),
  // Design: (0.05,1.35,0.7) → (0,1.0,0.08) fov 42. Deviation 1: closer, centred between the two slips.
  SLIP: a([0.1, 1.28, 0.5], [0.1, 1.0, 0.07], 32, 600, "CHECK_IN_PENDING, UNSAFE_RETRY_PENDING; slip text readable"),
  // Design: (0.5,1.4,0.6) → (0.72,1.05,−0.05) fov 45. Deviation 2: wide enough for bell + fresh slip pad + carbon corner.
  BELL: a([0.34, 1.5, 0.75], [0.34, 1.0, 0.0], 45, 800, "ACKNOWLEDGEMENT_LOST, RETRY_DECISION"),
  // Design: (0,1.5,0.5) → (0,1.02,−0.2) fov 45. Deviation 1: closer and tighter so the entries read.
  // Final pass: shifted and widened (x -0.075..0.395 at the desk) so the second Room_Token key, which lands at x 0.3, is in frame with both entries.
  GUESTBOOK: a([0.16, 1.27, 0.14], [0.16, 1.0, -0.2], 34, 700, "DUPLICATE_CONFIRMED; two signatures and the landing key"),
  // Design: (0,1.45,0.55) → (0,1.0,0.05) fov 44. Deviation 1: closer and tighter so the carbon entries read.
  CARBON: a([0.0, 1.27, 0.42], [0.0, 1.0, 0.07], 29, 700, "CARBON_EVIDENCE, RECONSTRUCTION_READY"),
  // Design values (the mirror stands at x = 3.5; the target is a wall point, only positions are clamped).
  MIRROR: a([1.1, 1.55, 0.2], [3.4, 1.6, -0.6], 50, 1000, "APPARITION_MANIFESTED"),
  // Design: (0,1.45,0.6) → (−0.2,1.1,−0.3) fov 52. Deviation 1: tight on the lens and its note.
  BHOOT_VISION: a([-0.42, 1.27, 0.46], [-0.5, 1.0, 0.07], 26, 900, "BHOOT_VISION_READY and later; lens note readable"),
  // The design's BHOOT_VISION framing, for the reveal states (anchorForState ctx.wide).
  BHOOT_VISION_WIDE: a([0.0, 1.45, 0.6], [-0.2, 1.1, -0.3], 52, 900, "design framing; reveal overview"),
  // Design values.
  REPAIR: a([0.05, 1.4, 0.6], [0.0, 1.0, 0.15], 46, 700, "REPAIR_DECISION and replay"),
  RESTORED: a([0.0, 1.6, 1.6], [0.0, 1.2, -0.8], 55, 1200, "REPAIR_VERIFIED, EXORCISM, CASE_COMPLETE"),
  // Close on the desk card for the few seconds the verified counts are on it (effects.js verifiedBeat asks for it, then returns to RESTORED).
  RESULT: a([0.5, 1.26, 0.2], [0.5, 1.02, -0.19], 36, 800, "REPAIR_VERIFIED: the YOUR REPAIR desk card"),
});
export const ANCHOR_NAMES = Object.freeze(Object.keys(ANCHORS));

/** The slow title-screen dolly: from OPENING to this pose over OPENING_DOLLY_S seconds, then it holds. */
export const OPENING_DOLLY_END = Object.freeze({ position: Object.freeze([1.0, 1.7, 2.1]), target: Object.freeze([1.2, 1.2, -1.0]), fov: 55 });
export const OPENING_DOLLY_S = 24;

/**
 * Hand-placed intermediate camera positions for pairs whose straight path would
 * cross furniture: "FROM>TO": [[x,y,z], ...] (the reverse pair uses the list
 * reversed). Every anchor pair is clear of furniture in the current layout, so
 * this table is empty; camera.test.mjs proves that and exercises the mechanism.
 */
export const WAYPOINTS = Object.freeze({});

// --- Math --------------------------------------------------------------------

export function easeInOutCubic(t) {
  const x = Math.min(1, Math.max(0, t));
  return x < 0.5 ? 4 * x * x * x : 1 - ((-2 * x + 2) ** 3) / 2;
}
const lerp = (p, q, t) => p + (q - p) * t;
const lerp3 = (p, q, t) => [lerp(p[0], q[0], t), lerp(p[1], q[1], t), lerp(p[2], q[2], t)];
const dist3 = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/** Clamp a position into ROOM_LIMITS. */
export function clampToRoom(p) {
  return [0, 1, 2].map((i) => clamp(p[i], ROOM_LIMITS.min[i], ROOM_LIMITS.max[i]));
}
export function insideRoom(p) {
  return [0, 1, 2].every((i) => p[i] >= ROOM_LIMITS.min[i] && p[i] <= ROOM_LIMITS.max[i]);
}

const xyz = (v) => (Array.isArray(v) ? v : [v.x, v.y, v.z]);
/** Normalise [{ name, box:{min,max} }], { min, max } or THREE.Box3 values (array or {x,y,z} corners) to { name, min, max }. */
export function normaliseBoxes(list) {
  const out = [];
  for (const item of list ?? []) {
    const box = item?.box ?? item;
    if (!box?.min || !box?.max) continue;
    out.push({ name: item.name ?? "box", min: xyz(box.min), max: xyz(box.max) });
  }
  return out;
}
/** Names of the boxes that contain p, grown by margin. */
export function boxesContaining(p, boxes, margin = CLEARANCE) {
  return boxes.filter((b) => [0, 1, 2].every((i) => p[i] > b.min[i] - margin && p[i] < b.max[i] + margin)).map((b) => b.name);
}

// --- Portrait compensation ---------------------------------------------------

/** The aspect the anchor fovs were designed for (1280 x 720). */
export const DESIGN_ASPECT = 16 / 9;
/** At and below this aspect the anchor's design horizontal FOV is kept in full. */
export const PORTRAIT_ASPECT = 1.2;
/** The widest vertical FOV compensation may reach, degrees (beyond it the room bends). */
export const MAX_COMPENSATED_FOV = 100;

/** The widest vertical FOV portrait compensation uses before it pulls the camera back instead, degrees. */
export const PORTRAIT_FOV_LIMIT = 78;

/**
 * The pose to render an anchor pose at for this aspect, so a narrow (portrait) window still frames the same
 * objects. The horizontal FOV designed for 16:9 is kept as the aspect falls (fully from PORTRAIT_ASPECT down):
 * first by widening the vertical FOV, up to PORTRAIT_FOV_LIMIT, then by moving the camera straight back from
 * its target (inside ROOM_LIMITS). Unchanged at 16:9 and wider. The anchor itself is not modified.
 * pose: { position: [x,y,z], target: [x,y,z], fov } -> the same shape.
 */
export function portraitPose(pose, aspect) {
  if (!(aspect > 0) || aspect >= DESIGN_ASPECT) return pose;
  const ramp = clamp((DESIGN_ASPECT - aspect) / (DESIGN_ASPECT - PORTRAIT_ASPECT), 0, 1);
  const factor = 1 + (DESIGN_ASPECT / Math.max(aspect, 0.01) - 1) * ramp;
  const tanWanted = Math.tan((pose.fov * Math.PI) / 360) * factor;
  const tanLimit = Math.tan((PORTRAIT_FOV_LIMIT * Math.PI) / 360);
  const tanUsed = Math.max(Math.tan((pose.fov * Math.PI) / 360), Math.min(tanWanted, tanLimit));
  const back = tanWanted > tanUsed ? tanWanted / tanUsed : 1;
  const position = back > 1
    ? clampToRoom([0, 1, 2].map((i) => pose.target[i] + (pose.position[i] - pose.target[i]) * back))
    : [...pose.position];
  return { position, target: [...pose.target], fov: (Math.atan(tanUsed) * 360) / Math.PI };
}

/** The vertical FOV part of portraitPose (kept for callers that only need the angle). */
export function fovForAspect(fov, aspect) {
  return portraitPose({ position: [0, 0, 1], target: [0, 0, 0], fov }, aspect).fov;
}

// --- Opening dolly -----------------------------------------------------------

/** The pose t seconds into the title-screen dolly (eased, holds at the end). Static under Reduced_Motion. */
export function openingDollyPose(t, { reducedMotion = false, durationS = OPENING_DOLLY_S } = {}) {
  const start = ANCHORS.OPENING;
  const e = reducedMotion ? 0 : easeInOutCubic(t / durationS);
  return {
    position: lerp3(start.position, OPENING_DOLLY_END.position, e),
    target: lerp3(start.target, OPENING_DOLLY_END.target, e),
    fov: lerp(start.fov, OPENING_DOLLY_END.fov, e),
  };
}

// --- State mapping -----------------------------------------------------------

/**
 * The anchor name for a Story_State, from STATE_DEFINITIONS[state].camera.
 * ctx: { current } the anchor to keep when the state says HOLD (ERROR_RECOVERY);
 * { focus: true } use the state's cameraFocus (CHECK_IN_READY → SLIP);
 * { wide: true } use the design's wide BHOOT_VISION framing. Unknown state → null.
 */
export function anchorForState(state, ctx = {}) {
  const def = STATE_DEFINITIONS[state];
  if (!def) return null;
  let name = def.camera;
  if (name === "HOLD") return ctx.current && ANCHORS[ctx.current] ? ctx.current : null;
  if (ctx.focus && def.cameraFocus && ANCHORS[def.cameraFocus]) name = def.cameraFocus;
  if (ctx.wide && name === "BHOOT_VISION") name = "BHOOT_VISION_WIDE";
  return ANCHORS[name] ? name : null;
}

// --- Director ----------------------------------------------------------------

const copyPose = (p) => ({ position: [...p.position], target: [...p.target], fov: p.fov });

/**
 * createCameraDirector({ obstacles, waypoints, anchors, reducedMotion, clearance })
 * obstacles: furniture boxes (room.bounds and Object.values(hero.bounds); Box3 or {min,max}).
 */
export function createCameraDirector({
  obstacles = [], waypoints = WAYPOINTS, anchors = ANCHORS, reducedMotion = false, clearance = CLEARANCE,
} = {}) {
  const boxes = normaliseBoxes(obstacles);
  let reduced = !!reducedMotion;
  let pose = copyPose(openingDollyPose(0, { reducedMotion: true }));
  let currentAnchor = "OPENING";
  let move = null; // { from, to, path, lengths, total, name, durationMs, elapsedMs, resolve }
  let dolly = null; // { t, reduced }
  let last = null;

  const resolvePose = (target) => {
    const src = typeof target === "string" ? anchors[target] : target;
    if (!src) throw new RangeError(`unknown camera anchor "${target}"`);
    return { position: clampToRoom(src.position), target: [...src.target], fov: src.fov };
  };

  function problemsAt(p) {
    const out = [];
    if (!insideRoom(p)) out.push("outside room");
    for (const n of boxesContaining(p, boxes, clearance)) out.push(`inside ${n}`);
    return out;
  }
  function violations() {
    const out = [];
    for (const [name, anchor] of Object.entries(anchors)) for (const p of problemsAt(anchor.position)) out.push(`${name}: ${p}`);
    return out;
  }

  /** Polyline of positions through the hand-placed waypoints for the pair. */
  function routeFor(fromName, toName, from, to) {
    let via = fromName && toName ? waypoints[`${fromName}>${toName}`] : null;
    if (!via && fromName && toName && waypoints[`${toName}>${fromName}`]) via = [...waypoints[`${toName}>${fromName}`]].reverse();
    return [from.position, ...(via ?? []).map(clampToRoom), to.position];
  }
  function polylineAt(path, lengths, total, f) {
    if (total === 0) return [...path[path.length - 1]];
    let want = f * total;
    for (let i = 1; i < path.length; i++) {
      if (want <= lengths[i - 1] || i === path.length - 1) return lerp3(path[i - 1], path[i], lengths[i - 1] === 0 ? 1 : clamp(want / lengths[i - 1], 0, 1));
      want -= lengths[i - 1];
    }
    return [...path[path.length - 1]];
  }
  /** Sample n positions along the route (the same ones the eased move passes through). */
  function samplePath(path, n = 10) {
    const lengths = path.slice(1).map((p, i) => dist3(path[i], p));
    const total = lengths.reduce((s, v) => s + v, 0);
    return Array.from({ length: n }, (_, i) => polylineAt(path, lengths, total, n === 1 ? 1 : i / (n - 1)));
  }

  function finish(resolved) {
    const m = move;
    move = null;
    if (m) m.resolve(resolved);
  }

  function setPose(p, name) {
    pose = copyPose(p);
    if (name !== undefined) currentAnchor = name;
  }

  const api = {
    /** Set Reduced_Motion (cuts only, no dolly, no shake or bob). */
    setReducedMotion(v) { reduced = !!v; },
    /** Begin the slow title-screen dolly from OPENING. Any running move is abandoned. */
    startOpeningDolly({ reducedMotion: rm = reduced } = {}) {
      finish({ anchor: null, completed: false, skipped: false });
      dolly = { t: 0, reduced: !!rm };
      setPose(openingDollyPose(0, { reducedMotion: dolly.reduced }), "OPENING");
    },
    stopOpeningDolly() { dolly = null; },
    /**
     * Move to an anchor name (or a { position, target, fov } pose) with ease-in-out cubic.
     * durationMs defaults to the anchor's table value and is clamped to 400–1200 ms.
     * Reduced_Motion cuts at once. The promise resolves { anchor, completed, skipped }
     * when update() finishes the move, skip() jumps, or a newer move replaces it
     * (then completed is false).
     */
    moveTo(target, { reducedMotion: rm = reduced, durationMs } = {}) {
      const name = typeof target === "string" ? target : null;
      const to = resolvePose(target);
      const fromName = move || dolly ? null : currentAnchor; // mid-flight or mid-dolly: no waypoint pair applies
      finish({ anchor: currentAnchor, completed: false, skipped: false }); // replaced
      dolly = null;
      const from = copyPose(pose);
      const ms = clamp(Number.isFinite(durationMs) ? durationMs : (anchors[name]?.ms ?? 800), MIN_MS, MAX_MS);
      const path = routeFor(fromName, name, from, to);
      const blocked = samplePath(path, 10).some((p) => problemsAt(p).length > 0);
      const cut = !!rm || blocked;
      last = { from: currentAnchor, to: name, durationMs: cut ? 0 : ms, kind: rm ? "cut" : blocked ? "cut (blocked path)" : "ease", reducedMotion: !!rm, waypoints: path.length - 2, skipped: false };
      if (cut) {
        setPose(to, name);
        return Promise.resolve({ anchor: name, completed: true, skipped: false });
      }
      const lengths = path.slice(1).map((p, i) => dist3(path[i], p));
      return new Promise((resolve) => {
        move = { from, to, path, lengths, total: lengths.reduce((s, v) => s + v, 0), name, fromName: currentAnchor, eased: 0, durationMs: ms, elapsedMs: 0, resolve };
      });
    },
    /** Jump to the destination of the running move (or the end of the dolly). Requests and Story_Events are not involved. */
    skip() {
      if (move) {
        const m = move;
        setPose(m.to, m.name);
        if (last) last.skipped = true;
        finish({ anchor: m.name, completed: true, skipped: true });
      } else if (dolly) {
        dolly.t = OPENING_DOLLY_S;
        setPose(openingDollyPose(dolly.t, { reducedMotion: dolly.reduced }));
      }
      return api.pose();
    },
    /** Advance by dt seconds and return the current pose. No shake or bob in any mode. */
    update(dt = 0) {
      if (move) {
        const m = move;
        m.elapsedMs += Math.max(0, dt) * 1000;
        const f = clamp(m.elapsedMs / m.durationMs, 0, 1);
        const e = easeInOutCubic(f);
        m.eased = e;
        pose = {
          position: clampToRoom(polylineAt(m.path, m.lengths, m.total, e)),
          target: lerp3(m.from.target, m.to.target, e),
          fov: lerp(m.from.fov, m.to.fov, e),
        };
        if (f >= 1) {
          setPose(m.to, m.name);
          finish({ anchor: m.name, completed: true, skipped: false });
        }
      } else if (dolly) {
        dolly.t += Math.max(0, dt);
        pose = copyPose(openingDollyPose(dolly.t, { reducedMotion: dolly.reduced }));
      }
      return api.pose();
    },
    /**
     * The current pose without advancing time. `blend` says which anchors it lies between ({ from, to, t } while moving,
     * { to } once arrived), so the renderer can frame a narrow window per anchor (responsive-camera.js).
     */
    pose() {
      return {
        position: [...pose.position], target: [...pose.target], fov: pose.fov, anchor: move ? null : currentAnchor, moving: !!move,
        blend: move ? { from: move.fromName, to: move.name, t: move.eased } : { to: currentAnchor },
      };
    },
    get moving() { return !!move; },
    get anchor() { return move ? null : currentAnchor; },
    anchorForState,
    /** Sample n positions along the route between two anchors (for tests and checks). */
    samplePath(fromName, toName, n = 10) {
      return samplePath(routeFor(fromName, toName, resolvePose(fromName), resolvePose(toName)), n);
    },
    /** Anchors, limits, current pose, the last transition and any anchor that breaks the room or furniture rules. */
    report() {
      return {
        anchors: Object.fromEntries(Object.entries(anchors).map(([k, v]) => [k, { position: [...v.position], target: [...v.target], fov: v.fov, ms: v.ms }])),
        limits: { min: [...ROOM_LIMITS.min], max: [...ROOM_LIMITS.max], minMs: MIN_MS, maxMs: MAX_MS, reducedMaxMs: REDUCED_MAX_MS, clearance },
        current: api.pose(),
        reducedMotion: reduced,
        dolly: dolly ? { t: dolly.t, reduced: dolly.reduced } : null,
        lastTransition: last ? { ...last } : null,
        obstacles: boxes.length,
        invalid: violations(),
      };
    },
  };
  return api;
}
