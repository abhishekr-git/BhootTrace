// BhootTrace 1.0 — "The Guest Who Never Left": the Story_Director.
//
// The narrative state machine (design §5, Requirement 9). It is pure: no DOM,
// WebGL or Web Audio, so Node can drive every transition (Requirement 9.3).
// Its `api` (the api.js contract) and `clock` ({ setTimer, clearTimer, now? })
// are injected, so tests pass the fakes from tests_js/support.mjs.
//
//   const director = createStoryDirector({ api, clock, settings });
//   director.on((message) => { ... });         // returns an unsubscribe function
//   director.dispatch({ type: "ENTER" });       // returns { accepted }
//   director.state                              // current Story_State name
//   director.context                            // a read-only snapshot (a copy)
//   director.records                            // every message so far, in order
//
// Rules this file keeps (design §5.3):
//   - Technical transitions fire only on backend evidence (evidence.js decides).
//     Timers only pace lines and pauses and guard requests (Requirement 9.4).
//   - An event the current state does not accept changes nothing and sends
//     nothing; dispatch returns { accepted: false } (Requirement 9.5).
//   - No Scenario_Issuer, Slip_Issuer or Check_In request before HEALTH_OK
//     (Requirement 62.7). The director never sends a Health_Check itself: the
//     host's connection.js waits out a cold start before HEALTH_OK arrives, so
//     no request timer here ever runs against the warm-up (Requirement 62.11).
//   - One request at a time; while it is pending every interaction is disabled
//     (Requirement 25.4). A request with no result after 20 s, or an
//     unexpected status, body or shape, enters ERROR_RECOVERY with exactly one
//     recovery action (Requirement 43.1–43.3).
//   - Evidence and animation handshake: evidence that arrives first waits for
//     ANIMATION_DONE or SKIP; an animation that finishes first gets a
//     "waiting" presentation message (Requirement 9.6, 9.7).
//   - Settings (reducedMotion, muted, skipAnimations, preset) are stored for
//     views to read back and are never read by a transition or a request
//     (Requirement 9.8).
//
// Messages sent to listeners and kept in `records` (each has seq, at, type):
//   state         { state, from, objective, tension, camera, lighting, interactions, error }
//   interactions  { state, interactions }   availability changed inside a state
//   story-event   { name, state, session, page, slip, receipt, eventIds, reconstruction, ... } (Table 3)
//   line          { id, kind, text, parts, delivery, medium, holdMs, state, skipped? }  skipped:
//                 true for a line cut by SKIP_RECORDING: Subtitle and Accessible_Layer text only,
//                 no audio and holdMs 0 (Requirement 12.3, 22.5)
//   objective     { id, text, state }       an Objective shown after state entry
//   presentation  { phase: "start" | "waiting", name, state, detail? }  detail carries the
//                 backend values the presentation shows (a T-14 label, the Held_Bell, counts)
//   request       { phase: "sent" | "settled" | "blocked", method, page, slip, fault, kind, ... }
//   session       { session, page }         a Scenario_Issuer Page_Id was issued
//   slip          { session, page, slip }   a Slip_Issuer Slip_Id was issued
//   health        { ok: true }              the readiness gate opened
//   internal-error, listener-error          a bug, never part of the story
//
// Branches (task 5.5, Requirements 15, 16, 17.2, 22.3):
//   4A  RETRY_DECISION -T-09-> UNSAFE_RETRY_PENDING (new Slip_Id on the incident
//       page, send-receipt) -> DUPLICATE_CONFIRMED -> APPARITION_MANIFESTED
//       -> BHOOT_VISION_READY
//   4B  RETRY_DECISION -T-10-> carbon read of the incident page -> CARBON_EVIDENCE
//       -> RECONSTRUCTION_READY -T-12-> UNSAFE_RETRY_PENDING on a new
//       reconstruction page (after-writing, lost acknowledgement, then a new
//       Slip_Id with send-receipt) -> DUPLICATE_CONFIRMED (reconstruction: true)
//       -> the same states as 4A. After its carbon read the incident page gets
//       no further request; its single-Entry result stays in
//       context.sessions.incident.carbonRead for Bhoot_Vision and the Case_Report.
//   context.duplicate names the page, Slip_Ids, Receipts and both Entries of the
//   duplicate. They stay as history: nothing here describes them as deleted.
//
// Bhoot_Vision and the ending (task 5.6, Requirements 18–21, 63):
//   BHOOT_VISION_READY -T-13-> trace and carbon reads of the duplicate page
//       -> BHOOT_VISION_ACTIVATED (with the full ordered Event list) -> REALITY_REVEAL:
//       the t14Labels labels one by one ("t14-label" presentations); a missing
//       source -> ERROR_RECOVERY (RETRY_READ), never a placeholder; then D-06, D-07
//       -> ROOT_CAUSE_DISCOVERED -> REPAIR_DECISION (D-08).
//   REPAIR_DECISION -T-15-> warning and D-09, no request, both choices stay.
//   REPAIR_DECISION -T-16-> REPAIR_SELECTED, D-10, T-17 -> SAFE_REPLAY_PENDING: a new
//       replay page and Slip_Id, after-writing (SAFE_REPLAY_STARTED, T-18), lost
//       acknowledgement, then the Safe_Retry with the same Slip_Id and guest
//       -> IDEMPOTENT_RETRY_CONFIRMED on a 200 with the Original_Receipt
//       -> REPAIR_VERIFICATION_PENDING ("held-bell" presentation) -> verify
//       -> verifiedEndingGate (the dual gate):
//          pass                        REPAIR_VERIFICATION_PASSED -> REPAIR_VERIFIED
//                                      -> EXORCISM (D-11, D-12, T-01, T-19, T-20)
//                                      -> CASE_COMPLETED -> CASE_COMPLETE
//          REPAIR_VERIFICATION_FAILED  emit it, then ERROR_RECOVERY with RERUN_REPLAY
//          ERROR_RECOVERY              no Table 3 event (Requirement 43.8)
//   CASE_COMPLETE -REPLAY-> a new playthrough on new pages (Requirement 3.5).
//   context.replay holds the replay page, Slip_Id, Original_Receipt, the Safe_Retry
//   reply and the Verification_Result; context.vision the lens reads.
//
// Extending: add the state to MACHINE (enter, on, available, ready), its flow
// as an async function over `d`, a RESTART_STATES entry for a new session
// kind, a RECOVERY_HANDLERS entry for a new recovery action, and a
// READ_RETRIES entry for a read that RETRY_READ may repeat.

import {
  CUE_SHEET, DELIVERY, NEEDS_ACK_LINES, OBJECTIVES, PACED_EVENTS, PACED_INTERACTIONS, PACED_PERSIST_LINES, RECOVERY_ACTIONS, SCRIPT_LINES,
  STATE_DEFINITIONS,
} from "./story-data.js";
import {
  duplicateEvidence, firstEntryInCarbon, idempotentRetryEvidence, lostAckEvidence, t14Labels, verifiedEndingGate,
} from "./evidence.js";

// --- constants --------------------------------------------------------------

export const REQUEST_TIMEOUT_MS = 20000; // Requirement 43.1
// T-08 follows T-07 after 1–3 s (Requirement 14.2) and after at least 1.5 s of
// Intentional_Silence (design §7.1, S-SILENCE).
export const T08_DELAY_MS = 2000;
export const DEFAULT_GUEST = "Kiro";
export const GUEST_MAX_CHARS = 80;
export const FAULT_AFTER = "after-writing";
export const FAULT_SEND = "send-receipt";

const cueDelayMs = (id) => Math.round(CUE_SHEET.find((cue) => cue.id === id).trigger.delaySeconds * 1000);
// The 0.4 s beats between D-01 and D-02, and between D-11 and D-12 (design §7.1, V-D02, V-D12).
const BEAT_BEFORE_D02_MS = cueDelayMs("V-D02");
const BEAT_BEFORE_D12_MS = cueDelayMs("V-D12");

/** The Reading_Estimate rule: words / 4 per second, plus 1 s to find the text. */
const readingMs = (text) => Math.round((text.split(/\s+/).filter(Boolean).length / 4 + 1) * 1000);

// T-11 stays on screen for its Reading_Estimate before BHOOT_VISION_READY (Requirement 17.2).
export const T11_HOLD_MS = readingMs(SCRIPT_LINES["T-11"].text);
// The reconstruction's silent bell: at least the 1.5 s of S-SILENCE before the
// Unsafe_Retry is signed (design §7.1).
export const RECONSTRUCTION_SILENCE_MS = 1500;
// One-line label beside T-12 (Requirement 16.4) and the label on the
// reconstruction's guestbook evidence and Apparition (Requirement 16.6). The
// spec fixes their meaning, not their wording.
export const RECONSTRUCTION_NOTE = "A controlled replay of the previous mistake, on separate records.";
export const RECONSTRUCTION_LABEL = "RECONSTRUCTION ON SEPARATE RECORDS";
const INTERACTION_NOTES = { CHOOSE_RECONSTRUCT: RECONSTRUCTION_NOTE };
// ROOT_CAUSE_DISCOVERED: a 1 s beat, the camera looks to the slips (design §4.2).
export const ROOT_CAUSE_BEAT_MS = 1000;
// The replay's silent bell after its lost acknowledgement, before the Safe_Retry
// is signed: at least the 1.5 s of S-SILENCE (design §7.1).
export const REPLAY_SILENCE_MS = 1500;
// EXORCISM: D-11, the beat, D-12, then T-01, T-19 and T-20 (Requirement 21.1).
const EXORCISM_LINES = ["D-11", { pauseMs: BEAT_BEFORE_D12_MS }, "D-12", "T-01", "T-19", "T-20"];
// context.eventIds keys of the T-14 labels with an Event_Id, index for index with T14_LABELS.
const T14_EVENT_KEYS = ["firstReceived", "firstOutcome", "firstWithheld", "secondReceived", "secondOutcome"];

