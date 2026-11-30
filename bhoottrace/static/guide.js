// BhootTrace 1.0 — "The Guest Who Never Left": the Guide (Objectives and Hints).
//
// Requirement 24, 12.4 and 62.13. The player always knows what to do next
// without being told why the haunting happens: one current Objective, then a
// ladder when the player is idle: 5 s the target pulses, 10 s a short line saying
// where to look, 15 s an explicit instruction and the matching button emphasised.
// A hint helps the player find the object; it never solves a choice and nothing
// is ever done for the player.
//
// Two parts:
//   createGuide({ clock, onRender })  a pure controller (no DOM, WebGL or Web Audio)
//   renderGuide(container, intent)    a tiny DOM renderer (textContent only, via ui-helpers.js)
//
//   const guide = createGuide({ clock, onRender: (intent) => renderGuide(box, intent) });
//   director.on(guide.handle);        // every Story_Director message
//   connection.on(guide.connection);  // every connection.js status { phase, text }
//   guide.activity();                 // pointer, key or touch input, and every player dispatch
//   guide.intent                      // the current render intent (frozen)
//   guide.dispose()                   // stop the timers; later input is ignored
//
// `clock` is { setTimer(fn, ms), clearTimer(id) }, the same shape the
// Story_Director takes; it defaults to setTimeout/clearTimeout. `onRender`
// receives each new intent, only when it changed:
//   objective   { id, text } | null     text is always OBJECTIVES[id].text from story-data.js
//   hint        { text } | null         10 s: locationHint(events); 15 s: explicitHint(targets)
//   emphasis    { events } | null       15 s: the events whose Accessible_Layer buttons get emphasised
//   highlight   { targets, events } | null  the plain target names of the enabled interactions the
//                                       Objective names, in state order (STATE_DEFINITIONS
//                                       `target`, e.g. "registration slip"). A choice state lists
//                                       every choice: highlight all of them with equal weight, so
//                                       the Guide never points at the right answer.
//   connection  { phase, text } | null  the Connection_Status text shown in place of O-02
//
// Rules:
//   - The Objective comes from the `state` message (the same transition,
//     Requirement 24.1) or a later `objective` message for the same state (O-01
//     after the recording, Requirement 12.4). Only its id is read; the text is
//     looked up in OBJECTIVES.
//   - An Objective is shown only while the interaction it names is available
//     and enabled (Requirement 24.2). The interactions an Objective names are
//     the player actions of the states Table 2 (and design §5.2) list for it,
//     except the recording skip (OBJECTIVE_EVENTS). When the state offers one
//     of them, the Objective shows while at least one is enabled; a pending
//     request, a line still being read or a choice already made hides it. When
//     the state offers none, the Objective is a watch-or-read goal (O-01, O-04,
//     O-05 in REALITY_REVEAL, O-07, O-CARBON) and shows only in the states
//     listed for it, so O-02 never lingers in CHECK_IN_PENDING.
//   - Highlight and Hint run only while the Objective waits for a player action
//     (Requirement 24.3). Input restarts the countdown; it does not take away a
//     highlight or Hint already shown, so moving the pointer to read a Hint
//     never hides it. A state change removes both (Requirement 24.5), as does
//     the Objective's interaction becoming unavailable.
//   - At most one Objective and one Hint at a time; each replaces the earlier
//     one (Requirement 24.4).
//   - While CHECK_IN_READY waits for the first successful Health_Check of this
//     page load, the Connection_Status text replaces O-02 and nothing is
//     highlighted (Requirement 62.13). The first success is a connection.js
//     status with phase "ready", the director's `health` message, or a
//     SELECT_SLIP interaction no longer disabled as "connecting". From then on
//     Requirement 58.10 applies: O-02 shows as soon as the slip is enabled.

import { HINTS, OBJECTIVES, STATE_DEFINITIONS } from "./story-data.js";
import { el, setText } from "./ui-helpers.js";

