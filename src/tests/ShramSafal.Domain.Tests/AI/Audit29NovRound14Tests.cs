// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 - audit 29 Nov, lane L1 (AI-SORT), ROUND 14.
// The re-review of round 13: V1 (masking must cover every word field, nested ones too), V2 (H-0077 reopened),
// V3 (the expense line written from a removed purchase row), V4 (a phone number with its country code).
using System.Text.Json.Nodes;
using ShramSafal.Application.UseCases.Logs.Content;
using ShramSafal.Infrastructure.AI;
using Xunit;

namespace ShramSafal.Domain.Tests.AI;

public sealed class Audit29NovRound14Tests
{
    private const string Aadhaar = "1234 5678 9012";
    private const string Guid = Round13ReviewAnswers.DigitGuid;

    private static JsonObject Normalize(string raw, string transcript) =>
        JsonNode.Parse(new AiResponseNormalizer().NormalizeVoiceJson(raw, serverTranscript: transcript))!.AsObject();

    private static List<JsonObject> Rows(JsonObject root, string bucket) =>
        root[bucket] is JsonArray rows ? rows.OfType<JsonObject>().ToList() : [];

    private static string Text(JsonNode? node) => node is JsonValue v && v.TryGetValue<string>(out var s) ? s : string.Empty;

    private static decimal? Number(JsonNode? node) => node is JsonValue v && v.TryGetValue<decimal>(out var d) ? d : null;

    private static string Masked(string before) => before.Replace(Aadhaar, SpokenIdNumberGuard.Mask, StringComparison.Ordinal);

    // =============================================================================================== V1 every word field, wherever it sits

    [Fact]
    public void Every_word_key_of_the_saved_record_is_a_key_this_guard_reads()
    {
        // The saved record's own list of "his words" is the source of truth; only the transcript itself is left out.
        Assert.All(LogContentDocument.WordKeys.Where(k => k != "fullTranscript"), key => Assert.Contains(key, SpokenIdNumberGuard.TextKeys));
        Assert.DoesNotContain("fullTranscript", SpokenIdNumberGuard.TextKeys);
        Assert.All(SpokenIdNumberGuard.TextKeys, key => Assert.False(key == "id" || key.EndsWith("Id", StringComparison.Ordinal)));
    }

    [Fact]
    public void An_Aadhaar_in_systemInterpretation_is_hidden()
    {
        const string words = "दादाचा आधार 1234 5678 9012 आहे, उद्या खत टाकायचं आहे";
        var root = Normalize(
            $$"""{"dayOutcome":"WORK_RECORDED","plannedTasks":[{"id":"{{Guid}}","title":"खत टाकणे","dueHint":"उद्या, आधार {{Aadhaar}} घेऊन","systemInterpretation":"दादाचा आधार {{Aadhaar}} नोंदवला; उद्या खत टाकणे","description":"आधार {{Aadhaar}}","sourceText":"उद्या खत टाकायचं आहे"}]}""",
            words);

        var task = Assert.Single(Rows(root, "plannedTasks"));
        Assert.Equal($"दादाचा आधार {SpokenIdNumberGuard.Mask} नोंदवला; उद्या खत टाकणे", Text(task["systemInterpretation"]));
        Assert.Equal($"आधार {SpokenIdNumberGuard.Mask}", Text(task["description"]));
        Assert.Equal($"उद्या, आधार {SpokenIdNumberGuard.Mask} घेऊन", Text(task["dueHint"]));
        Assert.Equal(Guid, Text(task["id"])); // the GUID with digit groups stays itself
    }

