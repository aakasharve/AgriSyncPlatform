/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: r18-build-plan-2026-12-31 (W6.3; the approved titles page, part C, "One note opened, new") - the top of ONE opened note, shorter:
 *   - who on one line; the plot and the day on the next;
 *   - the approved player: play / pause, "<played> / <length>" and the progress bar (only what the player itself reports; "—" while the
 *     length is not known);
 *   - only the parts the note carries, one line each (worker names under मजूर); the parts it does not carry are named together in ONE line,
 *     "सांगितलं नाही: …", never left blank and never a 0 (a stated ₹0 is still ₹0).
 * R18 W6.3b (the approved picture, group 5 "New, owner's view"), said truthfully:
 *   - his labour role beside his name, only when the server sends it (`whoRole`; an owner's note has none);
 *   - his own words under the player, only when the server sends them (`spokenText`: kept on the record and his to hear) - never rebuilt;
 *   - the money part says "सांगितलेला खर्च ₹X" in his digits: the amount is the cost he STATED, so the picture's "अंदाज" would be untrue.
 *     The picture's small line "मंजूर केल्यावरच हिशोबात धरला जाईल" is left out: a stated labour total becomes money when the note is
 *     saved (`LogCommandService` labour entries -> `labour_misc`), and the totals count it before any approval.
 * The decisions, notices, मंजूर करा / शंका and नावे जोडा stay with the sheet that owns them (`ReviewSheet`).
 * R18 (3-phone test T8 / N-J; founder 31 Dec: "money must not appear anywhere on a phone unless the owner allowed it"): a seat that may not see
 * money (`maySeeMoney`, the seat's see-money answer `mayShowFarmMoney`) gets no cost row and no ₹; the cost is then not named in
 * "सांगितलं नाही" either (that would be a claim about money he may not see).
 */
import React from 'react';
import { Pause, Play } from 'lucide-react';
import type { ReviewItem } from '../labourMock';
import { inr } from '../labour.types';
import type { Language } from '../../../i18n/language';
import { digitsFor } from '../../../shared/utils/marathiDigits';
import { numberIn, workDateIn, type ApprovalWords } from '../../approval/approvalWords';
import OriginalVoiceButton, { type CompactPlay } from '../../logs/components/originalVoice/OriginalVoiceButton';
import { Avatar } from './LabourUiKit';
import LabourDataPoints from './LabourDataPoints';
import { plotLabelOf, reviewPersonIn, reviewTaskIn } from './ReviewCardParts';

/** "००:१२" - whole seconds, in his digits. */
const clock = (seconds: number, language: Language): string => {
    const whole = Math.max(0, Math.floor(seconds));
    return digitsFor(`${String(Math.floor(whole / 60)).padStart(2, '0')}:${String(whole % 60).padStart(2, '0')}`, language);
};

const Player: React.FC<{ p: CompactPlay; language: Language; unknown: string }> = ({ p, language, unknown }) => {
    const known = p.duration !== null && p.duration > 0;
    return (
        <div data-testid="review-note-player" className="flex w-full items-center gap-3 rounded-2xl border border-emerald-200 bg-emerald-50 px-3 py-2.5">
            <button type="button" onClick={p.onTap} disabled={p.loading} aria-busy={p.loading} aria-label={p.label} data-testid={p.testId}
                className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-emerald-800 text-white active:scale-95 disabled:opacity-60">
                {p.playing ? <Pause size={22} fill="currentColor" aria-hidden="true" /> : <Play size={22} fill="currentColor" className="ml-0.5" aria-hidden="true" />}
            </button>
            <span className="min-w-0 flex-1">
                <span className="block text-[14.5px] font-extrabold text-emerald-900">{p.label}</span>
                <span className="mt-1.5 block h-1.5 w-full overflow-hidden rounded-full bg-emerald-100" aria-hidden="true">
                    <span data-testid="review-note-bar" className="block h-full rounded-full bg-emerald-600" style={{ width: `${Math.round((known ? p.progress : 0) * 100)}%` }} />
                </span>
                <span data-testid="review-note-time" className="mt-1 block text-[13px] font-bold text-emerald-900">
                    {known ? `${clock(p.progress * (p.duration as number), language)} / ${clock(p.duration as number, language)}` : unknown}
                </span>
            </span>
        </div>
    );
};

export const ReviewNote: React.FC<{
    item: ReviewItem;
    words: ApprovalWords;
    language: Language;
    farmId?: string | null;
    /** The voice is offered only to whoever may approve (today's rule) and only when a recording is linked. */
    mayPlay: boolean;
    /** R18 - may this seat see money (`mayShowFarmMoney`)? Only `true` draws the stated cost. */
    maySeeMoney: boolean;
    onHeard: (id: string) => void;
    /**
     * R18 F3 - "यातून काय समजलं" read from the record this phone holds (`ReviewUnderstood`): drawn under his words in place of the
     * short rows below. Absent (no record here yet): the short rows from the list stay.
     */
    understood?: React.ReactNode;
}> = ({ item, words, language, farmId, mayPlay, maySeeMoney, onHeard, understood }) => {
    const person = reviewPersonIn(item, words, language);
    const place = plotLabelOf(item, language);
    const task = reviewTaskIn(item.points.task, language);
    const { count, amount } = item.points;
    const notSaid = [
        count == null ? words.partPeople : null,
        !task ? words.partWork : null,
        place == null ? words.factPlot : null,
        maySeeMoney && amount == null ? words.factCost : null,
    ].filter((x): x is string => x !== null);
    const part = (testId: string, name: string, value: React.ReactNode) => (
        <div data-testid={testId} className="flex items-baseline gap-3 border-b border-stone-100 py-2 last:border-b-0">
            <b className="w-[84px] shrink-0 text-[15px] font-extrabold text-stone-600">{name}</b>
            <span className="min-w-0 flex-1 text-[16px] font-bold text-stone-800">{value}</span>
        </div>
    );
    return (
        <>
            <div className="flex items-center gap-3">
                <Avatar tone={item.tone} initial={person.initial} size="sm" />
                <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2 text-[20px] font-bold text-stone-800">
                        <span>{person.who}</span>
                        {item.whoRole && (
                            <span data-testid={`review-note-role-${item.id}`} className="rounded-lg border border-amber-200 bg-amber-50 px-2 py-0.5 text-[14px] font-extrabold text-amber-800">
                                {words.role[item.whoRole]}
                            </span>
                        )}
                    </div>
                    <div className="text-[15px] text-stone-500">
                        {place != null && <span data-testid={`review-fact-plot-${item.id}`}>{place}</span>}
                        {place != null && ' · '}
                        {workDateIn(item.detail, language)}
                    </div>
                </div>
            </div>
            {mayPlay && item.hasRecording && farmId && (
                <div className="mt-2.5 flex flex-wrap">
                    <OriginalVoiceButton dailyLogId={item.id} farmId={farmId} onHeard={onHeard} compact
                        renderCompact={p => <Player p={p} language={language} unknown={words.unknownMark} />} />
                </div>
            )}
            {item.spokenText && (
                <div data-testid={`review-note-said-${item.id}`} className="mt-2.5 rounded-xl border border-stone-200 bg-white px-3 py-2.5 text-[16px] font-bold leading-snug text-stone-800">
                    <b className="mb-1 block text-[14.5px] font-extrabold text-stone-600">{words.saidWhat(person.who)}</b>
                    {`“${item.spokenText}”`}
                </div>
            )}
            {understood ?? (<>
            <div className="mt-2 rounded-xl bg-stone-50 px-3">
                {count != null && part(`review-fact-count-${item.id}`, words.partPeople, (
                    <>
                        {`${numberIn(count, language)} ${words.peopleUnit}`}
                        <div className="mt-1"><LabourDataPoints entry={{ shift: item.points.shift, names: item.points.names }} /></div>
                    </>
                ))}
                {task && part(`review-fact-task-${item.id}`, words.partWork, task)}
                {maySeeMoney && amount != null && part(`review-fact-amount-${item.id}`, words.factCost, words.statedCost(digitsFor(inr(amount), language)))}
            </div>
            {notSaid.length > 0 && (
                <p data-testid={`review-not-said-${item.id}`} className="m-0 mt-2 text-[14.5px] font-bold text-stone-500">{words.notSaid(notSaid.join(', '))}</p>
            )}
            </>)}
        </>
    );
};

export default ReviewNote;
