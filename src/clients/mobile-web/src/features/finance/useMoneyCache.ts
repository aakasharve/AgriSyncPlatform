/**
 * spec: plr-d10 lane G-MONEY - how a screen follows the money cache without re-reading it for ever.
 *
 * A refreshing read (`getMoneyEvents`, `getAdjustments`, `getEffectiveMoneyEvents`) starts a full read of the phone,
 * which announces `agrisync:finance-cache-updated` when it finishes. A screen that redraws on that announcement and
 * reads that way again therefore never stops. Such a screen reads with `peek…` and uses this:
 *   - ONE full read when it starts following, and again each time `readAgainFor` changes (its route);
 *   - the returned number grows each time the cache announces new data: read it again then.
 * `enabled` false (a closed drawer) reads nothing and listens to nothing.
 */
import { useEffect, useState } from 'react';
import { financeService } from './financeService';

export function useMoneyCache(enabled: boolean, readAgainFor?: unknown): number {
    const [version, setVersion] = useState(0);

    // Listening starts before the read below, so its announcement is not missed.
    useEffect(() => {
        if (!enabled) return undefined;
        const announced = () => setVersion(v => v + 1);
        window.addEventListener('agrisync:finance-cache-updated', announced);
        return () => window.removeEventListener('agrisync:finance-cache-updated', announced);
    }, [enabled]);

    useEffect(() => {
        if (!enabled) return;
        financeService.refreshFromPhone()
            .catch(error => console.warn('[money] could not read the phone again', error));
    }, [enabled, readAgainFor]);

    return version;
}
