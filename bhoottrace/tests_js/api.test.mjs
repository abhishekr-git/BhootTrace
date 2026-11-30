// Tests for the api.js adapter and config.js (task 7.3; Requirements 3.1, 6.6, 43.1, 43.2,
// 44.4, 62.16, 63.4). Every request goes to an injected fake fetch that answers with real
// Response objects, so the classification runs on real status codes, headers and bodies.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { API_REASONS, REQUEST_TIMEOUT_MS, createApi, normaliseBase } from '../static/api.js';
import { createClock, flush } from './support.mjs';

const PAGE = '6f1c2a9e-1b2c-4d3e-8f4a-5b6c7d8e9f00';
const SLIP = 'S-1';
const UNKNOWN_BODY = {
  error: 'This page is not a scenario the desk issued. '
    + "The server may have restarted and lost this night's records.",
  code: 'unknown-scenario',
};
const ROW = { receipt: 7, page: PAGE, slip: SLIP, guest: 'Asha', saved_at: '2026-11-29T00:00:00.000+00:00' };

const json = (status, body, type = 'application/json') =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': type } });
const text = (status, body, type = 'text/html; charset=utf-8') =>
  new Response(body, { status, headers: { 'Content-Type': type } });

/** A fake fetch that records each request and answers with respond(url, init). */
function fakeFetch(respond = () => json(200, { ready: true })) {
  const requests = [];
  async function fetch(url, init) {
    requests.push({ url, init });
    return respond(url, init);
  }
  return { fetch, requests };
}

/** A fetch that never answers on its own and rejects with an AbortError when aborted. */
function abortableFetch() {
  const signals = [];
  const fetch = (url, init) => new Promise((resolve, reject) => {
    signals.push(init.signal);
    init.signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
  });
  return { fetch, signals };
}

/** Track a promise so a test can ask whether it has settled yet. */
function track(promise) {
  const state = { settled: false, value: undefined };
  promise.then((value) => Object.assign(state, { settled: true, value }));
  return state;
}

// Each method with an argument and a 2xx body of the right shape.
const CALLS = {
  health: { call: (api) => api.health(), body: { ready: true } },
  createScenario: { call: (api) => api.createScenario('replay'), body: { page: PAGE, kind: 'replay' } },
  issueSlip: { call: (api) => api.issueSlip(PAGE), body: { page: PAGE, slip: SLIP } },
  checkIn: {
    call: (api) => api.checkIn({ page: PAGE, slip: SLIP, guest: 'Asha', fault: 'send-receipt' }),
    body: ROW,
  },
  carbon: { call: (api) => api.carbon(PAGE), body: [ROW] },
  trace: { call: (api) => api.trace(PAGE), body: [{ id: 1, page: PAGE, kind: 'check-in-received' }] },
  verify: { call: (api) => api.verify(PAGE), body: { passed: true, conditions: {}, failing: [] } },
};

async function answer(method, response) {
  const { fetch } = fakeFetch(() => (typeof response === 'function' ? response() : response));
  return CALLS[method].call(createApi({ fetch }));
}

// ---------------------------------------------------------------- requests

test('each method sends the right request; page-bound requests carry ?scenario=1', async () => {
  const { fetch, requests } = fakeFetch((url) => json(200, CALLS[Object.keys(CALLS)[requests.length - 1]].body));
  const api = createApi({ fetch });
  for (const { call } of Object.values(CALLS)) await call(api);

  const query = `?page=${PAGE}&scenario=1`;
  assert.deepEqual(requests.map(({ url, init }) => [init.method, url]), [
    ['GET', '/api/health'],
    ['POST', '/api/scenarios'],
    ['POST', '/api/slips?scenario=1'],
    ['POST', '/api/check-in?scenario=1'],
    ['GET', `/api/carbon${query}`],
    ['GET', `/api/trace${query}`],
    ['GET', `/api/verify${query}`],
  ]);
  for (const { init } of requests) {
    assert.equal(init.cache, 'no-store');
    assert.equal(init.credentials, 'omit');
    assert.ok(init.signal instanceof AbortSignal);
    if (init.method === 'GET') {
      assert.equal(init.body, undefined);
      assert.equal(init.headers, undefined);
    } else {
      assert.deepEqual(init.headers, { 'Content-Type': 'application/json' });
    }
  }
  assert.deepEqual(requests.slice(1, 4).map(({ init }) => JSON.parse(init.body)), [
    { kind: 'replay' },
    { page: PAGE },
    { page: PAGE, slip: SLIP, guest: 'Asha', fault: 'send-receipt' },
  ]);
});

test('checkIn sends only the four check-in fields; a missing field stays missing', async () => {
  const { fetch, requests } = fakeFetch(() => json(400, { error: 'Missing a required field' }));
  const api = createApi({ fetch });
  await api.checkIn({ page: PAGE, slip: SLIP, guest: 'Asha', fault: 'after-writing', extra: 'x' });
  const result = await api.checkIn({ page: PAGE, slip: SLIP, guest: 'Asha' });
  assert.deepEqual(JSON.parse(requests[0].init.body), { page: PAGE, slip: SLIP, guest: 'Asha', fault: 'after-writing' });
  assert.deepEqual(JSON.parse(requests[1].init.body), { page: PAGE, slip: SLIP, guest: 'Asha' });
  assert.deepEqual(result, { ok: false, reason: 'http', status: 400, body: { error: 'Missing a required field' } });
});

