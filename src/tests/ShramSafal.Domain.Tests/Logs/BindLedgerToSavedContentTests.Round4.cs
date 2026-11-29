// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (lane L2 BIND round 4; review round 3 M1, M3, M4, L1)
using AgriSync.SharedKernel.Contracts.Roles;
using FluentAssertions;
using Microsoft.Extensions.Logging;
using ShramSafal.Application.UseCases.Logs.Content;
using ShramSafal.Application.UseCases.Logs.CreateDailyLog;
using ShramSafal.Application.UseCases.Logs.ReviseLogContent;
using ShramSafal.Domain.Farms;
using Xunit;

namespace ShramSafal.Domain.Tests.Logs;

public sealed partial class BindLedgerToSavedContentTests
{
    // ── M1 — the sweep's list holds only records whose CURRENT version is owed ──────────────────────

    [Fact]
    public void Stale_and_given_up_marks_never_take_a_slot_so_a_truly_owed_record_is_always_reached()
    {
        var farm = Guid.NewGuid();
        var since = Now.AddDays(-7);
        var marks = new List<TypedLedgerMarkRow>();
        var versions = new Dictionary<Guid, int>();

        // 30 STALE records: version 1 failed, a later revision (version 2) derived fine. More than one batch of them.
        for (var i = 0; i < 30; i++)
        {
            var stale = Guid.NewGuid();
            versions[stale] = 2;
            marks.Add(new TypedLedgerMarkRow(stale, farm, TypedLedgerMark.FailedAction, 1, Now.AddHours(-1)));
            marks.Add(new TypedLedgerMarkRow(stale, farm, TypedLedgerMark.DerivedAction, 2, Now.AddMinutes(-30)));
        }

        // Stale in the other way: version 1 failed, version 2 is current and has no mark at all yet (its own save is in flight).
        var replaced = Guid.NewGuid();
        versions[replaced] = 2;
        marks.Add(new TypedLedgerMarkRow(replaced, farm, TypedLedgerMark.FailedAction, 1, Now.AddHours(-1)));

        // Repaired already: failed, then derived, on the SAME current version.
        var repaired = Guid.NewGuid();
        versions[repaired] = 1;
        marks.Add(new TypedLedgerMarkRow(repaired, farm, TypedLedgerMark.FailedAction, 1, Now.AddHours(-2)));
        marks.Add(new TypedLedgerMarkRow(repaired, farm, TypedLedgerMark.DerivedAction, 1, Now.AddHours(-1)));

        // GIVEN UP and already said: three failures and the gave-up mark.
        var givenUp = Guid.NewGuid();
        versions[givenUp] = 1;
        for (var i = 0; i < 3; i++)
        {
            marks.Add(new TypedLedgerMarkRow(givenUp, farm, TypedLedgerMark.FailedAction, 1, Now.AddHours(-5 + i)));
        }

        marks.Add(new TypedLedgerMarkRow(givenUp, farm, TypedLedgerMark.GaveUpAction, 1, Now.AddHours(-1)));

        // Three failures, NOT yet said: to be given up on, once.
        var toGiveUp = Guid.NewGuid();
        versions[toGiveUp] = 4;
        for (var i = 0; i < 3; i++)
        {
            marks.Add(new TypedLedgerMarkRow(toGiveUp, farm, TypedLedgerMark.FailedAction, 4, Now.AddHours(-5 + i)));
        }

        // Its only failure is older than the look-back: to be said once, never retried.
        var tooOld = Guid.NewGuid();
        versions[tooOld] = 1;
        marks.Add(new TypedLedgerMarkRow(tooOld, farm, TypedLedgerMark.FailedAction, 1, since.AddDays(-2)));

        // A record that no longer exists.
        marks.Add(new TypedLedgerMarkRow(Guid.NewGuid(), farm, TypedLedgerMark.FailedAction, 1, Now.AddHours(-1)));

        // THE ONE TRULY OWED RECORD: its current version failed once, nothing since. Its failure is the NEWEST of all.
        var owed = Guid.NewGuid();
        versions[owed] = 3;
        marks.Add(new TypedLedgerMarkRow(owed, farm, TypedLedgerMark.FailedAction, 2, Now.AddDays(-1)));
        marks.Add(new TypedLedgerMarkRow(owed, farm, TypedLedgerMark.DerivedAction, 2, Now.AddDays(-1)));
        marks.Add(new TypedLedgerMarkRow(owed, farm, TypedLedgerMark.FailedAction, 3, Now.AddMinutes(-1)));

        var plan = TypedLedgerSweep.Plan(marks, versions, since, batchSize: 25);

        plan.Should().HaveCount(3, "37 records carry a failed mark; only three have anything to do");
        plan.Select(p => (p.DailyLogId, p.Step)).Should().Equal(
            (owed, TypedLedgerSweepStep.Repair),                       // repairs first
            (tooOld, TypedLedgerSweepStep.GiveUpTooOld),               // then the one-time give-ups, oldest failure first
            (toGiveUp, TypedLedgerSweepStep.GiveUpAfterAttempts));
        plan.Should().OnlyContain(p => p.FarmId == farm);
    }

