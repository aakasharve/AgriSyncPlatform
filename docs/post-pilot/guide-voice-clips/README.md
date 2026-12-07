# Guide voice clips for first-time farmers (PARKED, post-pilot)

**Status:** parked on 2026-12-07 by the founder. Nothing is built. Picked up only after the real-user pilot
feedback is in, and only when the founder says so. This branch is never merged to `main`.

## The idea (the founder's words, 7 Dec 2026, shortened)

Imagine a non-literate or illiterate person opens the app for the first time. What he needs to understand in the
application, the app guides him through a voice: a short audio clip for each function that says what is on the
screen, what he is supposed to do, and what kind of work it is, with a small line of text on the screen that
matches. Whenever a farmer onboards for the first time he hears the welcome voice note, and after that each task
has its own short clip.

**The founder records the clips himself and gives them to the team.** No AI voice, no text-to-speech model.

## What already exists in the app (checked in the repo on 7 Dec 2026)

- The welcome voice note is built and approved (register item E05): the founder's own recording, 2 min 18 s,
  `src/clients/mobile-web/src/pages/onboarding/welcome/assets/welcome-note.mp3` (1.1 MB), shown by
  `WelcomeStory.tsx` with the words timed to the voice (`welcomeNoteScript.ts`). It plays on a new user's first
  sign-in. This part needs no work.
- Audio playing code to reuse: the single-player pattern in `WelcomeStory.tsx`,
  `features/logs/components/voiceResult/useClipPlayback.ts`, and the schedule owner's clip player
  `features/scheduler/ownerVoice/OwnerClipPlay.tsx`.
- The phone's own spoken voice (`speechSynthesis`) is used for two small lines only (the 25-day unlock line and the
  day cards). It is NOT a base for this: many Android phones have no Marathi voice, so recorded clips are the way.

## Build estimate (my estimate on 7 Dec, not measured)

| Part | Effort |
|---|---|
| Scripts and on-screen lines, about 40 screens | 0.5 day from the team, then about 1-2 hours of the founder's review (new Marathi lines are PROPOSED words and need his approval) |
| Recording | founder: about 2-3 hours for about 40 clips of 5-12 seconds |
| The player (speaker button, caption, plays once per screen per user, replay, works offline, tests, independent review) | about 2 days |
| First onboarding plus the first voice record (about 10-12 screens) | about 2 days |
| The remaining screens (about 30) | about 4 days |
| The founder's localhost check of each part | about 1 day per part |

**First part: about 5 working days. Whole app: about 10 working days.** Forty clips add about 3 MB to the app
(the welcome note is 1.1 MB for 138 seconds).

The screen order for the first part comes from `APPROVED-SCREENS-REGISTER.md` (private repo, `_COFOUNDER`):
sign-in E01, new-phone question E06, welcome voice E05, joining a farm E02, permissions E03, farm name E04, then
Home H01-H05 and logging L01-L16.

## Rules to build in

1. A guide clip NEVER plays while the mic is recording (the mic would hear it and treat it as the farmer's words).
2. Each clip plays by itself the first time a person reaches that screen, then only when he taps the speaker
   button. A "heard" mark is kept on the phone.
3. Browsers block sound until the first tap. The installed app may allow a first clip to start by itself. This must
   be tried on a real Android phone before any promise is made.
4. The daily voice flow, its waiting screen and its result screen stay exactly as approved. A clip may sit next to a
   screen; it never changes a drawing the founder approved.
5. No clip or caption may say anything untrue to the farmer.

## Change Surface

DB: No database changes. Backend: No backend changes. Frontend: a small reusable clip player, the clip files as
app assets, one caption line per screen; a Dexie version bump only if the "heard" mark is kept in Dexie.
Cross-cutting: no secrets, no AI prompt change, no new switch decided yet.

## Before anyone builds from this

1. Read `docs/AGRISYNC-DOCTRINE.md`.
2. A plan with a Change Surface and a Founder Acceptance Gate comes before any code.
3. The screen-by-screen clip list (order, file name per screen, points to cover, about 10 seconds each) was offered
   to the founder on 7 Dec and not yet accepted. Prepare it when he says go.
