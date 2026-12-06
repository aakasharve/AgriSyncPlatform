// spec: plr-d10 test app register S5 slice 7 (founder D-206) — what a rate line is FOR (purpose), on a real Postgres as agrisync_app
// (doctrine E3 first in every fact), through the real host: the sync push (set_farm_rate), the REST door (/finance/farm-rates) and
// the sync pull (farmRates).
//   P1  purpose round trip: set by push, read back on REST and on the pull, stored in ssf.farm_rates.purpose;
//   P2  a retire copies the purpose onto the stopped version;
//   P3  an older phone's set WITHOUT purpose on an existing line keeps the previous version's (never silently untyped, P11);
//   P4  "none" clears it (a new version, purpose NULL);
//   P5  a purpose on a line it does not fit (day wages on a per-hour or input line, diesel on a work line) and an unknown word are
//       refused on push and REST with the stable code, nothing written;
//   P6  migration AddFarmRatePurpose: the column is one nullable varchar(32), every earlier row reads NULL, the app role keeps SELECT
//       and INSERT only, and Down refuses while any row states a purpose.
// NOT RUN by the S5 server builder: written for the CTO's database gate.
using System;
using System.Collections.Generic;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Text.Json;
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

namespace ShramSafal.Sync.IntegrationTests.Finance;

[Trait("Category", "RequiresPostgres")]
public sealed class FarmRatePurposeRealPostgresTests(ITestOutputHelper output) : RoleScopedFarm(output)
{
    private const string Mutation = "set_farm_rate";
    private const string Route = "/shramsafal/finance/farm-rates";
    private const string InvalidCode = "ShramSafal.FarmRate.InvalidCommand";
    private const string MigrationBefore = "20261206042119_AddLabourAssignmentStatedFields";

    private static readonly Guid WageLine = Guid.Parse("3d0a5000-0000-4000-8000-000000000001");
    private static readonly Guid DieselLine = Guid.Parse("3d0a5000-0000-4000-8000-000000000002");
    private static readonly Guid RestLine = Guid.Parse("3d0a5000-0000-4000-8000-000000000003");

    // ── P1 ───────────────────────────────────────────────────────────────────────────────

    [Fact]
    public async Task P1_purpose_round_trips_through_push_REST_and_pull()
    {
        await AssertAppRoleIsNotVacuousAsync();

        var pushed = await PushAsync(Owner, Mutation, "s5-p1-wage", Work(WageLine, 351.27m, purpose: "labour_day_women"));
        pushed.Status.Should().Be("applied", "{0}: {1}", pushed.ErrorCode, pushed.ErrorMessage);
        var diesel = await PushAsync(Owner, Mutation, "s5-p1-diesel", Input(DieselLine, 94.61m, purpose: "diesel_litre"));
        diesel.Status.Should().Be("applied", "{0}: {1}", diesel.ErrorCode, diesel.ErrorMessage);

        var (posted, postedBody) = await PostAsync(Owner, Route, Work(RestLine, 401.33m, purpose: "labour_day_men"));
        posted.Should().Be(HttpStatusCode.OK, postedBody);
        Json(postedBody).GetProperty("purpose").GetString().Should().Be("labour_day_men");

        (await PurposeAsync(WageLine, 1)).Should().Be("labour_day_women");
        (await PurposeAsync(DieselLine, 1)).Should().Be("diesel_litre");
        (await PurposeAsync(RestLine, 1)).Should().Be("labour_day_men");

        var (listed, listBody) = await GetAsync(Owner, $"{Route}?farmId={FarmA}");
        listed.Should().Be(HttpStatusCode.OK, listBody);
        var rest = ArrayOf(Json(listBody), "rates").ToDictionary(r => r.GetProperty("rateLineId").GetGuid());
        rest[WageLine].GetProperty("purpose").GetString().Should().Be("labour_day_women");
        rest[DieselLine].GetProperty("purpose").GetString().Should().Be("diesel_litre");

        var (_, pulled) = await PullAsync(Owner);
        var pull = ArrayOf(pulled, "farmRates").ToDictionary(r => r.GetProperty("rateLineId").GetGuid());
        pull[WageLine].GetProperty("purpose").GetString().Should().Be("labour_day_women");
        pull[DieselLine].GetProperty("purpose").GetString().Should().Be("diesel_litre");
        pull[RestLine].GetProperty("purpose").GetString().Should().Be("labour_day_men");
    }

