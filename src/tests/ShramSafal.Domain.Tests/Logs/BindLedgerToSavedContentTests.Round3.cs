// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (lane L2 BIND round 3; review round 2 H1, H2, H3, M2, M3)
using System.Text.Json;
using AgriSync.SharedKernel.Contracts.Ids;
using FluentAssertions;
using Microsoft.Extensions.Logging.Abstractions;
using ShramSafal.Application.Contracts.Sync.Payloads;
using ShramSafal.Application.UseCases.Logs.Content;
using ShramSafal.Application.UseCases.Logs.CreateDailyLog;
using ShramSafal.Application.UseCases.Logs.ReviseLogContent;
using ShramSafal.Domain.Farms;
using ShramSafal.Domain.Logs;
using Xunit;

namespace ShramSafal.Domain.Tests.Logs;

public sealed partial class BindLedgerToSavedContentTests
{
    // ── H1 — a rest day said by voice is still a declared rest day ──────────────────────────────────

    private const string RestDayAnswer = """{"dayOutcome":"NO_WORK_PLANNED","summary":"आज सुट्टी"}""";

    [Fact]
    public async Task A_rest_day_job_whose_content_holds_no_work_is_a_declared_rest_day()
    {
        var repo = SeededRepo();
        const string saved = """{"schema":1,"fullTranscript":"आज सुट्टी घेतली"}""";
        (await CreateHandler(repo, RestDayAnswer).HandleAsync(CreateCommand(saved, AiJobGuid))).IsSuccess.Should().BeTrue();

        var signals = await ScoreSignalsAsync(repo, RestDayAnswer);

        signals.HasDeclaredNoWorkReason.Should().BeTrue();
        signals.NoWorkReasonCode.Should().Be("rest");
        signals.HasWork.Should().BeFalse();
        signals.HasDisturbance.Should().BeFalse();
    }

    [Fact]
    public async Task A_rest_day_job_whose_content_holds_a_spray_is_a_work_day_not_a_rest_day()
    {
        var repo = SeededRepo();
        const string saved = """{"schema":1,"inputs":[{"id":"in-1","productName":"Sulphur","method":"Spray"}]}""";
        (await CreateHandler(repo, RestDayAnswer).HandleAsync(CreateCommand(saved, AiJobGuid))).IsSuccess.Should().BeTrue();

        var signals = await ScoreSignalsAsync(repo, RestDayAnswer);

        signals.HasDeclaredNoWorkReason.Should().BeFalse();
        signals.NoWorkReasonCode.Should().BeNull();
        signals.HasWork.Should().BeTrue();
    }

    [Fact]
    public async Task Nothing_but_the_outcome_is_taken_from_the_job_of_a_record_with_content()
    {
        // The job says a rest day AND holds a tractor; the saved content holds neither work nor the tractor.
        const string answer = """{"dayOutcome":"NO_WORK_PLANNED","machinery":[{"type":"tractor","hoursUsed":2}]}""";
        var repo = SeededRepo();
        (await CreateHandler(repo, answer).HandleAsync(CreateCommand("""{"schema":1,"fullTranscript":"आज सुट्टी"}""", AiJobGuid))).IsSuccess.Should().BeTrue();

        var signals = await ScoreSignalsAsync(repo, answer);

        signals.HasDeclaredNoWorkReason.Should().BeTrue();
        signals.HasWork.Should().BeFalse("the job's tractor is not in his record");
    }

    // ── H2 — lane L1's machine rows ─────────────────────────────────────────────────────────────────

