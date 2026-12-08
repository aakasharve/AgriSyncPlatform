// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (founder 8 Dec 2026, draft v13 approved - "added later" is marked by its source)
using System.Text.Json;
using FluentAssertions;
using ShramSafal.Application.UseCases.Logs.Content;
using Xunit;

namespace ShramSafal.Domain.Tests.Logs;

/// <summary>
/// A record that was ADDED LATER - because Sathi asked a question, asked about a part that was not told, or he tapped "tell more" - says so,
/// so it can be told apart from what he first told (P8). The mark is beside the buckets, strict, holds no words and no money, and a later
/// correction of the record can never take it off or change it (P3): how a record came to exist does not change when its lines do.
/// </summary>
public sealed class AddedFromContentTests
{
    private static string? Check(string json)
    {
        using var doc = JsonDocument.Parse(json);
        return LogContentDocument.Validate(doc.RootElement);
    }

    private const string Refused =
        "content addedFrom must be an object with kind question, part or more, and a part name only for kind part.";

    [Theory]
    [InlineData("""{"schema":1,"addedFrom":{"kind":"question"}}""")]
    [InlineData("""{"schema":1,"addedFrom":{"kind":"more"}}""")]
    [InlineData("""{"schema":1,"addedFrom":{"kind":"part","part":"crop"}}""")]
    [InlineData("""{"schema":1,"addedFrom":{"kind":"part","part":"labour"}}""")]
    [InlineData("""{"schema":1,"addedFrom":{"kind":"part","part":"irrigation"}}""")]
    [InlineData("""{"schema":1,"addedFrom":{"kind":"part","part":"inputs"}}""")]
    [InlineData("""{"schema":1,"addedFrom":{"kind":"part","part":"expense"}}""")]
    [InlineData("""{"schema":1,"addedFrom":{"kind":"part","part":"machinery"}}""")]
    [InlineData("""{"schema":1,"addedFrom":{"kind":"part","part":"observation"}}""")]
    [InlineData("""{"schema":1,"addedFrom":{"kind":"part","part":"planned"}}""")]
    [InlineData("""{"schema":1,"addedFrom":null}""")]
    public void Where_a_record_was_added_from_is_accepted(string json) => Check(json).Should().BeNull();

    [Theory]
    [InlineData("""{"schema":1,"addedFrom":"question"}""")]
    [InlineData("""{"schema":1,"addedFrom":[]}""")]
    [InlineData("""{"schema":1,"addedFrom":{}}""")]
    [InlineData("""{"schema":1,"addedFrom":{"kind":"later"}}""")]
    [InlineData("""{"schema":1,"addedFrom":{"kind":7}}""")]
    [InlineData("""{"schema":1,"addedFrom":{"kind":"part"}}""")]
    [InlineData("""{"schema":1,"addedFrom":{"kind":"part","part":"money"}}""")]
    [InlineData("""{"schema":1,"addedFrom":{"kind":"question","part":"labour"}}""")]
    [InlineData("""{"schema":1,"addedFrom":{"kind":"question","words":"x"}}""")]
    public void Anything_else_is_refused_by_name(string json) => Check(json).Should().Be(Refused);

    [Fact]
    public void A_correction_that_says_nothing_of_it_keeps_the_mark()
    {
        var carried = LogContentDocument.CarryAddedFromForward(
            """{"schema":1,"addedFrom":{"kind":"part","part":"labour"}}""",
            """{"schema":1,"labour":[]}""");

        carried.Should().Be("""{"schema":1,"labour":[],"addedFrom":{"kind":"part","part":"labour"}}""");
    }

    [Fact]
    public void A_correction_cannot_change_the_mark()
    {
        var carried = LogContentDocument.CarryAddedFromForward(
            """{"schema":1,"addedFrom":{"kind":"question"}}""",
            """{"schema":1,"addedFrom":{"kind":"more"}}""");

        carried.Should().Be("""{"schema":1,"addedFrom":{"kind":"question"}}""");
    }

    [Theory]
    [InlineData("""{"schema":1}""", """{"schema":1,"labour":[]}""")]
    [InlineData("""{"schema":1,"addedFrom":null}""", """{"schema":1}""")]
    [InlineData("""{"schema":1,"addedFrom":{"kind":"more"}}""", """{"schema":1,"addedFrom":{"kind":"more"}}""")]
    public void With_nothing_to_carry_the_incoming_document_is_returned_itself(string current, string incoming) =>
        LogContentDocument.CarryAddedFromForward(current, incoming).Should().BeSameAs(incoming);
}
