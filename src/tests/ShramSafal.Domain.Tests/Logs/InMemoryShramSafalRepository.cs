using AgriSync.SharedKernel.Contracts.Ids;
using AgriSync.SharedKernel.Contracts.Roles;
using ShramSafal.Application.Contracts.Dtos;
using ShramSafal.Application.Ports;
using ShramSafal.Domain.Attachments;
using ShramSafal.Domain.Audit;
using ShramSafal.Domain.Crops;
using ShramSafal.Domain.Dfes;
using ShramSafal.Domain.Farms;
using ShramSafal.Domain.Finance;
using ShramSafal.Domain.Inputs;
using ShramSafal.Domain.Labour;
using ShramSafal.Domain.Logs;
using ShramSafal.Domain.Planning;
using ShramSafal.Domain.Schedules;

namespace ShramSafal.Domain.Tests.Logs;

/// <summary>
/// Minimal in-memory <see cref="IShramSafalRepository"/> covering only
/// the methods that <c>CreateDailyLogHandler</c>, <c>VerifyLogHandler</c>,
/// and the <c>OnLogVerifiedAutoVerifyJobCard</c> hook touch on a happy
/// path. Anything else throws loudly so a refactor that routes through a
/// new codepath cannot slip past silently.
///
/// <para>
/// Extracted from <c>LogHandlerAnalyticsTests</c> as part of
/// T-IGH-03-PIPELINE-ROLLOUT (VerifyLog) so the new
/// <c>VerifyLogPipelineTests</c> can reuse the same seedable repo
/// without duplicating ~80 method stubs.
/// </para>
/// </summary>
internal sealed class InMemoryShramSafalRepository : IShramSafalRepository
{
    private readonly Dictionary<Guid, Farm> _farms = new();
    private readonly Dictionary<Guid, Plot> _plots = new();
    private readonly Dictionary<Guid, CropCycle> _cropCycles = new();
    private readonly Dictionary<Guid, DailyLog> _logs = new();
    private readonly Dictionary<(Guid farmId, Guid userId), AppRole> _memberships = new();
    private readonly List<AuditEvent> _auditEvents = new();

    public IReadOnlyList<AuditEvent> AuditEvents => _auditEvents;

    public void AddFarm(Farm farm) => _farms[(Guid)farm.Id] = farm;
    public void AddPlot(Plot plot) => _plots[plot.Id] = plot;
    public void AddCropCycle(CropCycle cc) => _cropCycles[cc.Id] = cc;
    public void AddLog(DailyLog log) => _logs[log.Id] = log;
    public void SetMembership(Guid farmId, Guid userId, AppRole role)
        => _memberships[(farmId, userId)] = role;

    // plr-d10 I27 — the owner's stored grant (जबाबदारी), so a test can prove the GRANT path
    // rather than pass on the interface's fail-closed default.
    private readonly HashSet<(Guid farmId, Guid userId)> _labourGrants = new();
    public void SetLabourGrant(Guid farmId, Guid userId) => _labourGrants.Add((farmId, userId));
    public Task<bool> GetLabourManagementGrantAsync(Guid farmId, Guid userId, DateTime nowUtc, CancellationToken ct = default)
        => Task.FromResult(_labourGrants.Contains((farmId, userId)));

    public Task<Farm?> GetFarmByIdAsync(Guid farmId, CancellationToken ct = default)
        => Task.FromResult(_farms.TryGetValue(farmId, out var f) ? f : null);

    public Task<Plot?> GetPlotByIdAsync(Guid plotId, CancellationToken ct = default)
        => Task.FromResult(_plots.TryGetValue(plotId, out var p) ? p : null);

    public Task<CropCycle?> GetCropCycleByIdAsync(Guid cropCycleId, CancellationToken ct = default)
        => Task.FromResult(_cropCycles.TryGetValue(cropCycleId, out var c) ? c : null);

    public Task<DailyLog?> GetDailyLogByIdAsync(Guid dailyLogId, CancellationToken ct = default)
        => Task.FromResult(_logs.TryGetValue(dailyLogId, out var l) ? l : null);

    public Task<DailyLog?> GetDailyLogByIdempotencyKeyAsync(string idempotencyKey, CancellationToken ct = default)
        => Task.FromResult(_logs.Values.FirstOrDefault(l => l.IdempotencyKey == idempotencyKey));

    public Task AddDailyLogAsync(DailyLog log, CancellationToken ct = default)
    {
        _logs[log.Id] = log;
        return Task.CompletedTask;
    }

    public Task AddAuditEventAsync(AuditEvent auditEvent, CancellationToken ct = default)
    {
        _auditEvents.Add(auditEvent);
        return Task.CompletedTask;
    }

    // ── AI Intelligence Plan WP-2c (Track B typed ledger writers) ────────────
    // Capturing overrides of the IShramSafalRepository default no-op writers so
    // LedgerDerivationServiceTests (and any handler test that runs the confirm-
    // time derivation) can assert the staged rows. Everything is held in memory;
    // no SaveChanges semantics — the service stages, the handler commits.
    public List<FarmOperation> CapturedOperations { get; } = [];
    public List<ApplicationInputItem> CapturedInputItems { get; } = [];
    public List<IrrigationEntry> CapturedIrrigations { get; } = [];
    public List<LabourAssignment> CapturedLabour { get; } = [];
    public List<MachineryUsage> CapturedMachinery { get; } = [];
    public List<ObservationEvent> CapturedObservations { get; } = [];
    public List<DisturbanceEvent> CapturedDisturbances { get; } = [];

