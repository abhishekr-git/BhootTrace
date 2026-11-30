// Feature: guest-who-never-left, Property 19: The Verified_Ending obeys the dual gate for every outcome combination
// Validates: Requirements 20.7, 20.8, 20.9, 20.10, 8.6
//
// For any Safe_Retry outcome (HTTP 200 with the Original_Receipt, HTTP 200 with another
// Receipt, an HTTP error, no reply) and any Replay_Verifier outcome (passed with the
// Original_Receipt, passed with another Receipt, failed, a request error), the
// Story_Director emits REPAIR_VERIFICATION_PASSED and enters EXORCISM exactly when both
// carry the Original_Receipt. Otherwise no part of the Verified_Ending starts: the
// Held_Bell holds while only the 200 is present, then REPAIR_VERIFICATION_FAILED with a
// rerun (verifier failed or unavailable, Requirement 19.9, 20.8) or ERROR_RECOVERY
// without it (Requirement 20.9).
//
// Every run goes through createStoryDirector and the fake Desk_Server of support.mjs:
// runPath plays a branch up to SAFE_REPLAY_PENDING, then the injected outcomes play out.
// When the Safe_Retry is not a 200 with the Original_Receipt, the director enters
// ERROR_RECOVERY before it asks the verifier, so those runs assert that no verify
// request was sent.
//
// A failing run names its seed and plan. Repeat one seeded run with
//   P19_SEED=<seed> P19_RUNS=1 node --test bhoottrace/tests_js/p19-dual-gate.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  FAULT_AFTER, FAULT_SEND, createClock, createFakeApi, createRng, flush, runPath,
} from './support.mjs';
import { createStoryDirector } from '../static/story-director.js';
import { CUE_SHEET, RECOVERY_ACTIONS } from '../static/story-data.js';

const RETRY_OUTCOMES = ['200-original', '200-other', 'http-error', 'no-reply'];
const VERIFY_OUTCOMES = ['passed-original', 'passed-other', 'failed', 'request-error'];
const START = [{ type: 'HEALTH_OK' }, { type: 'ASSETS_READY' }, 'ENTER', 'SELECT_SLIP'];
const TO_REPLAY = {
  '4A': [...START, 'CHOOSE_NEW_SLIP', 'ACTIVATE_LENS', 'CHOOSE_REUSE_SLIP'],
  '4B': [...START, 'CHOOSE_CARBON', 'CHOOSE_RECONSTRUCT', 'ACTIVATE_LENS', 'CHOOSE_REUSE_SLIP'],
};
const TERMINAL = ['CASE_COMPLETE', 'ERROR_RECOVERY'];
const GATE_EVENTS = ['IDEMPOTENT_RETRY_CONFIRMED', 'REPAIR_VERIFICATION_PASSED', 'REPAIR_VERIFICATION_FAILED',
  'CASE_COMPLETED'];
const VERIFY_DELAY_MS = 1000; // the verifier's reply in the 16 fixed combinations

// Every part of the Verified_Ending the director can start (Requirement 20.7, design §5.3):
// its states, Story_Events, lines and presentations, and the cues those trigger
// (the Clear_Bell S-CLEAR on entering EXORCISM, D-11, D-12, the dawn of Lighting_State C).
const ENDING_STATES = ['REPAIR_VERIFIED', 'EXORCISM', 'CASE_COMPLETE'];
const ENDING_EVENTS = ['REPAIR_VERIFICATION_PASSED', 'CASE_COMPLETED'];
const ENDING_LINES = ['D-11', 'D-12', 'T-19', 'T-20'];
const ENDING_PRESENTATIONS = ['verified', 'exorcism'];
const ENDING_CUES = CUE_SHEET.filter(({ trigger }) => ENDING_STATES.includes(trigger.state)
  || trigger.lighting === 'C' || ENDING_EVENTS.includes(trigger.event));

const isEnding = (item) => (item.type === 'state' && (ENDING_STATES.includes(item.state) || item.lighting === 'C'))
  || (item.type === 'story-event' && ENDING_EVENTS.includes(item.name))
  || (item.type === 'line' && ENDING_LINES.includes(item.id))
  || (item.type === 'presentation' && ENDING_PRESENTATIONS.includes(item.name));

