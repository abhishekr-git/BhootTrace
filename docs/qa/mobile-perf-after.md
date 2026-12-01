# Mobile performance, after (adaptive graphics, pass 1)

> **EMULATED on a desktop GPU with CPU throttle. This is NOT a physical phone.**
> Same tool, same Chrome flags, same machine as `mobile-perf-before.md` (Apple M1, ANGLE Metal, `--disable-gpu-vsync --disable-frame-rate-limit`,
> 412x915 dpr 2.625 touch emulation with 4x CPU throttle, versus 1920x1080). No claim is made about real-phone frame rate.

"Before" = median of three runs of the pristine commit (`B1`-`B3`). "After" = one run of the final code (`A3`), taken right after `B3`. Two earlier runs (`A1`, `A2`),
made before the last Bhoot Vision DOM-write changes, agree with `A3` except in two windows: Bhoot Vision 8.4-8.5 ms (A1, A2) vs 7.3 ms (A3) and dawn 5.9-6.0 vs 5.7 ms.
Frame times are uncapped (vsync off), so only before/after differences mean anything; an absolute 5 ms here is not "200 fps on a phone".

## What changed (the measurable part)

- Graphics now has **Auto** (default), Low, Medium (= the old BALANCED), High, applied live and remembered.
- **Desktop Auto is exactly the old BALANCED** (table below). Nothing adapts on a desktop.
- **Phone Auto** starts at pixel ratio about 1.0 (not 1.5), shadow map 512 refreshed every 4th frame (was 1024 every 2nd), antialiasing off, half the rain and dust, then adapts the canvas buffer
  from measured frame time (hysteresis, cooldowns, see `quality-controller.js`).
