using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Nodes;
using AgriSync.BuildingBlocks.Results;
using ShramSafal.Application.Ports;
using ShramSafal.Application.Services;
using ShramSafal.Application.UseCases.Logs.Content;
using ShramSafal.Domain.Common;
using ShramSafal.Domain.Farms;
using ShramSafal.Domain.Finance;
using ShramSafal.Domain.Logs;

namespace ShramSafal.Application.UseCases.Logs.ReviseLogContent;

/// <summary>
/// spec: plr-d10 register S5 slice 4 (founder D-206: "an estimate is only shown; money counts only after a person with owner
/// authority confirms it; saving is never blocked; every owner edit stays visible"). The owner confirms a rate-list estimate by
/// sending <c>revise_log_content</c> that only ADDS <c>activityExpenses</c> lines, each carrying a <c>rateConfirmed</c> mark:
/// <code>{ forBucket, forLineId, rateLineId, rateVersion, basis, quantity, quantityFrom, people?, rateAmount, estimate, reason? }</code>
/// What he SAID is never changed: a confirm adds a line, it never edits his machine or labour row (P7, P8).
///
/// <list type="bullet">
/// <item><b>Confirm-only</b> (<see cref="Read"/>): the revision's ONLY change against the current version is one or more NEW
/// expense lines, each carrying a mark, each holding only the keys of a confirmed line (<c>id, category, reason, totalAmount,
/// provenance = "confirmed", rateConfirmed</c>; the server's own place marks on the stored document too). A changed title, an
/// edited or removed line, a new unmarked line, a new line with any other key, and it is not confirm-only: it goes through the
/// old gate unchanged.</item>
/// <item><b>The exemption</b> (<see cref="LogEditGate"/> with <c>rateConfirmOnly</c>): a confirm-only revision from a person
/// who may change marks (<see cref="MayChangeMarksAsync"/>) is not stopped by the talk's 24-hour window nor by the "maker or
/// the labour permission system" rule. Nothing wider. Such a revision is stored as the current version plus the new lines
/// (<see cref="CurrentPlusNewLines"/>), so nothing else of the record can change through it.</item>
/// <item><b>Who may add, change or touch a mark at all</b> (<see cref="CheckMarksAsync"/>, on the document that would be
/// stored), on every revision: a mark new or altered, a stored marked line changed in any key (its amount too) or removed, or
/// its mark removed, all need <see cref="MayChangeMarksAsync"/> — <c>ReviewMoney</c>, the record's money not kept from him,
/// his plots covering the record (the read path's own rule, <see cref="ReadScopeProjection.CoversRecord"/>), and he receives
/// marks at all (<see cref="ReadScopeProjection.SeesRateMarks"/>, which reads Work rates). Anyone else, the record's maker
/// included, is refused WHOLE with <see cref="ShramSafalErrors.RateConfirmNotAllowed"/>. A stored marked line sent back
/// unchanged (a later edit of the record) asks nothing; one his copy came without because it was kept from him is carried
/// (<see cref="CarryHiddenForward"/>, <see cref="CarryUnseenMarkedLines"/>).</item>
/// <item><b>The mark itself</b>: every field of the shape, sizes bounded, on an expense line that states a confirmed amount
/// (a labour confirm on a line whose category is the day-wage money's, so the day-wage rule hides its money entry too);
/// the estimate adds up (|estimate − rateAmount × quantity × (people ?? 1)| ≤ ₹1.00); a machine it names is a machine line of
/// the record, a labour row it names is a labour row of THIS record; no other mark of the record names the same thing; the
/// rate line is THIS farm's (E4), its version is the one in effect on the record's day (the phone's <c>rateInEffect</c>), the
/// line not retired, and the version states the basis and rate amount the mark names. Else
/// <see cref="ShramSafalErrors.RateConfirmInvalid"/>, nothing saved.</item>
/// <item><b>The money</b> is made by the EXISTING edit money path (<see cref="EditMoney"/>): under the line's derived id,
/// stamped manual, audit row, review flag; a replay makes no second entry; with the money switch off the revision lands and
/// the money does not (<c>NotAllowed</c>). No new provenance value: a confirmed estimate is a person's manual statement.</item>
/// </list>
/// </summary>
public static class RateConfirmRevision
{
    /// <summary>The mark's key on an expense line. A MONEY key (<see cref="LogContentDocument.MoneyKeys"/>).</summary>
    public const string MarkKey = "rateConfirmed";

    /// <summary>The one bucket a mark may sit in.</summary>
    public const string ExpenseBucket = "activityExpenses";

    public const string MachineryTarget = "machinery";
    public const string LabourTarget = "labour";

    /// <summary>What the confirmed cost is for: a machine line of the document, or a labour row (labour is not in the document).</summary>
    public static readonly IReadOnlySet<string> ForBuckets = new HashSet<string>(StringComparer.Ordinal) { MachineryTarget, LabourTarget };

    /// <summary>Where the estimate's quantity came from (plan section 4).</summary>
    public static readonly IReadOnlySet<string> QuantityFroms = new HashSet<string>(StringComparer.Ordinal)
    {
        "saidHours", "plotArea", "saidCount", "saidLitres", "oneDay",
    };

    private static readonly HashSet<string> MarkFields = new(StringComparer.Ordinal)
    {
        "forBucket", "forLineId", "rateLineId", "rateVersion", "basis", "quantity", "quantityFrom", "people", "rateAmount",
        "estimate", "reason",
    };

    /// <summary>The keys a confirmed line may hold on the exempt path (plan section 5's line shape).</summary>
    private static readonly HashSet<string> ConfirmedLineKeys = new(StringComparer.Ordinal)
    {
        "id", "category", "reason", "totalAmount", "provenance", MarkKey,
    };

