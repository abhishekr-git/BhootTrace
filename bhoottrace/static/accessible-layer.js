// BhootTrace 1.0 — "The Guest Who Never Left": the Accessible_Layer (task 9.1).
//
// The HTML side of every canvas interaction, so the whole story can be played
// with a keyboard or a screen reader and followed with the sound off
// (Requirements 25.2, 40.1–40.3, 40.5, 43.3, 44.1, 61.1, 63.6):
//   - one native <button type="button"> per interaction the current Story_State
//     offers, named by its action (the director's `interactions` labels, which
//     come from story-data.js); a button the director disables stays in place
//     with aria-disabled and a plain reason ("Waiting for the guesthouse…");
//   - on each Story_State change, focus moves to the first enabled control;
//   - outcomes are announced in the polite live region (#live);
//   - Captions for the telephone ring, the Bell_Line failing, the silent bell,
//     the Muffled_Bell, the footsteps, the Held_Bell and the Clear_Bell (#captions);
//   - a transcript that mirrors every Investigator line (dialogue.js `accessible`
//     requests), the on-screen text lines, the Captions and the outcomes;
//   - ERROR_RECOVERY shows what failed, that it is a real error and not the
//     story, and the one recovery action ("Start a new night" after unknown-scenario);
//   - every important outcome is stated in text with the values of its Story_Event
//     (e.g. "Saved in the guestbook: Slip S-1, entry 12, 23:59:41"). A value the
//     event does not carry is left out, never filled in.
//
// Two parts, like guide.js and dialogue.js:
//   createAccessibleLayer(options)          a pure controller (no DOM, WebGL or Web Audio)
//   renderAccessibleLayer(elements, intent)  a DOM renderer (textContent only, via ui-helpers.js)
//
//   const elements = findAccessibleElements(document);  // #accessible-layer, #captions, #live
//   const layer = createAccessibleLayer({
//     dispatch: director.dispatch,
//     eventFor,                          // the same builder the canvas raycasts use (task 10.7)
//     skipLine: () => dialogue.skip(),   // see ownsSkip
//     omit: ["ENTER"],                   // T-04 is already the #enter button of the Identity_Frame
//     onRender: (intent) => renderAccessibleLayer({ ...elements, activate: layer.activate }, intent),
//   });
//   director.on(layer.handle);                  // every Story_Director message
//   dialogue = createDialogue({ onIntent: (intent) => { layer.dialogue(intent); renderDialogue(subtitleOnly, intent); }, … });
//   each frame: layer.expire(clock.now());     // same clock as the director's `at`
//
// createAccessibleLayer options:
//   dispatch   the director's dispatch; activate(event) sends eventFor(event) through it
//   onRender   receives each new intent (below), only when something changed
//   eventFor   (type) => the event object to dispatch; default { type }. The canvas
//              raycasts must use the same function, so both paths send identical
//              events, e.g. SELECT_SLIP with the guest name (task 10.7)
//   ownsSkip   default true: the layer renders the recording skip (the director's
//              SKIP_RECORDING interaction) and dialogue.js's "Skip line" control.
//              NOTE for task 10.7: with ownsSkip true, call renderDialogue without
//              its `skip` element (or keep that button hidden), or the page has two
//              "Skip the recording" buttons. With ownsSkip false the layer renders
//              neither skip and dialogue.js keeps its own skip button.
//   skipLine   () => result; what "Skip line" runs. Pass () => dialogue.skip() so the
//              dialogue's guard (no SKIP after the hold ended) still applies; without
//              it the layer dispatches { type: "SKIP" }
//   omit       interaction events another HTML control already offers (T-04 is #enter;
//              the Case_Report may own REPLAY); omitted events get no button and no focus
//
// The layer owns #live and the transcript. Also for task 10.7: call renderDialogue
// without `live`, `announce` and `transcript`, and feed every dialogue intent to
// layer.dialogue(intent); otherwise lines are announced and transcribed twice.
// #connection-status is its own status region: the layer never announces
// connection text (Requirement 62.9, 62.10); a slip disabled while connecting only
// carries a short reason on its button.
//
// Captions come from Story_Director messages (state, story-event, presentation),
// so they show with sound muted or no Web Audio at all (Requirement 40.4). The
// Audio_Director cue log is not read: each captioned cue has exactly one director
// message, and reading both would caption one sound twice.
//
// Each intent (frozen):
//   state        the current Story_State
//   buttons      [{ kind, event, label, enabled, reason, reasonCode, note, target }]
//                kind "interaction" (a director interaction) or "skip-line"
//                (dialogue.js's Skip line, event "SKIP"); reason is the plain text
//                shown while disabled, reasonCode the director's reason
//   focus        the event whose button should take focus now, or null
//   focusReason  "state" (the state change itself), "enabled" (the state's first
//                control became enabled later) or "restore" (the focused button left);
//                the renderer moves focus for "enabled" and "restore" only when focus
//                is not on another control of the page
//   captions     [{ id, text, sound, trigger, seq, at, until }] on screen now, oldest first
//   transcript   [{ seq, kind: "line" | "text" | "caption" | "outcome" | "error", id, text }]
//   announce     text for the live region, or null (one-shot)
//   error        { title, text, statement, reason, action: { event, label, enabled } } | null

