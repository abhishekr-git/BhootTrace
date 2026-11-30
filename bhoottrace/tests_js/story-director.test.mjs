// Story_Director example suite (task 5.7). It fills the gaps left by
// story-director-core, -branches and -ending: the Objective of every Story_State, every
// interaction disabled while a request is pending, the HEALTH_OK gate, the T-14 label
// mapping from a recorded trace list, ERROR_RECOVERY with exactly one recovery action for
// each listed failure, and CASE_COMPLETE only through REPAIR_VERIFIED.
// Requirements 5.6, 6.9, 19.2, 24.1, 43.4, 47.1, 50.14, 62.7, 63.6, 63.8.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CONFLICT_MESSAGE, FAULT_AFTER, FAULT_SEND, createClock, createFakeApi, flush, runPath,
} from './support.mjs';
import {
  HOST_EVENTS, PLAYER_EVENTS, REQUEST_TIMEOUT_MS, createStoryDirector,
} from '../static/story-director.js';
import {
  OBJECTIVES, PATHS, RECOVERY_ACTIONS, STATE_DEFINITIONS, STORY_STATES, T14_LABELS,
} from '../static/story-data.js';

const HEALTH_OK = { type: 'HEALTH_OK' };
const ASSETS_READY = { type: 'ASSETS_READY' };
const INCIDENT = [HEALTH_OK, ASSETS_READY, 'ENTER', 'SELECT_SLIP'];
const TO_VISION_4A = [...INCIDENT, 'CHOOSE_NEW_SLIP'];
const P4A = [...INCIDENT, 'CHOOSE_NEW_SLIP', 'ACTIVATE_LENS', 'CHOOSE_REUSE_SLIP'];
const P4B = [...INCIDENT, 'CHOOSE_CARBON', 'CHOOSE_RECONSTRUCT', 'ACTIVATE_LENS', 'CHOOSE_REUSE_SLIP'];
const P_WRONG = [...INCIDENT, 'CHOOSE_NEW_SLIP', 'ACTIVATE_LENS', 'CHOOSE_CREATE_SLIP', 'CHOOSE_REUSE_SLIP'];
const CHOICES = { '4A': P4A, '4B': P4B, WRONG_REPAIR: P_WRONG };
const TO_END = { stopAt: ['CASE_COMPLETE', 'ERROR_RECOVERY'] };
const ALL_EVENTS = [...HOST_EVENTS, ...PLAYER_EVENTS];
const MINUTES_10 = 10 * 60 * 1000;

// requirements.md Table 2, verbatim.
const TABLE_2 = {
  'O-01': { states: ['WARNING'], text: 'Find out what happened at the reception.' },
  'O-02': { states: ['CHECK_IN_READY'], text: 'Sign the register to claim your room.' },
  'O-03': { states: ['RETRY_DECISION'], text: 'Check whether your first signature was recorded.' },
  'O-04': { states: ['APPARITION_MANIFESTED'], text: 'Discover what created the second guest.' },
  'O-05': { states: ['BHOOT_VISION_READY', 'REALITY_REVEAL'], text: 'Use Bhoot Vision to see what the room is hiding.' },
  'O-06': { states: ['REPAIR_DECISION'], text: 'Choose which slip should be used again.' },
  'O-07': { states: ['SAFE_REPLAY_PENDING', 'REPAIR_VERIFICATION_PENDING'], text: 'Watch the same incident unfold with your repair.' },
  'O-08': { states: ['CASE_COMPLETE'], text: 'Review what you discovered.' },
};
// design.md §5.2 "Objective" column: [id, when]. "entry": shown in the same transition;
// "pending": known but shown by a later state; "after-recording": WARNING shows O-01 when
// D-02 ends (Table 2). The 4B texts come from the sentence under the §5.2 table.
const DESIGN_OBJECTIVES = {
  LOADING: null,
  READY: null,
  ARRIVAL: ['O-01', 'pending'],
  WARNING: ['O-01', 'after-recording'],
  CHECK_IN_READY: ['O-02', 'entry'],
  CHECK_IN_PENDING: ['O-02', 'entry'],
  ACKNOWLEDGEMENT_LOST: ['O-03', 'pending'],
  RETRY_DECISION: ['O-03', 'entry'],
  CARBON_EVIDENCE: ['O-CARBON', 'entry'],
  RECONSTRUCTION_READY: ['O-RECONSTRUCT', 'entry'],
  UNSAFE_RETRY_PENDING: ['O-04', 'pending'],
  DUPLICATE_CONFIRMED: ['O-04', 'pending'],
  APPARITION_MANIFESTED: ['O-04', 'entry'],
  BHOOT_VISION_READY: ['O-05', 'pending'], // O-CAUSE first, then O-05 once the cause is found
  REALITY_REVEAL: ['O-05', 'entry'],
  ROOT_CAUSE_DISCOVERED: ['O-05', 'entry'],
  REPAIR_DECISION: ['O-06', 'entry'],
  SAFE_REPLAY_PENDING: ['O-07', 'entry'],
  REPAIR_VERIFICATION_PENDING: ['O-07', 'entry'],
  REPAIR_VERIFIED: ['O-07', 'entry'],
  EXORCISM: null,
  CASE_COMPLETE: ['O-08', 'entry'],
  ERROR_RECOVERY: ['O-RECOVERY', 'entry'],
};
const DESIGN_TEXTS = {
  'O-CARBON': 'Read the carbon copy of your signature.',
  'O-RECONSTRUCT': 'Reconstruct the previous mistake safely.',
};

