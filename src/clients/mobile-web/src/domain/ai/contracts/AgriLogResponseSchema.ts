/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * DATA_PRINCIPLE_SPINE Phase 02 sub-phase 02.6 — strict Zod runtime
 * contract for `AgriLogResponse` (the trust-ledger AI boundary).
 *
 * Spec: `_COFOUNDER/Projects/AgriSync/Operations/Plans/DATA_PRINCIPLE_SPINE_2026-05-05/02_[38of38]_STORAGE_TIERING_AND_SCHEMA.md` §02.6
 * Spec-id: `data-principle-spine-2026-05-05/02-patch-zod-schema`
 *
 * Why this exists
 * ---------------
 * Before this file the frontend accepted any AI parse response that
 * passed a shallow manual `typeof` check (BackendAiClient.ts line ~49
 * — `isAgriLogResponse`). Drift between the server prompt template
 * (`AiPromptTemplateRegistry.cs`) and the client TS shape silently
 * corrupted the trust ledger: hallucinated fields slipped through,
 * unknown `categoryId` values fell back to "other" without telemetry,
 * and date-shaped strings could arrive in any format.
 *
 * The Zod schema below is the wire-boundary wall. Anything that fails
 * `safeParse` is thrown by BackendAiClient — never silently coerced.
 *
 * Design rules (matches plan §02.6 + Phase 02 MAJOR #3 envelope)
 * --------------------------------------------------------------
 * 1. Top-level `AgriLogResponseSchema` is `.strict()`. Unknown top-
 *    level keys are rejected. This is the load-bearing wall: drift in
 *    the response envelope (a new top-level field the server forgot
 *    to coordinate) MUST fail loudly.
 * 2. Nested event schemas use `.passthrough()`. Every event type
 *    declares 15–30 optional fields and grows with each prompt
 *    revision; strict nested mode would break every minor prompt
 *    bump. We validate the known fields strictly (type + enum +
 *    regex) and tolerate extras until they become load-bearing.
 * 3. `categoryId` uses the canonical 13-code enum locked by the
 *    R0 verdict (decisions-log 2026-05-15 / DATA_PRINCIPLE_SPINE
 *    02.5 / 02.6). Unknown codes fall back to the unparseable
 *    bucket via the prompt; if the server emits one anyway, this
 *    schema rejects it at the wire.
 * 4. Date fields use `z.string().regex(...)`. The `dueDate` /
 *    `dateKey` family is `YYYY-MM-DD` (10 chars); ISO timestamps
 *    use a permissive `T` + offset regex (the existing TS shape
 *    accepts both `"2026-02-03T07:45:00"` and full RFC 3339).
 * 5. The exported type is `AgriLogResponseValidated` — NOT
 *    `AgriLogResponse` — to avoid collision with the existing
 *    `AgriLogResponse` export from `domain/types/log.types.ts`
 *    which the rest of the codebase consumes structurally.
 *
 * Layer: Domain. No infrastructure / UI imports allowed.
 */

import { z } from 'zod';

import { COST_CATEGORY_IDS } from '../../finance/CostCategory';
import { PlanHeardFields } from './PlanHeard';
import { ProvenanceVerifiedField } from './ProvenanceVerifiedField';

// =============================================================================
// PRIMITIVES (regex + enum building blocks)
// =============================================================================

/** `YYYY-MM-DD` date-key per ObservationNote.dateKey / PlannedTask.dueDate. */
const DateKeyString = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'Expected YYYY-MM-DD',
});

/**
 * Loose ISO-8601 timestamp accepting both `2026-02-03T07:45:00`
 * (no offset — local time, used by TranscriptSnapshot.timestamp) and
 * full RFC 3339 with offset (`...Z` or `±hh:mm`). The existing TS
 * `timestamp` fields on ObservationNote / PlannedTask accept both
 * shapes today, so a stricter regex would reject valid legacy data.
 */
const IsoTimestampString = z.string().regex(
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:?\d{2})?$/,
    { message: 'Expected ISO-8601 timestamp' },
);

// =============================================================================
// ENUMS (mirror log.types.ts unions)
// =============================================================================

