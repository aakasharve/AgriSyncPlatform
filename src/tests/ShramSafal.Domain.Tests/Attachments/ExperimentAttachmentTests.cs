// spec: farmer-experiments-fis-2026-11-30 (Task S6) - a photo on an experiment observation (parent type "ExperimentObservation"): saved only on an
// observation that exists, is on the farm and is readable by the sender (its plot, and MayReadRecordOf its author); listed by the same rule.
using AgriSync.BuildingBlocks.Abstractions;
using AgriSync.SharedKernel.Contracts.Ids;
using AgriSync.SharedKernel.Contracts.Roles;
using FluentAssertions;
using ShramSafal.Application.Ports;
using ShramSafal.Application.Services;
using ShramSafal.Application.UseCases.Attachments.CreateAttachment;
using ShramSafal.Application.UseCases.Attachments.ListAttachmentsForEntity;
using ShramSafal.Domain.Attachments;
using ShramSafal.Domain.Common;
using ShramSafal.Domain.Experiments;
using ShramSafal.Domain.Farms;
using ShramSafal.Domain.Tests.Work.Handlers;
using Xunit;

namespace ShramSafal.Domain.Tests.Attachments;

public sealed class ExperimentAttachmentTests
{
    private static readonly DateTime Now = new(2026, 11, 30, 6, 0, 0, DateTimeKind.Utc);
    private static readonly Guid Farm = Guid.Parse("f6100000-0000-4000-8000-0000000000f1");
    private static readonly Guid OtherFarm = Guid.Parse("f6100000-0000-4000-8000-0000000000f2");
    private static readonly Guid PlotA = Guid.Parse("f6100000-0000-4000-8000-0000000000a1");
    private static readonly Guid PlotB = Guid.Parse("f6100000-0000-4000-8000-0000000000b1");
    private static readonly Guid Owner = Guid.Parse("f6100000-0000-4000-8000-000000000001");
    private static readonly Guid Mukadam = Guid.Parse("f6100000-0000-4000-8000-000000000002");
    private static readonly Guid Worker = Guid.Parse("f6100000-0000-4000-8000-000000000003");
    private static readonly Guid ObsA = Guid.Parse("f6100000-0000-4000-8000-0000000000c1");
    private static readonly Guid ObsB = Guid.Parse("f6100000-0000-4000-8000-0000000000c2");
    private static readonly Guid ObsElsewhere = Guid.Parse("f6100000-0000-4000-8000-0000000000c3");
    private static readonly Guid ObsByWorker = Guid.Parse("f6100000-0000-4000-8000-0000000000c4");

    private static (FakeRepo Repo, FakeExperiments Store) Seed()
    {
        var repo = new FakeRepo();
        repo.Seats[(Farm, Owner)] = new FarmAccess(AppRole.PrimaryOwner, MembershipStatus.Active, true, null);
        repo.Seats[(Farm, Mukadam)] = new FarmAccess(AppRole.Mukadam, MembershipStatus.Active, false, null,
            PlotScope: MembershipPlotScope.ChosenPlots, ScopePlotIds: [PlotA]);
        repo.Seats[(Farm, Worker)] = new FarmAccess(AppRole.Worker, MembershipStatus.Active, false, null);
        var store = new FakeExperiments();
        store.Places[ObsA] = new ExperimentObservationPlace(ObsA, Farm, PlotA, Owner);
        store.Places[ObsB] = new ExperimentObservationPlace(ObsB, Farm, PlotB, Owner);
        store.Places[ObsElsewhere] = new ExperimentObservationPlace(ObsElsewhere, OtherFarm, PlotA, Owner);
        store.Places[ObsByWorker] = new ExperimentObservationPlace(ObsByWorker, Farm, PlotA, Worker);
        return (repo, store);
    }

    private static CreateAttachmentCommand Photo(Guid actor, Guid observation, string type = "experimentObservation") =>
        new(Farm, observation, type, "obs.jpg", "image/jpeg", actor);

    private static CreateAttachmentHandler Create(FakeRepo repo, IExperimentStore? store) =>
        new(repo, new Ids(), new FixedClock(Now), store);

    [Fact]
    public async Task Photo_for_unknown_observation_is_ExperimentObservationNotFound()
    {
        var (repo, store) = Seed();
        var result = await Create(repo, store).HandleAsync(Photo(Owner, Guid.NewGuid()));
        result.IsSuccess.Should().BeFalse();
        result.Error.Should().Be(ShramSafalErrors.ExperimentObservationNotFound);
        repo.Attachments.Should().BeEmpty();
    }

    [Fact]
    public async Task Photo_for_observation_on_another_farm_is_Forbidden()
    {
        var (repo, store) = Seed();
        var result = await Create(repo, store).HandleAsync(Photo(Owner, ObsElsewhere));
        result.Error.Should().Be(ShramSafalErrors.Forbidden);
        repo.Attachments.Should().BeEmpty();
    }