/** api(fake, ref) may wrap the fake api; ref.director is set once the director exists. */
function setup({ api } = {}) {
  const clock = createClock();
  const fake = createFakeApi({ clock });
  const ref = {};
  const director = createStoryDirector({ api: api ? api(fake, ref) : fake.api, clock });
  ref.director = director;
  return { clock, fake, director };
}

const recordsOf = (director, type) => director.records.filter((item) => item.type === type);
const statesOf = (director) => recordsOf(director, 'state').map((item) => item.state);
const storyEventsOf = (director) => recordsOf(director, 'story-event').map((item) => item.name);
const storyEvent = (director, name) => recordsOf(director, 'story-event').find((item) => item.name === name);
const lastState = (director) => recordsOf(director, 'state').at(-1);
const presentations = (director, name) => recordsOf(director, 'presentation')
  .filter((item) => item.phase === 'start' && item.name === name);
const pageOf = (call) => (typeof call.arg === 'string' ? call.arg : call.arg?.page);
const objectiveAtEntry = (name) => {
  const row = DESIGN_OBJECTIVES[name];
  return row && row[1] === 'entry' ? { id: row[0], text: OBJECTIVES[row[0]].text } : null;
};
const replayPages = (fake) => fake.pages().filter((page) => fake.kindOf(page) === 'replay');

/** Let pending promise chains settle until `method` is the one request in flight. */
async function waitForPending(director, method) {
  for (let i = 0; i < 10 && director.context.pending?.method !== method; i += 1) await flush();
  assert.equal(director.context.pending?.method, method);
}

/**
 * Requirement 43.4: CASE_COMPLETE only through REPAIR_VERIFIED. Every CASE_COMPLETE follows
 * REPAIR_VERIFIED → EXORCISM; every REPAIR_VERIFIED follows REPAIR_VERIFICATION_PENDING
 * with REPAIR_VERIFICATION_PASSED as the latest Story_Event; CASE_COMPLETED names that event.
 */
function assertEndingOnlyViaVerified(director) {
  const records = director.records;
  const states = records.filter((item) => item.type === 'state');
  const events = records.filter((item) => item.type === 'story-event');
  states.forEach((record, i) => {
    if (record.state === 'CASE_COMPLETE') {
      assert.deepEqual(states.slice(i - 2, i + 1).map((item) => item.state), ['REPAIR_VERIFIED', 'EXORCISM', 'CASE_COMPLETE']);
    }
    if (record.state === 'REPAIR_VERIFIED') {
      assert.equal(states[i - 1].state, 'REPAIR_VERIFICATION_PENDING');
      assert.equal(events.filter((item) => item.seq < record.seq).at(-1)?.name, 'REPAIR_VERIFICATION_PASSED');
    }
  });
  for (const completed of events.filter((item) => item.name === 'CASE_COMPLETED')) {
    assert.equal(completed.cause.event, 'REPAIR_VERIFICATION_PASSED');
    assert.ok(events.some((item) => item.name === 'REPAIR_VERIFICATION_PASSED' && item.seq === completed.cause.seq));
  }
}

// ---------------------------------------------------------------- Objectives (Req 24.1)

test('Req 24.1: story-data.js gives every Story_State its design §5.2 Objective, with the Table 2 text', () => {
  assert.deepEqual(Object.keys(DESIGN_OBJECTIVES), [...STORY_STATES]);
  for (const name of STORY_STATES) {
    const row = DESIGN_OBJECTIVES[name];
    const def = STATE_DEFINITIONS[name];
    assert.equal(def.objective, row ? row[0] : null, name);
    assert.equal(def.objectivePending, row?.[1] === 'pending', name);
  }
  for (const [id, { states, text }] of Object.entries(TABLE_2)) {
    assert.deepEqual([OBJECTIVES[id].states, OBJECTIVES[id].text], [states, text], id);
  }
  for (const [id, text] of Object.entries(DESIGN_TEXTS)) assert.equal(OBJECTIVES[id].text, text, id);
  assert.match(OBJECTIVES['O-RECOVERY'].text, /real error, not part of the story/);
});

