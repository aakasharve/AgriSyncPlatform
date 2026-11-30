// spec: farmer-experiments-fis-2026-11-30 (Task P2) - a small subscriber list told after every pull has landed (outside its transaction). The Sathi
// work (`runFisPending`) and the reminders (Task R2) subscribe here. A subscriber that throws never stops the others, and never reaches the pull.
import type { AgriLogDatabase } from '../../../infrastructure/storage/DexieDatabase';

export type ExperimentsReconciledListener = (db: AgriLogDatabase) => void | Promise<void>;

const listeners = new Set<ExperimentsReconciledListener>();

/** Returns the unsubscribe. */
export function subscribeExperimentsReconciled(listener: ExperimentsReconciledListener): () => void {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
}

export async function onExperimentsReconciled(db: AgriLogDatabase): Promise<void> {
    for (const listener of [...listeners]) {
        try {
            await listener(db);
        } catch {
            // a subscriber's failure is its own; the pull and the other subscribers go on
        }
    }
}