    [Fact]
    public void An_Aadhaar_in_nested_text_is_hidden_and_nested_ids_and_numbers_are_not_touched()
    {
        const string words = "पानांवर डाग दिसले, दादाचा आधार 1234 5678 9012 आहे, औषध आणायचं आहे, सल्फर चारशे ग्रॅम फवारलं";
        var raw = $$$"""
            {"dayOutcome":"WORK_RECORDED",
             "observations":[{"id":"{{{Guid}}}","noteType":"issue","textRaw":"पानांवर डाग दिसले","sourceText":"पानांवर डाग दिसले",
                "issue":{"note":"डाग; आधार {{{Aadhaar}}}","severityId":"{{{Aadhaar}}}"},
                "extractedTasks":[{"id":"{{{Guid}}}","sourceObservationId":"{{{Guid}}}","title":"औषध आणणे","rawText":"आधार {{{Aadhaar}}} आहे, औषध आणायचं आहे"}]}],
             "inputs":[{"productName":"Sulfur","rawProductName":"सल्फर","quantity":400,"unit":"g","method":"Spray","sourceText":"सल्फर चारशे ग्रॅम फवारलं",
                "numbers":{"quantity":{"value":400,"spokenText":"चारशे ग्रॅम, आधार {{{Aadhaar}}}","refId":"{{{Aadhaar}}}"}},
                "alsoSaid":{"dose":"आधार {{{Aadhaar}}}","linkedActivityId":"{{{Aadhaar}}}"},
                "vendorPhone":"9000000000"}]}
            """;

        var root = Normalize(raw, words);

        var note = Assert.Single(Rows(root, "observations"));
        Assert.Equal($"डाग; आधार {SpokenIdNumberGuard.Mask}", Text(note["issue"]!["note"]));
        Assert.Equal(Aadhaar, Text(note["issue"]!["severityId"])); // a reference key, even inside a nested object
        var extracted = note["extractedTasks"]![0]!.AsObject();
        Assert.Equal($"आधार {SpokenIdNumberGuard.Mask} आहे, औषध आणायचं आहे", Text(extracted["rawText"]));
        Assert.Equal(Guid, Text(extracted["id"]));
        Assert.Equal(Guid, Text(extracted["sourceObservationId"]));
        Assert.Equal(Guid, Text(note["id"]));

        var input = Assert.Single(Rows(root, "inputs"));
        var fact = input["numbers"]!["quantity"]!.AsObject();
        Assert.Equal($"चारशे ग्रॅम, आधार {SpokenIdNumberGuard.Mask}", Text(fact["spokenText"]));
        Assert.Equal(400m, Number(fact["value"])); // a number is never rewritten
        Assert.Equal(Aadhaar, Text(fact["refId"]));
        Assert.Equal($"आधार {SpokenIdNumberGuard.Mask}", Text(input["alsoSaid"]!["dose"])); // a word field that is an object
        Assert.Equal(Aadhaar, Text(input["alsoSaid"]!["linkedActivityId"]));
        Assert.Equal("9000000000", Text(input["vendorPhone"])); // a designed structured field, not a word field
        Assert.Equal(400m, Number(input["quantity"]));
    }

    [Fact]
    public void An_Aadhaar_anywhere_in_the_disturbance_text_is_hidden()
    {
        const string words = "आज काम बंद होतं, दादाचा आधार 1234 5678 9012 घेऊन बँकेत गेलो";
        var root = Normalize(
            $$$"""{"dayOutcome":"DISTURBANCE_RECORDED","disturbance":{"id":"{{{Guid}}}","scope":"FULL_DAY","group":"personal","reason":"बँकेत, आधार {{{Aadhaar}}}","note":"दादाचा आधार {{{Aadhaar}}} घेऊन बँकेत गेलो","impact":"काम बंद; आधार {{{Aadhaar}}}","sourceText":"दादाचा आधार {{{Aadhaar}}} घेऊन बँकेत गेलो","details":{"where":"बँक, आधार {{{Aadhaar}}}"} } }""",
            words);

        var blocked = root["disturbance"]!.AsObject();
        Assert.Equal(Masked("दादाचा आधार 1234 5678 9012 घेऊन बँकेत गेलो"), Text(blocked["note"]));
        Assert.Equal(Masked("काम बंद; आधार 1234 5678 9012"), Text(blocked["impact"]));
        Assert.Equal(Masked("बँकेत, आधार 1234 5678 9012"), Text(blocked["reason"])); // not a word key, but the whole object is his words
        Assert.Equal(Masked("बँक, आधार 1234 5678 9012"), Text(blocked["details"]!["where"]));
        Assert.Equal(Masked("दादाचा आधार 1234 5678 9012 घेऊन बँकेत गेलो"), Text(blocked["sourceText"]));
        Assert.Equal(Guid, Text(blocked["id"]));
        Assert.Equal("FULL_DAY", Text(blocked["scope"]));
        Assert.DoesNotContain("9012", blocked.ToJsonString().Replace(Guid, string.Empty, StringComparison.Ordinal), StringComparison.Ordinal);
    }

    // =============================================================================================== V2 H-0077 reopened

    [Theory]
    [InlineData("एकीला वीस रुपये खर्च, तेरा बायका")] // no pay or treat word at all
    [InlineData("आज सगळ्या बायकांना चहा दिला, एकीला वीस रुपये खर्च, तेरा बायका")] // H-0077 as recorded
    public void One_womans_twenty_with_a_head_count_is_twenty_each_and_never_a_total_of_twenty(string words)
    {
        var root = Normalize($$"""{"dayOutcome":"WORK_RECORDED","activityExpenses":[{"reason":"खर्च","totalAmount":20,"sourceText":"{{words}}"}]}""", words);

        var expense = Assert.Single(Rows(root, "activityExpenses"));
        Assert.Equal(20m, Number(expense["amountEach"]));
        Assert.False(expense.ContainsKey("totalAmount"));
    }

    [Fact]
    public void H_0077_the_stored_answer_is_still_twenty_each()
    {
        var (words, answer) = Round12StoredAnswers.Cases["H-0077"];
        var expense = Assert.Single(Rows(Normalize(answer, words), "activityExpenses"));

        Assert.Equal(20m, Number(expense["amountEach"]));
        Assert.False(expense.ContainsKey("totalAmount"));
    }