    /// <summary>The place marks the SERVER adds to a line a revision adds to an open record (PlaceMarkProjection.MarkNewLinesOpen).</summary>
    private static readonly HashSet<string> ServerPlaceKeys = new(StringComparer.Ordinal) { "placeKind", OpenPlace.AnchorKey };

    public const int MaxLineIdLength = 64;
    public const int MaxReasonLength = 200;
    public const int MaxCategoryLength = 40;
    public const decimal MaxQuantity = 100_000m;
    public const int MaxPeople = 10_000;

    /// <summary>The provenance a confirmed line states (plan section 5).</summary>
    public const string ConfirmedProvenance = "confirmed";

    /// <summary>How far the estimate may sit from rateAmount × quantity × (people ?? 1): rounding to the rupee, no more.</summary>
    public const decimal EstimateTolerance = 1.00m;

    /// <summary>The largest amount one confirmed line may state, or an estimate may be (₹ 10 crore): beyond it, a typing slip.</summary>
    public const decimal MaxConfirmedAmount = 100_000_000m;

    private static readonly JsonSerializerOptions WriteOptions = new() { Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping };

    /// <summary>One mark this revision adds or changes: where it sits, and its fields when it is well formed (else null).</summary>
    public sealed record IntroducedMark(string Bucket, string LineId, MarkFieldsRead? Fields);

    /// <summary>A well-formed mark's fields the server checks against the rate list and the record.</summary>
    public sealed record MarkFieldsRead(
        string ForBucket,
        string ForLineId,
        Guid RateLineId,
        int RateVersion,
        FarmRateBasis Basis,
        decimal RateAmount,
        decimal Quantity = 0m,
        int? People = null,
        decimal Estimate = 0m)
    {
        /// <summary>|estimate − rateAmount × quantity × (people ?? 1)| ≤ ₹1.00 — the one formula lane E builds to.</summary>
        public bool EstimateAddsUp => Math.Abs(Estimate - (RateAmount * Quantity * (People ?? 1))) <= EstimateTolerance;
    }

    /// <summary>
    /// What a revision does with marks. <see cref="Introduced"/>: each mark that is new or differs from the one stored on the
    /// same line. <see cref="ConfirmOnly"/>: its only change is new marked expense lines.
    /// </summary>
    public sealed record Reading(bool ConfirmOnly, IReadOnlyList<IntroducedMark> Introduced, bool RepeatOfAConfirm = false)
    {
        public static readonly Reading Nothing = new(false, []);

        public bool IntroducesMarks => Introduced.Count > 0;

        /// <summary>
        /// May the exemption be asked for at all? A confirm-only revision, or the exact current version sent again by a phone
        /// whose confirm already landed (it carries a mark and changes nothing: answered as "nothing moved", never parked).
        /// </summary>
        public bool MayBeExempt => ConfirmOnly || RepeatOfAConfirm;
    }

    /// <summary>One version of a rate line, as far as "which version is in effect on a day" asks.</summary>
    public readonly record struct RateVersionView(int Version, DateOnly EffectiveFrom, DateOnly? EndsOn, bool Retired);

    /// <summary>
    /// Reads a revision against the current version. Words and amounts the editor's copy may have been sent without (and that
    /// the server carries forward anyway) do not count as his change here. Pure. The handler has already refused a document
    /// that is not JSON (its structural check runs first), and the stored version is the database's own JSON; anything else
    /// throws and is never swallowed.
    /// </summary>
    public static Reading Read(string? currentDocumentJson, string incomingDocumentJson)
    {
        var incoming = JsonNode.Parse(incomingDocumentJson) as JsonObject;
        var current = currentDocumentJson is null ? null : JsonNode.Parse(currentDocumentJson) as JsonObject;
        if (incoming is null)
        {
            return Reading.Nothing;
        }

        var introduced = IntroducedMarks(current, incoming);
        if (current is null || currentDocumentJson is null)
        {
            return new Reading(false, introduced);
        }

        // Lenient view for the question "what did HE change": put back the words and amounts his copy may have come without.
        var view = LogContentDocument.CarryMoneyForward(
            currentDocumentJson, LogContentDocument.CarryWordsForward(currentDocumentJson, incomingDocumentJson));
        var seen = JsonNode.Parse(view) as JsonObject;
        var repeat = seen is not null
            && JsonNode.DeepEquals(current, seen)
            && Items(incoming, ExpenseBucket).Any(l => l[MarkKey] is JsonObject);
        return new Reading(seen is not null && IsConfirmOnly(current, seen, allowServerPlaceMarks: false), introduced, repeat);
    }

    /// <summary>
    /// The document that would be stored is still within the exemption: confirm-only against the current version (the
    /// server's own place marks on the new lines allowed), or exactly the current version (a repeat: nothing moves).
    /// </summary>
    public static bool StaysExempt(string currentDocumentJson, string documentJson) =>
        IsConfirmOnly(currentDocumentJson, documentJson, allowServerPlaceMarks: true)
        || JsonNode.DeepEquals(JsonNode.Parse(currentDocumentJson), JsonNode.Parse(documentJson));

    /// <summary>
    /// Is <paramref name="incomingDocumentJson"/>'s only change against <paramref name="currentDocumentJson"/> one or more NEW
    /// expense lines, each carrying a mark and only a confirmed line's keys? A top-level part the incoming document does not
    /// send is left as stored (the exempt path stores <see cref="CurrentPlusNewLines"/>); a part it sends must be exactly the
    /// stored one.
    /// </summary>
    public static bool IsConfirmOnly(string currentDocumentJson, string incomingDocumentJson) =>
        IsConfirmOnly(currentDocumentJson, incomingDocumentJson, allowServerPlaceMarks: false);

