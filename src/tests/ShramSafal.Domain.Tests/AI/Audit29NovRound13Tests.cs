// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 - audit 29 Nov, lane L1 (AI-SORT), ROUND 13.
// The independent review of round 12 (findings U1 to U8) and its 14 sentences. The CTO's rule for every guard: a guard that
// deletes or rewrites what the farmer said acts only on clear evidence; when a sentence is ambiguous the row is KEPT.
using System.Text.Json.Nodes;
using ShramSafal.Application.UseCases.Logs.Content;
using ShramSafal.Infrastructure.AI;
using Xunit;

namespace ShramSafal.Domain.Tests.AI;

public sealed class Audit29NovRound13Tests
{
    private static JsonObject Normalize(string raw, string transcript) =>
        JsonNode.Parse(new AiResponseNormalizer().NormalizeVoiceJson(raw, serverTranscript: transcript))!.AsObject();

    /// <summary>Review sentence N, through the server's whole clean-up.</summary>
    private static JsonObject Sentence(int number)
    {
        var (words, answer) = Round13ReviewAnswers.Cases[number];
        return Normalize(answer, words);
    }

    private static List<JsonObject> Rows(JsonObject root, string bucket) =>
        root[bucket] is JsonArray rows ? rows.OfType<JsonObject>().ToList() : [];

    private static bool Tagged(JsonObject row, string key) => row[key] is JsonValue v && v.TryGetValue<bool>(out var flag) && flag;

    private static string Text(JsonNode? node) => node is JsonValue v && v.TryGetValue<string>(out var s) ? s : string.Empty;

    private static decimal? Number(JsonNode? node) => node is JsonValue v && v.TryGetValue<decimal>(out var d) ? d : null;

    private static bool IsALiveReminder(JsonObject task) =>
        !Tagged(task, PlannedWorkProjection.SaidAsDoneKey) && !Tagged(task, PlannedWorkProjection.TaskWordsMissingKey);

    // =============================================================================================== the 14 review sentences

    [Fact]
    public void S01_pruning_done_on_the_consultants_word_is_one_crop_activity_and_no_reminder()
    {
        var root = Sentence(1);

        var activity = Assert.Single(Rows(root, "cropActivities"));
        Assert.Equal("सल्लागाराच्या सांगण्यावरून छाटणी केली", Text(activity["sourceText"]));
        Assert.DoesNotContain(Rows(root, "plannedTasks"), IsALiveReminder);
        Assert.DoesNotContain(Rows(root, "observations"), o => o.ContainsKey(BoughtNotAppliedGuard.FromRemovedRowKey));
    }

    [Theory]
    [InlineData(2, "खत")] // "आणलेलं खत टाकून घेतलं"
    [InlineData(3, "एम-45")] // "साहेबांनी सांगितलं म्हणून एम-45 ची फवारणी घेतली"
    public void S02_S03_a_bought_or_advised_product_that_WAS_applied_keeps_its_input_row(int sentence, string product)
    {
        var root = Sentence(sentence);

        var input = Assert.Single(Rows(root, "inputs"));
        Assert.Equal(product, Text(input["rawProductName"]));
        Assert.True(input.ContainsKey("method")); // "टाकून" is put on the soil, "फवारणी" is a spray: said, so kept
        Assert.DoesNotContain(Rows(root, "observations"), o => o.ContainsKey(BoughtNotAppliedGuard.FromRemovedRowKey));
    }

    [Fact]
    public void S04_bought_billed_and_given_to_the_grapes_in_one_breath_is_an_input_AND_an_expense()
    {
        // No comma anywhere, and the row quotes only "दुकानातून युरिया आणला". "द्राक्षाला दिला" is the application.
        var root = Sentence(4);

        Assert.Equal("युरिया", Text(Assert.Single(Rows(root, "inputs"))["rawProductName"]));
        Assert.Equal(4200m, Number(Assert.Single(Rows(root, "activityExpenses"))["totalAmount"]));
    }