// The hint ladder (owner feedback: help without taking over). Input restarts the count; each rung only adds.
export const HIGHLIGHT_AFTER_MS = 5000;  // 5 s idle: the object (and its tag) pulses
export const HINT_AFTER_MS = 10000;      // 10 s idle: one short line saying where to look
export const EXPLICIT_AFTER_MS = 15000;  // 15 s idle: an explicit instruction and the matching button emphasised
// Player-paced events (the story director offers them in playerPaced mode). They are not in every
// STATE_DEFINITIONS row, so the Guide accepts them whenever a state enables them.
export const PACED_EVENTS = Object.freeze(["PICK_UP_RECEIVER", "INSPECT_APPARITION", "PROCEED_TO_REPAIR"]);

// Where to look, per interaction. Short, physical, and never the answer to a choice.
const LOCATION_HINTS = Object.freeze({
  PICK_UP_RECEIVER: "The telephone is the ringing object on the left of the desk.",
  SELECT_SLIP: "The registration slip lies on the desk, in front of you.",
  "CHOOSE_NEW_SLIP+CHOOSE_CARBON": "A fresh slip pad and a carbon corner both lie on the desk, near the bell.",
  CHOOSE_NEW_SLIP: "The fresh slip pad lies on the desk, near the bell.",
  CHOOSE_CARBON: "The carbon paper is the thin sheet under the edge of the slip.",
  CHOOSE_RECONSTRUCT: "The carbon sheet is on the desk, near the guestbook.",
  INSPECT_APPARITION: "The mirror is at the right edge of the room.",
  ACTIVATE_LENS: "Look at the desk, left of the guestbook.",
  CHOOSE_CAUSE_BELL: "The guestbook and everything that touched it are on the desk.",
  PROCEED_TO_REPAIR: "The button is in the action area at the bottom of the screen.",
  CHOOSE_CREATE_SLIP: "Two slips lie on the desk. Think about what the guesthouse remembers.",
});
// Requirement 62.9 wording; connection.js normally sends its own text.
export const DEFAULT_CONNECTION_TEXT = "Connecting to the guesthouse server…";
// Requirement 62.9: the text is marked as the real server connection.
export const CONNECTION_LABEL = "Real server connection, not part of the story:";

// Skipping the recording is a convenience, not what O-01 asks for (Requirement 12.3).
const NOT_A_GOAL = new Set(["SKIP_RECORDING"]);

/** OBJECTIVE_EVENTS["O-03"] -> ["CHOOSE_NEW_SLIP", "CHOOSE_CARBON"]; [] for a watch-or-read Objective. */
export const OBJECTIVE_EVENTS = Object.freeze(Object.fromEntries(
  Object.values(OBJECTIVES).map((objective) => {
    const events = objective.states.flatMap((name) => STATE_DEFINITIONS[name].interactions.map((item) => item.event));
    return [objective.id, Object.freeze([...new Set(events)].filter((event) => !NOT_A_GOAL.has(event)))];
  }),
));

const EMPTY_INTENT = Object.freeze({ objective: null, hint: null, highlight: null, emphasis: null, connection: null });

const browserClock = () => ({
  setTimer: (fn, ms) => globalThis.setTimeout(fn, ms),
  clearTimer: (id) => globalThis.clearTimeout(id),
});

function freezeIntent(intent) {
  for (const value of Object.values(intent)) {
    if (value && typeof value === "object") {
      if (Array.isArray(value.targets)) Object.freeze(value.targets);
      if (Array.isArray(value.events)) Object.freeze(value.events);
      Object.freeze(value);
    }
  }
  return Object.freeze(intent);
}

function listOf(interactions) {
  return Array.isArray(interactions) ? interactions.filter((item) => item && typeof item.event === "string") : [];
}

/**
 * What the Guide shows for one moment of the story, without timers:
 * { objective, targets, connection }. `targets` is non-null only while the
 * Objective waits for a player action, which is when highlight and Hint may run.
 */