/** The ending cues whose trigger (a state, a Lighting_State or a Story_Event) is in the records. */
const endingCues = (records) => ENDING_CUES.filter(({ trigger }) => records.some((item) =>
  (item.type === 'state' && (item.state === trigger.state
    || (trigger.lighting !== undefined && item.lighting === trigger.lighting)))
  || (item.type === 'story-event' && item.name === trigger.event))).map((cue) => cue.id);

const describeItem = (item) => `${item.seq}:${item.type}:${item.state ?? ''}:${item.name ?? item.id ?? ''}`;

// ---------------------------------------------------------------- injected outcomes

const variant = (mode, options = {}, note = null) => ({ mode, options, note });
const labelOf = ({ mode, options, note }) => [mode ?? 'real reply', note,
  options.status && `HTTP ${options.status}`, options.delayMs != null && `after ${options.delayMs} ms`]
  .filter(Boolean).join(', ');

const delayOrNow = (rng) => (rng.next() < 0.3 ? null : rng.int(0, 6000));

/** A Verification_Result that fails one condition and still carries the Original_Receipt. */
const breakCondition = (name) => (real) => ({
  ...real, passed: false, conditions: { ...real.conditions, [name]: false }, failing: [name],
});

// Fixed injections for the 16 combinations (verify replies after VERIFY_DELAY_MS).
const CANONICAL = {
  retry: {
    '200-original': variant(null),
    '200-other': variant('receipt-mismatch'),
    'http-error': variant('http', { status: 500 }),
    'no-reply': variant('no-reply'),
  },
  verify: {
    'passed-original': variant('reply', { delayMs: VERIFY_DELAY_MS }),
    'passed-other': variant('receipt-mismatch', { delayMs: VERIFY_DELAY_MS }),
    failed: variant('verify-failed', { delayMs: VERIFY_DELAY_MS }),
    'request-error': variant('no-reply', { delayMs: VERIFY_DELAY_MS }),
  },
};

// Generators of every injection that gives each outcome, for the seeded runs.
const RETRY_VARIANTS = {
  '200-original': [() => variant(null), (rng) => variant('reply', { delayMs: rng.int(0, 6000) })],
  '200-other': [(rng) => variant('receipt-mismatch', { delayMs: delayOrNow(rng) })],
  'http-error': [
    (rng) => variant('http', { status: rng.pick([400, 409, 500, 503]), delayMs: delayOrNow(rng) }),
    () => variant('http-409'),
  ],
  'no-reply': [
    (rng) => variant('no-reply', { delayMs: delayOrNow(rng) }),
    (rng) => variant('proxy-502', { delayMs: delayOrNow(rng) }),
    () => variant('timeout'),
    () => variant('hang'),
  ],
};
const VERIFY_VARIANTS = {
  'passed-original': [() => variant(null), (rng) => variant('reply', { delayMs: rng.int(0, 6000) })],
  'passed-other': [(rng) => variant('receipt-mismatch', { delayMs: delayOrNow(rng) })],
  failed: [
    (rng) => variant('verify-failed', { delayMs: delayOrNow(rng) }, 'read failed'),
    (rng) => {
      const name = rng.pick(['a', 'b', 'c', 'd', 'e']);
      return variant('verify-failed', { processed: true, body: breakCondition(name), delayMs: delayOrNow(rng) },
        `condition ${name} false, Original_Receipt kept`);
    },
  ],
  'request-error': [
    (rng) => variant('http', { status: rng.pick([500, 503]), delayMs: delayOrNow(rng) }),
    (rng) => variant('no-reply', { delayMs: delayOrNow(rng) }),
    () => variant('timeout'),
    () => variant('hang'),
    (rng) => variant('bad-json', { delayMs: delayOrNow(rng) }),
    (rng) => variant('bad-shape', { delayMs: delayOrNow(rng) }),
  ],
};

/** The outcome class of the Safe_Retry reply the fake Desk_Server gave (undefined: never settled). */
function observedRetry(result, original) {
  if (result?.ok && result.status === 200) return result.body?.receipt === original ? '200-original' : '200-other';
  if (result && (result.reason === 'http' || result.status != null)) return 'http-error';
  return 'no-reply';
}