for (const path of ['4A', '4B', 'WRONG_REPAIR']) {
  test(`Req 24.1, 43.4: on the full ${path} path every Story_State shows its Objective in the same transition`, async () => {
    const { clock, director } = setup();
    await runPath(director, CHOICES[path], { clock, ...TO_END });

    assert.equal(director.state, 'CASE_COMPLETE');
    assert.deepEqual(statesOf(director), PATHS[path]);
    for (const record of recordsOf(director, 'state')) {
      assert.deepEqual(record.objective, objectiveAtEntry(record.state), record.state);
      const row = DESIGN_OBJECTIVES[record.state];
      if (row && row[1] !== 'entry') {
        // A pending Objective is shown later: by a state message or an objective message.
        const later = director.records.some((item) => item.seq > record.seq
          && ((item.type === 'state' && item.objective?.id === row[0]) || (item.type === 'objective' && item.id === row[0])));
        assert.ok(later, `${record.state}: ${row[0]} is shown later`);
      }
    }
    // Table 2 text in each listed state, as the director sends it.
    for (const [id, { states, text }] of Object.entries(TABLE_2)) {
      for (const name of states.filter((state) => state !== 'WARNING' && state !== 'BHOOT_VISION_READY')) {
        assert.deepEqual(recordsOf(director, 'state').find((item) => item.state === name).objective, { id, text }, name);
      }
    }
    // WARNING shows O-01 after the recording (D-02), before CHECK_IN_READY.
    const objectives = recordsOf(director, 'objective');
    assert.deepEqual(objectives.map((item) => [item.id, item.state, item.text]), [
      ['O-01', 'WARNING', TABLE_2['O-01'].text],
      ['O-CAUSE', 'BHOOT_VISION_READY', OBJECTIVES['O-CAUSE'].text], // the challenge, then the lens
      ['O-05', 'BHOOT_VISION_READY', TABLE_2['O-05'].text],
    ]);
    const d02 = recordsOf(director, 'line').find((item) => item.id === 'D-02');
    const checkInReady = recordsOf(director, 'state').find((item) => item.state === 'CHECK_IN_READY');
    assert.ok(d02.seq < objectives[0].seq && objectives[0].seq < checkInReady.seq);
    if (path === 'WRONG_REPAIR') {
      assert.equal(recordsOf(director, 'line').filter((item) => item.id === 'D-09').length, 1);
    }
    assertEndingOnlyViaVerified(director);
  });
}

test('Req 24.1: ERROR_RECOVERY shows the O-RECOVERY Objective in the same transition', async () => {
  const { clock, fake, director } = setup();
  fake.inject('trace', 'no-reply');
  await runPath(director, INCIDENT, { clock, ...TO_END });
  assert.equal(director.state, 'ERROR_RECOVERY');
  assert.deepEqual(lastState(director).objective, objectiveAtEntry('ERROR_RECOVERY'));
  assert.equal(lastState(director).objective.text, OBJECTIVES['O-RECOVERY'].text);
});

// ---------------------------------------------------------------- pending requests (Req 25.4)

// One case per request that can be in flight; `trigger` is dispatched after runPath
// stops at `state`. A hung request is held there, then the 20 s guard ends it.
const PENDING_CASES = [
  { state: 'CHECK_IN_READY', method: 'createScenario', path: [HEALTH_OK, ASSETS_READY, 'ENTER'], action: 'RESTART_SESSION' },
  { state: 'CHECK_IN_READY', method: 'issueSlip', path: [HEALTH_OK, ASSETS_READY, 'ENTER'], action: 'RESTART_SESSION' },
  { state: 'CHECK_IN_PENDING', method: 'checkIn', path: INCIDENT, action: 'RESTART_SESSION' },
  { state: 'CHECK_IN_PENDING', method: 'trace', path: INCIDENT, action: 'RESTART_SESSION' },
  { state: 'RETRY_DECISION', method: 'carbon', path: INCIDENT, trigger: ['CHOOSE_CARBON'], action: 'RETRY_READ' },
  { state: 'UNSAFE_RETRY_PENDING', method: 'checkIn', path: TO_VISION_4A, action: 'RESTART_SESSION' },
  { state: 'BHOOT_VISION_READY', method: 'trace', path: TO_VISION_4A, trigger: ['SKIP', 'SKIP', 'CHOOSE_CAUSE_SECOND_SLIP', 'ACTIVATE_LENS'], action: 'RETRY_READ' },
  { state: 'BHOOT_VISION_READY', method: 'carbon', path: TO_VISION_4A, trigger: ['SKIP', 'SKIP', 'CHOOSE_CAUSE_SECOND_SLIP', 'ACTIVATE_LENS'], action: 'RETRY_READ' },
  { state: 'SAFE_REPLAY_PENDING', method: 'createScenario', path: P4A, action: 'RERUN_REPLAY' },
  { state: 'REPAIR_VERIFICATION_PENDING', method: 'verify', path: P4A, action: 'RERUN_REPLAY' },
];

for (const c of PENDING_CASES) {
  test(`Req 25.4, 47.1: while ${c.method} is pending in ${c.state} every interaction is disabled; Req 43.1: 20 s later ERROR_RECOVERY with one action`, async () => {
    const { clock, fake, director } = setup();
    fake.inject(c.method, 'hang', { when: () => director.state === c.state });
    await runPath(director, c.path, { clock, stopAt: [c.state] });
    for (const type of c.trigger ?? []) assert.deepEqual(director.dispatch({ type }), { accepted: true }, type);
    await waitForPending(director, c.method);

    assert.equal(director.state, c.state);
    const hung = fake.calls.at(-1);
    assert.deepEqual([hung.method, hung.mode], [c.method, 'hang']);
    const { pending, interactions } = director.context;
    assert.equal(pending.page, c.method === 'createScenario' ? null : pageOf(hung));
    // One request at a time: only the hung request is unsettled.
    const requests = recordsOf(director, 'request');
    const sentRecords = requests.filter((item) => item.phase === 'sent');
    assert.equal(sentRecords.length - requests.filter((item) => item.phase === 'settled').length, 1);
    // Every offered interaction is disabled because of the request; the host was told.
    assert.equal(interactions.length, STATE_DEFINITIONS[c.state].interactions.length);
    for (const item of interactions) assert.deepEqual([item.enabled, item.reason], [false, 'request-pending'], item.event);
    if (interactions.length > 0) {
      const told = recordsOf(director, 'interactions').at(-1);
      assert.equal(told.state, c.state);
      assert.ok(told.interactions.every((item) => item.reason === 'request-pending'));
    }
    // No player event is accepted, nothing is sent, nothing changes.
    const sent = fake.calls.length;
    const seen = director.records.length;
    for (const type of PLAYER_EVENTS) assert.deepEqual(director.dispatch({ type }), { accepted: false }, type);
    assert.deepEqual([director.state, fake.calls.length, director.records.length], [c.state, sent, seen]);

    await runPath(director, [], { clock, stopAt: ['ERROR_RECOVERY'] });
    const entered = lastState(director);
    assert.deepEqual([entered.state, entered.error.reason, entered.error.method, entered.error.action],
      ['ERROR_RECOVERY', 'timeout', c.method, c.action]);
    assert.equal(entered.at - sentRecords.at(-1).at, REQUEST_TIMEOUT_MS);
    assert.match(entered.error.message, /had no result after 20 seconds/);
    assert.deepEqual(entered.interactions.map((item) => [item.event, item.label, item.enabled]),
      [['RECOVER', RECOVERY_ACTIONS[c.action].label, true]]);
  });
}

