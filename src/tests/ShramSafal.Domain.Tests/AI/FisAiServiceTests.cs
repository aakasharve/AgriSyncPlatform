using System.Net;
using System.Reflection;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using AgriSync.SharedKernel.Contracts.Ids;
using FluentAssertions;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using ShramSafal.Application.Ports;
using ShramSafal.Application.Ports.External;
using ShramSafal.Domain.AI;
using ShramSafal.Domain.Crops;
using ShramSafal.Domain.Farms;
using ShramSafal.Infrastructure.AI;
using ShramSafal.Infrastructure.AI.Fis;
using ShramSafal.Infrastructure.Integrations.Gemini;
using ShramSafal.Infrastructure.Integrations.OpenAi;
using Xunit;

namespace ShramSafal.Domain.Tests.AI;

// spec: farmer-experiments-fis-2026-11-30 (Task A2) - the प्रयोग साथी service: request shape, audit row, bank fallback, match, and the number and
// banned-line normaliser (Review Focus 2 and 5). No real model, no database: a fake HttpMessageHandler and a fake IAiJobRepository.
// Since D-224 (14 Dec 2026) OpenAI is the only company that answers here, for a person whose notice names it for प्रयोग साथी.
public sealed class FisAiServiceTests
{
    private static readonly Guid Farm = Guid.Parse("11111111-1111-1111-1111-111111111111");
    private static readonly Guid Plot = Guid.Parse("22222222-2222-2222-2222-222222222222");
    private static readonly Guid Cycle = Guid.Parse("33333333-3333-3333-3333-333333333333");
    private static readonly Guid Caller = Guid.Parse("44444444-4444-4444-4444-444444444444");
    private static readonly Guid Running = Guid.Parse("55555555-5555-5555-5555-555555555555");

    // ---- questions -------------------------------------------------------------------------------------------------------------------------------

    [Fact]
    public async Task Questions_trimmed_and_known_context_dropped()
    {
        var questions = new JsonArray();
        questions.Add(Q("crop", "understanding", "कोणतं पीक आहे?"));
        questions.Add(Q("area", "understanding", "किती एकर क्षेत्र आहे?"));
        questions.Add(Q("change", "understanding", "नेमकं काय आणि किती वेळा देणार?", fills: "stop_rule"));
        questions.Add(Q("change", "understanding", "हा प्रश्न त्याच key चा आहे?"));
        questions.Add(Q("where", "understanding", "कोणत्या ओळींत करणार?", fills: "crop"));
        for (var i = 1; i <= 6; i++)
        {
            questions.Add(Q($"eval_{i}", "evaluation", $"मूल्यमापनाचा प्रश्न क्रमांक {i}?"));
        }

        questions.Add(Q("stop_rule", "evaluation", "फरक दिसला नाही तर काय कराल?"));
        var (svc, http, _) = Make(QuestionsAnswer(questions), repo: PlotWithCrop());

        var result = await svc.QuestionsAsync(QuestionsInput());

        http.Calls.Should().Be(1);
        result.Source.Should().Be("sathi");
        result.Known.Should().Contain(k => k.StartsWith("पीक:")).And.Contain(k => k.StartsWith("क्षेत्र:"));
        result.Questions.Should().HaveCountLessThanOrEqualTo(7);
        result.Questions.Select(q => q.Key).Should().NotContain(["crop", "area"]).And.OnlyHaveUniqueItems();
        result.Questions.Should().NotContain(q => q.Text.Contains("त्याच key"));
        result.Questions.SkipWhile(q => q.Group == "understanding").Should().OnlyContain(q => q.Group == "evaluation");
        var keys = result.Questions.Select(q => q.Key).ToHashSet();
        result.Questions.SelectMany(q => q.Fills).Should().OnlyContain(f => keys.Contains(f.Key));
        result.Stamp!.PromptVersion.Should().Be("fis-questions-v1");
        result.Stamp.Model.Should().Be("gpt-6-luna");
    }

    [Fact]
    public async Task Model_error_falls_back_to_bank_for_type_and_matchChecked_false()
    {
        var (svc, _, jobs) = Make("{}", status: HttpStatusCode.InternalServerError);

        var result = await svc.QuestionsAsync(QuestionsInput(withRunning: true));

        result.Source.Should().Be("bank");
        result.MatchChecked.Should().BeFalse();
        result.Match.Should().BeNull();
        result.ExperimentType.Should().Be("general");
        result.Questions.Should().BeEquivalentTo(new FisQuestionBank().For("general"));
        result.Stamp.Should().BeNull();
        jobs.Jobs.Should().ContainSingle().Which.Status.Should().Be(AiJobStatus.Failed);
    }

