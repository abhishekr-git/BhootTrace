// BhootTrace 1.0 — "The Guest Who Never Left": dialogue delivery (task 9.3).
//
// Presents every Investigator Script_Line through its Table 5 medium (design
// §4.1, §7.3; Requirements 12.2, 12.3, 22.2, 22.4, 36.15, 40.4, 54.1, 54.3,
// 54.7, 57.2–57.4, 61.1–61.3, 61.5):
//   - NO LINE IS SPOKEN (owner decision, 30 Nov 2026): the six former Spoken_Lines
//     (D-01, D-02, D-06, D-07, D-11, D-12) are read like Written_Lines. D-01 and D-02 are
//     the note beside the telephone (surface telephoneNote), D-06 and D-07 are engraved on
//     the lens, D-11 and D-12 are the final handwritten message revealed with the Clear_Bell.
//     This module never calls the audio voice path and never waits on audio;
//   - a Written_Line (D-03, D-04, D-05, D-08, D-09, D-10) requests its in-world
//     text on its Table 5 object, shows the same text as a Subtitle, adds an
//     Accessible_Layer entry and is announced in the live region;
//   - D-06 and D-07 are engraved on the lens (Requirement 54.4).
//
// The Story_Director is the single timing authority. Its `line` message already
// carries the hold (holdMs: the Speech_Estimate or Reading_Estimate), and the
// director advances only when that hold ends or the player skips (Requirement
// 57.3, 61.5). This module sets no timer of its own: it presents what the
// director says, and the only events it sends are the player's skip (SKIP or
// SKIP_RECORDING, labelled "Skip the warning").
// A line never waits for audio: the text shows when the line message arrives and
// stays for its reading time (Requirement 36.15, 57.4).
//
// Line text always comes from story-data.js SCRIPT_LINES, never from runtime
// values, so no line can contain the guest name, a Slip_Id, a Receipt or a
// choice (Requirement 54.3, 22.4). D-04 only on branch 4B is enforced by the
// director (Requirement 54.7); the tests assert it.
//
//   const dialogue = createDialogue({ audio, onIntent, dispatch, currentLine, settings });
//   director.on(dialogue.handle);              // feed every director message
//   skipButton.onclick = () => dialogue.skip();
//   each frame: dialogue.expire(clock.now());  // same clock as the director's `at`
//   onIntent = (intent) => { renderDialogue(elements, intent); effects.inscribe(intent.written); }
//
// createDialogue options:
//   audio        ignored (kept so hosts need not change); dialogue never touches audio
//   onIntent     receives every intent (below)
//   dispatch     the director's dispatch, used by skip() and lineDone()
//   currentLine  optional () => director.context.line; skip() checks it so a
//                SKIP never lands after the line's hold already ended
//   settings     { muted: false, subtitles: true }; change with setSettings()
//
// Each intent:
//   subtitle     { id, speaker: "investigator", cue, text, medium, delivery, until } | null
//                what to show now; `until` is the director-clock time the Subtitle
//                may clear (message.at + hold), or null when the clock has no now()
//   written      { medium, id, text } | null    request: draw this text on the
//                Table 5 object (effects.js, tasks 10.1/10.3) and leave it there
//   announce     text | null                    request: announce in the live region
//   accessible   { id, medium, cue, text } | null  request: add an Accessible_Layer entry
//   skipControl  { visible, label, event }      event "SKIP_RECORDING" (Requirement 12.3)
//                or "SKIP"; hidden when no line is held
// `subtitle` and `skipControl` describe the screen now; `written`, `announce`
// and `accessible` are one-shot requests carried only by the intent of the line
// that caused them.
//
// Subtitles (Requirement 40.3, 40.4, 57.4): every line is on-screen text for its
// reading time, so the Subtitles setting never hides a line (no voice replaces it).
// The voice path (task 10.5) is disabled behind VOICE_ENABLED in audio-director.js.

import { DELIVERY, MEDIA, SCRIPT_LINES } from "./story-data.js";
import { createAnnouncer, el, setText } from "./ui-helpers.js";

export const SKIP_LINE_LABEL = "Skip line";
// Player-paced mode: a key clue (message.needsAck) stays until the player presses this.
export const GOT_IT_LABEL = "Got it";
export const SKIP_RECORDING_EVENT = "SKIP_RECORDING";

