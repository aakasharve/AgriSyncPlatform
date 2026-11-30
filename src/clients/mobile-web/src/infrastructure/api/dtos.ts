// Sub-plan 04 Task 9: AgriSyncClient decomposition.
// All API DTOs live here. The slim AgriSyncClient.ts re-exports every
// named type so existing imports
// (`from '../../infrastructure/api/AgriSyncClient'`) continue to compile
// without any changes at call sites.

import type { HeldSignInFields } from '../storage/PendingDeviceCheckStore';
import type { VisibleBucketId } from '../../domain/ai/BucketId';
import type { CostCategoryId, CostCategoryRef } from '../../domain/finance/CostCategory';
// LABOUR_PHASE2 Phase 3 — see the LABOUR ENGAGEMENT DTOS section below.
import type { AttendanceMarkDto, AttributedOperatorDto, DayOutcomeDto, LabourEngagementDto } from './labourDtos';
import type { FarmAccessScopeDto } from './accessScopeDtos';
import type { PullAudienceFields, RecordAudienceFields } from './recordAudienceDtos';
import type { ScheduleSubscriptionDto } from './scheduleSubscriptionDtos';
import type { PlannedWorkDto } from './plannedWorkDtos';
export type { FarmAccessScopeDto } from './accessScopeDtos';

export type VerificationStatus =
    | 'draft'
    | 'confirmed'
    | 'verified'
    | 'disputed'
    | 'correction_pending';

export interface LoginRequest {
    phone: string;
    password: string;
    rememberDevice: boolean;
    deviceId: string;
    deviceName?: string;
    platform: 'web' | 'android' | 'unknown';
}

export interface AuthResponseDto extends HeldSignInFields { // + lane NP-1's two fields
    userId: string;
    accessToken: string;
    expiresAtUtc: string;
    /**
     * spec: secure-remembered-device-sessions-2026-06-24
     * Present ONLY on native (Android) responses when X-Client-Platform: android
     * is sent. Absent (undefined) on web responses — the server uses the
     * HttpOnly agrisync_refresh cookie instead.
     *
     * MUST be written to the Android Keystore via setNativeRefreshSession()
     * and NEVER written to localStorage. The check:storage-discipline gate
     * enforces this at CI time.
     */
    refreshToken?: string;
}

export interface SyncPushMutation {
    clientRequestId: string;
    clientCommandId?: string;
    mutationType: string;
    payload: unknown;
}

export interface SyncPushRequest {
    deviceId: string;
    mutations: SyncPushMutation[];
}

export interface SyncPushResult {
    clientRequestId: string;
    mutationType: string;
    status: 'applied' | 'duplicate' | 'failed';
    data?: unknown;
    errorCode?: string;
    errorMessage?: string;
}

export interface SyncPushResponse {
    serverTimeUtc: string;
    results: SyncPushResult[];
}

export interface FarmDto {
    id: string;
    name: string;
    ownerUserId: string;
    createdAtUtc: string;
    modifiedAtUtc: string;
}

export interface PlotDto {
    id: string;
    farmId: string;
    name: string;
    areaInAcres: number;
    createdAtUtc: string;
    modifiedAtUtc: string;
    /**
     * spec: plr-d10 lane GRP-1a - the owner's own name for a cluster of plots ("विहिरीजवळचे"), or none. Missing, null or blank all mean
     * "no group" (an older server never sends it). A group is ONLY this label: plots of one crop with the same trimmed name are the group.
     * It is never someone's access: Team access is a list of plot ids and does not follow a group.
     */
    groupName?: string | null;
}

export interface CropCycleDto {
    id: string;
    farmId: string;
    plotId: string;
    cropName: string;
    stage: string;
    startDate: string;
    endDate?: string;
    createdAtUtc: string;
    modifiedAtUtc: string;
}

export interface LocationDto {
    latitude: number;
    longitude: number;
    accuracyMeters: number;
    altitude?: number;
    capturedAtUtc: string;
    provider: string;
    permissionState: string;
}

export interface LogTaskDto {
    id: string;
    activityType: string;
    notes?: string;
    occurredAtUtc: string;
    executionStatus?: string;
    deviationReasonCode?: string | null;
    deviationNote?: string | null;
}

