using System.Text.Json;
using AgriSync.SharedKernel.Contracts.Ids;
using AgriSync.SharedKernel.Contracts.Roles;
using FluentAssertions;
using ShramSafal.Application.Contracts.Dtos;
using ShramSafal.Application.UseCases.Tests.RecordTestSampleSent;
using ShramSafal.Domain.Tests;
using Xunit;

namespace ShramSafal.Domain.Tests.Tests;

// spec: plr-d10 (test app register G21; founder D-20) - "sample sent": who may record it, what it keeps, and what the
// phone is told.
public sealed class RecordTestSampleSentHandlerTests
{
    private static readonly DateTime TakenAt = new(2026, 4, 20, 8, 0, 0, DateTimeKind.Utc);
    private static readonly DateTime Now = new(2026, 4, 21, 10, 0, 0, DateTimeKind.Utc);

    private static ShramSafal.Application.Services.FarmAccess Seat(
        ShramSafal.Domain.Farms.FarmPermission bits, AppRole role = AppRole.Worker) =>
        new(role, ShramSafal.Domain.Farms.MembershipStatus.Active, IsRegistrant: false, bits);

    private static TestInstance NewDueInstance() => TestInstance.Schedule(
        id: Guid.NewGuid(),
        testProtocolId: Guid.NewGuid(),
        protocolKind: TestProtocolKind.Soil,
        cropCycleId: Guid.NewGuid(),
        farmId: new FarmId(Guid.NewGuid()),
        plotId: Guid.NewGuid(),
        stageName: "Flowering",
        plannedDueDate: new DateOnly(2026, 5, 1),
        createdAtUtc: TakenAt);

    private static TestInstance NewCollectedInstance()
    {
        var instance = NewDueInstance();
        instance.MarkCollected(UserId.New(), AppRole.Worker, TakenAt);
        return instance;
    }

    private static RecordTestSampleSentHandler CreateHandler(
        TestInstance instance,
        out FakeTestInstanceRepository instances,
        out FakeAuditOnlyRepository audits)
    {
        instances = new FakeTestInstanceRepository();
        instances.Seed(instance);
        audits = new FakeAuditOnlyRepository();
        return new RecordTestSampleSentHandler(instances, new FakeTestProtocolRepository(), audits, new FakeClock(Now));
    }

    private static RecordTestSampleSentCommand Command(TestInstance instance, UserId caller) =>
        new(instance.Id, caller, AppRole.Worker);

    [Fact]
    public async Task A_seat_with_lab_records_records_it_with_his_name_the_recording_time_and_one_audit_row()
    {
        var instance = NewCollectedInstance();
        var handler = CreateHandler(instance, out var instances, out var audits);
        var caller = UserId.New();
        audits.Seat(instance.FarmId.Value, caller.Value, Seat(ShramSafal.Domain.Farms.FarmPermission.AddTestRecord));

        var result = await handler.HandleAsync(Command(instance, caller));

        Assert.True(result.IsSuccess);
        result.Value.Status.Should().Be("Collected");
        result.Value.SentByUserId.Should().Be(caller.Value);
        result.Value.SentAtUtc.Should().Be(Now);
        result.Value.CollectedAtUtc.Should().Be(TakenAt);
        instances.SaveCalls.Should().Be(1);
        var audit = audits.AuditEvents.Should().ContainSingle().Which;
        audit.Action.Should().Be("test.sample_sent");
        audit.EntityId.Should().Be(instance.Id);
        audit.ActorUserId.Should().Be(caller);
    }

    [Fact]
    public async Task The_farms_owner_needs_no_stored_permission()
    {
        var instance = NewCollectedInstance();
        var handler = CreateHandler(instance, out _, out var audits);
        var owner = UserId.New();
        audits.Seat(instance.FarmId.Value, owner.Value, Seat(ShramSafal.Domain.Farms.FarmPermission.None, AppRole.PrimaryOwner));

        var result = await handler.HandleAsync(Command(instance, owner));

        Assert.True(result.IsSuccess);
        instance.SentByUserId.Should().Be(owner);
    }

    [Fact]
    public async Task A_seat_without_lab_records_and_a_stranger_are_refused_and_nothing_is_kept()
    {
        var instance = NewCollectedInstance();
        var handler = CreateHandler(instance, out var instances, out var audits);
        var without = UserId.New();
        audits.Seat(instance.FarmId.Value, without.Value, Seat(ShramSafal.Domain.Farms.FarmPermission.None));

        foreach (var caller in new[] { without, UserId.New() })
        {
            var result = await handler.HandleAsync(Command(instance, caller));

            result.Error.Code.Should().Be("ShramSafal.TestRoleNotAllowed");
        }

        instance.SentAtUtc.Should().BeNull();
        instances.SaveCalls.Should().Be(0);
        audits.AuditEvents.Should().BeEmpty();
    }

    [Fact]
    public async Task Before_the_sample_is_recorded_taken_and_a_second_time_it_is_refused()
    {
        var due = NewDueInstance();
        var handler = CreateHandler(due, out var instances, out var audits);
        var caller = UserId.New();
        audits.Seat(due.FarmId.Value, caller.Value, Seat(ShramSafal.Domain.Farms.FarmPermission.AddTestRecord));

        var early = await handler.HandleAsync(Command(due, caller));

        early.Error.Code.Should().Be("ShramSafal.TestInvalidState");
        due.CollectedAtUtc.Should().BeNull("the missing step is not filled in");
        due.SentAtUtc.Should().BeNull();
        instances.SaveCalls.Should().Be(0);
        audits.AuditEvents.Should().BeEmpty();

        due.MarkCollected(caller, AppRole.Worker, TakenAt);
        (await handler.HandleAsync(Command(due, caller))).IsSuccess.Should().BeTrue();

        var again = await handler.HandleAsync(Command(due, caller));

        again.Error.Code.Should().Be("ShramSafal.TestInvalidState");
        instances.SaveCalls.Should().Be(1);
        audits.AuditEvents.Should().ContainSingle();
    }

    [Fact]
    public async Task An_unknown_test_is_not_found()
    {
        var handler = CreateHandler(NewCollectedInstance(), out _, out _);

        var result = await handler.HandleAsync(new RecordTestSampleSentCommand(Guid.NewGuid(), UserId.New(), AppRole.Worker));

        result.Error.Code.Should().Be("ShramSafal.TestInstanceNotFound");
    }

    [Fact]
    public void The_phone_is_told_of_the_step_only_where_somebody_recorded_it()
    {
        var web = new JsonSerializerOptions(JsonSerializerDefaults.Web);
        var instance = NewCollectedInstance();

        var before = JsonSerializer.Serialize(TestInstanceDto.FromDomain(instance), web);

        before.Should().Contain("\"collectedAtUtc\"").And.NotContain("sentAtUtc").And.NotContain("sentByUserId");

        var sender = UserId.New();
        instance.MarkSampleSent(sender, Now);
        using var after = JsonDocument.Parse(JsonSerializer.Serialize(TestInstanceDto.FromDomain(instance), web));

        after.RootElement.GetProperty("status").GetString().Should().Be("Collected");
        after.RootElement.GetProperty("sentByUserId").GetGuid().Should().Be(sender.Value);
        after.RootElement.GetProperty("sentAtUtc").GetDateTime().Should().Be(Now);
    }
}