const DayOutcomeSchema = z.enum([
    'WORK_RECORDED',
    'DISTURBANCE_RECORDED',
    'NO_WORK_PLANNED',
    'IRRELEVANT_INPUT',
]);

const LogSegmentSchema = z.enum([
    'crop_activity',
    'irrigation',
    'labour',
    'input',
    'machinery',
]);

const DisturbanceScopeSchema = z.enum(['FULL_DAY', 'PARTIAL', 'DELAYED']);

const DisturbanceSeveritySchema = z.enum(['LOW', 'MEDIUM', 'HIGH']);

const BucketIssueTypeSchema = z.enum([
    'MACHINERY',
    'ELECTRICITY',
    'WEATHER',
    'WATER_SOURCE',
    'PEST',
    'DISEASE',
    'LABOR_SHORTAGE',
    'MATERIAL_SHORTAGE',
    'OTHER',
]);

const BucketIssueSeveritySchema = z.enum(['LOW', 'MEDIUM', 'HIGH']);

const CropActivityStatusSchema = z.enum([
    'completed',
    'partial',
    'pending',
    'gap_recorded',
]);

// `fertigation` is emitted by the server's C5 WaterRoleClassifier
// (`WaterRoleClassifier.cs:207`) when an NPK/WSF row is delivered through drip.
// It was missing here while being first-class everywhere else in the system
// (the irrigation `role` enum below, `IrrigationRole.Fertigation` in the backend
// domain, and the `spray|fertigation|irrigation|activity` CompareEngine buckets).
// The omission did NOT reject the row — `normalizeParsedLog` falls back to the raw
// unvalidated payload for the WHOLE log — so it silently disarmed every other
// guardrail on exactly the logs the domain layer had just enriched.
const InputMethodSchema = z.enum(['Spray', 'Drip', 'Drenching', 'Soil', 'paste_manual', 'fertigation']);

const InputReasonSchema = z.enum([
    'Preventive',
    'Disease',
    'Pest',
    'Growth',
    'Deficiency',
    'Seller Advice',
    'Other',
    // B2.11 — grape purposes (§3.2j, snake_case intentional)
    'defoliation',
    'root_growth',
    'nutrient_correction',
    'fruit_sizing',
    'disease_control',
]);

const InputLegacyTypeSchema = z.enum([
    'fertilizer',
    'pesticide',
    'fungicide',
    'bio',
    'other',
    'unknown',
]);

const InputCarrierTypeSchema = z.enum([
    'Blower',
    'Tank',
    'Hours',
    'Pati',
    'Bag',
    'Liters',
]);

const InputCostSourceSchema = z.enum(['MANUAL', 'PROCUREMENT']);

const LabourTypeSchema = z.enum(['HIRED', 'CONTRACT', 'SELF']);

const LabourContractUnitSchema = z.enum(['Tree', 'Acre', 'Row', 'Lump Sum']);

const LabourWhoWorkedSchema = z.enum([
    'OWNER',
    'OPERATOR',
    'HIRED_LABOUR',
    'UNKNOWN',
]);

const MachineryTypeSchema = z.enum([
    'tractor',
    'tiller',
    'harvester',
    'drone',
    'sprayer',
    'unknown',
]);

const MachineryOwnershipSchema = z.enum(['owned', 'rented', 'unknown']);

const ObservationNoteTypeSchema = z.enum([
    'observation',
    'issue',
    'tip',
    'reminder',
    'unknown',
]);

const ObservationSeveritySchema = z.enum(['normal', 'important', 'urgent']);

const ObservationSourceSchema = z.enum(['voice', 'manual']);

const ObservationStatusSchema = z.enum(['open', 'resolved']);

const _PlannedTaskPrioritySchema = z.enum(['normal', 'high', 'urgent']);

const _PlannedTaskStatusSchema = z.enum([
    'suggested',
    'pending',
    'in_progress',
    'done',
    'cancelled',
]);

const _PlannedTaskSourceSchema = z.enum([
    'ai_extracted',
    'observation_derived',
    'manual',
    'schedule',
]);

