using AgriSync.SharedKernel.Contracts.Ids;
using ShramSafal.Application.Contracts.Dtos;
using ShramSafal.Application.Ports;
using ShramSafal.Application.UseCases.ReferenceData.GetScheduleTemplates;
using ShramSafal.Domain.Compare;
using ShramSafal.Domain.Crops;
using ShramSafal.Domain.Logs;
using ShramSafal.Domain.Planning;
using ShramSafal.Domain.Schedules;

namespace ShramSafal.Application.Services;

// spec: plr-d10-redesign-real-integration-2026-10-25 (lane ATT-W; R29 path b, R13, R35)

/// <summary>
/// One step a followed schedule asks, as the attention board shows it. <see cref="Step"/> is what the matcher reads (its
/// <c>PlannedDate</c> is the day लक्ष द्या reminds: the schedule's own day, or the day a person moved it to); the rest is what the item
/// shows: which schedule, which activity and original day (what a move names), the schedule's own day number, the stage it sits in, and how
/// often the schedule stores it (<see cref="RepeatCode"/>, null when no repeat is stored: never guessed, P4).
/// </summary>
public sealed record BoardStep(
    ScheduledStep Step,
    Guid SubscriptionId,
    string ScheduleName,
    Guid ActivityId,
    DateOnly OriginalDate,
    int ScheduleDay,
    string? StageName,
    string? RepeatCode,
    // spec: plr-d10 lane POSTPONE-B - how many times the step was postponed = its move rows (history included). Appended with a default so every
    // existing construction compiles.
    int PostponeCount = 0)
{
    /// <summary>
    /// The same step on the day the SCHEDULE asks it (before any postpone). The plot's late count, health and rank are read on this day, so a
    /// postpone hides the step from the list for a while but never makes the plot look healthier.
    /// </summary>
    public BoardStep OnOriginalDay() => Step.PlannedDate == OriginalDate ? this : this with { Step = Step with { PlannedDate = OriginalDate } };
}

/// <summary>The steps of ONE followed schedule on one plot's current season.</summary>
public sealed record BoardScheduleSteps(Guid SubscriptionId, string ScheduleName, IReadOnlyList<BoardStep> Steps)
{
    /// <summary>Has any step of this schedule been moved off its own day?</summary>
    public bool AnyMoved => Steps.Any(s => s.Step.PlannedDate != s.OriginalDate);

    /// <summary>This schedule with every step on the day the schedule asks it (POSTPONE-B: lateness is judged on the original day).</summary>
    public BoardScheduleSteps OnOriginalDays() =>
        AnyMoved ? this with { Steps = Steps.Select(s => s.OnOriginalDay()).ToList() } : this;
}

/// <summary>
/// spec: plr-d10 lane ATT-W (R29) - what the board reads for the plots that have an Active subscription. Everything is read ONCE for the
/// request (<see cref="ScheduleBoardSteps.LoadAsync"/>): three reads in all, however many farms and plots, so the board adds no query
/// per plot (the CMP-D2 lesson, P001).
/// </summary>
public sealed class BoardScheduleSource
{
    public static readonly BoardScheduleSource None = new([], new Dictionary<Guid, ScheduleTemplateDto>(), []);

    // spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (slice 6) - his own versions in the task format (with their tasks) and the plans made from his own works:
    // a step written from a work carries that work's key, and a record a plan of the work was completed with counts for exactly that step. Empty = today's board.
    private IReadOnlyDictionary<Guid, ScheduleTemplate> ownVersions = new Dictionary<Guid, ScheduleTemplate>();
    private IReadOnlyList<OwnScheduleItem> ownItems = [];
    private IReadOnlyList<PlannedWork> ownPlans = [];

    internal BoardScheduleSource WithLoop(
        IReadOnlyDictionary<Guid, ScheduleTemplate> versions, IReadOnlyList<OwnScheduleItem> items, IReadOnlyList<PlannedWork> plans)
    {
        ownVersions = versions;
        ownItems = items;
        ownPlans = plans;
        return this;
    }

    /// <summary>
    /// slice 6: which recorded task of this plot-season each plan made from his own works was completed with (log task id -> the work's key). Empty when he
    /// has no own work there.
    /// </summary>
    public IReadOnlyDictionary<Guid, string> LinksFor(Guid plotId, Guid cropCycleId, IReadOnlyList<LogTask> tasks, IReadOnlyDictionary<Guid, DateOnly> logDays)
    {
        var ids = ownItems.Where(i => i.PlotId == plotId && i.CropCycleId == cropCycleId).Select(i => i.Id).ToHashSet();
        return ids.Count == 0
            ? new Dictionary<Guid, string>()
            : ScheduleTaskLines.Links(ownPlans.Where(p => p.OwnItemId is { } id && ids.Contains(id)), tasks, logDays);
    }

    private readonly IReadOnlyList<ScheduleSubscription> active;
    private readonly IReadOnlyDictionary<Guid, ScheduleTemplateDto> templates;
    private readonly IReadOnlyDictionary<(Guid Subscription, Guid Activity, DateOnly Original), DateOnly> latestMoves;
    private readonly Func<ScheduleTemplateId, MainScheduleFacts?> factsOf;
    private readonly IReadOnlyDictionary<Guid, Guid> farmOwners;

