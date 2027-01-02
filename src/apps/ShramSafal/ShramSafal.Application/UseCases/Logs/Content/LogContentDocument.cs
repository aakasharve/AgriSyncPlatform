using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Nodes;
using ShramSafal.Domain.Logs;

namespace ShramSafal.Application.UseCases.Logs.Content;

/// <summary>
/// spec: plr-d10-redesign-real-integration-2026-10-25 (lane F1) — the server's reading of the
/// content document (<c>sync-contract/schemas/payloads/_log_content.zod.ts</c>): what Sathi
/// understood for one log, as the phone holds it.
///
/// <para><b>The server stores it, it does not interpret it.</b> Only the STRUCTURE is checked —
/// the same rules the zod schema enforces on the phone, so a payload that passed the phone's
/// enqueue also passes here: an object with the known keys only, <c>schema</c> = 1, each bucket an
/// array of objects with a string <c>id</c> (1–128 characters), the disturbance an object, his
/// whole words a string, and one size cap. Item fields beyond <c>id</c> are kept exactly as sent
/// (doctrine P8: his values, units, words and the verified flag are what we promised to keep).</para>
/// </summary>
public static class LogContentDocument
{
    /// <summary>The document format (<c>LOG_CONTENT_SCHEMA_VERSION</c>).</summary>
    public const int SchemaVersion = 1;

    /// <summary>The same cap as <c>LOG_CONTENT_MAX_BYTES</c> and the manual draft's.</summary>
    public const int MaxBytes = 64 * 1024;

    /// <summary><c>LOG_CONTENT_ITEM_ID_MAX</c>.</summary>
    public const int MaxItemIdLength = 128;

    /// <summary><c>LOG_CONTENT_TRANSCRIPT_MAX</c> (UTF-16 code units, as zod and C# both count).</summary>
    public const int MaxTranscriptLength = 20000;

    /// <summary>The <c>capturedAtUtc</c> bound in the zod schema.</summary>
    public const int MaxCapturedAtLength = 40;

    /// <summary>The seven item buckets (<c>LOG_CONTENT_BUCKETS</c>), in task-projection order.</summary>
    public static readonly IReadOnlyList<string> Buckets =
    [
        "cropActivities",
        "irrigation",
        "inputs",
        "observations",
        "machinery",
        "activityExpenses",
        "plannedTasks",
    ];

    /// <summary>
    /// His words — personal data under the notice (doctrine P6). Removed by account erasure, and
    /// sent only to the people allowed to hear them (founder D-31 / D-26, <c>RecordWordsGate</c>),
    /// wherever they sit in the document. Every free-text field the farmer says or types, walked
    /// field by field from <c>log.types.ts</c> and <c>observation.types.ts</c> (review S2):
    /// <list type="bullet">
    /// <item><c>fullTranscript</c> — his whole sentence (the document root);</item>
    /// <item><c>sourceText</c> — the phrase behind every item, issue and disturbance;</item>
    /// <item><c>spokenText</c> — the words behind each number (<c>numbers.*</c>);</item>
    /// <item><c>notes</c> — crop work, water, inputs, machinery and expense notes;</item>
    /// <item><c>note</c> — the note on a bucket issue and on the disturbance;</item>
    /// <item><c>impact</c> — the disturbance's impact, in his words;</item>
    /// <item><c>dueHint</c> — the spoken "when" of planned work;</item>
    /// <item><c>rawText</c> — the text that raised a task candidate under an observation;</item>
    /// <item><c>description</c> — a planned task's description (filled from <c>rawText</c>, the
    /// observation text or <c>dueHint</c>);</item>
    /// <item><c>systemInterpretation</c> — Sathi's restatement of his phrase, shown beside it;</item>
    /// <item><c>wageSourceText</c>, <c>alsoSaid</c>, <c>typeSaid</c> — his phrase for a per-person wage, a value the AI edge
    /// kept beside the key that won, and the machine word as first written (audit 29 Nov, lane L1);</item>
    /// <item><c>placeWords</c>, <c>assigneeWords</c> — the words he said for where a planned work is
    /// and who is to do it (a person's name);</item>
    /// <item><c>placeSaid</c> — the crop, plot or "all" words he said for where a line happened
    /// (<c>PlaceSaidClassifier</c>). The server's READING beside it (<c>placeKind</c>, <c>targetPlotName</c>,
    /// <c>placeAnchor</c>, <c>placeAnswered</c>) is not his words and stays: a record without the words still
    /// reads "not decided" exactly as before (<c>OpenPlace</c>).</item>
    /// </list>
    /// <para><b>Values, not words, and kept:</b> titles, product names, units, amounts, reasons
    /// (the disturbance and issue reason follow D-FREETEXT-PRESERVE-2026-06-29), vendor and
    /// recommender, and observation text (<c>textRaw</c> / <c>textCleaned</c>) — the observation
    /// IS its text, it already reaches every member on its task line, and it follows the existing
    /// D-FREETEXT-PRESERVE disposition (farm knowledge, kept), as <c>ssf.observation_events</c>
    /// does.</para>
    /// </summary>
    public static readonly IReadOnlySet<string> WordKeys = new HashSet<string>(StringComparer.Ordinal)
    {
        "fullTranscript",
        "sourceText",
        "spokenText",
        "notes",
        "note",
        "impact",
        "dueHint",
        "rawText",
        "description",
        "systemInterpretation",
        // Audit 29 Nov (lane L1, review round 2 N10) - three keys the AI edge writes that hold his words (or the model's
        // wording of them): the phrase a per-person wage came from, a value kept beside the key that won, and the machine
        // word as first written. Words, so erasure and the words gate cover them like every other key here.
        "wageSourceText",
        "alsoSaid",
        "typeSaid",
        // A spoken plan: the words he said for WHERE and for WHO (a person's name). Erasure, the words gate and the
        // spoken ID-number mask cover them like every other key here.
        "placeWords",
        "assigneeWords",
        // register G72 - the words he said for WHERE a line happened. The reading of them (placeKind, targetPlotName,
        // placeAnchor, placeAnswered) is a value and is not listed.
        "placeSaid",
    };