    [Fact]
    public void S05_a_purchase_with_its_price_is_no_input_and_the_twelve_hundred_is_an_expense()
    {
        // The model put the price on the input row as cost. The row goes; the money he said must not go with it (U4).
        var root = Sentence(5);

        Assert.Empty(Rows(root, "inputs"));
        var expense = Assert.Single(Rows(root, "activityExpenses"));
        Assert.Equal(1200m, Number(expense["totalAmount"]));
        Assert.Equal("युरिया", Text(expense["reason"]));
        Assert.Equal("दुकानातून युरिया आणलं, बाराशे रुपये", Text(expense["sourceText"])); // his words, not ours
        Assert.Equal("inputs", Text(expense[BoughtNotAppliedGuard.FromRemovedRowKey]));
        Assert.True(expense["provenanceVerified"]!.GetValue<bool>());
        Assert.Empty(Rows(root, "observations")); // the expense carries his words: no second copy
    }

    [Fact]
    public void S06_a_dealers_delivery_is_no_input_and_the_bill_stays()
    {
        var root = Sentence(6);

        Assert.Empty(Rows(root, "inputs"));
        Assert.Equal(4200m, Number(Assert.Single(Rows(root, "activityExpenses"))["totalAmount"]));
        Assert.Equal("युरिया पाठवलं आहे", Text(Assert.Single(Rows(root, "observations"))["textRaw"]));
    }

    [Fact]
    public void S07_a_mobile_recharge_keeps_its_amount_in_his_words()
    {
        var root = Sentence(7);

        var expense = Assert.Single(Rows(root, "activityExpenses"));
        Assert.Equal("मोबाईल रिचार्ज दोन हजार पाचशे पन्नास रुपये", Text(expense["sourceText"]));
        Assert.Equal(2550m, Number(expense["totalAmount"]));
        Assert.Equal("मोबाईल रिचार्ज दोन हजार पाचशे पन्नास रुपये.", Text(root["summary"]));
    }

    [Fact]
    public void S08_the_Aadhaar_and_the_phone_are_hidden_in_free_text_and_ids_and_structured_fields_are_untouched()
    {
        var root = Sentence(8);

        var labour = Assert.Single(Rows(root, "labour"));
        Assert.Equal($"सुनंदाचा आधार {SpokenIdNumberGuard.Mask} आणि फोन {SpokenIdNumberGuard.Mask}", Text(labour["sourceText"]));
        Assert.Equal($"सुनंदा, आधार {SpokenIdNumberGuard.Mask}", Text(labour["notes"]));
        Assert.DoesNotContain("9012", Text(root["summary"]), StringComparison.Ordinal);
        Assert.DoesNotContain("9000000000", Text(root["summary"]), StringComparison.Ordinal);

        // U3: a GUID whose middle groups are all digits matches the old "twelve digits in three groups" rule. Ids are not text.
        Assert.Equal(Round13ReviewAnswers.DigitGuid, Text(labour["id"]));
        var expense = Assert.Single(Rows(root, "activityExpenses"));
        Assert.Equal(Round13ReviewAnswers.DigitGuid, Text(expense["linkedActivityId"]));
        Assert.Equal("9000000000", Text(expense["id"])); // even an id that is ten digits long
        Assert.Equal("9000000000", Text(expense["vendorPhone"])); // U5: a designed structured field, not free text
        Assert.Equal(300m, Number(expense["totalAmount"]));
    }

    [Fact]
    public void S09_one_gram_per_litre_into_a_two_hundred_litre_tank_stays_per_litre()
    {
        // The row quotes only "टाकीत बाविस्टीन एक ग्रॅम" and the model labelled it per_tank; the sentence says प्रति लिटरप्रमाणे.
        var input = Assert.Single(Rows(Sentence(9), "inputs"));

        Assert.Equal(1m, Number(input["dosePerLitre"]));
        Assert.False(input.ContainsKey("basisUnit"));
        Assert.False(input.ContainsKey("dosePerTank"));
        Assert.False(input.ContainsKey("quantity"));
    }

