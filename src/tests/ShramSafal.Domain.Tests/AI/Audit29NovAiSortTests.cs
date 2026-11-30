// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 - audit 29 Nov, lane L1 (AI-SORT): findings B1, B3, B7, B11, C1, C2, C3, C5, C6, D1, D2.
// The raw answers below are the LIVE Gemini 3.5 Flash-Lite answers of 29 Nov (T1, T2, T4, T5, T7, T9), cut to the model's own
// keys, so every guard is proven on what the model really wrote.
using System.Text.Json;
using System.Text.Json.Nodes;
using ShramSafal.Application.Ports.External;
using ShramSafal.Application.UseCases.AI.ParseVoiceInput;
using ShramSafal.Application.UseCases.Logs.Content;
using ShramSafal.Infrastructure.AI;
using Xunit;

namespace ShramSafal.Domain.Tests.AI;

public sealed class Audit29NovAiSortTests
{
    private const string T1Words = "द्राक्षात आज सिलोमन मारलं, नेहमीप्रमाणे पाणी दिलं आणि उसाला पण माती लावली";
    private const string T2Words = "आज सगळ्या प्लॉटवर सल्फर फवारलं";
    private const string T4Words = "आज ट्रॅक्टरने द्राक्षात मॅन्कोझेब फवारलं, दोन टाक्या मारल्या, एक टाकी चारशे लिटरची";
    private const string T5Words = "आज हातपंपाने फवारणी केली, तीन गडी होते, प्रत्येकी चारशे रुपये दिले";
    private const string T9Words = "आज तिन्ही प्लॉटला ब्लोअरने फवारणी केली, ट्रॅक्टर चार तास चालला, डिझेल दहा लिटर लागलं";

    private const string T1Raw = """
        {"dayOutcome":"WORK_RECORDED","summary":"द्राक्षात सिलोमन फवारले आणि उसाला माती लावली",
         "cropActivities":[{"title":"माती लावणे","workTypes":["Earthing Up"],"sourceText":"उसाला पण माती लावली"}],
         "inputs":[{"productName":"Silomon","rawProductName":"सिलोमन","type":"other","method":"Spray","sourceText":"सिलोमन मारलं"}],
         "plannedTasks":[{"title":"पाणी देणे","dueHint":"नेहमीप्रमाणे"}]}
        """;

    private const string T2Raw = """
        {"dayOutcome":"WORK_RECORDED","summary":"सगळ्या प्लॉटवर सल्फर फवारलं",
         "cropActivities":[{"title":"फवारणी","workTypes":["Spraying"],"sourceText":"सल्फर फवारलं"}],
         "inputs":[{"productName":"Sulfur","rawProductName":"सल्फर","type":"fungicide","method":"Spray","sourceText":"सल्फर फवारलं"}],
         "plannedTasks":[{"title":"फवारणी करणे"}]}
        """;

    private const string T4Raw = """
        {"dayOutcome":"WORK_RECORDED","confidence":0.95,
         "cropActivities":[{"title":"फवारणी","workTypes":["Spraying"],"sourceText":"फवारलं"}],
         "inputs":[{"productName":"Mancozeb","rawProductName":"मॅन्कोझेब","type":"fungicide","method":"Spray","carrierVolume":800,"carrierUnit":"L","carrierMedium":"water","sourceText":"मॅन्कोझेब फवारलं, दोन टाक्या मारल्या, एक टाकी चारशे लिटरची"}],
         "machinery":[{"equipment":"Tractor","sourceText":"ट्रॅक्टरने"}]}
        """;

    private const string T5Raw = """
        {"dayOutcome":"WORK_RECORDED",
         "cropActivities":[{"title":"फवारणी","workTypes":["Spraying"],"method":"Hand pump","sourceText":"हातपंपाने फवारणी केली"}],
         "labour":[{"type":"HIRED","count":3,"sourceText":"तीन गडी होते","maleCount":3,"gender":"male"}],
         "activityExpenses":[{"expenseType":"Labour Wages","amount":1200,"notes":"प्रत्येकी चारशे रुपये दिले (३ गडी x ४०० रुपये)","sourceText":"प्रत्येकी चारशे रुपये दिले"}]}
        """;

    private const string T9Raw = """
        {"dayOutcome":"WORK_RECORDED","confidence":0.95,
         "cropActivities":[{"title":"फवारणी","workTypes":["Spraying"],"sourceText":"फवारणी केली"}],
         "machinery":[{"machineType":"Tractor","implement":"Blower","durationHours":4,"fuelQuantity":10,"fuelUnit":"लिटर","sourceText":"ब्लोअरने फवारणी केली, ट्रॅक्टर चार तास चालला, डिझेल दहा लिटर लागलं"}],
         "activityExpenses":[{"item":"डिझेल","quantity":10,"unit":"लिटर","sourceText":"डिझेल दहा लिटर लागलं"}]}
        """;

    private static JsonObject Normalize(string raw, string transcript) =>
        JsonNode.Parse(new AiResponseNormalizer().NormalizeVoiceJson(raw, serverTranscript: transcript))!.AsObject();

    private static JsonObject Row(JsonObject root, string bucket, int index = 0) => root[bucket]![index]!.AsObject();

    // =============================================================================================== L1.5 money and tanks

    [Fact]
    public void T5_the_wage_said_per_person_is_wagePerPerson_400_on_the_labour_row_and_no_1200_is_left_anywhere()
    {
        var root = Normalize(T5Raw, T5Words);

        var labour = Row(root, "labour");
        Assert.Equal(3, labour["count"]!.GetValue<int>());
        Assert.Equal(400m, labour["wagePerPerson"]!.GetValue<decimal>());
        Assert.Equal("प्रत्येकी चारशे रुपये दिले", labour["wageSourceText"]!.GetValue<string>());
        Assert.Equal("तीन गडी होते", labour["sourceText"]!.GetValue<string>()); // his words for the head count are not rewritten
        Assert.Empty(root["activityExpenses"]!.AsArray()); // the same wage is not on the record a second time
        Assert.DoesNotContain("1200", root.ToJsonString(), StringComparison.Ordinal);
        Assert.DoesNotContain("x ४००", root.ToJsonString(new JsonSerializerOptions { Encoder = System.Text.Encodings.Web.JavaScriptEncoder.UnsafeRelaxedJsonEscaping }), StringComparison.Ordinal);
    }

    [Fact]
    public void A_wage_the_model_already_put_on_the_labour_row_stays_and_a_multiplied_twin_expense_is_removed()
    {
        var root = Normalize(
            """{"dayOutcome":"WORK_RECORDED","labour":[{"type":"HIRED","count":3,"wagePerPerson":400,"sourceText":"तीन गडी होते, प्रत्येकी चारशे रुपये दिले"}],"activityExpenses":[{"reason":"मजुरी","totalAmount":1200,"sourceText":"प्रत्येकी चारशे रुपये दिले"}]}""",
            T5Words);

        Assert.Equal(400m, Row(root, "labour")["wagePerPerson"]!.GetValue<decimal>());
        Assert.False(Row(root, "labour").ContainsKey("wageSourceText"));
        Assert.Empty(root["activityExpenses"]!.AsArray());
    }

