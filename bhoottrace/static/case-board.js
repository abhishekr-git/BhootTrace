// BhootTrace 1.0, "The Guest Who Never Left": the Case Board (UX pass).
//
// A compact HUD with ONE primary message: the instruction line, a concrete physical action
// ("Click the ringing telephone."). The stage pips, "just happened" line and evidence chips are
// small and muted. The guide.js Objective stays in #objective for screen readers (visually
// hidden unless it carries the real Connection_Status); the hint ladder line sits under the
// instruction.
//
//   createCaseBoard({ onRender, reducedMotion })  pure controller (no DOM)
//     handle(message)       every Story_Director message; unknown messages are ignored
//     setObjective(intent)  the guide.js intent (objective, hint, connection)
//     intent                the current render intent (frozen)
//   renderCaseBoard(container, intent, { doc, expanded })  DOM renderer, textContent only
//   calloutFor(item), tagLabel(item), waitText(reason), createObjectTags(...)  the floating object callouts
// Wonder line: one short italic question under the instruction (secondary, muted); it replaces
// "Just happened" in the states that have one and never answers a question before its reveal.
//   installSettingsMenu(doc)                               the gear button for #controls
//
// Evidence chips are built only from real story-event payloads, never invented. The
// "Just happened" lines are fixed sentences per state and never name the cause before
// CAUSE_IDENTIFIED (or, without the challenge, before the vision reveals it).

import { el, setText } from "./ui-helpers.js";

export const STAGES = Object.freeze([
  { n: 1, name: "THE SILENT BELL" },
  { n: 2, name: "THE OTHER GUEST" },
  { n: 3, name: "HIDDEN REALITY" },
  { n: 4, name: "BREAK THE CURSE" },
]);

const STAGE_OF = {
  LOADING: 1, READY: 1, ARRIVAL: 1, WARNING: 1, CHECK_IN_READY: 1, CHECK_IN_PENDING: 1,
  ACKNOWLEDGEMENT_LOST: 1, RETRY_DECISION: 1,
  UNSAFE_RETRY_PENDING: 2, DUPLICATE_CONFIRMED: 2, APPARITION_MANIFESTED: 2, CARBON_EVIDENCE: 2,
  RECONSTRUCTION_READY: 2,
  BHOOT_VISION_READY: 3, REALITY_REVEAL: 3, ROOT_CAUSE_DISCOVERED: 3,
  REPAIR_DECISION: 4, SAFE_REPLAY_PENDING: 4, REPAIR_VERIFICATION_PENDING: 4, REPAIR_VERIFIED: 4,
  EXORCISM: 4, CASE_COMPLETE: 4,
};
export const stageOf = (state, fallback = 1) => STAGE_OF[state] ?? fallback; // ERROR_RECOVERY keeps the stage

