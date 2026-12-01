// BhootTrace 1.0 — the Audio_Director (design §7, Requirement 36).
//
// It extends the approach of sound.js (procedural Web Audio, no files, an
// AudioContext only after a gesture) and adds buses, room positions, ducking
// and the story cues of the Cue_Sheet (story-data.js CUE_SHEET, design §7.1).
// It has two parts:
//
//   1. planCues(message, context) — a pure cue planner. It maps Story_Director
//      messages ({ type: 'state' | 'story-event' | 'line' | 'presentation' |
//      'health', … }) to cue intents and enforces the story's sound rules:
//        - Intentional_Silence: ambience −15 dB within 0.3 s, held at least
//          1.5 s before T-08, and one wood creak (Requirement 36.10);
//        - no bell, confirming sound or buzzer in ACKNOWLEDGEMENT_LOST or
//          RETRY_DECISION (Requirement 36.5), and none in ERROR_RECOVERY (43.8);
//        - the Muffled_Bell only on DUPLICATE_RECORD_CONFIRMED, then the
//          footsteps (Requirement 55.5, 55.6, 36.11);
//        - the Clear_Bell, dawn and Bell_Recording only in EXORCISM and
//          CASE_COMPLETE after REPAIR_VERIFICATION_PASSED (Requirement 20.4, 36.6),
//          and the Bell_Recording (D-11, D-12) only once the Clear_Bell has rung,
//          never after the Muffled_Bell alone (Requirement 54.6);
//        - the telephone ring (S-RING) plays with the ARRIVAL presentation
//          ("camera-to-desk"), so it has finished before WARNING and D-01 begin
//          (see RING_MS below and docs/KIRO_LOG.md, 30 Nov 2026).
//      `line` messages plan nothing: dialogue.js requests each Spoken_Line once
//      through speak(), so a line is never requested twice.
//      Node tests import it directly.
//
//   2. createAudioDirector({ AudioContext, settings, assets, onLineEnd }) — the Web Audio engine:
//        unlock()             call inside the T-04 click handler, and in the Sound
//                             control's handler after setMuted(false); the only place
//                             an AudioContext is created or resumed (Requirement 11.3).
//                             It also starts loading the listed voice recordings.
//        handle(message)      feed every Story_Director message (director.on(audio.handle));
//                             subscribe before HEALTH_OK so the Connection_Status hum stops
//        cue(id, opts)        a Cue_Sheet cue started by an animation (same rules apply)
//        duck(bus, db, ms)    move a bus's story duck to `db` (0 restores it)
//        speak(lineId, { kind, holdMs, skipped })  the voice path (dialogue.js calls it once
//                             per Spoken_Line, when its line message arrives). Returns the log
//                             entry: audible, source ("recording" | "placeholder"), durationMs.
//        stopLine(lineId?)    the player skipped: fade the playing voice out (dialogue.skip()
//                             calls it; a host that dispatches SKIP or SKIP_RECORDING itself
//                             must call it too). A skipped line message also stops it.
//        onLineEnd(fn)        fn(lineId, { source }) when a voice finishes playing by itself
//                             (not when stopped or silent); returns an unsubscribe function.
//                             Wire it to dialogue.lineDone, which sends LINE_DONE only for a
//                             recording that was audible.
//        setAssets(assets)    the parsed assets.json; its `voice` entries choose recording
//                             or Placeholder_Bed per line (case-report.js loadCreditAssets)
//        setMuted, setBackgrounded, setVolume, setReducedIntensity, setListener, meter, dispose
//        log                  every cue: { seq, id, op, trigger, bus, gain, gainDb, … }
//        voices               per Spoken_Line: "placeholder" | "loading" | "ready" | "failed"
//      Without Web Audio every method is a silent no-op; Subtitles and Captions
//      carry the story (Requirement 36.7).
//
// The voice path (task 10.5, design §7.2–§7.3, Requirements 36.4, 36.15, 36.18–36.20,
// 37.3, 54.4, 54.6, 57.4):
//   - a line with a recording listed in assets.json plays static/assets/voice/D-xx.mp3
//     or .m4a (fetched and decoded once, after the T-04 gesture, then cached);
//   - a line with no listed recording plays a Placeholder_Bed: wordless filtered hiss
//     with a murmur envelope (audio-synth.js placeholderBed), exactly its Speech_Estimate;
//   - a listed file that is missing, still loading or fails to decode is silent: no
//     error message, and dialogue.js keeps the Subtitle for the whole hold;
//   - both go through the medium's runtime treatment (VOICE_TREATMENTS) and start the
//     moment speak() is called, so the voice and its Subtitle start together;
//   - while a voice or bed plays, ambience, sfx and tension duck by VOICE_DUCK.db
//     (at least 6 dB, Requirement 37.3);
//   - one voice at a time: a new line, a skip, mute or a new night fades the old one.
//
// Sound sources are rendered by audio-synth.js (procedural only, Requirement 36.8).

import { CUE_SHEET, DELIVERY, SCRIPT_LINES, T14_LABELS } from './story-data.js';
import { RENDERERS, TELEPHONE_RING_SECONDS, rng } from './audio-synth.js';

// --- shared constants ---------------------------------------------------------

export const BUSES = Object.freeze(['dialogue', 'sfx', 'ambience', 'tension']);
export const SILENCE_STATES = Object.freeze(['ACKNOWLEDGEMENT_LOST', 'RETRY_DECISION']);
export const ENDING_STATES = Object.freeze(['EXORCISM', 'CASE_COMPLETE']);
export const BELL_CUES = Object.freeze(['S-MUFFLED', 'S-CLEAR']);
// The Clear_Bell, the dawn and the Bell_Recording: nothing here plays before
// REPAIR_VERIFICATION_PASSED (Requirement 20.4, 36.6).
export const SUCCESS_CUES = Object.freeze(['S-CLEAR', 'A-MORN', 'V-D11', 'V-D12']);
export const BED_CUES = Object.freeze(['A-RAIN', 'A-MORN', 'S-CONN']);
// The Bell_Recording: plays only after the Clear_Bell has rung (Requirement 54.6).
export const BELL_RECORDING_CUES = Object.freeze(['V-D11', 'V-D12']);

const SHEET = Object.fromEntries(CUE_SHEET.map((row) => [row.id, row]));
const VOICE_BY_LINE = Object.fromEntries(CUE_SHEET.filter((row) => row.line).map((row) => [row.line, row]));
// The six Spoken_Lines (Table 8), in story order.
export const VOICE_LINES = Object.freeze(Object.keys(VOICE_BY_LINE).filter((id) => DELIVERY[id]?.delivery === 'Spoken'));
// OWNER DECISION (30 Nov 2026, docs/KIRO_LOG.md): the shipped game has NO spoken dialogue.
// No recording is fetched or played and no Placeholder_Bed sounds; speak() is a logged
// no-op ({ audible: false, reason: 'voice-disabled' }). The voice code below is kept so it
// could be re-enabled: set VOICE_ENABLED = true and restore the six Spoken rows in
// story-data.js DELIVERY. Nothing in gameplay waits on a voice (lines advance on reading time).
export const VOICE_ENABLED = false;
// The first line of the Telephone_Recording: the receiver lifts as it starts.
const LIFT_LINE = VOICE_LINES.find((id) => DELIVERY[id].medium === 'Telephone_Recording');
// Entering these abandons the line being held, so its voice stops too (as in dialogue.js).
const VOICE_RESET_STATES = Object.freeze(['LOADING', 'READY', 'ERROR_RECOVERY']);

// The telephone ring's length (audio-synth.js telephoneRing, ring-out included).
// S-RING starts with the ARRIVAL presentation ("camera-to-desk"). NOTE for the host
// (task 10.7): send ARRIVAL's ANIMATION_DONE only when both the camera move and
// RING_MS have passed since that presentation started, so the ring has finished
// before WARNING begins. If the player skips ARRIVAL, WARNING starts while the phone
// still rings; the receiver-lift click on entering WARNING then fades the ring out.
export const RING_MS = Math.round(TELEPHONE_RING_SECONDS * 1000);

// Room positions in metres (design §2.2; the Cue_Sheet gives most of them).
export const POSITIONS = Object.freeze({
  telephone: SHEET['S-RING'].position,
  slip: SHEET['S-SLIP'].position, // the first registration slip
  secondSlip: Object.freeze([0.28, 1.02, 0.1]),
  carbon: SHEET['S-CARBON'].position,
  bell: SHEET['S-MUFFLED'].position,
  lens: SHEET['S-LENS'].position,
  deskWood: Object.freeze([0.0, 0.85, -0.2]), // inside the desk body, under the top (Y = 1.00)
  missingHook: Object.freeze([-2.05, 1.7, -2.95]), // the empty hook on the key rack (room.anchors.missingHook)
  keyLanding: Object.freeze([0.3, 1.0, -0.13]), // where the Missing_Key lands on the desk
});

// Player-paced sounds: they follow what the player does, never fill silence.
// The apparition's figure, and where each Bhoot_Vision step's object sits (inspect positions).
export const APPARITION_POSITION = Object.freeze([3.0, 1.2, -0.55]);
export const INSPECT_POSITIONS = Object.freeze([
  POSITIONS.slip, // FIRST SLIP
  Object.freeze([0.0, 1.02, -0.2]), // DATABASE RECORD SAVED: the guestbook
  POSITIONS.bell, // CONFIRMATION LOST: the bell
  POSITIONS.secondSlip, // NEW SLIP CREATED
  Object.freeze([0.0, 1.02, -0.2]), // SECOND RECORD SAVED: the guestbook
  APPARITION_POSITION, // DUPLICATE MANIFESTATION
]);
// The telephone keeps ringing while it waits for the player (ARRIVAL, PICK_UP_RECEIVER):
// a soft re-ring every intervalMs, at most `max` times, each dbStep quieter than the last.
export const WAITING_PHONE = Object.freeze({ intervalMs: 7000, max: 3, dbStep: -3, fadeMs: 150 });
// Variants of the evidence chime (S-SLIP) that the reduced-intensity setting halves (−6 dB).
export const SOFT_VARIANTS = Object.freeze(['S-SLIP:swell', 'S-SLIP:warm', 'S-SLIP:tick', 'S-SLIP:stitch', 'S-SLIP:resolve']);
// The Bhoot_Vision step that is "CONFIRMATION LOST" (stitch) and the last (resolve).
const STITCH_STEP = T14_LABELS.indexOf('CONFIRMATION LOST');
const LAST_STEP = T14_LABELS.length - 1;

// Three footsteps that come closer (anticipation, task 13.3): from the far corner by the
// entrance (south wall Z = +3.0) to just behind the player's chair. Each is nearer than the
// last, so the level and the pan rise on their own (inverse distance and the panner).
// Consecutive points are at least 1.5 m apart and all lie behind every desk Camera_Anchor,
// which looks toward −Z (Requirement 36.11).
export const FOOTSTEPS = Object.freeze([
  Object.freeze({ position: Object.freeze([-2.8, 0.2, 2.9]), offsetMs: 0 }),
  Object.freeze({ position: Object.freeze([-1.3, 0.2, 2.35]), offsetMs: 750 }),
  Object.freeze({ position: Object.freeze([0.1, 0.2, 1.7]), offsetMs: 1450 }),
]);

function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.keys(value)) deepFreeze(value[key]);
  }
  return value;
}

// Listener poses, one per Camera_Anchor (design §3.1). The host may refine the
// pose every frame with setListener while the camera eases between anchors.
export const ANCHOR_POSES = deepFreeze({
  OPENING: { position: [0.0, 1.75, 2.6], target: [0.0, 1.2, -1.0] },
  DESK: { position: [0.0, 1.55, 1.3], target: [0.0, 1.0, -0.4] },
  TELEPHONE: { position: [-0.55, 1.45, 0.7], target: [-0.9, 1.05, -0.15] },
  SLIP: { position: [0.05, 1.35, 0.7], target: [0.0, 1.0, 0.08] },
  BELL: { position: [0.5, 1.4, 0.6], target: [0.72, 1.05, -0.05] },
  GUESTBOOK: { position: [0.0, 1.5, 0.5], target: [0.0, 1.02, -0.2] },
  CARBON: { position: [0.0, 1.45, 0.55], target: [0.0, 1.0, 0.05] },
  MIRROR: { position: [1.1, 1.55, 0.2], target: [3.4, 1.6, -0.6] },
  BHOOT_VISION: { position: [0.0, 1.45, 0.6], target: [-0.2, 1.1, -0.3] },
  REPAIR: { position: [0.05, 1.4, 0.6], target: [0.0, 1.0, 0.15] },
  RESTORED: { position: [0.0, 1.6, 1.6], target: [0.0, 1.2, -0.8] },
});