    [Fact]
    public void A_multiplied_wage_on_the_labour_row_is_replaced_by_the_one_he_said()
    {
        var root = Normalize(
            """{"dayOutcome":"WORK_RECORDED","labour":[{"type":"HIRED","count":3,"wagePerPerson":1200,"sourceText":"तीन गडी होते"}],"activityExpenses":[{"expenseType":"wages","amount":1200,"sourceText":"प्रत्येकी चारशे रुपये दिले"}]}""",
            T5Words);

        Assert.Equal(400m, Row(root, "labour")["wagePerPerson"]!.GetValue<decimal>());
        Assert.Empty(root["activityExpenses"]!.AsArray());
    }

    [Fact]
    public void With_two_groups_of_workers_the_wage_is_not_given_to_either_and_the_multiplied_amount_is_still_removed()
    {
        var words = "तीन गडी आणि दोन बायका होत्या, प्रत्येकी चारशे रुपये दिले";
        var root = Normalize(
            """{"dayOutcome":"WORK_RECORDED","labour":[{"type":"HIRED","count":3,"sourceText":"तीन गडी"},{"type":"HIRED","count":2,"sourceText":"दोन बायका होत्या"}],"activityExpenses":[{"expenseType":"wages","amount":2000,"sourceText":"प्रत्येकी चारशे रुपये दिले"}]}""",
            words);

        Assert.All(root["labour"]!.AsArray(), row => Assert.False(row!.AsObject().ContainsKey("wagePerPerson")));
        var expense = Row(root, "activityExpenses");
        Assert.Equal("wages", expense["reason"]!.GetValue<string>());
        Assert.False(expense.ContainsKey("totalAmount"));
        Assert.Equal(["totalAmount"], expense[SaidAmountGuard.RemovedKey]!.AsArray().Select(n => n!.GetValue<string>()).ToArray());
        Assert.Equal("प्रत्येकी चारशे रुपये दिले", expense["sourceText"]!.GetValue<string>()); // his words stay
    }

    [Theory]
    [InlineData("सुतळीला दोनशे रुपये लागले", 200)]
    [InlineData("सुतळीला २०० रुपये लागले", 200)]
    [InlineData("सुतळीला 200 रुपये लागले", 200)]
    [InlineData("चहापाण्याला बाराशे रुपये गेले", 1200)]
    [InlineData("वाहतुकीला दीड हजार दिले", 1500)]
    [InlineData("क्रेटला साडेतीनशे रुपये दिले", 350)]
    [InlineData("वाहतुकीला दोन हजार पाचशे रुपये दिले", 2500)]
    [InlineData("दोरीला पंचेचाळीस रुपये लागले", 45)]
    [InlineData("भाडं 1,600 रुपये दिलं", 1600)]
    public void An_amount_he_said_in_digits_or_words_stays(string words, int amount)
    {
        var raw = $$"""{"dayOutcome":"WORK_RECORDED","activityExpenses":[{"reason":"खर्च","totalAmount":{{amount}},"sourceText":"{{words}}"}]}""";

        var expense = Row(Normalize(raw, words), "activityExpenses");

        Assert.Equal(amount, expense["totalAmount"]!.GetValue<decimal>());
        Assert.False(expense.ContainsKey(SaidAmountGuard.RemovedKey));
    }

    [Fact]
    public void An_amount_he_did_not_say_is_removed_and_named_and_the_row_keeps_his_words()
    {
        var words = "आज ट्रॅक्टर भाड्याने आणला, दोन तास नांगरणी केली";
        var root = Normalize(
            """{"dayOutcome":"WORK_RECORDED","machinery":[{"type":"tractor","ownership":"rented","hoursUsed":2,"rentalCost":1600,"fuelCost":500,"fuelQuantity":8,"sourceText":"ट्रॅक्टर भाड्याने आणला, दोन तास नांगरणी केली"}]}""",
            words);

        var machine = Row(root, "machinery");
        Assert.Equal(2m, machine["hoursUsed"]!.GetValue<decimal>()); // said
        Assert.False(machine.ContainsKey("rentalCost"));
        Assert.False(machine.ContainsKey("fuelCost"));
        Assert.False(machine.ContainsKey("fuelQuantity"));
        Assert.Equal(["rentalCost", "fuelCost", "fuelQuantity"], machine[SaidAmountGuard.RemovedKey]!.AsArray().Select(n => n!.GetValue<string>()).ToArray());
        Assert.Equal("tractor", machine["type"]!.GetValue<string>());
        Assert.Equal("rented", machine["ownership"]!.GetValue<string>());
    }

    [Fact]
    public void With_no_transcript_no_amount_is_removed()
    {
        var root = JsonNode.Parse(new AiResponseNormalizer().NormalizeVoiceJson(
            """{"dayOutcome":"WORK_RECORDED","activityExpenses":[{"reason":"सुतळी","totalAmount":200}]}"""))!.AsObject();

        Assert.Equal(200m, Row(root, "activityExpenses")["totalAmount"]!.GetValue<decimal>());
    }

    [Fact]
    public void T4_two_tanks_of_four_hundred_litres_stay_two_and_four_hundred_never_eight_hundred()
    {
        var root = Normalize(T4Raw, T4Words);

        // CTO ruling M1: a per-tank size and a count are tankVolume + tankCount; carrierVolume is only a total he stated.
        var spray = Row(root, "inputs");
        Assert.Equal(400m, spray["tankVolume"]!.GetValue<decimal>());
        Assert.Equal(2m, spray["tankCount"]!.GetValue<decimal>());
        Assert.Equal("L", spray["tankUnit"]!.GetValue<string>());
        Assert.False(spray.ContainsKey("carrierVolume"));
        Assert.False(spray.ContainsKey("carrierVolumeBasis"));
        Assert.DoesNotContain("800", root.ToJsonString(), StringComparison.Ordinal);
        Assert.Empty(root["irrigation"]!.AsArray());
    }

    [Fact]
    public void A_carrier_volume_he_said_is_left_exactly_as_it_is()
    {
        var words = "आज 0-52-34 आणि बोरॉन एकत्र मिसळून फवारलं, पाणी चारशे लिटर वापरलं";
        var root = Normalize(
            """{"dayOutcome":"WORK_RECORDED","inputs":[{"productName":"Boron","method":"Spray","carrierVolume":400,"carrierUnit":"L","sourceText":"बोरॉन एकत्र मिसळून फवारलं, पाणी चारशे लिटर वापरलं"}]}""",
            words);

        var spray = Row(root, "inputs");
        Assert.Equal(400m, spray["carrierVolume"]!.GetValue<decimal>());
        Assert.False(spray.ContainsKey("tankCount"));
        Assert.False(spray.ContainsKey("carrierVolumeBasis"));
    }

