// BhootTrace 1.0 — "The Guest Who Never Left": story data.
//
// Plain data for the Story_Director, the renderer, the Audio_Director, the
// Accessible_Layer and the tests. No DOM, WebGL or Web Audio: this file only
// exports constants and a few tiny pure helpers, so Node can import it.
//
// Sources (spec .kiro/specs/guest-who-never-left/):
//   requirements.md Table 1 (Script_Lines), Table 2 (Objectives), Table 5
//   (media), Table 7 (questions), Table 8 (delivery), Table 9 (discovery chain),
//   Requirement 9.1 (Story_States);
//   design.md §5.2 (state table), §7.1 (Cue_Sheet), §4.2 and §4.3 (timing).
// Text copied from those tables must stay character for character the same
// (Requirement 22.4, 61.3). Change the spec first, then this file.

// Freeze nested objects so no module can change shared story data by accident.
function deepFreeze(value) {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.keys(value)) deepFreeze(value[key]);
  }
  return value;
}

// --- Story_States (Requirement 9.1, in the order listed there) -------------

export const STORY_STATES = deepFreeze([
  "LOADING",
  "READY",
  "ARRIVAL",
  "WARNING",
  "CHECK_IN_READY",
  "CHECK_IN_PENDING",
  "ACKNOWLEDGEMENT_LOST",
  "RETRY_DECISION",
  "CARBON_EVIDENCE",
  "RECONSTRUCTION_READY",
  "UNSAFE_RETRY_PENDING",
  "DUPLICATE_CONFIRMED",
  "APPARITION_MANIFESTED",
  "BHOOT_VISION_READY",
  "REALITY_REVEAL",
  "ROOT_CAUSE_DISCOVERED",
  "REPAIR_DECISION",
  "SAFE_REPLAY_PENDING",
  "REPAIR_VERIFICATION_PENDING",
  "REPAIR_VERIFIED",
  "EXORCISM",
  "CASE_COMPLETE",
  "ERROR_RECOVERY",
]);

// --- Script_Lines (requirements.md Table 1, verbatim) ----------------------
// T-xx is on-screen text, D-xx is Investigator dialogue. " / " inside a text
// marks a line break on screen; `parts` holds the pieces in order.

const SCRIPT_LINE_ROWS = [
  ["T-01", "Title", "BHOOTTRACE"],
  ["T-02", "Title", "THE GUEST WHO NEVER LEFT"],
  ["T-03", "Tagline", "One guest. Two signatures. Something else checked in."],
  ["T-04", "Action", "ENTER THE GUESTHOUSE"],
  ["D-01", "Investigator", "If the bell stays silent, look beneath your signature. Whatever you do, remember the original slip."],
  ["D-02", "Investigator", "That's how the other guest found me."],
  ["T-05", "Note", "LAST INVESTIGATION — INCOMPLETE / One guest arrived. Two remained."],
  ["T-06", "Desk card", "Sign your slip. The bell confirms your arrival."],
  ["T-07", "Text", "No confirmation received."],
  ["T-08", "Text", "Did your check-in fail?"],
  ["T-09", "Choice", "TRY AGAIN WITH A NEW SLIP"],
  ["T-10", "Choice", "EXAMINE THE CARBON COPY"],
  ["T-11", "Text", "ONE ARRIVAL. TWO GUESTS."],
  ["D-03", "Investigator", "The register isn't lying. Something made it remember you twice."],
  ["D-04", "Investigator", "Good. Silence didn't mean the signature was lost."],
  ["T-12", "Choice", "RECONSTRUCT THE PREVIOUS MISTAKE"],
  ["D-05", "Investigator", "Don't look at the ghost. Look at what created it."],
  ["T-13", "Action", "ACTIVATE BHOOT VISION"],
  ["T-14", "Labels", "FIRST SLIP / DATABASE RECORD SAVED / CONFIRMATION LOST / NEW SLIP CREATED / SECOND RECORD SAVED / DUPLICATE MANIFESTATION"],
  ["D-06", "Investigator", "The first signature was never lost. Only its confirmation was."],
  ["D-07", "Investigator", "The second slip didn't recover the first guest. It created another."],
  ["D-08", "Investigator", "If the first confirmation disappears again, which slip should you use?"],
  ["T-15", "Choice", "CREATE ANOTHER SLIP"],
  ["T-16", "Choice", "REUSE THE ORIGINAL SLIP"],
  ["D-09", "Investigator", "A new slip tells the guesthouse this is a different operation."],
  ["D-10", "Investigator", "Keep the identity of the original operation."],
  ["T-17", "Term", "IDEMPOTENCY / Repeating the same intended operation should not produce unwanted additional effects."],
  ["T-18", "Text", "RECONSTRUCTING THE INCIDENT WITH YOUR REPAIR"],
  ["D-11", "Investigator", "You didn't defeat a ghost."],
  ["D-12", "Investigator", "You stopped the system from remembering you twice."],
  ["T-19", "Title", "CASE SOLVED"],
  ["T-20", "Tagline", "Every ghost has a cause. Every bug leaves a trace."],
  ["T-21", "Learn text", "Imagine booking a room online. The server saves your booking, but the confirmation disappears. If you create another booking instead of safely retrying the original operation, you may accidentally create a duplicate."],
  // Additions for the cause challenge (not Table 1): written notes on the lens tag, no voice.
  ["C-01", "Investigator", "Two signatures. One guest. What made the register remember you twice?"],
  ["C-02", "Investigator", "The bell only reports. It cannot add a guest. Look at what was written in the register."],
  ["C-03", "Investigator", "That slip was saved safely. Compare its number with the other entry."],
  ["C-04", "Investigator", "Yes. A new slip number told the register this was someone else. Let the lens show you how."],
  // Player-paced mode only (settings.playerPaced): the written line after the player looks at the figure.
  ["A-01", "Investigator", "It carries your name. The register has a record of it."],
  // Player-paced mode only: the register acknowledges the player's repair choice. "{slip}" is replaced by the real
  // Slip_Id of the original slip (message.slip) in dialogue.js; never a runtime value anywhere else.
  ["R-01", "Investigator", "You chose to reuse slip {slip}. Let's see if the register agrees."],
];

// Keyed by id, in Table 1 order: SCRIPT_LINES["D-01"].text
export const SCRIPT_LINES = deepFreeze(
  Object.fromEntries(
    SCRIPT_LINE_ROWS.map(([id, kind, text]) => [id, { id, kind, text, parts: text.split(" / ") }]),
  ),
);

// The six Bhoot_Vision labels in Event_Id order (Requirement 18.4).
export const T14_LABELS = SCRIPT_LINES["T-14"].parts;

// --- Objectives (Table 2, plus the design §5.2 Objectives for 4B and errors) --
// The design gives no ids for its three Objectives; the O-CARBON, O-RECONSTRUCT
// and O-RECOVERY ids are chosen here.

export const OBJECTIVES = deepFreeze({
  "O-01": { id: "O-01", states: ["WARNING"], note: "after the recording", text: "Find out what happened at the reception.", source: "Table 2" },
  "O-02": { id: "O-02", states: ["CHECK_IN_READY"], text: "Sign the register to claim your room.", source: "Table 2" },
  "O-03": { id: "O-03", states: ["RETRY_DECISION"], text: "Check whether your first signature was recorded.", source: "Table 2" },
  "O-04": { id: "O-04", states: ["APPARITION_MANIFESTED"], text: "Discover what created the second guest.", source: "Table 2" },
  // Player-paced mode only: shown once the figure has appeared and the player may look at it.
  "O-APPARITION": { id: "O-APPARITION", states: ["APPARITION_MANIFESTED"], text: "Look at the figure in the mirror.", source: "player-paced mode" },
  "O-CAUSE": { id: "O-CAUSE", states: ["BHOOT_VISION_READY"], text: "Point to what created the second guest.", source: "cause challenge" },
  "O-05": { id: "O-05", states: ["BHOOT_VISION_READY", "REALITY_REVEAL"], text: "Use Bhoot Vision to see what the room is hiding.", source: "Table 2" },
  "O-06": { id: "O-06", states: ["REPAIR_DECISION"], text: "Choose which slip should be used again.", source: "Table 2" },
  "O-07": { id: "O-07", states: ["SAFE_REPLAY_PENDING", "REPAIR_VERIFICATION_PENDING"], text: "Watch the same incident unfold with your repair.", source: "Table 2" },
  "O-08": { id: "O-08", states: ["CASE_COMPLETE"], text: "Review what you discovered.", source: "Table 2" },
  "O-CARBON": { id: "O-CARBON", states: ["CARBON_EVIDENCE"], text: "Read the carbon copy of your signature.", source: "design §5.2" },
  "O-RECONSTRUCT": { id: "O-RECONSTRUCT", states: ["RECONSTRUCTION_READY"], text: "Reconstruct the previous mistake safely.", source: "design §5.2" },
  // Requirement 43.3: the shown message also names what failed (see RECOVERY_ACTIONS).
  "O-RECOVERY": { id: "O-RECOVERY", states: ["ERROR_RECOVERY"], text: "This is a real error, not part of the story. Use the recovery action to continue.", source: "design §5.2, Requirement 43.3" },
});

