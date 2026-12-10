// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (pilot lane B1, 10 Dec) - the TWO DOORS on the "farm ready" screen.
//
// A deliberately trivial stub, shared with lane B2 (plots). At merge the plots lane's body wins; the two names and their
// signatures are the contract and must not change:
//   openAddPlot(): void     - opens the existing add-plot flow.
//   startSampleTour(): void - starts the sample-plot tour ("नमुना पहा").
//
// Here each one only announces itself on the window, as the app's other global openers do (`agrisync:open-join-farm`).
// The first-run router moves him to the farm page when the real-plot door is used (AppRouter's first-run block), where the
// existing add-plot wizard opens; the sample door is held back ("लवकरच") until the tour exists (`farmReadyDoors.ts`).

const OPEN_ADD_PLOT_EVENT = 'agrisync:open-add-plot';
const START_SAMPLE_TOUR_EVENT = 'agrisync:start-sample-tour';

export function openAddPlot(): void {
    if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(OPEN_ADD_PLOT_EVENT));
}

export function startSampleTour(): void {
    if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(START_SAMPLE_TOUR_EVENT));
}
