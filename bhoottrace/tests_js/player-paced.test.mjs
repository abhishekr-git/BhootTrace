// Player-paced mode (settings.playerPaced): the player controls the pace of the four key discoveries.
// The default (timed) mode must stay exactly as it was: none of the new interactions exist there.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createClock, createFakeApi, flush, runPath } from './support.mjs';
import { PLAYER_EVENTS, createStoryDirector } from '../static/story-director.js';
import { NEEDS_ACK_LINES, PACED_EVENTS } from '../static/story-data.js';
import { GOT_IT_LABEL, createDialogue } from '../static/dialogue.js';
import { createAccessibleLayer } from '../static/accessible-layer.js';

const PACED = { playerPaced: true };
const START = [{ type: 'HEALTH_OK' }, { type: 'ASSETS_READY' }, 'ENTER', 'SELECT_SLIP'];
const BRANCHES = {
  '4A': [...START, 'CHOOSE_NEW_SLIP', 'ACTIVATE_LENS', 'CHOOSE_REUSE_SLIP'],
  '4B': [...START, 'CHOOSE_CARBON', 'CHOOSE_RECONSTRUCT', 'ACTIVATE_LENS', 'CHOOSE_REUSE_SLIP'],
};
const TEN_MINUTES = 10 * 60 * 1000;
const END = ['CASE_COMPLETE', 'ERROR_RECOVERY'];

function setup(...args) {
  const settings = args.length > 0 ? args[0] : PACED;
  const clock = createClock();
  const fake = createFakeApi({ clock });
  const director = createStoryDirector({ api: fake.api, clock, settings });
  return { clock, fake, director };
}
const recordsOf = (director, type) => director.records.filter((item) => item.type === type);
const eventNames = (director) => recordsOf(director, 'story-event').map((item) => item.name);
const lineIds = (director) => recordsOf(director, 'line').map((item) => item.id);
const interactionOf = (director, event) => director.context.interactions.find((item) => item.event === event);

/** Play to the end with the player taking every gate; returns the director. */
async function play(branch, options = {}) {
  const settings = 'settings' in options ? options.settings : PACED;
  const ctx = setup(settings);
  await runPath(ctx.director, BRANCHES[branch], { clock: ctx.clock, settings, stopAt: END });
  return ctx;
}

for (const branch of ['4A', '4B']) {
  test(`${branch}: the whole story plays in player-paced mode, the player taking every gate`, async () => {
    const { director, fake } = await play(branch);
    assert.equal(director.state, 'CASE_COMPLETE');
    assert.equal(director.context.branch, branch);
    const names = eventNames(director);
    for (const name of ['RECEIVER_LIFTED', 'APPARITION_INSPECTED', 'ROOT_CAUSE_ACKNOWLEDGED']) {
      assert.equal(names.filter((n) => n === name).length, 1, name);
    }
    assert.ok(names.indexOf('RECEIVER_LIFTED') < names.indexOf('ACKNOWLEDGEMENT_LOST'));
    assert.ok(names.indexOf('APPARITION_MANIFESTED') < names.indexOf('APPARITION_INSPECTED'));
    assert.ok(names.indexOf('APPARITION_INSPECTED') < names.indexOf('CAUSE_IDENTIFIED'));
    assert.ok(names.indexOf('ROOT_CAUSE_ACKNOWLEDGED') < names.indexOf('REPAIR_SELECTED'));
    // Real values: the second Entry of the duplicate page.
    const inspected = recordsOf(director, 'story-event').find((item) => item.name === 'APPARITION_INSPECTED');
    const { duplicate } = director.context;
    assert.deepEqual(
      [inspected.page, inspected.slip, inspected.receipt, inspected.guest],
      [duplicate.page, duplicate.slips[1], duplicate.receipts[1], duplicate.guest],
    );
    assert.equal(fake.entries(duplicate.page).length, 2);
    // The objective, the written line and the order of the story states.
    assert.ok(recordsOf(director, 'objective').some((item) => item.id === 'O-APPARITION'));
    const lines = lineIds(director);
    assert.ok(lines.indexOf('T-11') < lines.indexOf('A-01') && lines.indexOf('A-01') < lines.indexOf('D-05'));
    const states = recordsOf(director, 'state').map((item) => item.state);
    assert.ok(states.indexOf('APPARITION_MANIFESTED') < states.indexOf('BHOOT_VISION_READY'));
    assert.ok(states.indexOf('ROOT_CAUSE_DISCOVERED') < states.indexOf('REPAIR_DECISION'));
    // Only the telephone warning (D-02, with D-01 read as part of the same note) and the final message (D-12) need "Got it".
    assert.deepEqual([...NEEDS_ACK_LINES], ['D-02', 'D-12']);
    const acked = recordsOf(director, 'line').filter((item) => item.needsAck === true).map((item) => item.id);
    assert.deepEqual(acked, ['D-02', 'D-12']);
    const all = recordsOf(director, 'line');
    const d01 = all.find((item) => item.id === 'D-01');
    assert.deepEqual([d01.together, d01.holdMs], [true, 0]);
    assert.equal(all.indexOf(all.find((item) => item.id === 'D-02')) - all.indexOf(d01), 1, 'D-01 and D-02 arrive together, no beat between');
    for (const line of all) {
      if (line.needsAck) assert.equal(line.holdMs, 0, line.id);
      else if (line.together) assert.equal(line.holdMs, 0, line.id);
      else if (line.kind === 'Investigator') assert.ok(line.holdMs >= 2500 || line.id === 'D-08', `${line.id}: ${line.holdMs}`);
    }
    // D-04 (4B) and D-08 stay visible with no "Got it"; the register recaps the choice with the real original Slip_Id (R-01, <= 3 s).
    for (const id of branch === '4B' ? ['D-04', 'D-08'] : ['D-08']) {
      const line = all.find((item) => item.id === id);
      assert.deepEqual([line.persist, line.needsAck], [true, undefined], id);
      assert.deepEqual(line.persistStates.includes(line.state), true, id);
    }
    const recap = all.find((item) => item.id === 'R-01');
    assert.equal(recap.slip, director.context.duplicate.slips[0]);
    assert.ok(recap.holdMs > 0 && recap.holdMs <= 3000 && !recap.needsAck);
    assert.ok(all.indexOf(recap) < all.indexOf(all.find((item) => item.id === 'D-10')));
    // The dual gate is untouched: the ending still needs the verified replay.
    assert.ok(names.indexOf('REPAIR_VERIFICATION_PASSED') < names.indexOf('CASE_COMPLETED'));
  });
}

