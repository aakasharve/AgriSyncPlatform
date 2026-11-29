// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (lane L2 BIND round 2; review-round1 B2, H1, H2, H3, M1, M2, M3, M4, M5, M7; CTO ruling 8)
using System.Text.Json;
using AgriSync.BuildingBlocks.Abstractions;
using AgriSync.SharedKernel.Contracts.Ids;
using FluentAssertions;
using Microsoft.Extensions.Logging;
using ShramSafal.Application.UseCases.Logs.Content;
using ShramSafal.Application.UseCases.Logs.CreateDailyLog;
using ShramSafal.Application.UseCases.Logs.ReviseLogContent;
using ShramSafal.Domain.Logs;
using Xunit;

namespace ShramSafal.Domain.Tests.Logs;

public sealed partial class BindLedgerToSavedContentTests
{
    // ── B2 — the day score reads the saved content, never the raw AI answer ─────────────────────────

    [Fact]
    public async Task The_day_score_of_a_record_with_content_is_the_same_whatever_the_AI_job_said_and_a_removed_row_scores_nothing()
    {
        // He SAVED the sulphur spray and the note; the AI answer also held another crop's urea and a tractor he removed.
        var withNoisyJob = SeededRepo();
        (await CreateHandler(withNoisyJob, AiAnswer).HandleAsync(CreateCommand(SavedContent, AiJobGuid))).IsSuccess.Should().BeTrue();
        var withNoJob = SeededRepo();
        (await CreateHandler(withNoJob, AiAnswer).HandleAsync(CreateCommand(SavedContent, sourceAiJobId: null))).IsSuccess.Should().BeTrue();
        // The control: a record with NO content (an older phone) is still scored from the job, tractor and all.
        var oldPhone = SeededRepo();
        (await CreateHandler(oldPhone, AiAnswer).HandleAsync(CreateCommand(contentJson: null, AiJobGuid))).IsSuccess.Should().BeTrue();

        // ABSOLUTE (round 3, review M4): the record with content, whatever its job says.
        foreach (var repo in new[] { withNoisyJob, withNoJob })
        {
            var score = await DayScoreAsync(repo, AiAnswer);
            score.Scores.ExecutionScore.Should().Be(48);
            score.Scores.InsightScore.Should().Be(65);
            score.Scores.LearningScore.Should().BeNull();
            Roster(score.Input.Execution).Should().Equal("WHAT:1:1", "COST:1:0", "DOSE:1:0.5", "CARRIER:1:0");
            Roster(score.Input.Insight).Should().Equal("WEATHER:1:0", "OBS_FACET:1:1");
            score.Signals.HasWork.Should().BeTrue();
            score.Signals.HasMeaningfulObservation.Should().BeTrue();
            score.Signals.HasDisturbance.Should().BeFalse();
            score.Signals.HasDeclaredNoWorkReason.Should().BeFalse();
        }

        (await ScoreAsync(withNoisyJob, AiAnswer)).Should().Be(await ScoreAsync(withNoJob, AiAnswer),
            "the parse job is not read for a record that has stored content");

        // ABSOLUTE: an older phone's record of the same talk is still scored from its job, as it always was.
        var oldPhoneScore = await DayScoreAsync(oldPhone, AiAnswer);
        oldPhoneScore.Scores.ExecutionScore.Should().Be(16);
        oldPhoneScore.Scores.InsightScore.Should().Be(65);
        Roster(oldPhoneScore.Input.Execution).Should().Equal("WHAT:1:0", "COST:1:0", "DOSE:1:0.5", "CARRIER:1:0");
    }

