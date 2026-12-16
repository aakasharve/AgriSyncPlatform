/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (repair D-9, phone task P7; R2-A item 14; founder A9.2: a plot may have many sources and motors) -
 * "या प्लॉटला पाण्याची सोय कशी केली आहे?": a tick for each motor of each of the FARM's sources (one or more; a source with no motor, or a canal, can be
 * ticked without a motor - by gravity), then the method ठिबक / पाट पाणी / तुषार / पाण्याची सोय नाही. "पाण्याची सोय नाही" takes no link (the server
 * refuses `none` with links). The farm has no source yet: "आधी पाण्याचा स्रोत जोडा" with a door to पाणी आणि वीज - the method can still be said, and
 * the plot is still saved (बाकी). Used by add plot (step 3) and by the plot card. The page's font is inherited.
 */
import React, { useState } from 'react';
import { Check, Droplets } from 'lucide-react';
import { Tap } from '../../../shared/components/ui/placeUi';
import type { FarmSetupWaterSource, FarmWaterSourceType, PlotWaterLink, PlotWaterMethod } from '../../../domain/types/farmSetup.types';
import { FARM_WATER_SOURCE_TYPES, PLOT_WATER_METHODS } from '../../../domain/types/farmSetup.types';
import { idGenerator } from '../../../core/domain/services/IdGenerator';
import { digitsFor } from '../../../shared/utils/marathiDigits';
import { farmSetupWords } from './farmSetupWords';

/** A kind of source ticked on this form that the farm does not hold yet (its link, with no motor, is in `links`). */
export interface TickedNewSource {
    waterSourceId: string;
    name: string;
    sourceType: FarmWaterSourceType;
}

export interface PlotWaterAnswer {
    method: PlotWaterMethod | null;
    links: PlotWaterLink[];
    /** R16 P3: kinds ticked as new farm sources; saved with the plot's water (`setPlotWater`). Absent = none. */
    newSources?: TickedNewSource[];
}

interface Props {
    sources: readonly FarmSetupWaterSource[];
    value: PlotWaterAnswer;
    onChange: (next: PlotWaterAnswer) => void;
    language?: string | null;
    onOpenWaterPage?: () => void;
}

const sameLink = (a: PlotWaterLink, b: PlotWaterLink) => a.waterSourceId === b.waterSourceId && a.motorId === b.motorId;

/** The ticks a source offers: each motor; and "without a motor" for a source with none, or a canal (gravity). */
function ticksOf(source: FarmSetupWaterSource): PlotWaterLink[] {
    const motors = source.motors.map(m => ({ waterSourceId: source.id, motorId: m.id }));
    const gravity = source.motors.length === 0 || source.sourceType === 'canal' ? [{ waterSourceId: source.id, motorId: null }] : [];
    return [...motors, ...gravity];
}

/** The name a new source gets: the kind's own word; "विहीर २" when the farm (or this form) already holds that name. */
function nameForNew(kind: FarmWaterSourceType, taken: readonly string[], language: string | null | undefined, base: string): string {
    if (!taken.includes(base)) return base;
    for (let n = 2; ; n++) {
        const candidate = `${base} ${digitsFor(n, language)}`;
        if (!taken.includes(candidate)) return candidate;
    }
}

