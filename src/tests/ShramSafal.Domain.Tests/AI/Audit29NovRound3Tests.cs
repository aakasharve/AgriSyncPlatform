// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 - audit 29 Nov, lane L1 (AI-SORT), ROUND 3.
// Each test answers one finding of the review of round 2 (N1, N4-N9, N12, N13) or one thing the 26-sentence live run on
// commit 85e454f2b showed (a: invented reminders, b: per-person spend, c: machine word, d: women and men). The raw answers
// marked "live" are the model's own, from l1r2-live-set5.json.
using System.Text.Json;
using System.Text.Json.Nodes;
using ShramSafal.Application.Ports.External;
using ShramSafal.Application.UseCases.AI.ParseVoiceInput;
using ShramSafal.Application.UseCases.Logs.Content;
using ShramSafal.Infrastructure.AI;
using Xunit;

namespace ShramSafal.Domain.Tests.AI;

public sealed class Audit29NovRound3Tests
{
    private static JsonObject Normalize(string raw, string transcript) =>
        JsonNode.Parse(new AiResponseNormalizer().NormalizeVoiceJson(raw, serverTranscript: transcript))!.AsObject();

    private static JsonObject Row(JsonObject root, string bucket, int index = 0) => root[bucket]![index]!.AsObject();

    private static string[] Removed(JsonObject row) =>
        row[SaidAmountGuard.RemovedKey]?.AsArray().Select(n => n!.GetValue<string>()).ToArray() ?? [];

    private static int Reminders(JsonObject root)
    {
        using var doc = JsonDocument.Parse(root.ToJsonString());
        return PlannedWorkProjection.ProjectJob(Guid.NewGuid(), new DateOnly(2026, 11, 29), doc.RootElement).Count;
    }

    // =============================================================================================== N1 a negated clause is not work done

    [Theory]
    // X1: he did NOT water. X2: the motor was broken, the water could not be given.
    [InlineData("आज पाणी दिलं नाही", "पाणी दिलं नाही")]
    [InlineData("आज पाणी दिलं नाही", "")]
    [InlineData("मोटर खराब असल्यामुळे पाणी देता आले नाही", "पाणी देता आले नाही")]
    [InlineData("मोटर खराब असल्यामुळे पाणी देता आले नाही", "")]
    [InlineData("आज फवारणी झाली नव्हती", "फवारणी झाली नव्हती")]
    [InlineData("आज पाणी नको म्हणून दिलं नाही", "")]
    [InlineData("छाटणी झालं नाही", "छाटणी झालं नाही")]
    public void A_negated_clause_is_never_tagged_as_done_and_never_becomes_an_irrigation_row(string words, string taskWords)
    {
        Assert.False(DoneWorkPlannedTaskGuard.IsSaidAsDone(taskWords, string.Empty, words));

        var task = taskWords.Length > 0 ? $$"""{"title":"पाणी देणे","sourceText":"{{taskWords}}"}""" : """{"title":"पाणी देणे"}""";
        var root = Normalize($$"""{"dayOutcome":"DISTURBANCE_RECORDED","plannedTasks":[{{task}}]}""", words);

        Assert.False(Row(root, "plannedTasks").ContainsKey(PlannedWorkProjection.SaidAsDoneKey));
        Assert.Empty(root["irrigation"]!.AsArray());
    }

    [Fact]
    public void A_negated_watering_clause_is_not_picked_for_a_task_tagged_by_another_clause()
    {
        // The task's own words are a done job; the only watering clause in what he said is negated.
        Assert.Null(DoneWorkPlannedTaskGuard.WateringWords(string.Empty, "पाणी देणे", "आज छाटणी केली, पाणी दिलं नाही"));
    }

    // =============================================================================================== (a) no reminder he never asked for

