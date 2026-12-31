/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-redesign-real-integration-2026-10-25 (lane CMP-T v4; D-68, D-83 = 1, D-104, D-139 fifth note / F259; P4, P5, P9, P10)
 *
 * तुलना, drawn from the SERVER's read (`GET /shramsafal/farms/{farmId}/compare`, `useFarmCompare`): the phone does not compare its own logs
 * any more (the old engine files stay in the tree, unreferenced by this page, for the later clean-up lane).
 *
 *   Screen 1 = the log page's own crop -> plot selector (`CropSelector`, stepper layout, Sathi asks "कोणत्या पिकाची तुलना पाहायची ?"):
 *              a crop with ONE plot opens the compare straight away (the stepper chooses its only plot for him); a tap on a plot opens it.
 *   Screen 2 = `CompareView`: the crop+plot chip (tap = back to the selector), the stage line, the primary card, the other schedules, the
 *              four category tiles, the sheets.
 *
 * तुलना is a HOME TAB (PLR-D9 N5): no back arrow of its own. A worker does not reach this tab (`core/navigation/hiddenViews.ts`, unchanged;
 * the server refuses anyway). `logs` and `onTellPlot` / `onTell` are kept in the props for the caller; nothing here reads the phone's logs.
 */
import React, { useMemo, useState } from 'react';
import { ChevronRight, X } from 'lucide-react';
import { BackStrip } from '../../shared/components/ui/BackStrip';
import { TitleBand } from '../../shared/components/ui/TitleBand';
import type { CropProfile, DailyLog, FarmerProfile, Plot } from '../../types';
import { useOptionalLanguage } from '../../i18n/LanguageContext';
import { useOptionalFarmContext } from '../../core/session/FarmContext';
import { SessionStore } from '../../infrastructure/storage/SessionStore';
import { cropNameIn } from '../../shared/names/namesIn';
import CropSelector from '../context/components/CropSelector';
import { SathiAskBand } from '../logs/components/entry/SathiAskBand';
import { useFarmCompare } from './data/compareClient';
import { SANS_FONT } from './compareBits';
import { compareWords } from './compareWords';
import CompareView from './CompareView';
import PlotCompareTable from './PlotCompareTable';

interface Props {
    /** Kept for callers; the page reads each crop's own plots. */
    plots?: Plot[];
    crops: CropProfile[];
    /** Kept for callers; the phone's logs are not read (the server counts). */
    logs?: DailyLog[];
    onTellPlot?: (cropId: string, plotId: string) => void;
    onTell?: () => void;
    /** "शेड्यूल निवडा": the real शेड्यूल page (the planning route). */
    onOpenSchedule?: () => void;
    /** The farmer's profile, for the mic's parse (the same one the log's recorder is given). */
    farmerProfile?: FarmerProfile;
}

/** What the page shows: the picker, the ticked plots side by side (R18 W8.2), or one plot's full comparison (`fromCards`: मागे goes back to the table). */
type View = { kind: 'pick' } | { kind: 'cards' } | { kind: 'full'; plotId: string; fromCards: boolean; auto: boolean };

