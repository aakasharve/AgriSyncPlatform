// spec: farmer-experiments-fis-2026-11-30 (FIS build plan rev 2, Tasks 0a / 0b: the shared shapes of शेतीतील प्रयोग with प्रयोग साथी)
//
// The shapes shared by the nine experiment.* sync payloads and the FIS API (fis-api.zod.ts). Not a payload itself: nothing here is named *Payload, so
// the C# payload generator and the allow-list parity gate never read this file as a mutation.
//
// Rules carried by these shapes (Global Constraints of the plan):
//   - farmer words, Sathi text and measurements are separate fields; a measurement keeps its value AS SAID (`value`) beside the parsed number;
//   - questions per idea: at most 7; understanding first, then evaluation; `noComparison` chips are a subset of `chips`;
//   - a plan item without a `day` names `when`; a plan item's criteria are criteria of the same draft;
//   - the English protocol never claims a reference: `literature` is always FIS_LITERATURE_LINE.
//
// Ids (sync): every mutation carries its OWN fresh client id, which is also its clientRequestId (FIS_REQUEST_ID_KEY). The phone's enqueue keeps an
// earlier row with the same id and queues nothing, and the server answers a repeated (device, id) as a duplicate, so a second, different change on the
// same experiment must never reuse the experiment's id.
import { z } from 'zod';
import { ZGuid } from './_shared.zod';

export const FIS_PROTOCOL_SCHEMA = 1;
export const FIS_LITERATURE_LINE = 'Not checked. No references claimed.';

/** The nine experiment mutations, in catalog order. */
export const EXPERIMENT_MUTATION_NAMES = [
    'experiment.create',
    'experiment.answer.save',
    'experiment.confirm',
    'experiment.plan.update',
    'experiment.objective.add',
    'experiment.observation.add',
    'experiment.observation.structure',
    'experiment.observation.review',
    'experiment.close',
] as const;

export type ExperimentMutationName = (typeof EXPERIMENT_MUTATION_NAMES)[number];

/**
 * The payload key that holds each mutation's own client id. The phone sends that value as the mutation's clientRequestId; the server test reads this
 * map. Only experiment.create uses experimentId.
 */
export const FIS_REQUEST_ID_KEY: Readonly<Record<ExperimentMutationName, string>> = Object.freeze({
    'experiment.create': 'experimentId',
    'experiment.answer.save': 'answerId',
    'experiment.confirm': 'versionId',
    'experiment.plan.update': 'versionId',
    'experiment.objective.add': 'versionId',
    'experiment.observation.add': 'observationId',
    'experiment.observation.structure': 'readingId',
    'experiment.observation.review': 'reviewId',
    'experiment.close': 'closeId',
});

// ---- small shared pieces ----------------------------------------------------------------------------------------------------------------------

export const ZFisDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'must be YYYY-MM-DD');
export const ZFisPromptHash = z.string().regex(/^[0-9a-f]{64}$/, 'must be a 64-char lowercase hex content hash');
export const ZFisStampText = z.string().min(1).max(120);

export const FisQuestionKey = z.string().regex(/^[a-z][a-z0-9_]{0,23}$/, 'question key: lowercase, digits, underscore');
export const FisObjectiveId = z.string().regex(/^O\d{1,2}$/, 'objective id: O1, O2, ...');
export const FisCriterionId = z.string().regex(/^C\d{1,2}$/, 'criterion id: C1, C2, ...');
export const FisPlanItemId = z.string().regex(/^p\d{1,2}$/, 'plan item id: p1, p2, ...');

/** The farmer always chooses the outcome. `base` (सुरुवातीची नोंद) is offered on day 0 only. */
export const Outcome = z.enum(['base', 'up', 'same', 'down', 'odd', 'maybe']);
export type OutcomeType = z.infer<typeof Outcome>;

