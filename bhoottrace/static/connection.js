// connection.js: the Scene_Client's honest backend readiness (task 7.4; design "Components and
// Interfaces" connection.js, §13.4; Requirements 62.4, 62.8, 62.9, 62.10, 62.11, 62.12, 62.14).
//
// startConnection({ api, clock, now }) returns
//   { isReady(), status(), on(type, fn), retry(), markLost(), stop() }
//
// The host calls startConnection first, before it requests any 3D asset; the first
// Health_Check (api.health) is sent before startConnection returns (Requirement 62.4).
// Each probe passes { timeoutMs: 8000 }, so a Desk_Server that is cold-starting (about a
// minute on a free host) is probed many times inside the wait; the 20 s story request
// timeout of api.js never applies here. A failed or timed-out probe is repeated 4 s after
// it fails (Requirement 62.11). Ready means one Health_Check of this page load returned
// HTTP 200 with { "ready": true }; nothing is cached or simulated (Requirement 62.14).
// Once ready the module stops probing: there is no keep-alive ping.
//
// Status objects (frozen snapshots) have the shape
//   { phase, text, detail, label, canRetry, elapsedMs, attempts, lastReason }
//   phase       'connecting'  no success yet, under 10 s into the wait
//               'waking'      no success yet, 10 s or more into the wait
//               'ready'       a Health_Check returned 200 with a valid body
//               'unreachable' no success within the 90 s wait; probing has stopped
//   text        the plain Connection_Status sentence for the phase (CONNECTION_TEXT)
//   detail      a second plain sentence: what the last check got, what happens next
//   label       marks the status as the real server connection, not part of the story
//   canRetry    true only when unreachable; retry() then starts a new 90 s wait
//   elapsedMs   time since the first probe of the current wait (frozen at ready/unreachable)
//   attempts    Health_Checks sent in the current wait
//   lastReason  the last failed check's reason: an api.js reason ('no-reply', 'timeout',
//               'http', 'bad-json', 'bad-shape', …), 'invalid-body' for a 2xx reply that is
//               not HTTP 200 with { ready: true }, or null when no check has failed
//
// on('status', fn) calls fn at once with the current status and then on every change;
// on('ready', fn) calls fn when the status becomes ready (at once if it already is). Both
// return an unsubscribe function. The module has no DOM access: the UI renders the status
// (in-world cue plus text), and the host dispatches HEALTH_OK to the Story_Director on ready.

import { REQUEST_TIMEOUT_MS } from "./api.js";

export const CONNECTION_PHASES = Object.freeze(["connecting", "waking", "ready", "unreachable"]);

export const CONNECTION_TIMING = Object.freeze({
  probeTimeoutMs: 8000,  // per Health_Check; shorter than the 20 s story request timeout
  retryDelayMs: 4000,    // after a failed or timed-out check (Requirement 62.11: 3 to 5 s)
  wakingAfterMs: 10000,  // switch to the waking-up text
  waitMs: 90000,         // then report the server as not responding (Requirement 62.12)
});

const MIN_RETRY_MS = 3000;
const MAX_RETRY_MS = 5000;

// The waking text keeps the Requirement 62.9 sentence first, so the Connection_Status
// still reads "Connecting to the guesthouse server…" for the whole wait.
export const CONNECTION_TEXT = Object.freeze({
  label: "Real server connection, not part of the story",
  connecting: "Connecting to the guesthouse server…",
  waking: "Connecting to the guesthouse server… The server is waking up. On a free host this can take up to a minute.",
  ready: "Connected to the guesthouse server.",
  unreachable: "The guesthouse server is not responding. This is a real connection problem, not part of the story.",
});

const realClock = {
  setTimer: (fn, ms) => setTimeout(fn, ms),
  clearTimer: (id) => clearTimeout(id),
};

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

/** True only for an api.js result of HTTP 200 whose body is an object with ready === true. */
export function isReadyReply(result) {
  return isObject(result) && result.ok === true && result.status === 200
    && isObject(result.body) && result.body.ready === true;
}

function reasonOf(result) {
  if (isObject(result) && result.ok === true) return "invalid-body";
  return isObject(result) && typeof result.reason === "string" ? result.reason : "no-reply";
}

function describeFailure(reason, status, probeTimeoutMs) {
  switch (reason) {
    case "timeout":
      return `no answer within ${probeTimeoutMs / 1000} seconds`;
    case "http":
    case "unknown-scenario":
      return Number.isInteger(status) ? `an HTTP ${status} error` : "an error reply";
    case "bad-json":
    case "bad-shape":
    case "invalid-body":
      return "a reply that was not a valid readiness answer";
    default:
      return "no reply";
  }
}

function checkMs(name, value, min, max) {
  if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) {
    throw new RangeError(`${name} must be a number of milliseconds from ${min} to ${max}, not ${value}`);
  }
  return value;
}

function defaultNow(clock) {
  if (typeof clock.now === "function") return () => clock.now();
  if (typeof globalThis.performance?.now === "function") return () => globalThis.performance.now();
  return () => Date.now();
}

/**
 * Start the readiness loop and send the first Health_Check at once.
 * api needs only health({ timeoutMs }) (api.js createApi); no other method is touched.
 * clock ({ setTimer, clearTimer }) defaults to setTimeout/clearTimeout; now() to clock.now,
 * else performance.now (milliseconds since navigation start in a browser).
 */