    [Theory]
    [InlineData("तीन गडी, प्रत्येकी चारशे", new[] { 3, 400 }, 1200)]
    [InlineData("दोन टाक्या, एक टाकी चारशे लिटर", new[] { 2, 1, 400 }, 800)]
    [InlineData("४ तास, 10 लिटर", new[] { 4, 10 }, 40)]
    [InlineData("एक हजार लिटर पाणी", new[] { 1, 1000 }, 1001)]
    [InlineData("चारशे पन्नास रुपये", new[] { 400, 50, 450 }, 20000)]
    public void The_numbers_said_are_read_and_a_product_of_them_is_not_among_them(string words, int[] said, int notSaid)
    {
        var numbers = SaidNumbers.In(words);

        Assert.All(said, n => Assert.Contains((decimal)n, numbers));
        Assert.DoesNotContain((decimal)notSaid, numbers);
    }

    // =============================================================================================== L1.2 drifted keys

    [Fact]
    public void T4_the_tractor_arrives_as_type_tractor_whatever_the_model_called_the_key()
    {
        var machine = Row(Normalize(T4Raw, T4Words), "machinery");

        Assert.Equal("tractor", machine["type"]!.GetValue<string>());
        Assert.False(machine.ContainsKey("equipment"));
        Assert.Equal("ट्रॅक्टरने", machine["sourceText"]!.GetValue<string>());
        Assert.False(machine.ContainsKey("hoursUsed")); // none said, none invented
        Assert.False(machine.ContainsKey("ownership"));
    }

    [Fact]
    public void T9_machineType_and_durationHours_become_type_and_hoursUsed_with_their_values()
    {
        var root = Normalize(T9Raw, T9Words);

        var machine = Row(root, "machinery");
        Assert.Equal("tractor", machine["type"]!.GetValue<string>());
        Assert.Equal("Blower", machine["implement"]!.GetValue<string>());
        Assert.Equal(4m, machine["hoursUsed"]!.GetValue<decimal>());
        Assert.Equal(10m, machine["fuelQuantity"]!.GetValue<decimal>());
        Assert.Equal("लिटर", machine["fuelUnit"]!.GetValue<string>());
        Assert.False(machine.ContainsKey("machineType"));
        Assert.False(machine.ContainsKey("durationHours"));

        var expense = Row(root, "activityExpenses");
        Assert.Equal("डिझेल", expense["reason"]!.GetValue<string>());
        Assert.False(expense.ContainsKey("item"));
        Assert.False(expense.ContainsKey("totalAmount")); // no money was said
    }

    [Theory]
    [InlineData("equipment")]
    [InlineData("machineType")]
    public void A_drifted_machine_key_is_mapped_to_type_for_any_provider(string key)
    {
        var raw = $$"""{"dayOutcome":"WORK_RECORDED","machinery":[{"{{key}}":"TRACTOR","hours":3,"sourceText":"ट्रॅक्टर तीन तास चालला"}]}""";

        var machine = Row(Normalize(raw, "आज ट्रॅक्टर तीन तास चालला"), "machinery");

        Assert.Equal("tractor", machine["type"]!.GetValue<string>());
        Assert.Equal(3m, machine["hoursUsed"]!.GetValue<decimal>());
        Assert.False(machine.ContainsKey(key));
        Assert.False(machine.ContainsKey("hours"));
    }

    [Theory]
    [InlineData("expenseType", "amount")]
    [InlineData("item", "amount")]
    public void A_drifted_expense_key_is_mapped_to_reason_and_totalAmount(string reasonKey, string amountKey)
    {
        var raw = $$"""{"dayOutcome":"WORK_RECORDED","activityExpenses":[{"{{reasonKey}}":"सुतळी","{{amountKey}}":200,"sourceText":"सुतळीला दोनशे रुपये लागले"}]}""";

        var expense = Row(Normalize(raw, "सुतळीला दोनशे रुपये लागले"), "activityExpenses");

        Assert.Equal("सुतळी", expense["reason"]!.GetValue<string>());
        Assert.Equal(200m, expense["totalAmount"]!.GetValue<decimal>());
        Assert.False(expense.ContainsKey(reasonKey));
        Assert.False(expense.ContainsKey(amountKey));
    }

    // The machine-type words, the "both keys" case and the unknown machine are tested in Audit29NovRound2Tests (CTO ruling
    // H4 and review finding M5 changed them: the type is one today's phone can show, and no said word is dropped).

    // =============================================================================================== L1.4 done against planned

    [Fact]
    public void T1_the_watering_he_did_is_tagged_and_is_not_a_reminder()
    {
        var root = Normalize(T1Raw, T1Words);

        // Round 5 (CTO ruling S1): the task quotes nothing, so its clause is found by its title ("पाणी"): "नेहमीप्रमाणे पाणी दिलं",
        // a completed past. It is tagged as done and is no reminder.
        var task = Row(root, "plannedTasks");
        Assert.True(task[PlannedWorkProjection.SaidAsDoneKey]!.GetValue<bool>());
        Assert.Equal("पाणी देणे", task["title"]!.GetValue<string>()); // tagged, never deleted or rewritten
        // CTO ruling M8: the watering he did is on the record as ONE irrigation row, in his own words.
        Assert.Equal("नेहमीप्रमाणे पाणी दिलं", Assert.Single(root["irrigation"]!.AsArray())!["sourceText"]!.GetValue<string>());

        using var doc = JsonDocument.Parse(root.ToJsonString());
        Assert.Empty(PlannedWorkProjection.ProjectJob(Guid.NewGuid(), new DateOnly(2026, 11, 29), doc.RootElement));
    }

    [Fact]
    public void T2_the_spray_he_did_is_tagged_and_is_not_a_reminder()
    {
        var root = Normalize(T2Raw, T2Words);

        Assert.True(Row(root, "plannedTasks")[PlannedWorkProjection.SaidAsDoneKey]!.GetValue<bool>());
        using var doc = JsonDocument.Parse(root.ToJsonString());
        Assert.Empty(PlannedWorkProjection.ProjectJob(Guid.NewGuid(), new DateOnly(2026, 11, 29), doc.RootElement));
    }