    [Fact]
    public void S10_fifteen_grams_for_each_pump_is_quantity_15_basis_pump_and_no_per_litre_dose()
    {
        var input = Assert.Single(Rows(Sentence(10), "inputs"));

        Assert.False(input.ContainsKey("dosePerLitre"));
        Assert.Equal(15m, Number(input["quantity"]));
        Assert.Equal("g", Text(input["unit"]));
        Assert.Equal("pump", Text(input["basisUnit"]));
        Assert.Equal("per_pump", Text(input["doseBasis"]));
    }

    [Fact]
    public void S11_drip_said_for_the_cane_does_not_put_drip_on_the_grapes()
    {
        var rows = Rows(Sentence(11), "irrigation");

        Assert.Equal(2, rows.Count);
        var grapes = rows.Single(r => Text(r["sourceText"]).StartsWith("द्राक्षाला", StringComparison.Ordinal));
        var cane = rows.Single(r => Text(r["sourceText"]).StartsWith("उसाला", StringComparison.Ordinal));
        Assert.False(grapes.ContainsKey("method"));
        Assert.Equal("Drip", Text(cane["method"]));
    }

    [Fact]
    public void S12_eight_rupees_a_crate_and_fifty_crates_is_a_rate_and_a_count_and_no_total()
    {
        var expense = Assert.Single(Rows(Sentence(12), "activityExpenses"));

        Assert.Equal(8m, Number(expense[SaidAmountGuard.RateKey]));
        Assert.Equal("क्रेट", Text(expense[SaidAmountGuard.RateUnitKey]));
        Assert.Equal(50m, Number(expense["quantity"]));
        Assert.False(expense.ContainsKey("totalAmount"));
    }

    [Fact]
    public void S13_a_total_he_said_beside_the_rate_and_the_area_is_kept()
    {
        var expense = Assert.Single(Rows(Sentence(13), "activityExpenses"));

        Assert.Equal(6000m, Number(expense["totalAmount"]));
        Assert.Equal(3000m, Number(expense[SaidAmountGuard.RateKey]));
        Assert.Equal("एकर", Text(expense[SaidAmountGuard.RateUnitKey]));
        Assert.Equal(2m, Number(expense["quantity"]));
    }

    [Fact]
    public void S14_a_spray_done_the_day_before_yesterday_is_done_work_and_no_reminder()
    {
        var root = Sentence(14);

        Assert.Single(Rows(root, "cropActivities"));
        Assert.True(Tagged(Assert.Single(Rows(root, "plannedTasks")), PlannedWorkProjection.SaidAsDoneKey));
    }

    // =============================================================================================== U1 work done "on advice" is work done

    [Theory]
    // work done on advice, or on the consultant's word: NOT "advice only"
    [InlineData("सल्ल्याने छाटणी केली", false)]
    [InlineData("शिफारशीनुसार खुरपणी केली", false)]
    [InlineData("सल्लागाराच्या सांगण्यावरून छाटणी केली", false)]
    [InlineData("सल्लागाराने सांगितलं म्हणून विरळणी केली", false)]
    [InlineData("सल्ला दिला आणि विरळणी केली", false)]
    [InlineData("सल्लागार आले होते", false)]
    // the recommendation is the only thing that happened
    [InlineData("ट्रायकोडर्मा फवारण्याची शिफारस केली आहे", true)]
    [InlineData("गंधक फवारण्याचा सल्ला दिला", true)]
    [InlineData("छाटणी करण्याची शिफारस केली", true)]
    public void Only_a_sentence_whose_one_finished_thing_is_the_advice_itself_is_advice(string words, bool adviceOnly)
    {
        Assert.Equal(adviceOnly, BoughtNotAppliedGuard.IsAdviceAndNothingApplied(words));
    }

