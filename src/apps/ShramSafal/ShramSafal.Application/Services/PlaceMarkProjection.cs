using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Nodes;
using ShramSafal.Application.Ports;
using ShramSafal.Application.UseCases.Logs.Content;
using ShramSafal.Domain.Logs;

namespace ShramSafal.Application.Services;

/// <summary>
/// spec: plr-d10 register G66; D-204 / D-205; doctrine P4, P6, P7 - what a record's content says about PLACES, as a seat limited to
/// chosen plots may receive it, and what an edit made on that copy leaves stored.
///
/// <para>He receives nothing of a plot outside his seat: no id (<c>placeAnchor</c>, any <c>…plotId</c> / <c>…plotIds</c>), no name
/// (<c>targetPlotName</c> unless it is the name of a plot he receives) and, on another person's record, none of the words said for a
/// place (<c>placeSaid</c>, <c>placeWords</c>). A maker keeps his own words and the plots his record is on.</para>
///
/// <para>The record never says what is untrue (P4). It reads "not decided" while its anchor is exactly the plots written beside the
/// line (<see cref="OpenPlace"/>), and the phone judges that against the plots IT receives. So: a line that is open on the stored
/// record is anchored on the plots he receives (still open); any other line whose anchor would name a plot he does not receive, or
/// would by the shorter list start to read open, carries an empty anchor (decided). A labour mark that states no open place is not sent.</para>
///
/// <para>Nothing stored is changed by a read; an edit gets back whatever he was not sent (<see cref="CarryForward"/>).</para>
/// </summary>
public static class PlaceMarkProjection
{
    private const string TargetName = "targetPlotName";
    private const string Kind = "placeKind";
    private const string Answered = "placeAnswered";

    /// <summary>The phone's value for a row of no single plot.</summary>
    private const string NoSinglePlot = "FARM_GLOBAL";

    private static readonly string[] WordsOfAPlace = ["placeSaid", "placeWords"];

    private static readonly JsonSerializerOptions WriteOptions = new() { Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping };

