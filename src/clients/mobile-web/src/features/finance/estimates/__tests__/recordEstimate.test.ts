/**
 * S5 stage 1 (D-206, 29 Nov) - the rate-list estimate of a record's machine lines. Phase 2: derived, never money, never in a total, never written.
 * Each case asserts the amount, the quantity and where it came from, the rate version, or the refusal's words.
 */
import { describe, expect, it } from 'vitest';
import type { ActivityExpenseEvent, DailyLog, MachineryEvent } from '../../../../domain/types/log.types';
import { LogVerificationStatus } from '../../../../domain/types/log.types';
import type { FarmRateRow } from '../../farmRates/farmRateSchema';
import type { EstimateMachine } from '../../machineRates/machineEstimate';
import { moneyEntryIdFor } from '../../moneyEntryIdentity';
import { estimatedTotal, recordEstimates, type EstimateMoneyEntry, type PlotAreaStated, type RecordEstimateInput } from '../recordEstimate';
import { estimateWords } from '../estimateWords';

const FARM = '00000000-0000-4000-8000-0000000000f1';
const OWNER = '00000000-0000-4000-8000-0000000000a1';
const TRACTOR = '00000000-0000-4000-8000-00000000a001';
const ROTAVATOR = '00000000-0000-4000-8000-00000000a002';
const BLOWER = '00000000-0000-4000-8000-00000000a003';
const LOG = '00000000-0000-4000-8000-0000000000b1';

const tractor: EstimateMachine = { id: TRACTOR, name: 'जॉन डियर', machineType: 'tractor', ownership: 'owned' };
const rotavator: EstimateMachine = { id: ROTAVATOR, name: 'रोटाव्हेटर', machineType: 'rotavator', ownership: 'owned' };
const blower: EstimateMachine = { id: BLOWER, name: 'मित्रा ब्लोअर', machineType: 'blower', ownership: 'owned' };

const rate = (over: Partial<FarmRateRow> = {}): FarmRateRow => ({
    id: `v-${over.rateLineId ?? TRACTOR}-${over.version ?? 1}`, rateLineId: TRACTOR, farmId: FARM, version: 1, kind: 'Work', itemName: 'जॉन डियर',
    unit: null, basis: 'PerHour', workerCategory: null, amount: 900, currencyCode: 'INR', effectiveFrom: '2026-11-01', season: null, endsOn: null,
    retired: false, suggestionId: null, createdByUserId: OWNER, createdAtUtc: '2026-11-01T05:00:00.000Z', ...over,
});

const machine = (over: Partial<MachineryEvent> = {}): MachineryEvent => ({ id: 'm1', type: 'tractor', ownership: 'owned', hoursUsed: 2, ...over });

const log = (machinery: MachineryEvent[], over: Partial<DailyLog> = {}, plots: string[] = ['p1']): DailyLog => ({
    id: LOG, date: '2026-11-25', dayOutcome: null, cropActivities: [], irrigation: [], labour: [], inputs: [], machinery,
    context: { selection: [{ cropId: 'c1', cropName: 'द्राक्ष', selectedPlotIds: plots, selectedPlotNames: plots }] },
    ...over,
} as unknown as DailyLog);

const areas = (entries: Array<[string, PlotAreaStated]>): Map<string, PlotAreaStated> => new Map(entries);

const input = (over: Partial<RecordEstimateInput> = {}): RecordEstimateInput => ({
    logs: [log([machine()])], machines: [tractor], rates: [rate()], plotAreas: areas([['p1', { totalArea: 2, unit: 'Acre' }]]), money: [], farmId: FARM, ...over,
});

const MR = estimateWords('mr');

