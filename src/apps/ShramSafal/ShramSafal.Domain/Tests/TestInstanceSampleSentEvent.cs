using AgriSync.BuildingBlocks.Events;
using AgriSync.SharedKernel.Contracts.Ids;

namespace ShramSafal.Domain.Tests;

/// <summary>spec: plr-d10 (G21; founder D-20) - the sample of a test was recorded as sent.</summary>
public sealed class TestInstanceSampleSentEvent : DomainEvent
{
    public TestInstanceSampleSentEvent(
        Guid eventId,
        DateTime occurredOnUtc,
        Guid testInstanceId,
        UserId sentByUserId)
        : base(eventId, occurredOnUtc)
    {
        TestInstanceId = testInstanceId;
        SentByUserId = sentByUserId;
    }

    public Guid TestInstanceId { get; }
    public UserId SentByUserId { get; }
}
