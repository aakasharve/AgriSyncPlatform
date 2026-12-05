/**
 * Finance Selectors — Computed Views from Cached Data
 *
 * All aggregation, enrichment, and filtering of finance data.
 * Reads raw data from financeService (Dexie cache), computes derived values.
 */

import {
    EffectiveMoneyEvent,
    FinanceFilters,
    FinancePipelineBucket,
    MoneyAdjustment,
    MoneyEvent,
} from './finance.types';
import { financeService } from './financeService';
import { moneyDayKey } from './moneyDay';
import { countedShares } from './confirmedSplits';

// ── Enrichment & Filtering ─────────────────────────────────────────────

/** lane OF-M (F88) — an entry's day, and the filter's days, are the farm's days (India time): `moneyDayKey`. */
function inDateRange(value: string, fromDate?: string, toDate?: string): boolean {
    const dateKey = moneyDayKey(value);
    if (fromDate && dateKey < moneyDayKey(fromDate)) return false;
    if (toDate && dateKey > moneyDayKey(toDate)) return false;
    return true;
}

function enrichWithCorrections(events: MoneyEvent[], corrections: MoneyAdjustment[]): EffectiveMoneyEvent[] {
    return events.map(event => {
        const eventCorrections = corrections
            .filter(correction => correction.adjustsMoneyEventId === event.id)
            .sort((left, right) => new Date(left.correctedAt).getTime() - new Date(right.correctedAt).getTime());

        const latestAmount = [...eventCorrections]
            .reverse()
            .find(correction => correction.correctedFields?.amount !== undefined)
            ?.correctedFields?.amount;

        return {
            ...event,
            effectiveAmount: latestAmount ?? event.amount,
            adjustments: eventCorrections,
        };
    });
}

/**
 * spec: plr-d10 lane G-MONEY (founder D-39) - a PLOT's money includes its part of an expense split over several plots,
 * once the server holds that split (`confirmedSplits.countedShares`). The expense itself names no plot, so it fails the
 * plot filter and only this part passes: never counted twice. Reads with no plot filter are unchanged. A part keeps the
 * entry's own crop: the filter's crop is never stamped on it (second review, finding 5).
 */
function withPlotParts(events: EffectiveMoneyEvent[], filters: FinanceFilters): EffectiveMoneyEvent[] {
    const plotId = filters.plotId;
    if (!plotId) return events;
    const splits = financeService.peekSplits?.() ?? [];
    if (splits.length === 0) return events;
    const parts = events.flatMap(event => {
        const part = countedShares(event, splits)?.find(s => s.plotId === plotId);
        return part
            ? [{ ...event, plotId, amount: part.amount, effectiveAmount: part.amount, sharedPart: { wholeAmount: event.effectiveAmount } }]
            : [];
    });
    return [...events, ...parts];
}

function applyFilters(events: EffectiveMoneyEvent[], filters?: FinanceFilters): EffectiveMoneyEvent[] {
    if (!filters) return events;
    return withPlotParts(events, filters).filter(event => {
        if (!inDateRange(event.dateTime, filters.fromDate, filters.toDate)) return false;
        if (filters.plotId && event.plotId !== filters.plotId) return false;
        // A plot names its own crop, and an entry from the server carries the crop CYCLE's id, never the filter's: with a
        // plot asked for, the plot decides - otherwise the plot's total would leave its direct money out (finding 5).
        if (filters.cropId && !filters.plotId && event.cropId !== filters.cropId) return false;
        if (filters.sourceType && event.sourceType !== filters.sourceType) return false;
        if (filters.sourceId && event.sourceId !== filters.sourceId) return false;
        if (filters.reviewStatus && event.reviewStatus !== filters.reviewStatus) return false;
        if (filters.trustStatus && event.trustStatus !== filters.trustStatus) return false;
        if (filters.type && event.type !== filters.type) return false;
        return true;
    });
}

// ── Public Selectors ───────────────────────────────────────────────────

