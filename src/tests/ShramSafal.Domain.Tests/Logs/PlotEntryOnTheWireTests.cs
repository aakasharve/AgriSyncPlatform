// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (register S4 slice 2, D-205; doctrine P4, P11) - the per-plot context on the wire
using System.Text.Json;
using AgriSync.SharedKernel.Contracts.Ids;
using AgriSync.SharedKernel.Contracts.Roles;
using FluentAssertions;
using ShramSafal.Application.Contracts.Dtos;
using ShramSafal.Application.Services;
using ShramSafal.Domain.Farms;
using ShramSafal.Domain.Logs;
using ShramSafal.Domain.Schedules;
using ShramSafal.Domain.Tests.Finance;
using Xunit;
using World = ShramSafal.Domain.Tests.Logs.PlotEntryWorld;

namespace ShramSafal.Domain.Tests.Logs;

public sealed class PlotEntryOnTheWireTests
{
    private static readonly Guid Cycle = Guid.Parse("5e000000-0000-4000-8000-0000000000c2");
    private static readonly Guid Template = Guid.Parse("5e000000-0000-4000-8000-0000000000d2");
    private static readonly Guid Subscription = Guid.Parse("5e000000-0000-4000-8000-0000000000e2");
    private static readonly JsonSerializerOptions Wire = new(JsonSerializerDefaults.Web);

    [Fact]
    public void The_pulled_record_carries_each_plots_context_in_the_records_plot_order_under_stated_keys()
    {
        var (log, rows) = Shared();

        var dto = log.ToDto(plotEntries: rows.AsEnumerable().Reverse().ToList());
        using var document = JsonDocument.Parse(JsonSerializer.Serialize(dto, Wire));

        dto.PlotEntries!.Select(e => e.PlotId).Should().Equal(World.PlotA, World.PlotB);
        var wire = document.RootElement.GetProperty("plotEntries");
        wire[0].EnumerateObject().Select(p => p.Name).Should().Equal(
            "plotId", "cropCycleId", "cropName", "dayZeroDate", "dayZeroSource", "scheduleTemplateId", "dayOfSeason", "stageName",
            "scheduleChecks", "derivedAtUtc");
        wire[0].GetProperty("dayOfSeason").GetInt32().Should().Be(40);
        wire[0].GetProperty("scheduleChecks")[0].EnumerateObject().Select(p => p.Name).Should().Equal(
            "taskId", "outcome", "scheduleSubscriptionId", "prescribedTaskId", "deltaDays");
        wire[0].GetProperty("scheduleChecks")[0].GetProperty("outcome").GetString().Should().Be("OnTime");
        wire[1].GetProperty("cropCycleId").ValueKind.Should().Be(JsonValueKind.Null, "unknown is said as empty, never filled");
        wire[1].GetProperty("dayOfSeason").ValueKind.Should().Be(JsonValueKind.Null);
        wire[1].GetProperty("scheduleChecks").ValueKind.Should().Be(JsonValueKind.Null);
    }

    [Fact]
    public void No_statement_means_no_key_and_a_one_plot_record_never_carries_it()
    {
        var (log, rows) = Shared();
        var single = DailyLog.Create(
            Guid.NewGuid(), new FarmId(World.FarmId), World.PlotA, Cycle, new UserId(World.Owner), World.Day, null, null, World.Start);

        JsonSerializer.Serialize(log.ToDto(), Wire).Should().NotContain("plotEntries", "an older phone's bytes are unchanged");
        JsonSerializer.Serialize(single.ToDto(plotEntries: rows), Wire).Should().NotContain("plotEntries");
        log.ToDto(plotEntries: []).PlotEntries.Should().BeEmpty("the server states it holds none for this record");
    }

    [Fact]
    public void A_row_that_no_longer_matches_the_record_and_a_replaced_lines_check_are_not_sent()
    {
        var (log, rows) = Shared();
        var line = log.LiveTasks.Single().Id;
        log.NoteSupersededTasks([line]);

        log.ToDto(plotEntries: rows).PlotEntries!.First().ScheduleChecks.Should().BeEmpty("its line is no longer what the record says");

        log.MoveTo(DailyLogScope.MultiPlot, [World.PlotA, World.PlotB], null, null, World.Day.AddDays(-1), World.Start.AddMinutes(1));
        log.ToDto(plotEntries: rows).PlotEntries.Should().BeEmpty("a day counted for another date is not this record's");
    }