    /// <summary>Seed a CURRENT FarmOperation so a re-derivation supersedes it.</summary>
    public void SeedFarmOperation(FarmOperation op) => CapturedOperations.Add(op);

    /// <summary>
    /// Fix F1 — optional fault-injection hook fired at the START of
    /// <see cref="AddFarmOperationAsync"/> (the first derivation write). When set,
    /// the delegate runs before the row is captured, so a throw simulates a DB
    /// failure inside the NON-BLOCKING derivation side-car. Null (default) keeps
    /// the plain capture behaviour every other test relies on.
    /// </summary>
    public Action? OnAddFarmOperation { get; set; }

    public Task AddFarmOperationAsync(FarmOperation op, CancellationToken ct = default)
    {
        OnAddFarmOperation?.Invoke();
        CapturedOperations.Add(op);
        return Task.CompletedTask;
    }

    public Task AddApplicationInputItemAsync(ApplicationInputItem item, CancellationToken ct = default)
    { CapturedInputItems.Add(item); return Task.CompletedTask; }

    public Task AddIrrigationEntryAsync(IrrigationEntry e, CancellationToken ct = default)
    { CapturedIrrigations.Add(e); return Task.CompletedTask; }

    public Task AddLabourAssignmentAsync(LabourAssignment a, CancellationToken ct = default)
    { CapturedLabour.Add(a); return Task.CompletedTask; }

    // ── Task 11 (spec: 2026-07-13-labour-attendance-approval-design) —
    // Field Operator identity commands. Port has three homes (interface, EF
    // impl, this in-memory double); this sealed class needs no `virtual` —
    // nothing subclasses it.
    public List<FieldOperator> CapturedFieldOperators { get; } = [];
    public List<FieldOperatorWorkRow> CapturedFieldOperatorWorkRows { get; } = [];

    public Task AddFieldOperatorAsync(FieldOperator o, CancellationToken ct = default)
    { CapturedFieldOperators.Add(o); return Task.CompletedTask; }

    public Task<FieldOperator?> GetFieldOperatorByIdAsync(Guid id, CancellationToken ct = default)
        => Task.FromResult(CapturedFieldOperators.FirstOrDefault(o => o.Id == id));

    public Task<LabourAssignment?> GetLabourAssignmentByIdAsync(Guid id, CancellationToken ct = default)
        => Task.FromResult(CapturedLabour.FirstOrDefault(a => a.Id == id));

    public Task<IReadOnlyList<FieldOperator>> GetFieldOperatorsForFarmAsync(FarmId farmId, CancellationToken ct = default)
        => Task.FromResult<IReadOnlyList<FieldOperator>>(
            CapturedFieldOperators.Where(o => o.OriginatingFarmId == farmId).ToList());

    /// <summary>In-memory "ON CONFLICT DO NOTHING" — mirrors the unique index on (FieldOperatorId, LabourAssignmentId).</summary>
    public Task<bool> TryAddFieldOperatorWorkRowAsync(FieldOperatorWorkRow r, CancellationToken ct = default)
    {
        var alreadyExists = CapturedFieldOperatorWorkRows.Any(
            x => x.FieldOperatorId == r.FieldOperatorId && x.LabourAssignmentId == r.LabourAssignmentId);
        if (alreadyExists)
        {
            return Task.FromResult(false);
        }

        CapturedFieldOperatorWorkRows.Add(r);
        return Task.FromResult(true);
    }

    public Task AddMachineryUsageAsync(MachineryUsage m, CancellationToken ct = default)
    { CapturedMachinery.Add(m); return Task.CompletedTask; }

    public Task AddObservationEventAsync(ObservationEvent o, CancellationToken ct = default)
    { CapturedObservations.Add(o); return Task.CompletedTask; }

    /// <summary>
    /// Task 8.5 (labour-v2-r1) — fault-injection hook fired at the START of
    /// <see cref="AddDisturbanceEventAsync"/>, mirroring
    /// <see cref="OnAddFarmOperation"/>: a throw simulates a DB failure on the
    /// disturbance write, proving the dedup path never swallows a real write
    /// error. Null (default) keeps the plain capture behaviour.
    /// </summary>
    public Action? OnAddDisturbanceEvent { get; set; }

    public Task AddDisturbanceEventAsync(DisturbanceEvent d, CancellationToken ct = default)
    {
        OnAddDisturbanceEvent?.Invoke();
        CapturedDisturbances.Add(d);
        return Task.CompletedTask;
    }

    public Task<FarmOperation?> GetFarmOperationByKeyAsync(string derivedEventKey, CancellationToken ct = default)
        => Task.FromResult(CapturedOperations.FirstOrDefault(
            o => o.IsCurrentVersion && o.DerivedEventKey.Value == derivedEventKey));

