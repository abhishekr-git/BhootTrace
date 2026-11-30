// BhootTrace 1.0 — "The Guest Who Never Left": the Fallback_Scene (task 9.4).
//
// The labelled 2D view for a browser without WebGL (Requirements 2.5, 28.11,
// 41.1–41.3, 42.5). It mounts <template id="fallback-desk"> (the old 2D desk
// markup from index.html) into #fallback-root, loads scene.css only now, shows
// the label "WebGL is unavailable — this is a 2D fallback, not real-time 3D" and
// draws the same Story_Director messages the 3D path draws:
//   arrival      the slip (its Slip_Id blank until the Slip_Issuer returns it),
//                the guest name in ink after CHECK_IN_REQUESTED, the bell
//   silence      the still bell after every ACKNOWLEDGEMENT_LOST, T-07 and T-08,
//                and the T-09 / T-10 choices
//   carbon rows  the Entries of the latest carbon read a Story_Event carries
//                (CARBON_EVIDENCE_REVEALED, DUPLICATE_RECORD_CONFIRMED,
//                BHOOT_VISION_ACTIVATED), textContent only
//   keys         the Missing_Key with the second Receipt for the duplicate, the
//                Room_Token with the Original_Receipt for the Safe_Retry
//   Bhoot Vision each T-14 label as annotated text (Table 4 object, technical
//                meaning, the label's Event_Id, Slip_Id and Receipt), in the
//                order the director presents them
//   repair       the T-15 / T-16 choice slips, the warning, the chosen slip
//   replay       the earlier Entries stated as still stored, the Held_Bell, the
//                verified counts, the ending lines
// Every Script_Line comes from story-data.js through the director's `line`
// messages (plus the desk card T-06 on CHECK_IN_READY, as in the 3D path); the
// old narration (#setting) is cleared and reused as the place lines are written.
//
//   const fallback = mountFallbackScene({ doc: document, dispatch: director.dispatch });
//   director.on(fallback.handle);        // every Story_Director message
//   fallback.dispose();                  // remove the desk, its stylesheet and listeners
//
// mountFallbackScene options:
//   doc       the document (default globalThis.document)
//   root      #fallback-root (default doc.getElementById("fallback-root"))
//   template  <template id="fallback-desk"> (default by id)
//   dispatch  the Story_Director's dispatch; required
//   eventFor  (type) => the event to dispatch; default { type }, and SELECT_SLIP
//             carries guest: the value of the one shared #guest-name-input. Pass
//             the Accessible_Layer's builder so both send identical events
//   clock     { setTimer, clearTimer } (default setTimeout); holdMs (default 1000)
//
// Requests: none. This module gets no api object; every request is the
// director's. It dispatches only director events: the player events of the desk
// controls, and ANIMATION_DONE { name } holdMs after each presentation starts.
// NOTE for task 10.7: in fallback mode this module is the presentation layer, so
// no other module should send ANIMATION_DONE for these presentations.
//
// Controls: the Accessible_Layer buttons stay the primary controls. Like the 3D
// canvas, the mounted desk is aria-hidden and its buttons are out of the tab
// order (tabindex -1); a click sends the same event as the matching Accessible_Layer
// button, and only while the director offers that interaction enabled. Old
// scene.js controls with no director event are hidden.
//
// The template's own name field (#guest-name and its label) is removed on mount:
// #guest-name-input in the Identity_Frame is the one name field (task 8.1 note).
// The Identity_Frame, Subtitles, Captions, Guide and Case_Report stay outside
// #fallback-root and are driven by their own modules; body[data-phase] is
// "fallback" while mounted. NOTE for task 10.7: scene3d.css hides the
// Identity_Frame only in phase "play", so after T-04 the host decides how the
// Identity_Frame (and #guest-name-input inside it) shows in fallback mode.

import { SCRIPT_LINES } from "./story-data.js";
import { CAPTIONS, entryText, outcomeText } from "./accessible-layer.js";
import { cueFor } from "./dialogue.js";
import { el, setText } from "./ui-helpers.js";

export const FALLBACK_LABEL = "WebGL is unavailable — this is a 2D fallback, not real-time 3D";
export const SCENE_CSS_HREF = "/static/scene.css";
export const STYLESHEET_ID = "fallback-scene-css";
export const GUEST_INPUT_ID = "guest-name-input";
export const PRESENTATION_HOLD_MS = 1000;

