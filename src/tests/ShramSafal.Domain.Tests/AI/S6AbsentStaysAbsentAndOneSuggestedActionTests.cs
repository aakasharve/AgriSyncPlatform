// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (test app register S6, "L6 contract hardening", server half; audit 29 Nov findings D10 and D13)
using System.Text.Json;
using System.Text.Json.Nodes;
using FluentAssertions;
using ShramSafal.Application.UseCases.AI.ParseVoiceInput;
using ShramSafal.Domain.AI;
using ShramSafal.Infrastructure.AI;
using Xunit;

namespace ShramSafal.Domain.Tests.AI;

/// <summary>
/// Register S6.
/// <para><b>D10 (doctrine P4)</b> - the server does not invent what the model did not say: no confidence stated stays no confidence (it was 0.75, which
/// sat above the 0.60 fallback line and below the 0.85 "confirm at once" line, so a missing number silently chose the route), no day outcome stated stays
/// absent (it was filled with "WORK_RECORDED"), and what the phone is suggested to do is decided from what the answer carries - the check mark on each
/// row - not from a number nobody gave.</para>
/// <para><b>D13</b> - one list of suggested-action words (<see cref="VoiceSuggestedActions"/>), and the handler only ever returns one of them.</para>
/// </summary>
public sealed class S6AbsentStaysAbsentAndOneSuggestedActionTests
{
    private readonly AiResponseNormalizer _sut = new();

    private static JsonObject Normalize(AiResponseNormalizer sut, string json) =>
        JsonNode.Parse(sut.NormalizeVoiceJson(json))!.AsObject();

    // ── D10: the normalizer ──────────────────────────────────────────────────────────────

    [Fact]
    public void An_answer_with_no_confidence_comes_out_with_none_not_0_75()
    {
        var root = Normalize(_sut, """{"summary":"s","inputs":[{"productName":"Ethrel"}]}""");

        root.ContainsKey("confidence").Should().BeFalse();
    }

    [Theory]
    [InlineData("0.9", 0.9)]
    [InlineData("90", 0.9)] // a percentage is read as the fraction it means
    [InlineData("0.4", 0.4)]
    [InlineData("0", 0.0)] // a stated zero is a stated number, not an absent one
    public void A_confidence_the_model_stated_is_kept(string stated, double expected)
    {
        var root = Normalize(_sut, $$"""{"summary":"s","inputs":[{"productName":"Ethrel"}],"confidence":{{stated}}}""");

        ((double)root["confidence"]!.GetValue<decimal>()).Should().BeApproximately(expected, 0.0001);
    }

    [Fact]
    public void A_confidence_that_is_not_a_number_is_treated_as_none_stated()
    {
        Normalize(_sut, """{"summary":"s","inputs":[{"productName":"Ethrel"}],"confidence":"high"}""")
            .ContainsKey("confidence").Should().BeFalse();
    }

    [Fact]
    public void An_answer_with_no_day_outcome_comes_out_without_one_not_as_WORK_RECORDED()
    {
        Normalize(_sut, """{"summary":"s","inputs":[{"productName":"Ethrel"}]}""").ContainsKey("dayOutcome").Should().BeFalse();
    }

    [Theory]
    [InlineData("WORKED_A_LOT")]
    [InlineData("")]
    [InlineData("   ")]
    public void A_day_outcome_that_is_not_one_of_the_four_is_not_turned_into_WORK_RECORDED(string said)
    {
        Normalize(_sut, $$"""{"summary":"s","inputs":[{"productName":"Ethrel"}],"dayOutcome":"{{said}}"}""")
            .ContainsKey("dayOutcome").Should().BeFalse();
    }

    [Theory]
    [InlineData("WORK_RECORDED")]
    [InlineData("NO_WORK_PLANNED")]
    [InlineData("work_recorded")]
    public void A_day_outcome_the_model_stated_is_kept_in_its_one_spelling(string said)
    {
        Normalize(_sut, $$"""{"summary":"s","inputs":[],"dayOutcome":"{{said}}"}""")["dayOutcome"]!.GetValue<string>()
            .Should().Be(said.ToUpperInvariant());
    }

    [Fact]
    public void A_disturbance_with_no_work_still_names_the_day_because_that_is_evidence_not_a_default()
    {
        Normalize(_sut, """{"summary":"s","disturbance":{"reason":"rain"}}""")["dayOutcome"]!.GetValue<string>()
            .Should().Be("DISTURBANCE_RECORDED");
    }

    // ── D13: the one list of words ───────────────────────────────────────────────────────

