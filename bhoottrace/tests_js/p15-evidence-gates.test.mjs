// Feature: guest-who-never-left, Property 15: Supernatural effects are gated by evidence
// Validates: Requirements 10.1, 10.2, 43.4
//
// Task 5.8. For seeded random backend-outcome sequences (branch 4A or 4B, wrong-repair
// detours, Desk_Server failures injected at random points, recoveries and replays) the
// Story_Director emits DUPLICATE_RECORD_CONFIRMED, APPARITION_MANIFESTED,
// IDEMPOTENT_RETRY_CONFIRMED, REPAIR_VERIFICATION_PASSED and CASE_COMPLETED only with their
// Table 3 evidence, reaches CASE_COMPLETE only through REPAIR_VERIFIED, emits no Table 3
// Story_Event in ERROR_RECOVERY, and answers every failed request with ERROR_RECOVERY and none
// of the Requirement 10.2 events.
//
// The evidence is checked against what the fake Desk_Server really replied (fake.calls,
// matched one to one with the director's "request sent" records) and what it really stores
// (fake.entries, fake.events), never against the director's own evidence predicates.
//
// Reproduce one run:  P15_SEED=<seed> node --test bhoottrace/tests_js/p15-evidence-gates.test.mjs
// More runs:          P15_RUNS=1000 node --test bhoottrace/tests_js/p15-evidence-gates.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  FAULT_AFTER, FAULT_SEND, createClock, createFakeApi, createRng, runPath, verifyReplay,
} from './support.mjs';
import { createStoryDirector } from '../static/story-director.js';

const RUNS = Number(process.env.P15_RUNS ?? 200);
const ONLY_SEED = process.env.P15_SEED === undefined ? null : Number(process.env.P15_SEED);
const SEEDS = ONLY_SEED !== null ? [ONLY_SEED] : Array.from({ length: RUNS }, (_, i) => i + 1);

const GATED = ['DUPLICATE_RECORD_CONFIRMED', 'APPARITION_MANIFESTED', 'IDEMPOTENT_RETRY_CONFIRMED',
  'REPAIR_VERIFICATION_PASSED', 'CASE_COMPLETED'];
// Requirement 10.2: none of these is emitted for a failure.
const NOT_ON_FAILURE = ['ACKNOWLEDGEMENT_LOST', ...GATED];

// Backend outcomes (support.mjs MODES) and where each may be injected.
const GENERAL_MODES = ['no-reply', 'proxy-502', 'timeout', 'http', 'http-409', 'bad-json', 'bad-shape',
  'unknown-scenario'];
const MODES_FOR = {
  createScenario: GENERAL_MODES,
  issueSlip: GENERAL_MODES,
  checkIn: [...GENERAL_MODES, 'missing-withheld', 'receipt-mismatch'],
  carbon: GENERAL_MODES,
  trace: GENERAL_MODES,
  verify: [...GENERAL_MODES, 'verify-failed', 'receipt-mismatch'],
};
// Weighted toward the requests that carry Table 3 evidence.
const TARGETS = ['checkIn', 'checkIn', 'checkIn', 'trace', 'trace', 'carbon', 'carbon', 'verify', 'verify',
  'issueSlip', 'createScenario'];
const KINDS = ['incident', 'reconstruction', 'replay'];
const BRANCHES = ['4A', '4B'];
const GUESTS = ['Asha', 'Kiro', 'Mira Das', '  Ravi  ', '', 'भूत'];
const HANDSHAKES = [['ANIMATION_DONE'], ['SKIP'], ['SKIP', 'ANIMATION_DONE']];
const ENDS = ['ERROR_RECOVERY', 'CASE_COMPLETE'];
const MAX_ROUNDS = 80;

// The requests whose replies are Table 3 evidence, as (method, when) injection points, with
// the outcomes that remove that evidence weighted up.
const RETRY_MODES = ['receipt-mismatch', 'receipt-mismatch', 'proxy-502', 'proxy-502', 'missing-withheld',
  ...GENERAL_MODES];
