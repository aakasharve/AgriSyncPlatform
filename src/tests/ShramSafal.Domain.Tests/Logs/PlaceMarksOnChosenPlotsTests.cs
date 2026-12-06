// spec: plr-d10 register G66; D-204 / D-205; doctrine P4, P6, P7 - a seat on chosen plots receives nothing about other plots through a
// record's place marks, and no record is made to claim a place that is not so
using System.Text.Json;
using AgriSync.SharedKernel.Contracts.Ids;
using FluentAssertions;
using ShramSafal.Application.Contracts.Dtos;
using ShramSafal.Application.Services;
using ShramSafal.Domain.Logs;
using Xunit;

namespace ShramSafal.Domain.Tests.Logs;

public sealed class PlaceMarksOnChosenPlotsTests
{
    private static readonly Guid Farm = Guid.Parse("66000000-0000-4000-8000-0000000000f1");
    private static readonly Guid A = Guid.Parse("66000000-0000-4000-8000-0000000000a1");
    private static readonly Guid B = Guid.Parse("66000000-0000-4000-8000-0000000000a2");
    private static readonly Guid Hidden = Guid.Parse("66000000-0000-4000-8000-0000000000a3");
    private static readonly Guid Maker = Guid.Parse("66000000-0000-4000-8000-000000000001");
    private static readonly Guid Seat = Guid.Parse("66000000-0000-4000-8000-000000000002");

    private static string Ids(params Guid[] ids) => "[" + string.Join(",", ids.Select(id => "\"" + id.ToString("D") + "\"")) + "]";

    /// <summary>A record over A and B whose rows and labour mark say "another place, not decided".</summary>
    private static string OpenOverBoth() =>
        "{\"schema\":1,\"cropActivities\":[{\"id\":\"c1\",\"title\":\"फवारणी\",\"placeKind\":\"otherPlace\",\"placeSaid\":\"गुप्तबाग\","
        + "\"targetPlotName\":\"गुप्तबाग\",\"placeAnchor\":" + Ids(A, B) + "}],"
        + "\"observations\":[{\"id\":\"o1\",\"textRaw\":\"पाने\",\"plotId\":\"" + B.ToString("D") + "\",\"placeKind\":\"unclear\",\"placeAnchor\":" + Ids(A, B) + "}],"
        + "\"plannedTasks\":[{\"id\":\"p1\",\"title\":\"खत\",\"plotId\":\"FARM_GLOBAL\",\"plotIds\":" + Ids(A, B) + ",\"placeWords\":\"गुप्तबाग\",\"placeKind\":\"allWord\",\"placeAnchor\":" + Ids(A, B) + "}],"
        + "\"labourPlace\":{\"placeKind\":\"allWord\",\"targetPlotName\":\"गुप्तबाग\",\"placeAnchor\":" + Ids(A, B) + "}}";

    private static DailyLogDto Dto(string document, params Guid[] plots)
    {
        using var parsed = JsonDocument.Parse(document);
        return Record(plots).ToDto([], new LogContentDto(1, 1, parsed.RootElement.Clone()));
    }

    private static FarmReadScope Chosen(params Guid[] plots) =>
        new(Farm, false, true, true, true, true, true, true, false, null) { PlotIds = plots.ToHashSet() };

    private static JsonElement Row(DailyLogDto dto, string bucket) => dto.Content!.Document.GetProperty(bucket)[0];

    private static Guid[] Anchor(JsonElement row) => row.GetProperty("placeAnchor").EnumerateArray().Select(v => v.GetGuid()).ToArray();

    [Fact]
    public void An_undecided_shared_record_reaches_him_naming_only_his_plot_and_still_undecided()
    {
        var sent = ReadScopeProjection.Record(Dto(OpenOverBoth(), A, B), Chosen(A), Seat);

        var text = sent.Content!.Document.GetRawText();
        text.Should().NotContain(B.ToString("D")).And.NotContain("गुप्तबाग");
        sent.PlotIds.Should().Equal(A);
        // The phone's rule: not decided exactly while the anchor is the plots of the record as it holds it.
        Anchor(Row(sent, "cropActivities")).Should().Equal(A);
        Anchor(Row(sent, "observations")).Should().Equal(A);
        Anchor(sent.Content.Document.GetProperty("labourPlace")).Should().Equal(A);
        Row(sent, "observations").GetProperty("plotId").GetString().Should().Be("FARM_GLOBAL", "a row of a shared record names no single plot");
        Row(sent, "plannedTasks").GetProperty("plotIds").EnumerateArray().Select(v => v.GetGuid()).Should().Equal(A);
        Row(sent, "cropActivities").GetProperty("title").GetString().Should().Be("फवारणी", "the work itself stays");
        OpenPlace.IsOpen(Record(A, B), OpenOverBoth()).Should().BeTrue("stored, it is not decided");
        OpenPlace.IsOpen(Record(A), text).Should().BeTrue("as he receives it, it is still not decided");
    }

