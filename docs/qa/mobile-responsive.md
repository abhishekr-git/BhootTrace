# Mobile layout, camera framing and touch (pass 2 of 3)

> **EMULATION on a desktop Chrome. This is NOT a physical phone.** Every number below comes from headless Chrome on an Apple M1 with mobile device metrics (device pixel ratio 2.625 for phones, 2 for tablets), `pointer: coarse`, a Moto Edge 50 Fusion-style user agent and `Input.dispatchTouchEvent` fingers. It says nothing about a real GPU, real touch hardware, the real Android address bar, a display cutout or thermal throttling. Nothing here was run on the Motorola Edge 50 Fusion itself.

Check: `node bhoottrace/browser_check/check_responsive.mjs` (matrix, cold start, seven touch playthroughs). The same matrix can be pointed at the files of the last commit with `--matrix --head` (read with `git show`, nothing stashed) to see the "before".

## What the reported problems turned out to be
| Reported | What the checks found (evidence) | Fix |
|---|---|---|
| Incorrect aspect ratios | **Not reproduced as a stretch** in emulation: at every viewport the canvas CSS box equals the viewport, the buffer aspect equals the CSS aspect (worst error 0.10 %, from the integer buffer size) and the camera aspect follows. What did break was the *framing*: at every portrait size the design shot of the guestbook cuts the open book at the screen edge and the slip shot cuts the second slip (2 of 12 anchors fail the whole-object test in the "before" run; 4 of 12 at 640x360 and 5 of 12 at 1024x768). The camera also never re-aimed for the free band between the objective and the buttons. | `responsive-camera.js` (per-anchor pull-back and tilt, below). Resize is now debounced and also listens to `resize`, `orientationchange` and `visualViewport`; the canvas uses the exact layout rectangle; the drawing buffer is only reallocated when the size really changed. |
| Poorly optimised layouts | **Landscape phones were broken** at the title: the settings row of pills sat on top of ENTER, which was *covered* (not tappable) at 800x360, 844x390, 915x412 and 932x430, and the name field was below the fold (measured in the "before" run). The first exploration screenshot at 915x412 also showed the page scrolling (scrollHeight 503 for a 412 px window) and THE CASE card covering the telephone side of the desk (seen in the screenshot, not measured). In every viewport the open Settings panel let a press on its padding fall through to the 3D room behind it, and the Case Board pips were 11 px (both measured "before"). Found by the new checks while building this pass, and fixed: the Case Report's Back button sat under the gear and Notes on a phone on its side; callouts could sit on the Case Board on a 360 px screen. | A landscape-phone layout (two-column title, gear for settings, one-line board, card at the right), `overflow: hidden` and `overscroll-behavior: none` while playing on touch or narrow screens, panels take their own input, text floors of 12 and 14 px on touch. |
| Small YOUR REPAIR result card | The result is typed on a 10 cm 3D desk card. Measured with the real camera at the RESULT shot: at 360x800 the card was **73 px wide (20 % of the screen)**, 390x844 79 px, 412x915 83 px; its typed lines work out at about 5 px high (derived from the card geometry, not measured). | The RESULT shot now dollies in so the card is 53 % of the width on phones (192 px at 360x800, 220 px at 412x915, about 13 px lines), **and** touch and narrow screens also get a result sheet: 47 px figures, 16 px words, a 48 px **Continue** button within thumb reach (`result-sheet.js`). The three figures are the verifier's own counts, shown with `textContent`. |
| Lag | Pass 1 (see `mobile-perf-after.md`). Not re-measured here. | - |

## The camera, in one paragraph
`camera-director.js` already kept the designed *horizontal* field of view in portrait (`portraitPose`). `responsive-camera.js` adds, per anchor, the smallest extra pull-back at which the objects that anchor is about fit inside a safe rectangle (6 % at the sides; at the top the Case Board, at the bottom the buttons), and a small vertical tilt that centres them in the free band. The YOUR REPAIR card shot dollies in instead. The adjustment is blended between the two anchors while the camera moves, so nothing jumps. On a window that is 1.55:1 or wider and at least 520 px tall the module returns exactly what `portraitPose` returns, which at 16:9 is the design pose itself (asserted in Node and, live, at 1920x1080).

## Viewport matrix (EMULATION)
Per viewport, a fresh page: layout at the title and in the room; THE CASE card; the open Settings panel; the touch-target and 12 px text audit; every anchor with the real THREE camera (live hero bounds). "Whole-object margin" is the smallest distance from any key object's screen box to a screen edge across all 12 anchors.