    [Theory]
    [InlineData("सल्ल्याने छाटणी केली", "छाटणी")]
    [InlineData("शिफारशीनुसार खुरपणी केली", "खुरपणी")]
    [InlineData("सल्लागाराच्या सांगण्यावरून छाटणी केली", "छाटणी")]
    public void A_crop_activity_done_on_advice_is_never_removed_and_its_task_is_no_reminder(string words, string title)
    {
        var root = Normalize(
            $$"""{"dayOutcome":"WORK_RECORDED","cropActivities":[{"title":"{{title}}","sourceText":"{{words}}"}],"plannedTasks":[{"title":"{{title}} करणे","sourceText":"{{words}}"}]}""",
            words);

        Assert.Equal(words, Text(Assert.Single(Rows(root, "cropActivities"))["sourceText"]));
        Assert.True(Tagged(Assert.Single(Rows(root, "plannedTasks")), PlannedWorkProjection.SaidAsDoneKey)); // not kept as a false reminder
        Assert.Empty(Rows(root, "observations"));
    }

    // =============================================================================================== U2 a real application is never removed

    [Theory]
    // the review's "not safe" sentences: each must keep its row
    [InlineData("आणलेलं खत टाकून घेतलं")]
    [InlineData("आणलेलं शेणखत पसरवलं")]
    [InlineData("साहेबांनी सांगितलं म्हणून एम-45 ची फवारणी घेतली")]
    [InlineData("शेतात पोहोचलो आणि फवारणी घेतली")]
    [InlineData("दुकानातून युरिया आणला चार हजार दोनशे बिल झालं आणि द्राक्षाला दिला")]
    // the review's "safe already" sentences: still kept
    [InlineData("खत आणलं आणि टाकलं")]
    [InlineData("औषध घेतलं आणि फवारलं")]
    [InlineData("युरिया दिला")]
    [InlineData("पाठवलेलं खत टाकलं")]
    public void An_application_said_beside_a_buy_or_told_word_keeps_its_input_row(string words)
    {
        Assert.False(BoughtNotAppliedGuard.IsNotAnApplication(words, words, adviceOnly: false));

        var root = Normalize($$"""{"dayOutcome":"WORK_RECORDED","inputs":[{"productName":"खत","rawProductName":"खत","type":"fertilizer","sourceText":"{{words}}"}]}""", words);
        Assert.Single(Rows(root, "inputs"));
    }

    [Theory]
    [InlineData("युरियाचं बिल दिलं")]
    [InlineData("दुकानातून युरिया आणलं, बाराशे रुपये दिले")]
    [InlineData("तुमचं युरिया पाठवलं आहे, बिल 4200")]
    public void Paying_for_it_is_still_not_applying_it(string words)
    {
        Assert.True(BoughtNotAppliedGuard.IsNotAnApplication(words, words, adviceOnly: false));
    }

    [Fact]
    public void A_row_that_quotes_only_the_purchase_is_kept_when_his_recording_goes_on_to_apply_it_with_no_comma()
    {
        const string words = "दुकानातून युरिया आणला चार हजार दोनशे बिल झालं आणि द्राक्षाला दिला";

        Assert.False(BoughtNotAppliedGuard.IsNotAnApplication("दुकानातून युरिया आणला", words, adviceOnly: false));
        Assert.True(BoughtNotAppliedGuard.SaysApplied(words)); // "द्राक्षाला दिला": given to the crop, whatever the bill before it
        Assert.False(BoughtNotAppliedGuard.SaysApplied("चार हजार दोनशे रुपये दिले")); // money right before "दिले": a payment
    }

    // =============================================================================================== U3 / U5 masking: free text only, and never an amount