test('a page is query-encoded, so it reaches the Desk_Server unchanged', async () => {
  const { fetch, requests } = fakeFetch(() => json(200, []));
  const page = 'a b&scenario=0/ü#?';
  await createApi({ fetch }).trace(page);
  const url = new URL(requests[0].url, 'http://127.0.0.1');
  assert.equal(url.pathname, '/api/trace');
  assert.deepEqual([...url.searchParams], [['page', page], ['scenario', '1']]);
});

// ---------------------------------------------------------------- base URL

test('requests go only to the base origin, joined without a double slash', async () => {
  for (const base of ['https://desk.example.com', 'https://desk.example.com/',
    'https://desk.example.com///', '  https://Desk.Example.com/  ', 'https://desk.example.com:443']) {
    const { fetch, requests } = fakeFetch(() => json(200, []));
    const api = createApi({ base, fetch });
    assert.equal(api.base, 'https://desk.example.com');
    await api.health();
    await api.carbon(PAGE);
    assert.deepEqual(requests.map(({ url }) => url), [
      'https://desk.example.com/api/health',
      `https://desk.example.com/api/carbon?page=${PAGE}&scenario=1`,
    ], base);
  }
  assert.equal(normaliseBase('http://127.0.0.1:8000/'), 'http://127.0.0.1:8000');
  assert.equal(normaliseBase(''), '');
  assert.equal(normaliseBase('   '), '');
});

test('a base that is not "" or an http(s) origin is refused', () => {
  const { fetch } = fakeFetch();
  for (const base of ['https://desk.example.com/api', 'ftp://desk.example.com', '/backend',
    'desk.example.com', 'https://user:secret@desk.example.com', 'https://desk.example.com/?a=1',
    'https://desk.example.com/#x', 'javascript:alert(1)', 42, null]) {
    assert.throws(() => createApi({ base, fetch }), TypeError, String(base));
  }
});

test('base defaults to window.BHOOTTRACE_API_BASE, and config.js sets it to "" (same origin)', async () => {
  const window = {};
  vm.runInNewContext(readFileSync(new URL('../static/config.js', import.meta.url), 'utf8'), { window });
  assert.equal(window.BHOOTTRACE_API_BASE, '');

  const { fetch, requests } = fakeFetch();
  globalThis.BHOOTTRACE_API_BASE = 'https://desk.example.com/';
  try {
    await createApi({ fetch }).health();
  } finally {
    delete globalThis.BHOOTTRACE_API_BASE;
  }
  await createApi({ fetch }).health();
  assert.deepEqual(requests.map(({ url }) => url), ['https://desk.example.com/api/health', '/api/health']);
});

// ---------------------------------------------------------------- classification

test('a 2xx reply of the right shape is { ok: true, status, body } for every method', async () => {
  for (const [method, { body }] of Object.entries(CALLS)) {
    assert.deepEqual(await answer(method, json(200, body)), { ok: true, status: 200, body }, method);
  }
});

test('a rejected fetch, a dropped body and a 5xx the Desk_Server did not send are no-reply', async () => {
  // Factories: a Response body can be read only once.
  const cases = {
    'rejected fetch': () => { throw new TypeError('Failed to fetch'); },
    'body cut off': () => ({ status: 200, headers: new Headers(), text: async () => { throw new TypeError('terminated'); } }),
    'proxy 502 page': () => text(502, '<html><body>Bad Gateway</body></html>'),
    'empty 503': () => text(503, '', 'text/plain'),
    'gateway JSON without error': () => json(504, { message: 'Gateway Timeout' }),
    'error JSON not served as JSON': () => json(502, { error: 'Bad Gateway' }, 'text/html'),
  };
  for (const [name, response] of Object.entries(cases)) {
    for (const method of ['checkIn', 'health']) {
      assert.deepEqual(await answer(method, response), { ok: false, reason: 'no-reply' }, `${name} (${method})`);
    }
  }
});

test('a Desk_Server error reply is http with status and body', async () => {
  const cases = [
    ['checkIn', 409, { error: 'That slip already belongs to a different guest.' }],
    ['checkIn', 400, { error: 'Unknown fault' }],
    ['health', 503, { error: 'The guesthouse ledger is not available.' }],
    ['trace', 500, { error: 'Internal error' }],
    ['createScenario', 400, { error: 'kind must be incident, reconstruction or replay' }],
    ['carbon', 404, { error: 'Not found' }],
  ];
  for (const [method, status, body] of cases) {
    assert.deepEqual(await answer(method, json(status, body)), { ok: false, reason: 'http', status, body }, `${method} ${status}`);
  }
});

test('code "unknown-scenario" is unknown-scenario with status and body (404, or 400 from the Slip_Issuer)', async () => {
  for (const [method, status] of [['issueSlip', 400], ['checkIn', 404], ['carbon', 404], ['trace', 404], ['verify', 404]]) {
    assert.deepEqual(await answer(method, json(status, UNKNOWN_BODY)),
      { ok: false, reason: 'unknown-scenario', status, body: UNKNOWN_BODY }, method);
  }
});