/** The outcome class of the verifier reply the fake Desk_Server gave. */
function observedVerify(result, original) {
  if (result?.ok && result.status === 200 && typeof result.body?.passed === 'boolean') {
    if (!result.body.passed) return 'failed';
    return result.body.receipt === original ? 'passed-original' : 'passed-other';
  }
  return 'request-error';
}

function expectation({ retry, verify }) {
  if (retry !== '200-original') return 'ERROR_RECOVERY before any verify request';
  if (verify === 'passed-original') return 'REPAIR_VERIFICATION_PASSED, EXORCISM, CASE_COMPLETE';
  if (verify === 'passed-other') return 'ERROR_RECOVERY without REPAIR_VERIFICATION_FAILED';
  return 'REPAIR_VERIFICATION_FAILED and a rerun';
}

const describePlan = (plan) => [
  plan.seed !== undefined ? `seed ${plan.seed}` : 'fixed combination',
  `branch ${plan.branch}`,
  `Safe_Retry ${plan.retry} (${labelOf(plan.retryVariant)})`,
  `verifier ${plan.verify} (${labelOf(plan.verifyVariant)})`,
  plan.handshake ? `handshake ${plan.handshake.join('/')}` : null,
].filter(Boolean).join('; ');

/** Run fn; a failure names the seed and combination that produced it. */
async function withPlan(plan, fn) {
  try {
    await fn();
  } catch (err) {
    throw new Error(`Property 19 counterexample: ${describePlan(plan)}\n${err.message}`, { cause: err });
  }
}

// ---------------------------------------------------------------- driving the director

function setup({ retryVariant, verifyVariant }) {
  const clock = createClock();
  const fake = createFakeApi({ clock });
  const director = createStoryDirector({ api: fake.api, clock });
  const isSafeRetry = ({ page, fault }) => fault === FAULT_SEND && fake.kindOf(page) === 'replay';
  if (retryVariant.mode) fake.inject('checkIn', retryVariant.mode, { ...retryVariant.options, when: isSafeRetry });
  if (verifyVariant.mode) fake.inject('verify', verifyVariant.mode, verifyVariant.options);
  return { clock, fake, director };
}

const isSafeRetryCall = (fake) => (call) => call.method === 'checkIn' && call.arg?.fault === FAULT_SEND
  && fake.kindOf(call.arg.page) === 'replay';

/** Play a branch with runPath until SAFE_REPLAY_PENDING, before the Safe_Retry is sent. */
async function playToReplay({ clock, fake, director }, branch = '4A', handshake = ['ANIMATION_DONE']) {
  await runPath(director, TO_REPLAY[branch], { clock, handshake, stopAt: ['SAFE_REPLAY_PENDING', ...TERMINAL] });
  assert.equal(director.state, 'SAFE_REPLAY_PENDING');
  assert.ok(!fake.calls.some(isSafeRetryCall(fake)), 'the Safe_Retry is not sent yet');
}

/** Random host timing: ANIMATION_DONE, SKIP and LINE_DONE in any order, random clock advances. */
async function randomDrive({ clock, director }, rng, maxSteps = 400) {
  for (let step = 0; step < maxSteps && !TERMINAL.includes(director.state); step += 1) {
    const roll = rng.next();
    if (roll < 0.3) {
      director.dispatch({ type: 'ANIMATION_DONE' });
    } else if (roll < 0.45) {
      director.dispatch({ type: 'SKIP' });
    } else if (roll < 0.55) {
      const line = director.records.findLast((item) => item.type === 'line');
      if (line) director.dispatch({ type: 'LINE_DONE', id: line.id });
    } else if (roll < 0.85) {
      clock.advance(rng.int(0, 2500));
    } else {
      clock.advanceToNext();
    }
    await flush();
  }
}

// ---------------------------------------------------------------- the property