    [Fact]
    public void Only_the_free_text_keys_of_a_row_are_ever_rewritten()
    {
        const string words = "रामूचा नंबर 9000000000 आहे, त्याला उद्या बोलवा";
        var root = Normalize(
            $$"""{"dayOutcome":"WORK_RECORDED","plannedTasks":[{"id":"{{Round13ReviewAnswers.DigitGuid}}","sourceObservationId":"1234 5678 9012","title":"रामूला 9000000000 वर बोलवणे","dueHint":"उद्या","category":"coordination","sourceText":"{{words}}"}]}""",
            words);

        var task = Assert.Single(Rows(root, "plannedTasks"));
        Assert.Equal(Round13ReviewAnswers.DigitGuid, Text(task["id"]));
        Assert.Equal("1234 5678 9012", Text(task["sourceObservationId"]));
        Assert.Equal($"रामूला {SpokenIdNumberGuard.Mask} वर बोलवणे", Text(task["title"]));
        Assert.Equal($"रामूचा नंबर {SpokenIdNumberGuard.Mask} आहे, त्याला उद्या बोलवा", Text(task["sourceText"]));
        Assert.All(SpokenIdNumberGuard.TextKeys, key => Assert.False(key == "id" || key.EndsWith("Id", StringComparison.Ordinal)));
    }

    [Theory]
    [InlineData("भाव 2500 3000 3500")] // three prices, not an Aadhaar: no Aadhaar word
    [InlineData("मोबाईल रिचार्ज दोन हजार पाचशे पन्नास रुपये")]
    [InlineData("खात्यात दोन लाख पन्नास हजार जमा")]
    [InlineData("फोन केला दोन तीन चार पाच पोती आली")]
    [InlineData("नंबर दोनमध्ये चार पाच सहा सात ट्रॉली शेणखत")]
    [InlineData("आधार कार्ड दिलं आणि दोन हजार पाचशे पन्नास रुपये घेतले")]
    [InlineData("0f8fad5b-1234-4567-8901-123456789012")]
    public void An_amount_a_price_list_or_an_id_is_never_hidden(string text)
    {
        Assert.Same(text, SpokenIdNumberGuard.Hide(text));
    }

    [Theory]
    [InlineData("आधार 1234 5678 9012", "आधार XXXX")]
    [InlineData("UID 1234 5678 9012 दिला", "UID XXXX दिला")]
    [InlineData("आधार नंबर बारा चौतीस छप्पन्न सत्तर नव्वद बारा", "आधार नंबर XXXX")]
    [InlineData("फोन 98765 43210", "फोन XXXX")]
    [InlineData("खाते 123456789012 मध्ये टाकले", "खाते XXXX मध्ये टाकले")]
    public void An_identity_number_with_its_cue_is_still_hidden(string text, string hidden)
    {
        Assert.Equal(hidden, SpokenIdNumberGuard.Hide(text));
    }

    // =============================================================================================== U6 per litre stays per litre

    [Theory]
    [InlineData("बाविस्टीन एक ग्रॅम प्रति लिटरप्रमाणे टाकलं", true)]
    [InlineData("लिटरसाठी दोन मिली घेतलं", true)]
    [InlineData("दोन ग्रॅम लिटर प्रमाणे", true)]
    [InlineData("लिटरला अडीच ग्रॅम", true)]
    [InlineData("एक टाकी, ५०० लिटर", false)]
    [InlineData("दोनशे लिटरच्या टाकीला शंभर एमएल", false)]
    public void What_says_per_litre(string words, bool perLitre)
    {
        Assert.Equal(perLitre, DoseBasisGuard.SaysPerLitre(words));
    }

    [Theory]
    [InlineData("दोनशे लिटरच्या टाकीत बाविस्टीन शंभर ग्रॅम", null)] // a litre word beside "in the tank": not clear, left alone
    [InlineData("टाकीत बाविस्टीन एक ग्रॅम", "tank")]
    [InlineData("एका टाकीत अप्लॉड दोनशे एमएल. तीन टाक्या, प्रत्येक दोनशे लिटर", "tank")]
    [InlineData("दोनशे लिटरच्या टाकीला शंभर एमएल इमिडाक्लोप्रिड", "tank")] // "for the tank": clear whatever its size
    [InlineData("प्रत्येक पंपाला 15 ग्रॅम टाकलं", "pump")]
    public void In_the_tank_is_per_tank_only_with_no_litre_word_beside_it(string words, string? basis)
    {
        Assert.Equal(basis, DoseBasisGuard.BasisSaid(words));
    }