// The speaker cue shown before a Subtitle, derived from the Table 5 medium
// (story-data.js MEDIA). `inWorld` media carry the line as text on an object.
export const MEDIUM_CUES = Object.freeze({
  Telephone_Recording: Object.freeze({ cue: "[note beside the telephone]", label: "Note beside the telephone", inWorld: true }),
  Guestbook_Warning: Object.freeze({ cue: "[written in the guestbook]", label: "Written in the guestbook", inWorld: true }),
  Carbon_Annotation: Object.freeze({ cue: "[written on the carbon copy]", label: "Written on the carbon copy", inWorld: true }),
  Lens_Note: Object.freeze({ cue: "[note tied to the lens]", label: "Note tied to the lens", inWorld: true }),
  Lens_Engravings: Object.freeze({ cue: "[engraved on the lens]", label: "Engraved on the lens", inWorld: true }),
  Annotated_Slip: Object.freeze({
    cue: "[written on the investigator's second slip]", label: "Written on the investigator's second slip", inWorld: true,
  }),
  Bell_Recording: Object.freeze({ cue: "[handwritten message]", label: "Handwritten message", inWorld: true }),
});

const FALLBACK_CUE = Object.freeze({ cue: "[the previous investigator]", label: "The previous investigator", inWorld: false });

/** The speaker cue for a Table 5 medium. */
export function cueFor(medium) {
  return Object.hasOwn(MEDIA, medium) && MEDIUM_CUES[medium] ? MEDIUM_CUES[medium] : FALLBACK_CUE;
}

/** The Reading_Estimate rule (words / 4 per second, plus 1 s to find the text), in ms. */
export function readingMs(text) {
  return Math.round((String(text).split(/\s+/).filter(Boolean).length / 4 + 1) * 1000);
}

// A new night or an error abandons the line being held, so its Subtitle goes too.
const RESET_STATES = new Set(["LOADING", "READY", "ERROR_RECOVERY"]);
const HIDDEN_SKIP = Object.freeze({ visible: false, label: null, event: null });

const isInvestigatorLine = (id) => SCRIPT_LINES[id]?.kind === "Investigator";

function skipRecordingOf(interactions) {
  const item = Array.isArray(interactions) ? interactions.find((entry) => entry.event === SKIP_RECORDING_EVENT) : null;
  return item && item.enabled ? item.label || "Skip the warning" : null;
}

