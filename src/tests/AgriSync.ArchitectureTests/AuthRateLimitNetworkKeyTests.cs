// spec: r14-test-build-review-repair-plan-2026-12-14 (R17 release review item 7: "partition the auth limiter for IPv6 by /64").
using System.Net;
using AgriSync.Bootstrapper.Composition;
using FluentAssertions;
using Microsoft.AspNetCore.Http;
using Xunit;

namespace AgriSync.ArchitectureTests;

/// <summary>
/// The "auth" limiter's per-address key is the client's network: one IPv6 line is handed a whole /64, so keying by the full
/// address gave a fresh 10-a-minute budget on every address of it. The join door already keyed this way; both now share one rule.
/// </summary>
public sealed class AuthRateLimitNetworkKeyTests
{
    private static string KeyOf(string? address)
    {
        var context = new DefaultHttpContext();
        context.Connection.RemoteIpAddress = address is null ? null : IPAddress.Parse(address);
        return RateLimitingConfig.ResolveRemoteIpRateLimitPartitionKey(context);
    }

    [Fact]
    public void Two_addresses_of_one_ipv6_64_share_one_key()
    {
        KeyOf("2401:4900:1c2a:7b10:aaaa:1:2:3").Should().Be(KeyOf("2401:4900:1c2a:7b10:ffff:9:8:7"));
        KeyOf("2401:4900:1c2a:7b10:aaaa:1:2:3").Should().Be("2401:4900:1c2a:7b10::/64");
    }

    [Fact]
    public void Two_ipv6_64s_have_two_keys()
    {
        KeyOf("2401:4900:1c2a:7b10::1").Should().NotBe(KeyOf("2401:4900:1c2a:7b11::1"));
    }

    [Fact]
    public void An_ipv4_key_is_unchanged_and_a_mapped_address_counts_as_its_ipv4()
    {
        KeyOf("203.0.113.7").Should().Be("203.0.113.7");
        KeyOf("::ffff:203.0.113.7").Should().Be("203.0.113.7");
    }

    [Fact]
    public void No_address_is_one_shared_key_and_the_ai_fallback_and_join_keys_use_the_same_network()
    {
        KeyOf(null).Should().Be("unknown");

        var context = new DefaultHttpContext();
        context.Connection.RemoteIpAddress = IPAddress.Parse("2401:4900:1c2a:7b10:aaaa:1:2:3");
        RateLimitingConfig.ResolveAiRateLimitPartitionKey(context).Should().Be("ip:2401:4900:1c2a:7b10::/64");
        RateLimitingConfig.ResolveJoinClientNetworkKey(context).Should().Be("join-net:2401:4900:1c2a:7b10::/64");
    }
}