    // D-224: no प्रयोग साथी question reaches Gemini now. The Gemini caller is kept, unregistered, for the day its credit is back; its request stays as it was.
    [Fact]
    public async Task Request_sends_thinkingLevel_and_maxOutputTokens_never_thinkingBudget_or_schema()
    {
        var http = new FakeHandler(HttpStatusCode.OK, geminiShape: true);
        http.Respond(QuestionsAnswer(BankQuestionsJson()));
        await GeminiCaller(http).CallAsync(new FisPromptSet().Questions.Text, "words", CancellationToken.None);

        var body = JsonNode.Parse(http.Bodies.Single())!;
        var config = body["generationConfig"]!;
        config["maxOutputTokens"]!.GetValue<int>().Should().Be(32768);
        config["thinkingConfig"]!["thinkingLevel"]!.GetValue<string>().Should().Be("low");
        config["responseMimeType"]!.GetValue<string>().Should().Be("application/json");
        http.Bodies.Single().Should().NotContainAny("thinkingBudget", "responseSchema", "responseJsonSchema");
        http.Urls.Single().Should().EndWith("/models/gemini-3.5-flash-lite:generateContent").And.NotContain("key=");
        http.KeyHeaders.Single().Should().Be("test-key");

        var http8000 = new FakeHandler(HttpStatusCode.OK, geminiShape: true);
        http8000.Respond(QuestionsAnswer(BankQuestionsJson()));
        await GeminiCaller(http8000, o =>
        {
            o.StructurerMaxOutputTokens = 8000;
            o.StructurerThinkingLevel = "minimal";
        }).CallAsync(new FisPromptSet().Questions.Text, "words", CancellationToken.None);
        var config8000 = JsonNode.Parse(http8000.Bodies.Single())!["generationConfig"]!;
        config8000["maxOutputTokens"]!.GetValue<int>().Should().Be(8000);
        config8000["thinkingConfig"]!["thinkingLevel"]!.GetValue<string>().Should().Be("minimal");

        FisModelCaller.MaxOutputTokens(new GeminiOptions { StructurerMaxOutputTokens = 0 }).Should().Be(32768);
        FisModelCaller.MaxOutputTokens(new GeminiOptions { StructurerMaxOutputTokens = 900_000 }).Should().Be(65536);
    }

    [Fact]
    public async Task Each_call_writes_one_ai_job_FisSathi_with_prompt_hash()
    {
        var prompts = new FisPromptSet();
        var (svc, http, jobs) = Make(QuestionsAnswer(BankQuestionsJson()));

        await svc.QuestionsAsync(QuestionsInput());
        await svc.QuestionsAsync(QuestionsInput()); // same request: the stored answer, no second call
        http.Respond(ObservationAnswer("""{"measurements":[],"seen":"पानं ठीक","sathiLine":null,"followUp":null}"""));
        await svc.ObservationAsync(ObservationInput("पानं ठीक आहेत."));

        http.Calls.Should().Be(2);
        jobs.Jobs.Should().HaveCount(2).And.OnlyContain(j => j.OperationType == AiOperationType.FisSathi && j.Status == AiJobStatus.Succeeded);
        jobs.Jobs[0].IdempotencyKey.Should().StartWith("fis:questions:");
        jobs.Jobs[0].Provenance.PromptVersion.Should().Be("fis-questions-v1");
        jobs.Jobs[0].Provenance.PromptContentHash.Should().Be(prompts.Questions.ContentHash).And.MatchRegex("^[0-9a-f]{64}$");
        jobs.Jobs[0].Provenance.ModelVersion.Should().Be("gpt-6-luna");
        jobs.Jobs[0].Attempts.Should().ContainSingle().Which.Provider.Should().Be(AiProviderType.OpenAI);
        jobs.Jobs[1].IdempotencyKey.Should().StartWith("fis:observation:");
        jobs.Jobs[1].Provenance.PromptContentHash.Should().Be(prompts.Observation.ContentHash);
    }

    [Fact]
    public async Task Ai_processing_disabled_gives_bank_without_calling()
    {
        var (svc, http, jobs) = Make(QuestionsAnswer(BankQuestionsJson()), disabled: true);

        var questions = await svc.QuestionsAsync(QuestionsInput());
        var draft = await svc.DraftAsync(DraftInput());
        var observation = await svc.ObservationAsync(ObservationInput("पानं ठीक."));

        http.Calls.Should().Be(0);
        jobs.Jobs.Should().BeEmpty();
        questions.Source.Should().Be("bank");
        questions.MatchChecked.Should().BeFalse();
        draft.Source.Should().Be("pending");
        draft.Draft.Should().BeNull();
        draft.RetryAfterSeconds.Should().Be(60);
        observation.Source.Should().Be("pending");
        observation.Reading.Should().BeNull();
    }

    [Fact]
    public async Task Match_to_unknown_id_is_null()
    {
        var answer = QuestionsAnswer(BankQuestionsJson(), match: $$"""{"experimentId":"{{Guid.NewGuid()}}","reason":"तोच बदल, तीच अपेक्षा"}""");
        var (svc, _, _) = Make(answer);

        var result = await svc.QuestionsAsync(QuestionsInput(withRunning: true));

        result.Match.Should().BeNull();
        result.MatchChecked.Should().BeFalse("OpenAI, the only one asked since D-224, is never shown the running experiments");
    }

