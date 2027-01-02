/**
 * S5 stage 1 (D-206) - the dashed amber block of rate-list estimates, KEPT APART from confirmed money (P1: Phase 2 never impersonates Phase 1):
 * the result screen's "दरपत्रकातून अंदाज" (`RateEstimateBlock`) and the money home's "दरपत्रकातून अंदाजे खर्च" (`MachineEstimateCard`) are this one
 * block with their own title. Never a money entry, never in any total, never written to a record; its last line says so.
 * Nothing at all for a seat that reads no work rates, or when there is nothing to show.
 */
import React, { useState } from 'react';
import { useOptionalLanguage } from '../../../i18n/LanguageContext';
import type { DailyLog } from '../../../domain/types/log.types';
import { getDatabase } from '../../../infrastructure/storage/DexieDatabase';
import { moreShownText } from '../../context/components/plotSelectorRules';
import { rateRupees } from '../farmRates/farmRateFormat';
import { machineRateWords } from '../machineRates/machineRateWords';
import { confirmEstimate, markIsBuildable, type ConfirmOutcome, type ShownEstimate } from './confirmEstimate';
import { EstimateLine, UnsentConfirmLine, type ConfirmOffer } from './EstimateLine';
import { estimateWords } from './estimateWords';
import { useRateConfirmSaver, type RateConfirmSaver } from './rateConfirmSaver';
import { estimatedTotal } from './recordEstimate';
import { useRecordEstimates } from './useRecordEstimates';
import { getSessionUserId } from '../../../infrastructure/storage/AuthTokenStore';
import { useOwnEntries } from '../../approval/ownEntry';

export interface EstimatesPanelProps {
    farmId: string | null;
    logs: readonly DailyLog[];
    title: string;
    testId: string;
    /** The money home adds the estimated total (apart, never in "एकूण खर्च") and folds long lists. */
    homeView?: boolean;
    /** What a confirm saves through; default: the app router's edit path (`rateConfirmSaver`). Test seam. */
    save?: RateConfirmSaver | null;
}

/** Lines drawn on the money home before "आणखी N दाखवा". */
const SHOWN = 5;

export const EstimatesPanel: React.FC<EstimatesPanelProps> = ({ farmId, logs, title, testId, homeView = false, save }) => {
    const language = useOptionalLanguage()?.language ?? 'mr';
    const view = useRecordEstimates(farmId, logs);
    const [showAll, setShowAll] = useState(false);
    const routerSaver = useRateConfirmSaver();
    const saver = save === undefined ? routerSaver : save;
    // R18 W6.1 (D-244) — his own record's cost he makes पक्का; someone else's he approves (मंजूर). The block's last line: पक्का only when every
    // record in it is his own.
    const isOwn = useOwnEntries([...view.estimates.map(e => e.logId), ...view.unsent.map(u => u.logId)], logs, getSessionUserId());
    const allOwn = [...view.estimates, ...view.unsent].every(e => isOwn(e.logId));
    const blockWords = estimateWords(language, allOwn);

    if (view.readsRates === false || (view.estimates.length === 0 && view.unsent.length === 0)) return null;
    const drawn = homeView && !showAll ? view.estimates.slice(0, SHOWN) : view.estimates;
    const total = homeView ? estimatedTotal(view.estimates) : null;

    // Review B004: "who confirms it" is said ONLY to a seat the server would refuse (no right by its rule). A button only where a confirm can
    // be saved: the right, a save path, and a mark the server will take (his machine line by its own id, not yet confirmed, a decided
    // place). Anything else (rights not known yet, no save path yet, a mark that cannot be built) says nothing - never a false "no right".
    const offerOf = (estimate: (typeof view.estimates)[number]): ConfirmOffer => {
        if (view.mayConfirm === false) return 'noRight';
        const log = logs.find(l => l.id === estimate.logId);
        return view.mayConfirm === true && !!saver && !!log && estimate.kind === 'estimate' && markIsBuildable(estimate, log) ? 'confirm' : 'quiet';
    };
    const onConfirm = async (shown: ShownEstimate, amount: number, reason?: string): Promise<ConfirmOutcome> => {
        const log = logs.find(l => l.id === shown.logId);
        if (!saver || !log) return { kind: 'failed' };
        return confirmEstimate({ ...saver, language: language === 'en' ? 'en' : 'mr' }, {
            log, shown, amount, reason, recompute: stored => view.recompute(shown.logId, shown.forLineId, stored),
            current: async () => (await getDatabase().logs.get(shown.logId))?.log as DailyLog | undefined,
        });
    };

    return (
        <section className="rounded-3xl border-2 border-dashed border-amber-300 bg-amber-50/80 p-3.5" data-testid={testId}>
            <p className="m-0 text-[16px] font-extrabold text-stone-900">{title}</p>
            <ul className="m-0 mt-2 list-none space-y-2 p-0">
                {view.unsent.map(item => <UnsentConfirmLine key={item.key} item={item} language={language} testId={`${testId}-held-${item.key}`} own={isOwn(item.logId)} />)}
                {drawn.map(estimate => (
                    <EstimateLine key={estimate.key} estimate={estimate} language={language} offer={offerOf(estimate)}
                        onConfirm={onConfirm} testId={`${testId}-${estimate.key}`} own={isOwn(estimate.logId)} />
                ))}
            </ul>
            {view.estimates.length > drawn.length && (
                <button type="button" onClick={() => setShowAll(true)} data-testid={`${testId}-more`}
                    className="mt-2 inline-flex min-h-[44px] w-full items-center justify-center rounded-xl border-2 border-amber-700 bg-white px-3 text-[14.5px] font-extrabold text-amber-800">
                    {moreShownText(view.estimates.length - drawn.length, language)}
                </button>
            )}
            {total !== null && (
                <p className="m-0 mt-2 text-right text-[15px] font-extrabold text-amber-900" data-testid={`${testId}-total`}>{machineRateWords(language).estimatedTotal(rateRupees(total))}</p>
            )}
            <p className="m-0 mt-1.5 text-[12.5px] font-bold leading-snug text-stone-700" data-testid={`${testId}-apart`}>{blockWords.apart}</p>
        </section>
    );
};
