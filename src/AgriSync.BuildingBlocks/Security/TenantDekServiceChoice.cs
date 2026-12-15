// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (R14 C1)
namespace AgriSync.BuildingBlocks.Security;

/// <summary>Which <see cref="ITenantDekService"/> the bootstrapper registers.</summary>
public enum TenantDekServiceKind
{
    /// <summary><see cref="KmsTenantDekService"/>: AWS KMS wraps every key.</summary>
    Kms,

    /// <summary><see cref="LocalTestTenantDekService"/>: test stacks only, never Production.</summary>
    LocalTest,

    /// <summary><see cref="NullTenantDekService"/>: throws at first use.</summary>
    Null,
}

/// <summary>
/// R14 C1 — the one startup decision for the voice key service, kept out of
/// <c>Program.cs</c> so every branch is pinned by a unit test.
/// <list type="number">
/// <item>An empty or unset environment name counts as Production, as ASP.NET
/// does (<c>HostingEnvironment</c> defaults to "Production").</item>
/// <item>Production → <see cref="TenantDekServiceKind.Kms"/>, always, whatever
/// keys are set. This is today's behaviour, unchanged: with no master key the
/// KMS service throws at its first use (its constructor), not at startup.</item>
/// <item>A master key set → <see cref="TenantDekServiceKind.Kms"/>.</item>
/// <item>No master key and a well-formed 32-byte local key →
/// <see cref="TenantDekServiceKind.LocalTest"/>.</item>
/// <item>Otherwise → <see cref="TenantDekServiceKind.Null"/> (today's dev/CI stub).</item>
/// </list>
/// </summary>
public static class TenantDekServiceChoice
{
    /// <summary>Length of the local test key and of every issued key (AES-256).</summary>
    public const int KeyLengthBytes = 32;

    private const string ProductionEnvironmentName = "Production";

    public static TenantDekServiceKind Choose(
        string? environmentName,
        string? masterKeyId,
        string? localTestKeyBase64)
    {
        if (IsProduction(environmentName))
        {
            return TenantDekServiceKind.Kms;
        }

        if (!string.IsNullOrWhiteSpace(masterKeyId))
        {
            return TenantDekServiceKind.Kms;
        }

        return TryDecodeLocalTestKey(localTestKeyBase64, out _)
            ? TenantDekServiceKind.LocalTest
            : TenantDekServiceKind.Null;
    }

    /// <summary>
    /// Same rule as <c>IHostEnvironment.IsProduction()</c> (ordinal, case-insensitive),
    /// plus: an empty or unset name is Production.
    /// </summary>
    public static bool IsProduction(string? environmentName) =>
        string.IsNullOrWhiteSpace(environmentName)
        || string.Equals(environmentName.Trim(), ProductionEnvironmentName, StringComparison.OrdinalIgnoreCase);

    /// <summary>
    /// Decodes a standard Base64 key (surrounding white space ignored). True only
    /// for exactly <see cref="KeyLengthBytes"/> bytes.
    /// </summary>
    public static bool TryDecodeLocalTestKey(string? localTestKeyBase64, out byte[] key)
    {
        key = [];
        if (string.IsNullOrWhiteSpace(localTestKeyBase64))
        {
            return false;
        }

        var trimmed = localTestKeyBase64.Trim();
        var buffer = new byte[(trimmed.Length * 3 / 4) + 3];
        if (!Convert.TryFromBase64String(trimmed, buffer, out var written) || written != KeyLengthBytes)
        {
            return false;
        }

        key = buffer[..KeyLengthBytes];
        return true;
    }
}
