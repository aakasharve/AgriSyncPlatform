/**
 * S5 stage 1 (lane E review minor 2; lane S re-review item 1) - a spoken correction never deletes or orphans a confirm, for ANY seat:
 *   - "वाहतूक खर्च ३००" replaces the expenses, and the confirmed (rateConfirmed) line stays exactly as saved, beside the new cost;
 *   - a correction that restates the machines keeps the machine row the confirm points at, with the SAME id; the same machine said again is not
 *     added a second time (it would be estimated again beside the confirmed cost), and the screen is told (`confirmKept`);
 *   - a record with no confirm merges exactly as before (no `confirmKept`).
 */
import { describe, expect, it } from 'vitest';
import type { AgriLogResponse, CropProfile, DailyLog, FarmerProfile } from '../../../../../types';
import { mergeCorrection, spokenAsLog, type MachineOwnershipOf } from '../correctionModel';
import { estimateWords } from '../../../../finance/estimates/estimateWords';
import { estimateMachinesOf, machineOwnershipLookup } from '../../../../finance/machineRates/machineEstimate';

let n = 0;
const idGen = { generate: () => `id-${++n}` };
const clock = { nowISO: () => '2026-11-25T10:00:00.000Z', now: () => new Date('2026-11-25T10:00:00.000Z') } as never;
const CROPS = [{ id: 'grape', name: 'Grapes', iconName: 'Grapes', color: 'bg-purple-500', supportedTasks: [], workflow: [], plots: [{ id: 'g1', name: 'सोनाका', baseline: {}, schedule: {} }] }] as unknown as CropProfile[];
const PROFILE = { activeOperatorId: 'me', operators: [{ id: 'me', name: 'मी', role: 'PRIMARY_OWNER' }], trust: {} } as unknown as FarmerProfile;

const mark = { forBucket: 'machinery', forLineId: 'm1', rateLineId: '0f5e7000-0000-4000-8000-0000000000a1', rateVersion: 1, basis: 'PerHour', quantity: 2, quantityFrom: 'saidHours', rateAmount: 900, estimate: 1800 };
const confirmLine = { id: 'conf-1', category: 'Machinery', reason: 'जॉन डियर — दरपत्रकातून', totalAmount: 1800, provenance: 'confirmed', rateConfirmed: mark };

const entry = (over: Partial<DailyLog> = {}): DailyLog => ({
    id: 'log-1', date: '2026-11-25',
    context: { selection: [{ cropId: 'grape', cropName: 'Grapes', selectedPlotIds: ['g1'], selectedPlotNames: ['सोनाका'] }] },
    dayOutcome: 'WORK_RECORDED', fullTranscript: 'ट्रॅक्टर दोन तास फिरवला',
    cropActivities: [], irrigation: [], labour: [], inputs: [],
    machinery: [{ id: 'm1', type: 'tractor', ownership: 'owned', hoursUsed: 2 }],
    activityExpenses: [confirmLine],
    meta: { createdAtISO: '2026-11-25T08:00:00.000Z', createdByOperatorId: 'me' },
    ...over,
} as unknown as DailyLog);

const draft = (over: Partial<AgriLogResponse>): AgriLogResponse => ({
    summary: '', dayOutcome: 'WORK_RECORDED', cropActivities: [], irrigation: [], labour: [], inputs: [], machinery: [], activityExpenses: [], missingSegments: [],
    ...over,
});

const merge = (log: DailyLog, d: AgriLogResponse, machineOwnershipOf?: MachineOwnershipOf) =>
    mergeCorrection(log, d, spokenAsLog(d, log, { crops: CROPS, profile: PROFILE, clock, idGen })!, idGen, {}, machineOwnershipOf);