    [Theory]
    [InlineData("""{"id":"m","type":"sprayer","machineKind":"blower","implement":"blower","typeSaid":"ब्लोअर"}""", MachineType.Sprayer, "blower", "Machinery blower")]
    [InlineData("""{"id":"m","type":"tractor","machineKind":"rotavator","implement":"rotavator"}""", MachineType.Tractor, "rotavator", "Machinery rotavator")]
    [InlineData("""{"id":"m","implement":"पंप"}""", MachineType.Unknown, "पंप", "Machinery पंप")]
    [InlineData("""{"id":"m","type":"sprayer","machineKind":"Blower"}""", MachineType.Sprayer, "blower", "Machinery blower")]   // no implement: the kind is kept
    [InlineData("""{"id":"m","type":"tractor","machineKind":"other"}""", MachineType.Tractor, null, "Machinery tractor")]       // "other" names nothing
    [InlineData("""{"id":"m","type":"tractor"}""", MachineType.Tractor, null, "Machinery tractor")]
    public async Task The_ledger_and_the_task_line_carry_the_fuller_machine_word_of_lane_L1s_rows(
        string row, MachineType expectedType, string? expectedImplement, string expectedLine)
    {
        var repo = SeededRepo();
        var log = DailyLog.Create(LogGuid, new FarmId(FarmGuid), PlotGuid, CropCycleGuid, new UserId(Owner), WorkDay, null, null, Now);
        var content = $$"""{"schema":1,"machinery":[{{row}}]}""";

        await new LedgerDerivationService(repo).DeriveFromContentAsync(
            log, content, sourceJob: null, new Ids(), new FixedClock(Now), deriveLabour: false);
        using var doc = JsonDocument.Parse(content);
        var line = LogTaskProjection.Project(LogGuid, doc.RootElement).Single();

        repo.CapturedMachinery.Should().ContainSingle();
        repo.CapturedMachinery.Single().MachineType.Should().Be(expectedType);
        repo.CapturedMachinery.Single().Implement.Should().Be(expectedImplement);
        line.ActivityType.Should().Be(expectedLine);
    }

    // ── H3 — the repair step the sweep runs, and the failed mark of a create ────────────────────────

    [Fact]
    public async Task The_repair_step_repairs_a_failed_version_once_and_leaves_a_derived_one_alone()
    {
        var repo = SeededRepo();
        const string first = """{"schema":1,"inputs":[{"id":"in-1","productName":"सल्फर","sourceText":"आज फवारणी केली"}]}""";
        (await CreateHandler(repo, AiAnswer).HandleAsync(CreateCommand(first, AiJobGuid))).IsSuccess.Should().BeTrue();

        // A DERIVED version is left alone: nothing is written.
        var before = repo.CapturedOperations.Count;
        (await Repair(repo).RepairIfOwedAsync(LogGuid, SweepStamp, CancellationToken.None)).Should().Be(TypedLedgerRepair.NotOwed);
        repo.CapturedOperations.Should().HaveCount(before);
        Marks(repo, TypedLedgerMark.DerivedAction).Should().Equal(1);

        // A FAILED version is repaired.
        const string revised = """{"schema":1,"inputs":[{"id":"in-1","productName":"मॅन्कोझेब","sourceText":"आज फवारणी केली"}]}""";
        (await ReviseHandler(repo, new ThrowingDerivation()).HandleAsync(new ReviseLogContentCommand(
            LogGuid, BaseVersion: 1, ContentJson: revised, Reason: null, ActorUserId: Owner))).IsSuccess.Should().BeTrue();
        CurrentProducts(repo).Should().Equal("सल्फर");
        Marks(repo, TypedLedgerMark.FailedAction).Should().Equal(2);

        (await Repair(repo).RepairIfOwedAsync(LogGuid, SweepStamp, CancellationToken.None)).Should().Be(TypedLedgerRepair.Repaired);
        CurrentProducts(repo).Should().Equal("मॅन्कोझेब");
        Marks(repo, TypedLedgerMark.DerivedAction).Should().Equal(1, 2);

        // Idempotent: the next pass finds it derived and writes nothing.
        var after = repo.CapturedOperations.Count;
        (await Repair(repo).RepairIfOwedAsync(LogGuid, SweepStamp, CancellationToken.None)).Should().Be(TypedLedgerRepair.NotOwed);
        repo.CapturedOperations.Should().HaveCount(after);
        Marks(repo, TypedLedgerMark.DerivedAction).Should().Equal(1, 2);
    }