/**
 * W1.P2 — per-field provenance. Mirrors `FieldProvenance` in log.types.ts.
 * Added to nested event schemas (all .passthrough()) so the wire contract
 * accepts and forwards the value without top-level drift risk.
 */
const FieldProvenanceSchema = z.enum([
    'spoken',
    'confirmed',
    'derived',
    'assumed',
]);

/**
 * wave-3.12, spec Ruling 5 (2026-08-15) — per-NUMBER certainty. Mirrors `NumericFact` /
 * `NumericFacts` in log.types.ts.
 *
 * A DIFFERENT AXIS from `FieldProvenanceSchema` above and never a member of it (doctrine
 * P8): provenance says how the system came by a value, certainty says how sure the FARMER
 * was of it. "अंदाजे ५०० मिली" is spoken AND approximate.
 *
 * Declared rather than left to `.passthrough()`: this file's own design rule 2 tolerates
 * extras only "until they become load-bearing", and a value the ledger persists into
 * columns is load-bearing. Added ONLY to the six nested event schemas — never to the top
 * level, which is `.strict()`.
 *
 * MANUAL HALF ONLY. Nothing in the AI prompt emits this yet; the voice path is
 * `BLOCKED — Gate C` pending a founder decision (it needs a prompt change, a
 * prompt-registry bump and a golden-set delta). The schema is therefore permissive of its
 * absence, which is every parse today.
 */
const NumericCertaintySchema = z.enum(['reported', 'approximate', 'unknown']);

const NumericBasisSchema = z.enum([
    'per_pump',
    'per_acre',
    'whole_plot',
    'per_litre',
    'per_person_day',
]);

const NumericFactSchema = z.object({
    certainty: NumericCertaintySchema,
    // ABSENT when certainty is 'unknown'. Never 0 — an unknown is not a zero (P4).
    quantity: z.number().optional(),
    unit: z.string().optional(),
    basis: NumericBasisSchema.optional(),
    spokenText: z.string().optional(),
}).passthrough();

/** Key = the sibling numeric field qualified: 'dose', 'totalCost', 'waterVolumeLitres'. */
const NumericFactsSchema = z.record(z.string(), NumericFactSchema);

const QuestionForUserTypeSchema = z.enum([
    'LABOUR_SOURCE_CHECK',
    'CONTEXT_CHECK',
]);

const QuestionForUserTargetSchema = z.enum(['LABOUR', 'CONTEXT']);

const UnclearReasonSchema = z.enum([
    'ambiguous_verb',
    'unknown_vocabulary',
    'incomplete_sentence',
    'conflicting_markers',
    'no_actionable_content',
    'audio_quality',
    'mixed_languages',
    'unknown',
]);

const _TranscriptLanguageSchema = z.enum(['mr', 'hi', 'en']);

const HarvestUnitTypeSchema = z.enum(['WEIGHT', 'COUNT', 'CONTAINER']);

const HarvestWeightUnitSchema = z.enum(['KG', 'QUINTAL', 'TON']);

/** Mirrors `CropPhase` in log.types.ts (Track B Wave-2 — CropActivityEvent.progress.phase). */
const CropPhaseSchema = z.enum(['LAND_PREPARATION', 'CROP_CYCLE']);

// -----------------------------------------------------------------------------
// Track B Wave-2 activity-delta enums (B2.4 / B2.5 / B2.10).
// All optional on their event schemas; net-new fields the AI MAY emit.
// -----------------------------------------------------------------------------
const IrrigationRoleSchema = z.enum(['spray-carrier', 'irrigation', 'fertigation']); // B2.5

const LabourGenderSchema = z.enum(['male', 'female', 'mixed', 'unknown']);            // B2.4
const LabourEngagementTypeSchema = z.enum([                                          // B2.4
    'hired_daily',
    'contract_piece',
    'self',
    'exchange',
]);
// S6 (D7): the server keeps a stated basis word it does not know as 'other' (never a wage). The phone reads the same way: an
// unknown word becomes 'other' instead of failing the whole row (and the parse) on a strict check.
const LABOUR_RATE_BASES = ['per_person_day', 'per_vine', 'per_row', 'per_acre', 'lump_sum', 'other'] as const;      // B2.4
const LabourRateBasisSchema = z.preprocess(
    (word) => (typeof word === 'string' && !(LABOUR_RATE_BASES as readonly string[]).includes(word) ? 'other' : word),
    z.enum(LABOUR_RATE_BASES),
);

