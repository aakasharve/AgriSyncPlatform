/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10 lane PRV fix pass 2 — who may choose who sees a record: the farm's REGISTRANT (its `ownerUserId`), the same
 * person the server takes as the record holder (`FarmReadScope.IsRecordHolder`, the rule membership decisions use) and the
 * same rule `teamModel.ts` applies. A second PrimaryOwner seat is not him: the server would refuse his choice, so the phone
 * never offers it (a lock chip for a choice the server refused would be a false promise of privacy).
 */
import { liveQuery } from 'dexie';
import { useEffect, useState } from 'react';
import { getDatabase } from '../../infrastructure/storage/DexieDatabase';

/** Is <paramref name="userId"/> the registrant of this farm, as this phone holds the farm? Unknown = no. */
export async function isFarmRegistrant(farmId: string | null | undefined, userId: string | null | undefined): Promise<boolean> {
    if (!farmId || !userId) return false;
    const row = await getDatabase().farms.get(farmId);
    const owner = (row?.payload as { ownerUserId?: unknown } | null | undefined)?.ownerUserId;
    return typeof owner === 'string' && owner.toLowerCase() === userId.toLowerCase();
}

/**
 * spec: plr-d10 lane SCH-OWN-b fix round 1 (P006) - the owner of the open farm, as the pull's farm row says (`ownerUserId`); null while the phone does
 * not know it. Kept live: the farm row arrives with a pull. Moved here from `useOwnSchedules` (R18) so the approval chip reads the same answer.
 */
export function useFarmOwnerUserId(farmId: string | null | undefined): string | null {
    const [owner, setOwner] = useState<string | null>(null);
    useEffect(() => {
        if (!farmId) { setOwner(null); return undefined; }
        let alive = true;
        let unsubscribe = () => {};
        try {
            const sub = liveQuery(() => getDatabase().farms.get(farmId)).subscribe({
                next: record => {
                    const id = (record?.payload as { ownerUserId?: unknown } | null | undefined)?.ownerUserId;
                    if (alive) setOwner(typeof id === 'string' && id.trim() ? id.trim() : null);
                },
                error: () => { if (alive) setOwner(null); },
            });
            unsubscribe = () => sub.unsubscribe();
        } catch {
            setOwner(null);
        }
        return () => { alive = false; unsubscribe(); };
    }, [farmId]);
    return owner;
}

/** The same, for a screen: false until the farm row has been read (never a flash of the picker). */
export function useIsFarmRegistrant(farmId: string | null | undefined, userId: string | null | undefined): boolean {
    const [registrant, setRegistrant] = useState(false);
    useEffect(() => {
        let live = true;
        isFarmRegistrant(farmId, userId)
            .then(answer => { if (live) setRegistrant(answer); })
            .catch(error => {
                // Never silent; and never the picker on an unreadable farm row.
                console.warn('recordHolder: the farm row could not be read', error);
                if (live) setRegistrant(false);
            });
        return () => { live = false; };
    }, [farmId, userId]);
    return registrant;
}
