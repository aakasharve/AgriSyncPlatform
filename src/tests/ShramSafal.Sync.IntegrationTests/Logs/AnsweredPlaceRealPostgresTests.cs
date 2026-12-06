// spec: plr-d10 register G59; D-204; doctrine P3, P4, P7 - money and a reminder made while "which plot" was open take the record's
// plot when his revision answers it, with the amount untouched and one history row. Through the sync push, on a real Postgres as
// agrisync_app under forced row security (doctrine E3 first).
using System;
using System.Collections.Generic;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Text.Json;
using System.Threading.Tasks;
using FluentAssertions;
using Npgsql;
using ShramSafal.Domain.Farms;
using ShramSafal.Domain.Finance;
using ShramSafal.Sync.IntegrationTests.Memberships;
using Xunit;
using Xunit.Abstractions;

namespace ShramSafal.Sync.IntegrationTests.Logs;

[Trait("Category", "RequiresPostgres")]
public sealed class AnsweredPlaceRealPostgresTests(ITestOutputHelper output) : RoleScopedFarm(output)
{
    private const decimal Amount = 1239.53m;

    private static readonly Guid Record = Guid.Parse("b1590000-0000-4000-8000-000000000001");
    private static readonly Guid LineMoney = MoneyEntryIdentity.ForRecordLine(Record, MoneyEntryIdentity.Input, "in-1");

    [Fact]
    public async Task His_answer_places_the_waiting_money_and_reminder_on_the_records_plot()
    {
        await AssertAppRoleIsNotVacuousAsync();
        await PushAppliedAsync(Owner, "create_daily_log", "g59-record", new Dictionary<string, object?>
        {
            ["dailyLogId"] = Record,
            ["farmId"] = FarmA,
            ["plotId"] = PlotA,
            ["cropCycleId"] = CycleA,
            ["operatorUserId"] = Owner,
            ["logDate"] = WorkDay,
            ["content"] = Content(priced: false, answered: false),
        });
        // A price added while it waits: the edit makes the money, naming no plot.
        await PushAppliedAsync(Owner, "revise_log_content", "g59-price", Revise(1, Content(priced: true, answered: false)));
        (await TextAsync("SELECT coalesce(plot_id::text, 'none') FROM ssf.cost_entries WHERE \"Id\" = @id", LineMoney)).Should().Be("none");
        (await TextAsync(
            "SELECT coalesce(source_plot_id::text, 'none') FROM ssf.planned_work WHERE source_daily_log_id = @id", Record))
            .Should().Be("none");

        // One of its three open lines answered: that places nothing and writes no answer row.
        await PushAppliedAsync(Owner, "revise_log_content", "g59-half", Revise(2, Content(priced: true, answered: false, workAnswered: true)));
        (await TextAsync("SELECT coalesce(plot_id::text, 'none') FROM ssf.cost_entries WHERE \"Id\" = @id", LineMoney)).Should().Be("none");
        (await TextAsync(
            "SELECT count(*)::text FROM ssf.audit_events WHERE entity_id = @id AND action = 'RecordPlaceAnswered'", Record))
            .Should().Be("0");

        var answered = await PushAppliedAsync(Owner, "revise_log_content", "g59-answer", Revise(3, Content(priced: true, answered: true)));

        (await TextAsync(
            "SELECT plot_id::text || '|' || crop_cycle_id::text || '|' || amount::numeric(12,2)::text FROM ssf.cost_entries WHERE \"Id\" = @id",
            LineMoney)).Should().Be($"{PlotA:D}|{CycleA:D}|1239.53");
        (await TextAsync("SELECT count(*)::text FROM ssf.finance_corrections WHERE cost_entry_id = @id", LineMoney)).Should().Be("0");
        (await TextAsync("SELECT source_plot_id::text FROM ssf.planned_work WHERE source_daily_log_id = @id", Record))
            .Should().Be(PlotA.ToString("D"));
        (await TextAsync(
            "SELECT count(*)::text FROM ssf.audit_events WHERE entity_id = @id AND action = 'RecordPlaceAnswered'", Record))
            .Should().Be("1");
        var changed = JsonSerializer.SerializeToElement(answered.Data, new JsonSerializerOptions(JsonSerializerDefaults.Web))
            .GetProperty("moneyChanged").EnumerateArray()
            .Single(m => m.GetProperty("id").GetGuid() == LineMoney);
        changed.GetProperty("plotId").GetGuid().Should().Be(PlotA, "the phone is told where the money now sits");
    }

