/**
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (CI Gate repair, 9 Dec)
 *
 * A screen test can end while work it started is still running (a Dexie write, then a state update). If the DOM is torn
 * down first, that late update throws "window is not defined" and fails the whole run although every test passed. Which
 * file loses the race changes from run to run. So each DOM test file gives such work a moment to finish while the DOM is
 * still there. An error thrown in that moment is still reported.
 */
import { afterAll } from 'vitest';

// Taken here, before any test can put fake timers in its place.
const realSetTimeout = globalThis.setTimeout;

afterAll(async () => {
    if (typeof window !== 'undefined') {
        await new Promise(resolve => realSetTimeout(resolve, 100));
    }
});
