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
 */

import React from 'react';
import { AlertTriangle, MapPin, X } from 'lucide-react';
import { PlotMap } from '../../context/components/PlotMap';
import type { BoundaryScreenProps } from '../../mapping/boundary/BoundaryScreen';
import { boundaryFont, boundaryLanguageOf, boundaryWords } from '../../mapping/boundary/boundaryWords';
import { useOptionalLanguage } from '../../../i18n/LanguageContext';

export interface BoundaryMapModalProps extends Omit<BoundaryScreenProps, 'onDone'> {
    headerCaption: string;          // small grey caption row, e.g. "Farm · My Farm" or "Crop · Plot"
    headerTitle: string;            // bold title, e.g. "Farm boundary"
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
    return (
        <div className="fixed inset-0 z-[60] bg-slate-900/50 backdrop-blur-sm animate-in fade-in lg:flex lg:items-center lg:justify-center lg:p-6" style={{ fontFamily: boundaryFont(lang) }}>
            <div className="bg-white h-full w-full flex flex-col overflow-hidden lg:h-[92vh] lg:max-w-3xl lg:rounded-3xl lg:shadow-2xl">
                <div className="flex-shrink-0 bg-white/95 backdrop-blur-md border-b border-slate-100 px-4 py-2 flex items-center justify-between">
                    <div className="flex items-center gap-2.5 min-w-0">
                        <div className="bg-emerald-100 text-emerald-600 p-1.5 rounded-lg flex-shrink-0">
                            <MapPin size={16} />
                        </div>
                        <div className="leading-tight min-w-0">
                            <p className="text-[12px] text-slate-500 truncate">{headerCaption}</p>
                            <p className="text-[15px] font-bold text-slate-900">{headerTitle}</p>
                        </div>
                    </div>
                    <button
                        onClick={onClose}
                        className="grid h-12 w-12 flex-shrink-0 place-items-center rounded-full text-slate-500 hover:bg-slate-100"
                        aria-label={words.close}
                        disabled={closeDisabled}
                    >
                        <X size={22} />
                    </button>
                </div>
                {error && (
                    <div className="flex-shrink-0 bg-red-50 border-b border-red-100 px-4 py-2 text-[13px] font-bold text-red-700 flex items-center gap-2" data-testid="boundary-farm-error">
                        {/* The server's own sentence is English: a Marathi screen says it in Marathi. */}
                        <AlertTriangle size={14} /> {lang === 'en' ? error : words.farmSaveFailed}
                    </div>
                )}
                <div className="flex-1 min-h-0">
                    <PlotMap {...screen} />
                </div>
            </div>
        </div>
    );
};