    [Fact]
    public void A_per_tank_label_from_the_model_does_not_override_per_litre_said_in_the_sentence()
    {
        const string words = "फॉलिक्युर दीड मिली लिटरमागं घातलं एक टाकी मारली";
        var root = Normalize(
            """{"dayOutcome":"WORK_RECORDED","inputs":[{"productName":"Folicur","rawProductName":"फॉलिक्युर","dosePerLitre":1.5,"doseUnit":"ml","doseBasis":"tank","sourceText":"फॉलिक्युर दीड मिली"}]}""",
            words);

        var input = Assert.Single(Rows(root, "inputs"));
        Assert.Equal(1.5m, Number(input["dosePerLitre"]));
        Assert.False(input.ContainsKey("basisUnit"));
    }

    // =============================================================================================== U7 a method said for another row

    [Theory]
    // said for another crop or product, each a finished statement of its own: not this row's
    [InlineData("Drip", "द्राक्षाला पाणी दिलं", "द्राक्षाला पाणी दिलं आणि उसाला ठिबकने दिलं", false)]
    [InlineData("Drip", "द्राक्षाला पाट पाणी दिलं", "द्राक्षाला पाट पाणी दिलं आणि उसाला ठिबकने दिलं", false)]
    [InlineData("Spray", "युरिया टाकलं", "युरिया टाकलं आणि सल्फर फवारलं", false)]
    [InlineData("Spray", "युरिया दोन पोती दिलं", "युरिया दोन पोती दिलं मग सल्फर फवारलं", false)]
    // said for this row, or once for the whole list
    [InlineData("Drip", "उसाला ठिबकने दिलं", "द्राक्षाला पाट पाणी दिलं आणि उसाला ठिबकने दिलं", true)]
    [InlineData("Drip", "सुपर सोनाकाला दीड तास दिलं", "आज ठिबक माणिक चमनला अडीच तास आणि सुपर सोनाकाला दीड तास दिलं", true)]
    [InlineData("Spray", "सल्फर सहाशे ग्रॅम", "आज माणिक चमनला औषध मारलं, सल्फर सहाशे ग्रॅम", true)]
    public void A_method_supports_only_the_row_it_was_said_for(string method, string rowWords, string recording, bool stays)
    {
        Assert.Equal(stays, UnsaidDetailGuard.MethodIsSaid(method, rowWords, recording));
    }

    // =============================================================================================== U8 an advance is not "each"

    [Fact]
    public void An_advance_to_one_man_is_two_hundred_not_two_hundred_each()
    {
        const string words = "एकाला दोनशे रुपये उचल दिली, पाच गडी होते";
        var root = Normalize($$"""{"dayOutcome":"WORK_RECORDED","activityExpenses":[{"reason":"उचल","totalAmount":200,"sourceText":"{{words}}"}]}""", words);

        var expense = Assert.Single(Rows(root, "activityExpenses"));
        Assert.Equal(200m, Number(expense["totalAmount"]));
        Assert.False(expense.ContainsKey("amountEach"));
    }

    [Theory]
    // round 14 (H-0077 reopened): only an advance or a loan stops "each of N"; a pay or treat word is not needed
    [InlineData("चहा दिला, एकीला वीस रुपये खर्च, तेरा बायका", false)] // H-0077
    [InlineData("एकीला वीस रुपये खर्च, तेरा बायका", false)]
    [InlineData("एकाला तीनशे रुपये रोज, चार गडी", false)]
    [InlineData("एकाला दोनशे रुपये उचल दिली, पाच गडी होते", true)]
    [InlineData("एकाला पाचशे रुपये उसने दिले, तीन गडी होते", true)]
    [InlineData("एकाला मजुरीतून दोनशे रुपये ॲडव्हान्स दिला", true)]
    [InlineData("एकाला हजार रुपये कर्ज दिलं, चार जण होते", true)]
    public void Only_an_advance_or_a_loan_stops_each_of_N(string words, bool advance)
    {
        Assert.Equal(advance, SaidAmountGuard.SaysAnAdvanceOrLoan(words));
    }
}