    /// <summary>
    /// Task 8.5 — mirrors the production farm-day join: the event carries no
    /// farm or date, so its (farm, log-day, reason) identity resolves through
    /// the parent log in <c>_logs</c>. A captured disturbance whose parent log
    /// was never <see cref="AddLog"/>'d cannot claim a farm-day and is invisible
    /// here — tests exercising dedup must AddLog their logs first, exactly as
    /// production guarantees the log row is durable before the side-car runs.
    /// </summary>
    public Task<DisturbanceEvent?> GetDisturbanceEventForFarmDayAsync(
        Guid farmId, DateOnly logDate, string reason, CancellationToken ct = default)
        => Task.FromResult(CapturedDisturbances
            .Where(e => _logs.TryGetValue(e.DailyLogId, out var l)
                && l.FarmId.Value == farmId
                && l.LogDate == logDate
                && e.Reason == reason)
            .OrderBy(e => e.CreatedAtUtc)
            .FirstOrDefault());

    // lane IT3a fix pass 1 — the day recompute reads a log's disturbance back from the same captured list, so a
    // declared no-work day (a full-day blocker) can be scored end to end here, as it is from ssf.disturbance_events.
    public Task<IReadOnlyList<DisturbanceEvent>> GetDisturbanceEventsForDailyLogsAsync(
        IReadOnlyCollection<Guid> dailyLogIds, CancellationToken ct = default)
        => Task.FromResult<IReadOnlyList<DisturbanceEvent>>(
            CapturedDisturbances.Where(e => dailyLogIds.Contains(e.DailyLogId)).OrderBy(e => e.CreatedAtUtc).ToList());

    // ── WP-2d (D5) RoutineMemory upsert ──────────────────────────────────────
    // Captures the routine_patterns the derivation upserts so the reinforce
    // assertion can inspect them. GetRoutinePatternAsync returns the live
    // instance (not a copy) so the service's Reinforce mutation is observable.
    public List<RoutinePattern> CapturedRoutinePatterns { get; } = [];

    public Task<RoutinePattern?> GetRoutinePatternAsync(Guid farmId, Guid? plotId, string operationType, CancellationToken ct = default)
    {
        var normalizedOp = (operationType ?? string.Empty).Trim();
        return Task.FromResult(CapturedRoutinePatterns.FirstOrDefault(
            p => p.FarmId == farmId && p.PlotId == plotId && p.OperationType == normalizedOp));
    }

    public Task AddRoutinePatternAsync(RoutinePattern p, CancellationToken ct = default)
    { CapturedRoutinePatterns.Add(p); return Task.CompletedTask; }

    public Task<bool> IsUserMemberOfFarmAsync(Guid farmId, Guid userId, CancellationToken ct = default)
        => Task.FromResult(_memberships.ContainsKey((farmId, userId)));

    // DFES (dfes-companion-2026-07-11) Phase 3 — seam for GetFarmerEngagementHandlerTests.
    // IShramSafalRepository.GetDailyRichnessAggregatesForFarmAsync is default-bodied
    // (returns empty) on the port; this override lets tests seed farm-scoped rows.
    public List<DailyRichnessAggregate> SeededRichnessAggregates { get; } = [];

    public Task<IReadOnlyList<DailyRichnessAggregate>> GetDailyRichnessAggregatesForFarmAsync(
        Guid farmId, CancellationToken ct = default)
        => Task.FromResult<IReadOnlyList<DailyRichnessAggregate>>(
            SeededRichnessAggregates
                .Where(a => a.FarmId == farmId)
                .OrderBy(a => a.LocalDate)
                .ToList());

    // DFES (dfes-companion-2026-07-11) Slice 3a — per-day seam for
    // GetDayUnderstandingHandlerTests. Mirrors the farm+local_date lookup the
    // production repo does under RLS; reads the same seeded list.
    public Task<DailyRichnessAggregate?> GetDailyRichnessAggregateAsync(
        Guid farmId, DateOnly localDate, CancellationToken ct = default)
        => Task.FromResult(
            SeededRichnessAggregates
                .FirstOrDefault(a => a.FarmId == farmId && a.LocalDate == localDate));

    // FIX (dfes-companion-2026-07-11) — the recompute write path now asks for a TRACKED
    // aggregate. In-memory there is no change tracker: the list already hands back the
    // live mutable object, so this delegates to the SAME backing store. That equivalence
    // is precisely why no fake-repository test can catch the detached-write bug — the
    // real-EF proof is in ShramSafal.Sync.IntegrationTests/Dfes.
    public Task<DailyRichnessAggregate?> GetDailyRichnessAggregateForUpdateAsync(
        Guid farmId, DateOnly localDate, CancellationToken ct = default)
        => GetDailyRichnessAggregateAsync(farmId, localDate, ct);

    // FIX (dfes-companion-2026-07-11) — the interface default no-ops these two
    // members, which is exactly wrong for a test that needs a REAL round-trip
    // (RecomputeAsync reads the day's logs, then writes the aggregate back).
    // lane IT3 - the stored content and the product-identity answers the day's score and points read on every recompute. Empty
    // unless a test seeds them, so the pre-existing derivation tests (which are not about answers) score as they did before.
    private readonly Dictionary<Guid, DailyLogContent> _contents = new();
    private readonly List<InputIdentityAssertion> _answers = new();

    public void SetContent(DailyLogContent content) => _contents[content.DailyLogId] = content;

