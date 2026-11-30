// spec: farmer-experiments-fis-2026-11-30 (FIS build plan rev 2, Task 0a: the shared contract of शेतीतील प्रयोग)
//
// The nine experiment.* sync mutations, their own request ids, and the fixed question bank (the offline fallback read by the server and the phone).
// The bank's text, hint and chips follow prototype v3 (docs/prototypes/fis-v3/v3-data.js) where it has them, made crop-neutral; its `why` lines and
// the soil, pest, labour and general sets are PROPOSED (lane C) and wait for the founder's word.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import * as payloads from '../schemas/payloads';
import {
    ExperimentCreatePayload,
    ExperimentObservationAddPayload,
} from '../schemas/payloads';
import { FIS_REQUEST_ID_KEY, FisQuestion, EXPERIMENT_MUTATION_NAMES } from '../schemas/payloads/_fis.zod';

const here = dirname(fileURLToPath(import.meta.url));
const catalog = JSON.parse(readFileSync(resolve(here, '../schemas/mutation-types.json'), 'utf8')) as {
    version: string;
    lastUpdated: string;
    mutationTypes: Array<{ name: string; ownerAggregate: string; sinceVersion: string; payloadSchema: string }>;
};
const bank = JSON.parse(readFileSync(resolve(here, '../schemas/fis-question-bank.json'), 'utf8')) as {
    version: number;
    types: Record<string, unknown[]>;
};

const zodExports = payloads as unknown as Record<string, { shape?: Record<string, unknown>; safeParse: (v: unknown) => { success: boolean } }>;

function schemaOf(name: string) {
    const entry = catalog.mutationTypes.find((m) => m.name === name);
    if (!entry) throw new Error(`no catalog entry for ${name}`);
    const schema = zodExports[`${entry.payloadSchema}Payload`];
    if (!schema || !schema.shape) throw new Error(`no Zod object exported as ${entry.payloadSchema}Payload`);
    return schema as { shape: Record<string, unknown>; safeParse: (v: unknown) => { success: boolean } };
}

const G = (n: number) => `5c1000${String(n).padStart(2, '0')}-0000-4000-8000-000000000001`;
const AT = '2026-12-01T08:00:00.000Z';
const HASH = 'a'.repeat(64);

const validCreate = {
    experimentId: G(1),
    farmId: G(2),
    plotId: G(3),
    cropCycleId: null,
    ideaText: 'मला असं वाटतं की सोयाबीन आंबवून द्राक्षाला दिलं, तर मण्यांचं वजन वाढेल.',
    ideaMode: 'voice',
    startKind: 'now',
    createdAtUtc: AT,
};

const validReading = {
    measurements: [{ label: 'प्रयोगाचा भाग · १०० मणी', value: '३१२ ग्रॅम', number: 312, unit: 'ग्रॅम', part: 'trial' }],
    seen: null,
    sathiLine: null,
    followUp: null,
};

const validObservation = {
    observationId: G(4),
    experimentId: G(1),
    planItemId: 'p1',
    dayNumber: 0,
    recordedAtUtc: AT,
    said: 'दोन्ही भागांतून शंभर-शंभर मणी तोलले.',
    saidMode: 'voice',
    outcome: 'base',
    followUp: null,
    reading: validReading,
    reviewed: true,
    readingPromptVersion: 'fis-observation.v1',
    readingPromptHash: HASH,
    readingModel: 'gemini-3.5-flash-lite',
};

