// spec: r14-test-build-review-repair-plan-2026-12-14 (D3 prompt repair, founder go 15 Dec 2026: "Yes, fix them").
// The D3 live run on OpenAI (words only, 14-15 Dec) found three misses on the founder's own notes:
//   10:08 - "tractor-चे ₹1000 झाले" came back as a question "rent or fuel?" with no money (one run) although the
//           machine-money rule already said: no hire / fuel word => ONE expense row;
//   10:08 - "प्रत्येक ओळीला 10 पाट्यात खत गेलं" became a second "खत" row (14 Dec) or only a note (15 Dec), never the
//           amount of the urea he named;
//   10:21 - "Urea टाकणे आणि माती लावणे." came back IRRELEVANT_INPUT with the question "done today or later?".
// These tests pin the instructions and the worked examples every sorter gets - the farm-free prompt OpenAI receives first.
using System.Text.Json;
using ShramSafal.Application.Ports.External;
using ShramSafal.Infrastructure.AI;
using Xunit;

namespace ShramSafal.Domain.Tests.AI;

public sealed class R14D3OpenAiSortingRulesTests
{
    // The prompt OpenAI is sent: nothing about the farm (the same context AiOrchestrator.WordsOnlyPrompt builds).
    private static string WordsOnlyPrompt() =>
        new AiPromptBuilder().BuildVoiceParsingPrompt(
            new VoiceParseContext([], new FarmerProfileInfo([], [], [], null), new FarmContextInfo([]), null, null));

    private static (string Input, JsonElement Output) Example(string inputPart)
    {
        var example = Assert.Single(MarathiPromptData.FewShotExamples, e => e.Split('\n')[0].Contains(inputPart, StringComparison.Ordinal));
        var input = example.Split('\n')[0].Trim()["Input: \"".Length..^1];
        var output = JsonDocument.Parse(example[(example.IndexOf("Output: ", StringComparison.Ordinal) + "Output: ".Length)..].Trim()).RootElement;
        return (input, output);
    }

    private static int Count(JsonElement root, string bucket) =>
        root.TryGetProperty(bucket, out var rows) ? rows.GetArrayLength() : 0;

    [Fact]
    public void A_note_that_only_names_jobs_is_todays_work_and_is_never_asked_about()
    {
        // The fix is the worked example ALONE, never a written rule. Measured live on OpenAI, 15 Dec: every written
        // "job names are today's work" rule moved other notes. A long one sent a rain day ("काम झालं नाही") to
        // NO_WORK_PLANNED 3 of 10; a short one stored "सोमवारी पोटॅश टाकणे" as potash put on today (2 of 3). The example
        // alone: 10:21 done 3 of 3, the Monday note a plan 3 of 3, the rain day 9 of 10.
        var prompt = WordsOnlyPrompt();
        Assert.DoesNotContain("Job names in the -णे form", prompt, StringComparison.Ordinal);

        // The worked example: two named jobs are done work, and NOTHING in it is a plan. Measured on Sarvam, 15 Dec: when
        // the example also carried "उद्या पोटॅश टाकणे आहे" as a plan, Sarvam copied that half and made the founder's
        // "युरिया टाकणे" a plan 6 times in 6. Plans keep their own examples elsewhere (उद्या ... आहे / करायचं).
        var (input, output) = Example("करणे आणि");
        Assert.DoesNotContain("उद्या", input, StringComparison.Ordinal);
        Assert.Equal("WORK_RECORDED", output.GetProperty("dayOutcome").GetString());
        Assert.Equal(1, Count(output, "cropActivities"));
        Assert.Equal(1, Count(output, "inputs"));
        Assert.Equal(0, Count(output, "unclearSegments"));
        Assert.Equal(0, Count(output, "plannedTasks"));
    }