    [Fact]
    public async Task The_repair_step_is_bounded_it_stops_after_three_failures_and_never_touches_an_older_phones_record()
    {
        var repo = SeededRepo();
        const string first = """{"schema":1,"inputs":[{"id":"in-1","productName":"सल्फर"}]}""";
        (await CreateHandler(repo, AiAnswer).HandleAsync(CreateCommand(first, AiJobGuid))).IsSuccess.Should().BeTrue();
        const string revised = """{"schema":1,"inputs":[{"id":"in-1","productName":"मॅन्कोझेब"}]}""";
        (await ReviseHandler(repo, new ThrowingDerivation()).HandleAsync(new ReviseLogContentCommand(
            LogGuid, BaseVersion: 1, ContentJson: revised, Reason: null, ActorUserId: Owner))).IsSuccess.Should().BeTrue();

        var failing = new TypedLedgerRederivation(repo, new ThrowingDerivation(), new Ids(), new FixedClock(Now), NullLogger.Instance);
        (await failing.RepairIfOwedAsync(LogGuid, SweepStamp, CancellationToken.None)).Should().Be(TypedLedgerRepair.Failed);
        (await failing.RepairIfOwedAsync(LogGuid, SweepStamp, CancellationToken.None)).Should().Be(TypedLedgerRepair.Failed);
        Marks(repo, TypedLedgerMark.FailedAction).Should().Equal(2, 2, 2);
        (await failing.RepairIfOwedAsync(LogGuid, SweepStamp, CancellationToken.None)).Should().Be(TypedLedgerRepair.GaveUp);
        Marks(repo, TypedLedgerMark.FailedAction).Should().HaveCount(3, "a version that failed three times is no longer retried");

        (await Repair(repo).RepairIfOwedAsync(Guid.NewGuid(), SweepStamp, CancellationToken.None)).Should().Be(TypedLedgerRepair.NotFound);

        var oldPhone = SeededRepo();
        (await CreateHandler(oldPhone, AiAnswer).HandleAsync(CreateCommand(contentJson: null, AiJobGuid))).IsSuccess.Should().BeTrue();
        (await Repair(oldPhone).RepairIfOwedAsync(LogGuid, SweepStamp, CancellationToken.None)).Should().Be(TypedLedgerRepair.NotEligible);
    }

    [Fact]
    public async Task A_create_whose_side_car_fails_leaves_a_failed_mark_and_the_repair_step_derives_its_rows()
    {
        var repo = SeededRepo();
        repo.OnAddFarmOperation = () => throw new InvalidOperationException("simulated derivation failure");

        var created = await CreateHandler(repo, AiAnswer).HandleAsync(CreateCommand(SavedContent, AiJobGuid));

        created.IsSuccess.Should().BeTrue("the record and its content are saved whatever the side-car does");
        repo.CapturedOperations.Should().BeEmpty();
        Marks(repo, TypedLedgerMark.FailedAction).Should().Equal(1);
        Marks(repo, TypedLedgerMark.DerivedAction).Should().BeEmpty();

        repo.OnAddFarmOperation = null;
        (await Repair(repo).RepairIfOwedAsync(LogGuid, SweepStamp, CancellationToken.None)).Should().Be(TypedLedgerRepair.Repaired);
        CurrentProducts(repo).Should().Equal("Sulphur");
        Marks(repo, TypedLedgerMark.DerivedAction).Should().Equal(1);
    }