describe('a spoken correction keeps the confirm', () => {
    it('"वाहतूक खर्च ३००": the new cost is added and the confirmed line stays exactly as saved', () => {
        const m = merge(entry(), draft({ fullTranscript: 'वाहतूक खर्च ३००', activityExpenses: [{ reason: 'वाहतूक', category: 'Transport', totalAmount: 300, items: [] }] as never }));
        const expenses = m.after.activityExpenses ?? [];
        expect(expenses.find(e => e.id === 'conf-1')).toEqual(confirmLine);
        expect(expenses.some(e => e.totalAmount === 300 && !e.rateConfirmed)).toBe(true);
        expect(m.after.machinery?.map(r => r.id)).toEqual(['m1']); // its machine row is untouched
        expect(m.confirmKept).toBe(true);
    });

    it('restating the machines keeps the machine row the confirm points at (same id); the same machine is not added twice', () => {
        const m = merge(entry(), draft({ fullTranscript: 'ट्रॅक्टर तीन तास, आणि ड्रोन', machinery: [
            { type: 'tractor', ownership: 'owned', hoursUsed: 3 }, { type: 'drone', ownership: 'rented' },
        ] as never }));
        const rows = m.after.machinery ?? [];
        expect(rows.find(r => r.id === 'm1')).toEqual({ id: 'm1', type: 'tractor', ownership: 'owned', hoursUsed: 2 });
        expect(rows.filter(r => r.type === 'tractor')).toHaveLength(1);
        expect(rows.some(r => r.type === 'drone')).toBe(true);
        expect(m.after.activityExpenses?.find(e => e.id === 'conf-1')).toEqual(confirmLine);
        expect(m.confirmKept).toBe(true);
    });

    // Lane E fix round 2 (CTO ruling): at most one new row per confirmed row of that kind is a restatement; every other row he said is kept.
    const machines = (rows: unknown[], words = 'ट्रॅक्टर') => draft({ fullTranscript: words, machinery: rows as never });
    const tractorRows = (m: ReturnType<typeof merge>) => (m.after.machinery ?? []).filter(r => r.type === 'tractor');

    it('(a) "own tractor 2 hours and hired tractor 3 hours, rent 1500": the hired tractor is KEPT; only the 2-hour restatement is dropped', () => {
        const m = merge(entry(), machines([
            { type: 'tractor', ownership: 'owned', hoursUsed: 2 },
            { type: 'tractor', ownership: 'rented', hoursUsed: 3, rentalCost: 1500 },
        ], 'आपला ट्रॅक्टर दोन तास आणि भाड्याचा ट्रॅक्टर तीन तास, भाडं 1500'));
        const rows = tractorRows(m);
        expect(rows).toHaveLength(2); // the confirmed row + the hired one (one of the two said rows was dropped)
        expect(rows.find(r => r.id === 'm1')).toEqual({ id: 'm1', type: 'tractor', ownership: 'owned', hoursUsed: 2 });
        const hired = rows.find(r => r.id !== 'm1');
        expect(hired).toMatchObject({ hoursUsed: 3, rentalCost: 1500 });
        expect(hired?.id).toBeTruthy();
        expect(m.after.activityExpenses?.find(e => e.id === 'conf-1')).toEqual(confirmLine);
        expect(m.after.activityExpenses?.filter(e => !!e.rateConfirmed)).toHaveLength(1); // the hired row carries no mark
        expect(m.confirmKept).toBe(true);
    });

    it('(a) when no said row has the same numbers, the FIRST said row of that kind is the restatement', () => {
        const m = merge(entry(), machines([
            { type: 'tractor', ownership: 'owned', hoursUsed: 4 },
            { type: 'tractor', ownership: 'rented', hoursUsed: 3, rentalCost: 1500 },
        ]));
        const rows = tractorRows(m);
        expect(rows).toHaveLength(2);
        expect(rows.find(r => r.id !== 'm1')).toMatchObject({ hoursUsed: 3, rentalCost: 1500 });
    });

    it('(b) two confirmed tractors and ONE new tractor row: it is dropped (a restatement), both confirmed rows stand', () => {
        const second = { ...confirmLine, id: 'conf-2', rateConfirmed: { ...mark, forLineId: 'm2' } };
        const log = entry({
            machinery: [{ id: 'm1', type: 'tractor', ownership: 'owned', hoursUsed: 2 }, { id: 'm2', type: 'tractor', ownership: 'owned', hoursUsed: 1 }],
            activityExpenses: [confirmLine, second],
        } as unknown as Partial<DailyLog>);
        const m = merge(log, machines([{ type: 'tractor', ownership: 'owned', hoursUsed: 5 }]));
        expect(tractorRows(m).map(r => r.id).sort()).toEqual(['m1', 'm2']);
        expect(m.confirmKept).toBe(true);
    });

    it('(c) "tractor 3 hours" for the one confirmed 2-hour tractor: still a restatement - dropped, the confirmed row stands, disclosed', () => {
        const m = merge(entry(), machines([{ type: 'tractor', ownership: 'owned', hoursUsed: 3 }], 'ट्रॅक्टर तीन तास'));
        expect(tractorRows(m)).toEqual([{ id: 'm1', type: 'tractor', ownership: 'owned', hoursUsed: 2 }]);
        expect(m.confirmKept).toBe(true);
    });

    it('(d) a drone said alongside is kept, as before', () => {
        const m = merge(entry(), machines([{ type: 'tractor', ownership: 'owned', hoursUsed: 2 }, { type: 'drone', ownership: 'rented' }]));
        expect(tractorRows(m).map(r => r.id)).toEqual(['m1']);
        expect((m.after.machinery ?? []).filter(r => r.type === 'drone')).toHaveLength(1);
    });

    // Lane E fix round 3 (CTO ruling): a said row whose ownership contradicts the confirmed row's is another machine, never a restatement.
    it('(A) hired first, own hours changed: the hired tractor is KEPT with its rent; the own 2.5-hour row is the restatement and dropped', () => {
        const m = merge(entry(), machines([
            { type: 'tractor', ownership: 'rented', hoursUsed: 3, rentalCost: 1500 },
            { type: 'tractor', ownership: 'owned', hoursUsed: 2.5 },
        ], 'भाड्याचा ट्रॅक्टर तीन तास भाडं पंधराशे, आपला ट्रॅक्टर अडीच तास'));
        const rows = tractorRows(m);
        expect(rows).toHaveLength(2);
        expect(rows.find(r => r.id === 'm1')).toEqual({ id: 'm1', type: 'tractor', ownership: 'owned', hoursUsed: 2 });
        expect(rows.find(r => r.id !== 'm1')).toMatchObject({ ownership: 'rented', hoursUsed: 3, rentalCost: 1500 });
        expect(rows.some(r => r.hoursUsed === 2.5)).toBe(false);
        expect(m.after.activityExpenses?.find(e => e.id === 'conf-1')).toEqual(confirmLine);
        expect(m.confirmKept).toBe(true);
    });

    it('(B) only "hired tractor 3 hours, rent 1500": the hired row is KEPT with its rent; the confirmed owned row stands', () => {
        const m = merge(entry(), machines([{ type: 'tractor', ownership: 'rented', hoursUsed: 3, rentalCost: 1500 }], 'भाड्याचा ट्रॅक्टर 3 तास भाडं 1500'));
        const rows = tractorRows(m);
        expect(rows).toHaveLength(2);
        expect(rows.find(r => r.id === 'm1')).toEqual({ id: 'm1', type: 'tractor', ownership: 'owned', hoursUsed: 2 });
        expect(rows.find(r => r.id !== 'm1')).toMatchObject({ ownership: 'rented', hoursUsed: 3, rentalCost: 1500 });
        expect(m.after.activityExpenses?.find(e => e.id === 'conf-1')).toEqual(confirmLine);
    });

    it('(C) a said tractor with no ownership stated fits the confirmed owned one: a restatement, dropped and disclosed', () => {
        const m = merge(entry(), machines([{ type: 'tractor', ownership: 'unknown', hoursUsed: 3 }]));
        expect(tractorRows(m)).toEqual([{ id: 'm1', type: 'tractor', ownership: 'owned', hoursUsed: 2 }]);
        expect(m.confirmKept).toBe(true);
    });

    it('(D) a confirmed RENTED tractor: a said rented row is its restatement (dropped), a said owned row is kept', () => {
        const log = entry({ machinery: [{ id: 'm1', type: 'tractor', ownership: 'rented', hoursUsed: 2 }] } as unknown as Partial<DailyLog>);
        const m = merge(log, machines([{ type: 'tractor', ownership: 'owned', hoursUsed: 1 }, { type: 'tractor', ownership: 'rented', hoursUsed: 4 }]));
        const rows = tractorRows(m);
        expect(rows).toHaveLength(2);
        expect(rows.find(r => r.id === 'm1')).toEqual({ id: 'm1', type: 'tractor', ownership: 'rented', hoursUsed: 2 });
        expect(rows.find(r => r.id !== 'm1')).toMatchObject({ ownership: 'owned', hoursUsed: 1 });
    });

    // Lane E fix round 4 (CTO ruling): the ownership that counts for a confirmed row is the confirm's own farm machine (mark.rateLineId).
    const unknownRow = (): DailyLog => entry({ machinery: [{ id: 'm1', type: 'tractor', ownership: 'unknown', hoursUsed: 2 }] } as unknown as Partial<DailyLog>);
    const M1 = { id: 'm1', type: 'tractor', ownership: 'unknown', hoursUsed: 2 };
    const lookup = (answer: 'owned' | 'rented' | undefined): MachineOwnershipOf => id => (id === mark.rateLineId ? answer : undefined);
    const hiredFirst = () => machines([
        { type: 'tractor', ownership: 'rented', hoursUsed: 3, rentalCost: 1500 },
        { type: 'tractor', ownership: 'owned', hoursUsed: 2.5 },
    ], 'भाड्याचा ट्रॅक्टर तीन तास भाडं पंधराशे, आपला ट्रॅक्टर अडीच तास');
    /** No row counts twice: one row per id, and the hired rent appears once. */
    const noDoubles = (m: ReturnType<typeof merge>) => {
        const rows = m.after.machinery ?? [];
        expect(new Set(rows.map(r => r.id)).size).toBe(rows.length);
        expect(rows.filter(r => r.rentalCost === 1500)).toHaveLength(1);
        expect(m.after.activityExpenses?.filter(e => !!e.rateConfirmed)).toHaveLength(1);
    };

    it('(E) confirmed row says unknown, its machine is OWNED: hired kept with its 1500 rent, the own 2.5-hour row is the restatement', () => {
        const m = merge(unknownRow(), hiredFirst(), lookup('owned'));
        const rows = tractorRows(m);
        expect(rows).toHaveLength(2);
        expect(rows.find(r => r.id === 'm1')).toEqual(M1);
        expect(rows.find(r => r.id !== 'm1')).toMatchObject({ ownership: 'rented', hoursUsed: 3, rentalCost: 1500 });
        expect(rows.some(r => r.hoursUsed === 2.5)).toBe(false);
        expect(m.after.activityExpenses?.find(e => e.id === 'conf-1')).toEqual(confirmLine);
        noDoubles(m);
        expect(m.confirmKept).toBe(true);
    });

    it('(F) only the hired tractor said, the machine is OWNED: hired kept with its rent; m1 stays; exactly one row more', () => {
        const m = merge(unknownRow(), machines([{ type: 'tractor', ownership: 'rented', hoursUsed: 3, rentalCost: 1500 }], 'भाड्याचा ट्रॅक्टर 3 तास भाडं 1500'), lookup('owned'));
        const rows = m.after.machinery ?? [];
        expect(rows).toHaveLength(2);
        expect(rows.find(r => r.id === 'm1')).toEqual(M1);
        expect(rows.find(r => r.id !== 'm1')).toMatchObject({ ownership: 'rented', hoursUsed: 3, rentalCost: 1500 });
        noDoubles(m);
    });

    it('(G) confirmed row says unknown, its machine is RENTED: a said rented row is the restatement, a said owned row is kept', () => {
        const m = merge(unknownRow(), machines([{ type: 'tractor', ownership: 'owned', hoursUsed: 1 }, { type: 'tractor', ownership: 'rented', hoursUsed: 4 }]), lookup('rented'));
        const rows = tractorRows(m);
        expect(rows).toHaveLength(2);
        expect(rows.find(r => r.id === 'm1')).toEqual(M1);
        expect(rows.find(r => r.id !== 'm1')).toMatchObject({ ownership: 'owned', hoursUsed: 1 });
    });

    it('(H) no farm data (no lookup, or no answer): said owned / rented rows are KEPT; a said unknown row with the same numbers is the restatement', () => {
        for (const l of [undefined, lookup(undefined)]) {
            const kept = merge(unknownRow(), hiredFirst(), l);
            expect(tractorRows(kept)).toHaveLength(3); // m1 + both said rows, nothing dropped
            expect(tractorRows(kept).find(r => r.id === 'm1')).toEqual(M1);
            const restated = merge(unknownRow(), machines([{ type: 'tractor', ownership: 'unknown', hoursUsed: 2 }]), l);
            expect(tractorRows(restated)).toEqual([M1]);
            expect(restated.confirmKept).toBe(true);
        }
    });

    it('(I) a confirmed row that states owned needs no lookup (the round-3 rule stands)', () => {
        const m = merge(entry(), hiredFirst());
        const rows = tractorRows(m);
        expect(rows).toHaveLength(2);
        expect(rows.find(r => r.id !== 'm1')).toMatchObject({ ownership: 'rented', rentalCost: 1500 });
        noDoubles(m);
    });

    it('end to end through the farm machine list (round 5): scenario A-prime against his OWNED farm tractor - hired kept with its rent, own row dropped', () => {
        const farmSetup = { received: true, machines: [{ item: { id: mark.rateLineId, name: 'जॉन डियर', machineType: 'tractor', ownership: 'owned' } }] } as never;
        const m = merge(unknownRow(), hiredFirst(), machineOwnershipLookup(estimateMachinesOf(farmSetup)));
        const rows = tractorRows(m);
        expect(rows).toHaveLength(2);
        expect(rows.find(r => r.id === 'm1')).toEqual(M1);
        expect(rows.find(r => r.id !== 'm1')).toMatchObject({ ownership: 'rented', hoursUsed: 3, rentalCost: 1500 });
        noDoubles(m);
    });

    it('a record with no confirm merges as before', () => {
        const m = merge(entry({ activityExpenses: [] }), draft({ fullTranscript: 'वाहतूक खर्च ३००', activityExpenses: [{ reason: 'वाहतूक', category: 'Transport', totalAmount: 300, items: [] }] as never }));
        expect(m.after.activityExpenses?.every(e => !e.rateConfirmed)).toBe(true);
        expect(m.confirmKept).toBeUndefined();
    });

    it('the screen says so, one language at a time', () => {
        expect(estimateWords('mr').confirmKeptInCorrection).toBe('दरपत्रकातून पक्का केलेला खर्च आणि त्याचं यंत्र तसंच ठेवलं आहे. ते बदलायचं असेल तर त्या ओळीवर दाबा.');
        expect(estimateWords('en').confirmKeptInCorrection).toBe('The cost confirmed from the rate list and its machine are kept as they were. To change them, tap that line.');
    });
});