// ---------------------------------------------------------------- readiness gate (Req 62.7)

test('Req 62.7: without HEALTH_OK no request of any kind is sent, however long the player waits at CHECK_IN_READY', async () => {
  const { clock, fake, director } = setup();
  await runPath(director, [ASSETS_READY, 'ENTER'], { clock, stopAt: ['CHECK_IN_READY'] });
  assert.equal(director.state, 'CHECK_IN_READY');
  for (let minute = 0; minute < 10; minute += 1) {
    for (const type of PLAYER_EVENTS) director.dispatch({ type });
    clock.advance(60 * 1000);
    await flush();
  }
  assert.equal(director.state, 'CHECK_IN_READY'); // no ERROR_RECOVERY while connecting (Req 62.11)
  assert.deepEqual(fake.calls, []);
  assert.deepEqual(recordsOf(director, 'request'), []); // not even a blocked attempt
  assert.deepEqual([director.context.healthy, director.context.sessions], [false, {}]);

  // HEALTH_OK opens the gate: the first request comes after the health message.
  assert.deepEqual(director.dispatch(HEALTH_OK), { accepted: true });
  await flush();
  const [health] = recordsOf(director, 'health');
  assert.ok(health.seq < recordsOf(director, 'request')[0].seq);
  assert.deepEqual(fake.calls.map((call) => [call.method, call.arg]).slice(0, 1), [['createScenario', 'incident']]);
});

test('Req 62.7: HEALTH_OK on the title screen sends nothing until CHECK_IN_READY; a second HEALTH_OK is not accepted', async () => {
  const { clock, fake, director } = setup();
  director.dispatch(ASSETS_READY);
  assert.deepEqual(director.dispatch(HEALTH_OK), { accepted: true });
  assert.deepEqual(director.dispatch(HEALTH_OK), { accepted: false });
  await flush();
  assert.deepEqual(fake.calls, []);
  await runPath(director, ['ENTER'], { clock, stopAt: ['WARNING'] });
  assert.deepEqual(fake.calls, []);
  await runPath(director, [], { clock, stopAt: ['CHECK_IN_READY'] });
  await flush();
  assert.deepEqual(fake.calls.map((call) => call.method), ['createScenario', 'issueSlip']);
  const entered = recordsOf(director, 'state').find((item) => item.state === 'CHECK_IN_READY');
  assert.ok(recordsOf(director, 'request').every((item) => item.seq > entered.seq));
});

// ---------------------------------------------------------------- wrong repair (Req 19.2)

test('Req 19.2: T-15 twice shows the warning and D-09 each time, sends nothing and keeps REPAIR_DECISION; T-16 then repairs', async () => {
  const { clock, fake, director } = setup();
  await runPath(director, [...TO_VISION_4A, 'ACTIVATE_LENS'], { clock, stopAt: ['REPAIR_DECISION'] });
  assert.deepEqual(director.dispatch({ type: 'SKIP' }), { accepted: true }); // ends the D-08 hold
  const sent = fake.calls.length;
  const stateCount = statesOf(director).length;
  for (let n = 1; n <= 2; n += 1) {
    assert.deepEqual(director.dispatch({ type: 'CHOOSE_CREATE_SLIP' }), { accepted: true });
    clock.advance(MINUTES_10); // no timer moves the state on
    await flush();
    assert.equal(director.state, 'REPAIR_DECISION');
    assert.deepEqual([fake.calls.length, statesOf(director).length], [sent, stateCount]);
    assert.equal(recordsOf(director, 'line').filter((item) => item.id === 'D-09').length, n);
    assert.equal(presentations(director, 'wrong-repair-warning').length, n);
    assert.deepEqual(director.context.interactions.map((item) => [item.event, item.enabled]),
      [['CHOOSE_CREATE_SLIP', true], ['CHOOSE_REUSE_SLIP', true]]);
    assert.equal(lastState(director).objective.id, 'O-06');
  }
  assert.ok(!storyEventsOf(director).includes('REPAIR_SELECTED'));

  await runPath(director, ['CHOOSE_REUSE_SLIP'], { clock, ...TO_END });
  assert.equal(director.state, 'CASE_COMPLETE');
  assert.equal(storyEvent(director, 'REPAIR_SELECTED').wrongChoices, 2);
  assert.deepEqual(statesOf(director), PATHS.WRONG_REPAIR);
  assertEndingOnlyViaVerified(director);
});

