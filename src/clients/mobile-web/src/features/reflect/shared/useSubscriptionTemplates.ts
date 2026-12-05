/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-s4p-5dec (D-205; audit A7) - which schedule each followed subscription is of, from the phone's copy
 * (`scheduleSubscriptions`), so a verdict is shown only against the schedule its record's row names. Read only when
 * some record carries a verdict. Unknown, or unreadable, means no verdict is shown.
 */
import { useCallback, useEffect, useState } from 'react';
import type { DailyLog } from '../../../domain/types/log.types';
import { getDatabase } from '../../../infrastructure/storage/DexieDatabase';
import type { TemplateOfSubscription } from './plotRecordContext';

export function useSubscriptionTemplates(history: readonly DailyLog[]): TemplateOfSubscription {
    const wanted = history.some(log => log.plotEntries?.some(row => ((row.scheduleChecks ?? row.scheduleChecksWithheld)?.length ?? 0) > 0));
    const [byId, setById] = useState<ReadonlyMap<string, string>>(() => new Map());

    useEffect(() => {
        if (!wanted) return;
        let alive = true;
        void (async () => {
            try {
                const rows = await getDatabase().scheduleSubscriptions.toArray();
                if (alive) setById(new Map(rows.map(row => [row.id.toLowerCase(), row.templateId.toLowerCase()])));
            } catch {
                // The phone cannot read its copy: the verdicts stay unsaid.
            }
        })();
        return () => { alive = false; };
    }, [wanted, history]);

    return useCallback((subscriptionId: string) => byId.get(subscriptionId.toLowerCase()), [byId]);
}
