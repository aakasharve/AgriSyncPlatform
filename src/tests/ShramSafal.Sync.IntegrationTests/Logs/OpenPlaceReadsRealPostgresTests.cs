// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (test app register G25 / S3; founder D-204; doctrine P4, E4)
//
// The two repository reads that answer with bare lines or a bare count for ONE plot, on a real Postgres as agrisync_app under forced
// row security (doctrine E3 first): a record whose "which plot" is not answered is done on no plot's season and disputed on no plot's
// card, and counts once he answers. Only a real provider proves that the mark is found in SQL inside the stored jsonb document.
using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using FluentAssertions;
using Microsoft.Extensions.DependencyInjection;
using ShramSafal.Application.Ports;
using ShramSafal.Infrastructure.Persistence;
using ShramSafal.Sync.IntegrationTests.Planning;
using Xunit;
using Xunit.Abstractions;

namespace ShramSafal.Sync.IntegrationTests.Logs;

[Trait("Category", "RequiresPostgres")]
public sealed class OpenPlaceReadsRealPostgresTests(ITestOutputHelper output) : ScheduleGateLane(output)
{
    [Fact]
    public async Task AnUndecidedRecord_IsDoneOnNoSeasonAndDisputedOnNoPlot_UntilHeAnswers()
    {
        await AssertAppRoleIsNotVacuousAsync();
        var (plot, cycle) = await SeedSeasonStartingAsync("Grapes", TodayIst().AddDays(-9));
        var open = await SaveSaidElsewhereAsync("open-place-1", plot, cycle, answered: false);
        var answered = await SaveSaidElsewhereAsync("open-place-2", plot, cycle, answered: true);
        await DisputeAsync(open);
        await DisputeAsync(answered);

        var read = await ReadForPlotAsync(plot, cycle);

        read.LogsDone.Should().Equal([answered], "the undecided record's work is on no plot's season yet");
        read.Disputed.Should().Be(1, "and its dispute is on no plot's card yet");
    }

    private async Task<Guid> SaveSaidElsewhereAsync(string requestId, Guid plot, Guid cycle, bool answered)
    {
        var row = new Dictionary<string, object?>
        {
            ["id"] = "a1",
            ["title"] = "फवारणी",
            ["workTypes"] = new[] { "फवारणी" },
            ["status"] = "completed",
            ["placeSaid"] = "वरच्या रानात",
            ["placeKind"] = "otherPlace",
            ["placeAnchor"] = new[] { plot },
        };
        if (answered)
        {
            row["placeAnswered"] = true;
        }

        var logId = Guid.NewGuid();
        await PushAppliedAsync(Owner, "create_daily_log", requestId, new Dictionary<string, object?>
        {
            ["dailyLogId"] = logId,
            ["farmId"] = FarmA,
            ["plotId"] = plot,
            ["cropCycleId"] = cycle,
            ["operatorUserId"] = Owner,
            ["logDate"] = TodayIst().ToString("yyyy-MM-dd"),
            ["content"] = new Dictionary<string, object?>
            {
                ["schema"] = 1,
                ["capturedAtUtc"] = DateTime.UtcNow.ToString("o"),
                ["fullTranscript"] = "वरच्या रानात फवारणी केली",
                ["cropActivities"] = new object[] { row },
            },
        });
        return logId;
    }

    private Task DisputeAsync(Guid logId) => ExecOnSuperuserAsync("""
        INSERT INTO ssf.verification_events ("Id", daily_log_id, status, reason, verified_by_user_id, occurred_at_utc)
        VALUES (gen_random_uuid(), @log, 'Disputed', 'open-place probe', @by, NOW());
        """, ("log", logId), ("by", Owner));

    private async Task<(List<Guid> LogsDone, int Disputed)> ReadForPlotAsync(Guid plot, Guid cycle)
    {
        await using var scope = HostServices.CreateAsyncScope();
        var sp = scope.ServiceProvider;
        await using var transaction = await sp.GetRequiredService<ShramSafalDbContext>().Database.BeginTransactionAsync();
        (await sp.GetRequiredService<ICallerFarmTenantScope>().EstablishForCallerAsync(FarmA, Owner)).IsSuccess.Should().BeTrue();
        var repository = sp.GetRequiredService<IShramSafalRepository>();

        var lines = await repository.GetExecutedTasksByCropCycleIdAsync(cycle);
        var disputed = await repository.GetDisputedLogCountForPlotAsync(plot);
        return (lines.Select(line => line.DailyLogId).Distinct().ToList(), disputed);
    }
}