    [Fact]
    public async Task After_a_correction_the_day_scores_one_spray_and_a_removed_watering_machine_and_disturbance_score_nothing()
    {
        const string first = """
        {"schema":1,
         "inputs":[{"id":"in-1","productName":"सल्फर","method":"Spray","sourceText":"आज फवारणी केली"}],
         "irrigation":[{"id":"w-1","method":"drip","durationHours":2}],
         "machinery":[{"id":"m-1","type":"tractor","hoursUsed":3}],
         "disturbance":{"reason":"पाऊस आला","scope":"PARTIAL"}}
        """;
        const string corrected = """{"schema":1,"inputs":[{"id":"in-1","productName":"मॅन्कोझेब","method":"Spray","sourceText":"आज फवारणी केली"}]}""";

        var revised = SeededRepo();
        (await CreateHandler(revised, AiAnswer).HandleAsync(CreateCommand(first, AiJobGuid))).IsSuccess.Should().BeTrue();
        var before = await ScoreSignalsAsync(revised, AiAnswer);
        (await ReviseHandler(revised).HandleAsync(new ReviseLogContentCommand(
            LogGuid, BaseVersion: 1, ContentJson: corrected, Reason: null, ActorUserId: Owner))).IsSuccess.Should().BeTrue();

        // The typed water, machine and disturbance rows are STILL there (their tables have no version chain) ...
        revised.CapturedIrrigations.Should().ContainSingle();
        revised.CapturedMachinery.Should().ContainSingle();
        revised.CapturedDisturbances.Should().ContainSingle();

        // ... and the day score does not read them: it is exactly the score of a record that never held them.
        var neverHeld = SeededRepo();
        (await CreateHandler(neverHeld, AiAnswer).HandleAsync(CreateCommand(corrected, AiJobGuid))).IsSuccess.Should().BeTrue();

        // ABSOLUTE (round 3, review M4). Before the correction: the disturbance and the watering count.
        before.HasDisturbance.Should().BeTrue();
        before.ExecutionScore.Should().Be(48);
        before.InsightScore.Should().Be(100);

        // After it: one spray, no disturbance, no watering, no machine; the same for a record that never held them.
        foreach (var repo in new[] { revised, neverHeld })
        {
            var score = await DayScoreAsync(repo, AiAnswer);
            score.Signals.HasDisturbance.Should().BeFalse("he corrected the disturbance away");
            score.Signals.HasWork.Should().BeTrue();
            score.Signals.HasDeclaredNoWorkReason.Should().BeFalse();
            score.Scores.ExecutionScore.Should().Be(48);
            score.Scores.InsightScore.Should().Be(0);
            score.Scores.LearningScore.Should().BeNull();
            Roster(score.Input.Execution).Should().Equal("WHAT:1:1", "COST:1:0", "DOSE:1:0.5", "CARRIER:1:0");
            Roster(score.Input.Insight).Should().Equal("WEATHER:1:0");
        }

        (await ScoreAsync(revised, AiAnswer)).Should().Be(await ScoreAsync(neverHeld, AiAnswer));

        var log = (await revised.GetDailyLogByIdAsync(LogGuid))!;
        using var dayRoot = JsonDocument.Parse(PersistedDayRootBuilder.Build(log, [], [], [], [])!);
        dayRoot.RootElement.GetProperty("cropActivities").EnumerateArray()
            .Select(a => a.GetProperty("title").GetString()).Should().Equal("Spray मॅन्कोझेब");
    }

    // ── H1 — every family a revision had to leave is named ──────────────────────────────────────────

    [Fact]
    public async Task A_revision_names_every_typed_family_it_had_to_leave_as_first_derived()
    {
        var repo = SeededRepo();
        var log = DailyLog.Create(LogGuid, new FarmId(FarmGuid), PlotGuid, CropCycleGuid, new UserId(Owner), WorkDay, null, null, Now);
        repo.AddLog(log);
        var service = new LedgerDerivationService(repo);
        const string first = """
        {"schema":1,"irrigation":[{"id":"w-1","durationHours":2}],"machinery":[{"id":"m-1","type":"tractor"}],
         "observations":[{"id":"o-1","textRaw":"पानांवर डाग"}],"disturbance":{"reason":"पाऊस आला"}}
        """;
        await service.DeriveFromContentAsync(log, first, sourceJob: null, new Ids(), new FixedClock(Now), deriveLabour: false);

        var outcome = await service.DeriveFromContentAsync(
            log, """{"schema":1}""", sourceJob: null, new Ids(), new FixedClock(Now), deriveLabour: false, revision: true);

        outcome.LeftAsFirstDerived.Should().BeEquivalentTo("irrigation", "machinery", "observations", "disturbance");
        repo.CapturedIrrigations.Should().ContainSingle();
        repo.CapturedMachinery.Should().ContainSingle();
        repo.CapturedObservations.Should().ContainSingle();
        repo.CapturedDisturbances.Should().ContainSingle();
    }

