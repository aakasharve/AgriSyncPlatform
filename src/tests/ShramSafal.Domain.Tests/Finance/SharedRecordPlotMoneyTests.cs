// spec: D-205 (register S4, first slice; audit A2) - one record over several plots: its money is counted once, never invented per plot
using System.Text.Json;
using AgriSync.SharedKernel.Contracts.Ids;
using AgriSync.SharedKernel.Contracts.Roles;
using FluentAssertions;
using ShramSafal.Application.Contracts.Dtos;
using ShramSafal.Application.Ports;
using ShramSafal.Application.Services;
using ShramSafal.Application.UseCases.Finance.GetFinanceSummary;
using ShramSafal.Application.UseCases.Finance.GetPlotFinanceSummary;
using ShramSafal.Domain.Farms;
using ShramSafal.Domain.Finance;
using ShramSafal.Domain.Logs;
using ShramSafal.Domain.RecordPrivacy;
using ShramSafal.Domain.Tests.Common;
using ShramSafal.Domain.Tests.Dfes;
using Xunit;

namespace ShramSafal.Domain.Tests.Finance;

/// <summary>
/// "तिन्ही प्लॉटच्या फवारणीला तीन हजार": one record over plots A, B and C with ₹3,000 and no split stated. Each of the three plots
/// is shown the ₹3,000 as shared and unsplit ("वाटणी बाकी"); it is in no plot's own total; the farm's total holds it once; only a
/// split somebody states puts a share on a plot.
/// </summary>
public sealed class SharedRecordPlotMoneyTests
{
    private static readonly Guid Farm = Guid.Parse("5a000000-0000-4000-8000-0000000000f1");
    private static readonly Guid PlotA = Guid.Parse("5a000000-0000-4000-8000-0000000000a1");
    private static readonly Guid PlotB = Guid.Parse("5a000000-0000-4000-8000-0000000000a2");
    private static readonly Guid PlotC = Guid.Parse("5a000000-0000-4000-8000-0000000000a3");
    private static readonly Guid PlotD = Guid.Parse("5a000000-0000-4000-8000-0000000000a4");
    private static readonly Guid Owner = Guid.Parse("5a000000-0000-4000-8000-000000000001");
    private static readonly Guid Other = Guid.Parse("5a000000-0000-4000-8000-000000000002");
    private static readonly DateOnly Day = new(2026, 12, 4);
    private static readonly DateTime Now = new(2026, 12, 4, 6, 0, 0, DateTimeKind.Utc);

    [Fact]
    public async Task Three_plots_and_no_split_each_plot_is_shown_the_whole_sum_as_shared_and_adds_none_of_it()
    {
        var repo = Repo();
        var (log, entry) = repo.AddSharedSpray([PlotA, PlotB, PlotC], 3000m);

        foreach (var plot in new[] { PlotA, PlotB, PlotC })
        {
            var summary = await PlotSummary(repo, plot);

            summary.DirectCosts.Should().Be(0m, "no part of it is this plot's own");
            summary.AllocatedCosts.Should().Be(0m, "nobody stated a split");
            summary.TotalCosts.Should().Be(0m, "never 1,000 each and never 3,000 each");
            summary.SharedUnsplitCosts.Should().Be(3000m);
            var shared = summary.SharedUnsplit.Should().ContainSingle().Subject;
            shared.CostEntryId.Should().Be(entry.Id, "the same one entry under every plot");
            shared.DailyLogId.Should().Be(log.Id);
            shared.Amount.Should().Be(3000m, "whole, never divided");
            shared.SharedPlotCount.Should().Be(3);
            shared.PlotIds.Should().Equal(PlotA, PlotB, PlotC);
        }

        var outside = await PlotSummary(repo, PlotD);
        outside.SharedUnsplitCosts.Should().Be(0m, "the record does not name this plot");
        outside.SharedUnsplit.Should().BeNull();
    }

