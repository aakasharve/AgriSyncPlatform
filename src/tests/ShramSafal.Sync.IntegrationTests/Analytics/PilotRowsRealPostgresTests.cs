// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan 2026-12-10, Task T1 with T2's exclusions)
using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using AgriSync.BuildingBlocks.Results;
using FluentAssertions;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;
using ShramSafal.Application.Ports;
using ShramSafal.Application.UseCases.Admin.GetCompanyMis;
using ShramSafal.Application.UseCases.Admin.GetPilotOverview;
using Xunit;

namespace ShramSafal.Sync.IntegrationTests.Analytics;

/// <summary>
/// The pilot cohort counted from real rows. <c>public.pilot_codes</c> is read on the analytics connection as
/// <c>agrisync_app</c> (as <c>public.users</c> is for the admin lists); farm keys are listed once through the audited
/// cross-farm factory; each farm's own row and its seats are read as <c>agrisync_app</c>, one farm at a time, through
/// the tenant policies. Exclusions come from configuration exactly as the server reads them
/// (<c>CompanyMis:ExcludedUserIds</c>, <c>Pilot:NonPilotBatchLabels</c>).
///
/// <para>Seeded (made-up GUIDs, fake names):</para>
/// <list type="bullet">
/// <item>P1: owner O1 (code, 9 Dec) and second owner O2 (code, 8 Dec), created 1 Dec: one farm, starts 8 Dec.</item>
/// <item>P2: owner O1 again, created 11 Dec, after O1's code: starts 11 Dec.</item>
/// <item>W: owner X (no code), a worker and a mukadam who each redeemed a code: not a pilot farm.</item>
/// <item>T: owned by a listed test account that redeemed a code: left out. B: owner redeemed a team-batch code: left
/// out.</item>
/// <item>N: no code anywhere. Codes: two issued and one revoked in the pilot batch, one revoked in the team batch.</item>
/// </list>
/// </summary>
[Trait("Category", "RequiresPostgres")]
public sealed class PilotRowsRealPostgresTests(Xunit.Abstractions.ITestOutputHelper output)
    : AdminCountingRealPostgresHarness(output)
{
    private const string PilotBatch = "pilot-2026-12-08";
    private const string TeamBatch = "team-2026-12-08";

    private static readonly Guid Admin = G("ad71");

    private static readonly Guid O1 = G("7101");
    private static readonly Guid O2 = G("7102");
    private static readonly Guid X = G("7103");
    private static readonly Guid Worker = G("7104");
    private static readonly Guid Mukadam = G("7105");
    private static readonly Guid TestAccount = G("7199");
    private static readonly Guid TeamPhone = G("7108");
    private static readonly Guid Nobody = G("7109");

    private static readonly Guid P1 = G("f71a");
    private static readonly Guid P2 = G("f71b");
    private static readonly Guid W = G("f71c");
    private static readonly Guid T = G("f71d");
    private static readonly Guid B = G("f71e");
    private static readonly Guid N = G("f71f");

    protected override string ScratchPrefix => "ssf_t1_pilot";

    protected override async Task SeedAsync(NpgsqlConnection db)
    {
        await SeedFarmAsync(db, P1, "Fake Pilot Farm One", O1, Account(P1), Ist(12, 1));
        await SeedMembershipAsync(db, P1, O1, Account(P1), "PrimaryOwner");
        await SeedMembershipAsync(db, P1, O2, Account(P1), "SecondaryOwner");

        await SeedFarmAsync(db, P2, "Fake Pilot Farm Two", O1, Account(P2), Ist(12, 11, 9));
        await SeedMembershipAsync(db, P2, O1, Account(P2), "PrimaryOwner");

        await SeedFarmAsync(db, W, "Fake Farm With Workers", X, Account(W), Ist(12, 1));
        await SeedMembershipAsync(db, W, X, Account(W), "PrimaryOwner");
        await SeedMembershipAsync(db, W, Worker, Account(W), "Worker");
        await SeedMembershipAsync(db, W, Mukadam, Account(W), "Mukadam");

        await SeedFarmAsync(db, T, "Fake Test Account Farm", TestAccount, Account(T), Ist(12, 1));
        await SeedMembershipAsync(db, T, TestAccount, Account(T), "PrimaryOwner");

        await SeedFarmAsync(db, B, "Fake Team Batch Farm", TeamPhone, Account(B), Ist(12, 1));
        await SeedMembershipAsync(db, B, TeamPhone, Account(B), "PrimaryOwner");

        await SeedFarmAsync(db, N, "Fake Farm Without Code", Nobody, Account(N), Ist(12, 1));
        await SeedMembershipAsync(db, N, Nobody, Account(N), "PrimaryOwner");

        await SeedCodeAsync(db, PilotBatch, 1, O1, Ist(12, 9, 10));
        await SeedCodeAsync(db, PilotBatch, 1, O2, Ist(12, 8, 20));
        await SeedCodeAsync(db, PilotBatch, 1, Worker, Ist(12, 9, 11));
        await SeedCodeAsync(db, PilotBatch, 1, Mukadam, Ist(12, 9, 12));
        await SeedCodeAsync(db, PilotBatch, 1, TestAccount, Ist(12, 9, 13));
        await SeedCodeAsync(db, TeamBatch, 1, TeamPhone, Ist(12, 9, 14));
        await SeedCodeAsync(db, PilotBatch, 0, null, null);
        await SeedCodeAsync(db, PilotBatch, 0, null, null);
        await SeedCodeAsync(db, PilotBatch, 2, null, null);
        await SeedCodeAsync(db, TeamBatch, 2, null, null);
    }

    [SkippableFact]
    public async Task Reads_redemptions_as_app_role()
    {
        await GuardAsync();

        var result = await CohortAsync(BuildProvider(new[] { TestAccount }, nonPilotBatchLabels: new[] { TeamBatch }));
        Evidence(result);

        result.NotMeasuredReason.Should().BeNull();
        result.Farms.Should().Equal(
            new PilotFarm(P1, O1, Account(P1), new DateOnly(2026, 12, 8)),
            new PilotFarm(P2, O1, Account(P2), new DateOnly(2026, 12, 11)));
        result.ExcludedFarms.Should().Be(2, "the test account's farm and the team batch's farm");
        result.RevokedCodes.Should().Be(1, "the revoked pilot code; the revoked team code is left out");
        (await CrossFarmAuditRowsAsync(Admin)).Should().Be(1, "farm keys are listed through one audited open");
    }

    [SkippableFact]
    public async Task Empty_list_fails_closed_and_reads_nothing()
    {
        await GuardAsync();

        var result = await CohortAsync(BuildProvider(None, nonPilotBatchLabels: new[] { TeamBatch }));
        Evidence(result);

        result.NotMeasuredReason.Should().Be("no_test_accounts_listed");
        result.Farms.Should().BeNull();
        result.ExcludedFarms.Should().BeNull();
        result.RevokedCodes.Should().BeNull();
        (await AllCrossFarmAuditRowsAsync()).Should().Be(0, "no cross-farm read is opened");
    }

    [SkippableFact]
    public async Task No_redeemed_code_opens_no_cross_farm_read()
    {
        await GuardAsync();
        await ExecAsSuperuserAsync("DELETE FROM public.pilot_codes WHERE status = 1");

        var result = await CohortAsync(BuildProvider(new[] { TestAccount }, nonPilotBatchLabels: new[] { TeamBatch }));
        Evidence(result);

        result.NotMeasuredReason.Should().BeNull();
        result.Farms.Should().BeEmpty();
        result.ExcludedFarms.Should().Be(0);
        result.RevokedCodes.Should().Be(1);
        (await AllCrossFarmAuditRowsAsync()).Should().Be(0, "with no redeemed code no farm can be a pilot farm");
    }

    /// <summary>
    /// The pattern of <c>CompanyMisRealPostgresTests.Per_farm_rows_are_never_read_through_the_admin_context</c>:
    /// <c>ShramSafalDb_Migration</c> is a login that reads past row-level security but may only list the two farm-key
    /// columns and write the audit row. A seat, farm owner or farm date read through the admin context would be
    /// refused (42501) and the load would throw; the cohort must still come back, read as agrisync_app.
    /// </summary>
    [SkippableFact]
    public async Task Seats_are_never_read_through_the_admin_context()
    {
        await GuardAsync();

        var role = $"t1_lister_{Guid.NewGuid():N}"[..24];
        var listerConn = new NpgsqlConnectionStringBuilder(SuperuserConn) { Username = role, Password = "x" }.ConnectionString;
        await ExecAsSuperuserAsync($"""
            CREATE ROLE {role} LOGIN PASSWORD 'x' BYPASSRLS NOSUPERUSER NOCREATEDB NOCREATEROLE;
            GRANT CONNECT ON DATABASE "{ScratchDbName}" TO {role};
            GRANT USAGE ON SCHEMA ssf TO {role};
            GRANT SELECT ("Id", owner_account_id) ON ssf.farms TO {role};
            GRANT INSERT ON ssf.audit_events TO {role};
            """);
        try
        {
            await using (var lister = new NpgsqlConnection(listerConn))
            {
                await lister.OpenAsync();
                foreach (var sql in new[]
                         {
                             "SELECT count(*) FROM ssf.farm_memberships",
                             "SELECT max(created_at_utc) FROM ssf.farms",
                             "SELECT count(owner_user_id) FROM ssf.farms",
                         })
                {
                    await using var cmd = lister.CreateCommand();
                    cmd.CommandText = sql;
                    var refused = async () => await cmd.ExecuteScalarAsync();
                    (await refused.Should().ThrowAsync<PostgresException>(sql)).Which.SqlState.Should().Be("42501", sql);
                }
            }

            var result = await CohortAsync(BuildProvider(
                new[] { TestAccount }, migrationConn: listerConn, nonPilotBatchLabels: new[] { TeamBatch }));
            Evidence(result);

            result.Farms!.Select(f => f.FarmId).Should().Equal(P1, P2);
            result.ExcludedFarms.Should().Be(2);
            (await CrossFarmAuditRowsAsync(Admin)).Should().Be(1, "the audit row is written through the login");
        }
        finally
        {
            NpgsqlConnection.ClearAllPools();
            await ExecAsSuperuserAsync(
                $"SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE usename = '{role}'; DROP OWNED BY {role};");
            await using var admin = new NpgsqlConnection(AdminConn);
            await admin.OpenAsync();
            await ExecAsync(admin, $"REVOKE ALL ON DATABASE \"{ScratchDbName}\" FROM {role}; DROP ROLE {role};");
        }
    }

    private static async Task<PilotCohortResult> CohortAsync(ServiceProvider provider)
    {
        await using var scope = AdminScope(provider);
        var sp = scope.ServiceProvider;
        var handler = new GetPilotCohortHandler(sp.GetRequiredService<IPilotRowsReader>(), sp.GetRequiredService<PilotExclusions>());

        var result = await handler.HandleAsync(new GetPilotCohortQuery(Admin, IsPlatformSeat: true));

        result.IsSuccess.Should().BeTrue(result.IsSuccess ? string.Empty : result.Error.Description);
        result.Value.Should().NotBeNull();
        return result.Value!;
    }

    private void Evidence(PilotCohortResult result) =>
        Output.WriteLine(
            $"[EVIDENCE] reason={result.NotMeasuredReason ?? "null"} farms="
            + (result.Farms is null ? "null" : string.Join(",", result.Farms.Select(f => $"{f.FarmId:N}@{f.StartDay:yyyy-MM-dd}")))
            + $" excluded={result.ExcludedFarms?.ToString() ?? "null"} revoked={result.RevokedCodes?.ToString() ?? "null"}");

    private static Guid Account(Guid farm) => G("acc" + farm.ToString("N")[^4..]);

    /// <summary>One <c>public.pilot_codes</c> row; the hash is random hex, never a real code's.</summary>
    private static Task SeedCodeAsync(NpgsqlConnection db, string batch, short status, Guid? user, DateTime? redeemedAtUtc) =>
        ExecAsync(db, """
            INSERT INTO public.pilot_codes (id, code_hash, batch_label, created_at_utc, status, redeemed_by_user_id, redeemed_at_utc)
            VALUES (@id, @hash, @batch, @created, @status, @user, @redeemed);
            """,
            ("id", Guid.NewGuid()), ("hash", Guid.NewGuid().ToString("N") + Guid.NewGuid().ToString("N")),
            ("batch", batch), ("created", Ist(12, 8, 8)), ("status", status), ("user", user), ("redeemed", redeemedAtUtc));
}