    // ── P2 ───────────────────────────────────────────────────────────────────────────────

    [Fact]
    public async Task P2_a_retire_copies_the_purpose()
    {
        await AssertAppRoleIsNotVacuousAsync();
        (await PushAsync(Owner, Mutation, "s5-p2-set", Work(WageLine, 351.27m, purpose: "labour_day_any"))).Status.Should().Be("applied");

        var retired = await PushAsync(Owner, Mutation, "s5-p2-retire", new Dictionary<string, object?>
        {
            ["farmRateId"] = Guid.NewGuid(),
            ["rateLineId"] = WageLine,
            ["farmId"] = FarmA,
            ["change"] = "retire",
            ["changedAtUtc"] = DateTime.UtcNow.ToString("O"),
        });
        retired.Status.Should().Be("applied", "{0}: {1}", retired.ErrorCode, retired.ErrorMessage);

        (await CountAsync("SELECT count(*) FROM ssf.farm_rates WHERE rate_line_id = @id AND retired AND version = 2", WageLine)).Should().Be(1);
        (await PurposeAsync(WageLine, 2)).Should().Be("labour_day_any", "the stop is the same rate, its meaning included");
    }

    // ── P3 ───────────────────────────────────────────────────────────────────────────────

    [Fact]
    public async Task P3_an_older_phones_set_without_purpose_keeps_the_previous_purpose()
    {
        await AssertAppRoleIsNotVacuousAsync();
        (await PushAsync(Owner, Mutation, "s5-p3-typed", Work(WageLine, 351.27m, purpose: "labour_day_men"))).Status.Should().Be("applied");

        // The old shape: no purpose key at all, a new amount (the push of a phone that does not know the field).
        var old = await PushAsync(Owner, Mutation, "s5-p3-old", Work(WageLine, 362.48m));
        old.Status.Should().Be("applied", "{0}: {1}", old.ErrorCode, old.ErrorMessage);
        (await PurposeAsync(WageLine, 2)).Should().Be("labour_day_men", "an older phone never silently untypes a line (P11)");

        // The same through REST.
        var (rest, restBody) = await PostAsync(Owner, Route, Work(WageLine, 373.59m));
        rest.Should().Be(HttpStatusCode.OK, restBody);
        Json(restBody).GetProperty("version").GetInt32().Should().Be(3);
        Json(restBody).GetProperty("purpose").GetString().Should().Be("labour_day_men");
    }

    // ── P4 ───────────────────────────────────────────────────────────────────────────────

    [Fact]
    public async Task P4_none_clears_the_purpose()
    {
        await AssertAppRoleIsNotVacuousAsync();
        (await PushAsync(Owner, Mutation, "s5-p4-typed", Work(WageLine, 351.27m, purpose: "labour_day_any"))).Status.Should().Be("applied");

        var cleared = await PushAsync(Owner, Mutation, "s5-p4-none", Work(WageLine, 351.27m, purpose: "none"));
        cleared.Status.Should().Be("applied", "{0}: {1}", cleared.ErrorCode, cleared.ErrorMessage);
        (await CountAsync("SELECT count(*) FROM ssf.farm_rates WHERE rate_line_id = @id", WageLine)).Should().Be(2, "clearing it is a new version (P3)");
        (await PurposeAsync(WageLine, 2)).Should().BeNull();
        (await CountAsync("SELECT count(*) FROM ssf.farm_rates WHERE rate_line_id = @id AND purpose = 'none'", WageLine)).Should().Be(0, "the wire's clear word is never stored");

        var (_, pulled) = await PullAsync(Owner);
        var newest = ArrayOf(pulled, "farmRates").Where(r => r.GetProperty("rateLineId").GetGuid() == WageLine)
            .OrderByDescending(r => r.GetProperty("version").GetInt32()).First();
        newest.TryGetProperty("purpose", out var purpose).Should().BeTrue();
        purpose.ValueKind.Should().Be(JsonValueKind.Null);
    }

