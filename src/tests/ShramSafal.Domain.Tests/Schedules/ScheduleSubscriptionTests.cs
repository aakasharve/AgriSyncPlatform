using AgriSync.SharedKernel.Contracts.Ids;
using ShramSafal.Domain.Schedules;
using Xunit;

namespace ShramSafal.Domain.Tests.Schedules;

public sealed class ScheduleSubscriptionTests
{
    private static ScheduleSubscription NewActive() =>
        ScheduleSubscription.Adopt(
            Guid.NewGuid(),
            new FarmId(Guid.NewGuid()),
            Guid.NewGuid(),
            Guid.NewGuid(),
            "grape",
            ScheduleTemplateId.New(),
            "v1.0",
            DateTime.UtcNow);

    [Fact]
    public void Adopt_StartsInActiveState()
    {
        var subscription = NewActive();
        Assert.Equal(ScheduleSubscriptionState.Active, subscription.State);
    }

    [Fact]
    public void Migrate_FromActive_TransitionsToMigrated()
    {
        var subscription = NewActive();
        var newId = ScheduleSubscriptionId.New();

        subscription.Migrate(newId, ScheduleMigrationReason.BetterFit, DateTime.UtcNow);

        Assert.Equal(ScheduleSubscriptionState.Migrated, subscription.State);
        Assert.Equal(ScheduleMigrationReason.BetterFit, subscription.MigrationReason);
        Assert.Equal(newId, subscription.MigratedToSubscriptionId);
        Assert.NotNull(subscription.StateChangedAtUtc);
    }

    [Fact]
    public void Migrate_FromMigrated_Throws()
    {
        var subscription = NewActive();
        subscription.Migrate(ScheduleSubscriptionId.New(), ScheduleMigrationReason.BetterFit, DateTime.UtcNow);

        Assert.Throws<InvalidOperationException>(() =>
            subscription.Migrate(ScheduleSubscriptionId.New(), ScheduleMigrationReason.Other, DateTime.UtcNow));
    }

    [Fact]
    public void Migrate_ToSelf_Throws()
    {
        var subscription = NewActive();

        Assert.Throws<InvalidOperationException>(() =>
            subscription.Migrate(subscription.SubscriptionId, ScheduleMigrationReason.Other, DateTime.UtcNow));
    }

    [Fact]
    public void Abandon_FromActive_TransitionsToAbandoned()
    {
        var subscription = NewActive();

        subscription.Abandon(DateTime.UtcNow);

        Assert.Equal(ScheduleSubscriptionState.Abandoned, subscription.State);
        Assert.NotNull(subscription.StateChangedAtUtc);
    }

    [Fact]
    public void Abandon_FromCompleted_Throws()
    {
        var subscription = NewActive();
        subscription.Complete(DateTime.UtcNow);

        Assert.Throws<InvalidOperationException>(() => subscription.Abandon(DateTime.UtcNow));
    }

    [Fact]
    public void Complete_FromActive_TransitionsToCompleted()
    {
        var subscription = NewActive();

        subscription.Complete(DateTime.UtcNow);

        Assert.Equal(ScheduleSubscriptionState.Completed, subscription.State);
    }

    // spec: plr-d10 register S4 slice 2 (CTO ruling 5 Dec, R006) - the farmer's own time of a choice, kept beside the server's.

    private static readonly DateTime ServerNow = new(2026, 12, 4, 6, 0, 0, DateTimeKind.Utc);

    private static ScheduleSubscription AdoptedAt(DateTime serverNow, DateTime? decided) =>
        ScheduleSubscription.Adopt(
            Guid.NewGuid(), new FarmId(Guid.NewGuid()), Guid.NewGuid(), Guid.NewGuid(), "grape", ScheduleTemplateId.New(), "v1.0",
            serverNow, decidedAtUtc: decided);

