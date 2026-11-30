// Test support for the Story_Director Node tests (task 5.3; Requirements 47.1, 47.2).
//
// Node 22 built-ins only, no npm dependency. Exports:
//   createFakeApi({ clock, timeoutMs })  an in-memory Desk_Server behind the api.js contract
//   verifyReplay(kind, entries, events)  a port of server.verify_replay; failedReadResult()
//   createClock(start)                   a fake clock: now, setTimer, clearTimer, advance
//   mulberry32(seed), createRng(seed)    a seeded PRNG for generated-input tests
//   runPath(director, choices, options)  drives a Story_Director through a list of choices
//   flush(), stateName(director)         small helpers used by runPath and the tests
//
// The api.js contract (design "Components and Interfaces", task 7.3). Each method is
// async and resolves to { ok: true, status, body } for a 2xx reply, or to
// { ok: false, reason } with reason one of:
//   'no-reply'          no Desk_Server reply: a rejected fetch, a dropped connection
//                       (Fault after-writing) or a proxy 502 page the server did not send
//   'timeout'           no reply within 20 s (api.js aborts the fetch)
//   'http'              a non-2xx Desk_Server reply; also carries status and body
//   'bad-json'          a reply body that is not JSON; also carries status
//   'bad-shape'         JSON of the wrong shape for that endpoint; also carries status
//   'unknown-scenario'  the Desk_Server did not issue this Page_Id; also carries status and body
// Methods: health(), createScenario(kind), issueSlip(page),
//          checkIn({ page, slip, guest, fault }), carbon(page), trace(page), verify(page).
// Every request is a Scenario_Request (api.js adds ?scenario=1), so an unissued Page_Id
// always gives 'unknown-scenario'.
//
// Story_Director event vocabulary (task 5.4; static/story-director.js HOST_EVENTS and
// PLAYER_EVENTS):
//   { type: 'ASSETS_READY' }    LOADING → READY ("assets ready")
//   { type: 'HEALTH_OK' }       the host's Health_Check returned 200; opens the readiness gate
//   { type: <interaction> }     a player choice or object interaction offered by the current
//                               state, named as in story-data.js: 'ENTER' (T-04),
//                               'SKIP_RECORDING', 'SELECT_SLIP' (optional guest), 'CHOOSE_NEW_SLIP'
//                               (T-09), 'CHOOSE_CARBON' (T-10), 'CHOOSE_RECONSTRUCT' (T-12),
//                               'CHOOSE_CAUSE_BELL' / 'CHOOSE_CAUSE_FIRST_SLIP' (wrong, CAUSE_REJECTED) and
//                               'CHOOSE_CAUSE_SECOND_SLIP' (right, CAUSE_IDENTIFIED); runPath inserts the
//                               right one before a requested 'ACTIVATE_LENS' that is still 'cause-pending'
//                               'ACTIVATE_LENS', 'CHOOSE_CREATE_SLIP' (T-15), 'CHOOSE_REUSE_SLIP'
//                               (T-16), 'REPLAY', 'OPEN_LEARN', 'RECOVER'
//   { type: 'ANIMATION_DONE' }  the host finished the current presentation (Requirement 9.6, 9.7)
//   { type: 'SKIP' }            the player skipped the current animation or line
//   { type: 'LINE_DONE', id }   the host finished delivering a paced line early
// The director's own clock timers pace lines and pauses and guard requests; runPath never
// dispatches for them, it advances the clock.
// The director is created with createStoryDirector({ api, clock, settings }) and exposes
// { state, dispatch, on, context, records }; state, context and records may be values,
// getters or functions.

export const FAULT_SEND = 'send-receipt';
export const FAULT_AFTER = 'after-writing';
export const SCENARIO_KINDS = Object.freeze(['incident', 'reconstruction', 'replay']);
export const UNKNOWN_SCENARIO = 'unknown-scenario';
export const UNKNOWN_SCENARIO_MESSAGE =
  'This page is not a scenario the desk issued. ' +
  "The server may have restarted and lost this night's records.";
export const CONFLICT_MESSAGE = 'That slip already belongs to a different guest.';
export const REQUEST_TIMEOUT_MS = 20000;