const EVIDENCE_POINTS = [
  {
    name: 'the Unsafe_Retry',
    method: 'checkIn',
    modes: RETRY_MODES,
    when: (fake) => (request) => request.fault === FAULT_SEND && fake.kindOf(request.page) !== 'replay',
  },
  {
    name: 'the Safe_Retry',
    method: 'checkIn',
    modes: RETRY_MODES,
    when: (fake) => (request) => request.fault === FAULT_SEND && fake.kindOf(request.page) === 'replay',
  },
  {
    name: 'the duplicate carbon reads',
    method: 'carbon',
    modes: GENERAL_MODES,
    when: (fake) => (page) => fake.entries(page).length >= 2,
  },
  {
    name: 'the Replay_Verifier',
    method: 'verify',
    modes: ['verify-failed', 'verify-failed', 'receipt-mismatch', 'receipt-mismatch', ...GENERAL_MODES],
    when: () => null,
  },
];

// ---------------------------------------------------------------- generators

/** Inject one random failure into the fake at a random point; returns its description. */
function randomInjection(rng, fake) {
  if (rng.next() < 0.5) {
    const point = rng.pick(EVIDENCE_POINTS);
    const mode = rng.pick(point.modes);
    const options = { times: rng.pick([1, 1, 2]), when: point.when(fake) };
    if (mode === 'http') options.status = rng.pick([400, 404, 500, 503]);
    fake.inject(point.method, mode, options);
    return `${point.method} ${mode}${options.status ? ` ${options.status}` : ''} on ${point.name} x${options.times}`;
  }
  const method = rng.pick(TARGETS);
  const mode = rng.pick(MODES_FOR[method]);
  const options = { times: rng.pick([1, 1, 2]) };
  if (mode === 'http') options.status = rng.pick([400, 404, 500, 503]);
  let where = 'the next call';
  switch (rng.int(0, 3)) {
    case 0: {
      const at = rng.int(0, 18);
      options.when = () => fake.calls.length - 1 >= at; // the current call is already in fake.calls
      where = `calls from #${at}`;
      break;
    }
    case 1: {
      const kind = rng.pick(KINDS);
      if (method === 'checkIn') {
        const fault = rng.pick([FAULT_AFTER, FAULT_SEND]);
        options.when = (request) => request.fault === fault && fake.kindOf(request.page) === kind;
        where = `${fault} check-ins on ${kind} pages`;
      } else if (method === 'createScenario') {
        options.when = (asked) => asked === kind;
        where = `${kind} pages`;
      } else {
        options.when = (page) => fake.kindOf(page) === kind;
        where = `${kind} pages`;
      }
      break;
    }
    case 2: {
      const skip = rng.int(1, 3);
      let seen = 0;
      options.when = () => {
        seen += 1;
        return seen > skip;
      };
      where = `after ${skip} matching calls`;
      break;
    }
    default:
      break;
  }
  fake.inject(method, mode, options);
  return `${method} ${mode}${options.status ? ` ${options.status}` : ''} on ${where} x${options.times}`;
}

function randomPlan(rng, fake) {
  const injections = Array.from({ length: rng.pick([0, 1, 1, 2, 3]) }, () => randomInjection(rng, fake));
  return {
    branches: [rng.pick(BRANCHES)],
    wrongRepairs: [rng.int(0, 2)],
    handshake: rng.pick(HANDSHAKES),
    guest: rng.pick(GUESTS),
    recoveries: rng.int(0, 3),
    replays: rng.pick([0, 0, 1]),
    injections,
  };
}

const describePlan = (plan) => [
  `branch ${plan.branches.join(' then ')}`,
  `wrong repairs ${plan.wrongRepairs.join(' then ')}`,
  `handshake ${plan.handshake.join('+')}`,
  `guest ${JSON.stringify(plan.guest)}`,
  `recoveries ${plan.recoveries}`,
  `replays ${plan.replays}`,
  `injections [${plan.injections.join('; ') || 'none'}]`,
].join(', ');

