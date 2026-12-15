// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2 2026-12-11, Task T14, read lists)
using AgriSync.BuildingBlocks.Results;
using ShramSafal.Application.Ports;
using ShramSafal.Application.UseCases.Admin.GetPilotOverview;
using ShramSafal.Domain.ControlRoom;

namespace ShramSafal.Application.UseCases.Admin.PilotTeamRecords;

/// <summary>ActorId is the staff member reading; IsPlatformSeat is true when the caller's seat is the Platform's.</summary>
public sealed record GetPilotTeamRecordsQuery(Guid ActorId, bool IsPlatformSeat);

/// <summary>
/// One row of a team list: the row's own fields (<see cref="Record"/>, as its add route sends it back), the row it replaces
/// (<see cref="ReplacesId"/>, null for a first entry) and the later row that replaces it (<see cref="ReplacedById"/>, null while it is
/// the current one), so the page can say "replaces an earlier record" and keep the old one in history. Who entered it (decision B of
/// 15 Dec): <see cref="EnteredByYou"/> is true when the caller entered it; <see cref="EnteredByName"/> is the display name of the team
/// person (active or removed) whose sign-in user entered it, null when no team row names that user. The page says "You", the name, or
/// "Team member"; it never needs a user id for it.
/// </summary>
public sealed record PilotTeamRecordDto<T>(T Record, Guid? ReplacesId, Guid? ReplacedById, string? EnteredByName, bool EnteredByYou);

/// <summary>
/// One team list, newest entry first: at most <see cref="Cap"/> rows (<see cref="Shown"/>), and <see cref="Total"/> rows in all. When
/// <see cref="Total"/> is more than <see cref="Shown"/> the list was cut at the cap, and the answer says so; it is never cut silently.
/// </summary>
public sealed record PilotTeamRecordsDto<T>(string Kind, int Total, int Cap, int Shown, IReadOnlyList<PilotTeamRecordDto<T>> Items);

/// <summary>
/// One farm starting profile row on the Team records page. When owner erasure cleared the answers (<see cref="AnswersErased"/>) every
/// answer is null: the farm, the day, the yes or no, who entered it and the chain stay.
/// </summary>
public sealed record PilotTeamProfileDto(
    Guid ProfileId,
    Guid FarmId,
    DateOnly RecordedOn,
    bool FarmerSaidYes,
    bool AnswersErased,
    string? AgeGroup,
    string? PhoneComfort,
    string? ReadingComfortAndLanguage,
    string? MainCropAndStage,
    string? PlotsUsed,
    string? LabourDependency,
    string? RecordsKeptBefore,
    string? WhoManagesTheFarm,
    string? NetworkAtTheFarm,
    string? WhyTheyTriedIt,
    Guid EnteredByUserId,
    DateTime EnteredAtUtc,
    Guid? ReplacesProfileId)
{
    public static PilotTeamProfileDto From(PilotFarmProfile p)
    {
        // Erased answers are never sent, whatever the row holds (the table's own check keeps them empty as well).
        var answers = p.AnswersErasedAtUtc is null ? p.Answers : PilotFarmProfileAnswers.None;
        return new PilotTeamProfileDto(
            p.Id, p.FarmId, p.RecordedOn, p.FarmerSaidYes, p.AnswersErasedAtUtc is not null, answers.AgeGroup, answers.PhoneComfort,
            answers.ReadingComfortAndLanguage, answers.MainCropAndStage, answers.PlotsUsed, answers.LabourDependency,
            answers.RecordsKeptBefore, answers.WhoManagesTheFarm, answers.NetworkAtTheFarm, answers.WhyTheyTriedIt, p.EnteredByUserId,
            p.EnteredAtUtc, p.ReplacesProfileId);
    }
}

/// <summary>
/// One person of the team for the Today owner picker: id, display name, and whether it is the caller's own row (the person's
/// linked user is the caller). The linked user itself is not sent. The founder's entry (<see cref="IsFounder"/>, the CTO's decision
/// of 15 Dec) has no person id: the founder holds the Platform Owner seat and never has a person row; its name is the one the People
/// page gives its founder row, and <see cref="IsYou"/> is true when the caller is the founder.
/// </summary>
public sealed record PilotTeamPersonDto(Guid? PersonId, string DisplayName, bool IsYou, bool IsFounder = false);

/// <summary>
/// Who can own a Today item: the founder first (one entry, while someone holds the Platform Owner seat), then the active people of
/// the team, oldest added first (staff only, never a farmer).
/// </summary>
public sealed record PilotTeamPeopleDto(IReadOnlyList<PilotTeamPersonDto> People);

