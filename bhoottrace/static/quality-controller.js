// BhootTrace 1.0: graphics quality planning and the Auto adaptation controller.
//
// Pure data and logic: no window, document or THREE. The renderer (renderer3d.js) asks this module
// what to draw and feeds it frame times; tests drive it with made-up times.
//
// Quality modes (the Graphics setting): AUTO, LOW, BALANCED ("Medium" in the UI), HIGH.
//   - LOW, BALANCED and HIGH are explicit: the existing presets, never adapted.
//   - AUTO on a desktop is BALANCED, never adapted: exactly what the game did before this module.
//   - AUTO on a phone or tablet starts cheap (about 1.0 render pixel ratio, small shadow map, no
//     antialiasing, thinner rain and dust) and adapts: it lowers the canvas resolution when frames
//     stay slow, raises it again after a long calm spell, and drops one tier if the lowest
//     resolution is still too slow. Only the WebGL canvas buffer changes; HTML text stays sharp.
//
//   const plan = planQuality("AUTO", detectDevice(), devicePixelRatio);
//   const knobs = knobsFor(plan, tier);                 // what to draw at the current tier
//   const controller = createQualityController({ start: { scale: plan.startScale }, onChange });
//   controller.frame(frameMs, nowMs);                   // every rendered frame
//   controller.reset("visibility", nowMs);              // tab hidden or orientation changed
export const QUALITY_MODES = Object.freeze(["AUTO", "LOW", "BALANCED", "HIGH"]);
export const MODE_LABEL = Object.freeze({ AUTO: "Auto", LOW: "Low", BALANCED: "Medium", HIGH: "High" });
export const DEFAULT_MODE = "AUTO";
export const SETTINGS_VERSION = 2;

// The existing presets (they were defined in renderer3d.js; they are unchanged).
export const PIXEL_RATIO_CAP = Object.freeze({ LOW: 1, BALANCED: 1.5, HIGH: 2 });
export const SHADOW_MAP_SIZE = Object.freeze({ LOW: 0, BALANCED: 1024, HIGH: 2048 });
export const ATMOSPHERE_COUNTS = Object.freeze({ LOW: { dust: 0, rain: 90 }, BALANCED: { dust: 90, rain: 220 }, HIGH: { dust: 160, rain: 380 } });
export const SHADOW_EVERY = 2; // the lamp's shadow map is refreshed every second frame (or when something moved)

/** Mobile Auto tiers, best first. `rain` and `dust` are fractions of the particles the scene built. */
export const MOBILE_TIERS = Object.freeze([
  Object.freeze({ name: "mobile-medium", preset: "BALANCED", shadowSize: 512, shadowEvery: 4, rain: 0.5, dust: 0.5 }),
  Object.freeze({ name: "mobile-low", preset: "LOW", shadowSize: 0, shadowEvery: 1, rain: 0.4, dust: 0 }),
]);
export const MOBILE_RATIO_CAP = 1.5; // "max effective ratio about 1.5 on capable devices"
export const MOBILE_START_RATIO = 1.0;

export const ADAPT = Object.freeze({
  minScale: 0.6, maxScale: 1, step: 0.1,
  warmupFrames: 30,        // ignored at start, and after a tab or orientation change
  settleFrames: 10,        // ignored after the controller itself changes something
  windowFrames: 60,        // the rolling median covers this many frames
  minSamples: 30,          // no decision before this many frames are in the window
  checkEvery: 10,          // frames between decisions
  maxFrameMs: 1000,        // a longer frame is a sleeping tab or a hitch, not a speed measurement
  downAboveMs: 33,         // median over this means below 30 fps
  downAfterMs: 2000,       // ... for this long
  upBelowMs: 20,           // median under this is comfortably fast
  upAfterMs: 6000,         // ... for this long
  upCooldownMs: 5000,     // at most one step up per this long (after any change)
  upLockAfterDownMs: 10000, // no step up this soon after a step down
  bounceWindowMs: 30000,   // stepping down within this long of stepping up to a scale caps that scale
  logSize: 24,
});

const round2 = (v) => Math.round(v * 100) / 100;

/** "auto", "Balanced", junk -> "AUTO" | "LOW" | "BALANCED" | "HIGH". */
export function normaliseMode(value, fallback = DEFAULT_MODE) {
  const name = String(value ?? "").toUpperCase();
  return QUALITY_MODES.includes(name) ? name : fallback;
}

/**
 * The stored Graphics value, for settings saved before Auto existed. The old default was BALANCED and was
 * saved with every other setting, so a stored BALANCED cannot be told from a choice: it becomes AUTO (which
 * is BALANCED on a desktop). A stored LOW or HIGH was a deliberate choice and stays.
 */