/** Ids of the fallback-desk template this module binds to. */
export const TEMPLATE_IDS = Object.freeze([
  "setting", "arrival", "guest-name", "bell", "check-in", "guestbook", "carbon", "carbon-corner", "carbon-rows",
  "continue", "explanation", "silence", "bell-caption", "silence-text", "lift-carbon", "fresh-slip",
  "read-failure", "read-again", "http-error", "http-status", "http-retry", "keys", "key-list", "whisper", "keys-lift",
]);

// Desk controls and the director event each sends. `keep` controls stay in place,
// disabled, when not offered; `labelled` controls take the director's label (T-09, T-10).
const CONTROLS = [
  { id: "bell", event: "SELECT_SLIP", keep: true },
  { id: "check-in", event: "SELECT_SLIP", keep: true },
  { id: "fresh-slip", event: "CHOOSE_NEW_SLIP", labelled: true },
  { id: "lift-carbon", event: "CHOOSE_CARBON", labelled: true },
  { id: "http-retry", event: "RECOVER", labelled: true },
];
const RETIRED_CONTROLS = ["carbon-corner", "continue", "read-again", "keys-lift"];

// The desk's panels (one shown at a time, as in scene.js) and the panel of each state.
// "carbon" shows no panel: the opened guestbook and the still bell.
const PANELS = ["arrival", "silence", "keys", "http-error", "read-failure"];
const STATE_VIEW = {
  LOADING: "arrival", READY: "arrival", ARRIVAL: "arrival", WARNING: "arrival",
  CHECK_IN_READY: "arrival", CHECK_IN_PENDING: "arrival",
  ACKNOWLEDGEMENT_LOST: "silence", RETRY_DECISION: "silence",
  CARBON_EVIDENCE: "carbon", RECONSTRUCTION_READY: "carbon",
  UNSAFE_RETRY_PENDING: "arrival", SAFE_REPLAY_PENDING: "arrival",
  ERROR_RECOVERY: "http-error",
};
const DEFAULT_VIEW = "keys";
// In-world text no `line` message carries: the desk card T-06 (as the Accessible_Layer).
const ENTRY_LINES = { CHECK_IN_READY: ["T-06"] };
// States that keep the lines written in the state before them.
const KEEP_WRITING = new Set(["ROOT_CAUSE_DISCOVERED", "CASE_COMPLETE"]);
const SILENCE_LINES = new Set(["T-07", "T-08"]);

/** Table 4 annotations, index for index with the T-14 labels. */
export const VISION_NOTES = Object.freeze([
  "First slip: the operation identifier and its request attempt",
  "Guestbook: a committed database record",
  "Bell and bell line: the acknowledgement, and the network path the storm cut",
  "Second slip: a fresh operation identifier for the same stay",
  "Guestbook and missing key: a second committed record, the receipt of a second operation",
  "Apparition: an unintended duplicate registration",
]);

const browserClock = {
  setTimer: (fn, ms) => globalThis.setTimeout(fn, ms),
  clearTimer: (id) => globalThis.clearTimeout(id),
};

/** One T-14 label as annotated text, from the values of its source only. */
export function evidenceText(detail) {
  if (!detail || typeof detail.label !== "string") return null;
  const values = Array.isArray(detail.slips)
    ? [0, 1].map((i) => entryText(detail.slips[i], detail.receipts?.[i])).filter(Boolean).join(" and ")
    : [entryText(detail.slip, detail.receipt), Number.isInteger(detail.eventId) ? `event ${detail.eventId}` : null]
      .filter(Boolean).join(", ");
  const where = Number.isInteger(detail.position) && Number.isInteger(detail.total)
    ? `Bhoot Vision ${detail.position} of ${detail.total}` : "Bhoot Vision";
  return [where, detail.label, VISION_NOTES[detail.index], values].filter(Boolean).join(" · ");
}