export interface VerificationEventDto {
    id: string;
    logId: string;
    status: string;
    verifiedByUserId: string;
    reason?: string;
    occurredAtUtc: string;
}

/**
 * LABOUR_PHASE2 A2b — what the farmer asserted about WHERE the work happened.
 *
 * The exact three strings `ssf.daily_logs.scope` stores, `ck_daily_logs_scope`
 * compares against, `DailyLogScope` (ShramSafal.Domain.Logs) names, and
 * `create_daily_log.zod.ts` accepts on the way UP. One vocabulary in both
 * directions, so a device sends and receives one contract rather than two.
 *
 * Always a JSON string on the wire, never an ordinal: the server projects it
 * as `string` precisely so that no serializer option can turn it into a number
 * (`DailyLogDto.cs:29-39`).
 */
export type DailyLogScope = 'Plot' | 'MultiPlot' | 'Farm';

// =============================================================================
// LABOUR ENGAGEMENT DTOS
// =============================================================================
//
// LABOUR_PHASE2 Phase 3 — `AttributedOperatorDto` and `LabourEngagementDto` live
// in `labourDtos.ts` and are re-exported here unchanged, so every
// `from './dtos'` import site is untouched. They were MOVED, not changed:
// adding them to this file put it over the 800-line cap
// `scripts/check-file-sizes.mjs` enforces in CI. `DailyLogDto` below references
// `LabourEngagementDto` directly, so it is imported at the top of this file as
// well as re-exported here. Labour V2 R1's `AttendanceMarkDto` and
// `DayOutcomeDto` followed the same path for the same reason.
export type { AttendanceMarkDto, AttributedOperatorDto, DayOutcomeDto, LabourEngagementDto };

export interface DailyLogDto extends RecordAudienceFields {
    id: string;
    farmId: string;
    /**
     * LABOUR_PHASE2 P2.3 — nullable because the server's record is
     * (`ShramSafal.Application/Contracts/Dtos/DailyLogDto.cs:19-20`, `Guid?`),
     * and it is nullable there because `ssf.daily_logs` can now record what the
     * farmer actually asserted: a `Farm`-scoped log has no plot and no crop
     * cycle. The alternative the server deliberately rejected —
     * `log.PlotId ?? Guid.Empty` — would put a fabricated plot on the wire and
     * from there into canonical client state (P4).
     *
     * This interface is a HAND-MAINTAINED twin of that C# record. Nothing
     * compiles the two against each other, so TypeScript will never surface the
     * drift on its own; it has to be widened deliberately. It is widened now,
     * BEFORE any client can produce a farm-scoped log (Phase 2b), so that every
     * reader that assumed a plot is corrected while it is still unreachable.
     *
     * `?: string | null` and not `?: string`, because the wire value for a null
     * `Guid?` is JSON `null`, not an absent key — same shape as
     * `LogTaskDto.deviationReasonCode` above.
     */
    plotId?: string | null;
    cropCycleId?: string | null;
    operatorUserId: string;
    logDate: string;
    idempotencyKey?: string;
    createdAtUtc: string;
    modifiedAtUtc: string;
    location?: LocationDto;
    lastVerificationStatus?: string;
    tasks: LogTaskDto[];
    verificationEvents: VerificationEventDto[];

