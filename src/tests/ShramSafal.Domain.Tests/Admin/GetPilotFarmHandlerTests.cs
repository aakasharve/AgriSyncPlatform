// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2, frozen 11 Dec 2026; Tasks T16 and T11)
//
// The farm research page's pilot block through its handler, every reader a fake. Pilot farm P started Tuesday 2026-12-01 (its
// owner redeemed a pilot code that day); counted Thursday 2026-12-17 12:00 India time (pilot day 17). Made-up GUIDs and words only.

using System.Data.Common;
using AgriSync.BuildingBlocks.Abstractions;
using AgriSync.SharedKernel.Contracts.Roles;
using FluentAssertions;
using Microsoft.Extensions.Logging.Abstractions;
using ShramSafal.Application.Ports;
using ShramSafal.Application.UseCases.Admin.GetCompanyMis;
using ShramSafal.Application.UseCases.Admin.GetPilotOverview;
using ShramSafal.Domain.ControlRoom;
using ShramSafal.Domain.Farms;
using ShramSafal.Domain.Logs;
using Xunit;

namespace ShramSafal.Domain.Tests.Admin;

public sealed class GetPilotFarmHandlerTests
{
    private static readonly Guid P = G("f0f1");
    private static readonly Guid Owner = G("0f01");
    private static readonly Guid Family = G("0f02");
    private static readonly Guid TestAccount = G("7e57");
    private static readonly Guid Staff = G("5af1");
    private static readonly Guid Admin = G("adf1");
    private static readonly DateOnly Start = new(2026, 12, 1);
    private static readonly DateTime Now = Ist(new DateOnly(2026, 12, 17), 12);

    // ── T16 ─────────────────────────────────────────────────────────────────

    [Fact]
    public async Task A_seat_that_is_not_the_platforms_is_refused_before_anything_is_read()
    {
        var world = new World();

        var r = await world.Handler().HandleAsync(new GetPilotFarmQuery(Admin, IsPlatformSeat: false, P));

        r.IsSuccess.Should().BeFalse();
        r.Error.Code.Should().Be(GetPilotCohortHandler.PlatformOnlyCode);
        world.Reads.Should().BeEmpty();
    }

    [Fact]
    public async Task A_pilot_farm_answers_with_people_first()
    {
        var world = new World();

        var page = await world.RunAsync();

        page.Status.Should().Be(PilotFarmPage.Pilot);
        page.NotMeasuredReason.Should().BeNull();
        page.StartDay.Should().Be(Start);
        page.People.Should().NotBeNull();
        page.People!.Lines.Select(l => l.Key).Should().Equal(PilotCollaboration.LineKeys);
        Line(page, PilotCollaboration.Members).Should().Be(PilotLine.Counted("members", 2));
        Line(page, PilotCollaboration.Records).Should().Be(PilotLine.Counted("records", 2));
        Line(page, PilotCollaboration.ByAnotherPerson).Should().Be(PilotLine.Counted("byAnotherPerson", 1, 2));
        world.Reads.Should().Equal("research events", "pilot farm", "work rows");
        world.FarmRead.Should().Be((Admin, P), "the one-farm read names the admin (its audit row) and only this farm");
        world.WorkFarms.Should().Equal(P);
    }

    [Fact]
    public async Task No_test_account_listed_reads_no_farm()
    {
        var world = new World { NoneListed = true };

        var page = await world.RunAsync();

        page.Status.Should().Be(PilotFarmPage.NotMeasured);
        page.NotMeasuredReason.Should().Be(PilotCohort.NoTestAccountsListed);
        page.People.Should().BeNull();
        world.Reads.Should().Equal(new[] { "research events" }, "only the team's own ledger; no farm and no code is read");
    }

    [Fact]
    public async Task A_refused_read_is_a_reason_never_a_zero_or_a_failed_page()
    {
        var rowsRefused = await new World { PilotRowsFail = true }.RunAsync();
        rowsRefused.Status.Should().Be(PilotFarmPage.NotMeasured);
        rowsRefused.NotMeasuredReason.Should().Be(PilotOverview.PilotRowsNotReadable);
        rowsRefused.People.Should().BeNull();

        var workRefused = await new World { WorkFails = true }.RunAsync();
        workRefused.Status.Should().Be(PilotFarmPage.Pilot);
        Line(workRefused, PilotCollaboration.Members).Should().Be(PilotLine.Counted("members", 2));
        Line(workRefused, PilotCollaboration.Records)
            .Should().Be(PilotLine.NotMeasured("records", PilotOverview.WorkRowsNotReadable));

        var eventsRefused = await new World { EventsFail = true }.RunAsync();
        Line(eventsRefused, PilotCollaboration.Records).Should().Be(PilotLine.Counted("records", 2));
        Line(eventsRefused, PilotCollaboration.BecauseOwnerCouldNot)
            .Should().Be(PilotLine.NotMeasured("becauseOwnerCouldNot", PilotOverview.ResearchEventsNotReadable));
    }

    [Fact]
    public async Task A_failure_that_is_not_the_databases_is_not_hidden()
    {
        var world = new World { WorkThrows = new InvalidOperationException("Example: a fault in the code.") };

        var act = () => world.RunAsync();

        await act.Should().ThrowAsync<InvalidOperationException>();
    }

    // ── harness ─────────────────────────────────────────────────────────────