const MachineryFanStateSchema = z.enum(['on', 'off', 'unknown']);                    // B2.10
const MachineryFuelTypeSchema = z.enum(['diesel', 'petrol', 'unknown']);             // B2.10

const PlannedTaskCategorySchema = z.enum([
    'maintenance',
    'procurement',
    'coordination',
    'general',
]);

/**
 * Canonical cost-category enum (13 codes locked 2026-05-15 R0 verdict).
 * Source of truth: `domain/finance/CostCategory.ts#COST_CATEGORY_IDS`.
 * Re-derived here as a Zod enum so the schema fails loudly if the
 * canonical list drifts away from the runtime constant.
 */
const CostCategoryIdSchema = z.enum(
    COST_CATEGORY_IDS as unknown as readonly [string, ...string[]],
);

// =============================================================================
// SHARED FRAGMENTS
// =============================================================================

const TransparencyFields = {
    sourceText: z.string().optional(),
    systemInterpretation: z.string().optional(),
} as const;

const BucketIssueSchema = z.object({
    issueType: BucketIssueTypeSchema,
    reason: z.string(),
    note: z.string().optional(),
    severity: BucketIssueSeveritySchema,
    ...TransparencyFields,
}).passthrough();

const HarvestUnitSchema = z.object({
    type: HarvestUnitTypeSchema,
    weightUnit: HarvestWeightUnitSchema.optional(),
    containerName: z.string().optional(),
    containerSizeKg: z.number().optional(),
    countUnit: z.string().optional(),
}).passthrough();

const _DueWindowSchema = z.object({
    start: z.string(),
    end: z.string(),
}).passthrough();

// =============================================================================
// EVENT SCHEMAS
// =============================================================================

export const CropActivityEventSchema = z.object({
    id: z.string(),
    title: z.string(),
    workTypes: z.array(z.string()).optional(),
    status: CropActivityStatusSchema.optional(),
    // PLR lane AI-PARSE-FIX - the server's tag for a future task (his words are future tense): kept, not counted as work done.
    plannedOnly: z.boolean().optional(),
    quantity: z.number().optional(),
    unit: z.string().optional(),
    notes: z.string().optional(),
    areaCovered: z.number().optional(),
    startTime: z.string().optional(),
    endTime: z.string().optional(),
    detectedCrop: z.string().optional(),
    isCommonActivity: z.boolean().optional(),
    tags: z.array(z.string()).optional(),
    targetPlotName: z.string().optional(),

    // Harvest linkage
    isHarvestActivity: z.boolean().optional(),
    linkedHarvestSessionId: z.string().optional(),
    harvestQuantity: z.number().optional(),
    harvestUnit: HarvestUnitSchema.optional(),
    gradeEstimates: z.array(z.object({
        gradeId: z.string(),
        estimatedPercentage: z.number(),
    }).passthrough()).optional(),

    issue: BucketIssueSchema.optional(),
    // Track B Wave-2 (B2.6) — continuity progress (optional, back-compat)
    progress: z.object({
        phase: CropPhaseSchema.optional(),
        unitsDone: z.number().optional(),
        unitsTotal: z.number().optional(),
        unit: z.string().optional(),
    }).passthrough().optional(),
    // W1.P2 — per-field provenance (nested schema; .passthrough() keeps this additive)
    provenance: FieldProvenanceSchema.optional(),
    ...TransparencyFields,
    ...ProvenanceVerifiedField,
}).passthrough();