// Events the host sends; player events are the interaction events of story-data.js.
export const HOST_EVENTS = Object.freeze(["ASSETS_READY", "HEALTH_OK", "ANIMATION_DONE", "SKIP", "LINE_DONE"]);
export const PLAYER_EVENTS = Object.freeze([
  ...new Set([
    ...Object.values(STATE_DEFINITIONS).flatMap((def) => def.interactions.map((item) => item.event)),
    ...PACED_EVENTS, // offered and accepted only when settings.playerPaced is true
  ]),
]);

// ERROR_RECOVERY reasons. The first six come from api.js; the rest are decided here.
export const FAILURE_REASONS = Object.freeze([
  "no-reply", "timeout", "http", "bad-json", "bad-shape", "unknown-scenario",
  "unexpected-reply", "missing-reply-withheld", "missing-first-entry", "missing-duplicate",
  "missing-t14-source", "receipt-mismatch", "verify-failed", "verify-receipt-mismatch", "internal",
]);

// Plain-language text for each failing Replay_Verifier condition (Requirement 8.2, 8.3, 19.9).
const VERIFY_CONDITION_TEXT = {
  a: "the replay page does not show exactly two check-ins that both use the original slip and guest name, the first with the lost confirmation",
  b: "the guesthouse server did not save the first check-in and then recognise the retry as the same operation with the same receipt",
  c: "the event trace does not show the first confirmation withheld and a reply with that receipt sent for the retry",
  d: "the replay page does not hold exactly one entry with the original slip and receipt",
  e: "the saved entry's receipt does not match the operation's receipt",
  read: "the verifier could not read the replay page's records",
};
const API_REASONS = FAILURE_REASONS.slice(0, 6);

// What each request is called in an ERROR_RECOVERY message (Requirement 43.3).
const REQUEST_NAMES = {
  createScenario: "Opening a new guestbook page",
  issueSlip: "Issuing a registration slip",
  checkIn: "The check-in",
  carbon: "Reading the carbon copy",
  trace: "Reading the event trace",
  verify: "Verifying the repair",
};

// The body each successful request must carry; anything else is "bad-shape".
const isText = (value) => typeof value === "string" && value.length > 0;
const SHAPES = {
  createScenario: (body, kind) => Boolean(body) && isText(body.page) && body.kind === kind,
  issueSlip: (body, page) => Boolean(body) && body.page === page && isText(body.slip) && body.slip.length <= 12,
  checkIn: (body, request) => Boolean(body) && body.page === request.page && body.slip === request.slip
    && Number.isInteger(body.receipt),
  trace: (body) => Array.isArray(body)
    && body.every((event) => event && Number.isInteger(event.id) && typeof event.kind === "string"),
  carbon: (body) => Array.isArray(body)
    && body.every((entry) => entry && Number.isInteger(entry.receipt) && typeof entry.slip === "string"),
  verify: (body) => Boolean(body) && typeof body.passed === "boolean",
};

// --- small pure helpers -----------------------------------------------------

/** Guest_Name normalisation carried over from scene.js (Requirement 2.2, 13.2). */
export function normaliseGuest(raw) {
  const trimmed = String(raw == null ? "" : raw).trim();
  return Array.from(trimmed).slice(0, GUEST_MAX_CHARS).join("") || DEFAULT_GUEST;
}

function deepFreeze(value) {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.keys(value)) deepFreeze(value[key]);
  }
  return value;
}

function objectiveOf(id) {
  return id ? { id, text: OBJECTIVES[id].text } : null;
}

/** Hold time of a line: its Table 8 Speech_Estimate or Reading_Estimate, else 0. */
function holdMs(id) {
  const row = DELIVERY[id];
  if (!row) return 0;
  const seconds = row.delivery === "Spoken" ? row.breakBefore + row.speechEstimate : row.readingEstimate;
  return Math.round(seconds * 1000);
}

function describeRequest(method, arg) {
  const base = { method, kind: null, page: null, slip: null, fault: null, guest: null };
  if (method === "createScenario") return { ...base, kind: arg };
  if (method === "checkIn") {
    return { ...base, page: arg?.page ?? null, slip: arg?.slip ?? null, fault: arg?.fault ?? null, guest: arg?.guest ?? null };
  }
  return { ...base, page: typeof arg === "string" ? arg : null };
}

function asResult(raw) {
  return raw && typeof raw === "object" && typeof raw.ok === "boolean" ? raw : { ok: false, reason: "bad-shape" };
}

function reasonOf(result) {
  if (result.body && result.body.code === "unknown-scenario") return "unknown-scenario";
  return API_REASONS.includes(result.reason) ? result.reason : "bad-shape";
}

/** The reason a request failed, or null when it returned the expected 200 body. */
function problemOf(method, arg, result) {
  if (!result.ok) return reasonOf(result);
  if (result.status !== 200) return "http";
  return SHAPES[method](result.body, arg) ? null : "bad-shape";
}

/** A plain-language message naming what failed (Requirement 43.3, 5.6). */
function failureMessage({ reason, method, fault, status, serverMessage, missing = [] }) {
  if (reason === "unknown-scenario") return RECOVERY_ACTIONS.NEW_NIGHT.message;
  const what = REQUEST_NAMES[method] ?? "A request to the guesthouse server";
  let text;
  switch (reason) {
    case "no-reply":
      text = fault === FAULT_SEND
        ? `${what} got no reply from the guesthouse server, so it is not known whether it was saved.`
        : `${what} got no reply from the guesthouse server.`;
      break;
    case "timeout":
      text = `${what} had no result after ${REQUEST_TIMEOUT_MS / 1000} seconds.`;
      break;
    case "http":
      text = `${what} failed with HTTP ${status ?? "error"}.`
        + (serverMessage ? ` The server said: "${serverMessage}"` : "");
      break;
    case "bad-json":
      text = `${what} got a reply that is not valid JSON.`;
      break;
    case "unexpected-reply":
      text = `${what} got a reply, but the guesthouse server should have withheld it.`;
      break;
    case "missing-reply-withheld":
      text = "The event trace does not show the withheld reply for this check-in, so the lost confirmation is not confirmed.";
      break;
    case "missing-first-entry":
      text = "The carbon copy does not show the first signature with this slip and guest name, so the first check-in is not confirmed.";
      break;
    case "missing-duplicate":
      text = "The second check-in and the carbon copy do not show two entries with different slips for the same guest, so the duplicate is not confirmed.";
      break;
    case "missing-t14-source":
      text = `The event trace and carbon copy of the duplicate page do not show the source of ${missing.join(", ")}, so only the labels with a source are shown.`;
      break;
    case "receipt-mismatch":
      text = "The repaired retry got a reply that does not carry the original receipt, so the repair is not confirmed.";
      break;
    case "verify-failed":
      text = `The repaired replay was not verified: ${missing.map((name) => VERIFY_CONDITION_TEXT[name] ?? `condition ${name} failed`).join("; ")}.`;
      break;
    case "verify-receipt-mismatch":
      text = "The verifier passed the replay with a receipt other than the one the repaired retry received, so the repair is not confirmed.";
      break;
    case "internal":
      text = "The story director hit an internal error.";
      break;
    default:
      text = `${what} got a reply in an unexpected format.`;
  }
  return `${text} This is a real error, not part of the story.`;
}

function createContext(playthrough, healthy, retiredPages) {
  return {
    playthrough,
    healthy,             // a Health_Check of this page load returned 200 (HEALTH_OK)
    guest: DEFAULT_GUEST,
    sessions: {},        // kind -> session; see openSession
    retiredPages,        // Page_Ids that get no further request (Requirement 63.8)
    pending: null,       // the one request in flight
    presentation: null,  // { name, done, then } for the ANIMATION_DONE/SKIP handshake
    lines: null,         // the line sequence being paced
    error: null,         // the ERROR_RECOVERY description
    branch: null,        // "4A" after T-09, "4B" after T-10
    duplicate: null,     // the confirmed duplicate; see confirmDuplicate
    cause: null,         // set once the player points at the second slip; see chooseCause
    vision: null,        // the Bhoot_Vision reads of the duplicate page; see readLens
    repair: null,        // REPAIR_DECISION choices: { wrongChoices, selected }
    replay: null,        // the Replay_Session and its verification; see safeReplay
    gate: null,          // player-paced only: "inspect" | "inspected", the wait the state is in
  };
}

// --- shared flows (async functions over the director handle `d`) -----------

/** Ask the Scenario_Issuer for a new page of `kind` (Requirement 3.1). */
async function openSession(d, kind) {
  const body = await d.call("createScenario", kind, { session: kind });
  if (!body) return null;
  const session = {
    kind, page: body.page, guest: d.ctx.guest, slips: [], checkIns: 0, attempts: [],
    firstSlip: null, firstReceipt: null, lostAck: null,
    carbonRead: null, // 4B: the incident page's Carbon_Reader result (Requirement 16.7)
  };
  d.ctx.sessions[kind] = session;
  d.emit("session", { session: kind, page: session.page });
  return session;
}