describe('per hour: rate x the hours HE said', () => {
    it('2 hours x ₹900 = ₹1,800, with the rate line, its version, the day and where the hours came from', () => {
        const [only] = recordEstimates(input());
        expect(only).toMatchObject({
            kind: 'estimate', amount: 1800, basis: 'PerHour', quantity: 2, quantityFrom: 'saidHours',
            logId: LOG, forBucket: 'machinery', forLineId: 'm1', dateKey: '2026-11-25', machine: tractor,
        });
        expect(only.kind === 'estimate' && [only.rate.rateLineId, only.rate.version, only.rate.amount]).toEqual([TRACTOR, 1, 900]);
    });

    it('no hours said: the rate is shown with no amount', () => {
        const [only] = recordEstimates(input({ logs: [log([machine({ hoursUsed: undefined })])] }));
        expect(only.kind).toBe('noQuantity');
        expect(only).not.toHaveProperty('amount');
    });

    it('one machine row over three plots, 4 hours = ONE estimate of ₹3,600 (never 12 hours, never three estimates)', () => {
        const three = log([machine({ hoursUsed: 4 })], {}, ['p1', 'p2', 'p3']);
        const all = recordEstimates(input({ logs: [three] }));
        expect(all).toHaveLength(1);
        expect(all[0]).toMatchObject({ kind: 'estimate', amount: 3600, quantity: 4 });
    });

    it('kept to the paisa', () => {
        const [only] = recordEstimates(input({ logs: [log([machine({ hoursUsed: 2.5 })])], rates: [rate({ amount: 812.5 })] }));
        expect(only).toMatchObject({ kind: 'estimate', amount: 2031.25 });
    });
});

describe('per acre: rate x the recorded area of ALL the record\'s plots', () => {
    const acre = rate({ basis: 'PerAcre', amount: 800 });

    it('three plots in guntha and acres convert exactly: 20 गुंठे + 1 एकर + 10 गुंठे = 1.75 acres x ₹800 = ₹1,400, labelled plot area', () => {
        const plotAreas = areas([['p1', { totalArea: 20, unit: 'Guntha' }], ['p2', { totalArea: 1, unit: 'Acre' }], ['p3', { totalArea: 10, unit: 'Guntha' }]]);
        const all = recordEstimates(input({ logs: [log([machine()], {}, ['p1', 'p2', 'p3'])], rates: [acre], plotAreas }));
        expect(all).toHaveLength(1);
        expect(all[0]).toMatchObject({ kind: 'estimate', basis: 'PerAcre', quantity: 1.75, quantityFrom: 'plotArea', amount: 1400 });
    });

    it('ANY plot without an area: refused with words, never a partial sum', () => {
        const plotAreas = areas([['p1', { totalArea: 2, unit: 'Acre' }], ['p2', { totalArea: 0, unit: 'Acre' }]]);
        for (const plots of [['p1', 'p2'], ['p1', 'p9']]) {
            const [only] = recordEstimates(input({ logs: [log([machine()], {}, plots)], rates: [acre], plotAreas }));
            expect(only).toMatchObject({ kind: 'refused', why: 'plotAreaMissing' });
            expect(only).not.toHaveProperty('amount');
        }
        expect(MR.refusal.plotAreaMissing).toBe('प्लॉटचं क्षेत्र लिहिलेलं नाही, म्हणून अंदाज नाही.');
    });

    it('a whole-farm record names no plot: refused (no area to take)', () => {
        const [only] = recordEstimates(input({ logs: [log([machine()], {}, [])], rates: [acre] }));
        expect(only).toMatchObject({ kind: 'refused', why: 'plotAreaMissing' });
    });
});

describe('PerDay, PerTrip, PerTask: the rate, no amount', () => {
    it('the record holds no days, trips or tasks', () => {
        for (const basis of ['PerDay', 'PerTrip', 'PerTask'] as const) {
            const [only] = recordEstimates(input({ rates: [rate({ basis })] }));
            expect(only.kind, basis).toBe('noQuantity');
        }
    });
});

