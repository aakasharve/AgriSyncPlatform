// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (test app register S9; founder 27 Nov "kinds of work he may record"; D-24; doctrine E3, E4, P1, P3, P4, P9)
//
// On a real Postgres AS THE RESTRICTED APPLICATION ROLE (E3 first), through the real push door: a seat limited to some kinds of
// work records the done-record of a task ANOTHER person handed him, outside those kinds. The server reads the task and its history
// itself under the real row security; any check failing (someone else's, done, cancelled, another farm's, his own reminder,
// another work, dated before he was given it, a plot that already has its record, a task he reworded himself) is the refusal he
// got before, with nothing written. Nothing but the task's work rides on it, and never money; a price the line states with no
// money holds nothing else of the record back. A resend from any phone and a correction that stays the task's work follow the
// accepted record; a move may not take it out of the task's place. Only the day or the note changed leaves a task's opening;
// the owner's reopen opens one new record.
using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Text.Json;
using System.Threading.Tasks;
using AgriSync.BuildingBlocks.Persistence;
using FluentAssertions;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;
using ShramSafal.Application.Contracts.Dtos;
using ShramSafal.Application.UseCases.Sync.PushSyncBatch;
using ShramSafal.Domain.Farms;
using ShramSafal.Domain.Finance;
using Xunit;
using Xunit.Abstractions;

namespace ShramSafal.Sync.IntegrationTests.Memberships;

[Trait("Category", "RequiresPostgres")]
public sealed class AssignedTaskWorkRealPostgresTests(ITestOutputHelper output) : RoleScopedFarm(output)
{
    private const string KindCode = "ShramSafal.WorkKind.Forbidden";
    private const string OutOfDateCode = "ShramSafal.TaskLineMoneyOutOfDate.InvalidCommand";
    private const string OpenedAction = "WorkKindsOpenedForTask";

    private static readonly Guid SecondPlot = Guid.Parse("3d190000-0000-4000-8000-0000000000a1");
    private static readonly Guid SecondCycle = Guid.Parse("3d190000-0000-4000-8000-0000000000a2");
    private static readonly JsonSerializerOptions WebJson = new(JsonSerializerDefaults.Web);

    // The farm's day today: a record may not be dated before the day its task was handed over.
    private static string Today => DaysAgo(0);