// --- Investigator Hints (Requirement 24.3; added by task 9.2) -----------------
// The spec fixes when a Hint appears, not its wording, so these are proposed
// here. The Guide shows one after 20 s without player input while the
// Objective's interaction waits. They are not Table 1 Script_Lines. Each is
// written in the investigator's voice, before the player arrived and to
// whoever signs next: no guest name, Slip_Id, Receipt or reference to the
// player's earlier choices (Requirement 54.3). A Hint helps the player reason
// and never names the right choice. The O-02 Hint, the only one shown before
// ACKNOWLEDGEMENT_LOST, gives no part of the answers to Q2, Q3 or Q4
// (Requirement 22.7). ERROR_RECOVERY has no Hint: a real error is stated in
// plain text, outside the story (Requirement 43.3). Objectives with no player
// action to wait for (O-01, O-04, O-07, O-CARBON) need none.

export const HINTS = deepFreeze({
  "O-02": { objective: "O-02", text: "The guesthouse takes in no one who has not signed. Begin with the slip on the desk." },
  "O-03": { objective: "O-03", text: "If the bell stays silent, it has told you nothing yet. Decide: a fresh slip, or a look at what is already written." },
  "O-RECONSTRUCT": { objective: "O-RECONSTRUCT", text: "The carbon sheet can replay my mistake on separate records. Set it going, and watch what happens." },
  "O-APPARITION": { objective: "O-APPARITION", text: "Something stands where the mirror should show only the room. Take your time, then look at it." },
  "O-CAUSE": { objective: "O-CAUSE", text: "Compare the two slip numbers in the guestbook." },
  "O-05": { objective: "O-05", text: "My brass lens sees what the room keeps from the eye. Raise it and look." },
  "O-06": { objective: "O-06", text: "Read my second slip before you choose. Ask what the register made of it." },
  "O-08": { objective: "O-08", text: "Everything the night left behind is written down. Read it, or walk the night again." },
});

// ERROR_RECOVERY offers exactly one of these actions (Requirement 43.3, 63.6).
// Only "Start a new night" is fixed wording in the spec; the other labels are
// proposed here and can be renamed without changing behaviour.
export const RECOVERY_ACTIONS = deepFreeze({
  RETRY_READ: { id: "RETRY_READ", label: "Repeat the read", use: "a read failed: repeat it on the same Page_Id" },
  RESTART_SESSION: { id: "RESTART_SESSION", label: "Restart on a new page", use: "a write failed or is uncertain: restart the Scenario_Session on a new Page_Id" },
  RERUN_REPLAY: { id: "RERUN_REPLAY", label: "Rerun the repaired replay", use: "the replay or its verification failed: rerun the Replay_Session on a new Page_Id (Requirement 19.9)" },
  NEW_NIGHT: {
    id: "NEW_NIGHT",
    label: "Start a new night",
    use: "the Desk_Server replied unknown-scenario (Requirement 63.6)",
    message: "The guesthouse server restarted and lost this night's records. This is a real server event, not part of the story.",
  },
});

// --- Story_State definitions (design §5.2; fields of Requirement 9.2) ------
//
// Each state has:
//   entry            entry condition
//   objective        OBJECTIVES id the Guide shows, or null
//   objectivePending true when design §5.2 marks it "(pending)": the Objective
//                    is known but is shown later (Table 2 says when)
//   interactions     player actions; the canvas object and its Accessible_Layer
//                    button dispatch the same `event` (Requirement 25.2, 40.1)
//   camera           Camera_Anchor (design §3.1); "HOLD" keeps the current one
//   cameraFocus      a second anchor for a focus move, or null
//   lighting         Lighting_State "A", "B" or "C"; "HOLD" keeps the current one
//   lightingTo       the state blended toward, or null (design writes "B→C")
//   tension          Tension_Level 0–3
//   audio            CUE_SHEET ids triggered in this state
//   scriptLines      SCRIPT_LINES ids that appear in this state
//   backend          backend prerequisite (design §5.2 wording)
//   exit             exit condition (design §5.2 wording)
//   errorRecovery    [{ when, action }] with action a RECOVERY_ACTIONS id.
//                    In every state an unknown-scenario reply leads to
//                    ERROR_RECOVERY with NEW_NIGHT (Requirement 63.6).
//   accessible       { focus, announce, captions, note }: focus is the first
//                    enabled control (Requirement 40.2), announce lists the
//                    Script_Lines sent to the live region, captions the sound
//                    Captions (Requirement 40.3)

function choice(event, lineId, target) {
  return { event, label: SCRIPT_LINES[lineId].text, target, line: lineId };
}

function action(event, label, target) {
  return { event, label, target, line: null };
}

function defineState(name, fields) {
  const interactions = fields.interactions || [];
  const accessible = fields.accessible || {};
  return {
    name,
    entry: fields.entry,
    objective: fields.objective || null,
    objectivePending: fields.objectivePending || false,
    interactions,
    camera: fields.camera,
    cameraFocus: fields.cameraFocus || null,
    lighting: fields.lighting,
    lightingTo: fields.lightingTo || null,
    tension: fields.tension,
    audio: fields.audio || [],
    scriptLines: fields.scriptLines || [],
    backend: fields.backend,
    exit: fields.exit,
    errorRecovery: fields.errorRecovery || [],
    accessible: {
      focus: interactions.length > 0 ? interactions[0].event : null,
      announce: accessible.announce || [],
      captions: accessible.captions || [],
      note: accessible.note || null,
    },
  };
}