    /**
     * LABOUR_PHASE2 A2b — the farmer's spatial assertion, read back.
     *
     * `ShramSafal.Application/Contracts/Dtos/DailyLogDto.cs:53-82` declares both
     * of these NON-nullable and always sends them. They are declared OPTIONAL
     * here for one reason only, and it is not laziness: this twin is
     * hand-maintained, so it describes what a *running* device may actually
     * receive, and a device can outlive the server build it talks to (web,
     * APK-with-bundled-assets and API all deploy separately, and a backend
     * rollback puts a new client in front of an old server). Declaring them
     * required would make `source.plotIds.map(...)` type-check and then throw a
     * TypeError inside the pull transaction, failing the reconcile of every
     * entity in the batch — not just logs.
     *
     * The consequence is a rule, enforced in `logsReconciler.toDailyLog`:
     * ABSENT means "the response made no statement about location" and must
     * never be read as "the empty set". Only a plot-set that is actually on the
     * wire — INCLUDING the empty one, which is exactly how a `Farm` log states
     * itself — is the farmer's assertion. Reading absence as empty would turn
     * every plot-scoped log from an older server into a farm-wide log; reading
     * empty as absence would ignore a genuine farm-wide correction.
     *
     * Invariants the server and a database CHECK both enforce, so readers may
     * rely on them when the fields ARE present:
     *   "Plot"      => plotIds.length === 1 && plotIds[0] === plotId && cropCycleId !== null
     *   "MultiPlot" => plotIds.length >= 2  && plotId === null && cropCycleId === null
     *   "Farm"      => plotIds.length === 0 && plotId === null && cropCycleId === null
     *
     * `plotIds` arrives in STORED order, not sorted — it is the order the
     * farmer's selection was recorded in, and reordering it would restate it.
     */
    scope?: DailyLogScope;
    plotIds?: string[];

    /**
     * LABOUR_PHASE2 Phase 3 — the labour engagements recorded against this log,
     * as CURRENT truth. Labour was written and never read back: a farmer
     * recorded 8 workers on Phone A and Phone B, freshly installed, saw the log
     * with no labour on it at all (founder decision B4).
     *
     * THREE STATES, THREE DIFFERENT STATEMENTS, NOT INTERCHANGEABLE:
     *   `undefined`/`null` — this response makes NO STATEMENT about labour.
     *                        Every endpoint that returns a `DailyLogDto` without
     *                        loading the engagements says exactly this: `POST
     *                        /logs`, verify, add-task. So does a server build
     *                        that predates Phase 3 — this twin is
     *                        hand-maintained, and a device outlives the server
     *                        build it talks to (web, APK and API deploy
     *                        separately, and a backend rollback puts a new
     *                        client in front of an old server).
     *   `[]`               — the server STATES this log has no labour.
     *   non-empty          — the engagements.
     *
     * The reconciler guard turns on precisely that distinction — "the response
     * CARRIED the field" (`Array.isArray`), never "the array came back
     * non-empty" — which is the same predicate `plotIds` already uses
     * (`logsReconciler.serverStatedContext`). Reading an absent field as an
     * empty one is what deleted a farmer's labour from his own device in Labour
     * V1; reading an empty one as absence would drop a genuine "there is no
     * labour here" statement. Both readings are wrong, in opposite directions.
     *
     * `?: … | null` and not `?: …`, because BOTH shapes are on the wire: the
     * C# member is `IReadOnlyList<LabourEngagementDto>? = null`, so a
     * non-projecting endpoint serialises JSON `null`, while an older server
     * omits the key entirely. Both mean "no statement" and both must be read
     * that way — same shape as `LogTaskDto.deviationReasonCode` above.
     */
    labour?: LabourEngagementDto[] | null;

    /** task-0b (spec 2026-08-28-labour-v2-release-1) — the farmer's OWN statement
     * about the day. Provenance + null-vs-undefined reading: `DayOutcomeDto`. */
    dayOutcome?: DayOutcomeDto | null;

    /**
     * spec: plr-d10 (lane F1) — the record's version on the server (`DailyLog.ContentVersion`).
     * Absent on an older server; a confirm sends it back so a changed record is seen first.
     */
    contentVersion?: number | null;

    /**
     * spec: plr-d10 (lane F1) — WHAT SATHI UNDERSTOOD, as stored: the current content row, its
     * document exactly as the phone sent it. Absent or `null` = this response states NO details
     * (any response but the pull, an older server, or a record the server holds only as task
     * lines) — never "the details are empty". `logsReconciler` draws that line.
     */
    content?: LogContentDto | null;

    /**
     * spec: plr-d10 (lane RF2 fix pass, review B002) — the door that saved this record (`daily_logs.capture_scope`):
     * `'labour'` for the हजेरी door, `null` for every other save. Absent on an older server (no statement).
     */
    captureScope?: string | null;
    /** lane MU-3 fix 1 (F3) — `true` = its words and voice are withheld by the money rule (D-66). */
    wordsWithheldForMoney?: boolean | null;
    /**
     * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (Part 03 B5) — until when the talk's OWN speaker (`operatorUserId`) may
     * change what he said in it: the server's clock at the create + 24 h (`DailyLog.EditableUntilUtc`), ISO UTC like `createdAtUtc`.
     * ABSENT when the record is not a voice talk (no window). It binds only the speaker; for everyone else it is information.
     */
    editableUntilUtc?: string | null;
}