// "Just happened" per state (secondary, muted). Nothing before ACKNOWLEDGEMENT_LOST hints at the cause.
const JUST_HAPPENED = {
  LOADING: "The guesthouse is opening.",
  READY: "The door is ajar in the storm.",
  ARRIVAL: "You step into the reception. The bell rings once.",
  WARNING: "The telephone is playing a recording.",
  CHECK_IN_READY: "A note was left by the telephone.",
  CHECK_IN_PENDING: "You signed. The guesthouse is answering.",
  ACKNOWLEDGEMENT_LOST: "The bell stayed silent. No confirmation arrived.",
  RETRY_DECISION: "Nobody confirmed your check-in.",
  CARBON_EVIDENCE: "The carbon copy holds your first signature.",
  RECONSTRUCTION_READY: "The carbon sheet can replay the night on separate records.",
  UNSAFE_RETRY_PENDING: "A fresh slip is going to the register.",
  DUPLICATE_CONFIRMED: "The register now lists you twice.",
  APPARITION_MANIFESTED: "A second guest stands at the desk.",
  BHOOT_VISION_READY: "Something in this room hides what made the second guest.",
  REALITY_REVEAL: "The lens shows the night as it happened.",
  ROOT_CAUSE_DISCOVERED: "The lens has shown the whole chain.",
  REPAIR_DECISION: "Two slips lie on the desk.",
  SAFE_REPLAY_PENDING: "The same night is replaying with your repair.",
  REPAIR_VERIFICATION_PENDING: "The server is checking the replay.",
  REPAIR_VERIFIED: "The server confirmed the repair.",
  EXORCISM: "The second guest is fading.",
  CASE_COMPLETE: "Case solved.",
  ERROR_RECOVERY: "A real error happened. It is not part of the story.",
};
// One question per state that the last discovery raises (max 12 words, no spoilers before the matching reveal).
// A state listed here shows the wonder line INSTEAD of "Just happened"; the end of the story has none.
const WONDER = {
  CHECK_IN_READY: "Why does he fear the bell?",
  ACKNOWLEDGEMENT_LOST: "Was my signature even saved?",
  RETRY_DECISION: "Was my signature even saved?",
  CARBON_EVIDENCE: "Saved… so why no bell?",
  RECONSTRUCTION_READY: "Saved… so why no bell?",
  DUPLICATE_CONFIRMED: "Two signatures. Who is the second guest?",
  APPARITION_MANIFESTED: "Two signatures. Who is the second guest?",
  BHOOT_VISION_READY: "Something here hides what made the second guest.",
  REALITY_REVEAL: "How did one slip make a ghost?",
  ROOT_CAUSE_DISCOVERED: "Would the right slip stop it?",
  REPAIR_DECISION: "Would the right slip stop it?",
  SAFE_REPLAY_PENDING: "Will my choice hold?",
  REPAIR_VERIFICATION_PENDING: "Will my choice hold?",
};
const WONDER_FIGURE = "It has my name. How can a record walk?";
const WONDER_CAUSE = "How did one slip make a ghost?";
const CAUSE_CHOICES = ["CHOOSE_CAUSE_BELL", "CHOOSE_CAUSE_FIRST_SLIP", "CHOOSE_CAUSE_SECOND_SLIP"];
export const CAUSE_NEXT = "Compare the two slips in the guestbook, then click what created the second guest.";
export const LENS_NEXT = "Raise the Bhoot Vision lens and inspect the highlighted objects.";

/** On touch screens the words say "Tap" where a pointer says "Click" (same instruction, same meaning). */
export const tapWords = (text, touch) => (touch ? String(text ?? "").replace(/\bClick\b/g, "Tap").replace(/\bclick\b/g, "tap") : text);

/**
 * The ONE primary instruction: a concrete physical action for the state. `events` are the enabled
 * interaction events, `offered` every event the state lists. Player-paced events (the telephone,
 * the figure, "Choose the repair") appear only when the director offers them, so a build without
 * them still shows an honest line.
 */