const FAULTS = [FAULT_SEND, FAULT_AFTER];
const MAX_FIELD_CHARS = 150;
const SLIP_PREFIX = 'S-';
const MAX_SLIP_CHARS = 12;
const OUTCOME_KINDS = ['entry-created', 'entry-reused', 'conflict-rejected'];
const VERIFY_CONDITIONS = ['a', 'b', 'c', 'd', 'e'];
const VERIFY_EVENT_IDS = ['first_received', 'first_outcome', 'withheld',
  'second_received', 'second_outcome', 'reply_sent'];
const EPOCH_MS = Date.UTC(2026, 10, 29); // Event_Time of fake-clock time 0
const HTTP_MESSAGES = {
  409: CONFLICT_MESSAGE,
  503: 'The guesthouse ledger is not available.',
};

// ---------------------------------------------------------------- fake clock

/** A fake clock. setTimer(fn, ms) works like setTimeout; timers run only inside advance(). */
export function createClock(start = 0) {
  let now = start;
  let nextId = 1;
  const timers = new Map(); // id -> { due, fn }; Map order is id order, so ties run by id

  function earliest() {
    let found = null;
    for (const [id, timer] of timers) {
      if (found === null || timer.due < found.due) found = { id, ...timer };
    }
    return found;
  }

  function advance(ms) {
    if (!(ms >= 0)) throw new RangeError(`advance needs a non-negative number, not ${ms}`);
    const target = now + ms;
    // Timers set by a callback run in the same advance when they fall due by target.
    for (let timer = earliest(); timer !== null && timer.due <= target; timer = earliest()) {
      timers.delete(timer.id);
      now = timer.due;
      timer.fn();
    }
    now = target;
  }

  return {
    now: () => now,
    setTimer(fn, ms = 0) {
      const id = nextId++;
      timers.set(id, { due: now + Math.max(0, Number(ms) || 0), fn });
      return id;
    },
    clearTimer(id) {
      timers.delete(id);
    },
    advance,
    /** Run the earliest pending timer (and any due at the same time); false when none is left. */
    advanceToNext() {
      const timer = earliest();
      if (timer === null) return false;
      advance(timer.due - now);
      return true;
    },
    pending: () => timers.size,
  };
}

// ---------------------------------------------------------------- seeded PRNG

/** mulberry32: a 32-bit seeded PRNG returning floats in [0, 1). */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** mulberry32 with helpers: int(min, max) is inclusive; pick(list) returns one item. */
export function createRng(seed) {
  const next = mulberry32(seed);
  return {
    seed,
    next,
    int: (min, max) => min + Math.floor(next() * (max - min + 1)),
    pick: (list) => list[Math.floor(next() * list.length)],
  };
}

// ---------------------------------------------------------------- Replay_Verifier port

/**
 * Port of server.verify_replay: decide one page's Replay_Session from its scenario kind
 * (null for an unissued page), its Entries (receipt order) and its Events (Event_Id order).
 * Conditions (a)-(e) of Requirement 8.2, with the same rules and the same result shape.
 */
export function verifyReplay(kind, entries, events) {
  const received = events.filter((event) => event.kind === 'check-in-received');
  const first = received[0] ?? null;
  const second = received[1] ?? null;

  // Events of one kind whose Request_Ref is this attempt's Event_Id, in order.
  const answers = (attempt, kindName) => (attempt === null ? [] : events.filter(
    (event) => event.kind === kindName && event.request_ref === attempt.id));
  const outcome = (attempt) => (attempt === null ? null : events.find(
    (event) => OUTCOME_KINDS.includes(event.kind) && event.request_ref === attempt.id) ?? null);

  const firstOutcome = outcome(first);
  const secondOutcome = outcome(second);
  const slip = first?.slip ?? null;
  const receipt = firstOutcome?.receipt ?? null;
  const withheld = answers(first, 'reply-withheld')[0] ?? null;
  const sent = answers(second, 'reply-sent');
  const replySent = sent.find((event) => event.status === 200
    && receipt !== null && event.receipt === receipt) ?? sent[0] ?? null;
  const originalEntry = entries.find((entry) => entry.slip === slip) ?? null;

  const conditions = {
    a: kind === 'replay' && received.length === 2 && slip !== null
      && second.slip === slip
      && first.guest != null && second.guest === first.guest
      && first.fault === FAULT_AFTER,
    b: firstOutcome !== null && firstOutcome.kind === 'entry-created'
      && secondOutcome !== null && secondOutcome.kind === 'entry-reused'
      && receipt !== null && secondOutcome.receipt === receipt,
    c: withheld !== null && replySent !== null
      && replySent.status === 200
      && receipt !== null && replySent.receipt === receipt,
    d: entries.length === 1 && slip !== null && entries[0].slip === slip
      && receipt !== null && entries[0].receipt === receipt,
    e: receipt !== null && originalEntry !== null && originalEntry.receipt === receipt,
  };
  const found = [first, firstOutcome, withheld, second, secondOutcome, replySent];
  return {
    passed: VERIFY_CONDITIONS.every((name) => conditions[name]),
    conditions,
    failing: VERIFY_CONDITIONS.filter((name) => !conditions[name]),
    counts: {
      request_attempts: received.length,
      logical_operations: new Set(received.map((event) => event.slip)).size,
      entries: entries.length,
    },
    receipt,
    slip,
    event_ids: Object.fromEntries(VERIFY_EVENT_IDS.map(
      (name, i) => [name, found[i] !== null ? found[i].id : null])),
  };
}

