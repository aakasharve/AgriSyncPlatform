/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: register S10 d (TEST-APP-COMPLETION-2026-12-04; founder D-149 part 5) - PROPOSED, awaiting the founder's approval: under a
 * recording on आढावा, a button that names who approved it (or who raised a शंका). A tap shows who recorded it and when, and who
 * decided and when. The facts are `approvalTrail`'s: nothing is shown that the phone does not hold, and nothing about "seen".
 */
import React, { useState } from 'react';
import { MessageSquare, ShieldCheck } from 'lucide-react';
import { getDateKey } from '../../core/domain/services/DateKeyService';
import type { Language } from '../../i18n/language';
import { useOptionalLanguage } from '../../i18n/LanguageContext';
import { recordedLineOf, stepLineOf, type ApprovalStep, type ApprovalTrail } from './approvalTrail';
import { approvalWords, workDateIn } from './approvalWords';

const LOOK: Readonly<Record<ApprovalStep['kind'], string>> = {
    approved: 'border-emerald-300 bg-emerald-50 text-emerald-900',
    doubt: 'border-amber-300 bg-amber-50 text-amber-900',
};

export const ApprovalTrailChip: React.FC<{ trail: ApprovalTrail; testId: string }> = ({ trail, testId }) => {
    const language: Language = useOptionalLanguage()?.language === 'en' ? 'en' : 'mr';
    const words = approvalWords(language);
    const [open, setOpen] = useState(false);
    // R18: his name when this phone holds it; else "मालकाने मंजूर केलं" for the owner; else no name - never "अज्ञात".
    const lineOf = (s: ApprovalStep) => stepLineOf(s, words);
    /** " · आज" / " · २ डिसेंबर"; nothing when the time is not held. */
    const when = (iso: string | undefined) => (iso && !Number.isNaN(Date.parse(iso)) ? ` · ${workDateIn(getDateKey(iso), language)}` : '');
    return (
        <div className="mt-2" data-testid={testId}>
            <div className="flex flex-wrap gap-1.5">
                {trail.steps.map((s, i) => (
                    <button key={`${s.kind}-${i}`} type="button" aria-expanded={open} onClick={() => setOpen(o => !o)} data-testid={`${testId}-${s.kind}`}
                        className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-full border px-3 text-left text-[13.5px] font-extrabold [overflow-wrap:anywhere] ${LOOK[s.kind]}`}>
                        {s.kind === 'approved' ? <ShieldCheck size={15} aria-hidden="true" className="shrink-0" /> : <MessageSquare size={15} aria-hidden="true" className="shrink-0" />}
                        {lineOf(s)}
                    </button>
                ))}
            </div>
            {open && (
                <div className="mt-1.5 space-y-1 rounded-xl bg-stone-50 px-3 py-2 text-[13.5px] font-bold leading-snug text-stone-800 [overflow-wrap:anywhere]" data-testid={`${testId}-detail`}>
                    <p className="m-0">{recordedLineOf(trail, words)}{when(trail.recordedAtISO)}</p>
                    {trail.steps.map((s, i) => (
                        <p key={`${s.kind}-${i}`} className="m-0">
                            {lineOf(s)}{when(s.atISO)}
                            {s.reason && <span className="block font-semibold text-stone-600">{words.trailReason(s.reason)}</span>}
                        </p>
                    ))}
                </div>
            )}
        </div>
    );
};
