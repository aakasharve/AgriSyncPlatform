/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (plan PLOT-BOUNDARY-GPS-WALK-2026-12-07, Task 2); r18-build-plan-2026-12-31
 * (Lane W9, D-245; the approved boundary page, frames 1-7; doctrine P4)
 *
 * Where a field's edge is measured: walk to each corner, or draw it on the map with live's tools (नकाशा हलवा / कोपरा टाका /
 * कोपरा सरकवा). A walked corner can be fixed on the map; the ring stays a walked one and that corner is saved as placed on
 * the map (no accuracy, no time). The phone's place is watched only while this screen is open. Walking needs no map and
 * no network: without Google the corners are drawn on a squared sheet. Nothing is saved until the person presses जतन करा,
 * and the plot's recorded area changes only if he ticks it. The area shown comes only from the corners he gave.
 *
 * The way back is the one मागे strip at the bottom: it steps back (and asks before throwing corners away); on the first
 * step it leaves the screen (`onClose`).
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { MAX_CORNERS, measureBoundary, type BoundaryPoint, type LatLng } from '../../../domain/plotBoundary/boundaryGeometry';
import { MAX_CORNER_ACCURACY_METRES, accuracyRangeOf, combineReadings } from '../../../domain/plotBoundary/cornerReadings';
import { cornersPlacedOnMap } from '../../../domain/plotBoundary/plotBoundaryOnPlot';
import type { PlotBoundarySource, PlotGeoData } from '../../../domain/types/farm.types';
import { useOptionalLanguage } from '../../../i18n/LanguageContext';
import { useLivePosition } from '../../../infrastructure/device/useLivePosition';
import { GooglePlotMap, type MovedCornerMark, type PlotMapTool } from '../../../infrastructure/mapping/GooglePlotMap';
import { usePlotMapStatus } from '../../../infrastructure/mapping/usePlotMapStatus';
import BackStrip from '../../../shared/components/ui/BackStrip';
import { MapAreaCard, MapLabel, MapTools } from './BoundaryMapBits';
import { ChoosePanel, CornerPanel, MapNote, PlaceLine, ReviewPanel, type PanelMessage } from './BoundaryPanels';
import { OutlineSketch } from './OutlineSketch';
import { boundaryFont, boundaryLanguageOf, boundaryWords, countText } from './boundaryWords';
import { CORNER_RING, cornerTone, followShapeEdit, mapPoint, plainCorner, putBackMoved, type DraftCorner } from './draftCorners';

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
    /** Leave the screen from its first step (the मागे strip there). Without it the first step has no strip. */
    onClose?: () => void;
    /** The plot's area on record, in acres. */
    recordedAreaAcres?: number | null;
    offerUseAsPlotArea?: boolean;
    /** Whether closing now would lose corners taken or moved. */
    onUnsavedChange?: (unsaved: boolean) => void;
}

type Way = 'walk' | 'draw' | 'edit';
/** `fix`: walked corners, one being moved on the map. */
type Step = 'choose' | Way | 'fix' | 'review';
/** The question before corners are thrown away: leaving this way, or clearing them all while drawing. */
type Ask = 'leave' | 'clear' | null;