// The Intentional_Silence (S-SILENCE). T-08 follows T-07 after 2 s
// (story-director.js T08_DELAY_MS), so a 0.3 s duck holds 1.7 s before T-08.
export const SILENCE = Object.freeze({
  db: -15, attackMs: 300, minHoldMs: 1500, releaseMs: 3000, creakDelayMs: 900,
  // A lost acknowledgement on the reconstruction or replay page stays in one
  // state, so its silence releases by itself after this hold.
  eventHoldMs: 1800,
});

// Timing the effects should match so each physical sound starts within 100 ms
// of its animation (Requirement 36.9): the pen starts 350 ms after the slip slide.
export const TIMING = Object.freeze({
  penAfterSlipMs: 350,
  footstepsAfterBellMs: 900,
  motifDelayMs: 250,
  rainFadeInMs: 1500,
  rainFadeOutMs: 4000, // Lighting_State C: at least 2 s (Requirement 36.14)
  morningFadeInMs: 3000,
  morningDelayMs: 500,
  morningOutMs: 2000,
  connectionFadeMs: 1000,
  ringDuck: Object.freeze({ db: -6, attackMs: 150, holdMs: 2400, releaseMs: 800 }),
});

// The slow build before the second guest (task 13.3), in ms from DUPLICATE_RECORD_CONFIRMED.
// effects.js reads the same numbers, so the lamp, the strike, the key and the sounds line up.
//   full:    a held beat of near-silence, the Muffled_Bell, three approaching steps, a tick at
//            the empty hook, the key's fall (effects.js KEY_FALL_MS) and its clink: about 5.9 s.
//   reduced: one short run, no hush and no tick, done in about 0.7 s (reduced motion).
export const KEY_FALL_MS = 950;
export const ANTICIPATION = Object.freeze({
  full: Object.freeze({
    hushMs: 1250, bellMs: 1300, footAfterBellMs: 900, stepOffsetsMs: Object.freeze([0, 750, 1450]),
    keyTickMs: 4300, keyFallMs: 4900, clinkMs: 4900 + KEY_FALL_MS,
  }),
  reduced: Object.freeze({
    hushMs: 0, bellMs: 180, footAfterBellMs: 150, stepOffsetsMs: Object.freeze([0, 200, 400]),
    keyTickMs: null, keyFallMs: 180, clinkMs: 600,
  }),
});
export const HUSH = Object.freeze({ db: -16, attackMs: 250, minHoldMs: 900, releaseMs: 1400 });

// --- atmosphere (task 13.2): thunder, wind, the tension drone ------------------------

// Distant thunder. Gaps are drawn from a seeded generator, so a run is repeatable.
export const THUNDER = Object.freeze({
  seed: 1031, firstMinMs: 8000, firstMaxMs: 15000, minGapMs: 12000, maxGapMs: 30000,
  soundDelayMinMs: 700, soundDelayMaxMs: 2200, db: -15, reducedDb: -6, // peak ≈ −15 dBFS: under the −12 dBFS ceiling
});
export const WIND = Object.freeze({ db: -30, startDelayMs: 1500, fadeInMs: 4000, fadeOutMs: 4000 });
export const DRONE = Object.freeze({ db: -33, riseMs: 4000, dipMs: 1500, fallMs: 2500 });

/** The thunder timetable: each call gives { gapMs, delayMs }. The first gap counts from unlock. */
export function thunderSchedule(seed = THUNDER.seed) {
  const random = rng(seed);
  let first = true;
  return () => {
    const gapMs = first
      ? THUNDER.firstMinMs + Math.round(random() * (THUNDER.firstMaxMs - THUNDER.firstMinMs))
      : THUNDER.minGapMs + Math.round(random() * (THUNDER.maxGapMs - THUNDER.minGapMs));
    first = false;
    const delayMs = THUNDER.soundDelayMinMs + Math.round(random() * (THUNDER.soundDelayMaxMs - THUNDER.soundDelayMinMs));
    return { gapMs, delayMs };
  };
}

/** Why thunder (and its lightning flash) must not happen now, or null. */
export function thunderBlockReason(context) {
  if (!context.beds['A-RAIN']) return 'no-storm'; // before the night begins, or once the rain has faded
  if (SILENCE_STATES.includes(context.state) || context.silence) return 'intentional-silence';
  if (context.state === 'ERROR_RECOVERY') return 'error-recovery';
  if (context.lighting === 'C' || context.beds['A-MORN'] || ENDING_STATES.includes(context.state)) return 'storm-fading';
  return null;
}

/** The wind's target level (0 or 1): with the storm, never in the dawn. */
export function windTarget(context) {
  return thunderBlockReason({ ...context, state: 'READY', silence: false }) === null ? 1 : 0;
}

/**
 * The tension drone's target level 0–1: it rises with the apparition and the lens, dips
 * at ROOT_CAUSE_DISCOVERED (the approved tension dip), returns in the repair, and is gone
 * at the exorcism and in the Intentional_Silence.
 */
export function droneTarget(context) {
  const { state } = context;
  if (context.lighting === 'C' || context.beds['A-MORN'] || ENDING_STATES.includes(state)) return 0;
  if (SILENCE_STATES.includes(state) || state === 'ERROR_RECOVERY' || context.silence) return 0;
  switch (state) {
    case 'APPARITION_MANIFESTED':
    case 'BHOOT_VISION_READY':
    case 'REALITY_REVEAL':
      // Once the root cause is found the drone stays at its dip until the repair begins,
      // even if a late message still carries an earlier state.
      return context.rootCause ? 0.08 : 1;
    case 'ROOT_CAUSE_DISCOVERED':
      return 0.08;
    case 'REPAIR_DECISION':
    case 'SAFE_REPLAY_PENDING':
    case 'REPAIR_VERIFICATION_PENDING':
    case 'REPAIR_VERIFIED':
      return 0.5;
    default:
      return 0;
  }
}

// --- the voice path ---------------------------------------------------------------

// Runtime treatment per Table 5 medium (Requirement 36.18, design §7.2). Recordings
// are delivered dry; these make one clean master sound like its medium.
export const VOICE_TREATMENTS = deepFreeze({
  // The Telephone_Recording (D-01, D-02): a band-pass of about 300–3,400 Hz, a
  // small presence bump and light saturation.
  Telephone_Recording: {
    name: 'telephone', highpassHz: 300, lowpassHz: 3400, presence: { hz: 1700, q: 1, db: 4 }, drive: 1.8, makeupDb: 2,
  },
  // The Lens_Engravings voice (D-06, D-07): the investigator reading the engraving,
  // heard in a faint resonant, glassy room around the lens.
  Lens_Engravings: {
    name: 'lens-engraving', highpassHz: 110, glass: { wetDb: -13 },
    shimmer: { delayMs: 17, feedback: 0.32, hz: 2600, q: 4, db: -22 },
  },
  // The Bell_Recording (D-11, D-12): the last side of the mechanism wired to the bell;
  // warmer, slightly saturated, a gentle wow and the mechanism turning underneath.
  Bell_Recording: {
    name: 'bell-recording', highpassHz: 150, lowpassHz: 4800, warmth: { hz: 240, db: 3 }, drive: 1.4,
    wow: { hz: 0.55, depth: 0.0025 }, mechanismDb: -34,
  },
});

// While a voice or Placeholder_Bed plays, every other bus ducks (Requirement 37.3).
// The duck holds through the short beats between lines (bridgeMs) so it does not pump.
export const VOICE_DUCK = Object.freeze({
  buses: Object.freeze(['ambience', 'sfx', 'tension']), db: -8, attackMs: 120, bridgeMs: 450, releaseMs: 500,
});
export const VOICE_FADE_MS = 120; // a skipped or replaced voice fades out this fast

// A listed recording must live at static/assets/voice/<line id>.mp3 or .m4a.
export const VOICE_PATH = /^assets\/voice\/(D-\d{2})\.(mp3|m4a)$/;

/**
 * What assets.json says about Spoken_Line `lineId` (design §7.3):
 *   { status: 'unlisted' }          no entry with a path: play the Placeholder_Bed
 *   { status: 'listed', path }      play the recording at static/<path>
 *   { status: 'invalid', path }     listed, but not at assets/voice/<lineId>.mp3|.m4a: silent
 */
export function voiceListing(assets, lineId) {
  const voice = assets && typeof assets === 'object' && assets.voice && typeof assets.voice === 'object'
    && !Array.isArray(assets.voice) ? assets.voice : {};
  const entry = Object.hasOwn(voice, lineId) ? voice[lineId] : null;
  const path = entry && typeof entry.path === 'string' ? entry.path.trim() : '';
  if (!path) return { status: 'unlisted' };
  const match = VOICE_PATH.exec(path);
  return match && match[1] === lineId ? { status: 'listed', path } : { status: 'invalid', path };
}

/** Word counts of a Script_Line's sentences: where the Placeholder_Bed pauses (no words are used). */
export function phrasesOf(lineId) {
  const text = SCRIPT_LINES[lineId]?.text ?? '';
  const counts = text.split(/(?<=[.!?])\s+/).map((part) => part.split(/\s+/).filter(Boolean).length).filter((n) => n > 0);
  return counts.length > 0 ? counts : [1];
}

/** A Spoken_Line's Speech_Estimate in ms (Table 8): what its Placeholder_Bed lasts. */
export function speechMs(lineId) {
  const row = DELIVERY[lineId];
  return row && row.delivery === 'Spoken' ? Math.round(row.speechEstimate * 1000) : 0;
}

// --- 1. the pure cue planner ----------------------------------------------------

/** A fresh planner context: the night before T-04. No Health_Check has succeeded yet. */
export function initialPlanContext() {
  return {
    state: 'LOADING',
    lighting: 'A',
    healthy: false,
    verified: false, // REPAIR_VERIFICATION_PASSED seen in this replay
    duplicate: false, // a DUPLICATE_RECORD_CONFIRMED is waiting for its Muffled_Bell
    muffled: false, // the Muffled_Bell rang for the current duplicate
    footsteps: false, // the footsteps followed it
    clearRung: false, // the Clear_Bell rang in this night: the Bell_Recording may play
    lifted: false, // RECEIVER_LIFTED already played the receiver click: WARNING must not
    rootCause: false, // ROOT_CAUSE_DISCOVERED has been entered (the drone's dip holds until the repair)
    apparitionSeen: false, // APPARITION_INSPECTED already cued this night
    rootAcknowledged: false, // ROOT_CAUSE_ACKNOWLEDGED already cued this night
    retryPicked: false, // the player's pick of the new slip already made its paper sound (UNSAFE_RETRY_PENDING)
    carbonRead: false, // CARBON_EVIDENCE_REVEALED seen: the next retry is the 4B reconstruction
    reducedMotion: false, // the anticipation is short, with no hush, when the player reduces motion
    inspected: [], // Bhoot_Vision steps (0–5) that have had their discovery sound
    silence: false, // the incident's Intentional_Silence holds the ambience down
    beds: { 'A-RAIN': false, 'A-MORN': false, 'S-CONN': true }, // the loops that should be running
  };
}

/** Why the cue `id` may not play now, or null when it may (the rules in the file header). */
export function blockReason(id, context) {
  const { state } = context;
  if (id === 'A-MORN') return context.verified && ENDING_STATES.includes(state) ? null : 'before-verification';
  if (BED_CUES.includes(id)) return null;
  if (state === 'ERROR_RECOVERY') return 'error-recovery';
  if (SILENCE_STATES.includes(state) && id !== 'S-SILENCE') return 'intentional-silence';
  if (SUCCESS_CUES.includes(id) && !context.verified) return 'before-verification';
  if (SUCCESS_CUES.includes(id) && !ENDING_STATES.includes(state)) return 'outside-ending';
  if (BELL_RECORDING_CUES.includes(id) && !context.clearRung) return 'before-clear-bell';
  if (id === 'S-MUFFLED' && !context.duplicate) return 'no-duplicate';
  if (id === 'S-MUFFLED' && context.muffled) return 'already-rung';
  if (id === 'S-FOOT' && !context.muffled) return 'before-muffled-bell';
  if (id === 'S-FOOT' && context.footsteps) return 'already-walked';
  return null;
}