| Viewport | Canvas CSS = viewport | Buffer px (aspect error) | Page scroll (w x h) | Anchors OK (of 12) | Whole-object margin | Targets < 44 / text < 12 px | Result |
|---|---|---|---|---|---|---|---|
| portrait 360x800 (20:9) | 360x800 | 378x840 (0.00 %) | 360x800 | 12 | 6.9 % | 0 / 0 | pass |
| portrait 390x844 | 390x844 | 409x886 (0.10 %) | 390x844 | 12 | 6.9 % | 0 / 0 | pass |
| portrait 412x915 | 412x915 | 432x960 (0.06 %) | 412x915 | 12 | 6.9 % | 0 / 0 | pass |
| portrait 430x932 | 430x932 | 451x978 (0.05 %) | 430x932 | 12 | 6.9 % | 0 / 0 | pass |
| portrait 360x640 (9:16) | 360x640 | 378x672 (0.00 %) | 360x640 | 12 | 6.9 % | 0 / 0 | pass |
| landscape 800x360 | 800x360 | 840x378 (0.00 %) | 800x360 | 12 | 6.9 % | 0 / 0 | pass |
| landscape 844x390 | 844x390 | 886x409 (0.10 %) | 844x390 | 12 | 6.9 % | 0 / 0 | pass |
| landscape 915x412 | 915x412 | 960x432 (0.06 %) | 915x412 | 12 | 6.9 % | 0 / 0 | pass |
| landscape 932x430 | 932x430 | 978x451 (0.05 %) | 932x430 | 12 | 6.9 % | 0 / 0 | pass |
| landscape 640x360 (16:9) | 640x360 | 672x378 (0.00 %) | 640x360 | 12 | 6.9 % | 0 / 0 | pass |
| tablet 768x1024 | 768x1024 | 806x1075 (0.03 %) | 768x1024 | 12 | 6.9 % | 0 / 0 | pass |
| tablet 1024x768 | 1024x768 | 1075x806 (0.03 %) | 1024x768 | 12 | 6.9 % | 0 / 0 | pass |
| desktop 1920x1080 | 1920x1080 | 1920x1080 (0.00 %) | 1920x1080 | 12 | -33.1 % (the design shot crops the guestbook, as before) | 0 / 0 | pass |

After: **348 checks pass, 0 fail** in the full run (matrix 286, cold start 6, playthroughs 56).
Before (the files of commit `de2dc68`, same checks, `--matrix --head`): **185 pass, 49 fail**. The failures, by kind: ENTER covered or off-screen and the name field below the fold at all four landscape phone sizes (the checks then could not enter the room, so four scenarios ended early); open Settings panel leaks presses to the room (every viewport); Case Board text 11 px (every viewport); whole-object cut-offs (2 of 12 anchors at every portrait size and at 768x1024, 4 of 12 at 640x360, 5 of 12 at 1024x768); Settings panel outside the viewport at 640x360; the waking-up tag 11 px at 360x800 and, at 915x412, ENTER and the status not both clear.

Honesty notes on the matrix: (1) "key objects" is my list per anchor (`ANCHOR_FOCUS`), not a designer's; (2) the HUD rectangles are measured in the ARRIVAL state, where the bottom strip holds one button; later states with Skip and captions stack taller, which the playthrough checks cover (every tapped canvas point had to be uncovered, every callout had to be on screen and off the board); (3) the Case Board grows in some states, and the camera does not follow it; (4) 360x900 and narrower than 9:20 are unit-tested only for aspect, not in a browser.

## Touch playthroughs (EMULATION, real `Input.dispatchTouchEvent` taps, local server)
Every canvas object was tapped at a point the renderer's own raycast resolves to that object **and** where the canvas (not a panel) is the topmost element; every button was tapped at its centre after checking it was topmost and at least 44 x 44. Requests are the browser's own network events, per run.

| Run | Reached | Time from ENTER | Taps | check-in POSTs | verify GETs | All API requests | Failures |
|---|---|---|---|---|---|---|---|
| 4A-360x800 | CASE_COMPLETE | 105 s | 22 | 4 | 1 | 16 | 0 |
| 4A-390x844 | CASE_COMPLETE | 110 s | 22 | 4 | 1 | 16 | 0 |
| 4A-412x915-to-landscape | CASE_COMPLETE | 107 s | 22 | 4 | 1 | 16 | 0 |
| 4A-412x915 | CASE_COMPLETE | 106 s | 22 | 4 | 1 | 16 | 0 |
| 4B-390x844 | CASE_COMPLETE | 112 s | 18 | 5 | 1 | 21 | 0 |
| 4B-412x915 | CASE_COMPLETE | 112 s | 21 | 5 | 1 | 21 | 0 |
| 4B-915x412-rotating | CASE_COMPLETE | 114 s | 21 | 5 | 1 | 21 | 0 |