    // ── H3 — a failed re-derivation is marked and the same document arriving again repairs it ───────

    [Fact]
    public async Task A_failed_re_derivation_is_marked_owed_and_the_same_document_arriving_again_re_runs_it_once()
    {
        var repo = SeededRepo();
        const string first = """{"schema":1,"inputs":[{"id":"in-1","productName":"सल्फर","sourceText":"आज फवारणी केली"}]}""";
        (await CreateHandler(repo, AiAnswer).HandleAsync(CreateCommand(first, AiJobGuid))).IsSuccess.Should().BeTrue();
        Marks(repo, TypedLedgerMark.DerivedAction).Should().Equal(1);

        const string revised = """{"schema":1,"inputs":[{"id":"in-1","productName":"मॅन्कोझेब","sourceText":"आज फवारणी केली"}]}""";
        var command = new ReviseLogContentCommand(LogGuid, BaseVersion: 1, ContentJson: revised, Reason: null, ActorUserId: Owner);
        (await ReviseHandler(repo, new ThrowingDerivation()).HandleAsync(command)).IsSuccess.Should().BeTrue();

        // The correction is saved; the typed rows still say सल्फर; the version is marked failed and carries no derived mark.
        var log = (await repo.GetDailyLogByIdAsync(LogGuid))!;
        log.ContentVersion.Should().Be(2);
        CurrentProducts(repo).Should().Equal("सल्फर");
        Marks(repo, TypedLedgerMark.FailedAction).Should().Equal(2);
        Marks(repo, TypedLedgerMark.DerivedAction).Should().Equal(1);
        TypedLedgerMark.IsOwed(log, repo.AuditEvents).Should().BeTrue();

        // The SAME document arrives again (a resend, or a no-change save): nothing new is stored, the owed rows are derived.
        (await ReviseHandler(repo).HandleAsync(command with { BaseVersion = 2 })).IsSuccess.Should().BeTrue();
        log.ContentVersion.Should().Be(2);
        repo.ContentVersions.Should().HaveCount(2);
        CurrentProducts(repo).Should().Equal("मॅन्कोझेब");
        Marks(repo, TypedLedgerMark.DerivedAction).Should().Equal(1, 2);
        TypedLedgerMark.IsOwed(log, repo.AuditEvents).Should().BeFalse();

        // And once only: a third arrival finds the mark and writes nothing.
        var operations = repo.CapturedOperations.Count;
        (await ReviseHandler(repo).HandleAsync(command with { BaseVersion = 2 })).IsSuccess.Should().BeTrue();
        repo.CapturedOperations.Should().HaveCount(operations);
        Marks(repo, TypedLedgerMark.DerivedAction).Should().Equal(1, 2);
    }

    // ── M1 — the phone's own rows in the notes bucket are not his notes ─────────────────────────────