/** Evidence kinds: मोजमाप (meas) · फोटो (photo) · बोलून (voice) · कामाची नोंद (link). */
export const EvidenceKind = z.enum(['meas', 'photo', 'voice', 'link']);
export type EvidenceKindType = z.infer<typeof EvidenceKind>;

export const FisExperimentType = z.enum(['nutrition', 'irrigation', 'machinery', 'soil', 'pest', 'labour', 'general']);
export const FisIdeaMode = z.enum(['voice', 'typed']);
export const FisStartKind = z.enum(['now', 'started']);
export const FisLanguage = z.enum(['mr', 'en']);
export const FisDesignKind = z.enum(['comparative', 'exploratory']);

// ---- questions and answers ----------------------------------------------------------------------------------------------------------------------

/** One answer can also answer a later question: when a cue is found in the answer text, the question named by `key` is filled from it. */
export const FisFill = z
    .object({
        key: FisQuestionKey,
        cues: z.array(z.string().min(1).max(40)).min(1).max(6),
    })
    .strict();

/**
 * One short question. `text`, `hint` and `why` are farmer words (Marathi in Marathi mode); `purpose` is the internal English line of what it resolves.
 * `noComparison` holds the chips that mean "no comparison part" and is always a subset of `chips`.
 */
export const FisQuestion = z
    .object({
        key: FisQuestionKey,
        group: z.enum(['understanding', 'evaluation']),
        text: z.string().min(1).max(120),
        hint: z.string().max(140),
        why: z.string().max(160),
        purpose: z.string().max(160),
        chips: z.array(z.string().min(1).max(30)).max(4),
        noComparison: z.array(z.string().min(1).max(30)).max(4),
        fills: z.array(FisFill).max(6),
    })
    .strict()
    .superRefine((q, ctx) => {
        for (const nc of q.noComparison) {
            if (!q.chips.includes(nc)) {
                ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['noComparison'], message: `noComparison "${nc}" is not one of the chips` });
            }
        }
        for (const f of q.fills) {
            if (f.key === q.key) {
                ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['fills'], message: 'a question cannot fill itself' });
            }
        }
    });
export type FisQuestionType = z.infer<typeof FisQuestion>;

/** How an answer was given. `unknown` = माहीत नाही, `skip` = सोडा, `auto` = filled from an earlier answer (आधीच्या उत्तरातून, `fromKey`). */
export const FisAnswerMode = z.enum(['voice', 'typed', 'chip', 'unknown', 'skip', 'auto']);

export const FisAnswer = z
    .object({
        key: FisQuestionKey,
        text: z.string().max(600),
        mode: FisAnswerMode,
        fromKey: FisQuestionKey.optional(),
    })
    .strict();
export type FisAnswerType = z.infer<typeof FisAnswer>;

// ---- the protocol draft -------------------------------------------------------------------------------------------------------------------------

export const FisObjective = z.object({ id: FisObjectiveId, text: z.string().min(1).max(200) }).strict();
export const FisCriterion = z.object({ id: FisCriterionId, text: z.string().min(1).max(200) }).strict();

/** One observation point of the plan. A point with no `day` (for example "काढणीच्या वेळी") names `when`. `fromLogs`: fed from the work logs. */
export const FisPlanItem = z
    .object({
        id: FisPlanItemId,
        day: z.number().int().min(0).max(365).nullable(),
        when: z.string().min(1).max(80).nullable(),
        what: z.string().min(1).max(80),
        how: z.string().max(200),
        unit: z.string().min(1).max(20),
        evidence: z.array(EvidenceKind).min(1).max(4),
        criteria: z.array(FisCriterionId).min(1).max(6),
        fromLogs: z.boolean(),
    })
    .strict()
    .superRefine((p, ctx) => {
        if (p.day === null && p.when === null) {
            ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['when'], message: 'a plan item without a day names when' });
        }
    });
export type FisPlanItemType = z.infer<typeof FisPlanItem>;

