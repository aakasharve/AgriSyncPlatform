/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * CropPlotStepper — crop, then plot(s), then the footer (the mic). PLR-D5.
 *
 * The one-question-at-a-time layout of `CropSelector` (`layout="stepper"`), same
 * selection contract as the carousel, so a caller swaps layouts with one prop:
 *   - Step 1 asks ONE thing: which crop. Each answer is a big PHOTO tile. "संपूर्ण शेत"
 *     is a quiet row for work not tied to a plot. A `lead` slot sits above (Sathi).
 *   - Step 2 asks which PLOT(S). The chosen crop(s) stay on screen as photo tiles; the
 *     other crops are small photo circles ("add") one tap away, so a farmer who worked
 *     two crops that sit side by side taps the second crop here and then ticks only the
 *     plots he actually worked — across crops. "सर्व" shortcuts select everything.
 *   - the moment at least one plot (or the whole farm) is chosen, `footer` renders.
 *
 * Lane UI-7 (founder D-150): the tiles and chips are THE shared crop -> plot look (`CropPlotPicker.tsx`: crop photo tiles in the
 * crop's colour, plot chips with its colour dot) — the same on the log flow, PlanForm, the task-done sheet and the place picker. The
 * questions, their order, the selection rules and the test ids did not change. The classic look (big photo cards, green plot tiles)
 * stays behind `look: 'classic'` and for compare's own flags, until compare's lane.
 *
 * Back is always one step and always a big labelled button: it clears the choice and
 * returns to the crop question. A crop with a single plot has that plot chosen for him
 * (see `cropSelection.ts`). No Marathi is invented here: every string is an existing
 * oversight string, or arrives through `labels` from the caller (new words are PROPOSED
 * by the caller until the founder approves them).
 *
 * Lane GRP-1b (register F305): a chosen crop's named plot groups are offered as quick buttons (his own words on them); a tap chooses
 * exactly that group's plots of that crop. A crop with no group draws nothing new.

 *
 * spec: r18-build-plan-2026-12-31 (W5.1, D-243; approved R18 picture 8) - a seat the owner gave only some plots (the server's stored
 * ChosenPlots answer) is offered only those: every crop's plots are narrowed to them and a crop left with none is not drawn. On the plot step
 * one small line says these are the plots the owner gave him, and to tell the owner about work on another plot.
 */
import React, { useState } from 'react';
import { Check, Plus, Sprout } from 'lucide-react';
import { useOptionalLanguage } from '../../../i18n/LanguageContext';
import { useOptionalFarmContext } from '../../../core/session/FarmContext';
import { coveredPlotsOnFarm, plotsOnlyOnFarm, useStoredAccessScopes } from '../../../core/session/storedFarmScope';
import { digitsFor } from '../../../shared/utils/marathiDigits';
import { resolveOversightString } from '../../../i18n/oversightTranslations';
import { ENTIRE_FARM_FOCUS, ENTIRE_FARM_IMAGE, cropImageFocus, useCropPicture } from './cropImage';
import { cropNameIn } from '../../../shared/names/namesIn';
import CropCard from './CropCard';
import { BackStrip } from '../../../shared/components/ui/BackStrip';
import { ChosenCropStrip, CropPhotoFill, CropTile, PickerCropPhoto, PlotChip, PlotCount, cropColorOf } from './CropPlotPicker';
import { PickedCountLine, PlotGroupHeader, PlotQuickRow, PlotSelector, cropWordsOf } from './PlotSelector';
import { groupsOfCrop } from '../../plotGroups/groupsOfCrop';
import { buildQuickButtons, photoOnceFor, pickedCountText, plotPickMode, plotShortName, sortedNaturally, type PlotWorkFacts } from './plotSelectorRules';
import { usePlotWorkFacts } from './usePlotWorkFacts';
import {
    EMPTY_SELECTION, allCropsSelected, allPlotsSelected, isGlobal, isReady, pendingCrops,
    plotsOf, selectAllPlots, selectEverything, toggleCrop, toggleGlobal, togglePlot, type Selection,
} from './cropSelection';

const SANS = "'Noto Sans Devanagari', sans-serif";

/** R18 picture 8 (APPROVED, D-243): the plot step's line for a seat the owner gave only some plots. English twin PROPOSED. */
const GIVEN_PLOTS_WORDS = {
    mr: { given: (n: string) => `मालकाने तुम्हाला हे ${n} प्लॉट दिले आहेत`, tell: 'दुसऱ्या प्लॉटवर काम झालं असेल तर मालकाला सांगा.' },
    en: { given: (n: string) => `The owner gave you these ${n} plots`, tell: 'If work was done on another plot, tell the owner.' },
} as const;

/** A `CropProfile` fits. `color` (the crop's `bg-…` class) and `masterId` are what the shared look (UI-7) reads from it. */
export interface StepperCrop { id: string; name: string; iconName: string; masterId?: string; color?: string; plots: readonly { id: string; name: string; groupName?: string | null }[] }
export type StepperStep = 'crop' | 'plot';
export interface StepperLabels {
    /** Select every crop and every plot. Hidden when absent. */
    allCrops?: string;
    /** Select every plot of the chosen crops. Hidden when absent. */
    allPlots?: string;
    /** Written on the chosen crop's card ("the crop you chose") in the classic look only; the shared look's strip is the photo and the name. Hidden when absent. */
    selectedCrop?: string;
    /** Written under the "+" that adds another crop. Hidden when absent. */
    addCrop?: string;
    /** Plain words on the "entire farm" picture: when to choose it and that its cost is counted. Falls back to the approved hint. */
    entireFarmHelp?: string;
    /** The one short line under "entire farm" on its card. Falls back to the approved hint. */
    entireFarmShort?: string;
    /** The "entire farm" name itself. Falls back to the approved label in the app's language. */
    entireFarm?: string;
}
export interface StepperExtras {
    /** Controlled step (optional): lets a caller return to the plot step after the mic. */
    step?: StepperStep;
    onStepChange?: (step: StepperStep) => void;
    /**
     * Shown at the top of BOTH steps (Sathi asking the question). A function gets the step,
     * the names of the chosen crops (plot step) and whether "entire farm" was chosen.
     */
    lead?: React.ReactNode | ((ctx: { step: StepperStep; cropNames: string[]; global: boolean }) => React.ReactNode);
    /** Shown once a plot (or the whole farm) is chosen. `dense` = the step is crowded: render it smaller. */
    footer?: React.ReactNode | ((ctx: { dense: boolean }) => React.ReactNode);
    labels?: StepperLabels;
    /**
     * Only the footer is shown (the plot step's choices are hidden, NOT unmounted) — used while the
     * mic in the footer is recording, so the recorder keeps its place in the tree and the whole
     * recording screen fits (PLR-D5: recording replaces the choices). Default false.
     */
    focusFooter?: boolean;
    /**
     * Lane OF (rule CTX-1) — plots to mark with a short tag (Sathi's guess, or the plot the entry is on now). Marked,
     * never chosen for him: the same steps, nothing pre-picked.
     */
    marked?: { plotIds: readonly string[]; label: string };
    /**
     * Lane CMP-T — तुलना is per plot: the "संपूर्ण शेत" card is not drawn on the crop step. Default false (every other caller is unchanged).
     */
    hideEntireFarm?: boolean;
    /** Lane CMP-T — one crop at a time: the "+" that adds another crop is not drawn. Default false. */
    hideAddCrop?: boolean;
    /** Lane CMP-T — two colours only: the ring of a chosen crop that still has no plot chosen is emerald, not amber. Default false (the log page keeps its amber). */
    calmRings?: boolean;
    /**
     * Lane UI-7 (founder D-150) — which look the tiles and chips have. `'shared'` = the one crop -> plot look every page uses
     * (`CropPlotPicker.tsx`: photo tiles in the crop's colour, plot chips with its colour dot); the order of the questions, the
     * selection rules and every test id are the same in both. `'classic'` = the look before UI-7 (big photo cards, green plot tiles).
     * Default: shared — except for the page that sets compare's own flags (`hideEntireFarm`, `hideAddCrop`, `calmRings`): compare
     * waits for its own lane, so it keeps the classic look until then (it passes no `look`; it is not edited).
     */
    look?: 'shared' | 'classic';
    /**
     * Lane UI-9a — what the phone knows about work on yesterday and today per plot, for the true quick buttons ("कालचेच", "आज बाकी") of a crop
     * with many plots. Omit it and the stepper reads the phone's own work records itself (`usePlotWorkFacts`), only when a chosen crop has 7 or
     * more plots. A day that is `null` draws no button that needs it.
     */
    workFacts?: PlotWorkFacts | null;
    /**
     * R18 phone test (N-G/H) - where the plot step's मागे strip sits: `false` when the stepper is drawn in a full-screen layer with no
     * tabs under it (the log tab's voice layer), so the strip is on the screen's edge. Absent: it follows the tabs, as before.
     */
    backAboveTabs?: boolean;
}
export interface CropPlotStepperProps extends StepperExtras {
    crops: readonly StepperCrop[];
    selectedCrops: readonly string[];
    selectedPlots: Record<string, string[]>;
    onSelectionChange: (crops: string[], plots: Record<string, string[]>) => void;
    disabled?: boolean;
}

/** A crop photo, a rounded square (founder 2026-11-20; emoji-free fallback: a sprout), sized in px. */
const RoundCrop: React.FC<{ iconName: string; name: string; px: number }> = ({ iconName, name, px }) => {
    const { src, onError } = useCropPicture({ name, iconName }, 480);
    return src
        ? <img src={src} alt={name} width={px} height={px} style={{ width: px, height: px }} className="select-none rounded-xl object-cover" draggable={false} loading="lazy" onError={onError} />
        : <span className="grid place-items-center rounded-xl bg-emerald-100 text-emerald-700" style={{ width: px, height: px }}><Sprout size={Math.round(px * 0.6)} /></span>;
};

/** A crop's photo card: its picture by the crop master (spec I18), falling back to the app's photo, then a plain mark. */
const CropPhotoCard: React.FC<Omit<React.ComponentProps<typeof CropCard>, 'imageSrc' | 'onImageError'> & { iconName: string }> = ({ iconName, ...card }) => {
    const { src, onError } = useCropPicture({ name: card.name, iconName }, 960);
    return <CropCard {...card} imageSrc={src} onImageError={onError} />;
};

export const CropPlotStepper: React.FC<CropPlotStepperProps> = ({
    crops: storedCrops, selectedCrops, selectedPlots, onSelectionChange, disabled, step: stepProp, onStepChange, lead, footer, labels, focusFooter = false, marked, hideEntireFarm: hideEntireFarmProp = false, hideAddCrop = false, calmRings = false, look, workFacts: workFactsProp, backAboveTabs,
}) => {
    const languageContext = useOptionalLanguage();
    const language = languageContext?.language ?? 'en';
    // spec I18 — the count words ("2 पैकी 2 प्लॉट") follow the crop names: the app's default outside a provider is Marathi.
    const countLanguage = languageContext?.language ?? 'mr';
    // Lane UI-7 — the shared look everywhere, but compare (it sets these three flags and nothing else does) keeps the classic one until its own lane.
    const classic = look === 'classic' || (look === undefined && (hideEntireFarmProp || hideAddCrop || calmRings));
    // F03 (phone half) - a seat that covers CHOSEN PLOTS only is never offered "संपूर्ण शेत": the same card compare hides for its own reason, hidden
    // here for every caller at once (log entry, place picker, plan form, task done). It is NOT part of `classic` above: a plot-limited seat keeps
    // the shared look. The owner and an own-work seat are unchanged; the server half (refusing a whole-farm record) is a later server lane.
    const farmCtx = useOptionalFarmContext();
    const storedScopes = useStoredAccessScopes();
    const plotsOnly = plotsOnlyOnFarm(storedScopes, farmCtx?.currentFarmId, farmCtx?.currentFarm);
    const hideEntireFarm = hideEntireFarmProp || plotsOnly;
    // R18 W5.1 (D-243) — only the plots the owner gave this seat; a crop left with none is not offered. `null` = every plot, as before.
    const covered = coveredPlotsOnFarm(storedScopes, farmCtx?.currentFarmId);
    const allowedCrops = covered
        ? storedCrops.map(c => ({ ...c, plots: c.plots.filter(p => covered.has(p.id)) })).filter(c => c.plots.length > 0)
        : storedCrops;
    // spec I18 — every crop name in his language (the founder's crop master); the stored name is never changed.
    // Outside the language provider (tests, previews) the app's own default, Marathi.
    const crops = allowedCrops.map(c => ({ ...c, name: cropNameIn(c.name, languageContext?.language ?? 'mr') }));
    const sel: Selection = { crops: [...selectedCrops], plots: selectedPlots };
    const global = isGlobal(sel);
    const [innerStep, setInnerStep] = useState<StepperStep>(sel.crops.length > 0 ? 'plot' : 'crop');
    const [adding, setAdding] = useState(false);
    const step: StepperStep = (stepProp ?? innerStep) === 'plot' && sel.crops.length > 0 ? 'plot' : 'crop';
    // Lane UI-9a — a chosen crop with many plots gets the number grid and its true quick buttons; the facts are read only then.
    const manyChosen = !classic && step === 'plot' && crops.some(c => sel.crops.includes(c.id) && plotPickMode(c.plots.length) === 'grid');
    const readFacts = usePlotWorkFacts(manyChosen && workFactsProp === undefined);
    const workFacts = workFactsProp === undefined ? readFacts : workFactsProp;
    const go =(s: StepperStep) => { setInnerStep(s); onStepChange?.(s); };
    const emit = (n: Selection) => { if (!disabled) onSelectionChange(n.crops, n.plots); };

    const entireFarm = labels?.entireFarm ?? resolveOversightString(language, 'entireFarmLabel');
    const entireFarmHint = resolveOversightString(language, 'entireFarmHint');
    const renderFooter = (dense: boolean) => (typeof footer === 'function' ? footer({ dense }) : footer);
    const renderLead = (cropNames: string[]) => (typeof lead === 'function' ? lead({ step, cropNames, global }) : lead);

    if (step === 'crop' && !classic) {
        // Lane UI-7 — the shared look: a photo tile per crop (its colour strip, "N प्लॉट"), then "संपूर्ण शेत" as one wide row. Founder 2026-11-20
        // (option R): one crop per row, the photo as wide as the card, the caption on a soft tint of the crop's colour.
        // The question is the same as before (which crop, or the whole farm) and a tap does exactly what the old card did.
        return (
            <div className="px-3 pb-3 pt-2" style={{ fontFamily: SANS }} data-testid="flow-step-crop" data-crop-count={crops.length}>
                {renderLead([])}
                <div className="grid grid-cols-1 gap-3" data-testid="flow-crop-grid">
                    {crops.map(c => (
                        <CropTile key={c.id} testId={`flow-crop-${c.id}`} name={c.name} on={false} disabled={disabled} look="photo"
                            color={cropColorOf(c.color)} photo={<CropPhotoFill crop={c} />}
                            count={<PlotCount total={c.plots.length} language={countLanguage} />}
                            onClick={() => { emit(sel.crops.includes(c.id) ? sel : toggleCrop(sel, c)); go('plot'); }} />
                    ))}
                </div>
                {!hideEntireFarm && (
                    <div className="mt-2.5">
                        <CropTile wide testId="flow-crop-whole-farm" name={entireFarm} on={false} disabled={disabled}
                            photo={<img src={ENTIRE_FARM_IMAGE} alt="" width={56} height={56} className="h-14 w-14 shrink-0 select-none rounded-2xl object-cover shadow-sm" draggable={false} />}
                            count={<span data-testid="flow-crop-whole-farm-sub">{labels?.entireFarmShort ?? entireFarmHint}</span>}
                            onClick={() => { emit(toggleGlobal(EMPTY_SELECTION)); go('plot'); }} />
                    </div>
                )}
            </div>
        );
    }

    if (step === 'crop') {
        // Crops + the entire farm, as one grid of equal cards: one column on a phone, two where there is room.
        // With two columns an odd last card (the farm) spans both, so the grid never has a blank hole.
        const lastWide = !hideEntireFarm && (crops.length + 1) % 2 === 1;
        return (
            <div className="px-3 pb-3 pt-2" style={{ fontFamily: SANS }} data-testid="flow-step-crop" data-crop-count={crops.length}>
                {renderLead([])}
                <div className="grid grid-cols-1 gap-3 min-[480px]:grid-cols-2" data-testid="flow-crop-grid">
                    {crops.map((c, i) => (
                        <CropPhotoCard key={c.id} testId={`flow-crop-${c.id}`} name={c.name} sub={c.plots.map(p => p.name).join(' · ')}
                            iconName={c.iconName} focus={cropImageFocus(c.iconName)} disabled={disabled} delay={i * 80} lazy={i >= 2}
                            onClick={() => { emit(sel.crops.includes(c.id) ? sel : toggleCrop(sel, c)); go('plot'); }} />
                    ))}
                    {/* The whole-farm card keeps its meaning short here; the full sentence is on the next screen. */}
                    {!hideEntireFarm && (
                        <CropCard testId="flow-crop-whole-farm" name={entireFarm} sub={labels?.entireFarmShort ?? entireFarmHint}
                            imageSrc={ENTIRE_FARM_IMAGE} focus={ENTIRE_FARM_FOCUS} disabled={disabled} wide={lastWide} delay={crops.length * 80} lazy
                            onClick={() => { emit(toggleGlobal(EMPTY_SELECTION)); go('plot'); }} />
                    )}
                </div>
            </div>
        );
    }

    const chosen = crops.filter(c => sel.crops.includes(c.id));
    const others = crops.filter(c => !sel.crops.includes(c.id));
    const pending = pendingCrops(sel);
    // Natural number order (G2 before G10) in the shared look; compare's classic look keeps the farm's own order until its lane.
    const shown = chosen.flatMap(c => (classic ? c.plots : sortedNaturally(c.plots, p => p.name)).map(p => ({ crop: c, plot: p })));
    const multiCrop = chosen.length > 1;
    const dense = multiCrop || shown.length > 3;
    const cols = multiCrop ? 'grid-cols-3 max-[339px]:grid-cols-2' : shown.length === 1 ? 'grid-cols-1' : shown.length === 3 || shown.length > 4 ? 'grid-cols-3' : 'grid-cols-2';
    // "all plots" only makes sense once more than one crop is chosen (he adds another with "+"); with one crop he just taps its plots (founder 2026-10-24)
    const showAllPlots = !!labels?.allPlots && multiCrop && shown.length > 1 && !allPlotsSelected(sel, crops);
    const showAllCrops = !!labels?.allCrops && crops.length > 1 && !allCropsSelected(sel, crops);
    const nameSize = chosen.length === 1 ? 'text-[24px]' : chosen.length === 2 ? 'text-[16px]' : 'text-[14px]';
    const goBack = () => { emit(EMPTY_SELECTION); go('crop'); };
    // The "all crops" / "all plots" shortcuts, after the plots (the classic look puts them in a row of their own under the crop groups).
    const allButtons = (
        <>
            {showAllCrops && (
                <button type="button" disabled={disabled} data-testid="flow-add-all" onClick={() => emit(selectEverything(crops))}
                    className={`inline-flex ${multiCrop ? 'min-h-[48px] [@media(max-height:720px)]:min-h-[42px] text-[14px]' : 'min-h-[52px] [@media(max-height:720px)]:min-h-[44px] text-[16px]'} min-w-0 items-center justify-center gap-1.5 rounded-2xl border-2 border-dashed border-emerald-500 bg-emerald-50 px-2 font-extrabold text-emerald-800 active:scale-95`}>
                    <Check size={18} strokeWidth={3} /><span className="truncate">{labels?.allCrops}</span>
                </button>
            )}
            {showAllPlots && (
                <button type="button" disabled={disabled} data-testid="flow-plots-all" onClick={() => emit(selectAllPlots(sel, crops))}
                    className={`inline-flex ${multiCrop ? 'min-h-[48px] [@media(max-height:720px)]:min-h-[42px] text-[14px]' : 'min-h-[52px] [@media(max-height:720px)]:min-h-[44px] text-[16px]'} min-w-0 items-center justify-center gap-1.5 rounded-2xl border-2 border-dashed border-emerald-500 bg-emerald-50 px-2 font-extrabold text-emerald-800 active:scale-95`}>
                    <Check size={18} strokeWidth={3} /><span className="truncate">{labels?.allPlots}</span>
                </button>
            )}
        </>
    );
    // Lane UI-9a — the founder's rule for many plots (`plotSelectorRules`): from 7 plots of a crop a number grid with true quick buttons; with
    // several crops on screen a crop of 4 or more plots gets its photo ONCE in a header and its plots carry only its colour and name. A crop
    // of 1 to 6 plots on its own screen is drawn exactly as before.
    const sectioned = !classic && chosen.some(c => plotPickMode(c.plots.length) === 'grid' || (multiCrop && photoOnceFor(c.plots.length)));
    const gridPlots = chosen.filter(c => plotPickMode(c.plots.length) === 'grid').reduce((n, c) => n + c.plots.length, 0);
    const wordsOfCrop = (c: StepperCrop) => [c.name, ...cropWordsOf({ name: storedCrops.find(s => s.id === c.id)?.name ?? c.name, masterId: c.masterId })];
    const sectionOf = (c: StepperCrop) => {
        const many = plotPickMode(c.plots.length) === 'grid';
        const header = multiCrop && photoOnceFor(c.plots.length);
        const picked = plotsOf(sel, c.id);
        const suffix = multiCrop ? `-${c.id}` : '';
        return (
            <section key={c.id} className="space-y-2" data-testid={`flow-crop-section-${c.id}`} data-header={header ? 'yes' : 'no'}>
                {header && (
                    <PlotGroupHeader crop={c} testId={`flow-crop-header-${c.id}`} language={countLanguage}
                        sub={many ? <span data-testid={`flow-crop-count-${c.id}`}>{pickedCountText(c.plots.length, picked.length, countLanguage)}</span> : undefined} />
                )}
                <PlotSelector plots={c.plots} chosen={picked} color={c.color} cropNames={wordsOfCrop(c)} underHeader={header || (!multiCrop && photoOnceFor(c.plots.length))}
                    chipSize="lg" disabled={disabled} language={countLanguage}
                    lead={multiCrop && !photoOnceFor(c.plots.length) ? <PickerCropPhoto crop={c} px={22} /> : undefined}
                    quickButtons={many ? buildQuickButtons({ plotIds: c.plots.map(p => p.id), facts: workFacts, kinds: ['yesterday', 'todayLeft'], language: countLanguage }) : undefined}
                    groups={groupsOfCrop(c.plots)}
                    mark={(id, mode) => (marked?.plotIds.includes(id)
                        ? <span data-testid={`flow-plot-mark-${id}`} className={`absolute rounded-full border border-amber-300 bg-amber-50 px-1.5 py-0.5 text-[10.5px] font-extrabold leading-none text-amber-900 ${mode === 'grid' ? '-top-2 left-1/2 -translate-x-1/2 whitespace-nowrap' : '-right-1 -top-2'}`}>{marked.label}</span>
                        : undefined)}
                    onChange={next => emit({ crops: sel.crops, plots: { ...sel.plots, [c.id]: next } })}
                    testIds={{ plot: id => `flow-plot-${id}`, all: `flow-plots-all${suffix}`, quick: id => `flow-quick${suffix}-${id}`, search: `flow-plot-search${suffix}`, grid: `flow-plot-grid${suffix}` }} />
            </section>
        );
    };

    return (
        <div className="px-3 pb-3 pt-2" style={{ fontFamily: SANS }} data-testid="flow-step-plot" data-ready={isReady(sel) ? 'yes' : 'no'}>
            {/* `contents` keeps today's layout exactly; `hidden` (focusFooter) hides the choices without unmounting the footer. */}
            <div className={focusFooter ? 'hidden' : 'contents'} data-testid="flow-choices" aria-hidden={focusFooter || undefined}>
            {global ? (
                <>
                <div className="flex items-center gap-2" data-testid="flow-strip">
                    <div className="relative h-[76px] [@media(max-height:720px)]:h-[64px] min-w-0 flex-1 overflow-hidden rounded-2xl bg-stone-200 shadow-lg ring-[3px] ring-emerald-300" data-testid="flow-crop-chip">
                        <img src={ENTIRE_FARM_IMAGE} alt="" className="absolute inset-0 h-full w-full select-none object-cover" draggable={false} />
                        <span className="pointer-events-none absolute inset-0 bg-gradient-to-r from-emerald-900/85 via-emerald-900/55 to-transparent" />
                        <span className="absolute inset-y-0 left-0 flex flex-col justify-center px-3 text-white">
                            <Check size={18} strokeWidth={4} className="text-white" />
                            <span className="block truncate text-[22px] font-extrabold leading-tight drop-shadow" style={{ fontFamily: SANS }}>{entireFarm}</span>
                        </span>
                    </div>
                </div>
                <div className="mt-3.5">{renderLead([])}</div>
                </>
            ) : (
                <>
                    {/* The chosen crops as photos (the back is the strip at the bottom); the others are one small tap away. */}
                    <div className="relative flex items-center gap-2" data-testid="flow-strip">
                        {/* Lane UI-7 — the shared look: the chosen crop is the same photo tile, ticked, in the crop's colour. A crop that still
                            needs a plot keeps the amber ring (the log page's old signal); tapping it removes the crop, as before. */}
                        {!classic && chosen.map(c => {
                            const ring = pending.includes(c.id) && !calmRings ? 'ring-[3px] ring-amber-300' : 'ring-[3px] ring-emerald-300';
                            const remove = () => { const n = toggleCrop(sel, c); emit(n); if (n.crops.length === 0) go('crop'); };
                            return multiCrop ? (
                                <CropTile key={c.id} testId={`flow-sel-${c.id}`} name={c.name} on disabled={disabled} color={cropColorOf(c.color)}
                                    photo={<PickerCropPhoto crop={c} px={28} />} onClick={remove}
                                    className={`h-[76px] [@media(max-height:720px)]:h-[64px] min-w-0 flex-1 ${ring}`} />
                            ) : (
                                // Founder 2026-11-20 (fix round, strip A): ONE crop chosen = the dark "chosen" look, the photo and the name only. The
                                // "chosen crop" label and the count are gone - they did not fit the 154 px (120 px at 320) box and the count is already
                                // one sentence under the grid. The ring still says whether this crop has a plot yet (amber) or has (green).
                                <ChosenCropStrip key={c.id} testId={`flow-sel-${c.id}`} name={c.name} disabled={disabled}
                                    photo={<PickerCropPhoto crop={c} px={40} />} onClick={remove}
                                    className={`h-[76px] [@media(max-height:720px)]:h-[64px] min-w-0 flex-1 ${ring}`} />
                            );
                        })}
                        {classic && chosen.map(c => (
                            <button key={c.id} type="button" disabled={disabled} aria-pressed="true" data-testid={`flow-sel-${c.id}`}
                                onClick={() => { const n = toggleCrop(sel, c); emit(n); if (n.crops.length === 0) go('crop'); }}
                                className={`relative flex h-[76px] [@media(max-height:720px)]:h-[64px] min-w-0 flex-1 rounded-2xl bg-gradient-to-br from-emerald-700 to-emerald-900 text-left text-white shadow-lg ring-[3px] active:scale-95 ${multiCrop ? 'flex-col justify-between px-2 py-1.5' : 'items-center gap-2.5 px-2.5'} ${pending.includes(c.id) && !calmRings ? 'ring-amber-300' : 'ring-emerald-300'}`}>
                                {multiCrop ? (
                                    <>
                                        {/* Narrow cards: photo and tick on top, the whole name below. */}
                                        <span className="flex items-center justify-between">
                                            <span className="rounded-full ring-2 ring-white"><RoundCrop iconName={c.iconName} name={c.name} px={28} /></span>
                                            <Check size={16} strokeWidth={4} className="shrink-0 text-white" />
                                        </span>
                                        <span className={`block truncate font-extrabold leading-tight ${nameSize}`} style={{ fontFamily: SANS }}>{c.name}</span>
                                    </>
                                ) : (
                                    <>
                                        <span className="shrink-0 rounded-full ring-[3px] ring-white"><RoundCrop iconName={c.iconName} name={c.name} px={46} /></span>
                                        <span className="min-w-0 flex-1">
                                            <span className="flex items-center gap-1 text-[12px] font-bold text-white">
                                                <Check size={15} strokeWidth={4} className="shrink-0" />
                                                {labels?.selectedCrop && <span className="truncate max-[339px]:hidden">{labels.selectedCrop}</span>}
                                            </span>
                                            <span className={`block truncate font-extrabold leading-tight ${nameSize}`} style={{ fontFamily: SANS }}>{c.name}</span>
                                        </span>
                                    </>
                                )}
                            </button>
                        ))}
                        {/* One "+" for another crop; the crops themselves open in a tray over the screen, so the chosen crop keeps the width. */}
                        {others.length > 0 && !hideAddCrop && (
                            <button type="button" disabled={disabled} data-testid="flow-add-open" aria-expanded={adding} aria-label={labels?.addCrop}
                                onClick={() => setAdding(v => !v)}
                                className={`ml-1 flex h-[76px] [@media(max-height:720px)]:h-[64px] w-[70px] max-[339px]:w-[64px] shrink-0 flex-col items-center justify-center gap-1 rounded-2xl border-2 border-dashed text-emerald-800 active:scale-95 ${adding ? 'border-emerald-600 bg-emerald-100' : 'border-emerald-500 bg-emerald-50'}`}>
                                <span className="grid h-9 w-9 place-items-center rounded-full bg-emerald-600 text-white shadow"><Plus size={26} strokeWidth={3.5} /></span>
                                {labels?.addCrop && <span className="w-full text-center text-[12px] font-extrabold leading-none">{labels.addCrop}</span>}
                            </button>
                        )}
                        {adding && others.length > 0 && (
                            <>
                                <button type="button" aria-hidden="true" tabIndex={-1} className="fixed inset-0 z-20 cursor-default" onClick={() => setAdding(false)} />
                                <div className="absolute right-0 top-full z-30 mt-2 flex max-w-full flex-wrap justify-end gap-3 rounded-2xl border border-stone-200 bg-white p-3 shadow-2xl" data-testid="flow-add-tray">
                                    {others.map(c => (
                                        <button key={c.id} type="button" disabled={disabled} data-testid={`flow-add-${c.id}`} aria-label={c.name}
                                            onClick={() => { emit(toggleCrop(sel, c)); setAdding(false); }}
                                            className="flex w-[72px] flex-col items-center gap-1 active:scale-95">
                                            <span className="relative">
                                                <RoundCrop iconName={c.iconName} name={c.name} px={56} />
                                                <span className="absolute -bottom-1 -right-1 grid h-6 w-6 place-items-center rounded-full bg-emerald-600 text-white ring-2 ring-white"><Plus size={16} strokeWidth={3.5} /></span>
                                            </span>
                                            <span className="w-full truncate text-center text-[13px] font-extrabold text-stone-800">{c.name}</span>
                                        </button>
                                    ))}
                                </div>
                            </>
                        )}
                    </div>

                    <div className="mt-3.5">{renderLead(chosen.map(c => c.name))}</div>

                    {/* R18 W5.1 (D-243) — the plots on this step are the ones the owner gave him; work elsewhere is the owner's to hear about. */}
                    {covered && (
                        <div data-testid="flow-given-plots" className="mb-2.5 rounded-2xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-emerald-950">
                            <p className="m-0 text-[14.5px] font-extrabold leading-snug" data-testid="flow-given-plots-count">
                                {GIVEN_PLOTS_WORDS[countLanguage === 'en' ? 'en' : 'mr'].given(digitsFor(shown.length, countLanguage))}
                            </p>
                            <p className="m-0 mt-0.5 text-[13.5px] font-semibold leading-snug">{GIVEN_PLOTS_WORDS[countLanguage === 'en' ? 'en' : 'mr'].tell}</p>
                        </div>
                    )}

                    {/* GRP-1b — plots drawn straight as chips (no section per crop): each chosen crop's groups as one row of quick buttons. */}
                    {!classic && !sectioned && chosen.map(c => {
                        const groups = groupsOfCrop(c.plots);
                        if (groups.length === 0) return null;
                        return (
                            <div key={c.id} className="mb-2 flex items-center gap-2" data-testid={`flow-groups-${c.id}`}>
                                {multiCrop && <PickerCropPhoto crop={c} px={22} />}
                                <PlotQuickRow plotIds={c.plots.map(p => p.id)} chosen={plotsOf(sel, c.id)} allToggle="none" groups={groups} language={countLanguage} disabled={disabled}
                                    onChange={next => emit({ crops: sel.crops, plots: { ...sel.plots, [c.id]: next } })}
                                    testIds={{ quick: id => `flow-quick${multiCrop ? `-${c.id}` : ''}-${id}` }} />
                            </div>
                        );
                    })}

                    <div className={classic || sectioned ? 'space-y-3' : 'flex flex-wrap gap-2'} data-testid="flow-plot-list" data-layout={sectioned ? 'sections' : undefined}>
                        {sectioned && chosen.map(sectionOf)}
                        {/* R14 B3 (founder round 1, answer 8 = A: the crop name ONCE on the screen, then G1 G2 G3): each box shows its short name
                            ("द्राक्ष G7" -> "G7", display only), wrapping. One crop chosen: the strip on top is the one place the crop is named. Two or
                            more: one header per crop (its photo and name, once) over its plots — the shared look's rule (`header` in `sectionOf`). */}
                        {classic && chosen.map(c => (
                            <section key={c.id} className="space-y-2" data-testid={`flow-crop-section-${c.id}`} data-header={multiCrop ? 'yes' : 'no'}>
                                {multiCrop && <PlotGroupHeader crop={c} testId={`flow-crop-header-${c.id}`} language={countLanguage} />}
                                <div className={`grid gap-2 ${cols}`} data-testid={`flow-plot-grid-${c.id}`}>
                                    {c.plots.map(plot => {
                                        const on = plotsOf(sel, c.id).includes(plot.id);
                                        return (
                                            <button key={plot.id} type="button" disabled={disabled} aria-pressed={on} data-testid={`flow-plot-${plot.id}`}
                                                onClick={() => emit(togglePlot(sel, c.id, plot.id))}
                                                className={`relative inline-flex ${multiCrop ? 'min-h-[50px] [@media(max-height:720px)]:min-h-[44px] gap-1.5 px-1.5 text-[15px]' : 'min-h-[54px] [@media(max-height:720px)]:min-h-[46px] gap-2.5 px-3 text-[17px]'} min-w-0 items-center rounded-2xl border-2 font-extrabold transition active:scale-95 ${on ? 'z-10 border-emerald-800 bg-gradient-to-br from-emerald-700 to-emerald-800 text-white shadow-lg shadow-emerald-700/40 ring-2 ring-emerald-300' : 'border-dashed border-stone-300 bg-stone-100 text-stone-600'}`}>
                                                {/* Chosen or not, said without words: an empty ring, or a solid disc with a tick (grey + dashed = not chosen, green + ringed = chosen). */}
                                                <span className={`grid shrink-0 place-items-center rounded-full ${multiCrop ? 'h-5 w-5' : 'h-7 w-7'} ${on ? 'bg-white text-emerald-700 shadow' : 'border-2 border-stone-400 bg-white'}`}>
                                                    {on && <Check size={multiCrop ? 14 : 20} strokeWidth={4} />}
                                                </span>
                                                <span className="min-w-0 break-words text-left leading-tight" data-part="name">{plotShortName(plot.name, wordsOfCrop(c))}</span>
                                                {marked?.plotIds.includes(plot.id) && (
                                                    <span data-testid={`flow-plot-mark-${plot.id}`} className="absolute -right-1 -top-2 rounded-full border border-amber-300 bg-amber-50 px-1.5 py-0.5 text-[10.5px] font-extrabold leading-none text-amber-900">{marked.label}</span>
                                                )}
                                            </button>
                                        );
                                    })}
                                </div>
                            </section>
                        ))}
                        {!classic && !sectioned && shown.map(({ crop, plot }) => {
                            const on = plotsOf(sel, crop.id).includes(plot.id);
                            // Lane UI-7 — the shared look: a chip with the crop's colour dot; several crops on screen: a small crop photo says which.
                            return (
                                <PlotChip key={plot.id} testId={`flow-plot-${plot.id}`} name={plot.name} on={on} disabled={disabled} color={crop.color} size="lg"
                                    lead={multiCrop ? <PickerCropPhoto crop={crop} px={22} /> : undefined}
                                    mark={marked?.plotIds.includes(plot.id)
                                        ? <span data-testid={`flow-plot-mark-${plot.id}`} className="absolute -right-1 -top-2 rounded-full border border-amber-300 bg-amber-50 px-1.5 py-0.5 text-[10.5px] font-extrabold leading-none text-amber-900">{marked.label}</span>
                                        : undefined}
                                    onClick={() => emit(togglePlot(sel, crop.id, plot.id))} />
                            );
                        })}
                        {classic ? (showAllCrops || showAllPlots) && <div className={`grid gap-2 ${cols}`}>{allButtons}</div> : allButtons}
                    </div>
                    {/* UI-9a — one count sentence, always the same words, right above the mic (the confirm). Only where a number grid is drawn. */}
                    {sectioned && gridPlots > 0 && (
                        <PickedCountLine className="mt-2.5" testId="flow-picked-count" language={countLanguage}
                            total={chosen.reduce((n, c) => n + c.plots.length, 0)} picked={chosen.reduce((n, c) => n + plotsOf(sel, c.id).length, 0)} />
                    )}
                </>
            )}
            </div>

            {/* The mic belongs to the page, below the choices: it never floats or sticks over other elements (founder 2026-10-24). */}
            {isReady(sel) && (
                <div data-testid="flow-mic-slot" className={focusFooter ? undefined : 'mt-3'}>
                    {renderFooter(dense)}
                </div>
            )}
            {/* r18 W10.1 (approved back page): the stacked back tile goes; the one back strip at the bottom goes back to the crop question.
                R18 phone test: its own room is the step's only spacer (the app's scroll area already ends with the bar's room; the old
                extra spacer for crowded choices doubled it). */}
            {!focusFooter && <BackStrip onBack={goBack} testId="flow-back" language={countLanguage} aboveTabs={backAboveTabs} />}
        </div>
    );
};

export default CropPlotStepper;
