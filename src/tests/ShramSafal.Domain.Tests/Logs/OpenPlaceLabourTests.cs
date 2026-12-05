// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (test app register G58; founder D-204; doctrine P1, P3, P4, P11)
using System.Text.Json;
using FluentAssertions;
using ShramSafal.Application.UseCases.Logs.Content;
using ShramSafal.Application.UseCases.Logs.ReviseLogContent;
using ShramSafal.Domain.Logs;
using Xunit;

namespace ShramSafal.Domain.Tests.Logs;

/// <summary>
/// G58, server half. A record of labour alone carries its "which plot is not decided" mark beside the buckets
/// (<c>content.labourPlace</c>). It is read as the phone's rule reads its labour rows: it decides only when the record has no
/// other line, and a record without it reads as before.
/// </summary>
public sealed class OpenPlaceLabourTests
{
    private static readonly Guid A = OpenPlaceKit.PlotA;
    private static readonly Guid B = OpenPlaceKit.PlotB;

    [Fact]
    public void A_record_of_labour_alone_with_the_mark_is_not_decided()
    {
        var json = "{\"schema\":1," + Mark("otherPlace", A) + "}";

        OpenPlace.IsOpen(OpenPlaceKit.OnePlot(A), json).Should().BeTrue();
        OpenPlace.IsOpen(OpenPlaceKit.Shared(A, B), "{\"schema\":1," + Mark("allWord", B, A) + "}").Should().BeTrue();
    }

    [Fact]
    public void His_answer_or_a_move_decides_it()
    {
        OpenPlace.IsOpen(OpenPlaceKit.OnePlot(A), "{\"schema\":1," + Mark("otherPlace", answered: true, A) + "}").Should().BeFalse();
        OpenPlace.IsOpen(OpenPlaceKit.OnePlot(B), "{\"schema\":1," + Mark("otherPlace", A) + "}").Should().BeFalse();
        OpenPlace.IsOpen(OpenPlaceKit.Shared(A, B), "{\"schema\":1," + Mark("unclear", A) + "}").Should().BeFalse();
    }

    [Fact]
    public void The_mark_never_outvotes_another_line_of_the_record()
    {
        var stated = "{\"schema\":1,\"inputs\":[{\"id\":\"i1\"}]," + Mark("otherPlace", A) + "}";
        var openBeside = "{\"schema\":1,\"inputs\":[" + OpenPlaceKit.OpenRow("i1", "otherPlace", A) + "]," + Mark("unclear", A) + "}";
        var mirrorsOnly = "{\"schema\":1,\"observations\":[{\"id\":\"o1\",\"tags\":[\"planned_task\"]}]," + Mark("unclear", A) + "}";

        OpenPlace.IsOpen(OpenPlaceKit.OnePlot(A), stated).Should().BeFalse("a line states the record's place");
        OpenPlace.IsOpen(OpenPlaceKit.OnePlot(A), openBeside).Should().BeTrue();
        OpenPlace.IsOpen(OpenPlaceKit.OnePlot(A), mirrorsOnly).Should().BeTrue("the reminder mirrors are not lines");
    }

    [Theory]
    [InlineData("{\"schema\":1}")]
    [InlineData("{\"schema\":1,\"labourPlace\":null}")]
    [InlineData("{\"schema\":1,\"inputs\":[{\"id\":\"i1\"}]}")]
    public void A_record_without_the_mark_reads_as_before(string json) =>
        OpenPlace.IsOpen(OpenPlaceKit.OnePlot(A), json).Should().BeFalse();

    [Theory]
    [InlineData("""{"placeKind":"otherPlace","placeAnchor":["a"]}""")]
    [InlineData("""{"placeKind":"allWord","targetPlotName":"वरचं रान","placeAnchor":["a","b"],"placeAnswered":false}""")]
    [InlineData("""{"placeKind":"unclear","placeAnchor":["a"],"placeAnswered":true}""")]
    [InlineData("null")]
    public void The_phones_shape_is_accepted(string labourPlace) => Validate(labourPlace).Should().BeNull();

    [Theory]
    [InlineData("""[]""")]
    [InlineData(""" "otherPlace" """)]
    [InlineData("""{}""")]
    [InlineData("""{"placeAnchor":["a"]}""")]
    [InlineData("""{"placeKind":"otherPlace"}""")]
    [InlineData("""{"placeKind":"chosen","placeAnchor":["a"]}""")]
    [InlineData("""{"placeKind":"otherPlace","placeAnchor":[]}""")]
    [InlineData("""{"placeKind":"otherPlace","placeAnchor":[""]}""")]
    [InlineData("""{"placeKind":"otherPlace","placeAnchor":[1]}""")]
    [InlineData("""{"placeKind":"otherPlace","placeAnchor":"a"}""")]
    [InlineData("""{"placeKind":"otherPlace","placeAnchor":["a"],"placeAnswered":"yes"}""")]
    [InlineData("""{"placeKind":"otherPlace","placeAnchor":["a"],"targetPlotName":null}""")]
    [InlineData("""{"placeKind":"otherPlace","placeAnchor":["a"],"amount":500}""")]
    [InlineData("""{"placeKind":"otherPlace","placeAnchor":["a"],"sourceText":"शब्द"}""")]
    public void Anything_else_is_refused(string labourPlace) => Validate(labourPlace).Should().NotBeNull();