    [Fact]
    public async Task A_seat_on_chosen_plots_whose_answer_places_a_day_wage_is_not_handed_it()
    {
        await AssertAppRoleIsNotVacuousAsync();
        using (var scope = await SendAsync(HttpMethod.Put, $"/shramsafal/farms/{FarmA}/memberships/{Mukadam}/plot-scope", Owner,
                   new { plotScope = "ChosenPlots", plotIds = new[] { PlotA } }))
        {
            var text = await scope.Content.ReadAsStringAsync();
            scope.StatusCode.Should().Be(HttpStatusCode.OK, text);
        }

        // The whole set is replaced: without take हजेरी (the labour grant) he could not change the owner's record at all.
        await SetAuthoritiesAsync(
            FarmA, Mukadam, FarmAuthority.TakeAttendance, FarmAuthority.ConfirmRecords, FarmAuthority.SeeMoney, FarmAuthority.SeeWages);
        await PushAppliedAsync(Owner, "create_daily_log", "g59-wage-record", new Dictionary<string, object?>
        {
            ["dailyLogId"] = Record,
            ["farmId"] = FarmA,
            ["plotId"] = PlotA,
            ["cropCycleId"] = CycleA,
            ["operatorUserId"] = Owner,
            ["logDate"] = WorkDay,
            ["content"] = Content(priced: true, answered: false),
        });
        // The owner's money under the line's id, stored as a day wage, naming no plot while the record waits.
        var wage = CostPayload(LineMoney, FarmA, PlotA, CycleA, Amount);
        wage["plotId"] = null;
        wage["cropCycleId"] = null;
        wage["categoryId"] = "labour_misc";
        await PushAppliedAsync(Owner, "add_cost_entry", "g59-wage", wage);

        var answered = await PushAppliedAsync(
            Mukadam, "revise_log_content", "g59-wage-answer", Revise(1, Content(priced: true, answered: true)));

        (await TextAsync("SELECT plot_id::text FROM ssf.cost_entries WHERE \"Id\" = @id", LineMoney))
            .Should().Be(PlotA.ToString("D"), "the money itself is placed");
        JsonSerializer.SerializeToElement(answered.Data, new JsonSerializerOptions(JsonSerializerDefaults.Web))
            .GetProperty("moneyChanged").EnumerateArray().Select(m => m.GetProperty("id").GetGuid())
            .Should().NotContain(LineMoney, "a seat on chosen plots is never handed a day wage (D-70)");
    }