    [Fact]
    public async Task Three_plots_and_no_split_the_farm_total_counts_the_money_once()
    {
        var repo = Repo();
        repo.AddSharedSpray([PlotA, PlotB, PlotC], 3000m);
        repo.AddOwnEntry(PlotA, 500m);

        var farm = await FarmSummary(repo);
        var a = await PlotSummary(repo, PlotA);

        farm.GrandTotal.Should().Be(3500m, "the shared 3,000 once, plus plot A's own 500");
        farm.Items.Single(i => i.GroupKey == "unassigned-plot").TotalAmount.Should().Be(3000m, "on no plot's row");
        farm.Items.Single(i => i.GroupKey == PlotA.ToString()).TotalAmount.Should().Be(500m);
        farm.Items.Should().HaveCount(2, "no row for plot B or C: no share was invented for them");
        a.TotalCosts.Should().Be(500m, "its own money only");
        a.SharedUnsplitCosts.Should().Be(3000m, "beside it, not inside it");
    }

    // spec: plr-d10 register G25 (D-204) - while "which plot" is not answered, the money is on neither anchor plot's page.
    [Fact]
    public async Task Money_of_a_record_whose_plots_are_not_decided_is_shown_on_none_of_them_and_stays_once_in_the_farm_total()
    {
        var repo = Repo();
        repo.AddSharedSpray([PlotA, PlotB], 900m, marks: ",\"placeKind\":\"otherPlace\",\"placeAnchor\":[\"" + PlotA + "\",\"" + PlotB + "\"]");

        foreach (var plot in new[] { PlotA, PlotB })
        {
            var summary = await PlotSummary(repo, plot);
            summary.TotalCosts.Should().Be(0m);
            summary.SharedUnsplitCosts.Should().Be(0m, "the record is not yet known to be about this plot");
            summary.SharedUnsplit.Should().BeNull();
        }

        (await FarmSummary(repo)).GrandTotal.Should().Be(900m, "it is still the farm's money, counted once");
    }

    [Fact]
    public async Task A_stated_split_ends_split_pending_and_the_farm_total_does_not_move()
    {
        var repo = Repo();
        var (_, entry) = repo.AddSharedSpray([PlotA, PlotB, PlotC], 3000m);
        repo.Split(entry, (PlotA, 2500m), (PlotB, 500m));

        var a = await PlotSummary(repo, PlotA);
        var b = await PlotSummary(repo, PlotB);
        var c = await PlotSummary(repo, PlotC);
        var farm = await FarmSummary(repo);

        a.TotalCosts.Should().Be(2500m);
        b.TotalCosts.Should().Be(500m);
        c.TotalCosts.Should().Be(0m);
        new[] { a, b, c }.Should().OnlyContain(s => s.SharedUnsplitCosts == 0m && s.SharedUnsplit == null, "the split has been stated");
        farm.GrandTotal.Should().Be(3000m);
    }

    [Fact]
    public async Task The_shared_sum_is_what_the_entry_says_now()
    {
        var repo = Repo();
        var (_, entry) = repo.AddSharedSpray([PlotA, PlotB], 3000m);
        repo.Corrections.Add(FinanceCorrection.Create(
            Guid.NewGuid(), entry.Id, 3000m, 2800m, "INR", "spoken again", new UserId(Owner), Now.AddHours(1)));

        var summary = await PlotSummary(repo, PlotB);

        summary.SharedUnsplitCosts.Should().Be(2800m);
        summary.SharedUnsplit.Should().ContainSingle().Which.SharedPlotCount.Should().Be(2);
    }

    [Fact]
    public async Task Money_no_shared_records_line_made_is_put_on_no_plot_and_stays_once_in_the_farm_total()
    {
        var repo = Repo();
        // A farm-wide bill typed on its own: no record made it.
        repo.AddLooseEntry(900m);
        // A record of the WHOLE farm names no plot set: its money is not "shared by these plots".
        var wholeFarm = DailyLog.CreateForFarm(Guid.NewGuid(), new FarmId(Farm), new UserId(Owner), Day, null, null, Now);
        repo.AddRecordWithMoney(wholeFarm, 700m);

        var a = await PlotSummary(repo, PlotA);
        var farm = await FarmSummary(repo);

        a.SharedUnsplitCosts.Should().Be(0m, "a link is never guessed from the day or the amount");
        a.SharedUnsplit.Should().BeNull();
        a.TotalCosts.Should().Be(0m);
        farm.GrandTotal.Should().Be(1600m);
    }

