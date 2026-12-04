/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-redesign-real-integration-2026-10-25 — voice repair round 2 (founder 4 Dec 2026): while he records, the screen is
 * kept awake (a sleeping screen can silence the microphone), and released after. The phone may refuse, or not have it at all
 * (some Android WebViews): then nothing changes, and `captureWatch` still says what happens to the sound.
 */
import { logger } from '../../../../infrastructure/observability/Logger';

interface WakeLockHandle { release: () => Promise<void> }
interface WakeLockApi { request: (type: 'screen') => Promise<WakeLockHandle> }

const wakeLockApi = (): WakeLockApi | undefined =>
    (typeof navigator === 'undefined' ? undefined : (navigator as unknown as { wakeLock?: WakeLockApi }).wakeLock);

/** Asks for the screen to stay awake; the returned call releases it. Never throws. */
export function holdScreenAwake(): () => void {
    let released = false;
    let handle: WakeLockHandle | null = null;
    const ask = () => {
        const api = wakeLockApi();
        if (!api?.request) return;
        void Promise.resolve()
            .then(() => api.request('screen'))
            .then(got => {
                if (released) { void got.release().catch(() => undefined); return; }
                handle = got;
            })
            .catch(() => { logger.info('voice_v2.mic.wake_lock_refused'); });
    };
    // A wake lock is dropped by the system when the page leaves the screen: ask again when it is back.
    const onVisibility = () => { if (!released && typeof document !== 'undefined' && !document.hidden) ask(); };
    ask();
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisibility);
    return () => {
        if (released) return;
        released = true;
        if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisibility);
        void handle?.release().catch(() => undefined);
        handle = null;
    };
}
