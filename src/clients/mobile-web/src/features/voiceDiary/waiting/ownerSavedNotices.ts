/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: r18-build-plan-2026-12-31 (W3.4, founder D-240 = B; approved R18 picture group 2, owner card; Review Focus 4) — the owner
 * is told, once per record, that someone else's note was saved by itself once that phone's net came back.
 *
 * Which records: those carrying `savedByItself`, on this farm, NOT made by this person, not yet decided by the owner, and not seen.
 * "Made by this person" is the existing maker rule (`CorrectionHost` / `madeOnThisPhone`): the log's stamp says it is his
 * (`isSpeakerOf`), OR this phone's outbox holds its create - a non-owner's phone stamps the primary owner until its pull comes back,
 * so the stamp alone would tell a सहमालक about his own note. An unknown maker, or an unknown viewer, shows nothing (fail closed).
 *
 * Seen marks are device-only (`appMeta` `voiceNotes.ownerSeen.<farmId>`, the newest 200 ids), never a record and never sent (P1).
 */
import { useEffect, useMemo, useState } from 'react';
import type { DailyLog } from '../../../types';
import { LogVerificationStatus } from '../../../domain/types/log.verification.types';
import { savedByItselfOf } from '../../../domain/logs/savedByItself';
import { getDatabase } from '../../../infrastructure/storage/DexieDatabase';
import { logger } from '../../../infrastructure/observability/Logger';
import { isSpeakerOf } from '../../logs/components/voiceFlowV2/editWindow';
import { createdOnThisPhone } from '../../logs/components/correction/madeOnThisPhone';

export const OWNER_SEEN_META_PREFIX = 'voiceNotes.ownerSeen.';
export const OWNER_SEEN_CHANGED = 'agrisync:owner-seen-changed';
const KEEP = 200;

/** The owner has already given his word on it: nothing left to look at and confirm. */
const DECIDED: ReadonlySet<string> = new Set([
    LogVerificationStatus.VERIFIED, LogVerificationStatus.DISPUTED, LogVerificationStatus.APPROVED, LogVerificationStatus.REJECTED,
    LogVerificationStatus.CORRECTION_PENDING,
]);

/** The farm the record itself states (its own mark, then its selection's); `null` = it states none. */
const statedFarmOf = (log: DailyLog): string | null =>
    log.meta?.farmId ?? log.context?.selection?.find(s => !!s.farmId)?.farmId ?? null;

/**
 * Someone else's records saved by themselves that this person has not seen. `history` is the open farm's view (`logsOnFarm`), so a
 * record that states no farm is this farm's; one that states another farm is not. `madeHere` = the records whose create this phone holds.
 */
export function notSeenSavedByOthers(
    history: readonly DailyLog[],
    meUserId: string | null,
    farmId: string | null,
    seen: ReadonlySet<string>,
    madeHere: ReadonlySet<string> = new Set(),
): DailyLog[] {
    if (!meUserId || !farmId) return [];
    return history.filter(log =>
        !!savedByItselfOf(log.savedByItself)
        && !log.deletion
        && !!log.meta?.createdByOperatorId
        && !isSpeakerOf(log, meUserId)
        && !madeHere.has(log.id)
        && (statedFarmOf(log) ?? farmId) === farmId
        && !DECIDED.has(log.verification?.status ?? '')
        && !seen.has(log.id));
}

const keyOf = (farmId: string) => `${OWNER_SEEN_META_PREFIX}${farmId}`;

/** The ids this person has seen on this farm. A phone that cannot read them answers `null` (show nothing: never the same card again). */
export async function readOwnerSeen(farmId: string): Promise<Set<string> | null> {
    try {
        const row = await getDatabase().appMeta.get(keyOf(farmId));
        return new Set(Array.isArray(row?.value) ? (row.value as unknown[]).filter((id): id is string => typeof id === 'string') : []);
    } catch (error) {
        logger.warn('owner seen marks could not be read', { error: String(error) });
        return null;
    }
}

/** Mark one record seen (newest first, at most 200). */
export async function markOwnerSeen(farmId: string, logId: string): Promise<void> {
    try {
        const before = (await readOwnerSeen(farmId)) ?? new Set<string>();
        const next = [logId, ...[...before].filter(id => id !== logId)].slice(0, KEEP);
        await getDatabase().appMeta.put({ key: keyOf(farmId), value: next, updatedAt: new Date().toISOString() });
        if (typeof window !== 'undefined') window.dispatchEvent(new Event(OWNER_SEEN_CHANGED));
    } catch (error) {
        logger.warn('an owner seen mark could not be kept', { error: String(error) });
    }
}

/**
 * The records to tell this person about now. Nothing is shown until both the seen marks and this phone's outbox have answered,
 * so a seen card never flashes back and his own note never shows while the outbox is being read.
 */
export function useOwnerSavedNotices(history: readonly DailyLog[], meUserId: string | null, farmId: string | null): DailyLog[] {
    const [seen, setSeen] = useState<{ farmId: string; ids: Set<string> } | null>(null);
    const [madeHere, setMadeHere] = useState<{ key: string; ids: Set<string> } | null>(null);

    useEffect(() => {
        if (!farmId) return undefined;
        let alive = true;
        const read = () => { void readOwnerSeen(farmId).then(ids => { if (alive) setSeen(ids ? { farmId, ids } : null); }); };
        read();
        window.addEventListener(OWNER_SEEN_CHANGED, read);
        return () => { alive = false; window.removeEventListener(OWNER_SEEN_CHANGED, read); };
    }, [farmId]);

    const candidates = useMemo(() => notSeenSavedByOthers(history, meUserId, farmId, new Set()), [history, meUserId, farmId]);
    const candidateKey = candidates.map(l => l.id).join('|');

    useEffect(() => {
        let alive = true;
        const ids = candidateKey ? candidateKey.split('|') : [];
        void Promise.all(ids.map(async id => ((await createdOnThisPhone(id)) ? id : null)))
            .then(made => { if (alive) setMadeHere({ key: candidateKey, ids: new Set(made.filter((id): id is string => !!id)) }); });
        return () => { alive = false; };
    }, [candidateKey]);

    if (!farmId || !seen || seen.farmId !== farmId || !madeHere || madeHere.key !== candidateKey) return [];
    return notSeenSavedByOthers(candidates, meUserId, farmId, seen.ids, madeHere.ids);
}
