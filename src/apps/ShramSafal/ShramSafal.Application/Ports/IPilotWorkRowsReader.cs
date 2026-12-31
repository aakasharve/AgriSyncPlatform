// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2, frozen 11 Dec 2026; Task T4)
using ShramSafal.Application.UseCases.Admin.GetPilotOverview;

namespace ShramSafal.Application.Ports;

/// <summary>
/// Hands over the raw rows the pilot's levels of real work are counted from (<see cref="PilotWorkLevels"/>). Every rule lives
/// there; the reader decides nothing and catches nothing (a failed read escapes, never an empty or zero answer).
/// <list type="number">
/// <item>The farms are the pilot cohort's (T1), whose reader made the one audited cross-farm open; this reader opens none.</item>
/// <item>Each farm is read as the app login on the SCOPED context, one farm per transaction, inside
/// <c>RlsIdentityScope.RunAsFarmAsync</c>, so row-level security decides what is seen: its records saved in the window (work
/// date, server receipt, saver, "no work today", the voice job), their LIVE task lines (a line a later version of the content
/// superseded is not counted), the phone time from each record's first content row, their verification events before the
/// counting instant, and its voice jobs. A farm with no owner account, or whose farm row does not come back, is counted as not
/// readable.</item>
/// <item>App events (<c>closure.started</c>, <c>closure_summary.viewed</c>) of those farms on the analytics connection.</item>
/// </list>
/// </summary>
public interface IPilotWorkRowsReader
{
    Task<PilotWorkRows> ReadAsync(
        IReadOnlyList<PilotFarm> farms, DateTime sinceUtc, DateTime countedAtUtc, CancellationToken ct = default);
}

/// <summary>The rows, and how many farms could not be read (their numbers are then not measured, never zero).</summary>
public sealed record PilotWorkRows(
    IReadOnlyList<PilotLogRow> Logs,
    IReadOnlyList<PilotVoiceRow> Voice,
    IReadOnlyList<PilotAppEventRow> AppEvents,
    int FarmsNotReadable);
