// Story_Director branches 4A and 4B up to BHOOT_VISION_READY (task 5.5).
// Requirements 2.4, 3.2, 3.3, 5.6, 9.8, 14.5, 15.1, 15.3–15.5, 16.1–16.7, 17.2, 22.3, 23.3.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CONFLICT_MESSAGE, FAULT_AFTER, FAULT_SEND, createClock, createFakeApi, flush, runPath,
} from './support.mjs';
import {
  RECONSTRUCTION_LABEL, RECONSTRUCTION_NOTE, T11_HOLD_MS, createStoryDirector,
} from '../static/story-director.js';

const INCIDENT = [{ type: 'HEALTH_OK' }, { type: 'ASSETS_READY' }, 'ENTER', 'SELECT_SLIP'];
const PATH_4A = [...INCIDENT, 'CHOOSE_NEW_SLIP'];
const PATH_4B = [...INCIDENT, 'CHOOSE_CARBON', 'CHOOSE_RECONSTRUCT'];
const TO_VISION = { stopAt: ['BHOOT_VISION_READY', 'ERROR_RECOVERY'] };
const BEFORE_BRANCH = ['LOADING', 'READY', 'ARRIVAL', 'WARNING', 'CHECK_IN_READY', 'CHECK_IN_PENDING',
  'ACKNOWLEDGEMENT_LOST', 'RETRY_DECISION'];
const SHARED = ['UNSAFE_RETRY_PENDING', 'DUPLICATE_CONFIRMED', 'APPARITION_MANIFESTED', 'BHOOT_VISION_READY'];
const MINUTES_10 = 10 * 60 * 1000;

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
const stateRecord = (director, name) => recordsOf(director, 'state').find((item) => item.state === name);
const lastState = (director) => recordsOf(director, 'state').at(-1);
const pageOf = (call) => (typeof call.arg === 'string' ? call.arg : call.arg?.page);

/** Every Check_In uses a Slip_Id the Slip_Issuer returned for that page (Requirement 4.2, 4.4). */
function assertNoInventedSlip(fake) {
  const issued = new Set(fake.calls.filter((call) => call.method === 'issueSlip' && call.result?.ok)
    .map((call) => `${call.arg}|${call.result.body.slip}`));
  const checkIns = fake.calls.filter((call) => call.method === 'checkIn');
  assert.ok(checkIns.length > 0);
  for (const call of checkIns) assert.ok(issued.has(`${call.arg.page}|${call.arg.slip}`), JSON.stringify(call.arg));
}

