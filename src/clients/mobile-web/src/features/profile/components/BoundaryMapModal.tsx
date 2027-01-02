/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Sub-plan 04 Task 6 — extracted from ProfilePage.tsx.
 *
 * Shared full-bleed-on-mobile / centered-dialog-on-lg map overlay used
 * for both plot-boundary and farm-boundary drawing flows. The original
 * ProfilePage rendered two near-identical inline blocks; this is the
 * single source.
 *
 * R18 W9 (r18-build-plan-2026-12-31, D-245; the approved boundary page): the name in the one title band (the plot under
 * it), and no cross at the top - the way back is the boundary screen's one मागे strip at the bottom, which steps back
 * through the screen and, on its first step, closes here (asking first when corners would be lost).
 */

import React from 'react';
import { AlertTriangle, MapPin } from 'lucide-react';
import { PlotMap } from '../../context/components/PlotMap';
import type { BoundaryScreenProps } from '../../mapping/boundary/BoundaryScreen';
import { boundaryFont, boundaryLanguageOf, boundaryWords } from '../../mapping/boundary/boundaryWords';
import { useOptionalLanguage } from '../../../i18n/LanguageContext';
import { useBackDismiss } from '../../../core/navigation/useBackDismiss';
import { TitleBand } from '../../../shared/components/ui/TitleBand';

export interface BoundaryMapModalProps extends Omit<BoundaryScreenProps, 'onDone' | 'onUnsavedChange' | 'onClose'> {
    headerCaption: string;          // the line under the name, e.g. "Farm · My Farm" or "Crop · Plot"
    headerTitle: string;            // the name in the title band, e.g. "Farm boundary"
    onClose: () => void;
    onDone: () => void;
    closeDisabled?: boolean;
    error?: string | null;
}

export const BoundaryMapModal: React.FC<BoundaryMapModalProps> = ({
    headerCaption,
    headerTitle,
    onClose,
    closeDisabled = false,
    error = null,
    ...screen
}) => {
    const lang = boundaryLanguageOf(useOptionalLanguage()?.language);
    const words = boundaryWords(lang);
    const [unsaved, setUnsaved] = React.useState(false);
    const [asking, setAsking] = React.useState(false);
    // The मागे strip and the phone's Back must not throw away a walked field without asking.
    const requestClose = () => {
        if (closeDisabled) return;
        if (unsaved) setAsking(true);
        else onClose();
    };
    useBackDismiss(true, requestClose);
    return (
        <div className="fixed inset-0 z-[60] bg-slate-900/50 backdrop-blur-sm animate-in fade-in lg:flex lg:items-center lg:justify-center lg:p-6" style={{ fontFamily: boundaryFont(lang) }}>
            <div className="bg-white h-full w-full flex flex-col overflow-hidden lg:h-[92vh] lg:max-w-3xl lg:rounded-3xl lg:shadow-2xl">
                <div className="flex-shrink-0">
                    <TitleBand
                        title={headerTitle}
                        sub={headerCaption}
                        testId="boundary-title"
                        left={(
                            <span className="grid h-[38px] w-[38px] place-items-center rounded-[13px] bg-emerald-100 text-emerald-800" aria-hidden="true">
                                <MapPin size={18} />
                            </span>
                        )}
                    />
                </div>
                {asking && unsaved && (
                    <div className="flex-shrink-0 border-b border-amber-200 bg-amber-50 px-4 py-2.5" data-testid="boundary-close-ask">
                        <p className="m-0 text-[15px] font-extrabold text-amber-900">{words.discardAsk}</p>
                        <div className="mt-2 grid grid-cols-2 gap-2">
                            <button type="button" onClick={() => setAsking(false)} data-testid="boundary-close-no"
                                className="min-h-[48px] rounded-full bg-white text-[15px] font-extrabold text-stone-800 ring-1 ring-stone-300">{words.discardNo}</button>
                            <button type="button" onClick={onClose} data-testid="boundary-close-yes"
                                className="min-h-[48px] rounded-full bg-amber-700 text-[15px] font-extrabold text-white">{words.discardYes}</button>
                        </div>
                    </div>
                )}
                {error && (
                    <div className="flex-shrink-0 bg-red-50 border-b border-red-100 px-4 py-2 text-[13px] font-bold text-red-700 flex items-center gap-2" data-testid="boundary-farm-error">
                        {/* The server's own sentence is English: a Marathi screen says it in Marathi. */}
                        <AlertTriangle size={14} /> {lang === 'en' ? error : words.farmSaveFailed}
                    </div>
                )}
                <div className="flex-1 min-h-0">
                    <PlotMap {...screen} onClose={requestClose} onUnsavedChange={setUnsaved} />
                </div>
            </div>
        </div>
    );
};