    [Fact]
    public async Task A_mirrored_reminder_and_the_No_text_placeholder_are_not_derived_as_notes_and_earn_the_day_nothing()
    {
        const string withPhoneRows = """
        {"schema":1,
         "observations":[
           {"id":"o-1","textRaw":"पानांवर डाग","noteType":"observation"},
           {"id":"o-2","textRaw":"उद्या सल्फर फवारायचं","noteType":"reminder","aiConfidence":100},
           {"id":"o-3","textRaw":"No text","noteType":"observation"}]}
        """;
        const string hisNoteOnly = """{"schema":1,"observations":[{"id":"o-1","textRaw":"पानांवर डाग","noteType":"observation"}]}""";

        var repo = SeededRepo();
        (await CreateHandler(repo, AiAnswer).HandleAsync(CreateCommand(withPhoneRows, AiJobGuid))).IsSuccess.Should().BeTrue();
        var plain = SeededRepo();
        (await CreateHandler(plain, AiAnswer).HandleAsync(CreateCommand(hisNoteOnly, AiJobGuid))).IsSuccess.Should().BeTrue();

        repo.CapturedObservations.Select(o => o.TextRaw).Should().Equal("पानांवर डाग");
        // The rows stay in the stored document exactly as the phone sent them.
        (await repo.GetCurrentDailyLogContentAsync(LogGuid))!.DocumentJson.Should().Contain("No text").And.Contain("reminder");

        // The score reads the same notes: task lines aside (a reminder keeps its "Reminder" line), the two days read alike.
        (await ScoreSignalsAsync(repo, AiAnswer)).HasMeaningfulObservation
            .Should().Be((await ScoreSignalsAsync(plain, AiAnswer)).HasMeaningfulObservation);
    }

    [Fact]
    public async Task A_parse_jobs_own_reminder_note_is_still_derived_for_a_phone_that_sends_no_content()
    {
        // P11: the 1.0.17 path is not narrowed by the content-only rule above.
        const string answer = """{"observations":[{"textRaw":"उद्या फवारणी","noteType":"reminder"},{"textRaw":"पानांवर डाग"}]}""";
        var repo = SeededRepo();

        (await CreateHandler(repo, answer).HandleAsync(CreateCommand(contentJson: null, AiJobGuid))).IsSuccess.Should().BeTrue();

        repo.CapturedObservations.Select(o => o.TextRaw).Should().Equal("उद्या फवारणी", "पानांवर डाग");
    }

    // ── M2 — labour: which case applies ─────────────────────────────────────────────────────────────

    [Fact]
    public async Task Labour_the_saved_record_does_not_hold_is_not_re_made_from_the_job_and_an_old_phone_still_derives_it()
    {
        // The phone builds labour[] from EVERY labour row of the saved record (buildLabourPayloads maps log.labour one to one
        // and drops none). So "content sent, no labour[]" means exactly: the record he saved holds no labour (he removed it on
        // the check screen). Re-making it from the raw parse is the defect the audit named (D3). An older phone sends neither,
        // and its parse's labour is still derived (unchanged).
        const string answerWithLabour = """{"labour":[{"count":3,"maleCount":3,"wagePerPerson":400}],"inputs":[{"productName":"Sulphur"}]}""";
        const string savedWithoutLabour = """{"schema":1,"inputs":[{"id":"in-1","productName":"Sulphur"}]}""";

        var newPhone = SeededRepo();
        (await CreateHandler(newPhone, answerWithLabour).HandleAsync(CreateCommand(savedWithoutLabour, AiJobGuid))).IsSuccess.Should().BeTrue();
        newPhone.CapturedLabour.Should().BeEmpty("the saved record holds no labour");
        newPhone.CapturedInputItems.Should().ContainSingle();

        var oldPhone = SeededRepo();
        (await CreateHandler(oldPhone, answerWithLabour).HandleAsync(CreateCommand(contentJson: null, AiJobGuid))).IsSuccess.Should().BeTrue();
        oldPhone.CapturedLabour.Should().ContainSingle();
        oldPhone.CapturedLabour.Single().WorkerCount.Should().Be(3);
        oldPhone.CapturedLabour.Single().WagePerPerson.Should().Be(400m);
    }

    // ── M3 — a newer phone that sent no content is visible on the server ────────────────────────────

