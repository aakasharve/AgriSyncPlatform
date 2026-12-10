// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (pilot APK day, lane A1)
using System;
using System.Threading.Tasks;
using FluentAssertions;
using Npgsql;
using ShramSafal.Sync.IntegrationTests.Labour;
using Xunit;

namespace ShramSafal.Sync.IntegrationTests.Pilot;

/// <summary>
/// One migrated scratch database for the pilot-code proofs, built with the production 4-phase migration chain and connected to as the
/// non-superuser, non-BYPASSRLS <c>agrisync_app</c> (E3). It never opens a database it did not create: point it at a THROWAWAY server with
/// <c>REQUIRES_POSTGRES_ROOT_CONN</c>.
///
/// <para><b>Why the grant is read before the harness's broad grant.</b> <see cref="PurveshDemoReseedHarness.GrantAppRoleAsync"/> hands the app
/// role SELECT, INSERT, UPDATE and DELETE on every table of <c>public</c> (the schemas outside the migration chain are provisioned that
/// way in tests). That would mask what the <c>AddPilotCodes</c> migration itself granted. So the privileges on <c>public.pilot_codes</c> are
/// read straight after the migrations, and after the broad grant the table is put back to exactly those privileges (and no others): the
/// behavioural proofs then run against the posture the migration left, not the harness's.</para>
/// </summary>
public sealed class PilotCodesDatabase : IAsyncLifetime
{
    public string MaintenanceConn { get; private set; } = string.Empty;
    public string Name { get; private set; } = string.Empty;
    public string SuperuserConn { get; private set; } = string.Empty;
    public string AppConn { get; private set; } = string.Empty;

    /// <summary>What the migration alone granted <c>agrisync_app</c> on <c>public.pilot_codes</c>.</summary>
    public (bool Select, bool Insert, bool Update, bool Delete, bool Truncate, bool References, bool Trigger) MigrationGrant { get; private set; }

    public async Task InitializeAsync()
    {
        MaintenanceConn = await PurveshDemoReseedHarness.MaintenanceConnectionAsync();
        Name = PurveshDemoReseedHarness.NewDatabaseName("pilotcodes");
        await PurveshDemoReseedHarness.CreateDatabaseAsync(MaintenanceConn, Name);
        SuperuserConn = PurveshDemoReseedHarness.SuperuserConnFor(MaintenanceConn, Name);
        AppConn = PurveshDemoReseedHarness.AppConnFor(SuperuserConn);

        // Production's order: the role exists BEFORE the User migrations run (it is made once, by the ssf BootstrapDbRoles migration, on the first
        // deploy). On a fresh scratch cluster the harness chain would create it only AFTER the User migrations, and the AddPilotCodes grant block
        // (role-guarded) would then silently do nothing. Make the role first, the way BootstrapDbRoles does (same race-safe shape, same password
        // as the other suites' fallback), so the grants read below are the ones the migration itself gave.
        await PurveshDemoReseedHarness.ExecAsync(SuperuserConn, $"""
            DO $$
            BEGIN
                BEGIN
                    CREATE ROLE {TestRoleCredentials.AppRoleUser} LOGIN PASSWORD '{TestRoleCredentials.AppRolePassword}';
                EXCEPTION WHEN duplicate_object OR unique_violation THEN
                    NULL;
                END;
            END $$;
            """);

        await PurveshDemoReseedHarness.MigrateLikeProductionAsync(SuperuserConn);

        MigrationGrant = (
            await PrivAsync("SELECT"), await PrivAsync("INSERT"), await PrivAsync("UPDATE"), await PrivAsync("DELETE"),
            await PrivAsync("TRUNCATE"), await PrivAsync("REFERENCES"), await PrivAsync("TRIGGER"));

        await PurveshDemoReseedHarness.GrantAppRoleAsync(SuperuserConn);

        // Back to the migration's own posture on the one table under test.
        await PurveshDemoReseedHarness.ExecAsync(SuperuserConn, "REVOKE ALL ON public.pilot_codes FROM agrisync_app;");
        if (MigrationGrant.Select) await PurveshDemoReseedHarness.ExecAsync(SuperuserConn, "GRANT SELECT ON public.pilot_codes TO agrisync_app;");
        if (MigrationGrant.Insert) await PurveshDemoReseedHarness.ExecAsync(SuperuserConn, "GRANT INSERT ON public.pilot_codes TO agrisync_app;");
        if (MigrationGrant.Update) await PurveshDemoReseedHarness.ExecAsync(SuperuserConn, "GRANT UPDATE ON public.pilot_codes TO agrisync_app;");
        if (MigrationGrant.Delete) await PurveshDemoReseedHarness.ExecAsync(SuperuserConn, "GRANT DELETE ON public.pilot_codes TO agrisync_app;");
        if (MigrationGrant.Truncate) await PurveshDemoReseedHarness.ExecAsync(SuperuserConn, "GRANT TRUNCATE ON public.pilot_codes TO agrisync_app;");
    }

    public async Task DisposeAsync()
    {
        NpgsqlConnection.ClearAllPools();
        await PurveshDemoReseedHarness.DropDatabaseAsync(MaintenanceConn, Name);
    }

    public async Task AssertAppRoleIsNotVacuousAsync()
    {
        (await PurveshDemoReseedHarness.CanBypassRlsAsync(AppConn)).Should().BeFalse(
            "doctrine E3 - a proof run as a superuser or BYPASSRLS role proves nothing");
    }

    private async Task<bool> PrivAsync(string privilege) =>
        (bool)(await PurveshDemoReseedHarness.ScalarAsync(SuperuserConn,
            $"SELECT has_table_privilege('agrisync_app', 'public.pilot_codes', '{privilege}')"))!;

    public Task ExecAsync(string sql, params (string Name, object Value)[] args) =>
        PurveshDemoReseedHarness.ExecAsync(SuperuserConn, sql, args);

    public Task<long> CountAsync(string sql, params (string Name, object Value)[] args) =>
        PurveshDemoReseedHarness.CountAsync(SuperuserConn, sql, args);

    public Task<object?> ScalarAsync(string sql, params (string Name, object Value)[] args) =>
        PurveshDemoReseedHarness.ScalarAsync(SuperuserConn, sql, args);
}