    private static PilotLine Line(PilotFarmDto page, string key) => page.People!.Lines.Single(l => l.Key == key);

    private static DateTime Ist(DateOnly day, int hour, int minute = 0) =>
        DateTime.SpecifyKind(day.ToDateTime(new TimeOnly(hour, minute)) - TimeSpan.FromMinutes(330), DateTimeKind.Utc);

    private static Guid G(string tail) => Guid.Parse($"7e1f0000-0000-4000-8000-{tail.PadLeft(12, '0')}");

    private static PilotLogRow Row(Guid maker, Guid id, DateOnly day, int hour)
    {
        var phone = Ist(day, hour);
        var receipt = phone.AddMinutes(1);
        return new PilotLogRow(P, id, maker, day, receipt, phone, 1, null, null, null,
            [new PilotCheckRow(VerificationStatus.Confirmed, DailyLog.SelfAttestationReason, maker, receipt)]);
    }

    private sealed class FakeDbException(string message) : DbException(message);

    /// <summary>The rows every fake hands over, which read fails, and the order the reads were made in.</summary>
    private sealed class World : IPilotRowsReader, IPilotWorkRowsReader, IPilotResearchEventStore, IClock
    {
        public bool PilotRowsFail { get; init; }
        public bool WorkFails { get; init; }
        public Exception? WorkThrows { get; init; }
        public bool EventsFail { get; init; }
        public bool NoneListed { get; init; }
        public List<string> Reads { get; } = [];
        public (Guid Admin, Guid Farm)? FarmRead { get; private set; }
        public List<Guid> WorkFarms { get; } = [];

        public DateTime UtcNow => Now;

        public GetPilotFarmHandler Handler() => new(
            this,
            PilotExclusions.From(
                NoneListed ? CompanyMisExclusions.None : new CompanyMisExclusions(new HashSet<Guid> { TestAccount }),
                Array.Empty<string?>()),
            this,
            this,
            this,
            NullLogger<GetPilotFarmHandler>.Instance);

        public async Task<PilotFarmDto> RunAsync(Guid? farmId = null)
        {
            var r = await Handler().HandleAsync(new GetPilotFarmQuery(Admin, IsPlatformSeat: true, farmId ?? P));
            r.IsSuccess.Should().BeTrue();
            return r.Value!;
        }

        public Task<PilotRows> ReadAsync(Guid adminUserId, CancellationToken ct = default) =>
            throw new NotSupportedException("The farm page reads one farm, never every farm.");

        public Task<PilotRows> ReadForFarmAsync(Guid adminUserId, Guid farmId, CancellationToken ct = default)
        {
            Reads.Add("pilot farm");
            FarmRead = (adminUserId, farmId);
            if (PilotRowsFail) throw new FakeDbException("Example: permission denied for this table.");
            var codes = new List<PilotCodeRow> { new(PilotCodeState.Redeemed, "pilot-2026-12-01", Owner, Ist(Start, 9)) };
            var farms = farmId == P
                ? new List<PilotFarmRow>
                {
                    new(P, Owner, G("acf1"), Ist(Start, 8),
                    [
                        new PilotMemberRow(Owner, AppRole.PrimaryOwner, MembershipStatus.Active, JoinedVia.PrimaryOwnerBootstrap),
                        new PilotMemberRow(Family, AppRole.Worker, MembershipStatus.Active, JoinedVia.PersonalInvitation,
                            FromPersonalInvitation: true, Label: RelationshipLabel.Family),
                    ]),
                }
                : [];
            return Task.FromResult(new PilotRows(codes, new PilotFarmKeys(farms, 0, false)));
        }

        public Task<PilotWorkRows> ReadAsync(
            IReadOnlyList<PilotFarm> farms, DateTime sinceUtc, DateTime countedAtUtc, CancellationToken ct = default)
        {
            Reads.Add("work rows");
            WorkFarms.AddRange(farms.Select(f => f.FarmId));
            if (WorkThrows is not null) throw WorkThrows;
            if (WorkFails) throw new FakeDbException("Example: connection lost.");
            return Task.FromResult(new PilotWorkRows(
                [Row(Owner, G("1f01"), new DateOnly(2026, 12, 15), 18), Row(Family, G("1f02"), new DateOnly(2026, 12, 16), 9)],
                [],
                [],
                0));
        }

        public Task<IReadOnlyList<PilotResearchEvent>> ListForFarmsAsync(
            IReadOnlyCollection<Guid> farmIds, DateOnly fromDay, CancellationToken ct)
        {
            Reads.Add("research events");
            if (EventsFail) throw new FakeDbException("Example: connection lost.");
            return Task.FromResult<IReadOnlyList<PilotResearchEvent>>([]);
        }

        public Task<PilotFarmCheck> CheckFarmAsync(Guid farmId, Guid? recordId, Guid adminUserId, CancellationToken ct) => throw new NotSupportedException();
        public Task<PilotResearchEvent?> FindAsync(Guid eventId, CancellationToken ct) => throw new NotSupportedException();
        public Task<bool> IsReplacedAsync(Guid eventId, CancellationToken ct) => throw new NotSupportedException();
        public Task<bool> TryAddAsync(PilotResearchEvent researchEvent, CancellationToken ct) => throw new NotSupportedException();
        public Task<int?> RedactWordsAsync(Guid eventId, Guid adminUserId, DateTime nowUtc, CancellationToken ct) => throw new NotSupportedException();
    }
}
