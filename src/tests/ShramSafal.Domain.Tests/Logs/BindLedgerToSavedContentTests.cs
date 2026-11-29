// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (lane L2 BIND; audit D-end-to-end-binding D1, D3, D4, D8)
using System.Text.Json;
using AgriSync.BuildingBlocks.Abstractions;
using AgriSync.BuildingBlocks.Analytics;
using AgriSync.BuildingBlocks.Application;
using AgriSync.SharedKernel.Contracts.Ids;
using AgriSync.SharedKernel.Contracts.Roles;
using FluentAssertions;
using Microsoft.Extensions.Logging.Abstractions;
using ShramSafal.Application.Ports;
using ShramSafal.Application.Ports.External;
using ShramSafal.Application.UseCases.Logs.Content;
using ShramSafal.Application.UseCases.Logs.CreateDailyLog;
using ShramSafal.Application.UseCases.Logs.ReviseLogContent;
using ShramSafal.Domain.AI;
using ShramSafal.Domain.Common;
using ShramSafal.Domain.Crops;
using ShramSafal.Domain.Farms;
using ShramSafal.Domain.Logs;
using ShramSafal.Domain.Schedules;
using Xunit;

namespace ShramSafal.Domain.Tests.Logs;

/// <summary>
/// Lane L2 (BIND) — what the farmer SAVED is what the system knows.
/// <list type="bullet">
/// <item>L2.1: the typed ledger is derived from the record's own stored content, not from the raw AI answer; a phone that sends
/// no content keeps the job path (P11).</item>
/// <item>L2.2: a revision supersedes the typed rows and the task line it replaces; nothing is deleted, version 1 stays readable.</item>
/// <item>L2.3: the stated carrier water is read, rows of one tank mix are one operation, a tank count is never made into litres.</item>
/// <item>L2.4: machinery readers read the canonical keys in any letter case and never write "undefined".</item>
/// </list>
/// Every expectation is an exact value.
/// </summary>
public sealed partial class BindLedgerToSavedContentTests
{
    private static readonly Guid Owner = Guid.Parse("b1d00000-0000-0000-0000-000000000001");
    private static readonly Guid FarmGuid = Guid.Parse("b1d00000-0000-0000-0000-000000000002");
    private static readonly Guid PlotGuid = Guid.Parse("b1d00000-0000-0000-0000-000000000003");
    private static readonly Guid CropCycleGuid = Guid.Parse("b1d00000-0000-0000-0000-000000000004");
    private static readonly Guid LogGuid = Guid.Parse("b1d00000-0000-0000-0000-000000000005");
    private static readonly Guid AiJobGuid = Guid.Parse("b1d00000-0000-0000-0000-000000000006");
    private static readonly DateOnly WorkDay = new(2026, 11, 29);
    private static readonly DateTime Now = new(2026, 11, 29, 12, 0, 0, DateTimeKind.Utc);

    // What the AI answered for the talk: the grape spray, ANOTHER crop's urea, and a tractor.
    private const string AiAnswer = """
    {
      "dayOutcome": "WORK_RECORDED",
      "inputs": [
        { "productName": "Sulphur", "method": "Spray", "sourceText": "आज सल्फर फवारलं" },
        { "productName": "Urea", "type": "fertilizer", "sourceText": "ऊसाला युरिया टाकला" }
      ],
      "machinery": [ { "type": "tractor", "hoursUsed": 2 } ],
      "observations": [ { "textRaw": "पानांवर डाग", "noteType": "observation" } ]
    }
    """;

    // What he SAVED after the check screen: the urea row and the tractor row removed.
    private const string SavedContent = """
    {
      "schema": 1,
      "inputs": [ { "id": "in-1", "productName": "Sulphur", "method": "Spray", "sourceText": "आज सल्फर फवारलं" } ],
      "observations": [ { "id": "ob-1", "textRaw": "पानांवर डाग", "noteType": "observation" } ]
    }
    """;

    // ── (a) L2.1 — a row he removed on the check screen is never derived ────────────────────────────

