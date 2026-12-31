// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2, frozen 11 Dec 2026; Task T5)
using AgriSync.SharedKernel.Contracts.Ids;
using FluentAssertions;
using ShramSafal.Domain.Logs;
using Xunit;

namespace ShramSafal.Domain.Tests.Logs;

/// <summary>
/// T5: a record keeps what the phone said about the phone-only sample plots, as said, once. Not said stays null (never a guessed
/// "no", doctrine P4). The round trip through <c>/sync/push</c> and the stored column is <c>DailyLogFromSamplePlotRealPostgresTests</c>.
/// </summary>
public sealed class DailyLogFromSamplePlotTests
{
    private static DailyLog NewFarmLog() =>
        DailyLog.CreateForFarm(
            Guid.NewGuid(),
            new FarmId(Guid.NewGuid()),
            new UserId(Guid.NewGuid()),
            new DateOnly(2026, 12, 10),
            idempotencyKey: null,
            location: null,
            createdAtUtc: new DateTime(2026, 12, 10, 13, 30, 0, DateTimeKind.Utc));

    [Fact]
    public void A_new_record_says_nothing_until_the_phone_says_it()
    {
        NewFarmLog().FromSamplePlot.Should().BeNull("not said is not 'not a sample plot'");
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public void The_phones_answer_is_kept_as_said(bool said)
    {
        var log = NewFarmLog();

        log.StateFromSamplePlot(said);

        log.FromSamplePlot.Should().Be(said);
    }

    [Fact]
    public void Saying_the_same_again_changes_nothing()
    {
        var log = NewFarmLog();
        log.StateFromSamplePlot(true);

        log.StateFromSamplePlot(true);

        log.FromSamplePlot.Should().BeTrue();
    }

    [Fact]
    public void A_different_answer_later_is_refused_and_the_first_stays()
    {
        var log = NewFarmLog();
        log.StateFromSamplePlot(true);

        var act = () => log.StateFromSamplePlot(false);

        act.Should().Throw<InvalidOperationException>().WithMessage("This record already says whether it was made on a sample plot.");
        log.FromSamplePlot.Should().BeTrue("a fact about the capture is never re-pointed");
    }
}
