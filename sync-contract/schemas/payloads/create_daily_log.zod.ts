// Sub-plan 02 Task 8: canonical payload schema for the create_daily_log
// mutation. The shape mirrors the backend handler's allowlist
// (`PushSyncBatchHandler.HandleCreateDailyLogAsync` →
// `CreateDailyLogMutationPayload`) and the client's
// `CreateDailyLogCommand.enqueue` interface, so any divergence here is a
// real contract drift and not a "schema we plan to harden later".
//
// History: an earlier draft of this file used a forward-looking shape
// (`logId`, `plotIds[]`, `inputMode`, `clientRequestId` inside the
// payload) that no producer or consumer actually emitted. That caused
// `MutationQueue.enqueue` to throw at the offline boundary the moment a
// real plot context produced a queueable mutation, breaking the e2e
// suite (specs 02 & 03). The schema now reflects the wire format that
// is actually in production.
import { z } from 'zod';
import { ZGuid } from './_shared.zod';
import { LogContentSchema } from './_log_content.zod';

const ZLogDate = z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'must be YYYY-MM-DD');

const LocationPayloadSchema = z.object({
    latitude: z.number(),
    longitude: z.number(),
    accuracyMeters: z.number(),
    altitude: z.number().optional(),
    capturedAtUtc: z.string().datetime({ offset: true }),
    provider: z.string(),
    permissionState: z.string(),
});

// Mirrors the client `WeatherStamp` (weather.types.ts) MINUS `id`
// (server-generated) and MINUS daily_log_id (comes from the parent
// CreateDailyLogPayload). `provider` is kept as a plain string for the
// generator; the backend maps it to the WeatherProvider enum.
const WeatherStampPayloadSchema = z.object({
    plotId: ZGuid.optional(),
    timestampLocal: z.string(),
    timestampProvider: z.string(),
    provider: z.string(),
    tempC: z.number(),
    humidity: z.number(),
    windKph: z.number(),
    precipMm: z.number(),
    cloudCoverPct: z.number(),
    conditionText: z.string(),
    iconCode: z.string(),
    rainProbNext6h: z.number(),
    windGustKph: z.number().optional(),
    soilMoistureVolumetric0To10: z.number().optional(),
    uvIndex: z.number().optional(),
    alerts: z.array(z.string()).optional(),
});

// spec: 2026-08-25-prod-cutover-waves — the worker-name transport bounds. Equal
// to LabourAssignmentFactory.MaxWorkerNamesPerEngagement / .MaxWorkerNameLength
// on the server, and pinned there by tests/workerNamesBounds.parity.test.ts,
// which measures THIS schema's accepted boundary with safeParse rather than
// trusting these two names. Exported so the client clamps to exactly what this
// schema accepts (its enqueue must never throw because of a name, P9). Not
// `*Payload` exports, so the C# generator and the payload barrel ignore them.
export const WORKER_NAMES_MAX_PER_ENGAGEMENT = 200;
export const WORKER_NAME_MAX_LENGTH = 200;

// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (test app register S6, audit 29 Nov
// finding D6) - the bound on the quote of what he said for one labour row. Equal to
// LabourAssignmentFactory.MaxSourceTextLength on the server, and pinned there by
// tests/labourStatedFacts.parity.test.ts, which measures THIS schema's accepted boundary
// with safeParse rather than trusting this name. Exported so the client clamps to what
// this schema accepts (its enqueue must never throw because of a quote, P9). Not a
// `*Payload` export, so the C# generator and the payload barrel ignore it.
export const LABOUR_SOURCE_TEXT_MAX = 2000;

