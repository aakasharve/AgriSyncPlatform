// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (register S4 slice 2, CTO ruling 5 Dec, R007) - a phone that gives up while the
// server is still working out the plot's records loses nothing: the change is stored with its answer, and the resend gets that answer.
using System.Text.Json;
using AgriSync.BuildingBlocks.Analytics;
using AgriSync.SharedKernel.Contracts.Ids;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using ShramSafal.Application.Abstractions.Sync;
using ShramSafal.Application.Ports;
using ShramSafal.Application.Services;
using ShramSafal.Application.UseCases.Schedules.AbandonSchedule;
using ShramSafal.Application.UseCases.Sync.PushSyncBatch;
using ShramSafal.Domain.Schedules;
using Xunit;
using World = ShramSafal.Domain.Tests.Logs.PlotEntryWorld;

namespace ShramSafal.Domain.Tests.Sync;

public sealed class PushSyncAbortedMutationTests
{
    [Fact]
    public async Task A_schedule_change_whose_caller_goes_away_meanwhile_is_stored_with_its_answer_and_the_resend_gets_it()
    {
        var w = new World();
        var cycle = w.Cycle(World.PlotA, "द्राक्ष", World.Day.AddDays(-40));
        var taken = w.Takes(cycle, w.Library("फुलोरा"), World.Day.AddDays(-10));
        using var caller = new CancellationTokenSource();
        var walk = new World.RecordingPlotEntries { OnAsked = caller.Cancel };
        var answers = new Answers();
        await using var db = new DbContext(new DbContextOptionsBuilder<DbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
        var push = Push(w, db, answers, new AbandonScheduleHandler(w.Repo, w.Clock, new AllowAll(), new NoAnalytics(), walk));
        var batch = new PushSyncBatchCommand("phone-1", World.Owner, "primaryowner",
        [
            new PushSyncMutationCommand("req-1", "abandon_schedule",
                JsonSerializer.SerializeToElement(new { farmId = World.FarmId, plotId = World.PlotA, cropCycleId = cycle.Id })),
        ]);

        var first = await push.HandleAsync(batch, caller.Token);

        caller.IsCancellationRequested.Should().BeTrue("the caller went away while the change was being followed up");
        var applied = first.Value!.Results.Should().ContainSingle().Subject;
        applied.Status.Should().Be("applied", applied.ErrorMessage);
        answers.Stored.Should().ContainSingle("the answer is stored whatever the caller does");
        taken.State.Should().Be(ScheduleSubscriptionState.Abandoned);

        var resent = await push.HandleAsync(batch);

        resent.Value!.Results.Should().ContainSingle().Which.Status.Should().Be("duplicate");
        walk.SeasonsAsked.Should().ContainSingle("a resend is answered from the store, never run again");
    }

    /// <summary>
    /// The real handler with the collaborators this one mutation touches; every other is left null, so a change that makes this path
    /// reach another one fails loudly here (as in <see cref="PushSyncBatchRejectionObservabilityTests"/>).
    /// </summary>
    private static PushSyncBatchHandler Push(World w, DbContext db, ISyncMutationStore answers, AbandonScheduleHandler abandon)
    {
        object[] known =
        [
            w.Clock, answers, w.Repo, db, new ScheduleMechanismSwitch(w.Repo), new NoOpFailPushesProbe(),
            NullLogger<PushSyncBatchHandler>.Instance, abandon,
        ];
        var constructor = typeof(PushSyncBatchHandler).GetConstructors().Single();
        return (PushSyncBatchHandler)constructor.Invoke(
            constructor.GetParameters().Select(p => known.FirstOrDefault(p.ParameterType.IsInstanceOfType)).ToArray());
    }

    /// <summary>The store of answers, refusing a caller who has gone away exactly as a database call would.</summary>
    private sealed class Answers : ISyncMutationStore
    {
        public Dictionary<(string Device, string Request), StoredSyncMutation> Stored { get; } = [];

        public Task<StoredSyncMutation?> GetAsync(string deviceId, string clientRequestId, CancellationToken ct = default)
        {
            ct.ThrowIfCancellationRequested();
            return Task.FromResult(Stored.GetValueOrDefault((deviceId, clientRequestId)));
        }

        public Task<bool> TryStoreSuccessAsync(
            string deviceId, string clientRequestId, string mutationType, string responsePayloadJson, DateTime processedAtUtc,
            CancellationToken ct = default)
        {
            ct.ThrowIfCancellationRequested();
            return Task.FromResult(Stored.TryAdd(
                (deviceId, clientRequestId),
                new StoredSyncMutation(deviceId, clientRequestId, mutationType, responsePayloadJson, processedAtUtc)));
        }
    }

    private sealed class AllowAll : IEntitlementPolicy
    {
        public Task<EntitlementDecision> EvaluateAsync(UserId userId, FarmId farmId, PaidFeature feature, CancellationToken ct = default) =>
            Task.FromResult(new EntitlementDecision(true, EntitlementReason.Allowed, null));
    }

    private sealed class NoAnalytics : IAnalyticsWriter
    {
        public Task EmitAsync(AnalyticsEvent analyticsEvent, CancellationToken cancellationToken = default) => Task.CompletedTask;

        public Task EmitManyAsync(IEnumerable<AnalyticsEvent> analyticsEvents, CancellationToken cancellationToken = default) =>
            Task.CompletedTask;
    }
}
