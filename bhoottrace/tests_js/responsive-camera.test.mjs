// responsive-camera.js: the framing for narrow and short windows (mobile pass 2).
// Pure math, so every case runs in Node. The browser check (check_responsive.mjs) repeats the "key objects are in view"
// test with the real THREE camera and the live hero bounds.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ANCHORS, ANCHOR_NAMES, ROOM_LIMITS, insideRoom, portraitPose } from '../static/camera-director.js';
import {
  ANCHOR_FOCUS, DESKTOP_ASPECT, FULL_ASPECT, MAX_BACK, MIN_FILL_BACK, anchorAdjustment, anchorView, focusBoxes, projectPoint,
  responsivePose, safeRect, screenRect, strength, viewOf,
} from '../static/responsive-camera.js';

const DESKTOP = { width: 1920, height: 1080 };
const PHONES = [[360, 800], [390, 844], [412, 915], [430, 932]];
const LANDSCAPE = [[800, 360], [844, 390], [915, 412], [932, 430], [640, 360]];
const FOCUSED = Object.keys(ANCHOR_FOCUS);

test('desktop identity: at 16:9 and wider every anchor pose is returned with EXACTLY its design values', () => {
  for (const name of ANCHOR_NAMES) {
    for (const view of [DESKTOP, { width: 1280, height: 720 }, { width: 2560, height: 1080 }, 16 / 9, { width: 1600, height: 900 }]) {
      const out = responsivePose(ANCHORS[name], view, { to: name });
      assert.deepEqual([out.position, out.target, out.fov], [ANCHORS[name].position, ANCHORS[name].target, ANCHORS[name].fov], `${name} at ${JSON.stringify(view)}`);
    }
  }
  // and mid-transition, and without any blend information
  const mid = { position: [0.2, 1.4, 0.9], target: [0, 1, -0.2], fov: 44 };
  assert.deepEqual(responsivePose(mid, DESKTOP, { from: 'DESK', to: 'BELL', t: 0.37 }), mid);
  assert.deepEqual(responsivePose(mid, DESKTOP), mid);
});

test('strength: 0 on a desktop-shaped window, 1 on phones and tablets, a ramp in between, 1 on a short window of any width', () => {
  assert.equal(strength(DESKTOP), 0);
  assert.equal(strength(16 / 9), 0);
  assert.equal(strength({ width: 1440, height: 900 }), 0); // 16:10
  for (const [w, h] of PHONES) assert.equal(strength({ width: w, height: h }), 1);
  assert.equal(strength({ width: 768, height: 1024 }), 1);
  assert.equal(strength({ width: 1024, height: 768 }), 1); // 4:3 tablet on its side
  for (const [w, h] of LANDSCAPE) assert.equal(strength({ width: w, height: h }), 1, `${w}x${h}`);
  const mid = (DESKTOP_ASPECT + FULL_ASPECT) / 2;
  const s = strength({ width: mid * 900, height: 900 });
  assert.ok(s > 0.4 && s < 0.6, String(s));
});

test('viewOf accepts a size, a pair of numbers or a bare aspect', () => {
  assert.equal(viewOf({ width: 360, height: 800 }).aspect, 0.45);
  assert.equal(viewOf(360, 800).aspect, 0.45);
  assert.equal(viewOf(1.5).aspect, 1.5);
  assert.ok(viewOf(1.5).height >= 520, 'a bare aspect is a tall-enough window');
});

test('9:16 portrait (360 x 640), 20:9 portrait (360 x 800) and 9:20: every focused anchor keeps its key objects inside the safe rectangle', () => {
  for (const [w, h] of [[360, 640], [360, 800], [360, 900], [320, 700]]) {
    for (const name of FOCUSED) {
      const a = anchorAdjustment(name, { width: w, height: h }, ANCHORS[name]);
      assert.ok(a.fits, `${name} at ${w}x${h}: ${JSON.stringify(a)}`);
    }
  }
});