/// <summary>The six team lists' words (the route's last segment and the answer's <c>kind</c>), and the one cap they share.</summary>
public static class PilotTeamRecordList
{
    /// <summary>The newest rows a list answers with; the total beside it says how many there are in all.</summary>
    public const int Cap = 200;

    public const string ResearchEvents = "research-events";
    public const string Actions = "actions";
    public const string Costs = "costs";
    public const string Profiles = "profiles";
    public const string VoiceChecks = "voice-checks";
    public const string Changes = "changes";

    /// <summary>The six kinds, in the order the page's tabs show them.</summary>
    public static IReadOnlyList<string> Kinds { get; } = [ResearchEvents, Actions, Costs, Profiles, VoiceChecks, Changes];

    /// <summary>
    /// The list as the page shows it: newest entry first (entry time, then id), at most <see cref="Cap"/> rows, each with the row it
    /// replaces, the later row that replaces it, and who entered it (the caller, <paramref name="caller"/>, is "you"; any other user is
    /// named from <paramref name="names"/>, or not named); <c>Total</c> is never less than the rows shown.
    /// </summary>
    public static PilotTeamRecordsDto<TDto> Build<TRow, TDto>(
        string kind,
        PilotTeamRows<TRow> rows,
        Func<TRow, Guid> id,
        Func<TRow, DateTime> enteredAtUtc,
        Func<TRow, Guid?> replaces,
        Func<TRow, Guid> enteredBy,
        Func<TRow, TDto> map,
        IReadOnlyDictionary<Guid, string> names,
        Guid caller)
    {
        ArgumentNullException.ThrowIfNull(rows);
        ArgumentNullException.ThrowIfNull(names);
        var items = rows.Newest
            .OrderByDescending(enteredAtUtc).ThenByDescending(id)
            .Take(Cap)
            .Select(r => new PilotTeamRecordDto<TDto>(
                map(r),
                replaces(r),
                rows.ReplacedBy.TryGetValue(id(r), out var by) ? by : null,
                names.TryGetValue(enteredBy(r), out var name) ? name : null,
                caller != Guid.Empty && enteredBy(r) == caller))
            .ToList();
        return new PilotTeamRecordsDto<TDto>(kind, Math.Max(rows.Total, rows.Newest.Count), Cap, items.Count, items);
    }

    /// <summary>
    /// A research event as the farm page shows it (<see cref="PilotResearchEventDto.From"/>): after owner erasure or the founder's
    /// redaction <c>wordsErased</c> is true and the words are null; the redacted words are never sent.
    /// </summary>
    public static PilotResearchEventDto ResearchEventRow(PilotResearchEvent e)
    {
        var dto = PilotResearchEventDto.From(e);
        return e.WordsErasedAtUtc is null ? dto : dto with { WhatHappened = null, FollowUp = null };
    }

    /// <summary>An action row; after owner erasure <c>resolutionErased</c> is true and the resolution is null.</summary>
    public static PilotActionDto ActionRow(PilotAction a)
    {
        var dto = PilotActionDto.From(a);
        return a.ResolutionErasedAtUtc is null ? dto : dto with { Resolution = null };
    }
}

