// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 - audit 29 Nov, lane L1 (AI-SORT), ROUND 10.
// One fix: a "not" keeps the disturbance label only when it negates WORK or PEOPLE COMING. "No disease seen" is good news,
// never a blocked day.
using System.Text.Json.Nodes;
using ShramSafal.Infrastructure.AI;
using Xunit;

namespace ShramSafal.Domain.Tests.AI;

public sealed class Audit29NovRound10Tests
{
    private static JsonObject Normalize(string raw, string transcript) =>
        JsonNode.Parse(new AiResponseNormalizer().NormalizeVoiceJson(raw, serverTranscript: transcript))!.AsObject();

    /// <summary>What the day is called after the normaliser, for an observation-only answer the model labelled a disturbance.</summary>
    private static string Labelled(string words) =>
        Normalize($$"""{"dayOutcome":"DISTURBANCE_RECORDED","observations":[{"noteType":"observation","textRaw":"{{words}}","sourceText":"{{words}}"}]}""", words)["dayOutcome"]!.GetValue<string>();

    [Theory]
    // live O08: nothing seen, the garden is clean
    [InlineData("आज कुठेही रोग दिसला नाही, बाग स्वच्छ आहे")]
    [InlineData("पानांवर डाग दिसले नाहीत")]
    [InlineData("किडे दिसलं नाही")]
    [InlineData("फवारणीनंतर फरक वाटलं नाही")]
    [InlineData("थंडी जाणवलं नाही")]
    [InlineData("बागेत काही अडचण नाही")] // a "not" after a word that is no verb at all
    public void A_not_on_what_he_saw_or_felt_never_keeps_the_disturbance_label(string words)
    {
        Assert.False(FutureTenseActivityGuard.SaysWorkDidNotHappen(words));
        Assert.Equal("WORK_RECORDED", Labelled(words));
    }

    [Theory]
    [InlineData("मोटर खराब असल्यामुळे पाणी देता आले नाही")] // live X2
    [InlineData("आज मजूर आले नाहीत")]
    [InlineData("आज पाणी दिलं नाही")] // he said the work did not happen
    [InlineData("आज कामाला कोणी आलं नाही")]
    [InlineData("पाऊस आला म्हणून काम झालं नाही")]
    [InlineData("फवारणी केली नाही")]
    [InlineData("औषध मारलं नाही, खत टाकलं नाही")]
    [InlineData("फवारणी झाली नव्हती")]
    [InlineData("आज रोग दिसला नाही, पण मजूर आले नाहीत")] // good news AND people not coming: the second keeps it
    public void A_not_on_work_or_on_people_coming_keeps_the_disturbance_label(string words)
    {
        Assert.True(FutureTenseActivityGuard.SaysWorkDidNotHappen(words));
        Assert.Equal("DISTURBANCE_RECORDED", Labelled(words));
    }

    [Fact]
    public void Live_O08_keeps_its_observation_whole_whatever_the_day_was_called()
    {
        var words = "आज कुठेही रोग दिसला नाही, बाग स्वच्छ आहे";
        var root = Normalize(
            $$"""{"dayOutcome":"DISTURBANCE_RECORDED","observations":[{"noteType":"observation","textRaw":"{{words}}","textCleaned":"{{words}}","severity":"normal","sourceText":"{{words}}"}]}""",
            words);

        Assert.Equal("WORK_RECORDED", root["dayOutcome"]!.GetValue<string>());
        var note = Assert.Single(root["observations"]!.AsArray())!.AsObject();
        Assert.Equal(words, note["textCleaned"]!.GetValue<string>());
        Assert.Equal("observation", note["noteType"]!.GetValue<string>());
    }

    [Fact]
    public void A_disturbance_the_answer_itself_carries_stands_whatever_the_words()
    {
        var words = "आज कुठेही रोग दिसला नाही";
        var root = Normalize("""{"dayOutcome":"DISTURBANCE_RECORDED","disturbance":{"scope":"PARTIAL","group":"weather","reason":"rain","note":"पाऊस"}}""", words);

        Assert.Equal("DISTURBANCE_RECORDED", root["dayOutcome"]!.GetValue<string>());
    }
}