    [Fact]
    public void T7_a_real_plan_is_not_tagged_and_is_still_a_reminder()
    {
        var root = Normalize(
            """{"dayOutcome":"NO_WORK_PLANNED","plannedTasks":[{"title":"सल्फर फवारणे","dueHint":"उद्या","category":"maintenance","sourceText":"उद्या सल्फर फवारायचं आहे"}]}""",
            "उद्या सल्फर फवारायचं आहे");

        Assert.False(Row(root, "plannedTasks").ContainsKey(PlannedWorkProjection.SaidAsDoneKey));
        using var doc = JsonDocument.Parse(root.ToJsonString());
        var reminder = Assert.Single(PlannedWorkProjection.ProjectJob(Guid.NewGuid(), new DateOnly(2026, 11, 29), doc.RootElement));
        Assert.Equal("सल्फर फवारणे", reminder.Title);
        Assert.Equal(new DateOnly(2026, 11, 30), reminder.DueDate);
    }

    [Fact]
    public void In_one_breath_of_done_and_planned_only_the_task_whose_own_words_are_past_is_tagged()
    {
        var root = Normalize(
            """{"dayOutcome":"WORK_RECORDED","inputs":[{"productName":"Sulfur","rawProductName":"सल्फर","method":"Spray","sourceText":"सल्फर फवारलं"}],"plannedTasks":[{"title":"खत टाकणे","dueHint":"उद्या","sourceText":"उद्या खत टाकायचं आहे"},{"title":"फवारणी करणे","sourceText":"सल्फर फवारलं"}]}""",
            "आज सल्फर फवारलं, उद्या खत टाकायचं आहे");

        Assert.False(Row(root, "plannedTasks", 0).ContainsKey(PlannedWorkProjection.SaidAsDoneKey));
        Assert.True(Row(root, "plannedTasks", 1)[PlannedWorkProjection.SaidAsDoneKey]!.GetValue<bool>());

        using var doc = JsonDocument.Parse(root.ToJsonString());
        var reminder = Assert.Single(PlannedWorkProjection.ProjectJob(Guid.NewGuid(), new DateOnly(2026, 11, 29), doc.RootElement));
        Assert.Equal("खत टाकणे", reminder.Title);
    }

    [Theory]
    // own words, due hint, transcript, tagged?
    [InlineData("नेहमीप्रमाणे पाणी दिलं", "", "नेहमीप्रमाणे पाणी दिलं", true)]
    [InlineData("सल्फर फवारलं", "", "आज सल्फर फवारलं, उद्या खत टाकायचं आहे", true)]
    [InlineData("काम झालं", "", "काम झालं", true)]
    [InlineData("उद्या खत टाकायचं आहे", "उद्या", "आज सल्फर फवारलं, उद्या खत टाकायचं आहे", false)]
    [InlineData("खत टाकायचे", "", "खत टाकायचे", false)] // obligation form without "आहे" is still a plan
    [InlineData("फवारणी करायची राहिली", "", "फवारणी करायची राहिली", false)]
    [InlineData("फवारणी पाहिजे", "", "पानांवर किडे दिसले, फवारणी पाहिजे", false)]
    [InlineData("परवा पाणी देणार", "", "परवा पाणी देणार", false)]
    [InlineData("फवारणी करायची होती पण राहिली", "", "फवारणी करायची होती पण राहिली", false)] // a past word, yet still to do
    [InlineData("पाणी दिलं, नंतर खत टाकणार", "", "पाणी दिलं, नंतर खत टाकणार", false)]
    [InlineData("", "उद्या", "आज सल्फर फवारलं", false)] // a due hint that names a later day is intent
    [InlineData("", "", "आज सल्फर फवारलं", false)] // no words of its own: "not his words" (round 4), not "said as done"
    [InlineData("", "", "आज सल्फर फवारलं, उद्या खत टाकायचं आहे", false)] // cannot tell which half it came from: left alone
    [InlineData("", "", "DAP मागव", false)] // an order to himself has no past word
    [InlineData("", "", "", false)]
    public void The_done_work_rule_on_a_planned_task(string ownWords, string dueHint, string transcript, bool tagged)
    {
        Assert.Equal(tagged, DoneWorkPlannedTaskGuard.IsSaidAsDone(ownWords, dueHint, transcript));
    }

    [Fact]
    public void A_tagged_item_in_a_saved_content_document_is_not_projected_and_its_untagged_neighbour_is()
    {
        using var doc = JsonDocument.Parse(
            """{"plannedTasks":[{"id":"a","title":"पाणी देणे","saidAsDone":true},{"id":"b","title":"खत टाकणे","dueHint":"उद्या"},{"id":"c","title":"फवारणी करणे","saidAsDone":false}]}""");

        var reminders = PlannedWorkProjection.Project(Guid.NewGuid(), new DateOnly(2026, 11, 29), doc.RootElement);

        Assert.Equal(["b", "c"], reminders.Select(r => r.ItemKey).ToArray());
    }

    [Fact]
    public void The_future_task_guard_for_crop_activities_still_works_beside_the_new_one()
    {
        var root = Normalize(
            """{"dayOutcome":"WORK_RECORDED","cropActivities":[{"title":"खुरपणी","sourceText":"खुरपणी पण करायची आहे"}],"plannedTasks":[{"title":"खुरपणी करणे","sourceText":"खुरपणी पण करायची आहे"}]}""",
            "उद्या board तयार करायचा आहे आणि खुरपणी पण करायची आहे");

        Assert.True(Row(root, "cropActivities")[PlannedOnlyMarker.Key]!.GetValue<bool>());
        Assert.False(Row(root, "plannedTasks").ContainsKey(PlannedWorkProjection.SaidAsDoneKey));
    }

    // =============================================================================================== L1.4 water: irrigation against carrier

    [Fact]
    public void A_bare_watering_row_survives_the_guards_as_one_irrigation_row_with_no_method_and_no_hours()
    {
        var root = Normalize(
            """{"dayOutcome":"WORK_RECORDED","irrigation":[{"method":"Flood","sourceText":"नेहमीप्रमाणे पाणी दिलं"}],"plannedTasks":[]}""",
            "नेहमीप्रमाणे पाणी दिलं");

        var water = Assert.Single(root["irrigation"]!.AsArray())!.AsObject();
        Assert.Equal("नेहमीप्रमाणे पाणी दिलं", water["sourceText"]!.GetValue<string>());
        Assert.False(water.ContainsKey("method")); // "as usual" is not a method
        Assert.False(water.ContainsKey("durationHours"));
        Assert.False(water.ContainsKey("role")); // it is watering, not a spray's tank water
        Assert.Equal("WORK_RECORDED", root["dayOutcome"]!.GetValue<string>());
        Assert.Empty(root["plannedTasks"]!.AsArray());
    }

    [Fact]
    public void Water_said_with_a_spray_stays_the_sprays_carrier_and_its_irrigation_twin_is_not_watering()
    {
        var words = "आज इथरेल 300 मिली फवारणी केली, पाणी 400 लिटर वापरलं";
        var root = Normalize(
            """{"dayOutcome":"WORK_RECORDED","inputs":[{"productName":"Ethrel","method":"Spray","carrierMedium":"water","carrierVolume":400,"carrierUnit":"L","sourceText":"इथरेल 300 मिली फवारणी केली, पाणी 400 लिटर वापरलं"}],"irrigation":[{"waterVolumeLitres":400,"sourceText":"पाणी 400 लिटर वापरलं"}]}""",
            words);

        Assert.Equal(400m, Row(root, "inputs")["carrierVolume"]!.GetValue<decimal>());
        Assert.Equal("spray-carrier", Row(root, "irrigation")["role"]!.GetValue<string>());
    }

