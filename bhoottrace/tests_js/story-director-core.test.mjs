// Story_Director core and incident path (task 5.4). The full example suite is task 5.7.
// Requirements 6.4–6.9, 9.3–9.8, 10.2, 10.3, 12, 13.3, 14.1–14.3, 25.4, 43.1–43.3, 62.7, 62.11, 63.6.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  CONFLICT_MESSAGE, FAULT_AFTER, createClock, createFakeApi, flush, runPath,
} from './support.mjs';
import {
  REQUEST_TIMEOUT_MS, createStoryDirector, normaliseGuest,
} from '../static/story-director.js';

const INCIDENT = [{ type: 'HEALTH_OK' }, { type: 'ASSETS_READY' }, 'ENTER', 'SELECT_SLIP'];
const INCIDENT_STATES = ['LOADING', 'READY', 'ARRIVAL', 'WARNING', 'CHECK_IN_READY',
  'CHECK_IN_PENDING', 'ACKNOWLEDGEMENT_LOST', 'RETRY_DECISION'];
const STOP = { stopAt: ['RETRY_DECISION', 'ERROR_RECOVERY'] };

function setup({ settings, api } = {}) {
  const clock = createClock();
  const fake = createFakeApi({ clock });
  const director = createStoryDirector({ api: api ? api(fake) : fake.api, clock, settings });
  return { clock, fake, director };
}

const recordsOf = (director, type) => director.records.filter((item) => item.type === type);
const statesOf = (director) => recordsOf(director, 'state').map((item) => item.state);
const storyEventsOf = (director) => recordsOf(director, 'story-event').map((item) => item.name);
const lineOf = (director, id) => recordsOf(director, 'line').find((item) => item.id === id);
const lastState = (director) => recordsOf(director, 'state').at(-1);

test('incident path: issued page and slip, after-writing, trace evidence, T-07 then T-08', async () => {
  const { clock, fake, director } = setup();
  await runPath(director, INCIDENT, { clock, ...STOP });

  assert.deepEqual(statesOf(director), INCIDENT_STATES);
  assert.deepEqual(fake.calls.map((call) => call.method), ['createScenario', 'issueSlip', 'checkIn', 'trace']);
  const [page] = fake.pages();
  assert.equal(fake.calls[0].arg, 'incident');
  assert.equal(fake.kindOf(page), 'incident');
  const slip = fake.calls[1].result.body.slip;
  assert.deepEqual(fake.calls[2].arg, { page, slip, guest: 'Kiro', fault: FAULT_AFTER });

  // Each Story_Event carries the backend values that justified it (Requirement 10.3).
  assert.deepEqual(storyEventsOf(director), ['CHECK_IN_REQUESTED', 'DATABASE_COMMITTED', 'ACKNOWLEDGEMENT_LOST']);
  const lost = recordsOf(director, 'story-event').at(-1);
  const [received, outcome, withheld] = fake.events(page);
  assert.deepEqual([received.kind, outcome.kind, withheld.kind], ['check-in-received', 'entry-created', 'reply-withheld']);
  assert.equal(lost.page, page);
  assert.equal(lost.slip, slip);
  assert.equal(lost.receipt, fake.entries(page)[0].receipt);
  assert.deepEqual(lost.eventIds, { received: received.id, outcome: outcome.id, withheld: withheld.id });

  // WARNING: D-01, the beat, D-02, then the note and O-01 (Requirement 12.2, 12.4).
  const order = recordsOf(director, 'line').map((item) => item.id);
  assert.deepEqual(order, ['D-01', 'D-02', 'T-05', 'T-07', 'T-08']);
  assert.ok(recordsOf(director, 'objective')[0].seq > lineOf(director, 'D-02').seq);

  // T-08 follows T-07 after 1 to 3 seconds (Requirement 14.2); then O-03 and both choices.
  const pause = lineOf(director, 'T-08').at - lineOf(director, 'T-07').at;
  assert.ok(pause >= 1000 && pause <= 3000, `pause ${pause} ms`);
  const decision = lastState(director);
  assert.equal(decision.objective.id, 'O-03');
  assert.deepEqual(decision.interactions.map((item) => item.event), ['CHOOSE_NEW_SLIP', 'CHOOSE_CARBON']);
});

test('readiness gate: no issuer or check-in request before HEALTH_OK', async () => {
  const { clock, fake, director } = setup();
  await runPath(director, [{ type: 'ASSETS_READY' }, 'ENTER', 'SELECT_SLIP'], { clock });

  assert.equal(director.state, 'CHECK_IN_READY');
  assert.deepEqual(fake.calls, []);
  const slip = director.context.interactions.find((item) => item.event === 'SELECT_SLIP');
  assert.deepEqual([slip.enabled, slip.reason], [false, 'connecting']);
  assert.deepEqual(director.dispatch({ type: 'SELECT_SLIP' }), { accepted: false });
  assert.deepEqual(fake.calls, []);

  assert.deepEqual(director.dispatch({ type: 'HEALTH_OK' }), { accepted: true });
  await flush();
  assert.deepEqual(fake.calls.map((call) => call.method), ['createScenario', 'issueSlip']);
  assert.deepEqual(director.dispatch({ type: 'SELECT_SLIP' }), { accepted: true });
  assert.equal(director.state, 'CHECK_IN_PENDING');
});