/** spec: plr-d10 (lane F1) — one stored content row (`ShramSafal…LogContentDto`). */
export interface LogContentDto {
    version: number;
    schema: number;
    document: Record<string, unknown>;
    /** lane MU-3 fix 1 (F8) — `true` = sent without the amounts it states. */
    amountsWithheld?: boolean | null;
}

export interface CostEntryDto extends RecordAudienceFields {
    id: string;
    farmId: string;
    plotId?: string;
    cropCycleId?: string;
    // DATA_PRINCIPLE_SPINE 02.5 — wire-shape rename: free-text `category`
    // becomes a FK to ssf.cost_categories. Backend commit e2d5bcf renamed
    // the DTO field; mobile-web follows in the same bundle.
    categoryId: CostCategoryId;
    description: string;
    amount: number;
    currencyCode: string;
    entryDate: string;
    createdByUserId: string;
    createdAtUtc: string;
    modifiedAtUtc: string;
    location?: LocationDto;
    isCorrected: boolean;
    /**
     * Which way the money moved, as the farmer stated it.
     *
     * `?: … | null` and not `?: …`, because BOTH shapes are on the wire and
     * both mean the same thing: the C# member is `string? Direction = null`,
     * so a row with no stated direction serialises as JSON `null`, while a
     * server older than this field omits the key entirely. Same shape and same
     * reasoning as `DailyLogDto.labour` above.
     *
     * A reader must NOT resolve the absent case to `'Expense'`. Every cost
     * entry written before the column existed carries it, and the client used
     * to push income down the expense wire — so those rows include sales.
     * Turning "not stated" into "spent" one layer up is the defect this field
     * exists to end.
     */
    direction?: 'Expense' | 'Income' | null;
    /** How much of it. Absent/null = not stated. */
    qty?: number | null;
    /** The farmer's own unit word. Absent/null = not stated. */
    unit?: string | null;
    /** Price per unit as stated. Absent/null = not stated. */
    unitPrice?: number | null;
    /** Absent/null = not stated. */
    paymentMode?: 'Cash' | 'UPI' | 'Bank' | 'Credit' | null;
    /** Paid to / received from. Absent/null = not stated. */
    vendorName?: string | null;
    /**
     * Attachment ids the CLIENT stated at capture. `null`/absent = no
     * statement; `[]` = "none linked".
     *
     * NOT the authoritative photo linkage — the attachment list reads the
     * `attachments` table by `linkedEntityId`, and the two can legitimately
     * disagree when a receipt never finished uploading.
     */
    clientAttachmentIds?: string[] | null;
}

export interface FinanceCorrectionDto {
    id: string;
    costEntryId: string;
    originalAmount: number;
    correctedAmount: number;
    currencyCode: string;
    reason: string;
    correctedByUserId: string;
    correctedAtUtc: string;
    modifiedAtUtc: string;
}

export interface DayLedgerAllocationDto {
    id: string;
    plotId: string;
    allocatedAmount: number;
    currencyCode: string;
    allocatedAtUtc: string;
}

export interface DayLedgerDto {
    id: string;
    farmId: string;
    sourceCostEntryId: string;
    ledgerDate: string;
    allocationBasis: string;
    createdByUserId: string;
    createdAtUtc: string;
    modifiedAtUtc: string;
    allocations: DayLedgerAllocationDto[];
}

export interface PlannedTask {
    id: string;
    cropCycleId: string;
    plannedDate: string;
    taskType: string;
    description: string;
    status: string;
    createdAtUtc: string;
    modifiedAtUtc: string;
}

export interface SyncOperatorDto {
    userId: string;
    displayName: string;
    role: string;
}

