/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (plan PLOT-BOUNDARY-GPS-WALK-2026-12-07, Task 2); r18-build-plan-2026-12-31
 * (Lane W9, D-245; the approved boundary page, frames 1-7)
 *
 * The lower halves of the boundary screen: where the phone is, choose how (or see the saved boundary), take the corners,
 * check and save. Words and buttons only; they sit under the map, never on top of it, and they work the same when there
 * is no map. Big touch targets throughout. Leaving or stepping back is the screen's one मागे strip, never a button here.
 */
import React from 'react';
import { Check, CloudOff, Eraser, Footprints, LocateFixed, Lock, MapPin, Move, PenLine, Square, SquareCheckBig, Undo2, X } from 'lucide-react';
import type { BoundaryMeasureResult, BoundaryPoint } from '../../../domain/plotBoundary/boundaryGeometry';
import { accuracyRangeOf, cornerAccuracyWord, type PositionReading } from '../../../domain/plotBoundary/cornerReadings';
import type { PlotGeoData } from '../../../domain/types/farm.types';
import type { LivePositionStatus } from '../../../infrastructure/device/useLivePosition';
import { BigButton, Tap } from '../../../shared/components/ui/placeUi';
import { boundaryWords, countText, type BoundaryLanguage } from './boundaryWords';
import { cornerTone, type CornerTone, type DraftCorner } from './draftCorners';

export interface PanelMessage { tone: 'good' | 'bad' | 'blue'; text: string }

const MESSAGE_TONE: Record<PanelMessage['tone'], string> = {
    good: 'bg-emerald-50 text-emerald-800',
    bad: 'bg-rose-50 text-rose-800',
    blue: 'bg-blue-50 text-blue-900',
};

export const MessageLine: React.FC<{ message: PanelMessage | null }> = ({ message }) => (
    <div aria-live="polite">
        {message && (
            <p data-testid="boundary-message" className={`m-0 rounded-2xl px-3 py-2 text-[14.5px] font-extrabold leading-snug ${MESSAGE_TONE[message.tone]}`}>
                {message.text}
            </p>
        )}
    </div>
);

