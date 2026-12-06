// spec: D-39 / D-205 - the split door, the correction door and the money readers over one in-memory farm
using AgriSync.BuildingBlocks.Abstractions;
using AgriSync.BuildingBlocks.Analytics;
using AgriSync.BuildingBlocks.Results;
using AgriSync.SharedKernel.Contracts.Ids;
using AgriSync.SharedKernel.Contracts.Roles;
using FluentAssertions;
using ShramSafal.Application.Contracts.Dtos;
using ShramSafal.Application.Ports;
using ShramSafal.Application.Services;
using ShramSafal.Application.UseCases.Finance.AllocateGlobalExpense;
using ShramSafal.Application.UseCases.Finance.CorrectCostEntry;
using ShramSafal.Application.UseCases.Finance.GetFinanceSummary;
using ShramSafal.Application.UseCases.Finance.GetPlotFinanceSummary;
using ShramSafal.Domain.Audit;
using ShramSafal.Domain.Farms;
using ShramSafal.Domain.Finance;
using ShramSafal.Domain.Logs;
using ShramSafal.Domain.RecordPrivacy;
using ShramSafal.Domain.Tests.Common;
using ShramSafal.Domain.Tests.Dfes;

namespace ShramSafal.Domain.Tests.Finance;

/// <summary>
/// One farm with four plots (A 1 acre, B 3, C 10, D 1), its owner, and every door the split tests go through: allocate, correct, the plot
/// summary and the farm summary. The clock moves one minute with every write, so "after the split" means after it.
/// </summary>
internal sealed class SplitDoorWorld
{
    public static readonly Guid Farm = Guid.Parse("5d000000-0000-4000-8000-0000000000f1");
    public static readonly Guid PlotA = Guid.Parse("5d000000-0000-4000-8000-0000000000a1");
    public static readonly Guid PlotB = Guid.Parse("5d000000-0000-4000-8000-0000000000a2");
    public static readonly Guid PlotC = Guid.Parse("5d000000-0000-4000-8000-0000000000a3");
    public static readonly Guid PlotD = Guid.Parse("5d000000-0000-4000-8000-0000000000a4");
    public static readonly Guid Owner = Guid.Parse("5d000000-0000-4000-8000-000000000001");
    public static readonly Guid Other = Guid.Parse("5d000000-0000-4000-8000-000000000002");
    public static readonly DateOnly Day = new(2026, 12, 4);
    public static readonly DateTime Start = new(2026, 12, 4, 6, 0, 0, DateTimeKind.Utc);

    public SplitDoorWorld()
    {
        foreach (var (id, name, acres) in new[] { (PlotA, "A", 1m), (PlotB, "B", 3m), (PlotC, "C", 10m), (PlotD, "D", 1m) })
        {
            Repo.Plots.Add(Plot.Create(id, new FarmId(Farm), name, acres, Start));
        }

        Repo.Access[Owner] = new FarmAccess(AppRole.PrimaryOwner, MembershipStatus.Active, IsRegistrant: true, null);
    }

    public SplitRepo Repo { get; } = new();

    public MovingClock Clock { get; } = new();

    public Analytics Events { get; } = new();

    /// <summary>One record over several plots whose one priced input line made one money entry with no plot.</summary>
    public (DailyLog Log, CostEntry Entry) SharedSpray(decimal amount, params Guid[] plots)
    {
        var log = DailyLog.CreateForMultiPlot(Guid.NewGuid(), new FarmId(Farm), plots, new UserId(Owner), Day, null, null, Start);
        return (log, RecordMoney(log, amount));
    }

    public CostEntry RecordMoney(DailyLog log, decimal amount, string moreOfTheLine = "")
    {
        Repo.Logs.Add(log);
        var line = Guid.NewGuid().ToString("D");
        Repo.Contents.Add(ProductDay.ContentOf(
            log, "{\"schema\":1,\"inputs\":[{\"id\":\"" + line + "\",\"productName\":\"सल्फर\",\"cost\":"
                + amount.ToString(System.Globalization.CultureInfo.InvariantCulture) + moreOfTheLine + "}]}"));
        return Entry(MoneyEntryIdentity.ForRecordLine(log.Id, MoneyEntryIdentity.Input, line), amount);
    }

