// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (R14 B5-server; D-218 + D-223, round 2 card 8 = B)
//
// The consent-on-file check on a REAL Postgres, as agrisync_app (doctrine E3 first: neither superuser nor BYPASSRLS):
//   - the composition root's ConsentOnFileReader reads ssf.consent_grant_events under the person's own RLS identity, and names a
//     version ONLY when his newest row is a CORE_DPDP_CONSENT_LINKED grant of an asked version (rule 4);
//   - A_check_writes_no_row: POST /user/auth/consent-check through the real routes (Program.cs order) changes no row anywhere: the
//     row counts of ssf.consent_grant_events and public.otp_challenges, and a whole-database snapshot, are the same after (rule 5).
// Run only against a THROWAWAY server named by REQUIRES_POSTGRES_ROOT_CONN.
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text.Json;
using System.Threading.Tasks;
using Accounts.Infrastructure;
using AgriSync.Bootstrapper.Adapters;
using AgriSync.BuildingBlocks;
using AgriSync.BuildingBlocks.Analytics;
using AgriSync.BuildingBlocks.Auth.DeviceCheck;
using AgriSync.BuildingBlocks.Persistence;
using AgriSync.SharedKernel.Contracts.Ids;
using FluentAssertions;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.TestHost;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using ShramSafal.Api;
using ShramSafal.Infrastructure.Persistence;
using ShramSafal.Sync.IntegrationTests.Labour;
using ShramSafal.Sync.IntegrationTests.Pilot;
using User.Api;
using User.Application.Ports;
using User.Infrastructure.Persistence;
using Xunit;
using Xunit.Abstractions;
using DomainPhone = global::User.Domain.Identity.PhoneNumber;
using DomainUser = global::User.Domain.Identity.User;

namespace ShramSafal.Sync.IntegrationTests.Consent;