/** Ask the Slip_Issuer for a new Slip_Id on the session's page (Requirement 4.4). */
async function issueSlip(d, session) {
  const body = await d.call("issueSlip", session.page, { session });
  if (!body) return null;
  if (session.slips.includes(body.slip)) {
    // The Desk_Server promises distinct Slip_Ids per page (Requirement 4.5).
    d.fail({ reason: "bad-shape", method: "issueSlip", arg: session.page, session });
    return null;
  }
  session.slips.push(body.slip);
  d.emit("slip", { session: session.kind, page: session.page, slip: body.slip });
  d.refresh();
  return body.slip;
}

/**
 * Send a Check_In for `slip`. Fault after-writing on the session's first
 * Check_In, send-receipt on every later one (Requirement 6.4). Emits `event`
 * (a Table 3 "a Check_In was sent" event, with `extra` fields) once the
 * request is sent. Returns { promise, request } or null when it was blocked.
 */
function checkIn(d, session, slip, { event = null, extra = {} } = {}) {
  const fault = session.checkIns === 0 ? FAULT_AFTER : FAULT_SEND;
  const request = { page: session.page, slip, guest: session.guest, fault };
  const promise = d.send("checkIn", request);
  if (!promise) return null;
  session.checkIns += 1;
  session.attempts.push({ slip, fault });
  if (event) d.storyEvent(event, { session, slip, guest: session.guest, fault, ...extra });
  return { promise, request };
}

/**
 * Confirm a Lost_Acknowledgement for an after-writing attempt (Requirement 6.5–6.8):
 * only "no reply" leads to a trace read, and only lostAckEvidence decides.
 * Returns the evidence, or null after entering ERROR_RECOVERY.
 */
async function confirmLostAcknowledgement(d, session, attempt) {
  const { request } = attempt;
  const result = await attempt.promise;
  if (result === null) return null;
  if (result.ok) return d.fail({ reason: "unexpected-reply", result, method: "checkIn", arg: request, session });
  const reason = reasonOf(result);
  if (reason !== "no-reply") return d.fail({ reason, result, method: "checkIn", arg: request, session });
  const trace = await d.call("trace", session.page, { session });
  if (!trace) return null;
  const evidence = lostAckEvidence(trace, request.slip, { page: session.page });
  if (!evidence.ok) {
    return d.fail({ reason: "missing-reply-withheld", method: "checkIn", arg: request, session, missing: evidence.missing });
  }
  session.lostAck = evidence;
  if (session.firstSlip === null) {
    session.firstSlip = request.slip;
    session.firstReceipt = evidence.receipt;
  }
  return evidence;
}

// --- incident path flows ----------------------------------------------------

/** CHECK_IN_READY: issue the incident page and its first Slip_Id once ready. */
async function prepareIncident(d) {
  if (d.ctx.pending || d.ctx.sessions.incident) return;
  const session = await openSession(d, "incident");
  if (session) await issueSlip(d, session);
}

function selectSlip(d, event) {
  const session = d.ctx.sessions.incident;
  if (!session || session.slips.length === 0 || session.checkIns > 0) return false;
  d.ctx.guest = normaliseGuest(event.guest);
  session.guest = d.ctx.guest;
  d.enter("CHECK_IN_PENDING");
  return true;
}

/** CHECK_IN_PENDING: first Check_In, trace read, then ACKNOWLEDGEMENT_LOST (Requirement 13.3, 14.1). */
async function incidentCheckIn(d) {
  const session = d.ctx.sessions.incident;
  const attempt = checkIn(d, session, session.slips[0], { event: "CHECK_IN_REQUESTED" });
  d.present("signing");
  if (!attempt) return;
  const evidence = await confirmLostAcknowledgement(d, session, attempt);
  if (!evidence) return;
  d.whenPresented(() => {
    announceLostAck(d, session, evidence);
    d.enter("ACKNOWLEDGEMENT_LOST");
  });
}

/** DATABASE_COMMITTED (from the trace's entry-created) and ACKNOWLEDGEMENT_LOST for a session. */
function announceLostAck(d, session, evidence) {
  const backed = { session, slip: evidence.slip, receipt: evidence.receipt, guest: evidence.guest };
  if (evidence.outcome === "entry-created") {
    d.storyEvent("DATABASE_COMMITTED", { ...backed, eventIds: { outcome: evidence.eventIds.outcome }, source: "trace" });
  }
  d.storyEvent("ACKNOWLEDGEMENT_LOST", { ...backed, eventIds: evidence.eventIds, fault: FAULT_AFTER, outcome: evidence.outcome });
}

function showNote(d) {
  d.say("T-05");
  d.showObjective("O-01"); // Requirement 12.4
  d.present("note", () => d.enter("CHECK_IN_READY")); // Requirement 12.5
}

const presentationEvent = (d, event) => d.presentationDone(event.name);

/** ARRIVAL, player-paced: the player lifts the receiver, then the warning plays. */
function pickUpReceiver(d) {
  d.storyEvent("RECEIVER_LIFTED");
  d.enter("WARNING");
}

/** SKIP ends the current line hold first, then the current presentation. */
const skipEvent = (d, event) => d.skipLine() || presentationEvent(d, event);

/**
 * Start presentation `name` (the non-verbal carrier) and then the line
 * sequence; `next` runs once both are done (Requirement 9.6, 61.5, 61.8).
 */
function presentWithLines(d, name, items, next, detail = null) {
  let left = 2;
  const done = () => {
    left -= 1;
    if (left === 0) next();
  };
  d.present(name, done, detail);
  d.playLines(items, done);
}

const lineEvent = (d, event) => d.lineDone(event.id);

// Player-paced mode only: a handler that does not exist in the default timed mode.
const pacedOnly = (handler) => (d, event) => (d.paced ? handler(d, event) : false);
const pacedLineEvent = pacedOnly(lineEvent);

// --- branch 4A and 4B flows (Requirements 15, 16, 17.2) ---------------------

/** RETRY_DECISION, T-09: the Unsafe_Retry on the incident page (Requirement 15.1). */
function chooseNewSlip(d) {
  if (!d.ctx.sessions.incident?.lostAck) return false;
  d.ctx.branch = "4A";
  d.enter("UNSAFE_RETRY_PENDING");
  return true;
}

/** RETRY_DECISION, T-10: read the incident page's carbon (Requirement 16.1). */
function chooseCarbon(d) {
  if (!d.ctx.sessions.incident?.lostAck) return false;
  d.ctx.branch = "4B";
  d.run(readIncidentCarbon);
  return true;
}

/**
 * The incident carbon read. CARBON_EVIDENCE only when firstEntryInCarbon finds
 * the first Entry (Requirement 16.2, 16.3). A failed read can be repeated
 * (RETRY_READ); a read without the first Entry restarts the incident.
 */
async function readIncidentCarbon(d) {
  const session = d.ctx.sessions.incident;
  const carbon = await d.call("carbon", session.page, { session });
  if (!carbon) return;
  const evidence = firstEntryInCarbon(carbon, session.firstSlip, session.guest, { page: session.page });
  if (!evidence.ok) {
    d.fail({
      reason: "missing-first-entry", method: "carbon", arg: session.page, session,
      missing: evidence.missing, action: "RESTART_SESSION",
    });
    return;
  }
  const { entry, entries } = evidence;
  // Kept for the Bhoot_Vision and Case_Report comparison (Requirement 16.7).
  session.carbonRead = {
    page: session.page, slip: entry.slip, receipt: entry.receipt, guest: entry.guest,
    savedAt: entry.saved_at ?? null, count: entries.length, entries,
  };
  d.storyEvent("CARBON_EVIDENCE_REVEALED", {
    session, slip: entry.slip, receipt: entry.receipt, guest: entry.guest,
    savedAt: entry.saved_at ?? null, count: entries.length, entries, source: "carbon",
  });
  d.enter("CARBON_EVIDENCE");
}

/** RECONSTRUCTION_READY, T-12: start the Reconstruction_Session (Requirement 16.5). */
function chooseReconstruct(d) {
  if (!d.ctx.sessions.incident?.carbonRead || d.ctx.sessions.reconstruction) return false;
  d.enter("UNSAFE_RETRY_PENDING");
  return true;
}

/** UNSAFE_RETRY_PENDING: 4A retries on the incident page; 4B runs the reconstruction. */
function startUnsafeRetry(d) {
  if (d.ctx.branch === "4B") return reconstruct(d);
  return unsafeRetry(d, d.ctx.sessions.incident);
}

/**
 * 4B: a new reconstruction page, its after-writing Check_In and lost
 * acknowledgement, a silent beat, then the Unsafe_Retry on that page.
 */
async function reconstruct(d) {
  const session = await openSession(d, "reconstruction");
  if (!session) return;
  const slip = await issueSlip(d, session);
  if (!slip) return;
  const attempt = checkIn(d, session, slip, { event: "CHECK_IN_REQUESTED" });
  d.present("signing");
  if (!attempt) return;
  const evidence = await confirmLostAcknowledgement(d, session, attempt);
  if (!evidence) return;
  d.whenPresented(() => {
    announceLostAck(d, session, evidence); // Requirement 16.5: ACKNOWLEDGEMENT_LOST for this Page_Id
    d.after(RECONSTRUCTION_SILENCE_MS, () => d.run((handle) => unsafeRetry(handle, session)));
  });
}

/**
 * The Unsafe_Retry: a new Slip_Issuer Slip_Id on the session's page, the same
 * guest, Fault send-receipt (Requirement 15.1, 16.5); then a carbon read, and
 * DUPLICATE_CONFIRMED only when duplicateEvidence holds (Requirement 15.3).
 */