export interface AttachmentDto {
    id: string;
    farmId: string;
    linkedEntityId: string;
    linkedEntityType: string;
    fileName: string;
    mimeType: string;
    status: string;
    localPath?: string | null;
    sizeBytes?: number | null;
    createdByUserId: string;
    createdAtUtc: string;
    modifiedAtUtc: string;
    uploadedAtUtc?: string | null;
    finalizedAtUtc?: string | null;
}

export interface CreateAttachmentRequest {
    farmId: string;
    linkedEntityId: string;
    linkedEntityType: string;
    fileName: string;
    mimeType: string;
    attachmentId?: string;
}

export interface CreateAttachmentResponse {
    attachment: AttachmentDto;
    uploadUrl: string;
}

export interface AttentionCardDto {
    cardId: string;
    farmId: string;
    farmName: string;
    plotId: string;
    plotName: string;
    cropCycleId?: string | null;
    stageName?: string | null;
    rank: string | number; // plr-d10 I14: C# enum ordinal on the wire (no string converter) — read via attentionWire.ts
    computedAtUtc: string;
    titleEn: string;
    titleMr: string;
    descriptionEn: string;
    descriptionMr: string;
    suggestedAction: string | number;
    suggestedActionLabelEn: string;
    suggestedActionLabelMr: string;
    overdueTaskCount?: number | null;
    latestHealthScore?: string | null;
    unresolvedDisputeCount?: number | null;
    /**
     * spec: dfes-input-truth-and-mix-check-2026-11-06 (lane IT2 Task 4, read by IT4 Task 4) - the id of the open compliance
     * signal that ranks this plot's card, and that signal's rule code. Additive: absent from an older server. No screen reads
     * them yet (lane IT5).
     */
    topSignalId?: string | null;
    topSignalRuleCode?: string | null;
}

/**
 * spec: dfes-input-truth-and-mix-check-2026-11-06 (lane IT2 Task 2, read by IT4 Task 2) - one answer about the identity of one
 * product of one saved record, as the pull sends it (`inputIdentityAssertions`). `isCheck` is the server's statement that the
 * sender held the confirm-records authority; false is the speaker's own answer (founder D-95).
 */
export interface InputIdentityAssertionDto {
    assertionId: string;
    farmId: string;
    plotId?: string | null;
    dailyLogId: string;
    inputEventId: string;
    mixIndex: number;
    spokenName: string;
    catalogProductId?: string | null;
    verdict: string;
    attachmentId?: string | null;
    catalogVersion: string;
    assertedByUserId: string;
    assertedAtUtc: string;
    isCheck: boolean;
}

export interface AttentionBoardDto {
    cards: AttentionCardDto[];
    scheduledWork?: unknown[] | null; // spec: plr-d10 (I22) — additive; each row read by `features/attention/scheduledWork.ts`
}