    [Fact]
    public async Task A_confirm_whose_content_dropped_a_row_derives_no_typed_row_and_no_task_line_for_it()
    {
        var repo = SeededRepo();

        var result = await CreateHandler(repo, AiAnswer).HandleAsync(CreateCommand(SavedContent, AiJobGuid));

        result.IsSuccess.Should().BeTrue();
        repo.CapturedOperations.Should().HaveCount(1);
        repo.CapturedInputItems.Select(i => i.ProductName).Should().Equal("Sulphur");
        repo.CapturedInputItems.Should().NotContain(i => i.ProductName == "Urea", "he removed the other crop's row before saving");
        repo.CapturedMachinery.Should().BeEmpty("he removed the tractor row before saving");
        repo.CapturedObservations.Select(o => o.TextRaw).Should().Equal("पानांवर डाग");

        var log = (await repo.GetDailyLogByIdAsync(LogGuid))!;
        log.Tasks.Select(t => t.ActivityType).Should().Equal("Spray Sulphur", "Observation");
        log.Tasks.Should().NotContain(t => t.ActivityType.Contains("Urea") || t.ActivityType.StartsWith("Machinery"));

        // The parse job is kept for provenance and as the link, nothing more.
        log.SourceAiJobId.Should().Be(AiJobGuid);
        repo.CapturedOperations.Single().Provenance.Source.Should().Be(Source.Voice);
        repo.CapturedOperations.Single().Provenance.ModelVersion.Should().Be("gemini-3.5-flash-lite");
        repo.CapturedOperations.Single().SourceDailyLogId.Should().Be(LogGuid);
    }

    // ── (e) L2.1 / P11 — a phone that sends no content still derives from the job ───────────────────

    [Fact]
    public async Task An_old_phone_confirm_with_no_content_still_derives_from_the_job()
    {
        var repo = SeededRepo();

        var result = await CreateHandler(repo, AiAnswer).HandleAsync(CreateCommand(contentJson: null, AiJobGuid));

        result.IsSuccess.Should().BeTrue();
        repo.CapturedOperations.Should().HaveCount(2);
        repo.CapturedInputItems.Select(i => i.ProductName).Should().Equal("Sulphur", "Urea");
        repo.CapturedMachinery.Should().ContainSingle();
        repo.CapturedMachinery.Single().MachineType.Should().Be(MachineType.Tractor);
        repo.CapturedMachinery.Single().HoursUsed.Should().Be(2m);
        repo.CapturedObservations.Select(o => o.TextRaw).Should().Equal("पानांवर डाग");
        repo.ContentVersions.Should().BeEmpty("an old phone sends no content document");
    }

    [Fact]
    public async Task A_record_with_content_but_no_proven_job_derives_from_its_own_content_with_its_own_provenance()
    {
        var repo = SeededRepo();

        var result = await CreateHandler(repo, AiAnswer).HandleAsync(CreateCommand(SavedContent, sourceAiJobId: null));

        result.IsSuccess.Should().BeTrue();
        repo.CapturedInputItems.Select(i => i.ProductName).Should().Equal("Sulphur");
        repo.CapturedOperations.Single().Provenance.Source.Should().Be(Source.Manual);
        repo.CapturedMachinery.Should().BeEmpty();
    }

    // ── (b) L2.2 — a revision supersedes; history stays ─────────────────────────────────────────────

