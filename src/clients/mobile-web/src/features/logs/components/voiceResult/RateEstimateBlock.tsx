/**
 * S5 stage 1 (D-206, 29 Nov) - "दरपत्रकातून अंदाज" on the result screen, under the parts this recording added (its खर्च among them): the
 * rate-list estimate of the recording's machine lines that state no cost, with the one optional confirm. The same dashed amber block as the
 * money home's (`EstimatesPanel`); never a part entry, never in any total, never written to the record. Nothing at all for a seat that reads
 * no work rates, or when there is nothing to estimate.
 */
import React from 'react';
import { useOptionalLanguage } from '../../../../i18n/LanguageContext';
import type { DailyLog } from '../../../../domain/types/log.types';
import { EstimatesPanel } from '../../../finance/estimates/EstimatesPanel';
import { estimateWords } from '../../../finance/estimates/estimateWords';
import type { RateConfirmSaver } from '../../../finance/estimates/rateConfirmSaver';

interface RateEstimateBlockProps {
    farmId: string | null;
    /** This recording's records. */
    logs: readonly DailyLog[];
    /** Test seam: what a confirm saves through (default: the app router's edit path). */
    save?: RateConfirmSaver | null;
}

const RateEstimateBlock: React.FC<RateEstimateBlockProps> = ({ farmId, logs, save }) => {
    const language = useOptionalLanguage()?.language ?? 'mr';
    return <EstimatesPanel farmId={farmId} logs={logs} title={estimateWords(language).blockTitle} testId="vr-rate-estimate" save={save} />;
};

export default RateEstimateBlock;
