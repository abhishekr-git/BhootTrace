// api.js: the Scene_Client's one adapter to the Desk_Server (task 7.3; design "Components and
// Interfaces", §8.2a, §13.3; Requirements 3.1, 6.6, 43.1, 43.2, 44.4, 62.16, 63.4).
//
// createApi({ base, fetch, timeoutMs, clock }) returns
//   { base, health({ timeoutMs }?), createScenario(kind), issueSlip(page),
//     checkIn({ page, slip, guest, fault }), carbon(page), trace(page), verify(page) }
// The contract is the one tests_js/support.mjs createFakeApi models for the Story_Director.
// Every method resolves, never rejects, to
//   { ok: true, status, body }   a 2xx Desk_Server reply whose JSON has the endpoint's shape
// or to { ok: false, reason, ... } with reason one of API_REASONS:
//   "no-reply"          no Desk_Server reply: a rejected fetch (network error, dropped
//                       connection, a CORS-less proxy 502, a redirect), a body that could not
//                       be read, or a 5xx the Desk_Server did not send (anything but an
//                       application/json object with a string "error", e.g. a proxy page)
//   "timeout"           no result within timeoutMs (20 s); the fetch is aborted
//   "http"              any other non-2xx JSON reply; carries status and body
//   "bad-json"          a 2xx or 4xx reply whose body is not JSON; carries status
//   "bad-shape"         a 2xx JSON reply of the wrong shape for the endpoint; carries status
//   "unknown-scenario"  a non-2xx JSON reply with code "unknown-scenario"; carries status, body
//
// Requests go only to base, the Desk_Server origin from config.js's BHOOTTRACE_API_BASE
// ("" is same origin). Every Slip_Issuer, Check_In, Carbon_Reader, Trace_Reader and
// Replay_Verifier request is a Scenario_Request and carries ?scenario=1; the Health_Check
// and the Scenario_Issuer do not. No credentials, no cache, JSON POST bodies.

export const REQUEST_TIMEOUT_MS = 20000;
export const API_REASONS = Object.freeze([
  "no-reply", "timeout", "http", "bad-json", "bad-shape", "unknown-scenario",
]);

const UNKNOWN_SCENARIO = "unknown-scenario";
const SCENARIO_PARAM = ["scenario", "1"];

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const isText = (value) => typeof value === "string" && value.length > 0;
const isRowList = (value) => Array.isArray(value) && value.every(isObject);

// The JSON each endpoint's 2xx reply must have; anything else is "bad-shape". The
// Story_Director checks the values against its own request (same page, same kind, …).
const SHAPES = {
  health: (body) => isObject(body) && body.ready === true,
  createScenario: (body) => isObject(body) && isText(body.page) && isText(body.kind),
  issueSlip: (body) => isObject(body) && isText(body.page) && isText(body.slip),
  checkIn: (body) => isObject(body) && Number.isInteger(body.receipt)
    && isText(body.page) && isText(body.slip) && isText(body.guest) && isText(body.saved_at),
  carbon: isRowList,
  trace: isRowList,
  verify: (body) => isObject(body) && typeof body.passed === "boolean",
};

const realClock = {
  setTimer: (fn, ms) => setTimeout(fn, ms),
  clearTimer: (id) => clearTimeout(id),
};

/**
 * The Desk_Server origin for a BHOOTTRACE_API_BASE value: "" (same origin) or an absolute
 * http(s) origin, with any trailing slashes dropped, so joining "/api/…" never gives "//".
 * Throws a TypeError for anything else (a path, query, fragment, credentials, other scheme).
 */