    [Theory]
    // live R02: money spent on twine came back with the reminder "buy twine"
    [InlineData(
        """{"dayOutcome":"WORK_RECORDED","activityExpenses":[{"reason":"सुतळी","totalAmount":125,"sourceText":"सुतळीला सव्वाशे रुपये लागले"}],"plannedTasks":[{"title":"सुतळी खरेदी करणे","dueHint":"","sourceText":"सुतळीला सव्वाशे रुपये लागले"}]}""",
        "सुतळीला सव्वाशे रुपये लागले")]
    // live R03: ten litres of diesel used came back with the reminder "bring diesel"
    [InlineData(
        """{"dayOutcome":"WORK_RECORDED","machinery":[{"fuelQuantity":10,"fuelUnit":"L","sourceText":"डिझेल दहा लिटर लागलं"}],"plannedTasks":[{"title":"डिझेल आणणे","category":"procurement","sourceText":"डिझेल दहा लिटर लागलं"}]}""",
        "डिझेल दहा लिटर लागलं")]
    // a task with words the model made up, in a recording that only looks back
    [InlineData(
        """{"dayOutcome":"WORK_RECORDED","plannedTasks":[{"title":"खत आणणे","sourceText":"खत आणणे"},{"title":"फवारणी करणे"}]}""",
        "आज खत संपलं, शेवटची पोती टाकली")]
    public void When_nothing_he_said_looks_ahead_every_planned_task_is_tagged_and_none_is_a_reminder(string raw, string words)
    {
        var root = Normalize(raw, words);

        // Round 4: each is tagged by its own rule - "said as done" when it quotes a done clause, "not his words" when it quotes nothing.
        Assert.All(root["plannedTasks"]!.AsArray(), task => Assert.True(
            task![PlannedWorkProjection.SaidAsDoneKey]?.GetValue<bool>() == true || task[PlannedWorkProjection.TaskWordsMissingKey]?.GetValue<bool>() == true));
        Assert.Equal(0, Reminders(root));
        Assert.Empty(root["irrigation"]!.AsArray()); // and no watering is made out of them
    }

    [Fact]
    public void Live_R02_the_twine_money_itself_is_untouched()
    {
        var root = Normalize(
            """{"dayOutcome":"WORK_RECORDED","activityExpenses":[{"reason":"सुतळी","totalAmount":125,"sourceText":"सुतळीला सव्वाशे रुपये लागले"}],"plannedTasks":[{"title":"सुतळी खरेदी करणे","sourceText":"सुतळीला सव्वाशे रुपये लागले"}]}""",
            "सुतळीला सव्वाशे रुपये लागले");

        Assert.Equal(125m, Row(root, "activityExpenses")["totalAmount"]!.GetValue<decimal>());
        Assert.Equal("सुतळी खरेदी करणे", Row(root, "plannedTasks")["title"]!.GetValue<string>()); // tagged, never deleted
    }

    [Theory]
    [InlineData("सुतळी संपली, उद्या आणायची आहे", "उद्या आणायची आहे", "सुतळी आणणे")]
    [InlineData("डिझेल दहा लिटर लागलं, अजून आणायचं आहे", "अजून आणायचं आहे", "डिझेल आणणे")]
    [InlineData("खत संपलं, DAP मागवू", "DAP मागवू", "DAP मागवणे")]
    public void When_he_does_look_ahead_the_task_that_quotes_it_is_left_alone(string words, string taskWords, string title)
    {
        var root = Normalize($$"""{"dayOutcome":"WORK_RECORDED","plannedTasks":[{"title":"{{title}}","sourceText":"{{taskWords}}"}]}""", words);

        Assert.False(Row(root, "plannedTasks").ContainsKey(PlannedWorkProjection.SaidAsDoneKey));
        Assert.False(Row(root, "plannedTasks").ContainsKey(PlannedWorkProjection.TaskWordsMissingKey));
        Assert.Equal(1, Reminders(root));
    }

    // =============================================================================================== N5 names, "की", "दिवसात"

    [Theory]
    [InlineData("राजूने पाणी दिलं")] // X3
    [InlineData("राजू आला आणि पाणी दिलं")]
    [InlineData("बाळू, बापू आणि पिंटू यांनी छाटणी केली")]
    [InlineData("दोन दिवसात छाटणी झाली")]
    [InlineData("ठिबक की पाट ते बघितलं, मग पाणी दिलं")]
    public void A_name_or_an_ordinary_word_is_not_a_sign_of_work_still_to_come(string words)
    {
        Assert.False(FutureTenseActivityGuard.SaysStillToDo(words));
        Assert.True(DoneWorkPlannedTaskGuard.IsSaidAsDone(words, string.Empty, words));
    }