    [Fact]
    public async Task Match_to_running_experiment_is_kept()
    {
        var answer = QuestionsAnswer(BankQuestionsJson(), match: $$"""{"experimentId":"{{Running}}","reason":"तोच बदल, तीच अपेक्षा. छान कल्पना आहे."}""");
        var (svc, _, _) = Make(answer);

        var result = await svc.QuestionsAsync(QuestionsInput(withRunning: true));

        result.Match.Should().NotBeNull();
        result.Match!.ExperimentId.Should().Be(Running);
        result.Match.Reason.Should().Be("तोच बदल, तीच अपेक्षा.");
    }

    // ---- observation -----------------------------------------------------------------------------------------------------------------------------

    [Fact]
    public async Task Observation_drops_number_not_in_said_words()
    {
        var (svc, _, _) = Make(ObservationAnswer("""
            {"measurements":[
              {"label":"प्रयोगाचा भाग · १०० मणी","value":"३१२ ग्रॅम","number":312,"unit":"ग्रॅम","part":"trial"},
              {"label":"नेहमीचा भाग · १०० मणी","value":"३०८ ग्रॅम","number":308,"unit":"ग्रॅम","part":"normal"}],
             "seen":null,"sathiLine":"प्रयोगाच्या भागाचं वजन नोंदलं.","followUp":null}
            """));

        var result = await svc.ObservationAsync(ObservationInput("प्रयोगाच्या ओळीत शंभर मणी तोलले, ३१२ ग्रॅम."));

        result.Source.Should().Be("sathi");
        result.Reading!.Measurements.Should().ContainSingle().Which.Number.Should().Be(312m);
        result.Stamp!.PromptVersion.Should().Be("fis-observation-v1");
    }

    [Fact]
    public async Task Observation_keeps_marathi_word_number()
    {
        var (svc, _, _) = Make(ObservationAnswer("""
            {"measurements":[{"label":"प्रयोगाचा भाग","value":"तीनशे अठ्ठेचाळीस ग्रॅम","number":348,"unit":"ग्रॅम","part":"trial"}],
             "seen":null,"sathiLine":null,"followUp":null}
            """));

        var result = await svc.ObservationAsync(ObservationInput("आज प्रयोगाच्या ओळीत तीनशे अठ्ठेचाळीस ग्रॅम भरले."));

        var m = result.Reading!.Measurements.Should().ContainSingle().Subject;
        m.Number.Should().Be(348m);
        m.Value.Should().Be("तीनशे अठ्ठेचाळीस ग्रॅम");
    }

    [Fact]
    public async Task Only_one_follow_up_and_none_after_followUpAnswer()
    {
        const string answer = """
            {"measurements":[{"label":"प्रयोगाचा भाग","value":"३१२ ग्रॅम","number":312,"unit":"ग्रॅम","part":"trial"}],
             "seen":null,"sathiLine":null,
             "followUp":{"question":"नेहमीच्या भागाचं वजन किती भरलं?","why":"दोन्ही भाग असले तर तुलना होते.","hint":"आकडा सांगा","chips":["मोजलं नाही"],"criterionId":"C1"},
             "followUps":[{"question":"दुसरा प्रश्न?"}]}
            """;
        var (svc, http, _) = Make(ObservationAnswer(answer));

        var first = await svc.ObservationAsync(ObservationInput("प्रयोगाच्या ओळीत ३१२ ग्रॅम."));
        first.Reading!.FollowUp.Should().NotBeNull();
        first.Reading.FollowUp!.Question.Should().Be("नेहमीच्या भागाचं वजन किती भरलं?");

        http.Respond(ObservationAnswer(answer));
        var second = await svc.ObservationAsync(ObservationInput(
            "प्रयोगाच्या ओळीत ३१२ ग्रॅम.", new FisFollowUpAnswer("नेहमीच्या भागाचं वजन किती भरलं?", "मोजलं नाही", "chip")));
        second.Reading!.FollowUp.Should().BeNull();

        http.Respond(ObservationAnswer(answer));
        var noMeasurementDue = await svc.ObservationAsync(ObservationInput("प्रयोगाच्या ओळीत ३१२ ग्रॅम.", dueEvidence: ["photo"]));
        noMeasurementDue.Reading!.FollowUp.Should().BeNull();
    }

    // ---- draft -----------------------------------------------------------------------------------------------------------------------------------