export const PlotWaterQuestion: React.FC<Props> = ({ sources, value, onChange, language, onOpenWaterPage }) => {
    const w = farmSetupWords(language).plotWater;
    const noWater = value.method === 'none';
    const ticked = value.newSources ?? [];
    const [addingNew, setAddingNew] = useState(false);
    const showKinds = sources.length === 0 || addingNew || ticked.length > 0;
    const tickKind = (kind: FarmWaterSourceType) => {
        const on = ticked.find(t => t.sourceType === kind);
        if (on) {
            onChange({ ...value, newSources: ticked.filter(t => t !== on), links: value.links.filter(l => l.waterSourceId !== on.waterSourceId) });
            return;
        }
        const taken = [...sources.map(s => s.name), ...ticked.map(t => t.name)];
        const added: TickedNewSource = { waterSourceId: idGenerator.generate(), sourceType: kind, name: nameForNew(kind, taken, language, w.sourceKinds[kind]) };
        onChange({ ...value, newSources: [...ticked, added], links: [...value.links, { waterSourceId: added.waterSourceId, motorId: null }] });
    };
    const toggle = (link: PlotWaterLink) => {
        const has = value.links.some(l => sameLink(l, link));
        onChange({ ...value, links: has ? value.links.filter(l => !sameLink(l, link)) : [...value.links, link] });
    };
    const pickMethod = (method: PlotWaterMethod) => onChange(method === 'none' ? { method, links: [] } : { ...value, method });

    return (
        <div className="space-y-2.5" data-testid="plot-water-question">
            <p className="m-0 text-[16px] font-extrabold text-stone-800">{sources.length === 0 ? w.sourceQuestion : w.question}</p>
            {sources.length > 0 && (
                <>
                    <p className="m-0 text-[13.5px] font-semibold text-stone-600">{w.sourcesHint}</p>
                    {sources.map(source => (
                        <div key={source.id} className="space-y-1.5 rounded-2xl bg-white p-2.5 ring-1 ring-stone-200">
                            <p className="m-0 flex items-center gap-1.5 text-[14.5px] font-extrabold text-stone-900 [overflow-wrap:anywhere]">
                                <Droplets size={16} className="shrink-0 text-blue-700" aria-hidden="true" />{source.name}
                            </p>
                            <div className="flex flex-wrap gap-1.5">
                                {ticksOf(source).map(link => {
                                    const on = value.links.some(l => sameLink(l, link));
                                    const label = link.motorId ? (source.motors.find(m => m.id === link.motorId)?.name ?? '') : w.noMotor;
                                    return (
                                        <Tap key={`${link.waterSourceId}-${link.motorId ?? 'none'}`} onClick={() => toggle(link)} disabled={noWater} aria-pressed={on}
                                            data-testid={`plot-water-link-${link.waterSourceId}-${link.motorId ?? 'none'}`}
                                            className={`flex min-h-[44px] items-center gap-1.5 rounded-full px-3.5 text-[14px] font-extrabold disabled:opacity-40 ${on ? 'bg-blue-700 text-white' : 'bg-white text-stone-700 ring-1 ring-stone-300'}`}>
                                            {on && <Check size={15} aria-hidden="true" />}{label}
                                        </Tap>
                                    );
                                })}
                            </div>
                        </div>
                    ))}
                    {!showKinds && (
                        <Tap onClick={() => setAddingNew(true)} disabled={noWater} data-testid="plot-water-new-source"
                            className="min-h-[44px] self-start rounded-full bg-white px-4 text-[14px] font-extrabold text-blue-800 ring-1 ring-blue-200 disabled:opacity-40">{w.newSource}</Tap>
                    )}
                </>
            )}
            {showKinds && (
                <div className="space-y-1.5" data-testid="plot-water-kinds">
                    {sources.length === 0 && <p className="m-0 text-[13.5px] font-semibold text-stone-600">{w.sourceHint}</p>}
                    {sources.length > 0 && <p className="m-0 text-[13.5px] font-extrabold text-stone-700" data-testid="plot-water-new-source">{w.newSource}</p>}
                    <div className="grid grid-cols-2 gap-1.5">
                        {FARM_WATER_SOURCE_TYPES.map(kind => {
                            const on = ticked.some(t => t.sourceType === kind);
                            return (
                                <Tap key={kind} onClick={() => tickKind(kind)} disabled={noWater} aria-pressed={on} data-testid={`plot-water-kind-${kind}`}
                                    className={`flex min-h-[48px] items-center gap-2 rounded-xl px-2.5 text-left text-[15px] font-extrabold disabled:opacity-40 ${on ? 'bg-blue-50 text-blue-900 ring-2 ring-blue-700' : 'bg-white text-stone-800 ring-2 ring-stone-300'}`}>
                                    <span aria-hidden="true" className={`flex h-[20px] w-[20px] shrink-0 items-center justify-center rounded-md border-2 ${on ? 'border-blue-700 bg-blue-700 text-white' : 'border-stone-400'}`}>
                                        {on && <Check size={14} />}
                                    </span>
                                    {w.sourceKinds[kind]}
                                </Tap>
                            );
                        })}
                    </div>
                    <p className="m-0 text-[13.5px] font-semibold text-stone-600">{w.sourceNote}</p>
                    {sources.length === 0 && onOpenWaterPage && (
                        <Tap onClick={onOpenWaterPage} data-testid="plot-water-open-water-page"
                            className="min-h-[44px] rounded-full bg-white px-4 text-[14px] font-extrabold text-orange-800 ring-1 ring-orange-300">{w.openWaterPage}</Tap>
                    )}
                </div>
            )}
            <p className="m-0 text-[13.5px] font-extrabold text-stone-700">{w.method}</p>
            <div className="flex flex-wrap gap-1.5">
                {PLOT_WATER_METHODS.map(method => (
                    <Tap key={method} onClick={() => pickMethod(method)} aria-pressed={value.method === method} data-testid={`plot-water-method-${method}`}
                        className={`min-h-[44px] rounded-full px-3.5 text-[14.5px] font-extrabold ${value.method === method ? 'bg-emerald-700 text-white' : 'bg-white text-stone-700 ring-1 ring-stone-300'}`}>
                        {w.methods[method]}
                    </Tap>
                ))}
            </div>
        </div>
    );
};
