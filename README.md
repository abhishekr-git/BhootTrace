# BhootTrace 1.0: The Guest Who Never Left

![Python](https://img.shields.io/badge/Python-3.14%20stdlib-3776AB?logo=python&logoColor=white)
![Three.js](https://img.shields.io/badge/Three.js-0.187.0-000000?logo=threedotjs&logoColor=white)
![No build step](https://img.shields.io/badge/frontend-no%20build%20step-8a6d3b)
![Database](https://img.shields.io/badge/SQLite-WAL-003B57?logo=sqlite&logoColor=white)

> **One guest. Two signatures. Something else checked in.**

An interactive horror investigation in a real-time 3D Kerala guesthouse. You sign the register, the bell stays silent, and a second guest appears who never arrived. To break the curse you work out what really happened, using real evidence from a real server.

The ghost is a software bug. The game teaches it by making you live it.

---

## Table of contents

- [About](#about)
- [How the game plays](#how-the-game-plays)
- [Features](#features)
- [Quick start](#quick-start)
- [Controls and settings](#controls-and-settings)
- [How it works](#how-it-works)
- [API reference](#api-reference)
- [Configuration](#configuration)
- [Testing](#testing)
- [Project structure](#project-structure)
- [Deployment](#deployment)
- [Accessibility](#accessibility)
- [Built with Kiro](#built-with-kiro)
- [Documentation](#documentation)
- [Status and known limitations](#status-and-known-limitations)
- [Credits](#credits)
- [License](#license)

---

## About

**The problem.** A guest signs a booking. The server saves it, but the confirmation never reaches them. They assume it failed and sign again with a new reference. The server treats that as a second booking. The same thing happens with duplicate payments.

**The idea.** BhootTrace turns that failure into a haunting:

| In the guesthouse | In the software |
|---|---|
| Guestbook | Database |
| Registration slip | Operation identifier |
| Reception bell | Acknowledgement |
| Storm | Unreliable network |
| Ghost | Unintended duplicate record |
| Exorcism | Verified prevention in an isolated replay |

**The lesson.** No confirmation does not mean the operation failed. A new identifier is a new operation. Retrying with the *same* identifier, when the server handles it correctly, does not create another record. That property is called **idempotency**.

Nothing in the story is faked. Every slip number, receipt, saved time and event you see comes from the Python server and its SQLite database. The ending only happens after the server itself verifies the repair.

## How the game plays

A first run takes roughly one to two minutes. You can take as long as you like; the story waits for you at the important moments.

| Stage | What you do | What you discover |
|---|---|---|
| 1. The silent bell | Answer the telephone, read the investigator's note, sign the registration slip. | The bell does not ring. Was your signature saved? |
| 2. The other guest | Either sign a fresh slip, or lift the carbon paper first. | A second record, a second key, and an apparition in the mirror. |
| 3. Hidden reality | Point to what created the second guest, then use the **Bhoot Vision** lens. | The first signature was saved, its confirmation was lost, and a fresh slip made a separate operation. |
| 4. Break the curse | Predict which slip prevents a second guest, then watch the replay. | Reusing the original slip lets the server recognise the retry. One record. The ghost dissolves. |

There are two narrative branches. If you **sign a fresh slip**, you cause the duplicate yourself. If you **lift the carbon paper first**, your careful reasoning is rewarded and the mistake is shown as a labelled reconstruction on a separate page, so your original evidence is never altered.

The closing case report compares the unsafe night with the repaired replay using the real values, and explains idempotency with a familiar payment example. The historical duplicate is never described as deleted. It stays as evidence; the repair prevented a new one.

## Features

- Real-time 3D room built with Three.js: textured wood, brass and paper, a shadow-casting oil lamp, rain, three lighting states (unknown, haunting, dawn).
- A server-authoritative story: scenario and slip identifiers are issued by the backend, and the repair is decided by a server-side replay verifier.
- A pure story state machine that runs without any 3D or browser code, so it can be tested in Node.
- **Bhoot Vision**: inspect highlighted objects one at a time to see the real event chain behind the haunting.
- An investigation challenge, a four-stage case board, evidence chips, a progressive hint ladder and contextual object callouts.
- Procedural sound only (Web Audio): rain, wind, thunder, telephone, directional footsteps, intentional silence, a muffled bell and a clear brass bell. No voice recordings.
- Honest connection status, health checks and recovery from server restarts.
- Keyboard, mouse and touch input, plus a clearly labelled non-WebGL fallback.

## Quick start

### Requirements

| Needed for | Requirement |
|---|---|
| Running the game | Python 3.14 (standard library only, nothing to install) and a modern browser with WebGL |
| Backend tests | [Hypothesis](https://hypothesis.readthedocs.io/) in a virtual environment |
| Frontend tests | Node.js 22 (no npm packages) |
| Browser end-to-end checks | Node.js 22 and Google Chrome |

### Run it

```bash
git clone https://github.com/abhishekr-git/BhootTrace.git
cd BhootTrace
python3 bhoottrace/server.py
```

Then open **http://127.0.0.1:8000/**. If port 8000 is busy, choose another:

```bash
python3 bhoottrace/server.py --port 8765
```

The SQLite database (`bhoottrace/bhoottrace.sqlite`) is created on first start and is ignored by git. Click **ENTER THE GUESTHOUSE** to begin, and turn sound on for the full effect. Chrome gives the best results.

### Set up for development and tests

```bash
python3 -m venv .venv
.venv/bin/pip install hypothesis
```

## Controls and settings

| Action | Mouse | Touch | Keyboard |
|---|---|---|---|
| Use an object | Click the highlighted object | Tap it | Tab to its button, press Enter |
| Read and continue | **Got it**, **Skip line** | Tap | Enter |
| Review earlier clues | **Notes** button (top right) | Tap | Tab to Notes |
| Settings | Gear button (top right): sound, volume, subtitles, reduced effects, graphics quality | Tap | Tab to the gear, Esc closes |

Every object you can use has a glowing rim and a short callout saying what to do and why. If you stay idle, hints appear after about 5, 10 and 15 seconds. They never complete an action for you.

## How it works

```mermaid
flowchart LR
  subgraph Browser["Browser (vanilla JS, no build step)"]
    W["story-wiring.js"]
    D["story-director.js<br/>pure state machine"]
    R["renderer3d.js<br/>Three.js room"]
    A["audio-director.js"]
    V["bhoot-vision.js"]
    U["case board, accessible layer,<br/>dialogue, case report"]
    API["api.js"]
    W --> D
    D --> R
    D --> A
    D --> V
    D --> U
    D <--> API
  end
  subgraph Server["Python server (standard library)"]
    S["server.py"]
    DB[("SQLite<br/>stays, events,<br/>scenarios, slips")]
    S --- DB
  end
  API <-- "HTTP / JSON" --> S
```

Design rules that keep the story honest:

- **The server is the source of truth.** The client never invents an identifier and never decides that the repair worked.
- **Effects need evidence.** The apparition, Bhoot Vision labels, the clear bell and the ending are triggered only by confirmed backend evidence, never by timers.
- **The lost confirmation is controlled and recorded.** The `after-writing` fault commits the record, drops the connection, and logs a `reply-withheld` event. Only that event proves the controlled incident. A genuine network or proxy failure is shown as a real error, not as part of the story.
- **Success needs two things.** The clear bell, the dissolution and the case report require both an HTTP 200 carrying the original receipt *and* a passed `GET /api/verify` for the replay.
- **Isolation.** The original night, the unsafe reconstruction and the repaired replay each run on their own server-issued page.
- **Schema changes are additive.** `UNIQUE(page, slip)`, the 409 conflict path and the single transaction in `register_logged` are preserved.

## API reference

All endpoints return JSON with `Cache-Control: no-store`.

| Method and path | Purpose |
|---|---|
| `GET /api/health` | `{"ready": true}` when the database is reachable. Used for warm-up and connection status. |
| `POST /api/scenarios` | Body `{"kind": "incident" \| "reconstruction" \| "replay"}`. Returns a server-issued `page` id. |
| `POST /api/slips` | Body `{"page": "..."}`. Returns the next server-issued `slip` id for that page. |
| `POST /api/check-in` | Body `{page, slip, guest, fault}` with `fault` of `send-receipt` or `after-writing`. Same slip and guest returns the original entry. Same slip with a different guest returns `409`. |
| `GET /api/carbon?page=` | The page's saved entries, read through a separate read-only connection. |
| `GET /api/trace?page=` | The page's event log in order (request, commit, reply sent or withheld). |
| `GET /api/verify?page=` | Server-side replay verification: first operation committed, reply withheld, same slip reused, original operation recognised, exactly one entry. |

Page-bound requests carry `?scenario=1`. If the server has restarted and no longer knows the page, it answers with code `unknown-scenario`, and the game offers a new night instead of continuing silently.

## Configuration

| Setting | How | Default |
|---|---|---|
| Host | `--host` | `127.0.0.1` |
| Port | `--port`, or the `PORT` environment variable | `8000` |
| Cross-origin callers | `--allowed-origin`, or the `ALLOWED_ORIGIN` environment variable (comma-separated). No wildcard is accepted. | none (same origin only) |
| API base URL for the frontend | `window.BHOOTTRACE_API_BASE` in `bhoottrace/static/config.js` | empty (same origin) |

When binding to all network interfaces the server prints a notice that other devices can reach it.

## Testing

Run these from the repository root.

| Suite | Command |
|---|---|
| Backend (unittest and Hypothesis property tests) | `cd bhoottrace && ../.venv/bin/python -m unittest discover -s tests` |
| Story engine and frontend modules (Node built-in test runner) | `node --test 'bhoottrace/tests_js/*.test.mjs'` |
| Browser end to end (Chrome over DevTools, no npm packages) | `node bhoottrace/browser_check/check_scene_3d.mjs` |
| Original reference behaviour | `.venv/bin/python guestbook.py --verify --rounds 5` |

Quote the glob in the Node command. A bare folder path fails on Node 22.14.

At the last full run these reported 74 backend tests, 376 Node tests and 90 browser checks (one optional timing run skipped) all passing. Results are recorded in [`docs/QA_REPORT.md`](docs/QA_REPORT.md).

The test servers use temporary databases and OS-chosen ports, never `bhoottrace.sqlite` or port 8000. Open the game with `?qa=1` to expose a `window.__bhoot` inspection object used by the browser checks.

## Project structure

```text
.
├── bhoottrace/
│   ├── server.py              HTTP server, SQLite ledger, verifier
│   ├── static/                Frontend (ES modules, no build step)
│   │   ├── index.html, scene3d.css, bootstrap.js, story-wiring.js
│   │   ├── story-director.js, story-data.js, evidence.js   Story engine and data
│   │   ├── renderer3d.js, camera-director.js, effects.js   3D presentation
│   │   ├── geometry/          Room, hero objects, textures, materials
│   │   ├── bhoot-vision.js, case-board.js, case-report.js, guide.js
│   │   ├── audio-director.js, audio-synth.js               Procedural sound
│   │   ├── accessible-layer.js, dialogue.js, fallback-scene.js
│   │   ├── api.js, connection.js, config.js
│   │   ├── vendor/three/      Three.js 0.187.0 (MIT), vendored
│   │   └── assets/            Asset manifest
│   ├── tests/                 Backend tests
│   ├── tests_js/              Node tests
│   └── browser_check/         Chrome end-to-end checks
├── guestbook.py               Behaviour reference and rehearsal
├── docs/                      Directive, QA report, Kiro usage log
├── .kiro/                     Specs, steering and hooks
└── START_HERE.md              Original design notes
```

## Deployment

The frontend is static and the backend is a long-running Python process, so they can be hosted separately:

1. Serve `bhoottrace/static/` from any static host.
2. Run `python bhoottrace/server.py --host 0.0.0.0` on a host that supports a long-running process. It reads the port from the `PORT` environment variable.
3. Set `ALLOWED_ORIGIN` on the backend to the static site's origin.
4. Set `window.BHOOTTRACE_API_BASE` in `config.js` to the backend URL.

Notes: free hosts may sleep the backend, so the page sends a health check as soon as it loads and shows an honest connection status instead of pretending to be ready. SQLite may live on ephemeral storage; each playthrough uses fresh server-issued ids, and a restart mid-game is detected and reported.

Deployment configuration and a hosted demo link are not part of the repository yet.

## Accessibility

- Every canvas interaction has an equivalent native button with a meaningful name.
- Subtitles, captions and a live region cover every sound and outcome, so the whole story and lesson work with sound off.
- Reduced-motion and reduced-effects settings shorten transitions and remove pulses and flashes. There is no rapid flashing.
- Touch targets are at least 44 px, and the layout adapts to phone screens.
- If WebGL is unavailable, a clearly labelled 2D fallback runs the same story and the same server verification. It is not presented as 3D.

## Built with Kiro

The project was developed spec-first with Kiro. The `.kiro/` folder holds:

- **Specs** (`.kiro/specs/guest-who-never-left/`): requirements, design and the task list.
- **Steering** (`.kiro/steering/`): product direction, technical architecture, backend correctness and frontend rules, loaded only where relevant.
- **Hooks** (`.kiro/hooks/`): backend and story-engine tests on save, and a regression run after each task.
- **Property-based tests**: Hypothesis properties on the backend and seeded property tests on the story engine.

[`docs/KIRO_LOG.md`](docs/KIRO_LOG.md) records dated moments where a spec, hook, steering rule or property test changed a decision or caught a defect.

## Documentation

| Document | Contents |
|---|---|
| [`docs/MASTER_DIRECTIVE.md`](docs/MASTER_DIRECTIVE.md) | Full creative and technical vision |
| [`.kiro/specs/guest-who-never-left/`](.kiro/specs/guest-who-never-left/) | Requirements, design, tasks |
| [`docs/QA_REPORT.md`](docs/QA_REPORT.md) | Test and quality-gate results |
| [`docs/KIRO_LOG.md`](docs/KIRO_LOG.md) | Kiro usage log |
| [`bhoottrace/static/assets/ASSET_MANIFEST.md`](bhoottrace/static/assets/ASSET_MANIFEST.md) | Asset sources and licences |
| [`START_HERE.md`](START_HERE.md) | Original design notes for the first prototype |

## Status and known limitations

- The sound mix has been measured with offline renders but not tuned by ear.
- A fast guided run takes about 100 seconds with real input, because it waits for each object to become ready.
- The result card on the desk is small on phone screens. The case board and report carry the same numbers.
- Idempotency only works because the server remembers each slip number. It does not solve every distributed-systems failure.

## Credits

- [Three.js](https://threejs.org/) 0.187.0, MIT licensed, vendored in `bhoottrace/static/vendor/three/`.
- Geometry, textures and audio are generated in code. The guesthouse and its lore are original fiction.

## License

A licence has not been chosen yet. Until one is added, all rights are reserved by the author.