    /// <summary>
    /// lane MU-3 (founder D-22 / D-26) — the MONEY a record states: the amounts the server itself reads as
    /// a line's price (<c>RecordMoneyLines</c>: an input's <c>cost</c>, a machine's <c>rentalCost</c> and
    /// <c>fuelCost</c>, an expense's <c>totalAmount</c>), an expense item's <c>unitPrice</c> and
    /// <c>total</c>, and <c>totalCost</c>. Removed wherever they sit — the
    /// <c>numbers.&lt;field&gt;</c> fact behind each amount (with his spoken words for it) included — for a
    /// reader who may not see the farm's money and did not make the record himself; every other value
    /// stays. An edit by such a reader carries them forward (<see cref="CarryMoneyForward"/>), so their
    /// absence from his edit is never a deletion.
    /// </summary>
    public static readonly IReadOnlySet<string> MoneyKeys = new HashSet<string>(StringComparer.Ordinal)
    {
        "cost",
        "rentalCost",
        "fuelCost",
        "totalAmount",
        "unitPrice",
        "total",
        "totalCost",
        // spec: plr-d10 register S5 (D-206) — the owner's confirmation of a rate-list estimate on an expense line: it states a rate,
        // a quantity and an estimate, so it is money. Stripped (whole) for a seat without money; carried forward on his edit.
        "rateConfirmed",
    };

    /// <summary>
    /// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (test app register G58; founder D-204) — where the record's LABOUR was
    /// said to be, when he named another place than the plot picked and has not answered (<c>ZLabourPlace</c>). Labour rows are
    /// not part of this document, so the mark travels beside the buckets. Read by <c>OpenPlace</c>; it holds no words of his
    /// (a reading and a plot name) and no money.
    /// </summary>
    public const string LabourPlaceKey = OpenPlace.LabourPlaceKey;

    /// <summary><c>ZLabourPlace.targetPlotName</c>'s bound.</summary>
    public const int MaxTargetPlotNameLength = 200;

    /// <summary><c>ZLabourPlace.placeAnchor</c>'s bounds: how many plots, and how long each id may be.</summary>
    public const int MaxPlaceAnchorPlots = 200;
    public const int MaxPlaceAnchorIdLength = 64;

    /// <summary>
    /// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (register S6, audit 29 Nov finding D12) — the parts of his sentence the server's reader could
    /// NOT make sense of (<c>unclearSegments</c> on the AI answer), kept with the record instead of being dropped when it is saved. A list beside the
    /// buckets, NOT a bucket: an unclear part is not work, so it has no task line, no typed ledger row and no score (see
    /// <see cref="UnclearSegments"/>). Each item is <c>{ id, rawText?, reason? }</c> and nothing else: <c>rawText</c> is HIS words (already a
    /// <see cref="WordKeys"/> entry, so erasure, the words gate and the spoken-ID mask cover it with no new key) and <c>reason</c> is a short code.
    /// </summary>
    public const string UnclearSegmentsKey = "unclearSegments";

    /// <summary>
    /// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (founder 8 Dec 2026) - this record was added later, and from what (see
    /// <see cref="AddedFrom"/>). Beside the buckets: never a work row. RELEASE GATE: server before phone.
    /// </summary>
    public const string AddedFromKey = "addedFrom";

    /// <summary>
    /// spec: r18-build-plan-2026-12-31 (D-240) - the phone saved this record by itself when the net came back, and when he spoke
    /// (see <see cref="SavedByItself"/>). Beside the buckets: never a work row. RELEASE GATE: server before phone.
    /// </summary>
    public const string SavedByItselfKey = "savedByItself";

    /// <summary>Most unclear parts one record keeps. A talk leaves a handful; the cap only refuses an abusive or broken document, whole and loud.</summary>
    public const int MaxUnclearSegments = 50;

    /// <summary>Longest <c>rawText</c> of one unclear part, in UTF-16 code units (what zod <c>.max()</c> and C# <c>string.Length</c> both count).</summary>
    public const int MaxUnclearRawTextLength = 1000;

    /// <summary>Longest <c>reason</c> code of one unclear part (<c>ambiguous_verb</c>, <c>unknown_vocabulary</c>, ...), same unit.</summary>
    public const int MaxUnclearReasonLength = 40;

