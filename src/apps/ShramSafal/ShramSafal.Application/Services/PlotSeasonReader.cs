// spec: facts-card-input-truth-2026-11-19 (lane FACTS, slice B)
using AgriSync.SharedKernel.Contracts.Ids;
using ShramSafal.Application.Contracts.Dtos;
using ShramSafal.Domain.Crops;
using ShramSafal.Domain.Logs;
using ShramSafal.Domain.Schedules;

namespace ShramSafal.Application.Services;

/// <summary>
/// A plot's crop, its day zero and its stages, as the server's own schedule engine holds them. <see cref="DayZero"/> is null when the
/// plot has no main schedule (P4: no schedule, no day); <see cref="StageOn"/> answers null for a day no stage holds.
/// </summary>
public sealed record PlotSeason(
    string? Crop, DateOnly? DayZero, string? DayZeroSource, Guid? TemplateId, Func<DateOnly, string?>? StageFor,
    // spec: plr-d10 schedule slice 12 - the plot's CURRENT crop season (the one the schedule page shows), when it has one, whether or not it follows a schedule.
    Guid? CropCycleId = null,
    // spec: plr-d10 register S4 slice 2 (CTO ruling 5 Dec, R001) - set by <see cref="IPlotSeasonBook"/> alone: the following that
    // covered the day asked, when one did. A work line of a record of that day is judged against it.
    ScheduleSubscription? FollowedThen = null)
{
    public static PlotSeason None { get; } = new(null, null, null, null, null);

    public string? StageOn(DateOnly day) => StageFor?.Invoke(day);
}

/// <summary>Reads a plot's <see cref="PlotSeason"/>. Read only: it never writes and never refuses anything.</summary>
public interface IPlotSeasonReader
{
    Task<PlotSeason> ReadAsync(Guid farmId, Guid plotId, Guid ownerUserId, CancellationToken ct = default);
}

/// <summary>What one farm's schedules say about any of its crop seasons on any day. Read once when opened; asking it does no I/O.</summary>
public interface IPlotSeasonBook
{
    /// <summary>
    /// <paramref name="season"/> on <paramref name="day"/> (<see cref="ScheduleOnDay"/>): its crop; the schedule, stages and following
    /// that covered that day, and none when nothing did - never what it follows now; and the day 0 counting for that day, with where
    /// it came from. A day nothing covered has a day 0 only when one was stated since; otherwise the crop only (P4).
    /// </summary>
    PlotSeason On(CropCycle season, DateOnly day);
}

/// <summary>
/// Opens a farm's <see cref="IPlotSeasonBook"/> (spec: plr-d10 register S4 slice 2, CTO ruling 5 Dec). THROWS when the schedule library
/// cannot be read: an answer made from half of it would replace what is known with "unknown".
/// </summary>
public interface IPlotSeasonsByDate
{
    Task<IPlotSeasonBook> OpenAsync(Guid farmId, Guid ownerUserId, CancellationToken ct = default);
}

/// <summary>
/// <see cref="IPlotSeasonReader"/> and <see cref="IPlotSeasonsByDate"/> over the one schedule engine the stage panel reads (the same
/// followed schedules, the same main-schedule pick, the same day zero and stage windows), so the ledger's day count is the plot's one day
/// count, not a second one.
///
/// <para><b>The only reader here, on purpose.</b> The planning gate's guard keeps every record door away from the schedule decision
/// (D-83 = 1: capture never waits for a schedule). This reader is not a door and asks no decision (<c>Decide</c> is never called): it is
/// reached only AFTER something is saved - by the input-use derivation, by the per-plot context of records over several plots
/// (<see cref="PlotEntryDerivation"/>, after a record, a season or a followed schedule is saved), each inside its own savepoint where a
/// failure is swallowed - and by the owner's rebuild. Whatever it reads or fails to read, what was saved is exactly as it was.</para>
/// </summary>
public sealed class PlotSeasonReader(ScheduleRequirement requirement) : IPlotSeasonReader, IPlotSeasonsByDate
{
    public async Task<PlotSeason> ReadAsync(Guid farmId, Guid plotId, Guid ownerUserId, CancellationToken ct = default)
    {
        var gathered = await requirement.FactsForPlotAsync(farmId, plotId, ownerUserId, ct);
        if (!gathered.IsSuccess || gathered.Value.Season is not { } season)
        {
            return PlotSeason.None;
        }

        var facts = gathered.Value;
        var followed = ScheduleRequirement.FollowedNow(facts, season);
        var main = MainSchedule.Pick(followed, MainScheduleFactsReader.FromListing(facts.Listing), facts.PlotFarmOwnerUserId);
        if (main is null)
        {
            // No main schedule: the crop is known, a day is not (P4).
            return PlotSeason.None with { Crop = season.CropName, CropCycleId = season.CycleId };
        }

        return Following(
            season.CropName, season.CycleId, season.StartDate, main.ScheduleTemplateId.Value, main.ReferenceDate, statedLater: false,
            ById(facts.Listing));
    }

