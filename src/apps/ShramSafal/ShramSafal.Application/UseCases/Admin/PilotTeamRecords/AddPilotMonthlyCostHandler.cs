// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2 2026-12-11, Task T13)
using AgriSync.BuildingBlocks.Abstractions;
using AgriSync.BuildingBlocks.Results;
using ShramSafal.Application.Ports;
using ShramSafal.Domain.ControlRoom;

namespace ShramSafal.Application.UseCases.Admin.PilotTeamRecords;

/// <summary>
/// What a team member sends for one cost of one month: the month (any day of it), the kind (<c>technology</c>, <c>team_time</c>
/// or <c>visits_and_travel</c>), whole rupees, whether it is a one-off research cost, a note, and the row it corrects (if any).
/// </summary>
public sealed record AddPilotMonthlyCostCommand(
    Guid ActorUserId,
    DateOnly? Month,
    string? Kind,
    long? Rupees,
    bool OneOffResearch,
    string? Note,
    Guid? ReplacesCostId);

/// <summary>One cost row as the route sends it back.</summary>
public sealed record PilotMonthlyCostDto(
    Guid CostId,
    DateOnly Month,
    string Kind,
    long Rupees,
    bool OneOffResearch,
    string? Note,
    Guid EnteredByUserId,
    DateTime EnteredAtUtc,
    Guid? ReplacesCostId)
{
    public static PilotMonthlyCostDto From(PilotMonthlyCost c) => new(
        c.Id,
        c.Month,
        PilotMonthlyCostWords.Kind.Word(c.Kind),
        c.Rupees,
        c.OneOffResearch,
        c.Note,
        c.EnteredByUserId,
        c.EnteredAtUtc,
        c.ReplacesCostId);
}

/// <summary>
/// Adds one row to <c>ssf.pilot_monthly_costs</c> (plan v2 T13). The kind word and the row's own rules are checked first; a
/// correction must name a row that exists and that no other row corrects yet. Nothing is ever changed or removed: the corrected
/// row stays as history and is no longer counted. No farm is read (the row names none), so there is no cross-farm audit row. The
/// route gate (tick <c>visits.mine</c> on a Platform seat) is the endpoint's.
/// </summary>
public sealed class AddPilotMonthlyCostHandler(IPilotMonthlyCostStore store, IClock clock)
{
    public const string WordUnknown = "pilot.word_unknown";
    public const string CostNotFound = "pilot.cost_not_found";
    public const string CostAlreadyCorrected = "pilot.cost_already_corrected";

    public async Task<Result<PilotMonthlyCostDto>> HandleAsync(AddPilotMonthlyCostCommand command, CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(command);

        if (!PilotMonthlyCostWords.Kind.TryParse(command.Kind, out var kind))
        {
            return Fail(Error.Validation(WordUnknown, "The kind must be technology, team_time or visits_and_travel."));
        }

        var draft = new PilotMonthlyCostDraft(command.Month, kind, command.Rupees, command.OneOffResearch, command.Note);
        if (PilotMonthlyCost.Refusal(draft) is { } refusal)
        {
            return Fail(Error.Validation(refusal, refusal switch
            {
                PilotMonthlyCost.MonthRequired => "Every cost needs its month.",
                PilotMonthlyCost.RupeesRequired => "Every cost needs its amount in rupees.",
                PilotMonthlyCost.RupeesNegative => "A cost cannot be below zero rupees.",
                PilotMonthlyCost.NoteTooLong => "The note can be 500 characters at most.",
                _ => "This cost cannot be recorded as entered.",
            }));
        }

        if (command.ReplacesCostId is { } replaces)
        {
            if (await store.FindAsync(replaces, ct) is null)
            {
                return Fail(Error.NotFound(CostNotFound, "The cost this corrects was not found."));
            }

            if (await store.IsReplacedAsync(replaces, ct))
            {
                return Fail(Error.Conflict(CostAlreadyCorrected, "This cost was already corrected; correct the newer row instead."));
            }
        }

        var cost = PilotMonthlyCost.Record(Guid.NewGuid(), draft, clock.UtcNow, command.ActorUserId, command.ReplacesCostId);
        if (!await store.TryAddAsync(cost, ct))
        {
            return Fail(Error.Conflict(CostAlreadyCorrected, "Someone corrected this cost just now; reload and try again."));
        }

        return Result.Success(PilotMonthlyCostDto.From(cost));
    }

    private static Result<PilotMonthlyCostDto> Fail(Error error) => Result.Failure<PilotMonthlyCostDto>(error);
}
