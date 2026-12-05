// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (register S4 slice 2, D-205; doctrine P4, P7) - the server's readers of a shared record
using System.Text;
using System.Text.Json;
using AgriSync.BuildingBlocks.Abstractions;
using AgriSync.SharedKernel.Contracts.Ids;
using AgriSync.SharedKernel.Contracts.Roles;
using FluentAssertions;
using ShramSafal.Application.Contracts.Dtos;
using ShramSafal.Application.Ports;
using ShramSafal.Application.Services;
using ShramSafal.Application.UseCases.Dfes.GetPlotDayUnderstanding;
using ShramSafal.Application.UseCases.Inputs.InputUseLedger;
using ShramSafal.Domain.Farms;
using ShramSafal.Domain.Inputs;
using ShramSafal.Domain.Logs;
using ShramSafal.Domain.Tests.Dfes;
using ShramSafal.Domain.Tests.Finance;
using Xunit;
using static ShramSafal.Domain.Tests.Dfes.ProductDay;

namespace ShramSafal.Domain.Tests.Logs;

public sealed class PlotEntryReaderTests
{
    private static readonly Guid Season = Guid.Parse("5e000000-0000-4000-8000-0000000000c3");
    private static readonly Guid Template = Guid.Parse("5e000000-0000-4000-8000-0000000000d3");
    private static readonly JsonSerializerOptions Wire = new(JsonSerializerDefaults.Web);

    // ── a plot's money ───────────────────────────────────────────────────────

    [Fact]
    public async Task A_plots_shared_money_names_that_plots_own_season_and_the_money_stays_whole_and_unsplit()
    {
        var w = new SplitDoorWorld();
        var (log, _) = w.SharedSpray(900m, SplitDoorWorld.PlotA, SplitDoorWorld.PlotB);
        w.Repo.PlotEntries.Add(Entry(log, SplitDoorWorld.PlotA, SplitDoorWorld.Start, known: true));
        w.Repo.PlotEntries.Add(Entry(log, SplitDoorWorld.PlotB, SplitDoorWorld.Start, known: false));

        var a = await w.PlotSummary(SplitDoorWorld.PlotA);
        var b = await w.PlotSummary(SplitDoorWorld.PlotB);

        var onA = a.SharedUnsplit.Should().ContainSingle().Subject;
        onA.CropCycleId.Should().Be(Season);
        onA.Amount.Should().Be(900m, "the whole of it: nothing is divided (P4, P7)");
        (a.DirectCosts, a.AllocatedCosts, a.TotalCosts, a.SharedUnsplitCosts).Should().Be((0m, 0m, 0m, 900m));
        var onB = b.SharedUnsplit.Should().ContainSingle().Subject;
        onB.CropCycleId.Should().BeNull("the server knows no season of that plot for that record");
        onB.Amount.Should().Be(900m);
        JsonSerializer.Serialize(onB, Wire).Should().NotContain("cropCycleId", "absent states nothing");
    }

    [Fact]
    public async Task A_row_left_behind_by_the_record_names_no_season()
    {
        var w = new SplitDoorWorld();
        var (log, _) = w.SharedSpray(900m, SplitDoorWorld.PlotA, SplitDoorWorld.PlotB);
        // The row was worked out while the record stood on another day; it was not worked out again since.
        var asItWas = DailyLog.CreateForMultiPlot(
            log.Id, log.FarmId, [SplitDoorWorld.PlotA, SplitDoorWorld.PlotB], log.OperatorUserId, log.LogDate.AddDays(-1), null, null,
            SplitDoorWorld.Start);
        w.Repo.PlotEntries.Add(Entry(asItWas, SplitDoorWorld.PlotA, SplitDoorWorld.Start, known: true));

        var a = await w.PlotSummary(SplitDoorWorld.PlotA);

        a.SharedUnsplit.Should().ContainSingle().Which.CropCycleId.Should().BeNull();
    }

    // ── a plot's day ─────────────────────────────────────────────────────────