    // lane L2 round 4 - a seat the farm's registrant limited to some kinds of work (pilot lane PERM), for the tests that need one.
    // Unset = no limit, exactly the interface default.
    private readonly Dictionary<(Guid FarmId, Guid UserId), IReadOnlyCollection<string>> _workKinds = new();

    public void SetWorkKinds(Guid farmId, Guid userId, params string[] allowedKinds) => _workKinds[(farmId, userId)] = allowedKinds;

    public Task<bool> HasWorkKindLimitAsync(Guid farmId, Guid userId, CancellationToken ct = default)
        => Task.FromResult(_workKinds.ContainsKey((farmId, userId)));

    // plr-d10 (register G59/G66 review) - a seat a test states whole (chosen plots), the one read that finds such a seat, and
    // crews a test seeds as stored on a record. All opt-in: unset = the answers every other test already gets.
    private readonly Dictionary<(Guid FarmId, Guid UserId), ShramSafal.Application.Services.FarmAccess> _seats = new();

    public void SetSeat(Guid farmId, Guid userId, ShramSafal.Application.Services.FarmAccess seat) => _seats[(farmId, userId)] = seat;

    public Task<IReadOnlyList<Guid>> GetFarmsMaybeReadByPlaceAsync(
        Guid userId, IReadOnlyCollection<Guid> farmIds, CancellationToken ct = default)
        => Task.FromResult<IReadOnlyList<Guid>>(farmIds
            .Where(f => _seats.TryGetValue((f, userId), out var seat) && seat.PlotScope == MembershipPlotScope.ChosenPlots)
            .ToList());

    public List<LabourAssignment> SeededCrews { get; } = [];

    public Task<IReadOnlyList<LabourAssignment>> GetLabourAssignmentsForDailyLogsAsync(
        IReadOnlyCollection<Guid> dailyLogIds, CancellationToken ct = default)
        => Task.FromResult<IReadOnlyList<LabourAssignment>>(SeededCrews.Where(c => dailyLogIds.Contains(c.DailyLogId)).ToList());

    public async Task<ShramSafal.Application.Services.FarmAccess?> GetFarmAccessForUserAsync(
        Guid farmId, Guid userId, CancellationToken ct = default)
    {
        if (_seats.TryGetValue((farmId, userId), out var whole))
        {
            return whole;
        }

        var role = await GetUserRoleForFarmAsync(farmId, userId, ct);
        if (role is null)
        {
            return null;
        }

        // The interface default, plus the work kinds and the stored permissions when a test set them.
        var grant = await GetLabourManagementGrantAsync(farmId, userId, DateTime.UtcNow, ct);
        FarmPermission? stored = _permissions.TryGetValue((farmId, userId), out var set) ? set : null;
        if (grant)
        {
            stored = (stored ?? FarmPermission.None) | FarmPermission.ConfirmRecords;
        }

        return new ShramSafal.Application.Services.FarmAccess(
            role.Value,
            MembershipStatus.Active,
            IsRegistrant: false,
            StoredPermissions: stored,
            LabourGrant: grant,
            WorkKinds: _workKinds.GetValueOrDefault((farmId, userId)));
    }

    // plr-d10 (register S9, fix round 1) - a stored permission set (who may give work), the audit rows read farm-wide by action as
    // the SQL read does, a record that is gone, and a task kept through the real planned-work doors.
    private readonly Dictionary<(Guid FarmId, Guid UserId), FarmPermission> _permissions = new();

    public void SetPermissions(Guid farmId, Guid userId, FarmPermission permissions) => _permissions[(farmId, userId)] = permissions;

    public Task<IReadOnlyList<AuditEvent>> GetAuditEventsForFarmByActionsAsync(
        Guid farmId, IReadOnlyCollection<string> actions, CancellationToken ct = default)
        => Task.FromResult<IReadOnlyList<AuditEvent>>(
            _auditEvents.Where(a => a.FarmId == farmId && actions.Contains(a.Action)).OrderBy(a => a.OccurredAtUtc).ToList());

    public void RemoveLog(Guid dailyLogId) => _logs.Remove(dailyLogId);

    public Task AddPlannedWorkAsync(PlannedWork work, CancellationToken ct = default)
    {
        _plannedWork[work.Id] = work;
        return Task.CompletedTask;
    }

    // plr-d10 (register S9) - the farm's tasks, read back by id as the record doors read them. Unseeded = none, exactly the
    // interface default.
    private readonly Dictionary<Guid, PlannedWork> _plannedWork = new();

    public void SeedTask(PlannedWork task) => _plannedWork[task.Id] = task;

    public Task<PlannedWork?> GetPlannedWorkByIdAsync(Guid id, CancellationToken ct = default)
        => Task.FromResult(_plannedWork.GetValueOrDefault(id));

    // plr-d10 (register G59) - the tasks made from one record, as the SQL read returns them.
    public Task<List<PlannedWork>> GetPlannedWorkBySourceLogAsync(Guid farmId, Guid dailyLogId, CancellationToken ct = default)
        => Task.FromResult(_plannedWork.Values
            .Where(w => (Guid)w.FarmId == farmId && w.SourceDailyLogId == dailyLogId).OrderBy(w => w.Id).ToList());