    /// <summary>
    /// spec: r14-test-build-review-repair-plan-2026-12-14 (R14 A1b-server) - the groups a labour total was split into ("15 जण होते.
    /// त्यातल्या 5 जणांनी ... 10 जणांनी ..."), kept with the record. Labour rows are not part of this document, so the list travels beside
    /// the buckets like <see cref="LabourPlaceKey"/>, NOT as a bucket: a part is never a task line, a ledger row or a score, and it never
    /// changes the total he said (P7). Each entry names its labour row by id (its <c>labourAssignmentId</c>):
    /// <c>[{ id, parts: [{ id, count?, activity?, sourceText? }] }]</c>, strict (<see cref="LabourPartsProblem"/>). Entries and parts both
    /// carry an id so an edit made without his words gets them back on the same part (<see cref="CarryWordsForward"/> matches by id, never
    /// by place). A part's <c>sourceText</c> is his words, already a <see cref="WordKeys"/> entry: erasure, the words gate and the
    /// spoken-ID mask cover it with no new key. RELEASE GATE: server before phone.
    /// </summary>
    public const string LabourPartsKey = "labourParts";

    /// <summary>Most labour entries with parts one record keeps (the cap refuses a broken document whole, never trims it).</summary>
    public const int MaxLabourPartsEntries = 50;

    /// <summary>Longest entry id: a labour row's id (a Guid's 36 characters fit; the bound matches <see cref="MaxPlaceAnchorIdLength"/>).</summary>
    public const int MaxLabourPartsEntryIdLength = 64;

    /// <summary>Most parts under one labour entry.</summary>
    public const int MaxPartsPerLabourEntry = 20;

    /// <summary>Largest head-count of one part.</summary>
    public const int MaxLabourPartCount = 10000;

    /// <summary>Longest job title of one part (a <c>cropActivities</c> title), UTF-16 code units.</summary>
    public const int MaxLabourPartActivityLength = 200;

    /// <summary>Longest <c>sourceText</c> (his words) of one part, UTF-16 code units.</summary>
    public const int MaxLabourPartSourceTextLength = 1000;

    private static readonly HashSet<string> BucketSet = new(Buckets, StringComparer.Ordinal);

    private static readonly HashSet<string> ScalarKeys = new(StringComparer.Ordinal)
    {
        "schema",
        "capturedAtUtc",
        "fullTranscript",
        "disturbance",
        LabourPlaceKey,
        UnclearSegmentsKey,
        AddedFromKey,
        SavedByItselfKey,
        LabourPartsKey,
    };

    private static readonly JsonSerializerOptions WriteOptions = new()
    {
        // Keep Devanagari readable in the stored text; jsonb normalises either way.
        Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping,
    };

    /// <summary>
    /// The structural check. Returns <c>null</c> when the document is acceptable, otherwise the
    /// reason it is refused.
    /// </summary>
    public static string? Validate(JsonElement content)
    {
        if (content.ValueKind != JsonValueKind.Object)
        {
            return "content must be an object.";
        }

        if (Encoding.UTF8.GetByteCount(content.GetRawText()) > MaxBytes)
        {
            return $"content exceeds {MaxBytes} bytes.";
        }

        var sawSchema = false;
        foreach (var property in content.EnumerateObject())
        {
            var name = property.Name;
            var value = property.Value;

            if (BucketSet.Contains(name))
            {
                if (value.ValueKind == JsonValueKind.Null)
                {
                    continue;
                }

                if (value.ValueKind != JsonValueKind.Array)
                {
                    return $"content bucket '{name}' must be an array.";
                }

                // An item's id is how a later version names the SAME item (its task line, its
                // history), so two items in one bucket may not share one (review N2).
                var seenIds = new HashSet<string>(StringComparer.Ordinal);
                foreach (var item in value.EnumerateArray())
                {
                    if (item.ValueKind != JsonValueKind.Object
                        || !item.TryGetProperty("id", out var id)
                        || id.ValueKind != JsonValueKind.String
                        || id.GetString() is not { Length: >= 1 and <= MaxItemIdLength } itemId)
                    {
                        return $"every item in content bucket '{name}' must be an object with a string id of 1 to {MaxItemIdLength} characters.";
                    }

                    if (!seenIds.Add(itemId))
                    {
                        return $"content bucket '{name}' holds two items with the same id.";
                    }
                }

                continue;
            }

            if (!ScalarKeys.Contains(name))
            {
                return "content contains unsupported keys.";
            }

            switch (name)
            {
                case "schema":
                    if (value.ValueKind != JsonValueKind.Number
                        || !value.TryGetInt32(out var schema)
                        || schema != SchemaVersion)
                    {
                        return $"content schema must be {SchemaVersion}.";
                    }

                    sawSchema = true;
                    break;
                case "capturedAtUtc":
                    if (value.ValueKind is not (JsonValueKind.String or JsonValueKind.Null)
                        || (value.ValueKind == JsonValueKind.String && value.GetString()!.Length > MaxCapturedAtLength))
                    {
                        return "content capturedAtUtc must be a short string.";
                    }

                    break;
                case "fullTranscript":
                    if (value.ValueKind is not (JsonValueKind.String or JsonValueKind.Null)
                        || (value.ValueKind == JsonValueKind.String && value.GetString()!.Length > MaxTranscriptLength))
                    {
                        return $"content fullTranscript must be a string of at most {MaxTranscriptLength} characters.";
                    }

                    break;
                case "disturbance":
                    if (value.ValueKind is not (JsonValueKind.Object or JsonValueKind.Null))
                    {
                        return "content disturbance must be an object.";
                    }

                    break;
                case LabourPlaceKey:
                    if (value.ValueKind != JsonValueKind.Null && LabourPlaceProblem(value) is { } labourPlaceProblem)
                    {
                        return labourPlaceProblem;
                    }

                    break;
                case AddedFromKey:
                    if (value.ValueKind != JsonValueKind.Null && AddedFrom.Problem(value) is { } addedFromProblem)
                    {
                        return addedFromProblem;
                    }

                    break;
                case SavedByItselfKey:
                    if (value.ValueKind != JsonValueKind.Null && SavedByItself.Problem(value) is { } savedByItselfProblem)
                    {
                        return savedByItselfProblem;
                    }

                    break;
                case UnclearSegmentsKey:
                    if (value.ValueKind != JsonValueKind.Null && UnclearSegments.Problem(value) is { } unclearProblem)
                    {
                        return unclearProblem;
                    }

                    break;
                case LabourPartsKey:
                    if (value.ValueKind != JsonValueKind.Null && LabourPartsProblem(value) is { } labourPartsProblem)
                    {
                        return labourPartsProblem;
                    }

                    break;
            }
        }

        return sawSchema ? null : $"content schema must be {SchemaVersion}.";
    }

