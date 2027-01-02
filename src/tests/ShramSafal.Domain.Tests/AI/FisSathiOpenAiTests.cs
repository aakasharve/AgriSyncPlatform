// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (founder, 7 Dec 2026: "change the model for prayog sathi as well")
//
// प्रयोग साथी is answered by OpenAI alone (D-224, 14 Dec 2026: Gemini is nobody's backup), under the same promises as voice sorting:
// only for a person who accepted a notice that says so, and OpenAI never gets the plot or crop details the app already holds. When
// OpenAI may not answer, nobody is asked. No real model and no database: a stub wire and a fake job store.
using System.Collections.Concurrent;
using System.Net;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using AgriSync.SharedKernel.Contracts.Ids;
using FluentAssertions;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using ShramSafal.Application.Ports;
using ShramSafal.Domain.AI;
using ShramSafal.Domain.Consent;
using ShramSafal.Domain.Crops;
using ShramSafal.Domain.Farms;
using ShramSafal.Infrastructure.AI;
using ShramSafal.Infrastructure.AI.Fis;
using ShramSafal.Infrastructure.Integrations.OpenAi;
using Xunit;

namespace ShramSafal.Domain.Tests.AI;

public sealed class FisSathiOpenAiTests
{
    private static readonly Guid Farm = Guid.Parse("11111111-1111-1111-1111-111111111111");
    private static readonly Guid Plot = Guid.Parse("22222222-2222-2222-2222-222222222222");
    private static readonly Guid Cycle = Guid.Parse("33333333-3333-3333-3333-333333333333");
    private static readonly Guid Caller = Guid.Parse("44444444-4444-4444-4444-444444444444");
    private static readonly Guid Running = Guid.Parse("55555555-5555-5555-5555-555555555555");
    private static readonly Guid ExperimentId = Guid.Parse("66666666-6666-6666-6666-666666666666");

    private const string PlotName = "ZQ-PLOT-NAME";
    private const string RunningTitle = "ZQ-RUNNING-TITLE";
    private const string Idea = "मला असं वाटतं की सोयाबीन आंबवून दिलं, तर मण्यांचं वजन वाढेल.";

    private const string Questions =
        """{"experimentType":"nutrition","typeLabel":"पीक पोषण","typeEn":"Crop nutrition","understood":{"change":"आंबवलेलं सोयाबीन","expectation":"वजन वाढेल"},"match":null,"questions":[{"key":"change","group":"understanding","text":"नेमकं काय बदलणार?","hint":"एका वाक्यात","why":"नेमका बदल कळावा.","purpose":"Intervention","chips":[],"noComparison":[],"fills":[]}]}""";

    private const string Reading = """{"measurements":[],"seen":"पानं ठीक","sathiLine":null,"followUp":null}""";

    private const string Feed = """{"relevant":true,"clauses":[{"text":"पानांवर डाग कमी दिसले","role":"seen","measurement":null}]}""";

    // ---- who answers, and what each one is sent ------------------------------------------------------------------------------------------------------

    [Fact]
    public async Task OpenAI_allowed_gets_words_only_as_before()
    {
        var rig = Rig.Create(openAiText: Questions);

        var result = await rig.Service.QuestionsAsync(QuestionsInput());

        var sent = rig.OpenAi.UserText(0);
        sent.Should().Contain(Idea).And.Contain("KNOWN CONTEXT:").And.Contain("(none)").And.Contain("[]");
        sent.Should().NotContain(PlotName).And.NotContain("पीक:").And.NotContain("क्षेत्र:").And.NotContain(RunningTitle).And.NotContain(Running.ToString());
        rig.OpenAi.Instructions(0).Should().Be(new FisPromptSet().Questions.Text, "the founder's prompt text does not change");
        rig.OpenAi.Root(0).GetProperty("store").GetBoolean().Should().BeFalse();
        rig.OpenAi.Root(0).GetProperty("text").GetProperty("format").GetProperty("type").GetString().Should().Be("json_object");

        result.Source.Should().Be("sathi");
        result.Known.Should().Contain(k => k.StartsWith("पीक:"), "the farmer is still shown what the app knows");
        result.MatchChecked.Should().BeFalse("OpenAI was not shown the running experiments");
        result.Match.Should().BeNull();
        result.Stamp!.Model.Should().Be("gpt-6-luna");

        var job = rig.Jobs.Jobs.Should().ContainSingle().Subject;
        job.Status.Should().Be(AiJobStatus.Succeeded);
        job.Provenance.ModelVersion.Should().Be("gpt-6-luna");
        job.Attempts.Should().ContainSingle().Which.Provider.Should().Be(AiProviderType.OpenAI);
    }