- One `requestAnimationFrame` loop (the camera tick and the Bhoot Vision update run inside the renderer's loop).
- No DOM write when a value did not change (object tags, Bhoot Vision overlay), glow and ring steps quantised.
- Hidden tab: the render loop is cancelled and the audio context is suspended; both resume when shown.

## Desktop is unchanged (1920x1080, dpr 1)

| Setting (sceneReport, taken at the start of play) | desktop before | desktop after | mobile 4x before | mobile 4x after (start) |
| --- | --- | --- | --- | --- |
| preset | BALANCED | BALANCED | BALANCED | BALANCED |
| qualityMode | (none) | AUTO | (none) | AUTO |
| pixelRatio | 1 | 1 | 1.5 | 1.05 |
| pixelRatioCap | 1.5 | 1.5 | 1.5 | 1.5 |
| resolutionScale | (none) | 1 | (none) | 0.7 |
| drawing buffer (px) | 1920x1080 | 1920x1080 | 618x1372 | 432x960 |
| antialias on the context | True | True | True | False |
| shadow map sizes | [[1024,1024]] | [[1024,1024]] | [[1024,1024]] | [[512,512]] |
| shadow refresh every N frames | 2 | 2 | 2 | 4 |
| dust motes / rain streaks | 90 / 220 | 90 / 220 | 90 / 220 | 45 / 110 |
| lights casting shadows | lamp | lamp | lamp | lamp |

Every desktop value that defines the look is identical: preset, pixel ratio and cap, buffer, antialiasing, the lamp's 1024 shadow map and its refresh cadence, the particle counts,
the light list. At devicePixelRatio 2 the desktop Auto buffer is 2880x1620 (ratio 1.5, the BALANCED cap), as before (`check_quality.mjs`). The extra `qualityMode`,
`resolutionScale`, `drawingBufferSize` and `adaptation` fields in `sceneReport` are new. The first-frame and ENTER times are within run-to-run noise
(desktop first frame 1047 ms after vs 1006 before; mobile 4x 2821 vs 2566). The new module adds 23,759 bytes uncompressed
(3,093,133 to 3,116,892 bytes total on the local server).

### desktop before → after (frame time is expected to stay the same)

Frame time is unchanged within noise: +0 to +0.2 ms (0-3%). The three before runs differ from each other by 0.1 ms in these windows; the two earlier after runs gave 6.9 and 7.7 ms in idle reception
(the second with a higher CPU-probe reading, 5.8 vs 4.7 ms, so a busier machine). A small real cost of 0.1-0.2 ms cannot be excluded or confirmed from three before runs and one after run.

| Window | p50 ms before → after | p95 ms before → after | FPS before → after | rAF/frame | DOM mutations/s before → after | draw calls (mean) before → after |
| --- | --- | --- | --- | --- | --- | --- |
| Title screen, camera dolly | 6.6 → 6.6 (+0%) | 8.1 → 8.2 | 157.5 → 155.8 | 2 → 1 | 0 → 0 | 166 → 166 |
| Idle reception (after ENTER) | 6.7 → 6.9 (+3%) | 8.3 → 8.9 | 149.9 → 145.4 | 2 → 1 | 154.3 → 4.4 | 165.3 → 164.7 |
| Apparition | 5.5 → 5.6 (+2%) | 6.3 → 6.7 | 183 → 179.1 | 2 → 1 | 1106.5 → 8.7 | 119 → 119 |
| Bhoot Vision | 7.6 → 7.7 (+1%) | 8.8 → 9.3 | 130.7 → 129.1 | 3 → 1 | 1811.6 → 268.9 | 201 → 201 |
| Dawn (CASE_COMPLETE) | 7.5 → 7.7 (+3%) | 8.8 → 9.2 | 133 → 128.9 | 2 → 1 | 2135.8 → 8.5 | 227 → 227 |

## Emulated phone (412x915, dpr 2.625, CPU 4x)

Auto starts at resolutionScale 0.7 (pixel ratio 1.05, buffer 432x960). Because this
emulated device is fast (median 3-5 ms per frame), the controller correctly climbs back to the maximum (scale 1.0 = ratio 1.5, the capable-device cap) after about 6 s per step, so
from the idle-reception window on the buffer is again 618x1372, **the same as before**. The gains below therefore come from the shadow map (512, every 4th frame), half the particles,
one rAF loop and fewer DOM writes, not from a smaller buffer. On a slower real device the controller would hold or lower the scale; that behaviour was only exercised by the unit tests and by the
loaded-machine sanity run noted below.

| Window | p50 ms before → after | p95 ms before → after | FPS before → after | rAF/frame | DOM mutations/s before → after | draw calls (mean) before → after |
| --- | --- | --- | --- | --- | --- | --- |
| Title screen, camera dolly | 4.7 → 3.4 (-28%) | 6.2 → 5 | 211 → 288 | 2 → 1 | 0 → 0.2 | 123 → 101 |
| Idle reception (after ENTER) | 5.9 → 4.7 (-20%) | 7.3 → 6.2 | 169 → 208.8 | 2 → 1 | 173.5 → 5 | 163.2 → 151.8 |
| Apparition | 6 → 5.1 (-15%) | 8.1 → 6.9 | 162.1 → 193.7 | 2 → 1 | 981.4 → 8.7 | 172 → 172 |
| Bhoot Vision | 9.3 → 7.3 (-22%) | 10.6 → 8.6 | 107.3 → 137.1 | 3 → 1 | 1471.9 → 267 | 203 → 203 |
| Dawn (CASE_COMPLETE) | 6.9 → 5.7 (-17%) | 8 → 6.5 | 144.1 → 177.9 | 2 → 1 | 2314.1 → 8.5 | 220 → 220 |

Resolution scale and buffer during the run (from `sceneReport`):

| Window | resolutionScale | pixelRatio | buffer (px) |
| --- | --- | --- | --- |
| Title screen, camera dolly | 0.8 | 1.2 | 494x1098 |
| Idle reception (after ENTER) | 1 | 1.5 | 618x1372 |
| Apparition | 1 | 1.5 | 618x1372 |
| Bhoot Vision | 1 | 1.5 | 618x1372 |
| Dawn (CASE_COMPLETE) | 1 | 1.5 | 618x1372 |

Adaptation log at the end of the run (ring buffer exposed in `sceneReport.adaptation.log`, qa only; `reset:ready` = start-up frames ignored):

| t (ms) | decision | scale | tier | median frame ms |
| --- | --- | --- | --- | --- |
| 4196 | reset:ready | 0.7 | 0 | n/a |
| 10534 | scale-up | 0.8 | 0 | 3.3 |
| 16692 | scale-up | 0.9 | 0 | 5.2 |
| 22915 | scale-up | 1 | 0 | 5.1 |

Steps up came 6.2-6.3 s apart (one step per 6 s of calm, never faster than the 5 s cooldown) and no step down happened.

Draw calls per render on the phone configuration, reception: before 107-195 (mean 163.2), after 107-195 (mean 151.8): the shadow pass now runs every 4th frame instead of every 2nd.

### Explicit Low on the emulated phone (before → after; single runs)

| Window | p50 before → after | p95 before → after | DOM mutations/s before → after |
| --- | --- | --- | --- |
| Title screen, camera dolly | 2.7 → 2.6 | 3.7 → 3.6 | 0 → 0 |
| Idle reception (after ENTER) | 4 → 3.5 | 5.3 → 4.6 | 254.1 → 4.5 |
| Apparition | 3.5 → 2.9 | 5.5 → 4.4 | 1672 → 8.7 |
| Bhoot Vision | 6 → 4.9 | 7.2 → 6.1 | 1904.6 → 233.8 |
| Dawn (CASE_COMPLETE) | 4.4 → 3.8 | 6.2 → 4.7 | 3558.2 → 8.5 |

Low's own settings are unchanged (same preset values). The gain comes from changes that apply in every mode (one frame loop, fewer DOM writes, the camera pose skipped when it did not move); how much each contributes was not isolated.

## Adaptation under load (what the controller did when frames were slow)

During development one run happened while macOS was running a two-core background job. In that run an earlier build of the change (before the last Bhoot Vision tweaks) measured 25-45 ms frames, stepped the scale 0.7 to 0.6, then dropped the tier to
mobile-low (no shadow map, 88 rain streaks, no dust) about 5 s later, logged `floor`, and the story still reached CASE_COMPLETE with the apparition, Bhoot Vision and dawn all playing.
That run was not kept as a measurement (the machine was not in a controlled state); it is mentioned only because it exercised the step-down path in a real browser. The same logic is covered
deterministically by `bhoottrace/tests_js/quality-controller.test.mjs`.

## Tests

- `node --test 'bhoottrace/tests_js/*.test.mjs'`: 391 tests, 391 pass (376 existing + 15 new in `quality-controller.test.mjs`).
- `cd bhoottrace && ../.venv/bin/python -m unittest discover -s tests`: 74 tests, OK.
- `.venv/bin/python guestbook.py --verify --rounds 5`: passes.
- `node bhoottrace/browser_check/check_scene_3d.mjs`: 90 checks passed, 1 skipped (the optional un-skipped wall-clock run). One assertion changed: the Graphics select now lists AUTO, LOW, BALANCED, HIGH with AUTO selected (was LOW, BALANCED, HIGH).
- `node bhoottrace/browser_check/check_quality.mjs` (new): 16 checks passed.

## Still unverifiable without a physical phone

- Real frame rate, jank and thermal behaviour of the Motorola Edge 50 Fusion on Android Chrome; whether the Auto start values (ratio about 1.0, 512 shadow, 4th-frame refresh) are the right ones there.
- Whether Auto detects the phone as mobile (`pointer: coarse`, `userAgentData.mobile`): emulated here, expected on Android Chrome.
- GPU-bound cost of pixel count and of the shadow pass on Adreno/Mali (here: M1; SwiftShader only showed the ordering).
- Touch latency, memory pressure, battery saver (a 30 fps cap would read as "slow" to the controller: median 33.3 ms is above the 33 ms threshold).
- Wrong aspect ratio and poor layout reports: CSS/layout work, not part of this pass.


Raw data: `docs/qa/data/A3.json` (desktop, mobile4x, mobile4x-low), plus the `B*` files named in `mobile-perf-before.md`.
