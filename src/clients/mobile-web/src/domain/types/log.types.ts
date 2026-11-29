/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Domain Log Types
 *
 * Pure domain types for the execution ledger (logs).
 * No imports from features/ or UI. This is the canonical location.
 *
 * Layer: Domain (can only import from other domain types)
 */

// LABOUR_PHASE2 Phase 3 — `LabourEvent` lives in `log.labour.types.ts` (see the
// LABOUR EVENTS section below for why). It is imported here as well as
// re-exported, because `DailyLog` and `DayLog` reference the name directly and a
// re-export alone does not bring it into this module's scope. The two modules
// reference each other for TYPES ONLY, which erases at compile time.
import type { AttributedOperator, LabourEvent } from './log.labour.types';
import type { WeatherStamp, WeatherSnapshot } from './weather.types';
import type { LogProvenance } from '../ai/LogProvenance';
import type { PatchEvent } from '../ledger/PatchEvent';
import type { VlogScore } from './vlog-score.types'; // local use in DailyLog; re-exported below
import type { TranscriptSnapshot } from './log-timeline.types'; // local use in DailyLog; re-exported below
import type { DailyLogServerState } from './log.server.types'; // lane F1 — the server's copy (version, details source)

// =============================================================================
// FIELD-LEVEL PROVENANCE (W1.P2 — per-field confidence signal)
// =============================================================================

/**
 * Per-field provenance tag. Records HOW a field value was determined.
 *
 * - `spoken`:    The farmer explicitly stated this value in their voice input.
 * - `confirmed`: The farmer confirmed this value at the confirm-screen.
 * - `derived`:   The system inferred it from other stated values (e.g. computed cost).
 * - `assumed`:   The system filled it in as a default / fabrication (lowest trust).
 *
 * NOTE: this is field-level provenance on event ITEMS. It is a DIFFERENT concept
 * from the log-level `LogProvenance` in `domain/ai/LogProvenance.ts` which tracks
 * the source of the entire log (ai / manual / pre_spine, model version, etc.).
 * Do NOT conflate the two.
 *
 * Single source of truth — scoreVlog.ts and any future consumers MUST import
 * this type from here rather than defining their own local alias.
 */
export type FieldProvenance = 'spoken' | 'confirmed' | 'derived' | 'assumed';

/**
 * wave-3.12, spec Ruling 5 (2026-08-15) — **every number remembers how sure the farmer
 * was.**
 *
 * A DIFFERENT AXIS from `FieldProvenance` above, and doctrine **P8** forbids conflating
 * them: provenance says how the SYSTEM came by a value; certainty says how sure the
 * FARMER was of it. "अंदाजे ५०० मिली" is `spoken` AND `approximate`. Never overload the one
 * to carry the other, and never add a fifth `FieldProvenance` member for this.
 *
 * - `reported`    — he stated it plainly, no hedge. The ordinary case.
 * - `approximate` — he explicitly marked it an estimate ("अंदाजे", "साधारण", "जवळपास").
 * - `unknown`     — he does not remember. There is NO numeric value, and none is invented.
 */
export type NumericCertainty = 'reported' | 'approximate' | 'unknown';

/** What a stated quantity is measured against, when he said. */
export type NumericBasis = 'per_pump' | 'per_acre' | 'whole_plot' | 'per_litre' | 'per_person_day';

export interface NumericFact {
    certainty: NumericCertainty;
    /** ABSENT when `certainty === 'unknown'`. Never 0 — doctrine P4: an unknown is not a zero. */
    quantity?: number;
    unit?: string;
    basis?: NumericBasis;
    /** The farmer's own words for this number, kept verbatim. */
    spokenText?: string;
}

/**
 * Key = the SIBLING numeric field this qualifies — `'dose'`, `'totalCost'`,
 * `'waterVolumeLitres'`. Certainty therefore belongs to each NUMBER and not to the whole
 * log: a farmer can be exact about the wage he paid and vague about the dose in the same
 * sentence.
 */
export type NumericFacts = Record<string, NumericFact>;

// =============================================================================
// LOG SCOPE (What context does a log apply to?)
// =============================================================================

export type LogApplyPolicy = 'broadcast' | 'ask' | 'ai_split';

export interface LogScope {
    // Primary Truth
    selectedPlotIds: string[];

