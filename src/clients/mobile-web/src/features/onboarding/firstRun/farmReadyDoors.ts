// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (pilot lane B1, 10 Dec) - which of the "farm ready" screen's two doors work.
//
// P5: a missing feature is shown as missing, never faked. The sample-plot tour belongs to lane B2; until it is merged the
// door "नमुना पहा" is drawn DISABLED with "लवकरच". MERGE STEP: when lane B2's `startSampleTour` is real, set this to true
// (one line) - the door then enables and calls `startSampleTour()`.
export const SAMPLE_TOUR_READY = false;