    /// <summary><see cref="IsConfirmOnly(string, string)"/>; <paramref name="allowServerPlaceMarks"/>: the document is the one the
    /// server would store, whose new lines may carry the place marks the server itself adds.</summary>
    public static bool IsConfirmOnly(string currentDocumentJson, string incomingDocumentJson, bool allowServerPlaceMarks) =>
        JsonNode.Parse(currentDocumentJson) is JsonObject current
        && JsonNode.Parse(incomingDocumentJson) is JsonObject incoming
        && IsConfirmOnly(current, incoming, allowServerPlaceMarks);

    /// <summary>
    /// The document a confirm-only revision stores: the current version exactly, with the revision's new marked expense lines
    /// appended in the order sent. Nothing else he sent is taken, so nothing else can change on the exempt path.
    /// </summary>
    public static string CurrentPlusNewLines(string currentDocumentJson, string incomingDocumentJson)
    {
        var current = (JsonObject)JsonNode.Parse(currentDocumentJson)!;
        var incoming = (JsonObject)JsonNode.Parse(incomingDocumentJson)!;
        var storedIds = Items(current, ExpenseBucket).Select(IdOf).OfType<string>().ToHashSet(StringComparer.Ordinal);
        var added = Items(incoming, ExpenseBucket).Where(i => IdOf(i) is { } id && !storedIds.Contains(id)).ToList();
        if (current[ExpenseBucket] is not JsonArray lines)
        {
            lines = [];
            current[ExpenseBucket] = lines;
        }

        foreach (var line in added)
        {
            lines.Add(line.DeepClone());
        }

        return current.ToJsonString(WriteOptions);
    }

    /// <summary>
    /// Does the document hold any mark at all? It gates a security strip (<see cref="WithoutHiddenConfirmParts"/>), so it never
    /// rests on a plain substring alone (review round 2, item 3): the key written plainly is a yes at once; a text with no
    /// backslash cannot spell the key any other way, so no match there is a no; otherwise (a JSON escape such as
    /// <c>"rateConfirmed"</c> could spell it) the document is parsed and every key at any depth is asked. The stored column
    /// is jsonb (Postgres normalises escapes), but an in-memory document can still be the text a client sent.
    /// </summary>
    public static bool HoldsMarks(string? documentJson)
    {
        if (documentJson is null)
        {
            return false;
        }

        if (documentJson.Contains(MarkKey, StringComparison.Ordinal))
        {
            return true;
        }

        if (!documentJson.Contains('\\', StringComparison.Ordinal))
        {
            return false;
        }

        return HasKey(JsonNode.Parse(documentJson), MarkKey);

        static bool HasKey(JsonNode? node, string key) => node switch
        {
            JsonObject obj => obj.Any(p => p.Key == key || HasKey(p.Value, key)),
            JsonArray array => array.Any(item => HasKey(item, key)),
            _ => false,
        };
    }

    /// <summary>
    /// Lane E review B005 — is the version that would be stored a confirm-only change against the current one (new rate-list
    /// confirmed expense lines and nothing else; the server's own place marks on them allowed)? Then it adds cost information only
    /// and is NOT a material change: the day's verification stands. No current version, or any other change: false.
    /// <para>Fix round 3 (defect 1): <see cref="IsConfirmOnly(string, string)"/> alone leaves a top-level part the document does not
    /// send as "unchanged" (safe on the exempt path, which stores <see cref="CurrentPlusNewLines"/>). On the ordinary path the stored
    /// document is what he sent, so a bucket he left out is GONE. Hence the stored document must ALSO be exactly the current
    /// version plus the new lines: every part of the current version present and equal, nothing else added or changed.</para>
    /// </summary>
    public static bool LeavesVerificationStanding(string? currentDocumentJson, string documentJson) =>
        currentDocumentJson is not null
        && IsConfirmOnly(currentDocumentJson, documentJson, allowServerPlaceMarks: true)
        && JsonNode.DeepEquals(JsonNode.Parse(documentJson), JsonNode.Parse(CurrentPlusNewLines(currentDocumentJson, documentJson)));

    /// <summary>The ids of the stored expense lines that carry a mark.</summary>
    public static IReadOnlySet<string> MarkedLineIds(string? documentJson) =>
        !HoldsMarks(documentJson) || JsonNode.Parse(documentJson!) is not JsonObject document
            ? new HashSet<string>(StringComparer.Ordinal)
            : MarkedLinesById(document).Keys.ToHashSet(StringComparer.Ordinal);

    /// <summary>What <see cref="KeepStoredMarkedLines"/> made of an edit.</summary>
    public sealed record KeptMarkedLines(string DocumentJson, bool AltersAConfirm);