const STATE_LIST = [
  defineState("LOADING", {
    entry: "page load",
    camera: "OPENING", lighting: "A", tension: 0,
    backend: "none", exit: "assets ready",
    accessible: { note: "the Identity_Frame title is plain HTML text" },
  }),
  defineState("READY", {
    entry: "essential room assets loaded (Requirement 11.1)",
    interactions: [choice("ENTER", "T-04", "title screen")],
    camera: "OPENING", lighting: "A", tension: 1,
    scriptLines: ["T-01", "T-02", "T-03", "T-04"],
    backend: "none", exit: "T-04",
    accessible: { announce: ["T-01", "T-02", "T-03"] },
  }),
  defineState("ARRIVAL", {
    entry: "the player activated T-04 (Requirement 11.4)",
    objective: "O-01", objectivePending: true,
    camera: "DESK", lighting: "A", tension: 1,
    audio: ["A-RAIN", "S-RING"], // the ring plays with the camera move (task 10.5)
    backend: "none", exit: "camera arrives",
    accessible: { captions: ["telephone ring"] },
  }),
  defineState("WARNING", {
    entry: "the camera reached the first-person desk view (Requirement 12.1)",
    objective: "O-01", // shown when D-02 ends or is skipped (Table 2, Requirement 12.4)
    interactions: [action("SKIP_RECORDING", "Skip the warning", "telephone")],
    camera: "TELEPHONE", lighting: "A", tension: 1,
    audio: ["V-D01", "V-D02"],
    scriptLines: ["D-01", "D-02", "T-05"],
    backend: "none (previous-incident artifact)", exit: "D-02 ends/skip",
    accessible: { announce: ["D-01", "D-02", "T-05"] },
  }),
  defineState("CHECK_IN_READY", {
    entry: "the note T-05 is shown (Requirement 12.5), or the player recovered from ERROR_RECOVERY",
    objective: "O-02",
    interactions: [action("SELECT_SLIP", "Select the registration slip", "registration slip")],
    camera: "DESK", cameraFocus: "SLIP", lighting: "A", tension: 1,
    scriptLines: ["T-06"],
    backend: "Scenario_Issuer page issued", exit: "select slip",
    errorRecovery: [
      { when: "the Scenario_Issuer request fails, times out or returns an unexpected reply", action: "RESTART_SESSION" },
    ],
    accessible: {
      announce: ["T-06"],
      note: "optional guest-name field prefilled with \"Kiro\"; the slip stays disabled until a Health_Check returns 200, retried every 3–5 s without ERROR_RECOVERY (Requirement 62.8, 62.11)",
    },
  }),
  defineState("CHECK_IN_PENDING", {
    entry: "the player selected the slip; first Check_In sent with Fault after-writing; CHECK_IN_REQUESTED (Requirement 13.3)",
    objective: "O-02",
    camera: "SLIP", // design §5.2 says SLIP; the §3.1 anchor table lists this state under DESK
    lighting: "A", tension: 2,
    audio: ["S-SLIP", "S-PEN"],
    backend: "check-in sent", exit: "trace evidence",
    errorRecovery: [
      { when: "the trace shows no reply-withheld, the trace read fails, 20 s pass without a result, or the reply is unexpected", action: "RESTART_SESSION" },
    ],
    accessible: { note: "interactions disabled while the request is pending; a waiting cue after 1 s (Requirement 13.5, 25.4)" },
  }),
  defineState("ACKNOWLEDGEMENT_LOST", {
    entry: "ACKNOWLEDGEMENT_LOST: reply-withheld for this Check_In in a Trace_Reader read (Requirement 14.1)",
    objective: "O-03", objectivePending: true,
    camera: "BELL", lighting: "A", tension: 3,
    audio: ["S-SILENCE"],
    scriptLines: ["T-07", "T-08"],
    backend: "`reply-withheld` in trace", exit: "T-08 shown",
    accessible: { announce: ["T-07", "T-08"], captions: ["Bell_Line failing", "silent bell"] },
  }),
  defineState("RETRY_DECISION", {
    entry: "T-08 shown (Requirement 14.3)",
    objective: "O-03",
    interactions: [
      choice("CHOOSE_NEW_SLIP", "T-09", "new slip"),
      choice("CHOOSE_CARBON", "T-10", "carbon paper"),
    ],
    camera: "BELL", lighting: "A", tension: 2,
    scriptLines: ["T-09", "T-10"],
    backend: "—", exit: "T-09 / T-10",
    errorRecovery: [
      { when: "after T-10, the Carbon_Reader read fails", action: "RETRY_READ" },
      { when: "after T-10, the carbon holds no Entry with the first Slip_Id and guest name (Requirement 16.3)", action: "RESTART_SESSION" },
    ],
    accessible: { announce: ["T-09", "T-10"] },
  }),
  defineState("CARBON_EVIDENCE", {
    entry: "CARBON_EVIDENCE_REVEALED: the carbon read holds the Incident_Session's first Entry (Requirement 16.2)",
    objective: "O-CARBON",
    camera: "CARBON", lighting: "A", tension: 1,
    audio: ["S-CARBON"],
    scriptLines: ["D-04"],
    backend: "carbon read holds first Entry", exit: "D-04 ends",
    accessible: { announce: ["D-04"], note: "the returned Entries with Slip_Id, Receipt and Saved_Time as text" },
  }),
  defineState("RECONSTRUCTION_READY", {
    entry: "the D-04 hold ended or was skipped (Requirement 16.4)",
    objective: "O-RECONSTRUCT",
    interactions: [choice("CHOOSE_RECONSTRUCT", "T-12", "carbon sheet")],
    camera: "CARBON", lighting: "A", tension: 1,
    scriptLines: ["T-12"],
    backend: "—", exit: "T-12",
    accessible: { announce: ["T-12"], note: "one-line label: the reconstruction is a controlled replay on separate records" },
  }),
  defineState("UNSAFE_RETRY_PENDING", {
    entry: "4A: the player chose T-09. 4B: the player chose T-12; the Reconstruction_Session's after-writing Check_In and lost acknowledgement come first on a new Page_Id (Requirement 15.1, 16.5)",
    objective: "O-04", objectivePending: true,
    camera: "SLIP", lighting: "A", tension: 2,
    audio: ["S-PEN"],
    backend: "slip issued, retry sent", exit: "two Entries",
    errorRecovery: [
      { when: "HTTP 409 (show the server's message), 20 s without a result, an unexpected reply, or no reply-withheld for the reconstruction's first Check_In", action: "RESTART_SESSION" },
    ],
    accessible: { note: "interactions disabled while the request is pending" },
  }),
  defineState("DUPLICATE_CONFIRMED", {
    entry: "DUPLICATE_RECORD_CONFIRMED: the retry got 200 with a different Receipt and the carbon shows two Entries, different Slip_Ids, same guest (Requirement 15.3)",
    objective: "O-04", objectivePending: true,
    camera: "GUESTBOOK", lighting: "B", tension: 3,
    audio: ["S-MUFFLED", "S-FOOT"],
    scriptLines: ["D-03"],
    backend: "two Entries, diff Slip_Ids, same guest", exit: "presentation done",
    accessible: {
      announce: ["D-03"],
      captions: ["Muffled_Bell", "footsteps"],
      note: "both Entries with Slip_Id and Receipt as text; branch 4B adds the reconstruction label",
    },
  }),
  defineState("APPARITION_MANIFESTED", {
    entry: "the DUPLICATE_CONFIRMED presentation finished; APPARITION_MANIFESTED (Requirement 15.4)",
    objective: "O-04",
    camera: "MIRROR", lighting: "B", tension: 3,
    scriptLines: ["T-11"],
    backend: "prior event emitted", exit: "T-11 shown",
    accessible: { announce: ["T-11"], note: "the Apparition is described as linked to the second Entry" },
  }),
  defineState("BHOOT_VISION_READY", {
    entry: "T-11 shown (Requirement 17.2)",
    objective: "O-05", objectivePending: true, // O-CAUSE first (story-director.js), O-05 once the cause is found
    // The cause challenge: point at the object that created the second guest, then raise the lens.
    interactions: [
      action("CHOOSE_CAUSE_BELL", "The bell", "bell"),
      action("CHOOSE_CAUSE_FIRST_SLIP", "The first slip", "first slip"),
      action("CHOOSE_CAUSE_SECOND_SLIP", "The second slip", "second slip"),
      choice("ACTIVATE_LENS", "T-13", "Bhoot_Vision lens"),
    ],
    // DESK frames the bell, both slips, the guestbook and the lens (BELL leaves the lens out of view).
    camera: "DESK", lighting: "B", tension: 2,
    scriptLines: ["D-05", "C-01", "T-13"],
    backend: "—", exit: "lens activate",
    errorRecovery: [
      { when: "the Trace_Reader or Carbon_Reader read of the duplicate Page_Id fails", action: "RETRY_READ" },
    ],
    accessible: { announce: ["D-05", "C-01", "T-13"] },
  }),
  defineState("REALITY_REVEAL", {
    entry: "BHOOT_VISION_ACTIVATED: lens activated and both reads succeeded (Requirement 18.1)",
    objective: "O-05",
    camera: "BHOOT_VISION", lighting: "B", tension: 2,
    audio: ["S-LENS", "S-PATH", "V-D06", "V-D07"],
    scriptLines: ["T-14", "D-06", "D-07"],
    backend: "trace + carbon reads ok", exit: "6 labels + D-07",
    errorRecovery: [
      { when: "a T-14 label source is missing from the reads; only labels with a source are shown (Requirement 18.5)", action: "RETRY_READ" },
    ],
    accessible: {
      announce: ["T-14", "D-06", "D-07"],
      note: "each object's physical name, technical equivalent and actual state as text (Table 4)",
    },
  }),
  // OWNER-APPROVED CHANGE (29 Nov 2026): design §5.2 gives ROOT_CAUSE_DISCOVERED
  // Tension_Level 2. With that value branch 4A has only one rise-and-fall
  // cycle, and Requirement 58.2 needs two. The owner approved Tension_Level 1
  // here: tension dips briefly at the root-cause discovery while curiosity and
  // anticipation stay; the repair, safe replay and verification wait then rise
  // again (2, 2, 3) as a second climax before falling at REPAIR_VERIFIED (1)
  // and EXORCISM (0). design.md itself is unchanged.
  defineState("ROOT_CAUSE_DISCOVERED", {
    entry: "all six T-14 labels shown and D-06, D-07 delivered (Requirement 18.6)",
    objective: "O-05",
    camera: "BHOOT_VISION", lighting: "B", tension: 1,
    backend: "—", exit: "enter repair",
  }),
  defineState("REPAIR_DECISION", {
    entry: "entered from ROOT_CAUSE_DISCOVERED (Requirement 19.1)",
    objective: "O-06",
    interactions: [
      choice("CHOOSE_CREATE_SLIP", "T-15", "new choice slip"),
      choice("CHOOSE_REUSE_SLIP", "T-16", "original slip"),
    ],
    camera: "REPAIR", lighting: "B", tension: 2,
    // D-09 appears only after T-15 (wrong-repair path); D-10 and T-17 after T-16 (Requirement 19.2, 19.3).
    scriptLines: ["D-08", "T-15", "T-16", "D-09", "D-10", "T-17"],
    backend: "—", exit: "T-16",
    accessible: { announce: ["D-08", "D-09", "D-10", "T-17"], note: "T-15 shows a visual warning and D-09, sends no request and keeps both choices" },
  }),
  defineState("SAFE_REPLAY_PENDING", {
    entry: "T-17 shown; a Replay_Session started on a new Page_Id (Requirement 19.4)",
    objective: "O-07",
    camera: "REPAIR", lighting: "B", tension: 2,
    scriptLines: ["T-18"],
    backend: "replay page issued; after-writing + ack-lost + safe-retry", exit: "idempotent retry",
    errorRecovery: [
      { when: "the replay page or slip is not issued, no reply-withheld, 20 s without a result, or an unexpected reply", action: "RERUN_REPLAY" },
    ],
    accessible: { announce: ["T-18"], note: "the earlier duplicate Entries are described as still stored" },
  }),
  defineState("REPAIR_VERIFICATION_PENDING", {
    entry: "IDEMPOTENT_RETRY_CONFIRMED: the Safe_Retry got 200 with the Original_Receipt (Requirement 19.7)",
    objective: "O-07",
    camera: "REPAIR", lighting: "B", tension: 3,
    audio: ["S-HELD"],
    backend: "Safe_Retry 200 carrying Original_Receipt", exit: "verifier result",
    errorRecovery: [
      { when: "the Replay_Verifier returns failed or its request fails: REPAIR_VERIFICATION_FAILED (Requirement 19.9)", action: "RERUN_REPLAY" },
      { when: "a passed result arrives without the Safe_Retry's 200 or with another Receipt (Requirement 20.9)", action: "RERUN_REPLAY" },
    ],
    accessible: { captions: ["Held_Bell"] },
  }),
  defineState("REPAIR_VERIFIED", {
    entry: "REPAIR_VERIFICATION_PASSED under the dual gate (Requirement 19.8, 20.7)",
    objective: "O-07",
    camera: "RESTORED", lighting: "B", lightingTo: "C", tension: 1,
    backend: "dual gate: passed verify AND verify.receipt == Safe_Retry 200 Original_Receipt",
    exit: "enter exorcism",
    accessible: { note: "measured request attempts, logical operations and persisted registrations with the Receipt as text" },
  }),
  defineState("EXORCISM", {
    entry: "REPAIR_VERIFIED completed (Requirement 20.1)",
    camera: "RESTORED", lighting: "C", tension: 0,
    audio: ["S-CLEAR", "V-D11", "V-D12", "A-MORN"],
    scriptLines: ["D-11", "D-12", "T-01", "T-19", "T-20"],
    backend: "—", exit: "T-20 shown",
    accessible: { announce: ["D-11", "D-12", "T-19", "T-20"], captions: ["Clear_Bell"] },
  }),
  defineState("CASE_COMPLETE", {
    entry: "T-20 shown; CASE_COMPLETED (Requirement 21.2)",
    objective: "O-08",
    interactions: [
      action("REPLAY", "Replay the investigation", "Case_Report"),
      action("OPEN_LEARN", "Learn the real-world application", "Case_Report"),
    ],
    camera: "RESTORED", lighting: "C", tension: 0,
    scriptLines: ["T-21"], // shown when the player opens "Learn the real-world application"
    backend: "—", exit: "(end / replay)",
    accessible: { note: "the Case_Report is plain text" },
  }),
  defineState("ERROR_RECOVERY", {
    entry: "a request timed out after 20 s, an unexpected status, body or shape, missing evidence, HTTP 409, a failed verification, or unknown-scenario (Requirement 43.1–43.3, 63.6)",
    objective: "O-RECOVERY",
    // The label comes from the one RECOVERY_ACTIONS entry the director picks.
    interactions: [{ event: "RECOVER", label: null, target: "recovery message", line: null }],
    camera: "HOLD", lighting: "HOLD", tension: 1,
    backend: "—", exit: "recover action",
    accessible: { note: "the message names what failed and says it is a real error, not part of the story; no Table 3 effect, Signature_Moment or bell (Requirement 43.8)" },
  }),
];

