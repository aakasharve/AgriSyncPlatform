// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (R14 C1)
//
// The startup choice of the voice key service. Production is pinned to the
// KMS service in every combination of keys (unchanged behaviour: with no
// master key the KMS service throws at its first use). The test-only key
// service is chosen only outside Production, only when no master key is set,
// and only for a well-formed 32-byte key.

using System.Security.Cryptography;
using AgriSync.BuildingBlocks.Security;
using Xunit;

namespace AgriSync.BuildingBlocks.Tests.Security;

public sealed class TenantDekServiceChoiceTests
{
    private static readonly string ValidLocalKey = Convert.ToBase64String(RandomNumberGenerator.GetBytes(32));

    public static TheoryData<string?, string?> EveryKeyCombination()
    {
        var masterKeys = new string?[] { null, "", "   ", "alias/agrisync-tenant-dek-cmk" };
        var localKeys = new string?[]
        {
            null,
            "",
            ValidLocalKey,
            "not base64 at all",
            Convert.ToBase64String(RandomNumberGenerator.GetBytes(16)),
            Convert.ToBase64String(RandomNumberGenerator.GetBytes(33)),
        };

        var data = new TheoryData<string?, string?>();
        foreach (var master in masterKeys)
        {
            foreach (var local in localKeys)
            {
                data.Add(master, local);
            }
        }

        return data;
    }

    [Theory]
    [MemberData(nameof(EveryKeyCombination))]
    public void Production_always_chooses_Kms(string? masterKeyId, string? localTestKeyBase64)
    {
        Assert.Equal(
            TenantDekServiceKind.Kms,
            TenantDekServiceChoice.Choose("Production", masterKeyId, localTestKeyBase64));
        Assert.Equal(
            TenantDekServiceKind.Kms,
            TenantDekServiceChoice.Choose("production", masterKeyId, localTestKeyBase64));
        Assert.Equal(
            TenantDekServiceKind.Kms,
            TenantDekServiceChoice.Choose("PRODUCTION", masterKeyId, localTestKeyBase64));
    }

    [Theory]
    [InlineData(" Production ")]
    [InlineData("\tproduction\n")]
    [InlineData("  PRODUCTION")]
    public void A_padded_Production_name_is_still_Production_and_chooses_Kms(string environmentName)
    {
        // Verifier follow-up (C1 minor): white space around the name never opens the test-only key service in Production.
        Assert.True(TenantDekServiceChoice.IsProduction(environmentName));
        Assert.Equal(
            TenantDekServiceKind.Kms,
            TenantDekServiceChoice.Choose(environmentName, masterKeyId: null, localTestKeyBase64: ValidLocalKey));
        Assert.Equal(
            TenantDekServiceKind.Kms,
            TenantDekServiceChoice.Choose(environmentName, masterKeyId: null, localTestKeyBase64: null));
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("   ")]
    public void Unset_environment_name_counts_as_Production_and_chooses_Kms(string? environmentName)
    {
        Assert.Equal(
            TenantDekServiceKind.Kms,
            TenantDekServiceChoice.Choose(environmentName, masterKeyId: null, localTestKeyBase64: ValidLocalKey));
        Assert.Equal(
            TenantDekServiceKind.Kms,
            TenantDekServiceChoice.Choose(environmentName, masterKeyId: null, localTestKeyBase64: null));
    }

    [Theory]
    [InlineData("Development")]
    [InlineData("Staging")]
    [InlineData("Testing")]
    public void Dev_without_keys_chooses_Null(string environmentName)
    {
        Assert.Equal(
            TenantDekServiceKind.Null,
            TenantDekServiceChoice.Choose(environmentName, masterKeyId: null, localTestKeyBase64: null));
        Assert.Equal(
            TenantDekServiceKind.Null,
            TenantDekServiceChoice.Choose(environmentName, masterKeyId: "  ", localTestKeyBase64: ""));
    }

    [Theory]
    [InlineData("not base64 at all")]
    [InlineData("AAAA")]
    public void Dev_with_a_malformed_local_key_chooses_Null(string localTestKeyBase64)
    {
        Assert.Equal(
            TenantDekServiceKind.Null,
            TenantDekServiceChoice.Choose("Development", masterKeyId: null, localTestKeyBase64));
        Assert.Equal(
            TenantDekServiceKind.Null,
            TenantDekServiceChoice.Choose(
                "Development",
                masterKeyId: null,
                Convert.ToBase64String(RandomNumberGenerator.GetBytes(31))));
    }

    [Theory]
    [InlineData("Development")]
    [InlineData("Staging")]
    [InlineData("Testing")]
    public void Dev_with_local_key_chooses_LocalTest(string environmentName)
    {
        Assert.Equal(
            TenantDekServiceKind.LocalTest,
            TenantDekServiceChoice.Choose(environmentName, masterKeyId: null, localTestKeyBase64: ValidLocalKey));
        Assert.Equal(
            TenantDekServiceKind.LocalTest,
            TenantDekServiceChoice.Choose(environmentName, masterKeyId: "", localTestKeyBase64: "  " + ValidLocalKey + "  "));
    }

    [Fact]
    public void Dev_with_a_master_key_chooses_Kms_even_with_a_local_key()
    {
        Assert.Equal(
            TenantDekServiceKind.Kms,
            TenantDekServiceChoice.Choose("Development", "alias/agrisync-tenant-dek-cmk", ValidLocalKey));
        Assert.Equal(
            TenantDekServiceKind.Kms,
            TenantDekServiceChoice.Choose("Development", "alias/agrisync-tenant-dek-cmk", null));
    }
}
