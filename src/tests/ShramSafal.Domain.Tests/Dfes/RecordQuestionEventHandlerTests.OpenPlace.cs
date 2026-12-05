// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (test app register G25 / S3; founder D-204; doctrine P4) - nothing said
// about a record whose "which plot" is not answered is written onto the plot it is only kept on
using System;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.Extensions.Logging.Abstractions;
using ShramSafal.Application.UseCases.Dfes.RecordQuestionEvent;
using Xunit;

namespace ShramSafal.Domain.Tests.Dfes;

public sealed partial class RecordQuestionEventHandlerTests
{
    private static readonly Guid AnotherPlot = Guid.Parse("33000000-0000-4000-8000-0000000000f9");

    private static string SaidElsewhere(bool answered = false) =>
        "{\"schema\":1,\"cropActivities\":[{\"id\":\"a1\",\"title\":\"spray\",\"placeKind\":\"otherPlace\",\"placeAnchor\":[\""
        + AnsweredPlotId + "\"]" + (answered ? ",\"placeAnswered\":true" : string.Empty) + "}]}";

    [Theory]
    [InlineData(false)] // the question names no plot: the answer note used to take the record's own
    [InlineData(true)] // the question names the plot the record is kept on
    public async Task While_the_plot_is_not_decided_neither_row_carries_the_records_plot(bool questionNamesIt)
    {
        var (repo, handler, farmId) = Marked(SaidElsewhere());
        var cmd = ValidCommand(farmId, Guid.NewGuid()) with
        {
            DailyLogId = AnsweredLogId,
            PlotId = questionNamesIt ? AnsweredPlotId : null,
            Response = AnchoredAnswer,
        };

        var result = await handler.HandleAsync(cmd, CancellationToken.None);

        Assert.True(result.IsSuccess);
        Assert.NotNull(repo.Captured);
        Assert.Null(repo.Captured!.PlotId);
        Assert.NotNull(repo.CapturedObservation); // his words are still kept on the record
        Assert.Null(repo.CapturedObservation!.PlotId);
        Assert.Equal(AnsweredLogId, repo.CapturedObservation.DailyLogId);
    }

    [Fact]
    public async Task A_plot_the_record_is_not_kept_on_stays_as_the_question_named_it()
    {
        var (repo, handler, farmId) = Marked(SaidElsewhere());
        var cmd = ValidCommand(farmId, Guid.NewGuid()) with { DailyLogId = AnsweredLogId, PlotId = AnotherPlot, Response = AnchoredAnswer };

        await handler.HandleAsync(cmd, CancellationToken.None);

        Assert.Equal(AnotherPlot, repo.Captured!.PlotId);
        Assert.Equal(AnotherPlot, repo.CapturedObservation!.PlotId);
    }

    [Fact]
    public async Task Once_he_has_answered_both_rows_carry_the_plot_as_before()
    {
        var (repo, handler, farmId) = Marked(SaidElsewhere(answered: true));
        var cmd = ValidCommand(farmId, Guid.NewGuid()) with { DailyLogId = AnsweredLogId, PlotId = AnsweredPlotId, Response = AnchoredAnswer };

        await handler.HandleAsync(cmd, CancellationToken.None);

        Assert.Equal(AnsweredPlotId, repo.Captured!.PlotId);
        Assert.Equal(AnsweredPlotId, repo.CapturedObservation!.PlotId);
    }

    private static (CapturingRepo Repo, RecordQuestionEventHandler Handler, Guid FarmId) Marked(string document)
    {
        var farmId = Guid.NewGuid();
        var repo = new CapturingRepo(memberOfFarm: true, log: LogFor(farmId), document: document);
        return (repo, new RecordQuestionEventHandler(repo, new RecordingDerivation(), new FixedClock(FixedNow), NullLogger<RecordQuestionEventHandler>.Instance), farmId);
    }
}
