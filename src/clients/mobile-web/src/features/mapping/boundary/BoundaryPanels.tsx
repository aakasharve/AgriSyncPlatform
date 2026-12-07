/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (plan PLOT-BOUNDARY-GPS-WALK-2026-12-07, Task 2)
 *
 * The three lower halves of the boundary screen: choose how, take the corners, check and save. Words and buttons only; they
 * sit under the map, never on top of it, and they work the same when there is no map. Big touch targets throughout.
 */
import React from 'react';
import { ArrowLeft, Check, Footprints, MapPin, PenLine, Square, SquareCheckBig, Undo2, X } from 'lucide-react';
import type { BoundaryMeasureResult, BoundaryPoint } from '../../../domain/plotBoundary/boundaryGeometry';
import { accuracyRangeOf } from '../../../domain/plotBoundary/cornerReadings';
import { BigButton, Tap } from '../../../shared/components/ui/placeUi';
import { boundaryWords, countText, metresText, type BoundaryLanguage } from './boundaryWords';

export interface PanelMessage { good: boolean; text: string }

export const MessageLine: React.FC<{ message: PanelMessage | null }> = ({ message }) => (
    <div aria-live="polite">
        {message && (
            <p data-testid="boundary-message" className={`m-0 rounded-2xl px-3 py-2 text-[14.5px] font-extrabold leading-snug ${message.good ? 'bg-emerald-50 text-emerald-800' : 'bg-rose-50 text-rose-800'}`}>
                {message.text}
            </p>
        )}
    </div>
);

const SecondButton: React.FC<{ onClick: () => void; disabled?: boolean; testId: string; icon: React.ReactNode; label: string; strong?: boolean }> = ({
    onClick, disabled, testId, icon, label, strong,
}) => (
    <Tap onClick={onClick} disabled={disabled} data-testid={testId}
        className={`flex min-h-[56px] flex-1 items-center justify-center gap-1.5 rounded-2xl px-2 text-[14px] font-extrabold leading-tight disabled:opacity-40 ${
            strong ? 'bg-emerald-700 text-white' : 'border-2 border-stone-200 bg-white text-stone-700'}`}>
        {icon}<span>{label}</span>
    </Tap>
);

export const ChoosePanel: React.FC<{
    lang: BoundaryLanguage;
    /** Acres of the saved shape, or `null` when there is none. */
    savedAcres: number | null;
    mapReady: boolean;
    mapUnavailable: boolean;
    readOnly: boolean;
    onWalk: () => void;
    onDraw: () => void;
    onAdjust: () => void;
}> = ({ lang, savedAcres, mapReady, mapUnavailable, readOnly, onWalk, onDraw, onAdjust }) => {
    const words = boundaryWords(lang);
    return (
        <div className="space-y-2.5">
            {savedAcres !== null && (
                <p className="m-0 text-[15px] font-extrabold text-stone-800" data-testid="boundary-saved-line">{words.current(savedAcres)}</p>
            )}
            {!readOnly && (
                <>
                    <div>
                        <BigButton onClick={onWalk} testId="boundary-walk"><Footprints size={22} aria-hidden="true" />{words.walk}</BigButton>
                        <p className="m-0 mt-1 text-center text-[13px] font-bold text-stone-600">{words.walkHint}</p>
                    </div>
                    <div>
                        <BigButton tone="white" onClick={onDraw} disabled={!mapReady} testId="boundary-draw"><PenLine size={20} aria-hidden="true" />{words.draw}</BigButton>
                        <p className="m-0 mt-1 text-center text-[13px] font-bold text-stone-600">{mapUnavailable ? words.drawNeedsMap : words.drawHint}</p>
                    </div>
                    {savedAcres !== null && mapReady && (
                        <Tap onClick={onAdjust} data-testid="boundary-adjust" className="min-h-[48px] w-full rounded-2xl text-[14.5px] font-extrabold text-emerald-800 underline">
                            {words.adjust}
                        </Tap>
                    )}
                </>
            )}
        </div>
    );
};