    // lane L2 (BIND) - every stored version of a record's content, oldest first, as production keeps them (append-only), and the
    // typed rows read back per record, so a revision can be followed through the real derivation.
    private readonly List<DailyLogContent> _contentVersions = [];

    public IReadOnlyList<DailyLogContent> ContentVersions => _contentVersions;

    public Task AddDailyLogContentAsync(DailyLogContent content, CancellationToken ct = default)
    {
        _contentVersions.Add(content);
        _contents[content.DailyLogId] = content;
        return Task.CompletedTask;
    }

    public Task<DailyLogContent?> GetCurrentDailyLogContentAsync(Guid dailyLogId, CancellationToken ct = default)
        => Task.FromResult(_contents.GetValueOrDefault(dailyLogId));

    public Task<IReadOnlyList<DailyLogContent>> GetDailyLogContentVersionsAsync(Guid dailyLogId, CancellationToken ct = default)
        => Task.FromResult<IReadOnlyList<DailyLogContent>>(
            _contentVersions.Where(c => c.DailyLogId == dailyLogId).OrderBy(c => c.ContentVersion).ToList());

    public Task<IReadOnlyList<FarmOperation>> GetCurrentFarmOperationsForDailyLogAsync(Guid dailyLogId, CancellationToken ct = default)
        => Task.FromResult<IReadOnlyList<FarmOperation>>(
            CapturedOperations.Where(o => o.SourceDailyLogId == dailyLogId && o.IsCurrentVersion).ToList());

    public Task<IReadOnlyList<IrrigationEntry>> GetIrrigationEntriesForDailyLogsAsync(
        IReadOnlyCollection<Guid> dailyLogIds, CancellationToken ct = default)
        => Task.FromResult<IReadOnlyList<IrrigationEntry>>(
            CapturedIrrigations.Where(x => dailyLogIds.Contains(x.DailyLogId)).ToList());

    public Task<IReadOnlyList<MachineryUsage>> GetMachineryUsagesForDailyLogsAsync(
        IReadOnlyCollection<Guid> dailyLogIds, CancellationToken ct = default)
        => Task.FromResult<IReadOnlyList<MachineryUsage>>(
            CapturedMachinery.Where(x => dailyLogIds.Contains(x.DailyLogId)).ToList());

    public Task<IReadOnlyList<ObservationEvent>> GetObservationEventsForDailyLogsAsync(
        IReadOnlyCollection<Guid> dailyLogIds, CancellationToken ct = default)
        => Task.FromResult<IReadOnlyList<ObservationEvent>>(
            CapturedObservations.Where(x => dailyLogIds.Contains(x.DailyLogId)).ToList());
    public void AddAnswer(InputIdentityAssertion answer) => _answers.Add(answer);

    public Task<IReadOnlyList<DailyLogContent>> GetCurrentDailyLogContentsAsync(
        IReadOnlyCollection<Guid> dailyLogIds, CancellationToken ct = default)
        => Task.FromResult<IReadOnlyList<DailyLogContent>>(
            dailyLogIds.Where(_contents.ContainsKey).Select(id => _contents[id]).ToList());

    public Task<IReadOnlyList<InputIdentityAssertion>> GetLatestInputIdentityAssertionsForLogsAsync(
        IReadOnlyCollection<Guid> dailyLogIds, CancellationToken ct = default)
        => Task.FromResult<IReadOnlyList<InputIdentityAssertion>>(
            _answers.Where(a => dailyLogIds.Contains(a.DailyLogId))
                .GroupBy(a => (a.DailyLogId, a.InputEventId, a.MixIndex, a.IsCheck))
                .Select(g => g.OrderByDescending(a => a.AssertedAtUtc).ThenByDescending(a => a.Id).First())
                .ToList());

    public Task<IReadOnlyList<InputIdentityAssertion>> GetInputIdentityAssertionsForLogsAsync(
        IReadOnlyCollection<Guid> dailyLogIds, CancellationToken ct = default)
        => Task.FromResult<IReadOnlyList<InputIdentityAssertion>>(
            _answers.Where(a => dailyLogIds.Contains(a.DailyLogId)).OrderBy(a => a.AssertedAtUtc).ThenBy(a => a.Id).ToList());

    // Part 03 B4 - the product-purpose answers the day's score reads whenever a record names a product. Empty unless a test seeds
    // them, as the product-identity answers above.
    private readonly List<ShramSafal.Domain.Dfes.QuestionEvent> _purposeAnswers = new();

    public void AddPurposeAnswer(ShramSafal.Domain.Dfes.QuestionEvent answer) => _purposeAnswers.Add(answer);

    public Task<IReadOnlyList<ShramSafal.Domain.Dfes.QuestionEvent>> GetProductPurposeAnswersForLogsAsync(
        IReadOnlyCollection<Guid> dailyLogIds, CancellationToken ct = default)
        => Task.FromResult<IReadOnlyList<ShramSafal.Domain.Dfes.QuestionEvent>>(
            _purposeAnswers.Where(q => q.DailyLogId is { } id && dailyLogIds.Contains(id) && q.Skipped != true)
                .OrderBy(q => q.CreatedAtUtc).ThenBy(q => q.Id).ToList());

