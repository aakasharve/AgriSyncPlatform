// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2 2026-12-11, Task T14; decision A of 15 Dec)
using AgriSync.BuildingBlocks.Results;
using ShramSafal.Application.UseCases.Admin.GetPilotOverview;

namespace ShramSafal.Application.UseCases.Admin.PilotTeamRecords;

/// <summary>One pilot farm for the Team records farm pickers: its id only (the page takes its name from its own names-only farm read).</summary>
public sealed record PilotTeamFarmDto(Guid FarmId);

/// <summary>
/// The current pilot farms, ids only, in the overview's order (start day, then id). Not measured: <see cref="Farms"/> is null and
/// <see cref="NotMeasuredReason"/> says why (never an empty list for "not known").
/// </summary>
public sealed record PilotTeamFarmsDto(IReadOnlyList<PilotTeamFarmDto>? Farms, string? NotMeasuredReason);

/// <summary>
/// spec: trusted-control-room-2026-11-20 (pilot plan v2 T14, decision A of 15 Dec). The farm pickers of the team note and profile
/// forms: the farms the Pilot Overview counts as pilot farms NOW, with the farms left out as test, staff or demo farms left out, through
/// the overview's own pilot-farm list (<see cref="GetPilotCohortHandler"/>: <c>IPilotRowsReader.ReadAsync</c> and
/// <see cref="PilotCohort.Build"/> with <see cref="PilotExclusions"/>). No new kind of farm read: the same audited cross-farm read
/// the overview makes. Farm ids only; no name or any other field. The route gates first (read on tick <c>metrics.nsm</c> AND a
/// Platform seat); a seat that is not the Platform's is refused here too before anything is read. A read that fails is not caught
/// (the server's error path, never an empty list).
/// </summary>
public sealed class GetPilotTeamFarmsHandler(GetPilotCohortHandler cohort)
{
    public async Task<Result<PilotTeamFarmsDto>> HandleAsync(GetPilotTeamRecordsQuery query, CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(query);
        var result = await cohort.HandleAsync(new GetPilotCohortQuery(query.ActorId, query.IsPlatformSeat), ct);
        if (!result.IsSuccess)
        {
            return Result.Failure<PilotTeamFarmsDto>(result.Error);
        }

        var pilot = result.Value!;
        return Result.Success(pilot.Farms is null
            ? new PilotTeamFarmsDto(null, pilot.NotMeasuredReason)
            : new PilotTeamFarmsDto(pilot.Farms.Select(f => new PilotTeamFarmDto(f.FarmId)).ToList(), null));
    }
}
