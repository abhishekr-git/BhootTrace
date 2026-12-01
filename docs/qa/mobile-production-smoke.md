# Mobile production smoke test

**EMULATED in desktop Chrome, against the PUBLIC site, 2 Dec 2026 (machine clock, IST). This is NOT a physical phone.** It says nothing about a phone's GPU, frame rate, thermals or touch hardware. No FPS is claimed.

- Site: https://bhoottrace.onrender.com (static) calling https://bhoottrace-api.onrender.com (API). Both free tier. The API was warm.
- App commit deployed: `52bff09`.
- Method: headless desktop Chrome, a fresh temporary profile for each run (deleted afterwards), mobile metrics override, `pointer: coarse`, Android phone user agent, device pixel ratio 2.625. Input was real `Input.dispatchTouchEvent` taps only. Helpers reused from `bhoottrace/browser_check/` (`cdp_harness.mjs`, `touch_play.mjs`). A throwaway script in `/tmp` pointed them at the public URL. No product code was changed.
- Caveat: `touch_play.mjs` reads game state through the `?qa=1` read-only hooks (`window.__bhoot`), so every run loaded `/?qa=1`. The flag exposes handles only. It does not change the story or the requests. A plain-URL playthrough was not run.
- The browser cache was disabled, so byte counts are a cold first load.

## 1. Full playthroughs by touch (all reached CASE_COMPLETE)

| Run | Viewport | Branch | ENTER tap to CASE_COMPLETE | Check-in POSTs (all distinct) | `/api/verify` | Layout / hit-target failures |
|---|---|---|---|---|---|---|
| 1 | 412x915 | 4A (unsafe retry on a new slip) | 107.3 s | 4 | passed | 0 |
| 2 | 390x844 | 4B (carbon, then reconstruction) | 113.7 s | 5 | passed | 0 |
| 3 | 412x915, rotated twice (see section 3) | 4A | 109.3 s | 4 | passed | 0 |

- Verifier result on the repair path, identical in all three runs: `passed: true`, conditions a to e all true, `request_attempts: 2`, `logical_operations: 1`, `entries: 1`, slip S-1. The YOUR REPAIR sheet read "2 attempts, 1 operation, 1 record".
- Check-in requests per action: the registration-slip tap sent exactly 1 check-in in every run. In 4A and run 3 the "fresh slip pad" tap sent exactly 1 (S-2). 4A and run 3 totalled 4 (S-1 incident, S-2 retry, S-1 replay twice). 4B totalled 5, as the existing `check_responsive.mjs` expects. No check-in request was repeated. There was exactly one `GET /api/verify` per run.
- A drag that starts on the telephone and a two-finger gesture dispatched 0 story events in every run.
- Page exceptions: 0. `console.error` calls from page code: 0. HTTP status 400 or higher: 0.
- Every API response from the API origin carried `Access-Control-Allow-Origin: https://bhoottrace.onrender.com`. All preflights (`OPTIONS`) returned 204.

### Failed network requests and CORS messages (expected, by design)

Each run logged `net::ERR_FAILED` with Chrome's `MissingAllowOriginHeader` CORS message on `POST /api/check-in`. Counts: 2 in run 1, 3 in run 2, 2 in run 3. They match the number of `fault: after-writing` check-ins one for one (4B has one extra because its reconstruction scenario also starts with an `after-writing` check-in: incident, reconstruction and replay).

Cause: for `after-writing` the server commits the row and then closes the connection without sending any bytes (`bhoottrace/server.py`, the "reply withheld" path). That is the lost-acknowledgement the story is built on. Chrome has no response to read, so it reports the failure as a CORS error. The client treats it as a lost reply and the story moves to ACKNOWLEDGEMENT_LOST. No unexpected failed request or CORS error occurred. The console noise is cosmetic, but a player with DevTools open will see it.

## 2. Title screen at 412x915: production asset loading

Cold first load of `/?qa=1`, cache disabled:

- Requests: 35 in total. 32 static files from the static site, 1 API call (`GET /api/health`, 200, 315 bytes), 2 inline `data:` SVGs.
- Transfer bytes: 775,919 for the 32 static files. 776,234 including `/api/health`. Largest: `three.core.js` 298,757 and `three.module.js` 136,204 (both Brotli).
- Compression: all 32 text responses (1 HTML, 1 CSS, 30 JS) were Brotli (`content-encoding: br`). Protocol h2 or h3. No gzip-only or uncompressed text response.
- Timings in this emulation (not a phone): first contentful paint 336 ms, load event 2.4 s, first 3D frame 5.9 s (`firstFrameMs` 5926), ENTER enabled 8.3 s and connection status "ready" 8.5 s after navigation. The first-frame figure is above the roughly 3 s target in the frontend rules. It is recorded as measured, headless and software-dependent, and not evaluated on a phone.
- `sceneReport()`: `qualityMode` AUTO, preset BALANCED, `pixelRatio` 1.05 (cap 1.5), `resolutionScale` 0.7, drawing buffer 432x960 for a 412x915 canvas, adaptive true, mobile true (reasons: `pointer:coarse`, `uaData.mobile`, `small-screen`), tier 0.
- Renderer: the real 3D one. `mode` "3d", a `<canvas id="scene">` present, no fallback scene visible, `ready` true, 153 frames drawn.
- API base in the page: `https://bhoottrace-api.onrender.com`. `/api/health` returned 200 with the correct `Access-Control-Allow-Origin`.
- Later in each playthrough the adaptive controller raised the drawing buffer to 618x1372 (ratio 1.5, scale 1.0). Headless software rendering makes that ramp-up unrepresentative of a phone GPU.

## 3. Orientation change mid-game (run 3)

Rotated 412x915 to 915x412 at CHECK_IN_READY, then back to 412x915 at APPARITION_MANIFESTED. Same session, same story.

| After rotating to | Story state | Canvas (CSS) vs viewport | Drawing buffer | Camera aspect | Enabled objects |
|---|---|---|---|---|---|
| 915x412 (state CHECK_IN_READY) | unchanged, same enabled interactions | 915x412 = viewport | 1098x494 | 2.2209 | SELECT_SLIP still picked at its reported centre (302,158) |
| 412x915 (state APPARITION_MANIFESTED) | unchanged, same enabled interactions | 412x915 = viewport | 618x1372 | 0.4503 | INSPECT_APPARITION still picked at its reported centre (191,500) |

Buffer-to-CSS aspect error was 0.08% and 0.04%. No scroll overflow. 0 pick mismatches. The run then completed to CASE_COMPLETE with the verifier passing.

## Not evaluated

- Any physical phone: real GPU, frame rate, thermal throttling, touch hardware, audio output, mobile network latency.
- A playthrough without `?qa=1`.
- A cold-start API (the API was already warm).
- Chrome's own GL backend for these headless runs was not recorded.

Raw run output was kept in `/tmp` only and is not committed.