// Keyed by name: STATE_DEFINITIONS.WARNING.camera === "TELEPHONE"
export const STATE_DEFINITIONS = deepFreeze(
  Object.fromEntries(STATE_LIST.map((state) => [state.name, state])),
);

// --- Player-paced mode (settings.playerPaced) ---------------------------------
// Interactions that exist ONLY when the director runs player-paced: the player decides when
// the next important discovery happens. In the default timed mode none of them is offered or
// accepted. They belong to existing states (no new Story_State, Requirement 9.1).
export const PACED_INTERACTIONS = deepFreeze({
  ARRIVAL: [action("PICK_UP_RECEIVER", "Pick up the telephone", "telephone")],
  APPARITION_MANIFESTED: [action("INSPECT_APPARITION", "Look at the figure", "apparition")],
  ROOT_CAUSE_DISCOVERED: [action("PROCEED_TO_REPAIR", "Choose the repair", "annotated slip")],
});
export const PACED_EVENTS = deepFreeze(
  Object.values(PACED_INTERACTIONS).flatMap((items) => items.map((item) => item.event)),
);
// Key clues: in player-paced mode these lines stay on screen until the player presses "Got it".
// D-01 is shown together with D-02 as one note (one "Got it"); D-12 is the final message.
export const NEEDS_ACK_LINES = deepFreeze(["D-02", "D-12"]);
// Player-paced: these lines stay visible (no "Got it") until the player's next action ends their state.
// D-04 (carbon margin note) carries on into RECONSTRUCTION_READY; D-08 (annotated slip) ends at the repair choice.
export const PACED_PERSIST_LINES = deepFreeze({ "D-04": ["CARBON_EVIDENCE", "RECONSTRUCTION_READY"], "D-08": ["REPAIR_DECISION"] });

// --- Main paths (design §5.1, §4.2, §4.3) -----------------------------------
// The wrong-repair path is branch 4A with T-15 before T-16; T-15 keeps
// REPAIR_DECISION (Requirement 19.2), so its state list equals 4A's.

const PATH_4A = [
  "LOADING", "READY", "ARRIVAL", "WARNING", "CHECK_IN_READY", "CHECK_IN_PENDING",
  "ACKNOWLEDGEMENT_LOST", "RETRY_DECISION",
  "UNSAFE_RETRY_PENDING", "DUPLICATE_CONFIRMED", "APPARITION_MANIFESTED",
  "BHOOT_VISION_READY", "REALITY_REVEAL", "ROOT_CAUSE_DISCOVERED", "REPAIR_DECISION",
  "SAFE_REPLAY_PENDING", "REPAIR_VERIFICATION_PENDING", "REPAIR_VERIFIED", "EXORCISM", "CASE_COMPLETE",
];

const PATH_4B = [
  "LOADING", "READY", "ARRIVAL", "WARNING", "CHECK_IN_READY", "CHECK_IN_PENDING",
  "ACKNOWLEDGEMENT_LOST", "RETRY_DECISION",
  "CARBON_EVIDENCE", "RECONSTRUCTION_READY",
  "UNSAFE_RETRY_PENDING", "DUPLICATE_CONFIRMED", "APPARITION_MANIFESTED",
  "BHOOT_VISION_READY", "REALITY_REVEAL", "ROOT_CAUSE_DISCOVERED", "REPAIR_DECISION",
  "SAFE_REPLAY_PENDING", "REPAIR_VERIFICATION_PENDING", "REPAIR_VERIFIED", "EXORCISM", "CASE_COMPLETE",
];

export const PATHS = deepFreeze({
  "4A": PATH_4A,
  "4B": PATH_4B,
  WRONG_REPAIR: PATH_4A.slice(),
});

// --- Tension helpers (Requirement 58.2) -------------------------------------

// Tension_Levels along a list of Story_State names.
export function tensionPath(stateNames) {
  return stateNames.map((name) => STATE_DEFINITIONS[name].tension);
}

// Counts rise-and-fall cycles as Requirement 58.2 defines them: a rise from
// Tension_Level 1 or lower to 2 or higher, followed by a fall back to 1 or lower.
export function countTensionCycles(levels) {
  let cycles = 0;
  let seenLow = false; // been at 1 or lower, so a rise can start
  let risen = false;   // rose to 2 or higher after being low
  for (const level of levels) {
    if (level <= 1) {
      if (risen) cycles += 1;
      seenLow = true;
      risen = false;
    } else if (seenLow) {
      risen = true;
    }
  }
  return cycles;
}

