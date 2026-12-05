// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (test app register G10 and G25; founder D-205, D-204; doctrine P4, P7)
using ShramSafal.Domain.Logs;

namespace ShramSafal.Domain.Compliance;

/// <summary>
/// The plots a warning about ONE record stands on, and the crop season it is filed under on each.
/// <list type="bullet">
/// <item>A record of one plot: that plot and the record's own season.</item>
/// <item>A record over several plots (D-205): each of its plots, with the ONE season of that plot covering the record's day
/// (<see cref="ComplianceEvaluationInput.SharedRecordSeasons"/>; none or two = unknown). It stays ONE record: nothing of what it
/// reports is counted, divided or repeated per plot (P7), and its warning says so.</item>
/// <item>A record whose "which plot" is not answered (<see cref="OpenPlace"/>, D-204): no plot, until he answers.</item>
/// <item>A whole-farm record: no plot. A warning row needs one, and inventing it is ruled out.</item>
/// </list>
/// </summary>
internal static class RecordWarningPlaces
{
    public const string SharedNoteEn = "This is one record covering several plots.";
    public const string SharedNoteMr = "ही अनेक प्लॉटची एकच नोंद आहे.";

    public static bool IsShared(DailyLog log) => log.Scope == DailyLogScope.MultiPlot;

    public static IReadOnlyList<(Guid PlotId, Guid? CropCycleId)> Of(ComplianceEvaluationInput input, DailyLog log)
    {
        if (input.UndecidedPlaceLogIds?.Contains(log.Id) == true)
        {
            return [];
        }

        if (log.PlotId is { } onePlot)
        {
            return [(onePlot, log.CropCycleId)];
        }

        return IsShared(log)
            ? log.PlotIds
                .Select(plot => (
                    plot,
                    input.SharedRecordSeasons?.TryGetValue((log.Id, plot), out var season) == true ? season : (Guid?)null))
                .ToList()
            : [];
    }

    /// <summary>The warning's words for <paramref name="log"/>: a shared record's say it is one record.</summary>
    public static (string En, string Mr) Words(DailyLog log, string en, string mr) =>
        IsShared(log) ? ($"{en} {SharedNoteEn}", $"{mr} {SharedNoteMr}") : (en, mr);
}
