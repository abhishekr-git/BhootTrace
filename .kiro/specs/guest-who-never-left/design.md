# Design Document

## Overview

BhootTrace 1.0 keeps the verified Python/SQLite backend in `bhoottrace/server.py` and builds a real-time 3D horror experience on top of it. The design follows the Master Directive (`docs/MASTER_DIRECTIVE.md`, cited as §N) and satisfies the requirements in `requirements.md`. It is written to be implementable by a beginner working with Kiro in roughly 10–12 hours, so every technique is the simplest one that reliably hits its requirement, with higher-fidelity options named but deferred to P1/P2.

The core architectural idea has three layers:

1. **Desk_Server (authority).** The Python standard-library HTTP server owns all technical truth: it issues Page_Ids and Slip_Ids, commits Entries, records the Event_Log, and decides repair verification. The Scene_Client never invents an identifier or decides success. New read/create endpoints extend the server additively; `guestbook.py` and the 21 baseline tests stay valid.
2. **Story_Director (pure state machine).** A vanilla-JavaScript module with no WebGL, Web Audio, or DOM dependency. It drives the narrative on backend evidence only; timers control pacing, never truth. It runs in Node for tests (Requirement 9.3).
3. **Presentation (Renderer_3D, Audio_Director, Accessible_Layer).** Three.js draws the room and reacts to Story_Events. The Audio_Director extends the existing procedural `sound.js`. The Accessible_Layer mirrors every canvas interaction with HTML controls reused from the current 2D scene, which also becomes the labelled non-WebGL Fallback_Scene.

### Key design decisions (summary)

- **Server is the single source of truth.** Page_Ids and Slip_Ids move from the client (current `scene.js` generates them) to two new endpoints, `POST /api/scenarios` and `POST /api/slips`. This closes the baseline gap noted in requirements where the client proposed identifiers (Requirement 2.2, 2.3, 4).
- **One narrative module, three renderers.** The Story_Director is the only place narrative state lives. The 3D renderer, the Accessible_Layer, and the Fallback_Scene are all views over the same module, so the muted / reduced-motion / LOW / fallback runs pass through identical states and requests (Requirement 9.8, 41.3).
- **Evidence-gated supernatural effects.** Every Table 3 Story_Event requires specific Event_Log evidence read back from the server. A dropped connection alone is never proof; only a `reply-withheld` Event confirms the controlled Lost_Acknowledgement (Requirement 6.5–6.9). This is also what makes the piece robust on a proxy that turns a dropped connection into a 502 (Requirement 49.3).
- **Three.js r187 vendored locally, no build step.** `three.module.js` (MIT, ~644 KB) is committed under `static/vendor/three/` and loaded through an import map. No CDN at runtime, no bundler (Requirement 28.4). Static serving is extended with a small, path-safe allow-list for `vendor/` and `assets/` subfolders.
- **Procedural-first, with a small CC0 realism layer in P0.** Geometry is built in code; sound is synthesised with Web Audio. Base textures are drawn on `<canvas>`, but the Realism_Floor (Requirement 60) now allows **up to 6 external CC0 texture sets, ≤ 8 MB served in total**, used in P0 for the surfaces where a photo-based map reads far more convincingly than a procedural one (aged desk wood, floor, plaster wall, tarnished brass, leather, paper). Every object still renders with its procedural material until its External_Asset loads, and keeps the procedural material if the asset fails to load, so assets never block first paint (Requirement 60.14). Three.js remains the only vendored third-party *library*. Candidates are named and licence-checked in §10; none is marked obtained until it is in the repo.
- **Split deployment: static front end + Python web service.** The Scene_Client (HTML, CSS, JS, vendored Three.js, P0 textures and External_Assets) is published as a **Render free Static Site** on a global CDN that answers with no cold start (Requirement 62.1, 62.2). The Desk_Server runs as a **Render free Web Service** (Python process, `0.0.0.0:$PORT`, ephemeral disk acceptable). `server.py` still serves the whole app same-origin for local play and is the backup public path; **Railway Free** is the backup host for the web service. A judge who opens the URL while the backend is asleep sees the static title screen and the telephone WARNING immediately while the ~1 min cold start is absorbed behind an honest Connection_Status (§13, Requirement 62).

### Required-section map

This document uses the owner's fifteen headings. The workflow's required sections appear within them: **Architecture** (§1), **Components and Interfaces** (§1, §5, §8, §9), **Data Models** (§8, "Data models and schema"), **Correctness Properties** (§12), **Error Handling** (dedicated section before Testing), and **Testing Strategy** (§12).

---

## Architecture

This is the owner's requested section 1 (complete architecture).

### 1.1 Component overview

```mermaid
graph TD
  subgraph Static["Static_Host (Render Static Site, CDN, no cold start)"]
    FILES["index.html, CSS, JS,<br/>vendored three.module.js,<br/>P0 textures + External_Assets"]
  end

  subgraph Browser["Scene_Client (vanilla JS, no build)"]
    Boot["bootstrap.js<br/>feature detect, import map, load order"]
    CONN["connection.js<br/>health gate + Connection_Status"]
    SD["story-director.js<br/>PURE state machine (Node-testable)"]
    API["api.js<br/>fetch adapter: health, scenarios, slips,<br/>check-in, carbon, trace, verify (API_BASE)"]
    R3D["renderer3d.js<br/>Three.js scene, camera, effects"]
    CAM["camera-director.js"]
    FX["effects.js (rain, flame, apparition,<br/>bhoot-vision, dissolution)"]
    AUD["audio-director.js<br/>extends sound.js"]
    ACC["accessible-layer.js<br/>HTML controls + live region"]
    GUIDE["guide.js (objectives + hints)"]
    FALL["fallback-scene.js<br/>reuses 2D scene.js DOM"]
  end

  subgraph Server["Desk_Server (Render Web Service / Railway backup, Python stdlib)"]
    HTTP["Reception handler<br/>routing, validation, static, CORS, OPTIONS"]
    HLTH["Health_Check GET /api/health"]
    LED["Ledger (SQLite WAL)<br/>stays + events + scenarios + slips"]
    ISS["Scenario_Issuer / Slip_Issuer"]
    VER["Replay_Verifier"]
  end

  FILES -->|"served to browser"| Boot
  Boot --> CONN
  Boot --> SD
  Boot --> R3D
  CONN --> API
  SD --> API
  SD --> GUIDE
  SD --> ACC
  SD --> R3D
  R3D --> CAM
  R3D --> FX
  SD --> AUD
  R3D -. "WebGL fails" .-> FALL
  SD --> FALL
  API -->|"HTTP/JSON (ALLOWED_ORIGIN CORS)"| HTTP
  HTTP --> HLTH
  HTTP --> LED
  HTTP --> ISS
  HTTP --> VER
  ISS --> LED
  VER --> LED
```

### 1.2 Mapping to existing files

| Concern | Existing file | Action (Requirement 2 classification) |
|---|---|---|
| HTTP server, routing, static, validation | `bhoottrace/server.py` | **Extend** — add endpoints, scenarios/slips tables, verifier, allow-list static |
| Ledger `stays` + `events` | `bhoottrace/server.py` `Ledger` | **Extend** — add `scenarios`, `slips` tables (additive); keep `register_logged` transaction |
| Behaviour reference | `guestbook.py` | **Preserve unchanged** (Requirement 1.6) |
| 2D scene markup/logic | `static/index.html`, `scene.js`, `scene.css` | **Reuse as source** for Accessible_Layer + Fallback_Scene; move live region, focus, name-normalise, carbon-render helpers into shared modules (Requirement 2.2, 2.5) |
| Procedural audio | `static/sound.js` | **Extend** into Audio_Director (keep gesture-gating, off-by-default) |
| Test helpers (trace, all_events) | `tests/support.py` | **Extend/reuse** the already-present `trace()`, `trace_raw()`, `all_events()` |
| Headless browser check | `browser_check/check_scene.mjs` | **Replace** with a new `check_scene_3d.mjs` for the new DOM; keep `serve_temp.py` and the CDP harness pattern; port the static-serving and traversal checks |
| New 3D front end | — | **New** `static/*.js`, `static/vendor/three/`, `static/assets/` |

The existing `scene.js` 2D flow (Arrival → Silence → Carbon) is preserved as the Fallback_Scene's visual source. Its live-region, focus-movement, guest-name-normalise, and textContent-only carbon rendering are extracted into shared helpers so both the 3D Accessible_Layer and the fallback use one implementation (Requirement 2.2).

### 1.3 Data flow for one supernatural beat (Lost_Acknowledgement)

```mermaid
sequenceDiagram
  participant P as Player
  participant SD as Story_Director
  participant API as api.js
  participant S as Desk_Server
  P->>SD: select slip (CHECK_IN_READY)
  SD->>API: POST /api/check-in {fault: after-writing}
  API->>S: request
  S->>S: commit Entry + reply-withheld (one txn)
  S--xAPI: connection closes, no body
  API-->>SD: rejected (or 502 from proxy)
  SD->>API: GET /api/trace?page=...
  API->>S: read-only
  S-->>SD: events incl. reply-withheld
  SD->>SD: evidence present -> emit ACKNOWLEDGEMENT_LOST
  SD-->>P: silent bell, Bell_Line fails, T-07/T-08
```

If the trace read does **not** show `reply-withheld` (for example the proxy retried, or the write genuinely failed), the Story_Director enters ERROR_RECOVERY instead (Requirement 6.7, 6.9). This is the mechanism that keeps a real hosting failure from being dressed up as story.

## Components and Interfaces

Frontend module contracts. Each module exposes a tiny, testable surface. Only `story-director.js` must be pure.