test('4:3 tablet (768 x 1024 and 1024 x 768) and phones on their side: the key objects fit as well', () => {
  for (const [w, h] of [[768, 1024], [1024, 768], ...LANDSCAPE, ...PHONES]) {
    for (const name of FOCUSED) {
      const a = anchorAdjustment(name, { width: w, height: h }, ANCHORS[name]);
      assert.ok(a.fits, `${name} at ${w}x${h}: ${JSON.stringify({ back: a.back, shift: a.shift, rect: a.rect })}`);
    }
  }
});

test('anchorView projects every key object centre inside the viewport with a 6 percent margin and clear of the top and bottom bars', () => {
  for (const [w, h] of [...PHONES, ...LANDSCAPE, [768, 1024], [1024, 768]]) {
    const safe = safeRect({ width: w, height: h });
    const aspect = w / h;
    for (const name of FOCUSED) {
      const pose = anchorView(name, { width: w, height: h });
      for (const box of focusBoxes(name)) {
        const c = box[0].map((v, i) => (v + box[1][i]) / 2);
        const p = projectPoint(pose, aspect, c);
        assert.ok(p, `${name}: behind the camera at ${w}x${h}`);
        assert.ok(p.x >= 0.06 && p.x <= 0.94, `${name} x ${p.x.toFixed(3)} at ${w}x${h}`);
        assert.ok(p.y >= safe.top && p.y <= 1 - safe.bottom, `${name} y ${p.y.toFixed(3)} at ${w}x${h}`);
      }
    }
  }
});

test('clamping: the camera stays inside the room, the pull-back is bounded, and the dolly-in stops short of the object', () => {
  for (const [w, h] of [...PHONES, ...LANDSCAPE, [320, 900], [360, 1000], [768, 1024]]) {
    for (const name of FOCUSED) {
      const a = anchorAdjustment(name, { width: w, height: h }, ANCHORS[name]);
      assert.ok(a.back >= MIN_FILL_BACK - 1e-9 && a.back <= MAX_BACK + 1e-9, `${name} back ${a.back}`);
      const pose = anchorView(name, { width: w, height: h });
      assert.ok(insideRoom(pose.position), `${name} outside the room at ${w}x${h}: ${pose.position}`);
      assert.ok(pose.position.every(Number.isFinite) && pose.target.every(Number.isFinite) && pose.fov > 0 && pose.fov < 120);
      // only the RESULT card is ever approached
      if (name !== 'RESULT') assert.ok(a.back >= 1 - 1e-9, `${name} came closer than designed`);
      // the camera never goes through the desk top
      assert.ok(pose.position[1] > 1.02, `${name} camera at desk height`);
    }
  }
  assert.ok(ROOM_LIMITS.max[2] >= 2.8);
});

test('monotonic: below 1.2 (the portrait range) a narrower window never needs LESS pull-back for the same wide anchor', () => {
  for (const name of ['SLIP', 'GUESTBOOK', 'BHOOT_VISION', 'RESTORED']) {
    let last = 1;
    for (let aspect = 1.2; aspect >= 0.45; aspect -= 0.01) {
      const a = anchorAdjustment(name, { width: Math.round(900 * aspect), height: 900 }, ANCHORS[name]);
      assert.ok(a.back >= last - 0.06, `${name}: back ${a.back.toFixed(3)} after ${last.toFixed(3)} at aspect ${aspect.toFixed(2)}`);
      last = Math.max(last, a.back);
    }
  }
});

test('the strength ramp is continuous: no jump as a tablet window crosses the desktop threshold', () => {
  for (const name of FOCUSED) {
    let prev = null;
    for (let aspect = 1.7; aspect >= 1.3; aspect -= 0.005) {
      const pose = responsivePose(ANCHORS[name], { width: Math.round(900 * aspect), height: 900 }, { to: name });
      if (prev) {
        const move = Math.hypot(...pose.position.map((v, i) => v - prev.position[i]));
        assert.ok(move < 0.2, `${name} jumped ${move.toFixed(3)} m at aspect ${aspect.toFixed(3)}`);
      }
      prev = pose;
    }
  }
});

