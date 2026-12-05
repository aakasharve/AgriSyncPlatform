/**
 * spec: plr-d10 lane G-MONEY, second independent review (finding 1) - for a screen that works its money figures out
 * when it opens: the number grows when what his own corrections count has changed (one refused, one sent), so the
 * figures are worked out again at once. Safe beside a refreshing read: an ordinary re-read never changes it.
 */
import { useEffect, useState } from 'react';
import { OWN_CORRECTIONS_CHANGED } from './ownCorrections';

export function useCorrectionsVersion(): number {
    const [version, setVersion] = useState(0);
    useEffect(() => {
        const changed = () => setVersion(v => v + 1);
        window.addEventListener(OWN_CORRECTIONS_CHANGED, changed);
        return () => window.removeEventListener(OWN_CORRECTIONS_CHANGED, changed);
    }, []);
    return version;
}
