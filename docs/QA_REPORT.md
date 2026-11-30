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