    [Fact]
    public void The_few_shots_teach_both_water_lessons()
    {
        JsonElement Output(string inputMarker)
        {
            var example = MarathiPromptData.FewShotExamples.Single(e => e.Contains($"Input: \"{inputMarker}\"", StringComparison.Ordinal));
            return JsonDocument.Parse(example[(example.IndexOf("Output: ", StringComparison.Ordinal) + "Output: ".Length)..].Trim()).RootElement;
        }

        // A bare past watering: ONE irrigation row, no method, no hours, and not a planned task.
        var bare = Output("आज पाणी दिलं.");
        var water = Assert.Single(bare.GetProperty("irrigation").EnumerateArray());
        Assert.Equal("पाणी दिलं", water.GetProperty("sourceText").GetString());
        Assert.False(water.TryGetProperty("method", out _));
        Assert.False(water.TryGetProperty("durationHours", out _));
        Assert.Equal(0, bare.GetProperty("plannedTasks").GetArrayLength());
        Assert.Equal(1, bare.GetProperty("unclearSegments").GetArrayLength()); // it still asks how long

        // Water said with a spray: on the spray row as carrierVolume, irrigation empty.
        var carrier = Output("आज इथरेल 300 मिली फवारणी केली, पाणी 400 लिटर वापरलं.");
        Assert.Equal(400, carrier.GetProperty("inputs")[0].GetProperty("carrierVolume").GetInt32());
        Assert.Equal(0, carrier.GetProperty("irrigation").GetArrayLength());
        var mixed = Output("१०० लिटर पाण्यात बाविस्तीन मिसळून फवारणी केली.");
        Assert.Equal(100, mixed.GetProperty("inputs")[0].GetProperty("carrierVolume").GetInt32());
        Assert.Equal(0, mixed.GetProperty("irrigation").GetArrayLength());
    }

    [Fact]
    public void No_few_shot_teaches_a_task_for_work_that_was_done_or_a_method_or_number_that_was_not_said()
    {
        foreach (var example in MarathiPromptData.FewShotExamples)
        {
            var input = example.Split('\n')[0].Trim()["Input: \"".Length..^1];
            using var doc = JsonDocument.Parse(example[(example.IndexOf("Output: ", StringComparison.Ordinal) + "Output: ".Length)..].Trim());
            var root = doc.RootElement;

            if (root.TryGetProperty("plannedTasks", out var planned))
            {
                foreach (var task in planned.EnumerateArray())
                {
                    // Every planned task carries his own words, they are in the input, and they look ahead.
                    var words = task.GetProperty("sourceText").GetString()!;
                    Assert.Contains(words, input, StringComparison.OrdinalIgnoreCase);
                    Assert.False(DoneWorkPlannedTaskGuard.IsSaidAsDone(words, string.Empty, input), $"few-shot teaches a done job as a task: {words}");
                }
            }

            if (root.TryGetProperty("irrigation", out var irrigation))
            {
                foreach (var row in irrigation.EnumerateArray().Where(r => r.TryGetProperty("method", out _) && r.TryGetProperty("sourceText", out _)))
                {
                    Assert.True(
                        UnsaidDetailGuard.MethodIsSupported(row.GetProperty("method").GetString()!, row.GetProperty("sourceText").GetString()!),
                        $"few-shot teaches an irrigation method he did not say: {input}");
                }
            }

            // Machinery and expense rows only use the contract's key names, and no amount that is not in the input.
            var said = SaidNumbers.In(input);
            foreach (var (bucket, allowed) in new[]
                     {
                         ("machinery", new[] { "type", "implement", "ownership", "hoursUsed", "fuelQuantity", "fuelUnit", "rentalCost", "fuelCost", "sourceText", "placeSaid" }),
                         ("activityExpenses", new[] { "reason", "totalAmount", "sourceText", "placeSaid" }),
                     })
            {
                if (!root.TryGetProperty(bucket, out var rows))
                {
                    continue;
                }

                foreach (var row in rows.EnumerateArray())
                {
                    Assert.All(row.EnumerateObject(), p => Assert.Contains(p.Name, allowed));
                    Assert.All(
                        row.EnumerateObject().Where(p => p.Value.ValueKind == JsonValueKind.Number),
                        p => Assert.Contains(p.Value.GetDecimal(), said));
                }
            }
        }
    }

    // =============================================================================================== L1.1 / L1.3 / L1.6 / L1.7 the prompt

    [Fact]
    public void The_prompt_lists_the_whole_farm_with_the_chosen_plots_marked()
    {
        var prompt = new AiPromptBuilder().BuildVoiceParsingPrompt(Farm("द्राक्ष 1"));

        Assert.Contains("- Crops: [Grapes, Sugarcane]", prompt, StringComparison.Ordinal);
        Assert.Contains("  - Grapes: द्राक्ष 1 [CHOSEN], द्राक्ष 2, द्राक्ष 3", prompt, StringComparison.Ordinal);
        Assert.Contains("  - Sugarcane: ऊस प्लॉट", prompt, StringComparison.Ordinal);
        Assert.DoesNotContain("ऊस प्लॉट [CHOSEN]", prompt, StringComparison.Ordinal);
    }

    [Fact]
    public void A_crop_picked_with_no_plot_named_marks_every_plot_of_that_crop()
    {
        var context = Farm() with { FarmContext = new FarmContextInfo([new SelectedCropContext("crop-grape", "Grapes", [], [])]) };

        var prompt = new AiPromptBuilder().BuildVoiceParsingPrompt(context);

        Assert.Contains("  - Grapes: द्राक्ष 1 [CHOSEN], द्राक्ष 2 [CHOSEN], द्राक्ष 3 [CHOSEN]", prompt, StringComparison.Ordinal);
    }