    public Task<IReadOnlyList<InputIdentityAssertion>> GetInputIdentityAssertionsGivenBetweenAsync(
        Guid farmId, DateTime fromUtc, DateTime toUtcExclusive, CancellationToken ct = default)
        => Task.FromResult<IReadOnlyList<InputIdentityAssertion>>(
            _answers.Where(a => (Guid)a.FarmId == farmId && a.AssertedAtUtc >= fromUtc && a.AssertedAtUtc < toUtcExclusive).ToList());

    // GetDailyLogsForFarmDateAsync reads from the same _logs store AddLog/
    // AddDailyLogAsync populate; AddDailyRichnessAggregateAsync writes into the
    // SAME SeededRichnessAggregates list GetDailyRichnessAggregateAsync reads
    // from, so a write is visible to a later read exactly like the real table.
    public Task<IReadOnlyList<DailyLog>> GetDailyLogsForFarmDateAsync(
        Guid farmId, DateOnly localDate, CancellationToken ct = default)
        => Task.FromResult<IReadOnlyList<DailyLog>>(
            _logs.Values.Where(l => l.FarmId.Value == farmId && l.LogDate == localDate).ToList());

    public Task AddDailyRichnessAggregateAsync(
        DailyRichnessAggregate aggregate, CancellationToken ct = default)
    {
        SeededRichnessAggregates.Add(aggregate);
        return Task.CompletedTask;
    }

    public Task<AppRole?> GetUserRoleForFarmAsync(Guid farmId, Guid userId, CancellationToken ct = default)
        => Task.FromResult<AppRole?>(
            _memberships.TryGetValue((farmId, userId), out var r) ? r : null);

    public Task SaveChangesAsync(CancellationToken ct = default) => Task.CompletedTask;

    // D-205 slice 2 - the per-plot context rows of records over several plots, and the plot/season reads their derivation makes.
    public List<DailyLogPlotEntry> PlotEntries { get; } = [];

    public int PlotEntryReplaces { get; private set; }

    public Task<IReadOnlyList<DailyLogPlotEntry>> GetPlotEntriesForDailyLogsAsync(
        IReadOnlyCollection<Guid> dailyLogIds, CancellationToken ct = default)
        => Task.FromResult<IReadOnlyList<DailyLogPlotEntry>>(PlotEntries.Where(e => dailyLogIds.Contains(e.DailyLogId)).ToList());

    public Exception? SharedListFails { get; set; }

    public Task<IReadOnlyList<Guid>> GetSharedDailyLogIdsAsync(
        Guid farmId, Guid? plotId, DateOnly? from, DateOnly? to, CancellationToken ct = default)
        => SharedListFails is { } listing
            ? Task.FromException<IReadOnlyList<Guid>>(listing)
            : Task.FromResult<IReadOnlyList<Guid>>(_logs.Values
                .Where(l => (Guid)l.FarmId == farmId && l.Scope == DailyLogScope.MultiPlot
                            && (plotId is not { } plot || l.PlotIds.Contains(plot))
                            && (from is null || l.LogDate >= from) && (to is null || l.LogDate <= to))
                .OrderBy(l => l.LogDate)
                .ThenBy(l => l.Id)
                .Select(l => l.Id)
                .ToList());

    public Task AddCropCycleAsync(CropCycle cropCycle, CancellationToken ct = default)
    {
        AddCropCycle(cropCycle);
        return Task.CompletedTask;
    }

    public Task ReplacePlotEntriesAsync(Guid dailyLogId, IReadOnlyList<DailyLogPlotEntry> entries, CancellationToken ct = default)
    {
        PlotEntryReplaces++;
        PlotEntries.RemoveAll(e => e.DailyLogId == dailyLogId);
        PlotEntries.AddRange(entries);
        return Task.CompletedTask;
    }

    public Task<List<Plot>> GetPlotsByFarmIdAsync(Guid farmId, CancellationToken ct = default)
        => Task.FromResult(_plots.Values.Where(p => (Guid)p.FarmId == farmId).ToList());

    public Task<List<CropCycle>> GetCropCyclesByPlotIdAsync(Guid plotId, CancellationToken ct = default)
        => Task.FromResult(_cropCycles.Values.Where(c => c.PlotId == plotId).ToList());

    // D-205 slice 2 - the library rows and every followed schedule (any state), for the REAL season reader behind the per-plot context.
    public List<ScheduleTemplate> Templates { get; } = [];

    public List<ScheduleSubscription> Subscriptions { get; } = [];

    public int LibraryReads { get; private set; }

    public Exception? LibraryFails { get; set; }

    public Task<List<ScheduleTemplate>> GetScheduleTemplatesAsync(CancellationToken ct = default)
    {
        LibraryReads++;
        return LibraryFails is { } fail ? Task.FromException<List<ScheduleTemplate>>(fail) : Task.FromResult(Templates.ToList());
    }

    public Task<List<ScheduleSubscription>> GetActiveScheduleSubscriptionsAsync(Guid plotId, Guid cropCycleId, CancellationToken ct = default)
        => Task.FromResult(Subscriptions
            .Where(s => s.PlotId == plotId && s.CropCycleId == cropCycleId && s.State == ScheduleSubscriptionState.Active)
            .ToList());

    public Task AddScheduleTemplateAsync(ScheduleTemplate template, CancellationToken ct = default)
    {
        Templates.Add(template);
        return Task.CompletedTask;
    }

