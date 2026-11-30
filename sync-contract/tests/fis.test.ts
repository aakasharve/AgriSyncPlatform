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
import {
    FIS_CONTRACT_VERSION,
    FisMatch,
    FisQuestionsRequest,
    FisQuestionsResponse,
    FisDraftRequest,
    FisDraftResponse,
    FisObservationRequest,
    FisObservationResponse,
    FisDraft as ApiFisDraft,
} from '../schemas/fis-api.zod';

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

// ---- Task 0b: the FIS API shapes, the match, and the readiness vectors -------------------------------------------------------------------------

const vectorsFile = JSON.parse(readFileSync(resolve(here, 'fixtures/fis-readiness-vectors.json'), 'utf8')) as {
    version: number;
    vectors: Array<{
        name: string;
        input: {
            comparative: boolean;
            status: 'idea' | 'running' | 'done' | 'stopped';
            observations: Array<{ day: number; outcome: string | null; measurementCount: number; reviewed: boolean; source: 'farmer' | 'work_log' }>;
        };
        expected: number;
    }>;
};

// The rule of Task 0b (prototype v3-app.js readiness(), plus the reviewed rule P1), written here only to prove the vectors agree with it.
function readinessStage(input: {
    comparative: boolean;
    status: string;
    observations: Array<{ outcome: string | null; measurementCount: number; reviewed: boolean }>;
}): number {
    const reviewed = input.observations.filter((o) => o.reviewed);
    const paired = reviewed.filter((o) => o.measurementCount >= 2);
    const base = reviewed.some((o) => o.outcome === 'base');
    const after = paired.filter((o) => o.outcome !== 'base').length;
    let l = input.observations.length ? 1 : 0;
    if (input.comparative && paired.length) l = 2;
    if (input.comparative && base && after >= 2) l = 3;
    if (input.status === 'done' && l >= 3) l = 4;
    return l;
}

const sathiQuestion = (key: string) => ({
    key,
    group: 'understanding',
    text: 'ही कल्पना कुठून आली?',
    hint: 'मागच्या वर्षी केलं',
    why: '',
    purpose: 'Origin',
    chips: ['मी आधी केलंय'],
    noComparison: [],
    fills: [],
});

const validQuestionsResponse = {
    experimentType: 'nutrition',
    typeLabel: 'पीक पोषण',
    typeEn: 'Crop nutrition',
    understood: { change: 'आंबवलेलं सोयाबीन देणार', expectation: 'मण्यांचं वजन वाढेल' },
    known: ['सुपर सोनाका · प्लॉट १'],
    match: null,
    matchChecked: true,
    questions: ['q1', 'q2', 'q3', 'q4', 'q5', 'q6'].map(sathiQuestion),
    source: 'sathi',
    promptVersion: 'fis-questions.v1',
    promptHash: HASH,
    model: 'gemini-3.5-flash-lite',
};

const planItem = (id: string, criteria: string[]) => ({
    id,
    day: 0 as number | null,
    when: null as string | null,
    what: 'सुरुवातीचं वजन',
    how: '१०० मणी, तोलून',
    unit: 'ग्रॅम',
    evidence: ['meas', 'photo'],
    criteria,
    fromLogs: false,
});

const validDraft = {
    protocolSchema: 1,
    title: 'आंबवलेल्या सोयाबीनचा द्राक्षाच्या मण्यांच्या वजनावर परिणाम',
    typeLabel: 'पीक पोषण',
    typeEn: 'Crop nutrition',
    objectives: [{ id: 'O1', text: 'मण्यांचं वजन वाढतं का?' }],
    criteria: ['C1', 'C2', 'C3', 'C4'].map((id) => ({ id, text: 'निकष ' + id })),
    design: { kind: 'comparative', trialPart: 'ओळ १ ते ४', normalPart: 'ओळ ५ ते ८' },
    plan: [planItem('p1', ['C1']), { ...planItem('p2', ['C3']), day: null, when: 'काढणीच्या वेळी' }],
    unknowns: [],
    refinements: [],
    science: '',
    watch: '',
    protocol: {
        researchQuestion: 'Does it?',
        h1: 'h1',
        h0: 'h0',
        intervention: 'i',
        comparatorAndUnit: 'c',
        unitShort: 'rows',
        outcomes: 'o',
        confounders: 'c',
        safety: 's',
        limitations: 'l',
        refinements: [],
        literature: 'Not checked. No references claimed.',
    },
};