    [Fact]
    public async Task Banned_phrase_text_is_removed_from_every_field()
    {
        var draft = DraftJson(
            title: "आंबवलेलं सोयाबीन. AI ने सुचवलेला प्रयोग.",
            science: "सोयाबीनमध्ये प्रथिने असतात. यामुळे वजन नक्की वाढेल.",
            watch: "मण्यांचं वजन · हे सिद्ध झालं आहे · पानांचा रंग",
            how2: "मणी तोला. २ मिली प्रति लिटर फवारा.",
            h1: "Berry weight differs between parts. Smith 2019 found a gain.",
            refinement: "दोन्ही भाग एकाच प्लॉटमध्ये ठेवा. छान कल्पना आहे.",
            unknown: "सुरुवातीचं वजन माहीत नाही. सोयाबीन पाण्यात मिसळा आणि भिजत ठेवा.");
        var (svc, _, _) = Make(DraftAnswer(draft));

        var result = await svc.DraftAsync(DraftInput());

        result.Source.Should().Be("sathi");
        var d = result.Draft!;
        d.Title.Should().Be("आंबवलेलं सोयाबीन.");
        d.Science.Should().Be("सोयाबीनमध्ये प्रथिने असतात.");
        d.Watch.Should().Be("मण्यांचं वजन · पानांचा रंग");
        d.Plan[1].How.Should().Be("मणी तोला.");
        d.Protocol.H1.Should().Be("Berry weight differs between parts.");
        d.Protocol.Literature.Should().Be("Not checked. No references claimed.");
        d.Refinements.Should().Equal("दोन्ही भाग एकाच प्लॉटमध्ये ठेवा.");
        d.Unknowns.Should().Equal("सुरुवातीचं वजन माहीत नाही.");
        AllText(d).Should().NotContainAny("नक्की वाढेल", "सिद्ध", "फवारा", "Smith", "छान", "AI", "मिसळा");
    }

    [Fact]
    public async Task Draft_strips_invented_number_from_science_and_plan_text()
    {
        var draft = DraftJson(
            science: "सोयाबीनमध्ये प्रथिने असतात. यामुळे ३०% वाढ होते.",
            what1: "दिवस 7 वजन",
            how1: "4 ओळी प्रयोगाच्या, बाकी नेहमीसारख्या.",
            how2: "50 मणी तोला.");
        var (svc, _, _) = Make(DraftAnswer(draft));

        var result = await svc.DraftAsync(DraftInput());

        var d = result.Draft!;
        d.Science.Should().Be("सोयाबीनमध्ये प्रथिने असतात.");
        d.Plan[0].What.Should().Be("दिवस 7 वजन");
        d.Plan[0].How.Should().Be("4 ओळी प्रयोगाच्या, बाकी नेहमीसारख्या.");
        d.Plan[1].How.Should().BeEmpty();
        d.Plan.Select(p => p.Day).Should().Equal(0, 7, 14);
        d.Criteria.Select(c => c.Id).Should().Equal("C1", "C2");
        d.Plan.SelectMany(p => p.Criteria).Should().OnlyContain(c => c == "C1" || c == "C2");
        result.Stamp!.PromptVersion.Should().Be("fis-draft-v1");
    }

    [Fact]
    public async Task Draft_failure_returns_pending_never_throws()
    {
        var (bad, _, _) = Make(DraftAnswer("""{"title":"x","criteria":[],"plan":[]}"""));
        var empty = await bad.DraftAsync(DraftInput());
        empty.Source.Should().Be("pending");
        empty.Draft.Should().BeNull();
        empty.RetryAfterSeconds.Should().Be(60);

        var (broken, _, _) = Make("not json at all");
        (await broken.DraftAsync(DraftInput())).Source.Should().Be("pending");

        var (down, _, _) = Make("{}", status: HttpStatusCode.ServiceUnavailable);
        (await down.DraftAsync(DraftInput())).Source.Should().Be("pending");

        var (throwing, http, _) = Make("{}");
        http.Throw = true;
        var thrown = await throwing.DraftAsync(DraftInput());
        thrown.Source.Should().Be("pending");
    }

    // ---- work-log feed ---------------------------------------------------------------------------------------------------------------------------