export function primaryInstruction(state, { events = new Set(), offered = new Set(), ackPending = false, visionWaiting = false, causeFound = false } = {}) {
  const can = (e) => events.has(e);
  if (ackPending) return "Read the note, then press Got it.";
  switch (state) {
    case "LOADING": return "Wait for the door.";
    case "READY": return "Press ENTER THE GUESTHOUSE.";
    case "ARRIVAL": return can("PICK_UP_RECEIVER") ? "Click the ringing telephone." : "Look at the desk.";
    case "WARNING": return can("SKIP_RECORDING") ? "Listen to the telephone, or skip the recording." : "Listen to the telephone.";
    case "CHECK_IN_READY":
      return !can("SELECT_SLIP") && offered.has("SELECT_SLIP") ? "Wait for the line to connect, then click the registration slip." : "Click the registration slip to sign your name.";
    case "CHECK_IN_PENDING": return "Wait for the bell.";
    case "ACKNOWLEDGEMENT_LOST":
    case "RETRY_DECISION": return "Lift the carbon paper to see whether your signature was saved — or sign a fresh slip.";
    case "CARBON_EVIDENCE": return "Read the carbon copy.";
    case "RECONSTRUCTION_READY": return can("CHOOSE_RECONSTRUCT") ? "Click the carbon sheet to reconstruct the mistake." : "Read the carbon copy.";
    case "UNSAFE_RETRY_PENDING": return "Wait for the bell.";
    case "DUPLICATE_CONFIRMED": return "Watch the register.";
    case "APPARITION_MANIFESTED": return "Look at the figure in the mirror.";
    case "BHOOT_VISION_READY":
      if (offered.has("CHOOSE_CAUSE_BELL") && !causeFound) return CAUSE_NEXT;
      return LENS_NEXT;
    case "REALITY_REVEAL": return visionWaiting ? "Click each highlighted object to inspect it." : "Read the labels.";
    case "ROOT_CAUSE_DISCOVERED": return can("PROCEED_TO_REPAIR") ? "Press 'Choose the repair' when you understand." : "Read the labels.";
    case "REPAIR_DECISION": return "Predict: which slip stops a second guest? Click it.";
    case "SAFE_REPLAY_PENDING":
    case "REPAIR_VERIFICATION_PENDING": return "Watch: the same night, with your repair.";
    case "REPAIR_VERIFIED":
    case "EXORCISM": return "Watch the room.";
    case "CASE_COMPLETE": return "Read the case report.";
    case "ERROR_RECOVERY": return "Use the recovery button.";
    default: return "";
  }
}

const shortTime = (iso) => {
  const m = /T(\d\d:\d\d)/.exec(String(iso ?? ""));
  return m ? m[1] : null;
};
const has = (v) => v !== null && v !== undefined && v !== "";

// Evidence chips: story-event name -> [key, stage, text(payload)] or null.
const CHIPS = {
  DATABASE_COMMITTED: (m) => has(m.slip) && has(m.receipt)
    ? ["saved", 1, `Slip ${m.slip} saved · entry #${m.receipt}${shortTime(m.savedAt) ? ` · ${shortTime(m.savedAt)}` : ""}`] : null,
  ACKNOWLEDGEMENT_LOST: () => ["bell", 1, "Bell: no confirmation"],
  CARBON_EVIDENCE_REVEALED: (m) => has(m.slip) && has(m.receipt)
    ? ["carbon", 2, `Carbon copy read · slip ${m.slip}, entry #${m.receipt}${shortTime(m.savedAt) ? ` · ${shortTime(m.savedAt)}` : ""}`] : null,
  DUPLICATE_RECORD_CONFIRMED: (m) => has(m.slip) && has(m.receipt)
    ? ["second", 2, `Second slip ${m.slip} · entry #${m.receipt}`] : null,
  APPARITION_INSPECTED: (m) => has(m.slip) && has(m.receipt)
    ? ["apparition", 2, `The second guest has a record: slip ${m.slip} · entry #${m.receipt}`] : null,
  CAUSE_IDENTIFIED: () => ["cause", 3, "Cause found: a new slip number"],
  REPAIR_VERIFICATION_PASSED: (m) => {
    const c = m.counts ?? {};
    return has(c.entries) && has(c.request_attempts)
      ? ["verified", 4, `Verified: ${c.entries} ${c.entries === 1 ? "entry" : "entries"} after ${c.request_attempts} attempts`] : null;
  },
};
const EMPTY_PIPS = () => STAGES.map((s, i) => ({ ...s, status: i === 0 ? "current" : "todo" }));
const MAX_INLINE = 1; // collapsed: only the newest chip; the Evidence button opens the full list

