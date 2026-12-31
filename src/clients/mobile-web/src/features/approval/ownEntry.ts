/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: r18-build-plan-2026-12-31 (W6.1, founder D-244, 31 Dec) - "keep मंजूर where it's approved by someone else and keep the word पक्कं करा
 * when it's being cross verified by himself". Which records are HIS OWN is the app's one maker rule (`CorrectionHost`, `ownerSavedNotices`):
 * the record's stamp says he made it (`isSpeakerOf`), OR this phone's outbox holds its create (a non-owner's phone stamps the primary owner
 * until its pull comes back). Words only: what is sent (the same VerifyLog states) never changes with it.
 */
import { useEffect, useState } from 'react';
import type { DailyLog } from '../../types';
import { isSpeakerOf } from '../logs/components/voiceFlowV2/editWindow';
import { createdOnThisPhone } from '../logs/components/correction/madeOnThisPhone';

/**
 * `(id) => true` for a record the signed-in person made: by its stamp at once, by this phone's outbox once that has answered (until then the
 * stamp alone decides). Unknown (no record, no user) = not his: the other person's word, "मंजूर".
 */
export function useOwnEntries(ids: readonly string[], history: readonly DailyLog[] | undefined, userId: string | null | undefined): (id: string) => boolean {
    const key = ids.join('|');
    const [madeHere, setMadeHere] = useState<ReadonlySet<string>>(() => new Set());
    useEffect(() => {
        let alive = true;
        const wanted = key ? key.split('|') : [];
        void Promise.all(wanted.map(async id => ((await createdOnThisPhone(id)) ? id : null)))
            .then(found => { if (alive) setMadeHere(new Set(found.filter((id): id is string => id !== null))); });
        return () => { alive = false; };
    }, [key]);
    return id => madeHere.has(id) || isSpeakerOf(history?.find(l => l.id === id), userId);
}