export function guideView({ state = null, objectiveId = null, interactions = [], healthy = false, status = null } = {}) {
  if (state === "CHECK_IN_READY" && !healthy) {
    const text = typeof status?.text === "string" && status.text.trim() !== "" ? status.text : DEFAULT_CONNECTION_TEXT;
    return { objective: null, targets: null, events: null, connection: { phase: status?.phase ?? "connecting", text } };
  }
  const objective = Object.hasOwn(OBJECTIVES, objectiveId ?? "") ? OBJECTIVES[objectiveId] : null;
  const shown = objective ? { id: objective.id, text: objective.text } : null;
  const named = [...(objective ? OBJECTIVE_EVENTS[objective.id] : []), ...PACED_EVENTS];
  const offered = listOf(interactions).filter((item) => named.includes(item.event));
  const enabled = offered.filter((item) => item.enabled === true);
  if (offered.length === 0) {
    // A watch-or-read goal: nothing to wait for, so no highlight and no Hint.
    return { objective: objective && objective.states.includes(state) ? shown : null, targets: null, events: null, connection: null };
  }
  if (enabled.length === 0) return { objective: null, targets: null, events: null, connection: null };
  const targets = [...new Set(enabled.map((item) => String(item.target ?? item.event)))];
  const events = [...new Set(enabled.map((item) => item.event))];
  return { objective: shown, targets, events, connection: null };
}

/** The one short "where to look" line for the events a state waits for, or null. */
export function locationHint(events) {
  const list = Array.isArray(events) ? events : [];
  const joined = [...list].sort().join("+");
  const direct = Object.entries(LOCATION_HINTS).find(([key]) => key.includes("+") && key.split("+").sort().join("+") === joined);
  if (direct) return direct[1];
  for (const event of list) if (LOCATION_HINTS[event]) return LOCATION_HINTS[event];
  return null;
}

/** The explicit rung: names every enabled object with equal weight (never the answer to a choice). */
export function explicitHint(targets) {
  const names = (Array.isArray(targets) ? targets : []).map(String);
  if (names.length === 0) return null;
  const objects = names.length === 1 ? `the ${names[0]}` : `one of: ${names.join(", ")}`;
  return `Click ${objects}, or press the glowing button below.`;
}