export const financeSelectors = {
    /**
     * Get effective money events: raw events enriched with correction amounts and filtered.
     * This is the primary data source for all finance UI.
     */
    getEffectiveMoneyEvents(filters?: FinanceFilters): EffectiveMoneyEvent[] {
        const events = financeService.getMoneyEvents();
        const adjustments = financeService.getAdjustments();
        const enriched = enrichWithCorrections(events, adjustments);
        return applyFilters(enriched, filters);
    },

    /**
     * spec: plr-d10 lane RF (review B003) — the same effective events (corrections applied by the same rule), read
     * from the cache as it stands WITHOUT starting a refresh, for a screen that re-reads whenever the cache
     * announces new data (`financeService.peekMoneyEvents`).
     */
    peekEffectiveMoneyEvents(filters?: FinanceFilters): EffectiveMoneyEvent[] {
        const enriched = enrichWithCorrections(financeService.peekMoneyEvents(), financeService.peekAdjustments());
        return applyFilters(enriched, filters);
    },

    getTotalCost(filters?: FinanceFilters): number {
        return this.getEffectiveMoneyEvents({ ...filters, type: 'Expense' })
            .reduce((sum, item) => sum + item.effectiveAmount, 0);
    },

    getTotalIncome(filters?: FinanceFilters): number {
        return this.getEffectiveMoneyEvents({ ...filters, type: 'Income' })
            .reduce((sum, item) => sum + item.effectiveAmount, 0);
    },

    /**
     * The money drawer's lines and totals, from the cache as it stands. spec: plr-d10 lane G-MONEY - it is worked out
     * while the drawer draws, so it must never start a refresh (the drawer sits on screens that redraw on the cache's
     * announcement: that read again, and again, for ever). The drawer asks for its one read itself (`useMoneyCache`).
     */
    peekBreakdown(filters?: FinanceFilters) {
        const lines = this.peekEffectiveMoneyEvents(filters)
            .sort((a, b) => new Date(b.dateTime).getTime() - new Date(a.dateTime).getTime());

        const totals = {
            totalExpense: lines
                .filter(line => line.type === 'Expense')
                .reduce((sum, line) => sum + line.effectiveAmount, 0),
            totalIncome: lines
                .filter(line => line.type === 'Income')
                .reduce((sum, line) => sum + line.effectiveAmount, 0),
            unverifiedTotal: lines
                .filter(line => line.trustStatus === 'Unverified')
                .reduce((sum, line) => sum + line.effectiveAmount, 0)
        };

        return { lines, totals };
    },

    getReviewInbox(filters?: Omit<FinanceFilters, 'reviewStatus'>) {
        return this.getEffectiveMoneyEvents({ ...filters, reviewStatus: 'NeedsReview' });
    },

    getTrustedTotals(filters?: FinanceFilters): number {
        return this.getEffectiveMoneyEvents(filters)
            .filter(item => item.trustStatus === 'Verified' || item.trustStatus === 'Adjusted')
            .reduce((sum, item) => sum + item.effectiveAmount, 0);
    },

    getPipelineBuckets(filters?: Omit<FinanceFilters, 'reviewStatus' | 'trustStatus'>): FinancePipelineBucket[] {
        const entries = this.getEffectiveMoneyEvents(filters);

        const captured = entries;
        const needsReview = entries.filter(item => item.reviewStatus === 'NeedsReview');
        const approved = entries.filter(item => item.trustStatus === 'Verified');
        const adjusted = entries.filter(item => item.trustStatus === 'Adjusted');

        const toBucket = (
            key: FinancePipelineBucket['key'],
            bucketEntries: EffectiveMoneyEvent[]
        ): FinancePipelineBucket => ({
            key,
            count: bucketEntries.length,
            total: bucketEntries.reduce((sum, item) => sum + item.effectiveAmount, 0),
            topIssue: bucketEntries.flatMap(item => item.reviewReasons || [])[0] || 'None',
        });

        return [
            toBucket('Captured', captured),
            toBucket('NeedsReview', needsReview),
            toBucket('Approved', approved),
            toBucket('Adjusted', adjusted),
        ];
    },
};
