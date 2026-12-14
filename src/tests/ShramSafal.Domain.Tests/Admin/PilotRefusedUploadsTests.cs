// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2, frozen 11 Dec 2026; Task T8, D-154)
//
// Refused uploads per pilot farm: one upload is one client request id on one farm, however often the phone retried it;
// it is resolved when ssf.sync_mutations accepted the same id later; a read the database refused is a reason, never a
// zero. Made-up GUIDs and times only.

using FluentAssertions;
using ShramSafal.Application.Ports;
using ShramSafal.Application.UseCases.Admin.GetPilotOverview;
using Xunit;

namespace ShramSafal.Domain.Tests.Admin;

public sealed class PilotRefusedUploadsTests
{
    private static readonly Guid Owner = G("0b01");
    private static readonly Guid OtherOwner = G("0b02");
    private static readonly Guid Staff = G("5b01");
    private static readonly Guid FarmA = G("fa81");
    private static readonly Guid FarmB = G("fb81");
    private static readonly Guid NotPilot = G("fc81");
    private static readonly DateTime Now = new(2026, 12, 11, 12, 0, 0, DateTimeKind.Utc);
    private static readonly IReadOnlySet<Guid> NoneExcluded = new HashSet<Guid>();
    private static readonly IReadOnlyList<PilotFarm> Farms =
    [
        new(FarmA, Owner, G("ac81"), new DateOnly(2026, 12, 1)),
        new(FarmB, OtherOwner, G("ac82"), new DateOnly(2026, 12, 1)),
    ];

    private static readonly IReadOnlySet<Guid> PilotPeople = new HashSet<Guid> { Owner, OtherOwner };

    [Fact]
    public void Retried_then_accepted_resolved()
    {
        var rows = Rows(
            accepted: ["req-a-1"],
            Refusal(Now.AddHours(-30), Owner, "req-a-1", FarmA, "ShramSafal.SyncInvalidPayload"),
            Refusal(Now.AddHours(-30), Owner, "req-a-2", FarmA, "ShramSafal.SyncInvalidPayload"));

        var result = PilotRefusedUploads.Count(rows, Farms, PilotPeople, NoneExcluded, Now);

        result.NotMeasuredReason.Should().BeNull();
        var resolved = result.Uploads!.Single(u => u.ClientRequestId == "req-a-1");
        resolved.Accepted.Should().BeTrue("the same client request id is in ssf.sync_mutations: the server took it later");
        resolved.IsWaiting(Now).Should().BeFalse("an upload accepted later is never waiting, however old its refusal");
        result.Uploads!.Single(u => u.ClientRequestId == "req-a-2").IsWaiting(Now).Should().BeTrue(
            "refused 30 hours ago and never accepted");
        result.FarmsWaiting(Now).Should().BeEquivalentTo([FarmA]);
    }

    [Fact]
    public void Refused_3_times_counts_once()
    {
        var rows = Rows(
            accepted: [],
            Refusal(Now.AddHours(-40), Owner, "req-retry", FarmA, "ShramSafal.CropCycleOverlap"),
            Refusal(Now.AddHours(-20), Owner, "req-retry", FarmA, "ShramSafal.CropCycleOverlap"),
            Refusal(Now.AddHours(-2), Owner, "req-retry", FarmA, "ShramSafal.SyncInvalidPayload"));

        var result = PilotRefusedUploads.Count(rows, Farms, PilotPeople, NoneExcluded, Now);

        result.Uploads.Should().ContainSingle("the phone retried one change three times: one refused upload");
        var upload = result.Uploads![0];
        upload.RefusedAtUtc.Should().HaveCount(3, "each time is kept");
        upload.FirstRefusedAtUtc.Should().Be(Now.AddHours(-40), "waiting is measured from the first refusal");
        upload.Codes.Should().Equal("ShramSafal.CropCycleOverlap", "ShramSafal.SyncInvalidPayload");
        upload.IsWaiting(Now).Should().BeTrue();
    }

    [Fact]
    public void Read_failure_gives_reason_not_zero()
    {
        var result = PilotRefusedUploads.Count(
            PilotRefusedRows.NotReadable(PilotRefusedUploads.RefusedUploadsNotReadable), Farms, PilotPeople, NoneExcluded, Now);

        result.NotMeasuredReason.Should().Be("refused_uploads_not_readable");
        result.Uploads.Should().BeNull("a read the database refused is not 'no refusals'");
        result.RefusalsNamingNoFarm.Should().BeNull();
        result.RefusalsWithNoId.Should().BeNull();
        result.FarmsWaiting(Now).Should().BeNull("no farm list, not an empty one");
    }

    [Fact]
    public void A_refusal_is_waiting_only_after_24_hours()
    {
        var rows = Rows(
            accepted: [],
            Refusal(Now.AddHours(-23), Owner, "req-young", FarmA, null),
            Refusal(Now.AddHours(-24), Owner, "req-exactly", FarmA, null),
            Refusal(Now.AddHours(-25), OtherOwner, "req-old", FarmB, null));

        var result = PilotRefusedUploads.Count(rows, Farms, PilotPeople, NoneExcluded, Now);

        result.FarmsWaiting(Now).Should().BeEquivalentTo([FarmB], "older than 24 hours means more than 24 hours");
    }

    [Fact]
    public void Test_accounts_other_farms_and_unkept_ids_are_kept_apart()
    {
        var rows = Rows(
            accepted: [],
            Refusal(Now.AddHours(-30), Staff, "req-staff", FarmA, null),
            Refusal(Now.AddHours(-30), Owner, "req-other", NotPilot, null),
            Refusal(Now.AddHours(-30), Owner, null, FarmA, "ShramSafal.InvalidCommand"),
            Refusal(Now.AddHours(-30), Owner, "req-nofarm", null, null),
            Refusal(Now.AddHours(-30), Staff, "req-nofarm-staff", null, null),
            Refusal(Now.AddMinutes(1), Owner, "req-later", FarmA, null));

        var result = PilotRefusedUploads.Count(rows, Farms, PilotPeople, new HashSet<Guid> { Staff }, Now);

        result.Uploads.Should().BeEmpty("a test account, a farm outside the pilot, and a refusal after the instant are left out");
        result.RefusalsWithNoId.Should().Be(1, "the server did not keep its id, so it cannot be followed; counted, never waiting");
        result.RefusalsNamingNoFarm.Should().Be(1, "a pilot owner's change that named no farm is counted, never guessed onto one");
    }

    private static PilotRefusedRows Rows(IReadOnlyList<string> accepted, params PilotRefusalRow[] refusals) =>
        new(refusals, accepted.ToHashSet(StringComparer.Ordinal), NotReadableReason: null);

    private static PilotRefusalRow Refusal(DateTime at, Guid person, string? id, Guid? farm, string? code) =>
        new(at, person, id, farm, code);

    private static Guid G(string tail) => Guid.Parse("8b8b" + tail.PadLeft(28, '0'));
}
