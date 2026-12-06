// spec: plr-d10 register G66; D-204 / D-205; doctrine P4, P6, P7 - a seat limited to chosen plots receives nothing about other plots
// through a record's place marks, its own edit leaves the stored marks as they are, and it cannot answer "which plot" for plots it
// does not receive. Through the real routes and sync push, on a real Postgres as agrisync_app (doctrine E3 first).
using System;
using System.Collections.Generic;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Threading.Tasks;
using FluentAssertions;
using Npgsql;
using Xunit;
using Xunit.Abstractions;

namespace ShramSafal.Sync.IntegrationTests.Memberships;

[Trait("Category", "RequiresPostgres")]
public sealed class PlaceMarksChosenPlotsRealPostgresTests(ITestOutputHelper output) : RoleScopedFarm(output)
{
    private static readonly Guid Hidden = Guid.Parse("66000000-0000-4000-8000-0000000000c2");
    private static readonly Guid Record = Guid.Parse("66000000-0000-4000-8000-000000000031");
    private const string HiddenName = "गुप्तबाग-क्ष";
    private const string Said = "वरच्या तुकड्यात";

    private static readonly JsonSerializerOptions Readable = new() { Encoder = System.Text.Encodings.Web.JavaScriptEncoder.UnsafeRelaxedJsonEscaping };

    [Fact]
    public async Task The_seat_receives_only_its_plot_its_edit_keeps_the_stored_marks_and_it_cannot_answer_for_the_other_plot()
    {
        await AssertAppRoleIsNotVacuousAsync();
        await SeedAsync();

        // The registrant's own pull is the record as stored.
        var owner = Document(await RecordAsync(Owner));
        owner.ToJsonString(Readable).Should().Contain(Hidden.ToString("D")).And.Contain(HiddenName);

        var mine = await RecordAsync(Mukadam);
        mine["plotIds"]!.AsArray().Select(v => v!.GetValue<string>()).Should().Equal(PlotA.ToString("D"));
        var text = mine.ToJsonString(Readable);
        text.Should().NotContain(Hidden.ToString("D")).And.NotContain(HiddenName).And.NotContain(Said);
        var sent = Document(mine);
        Anchor(sent["cropActivities"]![0]!).Should().Equal(PlotA);
        Anchor(sent["labourPlace"]!).Should().Equal(PlotA);

        var edited = sent.DeepClone();
        edited["cropActivities"]![0]!["title"] = "खुरपणी";
        await PushAppliedAsync(Mukadam, "revise_log_content", "g66-edit", Revise(1, edited));

        var stored = await StoredAsync();
        stored["cropActivities"]![0]!["title"]!.GetValue<string>().Should().Be("खुरपणी");
        Anchor(stored["cropActivities"]![0]!).Should().Equal(PlotA, Hidden);
        Anchor(stored["labourPlace"]!).Should().Equal(PlotA, Hidden);
        stored["cropActivities"]![0]!["targetPlotName"]!.GetValue<string>().Should().Be(HiddenName);
        stored["cropActivities"]![0]!["placeSaid"]!.GetValue<string>().Should().Be(Said);

        var answer = Document(await RecordAsync(Mukadam));
        answer["cropActivities"]![0]!["placeAnswered"] = true;
        var refused = await PushAsync(Mukadam, "revise_log_content", "g66-answer", Revise(2, answer));
        refused.Status.Should().Be("failed");
        refused.ErrorCode.Should().Be("ShramSafal.PlotScope.Forbidden");
        (await StoredAsync()).ToJsonString(Readable).Should().NotContain("placeAnswered");
    }

    [Fact]
    public async Task A_line_the_seat_adds_stays_undecided_and_an_older_copy_cannot_shorten_the_stored_marks()
    {
        await AssertAppRoleIsNotVacuousAsync();
        await SeedAsync();
        var cut = Document(await RecordAsync(Mukadam));

        var added = cut.DeepClone();
        added["cropActivities"]!.AsArray().Add(new JsonObject { ["id"] = "c2", ["title"] = "खुरपणी" });
        await PushAppliedAsync(Mukadam, "revise_log_content", "g66-add", Revise(1, added));

        var line = (await StoredAsync())["cropActivities"]![1]!;
        line["placeKind"]!.GetValue<string>().Should().Be("unclear", "its seat cannot make the record read decided");
        Anchor(line).Should().BeEquivalentTo([PlotA, Hidden]);

        // The narrow copy, sent as an edit by someone who covers every plot (as after a widened seat): the stored marks stay.
        var older = cut.DeepClone();
        older["cropActivities"]![0]!["title"] = "छाटणी";
        await PushAppliedAsync(Owner, "revise_log_content", "g66-older", Revise(1, older));

        var stored = await StoredAsync();
        stored["cropActivities"]![0]!["title"]!.GetValue<string>().Should().Be("छाटणी");
        Anchor(stored["cropActivities"]![0]!).Should().Equal(PlotA, Hidden);
        Anchor(stored["labourPlace"]!).Should().Equal(PlotA, Hidden);
        stored["cropActivities"]![0]!["targetPlotName"]!.GetValue<string>().Should().Be(HiddenName);
        stored["cropActivities"]![0]!["placeSaid"]!.GetValue<string>().Should().Be(Said);
    }

