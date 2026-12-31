/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: r18-build-plan-2026-12-31 (W6.2; the approved titles page, part C "तपासणी: clear, and much shorter") - the तपासणी list: one short row
 * per waiting note instead of a full card each, so every note fits at once. A row is ONE button that opens the note: "who · plot", the work in
 * a few words, ONE status word and when. The line about मंजुरी is said once, above the rows; "तपासणी म्हणजे काय?" (today's help, same words)
 * and "अनेक एकदम मंजूर करा" (today's ticking of several notes) are two small buttons. Nothing is decided here: a row only opens its note.
 */
import React, { useState } from 'react';
import { ChevronRight, CircleHelp, ListChecks, Square, CheckSquare } from 'lucide-react';
import type { ReviewItem } from '../labourMock';
import type { Language } from '../../../i18n/language';
import { numberIn, workDateIn, type ApprovalWords } from '../../approval/approvalWords';
import { Avatar } from './LabourUiKit';
import { plotLabelOf, reviewPersonIn, reviewTaskIn } from './ReviewCardParts';

export type ReviewRowStatus = 'toApprove' | 'changed' | 'incomplete' | 'notSent';

const STATUS_TONE: Readonly<Record<ReviewRowStatus, string>> = {
    toApprove: 'bg-amber-100 text-amber-900',
    changed: 'bg-sky-100 text-sky-900',
    incomplete: 'bg-stone-200 text-stone-700',
    notSent: 'bg-orange-100 text-orange-900',
};

/** "छाटणी, ५ जण": what the row says of the work; the em-dash when the note names neither. */
export function rowSummary(item: ReviewItem, words: ApprovalWords, language: Language): string {
    const task = reviewTaskIn(item.points.task, language);
    const people = item.points.count != null ? `${numberIn(item.points.count, language)} ${words.peopleUnit}` : '';
    return [task, people].filter(Boolean).join(', ') || words.unknownMark;
}

export interface ReviewListBulk {
    /** Ticking is on (after "अनेक एकदम मंजूर करा"). */
    on: boolean;
    onToggle: () => void;
    canSelect: (item: ReviewItem) => boolean;
    isSelected: (id: string) => boolean;
    onSelect: (id: string) => void;
}

export const ReviewList: React.FC<{
    items: ReviewItem[];
    statusOf: (item: ReviewItem) => ReviewRowStatus;
    onOpen: (id: string) => void;
    language: Language;
    words: ApprovalWords;
    /** Offered only when several notes may be approved together (today's rule). */
    bulk: ReviewListBulk | null;
    /** The ticked notes' approve button and its question, drawn above the rows (today's parts). */
    bulkActions?: React.ReactNode;
}> = ({ items, statusOf, onOpen, language, words, bulk, bulkActions }) => {
    const [help, setHelp] = useState(false);
    const smallButton = 'inline-flex min-h-[44px] items-center gap-1.5 rounded-full border border-stone-300 bg-white px-3 text-[14.5px] font-bold text-stone-700 active:scale-[0.98]';
    return (
        <>
            {/* D-40 §5 — said once, here; never repeated on a note. */}
            <p data-testid="review-sheet-explanation" className="rounded-xl bg-stone-50 px-3 py-2 text-[15px] font-semibold leading-snug text-stone-700">{words.explanation}</p>
            <div className="flex flex-wrap gap-2">
                <button type="button" data-testid="review-help-open" aria-expanded={help} onClick={() => setHelp(o => !o)} className={smallButton}>
                    <CircleHelp size={17} aria-hidden="true" />{words.helpLabel}
                </button>
                {bulk && (
                    <button type="button" data-testid="review-bulk-open" aria-pressed={bulk.on} onClick={bulk.onToggle}
                        className={`${smallButton} ${bulk.on ? 'border-emerald-600 bg-emerald-50 text-emerald-800' : ''}`}>
                        <ListChecks size={17} aria-hidden="true" />{words.bulkOpen}
                    </button>
                )}
            </div>
            {help && (
                <div data-testid="review-help-body" className="rounded-[13px] border border-emerald-100 bg-emerald-50 p-3.5">
                    {[words.helpWhat, words.helpAct, words.helpWhy].map(line => (
                        <p key={line} className="m-0 mt-1 text-[16px] font-semibold leading-snug text-stone-700 first:mt-0">{line}</p>
                    ))}
                </div>
            )}
            {bulkActions}
            {items.map(it => {
                const person = reviewPersonIn(it, words, language);
                const place = plotLabelOf(it, language);
                const status = statusOf(it);
                const selectable = !!bulk?.on && bulk.canSelect(it);
                const ticked = selectable && bulk.isSelected(it.id);
                return (
                    <div key={it.id} className={`flex shrink-0 items-stretch gap-2 rounded-2xl border bg-white ${ticked ? 'border-emerald-500 ring-2 ring-emerald-200' : 'border-stone-200'}`}>
                        <button type="button" data-testid={`review-row-${it.id}`} data-status={status} onClick={() => onOpen(it.id)}
                            className="flex min-h-[72px] min-w-0 flex-1 items-center gap-3 rounded-2xl px-3 py-2.5 text-left active:bg-stone-50">
                            <Avatar tone={it.tone} initial={person.initial} size="sm" />
                            <span className="min-w-0 flex-1">
                                <span className="block truncate text-[17px] font-bold text-stone-800">{[person.who, place].filter(Boolean).join(' · ')}</span>
                                <span className="block truncate text-[14.5px] text-stone-600">{rowSummary(it, words, language)}</span>
                                <span className="mt-1 flex flex-wrap items-center gap-2">
                                    <span data-testid={`review-row-status-${it.id}`} className={`rounded-full px-2.5 py-0.5 text-[13px] font-extrabold ${STATUS_TONE[status]}`}>{words.rowStatus[status]}</span>
                                    <span className="text-[13px] font-semibold text-stone-500">{workDateIn(it.detail, language)}</span>
                                </span>
                            </span>
                            <ChevronRight size={22} className="shrink-0 text-stone-400" aria-hidden="true" />
                        </button>
                        {selectable && (
                            <button type="button" data-testid={`review-select-${it.id}`} aria-pressed={ticked} onClick={() => bulk.onSelect(it.id)}
                                className={`my-2 mr-2 flex min-h-[48px] shrink-0 items-center gap-1.5 rounded-xl border-2 px-2.5 text-[15px] font-bold ${ticked ? 'border-emerald-600 bg-emerald-50 text-emerald-800' : 'border-stone-200 bg-white text-stone-600'}`}>
                                {ticked ? <CheckSquare size={20} /> : <Square size={20} />} {ticked ? words.selected : words.select}
                            </button>
                        )}
                    </div>
                );
            })}
        </>
    );
};

export default ReviewList;