    // D-224 (founder, 14 Dec 2026: "ignore the gemini we are going forward with open ai and sarvam"): Gemini is nobody's backup here.
    [Theory]
    [InlineData("no-gate")]
    [InlineData("not-accepted")]
    [InlineData("older-notice")] // named OpenAI for sorting and photos, not for this
    [InlineData("unreadable")]   // a consent record that cannot be read means no
    public async Task OpenAI_not_allowed_gives_no_step_and_the_fixed_bank(string who)
    {
        IOpenAiNoticeGate? gate = who switch
        {
            "not-accepted" => Notice.NotAccepted,
            "older-notice" => new Notice(accepted: true, forSathi: false),
            "unreadable" => new BrokenGate(),
            _ => null,
        };
        var rig = Rig.Create(openAiText: Questions, gate: gate, noGate: who == "no-gate");

        (await rig.Answerers.StepsAsync(Caller, "prompt", "words", CancellationToken.None)).Should().BeEmpty();
        var questions = await rig.Service.QuestionsAsync(QuestionsInput());
        var draft = await rig.Service.DraftAsync(DraftInput());
        var observation = await rig.Service.ObservationAsync(ObservationInput());
        var feed = () => rig.Service.LogFeedAsync(LogFeedInput());

        rig.OpenAi.Calls.Should().Be(0);
        questions.Source.Should().Be("bank");
        questions.Questions.Should().BeEquivalentTo(new FisQuestionBank().For(questions.ExperimentType));
        questions.MatchChecked.Should().BeFalse();
        questions.Stamp.Should().BeNull();
        draft.Source.Should().Be("pending");
        observation.Source.Should().Be("pending");
        await feed.Should().ThrowAsync<FisUnavailable>("the feed worker tries the log again later");
        rig.Jobs.Jobs.Should().BeEmpty("nothing was sent to anyone, so there is nothing to record");
    }

    [Theory]
    [InlineData(HttpStatusCode.TooManyRequests, Questions)]
    [InlineData(HttpStatusCode.InternalServerError, Questions)]
    [InlineData(HttpStatusCode.OK, "माफ करा")] // not a JSON object
    public async Task When_OpenAi_cannot_answer_nobody_else_is_asked_and_the_fixed_questions_are_shown(HttpStatusCode openAiStatus, string openAiText)
    {
        var rig = Rig.Create(openAiText: openAiText, openAiStatus: openAiStatus);

        var result = await rig.Service.QuestionsAsync(QuestionsInput());

        rig.OpenAi.Calls.Should().Be(1);
        result.Source.Should().Be("bank");
        result.MatchChecked.Should().BeFalse();
        var job = rig.Jobs.Jobs.Single();
        job.Status.Should().Be(AiJobStatus.Failed);
        job.Attempts.Should().ContainSingle().Which.Provider.Should().Be(AiProviderType.OpenAI);

        // A failed answer is not kept: the same request again asks OpenAI again, on the same audit row, and never anyone else.
        await rig.Service.QuestionsAsync(QuestionsInput());
        rig.OpenAi.Calls.Should().Be(2);
        rig.Jobs.Jobs.Single().Attempts.Should().HaveCount(2).And.OnlyContain(a => a.Provider == AiProviderType.OpenAI);
    }

    [Fact]
    public async Task A_stored_OpenAi_answer_is_given_again_with_its_own_model()
    {
        var rig = Rig.Create(openAiText: Questions);

        await rig.Service.QuestionsAsync(QuestionsInput());
        var again = await rig.Service.QuestionsAsync(QuestionsInput());

        rig.OpenAi.Calls.Should().Be(1);
        again.Stamp!.Model.Should().Be("gpt-6-luna");
        again.MatchChecked.Should().BeFalse();
    }

