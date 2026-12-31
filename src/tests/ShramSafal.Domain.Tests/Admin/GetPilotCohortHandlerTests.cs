// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan 2026-12-10, Task T1)
//
// The pilot cohort handler: a caller who is not a Platform seat is refused before anything is read (no cross-farm
// audit row); with no test account listed it answers the fail-closed reason, again before anything is read; otherwise
// it reads the rows once and counts them with PilotCohort. Made-up GUIDs only.

using AgriSync.BuildingBlocks.Results;
using AgriSync.SharedKernel.Contracts.Roles;
using FluentAssertions;
using ShramSafal.Application.Ports;
using ShramSafal.Application.UseCases.Admin.GetCompanyMis;
using ShramSafal.Application.UseCases.Admin.GetPilotOverview;
using ShramSafal.Domain.Farms;
using Xunit;

namespace ShramSafal.Domain.Tests.Admin;

public sealed class GetPilotCohortHandlerTests
{
    private static readonly Guid Admin = Guid.Parse("99999999-0000-0000-0000-0000000071c1");
    private static readonly Guid TestAccount = Guid.Parse("71c00000-0000-0000-0000-000000000099");
    private static readonly Guid Owner = Guid.Parse("71c00000-0000-0000-0000-0000000000a1");
    private static readonly Guid FarmId = Guid.Parse("71c00000-0000-0000-0000-0000000000f1");

    private static readonly PilotExclusions Listed =
        PilotExclusions.From(new CompanyMisExclusions(new HashSet<Guid> { TestAccount }), Array.Empty<string?>());

    [Fact]
    public async Task Refuses_a_non_platform_seat_before_reading()
    {
        var reader = new RecordingReader();
        var handler = new GetPilotCohortHandler(reader, Listed);

        var result = await handler.HandleAsync(new GetPilotCohortQuery(Admin, IsPlatformSeat: false));

        result.IsSuccess.Should().BeFalse();
        result.Error.Kind.Should().Be(ErrorKind.Forbidden);
        result.Error.Code.Should().Be(GetPilotCohortHandler.PlatformOnlyCode);
        reader.Calls.Should().Be(0, "nothing is read and no cross-farm audit row is written for a refused caller");
    }

    [Fact]
    public async Task Empty_exclusion_list_fails_closed_without_reading()
    {
        var reader = new RecordingReader();
        var handler = new GetPilotCohortHandler(
            reader, PilotExclusions.From(CompanyMisExclusions.None, new[] { "team-2026-12-08" }));

        var result = await handler.HandleAsync(new GetPilotCohortQuery(Admin, IsPlatformSeat: true));

        result.IsSuccess.Should().BeTrue();
        result.Value.Should().NotBeNull();
        result.Value!.NotMeasuredReason.Should().Be(PilotCohort.NoTestAccountsListed);
        result.Value.NotMeasuredReason.Should().Be("no_test_accounts_listed");
        result.Value.Farms.Should().BeNull();
        result.Value.ExcludedFarms.Should().BeNull();
        result.Value.RevokedCodes.Should().BeNull();
        reader.Calls.Should().Be(0, "with no test account listed no farm is read at all");
    }

    [Fact]
    public async Task Reads_once_and_counts_the_cohort()
    {
        var reader = new RecordingReader();
        var handler = new GetPilotCohortHandler(reader, Listed);

        var result = await handler.HandleAsync(new GetPilotCohortQuery(Admin, IsPlatformSeat: true));

        result.IsSuccess.Should().BeTrue();
        reader.Calls.Should().Be(1);
        reader.LastActor.Should().Be(Admin, "the cross-farm audit row names the admin");
        result.Value.Should().NotBeNull();
        result.Value!.NotMeasuredReason.Should().BeNull();
        result.Value.Farms!.Select(f => f.FarmId).Should().Equal(FarmId);
        result.Value.Farms![0].StartDay.Should().Be(new DateOnly(2026, 12, 9));
        result.Value.ExcludedFarms.Should().Be(0);
        result.Value.RevokedCodes.Should().Be(1);
    }

    private sealed class RecordingReader : IPilotRowsReader
    {
        public int Calls { get; private set; }
        public Guid? LastActor { get; private set; }

        public Task<PilotRows> ReadAsync(Guid adminUserId, CancellationToken ct = default)
        {
            Calls++;
            LastActor = adminUserId;
            // 04:30 UTC on 9 Dec = 10:00 India time.
            var codes = new[]
            {
                new PilotCodeRow(PilotCodeState.Redeemed, "pilot-2026-12-08", Owner, new DateTime(2026, 12, 9, 4, 30, 0, DateTimeKind.Utc)),
                new PilotCodeRow(PilotCodeState.Revoked, "pilot-2026-12-08", null, null),
                new PilotCodeRow(PilotCodeState.Issued, "pilot-2026-12-08", null, null),
            };
            var farms = new PilotFarmKeys(
                [new PilotFarmRow(FarmId, Owner, Guid.Parse("acc00000-0000-0000-0000-0000000000f1"),
                    new DateTime(2026, 12, 1, 4, 30, 0, DateTimeKind.Utc),
                    [new PilotMemberRow(Owner, AppRole.PrimaryOwner, MembershipStatus.Active)])],
                FarmsNotReadable: 0,
                LiveCountSkipped: false);
            return Task.FromResult(new PilotRows(codes, farms));
        }

        // The farm research page's one-farm read (T16) is not this handler's: reaching it is a fault.
        public Task<PilotRows> ReadForFarmAsync(Guid adminUserId, Guid farmId, CancellationToken ct = default) =>
            throw new NotSupportedException();
    }
}
