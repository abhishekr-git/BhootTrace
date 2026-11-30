// Story_Director: Bhoot_Vision, the repair, the safe replay, the dual gate, the ending and
// restart recovery (task 5.6). The exhaustive example suite is task 5.7, properties 5.8–5.10.
// Requirements 3.5, 8.1, 8.6, 18.1, 18.5, 18.6, 19.1–19.9, 20.1, 20.7–20.9, 21.1, 21.2, 43.4,
// 63.6–63.8, 63.10.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  FAULT_AFTER, FAULT_SEND, createClock, createFakeApi, flush, runPath,
} from './support.mjs';
import { REQUEST_TIMEOUT_MS, createStoryDirector } from '../static/story-director.js';
import {
  PATHS, RECOVERY_ACTIONS, T14_LABELS, countTensionCycles, tensionPath,
} from '../static/story-data.js';

const INCIDENT = [{ type: 'HEALTH_OK' }, { type: 'ASSETS_READY' }, 'ENTER', 'SELECT_SLIP'];
const BRANCH = { '4A': ['CHOOSE_NEW_SLIP'], '4B': ['CHOOSE_CARBON', 'CHOOSE_RECONSTRUCT'] };
const pathOf = (branch, repair = ['CHOOSE_REUSE_SLIP']) => [...INCIDENT, ...BRANCH[branch], 'ACTIVATE_LENS', ...repair];
const TO_END = { stopAt: ['CASE_COMPLETE', 'ERROR_RECOVERY'] };
const ENDING_EVENTS = ['BHOOT_VISION_ACTIVATED', 'REPAIR_SELECTED', 'SAFE_REPLAY_STARTED', 'DATABASE_COMMITTED',
  'ACKNOWLEDGEMENT_LOST', 'CHECK_IN_REQUESTED', 'IDEMPOTENT_RETRY_CONFIRMED', 'REPAIR_VERIFICATION_PASSED',
  'CASE_COMPLETED'];
const VERIFIED_ENDING = ['REPAIR_VERIFIED', 'EXORCISM', 'CASE_COMPLETE'];

function setup({ api } = {}) {
  const clock = createClock();
  const fake = createFakeApi({ clock });
  const director = createStoryDirector({ api: api ? api(fake) : fake.api, clock });
  return { clock, fake, director };
}

const recordsOf = (director, type) => director.records.filter((item) => item.type === type);
const statesOf = (director) => recordsOf(director, 'state').map((item) => item.state);
const storyEventsOf = (director) => recordsOf(director, 'story-event').map((item) => item.name);
const storyEvent = (director, name) => recordsOf(director, 'story-event').find((item) => item.name === name);
const lineOf = (director, id) => recordsOf(director, 'line').find((item) => item.id === id);
const lastState = (director) => recordsOf(director, 'state').at(-1);
const presentations = (director, name) => recordsOf(director, 'presentation')
  .filter((item) => item.phase === 'start' && item.name === name);
const pageOf = (call) => (typeof call.arg === 'string' ? call.arg : call.arg?.page);
const replayPages = (fake) => fake.pages().filter((page) => fake.kindOf(page) === 'replay');
// Every Page_Id the Scenario_Issuer returned, also after fake.restart() emptied the Ledger.
const issuedPages = (fake) => fake.calls.filter((call) => call.method === 'createScenario' && call.result?.ok)
  .map((call) => call.result.body.page);

/** No story element reached the Verified_Ending (Requirement 20.7). */
function assertNoVerifiedEnding(director) {
  for (const name of ['REPAIR_VERIFICATION_PASSED', 'CASE_COMPLETED']) {
    assert.ok(!storyEventsOf(director).includes(name), name);
  }
  for (const state of VERIFIED_ENDING) assert.ok(!statesOf(director).includes(state), state);
  for (const id of ['D-11', 'D-12', 'T-19', 'T-20']) assert.equal(lineOf(director, id), undefined, id);
}

