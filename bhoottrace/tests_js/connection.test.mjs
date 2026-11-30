// Tests for connection.js, the Scene_Client's honest backend readiness (task 7.4;
// Requirements 62.4, 62.8, 62.9, 62.10, 62.11, 62.12, 62.14). The fake clock drives every
// timer, and the fake api answers each Health_Check by fake-clock time, so a cold start is
// modelled exactly: no reply while the host boots the instance, then a proxy that holds the
// request until the instance is up or the probe times out.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { REQUEST_TIMEOUT_MS, createApi } from '../static/api.js';
import { CONNECTION_TEXT, CONNECTION_TIMING, isReadyReply, startConnection } from '../static/connection.js';
import { createClock, createFakeApi, flush } from './support.mjs';

const READY = Object.freeze({ ok: true, status: 200, body: { ready: true } });
const NO_REPLY = Object.freeze({ ok: false, reason: 'no-reply' });
const TIMEOUT = Object.freeze({ ok: false, reason: 'timeout' });
const METHODS = ['health', 'createScenario', 'issueSlip', 'checkIn', 'carbon', 'trace', 'verify'];
const STEP_MS = 10;

/**
 * Let pending promise chains settle, then advance the fake clock by ms in 10 ms steps,
 * settling again after each step. Every delay in these tests is a multiple of 10 ms, so a
 * reply is handled at the exact fake-clock time it arrives.
 */
async function run(clock, ms) {
  await flush();
  for (let left = ms; left > 0; left -= STEP_MS) {
    clock.advance(Math.min(STEP_MS, left));
    await flush();
  }
}

/** A result that arrives after ms of fake-clock time. */
const after = (clock, ms, result) => new Promise((resolve) => clock.setTimer(() => resolve(result), ms));

/**
 * A fake api: health(options) answers respond({ at, options, n }) (a result or a promise of
 * one; n counts Health_Checks from 1); every method's calls are recorded with their time.
 */
function createHealthApi(clock, respond) {
  const calls = [];
  const api = Object.fromEntries(METHODS.map((method) => [method, (...args) => {
    calls.push({ method, args, at: clock.now() });
    if (method !== 'health') return Promise.resolve(NO_REPLY);
    const n = calls.filter((call) => call.method === 'health').length;
    return Promise.resolve(respond({ at: clock.now(), options: args[0], n }));
  }]));
  return { api, calls, probes: () => calls.filter((call) => call.method === 'health') };
}

function start(clock, respond) {
  const fake = createHealthApi(clock, respond);
  const connection = startConnection({ api: fake.api, clock, now: clock.now });
  const statuses = [];
  connection.on('status', (status) => statuses.push({ at: clock.now(), ...status }));
  return { ...fake, connection, statuses, phases: () => [...new Set(statuses.map((s) => s.phase))] };
}

function assertOnlyHealth(calls) {
  assert.deepEqual([...new Set(calls.map((call) => call.method))], ['health']);
}

test('sends the first Health_Check before startConnection returns, with the 8 s probe timeout', () => {
  const clock = createClock();
  const { connection, probes, statuses, calls } = start(clock, () => NO_REPLY);
  assert.equal(probes().length, 1);
  assert.equal(probes()[0].at, 0);
  assert.deepEqual(probes()[0].args, [{ timeoutMs: 8000 }]);
  assert.ok(CONNECTION_TIMING.probeTimeoutMs < REQUEST_TIMEOUT_MS);
  assert.equal(connection.isReady(), false);
  const [first] = statuses; // on('status') reports the current status at once
  assert.equal(first.phase, 'connecting');
  assert.equal(first.text, 'Connecting to the guesthouse server…');
  assert.match(first.label, /real server connection/i);
  assert.match(first.label, /not part of the story/);
  assert.equal(first.attempts, 1);
  assert.equal(first.canRetry, false);
  assertOnlyHealth(calls);
});