    /// <summary>
    /// The same shape as the phone's <c>ZLabourPlace</c> (strict: it builds the object field by field): <c>placeKind</c> one of
    /// otherPlace / allWord / unclear, <c>placeAnchor</c> 1 to 200 ids, and optionally <c>targetPlotName</c> and
    /// <c>placeAnswered</c>. Nothing else.
    /// </summary>
    private static string? LabourPlaceProblem(JsonElement value)
    {
        const string Refused = "content labourPlace must be an object with placeKind, placeAnchor and only the known keys.";
        if (value.ValueKind != JsonValueKind.Object)
        {
            return Refused;
        }

        var sawKind = false;
        var sawAnchor = false;
        foreach (var property in value.EnumerateObject())
        {
            var field = property.Value;
            switch (property.Name)
            {
                case "placeKind":
                    if (field.ValueKind != JsonValueKind.String || field.GetString() is not ("otherPlace" or "allWord" or "unclear"))
                    {
                        return "content labourPlace placeKind must be otherPlace, allWord or unclear.";
                    }

                    sawKind = true;
                    break;
                case "targetPlotName":
                    if (field.ValueKind != JsonValueKind.String || field.GetString()!.Length > MaxTargetPlotNameLength)
                    {
                        return $"content labourPlace targetPlotName must be a string of at most {MaxTargetPlotNameLength} characters.";
                    }

                    break;
                case OpenPlace.AnchorKey:
                    if (field.ValueKind != JsonValueKind.Array
                        || field.GetArrayLength() is < 1 or > MaxPlaceAnchorPlots
                        || field.EnumerateArray().Any(id => id.ValueKind != JsonValueKind.String
                            || id.GetString() is not { Length: >= 1 and <= MaxPlaceAnchorIdLength }))
                    {
                        return $"content labourPlace placeAnchor must be 1 to {MaxPlaceAnchorPlots} plot ids.";
                    }

                    sawAnchor = true;
                    break;
                case "placeAnswered":
                    if (field.ValueKind is not (JsonValueKind.True or JsonValueKind.False))
                    {
                        return "content labourPlace placeAnswered must be true or false.";
                    }

                    break;
                default:
                    return Refused;
            }
        }

        return sawKind && sawAnchor ? null : Refused;
    }

    /// <summary>
    /// A revision whose document says nothing about where the labour was keeps what the record holds: a phone that does not
    /// know the key drops it when it re-sends the document, and that is not his answer (P3, P4; the phone's
    /// <c>keepRecordOpen</c>). His answer is sent (<c>placeAnswered</c>), and a move changes the plots the anchor must match.
    /// Returns <paramref name="incomingJson"/> itself when there is nothing to carry.
    /// </summary>
    public static string CarryLabourPlaceForward(string currentJson, string incomingJson)
    {
        if (!currentJson.Contains(LabourPlaceKey, StringComparison.Ordinal)
            || JsonNode.Parse(currentJson) is not JsonObject current
            || current[LabourPlaceKey] is not JsonObject held
            || JsonNode.Parse(incomingJson) is not JsonObject incoming
            || incoming[LabourPlaceKey] is not null)
        {
            return incomingJson;
        }

        incoming[LabourPlaceKey] = held.DeepClone();
        return incoming.ToJsonString(WriteOptions);
    }

    /// <summary>The sentence the phone is told when <see cref="LabourPartsKey"/> has the wrong shape (pinned word for word by a test).</summary>
    public const string LabourPartsRefused =
        "content labourParts must be a list of at most 50 entries, each an object with a string id and 1 to 20 parts, each part an object with a string id and only the optional keys count, activity and sourceText.";