// ---------------------------------------------------------------- T-14 labels (Req 18.4, 18.5)

test('Req 18.4, 47.1: each T-14 label comes from its Event in the recorded trace list, in Event_Id order', async () => {
  const { clock, fake, director } = setup();
  await runPath(director, [...TO_VISION_4A, 'ACTIVATE_LENS'], { clock, stopAt: ['ROOT_CAUSE_DISCOVERED', 'ERROR_RECOVERY'] });
  assert.equal(director.state, 'ROOT_CAUSE_DISCOVERED');

  const { page, slips: [firstSlip, secondSlip] } = director.context.duplicate;
  const trace = fake.calls.filter((call) => call.method === 'trace' && call.arg === page).at(-1).result.body;
  const carbon = fake.calls.filter((call) => call.method === 'carbon' && call.arg === page).at(-1).result.body;
  const activated = storyEvent(director, 'BHOOT_VISION_ACTIVATED');
  assert.deepEqual(activated.events, trace);
  const find = (kind, match) => trace.find((event) => event.kind === kind && match(event)).id;
  const firstReceived = find('check-in-received', (event) => event.slip === firstSlip);
  const expected = [
    ['FIRST SLIP', firstReceived],
    ['DATABASE RECORD SAVED', find('entry-created', (event) => event.slip === firstSlip)],
    ['CONFIRMATION LOST', find('reply-withheld', (event) => event.request_ref === firstReceived)],
    ['NEW SLIP CREATED', find('check-in-received', (event) => event.slip === secondSlip)],
    ['SECOND RECORD SAVED', find('entry-created', (event) => event.slip === secondSlip)],
    ['DUPLICATE MANIFESTATION', null], // from the carbon read, not an Event
  ];
  assert.deepEqual(expected.map(([label]) => label), T14_LABELS);
  assert.deepEqual(activated.labels.map((item) => [item.label, item.eventId]), expected);
  const ids = expected.slice(0, 5).map(([, id]) => id);
  assert.deepEqual(ids, [...ids].sort((a, b) => a - b));
  assert.deepEqual(activated.eventIds, {
    firstReceived: ids[0], firstOutcome: ids[1], firstWithheld: ids[2], secondReceived: ids[3], secondOutcome: ids[4],
  });
  const manifestation = activated.labels.at(-1);
  assert.deepEqual([manifestation.slips, manifestation.receipts, manifestation.guest],
    [[firstSlip, secondSlip], carbon.map((row) => row.receipt), 'Kiro']);
  assert.deepEqual(activated.missing, []);
  // The presentations show exactly these labels, one at a time.
  assert.deepEqual(presentations(director, 't14-label').map(({ detail }) => [detail.label, detail.eventId, detail.position, detail.total]),
    expected.map(([label, id], i) => [label, id, i + 1, 6]));
});

const MISSING_SOURCES = [
  {
    name: 'the trace has no check-in-received for the second Slip_Id',
    method: 'trace',
    missing: ['NEW SLIP CREATED'],
    tamper: (body, [, second]) => body.filter((event) => !(event.kind === 'check-in-received' && event.slip === second)),
  },
  {
    name: 'the carbon read holds only the first Entry',
    method: 'carbon',
    missing: ['DUPLICATE MANIFESTATION'],
    tamper: (body, [, second]) => body.filter((row) => row.slip !== second),
  },
];

for (const source of MISSING_SOURCES) {
  test(`Req 18.5, 47.1: ERROR_RECOVERY with only the sourced labels when ${source.name}`, async () => {
    // The reader is really called; one source is removed from the lens read's reply.
    let tampered = false;
    const api = (fake, ref) => ({
      ...fake.api,
      [source.method]: async (page) => {
        const result = await fake.api[source.method](page);
        if (tampered || ref.director.state !== 'BHOOT_VISION_READY') return result;
        tampered = true;
        return { ...result, body: source.tamper(result.body, ref.director.context.duplicate.slips) };
      },
    });
    const { clock, director } = setup({ api });
    await runPath(director, P4A, { clock, ...TO_END });

    assert.equal(director.state, 'ERROR_RECOVERY');
    assert.ok(tampered);
    const activated = storyEvent(director, 'BHOOT_VISION_ACTIVATED');
    assert.deepEqual(activated.missing, source.missing);
    assert.deepEqual(activated.labels.map((item) => item.label), T14_LABELS.filter((label) => !source.missing.includes(label)));
    const { error, interactions } = lastState(director);
    assert.deepEqual([error.reason, error.from, error.action, error.missing],
      ['missing-t14-source', 'REALITY_REVEAL', 'RETRY_READ', source.missing]);
    assert.ok(error.message.includes(source.missing[0]));
    assert.deepEqual(interactions.map((item) => item.label), [RECOVERY_ACTIONS.RETRY_READ.label]);
    assert.deepEqual(presentations(director, 't14-label'), []); // no placeholder label
    assert.ok(!statesOf(director).includes('ROOT_CAUSE_DISCOVERED'));
  });
}

// ---------------------------------------------------------------- ERROR_RECOVERY (Req 43, 5.6, 6.9, 63)