test('4A: T-09 retries on the incident page with a new issued slip; the duplicate is confirmed, then the Apparition', async () => {
  const { clock, fake, director } = setup();
  await runPath(director, PATH_4A, { clock, ...TO_VISION });

  assert.deepEqual(statesOf(director), [...BEFORE_BRANCH, ...SHARED]);
  assert.deepEqual(fake.calls.map((call) => call.method),
    ['createScenario', 'issueSlip', 'checkIn', 'trace', 'issueSlip', 'checkIn', 'carbon']);
  assert.equal(fake.pages().length, 1);
  const [page] = fake.pages();
  const firstSlip = fake.calls[1].result.body.slip;
  const secondSlip = fake.calls[4].result.body.slip;
  assert.notEqual(secondSlip, firstSlip);
  assert.deepEqual(fake.calls[5].arg, { page, slip: secondSlip, guest: 'Kiro', fault: FAULT_SEND });
  assert.equal(fake.calls[6].arg, page);
  assertNoInventedSlip(fake);

  assert.deepEqual(storyEventsOf(director), ['CHECK_IN_REQUESTED', 'DATABASE_COMMITTED', 'ACKNOWLEDGEMENT_LOST',
    'UNSAFE_RETRY_REQUESTED', 'DUPLICATE_RECORD_CONFIRMED', 'APPARITION_MANIFESTED']);
  const requested = storyEvent(director, 'UNSAFE_RETRY_REQUESTED');
  assert.deepEqual([requested.page, requested.slip, requested.firstSlip, requested.guest, requested.fault],
    [page, secondSlip, firstSlip, 'Kiro', FAULT_SEND]);

  // DUPLICATE_RECORD_CONFIRMED carries both real Entries and the first attempt's Event_Ids.
  const [first, second] = fake.entries(page);
  const events = fake.events(page);
  const received = events.find((event) => event.kind === 'check-in-received' && event.slip === firstSlip);
  const confirmed = storyEvent(director, 'DUPLICATE_RECORD_CONFIRMED');
  assert.equal(confirmed.state, 'UNSAFE_RETRY_PENDING');
  assert.deepEqual([confirmed.page, confirmed.slip, confirmed.receipt], [page, secondSlip, second.receipt]);
  assert.deepEqual(confirmed.slips, [firstSlip, secondSlip]);
  assert.deepEqual(confirmed.receipts, [first.receipt, second.receipt]);
  assert.notEqual(first.receipt, second.receipt);
  assert.deepEqual([confirmed.guest, confirmed.status, confirmed.count, confirmed.reconstruction, confirmed.label],
    ['Kiro', 200, 2, false, null]);
  assert.deepEqual(confirmed.eventIds, {
    firstReceived: received.id,
    firstOutcome: events.find((event) => event.kind === 'entry-created' && event.request_ref === received.id).id,
    firstWithheld: events.find((event) => event.kind === 'reply-withheld' && event.request_ref === received.id).id,
  });
  const manifested = storyEvent(director, 'APPARITION_MANIFESTED');
  assert.deepEqual([manifested.page, manifested.slip, manifested.receipt, manifested.cause.seq],
    [page, secondSlip, second.receipt, confirmed.seq]);
  const { duplicate } = director.context;
  assert.deepEqual([duplicate.session, duplicate.page, duplicate.reconstruction, duplicate.slips],
    ['incident', page, false, [firstSlip, secondSlip]]);

  // D-03 when the second entry appears; no D-04 on 4A; T-11, then D-05 (Table 5, Table 8).
  const lines = recordsOf(director, 'line').map((item) => [item.id, item.state]);
  assert.deepEqual(lines.slice(-3), [['D-03', 'DUPLICATE_CONFIRMED'], ['T-11', 'APPARITION_MANIFESTED'],
    ['D-05', 'BHOOT_VISION_READY']]); // C-01 follows D-05 after its hold
  assert.equal(lineOf(director, 'D-04'), undefined);
  // The Written_Line D-03 and T-11 are held before the next state (Requirement 61.5, 17.2).
  assert.ok(stateRecord(director, 'APPARITION_MANIFESTED').at - lineOf(director, 'D-03').at >= 3500);
  assert.ok(stateRecord(director, 'BHOOT_VISION_READY').at - lineOf(director, 'T-11').at >= T11_HOLD_MS);
  assert.equal(stateRecord(director, 'DUPLICATE_CONFIRMED').objective, null); // O-04 pending
  assert.equal(stateRecord(director, 'APPARITION_MANIFESTED').objective.id, 'O-04');
  assert.equal(stateRecord(director, 'BHOOT_VISION_READY').objective, null); // O-CAUSE, then O-05, are pending
  assert.equal(director.records.find((item) => item.type === 'objective' && item.state === 'BHOOT_VISION_READY').id, 'O-CAUSE');
});