export const IrrigationEventSchema = z.object({
    id: z.string(),
    numbers: NumericFactsSchema.optional(),
    linkedActivityId: z.string().optional(),
    method: z.string(),
    source: z.string(),
    durationHours: z.number().optional(),
    waterVolumeLitres: z.number().optional(),
    notes: z.string().optional(),
    detectedCrop: z.string().optional(),
    motorId: z.string().optional(),
    targetPlotName: z.string().optional(),
    // Track B Wave-2 (B2.5) — water-role discriminator + weather-trim flag (optional, back-compat)
    role: IrrigationRoleSchema.optional(),
    weatherAdjusted: z.boolean().optional(),
    issue: BucketIssueSchema.optional(),
    // W1.P2 — per-field provenance
    provenance: FieldProvenanceSchema.optional(),
    ...TransparencyFields,
    ...ProvenanceVerifiedField,
}).passthrough();

// R14 A1b-phone (design A0) - a part of a labour total, on the total's row. Passthrough: the server may add keys; what is KEPT is decided
// at save and on the wire by `labourPartsFrom` (domain/logs/labourParts.ts), never by this parse. Not the content document's strict shape.
export const LabourPartSchema = z.object({
    id: z.string().optional(), count: z.number().optional(), activity: z.string().optional(), sourceText: z.string().optional(),
}).passthrough();

export const LabourEventSchema = z.object({
    id: z.string(),
    parts: z.array(LabourPartSchema).optional(),
    numbers: NumericFactsSchema.optional(),
    linkedActivityId: z.string().optional(),
    type: LabourTypeSchema,
    shiftId: z.string().optional(),
    maleCount: z.number().optional(),
    femaleCount: z.number().optional(),
    count: z.number().optional(),
    wagePerPerson: z.number().optional(),
    contractUnit: LabourContractUnitSchema.optional(),
    contractQuantity: z.number().optional(),
    operatorId: z.string().optional(),
    totalCost: z.number().optional(),
    notes: z.string().optional(),
    detectedCrop: z.string().optional(),
    whoWorked: LabourWhoWorkedSchema.optional(),
    /**
     * FOUNDER RULING 2026-08-31 — the people named as present, each exactly as
     * spoken ("names marked here means attendance + identity recorded"). NOT
     * `whoWorked`, the ENUM of labour KIND a server names reader once mistook
     * for names. Declared so this object schema does not strip the key (the
     * confirm screen needs names); the server persists from its OWN stored
     * parse, never from this round-trip.
     */
    workerNames: z.array(z.string()).optional(),
    activity: z.string().optional(),
    targetPlotName: z.string().optional(),
    // Track B Wave-2 (B2.4) — richer labour capture (optional, back-compat; legacy fields retained)
    gender: LabourGenderSchema.optional(),
    engagementType: LabourEngagementTypeSchema.optional(),
    rate: z.number().optional(),
    rateBasis: LabourRateBasisSchema.optional(),
    // Labour V1 Task 7 — stated hours (optional; absent = not stated, never a
    // validation failure) + the client-minted stable engagement id.
    durationHours: z.number().optional(),
    labourAssignmentId: z.string().optional(),
    issue: BucketIssueSchema.optional(),
    // W1.P2 — per-field provenance
    provenance: FieldProvenanceSchema.optional(),
    ...TransparencyFields,
    ...ProvenanceVerifiedField,
}).passthrough();

export const InputMixItemSchema = z.object({
    id: z.string(),
    numbers: NumericFactsSchema.optional(),
    productName: z.string(),
    dose: z.number().optional(),
    unit: z.string(),
    // B2.1 — dose split + npk grade (optional, back-compat)
    basisQty: z.number().optional(),
    basisUnit: z.string().optional(),
    npkGrade: z.string().optional(),
    linkedExpenseId: z.string().optional(),
    linkedExpenseItemId: z.string().optional(),
    costSource: InputCostSourceSchema.optional(),
    // W1.P2 — per-field provenance
    provenance: FieldProvenanceSchema.optional(),
}).passthrough();

