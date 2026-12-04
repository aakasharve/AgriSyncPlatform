// spec: farmer-experiments-fis-2026-11-30 (Task R2, D-207) - a tap on an observation reminder opens that experiment's observation deck
// (`requestExperimentsOpen` + the 'experiments' route, lane P-c). An experiment this phone does not know (gone, or no longer his to see) opens the
// list. Other notifications are left alone. Mounted once in AppRouter; with VITE_FIS_EXPERIMENTS on it also starts the reminder rebuilds
// (`startReminderRebuilds`) and keeps the reminder words in the app's language; with it off (the rollback build) it takes off any reminder an
// earlier build left on the phone. The plugin is imported lazily; a phone without it never crashes.
import { useEffect } from 'react';
import { Capacitor } from '@capacitor/core';
import { FEATURE_FLAGS } from '../../../app/featureFlags';
import { useOptionalLanguage } from '../../../i18n/LanguageContext';
import { getDatabase } from '../../../infrastructure/storage/DexieDatabase';
import { getLocalExperiment } from '../data/experimentsLocal';
import { requestExperimentsOpen } from '../experimentsNav';
import { FIS_REMINDER_KIND } from './reminderPlan';
import { cancelAllFisReminders, setReminderLanguage, startReminderRebuilds } from './reminderScheduler';

interface ReminderTapOptions {
    setCurrentRoute: (route: 'experiments') => void;
    /** Defaults to the VITE_FIS_EXPERIMENTS switch. */
    enabled?: boolean;
}

async function openFromTap(extra: unknown, setCurrentRoute: (route: 'experiments') => void): Promise<void> {
    const data = extra as { kind?: unknown; experimentId?: unknown } | null | undefined;
    if (data?.kind !== FIS_REMINDER_KIND) return;
    const experimentId = typeof data.experimentId === 'string' ? data.experimentId : null;
    let known = false;
    if (experimentId) {
        try {
            known = (await getLocalExperiment(getDatabase(), experimentId)) !== null;
        } catch {
            known = false;
        }
    }
    requestExperimentsOpen(known && experimentId ? { experimentId, deck: 'observation' } : {});
    setCurrentRoute('experiments');
}

export function useReminderTap({ setCurrentRoute, enabled = FEATURE_FLAGS.fisExperiments === true }: ReminderTapOptions): void {
    const language = useOptionalLanguage()?.language;

    useEffect(() => {
        setReminderLanguage(language);
    }, [language]);

    useEffect(() => {
        if (!Capacitor.isNativePlatform()) return undefined;
        if (!enabled) {
            void cancelAllFisReminders().catch(() => undefined);
            return undefined;
        }
        startReminderRebuilds(getDatabase, true);
        let cancelled = false;
        let handle: { remove: () => Promise<void> } | null = null;
        void (async () => {
            try {
                const { LocalNotifications } = await import('@capacitor/local-notifications');
                const h = await LocalNotifications.addListener('localNotificationActionPerformed', action => {
                    void openFromTap(action.notification?.extra, setCurrentRoute);
                });
                if (cancelled) void h.remove();
                else handle = h;
            } catch {
                // no plugin on this phone: no taps to hear
            }
        })();
        return () => {
            cancelled = true;
            if (handle) void handle.remove();
        };
    }, [enabled, setCurrentRoute]);
}