    private static string DaysAgo(int days) => DateTime.UtcNow.AddHours(5.5).AddDays(-days).ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);

    /// <summary>The money of a record's line as the phone sends it: dated on the record's day (today here).</summary>
    private static Dictionary<string, object?> LineMoney(Guid id, Guid plot, Guid cycle, decimal amount)
    {
        var payload = CostPayload(id, FarmA, plot, cycle, amount);
        payload["entryDate"] = Today;
        return payload;
    }

    private async Task LimitAsync(Guid person, params string[] kinds)
    {
        using var put = await SendAsync(HttpMethod.Put, $"/shramsafal/farms/{FarmA}/memberships/{person}/work-kinds", Owner, new { workKinds = kinds });
        put.StatusCode.Should().Be(HttpStatusCode.OK, await put.Content.ReadAsStringAsync());
    }

    private static Dictionary<string, object?> TaskPayload(Guid id, Guid assignee, string title, Guid farm, Guid plot) => new()
    {
        ["plannedWorkId"] = id,
        ["farmId"] = farm,
        ["title"] = title,
        ["scope"] = "Plot",
        ["plotIds"] = new[] { plot },
        ["assigneeUserId"] = assignee,
    };

    /// <summary>One task through plannedwork.create, as the phone makes it.</summary>
    private async Task<Guid> TaskAsync(Guid maker, Guid assignee, string title = "पाणी द्या", Guid? farm = null, Guid? plot = null)
    {
        var id = Guid.NewGuid();
        await PushAppliedAsync(maker, "plannedwork.create", $"s9-task-{id:N}", TaskPayload(id, assignee, title, farm ?? FarmA, plot ?? PlotA));
        return id;
    }

    private Task EditAsync(Guid actor, Guid task, string title, Guid assignee, string requestId) =>
        PushAppliedAsync(actor, "plannedwork.edit", requestId, TaskPayload(task, assignee, title, FarmA, PlotA));

    private Task CompleteAsync(Guid actor, Guid task, Guid log) =>
        PushAppliedAsync(actor, "plannedwork.complete", $"s9-done-{task:N}", new Dictionary<string, object?>
        {
            ["plannedWorkId"] = task,
            ["farmId"] = FarmA,
            ["plotIds"] = new[] { PlotA },
            ["dailyLogIds"] = new[] { log },
            ["somethingLeft"] = false,
        });

    private static Dictionary<string, object?> DoneRecord(Guid logId, Guid who, Guid? task, object content, string? day = null)
    {
        var payload = new Dictionary<string, object?>
        {
            ["dailyLogId"] = logId,
            ["farmId"] = FarmA,
            ["plotId"] = PlotA,
            ["cropCycleId"] = CycleA,
            ["operatorUserId"] = who,
            ["logDate"] = day ?? Today,
            ["content"] = content,
        };
        if (task is { } done)
        {
            payload["completesPlannedTaskId"] = done;
        }

        return payload;
    }

    /// <summary>The same push from another phone: a device id the sync ledger has never seen.</summary>
    private async Task<SyncMutationResultDto> PushFromAnotherPhoneAsync(
        Guid actor, string mutationType, string clientRequestId, Dictionary<string, object?> payload)
    {
        await using var scope = HostServices.CreateAsyncScope();
        scope.ServiceProvider.GetRequiredService<TenantContext>().ElevateToAdminCrossTenant();
        var push = await scope.ServiceProvider.GetRequiredService<PushSyncBatchHandler>().HandleAsync(new PushSyncBatchCommand(
            DeviceId: $"device-s9-new-{actor:N}",
            AuthenticatedUserId: actor,
            ActorRole: "Worker",
            Mutations: [new PushSyncMutationCommand(clientRequestId, mutationType, JsonSerializer.SerializeToElement(payload, WebJson))],
            AppVersion: "1.0.18"));
        push.IsSuccess.Should().BeTrue("the batch itself is answered");
        return Assert.Single(push.Value!.Results);
    }

    private Task AddSecondPlotAsync() => ExecOnSuperuserAsync("""
        INSERT INTO ssf.plots ("Id", farm_id, name, area_in_acres, created_at_utc, modified_at_utc)
        VALUES (@plot, @farm, 'प्लॉट C', 1.0, NOW(), NOW());
        INSERT INTO ssf.crop_cycles ("Id", farm_id, plot_id, crop_name, stage, start_date, created_at_utc, modified_at_utc)
        VALUES (@cycle, @farm, @plot, 'Grapes', 'Vegetative', DATE '2026-01-01', NOW(), NOW());
        """, ("plot", SecondPlot), ("farm", FarmA), ("cycle", SecondCycle));

    private Task LetHimPlanAsync(Guid person) => ExecOnSuperuserAsync(
        "UPDATE ssf.farm_memberships SET permissions = @bits WHERE farm_id = @farm AND user_id = @who;",
        ("bits", (int)(FarmPermission.PlanWork | FarmPermission.AssignWork | FarmPermission.SeeAllTasks)),
        ("farm", FarmA), ("who", person));

    private static Dictionary<string, object?> MovePayload(Guid log, int baseVersion, Guid plot) => new()
    {
        ["dailyLogId"] = log,
        ["baseVersion"] = baseVersion,
        ["revisedAtUtc"] = DateTime.UtcNow.ToString("O"),
        ["newPlotIds"] = new[] { plot },
    };

    /// <summary>"kind:lineId:reason" for every line whose money did not follow, as the answer says it.</summary>
    private static string[] NotFollowed(SyncMutationResultDto result) =>
        JsonSerializer.SerializeToElement(result.Data, WebJson).GetProperty("moneyNotFollowed").EnumerateArray()
            .Select(e => $"{e.GetProperty("kind").GetString()}:{e.GetProperty("lineId").GetString()}:{e.GetProperty("reason").GetString()}")
            .ToArray();

    private Task<long> MoneyOnPlotAsync(Guid entry, Guid plot, decimal amount) => CountAsync(
        "SELECT count(*) FROM ssf.cost_entries WHERE \"Id\" = @id AND plot_id = @plot AND amount = @amount",
        ("id", entry), ("plot", plot), ("amount", amount));

    private static object Water() => new { schema = 1, irrigation = new object[] { new { id = "w-1", method = "drip", durationHours = 2 } } };

    private async Task<long> CountAsync(string sql, params (string Name, object Value)[] args)
    {
        await using var db = new NpgsqlConnection(SuperuserConn);
        await db.OpenAsync();
        await using var cmd = db.CreateCommand();
        cmd.CommandText = sql;
        foreach (var (name, value) in args)
        {
            cmd.Parameters.AddWithValue(name, value);
        }

        return Convert.ToInt64(await cmd.ExecuteScalarAsync());
    }

    private Task<long> LogsAsync(Guid id) => CountAsync("SELECT count(*) FROM ssf.daily_logs WHERE \"Id\" = @id", ("id", id));

    private Task<long> OpeningsAsync(Guid log) => CountAsync(
        "SELECT count(*) FROM ssf.audit_events WHERE action = @action AND entity_id = @id", ("action", OpenedAction), ("id", log));

    private Task<long> WaterRowsAsync(Guid log) => CountAsync("SELECT count(*) FROM ssf.irrigation_entries WHERE daily_log_id = @id", ("id", log));

    private async Task RefusedAndNothingWrittenAsync(Guid logId, Guid? task, object content, string because, string? day = null)
    {
        var refused = await PushAsync(Worker, "create_daily_log", $"s9-refused-{logId:N}", DoneRecord(logId, Worker, task, content, day));
        refused.Status.Should().NotBe("applied", because);
        refused.ErrorCode.Should().Be(KindCode, because);
        (await LogsAsync(logId)).Should().Be(0, because);
        (await OpeningsAsync(logId)).Should().Be(0, because);
        (await WaterRowsAsync(logId)).Should().Be(0, because);
    }

    [Fact]
    public async Task The_limited_assignee_records_the_handed_task_once_and_a_resend_stays_accepted_after_it_is_done()
    {
        await AssertAppRoleIsNotVacuousAsync();
        await LimitAsync(Worker, "cropActivities");
        var task = await TaskAsync(Owner, Worker);

        // Without naming the task: exactly the refusal of before.
        await RefusedAndNothingWrittenAsync(Guid.NewGuid(), task: null, Water(), "no task was named");
        await RefusedAndNothingWrittenAsync(Guid.NewGuid(), task, Water(), "dated before the day he was given it", day: WorkDay);

        var log = Guid.NewGuid();
        var payload = DoneRecord(log, Worker, task, Water());
        await PushAppliedAsync(Worker, "create_daily_log", "s9-water", payload);
        (await LogsAsync(log)).Should().Be(1);
        (await WaterRowsAsync(log)).Should().Be(1, "the opened kind is derived like any other");
        (await CountAsync(
            "SELECT count(*) FROM ssf.audit_events WHERE action = @action AND entity_id = @id AND farm_id = @farm AND actor_user_id = @who AND payload::text LIKE @task",
            ("action", OpenedAction), ("id", log), ("farm", FarmA), ("who", Worker), ("task", $"%{task}%"))).Should().Be(1);

        // One plot of a task takes one record, even while the task is still open.
        await RefusedAndNothingWrittenAsync(Guid.NewGuid(), task, Water(), "the plot already has the task's record");

        await CompleteAsync(Worker, task, log);

        // The phone did not see the first answer and sends the same record again, after the task is done: first as it was,
        // then under a new device id.
        var again = await PushAsync(Worker, "create_daily_log", "s9-water", payload);
        again.ErrorCode.Should().BeNull();
        var anotherPhone = await PushFromAnotherPhoneAsync(Worker, "create_daily_log", "s9-water-new-phone", payload);
        anotherPhone.ErrorCode.Should().BeNull();
        anotherPhone.Status.Should().BeOneOf("applied", "duplicate");
        (await LogsAsync(log)).Should().Be(1);
        (await OpeningsAsync(log)).Should().Be(1);
        (await WaterRowsAsync(log)).Should().Be(1);

        // A SECOND record naming the done task opens nothing.
        await RefusedAndNothingWrittenAsync(Guid.NewGuid(), task, Water(), "the task is done");
    }

    [Fact]
    public async Task A_task_failing_any_check_leaves_the_refusal_of_before()
    {
        await AssertAppRoleIsNotVacuousAsync();
        // A seat on farm B too, so a farm B task can be handed to him: only the farm check stands between it and farm A (E4).
        await ExecOnSuperuserAsync("""
            INSERT INTO ssf.farm_memberships ("Id", farm_id, user_id, role, granted_at_utc, modified_at_utc, owner_account_id, status,
                                              permissions, can_manage_labour_records)
            VALUES (gen_random_uuid(), @farm, @user, 'Worker', NOW() - INTERVAL '30 days', NOW(), @account, 3, NULL, FALSE);
            """, ("farm", FarmB), ("user", Worker), ("account", AccountB));
        await LimitAsync(Worker, "cropActivities");

        var otherFarms = await TaskAsync(OwnerB, Worker, farm: FarmB, plot: PlotB);
        var someoneElses = await TaskAsync(Owner, Worker2);
        var hisOwn = await TaskAsync(Worker, Worker);
        var spray = await TaskAsync(Owner, Worker, title: "सल्फर फवारणी");
        var cancelled = await TaskAsync(Owner, Worker);
        await PushAppliedAsync(Owner, "plannedwork.cancel", $"s9-cancel-{cancelled:N}",
            new Dictionary<string, object?> { ["plannedWorkId"] = cancelled, ["farmId"] = FarmA });

        foreach (var (task, because) in new[]
                 {
                     (Guid.NewGuid(), "no such task"),
                     (otherFarms, "another farm's task"),
                     (someoneElses, "another person's task"),
                     (hisOwn, "his own reminder grants nothing"),
                     (spray, "water is not the spray task's work"),
                     (cancelled, "the task is cancelled"),
                 })
        {
            await RefusedAndNothingWrittenAsync(Guid.NewGuid(), task, Water(), because);
        }

        // Another closed kind beside the task's own work refuses the record whole.
        var water = await TaskAsync(Owner, Worker);
        await RefusedAndNothingWrittenAsync(
            Guid.NewGuid(),
            water,
            new
            {
                schema = 1,
                irrigation = new object[] { new { id = "w-1", method = "drip" } },
                machinery = new object[] { new { id = "m-1", type = "tractor" } },
            },
            "machinery is not the task's work");
    }

    [Fact]
    public async Task What_the_assignee_does_to_a_task_himself_opens_nothing_until_another_person_hands_it_to_him_again()
    {
        await AssertAppRoleIsNotVacuousAsync();
        await LimitAsync(Worker, "cropActivities");
        // He may also change and give planned work on this farm.
        await LetHimPlanAsync(Worker);
        var task = await TaskAsync(Owner, Worker, title: "सल्फर फवारणी");

        await EditAsync(Worker, task, "पाणी द्या", Worker, "s9-retitle");
        await RefusedAndNothingWrittenAsync(Guid.NewGuid(), task, Water(), "he reworded it himself");

        await EditAsync(Owner, task, "पाणी द्या", Worker2, "s9-away");
        await EditAsync(Owner, task, "पाणी द्या", Worker, "s9-back");
        var log = Guid.NewGuid();
        await PushAppliedAsync(Worker, "create_daily_log", "s9-given-again", DoneRecord(log, Worker, task, Water()));
        (await WaterRowsAsync(log)).Should().Be(1);
        (await OpeningsAsync(log)).Should().Be(1);
    }

    [Fact]
    public async Task A_task_never_opens_money_and_a_correction_stays_the_tasks_work()
    {
        await AssertAppRoleIsNotVacuousAsync();
        await AddSecondPlotAsync();
        await LimitAsync(Worker, "cropActivities");
        var task = await TaskAsync(Owner, Worker, title: "सल्फर फवारणी");
        var log = Guid.NewGuid();
        var first = new { id = "in-1", productName = "सल्फर", cost = 300 };
        await PushAppliedAsync(Worker, "create_daily_log", "s9-spray",
            DoneRecord(log, Worker, task, new { schema = 1, inputs = new object[] { first } }));
        await CompleteAsync(Worker, task, log);

        // The line's own money and a bill of its own: both closed to him, as before.
        var lineEntry = MoneyEntryIdentity.ForRecordLine(log, MoneyEntryIdentity.Input, "in-1");
        var bill = Guid.NewGuid();
        (await PushAsync(Worker, "add_cost_entry", "s9-spray-money", CostPayload(lineEntry, FarmA, PlotA, CycleA, 300m)))
            .ErrorCode.Should().Be(KindCode);
        (await PushAsync(Worker, "add_cost_entry", "s9-bill", CostPayload(bill, FarmA, PlotA, CycleA, 640m))).ErrorCode.Should().Be(KindCode);
        (await CountAsync("SELECT count(*) FROM ssf.cost_entries WHERE \"Id\" IN (@line, @bill)", ("line", lineEntry), ("bill", bill)))
            .Should().Be(0);

        Dictionary<string, object?> Revise(int baseVersion, object content) => new()
        {
            ["dailyLogId"] = log,
            ["baseVersion"] = baseVersion,
            ["content"] = content,
            ["revisedAtUtc"] = DateTime.UtcNow.ToString("O"),
        };

        // More of the task's work, after the task is done.
        var second = new { id = "in-2", productName = "सल्फर" };
        await PushAppliedAsync(Worker, "revise_log_content", "s9-more", Revise(1, new { schema = 1, inputs = new object[] { first, second } }));

        // A line turned into other work, and other closed work: neither rides along later.
        var swapped = await PushAsync(Worker, "revise_log_content", "s9-swap", Revise(2, new
        {
            schema = 1,
            inputs = new object[] { first, new { id = "in-2", productName = "युरिया", type = "fertilizer" } },
        }));
        swapped.ErrorCode.Should().Be(KindCode);
        var added = await PushAsync(Worker, "revise_log_content", "s9-other", Revise(2, new
        {
            schema = 1,
            inputs = new object[] { first, second },
            irrigation = new object[] { new { id = "w-9", method = "flood" } },
        }));
        added.ErrorCode.Should().Be(KindCode);
        (await CountAsync("SELECT content_version FROM ssf.daily_logs WHERE \"Id\" = @id", ("id", log))).Should().Be(2);

        // WHAT FOLLOWS FROM THE PRICE WITH NO MONEY: that line holds nothing else of the record back. The owner adds a bill
        // line of his own, and its money is made.
        var diesel = new { id = "ex-1", reason = "डिझेल", totalAmount = 200 };
        var dieselEntry = MoneyEntryIdentity.ForRecordLine(log, MoneyEntryIdentity.ActivityExpense, "ex-1");
        var withDiesel = await PushAsync(Owner, "revise_log_content", "s9-diesel", Revise(2, new
        {
            schema = 1,
            inputs = new object[] { first, second },
            activityExpenses = new object[] { diesel },
        }));
        withDiesel.ErrorCode.Should().BeNull(withDiesel.ErrorMessage);
        NotFollowed(withDiesel).Should().BeEmpty();
        (await MoneyOnPlotAsync(dieselEntry, PlotA, 200m)).Should().Be(1);

        // A new price for the task's line: its money was not found, for that line only, and none is made.
        var dearer = new { id = "in-1", productName = "सल्फर", cost = 350 };
        var repriced = await PushAsync(Owner, "revise_log_content", "s9-dearer", Revise(3, new
        {
            schema = 1,
            inputs = new object[] { dearer, second },
            activityExpenses = new object[] { diesel },
        }));
        repriced.ErrorCode.Should().BeNull(repriced.ErrorMessage);
        NotFollowed(repriced).Should().Equal($"{MoneyEntryIdentity.Input}:in-1:notFound");
        (await CountAsync("SELECT count(*) FROM ssf.cost_entries WHERE \"Id\" = @id", ("id", lineEntry))).Should().Be(0);

        // The record moves, with the money it has.
        var moved = await PushAsync(Owner, "move_daily_log", "s9-spray-move", MovePayload(log, 4, SecondPlot));
        moved.ErrorCode.Should().BeNull(moved.ErrorMessage);
        (await MoneyOnPlotAsync(dieselEntry, SecondPlot, 200m)).Should().Be(1);

        // An owner who may record it adds the line's money under its own id, saying what the record says now (the plot it has
        // left is refused), and from then on it follows like any other.
        (await PushAsync(Owner, "add_cost_entry", "s9-owner-stale", LineMoney(lineEntry, PlotA, CycleA, 350m)))
            .ErrorCode.Should().Be(OutOfDateCode);
        await PushAppliedAsync(Owner, "add_cost_entry", "s9-owner-money", LineMoney(lineEntry, SecondPlot, SecondCycle, 350m));
        var back = await PushAsync(Owner, "move_daily_log", "s9-spray-back", MovePayload(log, 5, PlotA));
        back.ErrorCode.Should().BeNull(back.ErrorMessage);
        (await MoneyOnPlotAsync(lineEntry, PlotA, 350m)).Should().Be(1);
        (await MoneyOnPlotAsync(dieselEntry, PlotA, 200m)).Should().Be(1);
    }

    [Fact]
    public async Task A_change_of_the_day_alone_leaves_the_opening_and_the_owners_reopen_opens_one_new_record()
    {
        await AssertAppRoleIsNotVacuousAsync();
        await LimitAsync(Worker, "cropActivities");
        await LetHimPlanAsync(Worker);
        var task = await TaskAsync(Owner, Worker);
        var redated = TaskPayload(task, Worker, "पाणी द्या", FarmA, PlotA);
        redated["plannedDate"] = Today;
        await PushAppliedAsync(Worker, "plannedwork.edit", "s9-day-only", redated);

        var first = Guid.NewGuid();
        await PushAppliedAsync(Worker, "create_daily_log", "s9-before-reopen", DoneRecord(first, Worker, task, Water()));
        await CompleteAsync(Worker, task, first);
        await PushAppliedAsync(Owner, "plannedwork.reopen", "s9-reopen",
            new Dictionary<string, object?> { ["plannedWorkId"] = task, ["farmId"] = FarmA, ["reason"] = "पुन्हा करा" });

        var second = Guid.NewGuid();
        await PushAppliedAsync(Worker, "create_daily_log", "s9-after-reopen", DoneRecord(second, Worker, task, Water()));
        (await OpeningsAsync(second)).Should().Be(1);
        await RefusedAndNothingWrittenAsync(Guid.NewGuid(), task, Water(), "the reopen opens one new record");
    }

    [Fact]
    public async Task Money_kept_for_a_task_line_lands_only_while_it_says_what_the_record_says()
    {
        await AssertAppRoleIsNotVacuousAsync();
        await AddSecondPlotAsync();
        await LimitAsync(Worker, "cropActivities");
        var task = await TaskAsync(Owner, Worker, title: "सल्फर फवारणी");
        var log = Guid.NewGuid();
        await PushAppliedAsync(Worker, "create_daily_log", "s9-late-spray",
            DoneRecord(log, Worker, task, new { schema = 1, inputs = new object[] { new { id = "in-1", productName = "सल्फर", cost = 300 } } }));
        var entry = MoneyEntryIdentity.ForRecordLine(log, MoneyEntryIdentity.Input, "in-1");
        var kept = LineMoney(entry, PlotA, CycleA, 300m);
        (await PushAsync(Worker, "add_cost_entry", "s9-late-money", kept)).ErrorCode.Should().Be(KindCode);

        // The owner moves the record and lifts the limit; the phone then sends the same bytes again.
        await PushAppliedAsync(Owner, "move_daily_log", "s9-late-move", MovePayload(log, 1, SecondPlot));
        await LimitAsync(Worker, "cropActivities", "irrigation", "inputs", "labour", "machinery", "activityExpenses");
        var again = await PushAsync(Worker, "add_cost_entry", "s9-late-money", kept);
        again.ErrorCode.Should().Be(OutOfDateCode, again.ErrorMessage);
        (await CountAsync("SELECT count(*) FROM ssf.cost_entries WHERE \"Id\" = @id", ("id", entry))).Should().Be(0);

        await PushAppliedAsync(Owner, "add_cost_entry", "s9-late-current", LineMoney(entry, SecondPlot, SecondCycle, 300m));
        (await MoneyOnPlotAsync(entry, SecondPlot, 300m)).Should().Be(1);
    }

    [Fact]
    public async Task After_a_reopen_the_record_opened_before_it_gains_no_plot()
    {
        await AssertAppRoleIsNotVacuousAsync();
        await AddSecondPlotAsync();
        await LimitAsync(Worker, "cropActivities");
        var task = Guid.NewGuid();
        var onTwo = TaskPayload(task, Worker, "पाणी द्या", FarmA, PlotA);
        onTwo["scope"] = "MultiPlot";
        onTwo["plotIds"] = new[] { PlotA, SecondPlot };
        await PushAppliedAsync(Owner, "plannedwork.create", "s9-two-plots", onTwo);
        Dictionary<string, object?> OnSecondPlot(Guid id)
        {
            var payload = DoneRecord(id, Worker, task, Water());
            payload["plotId"] = SecondPlot;
            payload["cropCycleId"] = SecondCycle;
            return payload;
        }

        // Handed-out work is done only with a record on each plot it is done on.
        var log = Guid.NewGuid();
        var second = Guid.NewGuid();
        await PushAppliedAsync(Worker, "create_daily_log", "s9-two-water", DoneRecord(log, Worker, task, Water()));
        await PushAppliedAsync(Worker, "create_daily_log", "s9-two-water-second", OnSecondPlot(second));
        await PushAppliedAsync(Worker, "plannedwork.complete", "s9-two-done", new Dictionary<string, object?>
        {
            ["plannedWorkId"] = task,
            ["farmId"] = FarmA,
            ["plotIds"] = new[] { PlotA, SecondPlot },
            ["dailyLogIds"] = new[] { log, second },
            ["somethingLeft"] = false,
        });
        await PushAppliedAsync(Owner, "plannedwork.reopen", "s9-two-reopen",
            new Dictionary<string, object?> { ["plannedWorkId"] = task, ["farmId"] = FarmA, ["reason"] = "पुन्हा करा" });

        // The plot is waiting again and no earlier record counts: only the first record's own age keeps it off that plot.
        var moved = await PushAsync(Worker, "move_daily_log", "s9-two-move", MovePayload(log, 1, SecondPlot));

        moved.ErrorCode.Should().Be(KindCode);
        (await CountAsync("SELECT count(*) FROM ssf.daily_logs WHERE \"Id\" = @id AND plot_id = @plot", ("id", log), ("plot", PlotA))).Should().Be(1);
        var fresh = Guid.NewGuid();
        await PushAppliedAsync(Worker, "create_daily_log", "s9-two-water-again", OnSecondPlot(fresh));
        (await OpeningsAsync(fresh)).Should().Be(1, "the reopen's new record on that plot is still free to be made");
    }

    [Fact]
    public async Task A_reopen_does_not_raise_the_date_floor_of_the_record_opened_before_it()
    {
        await AssertAppRoleIsNotVacuousAsync();
        await LimitAsync(Worker, "cropActivities");
        var task = await TaskAsync(Owner, Worker);
        // The task was handed over ten days ago (only the owner of the database can write the trail's time).
        await ExecOnSuperuserAsync("UPDATE ssf.audit_events SET occurred_at_utc = NOW() - INTERVAL '10 days' WHERE entity_id = @task", ("task", task));
        var log = Guid.NewGuid();
        await PushAppliedAsync(Worker, "create_daily_log", "s9-floor-water", DoneRecord(log, Worker, task, Water(), DaysAgo(3)));
        await CompleteAsync(Worker, task, log);
        await PushAppliedAsync(Owner, "plannedwork.reopen", "s9-floor-reopen",
            new Dictionary<string, object?> { ["plannedWorkId"] = task, ["farmId"] = FarmA, ["reason"] = "पुन्हा करा" });

        Dictionary<string, object?> Redate(int baseVersion, int daysAgo)
        {
            var payload = MovePayload(log, baseVersion, PlotA);
            payload["newLogDate"] = DaysAgo(daysAgo);
            return payload;
        }

        await PushAppliedAsync(Worker, "move_daily_log", "s9-floor-earlier", Redate(1, 5));
        (await PushAsync(Worker, "move_daily_log", "s9-floor-too-early", Redate(2, 12))).ErrorCode.Should().Be(KindCode);
    }

    [Fact]
    public async Task A_move_may_not_take_the_opened_record_out_of_the_tasks_place()
    {
        await AssertAppRoleIsNotVacuousAsync();
        await AddSecondPlotAsync();
        await LimitAsync(Worker, "cropActivities");
        var task = await TaskAsync(Owner, Worker);
        var log = Guid.NewGuid();
        await PushAppliedAsync(Worker, "create_daily_log", "s9-move-water", DoneRecord(log, Worker, task, Water()));

        var moved = await PushAsync(Worker, "move_daily_log", "s9-move", new Dictionary<string, object?>
        {
            ["dailyLogId"] = log,
            ["baseVersion"] = 1,
            ["revisedAtUtc"] = DateTime.UtcNow.ToString("O"),
            ["newPlotIds"] = new[] { SecondPlot },
        });

        moved.ErrorCode.Should().Be(KindCode);
        (await CountAsync("SELECT count(*) FROM ssf.daily_logs WHERE \"Id\" = @id AND plot_id = @plot", ("id", log), ("plot", PlotA))).Should().Be(1);
    }
}