export const ComparePage: React.FC<Props> = ({ crops = [], onOpenSchedule, farmerProfile }) => {
    const language = useOptionalLanguage()?.language;
    const words = compareWords(language);
    const farm = useOptionalFarmContext();
    const farmId = farm?.currentFarmId ?? SessionStore.getCurrentFarmId() ?? null;
    const answer = useFarmCompare(farmId);

    const [view, setView] = useState<View>({ kind: 'pick' });
    const [chosenCrops, setChosenCrops] = useState<string[]>([]);
    const [chosenPlots, setChosenPlots] = useState<Record<string, string[]>>({});

    // one crop at a time (the "+" is hidden): its ticked plots, in the crop's own order
    const cropId = chosenCrops[0] ?? null;
    const crop = cropId ? crops.find(c => c.id === cropId) ?? null : null;
    const ticked = useMemo(() => {
        const ids = new Set(cropId ? chosenPlots[cropId] ?? [] : []);
        return (crop?.plots ?? []).filter(p => ids.has(p.id)).map(p => ({ plotId: p.id, name: p.name }));
    }, [crop, cropId, chosenPlots]);
    const cropName = crop ? cropNameIn(crop.name, language ?? 'mr', crop.masterId) : '';
    const fullPlotId = view.kind === 'full' ? view.plotId : null;
    const chip = view.kind === 'cards'
        ? `${cropName} · ${ticked.map(p => p.name).join(', ')}`
        : `${cropName} · ${crop?.plots.find(p => p.id === fullPlotId)?.name ?? ''}`;
    const compare = answer?.kind === 'compare' ? answer : null;
    const plot = useMemo(() => (fullPlotId && compare ? compare.compare.plots.find(p => p.plotId === fullPlotId) ?? null : null), [fullPlotId, compare]);

    // back to the picker: the ticks stay (the stepper opens on the plot step when a crop is chosen), except after a crop with ONE plot opened itself
    const backToSelector = () => {
        if (view.kind === 'full' && view.auto) { setChosenCrops([]); setChosenPlots({}); }
        setView({ kind: 'pick' });
    };
    const onSelect = (cropIds: string[], plots: Record<string, string[]>) => {
        setChosenCrops(cropIds);
        setChosenPlots(plots);
        // a crop with ONE plot opens the compare straight away (the stepper chooses its only plot for him); with several plots a tick only ticks
        const only = cropIds.length === 1 ? crops.find(c => c.id === cropIds[0]) : undefined;
        const first = only?.plots.length === 1 ? plots[only.id]?.[0] : undefined;
        if (only && first) setView({ kind: 'full', plotId: first, fromCards: false, auto: true });
    };
    const untick = (plotId: string) => {
        if (!cropId) return;
        onSelect(chosenCrops, { ...chosenPlots, [cropId]: (chosenPlots[cropId] ?? []).filter(id => id !== plotId) });
    };
    const go = () => {
        if (ticked.length === 1) setView({ kind: 'full', plotId: ticked[0].plotId, fromCards: false, auto: false });
        else if (ticked.length > 1) setView({ kind: 'cards' });
    };

    const tray = ticked.length > 0 ? (
        <div className="mt-3 flex items-center gap-2 rounded-2xl border-2 border-emerald-700 bg-white px-3 py-2 shadow-md" data-testid="compare-tray">
            <div className="min-w-0 flex-1">
                <b className="block text-[14px] text-stone-800">{words.trayTitle(ticked.length)}</b>
                <div className="mt-1 flex flex-wrap gap-1.5">
                    {ticked.map(p => (
                        <button key={p.plotId} type="button" onClick={() => untick(p.plotId)} aria-label={words.trayRemove(p.name)} data-testid={`compare-tray-chip-${p.plotId}`}
                            className="inline-flex min-h-[48px] items-center gap-1.5 rounded-full border-2 border-emerald-700 bg-emerald-50 px-3 text-[16px] font-extrabold text-emerald-900">
                            {p.name}<X size={16} strokeWidth={3} aria-hidden="true" />
                        </button>
                    ))}
                </div>
            </div>
            <button type="button" onClick={go} data-testid="compare-tray-go"
                className="inline-flex min-h-[48px] shrink-0 items-center gap-1 rounded-2xl bg-emerald-700 px-4 text-[17px] font-extrabold text-white">
                {words.goCompare}<ChevronRight size={18} strokeWidth={3} aria-hidden="true" />
            </button>
        </div>
    ) : null;

    let body: React.ReactNode;
    if (crops.length === 0) {
        body = <p className="m-3 rounded-2xl bg-white p-4 text-[16px] font-bold leading-snug text-stone-800" data-testid="compare-no-plots">{words.noCropsAtAll}</p>;
    } else if (view.kind === 'pick') {
        const noPlots = chosenCrops.length > 0 && crops.filter(c => chosenCrops.includes(c.id)).every(c => c.plots.length === 0);
        body = (
            <div data-testid="compare-selector">
                <CropSelector
                    mode="log" layout="stepper" crops={crops}
                    selectedCrops={chosenCrops} selectedPlots={chosenPlots}
                    onSelectionChange={onSelect}
                    stepper={{
                        lead: ctx => (
                            <>
                                <SathiAskBand {...ctx} text={{ question: words.askCrop, hint: ctx.step === 'crop' ? words.askCropHint : words.askPlotHint }} />
                                {ctx.step === 'plot' && noPlots && <p className="m-0 mb-3 rounded-2xl bg-white p-3 text-[16px] font-bold text-stone-800" data-testid="compare-crop-no-plots">{words.cropNoPlots}</p>}
                            </>
                        ),
                        footer: tray,
                        hideEntireFarm: true,
                        hideAddCrop: true,
                        calmRings: true, // two colours only: no amber ring on the chosen crop
                        look: 'shared', // R18 W8.1: the log page's look (crop photo tiles, round plot chips); the three flags above still hold
                    }}
                />
            </div>
        );
    } else if (!farmId) {
        // a phone that knows no farm has nothing to ask: the same plain line as a refusal, never a loading line that never ends
        body = <ScreenLine chip={chip} words={words.change} onChange={backToSelector} line={words.refused} testId="compare-refused" />;
    } else if (answer === undefined) {
        body = <p className="m-3 rounded-2xl bg-white p-4 text-[16px] font-bold text-stone-800" data-testid="compare-loading" role="status">{words.loading}</p>;
    } else if (answer.kind === 'offline') {
        body = <ScreenLine chip={chip} words={words.change} onChange={backToSelector} line={words.offlineNothing} testId="compare-offline-nothing" />;
    } else if (answer.kind === 'none') {
        // the server refused (403/404: the farm's तुलना is not his to see) or the answer could not be read: nothing of an answer is drawn
        body = <ScreenLine chip={chip} words={words.change} onChange={backToSelector} line={words.refused} testId="compare-refused" />;
    } else if (view.kind === 'cards') {
        // R18 W8.2: the chosen plots side by side (`PlotCompareTable`); "पूर्ण तुलना" in a column opens that plot, मागे comes back here
        body = (
            <div className="pb-4">
                <div className="px-3 pb-3 pt-2">
                    <button type="button" onClick={backToSelector} data-testid="compare-cards-chip" aria-label={`${chip} · ${words.change}`}
                        className="flex min-h-[48px] w-full items-center gap-1.5 rounded-2xl border-2 border-emerald-700 bg-white px-3 text-left text-[16px] font-extrabold text-emerald-900">
                        <span className="min-w-0 flex-1 truncate">{chip}</span><span className="shrink-0 text-[14px] font-bold text-stone-600">{words.change}</span>
                    </button>
                </div>
                <PlotCompareTable plots={ticked} answer={answer.compare.plots} language={language} onOpenSchedule={onOpenSchedule} fresh={answer.source === 'server'}
                    onFull={plotId => setView({ kind: 'full', plotId, fromCards: true, auto: false })} />
            </div>
        );
    } else {
        body = (
            <>
                {/* r18 W10.1 (titles page A5): the row that held only the back goes; this view's name is in the title band, and मागे (the
                    strip at the bottom) goes back to the plot cards. */}
                {view.kind === 'full' && view.fromCards && <TitleBand title={cropName ? `${words.fullCompare} · ${cropName}` : words.fullCompare} testId="compare-full-title" />}
                <CompareView
                    key={fullPlotId ?? ''}
                    result={answer} plot={plot} farmId={farmId} chip={chip} language={language}
                    crops={crops} profile={farmerProfile} onChange={backToSelector} onOpenSchedule={onOpenSchedule}
                />
                {view.kind === 'full' && view.fromCards && <BackStrip onBack={() => setView({ kind: 'cards' })} testId="compare-cards-back" language={language} />}
            </>
        );
    }

    return (
        <div className="mx-auto max-w-4xl" style={{ fontFamily: SANS_FONT }} data-testid="compare-page">{body}</div>
    );
};

const ScreenLine: React.FC<{ chip: string; words: string; onChange: () => void; line: string; testId: string }> = ({ chip, words, onChange, line, testId }) => (
    <div className="space-y-3 px-3 pt-2">
        <button type="button" onClick={onChange} data-testid="compare-chip" aria-label={`${chip} · ${words}`}
            className="flex min-h-[48px] w-full items-center gap-1.5 rounded-2xl border-2 border-emerald-700 bg-white px-3 text-left text-[16px] font-extrabold text-emerald-900">
            <span className="min-w-0 flex-1 truncate">{chip}</span><span className="shrink-0 text-[14px] font-bold text-stone-600">{words}</span>
        </button>
        <p className="m-0 rounded-2xl bg-white p-4 text-[16px] font-bold leading-snug text-stone-800" data-testid={testId} role="status">{line}</p>
    </div>
);

export default ComparePage;