    [Fact]
    public async Task A_shared_sum_its_audience_keeps_from_him_is_not_shown_and_is_said_to_be_left_out()
    {
        var repo = Repo();
        var (_, entry) = repo.AddSharedSpray([PlotA, PlotB], 3000m);
        entry.SetAudience(RecordAudience.OnlyMe, Now);
        repo.Restricted.Add(RestrictedRecord.Of(entry, []));
        repo.Access[Other] = new FarmAccess(AppRole.SecondaryOwner, MembershipStatus.Active, IsRegistrant: false, FarmPermission.SeeMoney);

        var others = await PlotSummary(repo, PlotA, Other);
        var owners = await PlotSummary(repo, PlotA);

        others.SharedUnsplitCosts.Should().Be(0m);
        others.SharedUnsplit.Should().BeNull();
        others.RecordsNotCounted.Should().Be(1);
        owners.SharedUnsplitCosts.Should().Be(3000m);
        owners.RecordsNotCounted.Should().Be(0);
    }

    [Fact]
    public async Task A_seat_on_chosen_plots_is_shown_no_shared_sum_he_did_not_make()
    {
        var repo = Repo();
        var (log, entry) = repo.AddSharedSpray([PlotA, PlotB], 3000m);
        repo.OnChosenPlots(Other, [PlotA], log, entry);

        var summary = await PlotSummary(repo, PlotA, Other);

        summary.SharedUnsplitCosts.Should().Be(0m, "a shared cost is the whole record's, across a plot that is not his");
        summary.SharedUnsplit.Should().BeNull();
        summary.RecordsNotCounted.Should().Be(0, "kept by place, not by its audience");
    }

    [Fact]
    public async Task A_seat_on_chosen_plots_sees_his_own_shared_sum_with_only_his_plots_named_and_the_true_count()
    {
        var repo = Repo();
        var (log, entry) = repo.AddSharedSpray([PlotA, PlotB], 3000m, maker: Other);
        repo.OnChosenPlots(Other, [PlotA], log, entry);

        var shared = (await PlotSummary(repo, PlotA, Other)).SharedUnsplit.Should().ContainSingle().Subject;

        shared.Amount.Should().Be(3000m);
        shared.PlotIds.Should().Equal(PlotA);
        shared.SharedPlotCount.Should().Be(2, "the sum is still shared by two plots");
    }

    [Fact]
    public async Task With_nothing_shared_the_answer_carries_no_new_key()
    {
        var repo = Repo();
        repo.AddOwnEntry(PlotA, 500m);

        var json = JsonSerializer.Serialize(await PlotSummary(repo, PlotA), new JsonSerializerOptions(JsonSerializerDefaults.Web));

        json.Should().NotContain("sharedUnsplit");
    }

    [Fact]
    public async Task With_a_shared_sum_the_answer_names_it_under_its_own_keys()
    {
        var repo = Repo();
        repo.AddSharedSpray([PlotA, PlotB], 3000m);

        var json = JsonSerializer.Serialize(await PlotSummary(repo, PlotA), new JsonSerializerOptions(JsonSerializerDefaults.Web));
        using var document = JsonDocument.Parse(json);

        document.RootElement.GetProperty("totalCosts").GetDecimal().Should().Be(0m);
        document.RootElement.GetProperty("sharedUnsplitCosts").GetDecimal().Should().Be(3000m);
        document.RootElement.GetProperty("sharedUnsplit")[0].EnumerateObject().Select(p => p.Name).Should().BeEquivalentTo(
            "costEntryId", "dailyLogId", "entryDate", "amount", "currencyCode", "sharedPlotCount", "plotIds");
    }

    // ── harness ──────────────────────────────────────────────────────────────

