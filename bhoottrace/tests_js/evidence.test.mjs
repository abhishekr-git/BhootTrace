// Example tests for the evidence predicates (task 5.2). Real-shaped trace, carbon,
// check-in and verify bodies come from the in-memory Desk_Server in support.mjs.
// The full Story_Director example and property tests follow in tasks 5.7–5.10.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { FAULT_AFTER, FAULT_SEND, createFakeApi } from './support.mjs';
import { T14_LABELS } from '../static/story-data.js';
import {
  duplicateEvidence, firstEntryInCarbon, idempotentRetryEvidence, lostAckEvidence,
  t14Labels, verifiedEndingGate,
} from '../static/evidence.js';

const GUEST = 'Asha';

async function openPage(api, kind) {
  const { body: { page } } = await api.createScenario(kind);
  const { body: { slip } } = await api.issueSlip(page);
  return { page, slip };
}

// An incident page after branch 4A: the first check-in's reply withheld (unless
// withheld is false), then an Unsafe_Retry on a second Slip_Id with the same guest.
async function incident4A(fake, { withheld = true } = {}) {
  const { api } = fake;
  const { page, slip } = await openPage(api, 'incident');
  if (!withheld) fake.inject('checkIn', 'missing-withheld');
  await api.checkIn({ page, slip, guest: GUEST, fault: FAULT_AFTER });
  const lost = lostAckEvidence(await api.trace(page), slip, { page });
  const { body: { slip: secondSlip } } = await api.issueSlip(page);
  const retry = await api.checkIn({ page, slip: secondSlip, guest: GUEST, fault: FAULT_SEND });
  return { page, slip, secondSlip, lost, retry };
}

