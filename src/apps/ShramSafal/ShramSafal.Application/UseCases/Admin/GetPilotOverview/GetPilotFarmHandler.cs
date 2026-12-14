// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2, frozen 11 Dec 2026; Task T16)
using System.Data.Common;
using AgriSync.BuildingBlocks.Abstractions;
using AgriSync.BuildingBlocks.Results;
using Microsoft.Extensions.Logging;
using ShramSafal.Application.Ports;
using ShramSafal.Application.UseCases.Admin.GetCompanyMis;

namespace ShramSafal.Application.UseCases.Admin.GetPilotOverview;

/// <summary>ActorId is the admin the cross-farm audit row names; IsPlatformSeat is true when the caller's seat is the Platform's.</summary>
public sealed record GetPilotFarmQuery(Guid ActorId, bool IsPlatformSeat, Guid FarmId);

/// <summary>
/// spec: trusted-control-room-2026-11-20 (pilot plan v2 T16). The pilot block of the farm research page for ONE farm. The route
/// gates first (read on tick <c>metrics.nsm</c> AND a Platform seat); the handler refuses a seat that is not the Platform's before
/// anything is read.
/// <list type="number">
/// <item>The farm's research events (the team's own ledger, <see cref="IPilotResearchEventStore"/>; it carries no farm data).</item>
/// <item>With no test account listed nothing else is read: pilot farmers cannot be told apart from the team's phones.</item>
/// <item>Whether the farm is a pilot farm, through <see cref="IPilotRowsReader.ReadForFarmAsync"/>: codes on the ANALYTICS
/// connection, that farm's key through the one audited cross-farm open, its row and seats under its OWN row-level security; the
/// same rules as the overview (<see cref="PilotCohort.Build"/>).</item>
/// <item>A pilot farm's records under its own row-level security (<see cref="IPilotWorkRowsReader"/>, one farm).</item>
/// </list>
/// <para><b>One failed read never takes the page down and never prints a zero.</b> A read the database refuses leaves its part
/// null and every line built on it says why. A failure that is not the database's is a fault in the code and is not hidden.</para>
/// </summary>
public sealed class GetPilotFarmHandler(
    IPilotRowsReader pilotRows,
    PilotExclusions exclusions,
    IPilotWorkRowsReader workRows,
    IPilotResearchEventStore researchEvents,
    IClock clock,
    ILogger<GetPilotFarmHandler> logger)
{
    public async Task<Result<PilotFarmDto>> HandleAsync(GetPilotFarmQuery query, CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(query);

        if (!query.IsPlatformSeat)
        {
            return Result.Failure<PilotFarmDto>(
                Error.Forbidden(GetPilotCohortHandler.PlatformOnlyCode, "This is for ShramSafal's own team only."));
        }

        var now = clock.UtcNow;
        var farmId = query.FarmId;

        // Every event of this farm (the page lists them all, newest first): the team's own ledger, no farm rows.
        var events = await TryReadAsync(
            "research events", () => researchEvents.ListForFarmsAsync([farmId], DateOnly.MinValue, ct));

        if (exclusions.NoTestAccountsListed)
        {
            return Result.Success(PilotFarmPage.NotMeasuredFor(farmId, PilotCohort.NoTestAccountsListed, now));
        }

        var rows = await TryReadAsync("pilot farm", () => pilotRows.ReadForFarmAsync(query.ActorId, farmId, ct));
        if (rows is null)
        {
            return Result.Success(PilotFarmPage.NotMeasuredFor(farmId, PilotOverview.PilotRowsNotReadable, now));
        }

        var cohort = PilotCohort.Build(rows.Redemptions, rows.FarmKeys, exclusions);
        if (cohort.Farms is null)
        {
            return Result.Success(PilotFarmPage.NotMeasuredFor(
                farmId, cohort.NotMeasuredReason ?? PilotOverview.PilotRowsNotReadable, now));
        }

        var farm = cohort.Farms.SingleOrDefault(f => f.FarmId == farmId);
        if (farm is null)
        {
            return Result.Success(PilotFarmPage.NoBlock(
                farmId, cohort.ExcludedFarms > 0 ? PilotFarmPage.Excluded : PilotFarmPage.NotPilot, now));
        }

        var seats = rows.FarmKeys.Farms.Single(f => f.FarmId == farmId).Members;
        var sinceUtc = GetCompanyMisHandler.IstDayStartUtc(PilotOverview.ReadFrom([farm], now));
        var work = await TryReadAsync("work rows", () => workRows.ReadAsync([farm], sinceUtc, now, ct));

        return Result.Success(PilotFarmPage.Compose(new PilotCollaborationInputs(
            farm, seats, work, events, exclusions.UserIds, now)));
    }

    /// <summary>The part, or null when the database refused the read (logged without any row's contents).</summary>
    private async Task<T?> TryReadAsync<T>(string part, Func<Task<T>> read)
        where T : class
    {
        try
        {
            return await read();
        }
        catch (Exception ex) when (IsDatabaseFailure(ex))
        {
            logger.LogWarning(ex, "Pilot farm page: the {Part} could not be read; its lines say so instead of a number.", part);
            return null;
        }
    }

    private static bool IsDatabaseFailure(Exception ex)
    {
        for (var e = ex; e is not null; e = e.InnerException)
        {
            if (e is DbException or TimeoutException)
            {
                return true;
            }
        }

        return false;
    }
}