    private static MoneyRepo Repo()
    {
        var repo = new MoneyRepo();
        foreach (var (id, name) in new[] { (PlotA, "A"), (PlotB, "B"), (PlotC, "C"), (PlotD, "D") })
        {
            repo.Plots.Add(Plot.Create(id, new FarmId(Farm), name, 1m, Now));
        }

        repo.Access[Owner] = new FarmAccess(AppRole.PrimaryOwner, MembershipStatus.Active, IsRegistrant: true, null);
        return repo;
    }

    private static async Task<PlotFinanceSummaryDto> PlotSummary(MoneyRepo repo, Guid plot, Guid? reader = null)
    {
        var result = await new GetPlotFinanceSummaryHandler(repo, new ClockAt(Now))
            .HandleAsync(new GetPlotFinanceSummaryQuery(reader ?? Owner, plot));
        result.IsSuccess.Should().BeTrue(result.IsFailure ? result.Error.Code : "");
        return result.Value!;
    }

    private static async Task<FinanceSummaryDto> FarmSummary(MoneyRepo repo)
    {
        var result = await new GetFinanceSummaryHandler(repo, new ClockAt(Now))
            .HandleAsync(new GetFinanceSummaryQuery(Owner, "plot"));
        result.IsSuccess.Should().BeTrue(result.IsFailure ? result.Error.Code : "");
        return result.Value!;
    }

    private sealed class MoneyRepo : FakeShramSafalRepository, IShramSafalRepository
    {
        public List<Plot> Plots { get; } = [];
        public List<DailyLog> Logs { get; } = [];
        public List<DailyLogContent> Contents { get; } = [];
        public List<CostEntry> Entries { get; } = [];
        public List<DayLedger> Ledgers { get; } = [];
        public List<FinanceCorrection> Corrections { get; } = [];
        public List<RestrictedRecord> Restricted { get; } = [];
        public List<RecordPlace> Places { get; } = [];
        public Dictionary<Guid, FarmAccess> Access { get; } = [];

        public (DailyLog Log, CostEntry Entry) AddSharedSpray(
            IReadOnlyList<Guid> plots, decimal amount, Guid? maker = null, string marks = "")
        {
            var log = DailyLog.CreateForMultiPlot(
                Guid.NewGuid(), new FarmId(Farm), plots, new UserId(maker ?? Owner), Day, null, null, Now);
            return (log, AddRecordWithMoney(log, amount, marks));
        }

        // A record whose one priced input line made one money entry, under the id derived from the record and the line; the
        // entry has no plot, as the phone and the server store money of a record that is not one plot's.
        public CostEntry AddRecordWithMoney(DailyLog log, decimal amount, string marks = "")
        {
            Logs.Add(log);
            var line = Guid.NewGuid().ToString("D");
            Contents.Add(ProductDay.ContentOf(
                log, "{\"schema\":1,\"inputs\":[{\"id\":\"" + line + "\",\"productName\":\"सल्फर\",\"cost\":"
                    + amount.ToString(System.Globalization.CultureInfo.InvariantCulture) + marks + "}]}"));
            return Add(MoneyEntryIdentity.ForRecordLine(log.Id, MoneyEntryIdentity.Input, line), null, amount, log.OperatorUserId.Value);
        }

        public void AddOwnEntry(Guid plot, decimal amount) => Add(Guid.NewGuid(), plot, amount, Owner);

        public void AddLooseEntry(decimal amount) => Add(Guid.NewGuid(), null, amount, Owner);

        public void Split(CostEntry entry, params (Guid Plot, decimal Amount)[] shares) => Ledgers.Add(DayLedger.Create(
            Guid.NewGuid(), new FarmId(Farm), entry.Id, entry.EntryDate, "custom", new UserId(Owner),
            shares.Select(s => DayLedgerAllocation.Create(Guid.NewGuid(), s.Plot, s.Amount, "INR", Now)).ToList(), Now));

