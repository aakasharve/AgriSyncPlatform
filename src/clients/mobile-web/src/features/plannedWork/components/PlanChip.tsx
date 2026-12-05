/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-redesign-real-integration-2026-10-25 (lane L8c-2) - the preview's tap chip (`postVoiceResult/PlanWork.tsx`), shared by the
 * form's questions. 44 px high, a tick when chosen.
 */
import React from 'react';
import { Check } from 'lucide-react';
import type { PlanRowMark } from '../planHeard';

export const PlanChip: React.FC<{
    on: boolean;
    onClick: () => void;
    children: React.ReactNode;
    testId?: string;
    tone?: 'blue' | 'amber';
}> = ({ on, onClick, children, testId, tone = 'blue' }) => (
    <button type="button" onClick={onClick} aria-pressed={on} data-testid={testId}
        className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-full border-2 px-3.5 text-[15px] font-extrabold active:scale-95 ${on
            ? tone === 'amber' ? 'border-amber-600 bg-amber-500 text-white' : 'border-[#1448E6] bg-[#1448E6] text-white'
            : 'border-stone-300 bg-white text-stone-800'}`}>
        {on && <Check size={16} strokeWidth={4} aria-hidden="true" />}{children}
    </button>
);

export const PlanQuestion: React.FC<{ children: React.ReactNode; hint?: string }> = ({ children, hint }) => (
    <div className="mb-1.5">
        <h4 className="m-0 text-[17px] font-extrabold text-stone-900">{children}</h4>
        {hint && <p className="m-0 text-[12px] font-semibold text-stone-600">{hint}</p>}
    </div>
);

/**
 * One question of the form. After he has spoken it carries the approved drawing's mark (the spoken-plan card, 23 Nov): a green "ऐकलं",
 * or a blue "सांगा" on an amber row for what is still missing, or a blue "बदला" for what is filled but was not heard. No mark = as before.
 */
export const PlanRow: React.FC<{
    name: 'where' | 'when' | 'who' | 'count';
    question: React.ReactNode;
    mark: PlanRowMark | null;
    markWords: Record<PlanRowMark, string>;
    testId?: string;
    children: React.ReactNode;
}> = ({ name, question, mark, markWords, testId, children }) => (
    <div data-testid={testId}>
        <div data-testid={`plan-row-${name}`} data-mark={mark ?? undefined}
            className={mark === 'say' ? 'rounded-2xl border-2 border-[#FBBF24] bg-[#FFFBEB] p-2' : undefined}>
            <div className="flex items-start justify-between gap-2">
                <PlanQuestion>{question}</PlanQuestion>
                {mark && (
                    <span data-testid={`plan-mark-${name}`}
                        className={`mt-0.5 shrink-0 rounded-full px-[7px] py-px text-[11px] font-black ${mark === 'heard' ? 'bg-[#D1FAE5] text-[#065F46]' : 'bg-[#EFF6FF] text-[#1E3A8A]'}`}>
                        {markWords[mark]}
                    </span>
                )}
            </div>
            {children}
        </div>
    </div>
);
