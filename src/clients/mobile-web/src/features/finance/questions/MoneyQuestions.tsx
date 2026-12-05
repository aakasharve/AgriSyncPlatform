/**
 * spec: plr-d10 lane G-MONEY (founder D-39, D-18, D-19, D-22) - the one holder of the money questions for a screen: the
 * phone's tables read live, the questions found in them, and the one sheet open. A seat that may not see the open
 * farm's money gets nothing at all: no reading, no mark, no button, no question.
 */
import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { liveQuery } from 'dexie';
import { useOptionalLanguage } from '../../../i18n/LanguageContext';
import { toPaise } from '../confirmedSplits';
import { BillSheet } from './BillSheet';
import { readMoneySnapshot, type MoneySnapshot } from './moneySnapshot';
import { pairOf, possibleRepeatsOf, type RepeatPair } from './possibleRepeat';
import { markAsked } from './questionMarks';
import { questionLang, type QLang } from './questionWords';
import { RepeatSheet } from './RepeatSheet';
import { SameAsSheet } from './SameAsSheet';
import { plotsOfRecord, sharedExpensesOf, splitsToShow, type SharedExpense, type SharedPlot } from './sharedExpense';
import { SplitSheet } from './SplitSheet';
import { useMoneySeat, type MoneySeat } from './useMoneySeat';

export type MoneySheet =
    | { kind: 'split'; costEntryId: string }
    /** `ids`: the two sides he named himself, for a pair this phone's own reading does not find. */
    | { kind: 'repeat'; pairKey: string; ids?: [string[], string[]]; choosing?: boolean }
    | { kind: 'same'; entryId: string }
    | { kind: 'bill'; entryId: string };

export interface MoneyQuestions {
    seat: MoneySeat;
    language: QLang;
    snapshot: MoneySnapshot;
    /** The open farm's expenses spoken for several plots. */
    shared: SharedExpense[];
    /** The open farm's pairs that may be one purchase. */
    repeats: RepeatPair[];
    sheetOpen: boolean;
    open: (sheet: MoneySheet) => void;
    plot: (plotId: string) => SharedPlot | undefined;
    /** A person's name as the farm holds it, or undefined (never a made-up one). */
    nameOf: (userId: string | undefined) => string | undefined;
}

const Context = createContext<MoneyQuestions | null>(null);
export const useMoneyQuestions = (): MoneyQuestions | null => useContext(Context);

/** The money tables, read again whenever they change. `null` until read, and when they cannot be read. */
function useMoneySnapshot(farmId: string | null): MoneySnapshot | null {
    const [read, setRead] = useState<{ farmId: string; snapshot: MoneySnapshot } | null>(null);
    useEffect(() => {
        if (!farmId) return undefined;
        let alive = true;
        const subscription = liveQuery(() => readMoneySnapshot()).subscribe({
            next: snapshot => { if (alive) setRead({ farmId, snapshot }); },
            error: error => {
                console.warn('The money questions could not read this phone', error);
                if (alive) setRead(null);
            },
        });
        return () => { alive = false; subscription.unsubscribe(); };
    }, [farmId]);
    return read && read.farmId === farmId ? read.snapshot : null;
}

const askedKey = (sheet: MoneySheet): string | null =>
    sheet.kind === 'split' ? `split:${sheet.costEntryId}` : sheet.kind === 'repeat' ? `repeat:${sheet.pairKey}` : null;

export const MoneyQuestionsProvider: React.FC<{
    children?: React.ReactNode;
    nameOf?: (userId: string) => string | undefined;
    /** An open sheet is set aside (not closed) while this is true: he is recording, or the app is working. */
    hidden?: boolean;
}> = ({ children, nameOf, hidden = false }) => {
    const seat = useMoneySeat();
    const language = questionLang(useOptionalLanguage()?.language);
    const snapshot = useMoneySnapshot(seat.maySee ? seat.farmId : null);
    const [sheets, setSheets] = useState<MoneySheet[]>([]);

    const open = (sheet: MoneySheet) => {
        setSheets(current => [...current, sheet]);
        const key = askedKey(sheet);
        if (key) void markAsked(key).catch(error => console.warn('Could not remember that this was asked', error));
    };

    // Worked out once per reading of the phone, not once per redraw of the page around it.
    const farmId = seat.maySee ? seat.farmId : null;
    const found = useMemo(() => (farmId && snapshot ? {
        snapshot,
        shared: splitsToShow(sharedExpensesOf(snapshot)).filter(x => x.farmId === farmId),
        repeats: possibleRepeatsOf(snapshot).filter(p => p.farmId === farmId),
        plots: new Map(snapshot.logs.flatMap(plotsOfRecord).map(p => [p.plotId, p])),
    } : null), [farmId, snapshot]);

    let value: MoneyQuestions | null = null;
    if (found) {
        value = {
            seat, language,
            snapshot: found.snapshot,
            shared: found.shared,
            repeats: found.repeats,
            sheetOpen: sheets.length > 0,
            open,
            plot: plotId => found.plots.get(plotId),
            nameOf: userId => (!userId ? undefined : userId === seat.userId ? seat.ownName ?? undefined : nameOf?.(userId)),
        };
    }

    // The top sheet is shown; a bill opened from a question closes back onto it.
    const top = sheets[sheets.length - 1];
    const close = () => setSheets(current => current.slice(0, -1));
    const expense = top?.kind === 'split' ? value?.shared.find(x => x.costEntryId === top.costEntryId) : undefined;
    let pair: RepeatPair | undefined;
    if (value && top?.kind === 'repeat') {
        const named = top.ids ? pairOf(value.snapshot, top.ids[0], top.ids[1]) : null;
        pair = value.repeats.find(p => p.key === top.pairKey) ?? (named && named.farmId === farmId ? named : undefined);
    }
    const sameAs = top?.kind === 'same' && toPaise(value?.snapshot.byId.get(top.entryId)?.effectiveAmount ?? 0) > 0 ? top.entryId : undefined;
    // A question whose subject is gone (answered on another screen, or done by the server) leaves.
    const gone = !!value && !!top
        && ((top.kind === 'split' && !expense) || (top.kind === 'repeat' && !pair) || (top.kind === 'same' && !sameAs));
    useEffect(() => { if (gone) setSheets(current => current.slice(0, -1)); }, [gone]);

    return (
        <Context.Provider value={value}>
            {children}
            {!hidden && value && expense && <SplitSheet key={expense.costEntryId} expense={expense} q={value} onClose={close} />}
            {!hidden && value && pair && (
                <RepeatSheet key={pair.key} pair={pair} q={value} choosing={top?.kind === 'repeat' && top.choosing} onClose={close} />
            )}
            {!hidden && value && sameAs && <SameAsSheet key={sameAs} entryId={sameAs} q={value} onClose={close} />}
            {!hidden && value && top?.kind === 'bill' && <BillSheet key={top.entryId} entryId={top.entryId} q={value} onClose={close} />}
        </Context.Provider>
    );
};