async function unsafeRetry(d, session) {
  const slip = await issueSlip(d, session);
  if (!slip) return;
  const attempt = checkIn(d, session, slip, {
    event: "UNSAFE_RETRY_REQUESTED", extra: { firstSlip: session.firstSlip },
  });
  d.present("signing");
  if (!attempt) return;
  const result = await attempt.promise;
  if (result === null) return;
  const problem = problemOf("checkIn", attempt.request, result);
  if (problem) {
    // HTTP 409 carries the Desk_Server's message into ERROR_RECOVERY (Requirement 5.6).
    d.fail({ reason: problem, result, method: "checkIn", arg: attempt.request, session });
    return;
  }
  const carbon = await d.call("carbon", session.page, { session });
  if (!carbon) return;
  const evidence = duplicateEvidence(result, session.firstReceipt, carbon, { page: session.page });
  if (!evidence.ok) {
    d.fail({ reason: "missing-duplicate", method: "carbon", arg: session.page, session, missing: evidence.missing });
    return;
  }
  d.whenPresented(() => confirmDuplicate(d, session, evidence));
}

/** DUPLICATE_RECORD_CONFIRMED with both Entries, then DUPLICATE_CONFIRMED (Requirement 15.3, 16.6). */
function confirmDuplicate(d, session, evidence) {
  const [first, second] = evidence.entries;
  const reconstruction = session.kind === "reconstruction";
  const ids = session.lostAck.eventIds; // the first attempt, from the trace read
  const backed = {
    slips: [first.slip, second.slip],
    receipts: [first.receipt, second.receipt],
    savedAt: [first.saved_at ?? null, second.saved_at ?? null],
    guest: evidence.guest,
    label: reconstruction ? RECONSTRUCTION_LABEL : null,
  };
  const eventIds = { firstReceived: ids.received, firstOutcome: ids.outcome, firstWithheld: ids.withheld };
  const record = d.storyEvent("DUPLICATE_RECORD_CONFIRMED", {
    session, slip: second.slip, receipt: second.receipt, eventIds, ...backed,
    status: evidence.status, count: evidence.count, entries: evidence.entries,
  });
  d.ctx.duplicate = {
    session: session.kind, page: session.page, reconstruction, ...backed,
    count: evidence.count, entries: evidence.entries, eventIds, confirmedSeq: record?.seq ?? null,
  };
  d.enter("DUPLICATE_CONFIRMED");
}

/** After the DUPLICATE_CONFIRMED presentation and D-03: APPARITION_MANIFESTED (Requirement 15.4). */
function manifest(d) {
  const duplicate = d.ctx.duplicate;
  d.storyEvent("APPARITION_MANIFESTED", {
    session: d.ctx.sessions[duplicate.session],
    slip: duplicate.slips[1], receipt: duplicate.receipts[1], // linked to the second Entry (Requirement 17.1)
    slips: duplicate.slips, receipts: duplicate.receipts, guest: duplicate.guest, label: duplicate.label,
    cause: { event: "DUPLICATE_RECORD_CONFIRMED", seq: duplicate.confirmedSeq },
  });
  d.enter("APPARITION_MANIFESTED");
}

/** Player-paced: the apparition stands in the mirror; the player decides when to look at it. */
function awaitInspection(d) {
  d.ctx.gate = "inspect";
  d.showObjective("O-APPARITION");
  d.refresh();
}

/** INSPECT_APPARITION: APPARITION_INSPECTED with the second Entry's values, the written line A-01, then the lens. */
function inspectApparition(d) {
  const duplicate = d.ctx.duplicate;
  if (!duplicate || d.ctx.gate !== "inspect") return false;
  d.ctx.gate = "inspected";
  d.storyEvent("APPARITION_INSPECTED", {
    session: d.ctx.sessions[duplicate.session],
    slip: duplicate.slips[1], receipt: duplicate.receipts[1], guest: duplicate.guest, label: duplicate.label,
  });
  d.refresh();
  d.playLines(["A-01"], () => d.enter("BHOOT_VISION_READY"));
  return true;
}

/**
 * The duplicate page's two Entries as historical evidence. The Desk_Server offers
 * no delete (Requirement 3.6), so they stay stored (Requirement 19.5, 20.5, 21.6).
 */
function historyOf(d) {
  const duplicate = d.ctx.duplicate;
  if (!duplicate) return null;
  const { page, session, reconstruction, slips, receipts, guest, count, entries } = duplicate;
  return { page, session, reconstruction, slips, receipts, guest, count, entries, stillStored: true };
}

/** Verification_Result Event_Id keys (first_received, …) as story-event keys (firstReceived, …). */
function camelIds(ids) {
  if (!ids || typeof ids !== "object") return {};
  return Object.fromEntries(Object.entries(ids)
    .map(([key, value]) => [key.replace(/_([a-z])/g, (_, letter) => letter.toUpperCase()), value]));
}

// --- Bhoot_Vision (Requirement 18) -------------------------------------------

// --- the cause challenge (BHOOT_VISION_READY, before the lens) ----------------------
// The player points at the object that created the second guest. Everything needed is
// already on screen (the two Entries from DUPLICATE_RECORD_CONFIRMED), so no request is
// sent and nothing is asked of the backend. Wrong choices only add a written note.
const WRONG_CAUSES = {
  CHOOSE_CAUSE_BELL: { choice: "bell", line: "C-02" },
  CHOOSE_CAUSE_FIRST_SLIP: { choice: "first-slip", line: "C-03" },
};
const PERSIST_LINES = ["C-01", "C-02", "C-03"];
const CAUSE_EVENTS = ["CHOOSE_CAUSE_BELL", "CHOOSE_CAUSE_FIRST_SLIP", "CHOOSE_CAUSE_SECOND_SLIP"];
/** CAUSE_REJECTED or CAUSE_IDENTIFIED. A wrong choice changes no state or context and may repeat. */
function chooseCause(d, event) {
  const duplicate = d.ctx.duplicate;
  if (!duplicate || d.ctx.cause) return false; // the duplicate Entries must exist first (Property 15)
  const session = d.ctx.sessions[duplicate.session];
  const wrong = WRONG_CAUSES[event.type];
  if (wrong) {
    d.storyEvent("CAUSE_REJECTED", { session, choice: wrong.choice });
    d.say(wrong.line); // written, not held: the next choice can follow at once
    return true;
  }
  d.ctx.cause = { page: duplicate.page, slips: [...duplicate.slips], receipts: [...duplicate.receipts] };
  d.storyEvent("CAUSE_IDENTIFIED", {
    session, slip: duplicate.slips[1], receipt: duplicate.receipts[1],
    slips: duplicate.slips, receipts: duplicate.receipts, guest: duplicate.guest, label: duplicate.label,
    cause: { event: "DUPLICATE_RECORD_CONFIRMED", seq: duplicate.confirmedSeq },
  });
  d.say("C-04");
  d.showObjective("O-05"); // the lens is next (Table 2)
  d.refresh();
  return true;
}
/** BHOOT_VISION_READY, T-13: read the duplicate page through the lens (Requirement 18.1). */
function activateLens(d) {
  const duplicate = d.ctx.duplicate;
  if (!duplicate || !d.ctx.cause || d.ctx.vision) return false;
  d.ctx.vision = { page: duplicate.page, session: duplicate.session, activated: true };
  d.run(readLens);
  return true;
}

/**
 * Trace_Reader and Carbon_Reader reads of the duplicate page. Both must succeed
 * before BHOOT_VISION_ACTIVATED; a failed read offers RETRY_READ on the same
 * page. The trace supplies the full ordered Event list (including the Unsafe_Retry's
 * reply-sent) for the event paths (Requirement 18.4, 18.10).
 */
async function readLens(d) {
  const duplicate = d.ctx.duplicate;
  const session = d.ctx.sessions[duplicate.session];
  const { page } = duplicate;
  const trace = await d.call("trace", page, { session });
  if (!trace) return;
  const carbon = await d.call("carbon", page, { session });
  if (!carbon) return;
  const [firstSlip, secondSlip] = duplicate.slips;
  const t14 = t14Labels(trace, carbon, firstSlip, secondSlip, { page });
  const events = trace.filter((event) => event.page === page); // Requirement 63.10
  const entries = carbon.filter((entry) => entry.page === page);
  const eventIds = Object.fromEntries(t14.labels.filter((label) => label.eventId !== null)
    .map((label) => [T14_EVENT_KEYS[label.index], label.eventId]));
  const record = d.storyEvent("BHOOT_VISION_ACTIVATED", {
    session, eventIds, slips: duplicate.slips, receipts: duplicate.receipts, guest: duplicate.guest,
    label: duplicate.label, events, entries, labels: t14.labels, missing: t14.missing,
  });
  d.ctx.vision = {
    page, session: session.kind, reconstruction: duplicate.reconstruction, activated: true,
    ok: t14.ok, labels: t14.labels, missing: t14.missing, events, entries, eventIds,
    activatedSeq: record?.seq ?? null,
  };
  d.enter("REALITY_REVEAL");
}

/**
 * REALITY_REVEAL: each T-14 label whose source exists, in Event_Id order, one
 * presentation at a time; then D-06 and D-07, then ROOT_CAUSE_DISCOVERED
 * (Requirement 18.4, 18.6, 18.8). A missing source enters ERROR_RECOVERY; the
 * lens keeps only the labels with a source in context.vision.labels, never a
 * placeholder (Requirement 18.5, 18.11).
 */
