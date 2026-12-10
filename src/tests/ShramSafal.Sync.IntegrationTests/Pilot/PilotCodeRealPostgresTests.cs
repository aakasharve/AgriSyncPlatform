// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (pilot APK day, lane A1; architect C3 + C4)
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using Accounts.Infrastructure;
using AgriSync.BuildingBlocks;
using AgriSync.BuildingBlocks.Analytics;
using AgriSync.BuildingBlocks.Auth.DeviceCheck;
using AgriSync.BuildingBlocks.Persistence;
using FluentAssertions;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.TestHost;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;
using ShramSafal.Api;
using ShramSafal.Sync.IntegrationTests.Labour;
using User.Api;
using User.Application.Ports;
using User.Domain.Security;
using User.Infrastructure.Persistence;
using User.Infrastructure.Persistence.Repositories;
using Xunit;
using Xunit.Abstractions;
using DomainPhone = global::User.Domain.Identity.PhoneNumber;
using DomainUser = global::User.Domain.Identity.User;

namespace ShramSafal.Sync.IntegrationTests.Pilot;

/// <summary>
/// The pilot-code gate on real Postgres, as <c>agrisync_app</c> (E3 asserted first), through the REAL sign-in routes composed in
/// Program.cs's order: two phones racing one code give exactly one account; a refused code leaves the SMS code usable; <c>/register</c> is
/// closed to a stranger when the gate is on; an old-style body from a known phone works with the gate on and off (P11); the table's grants
/// are exactly SELECT and UPDATE (C4); its <c>Down()</c> refuses while codes exist.
/// </summary>
[Trait("Category", "RequiresPostgres")]
public sealed class PilotCodeRealPostgresTests(PilotCodesDatabase db, ITestOutputHelper output)
    : IClassFixture<PilotCodesDatabase>, IAsyncLifetime
{
    private const string Otp = "482913";
    private static readonly string JwtSigningKey = Convert.ToBase64String(RandomNumberGenerator.GetBytes(48)); // per-run test key, never a literal
    private static readonly string Pepper = Convert.ToBase64String(RandomNumberGenerator.GetBytes(48));        // per-run pepper, never a literal
    private static int _phoneCounter;

    private readonly List<WebApplication> _hosts = [];

    public Task InitializeAsync() => Task.CompletedTask;

    public async Task DisposeAsync()
    {
        foreach (var host in _hosts)
        {
            await host.StopAsync();
            await host.DisposeAsync();
        }
    }

    private static string NewPhone() => "91" + (20_000_000 + Interlocked.Increment(ref _phoneCounter)).ToString();

    // ── C4: the grants, as the real role ─────────────────────────────────────────────────────────

    [Fact]
    public async Task C4_the_app_role_may_read_and_redeem_a_code_and_do_nothing_else_with_the_table()
    {
        await db.AssertAppRoleIsNotVacuousAsync();

        // What the MIGRATION granted (read before the harness's broad grant).
        db.MigrationGrant.Select.Should().BeTrue("the sign-in routes read a code");
        db.MigrationGrant.Update.Should().BeTrue("the sign-in routes move a code from Issued to Redeemed");
        db.MigrationGrant.Insert.Should().BeFalse("codes are issued only by the --issue-pilot-codes command on the owner connection");
        db.MigrationGrant.Delete.Should().BeFalse("a code is history: it is revoked or redeemed, never deleted");
        db.MigrationGrant.Truncate.Should().BeFalse();
        db.MigrationGrant.References.Should().BeFalse();
        db.MigrationGrant.Trigger.Should().BeFalse();
        output.WriteLine($"[EVIDENCE] migration grants for agrisync_app on public.pilot_codes: {db.MigrationGrant}");

        var code = await IssueAsync("c4-batch");
        var id = (Guid)(await db.ScalarAsync("SELECT id FROM public.pilot_codes WHERE code_hash = @h", ("h", HashOf(code))))!;

        await using var app = new NpgsqlConnection(db.AppConn);
        await app.OpenAsync();

        (await ScalarAsync(app, "SELECT count(*) FROM public.pilot_codes")).Should().NotBeNull("SELECT works");

        foreach (var (what, sql) in new[]
        {
            ("INSERT", "INSERT INTO public.pilot_codes (id, code_hash, batch_label, status, created_at_utc) VALUES (gen_random_uuid(), repeat('a', 64), 'x', 0, now())"),
            ("DELETE", "DELETE FROM public.pilot_codes"),
            ("TRUNCATE", "TRUNCATE public.pilot_codes"),
        })
        {
            var denied = async () => await ExecAsync(app, sql);
            (await denied.Should().ThrowAsync<PostgresException>(what)).Which.SqlState.Should().Be("42501", $"{what} is denied to the app role");
        }

        // The claim: UPDATE ... WHERE id = @id AND status = 0. Once it works; the second claim of the same code touches no row.
        var userA = Guid.NewGuid();
        var first = await ExecAsync(app,
            "UPDATE public.pilot_codes SET status = 1, redeemed_by_user_id = @u, redeemed_at_utc = now() WHERE id = @id AND status = 0",
            ("u", userA), ("id", id));
        var second = await ExecAsync(app,
            "UPDATE public.pilot_codes SET status = 1, redeemed_by_user_id = @u, redeemed_at_utc = now() WHERE id = @id AND status = 0",
            ("u", Guid.NewGuid()), ("id", id));
        first.Should().Be(1);
        second.Should().Be(0, "a second claim of one code finds no Issued row");
        var keeper = (Guid)(await db.ScalarAsync("SELECT redeemed_by_user_id FROM public.pilot_codes WHERE id = @id", ("id", id)))!;
        keeper.Should().Be(userA, "the first redeemer keeps it");
    }

    // ── table checks ─────────────────────────────────────────────────────────────────────────────

    [Theory]
    [InlineData("hash not hex", "'NOT-A-HASH'", "0", "NULL", "NULL", "23514")]
    [InlineData("hash upper case", "upper(repeat('a', 64))", "0", "NULL", "NULL", "23514")]
    [InlineData("status out of range", "repeat('b', 64)", "7", "NULL", "NULL", "23514")]
    [InlineData("redeemed with nobody", "repeat('c', 64)", "1", "NULL", "NULL", "23514")]
    [InlineData("redeemed with no time", "repeat('d', 64)", "1", "gen_random_uuid()", "NULL", "23514")]
    [InlineData("issued but already has a redeemer", "repeat('e', 64)", "0", "gen_random_uuid()", "now()", "23514")]
    [InlineData("revoked but has a redeemer", "repeat('f', 64)", "2", "gen_random_uuid()", "now()", "23514")]
    public async Task The_table_refuses_a_row_that_contradicts_itself(string why, string hash, string status, string by, string at, string sqlState)
    {
        var insert = async () => await db.ExecAsync(
            $"INSERT INTO public.pilot_codes (id, code_hash, batch_label, status, created_at_utc, redeemed_by_user_id, redeemed_at_utc) " +
            $"VALUES (gen_random_uuid(), {hash}, 'checks', {status}, now(), {by}, {at})");

        (await insert.Should().ThrowAsync<PostgresException>(why)).Which.SqlState.Should().Be(sqlState);
    }

    [Fact]
    public async Task A_hash_is_unique_and_one_account_redeems_at_most_one_code()
    {
        var dup = HashOf("SS-DUPL-ICAT");
        await db.ExecAsync("INSERT INTO public.pilot_codes (id, code_hash, batch_label, status, created_at_utc) VALUES (gen_random_uuid(), @h, 'uniq', 0, now())", ("h", dup));
        var again = async () => await db.ExecAsync("INSERT INTO public.pilot_codes (id, code_hash, batch_label, status, created_at_utc) VALUES (gen_random_uuid(), @h, 'uniq', 0, now())", ("h", dup));
        (await again.Should().ThrowAsync<PostgresException>()).Which.SqlState.Should().Be("23505", "the same code twice");

        var one = Guid.NewGuid();
        await db.ExecAsync("INSERT INTO public.pilot_codes (id, code_hash, batch_label, status, created_at_utc, redeemed_by_user_id, redeemed_at_utc) VALUES (gen_random_uuid(), @h, 'uniq', 1, now(), @u, now())",
            ("h", HashOf("SS-UNIQ-0001")), ("u", one));
        var second = async () => await db.ExecAsync("INSERT INTO public.pilot_codes (id, code_hash, batch_label, status, created_at_utc, redeemed_by_user_id, redeemed_at_utc) VALUES (gen_random_uuid(), @h, 'uniq', 1, now(), @u, now())",
            ("h", HashOf("SS-UNIQ-0002")), ("u", one));
        (await second.Should().ThrowAsync<PostgresException>()).Which.SqlState.Should().Be("23505", "one account, one code");

        // Many unredeemed codes (NULL redeemer) are of course fine: the index is partial.
        for (var i = 0; i < 3; i++)
        {
            await IssueAsync("uniq-many");
        }
    }

    // ── C3: the race ─────────────────────────────────────────────────────────────────────────────

    [Fact]
    public async Task C3_two_phones_racing_one_code_make_exactly_one_account()
    {
        await db.AssertAppRoleIsNotVacuousAsync();
        var app = await StartHostAsync(gateOn: true);
        var client = app.GetTestClient();

        for (var round = 0; round < 12; round++)
        {
            var code = await IssueAsync("race");
            var phoneA = NewPhone();
            var phoneB = NewPhone();
            await SeedChallengeAsync(app, phoneA);
            await SeedChallengeAsync(app, phoneB);

            var gate = new ManualResetEventSlim(false);
            Task<(HttpStatusCode Status, JsonElement Body)> Go(string phone) => Task.Run(async () =>
            {
                gate.Wait();
                return await PostAsync(client, "/user/auth/verify-otp", new { phone, otp = Otp, pilotCode = code, deviceId = "race-" + phone });
            });
            var a = Go(phoneA);
            var b = Go(phoneB);
            gate.Set();
            var replies = await Task.WhenAll(a, b);

            var winners = replies.Where(r => r.Status == HttpStatusCode.OK).ToList();
            var losers = replies.Where(r => r.Status != HttpStatusCode.OK).ToList();
            winners.Should().ContainSingle($"round {round}: one phone gets the account");
            losers.Should().ContainSingle();
            losers[0].Status.Should().Be(HttpStatusCode.Forbidden);
            losers[0].Body.GetProperty("error").GetString().Should().Be("PILOT_CODE_USED");

            (await db.CountAsync("SELECT count(*) FROM public.users WHERE phone IN (@a, @b)", ("a", phoneA), ("b", phoneB)))
                .Should().Be(1, $"round {round}: exactly one account exists for the two phones");
            var redeemer = (Guid)(await db.ScalarAsync("SELECT redeemed_by_user_id FROM public.pilot_codes WHERE code_hash = @h", ("h", HashOf(code))))!;
            redeemer.Should().Be(winners[0].Body.GetProperty("userId").GetGuid(), "the code names the account it opened");
        }

        output.WriteLine("[EVIDENCE] 12 races of two phones for one code: every round gave exactly one account and one PILOT_CODE_USED.");
    }

    [Fact]
    public async Task C3_the_claim_is_one_transaction_with_the_account_a_stale_claimant_leaves_no_account_behind()
    {
        await db.AssertAppRoleIsNotVacuousAsync();
        var code = await IssueAsync("atomic");
        var hash = HashOf(code);
        var winner = NewUser();
        var loser = NewUser();

        await using var ctxWinner = NewUserContext();
        await using var ctxLoser = NewUserContext();

        // Both contexts have read the code as Issued (the other phone's request is in flight at the same moment).
        (await new PilotCodeRepository(ctxLoser).FindStatusAsync(hash)).Should().Be(PilotCodeStatus.Issued);
        await ctxLoser.PilotCodes.Where(c => c.CodeHash == hash).ToListAsync();   // tracked, as Issued

        // The winner commits first.
        await ctxWinner.Users.AddAsync(winner);
        (await new PilotCodeRepository(ctxWinner).TrySaveWithRedemptionAsync(hash, winner.Id, DateTime.UtcNow)).Should().BeTrue();

        // The loser now saves its account together with its claim: the code UPDATE finds no Issued row, so nothing is saved.
        await ctxLoser.Users.AddAsync(loser);
        var saved = await new PilotCodeRepository(ctxLoser).TrySaveWithRedemptionAsync(hash, loser.Id, DateTime.UtcNow);

        saved.Should().BeFalse();
        (await db.CountAsync("SELECT count(*) FROM public.users WHERE \"Id\" = @id", ("id", loser.Id.Value))).Should().Be(0, "no code, no account");
        (await db.CountAsync("SELECT count(*) FROM public.users WHERE \"Id\" = @id", ("id", winner.Id.Value))).Should().Be(1);
        ((Guid)(await db.ScalarAsync("SELECT redeemed_by_user_id FROM public.pilot_codes WHERE code_hash = @h", ("h", hash)))!).Should().Be(winner.Id.Value);
        ctxLoser.ChangeTracker.Entries().Should().BeEmpty("a refused claim leaves nothing staged in the context");
    }

    // ── C3: a refused code does not burn the SMS code; register is closed ────────────────────────

    [Fact]
    public async Task C3_a_refused_pilot_code_leaves_the_sms_code_unburnt_and_usable_with_the_right_one()
    {
        await db.AssertAppRoleIsNotVacuousAsync();
        var app = await StartHostAsync(gateOn: true);
        var client = app.GetTestClient();
        var phone = NewPhone();
        await SeedChallengeAsync(app, phone);

        var noCode = await PostAsync(client, "/user/auth/verify-otp", new { phone, otp = Otp });
        var wrong = await PostAsync(client, "/user/auth/verify-otp", new { phone, otp = Otp, pilotCode = "SS-ABCD-2345" });

        noCode.Status.Should().Be(HttpStatusCode.Forbidden);
        noCode.Body.GetProperty("error").GetString().Should().Be("PILOT_CODE_REQUIRED");
        wrong.Status.Should().Be(HttpStatusCode.Forbidden);
        wrong.Body.GetProperty("error").GetString().Should().Be("PILOT_CODE_INVALID");

        var row = await ChallengeRowAsync(phone);
        row.Status.Should().Be(1, "still Pending: the one-time code was never checked");
        row.Attempts.Should().Be(0);
        (await db.CountAsync("SELECT count(*) FROM public.users WHERE phone = @p", ("p", phone))).Should().Be(0);

        var code = await IssueAsync("burn");
        var ok = await PostAsync(client, "/user/auth/verify-otp", new { phone, otp = Otp, pilotCode = code });

        ok.Status.Should().Be(HttpStatusCode.OK, ok.Body.ToString());
        ok.Body.GetProperty("createdNewUser").GetBoolean().Should().BeTrue();
        (await ChallengeRowAsync(phone)).Status.Should().Be(2, "the very same SMS code, now Consumed");
        output.WriteLine("[EVIDENCE] refused (no code, wrong code) -> challenge still Pending, attempts 0 -> same SMS code accepted with the right pilot code.");
    }

    [Fact]
    public async Task C3_register_is_closed_to_a_stranger_without_a_code_when_the_gate_is_on_and_opens_with_one()
    {
        await db.AssertAppRoleIsNotVacuousAsync();
        var app = await StartHostAsync(gateOn: true, passwordSignUp: true);
        var client = app.GetTestClient();
        var phone = NewPhone();

        var refused = await PostAsync(client, "/user/auth/register", new { phone, password = "a-password-123", displayName = "Test User" });

        refused.Status.Should().Be(HttpStatusCode.Forbidden);
        refused.Body.GetProperty("error").GetString().Should().Be("PILOT_CODE_REQUIRED");
        (await db.CountAsync("SELECT count(*) FROM public.users WHERE phone = @p", ("p", phone))).Should().Be(0);

        var code = await IssueAsync("register");
        var ok = await PostAsync(client, "/user/auth/register", new { phone, password = "a-password-123", displayName = "Test User", pilotCode = code });

        ok.Status.Should().Be(HttpStatusCode.OK, ok.Body.ToString());
        var userId = ok.Body.GetProperty("userId").GetGuid();
        ((Guid)(await db.ScalarAsync("SELECT redeemed_by_user_id FROM public.pilot_codes WHERE code_hash = @h", ("h", HashOf(code))))!).Should().Be(userId);

        var second = await PostAsync(client, "/user/auth/register", new { phone = NewPhone(), password = "a-password-123", displayName = "Other", pilotCode = code });
        second.Status.Should().Be(HttpStatusCode.Forbidden);
        second.Body.GetProperty("error").GetString().Should().Be("PILOT_CODE_USED");
    }

    // ── a code opens one account for life; a returning phone needs no code; P11 ──────────────────

    [Fact]
    public async Task A_new_account_is_stamped_with_who_and_when_and_the_returning_phone_signs_in_with_or_without_the_code()
    {
        await db.AssertAppRoleIsNotVacuousAsync();
        var app = await StartHostAsync(gateOn: true);
        var client = app.GetTestClient();
        var phone = NewPhone();
        var code = await IssueAsync("life");
        await SeedChallengeAsync(app, phone);

        var before = DateTime.UtcNow;
        var first = await PostAsync(client, "/user/auth/verify-otp", new { phone, otp = Otp, pilotCode = code, deviceId = "life-phone" });
        first.Status.Should().Be(HttpStatusCode.OK);
        var userId = first.Body.GetProperty("userId").GetGuid();
        ((Guid)(await db.ScalarAsync("SELECT redeemed_by_user_id FROM public.pilot_codes WHERE code_hash = @h", ("h", HashOf(code))))!).Should().Be(userId);
        ((DateTime)(await db.ScalarAsync("SELECT redeemed_at_utc FROM public.pilot_codes WHERE code_hash = @h", ("h", HashOf(code))))!).Should().BeOnOrAfter(before.AddSeconds(-1));

        await SeedChallengeAsync(app, phone);
        var withoutCode = await PostAsync(client, "/user/auth/verify-otp", new { phone, otp = Otp, deviceId = "life-phone" });
        withoutCode.Status.Should().Be(HttpStatusCode.OK, "a returning farmer needs no code");
        withoutCode.Body.GetProperty("userId").GetGuid().Should().Be(userId);
        withoutCode.Body.GetProperty("createdNewUser").GetBoolean().Should().BeFalse();

        await SeedChallengeAsync(app, phone);
        var withCode = await PostAsync(client, "/user/auth/verify-otp", new { phone, otp = Otp, pilotCode = code, deviceId = "life-phone" });
        withCode.Status.Should().Be(HttpStatusCode.OK, "and typing his own spent code again does not lock him out");

        // A second phone with the same code is refused, and nothing changed on the code.
        var stranger = await PostAsync(client, "/user/auth/start-otp", new { phone = NewPhone(), pilotCode = code });
        stranger.Status.Should().Be(HttpStatusCode.Forbidden);
        stranger.Body.GetProperty("error").GetString().Should().Be("PILOT_CODE_USED");
        ((Guid)(await db.ScalarAsync("SELECT redeemed_by_user_id FROM public.pilot_codes WHERE code_hash = @h", ("h", HashOf(code))))!).Should().Be(userId);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task P11_an_old_style_body_from_a_known_phone_works_with_the_gate_off_and_on_against_the_same_database(bool gateOn)
    {
        await db.AssertAppRoleIsNotVacuousAsync();

        // The account exists from before the gate (made with the gate OFF, as every pilot-eve account was).
        var earlier = await StartHostAsync(gateOn: false);
        var phone = NewPhone();
        await SeedChallengeAsync(earlier, phone);
        var made = await PostAsync(earlier.GetTestClient(), "/user/auth/verify-otp", new { phone, otp = Otp });
        made.Status.Should().Be(HttpStatusCode.OK, "arrange: with the gate off a stranger signs up as always");
        var userId = made.Body.GetProperty("userId").GetGuid();

        var app = await StartHostAsync(gateOn);
        var client = app.GetTestClient();

        // The OLD shape of every request: no pilotCode anywhere.
        var start = await PostAsync(client, "/user/auth/start-otp", new { phone });
        start.Status.Should().Be(HttpStatusCode.OK, start.Body.ToString());
        start.Body.EnumerateObject().Select(p => p.Name).OrderBy(n => n, StringComparer.Ordinal)
            .Should().Equal("expiresAtUtc", "phoneNumberNormalized", "provider", "resendAfterSeconds");

        await SeedChallengeAsync(app, phone);
        var verify = await PostAsync(client, "/user/auth/verify-otp", new { phone, otp = Otp, deviceId = "p11-phone" });
        verify.Status.Should().Be(HttpStatusCode.OK, verify.Body.ToString());
        verify.Body.GetProperty("userId").GetGuid().Should().Be(userId);
        verify.Body.EnumerateObject().Select(p => p.Name).OrderBy(n => n, StringComparer.Ordinal)
            .Should().Equal("accessToken", "accountName", "createdNewUser", "deviceCheckRequired", "expiresAtUtc", "userId");
    }

    [Fact]
    public async Task Ten_wrong_codes_in_an_hour_close_the_door_with_429_on_the_real_stack()
    {
        await db.AssertAppRoleIsNotVacuousAsync();
        var app = await StartHostAsync(gateOn: true);
        var client = app.GetTestClient();

        for (var i = 0; i < 10; i++)
        {
            var wrong = await PostAsync(client, "/user/auth/start-otp", new { phone = NewPhone(), pilotCode = $"SS-WRNG-{i:0000}" });
            wrong.Status.Should().Be(HttpStatusCode.Forbidden);
        }

        var code = await IssueAsync("limit");
        var blocked = await PostAsync(client, "/user/auth/start-otp", new { phone = NewPhone(), pilotCode = code });

        blocked.Status.Should().Be((HttpStatusCode)429);
        blocked.Body.GetProperty("error").GetString().Should().Be("otp.rate_limited_pilot_code");
        (await db.CountAsync("SELECT count(*) FROM public.pilot_codes WHERE code_hash = @h AND status = 0", ("h", HashOf(code))))
            .Should().Be(1, "the code was never touched");
    }

    // ── the migration's Down() ───────────────────────────────────────────────────────────────────

    [Fact]
    public async Task Down_refuses_while_any_code_exists_and_removes_only_the_table_when_none_does()
    {
        var maintenance = await PurveshDemoReseedHarness.MaintenanceConnectionAsync();
        var name = PurveshDemoReseedHarness.NewDatabaseName("pilotcodesdown");
        await PurveshDemoReseedHarness.CreateDatabaseAsync(maintenance, name);
        try
        {
            var conn = PurveshDemoReseedHarness.SuperuserConnFor(maintenance, name);
            await using (var ctx = new UserDbContext(PurveshDemoReseedHarness.UserOptions(conn)))
            {
                await ctx.Database.MigrateAsync();
            }

            await PurveshDemoReseedHarness.ExecAsync(conn,
                "INSERT INTO public.pilot_codes (id, code_hash, batch_label, status, created_at_utc) VALUES (gen_random_uuid(), repeat('9', 64), 'down', 0, now())");

            const string previous = "20261127041000_AddPersonIdentityProfile";
            await using (var ctx = new UserDbContext(PurveshDemoReseedHarness.UserOptions(conn)))
            {
                var down = async () => await ctx.GetService<IMigrator>().MigrateAsync(previous);
                (await down.Should().ThrowAsync<Exception>()).Which.ToString().Should().Contain("pilot code");
            }

            (await PurveshDemoReseedHarness.CountAsync(conn, "SELECT count(*) FROM public.pilot_codes")).Should().Be(1, "the refused rollback lost nothing");
            (await PurveshDemoReseedHarness.CountAsync(conn, "SELECT count(*) FROM public.__ef_migrations WHERE \"MigrationId\" LIKE '%AddPilotCodes'")).Should().Be(1, "and the migration still counts as applied");

            await PurveshDemoReseedHarness.ExecAsync(conn, "DELETE FROM public.pilot_codes");
            await using (var ctx = new UserDbContext(PurveshDemoReseedHarness.UserOptions(conn)))
            {
                await ctx.GetService<IMigrator>().MigrateAsync(previous);
            }

            (await PurveshDemoReseedHarness.ScalarAsync(conn, "SELECT to_regclass('public.pilot_codes')::text")).Should().Be(DBNull.Value, "an empty table is dropped");
            (await PurveshDemoReseedHarness.CountAsync(conn, "SELECT count(*) FROM public.users")).Should().BeGreaterThanOrEqualTo(0);
            (await PurveshDemoReseedHarness.ScalarAsync(conn, "SELECT to_regclass('public.user_identity_profiles')::text")).Should().Be("user_identity_profiles", "nothing else was touched");

            await using (var ctx = new UserDbContext(PurveshDemoReseedHarness.UserOptions(conn)))
            {
                await ctx.Database.MigrateAsync();
            }

            (await PurveshDemoReseedHarness.ScalarAsync(conn, "SELECT to_regclass('public.pilot_codes')::text")).Should().Be("pilot_codes", "and it migrates up again");
        }
        finally
        {
            await PurveshDemoReseedHarness.DropDatabaseAsync(maintenance, name);
        }
    }

    // ── plumbing ─────────────────────────────────────────────────────────────────────────────────

    private async Task<string> IssueAsync(string batch)
    {
        var code = PilotCodeFormat.Generate();
        await db.ExecAsync(
            "INSERT INTO public.pilot_codes (id, code_hash, batch_label, status, created_at_utc) VALUES (gen_random_uuid(), @h, @b, 0, now())",
            ("h", HashOf(code)), ("b", batch));
        return code;
    }

    private static string HashOf(string code) => PilotCodeFormat.Hash(code, Pepper);

    private UserDbContext NewUserContext() => new(PurveshDemoReseedHarness.UserOptions(db.AppConn));

    private static DomainUser NewUser() => DomainUser.RegisterViaOtp(
        new AgriSync.SharedKernel.Contracts.Ids.UserId(Guid.NewGuid()), DomainPhone.Create(NewPhone()), "Test Person", "unusable-hash", DateTime.UtcNow);

    private static async Task<object?> ScalarAsync(NpgsqlConnection conn, string sql)
    {
        await using var cmd = conn.CreateCommand();
        cmd.CommandText = sql;
        return await cmd.ExecuteScalarAsync();
    }

    private static async Task<int> ExecAsync(NpgsqlConnection conn, string sql, params (string Name, object Value)[] args)
    {
        await using var cmd = conn.CreateCommand();
        cmd.CommandText = sql;
        foreach (var (n, v) in args)
        {
            cmd.Parameters.AddWithValue(n, v);
        }

        return await cmd.ExecuteNonQueryAsync();
    }

    private async Task<(int Status, int Attempts)> ChallengeRowAsync(string phone)
    {
        await using var conn = new NpgsqlConnection(db.SuperuserConn);
        await conn.OpenAsync();
        await using var cmd = conn.CreateCommand();
        cmd.CommandText = "SELECT status, attempt_count FROM public.otp_challenges WHERE phone_number_normalized = @p ORDER BY created_at_utc DESC LIMIT 1";
        cmd.Parameters.AddWithValue("p", phone);
        await using var reader = await cmd.ExecuteReaderAsync();
        (await reader.ReadAsync()).Should().BeTrue();
        return (reader.GetInt32(0), reader.GetInt32(1));
    }

    /// <summary>The SMS code, put in the challenge table as the sender would (the SMS itself is the dev stub).</summary>
    private static async Task SeedChallengeAsync(WebApplication app, string phone)
    {
        await using var scope = app.Services.CreateAsyncScope();
        var sp = scope.ServiceProvider;
        sp.GetRequiredService<TenantContext>().ElevateToAdminCrossTenant();
        var otps = sp.GetRequiredService<IOtpChallengeRepository>();
        var pending = await otps.GetPendingByPhoneAsync(phone, OtpPurpose.FarmerApp);   // the 10 Dec join: the OTP port is per door (CR-3 S-A1)
        pending?.ExpireManually(DateTime.UtcNow);
        await otps.AddAsync(OtpChallenge.Issue(Guid.NewGuid(), phone, sp.GetRequiredService<IPasswordHasher>().Hash(Otp), DateTime.UtcNow, TimeSpan.FromMinutes(10), 5));
        await otps.SaveChangesAsync();
    }

    private static async Task<(HttpStatusCode Status, JsonElement Body)> PostAsync(HttpClient client, string url, object body)
    {
        using var response = await client.PostAsJsonAsync(url, body);
        var raw = await response.Content.ReadAsStringAsync();
        JsonElement json = default;
        if (!string.IsNullOrWhiteSpace(raw))
        {
            try
            {
                json = JsonDocument.Parse(raw).RootElement.Clone();
            }
            catch (JsonException)
            {
                // not JSON
            }
        }

        return (response.StatusCode, json);
    }

    /// <summary>The sign-in and ShramSafal routes in Program.cs's order (auth → gate → authorization → tenant), on this class's scratch database as agrisync_app.</summary>
    private async Task<WebApplication> StartHostAsync(bool gateOn, bool passwordSignUp = false)
    {
        var builder = WebApplication.CreateBuilder(new WebApplicationOptions { EnvironmentName = "Testing" });
        builder.WebHost.UseTestServer();
        builder.Configuration.AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["ConnectionStrings:ShramSafalDb"] = db.AppConn,
            ["ConnectionStrings:UserDb"] = db.AppConn,
            ["ConnectionStrings:AccountsDb"] = db.AppConn,
            ["ConnectionStrings:ShramSafalDb_Migration"] = db.SuperuserConn,
            ["ShramSafal:Storage:DataDirectory"] = Path.Combine(Path.GetTempPath(), "agrisync-pilotcodes", Guid.NewGuid().ToString("N")),
            ["Jwt:Issuer"] = "AgriSync",
            ["Jwt:Audience"] = "AgriSync.Clients",
            ["Jwt:SigningKey"] = JwtSigningKey,
            ["Jwt:AccessTokenMinutes"] = "15",
            ["Msg91:UseDevStub"] = "true",
            ["Auth:PilotCodesRequired"] = gateOn ? "true" : "false",
            ["Auth:PilotCodePepper"] = gateOn ? Pepper : string.Empty,
            ["Auth:AllowPasswordRegistration"] = passwordSignUp ? "true" : "false",
        });

        builder.Services.AddBuildingBlocks();
        builder.Services.AddAnalytics(o => o.UseInMemoryDatabase($"pilotcodes-analytics-{Guid.NewGuid()}"));
        builder.Services.AddUserApi(builder.Configuration);
        builder.Services.AddAccountsInfrastructure(builder.Configuration);
        builder.Services.AddShramSafalApi(builder.Configuration);

        var app = builder.Build();
        app.UseAuthentication();
        app.UseDeviceCheckGate();
        app.UseAuthorization();
        app.UseMiddleware<TenantTransactionMiddleware>();
        app.MapUserApi();
        app.MapShramSafalApi();
        await app.StartAsync();
        _hosts.Add(app);
        return app;
    }
}
