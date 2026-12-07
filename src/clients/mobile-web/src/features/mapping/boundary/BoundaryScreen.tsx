/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (plan PLOT-BOUNDARY-GPS-WALK-2026-12-07, Task 2)
 *
 * Where a field's edge is measured: walk to each corner, or tap the corners on the map. The phone's place is watched only
 * while this screen is open. Walking needs no map and no network: without Google the corners are drawn as an outline.
 * Nothing is saved until the person presses जतन करा, and the plot's recorded area changes only if he ticks it.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { LocateFixed } from 'lucide-react';
import { MAX_CORNERS, measureBoundary, type BoundaryPoint, type LatLng } from '../../../domain/plotBoundary/boundaryGeometry';
import { MAX_CORNER_ACCURACY_METRES, accuracyRangeOf, combineReadings } from '../../../domain/plotBoundary/cornerReadings';
import type { PlotBoundarySource, PlotGeoData } from '../../../domain/types/farm.types';
import { useOptionalLanguage } from '../../../i18n/LanguageContext';
import { useLivePosition } from '../../../infrastructure/device/useLivePosition';
import { GooglePlotMap } from '../../../infrastructure/mapping/GooglePlotMap';
import { usePlotMapStatus } from '../../../infrastructure/mapping/usePlotMapStatus';
import { Tap } from '../../../shared/components/ui/placeUi';
import { ChoosePanel, CornerPanel, ReviewPanel, type PanelMessage } from './BoundaryPanels';
import { OutlineSketch } from './OutlineSketch';
import { boundaryFont, boundaryLanguageOf, boundaryWords, countText } from './boundaryWords';

/** How long the phone gathers readings for one corner. */
export const CORNER_GATHER_MS = 4_000;

export interface BoundarySaveDetails {
    /** The corners as taken, with each one's accuracy and time (both `null` for a corner placed on the map). */
    points: BoundaryPoint[];
    source: PlotBoundarySource;
    useAsPlotArea: boolean;
}

export interface BoundaryScreenProps {
    existingGeoData?: PlotGeoData;
    /** Called when the person presses save. `false` (or a throw) keeps the screen open and says it was not saved. */
    onPlotComplete: (geoData: PlotGeoData, details: BoundarySaveDetails) => void | boolean | Promise<void | boolean>;
    isReadOnly?: boolean;
    /** Close the screen after a save. */
    onDone?: () => void;
    /** The plot's area on record, in acres. */
    recordedAreaAcres?: number | null;
    offerUseAsPlotArea?: boolean;
    /** Whether closing now would lose corners taken or moved. */
    onUnsavedChange?: (unsaved: boolean) => void;
}

type Way = 'walk' | 'draw' | 'edit';
type Step = 'choose' | Way | 'review';

const mapPoint = (p: LatLng): BoundaryPoint => ({
    lat: Math.round(p.lat * 1e7) / 1e7,
    lng: Math.round(p.lng * 1e7) / 1e7,
    accuracyMeters: null,
    capturedAtUtc: null,
});