    [Theory]
    [InlineData("पाऊस गेला की फवारणी करू")]
    [InlineData("मजूर आले की छाटणी घेऊ")]
    [InlineData("जर पाऊस आला तर फवारणी थांबेल")]
    public void A_real_condition_still_is(string words)
    {
        Assert.True(FutureTenseActivityGuard.SaysStillToDo(words));
    }

    // =============================================================================================== N6 no unit on the row: his words decide

    [Theory]
    [InlineData("डिझेल", "amount", 10, "डिझेल दहा लिटर लागलं", "लिटर")] // live R03 shape with no unit key
    [InlineData("खत", "cost", 50, "खत पन्नास किलो आणलं", "किलो")]
    [InlineData("युरिया", "total", 2, "युरिया 2 पोती आणली", "पोती")]
    [InlineData("डिझेल", "totalAmount", 10, "डिझेल दहा लिटर लागलं", "लिटर")]
    public void A_number_his_words_give_a_measure_is_a_quantity_not_money(string reason, string key, int value, string words, string unit)
    {
        var raw = $$"""{"dayOutcome":"WORK_RECORDED","activityExpenses":[{"reason":"{{reason}}","{{key}}":{{value}},"sourceText":"{{words}}"}]}""";

        var expense = Row(Normalize(raw, words), "activityExpenses");

        Assert.False(expense.ContainsKey("totalAmount"));
        Assert.Equal(value, expense["quantity"]!.GetValue<decimal>());
        Assert.Equal(unit, expense["unit"]!.GetValue<string>());
        Assert.Empty(Removed(expense));
    }

    [Theory]
    [InlineData("सुतळी", 125, "सुतळीला सव्वाशे रुपये लागले")]
    [InlineData("डिझेल", 900, "डिझेल दहा लिटर आणलं, नऊशे रुपये लागले")] // the litres are 10; the 900 is money
    [InlineData("वाहतूक", 550, "गाडीला पाचशे पन्नास दिले")] // no measure, no money word: money, as before
    public void A_number_said_as_money_or_with_no_measure_stays_money(string reason, int value, string words)
    {
        var raw = $$"""{"dayOutcome":"WORK_RECORDED","activityExpenses":[{"reason":"{{reason}}","amount":{{value}},"sourceText":"{{words}}"}]}""";

        var expense = Row(Normalize(raw, words), "activityExpenses");

        Assert.Equal(value, expense["totalAmount"]!.GetValue<decimal>());
        Assert.False(expense.ContainsKey("quantity"));
    }

    // =============================================================================================== N7 one tank, part of a tank, and the verb "टाकलं"

    [Fact]
    public void Live_X5_one_tank_keeps_its_count()
    {
        var words = "एक टाकी मारली, चारशे लिटरची";
        var spray = Row(
            Normalize("""{"dayOutcome":"WORK_RECORDED","inputs":[{"method":"Spray","tankVolume":400,"tankUnit":"L","tankCount":1,"sourceText":"एक टाकी मारली, चारशे लिटरची"}]}""", words),
            "inputs");

        Assert.Equal(1m, spray["tankCount"]!.GetValue<decimal>());
        Assert.Equal(400m, spray["tankVolume"]!.GetValue<decimal>());
        Assert.Empty(Removed(spray));
    }

    [Theory]
    [InlineData("एक टाकी मारली", 1)]
    [InlineData("अडीच टाक्या मारल्या", 2.5)]
    [InlineData("दीड टँक फवारलं", 1.5)]
    [InlineData("दोन टाक्यांत औषध मारलं", 2)]
    public void A_tank_count_of_one_or_a_fraction_is_a_count(string words, double count)
    {
        Assert.Contains((decimal)count, SaidAmountGuard.TankCountsSaid(words));
    }

