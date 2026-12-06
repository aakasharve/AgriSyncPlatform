// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (test app register S6, audit 29 Nov findings D6 + D7) - LABOUR STATED-FACTS PARITY GATE.
//
// A labour row may now carry, beside the counts, what he STATED about it: his quote (sourceText), whether that quote was checked
// (provenanceVerified), the gender word, and a rate with WHAT IT IS PER (rate + rateBasis - never folded into wagePerPerson).
// All five are optional: an old phone sends none of them and must keep working (doctrine P11), and absent stays absent (P4).
//
// The one number that lives in two languages is the quote's length: the server refuses a labour[].sourceText longer than
// LabourAssignmentFactory.MaxSourceTextLength, and the client's MutationQueue.enqueue refuses - by THROWING - a payload this zod schema
// rejects. If the zod side is the stricter one, an accepted dictation throws on the phone and the farmer loses his day; if the server is
// stricter, a payload the phone queued is refused on every retry. So the two are compared here, MEASURED from the schema (safeParse at N
// and N+1), not copied from the exported constant, and the C# side is read from source with its match count asserted.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { CreateDailyLogPayload, LABOUR_SOURCE_TEXT_MAX } from '../schemas/payloads/create_daily_log.zod';

const here = dirname(fileURLToPath(import.meta.url));
const FACTORY_PATH = resolve(
    here,
    '../..',
    'src/apps/ShramSafal/ShramSafal.Application/UseCases/Labour/LabourAssignmentFactory.cs',
);

const factorySource = readFileSync(FACTORY_PATH, 'utf8');

function csharpConst(name: string): number {
    const matches = [...factorySource.matchAll(new RegExp(`public\\s+const\\s+int\\s+${name}\\s*=\\s*(\\d+)\\s*;`, 'g'))];
    expect(matches, `expected exactly one 'public const int ${name}' in ${FACTORY_PATH}`).toHaveLength(1);
    return Number(matches[0][1]);
}

const CS_MAX_SOURCE_TEXT = csharpConst('MaxSourceTextLength');

const payloadWith = (labourRow: Record<string, unknown>) => ({
    dailyLogId: '11111111-1111-1111-1111-111111111111',
    farmId: '22222222-2222-2222-2222-222222222222',
    plotId: '33333333-3333-3333-3333-333333333333',
    cropCycleId: '44444444-4444-4444-4444-444444444444',
    logDate: '2026-12-06',
    labour: [{
        labourAssignmentId: '55555555-5555-5555-5555-555555555555',
        engagementType: 'hired_daily',
        ...labourRow,
    }],
});

const accepts = (labourRow: Record<string, unknown>) => CreateDailyLogPayload.safeParse(payloadWith(labourRow)).success;

describe('labour stated facts - zod schema vs LabourAssignmentFactory', () => {
    it('reads the C# bound as a positive number', () => {
        expect(CS_MAX_SOURCE_TEXT).toBeGreaterThan(0);
    });

    it('the schema accepts a quote of exactly MaxSourceTextLength and refuses one longer', () => {
        // Devanagari is one UTF-16 code unit per letter - the unit zod .max() and C# string.Length both count.
        expect(accepts({ sourceText: 'अ'.repeat(CS_MAX_SOURCE_TEXT) })).toBe(true);
        expect(accepts({ sourceText: 'अ'.repeat(CS_MAX_SOURCE_TEXT + 1) })).toBe(false);
    });

    it('the constant the client clamps to is the server constant', () => {
        expect(LABOUR_SOURCE_TEXT_MAX).toBe(CS_MAX_SOURCE_TEXT);
    });

    it('accepts all five stated facts together, each beside the row', () => {
        expect(accepts({
            sourceText: 'चार बायका आणि दोन गडी',
            provenanceVerified: false, // a failed check is a stated fact, not "nothing"
            gender: 'female',
            rate: 350,
            rateBasis: 'per_vine',
        })).toBe(true);
    });

    it('accepts a gender or a rate basis the server has no word for yet (a newer word must never cost him his day, P9)', () => {
        expect(accepts({ gender: 'some_new_word', rateBasis: 'per_tractor_hour' })).toBe(true);
    });

    it('still accepts a row without any of them (an old phone, P11)', () => {
        expect(accepts({ workerCount: 4, wagePerPerson: 350 })).toBe(true);
    });

    it('keeps a rate beside the wage: both keys survive parsing, neither is turned into the other', () => {
        const parsed = CreateDailyLogPayload.parse(payloadWith({ wagePerPerson: 400, rate: 12, rateBasis: 'per_vine' }));
        const row = parsed.labour![0];
        expect(row.wagePerPerson).toBe(400);
        expect(row.rate).toBe(12);
        expect(row.rateBasis).toBe('per_vine');
    });

    it.each([
        ['sourceText a number', { sourceText: 5 }],
        ['provenanceVerified a string', { provenanceVerified: 'yes' }],
        ['gender a number', { gender: 1 }],
        ['rate a string', { rate: 'ten' }],
        ['rateBasis a number', { rateBasis: 2 }],
    ])('refuses the wrong kind of value: %s', (_label, row) => {
        expect(accepts(row)).toBe(false);
    });
});
