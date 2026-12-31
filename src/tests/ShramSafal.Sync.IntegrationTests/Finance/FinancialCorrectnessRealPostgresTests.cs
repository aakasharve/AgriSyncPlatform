// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2 2026-12-11, Task T22; release gate item 7)
using System;
using System.Collections.Generic;
using System.Data.Common;
using System.Linq;
using System.Threading.Tasks;
using AgriSync.BuildingBlocks.Application;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;
using ShramSafal.Application.Contracts.Dtos;
using ShramSafal.Application.UseCases.Finance.AddCostEntry;
using ShramSafal.Application.UseCases.Finance.CorrectCostEntry;
using ShramSafal.Domain.Finance;
using ShramSafal.Infrastructure.Persistence;
using ShramSafal.Sync.IntegrationTests.Memberships;
using Xunit;
using Xunit.Abstractions;

namespace ShramSafal.Sync.IntegrationTests.Finance;

/// <summary>
/// spec: trusted-control-room-2026-11-20 (pilot plan v2 T22, test only). On the real database, as the app role, through the add and
/// correct doors the routes use: a possible double money entry is saved and flagged beside the first, and the first row is not
/// touched (same row version, same values); a wrong amount corrected twice keeps the amount as made on the entry and both correction
/// rows, the first not rewritten by the second; and in the whole run the app wrote no delete to either table and no update to a
/// correction (the transaction's own row counts). The app role's privileges on both tables are measured and written to the output.
/// </summary>
[Trait("Category", "RequiresPostgres")]
public sealed class FinancialCorrectnessRealPostgresTests(ITestOutputHelper output) : RoleScopedFarm(output)
{
    private const decimal Amount = 2468.13m;

    [Fact]
    public async Task A_double_entry_stays_beside_the_first_and_a_correction_keeps_the_original_as_the_app_role()
    {
        await AsFarmMemberAsync(FarmA, Owner, async sp =>
        {
            var db = sp.GetRequiredService<ShramSafalDbContext>();
            (await ScalarAsync(db, "SELECT current_user::text || ' ' || (rolsuper OR rolbypassrls)::text FROM pg_roles WHERE rolname = current_user"))
                .Should().Be(AppRoleUser + " false", "every write below is the app role's, under row-level security");

            // Postgres' per-transaction counts also hold what earlier transactions on this pooled connection did and have not yet
            // reported (it reports them only between transactions), so the run's own writes are measured from a reading taken here.
            var entriesAtStart = await WritesAsync(db, "cost_entries");
            var correctionsAtStart = await WritesAsync(db, "finance_corrections");

            var add = sp.GetRequiredService<IHandler<AddCostEntryCommand, AddCostEntryResultDto>>();
            async Task<AddCostEntryResultDto> Add()
            {
                var added = await add.HandleAsync(new AddCostEntryCommand(
                    FarmA, PlotA, CycleA, "fertilizer", "खत", Amount, "INR", new DateOnly(2026, 10, 30), Owner));
                added.IsSuccess.Should().BeTrue(added.IsSuccess ? "" : added.Error.Code);
                return added.Value!;
            }

            var first = await Add();
            first.IsPotentialDuplicate.Should().BeFalse();
            var firstAsSaved = await RowAsync(db, "cost_entries", first.Entry.Id);

            var second = await Add();
            second.IsPotentialDuplicate.Should().BeTrue("the same kind, plot and amount within the window");
            (await RowAsync(db, "cost_entries", first.Entry.Id)).Should().Be(firstAsSaved, "the first row is not touched by its repeat");
            var secondAsSaved = await RowAsync(db, "cost_entries", second.Entry.Id);

            var entries = await RowsAsync(db, """
                SELECT "Id"::text, amount::text, is_flagged::text, coalesce(flag_reason, ''), is_corrected::text
                  FROM ssf.cost_entries WHERE farm_id = @farm AND amount = @amount ORDER BY created_at_utc, "Id"
                """, ("farm", FarmA), ("amount", Amount));
            entries.Select(e => e[0]).Should().BeEquivalentTo([first.Entry.Id.ToString(), second.Entry.Id.ToString()], "both are kept");
            entries.Should().OnlyContain(
                e => e[1] == "2468.13" && e[2] == "true" && e[3] == CostEntry.EveryBillReviewReason && e[4] == "false",
                "each saved as entered and flagged for review, none corrected by itself");
            var afterAdds = await WritesAsync(db, "cost_entries") - entriesAtStart;
            Output.WriteLine($"[MEASURED] this transaction's writes to ssf.cost_entries after the two adds: {afterAdds}");
            afterAdds.Should().Be(new Writes(2, 0, 0), "two inserts; the first row was not updated, nothing deleted");

            var correct = sp.GetRequiredService<CorrectCostEntryHandler>();
            async Task Correct(decimal to)
            {
                var corrected = await correct.HandleAsync(new CorrectCostEntryCommand(first.Entry.Id, to, "INR", "बिल पाहून दुरुस्त", Owner));
                corrected.IsSuccess.Should().BeTrue(corrected.IsSuccess ? "" : corrected.Error.Code);
            }

            await Correct(2000m);
            var firstCorrection = (await RowsAsync(db, """SELECT "Id"::text FROM ssf.finance_corrections WHERE cost_entry_id = @id""",
                ("id", first.Entry.Id))).Single()[0];
            var firstCorrectionAsSaved = await RowAsync(db, "finance_corrections", Guid.Parse(firstCorrection));
            await Correct(2100m);

            (await RowAsync(db, "finance_corrections", Guid.Parse(firstCorrection)))
                .Should().Be(firstCorrectionAsSaved, "a later correction does not rewrite an earlier one");
            (await RowsAsync(db, """
                SELECT original_amount::text, corrected_amount::text, corrected_by_user_id::text
                  FROM ssf.finance_corrections WHERE cost_entry_id = @id ORDER BY corrected_at_utc, "Id"
                """, ("id", first.Entry.Id)))
                .Select(r => (r[0], r[1], r[2])).Should().Equal(
                    [("2468.13", "2000.00", Owner.ToString()), ("2468.13", "2100.00", Owner.ToString())],
                    "every correction kept, in order, with the amount as made, the new amount and who");
            (await RowsAsync(db, """SELECT amount::text, is_corrected::text FROM ssf.cost_entries WHERE "Id" = @id""", ("id", first.Entry.Id)))
                .Single().Should().Equal(["2468.13", "true"], "the entry keeps the amount as made; it says it was corrected");
            (await RowAsync(db, "cost_entries", second.Entry.Id)).Should().Be(secondAsSaved, "the repeat is not touched by the correction");

            var entryWrites = await WritesAsync(db, "cost_entries") - entriesAtStart;
            var correctionWrites = await WritesAsync(db, "finance_corrections") - correctionsAtStart;
            Output.WriteLine($"[MEASURED] this transaction's writes after two corrections: ssf.cost_entries {entryWrites}; "
                + $"ssf.finance_corrections {correctionWrites}");
            entryWrites.Deleted.Should().Be(0, "no money entry is deleted");
            entryWrites.Inserted.Should().Be(2, "a correction makes no new entry");
            correctionWrites.Should().Be(new Writes(2, 0, 0), "corrections are only ever added");
            return 0;
        });

        foreach (var table in new[] { "ssf.cost_entries", "ssf.finance_corrections" })
        {
            Output.WriteLine($"[MEASURED] {AppRoleUser} on {table}: " + string.Join(", ",
                await Task.WhenAll(new[] { "SELECT", "INSERT", "UPDATE", "DELETE", "TRUNCATE" }
                    .Select(async p => $"{p}={await AppHasPrivilegeAsync(table, p)}"))));
        }
    }

