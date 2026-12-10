// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (pilot APK day, lane A1) - the pilot code: its look, its normal form, its hash.
using FluentAssertions;
using User.Domain.Security;
using Xunit;

namespace UserDomainTests.Pilot;

public sealed class PilotCodeFormatTests
{
    // Independent known answers: HMAC-SHA256 computed with Python's hmac module over the UTF-8 bytes of the NORMALIZED code,
    // keyed with the UTF-8 bytes of the pepper below (so the .NET code is checked against a second implementation).
    private const string Pepper = "test-pepper-0123456789-0123456789-abcd";
    private const string VectorCodeA = "SSABCD2345";
    private const string VectorHashA = "19fd6b6126cf98f144c7c774166d42d3a8c0afaa4197ecfd7f29d7be54eb9549";
    private const string VectorCodeB = "SSK7M2Q9XA";
    private const string VectorHashB = "b5a1f159cd8aabe571ee8fdae905f72723e4b64b6c78b06acb185afa65fc9050";

    [Fact]
    public void The_alphabet_is_exactly_the_agreed_thirty_one_unmistakable_characters()
    {
        PilotCodeFormat.Alphabet.Should().Be("ABCDEFGHJKMNPQRSTUVWXYZ23456789");
        PilotCodeFormat.Alphabet.Should().HaveLength(31);
        PilotCodeFormat.Alphabet.Distinct().Should().HaveCount(31);
        PilotCodeFormat.Alphabet.Should().NotContainAny("I", "L", "O", "0", "1");
    }

    [Fact]
    public void A_generated_code_is_SS_then_two_groups_of_four_from_the_alphabet()
    {
        for (var i = 0; i < 200; i++)
        {
            var code = PilotCodeFormat.Generate();
            code.Should().MatchRegex("^SS-[ABCDEFGHJKMNPQRSTUVWXYZ2-9]{4}-[ABCDEFGHJKMNPQRSTUVWXYZ2-9]{4}$");
        }
    }

    [Fact]
    public void Generated_codes_do_not_repeat_and_reach_every_character_of_the_alphabet()
    {
        var codes = Enumerable.Range(0, 5000).Select(_ => PilotCodeFormat.Generate()).ToList();

        codes.Distinct().Should().HaveCount(5000, "8 characters from 31 is 8.5e11 values: a repeat in 5000 draws means the random source is broken");
        var seen = codes.SelectMany(c => c.Substring(3).Where(ch => ch != '-')).Distinct().ToList();
        seen.Should().BeEquivalentTo(PilotCodeFormat.Alphabet.ToCharArray(), "a draw that never reaches a character is biased");
    }

    [Theory]
    [InlineData("SS-ABCD-2345", "SSABCD2345")]
    [InlineData("ss-abcd-2345", "SSABCD2345")]
    [InlineData("  ss abcd 2345 ", "SSABCD2345")]
    [InlineData("SSABCD2345", "SSABCD2345")]
    [InlineData("SS - ABCD - 2345", "SSABCD2345")]
    [InlineData("", "")]
    [InlineData("   ", "")]
    [InlineData("---", "")]
    public void Normalize_is_uppercase_without_spaces_and_hyphens(string raw, string expected)
    {
        PilotCodeFormat.Normalize(raw).Should().Be(expected);
    }

    [Fact]
    public void Normalize_of_nothing_is_empty()
    {
        PilotCodeFormat.Normalize(null).Should().BeEmpty();
    }

    [Fact]
    public void The_hash_is_the_hex_hmac_sha256_of_the_normalized_code_and_matches_a_second_implementation()
    {
        PilotCodeFormat.Hash(VectorCodeA, Pepper).Should().Be(VectorHashA);
        PilotCodeFormat.Hash(VectorCodeB, Pepper).Should().Be(VectorHashB);
        VectorHashA.Should().MatchRegex("^[0-9a-f]{64}$", "lowercase hex, 32 bytes");
    }

    [Theory]
    [InlineData("SS-ABCD-2345")]
    [InlineData("ss-abcd-2345")]
    [InlineData(" ss abcd 2345 ")]
    public void However_the_code_is_typed_it_hashes_to_the_same_value(string typed)
    {
        PilotCodeFormat.Hash(typed, Pepper).Should().Be(VectorHashA);
    }

    [Fact]
    public void A_different_pepper_or_a_different_code_gives_a_different_hash()
    {
        PilotCodeFormat.Hash(VectorCodeA, Pepper + "x").Should().NotBe(VectorHashA, "rotating the pepper invalidates every issued code");
        PilotCodeFormat.Hash(VectorCodeB, Pepper).Should().NotBe(VectorHashA);
    }

    [Fact]
    public void A_hash_needs_a_pepper()
    {
        var act = () => PilotCodeFormat.Hash(VectorCodeA, "");
        act.Should().Throw<ArgumentException>();
    }

    [Fact]
    public void A_code_that_was_issued_hashes_the_same_whether_shown_or_stored_normalized()
    {
        var shown = PilotCodeFormat.Generate();
        PilotCodeFormat.Hash(shown, Pepper).Should().Be(PilotCodeFormat.Hash(PilotCodeFormat.Normalize(shown), Pepper));
    }
}