export interface SyncPullResponse extends PullAudienceFields {
    serverTimeUtc: string;
    nextCursorUtc: string;
    farms: FarmDto[];
    plots: PlotDto[];
    cropCycles: CropCycleDto[];
    dailyLogs: DailyLogDto[];
    attachments: AttachmentDto[];
    costEntries: CostEntryDto[];
    financeCorrections: FinanceCorrectionDto[];
    dayLedgers: DayLedgerDto[];
    priceConfigs: unknown[];
    plannedActivities: unknown[];
    auditEvents: unknown[];
    operators?: SyncOperatorDto[];
    scheduleTemplates?: unknown[];
    scheduleSubscriptions?: ScheduleSubscriptionDto[];
    /** spec: plr-d10 lane L8c-1 - the farm's tasks and reminders as this person may see them (additive, last; P11). */
    plannedWork?: PlannedWorkDto[];
    cropTypes?: unknown[];
    activityCategories?: string[];
    // DATA_PRINCIPLE_SPINE 02.5 — server now emits the full
    // CostCategoryRefDto rows (id + mr/hi/en labels) rather than a flat
    // string array, so the client can render Marathi-first labels
    // straight from the reference-data table without a fallback map.
    costCategories?: CostCategoryRef[];
    referenceDataVersionHash?: string;
    attentionBoard?: AttentionBoardDto | null;
    /**
     * spec: dfes-input-truth-and-mix-check-2026-11-06 (lane IT2) - his हो / नाही / फोटो answers about products, the newest of each
     * item, for the records this person may see. Additive and last (P11): absent from an older server = nothing to merge.
     */
    inputIdentityAssertions?: InputIdentityAssertionDto[];
    // Labour V2 R1 Task 3.5c — additive: absent from an older server = no-op.
    attendanceMarks?: AttendanceMarkDto[];
    // lane MU-3 (plan step 4a) — what this person may read on EACH farm this pull covers. Fix 1 (F9): a farm the
    // phone named (`farms=`) and may no longer read comes with an explicit status; only that is purged, never a
    // farm merely absent. Additive: absent from an older server = nothing is purged (the phone does not guess).
    accessScopes?: FarmAccessScopeDto[];
    // spec: plr-d10 lane RATE-1 part A (founder D-72) — each farm's OWN rate versions made since the cursor, as this person
    // may read them. Additive: absent from an older server = nothing to merge. Read by `farmRatesStore` (Zod per row).
    farmRates?: unknown[];
    // lane BILL-1 fix round 1 (M4) — true from a server that sends every bill with its version (`billVersionsMarker`).
    billVersions?: boolean;
    /**
     * spec: farmer-experiments-fis-2026-11-30 (Task P2; server Task S5) - every experiment this person may read, FULL on every pull, only for a phone
     * that asks with `experiments=1`. Absent (an older server, or not asked) = leave the stores as they are. Read row by row by `experimentRowsFromDto`.
     */
    experiments?: ExperimentSyncDto[];
    /** spec: farmer-experiments-fis-2026-11-30 (D-208) - the caller's start rule per farm, so `+ नवीन प्रयोग` can be shown or greyed offline. */
    experimentStart?: ExperimentStartDto[];
}

/** spec: farmer-experiments-fis-2026-11-30 (Task S5 interface) - one experiment as the pull sends it. Answers and the closing words are null when this reader may not read them. */
export interface ExperimentSyncDto {
    id: string;
    farmId: string;
    plotId: string;
    cropCycleId: string | null;
    status: string;
    ideaText: string;
    ideaMode: string;
    startKind: string;
    startDate: string | null;
    remindersOn: boolean;
    createdByUserId: string | null;
    createdAtUtc: string;
    close: { kind: string; outcome: string | null; byUserId: string | null; atUtc: string; conclusion: string | null } | null;
    versions: Array<{
        id: string; versionNo: number; protocol: unknown; changeNote: string | null; byUserId: string | null; atUtc: string;
        promptVersion: string | null; promptHash: string | null; model: string | null;
    }>;
    answers: Array<{ id: string; question?: unknown; answer: unknown; questionSource?: string | null; byUserId?: string | null; answeredAtUtc: string }> | null;
    observations: Array<{
        id: string; source: string; dailyLogId: string | null; planItemId?: string | null; dayNumber?: number; byUserId: string | null;
        recordedAtUtc: string; said: string; saidMode: string; outcome: string | null; reading: unknown | null; reviewedAtRecord: boolean;
        latestReview: { decision: string; outcome: string | null; byUserId: string | null; atUtc: string } | null;
    }>;
    logLinks: Array<{ id: string; dailyLogId: string; observationId?: string | null }>;
}

export interface ExperimentStartDto {
    farmId: string;
    mayStart: boolean;
}

export interface AiParseResponse {
    success?: boolean;
    parsedLog: Record<string, unknown>;
    confidence: number;
    fieldConfidences?: Record<string, { score: number; level: string; reason?: string; bucketId?: VisibleBucketId }>;
    suggestedAction?: string;
    modelUsed?: string;
    promptVersion?: string;
    providerUsed?: string;
    fallbackUsed?: boolean;
    latencyMs?: number;
    validationOutcome?: string;
    jobId?: string;
    // DATA_PRINCIPLE_SPINE sub-phase 01.5 — provenance fields surfaced in the
    // voice-parse response envelope. Mirror the backend Provenance VO.
    sourceAiJobId?: string;
    promptContentHash?: string;
    appVersion?: string;
    rawInputRef?: string | null;
}

