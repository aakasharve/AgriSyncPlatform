// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (register S4 slice 2 / G40 / G42; doctrine P4, P10) - one rule for what a
// plot's season says about a record's day
using ShramSafal.Application.Ports;
using ShramSafal.Domain.Crops;
using ShramSafal.Domain.Logs;

namespace ShramSafal.Application.Services;

/// <summary>
/// What is known of one plot on THE DAY OF A RECORD, never on "now", used by both derivations that describe a record's day: the
/// per-plot rows of a record over several plots (<see cref="PlotEntryDerivation"/>) and the facts of an input use
/// (<see cref="InputUseDerivation"/>). The season is the ONE crop season of the plot covering the day
/// (<see cref="RecordMoneyPlace"/>'s rule: none or two means unknown, never the newest). Its day 0, schedule and stage are what
/// that season's followings say about the day (<see cref="IPlotSeasonBook"/>); a later season, or a schedule left later, takes
/// nothing away.
/// </summary>
public static class PlotSeasonOnDay
{
    /// <summary>The one crop season of <paramref name="plotId"/> (this farm) covering <paramref name="day"/>, or none.</summary>
    public static async Task<CropCycle?> CycleAsync(
        IShramSafalRepository repository, Guid farmId, Guid plotId, DateOnly day, CancellationToken ct) =>
        await RecordMoneyPlace.SeasonAsync(repository, farmId, plotId, day, ct) is { } cycleId
            ? await repository.GetCropCycleByIdAsync(cycleId, ct)
            : null;

    /// <summary>That season as <paramref name="book"/> reads it on the day. A stage is stated only from day 0 on.</summary>
    public static PlotDaySeason Of(IPlotSeasonBook book, CropCycle cycle, DateOnly day, out PlotSeason read)
    {
        ArgumentNullException.ThrowIfNull(book);
        ArgumentNullException.ThrowIfNull(cycle);
        read = book.On(cycle, day);
        return read.DayZero is { } dayZero
            ? new PlotDaySeason(
                cycle.Id, cycle.CropName, dayZero, read.DayZeroSource, read.TemplateId, day >= dayZero ? read.StageOn(day) : null)
            : new PlotDaySeason(cycle.Id, cycle.CropName, null, null, null, null);
    }
}