export function normaliseBase(base = "") {
  if (typeof base !== "string") throw new TypeError("BHOOTTRACE_API_BASE must be a string");
  const trimmed = base.trim();
  if (trimmed === "") return "";
  const invalid = () => new TypeError(
    `BHOOTTRACE_API_BASE must be "" or an http(s) origin such as "https://example.onrender.com", not ${JSON.stringify(base)}`);
  let url;
  try {
    url = new URL(trimmed);
  } catch {
    throw invalid();
  }
  const bare = !url.username && !url.password && /^\/*$/.test(url.pathname)
    && !trimmed.includes("?") && !trimmed.includes("#");
  if (!["http:", "https:"].includes(url.protocol) || !bare) throw invalid();
  return url.origin;
}

function checkTimeout(ms) {
  if (typeof ms !== "number" || !Number.isFinite(ms) || ms <= 0) {
    throw new RangeError(`timeoutMs must be a positive number of milliseconds, not ${ms}`);
  }
  return ms;
}

const noReply = () => ({ ok: false, reason: "no-reply" });

function parseJson(text) {
  try {
    return { value: JSON.parse(text) };
  } catch {
    return null;
  }
}

function isJsonType(contentType) {
  return (contentType ?? "").split(";")[0].trim().toLowerCase() === "application/json";
}

/** Map one HTTP response (status, Content-Type, body text) to the api.js result. */
function classify(endpoint, status, contentType, text) {
  const parsed = parseJson(text);
  // The Desk_Server sends every /api/* error as application/json {"error": "…"}; a 5xx
  // without that came from something in between (a proxy or gateway page): no reply.
  const fromDesk = isJsonType(contentType) && parsed !== null
    && isObject(parsed.value) && typeof parsed.value.error === "string";
  if (status >= 500 && !fromDesk) return noReply();
  if (parsed === null) return { ok: false, reason: "bad-json", status };
  const body = parsed.value;
  if (status >= 200 && status < 300) {
    return SHAPES[endpoint](body) ? { ok: true, status, body } : { ok: false, reason: "bad-shape", status };
  }
  if (isObject(body) && body.code === UNKNOWN_SCENARIO) {
    return { ok: false, reason: UNKNOWN_SCENARIO, status, body };
  }
  return { ok: false, reason: "http", status, body };
}

/**
 * Create the adapter. base defaults to window.BHOOTTRACE_API_BASE (config.js), fetch to the
 * global fetch, timeoutMs to 20 s for every request (health() may override it per call),
 * and clock ({ setTimer, clearTimer }) to setTimeout/clearTimeout.
 */
export function createApi({
  base = globalThis.BHOOTTRACE_API_BASE ?? "",
  fetch: fetchFn = globalThis.fetch?.bind(globalThis),
  timeoutMs = REQUEST_TIMEOUT_MS,
  clock = realClock,
} = {}) {
  const origin = normaliseBase(base);
  if (typeof fetchFn !== "function") throw new TypeError("createApi needs a fetch function");
  checkTimeout(timeoutMs);

  function urlFor(path, { page, scenario }) {
    const params = new URLSearchParams();
    // A non-string page is left out, so the Desk_Server rejects it with a 400.
    if (typeof page === "string") params.append("page", page);
    if (scenario) params.append(...SCENARIO_PARAM);
    const query = params.toString();
    return origin + path + (query ? `?${query}` : "");
  }

  async function exchange(endpoint, url, init) {
    let response;
    let text;
    try {
      response = await fetchFn(url, init);
      text = await response.text();
    } catch {
      return noReply(); // rejected fetch or a body cut off mid-read (an abort is settled first)
    }
    return classify(endpoint, response.status, response.headers.get("content-type"), text);
  }

  function send(endpoint, { path, page, scenario = false, json, ms = timeoutMs }) {
    const url = urlFor(path, { page, scenario });
    const controller = new AbortController();
    const init = {
      method: json === undefined ? "GET" : "POST",
      cache: "no-store",
      credentials: "omit",
      redirect: "error", // a redirect would send the request to another origin
      signal: controller.signal,
    };
    if (json !== undefined) {
      init.headers = { "Content-Type": "application/json" };
      init.body = JSON.stringify(json);
    }
    return new Promise((resolve) => {
      let settled = false;
      let timer = null;
      const finish = (result) => {
        if (settled) return;
        settled = true;
        if (timer !== null) clock.clearTimer(timer);
        resolve(result);
      };
      // The timeout settles the call even if the fetch ignores the abort signal.
      timer = clock.setTimer(() => {
        timer = null;
        finish({ ok: false, reason: "timeout" });
        controller.abort();
      }, ms);
      exchange(endpoint, url, init).then(finish, () => finish(noReply()));
    });
  }

  return {
    base: origin,
    /** Health_Check; options.timeoutMs shortens one probe (connection.js warm-up loop). */
    health: ({ timeoutMs: ms = timeoutMs } = {}) => send("health", { path: "/api/health", ms: checkTimeout(ms) }),
    createScenario: (kind) => send("createScenario", { path: "/api/scenarios", json: { kind } }),
    issueSlip: (page) => send("issueSlip", { path: "/api/slips", scenario: true, json: { page } }),
    checkIn(request) {
      const { page, slip, guest, fault } = request ?? {};
      return send("checkIn", { path: "/api/check-in", scenario: true, json: { page, slip, guest, fault } });
    },
    carbon: (page) => send("carbon", { path: "/api/carbon", page, scenario: true }),
    trace: (page) => send("trace", { path: "/api/trace", page, scenario: true }),
    verify: (page) => send("verify", { path: "/api/verify", page, scenario: true }),
  };
}