/** While only the Safe_Retry 200 is present: the Held_Bell, the verifier pending, no ending. */
function assertHeldBellOnly({ fake, director }) {
  assert.equal(director.state, 'REPAIR_VERIFICATION_PENDING');
  const records = director.records;
  const [page] = fake.pages().filter((p) => fake.kindOf(p) === 'replay');
  const [entry] = fake.entries(page);
  const held = records.filter((item) => item.type === 'presentation' && item.phase === 'start' && item.name === 'held-bell');
  assert.equal(held.length, 1);
  assert.deepEqual([held[0].state, held[0].detail.bell, held[0].detail.striker, held[0].detail.receipt],
    ['REPAIR_VERIFICATION_PENDING', 'held', 'raised', entry.receipt]);
  assert.equal(director.context.pending?.method, 'verify', 'the verifier request is still pending');
  assert.ok(!records.some((item) => item.type === 'request' && item.phase === 'settled' && item.method === 'verify'));
  assert.deepEqual(records.filter(isEnding).map(describeItem), []);
  assert.deepEqual(endingCues(records), []);
  assert.ok(!records.some((item) => item.type === 'story-event' && item.name === 'REPAIR_VERIFICATION_FAILED'));
}

/** Property 19 over one finished run. */
function checkProperty({ fake, director }, { retry, verify }) {
  const records = director.records;
  const of = (type) => records.filter((item) => item.type === type);
  const storyEvents = (name) => of('story-event').filter((item) => item.name === name);
  const states = of('state');
  const stateNames = states.map((item) => item.state);
  const final = states.at(-1);
  const requests = of('request');
  const held = of('presentation').filter((item) => item.phase === 'start' && item.name === 'held-bell');
  const gateNames = of('story-event').map((item) => item.name).filter((name) => GATE_EVENTS.includes(name));
  const ending = records.filter(isEnding);
  assert.deepEqual(of('internal-error'), []);

  // The replay page keeps its one Entry; its Receipt is the Original_Receipt.
  const replayPages = fake.pages().filter((page) => fake.kindOf(page) === 'replay');
  assert.equal(replayPages.length, 1);
  const [page] = replayPages;
  const entries = fake.entries(page);
  assert.equal(entries.length, 1);
  const original = entries[0].receipt;
  assert.equal(director.context.replay.receipt, original);

  // The Safe_Retry was sent once with the first attempt's slip and guest, and the fake
  // gave the planned outcome; the verifier was asked only after it.
  const first = fake.calls.find((call) => call.method === 'checkIn' && call.arg.page === page && call.arg.fault === FAULT_AFTER);
  const safeCalls = fake.calls.filter(isSafeRetryCall(fake));
  assert.equal(safeCalls.length, 1);
  assert.deepEqual(safeCalls[0].arg, { ...first.arg, fault: FAULT_SEND });
  assert.equal(observedRetry(safeCalls[0].result, original), retry, 'the Safe_Retry outcome');
  const safeSettled = requests.find((item) => item.phase === 'settled' && item.method === 'checkIn'
    && item.page === page && item.fault === FAULT_SEND);
  assert.ok(safeSettled, 'the Safe_Retry settled');
  const verifyCalls = fake.calls.filter((call) => call.method === 'verify');
  const verifySent = requests.find((item) => item.phase === 'sent' && item.method === 'verify');
  const verifySettled = requests.find((item) => item.phase === 'settled' && item.method === 'verify');

  const retryOk = retry === '200-original';
  if (retryOk) {
    // A 200 with the Original_Receipt: IDEMPOTENT_RETRY_CONFIRMED, the Held_Bell, then verify.
    const [idempotent] = storyEvents('IDEMPOTENT_RETRY_CONFIRMED');
    assert.deepEqual([idempotent.page, idempotent.receipt, idempotent.status], [page, original, 200]);
    assert.ok(stateNames.includes('REPAIR_VERIFICATION_PENDING'));
    assert.equal(held.length, 1);
    assert.deepEqual([held[0].state, held[0].detail.bell, held[0].detail.receipt],
      ['REPAIR_VERIFICATION_PENDING', 'held', original]);
    assert.deepEqual(verifyCalls.map((call) => call.arg), [page]);
    assert.equal(observedVerify(verifyCalls[0].result, original), verify, 'the verifier outcome');
    assert.ok(verifySent && verifySettled, 'the verifier request was sent and settled');
    assert.ok(safeSettled.seq < idempotent.seq && idempotent.seq < held[0].seq && held[0].seq < verifySent.seq
      && verifySent.seq < verifySettled.seq);
  } else {
    // No 200 with the Original_Receipt: ERROR_RECOVERY before the verifier is asked.
    assert.deepEqual(verifyCalls, [], 'no verify request without the Safe_Retry 200 with the Original_Receipt');
    assert.equal(verifySent, undefined);
    assert.ok(!stateNames.includes('REPAIR_VERIFICATION_PENDING'));
    assert.deepEqual(held, []);
  }

  if (retryOk && verify === 'passed-original') {
    // Both gate conditions hold: the Verified_Ending, and only after the verdict.
    assert.equal(final.state, 'CASE_COMPLETE');
    assert.ok(!stateNames.includes('ERROR_RECOVERY'));
    assert.deepEqual(stateNames.slice(stateNames.indexOf('SAFE_REPLAY_PENDING')),
      ['SAFE_REPLAY_PENDING', 'REPAIR_VERIFICATION_PENDING', ...ENDING_STATES]);
    assert.deepEqual(gateNames, ['IDEMPOTENT_RETRY_CONFIRMED', 'REPAIR_VERIFICATION_PASSED', 'CASE_COMPLETED']);
    const [passed] = storyEvents('REPAIR_VERIFICATION_PASSED');
    assert.deepEqual([passed.state, passed.page, passed.receipt, passed.safeRetryReceipt, passed.verifyReceipt],
      ['REPAIR_VERIFICATION_PENDING', page, original, original, original]);
    assert.ok(verifySettled.ok && verifySettled.seq < passed.seq);
    assert.deepEqual(ending.filter((item) => item.seq < passed.seq).map(describeItem), []);
    const exorcism = of('presentation').filter((item) => item.phase === 'start' && item.name === 'exorcism');
    assert.deepEqual(exorcism.map((item) => item.state), ['EXORCISM']);
    for (const id of ['D-11', 'D-12']) {
      assert.deepEqual(of('line').filter((item) => item.id === id).map((item) => item.state), ['EXORCISM'], id);
    }
    assert.ok(endingCues(records).includes('S-CLEAR'), 'the Clear_Bell starts with EXORCISM');
    const [completed] = storyEvents('CASE_COMPLETED');
    assert.deepEqual([completed.cause.event, completed.cause.seq], ['REPAIR_VERIFICATION_PASSED', passed.seq]);
    assert.equal(director.context.replay.verified, true);
    return;
  }

  // Every other combination: ERROR_RECOVERY and no part of the Verified_Ending.
  assert.equal(final.state, 'ERROR_RECOVERY');
  assert.equal(director.state, 'ERROR_RECOVERY');
  assert.deepEqual(ending.map(describeItem), [], 'no part of the Verified_Ending');
  assert.deepEqual(endingCues(records), [], 'no Clear_Bell or other ending cue');
  assert.equal(director.context.replay.verified, false);
  const { error, interactions } = final;
  if (!retryOk) {
    assert.deepEqual(gateNames, []);
    assert.deepEqual([error.from, error.method, error.fault], ['SAFE_REPLAY_PENDING', 'checkIn', FAULT_SEND]);
    assert.ok(safeSettled.seq < final.seq);
  } else if (verify === 'passed-other') {
    // A passed result with another Receipt: ERROR_RECOVERY, no REPAIR_VERIFICATION_FAILED (Req 20.9).
    assert.deepEqual(gateNames, ['IDEMPOTENT_RETRY_CONFIRMED']);
    assert.deepEqual([error.from, error.method, error.reason],
      ['REPAIR_VERIFICATION_PENDING', 'verify', 'verify-receipt-mismatch']);
  } else {
    // The 200 with a failed or unavailable verifier: REPAIR_VERIFICATION_FAILED, a rerun (Req 19.9, 20.8).
    assert.deepEqual(gateNames, ['IDEMPOTENT_RETRY_CONFIRMED', 'REPAIR_VERIFICATION_FAILED']);
    const [failed] = storyEvents('REPAIR_VERIFICATION_FAILED');
    assert.deepEqual([failed.state, failed.page, failed.receipt, failed.verify],
      ['REPAIR_VERIFICATION_PENDING', page, original, verify === 'failed' ? 'failed' : 'request-failed']);
    assert.ok(verifySettled.seq < failed.seq);
    assert.deepEqual([error.from, error.method, error.action], ['REPAIR_VERIFICATION_PENDING', 'verify', 'RERUN_REPLAY']);
    assert.deepEqual(interactions.map((item) => [item.event, item.label, item.enabled]),
      [['RECOVER', RECOVERY_ACTIONS.RERUN_REPLAY.label, true]]);
  }
}

