using System.Text.Json;
using ShramSafal.Application.Contracts.Dtos;
using ShramSafal.Domain.Dfes;
using ShramSafal.Domain.Farms;
using ShramSafal.Domain.Logs;

namespace ShramSafal.Application.Services;

/// <summary>
/// spec: D-205 (register S4, first slice; audit A7, A8) — the weather a record may be shown with. The stored rows are never
/// changed; this only decides what is true enough to send:
/// <list type="bullet">
/// <item>the record's own reading,</item>
/// <item>observed on the record's own day (<see cref="FarmLocalDay"/>) — a phone that stamped "now" on work of an earlier day
/// stored that moment's weather, which is not that day's (A8),</item>
/// <item>from a named provider: <c>Mock</c> stands for both made-up and unrecognised (P4), the rule the day scorer already
/// applies (<c>DfesLensExtractor.HasUsableWeather</c>).</item>
/// </list>
/// Of several such readings the one stored last. None = the record carries no weather, and nothing is filled in.
/// </summary>
public static class RecordWeather
{
    public static WeatherStampDto? For(DailyLog log, IEnumerable<WeatherStamp> stamps)
    {
        ArgumentNullException.ThrowIfNull(log);
        ArgumentNullException.ThrowIfNull(stamps);

        var stamp = stamps
            .Where(s => s.DailyLogId == log.Id
                && s.Provider != WeatherProvider.Mock
                && FarmLocalDay.From(s.TimestampProvider) == log.LogDate)
            .OrderByDescending(s => s.CreatedAtUtc)
            .ThenBy(s => s.Id)
            .FirstOrDefault();

        return stamp is null
            ? null
            : new WeatherStampDto(
                stamp.Id,
                log.PlotId is { } only && stamp.PlotId == only ? only : null,
                stamp.TimestampLocal,
                stamp.TimestampProvider,
                stamp.Provider == WeatherProvider.TomorrowIo ? "tomorrow.io" : "open_weather",
                stamp.TempC,
                stamp.Humidity,
                stamp.WindKph,
                stamp.PrecipMm,
                stamp.CloudCoverPct,
                stamp.ConditionText,
                stamp.IconCode,
                stamp.RainProbNext6h,
                stamp.WindGustKph,
                stamp.SoilMoisture0To10,
                stamp.UvIndex,
                Alerts(stamp.AlertsJson));
    }

    // The column is jsonb and the one writer stores a list of strings; anything else in it is not an alert and is not sent.
    private static IReadOnlyList<string>? Alerts(string? json)
    {
        if (string.IsNullOrWhiteSpace(json))
        {
            return null;
        }

        using var document = JsonDocument.Parse(json);
        if (document.RootElement.ValueKind != JsonValueKind.Array)
        {
            return null;
        }

        var alerts = document.RootElement.EnumerateArray()
            .Where(item => item.ValueKind == JsonValueKind.String)
            .Select(item => item.GetString()!)
            .ToList();
        return alerts.Count == 0 ? null : alerts;
    }
}