    [Fact]
    public void Another_crop_is_no_longer_called_irrelevant_and_the_row_contract_is_in_the_prompt()
    {
        var prompt = new AiPromptBuilder().BuildVoiceParsingPrompt(Farm("द्राक्ष 1"));

        Assert.DoesNotContain("different crop than selected context", prompt, StringComparison.Ordinal);
        Assert.Contains("ANOTHER crop or plot of this farm than the chosen one is still farm work", prompt, StringComparison.Ordinal);
        Assert.Contains("PLACE ONLY IF SAID (placeSaid)", prompt, StringComparison.Ordinal);
        Assert.Contains("placeSaid holds ONLY those crop / plot / all words", prompt, StringComparison.Ordinal);
        Assert.Contains("are NOT places and get NO placeSaid", prompt, StringComparison.Ordinal);
        Assert.Contains("It never replaces title, productName, sourceText", prompt, StringComparison.Ordinal);
        Assert.Contains("""{"type","implement","ownership","hoursUsed","fuelQuantity","fuelUnit","rentalCost","fuelCost","sourceText"}""", prompt, StringComparison.Ordinal);
        Assert.Contains("""{"reason","totalAmount","amountEach","sourceText"}""", prompt, StringComparison.Ordinal);
        Assert.Contains("tractor | blower | sprayer | drone | rotavator | tiller | harvester | other", prompt, StringComparison.Ordinal);
        Assert.Contains("wagePerPerson", prompt, StringComparison.Ordinal);
        Assert.Contains("NEVER MULTIPLY, ADD OR DIVIDE", prompt, StringComparison.Ordinal);
        Assert.Contains("is exactly ONE irrigation", prompt, StringComparison.Ordinal);
        Assert.Contains("Every plannedTasks entry MUST carry sourceText", prompt, StringComparison.Ordinal);
        Assert.Contains("The farmer's screens show rawProductName first", prompt, StringComparison.Ordinal);
        // The carrier-water lesson is still there.
        Assert.Contains("It is NEVER also", prompt, StringComparison.Ordinal);
    }

    [Fact]
    public void In_the_vocabulary_a_bare_pump_is_no_longer_the_water_motor_and_a_spray_pump_is_a_sprayer()
    {
        Assert.DoesNotContain("पंप", MarathiPromptData.MarathiVocab["motor"]);
        Assert.Contains("मोटरपंप", MarathiPromptData.MarathiVocab["motor"]);
        Assert.Contains("पाण्याचा पंप", MarathiPromptData.MarathiVocab["motor"]);
        Assert.Contains("हातपंप", MarathiPromptData.MarathiVocab["sprayer"]);
        Assert.Contains("पाठीवरचा पंप", MarathiPromptData.MarathiVocab["sprayer"]);
        Assert.Contains("ब्लोअर", MarathiPromptData.MarathiVocab["blower"]);
        Assert.Contains("ड्रोन", MarathiPromptData.MarathiVocab["drone"]);
    }

    [Fact]
    public void The_inline_prompt_version_names_the_day_its_rules_changed()
    {
        var version = AiPromptLineage.ResolvePromptVersion(new AiPromptBuilder().BuildVoiceParsingPrompt(Farm("द्राक्ष 1")));

        Assert.StartsWith("legacy-2026-11-30;hash:", version, StringComparison.Ordinal);
        Assert.Equal("legacy-2026-02-22;hash:0123456789abcdef".Length, version.Length); // the stored column is sized to this
    }

    [Fact]
    public void An_answer_called_irrelevant_that_holds_work_rows_is_a_work_day()
    {
        var root = Normalize(
            """{"dayOutcome":"IRRELEVANT_INPUT","irrigation":[{"sourceText":"उसाला पाणी दिलं"}]}""",
            "आज उसाला पाणी दिलं");

        Assert.Equal("WORK_RECORDED", root["dayOutcome"]!.GetValue<string>());
        Assert.Single(root["irrigation"]!.AsArray());
    }

    [Fact]
    public void An_answer_called_irrelevant_with_no_row_stays_irrelevant()
    {
        var root = Normalize("""{"dayOutcome":"IRRELEVANT_INPUT","summary":"काही काम नाही"}""", "ॲप कसं वापरायचं");

        Assert.Equal("IRRELEVANT_INPUT", root["dayOutcome"]!.GetValue<string>());
    }

    // =============================================================================================== L1.6 placeKind (D-204)

    private static JsonObject Place(string normalized, VoiceParseContext context, string transcript) =>
        JsonNode.Parse(PlaceSaidClassifier.Apply(normalized, context, transcript))!.AsObject();

    private static string? Kind(JsonObject root, string bucket, int index = 0) =>
        Row(root, bucket, index)[PlaceSaidClassifier.PlaceKindKey]?.GetValue<string>();

    private static string? Target(JsonObject root, string bucket, int index = 0) =>
        Row(root, bucket, index)[PlaceSaidClassifier.TargetPlotNameKey]?.GetValue<string>();

    private static string? Said(JsonObject root, string bucket, int index = 0) =>
        Row(root, bucket, index)[PlaceSaidClassifier.PlaceSaidKey]?.GetValue<string>();

    [Fact]
    public void T1_the_grape_rows_stay_with_the_choice_and_the_sugarcane_line_is_another_place_with_its_one_plot()
    {
        // The answer the NEW prompt asks for: the model reports the place words it heard.
        var answer = """
            {"dayOutcome":"WORK_RECORDED",
             "inputs":[{"productName":"Silomon","rawProductName":"सिलोमन","method":"Spray","quantity":2,"placeSaid":"द्राक्षात","sourceText":"द्राक्षात आज सिलोमन मारलं"}],
             "irrigation":[{"sourceText":"नेहमीप्रमाणे पाणी दिलं"}],
             "cropActivities":[{"title":"माती लावणे","workTypes":["Earthing Up"],"placeSaid":"उसाला","sourceText":"उसाला पण माती लावली"}],
             "plannedTasks":[]}
            """;

        var root = Place(Normalize(answer, T1Words).ToJsonString(), Farm("द्राक्ष 1"), T1Words);

        Assert.Equal(PlaceSaidClassifier.Chosen, Kind(root, "inputs"));
        Assert.Null(Target(root, "inputs"));
        Assert.Equal(2, Row(root, "inputs")["quantity"]!.GetValue<int>()); // P7: a place never changes a quantity
        Assert.Null(Kind(root, "irrigation")); // no place said: it belongs to the choice, as before
        Assert.Null(Said(root, "irrigation"));
        Assert.Equal(PlaceSaidClassifier.OtherPlace, Kind(root, "cropActivities"));
        Assert.Equal("उसाला", Said(root, "cropActivities"));
        Assert.Equal("ऊस प्लॉट", Target(root, "cropActivities"));
        Assert.Null(root["suggestedContext"]); // a mixed recording is not moved as a whole
        Assert.Equal(3, root["inputs"]!.AsArray().Count + root["irrigation"]!.AsArray().Count + root["cropActivities"]!.AsArray().Count); // no row dropped or moved
    }

    [Fact]
    public void T1_live_answer_with_no_place_reported_is_still_caught_from_his_own_words()
    {
        var root = Place(Normalize(T1Raw, T1Words).ToJsonString(), Farm("द्राक्ष 1"), T1Words);

        Assert.Equal(PlaceSaidClassifier.OtherPlace, Kind(root, "cropActivities"));
        Assert.Equal("उसाला", Said(root, "cropActivities"));
        Assert.Equal("ऊस प्लॉट", Target(root, "cropActivities"));
        Assert.Equal(PlaceSaidClassifier.Chosen, Kind(root, "inputs"));
        Assert.Equal("द्राक्षात", Said(root, "inputs"));
    }

