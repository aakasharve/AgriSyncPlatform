// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2 2026-12-11, Task T14, read lists)
using ShramSafal.Domain.ControlRoom;

namespace ShramSafal.Application.Ports;

/// <summary>
/// The newest rows of one team list, at most the cap asked for, newest entry first; <see cref="Total"/> is how many rows the list
/// holds in all (so a cut list is said, never silent). <see cref="ReplacedBy"/> maps each row of <see cref="Newest"/> that a later
/// row replaces to that later row's id (one correction per row, by each table's unique index); a row nobody replaced is absent.
/// </summary>
public sealed record PilotTeamRows<T>(IReadOnlyList<T> Newest, int Total, IReadOnlyDictionary<Guid, Guid> ReplacedBy);

/// <summary>One person of the team as the Today owner picker needs them: the id and the name the founder gave, nothing else.</summary>
public sealed record PilotTeamPerson(Guid PersonId, string DisplayName);

/// <summary>
/// spec: trusted-control-room-2026-11-20 (pilot plan v2 T14). The read side of the Team records page: the six staff lists
/// (<c>ssf.pilot_research_events</c>, <c>ssf.pilot_actions</c>, <c>ssf.pilot_monthly_costs</c>, <c>ssf.pilot_farm_profiles</c>,
/// <c>ssf.pilot_voice_checks</c>, <c>ssf.pilot_changes</c>) and the team people (<c>ssf.control_room_people</c>). Every one is a staff
/// table without row-level security, read on the request's own app-role context the way its store reads it (SELECT only). No farm
/// row is read (farm ids only; the page takes names from the overview's farm list), so no cross-farm audit row is written. Every
/// list holds corrected rows as well as current ones.
/// </summary>
public interface IPilotTeamRecordsReader
{
    Task<PilotTeamRows<PilotResearchEvent>> ResearchEventsAsync(int cap, CancellationToken ct);

    Task<PilotTeamRows<PilotAction>> ActionsAsync(int cap, CancellationToken ct);

    Task<PilotTeamRows<PilotMonthlyCost>> CostsAsync(int cap, CancellationToken ct);

    Task<PilotTeamRows<PilotFarmProfile>> ProfilesAsync(int cap, CancellationToken ct);

    Task<PilotTeamRows<PilotVoiceCheck>> VoiceChecksAsync(int cap, CancellationToken ct);

    Task<PilotTeamRows<PilotChange>> ChangesAsync(int cap, CancellationToken ct);

    /// <summary>The active people of the team (staff only, never a farmer), oldest added first: id and display name only.</summary>
    Task<IReadOnlyList<PilotTeamPerson>> PeopleAsync(CancellationToken ct);
}