test('nothing advances without the player at the four gates, even after ten minutes of fake clock', async () => {
  const gates = [
    { name: 'PICK_UP_RECEIVER', state: 'ARRIVAL', branch: '4A' },
    { name: 'INSPECT_APPARITION', state: 'APPARITION_MANIFESTED', branch: '4A' },
    { name: 'PROCEED_TO_REPAIR', state: 'ROOT_CAUSE_DISCOVERED', branch: '4A' },
  ];
  for (const gate of gates) {
    const { clock, director } = setup();
    const others = ['PICK_UP_RECEIVER', 'INSPECT_APPARITION', 'PROCEED_TO_REPAIR'].filter((name) => name !== gate.name);
    await runPath(director, BRANCHES[gate.branch], { clock, settings: PACED, gates: others, stopAt: END });
    assert.equal(director.state, gate.state, gate.name);
    const before = director.records.length;
    clock.advance(TEN_MINUTES);
    await flush();
    assert.equal(director.state, gate.state, `${gate.name} after ten minutes`);
    assert.equal(director.records.length, before, `${gate.name}: nothing was sent`);
    assert.equal(interactionOf(director, gate.name).enabled, true);
    // The player acts: the story moves on.
    assert.deepEqual(director.dispatch({ type: gate.name }), { accepted: true });
    clock.advance(10000); // the written line A-01 is held for its reading time
    await flush();
    assert.notEqual(director.state, gate.state, gate.name);
  }
});

/** Walk a paced run to the moment the director waits for "Got it" on `spot.id`, acknowledging earlier key lines. */
async function walkToLine(spot) {
  const { clock, director } = setup();
  let choices = BRANCHES[spot.branch];
  for (let guard = 0; guard < 12; guard += 1) {
    const run = await runPath(director, choices, { clock, settings: PACED, ack: false, stopAt: END });
    choices = run.unused;
    const { awaitingAck, line } = director.context;
    if (awaitingAck && line === spot.id && director.state === spot.state) return { clock, director };
    assert.ok(awaitingAck, `waiting for "Got it" before ${spot.state}, in ${director.state}`);
    assert.ok(director.dispatch({ type: 'LINE_DONE', id: line }).accepted, line);
    await flush();
  }
  return assert.fail(`never reached ${spot.id}`);
}

test('the key lines wait for "Got it": no timer ends them, and SKIP or LINE_DONE does', async () => {
  const spots = [
    { id: 'D-02', state: 'WARNING', branch: '4A', end: 'SKIP' },
    { id: 'D-12', state: 'EXORCISM', branch: '4A', end: 'SKIP' },
  ];
  for (const spot of spots) {
    const { clock, director } = await walkToLine(spot);
    const before = director.records.length;
    clock.advance(TEN_MINUTES);
    await flush();
    assert.equal(director.records.length, before, `${spot.id} stays after ten minutes`);
    assert.equal(director.context.line, spot.id);
    const shown = recordsOf(director, 'line').filter((item) => item.id === spot.id);
    assert.deepEqual(shown.map((item) => [item.needsAck, item.holdMs]), [[true, 0]]);
    // An unrelated line id does not acknowledge it.
    assert.deepEqual(director.dispatch({ type: 'LINE_DONE', id: 'D-99' }), { accepted: false });
    assert.equal(director.context.line, spot.id);
    assert.deepEqual(director.dispatch({ type: spot.end, id: spot.id }), { accepted: true }, spot.id);
    assert.notEqual(director.context.line, spot.id);
  }
});

