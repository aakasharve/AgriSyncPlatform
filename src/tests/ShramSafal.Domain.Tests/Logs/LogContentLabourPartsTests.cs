// spec: r14-test-build-review-repair-plan-2026-12-14 (R14 A1b-server)
using System.Text.Json;
using System.Text.Json.Nodes;
using FluentAssertions;
using ShramSafal.Application.UseCases.Logs.Content;
using Xunit;

namespace ShramSafal.Domain.Tests.Logs;

/// <summary>
/// R14 A1b-server - the groups a labour total was split into ("15 जण होते. त्यातल्या 5 जणांनी ... 10 जणांनी ...") are kept WITH the record,
/// beside the buckets like the labour place mark: <c>labourParts: [{ id: labourAssignmentId, parts: [{ id, count?, activity?, sourceText? }] }]</c>.
/// Labour rows are not part of the content document, so each entry names its labour row by id. Strict shape, refused whole in pinned
/// sentences; an edit that does not send the key keeps what is stored (an older phone drops it), an edit that sends <c>[]</c> removes it. A
/// part's <c>sourceText</c> is his words: already a words key, so erasure and the words gate cover it, and an edit made without his words gets
/// them back on the same entry and part, matched by id, never by place. The handler half is <c>BindLedgerToSavedContentTests.LabourParts</c>;
/// the real-Postgres half is <c>DailyLogContentRealPostgresTests.LabourParts</c> and <c>DailyLogContentErasureRealPostgresTests</c>.
/// </summary>
public sealed class LogContentLabourPartsTests
{
    private const string Refused =
        "content labourParts must be a list of at most 50 entries, each an object with a string id and 1 to 20 parts, each part an object with a string id and only the optional keys count, activity and sourceText.";

    private const string Entry = "la-1";

    private static string? Check(string json)
    {
        using var doc = JsonDocument.Parse(json);
        return LogContentDocument.Validate(doc.RootElement);
    }

    private static string Doc(string labourParts) => $$"""{"schema":1,"labourParts":{{labourParts}}}""";

    // ── the shape ────────────────────────────────────────────────────────────────────────────────

    [Theory]
    [InlineData("""[]""")]
    [InlineData("""[{"id":"la-1","parts":[{"id":"part_1"}]}]""")]
    [InlineData("""[{"id":"la-1","parts":[{"id":"part_1","count":5,"activity":"माती लावणे","sourceText":"5 जणांनी माती लावली"},{"id":"part_2","count":10,"activity":"सरी काढणे","sourceText":"10 जणांनी सरी काढल्या"}]}]""")]
    [InlineData("""[{"id":"la-1","parts":[{"id":"p","count":1}]},{"id":"la-2","parts":[{"id":"p","count":10000}]}]""")]
    public void Validate_accepts_labourParts(string labourParts) => Check(Doc(labourParts)).Should().BeNull();

    [Fact]
    public void Validate_accepts_every_bound_at_its_cap()
    {
        var part = $$"""{"id":"{{new string('p', LogContentDocument.MaxItemIdLength)}}","count":10000,"activity":"{{new string('अ', LogContentDocument.MaxLabourPartActivityLength)}}","sourceText":"{{new string('श', LogContentDocument.MaxLabourPartSourceTextLength)}}"}""";
        Check(Doc($$"""[{"id":"{{new string('e', LogContentDocument.MaxLabourPartsEntryIdLength)}}","parts":[{{part}}]}]""")).Should().BeNull();

        var twentyParts = string.Join(",", Enumerable.Range(1, LogContentDocument.MaxPartsPerLabourEntry).Select(i => $$"""{"id":"p{{i}}"}"""));
        Check(Doc($$"""[{"id":"la-1","parts":[{{twentyParts}}]}]""")).Should().BeNull();

        var fiftyEntries = string.Join(",", Enumerable.Range(1, LogContentDocument.MaxLabourPartsEntries).Select(i => $$"""{"id":"la-{{i}}","parts":[{"id":"p"}]}"""));
        Check(Doc($$"""[{{fiftyEntries}}]""")).Should().BeNull();
    }

    [Theory]
    [InlineData("0")]
    [InlineData("-3")]
    [InlineData("10001")]
    [InlineData("1.5")]
    [InlineData("\"5\"")]
    [InlineData("null")]
    public void Validate_refuses_a_part_count_of_zero(string count) =>
        Check(Doc($$"""[{"id":"la-1","parts":[{"id":"p","count":{{count}}}]}]"""))
            .Should().Be("content labourParts part count must be a whole number from 1 to 10000.");

