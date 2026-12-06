/**
 * spec: S5 lane R (D-206; plan S5 section 5 "Later owner edit", slice 6) — under one money entry in the money drawer: its
 * changes, oldest first ("या खर्चातले बदल"):
 *   - "पक्का केला ₹‹x› · ‹नाव› · ‹दिवस› · दर आवृत्ती ‹v› · अंदाज होता ₹‹e›" when the money came from a confirmed rate-list estimate;
 *     the name and day only when the mark itself says who confirmed and when (fix round 1, B004); on a WAGE line a seat that
 *     does not see wages gets no rate version and no estimate (B003);
 *   - each later correction "₹‹a› → ₹‹b› · ‹नाव› · ‹दिवस› · ‹why›": "कारण: ‹what he wrote›", "कारण लिहिलेलं नाही", or the
 *     screen's own words for a reason the system stored ("नोंद बदलल्यावर", "हाच खर्च दुसऱ्या नोंदीत धरला"; B001).
 * A part the phone does not hold (a name it does not know, a time, a was-amount) is left out, never guessed (P4). An entry
 * with nothing to list draws nothing. Shown only where the drawer already shows that money; a seat that does not see money
 * gets nothing (`maySeeMoney`), so no new viewer.
 */
import React, { useEffect, useMemo, useState } from 'react';
import { liveQuery } from 'dexie';
import { getDatabase } from '../../../infrastructure/storage/DexieDatabase';
import { amountIn, dayIn, fontFor, type QLang } from '../questions/questionWords';
import { moneyDayKey } from '../moneyDay';
import { digitsFor } from '../../../shared/utils/marathiDigits';
import {
    hasHistory, historiesOf, readEntryFacts, readRateMarks,
    type CorrectionWhy, type EntryFacts, type MoneyHistory, type RateConfirmedMark,
} from '../moneyHistory';
import { MONEY_HISTORY_WORDS, type MoneyHistoryWords } from './moneyHistoryWords';

const NO_FACTS: EntryFacts = { entries: new Map(), corrections: new Map() };

/**
 * The histories of the entries shown. The entries and corrections are read by their keys, again when the money on this phone
 * changes; the records' marks once per opening and again only when the records change. A closed drawer reads nothing.
 * Nothing is listed until BOTH reads have landed for this opening (fix round 2, m2: no half line, no "पक्का केला" pushed in
 * late), and closing forgets both, so a reopening never shows a confirm line of a record removed meanwhile.
 */
export function useMoneyHistories(entryIds: readonly string[], open: boolean): Map<string, MoneyHistory> {
    // The facts are kept with the entries they were read for: nothing is listed for a set of entries not read yet (no half line).
    const [facts, setFacts] = useState<{ key: string; facts: EntryFacts }>({ key: '', facts: NO_FACTS });
    const [marks, setMarks] = useState<ReadonlyMap<string, RateConfirmedMark> | null>(null);
    const key = [...entryIds].sort().join('|');

    useEffect(() => {
        if (!open) return undefined;
        let alive = true;
        let subscription: { unsubscribe: () => void } | undefined;
        try {
            const db = getDatabase();
            subscription = liveQuery(() => readRateMarks(db)).subscribe({
                next: next => { if (alive) setMarks(next); },
                error: () => { if (alive) setMarks(new Map()); },
            });
        } catch {
            setMarks(new Map());
        }
        return () => {
            alive = false;
            subscription?.unsubscribe();
            setMarks(null);
            setFacts({ key: '', facts: NO_FACTS });
        };
    }, [open]);

    useEffect(() => {
        if (!open || !key) return undefined;
        let cancelled = false;
        const read = () => {
            readEntryFacts(key.split('|')).then(
                next => { if (!cancelled) setFacts({ key, facts: next }); },
                // The phone's tables could not be read: nothing is listed (the drawer's own lines still show).
                () => { if (!cancelled) setFacts({ key: '', facts: NO_FACTS }); },
            );
        };
        read();
        window.addEventListener('agrisync:finance-cache-updated', read);
        window.addEventListener('agrisync:sync-reconciled', read);
        return () => {
            cancelled = true;
            window.removeEventListener('agrisync:finance-cache-updated', read);
            window.removeEventListener('agrisync:sync-reconciled', read);
        };
    }, [key, open]);

    return useMemo(
        () => (open && key && marks && facts.key === key ? historiesOf(key.split('|'), facts.facts, marks) : new Map<string, MoneyHistory>()),
        [open, key, facts, marks],
    );
}

interface MoneyHistoryLinesProps {
    history: MoneyHistory | undefined;
    language: QLang;
    /** A known name for a person, or nothing (never an id, never a made-up name). */
    nameOf: (userId: string) => string | undefined;
    maySeeMoney: boolean;
    /** `false` = this seat does not read pay rates: a confirmed line that may be pay shows no rate version and no estimate. */
    seesWages: boolean;
    testId: string;
}

const day = (atUtc: string | undefined, lang: QLang): string | undefined => (atUtc ? dayIn(moneyDayKey(atUtc), lang) || undefined : undefined);

function whyText(why: CorrectionWhy, w: MoneyHistoryWords): string {
    switch (why.kind) {
        case 'typed': return w.reason(why.text);
        case 'withRecord': return w.withRecord;
        case 'countedElsewhere': return w.countedElsewhere;
        default: return w.noReason;
    }
}

export const MoneyHistoryLines: React.FC<MoneyHistoryLinesProps> = ({ history, language, nameOf, maySeeMoney, seesWages, testId }) => {
    if (!maySeeMoney || !hasHistory(history)) return null;
    const w = MONEY_HISTORY_WORDS[language];
    const who = (id: string | undefined) => (id ? nameOf(id) : undefined);
    const join = (parts: (string | undefined)[]) => parts.filter((p): p is string => !!p).join(' · ');
    const confirm = history.confirm;
    const showRate = !!confirm && (seesWages || !confirm.mayBePay);
    return (
        <div className="mt-2 rounded-lg bg-slate-50 p-2" data-testid={testId} lang={language} style={{ fontFamily: fontFor(language) }}>
            <p className="m-0 text-xs font-bold text-slate-700">{w.title}</p>
            <ol className="m-0 mt-1 list-none space-y-1 p-0">
                {confirm && (
                    <li className="text-xs text-slate-600" data-testid={`${testId}-confirm`}>
                        {join([
                            confirm.amount !== undefined ? w.confirmed(amountIn(confirm.amount, language)) : undefined,
                            who(confirm.byUserId),
                            day(confirm.atUtc, language),
                            showRate && confirm.rateVersion !== undefined ? w.rateVersion(digitsFor(confirm.rateVersion, language)) : undefined,
                            showRate && confirm.estimate !== undefined ? w.estimateWas(amountIn(confirm.estimate, language)) : undefined,
                        ])}
                    </li>
                )}
                {history.corrections.map(c => (
                    <li key={c.id} className="text-xs text-slate-600" data-testid={`${testId}-correction-${c.id}`}>
                        {join([
                            c.is === undefined
                                ? undefined
                                : c.was !== undefined
                                    ? `${amountIn(c.was, language)} → ${amountIn(c.is, language)}`
                                    : amountIn(c.is, language),
                            who(c.byUserId),
                            day(c.atUtc, language),
                            whyText(c.why, w),
                        ])}
                    </li>
                ))}
            </ol>
        </div>
    );
};