    /// <summary>
    /// Review round 2, item 1 (D-206: saving a record is never blocked) — for a sender who may NOT change marks. The phone replaces
    /// the whole expense list when he speaks about expenses (old phones too, P11), and an edit made on an older version sends the
    /// older form of a line back; neither is his decision about a confirm:
    /// <list type="bullet">
    /// <item>a stored marked line missing from his edit is KEPT exactly as stored (appended after his lines);</item>
    /// <item>a stored marked line he sends differently is replaced by the stored line, UNLESS the version he edited
    /// (<paramref name="baseDocumentJson"/>) held it exactly as it is stored now: then he deliberately changed a confirm, and
    /// <see cref="KeptMarkedLines.AltersAConfirm"/> is true (the caller refuses the whole revision). A line his version did not
    /// hold, or held in another form, is never a refusal. The version he edited unknown (null): never a refusal.</item>
    /// </list>
    /// The server's place keys are not compared (as <see cref="TouchedMarkedLines"/>). The same instance when nothing changes.
    /// </summary>
    public static KeptMarkedLines KeepStoredMarkedLines(string currentDocumentJson, string? baseDocumentJson, string documentJson)
    {
        if (!HoldsMarks(currentDocumentJson)
            || JsonNode.Parse(currentDocumentJson) is not JsonObject current
            || JsonNode.Parse(documentJson) is not JsonObject incoming)
        {
            return new KeptMarkedLines(documentJson, false);
        }

        var baseLines = baseDocumentJson is not null && JsonNode.Parse(baseDocumentJson) is JsonObject based
            ? Items(based, ExpenseBucket).Where(l => IdOf(l) is not null).GroupBy(l => IdOf(l)!, StringComparer.Ordinal)
                .ToDictionary(g => g.Key, g => g.First(), StringComparer.Ordinal)
            : new Dictionary<string, JsonObject>(StringComparer.Ordinal);
        if (incoming[ExpenseBucket] is not JsonArray lines)
        {
            lines = [];
            incoming[ExpenseBucket] = lines;
        }

        var changed = false;
        foreach (var (id, stored) in MarkedLinesById(current))
        {
            var sentIndex = -1;
            for (var i = 0; i < lines.Count; i++)
            {
                if (lines[i] is JsonObject line && IdOf(line) == id)
                {
                    sentIndex = i;
                    break;
                }
            }

            if (sentIndex < 0)
            {
                lines.Add(stored.DeepClone());
                changed = true;
                continue;
            }

            var sent = (JsonObject)lines[sentIndex]!;
            if (JsonNode.DeepEquals(WithoutPlace(sent), WithoutPlace(stored)))
            {
                continue;
            }

            if (baseLines.TryGetValue(id, out var inHisVersion) && JsonNode.DeepEquals(WithoutPlace(inHisVersion), WithoutPlace(stored)))
            {
                return new KeptMarkedLines(documentJson, true);
            }

            lines[sentIndex] = stored.DeepClone();
            changed = true;
        }

        return new KeptMarkedLines(changed ? incoming.ToJsonString(WriteOptions) : documentJson, false);
    }

    // ── the read side (ReadScopeProjection) and the carry back on an edit ──────────────────────────────────────────

    /// <summary>
    /// The document without what this reader may not receive of the confirmations: every mark when
    /// <paramref name="hideMarks"/>; a labour confirm's amount (<c>totalAmount</c> of a line whose mark says
    /// <c>forBucket: "labour"</c>) when <paramref name="hideLabourAmounts"/>. The same instance when nothing goes.
    /// </summary>
    public static string WithoutHiddenConfirmParts(string documentJson, bool hideMarks, bool hideLabourAmounts)
    {
        if ((!hideMarks && !hideLabourAmounts) || !HoldsMarks(documentJson) || JsonNode.Parse(documentJson) is not JsonObject root)
        {
            return documentJson;
        }

        var changed = false;
        foreach (var bucket in LogContentDocument.Buckets)
        {
            foreach (var line in Items(root, bucket))
            {
                if (!line.TryGetPropertyValue(MarkKey, out var mark))
                {
                    continue;
                }

                // Asked BEFORE the mark goes: the mark is what says the line is a labour confirm.
                if (hideLabourAmounts && mark is JsonObject m && Text(m["forBucket"]) == LabourTarget && line.Remove("totalAmount"))
                {
                    changed = true;
                }

                if (hideMarks)
                {
                    line.Remove(MarkKey);
                    changed = true;
                }
            }
        }

        return changed ? root.ToJsonString(WriteOptions) : documentJson;
    }

    /// <summary>
    /// The editor's copy came without what <see cref="WithoutHiddenConfirmParts"/> kept from him: on each stored marked line his
    /// edit still holds (by id), a missing mark, and a missing labour-confirm amount, are put back from the stored line. Only a
    /// MISSING key is added; a line he removed stays removed (and is then judged as a touched mark). The same instance when
    /// nothing is added.
    /// </summary>
    public static string CarryHiddenForward(string currentDocumentJson, string documentJson, bool marksHidden, bool labourAmountsHidden)
    {
        if ((!marksHidden && !labourAmountsHidden) || !HoldsMarks(currentDocumentJson)
            || JsonNode.Parse(currentDocumentJson) is not JsonObject current
            || JsonNode.Parse(documentJson) is not JsonObject incoming)
        {
            return documentJson;
        }

        var stored = MarkedLinesById(current);
        var changed = false;
        foreach (var line in Items(incoming, ExpenseBucket))
        {
            if (IdOf(line) is not { } id || !stored.TryGetValue(id, out var storedLine) || storedLine[MarkKey] is not JsonObject storedMark)
            {
                continue;
            }

            if (marksHidden && !line.ContainsKey(MarkKey))
            {
                line[MarkKey] = storedMark.DeepClone();
                changed = true;
            }

            if (labourAmountsHidden && Text(storedMark["forBucket"]) == LabourTarget && !line.ContainsKey("totalAmount")
                && storedLine["totalAmount"] is { } amount)
            {
                line["totalAmount"] = amount.DeepClone();
                changed = true;
            }
        }

        return changed ? incoming.ToJsonString(WriteOptions) : documentJson;
    }

