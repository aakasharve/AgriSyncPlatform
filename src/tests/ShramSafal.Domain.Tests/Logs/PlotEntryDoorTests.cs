// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (register S4 slice 2, D-205; doctrine P1, P11) - every door that makes or changes a shared record
using AgriSync.BuildingBlocks.Abstractions;
using AgriSync.BuildingBlocks.Analytics;
using AgriSync.BuildingBlocks.Application;
using AgriSync.SharedKernel.Contracts.Ids;
using FluentAssertions;
using Microsoft.Extensions.Logging.Abstractions;
using ShramSafal.Application.Ports;
using ShramSafal.Application.Services;
using ShramSafal.Application.UseCases.CropCycles.CreateCropCycle;
using ShramSafal.Application.UseCases.Inputs.InputUseLedger;
using ShramSafal.Application.UseCases.Logs.AddLogTask;
using ShramSafal.Application.UseCases.Logs.Content;
using ShramSafal.Application.UseCases.Logs.CreateDailyLog;
using ShramSafal.Application.UseCases.Logs.MoveDailyLog;
using ShramSafal.Application.UseCases.Logs.ReviseLogContent;
using ShramSafal.Application.UseCases.Planning.OwnSchedule;
using ShramSafal.Domain.Logs;
using ShramSafal.Domain.Planning;
using ShramSafal.Domain.Schedules;
using ShramSafal.Domain.Tests.Common;
using Xunit;
using World = ShramSafal.Domain.Tests.Logs.PlotEntryWorld;

namespace ShramSafal.Domain.Tests.Logs;

public sealed class PlotEntryDoorTests
{
    [Fact]
    public async Task Creating_a_record_over_several_plots_writes_each_plots_context_and_its_work_lines_verdicts()
    {
        var w = new World();
        var a = w.Cycle(World.PlotA, "द्राक्ष", World.Day.AddDays(-40));
        var b = w.Cycle(World.PlotB, "डाळिंब", World.Day.AddDays(-10));
        w.Follows(a, World.Day.AddDays(-40), stage: "फुलोरा");
        w.Follows(b, World.Day.AddDays(-10), stage: "वाढ");

        var log = await CreateShared(w, w.Derivation, World.PlotA, World.PlotB);

        w.Row(log, World.PlotA).DayOfSeason.Should().Be(40);
        w.Row(log, World.PlotB).DayOfSeason.Should().Be(10);
        log.LiveTasks.Should().ContainSingle("the content's one work line");
        w.Row(log, World.PlotA).ScheduleChecks!.Select(c => c.TaskId).Should().Equal(log.LiveTasks.Single().Id);
        w.Row(log, World.PlotB).ScheduleChecks!.Select(c => c.TaskId).Should().Equal(log.LiveTasks.Single().Id);
        log.PlotId.Should().BeNull("still one record over both plots: no first plot is picked");
        log.CropCycleId.Should().BeNull();
    }

    [Fact]
    public async Task Creating_a_record_of_one_plot_asks_for_no_per_plot_context()
    {
        var w = new World();
        var cycle = w.Cycle(World.PlotA, "द्राक्ष", World.Day.AddDays(-40));
        var asked = new World.RecordingPlotEntries();

        var result = await CreateDoor(w, asked).HandleAsync(Create(
            DailyLogScope.Plot, plotId: World.PlotA, cropCycleId: cycle.Id, plots: null, requestId: "one"));

        result.IsSuccess.Should().BeTrue(result.IsFailure ? result.Error.Code : "");
        asked.Asked.Should().BeEmpty();
    }

    [Fact]
    public async Task A_resend_of_the_same_create_asks_again_so_a_missed_write_is_made_up()
    {
        var w = new World();
        var asked = new World.RecordingPlotEntries();
        var door = CreateDoor(w, asked);
        var command = Create(DailyLogScope.MultiPlot, null, null, [World.PlotA, World.PlotB], "again");

        var first = await door.HandleAsync(command);
        var second = await door.HandleAsync(command);

        second.IsSuccess.Should().BeTrue(second.IsFailure ? second.Error.Code : "");
        second.Value!.Id.Should().Be(first.Value!.Id);
        asked.Asked.Should().Equal(first.Value.Id, first.Value.Id);
    }

