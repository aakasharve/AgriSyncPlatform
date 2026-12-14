// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2, frozen 11 Dec 2026; Task T9b)
using ShramSafal.Application.UseCases.Admin.GetCompanyMis;

namespace ShramSafal.Application.Ports;

/// <summary>
/// Reads <c>mis.view_refreshes</c> (the app role holds SELECT on it, migration <c>AddMisViewRefreshFunction</c>) on the
/// analytics connection: for each view asked about, its latest refresh that went right and its latest refresh of any kind,
/// at most two rows per view. Every rule lives in <see cref="CompanyMisFreshness"/>; the reader decides nothing and
/// catches nothing (a failed read escapes, never "up to date").
/// </summary>
public interface IMisViewRefreshReader
{
    /// <param name="views">Qualified names as the log stores them, such as <c>mis.wvfd_weekly</c>.</param>
    Task<IReadOnlyList<MisViewRefreshRow>> ReadAsync(IReadOnlyCollection<string> views, CancellationToken ct = default);
}

/// <summary>One <c>mis.view_refreshes</c> row: the view, when its refresh began, and whether it went right.</summary>
public sealed record MisViewRefreshRow(string ViewName, DateTime RefreshedAtUtc, bool Ok);