    // ── P5 ───────────────────────────────────────────────────────────────────────────────

    [Fact]
    public async Task P5_a_purpose_that_does_not_fit_its_line_or_an_unknown_word_is_refused_on_push_and_REST()
    {
        await AssertAppRoleIsNotVacuousAsync();
        var refused = new (string Name, Dictionary<string, object?> Payload)[]
        {
            ("wage-per-hour", Work(Guid.NewGuid(), 120.11m, purpose: "labour_day_any", basis: "PerHour")),
            ("wage-per-acre", Work(Guid.NewGuid(), 120.11m, purpose: "labour_day_men", basis: "PerAcre")),
            ("wage-on-input", Input(Guid.NewGuid(), 120.11m, purpose: "labour_day_women")),
            ("diesel-on-work", Work(Guid.NewGuid(), 120.11m, purpose: "diesel_litre")),
            ("unknown-word", Work(Guid.NewGuid(), 120.11m, purpose: "wages")),
        };

        foreach (var (name, payload) in refused)
        {
            var pushed = await PushAsync(Owner, Mutation, $"s5-p5-{name}", payload);
            pushed.Status.Should().NotBe("applied", name);
            // The unknown word may be refused by the payload reader before the handler; either way it is a stable refusal code.
            if (name == "unknown-word")
            {
                pushed.ErrorCode.Should().BeOneOf(InvalidCode, "ShramSafal.SyncInvalidPayload");
            }
            else
            {
                pushed.ErrorCode.Should().Be(InvalidCode, name);
            }

            var rest = new Dictionary<string, object?>(payload) { ["farmRateId"] = Guid.NewGuid() };
            var (status, body) = await PostAsync(Owner, Route, rest);
            status.Should().Be(HttpStatusCode.BadRequest, $"{name}: {body}");
            Json(body).GetProperty("error").GetString().Should().Be(InvalidCode, name);
        }

        (await CountAsync("SELECT count(*) FROM ssf.farm_rates WHERE farm_id = @id", FarmA)).Should().Be(0, "nothing was written");
    }

    // ── P7 (lane R review, P11 old phone) ────────────────────────────────────────────────

    [Fact]
    public async Task P7_an_older_phone_moving_a_typed_line_to_a_basis_its_purpose_does_not_fit_saves_it_untyped()
    {
        await AssertAppRoleIsNotVacuousAsync();
        (await PushAsync(Owner, Mutation, "s5-p7-typed", Work(WageLine, 351.27m, purpose: "labour_day_men"))).Status.Should().Be("applied");

        // No purpose key (the old phone), the line moved from PerDay to PerHour: the copied day-wage meaning no longer fits.
        var moved = await PushAsync(Owner, Mutation, "s5-p7-moved", Work(WageLine, 45.67m, basis: "PerHour"));
        moved.Status.Should().Be("applied", "saving is never blocked: {0}: {1}", moved.ErrorCode, moved.ErrorMessage);
        (await CountAsync("SELECT count(*) FROM ssf.farm_rates WHERE rate_line_id = @id", WageLine)).Should().Be(2, "the version is kept");
        (await PurposeAsync(WageLine, 2)).Should().BeNull("a line that no longer is a day wage is cleared to untyped, never estimated as one");

        // The same line moved back with the purpose STATED explicitly where it does not fit: still refused.
        var stated = await PushAsync(Owner, Mutation, "s5-p7-stated", Work(WageLine, 45.68m, purpose: "labour_day_men", basis: "PerHour"));
        stated.ErrorCode.Should().Be(InvalidCode);
        (await CountAsync("SELECT count(*) FROM ssf.farm_rates WHERE rate_line_id = @id", WageLine)).Should().Be(2);
    }

