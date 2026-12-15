// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2, frozen 11 Dec 2026; Task T10)
using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using AgriSync.BuildingBlocks.Abstractions;
using FluentAssertions;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Npgsql;
using ShramSafal.Application.Ports;
using ShramSafal.Application.UseCases.Admin.GetPilotOverview;
using Xunit;

namespace ShramSafal.Sync.IntegrationTests.Analytics;

/// <summary>
/// The Pilot Overview handler on a real database as <c>agrisync_app</c> (E3 first): every reader the page is counted from, on the
/// connections the product uses (codes, users, sign-in codes and app events on the analytics connection; the farms through the one
/// audited cross-farm open). Then the T10 review focus on a real database: a read the database refuses (the app role without
/// SELECT on <c>public.pilot_codes</c>, <c>public.users</c>, <c>public.otp_challenges</c> or <c>analytics.events</c>) leaves the
/// boxes built on it with a reason, never a zero, and the page is still answered. Seeded names and phones are fake.
/// </summary>
[Trait("Category", "RequiresPostgres")]
public sealed class PilotOverviewRealPostgresTests(Xunit.Abstractions.ITestOutputHelper output)
    : AdminCountingRealPostgresHarness(output)
{
    private const string PilotBatch = "pilot-2026-12-08";

    private static readonly Guid Admin = G("ad10");
    private static readonly Guid Owner = G("1001");
    private static readonly Guid TestAccount = G("1099");
    private static readonly Guid Farm = G("f10a");
    private static readonly Guid FarmAccount = G("ac10");
    private static readonly DateTime Now = Ist(12, 17, 12);

    protected override string ScratchPrefix => "ssf_t10_overview";

    protected override async Task SeedAsync(NpgsqlConnection db)
    {
        await SeedFarmAsync(db, Farm, "Example Pilot Farm", Owner, FarmAccount, Ist(12, 1, 9));
        await SeedMembershipAsync(db, Farm, Owner, FarmAccount, "PrimaryOwner");
        await SeedUserAsync(db, Owner, "9000001001", "Example Owner", Ist(12, 1, 8), Ist(12, 1, 8));
        await ExecAsync(db, """
            INSERT INTO public.pilot_codes (id, code_hash, batch_label, created_at_utc, status, redeemed_by_user_id, redeemed_at_utc)
            VALUES (@id, @hash, @batch, @created, 1, @user, @redeemed);
            """,
            ("id", Guid.NewGuid()), ("hash", Guid.NewGuid().ToString("N") + Guid.NewGuid().ToString("N")), ("batch", PilotBatch),
            ("created", Ist(11, 30, 8)), ("user", Owner), ("redeemed", Ist(12, 1, 10)));
        await ExecAsync(db, """
            INSERT INTO public.otp_challenges ("Id", phone_number_normalized, otp_hash, created_at_utc, expires_at_utc, max_attempts, attempt_count, status, purpose)
            VALUES (@id, '9000001001', 'example-not-a-hash', @at, @at + INTERVAL '5 minutes', 5, 0, 2, 1);
            """,
            ("id", Guid.NewGuid()), ("at", Ist(12, 16, 9)));
        await SeedEntryAsync(db, Farm, Owner, Ist(12, 9, 10));
        await SeedEntryAsync(db, Farm, Owner, Ist(12, 10, 10));
    }

    [SkippableFact]
    public async Task Counts_the_whole_page_as_the_app_role()
    {
        await GuardAsync();

        var page = await OverviewAsync();

        page.Tiles.Select(t => t.Number).Should().Equal(Enumerable.Range(1, 12));
        page.Tiles[0].Count.Should().Be(1, "one farm whose owner joined with a pilot code");
        page.Main.EligibleFarms.Should().Be(1, "the farm started on 1 Dec, before last week's Monday");
        page.AlertRows.Select(r => r.Alerts.Count).Should().Equal(5, 4, 4);
        page.Today.NotMeasuredReason.Should().BeNull();
        page.Today.Counts.Should().HaveCount(5);
        EveryBoxHasACountOrAReason(page);
        (await CrossFarmAuditRowsAsync(Admin)).Should().BeGreaterThan(0, "pilot farms are listed through the audited open");
    }

    [SkippableTheory]
    [InlineData("public.pilot_codes")]
    [InlineData("public.users")]
    [InlineData("public.otp_challenges")]
    [InlineData("analytics.events")]
    public async Task A_read_the_database_refuses_gives_reasons_never_a_zero_or_a_failed_page(string table)
    {
        await GuardAsync();
        await ExecAsSuperuserAsync($"REVOKE SELECT ON {table} FROM {IntegrationPostgres.AppRoleUser};");

        var page = await OverviewAsync();
        Output.WriteLine($"[EVIDENCE] without SELECT on {table}: main={page.Main.Strict?.ToString() ?? "null"} reason={page.Main.NotMeasuredReason ?? "null"} "
            + $"farms={page.Tiles[0].Count?.ToString() ?? "null"}/{page.Tiles[0].NotMeasuredReason ?? "null"} "
            + string.Join(" ", page.AlertRows.SelectMany(r => r.Alerts).Select(a => $"{a.Key}={a.Count?.ToString() ?? a.NotMeasuredReason ?? "on:" + a.On}")));

        EveryBoxHasACountOrAReason(page);
        var alerts = page.AlertRows.SelectMany(r => r.Alerts).ToDictionary(a => a.Key);
        switch (table)
        {
            case "public.pilot_codes":
                page.Main.Strict.Should().BeNull();
                page.Main.NotMeasuredReason.Should().Be(PilotOverview.PilotRowsNotReadable);
                page.Tiles[0].Count.Should().BeNull("an unread list of farms is never 0 farms");
                page.Tiles[0].NotMeasuredReason.Should().Be(PilotOverview.PilotRowsNotReadable);
                break;
            case "public.users":
            case "public.otp_challenges":
                page.Tiles[0].Count.Should().Be(1, "the pilot farms are still read");
                alerts["alert.signInFailed"].Count.Should().BeNull();
                alerts["alert.signInFailed"].NotMeasuredReason.Should().Be(PilotOverview.AlertRowsNotReadable);
                break;
            case "analytics.events":
                page.Tiles[0].Count.Should().Be(1, "the pilot farms are still read");
                alerts["alert.crash"].Count.Should().BeNull();
                alerts["alert.crash"].NotMeasuredReason.Should().NotBeNullOrEmpty();
                break;
        }
    }

    private static void EveryBoxHasACountOrAReason(PilotOverviewDto page)
    {
        (page.Main.Strict is not null || page.Main.NotMeasuredReason is not null).Should().BeTrue("the main number");
        foreach (var line in page.Main.Lines)
        {
            (line.Value is not null || line.NotMeasuredReason is not null).Should().BeTrue($"main line {line.Key}");
        }

        foreach (var tile in page.Tiles)
        {
            var linesSay = tile.Lines.Count > 0 && tile.Lines.All(l => l.Value is not null || l.NotMeasuredReason is not null);
            (tile.Count is not null || tile.NotMeasuredReason is not null || linesSay).Should().BeTrue($"tile {tile.Number}");
        }

        foreach (var alert in page.AlertRows.SelectMany(r => r.Alerts))
        {
            (alert.Count is not null || alert.On is not null || alert.NotMeasuredReason is not null).Should().BeTrue(alert.Key);
        }

        foreach (var count in page.Today.Counts)
        {
            (count.Count is not null || count.NotMeasuredReason is not null || page.Today.NotMeasuredReason is not null)
                .Should().BeTrue($"today {count.Kind}");
        }
    }

    private async Task<PilotOverviewDto> OverviewAsync()
    {
        var provider = BuildProvider(new[] { TestAccount });
        await using var scope = AdminScope(provider);
        var sp = scope.ServiceProvider;
        var handler = new GetPilotOverviewHandler(
            sp.GetRequiredService<IPilotRowsReader>(),
            sp.GetRequiredService<PilotExclusions>(),
            sp.GetRequiredService<IPilotEventStoreReader>(),
            sp.GetRequiredService<IPilotWorkRowsReader>(),
            sp.GetRequiredService<IPilotAlertRowsReader>(),
            sp.GetRequiredService<IPilotRefusedUploadsReader>(),
            sp.GetRequiredService<IPilotResearchEventStore>(),
            sp.GetRequiredService<IPilotActionStore>(),
            sp.GetRequiredService<IControlRoomStore>(),
            NoControlRoomAccounts.Instance,
            sp.GetRequiredService<IPilotMonthlyCostStore>(),
            sp.GetRequiredService<IPilotPlotsReader>(),
            sp.GetRequiredService<IPilotFarmProfileStore>(),
            sp.GetRequiredService<IPilotVoiceCheckStore>(),
            sp.GetRequiredService<IPilotChangeStore>(),
            new FixedClock(Now),
            sp.GetRequiredService<ILogger<GetPilotOverviewHandler>>());

        var result = await handler.HandleAsync(new GetPilotOverviewQuery(Admin, IsPlatformSeat: true));

        result.IsSuccess.Should().BeTrue(result.IsSuccess ? string.Empty : result.Error.Description);
        return result.Value!;
    }

    private sealed class FixedClock(DateTime now) : IClock
    {
        public DateTime UtcNow => now;
    }
}