export function migrateStoredGraphics(stored) {
  if (!stored || typeof stored !== "object") return DEFAULT_MODE;
  if (stored.gfxV === SETTINGS_VERSION) return normaliseMode(stored.graphics);
  const old = normaliseMode(stored.graphics, "BALANCED");
  return old === "LOW" || old === "HIGH" ? old : DEFAULT_MODE;
}

/**
 * Phone or tablet? The primary pointer is coarse (touch), or the browser says Mobile, or the screen is
 * small with no hover. Core count is not used: a mid-range phone has 8 cores. A narrow desktop window is
 * still a desktop (the screen size is used, not the window size).
 * env = { matchMedia, navigator, screen } (defaults to the globals).
 */
export function detectDevice(env = globalThis) {
  const media = (query) => { try { return env.matchMedia?.(query)?.matches === true; } catch { return false; } };
  const nav = env.navigator ?? {};
  const reasons = [];
  if (media("(pointer: coarse)")) reasons.push("pointer:coarse");
  if (nav.userAgentData?.mobile === true) reasons.push("uaData.mobile");
  else if (nav.userAgentData == null && /Android|iPhone|iPad|iPod|Mobile/i.test(String(nav.userAgent ?? ""))) reasons.push("userAgent");
  const shortSide = Math.min(env.screen?.width ?? Infinity, env.screen?.height ?? Infinity);
  if (shortSide <= 600 && media("(hover: none)")) reasons.push("small-screen");
  return { mobile: reasons.length > 0, reasons };
}

const roundTenth = (v) => Math.round(v * 10) / 10;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/**
 * What a Graphics mode means on this device.
 * Returns { mode, mobileAuto, adaptive, preset, antialias, startScale, minScale, maxScale, tiers }.
 * `preset` is the preset the scene's assets are built with (fixed for the page's life).
 */
export function planQuality(mode, device = { mobile: false }, dpr = 1) {
  const name = normaliseMode(mode);
  const mobileAuto = name === "AUTO" && device?.mobile === true;
  if (!mobileAuto) {
    const preset = name === "AUTO" ? "BALANCED" : name;
    return { mode: name, mobileAuto: false, adaptive: false, preset, antialias: preset !== "LOW", startScale: 1, minScale: 1, maxScale: 1, tiers: 1 };
  }
  const base = Math.min(Math.max(dpr || 1, 1), MOBILE_RATIO_CAP);
  return {
    mode: name, mobileAuto: true, adaptive: true, preset: MOBILE_TIERS[0].preset, antialias: false,
    startScale: clamp(roundTenth(MOBILE_START_RATIO / base), ADAPT.minScale, ADAPT.maxScale),
    minScale: ADAPT.minScale, maxScale: ADAPT.maxScale, tiers: MOBILE_TIERS.length,
  };
}

const share = (want, built) => (built > 0 ? Math.min(1, want / built) : 1);

/**
 * The renderer-level settings for a plan at a tier. Explicit modes and desktop Auto give today's preset values.
 * `builtPreset` is the preset the scene's assets were built with: particles are built once, so a lighter setting
 * shows a share of them (`rain`, `dust` are fractions of the built count).
 */
export function knobsFor(plan, tier = 0, builtPreset = plan.preset) {
  if (!plan.mobileAuto) {
    const counts = ATMOSPHERE_COUNTS[plan.preset];
    const built = ATMOSPHERE_COUNTS[builtPreset];
    return {
      preset: plan.preset, cap: PIXEL_RATIO_CAP[plan.preset], shadowSize: SHADOW_MAP_SIZE[plan.preset],
      windowShadow: plan.preset === "HIGH", shadowEvery: SHADOW_EVERY, rain: share(counts.rain, built.rain), dust: counts.dust > 0 ? share(counts.dust, built.dust) : 0,
    };
  }
  const t = MOBILE_TIERS[clamp(tier, 0, MOBILE_TIERS.length - 1)];
  return { preset: t.preset, cap: MOBILE_RATIO_CAP, shadowSize: t.shadowSize, windowShadow: false, shadowEvery: t.shadowEvery, rain: t.rain, dust: t.dust };
}

/** The canvas pixel ratio for a device pixel ratio, a cap and the controller's resolution scale. */
export function effectiveRatio(dpr, cap, scale = 1) {
  const base = Math.min(dpr || 1, cap);
  return scale === 1 ? base : round2(base * scale); // unscaled: exactly the plain min(dpr, cap)
}