    // Derived / Helper
    selectedCropIds: string[];

    // Mode
    mode: 'single' | 'multi'; // Derived from selectedPlotIds.length

    // Policy (How to apply a log to these plots)
    applyPolicy: LogApplyPolicy;
}

// =============================================================================
// CROP ACTIVITY EVENTS (The "Spine" of the ledger)
// =============================================================================

export interface CropActivityEvent {
    id: string;
    title: string; // Was taskName. Open-ended activity name (e.g. "Pruning", "Weeding")
    workTypes?: string[]; // Specific tasks inside this global holder (e.g. ["Pruning", "Weeding"])
    status?: 'completed' | 'partial' | 'pending' | 'gap_recorded';
    /**
     * PLR lane AI-PARSE-FIX: the server tagged this activity as work still to be done ("खुरपणी पण करायची आहे" - his own words are
     * future tense). It stays in the log with his words, but it is not work done: no "work done" row and no done-work task line.
     * Absent on every older parse (never coerced to false).
     */
    plannedOnly?: boolean;
    quantity?: number; // Was quantityCompleted
    unit?: string;
    notes?: string;
    areaCovered?: number;
    startTime?: string;
    endTime?: string;
    detectedCrop?: string;
    isCommonActivity?: boolean;
    tags?: string[];
    targetPlotName?: string; // For auto-bucketing

    // Harvest linkage (Phase 3)
    isHarvestActivity?: boolean;
    linkedHarvestSessionId?: string;
    harvestQuantity?: number;
    harvestUnit?: HarvestUnit;
    gradeEstimates?: {
        gradeId: string;
        estimatedPercentage: number;
    }[];

    // Transparency
    sourceText?: string;
    systemInterpretation?: string;

    // Per-Bucket Issue (Phase 22)
    issue?: BucketIssue;

    // Track B Wave-2 (B2.6) — continuity progress (optional, back-compat).
    // Reuses CropPhase (declared below in this module).
    progress?: { phase?: CropPhase; unitsDone?: number; unitsTotal?: number; unit?: string };  // §3.2f — continuity

    // W1.P2 — per-field provenance (how was this value determined?)
    provenance?: FieldProvenance;

    // ANTI-FABRICATION GUARDRAIL (spec: dfes-companion-2026-07-11) — false
    // means the backend could not verify this item's `sourceText` actually
    // appears in the voice transcript (see AiResponseNormalizer.cs). A
    // MISSING key (undefined) means verified — either the item predates this
    // field, is a manual entry, or survived a later normalization pass.
    // NEVER treat undefined as false. Frontend never mutates this flag.
    provenanceVerified?: boolean;
}

// =============================================================================
// IRRIGATION EVENTS
// =============================================================================

export interface IrrigationEvent {
    id: string;
    /**
     * wave-3.12, spec Ruling 5 — how sure the farmer was of each number on this row,
     * keyed by the sibling field it qualifies. A DIFFERENT axis from provenance (P8).
     */
    numbers?: NumericFacts;
    linkedActivityId?: string;
    method?: string; // lane F1: absent = not stated (a task-line rebuild never invents 'Drip')
    source?: string; // lane F1: absent = not stated (never 'Field')
    durationHours?: number;
    waterVolumeLitres?: number;
    notes?: string;
    detectedCrop?: string;
    motorId?: string;
    targetPlotName?: string;

    // Track B Wave-2 (B2.5) — water-role discriminator + weather-trim flag (all optional, back-compat)
    role?: 'spray-carrier' | 'irrigation' | 'fertigation';   // §3.2e — water-role discriminator
    weatherAdjusted?: boolean;                                // §3.2e — duration trimmed by weather (e.g. rain-cut)

    // Transparency
    sourceText?: string;
    systemInterpretation?: string;

    // Per-Bucket Issue (Phase 22)
    issue?: BucketIssue;

    // W1.P2 — per-field provenance (how was this value determined?)
    provenance?: FieldProvenance;

    // ANTI-FABRICATION GUARDRAIL (spec: dfes-companion-2026-07-11) — see
    // CropActivityEvent.provenanceVerified for the contract. Missing = verified.
    provenanceVerified?: boolean;
}

