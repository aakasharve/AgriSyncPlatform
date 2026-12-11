// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2 2026-12-11, Task T3; final audit 3)
using AgriSync.BuildingBlocks.Abstractions;
using AgriSync.BuildingBlocks.Results;
using ShramSafal.Application.Ports;
using ShramSafal.Domain.ControlRoom;

namespace ShramSafal.Application.UseCases.Admin.PilotTeamRecords;

/// <summary>
/// What a team member sends for one research event. Every closed answer is one of the stored words
/// (<see cref="PilotResearchWords"/>); <see cref="Reason"/> left out is "not established" and <see cref="Helped"/> left out
/// is "not seen" (nothing is claimed that was not seen). <see cref="ReplacesEventId"/> makes it a correction. The init-only
/// properties are the final audit's optional answers (each left out = not given).
/// </summary>
public sealed record AddPilotResearchEventCommand(
    Guid ActorUserId,
    Guid FarmId,
    DateOnly EventDate,
    string? Kind,
    bool AboutUse,
    DateOnly? WorkDay,
    string? Trigger,
    string? Assistance,
    int? JobsNoted,
    int? JobsFound,
    string? Part,
    int? TeamMinutes,
    string? Reason,
    string? Outcome,
    string? Helped,
    string? WhatHappened,
    string? FollowUp,
    Guid? ReplacesEventId)
{
    public DateTime? InteractionAtUtc { get; init; }

    public Guid? RecordId { get; init; }

    public string? PersonRole { get; init; }

    public Guid? PersonUserId { get; init; }

    public string? Evidence { get; init; }

    public bool? UsedForDecision { get; init; }

    public bool? ReplacedNotebookMemoryOrCalls { get; init; }

    public Guid? FollowUpOwnerUserId { get; init; }

    public DateOnly? FollowUpDue { get; init; }
}

/// <summary>One research event as the routes send it back: every closed answer as its stored word.</summary>
public sealed record PilotResearchEventDto(
    Guid EventId,
    Guid FarmId,
    DateOnly EventDate,
    DateTime? InteractionAtUtc,
    string Kind,
    Guid? RecordId,
    string? PersonRole,
    Guid? PersonUserId,
    bool AboutUse,
    DateOnly? WorkDay,
    string? Trigger,
    string? Assistance,
    string? Evidence,
    int? JobsNoted,
    int? JobsFound,
    bool? UsedForDecision,
    bool? ReplacedNotebookMemoryOrCalls,
    string Part,
    int? TeamMinutes,
    string Reason,
    string? Outcome,
    string Helped,
    string? WhatHappened,
    string? FollowUp,
    Guid? FollowUpOwnerUserId,
    DateOnly? FollowUpDue,
    bool WordsErased,
    Guid EnteredByUserId,
    DateTime EnteredAtUtc,
    Guid? ReplacesEventId)
{
    public static PilotResearchEventDto From(PilotResearchEvent e) => new(
        e.Id,
        e.FarmId,
        e.EventDate,
        e.InteractionAtUtc,
        PilotResearchWords.Kind.Word(e.Kind),
        e.RecordId,
        e.PersonRole is { } role ? PilotResearchWords.PersonRole.Word(role) : null,
        e.PersonUserId,
        e.AboutUse,
        e.WorkDay,
        e.Trigger is { } t ? PilotResearchWords.Trigger.Word(t) : null,
        e.Assistance is { } a ? PilotResearchWords.Assistance.Word(a) : null,
        e.Evidence is { } ev ? PilotResearchWords.Evidence.Word(ev) : null,
        e.JobsNoted,
        e.JobsFound,
        e.UsedForDecision,
        e.ReplacedNotebookMemoryOrCalls,
        PilotResearchWords.Part.Word(e.Part),
        e.TeamMinutes,
        PilotResearchWords.Reason.Word(e.Reason),
        e.Outcome is { } o ? PilotResearchWords.Outcome.Word(o) : null,
        PilotResearchWords.Helped.Word(e.Helped),
        e.WhatHappened,
        e.FollowUp,
        e.FollowUpOwnerUserId,
        e.FollowUpDue,
        e.WordsErasedAtUtc is not null,
        e.EnteredByUserId,
        e.EnteredAtUtc,
        e.ReplacesEventId);
}

/// <summary>
/// Adds one research event to <c>ssf.pilot_research_events</c>. Everything that can be checked without reading is checked first
/// (words, trigger and assistance only about a use, the record's own rules), so a refused entry writes no cross-farm audit row.
/// Then ONE audited read checks the farm and the named record. A correction is a new row naming the event it replaces, on the
/// same farm, and an event is corrected once: the old row is never touched. The route gate (tick <c>visits.mine</c> on a
/// Platform seat) is the endpoint's.
/// </summary>
public sealed class AddPilotResearchEventHandler(IPilotResearchEventStore store, IClock clock)
{
    public const string WordUnknown = "pilot.word_unknown";
    public const string AnswersOnlyAboutAUse = "pilot.answers_only_about_a_use";
    public const string AnswersRequired = "pilot.answers_required";
    public const string FarmNotFound = "pilot.farm_not_found";
    public const string RecordNotOnFarm = "pilot.record_not_on_farm";
    public const string ReplacedEventNotFound = "pilot.replaced_event_not_found";
    public const string CorrectionOtherFarm = "pilot.correction_other_farm";
    public const string AlreadyReplaced = "pilot.already_replaced";

