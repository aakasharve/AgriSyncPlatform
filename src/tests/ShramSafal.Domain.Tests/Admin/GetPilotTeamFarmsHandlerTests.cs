// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2 2026-12-11, Task T14; decision A of 15 Dec)
//
// The Team records farm pickers' list: the farms the Pilot Overview counts as pilot farms, the excluded farms left out, ids only,
// through the overview's own pilot-farm read; a seat outside the Platform and an empty test-account list read nothing; "not known"
// is a reason, never an empty list. Made-up GUIDs only.

using AgriSync.BuildingBlocks.Results;
using AgriSync.SharedKernel.Contracts.Roles;
using FluentAssertions;
using ShramSafal.Application.Ports;
using ShramSafal.Application.UseCases.Admin.GetCompanyMis;
using ShramSafal.Application.UseCases.Admin.GetPilotOverview;
using ShramSafal.Application.UseCases.Admin.PilotTeamRecords;
using ShramSafal.Domain.Farms;
using Xunit;

namespace ShramSafal.Domain.Tests.Admin;

public sealed class GetPilotTeamFarmsHandlerTests
{
    private static readonly Guid Admin = Guid.Parse("99999999-0000-0000-0000-0000000714f0");
    private static readonly Guid TestAccount = Guid.Parse("714f0000-0000-0000-0000-000000000099");
    private static readonly Guid PilotOwner = Guid.Parse("714f0000-0000-0000-0000-0000000000a1");
    private static readonly Guid PlainOwner = Guid.Parse("714f0000-0000-0000-0000-0000000000a2");
    private static readonly Guid PilotFarm = Guid.Parse("714f0000-0000-0000-0000-0000000000f1");
    private static readonly Guid ExcludedFarm = Guid.Parse("714f0000-0000-0000-0000-0000000000f2");
    private static readonly Guid PlainFarm = Guid.Parse("714f0000-0000-0000-0000-0000000000f3");

    private static readonly PilotExclusions Listed =
        PilotExclusions.From(new CompanyMisExclusions(new HashSet<Guid> { TestAccount }), Array.Empty<string?>());

    private static GetPilotTeamFarmsHandler Handler(RecordingReader reader, PilotExclusions exclusions) =>
        new(new GetPilotCohortHandler(reader, exclusions));

    [Fact]
    public async Task Only_the_overviews_pilot_farms_come_back_ids_only()
    {
        var reader = new RecordingReader();

        var result = await Handler(reader, Listed).HandleAsync(new GetPilotTeamRecordsQuery(Admin, IsPlatformSeat: true));

        result.IsSuccess.Should().BeTrue(result.IsSuccess ? string.Empty : result.Error.Code);
        result.Value!.NotMeasuredReason.Should().BeNull();
        result.Value.Farms!.Select(f => f.FarmId).Should().Equal([PilotFarm],
            "the test account's farm is left out as the overview leaves it out; a farm whose owner never joined with a code is no pilot farm");
        reader.Calls.Should().Be(1, "the overview's one pilot-farm read");
        reader.LastActor.Should().Be(Admin, "its cross-farm audit row names the reader");
        typeof(PilotTeamFarmDto).GetProperties().Select(p => p.Name).Should().Equal(["FarmId"], "no name and no other field");
        typeof(PilotTeamFarmsDto).GetProperties().Select(p => p.Name).Should().Equal(["Farms", "NotMeasuredReason"]);
    }

    [Fact]
    public async Task With_no_test_account_listed_the_farms_are_not_known_and_nothing_is_read()
    {
        var reader = new RecordingReader();

        var result = await Handler(reader, PilotExclusions.From(CompanyMisExclusions.None, Array.Empty<string?>()))
            .HandleAsync(new GetPilotTeamRecordsQuery(Admin, IsPlatformSeat: true));

        result.IsSuccess.Should().BeTrue();
        (result.Value!.Farms, result.Value.NotMeasuredReason).Should().Be(
            ((IReadOnlyList<PilotTeamFarmDto>?)null, PilotCohort.NoTestAccountsListed), "not known is a reason, never an empty list");
        reader.Calls.Should().Be(0);
    }

    [Fact]
    public async Task A_seat_outside_the_platform_is_refused_and_reads_nothing()
    {
        var reader = new RecordingReader();

        var result = await Handler(reader, Listed).HandleAsync(new GetPilotTeamRecordsQuery(Admin, IsPlatformSeat: false));

        result.IsSuccess.Should().BeFalse();
        (result.Error.Kind, result.Error.Code).Should().Be((ErrorKind.Forbidden, GetPilotCohortHandler.PlatformOnlyCode));
        reader.Calls.Should().Be(0);
    }

    private sealed class RecordingReader : IPilotRowsReader
    {
        public int Calls { get; private set; }
        public Guid? LastActor { get; private set; }

        public Task<PilotRows> ReadAsync(Guid adminUserId, CancellationToken ct = default)
        {
            Calls++;
            LastActor = adminUserId;
            var at = new DateTime(2026, 12, 9, 4, 30, 0, DateTimeKind.Utc);
            var codes = new[]
            {
                new PilotCodeRow(PilotCodeState.Redeemed, "pilot-2026-12-08", PilotOwner, at),
                new PilotCodeRow(PilotCodeState.Redeemed, "pilot-2026-12-08", TestAccount, at),
            };
            PilotFarmRow Farm(Guid farm, Guid owner) =>
                new(farm, owner, Guid.Parse("acc00000-0000-0000-0000-0000000000f1"), at.AddDays(-8),
                    [new PilotMemberRow(owner, AppRole.PrimaryOwner, MembershipStatus.Active)]);
            var farms = new PilotFarmKeys(
                [Farm(PilotFarm, PilotOwner), Farm(ExcludedFarm, TestAccount), Farm(PlainFarm, PlainOwner)],
                FarmsNotReadable: 0,
                LiveCountSkipped: false);
            return Task.FromResult(new PilotRows(codes, farms));
        }

        public Task<PilotRows> ReadForFarmAsync(Guid adminUserId, Guid farmId, CancellationToken ct = default) =>
            throw new NotSupportedException("the pickers' list is the overview's whole-list read, never the one-farm read");
    }
}