    /// <summary>A farm's own bill typed on its own: no record made it.</summary>
    public CostEntry FarmBill(decimal amount) => Entry(Guid.NewGuid(), amount);

    public Task<Result<DayLedgerDto>> Allocate(CostEntry entry, string basis, params (Guid Plot, decimal Amount)[] shares)
    {
        Clock.Tick();
        return new AllocateGlobalExpenseHandler(Repo, new Ids(), Clock, new AllowAll(), Events).HandleAsync(
            new AllocateGlobalExpenseCommand(
                entry.Id, basis, shares.Select(s => new AllocateGlobalExpenseAllocationCommand(s.Plot, s.Amount)).ToList(),
                Owner, DayLedgerId: null, ActorRole: "primaryowner"));
    }

    public async Task Correct(CostEntry entry, decimal amount)
    {
        Clock.Tick();
        var result = await new CorrectCostEntryHandler(Repo, new Ids(), Clock, new AllowAll(), Events).HandleAsync(
            new CorrectCostEntryCommand(entry.Id, amount, "INR", "बिल पाहून दुरुस्त", Owner));
        result.IsSuccess.Should().BeTrue(result.IsFailure ? result.Error.Code : "");
    }

    /// <summary>The money of a removed line: corrected to nothing, as the record edit does it.</summary>
    public void SetToNothing(CostEntry entry)
    {
        Clock.Tick();
        Repo.Corrections.Add(FinanceCorrection.NoLongerSpent(
            Guid.NewGuid(), entry.Id, entry.Amount, "INR", "ओळ काढली", new UserId(Owner), Clock.UtcNow));
    }

    public async Task<PlotFinanceSummaryDto> PlotSummary(Guid plot, Guid? reader = null)
    {
        var result = await new GetPlotFinanceSummaryHandler(Repo, Clock).HandleAsync(new GetPlotFinanceSummaryQuery(reader ?? Owner, plot));
        result.IsSuccess.Should().BeTrue(result.IsFailure ? result.Error.Code : "");
        return result.Value!;
    }

    public async Task<FinanceSummaryDto> FarmSummary(Guid? reader = null)
    {
        var result = await new GetFinanceSummaryHandler(Repo, Clock).HandleAsync(new GetFinanceSummaryQuery(reader ?? Owner, "plot"));
        result.IsSuccess.Should().BeTrue(result.IsFailure ? result.Error.Code : "");
        return result.Value!;
    }

    public void SeatOnChosenPlots(Guid user, params Guid[] plots) => Repo.Access[user] = new FarmAccess(
        AppRole.Mukadam, MembershipStatus.Active, IsRegistrant: false, FarmPermission.SeeMoney,
        PlotScope: MembershipPlotScope.ChosenPlots, ScopePlotIds: plots);

    private CostEntry Entry(Guid id, decimal amount)
    {
        var entry = CostEntry.Create(id, new FarmId(Farm), null, null, "other", "सल्फर", amount, "INR", Day, new UserId(Owner), null, Start);
        Repo.Entries.Add(entry);
        return entry;
    }

    internal sealed class MovingClock : IClock
    {
        public DateTime UtcNow { get; private set; } = Start;

        public void Tick() => UtcNow = UtcNow.AddMinutes(1);
    }

    internal sealed class Analytics : IAnalyticsWriter
    {
        public List<AnalyticsEvent> Written { get; } = [];

        public Task EmitAsync(AnalyticsEvent e, CancellationToken ct = default)
        {
            Written.Add(e);
            return Task.CompletedTask;
        }

