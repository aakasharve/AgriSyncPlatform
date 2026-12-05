// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (test app register G25 / S3; founder D-204) - the server reads the phone's
// "plot not decided" mark by the phone's own rule (mobile-web domain/logs/openPlace.ts)
using AgriSync.SharedKernel.Contracts.Ids;
using FluentAssertions;
using ShramSafal.Domain.Logs;
using Xunit;

namespace ShramSafal.Domain.Tests.Logs;

public sealed class OpenPlaceTests
{
    private static readonly Guid A = OpenPlaceKit.PlotA;
    private static readonly Guid B = OpenPlaceKit.PlotB;

    [Theory]
    [InlineData("otherPlace")]
    [InlineData("allWord")]
    [InlineData("unclear")]
    public void A_record_whose_every_line_names_another_place_and_sits_on_its_anchor_is_open(string kind)
    {
        var json = "{\"schema\":1,\"cropActivities\":[" + OpenPlaceKit.OpenRow("a1", kind, A) + "]}";

        OpenPlace.IsOpen(OpenPlaceKit.OnePlot(A), json).Should().BeTrue();
    }

    [Fact]
    public void The_anchor_is_the_same_set_whatever_its_order_or_letter_case()
    {
        var json = "{\"schema\":1,\"inputs\":[{\"id\":\"i1\",\"placeKind\":\"unclear\",\"placeAnchor\":[\""
            + B.ToString().ToUpperInvariant() + "\",\"" + A + "\"]}]}";

        OpenPlace.IsOpen(OpenPlaceKit.Shared(A, B), json).Should().BeTrue();
    }

    [Fact]
    public void His_answer_decides_it()
    {
        var json = "{\"schema\":1,\"cropActivities\":[{\"id\":\"a1\",\"placeKind\":\"otherPlace\",\"placeAnchor\":[\"" + A
            + "\"],\"placeAnswered\":true}]}";

        OpenPlace.IsOpen(OpenPlaceKit.OnePlot(A), json).Should().BeFalse();
    }

    [Fact]
    public void A_move_decides_it_because_the_record_no_longer_sits_on_its_anchor()
    {
        var json = "{\"schema\":1,\"cropActivities\":[" + OpenPlaceKit.OpenRow("a1", "otherPlace", A) + "]}";

        OpenPlace.IsOpen(OpenPlaceKit.OnePlot(B), json).Should().BeFalse();
        OpenPlace.IsOpen(OpenPlaceKit.Shared(A, B), json).Should().BeFalse();
    }

    [Theory]
    [InlineData("{\"id\":\"a2\"}")]
    [InlineData("{\"id\":\"a2\",\"placeKind\":\"chosen\"}")]
    [InlineData("{\"id\":\"a2\",\"placeKind\":\"otherPlace\"}")]
    public void One_line_that_is_not_open_keeps_the_record_decided(string other)
    {
        var json = "{\"schema\":1,\"cropActivities\":[" + OpenPlaceKit.OpenRow("a1", "otherPlace", A) + "," + other + "]}";

        OpenPlace.IsOpen(OpenPlaceKit.OnePlot(A), json).Should().BeFalse();
    }

    [Fact]
    public void The_reminder_mirrors_the_phone_writes_beside_a_planned_task_are_not_lines()
    {
        var json = "{\"schema\":1,\"cropActivities\":[" + OpenPlaceKit.OpenRow("a1", "otherPlace", A) + "],"
            + "\"observations\":[{\"id\":\"o1\",\"tags\":[\"planned_task\"]},{\"id\":\"o2\",\"tags\":[\"manual_task\"]}],"
            + "\"plannedTasks\":[{\"id\":\"p1\",\"sourceType\":\"observation_derived\"}]}";

        OpenPlace.IsOpen(OpenPlaceKit.OnePlot(A), json).Should().BeTrue();
        OpenPlace.IsOpen(
                OpenPlaceKit.OnePlot(A), "{\"schema\":1,\"observations\":[{\"id\":\"o1\",\"tags\":[\"planned_task\"]}]}")
            .Should().BeFalse("nothing in it was said elsewhere");
    }