function revealReality(d) {
  const vision = d.ctx.vision;
  if (!vision.ok) {
    d.fail({ reason: "missing-t14-source", method: "trace", arg: vision.page, session: vision.session, missing: vision.missing });
    return;
  }
  let shown = 0;
  const next = () => {
    if (shown === vision.labels.length) {
      d.playLines(["D-06", "D-07"], () => d.enter("ROOT_CAUSE_DISCOVERED"));
      return;
    }
    const label = vision.labels[shown];
    shown += 1;
    d.present("t14-label", next, { ...label, position: shown, total: vision.labels.length });
  };
  next();
}

// --- the repair (Requirement 19.1–19.4) ---------------------------------------

/** ROOT_CAUSE_DISCOVERED, player-paced: the player acknowledges the cause and moves on. */
function proceedToRepair(d) {
  const duplicate = d.ctx.duplicate;
  d.storyEvent("ROOT_CAUSE_ACKNOWLEDGED", {
    session: duplicate ? d.ctx.sessions[duplicate.session] : null,
    slips: duplicate?.slips, receipts: duplicate?.receipts, guest: duplicate?.guest,
  });
  d.enter("REPAIR_DECISION");
}

/** T-15: a warning and D-09; no request, both choices stay (Requirement 19.2). */
function chooseCreateSlip(d) {
  const repair = d.ctx.repair;
  if (!repair || repair.selected) return false;
  repair.wrongChoices += 1;
  d.present("wrong-repair-warning", () => {});
  d.say("D-09"); // not held, so T-16 can follow at once
  return true;
}

/** T-16: REPAIR_SELECTED, D-10 held, T-17 shown, then the Replay_Session (Requirement 19.3, 19.4). */
function chooseReuseSlip(d) {
  const repair = d.ctx.repair;
  if (!repair || repair.selected) return false;
  repair.selected = true;
  d.storyEvent("REPAIR_SELECTED", { choice: "T-16", wrongChoices: repair.wrongChoices });
  // Player-paced: the register's recap of the player's choice (R-01, 2.5 s) comes first.
  d.playLines(d.paced ? ["R-01", "D-10", "T-17"] : ["D-10", "T-17"], () => d.enter("SAFE_REPLAY_PENDING"));
  return true;
}

// --- the safe replay (Requirement 19.5–19.7) ---------------------------------

/**
 * SAFE_REPLAY_PENDING: a new replay page and Slip_Id, its after-writing Check_In
 * (SAFE_REPLAY_STARTED, then T-18 and the rewind), the lost acknowledgement for
 * this page, a silent beat, then the Safe_Retry.
 */
async function safeReplay(d) {
  const session = await openSession(d, "replay");
  if (!session) return;
  d.ctx.replay = {
    page: session.page, guest: session.guest, slip: null, receipt: null,
    safeRetry: null,    // the Safe_Retry's api.js result: HTTP 200 with the Original_Receipt
    verification: null, // the Verification_Result as returned (Requirement 8.4, 8.7)
    gate: null,         // { decision, route, reason } of verifiedEndingGate
    verified: false, passedSeq: null,
  };
  const slip = await issueSlip(d, session);
  if (!slip) return;
  const history = historyOf(d);
  const attempt = checkIn(d, session, slip, { event: "SAFE_REPLAY_STARTED", extra: { history } });
  if (!attempt) return;
  d.say("T-18");
  d.present("rewind", null, { page: session.page, history });
  const evidence = await confirmLostAcknowledgement(d, session, attempt);
  if (!evidence) return;
  d.ctx.replay.slip = session.firstSlip;
  d.ctx.replay.receipt = session.firstReceipt; // the Original_Receipt
  d.whenPresented(() => {
    announceLostAck(d, session, evidence); // the Bell_Line fails again (Requirement 19.6)
    d.after(REPLAY_SILENCE_MS, () => d.run((handle) => safeRetry(handle, session)));
  });
}

/**
 * The Safe_Retry: the same Slip_Id and guest, Fault send-receipt (Requirement 19.6).
 * IDEMPOTENT_RETRY_CONFIRMED only on HTTP 200 with the Original_Receipt (Requirement 19.7).
 */
async function safeRetry(d, session) {
  const attempt = checkIn(d, session, session.firstSlip, { event: "CHECK_IN_REQUESTED", extra: { safeRetry: true } });
  if (!attempt) return;
  d.present("signing");
  const result = await attempt.promise;
  if (result === null) return;
  const problem = problemOf("checkIn", attempt.request, result);
  if (problem) {
    // A dropped send-receipt reply is an uncertain write (Requirement 6.9).
    d.fail({ reason: problem, result, method: "checkIn", arg: attempt.request, session });
    return;
  }
  const evidence = idempotentRetryEvidence(result, session.firstReceipt, { page: session.page });
  if (!evidence.ok) {
    d.fail({ reason: "receipt-mismatch", result, method: "checkIn", arg: attempt.request, session, missing: evidence.missing });
    return;
  }
  d.ctx.replay.safeRetry = result;
  d.whenPresented(() => {
    const ids = session.lostAck.eventIds;
    d.storyEvent("IDEMPOTENT_RETRY_CONFIRMED", {
      session, slip: evidence.slip, receipt: evidence.receipt, guest: evidence.guest,
      status: evidence.status, originalReceipt: evidence.originalReceipt,
      eventIds: { firstReceived: ids.received, firstOutcome: ids.outcome, firstWithheld: ids.withheld },
    });
    d.enter("REPAIR_VERIFICATION_PENDING");
  });
}

// --- the dual gate (Requirement 8.1, 8.6, 19.7–19.9, 20.7–20.9) ---------------

/**
 * REPAIR_VERIFICATION_PENDING: the Held_Bell ("acknowledged, verifying": the
 * striker is raised and does not ring), then the Replay_Verifier for the replay
 * page. Only verifiedEndingGate decides what follows.
 */
function awaitVerification(d) {
  const replay = d.ctx.replay;
  d.present("held-bell", null, {
    bell: "held", striker: "raised", page: replay.page, slip: replay.slip, receipt: replay.receipt,
  });
  return verifyRepair(d);
}

async function verifyRepair(d) {
  const session = d.ctx.sessions.replay;
  const replay = d.ctx.replay;
  // Not d.call: every verifier outcome, including a failed request, goes through the gate.
  const pending = d.send("verify", session.page);
  if (!pending) return;
  const result = await pending;
  if (result === null) return;
  const gate = verifiedEndingGate(replay.safeRetry, result, session.firstReceipt, { page: session.page });
  replay.gate = { decision: gate.decision, route: gate.route, reason: gate.reason };
  const body = result.ok === true && result.body && typeof result.body.passed === "boolean" ? result.body : null;
  replay.verification = body;
  if (gate.route === "REPAIR_VERIFIED") {
    d.whenPresented(() => passVerification(d, session, gate));
  } else if (gate.route === "REPAIR_VERIFICATION_FAILED") {
    d.whenPresented(() => failVerification(d, session, gate, result));
  } else {
    // A passed result with another Receipt, no Safe_Retry 200 with the
    // Original_Receipt, or unknown-scenario: ERROR_RECOVERY and no Table 3
    // event (Requirement 20.9, 43.8, 63.6).
    const reason = ["unknown-scenario", "verify-receipt-mismatch"].includes(gate.reason) ? gate.reason : "receipt-mismatch";
    d.fail({ reason, result, method: "verify", arg: session.page, session, missing: gate.missing });
  }
}

/** Both gate conditions hold: REPAIR_VERIFICATION_PASSED, then REPAIR_VERIFIED (Requirement 19.8). */
function passVerification(d, session, gate) {
  const record = d.storyEvent("REPAIR_VERIFICATION_PASSED", {
    session, slip: gate.slip, receipt: gate.receipt, eventIds: camelIds(gate.eventIds), counts: gate.counts,
    safeRetryReceipt: gate.safeRetryReceipt, verifyReceipt: gate.verifyReceipt,
  });
  d.ctx.replay.verified = true;
  d.ctx.replay.passedSeq = record?.seq ?? null;
  d.enter("REPAIR_VERIFIED");
}

/**
 * The 200 is there but the verifier failed or was unavailable: REPAIR_VERIFICATION_FAILED
 * (the haunting stays, the Held_Bell settles), then ERROR_RECOVERY naming the
 * failing conditions and offering a rerun on a new page (Requirement 19.9, 20.8).
 */
function failVerification(d, session, gate, result) {
  d.storyEvent("REPAIR_VERIFICATION_FAILED", {
    session, slip: gate.slip, receipt: gate.safeRetryReceipt, eventIds: camelIds(gate.eventIds),
    verify: gate.verify, reason: gate.reason, failing: gate.failing, counts: gate.counts,
    verifyReceipt: gate.verifyReceipt,
  });
  const reason = gate.verify === "failed" ? "verify-failed" : problemOf("verify", session.page, result) ?? "bad-shape";
  d.fail({ reason, result, method: "verify", arg: session.page, session, missing: gate.failing, action: "RERUN_REPLAY" });
}

// --- the ending (Requirement 20.1–20.3, 21.1, 21.2) --------------------------

/** REPAIR_VERIFIED: the measured counts from the Verification_Result, then EXORCISM. */
function showVerified(d) {
  const replay = d.ctx.replay;
  if (!replay?.verified) {
    d.fail({ reason: "internal", action: "NEW_NIGHT" }); // only the dual gate leads here
    return;
  }
  const { slip, receipt, counts } = replay.verification;
  d.present("verified", () => d.enter("EXORCISM"), { page: replay.page, slip, receipt, counts });
}