// ---------------------------------------------------------------- the 16 combinations

for (const retry of RETRY_OUTCOMES) {
  for (const verify of VERIFY_OUTCOMES) {
    const plan = { retry, verify, branch: '4A', retryVariant: CANONICAL.retry[retry], verifyVariant: CANONICAL.verify[verify] };
    test(`Property 19 (Req 20.7–20.10, 8.6): Safe_Retry ${retry} × verifier ${verify} → ${expectation(plan)}`, async () => {
      await withPlan(plan, async () => {
        const run = setup(plan);
        const { clock, director } = run;
        await playToReplay(run);
        await runPath(director, [], { clock, stopAt: ['REPAIR_VERIFICATION_PENDING', ...TERMINAL] });
        if (retry === '200-original') {
          // Only the 200 is present: the Held_Bell holds (Req 20.8). Its animation ends before
          // the verdict: a waiting presentation, and still nothing of the ending.
          assertHeldBellOnly(run);
          assert.deepEqual(director.dispatch({ type: 'ANIMATION_DONE' }), { accepted: true });
          await flush();
          const last = director.records.findLast((item) => item.type === 'presentation');
          assert.deepEqual([last.phase, last.name], ['waiting', 'held-bell']);
          clock.advance(VERIFY_DELAY_MS - 1);
          await flush();
          assertHeldBellOnly(run);
        }
        await runPath(director, [], { clock, stopAt: TERMINAL });
        checkProperty(run, plan);
      });
    });
  }
}