export function startConnection({
  api,
  clock = realClock,
  now = defaultNow(clock),
  probeTimeoutMs = CONNECTION_TIMING.probeTimeoutMs,
  retryDelayMs = CONNECTION_TIMING.retryDelayMs,
  wakingAfterMs = CONNECTION_TIMING.wakingAfterMs,
  waitMs = CONNECTION_TIMING.waitMs,
} = {}) {
  if (typeof api?.health !== "function") throw new TypeError("startConnection needs an api with health()");
  checkMs("probeTimeoutMs", probeTimeoutMs, 1, REQUEST_TIMEOUT_MS - 1);
  checkMs("retryDelayMs", retryDelayMs, MIN_RETRY_MS, MAX_RETRY_MS);
  checkMs("waitMs", waitMs, probeTimeoutMs, Number.MAX_SAFE_INTEGER);
  checkMs("wakingAfterMs", wakingAfterMs, 0, waitMs);

  const listeners = { status: new Set(), ready: new Set() };
  const timers = { retry: null, waking: null, deadline: null, guard: null };
  let phase = "connecting";
  let waitStart = 0;
  let endedAt = null;
  let attempts = 0;
  let lastReason = null;
  let lastStatus = null;
  let probe = null; // id of the Health_Check in flight; any other id's result is ignored
  let probeCount = 0;
  let stopped = false;

  function setTimer(name, fn, ms) {
    clearTimer(name);
    timers[name] = clock.setTimer(() => {
      timers[name] = null;
      fn();
    }, ms);
  }

  function clearTimer(name) {
    if (timers[name] === null) return;
    clock.clearTimer(timers[name]);
    timers[name] = null;
  }

  // Cancel every timer and abandon the probe in flight.
  function halt() {
    for (const name of Object.keys(timers)) clearTimer(name);
    probe = null;
  }

  function detail() {
    const failure = lastReason === null ? null : describeFailure(lastReason, lastStatus, probeTimeoutMs);
    const seconds = waitMs / 1000;
    switch (phase) {
      case "ready":
        return "The server answered its readiness check.";
      case "unreachable": {
        const sent = `${attempts} ${attempts === 1 ? "check" : "checks"} sent`;
        const last = failure === null ? "" : ` The last finished check got ${failure}.`;
        return `No readiness check succeeded in ${seconds} seconds (${sent}).${last} Retry starts a new ${seconds}-second wait.`;
      }
      default:
        return failure === null
          ? "Checking whether the server is ready."
          : `The last check got ${failure}. Trying again every few seconds.`;
    }
  }

  function snapshot() {
    return Object.freeze({
      phase,
      text: CONNECTION_TEXT[phase],
      detail: detail(),
      label: CONNECTION_TEXT.label,
      canRetry: phase === "unreachable",
      elapsedMs: Math.max(0, (endedAt ?? now()) - waitStart),
      attempts,
      lastReason,
    });
  }

  function emit(type, status) {
    for (const fn of [...listeners[type]]) {
      try {
        fn(status);
      } catch (error) {
        console.error(error); // one failing listener must not stop the readiness loop
      }
    }
  }

  const publish = () => emit("status", snapshot());

  function sendProbe() {
    if (stopped || phase === "ready" || phase === "unreachable") return;
    probeCount += 1;
    const id = probeCount;
    probe = id;
    attempts += 1;
    let pending = null;
    try {
      pending = api.health({ timeoutMs: probeTimeoutMs });
    } catch {
      pending = null; // a throwing adapter counts as no reply
    }
    // api.js settles by timeoutMs on its own; this guard covers an api that never settles.
    setTimer("guard", () => settle(id, { ok: false, reason: "timeout" }), probeTimeoutMs);
    Promise.resolve(pending).then((result) => settle(id, result), () => settle(id, null));
  }

  function settle(id, result) {
    if (probe !== id) return;
    probe = null;
    clearTimer("guard");
    if (isReadyReply(result)) {
      halt(); // ready: no further probe, no keep-alive
      phase = "ready";
      endedAt = now();
      const status = snapshot();
      emit("status", status);
      emit("ready", status);
      return;
    }
    lastReason = reasonOf(result);
    lastStatus = isObject(result) && Number.isInteger(result.status) ? result.status : null;
    setTimer("retry", sendProbe, retryDelayMs);
    publish();
  }

  function giveUp() {
    halt();
    phase = "unreachable";
    endedAt = now();
    publish();
  }

  // A new wait: first probe now, waking text after wakingAfterMs, unreachable after waitMs.
  function beginWait() {
    halt();
    phase = "connecting";
    waitStart = now();
    endedAt = null;
    attempts = 0;
    lastReason = null;
    lastStatus = null;
    setTimer("deadline", giveUp, waitMs);
    setTimer("waking", () => {
      if (phase !== "connecting") return;
      phase = "waking";
      publish();
    }, wakingAfterMs);
    sendProbe();
    publish();
  }

  beginWait();

  return {
    isReady: () => phase === "ready",
    status: snapshot,
    on(type, fn) {
      if (!(type in listeners)) throw new TypeError(`unknown connection event: ${type}`);
      if (typeof fn !== "function") throw new TypeError("a connection listener must be a function");
      listeners[type].add(fn);
      if (type === "status" || phase === "ready") fn(snapshot());
      return () => listeners[type].delete(fn);
    },
    /** After the 90 s wait failed: start a new 90 s wait with a probe now. False otherwise. */
    retry() {
      if (stopped || phase !== "unreachable") return false;
      beginWait();
      return true;
    },
    /**
     * After ready: the host saw a later request fail in a way the story did not inject (never
     * for the Fault "after-writing" no-reply). Re-enters connecting and probes again; on the
     * next valid 200 the status is ready again and 'ready' fires again. False otherwise.
     */
    markLost() {
      if (stopped || phase !== "ready") return false;
      beginWait();
      return true;
    },
    /** Cancel every timer and ignore any probe in flight (page teardown, tests). */
    stop() {
      stopped = true;
      halt();
    },
  };
}
