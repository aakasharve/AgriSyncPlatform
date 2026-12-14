// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2 2026-12-11, Task T17)
using AgriSync.BuildingBlocks.Abstractions;
using AgriSync.BuildingBlocks.Results;
using AgriSync.SharedKernel.Contracts.Roles;
using FluentAssertions;
using ShramSafal.Application.Ports;
using ShramSafal.Application.UseCases.Admin.GetCompanyMis;
using ShramSafal.Application.UseCases.Admin.GetPilotOverview;
using ShramSafal.Application.UseCases.Admin.PilotTeamRecords;
using ShramSafal.Domain.ControlRoom;
using ShramSafal.Domain.Farms;
using Xunit;

namespace ShramSafal.Domain.Tests.Admin;

/// <summary>
/// One farm starting profile and the handler that adds it: no answer without the farmer's yes (a no is a no with every answer
/// empty; an unknown is never a no), short words with limits, one current profile per farm (a correction is a new row of the same
/// farm, the old one stays), and only for a pilot farm, checked through the farm page's one-farm read after every cheaper check.
/// Made-up GUIDs and words only.
/// </summary>
public sealed class PilotFarmProfileTests
{
    private static readonly DateTime Now = new(2026, 12, 14, 6, 0, 0, DateTimeKind.Utc);
    private static readonly DateOnly Today = new(2026, 12, 14);
    private static readonly Guid Staff = Guid.Parse("7e170000-0000-4000-8000-00000000a5a1");
    private static readonly Guid FarmA = Guid.Parse("7e170000-0000-4000-8000-0000000000fa");
    private static readonly Guid OwnerA = Guid.Parse("7e170000-0000-4000-8000-0000000000a1");
    private static readonly Guid FarmB = Guid.Parse("7e170000-0000-4000-8000-0000000000fb");
    private static readonly Guid OwnerB = Guid.Parse("7e170000-0000-4000-8000-0000000000b1");
    private static readonly Guid TestFarm = Guid.Parse("7e170000-0000-4000-8000-0000000000f7");
    private static readonly Guid TestAccount = Guid.Parse("7e170000-0000-4000-8000-000000007e57");
    private static readonly Guid NotPilotFarm = Guid.Parse("7e170000-0000-4000-8000-0000000000f0");
    private static readonly Guid NoCodeOwner = Guid.Parse("7e170000-0000-4000-8000-0000000000c1");

    private static readonly PilotFarmProfileAnswers SomeAnswers = PilotFarmProfileAnswers.None with
    {
        AgeGroup = "Example: 40 to 50",
        MainCropAndStage = "Example: grapes, after pruning",
        WhyTheyTriedIt = "Example: wanted the workers' days written down.",
    };

    private static PilotFarmProfileDraft Draft(bool? yes = true, PilotFarmProfileAnswers? answers = null, DateOnly? on = null) =>
        new(FarmA, on ?? Today, yes, answers ?? SomeAnswers);

    [Fact]
    public async Task No_answers_without_the_farmers_yes()
    {
        // The row's own rule: a no keeps every answer empty, an unknown is never a no.
        PilotFarmProfile.Refusal(Draft(yes: false), Now).Should().Be(PilotFarmProfile.AnswersWithoutYes);
        PilotFarmProfile.Refusal(Draft(yes: false, answers: PilotFarmProfileAnswers.None with { WhyTheyTriedIt = "Example: liked it." }), Now)
            .Should().Be(PilotFarmProfile.AnswersWithoutYes, "the why words are an answer too");
        PilotFarmProfile.Refusal(Draft(yes: false, answers: PilotFarmProfileAnswers.None with { PhoneComfort = "   " }), Now)
            .Should().BeNull("blank words are no answer");
        PilotFarmProfile.Refusal(Draft(yes: null), Now).Should().Be(PilotFarmProfile.YesOrNoRequired, "not knowing is never a no");
        PilotFarmProfile.Refusal(Draft(yes: true, answers: PilotFarmProfileAnswers.None), Now).Should().Be(PilotFarmProfile.AnswersRequired);

        var no = PilotFarmProfile.Record(Guid.NewGuid(), Draft(yes: false, answers: PilotFarmProfileAnswers.None), Now, Staff, null);
        no.FarmerSaidYes.Should().BeFalse();
        no.Answers.Should().Be(PilotFarmProfileAnswers.None, "nothing about him is kept");
        PilotFarmProfile.FarmsWithProfile([no], Now.AddSeconds(1)).Should().Equal([FarmA], "a recorded no clears the check: he was asked");

        // Through the handler: refused before anything is read or written.
        var world = new World();
        var refused = await world.Handler().HandleAsync(Command(yes: false));
        refused.IsSuccess.Should().BeFalse();
        refused.Error.Code.Should().Be(PilotFarmProfile.AnswersWithoutYes);
        refused.Error.Kind.Should().Be(ErrorKind.Validation);
        world.Store.Rows.Should().BeEmpty();
        world.Rows.FarmReads.Should().Be(0, "a refused entry makes no cross-farm read and no audit row");

        var recordedNo = await world.Handler().HandleAsync(Command(yes: false, answers: PilotFarmProfileAnswers.None));
        recordedNo.IsSuccess.Should().BeTrue();
        recordedNo.Value!.FarmerSaidYes.Should().BeFalse();
        new[]
        {
            recordedNo.Value.AgeGroup, recordedNo.Value.PhoneComfort, recordedNo.Value.ReadingComfortAndLanguage, recordedNo.Value.MainCropAndStage,
            recordedNo.Value.PlotsUsed, recordedNo.Value.LabourDependency, recordedNo.Value.RecordsKeptBefore, recordedNo.Value.WhoManagesTheFarm,
            recordedNo.Value.NetworkAtTheFarm, recordedNo.Value.WhyTheyTriedIt,
        }.Should().OnlyContain(a => a == null);
    }