test('4B: T-10 reads the carbon, D-04 is held, then T-12 reconstructs on its own page', async () => {
  const { clock, fake, director } = setup();
  await runPath(director, PATH_4B, { clock, ...TO_VISION });

  assert.deepEqual(statesOf(director), [...BEFORE_BRANCH, 'CARBON_EVIDENCE', 'RECONSTRUCTION_READY', ...SHARED]);
  assert.deepEqual(fake.calls.map((call) => call.method), ['createScenario', 'issueSlip', 'checkIn', 'trace',
    'carbon', 'createScenario', 'issueSlip', 'checkIn', 'trace', 'issueSlip', 'checkIn', 'carbon']);
  const [incident, reconstruction] = fake.pages();
  assert.equal(fake.kindOf(incident), 'incident');
  assert.equal(fake.kindOf(reconstruction), 'reconstruction');
  assert.notEqual(reconstruction, incident);

  // After its carbon read the incident page gets no request and keeps one Entry (Requirement 3.3).
  const carbonAt = fake.calls.findIndex((call) => call.method === 'carbon');
  assert.equal(fake.calls[carbonAt].arg, incident);
  const later = fake.calls.slice(carbonAt + 1);
  assert.equal(later[0].arg, 'reconstruction');
  assert.ok(later.slice(1).every((call) => pageOf(call) === reconstruction));
  assert.equal(fake.entries(incident).length, 1);
  const checkIns = later.filter((call) => call.method === 'checkIn').map((call) => call.arg);
  assert.deepEqual(checkIns.map((arg) => [arg.fault, arg.guest]), [[FAULT_AFTER, 'Kiro'], [FAULT_SEND, 'Kiro']]);
  assert.notEqual(checkIns[0].slip, checkIns[1].slip);
  assertNoInventedSlip(fake);

  // CARBON_EVIDENCE_REVEALED carries the incident Entry's Slip_Id, Receipt and Saved_Time.
  const [entry] = fake.entries(incident);
  const revealed = storyEvent(director, 'CARBON_EVIDENCE_REVEALED');
  assert.deepEqual([revealed.state, revealed.page, revealed.slip, revealed.receipt, revealed.savedAt, revealed.count],
    ['RETRY_DECISION', incident, entry.slip, entry.receipt, entry.saved_at, 1]);

  // D-04 in CARBON_EVIDENCE, held for its 3 s Reading_Estimate; T-12 with its one-line label.
  const d04 = lineOf(director, 'D-04');
  assert.deepEqual([d04.state, d04.delivery, d04.holdMs], ['CARBON_EVIDENCE', 'Written', 3000]);
  const ready = stateRecord(director, 'RECONSTRUCTION_READY');
  assert.ok(ready.at - d04.at >= 3000);
  assert.equal(stateRecord(director, 'CARBON_EVIDENCE').objective.id, 'O-CARBON');
  assert.equal(ready.objective.id, 'O-RECONSTRUCT');
  assert.deepEqual(ready.interactions.map((item) => [item.event, item.label, item.note, item.enabled]),
    [['CHOOSE_RECONSTRUCT', 'RECONSTRUCT THE PREVIOUS MISTAKE', RECONSTRUCTION_NOTE, true]]);

  // The reconstruction needs its own lost acknowledgement before the Unsafe_Retry (Requirement 16.5).
  const names = storyEventsOf(director);
  assert.deepEqual(names, ['CHECK_IN_REQUESTED', 'DATABASE_COMMITTED', 'ACKNOWLEDGEMENT_LOST',
    'CARBON_EVIDENCE_REVEALED', 'CHECK_IN_REQUESTED', 'DATABASE_COMMITTED', 'ACKNOWLEDGEMENT_LOST',
    'UNSAFE_RETRY_REQUESTED', 'DUPLICATE_RECORD_CONFIRMED', 'APPARITION_MANIFESTED']);
  const reconEvents = recordsOf(director, 'story-event').slice(4);
  assert.ok(reconEvents.every((item) => item.page === reconstruction && item.reconstruction === true));

  // The duplicate is labelled as the reconstruction (Requirement 16.6).
  const [first, second] = fake.entries(reconstruction);
  const confirmed = storyEvent(director, 'DUPLICATE_RECORD_CONFIRMED');
  assert.deepEqual([confirmed.receipts, confirmed.slips, confirmed.label],
    [[first.receipt, second.receipt], [first.slip, second.slip], RECONSTRUCTION_LABEL]);
  assert.equal(storyEvent(director, 'APPARITION_MANIFESTED').label, RECONSTRUCTION_LABEL);
  const { duplicate, sessions } = director.context;
  assert.deepEqual([duplicate.session, duplicate.page, duplicate.reconstruction], ['reconstruction', reconstruction, true]);

  // The incident's single-Entry result stays for comparison (Requirement 16.7).
  const kept = sessions.incident.carbonRead;
  assert.deepEqual([kept.page, kept.count, kept.slip, kept.receipt], [incident, 1, entry.slip, entry.receipt]);
  assert.deepEqual(kept.entries, [entry]);
});

test('4A and 4B converge at APPARITION_MANIFESTED and continue identically', async () => {
  const tail = async (path) => {
    const { clock, director } = setup();
    await runPath(director, path, { clock, ...TO_VISION });
    const states = recordsOf(director, 'state');
    const from = states.findIndex((item) => item.state === 'APPARITION_MANIFESTED');
    const since = states[from].seq;
    return {
      states: states.slice(from).map(({ state, objective, camera, lighting, tension, interactions }) =>
        ({ state, objective, camera, lighting, tension, interactions })),
      lines: recordsOf(director, 'line').filter((item) => item.seq >= since).map((item) => [item.id, item.state]),
    };
  };
  const a = await tail(PATH_4A);
  const b = await tail(PATH_4B);
  assert.deepEqual(a.states.map((item) => item.state), ['APPARITION_MANIFESTED', 'BHOOT_VISION_READY']);
  assert.deepEqual(b, a);
});