    [Theory]
    [InlineData("in-1", "आज फवारणी केली")]                       // the SAME item restated, its words unchanged: the key recomputes
    [InlineData("in-2", "सल्फर नाही, मॅन्कोझेब फवारलं")]          // the phone's whole-bucket replace: a new item id and new words
    public async Task Revising_sulphur_to_mancozeb_leaves_one_current_input_row_one_live_task_line_and_version_1_readable(
        string revisedItemId, string revisedSourceText)
    {
        var repo = SeededRepo();
        const string first = """{"schema":1,"inputs":[{"id":"in-1","productName":"सल्फर","method":"Spray","sourceText":"आज फवारणी केली"}]}""";
        (await CreateHandler(repo, AiAnswer).HandleAsync(CreateCommand(first, AiJobGuid))).IsSuccess.Should().BeTrue();
        var sulphurOperation = repo.CapturedOperations.Single();

        var revised = $$"""{"schema":1,"inputs":[{"id":"{{revisedItemId}}","productName":"मॅन्कोझेब","method":"Spray","sourceText":"{{revisedSourceText}}"}]}""";
        var result = await ReviseHandler(repo).HandleAsync(new ReviseLogContentCommand(
            LogGuid, BaseVersion: 1, ContentJson: revised, Reason: "दुरुस्ती", ActorUserId: Owner));

        result.IsSuccess.Should().BeTrue();
        var log = (await repo.GetDailyLogByIdAsync(LogGuid))!;
        log.ContentVersion.Should().Be(2);

        // ONE current operation, holding ONE item: Mancozeb.
        var current = repo.CapturedOperations.Where(o => o.IsCurrentVersion).ToList();
        current.Should().ContainSingle();
        repo.CapturedInputItems.Where(i => i.OperationId == current[0].Id).Select(i => i.ProductName).Should().Equal("मॅन्कोझेब");

        // The Sulphur operation is NOT deleted: it is marked not current, and its item is still there to read.
        repo.CapturedOperations.Should().HaveCount(2);
        sulphurOperation.IsCurrentVersion.Should().BeFalse();
        repo.CapturedInputItems.Where(i => i.OperationId == sulphurOperation.Id).Select(i => i.ProductName).Should().Equal("सल्फर");
        // Same words = the same identity = superseded BY its successor; new words = retired by the revision, no successor made up.
        sulphurOperation.SupersededByOperationId.Should().Be(revisedItemId == "in-1" ? current[0].Id : null);

        // ONE live task line. The earlier line is still stored (P3) and is named superseded.
        var versions = (await repo.GetDailyLogContentVersionsAsync(LogGuid)).Select(v => v.DocumentJson).ToList();
        var superseded = TaskLineSupersession.SupersededLineIds(LogGuid, log.Tasks, versions);
        log.Tasks.Select(t => t.ActivityType).Should().BeEquivalentTo("Spray सल्फर", "Spray मॅन्कोझेब");
        log.Tasks.Where(t => !superseded.Contains(t.Id)).Select(t => t.ActivityType).Should().Equal("Spray मॅन्कोझेब");
        log.Tasks.Where(t => superseded.Contains(t.Id)).Select(t => t.ActivityType).Should().Equal("Spray सल्फर");
        repo.AuditEvents.Where(a => a.Action == "TaskSuperseded").Should().ContainSingle();

        // The record itself states its live lines, and the ANSWER the phone gets carries only them (review B1).
        log.LiveTasks.Select(t => t.ActivityType).Should().Equal("Spray मॅन्कोझेब");
        result.Value!.Log.Tasks.Select(t => t.ActivityType).Should().Equal("Spray मॅन्कोझेब");
        ShramSafal.Application.Contracts.Dtos.DtoMappingExtensions.ToDto(log).Tasks.Should().ContainSingle();

        // The day's done work counts one spray, not two.
        using var dayRoot = JsonDocument.Parse(PersistedDayRootBuilder.Build(log, [], [], [], [])!);
        dayRoot.RootElement.GetProperty("cropActivities").EnumerateArray()
            .Select(a => a.GetProperty("title").GetString()).Should().Equal("Spray मॅन्कोझेब");

        // Version 1 is still readable, exactly as he first saved it.
        versions.Should().HaveCount(2);
        using var versionOne = JsonDocument.Parse(versions[0]);
        versionOne.RootElement.GetProperty("inputs")[0].GetProperty("productName").GetString().Should().Be("सल्फर");
        using var versionTwo = JsonDocument.Parse(versions[1]);
        versionTwo.RootElement.GetProperty("inputs")[0].GetProperty("productName").GetString().Should().Be("मॅन्कोझेब");
    }

    [Fact]
    public async Task Revising_an_item_away_retires_its_operation_and_supersedes_its_line_without_deleting_either()
    {
        var repo = SeededRepo();
        const string first = """{"schema":1,"inputs":[{"id":"in-1","productName":"Sulphur","sourceText":"सल्फर"},{"id":"in-2","productName":"Urea","sourceText":"युरिया"}]}""";
        (await CreateHandler(repo, AiAnswer).HandleAsync(CreateCommand(first, AiJobGuid))).IsSuccess.Should().BeTrue();

        const string revised = """{"schema":1,"inputs":[{"id":"in-1","productName":"Sulphur","sourceText":"सल्फर"}]}""";
        (await ReviseHandler(repo).HandleAsync(new ReviseLogContentCommand(
            LogGuid, BaseVersion: 1, ContentJson: revised, Reason: null, ActorUserId: Owner))).IsSuccess.Should().BeTrue();

        var log = (await repo.GetDailyLogByIdAsync(LogGuid))!;
        var current = repo.CapturedOperations.Where(o => o.IsCurrentVersion).ToList();
        current.Should().ContainSingle();
        repo.CapturedInputItems.Where(i => i.OperationId == current[0].Id).Select(i => i.ProductName).Should().Equal("Sulphur");
        repo.CapturedOperations.Should().HaveCount(3, "two first derived, one restated, none deleted");
        repo.CapturedOperations.Count(o => !o.IsCurrentVersion).Should().Be(2);
        repo.CapturedInputItems.Select(i => i.ProductName).Should().Equal("Sulphur", "Urea", "Sulphur");

        var versions = (await repo.GetDailyLogContentVersionsAsync(LogGuid)).Select(v => v.DocumentJson).ToList();
        var superseded = TaskLineSupersession.SupersededLineIds(LogGuid, log.Tasks, versions);
        log.Tasks.Should().HaveCount(2, "the unchanged item keeps its one line; no line is deleted");
        log.Tasks.Where(t => !superseded.Contains(t.Id)).Select(t => t.ActivityType).Should().Equal("Spray Sulphur");
        log.LiveTasks.Select(t => t.ActivityType).Should().Equal("Spray Sulphur");
    }