// spec: data-principle-spine-2026-05-05/05.1
//
// Request and response shapes for POST /shramsafal/ai/cove-reverify. The
// backend gates the call behind the same PaidFeature.AiParse entitlement
// /ai/voice-parse uses, so failures arrive as the standard {error, message}
// shape with code "entitlement.*" or "ShramSafal.*" — the AgriSyncClient
// 401-refresh interceptor already handles those.
export interface CoVeReverifyRequest {
    farmId: string;
    transcript: string;
    // The structured parse we want verified. Posted as an object so the
    // client doesn't have to JSON.stringify; backend keeps the raw text
    // via JsonElement.GetRawText() and forwards to the handler verbatim.
    parsed: Record<string, unknown>;
    // Optional — when present, the backend stamps it on the AuditEvent's
    // SourceAiJobId so the verification row joins back to the source parse.
    sourceAiJobId?: string;
}

export interface CoVeReverifyResponse {
    verificationScore: number; // 0..1
    lowConfidence: boolean;
    demotionReason?: string | null;
}

export interface AiJobStatusResponse {
    id: string;
    status: string;
    operationType: string;
    createdAtUtc: string;
    completedAtUtc?: string;
    inputSpeechDurationMs?: number;
    inputRawDurationMs?: number;
    inputSessionMetadata?: unknown;
    attempts: Array<{
        attemptNumber: number;
        provider: string;
        isSuccess: boolean;
        failureClass: string;
        errorMessage?: string;
        latencyMs: number;
        confidenceScore?: number;
        estimatedCostUnits?: number;
        requestPayloadHash?: string;
        rawProviderResponse?: string;
        attemptedAtUtc: string;
    }>;
    result?: unknown;
}

export interface AiHealthResponse {
    module: string;
    statuses: Array<{
        provider: string;
        isHealthy: boolean;
    }>;
}

export interface AiProviderConfigResponse {
    id: string;
    defaultProvider: string;
    fallbackEnabled: boolean;
    isAiProcessingDisabled: boolean;
    maxRetries: number;
    circuitBreakerThreshold: number;
    circuitBreakerResetSeconds: number;
    voiceConfidenceThreshold: number;
    receiptConfidenceThreshold: number;
    voiceProvider?: string;
    receiptProvider?: string;
    pattiProvider?: string;
    resolvedVoiceProvider?: string;
    resolvedReceiptProvider?: string;
    resolvedPattiProvider?: string;
    geminiModelId?: string;
    geminiStructurerModelId?: string;
    geminiOcrModelId?: string;
    geminiVoiceFallbackModelId?: string;
    modifiedAtUtc: string;
    modifiedByUserId: string;
}

export interface AiDashboardResponse {
    config: AiProviderConfigResponse;
    sinceUtc: string;
    providerStats?: Record<string, { successCount: number; failureCount: number }>;
    successes: Record<string, number>;
    failures: Record<string, number>;
    recentJobs: Array<{
        id: string;
        operationType: string;
        status: string;
        createdAtUtc: string;
        completedAtUtc?: string;
        providers: string[];
    }>;
}

// --- Admin Ops Health ---
export interface OpsErrorEventDto {
    eventType: string;
    endpoint: string;
    statusCode?: number;
    latencyMs?: number;
    farmId?: string;
    occurredAtUtc: string;
}

export interface OpsFarmErrorDto {
    farmId: string;
    errorCount: number;
    syncErrors: number;
    logErrors: number;
    voiceErrors: number;
    lastErrorAt: string;
}

export interface AdminOpsHealthDto {
    voiceInvocations24h: number;
    voiceFailures24h: number;
    voiceFailureRatePct: number;
    voiceAvgLatencyMs: number;
    voiceP95LatencyMs: number;
    recentErrors: OpsErrorEventDto[];
    topSufferingFarms: OpsFarmErrorDto[];
    /** null = alert views not yet created (Ops Phase 2 not deployed) */
    apiErrorSpike: boolean | null;
    voiceDegraded: boolean | null;
    computedAtUtc: string;
}

// --- Schedule Surface Definitions ---
export interface CropScheduleTemplateDto {
    id: string;
    templateKey: string;
    cropKey: string;
    name: string;
    versionTag: string;
    isPublished: boolean;
    tasks: Array<{
        id: string;
        taskType: string;
        stage: string;
        dayOffsetFromCycleStart: number;
        toleranceDaysPlusMinus: number;
    }>;
}

