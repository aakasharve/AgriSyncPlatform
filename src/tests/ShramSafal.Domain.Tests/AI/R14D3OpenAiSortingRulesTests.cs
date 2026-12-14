// spec: r14-test-build-review-repair-plan-2026-12-14 (D3 prompt repair, founder go 15 Dec 2026: "Yes, fix them").
// The D3 live run on OpenAI (words only, 14-15 Dec) found three misses on the founder's own notes:
//   10:08 - "tractor-चे ₹1000 झाले" came back as a question "rent or fuel?" with no money (one run) although the
//           machine-money rule already said: no hire / fuel word => ONE expense row;
//   10:08 - "प्रत्येक ओळीला 10 पाट्यात खत गेलं" became a second "खत" row (14 Dec) or only a note (15 Dec), never the
//           amount of the urea he named;
//   10:21 - "Urea टाकणे आणि माती लावणे." came back IRRELEVANT_INPUT with the question "done today or later?".
// The fix lives ONLY in OpenAI's copy of the sorting prompt (OpenAiSortingAdditions). Measured live on 15 Dec, the same
// text in the shared prompt moved Sarvam, the backup: "सोमवारी पोटॅश टाकणे आणि खुरपणी करणे" saved as work done today
// 4 times in 6 (0 in 6 on the shared prompt as it was). These tests pin both: the shared prompt is untouched, and
// OpenAI's copy carries the rules and the worked examples.
using System.Text.Json;
using ShramSafal.Application.Ports.External;
using ShramSafal.Infrastructure.AI;
using ShramSafal.Infrastructure.Integrations.OpenAi;
using Xunit;

namespace ShramSafal.Domain.Tests.AI;

public sealed class R14D3OpenAiSortingRulesTests
{
    // The prompt OpenAI is sent before its own additions: nothing about the farm (as AiOrchestrator.WordsOnlyPrompt builds).
    private static string SharedWordsOnlyPrompt() =>
        new AiPromptBuilder().BuildVoiceParsingPrompt(
            new VoiceParseContext([], new FarmerProfileInfo([], [], [], null), new FarmContextInfo([]), null, null));

    private static (string Input, JsonElement Output) Example(string inputPart)
    {
        var example = Assert.Single(OpenAiSortingAdditions.Examples, e => e.Split('\n')[0].Contains(inputPart, StringComparison.Ordinal));
        var input = example.Split('\n')[0].Trim()["Input: \"".Length..^1];
        var output = JsonDocument.Parse(example[(example.IndexOf("Output: ", StringComparison.Ordinal) + "Output: ".Length)..].Trim()).RootElement;
        return (input, output);
    }

    private static int Count(JsonElement root, string bucket) =>
        root.TryGetProperty(bucket, out var rows) ? rows.GetArrayLength() : 0;

    private static int Occurrences(string text, string part)
    {
        var count = 0;
        for (var at = text.IndexOf(part, StringComparison.Ordinal); at >= 0; at = text.IndexOf(part, at + part.Length, StringComparison.Ordinal))
        {
            count++;
        }

        return count;
    }

    [Fact]
    public void The_shared_prompt_Sarvam_gets_carries_none_of_the_OpenAI_additions()
    {
        var shared = SharedWordsOnlyPrompt();
        Assert.DoesNotContain(OpenAiSortingAdditions.RulesHeader, shared, StringComparison.Ordinal);
        Assert.DoesNotContain("ONE product, ONE row", shared, StringComparison.Ordinal);
        Assert.DoesNotContain("never ask whether it was rent or fuel", shared, StringComparison.Ordinal);
        Assert.DoesNotContain("खुरपणी करणे आणि बाविस्टीन फवारणे", shared, StringComparison.Ordinal);
        Assert.DoesNotContain("आज डीएपी टाकलं. प्रत्येक ओळीला", shared, StringComparison.Ordinal);
    }

    [Fact]
    public void OpenAIs_copy_carries_the_block_once_after_the_shared_examples_and_before_the_last_rule()
    {
        var shared = SharedWordsOnlyPrompt();
        // If the last rule ever leaves the shared prompt, the block would silently move to the end: move the anchor with it.
        Assert.Equal(1, Occurrences(shared, OpenAiSortingAdditions.Anchor));

        var copy = OpenAiSortingAdditions.InsertInto(shared);
        Assert.Equal(1, Occurrences(copy, OpenAiSortingAdditions.RulesHeader));
        Assert.Equal(1, Occurrences(copy, OpenAiSortingAdditions.ExamplesHeader));
        var block = copy.IndexOf(OpenAiSortingAdditions.RulesHeader, StringComparison.Ordinal);
        Assert.True(block > copy.IndexOf("--- FEW SHOT EXAMPLES ---", StringComparison.Ordinal));
        Assert.True(block < copy.IndexOf(OpenAiSortingAdditions.Anchor, StringComparison.Ordinal));
        // nothing of the shared prompt is lost or reworded
        Assert.Equal(shared, copy.Remove(block, OpenAiSortingAdditions.Block().Length + 2));
    }

    [Fact]
    public void A_note_that_only_names_jobs_is_todays_work_and_is_never_asked_about()
    {
        // The fix is the worked example ALONE, never a written rule. Measured live on OpenAI, 15 Dec: every written
        // "job names are today's work" rule moved other notes (a rain day to NO_WORK_PLANNED 3 of 10; a short rule saved
        // "सोमवारी पोटॅश टाकणे" as potash put on today 2 of 3).
        Assert.DoesNotContain("-णे form", OpenAiSortingAdditions.Rules, StringComparison.Ordinal);

        // Two named jobs are done work, and NOTHING in it is a plan: with "उद्या पोटॅश टाकणे आहे" in it, a model copied
        // that half and made the founder's "युरिया टाकणे" a plan.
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
        // FULL_DAY already says every part stopped, so no list: the phone's schema needs the array (empty is fine).
        Assert.Equal(0, disturbance.GetProperty("blockedSegments").GetArrayLength());
        Assert.Contains(disturbance.GetProperty("note").GetString()!, input, StringComparison.Ordinal);
        Assert.Equal(0, Count(output, "cropActivities"));
        Assert.Equal(0, Count(output, "plannedTasks"));
    }

    [Fact]
    public void Money_said_for_a_machine_with_no_hire_or_fuel_word_is_one_expense_row_and_no_question()
    {
        Assert.Contains("never ask whether it was rent or fuel", OpenAiSortingAdditions.Rules, StringComparison.Ordinal);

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
        var rules = OpenAiSortingAdditions.Rules;
        Assert.Contains("ONE product, ONE row", rules, StringComparison.Ordinal);
        // Review 15 Dec (D): खत goes only to the fertilizer he says he put on today (a spray product never takes it), and
        // never onto a row that already has an amount, nor onto a product he only plans.
        Assert.Contains("when he names a fertilizer he put on today", rules, StringComparison.Ordinal);
        Assert.Contains("Exceptions: when that row already has an amount, or he named two or more such", rules, StringComparison.Ordinal);
        Assert.Contains("it never goes onto a product he only plans", rules, StringComparison.Ordinal);
        Assert.Contains("basisUnit \"row\"", rules, StringComparison.Ordinal);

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