for (const branch of ['4A', '4B']) {
  test(`${branch}: lens, repair, safe replay and the dual gate reach CASE_COMPLETE through REPAIR_VERIFIED`, async () => {
    const { clock, fake, director } = setup();
    await runPath(director, pathOf(branch), { clock, ...TO_END });

    assert.equal(director.state, 'CASE_COMPLETE');
    const states = statesOf(director);
    assert.deepEqual(states, PATHS[branch]);
    assert.ok(countTensionCycles(tensionPath(states)) >= 2); // two climaxes (Requirement 58.2)
    assert.equal(states[states.indexOf('EXORCISM') - 1], 'REPAIR_VERIFIED'); // Requirement 43.4
    const names = storyEventsOf(director);
    assert.deepEqual(names.slice(names.indexOf('BHOOT_VISION_ACTIVATED')), ENDING_EVENTS);

    // Three session kinds on distinct pages; the replay is the last (Requirement 3.2).
    const { duplicate, replay, branch: chosen, vision } = director.context;
    assert.equal(chosen, branch);
    assert.equal(duplicate.session, branch === '4A' ? 'incident' : 'reconstruction');
    const [replayPage] = replayPages(fake);
    assert.equal(fake.pages().length, branch === '4A' ? 2 : 3);
    assert.equal(fake.pages().at(-1), replayPage);

    // Bhoot_Vision reads the duplicate page; all six labels in Event_Id order, then D-06, D-07.
    const lensAt = fake.calls.findIndex((call, i) => i > 0 && call.method === 'trace' && call.arg === duplicate.page
      && fake.calls[i - 1].method === 'carbon');
    assert.deepEqual(fake.calls.slice(lensAt, lensAt + 2).map((call) => [call.method, call.arg]),
      [['trace', duplicate.page], ['carbon', duplicate.page]]);
    const activated = storyEvent(director, 'BHOOT_VISION_ACTIVATED');
    assert.deepEqual([activated.state, activated.page, activated.missing], ['BHOOT_VISION_READY', duplicate.page, []]);
    assert.deepEqual(activated.labels.map((item) => item.label), T14_LABELS);
    assert.deepEqual(activated.events.map((event) => event.kind), ['check-in-received', 'entry-created',
      'reply-withheld', 'check-in-received', 'entry-created', 'reply-sent', 'carbon-read']);
    assert.ok(activated.events.every((event) => event.page === duplicate.page));
    const replySent = activated.events.find((event) => event.kind === 'reply-sent');
    assert.deepEqual([replySent.slip, replySent.status, replySent.receipt],
      [duplicate.slips[1], 200, duplicate.receipts[1]]);
    assert.deepEqual(vision.events, activated.events);
    const labels = presentations(director, 't14-label');
    assert.deepEqual(labels.map((item) => item.detail.label), T14_LABELS);
    assert.ok(labels.every((item) => item.state === 'REALITY_REVEAL'));
    assert.ok(labels.at(-1).seq < lineOf(director, 'D-06').seq);
    assert.equal(lineOf(director, 'D-07').state, 'REALITY_REVEAL');

    // The replay: issued page and slip, after-writing, trace, Safe_Retry with the same slip and guest, verify.
    const firstReplayCall = fake.calls.findIndex((call) => call.method === 'createScenario' && call.arg === 'replay');
    const later = fake.calls.slice(firstReplayCall);
    assert.deepEqual(later.map((call) => call.method),
      ['createScenario', 'issueSlip', 'checkIn', 'trace', 'checkIn', 'verify']);
    assert.ok(later.slice(1).every((call) => pageOf(call) === replayPage));
    const [first, retry] = later.filter((call) => call.method === 'checkIn').map((call) => call.arg);
    assert.equal(first.slip, later[1].result.body.slip);
    assert.deepEqual(retry, { ...first, fault: FAULT_SEND });
    assert.equal(first.fault, FAULT_AFTER);

    // The dual gate: the 200 and the passed verifier both carry the Original_Receipt.
    const [entry] = fake.entries(replayPage);
    assert.equal(fake.entries(replayPage).length, 1);
    const idempotent = storyEvent(director, 'IDEMPOTENT_RETRY_CONFIRMED');
    assert.deepEqual([idempotent.page, idempotent.slip, idempotent.receipt, idempotent.status],
      [replayPage, first.slip, entry.receipt, 200]);
    const held = presentations(director, 'held-bell');
    assert.equal(held.length, 1);
    assert.deepEqual([held[0].state, held[0].detail.bell, held[0].detail.receipt],
      ['REPAIR_VERIFICATION_PENDING', 'held', entry.receipt]);
    const passed = storyEvent(director, 'REPAIR_VERIFICATION_PASSED');
    assert.ok(idempotent.seq < held[0].seq && held[0].seq < passed.seq);
    assert.deepEqual([passed.page, passed.receipt, passed.counts],
      [replayPage, entry.receipt, { request_attempts: 2, logical_operations: 1, entries: 1 }]);
    const completed = storyEvent(director, 'CASE_COMPLETED');
    assert.deepEqual([completed.cause.event, completed.cause.seq], ['REPAIR_VERIFICATION_PASSED', passed.seq]);

    // Lines of the ending, in order; no D-09 without T-15.
    const ids = recordsOf(director, 'line').map((item) => item.id);
    assert.deepEqual(ids.slice(ids.indexOf('D-05')),
      ['D-05', 'C-01', 'C-04', 'D-06', 'D-07', 'D-08', 'D-10', 'T-17', 'T-18', 'D-11', 'D-12', 'T-01', 'T-19', 'T-20']);
    assert.equal(lineOf(director, 'D-09'), undefined);
    assert.equal(lastState(director).objective.id, 'O-08');
    assert.deepEqual(lastState(director).interactions.map((item) => [item.event, item.enabled]),
      [['REPLAY', true], ['OPEN_LEARN', true]]);

    // Context for the Case_Report: the duplicate stays as history; the replay summary comes
    // from the Verification_Result (Requirement 8.7, 21.3, 21.6).
    assert.deepEqual(fake.entries(duplicate.page), duplicate.entries);
    assert.deepEqual([duplicate.count, duplicate.slips, duplicate.receipts],
      [2, duplicate.entries.map((row) => row.slip), duplicate.entries.map((row) => row.receipt)]);
    assert.deepEqual([replay.page, replay.slip, replay.receipt, replay.verified], [replayPage, first.slip, entry.receipt, true]);
    assert.deepEqual(replay.verification, fake.calls.at(-1).result.body);
    assert.equal(completed.history.stillStored, true);
    if (branch === '4B') assert.equal(director.context.sessions.incident.carbonRead.count, 1);
    assert.doesNotMatch(JSON.stringify(director.records), /delet|remov|undo/i); // Requirement 20.6
  });
}