import { SCRIPT_LINES } from "./story-data.js";
import { GOT_IT_LABEL, SKIP_LINE_LABEL, SKIP_RECORDING_EVENT, cueFor } from "./dialogue.js";
import { el, setText } from "./ui-helpers.js";

// --- fixed text ---------------------------------------------------------------

/** The Captions of Requirement 40.3; `sound` is the STATE_DEFINITIONS accessible.captions name. */
export const CAPTIONS = Object.freeze({
  "telephone-ring": Object.freeze({ id: "telephone-ring", sound: "telephone ring", text: "[The telephone rings]" }),
  "bell-line-failing": Object.freeze({ id: "bell-line-failing", sound: "Bell_Line failing", text: "[The storm breaks the bell line]" }),
  "silent-bell": Object.freeze({ id: "silent-bell", sound: "silent bell", text: "[The bell does not ring]" }),
  "muffled-bell": Object.freeze({ id: "muffled-bell", sound: "Muffled_Bell", text: "[A muffled bell, dull and wrong]" }),
  footsteps: Object.freeze({ id: "footsteps", sound: "footsteps", text: "[Footsteps behind you]" }),
  "held-bell": Object.freeze({ id: "held-bell", sound: "Held_Bell", text: "[The bell's striker rises and holds]" }),
  "clear-bell": Object.freeze({ id: "clear-bell", sound: "Clear_Bell", text: "[A clear bell rings]" }),
});

export const CAPTION_HOLD_MS = 5000; // a Caption stays this long after its sound starts
export const MAX_CAPTIONS = 3;       // on screen at once; the oldest goes first

/** Plain text beside a disabled button, by the director's reason. */
export const REASON_TEXT = Object.freeze({
  "request-pending": "Waiting for the guesthouse…",
  connecting: "Available once the guesthouse server answers.",
  preparing: "Your slip is being prepared…",
  reading: "Available after the line is read.",
  "recording-ended": "The recording has ended.",
  activated: "The lens is already raised.",
  "cause-pending": "Available once you find what created the second guest.",
  identified: "You have found the cause.",
  selected: "Your choice is made.",
  unavailable: "Not available now.",
  // Player-paced mode
  ringing: "Wait for the phone to ring.",
  acknowledge: "Read the note, then press Got it.",
  manifesting: "Wait for the figure to appear.",
  inspected: "You have looked at the figure.",
});

// Reasons that state an outcome ("You have found the cause.") rather than a wait. Several buttons can be
// disabled for the same one, but the text is shown once, under the first of them.
const OUTCOME_REASONS = new Set(["identified", "selected", "activated"]);

export const REAL_ERROR_STATEMENT = "This is a real error, not part of the story.";
// Requirement 63.6 wording for unknown-scenario (story-data.js RECOVERY_ACTIONS.NEW_NIGHT).
export const SERVER_EVENT_STATEMENT = "This is a real server event, not part of the story.";
export const TRANSCRIPT_LABEL = "Notes"; // the investigator's notes and everything said or shown so far, re-readable on demand

// What failed, by the request the director names in its error (Requirement 43.3).
const FAILED_REQUEST = {
  createScenario: "Opening a new guestbook page failed",
  issueSlip: "Issuing a registration slip failed",
  checkIn: "The check-in failed",
  carbon: "Reading the carbon copy failed",
  trace: "Reading the event trace failed",
  verify: "Verifying the repair failed",
};

// On-screen text lines are prefixed by what carries them in the room.
const TEXT_KIND_LABELS = { Note: "Note", "Desk card": "Desk card", Term: "Term", "Learn text": "Learn" };
// In-world text no `line` message carries: the desk card T-06 (STATE_DEFINITIONS accessible.announce).
const ENTRY_TEXT = { CHECK_IN_READY: ["T-06"] };

const EMPTY_INTENT = deepFreeze({
  state: null, buttons: [], focus: null, focusReason: null, captions: [], transcript: [], announce: null, error: null,
});

// --- small pure helpers ---------------------------------------------------------

function deepFreeze(value) {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.keys(value)) deepFreeze(value[key]);
  }
  return value;
}

const isText = (value) => typeof value === "string" && value.length > 0;
const pair = (value) => (Array.isArray(value) ? value : []);

/** The time of day of a Saved_Time as the Desk_Server wrote it (ISO 8601), else the value itself. */
export function timeOf(savedAt) {
  if (!isText(savedAt)) return null;
  const match = /T(\d{2}:\d{2}:\d{2})/.exec(savedAt);
  return match ? match[1] : savedAt;
}

