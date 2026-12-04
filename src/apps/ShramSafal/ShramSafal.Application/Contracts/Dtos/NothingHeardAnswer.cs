using System.Text.Json;

namespace ShramSafal.Application.Contracts.Dtos;

/// <summary>
/// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (register S7) — the parsed log of a recording in which nothing was
/// heard. NOT a new contract: it is the voice parse's existing shape with <c>dayOutcome: "IRRELEVANT_INPUT"</c>, which
/// the released phone already handles (it shows <c>summary</c> and saves nothing). It carries only keys that phone's
/// strict schema accepts, every bucket empty and the transcript empty: no words are attributed to him.
/// </summary>
public static class NothingHeardAnswer
{
    public const string DayOutcome = "IRRELEVANT_INPUT";

    /// <summary>What the released phone shows him.</summary>
    public const string Summary = "काही ऐकू आलं नाही.";

    public static string Json { get; } = JsonSerializer.Serialize(new
    {
        summary = Summary,
        dayOutcome = DayOutcome,
        cropActivities = Array.Empty<object>(),
        irrigation = Array.Empty<object>(),
        labour = Array.Empty<object>(),
        inputs = Array.Empty<object>(),
        machinery = Array.Empty<object>(),
        activityExpenses = Array.Empty<object>(),
        missingSegments = Array.Empty<object>(),
        fullTranscript = string.Empty,
    });
}