// =============================================================================
// LABOUR EVENTS
// =============================================================================
//
// LABOUR_PHASE2 Phase 3 — `AttributedOperator` and `LabourEvent` MOVED to
// `log.labour.types.ts` and re-exported here unchanged, so every existing
// `import { LabourEvent } from './log.types'` still resolves. This file stood
// at 799 of the 800-line cap `scripts/check-file-sizes.mjs` enforces, so the
// labour read-back could not add a field without tripping that gate. The block
// that moved is the one this phase extends; nothing else was touched.
export type { AttributedOperator, LabourEvent };

// =============================================================================
// INPUT EVENTS (Fertilizers, Pesticides, etc.)
// =============================================================================

// `fertigation` — see the InputMethodSchema note in AgriLogResponseSchema.ts.
// Kept in lockstep with that enum by the header invariant on that file.
export type InputMethod = 'Spray' | 'Drip' | 'Drenching' | 'Soil' | 'paste_manual' | 'fertigation';
export type InputReason = 'Preventive' | 'Disease' | 'Pest' | 'Growth' | 'Deficiency' | 'Seller Advice' | 'Other' | 'defoliation' | 'root_growth' | 'nutrient_correction' | 'fruit_sizing' | 'disease_control';

export interface InputMixItem {
    id: string;
    /**
     * wave-3.12, spec Ruling 5 — how sure the farmer was of each number on this row,
     * keyed by the sibling field it qualifies. A DIFFERENT axis from provenance (P8).
     */
    numbers?: NumericFacts;
    productName: string;
    dose?: number;
    unit?: string; // ml/L, g/L, kg/acre, etc. lane F1: absent = not stated (never 'unit')

    // B2.1 — dose split + npk grade (optional, back-compat; dose?: number kept as-is)
    basisQty?: number;     // §3.2a — the "per X" basis quantity (e.g. 5ml per 1 L → basisQty:1)
    basisUnit?: string;    // §3.2a — the basis unit (e.g. "L") → maps app_input_items.dose_basis_qty/unit
    npkGrade?: string;     // §3.2a — e.g. "19:19:19" → maps app_input_items.npk_grade

    // Linkage for specific product in a mix
    linkedExpenseId?: string;
    linkedExpenseItemId?: string;
    costSource?: 'MANUAL' | 'PROCUREMENT';

    // W1.P2 — per-field provenance (how was this value determined?)
    provenance?: FieldProvenance;
}

export interface InputEvent {
    id: string;
    /**
     * wave-3.12, spec Ruling 5 — how sure the farmer was of each number on this row,
     * keyed by the sibling field it qualifies. A DIFFERENT axis from provenance (P8).
     */
    numbers?: NumericFacts;
    linkedActivityId?: string;

    // Expense linkage (Phase 3 No-Duplicate Rule)
    linkedExpenseId?: string;        // Link to ProcurementExpense
    linkedExpenseItemId?: string;    // Specific line item if expense has multiple
    costSource?: 'MANUAL' | 'PROCUREMENT';

    // Delivery — lane F1: absent = not stated (a task-line rebuild never invents 'Spray')
    method?: InputMethod;
    carrierMedium?: 'water' | 'oil' | 'none';   // §3.2c — what the input is carried in

    // B2.2 — mix/pass grouping (§3.2b)
    mixId?: string;   // §3.2b — groups input rows sprayed together in one mix
    passId?: string;  // §3.2b — groups one spray pass (carrier de-dupe key)

    // Carrier
    carrierType?: 'Blower' | 'Tank' | 'Hours' | 'Pati' | 'Bag' | 'Liters';
    carrierCount?: number; // e.g., 2 Blowers, 3 Hours, 10 Pati
    carrierCapacity?: number; // Snapshot of capacity at time of log (e.g. 600L)
    computedWaterVolume?: number; // Liters (Backend computed or Front-end estimated)

    // Mix
    mix: InputMixItem[];

    // Context
    reason?: InputReason;
    recommendedBy?: string; // "Seller", "Consultant Name"

    // Costs
    cost?: number; // Total cost of materials (optional capture)
    notes?: string;
    detectedCrop?: string;

    // Legacy fields for backward compatibility
    type?: 'fertilizer' | 'pesticide' | 'fungicide' | 'bio' | 'other' | 'unknown';
    productName?: string;
    quantity?: number;
    unit?: string;
    targetPlotName?: string;

