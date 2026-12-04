// spec: farmer-experiments-fis-2026-11-30 (Task P6) - the creation deck: he says his idea, Sathi checks it against the plot's running experiments
// (D-209a), asks a few flashcard questions, drafts the experiment, and he confirms version 1. P-c mounts it after the CTX-1 wizard.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { PageBar, SANS } from '../../../shared/components/ui/placeUi';
import { useOptionalLanguage } from '../../../i18n/LanguageContext';
import { useBackDismiss } from '../../../core/navigation/useBackDismiss';
import { getDatabase } from '../../../infrastructure/storage/DexieDatabase';
import { agriSyncClient } from '../../../infrastructure/api/AgriSyncClient';
import { TranscribeStreamConsumer } from '../../../infrastructure/ai/TranscribeStreamConsumer';
import type { AudioData } from '../../../domain/types/farm.types';
import { localToday } from '../data/experimentsLocal';
import { protocolSourceOfDeck } from '../model/protocolDoc';
import { askReminderPermission } from '../reminders/reminderPermission';
import { StoryDeck } from '../deck/StoryDeck';
import { confetti, prefersReducedMotion } from '../deck/confetti';
import { buildCreationCards, creationProgress } from './creationCards';
import { creationWords } from './creationWords';
import { ProtocolSheet } from './ProtocolSheet';
import { useCreation, type CreationDeps } from './useCreation';

export type { CreationDeps } from './useCreation';

export interface CreationDeckProps {
    farmId: string;
    plotId: string;
    cropCycleId: string | null;
    /** The experiment was started (version 1 queued), or he left a draft that waits for Sathi. */
    onDone: (experimentId: string) => void;
    /** He added his idea to a running experiment. */
    onOpenExisting: (experimentId: string) => void;
    onBack?: () => void;
    /** Opens this particular unfinished deck again (from the list or the experiment page) instead of the plot's latest. */
    resumeId?: string;
    /** The name of the one telling the idea, for the technical sheet; null when this phone does not know it. */
    authorName?: string | null;
    /** Stand-ins for tests; the app uses the real database, client, transcriber and permission ask. */
    deps?: Partial<CreationDeps>;
}

async function transcribeWithStream(audio: AudioData, farmId: string): Promise<string | null> {
    let text: string | null = null;
    const recordedAt = audio.recordedAtUtc ?? new Date().toISOString();
    for await (const event of new TranscribeStreamConsumer().consume(audio.blob, 'mr-IN', 'codemix', recordedAt, new AbortController().signal, farmId)) {
        if (event.type === 'transcript_final') text = event.text;
        if (event.type === 'error') return null;
    }
    return text && text.trim().length > 0 ? text : null;
}

const THINK_STEPS = 3;
const THINK_TICK_MS = 650;
const DONE_DELAY_MS = 950;

export const CreationDeck: React.FC<CreationDeckProps> = ({ farmId, plotId, cropCycleId, onDone, onOpenExisting, onBack, resumeId, authorName = null, deps: over }) => {
    const lang = useOptionalLanguage()?.language === 'en' ? 'en' : 'mr';
    const w = creationWords(lang);
    const reducedMotion = prefersReducedMotion();
    const deps = useMemo<CreationDeps>(() => ({
        db: over?.db ?? getDatabase(),
        api: over?.api ?? agriSyncClient,
        isOnline: over?.isOnline ?? (() => typeof navigator === 'undefined' || navigator.onLine !== false),
        transcribe: over?.transcribe ?? transcribeWithStream,
        askReminderPermission: over?.askReminderPermission ?? askReminderPermission,
        language: over?.language ?? lang,
    }), [over, lang]);
    const place = useMemo(() => ({ farmId, plotId, cropCycleId, resumeId }), [farmId, plotId, cropCycleId, resumeId]);
    const onOpenRef = useRef(onOpenExisting);
    onOpenRef.current = onOpenExisting;
    const on = useMemo(() => ({ onOpenExisting: (id: string) => onOpenRef.current(id), reducedMotion }), [reducedMotion]);
    const c = useCreation(place, deps, w, on);
    // the phone's Back button does what the page's back button does
    useBackDismiss(Boolean(onBack), () => onBack?.());

    const [whyOpen, setWhyOpen] = useState<string | null>(null);
    const [editPlan, setEditPlan] = useState(false);
    const [thinkDone, setThinkDone] = useState(reducedMotion ? THINK_STEPS : 1);
    const rootRef = useRef<HTMLDivElement | null>(null);
    const stage = c.row?.stage;

    // the thinking card ticks its steps while Sathi works
    useEffect(() => {
        if (stage !== 'think1' && stage !== 'think2') return undefined;
        if (reducedMotion) { setThinkDone(THINK_STEPS); return undefined; }
        setThinkDone(1);
        const t = setInterval(() => setThinkDone(n => Math.min(THINK_STEPS, n + 1)), THINK_TICK_MS);
        return () => clearInterval(t);
    }, [stage, reducedMotion]);

    const onConfirm = () => {
        void c.confirm().then(id => {
            if (!id) return;
            confetti(rootRef.current);
            setTimeout(() => onDone(id), reducedMotion ? 0 : DONE_DELAY_MS);
        });
    };

    const [sheetOpen, setSheetOpen] = useState(false);
    const cards = buildCreationCards({
        c, language: lang, whyOpen, setWhyOpen, editPlan, setEditPlan, thinkDone, onConfirm, onLeave: onBack, onOpenSheet: () => setSheetOpen(true),
        onPendingBack: () => { if (c.row?.created) onDone(c.row.experimentId); },
    });

    return (
        <div ref={rootRef} className="relative flex h-[100dvh] flex-col overflow-hidden bg-stone-50" style={{ fontFamily: SANS }} data-testid="creation-deck">
            <div className="shrink-0 px-4">
                <PageBar title={w.screenTitle} onBack={onBack} backLabel={lang === 'en' ? 'Back' : 'मागे'} />
            </div>
            {c.row && <StoryDeck cards={cards} progress={creationProgress(c)} goTo={c.goTo} testId="creation-story" />}
            {sheetOpen && c.row?.draft && (
                <ProtocolSheet source={protocolSourceOfDeck(c.row, localToday(), authorName)} db={deps.db} farmId={farmId} language={lang} onClose={() => setSheetOpen(false)} />
            )}
        </div>
    );
};

export default CreationDeck;