// --- Questions and clues (Table 7) ------------------------------------------
// raised / answered / closed are keyed by branch; each holds the Story_States
// and the lines, labels or objects that raise or answer the row. raisedText and
// answeredText keep the Table 7 cells verbatim.

function both(states, by) {
  return { "4A": { states, by }, "4B": { states, by } };
}

export const QUESTIONS = deepFreeze([
  {
    id: "Q1",
    question: "Why did the previous investigator warn me about the bell?",
    raisedText: "WARNING (D-01), both branches",
    answeredText: "REALITY_REVEAL (bell = acknowledgement, CONFIRMATION LOST, D-06); closed at EXORCISM (Clear_Bell, D-11, D-12)",
    raised: both(["WARNING"], ["D-01"]),
    answered: both(["REALITY_REVEAL"], ["CONFIRMATION LOST", "D-06"]),
    closed: both(["EXORCISM"], ["Clear_Bell", "D-11", "D-12"]),
    requirements: [12, 18, 20, 21, 54],
  },
  {
    id: "Q2",
    question: "Why did the bell remain silent?",
    raisedText: "ACKNOWLEDGEMENT_LOST (SM-2), both branches",
    answeredText: "REALITY_REVEAL (Bell_Line broken with `reply-withheld` after DATABASE RECORD SAVED); Case_Report root cause",
    raised: both(["ACKNOWLEDGEMENT_LOST"], ["SM-2"]),
    answered: both(["REALITY_REVEAL"], ["DATABASE RECORD SAVED", "CONFIRMATION LOST"]),
    closed: both(["CASE_COMPLETE"], ["Case_Report root cause"]),
    requirements: [14, 18, 21, 55],
  },
  {
    id: "Q3",
    question: "If I received no confirmation, why does my signature already exist?",
    raisedText: "4A: DUPLICATE_CONFIRMED (first signature shown with the second). 4B: CARBON_EVIDENCE",
    answeredText: "4B: CARBON_EVIDENCE (D-04). Both: REALITY_REVEAL (DATABASE RECORD SAVED before CONFIRMATION LOST, D-06)",
    raised: {
      "4A": { states: ["DUPLICATE_CONFIRMED"], by: ["first signature shown with the second"] },
      "4B": { states: ["CARBON_EVIDENCE"], by: ["carbon sheet shows the first Entry"] },
    },
    answered: {
      "4A": { states: ["REALITY_REVEAL"], by: ["DATABASE RECORD SAVED", "CONFIRMATION LOST", "D-06"] },
      "4B": { states: ["CARBON_EVIDENCE", "REALITY_REVEAL"], by: ["D-04", "DATABASE RECORD SAVED", "CONFIRMATION LOST", "D-06"] },
    },
    closed: null,
    requirements: [15, 16, 18],
  },
  {
    id: "Q4",
    question: "How did another version of me appear?",
    raisedText: "APPARITION_MANIFESTED (D-03, T-11), both branches",
    answeredText: "REALITY_REVEAL (NEW SLIP CREATED, SECOND RECORD SAVED, DUPLICATE MANIFESTATION, D-07)",
    raised: both(["APPARITION_MANIFESTED"], ["D-03", "T-11"]),
    answered: both(["REALITY_REVEAL"], ["NEW SLIP CREATED", "SECOND RECORD SAVED", "DUPLICATE MANIFESTATION", "D-07"]),
    closed: null,
    requirements: [15, 16, 17, 18],
  },
  {
    id: "Q5",
    question: "What is Bhoot Vision revealing?",
    raisedText: "BHOOT_VISION_READY (D-05, T-13)",
    answeredText: "REALITY_REVEAL (each object's physical name, technical equivalent and actual state, Table 4)",
    raised: both(["BHOOT_VISION_READY"], ["D-05", "T-13"]),
    answered: both(["REALITY_REVEAL"], ["Table 4 object reveal"]),
    closed: null,
    requirements: [17, 18, 26],
  },
  {
    id: "Q6",
    question: "How can I prevent the other guest from appearing?",
    raisedText: "ROOT_CAUSE_DISCOVERED (D-07) and REPAIR_DECISION (D-08)",
    answeredText: "REPAIR_DECISION to CASE_COMPLETE (T-16, D-10, T-17, verified replay, SM-5, Case_Report)",
    raised: both(["ROOT_CAUSE_DISCOVERED", "REPAIR_DECISION"], ["D-07", "D-08"]),
    answered: both(
      ["REPAIR_DECISION", "SAFE_REPLAY_PENDING", "REPAIR_VERIFICATION_PENDING", "REPAIR_VERIFIED", "EXORCISM", "CASE_COMPLETE"],
      ["T-16", "D-10", "T-17", "verified replay", "SM-5", "Case_Report"],
    ),
    closed: null,
    requirements: [8, 19, 20, 21],
  },
  {
    id: "Q7",
    question: "What created the second guest?",
    raisedText: "BHOOT_VISION_READY (D-05, C-01: \"Two signatures. One guest. What made the register remember you twice?\")",
    answeredText: "BHOOT_VISION_READY (CAUSE_IDENTIFIED: the second slip; C-04); explained by the lens at REALITY_REVEAL",
    raised: both(["BHOOT_VISION_READY"], ["D-05", "C-01"]),
    answered: both(["BHOOT_VISION_READY"], ["CAUSE_IDENTIFIED", "C-04"]),
    closed: both(["REALITY_REVEAL"], ["Table 4 object reveal"]),
    requirements: [17, 18, 22],
  },
  {
    id: "C1",
    question: "Why is a room key missing?",
    raisedText: "READY (empty hook in the opening composition)",
    answeredText: "DUPLICATE_CONFIRMED (the Missing_Key arrives with the second Receipt); REALITY_REVEAL (tagged as the second acknowledgement)",
    raised: both(["READY"], ["empty hook"]),
    answered: both(["DUPLICATE_CONFIRMED", "REALITY_REVEAL"], ["Missing_Key with the second Receipt", "Missing_Key tagged as the second acknowledgement"]),
    closed: null,
    requirements: [15, 55],
  },
  {
    id: "C2",
    question: "What was \"the other guest\" that found the investigator?",
    raisedText: "WARNING (D-02)",
    answeredText: "REPAIR_DECISION (the Annotated_Slip is the investigator's own second slip: their duplicate registration)",
    raised: both(["WARNING"], ["D-02"]),
    answered: both(["REPAIR_DECISION"], ["Annotated_Slip"]),
    closed: null,
    requirements: [54],
  },
  {
    id: "C3",
    question: "Why remember the original slip?",
    raisedText: "WARNING (D-01)",
    answeredText: "REPAIR_DECISION (T-16, D-10) and the verified replay",
    raised: both(["WARNING"], ["D-01"]),
    answered: both(["REPAIR_DECISION"], ["T-16", "D-10", "verified replay"]),
    closed: null,
    requirements: [19, 54],
  },
]);

// --- Investigator line media (Table 5) --------------------------------------

export const MEDIA = deepFreeze({
  Telephone_Recording: "the previous investigator's warning, written on the note beside the telephone (no audio)",
  Guestbook_Warning: "handwriting inside the guestbook beside the line where a second entry for the same stay lands",
  Carbon_Annotation: "a note in the margin of the carbon sheet",
  Lens_Note: "a paper tag tied to the Bhoot_Vision lens, face-down until this moment",
  Lens_Engravings: "lines engraved on the lens's inner ring",
  Annotated_Slip: "the investigator's own second slip from the previous incident, annotated in their hand, with no system identifier on it",
  Bell_Recording: "the previous investigator's final handwritten message, wired to the bell and revealed only after the bell rings clear (no audio)",
});

// --- Dialogue delivery (Table 8, with Table 5 media and timing) -------------
//   delivery          "Spoken" (mandatory audio) or "Written" (in-world text)
//   speechEstimate    seconds of a Spoken_Line, or null
//   breakBefore       pause before the line that counts in the spoken total
//   readingEstimate   seconds a Written_Line is held, or null
//   narrationEstimate Table 5 Speech_Estimate of a Written_Line, used only by
//                     the optional P2 narration (Requirement 61.6), or null
//   onlyOn            the only path that shows the line, or null

// OWNER DECISION (30 Nov 2026, docs/KIRO_LOG.md): no spoken dialogue ships. The six former
// Spoken_Lines are READ like Written_Lines: Reading_Estimate = words / 4 + 1 s, with a floor
// of READING_FLOOR_SECONDS so a short beat stays readable. spoken() is kept so the Table 8
// voice rows could be restored (with VOICE_ENABLED in audio-director.js).
export const READING_FLOOR_SECONDS = 2.5;

