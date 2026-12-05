/**
 * DexieDatabase — DFES V2 Storage Layer
 *
 * IndexedDB-backed database using Dexie.js.
 * 9 tables: logs, outbox, mutationQueue, auditEvents, syncCursors, appMeta,
 * referenceData, attachments, uploadQueue.
 *
 * Replaces localStorage for:
 * - Larger storage capacity (no 5MB limit)
 * - Indexed queries (by date, status, operator)
 * - Transactional writes (atomic log + outbox + audit)
 *
 * @module infrastructure/storage/DexieDatabase
 */

import Dexie, { type Table } from 'dexie';
import type { AuditEvent } from './AuditLogRepository';
import type { CorrectionEvent } from '../../domain/ai/contracts/CorrectionEvent';
import type { ScheduleSubscriptionRow } from './scheduleSubscriptionRow';
import type { PlannedWorkRow } from './plannedWorkRow';
import type { SchedulePictureRow } from './schedulePictureRow';
import type { OwnScheduleItemRevisionRow, OwnScheduleItemRow } from './ownScheduleItemRow';
import { applyV1 } from './dexie/versions/v1';
import { applyV2 } from './dexie/versions/v2';
import { applyV3 } from './dexie/versions/v3';
import { applyV4 } from './dexie/versions/v4';
import { applyV5 } from './dexie/versions/v5';
import { applyV6 } from './dexie/versions/v6';
import { applyV7 } from './dexie/versions/v7';
import { applyV8 } from './dexie/versions/v8';
import { applyV9 } from './dexie/versions/v9';
import { applyV10 } from './dexie/versions/v10';
import { applyV11 } from './dexie/versions/v11';
import { applyV12 } from './dexie/versions/v12';
import { applyV13 } from './dexie/versions/v13';
import { applyV14 } from './dexie/versions/v14';
import { applyV15 } from './dexie/versions/v15';
import { applyV16 } from './dexie/versions/v16';
import { applyV17 } from './dexie/versions/v17';
import { applyV18 } from './dexie/versions/v18';
import { applyV19 } from './dexie/versions/v19';
import { applyV20 } from './dexie/versions/v20';
import { applyV21 } from './dexie/versions/v21';
import { applyV22 } from './dexie/versions/v22';
import { applyV23 } from './dexie/versions/v23';
import { applyV24 } from './dexie/versions/v24';
import { applyV25 } from './dexie/versions/v25';
import { applyV26 } from './dexie/versions/v26';
import { applyV27 } from './dexie/versions/v27';
import { applyV28 } from './dexie/versions/v28';
import { applyV29 } from './dexie/versions/v29';
import { applyV30 } from './dexie/versions/v30';
import { applyV31 } from './dexie/versions/v31';
import { applyV32 } from './dexie/versions/v32';
import { applyV33 } from './dexie/versions/v33';
import { applyV34 } from './dexie/versions/v34';
import { applyV35 } from './dexie/versions/v35';
import type {
    ExperimentAnswerRow, ExperimentLogLinkRow, ExperimentObservationRow, ExperimentReadingRow, ExperimentReviewRow, ExperimentRow, ExperimentVersionRow,
    FisDraftRow, FisPendingAiRow,
} from './experimentRows';
import type { FarmMachineRow, FarmPowerTimesRow, FarmWaterSourceRow, PlotWaterRow } from './farmSetupRow';
import type { ScheduleDayCardsRow } from './scheduleDayCardsRow';
import { LEGACY_DATABASE_NAME } from './userDatabaseName';
import { getActiveDatabaseName, clearResolvedDatabaseName } from './activeDatabaseName';
import { recoverLegacyOwnershipClaim, settleOwnershipClaims } from './databaseOwnership';
// Record/interface/type declarations extracted to ./DexieDatabase.types (mobile-web
// 800-line file-size cap). Pure type move — no behavior change. Re-exported below so
// existing `import { X } from '.../DexieDatabase'` call sites keep working unchanged.
import type {
    OutboxEvent,
    MutationQueueItem,
    AttachmentRecord,
    UploadQueueItem,
    PendingAiJobRecord,
    VoiceClipCacheRecord,
    SyncCursor,
    AppMetaEntry,
    ReferenceDataKey,
    ReferenceDataRecord,
    DayLedgerCacheRecord,
    PlannedTaskCacheRecord,
    FarmCacheRecord,
    PlotCacheRecord,
    FarmBoundaryCacheRecord,
    PlotAreaCacheRecord,
    CropCycleCacheRecord,
    CostEntryCacheRecord,
    FinanceCorrectionCacheRecord,
    AttendanceMarkCacheRecord,
    AttentionCardCacheRecord,
    DexieLogRecord,
    DexieComplianceSignal,
    DexieTestProtocol,
    DexieTestInstance,
    DexieTestRecommendation,
    DexieJobCard,
    DexieWorkerProfile,
    CropRow,
    ProfileRow,
    UiPrefRow,
    AnalyticsOutboxRow,
} from './DexieDatabase.types';