    [Fact]
    public async Task Correction_adds_a_row_and_keeps_the_old()
    {
        var world = new World();
        var handler = world.Handler();

        var first = await handler.HandleAsync(Command());
        first.IsSuccess.Should().BeTrue();

        var second = await handler.HandleAsync(Command(answers: SomeAnswers with { AgeGroup = "Example: 50 to 60" }));
        second.Error.Code.Should().Be(AddPilotFarmProfileHandler.ProfileAlreadyRecorded, "one current profile per farm: correct it instead");
        second.Error.Kind.Should().Be(ErrorKind.Conflict);

        var correction = await handler.HandleAsync(Command(answers: SomeAnswers with { AgeGroup = "Example: 50 to 60" }, replaces: first.Value!.ProfileId));
        correction.IsSuccess.Should().BeTrue();
        correction.Value!.ReplacesProfileId.Should().Be(first.Value.ProfileId);

        world.Store.Rows.Should().HaveCount(2, "nothing is changed or removed");
        world.Store.Rows[0].AgeGroup.Should().Be("Example: 40 to 50", "the old row stays as it was");
        var current = PilotFarmProfile.Current(world.Store.Rows, Now.AddSeconds(1));
        current.Should().ContainSingle().Which.AgeGroup.Should().Be("Example: 50 to 60");

        var again = await handler.HandleAsync(Command(replaces: first.Value.ProfileId));
        again.Error.Code.Should().Be(AddPilotFarmProfileHandler.ProfileAlreadyCorrected, "correct the newer row instead");
        var otherFarm = await handler.HandleAsync(Command(farm: FarmB, replaces: correction.Value.ProfileId));
        otherFarm.Error.Code.Should().Be(AddPilotFarmProfileHandler.ProfileOtherFarm);
        var missing = await handler.HandleAsync(Command(replaces: Guid.NewGuid()));
        missing.Error.Code.Should().Be(AddPilotFarmProfileHandler.ProfileNotFound);
        missing.Error.Kind.Should().Be(ErrorKind.NotFound);
        world.Store.Rows.Should().HaveCount(2);

        var self = () => PilotFarmProfile.Record(first.Value.ProfileId, Draft(), Now, Staff, first.Value.ProfileId);
        self.Should().Throw<ArgumentException>("a profile cannot replace itself");
    }

    [Fact]
    public void Answers_are_short_words_with_limits_and_a_real_day()
    {
        PilotFarmProfile.Refusal(Draft(answers: SomeAnswers with { PlotsUsed = new string('a', 100) }), Now).Should().BeNull();
        PilotFarmProfile.Refusal(Draft(answers: SomeAnswers with { PlotsUsed = new string('a', 101) }), Now)
            .Should().Be(PilotFarmProfile.AnswerTooLong);
        PilotFarmProfile.Refusal(Draft(answers: SomeAnswers with { NetworkAtTheFarm = $"  {new string('a', 100)}  " }), Now)
            .Should().BeNull("the limit is on the trimmed words");
        PilotFarmProfile.Refusal(Draft(answers: SomeAnswers with { WhyTheyTriedIt = new string('a', 500) }), Now).Should().BeNull();
        PilotFarmProfile.Refusal(Draft(answers: SomeAnswers with { WhyTheyTriedIt = new string('a', 501) }), Now)
            .Should().Be(PilotFarmProfile.WhyTriedTooLong);
        PilotFarmProfile.Refusal(Draft(on: Today.AddDays(1)), Now).Should().Be(PilotFarmProfile.DateInFuture);
        PilotFarmProfile.Refusal(Draft() with { RecordedOn = null }, Now).Should().Be(PilotFarmProfile.DateRequired);
        PilotFarmProfile.Refusal(Draft() with { FarmId = Guid.Empty }, Now).Should().Be(PilotFarmProfile.FarmRequired);

        var row = PilotFarmProfile.Record(Guid.NewGuid(), Draft(answers: SomeAnswers with { PhoneComfort = "  Example: calls only  ", PlotsUsed = " " }),
            Now, Staff, null);
        row.PhoneComfort.Should().Be("Example: calls only");
        row.PlotsUsed.Should().BeNull("a blank answer is not answered, never a no");
        row.EnteredByUserId.Should().Be(Staff);
        row.EnteredAtUtc.Should().Be(Now);
    }