export function createCaseBoard({ onRender = null, reducedMotion = () => false, touch = false } = {}) {
  let state = "LOADING";
  let stage = 1;
  let offered = new Set();      // every interaction event the state lists
  let enabledEvents = new Set(); // the ones the player can use now
  let ackPending = false;       // a key clue line waits for "Got it"
  let visionWaiting = false;    // Bhoot Vision waits for the player to inspect an object
  let causeChallenge = false;
  let causeFound = false;
  let figureInspected = false;
  let rejected = false;
  let guideIntent = null;
  let chips = []; // { key, text, stage, fresh }
  let intent = null;
  let key = "";

  function compute() {
    let justHappened = JUST_HAPPENED[state] ?? "";
    const touchNow = typeof touch === "function" ? touch() : !!touch;
    const nextLine = tapWords(primaryInstruction(state, { events: enabledEvents, offered, ackPending, visionWaiting, causeFound }), touchNow);
    if (state === "BHOOT_VISION_READY" && causeChallenge) {
      if (rejected) justHappened = "That was not it. Look again.";
      if (causeFound) justHappened = "You found it: a new slip made the second guest.";
    } else if (causeFound && stage === 3) justHappened = "You found it: a new slip made the second guest.";
    // The wonder line replaces "Just happened" (one secondary line at most); the "not it" feedback stays.
    let wonder = WONDER[state] ?? "";
    if (state === "APPARITION_MANIFESTED" && figureInspected) wonder = WONDER_FIGURE;
    if (state === "BHOOT_VISION_READY") wonder = rejected ? "" : figureInspected && !causeFound ? WONDER_FIGURE : causeFound ? WONDER_CAUSE : wonder;
    if (wonder) justHappened = "";
    const pips = STAGES.map((s) => ({
      ...s, status: s.n === stage ? "current" : s.n < stage ? "done" : "todo",
    }));
    return {
      state, stage, pips, justHappened, wonder, next: nextLine, instruction: nextLine,
      objective: guideIntent?.objective ?? null, hint: guideIntent?.hint ? { ...guideIntent.hint, text: tapWords(guideIntent.hint.text, touchNow) } : null,
      connection: guideIntent?.connection ?? null,
      chips: chips.map((c) => ({ key: c.key, text: c.text, stage: c.stage, fresh: c.fresh })),
      inline: Math.min(chips.length, MAX_INLINE),
    };
  }
  function push() {
    const next = compute();
    const k = JSON.stringify(next);
    if (k === key) return intent;
    key = k;
    intent = Object.freeze(next);
    if (typeof onRender === "function") onRender(intent);
    for (const c of chips) c.fresh = false; // a chip pulses in one render only
    key = JSON.stringify(compute());
    return intent;
  }
  function addChip(name, m) {
    const make = CHIPS[name];
    // 4B rehearses on a separate page; only its duplicate shows, never a second "saved" or "bell" chip.
    if (m.reconstruction && (name === "DATABASE_COMMITTED" || name === "ACKNOWLEDGEMENT_LOST" || name === "CARBON_EVIDENCE_REVEALED")) return;
    const made = make ? make(m) : null;
    if (!made) return;
    const [ckey, cstage, text] = made;
    if (chips.some((c) => c.key === ckey && c.text === text)) return;
    chips = [...chips.filter((c) => c.key !== ckey), { key: ckey, text, stage: cstage, fresh: !reducedMotion() }];
  }

  const readInteractions = (list) => {
    const items = Array.isArray(list) ? list.filter((i) => i && typeof i.event === "string") : [];
    offered = new Set(items.map((i) => i.event));
    enabledEvents = new Set(items.filter((i) => i.enabled === true).map((i) => i.event));
    causeChallenge = items.some((i) => CAUSE_CHOICES.includes(i.event));
  };

  function handle(m) {
    if (!m || typeof m !== "object") return intent;
    if (m.type === "state" && typeof m.state === "string") {
      state = m.state;
      ackPending = false;
      readInteractions(m.interactions);
      stage = stageOf(state, stage);
      if (state !== "BHOOT_VISION_READY") rejected = false;
      push();
    } else if (m.type === "interactions" && m.state === state && Array.isArray(m.interactions)) {
      readInteractions(m.interactions);
      push();
    } else if (m.type === "line") {
      ackPending = m.needsAck === true; // a key clue waits for the player's "Got it"
      push();
    } else if (m.type === "story-event" && typeof m.name === "string") {
      if (m.name === "APPARITION_INSPECTED") figureInspected = true;
      if (m.name === "CAUSE_REJECTED") rejected = true;
      else if (m.name === "CAUSE_IDENTIFIED") { causeFound = true; rejected = false; }
      addChip(m.name, m);
      push();
    }
    return intent;
  }
  /** The player pressed "Got it" (SKIP or LINE_DONE): the key clue is no longer waiting. */
  function acknowledged() {
    if (!ackPending) return intent;
    ackPending = false;
    return push();
  }
  /** Bhoot Vision is (or is no longer) waiting for the player to inspect an object. */
  function setVisionWaiting(on) {
    if (visionWaiting === !!on) return intent;
    visionWaiting = !!on;
    return push();
  }
  function setObjective(next) {
    guideIntent = next ?? null;
    return push();
  }
  push();
  return {
    handle, setObjective, acknowledged, setVisionWaiting,
    get intent() { return intent; },
  };
}

