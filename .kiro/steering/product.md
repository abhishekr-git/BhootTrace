---
inclusion: always
---
# BhootTrace 1.0: product and creative direction

Full vision: `docs/MASTER_DIRECTIVE.md` (cite as §N). Spec: `guest-who-never-left`. Read those files only when a task needs detail.

## What we are making (§02–03, §06–07)
- An interactive horror short film in a single 3D Kerala guesthouse reception, on 31 October at 11:59 PM, during a storm. It is not a tutorial, dashboard or website (Req 28.3, 58).
- One incident only: a booking that saved, whose confirmation was lost, followed by a retry on a new slip, which creates a duplicate. The fix is reusing the original slip, which is idempotency (Req 26.3–26.4).
- Metaphor map (Req 26.2): guestbook = database, bell = acknowledgement, slip = operation id, storm = unreliable network, ghost = unintended duplicate record, exorcism = verified prevention in an isolated replay.

## Narrative rules (§07–09, §16, §25)
- Every supernatural effect needs a confirmed backend cause or a stated narrative purpose. No decorative scares (Req 10, 55).
- The investigator speaks only through objects left behind (Req 54, Table 5). He never knows the player's name, slip or receipt. Spoken lines are D-01, D-02, D-06, D-07, D-11 and D-12, about 24 s in total. All other lines are written on their objects (Req 61, Table 8).
- Directive dialogue wording is exact. Never paraphrase it in the UI (Req 22.4).
- Do not reveal the answers to Q2–Q4 before ACKNOWLEDGEMENT_LOST (Req 22.7). Every question raised must be answered by CASE SOLVED (Table 7, Req 22.5–22.6, Property 18).
- Never describe a record as deleted, removed or undone. The historical duplicate stays as evidence (Req 20.5–20.6).
- The Clear_Bell, the final recording, the exorcism, dawn and CASE SOLVED all require BOTH an HTTP 200 carrying the original Receipt AND a passed `/api/verify` (Req 20.7–20.11, Property 19).

## Priorities (§36; requirements Constraints)
- P0 first: the whole story playable on both branches in simplified form, before any polish. Cut line: if M1 is not playable by the end of Wed 2 Dec, skip P1 and go to deployment and submission.
- Prefer a reliable simple effect over an impressive fragile one. Do not add scope: no extra rooms, puzzles, accounts or paid services (Req 28.3, 49.6).

## Honesty (Req 47.5, 50.3, 50.9–50.11)
- Never invent test results, playtesters, assets, scores or Kiro usage. If something was not run or not obtained, say so ("not evaluated", "to obtain").
- Record real moments where a spec, hook, steering rule or property test changed a decision in `docs/KIRO_LOG.md`, with the date.