// ---------------------------------------------------------------- driver

/** The player's choice in a Story_State that waits for one, else null. */
function choiceFor(state, plan, progress) {
  switch (state) {
    case 'READY': return 'ENTER';
    case 'CHECK_IN_READY': return { type: 'SELECT_SLIP', guest: plan.guest };
    case 'RETRY_DECISION': return progress.branch === '4A' ? 'CHOOSE_NEW_SLIP' : 'CHOOSE_CARBON';
    case 'RECONSTRUCTION_READY': return 'CHOOSE_RECONSTRUCT';
    case 'BHOOT_VISION_READY': return 'ACTIVATE_LENS';
    case 'REPAIR_DECISION': return progress.wrongLeft > 0 ? 'CHOOSE_CREATE_SLIP' : 'CHOOSE_REUSE_SLIP';
    default: return null;
  }
}

/** Play the plan: one choice per round, recovering from ERROR_RECOVERY and replaying as planned. */
async function drive(director, clock, rng, plan) {
  const progress = {
    branch: plan.branches[0], wrongLeft: plan.wrongRepairs[0],
    recoveries: plan.recoveries, replays: plan.replays,
  };
  const options = (stopAt) => ({ clock, handshake: plan.handshake, stopAt });
  await runPath(director, [{ type: 'HEALTH_OK' }, { type: 'ASSETS_READY' }], options(ENDS));
  for (let round = 0; round < MAX_ROUNDS; round += 1) {
    const state = director.state;
    let choice;
    if (state === 'ERROR_RECOVERY') {
      if (progress.recoveries === 0) return;
      progress.recoveries -= 1;
      choice = 'RECOVER';
    } else if (state === 'CASE_COMPLETE') {
      if (progress.replays === 0) return;
      progress.replays -= 1;
      progress.branch = rng.pick(BRANCHES);
      progress.wrongLeft = rng.int(0, 2);
      plan.branches.push(progress.branch);
      plan.wrongRepairs.push(progress.wrongLeft);
      choice = 'REPLAY';
    } else {
      choice = choiceFor(state, plan, progress);
    }
    const before = director.records.length;
    const result = await runPath(director, choice ? [choice] : [], options(ENDS.filter((end) => end !== state)));
    if (choice === 'CHOOSE_CREATE_SLIP' && result.unused.length === 0) progress.wrongLeft -= 1;
    if (director.records.length === before) return; // the director waits for something no player gives
  }
}

// ---------------------------------------------------------------- the property

const pageOf = (call) => {
  if (call.method === 'createScenario' || call.method === 'health') return null;
  return typeof call.arg === 'string' ? call.arg : call.arg?.page ?? null;
};
const is200 = (result) => result?.ok === true && result.status === 200;
const holdsEntry = (rows, slip, receipt, guest) => rows.some((row) => row.slip === slip
  && row.receipt === receipt && row.guest === guest);