function spoken(line, medium, seconds, becomes, extra = {}) {
  return { line, medium, delivery: "Spoken", speechEstimate: seconds, breakBefore: 0, readingEstimate: null, narrationEstimate: null, becomes, onlyOn: null, note: null, ...extra };
}

function written(line, medium, reading, narration, becomes, extra = {}) {
  return { line, medium, delivery: "Written", speechEstimate: null, breakBefore: 0, readingEstimate: reading, narrationEstimate: narration, becomes, onlyOn: null, note: null, ...extra };
}

// A former Spoken_Line, now read: the same medium and moment, held for its reading time.
function read(line, medium, becomes, extra = {}) {
  const words = SCRIPT_LINES[line].text.split(/\s+/).filter(Boolean).length;
  const seconds = Math.max(READING_FLOOR_SECONDS, words / 4 + 1);
  return written(line, medium, seconds, null, becomes, extra);
}

// Reading_Estimate in seconds: D-01 5.0, D-02 2.75, D-06 3.5, D-07 3.75, D-11 2.5 (floor), D-12 3.0.
export const DELIVERY = deepFreeze({
  "D-01": read("D-01", "Telephone_Recording", "WARNING: the investigator's warning, written on the note beside the telephone"),
  "D-02": read("D-02", "Telephone_Recording", "WARNING: the second line of the same note"),
  "D-03": written("D-03", "Guestbook_Warning", 3.5, 4.4, "DUPLICATE_CONFIRMED, when the second entry appears"),
  "D-04": written("D-04", "Carbon_Annotation", 3.0, 3.6, "CARBON_EVIDENCE, only for players who lift the carbon (branch 4B)", { onlyOn: "4B" }),
  "D-05": written("D-05", "Lens_Note", 3.5, 4.4, "BHOOT_VISION_READY"),
  // The cause challenge: written on the lens tag, skippable, never held back (see story-director.js).
  "C-01": read("C-01", "Lens_Note", "BHOOT_VISION_READY, after D-05: the challenge prompt"),
  "C-02": read("C-02", "Lens_Note", "BHOOT_VISION_READY, when the player points at the bell"),
  "C-03": read("C-03", "Lens_Note", "BHOOT_VISION_READY, when the player points at the first slip"),
  "C-04": read("C-04", "Lens_Note", "BHOOT_VISION_READY, when the player points at the second slip"),
  // Player-paced mode only: written in the guestbook once the player has looked at the figure.
  "A-01": read("A-01", "Guestbook_Warning", "APPARITION_MANIFESTED, only in player-paced mode, after the player looks at the figure"),
  // Player-paced mode only: the register's one-line recap of the player's repair choice (at most 3 s).
  "R-01": written("R-01", "Guestbook_Warning", 2.5, null, "REPAIR_SELECTED, only in player-paced mode, before D-10"),
  "D-06": read("D-06", "Lens_Engravings", "REALITY_REVEAL, after the sixth T-14 label", { note: "engraved on the lens" }),
  "D-07": read("D-07", "Lens_Engravings", "REALITY_REVEAL, after the sixth T-14 label", { note: "engraved on the lens" }),
  "D-08": written("D-08", "Annotated_Slip", 3.75, 4.4, "REPAIR_DECISION"),
  "D-09": written("D-09", "Annotated_Slip", 3.75, 4.4, "when the player chooses T-15", { onlyOn: "WRONG_REPAIR" }),
  "D-10": written("D-10", "Annotated_Slip", 2.75, 2.8, "when the player chooses T-16"),
  "D-11": read("D-11", "Bell_Recording", "EXORCISM: the final handwritten message, revealed with the Clear_Bell"),
  "D-12": read("D-12", "Bell_Recording", "EXORCISM: the final handwritten message, after the Clear_Bell", { note: "after the 0.4 s beat that follows D-11" }),
});

// Mandatory spoken dialogue: none ships (owner decision, 30 Nov 2026). Was 24.4 s (Requirement 61.2).
export const MANDATORY_SPOKEN_SECONDS = 0;

// Seconds of mandatory spoken dialogue among the given line ids (Written_Lines
// count 0). Rounded to 0.01 s so 6.8 + 2.8 + … compares cleanly.
export function spokenSeconds(lineIds) {
  let total = 0;
  for (const id of lineIds) {
    const row = DELIVERY[id];
    if (row && row.delivery === "Spoken") total += row.breakBefore + row.speechEstimate;
  }
  return Math.round(total * 100) / 100;
}

// --- Discovery chain (Table 9) ----------------------------------------------
// `carrier` is the non-verbal carrier that must start no later than the text
// support (Requirement 61.8). The *Text fields keep the Table 9 cells verbatim
// where they differ from the plain lists.

export const DISCOVERY_CHAIN = deepFreeze([
  {
    id: "DC-1", states: ["READY"], branches: ["4A", "4B"],
    discovery: "The night is wrong: 11:59 PM on 31 October, a storm, an empty chair, a key missing",
    carrier: "Opening composition: slow camera move toward the desk, clock, rain on the window, lit oil lamp, empty chair, empty hook, Halloween lantern",
    textSupport: ["T-01", "T-02", "T-03"], textSupportText: "T-01, T-02, T-03",
    motivates: "Activate T-04",
  },
  {
    id: "DC-2", states: ["WARNING"], branches: ["4A", "4B"],
    discovery: "Someone investigated this desk before and warns about the bell and the original slip",
    carrier: "Telephone rings and shakes; camera turns to it; note T-05 becomes legible beside it",
    textSupport: ["D-01", "D-02", "T-05"], textSupportText: "D-01, D-02 (read on the note beside the telephone), T-05",
    motivates: "Sign the register while listening for the bell",
  },
  {
    id: "DC-3", states: ["CHECK_IN_READY"], branches: ["4A", "4B"],
    discovery: "Signing should be answered by the bell",
    carrier: "Registration slip highlighted; desk card T-06 and the bell in the same framing",
    textSupport: ["T-06", "O-02"], textSupportText: "T-06, O-02",
    motivates: "Select the registration slip",
  },
  {
    id: "DC-4", states: ["ACKNOWLEDGEMENT_LOST", "RETRY_DECISION"], branches: ["4A", "4B"],
    discovery: "The bell did not answer",
    carrier: "Pen stops; bell stays still; Bell_Line fails in the storm; lamp dims; rain drops away; one wood creak; camera holds on the bell",
    textSupport: ["T-07", "T-08", "bell Caption"], textSupportText: "T-07, T-08, bell Caption",
    motivates: "Choose the new slip (T-09) or lift the carbon (T-10)",
  },
  {
    id: "DC-5A", states: ["DUPLICATE_CONFIRMED", "APPARITION_MANIFESTED"], branches: ["4A", "4B"],
    statesText: "DUPLICATE_CONFIRMED, APPARITION_MANIFESTED (4A, and the 4B reconstruction)",
    discovery: "The register now holds two of me",
    carrier: "Muffled_Bell; the Missing_Key drops onto the desk with the second Receipt; two signatures; Lighting_State B; footsteps behind the camera; camera turns to the mirror; Apparition emerges",
    textSupport: ["D-03", "T-11"], textSupportText: "D-03 (Written), T-11",
    motivates: "Turn to the lens, which starts to glow",
  },
  {
    id: "DC-5B", states: ["CARBON_EVIDENCE", "RECONSTRUCTION_READY"], branches: ["4B"],
    statesText: "CARBON_EVIDENCE, RECONSTRUCTION_READY (4B)",
    discovery: "My first signature was saved although the bell stayed silent",
    carrier: "Carbon sheet lifts and shows the first Entry's Slip_Id, Receipt and Saved_Time",
    textSupport: ["D-04", "T-12"], textSupportText: "D-04 (Written), T-12 label",
    motivates: "Choose T-12; continues as DC-5A on the reconstruction",
  },
  {
    id: "DC-6", states: ["BHOOT_VISION_READY"], branches: ["4A", "4B"],
    discovery: "The investigator left a tool for seeing what the room hides",
    carrier: "Lens pulses faintly; Lens_Note turns face up",
    textSupport: ["D-05", "C-01", "T-13"], textSupportText: "D-05 (Written), C-01 (Written), T-13",
    motivates: "Point to the second slip as the cause, then activate the lens",
  },
  {
    id: "DC-7", states: ["REALITY_REVEAL", "ROOT_CAUSE_DISCOVERED"], branches: ["4A", "4B"],
    discovery: "The real order: saved, confirmation lost, new slip, second record",
    carrier: "Circular lens region; objects revealed in Table 4 order; event paths; Bell_Line breaking for the first attempt; Missing_Key tagged as the second Receipt",
    textSupport: ["T-14", "D-06", "D-07"], textSupportText: "T-14, D-06, D-07 (engraved, read)",
    motivates: "Look to the slips on the desk",
  },
  {
    id: "DC-8", states: ["REPAIR_DECISION"], branches: ["4A", "4B"],
    discovery: "\"The other guest\" was the investigator's own second slip",
    carrier: "Annotated_Slip lies between the two choice slips, matching the new choice slip",
    textSupport: ["D-08", "D-09"], textSupportText: "D-08 (Written); D-09 on T-15",
    motivates: "Choose T-16",
  },
  {
    id: "DC-9", states: ["SAFE_REPLAY_PENDING", "REPAIR_VERIFICATION_PENDING"], branches: ["4A", "4B"],
    discovery: "Reusing the original slip keeps one guest even when the line fails again",
    carrier: "Desk rewinds; storm and Bell_Line fail again; one Room_Token with the Original_Receipt; Held_Bell; Apparition still waits at the mirror",
    textSupport: ["D-10", "T-17", "T-18"], textSupportText: "D-10 (Written), T-17, T-18",
    motivates: "None: the player watches the Held_Bell for the verdict",
  },
  {
    id: "DC-10", states: ["EXORCISM", "CASE_COMPLETE"], branches: ["4A", "4B"],
    discovery: "The repair is verified and the duplicate stays in history",
    carrier: "Apparition dissolves toward the original slip or the lens; Clear_Bell; clock past 12:00; dawn; the hook stays empty",
    textSupport: ["D-11", "D-12", "T-19", "T-20"], textSupportText: "D-11, D-12 (final handwritten message, read), T-19, T-20",
    motivates: "Read the Case_Report, replay or learn more",
  },
]);