    [Fact]
    public async Task A_plots_day_says_its_own_season_day_and_stage_for_a_shared_record_and_scores_as_before()
    {
        var without = DayRepo();
        var log = without.AddLog(SharedSprayLog(), Document(FoundName));
        var before = await ReadDay(without, Owner);

        without.PlotEntries.Add(Entry(log, PlotA, NoonOn(Day), known: true));
        without.PlotEntries.Add(Entry(log, PlotB, NoonOn(Day), known: false));
        var after = await ReadDay(without, Owner);

        var a = after.Single(r => r.PlotId == PlotA);
        a.SharedRecordContext.Should().Be(new PlotSharedContextDto(Season, "द्राक्ष", 3, "फुलोरा"));
        after.Single(r => r.PlotId == PlotB).SharedRecordContext.Should().BeNull("nothing is known of B: nothing is said");
        after.Select(r => (r.PlotId, r.Score0To10)).Should().Equal(before.Select(r => (r.PlotId, r.Score0To10)));
        JsonSerializer.Serialize(after.Single(r => r.PlotId == PlotB), Wire).Should().NotContain("sharedRecordContext");
    }

    [Fact]
    public async Task The_day_and_stage_of_a_plots_schedule_go_only_to_the_primary_account_holder()
    {
        var repo = DayRepo();
        repo.Roles[Checker] = AppRole.Mukadam;
        var log = repo.AddLog(SharedSprayLog(), Document(FoundName));
        repo.PlotEntries.Add(Entry(log, PlotA, NoonOn(Day), known: true));

        var seen = await ReadDay(repo, Checker);

        seen.Single(r => r.PlotId == PlotA).SharedRecordContext.Should().Be(new PlotSharedContextDto(Season, "द्राक्ष", null, null));
    }

    [Fact]
    public async Task Two_shared_records_that_disagree_about_the_plot_say_nothing()
    {
        var repo = DayRepo();
        var one = repo.AddLog(SharedSprayLog(), Document(FoundName));
        var two = repo.AddLog(SharedSprayLog(), Document(FoundName));
        repo.PlotEntries.Add(Entry(one, PlotA, NoonOn(Day), known: true));
        repo.PlotEntries.Add(DailyLogPlotEntry.Derive(
            Guid.NewGuid(), two, PlotA, new PlotDaySeason(Guid.NewGuid(), "कांदा", null, null, null, null), null, NoonOn(Day)));

        var rows = await ReadDay(repo, Owner);

        rows.Single(r => r.PlotId == PlotA).SharedRecordContext.Should().BeNull();
    }

    // ── the season ledger of products ────────────────────────────────────────

    [Fact]
    public async Task One_product_used_over_two_plots_is_one_line_with_its_quantity_once_and_each_plots_own_context()
    {
        var repo = LedgerFarm();
        var log = SharedSprayLog();
        repo.Logs.Add(log);
        repo.PlotEntries.Add(Entry(log, PlotA, NoonOn(Day), known: true));
        repo.PlotEntries.Add(Entry(log, PlotB, NoonOn(Day), known: false));
        var store = new OneUse(Used(log, plotId: null));

        var result = await Ledger(store, repo);
        var csv = Encoding.UTF8.GetString(InputUseLedgerCsv.Build(result)).TrimStart('﻿')
            .Split("\r\n", StringSplitOptions.RemoveEmptyEntries);

        var row = result.Rows.Should().ContainSingle("one use stays one row: nothing is repeated per plot").Subject;
        row.PlotId.Should().BeNull();
        row.Amount.Should().Be(5m);
        row.Plots.Should().Equal(
            new InputUsePlotDto(PlotA, "वरचा", "द्राक्ष", 3, "फुलोरा", "schedule"),
            new InputUsePlotDto(PlotB, "खालचा", null, null, null, null));
        result.Products.Should().ContainSingle().Which.Total.Should().Be(5m, "counted once");
        csv.Should().HaveCount(2, "a header and one line");
        csv[1].Should().Contain("\"वरचा; खालचा\",\"द्राक्ष; —\",\"3; —\",\"फुलोरा; —\"");
        csv[1].Split("\"5\"").Should().HaveCount(2, "the amount is written once");
        csv[1].Should().EndWith("\"schedule; —\"");
    }