export const CornerPanel: React.FC<{
    lang: BoundaryLanguage;
    kind: 'walk' | 'draw' | 'edit';
    corners: readonly BoundaryPoint[];
    measured: BoundaryMeasureResult<BoundaryPoint>;
    gathering: boolean;
    message: PanelMessage | null;
    mapReady: boolean;
    /** The phone's own figure now, when it is too poor to take a corner. */
    weakMetres: number | null;
    locationOff: boolean;
    canFinish: boolean;
    askDiscard: boolean;
    onTake: () => void;
    onUndo: () => void;
    onFinish: () => void;
    onCancel: () => void;
    onDiscard: () => void;
    onKeep: () => void;
}> = ({ lang, kind, corners, measured, gathering, message, mapReady, weakMetres, locationOff, canFinish, askDiscard, onTake, onUndo, onFinish, onCancel, onDiscard, onKeep }) => {
    const words = boundaryWords(lang);
    const hint = kind === 'walk' ? null
        : !mapReady ? words.drawNeedsMap
            : kind === 'edit' ? words.drag
                : corners.length === 0 ? words.tapStart : words.tapMore;

    return (
        <div className="space-y-2.5">
            {hint && <p className="m-0 text-[14px] font-bold leading-snug text-stone-700" data-testid="boundary-hint">{hint}</p>}
            <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                <p className="m-0 text-[16px] font-extrabold text-stone-900" data-testid="boundary-count">{words.corners(corners.length)}</p>
                {corners.length >= 3 && measured.ok && (
                    <p className="m-0 text-[19px] font-extrabold text-emerald-800" data-testid="boundary-area">{words.area(measured.measurement.areaAcres)}</p>
                )}
            </div>
            {corners.length < 3 && <p className="m-0 text-[13px] font-bold text-stone-600">{words.needThree}</p>}
            {corners.length >= 3 && measured.ok === false && (
                <p className="m-0 text-[14px] font-extrabold text-rose-700" data-testid="boundary-fault">{words.fault[measured.fault]}</p>
            )}
            {kind === 'walk' && corners.length > 0 && (
                <ol className="m-0 flex list-none gap-1.5 overflow-x-auto p-0 pb-1" data-testid="boundary-corner-list">
                    {corners.map((corner, i) => (
                        <li key={`${i}-${corner.lat}-${corner.lng}`} className="flex shrink-0 items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-1 text-[13px] font-extrabold text-emerald-900 ring-1 ring-emerald-200">
                            <MapPin size={13} aria-hidden="true" />{countText(i + 1, lang)}
                            {corner.accuracyMeters !== null && <span className="text-emerald-700">±{metresText(corner.accuracyMeters, lang)}</span>}
                        </li>
                    ))}
                </ol>
            )}
            <MessageLine message={message} />
            {kind === 'walk' && (
                <>
                    {!gathering && !message && weakMetres !== null && (
                        <p className="m-0 text-[13.5px] font-bold text-amber-800" data-testid="boundary-weak">{words.weakNow(weakMetres)}</p>
                    )}
                    <Tap onClick={onTake} disabled={gathering || locationOff} data-testid="boundary-take" rippleColor="rgba(255,255,255,0.35)"
                        className="flex min-h-[72px] w-full items-center justify-center gap-2.5 rounded-full bg-gradient-to-r from-emerald-700 via-emerald-600 to-emerald-500 px-5 text-[20px] font-extrabold text-white shadow-[0_12px_28px_-10px_rgba(4,120,87,0.6)] disabled:opacity-60">
                        {gathering
                            ? <><span className="h-5 w-5 animate-spin rounded-full border-[3px] border-white/40 border-t-white" aria-hidden="true" />{words.taking}</>
                            : <><MapPin size={24} aria-hidden="true" />{words.take}</>}
                    </Tap>
                </>
            )}
            {askDiscard ? (
                <div className="space-y-2 rounded-2xl bg-amber-50 p-3 ring-1 ring-amber-200" data-testid="boundary-discard">
                    <p className="m-0 text-[15px] font-extrabold text-amber-900">{words.discardAsk}</p>
                    <div className="flex gap-2">
                        <SecondButton onClick={onKeep} testId="boundary-keep" icon={<ArrowLeft size={18} aria-hidden="true" />} label={words.discardNo} />
                        <SecondButton onClick={onDiscard} testId="boundary-discard-yes" icon={<X size={18} aria-hidden="true" />} label={words.discardYes} />
                    </div>
                </div>
            ) : (
                <div className="flex gap-2">
                    {kind !== 'edit' && (
                        <SecondButton onClick={onUndo} disabled={gathering || corners.length === 0} testId="boundary-undo" icon={<Undo2 size={18} aria-hidden="true" />} label={words.undo} />
                    )}
                    <SecondButton onClick={onCancel} disabled={gathering} testId="boundary-cancel" icon={<X size={18} aria-hidden="true" />} label={words.cancel} />
                    <SecondButton onClick={onFinish} disabled={gathering || !canFinish} testId="boundary-finish" icon={<Check size={18} aria-hidden="true" />} label={words.done} strong />
                </div>
            )}
        </div>
    );
};

