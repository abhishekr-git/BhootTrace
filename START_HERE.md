# BhootTrace Design Notes: The Rule Behind the Ghost

These notes describe the original design concept for BhootTrace and the Python rehearsal that proves its core rule. The full 3D game, **The Guest Who Never Left**, is built on this foundation. For setup and gameplay, start with the [README](README.md).

## Contents

- [Concept](#concept)
- [The rule behind the ghost](#the-rule-behind-the-ghost)
- [Running the rehearsal](#running-the-rehearsal)
- [What the rehearsal verifies](#what-the-rehearsal-verifies)
- [Original design beats](#original-design-beats)
- [Playtest protocol](#playtest-protocol)
- [Demo walkthrough](#demo-walkthrough)
- [Related documents](#related-documents)

## Concept

BhootTrace is set in a haunted guesthouse on Halloween night. The brass bell, the guestbook and the carbon paper are the main objects. The player has one job: after a check-in goes silent, find the rule that gives every real stay exactly one key.

The carbon copy is the player's reason to investigate. It is the only object on the desk that can show whether their signature reached the book. Inspecting it, or deciding not to, is the central choice.

## The rule behind the ghost

> A number belongs to one intended stay.

- Every attempt for that stay uses the same number.
- A genuinely new stay gets a new number, even under the same name.
- The database enforces uniqueness per playthrough and slip number, including under concurrent requests.
- The slip number, saved entry ID and time are kept on the carbon sheet.
- A deliberate replay uses a new page, so it can never overwrite earlier evidence.

This mirrors the use of caller-supplied request identifiers in idempotent APIs. See the AWS Builders' Library article, [Making retries safe with idempotent APIs](https://aws.amazon.com/builders-library/making-retries-safe-with-idempotent-APIs/).

In the server, this rule is a `UNIQUE (page, slip)` constraint, an HTTP 409 for a reused slip with a different guest, and a single transaction around each check-in.

## Running the rehearsal

`guestbook.py` is the behaviour reference for the whole project. It builds a fresh guestbook for each run, so nothing carries over between runs.

**Requirements:** Python 3 and the standard library only.

```sh
python3 guestbook.py
```

On systems where the command is named `python`, use that instead. To repeat the engineering checks:

```sh
python3 guestbook.py --verify --rounds 30
```

How it works:

- It starts an HTTP server on the machine's loopback interface and sends real requests.
- It writes to temporary SQLite storage and reads the evidence through a separate read-only connection.
- The temporary guestbook closes and is removed on exit.
- Each comparison opens a fresh page, so a replay cannot silently erase an earlier outcome.

## What the rehearsal verifies

| Case | At the moment the desk falls silent | What the rehearsal checks |
|---|---:|---|
| Connection closes before writing | 0 saved entries | Reusing the slip creates exactly one entry. |
| Connection closes after committing the write | 1 saved entry | Reusing the slip returns the same receipt and entry. |
| Same intended stay, fresh slip issued after the write | 1 saved entry | Two entries now exist. The duplicate is visible in the independent read. |
| Ten concurrent retries using the original slip | 0 or 1, depending on the fault | All ten responses carry the same receipt. Independent inspection finds exactly one entry. |
| Same person, two genuine stays | A completed first stay | A new slip creates a second, legitimate entry. |
| Same slip, different guest details | A completed first stay | The server replies with HTTP 409 and preserves the original records. |

The "same person, two genuine stays" case matters. It looks like the haunting, but the guest meant two stays. It rules out the tempting wrong fix of deleting entries that share a name.

The before-write case is covered by `guestbook.py` only. The web server in `bhoottrace/server.py` supports the normal reply and the after-write fault, and rejects any other fault value. The backend tests in `bhoottrace/tests/` cover the after-write case, the fresh-slip duplicate, concurrent retries, distinct genuine stays and the 409 conflict.

## Original design beats

The first prototype was designed around four beats. The right-hand column shows how each one appears in the current 3D game.

| Beat | Design intent | In the 3D game |
|---|---|---|
| Arrival | The last ferry has gone. The player signs for room seven and the bell stays silent. The desk says **No confirmation**. The player can inspect the book or sign a fresh slip. Both choices advance. | Implemented. The player signs a slip and receives no confirmation, then chooses to lift the carbon paper or sign a fresh slip. |
| The double | A player who signs afresh gets two keys with their own name. A player who inspects first sees a single signature. Both paths use actual stored records. | Implemented. The second key, the second guestbook entry and the apparition come from the real duplicate record. The investigate-first branch shows the saved entry and a labelled reconstruction. |
| Two silences | The clerk opens two versions of the same night. Both show the identical message. The player chooses one slip rule for both histories before the carbon sheets open. | Not implemented. The game uses a separate reconstruction and a repaired replay instead. |
| The return | The same guest returns for a second genuine stay and chooses whether to reuse yesterday's slip. | Not implemented in the game. The behaviour is covered by the backend tests. |

Design requirements that carried over:

- Handwriting and evidence must be readable.
- Clues must be understandable with the sound off.
- Lifting the carbon sheet must work with one tap or the keyboard.
- Every visible clue must come from the visitor's own stored records.

## Playtest protocol

A short protocol for a five-person pilot. Test one person at a time, with people who have not seen the idea. Record which version each person played.

1. **Before play**, ask: "You're building a canteen booking app. A student reserves lunch and the confirmation never arrives. What might have happened, and what should your app do if it tries again?" Write down the answer without feedback.
2. **During play**, say: "Try to give every real stay exactly one key." Time how long it takes them to inspect a carbon sheet. Record the first rule they choose and whether they need a hint.
3. **After play**, ask: "A college-fest ticket request gets no reply. What outcomes are still possible? How can the app retry without losing the booking or making a second one? What changes if the same student wants another ticket?" Let them answer in everyday words.

**Scoring**, applied identically to everyone:

- 1 point if the player says that both a save and no save are possible.
- 1 point if the player says the same booking should keep its reference when retried.
- Compare these two points before and after play.
- After play, also record whether the player says a new intended booking needs its own reference (1 point).

**Target:** four of five players explain both possible outcomes and a safe retry without coaching.

**Results template.** No pilot results have been recorded yet.

| Anonymous player | Version | Before /2 | After /2 | New booking /1 | Time to inspect | First rule chosen / observed friction |
|---|---|---:|---:|---:|---:|---|
| 1 | | | | | | |
| 2 | | | | | | |
| 3 | | | | | | |
| 4 | | | | | | |
| 5 | | | | | | |

If several players say "a timeout always means it saved," let them meet the silent bell earlier. If several miss the carbon sheet, enlarge its folded corner and label the action "Lift carbon copy." Report the actual counts and the change made, and describe the results as a five-person pilot.

## Demo walkthrough

A guided run of the current game takes about 100 seconds. This order shows the whole idea clearly:

1. **Title and mission.** The title frame sets the premise. Enter the guesthouse and dismiss the mission card.
2. **The warning.** Pick up the ringing telephone and read the investigator's note.
3. **The silent bell.** Sign the registration slip. The bell does not ring and no confirmation arrives.
4. **The choice.** Either lift the carbon paper to see the saved first entry, or sign a fresh slip.
5. **The other guest.** The second key drops, footsteps approach and the apparition appears in the mirror. It is tied to a real second record.
6. **The investigation.** Point to the object that created the second guest.
7. **Bhoot Vision.** Inspect each highlighted object in turn to see the real chain: the signature was saved, its confirmation was lost, a fresh slip started a separate operation, and that created the second record.
8. **The repair.** Choose which slip to reuse, and watch the server verify the replay.
9. **The ending.** The ghost dissolves, the clear bell rings and dawn arrives.
10. **The case report.** Compare the unsafe night with the repaired replay, using the real values.

Keep the saved entry IDs legible on a phone-sized screen.

## Related documents

| Document | Contents |
|---|---|
| [README](README.md) | Setup, gameplay, architecture, API and tests |
| [`docs/MASTER_DIRECTIVE.md`](docs/MASTER_DIRECTIVE.md) | Full creative and technical vision |
| [`.kiro/specs/guest-who-never-left/`](.kiro/specs/guest-who-never-left/) | Requirements, design and task list |
| [`docs/QA_REPORT.md`](docs/QA_REPORT.md) | Test and quality-gate results |
| [`guestbook.py`](guestbook.py) | The rehearsal described above |
