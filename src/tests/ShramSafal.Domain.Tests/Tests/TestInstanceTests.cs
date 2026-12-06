using AgriSync.SharedKernel.Contracts.Ids;
using AgriSync.SharedKernel.Contracts.Roles;
using FluentAssertions;
using ShramSafal.Domain.Tests;
using Xunit;

namespace ShramSafal.Domain.Tests.Tests;

public sealed class TestInstanceTests
{
    private static TestInstance NewDueInstance()
    {
        return TestInstance.Schedule(
            id: Guid.NewGuid(),
            testProtocolId: Guid.NewGuid(),
            protocolKind: TestProtocolKind.Soil,
            cropCycleId: Guid.NewGuid(),
            farmId: new FarmId(Guid.NewGuid()),
            plotId: Guid.NewGuid(),
            stageName: "Flowering",
            plannedDueDate: new DateOnly(2026, 5, 1),
            createdAtUtc: DateTime.UtcNow);
    }

    [Fact]
    public void TestInstance_Schedule_StartsInDue()
    {
        var instance = NewDueInstance();

        instance.Status.Should().Be(TestInstanceStatus.Due);
        instance.CollectedAtUtc.Should().BeNull();
        instance.ReportedAtUtc.Should().BeNull();
        instance.AttachmentIds.Should().BeEmpty();
        instance.Results.Should().BeEmpty();
        instance.DomainEvents.OfType<TestInstanceScheduledEvent>().Should().HaveCount(1);
    }

    [Fact]
    public void TestInstance_MarkCollected_ReadsNoLabel_WhoMayCollectIsTheApplicationsSeatAuthority()
    {
        // lane 2b (founder D-26): the entity no longer reads the role for permission — the lab-records
        // authority of the caller's farm seat is checked by the handler (RecordTestCollectedHandlerTests).
        var instance = NewDueInstance();

        instance.MarkCollected(UserId.New(), AppRole.Worker, DateTime.UtcNow);

        instance.Status.Should().Be(TestInstanceStatus.Collected);
    }

    [Fact]
    public void TestInstance_MarkCollected_ByMukadam_TransitionsToCollected()
    {
        var instance = NewDueInstance();
        var collector = UserId.New();

        instance.MarkCollected(collector, AppRole.Mukadam, DateTime.UtcNow);

        instance.Status.Should().Be(TestInstanceStatus.Collected);
        instance.CollectedByUserId.Should().Be(collector);
        instance.DomainEvents.OfType<TestInstanceCollectedEvent>().Should().HaveCount(1);
    }

    // spec: plr-d10 (test app register G21; founder D-20) - "sample sent".

    private static readonly DateTime TakenAt = new(2026, 5, 2, 7, 0, 0, DateTimeKind.Utc);
    private static readonly DateTime SentAt = new(2026, 5, 3, 9, 30, 0, DateTimeKind.Utc);

    [Fact]
    public void TestInstance_MarkSampleSent_AfterTaken_KeepsWhoAndWhen_AndLeavesTheEarlierStep()
    {
        var instance = NewDueInstance();
        var collector = UserId.New();
        instance.MarkCollected(collector, AppRole.Worker, TakenAt);
        var sender = UserId.New();

        instance.MarkSampleSent(sender, SentAt);

        instance.Status.Should().Be(TestInstanceStatus.Collected, "the step is inside Collected: an older phone still reads 'sample taken'");
        instance.SentByUserId.Should().Be(sender);
        instance.SentAtUtc.Should().Be(SentAt);
        instance.ModifiedAtUtc.Should().Be(SentAt, "other phones pick the step up by this cursor");
        instance.CollectedByUserId.Should().Be(collector);
        instance.CollectedAtUtc.Should().Be(TakenAt);
        instance.ReportedAtUtc.Should().BeNull();
        var sent = instance.DomainEvents.OfType<TestInstanceSampleSentEvent>().Single();
        sent.SentByUserId.Should().Be(sender);
        sent.TestInstanceId.Should().Be(instance.Id);
    }

    [Fact]
    public void TestInstance_MarkSampleSent_Twice_Throws_AndTheFirstWhoAndWhenStay()
    {
        var instance = NewDueInstance();
        instance.MarkCollected(UserId.New(), AppRole.Worker, TakenAt);
        var first = UserId.New();
        instance.MarkSampleSent(first, SentAt);

        FluentActions.Invoking(() => instance.MarkSampleSent(UserId.New(), SentAt.AddDays(1)))
            .Should().Throw<InvalidOperationException>().WithMessage("*already has its sample recorded as sent*");

        instance.SentByUserId.Should().Be(first);
        instance.SentAtUtc.Should().Be(SentAt);
        instance.ModifiedAtUtc.Should().Be(SentAt);
    }