// The schedule-subscription wire shape lives in ./scheduleSubscriptionDtos (lane L8b-2 moved it out to keep this file
// under the 800-line limit); re-exported so every existing import keeps working.
export type { ScheduleSubscriptionDto } from './scheduleSubscriptionDtos';
export type { PlannedWorkDto, PlannedWorkPlotDto, PlannedWorkAssigneeDto } from './plannedWorkDtos';

export interface AdoptScheduleRequest {
    farmId: string;
    scheduleTemplateId: string;
    subscriptionId?: string;
    clientCommandId?: string;
}

export interface MigrateScheduleRequest {
    farmId: string;
    newScheduleTemplateId: string;
    reason: string;
    reasonText?: string;
}

export interface AbandonScheduleRequest {
    farmId: string;
    reasonText?: string;
}

// --- Document Extraction Session ---

export interface ExtractionSessionDraftResponse {
    normalizedJson: unknown;
    overallConfidence: number;
    jobId?: string;
    providerUsed?: string;
    fallbackUsed?: boolean;
    warnings?: string[];
}

/** Response from POST /ai/document-sessions/receipt|patti */
export interface CreateExtractionSessionResponse {
    success: boolean;
    sessionId: string;
    status: string;
    draft: ExtractionSessionDraftResponse;
}

/** Response from GET /ai/document-sessions/{sessionId} */
export interface GetExtractionSessionResponse {
    sessionId: string;
    documentType: string;
    status: string;
    draftResult: unknown | null;
    draftConfidence: number;
    draftProvider: string | null;
    draftJobId: string | null;
    verifiedResult: unknown | null;
    verifiedConfidence: number | null;
    verificationProvider: string | null;
    verificationJobId: string | null;
    createdAtUtc: string;
    modifiedAtUtc: string;
}

export interface UpdateAiProviderConfigRequest {
    defaultProvider?: 'Sarvam' | 'Gemini';
    fallbackEnabled?: boolean;
    isAiProcessingDisabled?: boolean;
    maxRetries?: number;
    circuitBreakerThreshold?: number;
    circuitBreakerResetSeconds?: number;
    voiceConfidenceThreshold?: number;
    receiptConfidenceThreshold?: number;
    voiceProvider?: 'Sarvam' | 'Gemini' | null;
    receiptProvider?: 'Sarvam' | 'Gemini' | null;
    pattiProvider?: 'Sarvam' | 'Gemini' | null;
}

export interface AllowedTransitionsDto {
    currentStatus: string;
    allowedTransitions: Array<{
        targetStatus: string;
        requiredRole: string;
        description: string;
    }>;
}

// spec: data-principle-spine-2026-05-05/05.3
//
// Tenant DEK transport shapes. Backend issues a 256-bit AES-GCM key
// wrapped by a per-tenant KMS CMK; the client uses it to seal voice
// clips at rest (see infrastructure/security/voiceEnvelope.ts). The
// `dekBase64` field is plaintext key bytes — base64-encoded only as
// JSON transport — and the client must drop it from memory on logout.
//
// NOTE: 05.2 (backend) is being implemented in parallel; if its
// response/request field names differ, fix this file in a follow-up.
export interface TenantDekResponse {
    /** Opaque KMS-wrapped DEK identifier; echoes back via /resolve. */
    dekId: string;
    /** Base64 of the 32-byte raw AES-256 key. Never persist to disk. */
    dekBase64: string;
    /** ISO-8601 UTC instant after which the client should re-fetch. */
    expiresAtUtc: string;
}

export interface ResolveDekRequest {
    dekId: string;
    /** Farm whose owner account the key is unwrapped under; the server checks the caller is an Active member. */
    farmId: string;
}

export interface ResolveDekResponse {
    /** Base64 of the 32-byte raw AES-256 key. Never persist to disk. */
    dekBase64: string;
}

// Consent transport shapes live in ./consentDtos (plr-d10 I25 moved them out to keep this file
// under the 800-line limit); re-exported so every existing import keeps working.
export type {
    ConsentStateDto,
    UpdateConsentRequest,
    ImprovementPermissionDto,
    SetImprovementPermissionRequest,
} from './consentDtos';