    [Fact]
    public async Task Photo_on_an_observation_kept_from_him_is_RecordAudienceClosed()
    {
        var (repo, store) = Seed();
        (await Create(repo, store).HandleAsync(Photo(Worker, ObsA))).Error.Should().Be(ShramSafalErrors.RecordAudienceClosed, "the owner's observation, own-records-only seat");
        (await Create(repo, store).HandleAsync(Photo(Mukadam, ObsB))).Error.Should().Be(ShramSafalErrors.RecordAudienceClosed, "another plot's observation");
        repo.Attachments.Should().BeEmpty();
    }

    [Fact]
    public async Task Photo_on_a_readable_observation_is_saved_with_the_ExperimentObservation_parent()
    {
        var (repo, store) = Seed();
        var result = await Create(repo, store).HandleAsync(Photo(Mukadam, ObsA, type: "ExperimentObservation"));
        result.IsSuccess.Should().BeTrue(result.IsSuccess ? null : result.Error.Code);
        repo.Attachments.Should().ContainSingle().Which.LinkedEntityType.Should().Be(AttachmentParentRule.ExperimentObservationParent);
    }

    [Fact]
    public async Task Without_the_experiment_store_no_observation_photo_is_saved()
    {
        var (repo, _) = Seed();
        (await Create(repo, null).HandleAsync(Photo(Owner, ObsA))).IsSuccess.Should().BeFalse();
        repo.Attachments.Should().BeEmpty();
    }

    [Fact]
    public async Task List_attachments_for_experiment_observation_follows_the_same_rule()
    {
        var (repo, store) = Seed();
        repo.Attachments.Add(Attachment.Create(Guid.NewGuid(), new FarmId(Farm), ObsA, "ExperimentObservation", "a.jpg", "image/jpeg", new UserId(Owner), Now));
        repo.Attachments.Add(Attachment.Create(Guid.NewGuid(), new FarmId(Farm), ObsB, "ExperimentObservation", "b.jpg", "image/jpeg", new UserId(Owner), Now));

        async Task<int> CountAsync(Guid reader, Guid observation, IExperimentStore? withStore)
        {
            var result = await new ListAttachmentsForEntityHandler(repo, new FixedClock(Now), withStore)
                .HandleAsync(new ListAttachmentsForEntityQuery(observation, "experimentobservation", reader));
            result.IsSuccess.Should().BeTrue();
            return result.Value!.Count;
        }

        (await CountAsync(Mukadam, ObsA, store)).Should().Be(1, "his plot");
        (await CountAsync(Mukadam, ObsB, store)).Should().Be(0, "another plot");
        (await CountAsync(Worker, ObsA, store)).Should().Be(0, "own-records-only seat, the owner's observation");
        (await CountAsync(Owner, ObsB, store)).Should().Be(1);
        (await CountAsync(Owner, ObsA, null)).Should().Be(0, "a caller that passes no store sees no experiment photo (fail closed)");
    }

    // spec: r18-build-plan-2026-12-31 (X5, D-242) - reads and writes agree for experiment photos too: a seat that does not see शेतीतील प्रयोग
    // (a कामगार with प्रयोग switched off, FarmReadScope.SeesExperiments false) saves no photo on an observation, not even on his own, and is
    // refused with the same ShramSafal.Forbidden as ExperimentWriteGate (X4). Owner and Mukadam seats are unchanged.
    [Fact]
    public async Task Photo_on_an_observation_is_Forbidden_for_a_seat_that_does_not_see_experiments()
    {
        var (repo, store) = Seed();
        var refused = await Create(repo, store).HandleAsync(Photo(Worker, ObsByWorker));
        refused.IsSuccess.Should().BeFalse();
        refused.Error.Should().Be(ShramSafalErrors.Forbidden, "his own observation, but प्रयोग is switched off for his seat");
        repo.Attachments.Should().BeEmpty();

        (await Create(repo, store).HandleAsync(Photo(Mukadam, ObsA))).IsSuccess.Should().BeTrue("a Mukadam always sees प्रयोग");
        (await Create(repo, store).HandleAsync(Photo(Owner, ObsB))).IsSuccess.Should().BeTrue();
    }