const AFTER_INCIDENT_4A = ['SELECT_SLIP', 'CHOOSE_NEW_SLIP', 'ACTIVATE_LENS', 'CHOOSE_REUSE_SLIP'];
const NEW_NIGHT_4A = ['ENTER', ...AFTER_INCIDENT_4A];
const NEW_NIGHT_4B = ['ENTER', 'SELECT_SLIP', 'CHOOSE_CARBON', 'CHOOSE_RECONSTRUCT', 'ACTIVATE_LENS', 'CHOOSE_REUSE_SLIP'];
const replaySend = (fake) => ({ page, fault }) => fault === FAULT_SEND && fake.kindOf(page) === 'replay';

/** Wrap one api method so that only its first reply is changed by `change`. */
const changeFirst = (method, change) => (fake) => {
  let first = true;
  return {
    ...fake.api,
    [method]: async (arg) => {
      const result = await fake.api[method](arg);
      if (!first || !result.ok) return result;
      first = false;
      return change(result);
    },
  };
};

// expect: fields of context.error; includes: text the message must contain; absent:
// Story_Events no record of the failing page may carry; failedEvent: the verify value of
// REPAIR_VERIFICATION_FAILED; resume: the choices after RECOVER up to CASE_COMPLETE.
const RECOVERY_CASES = [
  {
    name: 'Req 43.1: the api aborts the lens carbon read after 20 s',
    path: P4A,
    arrange: ({ fake, director }) => fake.inject('carbon', 'timeout', { when: () => director.state === 'BHOOT_VISION_READY' }),
    expect: { reason: 'timeout', action: 'RETRY_READ', from: 'BHOOT_VISION_READY', method: 'carbon' },
    includes: ['Reading the carbon copy had no result after 20 seconds'],
    resume: ['CHOOSE_REUSE_SLIP'],
  },
  {
    name: 'Req 43.2: the Slip_Issuer reply is not JSON',
    path: P4A,
    arrange: ({ fake }) => fake.inject('issueSlip', 'bad-json'),
    expect: { reason: 'bad-json', action: 'RESTART_SESSION', from: 'CHECK_IN_READY', method: 'issueSlip', session: 'incident' },
    includes: ['not valid JSON'],
    resume: AFTER_INCIDENT_4A,
  },
  {
    name: 'Req 43.2: the Scenario_Issuer replies with the unexpected status 201',
    path: P4A,
    api: changeFirst('createScenario', (result) => ({ ...result, status: 201 })),
    expect: { reason: 'http', status: 201, action: 'RESTART_SESSION', from: 'CHECK_IN_READY', method: 'createScenario', session: 'incident' },
    includes: ['Opening a new guestbook page failed with HTTP 201'],
    resume: AFTER_INCIDENT_4A,
  },
  {
    name: 'Req 43.2: the 4B carbon read gets HTTP 503',
    path: P4B,
    arrange: ({ fake }) => fake.inject('carbon', 'http', { status: 503 }),
    expect: { reason: 'http', status: 503, action: 'RETRY_READ', from: 'RETRY_DECISION', method: 'carbon' },
    includes: ['HTTP 503', 'The guesthouse ledger is not available.'],
    resume: ['CHOOSE_RECONSTRUCT', 'ACTIVATE_LENS', 'CHOOSE_REUSE_SLIP'],
  },
  {
    name: 'Req 5.6: HTTP 409 on the Safe_Retry shows the server message',
    path: P4A,
    arrange: ({ fake }) => fake.inject('checkIn', 'http-409', { when: replaySend(fake) }),
    expect: { reason: 'http', status: 409, serverMessage: CONFLICT_MESSAGE, action: 'RERUN_REPLAY', from: 'SAFE_REPLAY_PENDING', method: 'checkIn' },
    includes: [`The server said: "${CONFLICT_MESSAGE}"`],
    absent: ['IDEMPOTENT_RETRY_CONFIRMED'],
    resume: [],
  },
  {
    name: "Req 6.7: the replay's first Check_In has no reply-withheld",
    path: P4A,
    arrange: ({ fake }) => fake.inject('checkIn', 'missing-withheld', { when: ({ page }) => fake.kindOf(page) === 'replay' }),
    expect: { reason: 'missing-reply-withheld', action: 'RERUN_REPLAY', from: 'SAFE_REPLAY_PENDING', method: 'checkIn', fault: FAULT_AFTER },
    includes: ['does not show the withheld reply'],
    absent: ['ACKNOWLEDGEMENT_LOST', 'IDEMPOTENT_RETRY_CONFIRMED'],
    check: ({ fake, error }) => assert.equal(fake.calls.filter((call) => call.method === 'checkIn' && call.arg.page === error.page).length, 1),
    resume: [],
  },
  {
    name: 'Req 6.9: a dropped send-receipt reply on the 4A Unsafe_Retry is an uncertain write, though the Entry is stored',
    path: P4A,
    arrange: ({ fake }) => fake.inject('checkIn', 'proxy-502', { when: ({ fault }) => fault === FAULT_SEND }),
    expect: { reason: 'no-reply', action: 'RESTART_SESSION', from: 'UNSAFE_RETRY_PENDING', method: 'checkIn', fault: FAULT_SEND, session: 'incident' },
    includes: ['not known whether it was saved'],
    absent: ['DUPLICATE_RECORD_CONFIRMED', 'APPARITION_MANIFESTED'],
    check: ({ fake, error }) => {
      assert.equal(fake.entries(error.page).length, 2); // the write committed
      assert.equal(fake.calls.at(-1).method, 'checkIn'); // and no later read turns it into evidence
    },
    resume: AFTER_INCIDENT_4A,
  },
  {
    name: 'Req 6.9: a dropped Safe_Retry reply is an uncertain write',
    path: P4A,
    arrange: ({ fake }) => fake.inject('checkIn', 'proxy-502', { when: replaySend(fake) }),
    expect: { reason: 'no-reply', action: 'RERUN_REPLAY', from: 'SAFE_REPLAY_PENDING', method: 'checkIn', fault: FAULT_SEND, session: 'replay' },
    includes: ['not known whether it was saved'],
    absent: ['IDEMPOTENT_RETRY_CONFIRMED', 'REPAIR_VERIFICATION_PASSED'],
    check: ({ fake }) => assert.ok(!fake.calls.some((call) => call.method === 'verify')),
    resume: [],
  },
  {
    name: 'Req 19.9: the Replay_Verifier fails condition d',
    path: P4A,
    api: changeFirst('verify', (result) => ({
      ...result, body: { ...result.body, passed: false, failing: ['d'], conditions: { ...result.body.conditions, d: false } },
    })),
    expect: { reason: 'verify-failed', action: 'RERUN_REPLAY', from: 'REPAIR_VERIFICATION_PENDING', method: 'verify', missing: ['d'] },
    includes: ['does not hold exactly one entry with the original slip and receipt'],
    failedEvent: 'failed',
    resume: [],
  },
  {
    name: 'Req 19.9: the Replay_Verifier request gets no reply',
    path: P4A,
    arrange: ({ fake }) => fake.inject('verify', 'no-reply'),
    expect: { reason: 'no-reply', action: 'RERUN_REPLAY', from: 'REPAIR_VERIFICATION_PENDING', method: 'verify' },
    includes: ['Verifying the repair got no reply'],
    failedEvent: 'request-failed',
    resume: [],
  },
  {
    name: 'Req 20.9: a Safe_Retry 200 with another Receipt on branch 4B',
    path: P4B,
    arrange: ({ fake }) => fake.inject('checkIn', 'receipt-mismatch', { when: replaySend(fake) }),
    expect: { reason: 'receipt-mismatch', action: 'RERUN_REPLAY', from: 'SAFE_REPLAY_PENDING', method: 'checkIn' },
    includes: ['does not carry the original receipt'],
    absent: ['IDEMPOTENT_RETRY_CONFIRMED'],
    resume: [],
  },
  {
    name: 'Req 63.6, 63.8: unknown-scenario from the Slip_Issuer on the 4A Unsafe_Retry',
    path: P4A,
    arrange: ({ fake, director }) => fake.inject('issueSlip', 'unknown-scenario', { when: () => director.state === 'UNSAFE_RETRY_PENDING' }),
    expect: { reason: 'unknown-scenario', status: 400, action: 'NEW_NIGHT', from: 'UNSAFE_RETRY_PENDING', method: 'issueSlip' },
    absent: ['UNSAFE_RETRY_REQUESTED'],
    resume: NEW_NIGHT_4A,
  },
  {
    name: "Req 63.6, 63.8: unknown-scenario on the 4B reconstruction's first Check_In",
    path: P4B,
    arrange: ({ fake }) => fake.inject('checkIn', 'unknown-scenario', { when: ({ page }) => fake.kindOf(page) === 'reconstruction' }),
    expect: { reason: 'unknown-scenario', status: 404, action: 'NEW_NIGHT', from: 'UNSAFE_RETRY_PENDING', method: 'checkIn', session: 'reconstruction' },
    absent: ['ACKNOWLEDGEMENT_LOST', 'DATABASE_COMMITTED'],
    resume: NEW_NIGHT_4B,
  },
  {
    name: 'Req 63.6, 63.8: unknown-scenario on the Safe_Retry',
    path: P4A,
    arrange: ({ fake }) => fake.inject('checkIn', 'unknown-scenario', { when: replaySend(fake) }),
    expect: { reason: 'unknown-scenario', status: 404, action: 'NEW_NIGHT', from: 'SAFE_REPLAY_PENDING', method: 'checkIn', session: 'replay' },
    absent: ['IDEMPOTENT_RETRY_CONFIRMED'],
    resume: NEW_NIGHT_4A,
  },
];