    public async Task<Result<PilotResearchEventDto>> HandleAsync(AddPilotResearchEventCommand command, CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(command);

        if (!PilotResearchWords.Kind.TryParse(command.Kind, out var kind)
            || !PilotResearchWords.Part.TryParse(command.Part, out var part)
            || !ParseOrDefault(PilotResearchWords.Reason, command.Reason, PilotEventReason.NotEstablished, out var reason)
            || !ParseOrDefault(PilotResearchWords.Helped, command.Helped, PilotHelped.NotSeen, out var helped)
            || !ParseOptional(PilotResearchWords.Outcome, command.Outcome, out var outcome)
            || !ParseOptional(PilotResearchWords.Trigger, command.Trigger, out var trigger)
            || !ParseOptional(PilotResearchWords.Assistance, command.Assistance, out var assistance)
            || !ParseOptional(PilotResearchWords.Evidence, command.Evidence, out var evidence)
            || !ParseOptional(PilotResearchWords.PersonRole, command.PersonRole, out var personRole))
        {
            return Fail(Error.Validation(WordUnknown, "One of the answers is not on its list."));
        }

        PilotUseAnswers? use = null;
        if (command.AboutUse)
        {
            if (command.WorkDay is not { } workDay || trigger is not { } t || assistance is not { } a)
            {
                return Fail(Error.Validation(
                    AnswersRequired, "An event about a use needs the work day, the trigger and the help given (\"don't know\" is an answer)."));
            }

            use = new PilotUseAnswers(workDay, t, a, command.JobsNoted, command.JobsFound);
        }
        else if (command.WorkDay is not null || trigger is not null || assistance is not null
                 || command.JobsNoted is not null || command.JobsFound is not null)
        {
            return Fail(Error.Validation(
                AnswersOnlyAboutAUse, "The work day, the trigger, the help given and the jobs are answered only when the event is about a use."));
        }

        var now = clock.UtcNow;
        var draft = new PilotResearchEventDraft(
            command.FarmId, command.EventDate, kind, use, part, command.TeamMinutes, reason, outcome, helped,
            command.WhatHappened, command.FollowUp)
        {
            InteractionAtUtc = command.InteractionAtUtc,
            RecordId = command.RecordId,
            PersonRole = personRole,
            PersonUserId = command.PersonUserId,
            Evidence = evidence,
            UsedForDecision = command.UsedForDecision,
            ReplacedNotebookMemoryOrCalls = command.ReplacedNotebookMemoryOrCalls,
            FollowUpOwnerUserId = command.FollowUpOwnerUserId,
            FollowUpDue = command.FollowUpDue,
        };
        if (PilotResearchEvent.Refusal(draft, now) is { } refusal)
        {
            return Fail(Error.Validation(refusal, "This event cannot be recorded as entered."));
        }

        switch (await store.CheckFarmAsync(command.FarmId, command.RecordId, command.ActorUserId, ct))
        {
            case PilotFarmCheck.FarmMissing:
                return Fail(Error.NotFound(FarmNotFound, "No farm has this id."));
            case PilotFarmCheck.RecordNotOnFarm:
                return Fail(Error.Validation(RecordNotOnFarm, "The record named is not one of this farm's records."));
        }

        if (command.ReplacesEventId is { } replacedId)
        {
            var replaced = await store.FindAsync(replacedId, ct);
            if (replaced is null)
            {
                return Fail(Error.NotFound(ReplacedEventNotFound, "The event to correct was not found."));
            }

            if (replaced.FarmId != command.FarmId)
            {
                return Fail(Error.Validation(CorrectionOtherFarm, "A correction stays on the farm of the event it corrects."));
            }

            if (await store.IsReplacedAsync(replacedId, ct))
            {
                return Fail(AlreadyReplacedError());
            }
        }

        var researchEvent = PilotResearchEvent.Record(Guid.NewGuid(), draft, now, command.ActorUserId, command.ReplacesEventId);
        if (!await store.TryAddAsync(researchEvent, ct))
        {
            return Fail(AlreadyReplacedError());
        }

        return Result.Success(PilotResearchEventDto.From(researchEvent));
    }

    private static Error AlreadyReplacedError() =>
        Error.Conflict(AlreadyReplaced, "This event was corrected already; correct the newest one.");

    private static Result<PilotResearchEventDto> Fail(Error error) => Result.Failure<PilotResearchEventDto>(error);

    private static bool ParseOrDefault<T>(PilotWordList<T> list, string? word, T fallback, out T value) where T : struct, Enum
    {
        if (word is null)
        {
            value = fallback;
            return true;
        }

        return list.TryParse(word, out value);
    }

    private static bool ParseOptional<T>(PilotWordList<T> list, string? word, out T? value) where T : struct, Enum
    {
        if (word is null)
        {
            value = null;
            return true;
        }

        var ok = list.TryParse(word, out var parsed);
        value = ok ? parsed : null;
        return ok;
    }
}