    [Theory]
    [InlineData("1.0.18", LogLevel.Warning)]
    [InlineData("1.1.0-test", LogLevel.Warning)]
    [InlineData("1.0.17", LogLevel.Information)]
    [InlineData("unknown", LogLevel.Information)]
    public async Task A_create_that_derives_from_the_job_because_no_content_came_says_so_and_warns_for_an_app_that_sends_content(
        string appVersion, LogLevel expected)
    {
        var repo = SeededRepo();
        var logger = new ListLogger<CreateDailyLogHandler>();

        var result = await CreateHandler(repo, AiAnswer, logger)
            .HandleAsync(CreateCommand(contentJson: null, AiJobGuid) with { ClientAppVersion = appVersion });

        result.IsSuccess.Should().BeTrue();
        var said = logger.Entries.Where(e => e.Message.Contains("no content document stored")).ToList();
        said.Should().ContainSingle();
        said[0].Level.Should().Be(expected);
        said[0].Message.Should().Contain(appVersion);
    }

    [Fact]
    public async Task A_create_that_stored_its_content_does_not_say_it_derived_from_the_job()
    {
        var repo = SeededRepo();
        var logger = new ListLogger<CreateDailyLogHandler>();

        (await CreateHandler(repo, AiAnswer, logger).HandleAsync(CreateCommand(SavedContent, AiJobGuid))).IsSuccess.Should().BeTrue();

        logger.Entries.Should().NotContain(e => e.Message.Contains("no content document stored"));
    }

    // ── M4 — every edit of a record made without a document, not only the first ─────────────────────

    [Fact]
    public async Task The_second_edit_of_a_record_an_older_phone_made_does_not_replace_its_typed_rows_either()
    {
        var repo = SeededRepo();
        (await CreateHandler(repo, AiAnswer).HandleAsync(CreateCommand(contentJson: null, AiJobGuid))).IsSuccess.Should().BeTrue();
        repo.CapturedOperations.Should().HaveCount(2);

        const string rebuilt = """{"schema":1,"inputs":[{"id":"x-1","productName":"Sulphur"}]}""";
        (await ReviseHandler(repo).HandleAsync(new ReviseLogContentCommand(
            LogGuid, BaseVersion: 1, ContentJson: rebuilt, Reason: null, ActorUserId: Owner))).IsSuccess.Should().BeTrue();
        const string editedAgain = """{"schema":1,"inputs":[{"id":"x-1","productName":"Sulphur","quantity":2,"unit":"kg"}]}""";
        (await ReviseHandler(repo).HandleAsync(new ReviseLogContentCommand(
            LogGuid, BaseVersion: 2, ContentJson: editedAgain, Reason: null, ActorUserId: Owner))).IsSuccess.Should().BeTrue();

        (await repo.GetDailyLogByIdAsync(LogGuid))!.ContentVersion.Should().Be(3);
        repo.CapturedOperations.Should().HaveCount(2, "its rows came from the parse; both documents are rebuilds from task lines");
        repo.CapturedOperations.Should().OnlyContain(o => o.IsCurrentVersion);
        repo.CapturedInputItems.Select(i => i.ProductName).Should().Equal("Sulphur", "Urea");
    }

    // ── M5 — the phone's machinery wording and the server's are one line ────────────────────────────

    [Theory]
    [InlineData("Machinery Tractor", "Machinery tractor", true)]
    [InlineData("Machinery undefined", "Machinery unknown", true)]
    [InlineData("Machinery  SPRAYER", "Machinery sprayer", true)]
    [InlineData("Machinery tractor", "Machinery sprayer", false)]
    [InlineData("Spray Sulphur", "Spray sulphur", false)] // only machinery lines are read loosely
    [InlineData("Irrigation", "Irrigation", true)]
    public void Two_lines_are_the_same_line_when_they_say_the_same_machine(string phone, string server, bool same)
    {
        LogTaskProjection.SameLine(phone, "Hours: 4", server, "Hours: 4").Should().Be(same);
        LogTaskProjection.SameLine(phone, "Hours: 4", server, "Hours: 5").Should().BeFalse("the notes must agree as well");
    }

