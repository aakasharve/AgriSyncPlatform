import type { DayOutcome, LogCaptureScope } from '../../../domain/types/log.types';
import type { LogContentPayloadType as LogContentPayload } from '../../../../../../../sync-contract/schemas/payloads/_log_content.zod';
import { mutationQueue } from '../../../infrastructure/sync/MutationQueue';
import { SyncMutationName } from '../../../infrastructure/sync/SyncMutationCatalog';

export interface LocationPayload {
     latitude: number;
     longitude: number;
     accuracyMeters: number;
     altitude?: number;
     capturedAtUtc: string;
     provider: string;
     permissionState: string;
}

export interface WeatherStampPayload {
     plotId?: string;
     timestampLocal: string;
     timestampProvider: string;
     provider: string;
     tempC: number;
     humidity: number;
     windKph: number;
     precipMm: number;
     cloudCoverPct: number;
     conditionText: string;
     iconCode: string;
     rainProbNext6h: number;
     windGustKph?: number;
     soilMoistureVolumetric0To10?: number;
     uvIndex?: number;
     alerts?: string[];
}

export interface LabourItemPayload {
     labourAssignmentId: string; // client-minted, stable across replay (A9)
     engagementType: string; // mapped server-side via LabourAssignmentFactory.MapLabourEngagement
     maleCount?: number;
     femaleCount?: number;
     workerCount?: number;
     wagePerPerson?: number;
     contractUnit?: string;
     contractQuantity?: number;
     totalCost?: number;
     linkedActivityId?: string;
     shift?: string;
     task?: string;
     notes?: string;
     // Present => the server records Explicit; absent => the server applies
     // its own default and records Assumed. Never invent a value here just
     // to fill the field — omitting it is the correct way to say "not stated".
     durationHours?: number;
     // spec: 2026-08-25-prod-cutover-waves — the names the farmer gave for this
     // crew, as stated. IDENTITY, never a headcount (P7): `workerCount` above is
     // the only count and nothing derives it from this list. Sent only when the
     // farmer named someone; trimmed, blanks shed and clamped to the contract's
     // bounds BEFORE enqueue (`buildLabourPayloads`), because a payload the zod
     // schema refuses throws at `MutationQueue.enqueue` and costs the whole day.
     workerNames?: string[];
     // Repair FIX-1 item 8 — "कोणामार्फत?": the field operator (of this farm) THROUGH WHOM this crew came, as the
     // farmer chose it on a new entry (create_daily_log.zod.ts:92 `engagedThroughFieldOperatorId`, kept by the server
     // on a new log: CreateDailyLogHandler.cs:654-661, :718). Absent = nobody said; never guessed.
     engagedThroughFieldOperatorId?: string;
     // Register S6 (audit 29 Nov D6 + D7) — what the row STATED, each only when held (`labourPayloads.ts`): his phrase
     // (clamped to LABOUR_SOURCE_TEXT_MAX), the server's check mark, the gender word, and a rate with what it is per.
     // The rate is NEVER folded into `wagePerPerson`. RELEASE GATE: server first (an older server refuses the keys).
     sourceText?: string;
     provenanceVerified?: boolean;
     gender?: string;
     rate?: number;
     rateBasis?: string;
}

/**
 * LABOUR_PHASE2 A1 — what the farmer asserts about WHERE the work happened.
 *
 * The same three literals `create_daily_log.zod.ts:90` accepts,
 * `PushSyncBatchHandler.cs:603` allow-lists, `ck_daily_logs_scope` compares
 * against and `DailyLogDto` reads back. Renaming one is a schema change, not a
 * refactor.
 */
export type DailyLogScopePayload = 'Plot' | 'MultiPlot' | 'Farm';