test('D-08 does not hold back the repair choices: they are open at once and the slip text stays', async () => {
  const { clock, director } = setup();
  await runPath(director, BRANCHES['4A'].slice(0, -1), { clock, settings: PACED, stopAt: ['REPAIR_DECISION'] });
  assert.equal(director.state, 'REPAIR_DECISION');
  for (const event of ['CHOOSE_REUSE_SLIP', 'CHOOSE_CREATE_SLIP']) assert.equal(interactionOf(director, event).enabled, true, event);
  assert.equal(director.context.line, null);
  const d08 = recordsOf(director, 'line').find((item) => item.id === 'D-08');
  assert.deepEqual([d08.persist, d08.needsAck, d08.holdMs > 0], [true, undefined, true]);
});
test('the ending lets the scene land first: D-11 and D-12 start only after the exorcism presentation, and CASE_COMPLETE only after "Got it"', async () => {
  for (const settings of [PACED, undefined]) {
    const { clock, director } = setup(settings);
    await runPath(director, BRANCHES['4A'], { clock, settings, stopAt: ['EXORCISM'] });
    assert.equal(director.state, 'EXORCISM');
    const has = (id) => lineIds(director).includes(id);
    assert.deepEqual([has('D-11'), has('D-12'), has('T-19')], [false, false, false], 'nothing is written while the scene plays');
    const started = recordsOf(director, 'presentation').find((item) => item.name === 'exorcism' && item.phase === 'start');
    assert.deepEqual([started.detail.prevented !== null, started.detail.history.stillStored], [true, true]);
    clock.advance(TEN_MINUTES); // the presentation (the host's effects) has not finished: no timer moves the story on
    await flush();
    assert.deepEqual([director.state, has('D-11')], ['EXORCISM', false]);
    director.dispatch({ type: 'ANIMATION_DONE', name: 'exorcism' });
    await flush();
    assert.equal(has('D-11'), true);
    assert.equal(has('D-12'), false, 'D-12 follows D-11 after its reading time and the beat');
    clock.advance(10000);
    await flush();
    assert.equal(has('D-12'), true);
    if (settings) { // player-paced: the final message waits for "Got it"; the case ends only after it
      clock.advance(TEN_MINUTES);
      await flush();
      assert.deepEqual([director.state, director.context.awaitingAck], ['EXORCISM', true]);
      assert.deepEqual(director.dispatch({ type: 'LINE_DONE', id: 'D-12' }), { accepted: true });
      clock.advance(10);
      await flush();
    } else {
      clock.advance(10000);
      await flush();
    }
    assert.equal(director.state, 'CASE_COMPLETE', settings ? 'paced' : 'timed');
  }
});
test('wrong, early and unknown events at the gates change nothing', async () => {
  // ARRIVAL: the telephone is still ringing, so the pick-up is refused with a plain reason.
  const fresh = setup();
  fresh.director.dispatch({ type: 'ASSETS_READY' });
  fresh.director.dispatch({ type: 'ENTER' });
  assert.equal(fresh.director.state, 'ARRIVAL');
  assert.deepEqual(
    [interactionOf(fresh.director, 'PICK_UP_RECEIVER').enabled, interactionOf(fresh.director, 'PICK_UP_RECEIVER').reason],
    [false, 'ringing'],
  );
  const probe = (ctx, types, extra = {}) => {
    const sent = ctx.director.records.length;
    for (const type of types) assert.deepEqual(ctx.director.dispatch({ type, ...extra }), { accepted: false }, type);
    assert.equal(ctx.director.records.length, sent);
  };
  const stranger = ['INSPECT_APPARITION', 'PROCEED_TO_REPAIR', 'LINE_DONE', 'ACTIVATE_LENS', 'CHOOSE_REUSE_SLIP', 'NO_SUCH_EVENT', ''];
  probe(fresh, ['PICK_UP_RECEIVER', ...stranger]);
  assert.equal(fresh.director.state, 'ARRIVAL');
  // The other gates: events that belong elsewhere are ignored.
  const apparition = setup();
  await runPath(apparition.director, BRANCHES['4A'], {
    clock: apparition.clock, settings: PACED, gates: ['PICK_UP_RECEIVER'], stopAt: ['APPARITION_MANIFESTED', ...END],
  });
  await runPath(apparition.director, [], { clock: apparition.clock, settings: PACED, gates: [], stopAt: END });
  assert.equal(apparition.director.state, 'APPARITION_MANIFESTED');
  probe(apparition, ['PICK_UP_RECEIVER', 'PROCEED_TO_REPAIR', 'ACTIVATE_LENS', 'CHOOSE_CAUSE_SECOND_SLIP', 'NO_SUCH_EVENT']);
  probe(apparition, ['LINE_DONE'], { id: 'D-02' });
});

