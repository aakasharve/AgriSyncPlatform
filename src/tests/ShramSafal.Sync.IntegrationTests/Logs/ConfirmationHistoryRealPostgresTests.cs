// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2 2026-12-11, Task T23; release gate item 7)
using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using AgriSync.BuildingBlocks.Application;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;
using ShramSafal.Application.Contracts.Dtos;
using ShramSafal.Application.UseCases.Logs.AddLogTask;
using ShramSafal.Application.UseCases.Logs.VerifyLog;
using ShramSafal.Domain.Logs;
using ShramSafal.Infrastructure.Persistence;
using ShramSafal.Sync.IntegrationTests.Memberships;
using Xunit;
using Xunit.Abstractions;

namespace ShramSafal.Sync.IntegrationTests.Logs;

/// <summary>
/// spec: trusted-control-room-2026-11-20 (pilot plan v2 T23, test only). On the real database, as the app role, through the doors the
/// routes use (the verify door's pipeline and the add-task door): the owner approves a मुकादम's record, changes it after approval
/// (it re-opens), approves it again, disputes it and sends it for correction. Every step adds <c>ssf.verification_events</c> rows
/// with who and when, after the ones before; no earlier row is touched (same row version, same values); and in the whole run the app
/// inserted events and never updated or deleted one (the transaction's own row counts).
/// <para><b>The grant, measured and reported, not changed.</b> <c>ssf.verification_events</c> is not in the append-only list of
/// <c>AppendOnlyLedgerGrantsRealPostgresTests</c>. The app role's SELECT, INSERT, UPDATE, DELETE and TRUNCATE on it are measured
/// with <c>has_table_privilege</c> and written to the output; a grant change is a migration and a founder decision, not this test's.</para>
/// </summary>
[Trait("Category", "RequiresPostgres")]
public sealed class ConfirmationHistoryRealPostgresTests(ITestOutputHelper output) : RoleScopedFarm(output)
{
    private const string Dispute = "मजुरी चुकली";

    [Fact]
    public async Task Every_confirm_dispute_and_correction_adds_kept_rows_as_the_app_role_and_the_grant_is_measured()
    {
        await AsFarmMemberAsync(FarmA, Owner, async sp =>
        {
            var db = sp.GetRequiredService<ShramSafalDbContext>();
            (await RowsAsync(db, "SELECT current_user::text, (rolsuper OR rolbypassrls)::text FROM pg_roles WHERE rolname = current_user"))
                .Single().Should().Equal([AppRoleUser, "false"], "every write below is the app role's, under row-level security");

            // Postgres' per-transaction counts also hold what earlier transactions on this pooled connection did and have not yet
            // reported (it reports them only between transactions), so the run's own writes are measured from a reading taken here.
            var atStart = await WritesAsync(db);

            var verify = sp.GetRequiredService<IHandler<VerifyLogCommand, DailyLogDto>>();
            var history = await EventsAsync(db);
            var inserted = 0;

            async Task Step(string what, VerificationStatus expected, Func<Task<string?>> act)
            {
                var before = history;
                var refusal = await act();
                refusal.Should().BeNull($"{what} is allowed for the owner");

                var after = await EventsAsync(db);
                after.Count.Should().BeGreaterThan(before.Count, $"{what} adds rows");
                after.Take(before.Count).Should().Equal(before, $"{what} leaves every earlier row as it was stored");
                var added = after.Skip(before.Count).ToList();
                added.Should().OnlyContain(r => r.By == Owner, $"{what}: who");
                added.Should().OnlyContain(r => before.Count == 0 || r.At >= before.Max(b => b.At), $"{what}: after the ones before");
                added[^1].Status.Should().Be(expected.ToString(), $"{what}: what it says");
                inserted += added.Count;
                history = after;
            }

            async Task<string?> Verify(VerificationStatus to, string? reason = null)
            {
                var result = await verify.HandleAsync(new VerifyLogCommand(MukadamLog, to, reason, Owner));
                return result.IsSuccess ? null : result.Error.Code;
            }

            await Step("the owner approves", VerificationStatus.Verified, () => Verify(VerificationStatus.Verified));
            await Step("a change after approval re-opens it", VerificationStatus.Draft, async () =>
            {
                var tasked = await sp.GetRequiredService<AddLogTaskHandler>()
                    .HandleAsync(new AddLogTaskCommand(MukadamLog, "Irrigation", null, ActorUserId: Owner));
                return tasked.IsSuccess ? null : tasked.Error.Code;
            });
            await Step("the owner approves again", VerificationStatus.Verified, () => Verify(VerificationStatus.Verified));
            await Step("the owner disputes", VerificationStatus.Disputed, () => Verify(VerificationStatus.Disputed, Dispute));
            await Step("it goes for correction", VerificationStatus.CorrectionPending, () => Verify(VerificationStatus.CorrectionPending));

            history.Single(r => r.Status == nameof(VerificationStatus.Disputed)).Reason.Should().Be(Dispute, "a dispute keeps its reason");
            var now = await WritesAsync(db);
            var writes = Enumerable.Range(0, 3).Select(i => (now[i] - atStart[i]).ToString()).ToArray();
            Output.WriteLine($"[MEASURED] this transaction's writes to ssf.verification_events: inserted {writes[0]}, updated {writes[1]}, "
                + $"deleted {writes[2]} (rows added by the five steps: {inserted})");
            writes.Should().Equal([inserted.ToString(), "0", "0"], "the app paths only insert confirmation events");
            return 0;
        });

        var measured = new List<string>();
        foreach (var privilege in new[] { "SELECT", "INSERT", "UPDATE", "DELETE", "TRUNCATE" })
        {
            measured.Add($"{privilege}={await AppHasPrivilegeAsync("ssf.verification_events", privilege)}");
        }

        Output.WriteLine($"[MEASURED] has_table_privilege({AppRoleUser}, ssf.verification_events): {string.Join(", ", measured)}");
        measured.Should().Contain(["SELECT=True", "INSERT=True"], "the app reads and adds confirmation events");
    }

