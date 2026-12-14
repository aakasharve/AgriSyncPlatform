using AgriSync.BuildingBlocks.Domain;
using AgriSync.SharedKernel.Contracts.Ids;
using AgriSync.SharedKernel.Contracts.Roles;
using ShramSafal.Domain.Common;
using ShramSafal.Domain.Events;
using ShramSafal.Domain.Location;
using ShramSafal.Domain.RecordPrivacy;

namespace ShramSafal.Domain.Logs;

public sealed class DailyLog : Entity<Guid>
{
    private readonly List<LogTask> _tasks = [];
    private readonly List<VerificationEvent> _verificationEvents = [];
    private readonly List<Guid> _plotIds = [];
    private readonly List<Guid> _formerPlotIds = [];

    private DailyLog() : base(Guid.Empty) { } // EF Core

    private DailyLog(
        Guid id,
        FarmId farmId,
        DailyLogScope scope,
        IReadOnlyCollection<Guid> plotIds,
        Guid? plotId,
        Guid? cropCycleId,
        UserId operatorUserId,
        DateOnly logDate,
        string? idempotencyKey,
        LocationSnapshot? location,
        DateTime createdAtUtc,
        Provenance provenance,
        Guid? sourceAiJobId)
        : base(id)
    {
        // FIRST line of defence (LABOUR_PHASE2 P2.1). The ck_daily_logs_scope
        // CHECK constraint is the second. This guard runs on the ONLY path that
        // constructs a new DailyLog, so an invalid scope/plot combination is
        // unconstructible — not merely rejected at the database boundary.
        // EF Core materialises through the parameterless ctor above, so loading
        // a legacy row never runs this.
        EnsureScopeInvariant(scope, plotIds, plotId, cropCycleId);

        FarmId = farmId;
        Scope = scope;
        _plotIds.AddRange(plotIds);
        PlotId = plotId;
        CropCycleId = cropCycleId;
        OperatorUserId = operatorUserId;
        LogDate = logDate;
        IdempotencyKey = idempotencyKey;
        CreatedAtUtc = createdAtUtc;
        ModifiedAtUtc = createdAtUtc;
        Location = location;
        Provenance = provenance;
        SourceAiJobId = sourceAiJobId;
    }

    public FarmId FarmId { get; private set; }

    /// <summary>
    /// What the farmer asserted about WHERE this happened. Explicit rather than
    /// inferred from <see cref="PlotIds"/> cardinality, so a reader five years
    /// from now never has to know a convention to interpret the row.
    /// </summary>
    public DailyLogScope Scope { get; private set; } = DailyLogScope.Plot;

    /// <summary>
    /// The canonical spatial assertion: exactly one plot when
    /// <see cref="Scope"/> is <see cref="DailyLogScope.Plot"/>, two or more when
    /// <see cref="DailyLogScope.MultiPlot"/>, and EMPTY — never a sentinel — when
    /// <see cref="DailyLogScope.Farm"/>.
    /// </summary>
    public IReadOnlyCollection<Guid> PlotIds => _plotIds.AsReadOnly();

    /// <summary>
    /// Compatibility projection of the single-plot case: populated ONLY when
    /// <see cref="Scope"/> is <see cref="DailyLogScope.Plot"/>, and then always
    /// equal to the single member of <see cref="PlotIds"/>. Null for every other
    /// scope — a plot-less log has no plot, and we do not invent one.
    /// </summary>
    public Guid? PlotId { get; private set; }

    public Guid? CropCycleId { get; private set; }
    public UserId OperatorUserId { get; private set; }
    public UserId CreatedByUserId => OperatorUserId;
    public DateOnly LogDate { get; private set; }
    public string? IdempotencyKey { get; private set; }
    public DateTime CreatedAtUtc { get; private set; }
    public DateTime ModifiedAtUtc { get; private set; }
    public LocationSnapshot? Location { get; private set; }
    public Provenance Provenance { get; private set; } = null!;
    public Guid? SourceAiJobId { get; private set; }

    // ── SARVAM_PRIMARY_VOICE_PIPELINE_2026-05-21 Task 1.6 ────────────────
    // ADR-DS-015 §C forward-compat seam for the future multi-evidence
    // consumer (m2m). Today this column carries
    // [{type: 'voice', voice_capture_id: ...}]; tomorrow it carries
    // weather/GPS/OCR/UPI evidence references. Persisted as a jsonb
    // string with a default empty array; ADR-DS-015 also requires the
    // column to describe immutable facts only (no mutable state) so the
    // future event-sourced migration is non-destructive.
    public string EvidenceSourcesJson { get; private set; } = "[]";

    /// <summary>
    /// spec: plr-d10 (I27) — the server's id of the recording this log was saved from (the
    /// archive id <c>ssf.voice_clips_retained.clip_id</c> uses), as the phone stated it when
    /// it created the log. Null for typed entries, for logs from phones that never send it,
    /// and for the extra plots of one recording (only the log carrying his words is linked).
    ///
    /// <para><b>A pointer, not permission.</b> Whether anyone may hear the recording is
    /// decided at replay time (<c>GetLogOriginalVoiceHandler</c>): the clip must belong to
    /// this log's speaker, his "keep original voice" switch must be ON under the current
    /// words, and the listener must be allowed to review THIS record.</para>
    /// </summary>
    public Guid? VoiceClipId { get; private set; }

    /// <summary>
    /// spec: plr-d10 (I27; founder D-46 §3-4) — the record's version: 1 at creation, +1 for
    /// every change to what the record says (a task added, a headcount or duration
    /// corrected). An owner confirmation records the version it covered
    /// (<see cref="VerificationEvent.ConfirmedLogVersion"/>), so "which version did he
    /// confirm" is answerable for ever. Verification events do not move it: a confirmation
    /// is about the record, not part of it.
    /// </summary>
    public int ContentVersion { get; private set; } = 1;

    /// <summary>The value <see cref="CaptureScope"/> holds for a record saved at the हजेरी door.</summary>
    public const string CaptureScopeLabour = "labour";

    /// <summary>
    /// spec: plr-d10 (lane F1, review N12) — the door a record was saved at, when it is the हजेरी
    /// (labour) door: <see cref="CaptureScopeLabour"/>. NULL for every other save AND for every
    /// record written before this was kept (not known; nothing is back-filled, doctrine P4). A
    /// labour-door record holds labour only (B002), so its details are never revised.
    /// </summary>
    public string? CaptureScope { get; private set; }

    /// <summary>True when the record is known to have been saved at the हजेरी door.</summary>
    public bool WasCapturedAtLabourDoor =>
        string.Equals(CaptureScope, CaptureScopeLabour, StringComparison.Ordinal);

    /// <summary>Records that this log was saved at the हजेरी door. Set once, at creation.</summary>
    public void MarkCapturedAtLabourDoor() => CaptureScope = CaptureScopeLabour;

    /// <summary>
    /// spec: trusted-control-room-2026-11-20 (control-room pilot plan v2, Task T5) — what the phone said about this record and the
    /// phone-only SAMPLE plots (<c>features/plots/samplePlots.ts</c>): <c>true</c> = it was spoken or typed on a sample plot (the phone
    /// moved it to the whole farm, so its place says nothing), and the pilot counts it as practice, never as real work.
    /// <c>false</c> = the phone said it was not. <c>null</c> = not said: every record from a phone older than this and every record
    /// written before this was kept (not known; nothing is back-filled, doctrine P4).
    /// </summary>
    public bool? FromSamplePlot { get; private set; }

    /// <summary>
    /// Records what the phone said about a sample plot (<see cref="FromSamplePlot"/>). Set once, at creation, before the record's own save
    /// (a fact about its capture, P1): stating it again with the same answer changes nothing, and a different answer is refused.
    /// </summary>
    public void StateFromSamplePlot(bool fromSamplePlot)
    {
        if (FromSamplePlot is { } said && said != fromSamplePlot)
        {
            throw new InvalidOperationException("This record already says whether it was made on a sample plot.");
        }

        FromSamplePlot = fromSamplePlot;
    }