    [Fact]
    public void A_pass_repairs_at_most_one_batch_oldest_failure_first()
    {
        var farm = Guid.NewGuid();
        var ids = Enumerable.Range(0, 40).Select(_ => Guid.NewGuid()).ToList();
        var marks = ids.Select((id, i) => new TypedLedgerMarkRow(id, farm, TypedLedgerMark.FailedAction, 1, Now.AddMinutes(-i))).ToList();

        var plan = TypedLedgerSweep.Plan(marks, ids.ToDictionary(id => id, _ => 1), Now.AddDays(-7), batchSize: 25);

        plan.Should().HaveCount(25);
        plan.Should().OnlyContain(p => p.Step == TypedLedgerSweepStep.Repair);
        plan.Select(p => p.DailyLogId).Should().Equal(Enumerable.Reverse(ids).Take(25), "the 25 oldest failures, oldest first");
    }

    [Fact]
    public async Task A_given_up_record_logs_its_error_once_and_is_silent_on_every_later_pass()
    {
        var repo = SeededRepo();
        (await CreateHandler(repo, AiAnswer).HandleAsync(
            CreateCommand("""{"schema":1,"inputs":[{"id":"in-1","productName":"सल्फर"}]}""", AiJobGuid))).IsSuccess.Should().BeTrue();
        (await ReviseHandler(repo, new ThrowingDerivation()).HandleAsync(new ReviseLogContentCommand(
            LogGuid, BaseVersion: 1, ContentJson: """{"schema":1,"inputs":[{"id":"in-1","productName":"मॅन्कोझेब"}]}""",
            Reason: null, ActorUserId: Owner))).IsSuccess.Should().BeTrue();
        var logger = new ListLogger<TypedLedgerRederivation>();
        var failing = new TypedLedgerRederivation(repo, new ThrowingDerivation(), new Ids(), new FixedClock(Now), logger);
        (await failing.RepairIfOwedAsync(LogGuid, SweepStamp, CancellationToken.None)).Should().Be(TypedLedgerRepair.Failed);
        (await failing.RepairIfOwedAsync(LogGuid, SweepStamp, CancellationToken.None)).Should().Be(TypedLedgerRepair.Failed);

        for (var pass = 0; pass < 4; pass++)
        {
            (await failing.RepairIfOwedAsync(LogGuid, SweepStamp, CancellationToken.None)).Should().Be(TypedLedgerRepair.GaveUp);
        }

        logger.Entries.Where(e => e.Level == LogLevel.Error).Should().ContainSingle("said once, not on every pass")
            .Which.Message.Should().Contain(LogGuid.ToString()).And.Contain("failed 3 times");
        Marks(repo, TypedLedgerMark.GaveUpAction).Should().Equal(2);
        Marks(repo, TypedLedgerMark.FailedAction).Should().Equal(2, 2, 2);

        // And the sweep's list no longer holds it.
        var rows = repo.AuditEvents
            .Where(a => a.Action is TypedLedgerMark.FailedAction or TypedLedgerMark.DerivedAction or TypedLedgerMark.GaveUpAction)
            .Select(a => new TypedLedgerMarkRow(a.EntityId, FarmGuid, a.Action, TypedLedgerMark.ContentVersionOf(a.Payload), a.OccurredAtUtc));
        TypedLedgerSweep.Plan(rows, new Dictionary<Guid, int> { [LogGuid] = 2 }, Now.AddDays(-7), 25).Should().BeEmpty();
    }

    // ── L1 — a failure older than the look-back is named once ───────────────────────────────────────

    [Fact]
    public async Task A_failure_older_than_the_look_back_gets_one_warning_naming_the_record_and_is_never_retried()
    {
        var repo = SeededRepo();
        repo.OnAddFarmOperation = () => throw new InvalidOperationException("simulated derivation failure");
        (await CreateHandler(repo, AiAnswer).HandleAsync(CreateCommand(SavedContent, AiJobGuid))).IsSuccess.Should().BeTrue();
        repo.OnAddFarmOperation = null;
        var logger = new ListLogger<TypedLedgerRederivation>();
        var sweepStep = new TypedLedgerRederivation(repo, new LedgerDerivationService(repo), new Ids(), new FixedClock(Now), logger);

        (await sweepStep.GiveUpTooOldAsync(LogGuid, SweepStamp, CancellationToken.None)).Should().Be(TypedLedgerRepair.GaveUp);
        (await sweepStep.GiveUpTooOldAsync(LogGuid, SweepStamp, CancellationToken.None)).Should().Be(TypedLedgerRepair.GaveUp);
        (await sweepStep.RepairIfOwedAsync(LogGuid, SweepStamp, CancellationToken.None)).Should().Be(TypedLedgerRepair.GaveUp);

        logger.Entries.Where(e => e.Level == LogLevel.Warning).Should().ContainSingle()
            .Which.Message.Should().Contain(LogGuid.ToString()).And.Contain("older than the repair look-back");
        logger.Entries.Should().NotContain(e => e.Level == LogLevel.Error);
        Marks(repo, TypedLedgerMark.GaveUpAction).Should().Equal(1);
        repo.CapturedOperations.Should().BeEmpty("it is not retried");
    }