    // Transparency
    sourceText?: string;
    systemInterpretation?: string;

    // Per-Bucket Issue (Phase 22)
    issue?: BucketIssue;

    // W1.P2 — per-field provenance (how was this value determined?)
    provenance?: FieldProvenance;

    // ANTI-FABRICATION GUARDRAIL (spec: dfes-companion-2026-07-11) — see
    // CropActivityEvent.provenanceVerified for the contract. Missing = verified.
    provenanceVerified?: boolean;
}

// =============================================================================
// MACHINERY EVENTS
// =============================================================================

export interface MachineryEvent {
    id: string;
    /**
     * wave-3.12, spec Ruling 5 — how sure the farmer was of each number on this row,
     * keyed by the sibling field it qualifies. A DIFFERENT axis from provenance (P8).
     */
    numbers?: NumericFacts;
    linkedActivityId?: string;
    type: 'tractor' | 'tiller' | 'harvester' | 'drone' | 'sprayer' | 'unknown';
    ownership: 'owned' | 'rented' | 'unknown';
    hoursUsed?: number;
    rentalCost?: number;
    fuelCost?: number;
    targetPlotName?: string;
    notes?: string;

    // Track B Wave-2 (B2.10) — machinery detail (all net-new, optional, back-compat).
    implement?: string;                              // §3.2i e.g. "blower"
    // Audit 29 Nov (lanes L1 / L4a): the server's fuller word for the machine when `type` (the six kinds above) cannot say it
    // ("blower", "rotavator"). Read only to NAME a machine whose `type` has no name; missing on every older row (P11).
    machineKind?: string;
    nozzlesActive?: number;                          // §3.2i "10 guns"
    fanState?: 'on' | 'off' | 'unknown';             // §3.2i (server maps 'unknown' -> null)
    fuelType?: 'diesel' | 'petrol' | 'unknown';
    fuelQuantity?: number;                           // matches machinery_usages.fuel_quantity (numeric column)
    operationPerformed?: string;

    // Transparency
    sourceText?: string;
    systemInterpretation?: string;

    // Per-Bucket Issue (Phase 22)
    issue?: BucketIssue;

    // W1.P2 — per-field provenance (how was this value determined?)
    provenance?: FieldProvenance;

    // ANTI-FABRICATION GUARDRAIL (spec: dfes-companion-2026-07-11) — see
    // CropActivityEvent.provenanceVerified for the contract. Missing = verified.
    provenanceVerified?: boolean;
}

// =============================================================================
// EXPENSE EVENTS (Activity-linked expenses)
// =============================================================================

export interface ExpenseItem {
    id: string;
    name: string;
    qty?: number;
    unit?: string;
    unitPrice?: number;
    total?: number;
}

export interface ActivityExpenseEvent {
    id: string;
    /**
     * wave-3.12, spec Ruling 5 — how sure the farmer was of each number on this row,
     * keyed by the sibling field it qualifies. A DIFFERENT axis from provenance (P8).
     */
    numbers?: NumericFacts;
    reason: string;
    category?: string;
    vendor?: string;
    vendorPhone?: string;
    items: ExpenseItem[];
    totalAmount?: number;
    linkedActivityId?: string; // Link to specific activity
    observation?: string; // Optional: Links to a specific observation ID
    notes?: string;
    timestamp?: string;

    // Transparency
    sourceText?: string;
    systemInterpretation?: string;

    // W1.P2 — per-field provenance (how was this value determined?)
    provenance?: FieldProvenance;

    // ANTI-FABRICATION GUARDRAIL (spec: dfes-companion-2026-07-11) — see
    // CropActivityEvent.provenanceVerified for the contract. Missing = verified.
    provenanceVerified?: boolean;
}

export interface ResourceItem {
    id: string;
    text: string;
    type: 'NUTRITION' | 'SPRAY' | 'ACTIVITY' | 'IRRIGATION';
    rate?: string;
    unit?: string;
    usageCount?: number;
}

// =============================================================================
// OBSERVATIONS & NOTES (Facts - immutable)
// =============================================================================
//
// MOVED to `observation.types.ts` so this file clears the 800-line budget
// (`npm run check:file-sizes`). Re-exported immediately below, so this module
// still presents exactly the same surface it always did — nothing that
// imported these from here has to change.
export type * from './observation.types';
// ...and imported as well, because this file still USES two of them further
// down (`DailyLog.observations` / `.plannedTasks`). A re-export puts a name on
// the module surface; it does not put it in local scope.
import type { ObservationNote, PlannedTask } from './observation.types';