describe('the money is somewhere else: no estimate at all', () => {
    it('the machine line states rent or fuel (even 0)', () => {
        for (const stated of [{ rentalCost: 1200 }, { fuelCost: 300 }, { rentalCost: 0 }]) {
            expect(recordEstimates(input({ logs: [log([machine(stated)])] }))).toEqual([]);
        }
    });

    it('the record states its own machinery or fuel expense; a labour expense does not stop it', () => {
        const withExpense = (category: string) => log([machine()], { activityExpenses: [{ id: 'e1', reason: 'x', category, items: [], totalAmount: 1000 }] });
        expect(recordEstimates(input({ logs: [withExpense('Machinery')] }))).toEqual([]);
        expect(recordEstimates(input({ logs: [withExpense('Fuel')] }))).toEqual([]);
        expect(recordEstimates(input({ logs: [withExpense('Labour')] }))[0]).toMatchObject({ kind: 'estimate', amount: 1800 });
    });

    // 15 Dec 2026 (R14 founder check): "ट्रॅक्टरचे ₹1000 गेले" now writes the tractor line from the same words as the ₹1000 expense line,
    // and that expense carries no category. The record already says that machine's money: an estimate there would count it twice.
    it('an expense in the SAME words as the machine line is that machine\'s money (no category needed); other words do not stop it', () => {
        const said = 'ट्रॅक्टरचे ₹1000 गेले';
        const withSaid = (sourceText: string) => log([machine({ hoursUsed: undefined, sourceText: said })],
            { activityExpenses: [{ id: 'e1', reason: 'ट्रॅक्टर', items: [], totalAmount: 1000, sourceText }] as unknown as ActivityExpenseEvent[] });
        expect(recordEstimates(input({ logs: [withSaid(said)] }))).toEqual([]);
        expect(recordEstimates(input({ logs: [withSaid('चहा पाण्याला ₹500 गेले')] }))[0]).toMatchObject({ kind: 'noQuantity' });
    });

    it('the double-count guard: a confirmed line for THIS machine line ends its estimate; one for another line does not', () => {
        const confirmed = (forLineId: string): ActivityExpenseEvent => ({
            id: 'c1', reason: 'जॉन डियर — दरपत्रकातून', category: 'Machinery', items: [], totalAmount: 1800, provenance: 'confirmed',
            rateConfirmed: { forBucket: 'machinery', forLineId, rateLineId: TRACTOR, rateVersion: 1, basis: 'PerHour', quantity: 2, quantityFrom: 'saidHours', rateAmount: 900, estimate: 1800 },
        });
        expect(recordEstimates(input({ logs: [log([machine()], { activityExpenses: [confirmed('m1')] })] }))).toEqual([]);
        expect(recordEstimates(input({ logs: [log([machine()], { activityExpenses: [confirmed('m9')] })] }))).toHaveLength(1);
    });

    it('a deleted, disputed or awaiting-correction record is left out, and no record is ever changed (P7)', () => {
        const left = [
            log([machine()], { deletion: { deletedAtISO: 'x', deletedByOperatorId: 'y', reason: 'z' } } as Partial<DailyLog>),
            log([machine()], { verification: { status: LogVerificationStatus.DISPUTED, required: true } }),
            log([machine()], { verification: { status: LogVerificationStatus.CORRECTION_PENDING, required: true } }),
        ];
        expect(recordEstimates(input({ logs: left }))).toEqual([]);
        const kept = log([machine()]);
        const before = JSON.stringify(kept);
        recordEstimates(input({ logs: [kept] }));
        expect(JSON.stringify(kept)).toBe(before);
    });
});

describe('a same-farm same-day machinery money entry this record did not make', () => {
    const entry = (over: Partial<EstimateMoneyEntry> = {}): EstimateMoneyEntry => ({
        id: '00000000-0000-4000-8000-00000000e001', farmId: FARM, dateTime: '2026-11-25T00:00:00Z', category: 'Machinery', type: 'Expense', ...over,
    });

    it('a bill of the category that day: refused, with words', () => {
        const [only] = recordEstimates(input({ money: [entry()] }));
        expect(only).toMatchObject({ kind: 'refused', why: 'sameDayMoney' });
        expect(MR.refusal.sameDayMoney).toBe('त्याच दिवशी असाच खर्च आधीच नोंदलेला आहे, म्हणून अंदाज नाही.');
    });

    it('a same-day FUEL entry this record did not make: refused too (machinery rent OR fuel, plan section 4)', () => {
        const [only] = recordEstimates(input({ money: [entry({ category: 'Fuel' })] }));
        expect(only).toMatchObject({ kind: 'refused', why: 'sameDayMoney' });
    });

    it('another day, another farm, another category, income, or the record\'s own money: no refusal', () => {
        const own = moneyEntryIdFor(`${LOG}:machinery:m1`);
        for (const other of [entry({ dateTime: '2026-11-24T00:00:00Z' }), entry({ farmId: 'other-farm' }), entry({ category: 'Input' }), entry({ type: 'Income' }), entry({ id: own.toUpperCase() })]) {
            expect(recordEstimates(input({ money: [other] }))[0]).toMatchObject({ kind: 'estimate', amount: 1800 });
        }
    });
});

