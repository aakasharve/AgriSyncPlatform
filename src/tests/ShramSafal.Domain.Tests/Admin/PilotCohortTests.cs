// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan 2026-12-10, Task T1 with T2's exclusions)
//
// The pilot cohort as pure code:
//   - a pilot farm is a farm where a person who REDEEMED a pilot code holds an ACTIVE owner seat (primary or second
//     owner); a worker or mukadam seat, an ended or pending seat, an issued or revoked code never makes one
//   - a farm counts once, however many code-holding owners it has
//   - start day = the later of the India day of the earliest counted redemption and the India day the farm was created
//   - test, staff and demo accounts are left out by user id (CompanyMis:ExcludedUserIds) and by batch label
//     (Pilot:NonPilotBatchLabels), never by name; a farm owned by a listed account is left out whoever co-owns it
//   - fail closed: no listed test account, a farm not readable, or above the live-count ceiling gives a reason and
//     no number at all (never zeros)
// Made-up GUIDs only.

using AgriSync.SharedKernel.Contracts.Roles;
using FluentAssertions;
using ShramSafal.Application.Ports;
using ShramSafal.Application.UseCases.Admin.GetCompanyMis;
using ShramSafal.Application.UseCases.Admin.GetPilotOverview;
using ShramSafal.Domain.Farms;
using Xunit;

namespace ShramSafal.Domain.Tests.Admin;

public sealed class PilotCohortTests
{
    private static readonly TimeSpan IstOffset = TimeSpan.FromMinutes(330);

    private static readonly Guid TestAccount = Id("99");
    private const string PilotBatch = "pilot-2026-12-08";
    private const string TeamBatch = "team-2026-12-08";

    private static PilotExclusions Exclusions(params Guid[] extraUsers) =>
        PilotExclusions.From(
            new CompanyMisExclusions(new HashSet<Guid>(extraUsers.Append(TestAccount))),
            new[] { TeamBatch });

    // ── Who makes a farm a pilot farm ───────────────────────────────────────

    [Fact]
    public void Counts_only_owner_redeemed()
    {
        var owner = Id("a1");
        var worker = Id("a2");
        var mukadam = Id("a3");
        var farmA = Id("f1");
        var farmB = Id("f2");
        var farmC = Id("f3");

        var codes = new[]
        {
            Redeemed(owner, Ist(12, 9, 10)),
            Redeemed(worker, Ist(12, 9, 11)),
            Redeemed(mukadam, Ist(12, 9, 12)),
        };
        var farms = Keys(
            Farm(farmA, Id("b1"), Ist(12, 1, 9), Seat(Id("b1"), AppRole.PrimaryOwner), Seat(owner, AppRole.SecondaryOwner)),
            Farm(farmB, Id("b2"), Ist(12, 1, 9), Seat(Id("b2"), AppRole.PrimaryOwner), Seat(worker, AppRole.Worker)),
            Farm(farmC, Id("b3"), Ist(12, 1, 9), Seat(Id("b3"), AppRole.PrimaryOwner), Seat(mukadam, AppRole.Mukadam)));

        var result = PilotCohort.Build(codes, farms, Exclusions());

        result.NotMeasuredReason.Should().BeNull();
        result.Farms.Should().NotBeNull();
        result.Farms!.Select(f => f.FarmId).Should().Equal(farmA);
        result.Farms![0].OwnerUserId.Should().Be(Id("b1"), "the farm's own owner, not the code holder");
        result.Farms![0].OwnerAccountId.Should().Be(Account(farmA));
        result.ExcludedFarms.Should().Be(0);
        result.RevokedCodes.Should().Be(0);
    }

    [Fact]
    public void Worker_or_mukadam_seat_alone_does_not_count()
    {
        var worker = Id("a2");
        var mukadam = Id("a3");
        var codes = new[] { Redeemed(worker, Ist(12, 9, 10)), Redeemed(mukadam, Ist(12, 9, 10)) };
        var farms = Keys(
            Farm(Id("f1"), Id("b1"), Ist(12, 1, 9), Seat(Id("b1"), AppRole.PrimaryOwner), Seat(worker, AppRole.Worker),
                Seat(mukadam, AppRole.Mukadam)));

        var result = PilotCohort.Build(codes, farms, Exclusions());

        result.Farms.Should().BeEmpty();
        result.ExcludedFarms.Should().Be(0, "a farm with no code-holding owner is not a test farm either");
        result.NotMeasuredReason.Should().BeNull();
    }

