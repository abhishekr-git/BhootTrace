# Mobile performance, baseline (before the adaptive-graphics change)

> **EMULATED on a desktop GPU with CPU throttle. This is NOT a physical phone.**
> Nothing here is a measurement of a Motorola Edge 50 Fusion or of any phone. It shows where this code spends its time on an
> Apple M1 (ANGLE Metal) with Chrome's device emulation, a 4x CPU throttle and touch emulation. Absolute numbers on a real
> Adreno/Mali GPU and a real mobile CPU will differ, and the GPU-side cost of pixels and shadows is not visible here.

Pass 1 of 3 (diagnose + adaptive graphics). Code measured: the repository at the commit before this change (`git archive HEAD`),
served from a pristine copy so the working tree could change while measuring.

## How it was measured

- Tool: `bhoottrace/browser_check/measure_perf.mjs` (new, diagnostic only) on the existing CDP harness, headless Chrome (new
  headless), GPU `ANGLE (Apple, ANGLE Metal Renderer: Apple M1)`, WebGL2. Chrome flags `--disable-gpu-vsync
  --disable-frame-rate-limit` so frame time is the real cost, not the 16.7 ms vsync tick. Node `v22`, one throwaway Desk_Server per run, never port 8000.
- Configurations: **desktop** = 1920x1080, dpr 1, no throttle. **mobile 4x** = `Emulation.setDeviceMetricsOverride` 412x915, dpr 2.625,
  `mobile: true`, touch emulation on, Android Chrome user agent, `Emulation.setCPUThrottlingRate` 4.
- The page is opened with `?qa=1`. The story is driven through the Accessible_Layer buttons (branch 4A, skipping where allowed) and
  each window is sampled while the story sits in that state: idle title screen (opening dolly), idle reception right after ENTER,
  APPARITION_MANIFESTED, REALITY_REVEAL (Bhoot Vision) and CASE_COMPLETE (dawn). Windows are 8-10 s (title 10 s).
- Frame time = difference between consecutive `requestAnimationFrame` timestamps (a wrapper installed before any page script runs).
  `render() CPU ms` = wall time inside `WebGLRenderer.render` on the main thread (it includes the time the main thread waits on the GPU process).
  `rAF callbacks per frame` = number of `requestAnimationFrame` calls per frame (2 = two loops). DOM mutations come from one `MutationObserver` on the whole document.
- Three runs of the pristine code were taken alternating with runs of the changed code (so background load on the Mac hit both). Values below are the
  median of the three. A macOS background job (`mediaanalysisd`) was using about two cores during part of the session; run-to-run spread is quoted where it matters.
  An earlier standalone baseline run overlapped that job and is not used.
- CPU throttle check: the same 4e6-iteration JS loop took 4.6 ms unthrottled and 21.2 ms under the 4x throttle (4.6x); the throttle works for JavaScript. It does **not** slow the GPU process.

## Device and renderer facts

|  | desktop 1920x1080 | mobile 412x915, dpr 2.625, CPU 4x |
| --- | --- | --- |
| devicePixelRatio | 1 | 2.625 |
| pointer: coarse / hover: none / maxTouchPoints | False / False / 0 | True / True / 5 |
| hardwareConcurrency (the emulated phone reports the host core count) | 8 | 8 |
| CPU probe, 4e6 sqrt loop (ms) | 4.6 | 21.2 |
| Graphics preset (`sceneReport.preset`) | BALANCED | BALANCED |
| Effective pixel ratio (`renderer.getPixelRatio()`) | 1 | 1.5 |
| Pixel ratio cap of the preset | 1.5 | 1.5 |
| Drawing buffer (px) / pixels | 1920 x 1080 / 2,073,600 | 618 x 1372 / 847,896 |
| Canvas CSS size (px) | 1920 x 1080 | 412 x 915 |
| MSAA antialias on the context | True | True |
| Shadow-casting lights and map size | lamp 1024x1024 | lamp 1024x1024 |
| Shadow map refresh | every 2nd frame, or when something moved (`shadowMap.autoUpdate=false`) | every 2nd frame, or when something moved (`shadowMap.autoUpdate=false`) |
| Lights (type) | lamp (PointLight), window (SpotLight), lantern (PointLight), mirror (PointLight), hemisphere (HemisphereLight) | lamp (PointLight), window (SpotLight), lantern (PointLight), mirror (PointLight), hemisphere (HemisphereLight) |
| Dust motes / rain streaks | 90 / 220 | 90 / 220 |
| Apparition particles (`effects.js`) | 40 wisps + 22 mist (+140 in the exorcism burst); read from source | 40 wisps + 22 mist (+140 in the exorcism burst); read from source |
| Post-processing | none (no EffectComposer; `renderer.render` straight to the canvas) | none (no EffectComposer; `renderer.render` straight to the canvas) |
| Visible transparent objects in the opening view | 72 | 72 |
| Geometries / textures / shader programs in memory | 119 / 64 / 22 | 103 / 56 / 19 |