    /// <summary>
    /// R14 A1b-server - <c>null</c> when <paramref name="value"/> is an acceptable <see cref="LabourPartsKey"/> list, otherwise the reason it
    /// is refused whole (never trimmed). Strict, like the phone's zod schema that builds it field by field: at most
    /// <see cref="MaxLabourPartsEntries"/> entries, each <c>{ id: 1..<see cref="MaxLabourPartsEntryIdLength"/>, parts: 1..<see cref="MaxPartsPerLabourEntry"/> }</c>
    /// with unique ids; each part <c>{ id: 1..<see cref="MaxItemIdLength"/>, count?: whole 1..<see cref="MaxLabourPartCount"/>,
    /// activity?: ≤<see cref="MaxLabourPartActivityLength"/>, sourceText?: ≤<see cref="MaxLabourPartSourceTextLength"/> }</c>, ids unique within
    /// the entry. No other key, at either level. <c>[]</c> is accepted: it is how an edit removes the parts.
    /// </summary>
    public static string? LabourPartsProblem(JsonElement value)
    {
        if (value.ValueKind != JsonValueKind.Array || value.GetArrayLength() > MaxLabourPartsEntries)
        {
            return LabourPartsRefused;
        }

        var entryIds = new HashSet<string>(StringComparer.Ordinal);
        foreach (var entry in value.EnumerateArray())
        {
            if (entry.ValueKind != JsonValueKind.Object)
            {
                return LabourPartsRefused;
            }

            var sawId = false;
            var sawParts = false;
            foreach (var property in entry.EnumerateObject())
            {
                switch (property.Name)
                {
                    case "id":
                        if (property.Value.ValueKind != JsonValueKind.String
                            || property.Value.GetString() is not { Length: >= 1 and <= MaxLabourPartsEntryIdLength } entryId)
                        {
                            return LabourPartsRefused;
                        }

                        if (!entryIds.Add(entryId))
                        {
                            return "content labourParts holds two entries with the same id.";
                        }

                        sawId = true;
                        break;
                    case "parts":
                        if (PartsProblem(property.Value) is { } partsProblem)
                        {
                            return partsProblem;
                        }

                        sawParts = true;
                        break;
                    default:
                        return LabourPartsRefused;
                }
            }

            if (!sawId || !sawParts)
            {
                return LabourPartsRefused;
            }
        }

        return null;
    }

    private static string? PartsProblem(JsonElement parts)
    {
        if (parts.ValueKind != JsonValueKind.Array || parts.GetArrayLength() is < 1 or > MaxPartsPerLabourEntry)
        {
            return LabourPartsRefused;
        }

        var partIds = new HashSet<string>(StringComparer.Ordinal);
        foreach (var part in parts.EnumerateArray())
        {
            if (part.ValueKind != JsonValueKind.Object)
            {
                return LabourPartsRefused;
            }

            var sawId = false;
            foreach (var property in part.EnumerateObject())
            {
                var field = property.Value;
                switch (property.Name)
                {
                    case "id":
                        if (field.ValueKind != JsonValueKind.String || field.GetString() is not { Length: >= 1 and <= MaxItemIdLength } partId)
                        {
                            return LabourPartsRefused;
                        }

                        if (!partIds.Add(partId))
                        {
                            return "content labourParts holds two parts with the same id in one entry.";
                        }

                        sawId = true;
                        break;
                    case "count":
                        if (field.ValueKind != JsonValueKind.Number
                            || !field.TryGetInt32(out var count)
                            || count is < 1 or > MaxLabourPartCount)
                        {
                            return $"content labourParts part count must be a whole number from 1 to {MaxLabourPartCount}.";
                        }

                        break;
                    case "activity":
                        if (field.ValueKind != JsonValueKind.String || field.GetString()!.Length > MaxLabourPartActivityLength)
                        {
                            return $"content labourParts part activity must be a string of at most {MaxLabourPartActivityLength} characters.";
                        }

                        break;
                    case "sourceText":
                        if (field.ValueKind != JsonValueKind.String || field.GetString()!.Length > MaxLabourPartSourceTextLength)
                        {
                            return $"content labourParts part sourceText must be a string of at most {MaxLabourPartSourceTextLength} characters.";
                        }

                        break;
                    default:
                        return LabourPartsRefused;
                }
            }

            if (!sawId)
            {
                return LabourPartsRefused;
            }
        }

        return null;
    }

    /// <summary>
    /// R14 A1b-server - a revision whose document says nothing of the labour parts keeps what the record holds, every entry WHOLE (his words in
    /// them included), exactly as <see cref="CarryLabourPlaceForward"/> keeps the place mark: a phone that does not know the key drops it when
    /// it re-sends the document, and that is not his removal (P3, P4). The revise path holds no labour rows to check an entry against; an
    /// entry whose labour row is gone is never drawn or counted, while dropping a real one would lose his words. A key that is SENT, <c>[]</c>
    /// included, is kept as sent, so <c>[]</c> removes the parts; <c>null</c> is the key unsaid, as for the place mark. Returns
    /// <paramref name="incomingJson"/> itself when there is nothing to carry.
    /// </summary>
    public static string CarryLabourPartsForward(string currentJson, string incomingJson)
    {
        if (!currentJson.Contains(LabourPartsKey, StringComparison.Ordinal)
            || JsonNode.Parse(currentJson) is not JsonObject current
            || current[LabourPartsKey] is not JsonArray { Count: > 0 } held
            || JsonNode.Parse(incomingJson) is not JsonObject incoming
            || incoming[LabourPartsKey] is not null)
        {
            return incomingJson;
        }

        incoming[LabourPartsKey] = held.DeepClone();
        return incoming.ToJsonString(WriteOptions);
    }

