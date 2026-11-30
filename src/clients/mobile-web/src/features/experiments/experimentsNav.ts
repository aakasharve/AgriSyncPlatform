// spec: farmer-experiments-fis-2026-11-30 (Task P5; R2 uses it) - a one-shot note telling the experiments place what to open, left just before the
// route 'experiments' is opened (the route takes no arguments), like `features/labour/labourOpening.ts`.
//   requestExperimentsOpen({ experimentId, deck: 'observation' })  - a reminder tap: that experiment's observation deck;
//   requestExperimentsOpen({ deck: 'new' })                       - straight to the crop and plot pick for a new experiment;
//   requestExperimentsOpen({ experimentId })                      - that experiment's page.
// An unknown or unreadable id falls back to the list (or the pick when there is none). If the place is already open, it hears the
// `agrisync:experiments-open` event and reads the note at once. State only: no React, no storage.

export interface ExperimentsRequest {
    experimentId?: string;
    deck?: 'observation' | 'new';
}

export const EXPERIMENTS_OPEN_EVENT = 'agrisync:experiments-open';

let pending: ExperimentsRequest | null = null;

export function requestExperimentsOpen(request: ExperimentsRequest): void {
    pending = { ...request };
    if (typeof window !== 'undefined') window.dispatchEvent(new Event(EXPERIMENTS_OPEN_EVENT));
}

/** Read once: the note is forgotten as it is read. */
export function takeExperimentsRequest(): ExperimentsRequest | null {
    const r = pending;
    pending = null;
    return r;
}

let workerStarted = false;

/**
 * Starts the प्रयोग साथी waiting work (`installFisPendingWorker`: after every pull and when the phone comes online) ONCE per app run, only with the
 * switch VITE_FIS_EXPERIMENTS on. Called at app start (`core/navigation/mainView.tsx`). Returns whether this call started it.
 */
export function startExperimentsWorkerOnce(enabled: boolean, install: () => unknown): boolean {
    if (!enabled || workerStarted) return false;
    workerStarted = true;
    install();
    return true;
}
