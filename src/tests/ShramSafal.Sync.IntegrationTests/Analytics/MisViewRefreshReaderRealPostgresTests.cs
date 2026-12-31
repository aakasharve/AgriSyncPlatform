// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2, frozen 11 Dec 2026; Task T9b)
using System;
using System.Linq;
using System.Threading.Tasks;
using AgriSync.BuildingBlocks.Analytics;
using FluentAssertions;
using Npgsql;
using ShramSafal.Application.UseCases.Admin.GetCompanyMis;
using ShramSafal.Infrastructure.Persistence.Repositories;
using Xunit;

namespace ShramSafal.Sync.IntegrationTests.Analytics;

/// <summary>
/// The control room reads <c>mis.view_refreshes</c> as <c>agrisync_app</c> holding ONLY what the migration chain grants
/// it (migration <c>AddMisViewRefreshFunction</c>: SELECT on the log). Not on <see cref="AdminCountingRealPostgresHarness"/>:
/// its blanket SELECT on schema <c>mis</c> would hide a grant the migration forgot. The log rows are written by the owner,
/// as only the owner function may. A refresh that failed after a good one leaves the good one's time.
/// </summary>
[Trait("Category", "RequiresPostgres")]
public sealed class MisViewRefreshReaderRealPostgresTests : IAsyncLifetime
{
    private string _adminConn = string.Empty;
    private string _scratchDbName = string.Empty;
    private string _scratchConn = string.Empty;
    private string _appConn = string.Empty;

    public async Task InitializeAsync()
    {
        _adminConn = await RequiresPostgresConnection.ResolveReachableConnectionOrThrowAsync();
        _scratchDbName = $"ssf_t9b_fresh_{Guid.NewGuid():N}";
        await using var admin = new NpgsqlConnection(_adminConn);
        await admin.OpenAsync();
        await using (var create = admin.CreateCommand())
        {
            create.CommandText = $"CREATE DATABASE \"{_scratchDbName}\"";
            await create.ExecuteNonQueryAsync();
        }

        _scratchConn = new NpgsqlConnectionStringBuilder(_adminConn) { Database = _scratchDbName }.ConnectionString;
        _appConn = new NpgsqlConnectionStringBuilder(_adminConn)
        {
            Database = _scratchDbName,
            Username = TestRoleCredentials.AppRoleUser,
            Password = TestRoleCredentials.AppRolePassword,
        }.ConnectionString;
    }

    public async Task DisposeAsync()
    {
        if (string.IsNullOrEmpty(_scratchDbName) || string.IsNullOrEmpty(_adminConn))
        {
            return;
        }

        try
        {
            NpgsqlConnection.ClearAllPools();
            await using var admin = new NpgsqlConnection(_adminConn);
            await admin.OpenAsync();
            await using (var terminate = admin.CreateCommand())
            {
                terminate.CommandText =
                    "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = @db AND pid <> pg_backend_pid()";
                terminate.Parameters.AddWithValue("db", _scratchDbName);
                await terminate.ExecuteNonQueryAsync();
            }

            await using var drop = admin.CreateCommand();
            drop.CommandText = $"DROP DATABASE IF EXISTS \"{_scratchDbName}\"";
            await drop.ExecuteNonQueryAsync();
        }
        catch
        {
            // Best-effort teardown; a leaked scratch database is harmless.
        }
    }

    [Fact]
    public async Task App_role_reads_view_refreshes()
    {
        await IntegrationMigrationChain.ApplyAsync(_scratchConn);

        await using (var app = new NpgsqlConnection(_appConn))
        {
            await app.OpenAsync();
            await using var who = app.CreateCommand();
            who.CommandText = "SELECT rolsuper OR rolbypassrls FROM pg_roles WHERE rolname = current_user";
            ((bool)(await who.ExecuteScalarAsync())!).Should().BeFalse("E3: a superuser app role would make the read vacuous");
        }

        var now = DateTime.UtcNow;
        await using (var owner = new NpgsqlConnection(_scratchConn))
        {
            await owner.OpenAsync();
            await using var seed = owner.CreateCommand();
            seed.CommandText = """
                INSERT INTO mis.view_refreshes (run_id, view_name, refreshed_at_utc, ok, elapsed_ms, error_text) VALUES
                    (gen_random_uuid(), 'mis.wvfd_weekly',    @good,   true,  12, NULL),
                    (gen_random_uuid(), 'mis.wvfd_weekly',    @failed, false, 3,  'boom'),
                    (gen_random_uuid(), 'mis.wvfd_weekly',    @older,  true,  10, NULL),
                    (gen_random_uuid(), 'mis.log_verify_lag', @failed, false, 3,  'boom')
                """;
            seed.Parameters.AddWithValue("good", now.AddMinutes(-30));
            seed.Parameters.AddWithValue("failed", now.AddMinutes(-5));
            seed.Parameters.AddWithValue("older", now.AddMinutes(-90));
            await seed.ExecuteNonQueryAsync();
        }

        await using var analytics = new AnalyticsDbContext(IntegrationMigrationChain.AnalyticsOptions(_appConn));
        var rows = await new MisViewRefreshReader(analytics).ReadAsync(["mis.wvfd_weekly", "mis.log_verify_lag", "mis.correction_rate"]);

        rows.Should().HaveCount(3, "per view its latest good refresh and its latest refresh; a view never logged gives none");
        rows.Where(r => r.ViewName == "mis.wvfd_weekly").Select(r => r.Ok).Should().BeEquivalentTo(new[] { true, false });
        rows.Single(r => r.ViewName == "mis.wvfd_weekly" && r.Ok).RefreshedAtUtc
            .Should().BeCloseTo(now.AddMinutes(-30), TimeSpan.FromMilliseconds(1));

        var wvfd = CompanyMisFreshness.Of(["mis.wvfd_weekly"], rows, now, TimeSpan.FromMinutes(60));
        wvfd.Stale.Should().BeFalse();
        wvfd.Line.Should().StartWith("as of ", "the failed refresh 5 minutes ago keeps the good one's time");
        CompanyMisFreshness.Of(["mis.log_verify_lag"], rows, now, TimeSpan.FromMinutes(60)).Line
            .Should().Be("Not up to date: never refreshed");
        CompanyMisFreshness.Of(["mis.correction_rate"], rows, now, TimeSpan.FromMinutes(60)).Line
            .Should().Be("Not up to date: never refreshed");
    }
}