        public Task EmitManyAsync(IEnumerable<AnalyticsEvent> events, CancellationToken ct = default)
        {
            Written.AddRange(events);
            return Task.CompletedTask;
        }
    }

    private sealed class Ids : IIdGenerator
    {
        public Guid New() => Guid.NewGuid();
    }

    private sealed class AllowAll : IEntitlementPolicy
    {
        public Task<EntitlementDecision> EvaluateAsync(UserId userId, FarmId farmId, PaidFeature feature, CancellationToken ct = default) =>
            Task.FromResult(new EntitlementDecision(true, EntitlementReason.Allowed, null));
    }

    internal sealed class SplitRepo : FakeShramSafalRepository, IShramSafalRepository
    {
        public List<Plot> Plots { get; } = [];
        public List<DailyLog> Logs { get; } = [];
        public List<DailyLogContent> Contents { get; } = [];
        public List<CostEntry> Entries { get; } = [];
        public List<DayLedger> Ledgers { get; } = [];
        public List<FinanceCorrection> Corrections { get; } = [];
        public List<RestrictedRecord> Restricted { get; } = [];
        public List<AuditEvent> Audit { get; } = [];
        public Dictionary<Guid, FarmAccess> Access { get; } = [];

        // D-205 slice 2 - the per-plot context rows, and (opt-in, so the split pulls keep asking only what they asked) the records.
        public List<DailyLogPlotEntry> PlotEntries { get; } = [];

        public bool ServeLogs { get; set; }

        public override Task<List<DailyLog>> GetDailyLogsChangedSinceAsync(DateTime sinceUtc, CancellationToken ct = default) =>
            ServeLogs
                ? Task.FromResult(Logs.Where(l => l.ModifiedAtUtc > sinceUtc).ToList())
                : base.GetDailyLogsChangedSinceAsync(sinceUtc, ct);

        Task<IReadOnlyList<DailyLogPlotEntry>> IShramSafalRepository.GetPlotEntriesForDailyLogsAsync(
            IReadOnlyCollection<Guid> dailyLogIds, CancellationToken ct) =>
            Task.FromResult<IReadOnlyList<DailyLogPlotEntry>>(PlotEntries.Where(e => dailyLogIds.Contains(e.DailyLogId)).ToList());

        public override Task<Plot?> GetPlotByIdAsync(Guid plotId, CancellationToken ct = default) =>
            Task.FromResult(Plots.FirstOrDefault(p => p.Id == plotId));

        public override Task<List<Plot>> GetPlotsByFarmIdAsync(Guid farmId, CancellationToken ct = default) =>
            Task.FromResult(Plots.Where(p => (Guid)p.FarmId == farmId).ToList());

        public override Task<bool> IsUserMemberOfFarmAsync(Guid farmId, Guid userId, CancellationToken ct = default) =>
            Task.FromResult(farmId == Farm && Access.ContainsKey(userId));

        public override Task<List<Guid>> GetFarmIdsForUserAsync(Guid userId, CancellationToken ct = default) =>
            Task.FromResult(Access.ContainsKey(userId) ? new List<Guid> { Farm } : []);

        public override Task<AppRole?> GetUserRoleForFarmAsync(Guid farmId, Guid userId, CancellationToken ct = default) =>
            Task.FromResult<AppRole?>(farmId == Farm && Access.TryGetValue(userId, out var access) ? access.Role : null);

        Task<FarmAccess?> IShramSafalRepository.GetFarmAccessForUserAsync(Guid farmId, Guid userId, CancellationToken ct) =>
            Task.FromResult(farmId == Farm ? Access.GetValueOrDefault(userId) : null);

        Task<IReadOnlyDictionary<Guid, FarmAccess?>> IShramSafalRepository.GetFarmAccessesForUserAsync(
            Guid userId, IReadOnlyCollection<Guid> farmIds, CancellationToken ct) =>
            Task.FromResult<IReadOnlyDictionary<Guid, FarmAccess?>>(
                farmIds.Distinct().ToDictionary(id => id, id => id == Farm ? Access.GetValueOrDefault(userId) : null));