    /// <summary>
    /// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (pilot lane PERM; founder 27 Nov follow-ups 1 and 2) - who may see the MONEY this record
    /// states (crew totals and wages, input / machine / expense amounts, money words). <c>null</c> = its normal readers (every record made while the
    /// farm's money was not private, and every record older than this). <see cref="RecordAudience.OnlyMe"/> = the farm's registrant and the record's
    /// maker only: stamped when the record ARRIVED while the farm's "पैशांच्या नोंदी फक्त मला दिसू दे" was on, in the same save as the record (P1),
    /// and never moved by a later change of that switch. The WORK itself stays visible exactly as its audience says.
    /// </summary>
    public RecordAudience? MoneyAudience { get; private set; }

    /// <summary>pilot lane PERM - the record was made while the farm's money was private. Set once, at creation, before the record's first save.</summary>
    public void MarkMoneyPrivateAtCreation() => MoneyAudience = RecordAudience.OnlyMe;

    /// <summary>pilot lane PERM - its money is seen only by the farm's registrant and its maker.</summary>
    public bool MoneyIsPrivate => MoneyAudience == RecordAudience.OnlyMe;

    /// <summary>
    /// spec: plr-d10 lane PRV (founder D-26) — who may see this record, as the farm's primary account holder chose it.
    /// <see cref="RecordAudience.Team"/> (the default, exactly today's behaviour) for every record until he
    /// narrows it; nothing at capture ever asks (P9).
    /// </summary>
    public RecordAudience Audience { get; private set; } = RecordAudience.Team;

    /// <summary>lane PRV — when the audience last changed; <c>null</c> when it never did.</summary>
    public DateTime? AudienceChangedAtUtc { get; private set; }

    /// <summary>
    /// spec: plr-d10 lane MU-4 fix pass 1 (M2) — when the record last moved to another PLACE (another set of plots, or
    /// to / from the whole farm); <c>null</c> when it never did. Stamped like an audience change (<see cref="AudienceStamp"/>):
    /// a move changes who may see it, so a person whose plots it left is told (the pull's withdrawn list) and a person
    /// whose plots it reached gets it with its photos and corrections.
    /// </summary>
    public DateTime? PlaceChangedAtUtc { get; private set; }

    /// <summary>
    /// lane MU-4 fix pass 1 (M2) — every plot this record stood on before a move (a set that only grows; none for a record
    /// never moved off a plot). Content-free: it decides only who is told the record left his plots.
    /// </summary>
    public IReadOnlyCollection<Guid> FormerPlotIds => _formerPlotIds.AsReadOnly();

    /// <summary>
    /// lane PRV — the primary account holder narrowed or widened who sees this record. Moves the record past every
    /// phone's cursor (<see cref="AudienceStamp"/>) and nothing else: what the record says, its version and its
    /// confirmations are untouched (P3). Who may set it is the caller's rule, not the record's.
    /// </summary>
    public void SetAudience(RecordAudience audience, DateTime changedAtUtc)
    {
        if (!Enum.IsDefined(audience))
        {
            throw new ArgumentOutOfRangeException(nameof(audience), audience, "Unknown audience.");
        }

        Audience = audience;
        ModifiedAtUtc = AudienceStamp.NextModified(ModifiedAtUtc, changedAtUtc);
        AudienceChangedAtUtc = ModifiedAtUtc;
    }

    public IReadOnlyCollection<LogTask> Tasks => _tasks.AsReadOnly();

    // ── spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (lane L2 BIND round 2, review B1; doctrine P3) ──────────────
    // WHICH LINES ARE LIVE. A task line is never deleted or rewritten: when a revision of the record's content removes or
    // restates an item, the item's earlier line stays stored and is SUPERSEDED. Which lines those are is not a column (no
    // UPDATE marks a line): it is read from the record's stored content versions (TaskLineSupersession, Application), and
    // whoever loads the record states it here (the repository, on every load; the revision handler, after it stages a version).
    // Tasks is every line ever written (history); LiveTasks is what the record says NOW. Every reader that shows, counts or
    // matches work reads LiveTasks. Not persisted: it is derived truth, the same on every load.
    private HashSet<Guid> _supersededTaskIds = [];

    /// <summary>The task lines the record's CURRENT content stands for, plus every line no content version ever stood for.</summary>
    public IReadOnlyCollection<LogTask> LiveTasks =>
        _supersededTaskIds.Count == 0
            ? _tasks.AsReadOnly()
            : _tasks.Where(t => !_supersededTaskIds.Contains(t.Id)).ToList().AsReadOnly();

    /// <summary>Is this line superseded by a later version of the record's content?</summary>
    public bool IsTaskSuperseded(Guid taskId) => _supersededTaskIds.Contains(taskId);

    /// <summary>States which of this record's lines are superseded (replaces what was stated before). Changes nothing stored.</summary>
    public void NoteSupersededTasks(IEnumerable<Guid> supersededTaskIds)
    {
        ArgumentNullException.ThrowIfNull(supersededTaskIds);
        _supersededTaskIds = [.. supersededTaskIds];
    }
    public IReadOnlyCollection<VerificationEvent> VerificationEvents => _verificationEvents.AsReadOnly();

    public VerificationStatus CurrentVerificationStatus =>
        _verificationEvents
            .OrderBy(v => v.OccurredAtUtc)
            .Select(v => v.Status)
            .DefaultIfEmpty(VerificationStatus.Draft)
            .Last();

    public VerificationStatus? LastVerificationStatus => CurrentVerificationStatus;

    /// <summary>
    /// Plot-scoped log: the farmer named exactly one plot and its crop cycle.
    /// </summary>
    /// <remarks>
    /// The signature is UNCHANGED from Labour V1, deliberately — every existing
    /// call site keeps compiling and keeps meaning exactly what it meant before.
    /// <see cref="DailyLogScope"/> is not a parameter here because this factory
    /// can only ever produce <see cref="DailyLogScope.Plot"/>; the other two
    /// scopes have their own factories, so no caller can pair a scope with a
    /// plot reference that contradicts it.
    /// </remarks>
    public static DailyLog Create(
        Guid id,
        FarmId farmId,
        Guid plotId,
        Guid cropCycleId,
        UserId operatorUserId,
        DateOnly logDate,
        string? idempotencyKey,
        LocationSnapshot? location,
        DateTime createdAtUtc,
        Provenance? provenance = null,
        Guid? sourceAiJobId = null)
        => CreateCore(
            id,
            farmId,
            DailyLogScope.Plot,
            [plotId],
            plotId,
            cropCycleId,
            operatorUserId,
            logDate,
            idempotencyKey,
            location,
            createdAtUtc,
            provenance,
            sourceAiJobId);

    /// <summary>
    /// Multi-plot log (founder decision O-2): ONE shared engagement whose context
    /// contains several plots. Never fanned out into one row per plot — that is
    /// what inflates headcount today.
    /// </summary>
    /// <remarks>
    /// Takes no <c>plotId</c> and no <c>cropCycleId</c> parameter at all, so a
    /// multi-plot log cannot be given a single-plot identity by mistake.
    /// Cross-cycle attribution is deferred by decision, not by oversight.
    /// </remarks>
    public static DailyLog CreateForMultiPlot(
        Guid id,
        FarmId farmId,
        IReadOnlyCollection<Guid> plotIds,
        UserId operatorUserId,
        DateOnly logDate,
        string? idempotencyKey,
        LocationSnapshot? location,
        DateTime createdAtUtc,
        Provenance? provenance = null,
        Guid? sourceAiJobId = null)
        => CreateCore(
            id,
            farmId,
            DailyLogScope.MultiPlot,
            plotIds,
            plotId: null,
            cropCycleId: null,
            operatorUserId,
            logDate,
            idempotencyKey,
            location,
            createdAtUtc,
            provenance,
            sourceAiJobId);

    /// <summary>
    /// संपूर्ण शेत — a farm-wide log. The farmer named no plot, so this factory
    /// accepts no plot reference of any kind. There is no parameter through
    /// which a fabricated plot or crop cycle could enter.
    /// </summary>
    public static DailyLog CreateForFarm(
        Guid id,
        FarmId farmId,
        UserId operatorUserId,
        DateOnly logDate,
        string? idempotencyKey,
        LocationSnapshot? location,
        DateTime createdAtUtc,
        Provenance? provenance = null,
        Guid? sourceAiJobId = null)
        => CreateCore(
            id,
            farmId,
            DailyLogScope.Farm,
            [],
            plotId: null,
            cropCycleId: null,
            operatorUserId,
            logDate,
            idempotencyKey,
            location,
            createdAtUtc,
            provenance,
            sourceAiJobId);

