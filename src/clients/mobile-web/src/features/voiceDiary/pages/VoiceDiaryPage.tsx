// spec: voice-diary-e2e-2026-05-17 (D.6)
//
// Voice Diary unified view. Queries both:
//   - local Dexie clips (last 30 days; sealed envelope)
//   - retained-tier S3 clips (any age, gated by FullHistoryJournal grant)
//
// Merges them by clip id (the local Dexie `voiceClips.id` is reused as
// the server PK per the persist contract — supervisor risk #1
// mitigation). The unified projection feeds CalendarWithDots (dot
// density per day) and DayClipList (player cards for the selected day).
//
// Layout follows Wave 1.A design refs Screen 1: sticky glass header,
// state-aware RetentionBanner, then calendar + day list. EmptyState
// renders only when consent is OFF AND the local Dexie has no rows.
//
// spec: plr-d10-redesign-real-integration-2026-10-25 (I17) — the setup hub's
// "आवाज नोंदी" place: the shared title bar with one big मागे and the same name
// as the hub row (H19, V-2); the calendar pages back month by month to the first
// recording (V-3); and the "keep my recordings" switch sits at the foot of this
// page (PLR-D9 O8 / preview HubPages RecordingsPage), so the banner's "चालू करा"
// opens that switch's own turn-on confirmation instead of the leftover Settings page.

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { getDateKey } from '../../../core/domain/services/DateKeyService';
import {
    getDatabase,
    type VoiceClipCacheRecord,
} from '../../../infrastructure/storage/DexieDatabase';
import { purgeExpiredProcessingVoiceClips } from '../../../infrastructure/voice/VoiceClipRetention';
import { archiveFailureKind, deriveCloudArchiveState } from '../../../infrastructure/voice/voiceArchiveState';
import { getArchiveConsentSince, recordedUnderConsent } from '../../../infrastructure/voice/voiceArchiveConsent';
import { toArchiveClipId } from '../../../infrastructure/voice/archiveClipId';
import { voiceArchiveUploader } from '../../../infrastructure/sync/VoiceArchiveUploader';
import {
    getVoiceDiaryByRange,
    type VoiceDiaryListItem,
} from '../../../infrastructure/voiceDiary/voiceDiaryApiClient';
import { useLanguage } from '../../../i18n/LanguageContext';
import {
    toVoiceDiaryLocale,
    tVoiceDiary,
    type VoiceDiaryLocale,
} from '../../../i18n/voiceDiaryTranslations';
import CalendarWithDots from '../components/CalendarWithDots';
import DayClipList from '../components/DayClipList';
import RetentionBanner from '../components/RetentionBanner';
import EmptyStatePrompt from '../components/EmptyStatePrompt';
import type { UnifiedClip } from '../components/ClipPlayerCard';
import { useFullHistoryJournalConsent } from '../hooks/useFullHistoryJournalConsent';
import { VoiceRetainedConsentToggleView } from '../../consent/VoiceRetainedConsentToggle';
import { PageBar } from '../../../shared/components/ui/placeUi';
import { WaitingVoiceNotes, type VoiceNoteCheckDeps } from '../waiting/WaitingVoiceNotes';
import { settleNothingHeardClips } from '../../../infrastructure/sync/waitingVoiceNotes';

interface VoiceDiaryPageProps {
    onBack: () => void;
    /**
     * Lane OF (founder D-59) — what opening and saving an understood recording needs. Absent (a bare mount, the tests):
     * the recordings not saved yet are still listed, just not opened (no button that cannot do its job, P5).
     */
    waiting?: VoiceNoteCheckDeps;
    /** Test seam — lets the spec inject a deterministic locale. */
    forceLocale?: VoiceDiaryLocale;
}

// D9: recordings are kept forever, so the archive window is wide. (It was 60
// days, which hid every older acknowledged clip on a fresh install.)
const DEFAULT_RANGE_DAYS = 3650;