// =============================================================================
// DISTURBANCE EVENTS (Work Blockers)
// =============================================================================

export type DayOutcome = 'WORK_RECORDED' | 'DISTURBANCE_RECORDED' | 'NO_WORK_PLANNED' | 'IRRELEVANT_INPUT';
export type DisturbanceScope = 'FULL_DAY' | 'PARTIAL' | 'DELAYED';
export type LogSegment = 'crop_activity' | 'irrigation' | 'labour' | 'input' | 'machinery';

export interface DisturbanceEvent {
    scope: DisturbanceScope;
    group: string;
    reason: string;
    severity?: 'LOW' | 'MEDIUM' | 'HIGH';
    blockedSegments: LogSegment[];
    note?: string;
    weatherEventId?: string; // Link to Weather Spine

    // §3.2g — structured disturbance (Track B B2.7, all optional / back-compat)
    cause?: BucketIssueType;                                            // typed cause (reuses BucketIssueType enum)
    affectedScope?: 'event' | 'bucket' | 'whole_day';                  // finer than the 3-value scope
    impact?: string;                                                   // explicit impact (free-text)
    resolvedStatus?: 'ongoing' | 'resolved_same_day' | 'carried_over';

    // Transparency
    sourceText?: string;
    systemInterpretation?: string;
}

// =============================================================================
// BUCKET ISSUES (Per-activity issue tracking)
// =============================================================================

export type BucketIssueType = 'MACHINERY' | 'ELECTRICITY' | 'WEATHER' | 'WATER_SOURCE' | 'PEST' | 'DISEASE' | 'LABOR_SHORTAGE' | 'MATERIAL_SHORTAGE' | 'OTHER';
export type BucketIssueSeverity = 'LOW' | 'MEDIUM' | 'HIGH';

export interface BucketIssue {
    issueType: BucketIssueType;
    reason: string;
    note?: string;
    severity: BucketIssueSeverity;

    // Transparency
    sourceText?: string;
    systemInterpretation?: string;
}

// =============================================================================
// HARVEST TYPES (Inline for domain purity)
// =============================================================================

export interface HarvestUnit {
    type: 'WEIGHT' | 'COUNT' | 'CONTAINER';

    // For WEIGHT
    weightUnit?: 'KG' | 'QUINTAL' | 'TON';

    // For CONTAINER
    containerName?: string;             // "Crate", "Bag", "Carret"
    containerSizeKg?: number;           // 10kg crate, 50kg bag

    // For COUNT
    countUnit?: string;                 // "pieces", "bunches"
}

// =============================================================================
// LOG VERIFICATION (Trust Layer — DFES V2)
// =============================================================================

export type CropPhase = 'LAND_PREPARATION' | 'CROP_CYCLE';

/**
 * LogVerificationStatus — the 5-state DFES verification model.
 *
 * V2 states (DFES MVP):
 *   DRAFT → CONFIRMED → VERIFIED → DISPUTED → CORRECTION_PENDING
 *
 * V1 states (deprecated, kept for migration compatibility):
 *   PENDING, APPROVED, REJECTED, AUTO_APPROVED
 *
 * Migration mapping (V1 → V2):
 *   PENDING      → DRAFT
 *   AUTO_APPROVED → CONFIRMED
 *   APPROVED     → VERIFIED
 *   REJECTED     → DISPUTED
 */
export enum LogVerificationStatus {
    // ── V2 (DFES MVP) ──────────────────────────────────
    DRAFT = 'DRAFT',                         // AI-parsed or manually entered, not yet reviewed
    CONFIRMED = 'CONFIRMED',                 // Operator saved/confirmed (or auto-confirmed by high-confidence AI)
    VERIFIED = 'VERIFIED',                   // Owner confirmed "this matches"
    DISPUTED = 'DISPUTED',                   // Owner flagged an issue
    CORRECTION_PENDING = 'CORRECTION_PENDING', // Transient: correction in progress after dispute

