// register G72 - placeSaid holds the words he said for WHERE a line happened, so it is one of his words: erasure, the words
// gate, a reader without words and the spoken ID-number mask cover it. The server's reading beside it is a value and stays, so a
// record without the words reads exactly as before (D-204; doctrine P4, P6, P8).
using System.Text.Json;
using System.Text.Json.Nodes;
using AgriSync.SharedKernel.Contracts.Ids;
using FluentAssertions;
using ShramSafal.Application.Contracts.Dtos;
using ShramSafal.Application.Services;
using ShramSafal.Application.UseCases.Logs.Content;
using ShramSafal.Domain.Common;
using ShramSafal.Domain.Logs;
using ShramSafal.Infrastructure.AI;
using Xunit;

namespace ShramSafal.Domain.Tests.Logs;

public sealed class PlaceSaidIsHisWordTests
{
    private static readonly Guid Farm = Guid.Parse("72000000-0000-4000-8000-0000000000f1");
    private static readonly Guid A = Guid.Parse("72000000-0000-4000-8000-0000000000a1");
    private static readonly Guid B = Guid.Parse("72000000-0000-4000-8000-0000000000a2");
    private static readonly Guid Maker = Guid.Parse("72000000-0000-4000-8000-000000000001");
    private static readonly Guid Reader = Guid.Parse("72000000-0000-4000-8000-000000000002");
    private static readonly DateTime At = new(2026, 12, 6, 6, 0, 0, DateTimeKind.Utc);

    private const string Said = "वरच्या रानात";

    private static string Ids(params Guid[] ids) => "[" + string.Join(",", ids.Select(id => "\"" + id.ToString("D") + "\"")) + "]";

    /// <summary>A record over A and B whose only line said another place and is not answered.</summary>
    private static string Open() =>
        "{\"schema\":1,\"cropActivities\":[{\"id\":\"c1\",\"title\":\"फवारणी\",\"placeSaid\":\"" + Said + "\",\"placeKind\":\"otherPlace\","
        + "\"targetPlotName\":\"वरची बाग\",\"placeAnchor\":" + Ids(A, B) + "}]}";

    private static DailyLog Record() => DailyLog.CreateForMultiPlot(
        Guid.NewGuid(), new FarmId(Farm), [A, B], new UserId(Maker), new DateOnly(2026, 12, 6), null, null, At);

    [Fact]
    public void Erasure_takes_the_words_and_the_record_still_reads_not_decided_on_the_same_reading()
    {
        var erased = LogContentDocument.StripWords(Open());

        using var document = JsonDocument.Parse(erased);
        var line = document.RootElement.GetProperty("cropActivities")[0];
        line.TryGetProperty("placeSaid", out _).Should().BeFalse("they are his words");
        erased.Should().NotContain(Said);
        line.GetProperty("placeKind").GetString().Should().Be("otherPlace");
        line.GetProperty("targetPlotName").GetString().Should().Be("वरची बाग");
        line.GetProperty("placeAnchor").GetArrayLength().Should().Be(2);
        line.GetProperty("title").GetString().Should().Be("फवारणी");
        var record = Record();
        OpenPlace.IsOpen(record, Open()).Should().BeTrue();
        OpenPlace.IsOpen(record, erased).Should().BeTrue("erasing words answers nothing");
        OpenPlace.AnyWaiting(record, erased).Should().BeTrue();
    }

    [Fact]
    public void A_reader_who_may_not_hear_the_words_is_not_sent_them_and_the_record_reaches_him_still_not_decided()
    {
        var record = Record();
        var row = DailyLogContent.Create(Guid.NewGuid(), record, 1, Open(), DailyLogContent.OriginCreate, null, new UserId(Maker), At, null, null);

        var withheld = row.ToDto(withWords: false).Document.GetRawText();
        var heard = row.ToDto(withWords: true).Document.GetRawText();

        withheld.Should().NotContain("placeSaid").And.NotContain(Said);
        heard.Should().Contain("placeSaid").And.Contain(Said);
        OpenPlace.IsOpen(record, withheld).Should().BeTrue();
    }

    [Fact]
    public void A_record_that_mentions_money_withholds_the_words_of_a_place_from_a_seat_without_see_money()
    {
        var record = Record();
        var withMoney = Open().Replace("\"title\":\"फवारणी\"", "\"title\":\"फवारणी\",\"cost\":500", StringComparison.Ordinal);
        using var parsed = JsonDocument.Parse(withMoney);
        var dto = record.ToDto([], new LogContentDto(1, 1, parsed.RootElement.Clone()));
        // See money and see wages both off.
        var noMoney = new FarmReadScope(
            Farm, OwnRecordsOnly: false, SeeMoney: false, SeeWages: false, SeeAttendance: true, SeeTests: true, SeeCompliance: true,
            SeeFarmOverview: true, IsPrimaryAccountHolder: false, AccessChangedAtUtc: null);

        var sent = ReadScopeProjection.Record(dto, noMoney, Reader);

        var text = sent.Content!.Document.GetRawText();
        sent.WordsWithheldForMoney.Should().BeTrue();
        text.Should().NotContain("placeSaid").And.NotContain(Said);
        sent.Content.Document.GetProperty("cropActivities")[0].GetProperty("placeKind").GetString().Should().Be("otherPlace");
    }

    [Fact]
    public void An_edit_made_on_a_copy_without_the_words_keeps_them_and_answering_stays_his_own_act()
    {
        // What a phone without the words holds, edited: the title changed.
        var edit = LogContentDocument.StripWords(Open()).Replace("फवारणी", "खुरपणी", StringComparison.Ordinal);

        var merged = LogContentDocument.CarryWordsForward(Open(), edit);

        using var document = JsonDocument.Parse(merged);
        var line = document.RootElement.GetProperty("cropActivities")[0];
        line.GetProperty("title").GetString().Should().Be("खुरपणी");
        line.GetProperty("placeSaid").GetString().Should().Be(Said);
        line.TryGetProperty("placeAnswered", out _).Should().BeFalse();
        OpenPlace.IsOpen(Record(), merged).Should().BeTrue();
    }

    [Fact]
    public void A_line_added_beside_erased_ones_gets_no_words_made_up_for_it()
    {
        var erased = LogContentDocument.StripWords(Open());
        var edit = erased.Replace(
            "\"cropActivities\":[", "\"cropActivities\":[{\"id\":\"c2\",\"title\":\"पाणी\"},", StringComparison.Ordinal);

        var marked = PlaceMarkProjection.MarkNewLinesOpen(erased, edit, [A, B]);

        marked.Should().NotContain("placeSaid");
        OpenPlace.IsOpen(Record(), marked).Should().BeTrue();
    }

    [Fact]
    public void A_phone_number_copied_into_the_place_words_is_hidden_like_in_any_other_word_field()
    {
        var root = JsonNode.Parse(
            """{"cropActivities":[{"id":"c1","placeSaid":"वरच्या रानात 9000000000","targetPlotName":"वरची बाग","placeKind":"otherPlace"}]}""")!
            .AsObject();

        SpokenIdNumberGuard.Apply(root);

        var line = root["cropActivities"]![0]!;
        line["placeSaid"]!.GetValue<string>().Should().Be("वरच्या रानात " + SpokenIdNumberGuard.Mask);
        line["targetPlotName"]!.GetValue<string>().Should().Be("वरची बाग");
        line["placeKind"]!.GetValue<string>().Should().Be("otherPlace");
    }
}
