---
inclusion: fileMatch
fileMatchPattern: 'bhoottrace/static/**'
---
# Frontend: 3D, audio, accessibility, performance, assets

Hook: Story director tests on save. Browser check (`check_scene_3d.mjs`) runs manually at milestones.

## 3D realism floor (Requirement 60, Table 10; §13–14, §16)
- Real proportions: desk top about 1.0 m high, open guestbook about 30 × 22 cm, bell about 9 cm wide (±15%).
- Every hero object needs a textured material: colour plus a roughness or normal map. No flat untextured colours. Add contact shadow or AO under each one.
- Use ACES or AgX tone mapping with sRGB output. At BALANCED the oil lamp casts shadows. The opening view shows three depth layers.
- Lighting states (Req 29): A unknown (warm lamp, cold moonlight), B haunting (cooler, more contrast), C restoration (warm dawn). Every light needs a visible or story-given source.

## Performance presets (Req 38, 39; §29)
- Pixel ratio cap: LOW 1.0, BALANCED 1.5, HIGH 2.0. Shadow-casting lights: 0 / 1 / 2. Use instanced particles.
- Dispose of geometry, materials and textures on replay. Pause rendering when the tab is hidden. Handle WebGL context loss (Req 41.4).
- Loading (Req 38, 62.2): the HTML title appears in about 1 s, the first 3D frame in about 3 s and ENTER is ready in 5–10 s. 20 s is only the recovery boundary. Never show a blank screen.
- `GET /api/health` is sent within 1 s of load. Check-in is enabled only after a real 200. The connection status must look different from the story's bell-line failure (Req 62.4, 62.8–62.10).

## Audio (Req 36, 37; §17–18)
- Procedural Web Audio by default, extending `sound.js`. Sound starts only after a gesture.
- Buses: dialogue > sfx > ambience > tension. Duck ambience and sfx by at least 6 dB under dialogue. The Intentional_Silence is at least 12 dB down for at least 1.5 s.
- Voice files are MP3 or M4A (no Ogg-only) with a runtime telephone band-pass of about 300–3,400 Hz. Missing files fall back to subtitles plus a wordless placeholder bed of the same duration.
- Muffled bell for the unsafe retry's reply (Req 15.6). Clear bell only after the dual gate passes (Req 20.7–20.11, Property 19).

## Accessibility (Req 40; §30)
- Every canvas interaction has an HTML button with a meaningful name. Keyboard and touch both work, and pointer lock is never needed.
- Subtitles are always on. Every outcome is also shown in text, never only by colour or sound.
- Reduced motion turns transitions into cuts or fades of 0.3 s or less. No rapid flashing. Touch targets are at least 44 px.
- The non-WebGL fallback is clearly labelled and never called 3D (Req 41).

## Assets and licensing (Req 45; §31)
- Procedural first. At most 6 external asset sets and at most 8 MB total, CC0 preferred (Poly Haven, ambientCG). The procedural version shows until a file loads or if it fails (Req 60, 43.5).
- Record every asset in the manifest (design §10): name, purpose, source URL, author, licence, local path and modifications. Mark it "to obtain" until the file is actually in `static/assets/`.
- No ripped or unlicensed models, textures, music or sounds. Do not imitate recognisable film or game scores.