    [Fact]
    public async Task Only_a_pilot_farm_gets_a_profile()
    {
        var world = new World();

        var notPilot = await world.Handler().HandleAsync(Command(farm: NotPilotFarm));
        notPilot.Error.Code.Should().Be(AddPilotFarmProfileHandler.FarmNotPilot);
        notPilot.Error.Kind.Should().Be(ErrorKind.NotFound);

        var test = await world.Handler().HandleAsync(Command(farm: TestFarm));
        test.Error.Code.Should().Be(AddPilotFarmProfileHandler.FarmLeftOut, "a team, test or demo farm is left out of the pilot");

        world.Store.Rows.Should().BeEmpty();
        world.Rows.FarmsRead.Should().Equal([NotPilotFarm, TestFarm], "only the farm named, one read each");

        var unlisted = new World { NoneListed = true };
        var notKnown = await unlisted.Handler().HandleAsync(Command());
        notKnown.Error.Code.Should().Be(AddPilotFarmProfileHandler.PilotFarmsNotKnown);
        unlisted.Rows.FarmReads.Should().Be(0, "with no test account listed nothing is read");
        unlisted.Store.Rows.Should().BeEmpty();

        var ok = await world.Handler().HandleAsync(Command(farm: FarmB));
        ok.IsSuccess.Should().BeTrue();
        ok.Value!.FarmId.Should().Be(FarmB);
    }

    private static AddPilotFarmProfileCommand Command(
        bool? yes = true, PilotFarmProfileAnswers? answers = null, Guid? farm = null, Guid? replaces = null) =>
        new(Staff, farm ?? FarmA, Today, yes, answers ?? SomeAnswers, replaces);

    private sealed class World
    {
        public bool NoneListed { get; init; }
        public MemoryStore Store { get; } = new();
        public RowsReader Rows { get; } = new();

        public AddPilotFarmProfileHandler Handler() => new(
            Store,
            Rows,
            PilotExclusions.From(
                NoneListed ? CompanyMisExclusions.None : new CompanyMisExclusions(new HashSet<Guid> { TestAccount }), Array.Empty<string?>()),
            new Clock());
    }

    private sealed class Clock : IClock
    {
        public DateTime UtcNow => Now;
    }

    /// <summary>The farm page's one-farm read: the codes, and the ONE farm asked for (none for a farm no one redeemed a code on).</summary>
    private sealed class RowsReader : IPilotRowsReader
    {
        private static readonly DateTime Joined = new(2026, 12, 2, 4, 0, 0, DateTimeKind.Utc);

        public List<Guid> FarmsRead { get; } = [];

        public int FarmReads => FarmsRead.Count;

        public Task<PilotRows> ReadAsync(Guid adminUserId, CancellationToken ct = default) =>
            throw new NotSupportedException("The profile route reads one farm, never every farm.");

        public Task<PilotRows> ReadForFarmAsync(Guid adminUserId, Guid farmId, CancellationToken ct = default)
        {
            FarmsRead.Add(farmId);
            var codes = new List<PilotCodeRow>
            {
                new(PilotCodeState.Redeemed, "pilot-2026-12-01", OwnerA, Joined),
                new(PilotCodeState.Redeemed, "pilot-2026-12-01", OwnerB, Joined),
                new(PilotCodeState.Redeemed, "pilot-2026-12-01", TestAccount, Joined),
            };
            var owner = farmId == FarmA ? OwnerA : farmId == FarmB ? OwnerB : farmId == TestFarm ? TestAccount : NoCodeOwner;
            var row = new PilotFarmRow(farmId, owner, Guid.NewGuid(), Joined, [new PilotMemberRow(owner, AppRole.PrimaryOwner, MembershipStatus.Active)]);
            return Task.FromResult(new PilotRows(codes, new PilotFarmKeys([row], 0, false)));
        }
    }

    private sealed class MemoryStore : IPilotFarmProfileStore
    {
        public List<PilotFarmProfile> Rows { get; } = [];

        public Task<PilotFarmProfile?> FindAsync(Guid profileId, CancellationToken ct) => Task.FromResult(Rows.SingleOrDefault(r => r.Id == profileId));

        public Task<bool> IsReplacedAsync(Guid profileId, CancellationToken ct) => Task.FromResult(Rows.Any(r => r.ReplacesProfileId == profileId));

        public Task<bool> FarmHasProfileAsync(Guid farmId, CancellationToken ct) => Task.FromResult(Rows.Any(r => r.FarmId == farmId));

        public Task<bool> TryAddAsync(PilotFarmProfile profile, CancellationToken ct)
        {
            Rows.Add(profile);
            return Task.FromResult(true);
        }

        public Task<IReadOnlyList<PilotFarmProfile>> ListForFarmsAsync(IReadOnlyCollection<Guid> farmIds, CancellationToken ct) =>
            Task.FromResult<IReadOnlyList<PilotFarmProfile>>(Rows.Where(r => farmIds.Contains(r.FarmId)).ToList());
    }
}