    // ── V1 (deprecated — kept for stored data migration) ──
    /** @deprecated Use DRAFT instead. Will be removed after migration. */
    PENDING = 'PENDING',
    /** @deprecated Use VERIFIED instead. Will be removed after migration. */
    APPROVED = 'APPROVED',
    /** @deprecated Use DISPUTED instead. Will be removed after migration. */
    REJECTED = 'REJECTED',
    /** @deprecated Use CONFIRMED instead. Will be removed after migration. */
    AUTO_APPROVED = 'AUTO_APPROVED',
}

/**
 * Maps V1 status values to their V2 equivalents.
 * Used during schema migration (V1→V2) and runtime normalization.
 */
export function migrateVerificationStatus(status: LogVerificationStatus): LogVerificationStatus {
    switch (status) {
        case LogVerificationStatus.PENDING: return LogVerificationStatus.DRAFT;
        case LogVerificationStatus.AUTO_APPROVED: return LogVerificationStatus.CONFIRMED;
        case LogVerificationStatus.APPROVED: return LogVerificationStatus.VERIFIED;
        case LogVerificationStatus.REJECTED: return LogVerificationStatus.DISPUTED;
        // V2 values pass through unchanged
        case LogVerificationStatus.DRAFT:
        case LogVerificationStatus.CONFIRMED:
        case LogVerificationStatus.VERIFIED:
        case LogVerificationStatus.DISPUTED:
        case LogVerificationStatus.CORRECTION_PENDING:
            return status;
        default:
            return LogVerificationStatus.DRAFT;
    }
}

/**
 * Check if a status is a V1 (deprecated) value that needs migration.
 */
export function isV1Status(status: LogVerificationStatus): boolean {
    return status === LogVerificationStatus.PENDING
        || status === LogVerificationStatus.APPROVED
        || status === LogVerificationStatus.REJECTED
        || status === LogVerificationStatus.AUTO_APPROVED;
}

export interface LogMeta {
    createdAtISO: string;
    createdByOperatorId?: string; // Link to FarmOperator
    deviceId?: string;
    appVersion?: string;
    schemaVersion?: number; // 1 = V1, 2 = V2 (DFES)
    provenance?: LogProvenance;
    /**
     * LABOUR_PHASE2 B1c — the farm the farmer was working in when this record was
     * created; the only non-plot answer to "which farm is this log for". Written by
     * `stampCreationFarmId`, read by `logSyncMutationService` — rationale lives
     * there. Absent means "not recorded", and never licenses a guess (O-1, P4).
     */
    farmId?: string;
}

/**
 * VerificationRecord — DFES V2 replacement for LogVerification.
 * Tracks the full verification lifecycle with actor attribution and history.
 */
export interface VerificationRecord {
    status: LogVerificationStatus;
    required: boolean;
    confirmedByActorId?: string;
    confirmedAtISO?: string;
    verifiedByActorId?: string;
    verifiedAtISO?: string;
    disputedByActorId?: string;
    disputedAtISO?: string;
    disputeReason?: string;
    notes?: string;
    statusHistory?: VerificationTransition[];
}

/**
 * A single state transition in the verification lifecycle.
 */
export interface VerificationTransition {
    from: LogVerificationStatus;
    to: LogVerificationStatus;
    actorId: string;
    timestamp: string;
    reason?: string;
}

/**
 * @deprecated Use VerificationRecord instead. Kept for backward compatibility during migration.
 */
export interface LogVerification {
    status: LogVerificationStatus;
    required: boolean;
    verifiedByOperatorId?: string;
    verifiedAtISO?: string;
    notes?: string;
}

export interface LogDeletion {
    deletedAtISO: string;
    deletedByOperatorId: string;
    reason: string;
}

// TRANSCRIPT TIMELINE (UI display) — moved to ./log-timeline.types.ts for the
// 800-line cap; re-exported so consumers importing from log.types keep working.
export type { TranscriptSnapshot, LogTimelineEntry, DayTranscriptSummary } from './log-timeline.types';

// =============================================================================
// QUESTIONS FOR USER (AI clarification requests)
// =============================================================================

export interface QuestionForUser {
    id: string;
    type: 'LABOUR_SOURCE_CHECK' | 'CONTEXT_CHECK';
    target: 'LABOUR' | 'CONTEXT';
    text: string;
    options?: string[]; // For Context Check (e.g. ["Plot A", "Plot B"])
}

