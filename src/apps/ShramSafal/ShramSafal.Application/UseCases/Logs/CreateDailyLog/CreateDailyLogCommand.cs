using ShramSafal.Application.Contracts.Sync.Payloads;
using ShramSafal.Domain.Location;
using ShramSafal.Domain.Logs;

namespace ShramSafal.Application.UseCases.Logs.CreateDailyLog;

public sealed record CreateDailyLogCommand(
    Guid FarmId,
    // LABOUR_PHASE2 P2.2 — nullable IN PLACE rather than appended, because a
    // `MultiPlot` or `Farm` log genuinely has neither. Widening a positional
    // parameter from Guid to Guid? is source-compatible (every existing caller
    // still passes a Guid, which converts implicitly), so no call site moves.
    // NULL here means "the farmer named no single plot" — it is never a stand-in
    // for one, and nothing downstream may substitute Guid.Empty for it (P4).
    Guid? PlotId,
    Guid? CropCycleId,
    Guid RequestedByUserId,
    Guid OperatorUserId,
    DateOnly LogDate,
    LocationSnapshot? Location,
    string? DeviceId,
    string? ClientRequestId,
    Guid? DailyLogId = null,
    string? ActorRole = null,
    // DATA_PRINCIPLE_SPINE sub-phase 01.4 — when the farmer Confirms a voice
    // draft, the frontend passes back the AiJob.Id of the original parse so
    // the resulting DailyLog can stamp Provenance(Source.Voice, ...) lifted
    // from that job. Null means a true manual log; the handler falls back to
    // Provenance.Manual(ClientAppVersion).
    Guid? SourceAiJobId = null,
    // DATA_PRINCIPLE_SPINE sub-phase 01.4 — client app version sourced from
    // the X-App-Version header at the endpoint (fallback "unknown"). Always
    // stamped onto the resulting Provenance.AppVersion.
    string ClientAppVersion = "unknown",
    // DATA_PRINCIPLE_SPINE sub-phase 04.3b — forensic provenance fields
    // sourced from the AuditContextMiddleware (HttpContext.AuditClaims()).
    // Distinct from the legacy nullable DeviceId above, which participates
    // only in the idempotency key. AuditDeviceId / AuditIpHash carry the
    // X-Device-Id header + salted remote-IP hash for the audit row's
    // DeviceId / IpHash columns. Default sentinels match the worker /
    // unknown path so direct-construction unit tests stay green.
    string AuditDeviceId = "unknown",
    string AuditIpHash = "sha256:unknown",
    // Track B B2.8 — optional weather snapshot captured on the client at log
    // time. Persisted to ssf.weather_stamps by CreateDailyLogHandler on a
    // NON-BLOCKING best-effort basis (a bad/missing stamp never rejects the
    // log). Added at the END so existing callers/tests compile unchanged.
    WeatherStampItem? WeatherStamp = null,
    // Labour V1 Task 5 — structured manual labour entries carried on the
    // create_daily_log mutation. Transport only: nothing in this task
    // persists them (Task 6 adds the write path via LabourAssignmentFactory).
    // Added at the END, after WeatherStamp, so existing positional
    // construction keeps compiling.
    IReadOnlyList<LabourItem>? Labour = null,
    // LABOUR_PHASE2 P2.2 — what the farmer asserted about WHERE the work
    // happened. Added at the END with a default, after Labour, so existing
    // positional construction keeps compiling and keeps meaning exactly what it
    // meant before: DailyLogScope.Plot, the Labour V1 shape.
    //
    // The default is safe precisely BECAUSE it is the restrictive value — a
    // caller who says nothing gets the plot-scoped path, which still demands a
    // real PlotId and a real CropCycleId. There is no default that could
    // accidentally produce a farm-wide log.
    DailyLogScope Scope = DailyLogScope.Plot,
    // The canonical spatial set. NULL means "not supplied": for Scope.Plot the
    // handler derives it from PlotId, so no existing caller has to change. For
    // Scope.MultiPlot it must carry two or more distinct real plots; for
    // Scope.Farm it must be absent or empty.
    IReadOnlyList<Guid>? PlotIds = null,
    // spec: dfes-farmer-facing-deploy-readiness-2026-08-14 (task-0b) — the
    // farmer's typed day, as entered on the manual-entry screen. Before this the
    // draft never left Dexie, so a manual log persisted NO typed children and
    // scored 0/10 no matter how much the farmer wrote. When SourceAiJobId
    // resolves to no AiJob and this is present, CreateDailyLogHandler normalises
    // it (ManualDraftNormalizer) and derives the typed ledger from it with
    // Provenance.Manual. NULL is the pre-task-0b behaviour exactly — older
    // clients omit it and voice confirms do not send it.
    ManualDraftItem? ManualDraft = null,
    // B002 (PR #82 review), founder ruling 2026-08-31 — which door captured this
    // record. Added LAST with the default every existing caller means: the whole
    // parse, exactly as before. See DailyLogCaptureScope.
    DailyLogCaptureScope CaptureScope = DailyLogCaptureScope.WholeDay,
    // spec: plr-d10-redesign-real-integration-2026-10-25 (I13), founder decision
    // 2026-09-02 — the phone saved this log straight from a voice parse, with no review
    // tap. When true the creator is NOT self-attested: the log stays Draft with the
    // DailyLog.AutoSavedFromVoiceReason marker until a person's own verify act. Added
    // LAST with the default every existing caller means (false = today's behaviour, P11).
    bool AutoSavedFromVoice = false,
    // spec: plr-d10-redesign-real-integration-2026-10-25 (I27) — the server (archive) id of
    // the recording this log was saved from, when the phone knows it. Added LAST with the
    // default every existing caller means (null = no recording linked, P11).
    Guid? VoiceClipId = null,
    // spec: plr-d10-redesign-real-integration-2026-10-25 (lane F1) — WHAT SATHI UNDERSTOOD, as
    // the phone holds it: the raw content document (`_log_content.zod.ts`), already checked
    // against LogContentDocument.Validate at the boundary. Stored with the log in the SAME save
    // (doctrine P1). Added LAST; null = an older phone, whose manual draft (if any) is stored
    // as the content instead, and otherwise today's path exactly (P11).
    string? ContentJson = null,
    // spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (test app register S9) — the task this record is the done-record of,
    // as the phone names it. The server trusts nothing about it: it is read only when the kinds-of-work limit would refuse the
    // record (AssignedTaskWork). Added LAST; null = today's behaviour exactly (P11).
    Guid? CompletesPlannedTaskId = null,
    // spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (register S6, audit 29 Nov D6, D7) - the facts a labour row states beside its counts that the
    // generated LabourItem record cannot carry yet: his phrase, the provenance mark, the gender word, the rate and what it is per. Read RAW at the sync
    // boundary (LabourStatedFields) and keyed by the row's labourAssignmentId. Added LAST; null = a phone that states none of them, today's path exactly (P11).
    IReadOnlyDictionary<Guid, ShramSafal.Application.UseCases.Labour.LabourStatedFields>? LabourStated = null,
    // spec: trusted-control-room-2026-11-20 (control-room pilot plan v2, Task T5) - what the phone said about the phone-only sample plots: true =
    // spoken or typed on a sample plot (practice for the pilot), false = said it was not. Added LAST; null = not said, which is what every older
    // phone sends and stores as NULL (P11, P4).
    bool? FromSamplePlot = null,
    // spec: r18-build-plan-2026-12-31 (item 0) - the phone that saved this note can show the card "this work was given to you" and its
    // undo (`handedTaskCard: true` on create_daily_log). Only then may the server mark the speaker's given work done from the note
    // (HandedTaskFromNote): an installed older phone cannot show either, so it gets no silent mark. Added LAST; false = an older
    // phone: nothing is marked and the save's answer is exactly what it was before (P11).
    bool HandedTaskCard = false)
{
    public string? IdempotencyKey
    {
        get
        {
            if (string.IsNullOrWhiteSpace(ClientRequestId))
            {
                return null;
            }

            if (string.IsNullOrWhiteSpace(DeviceId))
            {
                return ClientRequestId.Trim();
            }

            return $"{DeviceId.Trim()}:{ClientRequestId.Trim()}";
        }
    }
}

/// <summary>
/// B002 (PR #82 review), FOUNDER RULING 2026-08-31 — "the labour door saves labour
/// only". Which door captured a <c>create_daily_log</c>, mapped from the wire's
/// <c>captureScope</c> (absent → <see cref="WholeDay"/>, <c>"labour"</c> →
/// <see cref="Labour"/>, anything else refused at the sync boundary).
/// </summary>
public enum DailyLogCaptureScope
{
    /// <summary>The ordinary log door: everything the farmer confirmed, as before.</summary>
    WholeDay = 0,

    /// <summary>
    /// The हजेरी door. Only the labour bucket is derived from the linked AI job (or a
    /// manual draft); every other family the same utterance parsed is left
    /// underived, and no day outcome is stamped. The job link and its provenance
    /// stay honest — the record still says the parse produced it.
    /// </summary>
    Labour = 1,
}