    [Theory]
    [InlineData(null, null)] // no Ai:Sathi setting at all: nobody, no longer Gemini
    [InlineData("Gemini", null)]
    [InlineData("Gemini", "None")]
    [InlineData("None", "OpenAI")] // no first answerer named: nobody
    public async Task Config_naming_Gemini_is_ignored(string? provider, string? fallback)
    {
        var setting = new FisSathiOptions { Provider = provider, Fallback = fallback };
        var rig = Rig.Create(openAiText: Questions, setting: setting);

        var result = await rig.Service.QuestionsAsync(QuestionsInput());

        setting.ResolveAnswerers().Should().BeEmpty();
        rig.OpenAi.Calls.Should().Be(0);
        result.Source.Should().Be("bank");
        rig.Jobs.Jobs.Should().BeEmpty();
    }

    [Theory]
    [InlineData("OpenAI", "Gemini")]
    [InlineData("Gemini", "OpenAI")]
    [InlineData("OpenAI", "None")] // as shipped
    public async Task Config_naming_OpenAi_anywhere_asks_OpenAi_alone(string provider, string fallback)
    {
        var setting = new FisSathiOptions { Provider = provider, Fallback = fallback };
        var rig = Rig.Create(openAiText: Questions, setting: setting);

        await rig.Service.QuestionsAsync(QuestionsInput());

        setting.ResolveAnswerers().Should().Equal(AiProviderType.OpenAI);
        rig.OpenAi.Calls.Should().Be(1);
        rig.Jobs.Jobs.Single().Attempts.Should().ContainSingle().Which.Provider.Should().Be(AiProviderType.OpenAI);
    }

    [Fact]
    public async Task Without_an_OpenAi_key_nobody_is_asked()
    {
        var rig = Rig.Create(openAiText: Questions, openAiKey: string.Empty);
        if (!string.IsNullOrWhiteSpace(Environment.GetEnvironmentVariable("OPENAI_API_KEY")))
        {
            return;
        }

        var result = await rig.Service.QuestionsAsync(QuestionsInput());

        rig.OpenAi.Calls.Should().Be(0);
        result.Source.Should().Be("bank");
        rig.Jobs.Jobs.Should().BeEmpty();
    }

    [Fact]
    public async Task With_AI_switched_off_nobody_is_asked()
    {
        var rig = Rig.Create(openAiText: Questions, disabled: true);

        var result = await rig.Service.QuestionsAsync(QuestionsInput());

        rig.OpenAi.Calls.Should().Be(0);
        result.Source.Should().Be("bank");
    }

    [Fact]
    public async Task The_draft_goes_to_OpenAi_without_the_plot_and_crop_details()
    {
        var rig = Rig.Create(openAiText: "{}");
        await rig.Service.DraftAsync(new FisDraftInput(
            Farm, Plot, Cycle, ExperimentId, Caller, Idea, "now", "nutrition", new FisQuestionBank().For("nutrition"),
            [new FisAnswer("change", "आंबवलेलं सोयाबीन ठिबकने", "voice")], "mr"));

        var sent = rig.OpenAi.UserText(0);
        sent.Should().Contain(Idea).And.Contain("आंबवलेलं सोयाबीन ठिबकने").And.Contain("(none)");
        sent.Should().NotContain(PlotName).And.NotContain("पीक:").And.NotContain("क्षेत्र:");
    }

