// quality-controller.js: device detection, the quality plan, and the Auto adaptation controller.
// The controller gets made-up frame times and timestamps, so no real clock or browser is involved.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ADAPT, MOBILE_TIERS, PIXEL_RATIO_CAP, SHADOW_MAP_SIZE, createQualityController, detectDevice, effectiveRatio,
  knobsFor, migrateStoredGraphics, normaliseMode, planQuality,
} from '../static/quality-controller.js';

const media = (matches) => (query) => ({ matches: matches.includes(query) });

test('detectDevice: touch phone is mobile, desktop and a narrow desktop window are not', () => {
  const phone = detectDevice({ matchMedia: media(['(pointer: coarse)', '(hover: none)']), navigator: { hardwareConcurrency: 8, userAgentData: { mobile: true } }, screen: { width: 412, height: 915 } });
  assert.equal(phone.mobile, true);
  assert.ok(phone.reasons.includes('pointer:coarse'));
  const desktop = detectDevice({ matchMedia: media(['(pointer: fine)', '(hover: hover)']), navigator: { hardwareConcurrency: 4, userAgentData: { mobile: false } }, screen: { width: 1920, height: 1080 } });
  assert.equal(desktop.mobile, false);
  const smallWindowOnBigScreen = detectDevice({ matchMedia: media(['(pointer: fine)', '(hover: hover)']), navigator: { userAgent: 'Mozilla/5.0 (Macintosh)' }, screen: { width: 1728, height: 1117 } });
  assert.equal(smallWindowOnBigScreen.mobile, false);
  const uaOnly = detectDevice({ matchMedia: media([]), navigator: { userAgent: 'Mozilla/5.0 (Linux; Android 14) Mobile Safari' }, screen: { width: 412, height: 915 } });
  assert.equal(uaOnly.mobile, true);
  assert.equal(detectDevice({}).mobile, false); // no browser at all: treated as a desktop
});

test('planQuality: desktop Auto is exactly the BALANCED preset and never adapts', () => {
  const auto = planQuality('AUTO', { mobile: false }, 2);
  const balanced = planQuality('BALANCED', { mobile: true }, 2);
  assert.equal(auto.preset, 'BALANCED');
  assert.equal(auto.adaptive, false);
  assert.equal(auto.antialias, true);
  assert.deepEqual(knobsFor(auto), knobsFor(balanced));
  assert.deepEqual(knobsFor(auto), { preset: 'BALANCED', cap: 1.5, shadowSize: 1024, windowShadow: false, shadowEvery: 2, rain: 1, dust: 1 });
  for (const preset of ['LOW', 'BALANCED', 'HIGH']) {
    const k = knobsFor(planQuality(preset, { mobile: true }, 3));
    assert.equal(k.cap, PIXEL_RATIO_CAP[preset]);
    assert.equal(k.shadowSize, SHADOW_MAP_SIZE[preset]);
    assert.equal(planQuality(preset, { mobile: true }, 3).adaptive, false, 'an explicit choice is never adapted');
  }
});

test('planQuality: mobile Auto starts near pixel ratio 1.0 with antialiasing off, and is adaptive', () => {
  const plan = planQuality('AUTO', { mobile: true }, 2.625);
  assert.equal(plan.adaptive, true);
  assert.equal(plan.antialias, false);
  assert.equal(plan.startScale, 0.7);
  assert.equal(effectiveRatio(2.625, knobsFor(plan, 0).cap, plan.startScale), 1.05);
  assert.equal(planQuality('AUTO', { mobile: true }, 1).startScale, 1);
  const medium = knobsFor(plan, 0);
  assert.ok(medium.shadowSize < SHADOW_MAP_SIZE.BALANCED && medium.shadowSize > 0);
  assert.ok(medium.rain < 1 && medium.dust < 1);
  const low = knobsFor(plan, 1);
  assert.equal(low.preset, 'LOW');
  assert.equal(low.shadowSize, 0);
  assert.equal(knobsFor(plan, 99).preset, MOBILE_TIERS.at(-1).preset, 'a tier past the end is the last tier');
});