/** "Slip S-1, entry 12, 23:59:41" from the values present; missing values are left out. */
export function entryText(slip, receipt, savedAt = null) {
  const parts = [];
  if (isText(slip)) parts.push(`Slip ${slip}`);
  if (Number.isInteger(receipt)) parts.push(`entry ${receipt}`);
  const time = timeOf(savedAt);
  if (time) parts.push(time);
  return parts.join(", ");
}

const both = (first, second) => [first, second].filter(Boolean).join(" and ");
const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const labelled = (label) => (isText(label) ? `${label}. ` : "");

/** Join the " / " parts of an on-screen line into one readable sentence. */
function joinParts(parts) {
  return parts.map((part) => part.trim()).filter(Boolean)
    .reduce((text, part) => (text === "" ? part : `${text}${/[.!?…:;]$/.test(text) ? " " : ". "}${part}`), "");
}

/** An on-screen text line as transcript text, from story-data.js only (never a runtime value). */
export function lineText(id) {
  const line = SCRIPT_LINES[id];
  if (!line) return null;
  const body = joinParts(line.parts);
  const prefix = TEXT_KIND_LABELS[line.kind];
  return prefix ? `${prefix}: ${body}` : body;
}

/** The text of an important outcome, from the Story_Event's own values (Requirement 40.5). */
export function outcomeText(message) {
  const m = message ?? {};
  switch (m.name) {
    case "CARBON_EVIDENCE_REVEALED":
      return `The carbon copy shows your first signature. Saved in the guestbook: ${entryText(m.slip, m.receipt, m.savedAt)}.`;
    case "DUPLICATE_RECORD_CONFIRMED": {
      const [firstSlip, secondSlip] = pair(m.slips);
      const [firstReceipt, secondReceipt] = pair(m.receipts);
      const [firstTime, secondTime] = pair(m.savedAt);
      const who = isText(m.guest) ? `the same guest, ${m.guest}` : "the same guest";
      return `${labelled(m.label)}Saved in the guestbook twice for ${who}: `
        + `${both(entryText(firstSlip, firstReceipt, firstTime), entryText(secondSlip, secondReceipt, secondTime))}.`;
    }
    case "APPARITION_MANIFESTED":
      return `${labelled(m.label)}A figure appears in the mirror, linked to the second entry: ${entryText(m.slip, m.receipt)}.`;
    case "SAFE_REPLAY_STARTED": {
      const history = m.history;
      if (!history || !Array.isArray(history.slips)) return null;
      const [firstSlip, secondSlip] = history.slips;
      const [firstReceipt, secondReceipt] = pair(history.receipts);
      return `The earlier entries stay stored in the guestbook: ${both(entryText(firstSlip, firstReceipt), entryText(secondSlip, secondReceipt))}.`;
    }
    case "IDEMPOTENT_RETRY_CONFIRMED":
      return `The guesthouse answered the repaired retry with the original entry: ${entryText(m.slip, m.receipt)}. Verifying the repair…`;
    case "REPAIR_VERIFICATION_PASSED": {
      const counts = m.counts ?? {};
      const measured = [
        Number.isInteger(counts.request_attempts) ? count(counts.request_attempts, "check-in attempt", "check-in attempts") : null,
        Number.isInteger(counts.logical_operations) ? count(counts.logical_operations, "operation", "operations") : null,
        Number.isInteger(counts.entries) ? count(counts.entries, "saved entry", "saved entries") : null,
      ].filter(Boolean).join(", ");
      const entry = entryText(m.slip, m.receipt);
      const detail = measured && entry ? `${measured} (${entry})` : measured || entry;
      return `Repair verified by the guesthouse server${detail ? `: ${detail}` : ""}.`;
    }
    case "REPAIR_VERIFICATION_FAILED":
      return "The repair was not verified.";
    default:
      return null;
  }
}

/** A Bhoot_Vision T-14 label as text, with the values its source carries (Requirement 18.4). */
export function t14Text(detail) {
  if (!detail || !isText(detail.label)) return null;
  const values = Array.isArray(detail.slips)
    ? both(entryText(detail.slips[0], pair(detail.receipts)[0]), entryText(detail.slips[1], pair(detail.receipts)[1]))
    : entryText(detail.slip, detail.receipt);
  const where = Number.isInteger(detail.position) && Number.isInteger(detail.total)
    ? `Bhoot Vision ${detail.position} of ${detail.total}` : "Bhoot Vision";
  return `${where}, ${detail.label}${values ? `: ${values}` : ""}.`;
}

function withoutStatement(message) {
  const text = String(message ?? "").trim();
  for (const statement of [REAL_ERROR_STATEMENT, SERVER_EVENT_STATEMENT]) {
    if (text.endsWith(statement)) return text.slice(0, -statement.length).trim();
  }
  return text;
}