export const BoundaryScreen: React.FC<BoundaryScreenProps> = ({
    existingGeoData, onPlotComplete, isReadOnly = false, onDone, onClose, recordedAreaAcres = null, offerUseAsPlotArea = false, onUnsavedChange,
}) => {
    const lang = boundaryLanguageOf(useOptionalLanguage()?.language);
    const words = boundaryWords(lang);
    const font = boundaryFont(lang);
    const map = usePlotMapStatus();
    const live = useLivePosition(true);

    const saved = useMemo<DraftCorner[]>(() => (existingGeoData?.boundary ?? []).map(p => mapPoint(p)), [existingGeoData]);
    const [step, setStep] = useState<Step>('choose');
    const [way, setWay] = useState<Way>('walk');
    const [corners, setCorners] = useState<DraftCorner[]>([]);
    const [tool, setTool] = useState<PlotMapTool>('add');
    const [moved, setMoved] = useState(false);
    const [lastMoved, setLastMoved] = useState<number | null>(null);
    const [editKey, setEditKey] = useState(0);
    const [message, setMessage] = useState<PanelMessage | null>(null);
    const [gathering, setGathering] = useState(false);
    const [ask, setAsk] = useState<Ask>(null);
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
    const walked = way === 'walk' && step !== 'choose';
    const unsaved = step === 'review' || (step === 'edit' ? moved : step !== 'choose' && corners.length > 0);
    useEffect(() => { onUnsavedChange?.(unsaved); }, [unsaved, onUnsavedChange]);

    const leave = () => {
        setStep('choose');
        setCorners([]);
        setMessage(null);
        setAsk(null);
        setLastMoved(null);
    };

    const start = (next: Way) => {
        setWay(next);
        setStep(next);
        setCorners(next === 'edit' ? saved : []);
        setTool('add');
        setMoved(false);
        setLastMoved(null);
        setMessage(null);
        setAsk(null);
        setUseAsArea(false);
    };

    const takeCorner = async () => {
        if (gathering) return;
        if (corners.length >= MAX_CORNERS) {
            setMessage({ tone: 'bad', text: words.tooMany });
            return;
        }
        setGathering(true);
        setMessage(null);
        const readings = await live.gather(CORNER_GATHER_MS);
        if (!alive.current) return;
        setGathering(false);
        const result = combineReadings(readings);
        if (result.ok === false) {
            setMessage({ tone: 'bad', text: result.reason === 'poor_accuracy' ? words.poor(result.bestAccuracyMeters) : words.noReading });
            return;
        }
        // Every way to change the corners is off while gathering, so this list is still the one on screen.
        setCorners([...corners, result.corner]);
        setMessage({ tone: 'good', text: words.taken(corners.length + 1) });
        navigator.vibrate?.(40);
    };

    const tapMap = (point: LatLng) => {
        setCorners(list => (list.length >= MAX_CORNERS ? list : [...list, mapPoint(point)]));
    };

    const edited = (ring: LatLng[]) => {
        const next = followShapeEdit(corners, ring);
        const movedNow = next.findIndex((c, i) => c.from !== undefined && c !== corners[i]);
        setCorners(next);
        setMoved(true);
        if (step === 'fix') {
            setMessage(null);
            setLastMoved(movedNow >= 0 ? movedNow : null);
        }
    };

    const putBack = () => {
        setCorners(list => putBackMoved(list));
        setEditKey(k => k + 1);
        setLastMoved(null);
        setMessage(null);
    };

    const cancel = () => {
        if (corners.length > 0 && (way !== 'edit' || moved)) setAsk('leave');
        else leave();
    };

    const discard = () => {
        if (ask === 'clear') {
            setCorners([]);
            setAsk(null);
            setMessage(null);
        } else {
            leave();
        }
    };

    /** The मागे strip: one step back, asking first where corners would be lost. */
    const back = () => {
        if (gathering || saving) return;
        if (ask) { setAsk(null); return; }
        if (step === 'choose') { onClose?.(); return; }
        if (step === 'review') { setMessage(null); setStep(way); return; }
        if (step === 'fix') { setLastMoved(null); setStep('walk'); return; }
        cancel();
    };

    const finish = () => {
        if (!measured.ok) return;
        setMessage(null);
        setLastMoved(null);
        setAsk(null);
        setStep('review');
    };

    const save = async () => {
        if (!measured.ok || saving) return;
        const { ring, centre, areaAcres } = measured.measurement;
        const points = ring.map(plainCorner);
        // A walked ring stays a walked one, even with a corner fixed on the map (that corner says so by having no accuracy).
        const source: PlotBoundarySource = way === 'walk' ? 'gps_walk' : 'map_drawn';
        const range = accuracyRangeOf(points);
        const movedOnMap = cornersPlacedOnMap(source, points);
        setSaving(true);
        setMessage(null);
        let ok = false;
        try {
            ok = (await onPlotComplete({
                boundary: points.map(p => ({ lat: p.lat, lng: p.lng })),
                center: centre,
                calculatedAreaAcres: areaAcres,
                drawnAt: new Date().toISOString(),
                source,
                ...(range ? { accuracyMeters: range.worstMeters } : {}),
                ...(movedOnMap.length > 0 ? { cornersMovedOnMap: movedOnMap } : {}),
            }, { points, source, useAsPlotArea: offerUseAsPlotArea && useAsArea })) !== false;
        } catch (err) {
            console.error('[BoundaryScreen] the boundary could not be saved', err);
        }
        if (!alive.current) return;
        setSaving(false);
        if (!ok) {
            setMessage({ tone: 'bad', text: words.saveFailed });
            return;
        }
        if (onDone) onDone();
        else leave();
    };

    const { reading, status } = live;
    const weakMetres = reading && reading.accuracyMeters > MAX_CORNER_ACCURACY_METRES ? reading.accuracyMeters : null;
    const mapReady = map.status === 'ready';
    const drawing = step === 'draw';
    const mapTool: PlotMapTool | undefined = drawing ? tool : step === 'fix' || step === 'edit' ? 'move' : step === 'walk' ? 'pan' : undefined;
    const movedMarks: MovedCornerMark[] = step === 'fix' || step === 'walk'
        ? corners.flatMap((c, i) => (c.from ? [{ from: c.from, to: c, label: countText(i + 1, lang) }] : []))
        : [];
    const movedNote = step === 'fix' && lastMoved !== null && corners[lastMoved]?.from
        ? { tone: 'blue' as const, text: words.movedLine(lastMoved + 1) } : null;
    const showStrip = step !== 'choose' || Boolean(onClose);

    return (
        <div className="flex h-full min-h-0 flex-col bg-white" style={{ fontFamily: font }} data-testid="boundary-screen">
            {map.loader}

            {!mapReady && <MapNote lang={lang} unavailable={map.status === 'unavailable'} />}

            <PlaceLine lang={lang} status={status} reading={reading} showCentre={mapReady}
                onCentre={() => setCentreRequest(n => n + 1)} onRetry={live.retry} />

            <div className="relative min-h-[200px] flex-1">
                {mapReady ? (
                    <GooglePlotMap
                        corners={shown}
                        mode={step === 'choose' ? 'view' : 'corners'}
                        tool={mapTool}
                        editKey={editKey}
                        cornerColour={i => CORNER_RING[cornerTone(shown[i] ?? { accuracyMeters: null }, walked)]}
                        movedCorners={movedMarks}
                        oldPlaceLabel={words.wasHere}
                        position={reading}
                        follow={step === 'walk'}
                        frameShape={step === 'review'}
                        centreRequest={centreRequest}
                        cornerLabel={n => countText(n, lang)}
                        labelFont={font}
                        onTap={drawing ? tapMap : undefined}
                        onEdited={mapTool === 'move' ? edited : undefined}
                    />
                ) : (
                    <OutlineSketch corners={shown} walked={walked} position={reading} lang={lang} />
                )}
                {mapReady && drawing && (
                    <MapTools lang={lang} tool={tool} moveOff={corners.length < 3} onPick={next => { setTool(next); setAsk(null); }} />
                )}
                {mapReady && drawing && corners.length >= 3 && measured.ok && (
                    <MapAreaCard lang={lang} acres={measured.measurement.areaAcres} />
                )}
                {mapReady && step === 'fix' && <MapLabel text={words.drag} />}
            </div>

            <div className="max-h-[60%] shrink-0 overflow-y-auto border-t border-stone-200 bg-white px-3 pt-2.5 pb-3">
                {step === 'choose' ? (
                    <ChoosePanel
                        lang={lang} saved={saved.length >= 3 && existingGeoData ? existingGeoData : null} mapReady={mapReady}
                        mapUnavailable={map.status === 'unavailable'} readOnly={isReadOnly}
                        onWalk={() => start('walk')} onDraw={() => start('draw')} onAdjust={() => start('edit')}
                    />
                ) : step === 'review' && measured.ok ? (
                    <ReviewPanel
                        lang={lang} areaAcres={measured.measurement.areaAcres} corners={measured.measurement.ring}
                        recordedAreaAcres={recordedAreaAcres} offerUseAsPlotArea={offerUseAsPlotArea} useAsPlotArea={useAsArea}
                        saving={saving} message={message} onToggle={() => setUseAsArea(on => !on)} onSave={() => { void save(); }}
                    />
                ) : (
                    <CornerPanel
                        lang={lang} kind={step === 'review' ? way : step} tool={tool} corners={corners} measured={measured}
                        gathering={gathering} message={movedNote ?? message} mapReady={mapReady} weakMetres={weakMetres}
                        locationOff={status === 'denied'} canFinish={measured.ok && (way !== 'edit' || moved)} asking={ask !== null}
                        onTake={() => { void takeCorner(); }}
                        onUndo={() => { setMessage(null); setCorners(list => list.slice(0, -1)); }}
                        onClear={() => setAsk('clear')}
                        onFix={() => { setMessage(null); setLastMoved(null); setEditKey(k => k + 1); setStep('fix'); }}
                        onPutBack={putBack}
                        onFinish={finish} onDiscard={discard} onKeep={() => setAsk(null)}
                    />
                )}
            </div>

            {showStrip && <BackStrip onBack={back} aboveTabs={false} testId="boundary-back" language={lang} />}
        </div>
    );
};