    [Fact]
    public void T2_all_plots_said_with_three_of_four_chosen_is_an_all_word()
    {
        var answer = """
            {"dayOutcome":"WORK_RECORDED",
             "inputs":[{"productName":"Sulfur","rawProductName":"सल्फर","method":"Spray","placeSaid":"सगळ्या प्लॉटवर","sourceText":"सगळ्या प्लॉटवर सल्फर फवारलं"}]}
            """;

        var root = Place(Normalize(answer, T2Words).ToJsonString(), Farm("द्राक्ष 1", "द्राक्ष 2", "द्राक्ष 3"), T2Words);

        Assert.Equal(PlaceSaidClassifier.AllWord, Kind(root, "inputs"));
        Assert.Null(Target(root, "inputs"));
        Assert.Null(root["suggestedContext"]);
    }

    [Fact]
    public void T2_live_answer_with_no_place_reported_gets_the_all_word_from_the_sentence_on_both_rows()
    {
        var root = Place(Normalize(T2Raw, T2Words).ToJsonString(), Farm("द्राक्ष 1", "द्राक्ष 2", "द्राक्ष 3"), T2Words);

        Assert.Equal("सगळ्या प्लॉटवर", Said(root, "inputs"));
        Assert.Equal(PlaceSaidClassifier.AllWord, Kind(root, "inputs"));
        Assert.Equal(PlaceSaidClassifier.AllWord, Kind(root, "cropActivities"));
    }

    [Fact]
    public void All_plots_said_with_every_plot_chosen_is_the_choice()
    {
        var root = Place(Normalize(T2Raw, T2Words).ToJsonString(), Farm("द्राक्ष 1", "द्राक्ष 2", "द्राक्ष 3", "ऊस प्लॉट"), T2Words);

        Assert.Equal(PlaceSaidClassifier.Chosen, Kind(root, "inputs"));
    }

    // "तिन्ही" = exactly the three he chose, although the farm has a fourth plot: no question (confirmed live, 29 Nov).
    [Fact]
    public void T9_all_three_said_with_three_of_the_four_plots_chosen_is_the_choice()
    {
        var root = Place(Normalize(T9Raw, T9Words).ToJsonString(), Farm("द्राक्ष 1", "द्राक्ष 2", "द्राक्ष 3"), T9Words);

        Assert.Equal("तिन्ही प्लॉटला", Said(root, "machinery"));
        Assert.Equal(PlaceSaidClassifier.Chosen, Kind(root, "machinery"));
        Assert.Equal(PlaceSaidClassifier.Chosen, Kind(root, "cropActivities"));
    }

    [Fact]
    public void All_three_said_with_one_chosen_is_an_all_word()
    {
        var root = Place(Normalize(T9Raw, T9Words).ToJsonString(), Farm("द्राक्ष 1"), T9Words);

        Assert.Equal(PlaceSaidClassifier.AllWord, Kind(root, "machinery"));
    }

    [Fact]
    public void A_recording_only_about_another_crop_keeps_its_row_and_points_at_that_crops_one_plot()
    {
        var words = "आज उसाला पाणी दिलं";
        var root = Place(
            Normalize("""{"dayOutcome":"IRRELEVANT_INPUT","irrigation":[{"placeSaid":"उसाला","sourceText":"उसाला पाणी दिलं"}]}""", words).ToJsonString(),
            Farm("द्राक्ष 1"),
            words);

        Assert.Equal("WORK_RECORDED", root["dayOutcome"]!.GetValue<string>());
        Assert.Equal(PlaceSaidClassifier.OtherPlace, Kind(root, "irrigation"));
        Assert.Equal("ऊस प्लॉट", Target(root, "irrigation"));
        var suggested = root["suggestedContext"]!.AsObject();
        Assert.Equal("crop-cane", suggested["cropId"]!.GetValue<string>());
        Assert.Equal("plot-cane", suggested["plotId"]!.GetValue<string>());
        Assert.Equal("otherPlaceSaid", suggested["reason"]!.GetValue<string>());
    }

    [Theory]
    [InlineData("द्राक्ष 2 मध्ये", PlaceSaidClassifier.Chosen, null)] // one of the three chosen plots, by name: stays with the choice
    [InlineData("द्राक्ष दोन मध्ये", PlaceSaidClassifier.Chosen, null)]
    [InlineData("ऊस प्लॉटला", PlaceSaidClassifier.OtherPlace, "ऊस प्लॉट")]
    [InlineData("द्राक्ष 1 आणि 2 मध्ये", PlaceSaidClassifier.Unclear, null)] // two plots: this reading does not pick one
    [InlineData("द्राक्षात आणि उसात", PlaceSaidClassifier.Unclear, null)] // inside and outside the choice at once
    [InlineData("सगळ्या द्राक्षात", PlaceSaidClassifier.Chosen, null)] // all of the grape plots = the three chosen
    [InlineData("सगळीकडे", PlaceSaidClassifier.AllWord, null)]
    public void Place_words_against_three_chosen_grape_plots(string placeSaid, string kind, string? target)
    {
        var words = $"आज {placeSaid} पाणी दिलं";
        var raw = $$"""{"dayOutcome":"WORK_RECORDED","irrigation":[{"placeSaid":"{{placeSaid}}","sourceText":"{{placeSaid}} पाणी दिलं"}]}""";

        var root = Place(Normalize(raw, words).ToJsonString(), Farm("द्राक्ष 1", "द्राक्ष 2", "द्राक्ष 3"), words);

        Assert.Equal(kind, Kind(root, "irrigation"));
        Assert.Equal(target, Target(root, "irrigation"));
        Assert.Equal(placeSaid, Said(root, "irrigation")); // his words are never rewritten
    }