    [Fact]
    public void There_are_four_suggested_actions_and_only_those_four()
    {
        VoiceSuggestedActions.All.Should().Equal("auto_confirm", "review_flagged", "manual_review", "save_as_draft");
        VoiceSuggestedActions.AutoConfirm.Should().Be("auto_confirm");
        VoiceSuggestedActions.ReviewFlagged.Should().Be("review_flagged");
        VoiceSuggestedActions.ManualReview.Should().Be("manual_review");
        VoiceSuggestedActions.SaveAsDraft.Should().Be("save_as_draft");
    }

    [Theory]
    [InlineData("auto_confirm", true)]
    [InlineData("review_flagged", true)]
    [InlineData("manual_review", true)]
    [InlineData("save_as_draft", true)]
    [InlineData("ask_clarification", false)] // the phone once declared it; the server never sent it, and it is not in the one list
    [InlineData("AUTO_CONFIRM", false)]
    [InlineData("", false)]
    [InlineData(null, false)]
    public void Only_the_four_exact_words_are_known(string? word, bool known) => VoiceSuggestedActions.IsKnown(word).Should().Be(known);

    // ── D10 + D13: the suggestion is decided from what the answer carries ─────────────────

    private static readonly IReadOnlyDictionary<string, FieldConfidence> NoFieldLevels = new Dictionary<string, FieldConfidence>();

    private static IReadOnlyDictionary<string, FieldConfidence> Levels(params double[] scores) =>
        scores.Select((s, i) => (Key: $"field{i}", Value: FieldConfidence.Create((decimal)s)))
            .ToDictionary(x => x.Key, x => x.Value);

    private static string Action(string parsedLog, IReadOnlyDictionary<string, FieldConfidence>? levels = null, decimal? stated = null)
    {
        using var doc = JsonDocument.Parse(parsedLog);
        var action = ParseVoiceInputHandler.DetermineSuggestedAction(doc.RootElement, levels ?? NoFieldLevels, stated);
        VoiceSuggestedActions.IsKnown(action).Should().BeTrue($"'{action}' must be one of the four words");
        return action;
    }

    // Rows the server's check stamped true because there was NO quote to falsify (ApplyProvenanceVerification): a stamp, not evidence.
    private const string VerifiedRows =
        """{"inputs":[{"productName":"Ethrel","provenanceVerified":true}],"labour":[{"count":4,"provenanceVerified":true}]}""";

    // Rows that carry his quote AND whose quote the check found in his words: positive evidence.
    private const string QuotedRows =
        """{"inputs":[{"productName":"Ethrel","sourceText":"इथरेल मारले","provenanceVerified":true}],"labour":[{"count":4,"sourceText":"चार बायका","provenanceVerified":true}]}""";

    private const string OneUnverifiedRow =
        """{"inputs":[{"productName":"Ethrel","provenanceVerified":true}],"labour":[{"count":4,"provenanceVerified":false}]}""";

    [Fact]
    public void With_no_confidence_stated_rows_whose_quotes_are_all_in_his_words_are_taken_as_they_stand()
    {
        // Before: the made-up 0.75 landed in the middle band and this read "review_flagged" whatever the rows said.
        Action(QuotedRows).Should().Be("auto_confirm");
    }

    // ── fix round 1: auto_confirm needs POSITIVE evidence, never just the absence of a doubt ─────────────

    [Fact]
    public void The_least_evidenced_answer_no_number_no_levels_rows_with_no_quote_is_review_flagged_not_auto_confirm()
    {
        // The check stamps "verified" on a row that has no quote (nothing to falsify) - that stamp is not evidence.
        Action(VerifiedRows).Should().Be("review_flagged");
        Action("""{"inputs":[{"productName":"Ethrel"}]}""").Should().Be("review_flagged", "no mark, no quote, no number, no levels");
    }

    [Theory]
    [InlineData("""{"inputs":[{"productName":"Ethrel","sourceText":"   ","provenanceVerified":true}]}""")] // a blank quote is no quote
    [InlineData("""{"inputs":[{"productName":"Ethrel","sourceText":5,"provenanceVerified":true}]}""")] // not a string
    [InlineData("""{"inputs":[{"productName":"Ethrel","sourceText":"इथरेल मारले"}]}""")] // a quote nobody checked
    public void A_quote_that_is_blank_not_text_or_never_checked_is_not_evidence(string log)
    {
        Action(log).Should().Be("review_flagged");
    }

    [Fact]
    public void One_row_with_no_quote_among_quoted_rows_leaves_no_evidence_for_the_answer_as_a_whole()
    {
        Action(
            """{"inputs":[{"productName":"Ethrel","sourceText":"इथरेल मारले","provenanceVerified":true}],"labour":[{"count":4,"provenanceVerified":true}]}""")
            .Should().Be("review_flagged");
    }

    [Fact]
    public void A_stated_confidence_at_or_above_the_high_line_is_evidence_on_its_own()
    {
        Action(VerifiedRows, stated: 0.85m).Should().Be("auto_confirm");
        Action(VerifiedRows, stated: 0.84m).Should().Be("review_flagged");
    }