    [Fact]
    public async Task Giving_up_on_a_record_that_is_not_owed_does_nothing()
    {
        var repo = SeededRepo();
        (await CreateHandler(repo, AiAnswer).HandleAsync(CreateCommand(SavedContent, AiJobGuid))).IsSuccess.Should().BeTrue();
        var logger = new ListLogger<TypedLedgerRederivation>();

        var outcome = await new TypedLedgerRederivation(repo, new LedgerDerivationService(repo), new Ids(), new FixedClock(Now), logger)
            .GiveUpTooOldAsync(LogGuid, SweepStamp, CancellationToken.None);

        outcome.Should().Be(TypedLedgerRepair.NotOwed);
        logger.Entries.Should().BeEmpty();
        Marks(repo, TypedLedgerMark.GaveUpAction).Should().BeEmpty();
    }

    // ── M3 — the repair of a create applies the maker's closed work kinds ───────────────────────────

    [Fact]
    public async Task The_repair_of_a_create_leaves_a_kind_closed_to_its_maker_underived_as_the_create_does()
    {
        var worker = Guid.Parse("b1d00000-0000-0000-0000-0000000000aa");
        var repo = SeededRepo();
        repo.SetMembership(FarmGuid, worker, AppRole.Worker);
        const string saved = """
        {"schema":1,
         "inputs":[{"id":"in-1","productName":"Sulphur"}],
         "irrigation":[{"id":"w-1","method":"drip","durationHours":2}]}
        """;
        repo.OnAddFarmOperation = () => throw new InvalidOperationException("simulated derivation failure");
        (await CreateHandler(repo, AiAnswer).HandleAsync(
            CreateCommand(saved, AiJobGuid) with { OperatorUserId = worker, RequestedByUserId = worker })).IsSuccess.Should().BeTrue();
        repo.OnAddFarmOperation = null;
        repo.CapturedOperations.Should().BeEmpty();
        repo.CapturedIrrigations.Should().BeEmpty();

        // The farm's registrant has left this worker water only (WorkKindGate reads his seat when the repair runs).
        repo.SetWorkKinds(FarmGuid, worker, WorkKinds.Irrigation);

        (await Repair(repo).RepairIfOwedAsync(LogGuid, SweepStamp, CancellationToken.None)).Should().Be(TypedLedgerRepair.Repaired);

        repo.CapturedIrrigations.Should().ContainSingle("water is a kind he may record");
        repo.CapturedIrrigations.Single().DurationHours.Should().Be(2m);
        repo.CapturedOperations.Should().BeEmpty("inputs are closed to the record's maker, so the repair leaves them underived, as the create would");
        repo.CapturedInputItems.Should().BeEmpty();
    }

    [Fact]
    public async Task The_repair_of_an_unlimited_makers_create_derives_every_kind()
    {
        var repo = SeededRepo();
        const string saved = """{"schema":1,"inputs":[{"id":"in-1","productName":"Sulphur"}],"irrigation":[{"id":"w-1","durationHours":2}]}""";
        repo.OnAddFarmOperation = () => throw new InvalidOperationException("simulated derivation failure");
        (await CreateHandler(repo, AiAnswer).HandleAsync(CreateCommand(saved, AiJobGuid))).IsSuccess.Should().BeTrue();
        repo.OnAddFarmOperation = null;

        (await Repair(repo).RepairIfOwedAsync(LogGuid, SweepStamp, CancellationToken.None)).Should().Be(TypedLedgerRepair.Repaired);

        repo.CapturedOperations.Should().ContainSingle();
        repo.CapturedIrrigations.Should().ContainSingle();
    }

    // ── M4 — a repair says what it did not restore ──────────────────────────────────────────────────

    [Fact]
    public async Task A_repair_logs_one_line_naming_what_it_did_not_restore()
    {
        var repo = SeededRepo();
        repo.OnAddFarmOperation = () => throw new InvalidOperationException("simulated derivation failure");
        (await CreateHandler(repo, AiAnswer).HandleAsync(CreateCommand(SavedContent, AiJobGuid))).IsSuccess.Should().BeTrue();
        repo.OnAddFarmOperation = null;
        var logger = new ListLogger<TypedLedgerRederivation>();

        (await new TypedLedgerRederivation(repo, new LedgerDerivationService(repo), new Ids(), new FixedClock(Now), logger)
            .RepairIfOwedAsync(LogGuid, SweepStamp, CancellationToken.None)).Should().Be(TypedLedgerRepair.Repaired);

        var said = logger.Entries.Where(e => e.Message.Contains("NOT restored")).ToList();
        said.Should().ContainSingle();
        said[0].Level.Should().Be(LogLevel.Information);
        said[0].Message.Should().Contain(LogGuid.ToString())
            .And.Contain("typed rows only")
            .And.Contain("weather stamp")
            .And.Contain("day-score rebuild")
            .And.Contain("input-use facts");
    }
}