export const InputEventSchema = z.object({
    id: z.string(),
    numbers: NumericFactsSchema.optional(),
    linkedActivityId: z.string().optional(),
    linkedExpenseId: z.string().optional(),
    linkedExpenseItemId: z.string().optional(),
    costSource: InputCostSourceSchema.optional(),
    method: InputMethodSchema,
    // B2.3 — carrier medium (§3.2c)
    carrierMedium: z.enum(['water', 'oil', 'none']).optional(),
    // B2.2 — mix/pass grouping (§3.2b)
    mixId: z.string().optional(),
    passId: z.string().optional(),
    carrierType: InputCarrierTypeSchema.optional(),
    carrierCount: z.number().optional(),
    carrierCapacity: z.number().optional(),
    computedWaterVolume: z.number().optional(),
    mix: z.array(InputMixItemSchema),
    reason: InputReasonSchema.optional(),
    recommendedBy: z.string().optional(),
    cost: z.number().optional(),
    notes: z.string().optional(),
    detectedCrop: z.string().optional(),

    // Legacy back-compat fields
    type: InputLegacyTypeSchema.optional(),
    productName: z.string().optional(),
    quantity: z.number().optional(),
    unit: z.string().optional(),
    targetPlotName: z.string().optional(),

    issue: BucketIssueSchema.optional(),
    // W1.P2 — per-field provenance
    provenance: FieldProvenanceSchema.optional(),
    ...TransparencyFields,
    ...ProvenanceVerifiedField,
}).passthrough();

export const MachineryEventSchema = z.object({
    id: z.string(),
    numbers: NumericFactsSchema.optional(),
    linkedActivityId: z.string().optional(),
    type: MachineryTypeSchema,
    ownership: MachineryOwnershipSchema,
    hoursUsed: z.number().optional(),
    rentalCost: z.number().optional(),
    fuelCost: z.number().optional(),
    targetPlotName: z.string().optional(),
    notes: z.string().optional(),
    // Track B Wave-2 (B2.10) — machinery detail (all net-new, optional, back-compat)
    implement: z.string().optional(),
    machineKind: z.string().optional(), // audit 29 Nov (L1 / L4a): the server's fuller word for the machine
    nozzlesActive: z.number().optional(),
    fanState: MachineryFanStateSchema.optional(),
    fuelType: MachineryFuelTypeSchema.optional(),
    fuelQuantity: z.number().optional(),
    operationPerformed: z.string().optional(),
    issue: BucketIssueSchema.optional(),
    // W1.P2 — per-field provenance
    provenance: FieldProvenanceSchema.optional(),
    ...TransparencyFields,
    ...ProvenanceVerifiedField,
}).passthrough();

export const ExpenseItemSchema = z.object({
    id: z.string(),
    name: z.string(),
    qty: z.number().optional(),
    unit: z.string().optional(),
    unitPrice: z.number().optional(),
    total: z.number().optional(),
}).passthrough();

export const ActivityExpenseEventSchema = z.object({
    id: z.string(),
    numbers: NumericFactsSchema.optional(),
    reason: z.string(),
    /**
     * Legacy free-text category. Kept for back-compat with logs parsed
     * by prompt versions earlier than v3.1. New parses should also
     * populate `categoryId` (the canonical 13-code enum). The wire
     * push contract (`AddCostEntryPayload.categoryId`) is enum-only;
     * the AI response surface tolerates the historical free-text
     * field until the v3.1 prompt fully rolls out.
     */
    category: z.string().optional(),
    /**
     * Canonical 13-code category id emitted by AgriLogParser v3.1+
     * (prompt-registry row 2026-05-15). Unknown codes are rejected
     * by this enum and the activity-expense falls back to manual
     * triage rather than corrupting cost analytics.
     */
    categoryId: CostCategoryIdSchema.optional(),
    vendor: z.string().optional(),
    vendorPhone: z.string().optional(),
    items: z.array(ExpenseItemSchema),
    totalAmount: z.number().optional(),
    linkedActivityId: z.string().optional(),
    observation: z.string().optional(),
    notes: z.string().optional(),
    timestamp: z.string().optional(),
    // W1.P2 — per-field provenance
    provenance: FieldProvenanceSchema.optional(),
    ...TransparencyFields,
    ...ProvenanceVerifiedField,
}).passthrough();