export type * from './DexieDatabase.types';

/**
 * dfes-companion-2026-07-11 (Phase 4) — durable voice captures that could not
 * be structured at record time (transcript-only / audio-only ladder levels).
 * Client-side ONLY (IndexedDB); never a Postgres `ssf` table.
 */
export interface PendingInterpretationDexieRow {
    captureId: string;
    farmId: string;
    createdAtUtc: number;
    status: 'pending' | 'interpreting' | 'resolved' | 'failed';
    ladderLevel: 'transcript-only' | 'audio-only';
    transcript: string | null;
    audioBase64: string | null;
    audioMimeType: string | null;
    logScopeJson: string;
    recordedAtUtc: string;
    attempts: number;
    lastAttemptAtUtc: number | null;
}

// =============================================================================
// SCHEMA VERSION CONSTANTS
// =============================================================================

/** Current Dexie schema version — bump this when adding version(N).stores(). */
export const DATABASE_VERSION = 35; // spec: plr-d10 D-205 — v35 adds the multi-entry voiceClips.plotIds index (index only); see versions/v35.ts. v34: spec farmer-experiments-fis-2026-11-30 (Task P1) — adds the nine stores of शेतीतील प्रयोग (seven server-cache stores: experiments, experimentVersions, experimentAnswers, experimentObservations, experimentReadings, experimentReviews, experimentLogLinks; two phone-owned: fisPendingAi, fisDrafts); see versions/v34.ts. v33: repair D-9 — adds the farmWaterSources, farmMachines, farmPowerTimes and plotWater stores (the farm's setup as the server holds it: server cache); see versions/v33.ts. v32: schedule mechanism slice 8 — adds the scheduleDayCards store (the day-card detail of a schedule version: a disposable server cache); see versions/v32.ts. v31: schedule mechanism slice 5 — adds the plannedWork.ownItemId index (plans made from an own work); see versions/v31.ts. v30: schedule mechanism slice 3 — adds the ownScheduleItems and ownScheduleItemRevisions stores (a plot-season's own schedule while it is built: server cache); see versions/v30.ts. v29: lane SCH-ID-P — adds the schedulePictures store (the pictures of schedule makers); see versions/v29.ts. v28: lane L8c-1 — adds the plannedWork store (the farm's tasks and reminders; v27 is L8b-2's scheduleSubscriptions); see versions/v27.ts. v26 (lane IT1c Task 4) added the inputLibrary store (the offline copy of the server's published product library); see versions/v26.ts. v25 added attendanceMarks (Labour V2 R1 Task 3.5c). 23 is RESERVED for feat/dfes-companion — see versions/v24.ts.
/**
 * CEI Phase 1 schema version (now active — applied by Task 5.1.1).
 *
 * §P0.7 review N2 — `tests/storage/migrationService.test.ts` used to 'reserve'
 * this number with a pair of compile-time assertions. It was deleted: the
 * directory is in neither `tsconfig.include` (`["src"]`) nor the vitest
 * include, so nothing loaded the file and no assertion in it could ever fail —
 * one of them had been wrong since v7 and never said so. This declaration is
 * the reservation. `dexie/__tests__/dexieVersionIntegrity.test.ts` owns the
 * assertions, in a file that runs.
 */