describe('FIS API shapes (Task 0b)', () => {
    it('is FIS contract version 1', () => {
        expect(FIS_CONTRACT_VERSION).toBe(1);
    });

    it('accepts a valid questions response, rejects 8 questions, and rejects noComparison holding a non-chip', () => {
        expect(FisQuestionsResponse.safeParse(validQuestionsResponse).success).toBe(true);
        const eight = { ...validQuestionsResponse, questions: ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'].map(sathiQuestion) };
        expect(FisQuestionsResponse.safeParse(eight).success).toBe(false);
        const badNc = { ...validQuestionsResponse, questions: [{ ...sathiQuestion('q1'), noComparison: ['तुलना नाही'] }] };
        expect(FisQuestionsResponse.safeParse(badNc).success).toBe(false);
        expect(FisQuestionsResponse.safeParse({ ...validQuestionsResponse, extra: 1 }).success).toBe(false);
    });

    it('match must be null or a GUID with a reason of 160 or fewer', () => {
        expect(FisQuestionsResponse.safeParse({ ...validQuestionsResponse, match: { experimentId: G(9), reason: 'तीच कल्पना' } }).success).toBe(true);
        expect(FisMatch.safeParse({ experimentId: 'E1', reason: 'x' }).success).toBe(false);
        expect(FisMatch.safeParse({ experimentId: G(9), reason: 'क'.repeat(161) }).success).toBe(false);
        expect(FisMatch.safeParse({ experimentId: G(9), reason: 'क'.repeat(160) }).success).toBe(true);
        const { match: _m, ...noMatchKey } = validQuestionsResponse;
        expect(FisQuestionsResponse.safeParse(noMatchKey).success).toBe(false);
    });

    it('questions request carries no running experiments (the server reads them)', () => {
        const req = { farmId: G(2), plotId: G(3), cropCycleId: null, ideaText: 'कल्पना', ideaMode: 'voice', varietyHint: null, language: 'mr' };
        expect(FisQuestionsRequest.safeParse(req).success).toBe(true);
        expect(FisQuestionsRequest.safeParse({ ...req, running: [] }).success).toBe(false);
    });

    it('a draft whose plan item names C9 when only C1..C4 exist is rejected', () => {
        expect(ApiFisDraft.safeParse(validDraft).success).toBe(true);
        expect(ApiFisDraft.safeParse({ ...validDraft, plan: [planItem('p1', ['C9'])] }).success).toBe(false);
    });

    it('a plan item with no day must name when', () => {
        expect(ApiFisDraft.safeParse({ ...validDraft, plan: [{ ...planItem('p1', ['C1']), day: null, when: null }] }).success).toBe(false);
    });

    it('a draft claiming a reference is rejected', () => {
        const bad = { ...validDraft, protocol: { ...validDraft.protocol, literature: 'Smith 2020 shows it works.' } };
        expect(ApiFisDraft.safeParse(bad).success).toBe(false);
    });

    it('draft and observation request/response shapes parse', () => {
        expect(
            FisDraftRequest.safeParse({
                farmId: G(2),
                plotId: G(3),
                cropCycleId: null,
                experimentId: G(1),
                ideaText: 'कल्पना',
                startKind: 'now',
                experimentType: 'nutrition',
                questions: [sathiQuestion('q1')],
                answers: [{ key: 'q1', text: 'शेजाऱ्याचं पाहिलं', mode: 'voice' }],
                language: 'mr',
            }).success,
        ).toBe(true);
        expect(FisDraftResponse.safeParse({ draft: null, source: 'pending', retryAfterSeconds: 60, promptVersion: null, promptHash: null, model: null }).success).toBe(true);
        expect(
            FisDraftResponse.safeParse({ draft: validDraft, source: 'sathi', retryAfterSeconds: null, promptVersion: 'fis-draft.v1', promptHash: HASH, model: 'gemini-3.5-flash-lite' })
                .success,
        ).toBe(true);
        expect(
            FisObservationRequest.safeParse({
                farmId: G(2),
                experimentId: G(1),
                observationId: G(4),
                said: 'आज वजन केलं.',
                saidMode: 'voice',
                dueItem: planItem('p1', ['C1']),
                criteria: [{ id: 'C1', text: 'वजन' }],
                designKind: 'comparative',
                followUpAnswer: null,
                language: 'mr',
            }).success,
        ).toBe(true);
        expect(
            FisObservationResponse.safeParse({ reading: validReading, source: 'sathi', promptVersion: 'fis-observation.v1', promptHash: HASH, model: 'gemini-3.5-flash-lite' })
                .success,
        ).toBe(true);
        expect(FisObservationResponse.safeParse({ reading: null, source: 'pending', promptVersion: null, promptHash: null, model: null }).success).toBe(true);
    });

    it('the readiness vector file parses with 10 vectors, and each agrees with the rule', () => {
        expect(vectorsFile.version).toBe(1);
        expect(vectorsFile.vectors).toHaveLength(10);
        for (const v of vectorsFile.vectors) {
            for (const o of v.input.observations) {
                if (o.source === 'work_log') expect(o.reviewed, `${v.name}: a work-log observation is never reviewed at record`).toBe(false);
            }
            expect(readinessStage(v.input), v.name).toBe(v.expected);
        }
    });
});