// Default fields of each cue's intent.
const DEFAULTS = {
  'A-RAIN': { op: 'start', fadeMs: TIMING.rainFadeInMs },
  'S-RING': { duck: { bus: 'ambience', ...TIMING.ringDuck } },
  'S-SLIP': { variant: 'slide' },
  'S-PEN': { after: 'S-SLIP', delayMs: TIMING.penAfterSlipMs },
  'S-SILENCE': {
    duck: { bus: 'ambience', db: SILENCE.db, attackMs: SILENCE.attackMs, minHoldMs: SILENCE.minHoldMs },
    creak: { delayMs: SILENCE.creakDelayMs, position: POSITIONS.deskWood },
    releaseMs: SILENCE.releaseMs,
    autoReleaseMs: null,
  },
  'S-FOOT': { after: 'S-MUFFLED', delayMs: TIMING.footstepsAfterBellMs, steps: FOOTSTEPS },
  'S-LENS': { motifDelayMs: TIMING.motifDelayMs },
  'S-HELD': { op: 'silent' },
  'A-MORN': { op: 'start', fadeMs: TIMING.morningFadeInMs, delayMs: TIMING.morningDelayMs },
  'S-CONN': { op: 'start', fadeMs: TIMING.connectionFadeMs },
};

/** A cue intent for Cue_Sheet row `id`, with its buses and position from the sheet. */
function intentFor(id, trigger, extra = {}) {
  const row = SHEET[id];
  return {
    op: 'play', id, trigger, buses: row ? [...row.buses] : [], position: row?.position ? [...row.position] : null,
    delayMs: 0, after: null, ...DEFAULTS[id], ...extra,
  };
}

/** Record an allowed intent in the (copied) context. */
function commit(context, intent) {
  if (intent.op === 'start') context.beds[intent.id] = true;
  if (intent.op === 'stop') context.beds[intent.id] = false;
  if (intent.op === 'play' && intent.id === 'S-MUFFLED') context.muffled = true;
  if (intent.op === 'play' && intent.id === 'S-FOOT') context.footsteps = true;
  if (intent.op === 'play' && intent.id === 'S-CLEAR') context.clearRung = true;
  if (intent.op === 'play' && intent.id === 'S-SILENCE' && !intent.autoReleaseMs) context.silence = true;
  if (intent.op === 'release' && intent.id === 'S-SILENCE') context.silence = false;
}

function copyContext(context) {
  return { ...context, beds: { ...context.beds }, inspected: [...(context.inspected ?? [])] };
}

function planner(context) {
  const next = copyContext(context);
  const cues = [];
  const blocked = [];
  const offer = (intent) => {
    if (['play', 'start', 'speak'].includes(intent.op)) {
      const reason = blockReason(intent.id, next);
      if (reason) {
        blocked.push({ id: intent.id, op: intent.op, trigger: intent.trigger, reason });
        return false;
      }
    }
    commit(next, intent);
    cues.push(intent);
    return true;
  };
  return { next, cues, blocked, offer };
}

function planState(message, ctx, offer) {
  ctx.state = message.state;
  if (message.lighting && message.lighting !== 'HOLD') ctx.lighting = message.lighting;
  const trigger = `state:${message.state}`;
  if (ctx.silence && !SILENCE_STATES.includes(ctx.state)) {
    offer(intentFor('S-SILENCE', trigger, { op: 'release' })); // fast duck → slow return
  }
  switch (message.state) {
    case 'READY': // the title, and a new night after REPLAY (Requirement 3.5)
      Object.assign(ctx, {
        verified: false, duplicate: false, muffled: false, footsteps: false, clearRung: false,
        lifted: false, rootCause: false, apparitionSeen: false, rootAcknowledged: false, inspected: [],
        retryPicked: false, carbonRead: false,
      });
      if (ctx.beds['A-MORN']) offer(intentFor('A-MORN', trigger, { op: 'stop', fadeMs: TIMING.morningOutMs }));
      break;
    case 'ARRIVAL': // entered by T-04 (Requirement 36.1); the ring starts with its presentation
      if (!ctx.beds['A-RAIN']) offer(intentFor('A-RAIN', 'action:T-04'));
      break;
    case 'ACKNOWLEDGEMENT_LOST':
      offer(intentFor('S-SILENCE', trigger));
      break;
    case 'UNSAFE_RETRY_PENDING': // the player picked the new slip (or chose to reconstruct): answer at once
      if (!ctx.retryPicked) {
        ctx.retryPicked = true;
        offer(intentFor('S-SLIP', trigger, { variant: 'choice', position: [...POSITIONS.secondSlip] }));
      }
      break;
    case 'ROOT_CAUSE_DISCOVERED': // the drone's dip holds until REPAIR_DECISION
      ctx.rootCause = true;
      break;
    case 'SAFE_REPLAY_PENDING': // a new Replay_Session must earn its own verification
      Object.assign(ctx, { verified: false, clearRung: false });
      break;
    case 'EXORCISM':
      offer(intentFor('S-CLEAR', trigger));
      break;
    default:
      break;
  }
  if (ctx.lighting === 'C' && !ctx.beds['A-MORN'] && offer(intentFor('A-MORN', 'lighting:C'))) {
    offer(intentFor('A-RAIN', 'lighting:C', { op: 'stop', fadeMs: TIMING.rainFadeOutMs }));
  }
}

function planEvent(message, ctx, offer) {
  const trigger = `event:${message.name}`;
  if (message.state) ctx.state = message.state;
  switch (message.name) {
    case 'CHECK_IN_REQUESTED':
    case 'SAFE_REPLAY_STARTED':
      offer(intentFor('S-SLIP', trigger));
      break;
    case 'UNSAFE_RETRY_REQUESTED': // the first slip set aside, a fresh slip
      // The pick already sounded when the story entered UNSAFE_RETRY_PENDING: one cue per action.
      if (ctx.retryPicked) ctx.retryPicked = false;
      else offer(intentFor('S-SLIP', trigger, { variant: 'choice', position: [...POSITIONS.secondSlip] }));
      break;
    case 'REPAIR_SELECTED': // T-16: the original slip picked up again
      offer(intentFor('S-SLIP', trigger, { variant: 'choice' }));
      break;
    case 'ACKNOWLEDGEMENT_LOST':
      // The incident's silence starts with the ACKNOWLEDGEMENT_LOST state; the
      // reconstruction and the replay lose their acknowledgement inside another state.
      if (message.session !== 'incident') offer(intentFor('S-SILENCE', trigger, { autoReleaseMs: SILENCE.eventHoldMs }));
      break;
    case 'DUPLICATE_RECORD_CONFIRMED': { // the true acknowledgement of the second, distinct operation
      Object.assign(ctx, { duplicate: true, muffled: false, footsteps: false });
      // Anticipation (task 13.3): a held beat of near-silence, then the muffled strike.
      const A = ctx.reducedMotion ? ANTICIPATION.reduced : ANTICIPATION.full;
      if (A.hushMs > 0) offer(intentFor('S-SILENCE', trigger, { variant: 'hush', duck: { bus: 'ambience', ...HUSH }, creak: null, autoReleaseMs: A.hushMs, releaseMs: HUSH.releaseMs }));
      offer(intentFor('S-MUFFLED', trigger, { delayMs: A.bellMs }));
      break;
    }
    case 'BHOOT_VISION_ACTIVATED':
      ctx.inspected = []; // a fresh set of steps (also after a RETRY_READ)
      offer(intentFor('S-LENS', trigger));
      break;
    // Evidence feedback (task 13.2). These are variants of the slip's paper cue (S-SLIP, sfx),
    // so the Cue_Sheet needs no new row. The silence states still block them.
    case 'CARBON_EVIDENCE_REVEALED':
      ctx.carbonRead = true;
      // The story sends this while RETRY_DECISION is still the state; the player's choice has
      // already ended the silence, so it is planned as the CARBON_EVIDENCE it begins.
      ctx.state = 'CARBON_EVIDENCE';
      offer(intentFor('S-SLIP', trigger, { variant: 'chime', position: [...POSITIONS.carbon], delayMs: 600 }));
      break;
    case 'CAUSE_IDENTIFIED':
      offer(intentFor('S-SLIP', trigger, { variant: 'chime', position: [...POSITIONS.secondSlip] }));
      break;
    case 'CAUSE_REJECTED':
      offer(intentFor('S-SLIP', trigger, {
        variant: 'knock', position: [...(message.choice === 'first-slip' ? POSITIONS.slip : POSITIONS.bell)],
      }));
      break;
    case 'IDEMPOTENT_RETRY_CONFIRMED':
      offer(intentFor('S-HELD', trigger));
      break;
    // Player-paced moments: each sound answers something the player just did.
    case 'RECEIVER_LIFTED': // the player picked up the telephone: the click, and the ring stops
      if (!ctx.lifted) {
        ctx.lifted = true; // so WARNING does not click a second time
        offer(intentFor('S-RING', trigger, {
          variant: 'receiver-lift', buses: ['sfx'], position: [...POSITIONS.telephone], duck: null, fadeRingMs: WAITING_PHONE.fadeMs,
        }));
      }
      break;
    case 'APPARITION_INSPECTED': // a cold swell and a soft chime at the figure
      if (!ctx.apparitionSeen) {
        ctx.apparitionSeen = true;
        offer(intentFor('S-SLIP', trigger, { variant: 'swell', position: [...APPARITION_POSITION] }));
      }
      break;
    case 'ROOT_CAUSE_ACKNOWLEDGED': // relief and curiosity: a short warm resolving tone, not placed in the room
      if (!ctx.rootAcknowledged) {
        ctx.rootAcknowledged = true;
        offer(intentFor('S-SLIP', trigger, { variant: 'warm', position: null }));
      }
      break;
    case 'REPAIR_VERIFICATION_PASSED':
      ctx.verified = true;
      break;
    case 'REPAIR_VERIFICATION_FAILED':
      ctx.verified = false; // the Held_Bell settles without ringing (Requirement 19.9)
      break;
    default:
      break;
  }
}

/** The Bhoot_Vision step (0–5) a message names: by its label text, else by index. */
function inspectStep({ index, label, position }) {
  const byLabel = T14_LABELS.indexOf(label);
  if (byLabel >= 0) return byLabel;
  if (Number.isInteger(index) && index >= 0 && index <= LAST_STEP) return index;
  // t14-label presentations number their steps from 1 (detail.position of detail.total).
  if (Number.isInteger(position) && position >= 1 && position <= LAST_STEP + 1) return position - 1;
  return -1;
}

/**
 * The player inspected Bhoot_Vision step `step`: a soft discovery tick that rises a little
 * with the step, a low stitch for CONFIRMATION LOST (no bell), a gentle resolve on the last.
 * One cue per step per night, whichever of the window event and the t14-label presentation
 * arrives first. `afterLens` asks the engine to wait for the lens sound to finish.
 */
function planInspect(ctx, offer, trigger, detail, worldPosition = null) {
  const step = inspectStep(detail);
  if (step < 0 || ctx.inspected.includes(step)) return;
  ctx.inspected.push(step);
  const position = Array.isArray(worldPosition) && worldPosition.length === 3 && worldPosition.every(Number.isFinite)
    ? [...worldPosition] : [...INSPECT_POSITIONS[step]];
  const common = { position, step, afterLens: true };
  if (step === STITCH_STEP) offer(intentFor('S-SLIP', trigger, { ...common, variant: 'stitch' }));
  else if (step === LAST_STEP) offer(intentFor('S-SLIP', trigger, { ...common, variant: 'resolve', rate: 1.5 })); // a fifth above the root-cause tone
  else offer(intentFor('S-SLIP', trigger, { ...common, variant: 'tick', rate: round(2 ** (step / 12), 4) }));
}

function planInspection(message, ctx, offer) {
  planInspect(ctx, offer, 'event:bhoot:inspect', message, message.worldPosition);
}

