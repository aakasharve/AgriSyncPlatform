// spec: r18-build-plan-2026-12-31 (D-240 - an understood offline voice note saves by itself when the net comes back)
using System.Text.Json;
using FluentAssertions;
using ShramSafal.Application.UseCases.Logs.Content;
using Xunit;

namespace ShramSafal.Domain.Tests.Logs;

/// <summary>
/// A record the phone saved BY ITSELF when the net came back says so, with the time he spoke, so the owner's notice can name it
/// without a guess (P4). The mark is beside the buckets, strict, holds no words and no money, and a correction that says nothing
/// of it keeps it (P3).
/// </summary>
public sealed class SavedByItselfContentTests
{
    private static string? Check(string json)
    {
        using var doc = JsonDocument.Parse(json);
        return LogContentDocument.Validate(doc.RootElement);
    }

    [Theory]
    [InlineData("""{"schema":1,"savedByItself":{"spokenAtUtc":"2026-12-31T04:45:00Z"}}""")]
    [InlineData("""{"schema":1,"savedByItself":{"spokenAtUtc":"2026-12-31T04:45:00.123Z"}}""")]
    [InlineData("""{"schema":1,"savedByItself":null}""")]
    public void Accepted(string json) => Check(json).Should().BeNull();

    [Theory]
    [InlineData("true")]
    [InlineData("false")]
    [InlineData("\"yes\"")]
    [InlineData("1")]
    [InlineData("[]")]
    [InlineData("{}")]
    [InlineData("""{"spokenAtUtc":"2026-12-31T04:45:00"}""")]
    [InlineData("""{"spokenAtUtc":"2026-12-31T10:15:00+05:30"}""")]
    [InlineData("""{"spokenAtUtc":"not a date"}""")]
    [InlineData("""{"spokenAtUtc":""}""")]
    [InlineData("""{"spokenAtUtc":1767156300}""")]
    [InlineData("""{"spokenAtUtc":"2026-12-31T04:45:00Z","x":1}""")]
    [InlineData("""{"spokenAt":"2026-12-31T04:45:00Z"}""")]
    public void Refused(string value)
    {
        var problem = Check($$"""{"schema":1,"savedByItself":{{value}}}""");

        problem.Should().NotBeNull();
        problem.Should().Contain("savedByItself");
    }

    [Fact]
    public void Carried_forward_when_a_revision_omits_it()
    {
        var carried = LogContentDocument.CarrySavedByItselfForward(
            """{"schema":1,"savedByItself":{"spokenAtUtc":"2026-12-31T04:45:00Z"}}""",
            """{"schema":1,"labour":[]}""");

        carried.Should().Be("""{"schema":1,"labour":[],"savedByItself":{"spokenAtUtc":"2026-12-31T04:45:00Z"}}""");
    }

    [Fact]
    public void Carried_forward_when_a_revision_sends_null()
    {
        var carried = LogContentDocument.CarrySavedByItselfForward(
            """{"schema":1,"savedByItself":{"spokenAtUtc":"2026-12-31T04:45:00Z"}}""",
            """{"schema":1,"savedByItself":null}""");

        carried.Should().Be("""{"schema":1,"savedByItself":{"spokenAtUtc":"2026-12-31T04:45:00Z"}}""");
    }

    [Fact]
    public void Incoming_value_wins()
    {
        const string incoming = """{"schema":1,"savedByItself":{"spokenAtUtc":"2026-12-31T05:00:00Z"}}""";

        var carried = LogContentDocument.CarrySavedByItselfForward(
            """{"schema":1,"savedByItself":{"spokenAtUtc":"2026-12-31T04:45:00Z"}}""",
            incoming);

        carried.Should().BeSameAs(incoming);
    }

    [Theory]
    [InlineData("""{"schema":1}""", """{"schema":1,"labour":[]}""")]
    [InlineData("""{"schema":1,"savedByItself":null}""", """{"schema":1}""")]
    public void With_nothing_to_carry_the_incoming_document_is_returned_itself(string current, string incoming) =>
        LogContentDocument.CarrySavedByItselfForward(current, incoming).Should().BeSameAs(incoming);
}