    [Fact]
    public void Labour_never_counts_against_it_and_alone_can_make_it_open()
    {
        var withPlainLabour = "{\"schema\":1,\"inputs\":[" + OpenPlaceKit.OpenRow("i1", "otherPlace", A)
            + "],\"labour\":[{\"id\":\"l1\"}]}";
        var onlyOpenLabour = "{\"labour\":[" + OpenPlaceKit.OpenRow("l1", "unclear", A) + "]}";

        OpenPlace.IsOpen(OpenPlaceKit.OnePlot(A), withPlainLabour).Should().BeTrue();
        OpenPlace.IsOpen(OpenPlaceKit.OnePlot(A), onlyOpenLabour).Should().BeTrue();
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("not json")]
    [InlineData("[1,2]")]
    [InlineData("{\"schema\":1}")]
    [InlineData("{\"schema\":1,\"cropActivities\":[{\"id\":\"a1\",\"title\":\"फवारणी\"}]}")]
    public void A_record_without_the_mark_reads_exactly_as_before(string? json) =>
        OpenPlace.IsOpen(OpenPlaceKit.OnePlot(A), json).Should().BeFalse();

    [Fact]
    public void A_whole_farm_record_is_never_open()
    {
        var farm = DailyLog.CreateForFarm(
            Guid.NewGuid(), new FarmId(OpenPlaceKit.Farm), new UserId(OpenPlaceKit.Maker), OpenPlaceKit.Day, null, null, OpenPlaceKit.Now);
        var json = "{\"schema\":1,\"cropActivities\":[{\"id\":\"a1\",\"placeKind\":\"otherPlace\",\"placeAnchor\":[]}]}";

        OpenPlace.IsOpen(farm, json).Should().BeFalse();
    }
}

/// <summary>One farm, two plots and the contents the phone writes for a record whose place is, or is not, decided.</summary>
internal static class OpenPlaceKit
{
    public static readonly Guid Farm = Guid.Parse("5f000000-0000-4000-8000-0000000000f1");
    public static readonly Guid PlotA = Guid.Parse("5f000000-0000-4000-8000-0000000000a1");
    public static readonly Guid PlotB = Guid.Parse("5f000000-0000-4000-8000-0000000000a2");
    public static readonly Guid Cycle = Guid.Parse("5f000000-0000-4000-8000-0000000000c1");
    public static readonly Guid Maker = Guid.Parse("5f000000-0000-4000-8000-000000000001");
    public static readonly DateOnly Day = new(2026, 12, 4);
    public static readonly DateTime Now = new(2026, 12, 4, 6, 0, 0, DateTimeKind.Utc);

    public static DailyLog OnePlot(Guid plot) =>
        DailyLog.Create(Guid.NewGuid(), new FarmId(Farm), plot, Cycle, new UserId(Maker), Day, null, null, Now);

    public static DailyLog Shared(params Guid[] plots) =>
        DailyLog.CreateForMultiPlot(Guid.NewGuid(), new FarmId(Farm), plots, new UserId(Maker), Day, null, null, Now);

    /// <summary>One row the phone saved as said elsewhere, anchored on <paramref name="anchor"/>.</summary>
    public static string OpenRow(string id, string kind, params Guid[] anchor) =>
        "{\"id\":\"" + id + "\",\"title\":\"फवारणी\",\"placeSaid\":\"वरच्या रानात\",\"placeKind\":\"" + kind + "\",\"placeAnchor\":["
        + string.Join(",", anchor.Select(p => "\"" + p + "\"")) + "]}";

    /// <summary>A content document of one open crop work, anchored on <paramref name="anchor"/>.</summary>
    public static string OpenWork(params Guid[] anchor) =>
        "{\"schema\":1,\"cropActivities\":[" + OpenRow("a1", "otherPlace", anchor) + "]}";

    public static DailyLogContent Content(DailyLog log, string document) =>
        DailyLogContent.Create(
            Guid.NewGuid(), log, 1, document, DailyLogContent.OriginCreate, null, log.OperatorUserId, Now, null, null);
}
