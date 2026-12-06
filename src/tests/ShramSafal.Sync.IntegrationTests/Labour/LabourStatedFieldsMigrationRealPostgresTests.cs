// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (test app register S6, audit 29 Nov findings D6 and D7; doctrine E3, E5, E8, P11)
//
// Migration 20261206042119_AddLabourAssignmentStatedFields adds five NULLABLE columns to ssf.labour_assignments (source_text, provenance_verified,
// gender, rate, rate_basis). Up() is additive (no default, no backfill, no constraint, no index, no policy change); every row written before it reads
// NULL in all five. Down() drops only those five and REFUSES - changing nothing - while any row states any one of them, because dropping the columns
// would destroy his phrase, a provenance mark nobody can recompute and a rate nobody wrote down twice, with no backup anywhere in this system.
// NOT RUN by the S6 builder: written for the CTO's database gate.
using System;
using System.Threading.Tasks;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using Npgsql;
using ShramSafal.Infrastructure.Persistence;
using ShramSafal.Sync.IntegrationTests.Memberships;
using Xunit;
using Xunit.Abstractions;

namespace ShramSafal.Sync.IntegrationTests.Labour;

[Trait("Category", "RequiresPostgres")]
public sealed class LabourStatedFieldsMigrationRealPostgresTests(ITestOutputHelper output) : RoleScopedFarm(output)
{
    private const string MigrationBefore = "20261206011602_AddFarmPacketPhotoAskSwitch";

    [Fact]
    public async Task Up_leaves_every_existing_row_reading_null_in_all_five_and_Down_drops_only_the_five_columns()
    {
        await AssertAppRoleIsNotVacuousAsync();
        (await ScalarAsync("SELECT count(*)::text FROM ssf.labour_assignments")).Should().NotBe("0", "the seeded farm holds labour rows to protect");
        var rows = await FingerprintAsync();
        var policies = await PoliciesAsync();

        (await ColumnsAsync()).Should().Be("5");
        (await StatedAsync()).Should().Be("0", "nobody's phrase, mark, gender word or rate was ever stored, so every earlier row reads NULL (P4)");

        await MigrateShramSafalToAsync(MigrationBefore);

        (await ColumnsAsync()).Should().Be("0");
        (await FingerprintAsync()).Should().Be(rows, "no labour row is rewritten or removed (E5)");
        (await PoliciesAsync()).Should().Be(policies, "no policy or grant changes");

        await MigrateShramSafalToAsync(null);

        (await ColumnsAsync()).Should().Be("5");
        (await StatedAsync()).Should().Be("0");
        (await FingerprintAsync()).Should().Be(rows);
    }

    [Theory]
    [InlineData("source_text = 'चार बायका'")]
    [InlineData("provenance_verified = FALSE")] // a failed check is a stated fact, not "nothing"
    [InlineData("gender = 'female'")]
    [InlineData("rate = 5")]
    [InlineData("rate_basis = 'per_acre'")]
    public async Task Down_refuses_and_changes_nothing_while_any_row_states_any_one_of_the_five(string assignment)
    {
        await AssertAppRoleIsNotVacuousAsync();
        await ExecAsync($"UPDATE ssf.labour_assignments SET {assignment} WHERE \"Id\" = '{OwnerCrew}'");
        var before = await FingerprintAsync();

        var down = async () => await MigrateShramSafalToAsync(MigrationBefore);

        (await down.Should().ThrowAsync<PostgresException>()).Which.MessageText.Should()
            .StartWith("Down refused: 1 ssf.labour_assignments row(s) hold his phrase, a provenance mark, a gender word or a rate")
            .And.EndWith("Nothing changed.");
        (await ColumnsAsync()).Should().Be("5", "the refusal rolled the whole step back: no column was dropped");
        (await StatedAsync()).Should().Be("1");
        (await FingerprintAsync()).Should().Be(before);

        // Once what he stated is decided about (a founder decision), the rollback is genuinely lossless.
        await ExecAsync("UPDATE ssf.labour_assignments SET source_text = NULL, provenance_verified = NULL, gender = NULL, rate = NULL, rate_basis = NULL");
        await MigrateShramSafalToAsync(MigrationBefore);
        (await ColumnsAsync()).Should().Be("0");
        await MigrateShramSafalToAsync(null);
        (await ColumnsAsync()).Should().Be("5");
    }

    private Task<string> ColumnsAsync() => ScalarAsync(
        """
        SELECT count(*)::text FROM information_schema.columns
        WHERE table_schema = 'ssf' AND table_name = 'labour_assignments'
          AND column_name IN ('source_text', 'provenance_verified', 'gender', 'rate', 'rate_basis')
        """);

    private Task<string> StatedAsync() => ScalarAsync(
        """
        SELECT count(*)::text FROM ssf.labour_assignments
        WHERE source_text IS NOT NULL OR provenance_verified IS NOT NULL OR gender IS NOT NULL OR rate IS NOT NULL OR rate_basis IS NOT NULL
        """);

    private Task<string> PoliciesAsync() => ScalarAsync(
        "SELECT count(*)::text FROM pg_policies WHERE schemaname = 'ssf' AND tablename = 'labour_assignments'");

    private Task<string> FingerprintAsync() => ScalarAsync(
        """
        SELECT count(*)::text || ':' || md5(coalesce(string_agg(
            "Id"::text || coalesce(worker_count::text, '') || coalesce(wage_per_person::text, '') || coalesce(total_cost::text, '') || worker_names_json::text,
            ',' ORDER BY "Id"), ''))
        FROM ssf.labour_assignments
        """);

    private async Task<string> ScalarAsync(string sql)
    {
        await using var db = new NpgsqlConnection(SuperuserConn);
        await db.OpenAsync();
        await using var cmd = new NpgsqlCommand(sql, db);
        return Convert.ToString(await cmd.ExecuteScalarAsync()) ?? string.Empty;
    }

    private async Task ExecAsync(string sql)
    {
        await using var db = new NpgsqlConnection(SuperuserConn);
        await db.OpenAsync();
        await using var cmd = new NpgsqlCommand(sql, db);
        await cmd.ExecuteNonQueryAsync();
    }

    private static ShramSafalDbContext Db(string connection) =>
        new(new DbContextOptionsBuilder<ShramSafalDbContext>().UseNpgsql(connection).Options);

    private async Task MigrateShramSafalToAsync(string? target)
    {
        await using var db = Db(SuperuserConn);
        if (target is null)
        {
            await db.Database.MigrateAsync();
        }
        else
        {
            await db.Database.GetService<IMigrator>().MigrateAsync(target);
        }
    }
}