for (const row of RECOVERY_CASES) {
  test(`${row.name}: ERROR_RECOVERY with exactly one recovery action, nothing sent until it is used`, async () => {
    const run = setup({ api: row.api });
    const { clock, fake, director } = run;
    row.arrange?.(run);
    await runPath(director, row.path, { clock, ...TO_END });

    assert.equal(director.state, 'ERROR_RECOVERY');
    const entered = lastState(director);
    const { error } = entered;
    for (const [key, value] of Object.entries(row.expect)) assert.deepEqual(error[key], value, key);
    assert.deepEqual(entered.objective, objectiveAtEntry('ERROR_RECOVERY'));
    const only = [['RECOVER', RECOVERY_ACTIONS[row.expect.action].label, true]];
    assert.deepEqual(entered.interactions.map((item) => [item.event, item.label, item.enabled]), only);
    if (row.expect.reason === 'unknown-scenario') {
      assert.equal(error.message, RECOVERY_ACTIONS.NEW_NIGHT.message);
      assert.equal(only[0][1], 'Start a new night');
    } else {
      assert.match(error.message, /This is a real error, not part of the story\.$/);
    }
    for (const text of row.includes ?? []) assert.ok(error.message.includes(text), `${text} in: ${error.message}`);
    for (const name of row.absent ?? []) {
      assert.ok(!recordsOf(director, 'story-event').some((item) => item.name === name && item.page === error.page), name);
    }
    if (row.failedEvent) {
      const failed = storyEvent(director, 'REPAIR_VERIFICATION_FAILED');
      assert.deepEqual([failed.verify, failed.page], [row.failedEvent, error.page]);
    }
    row.check?.({ ...run, error });

    // Req 43.8, 6.9: no Table 3 effect once the failing request settled (except the
    // REPAIR_VERIFICATION_FAILED of Req 19.9), and none in ERROR_RECOVERY.
    const settled = recordsOf(director, 'request').filter((item) => item.phase === 'settled' && item.seq < entered.seq).at(-1);
    assert.deepEqual(recordsOf(director, 'story-event').filter((item) => item.seq > settled.seq).map((item) => item.name),
      row.failedEvent ? ['REPAIR_VERIFICATION_FAILED'] : []);
    // Every other event is refused, and nothing is sent while the player waits.
    const sent = fake.calls.length;
    const seen = director.records.length;
    for (const type of ALL_EVENTS.filter((name) => name !== 'RECOVER')) {
      assert.deepEqual(director.dispatch({ type }), { accepted: false }, type);
    }
    clock.advance(MINUTES_10);
    await flush();
    assert.deepEqual([director.state, fake.calls.length, director.records.length], ['ERROR_RECOVERY', sent, seen]);
    assert.deepEqual(director.context.interactions.map((item) => [item.event, item.label, item.enabled]), only);

    // The one action works: the story continues to CASE_COMPLETE.
    const oldPages = recordsOf(director, 'session').map((item) => item.page);
    const mark = director.records.length;
    await runPath(director, ['RECOVER', ...row.resume], { clock, stopAt: ['CASE_COMPLETE'] });
    assert.equal(director.state, 'CASE_COMPLETE');
    const later = fake.calls.slice(sent);
    if (row.expect.action === 'RETRY_READ') {
      // Repeat the failed read on the same Page_Id.
      assert.equal(pageOf(later[0]), error.page);
      assert.ok(later.some((call) => call.method === error.method && pageOf(call) === error.page));
    } else if (row.expect.action === 'NEW_NIGHT') {
      // Req 63.8: no request on the old night's pages, none even attempted, none of its values reused.
      assert.equal(director.context.playthrough, 2);
      assert.deepEqual([...director.context.retiredPages].sort(), [...oldPages].sort());
      assert.deepEqual([later[0].method, later[0].arg], ['createScenario', 'incident']);
      assert.ok(later.every((call) => !oldPages.includes(pageOf(call))));
      assert.ok(!recordsOf(director, 'request').some((item) => item.phase === 'blocked'));
      const newEvents = director.records.slice(mark).filter((item) => item.type === 'story-event');
      assert.ok(newEvents.every((item) => !oldPages.includes(item.page)));
    } else {
      // Restart the session on a new Page_Id; the failed page gets nothing more.
      const kind = row.expect.action === 'RERUN_REPLAY' ? 'replay' : error.session;
      assert.deepEqual([later[0].method, later[0].arg], ['createScenario', kind]);
      if (error.page) {
        assert.ok(director.context.retiredPages.includes(error.page));
        assert.ok(later.every((call) => pageOf(call) !== error.page));
      }
    }
    assertEndingOnlyViaVerified(director);
  });
}