    private static DailyLog Record(params Guid[] plots)
    {
        var at = new DateTime(2026, 12, 4, 6, 0, 0, DateTimeKind.Utc);
        var day = new DateOnly(2026, 12, 4);
        return plots.Length == 1
            ? DailyLog.Create(Guid.NewGuid(), new FarmId(Farm), plots[0], Guid.NewGuid(), new UserId(Maker), day, null, null, at)
            : DailyLog.CreateForMultiPlot(Guid.NewGuid(), new FarmId(Farm), plots, new UserId(Maker), day, null, null, at);
    }

    [Fact]
    public void A_record_moved_off_a_plot_not_his_tells_him_nothing_of_it_and_stays_decided()
    {
        var moved = "{\"schema\":1,\"cropActivities\":[{\"id\":\"c1\",\"placeKind\":\"otherPlace\",\"placeAnchor\":" + Ids(Hidden) + "}],"
            + "\"observations\":[{\"id\":\"o1\",\"plotId\":\"" + Hidden.ToString("D") + "\"}],"
            + "\"labourPlace\":{\"placeKind\":\"otherPlace\",\"placeAnchor\":" + Ids(Hidden) + "}}";

        var sent = ReadScopeProjection.Record(Dto(moved, A), Chosen(A), Seat);

        sent.Content!.Document.GetRawText().Should().NotContain(Hidden.ToString("D"));
        Anchor(Row(sent, "cropActivities")).Should().BeEmpty();
        sent.Content.Document.TryGetProperty("labourPlace", out _).Should().BeFalse("a mark that states no open place is not sent");
        Row(sent, "observations").GetProperty("plotId").GetString().Should().Be(A.ToString("D"), "the plot the record is on now");
    }

    [Fact]
    public void A_decided_record_never_reads_undecided_because_his_list_of_plots_is_shorter()
    {
        // Moved from A alone to A and B: decided. Narrowed to A, an anchor of A would read "not decided" - untrue.
        var movedWider = "{\"schema\":1,\"cropActivities\":[{\"id\":\"c1\",\"placeKind\":\"otherPlace\",\"placeAnchor\":" + Ids(A) + "}],"
            + "\"labourPlace\":{\"placeKind\":\"allWord\",\"placeAnchor\":" + Ids(A) + "}}";

        var sent = ReadScopeProjection.Record(Dto(movedWider, A, B), Chosen(A), Seat);

        Anchor(Row(sent, "cropActivities")).Should().BeEmpty();
        sent.Content!.Document.TryGetProperty("labourPlace", out _).Should().BeFalse();
    }

    [Fact]
    public void A_maker_now_on_chosen_plots_keeps_his_words_and_his_record_but_no_other_plots_name_or_id()
    {
        var document = "{\"schema\":1,\"cropActivities\":[{\"id\":\"c1\",\"placeKind\":\"otherPlace\",\"placeSaid\":\"वरची बाग\","
            + "\"targetPlotName\":\"गुप्तबाग\",\"placeAnchor\":" + Ids(A) + "}],"
            + "\"observations\":[{\"id\":\"o1\",\"plotId\":\"" + Hidden.ToString("D") + "\"}]}";

        var sent = ReadScopeProjection.Record(Dto(document, A), Chosen(A), Maker);

        sent.Content!.Document.GetRawText().Should().NotContain("गुप्तबाग").And.NotContain(Hidden.ToString("D"));
        Row(sent, "cropActivities").GetProperty("placeSaid").GetString().Should().Be("वरची बाग");
        Anchor(Row(sent, "cropActivities")).Should().Equal(A);
    }

    [Fact]
    public void The_name_of_a_plot_he_receives_stays_and_any_other_name_goes()
    {
        var names = new Dictionary<Guid, string> { [A] = "वरची बाग", [Hidden] = "गुप्तबाग" };
        var document = "{\"schema\":1,\"cropActivities\":[{\"id\":\"c1\",\"targetPlotName\":\"वरची  बाग\"},{\"id\":\"c2\",\"targetPlotName\":\"गुप्तबाग\"}]}";

        var sent = ReadScopeProjection.Record(Dto(document, A), Chosen(A), Seat, names);

        sent.Content!.Document.GetProperty("cropActivities")[0].GetProperty("targetPlotName").GetString().Should().Be("वरची  बाग");
        sent.Content.Document.GetProperty("cropActivities")[1].TryGetProperty("targetPlotName", out _).Should().BeFalse();
    }

