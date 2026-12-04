using System.Text.Json.Serialization;

namespace ShramSafal.Application.Contracts.Dtos;

/// <summary>
/// spec: D-205 (register S4, audit A7) — a record's stored weather reading on the wire, under the phone's own names
/// (<c>domain/types/weather.types.ts</c>, <c>WeatherStamp</c>) and as <c>ssf.weather_stamps</c> holds it. Which stamp, if any,
/// a record may carry is <see cref="Services.RecordWeather"/>'s rule.
/// </summary>
/// <param name="Id">The stored reading's id.</param>
/// <param name="PlotId">
/// The one plot the reading was stored against — only on a record of that one plot. Left out for a record over several plots or
/// the whole farm: the reading is the farm's, and no plot is picked for it (P4).
/// </param>
/// <param name="TimestampLocal">The phone's own stated time, as stored.</param>
/// <param name="TimestampProvider">The provider's observation instant (UTC).</param>
/// <param name="Provider"><c>"tomorrow.io"</c> or <c>"open_weather"</c>. A reading of unknown or mock origin is never sent.</param>
public sealed record WeatherStampDto(
    Guid Id,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] Guid? PlotId,
    DateTime TimestampLocal,
    DateTime TimestampProvider,
    string Provider,
    decimal TempC,
    decimal Humidity,
    decimal WindKph,
    decimal PrecipMm,
    decimal CloudCoverPct,
    string ConditionText,
    string IconCode,
    decimal RainProbNext6h,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] decimal? WindGustKph = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] decimal? SoilMoistureVolumetric0To10 = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] decimal? UvIndex = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] IReadOnlyList<string>? Alerts = null);
