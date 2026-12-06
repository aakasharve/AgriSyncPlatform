// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (test app register S6, audit 29 Nov finding D12)
using System.Text.Json;
using FluentAssertions;
using ShramSafal.Application.UseCases.Logs.Content;
using Xunit;

namespace ShramSafal.Domain.Tests.Logs;

/// <summary>
/// Register S6, finding D12 - the part of what he said that Sathi could not understand is kept WITH the record (a list beside the buckets, like
/// the labour place mark), so it is still there tomorrow and on the owner's phone instead of being dropped when the record is saved. It is never a
/// work row: the buckets are work, this list is not. The shape is strict and its refusal sentences are pinned word for word. His words in it
/// (<c>rawText</c>) are already a words key, so erasure and the words gate cover them. The real-Postgres half (save, pull, erasure of the words in
/// it) is <c>DailyLogContentRealPostgresTests</c> (the UnclearSegments partial) and <c>DailyLogContentErasureRealPostgresTests</c> in
/// Sync.IntegrationTests - written, gated by the CTO.
/// </summary>
public sealed class UnclearSegmentsContentTests
{
    private static string? Check(string json)
    {
        using var doc = JsonDocument.Parse(json);
        return LogContentDocument.Validate(doc.RootElement);
    }

    private const string Refused =
        "content unclearSegments must be a list of at most 50 items, each an object with a string id and only the optional keys rawText and reason.";

    [Theory]
    [InlineData("""{"schema":1,"unclearSegments":[]}""")]
    [InlineData("""{"schema":1,"unclearSegments":[{"id":"u1"}]}""")]
    [InlineData("""{"schema":1,"unclearSegments":[{"id":"u1","rawText":"त्या गोळ्या","reason":"unknown_vocabulary"}]}""")]
    [InlineData("""{"schema":1,"unclearSegments":[{"id":"u1","rawText":"a"},{"id":"u2","reason":"incomplete_sentence"}]}""")]
    [InlineData("""{"schema":1,"inputs":[{"id":"i1"}],"unclearSegments":[{"id":"u1","rawText":"त्या गोळ्या"}]}""")]
    public void A_list_of_the_parts_that_were_not_understood_is_accepted(string json) => Check(json).Should().BeNull();

    [Fact]
    public void A_document_without_the_list_is_exactly_as_valid_as_it_was()
    {
        Check("""{"schema":1,"irrigation":[{"id":"irr-1","method":"Flood"}]}""").Should().BeNull();
    }

    [Theory]
    [InlineData("""{"schema":1,"unclearSegments":{}}""")] // a list, not an object
    [InlineData("""{"schema":1,"unclearSegments":"x"}""")]
    [InlineData("""{"schema":1,"unclearSegments":[1]}""")] // an item is an object
    [InlineData("""{"schema":1,"unclearSegments":[{"rawText":"त्या गोळ्या"}]}""")] // an item has an id
    [InlineData("""{"schema":1,"unclearSegments":[{"id":""}]}""")] // an id is not blank
    [InlineData("""{"schema":1,"unclearSegments":[{"id":7}]}""")] // an id is a string
    [InlineData("""{"schema":1,"unclearSegments":[{"id":"u1","confidence":0.4}]}""")] // no key the server does not know
    [InlineData("""{"schema":1,"unclearSegments":[{"id":"u1","userMessage":"किती वेळ?"}]}""")]
    public void A_list_of_the_wrong_shape_is_refused_in_these_exact_words(string json) => Check(json).Should().Be(Refused);

    [Fact]
    public void More_than_fifty_parts_are_refused_whole_not_trimmed()
    {
        string List(int n) => $$"""{"schema":1,"unclearSegments":[{{string.Join(",", Enumerable.Range(1, n).Select(i => $$"""{"id":"u{{i}}"}"""))}}]}""";

        Check(List(LogContentDocument.MaxUnclearSegments)).Should().BeNull();
        Check(List(LogContentDocument.MaxUnclearSegments + 1)).Should().Be(Refused);
    }

    [Fact]
    public void Two_parts_may_not_share_an_id_so_a_later_version_names_the_same_part()
    {
        Check("""{"schema":1,"unclearSegments":[{"id":"u1"},{"id":"u1"}]}""")
            .Should().Be("content unclearSegments holds two items with the same id.");
    }

    [Fact]
    public void His_words_and_the_reason_are_bounded_and_refused_in_these_exact_words()
    {
        var wordsAtCap = new string('अ', LogContentDocument.MaxUnclearRawTextLength);
        var reasonAtCap = new string('r', LogContentDocument.MaxUnclearReasonLength);

        Check($$"""{"schema":1,"unclearSegments":[{"id":"u1","rawText":"{{wordsAtCap}}","reason":"{{reasonAtCap}}"}]}""").Should().BeNull();
        Check($$"""{"schema":1,"unclearSegments":[{"id":"u1","rawText":"{{wordsAtCap}}x"}]}""")
            .Should().Be("content unclearSegments rawText must be a string of at most 1000 characters.");
        Check($$"""{"schema":1,"unclearSegments":[{"id":"u1","reason":"{{reasonAtCap}}x"}]}""")
            .Should().Be("content unclearSegments reason must be a string of at most 40 characters.");
        Check("""{"schema":1,"unclearSegments":[{"id":"u1","rawText":5}]}""")
            .Should().Be("content unclearSegments rawText must be a string of at most 1000 characters.");
    }

    [Fact]
    public void A_reason_the_server_has_no_word_for_is_kept_only_its_length_is_policed()
    {
        Check("""{"schema":1,"unclearSegments":[{"id":"u1","reason":"some_new_reason"}]}""").Should().BeNull();
    }

    [Fact]
    public void His_words_inside_an_unclear_part_are_taken_with_the_rest_of_his_words_on_erasure_and_the_id_and_reason_stay()
    {
        var stripped = LogContentDocument.StripWords(
            """{"schema":1,"unclearSegments":[{"id":"u1","rawText":"त्या गोळ्या","reason":"unknown_vocabulary"}]}""");

        using var document = JsonDocument.Parse(stripped);
        var part = document.RootElement.GetProperty("unclearSegments")[0];
        part.TryGetProperty("rawText", out _).Should().BeFalse("his words are erased wherever they sit");
        part.GetProperty("id").GetString().Should().Be("u1");
        part.GetProperty("reason").GetString().Should().Be("unknown_vocabulary");
    }

    [Fact]
    public void The_list_is_not_a_bucket_so_it_never_becomes_a_task_line_or_a_ledger_row()
    {
        LogContentDocument.UnclearSegmentsKey.Should().Be("unclearSegments");
        LogContentDocument.Buckets.Should().NotContain(LogContentDocument.UnclearSegmentsKey);
        LogContentDocument.Buckets.Should().HaveCount(7, "the seven buckets of work are unchanged");
    }
}