/** The ERROR_RECOVERY panel from the director's error and the state's one RECOVER interaction. */
export function errorView(error, interactions = []) {
  const unknown = error?.reason === "unknown-scenario";
  let title = FAILED_REQUEST[error?.method] ?? "A request to the guesthouse server failed";
  if (unknown) title = "The guesthouse server restarted";
  else if (error?.reason === "internal") title = "The story director hit an internal error";
  const recover = interactions.find((item) => item.event === "RECOVER");
  return {
    title,
    text: withoutStatement(error?.message) || `${title}.`,
    statement: unknown ? SERVER_EVENT_STATEMENT : REAL_ERROR_STATEMENT,
    reason: error?.reason ?? null,
    action: recover ? { event: "RECOVER", label: recover.label || error?.label || null, enabled: recover.enabled === true } : null,
  };
}

const errorAnnouncement = (view) => `${view.title}. ${view.text} ${view.statement}`;

function listOf(interactions) {
  return Array.isArray(interactions) ? interactions.filter((item) => item && typeof item.event === "string") : [];
}

// --- the controller ---------------------------------------------------------------

/** Pure Accessible_Layer controller over Story_Director messages; see the file header. */
export function createAccessibleLayer({
  dispatch = null,
  onRender = null,
  eventFor = (type) => ({ type }),
  ownsSkip = true,
  skipLine = null,
  omit = [],
} = {}) {
  const omitted = new Set(omit);
  let state = null;
  let interactions = [];
  let skip = null;            // dialogue.js's "Skip line" control while a line is held
  let captions = [];
  let transcript = [];
  let errorRecord = null;     // the director's ERROR_RECOVERY description
  let focusPending = false;   // a state change waits for its first enabled control
  let stateChanged = false;   // the message being handled is the state change itself
  let focused = null;         // the event last given focus in this state
  let announcements = [];
  let seq = 0;
  let lastKey = "";
  let intent = EMPTY_INTENT;

  function buttonsOf() {
    const list = [];
    const said = new Set();
    for (const item of interactions) {
      if (omitted.has(item.event) || (!ownsSkip && item.event === SKIP_RECORDING_EVENT)) continue;
      const enabled = item.enabled === true;
      const code = enabled ? null : String(item.reason ?? "unavailable");
      const repeated = code !== null && OUTCOME_REASONS.has(code) && said.has(code);
      if (code !== null) said.add(code);
      list.push({
        kind: "interaction", event: item.event, label: String(item.label || item.target || item.event), enabled,
        reason: code && !repeated ? REASON_TEXT[code] ?? REASON_TEXT.unavailable : null, reasonCode: code,
        note: isText(item.note) ? item.note : null, target: isText(item.target) ? item.target : null,
      });
    }
    if (ownsSkip && skip) {
      list.push({
        kind: "skip-line", event: "SKIP", label: skip.label, enabled: true, reason: null, reasonCode: null, note: null, target: null,
      });
    }
    return list;
  }

  function announce(text) {
    if (isText(text) && announcements.at(-1) !== text) announcements.push(text);
  }

  function record(kind, id, text, { quiet = false } = {}) {
    if (!isText(text)) return;
    transcript.push({ seq: ++seq, kind, id: id ?? null, text });
    if (!quiet) announce(text);
  }

  function raise(id, message, trigger) {
    if (state === "ERROR_RECOVERY") return; // no bell or effect cue in a real error (Requirement 43.8)
    const caption = CAPTIONS[id];
    const at = Number.isFinite(message?.at) ? message.at : null;
    captions = captions.filter((item) => item.id !== id);
    captions.push({
      id, text: caption.text, sound: caption.sound, trigger, seq: seq + 1, at, until: at === null ? null : at + CAPTION_HOLD_MS,
    });
    if (captions.length > MAX_CAPTIONS) captions = captions.slice(-MAX_CAPTIONS);
    record("caption", id, caption.text);
  }

  function emit() {
    const buttons = buttonsOf();
    const candidates = buttons.filter((button) => button.kind === "interaction" && button.enabled);
    let focus = null;
    let focusReason = null;
    if (focusPending && candidates.length > 0) {
      focus = candidates[0].event;
      focusReason = stateChanged ? "state" : "enabled";
      focusPending = false;
    } else if (!focusPending && focused !== null && !buttons.some((button) => button.event === focused) && candidates.length > 0) {
      focus = candidates[0].event;
      focusReason = "restore";
    }
    if (focus !== null) focused = focus;
    stateChanged = false;

    const error = state === "ERROR_RECOVERY" && errorRecord ? errorView(errorRecord, interactions) : null;
    const view = { state, buttons, captions, transcript, error };
    const key = JSON.stringify([state, buttons, captions, transcript.length, transcript.at(-1)?.seq ?? 0, error]);
    const spoken = announcements.length > 0 ? announcements.join(" ") : null;
    announcements = [];
    if (key === lastKey && spoken === null && focus === null) return null;
    lastKey = key;
    intent = deepFreeze(structuredClone({ ...view, focus, focusReason, announce: spoken }));
    if (typeof onRender === "function") onRender(intent);
    return intent;
  }

  function onState(message) {
    state = typeof message.state === "string" ? message.state : null;
    interactions = listOf(message.interactions);
    skip = null; // entering a state ends the line being held (dialogue.js does the same)
    focusPending = true;
    stateChanged = true;
    focused = null;
    if (state === "LOADING" || state === "READY") {
      captions = []; // a new night starts with a clean layer
      transcript = [];
    }
    errorRecord = null;
    if (state === "ERROR_RECOVERY") {
      captions = [];
      errorRecord = message.error ?? { reason: "internal" };
      const view = errorView(errorRecord, interactions);
      record("error", view.reason, errorAnnouncement(view));
    }
    for (const id of ENTRY_TEXT[state] ?? []) record("text", id, lineText(id));
    // The ring plays with ARRIVAL's camera move (audio-director.js RING_MS), not on entering WARNING.
    if (state === "ARRIVAL") raise("telephone-ring", message, "state:ARRIVAL");
    if (state === "EXORCISM") raise("clear-bell", message, "state:EXORCISM");
  }

  function onStoryEvent(message) {
    if (state === "ERROR_RECOVERY") return;
    const trigger = `event:${message.name}`;
    switch (message.name) {
      case "ACKNOWLEDGEMENT_LOST": // every session's lost acknowledgement: the storm cuts the line again
        raise("bell-line-failing", message, trigger);
        raise("silent-bell", message, trigger);
        break;
      case "DUPLICATE_RECORD_CONFIRMED":
        raise("muffled-bell", message, trigger);
        break;
      case "IDEMPOTENT_RETRY_CONFIRMED":
        raise("held-bell", message, trigger);
        break;
      default:
        break;
    }
    record("outcome", message.name, outcomeText(message));
  }

  function onPresentation(message) {
    if (message.phase !== "start" || state === "ERROR_RECOVERY") return;
    if (message.name === "duplicate") raise("footsteps", message, "presentation:duplicate");
    if (message.name === "t14-label") record("outcome", "T-14", t14Text(message.detail));
  }

  function onLine(message) {
    const line = SCRIPT_LINES[message.id];
    // Investigator lines arrive through dialogue.js (layer.dialogue); this is on-screen text.
    if (!line || line.kind === "Investigator") return;
    record("text", message.id, lineText(message.id));
  }

  /** Feed one Story_Director message; returns the new intent, or null when nothing changed. */
  function handle(message) {
    if (!message || typeof message !== "object") return null;
    switch (message.type) {
      case "state":
        onState(message);
        break;
      case "interactions":
        if (message.state !== state) return null; // late, for a state already left
        interactions = listOf(message.interactions);
        break;
      case "story-event":
        onStoryEvent(message);
        break;
      case "presentation":
        onPresentation(message);
        break;
      case "line":
        onLine(message);
        break;
      default:
        return null;
    }
    return emit();
  }

  /** Feed one dialogue.js intent: its transcript entry, announcement and skip control. */
  function dialogue(next) {
    if (!next || typeof next !== "object") return null;
    if (next.accessible && isText(next.accessible.text)) {
      const { id, medium, text } = next.accessible;
      record("line", id, `${cueFor(medium).label}: ${text}`, { quiet: true });
    }
    if (isText(next.announce)) announce(next.announce);
    const control = next.skipControl;
    // The recording skip is the director's SKIP_RECORDING interaction; only "Skip line" comes from here.
    skip = control && control.visible && control.event === "SKIP"
      ? { label: control.needsAck ? GOT_IT_LABEL : control.label || SKIP_LINE_LABEL } : null;
    return emit();
  }

  /** A button press: the same event a canvas raycast sends. Ignored unless offered and enabled. */
  function activate(event) {
    const button = buttonsOf().find((item) => item.event === event);
    if (!button || !button.enabled) return { accepted: false };
    if (button.kind === "skip-line") {
      if (typeof skipLine === "function") return skipLine() ?? { accepted: false };
      return typeof dispatch === "function" ? dispatch({ type: "SKIP" }) ?? { accepted: false } : { accepted: false };
    }
    if (typeof dispatch !== "function") return { accepted: false };
    return dispatch(eventFor(event)) ?? { accepted: false };
  }

  /** Display tick: drop Captions whose time has passed. Never dispatches. */
  function expire(now) {
    if (!Number.isFinite(now)) return null;
    const kept = captions.filter((item) => item.until === null || now < item.until);
    if (kept.length === captions.length) return null;
    captions = kept;
    return emit();
  }

  return {
    handle,
    dialogue,
    activate,
    expire,
    get ownsSkip() { return ownsSkip; },
    get intent() { return intent; },
  };
}