/** Port of server.failed_read_result: the Verification_Result when the Ledger read failed. */
export function failedReadResult() {
  return {
    passed: false,
    conditions: Object.fromEntries(VERIFY_CONDITIONS.map((name) => [name, false])),
    failing: ['read'],
    counts: { request_attempts: null, logical_operations: null, entries: null },
    receipt: null,
    slip: null,
    event_ids: Object.fromEntries(VERIFY_EVENT_IDS.map((name) => [name, null])),
  };
}

// ---------------------------------------------------------------- fake Desk_Server

// Injectable outcomes for fake.inject(method, mode, options). "processed" says whether the
// in-memory Desk_Server handles the request first, exactly as server.py would (Entries and
// Events stored), before the client sees the injected outcome; options.processed overrides it.
const MODES = {
  // The Desk_Server's own reply, unchanged; with options.delayMs it is a slow reply.
  reply: { processed: true, result: ({ served }) => toResult(served) },
  // Rejected fetch before the Desk_Server: nothing stored, no Event.
  'no-reply': { processed: false, result: () => ({ ok: false, reason: 'no-reply' }) },
  // The Desk_Server handled it, then a proxy replied 502 without CORS headers: a rejected fetch.
  'proxy-502': { processed: true, result: () => ({ ok: false, reason: 'no-reply' }) },
  // No reply in time; resolves after timeoutMs of fake-clock time (at once without a clock).
  timeout: { processed: false, delayed: true, result: () => ({ ok: false, reason: 'timeout' }) },
  // Never settles, for a director's own request timer.
  hang: { processed: false, never: true },
  // A Desk_Server error reply; options.status (default 500) and options.body.
  http: { processed: false, result: ({ rule }) => httpFailure(rule.status ?? 500, rule.body) },
  // The 409 reply alone, Ledger untouched. A real conflict (a different guest on a used
  // slip) needs no injection: the fake stores conflict-rejected and reply-sent 409.
  'http-409': { processed: false, result: ({ rule }) => httpFailure(409, rule.body) },
  'bad-json': { processed: true, result: ({ served }) => ({ ok: false, reason: 'bad-json', status: served?.status ?? 200 }) },
  'bad-shape': { processed: true, result: ({ served }) => ({ ok: false, reason: 'bad-shape', status: served?.status ?? 200 }) },
  // The Desk_Server lost this page: 404, or 400 for the Slip_Issuer. fake.restart() gives
  // the same reply for every old page without an injection.
  'unknown-scenario': { processed: false, result: ({ method }) => unknownScenarioResult(method) },
  // Check-in committed (check-in-received and its outcome stored) but no reply Event, so
  // an after-writing attempt has no reply-withheld; the client sees no reply.
  'missing-withheld': { processed: true, skipReplyEvent: true, only: ['checkIn'],
    result: () => ({ ok: false, reason: 'no-reply' }) },
  // A Verification_Result with passed false: server.failed_read_result(), or options.body
  // (an object, or a function of the real Verification_Result; pass processed: true for it).
  'verify-failed': { processed: false, only: ['verify'],
    result: ({ rule, served }) => ({ ok: true, status: 200, body: verifyFailedBody(rule.body, served) }) },
  // The real reply with a different Receipt: the check-in 200 row, or the verify result.
  'receipt-mismatch': { processed: true, only: ['checkIn', 'verify'],
    result: ({ served }) => mismatchReceipt(toResult(served)) },
};

