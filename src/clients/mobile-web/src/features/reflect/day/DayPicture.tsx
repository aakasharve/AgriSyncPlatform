/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: r14-test-build-review-repair-plan-2026-12-14 (R16 lane L1, picture r16-review, founder 16 Dec 2026) - the ONE picture at the top of
 * "आजचा आढावा": one row per crop that has plots, with that crop's photo (the same one शेताची स्थिती uses) and its name ONCE, then a chip per
 * plot showing the plot's own name only. A plot a note of the day is about is flagged (filled in the crop's colour); the others stay plain. One
 * more tile, "संपूर्ण शेत", is flagged when whole-farm work was told. A tap on a flagged chip (or the flagged tile) scrolls to that place's notes.
 * One look answers: on which plots was work recorded that day, and was the whole farm told about. Every Marathi string is PROPOSED.
 */
import React from 'react';
import { Warehouse } from 'lucide-react';
import { useOptionalLanguage } from '../../../i18n/LanguageContext';
import { cropNameIn } from '../../logs/components/voiceResult/partNames';
import { PickerCropPhoto, cropColorOf } from '../../context/components/CropPlotPicker';
import { pictureRowsOf, type DayGroups } from './dayGroupModel';
import type { CropProfile } from '../../../types';
import { useReflectCopy } from './RecordingParts';

const SANS = "'Noto Sans Devanagari', sans-serif";

export const DayPicture: React.FC<{
    crops: readonly CropProfile[];
    groups: DayGroups;
    onJump: (groupKey: string) => void;
}> = ({ crops, groups, onJump }) => {
    const language = useOptionalLanguage()?.language;
    const copy = useReflectCopy();
    const rows = pictureRowsOf(crops, groups.groupOfPlot);
    const farmFlag = groups.farmGroup !== null;
    if (rows.length === 0 && !farmFlag) return null;
    return (
        <div className="space-y-2 rounded-2xl bg-white p-2.5 ring-1 ring-stone-200" data-testid="rf-picture" style={{ fontFamily: SANS }}>
            {rows.map(({ cropId, crop, plots }) => {
                const color = cropColorOf(crop.color);
                return (
                    <div key={cropId} className="flex items-start gap-2.5" data-testid={`rf-picture-crop-${cropId}`}>
                        <span className="flex w-[64px] shrink-0 flex-col items-center gap-1">
                            <PickerCropPhoto crop={crop} px={56} />
                            <span className="block w-full break-words text-center text-[12.5px] font-extrabold leading-tight text-stone-900">{cropNameIn(crop.name, language)}</span>
                        </span>
                        <span className="flex min-w-0 flex-1 flex-wrap gap-1.5 pt-0.5">
                            {plots.map(p => {
                                const key = groups.groupOfPlot.get(p.id);
                                return p.flagged && key ? (
                                    <button key={p.id} type="button" onClick={() => onJump(key)} data-testid={`rf-picture-plot-${p.id}`} data-flagged="yes"
                                        className={`inline-flex min-h-[40px] min-w-[44px] items-center justify-center rounded-xl px-2.5 text-[14px] font-extrabold text-white shadow-sm active:scale-95 ${color}`}>{p.short}</button>
                                ) : (
                                    <span key={p.id} data-testid={`rf-picture-plot-${p.id}`} data-flagged="no"
                                        className="inline-flex min-h-[40px] min-w-[44px] items-center justify-center rounded-xl border border-stone-300 bg-white px-2.5 text-[14px] font-bold text-stone-500">{p.short}</span>
                                );
                            })}
                        </span>
                    </div>
                );
            })}
            <div className="flex items-center gap-2.5" data-testid="rf-picture-farm">
                <span className="flex w-[64px] shrink-0 flex-col items-center gap-1">
                    <span className="grid h-14 w-14 place-items-center rounded-xl bg-stone-100 text-stone-600" aria-hidden="true"><Warehouse size={28} /></span>
                </span>
                {farmFlag && groups.farmGroup ? (
                    <button type="button" onClick={() => onJump(groups.farmGroup as string)} data-testid="rf-picture-farm-tile" data-flagged="yes"
                        className="inline-flex min-h-[40px] items-center rounded-xl bg-stone-700 px-3 text-[14px] font-extrabold text-white shadow-sm active:scale-95">{copy.wholeFarm}</button>
                ) : (
                    <span data-testid="rf-picture-farm-tile" data-flagged="no" className="inline-flex min-h-[40px] items-center rounded-xl border border-stone-300 bg-white px-3 text-[14px] font-bold text-stone-500">{copy.wholeFarm}</span>
                )}
            </div>
        </div>
    );
};
