/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-redesign-real-integration-2026-10-25 — test-build repair 05 (founder 4 Dec 2026): the voice flow's waits are of three
 * different kinds and are never mixed.
 *
 *   1. RECORDING LENGTH LIMIT - `AUTO_STOP_SEC` (`components/recorder/recorderWords`). Counts the recording's length, whatever
 *      he does. Warned for its whole last minute, said after stop. Silence and inactivity never end a recording.
 *   2. INACTIVITY - `INACTIVITY_TIMEOUT_MS` (here). Runs only on a screen that waits for HIM, restarts on any real touch, key,
 *      wheel or scroll, and stands still while a clip plays, something is open over the screen or the page is hidden. Today one
 *      screen moves by itself: the saved result (`IdleCloseBar` → पूर्ण शेतीचा आढावा). Recording and processing never run it.
 *   3. PROCESSING - `PROCESSING_TIMEOUT_MS` (`infrastructure/voice/processingDeadline`, 240 s without a sign of life, chosen from
 *      the server's own limits; round 2). The screen after stop stays until the real answer or a real failure; a parse that stalls
 *      becomes that failure: his recording is kept for later, said honestly, and he can leave. `LIVE_STOP_TIMEOUT_MS`
 *      (`components/recorder/liveEncoder`) only bounds closing the encoder; the sound is then sent the other way, complete.
 */

/** Founder 4 Dec 2026: 120 seconds of real inactivity. It replaces the 5-20 s "reading time" of 28 Nov. */
export const INACTIVITY_TIMEOUT_MS = 120_000;

/** When the inactivity wait has run out, the note "आजच्या शेतीचा आढावा बघा" stays this long before the move (the design's 2.4 s). */
export const MOVE_NOTE_MS = 2400;
