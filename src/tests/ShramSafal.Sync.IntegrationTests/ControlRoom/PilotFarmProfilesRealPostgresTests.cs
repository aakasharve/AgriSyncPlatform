// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2 2026-12-11, Task T17)
using System;
using System.Linq;
using System.Threading.Tasks;
using AgriSync.BuildingBlocks.Abstractions;
using FluentAssertions;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;
using ShramSafal.Application.Ports;
using ShramSafal.Application.UseCases.Admin.GetPilotOverview;
using ShramSafal.Application.UseCases.Admin.PilotTeamRecords;
using ShramSafal.Domain.ControlRoom;
using ShramSafal.Infrastructure.Persistence.Migrations;
using ShramSafal.Sync.IntegrationTests.Analytics;
using Xunit;

namespace ShramSafal.Sync.IntegrationTests.ControlRoom;

/// <summary>
/// The pilot farms' starting profiles, <c>ssf.pilot_farm_profiles</c>, on a scratch database as the application role (doctrine E3:
/// every test opens with <see cref="AdminCountingRealPostgresHarness.GuardAsync"/>). What is proved: the app role reads and adds
/// profiles but can never change, remove or empty a row; the database refuses an answer without the farmer's yes, an erased row
/// that still holds an answer, a row replacing itself, a second first profile of a farm and a second correction of the same row;
/// the production store and handler add a correction as a new row and the old row stays, and confirm the farm is a pilot farm
/// through the one audited one-farm read (a farm that is not one is refused); <c>Down()</c> refuses while a row exists. Made-up
/// GUIDs and words only.
/// </summary>
[Trait("Category", "RequiresPostgres")]
public sealed class PilotFarmProfilesRealPostgresTests(Xunit.Abstractions.ITestOutputHelper output)
    : AdminCountingRealPostgresHarness(output)
{
    private static readonly Guid Staff = Id("5a01");
    private static readonly Guid FarmA = Id("fa01");
    private static readonly Guid OwnerA = Id("0a01");
    private static readonly Guid AccountA = Id("ac0a");
    private static readonly Guid FarmC = Id("fc01");
    private static readonly Guid OwnerC = Id("0c01");
    private static readonly Guid AccountC = Id("ac0c");
    private static readonly Guid TestAccount = Id("7e57");
    private static readonly DateTime Now = new(2026, 12, 14, 6, 0, 0, DateTimeKind.Utc);

    protected override string ScratchPrefix => "ssf_t17_profiles";

    protected override async Task SeedAsync(NpgsqlConnection superuser)
    {
        await SeedFarmAsync(superuser, FarmA, "Example: Farm A", OwnerA, AccountA, Now.AddDays(-20));
        await SeedMembershipAsync(superuser, FarmA, OwnerA, AccountA, "PrimaryOwner");
        await SeedFarmAsync(superuser, FarmC, "Example: Farm C", OwnerC, AccountC, Now.AddDays(-20));
        await SeedMembershipAsync(superuser, FarmC, OwnerC, AccountC, "PrimaryOwner");
        // A's owner joined with a pilot code; C's owner never did (C is not a pilot farm).
        await ExecAsync(superuser, """
            INSERT INTO public.pilot_codes (id, code_hash, batch_label, created_at_utc, status, redeemed_by_user_id, redeemed_at_utc)
            VALUES (@id, @hash, 'pilot-2026-12-01', @created, 1, @user, @redeemed);
            """,
            ("id", Id("c0de")), ("hash", new string('a', 64)), ("created", Now.AddDays(-21)), ("user", OwnerA), ("redeemed", Now.AddDays(-19)));
    }

    [SkippableFact]
    public async Task App_role_cannot_update_or_delete()
    {
        await GuardAsync();

        var id = Id("b001");
        await using var app = new NpgsqlConnection(AppConn);
        await app.OpenAsync();
        await ExecAsync(app, """
            INSERT INTO ssf.pilot_farm_profiles (id, farm_id, recorded_on, farmer_said_yes, main_crop_and_stage, why_they_tried_it,
                                                 entered_by_user_id, entered_at_utc)
            VALUES (@id, @farm, DATE '2026-12-13', true, 'Example: grapes', 'Example: his brother uses it.', @staff, @now);
            """,
            ("id", id), ("farm", FarmA), ("staff", Staff), ("now", Now));
        (await ScalarAsync(app, "SELECT count(*) FROM ssf.pilot_farm_profiles WHERE id = @id", ("id", id)))
            .Should().Be(1, "the app role reads and adds");

        foreach (var sql in new[]
                 {
                     "UPDATE ssf.pilot_farm_profiles SET main_crop_and_stage = 'Example: onion' WHERE id = @id",
                     "UPDATE ssf.pilot_farm_profiles SET why_they_tried_it = NULL, answers_erased_at_utc = NOW() WHERE id = @id",
                     "DELETE FROM ssf.pilot_farm_profiles WHERE id = @id",
                     "TRUNCATE ssf.pilot_farm_profiles",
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
                    "SELECT CASE WHEN has_table_privilege('agrisync_app', 'ssf.pilot_farm_profiles', @p) THEN 1 ELSE 0 END",
                    ("p", privilege)))
                .Should().Be(held ? 1 : 0, $"agrisync_app {(held ? "holds" : "never holds")} {privilege}");
        }

        (await ScalarAsSuperuserAsync(
                "SELECT count(*) FROM ssf.pilot_farm_profiles WHERE id = @id AND main_crop_and_stage = 'Example: grapes' "
                + "AND why_they_tried_it = 'Example: his brother uses it.' AND answers_erased_at_utc IS NULL",
                ("id", id)))
            .Should().Be(1, "the row is exactly as it was added");
        (await ScalarAsSuperuserAsync(
                "SELECT CASE WHEN c.relrowsecurity THEN 1 ELSE 0 END FROM pg_class c WHERE c.oid = 'ssf.pilot_farm_profiles'::regclass"))
            .Should().Be(0, "a staff record about farms, read by farm id on staff routes: no row-level security (RlsExemptionAllowlistTests)");

        // Down() refuses while a row exists, and changes nothing.
        var down = await Assert.ThrowsAsync<PostgresException>(() => ExecAsSuperuserAsync(AddPilotFarmProfiles.DownGuardSql));
        down.MessageText.Should().Contain("ssf.pilot_farm_profiles still holds rows");
        (await ScalarAsSuperuserAsync("SELECT count(*) FROM ssf.pilot_farm_profiles")).Should().Be(1);
    }

    [SkippableFact]
    public async Task The_database_refuses_answers_without_a_yes_and_keeps_each_farms_history_one_line()
    {
        await GuardAsync();

        await using var app = new NpgsqlConnection(AppConn);
        await app.OpenAsync();
        const string Insert = """
            INSERT INTO ssf.pilot_farm_profiles (id, farm_id, recorded_on, farmer_said_yes, phone_comfort, answers_erased_at_utc,
                                                 entered_by_user_id, entered_at_utc, replaces_profile_id)
            VALUES (@id, @farm, DATE '2026-12-13', @yes, @answer, @erased, @staff, NOW(), @replaces);
            """;

        async Task<string> Refused(Guid id, Guid farm, bool yes, string? answer, DateTime? erased, Guid? replaces)
        {
            var ex = await Assert.ThrowsAsync<PostgresException>(() => ExecAsync(app, Insert, ("id", id), ("farm", farm), ("yes", yes),
                ("answer", answer), ("erased", erased), ("staff", Staff), ("replaces", replaces)));
            return ex.ConstraintName ?? ex.SqlState;
        }

        (await Refused(Id("b101"), FarmA, false, "Example: calls only", null, null))
            .Should().Be("ck_pilot_farm_profiles_no_answers_without_yes", "no answer is stored without the farmer's yes");
        (await Refused(Id("b102"), FarmA, true, "Example: calls only", Now, null))
            .Should().Be("ck_pilot_farm_profiles_erased_means_empty", "an erased row holds no answer");
        (await Refused(Id("b103"), FarmA, true, "Example: calls only", null, Id("b103"))).Should().Be("ck_pilot_farm_profiles_not_self");

        var first = Id("b104");
        await ExecAsync(app, Insert, ("id", first), ("farm", FarmA), ("yes", false), ("answer", null), ("erased", null), ("staff", Staff),
            ("replaces", null));
        (await Refused(Id("b105"), FarmA, true, "Example: calls only", null, null))
            .Should().Be("ux_pilot_farm_profiles_farm_first_row", "one first profile per farm: a second one is a correction");
        await ExecAsync(app, Insert, ("id", Id("b106")), ("farm", FarmA), ("yes", true), ("answer", "Example: calls only"), ("erased", null),
            ("staff", Staff), ("replaces", first));
        (await Refused(Id("b107"), FarmA, true, "Example: texts too", null, first))
            .Should().Be("ux_pilot_farm_profiles_replaces", "one correction per row");
        (await Refused(Id("b108"), FarmA, true, "Example: texts too", null, Id("bfff"))).Should().Be("fk_pilot_farm_profiles_replaces");
    }

    [SkippableFact]
    public async Task A_correction_through_the_handler_keeps_the_old_row_and_only_a_pilot_farm_is_taken()
    {
        await GuardAsync();

        var provider = BuildProvider(new[] { TestAccount });
        var auditBefore = await AllCrossFarmAuditRowsAsync();
        await using (var scope = AdminScope(provider))
        {
            var store = scope.ServiceProvider.GetRequiredService<IPilotFarmProfileStore>();
            var handler = new AddPilotFarmProfileHandler(
                store, scope.ServiceProvider.GetRequiredService<IPilotRowsReader>(), scope.ServiceProvider.GetRequiredService<PilotExclusions>(),
                new FixedClock());

            var first = await handler.HandleAsync(Command(FarmA, "Example: 40 to 50", null));
            first.IsSuccess.Should().BeTrue(first.IsSuccess ? "" : first.Error.Code);

            var correction = await handler.HandleAsync(Command(FarmA, "Example: 50 to 60", first.Value!.ProfileId));
            correction.IsSuccess.Should().BeTrue(correction.IsSuccess ? "" : correction.Error.Code);

            (await handler.HandleAsync(Command(FarmA, "Example: 60 to 70", first.Value.ProfileId)))
                .Error.Code.Should().Be(AddPilotFarmProfileHandler.ProfileAlreadyCorrected);
            (await handler.HandleAsync(Command(FarmA, "Example: 60 to 70", null)))
                .Error.Code.Should().Be(AddPilotFarmProfileHandler.ProfileAlreadyRecorded);
            (await handler.HandleAsync(Command(FarmC, "Example: 30 to 40", null)))
                .Error.Code.Should().Be(AddPilotFarmProfileHandler.FarmNotPilot, "farm C's owner never joined with a pilot code");

            var rows = await store.ListForFarmsAsync([FarmA, FarmC], default);
            rows.Should().HaveCount(2, "a correction is a new row; nothing is changed; nothing was added for C");
            rows.Single(r => r.Id == first.Value.ProfileId).AgeGroup.Should().Be("Example: 40 to 50", "the old row stays as it was");
            PilotFarmProfile.Current(rows, Now.AddMinutes(1)).Should().ContainSingle().Which.AgeGroup.Should().Be("Example: 50 to 60");
            (await store.ListForFarmsAsync([FarmC], default)).Should().BeEmpty("a farm's list never carries another farm's rows");
        }

        (await AllCrossFarmAuditRowsAsync()).Should().Be(auditBefore + 3,
            "each entry that reached the pilot check made one audited one-farm open (A twice, C once); the refusals on the team's own list made none");
    }

    private static AddPilotFarmProfileCommand Command(Guid farm, string ageGroup, Guid? replaces) =>
        new(Staff, farm, new DateOnly(2026, 12, 13), true,
            PilotFarmProfileAnswers.None with { AgeGroup = ageGroup, WhyTheyTriedIt = "Example: his neighbour showed him." }, replaces);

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
    private static Guid Id(string tail) => Guid.Parse($"7e17a000-0000-4000-8000-{tail.PadLeft(12, '0')}");

    private sealed class FixedClock : IClock
    {
        public DateTime UtcNow => Now;
    }
}