function planPresentation(message, ctx, offer) {
  if (message.phase !== 'start') return;
  const trigger = `presentation:${message.name}`;
  if (message.state) ctx.state = message.state;
  switch (message.name) {
    case 't14-label':
      if (message.detail) planInspect(ctx, offer, trigger, message.detail, message.detail.worldPosition);
      break;
    case 'camera-to-desk': // ARRIVAL: the telephone rings while the camera turns to it (RING_MS)
      offer(intentFor('S-RING', trigger));
      break;
    case 'signing':
      offer(intentFor('S-PEN', trigger));
      break;
    case 'carbon-lift':
      offer(intentFor('S-CARBON', trigger));
      break;
    case 'duplicate': { // the DUPLICATE_CONFIRMED presentation, after the Muffled_Bell
      const A = ctx.reducedMotion ? ANTICIPATION.reduced : ANTICIPATION.full;
      const steps = FOOTSTEPS.map((step, i) => ({ ...step, offsetMs: A.stepOffsetsMs[i] }));
      if (offer(intentFor('S-FOOT', trigger, { delayMs: A.footAfterBellMs, steps }))) {
        // The Missing_Key: a faint tick at the empty hook 0.6 s before it falls, then the clink on the desk.
        const later = (ms) => ({ after: 'S-MUFFLED', delayMs: ms - A.bellMs });
        if (A.keyTickMs !== null) offer(intentFor('S-SLIP', trigger, { variant: 'hook', position: [...POSITIONS.missingHook], ...later(A.keyTickMs) }));
        offer(intentFor('S-SLIP', trigger, { variant: 'clink', position: [...POSITIONS.keyLanding], ...later(A.clinkMs) }));
      }
      break;
    }
    case 'wrong-repair-warning': // T-15: the new choice slip picked up
      offer(intentFor('S-SLIP', trigger, { variant: 'choice', position: [...POSITIONS.secondSlip] }));
      break;
    default:
      break;
  }
}

function planHealth(message, ctx, offer) {
  if (message.ok !== true) return;
  ctx.healthy = true;
  if (ctx.beds['S-CONN']) offer(intentFor('S-CONN', 'connection:ready', { op: 'stop', fadeMs: TIMING.connectionFadeMs }));
}

/**
 * Map one Story_Director message to cue intents. Pure: the given context is not
 * changed; the next one is returned.
 *
 * Returns { cues, blocked, context }. Each cue intent has
 *   op        'play' | 'start' | 'stop' | 'release' | 'silent' ('speak' comes only from speak())
 *   id        the CUE_SHEET id;  trigger  what fired it ('state:ACKNOWLEDGEMENT_LOST',
 *             'event:…', 'presentation:…', 'action:T-04', 'lighting:C', 'connection:…')
 *   buses, position, delayMs, after (a cue id it follows), plus cue-specific fields
 *   (duck, creak, steps, fadeMs, variant).
 * `blocked` lists cues a rule refused, with the reason. `line` messages plan nothing:
 * dialogue.js requests each Spoken_Line through speak(), exactly once.
 */
export function planCues(message, context = initialPlanContext()) {
  const { next, cues, blocked, offer } = planner(context);
  if (message && typeof message === 'object') {
    if (message.type === 'state') planState(message, next, offer);
    else if (message.type === 'story-event') planEvent(message, next, offer);
    else if (message.type === 'presentation') planPresentation(message, next, offer);
    else if (message.type === 'health') planHealth(message, next, offer);
    else if (message.type === 'inspect') planInspection(message, next, offer); // the page's 'bhoot:inspect'
  }
  return { cues, blocked, context: next };
}

/**
 * The waiting telephone's n-th soft re-ring (n = 1…WAITING_PHONE.max), 7 s apart, each 3 dB
 * quieter than the one before. Refused once the player has lifted the receiver, once the story
 * has left ARRIVAL, in the silence states and in ERROR_RECOVERY, and after the last one.
 */
export function planReRing(context, n) {
  const { next, cues, blocked, offer } = planner(context);
  const trigger = `timer:re-ring-${n}`;
  const refuse = (reason) => blocked.push({ id: 'S-RING', op: 'play', trigger, reason });
  if (!Number.isInteger(n) || n < 1 || n > WAITING_PHONE.max) refuse('re-ring-limit');
  else if (next.lifted) refuse('receiver-lifted');
  else if (next.state !== 'ARRIVAL') refuse('not-waiting');
  else {
    offer(intentFor('S-RING', trigger, {
      variant: 're-ring', n, duck: null, delayMs: 0, dbOffset: n * WAITING_PHONE.dbStep,
    }));
  }
  return { cues, blocked, context: next };
}

/** Plan one cue the host starts directly (an animation's sound), under the same rules. */
export function planCue(id, options = {}, context = initialPlanContext()) {
  const { next, cues, blocked, offer } = planner(context);
  if (SHEET[id]) {
    const op = options.op ?? (BED_CUES.includes(id) ? 'start' : DEFAULTS[id]?.op ?? 'play');
    const extra = { ...options, op, trigger: options.trigger ?? 'direct' };
    if (options.position) extra.position = [...options.position];
    offer(intentFor(id, extra.trigger, extra));
  } else {
    blocked.push({ id, op: 'play', trigger: options.trigger ?? 'direct', reason: 'not-in-cue-sheet' });
  }
  return { cues, blocked, context: next };
}

// --- 2. the Web Audio engine ------------------------------------------------------

// Mix levels in dB (gain before the bus, panner and master). Level audit, task 13.3: the real
// engine rendered offline in headless Chrome (OfflineAudioContext, listener at the cue's own
// Camera_Anchor), measured at the master after the limiter. Peak / RMS dBFS (one run; HRTF moves
// a cue about ±0.5 dB between runs):
//   rain + wind bed        RMS −29.5            (target −32…−28)
//   thunder                peak −16.9 (computed: renderer peak −0.9 + level −15 + ceiling −1)
//   physical: receiver −14.9, slip −15.2, pen −17.7, carbon −14.8, choice −17.2, paper −19.7,
//             key clink −15.3, knock −16.9, lens −14.0   (target peak −18…−14)
//   discovery: chime −12.5, swell −15.1, warm −14.9, stitch −16.0, tick −14.2, resolve −13.2
//             (target −16…−12; loudest 50 ms RMS 8.5…10 dB above the bed RMS)
//   footsteps −15.2 → −12.0 → −10.3 (closer each step); Muffled_Bell −13.8; hook tick −26.8 (faint on purpose)
//   Clear_Bell peak −6.1 with a long tail (−16 at 2…5 s later); morning bed RMS −32.0
//   silence / hush: ambience 15…16 dB under the bed; nothing clipped.
// Keep the order (tests_js/audio-levels.test.mjs): Clear_Bell loudest; discovery above physical; the
// bed far under every cue. Audio was measured, not heard: nobody has judged it by ear yet.
const LEVELS = {
  'S-RING': -9,
  'S-SLIP': -14,
  'S-SLIP:choice': -11.5,
  'S-PEN': -16,
  'S-CARBON': -15,
  'S-SILENCE': -16, // the wood creak
  'S-MUFFLED': -17,
  'S-FOOT': -7.5, // behind the listener; the steps get louder by coming closer (task 13.3 level audit)
  'S-SLIP:chime': -1.8, // evidence found: a soft glass tick
  'S-SLIP:knock': -7, // a dull knock: not that one
  'S-SLIP:hook': -20, // the empty hook ticks, a moment before the key falls
  'S-SLIP:clink': -16, // the Missing_Key lands on the desk
  'S-SLIP:paper': -9, // "Got it": a soft paper tick
  // Player-paced cues (levels from the 13.3 audit, see the table above).
  'S-RING:re-ring': -14, // the waiting telephone, softer than the first ring (then dbOffset per repeat)
  'S-RING:receiver-lift': -12, // the click when the player lifts the receiver
  'S-SLIP:swell': -13, // the apparition inspected: cold swell and chime
  'S-SLIP:warm': -14, // the root cause acknowledged
  'S-SLIP:tick': -2.3, // a Bhoot_Vision step inspected
  'S-SLIP:stitch': -9.3, // CONFIRMATION LOST
  'S-SLIP:resolve': -8, // the sixth step
  'S-LENS': -19,
  'S-LENS:motif': -19,
  'S-CLEAR': -5,
  'voice:recording': 0, // delivered at about −18 LUFS (design §7.2)
  'voice:placeholder': -12, // a murmur under the Subtitle, not a performance
  'voice:lift': -12, // the receiver-lift click at the start of the Telephone_Recording
};
// Startling cues are 6 dB softer with reduced intensity (Requirement 37.6).
const STARTLE = ['S-RING', 'S-MUFFLED', 'S-FOOT', 'S-SILENCE'];
const REDUCED_DB = -6;
const TENSION_REDUCED_DB = -8;

/** The mix levels and bed layers, read-only, for the level test. */
export const CUE_LEVELS_DB = LEVELS;

const SLIP_SOURCES = {
  choice: 'slipChoice', chime: 'evidenceChime', knock: 'dullKnock',
  swell: 'apparitionSwell', warm: 'warmResolve', tick: 'evidenceChime', stitch: 'stitchLow', resolve: 'warmResolve',
  hook: 'hookTick', clink: 'keyClink', paper: 'slipChoice',
};

// Each loop is a few layers (rendered key, level, optional slow gust LFO depth).
export const BED_LAYERS = {
  'A-RAIN': [
    { key: 'rainPatter', db: -10, lfo: { hz: 0.05, depth: 0.15 } }, // roof and sill patter
    { key: 'rainStreak', db: -24, lfo: { hz: 0.07, depth: 0.25 } }, // water on the window
    { key: 'rainRumble', db: -27 }, // the storm's low body, kept above 45 Hz
  ],
  'A-MORN': [
    { key: 'morningAir', db: -26 }, // a calm bed
    { key: 'birdsong', db: -18 }, // soft birds
  ],
  'S-CONN': [{ key: 'connectionHum', db: -27 }],
};

// The Placeholder_Bed source of each Spoken_Line: exactly its Speech_Estimate long.
const bedKey = (lineId) => `bed:${lineId}`;
const bedSource = (lineId, seed) => ['placeholderBed', 24000, seed, { seconds: speechMs(lineId) / 1000, phrases: phrasesOf(lineId) }];

// Rendered sources: renderer, sample rate (lower where the content allows,
// to save memory), seed and renderer options.
const SOURCES = {
  rainPatter: ['rainPatter', 48000],
  rainStreak: ['rainStreak', 24000],
  rainRumble: ['rainRumble', 16000],
  connectionHum: ['connectionHum', 16000],
  telephoneRing: ['telephoneRing', 48000],
  receiverLift: ['receiverLift', 48000],
  [bedKey('D-01')]: bedSource('D-01', 101),
  [bedKey('D-02')]: bedSource('D-02', 102),
  slipSlide: ['slipSlide', 48000],
  slipChoice: ['slipChoice', 48000],
  penScratch: ['penScratch', 48000],
  woodCreak: ['woodCreak', 48000],
  muffledBell: ['muffledBell', 48000],
  footstep0: ['footstep', 48000, 23],
  footstep1: ['footstep', 48000, 24],
  footstep2: ['footstep', 48000, 26],
  carbonLift: ['carbonLift', 48000],
  lensSweep: ['lensSweep', 48000],
  lensMotif: ['lensMotif', 24000],
  [bedKey('D-06')]: bedSource('D-06', 106),
  [bedKey('D-07')]: bedSource('D-07', 107),
  clearBell: ['clearBell', 48000],
  mechanism: ['mechanismCrackle', 24000],
  [bedKey('D-11')]: bedSource('D-11', 111),
  [bedKey('D-12')]: bedSource('D-12', 112),
  morningAir: ['morningAir', 16000],
  birdsong: ['birdsong', 24000],
  thunder: ['thunderRoll', 16000],
  windBed: ['windBed', 16000],
  evidenceChime: ['evidenceChime', 48000],
  apparitionSwell: ['apparitionSwell', 24000],
  warmResolve: ['warmResolve', 24000],
  stitchLow: ['stitchLow', 24000],
  dullKnock: ['dullKnock', 24000],
  hookTick: ['hookTick', 48000],
  keyClink: ['keyClink', 48000],
  tensionDrone: ['tensionDrone', 16000],
};
// Render order for the idle warm-up: what the story needs first comes first.
const WARM_ORDER = Object.keys(SOURCES);

const MASTER_CEILING = 0.89; // −1 dB after the limiter
const ANCHOR_WINDOW_S = 3; // an `after` cue older than this no longer delays its follower

const dbToGain = (db) => (db === null || db === -Infinity ? 0 : 10 ** (db / 20));
const clamp01 = (value) => Math.min(1, Math.max(0, Number.isFinite(value) ? value : 1));
const round = (value, places = 4) => (value === null ? null : Math.round(value * 10 ** places) / 10 ** places);

function setParam(param, value) {
  if (!param) return;
  param.value = value;
}

function setXYZ(node, prefix, [x, y, z]) {
  if (node[`${prefix}X`]) {
    setParam(node[`${prefix}X`], x);
    setParam(node[`${prefix}Y`], y);
    setParam(node[`${prefix}Z`], z);
    return true;
  }
  return false;
}