export const CEI_PHASE1_SCHEMA_VERSION = 7;
/** CEI Phase 2 schema version — adds test stack (protocols/instances/recs). */
export const CEI_PHASE2_SCHEMA_VERSION = 8;
/** CEI Phase 3 schema version — adds compliance signals store (§4.6). RESERVED. */
export const CEI_PHASE3_SCHEMA_VERSION = 9;
/** CEI Phase 4 schema version — job cards + worker profiles (stores added in Task 6.1.1). RESERVED. */
export const CEI_PHASE4_SCHEMA_VERSION = 10;
/** Farm geography schema version — ownerAccount scoped cache tables. */
export const FARM_GEOGRAPHY_SCHEMA_VERSION = 11;
/** AI voice journal schema version — local 30-day processing clips only. */
export const AI_VOICE_JOURNAL_SCHEMA_VERSION = 12;
/** AI correction event schema version — per-bucket correction-rate signal. */
export const AI_CORRECTION_EVENTS_SCHEMA_VERSION = 13;
/** Sub-plan 04 Task 2 — crops + farmerProfile + uiPrefs unification (away from localStorage). */
export const SUBPLAN_04_FRONTEND_STORAGE_SCHEMA_VERSION = 14;
/** DWC v2 §2.6 — analytics outbox store for closure-loop telemetry. */
export const DWC_TELEMETRY_OUTBOX_SCHEMA_VERSION = 15;
/** DATA_PRINCIPLE_SPINE sub-phase 01.6 — pre_spine provenance backfill on existing logs. */
export const DATA_PRINCIPLE_SPINE_PROVENANCE_SCHEMA_VERSION = 16;
/** DATA_PRINCIPLE_SPINE sub-phase 02.7 — offline cost-entry rows migrate `category` → canonical `categoryId`. */
export const DATA_PRINCIPLE_SPINE_COST_CATEGORY_SCHEMA_VERSION = 17;
/** DATA_PRINCIPLE_SPINE sub-phase 05.3 — voice clip envelope encryption (WebCrypto AES-GCM); voiceClips row gains ciphertext/iv/wrappedDekId. */
export const DATA_PRINCIPLE_SPINE_VOICE_ENVELOPE_SCHEMA_VERSION = 18;
/** DATA_PRINCIPLE_SPINE sub-phase 06.5 — voiceClips row gains consentTokenKid (HS256 `kid` claim) for consent-audit pinning. */
export const DATA_PRINCIPLE_SPINE_CONSENT_TOKEN_KID_SCHEMA_VERSION = 19;
/** DATA_PRINCIPLE_SPINE sub-phase 10.6 (OQ-9) — `pii_redaction` correction-event type registered (TS union extension; pure-additive schema bump). */
export const DATA_PRINCIPLE_SPINE_PII_REDACTION_EVENT_SCHEMA_VERSION = 20;
/** voice-diary-e2e-2026-05-17 (D.17) — voiceClips row gains `s3RetainedKey` index for cross-reference into the retained S3 tier. */
export const VOICE_DIARY_RETAINED_KEY_SCHEMA_VERSION = 21;
/**
 * §P0.4 — correction events stop carrying verbatim speech; v24 strips it from
 * rows already on the handset.
 *
 * 24, not 23: `feat/dfes-companion` owns 23 and ships first. Dexie only runs an
 * upgrade for versions ABOVE the one on the device, so re-using 23 would have
 * meant the strip never executed on any handset that took DFES first — a
 * privacy fix that looks shipped and is not. Full reasoning in
 * `dexie/versions/v24.ts`.
 */
export const CORRECTION_EVENT_TRANSCRIPT_STRIPPED_SCHEMA_VERSION = 24;

// =============================================================================
// DATABASE CLASS
// =============================================================================

export class AgriLogDatabase extends Dexie {
    logs!: Table<DexieLogRecord, string>;
    outbox!: Table<OutboxEvent, number>;
    mutationQueue!: Table<MutationQueueItem, number>;
    attachments!: Table<AttachmentRecord, string>;
    uploadQueue!: Table<UploadQueueItem, number>;
    pendingAiJobs!: Table<PendingAiJobRecord, number>;
    voiceClips!: Table<VoiceClipCacheRecord, string>;
    aiCorrectionEvents!: Table<CorrectionEvent, string>;
    auditEvents!: Table<AuditEvent, string>;
    syncCursors!: Table<SyncCursor, string>;
    appMeta!: Table<AppMetaEntry, string>;
    referenceData!: Table<ReferenceDataRecord, ReferenceDataKey>;
    dayLedgers!: Table<DayLedgerCacheRecord, string>;
    plannedTasks!: Table<PlannedTaskCacheRecord, string>;