test('repeats a failed or timed-out check 3 to 5 s after it fails', async () => {
  const clock = createClock();
  const settledAt = [];
  // Odd checks get no reply at once; even checks time out at their own 8 s timeout.
  const { probes, calls, connection } = start(clock, ({ at, options, n }) => {
    if (n % 2 === 1) {
      settledAt.push(at);
      return NO_REPLY;
    }
    settledAt.push(at + options.timeoutMs);
    return after(clock, options.timeoutMs, TIMEOUT);
  });
  await run(clock, 60000);
  const sent = probes().map((probe) => probe.at);
  assert.ok(sent.length >= 6, `expected several checks in 60 s, got ${sent.length}`);
  for (let i = 1; i < sent.length; i += 1) {
    const gap = sent[i] - settledAt[i - 1];
    assert.ok(gap >= 3000 && gap <= 5000, `check ${i + 1} came ${gap} ms after check ${i} failed`);
  }
  assert.deepEqual(sent.slice(0, 4), [0, 4000, 16000, 20000]); // check 2 timed out at 12 s
  assert.ok(['no-reply', 'timeout'].includes(connection.status().lastReason));
  assertOnlyHealth(calls);
});

test('becomes ready after the first valid 200, fires ready once and stops probing', async () => {
  const clock = createClock();
  const { connection, probes, calls, statuses } = start(clock, ({ n }) => (n < 3 ? NO_REPLY : READY));
  const ready = [];
  connection.on('ready', (status) => ready.push({ at: clock.now(), phase: status.phase }));
  await run(clock, 8000);
  assert.equal(connection.isReady(), true);
  assert.deepEqual(ready, [{ at: 8000, phase: 'ready' }]);
  assert.equal(statuses.at(-1).phase, 'ready');
  assert.equal(statuses.at(-1).text, CONNECTION_TEXT.ready);
  assert.equal(statuses.at(-1).elapsedMs, 8000);
  await run(clock, 120000);
  assert.equal(probes().length, 3, 'no keep-alive probe after ready');
  assert.equal(clock.pending(), 0, 'no timer left once ready');
  assert.equal(ready.length, 1);
  const late = [];
  connection.on('ready', (status) => late.push(status.phase)); // a late subscriber hears it at once
  assert.deepEqual(late, ['ready']);
  assertOnlyHealth(calls);
});

test('a reply without HTTP 200 and { ready: true } is not ready', async () => {
  const invalid = [
    { ok: true, status: 200, body: { ready: false } },
    { ok: true, status: 204, body: { ready: true } },
    { ok: true, status: 200, body: null },
    { ok: true, status: 200, body: [{ ready: true }] },
    { ok: false, reason: 'bad-shape', status: 200 },
    { ok: false, reason: 'bad-json', status: 200 },
    { ok: false, reason: 'http', status: 503, body: { error: 'The guesthouse ledger is not available.' } },
  ];
  for (const result of invalid) assert.equal(isReadyReply(result), false, JSON.stringify(result));
  assert.equal(isReadyReply(READY), true);

  const clock = createClock();
  const { connection, probes, statuses } = start(clock, ({ n }) => invalid[(n - 1) % invalid.length]);
  let readyFired = false;
  connection.on('ready', () => { readyFired = true; });
  await run(clock, 4000 * invalid.length);
  assert.ok(probes().length > invalid.length);
  assert.equal(connection.isReady(), false);
  assert.equal(readyFired, false);
  assert.ok(!statuses.some((status) => status.phase === 'ready'));
  const reasons = new Set(statuses.map((status) => status.lastReason));
  for (const reason of ['invalid-body', 'bad-shape', 'bad-json', 'http']) assert.ok(reasons.has(reason), reason);
  assert.ok(statuses.some((status) => status.detail.includes('HTTP 503')));
});

