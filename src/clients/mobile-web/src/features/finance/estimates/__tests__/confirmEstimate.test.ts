/**
 * S5 stage 1 (D-206) - the one-tap confirm builds exactly ONE new expense line carrying the mark, through ONE `updateLog`; a changed amount
 * keeps both the estimate and what he confirmed; the reason is optional; a rate that changed between the show and the tap saves nothing.
 */
import { describe, expect, it, vi } from 'vitest';
import type { DailyLog, FarmerProfile } from '../../../../types';
import type { FarmRateRow } from '../../farmRates/farmRateSchema';
import { confirmEstimate, confirmableAmount, lineReasonWithin, markIsBuildable, RATE_CONFIRM_REASON, type ShownEstimate } from '../confirmEstimate';
import type { RecordEstimate } from '../recordEstimate';

const rate = (over: Partial<FarmRateRow> = {}): FarmRateRow => ({
    id: 'v1', rateLineId: '0f5e7000-0000-4000-8000-0000000000a1', farmId: 'farm', version: 1, kind: 'Work', itemName: 'जॉन डियर', unit: null, basis: 'PerHour', workerCategory: null,
    amount: 900, currencyCode: 'INR', effectiveFrom: '2026-11-01', season: null, endsOn: null, retired: false, suggestionId: null,
    createdByUserId: 'owner', createdAtUtc: '2026-11-01T05:00:00.000Z', ...over,
});

const shown: ShownEstimate = {
    kind: 'estimate', key: 'log-1:m1', logId: 'log-1', dateKey: '2026-11-25', forBucket: 'machinery', forLineId: 'm1',
    machine: { id: '0f5e7000-0000-4000-8000-0000000000a1', name: 'जॉन डियर', machineType: 'tractor', ownership: 'owned' },
    rate: rate(), amount: 1800, basis: 'PerHour', quantity: 2, quantityFrom: 'saidHours',
};

const log = {
    id: 'log-1', date: '2026-11-25', machinery: [{ id: 'm1', type: 'tractor', ownership: 'owned', hoursUsed: 2 }],
    activityExpenses: [{ id: 'e0', reason: 'मजुरी', category: 'Labour', items: [], totalAmount: 500 }],
} as unknown as DailyLog;

const deps = () => {
    const updateLog = vi.fn(async (_id: string, updates: Partial<DailyLog>) => ({ success: true, log: { ...log, ...updates } as DailyLog }));
    const setHistory = vi.fn();
    return { updateLog, setHistory, profile: {} as FarmerProfile, language: 'mr' as const, toast: vi.fn() };
};