/**
 * LABOUR_PHASE2 A1 (landmine L3) — this interface is a THIRD, HAND-WRITTEN copy
 * of the create_daily_log payload shape.
 *
 * The other two are `sync-contract/schemas/payloads/create_daily_log.zod.ts`
 * (canonical, validated at `MutationQueue.enqueue` via `PayloadValidator`) and
 * the C# record generated from it. Nothing compiles this file against either,
 * and CI's contract diff gate does not cover it — so the zod schema, the
 * generated C# and the server allow-list can all be correct while THIS file
 * silently sends last month's shape. The only reason nothing is broken today is
 * that the drift happens to fail loud in one direction: TypeScript rejects
 * `scope:` as an excess property on an object literal until the interface is
 * widened, which is what this change does.
 *
 * `__tests__/CreateDailyLogPayload.scope.test.ts` now compares this shape with
 * the zod-inferred one at the TYPE level — assignability both ways, plus the
 * key sets, which is the check that catches an OPTIONAL field added on one
 * side. So the next divergence fails TYPECHECK instead of a farmer's sync.
 *
 * WHY `plotId` AND `cropCycleId` BECOME OPTIONAL. A `MultiPlot` or `Farm` log
 * genuinely has neither, and inventing one to satisfy a required field is the
 * exact fabrication P4 forbids and founder decision O-1 closed. They stay
 * effectively required for `Plot`: `CreateDailyLogValidator` (HTTP) and
 * `CreateDailyLogHandler` (both paths) reject a plot-scoped log without them,
 * so the guard moves from this interface to the server rather than vanishing.
 *
 * THE INVARIANTS, which the domain and a database CHECK both enforce:
 *   'Plot'      => plotIds = [plotId], cropCycleId required
 *   'MultiPlot' => plotIds.length >= 2, no plotId, no cropCycleId
 *   'Farm'      => plotIds empty/omitted, no plotId, no cropCycleId
 *
 * `scope` omitted means `Plot` (`create_daily_log.zod.ts:84-89`) — that is what
 * every client shipped before P2.2 means, and the field stays optional so those
 * payloads keep validating.
 *
 * NOTE ON SCOPE OF THIS CHANGE: A1 makes the interface CAPABLE of carrying a
 * scope. It deliberately does not make anything PRODUCE one —
 * `logSyncMutationService.ts` is reserved for Phase 2b and is byte-identical to
 * `labour-v1-green`. An un-produced capability is the expected end state here.
 */
/**
 * spec: dfes-farmer-facing-deploy-readiness-2026-08-14 (task-0b) — the farmer's typed
 * day, as entered on the manual-entry screen. Sent ONLY on a manual save; a voice
 * confirm's facts already ride `sourceAiJobId`.
 *
 * Rows are `unknown` on purpose: these buckets are heterogeneous and evolve on the
 * client, and the server (ManualDraftNormalizer) copies only fields it recognises and
 * invents none. Bucket NAMES are the contract, and they are the same eight the canonical
 * zod schema and CreateDailyLogHandler.EvidenceArrayKeys use.
 */
export interface ManualDraftPayload {
     labour?: unknown[];
     inputs?: unknown[];
     irrigation?: unknown[];
     observations?: unknown[];
     plannedTasks?: unknown[];
     cropActivities?: unknown[];
     machinery?: unknown[];
     activityExpenses?: unknown[];
     /**
      * FOUNDER DECISION 8 (2026-08-16) — the farmer's own statement about the DAY.
      *
      * NOT a bucket: a scalar the server records verbatim on `ssf.daily_logs.day_outcome`.
      * Absent on every ordinary work day, and an absent value is never defaulted to
      * 'WORK_RECORDED' — "he did not say" and "he said it was a rest day" must stay
      * distinguishable (P4).
      *
      * It is deliberately NOT expressed as a `disturbance`: "there was no work today" is a
      * statement about the day, not a blockage, and routing it through `disturbance_events`
      * would set `HasDisturbance` for a plain rest day and report `blocked` instead of
      * `rest` — the wrong fact, not a shortcut.
      */
     dayOutcome?: DayOutcome;
     /**
      * OPTIONAL reason chip, offered AFTER the declaration is already saved. Doctrine P9 —
      * its absence never rejects the record. It rides the existing `disturbance` wire shape
      * (`LedgerDerivationService` already writes a `DisturbanceEvent` from it), so a chip
      * needs no new table.
      */
     disturbance?: { scope?: string; cause?: string; reason?: string };
}

