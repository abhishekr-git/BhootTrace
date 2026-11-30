# BhootTrace 1.0 — The Midnight Guestbook

## The decision

Keep the Kerala guesthouse, the brass bell and the carbon paper. Give the player one job. After a check-in goes silent, find a rule that gives every real stay exactly one key.

Last year's Costume Contest winner, *Seance*, made learning folklore feel like opening a haunted book. Third-place *SpookBnB* turned an ordinary dark-mode switch into a way inside its escape room. BhootTrace earns its own place when the player has a good reason to pull up the carbon copy. It is the only thing on the desk that can tell them whether their signature reached the book. [Seance](https://devpost.com/software/seance) · [SpookBnB](https://devpost.com/software/spookbnb-when-dark-mode-gets-truly-dark)

## Try the rehearsal

The companion PDF is a branching paper playtest. Tap the choices or turn to the page number shown on each button. It uses a fixed guest called Anu so a classmate can try it on a phone.

The Python rehearsal makes a fresh guestbook for each run. Unzip this kit, open its folder in Kiro and open a terminal in that folder. Start the mystery with Python 3.

```sh
python guestbook.py
```

On laptops where the Python command is named `python3`, use that command. The following command repeats the engineering checks.

```sh
python guestbook.py --verify --rounds 30
```

Only the Python standard library is needed. The program starts an HTTP server on your laptop's loopback interface. It sends real requests, writes to temporary SQLite storage and reads the evidence through a separate read-only connection. The temporary guestbook closes and is removed on exit. Each comparison opens a fresh page so a replay cannot silently erase an earlier outcome.

This design rehearsal was prepared outside Kiro. Use it to define and check the behavior of the browser entry you build in Kiro. Document the Kiro work you actually do and record that version for Devpost.

## What the player does

| Beat | Experience | Detail to get right in the web build |
|---|---|---|
| Arrival | On Halloween night the last ferry has gone. The player signs for room seven. The bell stays silent. | The desk says **No confirmation**. Let the player inspect the book immediately or sign a fresh slip for the same stay. Both choices advance. |
| The double | A player who signs afresh gets two keys with their own name. Their voice answers from behind the upstairs door. A player who inspects first sees their single signature already drying. | Both paths use actual stored records. Make the handwriting readable. Caption the voice and make lifting the carbon sheet work with one tap or the keyboard. |
| Two silences | The clerk opens two versions of the same night. Each guest handed over K-07, each saw the identical message. The player chooses a single action for both histories before the carbon sheets open. | Shuffle which page lost the request before the write. Hold layout, wording and timing consistent across both histories so the player must reason from the evidence. |
| The return | Tomorrow the same guest wants a second genuine stay. They choose whether to reuse yesterday's slip or take a fresh one. | The two legitimate entries can look remarkably like the original haunting. The difference is whether the guest intended one stay or two. This catches a tempting but incorrect solution of removing matching names. |

The paper playtest gives Anu the line “If you’re Anu, who checked me in?” For a browser version that accepts any name, record one whisper in your own voice: “If you’re down there, who checked me in?” Put the player’s name on both key tags. Caption the whisper at the door. Let the silence sit for a beat before the second key appears. Test how soon the player starts touching the evidence.

## The rule behind the ghost