/** Pure dialogue presenter over Story_Director messages; see the file header. */
export function createDialogue({ audio = null, onIntent = null, dispatch = null, currentLine = null, settings = {} } = {}) {
  const options = { muted: settings.muted === true, subtitles: settings.subtitles !== false };
  let shown = null;          // the line whose Subtitle is on screen
  let held = null;           // the line the director is holding, as far as this module knows
  let recordingSkip = null;  // the SKIP_RECORDING label ("Skip the warning") while WARNING's note is read
  let together = null;       // a line shown with the one that follows it (D-01 + D-02): its text, once
  let lastView = "";
  let lastIntent = null;
  let seq = 0;
  const log = [];

  function subtitleOf() {
    if (!shown) return null;
    const { id, cue, text, medium, delivery, until } = shown;
    return { id, speaker: "investigator", cue, text, medium, delivery, until };
  }

  function skipControlOf() {
    if (held?.needsAck) return { visible: true, label: GOT_IT_LABEL, event: "SKIP", needsAck: true };
    if (recordingSkip) return { visible: true, label: recordingSkip, event: SKIP_RECORDING_EVENT };
    if (held) return { visible: true, label: SKIP_LINE_LABEL, event: "SKIP" };
    return { ...HIDDEN_SKIP };
  }

  function emit(requests = null) {
    const view = { subtitle: subtitleOf(), skipControl: skipControlOf() };
    const key = JSON.stringify(view);
    if (!requests && key === lastView) return null;
    lastView = key;
    const intent = { ...view, written: null, announce: null, accessible: null, ...(requests ?? {}) };
    lastIntent = intent;
    if (typeof onIntent === "function") onIntent(intent);
    return intent;
  }

  function deliver(message) {
    const { id } = message;
    const script = SCRIPT_LINES[id];
    const row = DELIVERY[id];
    // Table 1 verbatim. The one placeholder, R-01's "{slip}", takes the real Slip_Id the director names.
    let text = script.text.replace("{slip}", typeof message.slip === "string" && message.slip ? message.slip : "the original slip");
    const own = text; // the transcript keeps each line on its own
    if (together && message.together !== true) text = `${together} ${text}`; // D-01 and D-02 read as one note
    together = message.together === true ? text : null;
    const medium = row ? row.medium : message.medium;
    const delivery = row ? row.delivery : "Written";
    const { cue, label, inWorld } = cueFor(medium);
    const skipped = message.skipped === true;
    const holdMs = Number.isFinite(message.holdMs) ? message.holdMs : 0;
    const at = Number.isFinite(message.at) ? message.at : null;
    // A key clue the player must acknowledge has no timer: it stays until "Got it" (SKIP or LINE_DONE).
    const needsAck = message.needsAck === true && !skipped;
    // The challenge prompt and its notes stay until the player solves it (the state ends or C-04 replaces them).
    const persists = message.persist === true && !skipped;

    // Skipped lines are shown briefly: their Reading_Estimate, display only.
    const displayMs = skipped ? readingMs(text) : holdMs;
    const until = needsAck || persists ? Infinity : at === null ? null : at + displayMs;

    shown = { id, cue, text, medium, delivery, until, state: message.state ?? null, persistent: needsAck || persists,
      states: Array.isArray(message.persistStates) ? message.persistStates : null };
    held = needsAck ? { id, until: null, needsAck: true }
      : !skipped && holdMs > 0 ? { id, until: at === null ? null : at + holdMs } : null;

    const written = inWorld ? { medium, id, text: own } : null;
    const announce = `${label}: ${own}`;
    const accessible = { id, medium, cue, text: own };
    const intent = emit({ written, announce, accessible });
    log.push({
      seq: ++seq, id, state: message.state ?? null, delivery, medium, skipped,
      written: written !== null, subtitle: intent.subtitle !== null,
      announced: announce !== null, holdMs, displayMs, at, until,
    });
    return intent;
  }

  function handle(message) {
    if (!message || typeof message !== "object") return null;
    switch (message.type) {
      case "state":
        held = null; // entering a state ends the director's line sequence
        if (shown?.persistent && !(shown.states ?? [shown.state]).includes(message.state)) shown = null; // a waiting note belongs to its state
        recordingSkip = skipRecordingOf(message.interactions);
        if (RESET_STATES.has(message.state)) shown = null;
        return emit();
      case "interactions":
        recordingSkip = skipRecordingOf(message.interactions);
        return emit();
      case "line":
        if (!SCRIPT_LINES[message.id]) return null;
        if (!isInvestigatorLine(message.id)) {
          held = null; // the director moved on to on-screen text; not dialogue
          if (shown?.persistent) shown = null; // an acknowledged note is done
          return emit();
        }
        return deliver(message);
      default:
        return null;
    }
  }

  /** The skip control: SKIP_RECORDING ("Skip the warning") in WARNING, else SKIP for the held line. */
  function skip() {
    const control = skipControlOf();
    if (!control.visible || typeof dispatch !== "function") return { accepted: false };
    const target = control.event === "SKIP" ? held.id : null;
    if (target && typeof currentLine === "function" && currentLine() !== target) {
      held = null; // the hold already ended; a SKIP now would skip an animation instead
      emit();
      return { accepted: false };
    }
    const result = dispatch({ type: control.event }) ?? { accepted: false };
    if (result.accepted && target) {
      // Messages sent during dispatch may already have replaced the line.
      if (held?.id === target) held = null;
      if (shown?.id === target) shown = null;
      emit();
    }
    return result;
  }

  /** Kept for hosts that still call it: no voice exists, so nothing ever finishes and nothing is dispatched. */
  function lineDone() {
    return { accepted: false };
  }

  /** Display tick: clear a Subtitle or skip control whose `until` has passed. Never dispatches. */
  function expire(now) {
    if (!Number.isFinite(now)) return null;
    if (shown && shown.until !== null && now >= shown.until) shown = null;
    if (held && held.until !== null && now >= held.until) held = null;
    return emit();
  }

  function setSettings(next = {}) {
    if (typeof next.muted === "boolean") options.muted = next.muted;
    if (typeof next.subtitles === "boolean") options.subtitles = next.subtitles;
    return emit();
  }

  return {
    handle,
    skip,
    lineDone,
    expire,
    setSettings,
    get settings() { return { ...options }; },
    get intent() {
      return lastIntent ?? { subtitle: null, written: null, announce: null, accessible: null, skipControl: { ...HIDDEN_SKIP } };
    },
    get log() { return log.map((entry) => ({ ...entry })); },
  };
}