        Task<IReadOnlyList<RestrictedRecord>> IShramSafalRepository.GetRestrictedRecordsAsync(
            IReadOnlyCollection<Guid> farmIds, CancellationToken ct) =>
            Task.FromResult<IReadOnlyList<RestrictedRecord>>(Restricted);

        Task<IReadOnlyList<Guid>> IShramSafalRepository.GetFarmsMaybeReadByPlaceAsync(
            Guid userId, IReadOnlyCollection<Guid> farmIds, CancellationToken ct) =>
            Task.FromResult<IReadOnlyList<Guid>>(
                Access.GetValueOrDefault(userId) is { PlotScope: MembershipPlotScope.ChosenPlots } ? [Farm] : []);

        Task<IReadOnlyList<RecordPlace>> IShramSafalRepository.GetRecordPlacesAsync(
            IReadOnlyCollection<Guid> farmIds, CancellationToken ct) =>
            Task.FromResult<IReadOnlyList<RecordPlace>>(
            [
                .. Logs.Select(l => RecordPlace.OfLog(
                    l.Id, Farm, l.OperatorUserId.Value, l.LogDate, l.CreatedAtUtc, l.Scope, l.PlotId, l.PlotIds.ToList(), null)),
                .. Entries.Select(e => RecordPlace.OfCost(
                    e.Id, Farm, e.CreatedByUserId.Value, e.EntryDate, e.CreatedAtUtc, e.PlotId, null, null)),
            ]);

        public override Task<CostEntry?> GetCostEntryByIdAsync(Guid costEntryId, CancellationToken ct = default) =>
            Task.FromResult(Entries.FirstOrDefault(e => e.Id == costEntryId));

        public override Task<List<CostEntry>> GetCostEntriesAsync(DateOnly? fromDate, DateOnly? toDate, CancellationToken ct = default) =>
            Task.FromResult(Entries.ToList());

        public override Task<List<CostEntry>> GetCostEntriesByIdsAsync(IEnumerable<Guid> costEntryIds, CancellationToken ct = default) =>
            Task.FromResult(Entries.Where(e => costEntryIds.Contains(e.Id)).ToList());

        public override Task<List<FinanceCorrection>> GetCorrectionsForEntriesAsync(
            IEnumerable<Guid> costEntryIds, CancellationToken ct = default) =>
            Task.FromResult(Corrections.Where(c => costEntryIds.Contains(c.CostEntryId)).ToList());

        public override Task AddFinanceCorrectionAsync(FinanceCorrection correction, CancellationToken ct = default)
        {
            Corrections.Add(correction);
            return Task.CompletedTask;
        }

        public override Task<List<CostEntry>> GetCostEntriesChangedSinceAsync(DateTime sinceUtc, CancellationToken ct = default) =>
            Task.FromResult(Entries.Where(e => e.ModifiedAtUtc > sinceUtc).ToList());

        public override Task<List<FinanceCorrection>> GetFinanceCorrectionsChangedSinceAsync(DateTime sinceUtc, CancellationToken ct = default) =>
            Task.FromResult(Corrections.Where(c => c.ModifiedAtUtc > sinceUtc).ToList());

        public override Task<List<DayLedger>> GetDayLedgersChangedSinceAsync(DateTime sinceUtc, CancellationToken ct = default) =>
            Task.FromResult(Ledgers.Where(l => l.ModifiedAtUtc > sinceUtc).ToList());

        public override Task<DailyLog?> GetDailyLogByIdAsync(Guid dailyLogId, CancellationToken ct = default) =>
            Task.FromResult(Logs.FirstOrDefault(l => l.Id == dailyLogId));

        public override Task<List<DayLedger>> GetDayLedgersForFarm(Guid farmId, DateOnly from, DateOnly to, CancellationToken ct = default) =>
            Task.FromResult(Ledgers.Where(l => (Guid)l.FarmId == farmId && l.LedgerDate >= from && l.LedgerDate <= to).ToList());