// Labour V1 Task 5 — manual labour transport. Mirrors the fields
// `LabourAssignmentFactory.FromParsed` (Task 3) and `LabourTime` (Task 4)
// need on the WRITE path. `labourAssignmentId` is client-minted so it stays
// stable across replay (A9). `durationHours` is intentionally optional —
// present means the farmer stated it (server records `Explicit`); absent
// means the server applies its own default and records `Assumed`. The
// client must never invent a value here just to fill the field.
const LabourItemSchema = z.object({
    labourAssignmentId: ZGuid,
    engagementType: z.string(),
    maleCount: z.number().int().optional(),
    femaleCount: z.number().int().optional(),
    workerCount: z.number().int().optional(),
    wagePerPerson: z.number().optional(),
    contractUnit: z.string().optional(),
    contractQuantity: z.number().optional(),
    totalCost: z.number().optional(),
    linkedActivityId: ZGuid.optional(),
    shift: z.string().optional(),
    task: z.string().optional(),
    notes: z.string().optional(),
    durationHours: z.number().optional(),
    // Final direction §3 — THROUGH WHOM this crew came (a FieldOperator id).
    // Absent/null = nobody said. Engagement-scoped: two crews on one day are
    // two labour items. Rides the existing create_daily_log mutation — the
    // engagement id is already client-minted, so no new mutation type exists.
    engagedThroughFieldOperatorId: ZGuid.optional(),
    // spec: 2026-08-25-prod-cutover-waves — the names the farmer gave for THIS
    // engagement ("रमेश आणि सीता"), as stated. IDENTITY, never quantity (doctrine
    // P7): the server stores them beside workerCount and nothing counts them into
    // it, so eight workers with two names is still eight. Absent = nobody was
    // named, which every shipped APK sends.
    //
    // The two bounds are the server's own (see WORKER_NAMES_MAX_PER_ENGAGEMENT
    // above) and sit far above any real dictation; a name is measured in UTF-16
    // code units, the unit both zod .max() and C# string.Length count.
    // Deliberately NO .min(1) and NO .trim(): MutationQueue.enqueue
    // safeParses every payload and THROWS on failure, so a blank or padded name
    // must never be able to cost the farmer his whole day (P9). The client sheds
    // blanks and edges before enqueue; LabourAssignment.Create sheds them again
    // at the write boundary.
    workerNames: z
        .array(z.string().max(WORKER_NAME_MAX_LENGTH))
        .max(WORKER_NAMES_MAX_PER_ENGAGEMENT)
        .optional(),
    // spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (register S6, audit 29 Nov
    // findings D6 + D7) - what he STATED about this engagement, each beside the row and
    // each optional (an old phone sends none of them; absent stays absent, P4 + P11):
    //   sourceText         his own quote for the row (his words, erased with them, P6);
    //                      at most LABOUR_SOURCE_TEXT_MAX - the client clamps, never throws.
    //   provenanceVerified whether the row's quote was checked against what he said
    //                      (false is a stated fact, not "nothing").
    //   gender             the gender word he used (male / female / mixed / unknown); a
    //                      string here so a newer word never costs him his day (P9).
    //   rate + rateBasis   a rate and WHAT IT IS PER (per_person_day / per_vine / per_row /
    //                      per_acre / lump_sum; any other stated word is stored and sent back as "other", never a wage). Their own keys, NEVER folded into
    //                      wagePerPerson: a per-vine rate is not a per-person day wage (P7).
    sourceText: z.string().max(LABOUR_SOURCE_TEXT_MAX).optional(),
    provenanceVerified: z.boolean().optional(),
    gender: z.string().optional(),
    rate: z.number().optional(),
    rateBasis: z.string().optional(),
});

// LABOUR_PHASE2 P2.2 — what the farmer actually asserted about WHERE the work
// happened. Mirrors ShramSafal.Domain.Logs.DailyLogScope member-for-member; the
// strings are load-bearing (ck_daily_logs_scope compares against these exact
// literals), so renaming one is a schema change, not a refactor.
//
// OPTIONAL on the wire, and absent means `Plot`. Every client shipped before
// this change omits the field entirely, and the history note at the top of this
// file is the record of what a forward-looking REQUIRED field costs: the
// mutation is rejected at MutationQueue.enqueue and the record never leaves the
// phone. Absent -> Plot is therefore the only backward-compatible reading, and
// it is exactly what those clients mean.
const ZDailyLogScope = z.enum(['Plot', 'MultiPlot', 'Farm']);

// spec: dfes-farmer-facing-deploy-readiness-2026-08-14 (task-0b) — the MANUAL
// draft. Until now a manual save sent only the log's identity, so the server had
// nothing to normalise: no typed children were ever written for it, the scorer
// saw an empty day, and every manual-entry day was reported to the farmer as
// 0/10. These are the eight buckets the confirm screen (ManualEntry.tsx) already
// builds its `userDraft` from, and they are deliberately the SAME eight names as
// `CreateDailyLogHandler.EvidenceArrayKeys` — one vocabulary, not a second list.
//
// Each row is `z.unknown()` on purpose. The buckets are heterogeneous and still
// evolving on the client, and a strict per-row schema here would reject a farmer's
// whole day over one unrecognised field. Row-level meaning is applied SERVER-side
// by ManualDraftNormalizer, which copies only fields it recognises and never
// invents one. The array-of-objects shape IS enforced (a scalar in a bucket is a
// contract error, not data), and PushSyncBatchHandler independently rejects
// unknown bucket keys and over-sized drafts at the sync boundary.
const ZDraftBucket = z.array(z.unknown());