    /// <summary>
    /// An edit made on an OLDER version (<paramref name="seenDocumentJson"/>, the version he edited) that lacks a stored marked
    /// line the version he edited did not hold either never saw it: that is not a removal, and the line is kept as stored
    /// (appended). A line the version he edited DID hold and his edit lacks is his removal and is left to the mark check. With
    /// the version he edited not found nothing is carried. The same instance when nothing is added.
    /// </summary>
    public static string CarryUnseenMarkedLines(string currentDocumentJson, string? seenDocumentJson, string documentJson)
    {
        if (seenDocumentJson is null || !HoldsMarks(currentDocumentJson)
            || JsonNode.Parse(currentDocumentJson) is not JsonObject current
            || JsonNode.Parse(seenDocumentJson) is not JsonObject seen
            || JsonNode.Parse(documentJson) is not JsonObject incoming)
        {
            return documentJson;
        }

        var seenIds = Items(seen, ExpenseBucket).Select(IdOf).OfType<string>().ToHashSet(StringComparer.Ordinal);
        var sentIds = Items(incoming, ExpenseBucket).Select(IdOf).OfType<string>().ToHashSet(StringComparer.Ordinal);
        var unseen = Items(current, ExpenseBucket)
            .Where(l => l[MarkKey] is JsonObject && IdOf(l) is { } id && !seenIds.Contains(id) && !sentIds.Contains(id))
            .ToList();
        if (unseen.Count == 0)
        {
            return documentJson;
        }

        if (incoming[ExpenseBucket] is not JsonArray lines)
        {
            lines = [];
            incoming[ExpenseBucket] = lines;
        }

        foreach (var line in unseen)
        {
            lines.Add(line.DeepClone());
        }

        return incoming.ToJsonString(WriteOptions);
    }

    // ── the server's checks ───────────────────────────────────────────────────────────────────────────────────────

    /// <summary>
    /// The server's checks on the document that would be stored (<paramref name="documentJson"/>) against the current version,
    /// BEFORE anything is staged. <c>null</c> = no mark is introduced or touched, or all pass. In order:
    /// <list type="number">
    /// <item>a mark new or altered (<see cref="Read"/>'s rule), or a stored marked line changed in any key other than the
    /// server's place marks, removed, or its mark removed (<see cref="TouchedMarkedLines"/>), needs
    /// <see cref="MayChangeMarksAsync"/>; else <see cref="ShramSafalErrors.RateConfirmNotAllowed"/>;</item>
    /// <item>each introduced mark well formed on an expense line, its estimate adding up, no two marks of the record naming the
    /// same (forBucket, forLineId), its machine a machine line of the document, its labour row a labour row of THIS record;
    /// its rate line THIS farm's, not retired, the version named the one in effect on the record's day and stating the mark's
    /// basis and rate amount; else <see cref="ShramSafalErrors.RateConfirmInvalid"/>.</item>
    /// </list>
    /// </summary>
    public static async Task<Error?> CheckMarksAsync(
        IShramSafalRepository repository, DailyLog log, Guid actorUserId, string? currentDocumentJson, string documentJson,
        DateTime nowUtc, CancellationToken ct)
    {
        ArgumentNullException.ThrowIfNull(repository);
        ArgumentNullException.ThrowIfNull(log);
        if (JsonNode.Parse(documentJson) is not JsonObject final)
        {
            return null;
        }

        var current = currentDocumentJson is null ? null : JsonNode.Parse(currentDocumentJson) as JsonObject;
        var introduced = IntroducedMarks(current, final);
        var touched = TouchedMarkedLines(current, final);
        if (introduced.Count == 0 && touched.Count == 0)
        {
            return null;
        }

        if (!await MayChangeMarksAsync(repository, log, actorUserId, nowUtc, ct))
        {
            return ShramSafalErrors.RateConfirmNotAllowed;
        }

        if (introduced.Count == 0)
        {
            return null; // a permitted change or removal of a stored mark: nothing new to check against the rate list
        }

        if (TargetsMarkedTwice(final, introduced))
        {
            return ShramSafalErrors.RateConfirmInvalid;
        }

        var machineLines = Items(final, MachineryTarget).Select(IdOf).OfType<string>().ToHashSet(StringComparer.Ordinal);
        var labourRows = new List<Guid>();
        var marks = new List<MarkFieldsRead>();
        foreach (var mark in introduced)
        {
            if (mark.Bucket != ExpenseBucket || mark.Fields is not { } fields || !fields.EstimateAddsUp)
            {
                return ShramSafalErrors.RateConfirmInvalid;
            }

            if (fields.ForBucket == MachineryTarget && !machineLines.Contains(fields.ForLineId))
            {
                return ShramSafalErrors.RateConfirmInvalid;
            }

            if (fields.ForBucket == LabourTarget)
            {
                if (!Guid.TryParse(fields.ForLineId, out var row) || row == Guid.Empty)
                {
                    return ShramSafalErrors.RateConfirmInvalid;
                }

                labourRows.Add(row);
            }

            marks.Add(fields);
        }

        // Fix round 3 (defect 2, CTO ruling) — an ORPHAN: a mark the stored document keeps (not introduced now) whose target no longer
        // resolves in the document being stored (its machine line replaced by a voice correction; a labour row not of this log). While
        // one exists in a bucket, a new mark in that bucket could count the same work twice: refused. The orphaned line is never
        // deleted by the server (it is confirmed money); a mark changer who removes it, or points it at the current line, in the same revision clears the orphan
        // (its own code, ShramSafal.RateConfirmOrphan.Conflict, distinct from the not-allowed refusal).
        var introducedLines = introduced.Select(m => m.LineId).ToHashSet(StringComparer.Ordinal);
        var keptLabourTargets = KeptMarkTargets(final, introducedLines, LabourTarget)
            .Select(t => Guid.TryParse(t, out var row) ? row : Guid.Empty)
            .Where(row => row != Guid.Empty)
            .Distinct()
            .ToList();
        var labourOfThisLog = new HashSet<Guid>();
        if (keptLabourTargets.Count > 0)
        {
            var keptOwners = await repository.GetLabourAssignmentOwnerLogIdsAsync(keptLabourTargets, ct);
            labourOfThisLog.UnionWith(keptLabourTargets.Where(row => keptOwners.TryGetValue(row, out var owner) && owner == log.Id));
        }

        var orphaned = OrphanedBuckets(
            final, introducedLines, id => Guid.TryParse(id, out var row) && labourOfThisLog.Contains(row));
        if (marks.Any(m => orphaned.Contains(m.ForBucket)))
        {
            return ShramSafalErrors.RateConfirmOrphanBlocks;
        }

        // A labour row is THIS record's: resolved by the server from the row itself, never from the payload (E4).
        if (labourRows.Count > 0)
        {
            var owners = await repository.GetLabourAssignmentOwnerLogIdsAsync(labourRows.Distinct().ToList(), ct);
            if (labourRows.Any(row => !owners.TryGetValue(row, out var owner) || owner != log.Id))
            {
                return ShramSafalErrors.RateConfirmInvalid;
            }
        }

        var farmId = (Guid)log.FarmId;
        foreach (var fields in marks)
        {
            // E4: the line is this farm's. A line another farm holds is either hidden by row security (no rows) or seen here.
            var line = await repository.GetFarmRateLineAsync(fields.RateLineId, ct);
            if (line.Count == 0 || line.Any(r => (Guid)r.FarmId != farmId))
            {
                return ShramSafalErrors.RateConfirmInvalid;
            }

            var inEffect = InEffectVersion(
                line.Select(r => new RateVersionView(r.Version, r.EffectiveFrom, r.EndsOn, r.Retired)), log.LogDate);
            var version = line.FirstOrDefault(r => r.Version == fields.RateVersion);
            if (inEffect != fields.RateVersion || version is null
                || version.Basis != fields.Basis || version.Amount != fields.RateAmount)
            {
                return ShramSafalErrors.RateConfirmInvalid;
            }
        }

        return null;
    }

