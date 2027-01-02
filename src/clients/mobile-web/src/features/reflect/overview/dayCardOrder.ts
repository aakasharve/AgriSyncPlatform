/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: r18-build-plan-2026-12-31 (Task W7.1; the approved titles page, part B, 31 Dec 2026) - आढावा, प्लॉटनिहाय काम:
 * the plot with the newest work of the day comes FIRST. Pure; a card's time is its newest record of that day
 * (`PlotDayCard.lastAtIso`, the record's own stamp, never a guess).
 *
 * A unit is what the section draws as one piece: a crop's group of small cards, or one full card.
 *   - Units with work that day come first, the newest on top; a group's time is its newest plot's. A plot told with no
 *     time on record still counts as told, after the timed ones (no time is made up for it).
 *   - Then the units with nothing told, in the order given (the farm's calm order: crop, then plot number), as before.
 *   - Inside a group: its plots with work, newest first, then the rest in the order given.
 *   - With more than 15 plots on the page (`folding`, founder D-173): अडचण units first and never hidden, then the newest
 *     work, then nothing told; inside a group the same (अडचण plots, newest work, nothing told).
 *     `NEWEST_WORK_FIRST_ON_BIG_FARMS = false` gives big farms back their old order.
 * The संपूर्ण शेत card is not a unit here: `PlotDayCards` always draws it last.
 * Only the order changes; no card's content, count or quantity does (P7).
 */
import type { PlotDayCard } from './plotDayModel';

/**
 * The founder's D-173 switch for farms with more than 15 plots on the page. `true` (approved 31 Dec): अडचण first, then
 * the newest work, then nothing told. `false`: those farms keep the old order (अडचण, बाकी, सांगितले, each in number order).
 */
export const NEWEST_WORK_FIRST_ON_BIG_FARMS = true;

const timeOf = (card: PlotDayCard): number => {
    const ms = Date.parse(card.lastAtIso ?? '');
    return Number.isFinite(ms) ? ms : Number.NaN;
};
const hasWork = (card: PlotDayCard): boolean => card.recordings > 0;
const isProblem = (card: PlotDayCard): boolean => card.status === 'blocked';

/** Newest first; a told card with no time after the timed ones; ties keep the order given. */
const byNewest = (a: { time: number; at: number }, b: { time: number; at: number }): number => {
    const aTimed = !Number.isNaN(a.time);
    const bTimed = !Number.isNaN(b.time);
    if (aTimed && bTimed && a.time !== b.time) return b.time - a.time;
    if (aTimed !== bTimed) return aTimed ? -1 : 1;
    return a.at - b.at;
};

/**
 * A group's plots: with work, newest first; then the rest in the order given. With `folding`, its अडचण plots come first
 * (newest first), then the other plots with work, then nothing told.
 */
export function orderInsideUnit(cards: readonly PlotDayCard[], opts: { folding: boolean }): PlotDayCard[] {
    if (opts.folding && !NEWEST_WORK_FIRST_ON_BIG_FARMS) return [...cards];
    const indexed = cards.map((card, at) => ({ card, at, time: timeOf(card) }));
    const problems = opts.folding ? indexed.filter(x => isProblem(x.card)).sort(byNewest) : [];
    const worked = indexed.filter(x => hasWork(x.card) && !(opts.folding && isProblem(x.card))).sort(byNewest);
    const rest = indexed.filter(x => !hasWork(x.card) && !(opts.folding && isProblem(x.card)));
    return [...problems, ...worked, ...rest].map(x => x.card);
}

export function orderDayUnits(units: readonly PlotDayCard[][], opts: { folding: boolean }): PlotDayCard[][] {
    if (opts.folding && !NEWEST_WORK_FIRST_ON_BIG_FARMS) return units.map(unit => [...unit]);
    const indexed = units.map((unit, at) => {
        const cards = orderInsideUnit(unit, opts);
        const times = cards.map(timeOf).filter(t => !Number.isNaN(t));
        return {
            cards,
            at,
            time: times.length > 0 ? Math.max(...times) : Number.NaN,
            worked: cards.some(hasWork),
            problem: cards.some(isProblem),
        };
    });
    const tier = (x: (typeof indexed)[number]): number => (opts.folding
        ? (x.problem ? 0 : x.worked ? 1 : 2)
        : (x.worked ? 0 : 1));
    const nothingTold = opts.folding ? 2 : 1;
    return [...indexed]
        .sort((a, b) => {
            const ta = tier(a);
            const tb = tier(b);
            if (ta !== tb) return ta - tb;
            return ta === nothingTold ? a.at - b.at : byNewest(a, b);
        })
        .map(x => x.cards);
}