// `ObservationNoteDraft = Partial<ObservationNote> & { textRaw: string }`
// so the AI parser is allowed to ship sparse observations as long as
// `textRaw` survives. We validate the partial-with-required-textRaw
// shape exactly.
export const ObservationNoteDraftSchema = z.object({
    id: z.string().optional(),
    plotId: z.string().optional(),
    cropId: z.string().optional(),
    dateKey: DateKeyString.optional(),
    timestamp: IsoTimestampString.optional(),

    textRaw: z.string(),
    textCleaned: z.string().optional(),

    noteType: ObservationNoteTypeSchema.optional(),
    severity: ObservationSeveritySchema.optional(),
    tags: z.array(z.string()).optional(),

    source: ObservationSourceSchema.optional(),
    aiConfidence: z.number().optional(),

    status: ObservationStatusSchema.optional(),
    resolvedAt: z.string().optional(),

    ...TransparencyFields,
    ...ProvenanceVerifiedField,
}).passthrough();

// `AgriLogResponse.plannedTasks` is a narrower draft shape than the
// full `PlannedTask`. Mirror that draft contract here verbatim (the
// fields the AI is responsible for emitting); the persistence layer
// fills the rest (id, plotId, lifecycle status, createdAt, etc.).
export const PlannedTaskDraftSchema = z.object({
    title: z.string(),
    dueHint: z.string().nullable().optional(),
    category: PlannedTaskCategorySchema,
    sourceText: z.string(),
    systemInterpretation: z.string(),
    // Audit 29 Nov, lane L4a - the server's "not a reminder" tags (`core/domain/helpers/plannedTaskTags`). Optional (P11).
    saidAsDone: z.boolean().optional(),
    taskWordsMissing: z.boolean().optional(),
    // Approved drawing v7: the place, the person and how many, only as he SAID them (`PlanHeard`). Optional (P11).
    ...PlanHeardFields,
    ...ProvenanceVerifiedField,
}).passthrough();

export const DisturbanceEventSchema = z.object({
    scope: DisturbanceScopeSchema,
    group: z.string(),
    reason: z.string(),
    severity: DisturbanceSeveritySchema.optional(),
    blockedSegments: z.array(LogSegmentSchema),
    note: z.string().optional(),
    weatherEventId: z.string().optional(),
    // §3.2g — structured disturbance (Track B B2.7, all optional / back-compat)
    cause: BucketIssueTypeSchema.optional(),                           // reuses BucketIssueTypeSchema enum
    affectedScope: z.enum(['event', 'bucket', 'whole_day']).optional(),
    impact: z.string().optional(),
    resolvedStatus: z.enum(['ongoing', 'resolved_same_day', 'carried_over']).optional(),
    ...TransparencyFields,
}).passthrough();

// `UnclearSegmentDraft = Partial<UnclearSegment>` — all fields optional.
export const UnclearSegmentDraftSchema = z.object({
    id: z.string().optional(),
    rawText: z.string().optional(),
    highlightRange: z.array(z.number()).optional(),
    confidence: z.number().optional(),
    reason: UnclearReasonSchema.optional(),
    userMessage: z.string().optional(),
    userMessageEn: z.string().optional(),
    suggestedRephrase: z.string().optional(),
}).passthrough();

export const QuestionForUserSchema = z.object({
    id: z.string(),
    type: QuestionForUserTypeSchema,
    target: QuestionForUserTargetSchema,
    text: z.string(),
    options: z.array(z.string()).optional(),
}).passthrough();

export const SuggestedContextSchema = z.object({
    cropId: z.string().optional(),
    plotId: z.string().optional(),
    reason: z.string().optional(),
}).passthrough();

// =============================================================================
// TOP-LEVEL AGRILOG RESPONSE
// =============================================================================

/**
 * Strict top-level schema. Unknown top-level keys cause `safeParse` to
 * fail — this is the boundary wall.
 *
 * Field shape matches `AgriLogResponse` in
 * `src/clients/mobile-web/src/domain/types/log.types.ts` lines 687–724.
 *
 * IMPORTANT: keep this in lockstep with that TS interface. A new
 * top-level field on `AgriLogResponse` MUST land in both places in
 * the same commit, or this schema will reject every parse response
 * the moment the server starts emitting the new field.
 */
