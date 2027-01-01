// spec: farmer-experiments-fis-2026-11-30 (FIS build plan rev 2, Task S5; CTO call 5 the read rule)
// The pull's experiments over in-memory rows: only experiments whose plot the seat covers; an own-records-only मुकादम sees the plan and only his own
// observations (no answers, no closing words of another); every observation carries its day and plan item (the phone skips one without a day); a
// work-log observation comes unreviewed with its log id; another farm's rows never travel. The start rule per farm follows D-208.
using AgriSync.SharedKernel.Contracts.Ids;
using AgriSync.SharedKernel.Contracts.Roles;
using FluentAssertions;
using ShramSafal.Application.Ports;
using ShramSafal.Application.Services;
using ShramSafal.Application.UseCases.Sync.PullSyncChanges;
using ShramSafal.Domain.Experiments;
using ShramSafal.Domain.Farms;
using ShramSafal.Domain.RecordPrivacy;
using Xunit;

namespace ShramSafal.Domain.Tests.Experiments;

public sealed class PullExperimentsTests
{
    private static readonly Guid Farm = Guid.Parse("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
    private static readonly Guid OtherFarm = Guid.Parse("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb");
    private static readonly Guid Plot = Guid.Parse("cccccccc-cccc-4ccc-8ccc-cccccccccccc");
    private static readonly Guid OtherPlot = Guid.Parse("cccccccc-cccc-4ccc-8ccc-cccccccccc02");
    private static readonly Guid Owner = Guid.Parse("11111111-1111-4111-8111-111111111111");
    private static readonly Guid Mukadam = Guid.Parse("33333333-3333-4333-8333-333333333333");
    private static readonly DateTime T0 = new(2026, 12, 1, 2, 30, 0, DateTimeKind.Utc);
    private static readonly Guid LogId = Guid.Parse("dddddddd-dddd-4ddd-8ddd-dddddddddddd");
    private static readonly AiStamp Stamp = new("fis-logfeed.v1", new string('c', 64), "gemini-3.5-flash-lite");

    private static Experiment Running(Guid farm, Guid plot)
    {
        var e = Experiment.Create(Guid.NewGuid(), new FarmId(farm), plot, null, "माझी कल्पना", IdeaMode.Voice, StartKind.Now, new UserId(Owner), T0).Value!;
        e.Confirm(
            Guid.NewGuid(), ExperimentProtocol.Create("""{"protocolSchema":1,"title":"चाचणी"}""").Value!, new DateOnly(2026, 12, 1), true, null,
            new UserId(Owner), T0.AddMinutes(1)).IsSuccess.Should().BeTrue();
        return e;
    }

    private static ExperimentObservation Observe(Experiment e, Guid by, ExperimentObservationSource source = ExperimentObservationSource.Farmer) =>
        ExperimentObservation.Record(
            Guid.NewGuid(), e, "p2", 3, source == ExperimentObservationSource.WorkLog ? "फवारणी केली" : "वजन ३४८ ग्रॅम", SaidMode.Voice, Outcome.Up, null,
            new UserId(by), T0.AddDays(3), T0.AddDays(3), source, source == ExperimentObservationSource.WorkLog ? LogId : null,
            reviewedAtRecord: false).Value!;

    private static FarmReadScope Scope(FarmAccess access) => FarmReadScope.Of(Farm, access, T0.AddDays(10))!;

    private static IReadOnlyList<ShramSafal.Application.UseCases.Experiments.ExperimentSyncDto> Pull(
        World world, FarmAccess access, Guid reader, params RestrictedRecord[] restricted)
    {
        var scopes = new Dictionary<Guid, FarmReadScope> { [Farm] = Scope(access) };
        return PullExperiments.Of(world.Rows, scopes, reader, RecordVisibility.For(reader, scopes, restricted));
    }

    private static readonly FarmAccess AllPlotsMukadam = new(AppRole.Mukadam, MembershipStatus.Active, IsRegistrant: false, StoredPermissions: null);

    private static readonly FarmAccess OwnerAccess = new(AppRole.PrimaryOwner, MembershipStatus.Active, IsRegistrant: true, StoredPermissions: null);

    private static readonly FarmAccess OwnRecordsMukadam = new(
        AppRole.Mukadam, MembershipStatus.Active, IsRegistrant: false, StoredPermissions: null, PlotScope: MembershipPlotScope.OwnWork);

    private static readonly FarmAccess ChosenPlotsMukadam = new(
        AppRole.Mukadam, MembershipStatus.Active, IsRegistrant: false, StoredPermissions: null, PlotScope: MembershipPlotScope.ChosenPlots,
        ScopePlotIds: [OtherPlot], MayStartExperiments: true);

    private sealed record World(ExperimentRows Rows, Experiment Mine, Experiment OnOtherPlot, Experiment OnOtherFarm, ExperimentObservation OwnersObs,
        ExperimentObservation MukadamsObs, ExperimentObservation LogObs);

    private static World Build()
    {
        var mine = Running(Farm, Plot);
        var otherPlot = Running(Farm, OtherPlot);
        var otherFarm = Running(OtherFarm, Plot);
        var ownersObs = Observe(mine, Owner);
        var mukadamsObs = Observe(mine, Mukadam);
        var logObs = Observe(mine, Owner, ExperimentObservationSource.WorkLog);
        var answer = ExperimentAnswer.Create(
            Guid.NewGuid(), mine, "dose", """{"key":"dose"}""", QuestionSource.Bank, null, null, "दोन किलो", AnswerMode.Voice, null, new UserId(Owner), T0, T0).Value!;
        mine.Close(Guid.NewGuid(), CloseKind.Done, "फरक दिसला नाही.", InputMode.Voice, Outcome.Same, new UserId(Owner), T0.AddDays(9)).IsSuccess.Should().BeTrue();
        var link = ExperimentLogLink.Create(Guid.NewGuid(), mine, LogId, FeedOutcome.Observation, logObs.Id, Stamp, T0.AddDays(3)).Value!;
        var rows = new ExperimentRows(
            [mine, otherPlot, otherFarm], [answer], [ownersObs, mukadamsObs, logObs, Observe(otherFarm, Owner)], [], [], [link]);
        return new World(rows, mine, otherPlot, otherFarm, ownersObs, mukadamsObs, logObs);
    }

    [Fact]
    public void Pull_never_sends_other_farm_or_other_plot_experiments()
    {
        var w = Build();

        var owner = Pull(w, OwnerAccess, Owner);
        owner.Select(e => e.Id).Should().BeEquivalentTo([w.Mine.Id, w.OnOtherPlot.Id], "another farm's experiment never travels");

        var chosen = Pull(w, ChosenPlotsMukadam, Mukadam);
        chosen.Select(e => e.Id).Should().Equal([w.OnOtherPlot.Id], "a chosen-plots seat reads only its plots");
    }

    [Fact]
    public void Own_records_only_mukadam_sees_plan_and_only_his_observations()
    {
        var w = Build();

        var dto = Pull(w, OwnRecordsMukadam, Mukadam).Single(e => e.Id == w.Mine.Id);

        dto.Versions.Should().ContainSingle().Which.VersionNo.Should().Be(1);
        dto.Status.Should().Be("done");
        dto.Observations.Select(o => o.Id).Should().Equal([w.MukadamsObs.Id]);
        dto.Answers.Should().BeNull("the owner's answers are his records");
        dto.Close.Should().NotBeNull();
        dto.Close!.Conclusion.Should().BeNull("the owner's closing words are his records");
        dto.LogLinks.Should().ContainSingle().Which.ObservationId.Should().BeNull("the link never names an observation he may not read");
    }

    [Fact]
    public void Mukadam_observation_carries_his_user_id_day_and_plan_item()
    {
        var w = Build();

        var dto = Pull(w, OwnerAccess, Owner).Single(e => e.Id == w.Mine.Id);

        var his = dto.Observations.Single(o => o.Id == w.MukadamsObs.Id);
        his.ByUserId.Should().Be(Mukadam);
        his.DayNumber.Should().Be(3);
        his.PlanItemId.Should().Be("p2");
        his.Said.Should().Be("वजन ३४८ ग्रॅम");
        his.Outcome.Should().Be("up");
        dto.Answers.Should().ContainSingle();
        dto.Close!.Conclusion.Should().Be("फरक दिसला नाही.");
    }

    [Fact]
    public void Work_log_observation_comes_unreviewed_with_its_log_id()
    {
        var w = Build();

        var dto = Pull(w, OwnerAccess, Owner).Single(e => e.Id == w.Mine.Id);

        var fed = dto.Observations.Single(o => o.Id == w.LogObs.Id);
        fed.Source.Should().Be("work_log");
        fed.DailyLogId.Should().Be(LogId);
        fed.ReviewedAtRecord.Should().BeFalse();
        fed.LatestReview.Should().BeNull();
        dto.LogLinks.Single().ObservationId.Should().Be(w.LogObs.Id);
    }

    [Fact]
    public void A_work_log_observation_and_its_link_follow_that_logs_visibility()
    {
        var w = Build();
        // The owner narrowed the log to "only me" after it was fed.
        var narrowed = new RestrictedRecord(
            RecordKinds.DailyLog, LogId, Farm, RecordAudience.OnlyMe, Owner, T0, T0.AddDays(4), new DateOnly(2026, 12, 4), Plot, null, [], []);

        var mukadam = Pull(w, AllPlotsMukadam, Mukadam, narrowed).Single(e => e.Id == w.Mine.Id);
        mukadam.Observations.Select(o => o.Id).Should().BeEquivalentTo([w.OwnersObs.Id, w.MukadamsObs.Id], "what people recorded themselves stays");
        mukadam.LogLinks.Should().BeEmpty("a log kept from him is not even named");

        var owner = Pull(w, OwnerAccess, Owner, narrowed).Single(e => e.Id == w.Mine.Id);
        owner.Observations.Select(o => o.Id).Should().Contain(w.LogObs.Id);
        owner.LogLinks.Should().ContainSingle();
    }

    // spec: r18-build-plan-2026-12-31 (F1) - the start rule is the owner tier's alone (a मुकादम with the old switch on may not start any more), and
    // each farm also says whether he may add an observation (निरीक्षण नोंदवणे), the same answer the observation write gives.
    [Fact]
    public void Start_rule_per_farm_is_the_owner_tier_and_the_record_rule_rides_with_it()
    {
        var mukadamNoRecord = AllPlotsMukadam with { RecordsObservationsRight = false };
        var mukadamSeesNothing = AllPlotsMukadam with { SeesExperimentsRight = false, RecordsObservationsRight = false };
        var rules = PullExperiments.StartRules(
            [Farm, OtherFarm, Guid.Empty, ThirdFarm, FourthFarm, FifthFarm],
            new Dictionary<Guid, FarmAccess?>
            {
                [Farm] = OwnRecordsMukadam,
                [OtherFarm] = ChosenPlotsMukadam,
                [ThirdFarm] = OwnerAccess,
                [FourthFarm] = mukadamNoRecord,
                [FifthFarm] = mukadamSeesNothing,
            },
            T0.AddDays(10));

        rules.Select(r => r.MayStart).Should().Equal([false, false, false, true, false, false]);
        rules.Select(r => r.MayRecord).Should().Equal([true, true, false, true, false, false]);
        // प्रयोग बघणे: a seat that sees but may not record still gets the प्रयोग place; one without the see right gets none.
        rules.Select(r => r.MaySee).Should().Equal([true, true, false, true, true, false]);
    }

    private static readonly Guid ThirdFarm = Guid.Parse("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0003");
    private static readonly Guid FourthFarm = Guid.Parse("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0004");
    private static readonly Guid FifthFarm = Guid.Parse("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0005");

    // spec: r18-build-plan-2026-12-31 (D-242) - a कामगार reads शेतीतील प्रयोग only when प्रयोग is switched on for him in माझी टीम.
    private static readonly Guid WorkerId = Guid.Parse("44444444-4444-4444-8444-444444444444");

    private static readonly FarmAccess WorkerSwitchOff = new(AppRole.Worker, MembershipStatus.Active, IsRegistrant: false, StoredPermissions: null);

    // r18 F1: the row migration AddSeatRights leaves for a कामगार whose old switch was on (प्रयोग बघणे and निरीक्षण नोंदवणे).
    private static readonly FarmAccess WorkerSwitchOn = new(
        AppRole.Worker, MembershipStatus.Active, IsRegistrant: false, StoredPermissions: null, MayStartExperiments: true,
        SeesExperimentsRight: true, RecordsObservationsRight: true);

    private static readonly FarmAccess WorkerSwitchOnChosenPlots = new(
        AppRole.Worker, MembershipStatus.Active, IsRegistrant: false, StoredPermissions: null, PlotScope: MembershipPlotScope.ChosenPlots,
        ScopePlotIds: [OtherPlot], MayStartExperiments: true, SeesExperimentsRight: true, RecordsObservationsRight: true);

    private static readonly FarmAccess CoOwnerSwitchOff = new(AppRole.SecondaryOwner, MembershipStatus.Active, IsRegistrant: false, StoredPermissions: null);

    [Fact]
    public void Worker_with_switch_off_reads_no_experiment()
    {
        var w = Build();

        Scope(WorkerSwitchOff).SeesExperiments.Should().BeFalse();
        Pull(w, WorkerSwitchOff, WorkerId).Should().BeEmpty("a कामगार without प्रयोग switched on reads none, not even the plan");
        ShramSafal.Application.UseCases.Experiments.ExperimentReadRule.MayReadHeader(Scope(WorkerSwitchOff), w.Mine).Should().BeFalse(
            "the single read and Sathi's context ask the same rule");
    }

    [Fact]
    public void Worker_with_switch_on_reads_covered_plots_only()
    {
        var w = Build();

        Scope(WorkerSwitchOn).SeesExperiments.Should().BeTrue();
        Pull(w, WorkerSwitchOn, WorkerId).Select(e => e.Id).Should().BeEquivalentTo([w.Mine.Id, w.OnOtherPlot.Id], "his farm's plots, never another farm's");
        Pull(w, WorkerSwitchOnChosenPlots, WorkerId).Select(e => e.Id).Should().Equal([w.OnOtherPlot.Id], "only the plots he covers");

        var dto = Pull(w, WorkerSwitchOn, WorkerId).Single(e => e.Id == w.Mine.Id);
        dto.Observations.Should().BeEmpty("he reads only his own records, and he recorded none");
        dto.Answers.Should().BeNull();
    }

    [Fact]
    public void Mukadam_and_owners_unchanged()
    {
        var w = Build();

        foreach (var (access, reader, who) in new[]
                 {
                     (AllPlotsMukadam, Mukadam, "a मुकादम without the switch"),
                     (OwnRecordsMukadam, Mukadam, "an own-records मुकादम without the switch"),
                     (CoOwnerSwitchOff, Owner, "a सहमालक without the switch"),
                     (OwnerAccess, Owner, "the primary owner"),
                 })
        {
            Scope(access).SeesExperiments.Should().BeTrue(who);
            Pull(w, access, reader).Select(e => e.Id).Should().BeEquivalentTo([w.Mine.Id, w.OnOtherPlot.Id], who);
        }
    }

    [Fact]
    public void Hand_built_scope_reads_as_before()
    {
        var w = Build();
        var handBuilt = new FarmReadScope(
            Farm, OwnRecordsOnly: true, SeeMoney: false, SeeWages: false, SeeAttendance: false, SeeTests: false, SeeCompliance: false,
            SeeFarmOverview: false, IsPrimaryAccountHolder: false, AccessChangedAtUtc: null);

        handBuilt.SeesExperiments.Should().BeTrue("a scope built outside Of keeps today's reads");
        ShramSafal.Application.UseCases.Experiments.ExperimentReadRule.MayReadHeader(handBuilt, w.Mine).Should().BeTrue();
    }
}