[Trait("Category", "RequiresPostgres")]
public sealed class ConsentOnFileReaderTests(PilotCodesDatabase db, ITestOutputHelper output)
    : IClassFixture<PilotCodesDatabase>, IAsyncLifetime
{
    private const string Current = "core-notice-2026-12-01";
    private const string Older = "core-notice-2026-08-16";
    private static readonly string[] Asked = [Current, Older];
    private static readonly string JwtSigningKey = Convert.ToBase64String(RandomNumberGenerator.GetBytes(48)); // per-run, never a literal
    private static readonly string Pepper = Convert.ToBase64String(RandomNumberGenerator.GetBytes(48));        // per-run, never a literal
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

    // ── rule 4: the ledger, read under his own identity ──────────────────────────────────────────

    [Fact]
    public async Task Linked_granted_consent_for_an_asked_version_answers_that_version()
    {
        await db.AssertAppRoleIsNotVacuousAsync();
        var person = Guid.NewGuid();
        await InsertConsentAsync(null, "CORE_DPDP_CONSENT_GRANTED", Current, "Granted", Minutes(-10), session: "sess-" + person.ToString("N"));
        await InsertConsentAsync(person, "CORE_DPDP_CONSENT_LINKED", Current, "Granted", Minutes(-9), session: "sess-" + person.ToString("N"));

        (await ReadAsync(person, Asked)).Should().Be(Current);
        output.WriteLine("[EVIDENCE] as agrisync_app under his own user scope: the linked grant names " + Current);
    }

    [Fact]
    public async Task An_unlinked_acceptance_is_not_on_file()
    {
        await db.AssertAppRoleIsNotVacuousAsync();

        // Accepted on a phone but never signed in: the GRANTED row has no user (and is readable by nobody).
        var neverSignedIn = Guid.NewGuid();
        await InsertConsentAsync(null, "CORE_DPDP_CONSENT_GRANTED", Current, "Granted", Minutes(-5));
        (await ReadAsync(neverSignedIn, Asked)).Should().BeNull();

        // Even a GRANTED row that carries his id is not the link that a finished sign-in writes.
        var grantedOnly = Guid.NewGuid();
        await InsertConsentAsync(grantedOnly, "CORE_DPDP_CONSENT_GRANTED", Current, "Granted", Minutes(-5));
        (await ReadAsync(grantedOnly, Asked)).Should().BeNull("only a CORE_DPDP_CONSENT_LINKED row is on file");
    }

    [Fact]
    public async Task A_version_not_asked_answers_not_known()
    {
        var person = Guid.NewGuid();
        await InsertConsentAsync(person, "CORE_DPDP_CONSENT_LINKED", Older, "Granted", Minutes(-5));

        (await ReadAsync(person, [Current])).Should().BeNull("an older, materially changed wording is asked again");
        (await ReadAsync(person, [Current, Older])).Should().Be(Older);
    }

    [Fact]
    public async Task A_later_withdrawal_answers_not_known()
    {
        var person = Guid.NewGuid();
        await InsertConsentAsync(person, "CORE_DPDP_CONSENT_LINKED", Current, "Granted", Minutes(-30));
        await InsertConsentAsync(person, "CORE_DPDP_CONSENT_WITHDRAWN", Current, "Withdrawn", Minutes(-1));

        (await ReadAsync(person, Asked)).Should().BeNull("his newest row withdraws the grant");
    }

    [Fact]
    public async Task Any_newer_row_that_is_not_a_linked_grant_answers_not_known()
    {
        // Fail closed: whatever kind of row comes after the link (a denial, an unknown kind), the check does not say yes.
        var person = Guid.NewGuid();
        await InsertConsentAsync(person, "CORE_DPDP_CONSENT_LINKED", Current, "Granted", Minutes(-30));
        await InsertConsentAsync(person, "SOME_LATER_DECISION", Current, "Denied", Minutes(-2));

        (await ReadAsync(person, Asked)).Should().BeNull();
    }

    [Fact]
    public async Task A_relink_after_a_withdrawal_answers_the_relinked_version()
    {
        var person = Guid.NewGuid();
        await InsertConsentAsync(person, "CORE_DPDP_CONSENT_LINKED", Older, "Granted", Minutes(-60));
        await InsertConsentAsync(person, "CORE_DPDP_CONSENT_WITHDRAWN", Older, "Withdrawn", Minutes(-30));
        await InsertConsentAsync(person, "CORE_DPDP_CONSENT_LINKED", Current, "Granted", Minutes(-1));

        (await ReadAsync(person, Asked)).Should().Be(Current, "the newest row is what counts");
    }

    // ── the tie rule (ConsentOnFileReader.Decide): rows at the SAME newest instant count together ────
    //
    // Verifier follow-up B001. Each case is written for two people, once with the linked grant inserted first and once with
    // it inserted last, so a reader that judged only ONE of the tied rows (whichever the database returns first) answers a
    // version for at least one of them, and the test fails.

    [Fact]
    public async Task A_linked_grant_tied_with_a_withdrawal_at_the_same_instant_answers_not_known()
    {
        await db.AssertAppRoleIsNotVacuousAsync();
        var at = WholeSecond(Minutes(-5));
        var grantFirst = Guid.NewGuid();
        await InsertConsentAsync(grantFirst, "CORE_DPDP_CONSENT_LINKED", Current, "Granted", at);
        await InsertConsentAsync(grantFirst, "CORE_DPDP_CONSENT_WITHDRAWN", Current, "Withdrawn", at);
        var grantLast = Guid.NewGuid();
        await InsertConsentAsync(grantLast, "CORE_DPDP_CONSENT_WITHDRAWN", Current, "Withdrawn", at);
        await InsertConsentAsync(grantLast, "CORE_DPDP_CONSENT_LINKED", Current, "Granted", at);

        (await ReadAsync(grantFirst, Asked)).Should().BeNull("a withdrawal at the same instant is newest too: fail closed");
        (await ReadAsync(grantLast, Asked)).Should().BeNull("a withdrawal at the same instant is newest too: fail closed");
    }

    [Fact]
    public async Task A_linked_grant_tied_with_a_granted_row_of_another_kind_answers_not_known()
    {
        // "Another purpose": a granted row that is not the core link, at the same instant, is not a core consent on file.
        var at = WholeSecond(Minutes(-5));
        var grantFirst = Guid.NewGuid();
        await InsertConsentAsync(grantFirst, "CORE_DPDP_CONSENT_LINKED", Current, "Granted", at);
        await InsertConsentAsync(grantFirst, "MARKETING_CONSENT_GRANTED", Current, "Granted", at, purpose: "MARKETING");
        var grantLast = Guid.NewGuid();
        await InsertConsentAsync(grantLast, "MARKETING_CONSENT_GRANTED", Current, "Granted", at, purpose: "MARKETING");
        await InsertConsentAsync(grantLast, "CORE_DPDP_CONSENT_LINKED", Current, "Granted", at);

        (await ReadAsync(grantFirst, Asked)).Should().BeNull();
        (await ReadAsync(grantLast, Asked)).Should().BeNull();
    }

    [Fact]
    public async Task Two_linked_grants_of_different_versions_at_the_same_instant_answer_not_known()
    {
        // Both versions asked, both linked and granted, same instant: which one he agreed to last cannot be told, so neither.
        var at = WholeSecond(Minutes(-5));
        var currentFirst = Guid.NewGuid();
        await InsertConsentAsync(currentFirst, "CORE_DPDP_CONSENT_LINKED", Current, "Granted", at);
        await InsertConsentAsync(currentFirst, "CORE_DPDP_CONSENT_LINKED", Older, "Granted", at);
        var olderFirst = Guid.NewGuid();
        await InsertConsentAsync(olderFirst, "CORE_DPDP_CONSENT_LINKED", Older, "Granted", at);
        await InsertConsentAsync(olderFirst, "CORE_DPDP_CONSENT_LINKED", Current, "Granted", at);

        (await ReadAsync(currentFirst, Asked)).Should().BeNull();
        (await ReadAsync(olderFirst, Asked)).Should().BeNull();
    }

    [Fact]
    public async Task Two_linked_grants_of_the_same_version_at_the_same_instant_answer_that_version()
    {
        // The tie rule refuses disagreement, not repetition: the same grant written twice is still that grant.
        var at = WholeSecond(Minutes(-5));
        var person = Guid.NewGuid();
        await InsertConsentAsync(person, "CORE_DPDP_CONSENT_LINKED", Current, "Granted", at);
        await InsertConsentAsync(person, "CORE_DPDP_CONSENT_LINKED", Current, "Granted", at);

        (await ReadAsync(person, Asked)).Should().Be(Current);
    }

    [Fact]
    public async Task Another_persons_linked_grant_is_never_his_answer()
    {
        var a = Guid.NewGuid();
        var b = Guid.NewGuid();
        await InsertConsentAsync(b, "CORE_DPDP_CONSENT_LINKED", Current, "Granted", Minutes(-5));

        (await ReadAsync(a, Asked)).Should().BeNull();
        (await ReadAsync(b, Asked)).Should().Be(Current);
    }

    [Fact]
    public async Task Without_his_own_scope_the_app_role_sees_no_consent_row()
    {
        // Why the reader must run inside RlsIdentityScope.RunAsUserAsync: the table is FORCE-RLS, self-only.
        var person = Guid.NewGuid();
        await InsertConsentAsync(person, "CORE_DPDP_CONSENT_LINKED", Current, "Granted", Minutes(-5));

        await using var ssf = new ShramSafalDbContext(PurveshDemoReseedHarness.SsfOptions(db.AppConn));
        (await ssf.ConsentGrantEvents.AsNoTracking().CountAsync(e => e.UserId == person)).Should().Be(0);
        (await ReadAsync(person, Asked)).Should().Be(Current);
    }

    [Fact]
    public async Task The_reader_writes_no_row()
    {
        var person = Guid.NewGuid();
        await InsertConsentAsync(person, "CORE_DPDP_CONSENT_LINKED", Current, "Granted", Minutes(-5));
        var before = await PurveshDemoReseedHarness.SnapshotAsync(db.SuperuserConn);

        (await ReadAsync(person, Asked)).Should().Be(Current);
        (await ReadAsync(Guid.NewGuid(), Asked)).Should().BeNull();

        var after = await PurveshDemoReseedHarness.SnapshotAsync(db.SuperuserConn);
        PurveshDemoReseedHarness.Diff(before, after).Should().BeEmpty();
    }

    // ── rule 5, through the real route ───────────────────────────────────────────────────────────

    [Fact]
    public async Task A_check_writes_no_row()
    {
        await db.AssertAppRoleIsNotVacuousAsync();
        var app = await StartHostAsync(gateOn: true);
        var client = app.GetTestClient();

        var agreed = await SeedUserAsync();
        await InsertConsentAsync(agreed.Id, "CORE_DPDP_CONSENT_LINKED", Current, "Granted", Minutes(-5));
        var never = await SeedUserAsync();

        var consentRows = await db.CountAsync("SELECT count(*) FROM ssf.consent_grant_events");
        var otpRows = await db.CountAsync("SELECT count(*) FROM public.otp_challenges");
        var before = await PurveshDemoReseedHarness.SnapshotAsync(db.SuperuserConn);

        var yes = await PostAsync(client, new { phone = agreed.Phone, noticeVersions = Asked });
        var no = await PostAsync(client, new { phone = never.Phone, noticeVersions = Asked });
        var stranger = await PostAsync(client, new { phone = NewPhone(), noticeVersions = Asked });

        yes.Status.Should().Be(HttpStatusCode.OK, yes.Raw);
        yes.Body.GetProperty("agreedVersion").GetString().Should().Be(Current);
        no.Status.Should().Be(HttpStatusCode.OK, no.Raw);
        no.Body.GetProperty("agreedVersion").ValueKind.Should().Be(JsonValueKind.Null);
        stranger.Raw.Should().Be(no.Raw, "an unknown number gets the same answer as a person who never agreed");

        (await db.CountAsync("SELECT count(*) FROM ssf.consent_grant_events")).Should().Be(consentRows, "the check writes no consent row");
        (await db.CountAsync("SELECT count(*) FROM public.otp_challenges")).Should().Be(otpRows, "the check sends no SMS and makes no challenge");
        var after = await PurveshDemoReseedHarness.SnapshotAsync(db.SuperuserConn);
        var diff = PurveshDemoReseedHarness.Diff(before, after);
        diff.Should().BeEmpty("no row in any app schema changes ({0})", string.Join(", ", diff.Select(d => d.Table)));
        output.WriteLine($"[EVIDENCE] three checks (agreed, never agreed, stranger): 200 {Current} / null / null; "
            + $"consent rows {consentRows} -> {consentRows}, otp rows {otpRows} -> {otpRows}, whole-database diff empty");
    }

    [Fact]
    public async Task Pilot_codes_off_the_route_answers_null_even_for_a_linked_grant()
    {
        var app = await StartHostAsync(gateOn: false);
        var agreed = await SeedUserAsync();
        await InsertConsentAsync(agreed.Id, "CORE_DPDP_CONSENT_LINKED", Current, "Granted", Minutes(-5));

        var reply = await PostAsync(app.GetTestClient(), new { phone = agreed.Phone, noticeVersions = Asked });

        reply.Status.Should().Be(HttpStatusCode.OK, reply.Raw);
        reply.Body.GetProperty("agreedVersion").ValueKind.Should().Be(JsonValueKind.Null);
    }

    // ── helpers ──────────────────────────────────────────────────────────────────────────────────

    private static DateTime Minutes(int delta) => DateTime.UtcNow.AddMinutes(delta);

    /// <summary>The instant cut to the whole second, so two rows given it are stored as exactly the same timestamp.</summary>
    private static DateTime WholeSecond(DateTime at) => new(at.Ticks - (at.Ticks % TimeSpan.TicksPerSecond), DateTimeKind.Utc);

    private static string NewPhone() => "93" + (30_000_000 + System.Threading.Interlocked.Increment(ref _phoneCounter)).ToString();

    private async Task<string?> ReadAsync(Guid userId, IReadOnlyCollection<string> versions)
    {
        await using var ssf = new ShramSafalDbContext(PurveshDemoReseedHarness.SsfOptions(db.AppConn));
        return await new ConsentOnFileReader(ssf).FindAgreedNoticeVersionAsync(new UserId(userId), versions);
    }

    /// <summary>One ledger row, written on the owner connection (the app role may insert only a row with no user or its own).</summary>
    private Task InsertConsentAsync(
        Guid? userId, string eventType, string noticeVersion, string status, DateTime recordedAtUtc, string? session = null, string purpose = "CORE") =>
        db.ExecAsync(
            """
            INSERT INTO ssf.consent_grant_events ("Id", event_type, user_id, pre_registration_session_id, notice_version,
                privacy_policy_version, terms_version, displayed_language, accepted_purpose_codes, data_category_codes, source,
                app_version, notice_hash, status, recorded_at_utc)
            VALUES (@id, @type, @uid, @session, @notice, 'privacy-test', 'terms-test', 'mr', @purpose, 'IDENTITY', 'App',
                '1.0.0-test', @hash, @status, @at)
            """,
            ("id", Guid.NewGuid()), ("type", eventType), ("uid", (object?)userId ?? DBNull.Value),
            ("session", session ?? "sess-" + Guid.NewGuid().ToString("N")), ("notice", noticeVersion), ("purpose", purpose),
            ("hash", "sha256:" + new string('a', 64)), ("status", status), ("at", recordedAtUtc));

    private async Task<(Guid Id, string Phone)> SeedUserAsync()
    {
        var phone = NewPhone();
        var user = DomainUser.RegisterViaOtp(new UserId(Guid.NewGuid()), DomainPhone.Create(phone), "Test Person", "unusable-hash", DateTime.UtcNow);
        await using var ctx = new UserDbContext(PurveshDemoReseedHarness.UserOptions(db.SuperuserConn));
        await ctx.Users.AddAsync(user);
        await ctx.SaveChangesAsync();
        return (user.Id.Value, phone);
    }

    private static async Task<(HttpStatusCode Status, JsonElement Body, string Raw)> PostAsync(System.Net.Http.HttpClient client, object body)
    {
        using var response = await client.PostAsJsonAsync("/user/auth/consent-check", body);
        var raw = await response.Content.ReadAsStringAsync();
        var json = string.IsNullOrWhiteSpace(raw) ? default : JsonDocument.Parse(raw).RootElement.Clone();
        return (response.StatusCode, json, raw);
    }

    /// <summary>The sign-in and ShramSafal routes in Program.cs's order, on this class's scratch database as agrisync_app, with the
    /// composition root's reader registered as Program.cs registers it.</summary>
    private async Task<WebApplication> StartHostAsync(bool gateOn)
    {
        var builder = WebApplication.CreateBuilder(new WebApplicationOptions { EnvironmentName = "Testing" });
        builder.WebHost.UseTestServer();
        builder.Configuration.AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["ConnectionStrings:ShramSafalDb"] = db.AppConn,
            ["ConnectionStrings:UserDb"] = db.AppConn,
            ["ConnectionStrings:AccountsDb"] = db.AppConn,
            ["ConnectionStrings:ShramSafalDb_Migration"] = db.SuperuserConn,
            ["ShramSafal:Storage:DataDirectory"] = Path.Combine(Path.GetTempPath(), "agrisync-consentcheck", Guid.NewGuid().ToString("N")),
            ["Jwt:Issuer"] = "AgriSync",
            ["Jwt:Audience"] = "AgriSync.Clients",
            ["Jwt:SigningKey"] = JwtSigningKey,
            ["Jwt:AccessTokenMinutes"] = "15",
            ["Msg91:UseDevStub"] = "true",
            ["Auth:PilotCodesRequired"] = gateOn ? "true" : "false",
            ["Auth:PilotCodePepper"] = gateOn ? Pepper : string.Empty,
        });

        builder.Services.AddBuildingBlocks();
        // The real analytics rail on this database, so an event written by the check would show in the whole-database diff.
        builder.Services.AddAnalytics(o => o.UseNpgsql(db.AppConn));
        builder.Services.AddUserApi(builder.Configuration);
        builder.Services.AddAccountsInfrastructure(builder.Configuration);
        builder.Services.AddShramSafalApi(builder.Configuration);
        builder.Services.AddScoped<IConsentOnFileReader, ConsentOnFileReader>();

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