/** Re-read the farmer's own recordings, newest first. */
async function readLocalClips(): Promise<VoiceClipCacheRecord[]> {
    const rows = await getDatabase().voiceClips.toArray();
    rows.sort((a, b) => Date.parse(b.recordedAtUtc) - Date.parse(a.recordedAtUtc));
    return rows;
}

const VoiceDiaryPage: React.FC<VoiceDiaryPageProps> = ({
    onBack,
    forceLocale,
    waiting,
}) => {
    const { language } = useLanguage();
    const locale: VoiceDiaryLocale = forceLocale ?? toVoiceDiaryLocale(language);

    const [localClips, setLocalClips] = useState<VoiceClipCacheRecord[]>([]);
    const [cloudClips, setCloudClips] = useState<VoiceDiaryListItem[]>([]);
    const [selectedDateKey, setSelectedDateKey] = useState<string>(() => getDateKey());
    const [loading, setLoading] = useState(true);
    const [consentSince, setConsentSince] = useState<string | null>(null);

    const consent = useFullHistoryJournalConsent();
    const { granted: consentGranted, loaded: consentLoaded, known: consentKnown, reload: reloadConsent } = consent;
    // Once he picks a day (or a month) himself, the page stops moving his choice.
    const pickedByHim = useRef(false);
    const pickDate = useCallback((dateKey: string) => {
        pickedByHim.current = true;
        setSelectedDateKey(dateKey);
    }, []);
    // The banner's and the empty page's "चालू करा": it asks to turn saving ON exactly as the switch at
    // the foot of this page does (its own first-grant confirmation opens; nothing is saved until he
    // agrees). It used to only scroll to the switch, so "turn on" turned nothing on.
    const [turnOnRequest, setTurnOnRequest] = useState(0);
    const requestTurnOn = useCallback(() => setTurnOnRequest(n => n + 1), []);

    const loadClips = useCallback(async () => {
        setLoading(true);
        try {
            await purgeExpiredProcessingVoiceClips();
            await settleNothingHeardClips(); // S7: a recording nothing was heard in never reads "processed" below
            // spec: 2026-08-25-prod-cutover-waves (D9). Every local recording,
            // not just the ones whose retired 30-day `expiresAtUtc` is still in
            // the future: the old filter hid a clip from the diary on day 31
            // although the bytes were never deleted - the farmer could not tell
            // that apart from deletion. The user's own database is the scope.
            const records = await getDatabase().voiceClips.toArray();
            records.sort((a, b) => Date.parse(b.recordedAtUtc) - Date.parse(a.recordedAtUtc));
            // Marker first, so no frame labels a clip with a stale boundary.
            setConsentSince(await getArchiveConsentSince().catch(() => null));
            setLocalClips(records);

            // spec: dfes-companion-2026-07-11 (farm-memory) — ADR-DS-017 (c).
            //
            // Always fetch. This used to be gated on consentGranted and
            // blanked the list otherwise, which meant the farmer who
            // switched retention off watched his entire saved history
            // vanish from the screen the same second — before any server
            // sweep, and now permanently, since the server keeps it. The
            // toggle governs whether NEW voice is saved; it was never
            // supposed to govern whether saved voice can be seen.
            //
            // The comment that used to sit here claimed the backend would
            // reject this call with ConsentRequired. It does not:
            // GetVoiceDiaryByRangeHandler has no consent gate and returns
            // the caller's own retained clips, and a user who never granted
            // simply has none, so the response is a cheap empty list rather
            // than a 4xx.
            const today = new Date();
            const from = new Date(today.getTime() - DEFAULT_RANGE_DAYS * 24 * 3600 * 1000);
            const fromKey = from.toISOString().slice(0, 10);
            const toKey = today.toISOString().slice(0, 10);
            try {
                const cloud = await getVoiceDiaryByRange(fromKey, toKey);
                setCloudClips(cloud);
            } catch {
                // Retained tier unreachable — fall back to local-only view.
                // Leave whatever was already loaded rather than blanking:
                // a network blip must not look like deleted history.
                setCloudClips(prev => prev);
            }
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        if (!consentLoaded) return;
        void loadClips();
    }, [consentLoaded, loadClips]);

    // While any clip is still waiting for the server's acknowledgement, nudge the
    // uploader and re-read the local rows so the badge follows the truth (queued
    // -> uploading -> saved, or failed). Stops by itself once everything is acked.
    const hasUnacknowledged = consentGranted
        && localClips.some(clip => !clip.s3RetainedKey && recordedUnderConsent(clip.recordedAtUtc, consentSince));
    useEffect(() => {
        if (!hasUnacknowledged) return undefined;
        const timer = window.setInterval(() => {
            void voiceArchiveUploader.triggerNow();
        }, 10_000);
        return () => window.clearInterval(timer);
    }, [hasUnacknowledged]);

    // Keep the badges true while the page stays open: re-read the local archive state
    // (and the consent answer, which may have failed to load while offline) when the
    // uploader finishes an attempt, when the connection returns and when the app comes
    // back to the foreground. The badge still derives ONLY from the stored row.
    useEffect(() => {
        let alive = true;
        const refresh = () => {
            void (async () => {
                try {
                    const since = await getArchiveConsentSince().catch(() => null);
                    const rows = await readLocalClips();
                    if (!alive) return;
                    setConsentSince(since);
                    setLocalClips(rows);
                } catch {
                    // Keep what is on screen; the next trigger reads again.
                }
            })();
        };
        const onOnline = () => {
            void reloadConsent().finally(refresh);
        };
        const onVisible = () => {
            if (document.visibilityState === 'visible') onOnline();
        };
        const unsubscribe = voiceArchiveUploader.subscribe(refresh);
        window.addEventListener('online', onOnline);
        document.addEventListener('visibilitychange', onVisible);
        return () => {
            alive = false;
            unsubscribe();
            window.removeEventListener('online', onOnline);
            document.removeEventListener('visibilitychange', onVisible);
        };
    }, [reloadConsent]);

    // ---------------------------------------------------------------------
    // Unified projection — merge local + cloud, de-dup by clip id, sort.
    // ---------------------------------------------------------------------
    const unifiedClips = useMemo<UnifiedClip[]>(() => {
        const map = new Map<string, UnifiedClip>();
        // Local first so cloud overwrites if the same id exists in both
        // (cloud has the canonical recordedAt; local may still have a
        // fresher in-flight status badge for retry visibility — but the
        // de-dup contract per envelope brief is "cloud wins" on overlap).
        for (const record of localClips) {
            map.set(record.id, {
                id: record.id,
                recordedAtUtc: record.recordedAtUtc,
                durationMs: record.durationMs,
                status: record.status,
                lastError: record.lastError,
                source: 'local',
                localRecord: record,
                // spec: dfes-companion-2026-07-11 (farm-memory). A local
                // row with no s3RetainedKey has not been acknowledged by
                // the server. That only matters to a farmer who keeps his
                // voice — for everyone else the 30-day local journal is
                // the whole promise and there is nothing pending.
                // Only clips recorded while consent was in force are ever queued;
                // older ones stay honestly local (fail closed without a marker).
                pendingCloudSave: consentGranted && !record.s3RetainedKey
                    && recordedUnderConsent(record.recordedAtUtc, consentSince),
                cloudState: deriveCloudArchiveState(
                    record, consentGranted, Date.now(), recordedUnderConsent(record.recordedAtUtc, consentSince),
                ),
                cloudFailure: archiveFailureKind(record),
            });
        }
        // The server lists the ARCHIVE Guid; the phone keys its own rows by the
        // local id. Map each local id forward so the same recording is ONE card.
        const localIdByArchiveId = new Map<string, string>();
        for (const record of localClips) localIdByArchiveId.set(toArchiveClipId(record.id), record.id);
        for (const cloud of cloudClips) {
            const localId = localIdByArchiveId.get(cloud.clipId.toLowerCase());
            const key = localId ?? cloud.clipId;
            const existing = map.get(key);
            map.set(key, {
                id: key,
                recordedAtUtc: cloud.recordedAtUtc,
                durationMs: cloud.durationSeconds * 1000,
                status: existing?.status,
                lastError: existing?.lastError,
                source: 'cloud',
                localRecord: existing?.localRecord,
                // The retained tier answered with this clip, which IS the
                // acknowledgement. Nothing pending, whatever the local
                // row happens to say.
                pendingCloudSave: false,
                cloudState: 'acknowledged',
            });
        }
        return Array.from(map.values()).sort(
            (a, b) => Date.parse(b.recordedAtUtc) - Date.parse(a.recordedAtUtc),
        );
    }, [localClips, cloudClips, consentGranted, consentSince]);

    const countsByDate = useMemo(() => {
        return unifiedClips.reduce<Record<string, number>>((acc, clip) => {
            const dateKey = getDateKey(clip.recordedAtUtc);
            acc[dateKey] = (acc[dateKey] ?? 0) + 1;
            return acc;
        }, {});
    }, [unifiedClips]);

    const clipsForSelectedDate = useMemo(() => {
        return unifiedClips.filter(clip => getDateKey(clip.recordedAtUtc) === selectedDateKey);
    }, [unifiedClips, selectedDateKey]);

    // If the user has clips but none on today, advance the calendar to the
    // most recent day with clips (mirrors V1 behaviour) — only until he picks a
    // day himself: an older month, or a day with nothing on it, is his choice to see.
    useEffect(() => {
        if (unifiedClips.length === 0 || pickedByHim.current) return;
        const hasSelection = unifiedClips.some(
            clip => getDateKey(clip.recordedAtUtc) === selectedDateKey,
        );
        if (!hasSelection) {
            setSelectedDateKey(getDateKey(unifiedClips[0].recordedAtUtc));
        }
    }, [unifiedClips, selectedDateKey]);

    const showEmptyState = !loading
        && consentLoaded
        && !consentGranted
        && unifiedClips.length === 0;

    return (
        <div className="space-y-5 pb-24" data-testid="voice-diary-page">
            <PageBar
                title={tVoiceDiary(locale, 'page.title')}
                onBack={onBack}
                right={(
                    <button
                        type="button"
                        onClick={() => void loadClips()}
                        className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-white text-emerald-700 shadow-sm ring-1 ring-stone-200 active:bg-emerald-50"
                        aria-label={tVoiceDiary(locale, 'page.refresh')}
                        data-testid="voice-diary-refresh"
                    >
                        <RefreshCw size={18} className={loading ? 'animate-spin' : ''} />
                    </button>
                )}
            />

            {/* Lane OF (founder D-59) — recordings not saved yet: "अजून समजलं नाही" → "समजलं — दाबा, बघून जतन करा". */}
            <WaitingVoiceNotes deps={waiting} language={language} />

            <RetentionBanner
                locale={locale}
                granted={consentGranted}
                onOpenSettings={!consentGranted ? requestTurnOn : undefined}
            />

            {showEmptyState ? (
                <EmptyStatePrompt locale={locale} onOpenSettings={requestTurnOn} />
            ) : (
                <>
                    <CalendarWithDots
                        countsByDate={countsByDate}
                        selectedDateKey={selectedDateKey}
                        onSelectDate={pickDate}
                        locale={locale}
                    />
                    <DayClipList
                        locale={locale}
                        dateKey={selectedDateKey}
                        clips={clipsForSelectedDate}
                        playbackAllowed={consentKnown ? consentGranted : undefined}
                    />
                </>
            )}

            {/* "keep my recordings" lives on this page (the same consent as on गोपनीयता व संमती). It is
                drawn from THIS page's consent answer, so the banner above follows a change at once. */}
            <VoiceRetainedConsentToggleView locale={locale} consent={consent} turnOnRequest={turnOnRequest} />
        </div>
    );
};

export default VoiceDiaryPage;