test('wrong repair: T-15 shows D-09, sends nothing and keeps both choices; T-16 then completes', async () => {
  const { clock, fake, director } = setup();
  await runPath(director, pathOf('4A', []), { clock, stopAt: ['REPAIR_DECISION'] });
  assert.equal(director.state, 'REPAIR_DECISION');
  assert.equal(lastState(director).objective.id, 'O-06');
  // D-08 is held before either choice.
  assert.equal(recordsOf(director, 'line').at(-1).id, 'D-08');
  assert.deepEqual(director.dispatch({ type: 'CHOOSE_CREATE_SLIP' }), { accepted: false });
  clock.advance(3750);
  await flush();

  const sent = fake.calls.length;
  assert.deepEqual(director.dispatch({ type: 'CHOOSE_CREATE_SLIP' }), { accepted: true });
  await flush();
  assert.equal(director.state, 'REPAIR_DECISION');
  assert.equal(fake.calls.length, sent);
  assert.deepEqual([lineOf(director, 'D-09').state, lineOf(director, 'D-09').delivery], ['REPAIR_DECISION', 'Written']);
  assert.equal(presentations(director, 'wrong-repair-warning').length, 1);
  assert.deepEqual(director.context.interactions.map((item) => [item.event, item.enabled]),
    [['CHOOSE_CREATE_SLIP', true], ['CHOOSE_REUSE_SLIP', true]]);
  assert.ok(!storyEventsOf(director).includes('REPAIR_SELECTED'));

  // Correction at once, without waiting for D-09.
  await runPath(director, ['CHOOSE_REUSE_SLIP'], { clock, ...TO_END });
  assert.equal(director.state, 'CASE_COMPLETE');
  assert.deepEqual(statesOf(director), PATHS.WRONG_REPAIR);
  assert.equal(storyEvent(director, 'REPAIR_SELECTED').wrongChoices, 1);
});