/** T-20 shown: CASE_COMPLETED (evidence: REPAIR_VERIFICATION_PASSED was emitted), then CASE_COMPLETE. */
function completeCase(d) {
  const replay = d.ctx.replay;
  if (!replay?.verified || replay.passedSeq === null) {
    d.fail({ reason: "internal", action: "NEW_NIGHT" });
    return;
  }
  d.storyEvent("CASE_COMPLETED", {
    session: d.ctx.sessions.replay, slip: replay.slip, receipt: replay.receipt,
    eventIds: camelIds(replay.verification.event_ids),
    cause: { event: "REPAIR_VERIFICATION_PASSED", seq: replay.passedSeq },
    branch: d.ctx.branch, history: historyOf(d), verification: replay.verification,
  });
  d.enter("CASE_COMPLETE");
}

// --- recovery ---------------------------------------------------------------

// Where RESTART_SESSION (and RERUN_REPLAY) re-open each session kind on a new Page_Id.
const RESTART_STATES = {
  incident: "CHECK_IN_READY", reconstruction: "RECONSTRUCTION_READY", replay: "SAFE_REPLAY_PENDING",
};

// How RETRY_READ repeats a read on the same Page_Id, by the state the read failed in.
// Once the lens is activated, entering BHOOT_VISION_READY repeats both lens reads.
const READ_RETRIES = {
  RETRY_DECISION: (d) => {
    d.enter("RETRY_DECISION");
    d.run(readIncidentCarbon);
  },
  BHOOT_VISION_READY: (d) => d.enter("BHOOT_VISION_READY"),
  REALITY_REVEAL: (d) => d.enter("BHOOT_VISION_READY"),
};

const RECOVERY_HANDLERS = {
  RETRY_READ: (d, error) => {
    const retry = READ_RETRIES[error.from];
    return retry ? retry(d) : d.restartSession(error.session);
  },
  RESTART_SESSION: (d, error) => d.restartSession(error.session),
  RERUN_REPLAY: (d) => d.restartSession("replay"), // Requirement 19.9
  NEW_NIGHT: (d) => d.newNight(),
};

function recover(d) {
  const handler = RECOVERY_HANDLERS[d.ctx.error?.action];
  if (!handler) return false;
  handler(d, d.ctx.error);
  return true;
}

// --- the transition table ---------------------------------------------------
// enter(d)              runs on entry (may be async)
// ready(d)              runs on entry once HEALTH_OK has arrived, or on HEALTH_OK
// on[EVENT](d, event)   returns false to reject the event (and must then change
//                       nothing); any other return value accepts it
// available(d, event)   null when an interaction may be used, else a reason
// objectiveLater        the state's Objective is shown later by showObjective

const MACHINE = {
  LOADING: {
    on: { ASSETS_READY: (d) => d.enter("READY") },
  },
  READY: {
    on: { ENTER: (d) => d.enter("ARRIVAL") }, // T-04 (Requirement 11.4)
  },
  ARRIVAL: {
    // Timed: the camera move leads straight into WARNING (Requirement 12.1). Player-paced: the
    // telephone keeps ringing until the player picks it up.
    enter: (d) => d.present("camera-to-desk", () => {
      if (!d.paced) d.enter("WARNING");
      else d.refresh(); // the ring and the camera move are finished: PICK_UP_RECEIVER is offered
    }),
    available: (d, event) => (event === "PICK_UP_RECEIVER" && !d.ctx.presentation?.done ? "ringing" : null),
    on: { ANIMATION_DONE: presentationEvent, SKIP: presentationEvent, PICK_UP_RECEIVER: pacedOnly(pickUpReceiver) },
  },
  WARNING: {
    objectiveLater: true, // O-01 after the recording (Table 2)
    // Player-paced: D-01 and D-02 appear together as one note (no beat between them), with one "Got it".
    enter: (d) => d.playLines(d.paced ? ["D-01", "D-02"] : ["D-01", { pauseMs: BEAT_BEFORE_D02_MS }, "D-02"], () => showNote(d)),
    available: (d, event) => (event === "SKIP_RECORDING" && !d.ctx.lines ? "recording-ended" : null),
    on: {
      SKIP_RECORDING: (d) => d.skipLines(), // Requirement 12.3
      SKIP: (d, event) => d.skipLine() || presentationEvent(d, event),
      LINE_DONE: (d, event) => d.lineDone(event.id),
      ANIMATION_DONE: presentationEvent,
    },
  },
  CHECK_IN_READY: {
    ready: prepareIncident,
    available: (d, event) => {
      if (event !== "SELECT_SLIP") return null;
      if (!d.ctx.healthy) return "connecting"; // Requirement 62.8
      const session = d.ctx.sessions.incident;
      return session && session.slips.length > 0 ? null : "preparing";
    },
    on: { SELECT_SLIP: selectSlip },
  },
  CHECK_IN_PENDING: {
    enter: incidentCheckIn,
    on: { ANIMATION_DONE: presentationEvent, SKIP: presentationEvent },
  },
  ACKNOWLEDGEMENT_LOST: {
    // Requirement 14.2: T-07, then T-08 after the pause; T-08 shown → RETRY_DECISION (14.3).
    enter: (d) => {
      d.say("T-07");
      d.after(T08_DELAY_MS, () => {
        d.say("T-08");
        d.enter("RETRY_DECISION");
      });
    },
    on: {},
  },
  RETRY_DECISION: {
    // T-09 and T-10 wait without a time limit (Requirement 23.3).
    on: { CHOOSE_NEW_SLIP: chooseNewSlip, CHOOSE_CARBON: chooseCarbon },
  },
  CARBON_EVIDENCE: {
    // The carbon lifts, then D-04 is held for its Reading_Estimate (Requirement 16.2, 16.4, 61.5).
    enter: (d) => presentWithLines(d, "carbon-lift", ["D-04"], () => d.enter("RECONSTRUCTION_READY")),
    on: { ANIMATION_DONE: presentationEvent, SKIP: skipEvent, LINE_DONE: pacedLineEvent },
  },
  RECONSTRUCTION_READY: {
    // T-12 carries RECONSTRUCTION_NOTE; it waits without a time limit (Requirement 16.4, 23.3).
    on: { CHOOSE_RECONSTRUCT: chooseReconstruct },
  },
  UNSAFE_RETRY_PENDING: {
    enter: startUnsafeRetry,
    on: { ANIMATION_DONE: presentationEvent, SKIP: presentationEvent },
  },
  DUPLICATE_CONFIRMED: {
    // Muffled_Bell, Missing_Key, both signatures and footsteps, with D-03 (Requirement 15.3, 15.4).
    enter: (d) => presentWithLines(d, "duplicate", ["D-03"], () => manifest(d)),
    on: { ANIMATION_DONE: presentationEvent, SKIP: skipEvent },
  },
  APPARITION_MANIFESTED: {
    // The Apparition emerges at the mirror, T-11, then BHOOT_VISION_READY (Requirement 15.5, 17.2).
    // Player-paced: after the presentation and T-11 the player looks at the figure (INSPECT_APPARITION).
    enter: (d) => presentWithLines(d, "apparition", ["T-11", { pauseMs: T11_HOLD_MS }],
      () => (d.paced ? awaitInspection(d) : d.enter("BHOOT_VISION_READY"))),
    available: (d, event) => {
      if (event !== "INSPECT_APPARITION") return null;
      if (d.ctx.gate === "inspect") return null;
      return d.ctx.gate === "inspected" ? "inspected" : "manifesting";
    },
    on: { ANIMATION_DONE: presentationEvent, SKIP: skipEvent, INSPECT_APPARITION: pacedOnly(inspectApparition) },
  },
  BHOOT_VISION_READY: {
    // Both branches continue from here through the same states (Requirement 22.3).
    // D-05 is held for its Reading_Estimate before the lens can change the state (Requirement 61.5).
    // Re-entered by RETRY_READ after the lens was activated: repeat its reads at once.
    // D-05 and the challenge prompt C-01 are read first; the cause choices and then the lens wait for them.
    enter: (d) => {
      if (d.ctx.vision?.activated) {
        d.showObjective("O-05");
        return readLens(d);
      }
      d.showObjective("O-CAUSE");
      return d.playLines(["D-05", "C-01"], () => {});
    },
    available: (d, event) => {
      const isCause = CAUSE_EVENTS.includes(event);
      if (event !== "ACTIVATE_LENS" && !isCause) return null;
      if (d.ctx.vision?.activated) return "activated";
      if (isCause && d.ctx.cause) return "identified";
      if (event === "ACTIVATE_LENS" && !d.ctx.cause) return "cause-pending";
      return d.ctx.lines ? "reading" : null;
    },
    on: {
      CHOOSE_CAUSE_BELL: chooseCause,
      CHOOSE_CAUSE_FIRST_SLIP: chooseCause,
      CHOOSE_CAUSE_SECOND_SLIP: chooseCause,
      ACTIVATE_LENS: activateLens,
      SKIP: (d) => d.skipLine(),
    },
  },
  REALITY_REVEAL: {
    enter: revealReality,
    on: { ANIMATION_DONE: presentationEvent, SKIP: skipEvent, LINE_DONE: lineEvent },
  },
  ROOT_CAUSE_DISCOVERED: {
    // A beat while the camera looks to the slips, then the repair (Requirement 19.1).
    // Player-paced: no beat; the player chooses when to go to the repair (PROCEED_TO_REPAIR).
    enter: (d) => { if (!d.paced) d.after(ROOT_CAUSE_BEAT_MS, () => d.enter("REPAIR_DECISION")); },
    on: { PROCEED_TO_REPAIR: pacedOnly(proceedToRepair) },
  },
  REPAIR_DECISION: {
    // D-08 on the Annotated_Slip is held before either choice (Requirement 19.1, 61.5).
    // T-15 and T-16 wait without a time limit (Requirement 23.3).
    enter: (d) => {
      d.ctx.repair = { wrongChoices: 0, selected: false };
      // Player-paced: D-08 stays on the slip (no hold, no "Got it"); the choices are open at once.
      if (d.paced) d.say("D-08");
      else d.playLines(["D-08"], () => {});
    },
    available: (d) => {
      if (d.ctx.repair?.selected) return "selected";
      if (d.ctx.lines) return d.ctx.lines.ack ? "acknowledge" : "reading";
      return null;
    },
    on: {
      CHOOSE_CREATE_SLIP: chooseCreateSlip,
      CHOOSE_REUSE_SLIP: chooseReuseSlip,
      ANIMATION_DONE: presentationEvent,
      SKIP: skipEvent,
      LINE_DONE: pacedLineEvent,
    },
  },
  SAFE_REPLAY_PENDING: {
    enter: safeReplay,
    on: { ANIMATION_DONE: presentationEvent, SKIP: presentationEvent },
  },
  REPAIR_VERIFICATION_PENDING: {
    enter: awaitVerification,
    on: { ANIMATION_DONE: presentationEvent, SKIP: presentationEvent },
  },
  REPAIR_VERIFIED: {
    enter: showVerified,
    on: { ANIMATION_DONE: presentationEvent, SKIP: presentationEvent },
  },
  EXORCISM: {
    // The Clear_Bell on entry (S-CLEAR); the dissolution runs with D-11, the beat and
    // D-12; T-01, T-19, T-20 follow (Requirement 20.2, 20.3, 21.1). The duplicate
    // stays as history and the exorcism is prevention on the replay page (Requirement 20.5).
    // The scene lands first (Clear_Bell, clock, dawn; the dissolution ran in REPAIR_VERIFIED), then the
    // handwritten D-11 and D-12 and the titles. Nothing covers the room while the presentation runs.
    enter: (d) => d.present("exorcism", () => d.playLines(EXORCISM_LINES, () => completeCase(d)),
      { prevented: d.ctx.replay?.page ?? null, history: historyOf(d) }),
    on: { ANIMATION_DONE: presentationEvent, SKIP: skipEvent, LINE_DONE: lineEvent },
  },
  CASE_COMPLETE: {
    on: {
      REPLAY: (d) => d.newNight(), // Requirement 3.5, 21.5
      OPEN_LEARN: (d) => d.say("T-21"),
    },
  },
  ERROR_RECOVERY: {
    available: (d, event) => (event === "RECOVER" && !RECOVERY_HANDLERS[d.ctx.error?.action] ? "unavailable" : null),
    on: { RECOVER: recover },
  },
};