function median(values) {
  const sorted = Float64Array.from(values).sort();
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * The Auto adaptation controller. Feed it frame times; it calls onChange({ scale, tier, reason }) when
 * the resolution scale or the tier should change. Time comes only from the arguments, so tests need no clock.
 *   frame(frameMs, nowMs)    one rendered frame
 *   reset(reason, nowMs)     tab hidden/shown or orientation changed: forget the window, skip warmup frames
 *   state()                  { scale, tier, medianMs, ceiling, frames }
 *   log                      the last ADAPT.logSize decisions (a ring buffer, oldest first)
 */
export function createQualityController({ start = {}, tiers = MOBILE_TIERS.length, config = {}, onChange = () => {} } = {}) {
  const cfg = { ...ADAPT, ...config };
  let scale = clamp(start.scale ?? cfg.maxScale, cfg.minScale, cfg.maxScale);
  let tier = clamp(start.tier ?? 0, 0, tiers - 1);
  let ceiling = cfg.maxScale;
  const ring = [];
  let skip = cfg.warmupFrames;
  let counter = 0;
  let lastMedian = null;
  let poorSince = null;
  let goodSince = null;
  let lastChangeAt = -Infinity;
  let lastDownAt = -Infinity;
  let lastUp = null; // { at, scale }
  let floorLogged = false;
  const log = [];

  function note(kind, nowMs, extra = {}) {
    log.push({ at: Math.round(nowMs), kind, scale, tier, medianMs: lastMedian === null ? null : round2(lastMedian), ...extra });
    if (log.length > cfg.logSize) log.shift();
  }
  function clearWindow(skipFrames) {
    ring.length = 0;
    skip = skipFrames;
    counter = 0;
    poorSince = null;
    goodSince = null;
  }
  function change(kind, nowMs) {
    lastChangeAt = nowMs;
    clearWindow(cfg.settleFrames);
    note(kind, nowMs);
    onChange({ scale, tier, reason: kind });
  }
  function stepDown(nowMs) {
    lastDownAt = nowMs;
    if (lastUp && nowMs - lastUp.at < cfg.bounceWindowMs && scale >= lastUp.scale - 1e-9) {
      ceiling = Math.max(cfg.minScale, round2(scale - cfg.step)); // that step up did not hold: do not try it again
    }
    if (scale > cfg.minScale + 1e-9) {
      scale = Math.max(cfg.minScale, round2(scale - cfg.step));
      return change("scale-down", nowMs);
    }
    if (tier < tiers - 1) {
      tier += 1;
      return change("tier-down", nowMs);
    }
    if (!floorLogged) { floorLogged = true; note("floor", nowMs); }
    poorSince = null;
  }
  function stepUp(nowMs) {
    const next = round2(Math.min(ceiling, cfg.maxScale, scale + cfg.step));
    if (next <= scale + 1e-9) { goodSince = null; return; }
    scale = next;
    lastUp = { at: nowMs, scale };
    floorLogged = false;
    change("scale-up", nowMs);
  }
  function decide(nowMs) {
    const m = median(ring);
    lastMedian = m;
    if (m > cfg.downAboveMs) {
      goodSince = null;
      poorSince ??= nowMs;
      if (nowMs - poorSince >= cfg.downAfterMs && nowMs - lastChangeAt >= cfg.downAfterMs) stepDown(nowMs);
    } else if (m < cfg.upBelowMs) {
      poorSince = null;
      goodSince ??= nowMs;
      if (nowMs - goodSince >= cfg.upAfterMs && nowMs - lastChangeAt >= cfg.upCooldownMs && nowMs - lastDownAt >= cfg.upLockAfterDownMs) stepUp(nowMs);
    } else {
      poorSince = null;
      goodSince = null;
    }
  }

  return {
    frame(frameMs, nowMs) {
      if (!Number.isFinite(frameMs) || frameMs <= 0) return;
      if (frameMs > cfg.maxFrameMs) { clearWindow(cfg.warmupFrames); return; }
      if (skip > 0) { skip -= 1; return; }
      ring.push(frameMs);
      if (ring.length > cfg.windowFrames) ring.shift();
      counter += 1;
      if (ring.length >= cfg.minSamples && counter % cfg.checkEvery === 0) decide(nowMs);
    },
    reset(reason, nowMs = 0) {
      clearWindow(cfg.warmupFrames);
      note(`reset:${reason}`, nowMs);
    },
    state: () => ({ scale, tier, medianMs: lastMedian === null ? null : round2(lastMedian), ceiling, frames: ring.length }),
    get log() { return log.map((entry) => ({ ...entry })); },
  };
}
