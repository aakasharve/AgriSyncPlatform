// spec: farmer-experiments-fis-2026-11-30 (Task P7; D-209b, the reviewed rule P1) - "तपासायची नोंद": what waits for the farmer's review (`toReview`).
//   - a work-log observation: tagged "कामाच्या नोंदीतून" with "<who> · <date>" and its clauses WORD FOR WORD;
//   - a reading Sathi made later of an offline observation: tagged "साथीने समजून घेतलं — तपासा", with his words and what Sathi read.
// A seat that may decide (the owner tiers) gets "हो, या प्रयोगाचं आहे" -> the outcome tiles -> `reviewObservation('keep', outcome)` and
// "हे या प्रयोगाचं नाही" -> `reviewObservation('notThis')`. Anyone else sees the item as "तपासायचं बाकी". Nothing here counts until he decides.
import React, { useState } from 'react';
import { useOptionalLanguage } from '../../../i18n/LanguageContext';
import { BigButton, Chip, GlassCard, SectionHead } from '../../../shared/components/ui/placeUi';
import type { OutcomeType } from '../../../../../../../sync-contract/schemas/payloads/_fis.zod';
import { FIS_WORDS } from '../fisWords';
import { reviewObservation } from '../data/experimentCommands';
import type { LocalExperiment, LocalObservation } from '../data/experimentsLocal';
import { outcomeChoices, toReview } from '../model/experimentModel';
import { Tag, Tiles } from '../deck/DeckBits';
import { pageWords } from './pageWords';

export interface WorkLogReviewProps {
    experiment: LocalExperiment;
    mayReview: boolean;
    nameOf?: (userId: string | null) => string | null;
    meUserId?: string | null;
    onChanged: () => void;
}

const ReviewItem: React.FC<Omit<WorkLogReviewProps, 'experiment'> & { o: LocalObservation }> = ({ o, mayReview, nameOf, meUserId, onChanged }) => {
    const language = useOptionalLanguage()?.language;
    const W = pageWords(language);
    const F = FIS_WORDS[language === 'en' ? 'en' : 'mr'];
    const [keeping, setKeeping] = useState(false);
    const [busy, setBusy] = useState(false);
    const decide = async (decision: 'keep' | 'notThis', outcome: OutcomeType | null) => {
        if (busy) return;
        setBusy(true);
        try {
            await reviewObservation({ experimentId: o.experimentId, observationId: o.id, decision, outcome });
        } finally {
            onChanged();
        }
    };
    const who = o.byUserId === null || o.byUserId === meUserId ? W.page.byYou : (nameOf?.(o.byUserId) ?? W.page.byOther);
    const date = W.date(o.recordedAtUtc.slice(0, 10));
    return (
        <GlassCard testId={`review-item-${o.id}`}>
            <div className="flex flex-wrap items-center gap-2">
                {o.source === 'work_log' ? <Tag kind="workLog" /> : <Chip tone="amber">{W.review.sathiCheck}</Chip>}
                <span className="text-[13px] font-bold text-stone-600">{who} · {date}</span>
            </div>
            {o.said && <p className="m-0 mt-2 text-[16px] font-bold leading-snug text-stone-900">{o.said}</p>}
            {o.reading && o.reading.measurements.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-2">
                    {o.reading.measurements.map(m => (
                        <span key={`${m.label}-${m.value}`} className="rounded-xl bg-stone-100 px-2.5 py-1 text-[13px] font-bold text-stone-800">{m.label} · {m.value}</span>
                    ))}
                </div>
            )}
            {!mayReview && <p data-testid={`review-pending-${o.id}`} className="m-0 mt-2 text-[13.5px] font-bold text-amber-800">{W.review.pendingReview}</p>}
            {mayReview && !keeping && (
                <div className="mt-3 space-y-2">
                    <BigButton onClick={() => setKeeping(true)} testId={`review-keep-${o.id}`} disabled={busy}>{W.review.keep}</BigButton>
                    <BigButton onClick={() => { void decide('notThis', null); }} tone="white" testId={`review-not-${o.id}`} disabled={busy}>{W.review.notThis}</BigButton>
                </div>
            )}
            {mayReview && keeping && (
                <div className="mt-3 space-y-2">
                    <p className="m-0 text-[13.5px] font-extrabold text-stone-700">{W.review.pickOutcome}</p>
                    <Tiles options={outcomeChoices(o.dayNumber).map(k => ({ key: k, label: F.outcomes[k] }))} cols={2} small disabled={busy}
                        onPick={k => { void decide('keep', k as OutcomeType); }} testId={`review-outcome-${o.id}`} />
                </div>
            )}
        </GlassCard>
    );
};

export const WorkLogReview: React.FC<WorkLogReviewProps> = ({ experiment, ...rest }) => {
    const W = pageWords(useOptionalLanguage()?.language);
    const items = toReview(experiment);
    if (items.length === 0) return null;
    return (
        <div data-testid="worklog-review" className="space-y-2">
            <SectionHead title={W.review.title} />
            {items.map(o => <ReviewItem key={o.id} o={o} {...rest} />)}
        </div>
    );
};

export default WorkLogReview;
