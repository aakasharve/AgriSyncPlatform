// spec: D-205 (register S4, first slice; audit A14; D-30) - a reminder said in a recording of several plots belongs to those plots
using System.Text.Json;
using AgriSync.SharedKernel.Contracts.Ids;
using FluentAssertions;
using ShramSafal.Application.Ports;
using ShramSafal.Application.UseCases.Logs.Content;
using ShramSafal.Domain.Audit;
using ShramSafal.Domain.Farms;
using ShramSafal.Domain.Logs;
using ShramSafal.Domain.Planning;
using ShramSafal.Domain.Tests.Common;
using Xunit;

namespace ShramSafal.Domain.Tests.Planning;

public sealed class SpokenReminderSharedRecordTests
{
    private static readonly Guid Farm = Guid.Parse("5d000000-0000-4000-8000-0000000000f1");
    private static readonly Guid PlotA = Guid.Parse("5d000000-0000-4000-8000-0000000000a1");
    private static readonly Guid PlotB = Guid.Parse("5d000000-0000-4000-8000-0000000000a2");
    private static readonly Guid PlotC = Guid.Parse("5d000000-0000-4000-8000-0000000000a3");
    private static readonly Guid PlotD = Guid.Parse("5d000000-0000-4000-8000-0000000000a4");
    private static readonly Guid Speaker = Guid.Parse("5d000000-0000-4000-8000-000000000001");
    private static readonly DateOnly Day = new(2026, 12, 4);
    private static readonly DateTime Now = new(2026, 12, 4, 6, 0, 0, DateTimeKind.Utc);

    [Fact]
    public async Task One_task_said_over_three_plots_is_one_task_on_those_three()
    {
        var repo = Repo();

        await Stage(repo, Shared(), plotNamed: "FARM_GLOBAL");

        var task = repo.Made.Should().ContainSingle("one task, never one per plot").Subject;
        task.Scope.Should().Be(PlannedWorkScope.MultiPlot);
        task.LivePlots.Select(p => p.PlotId).Should().BeEquivalentTo([PlotA, PlotB, PlotC]);
    }

    [Fact]
    public async Task A_task_that_names_one_of_the_records_plots_is_that_plots()
    {
        var repo = Repo();

        await Stage(repo, Shared(), plotNamed: PlotB.ToString());

        var task = repo.Made.Should().ContainSingle().Subject;
        task.Scope.Should().Be(PlannedWorkScope.Plot);
        task.LivePlots.Select(p => p.PlotId).Should().Equal(PlotB);
    }

    [Fact]
    public async Task A_task_that_names_another_plot_of_the_farm_goes_there()
    {
        var repo = Repo();

        await Stage(repo, Shared(), plotNamed: PlotD.ToString());

        repo.Made.Should().ContainSingle().Which.LivePlots.Select(p => p.PlotId).Should().Equal(PlotD);
    }

    [Fact]
    public async Task A_set_that_is_not_all_this_farms_is_not_trusted()
    {
        var repo = Repo();
        repo.Plots.RemoveAll(p => p.Id == PlotC);

        await Stage(repo, Shared(), plotNamed: "FARM_GLOBAL");

        var task = repo.Made.Should().ContainSingle().Subject;
        task.Scope.Should().Be(PlannedWorkScope.Unspecified);
        task.LivePlots.Should().BeEmpty();
    }

    [Fact]
    public async Task A_one_plot_record_keeps_its_rule_its_own_plot_is_the_source_not_a_stated_place()
    {
        var repo = Repo();
        var log = DailyLog.Create(Guid.NewGuid(), new FarmId(Farm), PlotA, Guid.NewGuid(), new UserId(Speaker), Day, null, null, Now);

        await Stage(repo, log, plotNamed: "FARM_GLOBAL");

        var task = repo.Made.Should().ContainSingle().Subject;
        task.Scope.Should().Be(PlannedWorkScope.Unspecified);
        task.SourcePlotId.Should().Be(PlotA);
    }

    // ── harness ──────────────────────────────────────────────────────────────

    private static DailyLog Shared() => DailyLog.CreateForMultiPlot(
        Guid.NewGuid(), new FarmId(Farm), [PlotA, PlotB, PlotC], new UserId(Speaker), Day, null, null, Now);

    private static ReminderRepo Repo()
    {
        var repo = new ReminderRepo();
        foreach (var (id, name) in new[] { (PlotA, "A"), (PlotB, "B"), (PlotC, "C"), (PlotD, "D") })
        {
            repo.Plots.Add(Plot.Create(id, new FarmId(Farm), name, 1m, Now));
        }

        return repo;
    }

    private static async Task Stage(ReminderRepo repo, DailyLog log, string plotNamed)
    {
        using var content = JsonDocument.Parse(
            "{\"schema\":1,\"fullTranscript\":\"उद्या पाणी द्यायचं\",\"plannedTasks\":[{\"id\":\"t1\",\"title\":\"पाणी देणे\","
            + "\"dueHint\":\"उद्या\",\"status\":\"pending\",\"sourceType\":\"ai_extracted\",\"plotId\":\"" + plotNamed + "\"}]}");
        await SpokenReminders.StageFromContentAsync(
            repo, log, content.RootElement, isRevision: false, Now,
            new ContentAuditStamp(Speaker, "PrimaryOwner", "cmd-1", "test", "device", "ip"), CancellationToken.None);
    }

    private sealed class ReminderRepo : FakeShramSafalRepository, IShramSafalRepository
    {
        public List<Plot> Plots { get; } = [];
        public List<PlannedWork> Made { get; } = [];

        public override Task<Plot?> GetPlotByIdAsync(Guid plotId, CancellationToken ct = default) =>
            Task.FromResult(Plots.FirstOrDefault(p => p.Id == plotId));

        public override Task AddAuditEventAsync(AuditEvent auditEvent, CancellationToken ct = default) => Task.CompletedTask;

        Task<PlannedWork?> IShramSafalRepository.GetPlannedWorkByIdAsync(Guid id, CancellationToken ct) =>
            Task.FromResult(Made.FirstOrDefault(w => w.Id == id));

        Task IShramSafalRepository.AddPlannedWorkAsync(PlannedWork work, CancellationToken ct)
        {
            Made.Add(work);
            return Task.CompletedTask;
        }
    }
}