    public async Task<IPlotSeasonBook> OpenAsync(Guid farmId, Guid ownerUserId, CancellationToken ct = default)
    {
        var history = await requirement.FollowHistoryAsync(farmId, ownerUserId, ct);
        return history.IsSuccess
            ? new Book(history.Value)
            : throw new InvalidOperationException($"The schedule library could not be read ({history.Error.Code}).");
    }

    private static Dictionary<Guid, ScheduleTemplateDto> ById(IReadOnlyList<ScheduleTemplateDto> listing) =>
        listing.GroupBy(t => t.Id).ToDictionary(g => g.Key, g => g.First());

    private static PlotSeason Following(
        string crop, Guid cropCycleId, DateOnly seasonStart, Guid templateId, DateOnly? referenceDate, bool statedLater,
        IReadOnlyDictionary<Guid, ScheduleTemplateDto> byId)
    {
        var dayZero = referenceDate ?? seasonStart;
        var definition = byId.TryGetValue(templateId, out var template) ? ScheduleDefinitionMapper.From(template) : null;
        return new PlotSeason(
            crop, dayZero, SourceOf(referenceDate, statedLater), templateId,
            definition is null ? null : day => ScheduleDefinitionMapper.StageHolding(definition, dayZero, day)?.Stage.Name,
            cropCycleId);
    }

    private static string SourceOf(DateOnly? referenceDate, bool statedLater) =>
        referenceDate is null ? DailyLogPlotEntry.DayZeroFromCropCycleStart
        : statedLater ? DailyLogPlotEntry.DayZeroStatedLater
        : DailyLogPlotEntry.DayZeroFromSchedule;

    private sealed class Book(FarmFollowHistory history) : IPlotSeasonBook
    {
        private readonly Func<ScheduleTemplateId, MainScheduleFacts?> _factsOf = MainScheduleFactsReader.FromListing(history.Listing);
        private readonly Dictionary<Guid, ScheduleTemplateDto> _byId = ById(history.Listing);

        public PlotSeason On(CropCycle season, DateOnly day)
        {
            ArgumentNullException.ThrowIfNull(season);
            var ofSeason = history.Subscriptions.Where(s => s.PlotId == season.PlotId && s.CropCycleId == season.Id).ToList();
            var crop = PlotSeason.None with { Crop = season.CropName, CropCycleId = season.Id };
            if (ScheduleOnDay.Pick(ofSeason, day, _factsOf, history.PlotFarmOwnerUserId) is not { } held)
            {
                return crop;
            }

            if (held.Followed is not { } followed)
            {
                // No schedule covered the day and a day 0 was stated since: a day count only, never a schedule or a stage taken up at
                // some other time.
                return crop with { DayZero = held.ReferenceDate, DayZeroSource = DailyLogPlotEntry.DayZeroStatedLater };
            }

            return Following(
                season.CropName, season.Id, season.CountsFrom, followed.ScheduleTemplateId.Value, held.ReferenceDate, held.StatedLater,
                _byId) with
            { FollowedThen = followed };
        }
    }
}