    [Theory]
    [InlineData(TestInstanceStatus.Due)]
    [InlineData(TestInstanceStatus.Overdue)]
    [InlineData(TestInstanceStatus.Reported)]
    [InlineData(TestInstanceStatus.Waived)]
    public void TestInstance_MarkSampleSent_OutsideCollected_Throws_AndRecordsNothing(TestInstanceStatus state)
    {
        var instance = InState(state);
        var before = instance.ModifiedAtUtc;

        FluentActions.Invoking(() => instance.MarkSampleSent(UserId.New(), SentAt))
            .Should().Throw<InvalidOperationException>().WithMessage($"*must be Collected before its sample can be marked sent (was {state})*");

        instance.Status.Should().Be(state);
        instance.SentByUserId.Should().BeNull();
        instance.SentAtUtc.Should().BeNull();
        instance.ModifiedAtUtc.Should().Be(before);
    }

    [Fact]
    public void TestInstance_RecordResult_WithoutTheSentStep_IsAccepted_AndNoSentStepIsMadeUp()
    {
        var instance = NewDueInstance();
        instance.MarkCollected(UserId.New(), AppRole.Worker, TakenAt);

        instance.RecordResult(UserId.New(), AppRole.PrimaryOwner, [new TestResult("pH", "6.5", "pH", null, null)], [Guid.NewGuid()], SentAt);

        instance.Status.Should().Be(TestInstanceStatus.Reported);
        instance.SentByUserId.Should().BeNull();
        instance.SentAtUtc.Should().BeNull();
    }

    [Fact]
    public void TestInstance_MarkCollected_FromOverdue_IsAccepted_AndThePlannedDayStays()
    {
        // The nightly sweep turns a late test Overdue and the phone offers "sample taken" on it.
        var instance = NewDueInstance();
        instance.MarkOverdue(TakenAt.AddDays(-1));
        var collector = UserId.New();

        instance.MarkCollected(collector, AppRole.Worker, TakenAt);

        instance.Status.Should().Be(TestInstanceStatus.Collected);
        instance.CollectedByUserId.Should().Be(collector);
        instance.CollectedAtUtc.Should().Be(TakenAt);
        instance.PlannedDueDate.Should().Be(new DateOnly(2026, 5, 1));
    }

    [Theory]
    [InlineData(TestInstanceStatus.Collected)]
    [InlineData(TestInstanceStatus.Reported)]
    [InlineData(TestInstanceStatus.Waived)]
    public void TestInstance_MarkCollected_FromALaterOrClosedState_StillThrows(TestInstanceStatus state)
    {
        var instance = InState(state);
        var takenBy = instance.CollectedByUserId;

        FluentActions.Invoking(() => instance.MarkCollected(UserId.New(), AppRole.Worker, SentAt))
            .Should().Throw<InvalidOperationException>().WithMessage($"*must be in Due or Overdue to be collected (was {state})*");

        instance.Status.Should().Be(state);
        instance.CollectedByUserId.Should().Be(takenBy);
    }

    private static TestInstance InState(TestInstanceStatus state)
    {
        var instance = NewDueInstance();
        switch (state)
        {
            case TestInstanceStatus.Overdue:
                instance.MarkOverdue(TakenAt);
                break;
            case TestInstanceStatus.Collected:
                instance.MarkCollected(UserId.New(), AppRole.Worker, TakenAt);
                break;
            case TestInstanceStatus.Reported:
                instance.MarkCollected(UserId.New(), AppRole.Worker, TakenAt);
                instance.RecordResult(UserId.New(), AppRole.Worker, [new TestResult("pH", "6.5", "pH", null, null)], [Guid.NewGuid()], TakenAt);
                break;
            case TestInstanceStatus.Waived:
                instance.Waive(UserId.New(), AppRole.PrimaryOwner, "skip", TakenAt);
                break;
        }

        return instance;
    }

    [Fact]
    public void TestInstance_RecordResult_WithZeroAttachments_Throws_CEI_I5()
    {
        var instance = NewDueInstance();
        instance.MarkCollected(UserId.New(), AppRole.LabOperator, DateTime.UtcNow);

        var results = new[]
        {
            new TestResult("pH", "6.5", "pH", 6.0m, 7.5m)
        };

        FluentActions.Invoking(() => instance.RecordResult(
                UserId.New(),
                AppRole.LabOperator,
                results,
                attachmentIds: Array.Empty<Guid>(),
                DateTime.UtcNow))
            .Should().Throw<InvalidOperationException>()
            .WithMessage("*CEI-I5*");

        instance.Status.Should().Be(TestInstanceStatus.Collected);  // unchanged
    }

    [Fact]
    public void TestInstance_RecordResult_WithAttachments_TransitionsToReported()
    {
        var instance = NewDueInstance();
        instance.MarkCollected(UserId.New(), AppRole.LabOperator, DateTime.UtcNow);

        var reporter = UserId.New();
        var attachments = new[] { Guid.NewGuid(), Guid.NewGuid() };
        var results = new[]
        {
            new TestResult("pH", "6.5", "pH", 6.0m, 7.5m),
            new TestResult("N", "300", "ppm", 250m, null)
        };

        instance.RecordResult(reporter, AppRole.LabOperator, results, attachments, DateTime.UtcNow);

        instance.Status.Should().Be(TestInstanceStatus.Reported);
        instance.ReportedByUserId.Should().Be(reporter);
        instance.AttachmentIds.Should().HaveCount(2);
        instance.Results.Should().HaveCount(2);

        var reported = instance.DomainEvents.OfType<TestInstanceReportedEvent>().Single();
        reported.ResultCount.Should().Be(2);
        reported.AttachmentCount.Should().Be(2);
    }