    // spec: plr-d10 lane CMP-OWN - farmOwners: the owner of each farm the subscriptions are on (the MainSchedule pick calls a schedule "his own"
    // only when its owner column names the owner of the PLOT's farm); a farm missing from it has no own plan.
    internal BoardScheduleSource(
        IReadOnlyList<ScheduleSubscription> active,
        IReadOnlyDictionary<Guid, ScheduleTemplateDto> templates,
        IReadOnlyList<ScheduleStepMove> moveRows,
        IReadOnlyDictionary<Guid, Guid>? farmOwners = null)
    {
        this.active = active;
        this.templates = templates;
        this.farmOwners = farmOwners ?? new Dictionary<Guid, Guid>();
        factsOf = MainScheduleFactsReader.FromListing(templates.Values);

        // moveRows come oldest first: the later row of a step replaces the earlier one (the latest wins; the history stays in the table).
        var latest = new Dictionary<(Guid Subscription, Guid Activity, DateOnly Original), DateOnly>();
        foreach (var move in moveRows.OrderBy(m => m.MovedAtUtc).ThenBy(m => m.Id))
        {
            latest[(move.ScheduleSubscriptionId, move.TemplateActivityId, move.OriginalDate)] = move.NewDate;
        }

        latestMoves = latest;

        // spec: plr-d10 lane POSTPONE-B - one move row = one postpone of that step; the history stays in the table, so the count is the rows.
        moveCounts = moveRows
            .GroupBy(m => (m.ScheduleSubscriptionId, m.TemplateActivityId, m.OriginalDate))
            .ToDictionary(g => g.Key, g => g.Count());
    }

    private readonly IReadOnlyDictionary<(Guid Subscription, Guid Activity, DateOnly Original), int> moveCounts;

    /// <summary>
    /// The steps the plot's followed schedules ask in <paramref name="cycle"/>, or <c>null</c> when the plot has NO Active subscription on that
    /// season - then the board is exactly today's (it reads the season's planned rows, P11). A plot with Active subscriptions whose schedules the
    /// caller may not read gets an empty list: still not today's rows (no double count, and a schedule he may not read is never described).
    /// </summary>
    public IReadOnlyList<BoardScheduleSteps>? For(Guid plotId, CropCycle cycle)
    {
        ArgumentNullException.ThrowIfNull(cycle);
        var followed = active
            .Where(s => s.PlotId == plotId && s.CropCycleId == cycle.Id && s.State == ScheduleSubscriptionState.Active)
            .ToList();
        if (followed.Count == 0)
        {
            return null;
        }

        var main = MainSchedule.Pick(followed, factsOf, farmOwners.TryGetValue(followed[0].FarmId.Value, out var farmOwner) ? farmOwner : null);
        IReadOnlyList<StageWindow> windows = [];
        if (main is not null && templates.TryGetValue(main.ScheduleTemplateId.Value, out var mainTemplate))
        {
            windows = ScheduleFollowEngine.StageWindows(
                ScheduleDefinitionMapper.From(mainTemplate), main.ReferenceDate ?? cycle.CountsFrom);
        }

        var ordered = followed
            .OrderBy(s => main is not null && s.Id == main.Id ? 0 : 1)
            .ThenBy(s => s.Origin == ScheduleOrigin.Own ? 1 : 0)
            .ThenBy(s => s.Slot is { } slot ? (int)slot : int.MaxValue)
            .ThenBy(s => s.AdoptedAtUtc)
            .ThenBy(s => s.Id)
            .ToList();

        var result = new List<BoardScheduleSteps>(ordered.Count);
        foreach (var sub in ordered)
        {
            if (!templates.TryGetValue(sub.ScheduleTemplateId.Value, out var template))
            {
                continue; // a schedule he may not read is never described
            }

            var definition = ScheduleDefinitionMapper.From(template);
            var dayZero = sub.ReferenceDate ?? cycle.CountsFrom;
            // slice 6: a step his own version wrote from one of his works carries the work's key (the plan of that work and this step are one line).
            var keyOf = sub.Origin == ScheduleOrigin.Own && ownVersions.TryGetValue(template.Id, out var version)
                ? version.ProjectedTaskKeyByActivity()
                : new Dictionary<Guid, string>();
            var steps = new List<BoardStep>();
            foreach (var expected in ScheduleFollowEngine.Expand(definition, dayZero))
            {
                var shown = latestMoves.TryGetValue((sub.Id, expected.ActivityId, expected.Date), out var moved) ? moved : expected.Date;
                var window = windows.FirstOrDefault(w => expected.Date >= w.From && expected.Date <= w.To);
                steps.Add(new BoardStep(
                    new ScheduledStep(
                        ScheduledStepIds.ForStep(sub.Id, expected.ActivityId, expected.Date),
                        expected.Title,
                        shown,
                        expected.Part,
                        expected.OperationKey,
                        expected.Role,
                        expected.NutrientKey,
                        expected.OnceOnly,
                        window?.From,
                        window?.To,
                        keyOf.GetValueOrDefault(expected.ActivityId)),
                    sub.Id,
                    template.Name,
                    expected.ActivityId,
                    expected.Date,
                    expected.Date.DayNumber - dayZero.DayNumber,
                    window?.Name,
                    RepeatCodeOf(definition, expected.ActivityId),
                    moveCounts.TryGetValue((sub.Id, expected.ActivityId, expected.Date), out var postponed) ? postponed : 0));
            }

            result.Add(new BoardScheduleSteps(sub.Id, template.Name, steps));
        }

        return result;
    }

