// layoutCallouts (task 13.4): six callouts never overlap each other or the HUD zones, and stay in the viewport.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { layoutCallouts, reservedZones, rectsIntersect } from '../static/bhoot-vision.js';

const inside = (r, { w, h }) => r.x >= 0 && r.y >= 0 && r.x + r.w <= w && r.y + r.h <= h;

// Anchors as the projected objects can land: spread over the desk, at the edges, in HUD zones, off screen.
const ANCHORS = {
  '1280x720': [[560, 420], [640, 380], [780, 330], [700, 450], [820, 400], [1180, 380]],
  '390x844': [[120, 500], [190, 470], [300, 430], [250, 560], [330, 520], [378, 300]],
};
const STRESS = [[10, 10], [380, 10], [200, 840], [-50, 400], [500, 900], [150, 100]]; // corners, HUD, off screen

for (const [viewport, anchors] of [
  [{ w: 1280, h: 720 }, ANCHORS['1280x720']],
  [{ w: 390, h: 844 }, ANCHORS['390x844']],
  [{ w: 1280, h: 720 }, STRESS],
  [{ w: 390, h: 844 }, STRESS],
]) {
  test(`six callouts at ${viewport.w}x${viewport.h} (anchors ${JSON.stringify(anchors[0])}...): no overlaps, inside bounds`, () => {
    const reserved = reservedZones(viewport, [{ x: Math.round((viewport.w - Math.min(720, viewport.w - 16)) / 2), y: viewport.h - 98 - 44, w: Math.min(720, viewport.w - 16), h: 44 }]);
    const items = anchors.map(([x, y], i) => ({ id: `c${i}`, anchor: { x, y }, w: Math.min(280, viewport.w - 16), h: 60 }));
    const placed = layoutCallouts(items, viewport, reserved);
    assert.equal(placed.length, 6);
    placed.forEach((r, i) => {
      assert.equal(r.placed, true, `${r.id} found a free spot`);
      assert.ok(inside(r, viewport), `${r.id} inside the viewport: ${JSON.stringify(r)}`);
      for (const zone of reserved) assert.ok(!rectsIntersect(r, zone), `${r.id} clear of ${JSON.stringify(zone)}`);
      for (const other of placed.slice(i + 1)) assert.ok(!rectsIntersect(r, other), `${r.id} clear of ${other.id}`);
    });
  });
}

test('a single callout sits beside its object and keeps its preferred side', () => {
  const viewport = { w: 1280, h: 720 };
  const [r] = layoutCallouts([{ id: 'a', anchor: { x: 640, y: 400 }, w: 280, h: 60 }], viewport, reservedZones(viewport));
  assert.equal(r.side, 'right');
  assert.ok(r.x > 640 && Math.abs(r.y + 30 - 400) < 40);
  const [l] = layoutCallouts([{ id: 'a', anchor: { x: 640, y: 400 }, w: 280, h: 60, prefer: 'left' }], viewport, reservedZones(viewport));
  assert.equal(l.side, 'left');
});

test('reserved zones cover the case board, captions band, controls band and gear', () => {
  const zones = reservedZones({ w: 1280, h: 720 });
  assert.deepEqual(zones[0], { x: 0, y: 0, w: 320, h: 230 });
  assert.equal(zones[1].h, 140);
  assert.deepEqual(zones[2], { x: 0, y: 630, w: 1280, h: 90 });
  assert.deepEqual(zones[3], { x: 1220, y: 0, w: 60, h: 60 });
});