    [Fact]
    public async Task A_failure_while_writing_the_context_never_fails_the_farmers_save()
    {
        var w = new World();
        w.Cycle(World.PlotA, "द्राक्ष", World.Day.AddDays(-40));
        w.Seasons.Fail = new InvalidOperationException("simulated");

        var log = await CreateShared(w, w.Derivation, World.PlotA, World.PlotB);

        log.LiveTasks.Should().ContainSingle();
        w.Repo.PlotEntries.Should().BeEmpty();
    }

    [Fact]
    public async Task A_correction_of_the_record_writes_the_context_for_what_it_says_now()
    {
        var w = new World();
        w.Cycle(World.PlotA, "द्राक्ष", World.Day.AddDays(-40));
        var log = await CreateShared(w, w.Derivation, World.PlotA, World.PlotB);
        var original = log.LiveTasks.Single().Id;
        w.Clock.Tick();

        var result = await ReviseDoor(w, w.Derivation).HandleAsync(new ReviseLogContentCommand(
            log.Id, log.ContentVersion, Content("a2", "पाणी"), "दुरुस्ती", World.Owner));

        result.IsSuccess.Should().BeTrue(result.IsFailure ? result.Error.Code : "");
        var live = log.LiveTasks.Single().Id;
        live.Should().NotBe(original);
        w.Row(log, World.PlotA).ScheduleChecks!.Select(c => c.TaskId).Should().Equal(live);
    }

    [Fact]
    public async Task The_same_document_sent_again_still_asks_so_rows_that_are_missing_are_made()
    {
        var w = new World();
        var log = await CreateShared(w, new World.RecordingPlotEntries(), World.PlotA, World.PlotB);
        var asked = new World.RecordingPlotEntries();

        var result = await ReviseDoor(w, asked).HandleAsync(new ReviseLogContentCommand(
            log.Id, log.ContentVersion, Content("a1", "फवारणी"), "तेच", World.Owner));

        result.IsSuccess.Should().BeTrue(result.IsFailure ? result.Error.Code : "");
        asked.Asked.Should().Equal(log.Id);
    }

    [Fact]
    public async Task A_work_line_added_by_an_older_phone_gets_its_verdict_on_each_plot()
    {
        var w = new World();
        w.Cycle(World.PlotA, "द्राक्ष", World.Day.AddDays(-40));
        var log = w.Shared(World.PlotA, World.PlotB);
        w.Clock.Tick();
        var task = Guid.NewGuid();

        var result = await AddTaskDoor(w, w.Derivation).HandleAsync(new AddLogTaskCommand(
            log.Id, "फवारणी", null, w.Clock.UtcNow, task, World.Owner));

        result.IsSuccess.Should().BeTrue(result.IsFailure ? result.Error.Code : "");
        w.Row(log, World.PlotA).ScheduleChecks!.Select(c => c.TaskId).Should().Equal(task);
        w.Row(log, World.PlotB).ScheduleChecks.Should().BeNull();
    }

    [Fact]
    public async Task A_work_line_on_a_one_plot_record_asks_for_nothing_new()
    {
        var w = new World();
        var cycle = w.Cycle(World.PlotA, "द्राक्ष", World.Day.AddDays(-40));
        var log = DailyLog.Create(
            Guid.NewGuid(), new FarmId(World.FarmId), World.PlotA, cycle.Id, new UserId(World.Owner), World.Day, null, null, World.Start);
        w.Repo.AddLog(log);
        var asked = new World.RecordingPlotEntries();

        var result = await AddTaskDoor(w, asked).HandleAsync(new AddLogTaskCommand(
            log.Id, "फवारणी", null, w.Clock.UtcNow, Guid.NewGuid(), World.Owner));

        result.IsSuccess.Should().BeTrue(result.IsFailure ? result.Error.Code : "");
        asked.Asked.Should().BeEmpty();
    }