    [Fact]
    public async Task Observations_and_work_log_words_go_to_OpenAi_with_that_experiments_plan()
    {
        var rig = Rig.Create(openAiText: Reading);

        var observation = await rig.Service.ObservationAsync(new FisObservationInput(
            Farm, ExperimentId, Guid.NewGuid(), Caller, "पानं ठीक आहेत.", "voice",
            new FisPlanItem("p2", 7, null, "१०० मण्यांचं वजन", "तोला", "ग्रॅम", ["meas"], ["C1"], false),
            [new FisCriterion("C1", "मण्यांचं वजन")], "comparative", null, "mr"));
        rig.OpenAi.Respond(Feed);
        var feed = await rig.Service.LogFeedAsync(new FisLogFeedInput(
            Farm, ExperimentId, Guid.NewGuid(), Caller, "सोयाबीन प्रयोग", [new FisCriterion("C1", "पानांवरचे डाग")],
            [new FisPlanItem("p1", 7, null, "डाग", "मोजा", "पाने", ["meas"], ["C1"], false)],
            ["फवारणी"], ["पानांवर डाग कमी दिसले"], null, "mr"));

        rig.OpenAi.UserText(0).Should().Contain("पानं ठीक आहेत.").And.Contain("१०० मण्यांचं वजन").And.Contain("C1: मण्यांचं वजन");
        rig.OpenAi.UserText(1).Should().Contain("सोयाबीन प्रयोग").And.Contain("पानांवर डाग कमी दिसले");
        observation.Stamp!.Model.Should().Be("gpt-6-luna");
        feed.Relevant.Should().BeTrue();
        feed.Stamp.Model.Should().Be("gpt-6-luna");
    }

    [Fact]
    public async Task The_consent_check_is_asked_about_the_person_whose_words_they_are()
    {
        var notice = Notice.Accepted;
        var rig = Rig.Create(openAiText: Questions, gate: notice);

        await rig.Service.QuestionsAsync(QuestionsInput());

        notice.Asked.Should().Equal(Caller);
    }

    // ---- which accepted notice counts ----------------------------------------------------------------------------------------------------------------

    [Theory]
    [InlineData("notice-2026-12-07.5", true, true)]
    [InlineData("notice-2026-12-07.6", true, true)]
    [InlineData("notice-2026-12-07.3", true, false)]
    [InlineData("notice-2026-12-07.1", true, false)]
    [InlineData("notice-2026-11-28.1", false, false)]
    [InlineData(null, false, false)]
    public async Task Only_a_notice_that_says_OpenAi_answers_in_Prayog_Sathi_lets_it(string? accepted, bool sorting, bool sathi)
    {
        var repository = Stub<IShramSafalRepository>.Create(s => s.Handlers["GetLatestNoticeAcceptanceAsync"] = _ =>
            Task.FromResult<TermsAcceptanceEvent?>(accepted is null ? null : Acceptance(accepted)));
        var gate = new NoticeAcceptanceOpenAiGate(repository);

        (await gate.AllowsOpenAiAsync(Caller, CancellationToken.None)).Should().Be(sorting);
        (await gate.AllowsOpenAiForSathiAsync(Caller, CancellationToken.None)).Should().Be(sathi);
    }

    // R17 release review item 8: ANY accepted notice lets Sarvam and the other services work (every notice the app has shown names
    // speech processing); none on record lets nothing. An older phone can only show its own older notice (doctrine P11).
    [Theory]
    [InlineData("notice-2026-08-17.5", true)]
    [InlineData("notice-2026-10-13.2", true)] // the notice of the phone in the Play Store
    [InlineData("notice-2026-11-28.1", true)]
    [InlineData("notice-2026-12-07.5", true)]
    [InlineData(null, false)]
    public async Task R17_Any_accepted_notice_lets_an_AI_service_hear_him_and_none_lets_nothing(string? accepted, bool anyAi)
    {
        var repository = Stub<IShramSafalRepository>.Create(s => s.Handlers["GetLatestNoticeAcceptanceAsync"] = _ =>
            Task.FromResult<TermsAcceptanceEvent?>(accepted is null ? null : Acceptance(accepted)));
        var gate = new NoticeAcceptanceOpenAiGate(repository);

        (await gate.AllowsAnyAiAsync(Caller, CancellationToken.None)).Should().Be(anyAi);
        (await gate.AllowsAnyAiAsync(Guid.Empty, CancellationToken.None)).Should().BeFalse();
    }

    // ---- builders ------------------------------------------------------------------------------------------------------------------------------------