describe('a copy with the stated money cut out', () => {
    it('amountsWithheld or wordsWithheldForMoney: no estimate at all (it could count his stated money twice)', () => {
        expect(recordEstimates(input({ logs: [log([machine()], { amountsWithheld: true })] }))).toEqual([]);
        expect(recordEstimates(input({ logs: [log([machine()], { wordsWithheldForMoney: true })] }))).toEqual([]);
        expect(recordEstimates(input({ logs: [log([machine()], { amountsWithheld: false, wordsWithheldForMoney: false })] }))[0]).toMatchObject({ kind: 'estimate', amount: 1800 });
    });
});

describe('the rate in effect on the RECORD\'s day', () => {
    it('v2 effective after the record\'s day: v1 is used', () => {
        const rows = [rate({ version: 1, amount: 900 }), rate({ version: 2, amount: 1000, effectiveFrom: '2026-11-26' })];
        const [only] = recordEstimates(input({ rates: rows }));
        expect(only.kind === 'estimate' && [only.rate.version, only.amount]).toEqual([1, 1800]);
    });

    it('a retired rate gives no estimate; a record before the rate starts gets none', () => {
        expect(recordEstimates(input({ rates: [rate({ version: 1 }), rate({ version: 2, retired: true, effectiveFrom: '2026-11-20' })] }))).toEqual([]);
        expect(recordEstimates(input({ logs: [log([machine()], { date: '2026-10-31' })] }))).toEqual([]);
        expect(recordEstimates(input({ rates: [] }))).toEqual([]);
    });
});

describe('which machine (B12)', () => {
    const rows = [rate(), rate({ rateLineId: ROTAVATOR, amount: 700 }), rate({ rateLineId: BLOWER, amount: 500 })];

    it('the rotavator line takes the rotavator\'s rate, the tractor line the tractor\'s', () => {
        const all = recordEstimates(input({
            logs: [log([machine({ id: 'r1', machineKind: 'rotavator', implement: 'rotavator' }), machine({ id: 't1', machineKind: 'tractor' })])],
            machines: [tractor, rotavator], rates: rows,
        }));
        expect(all.map(e => [e.forLineId, e.kind === 'estimate' ? e.rate.rateLineId : null, e.kind === 'estimate' ? e.amount : null]))
            .toEqual([['r1', ROTAVATOR, 1400], ['t1', TRACTOR, 1800]]);
    });

    it('tractor + blower both rated and the line names both: refused with words; neither rated: nothing', () => {
        const both = log([machine({ type: 'tractor', implement: 'blower', machineKind: 'blower' })]);
        const [only] = recordEstimates(input({ logs: [both], machines: [tractor, blower], rates: rows }));
        expect(only).toMatchObject({ kind: 'refused', why: 'severalMachines' });
        expect(MR.refusal.severalMachines).toBe('कोणतं यंत्र ते नक्की नाही, म्हणून अंदाज नाही.');
        expect(recordEstimates(input({ logs: [both], machines: [tractor, blower], rates: [] }))).toEqual([]);
    });
});

describe('the total, apart', () => {
    it('adds only the amounts; nothing with an amount = null (never ₹ 0)', () => {
        const all = recordEstimates(input({ logs: [log([machine(), machine({ id: 'm2', hoursUsed: undefined })])] }));
        expect(all).toHaveLength(2);
        expect(estimatedTotal(all)).toBe(1800);
        expect(estimatedTotal(all.filter(e => e.kind !== 'estimate'))).toBeNull();
    });
});