test('after about 10 s without success the text says the server is waking up', async () => {
  const clock = createClock();
  const { connection } = start(clock, () => NO_REPLY);
  await run(clock, 9990);
  assert.equal(connection.status().phase, 'connecting');
  assert.equal(connection.status().text, CONNECTION_TEXT.connecting);
  await run(clock, 10);
  const status = connection.status();
  assert.equal(status.phase, 'waking');
  assert.ok(status.text.startsWith('Connecting to the guesthouse server…'));
  assert.match(status.text, /waking up/);
  assert.match(status.text, /free host this can take up to a minute/);
  assert.doesNotMatch(status.text, /bell|silence|ghost|guest who/i, 'no story framing');
  assert.equal(status.label, CONNECTION_TEXT.label);
});

test('after 90 s without success it says plainly that the server is not responding', async () => {
  const clock = createClock();
  const { connection, probes, calls } = start(clock, () => NO_REPLY);
  await run(clock, 89990);
  assert.equal(connection.status().phase, 'waking');
  await run(clock, 10);
  const status = connection.status();
  assert.equal(status.phase, 'unreachable');
  assert.match(status.text, /guesthouse server is not responding/);
  assert.match(status.text, /real connection problem, not part of the story/);
  assert.equal(status.canRetry, true);
  assert.equal(status.elapsedMs, 90000);
  assert.equal(status.attempts, 23); // 0, 4, 8, … 88 s
  assert.match(status.detail, /90 seconds \(23 checks sent\)/);
  assert.match(status.detail, /Retry starts a new 90-second wait/);
  assert.equal(connection.isReady(), false);
  assert.ok(probes().every((probe) => probe.at < 90000));
  await run(clock, 60000);
  assert.equal(probes().length, 23, 'no probe after the wait ended');
  assert.equal(clock.pending(), 0);
  assertOnlyHealth(calls);
});

test('retry() starts a fresh 90 s wait with a check at once', async () => {
  const clock = createClock();
  let upAt = Infinity;
  const { connection, probes } = start(clock, ({ at }) => (at >= upAt ? READY : NO_REPLY));
  assert.equal(connection.retry(), false, 'no retry while still connecting');
  assert.equal(probes().length, 1);
  await run(clock, 95000);
  assert.equal(connection.status().phase, 'unreachable');
  const before = probes().length;

  assert.equal(connection.retry(), true);
  assert.equal(probes().length, before + 1);
  assert.equal(probes().at(-1).at, 95000);
  let status = connection.status();
  assert.equal(status.phase, 'connecting');
  assert.equal(status.text, CONNECTION_TEXT.connecting);
  assert.equal(status.attempts, 1);
  assert.equal(status.elapsedMs, 0);
  assert.equal(status.lastReason, null);
  await run(clock, 89990);
  assert.equal(connection.status().phase, 'waking', 'the new wait is a full 90 s');
  await run(clock, 10);
  status = connection.status();
  assert.equal(status.phase, 'unreachable');
  assert.equal(status.attempts, 23);

  upAt = clock.now() + 1000; // the server is back before the next retry
  await run(clock, 2000);
  assert.equal(connection.retry(), true);
  await run(clock, 10);
  assert.equal(connection.isReady(), true);
});

test('a 60 s cold start becomes ready at 60 s without ever reporting unreachable', async () => {
  const clock = createClock();
  const bootingUntil = 30000; // the host has no instance yet: the proxy answers with no reply
  const upAt = 60000;         // then holds each request until the instance is up
  const { connection, probes, statuses, calls } = start(clock, ({ at, options }) => {
    if (at < bootingUntil) return NO_REPLY;
    if (at >= upAt) return READY;
    const wait = upAt - at;
    return wait <= options.timeoutMs ? after(clock, wait, READY) : after(clock, options.timeoutMs, TIMEOUT);
  });
  const ready = [];
  connection.on('ready', () => ready.push(clock.now()));
  await run(clock, 59990);
  assert.equal(connection.isReady(), false);
  await run(clock, 10);
  assert.equal(connection.isReady(), true);
  assert.deepEqual(ready, [60000]);
  assert.deepEqual(probes().map((probe) => probe.at).filter((at) => at >= bootingUntil), [32000, 44000, 56000]);
  assert.ok(probes().every((probe) => probe.args[0].timeoutMs === 8000));
  assert.ok(statuses.some((status) => status.lastReason === 'timeout'));
  assert.deepEqual([...new Set(statuses.map((status) => status.phase))], ['connecting', 'waking', 'ready']);
  await run(clock, 120000);
  assert.equal(connection.status().phase, 'ready');
  assert.equal(probes().length, 11);
  assertOnlyHealth(calls);
});

