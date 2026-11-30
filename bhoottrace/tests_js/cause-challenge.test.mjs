// The cause challenge in BHOOT_VISION_READY: the player points at the object that created the
// second guest before the lens can be raised. The Story_Director sends no request for it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createClock, createFakeApi, runPath } from './support.mjs';
import { createStoryDirector } from '../static/story-director.js';
import { DELIVERY, HINTS, OBJECTIVES, SCRIPT_LINES, STATE_DEFINITIONS } from '../static/story-data.js';

const INCIDENT = [{ type: 'HEALTH_OK' }, { type: 'ASSETS_READY' }, 'ENTER', 'SELECT_SLIP'];
const TO_CHALLENGE = { '4A': [...INCIDENT, 'CHOOSE_NEW_SLIP'], '4B': [...INCIDENT, 'CHOOSE_CARBON', 'CHOOSE_RECONSTRUCT'] };
const LINES_DONE = [{ type: 'SKIP' }, { type: 'SKIP' }]; // D-05, then the prompt C-01
const WRONG = { CHOOSE_CAUSE_BELL: ['bell', 'C-02'], CHOOSE_CAUSE_FIRST_SLIP: ['first-slip', 'C-03'] };

function setup() {
  const clock = createClock();
  const fake = createFakeApi({ clock });
  const director = createStoryDirector({ api: fake.api, clock });
  return { clock, fake, director };
}
async function challenge(branch, { skip = true } = {}) {
  const t = setup();
  await runPath(t.director, TO_CHALLENGE[branch], { clock: t.clock, stopAt: ['BHOOT_VISION_READY'] });
  assert.equal(t.director.state, 'BHOOT_VISION_READY');
  if (skip) for (const event of LINES_DONE) assert.equal(t.director.dispatch(event).accepted, true);
  return t;
}
const named = (director, name) => director.records.filter((r) => r.type === 'story-event' && r.name === name);
const reasons = (director) => Object.fromEntries(director.context.interactions.map((i) => [i.event, i.reason]));

for (const branch of ['4A', '4B']) {
  test(`${branch}: wrong choices, repeated, change nothing and send no request`, async () => {
    const { director, fake } = await challenge(branch);
    const calls = fake.calls.length;
    const before = JSON.stringify(director.context);
    for (let round = 0; round < 3; round += 1) {
      for (const [event, [choice, line]] of Object.entries(WRONG)) {
        assert.deepEqual(director.dispatch({ type: event }), { accepted: true }, 'repeatable at once');
        assert.equal(director.records.filter((r) => r.type === 'line').at(-1).id, line);
        assert.equal(named(director, 'CAUSE_REJECTED').at(-1).choice, choice);
      }
    }
    assert.equal(named(director, 'CAUSE_REJECTED').length, 6);
    assert.equal(named(director, 'CAUSE_IDENTIFIED').length, 0);
    assert.equal(fake.calls.length, calls, 'no request');
    assert.equal(JSON.stringify(director.context), before, 'state and context unchanged');
    assert.equal(director.state, 'BHOOT_VISION_READY');
    assert.equal(reasons(director).ACTIVATE_LENS, 'cause-pending');
    assert.equal(director.dispatch({ type: 'ACTIVATE_LENS' }).accepted, false);
  });

  test(`${branch}: the second slip identifies the cause from real values and unlocks the lens`, async () => {
    const { director, fake, clock } = await challenge(branch);
    const calls = fake.calls.length;
    director.dispatch({ type: 'CHOOSE_CAUSE_BELL' });
    assert.equal(director.dispatch({ type: 'CHOOSE_CAUSE_SECOND_SLIP' }).accepted, true);
    assert.equal(fake.calls.length, calls, 'no request');
    const [found] = named(director, 'CAUSE_IDENTIFIED');
    const { duplicate } = director.context;
    assert.deepEqual([found.page, found.slips, found.receipts], [duplicate.page, duplicate.slips, duplicate.receipts]);
    assert.equal(found.slips.length, 2);
    assert.notEqual(found.slips[0], found.slips[1]);
    assert.equal(director.records.filter((r) => r.type === 'line').at(-1).id, 'C-04');
    assert.deepEqual(director.records.filter((r) => r.type === 'objective').at(-1).id, 'O-05');
    assert.equal(reasons(director).ACTIVATE_LENS, null);
    for (const event of Object.keys(WRONG).concat('CHOOSE_CAUSE_SECOND_SLIP')) {
      assert.equal(reasons(director)[event], 'identified');
      assert.equal(director.dispatch({ type: event }).accepted, false);
    }
    assert.equal(director.dispatch({ type: 'ACTIVATE_LENS' }).accepted, true);
    await runPath(director, [], { clock, stopAt: ['REALITY_REVEAL', 'ERROR_RECOVERY'] });
    assert.equal(director.state, 'REALITY_REVEAL');
  });
}