        public void OnChosenPlots(Guid user, Guid[] plots, DailyLog log, CostEntry entry)
        {
            Access[user] = new FarmAccess(
                AppRole.Mukadam, MembershipStatus.Active, IsRegistrant: false, FarmPermission.SeeMoney,
                PlotScope: MembershipPlotScope.ChosenPlots, ScopePlotIds: plots);
            Places.Add(RecordPlace.OfLog(
                log.Id, Farm, log.OperatorUserId.Value, log.LogDate, log.CreatedAtUtc, log.Scope, log.PlotId, log.PlotIds.ToList(), null));
            Places.Add(RecordPlace.OfCost(
                entry.Id, Farm, entry.CreatedByUserId.Value, entry.EntryDate, entry.CreatedAtUtc, entry.PlotId, null, null));
        }

        private CostEntry Add(Guid id, Guid? plot, decimal amount, Guid maker)
        {
            var entry = CostEntry.Create(
                id, new FarmId(Farm), plot, null, "other", "सल्फर", amount, "INR", Day, new UserId(maker), null, Now);
            Entries.Add(entry);
            return entry;
        }

        public override Task<Plot?> GetPlotByIdAsync(Guid plotId, CancellationToken ct = default) =>
            Task.FromResult(Plots.FirstOrDefault(p => p.Id == plotId));

        public override Task<bool> IsUserMemberOfFarmAsync(Guid farmId, Guid userId, CancellationToken ct = default) =>
            Task.FromResult(farmId == Farm && Access.ContainsKey(userId));

        public override Task<List<Guid>> GetFarmIdsForUserAsync(Guid userId, CancellationToken ct = default) =>
            Task.FromResult(Access.ContainsKey(userId) ? new List<Guid> { Farm } : []);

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
            Task.FromResult<IReadOnlyList<RecordPlace>>(Places);

        public override Task<List<CostEntry>> GetCostEntriesAsync(DateOnly? fromDate, DateOnly? toDate, CancellationToken ct = default) =>
            Task.FromResult(Entries.ToList());

        public override Task<List<CostEntry>> GetCostEntriesByIdsAsync(IEnumerable<Guid> costEntryIds, CancellationToken ct = default) =>
            Task.FromResult(Entries.Where(e => costEntryIds.Contains(e.Id)).ToList());

        public override Task<List<FinanceCorrection>> GetCorrectionsForEntriesAsync(
            IEnumerable<Guid> costEntryIds, CancellationToken ct = default) =>
            Task.FromResult(Corrections.Where(c => costEntryIds.Contains(c.CostEntryId)).ToList());

        public override Task<List<DayLedger>> GetDayLedgersForFarm(Guid farmId, DateOnly from, DateOnly to, CancellationToken ct = default) =>
            Task.FromResult(Ledgers.Where(l => (Guid)l.FarmId == farmId && l.LedgerDate >= from && l.LedgerDate <= to).ToList());

        public override Task<DayLedger?> GetDayLedgerBySourceCostEntryIdAsync(Guid costEntryId, CancellationToken ct = default) =>
            Task.FromResult(Ledgers.FirstOrDefault(l => l.SourceCostEntryId == costEntryId));

        public override Task<IReadOnlyList<DailyLog>> GetDailyLogsForFarmDateAsync(Guid farmId, DateOnly localDate, CancellationToken ct = default) =>
            Task.FromResult<IReadOnlyList<DailyLog>>(Logs.Where(l => (Guid)l.FarmId == farmId && l.LogDate == localDate).ToList());

        Task<IReadOnlyList<DailyLogContent>> IShramSafalRepository.GetDailyLogContentVersionsAsync(Guid dailyLogId, CancellationToken ct) =>
            Task.FromResult<IReadOnlyList<DailyLogContent>>(Contents.Where(c => c.DailyLogId == dailyLogId).ToList());

        Task<IReadOnlyList<DailyLogContent>> IShramSafalRepository.GetCurrentDailyLogContentsAsync(
            IReadOnlyCollection<Guid> dailyLogIds, CancellationToken ct) =>
            Task.FromResult<IReadOnlyList<DailyLogContent>>(Contents
                .Where(c => dailyLogIds.Contains(c.DailyLogId))
                .GroupBy(c => c.DailyLogId)
                .Select(versions => versions.OrderByDescending(c => c.ContentVersion).First())
                .ToList());
    }
}