// UNDERSTANDING METER TYPES (W1.P3) — moved to ./vlog-score.types.ts for the
// 800-line cap; re-exported so the 34 consumers importing from log.types work.
export type { ProvenanceTag, ScoreContext, VlogScoreDimension, VlogScore } from './vlog-score.types';

// =============================================================================
// DAILY LOG (The Aggregate Root)
// =============================================================================

/** Which door captured a record — `create_daily_log.zod.ts` `captureScope` (B002). */
export type LogCaptureScope = 'labour';

/**
 * DailyLog - The immutable execution record for a single day.
 * This is the "truth" of what happened on the farm.
 */
/**
 * spec: dfes-input-truth-and-mix-check-2026-11-06 (lane IT4 Task 2; founders D-92 / D-95) - his हो / नाही / फोटो answer about ONE
 * product of a saved record (the item `inputs[inputEventId].mix[mixIndex]`). It rides on the log record as a non-indexed field
 * (Dexie is unchanged) and is an OVERLAY: it never changes the log's dose, quantity, product name or date (P7).
 *   - `isCheck` is the SERVER's word (the sender held the confirm-records authority); the phone never sends it. A row made on
 *     this phone and not yet pulled back carries `pending: true` and `isCheck: false` - the speaker's own answer.
 *   - `assertedByUserId` is who answered; his name is looked up where it is shown (never "तुम्ही").
 */
export interface InputIdentityAnswer {
    assertionId: string;
    inputEventId: string;
    mixIndex: number;
    verdict: 'confirmed' | 'rejected' | 'photo';
    /** A library product id; only on a `confirmed` answer. */
    catalogProductId?: string | null;
    /** The attachment (packet photo) of a `photo` answer; a pointer, the file may not be on the server yet. */
    attachmentId?: string | null;
    catalogVersion: string;
    assertedByUserId?: string | null;
    assertedAtUtc: string;
    isCheck: boolean;
    /** Made on this phone and not yet seen coming back from the server. */
    pending?: true;
}

export interface DailyLog extends DailyLogServerState {
    /**
     * spec: dfes-input-truth-and-mix-check-2026-11-06 (lane IT4 Task 2) - his answers about the products of this record, the
     * newest per product and speaker-or-check. Pulled from the server (`inputIdentityAssertions`) and added on this phone when he
     * answers. Non-indexed: the cache tables are unchanged. An overlay, never part of what he said (P7).
     */
    inputIdentities?: InputIdentityAnswer[];
    id: string;
    date: string;
    context: FarmContext;
    /**
     * task-0b (spec 2026-08-28-labour-v2-release-1) — widened from `DayOutcome`
     * (required) to `DayOutcome | null`. A LOCALLY-created log (LogFactory)
     * always supplies a concrete value, exactly as before. A log rebuilt from
     * `/sync/pull` (`logsReconciler.toDailyLog`) may now genuinely hold `null`
     * — the honest "he did not say" state the server itself carries
     * (`DailyLog.DayOutcome`, doctrine P4) — instead of the fabricated
     * `'WORK_RECORDED'` this field used to be hardcoded to on every pulled log.
     */
    dayOutcome: DayOutcome | null;
    phaseAtLogTime?: CropPhase;
    dayNumberAtLogTime?: number | null;
    weatherSnapshot?: WeatherSnapshot; // @deprecated - use weatherStamp
    weatherStamp?: WeatherStamp;       // The Spine (Required for new logs)
    cropActivities: CropActivityEvent[];
    irrigation: IrrigationEvent[];
    labour: LabourEvent[];
    inputs: InputEvent[];
    machinery: MachineryEvent[];
    activityExpenses?: ActivityExpenseEvent[];
    observations?: ObservationNote[];  // Capture net for unstructured content
    plannedTasks?: PlannedTask[];      // Future intent items
    disturbance?: DisturbanceEvent;

    // History & Audit (Fix-12)
    deletion?: LogDeletion; // If present, treated as deleted
    patches?: PatchEvent[]; // History of major edits

    // Trust Layer
    meta?: LogMeta;
    verification?: LogVerification;

    fullTranscript?: string; // Raw verbatim text for training data
    transcriptSnapshot?: TranscriptSnapshot; // For timeline display
    manualTotalCost?: number;
    financialSummary?: { // lane F1: absent = the server stated no totals (a clean-device pull) — never five zeros
        totalLabourCost: number;
        totalInputCost: number;
        totalMachineryCost: number;
        totalActivityExpenses?: number;
        grandTotal: number;
    };