    [Fact]
    public async Task Moving_a_record_writes_the_context_for_where_and_when_it_is_now()
    {
        var w = new World();
        var a = w.Cycle(World.PlotA, "द्राक्ष", World.Day.AddDays(-40));
        w.Follows(a, World.Day.AddDays(-40));
        w.Cycle(World.PlotB, "डाळिंब", World.Day.AddDays(-10));
        w.Cycle(World.PlotC, "कांदा", World.Day.AddDays(-5));
        var log = await CreateShared(w, w.Derivation, World.PlotA, World.PlotB);
        w.Clock.Tick();

        await Move(w, log, plots: null, day: World.Day.AddDays(-1));

        w.Row(log, World.PlotA).DayOfSeason.Should().Be(39);
        w.Row(log, World.PlotA).RecordDate.Should().Be(World.Day.AddDays(-1));
        w.Clock.Tick();

        await Move(w, log, plots: [World.PlotA, World.PlotC], day: null);

        w.Rows(log).Select(r => r.PlotId).Should().Equal(World.PlotA, World.PlotC);
        w.Clock.Tick();

        await Move(w, log, plots: [World.PlotA], day: null);

        log.Scope.Should().Be(DailyLogScope.Plot);
        w.Rows(log).Should().BeEmpty();
        w.Clock.Tick();

        await Move(w, log, plots: [World.PlotA, World.PlotB], day: null);

        w.Rows(log).Select(r => r.PlotId).Should().Equal(World.PlotA, World.PlotB);
    }

    [Fact]
    public async Task Moving_a_one_plot_record_to_another_single_plot_asks_for_nothing_new()
    {
        var w = new World();
        var a = w.Cycle(World.PlotA, "द्राक्ष", World.Day.AddDays(-40));
        w.Cycle(World.PlotB, "डाळिंब", World.Day.AddDays(-10));
        var asked = new World.RecordingPlotEntries();
        var created = await CreateDoor(w, asked).HandleAsync(Create(DailyLogScope.Plot, World.PlotA, a.Id, null, "single"));
        var log = (await w.Repo.GetDailyLogByIdAsync(created.Value!.Id))!;

        await Move(w, log, plots: [World.PlotB], day: null, entries: asked);

        log.PlotId.Should().Be(World.PlotB);
        asked.Asked.Should().BeEmpty();
    }

    // ── the doors that change a season or a followed schedule (CTO ruling 5 Dec) ──

    [Fact]
    public async Task A_new_season_works_the_plots_shared_records_out_again_and_a_refused_season_does_not()
    {
        var w = new World();
        var savedWhenAsked = false;
        var asked = new World.RecordingPlotEntries();
        asked.OnAsked = () => savedWhenAsked = w.Repo.GetCropCyclesByPlotIdAsync(World.PlotA).Result.Count == 1;

        var made = await SeasonDoor(w, asked).HandleAsync(Season(World.PlotA, World.Day.AddDays(-40)));
        var overlapping = await SeasonDoor(w, asked).HandleAsync(Season(World.PlotA, World.Day.AddDays(-5)));

        made.IsSuccess.Should().BeTrue(made.IsFailure ? made.Error.Code : "");
        overlapping.IsFailure.Should().BeTrue();
        asked.SeasonsAsked.Should().Equal((World.FarmId, World.PlotA, World.Day.AddDays(-40), (DateOnly?)null));
        savedWhenAsked.Should().BeTrue();
    }

    [Fact]
    public async Task A_record_made_before_the_plots_season_gets_it_when_the_season_is_made()
    {
        var w = new World();
        var log = await CreateShared(w, w.Derivation, World.PlotA, World.PlotB);
        w.Row(log, World.PlotA).CropCycleId.Should().BeNull();
        var clock = log.ModifiedAtUtc;
        w.Clock.Tick();

        var made = await SeasonDoor(w, w.Derivation).HandleAsync(Season(World.PlotA, World.Day.AddDays(-40)));

        w.Row(log, World.PlotA).CropCycleId.Should().Be(made.Value!.Id);
        w.Row(log, World.PlotB).CropCycleId.Should().BeNull();
        w.Row(log, World.PlotA).ScheduleChecks.Should().BeNull("a season made later judges nothing (R001)");
        w.Compliance.Asked.Should().BeEmpty();
        log.ModifiedAtUtc.Should().BeAfter(clock, "a changed row moves the record so a phone reads it again");
    }

    [Fact]
    public async Task A_re_derivation_that_fails_never_fails_the_season()
    {
        var w = new World();
        await CreateShared(w, w.Derivation, World.PlotA, World.PlotB);
        w.Seasons.Fail = new InvalidOperationException("simulated");

        var made = await SeasonDoor(w, w.Derivation).HandleAsync(Season(World.PlotA, World.Day.AddDays(-40)));

        made.IsSuccess.Should().BeTrue(made.IsFailure ? made.Error.Code : "");
        (await w.Repo.GetCropCyclesByPlotIdAsync(World.PlotA)).Should().ContainSingle();
    }

