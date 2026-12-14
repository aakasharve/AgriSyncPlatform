// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2, frozen 11 Dec 2026; Task T13)
using ShramSafal.Application.Ports;
using ShramSafal.Application.UseCases.Admin.GetCompanyMis;
using ShramSafal.Domain.ControlRoom;

namespace ShramSafal.Application.UseCases.Admin.GetPilotOverview;

/// <summary>
/// Everything tile 12 is counted from. <see cref="Records"/> are the pilot farms' classified records (null, with
/// <see cref="WorkReason"/>, when they could not be read); a null <see cref="Costs"/> or <see cref="Plots"/> could not be read, and
/// every line built on it says why, never a zero.
/// </summary>
public sealed record PilotCostInputs(
    IReadOnlyList<PilotFarm> Farms,
    IReadOnlyList<PilotRecord>? Records,
    string? WorkReason,
    IReadOnlyList<PilotMonthlyCost>? Costs,
    PilotPlotRows? Plots,
    DateTime CountedAtUtc);

/// <summary>
/// spec: trusted-control-room-2026-11-20 (pilot plan v2 §5 <c>pilot.costPerFarm</c>, Task T13). Tile 12, "Cost per pilot farm",
/// pure. The month is the India calendar month of the counting instant; the team's entries for it are the rows of
/// <c>ssf.pilot_monthly_costs</c> for that month that no later row replaces (<see cref="PilotMonthlyCost.Current"/>).
/// <list type="bullet">
/// <item><b>The figure</b>: the month's costs that are not one-off research (technology, team time, visits and travel), divided by
/// the pilot farms, in whole rupees. With no such entry for the month it is not counted (<c>costs_not_entered</c>), never 0.</item>
/// <item><b>Per active farm</b>: the same costs divided by the active farms: pilot farms with at least one day actually used this
/// month (a real saved record, never practice, by its phone day, on or after the farm's pilot start). No active farm gives a
/// reason, never 0.</item>
/// <item><b>Per active acre</b>: the same costs divided by the area of the active farms' plots (<c>Plot.AreaInAcres</c>). Sample
/// plots live only on the phone and never reach <c>ssf.plots</c>, so they are never counted; a plot with no area is counted in its
/// own line and adds no acres (never guessed).</item>
/// <item><b>One-off research</b> is shown apart and never enters the three figures.</item>
/// </list>
/// All rupee figures are whole rupees (rounded half away from zero); the team's own cost, on the staff console only.
/// </summary>
public static class PilotCosts
{
    public const string MonthCosts = "monthCosts";
    public const string PilotFarms = "pilotFarms";
    public const string PerActiveFarm = "perActiveFarm";
    public const string ActiveFarms = "activeFarms";
    public const string PerActiveAcre = "perActiveAcre";
    public const string ActiveAcres = "activeAcres";
    public const string PlotsWithoutArea = "plotsWithoutArea";
    public const string ResearchCosts = "researchCosts";

    public static readonly IReadOnlyList<string> LineKeys =
        [MonthCosts, PilotFarms, PerActiveFarm, ActiveFarms, PerActiveAcre, ActiveAcres, PlotsWithoutArea, ResearchCosts];

    /// <summary>The first day of the India month <paramref name="countedAtUtc"/> is in.</summary>
    public static DateOnly MonthStart(DateTime countedAtUtc) => PilotMonthlyCost.MonthOf(GetCompanyMisHandler.IstDay(countedAtUtc));

