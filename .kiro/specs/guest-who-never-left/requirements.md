# Requirements Document

## Introduction

BhootTrace 1.0, "The Guest Who Never Left", is a browser-based, real-time 3D psychological horror short set in a Kerala heritage guesthouse at 11:59 PM on 31 October. A lost acknowledgement followed by an unsafe retry appears as a duplicate guest. The player signs the register, hears no bell, chooses to retry with a new slip or examine the carbon copy, sees the duplicate Apparition, uses Bhoot Vision to see the real event order, chooses the repair, and watches a verified replay end the haunting. Every technical outcome comes from the existing Python/SQLite backend.

The authoritative vision is #[[file:docs/MASTER_DIRECTIVE.md]]. "§N" in this document means section N of that directive. This document states requirements and does not repeat the directive's prose.

Revision (29 Nov 2026): after a critical review, Requirements 54 to 59 and Tables 5 to 7 were added, the Desk_Server became the authority for Page_Ids, Slip_Ids and repair verification, and the bell, storm, missing-key, pacing, loading, audio and 3D criteria were corrected. Existing IDs are unchanged; new criteria are appended to their requirements.

Revision 2 (29 Nov 2026, owner's final refinements): the judging context was corrected to the official rules; Tables 8 to 10 and Requirements 60 to 63 were added (visual realism floor, spoken-dialogue budget and environmental storytelling, static delivery and backend readiness, restart safety); criteria were appended to Requirements 20, 23, 36, 50, 51 and 57; and the wording of Requirement 23 criteria 1 and 5 and its budget note, Requirement 36 criteria 4 and 15, Requirement 50 criterion 6, Requirement 54 criterion 4, Requirement 57 criterion 4 and the Table 5 note was changed to match. No ID was removed or renumbered.

### Constraints

- Schedule: today is 29 Nov 2026. The owner is a beginner student working about 2 hours per day. Personal cutoff is Fri 4 Dec 2026; the Devpost deadline is Sat 5 Dec 2026, 03:30 IST. Remaining Kiro credits are unknown (originally 4,000).
- Priorities (§36): **P0** is the complete vertical slice and must work end to end first. **P1** (experience elevation) starts only after the P0 end-to-end tests pass. **P2** starts only after P0 and P1 are reliable.
- No paid runtime AI services. The voice-line source (owner-recorded or licensed) is a design decision recorded in the Asset_Manifest. Subtitles are mandatory and the experience must be fully understandable when muted. Mandatory spoken dialogue is limited to the Spoken_Lines of Table 8 (about 24 seconds), and development never waits for recordings (Requirement 36 criterion 19).
- Free hosting only. No paid services or domains without the owner's permission. Static hosting cannot run the Python backend, but a free Static_Host serves the Scene_Client so that a sleeping backend never leaves a blank page (Requirement 62). A keep-alive pinger or uptime monitor counts as a third-party service and needs the owner's approval.
- No invented test results, playtesters, feedback or assets.
- Out of scope (§36): extra rooms or corridors, multiplayer, combat, character animation systems, unrelated puzzles, other software incidents, user accounts, leaderboards, physics simulation, React or other frameworks, game engines.
- Stack: keep the standard-library Python + SQLite backend and the vanilla-JavaScript, no-build front end. No framework changes.
- P0 fidelity: the Signature_Moments (Requirement 56), core audio (Requirement 36), genuine 3D baseline (Requirement 28) and visual Realism_Floor (Requirement 60) are P0 at the fidelity stated in each criterion. Higher-fidelity versions stay P1 or P2. Advanced shaders, purchased assets, assets beyond the External_Asset budget of Requirement 60 and optional detail wait until the P0 path passes end to end.
- Visual quality over dependency count: keeping Three.js as the only third-party file is not a goal that outranks convincing visual quality. A few licensed External_Assets are allowed within the Requirement 60 budget.
- P0 cut line: if the P0 path does not run end to end locally by the end of Wed 2 Dec 2026, P1 work is dropped and the remaining time goes to deployment, the demonstration video, the Kiro write-up and the Submission.
- Experience first: BhootTrace must feel like an interactive horror short film. Technical correctness supports that experience and must not turn it into a tutorial or dashboard (§03). Requirements 58 and 59 make this measurable.

### Judging context (read directly from the official rules page https://kiroween.devpost.com/rules, Section 6 "Judges & Criteria", on 29 Nov 2026)

- Stage One is pass/fail: the project must fit the theme and make reasonable use of the required tools.
- Stage Two has five equally weighted criteria worth 10 points each:
  - Potential Impact: "Does the project make a credible case for solving a real problem for a real audience? Does the solution address that problem based on what's demonstrated? How useful, intuitive, and accessible is it? Would someone actually use this?"
  - Technological Implementation: how thoroughly and skilfully the project uses Kiro (strategy, variety of Kiro tools, depth, experimentation).
  - Design: a complete, coherent product experience rather than a technical proof of concept; intuitive, polished and intentional.
  - Innovation/Idea: "How creative and novel is the concept, and does the project differ from existing concepts? Are any unusual technologies or public resources (like datasets) leveraged or combined in a unique way?"
  - Presentation: a video that shows the project working end to end, and whether the pitch communicates what problem is solved, who it is for and why it matters.
- Judges are not required to test the project and may judge from the text description, images and video alone.
- The submission form asks about vibe coding, agent hooks, spec-driven development, steering docs, MCP, property-based testing and Kiro powers.
- The rules and the form can change, so both must be re-checked on the official page before submission (Requirement 52 criterion 3).
- Consequence: Kiro usage evidence (Requirements 50 and 51), the demonstration video and the written description (Requirement 52) are P0 deliverables. The real-world problem and audience are stated briefly in the app (Requirements 11 and 21) and in the Submission. This document assigns no scores.

### Baseline (verified 29 Nov 2026)

- 21 backend tests (unittest plus Hypothesis) pass with `cd bhoottrace && ../.venv/bin/python -m unittest discover -s tests`. pytest is not installed.
- `python guestbook.py --verify` passes all rehearsal cases.
- `node bhoottrace/browser_check/check_scene.mjs` (Node 22, headless Chrome) passes 88 checks.
- No git repository; a checkpoint exists at `checkpoints/bhoottrace-pre-directive-20261129-054948.zip`. No steering documents, hooks or deployment configuration. Python 3.14 venv with Hypothesis only.
- The Event_Log is written on every request but has no tests and no read endpoint; `tests/support.py` holds unused helpers for a planned `GET /api/trace?page=`. The 2D scene's "sign a fresh slip" handler is a placeholder, and Slip_Ids K-07 and K-08 are hard-coded in the client.
- The client currently proposes both the Page_Id and the Slip_Id; the Desk_Server issues neither. The `after-writing` path records `reply-withheld` before the connection closes, while `reply-sent` is recorded only after the reply bytes are flushed, so a client can receive a 200 reply before its `reply-sent` Event exists.

## Glossary

- **BhootTrace**: the complete application, meaning the Desk_Server plus the Scene_Client.
- **Desk_Server**: the Python standard-library HTTP server in `bhoottrace/server.py`, including API handlers and static file serving.
- **Ledger**: the SQLite database (WAL mode) used by the Desk_Server, holding the `stays` table (Entries) and the `events` table (Event_Log).
- **Entry**: one row of `stays`: Receipt, Page_Id, Slip_Id, guest name and Saved_Time, unique per (Page_Id, Slip_Id).
- **Receipt**: the integer primary key of an Entry, assigned by the Ledger.
- **Saved_Time**: the UTC ISO-8601 timestamp with milliseconds stored on an Entry.
- **Page_Id**: the `page` value that identifies one Scenario_Session; a random UUID issued by the Scenario_Issuer. A Page_Id the Desk_Server did not issue is an **Unissued_Page_Id** and keeps the baseline Check_In behaviour (Requirement 3).
- **Scenario_Session**: one isolated run of the check-in story on its own Page_Id. The kinds are Incident_Session, Reconstruction_Session and Replay_Session.
- **Scenario_Issuer**: the new Desk_Server endpoint `POST /api/scenarios` that creates a Scenario_Session of a named kind and returns its Page_Id.
- **Slip_Issuer**: the new Desk_Server endpoint `POST /api/slips` that issues a new Slip_Id for an issued Page_Id.
- **Incident_Session**: the player's own check-in in Scene 2 and, in branch 4A, the Unsafe_Retry.
- **Reconstruction_Session**: the controlled reconstruction of the unsafe retry in branch 4B.
- **Replay_Session**: the Scene 7 replay with the repair applied.
- **Intended_Stay**: the single room stay the player means to book within one Scenario_Session. The Ledger does not store it; the Story_Director treats all Check_Ins of one Scenario_Session as one Intended_Stay.
- **Slip_Id**: the operation identifier of a Check_In (the `slip` field), shown on a registration slip. One Slip_Id names one intended operation. Slip_Ids are unique within their Page_Id, not globally, and are issued by the Slip_Issuer.
- **Check_In**: a `POST /api/check-in` request carrying page, slip, guest and fault.
- **Request_Attempt**: one Check_In as sent. Several Request_Attempts can carry the same Slip_Id.
- **Fault**: the educational fault field. `send-receipt` gives a normal reply; `after-writing` commits and then closes the connection without sending bytes.
- **Lost_Acknowledgement**: a Check_In whose outcome was committed while the reply was withheld by the `after-writing` Fault, confirmed by a `reply-withheld` Event.
- **Unsafe_Retry**: a later Check_In for the same Intended_Stay with a new Slip_Id.
- **Safe_Retry**: a later Check_In for the same Intended_Stay with the original Slip_Id and the same guest name.
- **Duplicate_Registration**: two Entries on one Page_Id that belong to one Intended_Stay and carry different Slip_Ids.
- **Event_Log**: the `events` table. Each **Event** has an Event_Id (increasing integer), Page_Id, Event_Time and kind (`check-in-received`, `entry-created`, `entry-reused`, `conflict-rejected`, `reply-sent`, `reply-withheld`, `reply-failed`, `carbon-read`), plus optional slip, receipt, status, Request_Ref, guest and fault.
- **Request_Ref**: the Event_Id of the `check-in-received` Event that an outcome or reply Event belongs to.
- **Carbon_Reader**: `GET /api/carbon?page=`, returning one Page_Id's Entries through a read-only connection.
- **Trace_Reader**: the new `GET /api/trace?page=` endpoint returning one Page_Id's Events.
- **Replay_Verifier**: the new Desk_Server endpoint `GET /api/verify?page=` that decides from stored Entries and Events whether a Replay_Session passed and returns a Verification_Result. It runs in the Desk_Server; the Scene_Client never decides success itself.
- **Verification_Result**: the JSON object the Replay_Verifier returns: passed or failed, the result of each condition of Requirement 8 criterion 2, the measured counts, the Receipt, the Slip_Id and the Event_Ids used.
- **Scene_Client**: the browser front end in `bhoottrace/static/` (vanilla JavaScript, no build step).
- **Story_Director**: the Scene_Client module holding the narrative state machine and emitting Story_Events, independent of rendering.
- **Story_State**: one state of the Story_Director (Requirement 9).
- **Story_Event**: a named narrative event with required backend evidence (Table 3).
- **Renderer_3D**: the Three.js/WebGL presentation of the reception room.
- **Camera_Director**: the part of the Renderer_3D that moves the camera between Camera_Anchors.
- **Camera_Anchor**: a predefined camera position and target (§15).
- **Lighting_State**: State A "The Unknown", State B "The Haunting" or State C "The Restoration" (§14).
- **Audio_Director**: the Scene_Client part that plays ambience, object sounds, dialogue and cues through the Web Audio API, extending `sound.js`.
- **Guide**: the Scene_Client part that shows Objectives and Hints.
- **Objective**: the short current-goal text for a Story_State (Table 2).
- **Hint**: stronger guidance shown after player inactivity.
- **Investigator**: the previous investigator, heard through recordings and read through notes.
- **Script_Line**: a dialogue line or on-screen text with an ID in Table 1.
- **Subtitle**: on-screen text of a dialogue Script_Line.
- **Caption**: on-screen text describing a narratively meaningful sound or its absence.
- **Bhoot_Vision**: the antique brass lens that reveals the technical layer of the room (§6, §21).
- **Apparition**: the human-shaped spectral 3D figure that represents a confirmed Duplicate_Registration.
- **Room_Token**: a room key placed on the desk when a Check_In reply arrives, showing that reply's Receipt.
- **Clear_Bell**: the clear brass bell cue (visible bell strike, sound and Caption), reserved for the verified repair.
- **Muffled_Bell**: a dampened, detuned bell cue (visible short strike, sound and Caption). It is a true acknowledgement of the wrong operation: the Unsafe_Retry's HTTP 200 reply.
- **Held_Bell**: the bell's striker raised and held without ringing, shown between the Safe_Retry's HTTP 200 reply and the Verification_Result.
- **Bell_Line**: the wire that carries the bell's signal from the back office to the reception bell. In the story the storm breaks it; technically it stands for the network path of the acknowledgement.
- **Intentional_Silence**: the Scene 3 beat in which the expected bell does not ring and the ambience drops (Requirement 36).
- **Missing_Key**: the empty hook on the key rack, visible from the opening. The Room_Token for the Unsafe_Retry's reply is the key of that hook.
- **Telephone_Recording**, **Guestbook_Warning**, **Carbon_Annotation**, **Lens_Note**, **Lens_Engravings**, **Annotated_Slip**, **Bell_Recording**: the physical media the Investigator left behind (§07), defined in Table 5.
- **Hero_Object**: the guestbook, registration slip, bell, telephone, lens, mirror and oil lamp (§31).
- **Signature_Moment**: one of the six moments in Table 6, each with a visual, audio, narrative and technical trigger.
- **Tension_Level**: an integer from 0 (calm) to 3 (peak dread) that the design assigns to each Story_State.
- **Speech_Estimate**: the planned duration of a dialogue Script_Line: its word count divided by 2.5 words per second, plus 0.4 seconds per sentence break inside the line.
- **Timing_Run**: a scripted headless-browser playthrough that chooses each prompted option 1.5 seconds after it becomes available and records the time of every Story_State entry.
- **Identity_Frame**: the HTML title view (T-01, T-02, T-03) over an atmospheric backdrop, shown from the HTML document before any script runs.
- **Build_Check**: an experience-quality measure that the Test_Suite or an agent can verify from the build.
- **Pilot_Playtest**: a real playtest with five people who did not work on BhootTrace, using the questions of Requirement 59. Its results are recorded only from sessions that took place.
- **Accessible_Layer**: the HTML controls, live region, Subtitles and Captions that mirror every canvas interaction.
- **Fallback_Scene**: the non-WebGL presentation built from the Accessible_Layer and the existing 2D scene, labelled as not real-time 3D.
- **Graphics_Preset**: LOW, BALANCED or HIGH (§29).
- **Reduced_Motion**: the in-app setting, also set by `prefers-reduced-motion: reduce`, that replaces movement with cuts or short fades.
- **Reduced_Effects**: the setting that turns off flashes, flicker, distortion and particle bursts while keeping meaning.
- **Case_Report**: the end-screen summary built from measured values.
- **Asset_Manifest**: the file listing every third-party, generated or recorded asset with licence data (§31).
- **Test_Suite**: the backend unittest/Hypothesis tests, the Story_Director tests and the headless-browser checks.
- **QA_Report**: the record of test runs and measurements that actually happened, with dates and conditions.
- **Reference_Machine**: the owner's development Mac running current desktop Chrome; the stated condition for desktop measurements.
- **Deployment**: the publicly hosted instance of BhootTrace plus its setup documentation.
- **Project_Repository**: the workspace source tree, including `.kiro/`, `docs/` and `bhoottrace/`.
- **Submission**: the Devpost entry and its required materials.
- **Spoken_Line**: an Investigator Script_Line that Table 8 marks as Spoken: heard on the mandatory path as its recording, or as the Placeholder_Bed until a recording exists, together with its Subtitle.
- **Written_Line**: an Investigator Script_Line that Table 8 marks as Written: shown as handwriting in 3D on its Table 5 medium, with the same text as a Subtitle, in the Accessible_Layer and in the live region, and not spoken on the mandatory path.
- **Reading_Estimate**: the planned minimum display time of a Written_Line: its word count divided by 4 words per second, plus 1 second to find the text.
- **Placeholder_Bed**: a procedural sound bed with no words (for example filtered telephone-line hiss with an unintelligible murmur envelope), lasting a Spoken_Line's Speech_Estimate and played through that line's medium treatment while no recording of the line is listed in the Asset_Manifest.
- **Cue_Sheet**: the design table that lists every audio cue (Requirement 36 criterion 16).
- **Recording_Guide**: the design's instructions for the owner's recording of the Spoken_Lines (Requirement 36 criterion 17).
- **Original_Receipt**: the Receipt of the Replay_Session's first Entry, taken from the `entry-created` Event in the Trace_Reader read that confirmed the Replay_Session's ACKNOWLEDGEMENT_LOST.
- **Verified_Ending**: the Clear_Bell, the Bell_Recording (D-11, D-12), the exorcism and dissolution (SM-5), the dawn (clock past 12:00, Lighting_State C, storm fading) and T-19 CASE SOLVED.
- **Realism_Floor**: the minimum visual quality that Requirement 60 sets for the Renderer_3D at every Graphics_Preset.
- **Reference_Dimensions**: the real-world sizes in Table 10.
- **External_Asset**: a texture set or 3D model that the project did not create, used under a licence recorded in the Asset_Manifest. A texture set (colour, roughness and normal maps of one material) counts as one External_Asset. Vendored libraries such as Three.js are not External_Assets.
- **Static_Host**: a free static hosting origin (for example a CDN-backed static site) that serves the Scene_Client's files without starting or waiting for the Desk_Server process, so it does not cold-start.
- **Health_Check**: the new Desk_Server endpoint `GET /api/health`, which reports whether the Desk_Server and the Ledger are ready.
- **Connection_Status**: the Scene_Client's in-world cue and plain text showing that the Desk_Server is not yet ready (Requirement 62).
- **Scenario_Request**: a Check_In, Slip_Issuer, Carbon_Reader, Trace_Reader or Replay_Verifier request that the Scene_Client marks as belonging to a Scenario_Session. The design sets the marking mechanism. Requests without the mark keep the baseline behaviour of Requirement 3 criterion 9.
- **Kiro_Usage_Log**: the dated record of real moments when a spec, hook, steering rule or property-based test changed a decision or caught a defect (Requirement 50).

### Table 1: Script_Lines (verbatim from §10 and §22)

| ID | Kind | Text |
|---|---|---|
| T-01 | Title | BHOOTTRACE |
| T-02 | Title | THE GUEST WHO NEVER LEFT |
| T-03 | Tagline | One guest. Two signatures. Something else checked in. |
| T-04 | Action | ENTER THE GUESTHOUSE |
| D-01 | Investigator | If the bell stays silent, look beneath your signature. Whatever you do, remember the original slip. |
| D-02 | Investigator | That's how the other guest found me. |
| T-05 | Note | LAST INVESTIGATION — INCOMPLETE / One guest arrived. Two remained. |
| T-06 | Desk card | Sign your slip. The bell confirms your arrival. |
| T-07 | Text | No confirmation received. |
| T-08 | Text | Did your check-in fail? |
| T-09 | Choice | TRY AGAIN WITH A NEW SLIP |
| T-10 | Choice | EXAMINE THE CARBON COPY |
| T-11 | Text | ONE ARRIVAL. TWO GUESTS. |
| D-03 | Investigator | The register isn't lying. Something made it remember you twice. |
| D-04 | Investigator | Good. Silence didn't mean the signature was lost. |
| T-12 | Choice | RECONSTRUCT THE PREVIOUS MISTAKE |
| D-05 | Investigator | Don't look at the ghost. Look at what created it. |
| T-13 | Action | ACTIVATE BHOOT VISION |
| T-14 | Labels | FIRST SLIP / DATABASE RECORD SAVED / CONFIRMATION LOST / NEW SLIP CREATED / SECOND RECORD SAVED / DUPLICATE MANIFESTATION |
| D-06 | Investigator | The first signature was never lost. Only its confirmation was. |
| D-07 | Investigator | The second slip didn't recover the first guest. It created another. |
| D-08 | Investigator | If the first confirmation disappears again, which slip should you use? |
| T-15 | Choice | CREATE ANOTHER SLIP |
| T-16 | Choice | REUSE THE ORIGINAL SLIP |
| D-09 | Investigator | A new slip tells the guesthouse this is a different operation. |
| D-10 | Investigator | Keep the identity of the original operation. |
| T-17 | Term | IDEMPOTENCY / Repeating the same intended operation should not produce unwanted additional effects. |
| T-18 | Text | RECONSTRUCTING THE INCIDENT WITH YOUR REPAIR |
| D-11 | Investigator | You didn't defeat a ghost. |
| D-12 | Investigator | You stopped the system from remembering you twice. |
| T-19 | Title | CASE SOLVED |
| T-20 | Tagline | Every ghost has a cause. Every bug leaves a trace. |
| T-21 | Learn text | Imagine booking a room online. The server saves your booking, but the confirmation disappears. If you create another booking instead of safely retrying the original operation, you may accidentally create a duplicate. |

### Table 2: Objectives (§19)

| ID | Story_State(s) | Objective |
|---|---|---|
| O-01 | WARNING (after the recording) | Find out what happened at the reception. |
| O-02 | CHECK_IN_READY | Sign the register to claim your room. |
| O-03 | RETRY_DECISION | Check whether your first signature was recorded. |
| O-04 | APPARITION_MANIFESTED | Discover what created the second guest. |
| O-05 | BHOOT_VISION_READY, REALITY_REVEAL | Use Bhoot Vision to see what the room is hiding. |
| O-06 | REPAIR_DECISION | Choose which slip should be used again. |
| O-07 | SAFE_REPLAY_PENDING, REPAIR_VERIFICATION_PENDING | Watch the same incident unfold with your repair. |
| O-08 | CASE_COMPLETE | Review what you discovered. |

Objectives for states not listed (for example CARBON_EVIDENCE, RECONSTRUCTION_READY, ERROR_RECOVERY) are defined in the design under the same rules.

### Table 3: Story_Event evidence and effects (§25)

| Story_Event | Required backend evidence | Effect |
|---|---|---|
| CHECK_IN_REQUESTED | A Check_In was sent | Slip signing animation |
| ACKNOWLEDGEMENT_LOST | An `after-writing` Check_In ended without a Desk_Server reply, and a Trace_Reader read shows `reply-withheld` for that Check_In (Requirement 6 criterion 5) | Bell_Line fails in the storm; bell stays silent; Intentional_Silence; T-07, T-08 |
| DATABASE_COMMITTED | A Carbon_Reader read returns the Entry, or a Trace_Reader read shows `entry-created` for the Slip_Id | Guestbook evidence becomes available |
| CARBON_EVIDENCE_REVEALED | A Carbon_Reader read succeeded and contains the Scenario_Session's first Entry | Carbon paper lifts; returned rows shown; Carbon_Annotation (D-04) |
| UNSAFE_RETRY_REQUESTED | A Check_In was sent with a second, Slip_Issuer-issued Slip_Id on the same Page_Id | Fresh slip animation |
| DUPLICATE_RECORD_CONFIRMED | The Unsafe_Retry got HTTP 200 with a Receipt different from the first Entry's Receipt, and a Carbon_Reader read shows two Entries with different Slip_Ids and the same guest name on the Page_Id | Muffled_Bell; Room_Token for the second Entry (the Missing_Key); both signatures; Guestbook_Warning (D-03); footsteps; Lighting_State B |
| APPARITION_MANIFESTED | DUPLICATE_RECORD_CONFIRMED was emitted in the same Scenario_Session | Apparition emerges at the mirror; T-11 |
| BHOOT_VISION_ACTIVATED | The player activated the lens, and Trace_Reader and Carbon_Reader reads of the duplicate Page_Id succeeded | Lens reveal (Requirement 18) |
| REPAIR_SELECTED | The player chose T-16 | Replay_Session prepared |
| SAFE_REPLAY_STARTED | The Replay_Session's first Check_In was sent on a new, Scenario_Issuer-issued Page_Id | Rewind visuals, T-18 |
| IDEMPOTENT_RETRY_CONFIRMED | The Safe_Retry got HTTP 200 with the Receipt of the Replay_Session's existing Entry | One Room_Token with the original Receipt; Held_Bell |
| REPAIR_VERIFICATION_PASSED | The Desk_Server's Replay_Verifier returned a passed Verification_Result whose Receipt equals the Safe_Retry's HTTP 200 Receipt | Exorcism (Requirement 20) |
| REPAIR_VERIFICATION_FAILED | The Replay_Verifier returned failed, its request failed, or its Receipt differs from the Safe_Retry's HTTP 200 Receipt | Haunting stays; Held_Bell settles without ringing; recovery offered |
| CASE_COMPLETED | REPAIR_VERIFICATION_PASSED was emitted | Case_Report |

### Table 4: Bhoot_Vision object mapping (§6, §21)

| Physical object | Technical equivalent | Actual state shown |
|---|---|---|
| First slip | Operation identifier and request attempt | First Slip_Id; its `check-in-received` Event_Id |
| Guestbook | Committed database records | Entry count and Receipts for the Page_Id |
| Bell and Bell_Line | Acknowledgement and the network path that carries it | Bell_Line broken, with `reply-withheld`, for the first attempt; Muffled_Bell, with `reply-sent` status 200 and the second Receipt, for the Unsafe_Retry |
| Second slip | Fresh operation identifier for the same Intended_Stay | Second Slip_Id |
| Missing_Key (shown with the second slip) | The acknowledgement of the second, distinct operation | Second Receipt from the HTTP 200 reply and its `reply-sent` Event |
| Apparition | Unintended duplicate registration | Second Entry's Slip_Id and Receipt |
| Carbon paper | Evidence of an earlier commit | Entries returned by the Carbon_Reader read |

The storm has no state of its own in Bhoot_Vision. It appears only through the Bell_Line, as the unreliable network.

### Table 5: Investigator line media (§07, §08)

Every Investigator line was written or recorded during the previous incident and is addressed to whoever signs next. Speech_Estimates use the Speech_Estimate rule.

| Script_Line | Medium | Becomes readable or audible | Speech_Estimate (s) |
|---|---|---|---|
| D-01, D-02 | Telephone_Recording: the previous investigator's recording, played by the telephone's recording mechanism | WARNING, after the telephone rings | 6.8, 2.8 |
| D-03 | Guestbook_Warning: handwriting inside the guestbook beside the line where a second entry for the same stay lands | DUPLICATE_CONFIRMED, when the second entry appears | 4.4 |
| D-04 | Carbon_Annotation: a note in the margin of the carbon sheet | CARBON_EVIDENCE, only for players who lift the carbon (branch 4B) | 3.6 |
| D-05 | Lens_Note: a paper tag tied to the Bhoot_Vision lens, face-down until this moment | BHOOT_VISION_READY | 4.4 |
| D-06, D-07 | Lens_Engravings: lines engraved on the lens's inner ring | REALITY_REVEAL, after the sixth T-14 label | 4.4, 4.8 |
| D-08, D-09, D-10 | Annotated_Slip: the investigator's own second slip from the previous incident, annotated in their hand, with no system identifier on it | REPAIR_DECISION for D-08; D-09 when the player chooses T-15; D-10 when the player chooses T-16 | 4.4, 4.4, 2.8 |
| D-11, D-12 | Bell_Recording: the last side of the recording mechanism, wired to the bell, which plays only after the bell rings clear | EXORCISM, after the Clear_Bell | 2.0 + 3.2 (5.6 with the break) |

Speaking every main-path line (branch 4A, correct repair: D-01, D-02, D-03, D-05, D-06, D-07, D-08, D-10, D-11, D-12) would take about 40.4 seconds. Table 8 limits mandatory spoken dialogue to about 24.4 seconds; the other lines stay in the media above as Written_Lines. The Speech_Estimate of a Written_Line applies only to its optional narration (Requirement 61).

### Table 6: Signature_Moments (P0 simplified version; higher fidelity in the P1/P2 requirements named)

| ID | Moment | Visual | Audio | Narrative | Technical trigger |
|---|---|---|---|---|---|
| SM-1 | Telephone warning | Telephone visibly rings; camera turns to it; note T-05 becomes legible | Mechanical ring; D-01, pause, D-02 | Telephone_Recording from the previous incident raises Q1 | Story_Director enters WARNING (no backend evidence; previous-incident artifact) |
| SM-2 | Unnatural silence | Pen stops; bell stays still; lamp dims; Bell_Line fails in the storm | Intentional_Silence; one wood creak; no bell, no buzzer | T-07, T-08 and the bell Caption raise Q2 | ACKNOWLEDGEMENT_LOST, from `reply-withheld` in a Trace_Reader read |
| SM-3 | Duplicate apparition | Both signatures, Missing_Key on the desk, Lighting_State B, Apparition emerging at the mirror over at least 1 s | Muffled_Bell; 2 or 3 positioned footsteps | D-03 then T-11 raise Q3 and Q4 | DUPLICATE_RECORD_CONFIRMED, then APPARITION_MANIFESTED |
| SM-4 | Bhoot Vision | Circular lens region showing the technical layer; objects revealed in Table 4 order; event paths; Bell_Line breaking | Lens activation sound and transition motif | D-05, T-14, D-06, D-07 answer Q1 to Q5 | BHOOT_VISION_ACTIVATED, from successful Trace_Reader and Carbon_Reader reads |
| SM-5 | Verified ghost dissolution | Apparition dissolves into particles toward the original slip or the lens over 2 to 6 s | Tension resolves; dissolution sound | Prevention in the replay, with the earlier duplicate still stored, answers Q6 | REPAIR_VERIFICATION_PASSED, from a passed Verification_Result |
| SM-6 | Final bell and dawn | Bell strikes visibly; clock past 12:00; Lighting_State C; storm fades | Clear_Bell; rain fades; morning ambience; D-11, D-12 | Bell_Recording closes D-01's warning; T-19, T-20 | EXORCISM, entered only from REPAIR_VERIFIED |

Higher fidelity: Requirements 34 and 37 (P1) and Requirement 35 (P2).

### Table 7: Question traceability (§09)

| ID | Question | Raised (Story_State, branch) | Answered (Story_State) | Requirements |
|---|---|---|---|---|
| Q1 | Why did the previous investigator warn me about the bell? | WARNING (D-01), both branches | REALITY_REVEAL (bell = acknowledgement, CONFIRMATION LOST, D-06); closed at EXORCISM (Clear_Bell, D-11, D-12) | 12, 18, 20, 21, 54 |
| Q2 | Why did the bell remain silent? | ACKNOWLEDGEMENT_LOST (SM-2), both branches | REALITY_REVEAL (Bell_Line broken with `reply-withheld` after DATABASE RECORD SAVED); Case_Report root cause | 14, 18, 21, 55 |
| Q3 | If I received no confirmation, why does my signature already exist? | 4A: DUPLICATE_CONFIRMED (first signature shown with the second). 4B: CARBON_EVIDENCE | 4B: CARBON_EVIDENCE (D-04). Both: REALITY_REVEAL (DATABASE RECORD SAVED before CONFIRMATION LOST, D-06) | 15, 16, 18 |
| Q4 | How did another version of me appear? | APPARITION_MANIFESTED (D-03, T-11), both branches | REALITY_REVEAL (NEW SLIP CREATED, SECOND RECORD SAVED, DUPLICATE MANIFESTATION, D-07) | 15, 16, 17, 18 |
| Q5 | What is Bhoot Vision revealing? | BHOOT_VISION_READY (D-05, T-13) | REALITY_REVEAL (each object's physical name, technical equivalent and actual state, Table 4) | 17, 18, 26 |
| Q6 | How can I prevent the other guest from appearing? | ROOT_CAUSE_DISCOVERED (D-07) and REPAIR_DECISION (D-08) | REPAIR_DECISION to CASE_COMPLETE (T-16, D-10, T-17, verified replay, SM-5, Case_Report) | 8, 19, 20, 21 |
| C1 | Why is a room key missing? | READY (empty hook in the opening composition) | DUPLICATE_CONFIRMED (the Missing_Key arrives with the second Receipt); REALITY_REVEAL (tagged as the second acknowledgement) | 15, 55 |
| C2 | What was "the other guest" that found the investigator? | WARNING (D-02) | REPAIR_DECISION (the Annotated_Slip is the investigator's own second slip: their duplicate registration) | 54 |
| C3 | Why remember the original slip? | WARNING (D-01) | REPAIR_DECISION (T-16, D-10) and the verified replay | 19, 54 |

### Table 8: Dialogue delivery on the mandatory path (Requirement 61)

Wording (Table 1) and media (Table 5) are unchanged. Spoken_Lines total 24.4 seconds by Speech_Estimate on branch 4A, branch 4B and the wrong-repair path, inside the 20 to 25 second budget. D-06 and D-07 keep the Lens_Engravings medium: the engraved text is legible on the lens and is heard in the investigator's voice reading it (Requirement 54 criterion 4).

| Script_Line | Table 5 medium | Delivery | Speech_Estimate (s) | Reading_Estimate (s) |
|---|---|---|---|---|
| D-01 | Telephone_Recording | Spoken | 6.8 | — |
| D-02 | Telephone_Recording | Spoken | 2.8 | — |
| D-03 | Guestbook_Warning | Written | — | 3.5 |
| D-04 | Carbon_Annotation (branch 4B only) | Written | — | 3.0 |
| D-05 | Lens_Note | Written | — | 3.5 |
| D-06 | Lens_Engravings | Spoken (voice reading the engraving) | 4.4 | — |
| D-07 | Lens_Engravings | Spoken (voice reading the engraving) | 4.8 | — |
| D-08 | Annotated_Slip | Written | — | 3.75 |
| D-09 | Annotated_Slip (wrong-repair path only) | Written | — | 3.75 |
| D-10 | Annotated_Slip | Written | — | 2.75 |
| D-11 | Bell_Recording | Spoken | 2.0 | — |
| D-12 | Bell_Recording | Spoken | 3.2, plus the 0.4 break after D-11 | — |

Branch 4A Written_Line holds (D-03, D-05, D-08, D-10) add up to about 13.5 seconds, most of which overlaps animations, camera settles or choice waits.

### Table 9: Discovery chain (extends Table 7)

Each discovery is first carried by objects, environment, silence, sound or camera composition; text supports the discovery and never replaces the carrier.

| ID | Story_State(s), branch | What the player discovers | Non-verbal carrier | Text support | Interaction it motivates |
|---|---|---|---|---|---|
| DC-1 | READY | The night is wrong: 11:59 PM on 31 October, a storm, an empty chair, a key missing | Opening composition: slow camera move toward the desk, clock, rain on the window, lit oil lamp, empty chair, empty hook, Halloween lantern | T-01, T-02, T-03 | Activate T-04 |
| DC-2 | WARNING | Someone investigated this desk before and warns about the bell and the original slip | Telephone rings and shakes; camera turns to it; note T-05 becomes legible beside it | D-01, D-02 (Spoken), T-05 | Sign the register while listening for the bell |
| DC-3 | CHECK_IN_READY | Signing should be answered by the bell | Registration slip highlighted; desk card T-06 and the bell in the same framing | T-06, O-02 | Select the registration slip |
| DC-4 | ACKNOWLEDGEMENT_LOST, RETRY_DECISION | The bell did not answer | Pen stops; bell stays still; Bell_Line fails in the storm; lamp dims; rain drops away; one wood creak; camera holds on the bell | T-07, T-08, bell Caption | Choose the new slip (T-09) or lift the carbon (T-10) |
| DC-5A | DUPLICATE_CONFIRMED, APPARITION_MANIFESTED (4A, and the 4B reconstruction) | The register now holds two of me | Muffled_Bell; the Missing_Key drops onto the desk with the second Receipt; two signatures; Lighting_State B; footsteps behind the camera; camera turns to the mirror; Apparition emerges | D-03 (Written), T-11 | Turn to the lens, which starts to glow |
| DC-5B | CARBON_EVIDENCE, RECONSTRUCTION_READY (4B) | My first signature was saved although the bell stayed silent | Carbon sheet lifts and shows the first Entry's Slip_Id, Receipt and Saved_Time | D-04 (Written), T-12 label | Choose T-12; continues as DC-5A on the reconstruction |
| DC-6 | BHOOT_VISION_READY | The investigator left a tool for seeing what the room hides | Lens pulses faintly; Lens_Note turns face up | D-05 (Written), T-13 | Activate the lens |
| DC-7 | REALITY_REVEAL, ROOT_CAUSE_DISCOVERED | The real order: saved, confirmation lost, new slip, second record | Circular lens region; objects revealed in Table 4 order; event paths; Bell_Line breaking for the first attempt; Missing_Key tagged as the second Receipt | T-14, D-06, D-07 (Spoken) | Look to the slips on the desk |
| DC-8 | REPAIR_DECISION | "The other guest" was the investigator's own second slip | Annotated_Slip lies between the two choice slips, matching the new choice slip | D-08 (Written); D-09 on T-15 | Choose T-16 |
| DC-9 | SAFE_REPLAY_PENDING, REPAIR_VERIFICATION_PENDING | Reusing the original slip keeps one guest even when the line fails again | Desk rewinds; storm and Bell_Line fail again; one Room_Token with the Original_Receipt; Held_Bell; Apparition still waits at the mirror | D-10 (Written), T-17, T-18 | None: the player watches the Held_Bell for the verdict |
| DC-10 | EXORCISM, CASE_COMPLETE | The repair is verified and the duplicate stays in history | Apparition dissolves toward the original slip or the lens; Clear_Bell; clock past 12:00; dawn; the hook stays empty | D-11, D-12 (Spoken), T-19, T-20 | Read the Case_Report, replay or learn more |

### Table 10: Reference_Dimensions for the Realism_Floor (Requirement 60)

Sizes are real-world references for the Kerala heritage guesthouse. Tolerance is ±15% on each stated dimension unless the table says otherwise.

| Object | Reference dimensions | Tolerance |
|---|---|---|
| Room | 7 m wide, 6 m deep, 3.5 m tall (Requirement 28 criterion 1) | ±5% |
| Reception desk | Top surface 1.0 m above the floor; about 2.4 m wide and 0.8 m deep | Height ±3 cm; width and depth ±15% |
| Guestbook (Hero_Object) | Open spread about 30 × 22 cm; about 3 cm thick when closed | ±15% |
| Registration slip (Hero_Object) | About 15 × 10 cm; modelled paper thickness 0.3 to 1 mm | Size ±15%; thickness as stated |
| Carbon sheet | Same outline as the registration slip | ±15% |
| Brass bell (Hero_Object) | About 9 cm diameter at the base; about 7 cm tall with the striker | ±15% |
| Antique telephone (Hero_Object) | Candlestick type, about 30 cm tall; base about 11 cm diameter | ±15% |
| Bhoot_Vision lens (Hero_Object) | Glass about 7 cm diameter in a brass ring; about 18 cm long with the handle | ±15% |
| Carved mirror (Hero_Object) | Glass about 50 × 80 cm in a carved frame about 8 cm wide; centre about 1.6 m above the floor | ±15% |
| Oil lamp (Hero_Object) | Hanging lamp about 30 cm tall including the glass chimney | ±15% |
| Fountain pen | About 14 cm long and 1.2 cm in diameter | ±15% |
| Room key with tag | Key about 8 cm long; tag about 5 cm | ±15% |
| Reception chair | Seat about 45 cm above the floor; top of the back about 95 cm | ±15% |

## Requirements

### Existing system reuse

### Requirement 1: Preserve the backend foundation

**Priority:** P0

**User Story:** As the project owner, I want the working check-in backend kept intact, so that the new experience runs on verified behaviour instead of a rewrite.

#### Acceptance Criteria

1. THE Desk_Server SHALL keep the existing Check_In outcomes: a Check_In whose Page_Id, Slip_Id and guest name match an Entry reuses that Entry; a Check_In whose Page_Id and Slip_Id match an Entry with a different guest name receives HTTP 409 and leaves every Entry unchanged; a Check_In with a Slip_Id not yet used on its Page_Id creates one new Entry, subject to Requirement 4 criterion 7 on issued Page_Ids.
2. THE Ledger SHALL keep the `stays` schema, the UNIQUE (page, slip) constraint, WAL mode, and the single transaction that writes the `check-in-received` Event, the Entry and the outcome Event.
3. WHEN the Ledger opens a database that already holds Entries or Events, THE Ledger SHALL apply only additive schema changes and keep every existing Entry and Event unchanged.
4. THE Desk_Server SHALL keep the existing input validation (body of 1 to 8192 bytes, a JSON object, page, slip and guest strings of 1 to 150 characters, a Fault from the allowed set), path-safe static serving, JSON error bodies, `Cache-Control: no-store` on API responses, and the per-request error guard.
5. THE Desk_Server SHALL run with the Python standard library only.
6. THE Project_Repository SHALL keep `guestbook.py` unchanged as the behaviour reference, passing `python guestbook.py --verify`.

### Requirement 2: Extend, refactor and replace existing components deliberately

**Priority:** P0

**User Story:** As the project owner, I want every existing part classified as preserve, extend, refactor or replace, so that working functionality survives the redesign (§05).

#### Acceptance Criteria

1. THE Project_Repository SHALL extend, keeping existing behaviour: the Event_Log (Trace_Reader and tests), static serving, `sound.js` (base of the Audio_Director), `browser_check/check_scene.mjs` (new flows), and the trace helpers in `tests/support.py`.
2. THE Scene_Client SHALL replace the client-side random Page_Id generator with Scenario_Issuer Page_Ids (Requirement 3), and SHALL carry these `scene.js` behaviours into the Story_Director and Accessible_Layer: guest-name normalisation (trim, at most 80 characters, default "Kiro"), textContent-only rendering of stored or typed values, the clear-then-set live region, focus moving to the first control of each new step, and Reduced_Motion handling.
3. THE Scene_Client SHALL replace the hard-coded Slip_Ids K-07 and K-08 with Slip_Ids that satisfy Requirement 4.
4. THE Scene_Client SHALL replace the `signFreshSlip` placeholder with the Unsafe_Retry of Requirement 15.
5. THE Scene_Client SHALL use the Renderer_3D as the primary presentation and keep the 2D CSS/SVG desk only as a reuse source for the Fallback_Scene.
6. THE Test_Suite SHALL keep or port every baseline browser check whose behaviour this specification retains, and SHALL record a reason beside each check retired with the replaced 2D visuals.
7. WHERE the Renderer_3D needs file types or sub-folders that static serving does not yet support, THE Desk_Server SHALL serve the new files only through an allow-list of suffixes and folders that rejects path traversal and hidden files.

### Backend correctness

### Requirement 3: Scenario sessions and isolation

**Priority:** P0

**User Story:** As a player, I want each scenario to run on its own records, so that a reconstruction or replay cannot change my original investigation or another player's data.

#### Acceptance Criteria

1. WHEN a Scenario_Session starts, THE Scene_Client SHALL obtain a new Page_Id from the Scenario_Issuer, naming the session kind.
2. THE Scene_Client SHALL run the Incident_Session, the Reconstruction_Session and the Replay_Session on three different Page_Ids.
3. WHILE a Reconstruction_Session or Replay_Session runs, THE Scene_Client SHALL send Check_Ins only on that session's Page_Id, leaving the Incident_Session's Entries and Events unchanged.
4. THE Carbon_Reader, the Trace_Reader and the Replay_Verifier SHALL return or use only Entries and Events whose Page_Id equals the requested Page_Id.
5. WHEN the player chooses to replay the investigation or reloads the page, THE Scene_Client SHALL start a new playthrough with new Page_Ids, leaving earlier Entries and Events in the Ledger unchanged.
6. THE Desk_Server SHALL offer only create and read operations on Entries, Events, Scenario_Sessions and issued Slip_Ids.
7. WHEN the Scenario_Issuer receives a valid request naming the kind `incident`, `reconstruction` or `replay`, THE Desk_Server SHALL create a random version-4 UUID Page_Id, store it with its kind and creation time through an additive schema change, and return the Page_Id and kind.
8. IF a Scenario_Issuer request names another kind, or breaks the body rules of Requirement 1 criterion 4, THEN THE Desk_Server SHALL reply HTTP 400 with a JSON error and store nothing.
9. THE Desk_Server SHALL keep the baseline Check_In, Carbon_Reader and Trace_Reader behaviour for Unissued_Page_Ids, so that the baseline tests and the reference stay valid, and THE Scene_Client SHALL use only Scenario_Issuer Page_Ids.

### Requirement 4: System-produced identifiers

**Priority:** P0

**User Story:** As a player, I want every slip number, receipt and saved time I see to be real, so that the evidence in the story is the actual system state (§24).

#### Acceptance Criteria

1. THE Scene_Client SHALL display a Slip_Id, Receipt, Saved_Time or Event_Id only after the Desk_Server returned that value in a response or read for the same Page_Id.
2. THE Desk_Server SHALL issue every Slip_Id used in a Scenario_Session through the Slip_Issuer. A Slip_Id is unique within its Page_Id and names one intended operation.
3. WHILE the Desk_Server has not yet returned a slip's Slip_Id, THE Renderer_3D SHALL show that slip's identifier area blank or obscured.
4. WHEN the Scene_Client needs a Slip_Id for a first Check_In or an Unsafe_Retry, THE Scene_Client SHALL request a new Slip_Id from the Slip_Issuer for that Page_Id; a Safe_Retry SHALL reuse the Slip_Id already issued.
5. WHEN the Slip_Issuer receives a request naming an issued Page_Id, THE Desk_Server SHALL store and return a Slip_Id of at most 12 characters that differs from every Slip_Id already issued on that Page_Id.
6. IF a Slip_Issuer request names an Unissued_Page_Id or breaks the body rules of Requirement 1 criterion 4, THEN THE Desk_Server SHALL reply HTTP 400 with a JSON error and store nothing.
7. IF a Check_In names an issued Page_Id with a Slip_Id that was not issued for that Page_Id, THEN THE Desk_Server SHALL reply HTTP 400 with a JSON error and record no Entry and no Event.
8. FOR ALL sequences of Slip_Issuer requests on one Page_Id, THE Desk_Server SHALL return pairwise distinct Slip_Ids (uniqueness property).

### Requirement 5: Idempotent reuse, conflicts and distinct operations

**Priority:** P0

**User Story:** As a learner, I want the server to recognise a repeated operation and keep distinct operations separate, so that the lesson shows real idempotency instead of name-based guessing.

#### Acceptance Criteria

1. FOR ALL sequences of one or more Check_Ins with the same Page_Id, Slip_Id and guest name and any mix of Faults, THE Ledger SHALL hold exactly one Entry for that Page_Id and Slip_Id, and every HTTP 200 reply SHALL carry that Entry's Receipt (idempotence property).
2. WHEN up to 10 identical Check_Ins arrive concurrently, THE Ledger SHALL hold exactly one Entry for their Page_Id and Slip_Id.
3. FOR ALL sets of distinct Slip_Ids sent on one Page_Id, including Check_Ins that share a guest name, THE Ledger SHALL hold exactly one Entry per distinct Slip_Id (no collapsing of distinct operations).
4. THE Desk_Server SHALL identify an operation by Page_Id and Slip_Id, and SHALL keep Entries that share a guest name but differ in Slip_Id as separate Entries.
5. IF a Check_In reuses a Slip_Id on a Page_Id with a different guest name, THEN THE Desk_Server SHALL reply HTTP 409 with a JSON error, record a `conflict-rejected` Event, and leave every Entry unchanged.
6. IF the Scene_Client receives HTTP 409 during a Scenario_Session, THEN THE Story_Director SHALL enter ERROR_RECOVERY and show the Desk_Server's error message.

### Requirement 6: Educational fault injection

**Priority:** P0

**User Story:** As a learner, I want the lost confirmation to be a deliberate, recorded fault, so that a real network failure is never presented as part of the story.

#### Acceptance Criteria

1. THE Desk_Server SHALL accept exactly the Faults `send-receipt` and `after-writing`, and SHALL reject any other Fault value with HTTP 400 and no Ledger change.
2. WHEN a Check_In with Fault `after-writing` is accepted, THE Desk_Server SHALL commit the Check_In outcome, record a `reply-withheld` Event, and close the connection without sending response bytes.
3. WHEN a Check_In with Fault `send-receipt` is accepted, THE Desk_Server SHALL reply with the Entry and record a `reply-sent` Event with the HTTP status.
4. THE Scene_Client SHALL send Fault `after-writing` only on the first Check_In of each Scenario_Session, and Fault `send-receipt` on every retry.
5. WHEN an `after-writing` Check_In ends without a Desk_Server reply, THE Story_Director SHALL read the Trace_Reader for that Page_Id and emit ACKNOWLEDGEMENT_LOST only when the read shows, for that Check_In's Slip_Id, a `check-in-received` Event with Fault `after-writing`, its `entry-created` or `entry-reused` outcome Event, and a `reply-withheld` Event carrying that Request_Ref.
6. THE Story_Director SHALL treat both a rejected fetch and a response the Desk_Server did not send (for example a hosting proxy's gateway error page) as "ended without a Desk_Server reply", and SHALL confirm either case through criterion 5.
7. IF the Trace_Reader read shows no `reply-withheld` Event for that Check_In, or the read fails, THEN THE Story_Director SHALL enter ERROR_RECOVERY instead of ACKNOWLEDGEMENT_LOST.
8. THE Story_Director SHALL treat a dropped connection, timeout or gateway error on its own as an unexplained failure, and SHALL accept only the Desk_Server's `reply-withheld` Event as evidence of the controlled Lost_Acknowledgement.
9. IF a `send-receipt` Check_In ends without a Desk_Server reply, THEN THE Story_Director SHALL enter ERROR_RECOVERY as an uncertain write, even when a later read shows the Entry, and SHALL emit no Table 3 effect for that Check_In.

### Requirement 7: Event_Log and Trace_Reader

**Priority:** P0

**User Story:** As a player using Bhoot Vision, I want the real order of request, commit and reply events, so that the revealed causal chain is the actual history of my scenario.

#### Acceptance Criteria

1. WHEN a `GET /api/trace` request names exactly one Page_Id of 1 to 150 characters, THE Trace_Reader SHALL return HTTP 200 with a JSON list of that Page_Id's Events in ascending Event_Id order.
2. IF the page parameter is missing, repeated, empty or longer than 150 characters, THEN THE Trace_Reader SHALL return HTTP 400 with a JSON error.
3. THE Trace_Reader SHALL read through a read-only connection, add no Event or Entry, and send `Cache-Control: no-store`.
4. WHEN a Check_In passes validation, THE Ledger SHALL record one `check-in-received` Event and, in the same transaction, exactly one `entry-created`, `entry-reused` or `conflict-rejected` Event whose Request_Ref is that `check-in-received` Event's Event_Id.
5. THE Desk_Server SHALL record at most one reply Event (`reply-sent`, `reply-withheld` or `reply-failed`) per `check-in-received` Event, carrying that Check_In's Request_Ref and Slip_Id.
6. IF a Check_In fails validation, THEN THE Desk_Server SHALL record no Event and no Entry.
7. WHEN a Carbon_Reader read succeeds, THE Desk_Server SHALL record one `carbon-read` Event holding the returned Entry count.
8. WHEN the Ledger opens a database created before the Event_Log existed, THE Ledger SHALL add the `events` table and keep every existing Entry.

### Requirement 8: Repair verification from stored state

**Priority:** P0

**User Story:** As a player, I want the ending to depend on a real check of the replay's stored records, so that the exorcism represents verified prevention and not a scripted reward.

#### Acceptance Criteria

1. WHEN both Request_Attempts of the Replay_Session have completed, THE Scene_Client SHALL request the Replay_Verifier for the Replay_Session's Page_Id, and THE Replay_Verifier SHALL read that Page_Id's Entries and Events through a read-only connection.
2. THE Replay_Verifier SHALL return passed only when all of these hold for the Page_Id: (a) the Page_Id was issued as a Replay_Session, and exactly two `check-in-received` Events exist, both carrying the original Slip_Id and the same guest name, the first with Fault `after-writing` (the second attempt reused the original identifier); (b) the first attempt's outcome Event is `entry-created` and the second's is `entry-reused`, both with the same Receipt (the first operation was committed and the server recognised it); (c) a `reply-withheld` Event carries the first attempt's Request_Ref (the acknowledgement was withheld on purpose), and a `reply-sent` Event with status 200 and that Receipt carries the second attempt's Request_Ref (a real reply was sent); (d) exactly one Entry exists for the Page_Id, carrying the original Slip_Id and that Receipt; (e) the Receipt of criterion (b) equals the Receipt of that Entry.
3. IF any condition of criterion 2 fails, or the read fails, THEN THE Replay_Verifier SHALL return failed and name each failing condition.
4. THE Replay_Verifier SHALL return a Verification_Result reporting the measured counts it used (Request_Attempts, distinct Slip_Ids as logical operations, Entries), the Receipt, the Slip_Id and the Event_Ids, for the Case_Report.
5. FOR ALL Event and Entry sets that break any single condition of criterion 2 (for example two Entries, a missing `reply-withheld` Event, or a mismatched Receipt), THE Replay_Verifier SHALL return failed.
6. THE Story_Director SHALL enter REPAIR_VERIFIED only when the Verification_Result is passed and its Receipt equals the Receipt in the Safe_Retry's HTTP 200 reply; choosing T-16 SHALL lead only to the Replay_Session.
7. THE Scene_Client SHALL take every verification count, Receipt and outcome it displays from the Verification_Result, and never from counters kept in the Scene_Client.
8. IF the second attempt's reply Event is missing at the first read, THEN THE Replay_Verifier SHALL read the Event_Log again at least once within 2 seconds before reporting condition (c) failed, because `reply-sent` is recorded after the reply bytes are sent.
9. THE Replay_Verifier SHALL add no Entry and no Event, send `Cache-Control: no-store`, and reply HTTP 400 with a JSON error when the page parameter breaks the rules of Requirement 7 criterion 2.

### Narrative state machine and event contract

### Requirement 9: Narrative state machine

**Priority:** P0

**User Story:** As the project owner, I want an explicit state machine that is testable without 3D, so that the story stays correct when requests are slow, audio is muted, animations are skipped or graphics are reduced (§23).

#### Acceptance Criteria

1. THE Story_Director SHALL implement the Story_States LOADING, READY, ARRIVAL, WARNING, CHECK_IN_READY, CHECK_IN_PENDING, ACKNOWLEDGEMENT_LOST, RETRY_DECISION, CARBON_EVIDENCE, RECONSTRUCTION_READY, UNSAFE_RETRY_PENDING, DUPLICATE_CONFIRMED, APPARITION_MANIFESTED, BHOOT_VISION_READY, REALITY_REVEAL, ROOT_CAUSE_DISCOVERED, REPAIR_DECISION, SAFE_REPLAY_PENDING, REPAIR_VERIFICATION_PENDING, REPAIR_VERIFIED, EXORCISM, CASE_COMPLETE and ERROR_RECOVERY, or an adapted set with a documented mapping to these names.
2. THE Story_Director SHALL hold, for each Story_State, a definition of entry condition, Objective, available interactions, Camera_Anchor, Lighting_State, Tension_Level, audio behaviour, Script_Lines, backend prerequisite, exit condition, error recovery and Accessible_Layer behaviour.
3. THE Story_Director SHALL run without WebGL, Web Audio or DOM rendering, so that the Test_Suite can drive every transition in Node.
4. THE Story_Director SHALL emit the Story_Events of Table 3 only on the evidence listed there, and SHALL use timers only for visual pacing, Hint escalation and request timeouts.
5. IF the Story_Director receives an event that the current Story_State does not accept, THEN THE Story_Director SHALL keep the current Story_State and send no request.
6. WHEN backend evidence arrives before the related animation finishes, THE Story_Director SHALL hold the next Story_State until the animation finishes or is skipped.
7. WHEN an animation finishes before its backend evidence arrives, THE Scene_Client SHALL show a waiting presentation until the evidence arrives or the request times out.
8. WHILE Reduced_Motion is active, audio is muted, animations are skipped or the Graphics_Preset is LOW, THE Story_Director SHALL pass through the same Story_States and send the same requests as with default settings.

### Requirement 10: Event-to-effect contract

**Priority:** P0

**User Story:** As a player, I want every supernatural effect to have a confirmed computational cause, so that the haunting is a faithful picture of the system (§25).

#### Acceptance Criteria

1. THE Scene_Client SHALL trigger each effect in Table 3 only after the Story_Director emits the matching Story_Event.
2. IF an HTTP error, network error, timeout or invalid response occurs, THEN THE Story_Director SHALL enter ERROR_RECOVERY and emit none of ACKNOWLEDGEMENT_LOST, DUPLICATE_RECORD_CONFIRMED, APPARITION_MANIFESTED, IDEMPOTENT_RETRY_CONFIRMED, REPAIR_VERIFICATION_PASSED or CASE_COMPLETED for that failure.
3. THE Story_Director SHALL record each emitted Story_Event with the backend values that justified that Story_Event (Page_Id, Slip_Id, Receipt, Event_Ids), readable by the Test_Suite and the extended evidence view.

### Narrative scenes (§10)

### Requirement 11: Scene 0, The Invitation

**Priority:** P0

**User Story:** As a judge, I want a live haunted room and one clear action within seconds, so that I understand the identity of the piece and can start at once.

#### Acceptance Criteria

1. WHEN the essential room assets have loaded, THE Renderer_3D SHALL replace the Identity_Frame backdrop with a live real-time 3D view of the reception room, with the camera moving slowly toward the desk, behind T-01, T-02 and T-03 (Requirement 38).
2. THE Scene_Client SHALL show the primary action T-04 and the secondary controls Sound, Reduced_Effects, Graphics_Preset and technical information, and no other navigation, feature cards, sign-in or mandatory name entry.
3. THE Audio_Director SHALL start audio only after the player activates T-04 or the Sound control.
4. WHEN the player activates T-04, THE Story_Director SHALL enter ARRIVAL.
5. WHERE the player opens the technical information control, THE Scene_Client SHALL show a panel of at most 80 words stating that the story runs on a real Python/SQLite backend, that one failure in the story is injected on purpose for teaching, that real network or server errors are shown as errors and never as part of the story, and that the piece is for students, beginner programmers and developers who build online bookings or payments, without naming the injected failure before Scene 3.
6. THE Renderer_3D SHALL show in the opening composition the clock at 11:59 PM with the date 31 October, the rain-covered window, the lit oil lamp, the empty reception chair, the Missing_Key hook and the Halloween lantern, so that the room raises a question before the player acts.

### Requirement 12: Scene 1, The Warning

**Priority:** P0

**User Story:** As a player, I want a short warning from the previous investigator, so that the bell and the slip feel important before anything happens.

#### Acceptance Criteria

1. WHEN the Story_Director enters ARRIVAL, THE Camera_Director SHALL move to the first-person desk view, after which THE Story_Director SHALL enter WARNING.
2. WHEN the Story_Director enters WARNING, THE Scene_Client SHALL ring the telephone (visible movement, sound and Caption) and let the telephone's recording mechanism play the Telephone_Recording: D-01, a pause, then D-02, with Subtitles, with no further player action required.
3. THE Scene_Client SHALL offer a control that skips the recording.
4. WHEN D-02 ends or is skipped, THE Renderer_3D SHALL show the note T-05 beside the telephone, and THE Guide SHALL show O-01.
5. WHEN the note is shown, THE Story_Director SHALL enter CHECK_IN_READY.

### Requirement 13: Scene 2, Sign the Register

**Priority:** P0

**User Story:** As a player, I want to sign a real registration slip, so that my own action creates the record the story is about.

#### Acceptance Criteria

1. WHEN the Story_Director enters CHECK_IN_READY, THE Camera_Director SHALL frame the guestbook, slip, carbon paper, pen, bell, room keys, oil lamp and desk card T-06, THE Renderer_3D SHALL highlight the registration slip, and THE Guide SHALL show O-02.
2. THE Scene_Client SHALL offer an optional guest-name field prefilled with "Kiro" and normalised as in Requirement 2.
3. WHEN the player selects the registration slip, THE Story_Director SHALL enter CHECK_IN_PENDING, send the Incident_Session's first Check_In with Fault `after-writing`, and emit CHECK_IN_REQUESTED.
4. WHEN CHECK_IN_REQUESTED is emitted, THE Renderer_3D SHALL animate the slip sliding forward, the pen writing, and the guest name appearing in ink.
5. WHILE the Check_In has been pending for more than 1 second, THE Scene_Client SHALL show a short in-world waiting cue while rendering, audio and settings stay responsive.

### Requirement 14: Scene 3, The Silent Bell

**Priority:** P0

**User Story:** As a player, I want the expected confirmation to be missing, so that I have to decide for myself whether the check-in failed.

#### Acceptance Criteria

1. WHEN ACKNOWLEDGEMENT_LOST is emitted for the Incident_Session, THE Story_Director SHALL enter ACKNOWLEDGEMENT_LOST, THE Renderer_3D SHALL stop the pen, keep the bell still, show the Bell_Line failing in the storm (Requirement 55) and dim the oil-lamp light, THE Audio_Director SHALL start the Intentional_Silence, and THE Camera_Director SHALL focus on the bell.
2. WHEN the Story_Director enters ACKNOWLEDGEMENT_LOST, THE Scene_Client SHALL show T-07 with a Caption that no bell sounded, and T-08 after a pause of 1 to 3 seconds.
3. WHEN T-08 is shown, THE Story_Director SHALL enter RETRY_DECISION, THE Scene_Client SHALL offer T-09 on the new slip and T-10 on the carbon paper as physical targets with matching Accessible_Layer buttons, and THE Guide SHALL show O-03.
4. WHILE the Story_Director is in ACKNOWLEDGEMENT_LOST or RETRY_DECISION, THE Renderer_3D SHALL show no Apparition and no second signature.
5. THE Scene_Client SHALL present T-09 and T-10 without a backend explanation before the player chooses.

### Requirement 15: Scene 4A, The Unsafe Choice

**Priority:** P0

**User Story:** As a player who retries with a new slip, I want to see a second guest appear only because the register really holds two records, so that the horror is caused by my retry.

#### Acceptance Criteria

1. WHEN the player chooses T-09, THE Story_Director SHALL enter UNSAFE_RETRY_PENDING, obtain a new Slip_Id for the Incident_Session's Page_Id, emit UNSAFE_RETRY_REQUESTED, and send the Unsafe_Retry with the same guest name and Fault `send-receipt`.
2. WHEN UNSAFE_RETRY_REQUESTED is emitted, THE Renderer_3D SHALL move the first slip aside, present a fresh slip that shows the new Slip_Id once Requirement 4 allows, and animate a second signing.
3. WHEN DUPLICATE_RECORD_CONFIRMED is emitted, THE Story_Director SHALL enter DUPLICATE_CONFIRMED, THE Scene_Client SHALL ring the Muffled_Bell, and THE Renderer_3D SHALL drop the Missing_Key as the Room_Token for the second Entry showing the returned Receipt, show both signatures in the guestbook, distinguishable by Slip_Id and Receipt, reveal the Guestbook_Warning (D-03, with Subtitle) beside the second signature, and change to Lighting_State B.
4. WHEN the DUPLICATE_CONFIRMED presentation (including D-03 and the footsteps of Requirement 36) completes, THE Story_Director SHALL emit APPARITION_MANIFESTED and enter APPARITION_MANIFESTED, THE Camera_Director SHALL turn toward the mirror, and THE Renderer_3D SHALL let the Apparition emerge, partially obscured, over at least 1 second.
5. WHEN APPARITION_MANIFESTED is emitted, THE Scene_Client SHALL show T-11, and THE Guide SHALL show O-04.
6. THE Scene_Client SHALL represent the Unsafe_Retry's acknowledgement with the Muffled_Bell and the Room_Token, and reserve the Clear_Bell for Requirement 20.

### Requirement 16: Scene 4B, The Intelligent Choice and Reconstruction

**Priority:** P0

**User Story:** As a careful player who checks the carbon copy first, I want my reasoning rewarded and the mistake shown in a labelled reconstruction, so that I am never forced to act irrationally.

#### Acceptance Criteria

1. WHEN the player chooses T-10, THE Story_Director SHALL read the Carbon_Reader for the Incident_Session's Page_Id.
2. WHEN CARBON_EVIDENCE_REVEALED is emitted, THE Story_Director SHALL enter CARBON_EVIDENCE, THE Renderer_3D SHALL animate the carbon paper lifting and show the returned Entries with Slip_Id, Receipt and Saved_Time, and THE Scene_Client SHALL reveal the Carbon_Annotation (D-04) in the carbon sheet margin with its Subtitle.
3. IF the Carbon_Reader read returns no Entry with the Incident_Session's first Slip_Id and guest name, THEN THE Story_Director SHALL enter ERROR_RECOVERY.
4. WHEN D-04 ends, THE Story_Director SHALL enter RECONSTRUCTION_READY and offer T-12 with a one-line label stating that the reconstruction is a controlled replay on separate records.
5. WHEN the player chooses T-12, THE Story_Director SHALL start a Reconstruction_Session on a new Page_Id, send its first Check_In with Fault `after-writing`, require ACKNOWLEDGEMENT_LOST for that Page_Id, and then send an Unsafe_Retry with a new Slip_Id and Fault `send-receipt`.
6. WHEN DUPLICATE_RECORD_CONFIRMED is emitted for the Reconstruction_Session, THE Story_Director SHALL continue as in Requirement 15 criteria 3 to 5, with a visible label identifying the reconstruction on the guestbook evidence and the Apparition.
7. THE Scene_Client SHALL keep the Incident_Session's single-Entry result available for comparison in Bhoot_Vision and the Case_Report.

### Requirement 17: Scene 5, The Apparition and the Question

**Priority:** P0

**User Story:** As a player, I want the ghost linked to the second record, so that I move from fear to investigation.

#### Acceptance Criteria

1. WHILE the Story_Director is in APPARITION_MANIFESTED, THE Renderer_3D SHALL show both Entries of the duplicate Page_Id with their different Slip_Ids and the same guest name, and SHALL link the Apparition visually to the second Entry.
2. WHEN T-11 has been shown, THE Story_Director SHALL enter BHOOT_VISION_READY, and THE Scene_Client SHALL reveal the Lens_Note (D-05) with its Subtitle, highlight the Bhoot_Vision lens and show T-13.

### Requirement 18: Scene 6, Bhoot Vision

**Priority:** P0

**User Story:** As a player, I want a lens that shows the hidden computational layer of the room, so that I can see what really created the second guest.

#### Acceptance Criteria

1. WHEN the player activates the lens in BHOOT_VISION_READY, THE Story_Director SHALL read the Trace_Reader and the Carbon_Reader for the duplicate Page_Id and, when both reads succeed, emit BHOOT_VISION_ACTIVATED and enter REALITY_REVEAL.
2. WHILE Bhoot_Vision is active, THE Renderer_3D SHALL show a circular lens region in which room objects keep their shapes but render as a technical layer (for example wireframe or spectral emissive materials), and SHALL keep the physical room visible outside the region.
3. WHEN REALITY_REVEAL starts, THE Bhoot_Vision SHALL reveal the first slip, the guestbook, the bell, the second slip and the Apparition in that order, each with its physical name, its technical equivalent and its actual state from Table 4.
4. THE Bhoot_Vision SHALL draw event paths between the revealed objects and show the T-14 labels in Event_Id order, each label only when its source exists in the reads: FIRST SLIP from `check-in-received` for the first Slip_Id; DATABASE RECORD SAVED from `entry-created` for the first Slip_Id; CONFIRMATION LOST from `reply-withheld` for the first attempt; NEW SLIP CREATED from `check-in-received` for the second Slip_Id; SECOND RECORD SAVED from `entry-created` for the second Slip_Id; DUPLICATE MANIFESTATION from two Entries in the Carbon_Reader read.
5. IF a source for a T-14 label is missing from the reads, THEN THE Story_Director SHALL enter ERROR_RECOVERY, and THE Bhoot_Vision SHALL show only the labels whose sources exist.
6. WHEN all six labels have been shown, THE Scene_Client SHALL reveal the Lens_Engravings D-06 and then D-07 with Subtitles, and THE Story_Director SHALL enter ROOT_CAUSE_DISCOVERED.
7. THE Bhoot_Vision SHALL show short labels and values in the guided sequence, keeping raw JSON and SQL for the extended evidence view.
8. THE Bhoot_Vision SHALL run the essential reveal sequence automatically after activation, with no required manual inspection of each object.
9. WHERE the Graphics_Preset is LOW or the lens shader is unavailable, THE Bhoot_Vision SHALL use a lower-cost representation (selective material change plus readable annotations) with the same objects, order, labels and values.
10. WHEN the bell is revealed, THE Bhoot_Vision SHALL show the acknowledgement path along the Bell_Line breaking for the attempt with `reply-withheld` and arriving intact at the Muffled_Bell for the attempt with `reply-sent`, with the Missing_Key tagged as the second Receipt (Table 4).
11. THE Bhoot_Vision SHALL draw only Events and Entries present in the reads, and SHALL show a missing source as missing, never as an inferred or placeholder Event.

### Requirement 19: Scene 7, The Repair

**Priority:** P0

**User Story:** As a player, I want to choose the repair and watch it run for real, so that the ending depends on what the system actually does.

#### Acceptance Criteria

1. WHEN the Story_Director enters REPAIR_DECISION after ROOT_CAUSE_DISCOVERED, THE Scene_Client SHALL present two physical slips with choices T-15 and T-16 beside the Annotated_Slip, reveal D-08 on the Annotated_Slip with its Subtitle, and THE Guide SHALL show O-06.
2. WHEN the player chooses T-15, THE Scene_Client SHALL show a visual warning and reveal D-09 on the Annotated_Slip with its Subtitle, send no request, and keep REPAIR_DECISION with both choices available.
3. WHEN the player chooses T-16, THE Story_Director SHALL emit REPAIR_SELECTED, and THE Scene_Client SHALL reveal D-10 on the Annotated_Slip with its Subtitle and show T-17.
4. WHEN T-17 has been shown, THE Scene_Client SHALL show T-18, THE Story_Director SHALL start a Replay_Session on a new Page_Id and enter SAFE_REPLAY_PENDING, and THE Guide SHALL show O-07.
5. WHILE the Story_Director is in SAFE_REPLAY_PENDING, THE Renderer_3D SHALL show the rewind of the desk (slips returning, a fresh guestbook page labelled as the repaired replay) with the earlier duplicate Entries presented as still stored, and SHALL keep the Apparition visible and Lighting_State B until EXORCISM (Requirement 29).
6. WHILE the Story_Director is in SAFE_REPLAY_PENDING, THE Story_Director SHALL send the Replay_Session's first Check_In with Fault `after-writing` on a Slip_Issuer Slip_Id and emit SAFE_REPLAY_STARTED, require ACKNOWLEDGEMENT_LOST for that Page_Id (shown again as the Bell_Line failing in the storm), and then send the Safe_Retry with the same Slip_Id, the same guest name and Fault `send-receipt`.
7. WHEN IDEMPOTENT_RETRY_CONFIRMED is emitted, THE Story_Director SHALL enter REPAIR_VERIFICATION_PENDING and request the Replay_Verifier, and THE Renderer_3D SHALL show one Room_Token carrying the original Receipt and the Held_Bell.
8. WHEN the Replay_Verifier returns passed, THE Story_Director SHALL emit REPAIR_VERIFICATION_PASSED and enter REPAIR_VERIFIED, and THE Scene_Client SHALL show the measured request attempts, logical operations and persisted registrations with the Receipt.
9. IF the Replay_Verifier returns failed, THEN THE Story_Director SHALL emit REPAIR_VERIFICATION_FAILED and keep the Apparition and Lighting_State B, THE Renderer_3D SHALL let the Held_Bell settle without ringing, and THE Scene_Client SHALL show the failing condition in plain language and offer to rerun the Replay_Session on a new Page_Id.

### Requirement 20: Scene 8, The Verified Exorcism

**Priority:** P0

**User Story:** As a player, I want the ghost to fade only after the repair is verified, so that the ending feels earned.

#### Acceptance Criteria

1. WHEN REPAIR_VERIFIED completes, THE Story_Director SHALL enter EXORCISM.
2. WHEN the Story_Director enters EXORCISM, THE Renderer_3D SHALL dissolve the Apparition into particles that move toward the original slip or the lens over 2 to 6 seconds, move the clock hands past 12:00, and transition to Lighting_State C.
3. WHEN the Story_Director enters EXORCISM, THE Scene_Client SHALL play the Clear_Bell.
4. THE Scene_Client SHALL play the Clear_Bell and any success cue only in EXORCISM and CASE_COMPLETE.
5. THE Scene_Client SHALL present the exorcism as prevention of the duplicate in the Replay_Session, with the earlier duplicate Entries still stored.
6. THE Scene_Client SHALL describe no Entry or Event as deleted, removed or undone, in any text, Caption, Subtitle or effect.
7. THE Scene_Client SHALL start any part of the Verified_Ending only when both conditions hold for the current Replay_Session: (a) the Safe_Retry received an HTTP 200 reply from the Desk_Server carrying the Original_Receipt, and (b) the Replay_Verifier returned a passed Verification_Result for that Replay_Session's Page_Id whose Receipt equals the Original_Receipt. A successful HTTP response alone starts no part of the Verified_Ending.
8. IF the Safe_Retry received an HTTP 200 reply while the Verification_Result is pending, failed or unavailable, THEN THE Scene_Client SHALL keep the Held_Bell (pending) or show the REPAIR_VERIFICATION_FAILED presentation of Requirement 19 criterion 9 (failed or unavailable), and start no part of the Verified_Ending.
9. IF a passed Verification_Result arrives while the Safe_Retry has no HTTP 200 reply from the Desk_Server, or has one carrying a Receipt other than the Original_Receipt, THEN THE Story_Director SHALL enter ERROR_RECOVERY and start no part of the Verified_Ending.
10. FOR ALL generated combinations of a Safe_Retry outcome (HTTP 200 with the Original_Receipt, HTTP 200 with another Receipt, HTTP error, no reply) and a Replay_Verifier outcome (passed with the Original_Receipt, passed with another Receipt, failed, request failure), THE Story_Director SHALL emit REPAIR_VERIFICATION_PASSED and enter EXORCISM for exactly the combinations that meet criterion 7 (a) and (b) (property).
11. THE Scene_Client SHALL apply criteria 5 and 6 to every part of the Verified_Ending, presenting the earlier duplicate Entry as historical evidence that is still stored and the ending as prevention during the Replay_Session.

### Requirement 21: Scene 9, Final Revelation and Case Report

**Priority:** P0

**User Story:** As a player, I want a short final message and a report of what really happened, so that I leave knowing the cause and the fix.

#### Acceptance Criteria

1. WHEN EXORCISM ends, THE Scene_Client SHALL let the Bell_Recording play D-11, a pause, then D-12 with Subtitles, settle the camera on the original slip, ring the bell softly, and show T-01, T-19 and T-20.
2. WHEN T-20 is shown, THE Story_Director SHALL emit CASE_COMPLETED and enter CASE_COMPLETE, and THE Guide SHALL show O-08.
3. THE Case_Report SHALL show: Original incident (duplicate registration, with the duplicate Page_Id's two Slip_Ids, two Receipts and Entry count); Root cause (lost confirmation followed by an unsafe retry); Repair (reuse the original operation identifier); Verification (Request_Attempts, distinct Slip_Ids and Entries measured on the Replay_Session); Concept learned (idempotency).
4. THE Case_Report SHALL take every number and identifier from the Replay_Verifier result and the Desk_Server reads of the playthrough.
5. THE Case_Report SHALL offer a "Replay the investigation" action that starts a new playthrough as in Requirement 3.
6. THE Case_Report SHALL state that the original incident's duplicate Entry still exists in the Ledger as history, that the first confirmation was lost again in the Replay_Session, and that the repair prevented a new duplicate there because the Safe_Retry reused the original Slip_Id.
7. THE Case_Report SHALL state in at most two sentences why the incident matters: a lost booking or payment confirmation followed by an unsafe retry can book or charge twice, and BhootTrace is for students, beginner programmers and developers who build such systems.

### Requirement 22: Narrative continuity

**Priority:** P0

**User Story:** As a player, I want every event to have a cause and every question answered, so that the ending makes me reinterpret what I saw (§8, §9).

#### Acceptance Criteria

1. THE Story_Director SHALL show each piece of evidence (Entry, Slip_Id, Receipt, T-14 label) only after the Story_Event that produces the evidence; the Investigator's note and recording describe the previous incident and are exempt.
2. THE Scene_Client SHALL deliver each Investigator line through its Table 5 medium from the previous incident, cued by the object or evidence the player uses, with no line claiming knowledge of the player's own past actions (Requirement 54).
3. WHEN branch 4A or branch 4B reaches APPARITION_MANIFESTED, THE Story_Director SHALL continue through the same Story_States from BHOOT_VISION_READY onward.
4. THE Scene_Client SHALL show every Script_Line of Table 1 verbatim.
5. THE Scene_Client SHALL raise and answer each question and clue of Table 7 (Q1 to Q6, C1 to C3) in the Story_States listed there, in both branches, by the end of Scene 9.
6. THE Test_Suite SHALL check, for branch 4A and branch 4B, that each Table 7 row's raising Script_Line or object appears before its answering Script_Line or evidence.
7. THE Scene_Client SHALL reveal no part of the answer to Q2, Q3 or Q4 before ACKNOWLEDGEMENT_LOST, so that the opening creates the question without the solution.

### Requirement 23: Pacing and judge-first timing

**Priority:** P1

**User Story:** As a judge with limited time, I want the key moments to arrive quickly without being rushed, so that I see the whole idea in about 90 seconds (§11, §27).

#### Acceptance Criteria

1. THE Scene_Client SHALL target a natural core playthrough of 60 to 90 seconds from T-04 to T-20, which is also the acceptable measured range (tightened from 75 to 105 seconds after Requirement 61 removed about 16 seconds of mandatory speech), measured by the Timing_Run on the Reference_Machine against a local Desk_Server with branch 4A and no skips; branch 4B may take up to 110 seconds.
2. THE Scene_Client SHALL target, measured from T-04 by the Timing_Run, the Intentional_Silence within 30 seconds and BHOOT_VISION_READY within 60 seconds.
3. THE Story_Director SHALL wait at each player choice without a time limit and without automatic progression.
4. THE QA_Report SHALL record each measured playthrough duration with its conditions and the person or script that measured it.
5. IF the median of three Timing_Runs exceeds 90 seconds, THEN THE QA_Report SHALL list the non-dialogue durations to shorten (camera moves, animations, pauses), and the fix SHALL leave every dialogue line whole.
6. IF the median of three Timing_Runs is below 60 seconds, THEN THE QA_Report SHALL list the holds to lengthen (Written_Line holds, the Intentional_Silence, the Apparition's emergence, camera settles), so that no beat is rushed.

Budget note: mandatory spoken dialogue is about 24.4 seconds (Table 8). Five prompted choices, the Intentional_Silence, two signings, the Apparition's emergence, the six-label reveal, the replay and the dissolution add at least about 34 seconds, giving a floor of about 58 seconds before Written_Line holds. Most of the roughly 13.5 seconds of branch 4A Written_Line holds overlap animations, camera settles or choice waits, so a Timing_Run is expected at about 60 to 70 seconds and a first-time player at about 70 to 90 seconds. These are estimates until the Timing_Run measures them (criterion 4).

### Guidance, interaction and education

### Requirement 24: Objectives and hints

**Priority:** P0

**User Story:** As a first-time player, I want to always know what to do next, so that curiosity comes from the mystery and not from confusing controls (§19).

#### Acceptance Criteria

1. WHEN the Story_Director enters a Story_State listed in Table 2, THE Guide SHALL show that Story_State's Objective in the same transition.
2. THE Guide SHALL show an Objective only while the interaction named by the Objective is available and enabled.
3. WHILE the Story_Director waits for a player choice and the player is inactive, THE Guide SHALL highlight the target object after at most 10 seconds and show an Investigator Hint after at most 20 seconds.
4. THE Guide SHALL show at most one Objective and one Hint at a time, each replacing the earlier one.
5. WHEN the Story_State changes, THE Guide SHALL remove the Hint of the previous Story_State.

### Requirement 25: Interaction design

**Priority:** P0

**User Story:** As someone who has never played a horror game, I want a few obvious, forgiving interactions, so that I can finish the story with a mouse, keyboard or touch screen (§20).

#### Acceptance Criteria

1. THE Scene_Client SHALL complete the core path with these essential player actions: T-04, selecting the slip, choosing T-09 or T-10 (plus T-12 in branch 4B), activating the lens, and choosing T-16.
2. THE Scene_Client SHALL give each interactive object a visual affordance, a hover and focus response, a contextual action name, visible feedback within 100 ms of activation, and a matching Accessible_Layer button.
3. THE Renderer_3D SHALL give each interactive object a hit region of at least 44 × 44 CSS pixels on screen.
4. WHILE a backend request is pending, THE Scene_Client SHALL disable every interaction that would send another request or change the Story_State.
5. THE Scene_Client SHALL work without pointer lock and without keyboard movement controls.
6. THE Scene_Client SHALL show only the overlay elements of the current Story_State plus discreet persistent controls for Sound, Subtitles and settings.

### Requirement 26: Education

**Priority:** P0

**User Story:** As a beginner programmer, I want to discover the problem before I learn its name, so that I can explain why silence did not mean failure and why the original slip fixes the duplicate (§6, §22).

#### Acceptance Criteria

1. THE Scene_Client SHALL use the terms request, response, database record, acknowledgement, operation identifier and idempotency only from REALITY_REVEAL onward, except inside the technical information panel.
2. THE Scene_Client SHALL state, in REALITY_REVEAL or the Case_Report, that the guestbook is the database, the bell is the acknowledgement, the Slip_Id identifies the operation, the Apparition is the unintended additional record, and the exorcism is verified prevention in a repaired replay.
3. THE Scene_Client SHALL teach as the primary outcome that receiving no confirmation does not prove an operation failed, and as the secondary outcome that retrying the same intended operation with the same identifier prevents the duplicate when the server recognises that identifier.
4. THE Scene_Client SHALL present reuse of the original Slip_Id, recognised by the Desk_Server, as the repair, and SHALL state that two Entries with the same guest name and different Slip_Ids can be two legitimate stays.
5. THE Scene_Client SHALL state that idempotent retry prevents duplicate effects of retries and depends on correct server-side handling, and SHALL make no claim that idempotency solves every distributed-system failure.

### Requirement 27: Learning and evidence extras

**Priority:** P1

**User Story:** As a curious player, I want optional explanations and the full evidence after the ending, so that I can go deeper without slowing the core story.

#### Acceptance Criteria

1. WHERE the player opens "Learn the real-world application" from the Case_Report, THE Scene_Client SHALL show T-21 and short explanations of client and server, request and response, persistence, failure ambiguity, retries, operation identifiers and idempotency.
2. WHERE the player opens "Examine the complete technical evidence" from the Case_Report, THE Scene_Client SHALL list the Entries and Events read for each Scenario_Session of the playthrough, with Event_Ids, kinds, Slip_Ids, Receipts and statuses.
3. WHERE the player opens the extended evidence view, THE Scene_Client SHALL label each Scenario_Session as Incident_Session, Reconstruction_Session or Replay_Session.

### Real-time 3D, lighting, camera and effects

### Requirement 28: Real-time 3D reception room

**Priority:** P0

**User Story:** As a judge, I want a convincing real 3D room, so that the piece reads as an interactive horror short and not a web page (§12).

#### Acceptance Criteria

1. THE Renderer_3D SHALL render the reception room with Three.js and WebGL as 3D geometry with perspective, depth and lighting, at about 7 m wide, 6 m deep and 3.5 m tall.
2. THE Renderer_3D SHALL include, in the §12 layout: the reception desk, a rain-covered window behind the desk, an antique telephone, the guestbook, registration slips, carbon paper, a fountain pen, the brass bell, a key rack with one missing key, the oil lamp, a carved mirror, the Bhoot_Vision lens beside the Investigator's note, an empty reception chair, and a clock showing 11:59 PM on 31 October.
3. THE Renderer_3D SHALL keep the experience to this single room, with no corridors and no free-roaming navigation.
4. THE Scene_Client SHALL load Three.js from a locally vendored file under `bhoottrace/static/`, with no build step, no runtime CDN, and no React or game engine.
5. THE Renderer_3D SHALL build every object from original procedural geometry or from assets listed in the Asset_Manifest.
6. THE Renderer_3D SHALL render every frame of the primary experience in real time from scene geometry through a perspective camera, with no pre-rendered video or flat illustration in its place.
7. THE Renderer_3D SHALL use physically based materials (Three.js `MeshStandardMaterial` or `MeshPhysicalMaterial`) for every room surface and Hero_Object; the detailed §13 material work of Requirement 30 is P1.
8. THE Renderer_3D SHALL light the room with dynamic lights (oil lamp, window moonlight, dawn light) whose parameters follow the Lighting_State, with at least one shadow-casting light at BALANCED and HIGH and contact shadows under each Hero_Object at every Graphics_Preset.
9. THE Renderer_3D SHALL make the registration slip, carbon paper, choice slips, lens and telephone interactive 3D objects, selected by raycasting against hit regions that satisfy Requirement 25 criterion 3.
10. THE Renderer_3D SHALL present the Apparition as 3D geometry placed in room space, the Bhoot_Vision effect as a real-time render of the room, and the restoration as a real-time change of lights, materials and atmosphere.
11. THE Scene_Client SHALL show flat CSS or SVG desk illustrations only in the labelled Fallback_Scene.

### Requirement 29: Lighting states

**Priority:** P0

**User Story:** As a player, I want the light to change with the story, so that the haunting and the restoration feel different (§14).

#### Acceptance Criteria

1. THE Renderer_3D SHALL implement Lighting_State A (warm oil-lamp key light, cold moonlight through the window, deep but readable shadows), Lighting_State B (reduced warmth, cooler highlights, restrained light near the Apparition) and Lighting_State C (warm dawn light through the window, reduced haze, higher visibility).
2. THE Renderer_3D SHALL use Lighting_State A from READY until DUPLICATE_CONFIRMED, Lighting_State B from DUPLICATE_CONFIRMED until EXORCISM, and Lighting_State C from EXORCISM onward.
3. WHEN the Lighting_State changes, THE Renderer_3D SHALL blend between the two states over 1 to 4 seconds.
4. THE Renderer_3D SHALL keep the highlight of every currently interactive object visible in all three Lighting_States and all Graphics_Presets.

### Requirement 30: Materials, environment detail and lighting quality

**Priority:** P1

**User Story:** As a judge, I want believable materials and lived-in details, so that the room feels like a place that existed before I arrived (§12, §13, §28).

#### Acceptance Criteria

1. THE Renderer_3D SHALL use physically based materials with the §13 characteristics for wood, brass, paper, leather, glass, stone and plaster, at a consistent texture scale.
2. THE Renderer_3D SHALL anchor objects with contact shadows and limit shadow-casting lights to a per-Graphics_Preset count set in the design.
3. THE Renderer_3D SHALL add the §12 storytelling details (worn desk areas, uneven panels, dust on unused surfaces, a damaged mirror frame, signs of recent disturbance) and one restrained Halloween lantern near the window, in a coherent Kerala heritage style.
4. THE Renderer_3D SHALL give each significant light a visible source or an established supernatural cause, and apply bloom only to selected emissive objects.
5. THE Scene_Client SHALL present the guesthouse lore as original fiction, with no claim that the lore is an authentic Kerala religious or cultural tradition.

### Requirement 31: Camera direction

**Priority:** P0

**User Story:** As a player, I want the camera to guide my attention smoothly, so that I always see the object that matters without controlling movement myself (§15).

#### Acceptance Criteria

1. THE Camera_Director SHALL provide Camera_Anchors for the opening composition, telephone, registration slip, bell, guestbook, carbon evidence, mirror and Apparition, Bhoot_Vision, repair choice and restored room.
2. WHEN the Story_Director requests a Camera_Anchor, THE Camera_Director SHALL move with eased acceleration and deceleration over 0.4 to 1.2 seconds.
3. WHILE Reduced_Motion is active, THE Camera_Director SHALL change Camera_Anchor by a cut or a fade of at most 0.3 seconds, with no camera shake and no head-bob.
4. THE Camera_Director SHALL keep the camera inside the room volume and outside furniture geometry at every anchor and along every transition path.
5. THE Camera_Director SHALL run camera transitions independently of backend requests, so that skipping a transition leaves every request and Story_Event unchanged.

### Requirement 32: Cinematic camera polish

**Priority:** P1

**User Story:** As a player, I want to look around a little and skip long moves, so that the room feels present without slowing me down.

#### Acceptance Criteria

1. WHILE the Story_Director waits for a player choice, THE Camera_Director SHALL allow constrained look-around by mouse drag, touch drag or arrow keys, within per-anchor limits set in the design.
2. THE Scene_Client SHALL offer a control that skips the current cinematic transition, leaving requests and Story_Events unchanged.

### Requirement 33: Core visual effects

**Priority:** P0

**User Story:** As a player, I want the key objects and the ghost to move and change in meaningful ways, so that each effect tells me something (§16 D, E, F, G, H, I, J, K).

#### Acceptance Criteria

1. THE Renderer_3D SHALL animate the registration slip sliding, being signed and moving aside, and the carbon paper lifting to reveal the read Entries.
2. THE Renderer_3D SHALL model the bell as a 3D object that stays still on a Lost_Acknowledgement, makes a short damped strike on the Muffled_Bell, holds its striker raised as the Held_Bell, and moves fully on the Clear_Bell.
3. THE Renderer_3D SHALL render the Apparition as translucent human-shaped 3D geometry with no modelled face, emerging gradually instead of appearing in one frame.
4. THE Renderer_3D SHALL stage the mirror reveal as a framed spectral reveal or secondary view whose content matches the room layout.
5. THE Renderer_3D SHALL render the Bhoot_Vision circular reveal and its lower-cost representation (Requirement 18).
6. THE Renderer_3D SHALL animate event paths between revealed objects in Event_Id order.
7. THE Renderer_3D SHALL dissolve the Apparition with transparency and particles.
8. THE Renderer_3D SHALL animate the dawn transition into Lighting_State C.

### Requirement 34: Atmospheric and enhanced effects

**Priority:** P1

**User Story:** As a player, I want storm, flame and spectral detail, so that the room feels alive and the ghost feels unsettling (§16 A, B, C, F, H, J).

#### Acceptance Criteria

1. THE Renderer_3D SHALL render rain behind the window with instanced particles, window droplets and streaks in one constant wind direction, with lower intensity in Lighting_State C.
2. WHERE Reduced_Effects is off, THE Renderer_3D SHALL show thunder flashes that light nearby surfaces within the flash limit of Requirement 39.
3. THE Renderer_3D SHALL add dust particles near light sources and localised haze that keeps objects readable.
4. THE Renderer_3D SHALL animate the oil-lamp flame with a restrained flicker that grows only during supernatural Story_Events and stays steady after REPAIR_VERIFIED.
5. THE Renderer_3D SHALL improve the Apparition with Fresnel edge light, animated noise and particle wisps, and a subtle reaction when the player examines the second Entry.
6. THE Renderer_3D SHALL dissolve the Apparition with a noise-based shader, keeping the transparency-and-particle dissolve as the fallback.
7. THE Bhoot_Vision SHALL animate the lens rising and its inner mechanism rotating on activation, and SHALL offer inspect-to-expand details for each revealed object.

### Requirement 35: Advanced effects

**Priority:** P2

**User Story:** As the project owner, I want optional high-end effects only after everything else is reliable, so that polish never risks the core experience.

#### Acceptance Criteria

1. WHERE the Graphics_Preset is HIGH, THE Renderer_3D SHALL render a real-time mirror reflection through a render target.
2. WHERE the Graphics_Preset is HIGH, THE Renderer_3D SHALL add volumetric lighting and higher-quality Bhoot_Vision shaders such as edge detection and lens distortion.
3. THE Renderer_3D SHALL keep each P2 effect switchable off, with the same Story_States and evidence with the effect on or off.

### Audio

### Requirement 36: Core audio

**Priority:** P0

**User Story:** As a player, I want sound that supports the story and a silence that means something, so that the bell's absence and return carry the plot (§17).

#### Acceptance Criteria

1. WHEN the player activates T-04 with Sound enabled, THE Audio_Director SHALL create or resume the Web Audio context and start the rain ambience.
2. THE Scene_Client SHALL offer a Sound control (enabled by default, mute and unmute) and a master volume, on the title screen and in the persistent controls.
3. WHEN the Story_Director enters WARNING, THE Audio_Director SHALL play the telephone ring.
4. WHERE a voice recording for a Spoken_Line (Table 8) is listed in the Asset_Manifest, THE Audio_Director SHALL play that recording together with the Subtitle; recordings of Written_Lines play only under the optional narration of Requirement 61.
5. WHILE the Story_Director is in ACKNOWLEDGEMENT_LOST or RETRY_DECISION, THE Audio_Director SHALL play no bell, no confirming sound and no failure buzzer.
6. THE Audio_Director SHALL play no victory or success cue before REPAIR_VERIFICATION_PASSED.
7. IF the Web Audio API is unavailable or an audio file fails to load, THEN THE Audio_Director SHALL continue silently while Subtitles and Captions keep running.
8. THE Audio_Director SHALL use original procedural sound (extending `sound.js`) or audio listed in the Asset_Manifest with a verified licence, and voice lines recorded by the owner or licensed, with no paid runtime AI service.
9. THE Audio_Director SHALL play procedural physical feedback for the slip sliding, the pen writing, the carbon lifting and the slip choices, starting within 100 ms of the matching animation.
10. WHEN the Intentional_Silence starts, THE Audio_Director SHALL lower the rain ambience by at least 12 dB within 0.5 seconds, hold it there for at least 1.5 seconds before T-08 appears, and play one wood creak.
11. WHILE the DUPLICATE_CONFIRMED presentation runs, THE Audio_Director SHALL play two or three footsteps from at least two positions behind the camera, at least 1.5 m apart, placed with Web Audio panning.
12. WHEN BHOOT_VISION_ACTIVATED is emitted, THE Audio_Director SHALL play a lens activation sound and a short transition motif that differs in timbre from the room ambience.
13. THE Audio_Director SHALL play the Muffled_Bell as a dampened, detuned strike and the Clear_Bell as a bright sustained strike, distinguishable by ear and by their Captions.
14. WHEN Lighting_State C begins, THE Audio_Director SHALL fade the rain over at least 2 seconds and start a morning ambience.
15. IF a voice recording listed in the Asset_Manifest for a Spoken_Line is missing or fails to load, THEN THE Scene_Client SHALL show the line's Subtitle for its Speech_Estimate with no error message and continue the story without waiting for the recording.
16. THE design SHALL contain a Cue_Sheet that lists, for every audio cue (each Spoken_Line and each sound), the exact Script_Line text or a sound description, the spatial location (a room-coordinate position or "non-positional"), the playback trigger (Story_State entry or Story_Event), the duration, the bus, and the transition in and out (cut, fade or crossfade, with its time).
17. THE design SHALL contain a Recording_Guide for the Spoken_Lines that states: the voice tone (low, tired, restrained urgency, addressed to a stranger who will arrive later, with no theatrical horror voice); a pace of about 2.5 words per second, so that each take trimmed of leading and trailing silence lasts its Speech_Estimate within ±15%; a 0.4-second pause at each sentence break inside a line and the pause lengths between D-01 and D-02 and between D-11 and D-12; a microphone distance of 15 to 25 cm, slightly off-axis; a quiet, soft-furnished room with no audible reverb, fan or traffic; one file per Script_Line named by its ID; a 48 kHz mono WAV master plus a delivery file in a format that current desktop Chrome, Firefox and Safari decode, with no filter, reverb or music baked in; and a loudness target of −18 LUFS integrated (±1 LU) with true peak at or below −1 dBTP.
18. THE Audio_Director SHALL apply each medium's treatment at runtime in Web Audio: a telephone band-pass of about 300 to 3,400 Hz for the Telephone_Recording, and the Cue_Sheet treatments for the Lens_Engravings voice and the Bell_Recording.
19. WHILE no recording of a Spoken_Line is listed in the Asset_Manifest, THE Audio_Director SHALL play the Placeholder_Bed for that line's Speech_Estimate (±0.1 seconds) through the line's medium treatment, together with the Subtitle, so that development does not wait for recordings and the Timing_Run stays valid.
20. THE Audio_Director SHALL build the Placeholder_Bed from procedural sound only, containing no synthetic or recorded words.
21. [Build_Check, audio] THE Test_Suite SHALL confirm, on branch 4A and branch 4B, that every cue the Audio_Director plays appears in the Cue_Sheet with the same trigger and bus, and that every Spoken_Line's recording or Placeholder_Bed lasts its Speech_Estimate within ±15%.

### Requirement 37: Spatial audio, cues and mixing

**Priority:** P1

**User Story:** As a player with headphones or speakers, I want sounds placed in the room and a clear mix, so that I hear where things are and never miss dialogue (§17, §18).

#### Acceptance Criteria

1. THE Audio_Director SHALL position the telephone ring and the bell at their 3D object positions with Web Audio panning (the footsteps are positioned under Requirement 36).
2. THE Audio_Director SHALL add, beyond Requirement 36, the remaining §17 cues: distant wind, occasional wood creaks, cloth or leather movement, a soft tone for each Bhoot_Vision event path, a filtered telephone-line treatment of the Telephone_Recording, a low tension layer whose level follows the Tension_Level, and morning birds in Lighting_State C.
3. WHILE dialogue plays, THE Audio_Director SHALL lower ambience and effects by at least 6 dB.
4. WHEN ambience changes, THE Audio_Director SHALL crossfade over at least 0.5 seconds.
5. THE Audio_Director SHALL keep the master output peak below 0 dBFS at full master volume during the loudest cue, measured with an analyser on the master bus.
6. THE Scene_Client SHALL offer separate ambience and dialogue volume controls and a reduced-intensity audio setting.

### Performance

### Requirement 38: Graphics presets and loading

**Priority:** P0

**User Story:** As a judge on unknown hardware, I want the experience to start quickly and scale down, so that it works on my device (§29).

#### Acceptance Criteria

1. THE Scene_Client SHALL offer Graphics_Presets LOW, BALANCED and HIGH, selectable on the title screen and in settings, and applied without restarting the Story_Director.
2. THE Scene_Client SHALL choose the default Graphics_Preset by a rule documented in the design.
3. WHILE the Graphics_Preset is LOW, THE Scene_Client SHALL keep object interaction, the story, the evidence values, the Apparition, the Bhoot_Vision meaning and the repair verification.
4. THE Renderer_3D SHALL cap the device pixel ratio per Graphics_Preset, at no more than 2.
5. THE Scene_Client SHALL target, measured on the Reference_Machine loading the Deployment URL with a warm server: the Identity_Frame visible within about 1 second of navigation start, the first rendered Renderer_3D frame within about 3 seconds, and T-04 enabled and responsive within 5 to 10 seconds.
6. THE Scene_Client SHALL load in this order: the Identity_Frame from the HTML document without waiting for scripts; then the essential geometry, materials and interactions; then, after T-04, the higher-quality effects and optional audio files, progressively.
7. IF the essential room has not rendered within 20 seconds or fails to load, THEN THE Scene_Client SHALL offer the LOW Graphics_Preset, the Fallback_Scene and a retry; the 20-second limit is a recovery boundary, not the expected loading time.
8. WHILE the essential room loads, THE Scene_Client SHALL show the Identity_Frame with a short in-world loading cue in place of a blank or spinner-only screen.
9. WHEN the first Renderer_3D frame is ready, THE Scene_Client SHALL fade from the Identity_Frame backdrop to the live room over at most 1 second, keeping T-01 to T-03 visible.

### Requirement 39: Frame rate and resource targets

**Priority:** P1

**User Story:** As a player, I want smooth rendering that does not degrade on replay, so that the horror is not broken by stutter.

#### Acceptance Criteria

1. THE Renderer_3D SHALL target a median frame rate of at least 55 FPS over a guided playthrough at BALANCED on the Reference_Machine.
2. WHERE a lower-performance test device is available, THE Renderer_3D SHALL target a median of at least 30 FPS at LOW on that device, and THE QA_Report SHALL name the device or state that none was tested.
3. WHEN the player completes three consecutive playthroughs, THE Renderer_3D SHALL report the same geometry and texture counts in `renderer.info.memory` at CASE_COMPLETE as after the first playthrough.
4. WHILE the document is hidden, THE Scene_Client SHALL stop the render loop and suspend the audio context.

### Accessibility, mobile and fallback

### Requirement 40: Accessible interaction and muted play

**Priority:** P0

**User Story:** As a player who uses a keyboard, a screen reader, or no sound, I want every interaction and outcome available as text, so that I can complete and understand the whole story (§30).

#### Acceptance Criteria

1. THE Accessible_Layer SHALL provide an HTML button, with an accessible name equal to the action, for every canvas interaction available in the current Story_State.
2. WHEN the Story_State changes, THE Accessible_Layer SHALL move keyboard focus to the first enabled control of the new Story_State and announce the outcome through the live region.
3. THE Scene_Client SHALL show Subtitles for every dialogue Script_Line by default, and Captions for the telephone ring, the Bell_Line failing, the silent bell, the Muffled_Bell, the footsteps, the Held_Bell and the Clear_Bell.
4. WHILE audio is muted or unavailable, THE Scene_Client SHALL show Subtitles and Captions regardless of the Subtitle setting.
5. THE Scene_Client SHALL convey each important outcome (silent bell, duplicate, verification result) by text in addition to colour, light or sound.
6. WHILE Reduced_Motion is active, THE Renderer_3D SHALL replace movement animations with cuts or fades of at most 0.3 seconds.
7. THE Renderer_3D SHALL produce no more than three flashes in any one-second period.
8. WHERE Reduced_Effects is on, THE Renderer_3D SHALL turn off flashes, flicker, distortion and particle bursts while keeping the same Story_States and evidence.

### Requirement 41: Non-WebGL fallback

**Priority:** P0

**User Story:** As a player whose browser has no WebGL, I want a clearly labelled lighter version, so that I can still investigate and verify the repair.

#### Acceptance Criteria

1. IF the Renderer_3D cannot create a WebGL context, THEN THE Scene_Client SHALL start the Fallback_Scene.
2. WHILE the Fallback_Scene runs, THE Scene_Client SHALL show a visible label stating that WebGL is unavailable and that this view is a 2D fallback, not real-time 3D.
3. THE Fallback_Scene SHALL use the same Story_Director, Script_Lines, requests, Bhoot_Vision evidence (as annotated text and the T-14 sequence) and Replay_Verifier as the 3D path.
4. IF the WebGL context is lost during play, THEN THE Scene_Client SHALL pause rendering, keep the Story_State and request results, and either restore the context or offer the Fallback_Scene.

### Requirement 42: Accessibility and mobile polish

**Priority:** P1

**User Story:** As a player on a phone or with low vision, I want readable text and large targets, so that the experience works on my device.

#### Acceptance Criteria

1. THE Scene_Client SHALL give overlay text a contrast ratio of at least 4.5:1, or 3:1 for text of 24 CSS pixels or larger, against the background behind the text.
2. THE Scene_Client SHALL give every touch target at least 44 × 44 CSS pixels.
3. THE Scene_Client SHALL complete the core path in a 360 × 640 CSS-pixel portrait viewport with touch input and no horizontal scrolling.
4. THE Scene_Client SHALL let the player choose the Fallback_Scene manually from settings.
5. WHILE the Fallback_Scene runs, THE Scene_Client SHALL show 2D desk illustrations adapted from the existing `static/` scene.

### Reliability, security and assets

### Requirement 43: Reliability and error recovery

**Priority:** P0

**User Story:** As a judge, I want failures handled visibly and honestly, so that I never get stuck or see a false success (§32).

#### Acceptance Criteria

1. IF a request has no result after 20 seconds, THEN THE Story_Director SHALL abort the request and enter ERROR_RECOVERY.
2. IF the Desk_Server returns an unexpected HTTP status, a non-JSON body or an unexpected JSON shape, THEN THE Story_Director SHALL enter ERROR_RECOVERY.
3. WHEN the Story_Director enters ERROR_RECOVERY, THE Scene_Client SHALL show a plain-language message naming what failed, stating that this is a real error and not part of the story, and one recovery action: repeat a failed read on the same Page_Id, or restart the current Scenario_Session on a new Page_Id after a failed or uncertain write.
4. THE Story_Director SHALL reach CASE_COMPLETE only through REPAIR_VERIFIED.
5. IF a 3D model, texture or audio file fails to load, THEN THE Scene_Client SHALL substitute procedural geometry or silence and continue the story.
6. WHEN two playthroughs run at the same time in different tabs or browsers, THE BhootTrace SHALL keep each playthrough's Entries, Events, Story_States and verification results separate.
7. IF the Ledger raises a database error, THEN THE Desk_Server SHALL return HTTP 500 with a JSON error and keep serving later requests.
8. WHILE the Story_Director is in ERROR_RECOVERY, THE Scene_Client SHALL keep the current Lighting_State and Apparition state, and SHALL start no Table 3 effect, Signature_Moment, Muffled_Bell or Clear_Bell.

### Requirement 44: Security and privacy

**Priority:** P0

**User Story:** As a member of the public using the demo, I want my input handled safely and minimally, so that the demo cannot be abused or leak data.

#### Acceptance Criteria

1. THE Scene_Client SHALL render every stored or typed value as text (textContent in HTML, drawn text in 3D textures) and insert no such value as HTML.
2. THE Desk_Server SHALL use parameterised SQL for every query.
3. THE Scene_Client SHALL treat the guest name as optional with the default "Kiro", and SHALL state beside the name field that the name is saved on the demo server.
4. THE BhootTrace SHALL run with no secrets in the Project_Repository and with no authentication, payment, analytics or third-party runtime requests.
5. THE Desk_Server SHALL bind to 127.0.0.1 by default, and to another interface only when the host is given on the command line or by the hosting environment.
6. THE Desk_Server SHALL return Entries and Events only for a Page_Id named in the request, SHALL return from the Scenario_Issuer and Slip_Issuer only the Page_Id or Slip_Id each request created, and SHALL offer no endpoint that lists Page_Ids.

### Requirement 45: Asset manifest and licensing

**Priority:** P0

**User Story:** As the project owner, I want every asset's origin and licence recorded, so that the submission is legally clean and honest (§31).

#### Acceptance Criteria

1. THE Asset_Manifest SHALL list every non-code asset and vendored library in the Project_Repository with name, purpose, source URL, author, licence, attribution text, local path, modifications and optimisation notes.
2. THE Asset_Manifest SHALL mark procedural assets and owner recordings as original, naming the generating source file or the recording note.
3. THE Project_Repository SHALL contain only assets whose licence permits use in a public open-source hackathon entry (for example CC0, CC-BY with attribution, MIT), plus the licence text of each vendored library, including Three.js.
4. THE Scene_Client SHALL show the required attributions in a credits view reachable from settings or the Case_Report.
5. IF an intended asset cannot be obtained with a verified licence, THEN THE Renderer_3D SHALL use a procedural substitute, and THE Asset_Manifest SHALL list only assets present in the Project_Repository.

### Testing

### Requirement 46: Backend and property tests

**Priority:** P0

**User Story:** As the project owner, I want the backend behaviour the story depends on proven by tests, so that the demo cannot silently drift from the truth (§34).

#### Acceptance Criteria

1. THE Test_Suite SHALL run with `cd bhoottrace && ../.venv/bin/python -m unittest discover -s tests`, using only the standard library and Hypothesis, on temporary databases and port 0.
2. THE Test_Suite SHALL verify through actual Ledger reads: commit despite a Lost_Acknowledgement; an Unsafe_Retry creating a second Entry; a Safe_Retry creating no extra Entry and returning the same Receipt; HTTP 409 on incompatible reuse with Entries unchanged; repeated and concurrent identical Check_Ins; Page_Id isolation; and a replay on a new Page_Id leaving earlier Entries unchanged.
3. THE Test_Suite SHALL verify the Event_Log rules of Requirement 7 and the Trace_Reader responses, including validation errors.
4. THE Test_Suite SHALL include property-based tests for Requirement 5 criteria 1 and 3 and for the Event pairing rules of Requirement 7 criteria 4 and 5.
5. THE Test_Suite SHALL verify that the Replay_Verifier returns passed for a correct Safe_Retry history, and failed for the Unsafe_Retry history and for each single-condition violation of Requirement 8 criterion 2.
6. THE Test_Suite SHALL keep the 21 baseline tests passing, changing a baseline test only where this specification changes the covered behaviour, with the reason recorded.
7. THE Test_Suite SHALL verify the Scenario_Issuer and Slip_Issuer: valid kinds, HTTP 400 for unknown kinds and Unissued_Page_Ids, rejection of an unissued Slip_Id on an issued Page_Id with no Entry and no Event, unchanged baseline behaviour on Unissued_Page_Ids, and a property-based test of Requirement 4 criterion 8.
8. THE Test_Suite SHALL verify that the Replay_Verifier passes when the `reply-sent` Event is recorded up to 1 second after the first read (Requirement 8 criterion 8), and that the Verification_Result carries the counts, Receipt and Event_Ids of Requirement 8 criterion 4.

### Requirement 47: Story_Director and end-to-end tests

**Priority:** P0

**User Story:** As the project owner, I want the story paths tested end to end, so that both branches and the repair work on judging day.

#### Acceptance Criteria

1. THE Test_Suite SHALL test the Story_Director in Node with the built-in `node:test` runner (no new test dependency unless the design justifies one): valid transitions, rejection of invalid events, the Objective of each Story_State, disabled interactions while a request is pending, the T-14 label mapping from a Trace_Reader list, and ERROR_RECOVERY on each failure type.
2. THE Test_Suite SHALL include a generated-input test that feeds random sequences of backend outcomes to the Story_Director and asserts that DUPLICATE_RECORD_CONFIRMED, APPARITION_MANIFESTED and REPAIR_VERIFIED occur only when the Table 3 evidence is present.
3. THE Test_Suite SHALL run headless-browser checks against a local Desk_Server for branch 4A end to end, branch 4B end to end, the wrong-repair recovery path, the verified Safe_Retry, three consecutive playthroughs, and an injected server failure that ends in ERROR_RECOVERY with no success effect.
4. WHERE headless WebGL is unavailable, THE Test_Suite SHALL run the headless-browser path checks in the Fallback_Scene and record which mode ran.
5. THE QA_Report SHALL record only test runs that actually executed, with command, date and pass and fail counts.

### Requirement 48: Extended test coverage and evaluation

**Priority:** P1

**User Story:** As the project owner, I want the alternate settings and the deployed site tested, and honest feedback recorded, so that I know the real quality (§34, §35).

#### Acceptance Criteria

1. THE Test_Suite SHALL run the core path muted, with Reduced_Motion, at LOW, and in a 360 × 640 viewport, and assert the same Story_States and verification result as the default run.
2. THE Test_Suite SHALL verify that changing audio and graphics settings during play leaves the Story_State unchanged.
3. WHEN the Deployment is updated, THE Test_Suite SHALL run a smoke check of branch 4A and the verified Safe_Retry against the Deployment URL from a fresh browser session.
4. THE QA_Report SHALL keep human playtest feedback, attributed to testers who took part, separate from agent-based evaluation, using the §35 questions.

### Deployment, Kiro and submission

### Requirement 49: Public deployment

**Priority:** P0

**User Story:** As a judge, I want a working public URL, so that I can play the real application with its real backend (§39).

#### Acceptance Criteria

1. THE Deployment SHALL serve the Desk_Server and the Scene_Client together at a public HTTPS URL on a free hosting tier that runs a Python process.
2. THE Deployment SHALL start the Desk_Server with the host and port supplied by the hosting environment.
3. THE Deployment SHALL pass, before submission, a fresh-session check on the public URL in which the Lost_Acknowledgement is confirmed through the Trace_Reader and the Replay_Verifier returns passed (this covers proxies that turn a dropped connection into a gateway error, and proxies that might retry a request).
4. THE Deployment documentation SHALL state the host, the Python version, the start command, storage behaviour (including loss of the Ledger on restart where the disk is ephemeral), cold-start delay and other known limitations.
5. THE Deployment documentation SHALL give reproducible local setup steps that need only Python and the standard library to run the Desk_Server.
6. WHERE a hosting option would need payment or a purchased domain, THE Deployment SHALL use that option only after the owner's explicit permission.

### Requirement 50: Kiro artifacts

**Priority:** P0

**User Story:** As a Kiroween judge, I want to see how Kiro was really used, so that the Kiro integration is factual and useful (§33).

#### Acceptance Criteria

1. THE Project_Repository SHALL keep this specification's requirements, design and tasks documents in `.kiro/specs/guest-who-never-left/` and preserve the `.kiro/` directory for submission.
2. THE Project_Repository SHALL include a command hook that runs the backend tests after Python files under `bhoottrace/` are saved, and a command hook (or manual trigger) that runs the Story_Director and browser checks after files under `bhoottrace/static/` change, using no AI agent action.
3. THE Project_Repository SHALL include a Kiro usage write-up listing only contributions that actually happened (specs, hooks, steering, generated code, test runs), with dates.
4. THE Kiro usage write-up SHALL show the spec-driven workflow with file paths: how requirements, design and tasks were created and revised (including this review), and which tasks produced which code and tests.
5. THE Kiro usage write-up SHALL cite the property-based tests (Hypothesis on the backend, the generated-input Story_Director test) with the properties they check and real run output from the QA_Report.
6. THE Kiro usage write-up SHALL answer each Kiro question of the submission form (vibe coding, agent hooks, spec-driven development, steering docs, MCP, property-based testing, Kiro powers), and SHALL state "not used" for any of these that the project did not actually use.
7. THE Kiro usage write-up SHALL describe at least one experiment or change of approach made with Kiro and its actual outcome.
8. THE command hooks of criterion 2 SHALL run the real test commands of Requirement 46 criterion 1 and Requirement 47 criterion 1, including the property-based tests, and SHALL show the pass and fail counts of each run.
9. THE Project_Repository SHALL keep a Kiro_Usage_Log (path set in the design) with one dated entry per real moment when a spec criterion, hook run, steering rule or property-based test changed a decision or caught a defect, naming the artifact (file path, hook, rule or test), what happened, and the resulting change (file, test or task).
10. WHEN a hook run or a property-based test catches a defect, THE Project_Repository SHALL add a Kiro_Usage_Log entry quoting the real failing output (for Hypothesis, the falsifying example) and naming the fix.
11. THE Kiro usage write-up SHALL take every example of Kiro use from the Kiro_Usage_Log and the QA_Report.
12. IF the Kiro_Usage_Log holds no entry for an artifact type (spec, hook, steering, property-based test), THEN THE Kiro usage write-up SHALL state that no such moment was recorded.
13. THE tasks document SHALL name, for each task, the requirement criteria the task implements.
14. THE Test_Suite SHALL name, in each property-based test's name or docstring, the requirement criterion that the test checks.

### Requirement 51: Steering documents

**Priority:** P0 (raised from P1 because steering is part of the judged Kiro usage evidence)

**User Story:** As the project owner, I want concise steering documents, so that later Kiro sessions follow the same rules without re-reading the whole directive.

#### Acceptance Criteria

1. THE Project_Repository SHALL include steering documents under `.kiro/steering/` covering creative direction and narrative consistency, technical architecture and backend correctness, code quality and testing, performance, accessibility, and asset licensing, combined into as few files as stay readable.
2. THE Project_Repository SHALL keep each steering document under 150 lines, referencing #[[file:docs/MASTER_DIRECTIVE.md]] sections instead of copying them.
3. THE steering documents SHALL load only where relevant: always included for rules that apply to every task, and included by file match for area rules (for example backend rules for `bhoottrace/**/*.py` and front-end rules for `bhoottrace/static/**`).
4. THE steering documents SHALL name, beside each rule, the requirement criterion, test or hook that the rule serves.

### Requirement 52: Submission materials

**Priority:** P0

**User Story:** As the project owner, I want the Devpost materials ready before the deadline, so that the entry is complete and honest (§40, §41).

#### Acceptance Criteria

1. THE Submission SHALL include the public Deployment URL, a public source repository with an OSI-approved open-source licence, the `.kiro/` directory, the Kiro usage write-up, asset attributions and setup instructions.
2. THE Submission SHALL include a demonstration video recorded from the working application, within the official length limit, showing only implemented features and real test output.
3. THE Submission SHALL be checked against the official Kiroween rules and judging criteria current at submission time.
4. THE Submission SHALL be submitted before Sat 5 Dec 2026, 03:30 IST, targeting the owner's personal cutoff of Fri 4 Dec 2026.
5. THE demonstration video SHALL show the core path working end to end (branch 4A, Bhoot_Vision, the verified replay and the exorcism), state the real-world problem, the audience and why it matters, and show the Kiro specs, hooks, steering and a real test run.
6. THE Submission's text description and images SHALL let a judge who does not run the application understand the problem, the audience, the experience, the Bhoot_Vision innovation, the verification and the Kiro usage.
7. THE Submission SHALL use as images only screenshots or frames captured from the working application, labelled where they show the Fallback_Scene.
8. THE Submission SHALL name the Costume Contest category and explain in at most three sentences how the haunting interface carries the application's function (Stage One theme fit).

### Requirement 53: Extended investigation mode

**Priority:** P2

**User Story:** As a curious player, I want a 3 to 5 minute deeper investigation in the same room, so that I can explore request identifiers, event order and record counts (§2, §27).

#### Acceptance Criteria

1. WHERE the player starts the extended investigation from the Case_Report, THE Scene_Client SHALL reuse the same room, assets, Story_Director and Desk_Server endpoints as the core experience.
2. WHERE the extended investigation is active, THE Bhoot_Vision SHALL let the player inspect each Event of each Scenario_Session in Event_Id order, with values from Trace_Reader reads only.

### Story continuity, signature moments and experience quality

### Requirement 54: Investigator lines as discovered artifacts

**Priority:** P0

**User Story:** As a player, I want every message from the previous investigator to come from something they left behind, so that the guide never seems to know what I did (§07, §08).

#### Acceptance Criteria

1. THE Scene_Client SHALL deliver each Investigator Script_Line through the Table 5 medium, at the Table 5 moment, as in-world text or sound together with its Subtitle.
2. THE Renderer_3D SHALL place every Table 5 medium in the room from the opening composition (telephone, guestbook, carbon sheet, lens with Lens_Note, Annotated_Slip), with each line unreadable until its Table 5 moment.
3. THE Scene_Client SHALL present every Investigator line as written or recorded before the player arrived and addressed to whoever signs next, with no line containing the player's guest name, a Slip_Id, a Receipt or a reference to the player's earlier choices.
4. WHERE the Asset_Manifest lists a voice recording for a line that its Table 5 medium shows as text and Table 8 marks as Spoken (D-06 and D-07), THE Audio_Director SHALL play the recording as the investigator's voice reading that text, together with the in-world text and the Subtitle; the Written_Lines (D-03, D-04, D-05, D-08, D-09, D-10) stay unspoken on the mandatory path (Requirement 61).
5. WHEN the Annotated_Slip becomes readable in REPAIR_DECISION, THE Scene_Client SHALL identify the Annotated_Slip as the investigator's own second slip from the previous incident, which answers D-02: "the other guest" was the investigator's own duplicate registration (Table 7, C2).
6. THE Bell_Recording SHALL play D-11 and D-12 only after the Clear_Bell, and SHALL stay silent after the Muffled_Bell.
7. THE Scene_Client SHALL show the Carbon_Annotation (D-04) only in branch 4B, after the carbon sheet lifts.

### Requirement 55: In-world causes of the silence, the bells and the missing key

**Priority:** P0

**User Story:** As a player, I want the storm, the bell and the missing key to obey the same rules as the software, so that the haunting stays coherent and the bell metaphor never contradicts itself.

#### Acceptance Criteria

1. WHEN ACKNOWLEDGEMENT_LOST is emitted in any Scenario_Session, THE Renderer_3D SHALL show the Bell_Line failing in the storm, with a Caption, as the in-world cause of the missing confirmation.
2. THE Scene_Client SHALL present the storm as the unreliable network, and SHALL state in REALITY_REVEAL that the storm cut the bell's line after the guestbook entry was saved.
3. WHILE the Replay_Session runs, THE Scene_Client SHALL keep the storm active and show the first acknowledgement lost again, so that the repair succeeds only through the Safe_Retry and not through a change in the weather.
4. THE Scene_Client SHALL present the fading storm, the clock passing 12:00 and the dawn of EXORCISM as the end of the night after verification, and SHALL attribute the repair only to the reuse of the original Slip_Id.
5. WHEN DUPLICATE_RECORD_CONFIRMED is emitted, THE Scene_Client SHALL ring the Muffled_Bell before the footsteps, as the true acknowledgement of the second, distinct operation.
6. THE Scene_Client SHALL ring the Muffled_Bell only on DUPLICATE_RECORD_CONFIRMED and the Clear_Bell only in EXORCISM and CASE_COMPLETE, each with its own sound, bell motion and Caption.
7. WHEN IDEMPOTENT_RETRY_CONFIRMED is emitted, THE Renderer_3D SHALL show the Held_Bell until the Verification_Result arrives.
8. THE Renderer_3D SHALL show the Missing_Key's empty hook on the key rack in the opening composition and in CHECK_IN_READY.
9. WHEN DUPLICATE_RECORD_CONFIRMED is emitted, THE Renderer_3D SHALL present the Room_Token for the second Entry as the key of the empty hook, carrying the second Receipt.
10. WHILE the Story_Director is in EXORCISM or CASE_COMPLETE, THE Renderer_3D SHALL keep the empty hook empty, because the original incident's duplicate Entry still exists.

### Requirement 56: Signature moments

**Priority:** P0

**User Story:** As a judge, I want six unmistakable moments that each look, sound and mean something, so that the piece is memorable and each moment is grounded in a real system event.

#### Acceptance Criteria

1. THE Scene_Client SHALL implement each Signature_Moment of Table 6 with its visual, audio, narrative and technical trigger at the P0 simplified fidelity stated in Table 6.
2. THE Scene_Client SHALL start each Signature_Moment only after its Table 6 technical trigger, and SHALL start SM-2 to SM-6 only on backend evidence.
3. WHILE audio is muted or unavailable, THE Scene_Client SHALL keep each Signature_Moment's visual and narrative parts and show its audio part as a Caption.
4. WHILE Reduced_Motion or Reduced_Effects is active or the Graphics_Preset is LOW, THE Scene_Client SHALL keep every Signature_Moment recognisable through its visual change, Caption and Script_Lines.
5. THE Test_Suite SHALL record, for each Signature_Moment on branch 4A and on branch 4B, that its visual, audio, narrative and technical triggers fired in the Story_State of Table 6 (Build_Check).

### Requirement 57: Dialogue delivery and timing budget

**Priority:** P0

**User Story:** As a player, I want every line delivered in full and the story to move when a line ends, so that I never miss dialogue and never wait on a countdown (§11, §27).

#### Acceptance Criteria

1. THE design SHALL contain a timing table that lists, for each Story_State on branch 4A, branch 4B and the wrong-repair path, the Speech_Estimate of each line, the planned non-dialogue durations, the overlaps and the cumulative time from T-04.
2. THE Scene_Client SHALL deliver every dialogue line in full, allowing the line to overlap animations, camera moves and backend waits.
3. WHEN a dialogue line is playing, THE Story_Director SHALL advance to a Story_State that needs the next line only after the current line ends or the player skips it.
4. WHERE no voice recording plays for a Spoken_Line (muted, missing or failed), THE Scene_Client SHALL show the line's Subtitle for at least its Speech_Estimate.
5. THE Scene_Client SHALL show no countdown or time limit during the core path.
6. THE Test_Suite SHALL run the Timing_Run for branch 4A and branch 4B and record the time of every Story_State entry, the total from T-04 to T-20, and the difference from the design's timing table.
7. THE design's timing table (criterion 1) SHALL mark each Investigator line as Spoken or Written per Table 8, list each Spoken_Line with its Speech_Estimate and each Written_Line with its Reading_Estimate and overlap, and show the mandatory spoken total for each path.

### Requirement 58: Experience quality build checks

**Priority:** P0

**User Story:** As the project owner, I want measurable checks for the creative qualities that matter to judges, so that the piece is verified as an interactive horror short film and not only as correct software.

#### Acceptance Criteria

1. [Build_Check, immediate curiosity] WHEN the Timing_Run starts, THE Scene_Client SHALL show the Identity_Frame within 1 second, the live room with the Requirement 11 criterion 6 cues within 3 seconds of the first Renderer_3D frame, the telephone ringing within 2 seconds of T-04, and CHECK_IN_READY within 15 seconds of T-04.
2. [Build_Check, sustained suspense] THE design SHALL assign a Tension_Level to every Story_State such that the branch 4A path contains at least two rise-and-fall cycles, each a rise from Tension_Level 1 or lower to 2 or higher followed by a fall back to 1 or lower.
3. [Build_Check, sustained suspense] WHILE the core path runs, THE Story_Director SHALL expose the current Tension_Level, and THE Timing_Run SHALL record no stretch longer than 20 seconds at Tension_Level 3.
4. [Build_Check, Halloween atmosphere] THE Renderer_3D SHALL show the 31 October date, the storm, the oil lamp and the Halloween lantern in the opening composition, and THE Test_Suite SHALL confirm that the silent bell, the Apparition, Bhoot_Vision and the exorcism each gate progress on the core path.
5. [Build_Check, 3D realism] THE Test_Suite SHALL confirm from the Renderer_3D scene graph that every room surface and Hero_Object uses a physically based material, that each Hero_Object rests within 1 cm of its supporting surface, and that at least one shadow-casting light is active at BALANCED.
6. [Build_Check, cinematic camera] THE Test_Suite SHALL confirm that every Story_State maps to a Camera_Anchor, that every recorded transition lasts 0.4 to 1.2 seconds (or at most 0.3 seconds under Reduced_Motion), and that no anchor or sampled path point lies inside furniture or outside the room.
7. [Build_Check, meaningful effects] THE design SHALL map every visual effect to a Table 3 Story_Event, a Signature_Moment or a stated narrative purpose, and THE Test_Suite SHALL confirm that no mapped effect starts without its Story_Event.
8. [Build_Check, spatial audio] THE Test_Suite SHALL confirm that the footstep sources sit at two or more positions behind the camera at least 1.5 m apart, and that the ambience gain drops by at least 12 dB for at least 1.5 seconds during the Intentional_Silence.
9. [Build_Check, narrative continuity] THE Test_Suite SHALL confirm Requirement 22 criteria 1, 5 and 6 and Requirement 54 criterion 1 on branch 4A and branch 4B.
10. [Build_Check, contextual guidance] THE Test_Suite SHALL confirm that every Story_State waiting for a player choice shows exactly one Objective whose interaction is enabled.
11. [Build_Check, educational clarity] THE Test_Suite SHALL confirm that the Requirement 26 criterion 2 statements and the Requirement 21 criteria 6 and 7 statements are shown before CASE_COMPLETE ends.
12. [Build_Check, emotional satisfaction] WHERE headless WebGL is available, THE Test_Suite SHALL confirm that the mean frame luminance at the restored-room anchor in Lighting_State C is at least 1.5 times that at the same anchor in Lighting_State B at BALANCED, and that the Clear_Bell starts only after REPAIR_VERIFICATION_PASSED.
13. [Build_Check, memorability] THE Test_Suite SHALL confirm Requirement 56 criterion 5.
14. [Build_Check, horror short film] WHILE the Story_Director is between T-04 and CASE_COMPLETE, THE Scene_Client SHALL keep the 3D canvas filling the viewport and show no text block longer than 25 words other than Subtitles, Script_Lines, error messages and the technical information panel.

### Requirement 59: Experience quality pilot playtest targets

**Priority:** P1

**User Story:** As the project owner, I want a small honest playtest against stated targets, so that I know whether real people feel curiosity, dread and understanding.

#### Acceptance Criteria

1. WHERE a Pilot_Playtest runs, THE QA_Report SHALL record the date, each tester's device, audio condition (headphones, speakers or muted) and branch taken, and the facilitator's name, for five testers who did not work on BhootTrace.
2. IF fewer than five testers take part, THEN THE QA_Report SHALL report the actual number and mark each target below as "not evaluated" instead of estimating results.
3. THE QA_Report SHALL record only answers given by real testers, with short quotes, and SHALL keep agent-based evaluation in a separate section (Requirement 48 criterion 4).
4. [Pilot target, immediate curiosity] THE QA_Report SHALL record how many testers can state a question raised by the opening (for example why the bell might stay silent, or who the other guest is) after Scene 1, against a target of at least 4 of 5.
5. [Pilot target, sustained suspense] THE QA_Report SHALL record how many testers report unease at the silent bell or the Apparition, against a target of at least 3 of 5.
6. [Pilot target, Halloween atmosphere] THE QA_Report SHALL record how many testers, asked what occasion or genre the setting suggests, answer Halloween or haunted horror without prompting, against a target of at least 4 of 5.
7. [Pilot target, 3D realism] THE QA_Report SHALL record how many testers can name at least 5 of the 7 Hero_Objects from a still frame of the opening, against a target of at least 4 of 5.
8. [Pilot target, cinematic camera] THE QA_Report SHALL record how many testers report discomfort or not knowing where to look, against a target of at most 1 of 5.
9. [Pilot target, spatial audio] THE QA_Report SHALL record how many headphone testers point toward where the footsteps came from, against a target of at least 3 of the headphone testers.
10. [Pilot target, narrative continuity] THE QA_Report SHALL record how many testers name a moment where something happened without a reason, against a target of at most 1 of 5.
11. [Pilot target, contextual guidance] THE QA_Report SHALL record how many testers complete the core path without outside help and without an observed pause of more than 20 seconds caused by not knowing what to do, against a target of at least 4 of 5.
12. [Pilot target, educational clarity] THE QA_Report SHALL record how many testers can explain why no confirmation did not mean failure, why the second slip created a second record, and why reusing the original slip prevented it, against a target of at least 4 of 5 for each.
13. [Pilot target, emotional satisfaction] THE QA_Report SHALL record how many testers rate the ending 4 or 5 on a 1 to 5 satisfaction scale, against a target of at least 4 of 5.
14. [Pilot target, memorability] THE QA_Report SHALL record how many testers name a Signature_Moment when asked which moment was most memorable, against a target of at least 3 of 5.
15. [Pilot target, horror short film] THE QA_Report SHALL record how many testers, asked to describe the piece in one sentence, call it a horror game, film or story rather than a tutorial or website, against a target of at least 4 of 5.
16. IF a pilot target is missed, THEN THE QA_Report SHALL name the Story_States involved and the change proposed, and the change SHALL keep P0 behaviour intact.

### Realism floor, dialogue delivery and hosting reliability

### Requirement 60: Visual realism floor

**Priority:** P0

**User Story:** As a judge, I want the room's objects to look like real, used things at their real size, so that procedural 3D reads as a believable place and not as flat, cartoon-like or primitive models.

#### Acceptance Criteria

1. THE Renderer_3D SHALL build each object of Table 10 at its Reference_Dimensions within the tolerance stated there, measured on the object's bounding box in metres.
2. THE Renderer_3D SHALL give every Hero_Object and every room surface (floor, walls, ceiling and desk) a physically based material with a colour map plus a roughness map or a normal map, generated procedurally or loaded from an External_Asset.
3. THE Renderer_3D SHALL render wood (desk, chair, wall panels) with visible grain that follows the board direction, and with lighter wear on edges and on the desk's writing area.
4. THE Renderer_3D SHALL render brass (bell, lens ring, telephone fittings) as metal with tarnish that varies in colour and roughness, and with darker recesses.
5. THE Renderer_3D SHALL render paper (slips, guestbook pages, carbon sheet, notes) with fibre texture, slight colour variation and a visible edge thickness of 0.3 to 1 mm.
6. THE Renderer_3D SHALL render leather (guestbook cover) with visible grain and scuffed corners.
7. THE Renderer_3D SHALL ground every Hero_Object with a contact shadow or an ambient-occlusion term where the object meets its support, at every Graphics_Preset.
8. THE Renderer_3D SHALL compose the opening Camera_Anchor with at least three depth layers in view at once: foreground (the desk and its objects), middle ground (the empty chair and the hanging oil lamp) and background (the north wall with the rain-covered window, key rack and clock), with the nearest point of each layer at least 1 m farther from the camera than the nearest point of the layer before it.
9. THE Renderer_3D SHALL light every Story_State with motivated light: each light has a visible source in the room (oil lamp, window moonlight, dawn through the window, Halloween lantern) or a supernatural cause named in the design (Apparition, Bhoot_Vision), and Lighting_States A and B combine a warm key light from the oil lamp with a cool fill from the window.
10. WHILE the Graphics_Preset is BALANCED or HIGH, THE Renderer_3D SHALL use the oil lamp as the shadow-casting key light of Requirement 28 criterion 8.
11. WHILE the Graphics_Preset is LOW, THE Renderer_3D SHALL keep criteria 1 to 9, using texture maps of at least 256 × 256 pixels and contact shadows in place of shadow maps.
12. WHERE the owner judges that an External_Asset looks more real than its procedural version, THE Project_Repository SHALL hold at most 6 External_Assets, CC0 preferred (for example from Poly Haven or ambientCG), each listed in the Asset_Manifest with source URL, author, licence, local path, served compressed size and optimisation notes.
13. THE Scene_Client SHALL keep all External_Assets within 8 MB in total as served (compressed), and SHALL meet the loading targets of Requirement 38 criterion 5 with every External_Asset in place.
14. IF an External_Asset has not loaded by the first Renderer_3D frame or fails to load, THEN THE Renderer_3D SHALL render the object with its procedural material until the External_Asset loads, and keep the procedural material when loading fails.
15. [Build_Check, realism floor] THE Test_Suite SHALL confirm from the Renderer_3D scene graph at BALANCED and at LOW that every Table 10 object is within tolerance, that every Hero_Object and room-surface material has a colour map and a roughness or normal map, that no Hero_Object material is a single flat colour without maps, that every Hero_Object has a contact shadow or ambient-occlusion term, that the opening Camera_Anchor meets criterion 8, and that the oil lamp casts shadows at BALANCED.
16. THE QA_Report SHALL hold dated still frames captured from the build at the opening, guestbook and mirror Camera_Anchors at BALANCED, for the owner's review against criteria 3 to 9 and for use under Requirement 52 criterion 7.

Scope note: Requirement 60 is the P0 subset of Requirements 28 and 30. Glass, stone and plaster detail, consistent texture scale, the §12 storytelling details and bloom (Requirement 30) stay P1; the effects of Requirement 35 stay P2.

### Requirement 61: Spoken dialogue budget and environmental storytelling

**Priority:** P0

**User Story:** As a player, I want to hear a few short recordings and learn the rest from the room itself, so that the story moves like a short film and the objects carry the mystery.

#### Acceptance Criteria

1. THE Scene_Client SHALL deliver each Investigator Script_Line as Table 8 states: each Spoken_Line as its recording (or the Placeholder_Bed of Requirement 36 criterion 19) with its Subtitle, and each Written_Line as in-world text on its Table 5 medium with the same text as a Subtitle, an Accessible_Layer entry and a live-region announcement.
2. THE Story_Director SHALL schedule as mandatory spoken dialogue only the Spoken_Lines of Table 8, totalling 24.4 seconds by Speech_Estimate on branch 4A, branch 4B and the wrong-repair path, inside the budget of 20 to 25 seconds.
3. THE Scene_Client SHALL keep the exact Table 1 wording of every Spoken_Line and Written_Line (Requirement 22 criterion 4) and the Table 5 medium of every Investigator line (Requirement 54).
4. WHEN a Written_Line becomes readable, THE Renderer_3D SHALL show the line on its object, legible at the Camera_Anchor that frames the line, with a rendered capital-letter height of at least 12 CSS pixels in a 1280 × 720 viewport, and SHALL leave the line on its object afterwards.
5. WHEN a Written_Line becomes readable, THE Story_Director SHALL keep the framing Camera_Anchor, and hold any Story_State change that needs the next line, for at least the line's Reading_Estimate unless the player skips the line.
6. THE Scene_Client SHALL keep any narration of Written_Lines as an optional P2 setting, off by default and outside the mandatory path.
7. WHERE the optional narration of Written_Lines is enabled, THE Story_Director SHALL pass through the same Story_States with the same Reading_Estimate holds as with narration off, and wait for no narration to end.
8. THE Scene_Client SHALL present each discovery of Table 9 through its non-verbal carrier (object, environmental change, silence, sound or camera composition), starting the carrier no later than the discovery's text support.
9. THE Scene_Client SHALL enable the interaction that a Table 9 discovery motivates only after that discovery's non-verbal carrier has started.
10. WHILE audio is muted or unavailable, THE Scene_Client SHALL keep every visual Table 9 carrier and show every sound carrier as a Caption.
11. [Build_Check, environmental storytelling] THE Test_Suite SHALL record, on branch 4A and branch 4B, that every Table 9 carrier started no later than its text support and before its motivated interaction was enabled, that every Written_Line was held for at least its Reading_Estimate, and that the mandatory spoken dialogue totals at most 25 seconds by Speech_Estimate.

### Requirement 62: Static delivery and honest backend readiness

**Priority:** P0

**User Story:** As a judge opening the public URL, I want the guesthouse to appear at once and to be told honestly while the server wakes, so that I never face a blank page or a faked result.

#### Acceptance Criteria

1. THE Deployment SHALL serve the Identity_Frame, the title screen and the essential Scene_Client files (HTML, CSS, JavaScript, vendored Three.js, P0 textures and External_Assets) from a Static_Host that answers without starting or waiting for the Desk_Server process.
2. WHILE the Desk_Server is asleep, starting or unreachable, THE Scene_Client served from the Static_Host SHALL meet the Identity_Frame and first-frame targets of Requirement 38 criterion 5 on the Reference_Machine.
3. THE Submission SHALL give the Static_Host URL as the public Deployment URL, and SHALL name as the backup path the Desk_Server's own URL, which keeps serving the Scene_Client for local play (Requirement 49 criterion 1).
4. WHEN the Scene_Client's HTML document starts loading, THE Scene_Client SHALL send a Health_Check request within 1 second of navigation start, without waiting for the 3D assets.
5. WHEN the Desk_Server receives a Health_Check request after the Ledger has initialised, THE Desk_Server SHALL reply HTTP 200 with a JSON body stating readiness and `Cache-Control: no-store`, add no Entry or Event, and return no Page_Id, Slip_Id, Entry or Event.
6. IF the Ledger cannot be opened or initialised, THEN THE Desk_Server SHALL reply to a Health_Check with HTTP 503 and a JSON error.
7. THE Story_Director SHALL send a Scenario_Issuer, Slip_Issuer or Check_In request only after a Health_Check of the current page load has returned HTTP 200 with a valid body.
8. THE Scene_Client SHALL enable the registration slip only after a Health_Check of the current page load has returned HTTP 200 with a valid body, and SHALL keep T-04 and the WARNING scene, which need no Desk_Server, available before that.
9. WHILE no Health_Check of the current page load has succeeded, THE Scene_Client SHALL show the Connection_Status: an in-world cue (for example the desk lamp burning low and the telephone's line lamp unlit) and the plain text "Connecting to the guesthouse server…", marked as the real server connection and not part of the story.
10. THE Scene_Client SHALL show the Connection_Status with cues that differ from the Bell_Line failing, the silent bell, the Intentional_Silence and every other Table 3 effect, so that a real connection state never resembles the story's injected fault.
11. WHILE no Health_Check of the current page load has succeeded, THE Scene_Client SHALL repeat a failed or timed-out Health_Check after 3 to 5 seconds, and THE Story_Director SHALL keep its current Story_State instead of entering ERROR_RECOVERY under Requirement 43 criterion 1.
12. IF no Health_Check has succeeded within 90 seconds of the first attempt, THEN THE Scene_Client SHALL state in plain text that the guesthouse server is not responding and that this is a real connection problem, not part of the story, and offer a retry that starts a new 90-second wait.
13. WHILE the Story_Director is in CHECK_IN_READY and no Health_Check has succeeded, THE Guide SHALL show the Connection_Status text in place of O-02; Requirement 58 criterion 10 applies from the first successful Health_Check.
14. WHILE the Desk_Server is unreachable, THE Scene_Client SHALL show only values the Desk_Server returned, and SHALL offer no offline, simulated or cached stand-in for a Slip_Id, Receipt, Entry, Event, Verification_Result or Table 3 effect.
15. WHERE the Static_Host and the Desk_Server are different origins, THE Desk_Server SHALL grant cross-origin API access only to the Scene_Client origins given on the command line or by the hosting environment.
16. THE Scene_Client SHALL load files from and send requests to only the Static_Host origin and the Desk_Server origin; serving the project's own files from a CDN-backed Static_Host meets Requirement 28 criterion 4 and Requirement 44 criterion 4.
17. WHERE a keep-alive pinger, uptime monitor or other external service is proposed to keep the Desk_Server awake, THE Deployment SHALL use the service only after the owner's explicit approval, recorded in the Deployment documentation, because the service is a third party (Requirement 49 criterion 6 covers payment and domains).
18. THE Deployment documentation SHALL state the Static_Host, the primary and backup Desk_Server hosts chosen in the design, the expected cold-start wait, what the Connection_Status shows during the wait, and the recovery after a restart that loses the Ledger (Requirement 63).
19. [Build_Check, readiness] THE Test_Suite SHALL verify the Health_Check reply and its header, HTTP 503 on a Ledger failure, and, in the headless browser with the Desk_Server stopped, that the Identity_Frame and the Connection_Status appear, that no Scenario_Issuer, Slip_Issuer or Check_In request is sent, and that the registration slip stays disabled until a Health_Check succeeds.
20. WHEN the Deployment is updated, THE Test_Suite SHALL, as part of the fresh-session check of Requirement 49 criterion 3, open the Static_Host URL while the Desk_Server is asleep or suspended and confirm that the Identity_Frame and the Connection_Status appear before the Desk_Server answers.

### Requirement 63: Restart safety and session isolation

**Priority:** P0

**User Story:** As a player on free hosting, I want a server restart to be detected and reported honestly, so that my night is never silently continued on records that no longer exist or mixed with another player's.

#### Acceptance Criteria

1. WHEN the Desk_Server starts, THE Ledger SHALL initialise idempotently: create each missing table and index, keep every existing Entry, Event, Scenario_Session and issued Slip_Id unchanged, and start on a missing, empty or existing database file.
2. FOR ALL sequences of Desk_Server starts on one database file, with any Check_In, Scenario_Issuer and Slip_Issuer requests between starts, THE Ledger SHALL hold the same schema and the same rows immediately after each start as immediately before that start (idempotence property).
3. IF a Scenario_Request names a Page_Id that the Ledger does not hold as issued, THEN THE Desk_Server SHALL reply with a JSON error whose code is `unknown-scenario` (HTTP 404, or HTTP 400 for the Slip_Issuer as in Requirement 4 criterion 6), store nothing and record no Event.
4. THE Scene_Client SHALL send every Check_In, Slip_Issuer, Carbon_Reader, Trace_Reader and Replay_Verifier request of a Scenario_Session as a Scenario_Request.
5. THE Desk_Server SHALL keep the baseline behaviour of Requirement 3 criterion 9 for requests on Unissued_Page_Ids that are not Scenario_Requests.
6. IF the Desk_Server replies `unknown-scenario` for any Page_Id of the current playthrough, THEN THE Story_Director SHALL enter ERROR_RECOVERY, and THE Scene_Client SHALL state in plain text that the guesthouse server restarted and lost this night's records and that this is a real server event, not part of the story, and offer "Start a new night" as the only recovery action, in place of the actions of Requirement 43 criterion 3.
7. WHEN the player chooses "Start a new night", THE Scene_Client SHALL start a new playthrough with new Page_Ids from the Scenario_Issuer (Requirement 3 criterion 5).
8. IF the Desk_Server replies `unknown-scenario`, THEN THE Story_Director SHALL send no further request on the current playthrough's Page_Ids and reuse none of its Slip_Ids, Receipts or Event_Ids.
9. THE Desk_Server SHALL generate each Page_Id as a random version-4 UUID independent of the Ledger's contents and of process start, so that a Page_Id issued before a restart is not issued again after the restart.
10. THE Story_Director SHALL compare Receipts and Event_Ids only within the Page_Id that produced them, so that Receipts or Event_Ids that restart after a lost Ledger cannot mix two playthroughs (Requirement 43 criterion 6).
11. THE Test_Suite SHALL verify the idempotent start of criteria 1 and 2 (including a property-based test), the `unknown-scenario` reply for each Scenario_Request endpoint with nothing stored, the unchanged baseline for requests that are not Scenario_Requests, and a headless-browser run in which the Desk_Server restarts with a fresh database mid-playthrough and the run ends in the "Start a new night" recovery with no Table 3 effect, Signature_Moment or Verified_Ending.