    public Task<ScheduleTemplate?> GetScheduleTemplateByIdAsync(Guid templateId, CancellationToken ct = default)
        => Task.FromResult(Templates.FirstOrDefault(t => t.Id == templateId));

    public Task AddScheduleSubscriptionAsync(ScheduleSubscription subscription, CancellationToken ct = default)
    {
        Subscriptions.Add(subscription);
        return Task.CompletedTask;
    }

    public Task AddScheduleMigrationEventAsync(ScheduleMigrationEvent migrationEvent, CancellationToken ct = default)
        => Task.CompletedTask;

    public Task<List<ScheduleSubscription>> GetScheduleSubscriptionsChangedSinceAsync(
        IEnumerable<Guid> farmIds, DateTime sinceUtc, CancellationToken ct = default)
    {
        var farms = farmIds.ToHashSet();
        return Task.FromResult(Subscriptions.Where(s => farms.Contains(s.FarmId.Value)).ToList());
    }

    // --- Everything below is intentionally not wired for these tests.
    public Task AddFarmAsync(Farm farm, CancellationToken ct = default) => throw new NotImplementedException();
    public Task AddFarmMembershipAsync(FarmMembership membership, CancellationToken ct = default) => throw new NotImplementedException();
    public Task<FarmMembership?> GetFarmMembershipAsync(Guid farmId, Guid userId, CancellationToken ct = default) => throw new NotImplementedException();
    public Task<bool> IsUserOwnerOfFarmAsync(Guid farmId, Guid userId, CancellationToken ct = default) => throw new NotImplementedException();
    public Task AddPlotAsync(Plot plot, CancellationToken ct = default) => throw new NotImplementedException();
    // Money and its corrections are kept in memory (plr-d10 register S9: a record edit and a move read a record's money by
    // its derived ids). No split is ever stored here.
    public List<CostEntry> Money { get; } = [];
    public List<FinanceCorrection> Corrections { get; } = [];
    public Task AddCostEntryAsync(CostEntry costEntry, CancellationToken ct = default)
    { Money.Add(costEntry); return Task.CompletedTask; }
    public Task<CostEntry?> FindCostEntryForReplayAsync(Guid costEntryId, CancellationToken ct = default)
        => Task.FromResult(Money.FirstOrDefault(e => e.Id == costEntryId));
    public Task<CostEntry?> GetCostEntryByIdAsync(Guid costEntryId, CancellationToken ct = default) => throw new NotImplementedException();
    public Task<List<CostEntry>> GetCostEntriesByIdsAsync(IEnumerable<Guid> costEntryIds, CancellationToken ct = default)
        => Task.FromResult(Money.Where(e => costEntryIds.Contains(e.Id)).ToList());
    // T-IGH-03-PIPELINE-ROLLOUT (AddCostEntry): the AddCostEntry
    // handler body calls this for duplicate detection on every save.
    // The pipeline tests don't seed any CostEntries, so an empty list
    // is the right behaviour — exercising the "no duplicates" path.
    public Task<List<CostEntry>> GetCostEntriesForDuplicateCheck(FarmId farmId, Guid? plotId, string category, DateTime since, CancellationToken ct = default)
        => Task.FromResult(new List<CostEntry>());
    public Task AddFinanceCorrectionAsync(FinanceCorrection correction, CancellationToken ct = default)
    { Corrections.Add(correction); return Task.CompletedTask; }
    public Task AddDayLedgerAsync(DayLedger dayLedger, CancellationToken ct = default) => throw new NotImplementedException();
    public Task<DayLedger?> GetDayLedgerByIdAsync(Guid dayLedgerId, CancellationToken ct = default) => throw new NotImplementedException();
    public Task<DayLedger?> GetDayLedgerBySourceCostEntryIdAsync(Guid costEntryId, CancellationToken ct = default) => Task.FromResult<DayLedger?>(null);
    public Task<List<DayLedger>> GetDayLedgersForFarm(Guid farmId, DateOnly from, DateOnly to, CancellationToken ct = default) => throw new NotImplementedException();
    public Task AddAttachmentAsync(Attachment attachment, CancellationToken ct = default) => throw new NotImplementedException();
    public Task<Attachment?> GetAttachmentByIdAsync(Guid attachmentId, CancellationToken ct = default) => throw new NotImplementedException();
    public Task<List<Attachment>> GetAttachmentsForEntityAsync(Guid entityId, string entityType, CancellationToken ct = default) => throw new NotImplementedException();
    public Task AddPriceConfigAsync(PriceConfig config, CancellationToken ct = default) => throw new NotImplementedException();
    public Task AddPlannedActivitiesAsync(IEnumerable<PlannedActivity> plannedActivities, CancellationToken ct = default) => throw new NotImplementedException();
    public Task<PlannedActivity?> GetPlannedActivityByIdAsync(Guid id, CancellationToken ct = default) => throw new NotImplementedException();
    public Task<List<PlannedActivity>> GetPlannedActivitiesByCropCycleIdAsync(Guid cropCycleId, CancellationToken ct = default) => throw new NotImplementedException();
    public Task<List<LogTask>> GetExecutedTasksByCropCycleIdAsync(Guid cropCycleId, CancellationToken ct = default) => throw new NotImplementedException();
    public Task<List<CostEntry>> GetCostEntriesAsync(DateOnly? fromDate, DateOnly? toDate, CancellationToken ct = default) => throw new NotImplementedException();
    public Task<List<FinanceCorrection>> GetCorrectionsForEntriesAsync(IEnumerable<Guid> costEntryIds, CancellationToken ct = default)
        => Task.FromResult(Corrections.Where(c => costEntryIds.Contains(c.CostEntryId)).ToList());
    public Task<List<Farm>> GetFarmsChangedSinceAsync(DateTime sinceUtc, CancellationToken ct = default) => throw new NotImplementedException();
    public Task<List<Plot>> GetPlotsChangedSinceAsync(DateTime sinceUtc, CancellationToken ct = default) => throw new NotImplementedException();
    public Task<List<CropCycle>> GetCropCyclesChangedSinceAsync(DateTime sinceUtc, CancellationToken ct = default) => throw new NotImplementedException();
    public Task<List<DailyLog>> GetDailyLogsChangedSinceAsync(DateTime sinceUtc, CancellationToken ct = default) => throw new NotImplementedException();
    public Task<List<CostEntry>> GetCostEntriesChangedSinceAsync(DateTime sinceUtc, CancellationToken ct = default) => throw new NotImplementedException();
    public Task<List<FinanceCorrection>> GetFinanceCorrectionsChangedSinceAsync(DateTime sinceUtc, CancellationToken ct = default) => throw new NotImplementedException();
    public Task<List<DayLedger>> GetDayLedgersChangedSinceAsync(DateTime sinceUtc, CancellationToken ct = default) => throw new NotImplementedException();
    public Task<List<PriceConfig>> GetPriceConfigsChangedSinceAsync(DateTime sinceUtc, CancellationToken ct = default) => throw new NotImplementedException();
    public Task<List<PlannedActivity>> GetPlannedActivitiesChangedSinceAsync(DateTime sinceUtc, CancellationToken ct = default) => throw new NotImplementedException();
    public Task<List<Attachment>> GetAttachmentsChangedSinceAsync(DateTime sinceUtc, CancellationToken ct = default) => throw new NotImplementedException();
    public Task<List<AuditEvent>> GetAuditEventsChangedSinceAsync(DateTime sinceUtc, CancellationToken ct = default) => throw new NotImplementedException();
    public Task<List<AuditEvent>> GetAuditEventsForEntityAsync(Guid entityId, string entityType, CancellationToken ct = default)
        => Task.FromResult(_auditEvents.Where(a => a.EntityId == entityId && a.EntityType == entityType).ToList());
    public Task<List<AuditEvent>> GetAuditEventsForFarmAsync(Guid farmId, DateOnly from, DateOnly to, int limit, int offset, CancellationToken ct = default) => throw new NotImplementedException();
    public Task<List<Guid>> GetFarmIdsForUserAsync(Guid userId, CancellationToken ct = default) => throw new NotImplementedException();
    public Task<IReadOnlyList<SyncOperatorDto>> GetOperatorsByIdsAsync(IEnumerable<Guid> userIds, CancellationToken ct = default) => throw new NotImplementedException();
    public Task<int> CountActivePrimaryOwnersAsync(Guid farmId, CancellationToken ct = default) => throw new NotImplementedException();

