// BhootTrace 1.0 — "The Guest Who Never Left": evidence predicates.
//
// The one place that decides whether the backend evidence for a Story_Event is
// present (Requirement 10.1, Table 3; design §8.6). Pure functions over
// Desk_Server bodies and api.js results. No DOM, WebGL or Web Audio, so Node
// can import this file and the Story_Director stays testable.
//
// Inputs
//   trace, carbon  a Trace_Reader or Carbon_Reader body (an array), or the api.js
//                  result carrying it ({ ok: true, status, body: [...] }). Any
//                  other value counts as a failed read.
//   reply          an api.js check-in result: { ok: true, status, body: Entry } or
//                  { ok: false, reason, status?, body? }.
//   verify         an api.js verify result, a bare Verification_Result, or
//                  null/undefined while the request is still pending.
//   { page }       optional last argument: the Page_Id the caller is working on.
//
// Page rule (Requirement 63.10). Receipts and Event_Ids are compared only within
// one Page_Id. Each predicate fixes one page (the `page` option, else the page
// of its first piece of evidence) and ignores Events and Entries on any other
// page. Pass `page` whenever a bare Receipt number is compared, so the Receipt's
// page is checked too.
//
// Missing rule (Requirement 18.5, 18.11). A predicate never invents an Event or
// a value. Every result has `ok` and a `missing` list naming each absent source;
// ids and Receipts in a result are values read from the bodies, or null.

import { T14_LABELS } from "./story-data.js";

const FAULT_AFTER = "after-writing";
const SAVED_KINDS = ["entry-created", "entry-reused"];

// The source of each T-14 label (Requirement 18.4), index for index with T14_LABELS.
const T14_SOURCES = [
  "check-in-received for the first Slip_Id",
  "entry-created for the first Slip_Id",
  "reply-withheld for the first attempt",
  "check-in-received for the second Slip_Id",
  "entry-created for the second Slip_Id",
  "two Entries in the Carbon_Reader read",
];

// --- small helpers ----------------------------------------------------------

/** The list inside a read, or null when the read failed or is not a list. */
function readList(input) {
  if (Array.isArray(input)) return input;
  if (input && input.ok === true && Array.isArray(input.body)) return input.body;
  return null;
}

const isReceipt = (value) => Number.isInteger(value);
const onPage = (list, page) => list.filter((item) => item && item.page === page);

/** True for an HTTP 200 api.js result whose body is an Entry with a Receipt. */
function isEntry200(reply) {
  return Boolean(reply && reply.ok === true && reply.status === 200
    && reply.body && typeof reply.body === "object" && isReceipt(reply.body.receipt));
}

// --- ACKNOWLEDGEMENT_LOST (Requirement 6.5, 6.7, 6.8) -----------------------

/**
 * Evidence that the latest `after-writing` Check_In for `slip` was committed and
 * its reply withheld on purpose: a `check-in-received` Event with Fault
 * `after-writing`, its `entry-created`/`entry-reused` outcome and a
 * `reply-withheld` Event, both carrying that Event's Event_Id as Request_Ref.
 *
 * Returns { ok, page, slip, guest, receipt, outcome, eventIds: { received,
 * outcome, withheld }, missing }. missing names: "trace-read",
 * "check-in-received", "entry-outcome", "reply-withheld".
 */
export function lostAckEvidence(trace, slip, { page = null } = {}) {
  const result = {
    ok: false, page, slip, guest: null, receipt: null, outcome: null,
    eventIds: { received: null, outcome: null, withheld: null }, missing: [],
  };
  const events = readList(trace);
  if (events === null) {
    result.missing.push("trace-read");
    return result;
  }
  const pool = page === null ? events : onPage(events, page);
  const received = pool.filter((event) => event.kind === "check-in-received"
    && event.slip === slip && event.fault === FAULT_AFTER).at(-1);
  if (!received) {
    // Without the attempt, no outcome or reply Event can be tied to it.
    result.missing.push("check-in-received", "entry-outcome", "reply-withheld");
    return result;
  }
  const same = onPage(pool, received.page);
  const outcome = same.find((event) => SAVED_KINDS.includes(event.kind)
    && event.request_ref === received.id);
  const withheld = same.find((event) => event.kind === "reply-withheld"
    && event.request_ref === received.id);
  if (!outcome) result.missing.push("entry-outcome");
  if (!withheld) result.missing.push("reply-withheld");
  return {
    ...result,
    ok: result.missing.length === 0,
    page: received.page,
    guest: received.guest ?? null,
    receipt: outcome && isReceipt(outcome.receipt) ? outcome.receipt : null,
    outcome: outcome ? outcome.kind : null,
    eventIds: { received: received.id, outcome: outcome ? outcome.id : null, withheld: withheld ? withheld.id : null },
  };
}