    /// <summary>
    /// How often the schedule STORES an activity, as a code the phone words in either language: <c>every_n_days:N</c> or <c>per_week:N</c>.
    /// Null for a stored one-time work and for an activity that stores no repeat at all (never guessed from its name, P4).
    /// </summary>
    private static string? RepeatCodeOf(ScheduleDefinition definition, Guid activityId)
    {
        var activity = definition.Activities.FirstOrDefault(a => a.ActivityId == activityId);
        return activity switch
        {
            { FrequencyMode: FrequencyMode.EveryNDays, IntervalDays: { } n and > 0 } => $"every_n_days:{n}",
            { FrequencyMode: FrequencyMode.PerWeek, IntervalDays: { } n and > 0 } => $"per_week:{n}",
            _ => null,
        };
    }
}

/// <summary>
/// spec: plr-d10 lane ATT-W (R29) - loads what <see cref="BoardScheduleSource"/> needs, once for the request: the Active subscriptions of the
/// caller's farms (ONE read), the schedules they follow as the caller's library lists them with the followed ones added (ONE read, R7: never
/// <c>ScheduleLibrary.FindAsync</c>, which is the new-choice list and would lose a kept sample), the moves of those subscriptions (ONE read) and,
/// for the मुख्य pick (lane CMP-OWN: his own plan), the owner of each of those farms (ONE read).
/// When no farm has an Active subscription nothing more is read.
/// </summary>
public sealed class ScheduleBoardSteps(
    IShramSafalRepository repository,
    GetScheduleTemplatesHandler templates,
    IScheduleStepMoveStore moves,
    // spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (slice 6) - optional so every existing construction compiles; without them the board is today's.
    IOwnScheduleStore? ownStore = null,
    IScheduleFeedStore? feedStore = null)
{
    public async Task<BoardScheduleSource> LoadAsync(
        IReadOnlyCollection<Guid> farmIds, Guid callerUserId, CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(farmIds);
        if (farmIds.Count == 0)
        {
            return BoardScheduleSource.None;
        }

        var active = await repository.GetActiveScheduleSubscriptionsOfFarmsAsync(farmIds.ToList(), ct);
        if (active.Count == 0)
        {
            return BoardScheduleSource.None;
        }

        var listing = await templates.HandleAsync(callerUserId, active.Select(s => s.ScheduleTemplateId.Value).Distinct().ToList(), ct);
        if (!listing.IsSuccess)
        {
            // A library that cannot be read for this caller: no followed schedule is described, today's board stays (P11).
            return BoardScheduleSource.None;
        }

        var byId = (listing.Value ?? []).GroupBy(t => t.Id).ToDictionary(g => g.Key, g => g.First());
        var rows = await moves.GetForSubscriptionsAsync(active.Select(s => s.Id).ToList(), ct);
        // spec: plr-d10 lane CMP-OWN - the owner of each farm the plots are on (ONE read for all of them, no read per plot).
        var farmOwners = (await repository.GetFarmsChangedSinceAsync(
                active.Select(s => s.FarmId.Value).Distinct().ToList(), DateTime.UnixEpoch, ct))
            .DistinctBy(f => (Guid)f.Id)
            .ToDictionary(f => (Guid)f.Id, f => f.OwnerUserId.Value);
        var source = new BoardScheduleSource(active, byId, rows, farmOwners);

        // slice 6: his own versions in the task format, and the plans made from his own works (ONE read each; none when no plot follows his own version).
        var ownFollowed = active.Where(s => s.Origin == ScheduleOrigin.Own && byId.TryGetValue(s.ScheduleTemplateId.Value, out var t) && t.HasTaskFormat == true)
            .Select(s => s.ScheduleTemplateId.Value).Distinct().ToList();
        if (ownStore is null || feedStore is null || ownFollowed.Count == 0)
        {
            return source;
        }

        var versions = new Dictionary<Guid, ScheduleTemplate>();
        foreach (var id in ownFollowed)
        {
            if (await repository.GetScheduleTemplateWithTasksByIdAsync(id, ct) is { } version)
            {
                versions[id] = version;
            }
        }

        var items = await ownStore.GetOfFarmsAsync(active.Select(s => s.FarmId.Value).Distinct().ToList(), ct);
        var plans = items.Count == 0 ? [] : await feedStore.GetPlansOfItemsAsync(items.Select(i => i.Id).ToList(), ct);
        return source.WithLoop(versions, items, plans);
    }
}