    [Fact]
    public void TestInstance_RecordResult_ReadsNoLabel_TheOwnerMayRecordAResult()
    {
        // lane 2b (D-20 "the owner may do both"): no role list in the entity any more.
        var instance = NewDueInstance();
        instance.MarkCollected(UserId.New(), AppRole.Mukadam, DateTime.UtcNow);

        instance.RecordResult(
            UserId.New(),
            AppRole.PrimaryOwner,
            new[] { new TestResult("pH", "6.5", "pH", 6.0m, 7.5m) },
            new[] { Guid.NewGuid() },
            DateTime.UtcNow);

        instance.Status.Should().Be(TestInstanceStatus.Reported);
    }

    [Fact]
    public void TestInstance_RecordResult_FromDueWithoutCollection_Throws()
    {
        var instance = NewDueInstance();  // still Due

        FluentActions.Invoking(() => instance.RecordResult(
                UserId.New(),
                AppRole.LabOperator,
                new[] { new TestResult("pH", "6.5", "pH", 6.0m, 7.5m) },
                new[] { Guid.NewGuid() },
                DateTime.UtcNow))
            .Should().Throw<InvalidOperationException>();
    }

    [Fact]
    public void TestInstance_MarkOverdue_FromDue_TransitionsToOverdue()
    {
        var instance = NewDueInstance();
        instance.MarkOverdue(DateTime.UtcNow);
        instance.Status.Should().Be(TestInstanceStatus.Overdue);
    }

    [Fact]
    public void TestInstance_MarkOverdue_FromCollected_IsIdempotentNoop()
    {
        var instance = NewDueInstance();
        instance.MarkCollected(UserId.New(), AppRole.Mukadam, DateTime.UtcNow);

        instance.MarkOverdue(DateTime.UtcNow);  // should not change Collected state

        instance.Status.Should().Be(TestInstanceStatus.Collected);
    }

    [Fact]
    public void TestInstance_Waive_ReadsNoLabel_Agronomist_OK_PrimaryOwner_OK_ReasonRequired()
    {
        // lane 2b: who may waive is the handler's seat authority (lab records), not a label here.
        var inst1 = NewDueInstance();
        inst1.Waive(UserId.New(), AppRole.Worker, "too wet", DateTime.UtcNow);
        inst1.Status.Should().Be(TestInstanceStatus.Waived);

        // Agronomist OK
        var inst2 = NewDueInstance();
        inst2.Waive(UserId.New(), AppRole.Agronomist, "not applicable this season", DateTime.UtcNow);
        inst2.Status.Should().Be(TestInstanceStatus.Waived);
        inst2.WaivedReason.Should().Be("not applicable this season");

        // PrimaryOwner OK
        var inst3 = NewDueInstance();
        inst3.Waive(UserId.New(), AppRole.PrimaryOwner, "owner decision", DateTime.UtcNow);
        inst3.Status.Should().Be(TestInstanceStatus.Waived);

        // Reason required
        var inst4 = NewDueInstance();
        FluentActions.Invoking(() => inst4.Waive(
                UserId.New(), AppRole.Agronomist, "  ", DateTime.UtcNow))
            .Should().Throw<ArgumentException>();
    }

    [Fact]
    public void TestInstance_Waive_FromOverdue_Succeeds()
    {
        var instance = NewDueInstance();
        instance.MarkOverdue(DateTime.UtcNow);

        instance.Waive(UserId.New(), AppRole.Agronomist, "skip this cycle", DateTime.UtcNow);

        instance.Status.Should().Be(TestInstanceStatus.Waived);
    }

    [Fact]
    public void TestInstance_MarkCollected_FromCollected_Throws()
    {
        var instance = NewDueInstance();
        instance.MarkCollected(UserId.New(), AppRole.Mukadam, DateTime.UtcNow);

        FluentActions.Invoking(() => instance.MarkCollected(
                UserId.New(), AppRole.LabOperator, DateTime.UtcNow))
            .Should().Throw<InvalidOperationException>();
    }

    [Fact]
    public void TestInstance_Waive_FromCollected_Throws_InvalidState()
    {
        var instance = NewDueInstance();
        instance.MarkCollected(UserId.New(), AppRole.LabOperator, DateTime.UtcNow);

        // Collected is not a valid source state for Waive
        FluentActions.Invoking(() => instance.Waive(
                UserId.New(), AppRole.Agronomist, "not applicable", DateTime.UtcNow))
            .Should().Throw<InvalidOperationException>();

        instance.Status.Should().Be(TestInstanceStatus.Collected);
    }
}