    [Fact]
    public async Task A_revision_never_doubles_water_or_machine_rows_that_have_no_version_chain_and_says_what_it_left()
    {
        var repo = SeededRepo();
        var log = DailyLog.Create(LogGuid, new FarmId(FarmGuid), PlotGuid, CropCycleGuid, new UserId(Owner), WorkDay, null, null, Now);
        repo.AddLog(log);
        var service = new LedgerDerivationService(repo);
        const string first = """{"schema":1,"irrigation":[{"id":"w-1","method":"drip","durationHours":2}]}""";
        await service.DeriveFromContentAsync(log, first, sourceJob: null, new Ids(), new FixedClock(Now), deriveLabour: false);

        const string revised = """{"schema":1,"irrigation":[{"id":"w-1","method":"drip","durationHours":3}],"machinery":[{"id":"m-1","type":"tractor","hoursUsed":1}],"observations":[{"id":"o-1","textRaw":"ओल कमी"}]}""";
        var outcome = await service.DeriveFromContentAsync(
            log, revised, sourceJob: null, new Ids(), new FixedClock(Now), deriveLabour: false, revision: true);

        repo.CapturedIrrigations.Should().ContainSingle("the table has no version chain: no second row for the same watering");
        repo.CapturedIrrigations.Single().DurationHours.Should().Be(2m);
        outcome.LeftAsFirstDerived.Should().Equal("irrigation");
        // A family the record held none of is written from the new version.
        repo.CapturedMachinery.Should().ContainSingle();
        repo.CapturedMachinery.Single().HoursUsed.Should().Be(1m);
        repo.CapturedObservations.Select(o => o.TextRaw).Should().Equal("ओल कमी");

        // A second revision repeats the note: it is not written twice.
        await service.DeriveFromContentAsync(
            log, revised, sourceJob: null, new Ids(), new FixedClock(Now), deriveLabour: false, revision: true);
        repo.CapturedObservations.Should().ContainSingle();
        repo.CapturedMachinery.Should().ContainSingle();
    }

    [Fact]
    public async Task A_failed_re_derivation_never_undoes_the_correction_itself()
    {
        // P1: the correction (version, task lines) is Phase 1; the typed rows are derived from it and are isolated.
        var repo = SeededRepo();
        const string first = """{"schema":1,"inputs":[{"id":"in-1","productName":"सल्फर","sourceText":"आज फवारणी केली"}]}""";
        (await CreateHandler(repo, AiAnswer).HandleAsync(CreateCommand(first, AiJobGuid))).IsSuccess.Should().BeTrue();

        const string revised = """{"schema":1,"inputs":[{"id":"in-1","productName":"मॅन्कोझेब","sourceText":"आज फवारणी केली"}]}""";
        var result = await ReviseHandler(repo, new ThrowingDerivation()).HandleAsync(new ReviseLogContentCommand(
            LogGuid, BaseVersion: 1, ContentJson: revised, Reason: null, ActorUserId: Owner));

        result.IsSuccess.Should().BeTrue("a derivation failure is rolled back alone and logged; his correction stands");
        var log = (await repo.GetDailyLogByIdAsync(LogGuid))!;
        log.ContentVersion.Should().Be(2);
        (await repo.GetCurrentDailyLogContentAsync(LogGuid))!.DocumentJson.Should().Contain("मॅन्कोझेब");
        log.Tasks.Select(t => t.ActivityType).Should().BeEquivalentTo("Spray सल्फर", "Spray मॅन्कोझेब");
    }

    [Fact]
    public async Task The_first_document_of_a_record_an_older_phone_made_without_one_does_not_replace_its_typed_rows()
    {
        var repo = SeededRepo();
        (await CreateHandler(repo, AiAnswer).HandleAsync(CreateCommand(contentJson: null, AiJobGuid))).IsSuccess.Should().BeTrue();
        repo.CapturedOperations.Should().HaveCount(2);

        // The editing phone's own rebuild of the record, poorer than the parse it was derived from.
        const string rebuilt = """{"schema":1,"inputs":[{"id":"x-1","productName":"Sulphur"}]}""";
        (await ReviseHandler(repo).HandleAsync(new ReviseLogContentCommand(
            LogGuid, BaseVersion: 1, ContentJson: rebuilt, Reason: null, ActorUserId: Owner))).IsSuccess.Should().BeTrue();

        repo.CapturedOperations.Should().HaveCount(2);
        repo.CapturedOperations.Should().OnlyContain(o => o.IsCurrentVersion);
    }

    // ── (c) L2.3 — one tank mix is one operation; its water is read as stated ───────────────────────