    /// <summary>A revision never takes off, or changes, the stored <see cref="AddedFromKey"/> mark (<see cref="AddedFrom"/>).</summary>
    public static string CarryAddedFromForward(string currentJson, string incomingJson) =>
        AddedFrom.CarryForward(currentJson, incomingJson, WriteOptions);

    /// <summary>A revision that leaves out the stored <see cref="SavedByItselfKey"/> mark keeps it; one that sends it keeps its own (<see cref="SavedByItself"/>).</summary>
    public static string CarrySavedByItselfForward(string currentJson, string incomingJson) =>
        SavedByItself.CarryForward(currentJson, incomingJson, WriteOptions);

    /// <summary>The STATE of a stored line's place, or of labour's mark: open or decided, answered, and its anchor.</summary>
    private static readonly string[] PlaceStateKeys = ["placeKind", OpenPlace.AnchorKey, "placeAnswered"];

    /// <summary>What he SAID of a place (the plot's name, his words for it) and of who is to do the work: content.</summary>
    private static readonly string[] SaidKeys = ["targetPlotName", "placeSaid", "placeWords", "assigneeWords"];

    /// <summary>
    /// spec: plr-d10 register G59 / G66 (D-204; P3, P4) - the STATE of the place of a line (the same bucket and id) or of labour's
    /// mark that the record already holds is the SERVER's: open or decided, answered, its anchor, and the line's plot ids (any
    /// <c>…plotId</c> / <c>…plotIds</c>, at any depth) stay as stored, present or absent, whatever copy the revision was made from
    /// (cut for a narrower seat, made before a move, or by a phone that drops the keys). The one change a revision makes to a mark
    /// is his explicit answer (<c>placeAnswered</c> true on a line stored open); a plot id gives way only when it names a plot
    /// <paramref name="log"/> was moved off (<see cref="KeepPlotKey"/>). What he SAID of a place and of who is content (fix round 2,
    /// R3): a value of his that is not empty replaces the stored one; absent or empty keeps it (a copy cut for a seat lacks it).
    /// A new line, or a mark where none was stored, keeps what it says. Returns <paramref name="incomingJson"/> itself when nothing
    /// differs.
    /// </summary>
    public static string KeepPlaceMarks(string currentJson, string incomingJson, DailyLog log)
    {
        ArgumentNullException.ThrowIfNull(log);
        if (!(NamesAPlace(currentJson) || NamesAPlace(incomingJson))
            || JsonNode.Parse(currentJson) is not JsonObject current
            || JsonNode.Parse(incomingJson) is not JsonObject incoming)
        {
            return incomingJson;
        }

        var changed = false;
        foreach (var bucket in Buckets)
        {
            if (current[bucket] is not JsonArray held || incoming[bucket] is not JsonArray mine)
            {
                continue;
            }

            foreach (var row in mine.OfType<JsonObject>())
            {
                if (TextOf(row["id"]) is { } id
                    && held.OfType<JsonObject>().FirstOrDefault(stored => TextOf(stored["id"]) == id) is { } was)
                {
                    changed |= KeepPlace(was, row);
                    changed |= KeepPlotIds(was, row, log, depth: 0);
                }
            }
        }

        if (current[LabourPlaceKey] is JsonObject heldLabour && incoming[LabourPlaceKey] is JsonObject myLabour)
        {
            changed |= KeepPlace(heldLabour, myLabour);
        }

        return changed ? incoming.ToJsonString(WriteOptions) : incomingJson;
    }

    private static bool NamesAPlace(string documentJson) =>
        documentJson.Contains("place", StringComparison.Ordinal) || documentJson.Contains("targetPlotName", StringComparison.Ordinal)
        || documentJson.Contains("assigneeWords", StringComparison.Ordinal)
        || documentJson.Contains("lotId", StringComparison.OrdinalIgnoreCase);

    private static bool KeepPlace(JsonObject held, JsonObject mine)
    {
        var answers = IsTrue(mine["placeAnswered"])
            && TextOf(held["placeKind"]) is "otherPlace" or "allWord" or "unclear" && !IsTrue(held["placeAnswered"]);
        var changed = false;
        foreach (var key in PlaceStateKeys)
        {
            if (!(answers && key == "placeAnswered"))
            {
                changed |= KeepKey(held, mine, key);
            }
        }

        foreach (var key in SaidKeys)
        {
            if (string.IsNullOrWhiteSpace(TextOf(mine[key])))
            {
                changed |= KeepKey(held, mine, key);
            }
        }

        return changed;
    }

