using System.Text.Json.Serialization;
using ShramSafal.Domain.Inputs;

namespace ShramSafal.Application.Contracts.Dtos;

// spec: dfes-input-truth-and-mix-check-2026-11-06 (lane IT3, Task 2; founder 2026-11-06 "one number score, one place").
// One plot's understanding for one farm-local day, derived on read from that plot's own records (D-205: a record over several
// plots is one of EACH of those plots' records, so plots' scores are never added together). Shown only on the result screen,
// right after the understanding screen: no meter, bar or number goes on the farm overview, and points are never listed.
//
//   PlotId     - the plot (a plot the caller's seat covers).
//   Score0To10 - the plot's /10, or null when the plot has no record that day, the day was declared no-work, or nothing applies
//                (a null is never a zero). Wire name: "score0to10".
//   Understood - what the app understood, one short line per fully understood part (Marathi and English).
//   NextHint   - the single most valuable part still missing: the unearned part with the highest weight (ties: by name), as a
//                line telling him what to say; null when nothing is missing.
//
// The three internal lenses and every dimension weight stay server-side; only the /10 and the words cross.
public sealed record PlotDayUnderstandingDto(
    Guid PlotId,
    [property: JsonPropertyName("score0to10")] int? Score0To10,
    IReadOnlyList<LocalizedText> Understood,
    LocalizedText? NextHint,
    // spec: D-205 (register S4 slice 2) — what the server knows of THIS plot for the day's records over several plots; LEFT OUT when
    // it knows nothing or the records disagree. The score is read from the record itself and is never changed by it.
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    PlotSharedContextDto? SharedRecordContext = null);

/// <summary>This plot's own context of the day's shared records: season, crop, day of the season and stage. Each part may be unknown.</summary>
public sealed record PlotSharedContextDto(Guid CropCycleId, string? CropName, int? DayOfSeason, string? StageName);