    /// <summary>
    /// Postgres' own counts of rows inserted, updated and deleted in <c>ssf.verification_events</c> by this connection and not yet
    /// reported: this transaction's writes, plus any earlier ones on the same pooled connection (reported only between
    /// transactions, so the reading does not move while this transaction is open except by its own writes).
    /// </summary>
    private static async Task<long[]> WritesAsync(ShramSafalDbContext db)
    {
        var row = (await RowsAsync(db, """
            SELECT n_tup_ins::text, n_tup_upd::text, n_tup_del::text FROM pg_stat_xact_user_tables
             WHERE schemaname = 'ssf' AND relname = 'verification_events'
            """)).SingleOrDefault();
        return row is null ? [0, 0, 0] : row.Select(long.Parse).ToArray();
    }

    private sealed record Stored(string Row, string Status, string? Reason, Guid By, DateTime At);

    /// <summary>The record's events as stored (row version and every value), oldest first.</summary>
    private async Task<List<Stored>> EventsAsync(ShramSafalDbContext db) =>
        (await RowsAsync(db, """
            SELECT v.ctid::text || ' ' || to_jsonb(v)::text, v.status, v.reason, v.verified_by_user_id::text,
                   to_char(v.occurred_at_utc, 'YYYY-MM-DD"T"HH24:MI:SS.US')
              FROM ssf.verification_events v WHERE v.daily_log_id = @log ORDER BY v.occurred_at_utc, v.ctid
            """, ("log", MukadamLog)))
        .Select(r => new Stored(r[0], r[1], r[2] == "" ? null : r[2], Guid.Parse(r[3]),
            DateTime.Parse(r[4], System.Globalization.CultureInfo.InvariantCulture)))
        .ToList();

    /// <summary>Reads on the scope's own connection, inside its transaction, as the app role.</summary>
    private static async Task<List<string[]>> RowsAsync(ShramSafalDbContext db, string sql, params (string Name, object Value)[] args)
    {
        var connection = db.Database.GetDbConnection();
        await using var command = connection.CreateCommand();
        command.CommandText = sql;
        command.Transaction = db.Database.CurrentTransaction?.GetDbTransaction();
        foreach (var (name, value) in args)
        {
            command.Parameters.Add(new NpgsqlParameter(name, value));
        }

        var rows = new List<string[]>();
        await using var reader = await command.ExecuteReaderAsync();
        while (await reader.ReadAsync())
        {
            rows.Add(Enumerable.Range(0, reader.FieldCount).Select(i => reader.IsDBNull(i) ? "" : reader.GetString(i)).ToArray());
        }

        return rows;
    }

    private async Task<bool> AppHasPrivilegeAsync(string table, string privilege)
    {
        await using var connection = new NpgsqlConnection(AppConn);
        await connection.OpenAsync();
        await using var command = connection.CreateCommand();
        command.CommandText = "SELECT has_table_privilege(current_user, @t, @p)";
        command.Parameters.AddWithValue("t", table);
        command.Parameters.AddWithValue("p", privilege);
        return Convert.ToBoolean(await command.ExecuteScalarAsync());
    }
}