test('unaccepted events change nothing and send nothing', async () => {
  const { clock, fake, director } = setup();
  const wrong = [{ type: 'SELECT_SLIP' }, { type: 'CHOOSE_NEW_SLIP' }, { type: 'RECOVER' }, { type: 'NOPE' },
    { type: 'ANIMATION_DONE' }, { type: 'LINE_DONE', id: 'D-09' }, {}, null];
  const probe = (events = wrong) => {
    const before = [director.state, director.records.length, fake.calls.length, JSON.stringify(director.context)];
    for (const event of events) assert.deepEqual(director.dispatch(event), { accepted: false });
    assert.deepEqual([director.state, director.records.length, fake.calls.length, JSON.stringify(director.context)], before);
  };
  probe(); // LOADING
  director.dispatch({ type: 'ASSETS_READY' });
  probe(); // READY
  await runPath(director, [{ type: 'HEALTH_OK' }, 'ENTER', 'SELECT_SLIP'], { clock, stopAt: ['CHECK_IN_PENDING'] });
  await flush();
  director.dispatch({ type: 'ANIMATION_DONE' });
  await runPath(director, [], { clock, ...STOP });
  assert.equal(director.state, 'RETRY_DECISION');
  // RETRY_DECISION accepts T-09 and T-10 (task 5.5); everything else changes nothing.
  probe(wrong.filter((event) => event?.type !== 'CHOOSE_NEW_SLIP')
    .concat([{ type: 'CHOOSE_RECONSTRUCT' }, { type: 'ACTIVATE_LENS' }]));
});

test('a pending request disables interactions; a 20 s timeout enters ERROR_RECOVERY with one action', async () => {
  const { clock, fake, director } = setup();
  fake.inject('issueSlip', 'hang');
  await runPath(director, INCIDENT, { clock, stopAt: ['CHECK_IN_READY'] });
  await flush();

  const slip = director.context.interactions.find((item) => item.event === 'SELECT_SLIP');
  assert.deepEqual([slip.enabled, slip.reason], [false, 'request-pending']);
  assert.equal(director.context.pending.method, 'issueSlip');
  assert.deepEqual(director.dispatch({ type: 'SELECT_SLIP' }), { accepted: false });

  clock.advance(REQUEST_TIMEOUT_MS);
  await flush();
  assert.equal(director.state, 'ERROR_RECOVERY');
  const { error, interactions } = lastState(director);
  assert.equal(error.reason, 'timeout');
  assert.equal(error.action, 'RESTART_SESSION');
  assert.match(error.message, /real error, not part of the story/);
  assert.deepEqual(interactions.map((item) => [item.event, item.label, item.enabled]),
    [['RECOVER', 'Restart on a new page', true]]);

  // The retry restarts the Incident_Session on a new Page_Id, again with after-writing.
  const [oldPage] = fake.pages();
  const sentBefore = fake.calls.length;
  await runPath(director, ['RECOVER', 'SELECT_SLIP'], { clock, stopAt: ['RETRY_DECISION'] });
  assert.equal(director.state, 'RETRY_DECISION');
  const later = fake.calls.slice(sentBefore);
  assert.ok(later.every((call) => call.arg !== oldPage && call.arg?.page !== oldPage));
  const retryCheckIn = later.find((call) => call.method === 'checkIn');
  assert.notEqual(retryCheckIn.arg.page, oldPage);
  assert.equal(retryCheckIn.arg.fault, FAULT_AFTER);
});

const FAILURES = [
  { name: 'check-in timeout', method: 'checkIn', mode: 'timeout', reason: 'timeout' },
  { name: 'check-in HTTP 409', method: 'checkIn', mode: 'http-409', reason: 'http', status: 409, serverMessage: CONFLICT_MESSAGE },
  { name: 'no reply-withheld Event', method: 'checkIn', mode: 'missing-withheld', reason: 'missing-reply-withheld' },
  { name: 'trace read without reply', method: 'trace', mode: 'no-reply', reason: 'no-reply' },
  { name: 'trace read not JSON', method: 'trace', mode: 'bad-json', reason: 'bad-json' },
  { name: 'trace read wrong shape', method: 'trace', mode: 'bad-shape', reason: 'bad-shape' },
  { name: 'Scenario_Issuer HTTP 500', method: 'createScenario', mode: 'http', reason: 'http', status: 500 },
];