// --- rendering (textContent only, Requirement 44.1) ----------------------------------

export const ELEMENT_IDS = Object.freeze({ layer: "accessible-layer", captions: "captions", live: "live" });

/** The index.html containers the layer binds to (task 8.1). */
export function findAccessibleElements(doc = globalThis.document) {
  const find = (id) => (doc && typeof doc.getElementById === "function" ? doc.getElementById(id) : null);
  return { layer: find(ELEMENT_IDS.layer), captions: find(ELEMENT_IDS.captions), live: find(ELEMENT_IDS.live), doc };
}

function browserRaf(callback) {
  if (typeof globalThis.requestAnimationFrame === "function") globalThis.requestAnimationFrame(callback);
  else callback();
}

/**
 * announce(text) for one live region. Like ui-helpers.js createAnnouncer it clears
 * the region and sets the text on the next frame, so a repeat is announced again;
 * unlike it, texts that arrive in the same frame are joined instead of dropped, so
 * an outcome and the line that follows it are both read. Pass raf: null to set at once.
 */
export function createLiveAnnouncer(liveEl, { raf = browserRaf } = {}) {
  let queue = [];
  let scheduled = false;
  const flush = () => {
    scheduled = false;
    const text = queue.join(" ");
    queue = [];
    liveEl.textContent = text;
  };
  return function announce(text) {
    if (!liveEl || !isText(text)) return;
    if (queue.at(-1) !== text) queue.push(text);
    if (scheduled) return;
    liveEl.textContent = "";
    if (typeof raf === "function") {
      scheduled = true;
      raf(flush);
    } else {
      flush();
    }
  };
}