    private static DailyLog CreateCore(
        Guid id,
        FarmId farmId,
        DailyLogScope scope,
        IReadOnlyCollection<Guid> plotIds,
        Guid? plotId,
        Guid? cropCycleId,
        UserId operatorUserId,
        DateOnly logDate,
        string? idempotencyKey,
        LocationSnapshot? location,
        DateTime createdAtUtc,
        Provenance? provenance,
        Guid? sourceAiJobId)
    {
        var effectiveProvenance = provenance ?? Provenance.Manual("unknown");

        var log = new DailyLog(
            id,
            farmId,
            scope,
            plotIds,
            plotId,
            cropCycleId,
            operatorUserId,
            logDate,
            idempotencyKey,
            location,
            createdAtUtc,
            effectiveProvenance,
            sourceAiJobId);

        log.Raise(new DailyLogCreatedEvent(
            Guid.NewGuid(),
            createdAtUtc,
            id,
            farmId,
            scope,
            log.PlotIds,
            plotId,
            cropCycleId,
            logDate));

        return log;
    }

    /// <summary>
    /// The scope invariant, stated once. A FULL mirror of
    /// <c>ck_daily_logs_scope</c> — every clause the database enforces is
    /// enforced here first, so an invalid combination is unconstructible rather
    /// than merely rejected at the database boundary.
    /// </summary>
    /// <remarks>
    /// Two clauses are worth naming because losing either re-opens a real hole:
    /// <list type="bullet">
    /// <item>a plot-scoped log's <see cref="CropCycleId"/> must be SET — the
    /// column was <c>NOT NULL</c> for the whole life of the table and only the
    /// FARM-wide case needed that relaxed, so <c>ck_daily_logs_scope</c> restates
    /// it per-scope and this mirrors it;</item>
    /// <item>a plot-scoped log's compatibility <see cref="PlotId"/> must BE the
    /// single member of <see cref="PlotIds"/>, not merely non-null — otherwise a
    /// reader using one and a reader using the other return different plots for
    /// the same log.</item>
    /// </list>
    /// One rule here is still domain-ONLY and has no SQL counterpart:
    /// distinctness of <paramref name="plotIds"/>. <c>cardinality(plot_ids) >= 2</c>
    /// is satisfied by <c>{A,A}</c>, which is one plot written twice, not two
    /// plots. Stating that in the CHECK would need an ARRAY-to-set subquery; the
    /// domain is the cheaper and clearer place for it, so this guard is the ONLY
    /// thing standing between a raw-SQL fixture and a duplicate-plot MultiPlot row.
    /// </remarks>
    private static void EnsureScopeInvariant(
        DailyLogScope scope,
        IReadOnlyCollection<Guid> plotIds,
        Guid? plotId,
        Guid? cropCycleId)
    {
        ArgumentNullException.ThrowIfNull(plotIds);

        if (plotIds.Distinct().Count() != plotIds.Count)
        {
            throw new ArgumentException(
                "Plot ids must be distinct — a repeated plot is not a second plot.",
                nameof(plotIds));
        }

        var satisfied = scope switch
        {
            DailyLogScope.Plot =>
                plotIds.Count == 1 && plotId.HasValue && plotIds.First() == plotId.Value
                && cropCycleId.HasValue,
            DailyLogScope.MultiPlot =>
                plotIds.Count >= 2 && !plotId.HasValue && !cropCycleId.HasValue,
            DailyLogScope.Farm =>
                plotIds.Count == 0 && !plotId.HasValue && !cropCycleId.HasValue,
            _ => false,
        };

        if (!satisfied)
        {
            throw new ArgumentException(
                $"Scope '{scope}' is not consistent with {plotIds.Count} plot id(s), " +
                $"plotId={(plotId.HasValue ? "set" : "null")}, " +
                $"cropCycleId={(cropCycleId.HasValue ? "set" : "null")}.",
                nameof(scope));
        }
    }

    public LogTask AddTask(
        Guid taskId,
        string activityType,
        string? notes,
        DateTime occurredAtUtc,
        ExecutionStatus executionStatus = ExecutionStatus.Completed,
        string? deviationReasonCode = null,
        string? deviationNote = null)
    {
        if (string.IsNullOrWhiteSpace(activityType))
        {
            throw new ArgumentException("Activity type is required.", nameof(activityType));
        }

        var task = new LogTask(taskId, Id, activityType.Trim(), notes?.Trim(), occurredAtUtc, executionStatus, deviationReasonCode, deviationNote);
        _tasks.Add(task);
        MoveClockForward(occurredAtUtc);
        return task;
    }

    /// <summary>
    /// LABOUR_PHASE2 Phase 3 — a labour engagement anchored to this log was
    /// corrected in place, so THIS log's modification clock moves.
    /// </summary>
    /// <remarks>
    /// <para><b>Without this, a correction is invisible to a second device and
    /// every test still passes.</b> <c>ssf.labour_assignments</c> has no
    /// <c>modified_at_utc</c> and <c>CorrectLabourHandler</c> mutates the row IN
    /// PLACE — that in-place mutation is what lets every reader see corrected truth
    /// without knowing corrections exist. But <c>/sync/pull</c> is a delta on
    /// <c>daily_logs.modified_at_utc</c>. So a correction would persist perfectly on
    /// the server, be reported as applied, and never reach Phone B.</para>
    ///
    /// <para><b>It records nothing about labour.</b> There is no labour state on
    /// this aggregate and none is added here: the method moves one timestamp, which
    /// is precisely what "something about this log changed" means to the sync
    /// cursor. Named for the event rather than the field so it can never become the
    /// general <c>Update</c>/<c>SetModifiedAt</c> this class deliberately does not
    /// have — and so a reader of the correction handler can see WHY the clock moved.</para>
    ///
    /// <para><b>Monotonic.</b> The clock only ever moves FORWARD. Assigning a
    /// smaller value would drop the log below a device's existing cursor and hide
    /// the very correction this exists to deliver, so a stale or skewed timestamp
    /// is ignored rather than obeyed.</para>
    /// </remarks>
    /// <summary>
    /// spec: plr-d10 lane PRV fix pass 1 (L6) — every stamp moves the record's clock FORWARD only. A phone's capture time
    /// (a task line, a location, a verification) can be older than the record's last stamp — an audience change is
    /// stamped past every cursor that read the record before it — and obeying it would drop the record back below
    /// those cursors, so the change would never reach a phone that already passed them.
    /// </summary>
    private void MoveClockForward(DateTime atUtc)
    {
        if (atUtc > ModifiedAtUtc)
        {
            ModifiedAtUtc = atUtc;
        }
    }

    /// <summary>
    /// spec: D-205 (register S4 slice 2) — this record's per-plot context rows (<see cref="DailyLogPlotEntry"/>) were written or
    /// changed, so the sync cursor must carry the record to every phone, including one that pulled it just before they were written.
    /// Only the clock moves, strictly forward and never onto a whole second (<see cref="AudienceStamp.NextModified"/>): what he said
    /// did not change, so its version does not.
    /// </summary>
    public void MarkPlotContextDerived(DateTime derivedAtUtc) =>
        ModifiedAtUtc = AudienceStamp.NextModified(ModifiedAtUtc, derivedAtUtc);

    public void MarkLabourCorrected(DateTime correctedAtUtc)
    {
        if (correctedAtUtc > ModifiedAtUtc)
        {
            ModifiedAtUtc = correctedAtUtc;
        }
    }

    /// <summary>
    /// spec: plr-d10 (lane F1) — what Sathi understood for this log was stored or changed
    /// (<see cref="DailyLogContent"/>), so the sync cursor must carry the log to every phone.
    /// Same rule as <see cref="MarkLabourCorrected"/>: the clock only moves FORWARD, never back.
    /// It also undoes the one backward step a task line can take: <see cref="AddTask"/> stamps the
    /// phone's capture time, which is earlier than the server's own save.
    /// </summary>
    public void MarkContentRevised(DateTime revisedAtUtc)
    {
        if (revisedAtUtc > ModifiedAtUtc)
        {
            ModifiedAtUtc = revisedAtUtc;
        }
    }