function httpFailure(status, body) {
  return { ok: false, reason: 'http', status, body: body ?? { error: HTTP_MESSAGES[status] ?? 'Internal error' } };
}

function unknownScenarioResult(method) {
  return {
    ok: false,
    reason: UNKNOWN_SCENARIO,
    status: method === 'issueSlip' ? 400 : 404,
    body: { error: UNKNOWN_SCENARIO_MESSAGE, code: UNKNOWN_SCENARIO },
  };
}

function verifyFailedBody(body, served) {
  if (typeof body === 'function') return body(served?.body ? structuredClone(served.body) : null);
  return body ?? failedReadResult();
}

function mismatchReceipt(result) {
  if (!result.ok || result.body === null || typeof result.body !== 'object') return result;
  return { ...result, body: { ...result.body, receipt: (result.body.receipt ?? 0) + 1 } };
}

const NO_REPLY = Object.freeze({ status: null, body: null }); // the connection closed unanswered

/** Map a Desk_Server reply ({ status, body }, status null for none) to the api.js result. */
function toResult(served) {
  if (served === null || served.status === null) return { ok: false, reason: 'no-reply' };
  const { status } = served;
  const body = structuredClone(served.body);
  if (status >= 200 && status < 300) return { ok: true, status, body };
  if (body?.code === UNKNOWN_SCENARIO) return { ok: false, reason: UNKNOWN_SCENARIO, status, body };
  return { ok: false, reason: 'http', status, body };
}

/** Python len(): code points, not UTF-16 units. */
const isField = (value) => typeof value === 'string'
  && [...value].length > 0 && [...value].length <= MAX_FIELD_CHARS;

/**
 * An in-memory model of server.py's Desk_Server behind the api.js contract.
 *
 * Pages are version-4 UUIDs with a kind (incident, reconstruction, replay); Slip_Ids are
 * "S-1", "S-2", … per page (upper-case base36). Receipts and Event_Ids are global integers
 * across pages, as in SQLite; compare them only within one page. Events carry the stored
 * columns id, page, at, kind, slip, receipt, status, request_ref, guest, fault and detail
 * (an object), in the same kinds and order as Ledger.register_logged, log_reply and
 * log_carbon. Page_Ids come from a counter, so a run is deterministic.
 *
 * Returns { api, calls, inject, clearInjections, restart, kindOf, entries, events, pages }.
 * calls lists every api call as { method, arg, mode, result } (result is set when it settles).
 */