// --- Cue_Sheet (design §7.1, Requirement 36.16) -----------------------------
//   trigger.text   the §7.1 trigger cell verbatim
//   trigger.state / .event / .action / .animation / .lighting / .connection
//                  the machine-readable part the Cue_Sheet Build_Check compares
//   trigger.after  the cue id (or moment) this cue follows; delaySeconds is the gap
//   position       [x, y, z] in metres (design §2), or null when non-positional.
//                  Rows that name an object without coordinates reuse the
//                  coordinates another §7.1 row gives for that object.
//   buses          [] only for the silent Held_Bell

const TELEPHONE = [-0.90, 1.05, -0.15];
const DESK = [0.0, 1.02, 0.08];
const BELL = [0.72, 1.05, -0.05];
const LENS = [-0.48, 1.03, 0.12];

function cue(fields) {
  return { line: null, position: null, ...fields };
}

export const CUE_SHEET = deepFreeze([
  cue({ id: "A-RAIN", sound: "rain bed (filtered noise loop)", source: "non-positional", trigger: { text: "T-04 with Sound on", action: "T-04" }, duration: "loop", buses: ["ambience"], level: "base bed; −12 dB in silence", transition: "1.5 s fade → 2 s fade", priority: "P0" }),
  cue({ id: "A-WIND", sound: "distant wind / creaks", source: "subtle pan", trigger: { text: "ambient, random" }, duration: "2–5 s bursts", buses: ["ambience"], level: "low", transition: "crossfade 0.5 s", priority: "P1" }),
  // S-RING moved from "enter WARNING" to the ARRIVAL camera move (task 10.5, docs/KIRO_LOG.md 30 Nov 2026):
  // the ring ends before WARNING, so D-01's voice and Subtitle start together. design §7.1 still says WARNING.
  cue({ id: "S-RING", sound: "antique mechanical ring", source: "telephone", position: TELEPHONE, trigger: { text: "ARRIVAL camera move, ends before WARNING", state: "ARRIVAL", animation: "camera-to-desk" }, duration: "~2.5 s", buses: ["sfx"], level: "ducks ambience; panned", transition: "cut → 0.2 s", priority: "P0" }),
  cue({ id: "V-D01", line: "D-01", sound: SCRIPT_LINES["D-01"].text, source: "telephone", position: TELEPHONE, trigger: { text: "WARNING, after ring", state: "WARNING", after: "S-RING" }, duration: "6.8 s", buses: ["dialogue"], level: "telephone band-pass; ducks others ≥6 dB", transition: "cut → cut", priority: "P0" }),
  cue({ id: "V-D02", line: "D-02", sound: SCRIPT_LINES["D-02"].text, source: "telephone", position: TELEPHONE, trigger: { text: "0.4 s beat after D-01", state: "WARNING", after: "V-D01", delaySeconds: 0.4 }, duration: "2.8 s", buses: ["dialogue"], level: "telephone band-pass", transition: "0.4 s beat → cut", priority: "P0" }),
  cue({ id: "S-SLIP", sound: "slip slide", source: "desk", position: DESK, trigger: { text: "CHECK_IN_REQUESTED anim", event: "CHECK_IN_REQUESTED", animation: "slip slide" }, duration: "~0.4 s", buses: ["sfx"], level: "within 100 ms of anim", transition: "cut → cut", priority: "P0" }),
  cue({ id: "S-PEN", sound: "pen writing", source: "desk", position: DESK, trigger: { text: "signing anim", animation: "signing" }, duration: "~1.2 s", buses: ["sfx"], level: "within 100 ms of anim", transition: "cut → cut", priority: "P0" }),
  cue({ id: "S-SILENCE", sound: "Intentional_Silence duck + one wood creak", source: "non-positional / desk", trigger: { text: "enter ACKNOWLEDGEMENT_LOST", state: "ACKNOWLEDGEMENT_LOST" }, duration: "≥1.5 s", buses: ["ambience", "sfx"], level: "ambience −≥12 dB within 0.5 s, hold ≥1.5 s before T-08", transition: "fast duck → slow return", priority: "P0" }),
  cue({ id: "S-MUFFLED", sound: "Muffled_Bell (damped, detuned strike)", source: "bell", position: BELL, trigger: { text: "DUPLICATE_RECORD_CONFIRMED", event: "DUPLICATE_RECORD_CONFIRMED" }, duration: "~0.6 s", buses: ["sfx"], level: "panned; distinct from Clear", transition: "cut → damped tail", priority: "P0" }),
  cue({ id: "S-FOOT", sound: "2–3 footsteps", source: "≥2 points behind camera, ≥1.5 m apart", trigger: { text: "DUPLICATE_CONFIRMED presentation, after Muffled_Bell", state: "DUPLICATE_CONFIRMED", after: "S-MUFFLED" }, duration: "~1.5 s", buses: ["sfx"], level: "Web Audio panner", transition: "cut → cut", priority: "P0" }),
  cue({ id: "S-CARBON", sound: "carbon sheet lift", source: "desk", position: [0.0, 1.015, 0.08], trigger: { text: "CARBON_EVIDENCE anim (4B)", state: "CARBON_EVIDENCE", animation: "carbon lift" }, duration: "~1.0 s", buses: ["sfx"], level: "within 100 ms of anim", transition: "cut → cut", priority: "P0" }),
  cue({ id: "S-LENS", sound: "lens activation + transition motif", source: "lens", position: LENS, trigger: { text: "BHOOT_VISION_ACTIVATED", event: "BHOOT_VISION_ACTIVATED" }, duration: "~1.5 s", buses: ["sfx", "tension"], level: "timbre unlike ambience", transition: "cut → fade", priority: "P0" }),
  cue({ id: "V-D06", line: "D-06", sound: SCRIPT_LINES["D-06"].text, source: "lens", position: LENS, trigger: { text: "REALITY_REVEAL, after 6th T-14 label", state: "REALITY_REVEAL", after: "sixth T-14 label" }, duration: "4.4 s", buses: ["dialogue"], level: "lens-engraving treatment; ducks others", transition: "cut → cut", priority: "P0" }),
  cue({ id: "V-D07", line: "D-07", sound: SCRIPT_LINES["D-07"].text, source: "lens", position: LENS, trigger: { text: "after D-06", state: "REALITY_REVEAL", after: "V-D06" }, duration: "4.8 s", buses: ["dialogue"], level: "lens-engraving treatment", transition: "cut → cut", priority: "P0" }),
  cue({ id: "S-PATH", sound: "soft tone per event path", source: "non-positional", trigger: { text: "each REALITY_REVEAL path", state: "REALITY_REVEAL", animation: "event path" }, duration: "~0.4 s each", buses: ["tension"], level: "low", transition: "cut → cut", priority: "P1" }),
  cue({ id: "S-HELD", sound: "Held_Bell (silent; caption only)", source: "bell", position: BELL, trigger: { text: "IDEMPOTENT_RETRY_CONFIRMED", event: "IDEMPOTENT_RETRY_CONFIRMED" }, duration: "—", buses: [], level: "no sound; Caption", transition: "—", priority: "P0" }),
  cue({ id: "S-CLEAR", sound: "Clear_Bell (bright sustained strike)", source: "bell", position: BELL, trigger: { text: "enter EXORCISM", state: "EXORCISM" }, duration: "~2.0 s", buses: ["sfx"], level: "only in EXORCISM/CASE_COMPLETE", transition: "cut → long tail", priority: "P0" }),
  cue({ id: "V-D11", line: "D-11", sound: SCRIPT_LINES["D-11"].text, source: "bell mechanism", position: BELL, trigger: { text: "EXORCISM, after Clear_Bell", state: "EXORCISM", after: "S-CLEAR" }, duration: "2.0 s", buses: ["dialogue"], level: "bell-recording treatment", transition: "cut → 0.4 s beat", priority: "P0" }),
  cue({ id: "V-D12", line: "D-12", sound: SCRIPT_LINES["D-12"].text, source: "bell mechanism", position: BELL, trigger: { text: "0.4 s beat after D-11", state: "EXORCISM", after: "V-D11", delaySeconds: 0.4 }, duration: "3.2 s", buses: ["dialogue"], level: "bell-recording treatment", transition: "0.4 s beat → cut", priority: "P0" }),
  cue({ id: "A-MORN", sound: "morning ambience / birds", source: "non-positional", trigger: { text: "Lighting_State C", lighting: "C" }, duration: "loop", buses: ["ambience"], level: "fade rain ≥2 s, add birds", transition: "2 s crossfade", priority: "P0" }),
  cue({ id: "S-CONN", sound: "Connection_Status cue (low lamp hum, no bell)", source: "non-positional", trigger: { text: "no Health_Check yet", connection: "no Health_Check yet" }, duration: "until ready", buses: ["ambience"], level: "distinct from Bell_Line fail/silence", transition: "fade → fade", priority: "P0" }),
]);