    [Theory]
    [InlineData("""[{"id":"la-1","parts":[{"id":"p","kind":"farmOperation"}]}]""")]          // a part key the server does not know
    [InlineData("""[{"id":"la-1","parts":[{"id":"p","systemInterpretation":"x"}]}]""")]
    [InlineData("""[{"id":"la-1","labourAssignmentId":"x","parts":[{"id":"p"}]}]""")]       // an entry key the server does not know
    [InlineData("""{"id":"la-1","parts":[{"id":"p"}]}""")]                                   // a list, not an object
    [InlineData("""[{"parts":[{"id":"p"}]}]""")]                                             // an entry has an id
    [InlineData("""[{"id":"","parts":[{"id":"p"}]}]""")]
    [InlineData("""[{"id":7,"parts":[{"id":"p"}]}]""")]
    [InlineData("""[{"id":"la-1"}]""")]                                                      // an entry has parts
    [InlineData("""[{"id":"la-1","parts":[]}]""")]                                           // 1 to 20 parts
    [InlineData("""[{"id":"la-1","parts":{}}]""")]
    [InlineData("""[{"id":"la-1","parts":[{"count":5}]}]""")]                                // a part has an id
    [InlineData("""[{"id":"la-1","parts":[{"id":""}]}]""")]
    [InlineData("""[{"id":"la-1","parts":[5]}]""")]
    [InlineData("""[5]""")]
    public void Validate_refuses_an_unknown_part_key(string labourParts) => Check(Doc(labourParts)).Should().Be(Refused);

    [Fact]
    public void Validate_refuses_every_bound_past_its_cap_whole_never_trimmed()
    {
        Check(Doc($$"""[{"id":"{{new string('e', LogContentDocument.MaxLabourPartsEntryIdLength + 1)}}","parts":[{"id":"p"}]}]""")).Should().Be(Refused);
        Check(Doc($$"""[{"id":"la-1","parts":[{"id":"{{new string('p', LogContentDocument.MaxItemIdLength + 1)}}"}]}]""")).Should().Be(Refused);

        var tooManyParts = string.Join(",", Enumerable.Range(1, LogContentDocument.MaxPartsPerLabourEntry + 1).Select(i => $$"""{"id":"p{{i}}"}"""));
        Check(Doc($$"""[{"id":"la-1","parts":[{{tooManyParts}}]}]""")).Should().Be(Refused);

        var tooManyEntries = string.Join(",", Enumerable.Range(1, LogContentDocument.MaxLabourPartsEntries + 1).Select(i => $$"""{"id":"la-{{i}}","parts":[{"id":"p"}]}"""));
        Check(Doc($$"""[{{tooManyEntries}}]""")).Should().Be(Refused);

        Check(Doc($$"""[{"id":"la-1","parts":[{"id":"p","activity":"{{new string('अ', LogContentDocument.MaxLabourPartActivityLength + 1)}}"}]}]"""))
            .Should().Be("content labourParts part activity must be a string of at most 200 characters.");
        Check(Doc("""[{"id":"la-1","parts":[{"id":"p","activity":5}]}]"""))
            .Should().Be("content labourParts part activity must be a string of at most 200 characters.");
        Check(Doc($$"""[{"id":"la-1","parts":[{"id":"p","sourceText":"{{new string('श', LogContentDocument.MaxLabourPartSourceTextLength + 1)}}"}]}]"""))
            .Should().Be("content labourParts part sourceText must be a string of at most 1000 characters.");
    }

    [Fact]
    public void Two_entries_or_two_parts_of_one_entry_may_not_share_an_id()
    {
        Check(Doc("""[{"id":"la-1","parts":[{"id":"p"}]},{"id":"la-1","parts":[{"id":"q"}]}]"""))
            .Should().Be("content labourParts holds two entries with the same id.");
        Check(Doc("""[{"id":"la-1","parts":[{"id":"p"},{"id":"p"}]}]"""))
            .Should().Be("content labourParts holds two parts with the same id in one entry.");
        Check(Doc("""[{"id":"la-1","parts":[{"id":"p"}]},{"id":"la-2","parts":[{"id":"p"}]}]""")).Should().BeNull(
            "a part id is unique within its entry");
    }

    [Fact]
    public void A_document_without_the_key_is_exactly_as_valid_as_it_was()
    {
        Check("""{"schema":1,"irrigation":[{"id":"irr-1","method":"Flood"}]}""").Should().BeNull();
        Check("""{"schema":1,"labourParts":null}""").Should().BeNull("null is the key unsaid, as for the labour place mark");
    }

    [Fact]
    public void The_list_is_not_a_bucket_so_it_never_becomes_a_task_line_or_a_ledger_row()
    {
        LogContentDocument.LabourPartsKey.Should().Be("labourParts");
        LogContentDocument.Buckets.Should().NotContain(LogContentDocument.LabourPartsKey);
        LogContentDocument.Buckets.Should().HaveCount(7);
    }

    // ── an edit ──────────────────────────────────────────────────────────────────────────────────

    private const string Stored = """
        {"schema":1,"cropActivities":[{"id":"c1","title":"सरी काढणे"}],
         "labourParts":[{"id":"la-1","parts":[{"id":"part_1","count":5,"sourceText":"5 जणांनी नाती लावून घेतली"},{"id":"part_2","count":10,"activity":"सरी काढणे","sourceText":"10 जणांनी सरी काढून घेतल्या"}]}]}
        """;

