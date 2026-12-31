// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2, frozen 11 Dec 2026; Task T9)
using System;
using System.Linq;
using System.Threading.Tasks;
using FluentAssertions;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;
using ShramSafal.Application.Ports;
using ShramSafal.Application.UseCases.Admin.GetPilotOverview;
using Xunit;

namespace ShramSafal.Sync.IntegrationTests.Analytics;

/// <summary>
/// The alert reader on a real database as <c>agrisync_app</c> (E3 first): each farm's money entries and voice times under its
/// own row-level security scope, the owners' sign-in codes from <c>public.otp_challenges</c> (never the phone or the hash),
/// and the <c>client.error</c> reports with their type and farm; then the rules over them. Seeded names and phones are fake.
/// </summary>
[Trait("Category", "RequiresPostgres")]
public sealed class PilotAlertRowsReaderRealPostgresTests(Xunit.Abstractions.ITestOutputHelper output)
    : AdminCountingRealPostgresHarness(output)
{
    private static readonly Guid F = G("f901");
    private static readonly Guid F2 = G("f902");
    private static readonly Guid O = G("0901");
    private static readonly Guid NoUser = G("0902");
    private static readonly Guid Other = G("0903");
    private static readonly Guid Plot = G("9901");
    private static readonly DateTime Counted = Ist(12, 17, 12);

    protected override string ScratchPrefix => "ssf_t9_alerts";

    protected override async Task SeedAsync(NpgsqlConnection db)
    {
        await SeedFarmAsync(db, F, "Example Farm Nine", O, G("ac91"), Ist(12, 1, 9));
        await SeedFarmAsync(db, F2, "Example Farm Ten", NoUser, G("ac92"), Ist(12, 1, 9));
        await SeedUserAsync(db, O, "9000000901", "Example Owner", Ist(12, 1, 8), Ist(12, 1, 8));
        await SeedUserAsync(db, Other, "9000000903", "Example Other", Ist(12, 1, 8), Ist(12, 1, 8));

        foreach (var (phone, at, status) in new[]
                 {
                     ("9000000901", Ist(12, 16, 8), 2), ("9000000901", Ist(12, 16, 9), 3), ("9000000903", Ist(12, 16, 9), 4),
                 })
        {
            await ExecAsync(db, """
                INSERT INTO public.otp_challenges ("Id", phone_number_normalized, otp_hash, created_at_utc, expires_at_utc, max_attempts, attempt_count, status, purpose)
                VALUES (@id, @phone, 'example-not-a-hash', @at, @at + INTERVAL '5 minutes', 5, 0, @status, 1);
                """,
                ("id", Guid.NewGuid()), ("phone", phone), ("at", at), ("status", status));
        }

        foreach (var at in new[] { Ist(12, 16, 9), Ist(12, 16, 10) })
        {
            await ExecAsync(db, """
                INSERT INTO ssf.cost_entries ("Id", farm_id, plot_id, description, amount, currency_code, entry_date, created_by_user_id,
                                              created_at_utc, modified_at_utc, source, model_version, prompt_version, category_id)
                VALUES (@id, @farm, @plot, 'example cost', 450, 'INR', DATE '2026-12-16', @by, @at, @at, 'manual', 'unknown', 'unknown', 'other');
                """,
                ("id", Guid.NewGuid()), ("farm", F), ("plot", Plot), ("by", O), ("at", at));
        }

        await SeedVoiceJobAsync(db, G("a901"), F, O, Ist(12, 15, 9), "Succeeded", 1200);
        await SeedVoiceJobAsync(db, G("a902"), F, O, Ist(12, 16, 9), "Succeeded", 1200);
        await ExecAsync(db, "UPDATE ssf.ai_jobs SET completed_at_utc = created_at_utc + INTERVAL '40 seconds'");

        await ExecAsync(db, """
            INSERT INTO analytics.events
                (event_id, event_type, occurred_at_utc, actor_user_id, farm_id, actor_role, trigger, schema_version, props)
            VALUES (@id1, 'client.error', @at, NULL, @farm, 'client', 'browser', 'v1', '{"type":"js_exception","message":"example"}'::jsonb),
                   (@id2, 'client.error', @at, NULL, @farm, 'client', 'browser', 'v1', '{"type":"api_failure","statusCode":500}'::jsonb);
            """,
            ("id1", Guid.NewGuid()), ("id2", Guid.NewGuid()), ("at", Ist(12, 17, 10)), ("farm", F));
    }

    [SkippableFact]
    public async Task Reads_money_voice_times_codes_and_reports_as_the_app_role()
    {
        await GuardAsync();

        var farms = new[]
        {
            new PilotFarm(F, O, G("ac91"), new DateOnly(2026, 12, 1)),
            new PilotFarm(F2, NoUser, G("ac92"), new DateOnly(2026, 12, 1)),
        };
        var provider = BuildProvider(None);
        await using var scope = AdminScope(provider);
        var rows = await scope.ServiceProvider.GetRequiredService<IPilotAlertRowsReader>()
            .ReadAsync(farms, Ist(12, 1, 0), Counted);

        rows.FarmsNotReadable.Should().Be(0);
        rows.Money.Single(m => m.FarmId == F).Entries.Should().HaveCount(2);
        rows.Money.Single(m => m.FarmId == F2).Entries.Should().BeEmpty();
        rows.VoiceTimes.Should().HaveCount(2).And.OnlyContain(v => v.CompletedAtUtc == v.CreatedAtUtc.AddSeconds(40));
        rows.SignInCodes.Should().HaveCount(2, "only the pilot owner's phone is read")
            .And.OnlyContain(c => c.OwnerUserId == O && c.Purpose == 1);
        rows.OwnersNotFound.Should().BeEquivalentTo(new[] { NoUser });
        rows.Crashes.Select(c => c.Type).Should().BeEquivalentTo(new[] { "js_exception", "api_failure" });

        var excluded = new System.Collections.Generic.HashSet<Guid>();
        PilotAlerts.DoubleMoney(rows.Money, farms, excluded, rows.FarmsNotReadable, Counted).Farms.Should().Equal(F);
        PilotAlerts.SlowVoice(rows.VoiceTimes, farms, excluded, rows.FarmsNotReadable, Counted).Farms.Should().Equal(F);
        var signIn = PilotAlerts.SignInFailed(rows.SignInCodes, farms, excluded, rows.OwnersNotFound, Counted);
        signIn.Farms.Should().Equal([F], "the code that ran out came after his last sign-in");
        signIn.FarmsNotReadable.Should().Be(1, "the second farm's owner has no user row: unknown, never off");
        var crash = PilotAlerts.Crash(
            rows.Crashes, new PilotEventStoreState(new DateOnly(2026, 12, 1), true, true, []), farms, Counted);
        crash.Reports.Should().Be(1, "the api_failure report is not a crash");
        crash.Farms.Should().Equal(F);
    }
}
