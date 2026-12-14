// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2 2026-12-11, Task T18)
using AgriSync.BuildingBlocks.Abstractions;
using AgriSync.BuildingBlocks.Results;
using ShramSafal.Application.Ports;
using ShramSafal.Domain.ControlRoom;

namespace ShramSafal.Application.UseCases.Admin.PilotTeamRecords;

/// <summary>
/// What a team member sends for one voice check: the India day, whose recording (<c>team_test</c>; <c>farmer</c> is refused for
/// now) and a short label for it, the speech and understanding models with versions and the prompt version as typed, what was
/// said and what the app got, the plot, workers, amount and money each <c>right</c>, <c>wrong</c> or <c>not_said</c>, the kind of
/// miss (<c>heard_wrong</c>, <c>understood_wrong</c>, <c>added</c>, <c>missing</c>) when a detail is wrong, the wait in seconds,
/// the cost units, and the row it corrects (if any).
/// </summary>
public sealed record AddPilotVoiceCheckCommand(
    Guid ActorUserId,
    DateOnly? CheckedOn,
    string? RecordingFrom,
    string? RecordingLabel,
    string? SpeechModel,
    string? SpeechModelVersion,
    string? UnderstandingModel,
    string? UnderstandingModelVersion,
    string? PromptVersion,
    string? WhatWasSaid,
    string? WhatTheAppGot,
    string? Plot,
    string? Workers,
    string? Amount,
    string? Money,
    string? KindOfMiss,
    decimal? WaitSeconds,
    decimal? CostUnits,
    Guid? ReplacesCheckId);

/// <summary>One voice check as the route sends it back.</summary>
public sealed record PilotVoiceCheckDto(
    Guid CheckId,
    DateOnly CheckedOn,
    string RecordingFrom,
    string RecordingLabel,
    string SpeechModel,
    string SpeechModelVersion,
    string UnderstandingModel,
    string UnderstandingModelVersion,
    string PromptVersion,
    string WhatWasSaid,
    string WhatTheAppGot,
    string Plot,
    string Workers,
    string Amount,
    string Money,
    bool EveryDetailRight,
    string? KindOfMiss,
    decimal? WaitSeconds,
    decimal? CostUnits,
    Guid EnteredByUserId,
    DateTime EnteredAtUtc,
    Guid? ReplacesCheckId)
{
    public static PilotVoiceCheckDto From(PilotVoiceCheck c) => new(
        c.Id,
        c.CheckedOn,
        PilotVoiceCheckWords.RecordingFrom.Word(c.RecordingFrom),
        c.RecordingLabel,
        c.SpeechModel,
        c.SpeechModelVersion,
        c.UnderstandingModel,
        c.UnderstandingModelVersion,
        c.PromptVersion,
        c.WhatWasSaid,
        c.WhatTheAppGot,
        PilotVoiceCheckWords.Detail.Word(c.Plot),
        PilotVoiceCheckWords.Detail.Word(c.Workers),
        PilotVoiceCheckWords.Detail.Word(c.Amount),
        PilotVoiceCheckWords.Detail.Word(c.Money),
        c.EveryDetailRight,
        c.KindOfMiss is { } miss ? PilotVoiceCheckWords.Miss.Word(miss) : null,
        c.WaitSeconds,
        c.CostUnits,
        c.EnteredByUserId,
        c.EnteredAtUtc,
        c.ReplacesCheckId);
}

/// <summary>
/// Adds one row to <c>ssf.pilot_voice_checks</c> (plan v2 T18). The words and the row's own rules are checked first (a farmer's
/// recording is refused with <see cref="PilotVoiceCheck.FarmerRecordingWaitsForConsent"/>); a correction must name a row that
/// exists and that no other row corrects yet. Nothing is ever changed or removed. No farm is read (the row names none) and no voice
/// try is read (<c>ai_jobs</c> is never touched), so there is no cross-farm audit row. The route gate (tick <c>visits.mine</c> on a
/// Platform seat) is the endpoint's.
/// </summary>
public sealed class AddPilotVoiceCheckHandler(IPilotVoiceCheckStore store, IClock clock)
{
    public const string WordUnknown = AddPilotMonthlyCostHandler.WordUnknown;
    public const string CheckNotFound = "pilot.voice_check_not_found";
    public const string CheckAlreadyCorrected = "pilot.voice_check_already_corrected";