/** The internal English protocol. It never claims a reference. */
export const FisProtocol = z
    .object({
        researchQuestion: z.string().max(400),
        h1: z.string().max(400),
        h0: z.string().max(400),
        intervention: z.string().max(600),
        comparatorAndUnit: z.string().max(400),
        unitShort: z.string().max(80),
        outcomes: z.string().max(600),
        confounders: z.string().max(600),
        safety: z.string().max(600),
        limitations: z.string().max(600),
        refinements: z.array(z.string().max(300)).max(6),
        literature: z.literal(FIS_LITERATURE_LINE),
    })
    .strict();

export const FisDesign = z
    .object({
        kind: FisDesignKind,
        trialPart: z.string().max(200).nullable(),
        normalPart: z.string().max(200).nullable(),
    })
    .strict();

/** The draft the farmer corrects and confirms (version 1 is locked at confirm). Every plan item's criteria are criteria of this draft. */
export const FisDraft = z
    .object({
        protocolSchema: z.literal(FIS_PROTOCOL_SCHEMA),
        title: z.string().min(1).max(120),
        typeLabel: z.string().min(1).max(80),
        typeEn: z.string().min(1).max(120),
        objectives: z.array(FisObjective).min(1).max(4),
        criteria: z.array(FisCriterion).min(1).max(6),
        design: FisDesign,
        plan: z.array(FisPlanItem).min(1).max(12),
        unknowns: z.array(z.string().min(1).max(200)).max(6),
        refinements: z.array(z.string().min(1).max(200)).max(3),
        science: z.string().max(600),
        watch: z.string().max(300),
        protocol: FisProtocol,
    })
    .strict()
    .superRefine((d, ctx) => {
        const criterionIds = new Set(d.criteria.map((c) => c.id));
        if (criterionIds.size !== d.criteria.length) {
            ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['criteria'], message: 'criterion ids are unique' });
        }
        if (new Set(d.objectives.map((o) => o.id)).size !== d.objectives.length) {
            ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['objectives'], message: 'objective ids are unique' });
        }
        if (new Set(d.plan.map((p) => p.id)).size !== d.plan.length) {
            ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['plan'], message: 'plan item ids are unique' });
        }
        d.plan.forEach((p, i) => {
            for (const c of p.criteria) {
                if (!criterionIds.has(c)) {
                    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['plan', i, 'criteria'], message: `plan item ${p.id} names ${c}, which is not a criterion of this draft` });
                }
            }
        });
    });
export type FisDraftType = z.infer<typeof FisDraft>;

// ---- an observation's reading -------------------------------------------------------------------------------------------------------------------

/** One measurement, only from someone's own words: `value` exactly as said ("तीनशे अठ्ठेचाळीस ग्रॅम" or "३४८ ग्रॅम"), `number` parsed from it or null. */
export const FisMeasurement = z
    .object({
        label: z.string().min(1).max(60),
        value: z.string().min(1).max(40),
        number: z.number().nullable(),
        unit: z.string().min(1).max(20).nullable(),
        part: z.enum(['trial', 'normal']).nullable(),
    })
    .strict();

/** The one follow-up Sathi may ask after an observation (for the criterion it serves). */
export const FisReadingFollowUp = z
    .object({
        question: z.string().min(1).max(120),
        why: z.string().max(160),
        hint: z.string().max(140),
        chips: z.array(z.string().min(1).max(30)).max(3),
        criterionId: FisCriterionId.nullable(),
    })
    .strict();

/** Sathi's reading of one observation: measurements (said), what was seen but not measured, one neutral line, and at most one follow-up. */
export const FisReading = z
    .object({
        measurements: z.array(FisMeasurement).max(8),
        seen: z.string().min(1).max(300).nullable(),
        sathiLine: z.string().min(1).max(400).nullable(),
        followUp: FisReadingFollowUp.nullable(),
    })
    .strict();
export type FisReadingType = z.infer<typeof FisReading>;