    [Fact]
    public async Task Two_inputs_sharing_a_mixId_with_400_litres_give_one_operation_two_items_and_400_litres_once()
    {
        var repo = SeededRepo();
        var log = DailyLog.Create(LogGuid, new FarmId(FarmGuid), PlotGuid, CropCycleGuid, new UserId(Owner), WorkDay, null, null, Now);
        // The live T6 answer of 29 Nov, as the phone saves it: both rows carry the mix, the water and the SAME quoted sentence.
        const string content = """
        {
          "schema": 1,
          "inputs": [
            { "id": "in-1", "productName": "0-52-34", "type": "fertilizer", "method": "Spray", "mixId": "mix_1", "passId": "pass_1",
              "carrierMedium": "water", "carrierVolume": 400, "carrierUnit": "L",
              "sourceText": "0-52-34 आणि बोरॉन एकत्र मिसळून फवारलं, पाणी चारशे लिटर वापरलं" },
            { "id": "in-2", "productName": "Boron", "type": "micronutrient", "method": "Spray", "mixId": "mix_1", "passId": "pass_1",
              "carrierMedium": "water", "carrierVolume": 400, "carrierUnit": "L",
              "sourceText": "0-52-34 आणि बोरॉन एकत्र मिसळून फवारलं, पाणी चारशे लिटर वापरलं" }
          ]
        }
        """;

        var outcome = await new LedgerDerivationService(repo).DeriveFromContentAsync(
            log, content, sourceJob: null, new Ids(), new FixedClock(Now), deriveLabour: false);

        outcome.OperationsWritten.Should().Be(1);
        outcome.ChildrenWritten.Should().Be(2);
        repo.CapturedOperations.Should().ContainSingle();
        var operationId = repo.CapturedOperations.Single().Id;
        repo.CapturedInputItems.Should().HaveCount(2);
        repo.CapturedInputItems.Should().OnlyContain(i => i.OperationId == operationId);
        repo.CapturedInputItems.OrderBy(i => i.Ordinal).Select(i => i.ProductName).Should().Equal("0-52-34", "Boron");
        repo.CapturedInputItems.OrderBy(i => i.Ordinal).Select(i => i.Ordinal).Should().Equal(0, 1);
        repo.CapturedInputItems.Should().OnlyContain(i => i.Method == "Spray");

        // 400 L, once: each item states the tank's water as he said it, and the water of the ONE operation is 400, never 800.
        repo.CapturedInputItems.Select(i => i.CarrierWaterLitres).Should().Equal(400m, 400m);
        repo.CapturedInputItems.GroupBy(i => i.OperationId).Sum(operation => operation.Max(i => i.CarrierWaterLitres ?? 0m)).Should().Be(400m);
    }

    [Fact]
    public async Task The_same_reader_groups_a_mix_on_the_job_path_too()
    {
        var repo = SeededRepo();
        var log = DailyLog.Create(LogGuid, new FarmId(FarmGuid), PlotGuid, CropCycleGuid, new UserId(Owner), WorkDay, null, null, Now);
        const string answer = """{"inputs":[{"productName":"A","mixId":"mix_1","carrierVolume":400,"carrierUnit":"लिटर"},{"productName":"B","mixId":"mix_1","carrierVolume":400,"carrierUnit":"लिटर"},{"productName":"C"}]}""";

        await new LedgerDerivationService(repo).DeriveAsync(log, VoiceJob(answer), new Ids(), new FixedClock(Now));

        repo.CapturedOperations.Should().HaveCount(2, "one tank mix of two products, and one product by itself");
        repo.CapturedInputItems.Select(i => i.ProductName).Should().Equal("A", "B", "C");
        repo.CapturedInputItems.Select(i => i.CarrierWaterLitres).Should().Equal(400m, 400m, null);
    }

    [Theory]
    [InlineData("""{"carrierVolume":2,"carrierUnit":"tank"}""")]                              // a tank count is not litres
    [InlineData("""{"carrierVolume":400}""")]                                                  // a number with no unit is not litres
    [InlineData("""{"carrierVolume":400,"carrierUnit":"L","carrierMedium":"oil"}""")]          // not water
    [InlineData("""{"carrierCount":2,"carrierCapacity":400}""")]                               // 2 tanks of 400 is never made 800
    public async Task A_tank_count_or_a_bare_number_is_never_made_into_litres(string waterFields)
    {
        var repo = SeededRepo();
        var log = DailyLog.Create(LogGuid, new FarmId(FarmGuid), PlotGuid, CropCycleGuid, new UserId(Owner), WorkDay, null, null, Now);
        var content = $$"""{"schema":1,"inputs":[{"id":"in-1","productName":"Sulphur",{{waterFields[1..^1]}}}]}""";

        await new LedgerDerivationService(repo).DeriveFromContentAsync(
            log, content, sourceJob: null, new Ids(), new FixedClock(Now), deriveLabour: false);

        repo.CapturedInputItems.Should().ContainSingle();
        repo.CapturedInputItems.Single().CarrierWaterLitres.Should().BeNull();
    }