    [Theory]
    [InlineData("एकाला दोनशे रुपये उचल दिली, पाच गडी होते")]
    [InlineData("एकाला दोनशे रुपये उसने दिले, पाच गडी होते")]
    public void An_advance_or_a_loan_to_one_man_stays_his_two_hundred(string words)
    {
        var root = Normalize($$"""{"dayOutcome":"WORK_RECORDED","activityExpenses":[{"reason":"उचल","totalAmount":200,"sourceText":"{{words}}"}]}""", words);

        var expense = Assert.Single(Rows(root, "activityExpenses"));
        Assert.Equal(200m, Number(expense["totalAmount"]));
        Assert.False(expense.ContainsKey("amountEach"));
    }

    // =============================================================================================== V3 the expense line from a removed purchase row

    [Fact]
    public void A_price_per_bag_on_a_removed_purchase_row_is_never_written_as_a_total()
    {
        const string words = "दुकानातून युरिया आणलं, बाराशे रुपये पोतं, दोन पोती";
        var root = Normalize(
            $$"""{"dayOutcome":"WORK_RECORDED","inputs":[{"productName":"Urea","rawProductName":"युरिया","type":"fertilizer","price":1200,"quantity":2,"unit":"पोती","sourceText":"{{words}}"}]}""",
            words);

        Assert.Empty(Rows(root, "inputs"));
        Assert.DoesNotContain(Rows(root, "activityExpenses"), e => Number(e["totalAmount"]) == 1200m);
        Assert.Empty(Rows(root, "activityExpenses")); // and no 2400 either: nothing is multiplied

        // The price is not lost: it stays in his words, kept as the observation.
        var note = Assert.Single(Rows(root, "observations"));
        Assert.Equal(words, Text(note["textRaw"]));
        Assert.Contains("बाराशे रुपये पोतं", Text(note["sourceText"]), StringComparison.Ordinal);
        Assert.Equal("inputs", Text(note[BoughtNotAppliedGuard.FromRemovedRowKey]));
    }

    [Theory]
    // the same twelve hundred already stands on an expense line, as its amount for each, its rate, or its total
    [InlineData("दुकानातून युरिया आणलं, प्रत्येकी बाराशे रुपये", """{"reason":"युरिया","amountEach":1200,"sourceText":"प्रत्येकी बाराशे रुपये"}""", "amountEach")]
    [InlineData("दुकानातून युरिया आणलं, बाराशे रुपये प्रति पोतं", """{"reason":"युरिया","totalAmount":1200,"sourceText":"बाराशे रुपये प्रति पोतं"}""", "rate")]
    [InlineData("दुकानातून युरिया आणलं, बाराशे रुपये", """{"reason":"युरिया","totalAmount":1200,"sourceText":"बाराशे रुपये"}""", "totalAmount")]
    public void Money_that_already_stands_on_an_expense_line_gets_no_second_line(string words, string expenseJson, string key)
    {
        var root = Normalize(
            $$"""{"dayOutcome":"WORK_RECORDED","inputs":[{"productName":"Urea","rawProductName":"युरिया","type":"fertilizer","cost":1200,"sourceText":"दुकानातून युरिया आणलं"}],"activityExpenses":[{{expenseJson}}]}""",
            words);

        Assert.Empty(Rows(root, "inputs"));
        var expense = Assert.Single(Rows(root, "activityExpenses"));
        Assert.Equal(1200m, Number(expense[key]));
        Assert.False(expense.ContainsKey(BoughtNotAppliedGuard.FromRemovedRowKey)); // it is the model's own line
    }

    // =============================================================================================== V4 a phone number with its country code

    [Theory]
    [InlineData("+91-9876543210", "XXXX")] // no cue word at all
    [InlineData("त्याला +91 9876543210 वर बोलवा", "त्याला XXXX वर बोलवा")]
    [InlineData("+919876543210 वर", "XXXX वर")]
    [InlineData("91-9876543210 दिला", "XXXX दिला")]
    public void A_phone_number_with_its_country_code_is_hidden(string text, string hidden)
    {
        Assert.Equal(hidden, SpokenIdNumberGuard.Hide(text));
    }

    [Theory]
    [InlineData("प्लॉट 12-345-67 मध्ये पाणी दिलं")] // a plot code
    [InlineData("30-11-2026 ला फवारणी केली")] // a date
    [InlineData("2026-11-30")]
    [InlineData("खत 19-19-19 दिलं, 0-52-34 उद्या")]
    [InlineData("गट नंबर 123-4567-89")]
    [InlineData("0f8fad5b-1234-4567-8901-123456789012")] // the GUID whose groups are all digits
    [InlineData("8991-1234567890")] // a longer hyphenated code that only ends in "91-" plus ten digits
    public void A_hyphenated_code_or_a_date_is_not_a_phone_number(string text)
    {
        Assert.Same(text, SpokenIdNumberGuard.Hide(text));
    }
}