    /// <summary>
    /// spec: plr-d10 (lane OF-S; founder TAP-1, D-61 = 5A) — the farmer moved this SAVED record to another place
    /// and/or another day ("प्लॉट बदला" / "दिवस बदला"). The record stays ONE record: the same id, so every part
    /// that hangs off it by <c>daily_log_id</c> (task lines, the content versions, labour engagements, verification
    /// history) moves with it without being touched.
    ///
    /// <para><b>The scope invariant holds here exactly as at creation</b> (<see cref="EnsureScopeInvariant"/>): a
    /// plot-scoped record must carry its crop cycle, a multi-plot or farm-wide one carries none. The caller resolves
    /// the cycle (the season on the target plot that covers the day); this method never invents one.</para>
    ///
    /// <para><b>A change to what the record says.</b> Its version moves on (<see cref="NoteContentChanged"/>) so a
    /// second move made from the older version is recognisably stale, and the caller re-opens a confirmed day the
    /// same way a content revision does. The clock only moves forward (the pull is a delta on it).</para>
    /// </summary>
    public void MoveTo(
        DailyLogScope scope,
        IReadOnlyCollection<Guid> plotIds,
        Guid? plotId,
        Guid? cropCycleId,
        DateOnly logDate,
        DateTime movedAtUtc)
    {
        EnsureScopeInvariant(scope, plotIds, plotId, cropCycleId);

        var placeBefore = PlacePlotIds();
        Scope = scope;
        _plotIds.Clear();
        _plotIds.AddRange(plotIds);
        PlotId = plotId;
        CropCycleId = cropCycleId;
        LogDate = logDate;
        NoteContentChanged();
        var placeAfter = PlacePlotIds();
        if (!placeBefore.SetEquals(placeAfter))
        {
            // lane MU-4 fix pass 1 (M2) — a new PLACE changes who may see it: remember where it stood and stamp the
            // move past every cursor, exactly as an audience change is stamped.
            _formerPlotIds.AddRange(placeBefore.Where(p => !_formerPlotIds.Contains(p)).Order());
            ModifiedAtUtc = AudienceStamp.NextModified(ModifiedAtUtc, movedAtUtc);
            PlaceChangedAtUtc = ModifiedAtUtc;
        }
        else if (movedAtUtc > ModifiedAtUtc)
        {
            ModifiedAtUtc = movedAtUtc;
        }
    }

    /// <summary>lane MU-4 fix pass 1 (M2) — the plots this record stands on (none for the whole farm).</summary>
    private HashSet<Guid> PlacePlotIds() =>
        Scope == DailyLogScope.Farm
            ? []
            : (_plotIds.Count > 0 ? _plotIds : PlotId is { } one ? [one] : []).Where(p => p != Guid.Empty).ToHashSet();

    /// <summary>
    /// spec: D-205 (register S4) — does this record belong on <paramref name="plotId"/>'s page? Yes for the one plot of a
    /// plot record and for EVERY plot of a record over several plots. A whole-farm record names no plot. A reader that shows
    /// records per plot asks this, never <see cref="PlotId"/> alone (which is empty for a record over several plots).
    /// </summary>
    public bool NamesPlot(Guid plotId) => plotId != Guid.Empty && PlacePlotIds().Contains(plotId);

    /// <summary>spec: plr-d10 register G66 (P3, P4) - was this record moved off <paramref name="plotId"/> and does not stand on it now?</summary>
    public bool HasLeftPlot(Guid plotId) => _formerPlotIds.Contains(plotId) && !NamesPlot(plotId);

    /// <summary>
    /// spec: D-205 — how many plots share this ONE record (two or more), or <c>null</c> when it is not shared (one plot, or
    /// the whole farm). Its quantities and money are the shared record's: they exist once, and no plot has a part of its own
    /// until someone states one (P4, P7).
    /// </summary>
    public int? SharedPlotCount() => PlacePlotIds().Count is var count && count >= 2 ? count : null;

    /// <summary>True when the record already sits exactly here: this scope, these plots, this cycle and this day.</summary>
    public bool IsPlacedAt(DailyLogScope scope, IReadOnlyCollection<Guid> plotIds, Guid? cropCycleId, DateOnly logDate) =>
        Scope == scope
        && CropCycleId == cropCycleId
        && LogDate == logDate
        && _plotIds.Count == plotIds.Count
        && _plotIds.All(plotIds.Contains);

    public void AttachLocation(LocationSnapshot location)
    {
        if (Location is not null)
        {
            throw new InvalidOperationException("Location is immutable once attached.");
        }

        Location = location;
        MoveClockForward(location.CapturedAtUtc);
    }

    public VerificationEvent Edit(
        Guid verificationEventId,
        UserId editedByUserId,
        DateTime occurredAtUtc,
        string? reason = "Edited")
    {
        var editMarker = new VerificationEvent(
            verificationEventId,
            Id,
            VerificationStatus.Draft,
            string.IsNullOrWhiteSpace(reason) ? "Edited" : reason.Trim(),
            editedByUserId,
            occurredAtUtc);

        _verificationEvents.Add(editMarker);
        MoveClockForward(occurredAtUtc);
        return editMarker;
    }

    /// <param name="hasConfirmAuthority">
    /// spec: 2026-08-25-prod-cutover-waves — founder ruling 2026-08-27,
    /// <i>"if the owner has given that access to him then yes"</i>. The caller's
    /// EXPLICIT <c>can_manage_labour_records</c> grant on this log's farm, resolved by
    /// <c>LabourManagementGate</c> before it gets here (the Domain has no database, and
    /// doctrine E2 says it must not acquire one). It opens the single
    /// <c>Confirmed → Verified</c> edge and nothing else — see
    /// <see cref="VerificationStateMachine.CanTransitionWithRole(VerificationStatus, VerificationStatus, AppRole, bool)"/>.
    ///
    /// <para>Defaults to <c>false</c> so that every pre-existing caller — the seeder,
    /// the backfill, the self-attestation path — keeps the role-only behaviour it had.
    /// A caller that has not looked the grant up must not imply one.</para>
    /// </param>
    public VerificationEvent Verify(
        Guid verificationEventId,
        VerificationStatus status,
        string? reason,
        AppRole callerRole,
        UserId verifiedByUserId,
        DateTime occurredAtUtc,
        bool hasConfirmAuthority = false)
    {
        var currentStatus = CurrentVerificationStatus;
        if (!VerificationStateMachine.CanTransitionWithRole(
                currentStatus, status, callerRole, hasConfirmAuthority))
        {
            throw new InvalidOperationException("Transition not allowed for role.");
        }

        if (status == VerificationStatus.Disputed && string.IsNullOrWhiteSpace(reason))
        {
            throw new ArgumentException("Reason is required when disputing a log.", nameof(reason));
        }

        var verification = new VerificationEvent(
            verificationEventId,
            Id,
            status,
            reason,
            verifiedByUserId,
            occurredAtUtc);

        _verificationEvents.Add(verification);
        MoveClockForward(occurredAtUtc);

        Raise(new LogVerifiedEvent(
            Guid.NewGuid(),
            occurredAtUtc,
            Id,
            status,
            verifiedByUserId));

        return verification;
    }

    /// <summary>
    /// spec: dfes-companion-2026-07-11 (wave-1.4) — the marker stamped on the INTERMEDIATE
    /// <see cref="VerificationStatus.Confirmed"/> event that
    /// <see cref="VerifyReachingTarget"/> emits when the target is two hops away.
    ///
    /// <para>Same purpose as <see cref="SelfAttestationReason"/>: the ledger must be able to
    /// tell an event a human produced from one the machine produced on the way somewhere. An
    /// owner who taps "approve" on a foreman's Draft log presses ONE button; the FSM requires
    /// TWO events. Without this marker the resulting <c>Confirmed</c> row is indistinguishable
    /// from a separate, deliberate act of confirmation that never happened.</para>
    ///
    /// <para>Machine-readable and stable. Do not localise it, do not reword it.</para>
    /// </summary>
    public const string EnRouteConfirmReason = "confirmed-en-route";