    [Fact]
    public void A_record_an_older_phone_made_gets_no_second_machinery_line_on_its_first_revision_and_its_own_line_can_be_superseded()
    {
        var log = DailyLog.Create(LogGuid, new FarmId(FarmGuid), PlotGuid, CropCycleGuid, new UserId(Owner), WorkDay, null, null, Now);
        // The older phone's own lines: its wording, its own random ids.
        var tractor = log.AddTask(Guid.NewGuid(), "Machinery Tractor", "Hours: 4", Now);
        var nameless = log.AddTask(Guid.NewGuid(), "Machinery undefined", null, Now);
        const string asThePhoneHoldsIt = """{"schema":1,"machinery":[{"id":"k-1","type":"Tractor","hoursUsed":4},{"id":"k-2","ownership":"owned"}]}""";
        using var doc = JsonDocument.Parse(asThePhoneHoldsIt);

        TaskLines.Unlined(LogTaskProjection.Project(LogGuid, doc.RootElement), log.Tasks, TaskLines.NewSince(null))
            .Should().BeEmpty("each item IS one of the phone's lines; a server line would be a second one");

        // He then removes the nameless machine: the phone's own line for it is superseded, the tractor's stays live.
        const string withoutIt = """{"schema":1,"machinery":[{"id":"k-1","type":"Tractor","hoursUsed":4}]}""";
        TaskLineSupersession.SupersededLineIds(LogGuid, log.Tasks, [asThePhoneHoldsIt, withoutIt]).Should().Equal(nameless.Id);
        TaskLineSupersession.SupersededLineIds(LogGuid, log.Tasks, [asThePhoneHoldsIt, withoutIt]).Should().NotContain(tractor.Id);
    }

    // ── M7 — what changed on the no-content (job) path, pinned ──────────────────────────────────────

    [Fact]
    public async Task On_the_job_path_a_row_tagged_planned_only_is_not_derived_and_two_rows_quoting_one_sentence_are_two_operations()
    {
        const string answer = """
        {"inputs":[
           {"productName":"A","sourceText":"अ आणि ब टाकलं"},
           {"productName":"B","sourceText":"अ आणि ब टाकलं"},
           {"productName":"C","plannedOnly":true,"sourceText":"उद्या क टाकायचं"}],
         "irrigation":[{"method":"drip","durationHours":2},{"method":"flood","plannedOnly":true}],
         "machinery":[{"type":"tractor","hoursUsed":1},{"type":"drone","plannedOnly":true}]}
        """;
        var repo = SeededRepo();

        (await CreateHandler(repo, answer).HandleAsync(CreateCommand(contentJson: null, AiJobGuid))).IsSuccess.Should().BeTrue();

        repo.CapturedOperations.Should().HaveCount(2);
        repo.CapturedOperations.Should().OnlyContain(o => o.IsCurrentVersion);
        repo.CapturedOperations.Select(o => o.DerivedEventKey.Value).Distinct().Should().HaveCount(2);
        repo.CapturedInputItems.Select(i => i.ProductName).Should().Equal("A", "B");
        repo.CapturedIrrigations.Select(i => i.Method).Should().Equal("drip");
        repo.CapturedMachinery.Select(m => m.MachineType).Should().Equal(ShramSafal.Domain.Farms.MachineType.Tractor);
    }

    // ── CTO ruling 8 — one tank's size and a tank count are never the operation's water ─────────────

