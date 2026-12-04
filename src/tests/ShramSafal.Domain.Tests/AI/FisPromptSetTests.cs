using System.Text.RegularExpressions;
using FluentAssertions;
using ShramSafal.Infrastructure.AI.Fis;
using Xunit;

namespace ShramSafal.Domain.Tests.AI;

// spec: farmer-experiments-fis-2026-11-30 (Task A1) - the four प्रयोग साथी prompts carry every hard rule, verbatim.
public sealed class FisPromptSetTests
{
    private static readonly FisPromptSet Set = new();

    private static IEnumerable<FisPrompt> All => new[] { Set.Questions, Set.Draft, Set.Observation, Set.LogFeed };

    [Fact]
    public void Each_prompt_carries_every_hard_rule()
    {
        FisPromptSet.HardRules.Should().HaveCountGreaterThanOrEqualTo(10);
        foreach (var prompt in All)
        {
            foreach (var rule in FisPromptSet.HardRules)
            {
                prompt.Text.Should().Contain(rule, $"{prompt.Name} must carry the hard rule verbatim");
            }
        }
    }

    [Fact]
    public void Hash_is_64_hex_and_stable()
    {
        var again = new FisPromptSet();
        foreach (var prompt in All)
        {
            prompt.ContentHash.Should().MatchRegex("^[0-9a-f]{64}$");
            prompt.ContentHash.Should().Be(AiPromptLineageHash(prompt.Text));
        }

        again.Questions.ContentHash.Should().Be(Set.Questions.ContentHash);
        again.LogFeed.ContentHash.Should().Be(Set.LogFeed.ContentHash);
        Set.Questions.Version.Should().Be("fis-questions-v1");
        Set.Draft.Version.Should().Be("fis-draft-v1");
        Set.Observation.Version.Should().Be("fis-observation-v1");
        Set.LogFeed.Version.Should().Be("fis-logfeed-v1");
        All.Select(p => p.ContentHash).Distinct().Should().HaveCount(4);
    }

    [Fact]
    public void Prompts_hold_no_emoji()
    {
        var emoji = new Regex(@"[☀-➿]|[\uD83C-\uD83E][\uDC00-\uDFFF]|️");
        foreach (var prompt in All)
        {
            emoji.IsMatch(prompt.Text).Should().BeFalse($"{prompt.Name} holds an emoji");
        }
    }

    [Fact]
    public void Questions_prompt_defines_match_as_same_change_same_expectation()
    {
        var text = Set.Questions.Text;
        text.Should().Contain("RUNNING EXPERIMENTS ON THIS PLOT");
        text.Should().Contain("KNOWN CONTEXT");
        text.Should().Contain("same change is tried for the same expectation");
        text.Should().Contain("A different expectation with the same input is not a match");
        text.Should().Contain("A different input is not a match");
        text.Should().Contain("at most 7");
        text.Should().Contain("\"match\"");
    }

    [Fact]
    public void Each_prompt_names_the_contract_keys()
    {
        Set.Questions.Text.Should().ContainAll("\"experimentType\"", "\"questions\"", "\"fills\"", "\"purpose\"", "\"noComparison\"");
        Set.Draft.Text.Should().ContainAll("\"criteria\"", "\"plan\"", "\"protocol\"", "\"literature\"", "Not checked. No references claimed.");
        Set.Observation.Text.Should().ContainAll("\"measurements\"", "\"sathiLine\"", "\"followUp\"");
        Set.LogFeed.Text.Should().ContainAll("\"relevant\"", "\"clauses\"", "applied", "measured");
    }

    private static string AiPromptLineageHash(string text) =>
        ShramSafal.Infrastructure.AI.AiPromptLineage.ComputeFullContentHash(text);
}
