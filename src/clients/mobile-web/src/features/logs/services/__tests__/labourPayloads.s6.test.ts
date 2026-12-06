// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (test app register S6, audit 29 Nov findings D6 + D7) — what a labour row
// STATED goes on create_daily_log beside its counts, and A RATE IS NOT A WAGE.
//
// Every payload here is also checked against the REAL canonical create_daily_log schema (`validatePayload`), because the queue
// safe-parses and THROWS: a key the contract refuses would cost the farmer his whole day (P9).
import { describe, expect, it } from 'vitest';
import type { DailyLog } from '../../../../types';
import { buildLabourPayloads, clampText, labourRateForWire, labourStatedFactsForWire } from '../labourPayloads';
import { validatePayload } from '../../../../infrastructure/sync/PayloadValidator';
import { SyncMutationName } from '../../../../infrastructure/sync/SyncMutationCatalog';
import { LABOUR_SOURCE_TEXT_MAX } from '../../../../../../../../sync-contract/schemas/payloads/create_daily_log.zod';

const ENG_A = '11111111-1111-4111-8111-111111111111';
const LOG_UUID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const FARM_UUID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const PLOT_UUID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const CYCLE_UUID = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';

const logWith = (labour: unknown[]): DailyLog => ({
    id: LOG_UUID,
    date: '2026-12-06',
    context: { selection: [] },
    cropActivities: [], irrigation: [], inputs: [], machinery: [],
    labour,
} as unknown as DailyLog);

const sendable = (labour: unknown[]) => validatePayload(SyncMutationName.CreateDailyLog, {
    dailyLogId: LOG_UUID, farmId: FARM_UUID, plotId: PLOT_UUID, cropCycleId: CYCLE_UUID, logDate: '2026-12-06', labour,
});

const has = (o: object, key: string) => Object.prototype.hasOwnProperty.call(o, key);

describe('D6 — the stated facts of a labour row travel on create_daily_log', () => {
    it('sends his phrase, the check mark and the gender word exactly as the row holds them; the contract accepts them', () => {
        const [row] = buildLabourPayloads(logWith([{
            id: 'l1', labourAssignmentId: ENG_A, type: 'HIRED', count: 5, femaleCount: 5,
            sourceText: 'पाच बायका खुरपणीला होत्या', provenanceVerified: true, gender: 'female',
        }]));
        expect(row.sourceText).toBe('पाच बायका खुरपणीला होत्या');
        expect(row.provenanceVerified).toBe(true);
        expect(row.gender).toBe('female');
        expect(sendable([row])).toEqual({ ok: true });
    });

    it('a false check mark is a stated fact and is sent as false, never dropped', () => {
        const [row] = buildLabourPayloads(logWith([{ id: 'l1', labourAssignmentId: ENG_A, type: 'HIRED', count: 2, sourceText: 'दोन गडी', provenanceVerified: false }]));
        expect(has(row, 'provenanceVerified')).toBe(true);
        expect(row.provenanceVerified).toBe(false);
    });

    it('a row that holds none of them sends none of the keys (absent stays absent, nothing invented)', () => {
        const [row] = buildLabourPayloads(logWith([{ id: 'l1', labourAssignmentId: ENG_A, type: 'HIRED', count: 3, sourceText: '   ' }]));
        for (const key of ['sourceText', 'provenanceVerified', 'gender', 'rate', 'rateBasis']) expect(has(row, key)).toBe(false);
        expect(JSON.stringify(row)).not.toContain('sourceText');
    });

    it('P9 — an over-long phrase is CLAMPED to the contract bound, never refused; the cut never splits a surrogate pair', () => {
        const long = 'अ'.repeat(LABOUR_SOURCE_TEXT_MAX + 50);
        const [row] = buildLabourPayloads(logWith([{ id: 'l1', labourAssignmentId: ENG_A, type: 'HIRED', count: 1, sourceText: long }]));
        expect(row.sourceText).toHaveLength(LABOUR_SOURCE_TEXT_MAX);
        expect(sendable([row])).toEqual({ ok: true });
        // The clamp is load-bearing: the same phrase unclamped is refused by the canonical schema.
        expect(sendable([{ ...row, sourceText: long }])).not.toEqual({ ok: true });

        const emoji = `${'a'.repeat(LABOUR_SOURCE_TEXT_MAX - 1)}\u{1F33E}tail`; // the pair straddles the bound
        const cut = clampText(emoji, LABOUR_SOURCE_TEXT_MAX);
        expect(cut).toBe('a'.repeat(LABOUR_SOURCE_TEXT_MAX - 1));
    });

    it('a corrupt field type is shed, never thrown and never sent', () => {
        expect(labourStatedFactsForWire({ sourceText: 7, provenanceVerified: 'yes', gender: null })).toEqual({});
    });
});

describe('D7 — a rate is not a wage', () => {
    it('THE HEADLINE: ₹50 per vine with no wage sends NO wagePerPerson; the rate and its basis ride their own keys', () => {
        const [row] = buildLabourPayloads(logWith([{ id: 'l1', labourAssignmentId: ENG_A, type: 'CONTRACT', count: 4, rate: 50, rateBasis: 'per_vine' }]));
        expect(has(row, 'wagePerPerson')).toBe(false);
        expect(has(row, 'totalCost')).toBe(false);
        expect(row.rate).toBe(50);
        expect(row.rateBasis).toBe('per_vine');
        expect(sendable([row])).toEqual({ ok: true });
    });

    it('a stated wage is sent as the wage, and a different rate beside it stays a rate', () => {
        const [row] = buildLabourPayloads(logWith([{ id: 'l1', labourAssignmentId: ENG_A, type: 'HIRED', count: 6, wagePerPerson: 400, rate: 30, rateBasis: 'per_row' }]));
        expect(row.wagePerPerson).toBe(400);
        expect(row.rate).toBe(30);
        expect(row.rateBasis).toBe('per_row');
    });

    it('even a per-person-day rate with no wage is NOT turned into a wage on this phone (that rule is the server\'s)', () => {
        const [row] = buildLabourPayloads(logWith([{ id: 'l1', labourAssignmentId: ENG_A, type: 'HIRED', count: 6, rate: 350, rateBasis: 'per_person_day' }]));
        expect(has(row, 'wagePerPerson')).toBe(false);
        expect(row.rate).toBe(350);
        expect(row.rateBasis).toBe('per_person_day');
    });

    it('rateBasis "other" and an unknown word are carried as said, without a throw; the contract accepts them', () => {
        const rows = buildLabourPayloads(logWith([
            { id: 'l1', labourAssignmentId: ENG_A, type: 'HIRED', rate: 20, rateBasis: 'other' },
            { id: 'l2', labourAssignmentId: '22222222-2222-4222-8222-222222222222', type: 'HIRED', rate: 20, rateBasis: 'per_crate' },
        ]));
        expect(rows.map(r => r.rateBasis)).toEqual(['other', 'per_crate']);
        expect(rows.every(r => !has(r, 'wagePerPerson'))).toBe(true);
        expect(sendable(rows)).toEqual({ ok: true });
    });

    it('a NaN or infinite rate is dropped (never a 0), and a blank basis is not sent', () => {
        expect(labourRateForWire({ rate: Number.NaN, rateBasis: '  ' })).toEqual({});
        expect(labourRateForWire({ rate: Number.POSITIVE_INFINITY, rateBasis: 'per_acre' })).toEqual({ rateBasis: 'per_acre' });
    });
});