// --- CARBON_EVIDENCE_REVEALED (Requirement 16.2, 16.3) ----------------------

/**
 * Evidence that a Carbon_Reader read holds the Scenario_Session's first Entry:
 * an Entry with this Slip_Id and guest name.
 *
 * Returns { ok, page, slip, guest, receipt, entry, entries, missing }; entries
 * are the read's Entries on that page. missing names: "carbon-read", "first-entry".
 */
export function firstEntryInCarbon(carbon, slip, guest, { page = null } = {}) {
  const result = { ok: false, page, slip, guest, receipt: null, entry: null, entries: [], missing: [] };
  const rows = readList(carbon);
  if (rows === null) {
    result.missing.push("carbon-read");
    return result;
  }
  const pool = page === null ? rows : onPage(rows, page);
  const entry = pool.find((row) => row.slip === slip && row.guest === guest);
  const fixed = page ?? entry?.page ?? null;
  const entries = fixed === null ? [] : onPage(rows, fixed).map((row) => ({ ...row }));
  if (!entry) return { ...result, page: fixed, entries, missing: ["first-entry"] };
  return { ...result, ok: true, page: fixed, receipt: entry.receipt, entry: { ...entry }, entries };
}

// --- DUPLICATE_RECORD_CONFIRMED (Requirement 15.3, Table 3) -----------------

/**
 * Evidence of the duplicate: the Unsafe_Retry got HTTP 200 with a Receipt other
 * than the first Entry's, and a Carbon_Reader read of the same page shows the
 * first Entry and the retry's Entry with different Slip_Ids and the same guest.
 *
 * Returns { ok, page, firstReceipt, receipt, status, guest, slips, entries,
 * count, missing }; receipt is the retry's 200 Receipt, entries are
 * [first, second], count is the number of Entries on the page. missing names:
 * "retry-200", "different-receipt", "carbon-read", "first-entry",
 * "second-entry", "different-slips", "same-guest".
 */
export function duplicateEvidence(retryReply, firstReceipt, carbon, { page = null } = {}) {
  const missing = [];
  const replied = isEntry200(retryReply) && (page === null || retryReply.body.page === page);
  const receipt = replied ? retryReply.body.receipt : null;
  if (!replied) missing.push("retry-200");
  else if (receipt === firstReceipt) missing.push("different-receipt");

  const rows = readList(carbon);
  if (rows === null) missing.push("carbon-read");
  const fixed = page ?? (replied ? retryReply.body.page : null)
    ?? rows?.find((row) => row.receipt === firstReceipt)?.page ?? null;
  const pool = rows === null || fixed === null ? [] : onPage(rows, fixed);
  const first = isReceipt(firstReceipt) ? pool.find((row) => row.receipt === firstReceipt) : undefined;
  const second = receipt !== null && receipt !== firstReceipt
    ? pool.find((row) => row.receipt === receipt) : undefined;
  if (rows !== null) {
    if (!first) missing.push("first-entry");
    if (!second) missing.push("second-entry");
  }
  if (first && second) {
    if (first.slip === second.slip) missing.push("different-slips");
    if (first.guest !== second.guest) missing.push("same-guest");
  }
  const both = first && second ? [{ ...first }, { ...second }] : [];
  return {
    ok: missing.length === 0,
    page: fixed,
    firstReceipt: isReceipt(firstReceipt) ? firstReceipt : null,
    receipt,
    status: retryReply?.status ?? null,
    guest: both.length === 2 && first.guest === second.guest ? first.guest : null,
    slips: both.map((row) => row.slip),
    entries: both,
    count: rows === null || fixed === null ? null : pool.length,
    missing,
  };
}