    [Fact]
    public async Task A_shared_use_lists_every_plot_of_its_record_a_plot_with_no_row_with_everything_unknown()
    {
        var repo = LedgerFarm();
        var log = SharedSprayLog();
        repo.Logs.Add(log);
        repo.PlotEntries.Add(Entry(log, PlotA, NoonOn(Day), known: true)); // B's row was never written

        var result = await Ledger(new OneUse(Used(log, plotId: null)), repo);

        result.Rows.Single().Plots.Should().Equal(
            new InputUsePlotDto(PlotA, "वरचा", "द्राक्ष", 3, "फुलोरा", "schedule"),
            new InputUsePlotDto(PlotB, "खालचा", null, null, null, null));
    }

    [Fact]
    public async Task A_shared_use_with_no_row_at_all_still_lists_its_plots_and_a_one_plot_use_keeps_its_line_as_before()
    {
        var repo = LedgerFarm();
        var log = SharedSprayLog();
        repo.Logs.Add(log);

        var shared = await Ledger(new OneUse(Used(log, plotId: null)), repo);
        var single = await Ledger(new OneUse(Used(log, plotId: PlotA)), repo);
        var csv = Encoding.UTF8.GetString(InputUseLedgerCsv.Build(shared));

        shared.Rows.Single().Plots.Should().Equal(
            new InputUsePlotDto(PlotA, "वरचा", null, null, null, null),
            new InputUsePlotDto(PlotB, "खालचा", null, null, null, null));
        csv.Should().Contain("\"वरचा; खालचा\",\"\",\"\",\"\"", "the plots are the record's; no crop, day or stage is known");
        single.Rows.Single().Plots.Should().BeNull("a use on one plot carries its own columns");
        JsonSerializer.Serialize(single.Rows.Single(), Wire).Should().NotContain("\"plots\"");
    }

    // ── helpers ──────────────────────────────────────────────────────────────

    private static DailyLogPlotEntry Entry(DailyLog log, Guid plot, DateTime at, bool known) => DailyLogPlotEntry.Derive(
        Guid.NewGuid(), log, plot,
        known ? new PlotDaySeason(Season, "द्राक्ष", log.LogDate.AddDays(-3), DailyLogPlotEntry.DayZeroFromSchedule, Template, "फुलोरा") : null,
        known ? [] : null, at);

    private static LedgerRepo LedgerFarm()
    {
        var repo = new LedgerRepo();
        repo.Plots.Add(Plot.Create(PlotA, new FarmId(TheFarm), "वरचा", 1m, NoonOn(Day)));
        repo.Plots.Add(Plot.Create(PlotB, new FarmId(TheFarm), "खालचा", 3m, NoonOn(Day)));
        return repo;
    }

    private static DailyLog SharedSprayLog()
    {
        var log = DailyLog.CreateForMultiPlot(
            Guid.NewGuid(), new FarmId(TheFarm), [PlotA, PlotB], new UserId(Speaker), Day, null, null, NoonOn(Day));
        log.AddTask(Guid.NewGuid(), "Spraying", null, NoonOn(Day), executionStatus: ExecutionStatus.Completed);
        return log;
    }

    private static DayStore DayRepo()
    {
        var repo = new DayStore();
        repo.Roles[Owner] = AppRole.PrimaryOwner;
        repo.Plots.Add(Plot.Create(PlotA, new FarmId(TheFarm), "A", 1m, NoonOn(Day)));
        repo.Plots.Add(Plot.Create(PlotB, new FarmId(TheFarm), "B", 1m, NoonOn(Day)));
        return repo;
    }

    private static async Task<IReadOnlyList<PlotDayUnderstandingDto>> ReadDay(DayStore repo, Guid reader)
    {
        var result = await new GetPlotDayUnderstandingHandler(repo, new NoJobs(), new ClockAt(NoonOn(Day).AddDays(1)))
            .HandleAsync(new GetPlotDayUnderstandingQuery(TheFarm, Day, reader));
        result.IsSuccess.Should().BeTrue(result.IsFailure ? result.Error.Code : "");
        return result.Value!;
    }