    [Fact]
    public async Task LogFeed_keeps_only_verbatim_clauses_and_drops_money_people_applied_numbers()
    {
        const string answer = """
            {"relevant":true,"clauses":[
              {"text":"20 लिटर दिलं","role":"applied"},
              {"text":"3 मजूर लावले","role":"done"},
              {"text":"₹500 चं खत आणलं","role":"applied"},
              {"text":"मणी थोडे मोठे दिसले","role":"seen"},
              {"text":"मणी खूप मोठे झाले","role":"seen"},
              {"text":"100 मण्यांचं वजन 330 ग्रॅम","role":"measured","measurement":{"label":"100 मणी","value":"330 ग्रॅम","number":330,"unit":"ग्रॅम","part":null}},
              {"text":"20 लिटर दिलं","role":"measured","measurement":{"label":"पाणी","value":"20 लिटर","number":20,"unit":"लिटर","part":null}}]}
            """;
        var (svc, _, jobs) = Make(LogFeedAnswer(answer));

        var result = await svc.LogFeedAsync(LogFeedInput(
            notes: ["₹500 चं खत आणलं. 3 मजूर लावले. 20 लिटर दिलं.", "मणी थोडे मोठे दिसले.   100 मण्यांचं   वजन 330 ग्रॅम."]));

        result.Relevant.Should().BeTrue();
        result.Clauses.Select(c => (c.Text, c.Role)).Should().Equal(
            ("मणी थोडे मोठे दिसले", FisClauseRole.Seen),
            ("100 मण्यांचं वजन 330 ग्रॅम", FisClauseRole.Measured));
        result.Reading!.Measurements.Should().ContainSingle().Which.Number.Should().Be(330m);
        result.Reading.Seen.Should().Be("मणी थोडे मोठे दिसले");
        result.Stamp.PromptVersion.Should().Be("fis-logfeed-v1");
        jobs.Jobs.Single().UserId.Should().Be(Caller, "the AI-job audit row is the log operator's");

        var (noMeasurement, _, _) = Make(LogFeedAnswer("""
            {"relevant":true,"clauses":[{"text":"20 लिटर दिलं","role":"measured","measurement":{"label":"पाणी","value":"20 लिटर","number":20,"unit":"लिटर","part":null}}]}
            """));
        var none = await noMeasurement.LogFeedAsync(LogFeedInput(notes: ["₹500, 3 मजूर, 20 लिटर दिलं"]));
        none.Relevant.Should().BeFalse();
        none.Reading.Should().BeNull();

        var (down, _, _) = Make("{}", status: HttpStatusCode.InternalServerError);
        await FluentActions.Awaiting(() => down.LogFeedAsync(LogFeedInput(notes: ["मणी मोठे दिसले"]))).Should().ThrowAsync<FisUnavailable>();
    }

    // ---- banned ids are the A4 fail-rule ids -----------------------------------------------------------------------------------------------------

    [Fact]
    public void Banned_ids_match_fisFailRules()
    {
        var ts = File.ReadAllText(Path.Combine(RepoRoot(), "src", "tests", "ai-eval", "fis", "fisFailRules.ts"));
        var block = Regex.Match(ts, @"BANNED_TEXT_IDS\s*=\s*\[(?<ids>[^\]]*)\]");
        block.Success.Should().BeTrue("fisFailRules.ts exports BANNED_TEXT_IDS");
        var tsIds = Regex.Matches(block.Groups["ids"].Value, "'([a-z_]+)'").Select(m => m.Groups[1].Value).ToArray();
        tsIds.Should().Equal(FisBanned.Ids);
        foreach (var id in FisBanned.Ids)
        {
            ts.Should().Contain($"{id}:", $"FAIL_RULES has a rule for '{id}'");
        }
    }

    [Fact]
    public async Task Known_context_holds_only_the_named_plot_of_this_farm()
    {
        var farmSetup = Stub<IFarmSetupStore>.Create(s => s.Handlers["GetPlotWaterAsync"] = _ => throw new InvalidOperationException("another farm's plot"));
        FisContextBuilder Builder(IShramSafalRepository repo, IFarmSetupStore setup) =>
            new(repo, setup, Stub<IExperimentStore>.Create(), Stub<AgriSync.BuildingBlocks.Abstractions.IClock>.Create());

        // The plot belongs to another farm: nothing of it, its water included.
        var foreignPlot = Stub<IShramSafalRepository>.Create(s => s.Handlers["GetPlotByIdAsync"] =
            _ => Task.FromResult<Plot?>(ShramSafal.Domain.Farms.Plot.Create(Plot, new FarmId(Guid.NewGuid()), "दुसऱ्या शेतातला", 2m, DateTime.UtcNow)));
        Assert.Empty(await Builder(foreignPlot, farmSetup).KnownAsync(Farm, Plot, null, null, "mr"));

        // The season is another plot's of this farm: its crop is not told.
        var otherPlotsSeason = Stub<IShramSafalRepository>.Create(s => s.Handlers["GetCropCycleByIdAsync"] = _ => Task.FromResult<CropCycle?>(
            CropCycle.Create(Cycle, new FarmId(Farm), Guid.NewGuid(), "डाळिंब", "फुलोरा", new DateOnly(2026, 10, 1), null, DateTime.UtcNow)));
        Assert.Empty(await Builder(otherPlotsSeason, Stub<IFarmSetupStore>.Create()).KnownAsync(Farm, Plot, Cycle, null, "mr"));

        Assert.Contains("पीक: द्राक्ष", await Builder(PlotWithCrop(), Stub<IFarmSetupStore>.Create()).KnownAsync(Farm, Plot, Cycle, null, "mr"));
    }

    // ---- builders --------------------------------------------------------------------------------------------------------------------------------

    private static (FisAiService Service, FakeHandler Http, FakeJobs Jobs) Make(
        string modelText,
        HttpStatusCode status = HttpStatusCode.OK,
        bool disabled = false,
        IShramSafalRepository? repo = null)
    {
        var http = new FakeHandler(status);
        http.Respond(modelText);
        var jobs = new FakeJobs(disabled);
        var bank = new FisQuestionBank();
        var service = new FisAiService(
            new FisAnswerers(OpenAi(http), Notice.Accepted, Options.Create(new FisSathiOptions { Provider = "OpenAI", Fallback = "None" })),
            new FisAudit(jobs),
            new FisNormaliser(bank),
            new FisPromptSet(),
            bank,
            new FisContextBuilder(repo ?? Stub<IShramSafalRepository>.Create(), Stub<IFarmSetupStore>.Create(), Stub<IExperimentStore>.Create(), Stub<AgriSync.BuildingBlocks.Abstractions.IClock>.Create()));
        return (service, http, jobs);
    }