/** One carbon row as in scene.js: "Slip S-1 · Entry 3" / the guest / "Saved <date> <time>". */
function carbonRow(doc, entry) {
  const savedAt = String(entry.saved_at ?? "");
  const t = savedAt.indexOf("T");
  const date = t < 0 ? savedAt : savedAt.slice(0, t);
  const time = t < 0 ? "" : savedAt.slice(t + 1);
  const span = (text, className, attrs) => el("span", { className, text, attrs, doc });
  // A plain space between tokens: lines wrap there, never inside a token.
  const line = (className, parts) => el("div", {
    className, doc, children: parts.flatMap((part, i) => (i > 0 ? [" ", part] : [part])),
  });
  const saved = [span("Saved", "row-saved-label"), span(date, "row-date")];
  if (time) saved.push(span(time, "row-time"));
  return el("div", {
    className: "carbon-row",
    attrs: { "data-slip": entry.slip, "data-receipt": entry.receipt, "data-saved-at": savedAt, title: savedAt },
    doc,
    children: [
      line("row-ref", [span(`Slip ${entry.slip}`, "row-slip"), span("\u00b7", "row-sep", { "aria-hidden": "true" }),
        span(`Entry ${entry.receipt}`, "row-entry")]),
      line("row-guest", [span(String(entry.guest), "row-name")]),
      line("row-saved", saved),
    ],
  });
}