    [Theory]
    [InlineData("दोन टाकलं")]
    [InlineData("खत दोन टाकल्या पोत्या")]
    [InlineData("युरिया तीन टाकला")]
    public void The_verb_put_is_not_a_tank(string words)
    {
        Assert.Empty(SaidAmountGuard.TankCountsSaid(words));
    }

    [Fact]
    public void Two_and_a_half_tanks_of_four_hundred_are_unfolded_from_a_worked_out_thousand()
    {
        var words = "अडीच टाक्या मारल्या, एक टाकी चारशे लिटरची";
        var spray = Row(
            Normalize("""{"dayOutcome":"WORK_RECORDED","inputs":[{"method":"Spray","carrierVolume":1000,"carrierUnit":"L","sourceText":"अडीच टाक्या मारल्या, एक टाकी चारशे लिटरची"}]}""", words),
            "inputs");

        Assert.Equal(2.5m, spray["tankCount"]!.GetValue<decimal>());
        Assert.Equal(400m, spray["tankVolume"]!.GetValue<decimal>());
        Assert.False(spray.ContainsKey("carrierVolume"));
    }

    // =============================================================================================== N8 a correction pairs rows by what they are

    [Fact]
    public void The_restore_pairs_rows_by_identity_not_by_their_place_in_the_list()
    {
        using var entry = JsonDocument.Parse(
            """{"activityExpenses":[{"id":"e1","reason":"सुतळी","totalAmount":200,"sourceText":"सुतळीला दोनशे"},{"id":"e2","reason":"क्रेट","totalAmount":900,"sourceText":"क्रेटला नऊशे"}]}""");
        // The answer lists the two rows the other way round, each with its amount taken off by the guard.
        var answer = """{"activityExpenses":[{"id":"e2","reason":"क्रेट","sourceText":"क्रेटला नऊशे","unsaidRemoved":["totalAmount"]},{"id":"e1","reason":"दोरी","sourceText":"सुतळीला दोनशे","unsaidRemoved":["totalAmount"]}]}""";

        var root = JsonNode.Parse(CorrectionKeptAmounts.Restore(answer, entry.RootElement))!.AsObject();

        Assert.Equal(900, Row(root, "activityExpenses", 0)["totalAmount"]!.GetValue<int>());
        Assert.Equal(200, Row(root, "activityExpenses", 1)["totalAmount"]!.GetValue<int>());
        Assert.All(root["activityExpenses"]!.AsArray(), row => Assert.False(row!.AsObject().ContainsKey(SaidAmountGuard.RemovedKey)));
    }

    [Theory]
    // no id: the same words pair the rows
    [InlineData("""{"reason":"क्रेट","sourceText":"क्रेटला नऊशे","unsaidRemoved":["totalAmount"]}""", 900)]
    // no id, other words: the same name pairs them
    [InlineData("""{"reason":"क्रेट","sourceText":"क्रेट आणले","unsaidRemoved":["totalAmount"]}""", 900)]
    public void Without_an_id_the_same_words_or_the_same_name_pair_the_rows(string answerRow, int amount)
    {
        using var entry = JsonDocument.Parse(
            """{"activityExpenses":[{"reason":"सुतळी","totalAmount":200,"sourceText":"सुतळीला दोनशे"},{"reason":"क्रेट","totalAmount":900,"sourceText":"क्रेटला नऊशे"}]}""");

        var root = JsonNode.Parse(CorrectionKeptAmounts.Restore($$"""{"activityExpenses":[{{answerRow}}]}""", entry.RootElement))!.AsObject();

        Assert.Equal(amount, Row(root, "activityExpenses")["totalAmount"]!.GetValue<int>());
    }