    // ── P6 ───────────────────────────────────────────────────────────────────────────────

    [Fact]
    public async Task P6_the_migration_adds_one_nullable_column_keeps_the_grants_and_Down_refuses_while_a_purpose_is_stated()
    {
        await AssertAppRoleIsNotVacuousAsync();
        // An untyped rate first: it must read NULL (nothing guessed from its name, P4).
        (await PushAsync(Owner, Mutation, "s5-p6-untyped", Work(WageLine, 351.27m))).Status.Should().Be("applied");
        (await PurposeAsync(WageLine, 1)).Should().BeNull();

        (await ScalarAsync(
            "SELECT data_type || ':' || character_maximum_length || ':' || is_nullable FROM information_schema.columns "
            + "WHERE table_schema = 'ssf' AND table_name = 'farm_rates' AND column_name = 'purpose'"))
            .Should().Be("character varying:32:YES");
        // The EFFECTIVE privilege (not the ACL text): reads and appends, never rewrites — the new column included.
        (await ScalarAsync(
            $"SELECT has_table_privilege('{AppRoleUser}', 'ssf.farm_rates', 'SELECT')::text || ',' "
            + $"|| has_table_privilege('{AppRoleUser}', 'ssf.farm_rates', 'INSERT')::text || ',' "
            + $"|| has_table_privilege('{AppRoleUser}', 'ssf.farm_rates', 'UPDATE')::text || ',' "
            + $"|| has_table_privilege('{AppRoleUser}', 'ssf.farm_rates', 'DELETE')::text || ',' "
            + $"|| has_table_privilege('{AppRoleUser}', 'ssf.farm_rates', 'TRUNCATE')::text || ',' "
            + $"|| has_column_privilege('{AppRoleUser}', 'ssf.farm_rates', 'purpose', 'UPDATE')::text"))
            .Should().Be("true,true,false,false,false,false", "the app role keeps exactly SELECT and INSERT (append-only by privilege)");

        // With every row untyped the rollback is lossless, and Up comes back.
        await MigrateShramSafalToAsync(MigrationBefore);
        (await PurposeColumnsAsync()).Should().Be("0");
        await MigrateShramSafalToAsync(null);
        (await PurposeColumnsAsync()).Should().Be("1");

        // A stated purpose: Down refuses and changes nothing.
        (await PushAsync(Owner, Mutation, "s5-p6-typed", Work(WageLine, 362.48m, purpose: "labour_day_any"))).Status.Should().Be("applied");
        var down = async () => await MigrateShramSafalToAsync(MigrationBefore);
        (await down.Should().ThrowAsync<PostgresException>()).Which.MessageText.Should()
            .StartWith("Down refused: 1 ssf.farm_rates row(s) state what the rate is for")
            .And.EndWith("Nothing changed.");
        (await PurposeColumnsAsync()).Should().Be("1", "the refusal rolled the whole step back");
        (await PurposeAsync(WageLine, 2)).Should().Be("labour_day_any");
    }

    // ── helpers ──────────────────────────────────────────────────────────────────────────

    private static Dictionary<string, object?> Work(Guid line, decimal amount, string? purpose = null, string basis = "PerDay")
    {
        var payload = new Dictionary<string, object?>
        {
            ["farmRateId"] = Guid.NewGuid(),
            ["rateLineId"] = line,
            ["farmId"] = FarmA,
            ["change"] = "set",
            ["kind"] = "Work",
            ["itemName"] = "मजुरी",
            ["basis"] = basis,
            ["workerCategory"] = "बाई मजूर",
            ["amount"] = amount,
            ["currencyCode"] = "INR",
            ["effectiveFrom"] = "2026-11-01",
            ["changedAtUtc"] = DateTime.UtcNow.ToString("O"),
        };
        if (purpose is not null)
        {
            payload["purpose"] = purpose;
        }

        return payload;
    }