    [Fact]
    public async Task The_owners_input_use_rebuild_also_rebuilds_the_per_plot_context_and_nobody_elses_does()
    {
        var w = new World();
        var asked = new World.RecordingPlotEntries();
        var door = new RebuildInputUseHandler(new SevenUses(), w.Repo, w.Clock, asked);
        var from = World.Day.AddDays(-30);

        var refused = await door.HandleAsync(World.FarmId, Guid.NewGuid(), from, World.Day);
        var rebuilt = await door.HandleAsync(World.FarmId, World.Owner, from, World.Day);

        refused.IsFailure.Should().BeTrue();
        rebuilt.Value!.Derived.Should().Be(7, "the count of input uses stays what it was");
        rebuilt.Value.PlotContextNotWritten.Should().Be(0);
        asked.Rebuilt.Should().Equal((World.FarmId, from, World.Day));
    }

    // spec: plr-d10 register S4 slice 2 (CTO ruling 5 Dec, R009) - the rebuild never reports success over rows it did not write.
    [Theory]
    [InlineData(3)]
    [InlineData(null)]
    public async Task The_owners_rebuild_says_how_many_records_it_could_not_write(int? notWritten)
    {
        var w = new World();
        var asked = new World.RecordingPlotEntries { NotWritten = notWritten };

        var rebuilt = await new RebuildInputUseHandler(new SevenUses(), w.Repo, w.Clock, asked)
            .HandleAsync(World.FarmId, World.Owner, null, null);

        (rebuilt.Value!.Derived, rebuilt.Value.PlotContextNotWritten).Should().Be((7, notWritten));
    }

    // spec: plr-d10 register S4 slice 2 (CTO ruling 5 Dec, R007) - a caller who goes away never takes the season or schedule change back.
    [Fact]
    public void A_pushed_change_that_was_applied_is_stored_and_committed_whatever_its_caller_does()
    {
        var source = File.ReadAllText(Path.Combine(ApplicationRoot(), "UseCases", "Sync", "PushSyncBatch", "PushSyncBatchHandler.cs"));
        var method = source[source.IndexOf("Task<SyncMutationResultDto> ExecuteMutationInTransactionAsync(", StringComparison.Ordinal)..];
        var applied = method[
            method.IndexOf("var responsePayloadJson", StringComparison.Ordinal)..method.IndexOf("return CreateAppliedResult(", StringComparison.Ordinal)];
        var flat = string.Concat(applied.Where(c => !char.IsWhiteSpace(c)));

        flat.Should().Contain("clock.UtcNow,CancellationToken.None);", "the answer is stored");
        flat.Should().Contain("RollbackAsync(transaction,CancellationToken.None);");
        flat.Should().Contain("transaction.CommitAsync(CancellationToken.None);");
    }

    [Fact]
    public async Task Making_his_own_schedule_main_and_a_later_change_of_it_work_the_plots_records_out_again()
    {
        var w = new World();
        var cycle = w.Cycle(World.PlotA, "द्राक्ष", World.Day.AddDays(-40));
        var asked = new World.RecordingPlotEntries();
        var store = new OwnWorks();
        var main = new OwnScheduleMainSwitch(w.Repo, store, Finance.Quiet.Of<IScheduleStepMoveStore>(), new World.RandomIds(), w.Clock);
        var caller = new OwnScheduleCaller(World.Owner, "primaryowner", "c1", "test", "device-1");
        var save = new SaveOwnScheduleItemHandler(w.Repo, store, main, w.Clock, asked);

        var saved = await save.HandleAsync(new SaveOwnScheduleItemCommand(World.FarmId, World.PlotA, cycle.Id, Work("फवारणी"), caller));
        saved.IsSuccess.Should().BeTrue(saved.IsFailure ? saved.Error.Code : "");
        asked.PlotsAsked.Should().BeEmpty("a saved work is not followed yet: nothing a record reads changed");

        var made = await new MakeOwnScheduleMainHandler(w.Repo, main, new AllowAll(), w.Clock, asked).HandleAsync(
            new MakeOwnScheduleMainCommand(World.FarmId, World.PlotA, cycle.Id, "माझे", [new OwnScheduleStage("फुटवा", 0, 30)], caller));
        made.IsSuccess.Should().BeTrue(made.IsFailure ? made.Error.Code : "");
        asked.PlotsAsked.Should().Equal((World.FarmId, World.PlotA));

        w.Clock.Tick();
        var changed = await save.HandleAsync(
            new SaveOwnScheduleItemCommand(World.FarmId, World.PlotA, cycle.Id, Work("दुसरी फवारणी"), caller));
        changed.Value!.MovedToVersionId.Should().NotBeNull(changed.Value.NotMovedBecause ?? "");
        asked.PlotsAsked.Should().HaveCount(2);

        w.Clock.Tick();
        var removed = await new RemoveOwnScheduleItemHandler(w.Repo, store, main, w.Clock, asked).HandleAsync(
            new RemoveOwnScheduleItemCommand(World.FarmId, World.PlotA, cycle.Id, "w1", caller));
        removed.Value!.MovedToVersionId.Should().NotBeNull(removed.Value.NotMovedBecause ?? "");
        asked.PlotsAsked.Should().HaveCount(3);
    }