    [Fact]
    public void An_edit_of_his_shortened_copy_leaves_the_stored_marks_and_the_record_stays_undecided()
    {
        var stored = OpenOverBoth();
        var seat = new PlaceMarkProjection.Seat([A, B], new HashSet<Guid> { A }, Maker: false);
        var sent = PlaceMarkProjection.Document(stored, seat);
        // He changes a title, and adds a row the way his phone does on an open record: the marks of the copy he holds.
        var edited = sent.Replace("फवारणी", "खुरपणी", StringComparison.Ordinal).Replace(
            "\"cropActivities\":[", "\"cropActivities\":[{\"id\":\"c2\",\"placeKind\":\"otherPlace\",\"placeAnchor\":" + Ids(A) + "},", StringComparison.Ordinal);

        var (document, decides) = PlaceMarkProjection.CarryForward(stored, edited, seat);

        decides.Should().BeFalse();
        using var kept = JsonDocument.Parse(document);
        var rows = kept.RootElement.GetProperty("cropActivities");
        Anchor(rows[0]).Should().Equal(A, B);
        Anchor(rows[1]).Should().Equal(A, B);
        rows[1].GetProperty("title").GetString().Should().Be("खुरपणी");
        rows[1].GetProperty("targetPlotName").GetString().Should().Be("गुप्तबाग");
        rows[1].GetProperty("placeSaid").GetString().Should().Be("गुप्तबाग");
        kept.RootElement.GetProperty("observations")[0].GetProperty("plotId").GetGuid().Should().Be(B);
        kept.RootElement.GetProperty("plannedTasks")[0].GetProperty("plotIds").GetArrayLength().Should().Be(2);
        Anchor(kept.RootElement.GetProperty("labourPlace")).Should().Equal(A, B);
        OpenPlace.IsOpen(Record(A, B), document).Should().BeTrue("his edit answered nothing, so nothing is filed on the plot he cannot see");
    }

    [Theory]
    [InlineData("cropActivities")]
    [InlineData("labourPlace")]
    public void Saying_it_was_this_place_for_a_record_that_also_stands_on_other_plots_is_not_his_to_say(string where)
    {
        var stored = OpenOverBoth();
        var seat = new PlaceMarkProjection.Seat([A, B], new HashSet<Guid> { A }, Maker: false);
        var sent = System.Text.Json.Nodes.JsonNode.Parse(PlaceMarkProjection.Document(stored, seat))!;
        var mark = where == "labourPlace" ? sent[where]! : sent[where]![0]!;
        mark["placeAnswered"] = true;

        PlaceMarkProjection.CarryForward(stored, sent.ToJsonString(), seat).DecidesPlotsNotHis.Should().BeTrue();
    }

    [Fact]
    public void Saying_it_for_a_record_wholly_on_his_plots_is_his_answer_as_always()
    {
        var stored = OpenOverBoth();
        var seat = new PlaceMarkProjection.Seat([A, B], new HashSet<Guid> { A, B }, Maker: false);
        var sent = System.Text.Json.Nodes.JsonNode.Parse(PlaceMarkProjection.Document(stored, seat))!;
        sent["cropActivities"]![0]!["placeAnswered"] = true;

        var (document, decides) = PlaceMarkProjection.CarryForward(stored, sent.ToJsonString(), seat);

        decides.Should().BeFalse();
        using var kept = JsonDocument.Parse(document);
        kept.RootElement.GetProperty("cropActivities")[0].GetProperty("placeAnswered").GetBoolean().Should().BeTrue();
        kept.RootElement.GetProperty("cropActivities")[0].GetProperty("placeSaid").GetString().Should().Be("गुप्तबाग", "he was never sent it");
    }

    [Fact]
    public void A_seat_on_all_plots_reads_the_document_as_stored()
    {
        var dto = Dto(OpenOverBoth(), A, B);

        var sent = ReadScopeProjection.Record(dto, new FarmReadScope(Farm, false, true, true, true, true, true, true, false, null), Seat);

        sent.Content!.Document.GetRawText().Should().Be(dto.Content!.Document.GetRawText());
    }
}