export function createFakeApi({ clock = null, timeoutMs = REQUEST_TIMEOUT_MS } = {}) {
  let db;
  let pageCount = 0; // keeps counting across restart(): a version-4 UUID never repeats
  const rules = [];
  const calls = [];

  // A restart that loses the SQLite file: every table is empty and the ids start at 1 again.
  function restart() {
    db = { scenarios: new Map(), slips: [], stays: [], events: [], nextReceipt: 1, nextEventId: 1 };
  }
  restart();

  // iso_millis(): UTC with milliseconds and a "+00:00" offset, as Python's isoformat writes it.
  const isoMillis = () => new Date(EPOCH_MS + (clock ? clock.now() : 0))
    .toISOString().replace('Z', '+00:00');

  const reply = (status, body) => ({ status, body });
  const error = (status, message) => reply(status, { error: message });
  const unknownScenario = (status) =>
    reply(status, { error: UNKNOWN_SCENARIO_MESSAGE, code: UNKNOWN_SCENARIO });
  const entriesOf = (page) => structuredClone(db.stays.filter((row) => row.page === page));
  const eventsOf = (page) => structuredClone(db.events.filter((event) => event.page === page));

  function logEvent({ page, at = isoMillis(), kind, slip = null, receipt = null, status = null,
    request_ref = null, guest = null, fault = null, detail = {} }) {
    const event = { id: db.nextEventId++, page, at, kind, slip, receipt, status,
      request_ref, guest, fault, detail };
    db.events.push(event);
    return event;
  }

  // Ledger.register_logged: check-in-received, the stays insert and the outcome Event,
  // all with one Event_Time (one transaction).
  function registerLogged(page, slip, guest, fault) {
    const at = isoMillis();
    const ref = logEvent({ page, at, kind: 'check-in-received', slip, guest, fault,
      detail: { fault, guest } }).id;
    let row = db.stays.find((stay) => stay.page === page && stay.slip === slip);
    const created = row === undefined;
    if (created) {
      row = { receipt: db.nextReceipt++, page, slip, guest, saved_at: at };
      db.stays.push(row);
    }
    if (row.guest !== guest) {
      logEvent({ page, at, kind: 'conflict-rejected', slip: row.slip, receipt: row.receipt, request_ref: ref });
      return { conflict: true, ref };
    }
    logEvent({ page, at, kind: created ? 'entry-created' : 'entry-reused',
      slip: row.slip, receipt: row.receipt, request_ref: ref });
    return { conflict: false, ref, row: { ...row } };
  }

  // Ledger.log_reply: the Slip is copied from the request's check-in-received Event.
  function logReply(page, kind, ref, status = null, receipt = null) {
    const slip = db.events.find((event) => event.id === ref)?.slip ?? null;
    logEvent({ page, kind, slip, receipt, status, request_ref: ref,
      detail: status === null ? {} : { status } });
  }

  // The Reception handlers for Scenario_Requests; each returns { status, body } or NO_REPLY.
  const desk = {
    health: () => reply(200, { ready: true }),

    createScenario(kind) {
      if (!SCENARIO_KINDS.includes(kind)) return error(400, 'kind must be incident, reconstruction or replay');
      pageCount += 1;
      const page = `00000000-0000-4000-8000-${pageCount.toString(16).padStart(12, '0')}`;
      db.scenarios.set(page, { kind, created_at: isoMillis() });
      return reply(200, { page, kind });
    },

    issueSlip(page) {
      if (!isField(page)) return error(400, 'page must be a string of 1 to 150 characters');
      if (!db.scenarios.has(page)) return unknownScenario(400);
      const count = db.slips.filter((issued) => issued.page === page).length;
      const slip = SLIP_PREFIX + (count + 1).toString(36).toUpperCase();
      if (slip.length > MAX_SLIP_CHARS) throw new Error('No Slip_Id of at most 12 characters is left on this page');
      db.slips.push({ page, slip, issued_at: isoMillis() });
      return reply(200, { page, slip });
    },

    checkIn(request, { skipReplyEvent = false } = {}) {
      // validate_check_in: JSON.stringify drops undefined, so undefined is a missing field.
      if (request === null || typeof request !== 'object' || Array.isArray(request)) {
        return error(400, 'Body must be a JSON object');
      }
      if (['page', 'slip', 'guest', 'fault'].some((key) => request[key] === undefined)) {
        return error(400, 'Missing a required field');
      }
      const { page, slip, guest, fault } = request;
      if (![page, slip, guest].every(isField)) {
        return error(400, 'page, slip and guest must be strings of 1 to 150 characters');
      }
      if (!FAULTS.includes(fault)) return error(400, 'Unknown fault');
      if (!db.scenarios.has(page)) return unknownScenario(404);
      if (!db.slips.some((issued) => issued.page === page && issued.slip === slip)) {
        return error(400, 'That slip was not issued for this page.');
      }
      const result = registerLogged(page, slip, guest, fault);
      if (result.conflict) {
        // A 409 is a complete reply for either Fault value.
        if (!skipReplyEvent) logReply(page, 'reply-sent', result.ref, 409);
        return error(409, CONFLICT_MESSAGE);
      }
      if (fault === FAULT_AFTER) {
        // Committed; the connection closes without a reply.
        if (!skipReplyEvent) logReply(page, 'reply-withheld', result.ref, null, result.row.receipt);
        return NO_REPLY;
      }
      if (!skipReplyEvent) logReply(page, 'reply-sent', result.ref, 200, result.row.receipt);
      return reply(200, result.row);
    },

    carbon(page) {
      if (!isField(page)) return error(400, 'page must be 1 to 150 characters');
      if (!db.scenarios.has(page)) return unknownScenario(404); // before any carbon-read Event
      const entries = entriesOf(page);
      logEvent({ page, kind: 'carbon-read', detail: { count: entries.length } });
      return reply(200, entries);
    },

    trace(page) {
      if (!isField(page)) return error(400, 'page must be 1 to 150 characters');
      if (!db.scenarios.has(page)) return unknownScenario(404);
      return reply(200, eventsOf(page));
    },

    verify(page) {
      if (!isField(page)) return error(400, 'page must be 1 to 150 characters');
      if (!db.scenarios.has(page)) return unknownScenario(404);
      return reply(200, verifyReplay(db.scenarios.get(page).kind, entriesOf(page), eventsOf(page)));
    },
  };

  function takeRule(method, arg) {
    const rule = rules.find((r) => r.method === method && r.times > 0 && (!r.when || r.when(arg)));
    if (rule) rule.times -= 1;
    return rule ?? null;
  }

  async function call(method, arg) {
    const record = { method, arg: structuredClone(arg), mode: null, result: undefined };
    calls.push(record);
    const rule = takeRule(method, arg);
    const mode = rule ? MODES[rule.mode] : null;
    record.mode = rule ? rule.mode : null;
    const processed = rule ? (rule.processed ?? mode.processed) : true;
    const served = processed ? desk[method](arg, { skipReplyEvent: Boolean(mode?.skipReplyEvent) }) : null;
    if (mode?.never) return new Promise(() => {});
    const result = rule ? mode.result({ method, rule, served }) : toResult(served);
    // 'timeout' always waits timeoutMs; any other rule waits options.delayMs when it is set.
    const delay = mode?.delayed ? timeoutMs : rule?.delayMs ?? null;
    if (delay !== null && clock) {
      return new Promise((resolve) => clock.setTimer(() => {
        record.result = result;
        resolve(result);
      }, delay));
    }
    record.result = result;
    return result;
  }

  const api = {
    health: () => call('health', undefined),
    createScenario: (kind) => call('createScenario', kind),
    issueSlip: (page) => call('issueSlip', page),
    checkIn: (request) => call('checkIn', request),
    carbon: (page) => call('carbon', page),
    trace: (page) => call('trace', page),
    verify: (page) => call('verify', page),
  };

  /**
   * Make the next matching call of api[method] end in one of the MODES above.
   * options: times (default 1, Infinity allowed); when(arg) to match only some calls,
   * e.g. ({ fault }) => fault === 'send-receipt' for a dropped Safe_Retry; processed;
   * status and body for 'http'; body for 'verify-failed'; delayMs to settle the call
   * after that much fake-clock time (needs a clock; 'reply' with delayMs is a slow real
   * reply). Rules match in the order they were added.
   */
  function inject(method, mode, { times = 1, when = null, processed, status, body, delayMs = null } = {}) {
    if (!(method in api)) throw new Error(`unknown api method: ${method}`);
    if (!(mode in MODES)) throw new Error(`unknown fault mode: ${mode}`);
    const only = MODES[mode].only;
    if (only && !only.includes(method)) throw new Error(`${mode} applies only to ${only.join(', ')}`);
    if (delayMs !== null && !(delayMs >= 0)) throw new RangeError(`delayMs needs a non-negative number, not ${delayMs}`);
    rules.push({ method, mode, times, when, processed, status, body, delayMs });
  }

  return {
    api,
    calls,
    inject,
    clearInjections: () => { rules.length = 0; },
    restart,
    kindOf: (page) => db.scenarios.get(page)?.kind ?? null,
    entries: entriesOf,
    events: eventsOf,
    pages: () => [...db.scenarios.keys()],
  };
}