test('skipping animations and lines keeps the same states and requests on both branches', async () => {
  for (const path of [PATH_4A, PATH_4B]) {
    const runWith = async (handshake) => {
      const { clock, fake, director } = setup();
      await runPath(director, path, { clock, handshake, ...TO_VISION });
      return { states: statesOf(director), requests: fake.calls.map((call) => [call.method, JSON.stringify(call.arg)]) };
    };
    assert.deepEqual(await runWith(['SKIP']), await runWith(['ANIMATION_DONE']));
  }
});

for (const [branch, path, session] of [['4A', PATH_4A, 'incident'], ['4B', PATH_4B, 'reconstruction']]) {
  test(`${branch}: HTTP 409 on the Unsafe_Retry enters ERROR_RECOVERY with the server's message`, async () => {
    const { clock, fake, director } = setup();
    fake.inject('checkIn', 'http-409', { when: ({ fault }) => fault === FAULT_SEND });
    await runPath(director, path, { clock, ...TO_VISION });

    assert.equal(director.state, 'ERROR_RECOVERY');
    const { error, interactions } = lastState(director);
    assert.deepEqual([error.reason, error.status, error.from, error.session, error.action],
      ['http', 409, 'UNSAFE_RETRY_PENDING', session, 'RESTART_SESSION']);
    assert.ok(error.message.includes(CONFLICT_MESSAGE));
    assert.deepEqual(interactions.map((item) => item.label), ['Restart on a new page']);
    assert.equal(fake.calls.at(-1).method, 'checkIn'); // no carbon read after the 409
    for (const name of ['DUPLICATE_RECORD_CONFIRMED', 'APPARITION_MANIFESTED']) {
      assert.ok(!storyEventsOf(director).includes(name), name);
    }
    assert.equal(lineOf(director, 'D-03'), undefined);

    if (branch === '4B') {
      // The restart reopens the reconstruction on a new page; the incident page stays untouched.
      const [incident, oldReconstruction] = fake.pages();
      const sentBefore = fake.calls.length;
      await runPath(director, ['RECOVER', 'CHOOSE_RECONSTRUCT'], { clock, stopAt: ['BHOOT_VISION_READY'] });
      assert.equal(director.state, 'BHOOT_VISION_READY');
      assert.ok(statesOf(director).includes('RECONSTRUCTION_READY'));
      const newReconstruction = fake.pages()[2];
      assert.equal(fake.kindOf(newReconstruction), 'reconstruction');
      assert.deepEqual(director.context.retiredPages, [oldReconstruction]);
      assert.ok(fake.calls.slice(sentBefore + 1).every((call) => pageOf(call) === newReconstruction));
      assert.equal(fake.entries(incident).length, 1);
      assert.equal(director.context.duplicate.page, newReconstruction);
    }
  });
}

test('4B: a failed carbon read offers "Repeat the read" and repeats it on the same page', async () => {
  const { clock, fake, director } = setup();
  fake.inject('carbon', 'no-reply');
  await runPath(director, [...INCIDENT, 'CHOOSE_CARBON'], { clock, stopAt: ['ERROR_RECOVERY', 'CARBON_EVIDENCE'] });

  assert.equal(director.state, 'ERROR_RECOVERY');
  const [incident] = fake.pages();
  const { error, interactions } = lastState(director);
  assert.deepEqual([error.reason, error.action, error.from, error.method, error.page],
    ['no-reply', 'RETRY_READ', 'RETRY_DECISION', 'carbon', incident]);
  assert.match(error.message, /real error, not part of the story/);
  assert.deepEqual(interactions.map((item) => item.label), ['Repeat the read']);
  assert.ok(!storyEventsOf(director).includes('CARBON_EVIDENCE_REVEALED'));
  assert.equal(lineOf(director, 'D-04'), undefined);

  await runPath(director, ['RECOVER'], { clock, stopAt: ['CARBON_EVIDENCE'] });
  assert.equal(director.state, 'CARBON_EVIDENCE');
  assert.deepEqual(fake.calls.filter((call) => call.method === 'carbon').map((call) => call.arg), [incident, incident]);
  assert.equal(fake.pages().length, 1);
  assert.equal(storyEvent(director, 'CARBON_EVIDENCE_REVEALED').page, incident);
});