    [Fact]
    public async Task Two_unmixed_products_quoted_from_one_sentence_are_two_operations_with_two_identities()
    {
        var repo = SeededRepo();
        var log = DailyLog.Create(LogGuid, new FarmId(FarmGuid), PlotGuid, CropCycleGuid, new UserId(Owner), WorkDay, null, null, Now);
        const string content = """{"schema":1,"inputs":[{"id":"in-1","productName":"A","sourceText":"अ आणि ब टाकलं"},{"id":"in-2","productName":"B","sourceText":"अ आणि ब टाकलं"}]}""";

        await new LedgerDerivationService(repo).DeriveFromContentAsync(
            log, content, sourceJob: null, new Ids(), new FixedClock(Now), deriveLabour: false);

        repo.CapturedOperations.Should().HaveCount(2);
        repo.CapturedOperations.Should().OnlyContain(o => o.IsCurrentVersion, "the second must not supersede the first");
        repo.CapturedOperations.Select(o => o.DerivedEventKey.Value).Distinct().Should().HaveCount(2);
    }

    // ── (d) L2.4 — machinery readers ────────────────────────────────────────────────────────────────

    [Fact]
    public async Task A_machinery_row_typed_Tractor_with_4_hours_gives_machine_tractor_4_hours_and_a_line_naming_the_tractor()
    {
        var repo = SeededRepo();
        const string content = """{"schema":1,"machinery":[{"id":"mc-1","type":"Tractor","hoursUsed":4}]}""";

        var result = await CreateHandler(repo, AiAnswer).HandleAsync(CreateCommand(content, AiJobGuid));

        result.IsSuccess.Should().BeTrue();
        repo.CapturedMachinery.Should().ContainSingle();
        var usage = repo.CapturedMachinery.Single();
        usage.MachineType.Should().Be(MachineType.Tractor);
        usage.HoursUsed.Should().Be(4m);

        var log = (await repo.GetDailyLogByIdAsync(LogGuid))!;
        log.Tasks.Should().ContainSingle();
        log.Tasks.Single().ActivityType.Should().Be("Machinery tractor");
        log.Tasks.Single().Notes.Should().Be("Hours: 4");
    }

    [Fact]
    public async Task The_ledger_reads_implement_hours_and_fuel_and_keeps_a_machine_word_it_cannot_name()
    {
        var repo = SeededRepo();
        var log = DailyLog.Create(LogGuid, new FarmId(FarmGuid), PlotGuid, CropCycleGuid, new UserId(Owner), WorkDay, null, null, Now);
        const string content = """
        {
          "schema": 1,
          "machinery": [
            { "id": "mc-1", "type": "TRACTOR", "implement": "Blower", "ownership": "Rented", "hoursUsed": 4, "fuelQuantity": 10, "fuelUnit": "L", "rentalCost": 2400, "fuelCost": 900 },
            { "id": "mc-2", "type": "Blower", "hoursUsed": 1.5 },
            { "id": "mc-3", "type": "other" },
            { "id": "mc-4", "type": "Drone" }
          ]
        }
        """;

        await new LedgerDerivationService(repo).DeriveFromContentAsync(
            log, content, sourceJob: null, new Ids(), new FixedClock(Now), deriveLabour: false);

        repo.CapturedMachinery.Should().HaveCount(4);
        var tractor = repo.CapturedMachinery[0];
        tractor.MachineType.Should().Be(MachineType.Tractor);
        tractor.Implement.Should().Be("Blower");
        tractor.Ownership.Should().Be(Ownership.Rented);
        tractor.HoursUsed.Should().Be(4m);
        tractor.FuelQuantity.Should().Be(10m);
        tractor.RentalCost.Should().Be(2400m);
        tractor.FuelCost.Should().Be(900m);

        var blower = repo.CapturedMachinery[1];
        blower.MachineType.Should().Be(MachineType.Unknown, "the ledger's machine list has no blower");
        blower.Implement.Should().Be("blower", "the word he said is kept, never dropped");
        blower.HoursUsed.Should().Be(1.5m);

        repo.CapturedMachinery[2].MachineType.Should().Be(MachineType.Unknown);
        repo.CapturedMachinery[2].Implement.Should().BeNull("'other' names nothing to keep");
        repo.CapturedMachinery[3].MachineType.Should().Be(MachineType.Drone);
    }

