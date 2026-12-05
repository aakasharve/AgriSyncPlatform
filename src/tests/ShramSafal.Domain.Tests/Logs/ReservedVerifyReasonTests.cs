// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (test app register G27; fix round 1 after the independent review; doctrine P3, P8)
using AgriSync.BuildingBlocks.Abstractions;
using AgriSync.BuildingBlocks.Analytics;
using AgriSync.BuildingBlocks.Application;
using AgriSync.SharedKernel.Contracts.Ids;
using AgriSync.SharedKernel.Contracts.Roles;
using FluentAssertions;
using Microsoft.Extensions.Logging.Abstractions;
using ShramSafal.Application.Ports;
using ShramSafal.Application.UseCases.Logs.VerifyLog;
using ShramSafal.Application.UseCases.Work.Handlers;
using ShramSafal.Domain.Farms;
using ShramSafal.Domain.Logs;
using Xunit;

namespace ShramSafal.Domain.Tests.Logs;

/// <summary>
/// The server marks the rows it writes by itself with reserved reasons, and a reader is never shown those as a person's
/// decision. A person's own request may therefore not carry one of them: it would hide that he decided.
/// </summary>
public sealed class ReservedVerifyReasonTests
{
    private static readonly Guid Owner = Guid.Parse("27100000-0000-4000-8000-000000000001");
    private static readonly Guid Worker = Guid.Parse("27100000-0000-4000-8000-000000000002");
    private static readonly Guid FarmGuid = Guid.Parse("27100000-0000-4000-8000-0000000000f1");
    private static readonly Guid PlotGuid = Guid.Parse("27100000-0000-4000-8000-0000000000a1");
    private static readonly DateTime Now = new(2026, 12, 4, 9, 0, 0, DateTimeKind.Utc);

    [Theory]
    [InlineData(DailyLog.EnRouteConfirmReason)]
    [InlineData("  " + DailyLog.SelfAttestationReason + " ")]
    [InlineData(DailyLog.BackfilledAttestationReason)]
    public async Task A_persons_reason_may_not_be_one_the_server_writes_for_itself(string reason)
    {
        var (repo, log) = Seeded();

        var result = await Handler(repo).HandleAsync(
            new VerifyLogCommand(log.Id, VerificationStatus.Confirmed, reason, Owner));

        result.IsFailure.Should().BeTrue();
        // Its own code (fix round 2, B013): this is not the missing reason of a शंका. The tail keeps the phone from re-sending it.
        result.Error.Code.Should().Be("ShramSafal.ReservedVerificationReason.InvalidCommand");
        result.Error.Description.Should().Contain("reserved").And.NotContain("disputed");
        log.VerificationEvents.Should().BeEmpty();
        repo.AuditEvents.Should().BeEmpty();
    }

    [Fact]
    public async Task His_own_words_are_kept_and_shown_as_his_decision()
    {
        var (repo, log) = Seeded();

        var result = await Handler(repo).HandleAsync(
            new VerifyLogCommand(log.Id, VerificationStatus.Confirmed, "बघितलं", Owner));

        result.IsSuccess.Should().BeTrue(result.IsFailure ? result.Error.Code : "");
        log.DeliberateDecisions().Should().ContainSingle().Which.Reason.Should().Be("बघितलं");
    }

    private static (InMemoryShramSafalRepository Repo, DailyLog Log) Seeded()
    {
        var repo = new InMemoryShramSafalRepository();
        repo.AddFarm(Farm.Create(FarmGuid, "Patil Farm", Owner, Now));
        repo.AddPlot(Plot.Create(PlotGuid, FarmGuid, "द्राक्ष 1", 1.0m, Now));
        repo.SetMembership(FarmGuid, Owner, AppRole.PrimaryOwner);
        repo.SetMembership(FarmGuid, Worker, AppRole.Worker);
        var log = DailyLog.Create(
            Guid.NewGuid(), new FarmId(FarmGuid), PlotGuid, Guid.NewGuid(), new UserId(Worker), new DateOnly(2026, 12, 4), null, null, Now);
        repo.AddLog(log);
        return (repo, log);
    }

    private static VerifyLogHandler Handler(InMemoryShramSafalRepository repo) => new(
        repo,
        new Ids(),
        new FixedClock(),
        new AllowAll(),
        new NoAnalytics(),
        new OnLogVerifiedAutoVerifyJobCard(repo, new FixedClock(), NullLogger<OnLogVerifiedAutoVerifyJobCard>.Instance),
        new Common.NullDailyRichnessDerivationService());

    private sealed class Ids : IIdGenerator
    {
        public Guid New() => Guid.NewGuid();
    }

    private sealed class FixedClock : IClock
    {
        public DateTime UtcNow => Now.AddMinutes(5);
    }

    private sealed class AllowAll : IEntitlementPolicy
    {
        public Task<EntitlementDecision> EvaluateAsync(
            UserId userId, FarmId farmId, PaidFeature feature, CancellationToken ct = default)
            => Task.FromResult(new EntitlementDecision(true, EntitlementReason.Allowed, null));
    }

    private sealed class NoAnalytics : IAnalyticsWriter
    {
        public Task EmitAsync(AnalyticsEvent e, CancellationToken ct = default) => Task.CompletedTask;
        public Task EmitManyAsync(IEnumerable<AnalyticsEvent> events, CancellationToken ct = default) => Task.CompletedTask;
    }
}