    /// <summary>
    /// One chosen-plots seat before one record: the plots the record is stored on, the seat's plots, whether the reader made the
    /// record, and the names of the farm's plots (none supplied: every plot name is withheld). <c>Left</c> (an edit only): was the
    /// record moved off this plot?
    /// </summary>
    public sealed record Seat(
        IReadOnlyList<Guid> RecordPlots, IReadOnlySet<Guid> His, bool Maker, IReadOnlyDictionary<Guid, string>? PlotNames = null,
        Func<Guid, bool>? Left = null)
    {
        /// <summary>The record's plots as he receives them.</summary>
        internal IReadOnlyList<Guid> Sent => Maker || RecordPlots.All(His.Contains) ? RecordPlots : RecordPlots.Where(His.Contains).ToList();

        internal bool Receives(Guid plot) => His.Contains(plot) || Sent.Contains(plot);

        internal bool ReceivesName(string name) =>
            PlotNames is not null && PlotNames.Any(p => Receives(p.Key) && Tidy(p.Value) == Tidy(name));

        private static string Tidy(string name) =>
            string.Join(' ', name.Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries)).ToUpperInvariant();
    }

    /// <summary>Does this stored document say anything about a place at all?</summary>
    public static bool SaysAPlace(string documentJson) =>
        documentJson.Contains("place", StringComparison.Ordinal) || documentJson.Contains("lotId", StringComparison.OrdinalIgnoreCase)
        || documentJson.Contains(TargetName, StringComparison.Ordinal);

    /// <summary>The names of the farm's plots, when a document of it names one.</summary>
    public static async Task<IReadOnlyDictionary<Guid, string>> PlotNamesAsync(
        IShramSafalRepository repository, Guid farmId, CancellationToken ct = default) =>
        (await repository.GetPlotsByFarmIdAsync(farmId, ct))
            .Where(p => (Guid)p.FarmId == farmId)
            .ToDictionary(p => p.Id, p => p.Name);

    /// <summary>The document as <paramref name="seat"/> may receive it; <paramref name="documentJson"/> itself when nothing differs.</summary>
    public static string Document(string documentJson, Seat seat)
    {
        ArgumentNullException.ThrowIfNull(documentJson);
        ArgumentNullException.ThrowIfNull(seat);
        if (!SaysAPlace(documentJson) || JsonNode.Parse(documentJson) is not JsonObject document)
        {
            return documentJson;
        }

        var changed = Walk(document, seat, depth: 0);
        // Labour's mark is nothing but a place: one that states no open place any more is not sent (its anchor may not be empty).
        if (document[OpenPlace.LabourPlaceKey] is JsonObject labour && labour[OpenPlace.AnchorKey] is JsonArray { Count: 0 })
        {
            document.Remove(OpenPlace.LabourPlaceKey);
            changed = true;
        }

        return changed ? document.ToJsonString(WriteOptions) : documentJson;
    }

    /// <summary>
    /// An edit made on the copy <paramref name="seat"/> was sent: wherever it still says what he was sent, the stored marks stay (their
    /// absence or shortening is not his change, P3). <c>DecidesPlotsNotHis</c>: it answers "which plot" for a record that also stands
    /// on plots he does not receive - his answer would file work on them, so the caller refuses it.
    /// </summary>
    public static (string DocumentJson, bool DecidesPlotsNotHis) CarryForward(string currentJson, string incomingJson, Seat seat)
    {
        ArgumentNullException.ThrowIfNull(seat);
        if (!SaysAPlace(currentJson)
            || JsonNode.Parse(currentJson) is not JsonObject current
            || JsonNode.Parse(Document(currentJson, seat)) is not JsonObject shown
            || JsonNode.Parse(incomingJson) is not JsonObject mine)
        {
            return (incomingJson, false);
        }

        var shortened = seat.Sent.Count != seat.RecordPlots.Count;
        var anyOpen = false;
        var decides = false;
        var changed = false;
        var added = new List<JsonObject>();
        foreach (var bucket in LogContentDocument.Buckets)
        {
            var held = ById(current[bucket]);
            var sent = ById(shown[bucket]);
            anyOpen |= held.Values.Any(row => OpenOn(row, seat.RecordPlots));
            foreach (var (id, row) in ById(mine[bucket]))
            {
                if (!held.TryGetValue(id, out var was))
                {
                    added.Add(row);
                    continue;
                }

                decides |= shortened && OpenOn(was, seat.RecordPlots) && IsTrue(row[Answered]);
                changed |= GiveBack(was, sent.GetValueOrDefault(id), row, seat);
            }
        }

        if (current[OpenPlace.LabourPlaceKey] is JsonObject heldLabour)
        {
            anyOpen |= OpenOn(heldLabour, seat.RecordPlots);
            if (mine[OpenPlace.LabourPlaceKey] is JsonObject myLabour)
            {
                decides |= shortened && OpenOn(heldLabour, seat.RecordPlots) && IsTrue(myLabour[Answered]);
                changed |= GiveBack(heldLabour, shown[OpenPlace.LabourPlaceKey] as JsonObject, myLabour, seat);
            }
        }

        // A row he adds to a record that is still open copies its marks: the anchor he holds is the short list. It stays open.
        if (shortened && anyOpen)
        {
            foreach (var row in added.Where(row => SaidElsewhere(row) && AnchoredOn(row, seat.Sent)))
            {
                row[OpenPlace.AnchorKey] = IdsOf(seat.RecordPlots);
                changed = true;
            }
        }

        return (changed ? mine.ToJsonString(WriteOptions) : incomingJson, decides);
    }

    /// <summary>
    /// register G66, fix round 2 (R4-R6; D-204) - the lines <paramref name="incomingJson"/> adds to an open record that are not
    /// themselves open on it (no mark, or one anchored on other plots, as a copy cut for a narrower seat copies it) and that carry
    /// no answer: marked as the record stands - on all its plots, "unclear" unless they say elsewhere already, with no plot name
    /// and no words made up. A line added is no answer to "which plot". <paramref name="incomingJson"/> itself when none.
    /// </summary>
    public static string MarkNewLinesOpen(string currentJson, string incomingJson, IReadOnlyList<Guid> recordPlots)
    {
        ArgumentNullException.ThrowIfNull(recordPlots);
        if (JsonNode.Parse(currentJson) is not JsonObject current || JsonNode.Parse(incomingJson) is not JsonObject mine)
        {
            return incomingJson;
        }

        var changed = false;
        foreach (var bucket in LogContentDocument.Buckets)
        {
            var held = ById(current[bucket]);
            foreach (var (id, row) in ById(mine[bucket]))
            {
                if (held.ContainsKey(id) || IsTrue(row[Answered]) || OpenOn(row, recordPlots))
                {
                    continue;
                }

                if (!SaidElsewhere(row))
                {
                    row[Kind] = "unclear";
                }

                row[OpenPlace.AnchorKey] = IdsOf(recordPlots);
                changed = true;
            }
        }

        return changed ? mine.ToJsonString(WriteOptions) : incomingJson;
    }

    /// <summary>
    /// register G59, fix round 2 (R4-R6) - the lines (and labour's mark) open on <paramref name="recordPlots"/> marked answered,
    /// as the phone marks them when he chooses the plot they are on (<c>placeAnsweredUpdates</c>); nothing else touched.
    /// Null when none is open.
    /// </summary>
    public static string? MarkAnswered(string currentJson, IReadOnlyList<Guid> recordPlots)
    {
        ArgumentNullException.ThrowIfNull(currentJson);
        ArgumentNullException.ThrowIfNull(recordPlots);
        if (!SaysAPlace(currentJson) || JsonNode.Parse(currentJson) is not JsonObject current)
        {
            return null;
        }

        var open = LogContentDocument.Buckets
            .SelectMany(bucket => ById(current[bucket]).Values)
            .Concat(current[OpenPlace.LabourPlaceKey] is JsonObject labour ? [labour] : [])
            .Where(row => OpenOn(row, recordPlots))
            .ToList();
        foreach (var row in open)
        {
            row[Answered] = true;
        }

        return open.Count > 0 ? current.ToJsonString(WriteOptions) : null;
    }

    private static bool Walk(JsonNode? node, Seat seat, int depth)
    {
        var changed = false;
        if (depth > 32)
        {
            return false;
        }

        if (node is JsonArray list)
        {
            foreach (var item in list)
            {
                changed |= Walk(item, seat, depth + 1);
            }
        }
        else if (node is JsonObject row)
        {
            changed = Project(row, seat);
            foreach (var (_, child) in row.ToList())
            {
                changed |= Walk(child, seat, depth + 1);
            }
        }

        return changed;
    }

    private static bool Project(JsonObject row, Seat seat)
    {
        var changed = false;
        if (row[OpenPlace.AnchorKey] is JsonArray anchor)
        {
            IReadOnlyList<Guid>? now = null;
            if (OpenOn(row, seat.RecordPlots))
            {
                now = seat.Sent.Count == seat.RecordPlots.Count ? null : seat.Sent;
            }
            else if (anchor.Any(v => IdOf(v) is not { } id || !seat.Receives(id)) || (SaidElsewhere(row) && AnchoredOn(row, seat.Sent)))
            {
                now = [];
            }

            if (now is not null && !(now.Count == 0 && anchor.Count == 0))
            {
                row[OpenPlace.AnchorKey] = IdsOf(now);
                changed = true;
            }
        }

        if (row.ContainsKey(TargetName) && !(TextOf(row[TargetName]) is { } name && seat.ReceivesName(name)))
        {
            changed |= row.Remove(TargetName);
        }

        if (!seat.Maker)
        {
            foreach (var key in WordsOfAPlace)
            {
                changed |= row.Remove(key);
            }
        }

        foreach (var (key, value) in row.ToList())
        {
            if (key.EndsWith("plotId", StringComparison.OrdinalIgnoreCase) && IdOf(value) is { } plot && !seat.Receives(plot))
            {
                row[key] = seat.RecordPlots.Count == 1 && seat.Sent.Contains(seat.RecordPlots[0])
                    ? seat.RecordPlots[0].ToString("D")
                    : NoSinglePlot;
                changed = true;
            }
            else if (key.EndsWith("plotIds", StringComparison.OrdinalIgnoreCase) && value is JsonArray ids
                && ids.Any(v => IdOf(v) is { } id && !seat.Receives(id)))
            {
                var kept = ids.Where(v => IdOf(v) is not { } id || seat.Receives(id)).Select(v => v?.DeepClone()).ToArray();
                if (kept.Length == 0)
                {
                    row.Remove(key);
                }
                else
                {
                    row[key] = new JsonArray(kept);
                }

                changed = true;
            }
        }

        return changed;
    }

    /// <summary>
    /// Where <paramref name="mine"/> still says what was <paramref name="shown"/> in place of <paramref name="held"/>, it says what is held.
    /// A plot id naming a plot the record has left is not given back here: what he sends for it is weighed by
    /// <see cref="LogContentDocument.KeepPlaceMarks"/>.
    /// </summary>
    private static bool GiveBack(JsonNode held, JsonNode? shown, JsonNode mine, Seat seat)
    {
        var changed = false;
        if (held is JsonObject was && shown is JsonObject sent && mine is JsonObject now)
        {
            foreach (var (key, value) in was.ToList())
            {
                var seen = sent[key];
                if (JsonNode.DeepEquals(value, seen)
                    || (seat.Left is { } left && LogContentDocument.IsPlotKey(key) && LogContentDocument.PlotsNamed(value).Any(left)))
                {
                    continue;
                }

                if (JsonNode.DeepEquals(now[key], seen))
                {
                    now[key] = value?.DeepClone();
                    changed = true;
                }
                else if (value is not null && now[key] is { } his)
                {
                    changed |= GiveBack(value, seen, his, seat);
                }
            }
        }
        else if (held is JsonArray before && shown is JsonArray sentRows && mine is JsonArray after
            && before.Count == sentRows.Count && before.Count == after.Count)
        {
            for (var i = 0; i < before.Count; i++)
            {
                if (before[i] is { } item && after[i] is { } his)
                {
                    changed |= GiveBack(item, sentRows[i], his, seat);
                }
            }
        }

        return changed;
    }

    private static Dictionary<string, JsonObject> ById(JsonNode? bucket) =>
        bucket is JsonArray rows
            ? rows.OfType<JsonObject>()
                .Where(row => TextOf(row["id"]) is not null)
                .GroupBy(row => TextOf(row["id"])!, StringComparer.Ordinal)
                .ToDictionary(g => g.Key, g => g.First(), StringComparer.Ordinal)
            : new Dictionary<string, JsonObject>(StringComparer.Ordinal);

    private static bool SaidElsewhere(JsonObject row) =>
        TextOf(row[Kind]) is "otherPlace" or "allWord" or "unclear" && !IsTrue(row[Answered]);

    /// <summary>As <see cref="OpenPlace"/> judges a line: said elsewhere, unanswered, anchored on exactly these plots.</summary>
    private static bool OpenOn(JsonObject row, IReadOnlyList<Guid> plots) => SaidElsewhere(row) && AnchoredOn(row, plots);

    private static bool AnchoredOn(JsonObject row, IReadOnlyList<Guid> plots) =>
        plots.Count > 0
        && row[OpenPlace.AnchorKey] is JsonArray anchor
        && anchor.Count == plots.Count
        && anchor.All(v => IdOf(v) is not null)
        && anchor.Select(v => IdOf(v)!.Value).Order().SequenceEqual(plots.Order());

    private static JsonArray IdsOf(IReadOnlyList<Guid> plots) => new(plots.Select(id => (JsonNode?)JsonValue.Create(id.ToString("D"))).ToArray());

    private static string? TextOf(JsonNode? node) => node is JsonValue value && value.TryGetValue<string>(out var text) ? text : null;

    private static Guid? IdOf(JsonNode? node) => Guid.TryParse(TextOf(node), out var id) ? id : null;

    private static bool IsTrue(JsonNode? node) => node is JsonValue value && value.TryGetValue<bool>(out var yes) && yes;
}