test('evidence.js imports only story-data.js and uses no DOM, WebGL or Audio API', async () => {
  const source = await readFile(new URL('../static/evidence.js', import.meta.url), 'utf8');
  const imports = [...source.matchAll(/^\s*import\s[^;]*?from\s+["'](.+?)["']/gm)].map((m) => m[1]);
  assert.deepEqual(imports, ['./story-data.js']);
  const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  assert.doesNotMatch(code, /\b(window|document|navigator|THREE|AudioContext|WebGL\w*)\b/);
});

test('lostAckEvidence: after-writing check-in, its outcome and reply-withheld (Req 6.5)', async () => {
  const fake = createFakeApi();
  const { api } = fake;
  const { page, slip } = await openPage(api, 'incident');
  assert.deepEqual(await api.checkIn({ page, slip, guest: GUEST, fault: FAULT_AFTER }),
    { ok: false, reason: 'no-reply' });
  const trace = await api.trace(page);
  const [received, outcome, withheld] = fake.events(page);
  const lost = lostAckEvidence(trace, slip, { page });
  assert.deepEqual(lost, {
    ok: true, page, slip, guest: GUEST, receipt: fake.entries(page)[0].receipt, outcome: 'entry-created',
    eventIds: { received: received.id, outcome: outcome.id, withheld: withheld.id }, missing: [],
  });
  assert.deepEqual(lostAckEvidence(trace.body, slip), lost, 'a bare trace body gives the same answer');
});

test('lostAckEvidence is absent without reply-withheld, on a failed read or a dropped send-receipt (Req 6.7, 6.8)', async () => {
  const fake = createFakeApi();
  const { api } = fake;
  const { page, slip } = await openPage(api, 'incident');
  fake.inject('checkIn', 'missing-withheld');
  await api.checkIn({ page, slip, guest: GUEST, fault: FAULT_AFTER });
  const lost = lostAckEvidence(await api.trace(page), slip, { page });
  assert.equal(lost.ok, false);
  assert.deepEqual(lost.missing, ['reply-withheld']);
  assert.equal(lost.eventIds.withheld, null);
  assert.ok(Number.isInteger(lost.eventIds.received) && Number.isInteger(lost.eventIds.outcome));

  fake.inject('trace', 'no-reply');
  assert.deepEqual(lostAckEvidence(await api.trace(page), slip).missing, ['trace-read']);

  // The server sent a reply-sent 200 that a proxy dropped: not a controlled Lost_Acknowledgement.
  const other = await openPage(api, 'incident');
  fake.inject('checkIn', 'proxy-502');
  await api.checkIn({ ...other, guest: GUEST, fault: FAULT_SEND });
  assert.deepEqual(lostAckEvidence(await api.trace(other.page), other.slip).missing,
    ['check-in-received', 'entry-outcome', 'reply-withheld']);
});

test('evidence is compared only within one Page_Id (Req 63.10)', async () => {
  const fake = createFakeApi();
  const { api } = fake;
  const a = await incident4A(fake);
  const b = await openPage(api, 'incident'); // also Slip_Id S-1, no check-in yet
  assert.equal(b.slip, a.slip);
  assert.equal(lostAckEvidence(await api.trace(b.page), a.slip).ok, false);
  assert.equal(lostAckEvidence(await api.trace(a.page), a.slip, { page: b.page }).ok, false);
  assert.deepEqual(duplicateEvidence(a.retry, a.lost.receipt, await api.carbon(b.page)).missing,
    ['first-entry', 'second-entry']);
  assert.deepEqual(idempotentRetryEvidence(a.retry, a.retry.body.receipt, { page: b.page }).missing,
    ['retry-200']);
});

test('firstEntryInCarbon finds the first Slip_Id and guest, or reports it missing (Req 16.3)', async () => {
  const fake = createFakeApi();
  const { api } = fake;
  const { page, slip } = await openPage(api, 'incident');
  await api.checkIn({ page, slip, guest: GUEST, fault: FAULT_AFTER });
  const carbon = await api.carbon(page);
  const found = firstEntryInCarbon(carbon, slip, GUEST, { page });
  assert.equal(found.ok, true);
  assert.deepEqual(found.entry, fake.entries(page)[0]);
  assert.equal(found.receipt, found.entry.receipt);
  assert.deepEqual(firstEntryInCarbon(carbon, slip, 'Ravi', { page }).missing, ['first-entry']);
  fake.inject('carbon', 'http', { status: 500 });
  assert.deepEqual(firstEntryInCarbon(await api.carbon(page), slip, GUEST).missing, ['carbon-read']);
});

test('duplicateEvidence: 200 with a new Receipt and two Entries, different Slip_Ids, same guest (Req 15.3)', async () => {
  const fake = createFakeApi();
  const { api } = fake;
  const run = await incident4A(fake);
  assert.equal(run.retry.status, 200);
  const dup = duplicateEvidence(run.retry, run.lost.receipt, await api.carbon(run.page), { page: run.page });
  assert.equal(dup.ok, true);
  assert.deepEqual(dup.missing, []);
  assert.deepEqual(dup.slips, [run.slip, run.secondSlip]);
  assert.equal(dup.guest, GUEST);
  assert.equal(dup.count, 2);
  assert.equal(dup.receipt, run.retry.body.receipt);
  assert.notEqual(dup.receipt, dup.firstReceipt);
  assert.deepEqual(dup.entries, fake.entries(run.page));
});

test('duplicateEvidence is absent for a same-slip retry, another guest or a 409', async () => {
  const fake = createFakeApi();
  const { api } = fake;
  const { page, slip } = await openPage(api, 'incident');
  await api.checkIn({ page, slip, guest: GUEST, fault: FAULT_AFTER });
  const first = lostAckEvidence(await api.trace(page), slip, { page });

  const same = await api.checkIn({ page, slip, guest: GUEST, fault: FAULT_SEND });
  assert.deepEqual(duplicateEvidence(same, first.receipt, await api.carbon(page)).missing,
    ['different-receipt', 'second-entry']);

  const { body: { slip: s2 } } = await api.issueSlip(page);
  const ravi = await api.checkIn({ page, slip: s2, guest: 'Ravi', fault: FAULT_SEND });
  assert.deepEqual(duplicateEvidence(ravi, first.receipt, await api.carbon(page)).missing, ['same-guest']);

  const conflict = await api.checkIn({ page, slip, guest: 'Ravi', fault: FAULT_SEND });
  assert.equal(conflict.status, 409);
  const dup = duplicateEvidence(conflict, first.receipt, await api.carbon(page), { page });
  assert.deepEqual(dup.missing, ['retry-200', 'second-entry']);
  assert.equal(dup.receipt, null);
});

test('idempotentRetryEvidence: 200 carrying the Original_Receipt; another Receipt is not (Req 19.7)', async () => {
  const fake = createFakeApi();
  const { api } = fake;
  const { page, slip } = await openPage(api, 'replay');
  await api.checkIn({ page, slip, guest: GUEST, fault: FAULT_AFTER });
  const original = lostAckEvidence(await api.trace(page), slip, { page }).receipt;
  const retry = await api.checkIn({ page, slip, guest: GUEST, fault: FAULT_SEND });
  assert.deepEqual(idempotentRetryEvidence(retry, original, { page }), {
    ok: true, page, slip, guest: GUEST, receipt: original, originalReceipt: original, status: 200, missing: [],
  });

  fake.inject('checkIn', 'receipt-mismatch');
  const mismatched = idempotentRetryEvidence(
    await api.checkIn({ page, slip, guest: GUEST, fault: FAULT_SEND }), original, { page });
  assert.equal(mismatched.ok, false);
  assert.deepEqual(mismatched.missing, ['original-receipt']);
  assert.equal(mismatched.receipt, original + 1);

  assert.deepEqual(idempotentRetryEvidence({ ok: false, reason: 'no-reply' }, original).missing, ['retry-200']);
});

test('t14Labels: all six labels in Event_Id order from one page\'s reads (Req 18.4)', async () => {
  const fake = createFakeApi();
  const { api } = fake;
  const run = await incident4A(fake);
  const trace = await api.trace(run.page);
  const result = t14Labels(trace, await api.carbon(run.page), run.slip, run.secondSlip);
  assert.equal(result.ok, true);
  assert.equal(result.page, run.page);
  assert.deepEqual(result.missing, []);
  assert.deepEqual(result.labels.map((item) => item.label), [...T14_LABELS]);
  const ids = result.labels.slice(0, 5).map((item) => item.eventId);
  assert.deepEqual(ids, [...ids].sort((x, y) => x - y));
  assert.ok(ids.every((id) => trace.body.some((event) => event.id === id)));
  assert.deepEqual(result.labels[5].slips, [run.slip, run.secondSlip]);
  assert.equal(result.labels[5].eventId, null);
});

test('t14Labels shows only labels whose source exists and lists the rest as missing (Req 18.5, 18.11)', async () => {
  const fake = createFakeApi();
  const { api } = fake;
  const run = await incident4A(fake, { withheld: false });
  const trace = await api.trace(run.page);
  const result = t14Labels(trace, await api.carbon(run.page), run.slip, run.secondSlip);
  assert.equal(result.ok, false);
  assert.deepEqual(result.missing, [T14_LABELS[2]]);
  assert.deepEqual(result.labels.map((item) => item.label), T14_LABELS.filter((_, i) => i !== 2));
  assert.ok(result.labels.every((item) => item.eventId === null
    || trace.body.some((event) => event.id === item.eventId && event.kind !== 'reply-withheld')));

  fake.inject('carbon', 'no-reply');
  assert.deepEqual(t14Labels(trace, await api.carbon(run.page), run.slip, run.secondSlip).missing,
    [T14_LABELS[2], T14_LABELS[5]]);
});

// Real-shaped Safe_Retry and Replay_Verifier results for one Replay_Session page.
async function gateInputs() {
  const fake = createFakeApi();
  const { api } = fake;
  const { page, slip } = await openPage(api, 'replay');
  const checkIn = () => api.checkIn({ page, slip, guest: GUEST, fault: FAULT_SEND });
  await api.checkIn({ page, slip, guest: GUEST, fault: FAULT_AFTER });
  const original = lostAckEvidence(await api.trace(page), slip, { page }).receipt;
  const okOriginal = await checkIn();
  // The verifier is read-only, so every outcome reads the same two-attempt page.
  const verify = { 'passed-original': await api.verify(page) };
  fake.inject('verify', 'receipt-mismatch');
  verify['passed-other'] = await api.verify(page);
  fake.inject('verify', 'verify-failed');
  verify.failed = await api.verify(page);
  fake.inject('verify', 'no-reply');
  verify['request-failed'] = await api.verify(page);
  const safe = { 'ok-original': okOriginal };
  fake.inject('checkIn', 'receipt-mismatch');
  safe['ok-other'] = await checkIn();
  fake.inject('checkIn', 'http', { status: 500 });
  safe['http-error'] = await checkIn();
  fake.inject('checkIn', 'no-reply');
  safe['no-reply'] = await checkIn();
  return { fake, page, original, safe, verify };
}

test('verifiedEndingGate: all 16 Safe_Retry × verifier combinations, plus pending (Req 20.7–20.9, 19.9, 8.6)', async () => {
  const { fake, page, original, safe, verify } = await gateInputs();
  assert.equal(verify['passed-original'].body.passed, true);
  assert.equal(verify['passed-original'].body.receipt, original);

  // [decision, route, event, reason]
  const PASS = ['pass', 'REPAIR_VERIFIED', 'REPAIR_VERIFICATION_PASSED', 'verified'];
  const failed = (reason) => ['error', 'REPAIR_VERIFICATION_FAILED', 'REPAIR_VERIFICATION_FAILED', reason];
  const recovery = (reason) => ['error', 'ERROR_RECOVERY', 'REPAIR_VERIFICATION_FAILED', reason];
  const allRecovery = (reason) => Object.fromEntries(Object.keys(verify).map((v) => [v, recovery(reason)]));
  const EXPECTED = {
    'ok-original': {
      'passed-original': PASS,
      'passed-other': recovery('verify-receipt-mismatch'),
      failed: failed('verify-failed'),
      'request-failed': failed('verify-unavailable'),
    },
    'ok-other': allRecovery('safe-retry-other-receipt'),
    'http-error': allRecovery('safe-retry-http-error'),
    'no-reply': allRecovery('safe-retry-no-reply'),
  };

  let combinations = 0;
  for (const [s, reply] of Object.entries(safe)) {
    for (const [v, result] of Object.entries(verify)) {
      const gate = verifiedEndingGate(reply, result, original, { page });
      assert.deepEqual([gate.decision, gate.route, gate.event, gate.reason], EXPECTED[s][v], `${s} × ${v}`);
      assert.deepEqual([gate.safeRetry, gate.verify], [s, v], `${s} × ${v} classification`);
      assert.equal(gate.ok, gate.decision === 'pass');
      assert.equal(gate.receipt, gate.ok ? original : null);
      combinations += 1;
    }
  }
  assert.equal(combinations, 16);

  const pass = verifiedEndingGate(safe['ok-original'], verify['passed-original'], original, { page });
  assert.deepEqual(pass.counts, { request_attempts: 2, logical_operations: 1, entries: 1 });
  assert.deepEqual(pass.missing, []);
  assert.ok(Object.values(pass.eventIds).every(Number.isInteger));
  assert.deepEqual(verifiedEndingGate(safe['ok-original'], verify.failed, original).failing, ['read']);

  // Verifier still pending: only the Safe_Retry 200 with the Original_Receipt holds the Held_Bell.
  for (const [s, reply] of Object.entries(safe)) {
    const gate = verifiedEndingGate(reply, undefined, original, { page });
    const expected = s === 'ok-original'
      ? ['hold', 'REPAIR_VERIFICATION_PENDING', null, 'verify-pending']
      : ['error', 'ERROR_RECOVERY', null, EXPECTED[s].failed[3]];
    assert.deepEqual([gate.decision, gate.route, gate.event, gate.reason], expected, `${s} × pending`);
  }

  // unknown-scenario (a restarted Desk_Server) starts no Table 3 effect.
  fake.inject('verify', 'unknown-scenario');
  const lost = verifiedEndingGate(safe['ok-original'], await fake.api.verify(page), original, { page });
  assert.deepEqual([lost.decision, lost.route, lost.event, lost.reason],
    ['error', 'ERROR_RECOVERY', null, 'unknown-scenario']);
});
