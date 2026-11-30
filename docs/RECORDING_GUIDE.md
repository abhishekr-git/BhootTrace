> **Not a release dependency (owner decision, 30 Nov 2026):** BhootTrace ships with no spoken dialogue, so nothing here needs recording.
> The six lines now read as written notes; the voice path stays disabled behind `VOICE_ENABLED = false` in `audio-director.js`. Kept for history.

# Recording_Guide: the investigator's six Spoken_Lines

From design §7.2 (Requirement 36.17). Until you record, the game shows each line's Subtitle and plays a wordless Placeholder_Bed for the line's target length: filtered hiss with a murmur envelope and no words. Nothing waits for the recordings.

## The lines (read exactly this text)

| File | Line | Target | Heard through |
|---|---|---|---|
| `D-01.mp3` | If the bell stays silent, look beneath your signature. Whatever you do, remember the original slip. | 6.8 s | the telephone, after it rings |
| `D-02.mp3` | That's how the other guest found me. | 2.8 s | the telephone, after a beat |
| `D-06.mp3` | The first signature was never lost. Only its confirmation was. | 4.4 s | the lens engraving, read aloud |
| `D-07.mp3` | The second slip didn't recover the first guest. It created another. | 4.8 s | the lens, straight after D-06 |
| `D-11.mp3` | You didn't defeat a ghost. | 2.0 s | the bell's recording, after the clear bell |
| `D-12.mp3` | You stopped the system from remembering you twice. | 3.2 s | the bell's recording, after a beat |

"You" means whoever signs the register next. The lines never name the player. Do not add a name, a greeting or any other words.

## Voice and pace

- A tired, careful previous investigator, speaking low and close to the mic. Unsettled but controlled, addressing a stranger who will arrive later. Not theatrical, no horror voice.
- About 2.5 words per second. Each target includes a 0.4 s pause at the sentence break inside D-01, D-06 and D-07.
- The game adds the beat before D-02 (after D-01) and before D-12 (after D-11). Record each line as its own file and leave the beat out.
- Trim the silence at both ends. Aim for the target or slightly under it. The test accepts ±15 %, but the story moves on at the target: D-07 starts the moment D-06's target ends and fades out a longer D-06, while D-01 and D-11 have 0.4 s to spare.

## Room and microphone

- 15–25 cm from the mic, slightly off-axis (speak just past it).
- A quiet room with soft furnishings (curtains, bed, sofa). No fan, air conditioning, traffic or audible echo.
- A phone's voice-memo app is fine in such a room. Keep the phone still and listen back for hum before recording all six.

## Master and delivery files

1. Record a 48 kHz mono WAV master per line. Keep masters outside `bhoottrace/static/` so they are never served.
2. Bake in nothing: no filter, reverb, music or telephone effect. The app adds the telephone band (about 300–3,400 Hz with light saturation), the lens's glassy room and the bell mechanism at playback.
3. Loudness with free tools (Audacity):
   - Effect → Volume and Compression → Loudness Normalization: perceived loudness, −18 LUFS, "Treat mono as dual-mono" unticked.
   - Effect → Volume and Compression → Limiter: limit to −1.5 dB, which leaves margin for the −1 dBTP true-peak ceiling.
   - Optional check with ffmpeg (free): `ffmpeg -i D-01.mp3 -af ebur128=peak=true -f null -`. The summary should show `I:` near −18 LUFS (±1 LU) and a true `Peak:` at or below −1 dBFS.
4. Export each line as MP3 (mono, 48 kHz, 128 kbps) or M4A/AAC. Do not deliver Ogg, because Safari does not reliably decode it.
5. Use exactly these names, in `bhoottrace/static/assets/voice/`: `D-01.mp3`, `D-02.mp3`, `D-06.mp3`, `D-07.mp3`, `D-11.mp3`, `D-12.mp3` (or `.m4a`).

## Register them in `bhoottrace/static/assets/assets.json`

Replace `"voice": {}` with one entry per file you added. Lines without an entry keep their Placeholder_Bed.

```json
"voice": {
  "D-01": { "path": "assets/voice/D-01.mp3", "duration": 6.7, "licence": "owner recording", "author": "Your Name",
            "attribution": "Investigator voice recorded by Your Name" }
}
```

- `path` is relative to `bhoottrace/static/` and must be `assets/voice/<line id>.mp3` or `.m4a`. Any other path leaves the line silent (Subtitle only).
- `duration` is the trimmed take length in seconds (Audacity shows it as the selection length).
- `licence` and `author` appear in the in-app credits. Also move the voice row of `ASSET_MANIFEST.md` out of "Not yet in the repository" (task 14.2).

## Test

1. Run `node --test 'bhoottrace/tests_js/*.test.mjs'`. The assets.json test fails if a listed file is missing, misnamed or more than 15 % off its target.
2. Run `.venv/bin/python bhoottrace/server.py`, open http://127.0.0.1:8000/ and enter with Sound on. After the ring, D-01 should sound like a telephone line under its Subtitle, D-06/D-07 should come from the lens and D-11/D-12 from the bell after it rings clear (this needs the task 10.7 wiring).
3. A file that fails to load plays nothing and shows no error. Its Subtitle stays for the target length and the story continues.