    [Fact]
    public void A_row_that_cannot_be_paired_gets_no_other_rows_amount()
    {
        using var entry = JsonDocument.Parse(
            """{"activityExpenses":[{"reason":"सुतळी","totalAmount":200,"sourceText":"सुतळीला दोनशे"},{"reason":"क्रेट","totalAmount":900,"sourceText":"क्रेटला नऊशे"}]}""");
        var answer = """{"activityExpenses":[{"reason":"चहा","sourceText":"चहाला दिले","unsaidRemoved":["totalAmount"]}]}""";

        var row = Row(JsonNode.Parse(CorrectionKeptAmounts.Restore(answer, entry.RootElement))!.AsObject(), "activityExpenses");

        Assert.False(row.ContainsKey("totalAmount"));
        Assert.Equal(["totalAmount"], Removed(row));
    }

    // =============================================================================================== N9 / (b) per-person spend that is not a wage

    [Theory]
    [InlineData("गड्यांना चहाला प्रत्येकी पन्नास रुपये दिले", false)] // X6: a wage word AND another purpose
    [InlineData("मजुरांना नाश्त्याला प्रत्येकी वीस", false)]
    [InlineData("प्रत्येकी पन्नास रुपये चहाला दिले", false)]
    [InlineData("गड्यांना प्रत्येकी चारशे रुपये दिले", true)]
    [InlineData("प्रत्येकी चारशे रुपये दिले", true)]
    [InlineData("प्रत्येकी तीनशे मजुरी दिली", true)]
    [InlineData("दोनशे खर्च दवाखान्यात", false)]
    [InlineData("reached the farm, 200 rupees for tea", false)]
    public void A_wage_word_beside_another_purpose_is_that_purpose(string words, bool wage)
    {
        Assert.Equal(wage, SaidAmountGuard.ReadsAsWagePerPerson(words));
    }

    [Fact]
    public void A_category_alone_never_moves_a_row_to_the_labour_row()
    {
        var words = "तीन गडी होते, प्रत्येकी पन्नास रुपये चहाला दिले";
        var root = Normalize(
            """{"dayOutcome":"WORK_RECORDED","labour":[{"type":"HIRED","count":3,"sourceText":"तीन गडी होते"}],"activityExpenses":[{"reason":"Labour Wages","category":"LABOUR","categoryId":"LABOUR","totalAmount":150,"sourceText":"प्रत्येकी पन्नास रुपये चहाला दिले"}]}""",
            words);

        Assert.False(Row(root, "labour").ContainsKey("wagePerPerson"));
        Assert.Single(root["activityExpenses"]!.AsArray());
    }

    [Theory]
    // live R04: the model wrote the multiplied total (3 x 50)
    [InlineData("""{"reason":"चहा","totalAmount":150,"sourceText":"प्रत्येकी पन्नास रुपये चहाला दिले"}""")]
    // the model wrote the each-amount as if it were the total
    [InlineData("""{"reason":"चहा","totalAmount":50,"sourceText":"प्रत्येकी पन्नास रुपये चहाला दिले"}""")]
    // the model wrote no amount
    [InlineData("""{"reason":"चहा","sourceText":"प्रत्येकी पन्नास रुपये चहाला दिले"}""")]
    public void Live_R04_the_fifty_each_is_kept_as_the_amount_for_each_and_no_total_is_kept(string expenseRow)
    {
        var words = "तीन गडी होते, प्रत्येकी पन्नास रुपये चहाला दिले";
        var root = Normalize(
            $$"""{"dayOutcome":"WORK_RECORDED","labour":[{"type":"HIRED","count":3,"sourceText":"तीन गडी होते"}],"activityExpenses":[{{expenseRow}}]}""",
            words);

        var expense = Assert.Single(root["activityExpenses"]!.AsArray())!.AsObject();
        Assert.Equal(50m, expense["amountEach"]!.GetValue<decimal>());
        Assert.False(expense.ContainsKey("totalAmount"));
        Assert.Equal("चहा", expense["reason"]!.GetValue<string>());
        Assert.Equal("प्रत्येकी पन्नास रुपये चहाला दिले", expense["sourceText"]!.GetValue<string>());
        Assert.Empty(Removed(expense));
        Assert.False(Row(root, "labour").ContainsKey("wagePerPerson")); // tea money is not his wage
        Assert.DoesNotContain("150", root.ToJsonString(), StringComparison.Ordinal);
    }