test('timed mode (no setting) is unchanged: no new interaction, event or needsAck line exists', async () => {
  for (const settings of [undefined, {}, { playerPaced: false }]) {
    const { clock, director } = setup(settings);
    assert.equal(director.context.settings.playerPaced, false);
    await runPath(director, [...START], { clock, stopAt: ['ARRIVAL'] });
    director.dispatch({ type: 'ENTER' });
    await flush();
    assert.equal(director.state, 'ARRIVAL');
    assert.deepEqual(director.context.interactions, []);
    for (const type of PACED_EVENTS) assert.deepEqual(director.dispatch({ type }), { accepted: false }, type);
    director.dispatch({ type: 'ANIMATION_DONE' });
    await flush();
    assert.equal(director.state, 'WARNING', 'the ring leads straight into WARNING');
  }
  const { director } = await play('4B', { settings: undefined });
  assert.equal(director.state, 'CASE_COMPLETE');
  assert.ok(recordsOf(director, 'line').every((item) => !item.needsAck && !item.persist));
  const names = eventNames(director);
  for (const name of ['RECEIVER_LIFTED', 'APPARITION_INSPECTED', 'ROOT_CAUSE_ACKNOWLEDGED']) assert.ok(!names.includes(name), name);
  assert.ok(!lineIds(director).includes('A-01'));
  assert.ok(recordsOf(director, 'state').every((item) => item.interactions.every((i) => !PACED_EVENTS.includes(i.event))));
  assert.ok(PACED_EVENTS.every((event) => PLAYER_EVENTS.includes(event)));
});

test('the challenge prompt C-01 stays displayed until the cause is found (message.persist)', async () => {
  const { clock, director } = setup();
  await runPath(director, [...START, 'CHOOSE_NEW_SLIP', 'CHOOSE_CAUSE_FIRST_SLIP', 'CHOOSE_CAUSE_SECOND_SLIP'], { clock, settings: PACED, stopAt: END });
  const prompt = recordsOf(director, 'line').filter((item) => ['C-01', 'C-04'].includes(item.id));
  assert.equal(prompt.find((item) => item.id === 'C-01').persist, true);
  assert.equal(prompt.find((item) => item.id === 'C-04').persist, undefined);
});

test('Property 18 (question order) also holds in player-paced mode', () => {
  const output = execFileSync(process.execPath, ['--test', 'tests_js/p18-question-order.test.mjs'], {
    cwd: new URL('..', import.meta.url), env: { ...process.env, NODE_TEST_CONTEXT: undefined, P18_PACED: '1', P18_RUNS: '15' }, encoding: 'utf8',
  });
  assert.match(output, /# fail 0/);
  assert.match(output, /# pass [1-9]/);
});

test('views: a needsAck line shows "Got it" and stays; the cause text appears once under the disabled buttons', async () => {
  const sent = [];
  const dialogue = createDialogue({ dispatch: (event) => { sent.push(event.type); return { accepted: true }; }, currentLine: () => 'D-04' });
  const layer = createAccessibleLayer({ dispatch: () => ({ accepted: true }) });
  dialogue.handle({ type: 'line', id: 'D-04', state: 'CARBON_EVIDENCE', needsAck: true, holdMs: 0, at: 1000 });
  const intent = dialogue.intent;
  assert.deepEqual([intent.skipControl.label, intent.skipControl.event], [GOT_IT_LABEL, 'SKIP']);
  assert.equal(intent.subtitle.until, Infinity);
  dialogue.expire(1000 + TEN_MINUTES);
  assert.equal(dialogue.intent.subtitle?.id, 'D-04');
  layer.dialogue(intent);
  assert.ok(layer.intent.buttons.some((button) => button.kind === 'skip-line' && button.label === 'Got it'));
  dialogue.skip();
  assert.deepEqual(sent, ['SKIP']);
  assert.equal(dialogue.intent.subtitle, null);
  // The cause is found: three disabled buttons, one success text.
  layer.handle({
    type: 'state', state: 'BHOOT_VISION_READY',
    interactions: ['CHOOSE_CAUSE_BELL', 'CHOOSE_CAUSE_FIRST_SLIP', 'CHOOSE_CAUSE_SECOND_SLIP'].map((event) => (
      { event, label: event, enabled: false, reason: 'identified' })),
  });
  assert.deepEqual(layer.intent.buttons.map((button) => button.reason), ['You have found the cause.', null, null]);
});