    // Live, 29 Nov (commit 50488dd2d on the test server): the model wrote WORK words into placeSaid and the classifier then
    // marked those rows "unclear". Work words are not a place: no placeSaid and no placeKind.
    [Theory]
    [InlineData("irrigation", "आज पाणी दिलं", "आज पाणी दिलं")] // S2
    [InlineData("cropActivities", "खुरपणीला", "आज पाच बायका खुरपणीला होत्या, प्रत्येकी साडेतीनशे रुपये दिले")] // S4
    [InlineData("cropActivities", "रोटर मारला", "आज भाड्याच्या ट्रॅक्टरने रोटर मारला, ट्रॅक्टरचे दीड हजार रुपये दिले")] // S5
    [InlineData("labour", "तीन गडी होते", "आज हातपंपाने फवारणी केली, तीन गडी होते, प्रत्येकी चारशे रुपये दिले")] // T5
    [InlineData("cropActivities", "हातपंपाने फवारणी केली", "आज हातपंपाने फवारणी केली, तीन गडी होते, प्रत्येकी चारशे रुपये दिले")] // T5
    public void Work_words_reported_as_a_place_are_dropped_and_the_row_gets_no_place_kind(string bucket, string placeSaid, string words)
    {
        var raw = $$"""{"dayOutcome":"WORK_RECORDED","{{bucket}}":[{"title":"काम","count":3,"placeSaid":"{{placeSaid}}","placeKind":"unclear","sourceText":"{{placeSaid}}"}]}""";

        var root = Place(Normalize(raw, words).ToJsonString(), Farm("द्राक्ष 1"), words);

        Assert.Null(Said(root, bucket));
        Assert.Null(Kind(root, bucket));
        Assert.Null(Target(root, bucket));
        Assert.Equal("काम", Row(root, bucket)["title"]!.GetValue<string>()); // the row itself is untouched
        Assert.Equal(placeSaid, Row(root, bucket)["sourceText"]!.GetValue<string>());
        Assert.Null(root["suggestedContext"]);
    }

    [Theory]
    [InlineData("द्राक्षात आज सिलोमन मारलं", "द्राक्षात", PlaceSaidClassifier.Chosen)]
    [InlineData("उसाला पण माती लावली", "उसाला", PlaceSaidClassifier.OtherPlace)]
    [InlineData("आज सगळ्या प्लॉटवर सल्फर फवारलं", "सगळ्या प्लॉटवर", PlaceSaidClassifier.AllWord)]
    public void A_place_reported_with_work_words_around_it_is_cut_down_to_the_place_words(string reported, string kept, string kind)
    {
        var words = reported;
        var raw = $$"""{"dayOutcome":"WORK_RECORDED","inputs":[{"productName":"X","placeSaid":"{{reported}}","sourceText":"{{reported}}"}]}""";

        var root = Place(Normalize(raw, words).ToJsonString(), Farm("द्राक्ष 1"), words);

        Assert.Equal(kept, Said(root, "inputs"));
        Assert.Equal(kind, Kind(root, "inputs"));
    }

    [Fact]
    public void Place_words_the_model_wrote_that_are_not_in_the_transcript_are_removed()
    {
        var words = "आज पाणी दिलं";
        var root = Place(Normalize("""{"dayOutcome":"WORK_RECORDED","irrigation":[{"placeSaid":"उसाला","sourceText":"पाणी दिलं"}]}""", words).ToJsonString(), Farm("द्राक्ष 1"), words);

        Assert.Null(Said(root, "irrigation"));
        Assert.Null(Kind(root, "irrigation"));
        Assert.Null(Target(root, "irrigation"));
        Assert.Null(root["suggestedContext"]);
    }

    [Fact]
    public void Everything_mixed_together_is_not_a_place()
    {
        var words = "सगळं एकत्र मिसळून एकाच टँकमधून फवारलं";
        var root = Place(Normalize("""{"dayOutcome":"WORK_RECORDED","inputs":[{"productName":"Ethrel","method":"Spray","sourceText":"सगळं एकत्र मिसळून एकाच टँकमधून फवारलं"}]}""", words).ToJsonString(), Farm("द्राक्ष 1"), words);

        Assert.Null(Said(root, "inputs"));
        Assert.Null(Kind(root, "inputs"));
    }

    [Fact]
    public void A_farm_whose_crops_are_named_in_Marathi_is_read_the_same_way()
    {
        var context = new VoiceParseContext(
            [
                new CropInfo("c1", "द्राक्ष", [new PlotInfo("p1", "वरची बाग", null, null), new PlotInfo("p2", "खालची बाग", null, null)]),
                new CropInfo("c2", "ऊस", [new PlotInfo("p3", "नदीकाठ", null, null)]),
            ],
            new FarmerProfileInfo([], [], [], null),
            new FarmContextInfo([new SelectedCropContext("c1", "द्राक्ष", ["p1"], ["वरची बाग"])]),
            null,
            null);

        var root = Place(Normalize(T1Raw, T1Words).ToJsonString(), context, T1Words);

        Assert.Equal(PlaceSaidClassifier.OtherPlace, Kind(root, "cropActivities"));
        Assert.Equal("नदीकाठ", Target(root, "cropActivities"));
        Assert.Equal(PlaceSaidClassifier.Chosen, Kind(root, "inputs"));
    }

    [Fact]
    public void With_nothing_chosen_the_answer_is_returned_untouched()
    {
        var context = Farm() with { FarmContext = null };
        var normalized = Normalize(T1Raw, T1Words).ToJsonString();

        Assert.Equal(normalized, PlaceSaidClassifier.Apply(normalized, context, T1Words));
    }

    [Fact]
    public void A_planned_only_activity_does_not_count_as_done_work_for_the_other_plot_suggestion()
    {
        var words = "आज उसाला पाणी दिलं, उद्या उसाला खत टाकायचं आहे";
        var root = Place(
            Normalize("""{"dayOutcome":"WORK_RECORDED","irrigation":[{"placeSaid":"उसाला","sourceText":"उसाला पाणी दिलं"}],"cropActivities":[{"title":"खत टाकणे","sourceText":"उद्या उसाला खत टाकायचं आहे"}]}""", words).ToJsonString(),
            Farm("द्राक्ष 1"),
            words);

        Assert.True(Row(root, "cropActivities")[PlannedOnlyMarker.Key]!.GetValue<bool>());
        Assert.Equal("plot-cane", root["suggestedContext"]!["plotId"]!.GetValue<string>());
    }

    /// <summary>The audit's farm: द्राक्ष 1, 2, 3 (Grapes) and ऊस प्लॉट (Sugarcane), with the named plots chosen.</summary>
    private static VoiceParseContext Farm(params string[] chosenPlots)
    {
        var grapes = new CropInfo(
            "crop-grape",
            "Grapes",
            [
                new PlotInfo("plot-g1", "द्राक्ष 1", null, null),
                new PlotInfo("plot-g2", "द्राक्ष 2", null, null),
                new PlotInfo("plot-g3", "द्राक्ष 3", null, null),
            ]);
        var cane = new CropInfo("crop-cane", "Sugarcane", [new PlotInfo("plot-cane", "ऊस प्लॉट", null, null)]);

        var selection = new List<SelectedCropContext>();
        foreach (var crop in new[] { grapes, cane })
        {
            var picked = crop.Plots.Where(p => chosenPlots.Contains(p.Name)).ToList();
            if (picked.Count > 0)
            {
                selection.Add(new SelectedCropContext(crop.Id, crop.Name, picked.Select(p => p.Id).ToList(), picked.Select(p => p.Name).ToList()));
            }
        }

        return new VoiceParseContext(
            [grapes, cane],
            new FarmerProfileInfo([], [], [], null),
            selection.Count > 0 ? new FarmContextInfo(selection) : null,
            null,
            null);
    }
}