    [Fact]
    public void A_total_he_said_himself_beside_the_each_amount_is_kept_as_he_said_it()
    {
        var words = "तीन गडी होते, प्रत्येकी पन्नास रुपये चहाला, एकूण दीडशे दिले";
        var expense = Row(
            Normalize("""{"dayOutcome":"WORK_RECORDED","activityExpenses":[{"reason":"चहा","totalAmount":150,"sourceText":"प्रत्येकी पन्नास रुपये चहाला, एकूण दीडशे दिले"}]}""", words),
            "activityExpenses");

        Assert.Equal(150m, expense["totalAmount"]!.GetValue<decimal>());
        Assert.Equal(50m, expense["amountEach"]!.GetValue<decimal>()); // round 4: the number beside "प्रत्येकी" is the each-amount
    }

    // =============================================================================================== N12 what a comma does

    [Fact]
    public void One_thousand_six_hundred_written_with_a_comma_is_only_that_number()
    {
        var said = SaidNumbers.In("भाडं 1,600 रुपये दिलं");

        Assert.Contains(1600m, said);
        Assert.DoesNotContain(1m, said);
        Assert.DoesNotContain(600m, said);
    }

    [Theory]
    [InlineData("12,00,000 चा हिशोब", 1200000)]
    [InlineData("25,300 रुपये", 25300)]
    public void A_grouped_number_is_one_number(string words, int value)
    {
        Assert.Equal([(decimal)value], SaidNumbers.In(words).ToArray());
    }

    [Theory]
    [InlineData("चार, हजार", 4000)]
    [InlineData("तीन गडी. शंभर रुपये", 300)]
    [InlineData("साडे, तीन", 3.5)]
    [InlineData("चारशे, पन्नास", 450)]
    public void Punctuation_never_glues_two_numbers_into_one(string words, double glued)
    {
        Assert.DoesNotContain((decimal)glued, SaidNumbers.In(words));
    }

    [Theory]
    [InlineData("दोन हजार पाचशे रुपये", 2500)]
    [InlineData("चारशे पन्नास रुपये", 450)]
    [InlineData("साडे तीन हजार", 3500)]
    [InlineData("2.5 तास", 2.5)]
    public void Without_punctuation_between_them_the_parts_still_make_one_number(string words, double value)
    {
        Assert.Contains((decimal)value, SaidNumbers.In(words));
    }

    // =============================================================================================== N4 / N13 the place

    private static JsonObject Place(string raw, VoiceParseContext context, string words) =>
        JsonNode.Parse(PlaceSaidClassifier.Apply(Normalize(raw, words).ToJsonString(), context, words))!.AsObject();

    private static string? Key(JsonObject root, string bucket, string key) => Row(root, bucket)[key]?.GetValue<string>();

    [Fact]
    public void Live_X4_a_genitive_before_a_place_noun_is_a_place()
    {
        var words = "उसाच्या प्लॉटमध्ये पाणी दिलं";
        var context = Farm("द्राक्ष 1");
        context.AvailableCrops[1].Plots.Add(new PlotInfo("plot-cane-2", "खालचा", null, null)); // the live farm: two sugarcane plots

        var root = Place("""{"dayOutcome":"WORK_RECORDED","irrigation":[{"sourceText":"उसाच्या प्लॉटमध्ये पाणी दिलं"}]}""", context, words);

        Assert.Equal("उसाच्या प्लॉटमध्ये", Key(root, "irrigation", PlaceSaidClassifier.PlaceSaidKey));
        Assert.Equal(PlaceSaidClassifier.OtherPlace, Key(root, "irrigation", PlaceSaidClassifier.PlaceKindKey));
        Assert.Null(Key(root, "irrigation", PlaceSaidClassifier.TargetPlotNameKey)); // two plots: none is chosen for him
        Assert.Equal("otherPlaceSaid:choosePlot", root["suggestedContext"]!["reason"]!.GetValue<string>());
    }