for (const failure of FAILURES) {
  test(`ERROR_RECOVERY, never ACKNOWLEDGEMENT_LOST: ${failure.name}`, async () => {
    const { clock, fake, director } = setup();
    fake.inject(failure.method, failure.mode);
    await runPath(director, INCIDENT, { clock, ...STOP });

    assert.equal(director.state, 'ERROR_RECOVERY');
    const { error, interactions, objective } = lastState(director);
    assert.equal(error.reason, failure.reason);
    if (failure.status) assert.equal(error.status, failure.status);
    if (failure.serverMessage) assert.ok(error.message.includes(failure.serverMessage));
    assert.equal(objective.id, 'O-RECOVERY');
    assert.equal(interactions.length, 1);
    assert.ok(!storyEventsOf(director).includes('ACKNOWLEDGEMENT_LOST'));
    assert.equal(lineOf(director, 'T-07'), undefined);
  });
}

test('unknown-scenario: "Start a new night" starts fresh pages and sends nothing more to old ones', async () => {
  const { clock, fake, director } = setup();
  fake.inject('trace', 'unknown-scenario');
  await runPath(director, INCIDENT, { clock, ...STOP });

  const { error, interactions } = lastState(director);
  assert.deepEqual([error.reason, error.action], ['unknown-scenario', 'NEW_NIGHT']);
  assert.deepEqual(interactions.map((item) => item.label), ['Start a new night']);
  const [oldPage] = fake.pages();
  assert.deepEqual(director.context.retiredPages, [oldPage]);

  const sentBefore = fake.calls.length;
  await runPath(director, ['RECOVER', 'ENTER', 'SELECT_SLIP'], { clock, stopAt: ['RETRY_DECISION'] });
  assert.equal(director.state, 'RETRY_DECISION');
  assert.equal(director.context.playthrough, 2);
  const later = fake.calls.slice(sentBefore);
  assert.deepEqual(later.map((call) => call.method), ['createScenario', 'issueSlip', 'checkIn', 'trace']);
  assert.ok(later.every((call) => call.arg !== oldPage && call.arg?.page !== oldPage));
});

test('handshake: evidence waits for ANIMATION_DONE or SKIP; an early animation gets a waiting cue', async () => {
  // Evidence first: the state holds until the signing animation is skipped (Requirement 9.6).
  const first = setup();
  await runPath(first.director, INCIDENT, { clock: first.clock, stopAt: ['CHECK_IN_PENDING'] });
  await flush();
  assert.equal(first.fake.calls.at(-1).method, 'trace');
  assert.equal(first.director.state, 'CHECK_IN_PENDING');
  assert.ok(!storyEventsOf(first.director).includes('ACKNOWLEDGEMENT_LOST'));
  assert.deepEqual(first.director.dispatch({ type: 'SKIP' }), { accepted: true });
  assert.equal(first.director.state, 'ACKNOWLEDGEMENT_LOST');

  // Animation first: a waiting presentation until the evidence arrives (Requirement 9.7).
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const second = setup({ api: (fake) => ({ ...fake.api, trace: async (page) => { await gate; return fake.api.trace(page); } }) });
  await runPath(second.director, INCIDENT, { clock: second.clock, stopAt: ['CHECK_IN_PENDING'] });
  await flush();
  assert.deepEqual(second.director.dispatch({ type: 'ANIMATION_DONE' }), { accepted: true });
  assert.equal(second.director.state, 'CHECK_IN_PENDING');
  assert.equal(recordsOf(second.director, 'presentation').at(-1).phase, 'waiting');
  release();
  await flush();
  assert.equal(second.director.state, 'ACKNOWLEDGEMENT_LOST');
});

test('settings flags never change the states or the requests', async () => {
  const runWith = async (settings) => {
    const { clock, fake, director } = setup({ settings });
    await runPath(director, INCIDENT, { clock, handshake: settings.skipAnimations ? ['SKIP'] : ['ANIMATION_DONE'], ...STOP });
    return {
      states: statesOf(director),
      requests: fake.calls.map((call) => [call.method, JSON.stringify(call.arg)]),
      events: storyEventsOf(director),
    };
  };
  const baseline = await runWith({});
  assert.deepEqual(baseline.states, INCIDENT_STATES);
  for (const settings of [{ reducedMotion: true }, { muted: true }, { skipAnimations: true }, { preset: 'LOW' }]) {
    assert.deepEqual(await runWith(settings), baseline, JSON.stringify(settings));
  }
});

test('guest name is normalised as in scene.js and sent with the check-in', async () => {
  assert.equal(normaliseGuest('  Asha  '), 'Asha');
  assert.equal(normaliseGuest(''), 'Kiro');
  assert.equal(normaliseGuest(undefined), 'Kiro');
  assert.equal(normaliseGuest('x'.repeat(81)), 'x'.repeat(80));
  const { clock, fake, director } = setup();
  await runPath(director, [...INCIDENT.slice(0, 3), { type: 'SELECT_SLIP', guest: '  Asha ' }], { clock, ...STOP });
  assert.equal(fake.calls.find((call) => call.method === 'checkIn').arg.guest, 'Asha');
});

test('story-director.js stays pure: no browser globals', async () => {
  const source = await readFile(new URL('../static/story-director.js', import.meta.url), 'utf8');
  for (const name of ['window', 'document', 'THREE', 'AudioContext']) {
    assert.doesNotMatch(source, new RegExp(`\\b${name}\\b`), name);
  }
});