const Figure: React.FC<{ label: string; value: string; testId: string; big?: boolean }> = ({ label, value, testId, big }) => (
    <div className="flex flex-wrap items-baseline justify-between gap-x-3" data-testid={testId}>
        <span className="text-[13.5px] font-bold text-stone-600">{label}</span>
        <span className={`font-extrabold ${big ? 'text-[20px] text-emerald-800' : 'text-[15px] text-stone-900'}`}>{value}</span>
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
    onBack: () => void;
}> = ({ lang, areaAcres, corners, recordedAreaAcres, offerUseAsPlotArea, useAsPlotArea, saving, message, onToggle, onSave, onBack }) => {
    const words = boundaryWords(lang);
    const range = accuracyRangeOf(corners);
    return (
        <div className="space-y-2.5" data-testid="boundary-review">
            <div className="space-y-1.5 rounded-2xl bg-stone-50 p-3 ring-1 ring-stone-200">
                <Figure label={words.measured} value={words.acreGuntha(areaAcres)} testId="boundary-measured" big />
                {offerUseAsPlotArea && (
                    <Figure label={words.recorded} value={recordedAreaAcres ? words.acreGuntha(recordedAreaAcres) : words.notRecorded} testId="boundary-recorded" />
                )}
                <Figure label={words.accuracy} value={range ? words.accuracyRange(range.bestMeters, range.worstMeters) : words.drawnOnMap} testId="boundary-accuracy" />
            </div>
            {range && <p className="m-0 text-[12.5px] font-bold leading-snug text-stone-600">{words.notSurvey}</p>}
            {offerUseAsPlotArea && (
                <Tap onClick={onToggle} role="checkbox" aria-checked={useAsPlotArea} data-testid="boundary-use-area"
                    className={`flex min-h-[60px] w-full items-center gap-3 rounded-2xl bg-white px-3 text-left ${useAsPlotArea ? 'ring-2 ring-emerald-600' : 'ring-1 ring-stone-300'}`}>
                    {useAsPlotArea
                        ? <SquareCheckBig size={28} className="shrink-0 text-emerald-700" aria-hidden="true" />
                        : <Square size={28} className="shrink-0 text-stone-500" aria-hidden="true" />}
                    <span className="min-w-0 flex-1 text-[15px] font-extrabold leading-snug text-stone-800">{words.useAsArea}</span>
                </Tap>
            )}
            <MessageLine message={message} />
            <BigButton onClick={onSave} disabled={saving} testId="boundary-save"><Check size={22} aria-hidden="true" />{saving ? words.saving : words.save}</BigButton>
            <Tap onClick={onBack} disabled={saving} data-testid="boundary-back"
                className="flex min-h-[48px] w-full items-center justify-center gap-1.5 rounded-2xl text-[15px] font-extrabold text-stone-700 disabled:opacity-40">
                <ArrowLeft size={18} aria-hidden="true" />{words.back}
            </Tap>
        </div>
    );
};