- **`story-director.js`** — `createStoryDirector({ api, clock })` returns `{ state, dispatch(event), on(listener), context }`. `api` is an injected object of async functions (so tests pass a fake); `clock` provides `setTimer/clearTimer` (so tests advance time deterministically). No `window`, `document`, `THREE`, or `AudioContext` references. Emits Story_Events to listeners with the backend values that justified them (Requirement 10.3).
- **`api.js`** — `{ health(), createScenario(kind), issueSlip(page), checkIn({page,slip,guest,fault}), carbon(page), trace(page), verify(page) }`. Each returns `{ ok, status, body }` or `{ ok:false, reason }`; it classifies "no Desk_Server reply" distinctly from an HTTP error (Requirement 6.6, 43.2). It reads the Desk_Server origin from a build-time `window.BHOOTTRACE_API_BASE` (set in `config.js`), defaulting to same-origin (`""`) when the Scene_Client is served by `server.py`; when the static build and the Desk_Server are different origins it is the backend's absolute URL (Requirement 62.16). A proxy's 502 on the dropped `after-writing` connection arrives **without** CORS headers, so the browser surfaces it as a network error (a rejected fetch), not an HTTP 502 the client can read — which is exactly why the Story_Director confirms the Lost_Acknowledgement only from a `reply-withheld` trace Event and never from a status code (Requirement 6.6, 49.3).
- **`renderer3d.js`** — `createRenderer(canvas, preset)` returns `{ setLightingState, moveCamera(anchor), play(effect, data), interactiveObjects, dispose }`. Subscribes to Story_Events; owns the Three.js scene.
- **`camera-director.js`** — `moveTo(anchor, {reducedMotion})`, `skip()`, `allowLookAround(limits)`.
- **`audio-director.js`** — extends `sound.js`: `cue(name, {position, bus})`, `duck(bus, db, ms)`, `speak(lineId)`, `setMuted`. Degrades to silence + captions when Web Audio is unavailable (Requirement 36.7).
- **`accessible-layer.js`** — renders one HTML button per available interaction for the current state, moves focus, writes the live region (reuses current `scene.js` logic).
- **`guide.js`** — `showObjective(id)`, hint escalation timers (10 s highlight, 20 s hint).
- **`fallback-scene.js`** — mounts the 2D DOM and binds the same `dispatch` as the 3D path.
- **`connection.js`** — owns backend readiness. On page load it calls `api.health()` within 1 s of navigation start (independent of 3D asset loading), retries a failed or timed-out check every 3–5 s, and exposes `isReady()` plus a `ready` event. Until the first HTTP 200 health reply it shows the Connection_Status (an in-world cue — desk lamp burning low, the telephone's line lamp unlit — plus the plain text "Connecting to the guesthouse server…", labelled as the real server connection and not part of the story) and keeps the registration slip disabled while T-04 and the WARNING scene, which need no Desk_Server, stay available. The Story_Director sends no Scenario_Issuer, Slip_Issuer or Check_In request until `connection.isReady()` is true (Requirement 62.4–62.13). The Connection_Status cues are deliberately distinct from the Bell_Line failing, the silent bell and the Intentional_Silence, so a real connection state never resembles the injected fault (Requirement 62.10).

---

## 2. 3D Room Layout

### 2.1 Coordinate system

Three.js default: right-handed, **Y up**, metres. Origin at the centre of the floor. X increases to the player's right; Z increases toward the entrance (the player starts looking in the −Z direction, toward the desk and window). Room volume:

- X ∈ [−3.5, +3.5] (7 m wide)
- Y ∈ [0, 3.5] (3.5 m tall)
- Z ∈ [−3.0, +3.0] (6 m deep)

North wall (window, key rack, clock) at Z = −3.0. South wall (entrance) at Z = +3.0, behind the start camera.

### 2.2 Object placement

Positions are the object's anchor (base/contact point unless noted). All Hero_Objects rest within 1 cm of their support (Requirement 58.5). Desk top surface is Y = 1.00.

| Object | Position (x, y, z) | Facing / note |
|---|---|---|
| Reception desk | (0.0, 0.0, −0.2) | Front face toward +Z; top at Y=1.00, 2.4 m wide, 0.8 m deep |
| Rain window | (0.0, 1.6, −2.98) | On north wall, 2.2 m wide; moonlight + rain behind |
| Antique telephone | (−0.90, 1.02, −0.15) | Candlestick phone; ring source here (SM-1) |
| Guestbook | (0.00, 1.02, −0.20) | Open register, spine along X |
| Registration slip (first) | (0.00, 1.02, 0.08) | Highlighted in CHECK_IN_READY |
| Second slip | (0.28, 1.02, 0.10) | Appears on Unsafe_Retry (4A) |
| Carbon sheet | (0.00, 1.015, 0.08) | Under the first slip; lifts in 4B |
| Fountain pen | (0.30, 1.03, 0.02) | Writing animation |
| Brass bell | (0.72, 1.02, −0.05) | Striker is the only moving part |
| Key rack | (−2.25, 1.75, −2.95) | North wall, 8 hooks; **missing-key hook at index 3 (−2.05, 1.70, −2.95)** stays empty |
| Oil lamp | (0.45, 2.30, −0.70) | Hanging; key warm light over desk; flame flicker |
| Carved mirror | (3.40, 1.60, −0.60) | On east wall, facing −X; Apparition revealed here |
| Bhoot_Vision lens | (−0.48, 1.03, 0.12) | Beside the Investigator's note |
| Lens_Note (tag) | (−0.60, 1.02, 0.18) | Face-down until BHOOT_VISION_READY |
| Clock | (1.90, 2.25, −2.95) | North wall; 11:59 PM, 31 Oct; hands move past 12 at EXORCISM |
| Empty reception chair | (0.00, 0.0, −1.05) | Behind desk (−Z side), unoccupied |
| Halloween lantern | (−1.85, 0.0, −2.60) | On floor by window; restrained carved-gourd glow |
| Annotated_Slip | (−0.20, 1.02, 0.20) | Investigator's old slip; readable only in REPAIR_DECISION |
| Entrance | (0.0, 0.0, +3.0) | South wall, behind start camera |

### 2.3 Top-down sketch

```mermaid
flowchart TB
  subgraph NORTH["NORTH WALL  (z = -3)"]
    KR["key rack<br/>(missing hook)"]
    WIN["rain window"]
    CLK["clock 11:59"]
  end
  subgraph MID["   "]
    LAMP["oil lamp (hung above desk)"]
    MIR["mirror (east wall, z~-0.6)"]
    CHAIR["empty chair"]
    DESK["RECEPTION DESK<br/>phone | book | slip/carbon/pen | bell | lens"]
    LANT["lantern (floor, by window)"]
  end
  subgraph SOUTH["SOUTH WALL  (z = +3)  — entrance / start camera"]
    CAM["camera start"]
  end
  NORTH --> MID --> SOUTH
```

Left-to-right on the desk (−X to +X): lens+note, guestbook (centre), slip/carbon/pen, bell; telephone sits to the far left. The empty chair is on the clerk's side (−Z). The mirror is off to the player's right so the Scene 5 camera turn reads clearly.

### 2.4 Layout rules

- One room, no corridors, no free roam (Requirement 28.3).
- All objects and camera paths stay inside the room volume and outside furniture bounding boxes (Requirement 31.4, 58.6).
- The missing-key hook is visible from the opening composition and in CHECK_IN_READY, and stays empty through EXORCISM/CASE_COMPLETE because the original duplicate Entry still exists (Requirement 55.8, 55.10).

---

## 3. Camera Anchors

The Camera_Director moves a single perspective camera between fixed anchors. It never free-roams; it only allows constrained look-around while waiting for a choice (Requirement 32.1). Transitions are eased (ease-in-out cubic) and last 0.4–1.2 s (Requirement 31.2). Under Reduced_Motion every transition becomes a cut or a ≤0.3 s fade with no shake or head-bob (Requirement 31.3).

### 3.1 Anchor table

Position and target in metres; FOV in degrees. Default FOV 50.

| Anchor | Position (x,y,z) | Target (x,y,z) | FOV | Used by state(s) | Transition in |
|---|---|---|---|---|---|
| OPENING | (0.0, 1.75, 2.6) | (0.0, 1.2, −1.0) | 55 | LOADING→READY (slow dolly to 1.2) | 1.2 s dolly |
| DESK | (0.0, 1.55, 1.3) | (0.0, 1.0, −0.4) | 50 | ARRIVAL, CHECK_IN_READY, CHECK_IN_PENDING | 1.0 s |
| TELEPHONE | (−0.55, 1.45, 0.7) | (−0.9, 1.05, −0.15) | 45 | WARNING | 0.8 s |
| SLIP | (0.05, 1.35, 0.7) | (0.0, 1.0, 0.08) | 42 | CHECK_IN_READY focus, UNSAFE_RETRY_PENDING | 0.6 s |
| BELL | (0.5, 1.4, 0.6) | (0.72, 1.05, −0.05) | 45 | ACKNOWLEDGEMENT_LOST, RETRY_DECISION | 0.8 s |
| GUESTBOOK | (0.0, 1.5, 0.5) | (0.0, 1.02, −0.2) | 45 | DUPLICATE_CONFIRMED | 0.7 s |
| CARBON | (0.0, 1.45, 0.55) | (0.0, 1.0, 0.05) | 44 | CARBON_EVIDENCE, RECONSTRUCTION_READY | 0.7 s |
| MIRROR | (1.1, 1.55, 0.2) | (3.4, 1.6, −0.6) | 50 | APPARITION_MANIFESTED | 1.0 s |
| BHOOT_VISION | (0.0, 1.45, 0.6) | (−0.2, 1.1, −0.3) | 52 | BHOOT_VISION_READY, REALITY_REVEAL, ROOT_CAUSE_DISCOVERED | 0.9 s |
| REPAIR | (0.05, 1.4, 0.6) | (0.0, 1.0, 0.15) | 46 | REPAIR_DECISION, SAFE_REPLAY_PENDING, REPAIR_VERIFICATION_PENDING | 0.7 s |
| RESTORED | (0.0, 1.6, 1.6) | (0.0, 1.2, −0.8) | 55 | REPAIR_VERIFIED, EXORCISM, CASE_COMPLETE | 1.2 s |

### 3.2 Look-around and collision

- While waiting for a player choice, mouse/touch drag or arrow keys rotate the camera yaw ±12° and pitch ±8° around the current anchor's target, returning to centre on release (Requirement 32.1). Disabled during transitions and while a request is pending.
- The camera position and every sampled point along a transition path are clamped to stay within [−3.3, 3.3]×[0.3, 3.2]×[−2.8, 2.8] and outside each furniture AABB. The test harness samples 10 points per transition and asserts no point is inside furniture or outside the room (Requirement 58.6).
- `camera-director.skip()` jumps to the destination anchor instantly and leaves all requests and Story_Events untouched (Requirement 31.5, 32.2).

---

## 4. Storyboard and Dialogue Timing

### 4.1 Speech/reading estimate method and the Spoken/Written split

Two estimates drive pacing (Requirement 61, Table 8):

- **Speech_Estimate** = (words ÷ 2.5) + 0.4 × (sentence breaks inside the line), for **Spoken_Lines** only.
- **Reading_Estimate** = (words ÷ 4) + 1 s to find the text, for **Written_Lines**.

Only six lines are **mandatory spoken** audio: D-01 (6.8 s), D-02 (2.8 s), D-06 (4.4 s), D-07 (4.8 s), D-11 (2.0 s), D-12 (3.2 s), plus the 0.4 s break after D-11 — **24.4 s total** on branch 4A, branch 4B and the wrong-repair path, inside the 20–25 s budget (Requirement 61.2, 57.7). D-06 and D-07 keep the Lens_Engravings medium: the engraved text is legible on the lens and is heard in the investigator's voice reading it (Requirement 54.4).

The remaining investigator lines are **Written_Lines** shown as handwriting on their Table 5 object, held on screen for at least their Reading_Estimate, with the identical text mirrored as a Subtitle, in the Accessible_Layer and in the live region, and **not** spoken on the mandatory path (Requirement 61.1, 61.4, 61.5): D-03 (3.5 s, guestbook), D-04 (3.0 s, carbon — branch 4B only), D-05 (3.5 s, Lens_Note), D-08 (3.75 s, Annotated_Slip), D-09 (3.75 s, Annotated_Slip — wrong-repair path only), D-10 (2.75 s, Annotated_Slip).

Spoken lines play over animation/camera/backend waits wherever possible; a state that needs the next line waits for the current line to finish or be skipped (Requirement 57.2, 57.3). A Written_Line's framing Camera_Anchor and its Reading_Estimate hold are kept before any state change that needs the next line, unless the player skips (Requirement 61.5). Each discovery is carried first by a non-verbal carrier (object, light, silence, sound, camera) that starts no later than its text support (Table 9, Requirement 61.8).

### 4.2 Branch 4A timing (main path, no skips)

"Spoken" is mandatory dialogue-audio seconds in the state; "Written hold" is the Reading_Estimate a Written_Line is held (it overlaps presentation wherever the carrier allows); "Floor" is the non-dialogue minimum (animation + backend wait) that overlaps neither; "+cum" is cumulative time from T-04. Timing_Run picks each prompted choice 1.5 s after it appears.

| Story_State | Spoken (s) | Written hold (s) | Non-verbal carrier (Table 9) | Floor | +cum (s) |
|---|---|---|---|---|---|
| ARRIVAL→WARNING | D-01 6.8, D-02 2.8 (0.4 beat) = 10.0 | — | telephone rings/shakes; camera turns; T-05 legible | 0.0 | 10.0 |
| CHECK_IN_READY | — | — | slip highlighted; desk card T-06; bell in frame | 2.0 | 12.0 |
| CHECK_IN_PENDING | — | — | slip slides, pen writes ∥ after-writing POST | 2.5 | 14.5 |
| ACKNOWLEDGEMENT_LOST | — | — | pen stops; bell still; Bell_Line fails; lamp dims; ≥1.5 s silence duck; one creak; trace read ∥ | 4.0 | 18.5 |
| RETRY_DECISION | — | — | camera holds on bell; T-07/T-08 captions; choice 1.5 s | 1.5 | 20.0 |
| UNSAFE_RETRY_PENDING | — | — | first slip aside, fresh slip, second signing ∥ slip issue + send-receipt POST | 2.5 | 22.5 |
| DUPLICATE_CONFIRMED | — | D-03 3.5 | Muffled_Bell, Missing_Key drop, two signatures, footsteps, Light B | 4.0 | 26.5 |
| APPARITION_MANIFESTED | — | — | camera to mirror; Apparition emerges ≥1 s; T-11 | 2.5 | 29.0 |
| BHOOT_VISION_READY | — | D-05 3.5 | lens pulses; Lens_Note turns up; T-13 | 2.0 | 31.0 |
| REALITY_REVEAL | D-06 4.4, D-07 4.8 = 9.2 | — | 6 T-14 labels + event paths ∥ trace/carbon reads | 2.0 | 42.2 |
| ROOT_CAUSE_DISCOVERED | — | — | beat; look to slips | 1.0 | 43.2 |
| REPAIR_DECISION | — | D-08 3.75, D-10 2.75 | Annotated_Slip revealed between two choice slips; choose T-16 (1.5 s) | 3.0 | 48.7 |
| SAFE_REPLAY_PENDING | — | — | desk rewinds; storm/Bell_Line fail again ∥ after-writing + ack-lost + safe-retry; T-17/T-18 | 6.0 | 54.7 |
| REPAIR_VERIFICATION_PENDING | — | — | one Room_Token (Original_Receipt); Held_Bell ∥ verify read (+ bounded re-read) | 2.5 | 57.2 |
| REPAIR_VERIFIED→EXORCISM | D-11 2.0, D-12 3.2 (0.4 beat) = 5.6 | — | dissolution 2–6 s ∥ speech; Clear_Bell; clock past 12; dawn blend | 1.0 | 62.8 |
| CASE_COMPLETE | — | — | settle on original slip; T-19/T-20; Case_Report | 2.0 | 64.8 |

**Predicted 4A Timing_Run ≈ 65 s** (mandatory spoken 24.4 s + non-overlap floor ≈ 40.4 s; the 13.5 s of 4A Written_Line holds — D-03, D-05, D-08, D-10 — overlap presentation and are not added again). A first-time player with slower choices lands around **75–88 s**. Both sit inside the tightened 60–90 s acceptable band (Requirement 23.1). If a Timing_Run measures below 60 s the holds listed in Requirement 23.6 are lengthened; above 90 s the non-dialogue durations of Requirement 23.5 are shortened without cutting any line.

### 4.3 Branch 4B timing (investigate first)

4B replaces 4A's single incident retry (from RETRY_DECISION) with a carbon read plus a labelled reconstruction, then rejoins the shared path at APPARITION_MANIFESTED and runs identically from BHOOT_VISION_READY onward (Requirement 22.3).

| Added/changed states | Spoken (s) | Written hold (s) | Non-verbal carrier | Extra floor (s) |
|---|---|---|---|---|
| CARBON_EVIDENCE | — | D-04 3.0 | carbon sheet lifts, shows first Entry Slip_Id/Receipt/Saved_Time | +2.5 (carbon read + lift) |
| RECONSTRUCTION_READY | — | — | T-12 label "controlled replay on separate records"; choice 1.5 s | +1.5 |
| UNSAFE_RETRY (reconstruction) | — | D-03 3.5 (reconstruction) | new Page_Id after-writing + ack-lost + send-receipt; Muffled_Bell/footsteps/Light B/Apparition with reconstruction label | +6.0 |

4B adds ≈ 13–16 s over 4A (D-04 read mostly overlaps the carbon lift; the reconstruction repeats the duplicate beat on its own Page_Id). **Predicted 4B Timing_Run ≈ 80 s**, a first-time player ≈ **95–108 s**, within the 110 s allowance for 4B (Requirement 23.1). Mandatory spoken dialogue stays 24.4 s because the added lines are Written (Requirement 61.2).

### 4.4 Timing guarantees

- No countdown is ever shown; player choices have no time limit (Requirement 57.5, 23.3).
- Intentional_Silence reached within 30 s of T-04 (≈18.5 s here) and BHOOT_VISION_READY within 60 s (≈31 s here) (Requirement 23.2).
- Mandatory spoken dialogue totals 24.4 s on both branches and the wrong-repair path, inside the 20–25 s budget (Requirement 61.2); the Timing_Run's environmental-storytelling Build_Check asserts ≤ 25 s (Requirement 61.11).
- Every Written_Line is held for at least its Reading_Estimate at its framing anchor before any state change that needs the next line (Requirement 61.5); optional Written_Line narration (P2, off by default) passes through the same states and holds (Requirement 61.6, 61.7).
- The design's timing table above is the baseline the Timing_Run compares against for branch 4A, branch 4B and the wrong-repair path (Requirement 57.1, 57.6).

---

## 5. Narrative State Machine

The Story_Director is a pure module (Requirement 9.3). State is `{ name, context }`; `dispatch(event)` returns the next state and a list of side-effect intents (requests to send, Story_Events to emit, camera/lighting/audio intents) that the host executes. Technical transitions fire **only** on backend evidence; timers produce only `TICK` events for pacing, hint escalation, and request timeouts (Requirement 9.4).

### 5.1 State diagram

```mermaid
stateDiagram-v2
  [*] --> LOADING
  LOADING --> READY: assets ready
  READY --> ARRIVAL: T-04
  ARRIVAL --> WARNING: camera at desk
  WARNING --> CHECK_IN_READY: recording ends/skipped
  CHECK_IN_READY --> CHECK_IN_PENDING: select slip
  CHECK_IN_PENDING --> ACKNOWLEDGEMENT_LOST: reply-withheld in trace
  CHECK_IN_PENDING --> ERROR_RECOVERY: no evidence / read fails
  ACKNOWLEDGEMENT_LOST --> RETRY_DECISION: T-08 shown
  RETRY_DECISION --> UNSAFE_RETRY_PENDING: T-09 (4A)
  RETRY_DECISION --> CARBON_EVIDENCE: T-10 (4B)
  CARBON_EVIDENCE --> RECONSTRUCTION_READY: D-04 ends
  RECONSTRUCTION_READY --> UNSAFE_RETRY_PENDING: T-12 (new page)
  UNSAFE_RETRY_PENDING --> DUPLICATE_CONFIRMED: two Entries confirmed
  UNSAFE_RETRY_PENDING --> ERROR_RECOVERY: 409 / error
  DUPLICATE_CONFIRMED --> APPARITION_MANIFESTED: presentation done
  APPARITION_MANIFESTED --> BHOOT_VISION_READY: T-11 shown
  BHOOT_VISION_READY --> REALITY_REVEAL: lens; trace+carbon ok
  REALITY_REVEAL --> ROOT_CAUSE_DISCOVERED: 6 labels + D-06/D-07
  ROOT_CAUSE_DISCOVERED --> REPAIR_DECISION: enter
  REPAIR_DECISION --> REPAIR_DECISION: T-15 (warn, D-09)
  REPAIR_DECISION --> SAFE_REPLAY_PENDING: T-16
  SAFE_REPLAY_PENDING --> REPAIR_VERIFICATION_PENDING: idempotent retry confirmed (HTTP 200 + Original_Receipt)
  REPAIR_VERIFICATION_PENDING --> REPAIR_VERIFIED: DUAL GATE — passed verify AND verify.receipt == Safe_Retry 200 Original_Receipt
  REPAIR_VERIFICATION_PENDING --> ERROR_RECOVERY: passed verify but no 200 / receipt mismatch (Req 20.9)
  REPAIR_VERIFICATION_PENDING --> ERROR_RECOVERY: failed / verifier request error (Req 19.9)
  REPAIR_VERIFIED --> EXORCISM: enter
  EXORCISM --> CASE_COMPLETE: T-20 shown
  ERROR_RECOVERY --> CHECK_IN_READY: recover (restart session)
  CASE_COMPLETE --> [*]
```

### 5.2 State definition table

Each state holds entry condition, Objective, interactions, Camera_Anchor, Lighting_State, Tension (0–3), audio, dialogue medium, backend prerequisite, exit, error recovery, and Accessible_Layer behaviour (Requirement 9.2). Abbreviated here; the full table lives in code as a data object the tests read.

| State | Objective | Camera | Light | Tension | Backend prerequisite | Exit |
|---|---|---|---|---|---|---|
| LOADING | — | OPENING | A | 0 | none | assets ready |
| READY | — | OPENING | A | 1 | none | T-04 |
| ARRIVAL | O-01 (pending) | DESK | A | 1 | none | camera arrives |
| WARNING | O-01 | TELEPHONE | A | 1 | none (previous-incident artifact) | D-02 ends/skip |
| CHECK_IN_READY | O-02 | DESK/SLIP | A | 1 | Scenario_Issuer page issued | select slip |
| CHECK_IN_PENDING | O-02 | SLIP | A | 2 | check-in sent | trace evidence |
| ACKNOWLEDGEMENT_LOST | O-03 (pending) | BELL | A | 3 | `reply-withheld` in trace | T-08 shown |
| RETRY_DECISION | O-03 | BELL | A | 2 | — | T-09 / T-10 |
| CARBON_EVIDENCE | (4B obj) | CARBON | A | 1 | carbon read holds first Entry | D-04 ends |
| RECONSTRUCTION_READY | (4B obj) | CARBON | A | 1 | — | T-12 |
| UNSAFE_RETRY_PENDING | O-04 (pending) | SLIP | A | 2 | slip issued, retry sent | two Entries |
| DUPLICATE_CONFIRMED | O-04 (pending) | GUESTBOOK | B | 3 | two Entries, diff Slip_Ids, same guest | presentation done |
| APPARITION_MANIFESTED | O-04 | MIRROR | B | 3 | prior event emitted | T-11 shown |
| BHOOT_VISION_READY | O-05 | BHOOT_VISION | B | 2 | — | lens activate |
| REALITY_REVEAL | O-05 | BHOOT_VISION | B | 2 | trace + carbon reads ok | 6 labels + D-07 |
| ROOT_CAUSE_DISCOVERED | O-05 | BHOOT_VISION | B | 2 | — | enter repair |
| REPAIR_DECISION | O-06 | REPAIR | B | 2 | — | T-16 |
| SAFE_REPLAY_PENDING | O-07 | REPAIR | B | 2 | replay page issued; after-writing + ack-lost + safe-retry | idempotent retry |
| REPAIR_VERIFICATION_PENDING | O-07 | REPAIR | B | 3 | Safe_Retry 200 carrying Original_Receipt | verifier result |
| REPAIR_VERIFIED | O-07 | RESTORED | B→C | 1 | **dual gate**: passed verify AND verify.receipt == Safe_Retry 200 Original_Receipt | enter exorcism |
| EXORCISM | — | RESTORED | C | 0 | — | T-20 shown |
| CASE_COMPLETE | O-08 | RESTORED | C | 0 | — | (end / replay) |
| ERROR_RECOVERY | recovery text | hold current | hold | 1 | — | recover action |

Objectives for states not in Table 2 (CARBON_EVIDENCE, RECONSTRUCTION_READY, ERROR_RECOVERY) follow Table 2's rules: CARBON_EVIDENCE → "Read the carbon copy of your signature."; RECONSTRUCTION_READY → "Reconstruct the previous mistake safely."; ERROR_RECOVERY → the plain recovery sentence of Requirement 43.3.

### 5.3 Core rules

- **Evidence gate.** DUPLICATE_RECORD_CONFIRMED, APPARITION_MANIFESTED, IDEMPOTENT_RETRY_CONFIRMED, REPAIR_VERIFICATION_PASSED, CASE_COMPLETED are emitted only with Table 3 evidence (Requirement 10.1, 10.2).
- **Unknown events ignored.** An event the current state does not accept leaves the state unchanged and sends no request (Requirement 9.5).
- **Animation/evidence handshake.** If evidence arrives before the animation finishes, hold the next state until the animation finishes or is skipped; if the animation finishes first, show a waiting presentation until evidence or timeout (Requirement 9.6, 9.7).
- **Settings invariance.** Reduced_Motion, muted, skipped animation, and LOW pass through the same states and requests (Requirement 9.8). This is enforced by a test that runs the director with each flag and asserts identical state/request sequences.
- **Branch convergence.** 4A and 4B both reach APPARITION_MANIFESTED and share everything from BHOOT_VISION_READY onward (Requirement 22.3).
- **Verified-ending dual gate.** No part of the Verified_Ending (Clear_Bell, D-11/D-12, exorcism dissolution, dawn/Lighting_State C, T-19 CASE SOLVED) starts unless **both** hold for the current Replay_Session: (a) the Safe_Retry received an HTTP 200 carrying the Original_Receipt, and (b) the Replay_Verifier returned `passed` with `receipt` equal to that Original_Receipt. A 200 alone holds the Held_Bell (pending); a `passed` result whose receipt does not match, or that arrives with no 200, drives ERROR_RECOVERY; neither alone advances. This is enforced by Property 19 over all outcome combinations (Requirement 20.7–20.11, 8.6).
- **Readiness gate.** The Story_Director issues no Scenario_Issuer, Slip_Issuer or Check_In request until a Health_Check of the current page load has returned HTTP 200 with a valid body; T-04 and WARNING (which need no Desk_Server) run before that, and the registration slip stays disabled until readiness (Requirement 62.7, 62.8). A failed or slow Health_Check keeps the current Story_State and repeats every 3–5 s rather than entering ERROR_RECOVERY under the 20 s timeout (Requirement 62.11).
- **Restart safety.** Any `unknown-scenario` reply for a Page_Id of the current playthrough drives ERROR_RECOVERY with the single recovery action "Start a new night"; after it the Story_Director sends no further request on the old Page_Ids and reuses none of their Slip_Ids, Receipts or Event_Ids, and compares Receipts/Event_Ids only within the Page_Id that produced them (Requirement 63.6, 63.8, 63.10).

---

## 6. Visual Effects Architecture

Each effect names a P0 simplified version (must ship) and a P1/P2 upgrade. All effects are driven by Story_Events; none starts without its event (Requirement 58.7). The preset matrix at the end says what runs at LOW/BALANCED/HIGH.

| Effect | P0 (simplified) | P1 upgrade | P2 upgrade |
|---|---|---|---|
| Rain | Instanced line segments behind the window, one wind direction; CSS streaks on glass | Window droplets, depth streaks, intensity drop in C | Refraction on glass |
| Haze / dust | Single large soft-alpha sprite near lamp; thin exponential fog | Dust motes as instanced points near lights | Volumetric light shafts (§35) |
| Oil-lamp flame | Emissive billboard + point light with scripted flicker (noise-driven intensity) | Shaped flame mesh, flicker grows on supernatural events | — |
| Paper / carbon | Slide + rotate transforms; carbon sheet lifts via rotation | Bend with a simple vertex offset; thickness shadow | Cloth-like sim (not planned) |
| Bell | Static bell mesh; striker rotates (Muffled short, Clear full, Held raised) | Damped physical wobble | — |
| Apparition | Translucent faceless humanoid (low-poly), fade-in opacity over ≥1 s | Fresnel rim + animated noise opacity + particle wisps | Noise-dissolve shader reaction to player |
| Mirror reveal | Apparition drawn as a flat billboard inside the mirror frame facing the camera | Secondary camera render-to-texture | Real-time planar reflection (§35) |
| Bhoot_Vision | Circular screen-space mask: inside the disc, Hero_Objects swap to an emissive/wireframe override material; outside stays normal | Edge-detect post pass, lens distortion | Full render-target composite |
| Event-flow paths | Emissive line segments drawn between object screen anchors in Event_Id order | Animated dash flow + soft tone per path | — |
| Dissolution | Apparition opacity → 0 plus a burst of instanced points drifting to the slip/lens over 2–6 s | Noise-based dissolve shader | — |
| Dawn transition | Lerp light colours/intensities A/B→C over 1–4 s; rain intensity down | Sky colour grade, bloom easing | — |

### 6.1 Bhoot_Vision technique choice

For a no-build vanilla setup the **circular screen-space mask with per-object material override** is the most reliable (no render targets, no custom post-processing pipeline to debug):

- Keep a map `object → {realMaterial, spectralMaterial}`. On activation, within a CSS/DOM circular overlay centred on the lens, swap the listed Hero_Objects to their `spectralMaterial` (emissive wireframe or spectral standard material) and keep everything else normal (Requirement 18.2).
- The circle is a DOM/`<canvas>` overlay element tracking the lens screen position, so "inside/outside the lens" is a 2D clip the tests can assert without reading GPU pixels.
- The LOW fallback (Requirement 18.9) is the same object set with a selective material change plus readable text annotations and **no** circular shader — identical objects, order, labels, and values.

See §9 for the full Bhoot_Vision data flow.

### 6.2 Preset matrix

| Feature | LOW | BALANCED | HIGH |
|---|---|---|---|
| Device pixel ratio cap | 1.0 | 1.5 | 2.0 |
| Shadow-casting lights | 0 (contact-shadow blobs only) | 1 (lamp) | 2 (lamp + window) |
| Rain | CSS streaks only | instanced + glass streaks | + droplets |
| Dust/haze | fog only | fog + 1 sprite | + instanced motes |
| Apparition | opacity fade | + Fresnel/noise | + particle wisps |
| Mirror | billboard | billboard | render-target reflection |
| Bhoot_Vision | material swap + annotations | circular mask + material swap | + edge-detect/distortion |
| Dissolution | opacity + few points | opacity + points | noise-dissolve shader |
| Bloom | off | selective emissive only | selective + stronger |

LOW preserves object interaction, story, evidence values, the Apparition, Bhoot_Vision meaning, and repair verification (Requirement 38.3). Contact shadows (a soft blob texture under each Hero_Object) are present at every preset (Requirement 28.8).

---

## 7. Audio Cue Mapping

The Audio_Director extends `sound.js`: it keeps the gesture-gated AudioContext, off-by-default sound, and procedural synthesis, and adds buses, panning, ducking, and dialogue. Four buses feed a master gain with a limiter/analyser to keep peaks below 0 dBFS (Requirement 37.5): **dialogue**, **sfx**, **ambience**, **tension**. While dialogue plays, ambience+sfx duck ≥6 dB (Requirement 37.3); the loudest cue stays below clipping.

| Cue | Trigger state/event | Source position | Method (bus) | Level / ducking |
|---|---|---|---|---|
| Rain ambience | T-04 with sound on | non-positional bed | filtered noise loop, extend `noiseBuffer` (ambience) | base bed; −12 dB during silence |
| Distant wind / creaks | ambient, random | subtle pan | noise bursts + lowpass (ambience) | low |
| Telephone ring | WARNING | telephone (−0.9,1.05,−0.15) | mechanical ring: detuned square + envelope (sfx, panned) | ducks ambience |
| Investigator voice — Spoken only (D-01, D-02, D-06, D-07, D-11, D-12) | per Table 5 medium | telephone / lens / bell mechanism | **owner-recorded file** (or Placeholder_Bed) through a runtime band-pass; Written_Lines D-03/D-04/D-05/D-08/D-09/D-10 are on-object text, never spoken (dialogue) | ducks all others ≥6 dB |
| Slip slide / pen / carbon lift / slip choice | matching animation | desk | procedural paper/scratch noise (sfx) | within 100 ms of anim (Requirement 36.9) |
| Intentional_Silence | ACKNOWLEDGEMENT_LOST | — | duck ambience ≥12 dB for ≥1.5 s + one wood creak (ambience/sfx) | the point is the drop (Requirement 36.10) |
| Muffled_Bell | DUPLICATE_RECORD_CONFIRMED | bell (0.72,1.05,−0.05) | short damped detuned strike (sfx, panned) | distinct from Clear |
| Footsteps ×2–3 | DUPLICATE_CONFIRMED presentation | ≥2 points behind camera, ≥1.5 m apart | filtered thuds with Web Audio panner (sfx) | after Muffled_Bell (Requirement 55.5, 36.11) |
| Lens activation + motif | BHOOT_VISION_ACTIVATED | lens | resonant sweep, timbre unlike ambience (sfx/tension) | (Requirement 36.12) |
| Event-path tone | each REALITY_REVEAL path | — | soft sine per path (tension) | low |
| Held_Bell (no sound) | IDEMPOTENT_RETRY_CONFIRMED | bell | silent; caption only | — |
| Clear_Bell | EXORCISM | bell | bright sustained strike (sfx) | only in EXORCISM/CASE (Requirement 20.4) |
| Morning ambience / birds | Lighting_State C | bed | fade rain ≥2 s, add birds (ambience) | (Requirement 36.14) |

### 7.1 Cue_Sheet (Requirement 36.16)

Every audio cue, with its exact line text or sound description, spatial source (object position from §2, or "non-positional"), trigger (Story_State entry or Story_Event), duration, bus, level, transition in/out, and priority. Positions are metres in the §2 coordinate frame. "Duck" entries reference the dialogue duck of Requirement 37.3.

| Cue id | Text / sound | Source (x,y,z) | Trigger | Duration | Bus | Level / notes | In → out | P |
|---|---|---|---|---|---|---|---|---|
| A-RAIN | rain bed (filtered noise loop) | non-positional | T-04 with Sound on | loop | ambience | base bed; −12 dB in silence | 1.5 s fade → 2 s fade | P0 |
| A-WIND | distant wind / creaks | subtle pan | ambient, random | 2–5 s bursts | ambience | low | crossfade 0.5 s | P1 |
| S-RING | antique mechanical ring | telephone (−0.90,1.05,−0.15) | enter WARNING | ~2.5 s | sfx | ducks ambience; panned | cut → 0.2 s | P0 |
| V-D01 | "If the bell stays silent, look beneath your signature. Whatever you do, remember the original slip." | telephone | WARNING, after ring | 6.8 s | dialogue | telephone band-pass; ducks others ≥6 dB | cut → cut | P0 |
| V-D02 | "That's how the other guest found me." | telephone | 0.4 s beat after D-01 | 2.8 s | dialogue | telephone band-pass | 0.4 s beat → cut | P0 |
| S-SLIP | slip slide | desk (0.0,1.02,0.08) | CHECK_IN_REQUESTED anim | ~0.4 s | sfx | within 100 ms of anim | cut → cut | P0 |
| S-PEN | pen writing | desk | signing anim | ~1.2 s | sfx | within 100 ms of anim | cut → cut | P0 |
| S-SILENCE | Intentional_Silence duck + one wood creak | non-positional / desk | enter ACKNOWLEDGEMENT_LOST | ≥1.5 s | ambience/sfx | ambience −≥12 dB within 0.5 s, hold ≥1.5 s before T-08 | fast duck → slow return | P0 |
| S-MUFFLED | Muffled_Bell (damped, detuned strike) | bell (0.72,1.05,−0.05) | DUPLICATE_RECORD_CONFIRMED | ~0.6 s | sfx | panned; distinct from Clear | cut → damped tail | P0 |
| S-FOOT | 2–3 footsteps | ≥2 points behind camera, ≥1.5 m apart | DUPLICATE_CONFIRMED presentation, after Muffled_Bell | ~1.5 s | sfx | Web Audio panner | cut → cut | P0 |
| S-CARBON | carbon sheet lift | desk (0.0,1.015,0.08) | CARBON_EVIDENCE anim (4B) | ~1.0 s | sfx | within 100 ms of anim | cut → cut | P0 |
| S-LENS | lens activation + transition motif | lens (−0.48,1.03,0.12) | BHOOT_VISION_ACTIVATED | ~1.5 s | sfx/tension | timbre unlike ambience | cut → fade | P0 |
| V-D06 | "The first signature was never lost. Only its confirmation was." | lens | REALITY_REVEAL, after 6th T-14 label | 4.4 s | dialogue | lens-engraving treatment; ducks others | cut → cut | P0 |
| V-D07 | "The second slip didn't recover the first guest. It created another." | lens | after D-06 | 4.8 s | dialogue | lens-engraving treatment | cut → cut | P0 |
| S-PATH | soft tone per event path | non-positional | each REALITY_REVEAL path | ~0.4 s each | tension | low | cut → cut | P1 |
| S-HELD | Held_Bell (silent; caption only) | bell | IDEMPOTENT_RETRY_CONFIRMED | — | — | no sound; Caption | — | P0 |
| S-CLEAR | Clear_Bell (bright sustained strike) | bell | enter EXORCISM | ~2.0 s | sfx | only in EXORCISM/CASE_COMPLETE | cut → long tail | P0 |
| V-D11 | "You didn't defeat a ghost." | bell mechanism | EXORCISM, after Clear_Bell | 2.0 s | dialogue | bell-recording treatment | cut → 0.4 s beat | P0 |
| V-D12 | "You stopped the system from remembering you twice." | bell mechanism | 0.4 s beat after D-11 | 3.2 s | dialogue | bell-recording treatment | 0.4 s beat → cut | P0 |
| A-MORN | morning ambience / birds | non-positional | Lighting_State C | loop | ambience | fade rain ≥2 s, add birds | 2 s crossfade | P0 |
| S-CONN | Connection_Status cue (low lamp hum, no bell) | non-positional | no Health_Check yet | until ready | ambience | distinct from Bell_Line fail/silence | fade → fade | P0 |

The Build_Check asserts every cue the Audio_Director plays on branch 4A and 4B is in this Cue_Sheet with the same trigger and bus, and that each Spoken_Line's recording or Placeholder_Bed lasts its Speech_Estimate within ±15 % (Requirement 36.21).

### 7.2 Recording_Guide for the six Spoken_Lines (Requirement 36.17)

For the owner recording D-01, D-02, D-06, D-07, D-11, D-12:

- **Character/tone:** a tired, careful previous investigator speaking low and close, unsettled but controlled — addressing a stranger who will arrive later. Not theatrical, no horror-voice performance.
- **Pace:** about 2.5 words per second, so each take trimmed of leading/trailing silence lasts its Speech_Estimate within ±15 %.
- **Pauses:** a 0.4 s beat at each sentence break inside a line; a beat before **D-02** (after D-01) and before **D-12** (after D-11); hold D-06 → D-07 as two engraving lines.
- **Mic & room:** 15–25 cm from the mic, slightly off-axis; a quiet, soft-furnished room with no audible reverb, fan or traffic. A phone recording in such a room is acceptable.
- **Master & delivery:** record a 48 kHz mono **WAV** master per line; deliver a compressed file that current desktop Chrome, Firefox **and** Safari all decode — prefer **MP3** (`.mp3`) or **AAC/M4A** (`.m4a`); **do not** ship Ogg/Vorbis-only, which Safari does not reliably decode. No filter, reverb or music baked in.
- **Loudness:** about **−18 LUFS** integrated (±1 LU) with true peak at or below **−1 dBTP**.
- **File names:** one file per line by ID — `D-01.mp3`, `D-02.mp3`, `D-06.mp3`, `D-07.mp3`, `D-11.mp3`, `D-12.mp3` under `static/assets/voice/`.
- **Runtime treatment, not baked in:** the Audio_Director applies the medium treatment in Web Audio at playback — a telephone band-pass of about **300–3,400 Hz** plus light saturation for the Telephone_Recording (D-01, D-02), and the Cue_Sheet treatments for the Lens_Engravings voice (D-06, D-07) and the Bell_Recording (D-11, D-12) (Requirement 36.18). This keeps one clean master reusable across media.

### 7.3 Placeholder_Bed and graceful absence (Requirement 36.19, 36.20, 36.15, 57.4)

- **Subtitles are always shown** for every dialogue line and the experience is fully understandable muted (Requirement 40.3, 40.4).
- **Development never waits for recordings.** While no recording of a Spoken_Line is listed in the Asset_Manifest, the Audio_Director plays a **Placeholder_Bed** — a wordless procedural telephone-line bed (filtered hiss with an unintelligible murmur envelope, no synthetic or recorded words) lasting that line's Speech_Estimate (±0.1 s) through the line's medium treatment, together with the Subtitle, so the Timing_Run stays valid.
- **Missing/failed file is silent and safe.** If a listed recording is missing or fails to load, the line's Subtitle is shown for at least its Speech_Estimate with no error message and the story continues (Requirement 36.15, 57.4).
- **No `.ogg` voice delivery** is planned anywhere; any earlier Ogg plan is replaced by MP3/M4A per §7.2.

---

## Data Models

This is the data-model half of the owner's requested section 8 (backend event contracts); the endpoints follow under "Backend Event Contracts".

The Desk_Server stays Python standard library only (Requirement 1.5). All additions are create/read only (Requirement 3.6). Existing `/api/check-in` and `/api/carbon` behaviour is unchanged for Unissued_Page_Ids so the 21 baseline tests and `guestbook.py` stay valid (Requirement 3.9, 1.1).

### Schema additions (additive only)

Existing tables `stays` and `events` are unchanged, including `UNIQUE(page, slip)`, WAL mode, and the single transaction in `register_logged`. Two new tables are added with `CREATE TABLE IF NOT EXISTS` so an existing database keeps every Entry and Event (Requirement 1.2, 1.3, 3.7, 7.8):

```sql
CREATE TABLE IF NOT EXISTS scenarios (
    page      TEXT PRIMARY KEY,   -- version-4 UUID
    kind      TEXT NOT NULL,      -- 'incident' | 'reconstruction' | 'replay'
    created_at TEXT NOT NULL      -- iso_millis()
);
CREATE TABLE IF NOT EXISTS slips (
    page      TEXT NOT NULL,
    slip      TEXT NOT NULL,      -- <= 12 chars, unique within page
    issued_at TEXT NOT NULL,
    PRIMARY KEY (page, slip)
);
```

A Page_Id is "issued" iff it exists in `scenarios`. A Slip_Id is "issued for a page" iff `(page, slip)` exists in `slips`. Issuing uses parameterised SQL (Requirement 44.2) and a `UNIQUE`/`PRIMARY KEY` to guarantee distinctness.

## Backend Event Contracts

New endpoints required by the requirements, with request/response schemas and the event-to-effect mapping (owner's requested section 8, endpoints half).

### Endpoints

All API responses send `Cache-Control: no-store`, return JSON, and keep the per-request error guard (500 on unexpected error, server keeps serving) (Requirement 1.4, 43.7).

**`POST /api/scenarios`** — Scenario_Issuer (Requirement 3.7, 3.8)
- Request: `{"kind": "incident"|"reconstruction"|"replay"}`, body rules of Requirement 1.4.
- 200: `{"page": "<uuid4>", "kind": "<kind>"}`; stores the row.
- 400: unknown kind or invalid body; stores nothing.

**`POST /api/slips`** — Slip_Issuer (Requirement 4.5, 4.6)
- Request: `{"page": "<issued page>"}`.
- 200: `{"page": "...", "slip": "<=12 chars>"}`, distinct from every slip already issued on that page.
- 400: Unissued_Page_Id or invalid body; stores nothing.
- Slip generation: a short unique token, e.g. `"S-" + base36(counter for that page)` derived from `SELECT count(*) FROM slips WHERE page=?` inside the insert transaction, retrying on the rare `UNIQUE` collision. ≤12 chars guaranteed.

**`POST /api/check-in`** — unchanged contract plus issued-id enforcement (Requirement 4.7, 1.1)
- Existing validation and outcomes preserved. Added rule: if the Page_Id is issued (in `scenarios`) but the Slip_Id is **not** in `slips` for that page → 400 JSON error, no Entry, no Event. Unissued_Page_Ids keep baseline behaviour untouched.
- Faults remain exactly `send-receipt` and `after-writing` (Requirement 6.1).

**`GET /api/carbon?page=`** — Carbon_Reader, unchanged; still records one `carbon-read` Event with the returned count through its write connection (Requirement 7.7).

**`GET /api/trace?page=`** — Trace_Reader (Requirement 7.1–7.3)
- One `page` param, 1–150 chars → 200 with the page's Events in ascending Event_Id order, read-only connection, no Event/Entry added.
- Missing/repeated/empty/>150 → 400 JSON error. Reuses `tests/support.py` `trace()`, `trace_raw()`, `all_events()`.

**`GET /api/verify?page=`** — Replay_Verifier (Requirement 8)
- Reads the page's Entries and Events through a read-only connection; adds nothing.
- Returns a Verification_Result (see 8.4). 400 on bad `page` (same rules as trace).
- Implements the bounded re-read: if the second attempt's reply Event is missing at the first read, it reads again at least once within 2 s before reporting condition (c) failed (Requirement 8.8), because `reply-sent` is logged after the bytes are flushed.

**`GET /api/health`** — Health_Check (Requirement 62.5, 62.6)
- Reads nothing from `stays`/`events` and returns no Page_Id, Slip_Id, Entry or Event; it only confirms the Ledger initialised.
- 200: `{"ready": true}` with `Cache-Control: no-store` once the Ledger opened and the tables exist.
- 503: `{"error": "..."}` if the Ledger cannot be opened or initialised.
- Adds no Entry and no Event.

### 8.2a Restart detection and unknown-scenario (Requirement 63)

- **Scenario_Request marking.** The Scene_Client marks every Check_In, Slip_Issuer, Carbon_Reader, Trace_Reader and Replay_Verifier request of a Scenario_Session as a Scenario_Request (a `scenario` marker on the request; the exact mechanism is a query flag `?scenario=1` plus the issued-id check). Requests without the mark keep the baseline Requirement 3.9 behaviour for Unissued_Page_Ids.
- **Unknown Page_Id.** If a Scenario_Request names a Page_Id the Ledger does not hold in `scenarios`, the Desk_Server replies a JSON error with code `unknown-scenario` — HTTP 404 for check-in/trace/carbon/verify, HTTP 400 for the Slip_Issuer (per Requirement 4.6) — stores nothing and records no Event (Requirement 63.3). After a free-tier restart loses the SQLite file, the prior night's Page_Ids are unknown, so this is how a lost Ledger is detected rather than silently continued.
- **Idempotent init.** `Ledger.__init__` already uses `CREATE TABLE IF NOT EXISTS` and `CREATE INDEX IF NOT EXISTS`; the `scenarios` and `slips` tables are added the same way, so starting on a missing, empty or existing database keeps every existing row and yields the same schema (Requirement 63.1, 63.2). Page_Ids are random version-4 UUIDs independent of Ledger contents and process start, so a Page_Id issued before a restart is never re-issued after it (Requirement 63.9).

### 8.2b CORS and OPTIONS preflight (Requirement 62.15, 62.4)

The baseline handler answers `OPTIONS` with 404 (`do_OPTIONS = _other` → `_not_found`). When the Static_Host and the Desk_Server are different origins, a JSON `POST` triggers a CORS preflight, so the Desk_Server is extended to:

- Read an `ALLOWED_ORIGIN` environment variable (comma-separated list; empty means same-origin only). For local play served by `server.py` it is unset and no CORS headers are needed.
- On any `/api/*` response, if the request `Origin` matches `ALLOWED_ORIGIN`, add `Access-Control-Allow-Origin: <that origin>`, `Vary: Origin`, and `Access-Control-Allow-Headers: Content-Type` (Requirement 62.15). No credentials, no wildcard when an allow-list is set.
- Handle `OPTIONS /api/*` as a preflight: reply `204` with the CORS headers and `Access-Control-Allow-Methods: GET, POST, OPTIONS` when the `Origin` is allowed; keep the 404 for non-API `OPTIONS`. This replaces the baseline's blanket 404-on-OPTIONS for API paths only; a reason is recorded beside the changed browser check.
- A dropped `after-writing` connection surfaced by a platform proxy as **502** arrives with **no** CORS headers, so a cross-origin browser reports it as a network error (rejected fetch), never as a readable 502 — reinforcing that only the `reply-withheld` trace Event confirms the Lost_Acknowledgement (Requirement 6.6, 49.3).

### 8.3 Reply-sent timing race

The baseline logs `reply-withheld` before the connection closes but `reply-sent` only after the reply bytes flush, so a client can see a 200 before its `reply-sent` Event exists (noted in the requirements' baseline). The design does **not** reorder the server writes. Instead:

- The Story_Director treats the HTTP 200 as the operational outcome and does not require `reply-sent` to be present to proceed.
- The Replay_Verifier tolerates the race with the bounded re-read above (Requirement 8.8).
- On a proxy that converts a dropped `after-writing` connection into a 502, the Story_Director still confirms the Lost_Acknowledgement only through the `reply-withheld` Event from a trace read (Requirement 6.6, 49.3).

### 8.4 Verification_Result shape

```json
{
  "passed": true,
  "conditions": {"a": true, "b": true, "c": true, "d": true, "e": true},
  "failing": [],
  "counts": {"request_attempts": 2, "logical_operations": 1, "entries": 1},
  "receipt": 42,
  "slip": "S-1",
  "event_ids": {"first_received": 10, "first_outcome": 11, "withheld": 12,
                "second_received": 13, "second_outcome": 14, "reply_sent": 15}
}
```

`passed` is true only when all of conditions (a)–(e) of Requirement 8.2 hold; otherwise `passed:false` and `failing` names each failed condition (Requirement 8.3, 8.5). The Scene_Client takes every count, Receipt, and outcome it displays from this object, never from client counters (Requirement 8.7, 21.4).

### 8.5 Event_Log kinds

Unchanged set: `check-in-received`, `entry-created`, `entry-reused`, `conflict-rejected`, `reply-sent`, `reply-withheld`, `reply-failed`, `carbon-read`. No new kinds are needed; scenario/slip issuance is recorded in their own tables, not as Events (keeping the Event_Log about check-in causality).

### 8.6 Event-to-effect mapping (§25 ↔ Table 3)

| Story_Event | Backend evidence (read back) | Effect (Table 3) |
|---|---|---|
| CHECK_IN_REQUESTED | check-in sent | slip signing animation |
| ACKNOWLEDGEMENT_LOST | `reply-withheld` for this attempt in trace | Bell_Line fails; silent bell; Intentional_Silence; T-07/T-08 |
| DATABASE_COMMITTED | carbon returns Entry, or `entry-created` in trace | guestbook evidence available |
| CARBON_EVIDENCE_REVEALED | carbon read holds the session's first Entry | carbon lifts; rows shown; D-04 |
| UNSAFE_RETRY_REQUESTED | second Slip_Issuer slip sent on same page | fresh-slip animation |
| DUPLICATE_RECORD_CONFIRMED | 200 with Receipt ≠ first; carbon shows 2 Entries, diff Slip_Ids, same guest | Muffled_Bell; Missing_Key token; both signatures; D-03; footsteps; Light B |
| APPARITION_MANIFESTED | prior event emitted this session | Apparition at mirror; T-11 |
| BHOOT_VISION_ACTIVATED | trace + carbon reads succeed | lens reveal sequence |
| REPAIR_SELECTED | player chose T-16 | prepare Replay_Session |
| SAFE_REPLAY_STARTED | replay first check-in sent on new page | rewind visuals, T-18 |
| IDEMPOTENT_RETRY_CONFIRMED | 200 with the existing Entry's Receipt | one Room_Token (original Receipt); Held_Bell |
| REPAIR_VERIFICATION_PASSED | **dual gate**: Safe_Retry HTTP 200 carrying Original_Receipt **and** verifier `passed` whose `receipt` == that Original_Receipt | Verified_Ending: exorcism, dawn, Clear_Bell, D-11/D-12, CASE SOLVED |
| REPAIR_VERIFICATION_FAILED | verifier `failed` / verifier request error / verifier `passed` but receipt mismatch or no 200 | haunting stays; Held_Bell settles without ringing; no Verified_Ending; recovery |
| CASE_COMPLETED | REPAIR_VERIFICATION_PASSED emitted | Case_Report |

---

## 9. Bhoot Vision Architecture

Bhoot_Vision is the signature feature (§21): a functional observability lens, not decoration. It renders the real computational layer from server reads.

### 9.1 Rendering technique

Chosen for reliability in a no-build vanilla setup: **a circular screen-space region plus per-object material override**, with annotations drawn on a `<canvas>`/DOM overlay.

- On activation the Story_Director reads `GET /api/trace?page=` and `GET /api/carbon?page=` for the duplicate Page_Id; only when both succeed does it emit BHOOT_VISION_ACTIVATED and enter REALITY_REVEAL (Requirement 18.1).
- Inside a circular overlay centred on the lens's projected screen position, listed Hero_Objects swap to a spectral/wireframe override material; the physical room stays visible outside the circle (Requirement 18.2). No render targets or custom post pipeline, so nothing silently breaks on weaker GPUs.
- Event-flow paths are emissive line segments between object screen anchors, drawn in Event_Id order with T-14 labels (Requirement 18.4).

### 9.2 Object → technical-state mapping (Table 4)

| Physical object | Technical equivalent | State shown (from reads) |
|---|---|---|
| First slip | operation id + request attempt | first Slip_Id; its `check-in-received` Event_Id |
| Guestbook | committed records | Entry count + Receipts for the page |
| Bell + Bell_Line | acknowledgement + network path | broken with `reply-withheld` for attempt 1; Muffled_Bell with `reply-sent` 200 + second Receipt for the retry |
| Second slip | fresh operation id, same stay | second Slip_Id |
| Missing_Key | acknowledgement of the second operation | second Receipt from the 200 reply + its `reply-sent` Event |
| Apparition | unintended duplicate registration | second Entry's Slip_Id + Receipt |
| Carbon paper | evidence of an earlier commit | Entries from the carbon read |

### 9.3 Reveal order and the missing-source rule

- Reveal sequence runs automatically (no required per-object clicking): first slip → guestbook → bell → second slip → Apparition (Requirement 18.3, 18.8).
- Each T-14 label appears only when its source exists in the reads, in Event_Id order: FIRST SLIP (`check-in-received` first), DATABASE RECORD SAVED (`entry-created` first), CONFIRMATION LOST (`reply-withheld` first), NEW SLIP CREATED (`check-in-received` second), SECOND RECORD SAVED (`entry-created` second), DUPLICATE MANIFESTATION (two Entries in carbon) (Requirement 18.4).
- **A missing source is shown as missing and never drawn as an inferred or placeholder Event; if a required source is absent the Story_Director enters ERROR_RECOVERY and only the labels whose sources exist are shown** (Requirement 18.5, 18.11).
- Raw JSON/SQL is kept for the extended evidence view; the guided view shows short labels and values (Requirement 18.7, 27.2).
- Data source is always the trace/carbon endpoints for the requested Page_Id only (Requirement 3.4).

### 9.4 LOW fallback

At LOW, or where the circular shader is unavailable, Bhoot_Vision uses a selective material change plus readable annotations with the same objects, order, labels, and values (Requirement 18.9). The non-WebGL Fallback_Scene shows the same evidence as annotated text and the T-14 sequence (Requirement 41.3).

---

## 10. Asset Manifest

Procedural-first: geometry built in code, textures drawn on `<canvas>`, audio synthesised. The manifest lists every non-code asset and vendored library (Requirement 45.1). Nothing below is marked obtained unless it already exists in the repo; items to be created are marked "to build". The manifest file ships as `bhoottrace/static/assets/ASSET_MANIFEST.md` and a machine-readable `assets.json`.

| Name | Purpose | Source | Author | Licence | Attribution | Local path | Modifications | Optimisation |
|---|---|---|---|---|---|---|---|---|
| Three.js r187 | 3D engine | npm `three@0.187.0` `build/three.module.js` | three.js authors | MIT | MIT text in `vendor/three/LICENSE` | `static/vendor/three/three.module.js` | none | single ES module, no examples |
| Room geometry | desk, book, bell, phone, lens, mirror, lamp, clock, chair, rack, lantern | procedural (code) | project | original | n/a | `static/renderer3d.js`, `static/geometry/*.js` | built in code | low-poly, reused materials |
| Wood/brass/paper/leather textures | PBR maps | `<canvas>` generated | project | original | n/a | generated at runtime | procedural | small canvas sizes, mipmaps |
| Contact-shadow blob | fake soft shadow | `<canvas>` radial alpha | project | original | n/a | generated | procedural | one reused texture |
| Rain/dust sprites | particles | `<canvas>` | project | original | n/a | generated | procedural | instanced |
| Procedural SFX | rain, bell, footsteps, lens, paper | Web Audio (extends `sound.js`) | project | original | n/a | `static/audio-director.js` | synthesised | no files |
| Investigator voice (Spoken: D-01, D-02, D-06, D-07, D-11, D-12) | dialogue | **owner-recorded (to record)** or licensed | owner | owner recording / stated licence | credited in-app | `static/assets/voice/D-01.mp3` … (`.mp3` or `.m4a`, to add) | band-pass at runtime | mono, 48 kHz master; optional (subtitles + Placeholder_Bed cover absence) |
| External_Assets (CC0, P0 Realism_Floor) | photo-based maps on 6 surfaces | Poly Haven / ambientCG (CC0) | respective (see below) | CC0 1.0 | optional credit in-app | `static/assets/tex/<name>/` (only if obtained) | resized to 1K, converted to `.webp` | ≤ 8 MB served total; procedural until loaded |

### 10.1 External_Asset candidates (Requirement 60.12, 60.13)

The Realism_Floor allows **at most 6 CC0 texture sets, ≤ 8 MB served (compressed) in total**. Each set is one material's colour map plus a roughness and/or normal map, resized to **1K** and delivered as `.webp`. None is marked obtained; each is **to obtain** and listed in the Asset_Manifest only once it is in the repo. Sizes are the estimated served `.webp` total (colour + normal + roughness) after converting the published 1K JPGs (≈ 0.6× of the JPG size); the JPG baseline is noted for reference.

| # | Surface | Candidate (CC0) | Source | Author(s) | Maps picked (1K) | Est. served `.webp` |
|---|---|---|---|---|---|---|
| 1 | Aged desk wood | `wood_table_worn` | [Poly Haven](https://polyhaven.com/a/wood_table_worn) | Dimitrios Savva, Rico Cilliers | Diffuse + nor_gl + Rough (JPG ≈ 2.1 MB) | ≈ 1.3 MB |
| 2 | Floor (Kerala red-oxide / terracotta) | `terracotta_floor_tiles` | [Poly Haven](https://polyhaven.com/a/terracotta_floor_tiles) | Dimitrios Savva | Diffuse + nor_gl + Rough (JPG ≈ 1.8 MB) | ≈ 1.1 MB |
| 3 | Lime plaster wall | `beige_wall_001` | [Poly Haven](https://polyhaven.com/a/beige_wall_001) | Dimitrios Savva, Rico Cilliers | Diffuse + nor_gl + Rough (JPG ≈ 0.33 MB) | ≈ 0.2 MB |
| 4 | Tarnished brass / worn metal | `Metal048B` (dirty gold) | [ambientCG](https://ambientcg.com/a/Metal048B) | Lennart Demes (ambientCG) | Color + NormalGL + Roughness (JPG ≈ 1.3 MB) | ≈ 0.8 MB |
| 5 | Leather (guestbook cover) | `brown_leather` | [Poly Haven](https://polyhaven.com/a/brown_leather) | Rob Tuytel | Diffuse + nor_gl + Rough (JPG ≈ 2.0 MB) | ≈ 1.2 MB |
| 6 | Paper (slips, pages, carbon) | `Paper006` | [ambientCG](https://ambientcg.com/a/Paper006) | Lennart Demes (ambientCG) | Color + NormalGL + Roughness (JPG ≈ 2.2 MB) | ≈ 1.3 MB |

Estimated served total ≈ **5.9 MB** `.webp`, inside the 8 MB budget with headroom. Paper (#6) is the first to drop to its procedural `<canvas>` material if the budget or loading targets are pressed, since paper reads convincingly from procedure. Alternatives of equivalent licence: floor `wood_planks` (Amal Kumar) or `red_laterite_soil_stones`; brass `Metal042B`; leather ambientCG `Leather033A`. ambientCG attribution text, where credited: "Created using <asset> from ambientCG.com, licensed under CC0 1.0 Universal." Content rephrased for compliance with licensing restrictions.

Rules honoured: only licences permitting a public open-source hackathon entry (CC0 here, Three.js MIT text vendored); every object renders with its procedural material until its External_Asset loads and keeps the procedural material if loading fails (Requirement 60.14, 45.5); procedural substitutes used if any set cannot be obtained; the Asset_Manifest lists only assets actually present; credits view reachable from settings/Case_Report (Requirement 45.2–45.5).

### 10.2 Believable hero-object form from procedural geometry (Requirement 60.1–60.6)

Photo maps alone do not make an object read as real — silhouette and bevels matter more. Hero_Objects are built at their Table 10 Reference_Dimensions (±tolerance) with:

- **Rounded/bevelled boxes** for the desk, guestbook, slips and carbon (no raw cube edges): small chamfers via `BoxGeometry` with a bevel pass or slightly inset edge loops; the desk top gets a bevelled front moulding.
- **Lathe geometry** (`LatheGeometry`) for the surfaces of revolution: the brass bell body and striker, the oil-lamp chimney and reservoir, the Bhoot_Vision lens ring and the candlestick telephone's column and mouthpiece.
- **Extruded profiles** (`ExtrudeGeometry`/`Shape`) for the desk edge mouldings, the key-rack board, the mirror's carved frame and the lamp bracket.
- **Paper with real thickness and bend:** slips, carbon and guestbook pages are thin boxes (0.3–1 mm modelled thickness per Table 10) with a slight vertex-offset bend during slide/lift animations, not zero-thickness planes.
- Materials are `MeshStandardMaterial`/`MeshPhysicalMaterial` with the External_Asset maps (or the procedural `<canvas>` maps) and a shared small material library (one per material type) to hold draw calls down. No Hero_Object material is a single flat colour without maps (Requirement 60.15).

### 10.3 Contact shadows at every preset (Requirement 60.7, 28.8)

- At **BALANCED/HIGH** the **oil lamp is the shadow-casting key light** (Requirement 60.10) with a tuned shadow-map bias; the window moonlight is a second shadow light only at HIGH.
- Under **every** Hero_Object a **contact shadow** grounds it: a baked soft ambient-occlusion decal (a small `<canvas>`/pre-baked alpha texture on a ground-hugging plane) or a radial blob, present even at **LOW** where shadow maps are off (Requirement 60.11). This is what stops objects reading as floating (§13).

### 10.4 Tone mapping and colour management

- `renderer.outputColorSpace = SRGBColorSpace`; `THREE.ColorManagement` enabled (the r152+ default). Colour/albedo maps are tagged `SRGBColorSpace`; normal, roughness, metalness and AO maps are **data** and tagged `NoColorSpace`/`LinearSRGBColorSpace` so they are not gamma-mistreated.
- `renderer.toneMapping = ACESFilmicToneMapping` (AgX is the alternative if the vendored r187 build exposes it) with a per-preset `toneMappingExposure` tuned so Lighting_State A/B stay "deep but readable" and C lifts to the dawn level. Tone mapping gives the warm-key/cool-fill lamp-and-window look its filmic roll-off instead of clipped highlights.

### 10.5 Three depth layers from the opening anchor (Requirement 60.8)

The OPENING Camera_Anchor composes three depth layers, each layer's nearest point ≥ 1 m farther than the one before:

- **Foreground:** the reception desk and its objects (desk front ≈ 1.1 m from the camera at z ≈ +2.6 looking to z ≈ −0.2).
- **Middle ground:** the empty reception chair (z ≈ −1.05) and the hanging oil lamp (z ≈ −0.70), ≥ 1 m behind the desk front.
- **Background:** the north wall at z = −3.0 with the rain window, key rack (missing hook) and clock, ≥ 1 m behind the middle ground.

The Realism_Floor Build_Check samples the scene graph to confirm this layering and the material/shadow rules (see Testing Strategy, Requirement 60.15).

### 10.6 Static-serving extension (needed to vendor and serve assets)

`static_file()` currently serves only plain files directly inside `static/` with a fixed suffix set (`CONTENT_TYPES` has `.html`, `.css`, `.js`, `.woff2`, `.mp3`, `.png`, `.svg`). To serve `static/vendor/three/three.module.js` and `static/assets/*`, extend it with a **path-safe sub-folder allow-list**:

- Allowed roots: `static/` (as today), `static/vendor/`, `static/assets/` and their subpaths.
- Resolve the requested path, then verify the resolved real path is inside one of the allowed roots (`os.path.commonpath`), reject any `..`, absolute, or hidden (`.`-prefixed) segment, and reject symlinks (Requirement 2.7, 44).
- Add content types only for types actually used: `.webp` (textures), `.m4a` (voice, if delivered as AAC — `.mp3` is already allowed), `.json` (the machine-readable `assets.json`). `three.module.js` is `.js` and already allowed. Do not add types that no asset uses; keep `.ogg` out since no asset uses it.
- Note: this file serving matters for **local play and the backup web-service path**; in the split deployment the Static_Host serves these files from its CDN. Both paths serve the identical files.
- Keep and extend the existing traversal tests; add tests for the new folders and for rejecting `static/vendor/../server.py` and hidden files.

---

## 11. Performance Strategy

Targets from Requirement 38/39 and §29. Measured on the Reference_Machine (owner's Mac, current Chrome).

### 11.1 Load order (progressive)

1. **Identity_Frame from HTML** (T-01/T-02/T-03 over an atmospheric backdrop) paints from the document before any script runs → visible ~1 s (Requirement 38.5, 38.6).
2. **Essential geometry + materials + interactions** load next; first Renderer_3D frame ~3 s; fade from Identity_Frame to the live room over ≤1 s keeping titles visible (Requirement 38.9).
3. **After T-04**: higher-quality effects and optional audio files load progressively; T-04 enabled and responsive within 5–10 s (Requirement 38.5, 38.6).
4. If the essential room hasn't rendered within 20 s or fails, offer LOW, the Fallback_Scene, and retry; 20 s is a recovery boundary, not the expected time (Requirement 38.7).

### 11.2 Budgets

- **Device pixel ratio cap**: 1.0 / 1.5 / 2.0 for LOW / BALANCED / HIGH, never above 2 (Requirement 38.4).
- **Shadow budget**: 0 / 1 / 2 shadow-casting lights; contact-shadow blobs at all presets (Requirement 28.8, 30.2).
- **Draw-call budget**: target ≤ ~150 draw calls at BALANCED. Merge static room geometry; instance rain/dust; reuse a small material library (one per material type).
- **Instancing**: rain and dust use `InstancedMesh`/points; the key rack hooks reuse one geometry.
- **Default preset rule** (Requirement 38.2): start at BALANCED; drop to LOW if the first two animation frames miss a coarse frame-time threshold or `navigator.hardwareConcurrency` is low or a coarse pointer (mobile) is detected.

### 11.3 Lifecycle and robustness

- **Disposal on replay**: on "Replay the investigation", dispose geometries, materials, textures, and render targets, and rebuild; three consecutive playthroughs report the same geometry/texture counts in `renderer.info.memory` at CASE_COMPLETE as after the first (Requirement 39.3).
- **Pause when hidden**: on `visibilitychange` hidden, stop the render loop (`cancelAnimationFrame`) and suspend the audio context; resume on visible (Requirement 39.4). `sound.js` already has suspend/resume logic to extend.
- **Context loss**: listen for `webglcontextlost` (preventDefault) and `webglcontextrestored`; on loss, pause rendering, keep Story_State and request results, and either restore or offer the Fallback_Scene (Requirement 41.4).

### 11.4 Measurement

- **FPS**: a lightweight frame-time sampler records median FPS over a guided playthrough; logged to the QA_Report (Requirement 39.1). Headless WebGL may be unavailable, so FPS is a desktop-Chrome measurement, recorded with device/date.
- **Load times**: measured from `performance.now()` navigation start to Identity_Frame paint, first 3D frame, and T-04-enabled, on the Deployment URL with a warm server (Requirement 38.5).

---

## Error Handling

Error handling keeps a real failure from ever being shown as story (Requirement 43, §24, §32).

- **Request timeout**: no result after 20 s → abort and enter ERROR_RECOVERY (Requirement 43.1).
- **Unexpected response**: unexpected HTTP status, non-JSON body, or unexpected JSON shape → ERROR_RECOVERY (Requirement 43.2).
- **ERROR_RECOVERY presentation**: a plain-language message naming what failed, stating it is a real error and not part of the story, and exactly one recovery action — repeat a failed read on the same Page_Id, or restart the current Scenario_Session on a new Page_Id after a failed/uncertain write (Requirement 43.3). While in ERROR_RECOVERY, the current Lighting_State and Apparition are held and no Table 3 effect, Signature_Moment, Muffled_Bell, or Clear_Bell starts (Requirement 43.8).
- **Lost_Acknowledgement vs real failure**: only a `reply-withheld` Event confirms the controlled loss; a bare dropped connection, timeout, or gateway error is an unexplained failure → ERROR_RECOVERY (Requirement 6.6–6.9). A `send-receipt` check-in that ends without a reply is an uncertain write → ERROR_RECOVERY, even if a later read shows the Entry (Requirement 6.9).
- **HTTP 409**: incompatible Slip_Id reuse → ERROR_RECOVERY showing the server's message; Entries unchanged (Requirement 5.5, 5.6).
- **Verifier failure**: `failed`, request failure, or Receipt mismatch → REPAIR_VERIFICATION_FAILED; keep Apparition and Light B, settle the Held_Bell without ringing, show the failing condition in plain language, and offer to rerun the Replay_Session on a new Page_Id (Requirement 8.3, 19.9).
- **Asset failure**: a failed model/texture/audio load substitutes procedural geometry or silence and the story continues (Requirement 43.5, 36.7).
- **Server guard**: the Ledger raising a database error returns HTTP 500 with a JSON error and the server keeps serving later requests (Requirement 43.7); the existing per-request guard is preserved.
- **CASE_COMPLETE only via REPAIR_VERIFIED** (Requirement 43.4) — enforced by the state machine and a test.
- **Concurrent playthroughs**: separate Page_Ids keep two tabs' Entries, Events, states, and verification independent (Requirement 43.6, 3.2, 3.5).

---

## Correctness Properties

This is the first half of the owner's requested section 12 (testing strategy and correctness properties); the testing strategy follows.

*A property is a characteristic or behavior that should hold true across all valid executions of a system — essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

Generated-input testing applies to two pure layers here: the **backend Ledger/endpoints** (Hypothesis, as the baseline already does) and the **Story_Director** (a pure Node module driven by generated backend-outcome sequences). The 3D renderer, audio, camera, and visual presentation are **not** property-tested — they are covered by example Build_Checks in the browser harness and by human playtest (see Testing Strategy).

Each property is implemented by a single property-based test running a minimum of 100 iterations, tagged in the form `Feature: guest-who-never-left, Property <number>: <property text>`.

### Property 1: Scenario issuance round-trip

*For any* valid kind in {incident, reconstruction, replay}, issuing a scenario returns a version-4 UUID Page_Id with that kind, and the Page_Id is thereafter recognised as issued for that kind.

**Validates: Requirements 3.7**

### Property 2: Invalid scenario/slip requests change nothing

*For any* request that names an unknown scenario kind, names an Unissued_Page_Id to the Slip_Issuer, or breaks the Requirement 1.4 body rules, the server replies HTTP 400 and the `scenarios`, `slips`, `stays`, and `events` tables are unchanged.

**Validates: Requirements 3.8, 4.6**

### Property 3: Page isolation for reads and writes

*For any* interleaving of Check_Ins and reads across several issued Page_Ids, the Carbon_Reader, Trace_Reader, and Replay_Verifier return or use only rows whose Page_Id equals the requested one, and a Reconstruction_Session or Replay_Session leaves every other Page_Id's Entries and Events unchanged.

**Validates: Requirements 3.2, 3.3, 3.4**

### Property 4: Slip_Ids are short and pairwise distinct

*For any* sequence of Slip_Issuer requests on one issued Page_Id, every returned Slip_Id is at most 12 characters and all returned Slip_Ids are pairwise distinct.

**Validates: Requirements 4.5, 4.8**

### Property 5: Unissued slip on an issued page is rejected cleanly

*For any* issued Page_Id and any Slip_Id that was not issued for that page, a Check_In naming them returns HTTP 400 and records no Entry and no Event.

**Validates: Requirements 4.7**

### Property 6: Idempotent reuse keeps one Entry and a stable Receipt

*For any* sequence of one or more Check_Ins sharing a Page_Id, Slip_Id, and guest name with any mix of Faults, the Ledger holds exactly one Entry for that (Page_Id, Slip_Id) and every HTTP 200 reply carries that Entry's Receipt.

**Validates: Requirements 5.1, 5.2**

### Property 7: Distinct operations are never collapsed

*For any* set of distinct Slip_Ids sent on one Page_Id, including Check_Ins that share a guest name, the Ledger holds exactly one Entry per distinct Slip_Id.

**Validates: Requirements 5.3, 5.4**

### Property 8: Incompatible reuse is rejected and leaves Entries unchanged

*For any* existing Entry, a later Check_In reusing its (Page_Id, Slip_Id) with a different guest name returns HTTP 409, records a `conflict-rejected` Event, and leaves every Entry unchanged.

**Validates: Requirements 5.5**

### Property 9: Only the two Faults are accepted

*For any* Fault string, a Check_In is accepted only when the Fault is `send-receipt` or `after-writing`; any other Fault value returns HTTP 400 with no change to the Ledger.

**Validates: Requirements 6.1**

### Property 10: Validation failure writes nothing

*For any* Check_In body that fails validation, the server records no Event and no Entry.

**Validates: Requirements 7.6**

### Property 11: Event pairing per Check_In

*For any* sequence of valid Check_Ins, each `check-in-received` Event has exactly one outcome Event (`entry-created`, `entry-reused`, or `conflict-rejected`) whose Request_Ref is that received Event's Event_Id, and at most one reply Event (`reply-sent`, `reply-withheld`, or `reply-failed`) carrying that same Request_Ref and Slip_Id.

**Validates: Requirements 7.4, 7.5**

### Property 12: Trace is the page's events in ascending order

*For any* sequence of Check_Ins and reads on a Page_Id, a Trace_Reader read returns exactly that page's Events in strictly ascending Event_Id order.

**Validates: Requirements 7.1**

### Property 13: Replay verification holds iff all conditions hold

*For any* set of Entries and Events on a Replay_Session Page_Id, the Replay_Verifier returns passed when all conditions (a)–(e) of Requirement 8 criterion 2 hold, and returns failed naming the broken condition for any set that violates any single one of them.

**Validates: Requirements 8.2, 8.3, 8.5**

### Property 14: Lost acknowledgement requires withheld evidence

*For any* sequence of backend outcomes fed to the Story_Director after an `after-writing` Check_In, it emits ACKNOWLEDGEMENT_LOST exactly when a Trace_Reader read shows, for that attempt's Slip_Id, a `check-in-received` with Fault `after-writing`, its `entry-created`/`entry-reused` outcome, and a `reply-withheld` Event with that Request_Ref; in every other case (missing evidence, read failure, dropped `send-receipt`) it enters ERROR_RECOVERY and emits no Table 3 effect for that Check_In.

**Validates: Requirements 6.5, 6.6, 6.7, 6.9**

### Property 15: Supernatural effects are gated by evidence

*For any* sequence of backend outcomes fed to the Story_Director, DUPLICATE_RECORD_CONFIRMED, APPARITION_MANIFESTED, IDEMPOTENT_RETRY_CONFIRMED, REPAIR_VERIFICATION_PASSED, and CASE_COMPLETED are emitted only when their Table 3 backend evidence is present, and CASE_COMPLETE is reached only through REPAIR_VERIFIED.

**Validates: Requirements 10.1, 10.2, 43.4**

### Property 16: Unknown events are inert

*For any* Story_State and any event that state does not accept, the Story_Director keeps the current state and issues no request.

**Validates: Requirements 9.5**

### Property 17: Settings do not change the state path

*For any* input sequence, running the Story_Director with Reduced_Motion, muted audio, skipped animations, or the LOW preset produces the same sequence of Story_States and the same requests as the default run.

**Validates: Requirements 9.8**

### Property 18: Questions are raised before they are answered

*For any* playthrough on branch 4A or branch 4B, each Table 7 row's raising Script_Line or object is recorded before its answering Script_Line or evidence.

**Validates: Requirements 22.5, 22.6**

### Property 19: The Verified_Ending obeys the dual gate for every outcome combination

*For any* combination of a Safe_Retry outcome (HTTP 200 with the Original_Receipt, HTTP 200 with another Receipt, an HTTP error, or no reply) and a Replay_Verifier outcome (passed with the Original_Receipt, passed with another Receipt, failed, or a request failure), the Story_Director emits REPAIR_VERIFICATION_PASSED and enters EXORCISM exactly when the Safe_Retry returned HTTP 200 carrying the Original_Receipt **and** the verifier returned passed with a Receipt equal to that Original_Receipt; in every other combination it starts no part of the Verified_Ending (holding the Held_Bell when only the 200 is present, else ERROR_RECOVERY).

**Validates: Requirements 20.7, 20.8, 20.9, 20.10, 8.6**

### Property 20: Ledger start is idempotent and never mutates stored rows

*For any* sequence of Desk_Server starts on one database file, with any mix of Check_In, Scenario_Issuer and Slip_Issuer requests between starts, the Ledger holds the same schema and the same rows immediately after each start as immediately before that start, starting correctly on a missing, empty or existing database file.

**Validates: Requirements 63.1, 63.2, 7.8, 1.3**

## Testing Strategy

A dual approach: property tests for universal behaviour, example/integration tests for specific scenarios, Build_Checks for presentation, and human playtest for subjective quality.

#### Backend tests (unittest + Hypothesis)

- Run exactly as the baseline: `cd bhoottrace && ../.venv/bin/python -m unittest discover -s tests`, standard library + Hypothesis only, temporary databases, port 0 (Requirement 46.1). pytest is not installed and is not used.
- **Keep the 21 baseline tests passing.** Intended baseline changes, each with a recorded reason (Requirement 46.6, 2.6):
  - `tests/support.py` already holds `trace()`, `trace_raw()`, `all_events()` for `GET /api/trace`; these are now used, not changed.
  - No baseline check-in/carbon test changes behaviour — the new issued-id rule applies only to issued Page_Ids, and baseline tests use raw `new_page()` UUIDs that are Unissued_Page_Ids, so they keep the baseline path (Requirement 3.9). If any baseline test is later found to assume client-issued identifiers, its reason is recorded beside the change.
- New property tests implement Properties 1–13 and 20 (backend) with ≥100 iterations each (Requirement 46.4, 46.7, 46.8, 63.11); new example/edge tests cover 6.2, 6.3, 8.4, 8.8 and the Scenario_Issuer/Slip_Issuer validation examples (Requirement 46.3, 46.5, 46.7).
- Replay_Verifier tests: passes for a correct Safe_Retry history; fails for the Unsafe_Retry history and for each single-condition violation of Requirement 8.2; passes when `reply-sent` is recorded up to 1 s after the first read; result carries counts/Receipt/Event_Ids (Requirement 46.5, 46.8).
- Readiness and restart tests: `GET /api/health` returns 200 `{"ready":true}` with `Cache-Control: no-store` and adds nothing, and 503 on a Ledger failure (62.5, 62.6, 62.19); `unknown-scenario` for each Scenario_Request endpoint with nothing stored and the unchanged baseline for non-Scenario_Requests (63.3, 63.5); Property 20 idempotent start across restarts (63.1, 63.2); the `ALLOWED_ORIGIN` CORS headers on `/api/*` and the 204 OPTIONS preflight, with same-origin needing no CORS headers (62.15).

#### Story_Director tests (Node, built-in `node:test`)

- **Location and command:** tests live in `bhoottrace/tests_js/` as `*.test.mjs` files and run with **`node --test bhoottrace/tests_js/`** (Node 22, from the workspace root). The Story_Director and its fakes are plain ES modules imported directly; no npm install, no new dependency. A small seeded PRNG (a few lines of mulberry32) in `bhoottrace/tests_js/support.mjs` drives property-style generated-input tests (Requirement 47.1), acceptable in place of an npm PBT library because the module is small and deterministic under a seed.
- Cover valid transitions, rejection of invalid events (Property 16), the Objective of each Story_State, disabled interactions while a request is pending, the readiness gate (no request before health 200), the T-14 label mapping from a Trace_Reader list, the `unknown-scenario` "Start a new night" recovery, and ERROR_RECOVERY on each failure type (Requirement 47.1, 62, 63).
- Generated-input tests implement Properties 14, 15, 17, 18, 19 by feeding random sequences of backend outcomes and asserting the gated events, the verified-ending dual gate over all outcome combinations, and continuity ordering (Requirement 47.2, 20.10). Each test's name/docstring names the requirement criterion it checks (Requirement 50.14), tagged `Feature: guest-who-never-left, Property <n>: <text>`.

#### Browser end-to-end checks (CDP, no npm)

- **Location and command:** a new `bhoottrace/browser_check/check_scene_3d.mjs`, run with **`node bhoottrace/browser_check/check_scene_3d.mjs`** from the workspace root. It replaces `check_scene.mjs` for the new DOM, keeping the existing pattern: Node 22 global `fetch`/`WebSocket`, local Chrome over the DevTools protocol, `serve_temp.py` for a throwaway server on an OS-chosen port, no npm packages (Requirement 47.3). Port the static-serving and path-traversal checks and add the new `vendor/`/`assets/` allow-list and OPTIONS-preflight checks; record a reason beside each retired 2D-scene check (Requirement 2.6).
- Scenarios: branch 4A end to end, branch 4B end to end, the wrong-repair recovery path, the verified Safe_Retry, three consecutive playthroughs (memory stable), an injected server failure ending in ERROR_RECOVERY with no success effect, the **backend-asleep run** (server stopped → Identity_Frame + Connection_Status appear, no Scenario/Slip/Check-In request sent, slip disabled until a Health_Check succeeds, Requirement 62.19), and the **mid-playthrough restart run** (fresh database → `unknown-scenario` → "Start a new night" with no Table 3 effect, Signature_Moment or Verified_Ending, Requirement 63.11) (Requirement 47.3).
- Where headless WebGL is unavailable, run the path checks in the Fallback_Scene and record which mode ran (Requirement 47.4).
- **Build_Checks** (example assertions, not property tests) for the presentation criteria: camera transition durations and collision-free paths (58.6), every room surface/Hero_Object uses a PBR material and rests within 1 cm of its support with ≥1 shadow light at BALANCED (58.5), effect-to-event gating (58.7), footstep spacing and the ≥12 dB silence duck (58.8), one enabled Objective per waiting state (58.10), continuity order (58.9), educational statements shown before CASE_COMPLETE (58.11), luminance ratio C vs B and Clear_Bell only after pass (58.12), Signature_Moment triggers fired in the right state on both branches (56.5, 58.13), and the horror-short-film layout rule (58.14).
- **Realism_Floor Build_Check (Requirement 60.15):** from the Renderer_3D scene graph at BALANCED **and** LOW, assert every Table 10 object is within tolerance; every Hero_Object and room surface has a colour map plus a roughness or normal map; no Hero_Object material is a single flat colour without maps; every Hero_Object has a contact-shadow or AO term; the opening Camera_Anchor meets the three-depth-layer rule (60.8); and the oil lamp casts shadows at BALANCED. Dated still frames at the opening, guestbook and mirror anchors go to the QA_Report (60.16).
- **Cue_Sheet Build_Check (36.21):** every cue the Audio_Director plays on branch 4A and 4B is in the §7.1 Cue_Sheet with the same trigger and bus, and each Spoken_Line's recording or Placeholder_Bed lasts its Speech_Estimate within ±15 %.
- **Environmental-storytelling Build_Check (61.11):** on both branches every Table 9 carrier starts no later than its text support and before its motivated interaction is enabled, every Written_Line is held for at least its Reading_Estimate, and mandatory spoken dialogue totals ≤ 25 s by Speech_Estimate.
- **Readiness Build_Check (62.19):** the Health_Check reply and header, HTTP 503 on a Ledger failure, and the backend-stopped browser run (Identity_Frame + Connection_Status appear, no Scenario/Slip/Check-In request, slip disabled until a Health_Check succeeds).

#### Timing run

- A scripted headless playthrough chooses each prompted option 1.5 s after it becomes available and records the time of every Story_State entry and the T-04→T-20 total for branch 4A and 4B, comparing against §4's timing table (Requirement 57.6, 23.1). Results go to the QA_Report with command, date, and conditions (Requirement 47.5, 23.4).

#### Alternate-settings and deployment checks

- Run the core path muted, with Reduced_Motion, at LOW, and in a 360×640 viewport, asserting the same Story_States and verification result as default; assert changing audio/graphics during play does not change the Story_State (Requirement 48.1, 48.2).
- On deployment update, a smoke check of branch 4A and the verified Safe_Retry against the Deployment URL from a fresh session, including confirming the Lost_Acknowledgement through the Trace_Reader and a passed Replay_Verifier (Requirement 48.3, 49.3); and opening the Static_Host URL while the web service is asleep to confirm the Identity_Frame and Connection_Status appear before the backend answers (Requirement 62.20).

#### Verified only by human playtest

The subjective Pilot_Playtest targets (Requirement 59: curiosity, dread, atmosphere, realism recognition, camera comfort, spatial-audio localisation, perceived continuity, guidance, educational recall, satisfaction, memorability, "is it a horror piece") are recorded only from real sessions with five non-team testers, kept separate from agent evaluation, and marked "not evaluated" if fewer than five take part (Requirement 59.1–59.3, 48.4). No playtester feedback is invented.

---

## 13. Deployment Considerations

### 13.1 What the app needs from a host

Two deployables (Requirement 62.1):

1. **Static_Host for the Scene_Client** — a free CDN-backed static origin that serves `index.html`, CSS, JS, the vendored `three.module.js`, P0 textures and External_Assets with **no cold start**, so the Identity_Frame and telephone WARNING paint immediately even while the backend sleeps (Requirement 62.2).
2. **Desk_Server web service** — a long-lived Python standard-library `ThreadingHTTPServer` process (not WSGI), binding `0.0.0.0` on the host-provided `$PORT`, over public HTTPS, on a free tier with no credit card. SQLite on the ephemeral disk is fine; losing it on restart is acceptable because each playthrough uses fresh Page_Ids and a lost Ledger is detected and recovered honestly (Requirement 63, §13.8).

**Judges may arrive at any time.** A free web service spins down after ~15 min idle and cold-starts in about a minute. That minute is absorbed entirely by the static title screen and the WARNING scene, which need no backend; the registration slip stays disabled behind the Connection_Status until the first Health_Check 200 (Requirement 62.8, 62.9).

### 13.2 Options evaluated (checked on the web, 29 Nov 2026)

- **Render Static Site (front end) — RECOMMENDED.** Free, global CDN, no cold start, managed TLS, Brotli + HTTP/2, custom response headers and redirect/rewrite rules from the dashboard; counts only against the workspace's monthly outbound bandwidth (≈100 GB included) and build-pipeline minutes. Ideal for the Scene_Client so a sleeping backend never leaves a blank page (Requirement 62.1, 62.2). [Render static sites](https://render.com/docs/static-sites). Content rephrased for compliance. Cloudflare Pages or GitHub Pages are equivalent free CDN fallbacks if Render's static tier is unavailable.
- **Render free web service (back end) — RECOMMENDED PRIMARY.** Runs an arbitrary Python process, no credit card to sign up, binds `0.0.0.0:$PORT` (default `PORT=10000`), public HTTPS, Python 3.14 default for newly created services. Free services spin down after 15 minutes idle and cold-start in about a minute; 750 free instance-hours/month; ephemeral filesystem (SQLite lost on spin-down/redeploy, which is acceptable here). [Render free tier docs](https://render.com/docs/free), [port binding](https://render.com/docs/web-services). Content rephrased for compliance with licensing restrictions.
- **Railway Free — RECOMMENDED BACKUP.** $0 plan, no credit card, $1 usage credit/month, services sleep when idle (App Sleeping). Enough for a demo; the small credit and sleep are the trade-offs. [Railway free plan](https://docs.railway.com/pricing/plans). Content rephrased for compliance.
- **Hugging Face Spaces (Docker) — NOT FREE for this use.** Static Spaces are free, but Docker/Gradio Spaces now require a paid plan to create (PRO for personal accounts); only ZeroGPU Gradio Spaces have a free exception. Our stdlib server needs a Docker Space, so this is not a no-cost route. [Spaces overview](https://huggingface.co/docs/hub/spaces-overview). Content rephrased for compliance.
- **Koyeb — NOT a new-user free tier.** Since Feb 2026 new registrations must pick a paid plan and add a payment method; the single Free Instance scales to zero after about an hour idle. Avoid for a no-card submission. [Koyeb free instance expectations](https://community.koyeb.com/t/free-tier-pricing-expectations/3844). Content rephrased for compliance.
- **PythonAnywhere free — INCOMPATIBLE.** The free tier serves only a WSGI app and explicitly cannot run your own server process (`app.run()`/a custom HTTP server is blocked), so a stdlib `ThreadingHTTPServer` will not work; free web apps also expire after a month. [PythonAnywhere free features](https://help.pythonanywhere.com/pages/FreeAccountsFeatures). Content rephrased for compliance.

### 13.3 Recommendation

- **Front end:** a **Render Static Site** (global CDN, Brotli, HTTP/2, managed TLS, no cold start, free; counts only against the workspace's monthly bandwidth, ~100 GB included). Build command is a no-op copy (the project has no build step); **Publish Directory** `bhoottrace/static`. A single rewrite rule `/* → /index.html` is **not** used (there is only one page); static files are served directly. [Render static sites](https://render.com/docs/static-sites), [free tier](https://render.com/docs/free). Content rephrased for compliance with licensing restrictions.
- **Back end:** a **Render free Web Service** (primary) with **Railway Free** as backup, both running the stdlib server. Do not sign up for anything without the owner's action; this design only records the choice and steps.

Back-end start and config:

- Start command: `python bhoottrace/server.py --host 0.0.0.0 --port $PORT`. `server.py` already accepts `--host`/`--port`; add reading `$PORT` as the default when present so no code path hard-codes 8000 (Requirement 49.2, 44.5). It already warns when binding a non-loopback host.
- Set `ALLOWED_ORIGIN` on the web service to the Static_Host origin (e.g. `https://bhoottrace.onrender.com`) so cross-origin `/api/*` calls and their OPTIONS preflight are permitted (§8.2b, Requirement 62.15). Leave it unset for same-origin local play.
- Pin Python with a `.python-version` file (e.g. `3.14`) so the host matches the local venv.
- No build step, no dependencies to install (standard library only); Three.js is vendored in the repo.

Front-end config:

- `static/config.js` sets `window.BHOOTTRACE_API_BASE`. On the Static_Host it is the backend's absolute URL; for local play served by `server.py` it is `""` (same origin). This is the one value that differs between the two deployments; everything else is identical files.

### 13.4 Cold start, and not showing a judge a one-minute wait

The free web service sleeps when idle and cold-starts (~1 min on Render). Because the Scene_Client is on the no-cold-start Static_Host, the wait is absorbed honestly rather than shown as a blank page or a fake result:

- **Warm-up on load.** `connection.js` sends `GET /api/health` within 1 s of navigation start (independent of the 3D assets), which itself triggers the backend spin-up. It retries every 3–5 s and surfaces readiness via `isReady()` (Requirement 62.4, 62.11).
- **Static title + WARNING cover the wait.** The Identity_Frame paints from the CDN immediately, and T-04 and the telephone WARNING run with no backend. The registration slip is enabled only after the first Health_Check 200; until then the Guide shows the Connection_Status text in place of O-02 (Requirement 62.8, 62.13).
- **Honest, distinct connection cue.** The Connection_Status (low desk lamp, unlit telephone line lamp, "Connecting to the guesthouse server…", marked as a real server connection) is visually and audibly distinct from the Bell_Line failing, the silent bell and the Intentional_Silence (Requirement 62.9, 62.10).
- **Bounded wait, then honest failure.** If no Health_Check succeeds within 90 s, the Scene_Client says in plain text that the server is not responding and that this is a real connection problem, not part of the story, and offers a retry that starts a new 90 s wait (Requirement 62.12). No offline, simulated or cached stand-in for any Slip_Id, Receipt, Entry, Event, Verification_Result or Table 3 effect is ever shown (Requirement 62.14).
- **Optional keep-alive, owner approval only.** A keep-alive pinger or uptime monitor would reduce cold starts but is a third-party service; it is **listed as an option, not a default**, and used only with the owner's explicit approval recorded in the Deployment docs (Requirement 62.17, 49.6). The simplest no-service mitigation remains: open the URL a few minutes before a demo to warm it.
- Document the cold-start behaviour, the Static_Host, and what the Connection_Status shows, in the Deployment docs and the Submission so a judge who hits a sleeping instance understands the one-time wait (Requirement 49.4, 62.18).

### 13.5 Ephemeral disk and SQLite

The SQLite file lives on the ephemeral filesystem and is lost on spin-down/redeploy. This is acceptable: every playthrough issues fresh Page_Ids, and no feature reads another session's history after a restart. The Deployment docs state this storage behaviour explicitly (Requirement 49.4). Keep WAL mode; it works on a single instance (free tier is single-instance).

### 13.6 Proxy behaviour and why the design is robust to it

- A dropped `after-writing` connection is likely surfaced by the platform proxy as a **502 Bad Gateway** rather than a clean socket close. The Story_Director already treats "a response the Desk_Server did not send" the same as a rejected fetch and confirms the Lost_Acknowledgement only via the `reply-withheld` Event from a trace read (Requirement 6.6, 49.3). So a 502 does not break the story and is never shown as story.
- **POST retries by the proxy:** standard reverse proxies (nginx and the like) do **not** retry non-idempotent POSTs to the next upstream by default (RFC 9110). Even if a retry happened, the server's `UNIQUE(page, slip)` plus idempotent reuse means a repeat of the same (page, slip, guest) cannot create a second Entry (Property 6), and the Replay_Verifier's exact two-attempt conditions would detect any anomaly and return failed rather than a false success. The pre-submission check on the public URL confirms the Lost_Acknowledgement through the Trace_Reader and a passed Replay_Verifier, covering both proxy behaviours (Requirement 49.3).

### 13.7 HTTPS, host, port, origins

The host terminates TLS and provides HTTPS automatically; the app serves plain HTTP internally on `$PORT`. Bind `0.0.0.0` only via the host/env (the local default stays `127.0.0.1`) (Requirement 44.5). The only configuration env var is `ALLOWED_ORIGIN` (the Static_Host origin for CORS); there are no secrets in the repo and no auth, payment, analytics or third-party runtime requests (Requirement 44.4). The Scene_Client loads files from and sends requests to only the Static_Host origin and the Desk_Server origin; serving the project's own files from a CDN-backed Static_Host satisfies Requirement 28.4 and 44.4 (Requirement 62.16).

### 13.8 Restart safety and session isolation (Requirement 63)

Free hosting can restart the web service and wipe the ephemeral SQLite file at any time. This is handled honestly, never by silently continuing on records that no longer exist:

- **Idempotent start.** `Ledger.__init__` creates every missing table/index with `IF NOT EXISTS` and leaves existing rows untouched, so a restart on a missing, empty or existing file yields the same schema and rows (Requirement 63.1, 63.2; Property 20).
- **Unknown-scenario detection.** After a wipe, the prior night's Page_Ids are absent from `scenarios`; any Scenario_Request naming one gets a JSON `unknown-scenario` error (HTTP 404, or 400 for the Slip_Issuer) with nothing stored (Requirement 63.3). Requests that are not Scenario_Requests keep the Requirement 3.9 baseline (Requirement 63.5).
- **"Start a new night" recovery.** On any `unknown-scenario` for a current Page_Id the Story_Director enters ERROR_RECOVERY, states in plain text that the server restarted and lost this night's records (a real server event, not the story), and offers "Start a new night" as the only action, which begins a fresh playthrough with new Page_Ids (Requirement 63.6, 63.7).
- **Isolation across restarts.** Page_Ids are random v4 UUIDs independent of process start, and the Story_Director compares Receipts/Event_Ids only within the Page_Id that produced them, so restarted Ledger counters cannot mix two playthroughs (Requirement 63.9, 63.10, 43.6).

---

## 14. Implementation Risks and Cut Order

| # | Risk | Likelihood | Impact | Mitigation | Cut order |
|---|---|---|---|---|---|
| R1 | 3D scope balloons; owner runs out of hours | High | High | Build the vertical slice first with simplified effects; every effect has a P0 form; defer P1/P2 | Cut P2 then P1 effects first |
| R2 | Bhoot_Vision shader unreliable in vanilla/no-build | Medium | High | Use the DOM circular mask + material override (no render targets); LOW path is annotation-only | Fall back to LOW Bhoot_Vision |
| R3 | Timing exceeds 90 s (4A) or 110 s (4B) | Medium | Medium | Overlap spoken dialogue with animation/backend; most Written_Line holds overlap presentation; shorten non-dialogue durations per Requirement 23.5 (never cut a whole line) | Trim camera/animation times |
| R4 | Back-end cold start / proxy 502 confuses a judge | Medium | Medium | Static_Host paints title + WARNING with no cold start; warm-up Health_Check on load; honest Connection_Status; evidence-gated story tolerates the CORS-less 502 as a network error | Switch to Railway backup |
| R5 | Static-serving extension opens a traversal hole | Low | High | `commonpath` allow-list, reject `..`/hidden/symlink, keep+extend traversal tests | — (security, not cut) |
| R6 | `reply-sent` race makes verify flaky | Medium | Medium | Bounded re-read within 2 s; director does not require `reply-sent` to proceed | — |
| R7 | Headless WebGL unavailable in CI/local check | Medium | Low | Browser checks run in Fallback_Scene and record the mode | Run fallback path |
| R8 | Voice recordings not ready by cutoff | Medium | Low | Subtitles always; missing recording degrades to subtitle for its Speech_Estimate | Ship subtitles-only |
| R9 | Three.js r187 API drift vs tutorials | Low | Medium | Pin r187; use only stable core (meshes, lights, materials, raycaster); avoid WebGPU/TSL builds | Pin and freeze |
| R10 | Mobile performance / 360×640 path | Medium | Medium | LOW default on coarse pointer; DPR cap; fallback available | Offer Fallback_Scene |

**Global cut line (from the requirements):** if the P0 path does not run end to end locally by end of Wed 2 Dec 2026, drop all P1 work and spend remaining time on deployment, the demo video, the Kiro write-up, and the Submission.

---

## 15. Milestones and Quality Gates

The tasks document follows three milestones. **M1** is the complete functional vertical slice; **M2** elevates the experience; **M3** makes it reliable, fast, deployed and presentable. The global **Dec 2 2026 cut line** stands: if the M1 P0 path does not run end to end locally by end of Wed 2 Dec, drop remaining P1 work and spend the rest of the time on deployment, the demo video, the Kiro write-up and the Submission.

A quality-gate rubric (§15.4) is applied at the end of each milestone. **10/10 on every dimension is the standard aimed for, never an assumed or self-awarded score**: each dimension lists the observable evidence (a Build_Check, a test, the Timing_Run, a captured still frame, or a real Pilot_Playtest) that must actually exist for the gate to be considered met, and anything not measured is recorded as "not evaluated" (Requirement 59.2).

### 15.1 Milestone M1 — complete functional vertical slice (simplified 3D)

M1 runs **both branch 4A and branch 4B** in simplified form. 4B is not deferred: the Scene 3 choice (T-09 vs T-10) must be a real fork for the story to be honest, and Requirement 16 is P0. Fidelity is simplified geometry/effects at BALANCED; the point is real backend evidence end to end. M1 must:

1. **Backend endpoints + schema (≈3 h).** Add `scenarios`/`slips` tables (idempotent init); `POST /api/scenarios`, `POST /api/slips`, `GET /api/trace`, `GET /api/verify`, `GET /api/health`; the issued-id rule on check-in; `unknown-scenario` detection; `$PORT`/`0.0.0.0`; `ALLOWED_ORIGIN` CORS + OPTIONS preflight; the static-serving allow-list. Backend property/example tests (Properties 1–13, 20) and the 21 baseline stay green. **Verify:** `cd bhoottrace && ../.venv/bin/python -m unittest discover -s tests`.
2. **Story_Director pure module + Node tests (≈2.5 h).** States, transitions, evidence gates, the verified-ending dual gate, readiness gate, restart recovery, error recovery; Properties 14–19 with `node:test` + a seeded PRNG. **Verify:** `node --test bhoottrace/tests_js/`.
3. **Vendor Three.js + minimal room + bootstrap/load order + health gate (≈2.5 h).** Import map; procedural desk/book/slip/bell/phone/lens/mirror/lamp/clock with bevelled/lathe/extruded forms; BALANCED; Identity_Frame → live room; camera anchors; `connection.js` health gate and Connection_Status. **Verify:** loads behind the CDN with the backend asleep, slip disabled until health 200.
4. **Wire Story_Director to renderer + Accessible_Layer (≈2.5 h).** Both 4A and 4B end to end with simplified effects; Guide objectives; live region + focus; the `api.js` adapter with `BHOOTTRACE_API_BASE`. **Verify:** play 4A and 4B locally start to finish.
5. **Core effects + core audio (≈2 h).** Silent bell, Muffled/Held/Clear bell, Apparition fade, Bhoot_Vision circular reveal, dissolution, dawn; rain ambience, Intentional_Silence duck, footsteps, lens motif; Cue_Sheet wired; subtitles always; Placeholder_Bed for the six Spoken_Lines. **Verify:** Signature_Moment Build_Checks on both branches.
6. **Browser checks + timing run (≈2 h).** New `bhoottrace/browser_check/check_scene_3d.mjs` for 4A, 4B, wrong-repair recovery, verified Safe_Retry, three consecutive playthroughs, injected server failure, and the backend-asleep Connection_Status run. Timing_Run for 4A and 4B. **Verify:** `node bhoottrace/browser_check/check_scene_3d.mjs`.

**M1 exercises all six Signature_Moments on real backend evidence on both branches** — the competition-critical slice (§36 P0). This is the Dec 2 cut-line target.

### 15.2 Milestone M2 — experience elevation (P1)

Starts only after M1's end-to-end tests pass. Elevates the dimensions judges weigh under Design and Presentation: the Realism_Floor (External_Assets, PBR materials, tone mapping, three depth layers, contact shadows), cinematic camera look-around and skips, atmospheric effects (instanced rain, dust/haze, flame flicker, improved apparition with Fresnel/noise/wisps, noise-dissolve), spatial audio and the full mix (panned cues, tension layer, ducking, morning birds), owner voice recordings replacing the Placeholder_Bed, Halloween atmosphere detail, and accessibility/mobile polish. Each item has a P0 form already shipped in M1, so M2 is additive and independently cuttable (Requirement 14 cut order).

### 15.3 Milestone M3 — reliability, optimisation, deployment, presentation (P0 deliverables)

Reliability and performance hardening (disposal on replay with stable `renderer.info.memory`, pause-when-hidden, context-loss handling, FPS and load-time measurement to the QA_Report); the split deployment (Render Static Site + Render/Railway web service, `ALLOWED_ORIGIN`, `.python-version`, fresh-session smoke check on the public URL including the backend-asleep Connection_Status); and the Presentation deliverables (demonstration video showing the end-to-end path and real test output, the Kiro usage write-up and Kiro_Usage_Log, steering docs, asset attributions, and the Devpost Submission). These are P0 because Kiro-usage evidence, the video and the written description are judged directly (Requirements 50, 51, 52).

### 15.4 Quality-gate rubric (applied at the end of each milestone)

For each dimension, the gate is met only when the named evidence actually exists and passes; 10/10 is the target, and any dimension without real evidence is recorded "not evaluated" rather than scored.

| Dimension | Observable evidence used at the gate |
|---|---|
| Curiosity | Build_Check 58.1 (Identity_Frame ≤1 s, room ≤3 s, ring ≤2 s of T-04, CHECK_IN_READY ≤15 s); Pilot target 59.4 (≥4/5 state an opening question) |
| Suspense | Build_Check 58.2/58.3 (≥2 tension rise-and-fall cycles; no >20 s stretch at Tension 3) from the Timing_Run's tension log; Pilot 59.5 |
| Halloween atmosphere | Build_Check 58.4 (date/storm/lamp/lantern in opening; silent bell, Apparition, Bhoot_Vision, exorcism each gate progress); still frames (§11.4); Pilot 59.6 |
| 3D realism | Build_Check 58.5 **and** the Realism_Floor Build_Check 60.15 (Table 10 dimensions within tolerance, colour + roughness/normal maps on every Hero_Object and room surface, no flat-colour hero material, contact shadow/AO under each, opening three depth layers, oil lamp casts shadows at BALANCED); still frames at opening/guestbook/mirror (60.16); Pilot 59.7 |
| Visual effects | Build_Check 58.7 (every mapped effect gated by its Story_Event; none starts without it) |
| Sound immersion | Build_Check 58.8 (footstep spacing; ≥12 dB silence duck ≥1.5 s) and the Cue_Sheet Build_Check 36.21 (every played cue in the Cue_Sheet; each Spoken_Line's audio or Placeholder_Bed within ±15 %); Pilot 59.9 (headphone localisation) |
| Story continuity | Build_Check 58.9 (Requirement 22.1/22.5/22.6 and 54.1 on both branches); environmental-storytelling Build_Check 61.11 (every Table 9 carrier before its text and before its motivated interaction); Pilot 59.10 |
| Meaningful interaction | Browser checks that disabled interactions block duplicate requests (25.4), 44×44 hit regions (25.3), and both branches complete; Pilot 59.11 |
| User guidance | Build_Check 58.10 (exactly one enabled Objective per waiting state); Pilot 59.11 (complete without help, no >20 s lost pause) |
| Educational clarity | Build_Check 58.11 (Requirement 26.2 and 21.6/21.7 statements shown before CASE_COMPLETE); Pilot 59.12 |
| Emotional satisfaction | Build_Check 58.12 (Lighting_State C luminance ≥1.5× B; Clear_Bell only after REPAIR_VERIFICATION_PASSED); Pilot 59.13 |
| Memorability | Build_Check 58.13 → 56.5 (each Signature_Moment's visual/audio/narrative/technical triggers fired in the right state on both branches); Pilot 59.14 |
| Technical correctness | `unittest discover` (Properties 1–13, 20 + examples, 21 baseline green) and `node --test bhoottrace/tests_js/` (Properties 14–19); QA_Report run records (Requirement 47.5) |
| Performance | FPS median ≥55 at BALANCED and load-time targets measured to the QA_Report (39.1, 38.5); stable `renderer.info.memory` over three playthroughs (39.3) |
| Reliability | Browser checks for ERROR_RECOVERY on each failure type, the backend-asleep Connection_Status run and the mid-playthrough restart "Start a new night" run (62.19, 63.11); fresh-session public-URL smoke check (49.3) |

Pilot_Playtest targets are met only from real sessions with five non-team testers and are kept separate from agent evaluation; with fewer than five testers each such target is "not evaluated" (Requirement 59.1–59.3).