    [Fact]
    public async Task His_move_onto_the_plot_the_record_already_names_places_what_waits_and_asking_again_writes_nothing()
    {
        await AssertAppRoleIsNotVacuousAsync();
        await PushAppliedAsync(Owner, "create_daily_log", "g59-same-record", new Dictionary<string, object?>
        {
            ["dailyLogId"] = Record,
            ["farmId"] = FarmA,
            ["plotId"] = PlotA,
            ["cropCycleId"] = CycleA,
            ["operatorUserId"] = Owner,
            ["logDate"] = WorkDay,
            ["content"] = Content(priced: false, answered: false),
        });
        await PushAppliedAsync(Owner, "revise_log_content", "g59-same-price", Revise(1, Content(priced: true, answered: false)));

        Dictionary<string, object?> SamePlot(int baseVersion) => new()
        {
            ["dailyLogId"] = Record,
            ["baseVersion"] = baseVersion,
            ["newPlotIds"] = new[] { PlotA },
            ["revisedAtUtc"] = DateTime.UtcNow.ToString("O"),
        };
        var moved = await PushAppliedAsync(Owner, "move_daily_log", "g59-same-move", SamePlot(2));
        await PushAppliedAsync(Owner, "move_daily_log", "g59-same-again", SamePlot(3));

        (await TextAsync(
            "SELECT plot_id::text || '|' || crop_cycle_id::text || '|' || amount::numeric(12,2)::text FROM ssf.cost_entries WHERE \"Id\" = @id",
            LineMoney)).Should().Be($"{PlotA:D}|{CycleA:D}|1239.53");
        (await TextAsync("SELECT source_plot_id::text FROM ssf.planned_work WHERE source_daily_log_id = @id", Record))
            .Should().Be(PlotA.ToString("D"));
        (await TextAsync("SELECT content_version::text FROM ssf.daily_logs WHERE \"Id\" = @id", Record)).Should().Be("3");
        (await TextAsync(
            "SELECT document #>> '{inputs,0,placeAnswered}' FROM ssf.daily_log_contents WHERE daily_log_id = @id AND content_version = 3",
            Record)).Should().Be("true");
        (await TextAsync(
            "SELECT count(*)::text FROM ssf.audit_events WHERE entity_id = @id AND action = 'RecordPlaceAnswered'", Record))
            .Should().Be("1");
        (await TextAsync(
            "SELECT count(*)::text FROM ssf.farm_operations WHERE source_daily_log_id = @id AND is_current_version AND plot_id IS NULL", Record))
            .Should().Be("0", "the typed rows of the answered version name the plot");
        (await TextAsync(
            "SELECT count(*)::text FROM ssf.audit_events WHERE entity_id = @id AND action = 'TypedLedgerDerivationFailed'", Record))
            .Should().Be("0");
        JsonSerializer.SerializeToElement(moved.Data, new JsonSerializerOptions(JsonSerializerDefaults.Web))
            .GetProperty("moneyMoved").EnumerateArray().Single(m => m.GetProperty("id").GetGuid() == LineMoney)
            .GetProperty("plotId").GetGuid().Should().Be(PlotA);
    }