    /// <summary>Every plot id of a stored line and of what is inside it (items matched by id, else by position in a list of the same length).</summary>
    private static bool KeepPlotIds(JsonNode? held, JsonNode? mine, DailyLog log, int depth)
    {
        var changed = false;
        if (depth > 32)
        {
            return false;
        }

        if (held is JsonObject was && mine is JsonObject now)
        {
            foreach (var key in was.Select(p => p.Key).Union(now.Select(p => p.Key), StringComparer.Ordinal).ToList())
            {
                changed |= IsPlotKey(key) ? KeepPlotKey(was, now, key, log) : KeepPlotIds(was[key], now[key], log, depth + 1);
            }
        }
        else if (held is JsonArray before && mine is JsonArray after)
        {
            for (var i = 0; i < after.Count; i++)
            {
                var same = after[i] is JsonObject item && TextOf(item["id"]) is { } id
                    ? before.OfType<JsonObject>().FirstOrDefault(stored => TextOf(stored["id"]) == id)
                    : before.Count == after.Count ? before[i] : null;
                changed |= KeepPlotIds(same, after[i], log, depth + 1);
            }
        }

        return changed;
    }

    /// <summary>
    /// A stored plot key stays as stored unless it names a plot the record has left (<see cref="DailyLog.HasLeftPlot"/>). Then it is
    /// stale: incoming ids that name only plots the record has now take its place, and a list also keeps the stored plots not left.
    /// FARM_GLOBAL or nothing never replaces a stored id.
    /// </summary>
    private static bool KeepPlotKey(JsonObject held, JsonObject mine, string key, DailyLog log)
    {
        var stored = PlotsNamed(held[key]);
        var sent = PlotsNamed(mine[key]);
        if (!stored.Any(log.HasLeftPlot) || sent.Count == 0 || !sent.All(log.NamesPlot))
        {
            return KeepKey(held, mine, key);
        }

        if (held[key] is not JsonArray || mine[key] is not JsonArray)
        {
            return false;
        }

        var merged = new JsonArray(stored.Where(p => !log.HasLeftPlot(p)).Union(sent)
            .Select(p => (JsonNode?)JsonValue.Create(p.ToString("D"))).ToArray());
        if (JsonNode.DeepEquals(merged, mine[key]))
        {
            return false;
        }

        mine[key] = merged;
        return true;
    }

    internal static bool IsPlotKey(string key) =>
        key.EndsWith("plotId", StringComparison.OrdinalIgnoreCase) || key.EndsWith("plotIds", StringComparison.OrdinalIgnoreCase);

    /// <summary>The plots a plot key's value names: one id, or a list of them (anything else, FARM_GLOBAL too, names none).</summary>
    internal static List<Guid> PlotsNamed(JsonNode? value) =>
        (value is JsonArray list ? list.AsEnumerable() : [value])
            .Select(v => Guid.TryParse(TextOf(v), out var id) ? id : Guid.Empty)
            .Where(id => id != Guid.Empty)
            .ToList();

    /// <summary><paramref name="key"/> of <paramref name="mine"/> as <paramref name="held"/> has it: its value, or its absence.</summary>
    private static bool KeepKey(JsonObject held, JsonObject mine, string key)
    {
        if (!held.ContainsKey(key))
        {
            return mine.Remove(key);
        }

        if (mine.ContainsKey(key) && JsonNode.DeepEquals(held[key], mine[key]))
        {
            return false;
        }

        mine[key] = held[key]?.DeepClone();
        return true;
    }

    private static string? TextOf(JsonNode? node) => node is JsonValue value && value.TryGetValue<string>(out var text) ? text : null;

    private static bool IsTrue(JsonNode? node) => node is JsonValue value && value.TryGetValue<bool>(out var yes) && yes;

    /// <summary>Whether a stored document and an incoming one say exactly the same thing.</summary>
    public static bool SameDocument(string storedJson, JsonElement incoming)
    {
        using var stored = JsonDocument.Parse(storedJson);
        return JsonElement.DeepEquals(stored.RootElement, incoming);
    }

    /// <summary>When the phone captured it (<c>capturedAtUtc</c>), if it said and it parses.</summary>
    public static DateTime? CapturedAtUtc(JsonElement content)
    {
        if (content.ValueKind == JsonValueKind.Object
            && content.TryGetProperty("capturedAtUtc", out var captured)
            && captured.ValueKind == JsonValueKind.String
            && DateTimeOffset.TryParse(
                captured.GetString(),
                System.Globalization.CultureInfo.InvariantCulture,
                System.Globalization.DateTimeStyles.AssumeUniversal,
                out var at))
        {
            return at.UtcDateTime;
        }

        return null;
    }

    /// <summary>
    /// Account erasure: the document with every <see cref="WordKeys"/> property removed, at any
    /// depth. Values stay exactly as they were.
    /// </summary>
    public static string StripWords(string documentJson) => StripKeys(documentJson, WordKeys);

    /// <summary>
    /// lane MU-3 — the document with every <see cref="MoneyKeys"/> property removed, at any depth. Every
    /// other value (and his words) stays exactly as it was.
    /// </summary>
    public static string StripMoney(string documentJson) => StripKeys(documentJson, MoneyKeys);

    private static string StripKeys(string documentJson, IReadOnlySet<string> keys)
    {
        var root = JsonNode.Parse(documentJson);
        Strip(root, keys);
        return root?.ToJsonString(WriteOptions) ?? "{}";
    }