        public override Task<DayLedger?> GetDayLedgerBySourceCostEntryIdAsync(Guid costEntryId, CancellationToken ct = default) =>
            Task.FromResult(Ledgers.FirstOrDefault(l => l.SourceCostEntryId == costEntryId));

        // The database keeps one ledger per money entry (unique index on source_cost_entry_id).
        public override Task AddDayLedgerAsync(DayLedger dayLedger, CancellationToken ct = default)
        {
            if (Ledgers.Any(l => l.SourceCostEntryId == dayLedger.SourceCostEntryId))
            {
                throw new InvalidOperationException("23505: day_ledgers.source_cost_entry_id is unique");
            }

            Ledgers.Add(dayLedger);
            return Task.CompletedTask;
        }

        public override Task<IReadOnlyList<DailyLog>> GetDailyLogsForFarmDateAsync(Guid farmId, DateOnly localDate, CancellationToken ct = default) =>
            Task.FromResult<IReadOnlyList<DailyLog>>(Logs.Where(l => (Guid)l.FarmId == farmId && l.LogDate == localDate).ToList());

        Task<IReadOnlyList<DailyLogContent>> IShramSafalRepository.GetDailyLogContentVersionsAsync(Guid dailyLogId, CancellationToken ct) =>
            Task.FromResult<IReadOnlyList<DailyLogContent>>(Contents.Where(c => c.DailyLogId == dailyLogId).ToList());

        // As the real read: the newest version of each record asked for.
        Task<IReadOnlyList<DailyLogContent>> IShramSafalRepository.GetCurrentDailyLogContentsAsync(
            IReadOnlyCollection<Guid> dailyLogIds, CancellationToken ct) =>
            Task.FromResult<IReadOnlyList<DailyLogContent>>(Contents
                .Where(c => dailyLogIds.Contains(c.DailyLogId))
                .GroupBy(c => c.DailyLogId)
                .Select(g => g.OrderByDescending(c => c.ContentVersion).First())
                .ToList());

        public override Task AddAuditEventAsync(AuditEvent auditEvent, CancellationToken ct = default)
        {
            Audit.Add(auditEvent);
            return Task.CompletedTask;
        }

        // register G37 - the trail read back, and what the add-a-bill door asks of the farm.
        public override Task<List<AuditEvent>> GetAuditEventsForEntityAsync(Guid entityId, string entityType, CancellationToken ct = default) =>
            Task.FromResult(Audit.Where(a => a.EntityId == entityId && a.EntityType == entityType).ToList());

        Task<IReadOnlyList<AuditEvent>> IShramSafalRepository.GetAuditEventsForFarmByActionsAsync(
            Guid farmId, IReadOnlyCollection<string> actions, CancellationToken ct) =>
            Task.FromResult<IReadOnlyList<AuditEvent>>(Audit.Where(a => a.FarmId == farmId && actions.Contains(a.Action)).ToList());

        public Domain.Farms.Farm? FarmRow { get; set; }

        public override Task<Domain.Farms.Farm?> GetFarmByIdAsync(Guid farmId, CancellationToken ct = default) => Task.FromResult(FarmRow);

        public override Task<List<CostEntry>> GetCostEntriesForDuplicateCheck(
            FarmId farmId, Guid? plotId, string category, DateTime since, CancellationToken ct = default) =>
            Task.FromResult(Entries.Where(e => e.FarmId == farmId && e.PlotId == plotId && e.CreatedAtUtc >= since)
                .OrderByDescending(e => e.CreatedAtUtc).ToList());

        public override Task AddCostEntryAsync(CostEntry costEntry, CancellationToken ct = default)
        {
            Entries.Add(costEntry);
            return Task.CompletedTask;
        }

        public override Task SaveChangesAsync(CancellationToken ct = default) => Task.CompletedTask;
    }
}