// --- Timing baselines (design §4.2 and §4.3) --------------------------------
// The Timing_Run compares measured state entry times with these rows
// (Requirement 57.1, 57.6). Values are copied from the design as written:
//   spoken        Spoken_Lines in the row (none ship since 30 Nov 2026; spokenSeconds is 0)
//   written       Written_Lines held in the row (their Reading_Estimate is in DELIVERY)
//   floor         non-dialogue minimum in seconds that overlaps neither
//   cumulative    seconds from T-04 at the end of the row (re-based 30 Nov 2026: the six
//                 former Spoken_Lines are read, 8.15 + 7.25 + 5.9 s instead of 10.0 + 9.2 + 5.6 s)

function timingRow(label, states, spokenLines, spokenSecs, writtenLines, carrier, floor, cumulative) {
  return { label, states, spoken: spokenLines, spokenSeconds: spokenSecs, written: writtenLines, carrier, floor, cumulative };
}

export const TIMING_4A = deepFreeze({
  choiceDelaySeconds: 1.5, // the Timing_Run picks each prompted choice 1.5 s after it appears
  predictedTimingRunSeconds: 61,
  firstTimePlayerSeconds: [71, 84],
  acceptableSeconds: [60, 90], // Requirement 23.1
  mandatorySpokenSeconds: 0,
  nonOverlapFloorSeconds: 40.4,
  writtenHoldSeconds: 13.5, // D-03, D-05, D-08, D-10; overlaps presentation, not added again
  rows: [
    timingRow("ARRIVAL→WARNING", ["ARRIVAL", "WARNING"], [], 0, ["D-01", "D-02"], "telephone rings/shakes; camera turns; T-05 legible", 0.0, 8.15),
    timingRow("CHECK_IN_READY", ["CHECK_IN_READY"], [], 0, [], "slip highlighted; desk card T-06; bell in frame", 2.0, 10.15),
    timingRow("CHECK_IN_PENDING", ["CHECK_IN_PENDING"], [], 0, [], "slip slides, pen writes ∥ after-writing POST", 2.5, 12.65),
    timingRow("ACKNOWLEDGEMENT_LOST", ["ACKNOWLEDGEMENT_LOST"], [], 0, [], "pen stops; bell still; Bell_Line fails; lamp dims; ≥1.5 s silence duck; one creak; trace read ∥", 4.0, 16.65),
    timingRow("RETRY_DECISION", ["RETRY_DECISION"], [], 0, [], "camera holds on bell; T-07/T-08 captions; choice 1.5 s", 1.5, 18.15),
    timingRow("UNSAFE_RETRY_PENDING", ["UNSAFE_RETRY_PENDING"], [], 0, [], "first slip aside, fresh slip, second signing ∥ slip issue + send-receipt POST", 2.5, 20.65),
    timingRow("DUPLICATE_CONFIRMED", ["DUPLICATE_CONFIRMED"], [], 0, ["D-03"], "Muffled_Bell, Missing_Key drop, two signatures, footsteps, Light B", 4.0, 24.65),
    timingRow("APPARITION_MANIFESTED", ["APPARITION_MANIFESTED"], [], 0, [], "camera to mirror; Apparition emerges ≥1 s; T-11", 2.5, 27.15),
    timingRow("BHOOT_VISION_READY", ["BHOOT_VISION_READY"], [], 0, ["D-05", "C-01"], "lens pulses; Lens_Note turns up; T-13", 2.0, 29.15),
    timingRow("REALITY_REVEAL", ["REALITY_REVEAL"], [], 0, ["D-06", "D-07"], "6 T-14 labels + event paths ∥ trace/carbon reads", 2.0, 38.4),
    timingRow("ROOT_CAUSE_DISCOVERED", ["ROOT_CAUSE_DISCOVERED"], [], 0, [], "beat; look to slips", 1.0, 39.4),
    timingRow("REPAIR_DECISION", ["REPAIR_DECISION"], [], 0, ["D-08", "D-10"], "Annotated_Slip revealed between two choice slips; choose T-16 (1.5 s)", 3.0, 44.9),
    timingRow("SAFE_REPLAY_PENDING", ["SAFE_REPLAY_PENDING"], [], 0, [], "desk rewinds; storm/Bell_Line fail again ∥ after-writing + ack-lost + safe-retry; T-17/T-18", 6.0, 50.9),
    timingRow("REPAIR_VERIFICATION_PENDING", ["REPAIR_VERIFICATION_PENDING"], [], 0, [], "one Room_Token (Original_Receipt); Held_Bell ∥ verify read (+ bounded re-read)", 2.5, 53.4),
    timingRow("REPAIR_VERIFIED→EXORCISM", ["REPAIR_VERIFIED", "EXORCISM"], [], 0, ["D-11", "D-12"], "dissolution 2–6 s ∥ final message; Clear_Bell; clock past 12; dawn blend", 1.0, 59.3),
    timingRow("CASE_COMPLETE", ["CASE_COMPLETE"], [], 0, [], "settle on original slip; T-19/T-20; Case_Report", 2.0, 61.3),
  ],
});

// Branch 4B replaces 4A's single incident retry with a carbon read and a
// labelled reconstruction, rejoins at APPARITION_MANIFESTED and runs like 4A
// from BHOOT_VISION_READY onward. Rows list only the added or changed states.
export const TIMING_4B = deepFreeze({
  rejoinsAt: "APPARITION_MANIFESTED",
  sameAs4AFrom: "BHOOT_VISION_READY",
  addedSeconds: [13, 16],
  predictedTimingRunSeconds: 76,
  firstTimePlayerSeconds: [91, 104],
  maxSeconds: 110, // Requirement 23.1
  mandatorySpokenSeconds: 0,
  rows: [
    { label: "CARBON_EVIDENCE", states: ["CARBON_EVIDENCE"], spoken: [], written: ["D-04"], carrier: "carbon sheet lifts, shows first Entry Slip_Id/Receipt/Saved_Time", extraFloor: 2.5, extraFloorNote: "carbon read + lift" },
    { label: "RECONSTRUCTION_READY", states: ["RECONSTRUCTION_READY"], spoken: [], written: [], carrier: "T-12 label \"controlled replay on separate records\"; choice 1.5 s", extraFloor: 1.5, extraFloorNote: null },
    { label: "UNSAFE_RETRY (reconstruction)", states: ["UNSAFE_RETRY_PENDING"], spoken: [], written: ["D-03"], carrier: "new Page_Id after-writing + ack-lost + send-receipt; Muffled_Bell/footsteps/Light B/Apparition with reconstruction label", extraFloor: 6.0, extraFloorNote: null },
  ],
});