    private static IShramSafalRepository PlotWithCrop() => Stub<IShramSafalRepository>.Create(s =>
    {
        s.Handlers["GetPlotByIdAsync"] = _ => Task.FromResult<Plot?>(ShramSafal.Domain.Farms.Plot.Create(Plot, new FarmId(Farm), "प्लॉट १", 2m, DateTime.UtcNow));
        s.Handlers["GetCropCycleByIdAsync"] = _ => Task.FromResult<CropCycle?>(
            CropCycle.Create(Cycle, new FarmId(Farm), Plot, "द्राक्ष", "फुलोरा", new DateOnly(2026, 10, 1), null, DateTime.UtcNow));
    });

    private static FisQuestionsInput QuestionsInput(bool withRunning = false) => new(
        Farm, Plot, Cycle, Caller, "मला असं वाटतं की सोयाबीन आंबवून द्राक्षाला दिलं, तर मण्यांचं वजन वाढेल.", "voice", null, "mr",
        withRunning ? [new FisRunningExperiment(Running, "सोयाबीन आणि द्राक्ष", "आंबवलेलं सोयाबीन देणं", "मण्यांचं वजन वाढेल")] : []);

    private static FisDraftInput DraftInput() => new(
        Farm, Plot, Cycle, Guid.Parse("66666666-6666-6666-6666-666666666666"), Caller,
        "मी 4 ओळींत आंबवलेलं सोयाबीन देणार, बाकी ओळी नेहमीसारख्या.", "now", "nutrition",
        new FisQuestionBank().For("nutrition"),
        [new FisAnswer("change", "आंबवलेलं सोयाबीन ठिबकने", "voice"), new FisAnswer("baseline", "", "unknown")],
        "mr");

    private static FisObservationInput ObservationInput(string said, FisFollowUpAnswer? followUp = null, string[]? dueEvidence = null) => new(
        Farm, Guid.Parse("66666666-6666-6666-6666-666666666666"), Guid.NewGuid(), Caller, said, "voice",
        new FisPlanItem("p2", 7, null, "१०० मण्यांचं वजन", "दोन्ही भागांतून तोला", "ग्रॅम", dueEvidence ?? ["meas", "photo"], ["C1"], false),
        [new FisCriterion("C1", "मण्यांचं वजन")], "comparative", followUp, "mr");

    private static FisLogFeedInput LogFeedInput(string[] notes) => new(
        Farm, Guid.Parse("66666666-6666-6666-6666-666666666666"), Guid.NewGuid(), Caller, "सोयाबीन आणि द्राक्ष",
        [new FisCriterion("C1", "मण्यांचं वजन")],
        [new FisPlanItem("p1", 7, null, "वजन", "तोला", "ग्रॅम", ["meas"], ["C1"], false)],
        ["खत देणे"], notes, null, "mr");

    private static JsonObject Q(string key, string group, string text, string? fills = null)
    {
        var fillArray = new JsonArray();
        if (fills is not null)
        {
            fillArray.Add(new JsonObject { ["key"] = fills, ["cues"] = new JsonArray("थांब") });
        }

        return new JsonObject
        {
            ["key"] = key,
            ["group"] = group,
            ["text"] = text,
            ["hint"] = "उदाहरण",
            ["why"] = "तुलनेसाठी",
            ["purpose"] = "Test",
            ["chips"] = new JsonArray(),
            ["noComparison"] = new JsonArray(),
            ["fills"] = fillArray,
        };
    }

    private static JsonArray BankQuestionsJson() =>
        (JsonNode.Parse(JsonSerializer.Serialize(new FisQuestionBank().For("nutrition"), new JsonSerializerOptions(JsonSerializerDefaults.Web)))
            as JsonArray)!;

    private static string QuestionsAnswer(JsonArray questions, string match = "null") =>
        $$"""{"experimentType":"nutrition","typeLabel":"पीक पोषण","typeEn":"Crop nutrition","understood":{"change":"आंबवलेलं सोयाबीन","expectation":"मण्यांचं वजन वाढेल"},"match":{{match}},"questions":{{questions.ToJsonString()}}}""";

    private static string ObservationAnswer(string json) => json;

    private static string DraftAnswer(string json) => json;

    private static string LogFeedAnswer(string json) => json;