// ---------------------------------------------------------------- seeded runs with random timing

const envInt = (name, fallback) => {
  const value = Number.parseInt(process.env[name] ?? '', 10);
  return Number.isInteger(value) && value >= 0 ? value : fallback;
};
const BASE_SEED = envInt('P19_SEED', 1919);
const RUNS = envInt('P19_RUNS', 100);

/** A plan from its seed alone: the combination is seed % 16, the rest comes from the PRNG. */
function randomPlan(seed) {
  const rng = createRng(seed);
  const combination = seed % 16;
  const retry = RETRY_OUTCOMES[Math.floor(combination / 4)];
  const verify = VERIFY_OUTCOMES[combination % 4];
  return {
    seed, rng, retry, verify,
    branch: rng.pick(['4A', '4B']),
    handshake: rng.pick([['ANIMATION_DONE'], ['SKIP'], ['SKIP', 'ANIMATION_DONE']]),
    retryVariant: rng.pick(RETRY_VARIANTS[retry])(rng),
    verifyVariant: rng.pick(VERIFY_VARIANTS[verify])(rng),
  };
}

test(`Property 19 (Req 20.7–20.10, 8.6): ${RUNS} seeded runs with random timing keep the dual gate`, async () => {
  const combinations = new Set();
  const order = { heldBellEndedFirst: 0, verdictFirst: 0 }; // over the runs that pass the gate
  for (let i = 0; i < RUNS; i += 1) {
    const plan = randomPlan((BASE_SEED + i) >>> 0);
    await withPlan(plan, async () => {
      const run = setup(plan);
      await playToReplay(run, plan.branch, plan.handshake);
      await randomDrive(run, plan.rng);
      await runPath(run.director, [], { clock: run.clock, stopAt: TERMINAL });
      checkProperty(run, plan);
      if (plan.retry === '200-original' && plan.verify === 'passed-original') {
        const waited = run.director.records.some((item) => item.type === 'presentation'
          && item.phase === 'waiting' && item.name === 'held-bell');
        order[waited ? 'heldBellEndedFirst' : 'verdictFirst'] += 1;
      }
    });
    combinations.add(`${plan.retry} × ${plan.verify}`);
  }
  if (RUNS >= 100) {
    // The generator reached every combination, and the verdict arrived both before and
    // after the Held_Bell animation ended.
    assert.equal(combinations.size, 16);
    assert.ok(order.heldBellEndedFirst > 0 && order.verdictFirst > 0, JSON.stringify(order));
  }
});