/** Check Property 15 on one finished run; `check(condition, message)` fails with the seed. */
function checkRun(director, fake, check) {
  const records = director.records;
  const stateRecords = records.filter((item) => item.type === 'state');
  const storyEvents = records.filter((item) => item.type === 'story-event');
  const named = (name) => storyEvents.filter((item) => item.name === name);
  const statesBetween = (from, to) => stateRecords.filter((item) => item.seq > from && item.seq < to);

  // Match every request the director sent with the call the fake received.
  const sent = records.filter((item) => item.type === 'request' && item.phase === 'sent');
  check(sent.length === fake.calls.length,
    `the director sent ${sent.length} requests but the fake received ${fake.calls.length}`);
  const calls = fake.calls.map((call, i) => {
    check(sent[i].method === call.method && sent[i].page === pageOf(call),
      `request #${i} is ${sent[i].method} ${sent[i].page} in the records but ${call.method} ${pageOf(call)} at the fake`);
    return { ...call, seq: sent[i].seq, page: pageOf(call) };
  });
  const callsBefore = (seq, method, page) => calls.filter((call) => call.seq < seq
    && call.method === method && call.page === page);

  // No Table 3 Story_Event while the state is ERROR_RECOVERY (Requirement 43.8).
  let current = null;
  for (const item of records) {
    if (item.type === 'state') current = item.state;
    if (item.type === 'story-event') {
      check(current !== 'ERROR_RECOVERY' && item.state === current,
        `${item.name} (seq ${item.seq}) was emitted while the state was ${current}`);
    }
  }

  // DUPLICATE_RECORD_CONFIRMED: the Unsafe_Retry got HTTP 200 with a Receipt other than the
  // first Entry's, and a Carbon_Reader read shows two Entries with different Slip_Ids and the
  // same guest on the Page_Id (Table 3).
  for (const dup of named('DUPLICATE_RECORD_CONFIRMED')) {
    const at = `DUPLICATE_RECORD_CONFIRMED (seq ${dup.seq}, page ${dup.page})`;
    check(['incident', 'reconstruction'].includes(fake.kindOf(dup.page)), `${at}: not an incident or reconstruction page`);
    const [firstSlip, secondSlip] = dup.slips ?? [];
    const [firstReceipt, secondReceipt] = dup.receipts ?? [];
    check(Boolean(firstSlip) && Boolean(secondSlip) && firstSlip !== secondSlip,
      `${at}: needs two different Slip_Ids, has ${JSON.stringify(dup.slips)}`);
    const checkIns = callsBefore(dup.seq, 'checkIn', dup.page);
    const first = checkIns[0];
    check(first?.arg.slip === firstSlip && first.arg.fault === FAULT_AFTER,
      `${at}: ${firstSlip} is not the Slip_Id of the session's first (after-writing) Check_In`);
    const retry = checkIns.findLast((call) => call.arg.slip === secondSlip);
    check(retry !== undefined && retry !== first && retry.arg.fault === FAULT_SEND && retry.arg.guest === first.arg.guest,
      `${at}: no Unsafe_Retry with ${secondSlip}, send-receipt and the first Check_In's guest`);
    const reply = retry.result;
    check(is200(reply) && reply.body.page === dup.page && reply.body.slip === secondSlip
      && reply.body.receipt === secondReceipt && dup.receipt === secondReceipt,
    `${at}: the Unsafe_Retry did not get HTTP 200 with Receipt ${secondReceipt}: ${JSON.stringify(reply)}`);
    const stored = fake.entries(dup.page);
    const storedFirst = stored.find((row) => row.slip === firstSlip);
    const storedSecond = stored.find((row) => row.slip === secondSlip);
    check(stored.length >= 2 && storedFirst !== undefined && storedSecond !== undefined,
      `${at}: the page does not hold Entries for ${firstSlip} and ${secondSlip}: ${JSON.stringify(stored)}`);
    check(storedFirst.receipt === firstReceipt && storedSecond.receipt === secondReceipt
      && reply.body.receipt !== storedFirst.receipt,
    `${at}: Receipts ${JSON.stringify(dup.receipts)} and the 200's ${reply.body.receipt} do not match the stored Entries ${JSON.stringify(stored)}`);
    check(storedFirst.guest === dup.guest && storedSecond.guest === dup.guest,
      `${at}: the stored Entries do not both belong to ${JSON.stringify(dup.guest)}: ${JSON.stringify(stored)}`);
    const carbon = callsBefore(dup.seq, 'carbon', dup.page).filter((call) => call.seq > retry.seq).at(-1);
    const rows = is200(carbon?.result) && Array.isArray(carbon.result.body)
      ? carbon.result.body.filter((row) => row.page === dup.page) : null;
    check(rows !== null && holdsEntry(rows, firstSlip, firstReceipt, dup.guest)
      && holdsEntry(rows, secondSlip, secondReceipt, dup.guest),
    `${at}: no successful Carbon_Reader read after the Unsafe_Retry shows both Entries: ${JSON.stringify(carbon?.result)}`);
  }

  // APPARITION_MANIFESTED: DUPLICATE_RECORD_CONFIRMED was emitted in the same Scenario_Session.
  for (const apparition of named('APPARITION_MANIFESTED')) {
    const at = `APPARITION_MANIFESTED (seq ${apparition.seq}, page ${apparition.page})`;
    const cause = named('DUPLICATE_RECORD_CONFIRMED')
      .filter((dup) => dup.seq < apparition.seq && dup.page === apparition.page).at(-1);
    check(cause !== undefined, `${at}: no earlier DUPLICATE_RECORD_CONFIRMED on this page`);
    check(statesBetween(cause.seq, apparition.seq).every((item) => item.state !== 'READY'),
      `${at}: a new night started after DUPLICATE_RECORD_CONFIRMED (seq ${cause.seq})`);
  }

  // IDEMPOTENT_RETRY_CONFIRMED: the Safe_Retry got HTTP 200 with the Receipt of the
  // Replay_Session's existing Entry.
  for (const idem of named('IDEMPOTENT_RETRY_CONFIRMED')) {
    const at = `IDEMPOTENT_RETRY_CONFIRMED (seq ${idem.seq}, page ${idem.page})`;
    check(fake.kindOf(idem.page) === 'replay', `${at}: not a replay page`);
    const checkIns = callsBefore(idem.seq, 'checkIn', idem.page);
    const [first] = checkIns;
    const retry = checkIns.at(-1);
    check(first?.arg.fault === FAULT_AFTER && first.arg.slip === idem.slip,
      `${at}: the replay's first Check_In is not after-writing with ${idem.slip}`);
    check(retry !== first && retry.arg.fault === FAULT_SEND && retry.arg.slip === idem.slip
      && retry.arg.guest === first.arg.guest,
    `${at}: the last Check_In is not a Safe_Retry with the same Slip_Id and guest: ${JSON.stringify(retry.arg)}`);
    check(is200(retry.result) && retry.result.body.page === idem.page && retry.result.body.slip === idem.slip
      && retry.result.body.receipt === idem.receipt,
    `${at}: the Safe_Retry did not get HTTP 200 with Receipt ${idem.receipt}: ${JSON.stringify(retry.result)}`);
    const stored = fake.entries(idem.page).filter((row) => row.slip === idem.slip);
    check(stored.length === 1 && stored[0].receipt === idem.receipt,
      `${at}: Receipt ${idem.receipt} is not the stored Entry's: ${JSON.stringify(stored)}`);
    const events = fake.events(idem.page);
    const created = events.find((event) => event.kind === 'entry-created' && event.slip === idem.slip);
    const reused = events.find((event) => event.kind === 'entry-reused' && event.slip === idem.slip);
    check(created?.receipt === idem.receipt && reused?.receipt === idem.receipt && created.id < reused.id,
      `${at}: the Ledger does not show the Entry created by the first Check_In and reused by the Safe_Retry`);
  }

  // REPAIR_VERIFICATION_PASSED: the Replay_Verifier returned passed with a Receipt equal to the
  // Safe_Retry's HTTP 200 Receipt.
  for (const pass of named('REPAIR_VERIFICATION_PASSED')) {
    const at = `REPAIR_VERIFICATION_PASSED (seq ${pass.seq}, page ${pass.page})`;
    check(fake.kindOf(pass.page) === 'replay', `${at}: not a replay page`);
    const idem = named('IDEMPOTENT_RETRY_CONFIRMED').filter((item) => item.seq < pass.seq && item.page === pass.page).at(-1);
    check(idem !== undefined && idem.receipt === pass.receipt,
      `${at}: no earlier IDEMPOTENT_RETRY_CONFIRMED with Receipt ${pass.receipt} on this page`);
    const verify = callsBefore(pass.seq, 'verify', pass.page).at(-1);
    check(verify !== undefined && verify.seq > idem.seq, `${at}: no Replay_Verifier request after the Safe_Retry`);
    check(is200(verify.result) && verify.result.body.passed === true && verify.result.body.receipt === pass.receipt,
      `${at}: the Replay_Verifier did not return passed with Receipt ${pass.receipt}: ${JSON.stringify(verify.result)}`);
    const recomputed = verifyReplay(fake.kindOf(pass.page), fake.entries(pass.page), fake.events(pass.page));
    check(recomputed.passed && recomputed.receipt === pass.receipt,
      `${at}: the stored Ledger does not verify (failing ${recomputed.failing.join(', ')}, receipt ${recomputed.receipt})`);
  }

  // CASE_COMPLETED: REPAIR_VERIFICATION_PASSED was emitted, then only REPAIR_VERIFIED and EXORCISM.
  for (const done of named('CASE_COMPLETED')) {
    const at = `CASE_COMPLETED (seq ${done.seq}, page ${done.page})`;
    const pass = named('REPAIR_VERIFICATION_PASSED').filter((item) => item.seq < done.seq).at(-1);
    check(pass !== undefined && pass.page === done.page && pass.receipt === done.receipt,
      `${at}: no earlier REPAIR_VERIFICATION_PASSED for this page and Receipt`);
    const between = statesBetween(pass.seq, done.seq).map((item) => item.state);
    check(between.join() === 'REPAIR_VERIFIED,EXORCISM',
      `${at}: states since REPAIR_VERIFICATION_PASSED are ${between.join(' -> ')}`);
  }

  // CASE_COMPLETE only through REPAIR_VERIFIED, and REPAIR_VERIFIED only on REPAIR_VERIFICATION_PASSED
  // (Requirement 43.4).
  stateRecords.forEach((item, i) => {
    if (item.state === 'REPAIR_VERIFIED') {
      const previous = stateRecords[i - 1];
      const emitted = storyEvents.filter((event) => event.seq > previous.seq && event.seq < item.seq);
      check(previous.state === 'REPAIR_VERIFICATION_PENDING' && emitted.at(-1)?.name === 'REPAIR_VERIFICATION_PASSED',
        `REPAIR_VERIFIED (seq ${item.seq}) was entered from ${previous.state} after ${emitted.map((e) => e.name).join(', ') || 'no Story_Event'}`);
    }
    if (item.state === 'CASE_COMPLETE') {
      const chain = stateRecords.slice(Math.max(0, i - 2), i).map((record) => record.state);
      check(chain.join() === 'REPAIR_VERIFIED,EXORCISM',
        `CASE_COMPLETE (seq ${item.seq}) was reached through ${chain.join(' -> ')}`);
      const emitted = storyEvents.filter((event) => event.seq > stateRecords[i - 1].seq && event.seq < item.seq);
      check(emitted.some((event) => event.name === 'CASE_COMPLETED'),
        `CASE_COMPLETE (seq ${item.seq}) was entered without CASE_COMPLETED`);
    }
  });

  // Requirement 10.2: a failed request leads to ERROR_RECOVERY with none of the gated events.
  // The after-writing Check_In's missing reply is the controlled fault; the trace decides it
  // (Property 14), so it is not a failure here.
  for (const request of records.filter((item) => item.type === 'request' && item.phase === 'settled')) {
    if (request.ok && request.status === 200) continue;
    if (request.method === 'checkIn' && request.fault === FAULT_AFTER && request.reason === 'no-reply') continue;
    const at = `${request.method} ${request.reason} (seq ${request.seq})`;
    const next = stateRecords.find((item) => item.seq > request.seq);
    check(next?.state === 'ERROR_RECOVERY', `${at}: the next state is ${next?.state ?? 'none'}, not ERROR_RECOVERY`);
    const leaked = storyEvents.filter((event) => event.seq > request.seq && event.seq < next.seq
      && NOT_ON_FAILURE.includes(event.name));
    check(leaked.length === 0, `${at}: emitted ${leaked.map((event) => event.name).join(', ')} for the failure`);
  }
}