// spec: dfes-companion-2026-07-11 (wave-3.10), founder decision 8 (2026-08-16) — the
// farmer's own statement about the DAY, and the optional chip explaining it. These are
// the only two NON-bucket keys the draft carries: scalars, not arrays of rows. The eight
// bucket names above are untouched.
//
// The vocabulary is the SAME one the AI contract already uses (`DayOutcomeSchema`,
// AgriLogResponseSchema.ts) — one vocabulary for what a day turned out to be, never a
// second list that can drift out of step with the first.
const ManualDraftSchema = z.object({
    labour: ZDraftBucket.optional(),
    inputs: ZDraftBucket.optional(),
    irrigation: ZDraftBucket.optional(),
    observations: ZDraftBucket.optional(),
    plannedTasks: ZDraftBucket.optional(),
    cropActivities: ZDraftBucket.optional(),
    machinery: ZDraftBucket.optional(),
    activityExpenses: ZDraftBucket.optional(),
    dayOutcome: z.enum(['WORK_RECORDED', 'DISTURBANCE_RECORDED', 'NO_WORK_PLANNED', 'IRRELEVANT_INPUT']).optional(),
    // OPTIONAL by doctrine P9: a declaration with no chip must still be accepted. Every
    // field inside is optional too — a chip whose reason is missing simply writes no
    // DisturbanceEvent server-side rather than failing the farmer's whole day.
    disturbance: z.object({
        scope: z.string().optional(),
        cause: z.string().optional(),
        reason: z.string().optional(),
    }).optional(),
});

