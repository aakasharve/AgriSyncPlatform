using AgriSync.BuildingBlocks.Results;
using ShramSafal.Application.Ports;

namespace ShramSafal.Application.UseCases.Admin.GetPilotOverview;

/// <summary>ActorId is the admin the cross-farm audit row names; IsPlatformSeat is true when the caller's resolved seat belongs to the Platform organisation.</summary>
public sealed record GetPilotCohortQuery(Guid ActorId, bool IsPlatformSeat);

/// <summary>
/// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan 2026-12-10, Task T1). The pilot farms,
/// counted live on request, for the Pilot Overview tiles to build on. No route of its own: the overview route
/// (Task T9) gates first and calls it.
/// <list type="number">
/// <item>A caller who is not a Platform seat is refused before anything is read, so no cross-farm read is opened for
/// them (defence in depth).</item>
/// <item>With no test, staff or demo account listed it answers <see cref="PilotCohort.NoTestAccountsListed"/> before
/// anything is read: no farm is read and no cross-farm audit row is written.</item>
/// <item>Otherwise the rows come from <see cref="IPilotRowsReader.ReadAsync"/> once and <see cref="PilotCohort.Build"/>
/// counts them.</item>
/// </list>
/// <para><b>Nothing is caught.</b> A failed read escapes to the server's error path (500), never an empty cohort.</para>
/// </summary>
public sealed class GetPilotCohortHandler(IPilotRowsReader reader, PilotExclusions exclusions)
{
    public const string PlatformOnlyCode = "admin.platform_only";

    public async Task<Result<PilotCohortResult>> HandleAsync(GetPilotCohortQuery query, CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(query);

        if (!query.IsPlatformSeat)
        {
            return Result.Failure<PilotCohortResult>(
                Error.Forbidden(PlatformOnlyCode, "This is for ShramSafal's own team only."));
        }

        if (exclusions.NoTestAccountsListed)
        {
            return Result.Success(PilotCohortResult.NotMeasured(PilotCohort.NoTestAccountsListed));
        }

        var rows = await reader.ReadAsync(query.ActorId, ct);
        return Result.Success(PilotCohort.Build(rows.Redemptions, rows.FarmKeys, exclusions));
    }
}