// ---------------------------------------------------------------- runPath driver

/** Let every pending promise chain settle (one macrotask turn). */
export const flush = () => new Promise((resolve) => setImmediate(resolve));

function read(director, key) {
  const value = director[key];
  return typeof value === 'function' ? value.call(director) : value;
}

/** The director's current Story_State name, whether state is a string or { name }. */
export function stateName(director) {
  const state = read(director, 'state');
  return typeof state === 'string' ? state : state?.name;
}

function snapshot(director, emitted) {
  let context;
  try {
    context = JSON.stringify(read(director, 'context'));
  } catch {
    context = '';
  }
  return [stateName(director), context, read(director, 'records')?.length, emitted.length].join('|');
}

/** True while the lens is offered but held back until the player picks the cause. */
function lensAwaitsCause(director) {
  const offered = read(director, 'context')?.interactions?.find((item) => item.event === 'ACTIVATE_LENS');
  return offered?.reason === 'cause-pending';
}

/** Player-paced mode: the interactions that wait for the player at the four gates. */
export const PACED_GATES = Object.freeze(['PICK_UP_RECEIVER', 'INSPECT_APPARITION', 'PROCEED_TO_REPAIR']);
/** The player at a gate: pick up the phone, look at the figure, choose the repair, press "Got it". */
async function pacedStep(director, gates, ack, tryEvent) {
  const context = read(director, 'context');
  if (ack && context?.awaitingAck && context.line) {
    if (await tryEvent({ type: 'LINE_DONE', id: context.line })) return true;
    if (await tryEvent({ type: 'SKIP' })) return true;
  }
  for (const type of gates) {
    const offered = context?.interactions?.find((item) => item.event === type);
    if (offered?.enabled && await tryEvent({ type })) return true;
  }
  return false;
}
/**
 * Drive a Story_Director through `choices` the way a player and the host would.
 *
 * choices: strings become choiceEvent(name) (default { type: name }, e.g. 'ENTER',
 * 'SELECT_SLIP'); objects are dispatched as they are (e.g. { type: 'HEALTH_OK' },
 * { type: 'SELECT_SLIP', guest: 'Asha' }). Each step
 * lets pending promises settle, then tries, in order: the next choice; each handshake event
 * (default ANIMATION_DONE; pass ['SKIP'] to skip instead); the clock's next timer. An event
 * counts as accepted when dispatch returns { accepted: true }, or, without that flag, when
 * the state, context, record count or number of emitted items changed; an unaccepted
 * choice stays queued. The run stops at a state in stopAt, or when nothing moves the director.
 *
 * options: { clock, handshake, stopAt, maxSteps (default 1000), choiceEvent, settings, gates, ack }.
 * With settings.playerPaced the run also plays the player at the gates (PACED_GATES, or the subset in
 * `gates`) and presses "Got it" (LINE_DONE) for a needsAck line unless ack is false.
 * Returns { states, final, unused, emitted, steps }: states are the Story_States seen
 * between steps (use director.records for every transition), unused the choices left.
 */