    // CTO ruling 5 Dec: a new version of his own schedule carries the day 0 of the one it replaces - a copy, not something he said.
    [Fact]
    public async Task A_new_version_of_his_own_schedule_carries_its_day_zero_and_states_nothing()
    {
        var w = new World();
        var cycle = w.Cycle(World.PlotA, "द्राक्ष", World.Day.AddDays(-40));
        var before = w.Takes(
            cycle, w.Library("जुने"), World.Day.AddDays(-10), dayZero: World.Day.AddDays(-30), origin: ScheduleOrigin.Own, slot: 0);
        var store = new OwnWorks();
        var main = new OwnScheduleMainSwitch(w.Repo, store, Finance.Quiet.Of<IScheduleStepMoveStore>(), new World.RandomIds(), w.Clock);
        var caller = new OwnScheduleCaller(World.Owner, "primaryowner", "c1", "test", "device-1");
        var saved = await new SaveOwnScheduleItemHandler(w.Repo, store, main, w.Clock)
            .HandleAsync(new SaveOwnScheduleItemCommand(World.FarmId, World.PlotA, cycle.Id, Work("फवारणी"), caller));
        saved.IsSuccess.Should().BeTrue(saved.IsFailure ? saved.Error.Code : "");

        var made = await new MakeOwnScheduleMainHandler(w.Repo, main, new AllowAll(), w.Clock).HandleAsync(
            new MakeOwnScheduleMainCommand(World.FarmId, World.PlotA, cycle.Id, "माझे", [new OwnScheduleStage("फुटवा", 0, 30)], caller));

        made.IsSuccess.Should().BeTrue(made.IsFailure ? made.Error.Code : "");
        var now = w.Repo.Subscriptions.Single(s => s.State == ScheduleSubscriptionState.Active);
        now.Id.Should().NotBe(before.Id);
        (now.ReferenceDate, now.DayZeroIsStatement).Should().Be((World.Day.AddDays(-30), false));
    }

    [Fact]
    public void Every_code_path_that_makes_a_season_or_changes_a_followed_schedule_works_the_plots_records_out_again()
    {
        // A new writer of seasons or followed schedules would leave the shared records of that plot saying yesterday's truth.
        var root = Path.Combine(ApplicationRoot(), "UseCases");
        string[] writes = ["AddCropCycleAsync(", "ScheduleSubscription.Adopt(", "FollowedScheduleChoice.PickAsync(", ".FreezeAndSwitchAsync("];
        var writers = Directory.EnumerateFiles(root, "*.cs", SearchOption.AllDirectories)
            .Where(f => writes.Any(File.ReadAllText(f).Contains))
            .ToList();

        // OwnScheduleMainSwitch only stages; whoever calls it saves, and is caught above by ".FreezeAndSwitchAsync(".
        var silent = writers
            .Where(f => Path.GetFileName(f) != "OwnScheduleMainSwitch.cs")
            .Where(f => !File.ReadAllText(f).Contains(".DeriveForSeasonAsync(", StringComparison.Ordinal))
            .Select(Path.GetFileName)
            .ToList();

        silent.Should().BeEmpty("each of these changes what a shared record of the plot reads");
        writers.Should().HaveCountGreaterThanOrEqualTo(7, "the guard may be scanning the wrong place");
    }