    /// <summary>
    /// spec: dfes-companion-2026-07-11 (wave-1.3) — the marker stamped on
    /// <see cref="VerificationEvent.Reason"/> for BOTH events
    /// <see cref="TrySelfVerifyAsCreator"/> emits.
    ///
    /// <para><b>Why a constant and not <c>null</c>.</b> A self-attestation is a weaker
    /// claim than a second person's approval: the same human recorded the day and
    /// vouched for it. Today the pilot accepts that trade — an owner's word about his
    /// own farm is the best evidence that exists. If it is ever tightened (an
    /// attestation from the creator no longer authorises a payout, say), the question
    /// asked of the data will be "which Verified logs were only ever self-attested?"
    /// With <c>null</c> in this column that question is UNANSWERABLE after the fact —
    /// every attestation, self and second-party, looks identical. With this marker it
    /// is a one-line predicate over a column that already exists (the Disputed path
    /// requires <c>reason</c>, so this is ZERO schema change).</para>
    ///
    /// <para>The value is deliberately machine-readable and stable. Do not localise it,
    /// do not reword it — anything that reads it is looking for this exact string.</para>
    /// </summary>
    public const string SelfAttestationReason = "self-attested-at-creation";

    /// <summary>
    /// spec: dfes-companion-2026-07-11 (wave-1.5) — the marker stamped on both events
    /// <see cref="TrySelfVerifyAsCreator"/> emits when it is called by the ONE-TIME
    /// BACKFILL over days recorded before wave-1.3 shipped.
    ///
    /// <para><b>Why it is not <see cref="SelfAttestationReason"/>.</b> Those two markers
    /// describe genuinely different acts and must never be conflated. A row carrying
    /// <see cref="SelfAttestationReason"/> means: at the moment this farmer saved this
    /// day, the server derived his authority and he attested to it. A row carrying THIS
    /// marker means: nobody attested to anything at the time — the server reconstructed,
    /// weeks later, an attestation the farmer would have made had wave-1.3 existed. That
    /// is a defensible repair (the same person, the same authority, the same farm, and
    /// he has been looking at the day as his own ever since) but it is a WEAKER claim
    /// than a live one, and the ledger has to be able to say which it is holding.</para>
    ///
    /// <para><b>What it buys.</b> The backfill is a bulk write over a pilot's history.
    /// If it is ever found to have over-reached, "undo exactly the rows this backfill
    /// created, and nothing a human actually did" is a one-line predicate on this
    /// column. With <see cref="SelfAttestationReason"/> on both, the reconstructed rows
    /// would be permanently indistinguishable from the real ones and the backfill would
    /// be IRREVERSIBLE — the Cofounder Oath's "reversible by default" spent for the sake
    /// of reusing a string.</para>
    ///
    /// <para>Machine-readable and stable. Do not localise it, do not reword it.</para>
    /// </summary>
    public const string BackfilledAttestationReason = "self-attested-backfilled";

    /// <summary>
    /// spec: plr-d10-redesign-real-integration-2026-10-25 (I13) — FOUNDER DECISION
    /// 2026-09-02: a voice log is saved the moment the parse succeeds, with no Save tap,
    /// and "ShramSafal captured his statement" must never be confused with "the farmer
    /// reviewed it". This is the marker on the ONE <see cref="VerificationStatus.Draft"/>
    /// event <see cref="MarkAutoSavedFromVoice"/> writes for such a log.
    ///
    /// <para><b>Why a Draft event and not Confirmed.</b> Draft is the only status that
    /// claims nothing: "recorded, nobody has reviewed it yet". Confirmed would read on the
    /// phone as "he confirmed it", and would move a foreman's log out of the place an
    /// owner's review looks for it. No status or FSM edge is added.</para>
    ///
    /// <para><b>What it closes.</b> While this marker is on a log,
    /// <see cref="TrySelfVerifyAsCreator"/> refuses — at creation, after a task is added
    /// (<c>AddLogTaskHandler</c>) and in the one-time backfill alike. The only way such a
    /// log reaches <see cref="VerificationStatus.Verified"/> is a person's own verify act
    /// (<see cref="VerifyReachingTarget"/>), credited to that person.</para>
    ///
    /// <para>Machine-readable and stable. Do not localise it, do not reword it.</para>
    /// </summary>
    public const string AutoSavedFromVoiceReason = "auto-saved-from-voice";

    /// <summary>
    /// spec: plr-d10 (I13) — the creation marker <see cref="MarkAutoSavedFromVoice"/> wrote,
    /// or <c>null</c> when this log was not saved straight from a voice parse.
    ///
    /// <para><b>Only the creation marker counts, never the reason text alone.</b>
    /// <c>VerifyLogHandler</c> passes a client's free-text reason into every event it
    /// writes, and <c>Draft → Confirmed</c> / <c>CorrectionPending → Draft</c> are open to
    /// every role. Matching "any event whose reason is <see cref="AutoSavedFromVoiceReason"/>"
    /// would let anyone who can confirm a log stamp the capture fact onto it later (I13-V1-M1).
    /// So the marker is recognised only where <see cref="MarkAutoSavedFromVoice"/> can put
    /// it: the EARLIEST event of the history (it refuses a log that has any), status
    /// <see cref="VerificationStatus.Draft"/>, credited to this log's own operator. Event
    /// times are server-clock times on every write path, so nothing can land before it.</para>
    /// </summary>
    public VerificationEvent? AutoSavedFromVoiceMarker
    {
        get
        {
            if (_verificationEvents.Count == 0)
            {
                return null;
            }

            var first = _verificationEvents.OrderBy(e => e.OccurredAtUtc).First();
            return first.Status == VerificationStatus.Draft
                   && first.Reason == AutoSavedFromVoiceReason
                   && first.VerifiedByUserId == OperatorUserId
                ? first
                : null;
        }
    }

    /// <summary>
    /// spec: plr-d10 (I13) — true when this log was saved by the phone straight from a
    /// voice parse, with no review tap (see <see cref="AutoSavedFromVoiceMarker"/>). Read
    /// from the verification history, so it survives every reload and every later event.
    /// </summary>
    public bool WasAutoSavedFromVoice => AutoSavedFromVoiceMarker is not null;

    /// <summary>
    /// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (Part 03 B5) — until when this record's OWN speaker may change
    /// what he said in it (<see cref="TalkEditWindow"/>): <see cref="CreatedAtUtc"/> (the server's clock when it first
    /// stored the record) plus <see cref="TalkEditWindow.Length"/>, for a talk (<see cref="WasAutoSavedFromVoice"/>).
    /// <c>null</c> = no window: not a talk, so nothing here limits a change (P11). The change is open while the server's
    /// now is BEFORE this instant.
    /// </summary>
    public DateTime? EditableUntilUtc => WasAutoSavedFromVoice ? CreatedAtUtc + TalkEditWindow.Length : null;

    /// <summary>
    /// spec: plr-d10 (Part 03 B5) — true when <paramref name="actorUserId"/> is this talk's speaker and its window has
    /// closed at <paramref name="nowUtc"/> (the server's clock). Always false for anyone else and for a record with no
    /// window. Which changes it guards is the caller's rule (only his changes of what he said).
    /// </summary>
    public bool IsEditWindowClosedFor(Guid actorUserId, DateTime nowUtc) =>
        actorUserId == OperatorUserId.Value
        && EditableUntilUtc is { } editableUntil
        && nowUtc >= editableUntil;

    /// <summary>
    /// spec: plr-d10 (I13) — records, at creation, that the phone saved this log straight
    /// from a voice parse. Writes ONE <see cref="VerificationStatus.Draft"/> event carrying
    /// <see cref="AutoSavedFromVoiceReason"/>, credited to the log's own operator (it is his
    /// statement that was captured). The status does not move.
    ///
    /// <para><b>Creation-only.</b> How a log was captured is a fact about its creation, so
    /// a log that already has any verification history is refused: stamping the marker
    /// onto a day someone has attested would rewrite what happened.</para>
    ///
    /// <para>The event also gives the log a verification history, so the one-time backfill
    /// (which only looks at logs with none) never picks it up.</para>
    ///
    /// <para><b>Server-side only — never on the wire.</b> Every phone build that exists
    /// stamps "confirmed by X at T" from the latest verification event of ANY status
    /// (<c>logsReconciler.toDailyLog</c>), and the day ring credits that stamp. So
    /// <c>DtoMappingExtensions.ToDto</c> leaves this one event out of
    /// <c>DailyLogDto.VerificationEvents</c>: an auto-saved log reads on every phone exactly
    /// like an unreviewed foreman's log today — Draft, no events (I13-V1-B1).</para>
    /// </summary>
    /// <exception cref="InvalidOperationException">The log already has verification history.</exception>
    public VerificationEvent MarkAutoSavedFromVoice(Guid verificationEventId, DateTime occurredAtUtc)
    {
        if (_verificationEvents.Count > 0)
        {
            throw new InvalidOperationException(
                "Only a log with no verification history can be marked auto-saved from voice.");
        }

        var marker = new VerificationEvent(
            verificationEventId,
            Id,
            VerificationStatus.Draft,
            AutoSavedFromVoiceReason,
            OperatorUserId,
            occurredAtUtc);

        _verificationEvents.Add(marker);
        if (occurredAtUtc > ModifiedAtUtc)
        {
            ModifiedAtUtc = occurredAtUtc;
        }

        return marker;
    }

