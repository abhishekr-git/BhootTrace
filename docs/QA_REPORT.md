# QA Report — BhootTrace 1.0

Only runs that actually executed are recorded here (Requirement 47.5).

## M0 baseline — 29 Nov 2026

Recorded before any BhootTrace 1.0 change (task 2). The code under test is the old 2D opening scene, not the 3D experience. All commands ran from the workspace root.

| Command | Printed result | Pass / fail |
|---|---|---|
| `cd bhoottrace && ../.venv/bin/python -m unittest discover -s tests` | `Ran 21 tests in 18.331s` / `OK` | 21 passed, 0 failed |
| `.venv/bin/python guestbook.py --verify --rounds 5` | see output below; exit code 0 | passed (exit 0) |
| `node bhoottrace/browser_check/check_scene.mjs` | `All 88 checks passed.` (88 `PASS` lines) | 88 passed, 0 failed |

`guestbook.py --verify --rounds 5` output:

```
Condition              At silence   After same slip
before-writing              0                 1
after-writing               1                 1
Fresh slip for the same stay after a lost reply: 2 entries
5 rounds x 10 concurrent retries: one saved entry and one receipt ID in every round
Same name, two genuine stays: two entries. Changed guest on an old slip: HTTP 409, rows intact.
```

## Quality-gate rubric at M0 (design §15.4)

The baseline is the old 2D opening scene, so the experience dimensions cannot be evaluated yet. No dimension is scored.

| Dimension | Status |
|---|---|
| Curiosity | not evaluated |
| Suspense | not evaluated |
| Halloween atmosphere | not evaluated |
| 3D realism | not evaluated |
| Visual effects | not evaluated |
| Sound immersion | not evaluated |
| Story continuity | not evaluated |
| Meaningful interaction | not evaluated |
| User guidance | not evaluated |
| Educational clarity | not evaluated |
| Emotional satisfaction | not evaluated |
| Memorability | not evaluated |
| Technical correctness | baseline only: 21/21 unittest OK, `guestbook.py --verify --rounds 5` exit 0, 88/88 browser checks passed (2D scene). Properties 1–20 and `node --test` do not exist yet. |
| Performance | not evaluated |
| Reliability | not evaluated |

## Checkpoint 4 — backend green

- 29 Nov 2026 · after tasks 3.1–3.13, from the workspace root: `cd bhoottrace && ../.venv/bin/python -m unittest discover -s tests` printed `Ran 74 tests in 57.263s` / `OK` (74 passed, 0 failed) · `.venv/bin/python guestbook.py --verify --rounds 5` printed the same five lines as the M0 baseline, exit 0 · `node bhoottrace/browser_check/check_scene.mjs` printed `All 88 checks passed.` (88 passed, 0 failed; the only other line was the screenshot folder).

## Checkpoint 6 — Story_Director green

- 29 Nov 2026 · after tasks 5.1–5.10, from the workspace root: `node --test 'bhoottrace/tests_js/*.test.mjs'` printed `# tests 114` / `# pass 114` / `# fail 0` (114 passed, 0 failed) · `cd bhoottrace && ../.venv/bin/python -m unittest discover -s tests` printed `Ran 74 tests in 56.580s` / `OK` (74 passed, 0 failed).

## Production deployment (Render free tier), 30 Nov 2026

Frontend https://bhoottrace.onrender.com (static site) and backend https://bhoottrace-api.onrender.com (Python web service, free instance, Singapore). Both deployed from `main` at commit `6a24c7f`.

**Regression before release** (from the repository root): `node --test 'bhoottrace/tests_js/*.test.mjs'` printed `# tests 376` / `# pass 376` / `# fail 0`; `cd bhoottrace && ../.venv/bin/python -m unittest discover -s tests` printed `Ran 74 tests` / `OK`; `node bhoottrace/browser_check/check_scene_3d.mjs` printed `All 90 checks passed. 1 skipped.`

**Render evidence.** Both deploys reported status `live`. The backend log shows `Running 'python bhoottrace/server.py --host 0.0.0.0'`, `BhootTrace desk listening on all interfaces (0.0.0.0), port 10000.` and `Cross-origin API access allowed for: https://bhoottrace.onrender.com`.

**Public checks (curl).** `GET /api/health` returned 200 `{"ready": true}` with `Cache-Control: no-store`. A CORS preflight from `https://bhoottrace.onrender.com` returned 204 with `access-control-allow-origin: https://bhoottrace.onrender.com`; a preflight from another origin returned 404 with no CORS headers. The static site served `config.js` pointing at the backend and the JS modules, the 659 KB Three.js module and the JSON with correct content types. `/static/scene.js`, `/server.py` and `/static/../server.py` returned 404.

**Public playthroughs** (real Chrome mouse clicks on the 3D objects, real touch taps for the phone run, against the public URLs):

| Run | Result | ENTER to CASE_COMPLETE |
|---|---|---|
| Branch 4A, desktop (wrong cause and wrong repair tried first) | CASE_COMPLETE | 108.3 s |
| Branch 4B, desktop (carbon first, reconstruction) | CASE_COMPLETE | 116.0 s |
| Branch 4A, touch at 390×844 | CASE_COMPLETE | 108.9 s |

No console errors or exceptions and no failed static requests. The only failed requests were the deliberately dropped `after-writing` check-ins, which the game records as `no-reply`.

**Backend evidence read back over HTTPS** (4A run). Incident page: carbon shows receipt 1 / S-1 and receipt 2 / S-2 for the same guest; the trace shows `check-in-received`, `entry-created`, `reply-withheld` for S-1, then `check-in-received`, `entry-created`, `reply-sent` for S-2. Replay page: one entry, receipt 3 / S-1; the trace shows `entry-created`, `reply-withheld`, then `entry-reused` (receipt 3) and `reply-sent`. `GET /api/verify` on the replay page returned `passed: true`, conditions a to e all true, counts `request_attempts 2`, `logical_operations 1`, `entries 1`. The case report displayed the same slips, receipts and counts. Each attempt has exactly one `check-in-received`, so Render's proxy did not retry the POST.

**Not observed.** A cold start was not observed: the backend was already warm (health in 0.2 s). The first run's ENTER button took 10.3 s to enable and later runs 2.1 s or less; the cause was not diagnosed. Audio was not heard.