    [Fact]
    public void Adopt_keeps_the_stated_decision_time_only_when_it_is_not_after_the_servers_now()
    {
        var before = AdoptedAt(ServerNow, ServerNow.AddDays(-3));
        var unspecified = AdoptedAt(ServerNow, DateTime.SpecifyKind(ServerNow.AddDays(-3), DateTimeKind.Unspecified));

        Assert.Equal(ServerNow.AddDays(-3), before.AdoptionDecidedAtUtc);
        Assert.Equal(DateTimeKind.Utc, unspecified.AdoptionDecidedAtUtc!.Value.Kind);
        Assert.Equal(ServerNow, before.AdoptedAtUtc); // the pull's cursor stays the server's own time
        Assert.Null(AdoptedAt(ServerNow, ServerNow.AddMinutes(1)).AdoptionDecidedAtUtc);
        Assert.Null(AdoptedAt(ServerNow, null).AdoptionDecidedAtUtc);
    }

    [Fact]
    public void Leaving_keeps_the_stated_decision_time_only_inside_the_followings_own_life()
    {
        var kept = AdoptedAt(ServerNow, ServerNow.AddDays(-5));
        var beforeItBegan = AdoptedAt(ServerNow, ServerNow.AddDays(-5));
        var inTheFuture = AdoptedAt(ServerNow, null);

        kept.Abandon(ServerNow.AddDays(1), ServerNow.AddDays(-4));
        beforeItBegan.Abandon(ServerNow.AddDays(1), ServerNow.AddDays(-6));
        inTheFuture.Migrate(ScheduleSubscriptionId.New(), ScheduleMigrationReason.Other, ServerNow.AddDays(1), ServerNow.AddDays(2));

        Assert.Equal(ServerNow.AddDays(-4), kept.StateDecidedAtUtc);
        Assert.Equal(ServerNow.AddDays(1), kept.StateChangedAtUtc);
        Assert.Null(beforeItBegan.StateDecidedAtUtc);
        Assert.Null(inTheFuture.StateDecidedAtUtc);
    }

    // CTO ruling 5 Dec, F004: a decision stated long ago is not believed.
    [Fact]
    public void A_decision_stated_more_than_ninety_days_before_the_servers_now_is_not_believed()
    {
        var edge = AdoptedAt(ServerNow, ServerNow.AddDays(-90));
        var older = AdoptedAt(ServerNow, ServerNow.AddDays(-90).AddSeconds(-1));
        var left = AdoptedAt(ServerNow.AddDays(-200), null);
        var leftAtTheEdge = AdoptedAt(ServerNow.AddDays(-200), null);

        left.Abandon(ServerNow, ServerNow.AddDays(-91));
        leftAtTheEdge.Migrate(ScheduleSubscriptionId.New(), ScheduleMigrationReason.Other, ServerNow, ServerNow.AddDays(-90));

        Assert.Equal(ServerNow.AddDays(-90), edge.AdoptionDecidedAtUtc);
        Assert.Null(older.AdoptionDecidedAtUtc); // the server's own time counts, as for one stated in the future
        Assert.Null(left.StateDecidedAtUtc);
        Assert.Equal(ServerNow.AddDays(-90), leftAtTheEdge.StateDecidedAtUtc);
    }

    // CTO ruling 5 Dec: a day 0 the farmer named is a statement; one a door copied is not.
    [Theory]
    [InlineData(true, false, true, true)]
    [InlineData(true, true, false, false)]
    [InlineData(false, false, null, false)]
    [InlineData(false, true, null, false)]
    public void A_day_zero_is_stated_only_when_the_farmer_named_it(bool dated, bool carried, bool? stored, bool states)
    {
        var subscription = ScheduleSubscription.Adopt(
            Guid.NewGuid(), new FarmId(Guid.NewGuid()), Guid.NewGuid(), Guid.NewGuid(), "grape", ScheduleTemplateId.New(), "v1.0",
            ServerNow, dated ? new DateOnly(2026, 11, 1) : null, dayZeroCarried: carried);

        Assert.Equal(stored, subscription.DayZeroIsStatement);
        Assert.Equal(states, subscription.StatesItsDayZero);
    }

    [Fact]
    public void AttachMigratedFrom_OnceOnly()
    {
        var subscription = NewActive();
        subscription.AttachMigratedFrom(ScheduleSubscriptionId.New());

        Assert.Throws<InvalidOperationException>(() =>
            subscription.AttachMigratedFrom(ScheduleSubscriptionId.New()));
    }
}