const announcers = new WeakMap();
const views = new WeakMap();
const captionKeys = new WeakMap();

function announcerFor(live) {
  if (!live) return null;
  if (!announcers.has(live)) announcers.set(live, createLiveAnnouncer(live));
  return announcers.get(live);
}

function viewFor(container, doc) {
  if (views.has(container)) return views.get(container);
  const errorTag = el("p", { className: "bt-a11y-error__tag", doc });
  const errorTitle = el("h2", { className: "bt-a11y-error__title", doc });
  const errorText = el("p", { className: "bt-a11y-error__text", doc });
  const errorBox = el("section", {
    className: "bt-a11y-error", attrs: { "data-real": "error", "aria-label": "Real error" }, children: [errorTag, errorTitle, errorText], doc,
  });
  const actions = el("div", { className: "bt-a11y-actions", doc });
  const list = el("ol", { className: "bt-a11y-transcript__list", doc });
  // A deliberate panel, opened by the "Notes" button in the top-right cluster (#notes-toggle), never by a stray click.
  const closeButton = el("button", { className: "bt-a11y-button bt-a11y-notes-close", text: "Close notes", attrs: { type: "button" }, doc });
  const heading = el("h2", { className: "bt-a11y-transcript__title", text: TRANSCRIPT_LABEL, doc });
  const transcriptBox = el("section", {
    className: "bt-a11y-transcript", attrs: { id: "notes-panel", "aria-label": TRANSCRIPT_LABEL },
    children: [el("div", { className: "bt-a11y-transcript__head", children: [heading, closeButton], doc }), list], doc,
  });
  errorBox.hidden = true;
  actions.hidden = true;
  transcriptBox.hidden = true;
  setText(container, "");
  for (const part of [errorBox, actions, transcriptBox]) container.appendChild(part);
  const toggle = typeof doc.getElementById === "function" ? doc.getElementById("notes-toggle") : null;
  const notes = {
    toggle, open: false,
    set(on, { refocus = true } = {}) {
      notes.open = !!on && !!toggle;
      transcriptBox.hidden = !notes.open;
      toggle?.setAttribute("aria-expanded", notes.open ? "true" : "false");
      if (notes.open) closeButton.focus?.();
      else if (refocus && on === false && toggle && doc.activeElement && transcriptBox.contains?.(doc.activeElement)) toggle.focus?.();
    },
  };
  toggle?.addEventListener("click", () => notes.set(!notes.open));
  closeButton.addEventListener("click", () => notes.set(false));
  doc.addEventListener?.("keydown", (e) => { if (e.key === "Escape" && notes.open) notes.set(false); });
  const idBase = isText(container.id) ? container.id : ELEMENT_IDS.layer;
  const view = { doc, idBase, errorBox, errorTag, errorTitle, errorText, actions, list, transcriptBox, notes, controls: new Map(), firstSeq: null, shownSeq: 0 };
  views.set(container, view);
  return view;
}