// --- DOM -------------------------------------------------------------------------------------

const row = (cls, label, text, doc, id) => el("p", {
  className: cls, doc, attrs: id ? { id } : undefined,
  children: [el("span", { className: "cb-label", text: label, doc }), " ", el("span", { text, doc })],
});

/** Draw an intent as plain text. The Objective and Hint keep the ids #objective and #hint. */
export function renderCaseBoard(container, intent, { doc = container?.ownerDocument ?? globalThis.document, expanded = false } = {}) {
  if (!container) return null;
  setText(container, "");
  const view = intent ?? { pips: EMPTY_PIPS(), chips: [], inline: 0 };

  // 1. The one primary instruction.
  if (view.instruction) {
    container.appendChild(el("p", { className: "cb-primary", doc, attrs: { id: "next-step", "data-state": view.state ?? "" }, text: view.instruction }));
  }
  // 2. The hint ladder line, directly under it.
  container.appendChild(el("p", { className: "guide-hint cb-hint", doc, attrs: { id: "hint", "data-voice": "investigator" }, text: view.hint?.text ?? "" }));
  // 2b. The wonder line: one muted italic question the last discovery raises.
  if (view.wonder) container.appendChild(el("p", { className: "cb-wonder", doc, attrs: { id: "wonder" }, text: view.wonder }));
  // 3. The guide.js Objective, for screen readers (the CSS hides it unless it is the Connection_Status).
  const objective = el("p", { className: "guide-objective cb-objective", doc, attrs: { id: "objective" } });
  if (view.connection) {
    objective.setAttribute("data-real", "connection");
    objective.appendChild(el("span", { className: "guide-connection-label cb-label", text: "Real server connection, not part of the story:", doc }));
    objective.appendChild(doc.createTextNode(" "));
    objective.appendChild(el("span", { className: "guide-connection-text", text: view.connection.text, doc }));
  } else if (view.objective) {
    objective.setAttribute("data-objective", view.objective.id);
    objective.appendChild(el("span", { className: "cb-label", text: "Objective", doc }));
    objective.appendChild(doc.createTextNode(" "));
    objective.appendChild(el("span", { text: view.objective.text, doc }));
  }
  container.appendChild(objective);

  // 4. Small and muted: stage pips and what just happened.
  const pips = el("ol", { className: "cb-pips", doc, attrs: { "aria-label": "Case stages" } });
  for (const p of view.pips) {
    const mark = p.status === "done" ? "✓" : p.status === "current" ? "▶" : "○";
    pips.appendChild(el("li", {
      className: `cb-pip cb-${p.status}`, doc, attrs: { "data-stage": String(p.n), ...(p.status === "current" ? { "aria-current": "step" } : {}) },
      children: [el("span", { className: "cb-mark", text: mark, attrs: { "aria-hidden": "true" }, doc }), el("span", { className: "cb-num", text: String(p.n), doc }), " ", el("span", { className: "cb-title", text: p.name, doc }),
        el("span", { className: "sr-only", text: p.status === "done" ? " (done)" : p.status === "current" ? " (current)" : "", doc })],
    }));
  }
  container.appendChild(pips);

  const extra = el("div", { className: "cb-extra", doc });
  if (view.justHappened) {
    const happened = row("cb-line cb-happened", "Just happened", view.justHappened, doc);
    happened.setAttribute("title", view.justHappened); // the CSS clamps it to one line
    extra.appendChild(happened);
  }
  container.appendChild(extra);

  if (view.chips.length > 0) {
    const tray = el("div", { className: "cb-evidence", doc, attrs: { "aria-label": "Evidence" } });
    const shown = expanded ? view.chips : view.chips.slice(-MAX_INLINE);
    const list = el("ul", { className: `cb-chips${expanded ? " cb-chips-open" : ""}`, doc });
    for (const c of shown) {
      list.appendChild(el("li", { className: `cb-chip${c.fresh ? " cb-fresh" : ""}`, text: c.text, doc, attrs: { "data-chip": c.key } }));
    }
    tray.appendChild(list);
    tray.appendChild(el("button", {
      className: "cb-evidence-button", text: `Evidence ${view.chips.length}`, doc,
      attrs: { type: "button", id: "evidence-toggle", "aria-expanded": expanded ? "true" : "false" },
    }));
    container.appendChild(tray);
  }
  container.hidden = false;
  return container;
}