    /// <summary>
    /// spec: plr-d10 (I27; founder D-44 §1-2) — the reason on the mark written when the log's OWN
    /// speaker taps confirm on his own record and he is not the primary owner. Under I13 his
    /// "पक्कं आहे" was the confirm; D-44 changed that meaning: "The person reporting work must not
    /// be forced to approve their own recording", and only an authorised person's confirmation gives
    /// "मालकाकडून खात्री". So an older phone's tap is kept as what it is — his own mark — and never
    /// counted or shown as the owner's confirmation.
    ///
    /// <para>Machine-readable and stable. Do not localise it, do not reword it.</para>
    /// </summary>
    public const string SpeakerOwnMarkReason = "speaker-own-mark";

    /// <summary>
    /// spec: plr-d10 (I27; founder D-44 §2) — the reason on the mark written when a member the old
    /// approve gate admitted (a co-owner, by role) asks to confirm someone else's record but holds
    /// no confirm authority under D-44. A review mark, never the owner's confirmation.
    ///
    /// <para>Machine-readable and stable. Do not localise it, do not reword it.</para>
    /// </summary>
    public const string NoConfirmAuthorityMarkReason = "mark-without-confirm-authority";

    /// <summary>
    /// spec: plr-d10 (I27) — true for a mark <see cref="RecordMarkWithoutConfirmAuthority"/>
    /// writes: a <see cref="VerificationStatus.Draft"/> event carrying one of the two mark reasons.
    /// Kept OFF the wire (<c>DtoMappingExtensions.WireVerificationEvents</c>) for the same reason
    /// the I13 capture marker is: every phone build stamps "confirmed by X at T" from the latest
    /// event of any status and the day ring credits that stamp, so a mark sent down would read as
    /// a confirmation. Hiding a Draft event can only ever make a phone claim LESS.
    /// </summary>
    public static bool IsMarkWithoutConfirmAuthority(VerificationEvent verificationEvent) =>
        verificationEvent.Status == VerificationStatus.Draft
        && (verificationEvent.Reason == SpeakerOwnMarkReason
            || verificationEvent.Reason == NoConfirmAuthorityMarkReason);

    /// <summary>
    /// spec: plr-d10 (I27) — links the recording this log was saved from. Creation-time only
    /// and set once: which recording a statement came from is a fact about its capture, and
    /// re-pointing it later would let a log borrow another recording.
    /// </summary>
    public void LinkVoiceClip(Guid voiceClipId)
    {
        if (voiceClipId == Guid.Empty)
        {
            throw new ArgumentException("A voice clip id is required.", nameof(voiceClipId));
        }

        if (VoiceClipId is { } existing && existing != voiceClipId)
        {
            throw new InvalidOperationException("This log is already linked to another recording.");
        }

        VoiceClipId = voiceClipId;
    }

    /// <summary>
    /// spec: plr-d10 (I27; founder D-46 §4) — what the record says changed (a task added, a
    /// headcount or duration corrected): its version moves on. An earlier confirmation keeps
    /// the version it covered; the caller decides whether the change re-opens the record.
    /// </summary>
    public void NoteContentChanged() => ContentVersion++;

    /// <summary>
    /// spec: plr-d10 (I27) — a confirm request from someone who may not give the owner's
    /// confirmation (<see cref="OwnerConfirmationAuthority"/>) but whom the old approve gate
    /// admitted. Nothing is refused (an older phone's queue must keep moving, doctrine P11), and
    /// nothing about the record's standing moves either. The tap is recorded as what it is:
    /// <list type="bullet">
    /// <item>on a <see cref="VerificationStatus.Draft"/> log, ONE Draft event — the status stays
    /// exactly where it was, the same shape as <see cref="Edit(Guid, UserId, DateTime, string?)"/>
    /// and the capture marker — credited to the caller, reason <see cref="SpeakerOwnMarkReason"/>
    /// (his own record) or <see cref="NoConfirmAuthorityMarkReason"/> (someone else's);</item>
    /// <item>on any other status, nothing: a Draft event there would move the status.</item>
    /// </list>
    /// It never reaches Confirmed or Verified, and the owner's later confirmation walks the
    /// record from Draft as if the mark were not there.
    /// </summary>
    /// <returns>The mark written, or null when nothing was written.</returns>
    public VerificationEvent? RecordMarkWithoutConfirmAuthority(
        Guid verificationEventId,
        UserId callerUserId,
        DateTime occurredAtUtc)
    {
        if (CurrentVerificationStatus != VerificationStatus.Draft)
        {
            return null;
        }

        var reason = callerUserId == OperatorUserId ? SpeakerOwnMarkReason : NoConfirmAuthorityMarkReason;
        var lastEventAtUtc = _verificationEvents.Count == 0
            ? DateTime.MinValue
            : _verificationEvents.Max(e => e.OccurredAtUtc);
        var at = occurredAtUtc > lastEventAtUtc ? occurredAtUtc : lastEventAtUtc.AddMilliseconds(1);

        var mark = new VerificationEvent(verificationEventId, Id, VerificationStatus.Draft, reason, callerUserId, at);
        _verificationEvents.Add(mark);
        return mark;
    }

    /// <summary>
    /// spec: plr-d10 (test app register G27; founder D-149 part 5; doctrine P4) — what PEOPLE did on this record, oldest
    /// first: confirmed it, approved it or doubted it. Left out are the Draft events (capture and not-counted marks, and a
    /// change that re-opened the record) and the events the server wrote by itself: the owner's attestation at save, its
    /// one-time backfill, and the confirm walked through on the way to an approval. "Seen" without a decision is recorded
    /// nowhere, so nothing here claims it.
    /// </summary>
    public IReadOnlyList<VerificationEvent> DeliberateDecisions() =>
        _verificationEvents
            .Where(v => v.Status is VerificationStatus.Confirmed or VerificationStatus.Verified or VerificationStatus.Disputed
                && v.Reason is not (EnRouteConfirmReason or SelfAttestationReason or BackfilledAttestationReason))
            .OrderBy(v => v.OccurredAtUtc)
            .ToList();

    /// <summary>
    /// spec: plr-d10 (I27; founder D-44 §3) — stamps the owner confirmation's evidence on the
    /// <see cref="VerificationStatus.Verified"/> event just written: the record version it
    /// covered (this log's <see cref="ContentVersion"/> now) and whether the confirmer heard
    /// the original voice or read the text. Who and when are the event's own columns.
    /// </summary>
    public void StampOwnerConfirmation(VerificationEvent verified, string? reviewBasis)
    {
        ArgumentNullException.ThrowIfNull(verified);
        if (!_verificationEvents.Contains(verified))
        {
            throw new InvalidOperationException("The confirmation event does not belong to this log.");
        }

        if (!ReviewBasis.TryNormalize(reviewBasis, out var basis))
        {
            throw new ArgumentException("Unknown review basis.", nameof(reviewBasis));
        }

        verified.RecordConfirmationEvidence(ContentVersion, basis);
    }