function controlFor(view, event) {
  if (view.controls.has(event)) return view.controls.get(event);
  const { doc } = view;
  const slug = event.toLowerCase().replace(/[^a-z0-9]+/g, "-");
  const node = el("button", { className: "bt-a11y-button", attrs: { type: "button", "data-event": event }, doc });
  const reason = el("p", { className: "bt-a11y-reason", attrs: { id: `${view.idBase}-${slug}-reason` }, doc });
  const note = el("p", { className: "bt-a11y-note", attrs: { id: `${view.idBase}-${slug}-note` }, doc });
  const wrapper = el("div", { className: "bt-a11y-action", attrs: { "data-event": event }, children: [node, reason, note], doc });
  const control = { event, node, reason, note, wrapper, activate: null };
  node.addEventListener("click", () => {
    if (node.getAttribute("aria-disabled") === "true") return; // focusable, but does nothing (Requirement 25.4)
    if (typeof control.activate === "function") control.activate(event);
  });
  view.controls.set(event, control);
  return control;
}

function showButton(control, button, activate) {
  const { node, reason, note } = control;
  control.activate = activate;
  setText(node, button.label);
  node.setAttribute("aria-disabled", button.enabled ? "false" : "true");
  node.setAttribute("data-kind", button.kind);
  if (button.target) node.setAttribute("data-target", button.target);
  else node.removeAttribute("data-target");
  setText(reason, button.reason ?? "");
  reason.hidden = !button.reason;
  setText(note, button.note ?? "");
  note.hidden = !button.note;
  const described = [button.reason ? reason.getAttribute("id") : null, button.note ? note.getAttribute("id") : null].filter(Boolean);
  if (described.length > 0) node.setAttribute("aria-describedby", described.join(" "));
  else node.removeAttribute("aria-describedby");
}

function renderButtons(view, buttons, activate) {
  const wanted = new Set(buttons.map((button) => button.event));
  for (const [event, control] of view.controls) {
    if (!wanted.has(event)) {
      control.wrapper.remove();
      view.controls.delete(event);
    }
  }
  let previous = null;
  for (const button of buttons) {
    const control = controlFor(view, button.event);
    showButton(control, button, activate);
    const expected = previous ? previous.nextSibling : view.actions.firstChild;
    // Moved only when out of place, so a focused button keeps its focus.
    if (expected !== control.wrapper) view.actions.insertBefore(control.wrapper, expected ?? null);
    previous = control.wrapper;
  }
  view.actions.hidden = buttons.length === 0;
}

function renderTranscript(view, entries) {
  const first = entries[0]?.seq ?? null;
  if (first !== view.firstSeq || entries.length === 0) {
    setText(view.list, ""); // a new night: start the transcript again
    view.shownSeq = 0;
    view.firstSeq = first;
  }
  for (const entry of entries) {
    if (entry.seq <= view.shownSeq) continue;
    view.list.appendChild(el("li", {
      className: `bt-a11y-entry bt-a11y-entry--${entry.kind}`, attrs: { "data-kind": entry.kind, "data-id": entry.id }, text: entry.text, doc: view.doc,
    }));
    view.shownSeq = entry.seq;
  }
  // The Notes button appears with the first note; the panel itself stays closed until the player opens it.
  if (view.notes.toggle) view.notes.toggle.hidden = entries.length === 0;
  if (entries.length === 0 && view.notes.open) view.notes.set(false, { refocus: false });
}

function renderCaptions(box, captions, doc) {
  const key = JSON.stringify(captions.map((caption) => [caption.id, caption.seq]));
  if (captionKeys.get(box) === key) return;
  captionKeys.set(box, key);
  setText(box, "");
  for (const caption of captions) {
    box.appendChild(el("p", { className: "bt-caption", attrs: { "data-caption": caption.id }, text: caption.text, doc }));
  }
}

function focusIsFree(doc, container, captions) {
  const active = doc?.activeElement ?? null;
  if (!active || active === doc.body || active === doc.documentElement) return true;
  return [container, captions].some((box) => box && typeof box.contains === "function" && box.contains(active));
}

/**
 * Show one intent. elements:
 *   layer     #accessible-layer: the error panel, the buttons and the transcript
 *   captions  #captions (optional)
 *   live      #live, the polite live region; or announce, an announce(text) function
 *   activate  the controller's activate(event); each button calls it on click, Enter or Space
 *   doc       the document for new elements (default: the layer's ownerDocument)
 */