    public static PilotTileDto Tile(int number, string key, PilotCostInputs input)
    {
        ArgumentNullException.ThrowIfNull(input);
        if (input.Farms.Count == 0)
        {
            return NotMeasured(number, key, PilotOverview.NoPilotFarmYet);
        }

        if (input.Costs is null)
        {
            return NotMeasured(number, key, PilotOverview.CostsNotReadable);
        }

        var now = input.CountedAtUtc;
        var today = GetCompanyMisHandler.IstDay(now);
        var month = PilotMonthlyCost.MonthOf(today);
        var thisMonth = PilotMonthlyCost.Current(input.Costs, now).Where(c => c.Month == month).ToList();
        var serving = thisMonth.Where(c => !c.OneOffResearch).ToList();
        var research = thisMonth.Where(c => c.OneOffResearch).ToList();
        long? total = serving.Count == 0 ? null : serving.Sum(c => c.Rupees);
        var costsReason = total is null ? PilotOverview.CostsNotEntered : null;

        // The active farms: a day actually used this month, as a pilot farm.
        IReadOnlyList<PilotFarm>? active = null;
        if (input.WorkReason is null && input.Records is { } records)
        {
            active = input.Farms
                .Where(f => records.Any(r => r.FarmId == f.FarmId
                                             && r.Saved
                                             && r.PhoneDay >= Later(month, f.StartDay)
                                             && r.PhoneDay <= today))
                .ToList();
        }

        var workReason = active is null ? input.WorkReason ?? PilotOverview.WorkRowsNotReadable : null;

        // The active farms' plots: every real plot (sample plots are never on the server); one with no area is listed, never guessed.
        string? plotsReason = workReason;
        decimal acres = 0;
        var withoutArea = 0;
        if (active is not null)
        {
            if (input.Plots is not { } plots)
            {
                plotsReason = PilotOverview.PlotsNotReadable;
            }
            else if (active.Any(f => plots.FarmsNotReadable.Contains(f.FarmId)))
            {
                plotsReason = PilotOverview.FarmsNotReadable;
            }
            else
            {
                var activeIds = active.Select(f => f.FarmId).ToHashSet();
                var mine = plots.Plots.Where(p => activeIds.Contains(p.FarmId)).ToList();
                acres = mine.Where(p => p.AreaInAcres > 0).Sum(p => p.AreaInAcres);
                withoutArea = mine.Count(p => p.AreaInAcres <= 0);
            }
        }

        string? perFarmReason = costsReason ?? workReason ?? (active!.Count == 0 ? PilotOverview.NoActiveFarmThisMonth : null);
        string? perAcreReason = perFarmReason ?? plotsReason ?? (acres == 0 ? PilotOverview.NoPlotArea : null);

        return new PilotTileDto(
            number,
            key,
            total is { } t ? Rupees(t, input.Farms.Count) : null,
            null,
            null,
            costsReason,
            [
                total is { } m ? PilotLine.Counted(MonthCosts, m) : PilotLine.NotMeasured(MonthCosts, costsReason!),
                PilotLine.Counted(PilotFarms, input.Farms.Count),
                perFarmReason is null
                    ? PilotLine.Counted(PerActiveFarm, Rupees(total!.Value, active!.Count))
                    : PilotLine.NotMeasured(PerActiveFarm, perFarmReason),
                workReason is null ? PilotLine.Counted(ActiveFarms, active!.Count, input.Farms.Count) : PilotLine.NotMeasured(ActiveFarms, workReason),
                perAcreReason is null
                    ? PilotLine.Counted(PerActiveAcre, Rupees(total!.Value, acres))
                    : PilotLine.NotMeasured(PerActiveAcre, perAcreReason),
                plotsReason is null ? PilotLine.Counted(ActiveAcres, acres) : PilotLine.NotMeasured(ActiveAcres, plotsReason),
                plotsReason is null ? PilotLine.Counted(PlotsWithoutArea, withoutArea) : PilotLine.NotMeasured(PlotsWithoutArea, plotsReason),
                research.Count == 0
                    ? PilotLine.NotMeasured(ResearchCosts, PilotOverview.NoResearchCostThisMonth)
                    : PilotLine.Counted(ResearchCosts, research.Sum(c => c.Rupees)),
            ]);
    }

    /// <summary>Whole rupees of <paramref name="rupees"/> shared over <paramref name="by"/> (rounded half away from zero).</summary>
    public static int Rupees(long rupees, decimal by) =>
        by <= 0
            ? throw new ArgumentOutOfRangeException(nameof(by), "A share needs something to share over.")
            : (int)Math.Round(rupees / by, 0, MidpointRounding.AwayFromZero);

    private static DateOnly Later(DateOnly a, DateOnly b) => a > b ? a : b;

    private static PilotTileDto NotMeasured(int number, string key, string reason) =>
        new(number, key, null, null, null, reason, LineKeys.Select(k => PilotLine.NotMeasured(k, reason)).ToList());
}