    /// <summary>
    /// spec: dfes-companion-2026-07-11 (wave-1.4) — REACH <paramref name="target"/> BY WALKING
    /// ONLY EDGES <paramref name="callerRole"/> ALREADY HOLDS.
    ///
    /// <para><b>Why this exists.</b> An owner reviewing a foreman's day presses ONE button, and
    /// the log he presses it on is sitting in <see cref="VerificationStatus.Draft"/>. There is no
    /// <c>Draft → Verified</c> edge in <see cref="VerificationStateMachine"/> for ANY role, so
    /// <see cref="Verify"/> alone refuses the only approval the pilot actually needs. The
    /// tempting fix — add the edge — is the one change that would break the trust model outright:
    /// <c>Draft → X</c> edges are open to every role, so a <c>Draft → Verified</c> edge would let
    /// a mukadam approve his own work. Nothing here loosens the machine; this method only walks
    /// it.</para>
    ///
    /// <para><b>The rule, stated once.</b> Take the direct edge when the role holds it. Otherwise,
    /// from <see cref="VerificationStatus.Draft"/> only, pass THROUGH
    /// <see cref="VerificationStatus.Confirmed"/> — and through nothing else, ever. Confirmed is
    /// the one status that asserts nothing beyond "this day was recorded", which is already true
    /// of any log that exists. Every other status is a human claim: a dispute needs a reason a
    /// person gave, a correction request needs a dispute to have happened first. A server that
    /// manufactured those on the way past would be fabricating content
    /// (<c>docs/AGRISYNC-DOCTRINE.md</c> P4), so it refuses instead.</para>
    ///
    /// <para><b>Both events are credited to <paramref name="verifiedByUserId"/>.</b> The
    /// intermediate hop is not attributed to the log's operator: he never confirmed anything.
    /// It is the reviewer who, by approving, acknowledges the day was recorded — so it is the
    /// reviewer's act, marked <see cref="EnRouteConfirmReason"/> so the ledger can always tell
    /// it from a button somebody pressed.</para>
    ///
    /// <para><b>Why the 1 ms offset.</b> <see cref="CurrentVerificationStatus"/> resolves by
    /// <c>OrderBy(OccurredAtUtc).Last()</c>. Two events sharing one instant would leave the fold
    /// at the mercy of row order after an EF reload, and the log could read back
    /// <c>Confirmed</c> — which the client's ring does not count. Same reasoning as
    /// <see cref="TrySelfVerifyAsCreator"/>.</para>
    ///
    /// <para>The caller MUST derive <paramref name="callerRole"/> from the operator's membership
    /// on the server. A client-supplied role would make the device the authority on its own
    /// approval, which is exactly what the FSM exists to prevent.</para>
    /// </summary>
    /// <returns>The events emitted, in the order they occurred; never empty.</returns>
    /// <exception cref="InvalidOperationException">
    /// No path to <paramref name="target"/> that <paramref name="callerRole"/> may walk.
    /// </exception>
    /// <exception cref="ArgumentException">
    /// <paramref name="target"/> is <see cref="VerificationStatus.Disputed"/> with no reason.
    /// </exception>
    /// <param name="hasConfirmAuthority">
    /// spec: 2026-08-25-prod-cutover-waves — founder ruling 2026-08-27. See the same
    /// parameter on <see cref="Verify"/>. It is applied to BOTH hops of the walk, so a
    /// granted member reaches <c>Verified</c> from <c>Draft</c> by the identical
    /// two-event path an owner takes; the grant adds no shortcut edge, and the first
    /// hop is still the one his ROLE must hold on its own.
    /// </param>
    public IReadOnlyList<VerificationEvent> VerifyReachingTarget(
        VerificationStatus target,
        string? reason,
        AppRole callerRole,
        UserId verifiedByUserId,
        DateTime occurredAtUtc,
        Guid targetEventId,
        Guid enRouteEventId,
        bool hasConfirmAuthority = false)
    {
        var current = CurrentVerificationStatus;

        if (VerificationStateMachine.CanTransitionWithRole(
                current, target, callerRole, hasConfirmAuthority))
        {
            return
            [
                Verify(targetEventId, target, reason, callerRole, verifiedByUserId, occurredAtUtc,
                    hasConfirmAuthority)
            ];
        }

        // The ONLY status the server may pass through. See the rule above.
        var canWalkViaConfirmed =
            current == VerificationStatus.Draft
            && target != VerificationStatus.Confirmed
            && VerificationStateMachine.CanTransitionWithRole(
                VerificationStatus.Draft, VerificationStatus.Confirmed, callerRole, hasConfirmAuthority)
            && VerificationStateMachine.CanTransitionWithRole(
                VerificationStatus.Confirmed, target, callerRole, hasConfirmAuthority);

        if (!canWalkViaConfirmed)
        {
            throw new InvalidOperationException("Transition not allowed for role.");
        }

        // Validate the FINAL hop before writing the intermediate one, so a rejection with
        // no reason cannot leave a stranded Confirmed event behind. Verify() would throw on
        // the second call, but by then the first is already in _verificationEvents and the
        // aggregate is dirty — the sync path's transaction rolls that back, the direct HTTP
        // path does not, and "it happens to be inside a transaction today" is not a rule.
        if (target == VerificationStatus.Disputed && string.IsNullOrWhiteSpace(reason))
        {
            throw new ArgumentException("Reason is required when disputing a log.", nameof(reason));
        }

        var enRoute = Verify(
            enRouteEventId, VerificationStatus.Confirmed, EnRouteConfirmReason,
            callerRole, verifiedByUserId, occurredAtUtc, hasConfirmAuthority);
        var arrived = Verify(
            targetEventId, target, reason,
            callerRole, verifiedByUserId, occurredAtUtc.AddMilliseconds(1), hasConfirmAuthority);

        return [enRoute, arrived];
    }