    [Fact]
    public void A_day_the_rain_stopped_is_a_weather_disturbance_not_a_plain_no_work_day()
    {
        // Added with the job-name example: measured live, that example alone let a rain day slip to NO_WORK_PLANNED.
        var (input, output) = Example("दिवसभर पाऊस होता");
        Assert.Equal("DISTURBANCE_RECORDED", output.GetProperty("dayOutcome").GetString());
        var disturbance = output.GetProperty("disturbance");
        Assert.Equal("FULL_DAY", disturbance.GetProperty("scope").GetString());
        Assert.Equal("weather", disturbance.GetProperty("group").GetString());
        Assert.Equal("rain", disturbance.GetProperty("reason").GetString());
        // FULL_DAY already says every part stopped, so no list: the phone's schema needs the array (empty is fine), and the
        // modular prompt forbids the snake-case segment word "crop_activity" (AiPromptBuilderTests).
        Assert.Equal(0, disturbance.GetProperty("blockedSegments").GetArrayLength());
        Assert.Contains(disturbance.GetProperty("note").GetString()!, input, StringComparison.Ordinal);
        Assert.Equal(0, Count(output, "cropActivities"));
        Assert.Equal(0, Count(output, "plannedTasks"));
    }

    [Fact]
    public void Money_said_for_a_machine_with_no_hire_or_fuel_word_is_one_expense_row_and_no_question()
    {
        var prompt = WordsOnlyPrompt();
        Assert.Contains("never ask whether it was rent or fuel", prompt, StringComparison.Ordinal);

        var (_, output) = Example("ट्रॅक्टरचे बाराशे रुपये झाले");
        var expense = Assert.Single(output.GetProperty("activityExpenses").EnumerateArray());
        Assert.Equal("ट्रॅक्टर", expense.GetProperty("reason").GetString());
        Assert.Equal(1200, expense.GetProperty("totalAmount").GetInt32());
        var machine = Assert.Single(output.GetProperty("machinery").EnumerateArray());
        Assert.False(machine.TryGetProperty("rentalCost", out _)); // the money is written ONCE
        Assert.False(machine.TryGetProperty("fuelCost", out _));
        Assert.Equal(0, Count(output, "unclearSegments"));
    }

    [Fact]
    public void A_later_amount_of_khat_belongs_to_the_one_product_he_named_and_a_per_row_dose_keeps_its_basis()
    {
        var prompt = WordsOnlyPrompt();
        Assert.Contains("ONE product, ONE row", prompt, StringComparison.Ordinal);
        // Review 15 Dec (D): खत goes only to the fertilizer he says he put on today (a spray product never takes it), and
        // never onto a row that already has an amount, nor onto a product he only plans.
        Assert.Contains("when he names a fertilizer he put on today", prompt, StringComparison.Ordinal);
        Assert.Contains("Exceptions: when that row already has an amount, or he named two or more such", prompt, StringComparison.Ordinal);
        Assert.Contains("it never goes onto a product he only plans", prompt, StringComparison.Ordinal);
        Assert.Contains("basisUnit \"row\"", prompt, StringComparison.Ordinal);

        var (input, output) = Example("प्रत्येक ओळीला");
        var row = Assert.Single(output.GetProperty("inputs").EnumerateArray()); // never a second "खत" row
        Assert.Equal("DAP", row.GetProperty("productName").GetString());
        Assert.Equal(2, row.GetProperty("quantity").GetInt32());
        Assert.Equal(1, row.GetProperty("basisQty").GetInt32());
        Assert.Equal("row", row.GetProperty("basisUnit").GetString());
        Assert.Equal(0, Count(output, "unclearSegments")); // no question about rows or basket size
        Assert.Equal(0, Count(output, "observations"));
        // Both of his phrases are quoted, joined by ". ", so each one is found in his words (provenance check).
        foreach (var phrase in row.GetProperty("sourceText").GetString()!.Split(". "))
        {
            Assert.Contains(phrase, input, StringComparison.Ordinal);
        }
    }
}