    internal static string DraftJson(
        string title = "सोयाबीन आणि द्राक्ष",
        string science = "सोयाबीनमध्ये प्रथिने असतात.",
        string watch = "मण्यांचं वजन · पानांचा रंग",
        string what1 = "सुरुवातीचं वजन",
        string how1 = "दोन्ही भागांतून मणी तोला.",
        string how2 = "मणी तोला.",
        string h1 = "Berry weight differs between parts.",
        string refinement = "दोन्ही भाग एकाच प्लॉटमध्ये ठेवा.",
        string unknown = "सुरुवातीचं वजन माहीत नाही.")
    {
        var node = new JsonObject
        {
            ["protocolSchema"] = 1,
            ["title"] = title,
            ["typeLabel"] = "पीक पोषण",
            ["typeEn"] = "Crop nutrition",
            ["objectives"] = new JsonArray(new JsonObject { ["id"] = "O1", ["text"] = "मण्यांचं वजन बदलतं का ते पाहणं" }),
            ["criteria"] = new JsonArray(
                new JsonObject { ["id"] = "C3", ["text"] = "मण्यांचं वजन" },
                new JsonObject { ["id"] = "C9", ["text"] = "पानांचा रंग" }),
            ["design"] = new JsonObject { ["kind"] = "comparative", ["trialPart"] = "4 ओळी", ["normalPart"] = "बाकी ओळी" },
            ["plan"] = new JsonArray(
                Item("p1", 0, what1, how1, ["C3", "C7"]),
                Item("p2", 7, "वजन", how2, ["C3"]),
                Item("p3", 14, "रंग", "फोटो काढा.", ["C9"]),
                Item("p4", 21, "न जुळणारा", "x", ["C7"])),
            ["unknowns"] = new JsonArray(unknown),
            ["refinements"] = new JsonArray(refinement),
            ["science"] = science,
            ["watch"] = watch,
            ["protocol"] = new JsonObject
            {
                ["researchQuestion"] = "Does fermented soybean change berry weight?",
                ["h1"] = h1,
                ["h0"] = "No difference.",
                ["intervention"] = "Fermented soybean in 4 rows.",
                ["comparatorAndUnit"] = "Usual rows.",
                ["unitShort"] = "row",
                ["outcomes"] = "Berry weight.",
                ["confounders"] = "Water, sun.",
                ["safety"] = "Watch leaves.",
                ["limitations"] = "One plot.",
                ["refinements"] = new JsonArray(),
                ["literature"] = "Smith 2019",
            },
        };
        return node.ToJsonString();
    }

    private static JsonObject Item(string id, int day, string what, string how, string[] criteria) => new()
    {
        ["id"] = id,
        ["day"] = day,
        ["when"] = null,
        ["what"] = what,
        ["how"] = how,
        ["unit"] = "ग्रॅम",
        ["evidence"] = new JsonArray("meas", "photo"),
        ["criteria"] = new JsonArray(criteria.Select(c => (JsonNode)c!).ToArray()),
        ["fromLogs"] = false,
    };

    private static string AllText(FisDraft d) => string.Join("\n", new[] { d.Title, d.Science, d.Watch, d.TypeLabel }
        .Concat(d.Objectives.Select(o => o.Text)).Concat(d.Criteria.Select(c => c.Text))
        .Concat(d.Plan.SelectMany(p => new[] { p.What, p.How, p.When ?? string.Empty }))
        .Concat(d.Unknowns).Concat(d.Refinements)
        .Concat(new[] { d.Protocol.ResearchQuestion, d.Protocol.H1, d.Protocol.H0, d.Protocol.Intervention, d.Protocol.Outcomes }));