    /// <summary>
    /// spec: dfes-companion-2026-07-11 (wave-1.3) — an owner's own log must come back
    /// from the server as a day that counts.
    ///
    /// <para><b>Why this exists.</b> Verification is derived, not stored:
    /// <see cref="CurrentVerificationStatus"/> folds <see cref="VerificationEvents"/>, and
    /// <c>DailyLogConfiguration</c> <c>Ignore</c>s both properties — there is no column a
    /// client could write. <see cref="Create"/> emits ZERO verification events, so EVERY
    /// synced log came back <see cref="VerificationStatus.Draft"/>, the farm owner's own
    /// included. The device stamps his log approved on save; the next pull overwrote that
    /// with the server's Draft and his day fell out of the closed-day count again.</para>
    ///
    /// <para><b>Why two events and not a new FSM edge.</b> When the creating operator's
    /// SERVER-DERIVED role already holds both edges the machine defines — Draft→Confirmed
    /// ("I recorded this") and Confirmed→Verified ("I, an owner, vouch for it") — both acts
    /// genuinely happened, by the same person, at the moment of creation. So we WALK the
    /// existing edges instead of adding a Draft→Verified shortcut. Nothing in
    /// <see cref="VerificationStateMachine"/> is loosened, and an operator who holds only
    /// the first edge (Mukadam, Worker, Consultant) gets NOTHING here: his log stays Draft
    /// and still needs an owner. That is the whole point of the state machine and the pilot
    /// depends on it.</para>
    ///
    /// <para><b>Role-only ON PURPOSE — spec: 2026-08-25-prod-cutover-waves, founder ruling
    /// 2026-08-27.</b> The ruling has two halves and they are not the same half. Ruling 2
    /// ("an owner's own log is Verified on save") is what THIS method implements, and the
    /// founder scoped it to owner-tier: <i>"He wrote it; it is his word."</i> Ruling 1 (the
    /// owner may GRANT approval authority) is about the deliberate act of approving, and it
    /// is honoured on the <c>VerifyLog</c> path, where the caller resolves the grant.
    /// So a granted Mukadam's own log still lands in Draft and he then approves it — one
    /// explicit act, recorded as one — instead of the server silently self-approving on his
    /// behalf at save time. Passing the grant in here would collapse those two acts into
    /// one and make "who approved this day" unanswerable, which is the single question the
    /// verification ledger exists to answer. Reversible: it is one argument if the founder
    /// rules otherwise.</para>
    ///
    /// <para><b>Primary owner only — spec: plr-d10 (I27), founder D-44 §2 / D-46 §3.</b> Ruling 2
    /// was scoped to owner-tier; I27 narrows it to the PRIMARY OWNER
    /// (<see cref="OwnerConfirmationAuthority.MaySelfAttestAtSave"/>). A co-owner, agronomist
    /// or FPC manager still holds both edges by role, but role alone is no longer the owner's
    /// confirmation, so their own saves stay pending. The Verified event written here records
    /// the record version it covers (<see cref="ContentVersion"/>) with no review basis.</para>
    ///
    /// <para><b>Why the 1 ms offset.</b> <see cref="CurrentVerificationStatus"/> resolves by
    /// <c>OrderBy(OccurredAtUtc).Last()</c>. Two events sharing one instant would leave the
    /// fold at the mercy of row order after an EF reload — the log could read back
    /// <c>Confirmed</c>, which the client's ring does not count, and the bug would return
    /// looking like a client regression. Two distinct acts get two distinct instants.</para>
    ///
    /// <para>The caller MUST derive <paramref name="creatorRole"/> from the operator's
    /// membership on the server. A client-supplied role would make the device the authority
    /// on its own approval, which is exactly what the FSM exists to prevent.</para>
    ///
    /// <para><b>Both events carry <see cref="SelfAttestationReason"/>.</b> See that field —
    /// it is the marker that keeps this decision reversible.</para>
    ///
    /// <para><b>Not creation-only.</b> The only state guard is "the log is in Draft". A
    /// caller that has just walked a log back to Draft — <c>AddLogTaskHandler</c>, when the
    /// log's own operator adds a second task to a day he already attested to — may ask for
    /// a fresh attestation covering the new content. That caller owns the identity check
    /// (actor == operator); this method owns the state and role checks.</para>
    /// </summary>
    /// <param name="reason">
    /// spec: dfes-companion-2026-07-11 (wave-1.5) — the marker both emitted events carry.
    /// Defaults to <see cref="SelfAttestationReason"/> (the live create-time path). The
    /// one-time backfill over pre-wave-1.3 history passes
    /// <see cref="BackfilledAttestationReason"/> instead, so a reconstructed attestation
    /// is never mistaken for one made at the moment the farmer saved the day. The ROLE
    /// AND STATE RULES BELOW ARE THE SAME LINES either way — that is the point of adding
    /// a parameter rather than a second method: the backfill cannot drift into attesting
    /// something the live path would have refused.
    /// </param>
    /// <returns><c>true</c> when both attestation events were emitted.</returns>
    public bool TrySelfVerifyAsCreator(
        Guid confirmEventId,
        Guid verifyEventId,
        AppRole creatorRole,
        DateTime occurredAtUtc,
        string reason = SelfAttestationReason)
    {
        // The log must be sitting in Draft — nothing else is re-stamped, ever.
        //
        // spec: dfes-companion-2026-07-11 (wave-1.3) — I3. This used to ALSO refuse any
        // log carrying verification history at all (`_verificationEvents.Count > 0`),
        // which made the method literally creation-time-only. That extra clause is now
        // gone, because AddLogTaskHandler has to re-attest a day it just re-opened: it
        // Edits a Verified log back to Draft so the attestation covers the new task, then
        // asks this method to re-stamp it. With the old clause the owner's SECOND task of
        // the day left his log stranded in Draft forever — the exact bug wave-1.3 fixed,
        // reintroduced through a different door.
        //
        // Dropping it is safe because the Draft check does the real work: a log that has
        // been Confirmed, Verified, Disputed or is CorrectionPending is refused here just
        // as before. What can now be re-attested is a log that some caller has already
        // deliberately walked back to Draft — and the CALLER still has to prove the actor
        // is the log's own operator before it asks (AddLogTaskHandler does exactly that).
        if (CurrentVerificationStatus != VerificationStatus.Draft)
        {
            return false;
        }

        // spec: plr-d10 (I13), founder decision 2026-09-02 — a log the phone saved straight
        // from a voice parse was CAPTURED, not reviewed. The machine never vouches for it on
        // anyone's behalf (create, add-task re-attest and backfill all come through here);
        // only a person's own verify act takes it to Verified. See AutoSavedFromVoiceReason.
        if (WasAutoSavedFromVoice)
        {
            return false;
        }

        // spec: plr-d10 (I27; founder D-44 §2, D-46 §3) — only the PRIMARY OWNER's own save
        // counts as the owner's confirmation. A co-owner, agronomist or FPC manager holds both
        // FSM edges by role, but "being appointed co-owner must not automatically grant this
        // authority": their save stays pending, and a grant holder confirms deliberately in the
        // review sheet instead. Same line for create, add-task re-attest and the backfill.
        if (!OwnerConfirmationAuthority.MaySelfAttestAtSave(creatorRole))
        {
            return false;
        }

        // Authority is asked of the state machine itself, so this can never drift from
        // the roles the machine actually permits.
        var canConfirm = VerificationStateMachine.CanTransitionWithRole(
            VerificationStatus.Draft, VerificationStatus.Confirmed, creatorRole);
        var canVerify = VerificationStateMachine.CanTransitionWithRole(
            VerificationStatus.Confirmed, VerificationStatus.Verified, creatorRole);
        if (!canConfirm || !canVerify)
        {
            return false;
        }

        Verify(confirmEventId, VerificationStatus.Confirmed, reason, creatorRole, OperatorUserId, occurredAtUtc);
        var verified = Verify(verifyEventId, VerificationStatus.Verified, reason, creatorRole, OperatorUserId, occurredAtUtc.AddMilliseconds(1));

        // I27 (D-44 §3): the record version this confirmation covers. No review basis — he
        // wrote it himself, so neither "heard" nor "read" is a true statement of how.
        verified.RecordConfirmationEvidence(ContentVersion, null);
        return true;
    }

    public VerificationEvent? Edit(
        Guid verificationEventId,
        UserId editedByUserId,
        DateTime occurredAtUtc)
    {
        var currentStatus = CurrentVerificationStatus;
        var nextStatus = VerificationStateMachine.GetNextStatusForEdit(currentStatus);
        if (nextStatus == currentStatus)
        {
            return null;
        }

        var verification = new VerificationEvent(
            verificationEventId,
            Id,
            nextStatus,
            null,
            editedByUserId,
            occurredAtUtc);

        _verificationEvents.Add(verification);

        Raise(new LogVerifiedEvent(
            Guid.NewGuid(),
            occurredAtUtc,
            Id,
            nextStatus,
            editedByUserId));

        return verification;
    }

    // ── SARVAM_PRIMARY_VOICE_PIPELINE_2026-05-21 Task 1.6 ────────────────
    // Sets the forward-compat evidence-sources jsonb payload. Per
    // ADR-DS-015 the m2m consumer is deferred to a future spec; this
    // mutator exists only so the column can be populated by the voice
    // pipeline today ([{type: 'voice', voice_capture_id: ...}]) and by
    // future evidence sources tomorrow. Empty / whitespace input falls
    // back to the canonical "[]" so the column NEVER goes null.
    public void SetEvidenceSourcesJson(string? evidenceSourcesJson)
    {
        EvidenceSourcesJson = string.IsNullOrWhiteSpace(evidenceSourcesJson)
            ? "[]"
            : evidenceSourcesJson.Trim();
        MoveClockForward(DateTime.UtcNow);
    }

    // ── wave-3.10, founder decision 8 (2026-08-16) ───────────────────────
    /// <summary>
    /// The farmer's OWN statement about the day ("NO_WORK_PLANNED"), copied verbatim from
    /// his declaration. NULL on every ordinary work day and on every log written before
    /// this change; <see cref="ShramSafal.Domain.Logs.DailyLog"/> never infers it and
    /// nothing defaults it to "WORK_RECORDED" — "he did not say" and "he said it was a
    /// rest day" are different facts (doctrine P4).
    ///
    /// <para>It lives HERE, on the log, rather than as a <c>DisturbanceEvent</c>, for two
    /// reasons. First, "there was no work today" is a statement about the DAY, not about a
    /// blockage: as a disturbance it would set <c>HasDisturbance</c> for a plain rest day
    /// and be reported as <c>blocked</c> instead of <c>rest</c>. Second,
    /// <c>DisturbanceEvent.Create</c> requires a non-empty reason, so a farmer who
    /// declared his day and skipped the optional chips would have had his record silently
    /// dropped — doctrine P9 forbids an optional field rejecting a record.</para>
    ///
    /// <para>Canonical, not best-effort: it is stamped BEFORE the primary save, so it is
    /// as durable as the log itself and never depends on the non-blocking side-car.</para>
    /// </summary>
    public string? DayOutcome { get; private set; }

    /// <summary>
    /// Records the farmer's declaration. Blank / whitespace clears it to NULL rather than
    /// storing an empty string, so "absent" has exactly one representation. Normalised to
    /// upper case because <c>DfesLensExtractor.DeclaredNoWork</c> compares case-insensitively
    /// against the wire vocabulary and the stored value should read the same as the wire.
    /// </summary>
    public void SetDayOutcome(string? dayOutcome)
    {
        DayOutcome = string.IsNullOrWhiteSpace(dayOutcome) ? null : dayOutcome.Trim().ToUpperInvariant();
        MoveClockForward(DateTime.UtcNow);
    }
}