test('the choices wait for D-05 and C-01, and SKIP ends each line', async () => {
  const { director } = await challenge('4A', { skip: false });
  assert.equal(director.context.line, 'D-05');
  assert.equal(reasons(director).CHOOSE_CAUSE_BELL, 'reading');
  assert.equal(director.dispatch({ type: 'CHOOSE_CAUSE_SECOND_SLIP' }).accepted, false);
  director.dispatch({ type: 'SKIP' });
  assert.equal(director.context.line, 'C-01');
  director.dispatch({ type: 'SKIP' });
  assert.equal(director.context.line, null);
  assert.equal(reasons(director).CHOOSE_CAUSE_SECOND_SLIP, null);
});

test('the challenge events are rejected outside BHOOT_VISION_READY and in ERROR_RECOVERY', async () => {
  const t = setup();
  for (const type of Object.keys(WRONG).concat('CHOOSE_CAUSE_SECOND_SLIP')) {
    assert.equal(t.director.dispatch({ type }).accepted, false, `${type} in LOADING`);
  }
  await runPath(t.director, INCIDENT, { clock: t.clock, stopAt: ['RETRY_DECISION'] });
  assert.equal(t.director.dispatch({ type: 'CHOOSE_CAUSE_SECOND_SLIP' }).accepted, false);
  // A failed lens read ends in ERROR_RECOVERY, where the challenge does nothing.
  t.fake.inject('trace', 'no-reply', { when: () => t.director.state === 'BHOOT_VISION_READY' });
  await runPath(t.director, ['CHOOSE_NEW_SLIP', 'ACTIVATE_LENS'], { clock: t.clock, stopAt: ['ERROR_RECOVERY'] });
  assert.equal(t.director.state, 'ERROR_RECOVERY');
  const seen = t.director.records.length;
  for (const type of Object.keys(WRONG).concat('CHOOSE_CAUSE_SECOND_SLIP')) {
    assert.equal(t.director.dispatch({ type }).accepted, false);
  }
  assert.equal(t.director.records.length, seen);
});

test('the challenge text is data: O-CAUSE, its Hint and the written lines', () => {
  assert.equal(OBJECTIVES['O-CAUSE'].text, 'Point to what created the second guest.');
  assert.equal(HINTS['O-CAUSE'].text, 'Compare the two slip numbers in the guestbook.');
  assert.deepEqual(['C-01', 'C-02', 'C-03', 'C-04'].map((id) => [DELIVERY[id].delivery, DELIVERY[id].readingEstimate >= 2.5]),
    Array(4).fill(['Written', true]));
  assert.equal(SCRIPT_LINES['C-01'].text, 'Two signatures. One guest. What made the register remember you twice?');
  assert.deepEqual(STATE_DEFINITIONS.BHOOT_VISION_READY.interactions.map((i) => i.label).slice(0, 3),
    ['The bell', 'The first slip', 'The second slip']);
  assert.equal(STATE_DEFINITIONS.BHOOT_VISION_READY.tension, 2);
});
