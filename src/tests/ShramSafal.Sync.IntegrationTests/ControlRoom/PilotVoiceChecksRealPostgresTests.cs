// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2 2026-12-11, Task T18)
using System;
using System.Linq;
using System.Threading.Tasks;
using AgriSync.BuildingBlocks.Abstractions;
using FluentAssertions;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;
using ShramSafal.Application.Ports;
using ShramSafal.Application.UseCases.Admin.PilotTeamRecords;
using ShramSafal.Domain.ControlRoom;
using ShramSafal.Infrastructure.Persistence.Migrations;
using ShramSafal.Sync.IntegrationTests.Analytics;
using Xunit;

namespace ShramSafal.Sync.IntegrationTests.ControlRoom;

/// <summary>
/// The team's voice checks, <c>ssf.pilot_voice_checks</c>, on a scratch database as the application role (doctrine E3: every test
/// opens with <see cref="AdminCountingRealPostgresHarness.GuardAsync"/>). What is proved: the app role reads and adds checks but can
/// never change, remove or empty a row; the database refuses a farmer's recording, a detail word it does not know, a check where
/// nothing was said, a kind of miss without a wrong detail (and a wrong detail without one), a negative wait or cost, a row replacing
/// itself and a second correction of the same row; the production store and handler add a correction as a new row and the old row
/// stays, with no cross-farm read; <c>Down()</c> refuses while a row exists. Made-up GUIDs, labels and words only.
/// </summary>
[Trait("Category", "RequiresPostgres")]
public sealed class PilotVoiceChecksRealPostgresTests(Xunit.Abstractions.ITestOutputHelper output)
    : AdminCountingRealPostgresHarness(output)
{
    private static readonly Guid Staff = Id("5a01");
    private static readonly DateTime Now = new(2026, 12, 14, 6, 0, 0, DateTimeKind.Utc);

    private const string Insert = """
        INSERT INTO ssf.pilot_voice_checks (id, checked_on, recording_from, recording_label, speech_model, speech_model_version,
                                            understanding_model, understanding_model_version, prompt_version, what_was_said,
                                            what_the_app_got, plot, workers, amount, money, kind_of_miss, wait_seconds, cost_units,
                                            entered_by_user_id, entered_at_utc, replaces_check_id)
        VALUES (@id, DATE '2026-12-13', @from, 'Example: team test 1', 'Example: speech model', 'Example: v4', 'Example: sorting model',
                'Example: 2026-12', 'server-config', 'Example: two workers weeded plot 2.', 'Example: two workers, weeding, plot 2.',
                @plot, @workers, @amount, 'not_said', @miss, @wait, @cost, @staff, @now, @replaces);
        """;

    protected override string ScratchPrefix => "ssf_t18_checks";

    protected override Task SeedAsync(NpgsqlConnection superuser) => Task.CompletedTask;

    [SkippableFact]
    public async Task App_role_cannot_update_or_delete()
    {
        await GuardAsync();

        var id = Id("d001");
        await using var app = new NpgsqlConnection(AppConn);
        await app.OpenAsync();
        await AddAsync(app, id, plot: "right", amount: "not_said", miss: null);
        (await ScalarAsync(app, "SELECT count(*) FROM ssf.pilot_voice_checks WHERE id = @id", ("id", id)))
            .Should().Be(1, "the app role reads and adds");

        foreach (var sql in new[]
                 {
                     "UPDATE ssf.pilot_voice_checks SET plot = 'wrong', kind_of_miss = 'heard_wrong' WHERE id = @id",
                     "UPDATE ssf.pilot_voice_checks SET what_was_said = 'Example: changed.' WHERE id = @id",
                     "DELETE FROM ssf.pilot_voice_checks WHERE id = @id",
                     "TRUNCATE ssf.pilot_voice_checks",
                 })
        {
            var refused = await Assert.ThrowsAsync<PostgresException>(() => ExecAsync(app, sql, ("id", id)));
            refused.SqlState.Should().Be(PostgresErrorCodes.InsufficientPrivilege, sql);
        }

        foreach (var (privilege, held) in new[]
                 {
                     ("SELECT", true), ("INSERT", true), ("UPDATE", false), ("DELETE", false), ("TRUNCATE", false),
                     ("REFERENCES", false), ("TRIGGER", false),
                 })
        {
            (await ScalarAsSuperuserAsync(
                    "SELECT CASE WHEN has_table_privilege('agrisync_app', 'ssf.pilot_voice_checks', @p) THEN 1 ELSE 0 END",
                    ("p", privilege)))
                .Should().Be(held ? 1 : 0, $"agrisync_app {(held ? "holds" : "never holds")} {privilege}");
        }

        (await ScalarAsSuperuserAsync(
                "SELECT count(*) FROM ssf.pilot_voice_checks WHERE id = @id AND plot = 'right' AND what_was_said = 'Example: two workers weeded plot 2.'",
                ("id", id)))
            .Should().Be(1, "the row is exactly as it was added");
        (await ScalarAsSuperuserAsync(
                "SELECT CASE WHEN c.relrowsecurity THEN 1 ELSE 0 END FROM pg_class c WHERE c.oid = 'ssf.pilot_voice_checks'::regclass"))
            .Should().Be(0, "a staff record with no farm in it: no row-level security (RlsExemptionAllowlistTests)");

        // Down() refuses while a row exists, and changes nothing.
        var down = await Assert.ThrowsAsync<PostgresException>(() => ExecAsSuperuserAsync(AddPilotVoiceChecks.DownGuardSql));
        down.MessageText.Should().Contain("ssf.pilot_voice_checks still holds rows");
        (await ScalarAsSuperuserAsync("SELECT count(*) FROM ssf.pilot_voice_checks")).Should().Be(1);
    }

    [SkippableFact]
    public async Task The_database_keeps_team_test_recordings_only_and_each_checks_own_rules()
    {
        await GuardAsync();

        await using var app = new NpgsqlConnection(AppConn);
        await app.OpenAsync();

        async Task<string> Refused(Guid id, string from = "team_test", string plot = "right", string amount = "not_said", string? miss = null,
            decimal? wait = 4.5m, decimal? cost = 0.01m, Guid? replaces = null, string workers = "right")
        {
            var ex = await Assert.ThrowsAsync<PostgresException>(() => AddAsync(app, id, plot, amount, miss, from, wait, cost, replaces, workers));
            return ex.ConstraintName ?? ex.SqlState;
        }

        (await Refused(Id("d101"), from: "farmer")).Should().Be("ck_pilot_voice_checks_team_test_only",
            "farmers' own recordings wait for the legal check of the consent notice");
        (await Refused(Id("d102"), plot: "maybe")).Should().Be("ck_pilot_voice_checks_details");
        (await Refused(Id("d103"), plot: "not_said", workers: "not_said")).Should().Be("ck_pilot_voice_checks_a_detail_said",
            "a check where nothing was said proves nothing");
        (await Refused(Id("d104"), plot: "wrong")).Should().Be("ck_pilot_voice_checks_miss", "a wrong detail needs its kind of miss");
        (await Refused(Id("d105"), miss: "added")).Should().Be("ck_pilot_voice_checks_miss", "a kind of miss needs a wrong detail");
        (await Refused(Id("d106"), plot: "wrong", miss: "slow")).Should().Be("ck_pilot_voice_checks_miss", "an unknown kind of miss");
        (await Refused(Id("d107"), wait: -1m)).Should().Be("ck_pilot_voice_checks_wait");
        (await Refused(Id("d108"), wait: 3601m)).Should().Be("ck_pilot_voice_checks_wait");
        (await Refused(Id("d109"), cost: -0.01m)).Should().Be("ck_pilot_voice_checks_cost");
        (await Refused(Id("d110"), replaces: Id("d110"))).Should().Be("ck_pilot_voice_checks_not_self");

        var first = Id("d111");
        await AddAsync(app, first, plot: "wrong", amount: "not_said", miss: "heard_wrong");
        await AddAsync(app, Id("d112"), plot: "right", amount: "not_said", miss: null, replaces: first);
        (await Refused(Id("d113"), replaces: first)).Should().Be("ux_pilot_voice_checks_replaces", "one correction per row");
        (await Refused(Id("d114"), replaces: Id("dfff"))).Should().Be("fk_pilot_voice_checks_replaces");
        (await ScalarAsSuperuserAsync("SELECT count(*) FROM ssf.pilot_voice_checks")).Should().Be(2);
    }

    [SkippableFact]
    public async Task A_correction_through_the_handler_keeps_the_old_row()
    {
        await GuardAsync();

        var provider = BuildProvider();
        var auditBefore = await AllCrossFarmAuditRowsAsync();
        await using (var scope = AdminScope(provider))
        {
            var store = scope.ServiceProvider.GetRequiredService<IPilotVoiceCheckStore>();
            var handler = new AddPilotVoiceCheckHandler(store, new FixedClock());

            var first = await handler.HandleAsync(Command("wrong", "heard_wrong", null));
            first.IsSuccess.Should().BeTrue(first.IsSuccess ? "" : first.Error.Code);

            var correction = await handler.HandleAsync(Command("right", null, first.Value!.CheckId));
            correction.IsSuccess.Should().BeTrue(correction.IsSuccess ? "" : correction.Error.Code);

            (await handler.HandleAsync(Command("right", null, first.Value.CheckId)))
                .Error.Code.Should().Be(AddPilotVoiceCheckHandler.CheckAlreadyCorrected);
            (await handler.HandleAsync(Command("right", null, null) with { RecordingFrom = "farmer" }))
                .Error.Code.Should().Be(PilotVoiceCheck.FarmerRecordingWaitsForConsent);

            var rows = await store.ListAsync(default);
            rows.Should().HaveCount(2, "a correction is a new row; nothing is changed; the farmer's recording was not taken");
            var old = rows.Single(r => r.Id == first.Value.CheckId);
            (old.Plot, old.KindOfMiss).Should().Be((PilotVoiceDetail.Wrong, PilotVoiceMiss.HeardWrong), "the old row stays as it was");
            old.WaitSeconds.Should().Be(4.5m, "numbers land as entered");
            old.CostUnits.Should().Be(0.0125m);
            PilotVoiceCheck.Current(rows, Now.AddMinutes(1)).Should().ContainSingle().Which.EveryDetailRight.Should().BeTrue();
        }

        (await AllCrossFarmAuditRowsAsync()).Should().Be(auditBefore, "a voice check names no farm: nothing is read across farms");
    }

    private static AddPilotVoiceCheckCommand Command(string plot, string? miss, Guid? replaces) => new(
        Staff, new DateOnly(2026, 12, 13), "team_test", "Example: team test 2", "Example: speech model", "Example: v4",
        "Example: sorting model", "Example: 2026-12", "server-config", "Example: one worker sprayed plot 1.",
        "Example: one worker, spraying, plot 1.", plot, "right", "not_said", "not_said", miss, 4.5m, 0.0125m, replaces);

    private static Task AddAsync(NpgsqlConnection app, Guid id, string plot, string amount, string? miss, string from = "team_test",
        decimal? wait = 4.5m, decimal? cost = 0.01m, Guid? replaces = null, string workers = "right") =>
        ExecAsync(app, Insert, ("id", id), ("from", from), ("plot", plot), ("workers", workers), ("amount", amount), ("miss", miss),
            ("wait", wait), ("cost", cost), ("staff", Staff), ("now", Now), ("replaces", replaces));

    private static async Task<long> ScalarAsync(NpgsqlConnection db, string sql, params (string Name, object Value)[] parameters)
    {
        await using var cmd = db.CreateCommand();
        cmd.CommandText = sql;
        foreach (var (name, value) in parameters)
        {
            cmd.Parameters.AddWithValue(name, value);
        }

        return Convert.ToInt64(await cmd.ExecuteScalarAsync());
    }

    /// <summary>A made-up id of this class (never the harness's <c>G</c> range).</summary>
    private static Guid Id(string tail) => Guid.Parse($"7e18a000-0000-4000-8000-{tail.PadLeft(12, '0')}");

    private sealed class FixedClock : IClock
    {
        public DateTime UtcNow => Now;
    }
}