    // A JSON object that is not the thing asked for is no answer: it is never kept as the answer, and nobody else is asked.
    [Fact]
    public async Task A_draft_OpenAi_cannot_shape_waits_and_nobody_else_is_asked()
    {
        var rig = Rig.Create(openAiText: """{"title":"x","criteria":[],"plan":[]}""");

        var result = await rig.Service.DraftAsync(DraftInput());

        result.Source.Should().Be("pending");
        rig.OpenAi.Calls.Should().Be(1);
        rig.Jobs.Jobs.Single().Status.Should().Be(AiJobStatus.Failed);
    }

    [Fact]
    public async Task A_draft_nobody_can_shape_is_not_kept_so_the_next_try_asks_again()
    {
        var rig = Rig.Create(openAiText: "{}");

        var first = await rig.Service.DraftAsync(DraftInput());
        var second = await rig.Service.DraftAsync(DraftInput());

        first.Source.Should().Be("pending");
        second.Source.Should().Be("pending");
        rig.OpenAi.Calls.Should().Be(2);
    }

    [Fact]
    public async Task A_reading_or_work_log_answer_with_none_of_its_keys_is_no_answer()
    {
        var rig = Rig.Create(openAiText: """{"note":"ok"}""");

        var observation = await rig.Service.ObservationAsync(ObservationInput());
        var feed = () => rig.Service.LogFeedAsync(LogFeedInput());

        observation.Source.Should().Be("pending");
        await feed.Should().ThrowAsync<FisUnavailable>();
        rig.OpenAi.Calls.Should().Be(2);
    }

    [Fact]
    public async Task Nothing_relevant_in_a_work_log_is_an_answer()
    {
        var rig = Rig.Create(openAiText: """{"relevant":false,"clauses":[]}""");

        var feed = await rig.Service.LogFeedAsync(LogFeedInput());

        feed.Relevant.Should().BeFalse();
        feed.Stamp.Model.Should().Be("gpt-6-luna");
        rig.OpenAi.Calls.Should().Be(1);
    }

    private static FisDraftInput DraftInput() => new(
        Farm, Plot, Cycle, ExperimentId, Caller, Idea, "now", "nutrition", new FisQuestionBank().For("nutrition"),
        [new FisAnswer("change", "आंबवलेलं सोयाबीन ठिबकने", "voice")], "mr");

    private static FisObservationInput ObservationInput() => new(
        Farm, ExperimentId, Guid.NewGuid(), Caller, "पानं ठीक आहेत.", "voice",
        new FisPlanItem("p2", 7, null, "१०० मण्यांचं वजन", "तोला", "ग्रॅम", ["meas"], ["C1"], false),
        [new FisCriterion("C1", "मण्यांचं वजन")], "comparative", null, "mr");

    private static FisLogFeedInput LogFeedInput() => new(
        Farm, ExperimentId, Guid.NewGuid(), Caller, "सोयाबीन प्रयोग", [new FisCriterion("C1", "पानांवरचे डाग")],
        [new FisPlanItem("p1", 7, null, "डाग", "मोजा", "पाने", ["meas"], ["C1"], false)],
        ["फवारणी"], ["पानांवर डाग कमी दिसले"], null, "mr");

    private static TermsAcceptanceEvent Acceptance(string notice) =>
        TermsAcceptanceEvent.LinkToUser(Guid.NewGuid(), new ConsentLedgerFacts(
            UserId: Caller,
            PreRegistrationSessionId: "session-1",
            NoticeVersion: notice,
            PrivacyPolicyVersion: "privacy-2026-12-07.3",
            TermsVersion: "terms-2026-12-07.1",
            DisplayedLanguage: "mr",
            AcceptedPurposeCodes: "ACCOUNT_AUTHENTICATION",
            DataCategoryCodes: "IDENTITY_AND_CONTACT",
            Source: ConsentRecordSource.App,
            AppVersion: "1.0.18",
            NoticeHash: "sha256:abc"), new DateTime(2026, 12, 7, 12, 0, 0, DateTimeKind.Utc));

    private static FisQuestionsInput QuestionsInput() => new(
        Farm, Plot, Cycle, Caller, Idea, "voice", null, "mr",
        [new FisRunningExperiment(Running, RunningTitle, "आंबवलेलं सोयाबीन देणं", "वजन वाढेल")]);

