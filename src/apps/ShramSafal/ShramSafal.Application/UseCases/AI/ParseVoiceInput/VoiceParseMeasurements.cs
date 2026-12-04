using System.Globalization;
using ShramSafal.Domain.AI;

namespace ShramSafal.Application.UseCases.AI.ParseVoiceInput;

/// <summary>
/// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (pilot KPI sheet §4; audit gap G6) — the timing numbers the
/// <c>ai.invocation</c> event keeps, so "how long from stop to result" can be read after the pilot. Numbers and a few
/// fixed words only: whatever else a phone sends in its line is dropped here, so nothing of his can ride into analytics.
/// </summary>
internal static class VoiceParseMeasurements
{
    private const int MaxMilliseconds = 60 * 60 * 1000;

    /// <summary>The phone's names (<c>voiceTiming.ts</c>) to the stored ones. All whole milliseconds.</summary>
    private static readonly Dictionary<string, string> PhoneDurations = new(StringComparer.Ordinal)
    {
        ["stopToAck"] = "stopToAckMs",
        ["stopToUpload"] = "stopToUploadMs",
        ["upload"] = "uploadMs",
        ["server"] = "serverMs",
        ["s3"] = "s3Ms",
        ["stt"] = "sttMs",
        ["struct"] = "structMs",
        ["stopToResult"] = "stopToResultMs",
        ["recording"] = "recordingMs",
    };

    private static readonly Dictionary<string, string[]> PhoneClasses = new(StringComparer.Ordinal)
    {
        ["net"] = ["slow-2g", "2g", "3g", "4g", "5g", "wifi", "cellular", "ethernet", "bluetooth", "wimax", "other", "none", "unknown"],
        ["mem"] = ["low", "mid", "high", "unknown"],
    };

    /// <summary>The server's own stage times for this request. A stage that did not run reads 0 and
    /// <c>path</c> says which path ran (<see cref="VoiceStageTimings"/>). Null where nothing was timed.</summary>
    public static object? Server(VoiceStageTimings? timings) =>
        timings is null
            ? null
            : new
            {
                path = timings.Path,
                s3Ms = Math.Max(0, timings.S3Ms),
                sttMs = Math.Max(0, timings.SttMs),
                structMs = Math.Max(0, timings.StructMs),
                totalMs = Math.Max(0, timings.TotalMs),
            };

    /// <summary>The phone's timing of its PREVIOUS recording (not of the one in this request; the line names none).
    /// Null when nothing in it can be kept.</summary>
    public static IReadOnlyDictionary<string, object>? PhonePreviousRecording(string? line)
    {
        if (string.IsNullOrWhiteSpace(line))
        {
            return null;
        }

        var kept = new Dictionary<string, object>(StringComparer.Ordinal);
        foreach (var part in line.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
        {
            var at = part.IndexOf('=');
            if (at <= 0)
            {
                continue;
            }

            var name = part[..at];
            var value = part[(at + 1)..];
            if (PhoneDurations.TryGetValue(name, out var stored))
            {
                if (int.TryParse(value, NumberStyles.None, CultureInfo.InvariantCulture, out var ms) && ms <= MaxMilliseconds)
                {
                    kept[stored] = ms;
                }
            }
            else if (PhoneClasses.TryGetValue(name, out var allowed) && Array.IndexOf(allowed, value) >= 0)
            {
                kept[name] = value;
            }
        }

        return kept.Count == 0 ? null : kept;
    }
}