    /// <summary>
    /// May this person add, change or remove a mark on this record? A seat of the farm that holds <c>ReviewMoney</c> (the edit's
    /// own money rule, <c>EditMoney.MayChangePricesAsync</c>, without its "maker" limb), whose plots cover the record (the read
    /// path's rule, <see cref="ReadScopeProjection.CoversRecord"/>), who receives marks (<see cref="ReadScopeProjection.SeesRateMarks"/>:
    /// reads Work rates, day wages not ruled out — so he may read any rate a mark names), and from whom the record's money is not
    /// kept (D-69).
    /// </summary>
    public static async Task<bool> MayChangeMarksAsync(
        IShramSafalRepository repository, DailyLog log, Guid actor, DateTime now, CancellationToken ct)
    {
        ArgumentNullException.ThrowIfNull(repository);
        ArgumentNullException.ThrowIfNull(log);
        var farmId = (Guid)log.FarmId;
        if (await repository.GetUserRoleForFarmAsync(farmId, actor, ct) is null
            || !await FarmAuthorityGate.HoldsAsync(repository, farmId, actor, FarmAuthority.ReviewMoney, now, ct))
        {
            return false;
        }

        var scope = await FarmReadGate.ScopeAsync(repository, farmId, actor, now, ct);
        return ReadScopeProjection.CoversRecord(scope, log.PlotIds)
            && ReadScopeProjection.SeesRateMarks(scope)
            && !await RecordMoneyAccess.MoneyHiddenFromAsync(repository, log, actor, now, ct);
    }

    // ── pure helpers ──────────────────────────────────────────────────────────────────────────────────────────────

    /// <summary>
    /// The version of a rate line in effect on <paramref name="day"/>, exactly as the phone's <c>rateInEffect</c>: none when the
    /// line's newest version is retired; else the newest version (by version number) effective on or before the day, none when
    /// that version is retired or ended before the day.
    /// </summary>
    public static int? InEffectVersion(IEnumerable<RateVersionView> versions, DateOnly day)
    {
        ArgumentNullException.ThrowIfNull(versions);
        var ordered = versions.OrderBy(v => v.Version).ToList();
        if (ordered.Count == 0 || ordered[^1].Retired)
        {
            return null;
        }

        var covering = ordered.Where(v => v.EffectiveFrom <= day).ToList();
        if (covering.Count == 0)
        {
            return null;
        }

        var version = covering[^1];
        if (version.Retired || (version.EndsOn is { } ends && ends < day))
        {
            return null;
        }

        return version.Version;
    }

    /// <summary>
    /// The ids of the stored lines carrying a mark that <paramref name="final"/> no longer holds as stored: removed, or changed
    /// in any key (the amount, the mark, its removal, any other key). The place marks the server keeps (<c>place*</c>, plot ids)
    /// are not compared: they are the place rules' own question (G59 / G66).
    /// </summary>
    public static IReadOnlyList<string> TouchedMarkedLines(JsonObject? current, JsonObject final)
    {
        ArgumentNullException.ThrowIfNull(final);
        if (current is null)
        {
            return [];
        }

        var touched = new List<string>();
        foreach (var bucket in LogContentDocument.Buckets)
        {
            var sent = Items(final, bucket)
                .Where(i => IdOf(i) is not null)
                .GroupBy(i => IdOf(i)!, StringComparer.Ordinal)
                .ToDictionary(g => g.Key, g => g.ToList(), StringComparer.Ordinal);
            foreach (var line in Items(current, bucket).Where(l => l.ContainsKey(MarkKey)))
            {
                var id = IdOf(line) ?? string.Empty;
                if (!sent.TryGetValue(id, out var now) || now.Count != 1 || !JsonNode.DeepEquals(WithoutPlace(line), WithoutPlace(now[0])))
                {
                    touched.Add(id);
                }
            }
        }

        return touched;
    }

