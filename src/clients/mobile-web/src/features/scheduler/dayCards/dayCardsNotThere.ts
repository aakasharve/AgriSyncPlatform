// spec: register S10 (TEST-APP-COMPLETION-2026-12-04) - a schedule version whose day cards the server answered "not there" (404) is not asked for again on every
// sync. The answer is remembered for this run of the app only (memory, never stored: the next start asks again), together with what this phone knows that could change
// it: who is signed in and on which farms (the server shows a version only to whoever may see it), the server's schedule list (its version hash), the plot rows that
// name this version and the owner's messages that name it. When any of these differs, it is asked again. Every other outcome (no signal, a server error, a refusal)
// is not remembered and is tried again as before.
import { getSessionUserId } from '../../../infrastructure/storage/AuthTokenStore';
import type { AgriLogDatabase } from '../../../infrastructure/storage/DexieDatabase';
import { REFERENCE_DATA_VERSION_META_KEY } from '../../sync/pull/reconcilers/referenceDataReconciler';
import { readOwnerVoice } from '../ownerVoice/ownerVoiceStore';
import type { DayCardsLoad } from './dayCardsStore';

/** Version id -> what the phone knew when the server said "not there". */
const notThere = new Map<string, string>();

/** What this phone knows that could change the server's answer about this version; null when it cannot be read (then it is simply asked). */
export async function dayCardsAnswerBasis(db: AgriLogDatabase, versionId: string): Promise<string | null> {
    try {
        const farms = (await db.farms.toCollection().primaryKeys()).map(String).sort();
        const list = (await db.appMeta.get(REFERENCE_DATA_VERSION_META_KEY))?.value ?? '';
        const plotRows = (await db.scheduleSubscriptions.toArray())
            .filter(r => r.templateId === versionId)
            .map(r => `${r.id}:${r.state}:${r.pending === true ? 'waiting' : ''}:${r.checkState ?? ''}`)
            .sort();
        const messages = (await readOwnerVoice(db)).messages
            .filter(m => m.scheduleVersionId === versionId || m.newVersionId === versionId)
            .map(m => m.id)
            .sort();
        return JSON.stringify([db.name, getSessionUserId() ?? '', farms, list, plotRows, messages]);
    } catch {
        return null;
    }
}

/** The server already said "not there" for this version, and nothing that could change that has changed since. */
export const stillNotThere = (versionId: string, basis: string | null): boolean => basis !== null && notThere.get(versionId) === basis;

/** Keeps a "not there" answer; any other answer forgets an earlier one. */
export function noteDayCardsAnswer(versionId: string, basis: string | null, loaded: DayCardsLoad | null): void {
    if (basis !== null && loaded && !loaded.ok && loaded.reason === 'not-found') notThere.set(versionId, basis);
    else notThere.delete(versionId);
}
