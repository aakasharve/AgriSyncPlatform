// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (R14 C1)
using System.Buffers.Text;
using System.Security.Cryptography;
using System.Text;
using Microsoft.Extensions.Options;

namespace AgriSync.BuildingBlocks.Security;

/// <summary>
/// R14 C1 — TEST-ONLY voice key service for the PC test stack, which has no
/// AWS KMS. Registered only through <see cref="TenantDekServiceChoice"/>, which
/// never picks it in Production (nor when a KMS master key is set).
///
/// <para>
/// <b>What it keeps from KMS.</b> Every issued key is a fresh random 32-byte
/// AES-256 key, wrapped with AES-GCM under the local test key with the owner
/// account id as associated data — the stand-in for the KMS
/// <c>owner_account_id</c> EncryptionContext. So a key issued for owner X opens
/// only under X; another owner, another local key, a KMS id or a damaged id all
/// resolve to <c>null</c>, the same fail-closed shape as
/// <see cref="KmsTenantDekService.ResolveAsync"/>.
/// </para>
///
/// <para>
/// <b>Wire form.</b> <c>DekId = "local1." + base64url(nonce ‖ tag ‖ ciphertext)</c>
/// (12 + 16 + 32 bytes). The prefix keeps these ids apart from KMS ids, which are
/// a bare base64url ciphertext blob.
/// </para>
///
/// <para>
/// <b>The local key.</b> <c>TenantDek:LocalTestKeyBase64</c>, a 32-byte key set
/// only in the test stack's environment from a file outside git. Never in
/// appsettings, never logged.
/// </para>
/// </summary>
public sealed class LocalTestTenantDekService : ITenantDekService
{
    public const string DekIdPrefix = "local1.";

    private const int NonceLength = 12;
    private const int TagLength = 16;
    private const int WrappedLength = NonceLength + TagLength + TenantDekServiceChoice.KeyLengthBytes;

    private readonly byte[] _localKey;

    public LocalTestTenantDekService(IOptions<TenantDekOptions> options)
    {
        var value = options?.Value ?? throw new ArgumentNullException(nameof(options));
        if (!TenantDekServiceChoice.TryDecodeLocalTestKey(value.LocalTestKeyBase64, out var key))
        {
            // The value itself is never echoed: it is a key.
            throw new InvalidOperationException(
                "TenantDek:LocalTestKeyBase64 must be a Base64 encoding of exactly "
                + $"{TenantDekServiceChoice.KeyLengthBytes} bytes when LocalTestTenantDekService is registered.");
        }

        _localKey = key;
    }

    public Task<TenantDek> IssueAsync(Guid ownerAccountId, CancellationToken ct)
    {
        if (ownerAccountId == Guid.Empty)
        {
            throw new ArgumentException("ownerAccountId required", nameof(ownerAccountId));
        }

        var dek = RandomNumberGenerator.GetBytes(TenantDekServiceChoice.KeyLengthBytes);
        var wrapped = new byte[WrappedLength];
        var nonce = wrapped.AsSpan(0, NonceLength);
        var tag = wrapped.AsSpan(NonceLength, TagLength);
        var ciphertext = wrapped.AsSpan(NonceLength + TagLength);
        RandomNumberGenerator.Fill(nonce);

        using (var aes = new AesGcm(_localKey, TagLength))
        {
            aes.Encrypt(nonce, dek, ciphertext, tag, AssociatedData(ownerAccountId));
        }

        return Task.FromResult(new TenantDek(
            DekId: DekIdPrefix + Base64Url.EncodeToString(wrapped),
            DekBytes: dek,
            ExpiresAtUtc: DateTime.UtcNow.AddHours(24)));
    }

    public Task<byte[]?> ResolveAsync(Guid ownerAccountId, string dekId, CancellationToken ct) =>
        Task.FromResult(Resolve(ownerAccountId, dekId));

    private byte[]? Resolve(Guid ownerAccountId, string? dekId)
    {
        if (ownerAccountId == Guid.Empty
            || string.IsNullOrWhiteSpace(dekId)
            || !dekId.StartsWith(DekIdPrefix, StringComparison.Ordinal))
        {
            return null;
        }

        byte[] wrapped;
        try
        {
            wrapped = Base64Url.DecodeFromChars(dekId.AsSpan(DekIdPrefix.Length));
        }
        catch (FormatException)
        {
            return null;
        }

        if (wrapped.Length != WrappedLength)
        {
            return null;
        }

        var dek = new byte[TenantDekServiceChoice.KeyLengthBytes];
        try
        {
            using var aes = new AesGcm(_localKey, TagLength);
            aes.Decrypt(
                wrapped.AsSpan(0, NonceLength),
                wrapped.AsSpan(NonceLength + TagLength),
                wrapped.AsSpan(NonceLength, TagLength),
                dek,
                AssociatedData(ownerAccountId));
        }
        catch (CryptographicException)
        {
            // Another owner, another local key or a damaged id: the tag does not
            // match. Same fail-closed shape as the KMS service.
            return null;
        }

        return dek;
    }

    private static byte[] AssociatedData(Guid ownerAccountId) =>
        Encoding.UTF8.GetBytes(ownerAccountId.ToString("D"));
}