test('a reply body that is not JSON is bad-json with status', async () => {
  for (const [status, body] of [[200, '<html>index</html>'], [200, ''], [201, '{"page":'], [404, 'Not Found']]) {
    assert.deepEqual(await answer('trace', text(status, body)), { ok: false, reason: 'bad-json', status }, `${status} ${body}`);
  }
});

test('a 2xx JSON reply of the wrong shape is bad-shape with status, per endpoint', async () => {
  const wrong = {
    health: [{ ready: false }, {}, [true]],
    createScenario: [{ page: '', kind: 'replay' }, { page: PAGE }, null],
    issueSlip: [{ page: PAGE }, { page: PAGE, slip: 1 }, 'S-1'],
    checkIn: [{ ...ROW, receipt: '7' }, { ...ROW, saved_at: undefined }, { error: 'x' }],
    carbon: [ROW, [ROW, null], [[ROW]]],
    trace: [{}, [1], 'events'],
    verify: [{ passed: 'yes' }, {}, [{ passed: true }]],
  };
  for (const [method, bodies] of Object.entries(wrong)) {
    for (const body of bodies) {
      assert.deepEqual(await answer(method, json(200, body)), { ok: false, reason: 'bad-shape', status: 200 },
        `${method} ${JSON.stringify(body)}`);
    }
  }
});

test('every reason api.js can give is one of API_REASONS', () => {
  assert.deepEqual(API_REASONS, ['no-reply', 'timeout', 'http', 'bad-json', 'bad-shape', 'unknown-scenario']);
});

// ---------------------------------------------------------------- timeouts

test('a story request aborts after 20 s with no result and resolves timeout', async () => {
  assert.equal(REQUEST_TIMEOUT_MS, 20000);
  const clock = createClock();
  const { fetch, signals } = abortableFetch();
  const api = createApi({ fetch, clock });
  const call = track(api.checkIn({ page: PAGE, slip: SLIP, guest: 'Asha', fault: 'after-writing' }));

  clock.advance(REQUEST_TIMEOUT_MS - 1);
  await flush();
  assert.equal(call.settled, false);
  assert.equal(signals[0].aborted, false);

  clock.advance(1);
  await flush();
  assert.deepEqual(call.value, { ok: false, reason: 'timeout' });
  assert.equal(signals[0].aborted, true);
});

test('the timeout settles the call even when the fetch ignores the abort signal', async () => {
  const clock = createClock();
  const api = createApi({ fetch: () => new Promise(() => {}), clock, timeoutMs: 5000 });
  const call = track(api.verify(PAGE));
  clock.advance(5000);
  await flush();
  assert.deepEqual(call.value, { ok: false, reason: 'timeout' });
});

test('a reply in time clears its timer and does not abort the request', async () => {
  const clock = createClock();
  const { fetch, requests } = fakeFetch(() => json(200, []));
  const api = createApi({ fetch, clock });
  assert.deepEqual(await api.trace(PAGE), { ok: true, status: 200, body: [] });
  assert.equal(clock.pending(), 0);
  assert.equal(requests[0].init.signal.aborted, false);
});

test('the default clock aborts a request after a short timeoutMs', async () => {
  const { fetch, signals } = abortableFetch();
  const started = Date.now();
  const result = await createApi({ fetch, timeoutMs: 30 }).carbon(PAGE);
  assert.deepEqual(result, { ok: false, reason: 'timeout' });
  assert.equal(signals[0].aborted, true);
  assert.ok(Date.now() - started >= 25);
});

test('health() takes a per-call timeoutMs; story requests keep 20 s', async () => {
  const clock = createClock();
  const { fetch } = abortableFetch();
  const api = createApi({ fetch, clock });
  const probe = track(api.health({ timeoutMs: 8000 }));
  const story = track(api.trace(PAGE));
  const plain = track(api.health());

  clock.advance(7999);
  await flush();
  assert.equal(probe.settled, false);
  clock.advance(1);
  await flush();
  assert.deepEqual(probe.value, { ok: false, reason: 'timeout' });
  assert.equal(story.settled, false);
  assert.equal(plain.settled, false);

  clock.advance(REQUEST_TIMEOUT_MS - 8000);
  await flush();
  assert.deepEqual(story.value, { ok: false, reason: 'timeout' });
  assert.deepEqual(plain.value, { ok: false, reason: 'timeout' });

  // The override is per call: the next probe without one waits the full 20 s again.
  const next = track(api.health());
  clock.advance(8000);
  await flush();
  assert.equal(next.settled, false);
});

test('an invalid timeoutMs is refused', () => {
  const { fetch } = fakeFetch();
  for (const timeoutMs of [0, -1, Number.NaN, Infinity, '8000']) {
    assert.throws(() => createApi({ fetch, timeoutMs }), RangeError, String(timeoutMs));
    assert.throws(() => createApi({ fetch }).health({ timeoutMs }), RangeError, String(timeoutMs));
  }
});