    public Task AddCropScheduleTemplateAsync(CropScheduleTemplate template, CancellationToken ct = default) => throw new NotImplementedException();
    public Task<CropScheduleTemplate?> GetCropScheduleTemplateByIdAsync(ScheduleTemplateId templateId, CancellationToken ct = default) => Task.FromResult<CropScheduleTemplate?>(null);
    public Task<List<CropScheduleTemplate>> GetCropScheduleTemplatesForCropAsync(string cropKey, string? regionCode, CancellationToken ct = default) => throw new NotImplementedException();
    public Task<ScheduleSubscription?> GetScheduleSubscriptionByIdAsync(ScheduleSubscriptionId subscriptionId, CancellationToken ct = default) => throw new NotImplementedException();
    public Task<bool> HasActiveOwnerMembershipAsync(Guid userId, CancellationToken ct = default) => throw new NotImplementedException();
    public Task<List<ScheduleTemplate>> GetScheduleLineageAsync(Guid rootTemplateId, CancellationToken ct = default) => throw new NotImplementedException();
    public Task<int> GetDisputedLogCountForPlotAsync(Guid plotId, CancellationToken ct = default) => throw new NotSupportedException();

    // Sub-plan 03 Task 5 (T-IGH-03-PORT-COMPLETE-MIGRATION):
    // required interface members; no-op in this test stub.
    public Task AddFarmBoundaryAsync(FarmBoundary boundary, CancellationToken ct = default) => Task.CompletedTask;
    public Task AddJobCardAsync(ShramSafal.Domain.Work.JobCard jobCard, CancellationToken ct = default) => Task.CompletedTask;

    // DATA_PRINCIPLE_SPINE sub-phase 02.3 — warm-tier transcript persistence;
    // not exercised by log handler tests so a no-op is sufficient.
    public Task AddTranscriptAsync(ShramSafal.Domain.AI.Transcript transcript, CancellationToken ct = default) => Task.CompletedTask;
}
