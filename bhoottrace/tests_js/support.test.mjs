// Sanity tests for the Story_Director test support (task 5.3; Requirements 47.1, 47.2).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CONFLICT_MESSAGE, FAULT_AFTER, FAULT_SEND, REQUEST_TIMEOUT_MS, UNKNOWN_SCENARIO,
  createClock, createFakeApi, flush, mulberry32, runPath,
} from './support.mjs';

async function openPage(api, kind) {
  const { body: { page } } = await api.createScenario(kind);
  const { body: { slip } } = await api.issueSlip(page);
  return { page, slip };
}

test('fake trace lists one page\'s Events in ascending Event_Id order, in server.py order', async () => {
  const { api } = createFakeApi();
  const incident = await openPage(api, 'incident');
  const replay = await openPage(api, 'replay');
  const lost = await api.checkIn({ ...incident, guest: 'Asha', fault: FAULT_AFTER });
  assert.deepEqual(lost, { ok: false, reason: 'no-reply' });
  await api.checkIn({ ...replay, guest: 'Ravi', fault: FAULT_AFTER }); // interleaved page
  const { body: { slip: second } } = await api.issueSlip(incident.page);
  await api.checkIn({ page: incident.page, slip: second, guest: 'Asha', fault: FAULT_SEND });
  await api.carbon(incident.page);

  const { ok, body: events } = await api.trace(incident.page);
  assert.equal(ok, true);
  const ids = events.map((event) => event.id);
  assert.deepEqual(ids, [...new Set(ids)].sort((x, y) => x - y));
  assert.ok(events.every((event) => event.page === incident.page));
  assert.deepEqual(events.map((event) => event.kind), [
    'check-in-received', 'entry-created', 'reply-withheld',
    'check-in-received', 'entry-created', 'reply-sent', 'carbon-read',
  ]);
});

test('fake Replay_Verifier passes a safe retry (same Slip_Id, same guest)', async () => {
  const { api } = createFakeApi();
  const { page, slip } = await openPage(api, 'replay');
  assert.equal(slip, 'S-1');
  await api.checkIn({ page, slip, guest: 'Asha', fault: FAULT_AFTER });
  const withheld = (await api.trace(page)).body.find((event) => event.kind === 'reply-withheld');
  const retry = await api.checkIn({ page, slip, guest: 'Asha', fault: FAULT_SEND });
  assert.equal(retry.status, 200);
  assert.equal(retry.body.receipt, withheld.receipt);

  const { body: result } = await api.verify(page);
  assert.equal(result.passed, true);
  assert.deepEqual(result.failing, []);
  assert.deepEqual(result.counts, { request_attempts: 2, logical_operations: 1, entries: 1 });
  assert.equal(result.receipt, withheld.receipt);
  assert.ok(Object.values(result.event_ids).every(Number.isInteger));
});

test('fake Replay_Verifier fails an unsafe retry (new Slip_Id, same guest)', async () => {
  const { api } = createFakeApi();
  const { page, slip } = await openPage(api, 'replay');
  await api.checkIn({ page, slip, guest: 'Asha', fault: FAULT_AFTER });
  const { body: { slip: newSlip } } = await api.issueSlip(page);
  assert.equal(newSlip, 'S-2');
  const retry = await api.checkIn({ page, slip: newSlip, guest: 'Asha', fault: FAULT_SEND });
  assert.equal(retry.status, 200);

  const { body: result } = await api.verify(page);
  assert.equal(result.passed, false);
  assert.deepEqual(result.failing, ['a', 'b', 'c', 'd']);
  assert.deepEqual(result.counts, { request_attempts: 2, logical_operations: 2, entries: 2 });
  assert.equal((await api.carbon(page)).body.length, 2);
});

test('fake rejections: 409 conflict Events, unissued Slip_Id, unknown-scenario after a restart', async () => {
  const fake = createFakeApi();
  const { api } = fake;
  const { page, slip } = await openPage(api, 'incident');
  await api.checkIn({ page, slip, guest: 'Asha', fault: FAULT_SEND });
  const conflict = await api.checkIn({ page, slip, guest: 'Ravi', fault: FAULT_AFTER });
  assert.deepEqual(conflict, { ok: false, reason: 'http', status: 409, body: { error: CONFLICT_MESSAGE } });
  assert.deepEqual(fake.events(page).slice(-3).map((event) => [event.kind, event.status]),
    [['check-in-received', null], ['conflict-rejected', null], ['reply-sent', 409]]);

  const before = fake.events(page).length;
  const unissued = await api.checkIn({ page, slip: 'S-9', guest: 'Asha', fault: FAULT_SEND });
  assert.equal(unissued.status, 400);
  assert.equal(fake.events(page).length, before);

  fake.restart();
  const replies = [await api.trace(page), await api.verify(page), await api.issueSlip(page)];
  assert.deepEqual(replies.map((reply) => [reply.reason, reply.status]),
    [[UNKNOWN_SCENARIO, 404], [UNKNOWN_SCENARIO, 404], [UNKNOWN_SCENARIO, 400]]);
});