for (const [mode, options, reason] of [['verify-failed', {}, 'verify-failed'], ['http', { status: 500 }, 'http']]) {
  test(`verifier ${mode}: REPAIR_VERIFICATION_FAILED, the haunting stays, and a rerun on a new replay page`, async () => {
    const { clock, fake, director } = setup();
    fake.inject('verify', mode, options);
    await runPath(director, pathOf('4A'), { clock, ...TO_END });

    assert.equal(director.state, 'ERROR_RECOVERY');
    const failed = storyEvent(director, 'REPAIR_VERIFICATION_FAILED');
    assert.equal(failed.state, 'REPAIR_VERIFICATION_PENDING');
    assert.equal(failed.verify, mode === 'verify-failed' ? 'failed' : 'request-failed');
    assert.ok(storyEvent(director, 'IDEMPOTENT_RETRY_CONFIRMED').seq < failed.seq);
    assertNoVerifiedEnding(director);
    const { error, interactions } = lastState(director);
    assert.deepEqual([error.reason, error.action, error.from, error.method], [reason, 'RERUN_REPLAY', 'REPAIR_VERIFICATION_PENDING', 'verify']);
    assert.match(error.message, mode === 'verify-failed' ? /not verified: the verifier could not read/ : /HTTP 500/);
    assert.match(error.message, /real error, not part of the story/);
    assert.deepEqual(interactions.map((item) => item.label), [RECOVERY_ACTIONS.RERUN_REPLAY.label]);

    const [oldReplay] = replayPages(fake);
    const sentBefore = fake.calls.length;
    await runPath(director, ['RECOVER'], { clock, stopAt: ['CASE_COMPLETE'] });
    assert.equal(director.state, 'CASE_COMPLETE');
    const [, newReplay] = replayPages(fake);
    assert.ok(newReplay && newReplay !== oldReplay);
    assert.ok(director.context.retiredPages.includes(oldReplay));
    const later = fake.calls.slice(sentBefore);
    assert.deepEqual([later[0].method, later[0].arg], ['createScenario', 'replay']);
    assert.ok(later.slice(1).every((call) => pageOf(call) === newReplay));
    assert.equal(storyEvent(director, 'REPAIR_VERIFICATION_PASSED').page, newReplay);
    assert.equal(fake.entries(oldReplay).length, 1);
  });
}

test('a Safe_Retry 200 alone holds the Held_Bell and never reaches EXORCISM', async () => {
  const { clock, fake, director } = setup();
  fake.inject('verify', 'hang');
  await runPath(director, pathOf('4A'), { clock, stopAt: ['REPAIR_VERIFICATION_PENDING'] });
  await flush();

  assert.equal(director.state, 'REPAIR_VERIFICATION_PENDING');
  assert.equal(fake.calls.at(-1).method, 'verify');
  assert.ok(storyEventsOf(director).includes('IDEMPOTENT_RETRY_CONFIRMED'));
  const [held] = presentations(director, 'held-bell');
  assert.deepEqual([held.detail.bell, held.detail.striker], ['held', 'raised']);
  // The Held_Bell animation ends first: a waiting presentation, not a success.
  assert.deepEqual(director.dispatch({ type: 'ANIMATION_DONE' }), { accepted: true });
  assert.equal(recordsOf(director, 'presentation').at(-1).phase, 'waiting');
  clock.advance(REQUEST_TIMEOUT_MS - 1);
  await flush();
  assert.equal(director.state, 'REPAIR_VERIFICATION_PENDING');
  assertNoVerifiedEnding(director);

  clock.advance(1);
  await flush();
  assert.equal(director.state, 'ERROR_RECOVERY');
  assert.equal(storyEvent(director, 'REPAIR_VERIFICATION_FAILED').verify, 'request-failed');
  assert.deepEqual([lastState(director).error.reason, lastState(director).error.action], ['timeout', 'RERUN_REPLAY']);
  assertNoVerifiedEnding(director);
});