    private sealed record Writes(long Inserted, long Updated, long Deleted)
    {
        public static Writes operator -(Writes now, Writes before) =>
            new(now.Inserted - before.Inserted, now.Updated - before.Updated, now.Deleted - before.Deleted);

        public override string ToString() => $"inserted {Inserted}, updated {Updated}, deleted {Deleted}";
    }

    /// <summary>
    /// Postgres' own counts of rows inserted, updated and deleted in <paramref name="table"/> by this connection and not yet reported:
    /// this transaction's writes, plus any earlier ones on the same pooled connection (reported only between transactions, so the
    /// reading does not move while this transaction is open except by its own writes).
    /// </summary>
    private static async Task<Writes> WritesAsync(ShramSafalDbContext db, string table)
    {
        var row = (await RowsAsync(db, """
            SELECT n_tup_ins::text, n_tup_upd::text, n_tup_del::text FROM pg_stat_xact_user_tables
             WHERE schemaname = 'ssf' AND relname = @table
            """, ("table", table))).SingleOrDefault();
        return row is null ? new Writes(0, 0, 0) : new Writes(long.Parse(row[0]), long.Parse(row[1]), long.Parse(row[2]));
    }

    /// <summary>One row as stored: its row version (ctid, which every UPDATE moves) and every value.</summary>
    private static async Task<string> RowAsync(ShramSafalDbContext db, string table, Guid id) =>
        (await RowsAsync(db, $"""SELECT t.ctid::text || ' ' || to_jsonb(t)::text FROM ssf.{table} t WHERE t."Id" = @id""", ("id", id)))
        .Single()[0];

    private static async Task<string> ScalarAsync(ShramSafalDbContext db, string sql) => (await RowsAsync(db, sql)).Single()[0];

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