export const BoundaryScreen: React.FC<BoundaryScreenProps> = ({
    existingGeoData, onPlotComplete, isReadOnly = false, onDone, recordedAreaAcres = null, offerUseAsPlotArea = false, onUnsavedChange,
}) => {
    const lang = boundaryLanguageOf(useOptionalLanguage()?.language);
    const words = boundaryWords(lang);
    const font = boundaryFont(lang);
    const map = usePlotMapStatus();
    const live = useLivePosition(true);

    const saved = useMemo(() => (existingGeoData?.boundary ?? []).map(p => mapPoint(p)), [existingGeoData]);
    const [step, setStep] = useState<Step>('choose');
    const [way, setWay] = useState<Way>('walk');
    const [corners, setCorners] = useState<BoundaryPoint[]>([]);
    const [moved, setMoved] = useState(false);
    const [message, setMessage] = useState<PanelMessage | null>(null);
    const [gathering, setGathering] = useState(false);
    const [askDiscard, setAskDiscard] = useState(false);
    const [useAsArea, setUseAsArea] = useState(false);
    const [saving, setSaving] = useState(false);
    const [centreRequest, setCentreRequest] = useState(0);
    const alive = useRef(true);
    useEffect(() => {
        alive.current = true;
        return () => { alive.current = false; };
    }, []);

    const shown = step === 'choose' ? saved : corners;
    const measured = useMemo(() => measureBoundary(shown), [shown]);
    const savedAcres = saved.length >= 3 ? existingGeoData!.calculatedAreaAcres : null;
    const unsaved = step === 'review' || (step === 'edit' ? moved : step !== 'choose' && corners.length > 0);
    useEffect(() => { onUnsavedChange?.(unsaved); }, [unsaved, onUnsavedChange]);

    const leave = () => {
        setStep('choose');
        setCorners([]);
        setMessage(null);
        setAskDiscard(false);
    };

    const start = (next: Way) => {
        setWay(next);
        setStep(next);
        setCorners(next === 'edit' ? saved : []);
        setMoved(false);
        setMessage(null);
        setAskDiscard(false);
        setUseAsArea(false);
    };

    const takeCorner = async () => {
        if (gathering) return;
        if (corners.length >= MAX_CORNERS) {
            setMessage({ good: false, text: words.tooMany });
            return;
        }
        setGathering(true);
        setMessage(null);
        const readings = await live.gather(CORNER_GATHER_MS);
        if (!alive.current) return;
        setGathering(false);
        const result = combineReadings(readings);
        if (result.ok === false) {
            setMessage({ good: false, text: result.reason === 'poor_accuracy' ? words.poor(result.bestAccuracyMeters) : words.noReading });
            return;
        }
        // Every way to change the corners is off while gathering, so this list is still the one on screen.
        setCorners([...corners, result.corner]);
        setMessage({ good: true, text: words.taken(corners.length + 1) });
        navigator.vibrate?.(40);
    };

    const tapMap = (point: LatLng) => {
        setCorners(list => (list.length >= MAX_CORNERS ? list : [...list, mapPoint(point)]));
    };

    const edited = (ring: LatLng[]) => {
        setCorners(list => ring.map(p => {
            const next = mapPoint(p);
            return list.find(old => old.lat === next.lat && old.lng === next.lng) ?? next;
        }));
        setMoved(true);
    };

    const cancel = () => {
        if (corners.length > 0 && (way !== 'edit' || moved)) setAskDiscard(true);
        else leave();
    };

    const finish = () => {
        if (!measured.ok) return;
        setMessage(null);
        setStep('review');
    };

    const save = async () => {
        if (!measured.ok || saving) return;
        const { ring, centre, areaAcres } = measured.measurement;
        const source: PlotBoundarySource = way === 'walk' ? 'gps_walk' : 'map_drawn';
        const range = accuracyRangeOf(ring);
        setSaving(true);
        setMessage(null);
        let ok = false;
        try {
            ok = (await onPlotComplete({
                boundary: ring.map(p => ({ lat: p.lat, lng: p.lng })),
                center: centre,
                calculatedAreaAcres: areaAcres,
                drawnAt: new Date().toISOString(),
                source,
                ...(range ? { accuracyMeters: range.worstMeters } : {}),
            }, { points: ring, source, useAsPlotArea: offerUseAsPlotArea && useAsArea })) !== false;
        } catch (err) {
            console.error('[BoundaryScreen] the boundary could not be saved', err);
        }
        if (!alive.current) return;
        setSaving(false);
        if (!ok) {
            setMessage({ good: false, text: words.saveFailed });
            return;
        }
        if (onDone) onDone();
        else leave();
    };

    const { reading, status } = live;
    const weakMetres = reading && reading.accuracyMeters > MAX_CORNER_ACCURACY_METRES ? reading.accuracyMeters : null;
    const mapReady = map.status === 'ready';

    return (
        <div className="flex h-full min-h-0 flex-col bg-white" style={{ fontFamily: font }} data-testid="boundary-screen">
            {map.loader}

            <div className="shrink-0 px-3 py-1.5" aria-live="polite">
                {status === 'live' && reading ? (
                    <p className="m-0 text-[14px] font-extrabold text-blue-800" data-testid="boundary-position">{words.youAreHere(reading.accuracyMeters)}</p>
                ) : status === 'searching' ? (
                    <p className="m-0 text-[14px] font-bold text-stone-600" data-testid="boundary-position">{words.searching}</p>
                ) : (
                    <div className="flex items-center gap-2">
                        <p className="m-0 min-w-0 flex-1 text-[13.5px] font-extrabold leading-snug text-rose-700" data-testid="boundary-position">
                            {status === 'denied' ? words.denied : words.noLocation}
                        </p>
                        <Tap onClick={live.retry} data-testid="boundary-retry" className="min-h-[44px] shrink-0 rounded-full border-2 border-rose-300 px-3 text-[13.5px] font-extrabold text-rose-800">
                            {words.retry}
                        </Tap>
                    </div>
                )}
            </div>

            {!mapReady && (
                <p className={`m-0 shrink-0 px-3 py-1.5 text-[13.5px] font-extrabold ${map.status === 'unavailable' ? 'bg-amber-50 text-amber-900' : 'bg-stone-50 text-stone-600'}`}
                    data-testid="boundary-map-note">
                    {map.status === 'unavailable' ? words.mapUnavailable : words.mapLoading}
                </p>
            )}

            <div className="relative min-h-[220px] flex-1">
                {mapReady ? (
                    <GooglePlotMap
                        corners={shown}
                        mode={step === 'edit' ? 'edit' : step === 'choose' ? 'view' : 'corners'}
                        position={reading}
                        follow={step === 'walk'}
                        frameShape={step === 'review'}
                        centreRequest={centreRequest}
                        cornerLabel={n => countText(n, lang)}
                        labelFont={font}
                        onTap={step === 'draw' ? tapMap : undefined}
                        onEdited={step === 'edit' ? edited : undefined}
                    />
                ) : (
                    <OutlineSketch corners={shown} position={reading} lang={lang} />
                )}
            </div>

            <div className="max-h-[62%] shrink-0 overflow-y-auto border-t border-stone-200 bg-white px-3 pt-2.5 pb-[calc(0.75rem+var(--safe-area-inset-bottom,env(safe-area-inset-bottom)))]">
                {mapReady && (
                    <div className="mb-2 flex justify-end">
                        <Tap onClick={() => setCentreRequest(n => n + 1)} disabled={!reading} data-testid="boundary-centre"
                            className="flex min-h-[44px] items-center gap-1.5 rounded-full border-2 border-blue-200 bg-white px-3.5 text-[14px] font-extrabold text-blue-800 disabled:opacity-40">
                            <LocateFixed size={18} aria-hidden="true" />{words.centre}
                        </Tap>
                    </div>
                )}
                {step === 'choose' ? (
                    <ChoosePanel
                        lang={lang} savedAcres={savedAcres} mapReady={mapReady} mapUnavailable={map.status === 'unavailable'}
                        readOnly={isReadOnly} onWalk={() => start('walk')} onDraw={() => start('draw')} onAdjust={() => start('edit')}
                    />
                ) : step === 'review' && measured.ok ? (
                    <ReviewPanel
                        lang={lang} areaAcres={measured.measurement.areaAcres} corners={measured.measurement.ring}
                        recordedAreaAcres={recordedAreaAcres} offerUseAsPlotArea={offerUseAsPlotArea} useAsPlotArea={useAsArea}
                        saving={saving} message={message} onToggle={() => setUseAsArea(on => !on)} onSave={() => { void save(); }}
                        onBack={() => { setMessage(null); setStep(way); }}
                    />
                ) : (
                    <CornerPanel
                        lang={lang} kind={way} corners={corners} measured={measured} gathering={gathering} message={message}
                        mapReady={mapReady} weakMetres={weakMetres} locationOff={status === 'denied'}
                        canFinish={measured.ok && (way !== 'edit' || moved)} askDiscard={askDiscard}
                        onTake={() => { void takeCorner(); }}
                        onUndo={() => { setMessage(null); setCorners(list => list.slice(0, -1)); }}
                        onFinish={finish} onCancel={cancel} onDiscard={leave} onKeep={() => setAskDiscard(false)}
                    />
                )}
            </div>
        </div>
    );
};
