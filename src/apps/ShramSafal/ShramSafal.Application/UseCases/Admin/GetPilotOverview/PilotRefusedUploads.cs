// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2, frozen 11 Dec 2026; Task T8, D-154)
using ShramSafal.Application.Ports;

namespace ShramSafal.Application.UseCases.Admin.GetPilotOverview;

/// <summary>
/// Refused uploads per pilot farm (plan v2 T8, D-154), the rows <c>alert.refusedWaiting</c> and the upload part of
/// <c>alert.failedTwice</c> are judged from. Pure: the reading lives in <see cref="IPilotRefusedUploadsReader"/>.
/// <list type="bullet">
/// <item><b>One upload, once.</b> An upload is one change the phone sent (its client request id) on one farm. The phone
/// retries a refused change, so the same id refused three times is ONE refused upload, with its three times kept.</item>
/// <item><b>Resolved</b> when the same client request id is in <c>ssf.sync_mutations</c> (the server accepted it later).
/// An accepted upload is never waiting.</item>
/// <item><b>Waiting</b> when not accepted and first refused more than <see cref="WaitingAfter"/> before the counting instant.</item>
/// <item>Only pilot farms; a refusal sent by a test account (<c>CompanyMis:ExcludedUserIds</c>) is left out. A refusal
/// whose change named no farm cannot be put on a farm: when its person is a pilot person it is counted in
/// <see cref="PilotRefusedResult.RefusalsNamingNoFarm"/>, never dropped and never guessed onto a farm. A refusal on a pilot
/// farm whose id the server did not keep cannot be followed: it is counted in
/// <see cref="PilotRefusedResult.RefusalsWithNoId"/> and never called waiting.</item>
/// <item>A read the database refused is not a zero: the answer has no uploads and the reason
/// <see cref="RefusedUploadsNotReadable"/>.</item>
/// </list>
/// </summary>
public static class PilotRefusedUploads
{
    /// <summary>The refused-upload rows could not be read; the box says so and shows no number.</summary>
    public const string RefusedUploadsNotReadable = "refused_uploads_not_readable";

    /// <summary>A refused upload not accepted for longer than this is waiting (<c>alert.refusedWaiting</c>).</summary>
    public static readonly TimeSpan WaitingAfter = TimeSpan.FromHours(24);

    public static PilotRefusedResult Count(
        PilotRefusedRows rows,
        IReadOnlyList<PilotFarm> farms,
        IReadOnlySet<Guid> pilotPeople,
        IReadOnlySet<Guid> excludedUserIds,
        DateTime countedAtUtc)
    {
        ArgumentNullException.ThrowIfNull(rows);
        ArgumentNullException.ThrowIfNull(farms);
        ArgumentNullException.ThrowIfNull(pilotPeople);
        ArgumentNullException.ThrowIfNull(excludedUserIds);

        if (rows.NotReadableReason is { } reason)
        {
            return PilotRefusedResult.NotMeasured(reason);
        }

        var pilot = farms.Select(f => f.FarmId).ToHashSet();
        var counted = rows.Refusals
            .Where(r => r.RefusedAtUtc < countedAtUtc && !(r.PersonId is { } p && excludedUserIds.Contains(p)))
            .ToList();

        var namingNoFarm = counted.Count(r => r.FarmId is null && r.PersonId is { } p && pilotPeople.Contains(p));
        var onPilot = counted.Where(r => r.FarmId is { } f && pilot.Contains(f)).ToList();
        var withNoId = onPilot.Count(r => r.ClientRequestId is null);

        var uploads = onPilot
            .Where(r => r.ClientRequestId is not null)
            .GroupBy(r => (FarmId: r.FarmId!.Value, Id: r.ClientRequestId!))
            .Select(g =>
            {
                var times = g.Select(r => r.RefusedAtUtc).Order().ToList();
                return new PilotRefusedUpload(
                    g.Key.FarmId,
                    g.Key.Id,
                    times,
                    g.Select(r => r.Code).OfType<string>().Distinct(StringComparer.Ordinal).Order(StringComparer.Ordinal).ToList(),
                    Accepted: rows.AcceptedRequestIds.Contains(g.Key.Id));
            })
            .OrderBy(u => u.FarmId)
            .ThenBy(u => u.FirstRefusedAtUtc)
            .ToList();

        return new PilotRefusedResult(uploads, namingNoFarm, withNoId, NotMeasuredReason: null);
    }
}

/// <summary>
/// One refused upload on a pilot farm: every time it was refused (oldest first), its distinct codes, and whether the same
/// client request id was accepted later.
/// </summary>
public sealed record PilotRefusedUpload(
    Guid FarmId,
    string ClientRequestId,
    IReadOnlyList<DateTime> RefusedAtUtc,
    IReadOnlyList<string> Codes,
    bool Accepted)
{
    public DateTime FirstRefusedAtUtc => RefusedAtUtc[0];

    /// <summary>Not accepted, and first refused more than <see cref="PilotRefusedUploads.WaitingAfter"/> before the instant.</summary>
    public bool IsWaiting(DateTime countedAtUtc) =>
        !Accepted && FirstRefusedAtUtc < countedAtUtc - PilotRefusedUploads.WaitingAfter;
}

/// <summary>
/// Measured: <see cref="Uploads"/>, <see cref="RefusalsNamingNoFarm"/> and <see cref="RefusalsWithNoId"/> are set and
/// <see cref="NotMeasuredReason"/> is null. Not measured: all three are null and the reason is set; never zeros.
/// </summary>
public sealed record PilotRefusedResult(
    IReadOnlyList<PilotRefusedUpload>? Uploads,
    int? RefusalsNamingNoFarm,
    int? RefusalsWithNoId,
    string? NotMeasuredReason)
{
    public static PilotRefusedResult NotMeasured(string reason) => new(null, null, null, reason);

    /// <summary>The farms with at least one waiting upload; null when not measured.</summary>
    public IReadOnlySet<Guid>? FarmsWaiting(DateTime countedAtUtc) =>
        Uploads?.Where(u => u.IsWaiting(countedAtUtc)).Select(u => u.FarmId).ToHashSet();
}
