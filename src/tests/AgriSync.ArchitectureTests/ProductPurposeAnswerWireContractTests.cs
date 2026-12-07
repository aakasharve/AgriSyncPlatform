// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (Part 03 B4) - the phone's product-purpose answer, as it is really sent, must be
// readable by the server and storable. The phone's own test builds exactly this file (productPurposeApi.test.ts). Found 7 Dec 2026:
// the two halves were each tested alone, the phone sent null for numbers the server requires, and every answer was refused (400).
using System.Text.Json;
using FluentAssertions;
using ShramSafal.Api.Endpoints;
using Xunit;

namespace AgriSync.ArchitectureTests;

public sealed class ProductPurposeAnswerWireContractTests
{
    private const string Fixture = "tests/Fixtures/product-purpose-answer.request.json";

    [Fact]
    public void The_servers_reader_accepts_the_phones_answer_and_every_required_column_has_a_value()
    {
        var request = JsonSerializer.Deserialize<DfesQuestionEndpoints.RecordQuestionEventRequest>(
            File.ReadAllText(Locate(Fixture)), new JsonSerializerOptions(JsonSerializerDefaults.Web));

        request.Should().NotBeNull();
        // ssf.question_events refuses NULL in each of these.
        new[]
        {
            request!.Crop, request.AnchorDateType, request.TriggerType, request.QuestionType, request.Lens,
            request.AnswerModes, request.SafetyClass, request.BankVersion, request.QuestionEngineVersion,
        }.Should().NotContainNulls();
        request.QuestionKey.Should().Be("product.purpose");
        request.MarathiApproved.Should().BeTrue();
    }

    private static string Locate(string relativePath)
    {
        for (var dir = new DirectoryInfo(AppContext.BaseDirectory); dir is not null; dir = dir.Parent)
        {
            var candidate = Path.Combine(dir.FullName, relativePath);
            if (File.Exists(candidate))
            {
                return candidate;
            }
        }

        throw new FileNotFoundException($"Could not find '{relativePath}' walking up from {AppContext.BaseDirectory}.");
    }
}