// --- Floating object callouts ---------------------------------------------------------------------

// Event -> [verb phrase, one "why" line (<= 12 words)]. The verb phrase is the localized form of the board's
// primary instruction; the why line shows only the first WHY_SHOWS times a tag type appears in a night.
const CALLOUTS = {
  PICK_UP_RECEIVER: ["Answer the telephone", "He left you a warning"],
  SKIP_RECORDING: ["Skip the recording", ""],
  SELECT_SLIP: ["Sign the slip", "This starts your stay"],
  CHOOSE_CARBON: ["Lift the carbon paper", "See if your signature was saved"],
  CHOOSE_NEW_SLIP: ["Sign a fresh slip", "Try again as a new stay"],
  CHOOSE_RECONSTRUCT: ["Reconstruct the mistake", "Replay the night on the carbon"],
  INSPECT_APPARITION: ["Look at the figure", "It has a record"],
  ACTIVATE_LENS: ["Raise the lens", "See what the room hides"],
  CHOOSE_REUSE_SLIP: ["Reuse this slip", ""],
  CHOOSE_CREATE_SLIP: ["Create another slip", ""],
  PROCEED_TO_REPAIR: ["Choose the repair", ""],
  CHOOSE_CAUSE_BELL: ["The bell", ""],
  CHOOSE_CAUSE_FIRST_SLIP: ["The first slip", ""],
  CHOOSE_CAUSE_SECOND_SLIP: ["The second slip", ""],
};
export const WHY_SHOWS = 2;
export const VIEW_WAIT = "Wait for the view to settle";
// Plain words for a target that is not ready yet, by the director's disabled reason (null: not a "wait").
const WAIT_TEXT = {
  ringing: "Wait for the phone to ring",
  acknowledge: "Read the note, then press Got it",
  "request-pending": "Waiting for the guesthouse…",
  connecting: "Waiting for the guesthouse…",
  preparing: "Your slip is being prepared…",
  reading: "Wait until the line has been read",
  manifesting: "Wait for the figure to appear",
};
export const waitText = (reason) => WAIT_TEXT[reason] ?? null;

/** { verb, why } for one interaction { event, target, label }; cause choices use the director's own label. */
export function calloutFor(item) {
  const known = CALLOUTS[item?.event];
  const raw = String(item?.target ?? item?.event ?? "");
  const noun = raw.charAt(0).toUpperCase() + raw.slice(1);
  const verb = CAUSE_CHOICES.includes(item?.event) && item.label ? String(item.label) : known?.[0] ?? noun;
  return { verb, why: known?.[1] ?? "" };
}
/** "Answer the telephone · He left you a warning" (the callout as one line, for tests and fallbacks). */
export function tagLabel(item) {
  const { verb, why } = calloutFor(item);
  return why ? `${verb} · ${why}` : verb;
}