    [Fact]
    public async Task A_create_with_no_stored_content_whose_side_car_fails_gets_no_mark_there_is_nothing_to_re_derive_from()
    {
        var repo = SeededRepo();
        repo.OnAddFarmOperation = () => throw new InvalidOperationException("simulated derivation failure");

        (await CreateHandler(repo, AiAnswer).HandleAsync(CreateCommand(contentJson: null, AiJobGuid))).IsSuccess.Should().BeTrue();

        repo.AuditEvents.Should().NotContain(a => a.Action == TypedLedgerMark.FailedAction || a.Action == TypedLedgerMark.DerivedAction);
    }

    // ── M2 — a typed day (its draft stored as content) is marked derived, and its shape re-derives ──

    [Fact]
    public async Task A_typed_day_is_marked_derived_at_create_so_no_change_and_no_sweep_re_derives_it()
    {
        var repo = SeededRepo();

        (await CreateHandler(repo, AiAnswer).HandleAsync(TypedDayCommand())).IsSuccess.Should().BeTrue();

        (await repo.GetCurrentDailyLogContentAsync(LogGuid))!.Origin.Should().Be(DailyLogContent.OriginManualDraft);
        Marks(repo, TypedLedgerMark.DerivedAction).Should().Equal(1);
        repo.CapturedOperations.Should().ContainSingle();
        repo.CapturedInputItems.Select(i => (i.ProductName, i.DoseAmount, i.DoseUnit)).Should().Equal(("MKP", 4m, "kg"), ("Boron", 1m, "kg"));

        (await Repair(repo).RepairIfOwedAsync(LogGuid, SweepStamp, CancellationToken.None)).Should().Be(TypedLedgerRepair.NotOwed);
        repo.CapturedOperations.Should().ContainSingle("nothing was re-derived");
    }

    [Fact]
    public async Task Revising_a_typed_day_re_derives_its_draft_shaped_content_dose_and_mix_included()
    {
        var repo = SeededRepo();
        (await CreateHandler(repo, AiAnswer).HandleAsync(TypedDayCommand())).IsSuccess.Should().BeTrue();

        // The same record, as the phone holds it (the draft's own arrays), with the first dose changed from 4 to 6 kg.
        const string revised = """
        {"schema":1,
         "inputs":[{"id":"in-0","type":"fertilizer","method":"Drip","computedWaterVolume":400,
                    "mix":[{"id":"m0","productName":"MKP","npkGrade":"0:52:34","dose":6,"unit":"kg"},
                           {"id":"m1","productName":"Boron","dose":1,"unit":"kg"}]}],
         "irrigation":[{"id":"irr-0","method":"drip","source":"borewell","durationHours":2.5}]}
        """;
        (await ReviseHandler(repo).HandleAsync(new ReviseLogContentCommand(
            LogGuid, BaseVersion: 1, ContentJson: revised, Reason: null, ActorUserId: Owner))).IsSuccess.Should().BeTrue();

        var current = repo.CapturedOperations.Where(o => o.IsCurrentVersion).ToList();
        current.Should().ContainSingle("one tank mix is one operation, before and after");
        repo.CapturedOperations.Should().HaveCount(2);
        repo.CapturedOperations.Single(o => !o.IsCurrentVersion).SupersededByOperationId.Should().Be(current[0].Id,
            "the typed row has no sourceText, so its identity (input#0 of this record) recomputes and it is superseded by its successor");
        var items = repo.CapturedInputItems.Where(i => i.OperationId == current[0].Id).OrderBy(i => i.Ordinal).ToList();
        items.Select(i => (i.ProductName, i.DoseAmount, i.DoseUnit)).Should().Equal(("MKP", 6m, "kg"), ("Boron", 1m, "kg"));
        items.Select(i => i.Method).Should().Equal("Drip", "Drip");
        items.Select(i => i.CarrierWaterLitres).Should().Equal(400m, 400m);
        items[0].NpkGrade.Should().Be("0:52:34");
        Marks(repo, TypedLedgerMark.DerivedAction).Should().Equal(1, 2);
    }

    // ── M3 — a 1.0.17 typed day scores what it always scored ────────────────────────────────────────