    [Fact]
    public void A_seat_on_chosen_plots_gets_only_his_plots_context()
    {
        var (log, rows) = Shared();
        var scope = Scope(AppRole.Mukadam, [World.PlotB]);

        var seen = ReadScopeProjection.Record(log.ToDto(plotEntries: rows), scope, Guid.NewGuid());

        seen.PlotIds.Should().Equal(World.PlotB);
        seen.PlotEntries!.Select(e => e.PlotId).Should().Equal(World.PlotB);
    }

    [Fact]
    public void Schedule_derived_context_goes_only_to_a_reader_of_that_plots_schedules()
    {
        var (log, rows) = Shared();
        var dto = log.ToDto(plotEntries: rows);

        var told = ReadScopeProjection.PlotSchedules(dto, Scope(AppRole.Mukadam, null));
        told.PlotEntries!.Should().BeEquivalentTo(dto.PlotEntries!);
        ReadScopeProjection.PlotSchedules(dto, Scope(AppRole.Mukadam, [World.PlotB]))
            .PlotEntries!.Select(e => e.PlotId).Should().Equal([World.PlotB], "a seat on one plot reads no other plot's schedule");

        foreach (var withheld in new[]
                 {
                     ReadScopeProjection.PlotSchedules(dto, Scope(AppRole.Worker, null)),
                     ReadScopeProjection.PlotSchedules(dto, null),
                 })
        {
            var first = withheld.PlotEntries!.First();
            first.PlotId.Should().Be(World.PlotA);
            first.CropCycleId.Should().Be(Cycle, "which season of his plot it was is not a schedule");
            first.CropName.Should().Be("द्राक्ष");
            first.DayZeroDate.Should().BeNull();
            first.DayZeroSource.Should().BeNull();
            first.ScheduleTemplateId.Should().BeNull();
            first.DayOfSeason.Should().BeNull();
            first.StageName.Should().BeNull();
            (first.ScheduleChecks ?? []).Should().BeEmpty();
        }
    }

    [Fact]
    public async Task The_pull_sends_the_context_to_the_farms_owner_and_narrows_it_for_a_seat_on_one_plot()
    {
        var w = new SplitDoorWorld();
        var (log, _) = w.SharedSpray(900m, SplitDoorWorld.PlotA, SplitDoorWorld.PlotB);
        w.Repo.ServeLogs = true;
        w.Repo.PlotEntries.Add(DailyLogPlotEntry.Derive(
            Guid.NewGuid(), log, SplitDoorWorld.PlotA,
            new PlotDaySeason(Cycle, "द्राक्ष", log.LogDate.AddDays(-3), DailyLogPlotEntry.DayZeroFromSchedule, Template, "फुलोरा"),
            [], SplitDoorWorld.Start));
        w.Repo.PlotEntries.Add(DailyLogPlotEntry.Derive(Guid.NewGuid(), log, SplitDoorWorld.PlotB, null, null, SplitDoorWorld.Start));
        w.SeatOnChosenPlots(SplitDoorWorld.Other, SplitDoorWorld.PlotB);

        var owner = (await SplitPullDoor.Pull(w, SplitDoorWorld.Owner)).DailyLogs.Single(l => l.Id == log.Id);
        var seat = (await SplitPullDoor.Pull(w, SplitDoorWorld.Other)).DailyLogs.Single(l => l.Id == log.Id);

        owner.PlotEntries!.Select(e => e.PlotId).Should().Equal(SplitDoorWorld.PlotA, SplitDoorWorld.PlotB);
        owner.PlotEntries!.First().CropName.Should().Be("द्राक्ष");
        owner.PlotEntries!.First().DayOfSeason.Should().Be(3);
        seat.PlotEntries!.Select(e => e.PlotId).Should().Equal(SplitDoorWorld.PlotB);
    }

