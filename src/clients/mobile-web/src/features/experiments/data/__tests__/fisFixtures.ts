// spec: farmer-experiments-fis-2026-11-30 (Task P2) - shared test values for the FIS phone data tests (valid against the 0a/0b contract).
import type { FisDraftType, FisQuestionType, FisReadingType } from '../../../../../../../../sync-contract/schemas/payloads/_fis.zod';
import { FIS_LITERATURE_LINE } from '../../../../../../../../sync-contract/schemas/payloads/_fis.zod';

export const FARM = '11111111-1111-4111-8111-111111111111';
export const PLOT = '22222222-2222-4222-8222-222222222222';
export const EXP = '33333333-3333-4333-8333-333333333333';
export const OBS = '44444444-4444-4444-8444-444444444444';
export const USER = '0a0a0a0a-0000-4000-8000-00000000000a';
export const HASH = 'a'.repeat(64);
export const AT = '2026-11-30T06:00:00.000Z';

export const question = (key: string): FisQuestionType => ({
    key, group: 'understanding', text: 'ही कल्पना कुठून आली?', hint: '', why: '', purpose: 'Origin', chips: [], noComparison: [], fills: [],
});

export const reading: FisReadingType = {
    measurements: [{ label: 'प्रयोगाचा भाग · १०० मणी', value: '३१२ ग्रॅम', number: 312, unit: 'ग्रॅम', part: 'trial' }],
    seen: null, sathiLine: null, followUp: null,
};

export const draft: FisDraftType = {
    protocolSchema: 1,
    title: 'आंबवलेल्या सोयाबीनचा परिणाम',
    typeLabel: 'पीक पोषण',
    typeEn: 'Crop nutrition',
    objectives: [{ id: 'O1', text: 'मण्यांचं वजन वाढतं का?' }],
    criteria: [{ id: 'C1', text: 'वजन' }],
    design: { kind: 'comparative', trialPart: 'ओळ १ ते ४', normalPart: 'ओळ ५ ते ८' },
    plan: [
        { id: 'p1', day: 0, when: null, what: 'सुरुवातीचं वजन', how: '१०० मणी', unit: 'ग्रॅम', evidence: ['meas'], criteria: ['C1'], fromLogs: false },
        { id: 'p2', day: 7, when: null, what: 'वजन', how: '१०० मणी', unit: 'ग्रॅम', evidence: ['meas'], criteria: ['C1'], fromLogs: false },
    ],
    unknowns: [], refinements: [], science: '', watch: '',
    protocol: {
        researchQuestion: 'q', h1: 'h1', h0: 'h0', intervention: 'i', comparatorAndUnit: 'c', unitShort: 'rows', outcomes: 'o',
        confounders: 'c', safety: 's', limitations: 'l', refinements: [], literature: FIS_LITERATURE_LINE,
    },
};

/** One experiment as the server's pull sends it (ExperimentSyncDto, Task S5). */
export const serverExperiment = (extra: Record<string, unknown> = {}) => ({
    id: EXP, farmId: FARM, plotId: PLOT, cropCycleId: null, status: 'running', ideaText: 'आंबवलेलं सोयाबीन', ideaMode: 'voice', startKind: 'now',
    startDate: '2026-11-30', remindersOn: true, createdByUserId: USER, createdAtUtc: AT, close: null,
    versions: [{ id: '55555555-5555-4555-8555-555555555555', versionNo: 1, protocol: draft, changeNote: null, byUserId: USER, atUtc: AT, promptVersion: 'fis-draft.v1', promptHash: HASH, model: 'gemini-3.5-flash-lite' }],
    answers: [],
    observations: [],
    logLinks: [],
    ...extra,
});