const MISMATCHES = [
  {
    name: 'a passed verifier with another Receipt',
    inject: (fake) => fake.inject('verify', 'receipt-mismatch'),
    reason: 'verify-receipt-mismatch',
    from: 'REPAIR_VERIFICATION_PENDING',
  },
  {
    name: 'a Safe_Retry 200 with another Receipt',
    inject: (fake) => fake.inject('checkIn', 'receipt-mismatch',
      { when: ({ page, fault }) => fault === FAULT_SEND && fake.kindOf(page) === 'replay' }),
    reason: 'receipt-mismatch',
    from: 'SAFE_REPLAY_PENDING',
  },
];

for (const mismatch of MISMATCHES) {
  test(`${mismatch.name}: ERROR_RECOVERY without REPAIR_VERIFICATION_FAILED`, async () => {
    const { clock, fake, director } = setup();
    mismatch.inject(fake);
    await runPath(director, pathOf('4A'), { clock, ...TO_END });

    assert.equal(director.state, 'ERROR_RECOVERY');
    const { error } = lastState(director);
    assert.deepEqual([error.reason, error.from, error.action], [mismatch.reason, mismatch.from, 'RERUN_REPLAY']);
    assert.ok(!storyEventsOf(director).includes('REPAIR_VERIFICATION_FAILED'));
    assertNoVerifiedEnding(director);
    if (mismatch.from === 'SAFE_REPLAY_PENDING') {
      assert.ok(!storyEventsOf(director).includes('IDEMPOTENT_RETRY_CONFIRMED'));
      assert.ok(!fake.calls.some((call) => call.method === 'verify'));
    }
  });
}

test('a missing T-14 source enters ERROR_RECOVERY with no placeholder; RETRY_READ re-reads the same page', async () => {
  // The Trace_Reader is really called; the lens read's reply-withheld is dropped from its reply.
  let traces = 0;
  const api = (fake) => ({
    ...fake.api,
    trace: async (page) => {
      const result = await fake.api.trace(page);
      traces += 1;
      return traces === 2 ? { ...result, body: result.body.filter((event) => event.kind !== 'reply-withheld') } : result;
    },
  });
  const { clock, fake, director } = setup({ api });
  await runPath(director, pathOf('4A'), { clock, ...TO_END });

  assert.equal(director.state, 'ERROR_RECOVERY');
  const activated = storyEvent(director, 'BHOOT_VISION_ACTIVATED');
  assert.deepEqual(activated.missing, ['CONFIRMATION LOST']);
  assert.deepEqual(activated.labels.map((item) => item.label), T14_LABELS.filter((label) => label !== 'CONFIRMATION LOST'));
  const { error, interactions } = lastState(director);
  assert.deepEqual([error.reason, error.from, error.action, error.missing],
    ['missing-t14-source', 'REALITY_REVEAL', 'RETRY_READ', ['CONFIRMATION LOST']]);
  assert.deepEqual(interactions.map((item) => item.label), [RECOVERY_ACTIONS.RETRY_READ.label]);
  assert.deepEqual(presentations(director, 't14-label'), []);
  assert.ok(!statesOf(director).includes('ROOT_CAUSE_DISCOVERED'));
  assert.equal(lineOf(director, 'D-06'), undefined);

  const { page } = director.context.duplicate;
  const sentBefore = fake.calls.length;
  await runPath(director, ['RECOVER', 'CHOOSE_REUSE_SLIP'], { clock, stopAt: ['CASE_COMPLETE'] });
  assert.equal(director.state, 'CASE_COMPLETE');
  assert.deepEqual(fake.calls.slice(sentBefore, sentBefore + 2).map((call) => [call.method, call.arg]),
    [['trace', page], ['carbon', page]]);
  assert.deepEqual(presentations(director, 't14-label').map((item) => item.detail.label), T14_LABELS);
});