/** The phone's own figure as a plain word, the metres beside it in small type so the word never hides the real figure. */
export const AccuracyTag: React.FC<{ lang: BoundaryLanguage; metres: number; testId?: string }> = ({ lang, metres, testId }) => {
    const words = boundaryWords(lang);
    const word = cornerAccuracyWord(metres);
    const tone = word === 'accurate' ? 'bg-emerald-100 text-emerald-900' : word === 'lessAccurate' ? 'bg-amber-100 text-amber-900' : 'bg-rose-100 text-rose-900';
    return (
        <span data-testid={testId} className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[12.5px] font-extrabold leading-snug ${tone}`}>
            {word !== 'refused' && <span>{words.accuracyWord[word]}</span>}
            <small className="text-[11.5px] font-bold opacity-75">{words.plusMinus(metres)}</small>
        </span>
    );
};

/** The map could not be shown: said once, in amber, above everything (frames 5a, 5b). While it is coming: in grey. */
export const MapNote: React.FC<{ lang: BoundaryLanguage; unavailable: boolean }> = ({ lang, unavailable }) => {
    const words = boundaryWords(lang);
    return (
        <p data-testid="boundary-map-note"
            className={`mx-3 mt-2 mb-0 flex shrink-0 items-start gap-2 rounded-2xl px-3 py-1.5 text-[13.5px] font-extrabold leading-snug ${
                unavailable ? 'border border-amber-300 bg-amber-50 text-amber-900' : 'bg-stone-50 text-stone-600'}`}>
            {unavailable && <CloudOff size={18} className="mt-0.5 shrink-0" aria-hidden="true" />}
            <span>{unavailable ? words.mapUnavailable : words.mapLoading}</span>
        </p>
    );
};

/** Where the phone is now, how sure it is, and (with the map) the button that brings the map to him. */
export const PlaceLine: React.FC<{
    lang: BoundaryLanguage;
    status: LivePositionStatus;
    reading: PositionReading | null;
    showCentre: boolean;
    onCentre: () => void;
    onRetry: () => void;
}> = ({ lang, status, reading, showCentre, onCentre, onRetry }) => {
    const words = boundaryWords(lang);
    const centre = showCentre && (
        <Tap onClick={onCentre} disabled={!reading} data-testid="boundary-centre"
            className="ml-auto flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-full border-2 border-blue-200 bg-white px-2.5 text-[13px] font-extrabold text-blue-800 disabled:opacity-40">
            <LocateFixed size={16} aria-hidden="true" />{words.centre}
        </Tap>
    );
    return (
        <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-stone-100 px-3 py-1.5" aria-live="polite">
            {status === 'live' && reading ? (
                <p className="m-0 flex flex-wrap items-center gap-2 text-[13.5px] font-extrabold text-blue-900" data-testid="boundary-position">
                    <MapPin size={16} aria-hidden="true" />
                    <span>{words.youAreHere}</span>
                    <AccuracyTag lang={lang} metres={reading.accuracyMeters} testId="boundary-position-word" />
                </p>
            ) : status === 'searching' ? (
                <p className="m-0 text-[14px] font-bold text-stone-600" data-testid="boundary-position">{words.searching}</p>
            ) : (
                <>
                    <p className="m-0 min-w-0 flex-1 text-[13.5px] font-extrabold leading-snug text-rose-700" data-testid="boundary-position">
                        {status === 'denied' ? words.denied : words.noLocation}
                    </p>
                    <Tap onClick={onRetry} data-testid="boundary-retry" className="min-h-[44px] shrink-0 rounded-full border-2 border-rose-300 px-3 text-[13.5px] font-extrabold text-rose-800">
                        {words.retry}
                    </Tap>
                </>
            )}
            {status !== 'denied' && status !== 'unavailable' && centre}
        </div>
    );
};

const WayCard: React.FC<{
    testId: string; icon: React.ReactNode; title: string; hint: string; walk?: boolean; off?: boolean; disabled?: boolean; onClick: () => void;
}> = ({ testId, icon, title, hint, walk, off, disabled, onClick }) => (
    <Tap onClick={onClick} disabled={disabled} data-testid={testId}
        className={`flex flex-col items-center gap-1.5 rounded-[18px] border-2 px-2.5 pb-3 pt-2.5 text-center ${
            off ? 'border-stone-200 bg-stone-100' : 'border-emerald-200 bg-white shadow-[0_6px_16px_-12px_rgba(4,120,87,0.5)]'} ${disabled && !off ? 'opacity-60' : ''}`}>
        <span className={`grid h-[46px] w-[46px] place-items-center rounded-[15px] ${
            off ? 'bg-stone-200 text-stone-500' : walk ? 'bg-amber-100 text-amber-800' : 'bg-emerald-100 text-emerald-800'}`}>{icon}</span>
        <b className={`text-[16px] font-extrabold leading-snug ${off ? 'text-stone-500' : 'text-stone-900'}`}>{title}</b>
        <small className={`text-[12.5px] font-bold leading-snug ${off ? 'text-rose-800' : 'text-stone-600'}`}>{hint}</small>
    </Tap>
);

const CHIP_TONE: Record<CornerTone, { chip: string; ring: string }> = {
    good: { chip: 'bg-emerald-100 text-emerald-900', ring: 'border-emerald-700 text-emerald-800' },
    placed: { chip: 'bg-emerald-100 text-emerald-900', ring: 'border-emerald-700 text-emerald-800' },
    ok: { chip: 'bg-amber-100 text-amber-900', ring: 'border-amber-700 text-amber-900' },
    fixed: { chip: 'bg-blue-100 text-blue-900', ring: 'border-blue-700 text-blue-900' },
};

/** One corner: its number, how it was taken in one word, and the phone's metres in small type when it read them. */
const CornerChip: React.FC<{ lang: BoundaryLanguage; n: number; tone: CornerTone; metres: number | null; testId?: string }> = ({ lang, n, tone, metres, testId }) => {
    const words = boundaryWords(lang);
    const word = tone === 'fixed' ? words.fixedOnMap : tone === 'placed' || metres === null ? null
        : cornerAccuracyWord(metres) === 'refused' ? null : words.accuracyWord[tone === 'good' ? 'accurate' : 'lessAccurate'];
    return (
        <li data-testid={testId} className={`flex items-center gap-1.5 rounded-full py-[3px] pl-1 pr-2.5 text-[12.5px] font-extrabold leading-snug ${CHIP_TONE[tone].chip}`}>
            <i className={`grid h-[22px] w-[22px] shrink-0 place-items-center rounded-full border-2 bg-white text-[12px] not-italic ${CHIP_TONE[tone].ring}`}>{countText(n, lang)}</i>
            {word && <span>{word}</span>}
            {metres !== null && <small className="text-[11.5px] font-bold text-stone-500">{words.plusMinus(metres)}</small>}
        </li>
    );
};

export const ChoosePanel: React.FC<{
    lang: BoundaryLanguage;
    /** The saved shape, or `null` when there is none. */
    saved: PlotGeoData | null;
    mapReady: boolean;
    mapUnavailable: boolean;
    readOnly: boolean;
    onWalk: () => void;
    onDraw: () => void;
    onAdjust: () => void;
}> = ({ lang, saved, mapReady, mapUnavailable, readOnly, onWalk, onDraw, onAdjust }) => {
    const words = boundaryWords(lang);
    const how = saved?.source === 'gps_walk' ? words.savedWalked : saved?.source === 'map_drawn' ? words.cardDrawn : null;
    const fixed = saved?.source === 'gps_walk'
        ? [...new Set(saved.cornersMovedOnMap ?? [])].filter(i => Number.isInteger(i) && i >= 0 && i < saved.boundary.length).sort((a, b) => a - b)
        : [];
    return (
        <div className="space-y-2.5">
            {saved && (
                <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="m-0 text-[15px] font-extrabold text-stone-900" data-testid="boundary-saved-line">{words.current(saved.calculatedAreaAcres)}</p>
                        {how && (
                            <span data-testid="boundary-saved-how" className={`rounded-full px-2.5 py-0.5 text-[12.5px] font-extrabold leading-snug ${
                                saved.source === 'gps_walk' ? 'bg-emerald-100 text-emerald-900' : 'bg-blue-100 text-blue-900'}`}>{how}</span>
                        )}
                    </div>
                    {fixed.length > 0 && (
                        <ul className="m-0 flex list-none flex-wrap gap-1.5 p-0">
                            {fixed.map(i => <CornerChip key={i} lang={lang} n={i + 1} tone="fixed" metres={null} testId="boundary-saved-fixed" />)}
                        </ul>
                    )}
                </div>
            )}
            {!readOnly && (
                <>
                    <p className="m-0 text-[15px] font-extrabold text-stone-900" data-testid="boundary-ask">{saved ? words.changeAsk : words.chooseAsk}</p>
                    <div className="grid grid-cols-2 gap-2.5">
                        <WayCard testId="boundary-draw" onClick={onDraw} disabled={!mapReady} off={mapUnavailable}
                            icon={mapUnavailable ? <Lock size={22} aria-hidden="true" /> : <PenLine size={22} aria-hidden="true" />}
                            title={words.draw} hint={mapUnavailable ? words.drawNeedsMap : words.drawHint} />
                        <WayCard testId="boundary-walk" onClick={onWalk} walk icon={<Footprints size={22} aria-hidden="true" />} title={words.walk} hint={words.walkHint} />
                    </div>
                    {saved && mapReady && (
                        <Tap onClick={onAdjust} data-testid="boundary-adjust"
                            className="flex min-h-[48px] w-full items-center justify-center gap-1.5 rounded-2xl text-[14.5px] font-extrabold text-emerald-800">
                            <Move size={18} aria-hidden="true" />{words.adjust}
                        </Tap>
                    )}
                </>
            )}
        </div>
    );
};

const SecondButton: React.FC<{ onClick: () => void; disabled?: boolean; testId: string; icon: React.ReactNode; label: string; red?: boolean }> = ({
    onClick, disabled, testId, icon, label, red,
}) => (
    <Tap onClick={onClick} disabled={disabled} data-testid={testId}
        className={`flex min-h-[48px] items-center justify-center gap-1.5 rounded-[14px] border-2 px-2 py-1 text-center text-[14px] font-extrabold leading-snug disabled:opacity-40 ${
            red ? 'border-rose-200 bg-rose-50 text-rose-800' : 'border-stone-300 bg-white text-stone-900'}`}>
        {icon}<span>{label}</span>
    </Tap>
);

export type CornerKind = 'walk' | 'draw' | 'edit' | 'fix';

export const CornerPanel: React.FC<{
    lang: BoundaryLanguage;
    kind: CornerKind;
    /** The tool in hand while drawing. */
    tool: 'pan' | 'add' | 'move';
    corners: readonly DraftCorner[];
    measured: BoundaryMeasureResult<DraftCorner>;
    gathering: boolean;
    message: PanelMessage | null;
    mapReady: boolean;
    /** The phone's own figure now, when it is too poor to take a corner. */
    weakMetres: number | null;
    locationOff: boolean;
    canFinish: boolean;
    /** The question on screen before corners are thrown away, if any. */
    asking: boolean;
    onTake: () => void;
    onUndo: () => void;
    onClear: () => void;
    onFix: () => void;
    onPutBack: () => void;
    onFinish: () => void;
    onDiscard: () => void;
    onKeep: () => void;
}> = ({
    lang, kind, tool, corners, measured, gathering, message, mapReady, weakMetres, locationOff, canFinish, asking,
    onTake, onUndo, onClear, onFix, onPutBack, onFinish, onDiscard, onKeep,
}) => {
    const words = boundaryWords(lang);
    const walked = kind === 'walk' || kind === 'fix';
    const hint = walked ? null
        : !mapReady ? words.drawNeedsMap
            : kind === 'edit' || tool === 'move' ? words.drag
                : tool === 'pan' ? null
                    : corners.length === 0 ? words.tapStart : words.tapMore;
    // While drawing, the area is on the map's own card.
    const showArea = corners.length >= 3 && measured.ok && !(kind === 'draw' && mapReady);
    const anyMoved = corners.some(c => c.from);

    return (
        <div className="space-y-2.5">
            {hint && <p className="m-0 text-[14px] font-bold leading-snug text-stone-700" data-testid="boundary-hint">{hint}</p>}
            <MessageLine message={message} />
            <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                <p className="m-0 text-[16px] font-extrabold text-stone-900" data-testid="boundary-count">{words.corners(corners.length)}</p>
                {showArea && measured.ok && (
                    <p className="m-0 text-[17px] font-extrabold text-emerald-800" data-testid="boundary-area">{words.area(measured.measurement.areaAcres)}</p>
                )}
            </div>
            {corners.length < 3 && <p className="m-0 text-[13px] font-bold text-stone-600">{words.needThree}</p>}
            {corners.length >= 3 && measured.ok === false && (
                <p className="m-0 text-[14px] font-extrabold text-rose-700" data-testid="boundary-fault">{words.fault[measured.fault]}</p>
            )}
            {walked && corners.length > 0 && (
                <ol className="m-0 flex list-none flex-wrap gap-1.5 p-0" data-testid="boundary-corner-list">
                    {corners.map((corner, i) => (
                        <CornerChip key={`${i}-${corner.lat}-${corner.lng}`} lang={lang} n={i + 1} tone={cornerTone(corner, true)} metres={corner.accuracyMeters} />
                    ))}
                </ol>
            )}
            {kind === 'walk' && (
                <>
                    {!gathering && !message && weakMetres !== null && (
                        <p className="m-0 text-[13.5px] font-bold text-amber-800" data-testid="boundary-weak">{words.weakNow(weakMetres)}</p>
                    )}
                    <Tap onClick={onTake} disabled={gathering || locationOff} data-testid="boundary-take" rippleColor="rgba(255,255,255,0.35)"
                        className="flex min-h-[64px] w-full items-center justify-center gap-2.5 rounded-full bg-gradient-to-r from-emerald-700 via-emerald-600 to-emerald-500 px-5 text-[18px] font-extrabold text-white shadow-[0_12px_28px_-10px_rgba(4,120,87,0.6)] disabled:opacity-60">
                        {gathering
                            ? <><span className="h-5 w-5 animate-spin rounded-full border-[3px] border-white/40 border-t-white" aria-hidden="true" />{words.taking}</>
                            : <><MapPin size={22} aria-hidden="true" />{words.take}</>}
                    </Tap>
                </>
            )}
            {asking ? (
                <div className="space-y-2 rounded-2xl bg-amber-50 p-3 ring-1 ring-amber-200" data-testid="boundary-discard">
                    <p className="m-0 text-[15px] font-extrabold text-amber-900">{words.discardAsk}</p>
                    <div className="grid grid-cols-2 gap-2">
                        <SecondButton onClick={onKeep} testId="boundary-keep" icon={<Check size={18} aria-hidden="true" />} label={words.discardNo} />
                        <SecondButton onClick={onDiscard} testId="boundary-discard-yes" icon={<X size={18} aria-hidden="true" />} label={words.discardYes} red />
                    </div>
                </div>
            ) : kind === 'draw' ? (
                <>
                    <div className="grid grid-cols-2 gap-2">
                        <SecondButton onClick={onUndo} disabled={corners.length === 0} testId="boundary-undo" icon={<Undo2 size={18} aria-hidden="true" />} label={words.undo} />
                        <SecondButton onClick={onClear} disabled={corners.length === 0} testId="boundary-clear" icon={<Eraser size={18} aria-hidden="true" />} label={words.clear} red />
                    </div>
                    <BigButton onClick={onFinish} disabled={!canFinish} testId="boundary-finish"><Check size={20} aria-hidden="true" />{words.done}</BigButton>
                </>
            ) : kind === 'walk' ? (
                <>
                    <div className="grid grid-cols-2 gap-2">
                        <SecondButton onClick={onUndo} disabled={gathering || corners.length === 0} testId="boundary-undo" icon={<Undo2 size={18} aria-hidden="true" />} label={words.undo} />
                        <SecondButton onClick={onFinish} disabled={gathering || !canFinish} testId="boundary-finish" icon={<Check size={18} aria-hidden="true" />} label={words.done} />
                    </div>
                    {mapReady && corners.length > 0 && (
                        <Tap onClick={onFix} disabled={gathering} data-testid="boundary-fix"
                            className="flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-2xl text-center text-[14px] font-extrabold leading-snug text-emerald-800 disabled:opacity-40">
                            <Move size={18} aria-hidden="true" />{words.fixLink}
                        </Tap>
                    )}
                </>
            ) : kind === 'fix' ? (
                <div className="grid grid-cols-2 gap-2">
                    <SecondButton onClick={onPutBack} disabled={!anyMoved} testId="boundary-put-back" icon={<Undo2 size={18} aria-hidden="true" />} label={words.putBack} />
                    <SecondButton onClick={onFinish} disabled={!canFinish} testId="boundary-finish" icon={<Check size={18} aria-hidden="true" />} label={words.done} />
                </div>
            ) : (
                <BigButton onClick={onFinish} disabled={!canFinish} testId="boundary-finish"><Check size={20} aria-hidden="true" />{words.done}</BigButton>
            )}
        </div>
    );
};

const Figure: React.FC<{ label: string; value: string; testId: string; big?: boolean }> = ({ label, value, testId, big }) => (
    <div className="flex flex-wrap items-baseline justify-between gap-x-2.5 border-b border-stone-100 py-[7px] last:border-b-0" data-testid={testId}>
        <small className="text-[13px] font-extrabold text-stone-600">{label}</small>
        <b className={`text-right font-extrabold ${big ? 'text-[18px] text-emerald-800' : 'text-[15px] text-stone-900'}`}>{value}</b>
    </div>
);

export const ReviewPanel: React.FC<{
    lang: BoundaryLanguage;
    areaAcres: number;
    corners: readonly BoundaryPoint[];
    recordedAreaAcres: number | null;
    /** A plot has an area on record to replace; the farm's boundary does not ask. */
    offerUseAsPlotArea: boolean;
    useAsPlotArea: boolean;
    saving: boolean;
    message: PanelMessage | null;
    onToggle: () => void;
    onSave: () => void;
}> = ({ lang, areaAcres, corners, recordedAreaAcres, offerUseAsPlotArea, useAsPlotArea, saving, message, onToggle, onSave }) => {
    const words = boundaryWords(lang);
    // Only the corners the phone READ count; a corner placed on the map has no accuracy and is not given one (P4).
    const range = accuracyRangeOf(corners);
    const worstWord = range ? cornerAccuracyWord(range.worstMeters) : null;
    const rangeText = range ? words.accuracyRange(range.bestMeters, range.worstMeters) : null;
    const accuracy = !rangeText ? words.drawnOnMap
        : worstWord && worstWord !== 'refused' ? `${words.accuracyWord[worstWord]} · ${rangeText}` : rangeText;
    return (
        <div className="space-y-2" data-testid="boundary-review">
            <div className="rounded-2xl border border-stone-200 bg-white px-3 py-0.5">
                <Figure label={words.measured} value={words.acreGuntha(areaAcres)} testId="boundary-measured" big />
                {offerUseAsPlotArea && (
                    <Figure label={words.recorded} value={recordedAreaAcres ? words.acreGuntha(recordedAreaAcres) : words.notRecorded} testId="boundary-recorded" />
                )}
                <Figure label={words.accuracy} value={accuracy} testId="boundary-accuracy" />
            </div>
            <p className="m-0 text-[12.5px] font-bold leading-snug text-stone-600">{words.notSurvey}</p>
            {offerUseAsPlotArea && (
                <Tap onClick={onToggle} role="checkbox" aria-checked={useAsPlotArea} data-testid="boundary-use-area"
                    className={`flex min-h-[56px] w-full items-start gap-2.5 rounded-2xl border-2 bg-white px-3 py-2.5 text-left ${useAsPlotArea ? 'border-emerald-600' : 'border-stone-300'}`}>
                    {useAsPlotArea
                        ? <SquareCheckBig size={26} className="mt-px shrink-0 text-emerald-700" aria-hidden="true" />
                        : <Square size={26} className="mt-px shrink-0 text-stone-500" aria-hidden="true" />}
                    <span className="min-w-0 flex-1">
                        <b className="block text-[14.5px] font-extrabold leading-snug text-stone-900">{words.useAsArea}</b>
                        <small className="mt-0.5 block text-[12.5px] font-bold leading-snug text-stone-600">{words.useAsAreaNote}</small>
                    </span>
                </Tap>
            )}
            <MessageLine message={message} />
            <BigButton onClick={onSave} disabled={saving} testId="boundary-save"><Check size={22} aria-hidden="true" />{saving ? words.saving : words.save}</BigButton>
        </div>
    );
};