export const CreateDailyLogPayload = z.object({
    dailyLogId: ZGuid,
    farmId: ZGuid,
    scope: ZDailyLogScope.optional(),
    // The canonical spatial assertion as a SET: one entry for `Plot`, two or
    // more for `MultiPlot`, and EMPTY (or absent) for `Farm` — never a sentinel
    // and never "the first plot". Absent is read as "not supplied"; for a `Plot`
    // payload the server derives it from plotId.
    plotIds: z.array(ZGuid).optional(),
    // OPTIONAL since P2.2: a `MultiPlot` or `Farm` log genuinely has no single
    // plot and no crop cycle, and inventing one to satisfy a required field is
    // the exact fabrication doctrine P4 forbids. For `Plot` they are still
    // effectively required — CreateDailyLogValidator (HTTP) and
    // CreateDailyLogHandler (both paths) reject a plot-scoped log without them.
    plotId: ZGuid.optional(),
    cropCycleId: ZGuid.optional(),
    operatorUserId: ZGuid.optional(),
    logDate: ZLogDate,
    location: LocationPayloadSchema.optional(),
    weatherStamp: WeatherStampPayloadSchema.optional(),
    // AI Intelligence Plan WP-2a — when the farmer confirms a voice draft the
    // client threads the original parse job id (AiJob.Id) so the server can
    // derive the typed ledger rows (LedgerDerivationService) keyed to that job.
    // Optional: manual logs and offline logs without a source job omit it.
    // ZGuid (not z.string().uuid()) so the C# generator emits a `Guid?` that
    // maps 1:1 onto CreateDailyLogCommand.SourceAiJobId (Guid?).
    sourceAiJobId: ZGuid.optional(),
    // Labour V1 Task 5 — structured manual labour entries. Task 5 is
    // transport only: PushSyncBatchHandler widens its allow-list to accept
    // this key and maps it onto CreateDailyLogCommand.Labour, but nothing
    // persists it yet (Task 6).
    labour: z.array(LabourItemSchema).optional(),
    // The farmer's typed day. Present on a MANUAL save; omitted on a voice
    // confirm (whose facts already ride sourceAiJobId's AiJob) and omitted by
    // every older client — an absent draft must behave exactly as before.
    manualDraft: ManualDraftSchema.optional(),
    // B002 (PR #82 review), FOUNDER RULING 2026-08-31 — "the labour door saves
    // labour only". WHICH DOOR captured this record. `'labour'` = the हजेरी door:
    // the server derives ONLY the labour bucket from the linked AI job (its
    // provenance and job link stay honest), never the spray, irrigation,
    // machinery, observations, disturbance or day outcome the same utterance
    // may also have parsed — the farmer never saw those at that door, so
    // writing them would record what he never confirmed (P1).
    //
    // OPTIONAL, absent = the whole parse, exactly as every older client gets.
    // An UNKNOWN value is refused by the server (SyncInvalidPayload), never read
    // as absent: guessing the door would decide what gets written.
    captureScope: z.enum(['labour']).optional(),
    // spec: plr-d10-redesign-real-integration-2026-10-25 (I13), FOUNDER DECISION
    // 2026-09-02 — `true` = the phone saved this log straight from a voice parse,
    // with no review tap. The server then does NOT self-attest the creator: the log
    // stays Draft (one marker event, reason 'auto-saved-from-voice') until the
    // farmer's own confirm through verify_log / verify_log_v2. "Captured" must never
    // read as "reviewed".
    //
    // OPTIONAL, absent/false = today's behaviour exactly (an owner's own log is
    // self-verified at creation), which is what every older client gets (P11). A
    // plain boolean: no string or number stand-ins.
    autoSavedFromVoice: z.boolean().optional(),
    // spec: plr-d10-redesign-real-integration-2026-10-25 (I27), founder D-31 — the server
    // (archive) id of the recording this log was saved from: the id `/voice-diary/persist`
    // stores the clip under (`toArchiveClipId`). Sent only on the log that carries his words.
    // A pointer, never permission: the server decides at replay time who may hear it (the
    // speaker's "keep original voice" switch, and review rights on THIS record).
    //
    // OPTIONAL, absent = no recording linked, which is what every older client sends (P11).
    // RELEASE GATE: an older server refuses the key (allow-list), so the server ships first.
    voiceClipId: ZGuid.optional(),
    // spec: plr-d10-redesign-real-integration-2026-10-25 (lane F1) — WHAT SATHI UNDERSTOOD, as this
    // phone holds it: the crop work, water, inputs, notes, machinery, expenses, planned work, the
    // disturbance chip and his whole words, each item with its values, units, his phrase and the
    // verified flag (`_log_content.zod.ts`). The server stores it with the log in the SAME save
    // (doctrine P1) as record version 1, writes the task lines old phones read from it, and hands it
    // back on /sync/pull — so no phone rebuilds his record by guessing. When it is present the phone
    // sends NO add_log_task for this log.
    //
    // OPTIONAL, absent = today's path exactly, which is what every older client sends (P11). Never at
    // the हजेरी door (B002): the farmer confirmed only labour there.
    // RELEASE GATE: an older server refuses the key (allow-list), so the server ships first.
    content: LogContentSchema.optional(),
    // spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (test app register S9) — "this record is the done-record of this
    // planned task". Before it lets a seat with limited kinds of work record outside them, the server checks the task itself
    // (open, assigned to this person, same farm, the record's plots inside the task, the kind of work matching). A pointer,
    // never permission.
    //
    // OPTIONAL, absent = today's path exactly. RELEASE GATE: an older server refuses the key (allow-list), so the server
    // ships first.
    completesPlannedTaskId: ZGuid.optional(),
    // spec: trusted-control-room-2026-11-20 (control-room pilot plan v2, Task T5) — `true` = this record was spoken or typed on
    // one of the phone-only SAMPLE plots (`features/plots/samplePlots.ts`), which the phone moved to the whole farm: the pilot
    // counts it as practice, never as real work. Sent only by the phone that anchored it; every other save sends no key.
    //
    // OPTIONAL, absent = not said (stored as NULL), which is what every older client sends (P11). A plain boolean: no string or
    // number stand-ins. RELEASE GATE: an older server refuses the key (allow-list), so the server ships first.
    fromSamplePlot: z.boolean().optional(),
    // spec: r18-build-plan-2026-12-31 (item 0) — `true` = this phone shows the card "this work was given to you" and its undo after the
    // save. Only then does the server mark the speaker's given work done from the note (and say so in the save's answer): a note from an
    // installed older phone, which can show neither, marks nothing and gets today's answer.
    //
    // OPTIONAL, absent = an older phone (P11). A plain boolean: no string or number stand-ins. RELEASE GATE: an older server refuses the
    // key (allow-list), so the server ships first.
    handedTaskCard: z.boolean().optional(),
});

export type CreateDailyLogPayloadType = z.infer<typeof CreateDailyLogPayload>;
