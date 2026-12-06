/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * register G27 / G65 (B3; founder D-149 part 5) - who decided on a record, on its तपासणी card. Only what the server states
 * (`ReviewItem.decisions`), oldest first; nothing at all when it states nothing.
 *  - The recorder's own act (`byRecorder`) is said as his own, never as an approval by someone.
 *  - Every card on this list is waiting for a decision: an act that no longer stands is greyed and says so, so an earlier
 *    मंजूर never reads as today's.
 */
import React from 'react';
import { MessageSquare, ShieldCheck, User } from 'lucide-react';
import type { ReviewDecision, ReviewItem } from '../labour.types';
import type { Language } from '../../../i18n/language';
import { workDateIn, type ApprovalWords } from '../../approval/approvalWords';
import { getDateKey } from '../../../core/domain/services/DateKeyService';

/** Only the latest act can still stand: of the record's present status, and not of an older version of it. */
const stillStands = (d: ReviewDecision, isLatest: boolean, item: ReviewItem): boolean =>
    isLatest && d.status === item.status && !(d.logVersion !== undefined && item.version !== undefined && d.logVersion < item.version);

function lineOf(d: ReviewDecision, words: ApprovalWords, language: Language): string {
    if (d.byRecorder) return d.status === 'Disputed' ? words.ownDoubt : words.ownConfirm;
    const name = (language === 'en' ? d.byName : d.byNameMr ?? d.byName) ?? words.anotherPerson;
    if (d.status === 'Confirmed') return words.trailConfirmedBy(name);
    return d.status === 'Verified' ? words.trailApprovedBy(name) : words.trailDoubtBy(name);
}

/** The colour and mark of an act: another person's standing मंजूर / पक्कं is green, his शंका amber; all else is plain. */
function lookOf(d: ReviewDecision, stands: boolean): { tone: string; Icon: typeof User } {
    if (d.status === 'Disputed') return { tone: stands && !d.byRecorder ? 'bg-amber-50 text-amber-900' : 'bg-stone-50 text-stone-600', Icon: MessageSquare };
    if (d.byRecorder) return { tone: 'bg-stone-50 text-stone-600', Icon: User };
    return { tone: stands ? 'bg-emerald-50 text-emerald-900' : 'bg-stone-50 text-stone-600', Icon: ShieldCheck };
}

export const ReviewDecisions: React.FC<{ item: ReviewItem; words: ApprovalWords; language: Language }> = ({ item, words, language }) => {
    const decisions = item.decisions ?? [];
    if (decisions.length === 0) return null;
    return (
        <ul data-testid={`review-decisions-${item.id}`} className="mt-1.5 flex flex-col gap-1">
            {decisions.map((d, i) => {
                const stands = stillStands(d, i === decisions.length - 1, item);
                const { tone, Icon } = lookOf(d, stands);
                return (
                    <li key={`${d.atUtc}-${d.byUserId}-${d.status}`} data-testid={`review-decision-${item.id}-${i}`} data-stands={stands ? 'true' : 'false'}
                        className={`flex items-start gap-2 rounded-xl px-2.5 py-1.5 text-[15px] font-bold leading-snug [overflow-wrap:anywhere] ${tone}`}>
                        <Icon size={16} aria-hidden="true" className="mt-0.5 shrink-0" />
                        <span className="min-w-0">
                            {lineOf(d, words, language)} · {workDateIn(getDateKey(d.atUtc), language)}
                            {!stands && <span className="block text-[13px] font-semibold text-stone-500">{words.decisionSetAside}</span>}
                        </span>
                    </li>
                );
            })}
        </ul>
    );
};

export default ReviewDecisions;
