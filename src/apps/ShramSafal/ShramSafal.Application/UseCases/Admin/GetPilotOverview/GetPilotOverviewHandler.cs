// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2, frozen 11 Dec 2026; Task T10)
using System.Data.Common;
using AgriSync.BuildingBlocks.Abstractions;
using AgriSync.BuildingBlocks.Results;
using Microsoft.Extensions.Logging;
using ShramSafal.Application.Ports;
using ShramSafal.Application.UseCases.Admin.GetCompanyMis;
using ShramSafal.Domain.ControlRoom;

namespace ShramSafal.Application.UseCases.Admin.GetPilotOverview;

/// <summary>ActorId is the admin the cross-farm audit row names; IsPlatformSeat is true when the caller's seat is the Platform's.</summary>
public sealed record GetPilotOverviewQuery(Guid ActorId, bool IsPlatformSeat);

/// <summary>
/// spec: trusted-control-room-2026-11-20 (pilot plan v2 T10). Reads every part the Pilot Overview is counted from and hands them
/// to <see cref="PilotOverview.Compose"/>. The route gates first (read on tick <c>metrics.nsm</c> AND a Platform seat); the
/// handler refuses a seat that is not the Platform's before anything is read.
/// <list type="number">
/// <item>The pilot farms (T1) through <see cref="IPilotRowsReader"/>: codes and users on the ANALYTICS connection, farms through
/// the one audited cross-farm open and each farm under its own row-level security. With no test account listed nothing is read.</item>
/// <item>The event store's parts (T21), the work rows (T4), the alert rows (T9: sign-in codes, users and crash reports on the
/// analytics connection), the refused uploads (T8), the research events (T3), the Today actions (T15), the team people and the
/// founder (who holds the Platform Owner seat, named as the People page names them: Today items the founder owns).</item>
/// <item>Tile 12 (T13): the team's monthly costs (<c>ssf.pilot_monthly_costs</c>, a staff record with no farm in it) and the pilot
/// farms' plots, each farm under its own row-level security.</item>
/// <item>Today's research checks (T17): the pilot farms' starting profile rows (<c>ssf.pilot_farm_profiles</c>, the team's own
/// list, by the pilot farms' ids only).</item>
/// <item>Tile 8 (T18): the team's voice checks (<c>ssf.pilot_voice_checks</c>, team test recordings, no farm in them), read
/// whatever the pilot farms' rows say. No voice try (<c>ai_jobs</c>) is read for it.</item>
/// <item>Today's voice check after a release (T19): the change log (<c>ssf.pilot_changes</c>, no farm in it) with the voice checks,
/// read whatever the pilot farms' rows say.</item>
/// </list>
/// <para><b>One failed read never takes the page down and never prints a zero.</b> A read the database refuses (a missing grant on
/// <c>public.otp_challenges</c>, <c>public.pilot_codes</c> or <c>public.users</c>, a lost connection) leaves that part null, and
/// every box built on it says why; the rest of the page is still counted. A failure that is not the database's is a fault in the
/// code and is not hidden.</para>
/// </summary>
public sealed class GetPilotOverviewHandler(
    IPilotRowsReader pilotRows,
    PilotExclusions exclusions,
    IPilotEventStoreReader eventStore,
    IPilotWorkRowsReader workRows,
    IPilotAlertRowsReader alertRows,
    IPilotRefusedUploadsReader refusedUploads,
    IPilotResearchEventStore researchEvents,
    IPilotActionStore actions,
    IControlRoomStore people,
    IControlRoomPhoneDirectory directory,
    IPilotMonthlyCostStore costs,
    IPilotPlotsReader plots,
    IPilotFarmProfileStore profiles,
    IPilotVoiceCheckStore voiceChecks,
    IPilotChangeStore changes,
    IClock clock,
    ILogger<GetPilotOverviewHandler> logger)
{
    public async Task<Result<PilotOverviewDto>> HandleAsync(GetPilotOverviewQuery query, CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(query);

        if (!query.IsPlatformSeat)
        {
            return Result.Failure<PilotOverviewDto>(
                Error.Forbidden(GetPilotCohortHandler.PlatformOnlyCode, "This is for ShramSafal's own team only."));
        }

        var now = clock.UtcNow;

        PilotRows? rows = null;
        PilotCohortResult cohort;
        if (exclusions.NoTestAccountsListed)
        {
            cohort = PilotCohortResult.NotMeasured(PilotCohort.NoTestAccountsListed);
        }
        else
        {
            rows = await TryReadAsync("pilot farms", () => pilotRows.ReadAsync(query.ActorId, ct));
            cohort = rows is null
                ? PilotCohortResult.NotMeasured(PilotOverview.PilotRowsNotReadable)
                : PilotCohort.Build(rows.Redemptions, rows.FarmKeys, exclusions);
        }

        var parts = await TryReadAsync("event store", () => eventStore.ReadPartsAsync(ct));
        // T18: the team's voice checks name no farm, so tile 8 is counted whatever the pilot farms' rows say.
        var checkRows = await TryReadAsync("voice checks", () => voiceChecks.ListAsync(ct));
        // T19: the change log names no farm either; Today's voice check after a release reads it with the voice checks.
        var changeRows = await TryReadAsync("change log", () => changes.ListAsync(ct));
        var store = parts is null ? null : PilotEventStore.State(parts, now);

        PilotWorkRows? work = null;
        PilotAlertRows? alerts = null;
        var refused = PilotRefusedRows.NotReadable(PilotRefusedUploads.RefusedUploadsNotReadable);
        IReadOnlyList<PilotResearchEvent>? events = null;
        IReadOnlyList<PilotAction>? actionRows = null;
        IReadOnlyList<ControlRoomPerson>? team = null;
        PilotFounder? founder = null;
        IReadOnlyList<PilotMonthlyCost>? costRows = null;
        PilotPlotRows? plotRows = null;
        IReadOnlyList<PilotFarmProfile>? profileRows = null;
        var pilotPeople = new HashSet<Guid>();

        if (cohort.Farms is { } farms)
        {
            var fromDay = PilotOverview.ReadFrom(farms, now);
            var sinceUtc = GetCompanyMisHandler.IstDayStartUtc(fromDay);
            var pilotIds = farms.Select(f => f.FarmId).ToHashSet();
            pilotPeople.UnionWith(farms.Select(f => f.OwnerUserId));
            pilotPeople.UnionWith(rows!.FarmKeys.Farms.Where(f => pilotIds.Contains(f.FarmId)).SelectMany(f => f.Members.Select(m => m.UserId)));

            if (farms.Count > 0)
            {
                work = await TryReadAsync("work rows", () => workRows.ReadAsync(farms, sinceUtc, now, ct));
                alerts = await TryReadAsync("alert rows", () => alertRows.ReadAsync(farms, sinceUtc, now, ct));
                refused = await TryReadAsync("refused uploads", () => refusedUploads.ReadAsync(sinceUtc, now, ct))
                          ?? refused;
                events = await TryReadAsync("research events", () => researchEvents.ListForFarmsAsync(pilotIds, fromDay, ct));
                plotRows = await TryReadAsync("plots", () => plots.ReadAsync(farms, now, ct));
                profileRows = await TryReadAsync("starting profiles", () => profiles.ListForFarmsAsync(pilotIds, ct));
            }
            else
            {
                work = new PilotWorkRows([], [], [], 0);
                alerts = new PilotAlertRows([], [], [], [], 0, new HashSet<Guid>());
                events = [];
                plotRows = new PilotPlotRows([], new HashSet<Guid>());
                profileRows = [];
            }

            actionRows = await TryReadAsync("today actions", () => actions.ListAsync(ct));
            team = await TryReadAsync("team people", () => people.ListActiveAsync(ct));
            // The founder (the CTO's decision of 15 Dec), for the Today items the founder owns: the People page's own founder read.
            founder = await TryReadAsync("founder", () => PilotFounder.ReadAsync(people, directory, ct));
            costRows = await TryReadAsync("monthly costs", () => costs.ListAsync(ct));
        }

        return Result.Success(PilotOverview.Compose(new PilotOverviewInputs(
            now, cohort, exclusions.UserIds, pilotPeople, store, work, alerts, refused, events, actionRows, team, costRows, plotRows,
            profileRows, checkRows, changeRows)
        {
            Founder = founder,
        }));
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
            logger.LogWarning(ex, "Pilot overview: the {Part} could not be read; its boxes say so instead of a number.", part);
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
