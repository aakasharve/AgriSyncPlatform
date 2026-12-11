// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (pilot lane B1, 10 Dec) - which of the "farm ready" screen's two doors work.
//
// P5: a missing feature is shown as missing, never faked. The sample-plot tour belongs to lane B2; while it was not in the
// build the door "नमुना पहा" was drawn DISABLED with "लवकरच". MERGE STEP DONE (10 Dec): lane B2's `startSampleTour` is real
// (features/plots/SampleTour.tsx, opened by PlotsHost), so this is true - the door is enabled and calls `startSampleTour()`.
// Set it back to false in any build that does not carry the tour.
export const SAMPLE_TOUR_READY = true;