    [Fact]
    public void An_owner_seat_that_is_not_active_does_not_count()
    {
        var codes = new[]
        {
            Redeemed(Id("a1"), Ist(12, 9, 10)),
            Redeemed(Id("a2"), Ist(12, 9, 10)),
            Redeemed(Id("a3"), Ist(12, 9, 10)),
            Redeemed(Id("a4"), Ist(12, 9, 10)),
        };
        var farms = Keys(
            Farm(Id("f1"), Id("b1"), Ist(12, 1, 9), Seat(Id("b1"), AppRole.PrimaryOwner),
                Seat(Id("a1"), AppRole.SecondaryOwner, MembershipStatus.Revoked),
                Seat(Id("a2"), AppRole.SecondaryOwner, MembershipStatus.Exited),
                Seat(Id("a3"), AppRole.SecondaryOwner, MembershipStatus.PendingApproval),
                Seat(Id("a4"), AppRole.SecondaryOwner, MembershipStatus.Suspended)));

        var result = PilotCohort.Build(codes, farms, Exclusions());

        result.Farms.Should().BeEmpty();
        result.ExcludedFarms.Should().Be(0);
    }

    [Fact]
    public void Two_code_holding_owners_count_the_farm_once()
    {
        var first = Id("a1");
        var second = Id("a2");
        var farm = Id("f1");
        var codes = new[] { Redeemed(first, Ist(12, 10, 9)), Redeemed(second, Ist(12, 9, 18)) };
        var farms = Keys(
            Farm(farm, first, Ist(12, 1, 9), Seat(first, AppRole.PrimaryOwner), Seat(second, AppRole.SecondaryOwner)));

        var result = PilotCohort.Build(codes, farms, Exclusions());

        result.Farms!.Should().HaveCount(1);
        result.Farms![0].FarmId.Should().Be(farm);
        result.Farms![0].StartDay.Should().Be(new DateOnly(2026, 12, 9), "the earliest redemption among the owners");
    }

    [Fact]
    public void Two_farms_one_owner()
    {
        var owner = Id("a1");
        var codes = new[] { Redeemed(owner, Ist(12, 9, 10)) };
        var farms = Keys(
            Farm(Id("f1"), owner, Ist(12, 1, 9), Seat(owner, AppRole.PrimaryOwner)),
            Farm(Id("f2"), owner, Ist(12, 2, 9), Seat(owner, AppRole.PrimaryOwner)));

        var result = PilotCohort.Build(codes, farms, Exclusions());

        result.Farms!.Select(f => f.FarmId).Should().BeEquivalentTo(new[] { Id("f1"), Id("f2") });
        result.Farms!.Should().HaveCount(2);
    }

    // ── Codes that are not redeemed ─────────────────────────────────────────

    [Fact]
    public void Issued_and_revoked_codes_do_not_count_and_revoked_are_counted_apart()
    {
        var owner = Id("a1");
        // A non-redeemed row naming a person cannot exist in the table (ck_pilot_codes_redeemed); the rule ignores
        // the person anyway, so the status alone decides.
        var codes = new[]
        {
            new PilotCodeRow(PilotCodeState.Issued, PilotBatch, null, null),
            new PilotCodeRow(PilotCodeState.Issued, PilotBatch, null, null),
            new PilotCodeRow(PilotCodeState.Issued, PilotBatch, owner, Ist(12, 9, 10)),
            new PilotCodeRow(PilotCodeState.Revoked, PilotBatch, null, null),
            new PilotCodeRow(PilotCodeState.Revoked, PilotBatch, owner, Ist(12, 9, 10)),
            new PilotCodeRow(PilotCodeState.Revoked, TeamBatch, null, null),
        };
        var farms = Keys(Farm(Id("f1"), owner, Ist(12, 1, 9), Seat(owner, AppRole.PrimaryOwner)));

        var result = PilotCohort.Build(codes, farms, Exclusions());

        result.Farms.Should().BeEmpty();
        result.ExcludedFarms.Should().Be(0);
        result.RevokedCodes.Should().Be(2, "revoked pilot codes are shown, never dropped; the team batch is left out");
    }

