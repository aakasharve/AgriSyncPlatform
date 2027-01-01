// spec: farmer-experiments-fis-2026-11-30 (FIS build plan rev 2, Task S3; D-208 who may start; CTO call 5 who may read)
// The nine experiment handlers over an in-memory store: who may start (the owner tier only since r18 F1), who may record (a seat with निरीक्षण नोंदवणे
// on the plot, under his own name), who may govern (creator or owner seat), the plot scope, a paused seat, the reading's id rule, the review rows (the
// latest wins), and that a missed plan day is never filled in. Every refusal is asserted by its CODE.
using AgriSync.BuildingBlocks.Abstractions;
using AgriSync.SharedKernel.Contracts.Ids;
using AgriSync.SharedKernel.Contracts.Roles;
using FluentAssertions;
using ShramSafal.Application.Ports;
using ShramSafal.Application.Services;
using ShramSafal.Application.UseCases.Experiments;
using ShramSafal.Domain.Audit;
using ShramSafal.Domain.Experiments;
using ShramSafal.Domain.Farms;
using ShramSafal.Domain.Tests.Work.Handlers;
using ShramSafal.Infrastructure.AI.Fis;
using Xunit;

namespace ShramSafal.Domain.Tests.Experiments;

public sealed class ExperimentHandlerTests
{
    private static readonly Guid OwnerId = Guid.Parse("11111111-1111-4111-8111-111111111111");
    private static readonly Guid CoOwnerId = Guid.Parse("22222222-2222-4222-8222-222222222222");
    private static readonly Guid MukadamId = Guid.Parse("33333333-3333-4333-8333-333333333333");
    private static readonly Guid MukadamOnId = Guid.Parse("44444444-4444-4444-8444-444444444444");
    private static readonly Guid ChosenId = Guid.Parse("55555555-5555-4555-8555-555555555555");
    private static readonly Guid PausedId = Guid.Parse("66666666-6666-4666-8666-666666666666");
    private static readonly Guid WorkerOffId = Guid.Parse("77777777-7777-4777-8777-777777777777");
    private static readonly Guid WorkerOnId = Guid.Parse("88888888-8888-4888-8888-888888888888");
    // spec: r18-build-plan-2026-12-31 (F1) - a मुकादम the owner did not give निरीक्षण नोंदवणे, and a कामगार who may see experiments but not record.
    private static readonly Guid MukadamNoRecordId = Guid.Parse("99999999-9999-4999-8999-999999999991");
    private static readonly Guid WorkerSeeOnlyId = Guid.Parse("99999999-9999-4999-8999-999999999992");
    private static readonly Guid FarmGuid = Guid.Parse("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
    private static readonly Guid PlotGuid = Guid.Parse("cccccccc-cccc-4ccc-8ccc-cccccccccccc");
    private static readonly Guid OtherPlot = Guid.Parse("cccccccc-cccc-4ccc-8ccc-cccccccccc02");
    private static readonly DateTime Created = new(2026, 11, 20, 6, 0, 0, DateTimeKind.Utc);
    private static readonly DateTime Now = new(2026, 12, 1, 9, 30, 0, DateTimeKind.Utc);
    private static readonly AiStamp Stamp = new("fis-observation.v1", new string('b', 64), "gemini-3.5-flash-lite");

    private const string Draft = """
        {"protocolSchema":1,"title":"आंबवलेल्या सोयाबीनचा परिणाम","objectives":[{"id":"O1","text":"मण्यांचं वजन"}],
         "criteria":[{"id":"C1","text":"शंभर मण्यांचं वजन"}],
         "plan":[{"id":"p1","day":0,"when":null,"what":"वजन","how":"","unit":"ग्रॅम","evidence":["meas"],"criteria":["C1"],"fromLogs":false},
                 {"id":"p2","day":3,"when":null,"what":"वजन","how":"","unit":"ग्रॅम","evidence":["meas"],"criteria":["C1"],"fromLogs":false}]}
        """;

    private sealed class Clock(DateTime now) : IClock
    {
        public DateTime UtcNow { get; } = now;
    }

    private sealed class Entitlement : IEntitlementPolicy
    {
        public Task<EntitlementDecision> EvaluateAsync(UserId userId, FarmId farmId, PaidFeature feature, CancellationToken ct = default) =>
            Task.FromResult(new EntitlementDecision(true, EntitlementReason.Allowed, null));
    }

    /// <summary>The number rule as lane A will apply it: a measurement is kept only when its value is in his words.</summary>
    private sealed class Guard : IFisReadingGuard
    {
        public FisReading Clean(string saidWords, FisReading reading, IReadOnlyCollection<string> planUnits) =>
            reading with { Measurements = reading.Measurements.Where(m => saidWords.Contains(m.Value, StringComparison.Ordinal)).ToList() };
    }

    private sealed class Repo : StubShramSafalRepository
    {
        public Farm TheFarm { get; } = Farm.Create(FarmGuid, "Patil Farm", OwnerId, Created);
        public List<Plot> Plots { get; } = [Plot.Create(PlotGuid, FarmGuid, "G7", 0.5m, Created), Plot.Create(OtherPlot, FarmGuid, "G8", 1m, Created)];
        public Dictionary<Guid, FarmAccess> Access { get; } = new()
        {
            [OwnerId] = new FarmAccess(AppRole.PrimaryOwner, MembershipStatus.Active, IsRegistrant: true, StoredPermissions: null),
            [CoOwnerId] = new FarmAccess(AppRole.SecondaryOwner, MembershipStatus.Active, IsRegistrant: false, StoredPermissions: null),
            [MukadamId] = new FarmAccess(AppRole.Mukadam, MembershipStatus.Active, IsRegistrant: false, StoredPermissions: null),
            [MukadamOnId] = new FarmAccess(AppRole.Mukadam, MembershipStatus.Active, IsRegistrant: false, StoredPermissions: null, MayStartExperiments: true),
            [ChosenId] = new FarmAccess(
                AppRole.Mukadam, MembershipStatus.Active, IsRegistrant: false, StoredPermissions: null, PlotScope: MembershipPlotScope.ChosenPlots,
                ScopePlotIds: [OtherPlot], MayStartExperiments: true),
            [PausedId] = new FarmAccess(AppRole.SecondaryOwner, MembershipStatus.Suspended, IsRegistrant: false, StoredPermissions: null),
            [WorkerOffId] = new FarmAccess(AppRole.Worker, MembershipStatus.Active, IsRegistrant: false, StoredPermissions: null),
            // The row migration AddSeatRights leaves for a कामगार whose old प्रयोग switch was on: प्रयोग बघणे and निरीक्षण नोंदवणे.
            [WorkerOnId] = new FarmAccess(
                AppRole.Worker, MembershipStatus.Active, IsRegistrant: false, StoredPermissions: null, MayStartExperiments: true,
                SeesExperimentsRight: true, RecordsObservationsRight: true),
            [MukadamNoRecordId] = new FarmAccess(
                AppRole.Mukadam, MembershipStatus.Active, IsRegistrant: false, StoredPermissions: null, RecordsObservationsRight: false),
            [WorkerSeeOnlyId] = new FarmAccess(
                AppRole.Worker, MembershipStatus.Active, IsRegistrant: false, StoredPermissions: null, SeesExperimentsRight: true, RecordsObservationsRight: false),
        };

        public List<AuditEvent> Audit { get; } = [];
        public int Saves { get; private set; }

        public override Task<Farm?> GetFarmByIdAsync(Guid farmId, CancellationToken ct = default) =>
            Task.FromResult<Farm?>(TheFarm.Id.Value == farmId ? TheFarm : null);

        public override Task<Plot?> GetPlotByIdAsync(Guid plotId, CancellationToken ct = default) => Task.FromResult(Plots.FirstOrDefault(p => p.Id == plotId));

        public override Task<AppRole?> GetUserRoleForFarmAsync(Guid farmId, Guid userId, CancellationToken ct = default) =>
            Task.FromResult<AppRole?>(Access.TryGetValue(userId, out var a) && a.Status == MembershipStatus.Active ? a.Role : null);

        public override Task<FarmAccess?> GetFarmAccessForUserAsync(Guid farmId, Guid userId, CancellationToken ct = default) =>
            Task.FromResult(farmId == FarmGuid && Access.TryGetValue(userId, out var a) ? a : null);

        public override Task AddAuditEventAsync(AuditEvent auditEvent, CancellationToken ct = default)
        {
            Audit.Add(auditEvent);
            return Task.CompletedTask;
        }

        public override Task SaveChangesAsync(CancellationToken ct = default)
        {
            Saves++;
            return Task.CompletedTask;
        }
    }

    private sealed class Store : IExperimentStore
    {
        public Dictionary<Guid, Experiment> Experiments { get; } = new();
        public List<ExperimentVersion> Versions { get; } = [];
        public List<ExperimentAnswer> Answers { get; } = [];
        public Dictionary<Guid, ExperimentObservation> Observations { get; } = new();
        public Dictionary<Guid, ExperimentObservationReading> Readings { get; } = new();
        public List<ExperimentObservationReview> Reviews { get; } = [];

        public Task<Experiment?> GetAsync(Guid experimentId, CancellationToken ct = default) => Task.FromResult(Experiments.GetValueOrDefault(experimentId));

        public Task AddAsync(Experiment experiment, CancellationToken ct = default)
        {
            Experiments.Add(experiment.Id, experiment);
            return Task.CompletedTask;
        }

        public Task AddVersionAsync(ExperimentVersion version, CancellationToken ct = default)
        {
            Versions.Add(version);
            return Task.CompletedTask;
        }

        public Task AddAnswerAsync(ExperimentAnswer answer, CancellationToken ct = default)
        {
            Answers.Add(answer);
            return Task.CompletedTask;
        }

        public Task AddObservationAsync(ExperimentObservation observation, ExperimentObservationReading? reading, CancellationToken ct = default)
        {
            Observations.Add(observation.Id, observation);
            if (reading is not null)
            {
                Readings.Add(observation.Id, reading);
            }

            return Task.CompletedTask;
        }

        public Task AddReadingAsync(ExperimentObservationReading reading, CancellationToken ct = default)
        {
            Readings.Add(reading.ObservationId, reading);
            return Task.CompletedTask;
        }

        public Task AddReviewAsync(ExperimentObservationReview review, CancellationToken ct = default)
        {
            Reviews.Add(review);
            return Task.CompletedTask;
        }

        public Task AddLogLinkAsync(ExperimentLogLink link, CancellationToken ct = default) => Task.CompletedTask;

        public Task<ExperimentObservation?> GetObservationAsync(Guid observationId, CancellationToken ct = default) =>
            Task.FromResult(Observations.GetValueOrDefault(observationId));

        public Task<ExperimentObservationReading?> GetReadingAsync(Guid observationId, CancellationToken ct = default) =>
            Task.FromResult(Readings.GetValueOrDefault(observationId));

        public Task<ExperimentRows> GetOfFarmsAsync(IReadOnlyCollection<Guid> farmIds, CancellationToken ct = default) => throw new NotSupportedException();

        public Task<IReadOnlyList<Experiment>> GetRunningOnPlotAsync(Guid farmId, Guid plotId, CancellationToken ct = default) => throw new NotSupportedException();

        public Task<IReadOnlyDictionary<Guid, ExperimentObservationPlace>> GetObservationPlacesAsync(
            IReadOnlyCollection<Guid> observationIds, CancellationToken ct = default) => throw new NotSupportedException();
    }

    private sealed class World
    {
        public Repo Repo { get; } = new();
        public Store Store { get; } = new();
        private readonly Clock clock = new(Now);
        private readonly Entitlement entitlement = new();
        private IFisReadingGuard guard = new Guard();

        /// <summary>The number rule these handlers ask; the stand-in above unless a test brings the real one.</summary>
        public IFisReadingGuard NumberRule { set => guard = value; }

        public static ExperimentCaller As(Guid userId) => new(userId, "cmd-1", "1.0.18", "device-1");

        public Task<AgriSync.BuildingBlocks.Results.Result<ExperimentResult>> Create(Guid by, Guid? id = null, Guid? plotId = null) =>
            new CreateExperimentHandler(Repo, Store, entitlement, clock).HandleAsync(
                new CreateExperimentCommand(
                    id ?? Guid.NewGuid(), FarmGuid, plotId ?? PlotGuid, null, "मला असं वाटतं की आंबवलेलं सोयाबीन दिलं तर वजन वाढेल.", IdeaMode.Voice,
                    StartKind.Now, Now.AddMinutes(-5), As(by)));

        public Task<AgriSync.BuildingBlocks.Results.Result<ExperimentResult>> Answer(Guid experimentId, Guid by) =>
            new SaveExperimentAnswerHandler(Repo, Store, entitlement, clock).HandleAsync(
                new SaveExperimentAnswerCommand(
                    Guid.NewGuid(), experimentId, "dose", """{"key":"dose","text":"किती दिलं?"}""", QuestionSource.Bank, null, null, "दोन किलो",
                    AnswerMode.Voice, null, Now.AddMinutes(-1), As(by)));

        public Task<AgriSync.BuildingBlocks.Results.Result<ExperimentResult>> Confirm(Guid experimentId, Guid by, Guid? versionId = null) =>
            new ConfirmExperimentHandler(Repo, Store, entitlement, clock).HandleAsync(
                new ConfirmExperimentCommand(versionId ?? Guid.NewGuid(), experimentId, Draft, new DateOnly(2026, 12, 1), true, null, As(by)));

        public Task<AgriSync.BuildingBlocks.Results.Result<ExperimentResult>> Plan(Guid experimentId, Guid by, int baseVersionNo = 1) =>
            new UpdateExperimentPlanHandler(Repo, Store, entitlement, clock).HandleAsync(
                new UpdateExperimentPlanCommand(
                    Guid.NewGuid(), experimentId, baseVersionNo,
                    """[{"id":"p1","day":5,"when":null,"what":"वजन","how":"","unit":"ग्रॅम","evidence":["meas"],"criteria":["C1"],"fromLogs":false}]""",
                    "पाचव्या दिवशी", As(by)));

        public Task<AgriSync.BuildingBlocks.Results.Result<ExperimentResult>> Observe(
            Guid experimentId, Guid by, Outcome? outcome = Outcome.Up, string said = "शंभर मण्यांचं वजन ३४८ ग्रॅम आलं", FisReading? reading = null,
            bool reviewed = false, Guid? observationId = null, bool withGuard = true, string? followUp = null) =>
            new AddExperimentObservationHandler(Repo, Store, entitlement, clock, withGuard ? guard : null).HandleAsync(
                new AddExperimentObservationCommand(
                    observationId ?? Guid.NewGuid(), experimentId, "p2", 3, Now.AddMinutes(-2), said, SaidMode.Voice, outcome, followUp, reading, reviewed,
                    reading is null ? null : Stamp, As(by)));

        public Task<AgriSync.BuildingBlocks.Results.Result<ExperimentResult>> Structure(Guid experimentId, Guid observationId, Guid readingId, Guid by) =>
            new StructureExperimentObservationHandler(Repo, Store, entitlement, clock, guard).HandleAsync(
                new StructureExperimentObservationCommand(readingId, observationId, experimentId, Reading("३४८"), Stamp, As(by)));

        public Task<AgriSync.BuildingBlocks.Results.Result<ExperimentResult>> Review(Guid experimentId, Guid observationId, ReviewDecision decision, Guid by, DateTime at) =>
            new ReviewExperimentObservationHandler(Repo, Store, entitlement, clock).HandleAsync(
                new ReviewExperimentObservationCommand(Guid.NewGuid(), experimentId, observationId, decision, null, at, As(by)));

        public Task<AgriSync.BuildingBlocks.Results.Result<ExperimentResult>> Close(Guid experimentId, Guid by, Outcome outcome = Outcome.Same, Guid? closeId = null) =>
            new CloseExperimentHandler(Repo, Store, entitlement, clock).HandleAsync(
                new CloseExperimentCommand(closeId ?? Guid.NewGuid(), experimentId, CloseKind.Done, "फरक दिसला नाही.", InputMode.Voice, outcome, Now, As(by)));

        public async Task<Guid> Running(Guid by)
        {
            var id = Guid.NewGuid();
            (await Create(by, id)).IsSuccess.Should().BeTrue();
            (await Confirm(id, by)).IsSuccess.Should().BeTrue();
            return id;
        }
    }

    private static FisReading Reading(params string[] values) =>
        new(values.Select(v => new FisMeasurement("वजन", v, null, "ग्रॅम", "trial")).ToList(), null, "एक नोंद झाली.", null);

    [Fact]
    public async Task Owner_and_coowner_may_start()
    {
        var w = new World();

        foreach (var who in new[] { OwnerId, CoOwnerId })
        {
            var id = await w.Running(who);
            (await w.Answer(id, who)).IsSuccess.Should().BeTrue();
            w.Store.Experiments[id].Status.Should().Be(ExperimentStatus.Running);
            w.Store.Experiments[id].CreatedBy.Value.Should().Be(who);
        }

        w.Store.Versions.Should().HaveCount(2);
        w.Repo.Audit.Select(a => a.Action).Should().Contain(["ExperimentCreated", "ExperimentConfirmed", "ExperimentAnswerSaved"]);
    }

    [Fact]
    public async Task Mukadam_without_switch_cannot_start_but_may_observe()
    {
        var w = new World();
        var refused = await w.Create(MukadamId);
        refused.IsFailure.Should().BeTrue();
        refused.Error.Code.Should().Be("ShramSafal.ExperimentStartNotAllowed.Forbidden");
        w.Store.Experiments.Should().BeEmpty();

        var id = await w.Running(OwnerId);
        var observed = await w.Observe(id, MukadamId);

        observed.IsSuccess.Should().BeTrue();
        w.Store.Observations.Values.Single().ByUserId.Value.Should().Be(MukadamId);
    }

    // spec: r18-build-plan-2026-12-31 (F1) - only the owner tier starts an experiment: the old प्रयोग switch (or any seat right) grants no start,
    // to a मुकादम or a कामगार; the refusal keeps its own code. He still records on the owner's experiment.
    [Fact]
    public async Task Only_the_owner_tier_may_start_and_no_switch_grants_it()
    {
        var w = new World();
        foreach (var who in new[] { MukadamOnId, WorkerOnId, MukadamNoRecordId })
        {
            var refused = await w.Create(who);
            refused.Error.Code.Should().Be("ShramSafal.ExperimentStartNotAllowed.Forbidden");
        }

        w.Store.Experiments.Should().BeEmpty();

        // An experiment the owner started is not his to answer or confirm either (a start write), and he records on it as before.
        var owners = Guid.NewGuid();
        (await w.Create(OwnerId, owners)).IsSuccess.Should().BeTrue();
        (await w.Answer(owners, MukadamOnId)).Error.Code.Should().Be("ShramSafal.ExperimentStartNotAllowed.Forbidden");
        (await w.Confirm(owners, MukadamOnId)).Error.Code.Should().Be("ShramSafal.ExperimentStartNotAllowed.Forbidden");
        (await w.Confirm(owners, OwnerId)).IsSuccess.Should().BeTrue();
        (await w.Observe(owners, MukadamOnId)).IsSuccess.Should().BeTrue();
        w.Store.Answers.Should().BeEmpty();
    }

    // spec: r18-build-plan-2026-12-31 (F1) - निरीक्षण नोंदवणे is its own right: a seat that sees experiments but was not given it records nothing.
    [Fact]
    public async Task A_seat_without_the_record_right_sees_but_records_no_observation()
    {
        var w = new World();
        var id = await w.Running(OwnerId);

        (await w.Observe(id, MukadamNoRecordId)).Error.Code.Should().Be("ShramSafal.Forbidden");
        (await w.Observe(id, WorkerSeeOnlyId)).Error.Code.Should().Be("ShramSafal.Forbidden");
        w.Store.Observations.Should().BeEmpty();

        (await w.Observe(id, MukadamId)).IsSuccess.Should().BeTrue("a मुकादम holds it by default");
        (await w.Observe(id, CoOwnerId)).IsSuccess.Should().BeTrue("the owner tier always holds it");
        w.Store.Observations.Should().HaveCount(2);
    }

    [Fact]
    public async Task Chosen_plots_seat_outside_plot_is_refused()
    {
        var w = new World();
        (await w.Create(ChosenId)).Error.Code.Should().Be("ShramSafal.PlotScope.Forbidden");
        // r18 F1: on his own plot the start is still the owner tier's alone.
        (await w.Create(ChosenId, plotId: OtherPlot)).Error.Code.Should().Be("ShramSafal.ExperimentStartNotAllowed.Forbidden");

        var id = await w.Running(OwnerId);
        (await w.Observe(id, ChosenId)).Error.Code.Should().Be("ShramSafal.PlotScope.Forbidden");
        w.Store.Observations.Should().BeEmpty();
    }

    // spec: r18-build-plan-2026-12-31 (X4, D-242) - reads and writes agree: a कामगार who does not see प्रयोग (switched off) writes none of it.
    [Fact]
    public async Task Worker_with_switch_off_writes_nothing_on_an_experiment()
    {
        var w = new World();
        var id = await w.Running(OwnerId);

        (await w.Observe(id, WorkerOffId)).Error.Code.Should().Be("ShramSafal.Forbidden");
        (await w.Create(WorkerOffId)).Error.Code.Should().Be("ShramSafal.ExperimentStartNotAllowed.Forbidden");
        w.Store.Observations.Should().BeEmpty();
        w.Store.Experiments.Should().ContainSingle("only the owner's");

        // The same seat given प्रयोग बघणे and निरीक्षण नोंदवणे (what migration AddSeatRights carried from the old switch) records as before.
        (await w.Observe(id, WorkerOnId)).IsSuccess.Should().BeTrue();
        w.Store.Observations.Values.Single().ByUserId.Value.Should().Be(WorkerOnId);
    }

    [Fact]
    public async Task Paused_member_is_refused()
    {
        var w = new World();
        (await w.Create(PausedId)).Error.Code.Should().Be("ShramSafal.Forbidden");

        var id = await w.Running(OwnerId);
        (await w.Observe(id, PausedId)).Error.Code.Should().Be("ShramSafal.Forbidden");
        (await w.Close(id, PausedId)).Error.Code.Should().Be("ShramSafal.Forbidden");
        w.Store.Observations.Should().BeEmpty();
        w.Store.Experiments[id].Status.Should().Be(ExperimentStatus.Running);
    }

    [Fact]
    public async Task Non_creator_mukadam_cannot_change_plan_close_or_review()
    {
        var w = new World();
        var id = await w.Running(OwnerId);
        (await w.Observe(id, OwnerId)).IsSuccess.Should().BeTrue();
        var observationId = w.Store.Observations.Keys.Single();

        (await w.Plan(id, MukadamOnId)).Error.Code.Should().Be("ShramSafal.Forbidden");
        (await w.Close(id, MukadamOnId)).Error.Code.Should().Be("ShramSafal.Forbidden");
        (await w.Review(id, observationId, ReviewDecision.Keep, MukadamOnId, Now)).Error.Code.Should().Be("ShramSafal.Forbidden");

        w.Store.Versions.Should().ContainSingle();
        w.Store.Reviews.Should().BeEmpty();
        w.Store.Experiments[id].Status.Should().Be(ExperimentStatus.Running);

        // The co-owner governs; the plan change is version 2 and version 1 stays as it was.
        (await w.Plan(id, CoOwnerId)).Value!.VersionNo.Should().Be(2);
        w.Store.Versions[0].VersionNo.Should().Be(1);
        w.Store.Versions[0].ProtocolJson.Should().Contain("\"day\":3");
        w.Store.Versions[1].ProtocolJson.Should().Contain("\"day\":5");
    }

    [Fact]
    public async Task Structure_same_readingId_is_noop_other_readingId_is_conflict()
    {
        var w = new World();
        var id = await w.Running(OwnerId);
        (await w.Observe(id, MukadamId)).IsSuccess.Should().BeTrue();
        var observationId = w.Store.Observations.Keys.Single();
        var readingId = Guid.NewGuid();

        (await w.Structure(id, observationId, readingId, MukadamId)).IsSuccess.Should().BeTrue();
        var saves = w.Repo.Saves;
        (await w.Structure(id, observationId, readingId, MukadamId)).IsSuccess.Should().BeTrue();
        w.Repo.Saves.Should().Be(saves, "the same reading again writes nothing");

        (await w.Structure(id, observationId, Guid.NewGuid(), MukadamId)).Error.Code.Should().Be("ShramSafal.Experiment.Conflict");

        var reading = w.Store.Readings.Values.Single();
        reading.Id.Should().Be(readingId);
        reading.MeasurementCount.Should().Be(1, "३४८ is in his words");
        w.Store.Observations[observationId].ReviewedAtRecord.Should().BeFalse("a later reading is unreviewed (P1)");
    }

    [Fact]
    public async Task Reading_number_nobody_said_is_dropped_and_without_guard_none_is_kept()
    {
        var w = new World();
        var id = await w.Running(OwnerId);

        (await w.Observe(id, OwnerId, reading: Reading("३४८ ग्रॅम", "४००"), reviewed: true, said: "वजन ३४८ ग्रॅम आलं")).IsSuccess.Should().BeTrue();
        var kept = w.Store.Readings.Values.Single();
        kept.MeasurementCount.Should().Be(1);
        kept.MeasurementsJson.Should().Contain("३४८ ग्रॅम").And.NotContain("४००");
        w.Store.Observations[kept.ObservationId].ReviewedAtRecord.Should().BeTrue();

        (await w.Observe(id, OwnerId, reading: Reading("३४८ ग्रॅम"), reviewed: true, said: "वजन ३४८ ग्रॅम आलं", withGuard: false)).IsSuccess.Should().BeTrue();
        var unguarded = w.Store.Readings.Values.Single(r => r.Id != kept.Id);
        unguarded.MeasurementCount.Should().Be(0);
        unguarded.SathiLine.Should().BeNull();
    }

    // His main words carry no number; he said it when Sathi asked. The save check reads what Sathi read: both.
    private const string WeighedNoNumber = "आज शंभर मण्यांचं वजन केलं";
    private const string AnsweredWithTheNumber = """{"question":"किती भरलं?","answer":"३४८ ग्रॅम","mode":"voice"}""";

    [Fact]
    public async Task A_number_said_only_in_the_follow_up_answer_is_kept_with_the_observation()
    {
        var w = new World();
        var id = await w.Running(OwnerId);

        (await w.Observe(id, OwnerId, said: WeighedNoNumber, reading: Reading("३४८", "४००"), reviewed: true, followUp: AnsweredWithTheNumber))
            .IsSuccess.Should().BeTrue();

        var kept = w.Store.Readings.Values.Single();
        kept.MeasurementCount.Should().Be(1, "३४८ is in his answer; ४०० is in neither");
        kept.MeasurementsJson.Should().Contain("३४८").And.NotContain("४००");
        w.Store.Observations[kept.ObservationId].Said.Should().Be(WeighedNoNumber, "his main words are stored as he said them");
    }

    [Fact]
    public async Task A_number_said_only_in_the_follow_up_answer_is_kept_by_the_later_reading()
    {
        var w = new World();
        var id = await w.Running(OwnerId);
        (await w.Observe(id, MukadamId, said: WeighedNoNumber, followUp: AnsweredWithTheNumber)).IsSuccess.Should().BeTrue();
        var observationId = w.Store.Observations.Keys.Single();

        (await w.Structure(id, observationId, Guid.NewGuid(), MukadamId)).IsSuccess.Should().BeTrue();

        w.Store.Readings.Values.Single().MeasurementCount.Should().Be(1);
    }

    [Theory]
    [InlineData("""{"question":"३४८ भरलं का?","answer":"हो","mode":"chip"}""")]
    [InlineData("""{"question":"३४८ भरलं का?","answer":"","mode":"skip"}""")]
    [InlineData(null)]
    public async Task A_number_only_Sathi_asked_with_is_never_his(string? followUp)
    {
        var w = new World();
        var id = await w.Running(OwnerId);

        (await w.Observe(id, OwnerId, said: WeighedNoNumber, reading: Reading("३४८"), followUp: followUp)).IsSuccess.Should().BeTrue();
        w.Store.Readings.Values.Single().MeasurementCount.Should().Be(0);

        (await w.Observe(id, OwnerId, said: WeighedNoNumber, followUp: followUp)).IsSuccess.Should().BeTrue();
        var unread = w.Store.Observations.Keys.Single(k => !w.Store.Readings.ContainsKey(k));
        (await w.Structure(id, unread, Guid.NewGuid(), OwnerId)).IsSuccess.Should().BeTrue();
        w.Store.Readings[unread].MeasurementCount.Should().Be(0);
    }

    [Fact]
    public async Task The_real_number_rule_keeps_a_number_from_the_follow_up_answer()
    {
        var w = new World { NumberRule = new FisNormaliser(new FisQuestionBank()) };
        var id = await w.Running(OwnerId);

        (await w.Observe(id, OwnerId, said: WeighedNoNumber, reading: Reading("३४८"), followUp: AnsweredWithTheNumber)).IsSuccess.Should().BeTrue();

        w.Store.Readings.Values.Single().MeasurementCount.Should().Be(1);
    }

    [Fact]
    public async Task Review_keep_then_notThis_latest_wins()
    {
        var w = new World();
        var id = await w.Running(OwnerId);
        (await w.Observe(id, MukadamId)).IsSuccess.Should().BeTrue();
        var observationId = w.Store.Observations.Keys.Single();

        (await w.Review(id, observationId, ReviewDecision.Keep, OwnerId, Now.AddMinutes(-10))).IsSuccess.Should().BeTrue();
        (await w.Review(id, observationId, ReviewDecision.NotThis, OwnerId, Now.AddMinutes(-5))).IsSuccess.Should().BeTrue();

        w.Store.Reviews.Should().HaveCount(2, "every review is its own row, nothing overwritten");
        w.Store.Reviews.OrderBy(r => r.AtUtc).Last().Decision.Should().Be(ReviewDecision.NotThis);
        w.Store.Observations.Should().ContainKey(observationId, "notThis hides it, the row is kept");
    }

    [Fact]
    public async Task Missed_plan_day_has_no_observation_row_ever_created()
    {
        var w = new World();
        var id = await w.Running(OwnerId);
        (await w.Plan(id, OwnerId)).IsSuccess.Should().BeTrue();
        (await w.Close(id, OwnerId)).IsSuccess.Should().BeTrue();

        // Day 0 and day 3 (and then day 5) came and went with nothing recorded: no handler ever makes a row for them.
        w.Store.Observations.Should().BeEmpty();
        w.Store.Readings.Should().BeEmpty();
    }

    [Fact]
    public async Task Negative_unchanged_and_inconclusive_outcomes_save()
    {
        var w = new World();
        var id = await w.Running(OwnerId);

        foreach (var outcome in new[] { Outcome.Down, Outcome.Same, Outcome.Maybe, Outcome.Odd })
        {
            (await w.Observe(id, OwnerId, outcome)).IsSuccess.Should().BeTrue();
        }

        w.Store.Observations.Values.Select(o => o.Outcome).Should().BeEquivalentTo(new Outcome?[] { Outcome.Down, Outcome.Same, Outcome.Maybe, Outcome.Odd });

        var closeId = Guid.NewGuid();
        (await w.Close(id, OwnerId, Outcome.Down, closeId)).IsSuccess.Should().BeTrue();
        (await w.Close(id, OwnerId, Outcome.Down, closeId)).IsSuccess.Should().BeTrue("the same close again is answered as saved");
        w.Store.Experiments[id].FinalOutcome.Should().Be(Outcome.Down);
        (await w.Close(id, OwnerId, Outcome.Up)).Error.Code.Should().Be("ShramSafal.ExperimentNotRunning.Conflict");
    }

    [Fact]
    public async Task Change_before_its_experiment_exists_is_not_found()
    {
        var w = new World();
        (await w.Observe(Guid.NewGuid(), OwnerId)).Error.Code.Should().Be("ShramSafal.Experiment.NotFound");
    }
}