    [Fact]
    public void Per_field_levels_all_high_are_evidence_on_their_own()
    {
        Action("""{"inputs":[{"productName":"Ethrel"}]}""", Levels(0.95, 0.9)).Should().Be("auto_confirm");
    }

    [Fact]
    public void Evidence_never_outranks_a_doubt_an_unverified_row_or_an_unclear_part_still_means_review()
    {
        Action("""{"inputs":[{"productName":"Ethrel","sourceText":"इथरेल मारले","provenanceVerified":false}]}""", stated: 0.99m)
            .Should().Be("review_flagged");
        Action("""{"inputs":[{"productName":"Ethrel","sourceText":"इथरेल मारले","provenanceVerified":true}],"unclearSegments":[{"rawText":"x"}]}""")
            .Should().Be("review_flagged");
    }

    [Fact]
    public void With_no_confidence_stated_one_row_whose_quote_is_not_in_his_words_makes_it_review_flagged()
    {
        Action(OneUnverifiedRow).Should().Be("review_flagged");
    }

    [Theory]
    [InlineData("""{}""")]
    [InlineData("""{"inputs":[],"labour":[],"observations":[]}""")]
    public void With_no_row_at_all_there_is_nothing_to_confirm_and_a_person_must_look(string log)
    {
        Action(log).Should().Be("manual_review");
        Action(log, stated: 0.99m).Should().Be("manual_review");
    }

    [Fact]
    public void A_row_in_any_bucket_carries_the_mark_not_only_the_work_buckets()
    {
        Action("""{"observations":[{"textRaw":"x","provenanceVerified":false}]}""").Should().Be("review_flagged");
        Action("""{"plannedTasks":[{"title":"x","provenanceVerified":false}]}""").Should().Be("review_flagged");
        Action("""{"observations":[{"textRaw":"x","sourceText":"x","provenanceVerified":true}]}""").Should().Be("auto_confirm");
    }

    [Fact]
    public void A_row_with_no_mark_at_all_is_not_treated_as_failed_absent_stays_absent_but_it_is_not_evidence_either()
    {
        // Not "failed" (so a stated high confidence can still carry it) ...
        Action("""{"inputs":[{"productName":"Ethrel"}]}""", stated: 0.9m).Should().Be("auto_confirm");
        // ... and not "verified" (so with nothing else, a person looks).
        Action("""{"inputs":[{"productName":"Ethrel"}]}""").Should().Be("review_flagged");
    }

    [Fact]
    public void A_part_he_said_that_Sathi_could_not_understand_keeps_it_from_being_taken_as_it_stands()
    {
        Action("""{"inputs":[{"productName":"Ethrel","provenanceVerified":true}],"unclearSegments":[{"rawText":"त्या गोळ्या"}]}""")
            .Should().Be("review_flagged");
        Action("""{"inputs":[{"productName":"Ethrel","sourceText":"इथरेल मारले","provenanceVerified":true}],"unclearSegments":[{"rawText":"त्या गोळ्या"}]}""", stated: 0.95m)
            .Should().Be("review_flagged");
    }

    [Theory]
    [InlineData(0.95, "auto_confirm")]
    [InlineData(0.85, "auto_confirm")]
    [InlineData(0.70, "review_flagged")]
    [InlineData(0.50, "review_flagged")]
    [InlineData(0.30, "manual_review")]
    public void A_confidence_the_model_did_state_can_only_lower_the_suggestion(double stated, string expected)
    {
        Action(VerifiedRows, stated: (decimal)stated).Should().Be(expected);
    }

    [Fact]
    public void A_high_stated_confidence_never_raises_a_suggestion_above_what_the_marks_allow()
    {
        Action(OneUnverifiedRow, stated: 0.99m).Should().Be("review_flagged");
    }

    [Fact]
    public void Per_field_levels_decide_as_they_always_did_when_the_model_gave_them()
    {
        Action(VerifiedRows, Levels(0.95, 0.9)).Should().Be("auto_confirm");
        Action(VerifiedRows, Levels(0.95, 0.6)).Should().Be("review_flagged", "one medium field");
        Action(VerifiedRows, Levels(0.95, 0.2)).Should().Be("manual_review", "one low field");
        Action(VerifiedRows, Levels(0.2, 0.3, 0.1)).Should().Be("save_as_draft", "three low fields");
        Action(VerifiedRows, Levels(0.95, 0.9), stated: 0.3m).Should().Be("save_as_draft", "a stated confidence under the medium line");
    }

    [Fact]
    public void Per_field_levels_that_are_all_high_do_not_hide_a_row_that_failed_its_check()
    {
        Action(OneUnverifiedRow, Levels(0.95, 0.9)).Should().Be("review_flagged");
    }
}