test('effectiveRatio: unscaled value is the plain min(dpr, cap), as before', () => {
  assert.equal(effectiveRatio(1.3333, 1.5), 1.3333);
  assert.equal(effectiveRatio(3, 1.5), 1.5);
  assert.equal(effectiveRatio(3, 1.5, 0.6), 0.9);
});

test('normaliseMode and migrateStoredGraphics', () => {
  assert.equal(normaliseMode('balanced'), 'BALANCED');
  assert.equal(normaliseMode('nonsense'), 'AUTO');
  assert.equal(migrateStoredGraphics(null), 'AUTO');
  assert.equal(migrateStoredGraphics({ graphics: 'BALANCED' }), 'AUTO', 'the old saved default is not a choice');
  assert.equal(migrateStoredGraphics({ graphics: 'LOW' }), 'LOW');
  assert.equal(migrateStoredGraphics({ graphics: 'HIGH' }), 'HIGH');
  assert.equal(migrateStoredGraphics({ graphics: 'BALANCED', gfxV: 2 }), 'BALANCED', 'a version 2 BALANCED is an explicit Medium');
  assert.equal(migrateStoredGraphics({ graphics: 'AUTO', gfxV: 2 }), 'AUTO');
});

// ---- controller ---------------------------------------------------------------------------------

function rig(options = {}) {
  const changes = [];
  const controller = createQualityController({ start: { scale: 1 }, tiers: 2, onChange: (c) => changes.push(c), ...options });
  let at = 0;
  // Feed `seconds` of frames of `frameMs` each; returns nothing, `at` advances.
  const feed = (frameMs, seconds) => {
    const end = at + seconds * 1000;
    while (at < end) { at += frameMs; controller.frame(frameMs, at); }
  };
  return { controller, changes, feed, now: () => at, skipWarmup: () => feed(16.7, 0.6) };
}

test('controller: warmup frames are ignored, even when they are very slow', () => {
  const r = rig();
  for (let i = 0; i < ADAPT.warmupFrames; i++) { r.controller.frame(90, (i + 1) * 90); }
  assert.equal(r.controller.state().frames, 0);
  assert.equal(r.changes.length, 0);
});

test('controller: steps the scale down only after about 2 s of median over 33 ms', () => {
  const r = rig();
  r.skipWarmup();
  r.feed(45, 1.5);
  assert.equal(r.changes.length, 0, 'not yet: the median needs a while to turn slow, then 2 s more');
  r.feed(45, 2.5);
  assert.equal(r.changes.length, 1);
  assert.deepEqual({ scale: r.changes[0].scale, tier: r.changes[0].tier, reason: r.changes[0].reason }, { scale: 0.9, tier: 0, reason: 'scale-down' });
});

test('controller: keeps stepping down 0.1 at a time, then drops one tier at the minimum scale, then stops', () => {
  const r = rig();
  r.skipWarmup();
  r.feed(50, 40);
  const reasons = r.changes.map((c) => c.reason);
  assert.deepEqual(reasons.slice(0, 4), ['scale-down', 'scale-down', 'scale-down', 'scale-down']);
  assert.equal(r.changes.filter((c) => c.reason === 'scale-down').at(-1).scale, ADAPT.minScale);
  assert.equal(reasons.filter((x) => x === 'tier-down').length, 1);
  assert.equal(r.controller.state().tier, 1);
  assert.equal(r.controller.state().scale, ADAPT.minScale);
  assert.equal(r.changes.length, 5, 'nothing more to give up: it stays at the floor');
  assert.ok(r.controller.log.some((e) => e.kind === 'floor'));
  r.feed(50, 20);
  assert.equal(r.changes.length, 5);
  // spacing: no two decisions closer than the down delay
  const stamps = r.controller.log.filter((e) => e.kind.endsWith('down')).map((e) => e.at);
  for (let i = 1; i < stamps.length; i++) assert.ok(stamps[i] - stamps[i - 1] >= ADAPT.downAfterMs, `steps ${i - 1} and ${i} too close`);
});