describe('the confirm', () => {
    it('"हा खर्च बरोबर": ONE new expense line with the mark, his rows untouched, ONE updateLog with the confirm reason, no toast', async () => {
        const d = deps();
        const outcome = await confirmEstimate(d, { log, shown, amount: 1800, recompute: () => shown, newId: () => 'new-line' });
        expect(outcome).toEqual({ kind: 'saved' });
        expect(d.updateLog).toHaveBeenCalledTimes(1);
        const [id, updates, , reason] = d.updateLog.mock.calls[0] as unknown as [string, Partial<DailyLog>, unknown, string];
        expect(id).toBe('log-1');
        expect(reason).toBe(RATE_CONFIRM_REASON);
        expect(Object.keys(updates)).toEqual(['activityExpenses']);
        expect(updates.activityExpenses).toHaveLength(2);
        expect(updates.activityExpenses?.[0]).toBe(log.activityExpenses?.[0]);
        expect(updates.activityExpenses?.[1]).toEqual({
            id: 'new-line', category: 'Machinery', reason: 'जॉन डियर — दरपत्रकातून', totalAmount: 1800, provenance: 'confirmed',
            rateConfirmed: {
                forBucket: 'machinery', forLineId: 'm1', rateLineId: '0f5e7000-0000-4000-8000-0000000000a1', rateVersion: 1, basis: 'PerHour', quantity: 2,
                quantityFrom: 'saidHours', rateAmount: 900, estimate: 1800,
            },
        });
        expect(d.toast).not.toHaveBeenCalled();
        expect(d.setHistory).toHaveBeenCalledTimes(1);
    });

    it('"बदला" with another amount and a reason: the mark keeps the estimate, the line holds what he confirmed', async () => {
        const d = deps();
        await confirmEstimate(d, { log, shown, amount: 1650.456, reason: '  अर्धा तास कमी  ', recompute: () => shown, newId: () => 'new-line' });
        const line = (d.updateLog.mock.calls[0] as unknown as [string, Partial<DailyLog>])[1].activityExpenses?.[1];
        expect(line?.totalAmount).toBe(1650.46);
        expect(line?.rateConfirmed?.estimate).toBe(1800);
        expect(line?.rateConfirmed?.reason).toBe('अर्धा तास कमी');
    });

    it('the reason is never required: a blank one is left out', async () => {
        const d = deps();
        await confirmEstimate(d, { log, shown, amount: 1800, reason: '   ', recompute: () => shown });
        const line = (d.updateLog.mock.calls[0] as unknown as [string, Partial<DailyLog>])[1].activityExpenses?.[1];
        expect(line?.rateConfirmed).not.toHaveProperty('reason');
    });

    it('the rate changed between the show and the tap: nothing is saved, the new estimate comes back to be asked again', async () => {
        const d = deps();
        const fresh: RecordEstimate = { ...shown, rate: rate({ id: 'v2', version: 2, amount: 1000 }), amount: 2000 };
        expect(await confirmEstimate(d, { log, shown, amount: 1800, recompute: () => fresh })).toEqual({ kind: 'rateChanged', fresh });
        expect(await confirmEstimate(d, { log, shown, amount: 1800, recompute: async () => null })).toEqual({ kind: 'rateChanged', fresh: null });
        const sameAmountNewVersion: RecordEstimate = { ...shown, rate: rate({ id: 'v2', version: 2 }) };
        expect((await confirmEstimate(d, { log, shown, amount: 1800, recompute: () => sameAmountNewVersion })).kind).toBe('rateChanged');
        expect(d.updateLog).not.toHaveBeenCalled();
    });

    it('an amount that is not money, or an edit path that fails, saves nothing', async () => {
        const d = deps();
        for (const bad of [0, -5, Number.NaN]) {
            expect(await confirmEstimate(d, { log, shown, amount: bad, recompute: () => shown })).toEqual({ kind: 'failed' });
        }
        expect(d.updateLog).not.toHaveBeenCalled();
        d.updateLog.mockResolvedValueOnce({ success: false, log: undefined as unknown as DailyLog });
        expect(await confirmEstimate(d, { log, shown, amount: 1800, recompute: () => shown })).toEqual({ kind: 'failed' });
        expect(d.setHistory).not.toHaveBeenCalled();
        expect(confirmableAmount(12.345)).toBe(12.35);
    });

    it('the mark rules of the server: a mark with another basis or amount than the stored version, or for a line not in the record, is never built', async () => {
        expect(markIsBuildable(shown, log)).toBe(true);
        const bad: ShownEstimate[] = [
            { ...shown, basis: 'PerAcre' },
            { ...shown, rate: rate({ amount: 950 }) },
            { ...shown, amount: 1700 },
            { ...shown, rate: rate({ rateLineId: 'not-a-guid' }) },
            { ...shown, forLineId: 'm9' },
            { ...shown, forLineId: '0' },
            { ...shown, quantity: 100001, amount: 90000900 },
        ];
        const d = deps();
        for (const wrong of bad) {
            expect(markIsBuildable(wrong, log)).toBe(false);
            expect(await confirmEstimate(d, { log, shown: wrong, amount: 1800, recompute: () => wrong })).toEqual({ kind: 'failed' });
        }
        expect(d.updateLog).not.toHaveBeenCalled();
    });

    it('the reason is kept to the 200 characters the server takes', async () => {
        const d = deps();
        await confirmEstimate(d, { log, shown, amount: 1800, reason: 'क'.repeat(300), recompute: () => shown });
        const line = (d.updateLog.mock.calls[0] as unknown as [string, Partial<DailyLog>])[1].activityExpenses?.[1];
        expect(line?.rateConfirmed?.reason).toHaveLength(200);
    });

    it('the same work is confirmed once: a stale screen whose record already holds a mark for the line builds nothing', async () => {
        const d = deps();
        const marked = { ...log, activityExpenses: [...(log.activityExpenses ?? []), {
            id: 'c-old', reason: 'x', category: 'Machinery', totalAmount: 1800, provenance: 'confirmed',
            rateConfirmed: { forBucket: 'machinery', forLineId: 'm1', rateLineId: shown.rate.rateLineId, rateVersion: 1, basis: 'PerHour', quantity: 2, quantityFrom: 'saidHours', rateAmount: 900, estimate: 1800 },
        }] } as unknown as DailyLog;
        expect(markIsBuildable(shown, marked)).toBe(false);
        expect(await confirmEstimate(d, { log, shown, amount: 1800, recompute: () => shown, current: async () => marked })).toEqual({ kind: 'failed' });
        expect(d.updateLog).not.toHaveBeenCalled();
    });

    it('the record as held NOW is the one edited: a line added meanwhile is kept, never dropped', async () => {
        const d = deps();
        const now = { ...log, activityExpenses: [...(log.activityExpenses ?? []), { id: 'e-new', reason: 'खत', category: 'Input', items: [], totalAmount: 300 }] } as unknown as DailyLog;
        await confirmEstimate(d, { log, shown, amount: 1800, recompute: () => shown, current: async () => now, newId: () => 'n' });
        const updates = (d.updateLog.mock.calls[0] as unknown as [string, Partial<DailyLog>])[1];
        expect(updates.activityExpenses?.map(e => e.id)).toEqual(['e0', 'e-new', 'n']);
        expect(Object.keys(updates.activityExpenses![2]).sort()).toEqual(['category', 'id', 'provenance', 'rateConfirmed', 'reason', 'totalAmount']);
    });

    it('the re-check works from the record as STORED at the tap, not the copy on the screen (review minor 1: stale hours)', async () => {
        const d = deps();
        // The screen still shows 2 hours; the stored record says 3 hours now.
        const stored = { ...log, machinery: [{ id: 'm1', type: 'tractor', ownership: 'owned', hoursUsed: 3 }] } as unknown as DailyLog;
        const recompute = vi.fn((from: DailyLog) => (from.machinery?.[0]?.hoursUsed === 3 ? { ...shown, amount: 2700, quantity: 3 } : shown));
        const outcome = await confirmEstimate(d, { log, shown, amount: 1800, recompute, current: async () => stored });
        expect(recompute).toHaveBeenCalledWith(stored);
        expect(outcome).toEqual({ kind: 'rateChanged', fresh: { ...shown, amount: 2700, quantity: 3 } });
        expect(d.updateLog).not.toHaveBeenCalled();
    });

    it('the reason of the line stays within the 200 characters the server takes: a long machine name is cut, "— दरपत्रकातून" always stays (review minor 5)', async () => {
        const d = deps();
        const long = { ...shown, machine: { ...shown.machine, name: 'ट्रॅक्टर'.repeat(40) } };
        await confirmEstimate(d, { log, shown: long, amount: 1800, recompute: () => long, newId: () => 'n' });
        const line = (d.updateLog.mock.calls[0] as unknown as [string, Partial<DailyLog>])[1].activityExpenses?.[1];
        expect(line?.reason.length).toBeLessThanOrEqual(200);
        expect(line?.reason.endsWith(' — दरपत्रकातून')).toBe(true);
        expect(lineReasonWithin('जॉन डियर')).toBe('जॉन डियर — दरपत्रकातून');
    });
});