    private sealed class BrokenGate : IOpenAiNoticeGate
    {
        public Task<bool> AllowsOpenAiAsync(Guid userId, CancellationToken ct) => throw new InvalidOperationException("no row access");

        public Task<bool> AllowsOpenAiForSathiAsync(Guid userId, CancellationToken ct) => throw new InvalidOperationException("no row access");

        public Task<bool> AllowsAnyAiAsync(Guid userId, CancellationToken ct) => throw new InvalidOperationException("no row access");

        public Task<bool> AllowsGeminiForPhotosAsync(Guid userId, CancellationToken ct) => throw new InvalidOperationException("no row access");
    }

    private sealed class OpenAiWire(HttpStatusCode status)
    {
        private readonly ConcurrentQueue<string> _bodies = new();
        private string _text = "{}";

        public int Calls => _bodies.Count;

        public void Respond(string text) => _text = text;

        public JsonElement Root(int call) => JsonDocument.Parse(_bodies.ToArray()[call]).RootElement.Clone();

        public string Instructions(int call) => Root(call).GetProperty("input")[0].GetProperty("content").GetString()!;

        public string UserText(int call) => Root(call).GetProperty("input")[1].GetProperty("content").GetString()!;

        public HttpClient Client() => new(new StubHttpMessageHandler(request =>
        {
            _bodies.Enqueue(request.Content!.ReadAsStringAsync().GetAwaiter().GetResult());
            var body = JsonSerializer.Serialize(new
            {
                status = "completed",
                output = new object[] { new { type = "message", content = new[] { new { type = "output_text", text = _text } } } },
            });
            return new HttpResponseMessage(status) { Content = new StringContent(body, Encoding.UTF8, "application/json") };
        }));
    }

    private sealed record Rig(FisAiService Service, FisAnswerers Answerers, OpenAiWire OpenAi, FisAiServiceTests.FakeJobs Jobs)
    {
        public static Rig Create(
            string openAiText,
            HttpStatusCode openAiStatus = HttpStatusCode.OK,
            IOpenAiNoticeGate? gate = null,
            bool noGate = false,
            FisSathiOptions? setting = null,
            string openAiKey = "test-key",
            bool disabled = false)
        {
            var openAi = new OpenAiWire(openAiStatus);
            openAi.Respond(openAiText);
            var jobs = new FisAiServiceTests.FakeJobs(disabled);
            var bank = new FisQuestionBank();

            var provider = new OpenAiAiProvider(
                Options.Create(new OpenAiOptions { ApiKey = openAiKey, BaseUrl = "https://unit.test/v1" }),
                new StaticHttpClientFactory(openAi.Client()),
                new AiResponseNormalizer(),
                NullLogger<OpenAiAiProvider>.Instance,
                new ThrowingAdminDbContextFactory());
            var answerers = new FisAnswerers(
                provider,
                noGate ? null : gate ?? Notice.Accepted,
                Options.Create(setting ?? new FisSathiOptions { Provider = "OpenAI", Fallback = "None" }));

            var repository = Stub<IShramSafalRepository>.Create(s =>
            {
                s.Handlers["GetPlotByIdAsync"] = _ => Task.FromResult<Plot?>(ShramSafal.Domain.Farms.Plot.Create(Plot, new FarmId(Farm), PlotName, 2m, DateTime.UtcNow));
                s.Handlers["GetCropCycleByIdAsync"] = _ => Task.FromResult<CropCycle?>(
                    CropCycle.Create(Cycle, new FarmId(Farm), Plot, "द्राक्ष", "फुलोरा", new DateOnly(2026, 10, 1), null, DateTime.UtcNow));
            });
            var service = new FisAiService(
                answerers,
                new FisAudit(jobs),
                new FisNormaliser(bank),
                new FisPromptSet(),
                bank,
                new FisContextBuilder(repository, Stub<IFarmSetupStore>.Create(), Stub<IExperimentStore>.Create(), Stub<AgriSync.BuildingBlocks.Abstractions.IClock>.Create()));
            return new Rig(service, answerers, openAi, jobs);
        }
    }
}