test('controller: steps up only after about 6 s of median under 20 ms, one step per 5 s', () => {
  const r = rig({ start: { scale: 0.7 } });
  r.skipWarmup();
  r.feed(12, 4);
  assert.equal(r.changes.length, 0, '4 s of fast frames is not enough');
  r.feed(12, 3);
  assert.equal(r.changes.length, 1);
  assert.equal(r.changes[0].reason, 'scale-up');
  assert.equal(r.changes[0].scale, 0.8);
  r.feed(12, 4);
  assert.equal(r.changes.length, 1, 'a second step up needs a fresh 6 s and the 5 s cooldown');
  r.feed(12, 4);
  assert.equal(r.changes.length, 2);
  assert.equal(r.changes[1].scale, 0.9);
  r.feed(12, 30);
  assert.equal(r.controller.state().scale, 1, 'never above the maximum');
  assert.equal(r.changes.every((c) => c.scale <= 1), true);
});

test('controller: frames between 20 and 33 ms hold the current scale', () => {
  const r = rig({ start: { scale: 0.8 } });
  r.skipWarmup();
  r.feed(26, 60);
  assert.equal(r.changes.length, 0);
});

test('controller: no thrash when the load alternates; a failed step up caps the scale', () => {
  const r = rig({ start: { scale: 0.7 } });
  r.skipWarmup();
  r.feed(12, 7);                       // fast: up to 0.8
  assert.equal(r.controller.state().scale, 0.8);
  r.feed(50, 5);                       // slow right after: back down to 0.7, and 0.8 is now off limits
  assert.equal(r.controller.state().scale, 0.7);
  assert.equal(r.controller.state().ceiling, 0.7);
  r.feed(12, 60);                      // fast for a long time: it must not go back to 0.8
  assert.equal(r.controller.state().scale, 0.7);
  assert.ok(r.changes.length <= 2);
});

test('controller: a step up is blocked for 10 s after a step down', () => {
  const r = rig({ start: { scale: 1 } });
  r.skipWarmup();
  r.feed(50, 5);
  assert.equal(r.changes.at(-1).reason, 'scale-down');
  const downAt = r.controller.log.find((e) => e.kind === 'scale-down').at;
  r.feed(12, (downAt + 9500 - r.now()) / 1000);
  assert.equal(r.changes.length, 1, 'no step up within 10 s of the step down');
  r.feed(12, 10);
  assert.equal(r.changes.at(-1).reason, 'scale-up');
  const upAt = r.controller.log.find((e) => e.kind === 'scale-up').at;
  assert.ok(upAt - downAt >= ADAPT.upLockAfterDownMs, `up ${upAt - downAt} ms after down`);
});

test('controller: reset (tab hidden, orientation change) drops the window and skips warmup frames', () => {
  const r = rig();
  r.skipWarmup();
  r.feed(50, 1.5);                     // almost a decision
  r.controller.reset('visibility', r.now());
  for (let i = 0; i < ADAPT.warmupFrames; i++) r.controller.frame(200, r.now() + i); // a resumed tab's slow frames
  assert.equal(r.controller.state().frames, 0);
  r.feed(50, 1.2);
  assert.equal(r.changes.length, 0, 'the 2 s clock restarted with the reset');
  assert.ok(r.controller.log.some((e) => e.kind === 'reset:visibility'));
});

test('controller: a frame longer than 1 s (sleeping tab) is not a measurement', () => {
  const r = rig();
  r.skipWarmup();
  r.feed(12, 1);
  r.controller.frame(5000, r.now() + 5000);
  assert.equal(r.controller.state().frames, 0, 'the window was cleared');
  assert.equal(r.changes.length, 0);
});

test('controller: the log is a ring buffer of the last decisions', () => {
  const r = rig({ config: { logSize: 3 } });
  for (let i = 0; i < 6; i++) r.controller.reset(`r${i}`, i);
  assert.equal(r.controller.log.length, 3);
  assert.equal(r.controller.log[0].kind, 'reset:r3');
});