Branch 4A (the second slip) sends 4 check-ins by design: the incident (S-1, reply lost), the unsafe retry (S-2), then the verified replay (S-1, then S-1 again on the same page). Branch 4B (the carbon) sends 5: incident, reconstruction incident (S-1) and its retry (S-2), then the same replay. **No check-in body repeated in any run; the verifier was read once in every run.**

Requests per action, run 4A-390x844 (the chain after a tap is the director's own sequence; only the check-in POSTs and the verifier read are "meaningful" operations):

| Tap | Story events | Requests inside the next 450 ms |
|---|---|---|
| Start investigating | - | - |
| telephone | PICK_UP_RECEIVER | - |
| Got it (warning note) | SKIP, ANIMATION_DONE | POST /api/scenarios kind=incident; POST /api/slips  |
| registration slip (double tap) | SELECT_SLIP | POST /api/check-in slip=S-1,fault=after-wr; GET /api/trace |
| fresh slip pad (retry on a new slip) | CHOOSE_NEW_SLIP | POST /api/slips ; POST /api/check-in slip=S-2,fault=send-rec; GET /api/carbon |
| the figure | INSPECT_APPARITION | - |
| WRONG cause: the bell | CHOOSE_CAUSE_BELL | - |
| cause: second slip | CHOOSE_CAUSE_SECOND_SLIP | - |
| Bhoot Vision lens | ACTIVATE_LENS | GET /api/trace; GET /api/carbon |
| vision step 1 (idx 0) | - | - |
| vision step 2 (idx 1) | - | - |
| vision step 3 (idx 2) | - | - |
| vision step 4 (idx 3) | - | - |
| vision step 5 (idx 4) | - | - |
| vision step 6 (idx 5) | - | - |
| Choose the repair | PROCEED_TO_REPAIR | - |
| WRONG repair: a new slip | CHOOSE_CREATE_SLIP | - |
| repair: the original slip | CHOOSE_REUSE_SLIP | - |
| Continue (YOUR REPAIR sheet) | - | - |
| Got it (final) | SKIP | - |
| Open the case report | - | - |
| Back to the room | - | - |

Requests that arrive later than 450 ms after a tap (the replay after the repair choice, the verifier read) are counted in the run totals above, not in this table.

- **Double tap** on the registration slip (two taps 40 ms apart, run 4A-390x844): 1 check-in request, 1 `SELECT_SLIP` event.
- **Drag and pinch**: a one-finger drag that starts on the telephone and a two-finger gesture dispatched 0 story events (state stayed ARRIVAL).
- **Readiness while the camera moves**: a tap on the registration slip during the move to the desk showed "Wait for the view to settle" and dispatched 0 events. Nothing is queued.
- **Tap or Click**: on touch every visible instruction and callout said "Tap"; none said "Click" (at the ringing telephone and at the repair decision). The desktop capture says "Click".
- **Settings by finger** (run 4A-390x844): the gear opened the panel; Sound toggled ([None, False]), Reduced effects toggled ([False, True]), the Volume slider moved (['80', '10']); Graphics Auto, Low, Medium and High each applied live (LOW→LOW ratio 1, BALANCED→BALANCED ratio 1.5, HIGH→HIGH ratio 2, AUTO→AUTO ratio 1.05); every control was at least 44 px tall. The `<select>` itself is set by a change event, not by opening the native picker, which headless Chrome does not show.
- **Bhoot Vision and Quick tour by finger**: all six inspection steps by tapping the highlighted objects (run 4A) and the **Quick tour** button after step 3 (run 4B-390x844; a 44 px-minimum control, tapped by finger).
- **Repair choice and Case Report by finger**: the wrong repair (4A) and the right one; the Case Report opened by its pill, dragged to scroll inside its own panel while the page stayed at scrollTop 0, then Back (the panel is `overflow-y: auto; overscroll-behavior: contain`).

### The YOUR REPAIR result
| Run | Sheet figure / word font | Continue button | Sheet box (l,t,r,b) in viewport | 3D desk card, share of screen width |
|---|---|---|---|---|
| 4A-360x800 | 43.2 px / 16 px | 303x48 at y 622 of 800 | [12, 481, 348, 661] in 360x800 | 53 % |
| 4A-390x844 | 46.8 px / 16 px | 333x48 at y 666 of 844 | [12, 521, 378, 705] in 390x844 | 53 % |
| 4A-412x915-to-landscape | 49.44 px / 16 px | 355x48 at y 737 of 915 | [12, 590, 400, 776] in 412x915 | 53 % |
| 4A-412x915 | 49.44 px / 16 px | 355x48 at y 737 of 915 | [12, 590, 400, 776] in 412x915 | 53 % |
| 4B-390x844 | 46.8 px / 16 px | 333x48 at y 666 of 844 | [12, 521, 378, 705] in 390x844 | 53 % |
| 4B-412x915 | 49.44 px / 16 px | 355x48 at y 737 of 915 | [12, 590, 400, 776] in 412x915 | 53 % |
| 4B-915x412-rotating | 32 px / 16 px | 319x48 at y 311 of 412 | [551, 181, 903, 350] in 915x412 | 17 % |

Tapping **Continue** closes the sheet and sends no request; the story carries on by itself exactly as before (the sheet does not hold up or advance anything). On a desktop window no sheet appears.

### Orientation change in the middle of the game
- **4A-412x915-to-landscape**: rotated to 915x412 at RETRY_DECISION: canvas 915x412 = viewport, buffer 1098x494, camera aspect 2.2209, page scroll 915x412, story state and enabled interactions unchanged, 2 enabled object(s) still resolved by the raycast at their reported screen centre (0 mismatches), callouts whole and off the board. The run then finished by touch in the new orientation.
- **4A-412x915-to-landscape**: rotated to 412x915 at REPAIR_DECISION: canvas 412x915 = viewport, buffer 618x1372, camera aspect 0.4503, page scroll 412x915, story state and enabled interactions unchanged, 2 enabled object(s) still resolved by the raycast at their reported screen centre (0 mismatches), callouts whole and off the board. The run then finished by touch in the new orientation.
- **4B-915x412-rotating**: rotated to 412x915 at CHECK_IN_READY: canvas 412x915 = viewport, buffer 494x1098, camera aspect 0.4503, page scroll 412x915, story state and enabled interactions unchanged, 1 enabled object(s) still resolved by the raycast at their reported screen centre (0 mismatches), callouts whole and off the board. The run then finished by touch in the new orientation.
- **4B-915x412-rotating**: rotated to 915x412 at APPARITION_MANIFESTED: canvas 915x412 = viewport, buffer 1372x618, camera aspect 2.2209, page scroll 915x412, story state and enabled interactions unchanged, 1 enabled object(s) still resolved by the raycast at their reported screen centre (0 mismatches), callouts whole and off the board. The run then finished by touch in the new orientation.

## Cold start and loading (EMULATION)
With `/api/health` held for 11.5 s at 360x800 and 915x412: the real Connection_Status is shown ("Real server connection, not part of the story", "The server is waking up. On a free host this can take up to a minute."), fits the viewport, text 14 px and tag 12 px; ENTER stays inside the viewport and clear of it; no story request is sent while the server is silent; after a real 200 the status disappears. A real failure is never drawn as a story event (unchanged). The 90 s "not responding" state was not exercised here.

## Desktop is unchanged
- `responsive-camera.js` returns, for 16:9 and wider windows at least 520 px tall, exactly the design pose of every anchor (`assert.deepEqual`, no tolerance), and the live camera at 1920x1080 renders each of the 12 anchors with exactly its designed fov and position (checked in the matrix).
- 1920x1080 mouse playthrough (branch 4A, to CASE_COMPLETE, 106 s): the telephone, repair decision, apparition and repair card frames were compared by eye with `take1_full_telephone_ringing`, `take1_full_repair_decision`, `take1_full_apparition_a` and `take1_full_repair_result` from the earlier demo stills: same framing. (A visual comparison, not a pixel diff; the stills folder was only read.)
- Layout rules are scoped to touch, narrow (< 900 px) or short (< 520 px) windows; the few global additions have no effect with a mouse (`touch-action`, tap highlight, the `100dvh` heights, safe-area `max()` that resolves to the old value, the Case Board tag rule that only moves a tag when moving it right cannot clear the board).

## Screenshots
Small, compressed (each under 150 KB), in `docs/qa/data/mobile/`: `portrait-360x800-desk.jpg`, `landscape-915x412-desk.jpg`, `title-landscape-915x412.jpg`, `settings-open-portrait-390x844.jpg`, `challenge-portrait-360x800.jpg`, `repair-card-portrait-390x844.jpg`, `repair-card-landscape-915x412.jpg`, `case-report-portrait-360x800.jpg`. The full set from the last run is in `/tmp/bt-responsive/` (not kept in the repository).

## Not verified
- Any physical phone: real touch latency, palm rejection, the Android address bar and navigation bar, a display cutout, a foldable, Safari on iOS, Firefox.
- Notes by finger: the Notes button is a 44 px target and is audited, but opening the panel by touch was not scripted.
- Two-finger pinch *zoom* itself (the page is not zoom-locked; only that a second finger cancels a tap was tested).
- Callouts can still touch each other on a 360 px screen when three objects share a row (the challenge shot): they stay whole and off the board, but "The bell" is partly behind "The second slip".