    private static Dictionary<string, object?> Input(Guid line, decimal amount, string? purpose = null)
    {
        var payload = new Dictionary<string, object?>
        {
            ["farmRateId"] = Guid.NewGuid(),
            ["rateLineId"] = line,
            ["farmId"] = FarmA,
            ["change"] = "set",
            ["kind"] = "Input",
            ["itemName"] = "डिझेल",
            ["unit"] = "लिटर",
            ["basis"] = "PerUnit",
            ["amount"] = amount,
            ["currencyCode"] = "INR",
            ["effectiveFrom"] = "2026-11-01",
            ["changedAtUtc"] = DateTime.UtcNow.ToString("O"),
        };
        if (purpose is not null)
        {
            payload["purpose"] = purpose;
        }

        return payload;
    }

    private static JsonElement Json(string body) => JsonDocument.Parse(body).RootElement.Clone();

    private async Task<string?> PurposeAsync(Guid line, int version)
    {
        await using var db = new NpgsqlConnection(SuperuserConn);
        await db.OpenAsync();
        await using var cmd = db.CreateCommand();
        cmd.CommandText = "SELECT purpose FROM ssf.farm_rates WHERE rate_line_id = @id AND version = @v";
        cmd.Parameters.AddWithValue("id", line);
        cmd.Parameters.AddWithValue("v", version);
        var value = await cmd.ExecuteScalarAsync();
        value.Should().NotBeNull($"line {line} has a version {version}");
        return value is DBNull ? null : (string)value!;
    }

    private Task<string> PurposeColumnsAsync() => ScalarAsync(
        "SELECT count(*)::text FROM information_schema.columns WHERE table_schema = 'ssf' AND table_name = 'farm_rates' AND column_name = 'purpose'");

    private async Task<(HttpStatusCode Status, string Body)> GetAsync(Guid user, string url)
    {
        using var response = await SendAsync(HttpMethod.Get, url, user);
        var body = await response.Content.ReadAsStringAsync();
        Output.WriteLine($"[DOOR] {user} GET {url} -> {(int)response.StatusCode}");
        return (response.StatusCode, body);
    }

    private async Task<(HttpStatusCode Status, string Body)> PostAsync(Guid user, string url, object body)
    {
        using var response = await SendAsync(HttpMethod.Post, url, user, body);
        var text = await response.Content.ReadAsStringAsync();
        Output.WriteLine($"[DOOR] {user} POST {url} -> {(int)response.StatusCode} {text}");
        return (response.StatusCode, text);
    }

    private async Task<long> CountAsync(string sql, Guid id)
    {
        await using var db = new NpgsqlConnection(SuperuserConn);
        await db.OpenAsync();
        await using var cmd = db.CreateCommand();
        cmd.CommandText = sql;
        cmd.Parameters.AddWithValue("id", id);
        return (long)(await cmd.ExecuteScalarAsync())!;
    }

    private async Task<string> ScalarAsync(string sql)
    {
        await using var db = new NpgsqlConnection(SuperuserConn);
        await db.OpenAsync();
        await using var cmd = new NpgsqlCommand(sql, db);
        return Convert.ToString(await cmd.ExecuteScalarAsync()) ?? string.Empty;
    }

    private async Task MigrateShramSafalToAsync(string? target)
    {
        // The fixture (IntegrationMigrationChain) migrates with the DEFAULT history table; the same one here, or the migrator sees an empty history and replays from the start.
        await using var db = new ShramSafalDbContext(new DbContextOptionsBuilder<ShramSafalDbContext>()
            .UseNpgsql(SuperuserConn).Options);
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