    /** B002 — `'labour'` for a हजेरी-door save (server derives labour only); read at queue time, never pulled back. */
    captureScope?: LogCaptureScope;
    /** PLR-D10 I13 — saved straight from a voice parse, no review tap: the server keeps it unconfirmed. Rides the create; a pull keeps it. */
    autoSavedFromVoice?: boolean;
    /** PLR-D10 I27 — the server (archive) id of the recording this log was saved from; rides the create, a pull keeps it. */
    voiceClipId?: string;
    /** PLR-D10 L6b — he TYPED it to Sathi: no recording behind it ("लिहिलेलं"). Phone-only, never on the wire; a pull keeps it. */
    typedEntry?: boolean;

    /**
     * Understanding Meter score — stamped at save time (W1.P3.T1, task 1c).
     * Computed by scoreVlog and persisted silently for tuning.
     * Display is gated by FEATURE_FLAGS.understandingMeter (default OFF).
     * Rides the existing Dexie object blob — no schema version bump needed.
     */
    understanding?: VlogScore;
}

// =============================================================================
// AI RESPONSE TYPES
// =============================================================================

export type UnclearReason =
    | 'ambiguous_verb'           // Can't determine past vs future
    | 'unknown_vocabulary'       // Word not recognized
    | 'incomplete_sentence'      // Fragment
    | 'conflicting_markers'      // Past + Future mixed
    | 'no_actionable_content'    // Filler
    | 'audio_quality'            // Noise
    | 'mixed_languages'          // Code switching
    | 'unknown';                 // Fallback

export interface UnclearSegment {
    id: string;
    rawText: string;
    highlightRange?: number[]; // [start, end] indices in fullTranscript
    confidence: number;
    reason: UnclearReason;

    // Empathetic messaging
    userMessage: string;
    userMessageEn?: string;

    // Suggestions
    suggestedRephrase?: string;
}

export type ObservationNoteDraft = Partial<ObservationNote> & { textRaw: string };

export type UnclearSegmentDraft = Partial<UnclearSegment>;

export interface AgriLogResponse {
    summary: string;
    dayOutcome: DayOutcome;
    cropActivities: CropActivityEvent[];
    irrigation: IrrigationEvent[];
    labour: LabourEvent[];
    inputs: InputEvent[];
    machinery: MachineryEvent[];
    activityExpenses: ActivityExpenseEvent[];
    observations?: ObservationNoteDraft[];
    plannedTasks?: Array<{
        title: string;
        dueHint?: string | null;
        category: 'maintenance' | 'procurement' | 'coordination' | 'general';
        sourceText: string;
        systemInterpretation: string;
        // ANTI-FABRICATION GUARDRAIL (spec: dfes-companion-2026-07-11) — see
        // CropActivityEvent.provenanceVerified for the contract. Missing = verified.
        provenanceVerified?: boolean;
        // Audit 29 Nov, lane L4a - the server's tags on a planned item that is NOT a reminder (`core/domain/helpers/plannedTaskTags`):
        // his words say the work is already done, or the item is not in his words at all. Missing = an ordinary planned item (P11).
        saidAsDone?: boolean;
        taskWordsMissing?: boolean;
    }>;
    disturbance?: DisturbanceEvent;
    missingSegments: LogSegment[];
    confidence?: Record<string, number>;

    // Phase 7: Unclear Segment Handling
    unclearSegments?: UnclearSegmentDraft[];

    questionsForUser?: QuestionForUser[];
    fullTranscript?: string;

    // Transparency Support
    aiSourceSummary?: string;
    originalLogId?: string;

    // Global Voice Context Suggestion
    suggestedContext?: {
        cropId?: string;
        plotId?: string;
        reason?: string;
    };
}

// =============================================================================
// CONTEXT TYPES (Inline to avoid circular deps)
// =============================================================================

export interface SelectedCropContext {
    farmId?: string; // Phase 7 - needed for finance tracking
    cropId: string;
    cropName: string;
    selectedPlotIds: string[];
    selectedPlotNames: string[];
}

export interface FarmContext {
    selection: SelectedCropContext[];
}

