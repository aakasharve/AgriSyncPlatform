// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (R14 B5-server; D-218 + D-223, round 2 card 8 = B)
// POST /user/auth/consent-check on the REAL route and handler (TestServer, no sign-in). Only the persistence ports and the ledger
// reader are in memory; the reader's ledger rules and "writes nothing" are proven on real Postgres
// (ShramSafal.Sync.IntegrationTests/Consent/ConsentOnFileReaderTests.cs).
using System.Text.Json;
using FluentAssertions;
using User.Application.UseCases.Auth.ConsentCheck;
using Xunit;

namespace User.Api.Tests.Auth;

public sealed class ConsentCheckRouteTests : IAsyncLifetime
{
    private const string Route = "/user/auth/consent-check";
    private const string Current = "core-notice-2026-12-01";

    private static readonly IReadOnlyDictionary<string, string?> GateOn = new Dictionary<string, string?>
    {
        ["Auth:PilotCodesRequired"] = "true",
        ["Auth:PilotCodePepper"] = "consent-check-route-pepper-" + new string('x', 24),
    };

    private readonly AuthRouteHost _on = new(GateOn);
    private readonly AuthRouteHost _off = new();

    public async Task InitializeAsync()
    {
        await _on.InitializeAsync();
        await _off.InitializeAsync();
    }

    public async Task DisposeAsync()
    {
        await _on.DisposeAsync();
        await _off.DisposeAsync();
    }

    private static string[] KeysOf(JsonElement body) =>
        body.EnumerateObject().Select(p => p.Name).OrderBy(n => n, StringComparer.Ordinal).ToArray();

    private static object Body(string phone, params string[] versions) => new { phone, noticeVersions = versions.Length == 0 ? new[] { Current } : versions };

    [Fact]
    public async Task A_known_person_who_agreed_gets_200_with_that_version_and_no_sign_in_is_needed()
    {
        var (phone, userId) = _on.SeedUser();
        _on.ConsentOnFile.Agree(userId, Current);

        var reply = await _on.PostAsync(Route, Body(phone), platformHeader: null, origin: null);

        reply.Status.Should().Be(200, reply.Raw);
        KeysOf(reply.Body).Should().Equal("agreedVersion");
        reply.Body.GetProperty("agreedVersion").GetString().Should().Be(Current);
        reply.SetCookies.Should().BeEmpty("the check signs nobody in and sets nothing");
    }

    [Fact]
    public async Task An_unknown_number_and_a_person_who_never_agreed_get_the_same_200_shape()
    {
        var (neverAgreed, _) = _on.SeedUser();

        var unknown = await _on.PostAsync(Route, Body(AuthRouteHost.NewPhone()), null, null);
        var known = await _on.PostAsync(Route, Body(neverAgreed), null, null);

        unknown.Status.Should().Be(200, unknown.Raw);
        known.Status.Should().Be(200, known.Raw);
        unknown.Raw.Should().Be(known.Raw, "the answer must not tell an unknown number from a person who never agreed");
        unknown.Body.GetProperty("agreedVersion").ValueKind.Should().Be(JsonValueKind.Null);
    }

    [Fact]
    public async Task Pilot_codes_off_answers_null_even_for_a_person_who_agreed_and_reads_no_ledger()
    {
        var (phone, userId) = _off.SeedUser();
        _off.ConsentOnFile.Agree(userId, Current);

        var reply = await _off.PostAsync(Route, Body(phone), null, null);

        reply.Status.Should().Be(200, reply.Raw);
        reply.Body.GetProperty("agreedVersion").ValueKind.Should().Be(JsonValueKind.Null);
        _off.ConsentOnFile.Reads.Should().Be(0);
    }

    [Theory]
    [InlineData("")]
    [InlineData("12345")]
    [InlineData("not-a-number")]
    public async Task An_invalid_phone_is_400_as_start_otp(string phone)
    {
        var reply = await _on.PostAsync(Route, Body(phone), null, null);

        reply.Status.Should().Be(400, reply.Raw);
        if (phone.Length > 0)
        {
            reply.Raw.Should().NotContain(phone, "the number is never echoed back");
        }
    }

    [Fact]
    public async Task A_version_list_out_of_bounds_is_400()
    {
        var (phone, _) = _on.SeedUser();
        var tooMany = Enumerable.Range(0, ConsentCheckHandler.MaxNoticeVersions + 1).Select(i => $"v-{i}").ToArray();

        (await _on.PostAsync(Route, new { phone, noticeVersions = Array.Empty<string>() }, null, null)).Status.Should().Be(400);
        (await _on.PostAsync(Route, new { phone, noticeVersions = tooMany }, null, null)).Status.Should().Be(400);
        (await _on.PostAsync(Route, new { phone, noticeVersions = new[] { new string('v', 65) } }, null, null)).Status.Should().Be(400);
        (await _on.PostAsync(Route, new { phone }, null, null)).Status.Should().Be(400);
    }

    [Fact]
    public async Task Over_the_budget_is_refused_429()
    {
        var (phone, userId) = _on.SeedUser();
        _on.ConsentOnFile.Agree(userId, Current);

        for (var i = 0; i < ConsentCheckHandler.MaxChecksPerWindow; i++)
        {
            (await _on.PostAsync(Route, Body(phone), null, null)).Status.Should().Be(200, $"check {i + 1} is within the budget");
        }

        var refused = await _on.PostAsync(Route, Body(phone), null, null);

        refused.Status.Should().Be(429, refused.Raw);
        refused.Body.GetProperty("error").GetString().Should().Be("consent_check.rate_limited");
        refused.Raw.Should().NotContain(phone);
        refused.Raw.Should().NotContain(Current, "a refusal never carries the answer");
    }
}