    [Fact]
    public async Task A_1_0_17_typed_day_scores_exactly_what_it_scored_before_its_draft_was_also_kept_as_content()
    {
        // Its current content is still the draft the older phone sent (origin manual_draft), so the scorer takes the path it
        // always took for this record: no parse job, its typed rows, its notes, its lines. The numbers below are that path's.
        var repo = SeededRepo();
        (await CreateHandler(repo, AiAnswer).HandleAsync(TypedDayCommand())).IsSuccess.Should().BeTrue();
        (await repo.GetCurrentDailyLogContentAsync(LogGuid))!.Origin.Should().Be(DailyLogContent.OriginManualDraft);

        var score = await DayScoreAsync(repo, AiAnswer);

        score.Scores.ExecutionScore.Should().Be(24);
        score.Scores.InsightScore.Should().Be(65);
        score.Scores.LearningScore.Should().BeNull();
        Roster(score.Input.Execution).Should().Equal("WHAT:1:0", "COST:1:0", "DOSE:0:0", "CARRIER:1:1");
        Roster(score.Input.Insight).Should().Equal("WEATHER:1:0", "OBS_FACET:1:1");
        score.Input.Learning.Should().BeEmpty();
        score.Signals.HasWork.Should().BeTrue();
        score.Signals.HasMeaningfulObservation.Should().BeTrue();
        score.Signals.HasStructuredObservation.Should().BeTrue();
        score.Signals.HasDisturbance.Should().BeFalse();
        score.Signals.HasDeclaredNoWorkReason.Should().BeFalse();
    }

    // ── helpers ─────────────────────────────────────────────────────────────────────────────────────

    /// <summary>A scored roster as text: <c>NAME:applicable:coverage</c>.</summary>
    private static List<string> Roster(IReadOnlyList<ShramSafal.Domain.Dfes.ScoredDimension> dimensions) =>
        dimensions.Select(d => $"{d.Name}:{(d.Applicable ? 1 : 0)}:{d.Coverage.ToString("0.###", System.Globalization.CultureInfo.InvariantCulture)}").ToList();

    private static readonly TypedLedgerStamp SweepStamp = new(
        Guid.Parse("ffffffff-ffff-ffff-ffff-ffffffffffff"), "system", "typed-ledger-repair:test", "test", "worker", "sha256:worker");

    private static TypedLedgerRederivation Repair(InMemoryShramSafalRepository repo) =>
        new(repo, new LedgerDerivationService(repo), new Ids(), new FixedClock(Now.AddHours(2)), NullLogger.Instance);

    /// <summary>A 1.0.17 typed day: a manual draft, no content document of its own, no parse job.</summary>
    private static CreateDailyLogCommand TypedDayCommand() =>
        CreateCommand(contentJson: null, sourceAiJobId: null) with
        {
            ClientAppVersion = "1.0.17",
            ManualDraft = new ManualDraftItem(
                Inputs: Rows("""
                [{"id":"in-0","type":"fertilizer","method":"Drip","computedWaterVolume":400,
                  "mix":[{"id":"m0","productName":"MKP","npkGrade":"0:52:34","dose":4,"unit":"kg"},
                         {"id":"m1","productName":"Boron","dose":1,"unit":"kg"}]}]
                """),
                Irrigation: Rows("""[{"id":"irr-0","method":"drip","source":"borewell","durationHours":2.5}]"""),
                Machinery: Rows("""[{"id":"mc-0","type":"sprayer","ownership":"owned","hoursUsed":3}]"""),
                Observations: Rows("""[{"id":"ob-0","textRaw":"खोडांवरती काळा डाग दिसतोय","noteType":"issue"}]""")),
        };

    private static IReadOnlyList<object> Rows(string jsonArray)
    {
        using var doc = JsonDocument.Parse(jsonArray);
        return doc.RootElement.EnumerateArray().Select(e => (object)e.Clone()).ToList();
    }
}
