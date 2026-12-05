/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-s4p-5dec (founder D-205 = 1; audit 29 Nov A6, A7) - the two small pieces आढावा draws where ONE record
 * over several plots shows on a plot: the mark on a value or a time that belongs to the whole record, and the note that
 * says it is one record of N plots, with this plot's own row under it. Words PROPOSED (`sharedRecordWords`).
 */
import React from 'react';
import { useOptionalLanguage } from '../../../i18n/LanguageContext';
import type { PlotRowContext } from './plotRecordContext';
import { oneRecordText, sharedTagText } from './sharedRecordWords';

/** "३ प्लॉट एकत्र". */
export const SharedTag: React.FC<{ plots: number; testId?: string }> = ({ plots, testId }) => {
    const language = useOptionalLanguage()?.language;
    return (
        <span data-testid={testId} data-part="shared-tag" className="inline-flex shrink-0 items-center rounded-md bg-stone-100 px-1.5 py-0.5 text-[11.5px] font-extrabold text-stone-700 ring-1 ring-stone-200">
            {sharedTagText(plots, language)}
        </span>
    );
};

/** "३ प्लॉटची एकच नोंद · आकडे सगळ्यांचे मिळून". */
export const SharedLine: React.FC<{ plots: number; testId?: string }> = ({ plots, testId }) => {
    const language = useOptionalLanguage()?.language;
    return <span data-testid={testId} className="block text-[13px] font-extrabold leading-snug text-stone-700">{oneRecordText(plots, language)}</span>;
};

/** This plot's own row for the record. Nothing is drawn when the row has nothing to say. */
export const RowContext: React.FC<{ context?: PlotRowContext; testId?: string }> = ({ context, testId }) => (context
    ? (
        <span data-testid={testId} className="mt-1 block text-[13.5px] font-bold leading-snug text-stone-800">
            {context.plotLine && <span className="block">{context.plotLine}</span>}
            {context.scheduleLine && <span className="block">{context.scheduleLine}</span>}
            {context.scheduleNote && <span className="block text-[12.5px] text-stone-600">{context.scheduleNote}</span>}
        </span>
    )
    : null);
