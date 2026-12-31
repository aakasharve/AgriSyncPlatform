// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2 2026-12-11, Task T23; release gate item 7)
using AgriSync.SharedKernel.Contracts.Ids;
using AgriSync.SharedKernel.Contracts.Roles;
using FluentAssertions;
using ShramSafal.Domain.Logs;
using Xunit;

namespace ShramSafal.Domain.Tests.Logs;

/// <summary>
/// spec: trusted-control-room-2026-11-20 (pilot plan v2 T23, test only). Every confirm, dispute and correction of a record adds one
/// kept confirmation event (<c>ssf.verification_events</c>) with who and when, after the ones before it, and leaves every earlier
/// event as it was. Proven on the record itself, through a whole correction cycle and a change after approval; the app's write paths
/// are pinned in <c>AgriSync.ArchitectureTests.ConfirmationHistoryWritePathTests</c>, storage and the measured grant in
/// <c>ShramSafal.Sync.IntegrationTests.Logs.ConfirmationHistoryRealPostgresTests</c>.
/// </summary>
public sealed class ConfirmationHistoryProofTests
{
    private static readonly Guid Farm = Guid.Parse("7e230000-0000-4000-8000-0000000000f1");
    private static readonly Guid Plot = Guid.Parse("7e230000-0000-4000-8000-0000000000a1");
    private static readonly Guid Cycle = Guid.Parse("7e230000-0000-4000-8000-0000000000c1");
    private static readonly Guid Owner = Guid.Parse("7e230000-0000-4000-8000-000000000001");
    private static readonly Guid Mukadam = Guid.Parse("7e230000-0000-4000-8000-000000000002");
    private static readonly DateTime Start = new(2026, 12, 15, 4, 0, 0, DateTimeKind.Utc);

    private sealed record Kept(Guid Id, VerificationStatus Status, string? Reason, Guid By, DateTime At, int? Version, string? Basis);

    [Fact]
    public void Every_confirm_dispute_and_correction_adds_a_kept_event_with_who_and_when_in_order()
    {
        var log = DailyLog.Create(
            Guid.NewGuid(), new FarmId(Farm), Plot, Cycle, new UserId(Mukadam), new DateOnly(2026, 12, 15), "t23-proof", null, Start);
        log.VerificationEvents.Should().BeEmpty();

        var history = new List<Kept>();
        var minute = 0;

        void Step(string what, Guid by, VerificationStatus expected, Func<DateTime, VerificationEvent?> act)
        {
            var at = Start.AddMinutes(++minute);
            var before = Snapshot(log);
            var added = act(at);

            added.Should().NotBeNull($"{what} adds an event");
            var after = Snapshot(log);
            after.Should().HaveCount(before.Count + 1, $"{what} adds exactly one event");
            after.Take(before.Count).Should().Equal(before, $"{what} leaves every earlier event as it was");
            after[^1].Should().Be(Snapshot(added!), $"{what}: the new event is the last one");
            (after[^1].Status, after[^1].By, after[^1].At).Should().Be((expected, by, at), $"{what}: what, who and when");
            log.CurrentVerificationStatus.Should().Be(expected);
            history.Add(after[^1]);
        }

        Step("the मुकादम confirms", Mukadam, VerificationStatus.Confirmed,
            at => log.Verify(Guid.NewGuid(), VerificationStatus.Confirmed, null, AppRole.Mukadam, new UserId(Mukadam), at));
        Step("the owner approves", Owner, VerificationStatus.Verified,
            at => log.Verify(Guid.NewGuid(), VerificationStatus.Verified, null, AppRole.PrimaryOwner, new UserId(Owner), at));
        Step("the owner disputes", Owner, VerificationStatus.Disputed,
            at => log.Verify(Guid.NewGuid(), VerificationStatus.Disputed, "मजुरी चुकली", AppRole.PrimaryOwner, new UserId(Owner), at));
        Step("the मुकादम takes the correction", Mukadam, VerificationStatus.CorrectionPending,
            at => log.Verify(Guid.NewGuid(), VerificationStatus.CorrectionPending, null, AppRole.Mukadam, new UserId(Mukadam), at));
        Step("the corrected record goes back to draft", Mukadam, VerificationStatus.Draft,
            at => log.Verify(Guid.NewGuid(), VerificationStatus.Draft, "दुरुस्त केले", AppRole.Mukadam, new UserId(Mukadam), at));
        Step("the मुकादम confirms again", Mukadam, VerificationStatus.Confirmed,
            at => log.Verify(Guid.NewGuid(), VerificationStatus.Confirmed, null, AppRole.Mukadam, new UserId(Mukadam), at));
        Step("the owner approves again", Owner, VerificationStatus.Verified,
            at => log.Verify(Guid.NewGuid(), VerificationStatus.Verified, null, AppRole.PrimaryOwner, new UserId(Owner), at));
        Step("a change after approval re-opens it", Owner, VerificationStatus.Draft,
            at => log.Edit(Guid.NewGuid(), new UserId(Owner), at));

        Snapshot(log).Should().Equal(history, "the whole history is kept, in the order it happened");
        history.Select(h => h.At).Should().BeInAscendingOrder();
        history.Single(h => h.Status == VerificationStatus.Disputed).Reason.Should().Be("मजुरी चुकली", "a dispute keeps its reason");
    }

    [Fact]
    public void A_refused_step_adds_nothing_and_changes_nothing()
    {
        var log = DailyLog.Create(
            Guid.NewGuid(), new FarmId(Farm), Plot, Cycle, new UserId(Mukadam), new DateOnly(2026, 12, 15), "t23-refused", null, Start);
        log.Verify(Guid.NewGuid(), VerificationStatus.Confirmed, null, AppRole.Mukadam, new UserId(Mukadam), Start.AddMinutes(1));
        var before = Snapshot(log);

        var approveAsMukadam = () => log.Verify(
            Guid.NewGuid(), VerificationStatus.Verified, null, AppRole.Mukadam, new UserId(Mukadam), Start.AddMinutes(2));
        approveAsMukadam.Should().Throw<InvalidOperationException>().WithMessage("Transition not allowed for role.");
        var disputeWithoutReason = () => log.Verify(
            Guid.NewGuid(), VerificationStatus.Disputed, " ", AppRole.PrimaryOwner, new UserId(Owner), Start.AddMinutes(3));
        disputeWithoutReason.Should().Throw<ArgumentException>().WithMessage("Reason is required when disputing a log.*");

        Snapshot(log).Should().Equal(before, "a refused step leaves the history as it was");
    }

    private static List<Kept> Snapshot(DailyLog log) => log.VerificationEvents.Select(Snapshot).ToList();

    private static Kept Snapshot(VerificationEvent e) =>
        new(e.Id, e.Status, e.Reason, e.VerifiedByUserId.Value, e.OccurredAtUtc, e.ConfirmedLogVersion, e.ReviewBasis);
}