    /// <summary>
    /// Does any introduced mark name a (forBucket, forLineId) that another mark of <paramref name="final"/> also names — a mark
    /// already stored on the record, or a second one in the same revision?
    /// </summary>
    public static bool TargetsMarkedTwice(JsonObject final, IReadOnlyCollection<IntroducedMark> introduced)
    {
        ArgumentNullException.ThrowIfNull(final);
        ArgumentNullException.ThrowIfNull(introduced);
        var counts = new Dictionary<(string, string), int>();
        foreach (var line in Items(final, ExpenseBucket))
        {
            if (line[MarkKey] is JsonObject mark && Text(mark["forBucket"]) is { } forBucket && Text(mark["forLineId"]) is { } forLineId)
            {
                var key = (forBucket, forLineId);
                counts[key] = counts.GetValueOrDefault(key) + 1;
            }
        }

        return introduced.Any(m => m.Fields is { } f && counts.GetValueOrDefault((f.ForBucket, f.ForLineId)) > 1);
    }

    /// <summary>
    /// Fix round 3 (defect 2) — the buckets in which <paramref name="document"/> (the document being STORED, after the server's
    /// carries) holds an ORPHAN: a mark on an expense line NOT among <paramref name="introducedLineIds"/> whose (forBucket, forLineId)
    /// no longer resolves — machinery: no machinery row of the document with that id; labour: <paramref name="isLabourRowOfThisLog"/>
    /// says no (the server resolves labour rows from the rows themselves). A mark naming an unknown bucket or no line id is an orphan
    /// of that bucket too (it can resolve to nothing).
    /// </summary>
    public static IReadOnlySet<string> OrphanedBuckets(
        JsonObject document, IReadOnlySet<string> introducedLineIds, Func<string, bool> isLabourRowOfThisLog)
    {
        ArgumentNullException.ThrowIfNull(document);
        ArgumentNullException.ThrowIfNull(introducedLineIds);
        ArgumentNullException.ThrowIfNull(isLabourRowOfThisLog);
        var machines = Items(document, MachineryTarget).Select(IdOf).OfType<string>().ToHashSet(StringComparer.Ordinal);
        var orphaned = new HashSet<string>(StringComparer.Ordinal);
        foreach (var (forBucket, forLineId) in KeptMarks(document, introducedLineIds))
        {
            var resolves = forBucket switch
            {
                MachineryTarget => forLineId is not null && machines.Contains(forLineId),
                LabourTarget => forLineId is not null && isLabourRowOfThisLog(forLineId),
                _ => false,
            };
            if (!resolves && forBucket is not null)
            {
                orphaned.Add(forBucket);
            }
        }

        return orphaned;
    }

    /// <summary>The forLineIds of the kept (not introduced) marks of <paramref name="bucket"/> in the document.</summary>
    private static IEnumerable<string> KeptMarkTargets(JsonObject document, IReadOnlySet<string> introducedLineIds, string bucket) =>
        KeptMarks(document, introducedLineIds).Where(t => t.ForBucket == bucket && t.ForLineId is not null).Select(t => t.ForLineId!);

    private static IEnumerable<(string? ForBucket, string? ForLineId)> KeptMarks(JsonObject document, IReadOnlySet<string> introducedLineIds) =>
        Items(document, ExpenseBucket)
            .Where(l => l[MarkKey] is JsonObject && !introducedLineIds.Contains(IdOf(l) ?? string.Empty))
            .Select(l => (Text(l[MarkKey]!["forBucket"]), Text(l[MarkKey]!["forLineId"])));

    private static bool IsConfirmOnly(JsonObject current, JsonObject incoming, bool allowServerPlaceMarks)
    {
        foreach (var (key, value) in incoming)
        {
            if (key == ExpenseBucket)
            {
                continue;
            }

            if (!current.TryGetPropertyValue(key, out var stored) || !JsonNode.DeepEquals(stored, value))
            {
                return false;
            }
        }

        var storedLines = Items(current, ExpenseBucket);
        var sentLines = Items(incoming, ExpenseBucket);
        if (incoming[ExpenseBucket] is not JsonArray || sentLines.Count != ((JsonArray)incoming[ExpenseBucket]!).Count)
        {
            return false; // no expense lines sent, or a line that is not an object
        }

        var sentById = new Dictionary<string, JsonObject>(StringComparer.Ordinal);
        foreach (var line in sentLines)
        {
            if (IdOf(line) is not { } id || !sentById.TryAdd(id, line))
            {
                return false; // a line with no id, or two lines with one id
            }
        }

        var storedIds = new HashSet<string>(StringComparer.Ordinal);
        foreach (var line in storedLines)
        {
            if (IdOf(line) is not { } id || !storedIds.Add(id)
                || !sentById.TryGetValue(id, out var sent) || !JsonNode.DeepEquals(line, sent))
            {
                return false; // a stored line removed or changed
            }
        }

        var added = sentLines.Where(l => !storedIds.Contains(IdOf(l)!)).ToList();
        return added.Count > 0 && added.All(l => IsConfirmedLine(l, allowServerPlaceMarks));
    }

    /// <summary>A new line holding a mark and only a confirmed line's keys, each within its size.</summary>
    private static bool IsConfirmedLine(JsonObject line, bool allowServerPlaceMarks)
    {
        if (line[MarkKey] is not JsonObject
            || line.Any(p => !ConfirmedLineKeys.Contains(p.Key) && !(allowServerPlaceMarks && ServerPlaceKeys.Contains(p.Key)))
            || Text(line["provenance"]) != ConfirmedProvenance)
        {
            return false;
        }

        if (line.TryGetPropertyValue("category", out var category) && Text(category) is not { Length: <= MaxCategoryLength })
        {
            return false;
        }

        return !line.TryGetPropertyValue("reason", out var reason) || Text(reason) is { Length: <= MaxReasonLength };
    }