test('fake fault switches: missing reply-withheld, proxy 502, timeout on the clock, Receipt mismatch', async () => {
  const clock = createClock();
  const fake = createFakeApi({ clock });
  const { api } = fake;
  const { page, slip } = await openPage(api, 'replay');

  fake.inject('checkIn', 'missing-withheld');
  assert.equal((await api.checkIn({ page, slip, guest: 'Asha', fault: FAULT_AFTER })).reason, 'no-reply');
  assert.deepEqual(fake.events(page).map((event) => event.kind), ['check-in-received', 'entry-created']);

  fake.inject('checkIn', 'proxy-502', { when: ({ fault }) => fault === FAULT_SEND });
  assert.equal((await api.checkIn({ page, slip, guest: 'Asha', fault: FAULT_SEND })).reason, 'no-reply');
  assert.equal(fake.events(page).at(-1).kind, 'reply-sent'); // sent by the server, lost on the way

  fake.inject('verify', 'timeout');
  let settled = null;
  api.verify(page).then((result) => { settled = result; });
  await flush();
  assert.equal(settled, null);
  clock.advance(REQUEST_TIMEOUT_MS);
  await flush();
  assert.deepEqual(settled, { ok: false, reason: 'timeout' });

  const real = await api.verify(page);
  fake.inject('verify', 'receipt-mismatch');
  const mismatched = await api.verify(page);
  assert.notEqual(mismatched.body.receipt, real.body.receipt);
  assert.deepEqual({ ...mismatched.body, receipt: real.body.receipt }, real.body);
});

test('fake clock runs timers in due order; mulberry32 repeats for one seed', () => {
  const clock = createClock();
  const order = [];
  clock.setTimer(() => order.push('b'), 200);
  const cancelled = clock.setTimer(() => order.push('x'), 100);
  clock.setTimer(() => {
    order.push('a');
    clock.setTimer(() => order.push('a2'), 50);
  }, 100);
  clock.clearTimer(cancelled);
  clock.advance(150);
  assert.deepEqual(order, ['a', 'a2']);
  assert.equal(clock.now(), 150);
  clock.advance(100);
  assert.deepEqual(order, ['a', 'a2', 'b']);

  const draw = (seed) => Array.from({ length: 5 }, mulberry32(seed));
  assert.deepEqual(draw(42), draw(42));
  assert.notDeepEqual(draw(42), draw(43));
  assert.ok(draw(7).every((value) => value >= 0 && value < 1));
});

// A tiny stand-in director, only to check runPath; the real one arrives in task 5.4.
function toyDirector({ api, clock, page, slip }) {
  let state = 'LOADING';
  const records = [];
  const enter = (name) => {
    state = name;
    records.push(name);
  };
  const is = (name, event, type) => state === name && event.type === type;
  return {
    get state() { return state; },
    records,
    dispatch(event) {
      if (is('LOADING', event, 'ASSETS_READY')) enter('READY');
      else if (is('READY', event, 'ENTER')) enter('ARRIVAL');
      else if (is('ARRIVAL', event, 'ANIMATION_DONE')) {
        enter('WARNING');
        clock.setTimer(() => enter('CHECK_IN_READY'), 2000); // the recording ends
      } else if (is('CHECK_IN_READY', event, 'SELECT_SLIP')) {
        enter('CHECK_IN_PENDING');
        api.checkIn({ page, slip, guest: 'Asha', fault: FAULT_AFTER }).then((result) =>
          enter(result.reason === 'no-reply' ? 'ACKNOWLEDGEMENT_LOST' : 'ERROR_RECOVERY'));
      }
    },
  };
}

test('runPath keeps a choice until it is accepted and completes handshakes and timers', async () => {
  const clock = createClock();
  const fake = createFakeApi({ clock });
  const { page, slip } = await openPage(fake.api, 'incident');
  const director = toyDirector({ api: fake.api, clock, page, slip });

  const run = await runPath(director, [{ type: 'ASSETS_READY' }, 'ENTER', 'SELECT_SLIP'], { clock });
  assert.deepEqual(run.states, ['LOADING', 'READY', 'ARRIVAL', 'WARNING', 'CHECK_IN_READY',
    'CHECK_IN_PENDING', 'ACKNOWLEDGEMENT_LOST']);
  assert.equal(run.final, 'ACKNOWLEDGEMENT_LOST');
  assert.deepEqual(run.unused, []);
  assert.equal(clock.now(), 2000);
  assert.equal(fake.calls.filter((call) => call.method === 'checkIn').length, 1);
});