    farms!: Table<FarmCacheRecord, string>;
    plots!: Table<PlotCacheRecord, string>;
    farmBoundaries!: Table<FarmBoundaryCacheRecord, string>;
    plotAreas!: Table<PlotAreaCacheRecord, string>;
    cropCycles!: Table<CropCycleCacheRecord, string>;
    costEntries!: Table<CostEntryCacheRecord, string>;
    financeCorrections!: Table<FinanceCorrectionCacheRecord, string>;

    /** Labour V2 R1 Task 3.5c — server-acknowledged attendance marks (pull carriage). */
    attendanceMarks!: Table<AttendanceMarkCacheRecord, string>;

    /** CEI Phase 1 — server-computed attention cards */
    attentionCards!: Table<AttentionCardCacheRecord, string>;

    /** CEI Phase 2 §4.5 — test stack */
    testProtocols!: Table<DexieTestProtocol, string>;
    testInstances!: Table<DexieTestInstance, string>;
    testRecommendations!: Table<DexieTestRecommendation, string>;

    /** CEI Phase 3 §4.6 — compliance signals */
    complianceSignals!: Table<DexieComplianceSignal, string>;

    /** CEI Phase 4 §4.8 — job cards */
    jobCards!: Table<DexieJobCard, string>;
    /** CEI Phase 4 §4.8 — worker profile cache */
    workerProfiles!: Table<DexieWorkerProfile, string>;

    /** Sub-plan 04 Task 2 — crops as Dexie rows (away from localStorage). */
    crops!: Table<CropRow, string>;
    /** Sub-plan 04 Task 2 — farmer profile singleton (away from localStorage). */
    farmerProfile!: Table<ProfileRow, 'self'>;
    /** Sub-plan 04 Task 2 — misc UI preferences key-value store. */
    uiPrefs!: Table<UiPrefRow, string>;

    /** DWC v2 §2.6 — analytics outbox; drained by `AnalyticsEventBus`. */
    analyticsOutbox!: Table<AnalyticsOutboxRow, number>;

    /** spec: lane L8b-2 (v27) — each plot's chosen schedule: the server's rows, and this phone's choices not yet answered. */
    scheduleSubscriptions!: Table<ScheduleSubscriptionRow, string>;

    /** spec: lane L8c-1 (v28) — the farm's tasks and reminders as this person may see them (server rows; unanswered changes are in the queue). */
    plannedWork!: Table<PlannedWorkRow, string>;

    /** spec: lane SCH-ID-P (v29) — the pictures of schedule makers this phone holds (a person's photo, a schedule's picture, an institution's logo), keyed by the server's picture id. */
    schedulePictures!: Table<SchedulePictureRow, string>;

    /** spec: schedule mechanism slice 3 (v30) — a plot-season's own schedule while it is built: the works as the server holds them (server cache, P10). */
    ownScheduleItems!: Table<OwnScheduleItemRow, string>;
    /** spec: schedule mechanism slice 8 - the day-card detail of a schedule version: a disposable server cache (P10). */
    scheduleDayCards!: Table<ScheduleDayCardsRow, string>;
    /** spec: schedule mechanism slice 3 (v30) — every save and removal of those works, as the server keeps them (append-only on the server). */
    ownScheduleItemRevisions!: Table<OwnScheduleItemRevisionRow, string>;

    /** spec: repair D-9 (v33) — the farm's setup as the server holds it (server cache, P10; unanswered changes are in the queue). */
    farmWaterSources!: Table<FarmWaterSourceRow, string>;
    farmMachines!: Table<FarmMachineRow, string>;
    /** One row per farm the server SENT (its timetable or null): the row itself says "this farm was sent". */
    farmPowerTimes!: Table<FarmPowerTimesRow, string>;
    plotWater!: Table<PlotWaterRow, string>;

    /** spec: farmer-experiments-fis-2026-11-30 (v34) — the experiments as the server holds them (server cache, P10; replaced whole on a pull carrying `experiments`). */
    experiments!: Table<ExperimentRow, string>;
    experimentVersions!: Table<ExperimentVersionRow, string>;
    experimentAnswers!: Table<ExperimentAnswerRow, string>;
    experimentObservations!: Table<ExperimentObservationRow, string>;
    experimentReadings!: Table<ExperimentReadingRow, string>;
    experimentReviews!: Table<ExperimentReviewRow, string>;
    experimentLogLinks!: Table<ExperimentLogLinkRow, string>;
    /** Phone-owned (v34): work waiting for Sathi, and the creation deck in progress. */
    fisPendingAi!: Table<FisPendingAiRow, number>;
    fisDrafts!: Table<FisDraftRow, string>;

