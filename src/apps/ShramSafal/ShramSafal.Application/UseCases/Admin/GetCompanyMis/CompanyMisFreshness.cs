// spec: trusted-control-room-2026-11-20 (control-room pilot measurement plan v2, frozen 11 Dec 2026; Task T9b)
using System.Globalization;
using ShramSafal.Application.Ports;

namespace ShramSafal.Application.UseCases.Admin.GetCompanyMis;

/// <summary>
/// How fresh a number read from <c>mis.*</c> views is (plan v2 T9b). <c>mis.refresh_views()</c> (x1, migration
/// <c>AddMisViewRefreshFunction</c>) logs each view's refresh to <c>mis.view_refreshes</c>; <c>refreshed_at_utc</c> is when
/// that refresh BEGAN, the instant the view's data is as of. Pure: the log is read by <see cref="IMisViewRefreshReader"/>.
/// <list type="bullet">
/// <item>A view is as of its last refresh that went right (<c>ok</c>); a refresh that failed leaves the last good time.</item>
/// <item>A number read from several views is as of the stalest of them; one that never refreshed makes it never refreshed.</item>
/// <item>Stale when that time is more than twice <c>CompanyMis:RefreshIntervalMinutes</c> old
/// (<c>CompanyMisRefreshSettings</c>, as <c>MisRefreshJob</c> reads it), or never refreshed. The number is kept as it is;
/// only the line says so, never a blank or a zero.</item>
/// <item>Times are India time.</item>
/// </list>
/// </summary>
public static class CompanyMisFreshness
{
    private static readonly TimeSpan IstOffset = TimeSpan.FromMinutes(330);

    public static MisFreshness Of(
        IReadOnlyCollection<string> views, IReadOnlyList<MisViewRefreshRow> refreshes, DateTime nowUtc, TimeSpan refreshInterval)
    {
        ArgumentNullException.ThrowIfNull(views);
        ArgumentNullException.ThrowIfNull(refreshes);
        if (views.Count == 0)
        {
            throw new ArgumentException("A number reads at least one view.", nameof(views));
        }

        if (refreshInterval <= TimeSpan.Zero)
        {
            throw new ArgumentOutOfRangeException(nameof(refreshInterval), "The refresh interval must be positive.");
        }

        var lastOk = refreshes
            .Where(r => r.Ok && r.RefreshedAtUtc <= nowUtc)
            .GroupBy(r => r.ViewName, StringComparer.Ordinal)
            .ToDictionary(g => g.Key, g => g.Max(r => r.RefreshedAtUtc), StringComparer.Ordinal);

        DateTime? asOf = null;
        foreach (var view in views)
        {
            if (!lastOk.TryGetValue(view, out var at))
            {
                return new MisFreshness(null, Stale: true, "Not up to date: never refreshed");
            }

            asOf = asOf is null || at < asOf ? at : asOf;
        }

        var stale = nowUtc - asOf!.Value > refreshInterval * 2;
        var when = Ist(asOf.Value);
        return new MisFreshness(asOf, stale, stale ? $"Not up to date: last refreshed {when}" : $"as of {when}");
    }

    private static string Ist(DateTime utc) =>
        (DateTime.SpecifyKind(utc, DateTimeKind.Utc) + IstOffset).ToString("d MMM yyyy, HH:mm", CultureInfo.InvariantCulture);
}

/// <summary>
/// <see cref="AsOfUtc"/> is the instant the number's data is as of (null when a view it reads never refreshed);
/// <see cref="Line"/> is what the box says under its number.
/// </summary>
public sealed record MisFreshness(DateTime? AsOfUtc, bool Stale, string Line);