    [Fact]
    public void Experiment_photo_is_not_read_by_a_seat_that_does_not_see_experiments()
    {
        var (repo, store) = Seed();
        var photo = Attachment.Create(Guid.NewGuid(), new FarmId(Farm), ObsByWorker, "ExperimentObservation", "w.jpg", "image/jpeg", new UserId(Worker), Now);
        var place = store.Places[ObsByWorker];
        bool Reads(Guid reader) =>
            AttachmentParentRule.MayRead(FarmReadScope.Of(Farm, repo.Seats[(Farm, reader)], Now), reader, photo, null, place);

        Reads(Worker).Should().BeFalse("his own observation's photo, but प्रयोग is switched off for his seat");
        Reads(Owner).Should().BeTrue();
        var photoA = Attachment.Create(Guid.NewGuid(), new FarmId(Farm), ObsA, "ExperimentObservation", "a.jpg", "image/jpeg", new UserId(Owner), Now);
        AttachmentParentRule.MayRead(FarmReadScope.Of(Farm, repo.Seats[(Farm, Mukadam)], Now), Mukadam, photoA, null, store.Places[ObsA])
            .Should().BeTrue("a Mukadam on his plot is unchanged");
    }

    private sealed class FixedClock(DateTime utcNow) : IClock
    {
        public DateTime UtcNow { get; } = utcNow;
    }

    private sealed class Ids : IIdGenerator
    {
        public Guid New() => Guid.NewGuid();
    }

    private sealed class FakeRepo : StubShramSafalRepository
    {
        public Dictionary<(Guid Farm, Guid User), FarmAccess> Seats { get; } = [];
        public List<Attachment> Attachments { get; } = [];

        public override Task<FarmAccess?> GetFarmAccessForUserAsync(Guid farmId, Guid userId, CancellationToken ct = default) =>
            Task.FromResult(Seats.TryGetValue((farmId, userId), out var a) ? a : null);

        public override Task<AppRole?> GetUserRoleForFarmAsync(Guid farmId, Guid userId, CancellationToken ct = default) =>
            Task.FromResult(Seats.TryGetValue((farmId, userId), out var a) ? (AppRole?)a.Role : null);

        public override Task<bool> IsUserMemberOfFarmAsync(Guid farmId, Guid userId, CancellationToken ct = default) =>
            Task.FromResult(Seats.ContainsKey((farmId, userId)));

        public override Task<List<Guid>> GetFarmIdsForUserAsync(Guid userId, CancellationToken ct = default) =>
            Task.FromResult(Seats.Keys.Where(k => k.User == userId).Select(k => k.Farm).Distinct().ToList());

        public override Task<List<Attachment>> GetAttachmentsForEntityAsync(Guid entityId, string entityType, CancellationToken ct = default) =>
            Task.FromResult(Attachments.Where(a => a.LinkedEntityId == entityId && a.LinkedEntityType == entityType).ToList());

        public override Task AddAttachmentAsync(Attachment attachment, CancellationToken ct = default)
        {
            Attachments.Add(attachment);
            return Task.CompletedTask;
        }
    }

    private sealed class FakeExperiments : IExperimentStore
    {
        public Dictionary<Guid, ExperimentObservationPlace> Places { get; } = [];

        public Task<IReadOnlyDictionary<Guid, ExperimentObservationPlace>> GetObservationPlacesAsync(
            IReadOnlyCollection<Guid> observationIds, CancellationToken ct = default) =>
            Task.FromResult<IReadOnlyDictionary<Guid, ExperimentObservationPlace>>(
                observationIds.Where(Places.ContainsKey).Distinct().ToDictionary(id => id, id => Places[id]));

        public Task<Experiment?> GetAsync(Guid experimentId, CancellationToken ct = default) => throw new NotSupportedException();
        public Task AddAsync(Experiment experiment, CancellationToken ct = default) => throw new NotSupportedException();
        public Task AddVersionAsync(ExperimentVersion version, CancellationToken ct = default) => throw new NotSupportedException();
        public Task AddAnswerAsync(ExperimentAnswer answer, CancellationToken ct = default) => throw new NotSupportedException();
        public Task AddObservationAsync(ExperimentObservation observation, ExperimentObservationReading? reading, CancellationToken ct = default) => throw new NotSupportedException();
        public Task AddReadingAsync(ExperimentObservationReading reading, CancellationToken ct = default) => throw new NotSupportedException();
        public Task AddReviewAsync(ExperimentObservationReview review, CancellationToken ct = default) => throw new NotSupportedException();
        public Task AddLogLinkAsync(ExperimentLogLink link, CancellationToken ct = default) => throw new NotSupportedException();
        public Task<ExperimentObservation?> GetObservationAsync(Guid observationId, CancellationToken ct = default) => throw new NotSupportedException();
        public Task<ExperimentObservationReading?> GetReadingAsync(Guid observationId, CancellationToken ct = default) => throw new NotSupportedException();
        public Task<ExperimentRows> GetOfFarmsAsync(IReadOnlyCollection<Guid> farmIds, CancellationToken ct = default) => throw new NotSupportedException();
        public Task<IReadOnlyList<Experiment>> GetRunningOnPlotAsync(Guid farmId, Guid plotId, CancellationToken ct = default) => throw new NotSupportedException();
    }
}
