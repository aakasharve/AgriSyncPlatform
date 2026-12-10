/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (pilot APK day 10 Dec, lane B2; the drawing's "नमुना प्लॉट" screen) - "नमुना पहा": two sample
 * plots, each clearly marked "नमुना", with ONE thing the farmer can change: the crop's name. They are not plots (see `samplePlots.ts`): nothing
 * here touches the farm's crops, the sync queue or any total. "बोलायला सुरुवात करा" opens the recorder on the WHOLE FARM, because that is where a
 * spoken record is saved; the page says so in its last line.
 */
import React, { useEffect, useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import { Tap } from '../../shared/components/ui/placeUi';
import { CropPicture } from '../profile/components/CropMasterPicker';
import { cropByName } from '../../domain/crops/cropMaster';
import { ensureSamplePlots, renameSamplePlot, SAMPLE_DEFAULTS, SAMPLE_NAME_MAX, type SamplePlot } from './samplePlots';
import { plotCardsWords, type PlotCardsLanguage } from './plotCardsWords';

/** The master crop whose picture each sample uses. */
const PICTURE_OF: Record<SamplePlot['cropKey'], string> = { grape: 'Grapes', pom: 'Pomegranate' };
/** In English mode the two first names are shown in English; a name the farmer typed is shown as he typed it. */
const ENGLISH_OF_DEFAULT: Record<string, string> = Object.fromEntries(SAMPLE_DEFAULTS.map(d => [d.name, d.cropKey === 'grape' ? 'Grapes' : 'Pomegranate']));
export const sampleNameShown = (name: string, language: PlotCardsLanguage): string => (language === 'en' ? ENGLISH_OF_DEFAULT[name] ?? name : name);

export interface SampleTourProps {
    farmId: string | null;
    language: PlotCardsLanguage;
    onClose: () => void;
    /** "बोलायला सुरुवात करा": the recorder on the whole farm. */
    onSpeak: () => void;
    /** "तुमच्या शेतातला खरा प्लॉट जोडा": the add-plot cards. */
    onAddReal: () => void;
}

export const SampleTour: React.FC<SampleTourProps> = ({ farmId, language, onClose, onSpeak, onAddReal }) => {
    const w = plotCardsWords(language);
    const [plots, setPlots] = useState<SamplePlot[]>([]);
    const [typed, setTyped] = useState<Record<string, string>>({});

    useEffect(() => {
        let alive = true;
        void ensureSamplePlots(farmId).then(made => { if (alive) setPlots(made); });
        return () => { alive = false; };
    }, [farmId]);

    const commit = async (plot: SamplePlot) => {
        const next = typed[plot.id];
        if (next === undefined) return;
        const changed = await renameSamplePlot(plot.id, next);
        setPlots(changed);
        setTyped(prev => { const { [plot.id]: _gone, ...rest } = prev; return rest; });
    };

    return (
        <div className="fixed inset-0 z-[60] flex flex-col overflow-y-auto bg-stone-50" data-testid="sample-tour">
            <div className="flex items-center gap-2 px-3 pt-3">
                <Tap onClick={onClose} data-testid="sample-back" className="flex min-h-[44px] items-center gap-1 rounded-full px-3 text-[15px] font-extrabold text-emerald-800">
                    <ArrowLeft size={18} aria-hidden="true" />{w.back.replace('← ', '')}
                </Tap>
            </div>
            <div className="flex flex-1 flex-col gap-3 p-4">
                <h2 className="m-0 text-[22px] font-extrabold text-stone-900">{w.sample.title}</h2>
                <div className="rounded-2xl bg-amber-50 p-3 text-[15px] font-bold text-amber-900 ring-1 ring-amber-200" data-testid="sample-note">{w.sample.note}</div>
                {plots.map(plot => {
                    const row = cropByName(PICTURE_OF[plot.cropKey]);
                    const shown = typed[plot.id] ?? sampleNameShown(plot.name, language);
                    return (
                        <div key={plot.id} className="flex gap-3 rounded-2xl bg-white p-3 ring-1 ring-stone-200" data-testid={`sample-plot-${plot.cropKey}`}>
                            {row && <CropPicture row={row} size={480} className="h-[84px] w-[84px] shrink-0 rounded-xl" />}
                            <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                                <span className="w-fit rounded-full bg-amber-100 px-3 py-0.5 text-[13px] font-extrabold text-amber-900" data-testid={`sample-badge-${plot.cropKey}`}>{w.sample.badge}</span>
                                <input
                                    value={shown}
                                    maxLength={SAMPLE_NAME_MAX}
                                    aria-label={w.sample.cropNameLabel}
                                    data-testid={`sample-name-${plot.cropKey}`}
                                    onChange={e => setTyped(prev => ({ ...prev, [plot.id]: e.target.value }))}
                                    onBlur={() => { void commit(plot); }}
                                    onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
                                    className="min-h-[44px] w-full rounded-xl border border-stone-300 px-3 text-[17px] font-bold text-stone-900"
                                />
                                <small className="text-[13px] font-semibold text-stone-600">{w.sample.shows}</small>
                            </div>
                        </div>
                    );
                })}
                <p className="m-0 text-[14px] font-semibold text-stone-600" data-testid="sample-whole-farm">{w.sample.spokenOnFarm}</p>
                <div className="flex-1" />
                <Tap onClick={onSpeak} data-testid="sample-speak" className="min-h-[56px] w-full rounded-full bg-emerald-700 text-[17px] font-extrabold text-white">{w.sample.speak}</Tap>
                <Tap onClick={onAddReal} data-testid="sample-add-real" className="min-h-[48px] w-full rounded-full text-[16px] font-extrabold text-emerald-800">{w.sample.addReal}</Tap>
            </div>
        </div>
    );
};

export default SampleTour;