// --- the director -----------------------------------------------------------

export function createStoryDirector({ api, clock, settings = {} } = {}) {
  if (!api || typeof api !== "object") throw new TypeError("createStoryDirector needs an api object");
  if (!clock || typeof clock.setTimer !== "function" || typeof clock.clearTimer !== "function") {
    throw new TypeError("createStoryDirector needs a clock with setTimer and clearTimer");
  }
  // Read back by views only; no transition or request looks at these (Requirement 9.8).
  const displaySettings = deepFreeze({
    reducedMotion: Boolean(settings.reducedMotion),
    muted: Boolean(settings.muted),
    skipAnimations: Boolean(settings.skipAnimations),
    preset: settings.preset ?? null,
    playerPaced: settings.playerPaced === true,
  });
  // Player-paced mode (opt-in): the player decides when key discoveries happen. Unlike the
  // display settings above, transitions do read this one; the default is the timed story.
  const playerPaced = settings.playerPaced === true;

  const listeners = new Set();
  const records = [];
  const timers = new Set();
  let seq = 0;
  let epoch = 0;        // increases on every state entry; stale callbacks compare it
  let requestSeq = 0;
  let state = "LOADING";
  let ctx = createContext(1, false, []);
  let lastInteractions = "";
  const now = () => (typeof clock.now === "function" ? clock.now() : null);

  // ---- messages

  function emit(type, fields = {}) {
    const item = deepFreeze({ seq: ++seq, at: now(), type, ...structuredClone(fields) });
    records.push(item);
    for (const listener of [...listeners]) {
      try {
        listener(item);
      } catch (err) {
        records.push(deepFreeze({ seq: ++seq, at: now(), type: "listener-error", message: String(err?.message ?? err) }));
      }
    }
    return item;
  }

  /** Emit a Table 3 Story_Event with the backend values behind it (Requirement 10.3). */
  function storyEvent(name, { session = null, slip = null, receipt = null, eventIds = {}, ...extra } = {}) {
    if (state === "ERROR_RECOVERY") return null; // Requirement 43.8
    return emit("story-event", {
      name, state, session: session?.kind ?? null, page: session?.page ?? null, slip, receipt, eventIds,
      reconstruction: session?.kind === "reconstruction", // Requirement 16.6
      ...extra,
    });
  }

  function say(id, { skipped = false, needsAck = false, together = false } = {}) {
    const line = SCRIPT_LINES[id];
    const row = DELIVERY[id];
    emit("line", {
      id, kind: line.kind, text: line.text, parts: line.parts, state,
      delivery: row ? row.delivery : null, medium: row ? row.medium : null,
      holdMs: skipped || needsAck || together ? 0 : holdMs(id), // a needsAck line has no timer: the player ends it
      ...(skipped ? { skipped: true } : {}),
      ...(needsAck ? { needsAck: true } : {}),
      // The challenge prompt and its notes stay on screen until the cause is found (player-paced mode).
      ...(playerPaced && PERSIST_LINES.includes(id) && !skipped ? { persist: true } : {}),
      // D-04 and D-08 stay visible, with no "Got it", until the player's next action ends their state.
      ...(playerPaced && PACED_PERSIST_LINES[id] && !skipped ? { persist: true, persistStates: [...PACED_PERSIST_LINES[id]] } : {}),
      // D-01 is shown together with D-02 as one note: no hold of its own.
      ...(together ? { together: true } : {}),
      // R-01 names the real Slip_Id of the original slip the player chose to reuse.
      ...(id === "R-01" ? { slip: ctx.duplicate?.slips?.[0] ?? null } : {}),
    });
  }

  function showObjective(id) {
    emit("objective", { id, text: OBJECTIVES[id].text, state });
  }

  // ---- interactions

  function interactions() {
    const spec = MACHINE[state];
    const offered = playerPaced && PACED_INTERACTIONS[state]
      ? [...STATE_DEFINITIONS[state].interactions, ...PACED_INTERACTIONS[state]]
      : STATE_DEFINITIONS[state].interactions;
    return offered.map((item) => {
      let reason = null;
      if (!spec.on[item.event]) reason = "unavailable";
      else if (ctx.pending) reason = "request-pending"; // Requirement 25.4
      else if (spec.available) reason = spec.available(d, item.event);
      const label = item.event === "RECOVER" ? ctx.error?.label ?? null : item.label;
      return {
        event: item.event, label, note: INTERACTION_NOTES[item.event] ?? null,
        target: item.target, line: item.line, enabled: reason === null, reason,
      };
    });
  }

  /** Emit an interactions message when availability changed inside the state. */
  function refresh() {
    const list = interactions();
    const key = JSON.stringify(list);
    if (key === lastInteractions) return;
    lastInteractions = key;
    emit("interactions", { state, interactions: list });
  }

  // ---- timers (pacing and request guards only)

  function after(ms, fn) {
    const armed = epoch;
    const id = clock.setTimer(() => {
      timers.delete(id);
      if (epoch === armed) fn();
    }, ms);
    timers.add(id);
    return id;
  }

  function cancel(id) {
    if (id == null) return;
    clock.clearTimer(id);
    timers.delete(id);
  }

  function clearTimers() {
    for (const id of timers) clock.clearTimer(id);
    timers.clear();
  }

  // ---- states

  function run(effect) {
    const out = effect(d);
    if (out && typeof out.then === "function") {
      out.then(undefined, (err) => {
        emit("internal-error", { message: String(err?.message ?? err), state });
        if (state !== "ERROR_RECOVERY") fail({ reason: "internal", action: "NEW_NIGHT" });
      });
    }
  }

  function enter(name) {
    const spec = MACHINE[name];
    if (!spec) throw new Error(`Story_State ${name} is not implemented yet`);
    const from = state;
    clearTimers();
    epoch += 1;
    ctx.pending = null; // a request still in flight is abandoned; its late result is ignored
    ctx.presentation = null;
    ctx.lines = null;
    ctx.gate = null; // a player-paced wait belongs to the state it was opened in
    if (name !== "ERROR_RECOVERY") ctx.error = null;
    state = name;
    const def = STATE_DEFINITIONS[name];
    const list = interactions();
    lastInteractions = JSON.stringify(list);
    emit("state", {
      state: name, from,
      objective: spec.objectiveLater || def.objectivePending ? null : objectiveOf(def.objective),
      tension: def.tension, camera: def.camera, lighting: def.lighting,
      interactions: list,
      error: name === "ERROR_RECOVERY" ? ctx.error : null,
    });
    const entered = epoch;
    if (spec.enter) run(spec.enter);
    if (epoch === entered && ctx.healthy && spec.ready) run(spec.ready);
  }

  function retire(page) {
    if (page && !ctx.retiredPages.includes(page)) ctx.retiredPages.push(page);
  }

  function fail({ reason, result = null, method = null, arg, session = null, missing = [], action = null }) {
    const request = method ? describeRequest(method, arg) : describeRequest(null, null);
    const kind = typeof session === "string" ? session : session?.kind ?? null;
    const status = result?.status ?? null;
    const serverMessage = typeof result?.body?.error === "string" ? result.body.error : null;
    const chosen = reason === "unknown-scenario"
      ? "NEW_NIGHT" // Requirement 63.6
      : action ?? STATE_DEFINITIONS[state].errorRecovery[0]?.action ?? "RESTART_SESSION";
    if (reason === "unknown-scenario") {
      for (const open of Object.values(ctx.sessions)) retire(open.page);
    }
    ctx.error = {
      reason, status, serverMessage, missing: [...missing], from: state,
      method: request.method, page: request.page, slip: request.slip, fault: request.fault, session: kind,
      action: chosen, label: RECOVERY_ACTIONS[chosen].label,
      message: failureMessage({ reason, method: request.method, fault: request.fault, status, serverMessage, missing }),
    };
    enter("ERROR_RECOVERY");
    return null;
  }

  function restartSession(kind) {
    const target = RESTART_STATES[kind];
    if (!target) return newNight();
    const session = ctx.sessions[kind];
    if (session) retire(session.page);
    delete ctx.sessions[kind];
    if (ctx.duplicate?.session === kind) {
      ctx.duplicate = null;
      ctx.cause = null;
      ctx.vision = null;
    }
    if (kind === "replay") ctx.replay = null;
    enter(target);
  }

  /** A fresh playthrough: new pages, nothing more sent to old ones (Requirement 3.5, 63.8). */
  function newNight() {
    for (const session of Object.values(ctx.sessions)) retire(session.page);
    ctx = createContext(ctx.playthrough + 1, ctx.healthy, ctx.retiredPages);
    enter("READY");
  }

  // ---- requests

  /**
   * Send one api request. Returns a promise of the api.js result (or null when
   * the result arrived after the state moved on), or null at once when the
   * request is blocked: before HEALTH_OK, while another request is pending, or
   * for a retired Page_Id.
   */
  function send(method, arg) {
    const request = describeRequest(method, arg);
    let blocked = null;
    if (!ctx.healthy) blocked = "not-ready";
    else if (ctx.pending) blocked = "busy";
    else if (request.page !== null && ctx.retiredPages.includes(request.page)) blocked = "retired-page";
    else if (typeof api[method] !== "function") blocked = "no-api-method";
    if (blocked) {
      emit("request", { phase: "blocked", ...request, reason: blocked });
      return null;
    }
    const token = ++requestSeq;
    const sentIn = epoch;
    ctx.pending = { token, ...request };
    emit("request", { phase: "sent", ...request });
    refresh();
    return new Promise((resolve) => {
      let settled = false;
      let guard = null;
      const finish = (raw) => {
        if (settled) return;
        settled = true;
        cancel(guard);
        if (epoch !== sentIn || ctx.pending?.token !== token) {
          resolve(null);
          return;
        }
        const result = asResult(raw);
        ctx.pending = null;
        emit("request", {
          phase: "settled", ...request, ok: result.ok, status: result.status ?? null,
          reason: result.ok ? null : reasonOf(result),
        });
        refresh();
        resolve(result);
      };
      guard = after(REQUEST_TIMEOUT_MS, () => finish({ ok: false, reason: "timeout" })); // Requirement 43.1
      let reply;
      try {
        reply = api[method](arg);
      } catch (err) {
        reply = Promise.reject(err);
      }
      Promise.resolve(reply).then(finish, () => finish({ ok: false, reason: "no-reply" }));
    });
  }

  /** Send a request that must return its 200 body; any other result enters ERROR_RECOVERY. */
  async function call(method, arg, { session = null, action = null } = {}) {
    const pending = send(method, arg);
    if (!pending) return null;
    const result = await pending;
    if (result === null) return null;
    const reason = problemOf(method, arg, result);
    if (reason) return fail({ reason, result, method, arg, session, action });
    return result.body;
  }

  // ---- presentation handshake (Requirement 9.6, 9.7)

  function present(name, then = null, detail = null) {
    ctx.presentation = { name, done: false, then };
    emit("presentation", { phase: "start", name, state, ...(detail ? { detail } : {}) });
  }

  function presentationDone(name) {
    const presentation = ctx.presentation;
    if (!presentation || presentation.done) return false;
    if (name !== undefined && name !== presentation.name) return false;
    presentation.done = true;
    if (presentation.then) {
      const next = presentation.then;
      presentation.then = null;
      next();
    } else {
      emit("presentation", { phase: "waiting", name: presentation.name, state });
    }
    return true;
  }

  /** Run `next` now if the current presentation is done (or none runs), else when it is. */
  function whenPresented(next) {
    const presentation = ctx.presentation;
    if (!presentation || presentation.done) next();
    else presentation.then = next;
  }

  // ---- line pacing (Table 8 estimates; SKIP or LINE_DONE ends a hold early)

  function playLines(items, done) {
    ctx.lines = { items, index: -1, current: null, timer: null, done };
    nextLine();
    refresh(); // interactions held while a line is read become available again in nextLine
  }

  function nextLine() {
    const lines = ctx.lines;
    if (!lines) return;
    cancel(lines.timer);
    lines.index += 1;
    if (lines.index >= lines.items.length) {
      ctx.lines = null;
      refresh();
      lines.done();
      return;
    }
    const item = lines.items[lines.index];
    if (typeof item === "string") {
      lines.current = item;
      lines.ack = playerPaced && NEEDS_ACK_LINES.includes(item);
      if (lines.ack) {
        say(item, { needsAck: true }); // stays until SKIP or LINE_DONE: no timer
        lines.timer = null;
        refresh();
      } else if (playerPaced && typeof lines.items[lines.index + 1] === "string" && NEEDS_ACK_LINES.includes(lines.items[lines.index + 1])) {
        say(item, { together: true }); // read with the acknowledged line that follows: one note, one "Got it"
        nextLine();
      } else {
        say(item);
        lines.timer = after(holdMs(item), nextLine);
      }
    } else {
      lines.ack = false;
      lines.current = null;
      lines.timer = after(item.pauseMs, nextLine);
    }
  }

  function skipLine() {
    if (!ctx.lines) return false;
    nextLine();
    return true;
  }

  /**
   * End the whole sequence at once (SKIP_RECORDING, Requirement 12.3). Lines not yet said
   * are still recorded as text only (skipped: true, no hold, no audio), so their Subtitle
   * and Accessible_Layer entry still raise their Table 7 clue: D-02 raises C2 (Requirement 22.5).
   */
  function skipLines() {
    const lines = ctx.lines;
    if (!lines) return false;
    for (const item of lines.items.slice(lines.index + 1)) {
      if (typeof item === "string") say(item, { skipped: true });
    }
    lines.index = lines.items.length - 1;
    nextLine();
    return true;
  }

  function lineDone(id) {
    if (!ctx.lines || ctx.lines.current === null || ctx.lines.current !== id) return false;
    nextLine();
    return true;
  }

  // ---- the handle the transition table and flows use

  const d = {
    get ctx() { return ctx; },
    get state() { return state; },
    get paced() { return playerPaced; },
    emit, storyEvent, say, showObjective, refresh, after,
    run, enter, fail, restartSession, newNight,
    send, call,
    present, presentationDone, whenPresented,
    playLines, skipLine, skipLines, lineDone,
  };

  function healthOk() {
    if (ctx.healthy) return false;
    ctx.healthy = true;
    emit("health", { ok: true });
    const spec = MACHINE[state];
    if (spec.ready) run(spec.ready);
    refresh();
    return true;
  }

  function dispatch(event) {
    if (!event || typeof event.type !== "string") return { accepted: false };
    if (event.type === "HEALTH_OK") return { accepted: healthOk() };
    const handler = MACHINE[state].on[event.type];
    if (!handler) return { accepted: false };
    const offered = interactions().find((item) => item.event === event.type);
    if (offered && !offered.enabled) return { accepted: false };
    return { accepted: handler(d, event) !== false };
  }

  function publicContext() {
    const pending = ctx.pending ? { ...ctx.pending } : null;
    if (pending) delete pending.token;
    return structuredClone({
      playthrough: ctx.playthrough,
      healthy: ctx.healthy,
      guest: ctx.guest,
      settings: displaySettings,
      pending,
      sessions: ctx.sessions,
      retiredPages: ctx.retiredPages,
      branch: ctx.branch,
      duplicate: ctx.duplicate,
      cause: ctx.cause,
      vision: ctx.vision,
      repair: ctx.repair,
      replay: ctx.replay,
      error: ctx.error,
      presentation: ctx.presentation ? { name: ctx.presentation.name, done: ctx.presentation.done } : null,
      line: ctx.lines ? ctx.lines.current : null,
      awaitingAck: Boolean(ctx.lines?.ack),
      gate: ctx.gate,
      interactions: interactions(),
    });
  }

  // The initial state is recorded so `records` starts at LOADING.
  lastInteractions = JSON.stringify(interactions());
  emit("state", {
    state, from: null, objective: null, tension: STATE_DEFINITIONS[state].tension,
    camera: STATE_DEFINITIONS[state].camera, lighting: STATE_DEFINITIONS[state].lighting,
    interactions: interactions(), error: null,
  });

  return {
    get state() { return state; },
    get context() { return publicContext(); },
    get records() { return records.slice(); },
    dispatch,
    on(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