test('with api.js, a silent probe is aborted at 8 s, never at the 20 s request timeout', async () => {
  const clock = createClock();
  const fetches = [];
  const fetch = (url, init) => {
    fetches.push({ url, method: init.method, at: clock.now(), signal: init.signal });
    if (fetches.length >= 3) {
      return Promise.resolve(new Response(JSON.stringify({ ready: true }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }));
    }
    return new Promise((resolve, reject) => {
      init.signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
    });
  };
  const api = createApi({ base: '', fetch, clock });
  const connection = startConnection({ api, clock, now: clock.now });
  await run(clock, 7990);
  assert.equal(fetches[0].signal.aborted, false);
  await run(clock, 10);
  assert.equal(fetches[0].signal.aborted, true);
  assert.equal(connection.status().lastReason, 'timeout');
  await run(clock, 16000);
  assert.deepEqual(fetches.map((f) => f.at), [0, 12000, 24000]);
  assert.ok(fetches.every((f) => f.url === '/api/health' && f.method === 'GET'));
  await run(clock, 100); // reading the 200 body takes a few turns
  assert.equal(connection.isReady(), true);
});

test('only api.health is touched: no Scenario_Issuer, Slip_Issuer or Check_In request', async () => {
  const clock = createClock();
  const fake = createFakeApi({ clock });
  const touched = new Set();
  const api = new Proxy(fake.api, {
    get(target, key, receiver) {
      touched.add(key);
      return Reflect.get(target, key, receiver);
    },
  });
  fake.inject('health', 'no-reply', { times: 30 }); // past one 90 s wait
  const connection = startConnection({ api, clock, now: clock.now });
  await run(clock, 95000);
  assert.equal(connection.status().phase, 'unreachable');
  connection.retry();
  await run(clock, 40000);
  assert.equal(connection.isReady(), true);
  assert.deepEqual([...touched], ['health']);
  assert.deepEqual([...new Set(fake.calls.map((call) => call.method))], ['health']);
  assert.deepEqual(fake.pages(), [], 'no Page_Id was issued');

  // Nothing is cached: a new page load starts unready even after a success.
  const next = startConnection({ api: createHealthApi(clock, () => NO_REPLY).api, clock, now: clock.now });
  assert.equal(next.isReady(), false);
  assert.equal(next.status().phase, 'connecting');
  next.stop();
});

test('markLost() after ready re-enters connecting and probes until the next valid 200', async () => {
  const clock = createClock();
  let up = true;
  const { connection, probes } = start(clock, () => (up ? READY : NO_REPLY));
  const ready = [];
  connection.on('ready', () => ready.push(clock.now()));
  await run(clock, 10);
  assert.deepEqual(ready, [0]);
  up = false;
  assert.equal(connection.markLost(), true); // at 10 ms, with a probe at once
  assert.equal(connection.isReady(), false);
  assert.equal(connection.status().phase, 'connecting');
  assert.equal(connection.status().text, CONNECTION_TEXT.connecting);
  assert.equal(connection.markLost(), false, 'only from ready');
  await run(clock, 1000);
  up = true;
  await run(clock, 4000); // the retry 4 s after the failed probe gets a valid 200
  assert.equal(connection.isReady(), true);
  assert.deepEqual(ready, [0, 4010]);
  assert.equal(probes().length, 3);
});