    private static string RepoRoot()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null && !Directory.Exists(Path.Combine(dir.FullName, "sync-contract")))
        {
            dir = dir.Parent;
        }

        return dir?.FullName ?? throw new InvalidOperationException("repo root (with sync-contract/) not found");
    }

    /// <summary>OpenAI over a fake wire, as प्रयोग साथी asks it.</summary>
    internal static OpenAiAiProvider OpenAi(HttpMessageHandler http, string key = "test-key") => new(
        Options.Create(new OpenAiOptions { ApiKey = key, BaseUrl = "https://unit.test/v1" }),
        new StaticHttpClientFactory(new HttpClient(http)),
        new AiResponseNormalizer(),
        NullLogger<OpenAiAiProvider>.Instance,
        new ThrowingAdminDbContextFactory());

    private static FisModelCaller GeminiCaller(HttpMessageHandler http, Action<GeminiOptions>? options = null)
    {
        var o = new GeminiOptions { ApiKey = "test-key" };
        options?.Invoke(o);
        return new FisModelCaller(new FakeFactory(http), Options.Create(o));
    }

    // ---- fakes -----------------------------------------------------------------------------------------------------------------------------------

    /// <summary>Answers as OpenAI's responses API does, or with <paramref name="geminiShape"/> as Gemini's generateContent.</summary>
    internal sealed class FakeHandler(HttpStatusCode status, bool geminiShape = false) : HttpMessageHandler
    {
        private string _text = "{}";

        public int Calls { get; private set; }

        public bool Throw { get; set; }

        public List<string> Bodies { get; } = [];

        public List<string> Urls { get; } = [];

        public List<string?> KeyHeaders { get; } = [];

        public void Respond(string modelText) => _text = modelText;

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            Calls++;
            Urls.Add(request.RequestUri!.ToString());
            KeyHeaders.Add(request.Headers.TryGetValues("x-goog-api-key", out var v) ? v.Single() : null);
            Bodies.Add(await request.Content!.ReadAsStringAsync(cancellationToken));
            if (Throw)
            {
                throw new HttpRequestException("network down");
            }

            var body = geminiShape
                ? new JsonObject
                {
                    ["candidates"] = new JsonArray(new JsonObject
                    {
                        ["content"] = new JsonObject { ["parts"] = new JsonArray(new JsonObject { ["text"] = _text }) },
                        ["finishReason"] = "STOP",
                    }),
                }
                : new JsonObject
                {
                    ["status"] = "completed",
                    ["output"] = new JsonArray(new JsonObject
                    {
                        ["type"] = "message",
                        ["content"] = new JsonArray(new JsonObject { ["type"] = "output_text", ["text"] = _text }),
                    }),
                };
            return new HttpResponseMessage(status) { Content = new StringContent(body.ToJsonString(), Encoding.UTF8, "application/json") };
        }
    }

    private sealed class FakeFactory(HttpMessageHandler handler) : IHttpClientFactory
    {
        public HttpClient CreateClient(string name)
        {
            name.Should().Be("GeminiAiProvider");
            return new HttpClient(handler, disposeHandler: false);
        }
    }

    internal sealed class FakeJobs(bool disabled) : IAiJobRepository
    {
        private readonly AiProviderConfig _config = Config(disabled);

        public List<AiJob> Jobs { get; } = [];

        private static AiProviderConfig Config(bool disabled)
        {
            var config = AiProviderConfig.CreateDefault();
            if (disabled)
            {
                config.UpdateSettings(Guid.NewGuid(), AiProviderType.Gemini, true, true, 1, 3, 30, 0.5m, 0.5m);
            }

            return config;
        }

        public Task<AiJob?> GetByIdempotencyKeyAsync(string idempotencyKey, CancellationToken ct = default) =>
            Task.FromResult(Jobs.FirstOrDefault(j => j.IdempotencyKey == idempotencyKey));

        public Task<AiJob?> GetByIdAsync(Guid jobId, CancellationToken ct = default) => Task.FromResult(Jobs.FirstOrDefault(j => j.Id == jobId));

        public Task AddAsync(AiJob job, CancellationToken ct = default)
        {
            Jobs.Add(job);
            return Task.CompletedTask;
        }

        public Task UpdateAsync(AiJob job, CancellationToken ct = default) => Task.CompletedTask;

        public Task<AiProviderConfig> GetProviderConfigAsync(CancellationToken ct = default) => Task.FromResult(_config);

        public Task SaveProviderConfigAsync(AiProviderConfig config, CancellationToken ct = default) => Task.CompletedTask;

        public Task SaveChangesAsync(CancellationToken ct = default) => Task.CompletedTask;

        public Task<List<AiJob>> GetRecentJobsAsync(int limit, AiOperationType? operationType, CancellationToken ct = default) => Task.FromResult(Jobs);

        public Task<Dictionary<AiProviderType, int>> GetSuccessCountByProviderAsync(DateTime since, CancellationToken ct = default) =>
            Task.FromResult(new Dictionary<AiProviderType, int>());

        public Task<Dictionary<AiProviderType, int>> GetFailureCountByProviderAsync(DateTime since, CancellationToken ct = default) =>
            Task.FromResult(new Dictionary<AiProviderType, int>());
    }
}

/// <summary>A stand-in for a wide port: every method answers its default (a completed task of null/empty) unless a handler is set by name.</summary>
public class Stub<T> : DispatchProxy
    where T : class
{
    public Dictionary<string, Func<object?[]?, object?>> Handlers { get; } = new(StringComparer.Ordinal);

    public static T Create(Action<Stub<T>>? setup = null)
    {
        var proxy = Create<T, Stub<T>>();
        setup?.Invoke((Stub<T>)(object)proxy);
        return proxy;
    }

    protected override object? Invoke(MethodInfo? targetMethod, object?[]? args)
    {
        if (Handlers.TryGetValue(targetMethod!.Name, out var handler))
        {
            return handler(args);
        }

        var type = targetMethod.ReturnType;
        if (type == typeof(Task))
        {
            return Task.CompletedTask;
        }

        if (type.IsGenericType && type.GetGenericTypeDefinition() == typeof(Task<>))
        {
            var inner = type.GetGenericArguments()[0];
            var value = inner.IsValueType ? Activator.CreateInstance(inner) : null;
            return typeof(Task).GetMethod(nameof(Task.FromResult))!.MakeGenericMethod(inner).Invoke(null, [value]);
        }

        return type.IsValueType && type != typeof(void) ? Activator.CreateInstance(type) : null;
    }
}
