// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2, frozen 11 Dec 2026; Tasks T16 and T11)
namespace ShramSafal.Application.UseCases.Admin.GetPilotOverview;

/// <summary>
/// spec: trusted-control-room-2026-11-20 (pilot plan v2 §4, T16, T11). The pilot block of the farm research page, for one farm.
/// <see cref="Status"/> says whether there is a block at all:
/// <list type="bullet">
/// <item><c>pilot</c>: a pilot farm; the sections are filled (each one a count or a reason, never a zero for an unknown).</item>
/// <item><c>notPilot</c>: no owner of this farm joined with a pilot code (or no such farm): no section.</item>
/// <item><c>excluded</c>: an owner joined with a pilot code but the farm is left out as a test, staff or demo farm: no block.</item>
/// <item><c>notMeasured</c>: the pilot farms could not be told apart just now; <see cref="NotMeasuredReason"/> says why.</item>
/// </list>
/// <see cref="People"/> ("People on this farm", T16) is the first section.
/// </summary>
public sealed record PilotFarmDto(
    Guid FarmId,
    string Status,
    string? NotMeasuredReason,
    DateOnly? StartDay,
    PilotPeopleDto? People,
    DateTime CountedAtUtc);

/// <summary>The pilot block of one farm, composed from the readers' rows; pure.</summary>
public static class PilotFarmPage
{
    public const string Pilot = "pilot";
    public const string NotPilot = "notPilot";
    public const string Excluded = "excluded";
    public const string NotMeasured = "notMeasured";

    public static PilotFarmDto NotMeasuredFor(Guid farmId, string reason, DateTime countedAtUtc) =>
        new(farmId, NotMeasured, reason, null, null, countedAtUtc);

    public static PilotFarmDto NoBlock(Guid farmId, string status, DateTime countedAtUtc) =>
        new(farmId, status, null, null, null, countedAtUtc);

    public static PilotFarmDto Compose(PilotCollaborationInputs input)
    {
        ArgumentNullException.ThrowIfNull(input);
        return new PilotFarmDto(
            input.Farm.FarmId,
            Pilot,
            null,
            input.Farm.StartDay,
            PilotCollaboration.ForFarm(input),
            input.CountedAtUtc);
    }
}