    [Fact]
    public async Task A_schedule_left_later_takes_nothing_away_from_a_record_made_while_it_was_followed()
    {
        var w = new SplitDoorWorld();
        var (log, _) = w.SharedSpray(900m, SplitDoorWorld.PlotA, SplitDoorWorld.PlotB);
        w.Repo.ServeLogs = true;
        var line = log.AddTask(Guid.NewGuid(), "फवारणी", null, SplitDoorWorld.Start);
        var verdict = new PlotScheduleCheck(line.Id, ComplianceOutcome.OnTime, Subscription, Guid.NewGuid(), 0);
        // The pull's followed (Active) list holds nothing: the schedule these rows were read from has been left since.
        w.Repo.PlotEntries.Add(DailyLogPlotEntry.Derive(
            Guid.NewGuid(), log, SplitDoorWorld.PlotA,
            new PlotDaySeason(Cycle, "द्राक्ष", log.LogDate.AddDays(-3), DailyLogPlotEntry.DayZeroFromSchedule, Template, "फुलोरा"),
            [verdict], SplitDoorWorld.Start));

        var seen = (await SplitPullDoor.Pull(w, SplitDoorWorld.Owner)).DailyLogs.Single(l => l.Id == log.Id).PlotEntries!.Single();

        (seen.DayZeroDate, seen.ScheduleTemplateId, seen.DayOfSeason, seen.StageName)
            .Should().Be((log.LogDate.AddDays(-3), Template, 3, "फुलोरा"));
        seen.ScheduleChecks!.Should().ContainSingle().Which.Outcome.Should().Be("OnTime");
    }

    [Fact]
    public async Task A_maker_later_kept_to_one_plot_gets_nothing_of_the_other_plot_even_on_his_own_record()
    {
        var w = new SplitDoorWorld();
        var log = DailyLog.CreateForMultiPlot(
            Guid.NewGuid(), new FarmId(SplitDoorWorld.Farm), [SplitDoorWorld.PlotA, SplitDoorWorld.PlotB], new UserId(SplitDoorWorld.Other),
            SplitDoorWorld.Day, null, null, SplitDoorWorld.Start);
        w.Repo.Logs.Add(log);
        w.Repo.ServeLogs = true;
        foreach (var plot in new[] { SplitDoorWorld.PlotA, SplitDoorWorld.PlotB })
        {
            w.Repo.PlotEntries.Add(DailyLogPlotEntry.Derive(
                Guid.NewGuid(), log, plot,
                new PlotDaySeason(Cycle, "द्राक्ष", log.LogDate.AddDays(-3), DailyLogPlotEntry.DayZeroFromSchedule, Template, "फुलोरा"),
                [], SplitDoorWorld.Start));
        }

        w.SeatOnChosenPlots(SplitDoorWorld.Other, SplitDoorWorld.PlotA);

        var seen = (await SplitPullDoor.Pull(w, SplitDoorWorld.Other)).DailyLogs.Single(l => l.Id == log.Id);

        seen.PlotIds.Should().Equal([SplitDoorWorld.PlotA, SplitDoorWorld.PlotB], "his own statement comes back whole");
        seen.PlotEntries!.Select(e => e.PlotId).Should().Equal(SplitDoorWorld.PlotA);
        seen.PlotEntries!.Single().DayOfSeason.Should().Be(3);
    }

    private static FarmReadScope Scope(AppRole role, Guid[]? plots) => FarmReadScope.Of(
        World.FarmId,
        new FarmAccess(
            role, MembershipStatus.Active, IsRegistrant: false, FarmPermission.SeeMoney,
            PlotScope: plots is null ? MembershipPlotScope.AllPlots : MembershipPlotScope.ChosenPlots, ScopePlotIds: plots),
        World.Start)!;

    /// <summary>A record over A and B: A's context fully known with one verdict, B's unknown.</summary>
    private static (DailyLog Log, List<DailyLogPlotEntry> Rows) Shared()
    {
        var log = DailyLog.CreateForMultiPlot(
            Guid.NewGuid(), new FarmId(World.FarmId), [World.PlotA, World.PlotB], new UserId(World.Owner), World.Day, null, null, World.Start);
        var line = log.AddTask(Guid.NewGuid(), "फवारणी", null, World.Start);
        var check = new PlotScheduleCheck(line.Id, ComplianceOutcome.OnTime, Subscription, Guid.NewGuid(), 0);
        var a = DailyLogPlotEntry.Derive(
            Guid.NewGuid(), log, World.PlotA,
            new PlotDaySeason(Cycle, "द्राक्ष", World.Day.AddDays(-40), DailyLogPlotEntry.DayZeroFromSchedule, Template, "फुलोरा"),
            [check], World.Start);
        var b = DailyLogPlotEntry.Derive(Guid.NewGuid(), log, World.PlotB, null, null, World.Start);
        return (log, [a, b]);
    }
}