// ---------------------------------------------------------------- the ending gate (Req 43.4)

test('Req 43.4: CASE_COMPLETE is reached only through REPAIR_VERIFIED, however often the verifier fails and whatever events arrive', async () => {
  const { clock, fake, director } = setup();
  fake.inject('verify', 'verify-failed', { times: 3 });
  const mash = () => {
    for (const type of ALL_EVENTS.filter((name) => name !== 'RECOVER')) director.dispatch({ type });
  };
  await runPath(director, P4A, { clock, stopAt: ['REPAIR_VERIFICATION_PENDING'] });
  for (let failure = 1; failure <= 3; failure += 1) {
    assert.equal(director.state, 'REPAIR_VERIFICATION_PENDING');
    mash();
    await runPath(director, [], { clock, stopAt: ['ERROR_RECOVERY', 'REPAIR_VERIFIED', 'CASE_COMPLETE'] });
    assert.equal(director.state, 'ERROR_RECOVERY');
    mash();
    assert.equal(director.state, 'ERROR_RECOVERY');
    assert.equal(recordsOf(director, 'story-event').filter((item) => item.name === 'REPAIR_VERIFICATION_FAILED').length, failure);
    await runPath(director, ['RECOVER'], { clock, stopAt: ['REPAIR_VERIFICATION_PENDING'] });
  }
  for (const state of ['REPAIR_VERIFIED', 'EXORCISM', 'CASE_COMPLETE']) assert.ok(!statesOf(director).includes(state), state);
  assert.ok(!storyEventsOf(director).includes('REPAIR_VERIFICATION_PASSED'));

  // The fourth replay passes the dual gate, and only then does the ending run.
  await runPath(director, [], { clock, ...TO_END });
  assert.equal(director.state, 'CASE_COMPLETE');
  assert.equal(replayPages(fake).length, 4);
  assert.equal(storyEvent(director, 'REPAIR_VERIFICATION_PASSED').page, replayPages(fake).at(-1));
  assertEndingOnlyViaVerified(director);
});