// --- IDEMPOTENT_RETRY_CONFIRMED (Requirement 19.7, Table 3) -----------------

/**
 * Evidence that the Safe_Retry was recognised: HTTP 200 carrying the Receipt of
 * the Replay_Session's existing Entry (the Original_Receipt).
 *
 * Returns { ok, page, slip, guest, receipt, originalReceipt, status, missing };
 * receipt is the 200's Receipt. missing names: "retry-200", "original-receipt".
 */
export function idempotentRetryEvidence(reply, originalReceipt, { page = null } = {}) {
  const result = {
    ok: false, page, slip: null, guest: null, receipt: null,
    originalReceipt: isReceipt(originalReceipt) ? originalReceipt : null,
    status: reply?.status ?? null, missing: [],
  };
  if (!isEntry200(reply) || (page !== null && reply.body.page !== page)) {
    return { ...result, missing: ["retry-200"] };
  }
  const { body } = reply;
  const matched = isReceipt(originalReceipt) && body.receipt === originalReceipt;
  return {
    ...result,
    ok: matched,
    page: body.page ?? page,
    slip: body.slip ?? null,
    guest: body.guest ?? null,
    receipt: body.receipt,
    missing: matched ? [] : ["original-receipt"],
  };
}

// --- T-14 labels for Bhoot_Vision (Requirement 18.4, 18.5, 18.11) -----------

/**
 * The T-14 labels whose sources exist in the trace and carbon reads of one
 * page, in Event_Id order. DUPLICATE MANIFESTATION comes from the carbon read,
 * has no Event_Id and is placed last.
 *
 * Returns { ok, page, labels, missing }. Each label is { index, label, source,
 * eventId, slip, receipt } (index is its position in T14_LABELS); the carbon
 * label also has { slips, receipts, guest }. missing lists the label texts whose
 * source is absent, in T14_LABELS order.
 */
export function t14Labels(trace, carbon, firstSlip, secondSlip, { page = null } = {}) {
  const events = readList(trace);
  const rows = readList(carbon);
  const fixed = page ?? events?.[0]?.page ?? rows?.[0]?.page ?? null;
  const pool = events === null || fixed === null ? [] : onPage(events, fixed);
  const entries = rows === null || fixed === null ? [] : onPage(rows, fixed);
  // A second Slip_Id equal to the first names no new operation.
  const second = secondSlip !== firstSlip ? secondSlip : undefined;

  const find = (kind, slip) => (slip === undefined ? undefined
    : pool.find((event) => event.kind === kind && event.slip === slip));
  const firstReceived = find("check-in-received", firstSlip);
  const sources = [
    firstReceived,
    find("entry-created", firstSlip),
    firstReceived && pool.find((event) => event.kind === "reply-withheld"
      && event.request_ref === firstReceived.id),
    find("check-in-received", second),
    find("entry-created", second),
  ];
  const firstEntry = entries.find((row) => row.slip === firstSlip);
  const secondEntry = second === undefined ? undefined : entries.find((row) => row.slip === second);
  const duplicate = firstEntry && secondEntry && firstEntry.guest === secondEntry.guest;

  const labels = [];
  const missing = [];
  sources.forEach((event, index) => {
    if (!event) {
      missing.push(T14_LABELS[index]);
      return;
    }
    labels.push({
      index, label: T14_LABELS[index], source: T14_SOURCES[index],
      eventId: event.id, slip: event.slip ?? null, receipt: isReceipt(event.receipt) ? event.receipt : null,
    });
  });
  labels.sort((a, b) => a.eventId - b.eventId);
  if (duplicate) {
    labels.push({
      index: 5, label: T14_LABELS[5], source: T14_SOURCES[5], eventId: null, slip: null, receipt: null,
      slips: [firstEntry.slip, secondEntry.slip], receipts: [firstEntry.receipt, secondEntry.receipt],
      guest: firstEntry.guest,
    });
  } else {
    missing.push(T14_LABELS[5]);
  }
  return { ok: missing.length === 0, page: fixed, labels, missing };
}