    [Theory]
    [InlineData("""{"schema":1,"cropActivities":[{"id":"c1","title":"सरी काढणे"}]}""")]
    [InlineData("""{"schema":1,"cropActivities":[{"id":"c1","title":"सरी काढणे"}],"labourParts":null}""")]
    public void Edit_without_labourParts_keeps_the_previous_parts(string incoming)
    {
        var carried = LogContentDocument.CarryLabourPartsForward(Stored, incoming);

        var after = JsonNode.Parse(carried)!.AsObject();
        JsonNode.DeepEquals(after["labourParts"], JsonNode.Parse(Stored)!["labourParts"]).Should().BeTrue(
            "every stored entry is carried whole: a phone that does not know the key drops it, and that is not his removal");
        after["cropActivities"]![0]!["title"]!.GetValue<string>().Should().Be("सरी काढणे", "the rest of his edit is as he sent it");
        Check(carried).Should().BeNull();
    }

    [Fact]
    public void Edit_with_empty_labourParts_removes_them()
    {
        const string incoming = """{"schema":1,"labourParts":[]}""";

        var carried = LogContentDocument.CarryLabourPartsForward(Stored, incoming);

        carried.Should().BeSameAs(incoming, "a key he sent, [] included, is kept as sent");
    }

    [Fact]
    public void Edit_with_its_own_labourParts_keeps_them_as_sent()
    {
        const string incoming = """{"schema":1,"labourParts":[{"id":"la-1","parts":[{"id":"part_1","count":6}]}]}""";

        LogContentDocument.CarryLabourPartsForward(Stored, incoming).Should().BeSameAs(incoming);
    }

    [Theory]
    [InlineData("""{"schema":1}""")]
    [InlineData("""{"schema":1,"labourParts":[]}""")]
    [InlineData("""{"schema":1,"labourPlace":{"placeKind":"unclear","placeAnchor":["p"]}}""")]
    public void With_no_stored_parts_the_incoming_document_is_returned_itself(string stored)
    {
        const string incoming = """{"schema":1,"irrigation":[{"id":"i1"}]}""";

        LogContentDocument.CarryLabourPartsForward(stored, incoming).Should().BeSameAs(incoming);
    }

    [Fact]
    public void Reordered_entries_and_parts_keep_their_own_words()
    {
        // His edit came without his words (a seat that may not hear them), with the entries and the parts in another order: each part
        // gets back ITS words, by entry id and part id, never by place.
        const string previous = """
            {"schema":1,"labourParts":[
              {"id":"la-1","parts":[{"id":"part_1","count":5,"sourceText":"5 जणांनी माती लावली"},{"id":"part_2","count":10,"sourceText":"10 जणांनी सरी काढल्या"}]},
              {"id":"la-2","parts":[{"id":"part_1","count":2,"sourceText":"2 बायकांनी खुरपणी केली"}]}]}
            """;
        const string withoutWords = """
            {"schema":1,"labourParts":[
              {"id":"la-2","parts":[{"id":"part_1","count":2}]},
              {"id":"la-1","parts":[{"id":"part_2","count":10},{"id":"part_1","count":4}]}]}
            """;

        var carried = JsonNode.Parse(LogContentDocument.CarryWordsForward(previous, withoutWords))!["labourParts"]!.AsArray();

        carried[0]!["parts"]![0]!["sourceText"]!.GetValue<string>().Should().Be("2 बायकांनी खुरपणी केली");
        carried[1]!["parts"]![0]!["sourceText"]!.GetValue<string>().Should().Be("10 जणांनी सरी काढल्या");
        carried[1]!["parts"]![1]!["sourceText"]!.GetValue<string>().Should().Be("5 जणांनी माती लावली");
        carried[1]!["parts"]![1]!["count"]!.GetValue<int>().Should().Be(4, "his edit's own value stays as he wrote it");
    }

    // ── his words ────────────────────────────────────────────────────────────────────────────────

    [Fact]
    public void StripWords_removes_part_sourceText()
    {
        LogContentDocument.WordKeys.Should().Contain("sourceText");

        var stripped = JsonNode.Parse(LogContentDocument.StripWords(Stored))!;

        var parts = stripped["labourParts"]![0]!["parts"]!.AsArray();
        parts.Should().HaveCount(2);
        parts.OfType<JsonObject>().Should().OnlyContain(p => !p.ContainsKey("sourceText"), "his words are erased wherever they sit");
        stripped["labourParts"]![0]!["id"]!.GetValue<string>().Should().Be(Entry);
        parts[0]!["id"]!.GetValue<string>().Should().Be("part_1");
        parts[0]!["count"]!.GetValue<int>().Should().Be(5);
        parts[1]!["activity"]!.GetValue<string>().Should().Be("सरी काढणे", "the job title is a value, not his words");
    }
}