## Frame time and cost per window

### desktop 1920x1080 (before)

| Window | p50 ms | p95 ms | FPS (uncapped) | rAF callbacks per frame | render() CPU ms | JS ms per frame | draw calls per render (mean) | DOM mutations / s |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Title screen, camera dolly | 6.6 | 8.1 | 157.5 | 2 | 6 | 6 | 166 | 0 |
| Idle reception (after ENTER) | 6.7 | 8.3 | 149.9 | 2 | 6.1 | 6.3 | 165.3 | 154.3 |
| Apparition | 5.5 | 6.3 | 183 | 2 | 4.8 | 5 | 119 | 1106.5 |
| Bhoot Vision | 7.6 | 8.8 | 130.7 | 3 | 6.5 | 7 | 201 | 1811.6 |
| Dawn (CASE_COMPLETE) | 7.5 | 8.8 | 133 | 2 | 6.8 | 7 | 227 | 2135.8 |

### mobile 412x915, dpr 2.625, CPU 4x (before)

| Window | p50 ms | p95 ms | FPS (uncapped) | rAF callbacks per frame | render() CPU ms | JS ms per frame | draw calls per render (mean) | DOM mutations / s |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Title screen, camera dolly | 4.7 | 6.2 | 211 | 2 | 3.6 | 3.8 | 123 | 0 |
| Idle reception (after ENTER) | 5.9 | 7.3 | 169 | 2 | 4 | 4.8 | 163.2 | 173.5 |
| Apparition | 6 | 8.1 | 162.1 | 2 | 3.9 | 4.9 | 172 | 981.4 |
| Bhoot Vision | 9.3 | 10.6 | 107.3 | 3 | 4.6 | 7.2 | 203 | 1471.9 |
| Dawn (CASE_COMPLETE) | 6.9 | 8 | 144.1 | 2 | 4.8 | 5.8 | 220 | 2314.1 |

Run-to-run spread of the median frame time across the three runs, mobile 4x: title 4.4-4.8, reception 5.7-5.9,
apparition 6-6.1, Bhoot Vision 9.2-9.3, dawn 6.7-6.9 ms.
Draw calls per render (min-max over the window): reception 107-195, apparition 172-172, Bhoot Vision 203-203, dawn 220-220.
The low end of the reception range is a frame without a shadow pass; the high end is a frame with one.

Explicit **Low** on the same emulated phone, old code (stored `graphics: LOW`, single run `B4`): p50 2.7 ms title, 4 reception,
3.5 apparition, 6 Bhoot Vision, 4.4 dawn; 1.0 pixel ratio, no shadow map, 78-126 draw calls.

## Where the time goes: one-step-at-a-time ablations (diagnostic, live toggles on the old code)

Each row switches one more thing off on the live renderer and measures 6 s of the opening view (two independent runs, alternating with other work, agree within 0.1 ms).

| Step (cumulative, mobile 412x915, dpr 2.625, CPU 4x, idle title screen) | p50 ms run 1 / run 2 | p95 ms | FPS | render() CPU ms | draw calls per render (min-max) |
| --- | --- | --- | --- | --- | --- |
| baseline | 4.2 / 4.2 | 5.5 / 5.6 | 233.7 / 238.6 | 3.1 / 3 | 78-166 |
| shadows off (lamp.castShadow=false) | 3.2 / 3.2 | 4.6 / 4.2 | 311.6 / 308.8 | 2.2 / 2.2 | 75-75 |
| + pixelRatio 1.0 | 2.8 / 2.8 | 3.7 / 3.8 | 357.5 / 359.6 | 1.9 / 1.8 | 75-75 |
| + atmosphere hidden | 2.6 / 2.7 | 3.7 / 3.6 | 373.3 / 370.3 | 1.8 / 1.8 | 73-73 |

Reading: on this GPU, with this scene, the lamp's shadow pass is the largest single item (about 1.0 ms of 4.2 ms, 24%). It adds 88 draw calls on every
shadow frame (78 without, 166 with). Lowering the buffer from 618x1372 (ratio 1.5) to 412x915 (ratio 1.0) saves about 0.4 ms (13%) even on a fast GPU, so
pixel count matters; on a mobile GPU it will matter more, but that is not measurable here. Rain and dust hardly show in the second pair of runs (0.1-0.2 ms).
(A first, noisier run on a loaded machine had shown 0.9 ms for the atmosphere; it was not reproduced and is not used.)

Software-rasteriser check (SwiftShader, a deliberately weak "GPU" where fill and shadow passes dominate; **not representative of any phone**, one run, noisy):

| Step (software rasteriser, SwiftShader, 618x1372 buffer) | frames in 8 s | render() CPU ms (mean) |
| --- | --- | --- |
| baseline | 12 | 667.4 |
| shadows off (lamp.castShadow=false) | 62 | 130.5 |
| + pixelRatio 1.0 | 22 | 340.1 |
| + atmosphere hidden | 23 | 355.1 |

