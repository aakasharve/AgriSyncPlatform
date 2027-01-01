/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: r18-build-plan-2026-12-31 (F3, founder: तपासणी must show what was understood, the way the speaker saw it) - under his words on
 * the opened note: "खाली सरका: यातून काय समजलं ↓", then the SAME "यातून काय समजलं" the speaker saw on his saved screen - the saved
 * screen's own rows (`SavedPartsGrid`, the `rows` look: one row per part understood, his own words under it, nothing asked for), read
 * from the record this phone holds by the result screen's own model (`buildDayView`), then ONE line "सांगितलं नाही: …".
 *
 * Money (founder 31 Dec: "money must not appear anywhere on a phone unless the owner allowed it"): a seat that may see it gets the money
 * row as he said it ("₹४०० प्रत्येकी"); nothing is ever summed (P4). A seat that may not gets no money row, every amount left out
 * (`hideMoney`), and the money part is not named as "not said" either. The products stay in their own block below (`ReviewProducts`)
 * whenever the server sent them, so they are never drawn twice.
 *
 * No record on this phone yet, or it understood nothing (`reviewDayOf` null): the note keeps today's short rows from the list (never an
 * empty section, never fewer facts than the list gave).
 */
import React from 'react';
import type { Language } from '../../../i18n/language';
import type { DailyLog } from '../../../types';
import type { ApprovalWords } from '../../approval/approvalWords';
import SavedPartsGrid from '../../logs/components/voiceFlowV2/SavedPartsGrid';
import { partNameIn } from '../../logs/components/voiceResult/partNames';
import { buildDayView, PARTS, type DayView, type PartKey } from '../../logs/components/voiceResult/resultModel';

const NOBODY = new Set<string>();

/** The record read the result screen's way (amounts left out for a seat that may not see money); null when it understood nothing. */
export function reviewDayOf(log: DailyLog | undefined, language: Language, maySeeMoney: boolean): DayView | null {
    if (!log) return null;
    const day = buildDayView([log], [], {
        youIds: NOBODY, nameOf: () => undefined, unknownLabel: '', language, nativeDigits: language !== 'en', hideMoney: !maySeeMoney,
    });
    const anything = PARTS.some(p => (maySeeMoney || p.key !== 'expense') && day.byPart[p.key].length > 0) || day.blockersNow.length > 0;
    return anything ? day : null;
}

export const ReviewUnderstood: React.FC<{
    itemId: string;
    /** `reviewDayOf` of the record this phone holds. */
    day: DayView;
    /** The speaker's name as the note shows it. */
    who: string;
    words: ApprovalWords;
    language: Language;
    maySeeMoney: boolean;
    /** The products are drawn in their own block (`ReviewProducts`): left out here. */
    productsElsewhere: boolean;
}> = ({ itemId, day, who, words, language, maySeeMoney, productsElsewhere }) => {
    const skip: PartKey[] = [...(maySeeMoney ? [] : ['expense' as const]), ...(productsElsewhere ? ['inputs' as const] : [])];
    const notSaid = day.missing.filter(k => !skip.includes(k)).map(k => partNameIn(k, language));
    return (
        <>
            <p data-testid={`review-scroll-hint-${itemId}`} className="m-0 mt-2.5 text-center text-[14.5px] font-extrabold text-emerald-800">{words.scrollToUnderstood}</p>
            <section data-testid={`review-understood-${itemId}`} className="mt-2 flex flex-col gap-2 rounded-2xl border border-emerald-100 bg-white p-3">
                <div>
                    <h3 data-testid={`review-understood-title-${itemId}`} className="m-0 text-[17px] font-extrabold text-emerald-900">{words.understoodTitle}</h3>
                    <p data-testid={`review-understood-sub-${itemId}`} className="m-0 mt-0.5 text-[14px] font-semibold leading-snug text-stone-600">{words.understoodSub(who)}</p>
                </div>
                <SavedPartsGrid day={day} look="rows" skip={skip} />
                {notSaid.length > 0 && (
                    <p data-testid={`review-understood-not-said-${itemId}`} className="m-0 text-[14.5px] font-bold text-stone-500">{words.notSaid(notSaid.join(', '))}</p>
                )}
            </section>
        </>
    );
};

export default ReviewUnderstood;