    private static string ApplicationRoot()
    {
        for (var current = new DirectoryInfo(AppContext.BaseDirectory); current is not null; current = current.Parent)
        {
            var candidate = Path.Combine(current.FullName, "apps", "ShramSafal", "ShramSafal.Application");
            if (Directory.Exists(candidate))
            {
                return candidate;
            }
        }

        throw new DirectoryNotFoundException("Could not locate apps/ShramSafal/ShramSafal.Application from the test execution directory.");
    }

    // ── the doors ────────────────────────────────────────────────────────────

    private static ScheduleTaskContent Work(string name) =>
        new("w1", name, ScheduleTaskKind.Work, ScheduleTaskTiming.OnDays(3), ScheduleBasis.Experience, StageIndex: 0);

    private static CreateCropCycleHandler SeasonDoor(World w, IPlotEntryDerivation entries) =>
        new(w.Repo, new World.RandomIds(), w.Clock, new AllowAll(), entries);

    private static CreateCropCycleCommand Season(Guid plot, DateOnly start) =>
        new(World.FarmId, plot, "द्राक्ष", "Vegetative", start, null, World.Owner);

    private sealed class SevenUses : IInputUseDerivation
    {
        public Task<int> DeriveForLogAsync(Guid farmId, Guid dailyLogId, CancellationToken ct = default) => Task.FromResult(0);

        public Task<int> RebuildFarmAsync(Guid farmId, DateOnly? from = null, DateOnly? to = null, CancellationToken ct = default) =>
            Task.FromResult(7);
    }

    /// <summary>The works of the farmer's own schedule, held in memory.</summary>
    private sealed class OwnWorks : IOwnScheduleStore
    {
        private readonly List<OwnScheduleItem> _works = [];

        public Task<OwnScheduleItem?> GetAsync(Guid itemId, CancellationToken ct = default) =>
            Task.FromResult(_works.FirstOrDefault(w => w.Id == itemId));

        public Task<IReadOnlyList<OwnScheduleItem>> GetSeasonAsync(Guid plotId, Guid cropCycleId, CancellationToken ct = default) =>
            Task.FromResult<IReadOnlyList<OwnScheduleItem>>(_works.Where(w => w.PlotId == plotId && w.CropCycleId == cropCycleId).ToList());

        public Task<IReadOnlyList<OwnScheduleItem>> GetOfFarmsAsync(IReadOnlyCollection<Guid> farmIds, CancellationToken ct = default) =>
            Task.FromResult<IReadOnlyList<OwnScheduleItem>>(_works);

        public Task<IReadOnlyList<OwnScheduleItemRevision>> GetRevisionsOfFarmsAsync(
            IReadOnlyCollection<Guid> farmIds, CancellationToken ct = default) => Task.FromResult<IReadOnlyList<OwnScheduleItemRevision>>([]);

        public Task<IReadOnlySet<(Guid PlotId, Guid CropCycleId)>> SeasonsWithWorkAsync(
            IReadOnlyCollection<Guid> farmIds, CancellationToken ct = default) =>
            Task.FromResult<IReadOnlySet<(Guid PlotId, Guid CropCycleId)>>(new HashSet<(Guid, Guid)>());

        public void Stage(OwnScheduleItem item) => _works.Add(item);

        public void Stage(OwnScheduleItemRevision revision)
        {
        }

        public Task<OwnScheduleItemOrigin?> GetOriginAsync(Guid itemId, CancellationToken ct = default) =>
            Task.FromResult<OwnScheduleItemOrigin?>(null);

        public Task<IReadOnlyList<OwnScheduleItemOrigin>> GetOriginsOfFarmsAsync(
            IReadOnlyCollection<Guid> farmIds, CancellationToken ct = default) => Task.FromResult<IReadOnlyList<OwnScheduleItemOrigin>>([]);

        public void Stage(OwnScheduleItemOrigin origin)
        {
        }

        public Task<IReadOnlyList<OwnScheduleSeasonCarry>> GetCarriesAsync(
            Guid plotId, Guid fromCropCycleId, Guid cropCycleId, CancellationToken ct = default) =>
            Task.FromResult<IReadOnlyList<OwnScheduleSeasonCarry>>([]);