It only confirms the ordering: shadows are by far the largest cost when the GPU is the limit. The pixel-ratio row is not reliable.

## Load and backend

- Initial load, local server (no compression): 29 resources, 3,093,133 bytes, of which Three.js 2,133,699 and app code 959,419.
  First 3D frame: desktop 1006 ms (985-1057), mobile 4x 2566 ms (2429-2711) (JavaScript and texture generation run on the throttled main thread).
  ENTER enabled: desktop 1147 ms, mobile 4x 2871 ms.
- The deployed host serves the same files brotli-compressed (`content-encoding: br`; `three.core.js` was 298,293 bytes on the wire) with `cache-control: public, max-age=0`. Not measured from a phone.
- Backend request times seen by the page on loopback during a full playthrough (16 requests): 3.8 to 34.8 ms (median 8.1 ms). That is server time plus almost no network.
- From this Mac to the deployed service (curl, five tries): `POST /api/scenarios` 200 in about 1.0 s once; `GET /api/health` on the public host answered 404 text/plain in 0.48-1.22 s
  (TTFB), TCP connect 22-106 ms. Frame time during those waits is unaffected: the render loop keeps drawing at 5-9 ms per frame while a request is pending, so a slow reply is network or server
  latency (including Render free-tier wake-up), not render lag. A phone on mobile data will add its own round-trip time; not measured.

## What was actually evidenced as a cause

| Suspected cause | Evidence in this baseline | Verdict |
|---|---|---|
| DPR 2.6 buffer at full cap | **No.** `PIXEL_RATIO_CAP.BALANCED` is 1.5, so the phone buffer was already 618x1372 (848,000 px, 0.41 of the desktop's 2,073,600), never 2.6. | Not the cause as stated. Ratio 1.5 to 1.0 still saves 13% of frame time here, more on a weaker GPU (unverified). |
| Shadow map | **Yes.** Lamp point-light shadow: draw calls 78 to 166 on a shadow frame; switching it off cut p50 4.2 to 3.2 ms (-24%), SwiftShader frames 5x cheaper. It re-renders the room every 2nd frame even when nothing moved. | Largest measured cost. |
| Antialiasing (MSAA) | Context has `antialias: true` at BALANCED. Cannot be toggled on a live context, so it was **not isolated**. | Not evidenced (not measured). |
| Particle fill rate (rain, dust, apparition) | Rain+dust cost 0.1-0.2 ms in the clean runs. The apparition window costs about the same as idle reception (p50 6.0 vs 5.9 ms on the phone configuration) with 62 additive points on screen. | Not evidenced as a cause. |
| DOM updates per frame | **Yes.** 170-180 mutations/s idle, about 980/s at the apparition, 1,470/s in Bhoot Vision, 2,310/s at dawn (all `hidden` attribute writes by the object-tag layer, plus overlay style writes in Bhoot Vision). Each forces style recalculation. Main-thread cost not isolated; the only long task recorded (one of about 205 ms, desktop idle-reception window, in all six runs) is the one-off cost of wiring the story right after ENTER, not a per-frame effect. | Real waste, cost not isolated. |
| Duplicate rAF loops | **Yes.** 2.0 rAF callbacks per frame (bootstrap camera tick + renderer loop), 3.0 in Bhoot Vision. | Real, small by itself. |
| Per-frame allocations | Code reading found a fresh array literal inside the dust loop (per particle, per frame) and per-frame style strings; no GC pause or per-frame long task was observed; JS outside `render()` is 0-0.5 ms per frame on desktop and 0.2-1.1 ms on the phone configuration (2.6 ms in Bhoot Vision). | Present but not evidenced as a cause. |
| Draw calls / triangles | 78-227 draw calls, up to 347k triangles per frame (shadow frames included). | A cost driver on phones (per-call driver overhead), consistent with the shadow result. |
| Network / backend | Loopback 3-35 ms (median 8 ms), deployed 0.5-1.2 s TTFB from this Mac, independent of frame time. | Not a render cause. |

## What this baseline cannot say

- Real phone frame rate, thermal throttling, GPU fill-rate, memory pressure and touch latency on the Motorola Edge 50 Fusion: not evaluated, to obtain on the device.
- Whether the "wrong aspect ratio / poor layout" reports come from CSS layout rather than rendering: not part of this pass.
- Headless Chrome with vsync off is not what a phone does (60 Hz cap, battery saver, thermal limits).


Raw data: `docs/qa/data/` (`B1`-`B3` baseline runs, `B4` explicit Low, `ABL1`/`ABL2` ablations, `before-sw-ablate` SwiftShader). Regenerate with `node bhoottrace/browser_check/measure_perf.mjs out.json desktop mobile4x` (set `STATIC_DIR` to a pristine copy of `static/` for the old code, `CHROME_ARGS="--disable-gpu-vsync --disable-frame-rate-limit"`, `SAMPLE_MS=8000`).