// --- The Verified_Ending dual gate (Requirement 20.7–20.10, 8.6, 19.9) ------

// Safe_Retry outcome: "ok-original" (HTTP 200 carrying the Original_Receipt on
// this page), "ok-other" (HTTP 200 with another Receipt, another page or no
// Receipt), "http-error" (a non-200 reply) or "no-reply" (none, or a timeout).
function classifySafeRetry(reply, originalReceipt, page) {
  if (reply && reply.ok === true && reply.status === 200) {
    const body = reply.body && typeof reply.body === "object" ? reply.body : {};
    const receipt = isReceipt(body.receipt) ? body.receipt : null;
    const samePage = page === null || body.page === page;
    const base = { receipt, page: body.page ?? null, slip: body.slip ?? null };
    if (samePage && receipt !== null && isReceipt(originalReceipt) && receipt === originalReceipt) {
      return { ...base, outcome: "ok-original", reason: null };
    }
    return { ...base, outcome: "ok-other", reason: samePage ? "safe-retry-other-receipt" : "safe-retry-other-page" };
  }
  const none = { receipt: null, page: null, slip: null };
  if (reply && reply.reason === "unknown-scenario") return { ...none, outcome: "http-error", reason: "unknown-scenario" };
  if (reply && (reply.ok === true || reply.status != null)) return { ...none, outcome: "http-error", reason: "safe-retry-http-error" };
  return { ...none, outcome: "no-reply", reason: "safe-retry-no-reply" };
}

// Replay_Verifier outcome: "passed-original", "passed-other" (passed with
// another or no Receipt), "failed", "request-failed" (no usable result) or
// "pending" (null/undefined: no result yet).
function classifyVerify(input, originalReceipt) {
  if (input == null) return { outcome: "pending", reason: null, body: null };
  let body = input;
  if (typeof input.ok === "boolean") {
    if (input.ok !== true || input.status !== 200) {
      const reason = input.reason === "unknown-scenario" ? "unknown-scenario" : "verify-unavailable";
      return { outcome: "request-failed", reason, body: null };
    }
    body = input.body;
  }
  if (!body || typeof body !== "object" || typeof body.passed !== "boolean") {
    return { outcome: "request-failed", reason: "verify-unavailable", body: null };
  }
  if (!body.passed) return { outcome: "failed", reason: "verify-failed", body };
  const matched = isReceipt(body.receipt) && isReceipt(originalReceipt) && body.receipt === originalReceipt;
  return matched
    ? { outcome: "passed-original", reason: null, body }
    : { outcome: "passed-other", reason: "verify-receipt-mismatch", body };
}

