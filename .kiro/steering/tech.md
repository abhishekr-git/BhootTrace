---
inclusion: always
---
# BhootTrace: technical architecture and code quality

## Stack (do not change without the owner's approval; §24, §26)
- Backend: Python 3.14 standard library only (`http.server`, `sqlite3`), in `bhoottrace/server.py`. SQLite runs in WAL mode. The only test dependency is Hypothesis, in `.venv` (Req 1.2, 1.5, 46.1).
- Frontend: vanilla JS ES modules with no build step and no framework. Three.js 0.187.0 (MIT) is vendored under `bhoottrace/static/vendor/three/` and loaded through an import map. No CDN at runtime (Req 28.4).
- `guestbook.py` is the behaviour reference. Keep it unchanged (Req 1.6).

## Architecture (§23, §26)
- The server is the source of truth. It issues scenario (page) ids and slip ids, commits entries, writes the Event_Log and runs the Replay_Verifier. The client never invents an id and never decides success (Req 3, 4, 8, 62.14).
- `story-director.js` is a pure state machine: no `window`, `document`, `THREE` or `AudioContext`. Its `api` and `clock` are injected. Technical transitions fire only on backend evidence. Timers may drive pacing, hints and timeouts, but never truth (Req 9.3–9.4, 10.1).
- The 3D renderer, the Accessible_Layer and the non-WebGL Fallback_Scene are views over the same Story_Director (Req 41.3).
- Schema changes are additive only (`CREATE TABLE IF NOT EXISTS`). Keep `UNIQUE(page, slip)`, the 409 conflict path and the single transaction in `register_logged` (Req 1.2–1.3, 5.5, 63.1).

## Code quality (§32, §34)
- Keep modules small and readable for a beginner. Use only abstractions the code actually needs.
- Render user and stored values with `textContent` only. Use parameterised SQL only (Req 44.1–44.2).
- Fail visibly: unexpected errors go to ERROR_RECOVERY and never trigger story effects (Req 10.2, 43.8).

## Commands (run the relevant one after every change; §34, Req 46.1, 47.1, 50.2, 50.8)
- Backend: `cd bhoottrace && ../.venv/bin/python -m unittest discover -s tests` (hooks: Backend tests on save, Regression after each task)
- Story_Director: `node --test 'bhoottrace/tests_js/*.test.mjs'` (quote the glob; a bare folder path fails on Node 22.14) (hooks: Story director tests on save, Regression after each task)
- Browser end to end: `node bhoottrace/browser_check/check_scene_3d.mjs` (run manually at milestone checkpoints; Req 47.3)
- Rehearsal regression: `.venv/bin/python guestbook.py --verify --rounds 5` (Req 1.6)
- The 21 baseline backend tests must stay green. Report a test as passed only after it actually ran and passed (Req 1, 47.5).