    [Theory]
    [InlineData("""{"tankVolume":200,"tankUnit":"L","tankCount":2}""", null)]                                  // lane L1's shape: no total said
    [InlineData("""{"tankVolume":200,"tankUnit":"L","tankCount":2,"computedWaterVolume":400}""", null)]        // a phone's own 200 x 2 is not read either
    [InlineData("""{"carrierVolume":200,"carrierUnit":"L","carrierVolumeBasis":"perTank","tankCount":2}""", null)] // the earlier draft of the contract
    [InlineData("""{"carrierVolume":400,"carrierUnit":"L","tankVolume":200,"tankUnit":"L","tankCount":2}""", 400)] // a TOTAL he said is read as said
    [InlineData("""{"carrierVolume":400,"carrierUnit":"L"}""", 400)]
    public async Task One_tanks_size_and_a_count_leave_the_water_NULL_and_only_a_total_he_said_is_read(string waterFields, int? litres)
    {
        var repo = SeededRepo();
        var log = DailyLog.Create(LogGuid, new FarmId(FarmGuid), PlotGuid, CropCycleGuid, new UserId(Owner), WorkDay, null, null, Now);
        var content = $$"""{"schema":1,"inputs":[{"id":"in-1","productName":"Sulphur","method":"Spray",{{waterFields[1..^1]}}}]}""";

        await new LedgerDerivationService(repo).DeriveFromContentAsync(
            log, content, sourceJob: null, new Ids(), new FixedClock(Now), deriveLabour: false);

        repo.CapturedInputItems.Should().ContainSingle();
        repo.CapturedInputItems.Single().CarrierWaterLitres.Should().Be(litres is { } l ? (decimal)l : null);
    }

    // ── helpers ─────────────────────────────────────────────────────────────────────────────────────

    private static CreateDailyLogHandler CreateHandler(
        InMemoryShramSafalRepository repo, string aiAnswer, ILogger<CreateDailyLogHandler> logger) => new(
        repo,
        new Ids(),
        new FixedClock(Now),
        new AllowAll(),
        new NoAnalytics(),
        new OneJob(VoiceJob(aiAnswer)),
        logger,
        new LedgerDerivationService(repo),
        new Common.NullDailyRichnessDerivationService(),
        dbContext: null);

    /// <summary>The whole day score of the one record on <see cref="WorkDay"/>, as text, so two scores can be compared exactly.</summary>
    private static async Task<string> ScoreAsync(InMemoryShramSafalRepository repo, string aiAnswer)
    {
        var score = await DayScoreAsync(repo, aiAnswer);
        return JsonSerializer.Serialize(new { score.Input, score.Signals, score.Scores });
    }

    private static async Task<ShramSafal.Domain.Dfes.ClassifierSignals> ScoreSignalsAsync(InMemoryShramSafalRepository repo, string aiAnswer) =>
        (await DayScoreAsync(repo, aiAnswer)).Signals;

    private static async Task<DayScore> DayScoreAsync(InMemoryShramSafalRepository repo, string aiAnswer)
    {
        var log = (await repo.GetDailyLogByIdAsync(LogGuid))!;
        return await new DayScorer(repo, new OneJob(VoiceJob(aiAnswer)), new FixedClock(Now))
            .ScoreAsync(FarmGuid, WorkDay, [log], scoredUnder: null, includeAnsweredGaps: false, CancellationToken.None);
    }

    private static List<int> Marks(InMemoryShramSafalRepository repo, string action) =>
        repo.AuditEvents.Where(a => a.Action == action)
            .Select(a =>
            {
                using var payload = JsonDocument.Parse(a.Payload);
                return payload.RootElement.GetProperty("contentVersion").GetInt32();
            })
            .ToList();

    private static List<string> CurrentProducts(InMemoryShramSafalRepository repo)
    {
        var current = repo.CapturedOperations.Where(o => o.IsCurrentVersion).Select(o => o.Id).ToHashSet();
        return repo.CapturedInputItems.Where(i => current.Contains(i.OperationId)).Select(i => i.ProductName).ToList();
    }

    private sealed class ListLogger<T> : ILogger<T>
    {
        public List<(LogLevel Level, string Message)> Entries { get; } = [];

        public IDisposable? BeginScope<TState>(TState state) where TState : notnull => null;

        public bool IsEnabled(LogLevel logLevel) => true;

        public void Log<TState>(
            LogLevel logLevel, EventId eventId, TState state, Exception? exception, Func<TState, Exception?, string> formatter)
            => Entries.Add((logLevel, formatter(state, exception)));
    }
}
