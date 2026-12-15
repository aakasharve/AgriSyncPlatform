// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (R14 C1)
//
// The test-only voice key service used by the PC test stack (never in
// Production; see TenantDekServiceChoiceTests). It must keep the one property
// the KMS service gives the endpoints: a key issued for owner X opens only
// under X, and any id it did not issue (a KMS id, a damaged id) opens to null.
// The local key is made fresh per test; no key is written in this file.

using System.Buffers.Text;
using System.Security.Cryptography;
using AgriSync.BuildingBlocks.Security;
using Microsoft.Extensions.Options;
using Xunit;

namespace AgriSync.BuildingBlocks.Tests.Security;

public sealed class LocalTestTenantDekServiceTests
{
    private static LocalTestTenantDekService NewService(byte[]? key = null) =>
        new(Options.Create(new TenantDekOptions
        {
            LocalTestKeyBase64 = Convert.ToBase64String(key ?? RandomNumberGenerator.GetBytes(32)),
        }));

    [Fact]
    public async Task Issue_then_resolve_returns_the_same_bytes()
    {
        var service = NewService();
        var owner = Guid.NewGuid();

        var dek = await service.IssueAsync(owner, CancellationToken.None);
        var resolved = await service.ResolveAsync(owner, dek.DekId, CancellationToken.None);

        Assert.Equal(32, dek.DekBytes.Length);
        Assert.StartsWith("local1.", dek.DekId, StringComparison.Ordinal);
        Assert.NotNull(resolved);
        Assert.Equal(dek.DekBytes, resolved);
    }

    [Fact]
    public async Task Each_issue_gives_a_fresh_key()
    {
        var service = NewService();
        var owner = Guid.NewGuid();

        var first = await service.IssueAsync(owner, CancellationToken.None);
        var second = await service.IssueAsync(owner, CancellationToken.None);

        Assert.NotEqual(first.DekId, second.DekId);
        Assert.NotEqual(first.DekBytes, second.DekBytes);
    }

    [Fact]
    public async Task A_new_service_with_the_same_local_key_resolves_an_older_id()
    {
        // The test API restarts; recordings sealed before the restart still open.
        var localKey = RandomNumberGenerator.GetBytes(32);
        var owner = Guid.NewGuid();
        var dek = await NewService(localKey).IssueAsync(owner, CancellationToken.None);

        var resolved = await NewService(localKey).ResolveAsync(owner, dek.DekId, CancellationToken.None);

        Assert.Equal(dek.DekBytes, resolved);
    }

    [Fact]
    public async Task Another_owner_cannot_resolve()
    {
        var service = NewService();
        var dek = await service.IssueAsync(Guid.NewGuid(), CancellationToken.None);

        Assert.Null(await service.ResolveAsync(Guid.NewGuid(), dek.DekId, CancellationToken.None));
        Assert.Null(await service.ResolveAsync(Guid.Empty, dek.DekId, CancellationToken.None));
    }

    [Fact]
    public async Task Another_local_key_cannot_resolve()
    {
        var owner = Guid.NewGuid();
        var dek = await NewService().IssueAsync(owner, CancellationToken.None);

        Assert.Null(await NewService().ResolveAsync(owner, dek.DekId, CancellationToken.None));
    }

    [Fact]
    public async Task A_kms_style_id_resolves_to_null()
    {
        var service = NewService();
        var owner = Guid.NewGuid();

        // The KMS service persists Base64 with +/ swapped for -_ and no prefix.
        var kmsStyle = Convert.ToBase64String(RandomNumberGenerator.GetBytes(184))
            .Replace('+', '-')
            .Replace('/', '_');

        Assert.Null(await service.ResolveAsync(owner, kmsStyle, CancellationToken.None));
        Assert.Null(await service.ResolveAsync(owner, $"test-dek-{Guid.NewGuid():N}", CancellationToken.None));
    }

    [Fact]
    public async Task A_damaged_id_resolves_to_null()
    {
        var service = NewService();
        var owner = Guid.NewGuid();
        var dek = await service.IssueAsync(owner, CancellationToken.None);

        var body = dek.DekId["local1.".Length..];
        var bytes = Base64Url.DecodeFromChars(body);
        bytes[^1] ^= 0x01;
        var flipped = "local1." + Base64Url.EncodeToString(bytes);

        Assert.Null(await service.ResolveAsync(owner, flipped, CancellationToken.None));
        Assert.Null(await service.ResolveAsync(owner, dek.DekId[..^4], CancellationToken.None));
        Assert.Null(await service.ResolveAsync(owner, "local1.***", CancellationToken.None));
        Assert.Null(await service.ResolveAsync(owner, "local1.", CancellationToken.None));
        Assert.Null(await service.ResolveAsync(owner, "", CancellationToken.None));
        Assert.Null(await service.ResolveAsync(owner, "   ", CancellationToken.None));
    }

    [Fact]
    public async Task Expiry_is_24h()
    {
        var service = NewService();

        var before = DateTime.UtcNow;
        var dek = await service.IssueAsync(Guid.NewGuid(), CancellationToken.None);
        var after = DateTime.UtcNow;

        Assert.Equal(DateTimeKind.Utc, dek.ExpiresAtUtc.Kind);
        Assert.InRange(dek.ExpiresAtUtc, before.AddHours(24), after.AddHours(24));
    }

    [Fact]
    public async Task Issue_refuses_an_empty_owner()
    {
        var service = NewService();

        await Assert.ThrowsAsync<ArgumentException>(() => service.IssueAsync(Guid.Empty, CancellationToken.None));
    }

    [Theory]
    [InlineData(0)]
    [InlineData(16)]
    [InlineData(31)]
    [InlineData(33)]
    [InlineData(64)]
    public void Constructor_refuses_a_key_that_is_not_32_bytes(int length)
    {
        var ex = Assert.Throws<InvalidOperationException>(() => NewService(RandomNumberGenerator.GetBytes(length)));
        Assert.Contains("32", ex.Message, StringComparison.Ordinal);
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("not base64 at all")]
    public void Constructor_refuses_a_missing_or_malformed_key(string? localTestKeyBase64)
    {
        Assert.Throws<InvalidOperationException>(() =>
            new LocalTestTenantDekService(Options.Create(new TenantDekOptions
            {
                LocalTestKeyBase64 = localTestKeyBase64,
            })));
    }
}
