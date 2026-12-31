/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (pilot APK day 10 Dec, lane B2; the approved drawing `plot-v2.cjs`) - add a plot as vertical
 * scroll-snap cards, one idea per card, like the schedule: farm land -> crop -> plot boundary and area -> charge -> plot details -> create.
 * EVERY question the old three-step wizard asked is still asked (plot name, area and unit, variety, seeds or saplings, the planting day, the
 * plot's water); what is new is the order and two honest ways to say "not now":
 *   - farm land: typed acres go to the server as the farm's STATED area (never a measurement, `statedArea.ts`); the 7/12 upload is drawn but OFF
 *     and says "लवकरच" (P5); "आत्ता नको" skips it;
 *   - plot boundary: walk it, or "आत्ता नाही, एकर लिहितो" - the plot is then made with NO boundary, stays marked "हद्द बाकी", and says what that
 *     means (no spoken record, no weather) BEFORE it is made.
 * The deck makes no record itself: `onCreate` hands the finished plot (and the crop, new or old) to whoever owns the farm's lists.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Check, MapPin } from 'lucide-react';
import { BackStrip } from '../../shared/components/ui/BackStrip';
import { TitleBand } from '../../shared/components/ui/TitleBand';
import type { CropProfile, FarmerProfile, LandUnit, Plot, PlotGeoData, PlotInfrastructure, PlantingMaterial } from '../../types';
import { Tap } from '../../shared/components/ui/placeUi';
import { useOptionalLanguage } from '../../i18n/LanguageContext';
import { idGenerator } from '../../core/domain/services/IdGenerator';
import { systemClock } from '../../core/domain/services/Clock';
import { getDateKey } from '../../core/domain/services/DateKeyService';
import { digitsFor } from '../../shared/utils/marathiDigits';
import { cropNameIn } from '../../shared/names/namesIn';
import { cropLabel, normName, type CropMasterRow } from '../../domain/crops/cropMaster';
import { cropById } from '../../domain/crops/cropMaster';
import { cropMasterIdOf } from '../context/components/cropImage';
import { VarietySelector } from '../context/components/VarietySelector';
import { CropMasterPicker, CropPicture, type PickedCrop } from '../profile/components/CropMasterPicker';
import { BoundaryMapModal } from '../profile/components/BoundaryMapModal';
import { boundaryWords } from '../mapping/boundary/boundaryWords';
import type { BoundarySaveDetails } from '../mapping/boundary/BoundaryScreen';
import { createInitialScheduleInstance } from '../scheduler/planning/ClientPlanEngine';
import PlotStartQuestion, { type PlotStartMode } from '../profile/plotStart/PlotStartQuestion';
import {
    checkedScheduleForCrop, dayCountOn, earliestPlantingDate, plantingWordKey, plotStartOutcome, type NewPlotStart,
} from '../profile/plotStart/plotStartChoice';
import type { LocalFarmSetup } from '../profile/farmSetup/farmSetupLocal';
import type { PlotWaterInput } from '../profile/farmSetup/farmSetupCommands';
import { PlotWaterQuestion, type PlotWaterAnswer } from '../profile/farmSetup/PlotWaterQuestion';
import { nextPlotName, plotWizardWords } from '../profile/components/addPlotWords';
import { getNextUnusedColor } from '../profile/helpers/cropPalette';
import { getTemplatesForCrop } from '../../infrastructure/reference/TemplateCatalog';
import { withMeasuredBoundary } from '../../domain/plotBoundary/plotBoundaryOnPlot';
import { retryPendingStatedAreas, saveStatedArea, STATED_AREA_MAX_ACRES, apiStatedAreaTransport, type StatedAreaOutcome, type StatedAreaTransport } from './statedArea';
import { plotCardsLanguage, plotCardsWords } from './plotCardsWords';
import { isBoundaryPending } from './boundaryPending';
import { requestDrawBoundary } from './plotDoors';

export interface MadePlot {
    /** The crop the plot belongs to. `isNew`: the crop is not on the farm yet and is added with the plot (`profile` is the crop to add). */
    crop: { id: string; name: string; isNew: boolean; profile?: CropProfile };
    plot: Plot;
    start: NewPlotStart;
    water?: Omit<PlotWaterInput, 'plotId'>;
    /** The boundary walked on card 3, when there was one: the plot already carries it on this phone; it is sent to the server after the plot. */
    boundary?: { geoData: PlotGeoData; choice: BoundarySaveDetails };
}

export interface PlotCardsDeckProps {
    crops: CropProfile[];
    /** From a crop's own door: this crop is chosen and card 2 only shows it. */
    fixedCrop?: CropProfile;
    profile: FarmerProfile;
    /** The farm the typed land is for (no farm: the land is not sent and says so). */
    farmId: string | null;
    farmSetup?: LocalFarmSetup | null;
    onOpenWaterPage?: () => void;
    onCreate: (made: MadePlot) => void;
    onCancel: () => void;
    /** After the plot is made (the host's deck): what the "plot is made" screen offers. Absent = the deck closes itself with `onCancel` after create. */
    onSpeak?: () => void;
    onSetup?: () => void;
    /** Injected for tests; the real one is the authenticated API. */
    statedAreaTransport?: StatedAreaTransport;
}

type CardId = 'land' | 'crop' | 'bound' | 'charge' | 'details';
const CARD_IDS: readonly CardId[] = ['land', 'crop', 'bound', 'charge', 'details'];

type LandState = null | 'typing' | 'typed' | 'later';
type CropChoice = { kind: 'existing'; crop: CropProfile } | { kind: 'new'; name: string; masterId?: string } | null;

const BTN_GO = 'min-h-[52px] w-full rounded-full bg-emerald-700 px-4 text-[17px] font-extrabold text-white disabled:opacity-40';
const BTN_WHITE = 'min-h-[48px] w-full rounded-full bg-white px-4 text-[16px] font-extrabold text-stone-800 ring-1 ring-stone-300 disabled:opacity-50';
const BTN_LINK = 'min-h-[44px] w-full rounded-full text-[15px] font-extrabold text-emerald-800';
const INPUT = 'w-full rounded-xl border border-slate-200 p-3 text-[17px] font-bold outline-none focus:border-emerald-500';
const LABEL = 'mb-1 block text-[16px] font-bold text-stone-700';

const Card: React.FC<{ id: CardId; children: React.ReactNode }> = ({ id, children }) => (
    <section data-card={id} data-testid={`card-${id}`} className="mx-auto flex min-h-full w-full max-w-md snap-start snap-always flex-col gap-3 px-4 py-4">{children}</section>
);

export const PlotCardsDeck: React.FC<PlotCardsDeckProps> = ({
    crops, fixedCrop, farmId, farmSetup, onOpenWaterPage, onCreate, onCancel, onSpeak, onSetup, statedAreaTransport = apiStatedAreaTransport,
}) => {
    const lang = useOptionalLanguage();
    const language = lang?.language;
    const L = plotCardsLanguage(language);
    const w = plotCardsWords(language);
    const ww = plotWizardWords(language);
    const boundWords = boundaryWords(L);
    const scroller = useRef<HTMLDivElement | null>(null);
    const [at, setAt] = useState(0);

    // ---- card 1: the farm's land ----
    const [land, setLand] = useState<LandState>(null);
    const [landAcres, setLandAcres] = useState('');
    const [landStatus, setLandStatus] = useState<StatedAreaOutcome | null>(null);
    // ---- card 2: the crop ----
    const [cropChoice, setCropChoice] = useState<CropChoice>(fixedCrop ? { kind: 'existing', crop: fixedCrop } : null);
    // ---- card 3: boundary and area ----
    const [walked, setWalked] = useState<{ geoData: PlotGeoData; choice: BoundarySaveDetails } | null>(null);
    const [walking, setWalking] = useState(false);
    const [typingArea, setTypingArea] = useState(false);
    const [area, setArea] = useState<number | ''>('');
    const [areaUnit, setAreaUnit] = useState<LandUnit>('Acre');
    // ---- card 5: details ----
    const [plotName, setPlotName] = useState('');
    const [variety, setVariety] = useState('');
    const [materialType, setMaterialType] = useState<'Seed' | 'Nursery'>('Seed');
    const [seedCompany, setSeedCompany] = useState('');
    const [seedQty, setSeedQty] = useState<number | ''>('');
    const [seedUnit, setSeedUnit] = useState('kg');
    const [nurseryName, setNurseryName] = useState('');
    const [plantAge, setPlantAge] = useState<number | ''>('');
    const [startMode, setStartMode] = useState<PlotStartMode>(null);
    const [earlierKey, setEarlierKey] = useState('');
    // spec: r14-test-build-review-repair-plan-2026-12-14 (R16 L5) - the day land preparation started ('' = none; "अजून नाही" = today).
    const [prepKey, setPrepKey] = useState('');
    const [water, setWater] = useState<PlotWaterAnswer>({ method: null, links: [] });
    const [errors, setErrors] = useState<Record<string, string>>({});
    const [made, setMade] = useState<MadePlot | null>(null);

    const todayKey = getDateKey();
    const cropName = cropChoice ? (cropChoice.kind === 'existing' ? cropChoice.crop.name : cropChoice.name) : '';
    const checkedSchedule = cropName ? checkedScheduleForCrop(cropName) : null;
    const outcome = plotStartOutcome(startMode, earlierKey, prepKey, todayKey);
    const earlierProblem = startMode === 'earlier' ? outcome.problem : null;
    /** The crop's day 1 (null while nothing usable is chosen, or while the land is still being prepared). */
    const chosenKey: string | null = outcome.dayOneKey;
    const startReady = outcome.ready;
    const server = farmSetup?.received ? farmSetup : null;
    const existingNames = useMemo(() => (cropChoice?.kind === 'existing' ? cropChoice.crop.plots.map(p => p.name) : []), [cropChoice]);
    const nextName = nextPlotName(existingNames);
    const onFarm = useMemo(() => new Set(crops.map(c => cropMasterIdOf(c)).filter((id): id is string => !!id)), [crops]);
    const onFarmNames = useMemo(() => new Set(crops.map(c => normName(c.name))), [crops]);

    // The plot's area: the measured one when he walked and used it, else the one he typed.
    const measuredAcres = walked ? Math.round(walked.geoData.calculatedAreaAcres * 100) / 100 : null;
    const useMeasured = !!walked && walked.choice.useAsPlotArea;
    const areaShown: number = useMeasured && measuredAcres !== null ? measuredAcres : Number(area) > 0 ? Number(area) : 0;
    const areaUnitShown: LandUnit = useMeasured ? 'Acre' : areaUnit;
    const hasArea = areaShown > 0;

    // Land typed earlier while offline is sent again whenever the cards open (and was never shown as saved before the server said so).
    useEffect(() => { void retryPendingStatedAreas(statedAreaTransport).catch(() => undefined); }, [statedAreaTransport]);

    const goCard = (id: CardId) => {
        const el = scroller.current?.querySelector<HTMLElement>(`[data-card="${id}"]`);
        el?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
        setAt(CARD_IDS.indexOf(id));
    };
    const onScroll = () => {
        const box = scroller.current;
        if (!box || box.clientHeight === 0) return;
        setAt(Math.max(0, Math.min(CARD_IDS.length - 1, Math.round(box.scrollTop / box.clientHeight))));
    };

    // ---- card 1 actions ----
    const landNext = async () => {
        const acres = Number(landAcres);
        if (!(acres > 0) || acres > STATED_AREA_MAX_ACRES) { setLandStatus('invalid'); return; }
        const outcome = await saveStatedArea(farmId, acres, statedAreaTransport);
        setLandStatus(outcome);
        setLand('typed');
        goCard('crop');
    };

    // ---- card 2 actions ----
    const pickNew = (choice: PickedCrop) => {
        setCropChoice(choice.kind === 'master' ? { kind: 'new', name: choice.row.en || choice.row.mr, masterId: choice.row.id } : { kind: 'new', name: choice.name });
    };
    const chosenRow: CropMasterRow | undefined = cropChoice?.kind === 'new' ? cropById(cropChoice.masterId)
        : cropChoice?.kind === 'existing' ? cropById(cropMasterIdOf(cropChoice.crop)) : undefined;
    const chosenLabel = cropChoice
        ? (cropChoice.kind === 'existing' ? cropNameIn(cropChoice.crop.name, L, cropChoice.crop.masterId) : chosenRow ? cropLabel(chosenRow, L) : cropChoice.name)
        : '';

    // ---- create ----
    const create = () => {
        if (!cropChoice) { goCard('crop'); return; }
        if (!hasArea) { setErrors({ area: ww.areaNeeded }); setTypingArea(true); goCard('bound'); return; }
        const next: Record<string, string> = {};
        if (!plotName.trim()) next.plotName = ww.plotNameNeeded;
        const hasVariety = variety.trim().length > 0;
        const hasSeedInfo = materialType === 'Seed' ? seedCompany.trim().length > 0 : nurseryName.trim().length > 0;
        if (!hasVariety && !hasSeedInfo) next.variety = ww.varietyNeeded;
        if (materialType === 'Seed' && !(Number(seedQty) > 0)) next.seedQty = ww.seedQtyNeeded;
        if (materialType === 'Nursery' && !(Number(plantAge) > 0)) next.plantAge = ww.plantAgeNeeded;
        if (Object.keys(next).length > 0) { setErrors(next); return; }
        // The finish button is off until the date question is answered; this keeps a stray call from making a plot with a guessed day.
        if (!startReady) return;

        const plantingMaterial: PlantingMaterial = materialType === 'Seed'
            ? { type: 'Seed', seedCompany, seedQuantity: Number(seedQty), seedUnit }
            : { type: 'Nursery', nurseryName, plantAgeDays: Number(plantAge) };
        const infrastructure: PlotInfrastructure | undefined = server ? undefined : { irrigationMethod: 'None', linkedMachineryIds: [] };
        // A bare GUID, the id the server will keep (a `p_` prefix failed the sync contract's GUID check).
        const plotId = idGenerator.generate();
        // R16 L5: in land preparation there is no day 1 yet - no start date and no schedule; the preparation day is kept in `landPrep`.
        const instance = createInitialScheduleInstance(plotId, cropName, chosenKey ?? '');
        if (checkedSchedule && chosenKey) {
            instance.templateId = checkedSchedule.templateId;
            instance.referenceType = checkedSchedule.referenceType;
        } else {
            instance.templateId = '';
            instance.referenceType = 'PLANTING';
        }
        let plot: Plot = {
            id: plotId, name: plotName, variety, ...(chosenKey ? { startDate: chosenKey } : {}),
            ...(outcome.preparationKey ? { landPrep: { startedAt: outcome.preparationKey } } : {}), createdAt: systemClock.nowISO(),
            baseline: { totalArea: areaShown, unit: areaUnitShown }, plantingMaterial,
            ...(infrastructure ? { infrastructure } : {}), schedule: instance,
        };
        // A boundary walked here is on the plot at once on this phone (never "pending", its weather works); it is sent to the server after the plot.
        if (walked) {
            plot = withMeasuredBoundary(plot, {
                boundary: walked.geoData.boundary, centre: walked.geoData.center, areaAcres: walked.geoData.calculatedAreaAcres, source: walked.choice.source,
                measuredAtUtc: walked.geoData.drawnAt, accuracyMeters: walked.geoData.accuracyMeters ?? null, localOnly: true,
            });
        }
        let crop: MadePlot['crop'];
        if (cropChoice.kind === 'existing') {
            crop = { id: cropChoice.crop.id, name: cropChoice.crop.name, isNew: false };
        } else {
            const profile: CropProfile = {
                id: `c_${idGenerator.generate()}`, name: cropChoice.name.trim(), ...(cropChoice.masterId ? { masterId: cropChoice.masterId } : {}),
                iconName: 'Sprout', color: getNextUnusedColor(crops), plots: [], activeScheduleId: getTemplatesForCrop(cropChoice.name.trim())[0]?.id || null,
                supportedTasks: ['General'], workflow: [], createdAt: systemClock.nowISO(),
            };
            crop = { id: profile.id, name: profile.name, isNew: true, profile };
        }
        const waterAnswer = server && water.method ? { farmId: server.farmId, method: water.method, links: water.method === 'none' ? [] : water.links, ...(water.method !== 'none' && water.newSources?.length ? { newSources: water.newSources } : {}) } : undefined;
        const result: MadePlot = {
            crop, plot, start: {
                scheduleTemplateId: chosenKey ? checkedSchedule?.templateId ?? null : null, referenceDate: chosenKey,
                ...(outcome.preparationKey ? { preparationStartedOn: outcome.preparationKey } : {}),
            },
            ...(waterAnswer ? { water: waterAnswer } : {}),
            ...(walked ? { boundary: walked } : {}),
        };
        onCreate(result);
        if (onSpeak || onSetup) setMade(result); else onCancel();
    };

    // ---- the "plot is made" screen ----
    if (made) {
        const pending = isBoundaryPending(made.plot);
        return (
            <div className="fixed inset-0 z-50 flex flex-col overflow-y-auto bg-stone-50 p-5" data-testid="plot-made">
                <p className="m-0 text-[22px] font-extrabold text-amber-700" data-testid="plot-made-title">{w.made.made(made.plot.name)}</p>
                <div className="mt-3 rounded-2xl bg-white p-4 ring-1 ring-stone-200">
                    <span className="text-[26px] font-extrabold text-stone-900">{digitsFor(String(made.plot.baseline.totalArea), L)} {made.plot.baseline.unit === 'Guntha' ? w.bound.unitGuntha : w.bound.unitAcre}</span>
                    <p className={`m-0 mt-2 text-[15px] font-bold ${pending ? 'text-rose-700' : 'text-emerald-800'}`} data-testid="plot-made-boundary">{pending ? w.made.pending : w.made.measured}</p>
                </div>
                <div className="flex-1" />
                <div className="space-y-2">
                    {pending ? (
                        <>
                            <Tap onClick={() => { requestDrawBoundary(made.crop.id, made.plot.id); onCancel(); }} data-testid="plot-made-draw" className={BTN_GO}>{w.made.drawNow}</Tap>
                            <Tap onClick={onCancel} data-testid="plot-made-later" className={BTN_WHITE}>{w.made.later}</Tap>
                        </>
                    ) : (
                        <Tap onClick={() => { onSpeak?.(); onCancel(); }} data-testid="plot-made-speak" className={BTN_GO}>{w.made.speak}</Tap>
                    )}
                    <Tap onClick={() => { onSetup?.(); onCancel(); }} data-testid="plot-made-setup" className={BTN_LINK}>{w.made.seeInSetup}</Tap>
                </div>
            </div>
        );
    }

    const titleOf = (i: number) => w.barTitle[CARD_IDS[i]];
    const nextOf = at + 1 < CARD_IDS.length ? w.barNext(titleOf(at + 1)) : w.barLast;
    const done: Record<CardId, boolean> = {
        land: land === 'typed' || land === 'later', crop: !!cropChoice, bound: hasArea, charge: !!cropChoice && hasArea, details: false,
    };
    const chosenStrip = cropChoice ? (
        <div className="flex items-center gap-2 rounded-2xl bg-white p-2 ring-1 ring-stone-200" data-testid="crop-strip">
            {chosenRow && <CropPicture row={chosenRow} size={480} className="h-10 w-10 rounded-xl" />}
            <span className="text-[16px] font-extrabold text-stone-900">{chosenLabel}</span>
        </div>
    ) : null;

    return (
        <div className="fixed inset-0 z-50 flex flex-col bg-stone-50" data-testid="plot-deck">
            {/* r18 W10.1: the card's name in the middle of the title band, the next step under it, the step dots kept on the right;
                the back (now with its word) is the one strip at the bottom. */}
            <div className="shrink-0">
                <TitleBand title={titleOf(at)} testId="deck-title" sub={<span data-testid="deck-next">{nextOf}</span>}
                    right={(
                        <span className="flex gap-1" aria-hidden="true">
                            {CARD_IDS.map((id, i) => <i key={id} className={`block h-2 w-2 rounded-full ${i === at ? 'bg-emerald-700' : done[id] ? 'bg-emerald-400' : 'bg-stone-300'}`} />)}
                        </span>
                    )} />
            </div>

            <div ref={scroller} onScroll={onScroll} data-testid="deck-scroll" className="min-h-0 flex-1 snap-y snap-mandatory overflow-y-auto scroll-smooth">
                {/* ---- 1: the farm's land ---- */}
                <Card id="land">
                    <span className="text-[13px] font-extrabold text-stone-500">{w.step(1, 5, L)}</span>
                    <div className="space-y-3 rounded-3xl bg-white p-4 shadow-sm">
                        <h2 className="m-0 text-[24px] font-black leading-tight text-stone-900">{w.land.title}</h2>
                        <p className="m-0 text-[14.5px] font-semibold text-stone-600">{w.land.sub}</p>
                        {/* The 7/12 upload is not built yet: drawn, OFF, and says so (P5). */}
                        <button type="button" disabled data-testid="land-upload" aria-disabled="true"
                            className="flex min-h-[52px] w-full items-center justify-between gap-2 rounded-full bg-stone-200 px-4 text-[16px] font-extrabold text-stone-500">
                            <span>{w.land.upload}</span><span className="rounded-full bg-white px-2.5 py-0.5 text-[12.5px]" data-testid="land-upload-soon">{w.land.uploadSoon}</span>
                        </button>
                        {land === 'typing' || land === 'typed' ? (
                            <div className="space-y-2">
                                <label className={LABEL} htmlFor="land-acres">{w.land.acresLabel}</label>
                                <input id="land-acres" data-testid="land-acres" inputMode="decimal" className={INPUT} placeholder={w.land.acresPlaceholder} value={landAcres}
                                    onChange={e => { setLandAcres(e.target.value.replace(',', '.')); setLandStatus(null); }} />
                                {landStatus === 'invalid' && <p className="m-0 text-[13.5px] font-extrabold text-rose-700" data-testid="land-status">{w.land.invalid}</p>}
                                {landStatus === 'saved' && <p className="m-0 text-[13.5px] font-extrabold text-emerald-800" data-testid="land-status">{w.land.savedOnServer}</p>}
                                {landStatus === 'pending' && <p className="m-0 text-[13.5px] font-extrabold text-amber-800" data-testid="land-status">{w.land.heldOnPhone}</p>}
                                {landStatus === 'refused' && <p className="m-0 text-[13.5px] font-extrabold text-rose-700" data-testid="land-status">{w.land.refused}</p>}
                                {landStatus === 'no-farm' && <p className="m-0 text-[13.5px] font-extrabold text-rose-700" data-testid="land-status">{w.land.noFarm}</p>}
                                <Tap onClick={() => { void landNext(); }} data-testid="land-next" className={BTN_GO}>{w.land.next}</Tap>
                            </div>
                        ) : (
                            <Tap onClick={() => setLand('typing')} data-testid="land-type" className={BTN_WHITE}>{w.land.typeIt}</Tap>
                        )}
                        <Tap onClick={() => { setLand('later'); goCard('crop'); }} data-testid="land-skip" className={BTN_LINK}>{w.land.skip}</Tap>
                    </div>
                    <p className="m-0 text-[13.5px] font-semibold text-stone-500">{w.land.privacy}</p>
                </Card>

                {/* ---- 2: the crop ---- */}
                <Card id="crop">
                    <span className="text-[13px] font-extrabold text-stone-500">{w.step(2, 5, L)}</span>
                    <h2 className="m-0 text-[24px] font-black text-stone-900">{w.crop.title}</h2>
                    {cropChoice ? (
                        <div className="flex items-center gap-3 rounded-2xl bg-white p-3 ring-1 ring-stone-200" data-testid="crop-chosen">
                            {chosenRow && <CropPicture row={chosenRow} size={480} className="h-14 w-14 rounded-xl" />}
                            <span className="min-w-0 flex-1 text-[19px] font-extrabold text-stone-900" data-testid="crop-chosen-name">{chosenLabel}</span>
                            {!fixedCrop && <Tap onClick={() => setCropChoice(null)} data-testid="crop-change" className="min-h-[44px] rounded-full bg-white px-4 text-[14px] font-extrabold text-emerald-800 ring-1 ring-emerald-300">{w.crop.changeCrop}</Tap>}
                        </div>
                    ) : (
                        <div className="space-y-3">
                            {crops.length > 0 && (
                                <div className="space-y-2" data-testid="crop-existing">
                                    <p className="m-0 text-[14px] font-extrabold text-stone-600">{w.crop.onFarm}</p>
                                    <div className="flex flex-wrap gap-2">
                                        {crops.map(c => (
                                            <Tap key={c.id} onClick={() => { setCropChoice({ kind: 'existing', crop: c }); goCard('bound'); }} data-testid={`crop-existing-${c.id}`}
                                                className="min-h-[44px] rounded-full bg-white px-4 text-[16px] font-extrabold text-stone-900 ring-1 ring-stone-300">{cropNameIn(c.name, L, c.masterId)}</Tap>
                                        ))}
                                    </div>
                                    <p className="m-0 text-[14px] font-extrabold text-stone-600">{w.crop.another}</p>
                                </div>
                            )}
                            <CropMasterPicker language={L} onFarm={onFarm} onFarmNames={onFarmNames} onPick={choice => { pickNew(choice); goCard('bound'); }} />
                        </div>
                    )}
                </Card>

                {/* ---- 3: the plot's boundary and area ---- */}
                <Card id="bound">
                    <span className="text-[13px] font-extrabold text-stone-500">{w.step(3, 5, L)}</span>
                    {chosenStrip}
                    <div className="space-y-3 rounded-3xl bg-white p-4 shadow-sm">
                        <h2 className="m-0 text-[24px] font-black text-stone-900">{w.bound.title}</h2>
                        {walked ? (
                            <>
                                <span className="block text-[28px] font-extrabold text-stone-900" data-testid="bound-acres">{digitsFor(String(measuredAcres), L)} {w.bound.unitAcre}</span>
                                <p className="m-0 rounded-xl bg-emerald-50 p-2.5 text-[14.5px] font-bold text-emerald-900" data-testid="bound-measured">{w.bound.measured}</p>
                                <Tap onClick={() => setWalking(true)} data-testid="bound-redo" className={BTN_LINK}>{w.bound.redo}</Tap>
                                <Tap onClick={() => goCard('charge')} data-testid="bound-next" className={BTN_GO}>{w.bound.next}</Tap>
                            </>
                        ) : (
                            <>
                                <Tap onClick={() => setWalking(true)} disabled={!cropChoice} data-testid="bound-walk" className={`${BTN_GO} flex items-center justify-center gap-2`}>
                                    <MapPin size={18} aria-hidden="true" />{w.bound.walk}
                                </Tap>
                                <p className="m-0 text-center text-[13.5px] font-semibold text-stone-600">{w.bound.walkHint}</p>
                                {typingArea ? (
                                    <div className="space-y-2">
                                        <label className={LABEL}>{w.bound.areaLabel}</label>
                                        <div className="flex gap-3">
                                            <input type="number" data-testid="plot-area" className={`${INPUT} flex-1 ${errors.area ? 'border-red-500 bg-red-50' : ''}`} placeholder="0" value={area}
                                                onChange={e => { setArea(parseFloat(e.target.value)); if (errors.area) setErrors({ ...errors, area: '' }); }} />
                                            <select className="w-1/3 rounded-xl border border-slate-200 bg-white p-3 font-bold outline-none" value={areaUnit} data-testid="plot-area-unit"
                                                onChange={e => setAreaUnit(e.target.value as LandUnit)}>
                                                <option value="Acre">{w.bound.unitAcre}</option>
                                                <option value="Guntha">{w.bound.unitGuntha}</option>
                                            </select>
                                        </div>
                                        {errors.area && <p data-testid="plot-area-error" className="m-0 flex items-center gap-1 text-[13px] font-extrabold text-red-600"><AlertTriangle size={13} aria-hidden="true" />{errors.area}</p>}
                                        <div className="flex flex-wrap gap-2">
                                            {w.bound.chips.map(a => (
                                                <Tap key={a} onClick={() => { setArea(Number(a)); setAreaUnit('Acre'); }} data-testid={`bound-chip-${a}`}
                                                    className={`min-h-[44px] rounded-full px-4 text-[15px] font-extrabold ring-1 ${Number(area) === Number(a) && areaUnit === 'Acre' ? 'bg-emerald-700 text-white ring-emerald-700' : 'bg-white text-stone-800 ring-stone-300'}`}>{digitsFor(a, L)}</Tap>
                                            ))}
                                        </div>
                                        <p className="m-0 rounded-xl bg-amber-50 p-2.5 text-[14px] font-bold text-amber-900" data-testid="bound-pending-note">{w.bound.pendingNote}</p>
                                        <Tap onClick={() => (hasArea ? goCard('charge') : setErrors({ area: ww.areaNeeded }))} data-testid="bound-next" className={BTN_GO}>{w.bound.next}</Tap>
                                    </div>
                                ) : (
                                    <Tap onClick={() => setTypingArea(true)} data-testid="bound-type" className={BTN_WHITE}>{w.bound.typeArea}</Tap>
                                )}
                            </>
                        )}
                    </div>
                </Card>

                {/* ---- 4: the charge (no amount yet, nothing is paid in the app) ---- */}
                <Card id="charge">
                    <span className="text-[13px] font-extrabold text-stone-500">{w.step(4, 5, L)}</span>
                    {chosenStrip}
                    <div className="space-y-3 rounded-3xl bg-white p-4 shadow-sm">
                        <h2 className="m-0 text-[24px] font-black text-stone-900">{w.charge.title}</h2>
                        {cropChoice && hasArea ? (
                            <>
                                <dl className="m-0 divide-y divide-stone-100" data-testid="charge-rows">
                                    {[w.charge.rows[0], [w.charge.cropAndArea, `${chosenLabel} · ${digitsFor(String(areaShown), L)} ${areaUnitShown === 'Guntha' ? w.bound.unitGuntha : w.bound.unitAcre}`] as const, ...w.charge.rows.slice(1)].map(([k, v]) => (
                                        <div key={k} className="flex items-baseline justify-between gap-3 py-2"><dt className="text-[14px] font-semibold text-stone-500">{k}</dt><dd className="m-0 text-right text-[15px] font-extrabold text-stone-900">{v}</dd></div>
                                    ))}
                                </dl>
                                <p className="m-0 rounded-xl bg-stone-100 p-2.5 text-[14px] font-bold text-stone-700" data-testid="charge-note">{w.charge.note}</p>
                                <Tap onClick={() => goCard('details')} data-testid="charge-next" className={BTN_GO}>{w.charge.next}</Tap>
                            </>
                        ) : (
                            <>
                                <p className="m-0 text-[15px] font-bold text-stone-600" data-testid="charge-need">{w.charge.needFirst}</p>
                                <Tap onClick={() => goCard(cropChoice ? 'bound' : 'crop')} data-testid="charge-goto" className={BTN_WHITE}>{w.charge.goThere}</Tap>
                            </>
                        )}
                    </div>
                </Card>

                {/* ---- 5: the plot's details (every question the old wizard asked) ---- */}
                <Card id="details">
                    <span className="text-[13px] font-extrabold text-stone-500">{w.step(5, 5, L)}</span>
                    {chosenStrip}
                    <div className="space-y-4 rounded-3xl bg-white p-4 shadow-sm">
                        <h2 className="m-0 text-[24px] font-black text-stone-900">{w.details.title}</h2>
                        <div>
                            <label className={LABEL}>{w.details.plotName} *</label>
                            <input data-testid="plot-name" className={`${INPUT} ${errors.plotName ? 'border-red-500 bg-red-50' : ''}`} placeholder={ww.plotNameExample(nextName)} value={plotName}
                                onChange={e => { setPlotName(e.target.value); if (errors.plotName) setErrors({ ...errors, plotName: '' }); }} />
                            {errors.plotName && <p data-testid="plot-name-error" className="m-0 mt-1 flex items-center gap-1 text-[13px] font-extrabold text-red-600"><AlertTriangle size={13} aria-hidden="true" />{errors.plotName}</p>}
                        </div>
                        {cropChoice && (
                            <div>
                                <VarietySelector cropName={cropName} value={variety} language={language ?? 'mr'} error={errors.variety}
                                    onChange={v => { setVariety(v); if (errors.variety) setErrors({ ...errors, variety: '' }); }} />
                                <p className="m-0 mt-1 text-[13px] text-slate-500">{ww.varietyOrNext}</p>
                            </div>
                        )}
                        <div>
                            <div className="flex rounded-xl bg-slate-100 p-1" role="group">
                                {(['Seed', 'Nursery'] as const).map(type => (
                                    <button key={type} type="button" data-testid={`material-${type}`} onClick={() => setMaterialType(type)}
                                        className={`flex-1 rounded-lg py-3 text-sm font-bold ${materialType === type ? 'bg-white text-emerald-800 shadow' : 'text-slate-500'}`}>
                                        {lang?.t ? lang.t(type === 'Seed' ? 'profile.seeds' : 'profile.saplings') : type}
                                    </button>
                                ))}
                            </div>
                            {materialType === 'Seed' ? (
                                <div className="mt-3 space-y-3">
                                    <input data-testid="seed-company" className={INPUT} placeholder={ww.seedCompanyExample} value={seedCompany}
                                        onChange={e => { setSeedCompany(e.target.value); if (errors.variety) setErrors({ ...errors, variety: '' }); }} />
                                    <div className="flex gap-3">
                                        <input type="number" data-testid="seed-qty" className={`${INPUT} flex-1 ${errors.seedQty ? 'border-red-500 bg-red-50' : ''}`} placeholder="0" value={seedQty}
                                            onChange={e => { setSeedQty(parseFloat(e.target.value)); if (errors.seedQty) setErrors({ ...errors, seedQty: '' }); }} />
                                        <select data-testid="seed-unit" className="w-1/3 rounded-xl border border-slate-200 bg-white p-3 outline-none" value={seedUnit} onChange={e => setSeedUnit(e.target.value)}>
                                            <option value="kg">{ww.units.kg}</option><option value="gm">{ww.units.gm}</option><option value="Packets">{ww.units.Packets}</option>
                                        </select>
                                    </div>
                                    {errors.seedQty && <p className="m-0 text-[13px] font-extrabold text-red-600" data-testid="seed-qty-error">{errors.seedQty}</p>}
                                </div>
                            ) : (
                                <div className="mt-3 space-y-3">
                                    <input data-testid="nursery-name" className={INPUT} placeholder={ww.nurseryExample} value={nurseryName}
                                        onChange={e => { setNurseryName(e.target.value); if (errors.variety) setErrors({ ...errors, variety: '' }); }} />
                                    <input type="number" data-testid="plant-age" className={`${INPUT} ${errors.plantAge ? 'border-red-500 bg-red-50' : ''}`} placeholder={ww.plantAgeExample} value={plantAge}
                                        onChange={e => { setPlantAge(parseFloat(e.target.value)); if (errors.plantAge) setErrors({ ...errors, plantAge: '' }); }} />
                                    {errors.plantAge && <p className="m-0 text-[13px] font-extrabold text-red-600" data-testid="plant-age-error">{errors.plantAge}</p>}
                                </div>
                            )}
                        </div>
                        {errors.variety && <p className="m-0 flex items-center gap-1 rounded-xl bg-red-50 p-2.5 text-[13.5px] font-bold text-red-700" data-testid="variety-error"><AlertTriangle size={14} aria-hidden="true" />{errors.variety}</p>}
                        {cropChoice && (
                            <PlotStartQuestion language={language ?? 'mr'} wordKey={plantingWordKey(checkedSchedule?.referenceType)} mode={startMode} onMode={setStartMode}
                                earlierKey={earlierKey} onEarlierKey={setEarlierKey} minKey={earliestPlantingDate(todayKey)} maxKey={todayKey} todayKey={todayKey} problem={earlierProblem}
                                dayCount={chosenKey ? dayCountOn(chosenKey, todayKey) : null} checked={checkedSchedule} prepKey={prepKey} onPrepKey={setPrepKey} />
                        )}
                        {server && (
                            <PlotWaterQuestion sources={server.waterSources.map(s => s.item)} value={water} onChange={setWater} language={language ?? 'mr'}
                                onOpenWaterPage={onOpenWaterPage && startReady ? () => { create(); onOpenWaterPage(); } : undefined} />
                        )}
                    </div>
                    <div className="flex-1" />
                    <Tap onClick={create} disabled={!startReady} data-testid="plot-create" className={`${BTN_GO} flex items-center justify-center gap-2`}><Check size={18} aria-hidden="true" />{w.details.create}</Tap>
                </Card>
            </div>
            <p className="m-0 bg-stone-50 pb-2 text-center text-[12.5px] font-semibold text-stone-400">{w.hint}</p>
            <BackStrip onBack={onCancel} aboveTabs={false} testId="deck-close" language={language} />

            {walking && (
                <BoundaryMapModal
                    headerCaption={`${chosenLabel || boundWords.cropFallback} · ${plotName.trim() || boundWords.plotFallback}`}
                    headerTitle={boundWords.plotTitle}
                    onClose={() => setWalking(false)}
                    onPlotComplete={(geoData, choice) => { setWalked({ geoData, choice }); setErrors({}); return true; }}
                    onDone={() => { setWalking(false); goCard('charge'); }}
                    existingGeoData={walked?.geoData}
                    recordedAreaAcres={Number(area) > 0 ? Number(area) : null}
                    offerUseAsPlotArea
                />
            )}
        </div>
    );
};

export default PlotCardsDeck;