    [Fact]
    public async Task A_narrow_copy_that_arrives_after_the_seat_was_widened_never_shortens_a_stored_lines_plot_ids()
    {
        await AssertAppRoleIsNotVacuousAsync();
        await SeedAsync();
        var planned = Document(await RecordAsync(Owner)).DeepClone();
        planned["plannedTasks"] = new JsonArray(
            PlannedRow("p1", "खत", Hidden.ToString("D")),
            PlannedRow("p2", "तण", "FARM_GLOBAL", PlotA, Hidden));
        await PushAppliedAsync(Owner, "revise_log_content", "g66-planned", Revise(1, planned));

        var cut = Document(await RecordAsync(Mukadam)).DeepClone();
        cut.ToJsonString(Readable).Should().NotContain(Hidden.ToString("D"));
        await SeatCoversAsync(PlotA, Hidden);
        cut["plannedTasks"]![0]!["title"] = "खत टाका";
        await PushAppliedAsync(Mukadam, "revise_log_content", "g66-narrow", Revise(2, cut));

        var tasks = (await StoredAsync())["plannedTasks"]!;
        tasks[0]!["title"]!.GetValue<string>().Should().Be("खत टाका");
        tasks[0]!["plotId"]!.GetValue<string>().Should().Be(Hidden.ToString("D"));
        tasks[1]!["plotIds"]!.AsArray().Select(v => Guid.Parse(v!.GetValue<string>())).Should().Equal(PlotA, Hidden);
    }

    private static JsonObject PlannedRow(string id, string title, string plotId, params Guid[] plotIds)
    {
        var row = new JsonObject { ["id"] = id, ["title"] = title, ["plotId"] = plotId };
        if (plotIds.Length > 0)
        {
            row["plotIds"] = new JsonArray(plotIds.Select(p => (JsonNode?)JsonValue.Create(p.ToString("D"))).ToArray());
        }

        return row;
    }

    private static JsonNode Document(JsonNode record) => record["content"]!["document"]!;

    private static Guid[] Anchor(JsonNode row) => row["placeAnchor"]!.AsArray().Select(v => Guid.Parse(v!.GetValue<string>())).ToArray();

    private async Task<JsonNode> RecordAsync(Guid reader)
    {
        var (body, _) = await PullAsync(reader);
        return JsonNode.Parse(body)!["dailyLogs"]!.AsArray()
            .Single(log => Guid.Parse(log!["id"]!.GetValue<string>()) == Record)!;
    }

    private async Task<JsonNode> StoredAsync()
    {
        await using var db = new NpgsqlConnection(SuperuserConn);
        await db.OpenAsync();
        await using var cmd = db.CreateCommand();
        cmd.CommandText = "SELECT document::text FROM ssf.daily_log_contents WHERE daily_log_id = @id ORDER BY content_version DESC LIMIT 1";
        cmd.Parameters.AddWithValue("id", Record);
        return JsonNode.Parse((string)(await cmd.ExecuteScalarAsync())!)!;
    }

    private static Dictionary<string, object?> Revise(int baseVersion, JsonNode content) => new()
    {
        ["dailyLogId"] = Record,
        ["baseVersion"] = baseVersion,
        ["content"] = JsonSerializer.SerializeToElement(content),
        ["reason"] = "दुरुस्ती",
        ["revisedAtUtc"] = DateTime.UtcNow.ToString("O"),
    };

    /// <summary>The owner chooses the plots the mukadam's seat covers.</summary>
    private async Task SeatCoversAsync(params Guid[] plots)
    {
        using var response = await SendAsync(HttpMethod.Put, $"/shramsafal/farms/{FarmA}/memberships/{Mukadam}/plot-scope", Owner,
            new { plotScope = "ChosenPlots", plotIds = plots });
        var text = await response.Content.ReadAsStringAsync();
        response.StatusCode.Should().Be(HttpStatusCode.OK, text);
    }

    private async Task SeedAsync()
    {
        await ExecOnSuperuserAsync("""
            INSERT INTO ssf.plots ("Id", farm_id, name, area_in_acres, created_at_utc, modified_at_utc)
            VALUES (@plot, @farm, @name, 1.0, NOW() - INTERVAL '1 day', NOW() - INTERVAL '1 day');
            """, ("plot", Hidden), ("farm", FarmA), ("name", HiddenName));

        await SeatCoversAsync(PlotA);

        await PushAppliedAsync(Owner, "create_daily_log", "g66-record", new Dictionary<string, object?>
        {
            ["dailyLogId"] = Record,
            ["farmId"] = FarmA,
            ["scope"] = "MultiPlot",
            ["plotIds"] = new[] { PlotA, Hidden },
            ["operatorUserId"] = Owner,
            ["logDate"] = WorkDay,
            ["content"] = new
            {
                schema = 1,
                cropActivities = new object[]
                {
                    new
                    {
                        id = "c1", title = "फवारणी", placeKind = "otherPlace", placeSaid = Said, targetPlotName = HiddenName,
                        placeAnchor = new[] { PlotA, Hidden },
                    },
                },
                labourPlace = new { placeKind = "allWord", targetPlotName = HiddenName, placeAnchor = new[] { PlotA, Hidden } },
            },
        });
    }
}
