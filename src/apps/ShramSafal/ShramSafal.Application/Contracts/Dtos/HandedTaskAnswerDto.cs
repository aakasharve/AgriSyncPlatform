namespace ShramSafal.Application.Contracts.Dtos;

/// <summary>
/// spec: r18-build-plan-2026-12-31 (F9) — what the server says, on the answer to a note's save, about the work given to the speaker
/// that the note tells of. Additive: only a phone that knows it reads it, and it is plain words (no enum any phone parses strictly).
/// </summary>
/// <param name="Outcome">
/// <c>closed</c>: exactly one clear match, and the server marked it done from this note (<see cref="Tasks"/> holds that one task).
/// <c>ask</c>: there was doubt (several candidates, or words the server's table does not know), so NOTHING was marked; the phone
/// may ask "हे काम पूर्ण झालं का?" about the first of <see cref="Tasks"/>.
/// </param>
/// <param name="Tasks">The task(s), the closest day first.</param>
public sealed record HandedTaskAnswerDto(string Outcome, IReadOnlyList<HandedTaskDto> Tasks)
{
    public const string Closed = "closed";
    public const string Ask = "ask";
}

/// <summary>One task given to the speaker, as the saved screen names it.</summary>
/// <param name="PlannedWorkId">The task.</param>
/// <param name="Title">The task's own words (he was given it, so he reads them).</param>
/// <param name="PlotIds">The plots of the task this note is the work of (the ones still waiting for it when the note was read).</param>
/// <param name="Source">Where it came from: <c>schedule</c> (शेड्यूलमधून), <c>planning</c> (नियोजनातून), <c>note</c> (मागच्या नोंदीतून).</param>
/// <param name="DueDate">Its day.</param>
/// <param name="DaysLate">How many days before the note's day it was due (0 = that day).</param>
/// <param name="Status">Its status now, in the planned-work wire words (<c>Done</c> after a close).</param>
public sealed record HandedTaskDto(
    Guid PlannedWorkId,
    string Title,
    IReadOnlyList<Guid> PlotIds,
    string Source,
    DateOnly DueDate,
    int DaysLate,
    string Status);
