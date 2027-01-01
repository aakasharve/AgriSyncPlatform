namespace ShramSafal.Application.Contracts.Dtos;

/// <remarks>
/// The transport shape of a <c>DailyLog</c>, and the ONLY thing a device gets
/// back on <c>/sync/pull</c>. What this record cannot express, a device cannot
/// reconstruct.
///
/// <para><b>Nullability (LABOUR_PHASE2 P2.1).</b> <see cref="PlotId"/> and
/// <see cref="CropCycleId"/> are nullable because <c>DailyLog</c> is. This is
/// deliberate rather than incidental: the alternative,
/// <c>log.PlotId ?? Guid.Empty</c>, would put a fabricated plot reference on the
/// wire and from there into canonical client state — a direct P4 violation that
/// every existing test would pass.</para>
///
/// <para><b><see cref="Scope"/> and <see cref="PlotIds"/> (LABOUR_PHASE2 A2a).</b>
/// Without them a pulled log is a LOSSY projection of what the farmer asserted.
/// The device could only rebuild a log's context from the single
/// <see cref="PlotId"/>, so a <c>MultiPlot</c> log came back looking exactly like
/// a farm-wide one and the assertion <c>{A,B,C}</c> was silently rewritten to
/// <c>{}</c> on the very device that made it. These two members are what make a
/// pulled log reconstruct as EXACTLY what the farmer said.</para>
///
/// <para><b>The shape mirrors the INBOUND contract</b> — <c>CreateDailyLogPayload</c>
/// (generated from <c>sync-contract/schemas/payloads/create_daily_log.zod.ts</c>)
/// carries <c>scope</c> as a string of the enum's exact member names and
/// <c>plotIds</c> as the plot set. Reading back the same two names in the same
/// two shapes means a device sends and receives one contract, not two.</para>
///
/// <para><b>Why <c>string</c> and not the domain enum.</b> Two reasons, and the
/// second is the load-bearing one. It is what every other enum in this DTO layer
/// already does (<c>Farm.GeoValidationStatus</c>, <c>LogTask.ExecutionStatus</c>,
/// <c>Attachment.Status</c>, <c>TestInstance.Status</c> — all projected via
/// <c>ToString()</c>). And it makes an ORDINAL on the wire <b>structurally
/// impossible</b> rather than merely unlikely: no serializer option, no missing
/// attribute and no future global JSON change can turn a <c>string</c> into a
/// number. That exact trap one layer in — <c>DailyLogCreatedEvent</c> landing in
/// <c>outbox_messages.payload</c> as <c>"scope":0</c> and being read back
/// POSITIONALLY — is what <c>DailyLogScope</c>'s <c>[JsonConverter]</c> exists to
/// fix. This layer does not re-depend on that fix; it cannot express the failure.</para>
///
/// <para><b>A <c>Farm</c> log is a COMPLETE record, not a gap to fill.</b> It
/// carries <c>scope: "Farm"</c>, <c>plotIds: []</c>, and <see cref="PlotId"/> /
/// <see cref="CropCycleId"/> null. The empty set IS the farmer's assertion
/// (founder decision O-1) — never a sentinel, never "the first plot", never an
/// invented cycle.</para>
///
/// <para><b><see cref="Labour"/> (LABOUR_PHASE2 Phase 3).</b> Labour was written
/// and never read back: a farmer recorded 8 workers on Phone A and Phone B, freshly
/// installed, saw the log with NO labour on it at all. This member is the read-back,
/// nested here as a sibling of <see cref="Tasks"/> and
/// <see cref="VerificationEvents"/> so it rides the existing pull rather than a
/// second channel.</para>
///
/// <para><b>Its three states are three different statements, and the difference is
/// load-bearing.</b>
/// <list type="bullet">
/// <item><c>null</c> — <b>this response makes no statement about labour.</b> Every
/// endpoint that returns a <c>DailyLogDto</c> without loading the engagements
/// (<c>POST /logs</c>, verify, add-task) says exactly this, because saying anything
/// else would be a claim it has not checked.</item>
/// <item><c>[]</c> — the server states this log has NO labour.</item>
/// <item>non-empty — the engagements, as current truth.</item>
/// </list>
/// The client's reconciler guard turns on precisely that distinction — "the
/// response CARRIED the field", never "the array came back non-empty" — which is
/// the same predicate <see cref="PlotIds"/> already uses
/// (<c>logsReconciler.serverStatedContext</c>). Reading an absent field as an empty
/// one is what deleted a farmer's labour from his own device in Labour V1; reading
/// an empty one as absent would silently drop a genuine "there is no labour here"
/// correction. Both readings are wrong in opposite directions.</para>
///
/// <para><b>Current truth only.</b> <c>ssf.labour_corrections</c> — the append-only
/// history — is NEVER projected here. It is fetched on demand from its own route.
/// The everyday labour view must not consume an audit ledger.</para>
///
/// <para><b>Appended, never inserted.</b> The new members sit at the END of the
/// record so every field that shipped before them keeps its exact position, name
/// and value. A <c>Plot</c> log's JSON is byte-identical to yesterday's up to its
/// closing brace, with the new members after it — pinned by
/// <c>DailyLogDtoScopeProjectionTests</c>, which fails on a reorder.</para>
///
/// <para><b><see cref="DayOutcome"/> (task-0b, spec 2026-08-28-labour-v2-release-1).</b>
/// The farmer's OWN statement about the day, read back verbatim from
/// <see cref="ShramSafal.Domain.Logs.DailyLog.DayOutcome"/> — see the doc comment there
/// (doctrine P4). <c>null</c> is not "the caller made no statement" here the way it is
/// for <see cref="Labour"/>: <c>ToDto</c> below always reads it straight off the loaded
/// entity, so every response that returns this record states it, and <c>null</c> IS the
/// farmer's state on every ordinary work day. Never defaulted to
/// <c>"WORK_RECORDED"</c> — that is the exact substitution the domain forbids, because
/// "he did not say" and "he said work happened" are different facts.</para>
/// </remarks>
public sealed record DailyLogDto(
    Guid Id,
    Guid FarmId,
    Guid? PlotId,
    Guid? CropCycleId,
    Guid OperatorUserId,
    DateOnly LogDate,
    string? IdempotencyKey,
    DateTime CreatedAtUtc,
    DateTime ModifiedAtUtc,
    LocationDto? Location,
    string? LastVerificationStatus,
    IReadOnlyList<LogTaskDto> Tasks,
    IReadOnlyList<VerificationEventDto> VerificationEvents,

    /// <summary>
    /// What the farmer asserted about WHERE this happened, by NAME:
    /// <c>"Plot"</c>, <c>"MultiPlot"</c> or <c>"Farm"</c>. The same three
    /// strings <c>ssf.daily_logs.scope</c> stores, <c>ck_daily_logs_scope</c>
    /// compares against, and <c>create_daily_log.zod.ts</c> accepts.
    /// </summary>
    string Scope,

    /// <summary>
    /// The canonical spatial assertion, in the order it was stored: exactly one
    /// plot when <see cref="Scope"/> is <c>"Plot"</c> (and then equal to
    /// <see cref="PlotId"/>), two or more when <c>"MultiPlot"</c>, and EMPTY
    /// when <c>"Farm"</c>. Never null, never a sentinel.
    /// </summary>
    IReadOnlyList<Guid> PlotIds,

    /// <summary>
    /// The labour engagements recorded against this log, as CURRENT truth.
    /// <c>null</c> = this response makes no statement about labour;
    /// <c>[]</c> = the server states there is none; non-empty = the engagements.
    /// See the record-level remarks — the three states are not interchangeable.
    /// </summary>
    IReadOnlyList<LabourEngagementDto>? Labour = null,

    /// <summary>
    /// The farmer's own statement about the day — see the record-level remarks.
    /// <c>null</c> = no declaration (every ordinary work day); otherwise one of
    /// <c>WORK_RECORDED | DISTURBANCE_RECORDED | NO_WORK_PLANNED | IRRELEVANT_INPUT</c>.
    /// </summary>
    string? DayOutcome = null,

    /// <summary>
    /// spec: plr-d10 (lane F1, founder D-46 §3) — the record's version
    /// (<c>DailyLog.ContentVersion</c>) as this response shows it. A confirm sends it back, so a
    /// record that changed since it was shown is seen before it is confirmed. Additive: absent
    /// on an older server.
    /// </summary>
    int? ContentVersion = null,

    /// <summary>
    /// spec: plr-d10 (lane F1) — WHAT SATHI UNDERSTOOD for this log: the current content row,
    /// exactly as the phone sent it. <c>null</c> = this response makes no statement about the
    /// details (every response but the pull, and any log stored before F1 or by an older phone);
    /// the device then keeps what it holds, or shows the task lines with nothing made up.
    /// </summary>
    LogContentDto? Content = null,

    /// <summary>
    /// spec: plr-d10 (lane RF2 fix pass, review B002) — which door saved this record, as
    /// <c>ssf.daily_logs.capture_scope</c> holds it: <c>"labour"</c> for the हजेरी door (B002), <c>null</c>
    /// for every other save and every record older than the column. A phone that pulls the record
    /// keeps knowing it was a हजेरी-door save, so it refuses a details edit BEFORE queueing one the
    /// server would refuse (lane F1). Additive and optional (P11): an older phone ignores it, an older
    /// server never sends it.
    /// </summary>
    string? CaptureScope = null,

    /// <summary>
    /// lane MU-3 fix 1 (F3, founder D-66 = option 1) — <c>true</c> when this copy was sent WITHOUT the record's
    /// words (and its voice is not played) because the record mentions money (<c>MoneyMention</c>) and the
    /// reader neither made it nor sees the farm's money. The work itself (what, where, which day, how many
    /// people) is all still here. The phone shows the system-rule card (FIX-1 item 16, W1) instead of an empty
    /// transcript. Additive and optional (P11): absent = nothing was withheld for money.
    /// </summary>
    bool? WordsWithheldForMoney = null,

    /// <summary>
    /// spec: plr-d10 lane PRV (founder D-26) — who may see this record: <c>Team</c>, <c>Selected</c> or <c>OnlyMe</c>.
    /// Sent ONLY to the farm's primary account holder (his picker and lock chip read it); <c>null</c> for everyone
    /// else (nobody else needs to know a record is narrowed). Additive (P11).
    /// </summary>
    string? Audience = null,

    /// <summary>lane PRV — the people the holder chose (<c>Selected</c>); sent only with <see cref="Audience"/>.</summary>
    IReadOnlyList<Guid>? AudienceUserIds = null,

    /// <summary>
    /// spec: plr-d10 pilot lane PERM (founder 27 Nov follow-ups 1 and 2) — <c>"OnlyMe"</c> when the record arrived while the farm's money was private:
    /// its MONEY is the registrant's and its maker's. Sent ONLY to those two (<see cref="Services.ReadScopeProjection.Record"/>); everyone else gets the
    /// record without its money and with the existing withheld flags, and no key at all. LEFT OUT when null (P11: an old phone's bytes are unchanged).
    /// </summary>
    [property: System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)]
    string? MoneyAudience = null,

    /// <summary>
    /// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (Part 03 B5, "बदल करता येतो · २४ तास") — until when the record's
    /// OWN speaker (<see cref="OperatorUserId"/>) may change what he said in this talk: the server's clock when it first
    /// stored the talk plus 24 hours (<c>DailyLog.EditableUntilUtc</c>), so the phone never computes it. A change of his
    /// is open while the server's now is BEFORE it, and refused at or after it (<c>ShramSafal.LogEditWindow.Conflict</c>).
    /// It binds ONLY the speaker: for every other reader it is information, never a lock on him. LEFT OUT when null = the
    /// record is not a talk and has no window (P11: every record an older phone can make; their bytes are unchanged).
    /// </summary>
    [property: System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)]
    DateTime? EditableUntilUtc = null,

    /// <summary>
    /// spec: D-205 (register S4, audit A6) — "shared by N plots": how many plots this ONE record covers, when it covers two
    /// or more. Every quantity and rupee on it is the WHOLE record's: it is shown on each of those plots and counted once,
    /// never repeated or divided per plot (P4, P7). The count is the record's as stored: it stays when
    /// <see cref="PlotIds"/> reaches a chosen-plots seat narrowed to his plots, so what he sees is never read as all his
    /// plot's. LEFT OUT when the record names one plot or the whole farm (P11).
    /// </summary>
    [property: System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)]
    int? SharedPlotCount = null,

    /// <summary>
    /// spec: D-205 (register S4, audit A7, A8) — the weather stored with this record, when it was observed on the record's
    /// own day by a named provider (<see cref="Services.RecordWeather"/>). Only the pull loads it. LEFT OUT otherwise:
    /// absent states nothing, and the phone keeps what it holds.
    /// </summary>
    [property: System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)]
    WeatherStampDto? WeatherStamp = null,

    /// <summary>
    /// spec: D-205 (register S4 slice 2) — each plot's OWN context of a record over several plots, in the record's plot order
    /// (<see cref="DailyLogPlotEntryDto"/>): its season, crop, day, stage and each work line's schedule verdict there, only where
    /// the server knows it. Never a quantity or money. <c>null</c> (key left out) = no statement (a record of one plot or the whole
    /// farm, and every answer but the pull): the phone keeps what it holds. <c>[]</c> = the server holds none for this record.
    /// A chosen-plots seat gets only its plots'; what a schedule says (day 0, day, stage, verdicts) goes only to a reader who sees
    /// the farm's overview (<see cref="Services.ReadScopeProjection.PlotSchedules"/>), whatever is followed now.
    /// </summary>
    [property: System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)]
    IReadOnlyList<DailyLogPlotEntryDto>? PlotEntries = null,

    /// <summary>
    /// spec: r18-build-plan-2026-12-31 (F9) — only on the answer to the save of this record: a task given to the speaker that the
    /// note tells of (<see cref="HandedTaskAnswerDto"/>), either marked done by the server (<c>closed</c>) or only to be asked
    /// about (<c>ask</c>). <c>null</c> (key left out) = nothing to say, and on every other answer (the pull, a replay through
    /// another door): an older phone reads exactly what it read before.
    /// </summary>
    [property: System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)]
    HandedTaskAnswerDto? HandedTask = null);

/// <summary>
/// spec: plr-d10 (lane F1) — one stored content row on the wire.
/// </summary>
/// <param name="Version">The record version this content was stored at (&lt;= the log's).</param>
/// <param name="Schema">The document format.</param>
/// <param name="Document">The document itself, verbatim.</param>
/// <param name="AmountsWithheld">
/// lane MU-3 fix 1 (F8) — <c>true</c> when this copy was sent WITHOUT the amounts it states (a reader who does
/// not see the farm's money). The phone keeps it with the record and says so in an edit
/// (<c>revise_log_content.amountsWithheld</c>), so the server carries the amounts forward. Additive; absent =
/// the copy is whole.
/// </param>
public sealed record LogContentDto(int Version, int Schema, System.Text.Json.JsonElement Document, bool? AmountsWithheld = null);