    [Fact]
    public async Task Removing_the_open_lines_is_accepted_places_nothing_and_his_choice_of_the_same_plot_then_places_the_money()
    {
        await AssertAppRoleIsNotVacuousAsync();
        await PushAppliedAsync(Owner, "create_daily_log", "g59-last-record", new Dictionary<string, object?>
        {
            ["dailyLogId"] = Record,
            ["farmId"] = FarmA,
            ["plotId"] = PlotA,
            ["cropCycleId"] = CycleA,
            ["operatorUserId"] = Owner,
            ["logDate"] = WorkDay,
            ["content"] = Content(priced: false, answered: false),
        });
        await PushAppliedAsync(Owner, "revise_log_content", "g59-last-price", Revise(1, Content(priced: true, answered: false)));
        // He answers the priced line and takes the other two off: that is no answer to "which plot".
        var sprayAlone = new Dictionary<string, object?>
        {
            ["schema"] = 1,
            ["inputs"] = new[]
            {
                new Dictionary<string, object?>
                {
                    ["id"] = "in-1", ["productName"] = "युरिया", ["quantity"] = 2, ["unit"] = "kg", ["cost"] = Amount,
                    ["placeKind"] = "unclear", ["placeAnchor"] = new[] { PlotA }, ["placeAnswered"] = true,
                },
            },
        };

        await PushAppliedAsync(Owner, "revise_log_content", "g59-last-removed", Revise(2, sprayAlone));

        (await TextAsync("SELECT content_version::text FROM ssf.daily_logs WHERE \"Id\" = @id", Record)).Should().Be("3");
        (await TextAsync(
            "SELECT coalesce(plot_id::text, 'none') || '|' || amount::numeric(12,2)::text FROM ssf.cost_entries WHERE \"Id\" = @id",
            LineMoney)).Should().Be("none|1239.53");
        (await TextAsync(
            "SELECT count(*)::text FROM ssf.audit_events WHERE entity_id = @id AND action = 'RecordPlaceAnswered'", Record))
            .Should().Be("0");

        Dictionary<string, object?> SamePlot(int baseVersion) => new()
        {
            ["dailyLogId"] = Record,
            ["baseVersion"] = baseVersion,
            ["newPlotIds"] = new[] { PlotA },
            ["revisedAtUtc"] = DateTime.UtcNow.ToString("O"),
        };
        var moved = await PushAppliedAsync(Owner, "move_daily_log", "g59-last-move", SamePlot(3));
        await PushAppliedAsync(Owner, "move_daily_log", "g59-last-again", SamePlot(4));

        (await TextAsync(
            "SELECT plot_id::text || '|' || crop_cycle_id::text || '|' || amount::numeric(12,2)::text FROM ssf.cost_entries WHERE \"Id\" = @id",
            LineMoney)).Should().Be($"{PlotA:D}|{CycleA:D}|1239.53");
        (await TextAsync("SELECT content_version::text FROM ssf.daily_logs WHERE \"Id\" = @id", Record)).Should().Be("4");
        (await TextAsync(
            "SELECT count(*)::text FROM ssf.audit_events WHERE entity_id = @id AND action = 'RecordPlaceAnswered'", Record))
            .Should().Be("1");
        JsonSerializer.SerializeToElement(moved.Data, new JsonSerializerOptions(JsonSerializerDefaults.Web))
            .GetProperty("moneyMoved").EnumerateArray().Single(m => m.GetProperty("id").GetGuid() == LineMoney)
            .GetProperty("plotId").GetGuid().Should().Be(PlotA);
    }

    private static object Content(bool priced, bool answered, bool workAnswered = false)
    {
        Dictionary<string, object?> Marked(Dictionary<string, object?> row, bool saysAnswered)
        {
            row["placeKind"] = "unclear";
            row["placeAnchor"] = new[] { PlotA };
            if (saysAnswered)
            {
                row["placeAnswered"] = true;
            }

            return row;
        }

        var content = new Dictionary<string, object?>
        {
            ["schema"] = 1,
            ["cropActivities"] = new[] { Marked(new() { ["id"] = "a1", ["title"] = "फवारणी" }, answered || workAnswered) },
            ["plannedTasks"] = new[]
            {
                Marked(
                    new()
                    {
                        ["id"] = "p-1", ["title"] = "पाणी देणे", ["dueHint"] = "उद्या", ["status"] = "pending", ["sourceType"] = "ai_extracted",
                    },
                    answered),
            },
        };
        if (priced)
        {
            content["inputs"] = new[]
            {
                Marked(new() { ["id"] = "in-1", ["productName"] = "युरिया", ["quantity"] = 2, ["unit"] = "kg", ["cost"] = Amount }, answered),
            };
        }

        return content;
    }

    private static Dictionary<string, object?> Revise(int baseVersion, object content) => new()
    {
        ["dailyLogId"] = Record,
        ["baseVersion"] = baseVersion,
        ["content"] = content,
        ["reason"] = "दुरुस्ती",
        ["revisedAtUtc"] = DateTime.UtcNow.ToString("O"),
    };

    private async Task<string?> TextAsync(string sql, Guid id)
    {
        await using var db = new NpgsqlConnection(SuperuserConn);
        await db.OpenAsync();
        await using var cmd = db.CreateCommand();
        cmd.CommandText = sql;
        cmd.Parameters.AddWithValue("id", id);
        return await cmd.ExecuteScalarAsync() as string;
    }
}