    public async Task<Result<PilotVoiceCheckDto>> HandleAsync(AddPilotVoiceCheckCommand command, CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(command);

        if (!PilotVoiceCheckWords.RecordingFrom.TryParse(command.RecordingFrom, out var from))
        {
            return Fail(Error.Validation(WordUnknown, "Whose recording must be team_test (farmers' own recordings wait for the legal check)."));
        }

        if (!PilotVoiceCheckWords.Detail.TryParse(command.Plot, out var plot)
            || !PilotVoiceCheckWords.Detail.TryParse(command.Workers, out var workers)
            || !PilotVoiceCheckWords.Detail.TryParse(command.Amount, out var amount)
            || !PilotVoiceCheckWords.Detail.TryParse(command.Money, out var money))
        {
            return Fail(Error.Validation(WordUnknown, "The plot, workers, amount and money must each be right, wrong or not_said."));
        }

        PilotVoiceMiss? miss = null;
        if (command.KindOfMiss is not null)
        {
            if (!PilotVoiceCheckWords.Miss.TryParse(command.KindOfMiss, out var parsed))
            {
                return Fail(Error.Validation(WordUnknown, "The kind of miss must be heard_wrong, understood_wrong, added or missing."));
            }

            miss = parsed;
        }

        var draft = new PilotVoiceCheckDraft(
            command.CheckedOn, from, command.RecordingLabel, command.SpeechModel, command.SpeechModelVersion, command.UnderstandingModel,
            command.UnderstandingModelVersion, command.PromptVersion, command.WhatWasSaid, command.WhatTheAppGot, plot, workers, amount,
            money, miss, command.WaitSeconds, command.CostUnits);
        var now = clock.UtcNow;
        if (PilotVoiceCheck.Refusal(draft, now) is { } refusal)
        {
            return Fail(Error.Validation(refusal, refusal switch
            {
                PilotVoiceCheck.DateRequired => "Every voice check needs the day it was checked.",
                PilotVoiceCheck.DateInFuture => "A voice check cannot be dated after today.",
                PilotVoiceCheck.FarmerRecordingWaitsForConsent =>
                    "Farmers' own recordings wait for the legal check of the consent notice; check a team test recording instead.",
                PilotVoiceCheck.LabelRequired => "Every voice check needs a short label for the recording.",
                PilotVoiceCheck.VersionsRequired =>
                    "Every voice check needs the speech model and version, the understanding model and version, and the prompt version.",
                PilotVoiceCheck.WordsRequired => "Every voice check needs what was said and what the app got.",
                PilotVoiceCheck.TooLong =>
                    "A label is 100 characters at most, a model 64, a version 128, and what was said or what the app got 1000.",
                PilotVoiceCheck.NoDetailSaid => "At least one of the plot, workers, amount and money must have been said.",
                PilotVoiceCheck.MissKindRequired => "A check with a wrong detail needs the kind of miss.",
                PilotVoiceCheck.MissKindWithoutMiss => "A kind of miss is given only when a detail is wrong.",
                PilotVoiceCheck.WaitOutOfRange => "The wait is between 0 and 3600 seconds.",
                PilotVoiceCheck.CostOutOfRange => "The cost cannot be below zero.",
                _ => "This voice check cannot be recorded as entered.",
            }));
        }

        if (command.ReplacesCheckId is { } replaces)
        {
            if (await store.FindAsync(replaces, ct) is null)
            {
                return Fail(Error.NotFound(CheckNotFound, "The voice check this corrects was not found."));
            }

            if (await store.IsReplacedAsync(replaces, ct))
            {
                return Fail(Error.Conflict(CheckAlreadyCorrected, "This voice check was already corrected; correct the newer row instead."));
            }
        }

        var check = PilotVoiceCheck.Record(Guid.NewGuid(), draft, now, command.ActorUserId, command.ReplacesCheckId);
        if (!await store.TryAddAsync(check, ct))
        {
            return Fail(Error.Conflict(CheckAlreadyCorrected, "Someone corrected this voice check just now; reload and try again."));
        }

        return Result.Success(PilotVoiceCheckDto.From(check));
    }

    private static Result<PilotVoiceCheckDto> Fail(Error error) => Result.Failure<PilotVoiceCheckDto>(error);
}
