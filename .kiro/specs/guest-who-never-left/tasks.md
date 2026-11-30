# Implementation Plan: The Guest Who Never Left (BhootTrace 1.0)

## Overview

The plan builds the approved design in build order: **M0** Kiro setup, **M1** the complete functional vertical slice with simplified 3D (ends with both branches playable locally from the title to CASE SOLVED), the **Dec 2 cut line**, **M2** experience elevation, and **M3** reliability, deployment and presentation. Implementation languages come from the design: Python 3.14 standard library for the Desk_Server, vanilla JavaScript ES modules with no build step for the Scene_Client, Node 22 `node:test` for the Story_Director, and the existing Chrome DevTools-protocol harness for browser checks.

How to read each executable task:

- **Priority** P0 (competition-critical, never optional), P1 (elevation) or P2 (only after P0 and P1 are reliable). Optional tasks carry the `*` marker; every `*` task is P1/P2 polish or an optional property test.
- **Effort** is owner hands-on time (reviewing Kiro's change, running the check, looking in the browser): **S ≈ 5 min, M ≈ 10 min, L ≈ 20–30 min**. Kiro's own run time and fixes are not included. Owner-only tasks state their own time.
- **Owner task** means Kiro must not attempt it (Hook UI, hosting sign-up, recordings, video, testers, Devpost).
- **Completion checkpoint** is what the owner sees or runs to accept the task.
- `_Requirements: N.M_` means Requirement N, acceptance criterion M of `requirements.md`.

Test commands (run from the workspace root unless the command changes directory):

- Backend: `cd bhoottrace && ../.venv/bin/python -m unittest discover -s tests` (the 21 baseline tests must stay green throughout)
- Story_Director: `node --test 'bhoottrace/tests_js/*.test.mjs'`
- Browser: `node bhoottrace/browser_check/check_scene_3d.mjs` (manual, at checkpoints; launches Chrome)
- Rehearsal regression: `.venv/bin/python guestbook.py --verify --rounds 5`
- Local play: `.venv/bin/python bhoottrace/server.py`, then open http://127.0.0.1:8000/ in Chrome

The Story_Director command differs from the design's `node --test bhoottrace/tests_js/`: on this machine's Node 22.14 the directory form loads the folder as a module and reports one failed test (checked 29 Nov 2026), while the quoted glob runs every `*.test.mjs` file.

## Tasks

### M0 · Kiro setup

- [x] 1. M0 · Set up Kiro steering, hooks and the usage log
  - Priority: P0 · Depends on: — · Section effort: ~20 min owner (P0)

  - [x] 1.1 Confirm the steering files written by the orchestrator
    - Priority: P0 · Depends on: — · Effort: S (~5 min owner)
    - Do: list `.kiro/steering/`. For each file check: under 150 lines; front-matter `inclusion: always` for global rules or `fileMatch` for area rules (backend `bhoottrace/**/*.py`, front end `bhoottrace/static/**`); cites `docs/MASTER_DIRECTIVE.md` sections instead of copying them; names the requirement, test or hook beside each rule. Report gaps to the owner; write no steering content here.
    - Expected result: a short list of files, line counts and inclusion modes.
    - Acceptance: the areas of Requirement 51.1 are all covered; no file reaches 150 lines.
    - Tests: `wc -l .kiro/steering/*.md`
    - Completion checkpoint: the owner sees the files in the Kiro Steering panel.
    - _Requirements: 51.1, 51.2, 51.3, 51.4_

  - [x] 1.2 **Owner task:** create the three command hooks in the Kiro Hook UI
    - Priority: P0 · Depends on: — · Effort: S (~10 min owner)
    - Do: create these command hooks (no agent action, no AI cost):
      1. "Backend tests on save": trigger PostFileSave, matcher `bhoottrace/.*\.py$`, command `cd bhoottrace && ../.venv/bin/python -m unittest discover -s tests 2>&1 | tail -15`
      2. "Story director tests on save": trigger PostFileSave, matcher `bhoottrace/(static/.*\.js|tests_js/.*\.mjs)$`, command `node --test 'bhoottrace/tests_js/*.test.mjs' 2>&1 | tail -15`
      3. "Regression after each task": trigger PostTaskExec, command `(cd bhoottrace && ../.venv/bin/python -m unittest discover -s tests 2>&1 | tail -5); node --test 'bhoottrace/tests_js/*.test.mjs' 2>&1 | tail -8`
    - Note: hooks 2 and 3 use the quoted glob instead of `node --test bhoottrace/tests_js/` (see Overview). Until task 5.3 creates `bhoottrace/tests_js/`, the node part reports that it cannot find the files; that is expected. The browser check stays manual.
    - Expected result: saving any `.py` file under `bhoottrace/` shows `Ran 21 tests … OK`.
    - Acceptance: three hooks listed in the Hook UI with exactly these triggers, matchers and commands.
    - Tests: save `bhoottrace/server.py` without changes and read the hook output.
    - Completion checkpoint: the hook output pane shows the unittest summary line.
    - _Requirements: 50.2, 50.8_

  - [x] 1.3 Start the Kiro_Usage_Log at `docs/KIRO_LOG.md`
    - Priority: P0 · Depends on: 1.1 · Effort: S (~5 min owner)
    - Do: create the log with one line per entry: date · artifact (file path, hook, rule or test) · what happened · resulting change. Add only entries backed by a file or a run: the 29 Nov requirement revisions recorded in `requirements.md` (the Desk_Server became the authority for Page_Ids, Slip_Ids and verification; Requirements 54–63 added), the hosting research in design §13.2 that ruled out Hugging Face Docker Spaces, Koyeb and PythonAnywhere, and the `node --test` directory defect found while writing this plan (task 1.2 note).
    - Expected result: a log with a few dated, real entries.
    - Acceptance: every entry names its artifact and its resulting change; nothing invented.
    - Tests: none (log file).
    - Completion checkpoint: the owner reads `docs/KIRO_LOG.md`.
    - _Requirements: 50.9, 50.10, 50.11_

  - [ ]* 1.4 **Owner task (optional now, required by 17.2):** initialise git and make a first commit
    - Priority: P1 · Depends on: — · Effort: S (~5 min owner)
    - Do: add `__pycache__/` to `.gitignore`, then `git init`, `git add .`, `git commit -m "Baseline before BhootTrace 1.0"`. Render deploys from a Git repository, so this becomes mandatory before task 17.2.
    - Expected result: one commit; `.venv/`, the SQLite files, `.hypothesis/`, `checkpoints/` and `__pycache__/` are not tracked.
    - Acceptance: `git status` is clean after the commit.
    - Tests: `git status --short | head`
    - Completion checkpoint: `git log --oneline` shows the commit.
    - _Requirements: 52.1_

- [x] 2. Checkpoint M0 — record the baseline before any change
  - Priority: P0 · Depends on: 1.1, 1.2, 1.3 · Effort: M (~10 min owner)
  - Run: `cd bhoottrace && ../.venv/bin/python -m unittest discover -s tests` (expect 21 OK), `.venv/bin/python guestbook.py --verify --rounds 5`, `node bhoottrace/browser_check/check_scene.mjs` (expect 88 passing checks).
  - Record: create `docs/QA_REPORT.md` with the date, each command and the pass/fail counts exactly as printed. Rubric (design §15.4): all 15 dimensions "not evaluated" except technical correctness, which cites these baseline counts.
  - Ensure all tests pass, ask the user if questions arise.
  - Completion checkpoint: `docs/QA_REPORT.md` holds real baseline counts.
  - _Requirements: 1.6, 46.6, 47.5_

### M1 · Complete functional vertical slice (simplified 3D)

- [x] 3. M1 · Backend endpoints and schema (`bhoottrace/server.py`)
  - Priority: P0 (3.14–3.21 optional) · Depends on: 2 · Section effort: ~1.5 h owner (P0)

  - [x] 3.1 Add the `scenarios` and `slips` tables, the Scenario_Issuer and the Slip_Issuer
    - Priority: P0 · Depends on: 2 · Effort: M (~10 min owner)
    - Do: in `Ledger.__init__` add both tables with `CREATE TABLE IF NOT EXISTS` (design "Schema additions"). Add `create_scenario(kind)` (version-4 UUID), `issue_slip(page)` (`S-` plus a base36 per-page counter computed inside the insert transaction, retry on a UNIQUE collision, at most 12 characters), `is_issued(page)` and `slip_issued(page, slip)`. Route `POST /api/scenarios` and `POST /api/slips` through the existing body rules. Parameterised SQL only.
    - Expected result: `{"kind":"incident"}` returns 200 `{"page":"<uuid4>","kind":"incident"}`; `{"page":"<issued>"}` returns 200 `{"page":…,"slip":…}`; an unknown kind, an Unissued_Page_Id or a bad body returns 400 JSON and stores nothing.
    - Acceptance: `stays`, `events`, `UNIQUE(page, slip)`, WAL mode and `register_logged` unchanged; create and read only; no endpoint lists Page_Ids.
    - Tests: `cd bhoottrace && ../.venv/bin/python -m unittest discover -s tests`
    - Completion checkpoint: the backend hook shows OK; with `.venv/bin/python bhoottrace/server.py` running, `curl -s -X POST -H 'Content-Type: application/json' -d '{"kind":"incident"}' http://127.0.0.1:8000/api/scenarios` prints a Page_Id.
    - _Requirements: 1.2, 1.3, 1.4, 1.5, 3.6, 3.7, 3.8, 4.2, 4.5, 4.6, 44.2, 44.6, 63.1, 63.9_

  - [x] 3.2 Enforce issued Slip_Ids and detect `unknown-scenario`
    - Priority: P0 · Depends on: 3.1 · Effort: M (~10 min owner)
    - Do: treat a request with the query flag `?scenario=1` as a Scenario_Request (design §8.2a). On `POST /api/check-in`: an issued Page_Id with a Slip_Id not issued for it returns 400 JSON with no Entry and no Event; a Scenario_Request naming a Page_Id absent from `scenarios` returns 404 `{"error":…,"code":"unknown-scenario"}`, stores nothing and records no Event. Apply the same rule to `GET /api/carbon` (404, no `carbon-read` Event) and `POST /api/slips` (400). Put the check in one helper that tasks 3.3 and 3.4 reuse.
    - Expected result: requests without the flag on Unissued_Page_Ids behave exactly as the baseline.
    - Acceptance: every rejection happens before any Event is written; Faults stay exactly `send-receipt` and `after-writing`.
    - Tests: `cd bhoottrace && ../.venv/bin/python -m unittest discover -s tests`
    - Completion checkpoint: the 21 baseline tests still pass (they use raw `new_page()` UUIDs without the flag).
    - _Requirements: 1.1, 3.9, 4.7, 6.1, 7.6, 63.3, 63.5_

  - [x] 3.3 Add the Trace_Reader and the Health_Check
    - Priority: P0 · Depends on: 3.2 · Effort: S (~5 min owner)
    - Do: `GET /api/trace?page=`: exactly one `page` of 1–150 characters, else 400; read-only connection; the page's Events in ascending Event_Id order; flagged unknown page returns `unknown-scenario` 404. `GET /api/health`: 200 `{"ready": true}` when a cheap read-only probe of the tables succeeds, 503 JSON error on a database error; reads no `stays`/`events` rows. Both send `Cache-Control: no-store` and add nothing.
    - Expected result: `tests/support.py` `trace()` and `trace_raw()` work against the endpoint.
    - Acceptance: neither endpoint adds an Entry or Event; health returns no Page_Id, Slip_Id, Entry or Event.
    - Tests: `cd bhoottrace && ../.venv/bin/python -m unittest discover -s tests`
    - Completion checkpoint: `curl -si http://127.0.0.1:8000/api/health` shows 200, `Cache-Control: no-store` and `{"ready": true}`.
    - _Requirements: 2.1, 3.4, 7.1, 7.2, 7.3, 44.6, 62.5, 62.6, 63.3_

  - [x] 3.4 Add the Replay_Verifier `GET /api/verify?page=`
    - Priority: P0 · Depends on: 3.3 · Effort: M (~10 min owner)
    - Do: read the page's Entries and Events through a read-only connection; evaluate conditions (a)–(e) of Requirement 8.2 exactly, with (a) also requiring `scenarios.kind == "replay"`; if the second attempt's `reply-sent` is missing, re-read at least once within 2 s (design §8.3); return the design §8.4 Verification_Result (`passed`, `conditions`, `failing`, `counts`, `receipt`, `slip`, `event_ids`); a read error returns `passed: false` naming the read; 400 on a bad `page`; `unknown-scenario` 404 for flagged unknown pages; `no-store`; adds nothing.
    - Expected result: a correct safe-retry history returns `passed: true`; any broken condition returns `passed: false` and lists it in `failing`.
    - Acceptance: the verifier is the only place that decides repair success.
    - Tests: `cd bhoottrace && ../.venv/bin/python -m unittest discover -s tests`
    - Completion checkpoint: the backend hook shows OK.
    - _Requirements: 3.4, 8.1, 8.2, 8.3, 8.4, 8.5, 8.8, 8.9_

  - [x] 3.5 Add CORS and OPTIONS preflight, `$PORT`, and the static allow-list
    - Priority: P0 · Depends on: 3.4 · Effort: M (~10 min owner)
    - Do: read `ALLOWED_ORIGIN` (comma list; empty means same origin only). On `/api/*` responses whose `Origin` matches, add `Access-Control-Allow-Origin: <origin>`, `Vary: Origin` and `Access-Control-Allow-Headers: Content-Type`; `OPTIONS /api/*` from an allowed origin returns 204 with `Access-Control-Allow-Methods: GET, POST, OPTIONS`; non-API `OPTIONS` stays 404. Factor argument parsing into a function that takes `argv` and the environment: `--port` defaults to `$PORT` when set, `--host` stays `127.0.0.1`. Replace `static_file()` with a path-safe allow-list for `static/`, `static/vendor/` and `static/assets/` sub-paths (`os.path.commonpath`, reject `..`, absolute paths, hidden segments and symlinks); add only the `.webp`, `.m4a` and `.json` content types.
    - Expected result: files under `/static/vendor/` and `/static/assets/` serve; `/static/vendor/../server.py` and `/static/.hidden` return 404.
    - Acceptance: no wildcard origin and no credentials header; the baseline traversal test still passes.
    - Tests: `cd bhoottrace && ../.venv/bin/python -m unittest discover -s tests` and `node bhoottrace/browser_check/check_scene.mjs` (still 88 passing, `index.html` unchanged)
    - Completion checkpoint: with `ALLOWED_ORIGIN=http://localhost:5500 .venv/bin/python bhoottrace/server.py`, `curl -si -X OPTIONS -H 'Origin: http://localhost:5500' http://127.0.0.1:8000/api/check-in` shows 204.
    - _Requirements: 1.4, 2.7, 44.5, 49.2, 62.15_

  - [x] 3.6 Write example tests for the issuers, the issued-slip rule and `unknown-scenario`
    - Priority: P0 · Depends on: 3.2 · Effort: S (~5 min owner)
    - Do: new `bhoottrace/tests/test_api_scenarios.py` (unittest, temporary database, port 0, `tests/support.py` helpers, no Ledger mocks): valid kinds; 400 for an unknown kind, bad bodies and an Unissued_Page_Id on `/api/slips` with all tables unchanged; an unissued Slip_Id on an issued page returns 400 with no Entry and no Event; `unknown-scenario` for flagged check-in (404), carbon (404, no `carbon-read`) and slips (400) with nothing stored; unflagged requests on Unissued_Page_Ids keep baseline behaviour; two interleaved scenario sessions keep their Entries apart.
    - Expected result: new tests pass alongside the baseline.
    - Acceptance: assertions read the real Ledger through `all_rows` and `all_events`.
    - Tests: `cd bhoottrace && ../.venv/bin/python -m unittest discover -s tests`
    - Completion checkpoint: the hook output shows more than 21 tests and OK.
    - _Requirements: 3.8, 3.9, 4.6, 4.7, 43.6, 46.7, 63.3, 63.5, 63.11_

  - [x] 3.7 Write example tests for trace, health, CORS, host/port and static serving
    - Priority: P0 · Depends on: 3.3, 3.5 · Effort: S (~5 min owner)
    - Do: new `bhoottrace/tests/test_api_trace_health.py`: trace order and validation (missing, repeated, empty, 151 characters → 400), read-only (no new Event), `no-store`, flagged unknown page → 404; health 200 body and header, 503 when the probe hits a database error, adds nothing; a Ledger error mid-request returns 500 JSON and the next request still succeeds; CORS headers only for allowed origins, OPTIONS 204, non-API OPTIONS 404, no CORS headers when `ALLOWED_ORIGIN` is unset; `$PORT` default and `127.0.0.1` default host through the argument-parsing function; the allow-list serves `vendor/` and `assets/` files and rejects traversal, hidden files and symlinks.
    - Expected result: new tests pass alongside the baseline.
    - Acceptance: each test names its requirement criterion in its name or docstring.
    - Tests: `cd bhoottrace && ../.venv/bin/python -m unittest discover -s tests`
    - Completion checkpoint: the hook output shows OK.
    - _Requirements: 2.7, 7.1, 7.2, 7.3, 43.7, 44.5, 46.3, 49.2, 62.5, 62.6, 62.15, 62.19_

  - [x] 3.8 Write example tests for the Replay_Verifier and the story's backend flows
    - Priority: P0 · Depends on: 3.4 · Effort: M (~10 min owner)
    - Do: new `bhoottrace/tests/test_verifier.py`: passed for a real replay (issued `replay` page, `after-writing` check-in, safe retry with the same slip and guest); failed for the unsafe-retry history; one failing case per condition (a)–(e), built by writing rows into the temporary database; passed when `reply-sent` is inserted up to 1 s after the first read (background thread); the result carries counts, Receipt, Slip_Id and Event_Ids; 400 on a bad page; adds nothing. Also: commit despite a Lost_Acknowledgement, an unsafe retry creates a second Entry, a safe retry returns the same Receipt, `after-writing` sends no bytes and logs `reply-withheld`, `send-receipt` logs `reply-sent` with its status.
    - Expected result: new tests pass alongside the baseline.
    - Acceptance: every outcome is checked through actual Ledger reads.
    - Tests: `cd bhoottrace && ../.venv/bin/python -m unittest discover -s tests`
    - Completion checkpoint: the hook output shows OK.
    - _Requirements: 6.2, 6.3, 8.3, 8.4, 8.8, 8.9, 46.2, 46.5, 46.8_

  - [x] 3.9 Write property test for Slip_Issuer distinctness
    - **Property 4: Slip_Ids are short and pairwise distinct**
    - **Validates: Requirements 4.5, 4.8**
    - Priority: P0 · Depends on: 3.1 · Effort: S (~5 min owner)
    - Do: `bhoottrace/tests/test_properties_p04_slip_ids.py`, Hypothesis `@settings(max_examples=100, deadline=None)`, comment tag `Feature: guest-who-never-left, Property 4: …`.
    - Expected result: every generated sequence of issuer calls yields Slip_Ids of at most 12 characters, all distinct.
    - Acceptance: runs at least 100 examples and names Requirement 4.8.
    - Tests: `cd bhoottrace && ../.venv/bin/python -m unittest discover -s tests`
    - Completion checkpoint: the hook output shows OK.
    - _Requirements: 4.5, 4.8, 46.7, 50.14_

  - [x] 3.10 Write property test for distinct operations
    - **Property 7: Distinct operations are never collapsed**
    - **Validates: Requirements 5.3, 5.4**
    - Priority: P0 · Depends on: 3.2 · Effort: S (~5 min owner)
    - Do: `bhoottrace/tests/test_properties_p07_distinct_ops.py`; generated sets of distinct Slip_Ids on one issued page, including shared guest names; assert one Entry per distinct Slip_Id.
    - Expected result: the property holds for 100 generated cases.
    - Acceptance: tagged with Property 7 and Requirements 5.3, 5.4.
    - Tests: `cd bhoottrace && ../.venv/bin/python -m unittest discover -s tests`
    - Completion checkpoint: the hook output shows OK.
    - _Requirements: 5.3, 5.4, 46.4, 50.14_

  - [x] 3.11 Write property test for Event pairing
    - **Property 11: Event pairing per Check_In**
    - **Validates: Requirements 7.4, 7.5**
    - Priority: P0 · Depends on: 3.3 · Effort: S (~5 min owner)
    - Do: `bhoottrace/tests/test_properties_p11_event_pairing.py`; generated sequences of valid check-ins (mixed Faults, repeats, conflicts); assert each `check-in-received` has exactly one outcome Event with its Request_Ref and at most one reply Event with the same Request_Ref and Slip_Id.
    - Expected result: the property holds for 100 generated cases.
    - Acceptance: reads Events through `all_events` or the Trace_Reader; tagged with Property 11.
    - Tests: `cd bhoottrace && ../.venv/bin/python -m unittest discover -s tests`
    - Completion checkpoint: the hook output shows OK.
    - _Requirements: 7.4, 7.5, 46.4, 50.14_

  - [x] 3.12 Write property test for idempotent Ledger start
    - **Property 20: Ledger start is idempotent and never mutates stored rows**
    - **Validates: Requirements 63.1, 63.2, 7.8, 1.3**
    - Priority: P0 · Depends on: 3.1 · Effort: S (~5 min owner)
    - Do: `bhoottrace/tests/test_properties_p20_restart.py`; generated sequences of server starts on one file (missing, empty, existing, and a pre-Event_Log schema) with issuer and check-in requests between starts; compare schema and all rows immediately before and after each start.
    - Expected result: the property holds for 100 generated cases.
    - Acceptance: tagged with Property 20.
    - Tests: `cd bhoottrace && ../.venv/bin/python -m unittest discover -s tests`
    - Completion checkpoint: the hook output shows OK.
    - _Requirements: 1.3, 7.8, 63.1, 63.2, 63.11, 50.14_

  - [x] 3.13 Tag the baseline property tests that already cover design Properties 6, 8 and 9
    - Priority: P0 · Depends on: 2 · Effort: S (~5 min owner)
    - Do: add one comment line `# Also: Feature: guest-who-never-left, Property N … Validates: Requirements …` above `test_idempotent_slip_handling` (Property 6, Requirements 5.1, 5.2), `test_conflicting_guest_preserves_records` (Property 8, Requirement 5.5) and `test_rejected_check_in_leaves_ledger_unchanged` (Property 9, Requirement 6.1). Change no assertion. Property 10 needs an Event-table check that the baseline lacks, so it stays a new test (3.18).
    - Expected result: traceability from the new properties to existing tests.
    - Acceptance: `git diff`/file diff shows comment lines only; 21 baseline tests unchanged in behaviour.
    - Tests: `cd bhoottrace && ../.venv/bin/python -m unittest discover -s tests`
    - Completion checkpoint: the hook output shows OK.
    - _Requirements: 46.6, 50.14_

  - [ ]* 3.14 Write property test for scenario issuance
    - **Property 1: Scenario issuance round-trip**
    - **Validates: Requirements 3.7**
    - Priority: P1 · Depends on: 3.1 · Effort: S (~5 min owner)
    - Do: `bhoottrace/tests/test_properties_p01_scenarios.py`; every valid kind returns a version-4 UUID recognised as issued with that kind.
    - Expected result / Acceptance: 100 examples pass; tagged with Property 1.
    - Tests: `cd bhoottrace && ../.venv/bin/python -m unittest discover -s tests`
    - Completion checkpoint: the hook output shows OK.
    - _Requirements: 3.7_

  - [ ]* 3.15 Write property test for invalid issuer requests
    - **Property 2: Invalid scenario/slip requests change nothing**
    - **Validates: Requirements 3.8, 4.6**
    - Priority: P1 · Depends on: 3.1 · Effort: S (~5 min owner)
    - Do: `bhoottrace/tests/test_properties_p02_invalid_issuers.py`; generated unknown kinds, Unissued_Page_Ids and broken bodies return 400 with all four tables unchanged.
    - Expected result / Acceptance: 100 examples pass; tagged with Property 2.
    - Tests: `cd bhoottrace && ../.venv/bin/python -m unittest discover -s tests`
    - Completion checkpoint: the hook output shows OK.
    - _Requirements: 3.8, 4.6_

  - [ ]* 3.16 Write property test for page isolation across all readers
    - **Property 3: Page isolation for reads and writes**
    - **Validates: Requirements 3.2, 3.3, 3.4**
    - Priority: P1 · Depends on: 3.4 · Effort: S (~5 min owner)
    - Do: `bhoottrace/tests/test_properties_p03_isolation.py`; interleaved check-ins and carbon, trace and verify reads across several issued pages return only rows of the requested page, and other pages stay unchanged.
    - Expected result / Acceptance: 100 examples pass; tagged with Property 3.
    - Tests: `cd bhoottrace && ../.venv/bin/python -m unittest discover -s tests`
    - Completion checkpoint: the hook output shows OK.
    - _Requirements: 3.2, 3.3, 3.4_

  - [ ]* 3.17 Write property test for unissued slips on issued pages
    - **Property 5: Unissued slip on an issued page is rejected cleanly**
    - **Validates: Requirements 4.7**
    - Priority: P1 · Depends on: 3.2 · Effort: S (~5 min owner)
    - Do: `bhoottrace/tests/test_properties_p05_unissued_slip.py`; any Slip_Id not issued for an issued page returns 400 with no Entry and no Event.
    - Expected result / Acceptance: 100 examples pass; tagged with Property 5.
    - Tests: `cd bhoottrace && ../.venv/bin/python -m unittest discover -s tests`
    - Completion checkpoint: the hook output shows OK.
    - _Requirements: 4.7_

  - [ ]* 3.18 Write property test for validation writing nothing
    - **Property 10: Validation failure writes nothing**
    - **Validates: Requirements 7.6**
    - Priority: P1 · Depends on: 3.2 · Effort: S (~5 min owner)
    - Do: `bhoottrace/tests/test_properties_p10_validation_events.py`; invalid check-in bodies leave both `stays` and `events` unchanged.
    - Expected result / Acceptance: 100 examples pass; tagged with Property 10.
    - Tests: `cd bhoottrace && ../.venv/bin/python -m unittest discover -s tests`
    - Completion checkpoint: the hook output shows OK.
    - _Requirements: 7.6_

  - [ ]* 3.19 Write property test for trace order
    - **Property 12: Trace is the page's events in ascending order**
    - **Validates: Requirements 7.1**
    - Priority: P1 · Depends on: 3.3 · Effort: S (~5 min owner)
    - Do: `bhoottrace/tests/test_properties_p12_trace_order.py`; after generated check-ins and reads, the trace equals that page's Events in strictly ascending Event_Id order.
    - Expected result / Acceptance: 100 examples pass; tagged with Property 12.
    - Tests: `cd bhoottrace && ../.venv/bin/python -m unittest discover -s tests`
    - Completion checkpoint: the hook output shows OK.
    - _Requirements: 7.1_

  - [ ]* 3.20 Write property test for the verifier decision
    - **Property 13: Replay verification holds iff all conditions hold**
    - **Validates: Requirements 8.2, 8.3, 8.5**
    - Priority: P1 · Depends on: 3.4 · Effort: S (~5 min owner)
    - Do: `bhoottrace/tests/test_properties_p13_verifier.py`; generate correct replay histories and single-condition mutations written into a temporary database; assert passed iff all of (a)–(e) hold and that `failing` names the broken condition.
    - Expected result / Acceptance: 100 examples pass; tagged with Property 13.
    - Tests: `cd bhoottrace && ../.venv/bin/python -m unittest discover -s tests`
    - Completion checkpoint: the hook output shows OK.
    - _Requirements: 8.2, 8.3, 8.5_

  - [ ]* 3.21 **Owner task (optional):** early deployment rehearsal of the Desk_Server
    - Priority: P1 · Depends on: 3.5 (and 1.4 plus a GitHub push) · Effort: M (~20 min owner)
    - Do: create a Render free Web Service with start command `python bhoottrace/server.py --host 0.0.0.0 --port $PORT`; with `curl`, check `/api/health`, create an `incident` scenario and a slip, send an `after-writing` check-in (expect no body or a 502), then read `/api/trace?page=…&scenario=1` and confirm `reply-withheld`.
    - Expected result: early proof that the hosting proxy keeps the controlled Lost_Acknowledgement readable through the trace.
    - Acceptance: the trace shows `check-in-received`, `entry-created` and `reply-withheld` for the slip.
    - Tests: the `curl` commands above.
    - Completion checkpoint: the owner pastes the outputs into `docs/KIRO_LOG.md`.
    - _Requirements: 49.2, 49.3_

- [x] 4. Checkpoint — backend green
  - Priority: P0 · Depends on: 3.1–3.13 · Effort: S (~5 min owner)
  - Run: `cd bhoottrace && ../.venv/bin/python -m unittest discover -s tests`, `.venv/bin/python guestbook.py --verify --rounds 5`, `node bhoottrace/browser_check/check_scene.mjs` (still 88 passing).
  - Record one dated line with the counts in `docs/QA_REPORT.md`; add a `docs/KIRO_LOG.md` entry for any defect a hook or property test caught, quoting the failing output.
  - Ensure all tests pass, ask the user if questions arise.
  - Completion checkpoint: all three commands pass.
  - _Requirements: 1.6, 46.1, 46.6, 50.10_

- [x] 5. M1 · Story_Director pure module and Node tests
  - Priority: P0 (5.11–5.13 optional) · Depends on: 4 · Section effort: ~1.7 h owner (P0)

  - [x] 5.1 Create the story data module `bhoottrace/static/story-data.js`
    - Priority: P0 · Depends on: 4 · Effort: M (~10 min owner)
    - Do: an ES module with no DOM access holding: the Table 1 Script_Lines verbatim; the Table 2 Objectives plus the design §5.2 Objectives for CARBON_EVIDENCE, RECONSTRUCTION_READY and ERROR_RECOVERY; the §5.2 state table (Objective, Camera_Anchor, Lighting_State, Tension_Level, backend prerequisite, exit, interactions, Accessible_Layer behaviour, Script_Lines); the Table 7 raise/answer rows; the Table 8 delivery (Spoken or Written, Speech_Estimate, Reading_Estimate); the Table 9 carriers; the §7.1 Cue_Sheet ids, triggers and buses; the §4.2/§4.3 timing baselines.
    - Design gap to resolve: with the §5.2 Tension values, branch 4A has only one rise-and-fall cycle (the first fall to ≤1 is at REPAIR_VERIFIED), but Requirement 58.2 needs two. Ask the owner to approve one change, for example ROOT_CAUSE_DISCOVERED = 1, before finishing; do not edit `design.md` in this task.
    - Expected result: one importable data module read by the director, renderer and tests.
    - Acceptance: text equals Table 1 character for character; every Story_State of Requirement 9.1 is present; the approved Tension values give at least two cycles on 4A.
    - Tests: `node -e "import('./bhoottrace/static/story-data.js').then(m => console.log(Object.keys(m)))"`
    - Completion checkpoint: the command prints the exported table names.
    - _Requirements: 9.1, 9.2, 22.4, 24.1, 36.16, 57.1, 57.7, 58.2, 61.2_

  - [x] 5.2 Create the evidence predicates `bhoottrace/static/evidence.js`
    - Priority: P0 · Depends on: 5.1 · Effort: M (~10 min owner)
    - Do: pure functions over Desk_Server bodies (design §8): `lostAckEvidence(trace, slip)` (`check-in-received` with Fault `after-writing`, its `entry-created`/`entry-reused`, and `reply-withheld` with that Request_Ref); `firstEntryInCarbon(carbon, slip, guest)`; `duplicateEvidence(retryReply, firstReceipt, carbon)` (200 with a different Receipt; two Entries, different Slip_Ids, same guest); `idempotentRetryEvidence(reply, originalReceipt)`; `t14Labels(trace, carbon, firstSlip, secondSlip)` returning only labels whose source exists plus a `missing` list; `verifiedEndingGate(safeRetry, verifyResult, originalReceipt)` returning `pass`, `hold` or `error` (the dual gate).
    - Expected result: the single place that decides whether backend evidence is present.
    - Acceptance: no DOM, WebGL or Audio import; Receipts and Event_Ids compared only within one Page_Id; no inferred or placeholder Event.
    - Tests: `node --test 'bhoottrace/tests_js/*.test.mjs'` (covered by 5.7–5.10)
    - Completion checkpoint: the Story_Director hook is green once 5.3 exists.
    - _Requirements: 4.1, 6.5, 6.7, 6.8, 8.6, 10.1, 15.3, 16.3, 18.4, 18.5, 18.11, 19.7, 20.7, 20.8, 20.9, 63.10_

  - [x] 5.3 Create the Node test support `bhoottrace/tests_js/support.mjs`
    - Priority: P0 · Depends on: 4 · Effort: S (~5 min owner)
    - Do: a fake `api` with an in-memory model of the Desk_Server that issues pages and slips and produces the same Event kinds and order as `server.py`, with switches to inject: no reply, a rejected fetch (proxy 502), timeout, 409, non-JSON, unexpected shape, missing `reply-withheld`, verify failed, verify request error, Receipt mismatch and `unknown-scenario`; a fake clock (`setTimer`, `clearTimer`, `advance`); a mulberry32 seeded PRNG; a `runPath(director, choices)` driver. Add `tests_js/support.test.mjs` with one sanity test (the fake trace is in ascending Event_Id order) so the glob has a file to run.
    - Expected result: deterministic, seedable fakes for every director test.
    - Acceptance: no npm dependency.
    - Tests: `node --test 'bhoottrace/tests_js/*.test.mjs'`
    - Completion checkpoint: the Story_Director hook shows `# pass 1`.
    - _Requirements: 47.1, 47.2_

  - [x] 5.4 Implement the Story_Director core and the incident path
    - Priority: P0 · Depends on: 5.1, 5.2 · Effort: L (~20 min owner)
    - Do: `bhoottrace/static/story-director.js` exporting `createStoryDirector({ api, clock, settings })` → `{ state, dispatch, on, context, records }`. States LOADING → READY → ARRIVAL → WARNING → CHECK_IN_READY → CHECK_IN_PENDING → ACKNOWLEDGEMENT_LOST → RETRY_DECISION, plus ERROR_RECOVERY. Readiness gate (no issuer or check-in request before `HEALTH_OK`); incident page and first Slip_Id from the issuers; Fault `after-writing` only on each session's first check-in, `send-receipt` on retries; trace read plus `lostAckEvidence` before ACKNOWLEDGEMENT_LOST; T-07, then T-08 after 1–3 s; unaccepted events change nothing and send nothing; one pending request at a time with interactions disabled; 20 s timeout and unexpected status or body → ERROR_RECOVERY with one recovery action; `ANIMATION_DONE`/`SKIP` handshake; each Story_Event recorded with its Page_Id, Slip_Id, Receipt and Event_Ids; settings flags never change transitions or requests.
    - Expected result: the director runs the incident path in Node against the fake api.
    - Acceptance: no `window`, `document`, `THREE` or `AudioContext` reference.
    - Tests: `node --test 'bhoottrace/tests_js/*.test.mjs'`
    - Completion checkpoint: the Story_Director hook stays green.
    - _Requirements: 2.3, 3.1, 4.4, 6.4, 6.5, 6.6, 6.7, 6.8, 6.9, 9.3, 9.4, 9.5, 9.6, 9.7, 9.8, 10.2, 10.3, 11.4, 12.1, 12.4, 12.5, 13.3, 14.1, 14.2, 14.3, 25.4, 43.1, 43.2, 43.3, 62.7, 62.11_

  - [x] 5.5 Implement branches 4A and 4B up to BHOOT_VISION_READY
    - Priority: P0 · Depends on: 5.4 · Effort: M (~10 min owner)
    - Do: T-09 → UNSAFE_RETRY_PENDING (new Slip_Id on the same page, same guest, `send-receipt`) → DUPLICATE_CONFIRMED on `duplicateEvidence` → APPARITION_MANIFESTED after the presentation is done → BHOOT_VISION_READY after T-11. T-10 → carbon read → CARBON_EVIDENCE on `firstEntryInCarbon`, else ERROR_RECOVERY → RECONSTRUCTION_READY after the D-04 hold → T-12 → new `reconstruction` page, `after-writing`, lost-acknowledgement evidence, unsafe retry → DUPLICATE_CONFIRMED carrying a reconstruction label → shared path. HTTP 409 → ERROR_RECOVERY with the server's message. Keep the Incident_Session single-Entry result for comparison. No time limit at choices.
    - Expected result: both branches converge at APPARITION_MANIFESTED and continue identically.
    - Acceptance: the director never invents a Slip_Id; the reconstruction runs on its own Page_Id.
    - Tests: `node --test 'bhoottrace/tests_js/*.test.mjs'`
    - Completion checkpoint: the Story_Director hook stays green.
    - _Requirements: 2.4, 3.2, 3.3, 5.6, 14.5, 15.1, 15.3, 15.4, 15.5, 16.1, 16.2, 16.3, 16.4, 16.5, 16.6, 16.7, 17.2, 22.3, 23.3_

  - [x] 5.6 Implement Bhoot_Vision, repair, safe replay, the dual gate, the ending and restart recovery
    - Priority: P0 · Depends on: 5.5 · Effort: L (~20 min owner)
    - Do: lens activation → trace and carbon reads of the duplicate page → BHOOT_VISION_ACTIVATED → REALITY_REVEAL with labels from `t14Labels` (any missing source → ERROR_RECOVERY) → after six labels and D-06/D-07 → ROOT_CAUSE_DISCOVERED → REPAIR_DECISION. T-15 reveals D-09, sends nothing and stays. T-16 → REPAIR_SELECTED, D-10, T-17, T-18 → new `replay` page and issued Slip_Id → `after-writing` (SAFE_REPLAY_STARTED) → lost-acknowledgement evidence → safe retry with the same slip and guest → IDEMPOTENT_RETRY_CONFIRMED on a 200 with the Original_Receipt → REPAIR_VERIFICATION_PENDING → verify → `verifiedEndingGate`: `pass` → REPAIR_VERIFICATION_PASSED → REPAIR_VERIFIED → EXORCISM → D-11, D-12, T-20 → CASE_COMPLETED → CASE_COMPLETE; verify failed or request error → REPAIR_VERIFICATION_FAILED with a rerun on a new page; passed with a mismatched Receipt or no 200 → ERROR_RECOVERY. `unknown-scenario` on any current page → ERROR_RECOVERY with the single action "Start a new night" and no further request on old pages. "Replay the investigation" and "Start a new night" start a fresh playthrough with new pages.
    - Expected result: the complete narrative runs in Node from LOADING to CASE_COMPLETE on both branches.
    - Acceptance: CASE_COMPLETE is reachable only through REPAIR_VERIFIED.
    - Tests: `node --test 'bhoottrace/tests_js/*.test.mjs'`
    - Completion checkpoint: the Story_Director hook stays green.
    - _Requirements: 3.5, 8.1, 8.6, 18.1, 18.5, 18.6, 19.1, 19.2, 19.3, 19.4, 19.6, 19.7, 19.8, 19.9, 20.1, 20.7, 20.8, 20.9, 21.1, 21.2, 43.4, 63.6, 63.7, 63.8, 63.10_

  - [x] 5.7 Write example tests for the Story_Director
    - Priority: P0 · Depends on: 5.3, 5.6 · Effort: M (~10 min owner)
    - Do: `bhoottrace/tests_js/story-director.test.mjs`: full 4A and 4B paths; wrong repair (T-15, then T-16); the Objective of each state; interactions disabled while pending; no request before `HEALTH_OK`; T-14 labels from a recorded trace list including a missing-source case; ERROR_RECOVERY for timeout, non-JSON, unexpected status, 409, missing `reply-withheld`, a dropped `send-receipt`, verify failed, verify request error, Receipt mismatch and `unknown-scenario` (with no later request); CASE_COMPLETE only via REPAIR_VERIFIED.
    - Expected result: every listed case passes.
    - Acceptance: each test name cites its requirement criterion.
    - Tests: `node --test 'bhoottrace/tests_js/*.test.mjs'`
    - Completion checkpoint: the hook shows the new pass count and `# fail 0`.
    - _Requirements: 5.6, 6.9, 19.2, 24.1, 43.4, 47.1, 50.14, 62.7, 63.6, 63.8_

  - [x] 5.8 Write property test for evidence-gated effects
    - **Property 15: Supernatural effects are gated by evidence**
    - **Validates: Requirements 10.1, 10.2, 43.4**
    - Priority: P0 · Depends on: 5.3, 5.6 · Effort: S (~5 min owner)
    - Do: `bhoottrace/tests_js/p15-evidence-gates.test.mjs`; at least 100 seeded random backend-outcome sequences; DUPLICATE_RECORD_CONFIRMED, APPARITION_MANIFESTED, IDEMPOTENT_RETRY_CONFIRMED, REPAIR_VERIFICATION_PASSED and CASE_COMPLETED appear only with their Table 3 evidence; CASE_COMPLETE only via REPAIR_VERIFIED. Print the seed on failure.
    - Expected result / Acceptance: passes for 100+ sequences; tagged `Feature: guest-who-never-left, Property 15`.
    - Tests: `node --test 'bhoottrace/tests_js/*.test.mjs'`
    - Completion checkpoint: the hook shows `# fail 0`.
    - _Requirements: 10.1, 10.2, 43.4, 47.2, 50.14_

  - [x] 5.9 Write property test for the Verified_Ending dual gate
    - **Property 19: The Verified_Ending obeys the dual gate for every outcome combination**
    - **Validates: Requirements 20.7, 20.8, 20.9, 20.10, 8.6**
    - Priority: P0 · Depends on: 5.3, 5.6 · Effort: S (~5 min owner)
    - Do: `bhoottrace/tests_js/p19-dual-gate.test.mjs`; all 16 combinations of four Safe_Retry outcomes × four verifier outcomes, plus 100 seeded runs with random timing; REPAIR_VERIFICATION_PASSED and EXORCISM only for 200-with-Original_Receipt × passed-with-Original_Receipt; Held_Bell when only the 200 is present; else ERROR_RECOVERY or REPAIR_VERIFICATION_FAILED.
    - Expected result / Acceptance: every combination behaves as stated; tagged with Property 19.
    - Tests: `node --test 'bhoottrace/tests_js/*.test.mjs'`
    - Completion checkpoint: the hook shows `# fail 0`.
    - _Requirements: 8.6, 20.7, 20.8, 20.9, 20.10, 50.14_

  - [x] 5.10 Write property test for question order
    - **Property 18: Questions are raised before they are answered**
    - **Validates: Requirements 22.5, 22.6**
    - Priority: P0 · Depends on: 5.3, 5.6 · Effort: S (~5 min owner)
    - Do: `bhoottrace/tests_js/p18-question-order.test.mjs`; seeded playthroughs on 4A and 4B (varying wrong-repair detours and timings); for each Table 7 row in `story-data.js`, the raising line or object is recorded before its answer.
    - Expected result / Acceptance: passes for 100+ runs; tagged with Property 18.
    - Tests: `node --test 'bhoottrace/tests_js/*.test.mjs'`
    - Completion checkpoint: the hook shows `# fail 0`.
    - _Requirements: 22.5, 22.6, 50.14_

  - [ ]* 5.11 Write property test for lost-acknowledgement evidence
    - **Property 14: Lost acknowledgement requires withheld evidence**
    - **Validates: Requirements 6.5, 6.6, 6.7, 6.9**
    - Priority: P1 · Depends on: 5.3, 5.4 · Effort: S (~5 min owner)
    - Do: `bhoottrace/tests_js/p14-lost-ack.test.mjs`; random traces and failure modes after an `after-writing` check-in; ACKNOWLEDGEMENT_LOST exactly when the three Events exist, else ERROR_RECOVERY with no Table 3 effect.
    - Expected result / Acceptance: 100+ runs pass; tagged with Property 14.
    - Tests: `node --test 'bhoottrace/tests_js/*.test.mjs'`
    - Completion checkpoint: the hook shows `# fail 0`.
    - _Requirements: 6.5, 6.6, 6.7, 6.9_

  - [ ]* 5.12 Write property test for inert unknown events
    - **Property 16: Unknown events are inert**
    - **Validates: Requirements 9.5**
    - Priority: P1 · Depends on: 5.3, 5.6 · Effort: S (~5 min owner)
    - Do: `bhoottrace/tests_js/p16-unknown-events.test.mjs`; random states and unaccepted events leave the state unchanged and send no request.
    - Expected result / Acceptance: 100+ runs pass; tagged with Property 16.
    - Tests: `node --test 'bhoottrace/tests_js/*.test.mjs'`
    - Completion checkpoint: the hook shows `# fail 0`.
    - _Requirements: 9.5_

  - [ ]* 5.13 Write property test for settings invariance
    - **Property 17: Settings do not change the state path**
    - **Validates: Requirements 9.8**
    - Priority: P1 · Depends on: 5.3, 5.6 · Effort: S (~5 min owner)
    - Do: `bhoottrace/tests_js/p17-settings.test.mjs`; the same seeded input with Reduced_Motion, muted, skipped animations and LOW produces the same state and request sequence as the default.
    - Expected result / Acceptance: 100+ runs pass; tagged with Property 17.
    - Tests: `node --test 'bhoottrace/tests_js/*.test.mjs'`
    - Completion checkpoint: the hook shows `# fail 0`.
    - _Requirements: 9.8_

- [x] 6. Checkpoint — Story_Director green
  - Priority: P0 · Depends on: 5.1–5.10 · Effort: S (~5 min owner)
  - Run: `node --test 'bhoottrace/tests_js/*.test.mjs'` and `cd bhoottrace && ../.venv/bin/python -m unittest discover -s tests`.
  - Record one dated line with both counts in `docs/QA_REPORT.md`; log any defect a property test caught in `docs/KIRO_LOG.md` with the seed and failing output.
  - Ensure all tests pass, ask the user if questions arise.
  - Completion checkpoint: both suites report zero failures.
  - _Requirements: 47.1, 47.5, 50.10_

- [x] 7. M1 · Front-end foundation and the new browser harness
  - Priority: P0 (7.6 optional) · Depends on: 6 · Section effort: ~35 min owner (P0)

  - [x] 7.1 Create `check_scene_3d.mjs` with the ported serving and traversal checks
    - Priority: P0 · Depends on: 6 · Effort: M (~10 min owner)
    - Do: move the Chrome/CDP/`serve_temp.py` harness from `check_scene.mjs` into `bhoottrace/browser_check/cdp_harness.mjs`. New `check_scene_3d.mjs` ports the static-serving, path-traversal and no-third-party-request checks and adds: `/static/vendor/` and `/static/assets/` files served; `/static/vendor/../server.py` and hidden files 404; OPTIONS preflight 204 with `ALLOWED_ORIGIN`. Each check prints its requirement IDs as the old harness does.
    - Expected result: the new harness passes while the old `check_scene.mjs` still passes against the unchanged page.
    - Acceptance: Node 22 globals only, no npm packages.
    - Tests: `node bhoottrace/browser_check/check_scene_3d.mjs` and `node bhoottrace/browser_check/check_scene.mjs`
    - Completion checkpoint: both print zero failures.
    - _Requirements: 2.1, 2.6, 2.7, 44.4, 47.3, 62.15_

  - [x] 7.2 Vendor Three.js r187 and start the Asset_Manifest
    - Priority: P0 · Depends on: 6 · Effort: S (~5 min owner)
    - Do: once, at development time: `curl -L -o /tmp/three.tgz https://registry.npmjs.org/three/-/three-0.187.0.tgz`, extract `package/build/three.module.js`, every local file it imports (from r171 onward this includes `package/build/three.core.js`; check with `grep -o "from './[^']*'" three.module.js`) and `package/LICENSE` into `bhoottrace/static/vendor/three/`. Create `bhoottrace/static/assets/ASSET_MANIFEST.md` and `assets.json` with the Three.js row and the procedural rows of design §10, listing only files present.
    - Expected result: the import-map target and its imports exist and are served.
    - Acceptance: version 0.187.0 confirmed from `package/package.json`; MIT text present. If 0.187.0 is not on the registry, stop and ask the owner which version to pin.
    - Tests: `curl -sI http://127.0.0.1:8000/static/vendor/three/three.module.js` (200, `text/javascript`) and `cd bhoottrace && ../.venv/bin/python -m unittest discover -s tests`
    - Completion checkpoint: both vendored files return 200.
    - _Requirements: 28.4, 45.1, 45.2, 45.3_

  - [x] 7.3 Create the API adapter `api.js` and `config.js`
    - Priority: P0 · Depends on: 6 · Effort: M (~10 min owner)
    - Do: `bhoottrace/static/config.js` sets `window.BHOOTTRACE_API_BASE = ""`. `bhoottrace/static/api.js` exports `createApi({ base, fetch, timeoutMs: 20000 })` with `health`, `createScenario`, `issueSlip`, `checkIn`, `carbon`, `trace`, `verify`; every Scenario_Request carries `?scenario=1`; returns `{ ok, status, body }` or `{ ok: false, reason }` with reasons `no-reply`, `timeout`, `http`, `bad-json`, `bad-shape`, `unknown-scenario`; a rejected fetch and a response the Desk_Server did not send (proxy 502 page) are both `no-reply`; 20 s abort through `AbortController`.
    - Expected result: one adapter used by the director in the browser.
    - Acceptance: requests go only to `BHOOTTRACE_API_BASE` (same origin when empty).
    - Tests: `node --test 'bhoottrace/tests_js/*.test.mjs'` (adapter tests in 7.6)
    - Completion checkpoint: the hook stays green.
    - _Requirements: 3.1, 6.6, 43.1, 43.2, 44.4, 62.16, 63.4_

  - [x] 7.4 Create the readiness module `connection.js`
    - Priority: P0 · Depends on: 7.3 · Effort: S (~5 min owner)
    - Do: `startConnection({ api, clock })`: first Health_Check within 1 s of navigation start, before any 3D asset; retry a failed or timed-out check every 3–5 s; `isReady()` and a `ready` event after a 200 with a valid body; Connection_Status text "Connecting to the guesthouse server…", marked as the real server connection and distinct from the story's silence cues; after 90 s without success, plain text saying the server is not responding and that this is a real connection problem, with a retry that starts a new 90 s wait; never a cached or simulated value.
    - Expected result: honest readiness state the director and UI can subscribe to.
    - Acceptance: no Scenario_Issuer, Slip_Issuer or Check_In request is triggered by this module.
    - Tests: `node --test 'bhoottrace/tests_js/*.test.mjs'`
    - Completion checkpoint: the hook stays green.
    - _Requirements: 62.4, 62.8, 62.9, 62.10, 62.11, 62.12, 62.14_

  - [x] 7.5 Extract the shared UI helpers into `ui-helpers.js`
    - Priority: P0 · Depends on: 6 · Effort: S (~5 min owner)
    - Do: move from `scene.js` into `bhoottrace/static/ui-helpers.js`: guest-name normalisation (trim, at most 80 characters, default "Kiro"), textContent-only setters, the clear-then-set live-region announcer, focus on the first enabled control, Reduced_Motion detection (in-app setting plus `prefers-reduced-motion`).
    - Expected result: one implementation shared by the 3D path and the Fallback_Scene.
    - Acceptance: no `innerHTML` with stored or typed values.
    - Tests: `node --test 'bhoottrace/tests_js/*.test.mjs'`
    - Completion checkpoint: the hook stays green.
    - _Requirements: 2.2, 40.2, 44.1_

  - [ ]* 7.6 Write unit tests for `api.js` and `connection.js`
    - Priority: P1 · Depends on: 5.3, 7.3, 7.4 · Effort: S (~5 min owner)
    - Do: `bhoottrace/tests_js/api-connection.test.mjs` with an injected fake fetch and the fake clock: each failure classification, `?scenario=1` marking, 20 s abort, 3–5 s retry cadence, 90 s honest failure and retry.
    - Expected result / Acceptance: all cases pass.
    - Tests: `node --test 'bhoottrace/tests_js/*.test.mjs'`
    - Completion checkpoint: the hook shows `# fail 0`.
    - _Requirements: 43.1, 43.2, 62.4, 62.11, 62.12, 63.4_

- [x] 8. M1 · Scene shell and simplified 3D room
  - Priority: P0 · Depends on: 7.1, 7.2, 7.4, 7.5 · Section effort: ~1.1 h owner

  - [x] 8.1 Replace `index.html` with the 3D shell and retire `check_scene.mjs`
    - Priority: P0 · Depends on: 7.1, 7.5 · Effort: M (~10 min owner)
    - Do: new `bhoottrace/static/index.html`: the Identity_Frame (T-01, T-02, T-03 in HTML over a CSS backdrop, visible before any script); T-04; Sound (with master volume), Reduced_Effects, Graphics_Preset and technical-information controls; the technical panel text of Requirement 11.5 in at most 80 words; the `<canvas>`; containers for the Accessible_Layer, Subtitles/Captions, Objective/Hint, Connection_Status and Case_Report; the optional guest-name field prefilled "Kiro" with a note that the name is saved on the demo server; an import map `three → /static/vendor/three/three.module.js`; `<template id="fallback-desk">` holding the old 2D desk markup. New `static/scene3d.css`; keep `scene.css` for the fallback; stop loading `scene.js` (leave the file). In the header of `check_scene_3d.mjs` list each retired `check_scene.mjs` check with its reason (2D visuals replaced), then stop running the old file.
    - Expected result: `/` shows the title frame with no console errors.
    - Acceptance: no feature cards, sign-in or mandatory name entry; no other navigation.
    - Tests: `node bhoottrace/browser_check/check_scene_3d.mjs` and `cd bhoottrace && ../.venv/bin/python -m unittest discover -s tests`
    - Completion checkpoint: opening http://127.0.0.1:8000/ shows the titles immediately.
    - _Requirements: 2.5, 2.6, 11.2, 11.3, 11.5, 13.2, 25.6, 36.2, 38.1, 38.6, 38.8, 44.3_

  - [x] 8.2 Create procedural textures and the material library
    - Priority: P0 · Depends on: 7.2 · Effort: M (~10 min owner)
    - Do: `bhoottrace/static/geometry/textures.js`: `<canvas>` generators for wood (grain direction), floor, plaster, brass, paper, leather and glass, each giving a colour map plus a roughness or normal map (at least 256², 512² at BALANCED), and one radial contact-shadow texture. `bhoottrace/static/geometry/materials.js`: one shared `MeshStandardMaterial`/`MeshPhysicalMaterial` per material type; colour maps tagged `SRGBColorSpace`, data maps `NoColorSpace`.
    - Expected result: every room surface and Hero_Object can take a mapped PBR material.
    - Acceptance: no single flat-colour Hero_Object material.
    - Tests: `node bhoottrace/browser_check/check_scene_3d.mjs`
    - Completion checkpoint: the browser check shows no module-load errors.
    - _Requirements: 28.7, 45.2, 60.2, 60.7, 60.11_

  - [x] 8.3 Build the room, furniture and props in `geometry/room.js`
    - Priority: P0 · Depends on: 8.2 · Effort: M (~10 min owner)
    - Do: room 7 × 6 × 3.5 m with floor, walls and ceiling; rain window on the north wall; key rack with 8 hooks and hook index 3 empty; clock at 11:59 with "31 October"; Halloween lantern; empty reception chair; desk (top at Y = 1.00, 2.4 × 0.8 m, bevelled front); carved mirror frame on the east wall; hanging oil lamp. Positions from design §2.2, sizes from Table 10. Export furniture bounding boxes for the camera; a contact shadow under each object.
    - Expected result: the opening composition contains every Requirement 11.6 cue.
    - Acceptance: one room, no corridors.
    - Tests: `node bhoottrace/browser_check/check_scene_3d.mjs`
    - Completion checkpoint: visible in the browser after 8.7.
    - _Requirements: 11.6, 28.1, 28.2, 28.3, 28.5, 55.8, 60.1, 60.7_

  - [x] 8.4 Build the Hero_Objects and Investigator media in `geometry/hero.js`
    - Priority: P0 · Depends on: 8.2 · Effort: M (~10 min owner)
    - Do: candlestick telephone; open guestbook with leather cover and ruled pages; first and second registration slips; carbon sheet; fountain pen; brass bell with a separate striker; lens with a face-down Lens_Note; Annotated_Slip; Room_Token key. Table 10 sizes; paper 0.3–1 mm thick; lathe and extrude forms per design §10.2. Slip_Id areas stay blank until a value is set; every Table 5 medium is placed from the opening with its text unreadable; each interactive object exposes a hit mesh.
    - Expected result: all Hero_Objects present at the §2.2 positions.
    - Acceptance: no identifier text drawn before the Desk_Server returns it.
    - Tests: `node bhoottrace/browser_check/check_scene_3d.mjs`
    - Completion checkpoint: visible in the browser after 8.7.
    - _Requirements: 4.3, 28.2, 28.9, 33.2, 54.2, 60.1, 60.5, 60.7_

  - [x] 8.5 Create the renderer `renderer3d.js`
    - Priority: P0 · Depends on: 8.3, 8.4 · Effort: M (~10 min owner)
    - Do: `createRenderer(canvas, preset)` → `{ setLightingState, play, interactiveObjects, sceneReport, dispose }`; WebGLRenderer with device-pixel-ratio cap 1 / 1.5 / 2; sRGB output and ACES filmic tone mapping; Lighting_States A, B and C as data, blended over 1–4 s; the lamp casts shadows at BALANCED (plus the window at HIGH) and contact shadows show at every preset; render loop; raycast picking with hit regions of at least 44 × 44 CSS px; interactive highlights visible in every Lighting_State.
    - Expected result: a live, lit room rendered in real time.
    - Acceptance: no pre-rendered video or flat illustration on the 3D path.
    - Tests: `node bhoottrace/browser_check/check_scene_3d.mjs`
    - Completion checkpoint: visible in the browser after 8.7.
    - _Requirements: 25.2, 25.3, 28.1, 28.6, 28.8, 28.9, 28.10, 29.1, 29.2, 29.3, 29.4, 38.4_

  - [x] 8.6 Create the camera director `camera-director.js`
    - Priority: P0 · Depends on: 8.3 · Effort: S (~5 min owner)
    - Do: the 11 anchors of design §3.1; ease-in-out cubic moves of 0.4–1.2 s; under Reduced_Motion a cut or a fade of at most 0.3 s with no shake or bob; positions and sampled path points clamped inside the room and outside furniture boxes; `skip()` jumps without touching requests or Story_Events; `report()` returns anchors and the last transition for checks.
    - Expected result: the camera can frame every Story_State.
    - Acceptance: transitions run independently of backend requests.
    - Tests: `node bhoottrace/browser_check/check_scene_3d.mjs`
    - Completion checkpoint: the opening dolly is visible after 8.7.
    - _Requirements: 31.1, 31.2, 31.3, 31.4, 31.5, 40.6_

  - [x] 8.7 Create the first version of `bootstrap.js`
    - Priority: P0 · Depends on: 7.4, 8.1, 8.5, 8.6 · Effort: M (~10 min owner)
    - Do: the module `index.html` loads: start `connection.js` first; detect WebGL (no context → Fallback_Scene placeholder with its label); build the room; on the first frame fade the Identity_Frame backdrop to the live room in at most 1 s while T-01–T-03 stay visible; slow OPENING dolly; after 20 s without a rendered room offer LOW, the Fallback_Scene and a retry; enable T-04; keep the registration slip disabled until `connection.isReady()`.
    - Expected result: the owner sees the live room behind the titles and the Connection_Status while the server is down.
    - Acceptance: the Health_Check request leaves before any 3D asset request.
    - Tests: `node bhoottrace/browser_check/check_scene_3d.mjs` and `node --test 'bhoottrace/tests_js/*.test.mjs'`
    - Completion checkpoint: with `.venv/bin/python bhoottrace/server.py` running, Chrome at http://127.0.0.1:8000/ shows the titles at once, then the room with the empty key hook, clock and lantern.
    - _Requirements: 11.1, 38.6, 38.7, 38.9, 41.1, 62.4, 62.8_

- [x] 9. M1 · Accessible_Layer, Guide, dialogue and Fallback_Scene
  - Priority: P0 (9.5 optional) · Depends on: 7.5, 8.1 · Section effort: ~35 min owner (P0)

  - [x] 9.1 Create the Accessible_Layer `accessible-layer.js`
    - Priority: P0 · Depends on: 7.5 · Effort: M (~10 min owner)
    - Do: render one HTML button per interaction available in the current state, named by its action; move focus to the first enabled control on each state change; announce outcomes in the live region; show Subtitles and Captions (telephone ring, Bell_Line failing, silent bell, Muffled_Bell, footsteps, Held_Bell, Clear_Bell); mirror each Written_Line; ERROR_RECOVERY shows what failed, that it is a real error and not the story, and exactly one recovery action ("Start a new night" after `unknown-scenario`); every important outcome stated in text as well as light or sound.
    - Expected result: the whole story is operable by keyboard and screen reader.
    - Acceptance: textContent only.
    - Tests: `node bhoottrace/browser_check/check_scene_3d.mjs`
    - Completion checkpoint: Tab reaches the current action after 10.7.
    - _Requirements: 25.2, 40.1, 40.2, 40.3, 40.5, 43.3, 44.1, 61.1, 63.6_

  - [x] 9.2 Create the Guide `guide.js`
    - Priority: P0 · Depends on: 5.1, 7.5 · Effort: S (~5 min owner)
    - Do: show the state's Objective in the same transition and only while its interaction is enabled; highlight the target after at most 10 s of inactivity and show an Investigator Hint after at most 20 s; one Objective and one Hint at a time; clear the Hint on state change; show the Connection_Status text in place of O-02 until the first successful Health_Check.
    - Expected result: the player always sees one current goal.
    - Acceptance: Objective text from `story-data.js` only.
    - Tests: `node --test 'bhoottrace/tests_js/*.test.mjs'`
    - Completion checkpoint: the hook stays green.
    - _Requirements: 12.4, 24.1, 24.2, 24.3, 24.4, 24.5, 62.13_

  - [x] 9.3 Create dialogue delivery `dialogue.js`
    - Priority: P0 · Depends on: 5.1, 7.5 · Effort: M (~10 min owner)
    - Do: Spoken_Lines request their audio cue and show the Subtitle; Written_Lines request their in-world text on the Table 5 medium plus the Subtitle, Accessible_Layer entry and live-region announcement; hold each line for its Speech_Estimate or Reading_Estimate; a skip control (including the recording skip of Requirement 12.3); states that need the next line wait for the current line or a skip; Subtitles always shown while muted; a missing recording falls back to the Subtitle for its Speech_Estimate; lines never mention the player's name, Slip_Id, Receipt or choices; D-04 only on branch 4B.
    - Expected result: every Investigator line delivered whole through its medium.
    - Acceptance: mandatory spoken dialogue is only the six Spoken_Lines (24.4 s).
    - Tests: `node --test 'bhoottrace/tests_js/*.test.mjs'`
    - Completion checkpoint: the hook stays green.
    - _Requirements: 12.2, 12.3, 22.2, 22.4, 36.15, 40.4, 54.1, 54.3, 54.7, 57.2, 57.3, 57.4, 61.1, 61.2, 61.3, 61.5_

  - [x] 9.4 Create the Fallback_Scene `fallback-scene.js`
    - Priority: P0 · Depends on: 8.1, 9.1 · Effort: M (~10 min owner)
    - Do: mount `<template id="fallback-desk">` with `scene.css`; show the label "WebGL is unavailable — this is a 2D fallback, not real-time 3D"; bind the same director `dispatch`; show Bhoot_Vision evidence as annotated text with the T-14 sequence; same Script_Lines, requests and verifier.
    - Expected result: the whole story completes without WebGL.
    - Acceptance: 2D illustrations appear only in this labelled view.
    - Tests: `node bhoottrace/browser_check/check_scene_3d.mjs`
    - Completion checkpoint: checked end to end in 18.5.
    - _Requirements: 2.5, 28.11, 41.1, 41.2, 41.3, 42.5_

  - [ ]* 9.5 Write unit tests for the Guide and dialogue timing
    - Priority: P1 · Depends on: 5.3, 9.2, 9.3 · Effort: S (~5 min owner)
    - Do: `bhoottrace/tests_js/guide-dialogue.test.mjs` with the fake clock: 10 s highlight, 20 s Hint, one at a time; Written_Line hold equals its Reading_Estimate; the next state waits for the current line or a skip.
    - Expected result / Acceptance: all cases pass.
    - Tests: `node --test 'bhoottrace/tests_js/*.test.mjs'`
    - Completion checkpoint: the hook shows `# fail 0`.
    - _Requirements: 24.3, 24.4, 57.3, 61.5_

- [ ] 10. M1 · Effects, audio, wiring and the end-of-M1 browser check
  - Priority: P0 · Depends on: 8, 9 · Section effort: ~1.8 h owner

  - [x] 10.1 Implement the incident and duplicate effects in `effects.js`
    - Priority: P0 · Depends on: 8.4, 8.5 · Effort: L (~20 min owner)
    - Do: `bhoottrace/static/effects.js` reacts only to Story_States and Story_Events, never to raw responses: WARNING telephone ring and shake, T-05 note legible; CHECK_IN_READY framing with slip highlight and desk card T-06; CHECK_IN_REQUESTED slip slide, pen writing, name in ink; in-world waiting cue after 1 s pending; ACKNOWLEDGEMENT_LOST pen stops, bell still, Bell_Line visibly fails in the storm, lamp dims; no Apparition or second signature before DUPLICATE_RECORD_CONFIRMED; UNSAFE_RETRY_REQUESTED first slip aside, fresh slip, second signing, Slip_Id drawn only once returned; DUPLICATE_RECORD_CONFIRMED short damped Muffled_Bell strike, Missing_Key drops as the Room_Token showing the returned Receipt, both signatures with Slip_Id and Receipt, D-03 written beside the second, Lighting_State B; APPARITION_MANIFESTED camera to MIRROR, faceless low-poly translucent figure as a billboard in the mirror frame fading in over at least 1 s, linked to the second Entry; CARBON_EVIDENCE_REVEALED carbon lifts and shows the returned Slip_Id, Receipt and Saved_Time with D-04; a reconstruction label on guestbook evidence and the Apparition in branch 4B. Each effect is logged as `{ effect, state, event }` for the QA log.
    - Expected result: Signature_Moments SM-1 to SM-3 at P0 fidelity.
    - Acceptance: every displayed value comes from a Desk_Server reply or read of the same page.
    - Tests: `node bhoottrace/browser_check/check_scene_3d.mjs`
    - Completion checkpoint: verified in the browser after 10.7.
    - _Requirements: 4.1, 4.3, 10.1, 12.2, 12.4, 13.1, 13.4, 13.5, 14.1, 14.4, 15.2, 15.3, 15.4, 15.6, 16.2, 16.6, 17.1, 33.1, 33.2, 33.3, 33.4, 55.1, 55.5, 55.6, 55.9_

  - [x] 10.2 Implement simplified Bhoot_Vision in `bhoot-vision.js`
    - Priority: P0 · Depends on: 5.2, 8.5 · Effort: M (~10 min owner)
    - Do: a DOM circular overlay that follows the lens's projected screen position; inside it the listed Hero_Objects swap to spectral or wireframe override materials while the room stays normal outside; automatic reveal in the order first slip, guestbook, bell, second slip, Apparition, each with physical name, technical equivalent and actual value (Table 4) as short labels; event-path lines in Event_Id order; T-14 labels from `t14Labels` only, a missing source shown as missing; the Bell_Line breaking for the `reply-withheld` attempt and arriving at the Muffled_Bell for the `reply-sent` attempt, with the Missing_Key tagged as the second Receipt; the storm-cut-the-line statement and the Requirement 26.2 mappings; LOW uses the material change plus text annotations with the same objects, order, labels and values; raw JSON kept for the extended view.
    - Expected result: SM-4 at P0 fidelity from real trace and carbon reads.
    - Acceptance: no render targets or custom post pipeline.
    - Tests: `node bhoottrace/browser_check/check_scene_3d.mjs`
    - Completion checkpoint: verified in the browser after 10.7.
    - _Requirements: 18.2, 18.3, 18.4, 18.7, 18.8, 18.9, 18.10, 18.11, 26.1, 26.2, 33.5, 33.6, 55.2_

  - [x] 10.3 Implement the repair and ending effects in `effects.js`
    - Priority: P0 · Depends on: 10.1 · Effort: M (~10 min owner)
    - Do: REPAIR_DECISION shows the Annotated_Slip between the two choice slips (T-15, T-16) with D-08 legible and identified as the investigator's own second slip; T-15 visual warning with D-09; T-16 reveals D-10 and T-17. SAFE_REPLAY rewinds the desk, opens a fresh guestbook page labelled as the repaired replay with the earlier duplicates shown as still stored, fails the storm and Bell_Line again, and keeps the Apparition and Lighting_State B. IDEMPOTENT_RETRY_CONFIRMED places one Room_Token with the Original_Receipt and raises the Held_Bell. REPAIR_VERIFICATION_FAILED lets the Held_Bell settle without ringing. EXORCISM (entered only from REPAIR_VERIFIED): dissolution by opacity plus instanced points drifting to the original slip or lens over 2–6 s, Clear_Bell full strike, clock past 12:00, Lighting_State C, storm fades, the empty hook stays empty. CASE_COMPLETE settles on the original slip with a soft bell and T-01, T-19, T-20. No text, Caption or effect says anything was deleted, removed or undone.
    - Expected result: SM-5 and SM-6 at P0 fidelity.
    - Acceptance: Clear_Bell and success cues only in EXORCISM and CASE_COMPLETE.
    - Tests: `node bhoottrace/browser_check/check_scene_3d.mjs`
    - Completion checkpoint: verified in the browser after 10.7.
    - _Requirements: 19.1, 19.2, 19.3, 19.5, 19.7, 19.9, 20.2, 20.5, 20.6, 20.11, 21.1, 33.7, 33.8, 54.5, 55.3, 55.4, 55.7, 55.10_

  - [x] 10.4 Implement the core Audio_Director in `audio-director.js`
    - Priority: P0 · Depends on: 5.1 · Effort: M (~10 min owner)
    - Do: extend `sound.js` keeping gesture gating (context created or resumed only on T-04 or the Sound control; the Sound setting is on by default). Buses dialogue, sfx, ambience and tension into a master gain with a limiter and analyser; rain bed on T-04; telephone ring in WARNING; slip, pen, carbon and choice sounds within 100 ms of their animation; Intentional_Silence lowers ambience by at least 12 dB within 0.5 s, holds it at least 1.5 s before T-08 and plays one wood creak, with no bell or buzzer in ACKNOWLEDGEMENT_LOST or RETRY_DECISION; Muffled_Bell (damped, detuned) and Clear_Bell (bright, sustained, only EXORCISM and CASE_COMPLETE); 2–3 footsteps through panners at two or more points behind the camera, at least 1.5 m apart, after the Muffled_Bell; lens activation sound and motif; morning ambience with a rain fade of at least 2 s; a Connection_Status hum unlike the silence; no success cue before REPAIR_VERIFICATION_PASSED; silent no-op without Web Audio. Log every cue with id, trigger, bus and gain.
    - Expected result: P0 audio for all six Signature_Moments.
    - Acceptance: procedural sound only; no paid runtime service.
    - Tests: `node --test 'bhoottrace/tests_js/*.test.mjs'` and `node bhoottrace/browser_check/check_scene_3d.mjs`
    - Completion checkpoint: the owner hears rain, ring, silence and both bells after 10.7.
    - _Requirements: 2.1, 11.3, 20.3, 20.4, 36.1, 36.2, 36.3, 36.5, 36.6, 36.7, 36.8, 36.9, 36.10, 36.11, 36.12, 36.13, 36.14, 55.5, 55.6, 62.10_

  - [x] 10.5 Silent-investigation audio: disable the voice path (re-scoped 30 Nov 2026, owner decision: no spoken dialogue)
    - Priority: P0 · Depends on: 9.3, 10.4 · Effort: S
    - Do: in `audio-director.js`, `speak()` is a logged no-op (`audible: false, reason: 'voice-disabled'`) behind `VOICE_ENABLED = false`; no recording or Placeholder_Bed plays and no voice asset is fetched. D-01, D-02, D-06, D-07, D-11, D-12 are read like Written_Lines (`story-data.js` DELIVERY: words / 4 + 1 s, floor 2.5 s; `MANDATORY_SPOKEN_SECONDS` = 0): the telephone note (T-05 area), lens engravings, and the final handwritten message revealed with the Clear_Bell. `dialogue.js` never calls audio. The ring (S-RING, `RING_MS` 2750) stays on ARRIVAL with its Caption; WARNING only adds the receiver-lift click.
    - Expected result: no gameplay wait depends on voice; muted or missing audio cannot block.
    - Acceptance: `node --test 'bhoottrace/tests_js/*.test.mjs'` and `node bhoottrace/browser_check/check_scene_3d.mjs` pass.
    - Tests: `node bhoottrace/browser_check/check_scene_3d.mjs`
    - Completion checkpoint: the owner plays the investigation silently, reading every line.
    - _Requirements: 36.4, 36.15, 54.4, 57.4_

  - [x] 10.6 Create the Case_Report `case-report.js`
    - Priority: P0 · Depends on: 5.6, 7.5 · Effort: M (~10 min owner)
    - Do: Original incident (the duplicate page's two Slip_Ids, two Receipts and Entry count from its carbon read), Root cause, Repair, Verification (attempts, distinct Slip_Ids and Entries from the Verification_Result), Concept learned (idempotency); the Requirement 21.6 history statement and the Requirement 21.7 statement in at most two sentences; the Requirement 26.2–26.5 statements; a "Replay the investigation" action; a credits view built from `assets.json`.
    - Expected result: a report built only from server values of this playthrough.
    - Acceptance: textContent only; no client-side counters.
    - Tests: `node bhoottrace/browser_check/check_scene_3d.mjs`
    - Completion checkpoint: the report shows after CASE SOLVED in 10.7.
    - _Requirements: 3.5, 8.7, 19.8, 21.3, 21.4, 21.5, 21.6, 21.7, 26.2, 26.3, 26.4, 26.5, 44.1, 45.4_

  - [x] 10.7 Wire everything in `bootstrap.js` so the whole story plays
    - Priority: P0 · Depends on: 8.7, 9.1, 9.2, 9.3, 9.4, 10.1, 10.2, 10.3, 10.5, 10.6 · Effort: L (~25 min owner)
    - Do: subscribe the renderer, camera, effects, Bhoot_Vision, audio, dialogue, Guide, Accessible_Layer, Case_Report and Fallback_Scene to the director; canvas raycasts and Accessible_Layer buttons dispatch the same events; animation/evidence handshake with a waiting presentation; Sound, Subtitles, Reduced_Motion, Reduced_Effects and preset applied live without restarting the director; ERROR_RECOVERY holds lights and the Apparition and blocks Table 3 effects, Signature_Moments and bells; evidence shown only after its Story_Event; no countdown anywhere; with `?qa=1`, expose `window.__bhoot` (state, Tension_Level, an ordered log of states, Story_Events, effects, cues, lines and requests, and `sceneReport()`).
    - Expected result: the whole story is playable from the title to CASE SOLVED on branch 4A and branch 4B.
    - Acceptance: works without pointer lock or keyboard movement; all essential actions available as buttons.
    - Tests: `node --test 'bhoottrace/tests_js/*.test.mjs'` and `node bhoottrace/browser_check/check_scene_3d.mjs`
    - Completion checkpoint: the owner plays 4A and 4B in Chrome at http://127.0.0.1:8000/ and reaches CASE SOLVED on both.
    - _Requirements: 9.6, 9.7, 22.1, 22.7, 25.1, 25.2, 25.4, 25.5, 40.4, 40.8, 43.5, 43.8, 56.1, 56.2, 56.3, 56.4, 57.5, 61.9_

  - [ ] 10.8 Extend the browser check with the story-path scenarios
    - Priority: P0 · Depends on: 10.7 · Effort: M (~10 min owner)
    - Do: in `check_scene_3d.mjs` (page opened with `?qa=1`): branch 4A and 4B end to end, the wrong-repair path and the verified Safe_Retry. Assert from the QA log and real temporary-database reads: each Signature_Moment's visual, audio, narrative and technical trigger fired in its Table 6 state on both branches; no mapped effect before its Story_Event; the silent bell, Apparition, Bhoot_Vision and exorcism each gate progress; exactly one enabled Objective in every waiting state; displayed Slip_Ids and Receipts equal the database rows; a double click while pending sends one request; hit regions at least 44 × 44; a typed name `<img src=x onerror=alert(1)>` renders as text; no third-party requests. Print whether WebGL or the Fallback_Scene ran.
    - Expected result: an automated proof that the M1 story works on real backend evidence.
    - Acceptance: each check prints its requirement IDs.
    - Tests: `node bhoottrace/browser_check/check_scene_3d.mjs`
    - Completion checkpoint: the run prints zero failures and the mode used.
    - _Requirements: 4.1, 25.3, 25.4, 44.1, 44.4, 47.3, 47.4, 56.5, 58.4, 58.7, 58.10, 58.13_

  - [ ] 10.9 Extend the browser check with failure, readiness and restart scenarios
    - Priority: P0 · Depends on: 10.8 · Effort: M (~10 min owner)
    - Do: injected failures through the CDP Fetch domain (verify 500, trace failure, a 21 s stall) end in ERROR_RECOVERY with no success effect and no Clear_Bell. Backend-asleep run: serve a copy of `static/` from a second throwaway static server whose `config.js` points at a port with no Desk_Server; assert the Identity_Frame and Connection_Status appear, no Scenario_Issuer, Slip_Issuer or Check_In request is sent and the slip stays disabled; then start the Desk_Server on that port with `ALLOWED_ORIGIN` set to the static origin and assert the slip enables (this also tests the split-origin CORS path). Restart run: mid-playthrough, restart the Desk_Server on the same port with a fresh temporary database and assert "Start a new night" with no Table 3 effect, Signature_Moment or Verified_Ending. Three consecutive playthroughs complete. Add `--port` and `--db` options to `serve_temp.py` if needed.
    - Expected result: honest failure handling proved in the browser.
    - Acceptance: every failure run ends in plain-language recovery, never in a story effect.
    - Tests: `node bhoottrace/browser_check/check_scene_3d.mjs`
    - Completion checkpoint: the run prints zero failures.
    - _Requirements: 10.2, 43.8, 47.3, 62.15, 62.19, 63.11_

- [ ] 11. Checkpoint M1 — playable vertical slice and quality gate
  - Priority: P0 · Depends on: 10.9 · Effort: L (~30 min owner)
  - Run: `cd bhoottrace && ../.venv/bin/python -m unittest discover -s tests`, `node --test 'bhoottrace/tests_js/*.test.mjs'`, `node bhoottrace/browser_check/check_scene_3d.mjs`, `.venv/bin/python guestbook.py --verify --rounds 5`.
  - Owner: play branch 4A and branch 4B in Chrome from the title to CASE SOLVED.
  - Quality gate: in `docs/QA_REPORT.md` under "M1 gate — <date>", fill one row per dimension (curiosity, suspense, Halloween atmosphere, 3D realism, visual effects, sound immersion, story continuity, meaningful interaction, user guidance, educational clarity, emotional satisfaction, memorability, technical correctness, performance, reliability) with the design §15.4 evidence that exists now (command, date, result). 10/10 is the standard aimed for; score a dimension only from evidence that ran, otherwise write "not evaluated". Owner observations are notes, not scores.
  - Record the cut-line decision (on time or not) and any defect caught by a hook or property test in `docs/KIRO_LOG.md`.
  - Ensure all tests pass, ask the user if questions arise.
  - Completion checkpoint: four suites green, both branches reach CASE SOLVED, QA note written.
  - _Requirements: 23.4, 47.3, 47.5, 48.4, 50.9, 50.10_

---

> **DEC 2 CUT LINE (end of Wed 2 Dec 2026).** If task 11 does not show both branches playable from the title to CASE SOLVED by then, skip every `*` task in sections 12–19, go to section 17 (deployment) next, then 19.1–19.4, then the P0 tasks of section 18, then 20 and 21. Run the remaining M2 P0 tasks (12.1, 12.2, 12.4, 14.4, 15.1, 15.2, 15.4) only in the time left after that, and record any that did not run as "not evaluated" in the QA note. If task 11 passes on time, continue in order.

---

### M2 · Experience elevation

- [ ] 12. M2 · Realism floor (Requirement 60)
  - Priority: P0 (12.3 optional) · Depends on: 11 · Section effort: ~30 min owner (P0)

  - [ ] 12.1 Add material detail to the procedural textures
    - Priority: P0 · Depends on: 11 · Effort: M (~10 min owner)
    - Do: in `geometry/textures.js` and `geometry/materials.js`: wood grain along the board direction with lighter wear on edges and the desk's writing area; brass tarnish varying in colour and roughness with darker recesses; paper fibre and slight colour variation with visible edge thickness; leather grain with scuffed corners on the guestbook; LOW keeps maps of at least 256².
    - Expected result: objects read as used, real materials at every preset.
    - Acceptance: every Hero_Object and room surface has a colour map plus a roughness or normal map.
    - Tests: `node bhoottrace/browser_check/check_scene_3d.mjs`
    - Completion checkpoint: the owner compares the opening view before and after in Chrome.
    - _Requirements: 60.2, 60.3, 60.4, 60.5, 60.6, 60.11_

  - [ ] 12.2 Tune motivated lighting, tone mapping and the opening depth layers
    - Priority: P0 · Depends on: 11 · Effort: M (~10 min owner)
    - Do: in `renderer3d.js` and `camera-director.js`: per-Lighting_State tone-mapping exposure (A and B deep but readable, C dawn); a warm oil-lamp key and a cool window fill in A and B; the lantern's restrained glow; every light has a visible source or a named supernatural cause; the OPENING anchor shows foreground (desk), middle ground (chair, lamp) and background (north wall with window, key rack, clock), each layer's nearest point at least 1 m farther than the layer before; the lamp is the shadow-casting key at BALANCED and HIGH.
    - Expected result: the opening frame reads as a deep, lit room.
    - Acceptance: interactive highlights stay visible in all three Lighting_States.
    - Tests: `node bhoottrace/browser_check/check_scene_3d.mjs`
    - Completion checkpoint: the owner views the OPENING anchor in Chrome.
    - _Requirements: 28.8, 29.1, 60.8, 60.9, 60.10_

  - [ ]* 12.3 Add owner-approved CC0 External_Assets within the 8 MB budget
    - Priority: P1 · Depends on: 12.1 · Effort: L (~30 min owner: choose sets, review the look)
    - Do: the owner picks which design §10.1 sets look more real than their procedural version (at most 6). Kiro downloads the 1K maps from Poly Haven or ambientCG, converts them to `.webp` with `cwebp` (Homebrew `webp`) or, if that is unavailable, keeps `.jpg`, adds `.jpg` to the server's allow-list with the reason recorded, and drops sets (paper first) until the served total is at most 8 MB. New `geometry/external-assets.js` loads them after the first frame; objects keep the procedural material until the asset loads and if it fails. Manifest rows give source URL, author, licence, local path, served size and optimisation notes.
    - Expected result: photo-based maps on the chosen surfaces without slowing first paint.
    - Acceptance: only CC0 assets actually present are listed; total ≤ 8 MB.
    - Tests: `du -ch bhoottrace/static/assets/tex | tail -1` and `node bhoottrace/browser_check/check_scene_3d.mjs`
    - Completion checkpoint: the owner approves the look in Chrome.
    - _Requirements: 43.5, 45.1, 45.3, 45.5, 60.12, 60.13, 60.14_

  - [ ] 12.4 Add the Realism_Floor Build_Check and capture still frames
    - Priority: P0 · Depends on: 12.1, 12.2 · Effort: M (~10 min owner)
    - Do: `bhoottrace/static/debug-report.js` (loaded only with `?qa=1`) reports each object's bounding box, material maps, contact shadow, shadow-casting lights and the OPENING layer distances. `check_scene_3d.mjs` asserts at BALANCED and at LOW: Table 10 tolerances; colour plus roughness or normal maps on every Hero_Object and room surface; no flat-colour Hero_Object material; a contact shadow or AO term under each Hero_Object; Hero_Objects within 1 cm of their support; every surface uses a PBR material; the three depth layers; the lamp casts shadows at BALANCED. It saves dated PNG frames at the OPENING, GUESTBOOK and MIRROR anchors to `docs/qa/frames/`. Without headless WebGL, record "not evaluated (no WebGL)".
    - Expected result: a measured realism floor and frames for the owner and the Submission.
    - Acceptance: no frame or result recorded unless the run produced it.
    - Tests: `node bhoottrace/browser_check/check_scene_3d.mjs`
    - Completion checkpoint: frames exist in `docs/qa/frames/` and the checks pass.
    - _Requirements: 58.5, 60.15, 60.16_

- [ ] 13. M2 · Camera, atmosphere and effect elevation
  - Priority: P1 (13.6 is P2); every sub-task is optional · Depends on: 11 · Section effort: ~1 h owner if all run

  - [ ]* 13.1 Add constrained look-around and a skip-transition control
    - Priority: P1 · Depends on: 11 · Effort: M (~10 min owner)
    - Do: while the director waits for a choice, drag or arrow keys rotate yaw ±12° and pitch ±8° around the anchor's target and return on release, disabled during transitions and pending requests; a skip control in the Accessible_Layer jumps the camera without changing requests or Story_Events.
    - Expected result / Acceptance: the room feels present; skipping changes no state.
    - Tests: `node bhoottrace/browser_check/check_scene_3d.mjs`
    - Completion checkpoint: the owner drags the view at CHECK_IN_READY.
    - _Requirements: 31.5, 32.1, 32.2_

  - [ ]* 13.2 Add rain, haze, lamp flame, thunder and selective bloom
    - Priority: P1 · Depends on: 11 · Effort: M (~10 min owner)
    - Do: new `static/atmosphere.js` registered in `renderer3d.js`: instanced rain and glass streaks in one wind direction, less in Lighting_State C; fog plus a dust sprite or motes near lights; a flame billboard whose flicker grows only during supernatural Story_Events and stays steady after REPAIR_VERIFIED; thunder flashes at most three per second, off under Reduced_Effects; bloom only on selected emissive objects.
    - Expected result / Acceptance: a living storm that never hides objects or changes the story.
    - Tests: `node bhoottrace/browser_check/check_scene_3d.mjs`
    - Completion checkpoint: the owner watches the opening with Reduced_Effects on and off.
    - _Requirements: 30.4, 34.1, 34.2, 34.3, 34.4, 40.7, 40.8_

  - [ ]* 13.3 Upgrade the Apparition, mirror staging and dissolve
    - Priority: P1 · Depends on: 11 · Effort: M (~10 min owner)
    - Do: new `static/apparition.js` used by `effects.js`: Fresnel rim light, animated noise opacity and particle wisps; a subtle reaction when the player examines the second Entry; a noise-dissolve shader with the P0 opacity-and-particles dissolve as fallback; mirror reveal consistent with the room layout.
    - Expected result / Acceptance: a more unsettling ghost with the same Story_Events.
    - Tests: `node bhoottrace/browser_check/check_scene_3d.mjs`
    - Completion checkpoint: the owner views SM-3 and SM-5 in Chrome.
    - _Requirements: 33.4, 34.5, 34.6_

  - [ ]* 13.4 Upgrade Bhoot_Vision presentation
    - Priority: P1 · Depends on: 11 · Effort: M (~10 min owner)
    - Do: in `bhoot-vision.js`: the lens rises and its inner ring rotates on activation; inspect-to-expand details per revealed object; animated dash flow along event paths.
    - Expected result / Acceptance: same objects, order, labels and values as P0.
    - Tests: `node bhoottrace/browser_check/check_scene_3d.mjs`
    - Completion checkpoint: the owner views SM-4 in Chrome.
    - _Requirements: 34.7_

  - [ ]* 13.5 Add storytelling details and Halloween atmosphere
    - Priority: P1 · Depends on: 11 · Effort: M (~10 min owner)
    - Do: in `geometry/room.js`: worn desk areas, uneven panels, dust on unused surfaces, a damaged mirror frame, signs of recent disturbance, Kerala heritage styling and a restrained carved lantern near the window; in `case-report.js` credits, one line stating the guesthouse lore is original fiction.
    - Expected result / Acceptance: the room looks lived in before the player arrives.
    - Tests: `node bhoottrace/browser_check/check_scene_3d.mjs`
    - Completion checkpoint: the owner views the opening in Chrome.
    - _Requirements: 30.1, 30.2, 30.3, 30.5_

  - [ ]* 13.6 Add HIGH-preset advanced effects
    - Priority: P2 · Depends on: 13.2, 13.3, 13.4 · Effort: M (~10 min owner)
    - Do: at HIGH only: a render-target mirror reflection, volumetric light shafts and edge-detect or lens-distortion Bhoot_Vision; each switchable off with identical states and evidence.
    - Expected result / Acceptance: on/off runs give the same state sequence.
    - Tests: `node bhoottrace/browser_check/check_scene_3d.mjs`
    - Completion checkpoint: the owner toggles HIGH in settings.
    - _Requirements: 35.1, 35.2, 35.3_

- [ ] 14. M2 · Audio and voice
  - Priority: P0 for 14.4; 14.1–14.3 optional · Depends on: 11 · Section effort: ~5 min owner (P0), ~1 h with recordings

  - [ ]* 14.1 **Owner task:** record the six Spoken_Lines with the Recording_Guide
    - Priority: P1 · Depends on: 11 · Effort: L (~45 min owner)
    - Do: follow design §7.2 for D-01, D-02, D-06, D-07, D-11 and D-12: low, tired, restrained voice; about 2.5 words per second; 0.4 s pauses at sentence breaks; 15–25 cm from the microphone in a quiet soft room; 48 kHz mono WAV master; deliver `.mp3` (or `.m4a`, never Ogg) at about −18 LUFS with true peak ≤ −1 dBTP; no filter, reverb or music; save as `bhoottrace/static/assets/voice/D-01.mp3` and so on.
    - Expected result: six delivery files and six WAV masters kept outside `static/`.
    - Acceptance: each take trimmed of leading and trailing silence.
    - Tests: `afinfo bhoottrace/static/assets/voice/D-01.mp3 | grep duration`
    - Completion checkpoint: the owner hears each file play in Chrome after 14.2.
    - _Requirements: 36.4, 36.8, 36.17_

  - [ ]* 14.2 List the recordings and check their durations
    - Priority: P1 · Depends on: 14.1 · Effort: S (~5 min owner)
    - Do: add the six files to `ASSET_MANIFEST.md` and `assets.json` as owner recordings; read each duration with `afinfo` and report any outside ±15 % of its Speech_Estimate for the owner to retake.
    - Expected result / Acceptance: the Audio_Director plays recordings instead of Placeholder_Beds.
    - Tests: `node bhoottrace/browser_check/check_scene_3d.mjs`
    - Completion checkpoint: the owner hears D-01 through the telephone treatment.
    - _Requirements: 36.4, 36.21, 45.1, 45.2_

  - [ ]* 14.3 Complete the spatial mix
    - Priority: P1 · Depends on: 11 · Effort: M (~10 min owner)
    - Do: in `audio-director.js`: telephone and bell panned at their object positions; distant wind, occasional creaks, cloth or leather movement; a soft tone per Bhoot_Vision path; a low tension layer following Tension_Level; morning birds in Lighting_State C; ambience and effects ducked at least 6 dB under dialogue; ambience crossfades of at least 0.5 s; master peak below 0 dBFS on the analyser; separate ambience and dialogue volumes and a reduced-intensity setting.
    - Expected result / Acceptance: no clipping; dialogue always audible.
    - Tests: `node bhoottrace/browser_check/check_scene_3d.mjs`
    - Completion checkpoint: the owner listens on headphones.
    - _Requirements: 37.1, 37.2, 37.3, 37.4, 37.5, 37.6_

  - [ ] 14.4 Add the Cue_Sheet and spatial-audio Build_Checks
    - Priority: P0 · Depends on: 11 · Effort: S (~5 min owner)
    - Do: in `check_scene_3d.mjs`, on 4A and 4B: every cue the Audio_Director logged appears in the Cue_Sheet data with the same trigger and bus; each Spoken_Line's recording or Placeholder_Bed lasts its Speech_Estimate within ±15 %; footstep sources sit at two or more positions behind the camera at least 1.5 m apart; ambience gain drops at least 12 dB for at least 1.5 s during the Intentional_Silence.
    - Expected result: measured audio rules.
    - Acceptance: values read from the audio log and analyser, not assumed.
    - Tests: `node bhoottrace/browser_check/check_scene_3d.mjs`
    - Completion checkpoint: the run prints zero failures.
    - _Requirements: 36.21, 58.8_

- [ ] 15. M2 · Environmental storytelling, pacing and experience Build_Checks
  - Priority: P0 (15.3, 15.5, 15.6 optional) · Depends on: 11 · Section effort: ~30 min owner (P0)

  - [ ] 15.1 Enforce the Table 9 discovery chain and Written_Line legibility
    - Priority: P0 · Depends on: 11 · Effort: M (~10 min owner)
    - Do: in `dialogue.js` and `effects.js`: start each Table 9 non-verbal carrier no later than its text support and before its motivated interaction is enabled, logging a `discovery` entry for each; render each Written_Line on its object at the framing anchor with a capital-letter height of at least 12 CSS px in a 1280 × 720 viewport and leave it there; hold the framing anchor and any state change that needs the next line for the Reading_Estimate unless skipped; when muted, show every sound carrier as a Caption.
    - Expected result: objects carry each discovery before text supports it.
    - Acceptance: mandatory spoken dialogue unchanged at 24.4 s.
    - Tests: `node --test 'bhoottrace/tests_js/*.test.mjs'` and `node bhoottrace/browser_check/check_scene_3d.mjs`
    - Completion checkpoint: the owner plays 4A muted and follows the story from objects and Captions.
    - _Requirements: 22.1, 54.1, 61.4, 61.5, 61.8, 61.9, 61.10_

  - [ ] 15.2 Create the Timing_Run
    - Priority: P0 · Depends on: 15.1 · Effort: M (~10 min owner)
    - Do: `bhoottrace/browser_check/timing_run.mjs` reusing `cdp_harness.mjs`: branches 4A and 4B against a local Desk_Server, no skips, each choice 1.5 s after it becomes available; record every Story_State entry time, the T-04 → T-20 total, the difference from design §4.2/§4.3 and the Tension log; check the Identity_Frame ≤ 1 s, room cues ≤ 3 s after the first frame, ring ≤ 2 s after T-04, CHECK_IN_READY ≤ 15 s, Intentional_Silence ≤ 30 s, BHOOT_VISION_READY ≤ 60 s and no stretch over 20 s at Tension 3. Run three times per branch and write `docs/qa/timing-<date>.json` plus the medians.
    - Expected result: measured durations to compare with the 60–90 s (4A) and ≤110 s (4B) targets.
    - Acceptance: results come only from runs that executed.
    - Tests: `node bhoottrace/browser_check/timing_run.mjs`
    - Completion checkpoint: the medians appear in the output file.
    - _Requirements: 23.1, 23.2, 23.4, 57.6, 58.1, 58.3_

  - [ ]* 15.3 Adjust pacing from the Timing_Run medians
    - Priority: P1 · Depends on: 15.2 · Effort: S (~5 min owner)
    - Do: if a median exceeds 90 s on 4A or 110 s on 4B, shorten non-dialogue durations in `story-data.js`/`effects.js`; if below 60 s, lengthen the holds of Requirement 23.6; never cut a line; rerun 15.2.
    - Expected result / Acceptance: medians inside the target ranges; the QA note lists what changed.
    - Tests: `node bhoottrace/browser_check/timing_run.mjs`
    - Completion checkpoint: new medians recorded.
    - _Requirements: 23.5, 23.6_

  - [ ] 15.4 Add the remaining experience Build_Checks
    - Priority: P0 · Depends on: 15.1, 15.2 · Effort: M (~10 min owner)
    - Do: in `check_scene_3d.mjs` on both branches: every state maps to an anchor, transitions last 0.4–1.2 s (≤ 0.3 s under Reduced_Motion) and 10 sampled points per transition stay inside the room and outside furniture; each Table 7 row is raised before it is answered and nothing answers Q2–Q4 before ACKNOWLEDGEMENT_LOST; the Requirement 26.1 terms do not appear before REALITY_REVEAL; the Requirement 26.2, 21.6 and 21.7 statements appear before CASE_COMPLETE ends; mean luminance at the RESTORED anchor in Lighting_State C is at least 1.5× that in B at BALANCED (where headless WebGL exists); the Clear_Bell starts only after REPAIR_VERIFICATION_PASSED; the canvas fills the viewport and no non-exempt text block exceeds 25 words; Table 9 carriers precede text and interaction, Written_Lines are held for their Reading_Estimate, mandatory spoken dialogue totals ≤ 25 s; no countdown; at least two tension cycles on 4A.
    - Expected result: the creative qualities of Requirement 58 measured from the build.
    - Acceptance: checks that cannot run headless are reported "not evaluated".
    - Tests: `node bhoottrace/browser_check/check_scene_3d.mjs`
    - Completion checkpoint: the run prints zero failures.
    - _Requirements: 22.5, 22.6, 22.7, 26.1, 57.5, 58.2, 58.6, 58.9, 58.11, 58.12, 58.14, 61.11_

  - [ ]* 15.5 Add the Case_Report extras
    - Priority: P1 · Depends on: 11 · Effort: M (~10 min owner)
    - Do: in `case-report.js`: "Learn the real-world application" with T-21 and short explanations of client and server, request and response, persistence, failure ambiguity, retries, operation identifiers and idempotency; "Examine the complete technical evidence" listing every Entry and Event read for each session, labelled Incident, Reconstruction or Replay, with raw JSON.
    - Expected result / Acceptance: optional depth after the ending, values from reads only.
    - Tests: `node bhoottrace/browser_check/check_scene_3d.mjs`
    - Completion checkpoint: the owner opens both views from the Case_Report.
    - _Requirements: 18.7, 27.1, 27.2, 27.3_

  - [ ]* 15.6 Add the extended investigation and optional narration
    - Priority: P2 · Depends on: 15.5 · Effort: M (~10 min owner)
    - Do: an extended investigation started from the Case_Report that reuses the room, director and endpoints and lets the player inspect each Event of each session in Event_Id order (`case-report.js`, `bhoot-vision.js`); an off-by-default setting that narrates Written_Lines without changing states or holds (`dialogue.js`).
    - Expected result / Acceptance: same states and holds with narration on or off.
    - Tests: `node bhoottrace/browser_check/check_scene_3d.mjs`
    - Completion checkpoint: the owner opens the mode from the Case_Report.
    - _Requirements: 53.1, 53.2, 61.6, 61.7_

- [ ] 16. Checkpoint M2 — elevation and quality gate
  - Priority: P0 · Depends on: 12.4, 14.4, 15.4 · Effort: M (~15 min owner)
  - Run: `cd bhoottrace && ../.venv/bin/python -m unittest discover -s tests`, `node --test 'bhoottrace/tests_js/*.test.mjs'`, `node bhoottrace/browser_check/check_scene_3d.mjs`, `node bhoottrace/browser_check/timing_run.mjs`, `.venv/bin/python guestbook.py --verify --rounds 5`.
  - Quality gate: add "M2 gate — <date>" to `docs/QA_REPORT.md` with the same 15 dimensions, now citing the Realism_Floor, Cue_Sheet, Timing_Run, camera, continuity, educational, luminance and layout Build_Checks and the still frames. 10/10 is the standard aimed for; score only from evidence that ran; "not evaluated" otherwise; pilot targets stay "not evaluated" until 19.5.
  - Log real catches in `docs/KIRO_LOG.md`.
  - Ensure all tests pass, ask the user if questions arise.
  - Completion checkpoint: suites green and the M2 gate written.
  - _Requirements: 23.4, 47.5, 48.4, 50.10, 57.6_

### M3 · Reliability, optimisation, deployment, presentation

- [ ] 17. M3 · Split deployment (Render Static Site + Render Web Service)
  - Priority: P0 · Depends on: 16 (or 11 under the cut line) · Section effort: ~45 min owner

  - [ ] 17.1 Add the deployment files, licence and short deployment notes
    - Priority: P0 · Depends on: 11 (runs after 16 in the default order) · Effort: S (~5 min owner)
    - Do: `.python-version` containing `3.14`; `deploy/build_static.sh` that builds `public/` with `public/index.html` and a copy of `bhoottrace/static/` at `public/static/`, then writes `public/static/config.js` from `$BHOOTTRACE_API_BASE`, so `/static/...` URLs and the import map work the same on the Static_Host as from `server.py` (design §13.3's publish directory `bhoottrace/static` would serve files at `/scene3d.css` instead of `/static/scene3d.css`); `public/` and `__pycache__/` in `.gitignore`; a `LICENSE` with the OSI licence the owner picks (MIT suggested); a short `docs/DEPLOYMENT.md` naming the Static_Host, the primary and backup Desk_Server hosts, Python 3.14, the start command, `ALLOWED_ORIGIN`, the ephemeral SQLite file, the ~1 min cold start and what the Connection_Status shows, the restart recovery ("Start a new night"), and local setup needing only Python.
    - Expected result: a reproducible static build and a one-page deployment note.
    - Acceptance: no secrets; only `ALLOWED_ORIGIN` and `BHOOTTRACE_API_BASE` as configuration.
    - Tests: `bash deploy/build_static.sh && ls public/static/vendor/three` and `cd bhoottrace && ../.venv/bin/python -m unittest discover -s tests`
    - Completion checkpoint: `python3 -m http.server -d public 5500` plus `ALLOWED_ORIGIN=http://localhost:5500 .venv/bin/python bhoottrace/server.py`, with `BHOOTTRACE_API_BASE=http://127.0.0.1:8000` at build time, plays to CHECK_IN_READY in Chrome at http://localhost:5500/.
    - _Requirements: 44.4, 49.2, 49.4, 49.5, 52.1, 62.1, 62.16, 62.18_

  - [ ] 17.2 **Owner task:** publish the repository and create the two Render services
    - Priority: P0 · Depends on: 17.1 (and 1.4) · Effort: L (~30 min owner)
    - Do: push to a public GitHub repository; Render free Web Service: Python, start command `python bhoottrace/server.py --host 0.0.0.0 --port $PORT`, environment `ALLOWED_ORIGIN=<static site origin>`; Render free Static Site: build command `bash deploy/build_static.sh`, publish directory `public`, environment `BHOOTTRACE_API_BASE=<web service URL>`; optionally Railway Free as the backup web service. No payment, no purchased domain, and no keep-alive pinger or uptime monitor unless the owner explicitly approves it and records that in `docs/DEPLOYMENT.md`. Write both URLs into `docs/DEPLOYMENT.md`.
    - Expected result: a public Static_Host URL and a public Desk_Server URL over HTTPS.
    - Acceptance: free tiers only; the Desk_Server's own URL still serves the whole app as the backup path.
    - Tests: `curl -si https://<web-service>/api/health`
    - Completion checkpoint: the Static_Host URL shows the title frame in Chrome.
    - _Requirements: 49.1, 49.6, 62.1, 62.3, 62.15, 62.17_

  - [x] 17.3 Run the fresh-session public check, including a cold start
    - Priority: P0 · Depends on: 17.2 · Effort: M (~10 min owner)
    - Do: `bhoottrace/browser_check/check_public.mjs <static-url> <api-url>` reusing `cdp_harness.mjs`: a fresh Chrome profile plays branch 4A and the verified Safe_Retry; the Lost_Acknowledgement is confirmed through `/api/trace` (`reply-withheld`) and `/api/verify` returns passed; `curl`-style checks of `/api/health` and an OPTIONS preflight from the static origin. Cold start: after the web service has idled 15+ minutes, open the Static_Host URL and confirm the Identity_Frame and Connection_Status appear before the backend answers. Write the result to `docs/qa/public-smoke-<date>.md`.
    - Expected result: proof the public deployment works end to end and handles the sleeping backend honestly.
    - Acceptance: both the 502-on-drop and no-retry proxy behaviours are covered by the trace and verifier evidence.
    - Tests: `node bhoottrace/browser_check/check_public.mjs <static-url> <api-url>`
    - Completion checkpoint: the file records a passed run with date and URLs.
    - _Requirements: 48.3, 49.3, 62.2, 62.20_

- [ ] 18. M3 · Presets, performance and robustness
  - Priority: P0 (18.4, 18.6 optional) · Depends on: 16 · Section effort: ~30 min owner (P0)

  - [ ] 18.1 Complete the Graphics_Presets and the default rule
    - Priority: P0 · Depends on: 16 · Effort: M (~10 min owner)
    - Do: in `renderer3d.js` and `bootstrap.js`: the design §6.2 preset matrix; LOW, BALANCED and HIGH selectable on the title screen and in settings, applied live without restarting the director; default BALANCED, switching to LOW when the first two frames miss the frame-time threshold, `navigator.hardwareConcurrency` is low or the pointer is coarse; LOW keeps interaction, story, evidence values, Apparition, Bhoot_Vision meaning and verification.
    - Expected result: the experience scales down without changing the story.
    - Acceptance: device-pixel-ratio cap never above 2.
    - Tests: `node bhoottrace/browser_check/check_scene_3d.mjs`
    - Completion checkpoint: the owner switches presets mid-story and the state stays the same.
    - _Requirements: 38.1, 38.2, 38.3, 38.4_

  - [ ] 18.2 Handle WebGL context loss and hidden tabs
    - Priority: P0 · Depends on: 18.1 · Effort: S (~5 min owner)
    - Do: `webglcontextlost` (with `preventDefault`) pauses rendering and keeps the Story_State and request results; `webglcontextrestored` resumes, otherwise offer the Fallback_Scene; when the document is hidden, stop the render loop and suspend the audio context, resuming on visible.
    - Expected result: no lost progress on context loss or tab switch.
    - Acceptance: no request is resent because of either event.
    - Tests: `node bhoottrace/browser_check/check_scene_3d.mjs`
    - Completion checkpoint: the owner switches tabs mid-story and returns to the same state.
    - _Requirements: 39.4, 41.4_

  - [ ] 18.3 Instrument load times and frame rate, and record real measurements
    - Priority: P0 · Depends on: 17.2, 18.2 · Effort: M (~10 min owner)
    - Do: `bhoottrace/static/perf.js` (QA mode) marks Identity_Frame paint, first 3D frame and T-04 enabled from navigation start and samples median FPS over a guided playthrough. The owner measures on the Reference_Machine against the public Static_Host URL with a warm server and records the numbers with device, browser and date in `docs/qa/perf-<date>.md`; if no lower-performance device was tested, say so.
    - Expected result: measured values against the 1 s / 3 s / 5–10 s and 55 FPS targets.
    - Acceptance: no estimated numbers in the file.
    - Tests: open `<static-url>/?qa=1` and read `window.__bhoot.perf` in the console.
    - Completion checkpoint: the measurement file exists.
    - _Requirements: 38.5, 39.1, 39.2, 62.2_

  - [ ]* 18.4 Dispose resources on replay and check memory stability
    - Priority: P1 · Depends on: 18.2 · Effort: S (~5 min owner)
    - Do: on "Replay the investigation", dispose geometries, materials, textures and render targets, then rebuild; the browser check compares `renderer.info.memory` counts at CASE_COMPLETE across three consecutive playthroughs.
    - Expected result / Acceptance: equal counts after the first and third playthrough.
    - Tests: `node bhoottrace/browser_check/check_scene_3d.mjs`
    - Completion checkpoint: the run prints the three counts.
    - _Requirements: 39.3_

  - [ ] 18.5 Check the full path in the Fallback_Scene with WebGL disabled
    - Priority: P0 · Depends on: 16 · Effort: S (~5 min owner)
    - Do: add `--no-webgl` to `check_scene_3d.mjs` (Chrome `--disable-webgl`): branch 4A and the verified Safe_Retry complete in the Fallback_Scene; the label is visible; the same requests are sent; Bhoot_Vision evidence appears as text with the T-14 sequence; verification passes.
    - Expected result: the 2D path is proven equivalent.
    - Acceptance: the run records which mode ran.
    - Tests: `node bhoottrace/browser_check/check_scene_3d.mjs --no-webgl`
    - Completion checkpoint: the run prints zero failures.
    - _Requirements: 41.1, 41.2, 41.3, 47.4_

  - [ ]* 18.6 Check mobile, accessibility and alternate settings
    - Priority: P1 · Depends on: 18.5 · Effort: M (~10 min owner)
    - Do: in `check_scene_3d.mjs`: a 360 × 640 touch run with no horizontal scroll; every touch target at least 44 × 44; overlay text contrast at least 4.5:1 (3:1 at 24 px and above); manual Fallback_Scene choice in settings; muted, Reduced_Motion and LOW runs give the same states and verification result as the default; changing settings mid-play keeps the state; Reduced_Motion cuts are at most 0.3 s. Fix layout issues in `scene3d.css` or `index.html`.
    - Expected result / Acceptance: all alternate runs match the default run.
    - Tests: `node bhoottrace/browser_check/check_scene_3d.mjs`
    - Completion checkpoint: the run prints zero failures.
    - _Requirements: 40.6, 42.1, 42.2, 42.3, 42.4, 48.1, 48.2_

- [ ] 19. M3 · Presentation and submission materials
  - Priority: P0 (19.5 optional) · Depends on: 17.3 · Section effort: ~1.3 h owner (P0)

  - [ ] 19.1 Write the README and finalise asset attribution
    - Priority: P0 · Depends on: 11 (runs after 16 in the default order) · Effort: S (~5 min owner)
    - Do: `README.md`: what BhootTrace is, the problem and audience in two sentences, local setup with only Python, the four test commands, the deployment link (filled after 17.2), the licence and a pointer to the credits; check `ASSET_MANIFEST.md`/`assets.json` list only assets present with licence, attribution text, modifications and served size, and that the credits view is reachable from settings or the Case_Report.
    - Expected result: a repository a judge can understand and run.
    - Acceptance: no claimed asset that is not in the repository.
    - Tests: `ls bhoottrace/static/assets bhoottrace/static/vendor/three`
    - Completion checkpoint: the owner reads the README top to bottom.
    - _Requirements: 45.1, 45.3, 45.4, 45.5, 49.5, 52.1_

  - [ ] 19.2 Write the Kiro usage write-up from the log
    - Priority: P0 · Depends on: 17.3 · Effort: M (~10 min owner)
    - Do: `docs/KIRO_WRITEUP.md`, taking every example from `docs/KIRO_LOG.md` and `docs/QA_REPORT.md`: the spec-driven workflow with file paths and revisions, which tasks produced which code and tests, the hooks with real run output, the steering files, the property-based tests (Hypothesis and the seeded Story_Director tests) with their properties and real output, at least one experiment or change of approach and its outcome, and an answer for each form question (vibe coding, agent hooks, spec-driven development, steering docs, MCP, property-based testing, Kiro powers), writing "not used" or "no such moment recorded" where true.
    - Expected result: an honest, evidence-backed write-up.
    - Acceptance: every claim traces to a log entry, a QA run or a file.
    - Tests: none (document); the owner checks each claim against the log.
    - Completion checkpoint: the owner approves the write-up.
    - _Requirements: 50.1, 50.3, 50.4, 50.5, 50.6, 50.7, 50.11, 50.12_

  - [ ] 19.3 **Owner task:** record the demonstration video
    - Priority: P0 · Depends on: 17.3, 19.2 · Effort: L (~45–60 min owner)
    - Do: check the official length limit on https://kiroween.devpost.com/rules first; record from the working application (public URL preferred): branch 4A, Bhoot_Vision, the verified replay and the exorcism; state the real-world problem, who it is for and why it matters; show the Kiro specs, hooks, steering and a real test run; show only implemented features.
    - Expected result: an uploaded video within the limit.
    - Acceptance: nothing staged or mocked appears.
    - Tests: none (owner review).
    - Completion checkpoint: the owner watches the upload once end to end.
    - _Requirements: 52.2, 52.5_

  - [ ] 19.4 Draft the submission text
    - Priority: P0 · Depends on: 17.3, 19.1 · Effort: M (~10 min owner)
    - Do: `docs/SUBMISSION.md`: a description that lets a judge who does not run the app understand the problem, audience, experience, Bhoot_Vision, the verification and the Kiro usage; the Costume Contest category explanation in at most three sentences; the Static_Host URL as the public Deployment URL and the Desk_Server URL as backup; the repository URL; a list of screenshots taken from the app (frames from 12.4, fallback frames labelled); a checklist of Requirement 52.1 items.
    - Expected result: text the owner can paste into Devpost.
    - Acceptance: no feature, number or tester claimed without evidence.
    - Tests: none (document).
    - Completion checkpoint: the owner approves the draft.
    - _Requirements: 52.6, 52.7, 52.8, 62.3_

  - [ ]* 19.5 **Owner task (optional):** run the five-person pilot playtest
    - Priority: P1 · Depends on: 17.3 · Effort: L (~60 min owner with testers)
    - Do: only with real people who did not work on BhootTrace; record the date, each tester's device, audio condition and branch, the facilitator, and their answers to the Requirement 59 questions with short quotes in `docs/qa/pilot-<date>.md`; with fewer than five testers, report the actual number and mark each target "not evaluated"; keep any agent evaluation in a separate section; for a missed target, name the states involved and a P0-safe change.
    - Expected result / Acceptance: real feedback only; nothing invented.
    - Tests: none (human sessions).
    - Completion checkpoint: the file exists with real entries, or is not created.
    - _Requirements: 48.4, 59.1, 59.2, 59.3, 59.4, 59.5, 59.6, 59.7, 59.8, 59.9, 59.10, 59.11, 59.12, 59.13, 59.14, 59.15, 59.16_

- [ ] 20. Final checkpoint M3 — go/no-go for submission
  - Priority: P0 · Depends on: 17.3, 18.3, 18.5, 19.1–19.4 · Effort: M (~15 min owner)
  - Run: `cd bhoottrace && ../.venv/bin/python -m unittest discover -s tests`, `node --test 'bhoottrace/tests_js/*.test.mjs'`, `node bhoottrace/browser_check/check_scene_3d.mjs`, `node bhoottrace/browser_check/check_scene_3d.mjs --no-webgl`, `.venv/bin/python guestbook.py --verify --rounds 5`, and the public check of 17.3 after the last push.
  - Quality gate: add "M3 gate — <date>" to `docs/QA_REPORT.md` with the 15 dimensions, now citing the public smoke and cold-start runs, the performance measurements, the fallback run and (if it happened) the pilot. 10/10 is the standard aimed for; score only from evidence that ran; "not evaluated" otherwise.
  - Ensure all tests pass, ask the user if questions arise.
  - Completion checkpoint: every P0 suite green on the final commit and the M3 gate written.
  - _Requirements: 47.5, 48.3, 49.3, 50.10_

- [ ] 21. **Owner task:** submit to Devpost
  - Priority: P0 · Depends on: 20, 19.3 · Effort: M (~20 min owner)
  - Do: re-check the official rules and form on https://kiroween.devpost.com/rules; confirm the public repository has the licence, the `.kiro/` directory, the write-up, attributions and setup steps; paste `docs/SUBMISSION.md`; attach the video and app screenshots; submit, targeting Fri 4 Dec 2026 (hard deadline Sat 5 Dec 2026, 03:30 IST).
  - Expected result: a submitted entry with a confirmation.
  - Acceptance: every Requirement 52.1 item is linked.
  - Tests: open the public Devpost page once after submitting.
  - Completion checkpoint: the Devpost confirmation is visible.
  - _Requirements: 50.1, 52.1, 52.3, 52.4_

## Notes

- Tasks marked with `*` are optional (P1/P2 polish and optional property tests) and can be skipped for the deadline; P0 tasks are never marked optional.
- Owner tasks (1.2, 1.4, 3.21, 14.1, 17.2, 19.3, 19.5, 21) need the owner's hands or accounts; Kiro stops and asks instead of attempting them.
- Every property test names its design Property number and requirement, runs at least 100 examples (Hypothesis on the backend, seeded mulberry32 in Node) and prints the falsifying example or seed on failure; real failures go into `docs/KIRO_LOG.md`.
- The browser checks stay manual at checkpoints because they launch Chrome; the hooks run the backend and Story_Director suites.
- `check_scene.mjs` keeps running until task 8.1, after 7.1 has ported its static-serving and traversal checks; the retired checks are listed with reasons in the header of `check_scene_3d.mjs`.
- Section 17 depends only on M1 code, so the owner may run it straight after task 11 (before M2) to get the public URL a day early; the wave order below is the default sequence.
- QA files: `docs/QA_REPORT.md` (checkpoint gates), `docs/qa/` (frames, timing, performance, public smoke, pilot). Every number in them comes from a run that happened.

Suggested two-hour sessions (owner time, nominal):

| Session | Tasks | Nominal owner time |
|---|---|---|
| Sun 29 Nov | 1, 2, 3.1–3.13 | ~2.0 h |
| Mon 30 Nov | 4, 5.1–5.10, 6 | ~1.8 h |
| Tue 1 Dec | 7, 8, 9 | ~2.3 h |
| Wed 2 Dec (cut line) | 10, 11 | ~2.3 h |
| Thu 3 Dec | 12.1, 12.2, 12.4, 14.4, 15.1, 15.2, 15.4, 16, 17 | ~2.1 h |
| Fri 4 Dec | 18.1–18.3, 18.5, 19.1–19.4, 20, 21 | ~2.3 h |

Total P0 nominal ≈ 12.75 h, slightly above the 10–12 h budget before any fix-up time; the `*` tasks add ≈ 5.5 h and fit only if M1 runs ahead of plan.

## Critical Path

The critical path to a deployed, playable M1 runs through the backend, the Story_Director, the room, the wiring and the M1 gate, then straight to deployment (the dashed edge is the cut-line or pull-forward route that skips M2).

```mermaid
flowchart LR
  classDef crit fill:#5a1e1e,stroke:#e06c6c,color:#fff
  classDef side fill:#2b2b2b,stroke:#888,color:#ddd

  H["1.2 hooks"]:::side --> G0["2 baseline"]:::crit
  G0 --> B1["3.1 issuers"]:::crit --> B2["3.2 issued rule"]:::crit --> B3["3.3 trace + health"]:::crit --> B4["3.4 verifier"]:::crit --> B5["3.5 CORS / PORT / static"]:::crit --> G4["4 backend green"]:::crit
  G4 --> S1["5.1 story data"]:::crit --> S2["5.2 evidence"]:::crit --> S4["5.4 director core"]:::crit --> S5["5.5 branches"]:::crit --> S6["5.6 repair + ending"]:::crit --> G6["6 director green"]:::crit
  G6 --> V["7.2 Three.js"]:::crit --> T["8.2 textures"]:::crit --> HO["8.4 hero objects"]:::crit --> R["8.5 renderer"]:::crit --> E1["10.1 effects"]:::crit --> E3["10.3 ending effects"]:::crit --> W["10.7 wiring"]:::crit --> C8["10.8 path checks"]:::crit --> C9["10.9 failure checks"]:::crit --> G11["11 M1 gate"]:::crit
  G6 --> A["7.3 api / 7.4 connection"]:::side --> BS["8.7 bootstrap v1"]:::side --> W
  G6 --> UI["7.5 helpers / 8.1 shell / 9.x layer, guide, dialogue, fallback"]:::side --> W
  R --> BV["10.2 Bhoot Vision"]:::side --> W
  S1 --> AU["10.4 / 10.5 audio"]:::side --> W
  G11 --> M2["12–16 M2 (P0 subset)"]:::side --> D1
  G11 -.->|"cut line / pull forward"| D1["17.1 deploy files"]:::crit
  D1 --> D2["17.2 Render (owner)"]:::crit --> D3["17.3 public smoke + cold start"]:::crit --> SUB["19.2–19.4, 20, 21 submit"]:::crit
```

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1", "1.2", "1.4"] },
    { "id": 1, "tasks": ["1.3"] },
    { "id": 2, "tasks": ["2"] },
    { "id": 3, "tasks": ["3.1", "3.13"] },
    { "id": 4, "tasks": ["3.2", "3.9", "3.12", "3.14", "3.15"] },
    { "id": 5, "tasks": ["3.3", "3.6", "3.10", "3.17"] },
    { "id": 6, "tasks": ["3.4", "3.11", "3.18", "3.19"] },
    { "id": 7, "tasks": ["3.5", "3.8", "3.16", "3.20"] },
    { "id": 8, "tasks": ["3.7", "3.21"] },
    { "id": 9, "tasks": ["4"] },
    { "id": 10, "tasks": ["5.1", "5.3"] },
    { "id": 11, "tasks": ["5.2"] },
    { "id": 12, "tasks": ["5.4"] },
    { "id": 13, "tasks": ["5.5"] },
    { "id": 14, "tasks": ["5.6"] },
    { "id": 15, "tasks": ["5.7", "5.8", "5.9", "5.10", "5.11", "5.12", "5.13"] },
    { "id": 16, "tasks": ["6"] },
    { "id": 17, "tasks": ["7.1", "7.2", "7.3", "7.5", "10.4"] },
    { "id": 18, "tasks": ["7.4", "8.1", "8.2", "9.1", "9.2", "9.3", "10.6"] },
    { "id": 19, "tasks": ["7.6", "8.3", "8.4", "9.4", "9.5", "10.5"] },
    { "id": 20, "tasks": ["8.5", "8.6"] },
    { "id": 21, "tasks": ["8.7", "10.1", "10.2"] },
    { "id": 22, "tasks": ["10.3"] },
    { "id": 23, "tasks": ["10.7"] },
    { "id": 24, "tasks": ["10.8"] },
    { "id": 25, "tasks": ["10.9"] },
    { "id": 26, "tasks": ["11"] },
    { "id": 27, "tasks": ["12.1", "12.2", "13.4", "14.1", "14.3", "15.1", "15.5"] },
    { "id": 28, "tasks": ["12.3", "13.1", "13.2", "13.3", "13.5", "15.2"] },
    { "id": 29, "tasks": ["12.4", "13.6", "14.2", "15.3"] },
    { "id": 30, "tasks": ["14.4", "15.6"] },
    { "id": 31, "tasks": ["15.4"] },
    { "id": 32, "tasks": ["16"] },
    { "id": 33, "tasks": ["17.1", "18.1", "19.1"] },
    { "id": 34, "tasks": ["17.2", "18.2"] },
    { "id": 35, "tasks": ["17.3", "18.3", "18.5"] },
    { "id": 36, "tasks": ["18.4", "19.2", "19.4"] },
    { "id": 37, "tasks": ["18.6", "19.3", "19.5"] },
    { "id": 38, "tasks": ["20"] },
    { "id": 39, "tasks": ["21"] }
  ]
}
```