/**
 * The dual gate for the Verified_Ending. "pass" only when (a) the Safe_Retry got
 * HTTP 200 carrying the Original_Receipt AND (b) the Replay_Verifier returned
 * passed with that same Receipt. A 200 alone holds the Held_Bell.
 *
 * Returns { ok, decision, route, event, reason, missing, safeRetry, verify,
 * page, slip, receipt, safeRetryReceipt, verifyReceipt, failing, counts, eventIds }:
 *   decision  "pass" | "hold" | "error"
 *   route     "REPAIR_VERIFIED"              pass
 *             "REPAIR_VERIFICATION_PENDING"  hold: keep the Held_Bell (Req 20.8)
 *             "REPAIR_VERIFICATION_FAILED"   the 200 is present but the verifier
 *                                            failed or was unavailable: show the
 *                                            failing condition, offer a rerun (Req 19.9, 20.8)
 *             "ERROR_RECOVERY"               a passed result with another Receipt,
 *                                            or no Safe_Retry 200 with the
 *                                            Original_Receipt (Req 20.9, Property 19),
 *                                            or unknown-scenario (Req 63.6)
 *   event     the Story_Event whose Table 3 / design §8.6 evidence is present:
 *             "REPAIR_VERIFICATION_PASSED", "REPAIR_VERIFICATION_FAILED" (any settled
 *             verifier outcome that is not a pass), or null (pending, or unknown-scenario,
 *             which starts no Table 3 effect, Req 63.11)
 *   reason    "verified", "verify-pending", "verify-failed", "verify-unavailable",
 *             "verify-receipt-mismatch", "safe-retry-other-receipt",
 *             "safe-retry-other-page", "safe-retry-http-error",
 *             "safe-retry-no-reply" or "unknown-scenario"
 *   missing   gate conditions not met: "safe-retry-200" (a), "verify-passed" (b)
 *   safeRetry "ok-original" | "ok-other" | "http-error" | "no-reply"
 *   verify    "passed-original" | "passed-other" | "failed" | "request-failed" | "pending"
 *   receipt   the Original_Receipt on a pass, else null; safeRetryReceipt and
 *             verifyReceipt are the values each body carried (or null)
 *   failing, counts, eventIds  copied from the Verification_Result when there is one
 *
 * The verify body carries no Page_Id; the caller must request it for the
 * Replay_Session's Page_Id. Pass { page } to check the Safe_Retry's page.
 *
 *   Safe_Retry \ verifier  passed+orig  passed+other  failed       request-failed  pending
 *   200 + Original_Receipt pass         ERROR_RECOV.  VERIF_FAILED VERIF_FAILED    hold
 *   200 + other Receipt    ERROR_RECOV. ERROR_RECOV.  ERROR_RECOV. ERROR_RECOV.    error
 *   HTTP error             ERROR_RECOV. ERROR_RECOV.  ERROR_RECOV. ERROR_RECOV.    error
 *   no reply               ERROR_RECOV. ERROR_RECOV.  ERROR_RECOV. ERROR_RECOV.    error
 */
export function verifiedEndingGate(safeRetry, verifyResult, originalReceipt, { page = null } = {}) {
  const retry = classifySafeRetry(safeRetry, originalReceipt, page);
  const check = classifyVerify(verifyResult, originalReceipt);
  const retryOk = retry.outcome === "ok-original";
  const verifyOk = check.outcome === "passed-original";

  let decision = "error";
  let route = "ERROR_RECOVERY";
  let event = check.outcome === "pending" ? null : "REPAIR_VERIFICATION_FAILED";
  let reason = retry.reason ?? check.reason;
  if (retryOk && verifyOk) {
    decision = "pass";
    route = "REPAIR_VERIFIED";
    event = "REPAIR_VERIFICATION_PASSED";
    reason = "verified";
  } else if (retry.reason === "unknown-scenario" || check.reason === "unknown-scenario") {
    event = null;
    reason = "unknown-scenario";
  } else if (retryOk && check.outcome === "pending") {
    decision = "hold";
    route = "REPAIR_VERIFICATION_PENDING";
    reason = "verify-pending";
  } else if (retryOk && (check.outcome === "failed" || check.outcome === "request-failed")) {
    route = "REPAIR_VERIFICATION_FAILED";
    reason = check.reason;
  }
  // Every other combination keeps decision "error", route ERROR_RECOVERY: a passed
  // result with another Receipt, or no Safe_Retry 200 with the Original_Receipt.

  const body = check.body;
  const missing = [];
  if (!retryOk) missing.push("safe-retry-200");
  if (!verifyOk) missing.push("verify-passed");
  return {
    ok: decision === "pass",
    decision,
    route,
    event,
    reason,
    missing,
    safeRetry: retry.outcome,
    verify: check.outcome,
    page: page ?? retry.page,
    slip: retry.slip ?? (body && typeof body.slip === "string" ? body.slip : null),
    receipt: decision === "pass" ? originalReceipt : null,
    safeRetryReceipt: retry.receipt,
    verifyReceipt: body && isReceipt(body.receipt) ? body.receipt : null,
    failing: body && Array.isArray(body.failing) ? [...body.failing] : [],
    counts: body && body.counts ? { ...body.counts } : null,
    eventIds: body && body.event_ids ? { ...body.event_ids } : null,
  };
}