A number belongs to one intended stay. Every attempt for that stay uses the same number. A genuinely new stay gets a new number, even under the same name. The database enforces uniqueness per playthrough and slip number under concurrent requests. Keep the slip number, saved entry ID and time on the carbon sheet. Use a new page for a deliberate replay. This mirrors the use of caller-supplied request identifiers in idempotent APIs. [AWS Builders’ Library](https://aws.amazon.com/builders-library/making-retries-safe-with-idempotent-APIs/)

| Case | At the moment the desk falls silent | What the rehearsal checks |
|---|---:|---|
| Connection closes before writing | 0 saved entries | Reuse K-07 and exactly one entry is created. |
| Connection closes after committing the write | 1 saved entry | Reuse K-07 and the same receipt and entry are returned. |
| Same intended stay, fresh slip issued after the write | 1 saved entry | Two entries now exist. The double is visible in the independent read. |
| Ten concurrent retries using the original slip | 0 or 1, depending on the fault | All ten responses carry the same saved receipt ID. Independent inspection finds exactly one entry. |
| Same person, two genuine stays | A completed first stay | A new slip creates a second legitimate entry. |
| Same slip, different guest details | A completed first stay | The server replies with HTTP 409 and preserves the original records. |

The local run passed 30 rounds of ten concurrent retries, alternating between the two fault points. All 12 combinations of the terminal story choices reached the ending. The paper version was checked for navigation. A human playtest and a deployed Kiro-built browser version remain necessary evidence for their respective judging claims.

## First prompt for Kiro IDE

Start a feature spec in your own project and paste the following text. The first milestone is deliberately small enough to finish during an exam week.

> Build the first playable minute of BhootTrace 1.0, a Halloween debugging mystery for beginners set at a Kerala guesthouse. I am a beginner with about two hours today. Write the acceptance criteria and give me one runnable milestone. I want one mobile-friendly screen with a name, a check-in button and a carbon-copy reveal. When the desk saves a check-in but the guest receives no confirmation, inspecting the carbon sheet must show the saved entry through a separate database read. Signing a fresh slip for that same stay should reveal a second entry. Let the user inspect first or sign again. Make the clues understandable with the sound off. Use the simplest persistent setup for this project. Show me how to run this slice in Kiro and check it using my own name. Leave the two-history challenge for the next milestone.

Once that first minute works, add the second failure point and the protected retry. Create a spec for “one slip, one intended stay.” Configure a Kiro hook to run your retry and return-visit tests after edits to the relevant booking code. Keep a brief record of one real decision the spec or tests changed. One observed correction makes a better demo than a list of Kiro features. [Kiro specs](https://kiro.dev/docs/specs/) · [Kiro hooks](https://kiro.dev/docs/hooks/)

## How five classmates can test the idea

Recruit five people who have not seen the trick. Test them one at a time. Give each person the paper version or, when ready, the browser version. Record which version they played and keep the sets of results separate.

1. **Before play**, ask, “You’re building a canteen booking app. A student reserves lunch and the confirmation never arrives. What might have happened, and what should your app do if it tries again?” Write down the answer without feedback.
2. **During play**, say, “Try to leave one key for every real stay.” Time how long it takes them to inspect a carbon sheet. Record the first rule they choose in the two-history scene and whether they need a hint.
3. **After play**, ask, “A college-fest ticket request gets no reply. What outcomes are still possible? How can the app retry without losing the booking or making a second one? What changes if the same student wants another ticket?” Let them use everyday words.

Give one point if the player says that both a save and no save are possible. Give another if they say the same booking should keep its reference when retried. Compare these two points before and after play. After play, also record whether the player says a new intended booking should have its own reference. Keep the same scoring rule for everyone.

| Anonymous player | Version | Before /2 | After /2 | New booking /1 | Time to inspect | First rule chosen / observed friction |
|---|---|---:|---:|---:|---:|---|
| 1 | | | | | | |
| 2 | | | | | | |
| 3 | | | | | | |
| 4 | | | | | | |
| 5 | | | | | | |

My internal polish target is four of five players explaining both possible outcomes and a safe retry without coaching. If several say “a timeout always means it saved,” let them encounter the blank page earlier. If several miss the carbon sheet, enlarge its folded corner and label the action “Lift carbon copy.” Report the actual counts and the change you made, and describe the results as a five-person pilot.

## A 90-second demo

| Time | What to show |
|---|---|
| 0–12 s | Sign a name live. The desk falls silent. Sign again, and let two tagged keys slide into view. Open on the house, with narration beginning at the decision. |
| 12–27 s | Lift the carbon paper. Point out the first saved entry and its time. The judge can see why the second signature appeared. |
| 27–50 s | Put the two identical “No confirmation” messages side by side. Choose one slip rule for both. Open both carbon copies and show the two different starting states. |
| 50–63 s | Ten retries return one entry. Tomorrow’s genuine return creates another. Keep the saved entry IDs legible on a phone. |
| 63–80 s | Show the actual Kiro spec and hook result from your web project. Explain the precise project decision they helped you make. |
| 80–90 s | Name the audience and give the real playtest result, or simply invite the judge to try their own name if no pilot has taken place. |

## Prize strategy and time budget

The best-matched cash target is **Best Student Project in Costume Contest**. It awards $1,500 plus a one-year Kiro Pro Max subscription. All team members must satisfy the student requirements. Include LinkedIn profile, student email, school, degree and year in the submission form. The entry can also compete for the main Costume Contest award. For Best Demo, the rules require a top-decile overall eligible score as well as the strongest eligible presentation score. [Official judging and prize rules](https://kiroween.devpost.com/rules)

For a broader chance of any award, use the evidence from the build to write “The night our check-in succeeded and nobody heard the bell.” Publish on a third-party blog during the submission period, mention Kiroween Hackathon 2026 and include the post URL in Devpost. Up to 100 of the highest-scoring qualifying *submissions* earn 2,000 Kiro credits each. A good article alone cannot establish a cash-prize probability. [Competition page](https://kiroween.devpost.com/)

**What would 20% mean?** This year's table lists 15 cash award slots across all tracks. Last year's gallery lists 747 projects. If this year's eligible field happened to have the same size, at most about 2% of projects could take a cash prize because some winners can receive multiple awards. This is an illustration of field-wide scarcity. An individual project's chances depend on its eligible tracks, the competition and the finished submission. For the blog award, 100 places among 500 qualifying entries would cover 20% of that pool. The number of qualifying entries is unknown. The available evidence supports aiming for a competitive student entry and a qualifying blog post while keeping 20% as a goal. [2025 gallery](https://kiroween-2025.devpost.com/project-gallery) · [2026 prize table and selection rules](https://kiroween.devpost.com/rules)

| Two-hour session | Done when |
|---|---|
| Nov 29 | The first minute runs in Kiro. One real write survives a lost reply. |
| Nov 30 | Both silent histories run on separate pages. Protected retries and genuine return visits pass the tests. |
| Dec 1 | The browser build is reachable from a second device. Every visible clue comes from the visitor’s own records. |
| Dec 2 | The house works on a phone, with keyboard access and sound off. Gather the short, individual playtests. |
| Dec 3 | Fix the biggest observed problem. Record the video and write the blog post from the actual build. |
| Dec 4 | Test a fresh visit, the public app, GitHub license and root `/.kiro` directory, public YouTube demo under three minutes, and student details. Submit with time to spare. |

The listed deadline is **Saturday, December 5 at 3:30 a.m. IST**. An earlier personal cutoff on Friday, December 4 leaves time for an upload or hosting problem. [Devpost deadline and submission requirements](https://kiroween.devpost.com/)
