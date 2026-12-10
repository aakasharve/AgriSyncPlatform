// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (pilot APK day, lane A1)
using System.Security.Cryptography;
using System.Text;

namespace User.Domain.Security;

/// <summary>
/// The pilot code a person is given by ShramSafal ("श्रमसफलने दिलेला कोड"): how it looks, what its normal form is and how it is
/// stored. A code is shown as <c>SS-XXXX-XXXX</c>: the letters SS, then 8 characters drawn from a CSPRNG out of
/// <see cref="Alphabet"/> (no I, L, O, 0 or 1, which are mistaken for each other on a phone's keyboard and on paper).
///
/// <para><b>Stored as a hash only.</b> The table keeps the hex HMAC-SHA256 of the NORMALIZED code, keyed with the pepper
/// (<c>Auth:PilotCodePepper</c>), so a database copy holds no code a person could type and a code cannot be rebuilt without
/// the key. Rotating the pepper makes every code that is not yet redeemed unusable.</para>
///
/// <para><b>Normal form</b> = upper case with every space and hyphen removed, so <c>ss-abcd-2345</c>, <c>SS ABCD 2345</c> and
/// <c>SSABCD2345</c> are one code.</para>
/// </summary>
public static class PilotCodeFormat
{
    /// <summary>31 characters. 8 of them make 31^8, about 8.5e11 codes.</summary>
    public const string Alphabet = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

    public const string Prefix = "SS";

    /// <summary>The random part: 8 characters, shown as two groups of 4.</summary>
    public const int RandomLength = 8;

    /// <summary>A new code in its shown form, <c>SS-XXXX-XXXX</c>. <c>RandomNumberGenerator.GetInt32</c> is uniform (no modulo bias).</summary>
    public static string Generate()
    {
        var random = new char[RandomLength];
        for (var i = 0; i < random.Length; i++)
        {
            random[i] = Alphabet[RandomNumberGenerator.GetInt32(Alphabet.Length)];
        }

        return $"{Prefix}-{new string(random, 0, 4)}-{new string(random, 4, 4)}";
    }

    /// <summary>Upper case, no spaces, no hyphens. Anything else is left as typed (a wrong character simply finds no code).</summary>
    public static string Normalize(string? raw)
    {
        if (string.IsNullOrWhiteSpace(raw))
        {
            return string.Empty;
        }

        var builder = new StringBuilder(raw.Length);
        foreach (var ch in raw)
        {
            if (ch == '-' || char.IsWhiteSpace(ch))
            {
                continue;
            }

            builder.Append(char.ToUpperInvariant(ch));
        }

        return builder.ToString();
    }

    /// <summary>Lower-case hex of HMAC-SHA256 over the UTF-8 bytes of the normalized code, keyed with the UTF-8 bytes of the pepper.</summary>
    public static string Hash(string code, string pepper)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(pepper);
        var normalized = Normalize(code);
        var digest = HMACSHA256.HashData(Encoding.UTF8.GetBytes(pepper), Encoding.UTF8.GetBytes(normalized));
        return Convert.ToHexStringLower(digest);
    }
}