    [Theory]
    [InlineData("उसाच्या शेतात पाणी दिलं", PlaceSaidClassifier.OtherPlace, "उसाच्या शेतात")]
    [InlineData("द्राक्षाच्या बागेत पाणी दिलं", PlaceSaidClassifier.Chosen, "द्राक्षाच्या बागेत")]
    [InlineData("उसाच्या प्लॉटला खत टाकलं", PlaceSaidClassifier.OtherPlace, "उसाच्या प्लॉटला")]
    public void A_crop_in_the_genitive_followed_by_a_place_noun_names_that_crops_place(string words, string kind, string placeSaid)
    {
        var raw = $$"""{"dayOutcome":"WORK_RECORDED","cropActivities":[{"title":"काम","sourceText":"{{words}}"}]}""";

        var root = Place(raw, Farm("द्राक्ष 1"), words);

        Assert.Equal(kind, Key(root, "cropActivities", PlaceSaidClassifier.PlaceKindKey));
        Assert.Equal(placeSaid, Key(root, "cropActivities", PlaceSaidClassifier.PlaceSaidKey));
    }

    [Theory]
    [InlineData("उसाचं पाचट काढलं")]
    [InlineData("लिंबाचा अर्क फवारला")]
    [InlineData("उसाच्या रसाला भाव आला")]
    public void A_genitive_before_a_product_still_is_not_a_place(string words)
    {
        var raw = $$"""{"dayOutcome":"WORK_RECORDED","cropActivities":[{"title":"काम","sourceText":"{{words}}"}]}""";

        var root = Place(raw, Farm("द्राक्ष 1"), words);

        Assert.Null(Key(root, "cropActivities", PlaceSaidClassifier.PlaceKindKey));
        Assert.Null(Key(root, "cropActivities", PlaceSaidClassifier.PlaceSaidKey));
    }

    [Theory]
    [InlineData("खालच्या प्लॉटला")]
    [InlineData("नदीकडच्या शेतात")]
    [InlineData("वरच्या बागेत")]
    public void A_place_he_named_that_the_farm_list_cannot_resolve_stays_and_is_unclear(string placeSaid)
    {
        var words = $"आज {placeSaid} पाणी दिलं";
        var raw = $$"""{"dayOutcome":"WORK_RECORDED","irrigation":[{"placeSaid":"{{placeSaid}}","sourceText":"{{placeSaid}} पाणी दिलं"}]}""";

        var root = Place(raw, Farm("द्राक्ष 1"), words);

        Assert.Equal(placeSaid, Key(root, "irrigation", PlaceSaidClassifier.PlaceSaidKey)); // his words are not dropped
        Assert.Equal(PlaceSaidClassifier.Unclear, Key(root, "irrigation", PlaceSaidClassifier.PlaceKindKey));
        Assert.Null(Key(root, "irrigation", PlaceSaidClassifier.TargetPlotNameKey));
        Assert.Null(root["suggestedContext"]);
    }

    [Theory]
    [InlineData("आज पाणी दिलं")]
    [InlineData("खुरपणीला")]
    [InlineData("तीन गडी होते")]
    [InlineData("बागेत")] // a bare place noun is the place he is in, not another one
    public void Work_words_and_a_bare_place_noun_are_still_dropped(string placeSaid)
    {
        var words = $"{placeSaid} काम झालं";
        var raw = $$"""{"dayOutcome":"WORK_RECORDED","cropActivities":[{"title":"काम","placeSaid":"{{placeSaid}}","sourceText":"काम झालं"}]}""";

        var root = Place(raw, Farm("द्राक्ष 1"), words);

        Assert.Null(Key(root, "cropActivities", PlaceSaidClassifier.PlaceSaidKey));
        Assert.Null(Key(root, "cropActivities", PlaceSaidClassifier.PlaceKindKey));
    }

    // =============================================================================================== (c) the machine word

