/**
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 — pilot lane RATE (founder 27 Nov, answer 7: "the machine cost reads the rate card");
 * widened by S5 stage 1 (D-206, 29 Nov). The "अंदाजे" cost of the open farm's records from the farm's rate list, on the money home, KEPT APART
 * from confirmed money (P1): "दरपत्रकातून अंदाजे खर्च", its own dashed amber card under the money home's figures; never added to "एकूण खर्च",
 * never a money entry, never written to a record (P7) - until a person with owner authority confirms a line ("हा खर्च बरोबर"), and then the
 * SERVER makes that money. The rule and the lines: `estimates/recordEstimate.ts`, `estimates/EstimatesPanel.tsx`.
 * Nothing to estimate, the farm's set not received, or a seat that does not read work rates (the server's rule): no card at all.
 */
import React from 'react';
import { useOptionalLanguage } from '../../../i18n/LanguageContext';
import type { DailyLog } from '../../../types';
import { EstimatesPanel } from '../estimates/EstimatesPanel';
import { estimateWords } from '../estimates/estimateWords';
import type { RateConfirmSaver } from '../estimates/rateConfirmSaver';

interface MachineEstimateCardProps {
    farmId: string | null;
    /** The open farm's records (the app's one record list for the farm in the header). */
    logs: readonly DailyLog[];
    /** Test seam: what a confirm saves through (default: the app router's edit path). */
    save?: RateConfirmSaver | null;
}

export const MachineEstimateCard: React.FC<MachineEstimateCardProps> = ({ farmId, logs, save }) => {
    const language = useOptionalLanguage()?.language ?? 'mr';
    return <EstimatesPanel farmId={farmId} logs={logs} title={estimateWords(language).homeTitle} testId="machine-estimate" homeView save={save} />;
};
