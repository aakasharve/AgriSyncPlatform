// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (R14 A4)
//
// The founder's 14 Dec 10:08 note said "tractor-चे ₹1000 झाले. चहा पाण्याला ₹500 गेले." and the day's stored execution parts
// read COST 0/12. The sorting answer writes a spoken expense as activityExpenses[].totalAmount and a spoken fuel cost as
// machinery[].fuelCost; CoverCost read neither (it looked for totalCost / rentalCost / amount). Engine dfes-7 reads both,
// for a day this engine has never scored and for a day already stamped dfes-7 or later only. A day stamped dfes-1..6 is
// rescored on its own rules and keeps its own stamp, so no stored day moves because we deployed (Ruling 3). The weights do
// not move (D-221 is open).
//
// StoredAnswer is the model's raw answer to the 10:08 note as read from the PC test stack by the merge gate (C0,
// R14-C0-1008-sorting-answer.json), embedded verbatim. No names or numbers of people are in it.
using System.Text.Json;
using System.Text.Json.Nodes;
using AgriSync.SharedKernel.Contracts.Ids;
using FluentAssertions;
using ShramSafal.Application.UseCases.Logs.CreateDailyLog;
using ShramSafal.Domain.Dfes;
using ShramSafal.Domain.Logs;
using ShramSafal.Infrastructure.AI;
using Xunit;

namespace ShramSafal.Domain.Tests.Dfes;

public sealed class DfesLensExtractorCostTests
{
    private const string FullTranscript =
        "15 जण होती. त्यातल्या 5 जणांनी नाती लावून घेतली. 10 जणांनी सरी काढून घेतल्या आणि urea-चं खत सोडलं. त्याच्यानंतर नेहमीप्रमाणे पाणी दिलं. आणि tractor-चे ₹1000 झाले. चहा पाण्याला ₹500 गेले. आणि प्रत्येक ओळीला 10 पाट्यात खत गेलं.";