    private static UsedInput Used(DailyLog log, Guid? plotId) => new(
        TheFarm, plotId, plotId is null ? null : "वरचा", Guid.NewGuid(), log.Id, Owner, log.LogDate, Guid.NewGuid(), 0, "सल्फर", null, null,
        5m, "kg", null, null, null, null, "Spray", null);

    private static async Task<InputUseLedgerDto> Ledger(IInputUseStore store, IShramSafalRepository repo)
    {
        var result = await new GetInputUseLedgerHandler(store, repo, new ClockAt(NoonOn(Day).AddDays(1)))
            .HandleAsync(TheFarm, Owner, Day.AddDays(-1), Day);
        result.IsSuccess.Should().BeTrue(result.IsFailure ? result.Error.Code : "");
        return result.Value!;
    }

    private sealed class DayStore : ProductRepo, IShramSafalRepository
    {
        public List<DailyLogPlotEntry> PlotEntries { get; } = [];

        Task<IReadOnlyList<DailyLogPlotEntry>> IShramSafalRepository.GetPlotEntriesForDailyLogsAsync(
            IReadOnlyCollection<Guid> dailyLogIds, CancellationToken ct) =>
            Task.FromResult<IReadOnlyList<DailyLogPlotEntry>>(PlotEntries.Where(e => dailyLogIds.Contains(e.DailyLogId)).ToList());
    }

    private sealed class LedgerRepo : Work.Handlers.StubShramSafalRepository, IShramSafalRepository
    {
        public List<Plot> Plots { get; } = [];
        public List<DailyLog> Logs { get; } = [];
        public List<DailyLogPlotEntry> PlotEntries { get; } = [];

        public override Task<FarmAccess?> GetFarmAccessForUserAsync(Guid farmId, Guid userId, CancellationToken ct = default) =>
            Task.FromResult<FarmAccess?>(farmId == TheFarm && userId == Owner
                ? new FarmAccess(AppRole.PrimaryOwner, MembershipStatus.Active, IsRegistrant: true, null)
                : null);

        public override Task<List<Plot>> GetPlotsByFarmIdAsync(Guid farmId, CancellationToken ct = default) =>
            Task.FromResult(Plots.Where(p => (Guid)p.FarmId == farmId).ToList());

        Task<IReadOnlyList<DailyLog>> IShramSafalRepository.GetDailyLogsForFarmByIdsAsync(
            FarmId farmId, IReadOnlyCollection<Guid> ids, CancellationToken ct) =>
            Task.FromResult<IReadOnlyList<DailyLog>>(Logs.Where(l => l.FarmId == farmId && ids.Contains(l.Id)).ToList());

        Task<IReadOnlyList<DailyLogPlotEntry>> IShramSafalRepository.GetPlotEntriesForDailyLogsAsync(
            IReadOnlyCollection<Guid> dailyLogIds, CancellationToken ct) =>
            Task.FromResult<IReadOnlyList<DailyLogPlotEntry>>(PlotEntries.Where(e => dailyLogIds.Contains(e.DailyLogId)).ToList());
    }

    private sealed class OneUse(UsedInput use) : IInputUseStore
    {
        public Task<IReadOnlyList<UsedInput>> ReadCurrentUsesAsync(
            Guid farmId, Guid? sourceDailyLogId, DateOnly? from, DateOnly? to, CancellationToken ct = default) =>
            Task.FromResult<IReadOnlyList<UsedInput>>([use]);

        public Task ReplaceAsync(
            Guid farmId, IReadOnlyCollection<Guid> inputItemIds,
            IReadOnlyList<InputUseFact> facts, IReadOnlyList<InputUseIngredient> ingredients, CancellationToken ct = default) =>
            throw new NotSupportedException();

        public Task<IReadOnlyList<InputUseLedgerRow>> ReadLedgerAsync(Guid farmId, DateOnly from, DateOnly to, CancellationToken ct = default) =>
            Task.FromResult<IReadOnlyList<InputUseLedgerRow>>([new InputUseLedgerRow(use, null, [])]);
    }
}