// --- rendering (textContent only, Requirement 44.1) ----------------------------

const announcers = new WeakMap();

function announcerFor(live) {
  if (!live) return null;
  if (!announcers.has(live)) announcers.set(live, createAnnouncer(live));
  return announcers.get(live);
}

/**
 * Show one intent. elements (all optional):
 *   subtitle    the Subtitle container (class "bt-subtitle"); hidden while no Subtitle
 *   cue, text   children of the container for the speaker cue and the line; without
 *               them the container gets "cue text" as one text
 *   skip        the skip button (class "bt-dialogue-skip"); the host binds dialogue.skip()
 *   announce    an announce(text) function, or `live`, the live-region element
 *   transcript  the Accessible_Layer list that collects each line as an <li>
 *   doc         the document for new elements (default: the global document)
 */
export function renderDialogue(elements = {}, intent = null) {
  if (!intent) return elements;
  const { subtitle: box, cue, text, skip, transcript, doc = globalThis.document } = elements;
  const sub = intent.subtitle;
  if (box) {
    box.hidden = !sub;
    if (cue || text) {
      if (cue) setText(cue, sub ? sub.cue : "");
      if (text) setText(text, sub ? sub.text : "");
    } else {
      setText(box, sub ? `${sub.cue} ${sub.text}` : "");
    }
    if (typeof box.setAttribute === "function") box.setAttribute("data-line", sub ? sub.id : "");
  }
  if (skip) {
    const control = intent.skipControl ?? HIDDEN_SKIP;
    skip.hidden = !control.visible;
    skip.disabled = !control.visible;
    setText(skip, control.visible ? control.label : "");
    if (typeof skip.setAttribute === "function") skip.setAttribute("data-event", control.event ?? "");
  }
  if (intent.announce) {
    const announce = typeof elements.announce === "function" ? elements.announce : announcerFor(elements.live);
    if (announce) announce(intent.announce);
  }
  if (intent.accessible && transcript && doc) {
    const { label } = cueFor(intent.accessible.medium);
    transcript.appendChild(el("li", {
      text: `${label}: ${intent.accessible.text}`, attrs: { "data-line": intent.accessible.id }, doc,
    }));
  }
  return elements;
}

// Default Subtitle look: readable size, high contrast (white on 85 % black),
// bottom-centre above the action area, and click-through so it never blocks the
// primary action. Low specificity (:where) so scene3d.css can override it; set
// --bt-subtitle-bottom to clear the host's action bar.
export const DIALOGUE_CSS = `
:where(.bt-subtitle) {
  position: fixed; left: 50%; bottom: var(--bt-subtitle-bottom, 7.5rem); transform: translateX(-50%);
  z-index: 20; max-width: min(46rem, calc(100vw - 2rem)); margin: 0; padding: 0.5rem 0.9rem;
  border-radius: 0.4rem; background: rgba(0, 0, 0, 0.85); color: #fff; text-align: center;
  font: 500 clamp(1.125rem, 1rem + 0.6vw, 1.5rem) / 1.4 system-ui, sans-serif; pointer-events: none;
}
:where(.bt-subtitle)[hidden], :where(.bt-dialogue-skip)[hidden] { display: none; }
:where(.bt-subtitle__cue) { display: block; font-size: 0.8em; font-style: italic; color: #f0e6cc; }
:where(.bt-dialogue-skip) {
  position: fixed; right: 1rem; bottom: 1rem; z-index: 21; min-width: 44px; min-height: 44px;
  padding: 0.5rem 1rem; border: 1px solid #f0e6cc; border-radius: 0.4rem; background: rgba(0, 0, 0, 0.85);
  color: #fff; font: 500 1rem / 1.2 system-ui, sans-serif; cursor: pointer;
}
`;

/** Add the default Subtitle styles once (a static stylesheet; no runtime values). */
export function installDialogueStyles(doc = globalThis.document) {
  if (!doc || typeof doc.createElement !== "function") return null;
  const existing = typeof doc.getElementById === "function" ? doc.getElementById("bt-dialogue-style") : null;
  if (existing) return existing;
  const style = doc.createElement("style");
  style.id = "bt-dialogue-style";
  style.textContent = DIALOGUE_CSS;
  (doc.head ?? doc.body)?.appendChild(style);
  return style;
}
