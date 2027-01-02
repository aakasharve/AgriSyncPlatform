/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (test app register S3; founder decision D-204; doctrine P1, P4, P9) -
 * "which crop was this?", for a saved record whose place is not decided (`domain/logs/openPlace.ts`). It shows his own
 * quoted words and what was understood from them, and opens the ONE crop → plot selector (CTX-1) on his farm's real
 * plots. Sathi's reading is only MARKED there, never chosen for him. Answering is optional and nothing waits on it: his
 * record is already saved. Without a way to answer (no handler) it states that the plot is not decided and asks nothing.
 * Built in the app's amber note style, as an addition above the result screens; it changes none of them.
 */
import React, { useMemo, useState } from 'react';
import { MapPin } from 'lucide-react';
import type { CropProfile, DailyLog, LogScope } from '../../../../types';
import { openPlaceQuestionOf } from '../../../../domain/logs/openPlace';
import { PlacePickerSheet } from '../../../context/components/PlacePickerSheet';
import { checkSaveWords } from '../checkSave/checkSaveWords';
import { entryText, partNameIn, withoutQuotes } from '../voiceResult/partNames';
import { partEntriesOf } from '../voiceResult/resultModel';
import { useConfirmedLineStates } from '../../../finance/estimates/confirmState';
import { openPlaceWords } from './openPlaceWords';

const SANS_MR = "'Noto Sans Devanagari', sans-serif";
const SERIF_MR = "'Noto Serif Devanagari', serif";
const SANS_EN = "'DM Sans', sans-serif";

export interface OpenPlaceCardProps {
    log: DailyLog;
    crops: readonly CropProfile[];
    language: string | null | undefined;
    /** Put the record on the place he picked. Absent = he cannot answer here: no question and no picker is drawn. */
    onAnswer?: (log: DailyLog, scope: LogScope) => Promise<unknown>;
    /** R18 (founder 31 Dec) - this seat may not see money: every amount is left out of the card's lines, his own record too. */
    hideMoney?: boolean;
}

const same = (s: string): string => s.trim().toLowerCase();

export const OpenPlaceCard: React.FC<OpenPlaceCardProps> = ({ log, crops, language, onAnswer, hideMoney = false }) => {
    const [picking, setPicking] = useState(false);
    const [saving, setSaving] = useState(false);
    const [failed, setFailed] = useState(false);
    const en = language === 'en';
    const W = openPlaceWords(language);
    const sans = en ? SANS_EN : SANS_MR;
    const question = openPlaceQuestionOf(log);
    // S5 review B001: a confirmed rate-list line reads "पक्का" only once the server holds it.
    const oneLog = useMemo(() => [log], [log]);
    const confirms = useConfirmedLineStates(oneLog);
    const lines = withoutQuotes(partEntriesOf(log, language, true, confirms, hideMoney))
        .map(e => ({ id: e.id, part: partNameIn(e.part, language), text: entryText(e, language, true) }));
    const suggestedIds = question.suggestedPlotName
        ? crops.flatMap(c => c.plots).filter(p => same(p.name) === same(question.suggestedPlotName as string)).map(p => p.id)
        : [];
    const title = !onAnswer ? W.undecided : question.allWord ? W.titleAll : W.title;
    const answer = (scope: LogScope) => {
        setPicking(false);
        if (!onAnswer || saving) return;
        setSaving(true);
        setFailed(false);
        void onAnswer(log, scope)
            .catch((error: unknown) => {
                // Never silent: what failed is kept in the log, he is told, and he can press again.
                console.error('OpenPlaceCard: the place could not be saved', error);
                setFailed(true);
            })
            .finally(() => setSaving(false));
    };
    return (
        <section className="rounded-2xl border-2 border-amber-300 bg-amber-50 p-3.5 text-amber-950" style={{ fontFamily: sans }}
            data-testid={`open-place-${log.id}`} data-open-place="true">
            <h3 className="m-0 flex items-start gap-2 text-[18px] font-extrabold leading-snug" style={{ fontFamily: en ? SANS_EN : SERIF_MR }}>
                <MapPin size={20} aria-hidden="true" className="mt-0.5 flex-none" /><span data-testid="open-place-title">{title}</span>
            </h3>
            {onAnswer && <p className="m-0 mt-1 text-[13px] font-extrabold text-amber-800" data-testid="open-place-undecided">{W.undecided}</p>}
            {question.quotes.length > 0 && (
                <div className="mt-2 rounded-xl border border-amber-200 bg-white px-3 py-2">
                    <span className="block text-[12px] font-extrabold text-stone-500">{W.youSaid}</span>
                    {/* His words stay as he said them, in either language mode. */}
                    {question.quotes.map(q => (
                        <p key={q} className="m-0 text-[16px] font-bold leading-snug text-stone-900" style={{ fontFamily: SANS_MR }} data-testid="open-place-quote">“{q}”</p>
                    ))}
                </div>
            )}
            {lines.length > 0 && (
                <ul className="m-0 mt-2 list-none p-0">
                    {lines.map(l => (
                        <li key={l.id} className="text-[14px] font-bold leading-snug text-stone-800" data-testid="open-place-line">
                            {l.part}{l.text ? ` · ${l.text}` : ''}
                        </li>
                    ))}
                </ul>
            )}
            {onAnswer && (
                <>
                    <button type="button" onClick={() => setPicking(true)} disabled={saving} data-testid="open-place-choose"
                        className="mt-3 flex min-h-[52px] w-full items-center justify-center gap-2 rounded-2xl bg-emerald-700 text-[17px] font-extrabold text-white disabled:bg-stone-300">
                        {W.choose}
                    </button>
                    <p className="m-0 mt-1.5 text-[13px] font-bold leading-snug text-amber-800">{W.kept}</p>
                </>
            )}
            {failed && <p className="m-0 mt-1.5 text-[14px] font-extrabold text-red-700" role="alert" data-testid="open-place-failed">{W.failed}</p>}
            {picking && (
                <PlacePickerSheet crops={[...crops]}
                    marked={suggestedIds.length > 0 ? { plotIds: suggestedIds, label: checkSaveWords(language).guessTag } : undefined}
                    onPick={answer} onClose={() => setPicking(false)} />
            )}
        </section>
    );
};

export default OpenPlaceCard;