test(`Property 15: Supernatural effects are gated by evidence (${SEEDS.length} seeded runs)`, async (t) => {
  const coverage = { runs: 0, errorRecovery: 0, recovered: 0, caseComplete: 0, injected: 0 };
  for (const name of GATED) coverage[name] = 0;
  // Runs in which an injected outcome replaced the reply of each evidence-bearing request.
  const DEFEATED = {
    unsafeRetryDefeated: (call, fake) => call.method === 'checkIn' && call.arg.fault === FAULT_SEND
      && fake.kindOf(call.arg.page) !== 'replay',
    safeRetryDefeated: (call, fake) => call.method === 'checkIn' && call.arg.fault === FAULT_SEND
      && fake.kindOf(call.arg.page) === 'replay',
    carbonDefeated: (call) => call.method === 'carbon',
    verifyDefeated: (call) => call.method === 'verify',
  };
  for (const name of Object.keys(DEFEATED)) coverage[name] = 0;

  for (const seed of SEEDS) {
    const rng = createRng(seed);
    const clock = createClock();
    const fake = createFakeApi({ clock });
    const plan = randomPlan(rng, fake);
    const director = createStoryDirector({ api: fake.api, clock });
    const fail = (message) => {
      const states = director.records.filter((item) => item.type === 'state').map((item) => item.state);
      return `seed ${seed}: ${message}\n  plan: ${describePlan(plan)}\n  states: ${states.join(' -> ')}`
        + `\n  reproduce: P15_SEED=${seed} node --test bhoottrace/tests_js/p15-evidence-gates.test.mjs`;
    };
    const check = (condition, message) => {
      if (!condition) assert.fail(fail(message));
    };

    try {
      await drive(director, clock, rng, plan);
      checkRun(director, fake, check);
    } catch (err) {
      if (err instanceof assert.AssertionError) throw err;
      throw new Error(fail(`the run threw ${err?.stack ?? err}`), { cause: err });
    }

    const records = director.records;
    const names = new Set(records.filter((item) => item.type === 'story-event').map((item) => item.name));
    const states = records.filter((item) => item.type === 'state').map((item) => item.state);
    coverage.runs += 1;
    if (plan.injections.length > 0) coverage.injected += 1;
    if (states.includes('ERROR_RECOVERY')) coverage.errorRecovery += 1;
    if (states.includes('ERROR_RECOVERY') && states.at(-1) !== 'ERROR_RECOVERY') coverage.recovered += 1;
    if (states.includes('CASE_COMPLETE')) coverage.caseComplete += 1;
    for (const name of GATED) if (names.has(name)) coverage[name] += 1;
    for (const [name, matches] of Object.entries(DEFEATED)) {
      if (fake.calls.some((call) => call.mode !== null && matches(call, fake))) coverage[name] += 1;
    }
  }

  t.diagnostic(`coverage ${JSON.stringify(coverage)}`);
  if (ONLY_SEED === null && SEEDS.length >= 100) {
    // The generator must reach both sides of every gate: each gated event emitted in some
    // runs, and in others the reply carrying its evidence replaced by an injected outcome.
    for (const name of [...GATED, 'errorRecovery', 'recovered', 'caseComplete']) {
      assert.ok(coverage[name] >= SEEDS.length / 10,
        `the generator reached ${name} in only ${coverage[name]} of ${SEEDS.length} runs`);
    }
    for (const name of Object.keys(DEFEATED)) {
      assert.ok(coverage[name] >= SEEDS.length / 20,
        `the generator reached ${name} in only ${coverage[name]} of ${SEEDS.length} runs`);
    }
  }
});