export async function runPath(director, choices = [], options = {}) {
  const {
    clock = null,
    handshake = ['ANIMATION_DONE'],
    stopAt = [],
    maxSteps = 1000,
    choiceEvent = (name) => ({ type: name }),
    settings = null,
    gates = PACED_GATES, // player-paced runs: the player events runPath supplies by itself
    ack = true,          // player-paced runs: acknowledge a needsAck line when the director waits for it
  } = options;
  const paced = settings?.playerPaced === true;
  const pending = choices.map((choice) => (typeof choice === 'string' ? choiceEvent(choice) : choice));
  const handshakes = [].concat(handshake).map((h) => (typeof h === 'string' ? { type: h } : h));
  const stops = [].concat(stopAt);
  const emitted = [];
  const off = typeof director.on === 'function' ? director.on((item) => emitted.push(item)) : null;
  const states = [stateName(director)];
  const note = () => {
    const name = stateName(director);
    if (name !== states.at(-1)) states.push(name);
  };
  const settle = async () => {
    note();
    await flush();
    note();
  };

  async function tryEvent(event) {
    const before = snapshot(director, emitted);
    const returned = director.dispatch(event);
    note(); // before awaiting, so a state left within the same microtask turn is still seen
    const outcome = await returned;
    await settle();
    if (outcome !== null && typeof outcome === 'object' && typeof outcome.accepted === 'boolean') {
      return outcome.accepted;
    }
    return snapshot(director, emitted) !== before;
  }

  let steps = 0;
  try {
    await settle();
    while (!stops.includes(stateName(director))) {
      steps += 1;
      if (steps > maxSteps) {
        throw new Error(`runPath: more than ${maxSteps} steps; states ${states.join(' -> ')}`);
      }
      // The cause challenge (BHOOT_VISION_READY): a requested lens waits for the right cause, so
      // point at the second slip first and keep every existing path unchanged.
      if (pending.length > 0 && pending[0].type === 'ACTIVATE_LENS' && lensAwaitsCause(director)
        && await tryEvent({ type: 'CHOOSE_CAUSE_SECOND_SLIP' })) {
        continue;
      }
      if (pending.length > 0 && await tryEvent(pending[0])) {
        pending.shift();
        continue;
      }
      if (paced && await pacedStep(director, gates, ack, tryEvent)) continue;
      let moved = false;
      for (const event of handshakes) {
        if (await tryEvent(event)) {
          moved = true;
          break;
        }
      }
      if (moved) continue;
      if (clock !== null && clock.advanceToNext()) {
        await settle();
        continue;
      }
      break; // the director waits for something runPath cannot give
    }
  } finally {
    if (typeof off === 'function') off();
  }
  return { states, final: stateName(director), unused: pending, emitted, steps };
}
