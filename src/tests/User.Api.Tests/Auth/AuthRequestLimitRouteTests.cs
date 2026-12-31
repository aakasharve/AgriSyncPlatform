// spec: r14-test-build-review-repair-plan-2026-12-14 (R17 release review item 18: "all /user/auth/* share 10 requests/min per IP").
//
// The REAL sign-in routes on a TestServer (AuthRouteHost, production limit sizes). Every request here comes from one network (the
// test server's, no address), as a village Wi-Fi or a carrier's shared address would: the tight limits are per phone number,
// and only code SENDS are bounded per network.
using System.Text.Json;
using FluentAssertions;
using User.Api.Endpoints;
using Xunit;

namespace User.Api.Tests.Auth;

public sealed class AuthRequestLimitRouteTests : IAsyncLifetime
{
    private const string Verify = "/user/auth/verify-otp";
    private const string Start = "/user/auth/start-otp";

    private static readonly AuthRequestLimitOptions Production = new();

    private readonly AuthRouteHost _host = new();

    public Task InitializeAsync() => _host.InitializeAsync();

    public Task DisposeAsync() => _host.DisposeAsync();

    private static string ErrorOf(AuthRouteHost.Reply reply) =>
        reply.Body.ValueKind == JsonValueKind.Object && reply.Body.TryGetProperty("error", out var e) ? e.GetString()! : "";

    private static string MessageOf(AuthRouteHost.Reply reply) =>
        reply.Body.ValueKind == JsonValueKind.Object && reply.Body.TryGetProperty("message", out var m) ? m.GetString()! : "";

    [Fact]
    public void The_production_sizes_are_the_ones_explained_in_the_commit()
    {
        Production.PerPhonePermitLimit.Should().Be(20);
        Production.PerPhoneWindow.Should().Be(TimeSpan.FromMinutes(1));
        Production.CodeSendsPerNetworkPermitLimit.Should().Be(10, "the old per-address bound on start-otp, kept for SMS");
        Production.CodeSendsPerNetworkWindow.Should().Be(TimeSpan.FromMinutes(1));
    }

    [Fact]
    public async Task Thirty_farmers_on_one_network_each_get_their_own_budget()
    {
        // Before: the 11th call from the network was refused, whoever made it. Three calls each for 30 numbers is 90 calls.
        for (var farmer = 0; farmer < 30; farmer++)
        {
            var phone = AuthRouteHost.NewPhone();
            for (var call = 0; call < 3; call++)
            {
                var reply = await _host.PostAsync(Verify, new { phone, otp = "000000" }, platformHeader: null, origin: null);
                reply.Status.Should().NotBe(429, $"farmer {farmer}, call {call}: {reply.Raw}");
            }
        }
    }

    [Fact]
    public async Task One_number_past_its_limit_is_refused_with_429_and_the_existing_code_while_the_next_number_is_not()
    {
        var phone = AuthRouteHost.NewPhone();
        for (var i = 0; i < Production.PerPhonePermitLimit; i++)
        {
            (await _host.PostAsync(Verify, new { phone, otp = "000000" }, null, null)).Status.Should().NotBe(429);
        }

        var refused = await _host.PostAsync(Verify, new { phone, otp = "000000" }, null, null);

        refused.Status.Should().Be(429, refused.Raw);
        ErrorOf(refused).Should().Be("otp.rate_limited", "a code every installed phone already reads as 'too many'");
        MessageOf(refused).Should().Be(AuthRequestLimits.PerPhoneMessage);
        MessageOf(refused).Should().StartWith("Too many tries for this number just now.");
        refused.RetryAfterSeconds.Should().BeInRange(1, 60);

        var other = AuthRouteHost.NewPhone();
        (await _host.PostAsync(Verify, new { phone = other, otp = "000000" }, null, null)).Status.Should().NotBe(429);
    }

    [Fact]
    public async Task The_same_number_written_two_ways_is_one_number()
    {
        var digits = AuthRouteHost.NewPhone();
        for (var i = 0; i < Production.PerPhonePermitLimit; i++)
        {
            var written = i % 2 == 0 ? digits : "+91 " + digits;
            (await _host.PostAsync(Verify, new { phone = written, otp = "000000" }, null, null)).Status.Should().NotBe(429);
        }

        (await _host.PostAsync(Verify, new { phone = "91" + digits, otp = "000000" }, null, null)).Status.Should().Be(429);
    }

    [Fact]
    public async Task Code_sends_from_one_network_stay_bounded_for_sms_whatever_the_numbers()
    {
        for (var i = 0; i < Production.CodeSendsPerNetworkPermitLimit; i++)
        {
            var sent = await _host.PostAsync(Start, new { phone = AuthRouteHost.NewPhone() }, null, null);
            sent.Status.Should().Be(200, sent.Raw);
        }

        var refused = await _host.PostAsync(Start, new { phone = AuthRouteHost.NewPhone() }, null, null);

        refused.Status.Should().Be(429, refused.Raw);
        ErrorOf(refused).Should().Be("otp.rate_limited");
        MessageOf(refused).Should().Be(AuthRequestLimits.CodeSendsMessage);
        _host.Otps.Count.Should().Be(Production.CodeSendsPerNetworkPermitLimit, "no code was made for the refused send");
    }

    [Fact]
    public async Task Refused_code_requests_send_no_sms_so_they_do_not_spend_the_networks_budget()
    {
        // Pilot codes required: a stranger with no code is refused (403) and no SMS goes out.
        var gated = new AuthRouteHost(new Dictionary<string, string?>
        {
            ["Auth:PilotCodesRequired"] = "true",
            ["Auth:PilotCodePepper"] = "pepper-for-limit-tests-only-0000000000",
        });
        await gated.InitializeAsync();
        try
        {
            for (var i = 0; i < Production.CodeSendsPerNetworkPermitLimit + 5; i++)
            {
                var refused = await gated.PostAsync(Start, new { phone = AuthRouteHost.NewPhone() }, null, null);
                refused.Status.Should().Be(403, refused.Raw);
            }

            var (known, _) = gated.SeedUser();
            var sent = await gated.PostAsync(Start, new { phone = known }, null, null);
            sent.Status.Should().Be(200, "guessers on a shared network do not spend a farmer's SMS budget: " + sent.Raw);
        }
        finally
        {
            await gated.DisposeAsync();
        }
    }
}