    [Theory]
    // what the model wrote as type, as implement; the type the phone gets; the contract word
    [InlineData("tractor", "blower", "tractor", "blower")] // live R13
    [InlineData("Tractor", "Blower", "tractor", "blower")] // live T9 / R17
    [InlineData("tractor", "rotavator", "tractor", "rotavator")]
    [InlineData("Tractor with blower", "", "tractor", "blower")]
    [InlineData("blower", "", "sprayer", "blower")]
    [InlineData("Power tiller with rotavator", "", "tiller", "rotavator")]
    [InlineData("sprayer", "hand pump", "sprayer", "sprayer")]
    [InlineData("tractor", "", "tractor", "tractor")]
    [InlineData("tractor", "trolley", "tractor", "tractor")] // an implement that is no machine word changes nothing
    public void The_contract_word_is_the_most_specific_machine_he_said(string type, string implement, string phoneType, string kind)
    {
        var implementKey = implement.Length > 0 ? $$""","implement":"{{implement}}" """ : string.Empty;
        var raw = $$"""{"dayOutcome":"WORK_RECORDED","machinery":[{"type":"{{type}}"{{implementKey}},"sourceText":"मशीन वापरलं"}]}""";

        var machine = Row(Normalize(raw, "आज मशीन वापरलं"), "machinery");

        Assert.Equal(phoneType, machine["type"]!.GetValue<string>());
        Assert.Equal(kind, machine[RowKeyCanonicalGuard.MachineKindKey]!.GetValue<string>());
        if (implement.Length > 0)
        {
            Assert.Equal(implement, machine["implement"]!.GetValue<string>()); // the model's implement is never rewritten
        }
    }

    // =============================================================================================== (d) women and men

    [Fact]
    public void Live_R19_five_women_have_their_count_as_women()
    {
        var words = "आज पाच बायका खुरपणीला होत्या, प्रत्येकी साडेतीनशे रुपये दिले";
        var labour = Row(
            Normalize("""{"dayOutcome":"WORK_RECORDED","labour":[{"type":"HIRED","count":5,"gender":"female","activity":"weeding","wagePerPerson":350,"sourceText":"पाच बायका खुरपणीला होत्या, प्रत्येकी साडेतीनशे रुपये दिले"}]}""", words),
            "labour");

        Assert.Equal(5, labour["count"]!.GetValue<int>());
        Assert.Equal(5, labour["femaleCount"]!.GetValue<int>());
        Assert.Equal("female", labour["gender"]!.GetValue<string>());
        Assert.False(labour.ContainsKey("maleCount"));
        Assert.Equal(350m, labour["wagePerPerson"]!.GetValue<decimal>());
    }

    [Theory]
    // the model gave neither count nor gender words that match: nothing is made up
    [InlineData("""{"type":"HIRED","count":5,"gender":"female","sourceText":"पाच जण होते"}""", "आज पाच जण होते")]
    // two numbers beside two crowd words: this row's 5 is not "the women"
    [InlineData("""{"type":"HIRED","count":7,"gender":"female","sourceText":"पाच बायका आणि दोन पुरुष होते"}""", "आज पाच बायका आणि दोन पुरुष होते")]
    public void A_per_gender_count_is_only_written_when_it_is_the_number_he_said_for_that_crowd(string labourRow, string words)
    {
        var labour = Row(Normalize($$"""{"dayOutcome":"WORK_RECORDED","labour":[{{labourRow}}]}""", words), "labour");

        Assert.False(labour.ContainsKey("femaleCount"));
        Assert.False(labour.ContainsKey("maleCount"));
    }

    [Fact]
    public void The_crowd_word_rule_in_the_prompt_is_still_whole()
    {
        var prompt = new AiPromptBuilder().BuildVoiceParsingPrompt(Farm("द्राक्ष 1"));

        Assert.Contains("A CROWD WORD IS NOT A NAME.", prompt, StringComparison.Ordinal);
        Assert.Contains("\"5 बायका होत्या\" => count 5, femaleCount 5, gender \"female\".", prompt, StringComparison.Ordinal);
        Assert.Contains("femaleCount 5, maleCount 2, gender \"mixed\"", prompt, StringComparison.Ordinal);
        // and the few-shot that teaches it
        Assert.Contains(MarathiPromptData.FewShotExamples, e => e.Contains("\"femaleCount\":5,\"maleCount\":2,\"gender\":\"mixed\"", StringComparison.Ordinal));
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