    [Theory]
    [InlineData("""{"id":"m","type":"Tractor","hoursUsed":4}""", "Machinery tractor", "Hours: 4")]
    [InlineData("""{"id":"m","type":" SPRAYER "}""", "Machinery sprayer", null)]
    [InlineData("""{"id":"m","implement":"Blower","hoursUsed":2}""", "Machinery Blower", "Hours: 2")]
    [InlineData("""{"id":"m","hoursUsed":0.5}""", "Machinery unknown", "Hours: 0.5")]
    [InlineData("""{"id":"m","type":null}""", "Machinery unknown", null)]
    [InlineData("""{"id":"m","type":7}""", "Machinery unknown", null)]
    public void A_machinery_task_line_names_its_machine_and_never_reads_undefined(string row, string expectedLine, string? expectedNotes)
    {
        using var content = JsonDocument.Parse($$"""{"schema":1,"machinery":[{{row}}]}""");

        var line = LogTaskProjection.Project(LogGuid, content.RootElement).Single();

        line.ActivityType.Should().Be(expectedLine);
        line.Notes.Should().Be(expectedNotes);
        line.ActivityType.Should().NotContain("undefined");
    }

    // ── task-line supersession, by itself ───────────────────────────────────────────────────────────

    [Fact]
    public void A_record_that_was_never_revised_has_no_superseded_line_and_a_line_no_version_stood_for_is_never_superseded()
    {
        var log = DailyLog.Create(LogGuid, new FarmId(FarmGuid), PlotGuid, CropCycleGuid, new UserId(Owner), WorkDay, null, null, Now);
        var own = log.AddTask(LogTaskProjection.TaskIdFor(LogGuid, "inputs", "in-1"), "Spray Sulphur", null, Now);
        var byHand = log.AddTask(Guid.NewGuid(), "Workers: 6", null, Now);
        const string v1 = """{"schema":1,"inputs":[{"id":"in-1","productName":"Sulphur"}]}""";
        const string v2 = """{"schema":1}""";

        TaskLineSupersession.SupersededLineIds(LogGuid, log.Tasks, []).Should().BeEmpty();
        TaskLineSupersession.SupersededLineIds(LogGuid, log.Tasks, [v1]).Should().BeEmpty();
        TaskLineSupersession.SupersededLineIds(LogGuid, log.Tasks, [v1, v2]).Should().Equal(own.Id);
        TaskLineSupersession.SupersededLineIds(LogGuid, log.Tasks, [v1, v2]).Should().NotContain(byHand.Id);
        // Restated back to what its first line says: that line is live again, with no new line needed.
        TaskLineSupersession.SupersededLineIds(LogGuid, log.Tasks, [v1, v2, v1]).Should().BeEmpty();
    }

    // ── helpers ─────────────────────────────────────────────────────────────────────────────────────

    private static InMemoryShramSafalRepository SeededRepo()
    {
        var repo = new InMemoryShramSafalRepository();
        repo.AddFarm(Farm.Create(FarmGuid, "Patil Farm", Owner, new DateTime(2026, 1, 1, 0, 0, 0, DateTimeKind.Utc)));
        repo.AddPlot(Plot.Create(PlotGuid, FarmGuid, "द्राक्ष 1", 1.0m, new DateTime(2026, 1, 1, 0, 0, 0, DateTimeKind.Utc)));
        repo.AddCropCycle(CropCycle.Create(CropCycleGuid, new FarmId(FarmGuid), PlotGuid, "Grapes", "Vegetative",
            new DateOnly(2026, 1, 1), null, new DateTime(2026, 1, 1, 0, 0, 0, DateTimeKind.Utc)));
        repo.SetMembership(FarmGuid, Owner, AppRole.PrimaryOwner);
        return repo;
    }

    private static CreateDailyLogCommand CreateCommand(string? contentJson, Guid? sourceAiJobId) => new(
        FarmId: FarmGuid,
        PlotId: PlotGuid,
        CropCycleId: CropCycleGuid,
        RequestedByUserId: Owner,
        OperatorUserId: Owner,
        LogDate: WorkDay,
        Location: null,
        DeviceId: "device-1",
        ClientRequestId: $"req-{Guid.NewGuid():N}",
        DailyLogId: LogGuid,
        ActorRole: "PrimaryOwner",
        SourceAiJobId: sourceAiJobId,
        ClientAppVersion: "1.0.18",
        ContentJson: contentJson);

    private static CreateDailyLogHandler CreateHandler(InMemoryShramSafalRepository repo, string aiAnswer) => new(
        repo,
        new Ids(),
        new FixedClock(Now),
        new AllowAll(),
        new NoAnalytics(),
        new OneJob(VoiceJob(aiAnswer)),
        NullLogger<CreateDailyLogHandler>.Instance,
        new LedgerDerivationService(repo),
        new Common.NullDailyRichnessDerivationService(),
        dbContext: null);

    private static ReviseLogContentHandler ReviseHandler(
        InMemoryShramSafalRepository repo, ILedgerDerivationService? derivation = null) => new(
        repo,
        new Ids(),
        new FixedClock(Now.AddHours(1)),
        new AllowAll(),
        new Unscheduled(),
        NullLogger<ReviseLogContentHandler>.Instance,
        new Common.NullDailyRichnessDerivationService(),
        logVerificationChanged: null,
        ledgerDerivation: derivation ?? new LedgerDerivationService(repo));