    private static List<IntroducedMark> IntroducedMarks(JsonObject? current, JsonObject incoming)
    {
        var introduced = new List<IntroducedMark>();
        foreach (var bucket in LogContentDocument.Buckets)
        {
            var stored = current is null
                ? new Dictionary<string, JsonObject>(StringComparer.Ordinal)
                : Items(current, bucket)
                    .Where(i => IdOf(i) is not null)
                    .GroupBy(i => IdOf(i)!, StringComparer.Ordinal)
                    .ToDictionary(g => g.Key, g => g.First(), StringComparer.Ordinal);
            foreach (var item in Items(incoming, bucket))
            {
                if (!item.TryGetPropertyValue(MarkKey, out var mark))
                {
                    continue;
                }

                var id = IdOf(item) ?? string.Empty;
                if (stored.TryGetValue(id, out var was)
                    && was.TryGetPropertyValue(MarkKey, out var wasMark)
                    && JsonNode.DeepEquals(wasMark, mark))
                {
                    continue; // the stored mark sent back unchanged
                }

                introduced.Add(new IntroducedMark(bucket, id, bucket == ExpenseBucket ? ReadMark(item) : null));
            }
        }

        return introduced;
    }

    /// <summary>The mark's fields when the mark and its line are well formed; null otherwise.</summary>
    internal static MarkFieldsRead? ReadMark(JsonObject line)
    {
        if (line[MarkKey] is not JsonObject mark
            || !PositiveNumber(line["totalAmount"], MaxConfirmedAmount, out _)
            || mark.Any(p => !MarkFields.Contains(p.Key)))
        {
            return null;
        }

        if (Text(mark["forBucket"]) is not { } forBucket || !ForBuckets.Contains(forBucket)
            || Text(mark["forLineId"]) is not { Length: > 0 and <= MaxLineIdLength } forLineId
            || Text(mark["rateLineId"]) is not { } rateLine || !Guid.TryParse(rateLine, out var rateLineId) || rateLineId == Guid.Empty
            || !WholeNumber(mark["rateVersion"], int.MaxValue, out var rateVersion)
            || Text(mark["basis"]) is not { } basisName
            || !Enum.TryParse<FarmRateBasis>(basisName, ignoreCase: false, out var basis) || !Enum.IsDefined(basis)
            || int.TryParse(basisName, out _)
            || !PositiveNumber(mark["quantity"], MaxQuantity, out var quantity)
            || Text(mark["quantityFrom"]) is not { } from || !QuantityFroms.Contains(from)
            || !PositiveNumber(mark["rateAmount"], FarmRate.MaxAmount, out var rateAmount)
            || !Number(mark["estimate"], out var estimate) || estimate < 0m || estimate > MaxConfirmedAmount)
        {
            return null;
        }

        int? peopleCount = null;
        if (mark.TryGetPropertyValue("people", out var people) && people is not null)
        {
            if (!WholeNumber(people, MaxPeople, out var count))
            {
                return null;
            }

            peopleCount = (int)count;
        }

        if (mark.TryGetPropertyValue("reason", out var reason) && reason is not null
            && Text(reason) is not { Length: <= MaxReasonLength })
        {
            return null;
        }

        // The line's own words are clamped too.
        if (line.TryGetPropertyValue("reason", out var lineReason) && lineReason is not null
            && Text(lineReason) is not { Length: <= MaxReasonLength })
        {
            return null;
        }

        // A labour confirm's money is a day wage: its line's category must be the day-wage money's (labour_misc), so the day-wage
        // rule (DayWageMoney) keeps its money entry from every seat it keeps the crew's total from.
        if (forBucket == LabourTarget
            && RecordMoneyLines.ExpenseCategoryOf(Text(line["category"])) != DayWageMoney.CategoryId)
        {
            return null;
        }

        return new MarkFieldsRead(forBucket, forLineId, rateLineId, (int)rateVersion, basis, rateAmount, quantity, peopleCount, estimate);
    }

    private static Dictionary<string, JsonObject> MarkedLinesById(JsonObject document) =>
        Items(document, ExpenseBucket)
            .Where(l => l.ContainsKey(MarkKey) && IdOf(l) is not null)
            .GroupBy(l => IdOf(l)!, StringComparer.Ordinal)
            .ToDictionary(g => g.Key, g => g.First(), StringComparer.Ordinal);

    private static JsonObject WithoutPlace(JsonObject line)
    {
        var copy = (JsonObject)line.DeepClone();
        foreach (var key in copy.Select(p => p.Key).Where(IsPlaceKey).ToList())
        {
            copy.Remove(key);
        }

        return copy;
    }

    private static bool IsPlaceKey(string key) =>
        key.StartsWith("place", StringComparison.Ordinal)
        || key.EndsWith("plotId", StringComparison.OrdinalIgnoreCase)
        || key.EndsWith("plotIds", StringComparison.OrdinalIgnoreCase);

    private static List<JsonObject> Items(JsonObject document, string bucket) =>
        document[bucket] is JsonArray rows ? rows.OfType<JsonObject>().ToList() : [];

    private static string? IdOf(JsonObject item) =>
        item["id"] is JsonValue id && id.TryGetValue<string>(out var text) && text.Length > 0 ? text : null;

    private static string? Text(JsonNode? node) =>
        node is JsonValue value && value.GetValueKind() == JsonValueKind.String ? value.GetValue<string>() : null;

    private static bool Number(JsonNode? node, out decimal number)
    {
        number = 0m;
        return node is JsonValue value && value.GetValueKind() == JsonValueKind.Number && value.TryGetValue(out number);
    }

    private static bool PositiveNumber(JsonNode? node, decimal max, out decimal number) =>
        Number(node, out number) && number > 0m && number <= max;

    private static bool WholeNumber(JsonNode? node, decimal max, out decimal number) =>
        PositiveNumber(node, max, out number) && number == decimal.Truncate(number);
}