/**
 * One small DOM callout per offered hit, pinned beside its projected position.
 *   update(items)   items = offered interactions { event, target, label, enabled, wait }: `wait` is plain text
 *                   while the target is not ready (a dim "…" tag), null once it is (the bright call to action)
 *   frame()         reproject (call once per frame)
 *   setPulse(events)
 */
export function createObjectTags({ doc, THREE, renderer, layer, touch = false }) {
  const tags = new Map(); // event -> { node, act, verb, why, state, shows }
  const v = new THREE.Vector3();
  const box = new THREE.Box3();
  let items = [];
  function node(event) {
    let tag = tags.get(event);
    if (tag) return tag;
    const n = el("div", { className: "object-tag object-tag-off", doc, attrs: { "aria-hidden": "true", "data-event": event } });
    const text = el("span", { className: "object-tag-text", doc });
    const act = el("span", { className: "ot-act", doc });
    const verb = el("b", { className: "ot-verb", doc });
    const why = el("span", { className: "ot-why", doc });
    for (const part of [act, verb, why]) text.appendChild(part);
    n.appendChild(text);
    layer.appendChild(n);
    tag = { node: n, text, act, verb, why, state: "off", shows: 0 };
    tags.set(event, tag);
    return tag;
  }
  function update(next) {
    items = (next ?? []).filter((i) => i && typeof i.event === "string" && (i.enabled === true || typeof i.wait === "string"));
    const live = new Set(items.map((i) => i.event));
    for (const [event, tag] of tags) {
      if (live.has(event)) continue;
      tag.node.classList.add("object-tag-off");
      tag.state = "off";
    }
    for (const item of items) {
      const tag = node(item.event);
      const waiting = typeof item.wait === "string";
      const was = tag.state;
      const now = waiting ? "wait" : "ready";
      if (was === "off") tag.shows += 1; // a new appearance of this tag type
      const { verb, why } = calloutFor(item);
      tag.act.textContent = waiting ? "…" : (typeof touch === "function" ? touch() : touch) ? "Tap" : "Click"; // asked at render time: a hybrid laptop changes with its input
      tag.verb.textContent = waiting ? item.wait : verb;
      tag.why.textContent = !waiting && why && tag.shows <= WHY_SHOWS ? why : "";
      tag.node.classList.remove("object-tag-off");
      tag.node.classList.toggle("object-tag-wait", waiting);
      if (was === "wait" && now === "ready") { // the moment it becomes ready: one tiny soft pulse
        tag.node.classList.remove("object-tag-go");
        void tag.node.offsetWidth;
        tag.node.classList.add("object-tag-go");
      }
      tag.state = now;
    }
  }
  const rectsOf = (ids) => ids.map((id) => doc.getElementById(id)).filter((n) => n && !n.hidden)
    .map((n) => n.getBoundingClientRect()).filter((r) => r.width > 0 && r.height > 0);
  const BOX_H = 58; // two lines: the verb phrase and its "why"
  function frame() {
    const camera = renderer?.camera;
    if (!camera || items.length === 0) return;
    const hits = renderer.hero?.activeHits?.(items.map((i) => i.event)) ?? renderer.interactiveObjects?.() ?? [];
    const w = layer.clientWidth || globalThis.innerWidth || 1280;
    const h = layer.clientHeight || globalThis.innerHeight || 720;
    const board = rectsOf(["guide", "mission-card"]);
    const hud = rectsOf(["captions", "subtitles", "accessible-layer", "skip-presentation"]);
    const seen = new Set();
    const placed = []; // boxes of tags already placed this frame: a later tag moves up rather than cover an earlier one
    for (const hit of hits) {
      const event = hit.userData?.interaction;
      const tag = tags.get(event);
      if (!tag || seen.has(event) || tag.state === "off") continue;
      seen.add(event);
      hit.updateWorldMatrix(true, false);
      if (!hit.geometry.boundingBox) hit.geometry.computeBoundingBox();
      box.copy(hit.geometry.boundingBox).applyMatrix4(hit.matrixWorld);
      v.set((box.min.x + box.max.x) / 2, box.max.y, (box.min.z + box.max.z) / 2).project(camera);
      const visible = v.z > -1 && v.z < 1 && Math.abs(v.x) < 1.2 && Math.abs(v.y) < 1.2;
      if (tag.node.hidden === visible) tag.node.hidden = !visible; // only write on a change: each write makes the browser restyle
      if (!visible) continue;
      const half = (tag.text.offsetWidth || 160) / 2 + 8; // keep the whole label on screen
      const x = Math.min(Math.max((v.x * 0.5 + 0.5) * w, half), w - half);
      const y = Math.min(Math.max((-v.y * 0.5 + 0.5) * h, BOX_H + 40), h - 20);
      const tagBox = (cx, cy) => ({ l: cx - half, r: cx + half, t: cy - BOX_H - 14, b: cy });
      const overlaps = (r, b) => b.l < r.right + 4 && b.r > r.left - 4 && b.t < r.bottom + 4 && b.b > r.top - 4;
      let px = x;
      let py = y;
      // Off the Case Board (move right), off the captions and action strip (up from a bottom strip, down from a top one).
      for (const r of board) {
        if (!overlaps(r, tagBox(px, py))) continue;
        px = Math.min(r.right + half + 8, w - half);
        if (overlaps(r, tagBox(px, py))) py = Math.min(r.bottom + BOX_H + 18, h - 20); // a narrow screen: no room beside the board, so just below it
      }
      for (const r of hud) {
        if (!overlaps(r, tagBox(px, py))) continue;
        py = r.top > h / 2 ? r.top - 8 : Math.min(r.bottom + BOX_H + 18, h - 20);
      }
      // Two tags that meet: slide the later one sideways if the screen has room, else lift it.
      for (let i = 0; i < 4; i++) {
        const hit = placed.find((r) => overlaps({ right: r.r, left: r.l, bottom: r.b, top: r.t }, tagBox(px, py)));
        if (!hit) break;
        const right = hit.r + half + 4;
        const left = hit.l - half - 4;
        if (right <= w - half) px = right;
        else if (left >= half) px = left;
        else {
          const lifted = py - BOX_H;
          py = board.some((r) => overlaps(r, tagBox(px, lifted))) ? Math.min(py + BOX_H + 6, h - 20) : lifted; // never lift one onto the board: step down instead
        }
      }
      placed.push(tagBox(px, py));
      const at = `translate(${px.toFixed(1)}px, ${py.toFixed(1)}px)`;
      if (tag.at !== at) { tag.node.style.transform = at; tag.at = at; }
    }
    for (const [event, tag] of tags) if (!seen.has(event) && !tag.node.hidden) tag.node.hidden = true;
  }
  /** Pulse the tags of these events (a hint-ladder rung); null or [] stops it. The CSS stills it under reduced motion. */
  function setPulse(events) {
    const on = new Set(Array.isArray(events) ? events : []);
    for (const [event, tag] of tags) tag.node.classList.toggle("object-tag-pulse", on.has(event));
  }
  return { update, frame, setPulse };
}

// --- Settings gear -----------------------------------------------------------------------------

/** During play #controls shows a gear button; the panel holds the unchanged controls. Esc closes it. */
export function installSettingsMenu(doc) {
  const toggle = doc.getElementById("settings-toggle");
  const panel = doc.getElementById("controls-panel");
  if (!toggle || !panel || toggle.dataset.bound) return false;
  toggle.dataset.bound = "1";
  const set = (open) => {
    toggle.setAttribute("aria-expanded", open ? "true" : "false");
    panel.dataset.open = open ? "1" : "0";
  };
  set(false);
  toggle.addEventListener("click", () => set(toggle.getAttribute("aria-expanded") !== "true"));
  doc.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && toggle.getAttribute("aria-expanded") === "true") { set(false); toggle.focus(); }
  });
  return true;
}
