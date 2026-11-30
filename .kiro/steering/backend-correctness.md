---
inclusion: fileMatch
fileMatchPattern: 'bhoottrace/**/*.py'
---
# Backend correctness rules

Directive: `docs/MASTER_DIRECTIVE.md` §24 backend correctness, §25 event-to-effect mapping, §32 reliability and security, §34 testing. Hook: Backend tests on save.

- **Idempotency invariant** (Req 5.1–5.5, Property 6–8): same page + same slip + same guest returns the existing entry and receipt, including under concurrent retries. Same page + slip with a different guest returns 409 and leaves all rows unchanged. A different slip is a different operation and is never merged, including by matching names.
- **Faults** (Req 6): only `send-receipt` and `after-writing`. `after-writing` commits the row and then drops the connection without sending bytes. Never disable a protection to force a story outcome.
- **Evidence** (Req 6.5–6.9): only a `reply-withheld` Event proves the controlled lost acknowledgement. A dropped connection or a proxy 502 alone is a real failure.
- **Replay_Verifier** (Req 8, Property 13, 19) (`GET /api/verify`) decides from stored records and the Event_Log only: first operation committed, its reply withheld, the retry reused the same slip, the server recognised it (entry-reused, same receipt, 200 sent), and exactly one entry on that page. Re-read for up to 2 s for the `reply-sent` race (Req 8.8).
- **Isolation** (Req 3, 63): every scenario uses a server-issued page id. After a restart, an unknown scenario id returns `unknown-scenario`. Never continue silently.
- **Startup** (Req 63.1–63.2, Property 20; Req 62): database initialisation must be safe to run repeatedly. Bind `0.0.0.0:$PORT` when deployed. CORS only for `ALLOWED_ORIGIN`, including the OPTIONS preflight (Req 62.15).
- **Safety** (Req 1.4, 2.7, 44): keep the input validation limits, path-safe static serving (allow-list for `vendor/` and `assets/`, no traversal, hidden files or symlinks), JSON errors and `Cache-Control: no-store` on the API.
- **Tests** (Req 46.1, 50.14): use temporary databases on port 0, never `bhoottrace.sqlite` or port 8000. Every property test names its design Property number and requirement.