const RESTARTS = [
  {
    name: 'before the lens reads',
    prepare: async ({ clock, fake, director }) => {
      await runPath(director, [...INCIDENT, ...BRANCH['4A']], { clock, stopAt: ['BHOOT_VISION_READY'] });
      fake.restart();
    },
    choices: ['ACTIVATE_LENS'],
    from: 'BHOOT_VISION_READY',
  },
  {
    name: 'before the Replay_Verifier',
    api: (fake) => ({ ...fake.api, verify: (page) => { fake.restart(); return fake.api.verify(page); } }),
    prepare: async () => {},
    choices: pathOf('4A'),
    from: 'REPAIR_VERIFICATION_PENDING',
  },
];

for (const restart of RESTARTS) {
  test(`unknown-scenario ${restart.name}: "Start a new night", nothing more to the old pages`, async () => {
    const run = setup({ api: restart.api });
    const { clock, fake, director } = run;
    await restart.prepare(run);
    await runPath(director, restart.choices, { clock, ...TO_END });

    assert.equal(director.state, 'ERROR_RECOVERY');
    const { error, interactions } = lastState(director);
    assert.deepEqual([error.reason, error.action, error.from], ['unknown-scenario', 'NEW_NIGHT', restart.from]);
    assert.equal(error.message, RECOVERY_ACTIONS.NEW_NIGHT.message);
    assert.deepEqual(interactions.map((item) => item.label), ['Start a new night']);
    assert.ok(!storyEventsOf(director).includes('REPAIR_VERIFICATION_FAILED'));
    assertNoVerifiedEnding(director);
    const oldPages = issuedPages(fake);
    assert.ok(oldPages.length > 0);
    assert.deepEqual([...director.context.retiredPages].sort(), [...oldPages].sort());

    const sentBefore = fake.calls.length;
    await runPath(director, ['RECOVER', 'ENTER', 'SELECT_SLIP'], { clock, stopAt: ['RETRY_DECISION'] });
    assert.equal(director.state, 'RETRY_DECISION');
    assert.equal(director.context.playthrough, 2);
    const later = fake.calls.slice(sentBefore);
    assert.deepEqual(later.map((call) => call.method), ['createScenario', 'issueSlip', 'checkIn', 'trace']);
    assert.ok(later.every((call) => !oldPages.includes(pageOf(call))));
  });
}

test('CASE_COMPLETE: "Learn" shows T-21; "Replay the investigation" starts a fresh playthrough on new pages', async () => {
  const { clock, fake, director } = setup();
  await runPath(director, pathOf('4A'), { clock, ...TO_END });
  assert.equal(director.state, 'CASE_COMPLETE');

  assert.deepEqual(director.dispatch({ type: 'OPEN_LEARN' }), { accepted: true });
  assert.equal(recordsOf(director, 'line').at(-1).id, 'T-21');
  const oldPages = fake.pages();
  assert.deepEqual(director.dispatch({ type: 'REPLAY' }), { accepted: true });
  assert.equal(director.state, 'READY');
  const { playthrough, sessions, duplicate, replay, vision, retiredPages } = director.context;
  assert.deepEqual([playthrough, sessions, duplicate, replay, vision], [2, {}, null, null, null]);
  assert.deepEqual([...retiredPages].sort(), [...oldPages].sort());

  const sentBefore = fake.calls.length;
  await runPath(director, ['ENTER', 'SELECT_SLIP'], { clock, stopAt: ['RETRY_DECISION'] });
  assert.equal(director.state, 'RETRY_DECISION');
  const later = fake.calls.slice(sentBefore);
  assert.deepEqual([later[0].method, later[0].arg], ['createScenario', 'incident']);
  assert.ok(later.every((call) => !oldPages.includes(pageOf(call))));
});