/// <summary>
/// spec: trusted-control-room-2026-11-20 (pilot plan v2 T14). The read lists of the Team records page: one per kind (research events,
/// actions, monthly costs, farm starting profiles, voice checks, change log), every row (current and corrected), newest first, capped
/// at <see cref="PilotTeamRecordList.Cap"/> with the total beside it, each row saying who entered it (the team's names, never a user
/// id); and the team people for the Today owner picker. The routes gate first (read on tick <c>metrics.nsm</c> AND a Platform seat,
/// the overview's gates); the handler refuses a seat that is not the Platform's before anything is read. Farm ids only: no farm row is
/// read, so no cross-farm audit row is written.
/// </summary>
public sealed class GetPilotTeamRecordsHandler(
    IPilotTeamRecordsReader reader,
    IControlRoomStore controlRoom,
    IControlRoomPhoneDirectory directory)
{
    public Task<Result<PilotTeamRecordsDto<PilotResearchEventDto>>> ResearchEventsAsync(
        GetPilotTeamRecordsQuery query, CancellationToken ct = default) =>
        ListAsync(query, PilotTeamRecordList.ResearchEvents, () => reader.ResearchEventsAsync(PilotTeamRecordList.Cap, ct),
            e => e.Id, e => e.EnteredAtUtc, e => e.ReplacesEventId, e => e.EnteredByUserId, PilotTeamRecordList.ResearchEventRow, ct);

    public Task<Result<PilotTeamRecordsDto<PilotActionDto>>> ActionsAsync(GetPilotTeamRecordsQuery query, CancellationToken ct = default) =>
        ListAsync(query, PilotTeamRecordList.Actions, () => reader.ActionsAsync(PilotTeamRecordList.Cap, ct),
            a => a.Id, a => a.EnteredAtUtc, a => a.ReplacesActionId, a => a.EnteredByUserId, PilotTeamRecordList.ActionRow, ct);

    public Task<Result<PilotTeamRecordsDto<PilotMonthlyCostDto>>> CostsAsync(GetPilotTeamRecordsQuery query, CancellationToken ct = default) =>
        ListAsync(query, PilotTeamRecordList.Costs, () => reader.CostsAsync(PilotTeamRecordList.Cap, ct),
            c => c.Id, c => c.EnteredAtUtc, c => c.ReplacesCostId, c => c.EnteredByUserId, PilotMonthlyCostDto.From, ct);

    public Task<Result<PilotTeamRecordsDto<PilotTeamProfileDto>>> ProfilesAsync(GetPilotTeamRecordsQuery query, CancellationToken ct = default) =>
        ListAsync(query, PilotTeamRecordList.Profiles, () => reader.ProfilesAsync(PilotTeamRecordList.Cap, ct),
            p => p.Id, p => p.EnteredAtUtc, p => p.ReplacesProfileId, p => p.EnteredByUserId, PilotTeamProfileDto.From, ct);

    public Task<Result<PilotTeamRecordsDto<PilotVoiceCheckDto>>> VoiceChecksAsync(
        GetPilotTeamRecordsQuery query, CancellationToken ct = default) =>
        ListAsync(query, PilotTeamRecordList.VoiceChecks, () => reader.VoiceChecksAsync(PilotTeamRecordList.Cap, ct),
            c => c.Id, c => c.EnteredAtUtc, c => c.ReplacesCheckId, c => c.EnteredByUserId, PilotVoiceCheckDto.From, ct);

    public Task<Result<PilotTeamRecordsDto<PilotChangeDto>>> ChangesAsync(GetPilotTeamRecordsQuery query, CancellationToken ct = default) =>
        ListAsync(query, PilotTeamRecordList.Changes, () => reader.ChangesAsync(PilotTeamRecordList.Cap, ct),
            c => c.Id, c => c.EnteredAtUtc, c => c.ReplacesChangeId, c => c.EnteredByUserId, PilotChangeDto.From, ct);

    /// <summary>
    /// The Today owner picker: the founder (one entry, no person id, while someone holds the Platform Owner seat: found and named
    /// with the People page's own founder read), then the active people of the team, id and display name, and which one is the caller
    /// (one-tap Take owns the item as the caller's own row, or as the founder; with neither, the page refuses Take and never picks
    /// another person). No user id is sent.
    /// </summary>
    public async Task<Result<PilotTeamPeopleDto>> PeopleAsync(GetPilotTeamRecordsQuery query, CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(query);
        if (!query.IsPlatformSeat)
        {
            return Result.Failure<PilotTeamPeopleDto>(NotPlatform());
        }

        var founder = await PilotFounder.ReadAsync(controlRoom, directory, ct);
        var people = await reader.PeopleAsync(ct);
        var entries = new List<PilotTeamPersonDto>();
        if (founder.HoldsSeat)
        {
            entries.Add(new PilotTeamPersonDto(null, founder.DisplayName!, founder.Is(query.ActorId), IsFounder: true));
        }

        entries.AddRange(people
            .Select(p => new PilotTeamPersonDto(p.PersonId, p.DisplayName, p.UserId is { } user && user == query.ActorId)));
        return Result.Success(new PilotTeamPeopleDto(entries));
    }

    private async Task<Result<PilotTeamRecordsDto<TDto>>> ListAsync<TRow, TDto>(
        GetPilotTeamRecordsQuery query,
        string kind,
        Func<Task<PilotTeamRows<TRow>>> read,
        Func<TRow, Guid> id,
        Func<TRow, DateTime> enteredAtUtc,
        Func<TRow, Guid?> replaces,
        Func<TRow, Guid> enteredBy,
        Func<TRow, TDto> map,
        CancellationToken ct)
    {
        ArgumentNullException.ThrowIfNull(query);
        if (!query.IsPlatformSeat)
        {
            return Result.Failure<PilotTeamRecordsDto<TDto>>(NotPlatform());
        }

        var rows = await read();
        var names = await reader.NamesByUserAsync(ct);
        return Result.Success(PilotTeamRecordList.Build(kind, rows, id, enteredAtUtc, replaces, enteredBy, map, names, query.ActorId));
    }

    private static Error NotPlatform() =>
        Error.Forbidden(GetPilotCohortHandler.PlatformOnlyCode, "This is for ShramSafal's own team only.");
}