test('GUESTBOOK on a phone shows the whole open book and the landing key, which the 16:9 shot crops', () => {
  const pose = anchorView('GUESTBOOK', { width: 360, height: 800 });
  const r = screenRect(pose, 360 / 800, focusBoxes('GUESTBOOK'));
  assert.ok(r.x0 >= 0.06 && r.x1 <= 0.94, JSON.stringify(r));
  const wide = screenRect(ANCHORS.GUESTBOOK, 16 / 9, focusBoxes('GUESTBOOK'));
  assert.ok(wide.x0 < 0.06, `the design shot crops the book (x0 ${wide.x0.toFixed(2)}), which is why the phone pulls back`);
});

test('RESULT: the YOUR REPAIR desk card is brought closer on a phone, to at least 45 percent of the screen width, never further away than designed', () => {
  for (const [w, h] of PHONES) {
    const aspect = w / h;
    const a = anchorAdjustment('RESULT', { width: w, height: h }, ANCHORS.RESULT);
    assert.ok(a.back < 1, `back ${a.back}`);
    const designed = screenRect(portraitPose(ANCHORS.RESULT, aspect), aspect, focusBoxes('RESULT'));
    const pose = anchorView('RESULT', { width: w, height: h });
    const now = screenRect(pose, aspect, focusBoxes('RESULT'));
    assert.ok(now.x1 - now.x0 >= 0.45, `card width ${(now.x1 - now.x0).toFixed(2)} at ${w}x${h}`);
    assert.ok(now.x1 - now.x0 > 1.6 * (designed.x1 - designed.x0), 'clearly larger than the portrait-compensated design shot');
  }
});

test('a transition between two anchors is a continuous blend of their adjustments (t = 0 is the first anchor, t = 1 the second)', () => {
  const view = { width: 360, height: 800 };
  const at = (t) => responsivePose(ANCHORS.GUESTBOOK, view, { from: 'DESK', to: 'GUESTBOOK', t });
  assert.deepEqual(at(1), anchorView('GUESTBOOK', view));
  const start = responsivePose(ANCHORS.DESK, view, { from: 'DESK', to: 'GUESTBOOK', t: 0 });
  assert.deepEqual(start, anchorView('DESK', view));
  let prev = start;
  const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
  for (let i = 1; i <= 20; i++) { // the design pose moves from DESK to GUESTBOOK as the director would move it
    const t = i / 20;
    const design = { position: mix(ANCHORS.DESK.position, ANCHORS.GUESTBOOK.position, t), target: mix(ANCHORS.DESK.target, ANCHORS.GUESTBOOK.target, t), fov: ANCHORS.DESK.fov + (ANCHORS.GUESTBOOK.fov - ANCHORS.DESK.fov) * t };
    const p = responsivePose(design, view, { from: 'DESK', to: 'GUESTBOOK', t });
    assert.ok(Math.hypot(...p.position.map((v, k) => v - prev.position[k])) < 0.35, `step ${i}`);
    prev = p;
  }
});

test('anchors without a focus (OPENING, BHOOT_VISION wide fallbacks, unknown names) and a missing blend keep the portrait-compensated pose', () => {
  const view = { width: 390, height: 844 };
  assert.deepEqual(responsivePose(ANCHORS.OPENING, view, { to: 'OPENING' }), portraitPose(ANCHORS.OPENING, 390 / 844));
  assert.deepEqual(responsivePose(ANCHORS.OPENING, view, { to: 'NOT_AN_ANCHOR' }), portraitPose(ANCHORS.OPENING, 390 / 844));
  assert.deepEqual(responsivePose(ANCHORS.DESK, view), portraitPose(ANCHORS.DESK, 390 / 844));
  assert.deepEqual(responsivePose(ANCHORS.DESK, view, 'NOT_AN_ANCHOR'), portraitPose(ANCHORS.DESK, 390 / 844));
});

test('the design pose is never modified (the director owns it)', () => {
  const copy = JSON.stringify(ANCHORS);
  for (const name of ANCHOR_NAMES) responsivePose(ANCHORS[name], { width: 360, height: 800 }, { to: name });
  assert.equal(JSON.stringify(ANCHORS), copy);
});