    // ── Test, staff and demo accounts (T2) ──────────────────────────────────

    [Fact]
    public void Leaves_out_excluded_owner()
    {
        var staff = Id("a7");
        var codes = new[] { Redeemed(staff, Ist(12, 9, 10)) };
        var farms = Keys(Farm(Id("f1"), staff, Ist(12, 1, 9), Seat(staff, AppRole.PrimaryOwner)));

        var result = PilotCohort.Build(codes, farms, Exclusions(staff));

        result.Farms.Should().BeEmpty();
        result.ExcludedFarms.Should().Be(1);
        result.NotMeasuredReason.Should().BeNull();
    }

    [Fact]
    public void Leaves_out_team_batch()
    {
        var teamPhone = Id("a8");
        var codes = new[]
        {
            Redeemed(teamPhone, Ist(12, 9, 10), TeamBatch.ToUpperInvariant()),
        };
        var farms = Keys(Farm(Id("f1"), teamPhone, Ist(12, 1, 9), Seat(teamPhone, AppRole.PrimaryOwner)));

        var result = PilotCohort.Build(codes, farms, Exclusions());

        result.Farms.Should().BeEmpty("a listed batch label is matched whatever its letter case");
        result.ExcludedFarms.Should().Be(1);
    }

    [Fact]
    public void A_farm_owned_by_a_listed_account_is_left_out_even_with_a_pilot_co_owner()
    {
        var pilotFarmer = Id("a1");
        var codes = new[] { Redeemed(pilotFarmer, Ist(12, 9, 10)) };
        var farms = Keys(
            Farm(Id("f1"), TestAccount, Ist(12, 1, 9), Seat(TestAccount, AppRole.PrimaryOwner),
                Seat(pilotFarmer, AppRole.SecondaryOwner)));

        var result = PilotCohort.Build(codes, farms, Exclusions());

        result.Farms.Should().BeEmpty();
        result.ExcludedFarms.Should().Be(1);
    }

    [Fact]
    public void A_pilot_owner_still_counts_beside_a_team_co_owner()
    {
        var pilotFarmer = Id("a1");
        var teamPhone = Id("a8");
        var codes = new[]
        {
            Redeemed(teamPhone, Ist(12, 8, 10), TeamBatch),
            Redeemed(pilotFarmer, Ist(12, 9, 10)),
        };
        var farms = Keys(
            Farm(Id("f1"), pilotFarmer, Ist(12, 1, 9), Seat(pilotFarmer, AppRole.PrimaryOwner),
                Seat(teamPhone, AppRole.SecondaryOwner)));

        var result = PilotCohort.Build(codes, farms, Exclusions());

        result.Farms!.Should().HaveCount(1);
        result.Farms![0].StartDay.Should().Be(new DateOnly(2026, 12, 9), "the team code's earlier day is not a pilot start");
        result.ExcludedFarms.Should().Be(0);
    }

    [Fact]
    public void Empty_list_fails_closed()
    {
        var owner = Id("a1");
        var codes = new[] { Redeemed(owner, Ist(12, 9, 10)), new PilotCodeRow(PilotCodeState.Revoked, PilotBatch, null, null) };
        var farms = Keys(Farm(Id("f1"), owner, Ist(12, 1, 9), Seat(owner, AppRole.PrimaryOwner)));
        var noAccountListed = PilotExclusions.From(CompanyMisExclusions.None, new[] { TeamBatch });

        var result = PilotCohort.Build(codes, farms, noAccountListed);

        result.NotMeasuredReason.Should().Be("no_test_accounts_listed");
        result.Farms.Should().BeNull("a reason, never zeros");
        result.ExcludedFarms.Should().BeNull();
        result.RevokedCodes.Should().BeNull();
    }