export function renderAccessibleLayer(elements = {}, intent = null) {
  if (!intent) return elements;
  const { layer: container, captions: captionBox, activate = null } = elements;
  const doc = elements.doc ?? container?.ownerDocument ?? globalThis.document;
  if (container) {
    const view = viewFor(container, doc);
    const { error } = intent;
    view.errorBox.hidden = !error;
    setText(view.errorTag, error ? error.statement : "");
    setText(view.errorTitle, error ? error.title : "");
    setText(view.errorText, error ? error.text : "");
    view.errorBox.setAttribute("data-reason", error?.reason ?? "");
    renderButtons(view, intent.buttons, activate);
    renderTranscript(view, intent.transcript);
    if (intent.focus) {
      const control = view.controls.get(intent.focus);
      if (control && (intent.focusReason === "state" || focusIsFree(doc, container, captionBox))) control.node.focus();
    }
  }
  if (captionBox) renderCaptions(captionBox, intent.captions, doc);
  if (intent.announce) {
    const announce = typeof elements.announce === "function" ? elements.announce : announcerFor(elements.live);
    if (announce) announce(intent.announce);
  }
  return elements;
}

// Default look: native buttons at least 44 × 44 CSS px (Requirement 25.3, 42.2), the
// error panel styled like the Connection_Status (a real system message, not story
// text), the transcript folded into a <details>. Low specificity (:where) so
// scene3d.css can override any of it; colours fall back to the scene3d.css palette.
export const ACCESSIBLE_CSS = `
:where(.bt-a11y-actions) { display: flex; flex-wrap: wrap; justify-content: center; gap: 0.5rem; flex-basis: 100%; }
:where(.bt-a11y-actions, .bt-a11y-error, .bt-a11y-transcript, .bt-a11y-reason, .bt-a11y-note)[hidden] { display: none; }
:where(.bt-a11y-action) { display: flex; flex-direction: column; align-items: center; gap: 0.25rem; max-width: 24rem; }
:where(.bt-a11y-button) {
  min-width: 44px; min-height: 44px; padding: 0.6rem 1.1rem; border: 1px solid var(--brass-400, #c99b45); border-radius: 3px;
  background: rgba(9, 9, 12, 0.85); color: var(--ink-lamp, #efe6cf); font: 500 1rem / 1.25 system-ui, sans-serif;
  letter-spacing: 0.04em; cursor: pointer; touch-action: manipulation;
}
:where(.bt-a11y-button):focus-visible { outline: 3px solid var(--focus, #e6c97f); outline-offset: 2px; }
:where(.bt-a11y-button)[aria-disabled="true"] { border-style: dashed; color: var(--ink-muted, #cfc4a8); cursor: not-allowed; }
:where(.bt-a11y-reason, .bt-a11y-note) {
  margin: 0; color: var(--ink-soft, #d9cfb6); font: 400 0.875rem / 1.35 system-ui, sans-serif; text-align: center;
}
:where(.bt-a11y-error) {
  flex-basis: 100%; box-sizing: border-box; padding: 0.75rem 1rem; border: 1px solid var(--sys-line, #3a4250); border-radius: 6px;
  background: var(--sys-bg, #0e1116); color: var(--sys-text, #e8e6df); font: 0.9375rem / 1.45 ui-monospace, monospace; text-align: left;
}
:where(.bt-a11y-error__tag) { margin: 0 0 0.25rem; color: var(--sys-amber, #f0b44c); font-size: 0.8125rem; letter-spacing: 0.04em; }
:where(.bt-a11y-error__title) { margin: 0 0 0.25rem; font-size: 1rem; }
:where(.bt-a11y-error__text) { margin: 0; }
:where(.bt-a11y-transcript) {
  position: fixed; top: 4rem; right: 0.75rem; z-index: 7; box-sizing: border-box; width: min(26rem, calc(100vw - 1.5rem));
  max-height: min(70vh, 34rem); display: flex; flex-direction: column; padding: 0.6rem 0.75rem; text-align: left;
  border: 1px solid var(--brass-400, #c99b45); border-radius: 6px; background: rgba(7, 8, 11, 0.96); box-shadow: 0 16px 50px rgba(0, 0, 0, 0.7);
  color: var(--ink-soft, #d9cfb6); font: 400 0.9375rem / 1.45 system-ui, sans-serif;
}
:where(.bt-a11y-transcript__head) { display: flex; align-items: center; justify-content: space-between; gap: 0.5rem; }
:where(.bt-a11y-transcript__title) { margin: 0; font-size: 1rem; letter-spacing: 0.08em; text-transform: uppercase; color: var(--brass-200, #e6c97f); }
:where(.bt-a11y-transcript__list) { overflow: auto; margin: 0.4rem 0 0; padding: 0 0 0 1.4rem; }
:where(.bt-caption) { margin: 0; }
`;

/** Add the default Accessible_Layer styles once (a static stylesheet; no runtime values). */
export function installAccessibleStyles(doc = globalThis.document) {
  if (!doc || typeof doc.createElement !== "function") return null;
  const existing = typeof doc.getElementById === "function" ? doc.getElementById("bt-a11y-style") : null;
  if (existing) return existing;
  const style = doc.createElement("style");
  style.id = "bt-a11y-style";
  style.textContent = ACCESSIBLE_CSS;
  (doc.head ?? doc.body)?.appendChild(style);
  return style;
}