    /// <summary>
    /// A revision made by someone who may NOT hear the words (review S1): his phone was sent the
    /// document without them, so their absence from his edit is not a deletion. Every word the
    /// previous version held at a place his edit still has — the root, the same item (matched by
    /// its id), the same nested object — is carried onto his document. Everything he did write
    /// stays exactly as he wrote it, and an item he removed takes its words with it.
    /// </summary>
    public static string CarryWordsForward(string previousDocumentJson, string incomingDocumentJson) =>
        CarryKeysForward(previousDocumentJson, incomingDocumentJson, WordKeys);

    /// <summary>
    /// lane MU-3 — a revision made by someone who may NOT see the farm's money and did not make the
    /// record: his phone was sent the document without its amounts, so their absence from his edit is not
    /// a deletion. Every amount the previous version held at a place his edit still has is carried onto
    /// his document, exactly as <see cref="CarryWordsForward"/> carries the words; an item he removed
    /// takes its amounts with it.
    /// </summary>
    public static string CarryMoneyForward(string previousDocumentJson, string incomingDocumentJson) =>
        CarryKeysForward(previousDocumentJson, incomingDocumentJson, MoneyKeys);

    private static string CarryKeysForward(string previousDocumentJson, string incomingDocumentJson, IReadOnlySet<string> keys)
    {
        var previous = JsonNode.Parse(previousDocumentJson);
        var incoming = JsonNode.Parse(incomingDocumentJson);
        if (incoming is null)
        {
            return incomingDocumentJson;
        }

        Carry(previous, incoming, keys);
        return incoming.ToJsonString(WriteOptions);
    }

    /// <summary>
    /// An OLDER phone's manual save (1.0.15–1.0.17) carries its typed buckets as
    /// <c>manualDraft</c> — the very arrays that phone saved (<c>buildManualDraft</c>). They are
    /// the farmer's own confirmed record, so they are stored as its content, version 1. Returns
    /// <c>null</c> when there is nothing to store, or when the draft does not meet the document's
    /// structure (an item with no string id): then the old path stands alone, exactly as today,
    /// and nothing is refused (doctrine P9).
    /// </summary>
    public static string? FromManualDraft(JsonElement manualDraft)
    {
        if (manualDraft.ValueKind != JsonValueKind.Object)
        {
            return null;
        }

        var document = new JsonObject { ["schema"] = SchemaVersion };
        var carriesSomething = false;

        foreach (var bucket in Buckets)
        {
            if (!manualDraft.TryGetProperty(bucket, out var rows) || rows.ValueKind != JsonValueKind.Array)
            {
                continue;
            }

            if (rows.GetArrayLength() == 0)
            {
                continue;
            }

            document[bucket] = JsonNode.Parse(rows.GetRawText());
            carriesSomething = true;
        }

        if (manualDraft.TryGetProperty("disturbance", out var disturbance)
            && disturbance.ValueKind == JsonValueKind.Object)
        {
            document["disturbance"] = JsonNode.Parse(disturbance.GetRawText());
            carriesSomething = true;
        }

        if (!carriesSomething)
        {
            return null;
        }

        var json = document.ToJsonString(WriteOptions);
        using var parsed = JsonDocument.Parse(json);
        return Validate(parsed.RootElement) is null ? json : null;
    }

    private static void Carry(JsonNode? from, JsonNode? to, IReadOnlySet<string> keys)
    {
        if (from is JsonObject source && to is JsonObject target)
        {
            foreach (var (key, value) in source)
            {
                if (keys.Contains(key))
                {
                    if (value is not null && !target.ContainsKey(key))
                    {
                        target[key] = value.DeepClone();
                    }

                    continue;
                }

                if (target.TryGetPropertyValue(key, out var child))
                {
                    Carry(value, child, keys);
                }
            }

            return;
        }

        if (from is JsonArray sourceItems && to is JsonArray targetItems)
        {
            var sourceById = new Dictionary<string, JsonNode>(StringComparer.Ordinal);
            foreach (var item in sourceItems)
            {
                if (IdOf(item) is { } id)
                {
                    sourceById.TryAdd(id, item!);
                }
            }

            for (var i = 0; i < targetItems.Count; i++)
            {
                var item = targetItems[i];
                // An item is the same item by its id; only an id-less element is matched by place.
                var match = IdOf(item) is { } id
                    ? sourceById.GetValueOrDefault(id)
                    : i < sourceItems.Count && IdOf(sourceItems[i]) is null ? sourceItems[i] : null;
                Carry(match, item, keys);
            }
        }
    }

    private static string? IdOf(JsonNode? node) =>
        node is JsonObject obj
        && obj.TryGetPropertyValue("id", out var id)
        && id is JsonValue value
        && value.TryGetValue<string>(out var text)
            ? text
            : null;

    private static void Strip(JsonNode? node, IReadOnlySet<string> keys)
    {
        switch (node)
        {
            case JsonObject obj:
                foreach (var key in obj.Select(p => p.Key).Where(keys.Contains).ToList())
                {
                    obj.Remove(key);
                }

                foreach (var child in obj.Select(p => p.Value).ToList())
                {
                    Strip(child, keys);
                }

                break;
            case JsonArray array:
                foreach (var child in array)
                {
                    Strip(child, keys);
                }

                break;
        }
    }
}