describe('FIS sync contract (Task 0a)', () => {
    it('catalog carries the nine experiment mutations', () => {
        expect(catalog.mutationTypes.map((m) => m.name).filter((n) => n.startsWith('experiment.')).sort()).toEqual([
            'experiment.answer.save',
            'experiment.close',
            'experiment.confirm',
            'experiment.create',
            'experiment.objective.add',
            'experiment.observation.add',
            'experiment.observation.review',
            'experiment.observation.structure',
            'experiment.plan.update',
        ]);
        for (const m of catalog.mutationTypes.filter((x) => x.name.startsWith('experiment.'))) {
            expect(m.ownerAggregate, m.name).toBe('Experiment');
            expect(m.sinceVersion, m.name).toBe('1.0.18');
        }
        expect([...EXPERIMENT_MUTATION_NAMES].sort()).toEqual(
            catalog.mutationTypes.map((m) => m.name).filter((n) => n.startsWith('experiment.')).sort(),
        );
    });

    it('is contract version 1.20.0', () => {
        expect(catalog.version).toBe('1.20.0');
        expect(catalog.lastUpdated).toBe('2026-11-30');
    });

    it('every mutation names its own request id, and only create uses experimentId', () => {
        expect(Object.keys(FIS_REQUEST_ID_KEY).sort()).toEqual([...EXPERIMENT_MUTATION_NAMES].sort());
        for (const [name, key] of Object.entries(FIS_REQUEST_ID_KEY)) {
            expect(Object.keys(schemaOf(name).shape), name).toContain(key);
            if (name !== 'experiment.create') expect(key, name).not.toBe('experimentId');
        }
        expect(FIS_REQUEST_ID_KEY['experiment.create']).toBe('experimentId');
        expect(FIS_REQUEST_ID_KEY['experiment.answer.save']).toBe('answerId');
        expect(FIS_REQUEST_ID_KEY['experiment.confirm']).toBe('versionId');
        expect(FIS_REQUEST_ID_KEY['experiment.plan.update']).toBe('versionId');
        expect(FIS_REQUEST_ID_KEY['experiment.objective.add']).toBe('versionId');
        expect(FIS_REQUEST_ID_KEY['experiment.observation.add']).toBe('observationId');
        expect(FIS_REQUEST_ID_KEY['experiment.observation.structure']).toBe('readingId');
        expect(FIS_REQUEST_ID_KEY['experiment.observation.review']).toBe('reviewId');
        expect(FIS_REQUEST_ID_KEY['experiment.close']).toBe('closeId');
    });

    it('every experiment payload is a strict Zod object', () => {
        for (const name of EXPERIMENT_MUTATION_NAMES) {
            const shape = schemaOf(name).shape;
            expect(Object.keys(shape).length, name).toBeGreaterThan(0);
            expect(schemaOf(name).safeParse({ __unknown: 1 }).success, name).toBe(false);
        }
    });

    it('accepts a valid create and rejects an extra key', () => {
        expect(ExperimentCreatePayload.safeParse(validCreate).success).toBe(true);
        expect(ExperimentCreatePayload.safeParse({ ...validCreate, extra: 1 }).success).toBe(false);
    });

    it('create refuses an empty idea and an idea over 2000 characters', () => {
        expect(ExperimentCreatePayload.safeParse({ ...validCreate, ideaText: '' }).success).toBe(false);
        expect(ExperimentCreatePayload.safeParse({ ...validCreate, ideaText: 'क'.repeat(2001) }).success).toBe(false);
    });

    it('accepts a valid observation, and one with a reading but reviewed missing is rejected', () => {
        expect(ExperimentObservationAddPayload.safeParse(validObservation).success).toBe(true);
        const { reviewed: _drop, ...noReviewed } = validObservation;
        expect(ExperimentObservationAddPayload.safeParse(noReviewed).success).toBe(false);
    });

    it('observation refuses a day over 400 and an unknown outcome', () => {
        expect(ExperimentObservationAddPayload.safeParse({ ...validObservation, dayNumber: 401 }).success).toBe(false);
        expect(ExperimentObservationAddPayload.safeParse({ ...validObservation, outcome: 'proven' }).success).toBe(false);
    });

    it('question bank has 6 or 7 questions per type and every noComparison entry is a chip', () => {
        expect(bank.version).toBe(1);
        expect(Object.keys(bank.types).sort()).toEqual(['general', 'irrigation', 'labour', 'machinery', 'nutrition', 'pest', 'soil']);
        expect(bank.types.machinery).toHaveLength(7);
        for (const [type, qs] of Object.entries(bank.types)) {
            expect(qs.length, type).toBeGreaterThanOrEqual(6);
            expect(qs.length, type).toBeLessThanOrEqual(7);
            const keys = new Set<string>();
            let seenEvaluation = false;
            for (const q of qs) {
                const parsed = FisQuestion.safeParse(q);
                expect(parsed.success, `${type}: ${JSON.stringify(q)}`).toBe(true);
                const fq = q as { key: string; group: string; chips: string[]; noComparison: string[]; fills: { key: string }[] };
                expect(keys.has(fq.key), `${type}: duplicate key ${fq.key}`).toBe(false);
                keys.add(fq.key);
                for (const nc of fq.noComparison) expect(fq.chips, `${type}.${fq.key}`).toContain(nc);
                // understanding first, then evaluation
                if (fq.group === 'evaluation') seenEvaluation = true;
                else expect(seenEvaluation, `${type}.${fq.key}: understanding after evaluation`).toBe(false);
            }
            for (const q of qs) {
                for (const f of (q as { fills: { key: string }[] }).fills) expect(keys.has(f.key), `${type}: fills unknown ${f.key}`).toBe(true);
            }
        }
    });

    it('bank text holds no emoji and no "AI"', () => {
        expect(JSON.stringify(bank)).not.toMatch(/\p{Extended_Pictographic}|\bAI\b/u);
    });
});