// Voice recordings resolve against static/, where this module lives (same origin).
const STATIC_BASE = new URL('./', import.meta.url).href;
// After a voice ends, the Bell_Recording's mechanism and wow stop with it.
const VOICE_TAIL_S = 0.05;

const shaperCurves = new Map();
/**
 * A soft-clip curve tanh(k·x)/k: unity gain for quiet signals, so the treatment does
 * not change the line's loudness, and gentle rounding of the peaks (light saturation).
 */
function saturationCurve(drive) {
  if (!shaperCurves.has(drive)) {
    const curve = new Float32Array(1025);
    for (let i = 0; i < curve.length; i += 1) curve[i] = Math.tanh(drive * ((i / 512) - 1)) / drive;
    shaperCurves.set(drive, curve);
  }
  return shaperCurves.get(drive);
}

/** The player's reduced-motion choice (the page's Settings flag or the system setting), when there is a page. */
function reducedMotionNow() {
  try {
    if (typeof document !== 'undefined' && document.body?.dataset?.reducedEffects === 'on') return true;
    return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

/** Tell the page (window event) when there is a page; the renderer listens for 'bhoot:thunder'. */
function defaultEmit(name, detail) {
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
    window.dispatchEvent(new CustomEvent(name, { detail }));
  }
}

/**
 * The engine. `settings`: { sound (default true), muted, volume (0–1, default 1),
 * reducedIntensity, prerender (default true: render sources in idle ticks before
 * the gesture; no AudioContext is involved) }. `onLog(entry)` receives each log entry.
 * `assets`: the parsed assets.json (or call setAssets later). `onLineEnd(lineId, info)`:
 * a voice finished by itself. `fetch` and `baseUrl` load the recordings (defaults:
 * the global fetch and this module's folder, static/).
 */
export function createAudioDirector({
  AudioContext: AudioContextClass, settings = {}, onLog = null, timers = globalThis,
  assets = null, onLineEnd = null, fetch: fetchFn = globalThis.fetch, baseUrl = STATIC_BASE, emit: emitFn = defaultEmit,
  events = typeof window !== 'undefined' ? window : null, // where the page's 'bhoot:inspect' arrives
} = {}) {
  const supported = typeof AudioContextClass === 'function';
  const options = {
    muted: settings.sound === false || settings.muted === true, // the Sound setting is on by default
    volume: clamp01(settings.volume ?? 1),
    reducedIntensity: Boolean(settings.reducedIntensity),
  };
  let plan = initialPlanContext();
  let ctx = null;
  let graph = null;
  let disposed = false;
  let seq = 0;
  let suspendTimer = null;
  let backgrounded = false; // the tab is hidden: the context is suspended and a voice is stopped
  let warmTimer = null;
  let listenerPose = ANCHOR_POSES.OPENING;
  let hushUntil = 0; // context time until which thunder waits (the anticipation's held beat)
  let silence = null; // { deepAt, minHold, depth } while the Intentional_Silence holds
  const log = [];
  const blocked = [];
  const rendered = new Map(); // key -> { channels, sampleRate } waiting to become an AudioBuffer
  const buffers = new Map(); // key -> AudioBuffer
  const beds = new Map(); // cue id -> { out, sources, others }
  const live = new Set(); // one-shot node groups still playing
  const tagged = new Map(); // tag -> the one-shot group playing under it (the ring)
  const lastStart = new Map(); // cue id -> context time it started
  let manifest = assets; // the parsed assets.json
  const recordings = new Map(); // line id -> { status: 'loading' | 'ready' | 'failed', buffer, promise }
  let voice = null; // the voice playing now: { id, line, source, src, out, nodes, extras, startAt, endAt, stopped }
  let talk = null; // the dialogue duck on the other buses: { start, from, attackEnd, releaseAt, releaseEnd, depth }
  const lineEndListeners = new Set(typeof onLineEnd === 'function' ? [onLineEnd] : []);

  // ---- sources

  function render(key) {
    if (!rendered.has(key) && !buffers.has(key)) {
      const [name, sampleRate, seed, rendererOptions] = SOURCES[key];
      let result;
      if (rendererOptions !== undefined) result = RENDERERS[name](sampleRate, seed, rendererOptions);
      else if (seed === undefined) result = RENDERERS[name](sampleRate);
      else result = RENDERERS[name](sampleRate, seed);
      rendered.set(key, { channels: result.channels, sampleRate });
    }
  }

  function bufferFor(key) {
    if (buffers.has(key)) return buffers.get(key);
    render(key);
    const { channels, sampleRate } = rendered.get(key);
    const buffer = ctx.createBuffer(channels.length, channels[0].length, sampleRate);
    channels.forEach((data, i) => buffer.getChannelData(i).set(data));
    rendered.delete(key); // the AudioBuffer holds the samples now
    buffers.set(key, buffer);
    return buffer;
  }

  function warmUp() {
    warmTimer = null;
    if (disposed) return;
    const key = WARM_ORDER.find((name) => !rendered.has(name) && !buffers.has(name));
    if (!key) return;
    render(key);
    warmTimer = timers.setTimeout(warmUp, 30);
    warmTimer?.unref?.();
  }

  // ---- graph

  function buildGraph() {
    const sum = ctx.createGain();
    const limiter = ctx.createDynamicsCompressor();
    setParam(limiter.threshold, -6);
    setParam(limiter.knee, 3);
    setParam(limiter.ratio, 20);
    setParam(limiter.attack, 0.001);
    setParam(limiter.release, 0.15);
    const ceiling = ctx.createGain();
    ceiling.gain.value = MASTER_CEILING;
    const volume = ctx.createGain();
    volume.gain.value = options.volume;
    const mute = ctx.createGain();
    mute.gain.value = options.muted ? 0 : 1;
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 2048;
    sum.connect(limiter);
    limiter.connect(ceiling);
    ceiling.connect(volume);
    volume.connect(mute);
    mute.connect(analyser);
    analyser.connect(ctx.destination);
    const buses = {};
    for (const name of BUSES) {
      const input = ctx.createGain(); // cues connect here
      const side = ctx.createGain(); // short mix ducks (the ring over the rain)
      const duck = ctx.createGain(); // story ducks: duck() and the Intentional_Silence
      const talk = ctx.createGain(); // the dialogue duck while a voice plays (VOICE_DUCK)
      const level = ctx.createGain();
      level.gain.value = busLevel(name);
      input.connect(side);
      side.connect(duck);
      duck.connect(talk);
      talk.connect(level);
      level.connect(sum);
      buses[name] = { input, side, duck, talk, level };
    }
    graph = { sum, limiter, ceiling, volume, mute, analyser, buses };
    applyListener();
  }

  function busLevel(name) {
    return name === 'tension' && options.reducedIntensity ? dbToGain(TENSION_REDUCED_DB) : 1;
  }

  /** Ramp `param` from its current value to `value` over `seconds`, starting at `at`. */
  function ramp(param, value, seconds, at = ctx.currentTime) {
    param.cancelScheduledValues(at);
    param.setValueAtTime(param.value, at);
    if (seconds > 0) param.linearRampToValueAtTime(value, at + seconds);
    else param.setValueAtTime(value, at);
  }

  function makePanner(position) {
    const panner = ctx.createPanner();
    try {
      panner.panningModel = 'HRTF'; // where available; equal-power otherwise
    } catch {
      panner.panningModel = 'equalpower';
    }
    panner.distanceModel = 'inverse';
    panner.refDistance = 1.2;
    panner.rolloffFactor = 0.8;
    panner.maxDistance = 20;
    if (!setXYZ(panner, 'position', position) && typeof panner.setPosition === 'function') panner.setPosition(...position);
    return panner;
  }

  function applyListener() {
    const listener = ctx?.listener;
    if (!listener) return;
    const [px, py, pz] = listenerPose.position;
    const [tx, ty, tz] = listenerPose.target;
    const length = Math.hypot(tx - px, ty - py, tz - pz) || 1;
    const forward = [(tx - px) / length, (ty - py) / length, (tz - pz) / length];
    if (setXYZ(listener, 'position', [px, py, pz])) {
      setXYZ(listener, 'forward', forward);
      setXYZ(listener, 'up', [0, 1, 0]);
    } else {
      listener.setPosition?.(px, py, pz);
      listener.setOrientation?.(...forward, 0, 1, 0);
    }
  }

  function disconnect(...nodes) {
    for (const node of nodes) {
      try {
        node?.disconnect();
      } catch {
        /* already disconnected */
      }
    }
  }

  /**
   * Play rendered source `key` once on `bus`; returns the context time it starts.
   * With `tag`, the group can be faded out early with fadeTagged(tag).
   */
  function playOnce(key, { bus, db, position = null, at, tag = null, lowpassHz = 0, rate = 1 }) {
    const source = ctx.createBufferSource();
    source.buffer = bufferFor(key);
    if (rate !== 1) setParam(source.playbackRate, rate); // a higher step in the Bhoot_Vision chain sounds a little higher
    const gain = ctx.createGain();
    gain.gain.value = dbToGain(db);
    source.connect(gain);
    const panner = position ? makePanner(position) : null;
    const dull = lowpassHz > 0 && panner ? filterNode('lowpass', lowpassHz) : null; // a darker tone reads as "behind"
    if (dull) {
      gain.connect(dull);
      dull.connect(panner);
      panner.connect(graph.buses[bus].input);
    } else if (panner) {
      gain.connect(panner);
      panner.connect(graph.buses[bus].input);
    } else {
      gain.connect(graph.buses[bus].input);
    }
    const startAt = Math.max(ctx.currentTime, at ?? ctx.currentTime);
    source.start(startAt);
    const group = { source, gain, panner, startAt, endAt: startAt + (source.buffer.duration || 0) };
    live.add(group);
    if (tag) tagged.set(tag, group);
    source.onended = () => {
      live.delete(group);
      if (tag && tagged.get(tag) === group) tagged.delete(tag);
      disconnect(source, gain, dull, panner);
    };
    return startAt;
  }

  /** Fade out the tagged one-shot if it is still sounding; true when it was. */
  function fadeTagged(tag, fadeMs) {
    const group = tagged.get(tag);
    const now = ctx.currentTime;
    if (!group || group.endAt <= now) return false;
    tagged.delete(tag);
    ramp(group.gain.gain, 0, fadeMs / 1000, now);
    try {
      group.source.stop(now + fadeMs / 1000 + 0.01);
    } catch {
      /* already stopped */
    }
    return true;
  }

  /** When an intent starts: `delayMs` after its `after` cue if that cue just played, else after now. */
  function startTime(intent) {
    const now = ctx.currentTime;
    const delay = (intent.delayMs || 0) / 1000;
    const anchor = intent.after ? lastStart.get(intent.after) : undefined;
    if (anchor !== undefined && now - anchor < ANCHOR_WINDOW_S) return Math.max(now, anchor + delay);
    return now + delay;
  }

  function levelOf(intent) {
    const key = `${intent.id}:${intent.variant}`;
    const base = (LEVELS[key] ?? LEVELS[intent.id] ?? -12) + (intent.dbOffset ?? 0);
    const halved = STARTLE.includes(intent.id) || SOFT_VARIANTS.includes(key); // reduced intensity: half as loud
    return base + (options.reducedIntensity && halved ? REDUCED_DB : 0);
  }

  /** The soonest a Bhoot_Vision sound may start, so it never sits on the lens sweep and motif. */
  function afterLens(at) {
    const lens = lastStart.get('S-LENS');
    return lens === undefined ? at : Math.max(at, lens + TIMING.motifDelayMs / 1000 + 2.6); // the motif is 2.6 s
  }

  // ---- cue players (each returns its start time)

  function sideDuck({ bus, db, attackMs, holdMs, releaseMs }, at) {
    const param = graph.buses[bus].side.gain;
    ramp(param, dbToGain(db), attackMs / 1000, at);
    param.setValueAtTime(dbToGain(db), at + (attackMs + holdMs) / 1000);
    param.linearRampToValueAtTime(1, at + (attackMs + holdMs + releaseMs) / 1000);
  }

  function startSilence(intent, at) {
    const { bus, db, attackMs, minHoldMs } = intent.duck;
    const param = graph.buses[bus].duck.gain;
    const depth = dbToGain(db);
    ramp(param, depth, attackMs / 1000, at); // ≥12 dB down within 0.5 s
    silence = { deepAt: at + attackMs / 1000, minHold: minHoldMs / 1000, depth, bus };
    if (intent.creak) playOnce('woodCreak', { bus: 'sfx', db: levelOf(intent), position: intent.creak.position, at: at + intent.creak.delayMs / 1000 });
    if (intent.variant === 'hush') hushUntil = at + (intent.autoReleaseMs + intent.releaseMs) / 1000; // no thunder in the held beat
    if (intent.autoReleaseMs) releaseSilence({ releaseMs: intent.releaseMs }, at + intent.autoReleaseMs / 1000);
    return at;
  }

  /** Slow return after the silence, never before its minimum hold. */
  function releaseSilence(intent, notBefore = ctx.currentTime) {
    if (!silence) return;
    const param = graph.buses[silence.bus].duck.gain;
    const at = Math.max(notBefore, ctx.currentTime, silence.deepAt + silence.minHold);
    param.cancelScheduledValues(at);
    param.setValueAtTime(silence.depth, at);
    param.linearRampToValueAtTime(1, at + intent.releaseMs / 1000);
    silence = null;
  }

  const PLAYERS = {
    'S-RING': (intent, at) => {
      if (intent.variant === 'receiver-lift') { // the player lifted the receiver: click, and the ring tail goes
        fadeTagged('S-RING', intent.fadeRingMs ?? WAITING_PHONE.fadeMs);
        return playOnce('receiverLift', { bus: 'sfx', db: levelOf(intent), position: intent.position, at });
      }
      if (intent.duck) sideDuck(intent.duck, at); // the first ring ducks the rain; a re-ring does not
      return playOnce('telephoneRing', { bus: 'sfx', db: levelOf(intent), position: intent.position, at, tag: 'S-RING' });
    },
    'S-SLIP': (intent, at) => playOnce(SLIP_SOURCES[intent.variant] ?? 'slipSlide', {
      bus: 'sfx', db: levelOf(intent), position: intent.position, rate: intent.rate ?? (intent.variant === 'paper' ? 1.25 : 1),
      at: intent.afterLens ? afterLens(at) : at,
    }),
    'S-PEN': (intent, at) => playOnce('penScratch', { bus: 'sfx', db: levelOf(intent), position: intent.position, at }),
    'S-CARBON': (intent, at) => playOnce('carbonLift', { bus: 'sfx', db: levelOf(intent), position: intent.position, at }),
    'S-SILENCE': startSilence,
    'S-MUFFLED': (intent, at) => playOnce('muffledBell', { bus: 'sfx', db: levelOf(intent), position: intent.position, at }),
    'S-FOOT': (intent, at) => {
      intent.steps.forEach((step, i) => playOnce(`footstep${i % 3}`,
        { bus: 'sfx', db: levelOf(intent) + (step.db ?? 0), position: step.position, at: at + step.offsetMs / 1000, lowpassHz: 3800 }));
      return at;
    },
    'S-LENS': (intent, at) => {
      playOnce('lensMotif', { bus: 'tension', db: LEVELS['S-LENS:motif'], at: at + intent.motifDelayMs / 1000 });
      return playOnce('lensSweep', { bus: 'sfx', db: levelOf(intent), position: intent.position, at });
    },
    'S-CLEAR': (intent, at) => playOnce('clearBell', { bus: 'sfx', db: levelOf(intent), position: intent.position, at }),
  };

  // ---- beds (loops on the ambience bus)

  function startBed(id, fadeMs, at = ctx.currentTime) {
    if (beds.has(id)) return;
    const out = ctx.createGain();
    out.gain.value = 0;
    out.connect(graph.buses.ambience.input);
    const sources = [];
    const others = [];
    for (const layer of BED_LAYERS[id]) {
      const source = ctx.createBufferSource();
      source.buffer = bufferFor(layer.key);
      source.loop = true;
      const gain = ctx.createGain();
      gain.gain.value = dbToGain(layer.db);
      source.connect(gain);
      gain.connect(out);
      if (layer.lfo) { // a slow gust, so the loop never sounds static
        const lfo = ctx.createOscillator();
        lfo.frequency.value = layer.lfo.hz;
        const depth = ctx.createGain();
        depth.gain.value = dbToGain(layer.db) * layer.lfo.depth;
        lfo.connect(depth);
        depth.connect(gain.gain);
        lfo.start(at);
        sources.push(lfo);
        others.push(depth);
      }
      source.start(at, Math.random() * (source.buffer.duration || 0));
      sources.push(source);
      others.push(gain);
    }
    ramp(out.gain, 1, fadeMs / 1000, at);
    beds.set(id, { out, sources, others });
  }

  function stopBed(id, fadeMs) {
    const bed = beds.get(id);
    if (!bed) return;
    beds.delete(id);
    const end = ctx.currentTime + fadeMs / 1000;
    ramp(bed.out.gain, 0, fadeMs / 1000);
    bed.sources.forEach((node, i) => {
      if (i === bed.sources.length - 1) node.onended = () => disconnect(...bed.sources, ...bed.others, bed.out);
      try {
        node.stop(end + 0.05);
      } catch {
        /* already stopped */
      }
    });
  }

  /** Start or stop loops so the running ones match the planner's beds (after unlock or unmute). */
  function syncBeds() {
    for (const id of BED_CUES) {
      if (plan.beds[id] && !beds.has(id)) startBed(id, DEFAULTS[id].fadeMs);
      if (!plan.beds[id] && beds.has(id)) stopBed(id, 300);
    }
  }

  // ---- atmosphere (task 13.2): thunder with its lightning flash, wind, the tension drone

  const nextThunder = thunderSchedule();
  const loops = {}; // 'wind' | 'drone' -> { out, level, source, target }
  let thunderTimer = null;
  let windTimer = null;
  let windReady = false; // the wind starts shortly after the gesture, not with it
  let atmosphereStarted = false;

  const windDb = () => WIND.db + (options.reducedIntensity ? REDUCED_DB : 0);

  /** Start the loop `slot` when it is first wanted, then ramp it to `target` (0 or more, up to 1). */
  function setLoop(slot, { key, bus, db, target, riseMs, fallMs }) {
    let loop = loops[slot];
    if (!loop) {
      if (target <= 0) return;
      const out = ctx.createGain();
      out.gain.value = 0;
      out.connect(graph.buses[bus].input);
      const level = ctx.createGain();
      level.gain.value = dbToGain(db);
      const source = ctx.createBufferSource();
      source.buffer = bufferFor(key);
      source.loop = true;
      source.connect(level);
      level.connect(out);
      source.start(ctx.currentTime);
      loop = { out, level, source, target: 0 };
      loops[slot] = loop;
    }
    if (loop.target === target) return;
    ramp(loop.out.gain, target, (target > loop.target ? riseMs : fallMs) / 1000);
    loop.target = target;
  }

  /** Bring the wind and the drone to what the story state wants (called after every message). */
  function syncAtmosphere() {
    if (!ctx || disposed) return;
    if (windReady) {
      setLoop('wind', { key: 'windBed', bus: 'ambience', db: windDb(), target: windTarget(plan), riseMs: WIND.fadeInMs, fallMs: WIND.fadeOutMs });
    }
    const dip = plan.state === 'ROOT_CAUSE_DISCOVERED';
    setLoop('drone', { key: 'tensionDrone', bus: 'tension', db: DRONE.db, target: droneTarget(plan), riseMs: DRONE.riseMs, fallMs: dip ? DRONE.dipMs : DRONE.fallMs });
  }

  /**
   * One thunder cue: the lightning flash now ('bhoot:thunder' { delayMs }), the roll
   * `delayMs` later. Refused in the Intentional_Silence, in ERROR_RECOVERY and once the storm fades.
   */
  function fireThunder(delayMs) {
    if (!ctx || disposed) return null;
    const reason = thunderBlockReason(plan) ?? (ctx.currentTime < hushUntil ? 'held-beat' : null);
    if (reason) {
      blocked.push({ id: 'A-THUNDER', op: 'play', trigger: 'schedule', reason, state: plan.state });
      return null;
    }
    const intent = { id: 'A-THUNDER', op: 'play', trigger: 'schedule', buses: ['ambience'], position: null };
    emitFn('bhoot:thunder', { delayMs });
    if (options.muted) return record(intent, { audible: false, reason: 'muted', extra: { delayMs } });
    const db = THUNDER.db + (options.reducedIntensity ? THUNDER.reducedDb : 0);
    const startAt = playOnce('thunder', { bus: 'ambience', db, at: ctx.currentTime + delayMs / 1000, tag: 'A-THUNDER' });
    return record(intent, { db, audible: true, startAt, extra: { delayMs } });
  }

  function scheduleThunder() {
    if (disposed || thunderTimer !== null) return;
    const { gapMs, delayMs } = nextThunder();
    thunderTimer = timers.setTimeout(() => {
      thunderTimer = null;
      fireThunder(delayMs);
      scheduleThunder();
    }, gapMs);
    thunderTimer?.unref?.();
  }

  function startAtmosphere() {
    if (atmosphereStarted) return;
    atmosphereStarted = true;
    scheduleThunder();
    windTimer = timers.setTimeout(() => {
      windTimer = null;
      windReady = true;
      syncAtmosphere();
    }, WIND.startDelayMs);
    windTimer?.unref?.();
  }

  // ---- logging

  function audibility() {
    if (!supported) return { audible: false, reason: 'unsupported' };
    if (disposed) return { audible: false, reason: 'disposed' };
    if (!ctx) return { audible: false, reason: 'locked' }; // no gesture yet
    if (options.muted) return { audible: false, reason: 'muted' };
    return { audible: true, reason: null };
  }

  function record(intent, { db = null, audible, reason = null, startAt = null, extra = null }) {
    const entry = {
      seq: ++seq,
      id: intent.id,
      op: intent.op,
      trigger: intent.trigger,
      bus: intent.buses.length > 0 ? intent.buses.join('/') : null,
      buses: [...intent.buses],
      gain: round(dbToGain(db)),
      gainDb: db === null || db === -Infinity ? null : round(db, 1),
      position: intent.position ? [...intent.position] : null,
      variant: intent.variant ?? null,
      startAt: round(startAt, 3),
      audible,
      reason,
    };
    if (intent.duck) entry.duck = { ...intent.duck };
    if (intent.fadeMs !== undefined) entry.fadeMs = intent.fadeMs;
    if (intent.steps) entry.steps = intent.steps.map((step) => ({ position: [...step.position], offsetMs: step.offsetMs }));
    if (intent.line) entry.line = intent.line;
    if (intent.rate !== undefined) entry.rate = intent.rate;
    if (intent.step !== undefined) entry.step = intent.step;
    if (intent.n !== undefined) entry.n = intent.n;
    if (extra) Object.assign(entry, extra);
    log.push(entry);
    if (typeof onLog === 'function') {
      try {
        onLog(entry);
      } catch {
        /* a logger must never break the sound */
      }
    }
    return entry;
  }

  function noteBlocked(items) {
    for (const item of items) blocked.push({ ...item, state: plan.state });
  }

  // ---- the waiting telephone: soft re-rings while the player has not lifted the receiver

  let reRingTimer = null;

  function clearReRing() {
    if (reRingTimer !== null) timers.clearTimeout(reRingTimer);
    reRingTimer = null;
  }

  /** After the first ring: one re-ring every WAITING_PHONE.intervalMs, at most WAITING_PHONE.max. */
  function startReRing() {
    clearReRing();
    let n = 0;
    const schedule = () => {
      reRingTimer = timers.setTimeout(() => {
        reRingTimer = null;
        if (disposed || !ctx || options.muted) return;
        n += 1;
        const result = planReRing(plan, n);
        plan = result.context;
        noteBlocked(result.blocked);
        if (result.cues.length === 0) return; // lifted, or the story moved on: no more
        execute(result.cues[0]);
        if (n < WAITING_PHONE.max) schedule();
      }, WAITING_PHONE.intervalMs);
      reRingTimer?.unref?.();
    };
    schedule();
  }

  // ---- executing intents

  function execute(intent) {
    const { audible, reason } = audibility();
    switch (intent.op) {
      case 'silent': // the Held_Bell: a Caption, no sound
        return record(intent, { audible: false, reason: 'silent-by-design' });
      case 'speak':
        return speakIntent(intent);
      case 'start':
      case 'stop': {
        const bedDb = intent.op === 'start' ? 0 : -Infinity;
        if (!audible) return record(intent, { db: bedDb, audible: false, reason });
        if (intent.op === 'start') startBed(intent.id, intent.fadeMs, startTime(intent));
        else stopBed(intent.id, intent.fadeMs);
        return record(intent, { db: bedDb, audible: true, startAt: ctx.currentTime });
      }
      case 'release':
        if (ctx) releaseSilence(intent);
        return record(intent, { db: 0, audible, reason });
      default: {
        const db = intent.id === 'S-SILENCE' ? intent.duck.db : levelOf(intent);
        if (!audible) return record(intent, { db, audible: false, reason });
        const player = PLAYERS[intent.id];
        if (!player) return record(intent, { db, audible: false, reason: 'no-player' });
        const startAt = player(intent, startTime(intent));
        lastStart.set(intent.id, startAt);
        if (intent.id === 'S-RING' && intent.trigger === 'presentation:camera-to-desk') startReRing();
        return record(intent, { db, audible: true, startAt });
      }
    }
  }

  // ---- the voice path (design §7.2–§7.3)

  // Optional node types: a browser without one skips that stage of the treatment.
  function filterNode(type, hz, q = 0.7, db = 0) {
    if (typeof ctx.createBiquadFilter !== 'function') return null;
    const node = ctx.createBiquadFilter();
    node.type = type;
    setParam(node.frequency, hz);
    setParam(node.Q, q);
    setParam(node.gain, db);
    return node;
  }

  function shaperNode(drive) {
    if (typeof ctx.createWaveShaper !== 'function') return null;
    const node = ctx.createWaveShaper();
    node.curve = saturationCurve(drive);
    node.oversample = '2x';
    return node;
  }

  function gainNode(db) {
    const node = ctx.createGain();
    node.gain.value = dbToGain(db);
    return node;
  }

  /**
   * The lens's glassy room. A ConvolverNode needs an impulse at the context's own
   * sample rate, so it is rendered on first use (once) rather than in the warm-up.
   */
  function roomNode() {
    const key = 'glassRoom';
    if (!buffers.has(key)) {
      const rate = ctx.sampleRate || 48000;
      const { channels } = RENDERERS.glassRoomImpulse(rate);
      const buffer = ctx.createBuffer(channels.length, channels[0].length, rate);
      channels.forEach((data, i) => buffer.getChannelData(i).set(data));
      buffers.set(key, buffer);
    }
    try {
      const room = ctx.createConvolver();
      room.buffer = buffers.get(key);
      return room;
    } catch {
      return null; // the dry voice still plays
    }
  }

  /**
   * Wire voice source `src` through the medium's runtime treatment (VOICE_TREATMENTS)
   * into `out`. Returns the nodes to disconnect afterwards and the extra sources
   * (the Bell_Recording's wow and mechanism) that stop with the voice.
   */
  function treat(medium, src, out, at, end) {
    const spec = VOICE_TREATMENTS[medium];
    const nodes = [];
    const extras = [];
    let head = src;
    const chain = (node) => {
      if (!node) return;
      head.connect(node);
      head = node;
      nodes.push(node);
    };
    if (!spec) {
      src.connect(out);
      return { nodes, extras };
    }
    chain(filterNode('highpass', spec.highpassHz));
    if (spec.name === 'telephone') {
      chain(filterNode('highpass', spec.highpassHz)); // two stages: the steep edge of a phone line
      chain(filterNode('peaking', spec.presence.hz, spec.presence.q, spec.presence.db));
      chain(filterNode('lowpass', spec.lowpassHz));
      chain(filterNode('lowpass', spec.lowpassHz));
      chain(shaperNode(spec.drive)); // light saturation
      chain(gainNode(spec.makeupDb));
      head.connect(out);
    } else if (spec.name === 'lens-engraving') {
      head.connect(out); // the dry voice
      const room = typeof ctx.createConvolver === 'function' ? roomNode() : null; // a faint glassy room
      if (room) {
        const wet = gainNode(spec.glass.wetDb);
        head.connect(room);
        room.connect(wet);
        wet.connect(out);
        nodes.push(room, wet);
      }
      if (typeof ctx.createDelay === 'function') { // a short resonant shimmer
        const { delayMs, feedback, hz, q, db } = spec.shimmer;
        const delay = ctx.createDelay(0.1);
        setParam(delay.delayTime, delayMs / 1000);
        const resonance = filterNode('bandpass', hz, q);
        const loop = ctx.createGain();
        loop.gain.value = feedback;
        const level = gainNode(db);
        head.connect(delay);
        const tap = resonance ?? delay;
        if (resonance) delay.connect(resonance);
        tap.connect(loop);
        tap.connect(level);
        loop.connect(delay);
        level.connect(out);
        nodes.push(delay, loop, level);
        if (resonance) nodes.push(resonance);
      }
    } else if (spec.name === 'bell-recording') {
      chain(filterNode('lowshelf', spec.warmth.hz, 0.7, spec.warmth.db)); // warmer
      chain(filterNode('lowpass', spec.lowpassHz));
      chain(shaperNode(spec.drive));
      head.connect(out);
      if (src.playbackRate && typeof ctx.createOscillator === 'function') { // a gentle mechanical wow
        const lfo = ctx.createOscillator();
        setParam(lfo.frequency, spec.wow.hz);
        const depth = ctx.createGain();
        depth.gain.value = spec.wow.depth;
        lfo.connect(depth);
        depth.connect(src.playbackRate);
        lfo.start(at);
        lfo.stop(end + VOICE_TAIL_S);
        extras.push(lfo);
        nodes.push(depth);
      }
      const turning = ctx.createBufferSource(); // the mechanism turning underneath
      turning.buffer = bufferFor('mechanism');
      turning.loop = true;
      const level = gainNode(spec.mechanismDb);
      level.gain.setValueAtTime(dbToGain(spec.mechanismDb), Math.max(at, end - 0.2));
      level.gain.linearRampToValueAtTime(0, end);
      turning.connect(level);
      level.connect(out);
      turning.start(at);
      turning.stop(end + VOICE_TAIL_S);
      extras.push(turning);
      nodes.push(level);
    }
    return { nodes, extras };
  }

  function talkValueAt(time) {
    const d = talk;
    if (!d) return 1;
    if (time <= d.start) return d.from;
    if (time < d.attackEnd) return d.from + ((d.depth - d.from) * (time - d.start)) / (d.attackEnd - d.start);
    if (time <= d.releaseAt) return d.depth;
    if (time < d.releaseEnd) return d.depth + ((1 - d.depth) * (time - d.releaseAt)) / (d.releaseEnd - d.releaseAt);
    return 1;
  }

  /**
   * The dialogue duck (Requirement 37.3): the other buses go down VOICE_DUCK.db from
   * `at`, stay down until `until` plus the bridge, then return. A voice that starts
   * inside the bridge keeps them down, so D-01 → D-02 and D-11 → D-12 do not pump.
   */
  function duckTalk(at, until) {
    const depth = dbToGain(VOICE_DUCK.db);
    const from = talkValueAt(at);
    const attackEnd = at + VOICE_DUCK.attackMs / 1000;
    const releaseAt = Math.max(attackEnd, until + VOICE_DUCK.bridgeMs / 1000);
    const releaseEnd = releaseAt + VOICE_DUCK.releaseMs / 1000;
    for (const bus of VOICE_DUCK.buses) {
      const param = graph.buses[bus].talk.gain;
      param.cancelScheduledValues(at);
      param.setValueAtTime(from, at);
      param.linearRampToValueAtTime(depth, attackEnd);
      param.setValueAtTime(depth, releaseAt);
      param.linearRampToValueAtTime(1, releaseEnd);
    }
    talk = { start: at, from, attackEnd, releaseAt, releaseEnd, depth };
  }

  function notifyLineEnd(lineId, info) {
    for (const listener of [...lineEndListeners]) {
      try {
        listener(lineId, { ...info });
      } catch {
        /* a listener must never break the sound */
      }
    }
  }

  function voiceFields(lineId, source) {
    const medium = DELIVERY[lineId]?.medium ?? null;
    return { line: lineId, source, medium, treatment: VOICE_TREATMENTS[medium]?.name ?? null };
  }

  /** Start `buffer` now as the voice of `intent.line`; returns its log entry. */
  function startVoice(intent, buffer, source, fields) {
    const lineId = intent.line;
    const at = ctx.currentTime;
    const end = at + buffer.duration;
    const db = LEVELS[`voice:${source}`];
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    const out = gainNode(db);
    const { nodes, extras } = treat(fields.medium, src, out, at, end);
    const panner = intent.position ? makePanner(intent.position) : null;
    if (panner) {
      out.connect(panner);
      panner.connect(graph.buses.dialogue.input);
    } else {
      out.connect(graph.buses.dialogue.input);
    }
    src.start(at);
    // The Telephone_Recording starts with the receiver lifting; that also stops a ring
    // still sounding because the player skipped ARRIVAL.
    const lift = lineId === LIFT_LINE;
    const ringFaded = lift ? fadeTagged('S-RING', 60) : false;
    if (lift) playOnce('receiverLift', { bus: 'dialogue', db: LEVELS['voice:lift'], position: intent.position, at });
    duckTalk(at, end);
    const current = { id: intent.id, line: lineId, source, src, out, panner, nodes, extras, startAt: at, endAt: end, stopped: false };
    voice = current;
    src.onended = () => {
      disconnect(src, out, panner, ...nodes, ...extras);
      if (voice === current) voice = null;
      if (!current.stopped) notifyLineEnd(lineId, { source }); // played to its end
    };
    return record(intent, {
      db, audible: true, startAt: at,
      extra: {
        ...fields, durationMs: Math.round(buffer.duration * 1000), endAt: round(end, 3), receiverLift: lift, ringFaded,
        duck: { buses: [...VOICE_DUCK.buses], db: VOICE_DUCK.db, attackMs: VOICE_DUCK.attackMs },
      },
    });
  }

  /** Fade out the playing voice (skip, next line, mute, new night); true when one was playing. */
  function stopVoice(reason, fadeMs = VOICE_FADE_MS) {
    const current = voice;
    if (!current || !ctx) return false;
    voice = null;
    const now = ctx.currentTime;
    if (current.endAt <= now + 0.01) return false; // it has (all but) finished; onended reports it
    current.stopped = true;
    ramp(current.out.gain, 0, fadeMs / 1000, now);
    for (const node of [current.src, ...current.extras]) {
      try {
        node.stop(now + fadeMs / 1000 + 0.01);
      } catch {
        /* already stopped */
      }
    }
    duckTalk(now, now); // the other buses return after the bridge
    record({ id: current.id, op: 'stop', trigger: reason, buses: ['dialogue'], position: null }, {
      db: -Infinity, audible: !options.muted, startAt: now, extra: { line: current.line, source: current.source, fadeMs },
    });
    return true;
  }

  function decode(data) {
    return new Promise((resolve, reject) => {
      if (!ctx || typeof ctx.decodeAudioData !== 'function') {
        reject(new Error('no decoder'));
        return;
      }
      try {
        const pending = ctx.decodeAudioData(data, resolve, reject); // callback form for older Safari
        if (pending && typeof pending.then === 'function') pending.then(resolve, reject);
      } catch (err) {
        reject(err);
      }
    });
  }

  /** Fetch and decode a listed recording once; later calls return the same entry. */
  function loadRecording(path) {
    if (recordings.has(path)) return recordings.get(path);
    const entry = { status: 'loading', buffer: null, promise: null };
    recordings.set(path, entry);
    const url = new URL(path, baseUrl).href;
    entry.promise = Promise.resolve()
      .then(() => {
        if (typeof fetchFn !== 'function') throw new Error('no fetch');
        return fetchFn.call(globalThis, url);
      })
      .then((response) => {
        if (!response || !response.ok) throw new Error('missing');
        return response.arrayBuffer();
      })
      .then(decode)
      .then((buffer) => {
        if (!buffer || !(buffer.duration > 0)) throw new Error('empty');
        entry.status = 'ready';
        entry.buffer = buffer;
      })
      .catch(() => {
        entry.status = 'failed'; // silent by design: no error message (Requirement 36.15)
      });
    return entry;
  }

  /** Load every listed recording; only after the gesture, when the context exists. */
  function preloadVoices() {
    if (!VOICE_ENABLED || !ctx || disposed) return Promise.resolve(); // voice assets are never fetched
    const pending = [];
    for (const lineId of VOICE_LINES) {
      const listing = voiceListing(manifest, lineId);
      if (listing.status === 'listed') pending.push(loadRecording(listing.path).promise);
    }
    return Promise.all(pending).then(() => undefined);
  }

  /**
   * A Spoken_Line starts now: the listed recording, else its Placeholder_Bed. A listed
   * file that is missing, not decoded yet or broken is silent; dialogue.js then keeps the
   * Subtitle for the line's whole hold (Requirement 36.15, 57.4).
   */
  function speakIntent(intent) {
    const lineId = intent.line ?? SHEET[intent.id]?.line;
    const listing = voiceListing(manifest, lineId);
    const source = listing.status === 'unlisted' ? 'placeholder' : 'recording';
    const fields = { ...voiceFields(lineId, source), durationMs: speechMs(lineId), path: listing.path ?? null };
    const line = { ...intent, line: lineId };
    if (!VOICE_ENABLED) return record(line, { audible: false, reason: 'voice-disabled', extra: fields });
    const { audible, reason } = audibility();
    if (!audible) return record(line, { audible: false, reason, extra: fields });
    stopVoice('next-line'); // one voice at a time
    if (source === 'placeholder') return startVoice(line, bufferFor(bedKey(lineId)), source, fields);
    const loaded = listing.status === 'listed' ? loadRecording(listing.path) : null;
    if (loaded?.status === 'ready') return startVoice(line, loaded.buffer, source, fields);
    const why = !loaded ? 'recording-invalid-path' : loaded.status === 'loading' ? 'recording-not-ready' : 'recording-failed';
    return record(line, { audible: false, reason: why, extra: fields });
  }

  /** Per Spoken_Line: "placeholder", "listed" (before the gesture), "loading", "ready" or "failed". */
  function voiceStatus() {
    return Object.fromEntries(VOICE_LINES.map((lineId) => {
      const listing = voiceListing(manifest, lineId);
      if (listing.status === 'unlisted') return [lineId, 'placeholder'];
      if (listing.status === 'invalid') return [lineId, 'failed'];
      return [lineId, recordings.get(listing.path)?.status ?? 'listed'];
    }));
  }

  // ---- public API

  function unlock() {
    if (!supported || disposed) return false;
    if (options.muted) return false; // nothing to start; a later unmute calls unlock again
    if (!ctx) {
      ctx = new AudioContextClass();
      buildGraph();
    }
    if (suspendTimer !== null) {
      timers.clearTimeout(suspendTimer);
      suspendTimer = null;
    }
    if (!backgrounded && ctx.state === 'suspended' && typeof ctx.resume === 'function') {
      Promise.resolve(ctx.resume()).catch(() => {});
    }
    syncBeds();
    startAtmosphere();
    syncAtmosphere();
    if (plan.silence && !silence) { // unlocked or unmuted during the silence: hold the drop, no second creak
      const depth = dbToGain(SILENCE.db);
      ramp(graph.buses.ambience.duck.gain, depth, 0);
      silence = { deepAt: ctx.currentTime, minHold: 0, depth, bus: 'ambience' };
    }
    preloadVoices(); // lazy: recordings load only after the gesture
    return true;
  }

  function handle(message) {
    if (disposed || !message || typeof message !== 'object') return [];
    if (message.type === 'state' && ANCHOR_POSES[message.camera]) setListener(ANCHOR_POSES[message.camera]);
    // SKIP_RECORDING sends the unsaid lines as skipped text: the recording stops.
    if (message.type === 'line' && message.skipped === true) stopVoice('skipped-line');
    if (message.type === 'state' && VOICE_RESET_STATES.includes(message.state)) stopVoice(`state:${message.state}`);
    plan.reducedMotion = reducedMotionNow();
    const result = planCues(message, plan);
    plan = result.context;
    noteBlocked(result.blocked);
    const executed = result.cues.map(execute);
    if (ctx) {
      syncAtmosphere();
      if (thunderBlockReason(plan)) fadeTagged('A-THUNDER', 250); // a roll still on its way is dropped
    }
    if (plan.state !== 'ARRIVAL' || plan.lifted) clearReRing(); // the story moved on, or the player answered
    // Timed mode: WARNING makes the receiver click. In player-paced mode RECEIVER_LIFTED already did.
    if (message.type === 'state' && message.state === 'WARNING' && !plan.lifted) executed.push(receiverLiftCue());
    return executed;
  }
  /**
   * WARNING is silent reading: only the physical click of the receiver lifting (already
   * synthesised), which also fades out a ring the player skipped past. Not a voice.
   */
  function receiverLiftCue() {
    // Logged as part of the telephone's cue (S-RING, variant receiver-lift), so no new Cue_Sheet row.
    const intent = {
      id: 'S-RING', op: 'play', trigger: 'state:WARNING', variant: 'receiver-lift', buses: ['sfx'], position: POSITIONS.telephone,
    };
    const { audible, reason } = audibility();
    if (!audible) return record(intent, { audible: false, reason });
    const at = ctx.currentTime;
    fadeTagged('S-RING', 60);
    playOnce('receiverLift', { bus: 'sfx', db: LEVELS['voice:lift'], position: intent.position, at });
    return record(intent, { db: LEVELS['voice:lift'], audible: true, startAt: at });
  }

  function cue(id, opts = {}) {
    if (disposed) return null;
    const result = planCue(id, opts, plan);
    plan = result.context;
    noteBlocked(result.blocked);
    return result.cues.length > 0 ? execute(result.cues[0]) : null;
  }

  function duck(bus, db, ms = 300) {
    if (!ctx || !graph?.buses[bus]) return false;
    ramp(graph.buses[bus].duck.gain, dbToGain(Math.min(0, db)), Math.max(0, ms) / 1000);
    return true;
  }

  /**
   * The voice path: dialogue.js calls this once per Spoken_Line when its line message
   * arrives. Returns the log entry ({ audible, source, durationMs, … }), or null for a
   * skipped line, a Written_Line or a voice a rule refused (e.g. D-11 before the Clear_Bell).
   */
  function speak(lineId, { kind = null, holdMs = null, skipped = false } = {}) {
    if (disposed || skipped) return null; // a skipped line never plays audio
    const row = VOICE_BY_LINE[lineId];
    if (!row) return null; // a Written_Line is on-object text, never spoken
    return cue(row.id, { op: 'speak', line: lineId, kind, holdMs, trigger: `line:${lineId}` });
  }

  /** The player skipped: fade out the voice of `lineId` (any voice when omitted). */
  function stopLine(lineId = null) {
    if (disposed || !voice) return false;
    if (lineId !== null && lineId !== undefined && voice.line !== lineId) return false;
    return stopVoice('skip');
  }

  /** Subscribe to voices that finish by themselves: listener(lineId, { source }). */
  function subscribeLineEnd(listener) {
    if (typeof listener !== 'function') return () => {};
    lineEndListeners.add(listener);
    return () => lineEndListeners.delete(listener);
  }

  /** The parsed assets.json; listed recordings load now if the gesture already happened. */
  function setAssets(next) {
    manifest = next && typeof next === 'object' ? next : null;
    return preloadVoices();
  }

  function setMuted(muted) {
    options.muted = Boolean(muted);
    if (!ctx || disposed) return;
    if (options.muted) {
      clearReRing();
      stopVoice('muted', 60); // a suspended context would otherwise resume the voice out of step
      ramp(graph.mute.gain, 0, 0.06);
      if (suspendTimer !== null) timers.clearTimeout(suspendTimer);
      suspendTimer = timers.setTimeout(() => {
        suspendTimer = null;
        if (options.muted && ctx && typeof ctx.suspend === 'function') Promise.resolve(ctx.suspend()).catch(() => {});
      }, 150);
    } else {
      unlock();
      ramp(graph.mute.gain, 1, 0.15);
    }
  }

  /**
   * A hidden tab: stop any voice (the written line carries on without it), fade out and suspend the context.
   * Shown again: resume it, unless the player muted the sound meanwhile. Safe before the first gesture (no context yet).
   */
  function setBackgrounded(hidden) {
    backgrounded = Boolean(hidden);
    if (!ctx || disposed) return;
    if (suspendTimer !== null) { timers.clearTimeout(suspendTimer); suspendTimer = null; }
    if (backgrounded) {
      stopVoice('hidden', 60);
      ramp(graph.mute.gain, 0, 0.06);
      suspendTimer = timers.setTimeout(() => {
        suspendTimer = null;
        if (backgrounded && ctx && typeof ctx.suspend === 'function') Promise.resolve(ctx.suspend()).catch(() => {});
      }, 150);
    } else if (!options.muted) {
      if (ctx.state === 'suspended' && typeof ctx.resume === 'function') Promise.resolve(ctx.resume()).catch(() => {});
      ramp(graph.mute.gain, 1, 0.15);
    }
  }

  function setVolume(volume) {
    options.volume = clamp01(volume);
    if (ctx && !disposed) ramp(graph.volume.gain, options.volume, 0.05);
  }

  function setReducedIntensity(on) {
    options.reducedIntensity = Boolean(on);
    if (ctx && !disposed) ramp(graph.buses.tension.level.gain, busLevel('tension'), 0.3);
    if (loops.wind && !disposed) ramp(loops.wind.level.gain, dbToGain(windDb()), 0.3);
  }

  /** The listener pose: { position: [x,y,z], target: [x,y,z] } in room metres. */
  function setListener(pose) {
    if (!pose?.position || !pose?.target) return;
    listenerPose = { position: [...pose.position], target: [...pose.target] };
    if (ctx && !disposed) applyListener();
  }

  /** The master output peak right now, after the limiter (Requirement 37.5), or null. */
  function meter() {
    if (!graph || typeof graph.analyser.getFloatTimeDomainData !== 'function') return null;
    const data = new Float32Array(graph.analyser.fftSize);
    graph.analyser.getFloatTimeDomainData(data);
    let peak = 0;
    for (const v of data) peak = Math.max(peak, Math.abs(v));
    return { peak, peakDb: peak > 0 ? 20 * Math.log10(peak) : -Infinity };
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    if (warmTimer !== null) timers.clearTimeout(warmTimer);
    if (suspendTimer !== null) timers.clearTimeout(suspendTimer);
    if (thunderTimer !== null) timers.clearTimeout(thunderTimer);
    if (windTimer !== null) timers.clearTimeout(windTimer);
    clearReRing();
    events?.removeEventListener?.('bhoot:inspect', onInspect);
    events?.removeEventListener?.('click', onUiClick, true);
    thunderTimer = null;
    windTimer = null;
    if (ctx) {
      stopVoice('disposed', 0);
      for (const id of [...beds.keys()]) stopBed(id, 0);
      for (const group of live) {
        try {
          group.source.stop();
        } catch {
          /* already stopped */
        }
        disconnect(group.source, group.gain, group.panner);
      }
      live.clear();
      if (typeof ctx.close === 'function') Promise.resolve(ctx.close()).catch(() => {});
    }
    buffers.clear();
    rendered.clear();
    lineEndListeners.clear();
  }

  // Bhoot_Vision tells the page which step the player inspected; its t14-label presentation
  // says the same, and the planner cues each step once.
  function onInspect(event) {
    const detail = event?.detail ?? {};
    handle({ type: 'inspect', index: detail.index, label: detail.label, worldPosition: detail.worldPosition ?? detail.position });
  }
  // "Got it" (a key clue acknowledged) has no story message: a soft paper tick answers the press.
  function onUiClick(event) {
    const button = event?.target?.closest?.('button');
    if (button && String(button.textContent).trim() === 'Got it') cue('S-SLIP', { variant: 'paper', position: [...POSITIONS.slip], trigger: 'ui:got-it' });
  }
  if (supported) {
    events?.addEventListener?.('bhoot:inspect', onInspect);
    events?.addEventListener?.('click', onUiClick, true);
  }

  if (supported && settings.prerender !== false) {
    warmTimer = timers.setTimeout(warmUp, 50);
    warmTimer?.unref?.();
  }

  return {
    get supported() { return supported; },
    get unlocked() { return ctx !== null && !disposed; },
    get muted() { return options.muted; },
    get plan() { return copyContext(plan); },
    get log() { return log.map((entry) => ({ ...entry })); },
    get blocked() { return blocked.map((entry) => ({ ...entry })); },
    get voices() { return voiceStatus(); },
    get speaking() { return voice ? voice.line : null; },
    unlock,
    handle,
    cue,
    duck,
    speak,
    stopLine,
    onLineEnd: subscribeLineEnd,
    setAssets,
    setMuted,
    setBackgrounded,
    setVolume,
    setReducedIntensity,
    setListener,
    meter,
    dispose,
  };
}
