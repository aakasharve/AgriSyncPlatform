// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (test app register G25 / S3; founder D-204; doctrine P1, P4, P7) - what the
// server writes and says while a record's plot is not decided
using AgriSync.SharedKernel.Contracts.Ids;
using FluentAssertions;
using ShramSafal.Application.Ports;
using ShramSafal.Application.Ports.External;
using ShramSafal.Application.UseCases.Logs.AddLogTask;
using ShramSafal.Application.UseCases.Logs.Content;
using ShramSafal.Application.UseCases.Logs.CreateDailyLog;
using ShramSafal.Domain.Farms;
using ShramSafal.Domain.Logs;
using ShramSafal.Domain.Tests.Common;
using Xunit;

namespace ShramSafal.Domain.Tests.Logs;

public sealed class OpenPlaceReaderTests
{
    private static readonly Guid A = PlotEntryWorld.PlotA;
    private static readonly Guid B = PlotEntryWorld.PlotB;
    private static readonly Guid Owner = PlotEntryWorld.Owner;

    private static string LedgerDocument(Guid anchor)
    {
        var mark = ",\"placeKind\":\"otherPlace\",\"placeAnchor\":[\"" + anchor + "\"]";
        return "{\"schema\":1,\"inputs\":[{\"id\":\"i1\",\"type\":\"fertilizer\",\"sourceText\":\"MKP सोडलं\"" + mark
            + ",\"mix\":[{\"id\":\"m1\",\"productName\":\"MKP\"}]}],"
            + "\"irrigation\":[{\"id\":\"w1\",\"sourceText\":\"चार तास पाणी\",\"role\":\"irrigation\",\"method\":\"drip\","
            + "\"source\":\"borewell\",\"durationHours\":4" + mark + "}]}";
    }

    [Fact]
    public async Task The_typed_ledger_of_an_open_record_claims_no_plot_learns_no_routine_and_keeps_its_identity()
    {
        var world = new PlotEntryWorld();
        var log = OnePlot(world, world.Cycle(A, "द्राक्ष", PlotEntryWorld.Day.AddDays(-10)).Id);

        await new LedgerDerivationService(world.Repo).DeriveFromContentAsync(
            log, LedgerDocument(A), sourceJob: null, new PlotEntryWorld.RandomIds(), world.Clock, deriveLabour: false);

        var operation = world.Repo.CapturedOperations.Should().ContainSingle().Subject;
        operation.PlotId.Should().BeNull("the plot picked on screen is only where the record is kept");
        operation.DerivedEventKey.Should().Be(
            DerivedEventKey.Compute(log.Id, A, "MKP सोडलं", "input"), "its identity stays, so his answer supersedes this row");
        world.Repo.CapturedRoutinePatterns.Should().BeEmpty("a routine with no plot would read as the whole farm's");
        world.Repo.CapturedIrrigations.Should().ContainSingle("the water he said is still recorded on the record");
    }

    [Fact]
    public async Task A_shared_record_whose_plots_are_not_decided_gives_none_of_them_a_day_or_stage_until_he_answers()
    {
        var world = new PlotEntryWorld();
        world.Cycle(A, "द्राक्ष", PlotEntryWorld.Day.AddDays(-10));
        world.Cycle(B, "द्राक्ष", PlotEntryWorld.Day.AddDays(-10));
        var log = world.Shared(A, B);
        world.Repo.SetContent(OpenPlaceKit.Content(log, OpenPlaceKit.OpenWork(A, B)));

        (await world.Derivation.DeriveForLogAsync(log.Id)).Should().BeTrue();
        world.Rows(log).Should().BeEmpty();
        world.Compliance.Asked.Should().BeEmpty();

        world.Repo.SetContent(OpenPlaceKit.Content(
            log, OpenPlaceKit.OpenWork(A, B).Replace("\"placeAnchor\"", "\"placeAnswered\":true,\"placeAnchor\"")));
        (await world.Derivation.DeriveForLogAsync(log.Id)).Should().BeTrue();
        world.Rows(log).Select(r => r.PlotId).Should().BeEquivalentTo([A, B]);
    }

    [Theory]
    [InlineData(true, 0)]
    [InlineData(false, 1)]
    public async Task A_line_written_from_the_content_gets_a_schedule_verdict_only_when_the_place_is_decided(bool open, int verdicts)
    {
        var world = new PlotEntryWorld();
        var cycle = world.Cycle(A, "द्राक्ष", PlotEntryWorld.Day.AddDays(-10));
        var log = OnePlot(world, cycle.Id);
        var document = open ? OpenPlaceKit.OpenWork(A) : "{\"schema\":1,\"cropActivities\":[{\"id\":\"a1\",\"title\":\"फवारणी\"}]}";

        await LogContentStaging.StageAsync(
            world.Repo, world.Compliance, log, Guid.NewGuid(), document, DailyLogContent.OriginCreate, null, PlotEntryWorld.Start,
            new ContentAuditStamp(Owner, "PrimaryOwner", "cmd-1", "test", "device", "ip"), TaskLines.All, CancellationToken.None);

        var line = log.Tasks.Should().ContainSingle().Subject;
        (line.Compliance is null ? 0 : 1).Should().Be(verdicts);
        world.Compliance.Asked.Should().HaveCount(verdicts);
    }

    [Theory]
    [InlineData(true, 0)]
    [InlineData(false, 1)]
    public async Task A_line_an_older_door_adds_gets_a_schedule_verdict_only_when_the_place_is_decided(bool open, int verdicts)
    {
        var world = new PlotEntryWorld();
        var cycle = world.Cycle(A, "द्राक्ष", PlotEntryWorld.Day.AddDays(-10));
        var log = OnePlot(world, cycle.Id);
        if (open)
        {
            world.Repo.SetContent(OpenPlaceKit.Content(log, OpenPlaceKit.OpenWork(A)));
        }

        var handler = new AddLogTaskHandler(
            world.Repo, new PlotEntryWorld.RandomIds(), world.Clock, new EveryoneEntitled(), world.Compliance,
            new NullDailyRichnessDerivationService());
        var result = await handler.HandleAsync(new AddLogTaskCommand(log.Id, "फवारणी", null, ActorUserId: Owner));

        result.IsSuccess.Should().BeTrue(result.IsFailure ? result.Error.Code : "");
        world.Compliance.Asked.Should().HaveCount(verdicts);
        log.Tasks.Count(t => t.Compliance is not null).Should().Be(verdicts);
    }

    private static DailyLog OnePlot(PlotEntryWorld world, Guid cycle)
    {
        var log = DailyLog.Create(
            Guid.NewGuid(), new FarmId(PlotEntryWorld.FarmId), A, cycle, new UserId(Owner), PlotEntryWorld.Day, null, null,
            PlotEntryWorld.Start);
        world.Repo.AddLog(log);
        return log;
    }

    private sealed class EveryoneEntitled : IEntitlementPolicy
    {
        public Task<EntitlementDecision> EvaluateAsync(
            UserId userId, FarmId farmId, PaidFeature feature, CancellationToken ct = default)
            => Task.FromResult(new EntitlementDecision(true, EntitlementReason.Allowed, null));
    }
}