    /**
     * dfes-companion-2026-07-11 (Phase 4) — durable voice captures pending AI
     * interpretation. The STORE is created by `applyV23`, which this branch
     * already declares (see the constructor's note on why dropping v23 deletes
     * this store on a DFES device). This declaration only makes it visible to
     * TypeScript — it is not a schema change and needs no version bump.
     */
    pendingInterpretations!: Table<PendingInterpretationDexieRow, string>;

    /**
     * @param databaseName Which IndexedDB database to open. Defaults to the one
     * every install already has; `userDatabaseName.ts` decides the rest. The
     * SCHEMA is identical either way — a per-farmer database is these same v24
     * stores under another name, which is why this needed no version bump.
     * It also means every upgrade callback runs ONCE PER FARMER DATABASE on a
     * shared device, so each one must be idempotent per database.
     */
    constructor(databaseName: string = LEGACY_DATABASE_NAME) {
        super(databaseName);

        // Schema versions are declared in dexie/versions/v{N}.ts. Each applyVN
        // call performs `this.version(N).stores({...})` (and any `.upgrade()`
        // chain). Order matters — Dexie applies migrations sequentially.
        applyV1(this);
        applyV2(this);
        applyV3(this);
        applyV4(this);
        applyV5(this);
        applyV6(this);
        applyV7(this);
        applyV8(this);
        applyV9(this);
        applyV10(this);
        applyV11(this);
        applyV12(this);
        applyV13(this);
        applyV14(this);
        applyV15(this);
        applyV16(this);
        applyV17(this);
        applyV18(this);
        applyV19(this);
        applyV20(this);
        applyV21(this);
        applyV22(this);
        // §P0.7 review C1 — THIS BRANCH MUST DECLARE v23 EVEN THOUGH IT DID NOT
        // WRITE IT, and the file is `feat/dfes-companion`'s, byte-identical.
        //
        // Dexie's schema is the UNION of the versions the running build
        // DECLARES, and `deleteRemovedTables` drops any object store the union
        // does not contain. A gap is not inert: with v23 missing from this
        // chain, opening a handset that took DFES first upgraded it to 24 and
        // SILENTLY DELETED `pendingInterpretations` and every row in it —
        // measured, verno 24, `InvalidTableError`, no error raised, upgrade
        // reported success.
        //
        // Carrying the declaration is what keeps that store alive; it is not
        // optional and it is not tidy-up-able. On a device that has never seen
        // DFES it creates one empty store this branch never touches, which
        // costs nothing. Kept BYTE-IDENTICAL to the other branch so the merge is
        // a no-op and any divergence there surfaces as a real conflict.
        applyV23(this);
        applyV24(this);
        applyV25(this);
        applyV26(this);
        applyV27(this);
        applyV28(this);
        applyV29(this);
        applyV30(this);
        applyV31(this);
        applyV32(this);
        applyV33(this);
        applyV34(this);
        applyV35(this);
    }
}

// =============================================================================
// SINGLETON — one open handle, on the database the active farmer owns
// =============================================================================

let dbInstance: AgriLogDatabase | null = null;

/**
 * Get the singleton database instance.
 * Creates it on first call, and re-opens on the new database after a switch of
 * farmer — closing the handle it is leaving, never emptying it.
 */
export function getDatabase(): AgriLogDatabase {
    const databaseName = getActiveDatabaseName();
    if (!dbInstance || dbInstance.name !== databaseName) {
        dbInstance?.close();
        dbInstance = new AgriLogDatabase(databaseName);
    }
    return dbInstance;
}

/**
 * Drop everything held in memory and re-derive routing from durable state.
 *
 * P0.1: durable state now includes the ownership claim INSIDE `AgriLogDB`, so
 * this reads it back and repairs the localStorage mirror before anybody is
 * routed anywhere — the step that makes a cleared `localStorage` survivable.
 * The in-flight claim settles BEFORE the handle closes, because closing a Dexie
 * handle aborts its transactions and would discard the claim just written.
 *
 * @internal
 */
export async function resetDatabase(): Promise<void> {
    await settleOwnershipClaims();
    dbInstance?.close();
    dbInstance = null;
    clearResolvedDatabaseName();
    await recoverLegacyOwnershipClaim();
}