    private sealed class ThrowingDerivation : ILedgerDerivationService
    {
        public Task<DerivationOutcome> DeriveAsync(
            DailyLog log, AiJob sourceJob, IIdGenerator ids, IClock clock, bool deriveLabour = true, bool labourOnly = false,
            CancellationToken ct = default, IReadOnlySet<string>? closedKinds = null)
            => throw new InvalidOperationException("forced derivation failure");

        public Task<DerivationOutcome> DeriveFromManualDraftAsync(
            DailyLog log, string manualWireJson, string? appVersion, IIdGenerator ids, IClock clock, bool deriveLabour,
            bool labourOnly = false, CancellationToken ct = default, IReadOnlySet<string>? closedKinds = null)
            => throw new InvalidOperationException("forced derivation failure");

        public Task<DerivationOutcome> DeriveFromContentAsync(
            DailyLog log, string contentJson, AiJob? sourceJob, IIdGenerator ids, IClock clock, bool deriveLabour,
            bool labourOnly = false, bool revision = false, CancellationToken ct = default, IReadOnlySet<string>? closedKinds = null)
            => throw new InvalidOperationException("forced derivation failure");
    }

    private static AiJob VoiceJob(string normalizedJson)
    {
        var job = AiJob.Create(
            id: AiJobGuid,
            idempotencyKey: "voice-key-l2",
            operationType: AiOperationType.VoiceToStructuredLog,
            userId: Owner,
            farmId: FarmGuid,
            inputContentHash: null,
            rawInputRef: null,
            inputSessionMetadataJson: null,
            provenance: new Provenance(
                source: Source.Voice,
                modelVersion: "gemini-3.5-flash-lite",
                promptVersion: "legacy-2026-02-22",
                promptContentHash: null,
                appVersion: "1.0.18"));
        var attempt = job.AddAttempt(AiProviderType.Gemini);
        job.MarkSucceeded(normalizedJson, attempt);
        return job;
    }

    private sealed class Ids : IIdGenerator
    {
        public Guid New() => Guid.NewGuid();
    }

    private sealed class FixedClock(DateTime utcNow) : IClock
    {
        public DateTime UtcNow { get; } = utcNow;
    }

    private sealed class AllowAll : IEntitlementPolicy
    {
        public Task<EntitlementDecision> EvaluateAsync(
            UserId userId, FarmId farmId, PaidFeature feature, CancellationToken ct = default)
            => Task.FromResult(new EntitlementDecision(true, EntitlementReason.Allowed, null));
    }

    private sealed class NoAnalytics : IAnalyticsWriter
    {
        public Task EmitAsync(AnalyticsEvent e, CancellationToken ct = default) => Task.CompletedTask;
        public Task EmitManyAsync(IEnumerable<AnalyticsEvent> events, CancellationToken ct = default) => Task.CompletedTask;
    }

    private sealed class Unscheduled : IScheduleComplianceService
    {
        public Task<ComplianceResult> EvaluateAsync(ScheduleComplianceQuery query, CancellationToken ct = default)
            => Task.FromResult(ComplianceResult.Unscheduled());
    }

    private sealed class OneJob(AiJob job) : IAiJobRepository
    {
        public Task<AiJob?> GetByIdAsync(Guid jobId, CancellationToken ct = default)
            => Task.FromResult<AiJob?>(job.Id == jobId ? job : null);
        public Task<AiJob?> GetByIdempotencyKeyAsync(string idempotencyKey, CancellationToken ct = default) => Task.FromResult<AiJob?>(null);
        public Task AddAsync(AiJob added, CancellationToken ct = default) => Task.CompletedTask;
        public Task UpdateAsync(AiJob updated, CancellationToken ct = default) => Task.CompletedTask;
        public Task<AiProviderConfig> GetProviderConfigAsync(CancellationToken ct = default) => Task.FromResult(AiProviderConfig.CreateDefault());
        public Task SaveProviderConfigAsync(AiProviderConfig config, CancellationToken ct = default) => Task.CompletedTask;
        public Task SaveChangesAsync(CancellationToken ct = default) => Task.CompletedTask;
        public Task<List<AiJob>> GetRecentJobsAsync(int limit, AiOperationType? operationType, CancellationToken ct = default) => Task.FromResult(new List<AiJob>());
        public Task<Dictionary<AiProviderType, int>> GetSuccessCountByProviderAsync(DateTime since, CancellationToken ct = default) => Task.FromResult(new Dictionary<AiProviderType, int>());
        public Task<Dictionary<AiProviderType, int>> GetFailureCountByProviderAsync(DateTime since, CancellationToken ct = default) => Task.FromResult(new Dictionary<AiProviderType, int>());
    }
}