export const AgriLogResponseSchema = z.object({
    summary: z.string(),
    // plr-d10-ai-s6 (D10): in lockstep with `AgriLogResponse.dayOutcome` — the server omits it when the model gave none.
    dayOutcome: DayOutcomeSchema.optional(),
    cropActivities: z.array(CropActivityEventSchema),
    irrigation: z.array(IrrigationEventSchema),
    labour: z.array(LabourEventSchema),
    inputs: z.array(InputEventSchema),
    machinery: z.array(MachineryEventSchema),
    activityExpenses: z.array(ActivityExpenseEventSchema),
    observations: z.array(ObservationNoteDraftSchema).optional(),
    plannedTasks: z.array(PlannedTaskDraftSchema).optional(),
    disturbance: DisturbanceEventSchema.optional(),
    missingSegments: z.array(LogSegmentSchema),
    confidence: z.record(z.string(), z.number()).optional(),
    unclearSegments: z.array(UnclearSegmentDraftSchema).optional(),
    questionsForUser: z.array(QuestionForUserSchema).optional(),
    fullTranscript: z.string().optional(),
    aiSourceSummary: z.string().optional(),
    originalLogId: z.string().optional(),
    suggestedContext: SuggestedContextSchema.optional(),

    // -------------------------------------------------------------------------
    // VOICE-SPINE FIELDS (Sarvam pipeline, Phase 1.12 / 2026-05-21)
    // -------------------------------------------------------------------------
    // Five top-level siblings of the AgriLog bucket structure. All optional
    // so prompt-v3.x responses (which never emit these) continue to parse.
    // Wire-contract names are snake_case to match the AiJob column names
    // landed in Phase 1.1 (`transcript_english`, `transcript_english_redacted`,
    // `referenced_date`, `referenced_date_confidence`, `referenced_date_reason`)
    // minus the `transcript_` prefix that lives on the DB column only.
    //
    // - `english` / `english_redacted`: natural-English transcript with and
    //   without PII redaction. Redaction uses [FARMER_N] / [PHONE_N] /
    //   [PLOT_N] / [WORKER_N] / [VENDOR_N] tokens keyed by occurrence-order
    //   within the clip. Numbers, dates, and currency stay literal.
    // - `referenced_date`: ISO-8601 `YYYY-MM-DD` date the farmer is talking
    //   ABOUT (may differ from `captured_at`, which is when the recording
    //   happened). Resolved from temporal cues like "काल" / "yesterday" /
    //   "last Monday". Omitted entirely when no cue is present — do NOT
    //   default to `captured_at`.
    // - `referenced_date_confidence`: 0.0–1.0 confidence in that resolution.
    // - `referenced_date_reason`: short audit string explaining the
    //   derivation, e.g. "User said 'काल' on 2026-05-22 → 2026-05-21".
    //
    // These additions intentionally do NOT replace `fullTranscript` — both
    // co-exist during the Sarvam pipeline rollout. Phase 2 cuts new code
    // over to `english` / `english_redacted`; legacy paths keep reading
    // `fullTranscript` until that cutover lands.
    english: z.string().optional(),
    english_redacted: z.string().optional(),
    referenced_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, {
        message: 'Expected YYYY-MM-DD',
    }).optional(),
    referenced_date_confidence: z.number().min(0).max(1).optional(),
    referenced_date_reason: z.string().optional(),
}).strict();

/**
 * Type alias for the validated payload.
 *
 * NOT named `AgriLogResponse` — that identifier is already exported
 * from `domain/types/log.types.ts` and consumed by `BackendAiClient`,
 * `VoiceParserPort`, `GeminiClient`, and dozens of downstream
 * features. Re-exporting a Zod-inferred alias under the same name
 * would create an import collision and (worse) drift between the two
 * shapes once Zod's inference fills in default values or coerces
 * nullables.
 *
 * Consumers that want compile-time confidence that their value passed
 * through `safeParse` can type as `AgriLogResponseValidated` to
 * communicate that intent in the code.
 */
export type AgriLogResponseValidated = z.infer<typeof AgriLogResponseSchema>;