    [Fact]
    public void A_farm_not_readable_fails_closed()
    {
        var owner = Id("a1");
        var codes = new[] { Redeemed(owner, Ist(12, 9, 10)) };
        var farms = new PilotFarmKeys(
            [Farm(Id("f1"), owner, Ist(12, 1, 9), Seat(owner, AppRole.PrimaryOwner))], FarmsNotReadable: 1, LiveCountSkipped: false);

        var result = PilotCohort.Build(codes, farms, Exclusions());

        result.NotMeasuredReason.Should().Be(CompanyMisCalculator.FarmListUnreadable);
        result.Farms.Should().BeNull();
        result.ExcludedFarms.Should().BeNull();
        result.RevokedCodes.Should().BeNull();
    }

    [Fact]
    public void Above_the_live_count_ceiling_fails_closed()
    {
        var codes = new[] { Redeemed(Id("a1"), Ist(12, 9, 10)) };
        var farms = new PilotFarmKeys([], FarmsNotReadable: 0, LiveCountSkipped: true);

        var result = PilotCohort.Build(codes, farms, Exclusions());

        result.NotMeasuredReason.Should().Be(CompanyMisCalculator.TooManyFarmsForLiveCount);
        result.Farms.Should().BeNull();
    }

    // ── Start day ───────────────────────────────────────────────────────────

    [Fact]
    public void Start_day_is_the_india_day_of_redeemed_at_utc()
    {
        var owner = Id("a1");
        // 20:00 UTC on 9 Dec is 01:30 on 10 Dec in India.
        var redeemedAtUtc = new DateTime(2026, 12, 9, 20, 0, 0, DateTimeKind.Utc);
        var codes = new[] { Redeemed(owner, redeemedAtUtc) };
        var farms = Keys(Farm(Id("f1"), owner, Ist(12, 1, 9), Seat(owner, AppRole.PrimaryOwner)));

        var result = PilotCohort.Build(codes, farms, Exclusions());

        result.Farms![0].StartDay.Should().Be(new DateOnly(2026, 12, 10));
        result.Farms![0].StartDay.Should().Be(DateOnly.FromDateTime(redeemedAtUtc + IstOffset));
    }

    [Fact]
    public void A_farm_created_after_redemption_starts_on_its_created_day()
    {
        var owner = Id("a1");
        var codes = new[] { Redeemed(owner, Ist(12, 9, 10)) };
        var farms = Keys(
            Farm(Id("f1"), owner, Ist(12, 8, 9), Seat(owner, AppRole.PrimaryOwner)),
            // Created on 11 Dec at 00:30 India time (10 Dec 19:00 UTC): its India day is 11 Dec.
            Farm(Id("f2"), owner, Ist(12, 11, 0, 30), Seat(owner, AppRole.PrimaryOwner)));

        var result = PilotCohort.Build(codes, farms, Exclusions());

        var byFarm = result.Farms!.ToDictionary(f => f.FarmId, f => f.StartDay);
        byFarm[Id("f1")].Should().Be(new DateOnly(2026, 12, 9), "created before the redemption: the redemption day");
        byFarm[Id("f2")].Should().Be(new DateOnly(2026, 12, 11), "created after the redemption: the day it was created");
    }

    // ── helpers ─────────────────────────────────────────────────────────────

    private static PilotCodeRow Redeemed(Guid user, DateTime atUtc, string batch = PilotBatch) =>
        new(PilotCodeState.Redeemed, batch, user, atUtc);

    private static PilotMemberRow Seat(Guid user, AppRole role, MembershipStatus status = MembershipStatus.Active) =>
        new(user, role, status);

    private static PilotFarmRow Farm(Guid farmId, Guid ownerUserId, DateTime createdAtUtc, params PilotMemberRow[] seats) =>
        new(farmId, ownerUserId, Account(farmId), createdAtUtc, seats);

    private static PilotFarmKeys Keys(params PilotFarmRow[] farms) => new(farms, FarmsNotReadable: 0, LiveCountSkipped: false);

    private static Guid Account(Guid farmId) => Guid.Parse("acc0" + farmId.ToString("N")[4..]);

    /// <summary>A UTC instant given as an India-time wall clock in 2026.</summary>
    private static DateTime Ist(int month, int day, int hour, int minute = 0) =>
        new DateTime(2026, month, day, hour, minute, 0, DateTimeKind.Utc) - IstOffset;

    private static Guid Id(string tail) => Guid.Parse("71c0" + tail.PadLeft(28, '0'));
}