    private const string StoredAnswer = """
        {
          "summary": "१५ जण होती. त्यातल्या ५ जणांनी नाती लावली, १० जणांनी सरी काढून युरियाचे खत सोडले आणि नेहमीप्रमाणे पाणी दिले. ट्रॅक्टरचे ₹१००० आणि चहा-पाण्याचे ₹५०० खर्च झाले. प्रत्येक ओळीला १० पाट्यात खत गेले.",
          "dayOutcome": "WORK_RECORDED",
          "cropActivities": [
            {
              "title": "नाती लावणे",
              "sourceText": "5 जणांनी नाती लावून घेतली",
              "systemInterpretation": "५ जणांनी नाती लावण्याचे काम केले.",
              "provenanceVerified": true
            },
            {
              "title": "सरी काढणे",
              "sourceText": "10 जणांनी सरी काढून घेतल्या",
              "systemInterpretation": "१० जणांनी सरी काढल्या.",
              "provenanceVerified": true
            }
          ],
          "irrigation": [
            {
              "sourceText": "नेहमीप्रमाणे पाणी दिलं",
              "systemInterpretation": "पाणी दिले; पद्धत किंवा कालावधी सांगितलेला नाही.",
              "provenanceVerified": true
            }
          ],
          "labour": [
            {
              "type": "HIRED",
              "count": 15,
              "sourceText": "15 जण होती",
              "systemInterpretation": "एकूण १५ जण उपस्थित होते.",
              "provenanceVerified": true
            },
            {
              "type": "HIRED",
              "count": 5,
              "sourceText": "5 जणांनी नाती लावून घेतली",
              "systemInterpretation": "५ जणांनी नाती लावली.",
              "provenanceVerified": true
            },
            {
              "type": "HIRED",
              "count": 10,
              "activity": "fertilizer_application",
              "sourceText": "10 जणांनी सरी काढून घेतल्या आणि urea-चं खत सोडलं",
              "systemInterpretation": "१० जणांनी सरी काढल्या आणि युरियाचे खत सोडले.",
              "provenanceVerified": true
            }
          ],
          "inputs": [
            {
              "productName": "Urea",
              "rawProductName": "urea",
              "type": "fertilizer",
              "sourceText": "urea-चं खत सोडलं",
              "systemInterpretation": "युरियाचे खत जमिनीत सोडले.",
              "provenanceVerified": true
            }
          ],
          "machinery": [
            {
              "type": "tractor",
              "sourceText": "tractor-चे ₹1000 झाले",
              "systemInterpretation": "ट्रॅक्टरचा उल्लेख आणि ₹१००० खर्च सांगितला; वापराचे तपशील दिलेले नाहीत.",
              "machineKind": "tractor",
              "provenanceVerified": true
            }
          ],
          "activityExpenses": [
            {
              "reason": "tractor",
              "totalAmount": 1000,
              "sourceText": "tractor-चे ₹1000 झाले",
              "systemInterpretation": "ट्रॅक्टरसाठी ₹१००० खर्च झाले.",
              "provenanceVerified": true
            },
            {
              "reason": "चहा पाणी",
              "totalAmount": 500,
              "sourceText": "चहा पाण्याला ₹500 गेले",
              "systemInterpretation": "चहा-पाण्यासाठी ₹५०० खर्च झाले.",
              "provenanceVerified": true
            }
          ],
          "observations": [
            {
              "noteType": "observation",
              "textRaw": "प्रत्येक ओळीला 10 पाट्यात खत गेलं",
              "textCleaned": "प्रत्येक ओळीला 10 पाट्यात खत गेलं",
              "sourceText": "प्रत्येक ओळीला 10 पाट्यात खत गेलं",
              "systemInterpretation": "प्रत्येक ओळीला खत दिल्याचे सांगितले; ‘१० पाट्यात’ याचा नेमका अर्थ स्पष्ट नाही.",
              "provenanceVerified": true
            }
          ],
          "plannedTasks": [],
          "disturbance": null,
          "missingSegments": [],
          "unclearSegments": [
            {
              "rawText": "प्रत्येक ओळीला 10 पाट्यात",
              "reason": "ambiguous_quantity_or_unit",
              "confidence": 0.45,
              "userMessage": "‘१० पाट्यात’ म्हणजे खताचे प्रमाण किंवा कोणते मोजमाप आहे?"
            }
          ],
          "questionsForUser": [],
          "fieldConfidences": {
            "labour": 0.88,
            "inputs": 0.9,
            "irrigation": 0.85,
            "activityExpenses": 0.8
          },
          "confidence": 0.82,
          "fullTranscript": "15 जण होती. त्यातल्या 5 जणांनी नाती लावून घेतली. 10 जणांनी सरी काढून घेतल्या आणि urea-चं खत सोडलं. त्याच्यानंतर नेहमीप्रमाणे पाणी दिलं. आणि tractor-चे ₹1000 झाले. चहा पाण्याला ₹500 गेले. आणि प्रत्येक ओळीला 10 पाट्यात खत गेलं.",
          "_meta": {
            "schemaVersion": "1.0.0",
            "pipelineVersion": "openai-server-v1",
            "promptVersion": "legacy-2026-12-05;hash:386ca961d2eeb322"
          }
        }
        """;

    // A ploughing day whose only money is the diesel he named. No labour, so a cost said is the whole COST.
    private const string FuelDay = """
        { "summary": "", "dayOutcome": "WORK_RECORDED",
          "cropActivities": [ { "title": "नांगरणी", "sourceText": "ट्रॅक्टरने नांगरणी केली" } ],
          "machinery": [ { "type": "tractor", "fuelCost": 800, "sourceText": "डिझेलला 800 रुपये लागले" } ],
          "inputs": [], "irrigation": [], "labour": [], "activityExpenses": [] }
        """;

    // People, a machine and an expense row, and no amount said for any of them.
    private const string NoAmountDay = """
        { "summary": "", "dayOutcome": "WORK_RECORDED",
          "cropActivities": [ { "title": "खुरपणी", "sourceText": "खुरपणी केली" } ],
          "labour": [ { "type": "HIRED", "count": 5, "sourceText": "5 जण होते" } ],
          "machinery": [ { "type": "tractor", "sourceText": "tractor आणला होता" } ],
          "activityExpenses": [ { "reason": "चहा पाणी", "sourceText": "चहा पाणी दिलं" },
                                { "reason": "सुतळी", "totalAmount": 0, "sourceText": "सुतळी आणली" } ],
          "inputs": [], "irrigation": [] }
        """;