        public Task<IReadOnlyList<OwnScheduleSeasonCarry>> GetCarriesOfFarmsAsync(
            IReadOnlyCollection<Guid> farmIds, CancellationToken ct = default) => Task.FromResult<IReadOnlyList<OwnScheduleSeasonCarry>>([]);

        public void Stage(OwnScheduleSeasonCarry carry)
        {
        }
    }

    private static string Content(string itemId, string title) =>
        $$"""{"schema":{{LogContentDocument.SchemaVersion}},"cropActivities":[{"id":"{{itemId}}","title":"{{title}}"}]}""";

    private static CreateDailyLogCommand Create(
        DailyLogScope scope, Guid? plotId, Guid? cropCycleId, IReadOnlyList<Guid>? plots, string requestId) => new(
        FarmId: World.FarmId,
        PlotId: plotId,
        CropCycleId: cropCycleId,
        RequestedByUserId: World.Owner,
        OperatorUserId: World.Owner,
        LogDate: World.Day,
        Location: null,
        DeviceId: "device-1",
        ClientRequestId: requestId,
        ActorRole: "primaryowner",
        Scope: scope,
        PlotIds: plots,
        ContentJson: Content("a1", "फवारणी"));

    private static async Task<DailyLog> CreateShared(World w, IPlotEntryDerivation entries, params Guid[] plots)
    {
        var result = await CreateDoor(w, entries).HandleAsync(
            Create(DailyLogScope.MultiPlot, null, null, plots, "shared-" + Guid.NewGuid().ToString("N")));
        result.IsSuccess.Should().BeTrue(result.IsFailure ? result.Error.Code : "");
        return (await w.Repo.GetDailyLogByIdAsync(result.Value!.Id))!;
    }

    private static CreateDailyLogHandler CreateDoor(World w, IPlotEntryDerivation entries) => new(
        w.Repo, new World.RandomIds(), w.Clock, new AllowAll(), new Quiet(), new NullAiJobRepository(),
        NullLogger<CreateDailyLogHandler>.Instance, new LedgerDerivationService(w.Repo), new NullDailyRichnessDerivationService(),
        dbContext: null, complianceService: w.Compliance, inputUseDerivation: null, plotEntries: entries);

    private static ReviseLogContentHandler ReviseDoor(World w, IPlotEntryDerivation entries) => new(
        w.Repo, new World.RandomIds(), w.Clock, new AllowAll(), w.Compliance,
        NullLogger<ReviseLogContentHandler>.Instance, new NullDailyRichnessDerivationService(), plotEntries: entries);

    private static AddLogTaskHandler AddTaskDoor(World w, IPlotEntryDerivation entries) => new(
        w.Repo, new World.RandomIds(), w.Clock, new AllowAll(), w.Compliance, new NullDailyRichnessDerivationService(),
        plotEntries: entries);

    private static async Task Move(
        World w, DailyLog log, IReadOnlyList<Guid>? plots, DateOnly? day, IPlotEntryDerivation? entries = null)
    {
        var result = await new MoveDailyLogHandler(
                w.Repo, new World.RandomIds(), w.Clock, new AllowAll(), NullLogger<MoveDailyLogHandler>.Instance,
                plotEntries: entries ?? w.Derivation)
            .HandleAsync(new MoveDailyLogCommand(
                log.Id, log.ContentVersion, plots, WholeFarm: false, day, Reason: null, RevisedAtUtc: null, ActorUserId: World.Owner));
        result.IsSuccess.Should().BeTrue(result.IsFailure ? result.Error.Code : "");
    }

    private sealed class AllowAll : IEntitlementPolicy
    {
        public Task<EntitlementDecision> EvaluateAsync(UserId userId, FarmId farmId, PaidFeature feature, CancellationToken ct = default) =>
            Task.FromResult(new EntitlementDecision(true, EntitlementReason.Allowed, null));
    }

    private sealed class Quiet : IAnalyticsWriter
    {
        public Task EmitAsync(AnalyticsEvent e, CancellationToken ct = default) => Task.CompletedTask;

        public Task EmitManyAsync(IEnumerable<AnalyticsEvent> events, CancellationToken ct = default) => Task.CompletedTask;
    }
}