    [Fact]
    public void The_bounds_are_the_phones_bounds()
    {
        string Ids(int count) => "[" + string.Join(",", Enumerable.Range(0, count).Select(i => $"\"p{i}\"")) + "]";
        Validate($$"""{"placeKind":"unclear","placeAnchor":{{Ids(200)}}}""").Should().BeNull();
        Validate($$"""{"placeKind":"unclear","placeAnchor":{{Ids(201)}}}""").Should().NotBeNull();
        Validate($$"""{"placeKind":"unclear","placeAnchor":["{{new string('x', 64)}}"]}""").Should().BeNull();
        Validate($$"""{"placeKind":"unclear","placeAnchor":["{{new string('x', 65)}}"]}""").Should().NotBeNull();
        Validate($$"""{"placeKind":"unclear","placeAnchor":["a"],"targetPlotName":"{{new string('x', 200)}}"}""").Should().BeNull();
        Validate($$"""{"placeKind":"unclear","placeAnchor":["a"],"targetPlotName":"{{new string('x', 201)}}"}""").Should().NotBeNull();
    }

    [Fact]
    public void A_revision_that_says_nothing_about_it_keeps_the_stored_mark()
    {
        var current = "{\"schema\":1," + Mark("otherPlace", A) + "}";

        foreach (var silent in new[] { "{\"schema\":1}", "{\"schema\":1,\"labourPlace\":null}" })
        {
            var carried = LogContentDocument.CarryLabourPlaceForward(current, silent);
            OpenPlace.IsOpen(OpenPlaceKit.OnePlot(A), carried).Should().BeTrue();
            using var document = JsonDocument.Parse(carried);
            LogContentDocument.Validate(document.RootElement).Should().BeNull();
        }

        var answered = "{\"schema\":1," + Mark("otherPlace", answered: true, A) + "}";
        LogContentDocument.CarryLabourPlaceForward(current, answered).Should().BeSameAs(answered, "his answer is what stands");
        const string plain = "{\"schema\":1}";
        LogContentDocument.CarryLabourPlaceForward("{\"schema\":1}", plain).Should().BeSameAs(plain, "nothing held, nothing carried");
    }

    private static string? Validate(string labourPlace)
    {
        using var document = JsonDocument.Parse("{\"schema\":1,\"labourPlace\":" + labourPlace + "}");
        return LogContentDocument.Validate(document.RootElement);
    }

    private static string Mark(string kind, params Guid[] anchor) => Mark(kind, answered: false, anchor);

    private static string Mark(string kind, bool answered, params Guid[] anchor) =>
        "\"labourPlace\":{\"placeKind\":\"" + kind + "\",\"targetPlotName\":\"वरचं रान\",\"placeAnchor\":["
        + string.Join(",", anchor.Select(p => "\"" + p + "\"")) + "]" + (answered ? ",\"placeAnswered\":true" : "") + "}";
}

/// <summary>G58 through the real create and revision doors.</summary>
public sealed partial class BindLedgerToSavedContentTests
{
    [Fact]
    public async Task A_labour_only_records_mark_is_stored_and_survives_a_revision_that_drops_it()
    {
        var repo = SeededRepo();
        var first = "{\"schema\":1,\"labourPlace\":{\"placeKind\":\"otherPlace\",\"placeAnchor\":[\"" + PlotGuid + "\"]}}";
        (await CreateHandler(repo, AiAnswer).HandleAsync(CreateCommand(first, sourceAiJobId: null))).IsSuccess.Should().BeTrue();
        var log = (await repo.GetDailyLogByIdAsync(LogGuid))!;
        OpenPlace.IsOpen(log, (await repo.GetCurrentDailyLogContentAsync(LogGuid))!.DocumentJson).Should().BeTrue();

        const string withoutIt = """{"schema":1,"fullTranscript":"दोन माणसं"}""";
        var result = await ReviseHandler(repo).HandleAsync(new ReviseLogContentCommand(LogGuid, 1, withoutIt, null, Owner));

        result.IsSuccess.Should().BeTrue(result.IsFailure ? result.Error.Code : "");
        var current = (await repo.GetCurrentDailyLogContentAsync(LogGuid))!.DocumentJson;
        current.Should().Contain("दोन माणसं").And.Contain("labourPlace");
        OpenPlace.IsOpen((await repo.GetDailyLogByIdAsync(LogGuid))!, current).Should().BeTrue();
    }
}