    private static readonly DateOnly Day = new(2026, 12, 14);

    /// <summary>04:38 UTC = 10:08 IST, on the same farm-local day.</summary>
    private static readonly DateTime NoteAt = new(2026, 12, 14, 4, 38, 0, DateTimeKind.Utc);

    // ── the lens and the roster, on the real 10:08 answer ───────────────────────────────────────

    [Fact]
    public void Spoken_1500_in_totalAmount_gives_COST_above_zero_on_a_new_day()
    {
        var normalized = Normalized();

        // Receipt: the money he said is 1000 + 500 on the expense rows, once each, and no machine line carries a cost.
        normalized["activityExpenses"]!.AsArray().Sum(e => e!["totalAmount"]!.GetValue<decimal>()).Should().Be(1500m);
        normalized["machinery"]!.AsArray().Should().OnlyContain(m =>
            !m!.AsObject().ContainsKey("rentalCost") && !m.AsObject().ContainsKey("fuelCost"));

        foreach (var scoredUnder in new[] { null, DfesTuning.ScoreEngineVersion })
        {
            var input = Build(normalized.ToJsonString(), scoredUnder);

            // He said labour and an amount but no wage: the amount is half of COST, as a total without a rate always was.
            Cost(input.Execution).Coverage.Should().Be(0.5, "the 10:08 day said ₹1500 of expenses (engine {0})", scoredUnder);
            Cost(input.Possible!).Coverage.Should().Be(0.5, "the farmer-facing roster reads the same COST (engine {0})", scoredUnder);
            Cost(input.Possible!).Weight.Should().Be(12, "the COST weight does not move (D-221 is open)");
        }
    }

    [Fact]
    public void Spoken_fuelCost_counts()
    {
        var input = Build(FuelDay, scoredUnder: null);

        Cost(input.Execution).Coverage.Should().Be(1.0, "a fuel cost said with no people on the day is the whole COST");
        Cost(input.Possible!).Coverage.Should().Be(1.0);

        // Paired: an engine without the dfes-7 reading gives the same day 0, so the line above is the new rule at work.
        Cost(Build(FuelDay, scoredUnder: "dfes-6").Possible!).Coverage.Should().Be(0.0);
    }

    [Fact]
    public void A_day_stamped_dfes6_keeps_its_old_cost_reading_and_version()
    {
        var normalized = Normalized().ToJsonString();

        foreach (var old in new[] { "dfes-1", "dfes-4", "dfes-5", "dfes-6" })
        {
            var input = Build(normalized, old);
            Cost(input.Execution).Coverage.Should().Be(0.0, "a day stamped {0} is read on its own rules, which never read totalAmount", old);
            Cost(input.Possible!).Coverage.Should().Be(0.0, "a day stamped {0} keeps its roster", old);
        }

        // Paired, so the freeze above is freezing something real.
        Cost(Build(normalized, scoredUnder: null).Possible!).Coverage.Should().Be(0.5);
    }

    [Fact]
    public async Task A_stored_day_stamped_dfes6_keeps_its_stamp_and_its_COST_on_recompute()
    {
        var (repo, recompute) = DayWithSpokenExpenses();
        repo.Aggregates.Add(Aggregate(stampedWith: "dfes-6"));

        await recompute();
        await recompute();

        var row = repo.Aggregates.Should().ContainSingle().Subject;
        row.ScoreEngineVersion.Should().Be("dfes-6", "a frozen day must not claim an engine it was never scored under");
        StoredCost(row, "Execution").Should().Be(0.0);
        StoredCost(row, "Possible").Should().Be(0.0);
    }

