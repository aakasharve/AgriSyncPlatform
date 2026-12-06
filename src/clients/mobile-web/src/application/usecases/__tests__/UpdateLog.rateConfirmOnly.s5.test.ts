/**
 * S5 stage 1 (lane E review B005, CTO ruling 6 Dec) - a confirm of a rate-list estimate is NOT a material change: it never undoes a
 * verification. A VERIFIED (or confirmed, or approved) record stays as it stood after a confirm-only edit; an ordinary expense edit of the
 * same record still resets it, and so does a "confirm" that carries anything else.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockEnqueue = vi.fn();
vi.mock('../../../infrastructure/sync/MutationQueue', () => ({
    mutationQueue: { enqueue: (...args: unknown[]) => mockEnqueue(...args) },
}));
vi.mock('../../../features/labour/data/labourCorrectionsClient', () => ({ postLabourCorrection: vi.fn() }));
vi.mock('../../../features/logs/components/correction/correctionCapabilities', () => ({ canQueueLabourCountOffline: () => false }));
vi.mock('../../../features/logs/services/logSyncMutationService', () => ({
    resolveLogFarmId: vi.fn(async () => 'farm-1'),
    wholeOrOmitted: (value: number | undefined) => (typeof value === 'number' && Number.isInteger(value) ? value : undefined),
    finiteOrOmitted: (value: number | undefined) => (typeof value === 'number' && Number.isFinite(value) ? value : undefined),
}));

import { updateLog } from '../UpdateLog';
import { LogVerificationStatus, type ActivityExpenseEvent, type DailyLog } from '../../../domain/types/log.types';
import type { FarmerProfile } from '../../../domain/types/farm.types';
import type { LogsRepository } from '../../ports';
import { isConfirmOnlyChange, RATE_CONFIRM_REASON } from '../../../domain/logs/rateConfirmOnly';

const mark = { forBucket: 'machinery', forLineId: 'm1', rateLineId: '0f5e7000-0000-4000-8000-0000000000a1', rateVersion: 1, basis: 'PerHour', quantity: 2, quantityFrom: 'saidHours', rateAmount: 900, estimate: 1800 };
const confirmLine = { id: 'conf-1', category: 'Machinery', reason: 'जॉन डियर — दरपत्रकातून', totalAmount: 1800, provenance: 'confirmed', rateConfirmed: mark } as unknown as ActivityExpenseEvent;
const labourCost = { id: 'e0', reason: 'मजुरी', category: 'Labour', items: [], totalAmount: 500 } as unknown as ActivityExpenseEvent;

const makeLog = (status: string): DailyLog => ({
    id: 'log-1', date: '2026-11-25', context: { selection: [] }, dayOutcome: 'WORK_RECORDED', cropActivities: [], irrigation: [], labour: [], inputs: [],
    machinery: [{ id: 'm1', type: 'tractor', ownership: 'owned', hoursUsed: 2 }], activityExpenses: [labourCost],
    verification: { status, required: true },
} as unknown as DailyLog);

const repoOf = (log: DailyLog): LogsRepository => ({ getById: vi.fn().mockResolvedValue(log), save: vi.fn().mockResolvedValue(undefined) }) as unknown as LogsRepository;
const actor = { id: 'owner' } as unknown as FarmerProfile;

const edit = (log: DailyLog, updatedData: Partial<DailyLog>, reason: string) => updateLog({ logId: log.id, updatedData, actorId: 'owner', reason }, repoOf(log), actor);

beforeEach(() => vi.clearAllMocks());

describe('a confirm-only edit never undoes a verification', () => {
    for (const status of [LogVerificationStatus.VERIFIED, LogVerificationStatus.CONFIRMED, LogVerificationStatus.APPROVED]) {
        it(`a ${status} record stays ${status} after a confirm, with no "reset" patch`, async () => {
            const log = makeLog(status);
            const result = await edit(log, { activityExpenses: [labourCost, confirmLine] }, RATE_CONFIRM_REASON);
            expect(result.success).toBe(true);
            expect(result.log?.verification?.status).toBe(status);
            expect(result.log?.patches ?? []).toHaveLength(0);
            expect(result.log?.activityExpenses?.map(e => e.id)).toEqual(['e0', 'conf-1']);
        });
    }

    it('an ordinary expense edit of the same VERIFIED record still resets it (to the server\'s "not yet confirmed")', async () => {
        const log = makeLog(LogVerificationStatus.VERIFIED);
        const result = await edit(log, { activityExpenses: [{ ...labourCost, totalAmount: 600 } as ActivityExpenseEvent] }, 'Spoken correction');
        expect(result.log?.verification?.status).toBe(LogVerificationStatus.DRAFT);
        expect(result.log?.patches).toHaveLength(1);
    });

    it('a "confirm" that changes anything else is an ordinary edit and resets', async () => {
        const log = makeLog(LogVerificationStatus.VERIFIED);
        const changedRow = await edit(log, { activityExpenses: [{ ...labourCost, totalAmount: 600 } as ActivityExpenseEvent, confirmLine] }, RATE_CONFIRM_REASON);
        expect(changedRow.log?.verification?.status).toBe(LogVerificationStatus.DRAFT);
        const ridingAlong = await edit(log, { activityExpenses: [labourCost, confirmLine], machinery: [] }, RATE_CONFIRM_REASON);
        expect(ridingAlong.log?.verification?.status).toBe(LogVerificationStatus.DRAFT);
    });
});

describe('isConfirmOnlyChange', () => {
    const log = makeLog(LogVerificationStatus.VERIFIED);
    it('only the confirm flag AND only added marked lines', () => {
        expect(isConfirmOnlyChange(log, { activityExpenses: [labourCost, confirmLine] }, RATE_CONFIRM_REASON)).toBe(true);
        expect(isConfirmOnlyChange(log, { activityExpenses: [labourCost, confirmLine] }, 'Spoken correction')).toBe(false);
        expect(isConfirmOnlyChange(log, { activityExpenses: [labourCost, { ...confirmLine, rateConfirmed: undefined }] }, RATE_CONFIRM_REASON)).toBe(false);
        expect(isConfirmOnlyChange(log, { activityExpenses: [confirmLine] }, RATE_CONFIRM_REASON)).toBe(false); // a row dropped
        expect(isConfirmOnlyChange(log, { activityExpenses: [labourCost] }, RATE_CONFIRM_REASON)).toBe(false); // nothing added
    });
});