test('4B: a carbon read without the first Entry restarts the incident on a new page', async () => {
  // The Carbon_Reader is really called; its reply is emptied to model a Ledger missing the Entry.
  const api = (fake) => ({ ...fake.api, carbon: async (page) => ({ ...(await fake.api.carbon(page)), body: [] }) });
  const { clock, fake, director } = setup({ api });
  await runPath(director, [...INCIDENT, 'CHOOSE_CARBON'], { clock, stopAt: ['ERROR_RECOVERY', 'CARBON_EVIDENCE'] });

  assert.equal(director.state, 'ERROR_RECOVERY');
  const { error } = lastState(director);
  assert.deepEqual([error.reason, error.action, error.session, error.missing],
    ['missing-first-entry', 'RESTART_SESSION', 'incident', ['first-entry']]);
  assert.ok(!storyEventsOf(director).includes('CARBON_EVIDENCE_REVEALED'));

  const [oldIncident] = fake.pages();
  await runPath(director, ['RECOVER'], { clock, stopAt: ['CHECK_IN_READY'] });
  await flush();
  assert.equal(director.state, 'CHECK_IN_READY');
  assert.deepEqual(director.context.retiredPages, [oldIncident]);
  assert.notEqual(director.context.sessions.incident.page, oldIncident);
});

const EVIDENCE_FAILURES = [
  {
    name: '4A: a 200 whose Receipt is not in the carbon read',
    path: PATH_4A,
    inject: (fake) => fake.inject('checkIn', 'receipt-mismatch', { when: ({ fault }) => fault === FAULT_SEND }),
    reason: 'missing-duplicate',
    session: 'incident',
    absent: ['DUPLICATE_RECORD_CONFIRMED', 'APPARITION_MANIFESTED'],
  },
  {
    name: '4B: the reconstruction\'s first Check_In has no reply-withheld',
    path: PATH_4B,
    inject: (fake) => fake.inject('checkIn', 'missing-withheld', { when: ({ page }) => fake.kindOf(page) === 'reconstruction' }),
    reason: 'missing-reply-withheld',
    session: 'reconstruction',
    // Without the reconstruction's lost acknowledgement no Unsafe_Retry is sent (Requirement 16.5).
    absent: ['UNSAFE_RETRY_REQUESTED', 'DUPLICATE_RECORD_CONFIRMED', 'APPARITION_MANIFESTED'],
  },
];

for (const failure of EVIDENCE_FAILURES) {
  test(`ERROR_RECOVERY, never DUPLICATE_RECORD_CONFIRMED: ${failure.name}`, async () => {
    const { clock, fake, director } = setup();
    failure.inject(fake);
    await runPath(director, failure.path, { clock, ...TO_VISION });

    assert.equal(director.state, 'ERROR_RECOVERY');
    const { error } = lastState(director);
    assert.deepEqual([error.reason, error.session, error.action], [failure.reason, failure.session, 'RESTART_SESSION']);
    for (const name of failure.absent) assert.ok(!storyEventsOf(director).includes(name), name);
    assert.equal(director.context.duplicate, null);
  });
}

test('choices wait without a time limit (Requirement 23.3)', async () => {
  const { clock, fake, director } = setup();
  await runPath(director, INCIDENT, { clock, stopAt: ['RETRY_DECISION'] });
  for (const [choice, state] of [[null, 'RETRY_DECISION'], ['CHOOSE_CARBON', 'RECONSTRUCTION_READY']]) {
    if (choice) await runPath(director, [choice], { clock, stopAt: [state] });
    assert.equal(director.state, state);
    assert.equal(clock.pending(), 0);
    const sent = fake.calls.length;
    const seen = director.records.length;
    clock.advance(MINUTES_10);
    await flush();
    assert.equal(director.state, state);
    assert.equal(fake.calls.length, sent);
    assert.equal(director.records.length, seen);
  }
});