    [Fact]
    public async Task A_new_stored_day_has_COST_above_zero_under_dfes7()
    {
        var (repo, recompute) = DayWithSpokenExpenses();

        await recompute();

        var row = repo.Aggregates.Should().ContainSingle().Subject;
        row.ScoreEngineVersion.Should().Be(DfesTuning.ScoreEngineVersion);
        row.ScoreEngineVersion.Should().Be("dfes-7", "R14 A4 bumps the engine exactly once, here");
        StoredCost(row, "Execution").Should().BeGreaterThan(0.0, "the stored execution parts read COST above 0 (it was 0/12)");
        StoredCost(row, "Possible").Should().BeGreaterThan(0.0);
    }

    [Fact]
    public void No_amount_said_keeps_COST_zero()
    {
        foreach (var scoredUnder in new[] { null, DfesTuning.ScoreEngineVersion })
        {
            var input = Build(NoAmountDay, scoredUnder);

            Cost(input.Execution).Coverage.Should().Be(0.0, "no amount was said, so none is credited (P4)");
            Cost(input.Possible!).Coverage.Should().Be(0.0);
        }
    }

    // ── harness ──────────────────────────────────────────────────────────────────────────────────

    private static JsonObject Normalized() =>
        JsonNode.Parse(new AiResponseNormalizer().NormalizeVoiceJson(
            StoredAnswer, pipelineVersion: "openai-server-v1", serverTranscript: FullTranscript))!.AsObject();

    private static LensInput Build(string json, string? scoredUnder)
    {
        using var doc = JsonDocument.Parse(json);
        var (input, _) = DfesLensExtractor.Build(
            new DfesLensExtractor.DayData([doc.RootElement], [], ScoredUnderVersion: scoredUnder),
            new DfesLensExtractor.LensScoresProbe(),
            clientDatePlausible: true);
        return input;
    }

    private static ScoredDimension Cost(IReadOnlyList<ScoredDimension> dims) => dims.Single(d => d.Name == "COST");

    /// <summary>
    /// One saved record on the 10:08 day whose latest stored content carries his two spoken expenses, scored through the real
    /// DailyRichnessDerivationService (where the stamping rule lives).
    /// </summary>
    private static (ProductRepo Repo, Func<Task> Recompute) DayWithSpokenExpenses()
    {
        var log = DailyLog.Create(
            Guid.NewGuid(), new FarmId(ProductDay.TheFarm), ProductDay.PlotA, ProductDay.Cycle, new UserId(ProductDay.Speaker),
            Day, idempotencyKey: null, location: null, createdAtUtc: NoteAt);
        const string document = """
            {"schema":1,
             "activityExpenses":[
               {"id":"x1","reason":"tractor","totalAmount":1000,"sourceText":"tractor-चे ₹1000 झाले"},
               {"id":"x2","reason":"चहा पाणी","totalAmount":500,"sourceText":"चहा पाण्याला ₹500 गेले"}],
             "machinery":[{"id":"m1","type":"tractor","sourceText":"tractor-चे ₹1000 झाले"}]}
            """;

        var repo = new ProductRepo();
        repo.AddLog(log, document);
        var service = new DailyRichnessDerivationService(repo, new NoJobs(), new SeqIds(), new ClockAt(NoteAt));
        return (repo, () => service.RecomputeAsync(ProductDay.TheFarm, Day));
    }

    private static DailyRichnessAggregate Aggregate(string stampedWith)
    {
        var agg = DailyRichnessAggregate.Create(Guid.NewGuid(), ProductDay.TheFarm, Day, "Asia/Kolkata", NoteAt);
        agg.ApplyDerivation(
            0, 0, 0, DayClassification.UnaccountedDay,
            new ContributingFlags(false, false, false, false, false, false),
            false, false, 0, "[]", null, stampedWith, "{}");
        return agg;
    }

    private static double StoredCost(DailyRichnessAggregate row, string list)
    {
        using var doc = JsonDocument.Parse(row.ComponentsJson);
        return doc.RootElement.GetProperty(list).EnumerateArray()
            .Single(d => d.GetProperty("Name").GetString() == "COST")
            .GetProperty("Coverage").GetDouble();
    }
}