export function createGuide({
  clock = browserClock(),
  onRender = null,
  highlightAfterMs = HIGHLIGHT_AFTER_MS,
  hintAfterMs = HINT_AFTER_MS,
  explicitAfterMs = EXPLICIT_AFTER_MS,
} = {}) {
  if (!clock || typeof clock.setTimer !== "function" || typeof clock.clearTimer !== "function") {
    throw new TypeError("createGuide needs a clock with setTimer and clearTimer");
  }
  let state = null;
  let objectiveId = null;  // the Objective the director gave the current state
  let interactions = [];
  let healthy = false;     // a Health_Check of this page load succeeded
  let status = null;       // the latest connection.js status before that
  let escalation = 0;      // 0 nothing, 1 pulse, 2 + location hint, 3 + explicit line and button emphasis
  let waitKey = null;      // the wait the timers belong to; a new wait restarts them
  let timers = [];
  let disposed = false;
  let intent = EMPTY_INTENT;
  let intentKey = JSON.stringify(EMPTY_INTENT);

  function clearTimers() {
    for (const id of timers) clock.clearTimer(id);
    timers = [];
  }

  function arm() {
    clearTimers();
    if (escalation < 1) timers.push(clock.setTimer(() => escalate(1), highlightAfterMs));
    if (escalation < 2) timers.push(clock.setTimer(() => escalate(2), hintAfterMs));
    if (escalation < 3) timers.push(clock.setTimer(() => escalate(3), explicitAfterMs));
  }

  function escalate(level) {
    if (disposed || waitKey === null || level <= escalation) return;
    escalation = level;
    update();
  }

  function render(view) {
    const waiting = !!view.targets;
    let hintText = null;
    if (state === "ERROR_RECOVERY") hintText = null; // a real error is stated outside the story (Requirement 43.3)
    else if (waiting && escalation >= 3) hintText = explicitHint(view.targets);
    else if (waiting && escalation >= 2) hintText = locationHint(view.events) ?? HINTS[view.objective?.id]?.text ?? null;
    const next = {
      objective: view.objective ? { ...view.objective } : null,
      hint: hintText ? { text: hintText } : null,
      highlight: waiting && escalation >= 1 ? { targets: [...view.targets], events: [...view.events] } : null,
      emphasis: waiting && escalation >= 3 ? { events: [...view.events] } : null,
      connection: view.connection ? { ...view.connection } : null,
    };
    const key = JSON.stringify(next);
    if (key === intentKey) return;
    intentKey = key;
    intent = freezeIntent(next);
    if (typeof onRender === "function") onRender(intent);
  }

  function update() {
    const view = guideView({ state, objectiveId, interactions, healthy, status });
    const key = view.targets ? JSON.stringify([state, view.objective?.id ?? null, view.targets]) : null;
    if (key !== waitKey) {
      // A new wait, or none: drop the old highlight and Hint and start counting again.
      clearTimers();
      escalation = 0;
      waitKey = key;
      if (key !== null) arm();
    }
    render(view);
  }

  function noteHealth() {
    // SELECT_SLIP is disabled as "connecting" only until a Health_Check succeeded (Requirement 62.8).
    if (interactions.some((item) => item.event === "SELECT_SLIP" && item.reason !== "connecting")) healthy = true;
  }

  /** Feed one Story_Director message; returns the current intent. */
  function handle(message) {
    if (disposed || !message || typeof message !== "object") return intent;
    switch (message.type) {
      case "state":
        state = typeof message.state === "string" ? message.state : null;
        objectiveId = message.objective?.id ?? null;
        interactions = listOf(message.interactions);
        // The previous state's Hint and highlight go with it (Requirement 24.5).
        clearTimers();
        escalation = 0;
        waitKey = null;
        noteHealth();
        update();
        break;
      case "objective":
        if (message.state !== state) return intent; // late, for a state already left
        objectiveId = message.id ?? null;
        update();
        break;
      case "interactions":
        if (message.state !== state) return intent;
        interactions = listOf(message.interactions);
        noteHealth();
        update();
        break;
      case "health":
        if (message.ok === true) {
          healthy = true;
          update();
        }
        break;
      default:
        break;
    }
    return intent;
  }

  /** Feed one connection.js status { phase: "connecting" | "waking" | "ready" | "unreachable", text }. */
  function connection(next) {
    if (disposed || !next || typeof next !== "object") return intent;
    if (next.phase === "ready") healthy = true;
    else status = { phase: String(next.phase ?? "connecting"), text: next.text };
    update();
    return intent;
  }

  /** Player input or a player dispatch: restart the inactivity countdown. */
  function activity() {
    if (!disposed && waitKey !== null) arm();
  }

  function dispose() {
    disposed = true;
    clearTimers();
  }

  return {
    handle,
    connection,
    activity,
    dispose,
    get intent() { return intent; },
  };
}

/**
 * Show an intent in `container` as plain text (Requirement 44.1): the
 * Connection_Status text with its real-connection label, or the Objective,
 * then the Hint. The highlight is drawn by the 3D renderer and the
 * Accessible_Layer, not here. Returns the container.
 */
export function renderGuide(container, intent, { doc = container?.ownerDocument ?? globalThis.document } = {}) {
  if (!container) return null;
  const view = intent ?? EMPTY_INTENT;
  setText(container, "");
  if (view.connection) {
    container.appendChild(el("p", {
      className: "guide-connection",
      attrs: { "data-real": "connection", "data-phase": view.connection.phase },
      doc,
      children: [
        el("span", { className: "guide-connection-label", text: CONNECTION_LABEL, doc }),
        " ",
        el("span", { className: "guide-connection-text", text: view.connection.text, doc }),
      ],
    }));
  } else if (view.objective) {
    container.appendChild(el("p", {
      className: "guide-objective", attrs: { "data-objective": view.objective.id }, text: view.objective.text, doc,
    }));
  }
  if (view.hint) {
    container.appendChild(el("p", { className: "guide-hint", attrs: { "data-voice": "investigator" }, text: view.hint.text, doc }));
  }
  container.hidden = !(view.connection || view.objective || view.hint);
  return container;
}