export interface CreateDailyLogPayload {
     dailyLogId: string;
     farmId: string;
     scope?: DailyLogScopePayload;
     /**
      * The canonical spatial assertion as a SET, in the order the farmer's
      * selection was made: one entry for `Plot`, two or more for `MultiPlot`,
      * empty or omitted for `Farm`. Never a sentinel, never "the first plot".
      */
     plotIds?: string[];
     plotId?: string;
     cropCycleId?: string;
     logDate: string;
     location?: LocationPayload;
     weatherStamp?: WeatherStampPayload;
     // AI Intelligence Plan WP-2a — the original parse job id (AiJob.Id) carried
     // back on confirm so the server can derive the typed ledger rows keyed to
     // that job. Omitted for manual logs and offline logs with no source parse.
     sourceAiJobId?: string;
     // Labour V1 Task 5 — structured manual labour entries. Transport only:
     // nothing server-side persists this yet (Task 6 adds the write path).
     labour?: LabourItemPayload[];
     // task-0b — present on a MANUAL save so the server has something to persist.
     // Omitted on voice confirms; omitting it entirely is the pre-task-0b behaviour.
     manualDraft?: ManualDraftPayload;
     // B002 (PR #82 review), founder ruling 2026-08-31 — `'labour'` for a हजेरी-door
     // save: the server then derives ONLY labour from the linked voice job. Omitted
     // for every other log. NOTE: a server older than this contract refuses the key
     // (strict allow-list), so it must ship server-first.
     captureScope?: LogCaptureScope;
     // PLR-D10 I13, founder decision 2026-09-02 — `true` when the phone saved this log
     // straight from a voice parse with no review tap: the server then keeps it in Draft
     // (not self-verified) until the farmer's own confirm. Omitted = today's behaviour.
     // Type only here (CreateDailyLogPayload.scope.test.ts makes this twin carry every
     // contract field); the voice auto-save wiring sets it. RELEASE GATE: a server older
     // than this contract refuses the key (strict allow-list, permanent
     // SyncInvalidPayload), so the server must be deployed BEFORE any build sends it.
     autoSavedFromVoice?: boolean;
     // PLR-D10 I27 (founder D-31) — the server (archive) id of the recording this log was saved
     // from, on the log that carries his words only. A pointer, never permission: the server decides
     // who may hear it. Same RELEASE GATE as autoSavedFromVoice (server first).
     voiceClipId?: string;
     // PLR-D10 lane F1 — WHAT SATHI UNDERSTOOD, as this phone holds it (`buildLogContent`): the
     // server stores it with the log and writes the task lines itself, so a log that carries it sends
     // no add_log_task. Same RELEASE GATE as autoSavedFromVoice (server first).
     content?: LogContentPayload;
     // Test app register S9 — the assigned task this record is the work of: the server then lets that
     // task's own work through a kinds-of-work limit. Set only on a record that is nothing but closed
     // task work (`features/plannedWork/doneFlow/taskRecord.ts`). Same RELEASE GATE as
     // autoSavedFromVoice (server first).
     completesPlannedTaskId?: string;
     // Control-room pilot T5 — `true` when the record was spoken or typed on a phone-only sample plot (the phone moved it to the
     // whole farm): the server keeps it as practice for the pilot counts. Omitted for every other record. Same RELEASE GATE as
     // autoSavedFromVoice (server first).
     fromSamplePlot?: boolean;
     // spec: r18-build-plan-2026-12-31 (item 0) — `true` = this phone shows the card "this work was given to you" and its undo after the
     // save: only then does the server mark his given work done from the note. Not stored on the queued row: added to what is SENT
     // (`withHandedTaskCard`, BackgroundSyncWorker), so a note kept by an older build says it too once this build sends it. Same RELEASE
     // GATE as autoSavedFromVoice (server first).
     handedTaskCard?: boolean;
}

/**
 * spec: r18-build-plan-2026-12-31 (item 0) — what a `create_daily_log` says when it is sent from this build: it can show the card of the
 * work given to him and its undo (`HandedTaskCard`, `HandedTaskFromNote`). Every other mutation goes as it is queued.
 */
export function withHandedTaskCard(mutationType: string, payload: unknown): unknown {
     if (mutationType !== SyncMutationName.CreateDailyLog || payload === null || typeof payload !== 'object' || Array.isArray(payload)) return payload;
     return { ...(payload as Record<string, unknown>), handedTaskCard: true };
}

export class CreateDailyLogCommand {
     static async enqueue(payload: CreateDailyLogPayload): Promise<string> {
          const clientRequestId = `${SyncMutationName.CreateDailyLog}:${payload.dailyLogId}`;
          return mutationQueue.enqueue(SyncMutationName.CreateDailyLog, payload, {
               clientRequestId,
               clientCommandId: clientRequestId
          });
     }
}