/** Mount the Fallback_Scene; returns { handle(message), dispose() }. See the file header. */
export function mountFallbackScene({
  doc = globalThis.document,
  root = doc?.getElementById("fallback-root") ?? null,
  template = doc?.getElementById("fallback-desk") ?? null,
  dispatch = null,
  eventFor = null,
  clock = browserClock,
  holdMs = PRESENTATION_HOLD_MS,
} = {}) {
  if (!doc || !root || !template?.content) throw new TypeError("mountFallbackScene needs doc, root and the fallback-desk template");
  if (typeof dispatch !== "function") throw new TypeError("mountFallbackScene needs the director's dispatch");

  // The label first, so no 2D illustration is ever shown without it (Requirement 41.2).
  let label = root.querySelector("#fallback-label");
  if (!label) {
    label = el("p", { className: "fallback-label", attrs: { id: "fallback-label" }, doc });
    root.appendChild(label);
  }
  setText(label, FALLBACK_LABEL);
  label.hidden = false;

  const fragment = template.content.cloneNode(true);
  const mounted = Array.from(fragment.childNodes).filter((node) => node.nodeType === 1);
  root.appendChild(fragment);
  for (const node of mounted) node.setAttribute("aria-hidden", "true");

  const nodes = Object.fromEntries(TEMPLATE_IDS.map((id) => [id, root.querySelector(`#${id}`)]));
  const desk = root.querySelector(".desk-scene");
  const slipLabel = root.querySelector(".slip-label");
  const missing = TEMPLATE_IDS.filter((id) => !nodes[id]);
  if (!desk || !slipLabel || missing.length > 0) {
    for (const node of mounted) node.remove();
    throw new Error(`fallback-desk template is missing ${[...missing, !desk && ".desk-scene", !slipLabel && ".slip-label"].filter(Boolean).join(", ")}`);
  }

  // scene.css only in fallback mode.
  let link = doc.getElementById(STYLESHEET_ID);
  const ownLink = !link;
  if (ownLink) {
    link = el("link", { attrs: { id: STYLESHEET_ID, rel: "stylesheet", href: SCENE_CSS_HREF }, doc });
    (doc.head ?? doc.body).appendChild(link);
  }

  // One name field: drop the template's #guest-name and its label; the slip shows the name in ink.
  const signature = nodes["guest-name"].parentElement;
  setText(signature, "");
  const ink = el("span", { className: "fallback-ink", doc });
  signature.appendChild(ink);
  // Bhoot Vision evidence stays on the desk until a new night.
  const evidence = el("div", { className: "fallback-evidence", doc });
  nodes.keys.appendChild(evidence);
  setText(nodes["bell-caption"], CAPTIONS["silent-bell"].text);

  const body = doc.body;
  const previousPhase = body ? body.getAttribute("data-phase") : null;
  if (body) body.setAttribute("data-phase", "fallback");
  root.hidden = false;

  let disposed = false;
  let state = null;
  let interactions = [];
  let hold = null;
  let choices = null;

  const buildEvent = typeof eventFor === "function" ? eventFor : (type) => {
    if (type !== "SELECT_SLIP") return { type };
    const input = doc.getElementById(GUEST_INPUT_ID);
    return input ? { type, guest: input.value } : { type };
  };

  function activate(type) {
    if (disposed) return { accepted: false };
    const offered = interactions.find((item) => item.event === type);
    if (!offered || offered.enabled !== true) return { accepted: false };
    return dispatch(buildEvent(type)) ?? { accepted: false };
  }

  const listeners = [];
  const controls = CONTROLS.map((spec) => {
    const node = nodes[spec.id];
    const onClick = () => activate(spec.event);
    node.setAttribute("tabindex", "-1");
    node.addEventListener("click", onClick);
    listeners.push([node, onClick]);
    return { ...spec, node };
  });
  for (const id of RETIRED_CONTROLS) {
    nodes[id].hidden = true;
    nodes[id].setAttribute("tabindex", "-1");
  }

  // --- drawing ---------------------------------------------------------------

  function setInteractions(list) {
    interactions = Array.isArray(list) ? list.filter((item) => item && typeof item.event === "string") : [];
    for (const control of controls) {
      const offered = interactions.find((item) => item.event === control.event);
      if (!control.keep) control.node.hidden = !offered;
      control.node.disabled = !(offered && offered.enabled === true);
      if (control.labelled && offered && offered.label) setText(control.node, offered.label);
    }
  }

  function show(view) {
    desk.setAttribute("data-state", view);
    for (const id of PANELS) nodes[id].hidden = id !== view;
  }

  /** Append a Script_Line to `target`; its " / " parts become separate lines. */
  function writeLine(target, id, cue = null) {
    const line = SCRIPT_LINES[id];
    if (!line) return;
    if (target.childNodes.length > 0) target.appendChild(el("br", { doc }));
    const parts = line.parts.flatMap((part, i) => (i > 0 ? [el("br", { doc }), part] : [part]));
    target.appendChild(el("span", {
      className: "fallback-line", attrs: { "data-script-line": id }, doc, children: cue ? [`${cue}: `, ...parts] : parts,
    }));
  }

  function setSlip(slip) {
    setText(slipLabel, typeof slip === "string" && slip ? `Slip ${slip}` : "Slip"); // blank until returned (Requirement 4.1)
  }

  function renderRows(entries) {
    const rows = nodes["carbon-rows"];
    setText(rows, "");
    const list = Array.isArray(entries) ? entries : [];
    if (list.length === 0) rows.appendChild(el("p", { className: "carbon-row", text: "Blank carbon paper", doc }));
    for (const entry of list) rows.appendChild(carbonRow(doc, entry));
    nodes.carbon.hidden = false;
    nodes.guestbook.classList.add("is-lifted");
  }

  function addKey(slip, receipt) {
    const text = entryText(slip, receipt);
    if (!text) return;
    nodes["key-list"].appendChild(el("p", {
      className: "key", text: `Room key · ${text}`, attrs: { "data-slip": slip, "data-receipt": receipt }, doc,
    }));
  }

  function addNote(text) {
    if (typeof text === "string" && text) nodes["key-list"].appendChild(el("p", { className: "fallback-note", text, doc }));
  }

  function showChoices() {
    setText(nodes["key-list"], "");
    choices = {};
    for (const id of ["T-15", "T-16"]) {
      choices[id] = el("p", { className: "key fallback-choice", text: SCRIPT_LINES[id].text, attrs: { "data-script-line": id }, doc });
      nodes["key-list"].appendChild(choices[id]);
    }
  }

  function resetNight() {
    setText(nodes["carbon-rows"], "");
    nodes.carbon.hidden = true;
    nodes.guestbook.classList.remove("is-lifted");
    for (const id of ["explanation", "key-list", "whisper", "setting", "silence-text"]) setText(nodes[id], "");
    setText(evidence, "");
    setSlip(null);
    setText(ink, "");
    choices = null;
  }

  // --- presentations: reported done after holdMs, like the 3D renderer would ----

  function cancelHold() {
    if (hold !== null) clock.clearTimer(hold);
    hold = null;
  }

  function holdThenDone(name) {
    cancelHold();
    hold = clock.setTimer(() => {
      hold = null;
      if (!disposed) dispatch({ type: "ANIMATION_DONE", name });
    }, holdMs);
  }

  // --- director messages -------------------------------------------------------

  function onState(message) {
    cancelHold();
    state = typeof message.state === "string" ? message.state : null;
    desk.setAttribute("data-story-state", state ?? "");
    if (state === "LOADING" || state === "READY") resetNight();
    if (!KEEP_WRITING.has(state)) setText(nodes.setting, "");
    for (const id of ENTRY_LINES[state] ?? []) writeLine(nodes.setting, id);
    setInteractions(message.interactions);
    show(STATE_VIEW[state] ?? DEFAULT_VIEW);
    if (state === "ERROR_RECOVERY") setText(nodes["http-status"], message.error?.message ?? "");
    if (state === "REPAIR_DECISION") showChoices();
    if (state === "EXORCISM") setText(nodes.whisper, CAPTIONS["clear-bell"].text);
  }

  function onStoryEvent(message) {
    switch (message.name) {
      case "CHECK_IN_REQUESTED":
      case "UNSAFE_RETRY_REQUESTED":
      case "SAFE_REPLAY_STARTED":
        setSlip(message.slip);
        setText(ink, message.guest);
        show("arrival");
        if (message.name === "SAFE_REPLAY_STARTED") setText(nodes.explanation, outcomeText(message) ?? "");
        break;
      case "ACKNOWLEDGEMENT_LOST":
        setText(nodes["silence-text"], "");
        show("silence");
        break;
      case "CARBON_EVIDENCE_REVEALED":
        renderRows(message.entries);
        show("carbon");
        break;
      case "DUPLICATE_RECORD_CONFIRMED":
        renderRows(message.entries);
        setText(nodes["key-list"], "");
        addNote(message.label);
        addKey(message.slip, message.receipt); // the Missing_Key with the second Receipt
        setText(nodes.whisper, CAPTIONS["muffled-bell"].text);
        show("keys");
        break;
      case "APPARITION_MANIFESTED":
      case "REPAIR_VERIFICATION_PASSED":
      case "REPAIR_VERIFICATION_FAILED":
        addNote(outcomeText(message));
        break;
      case "BHOOT_VISION_ACTIVATED":
        renderRows(message.entries);
        setText(evidence, "");
        break;
      case "REPAIR_SELECTED":
        choices?.["T-15"]?.remove();
        choices?.["T-16"]?.classList.add("is-chosen");
        break;
      case "IDEMPOTENT_RETRY_CONFIRMED":
        setText(nodes["key-list"], "");
        addKey(message.slip, message.receipt); // one Room_Token with the Original_Receipt
        setText(nodes.whisper, CAPTIONS["held-bell"].text);
        show("keys");
        break;
      default:
        break;
    }
  }

  function onLine(message) {
    const line = SCRIPT_LINES[message.id];
    if (!line) return;
    if (SILENCE_LINES.has(message.id)) {
      writeLine(nodes["silence-text"], message.id);
      return;
    }
    const cue = cueFor(message.medium);
    if (line.kind !== "Investigator") {
      writeLine(nodes.setting, message.id);
    } else if (cue.inWorld) {
      // A Written_Line (or an engraving) on its Table 5 medium; Spoken_Lines are Subtitles only.
      writeLine(message.medium === "Carbon_Annotation" ? nodes.explanation : nodes.setting, message.id, cue.label);
    }
  }

  function onPresentation(message) {
    if (message.phase !== "start") return;
    if (message.name === "t14-label") {
      const text = evidenceText(message.detail);
      if (text) {
        evidence.appendChild(el("p", {
          className: "fallback-t14", text, doc,
          attrs: { "data-t14-index": message.detail.index, "data-event-id": message.detail.eventId ?? null },
        }));
      }
    }
    if (message.name === "wrong-repair-warning") choices?.["T-15"]?.classList.add("is-warning");
    holdThenDone(message.name);
  }

  function handle(message) {
    if (disposed || !message || typeof message !== "object") return;
    switch (message.type) {
      case "state":
        onState(message);
        break;
      case "interactions":
        if (message.state === state) setInteractions(message.interactions);
        break;
      case "session":
        setSlip(null); // a new Page_Id: no Slip_Id of it returned yet
        setText(ink, "");
        break;
      case "slip":
        setSlip(message.slip);
        setText(ink, "");
        show("arrival");
        break;
      case "story-event":
        onStoryEvent(message);
        break;
      case "line":
        onLine(message);
        break;
      case "presentation":
        onPresentation(message);
        break;
      default:
        break;
    }
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    cancelHold();
    for (const [node, fn] of listeners) node.removeEventListener("click", fn);
    for (const node of mounted) node.remove();
    if (ownLink) link.remove();
    root.hidden = true;
    if (body) {
      if (previousPhase === null) body.removeAttribute("data-phase");
      else body.setAttribute("data-phase", previousPhase);
    }
  }

  // Before the first message: nothing offered, the old narration and Slip_Id cleared.
  resetNight();
  setInteractions([]);
  show("arrival");

  return { handle, dispose };
}
