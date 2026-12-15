using System.Globalization;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace ShramSafal.Infrastructure.AI;

internal sealed class AiResponseNormalizer
{
    internal static readonly HashSet<string> AllowedDayOutcomes =
    [
        "WORK_RECORDED",
        "DISTURBANCE_RECORDED",
        "NO_WORK_PLANNED",
        "IRRELEVANT_INPUT"
    ];

    private static readonly HashSet<string> AllowedReceiptScopes =
    [
        "PLOT",
        "CROP",
        "FARM",
        "UNKNOWN"
    ];

    // dfes-companion-2026-07-11 — provenance guardrail.
    //
    // LIVE BUG this exists to catch: the model concatenated a real phrase
    // from the transcript with an INVENTED phrase inside a single
    // `sourceText` field, then extracted a whole fabricated operation
    // (pruning) from its own invention. `sourceText` is the provenance
    // field — Prompts/core/systemBase.md says "Keep sourceText as the
    // exact phrase that caused extraction" — but nothing verified that
    // promise. This is a MECHANICAL (non-AI) check: every array below that
    // carries a `sourceText` per outputContract.md gets a boolean
    // `provenanceVerified` stamped on each item. We never delete anything —
    // a strict text match has false negatives (paraphrase, transcription
    // noise), so deleting would silently destroy real farmer work.
    private static readonly string[] ProvenanceCheckedArrayNames =
    [
        "cropActivities",
        "irrigation",
        "labour",
        "inputs",
        "machinery",
        "activityExpenses",
        "observations",
        "plannedTasks"
    ];

    // "A small character threshold" per spec — segments shorter than this
    // (after normalization) are noise (a stray "OK"/"हो") and are ignored
    // rather than being allowed to flag a whole item on their own.
    private const int ProvenanceMinSegmentLength = 4;

    /// <param name="serverTranscript">
    /// PLR lane V-1 — the words the server already holds (the joined speech-to-text transcript, or the typed text).
    /// When given, it IS <c>fullTranscript</c>: the model is no longer asked to repeat the transcript (its answer
    /// must fit the token limit for a 10-minute recording), and the server's own words win over anything the model
    /// wrote there. The provenance check below then reads the real transcript, not the model's copy of it.
    /// Absent (audio sent straight to a multimodal model), the model's own transcription stays.
    /// </param>
    public string NormalizeVoiceJson(
        string rawJson,
        string schemaVersion = "1.0.0",
        string pipelineVersion = "gemini-server-v1",
        string promptVersion = "2026-02-22",
        string? serverTranscript = null,
        bool requireDayOutcome = false)
    {
        // 28 Nov 2026 (CTO scope add) - a broken answer is a failure, never a day. An unparseable or empty answer used to come
        // out of here as an empty WORK_RECORDED day that reported success, and a key repeated with a different value kept the
        // last one, so a talk could lose its labour or its products and still read as saved. Now it throws, the provider turns
        // that into a failed call, and the orchestrator retries once and then hands the transcript to the backup sorter; if
        // that fails too the note is kept for later (the unheard-voice path). A key repeated with the SAME value is harmless
        // and is collapsed. requireDayOutcome (the sorting prompt asks for one) also refuses an answer that names no day
        // outcome and holds no work row and no disturbance: nothing in it could make a "work recorded" day.
        var inspection = AiAnswerInspector.Inspect(rawJson, requireDayOutcome);
        if (!inspection.IsUsable)
        {
            throw new BrokenModelAnswerException(inspection);
        }

        var root = ParseJsonObject(inspection.Text!);
        PromoteLegacyDailyLogShape(root);
        if (!string.IsNullOrWhiteSpace(serverTranscript))
        {
            root["fullTranscript"] = serverTranscript.Trim();
        }

        // WAVE 2.2 (spec: dfes-companion-2026-07-11) — BLANK, NOT "Log processed.".
        //
        // That sentence was the server writing about itself, and it was not decorative:
        // DfesLensExtractor.CoverWhat credits `hasSummary ? 0.5 : 0.0` on WHAT (weight
        // 20). On a silent day the completeness denominator is 55, so the injected
        // sentence was worth 10 * 10 / 55 = 1.82 — the farmer saw 2/10 for a day he said
        // nothing about. It fired ONLY when `hasActivity || hasDisturbance` was false:
        // precisely the day the number should read low. Doctrine P4: never fabricate.
        //
        // The key is BLANKED and NOT deleted. `summary` is required by
        // AgriLogResponseSchema.ts (the `.strict()` there governs unknown keys, not
        // missing ones). Deleting it would not throw — BackendAiClient uses safeParse
        // with a silent fallback — it would quietly route every voice parse onto the
        // legacy normalisation path. An empty string satisfies the bare `z.string()`,
        // and EnsureString assigns unconditionally once past its length guard.
        EnsureString(root, "summary", string.Empty);
        EnsureString(root, "fullTranscript", string.Empty);
        EnsureArray(root, "cropActivities");
        EnsureArray(root, "irrigation");
        EnsureArray(root, "labour");
        EnsureArray(root, "inputs");
        EnsureArray(root, "machinery");
        EnsureArray(root, "activityExpenses");
        EnsureArray(root, "observations");
        EnsureArray(root, "plannedTasks");
        EnsureArray(root, "missingSegments");
        EnsureArray(root, "unclearSegments");
        EnsureArray(root, "questionsForUser");

        if (root["fieldConfidences"] is not JsonObject)
        {
            root["fieldConfidences"] = new JsonObject();
        }

        // Register S6 (audit 29 Nov, finding D10; doctrine P4) - a confidence the model did not state is NOT 0.75. The number used
        // to be invented here and then decided what the phone was told to do with the recording; now an answer that gives none
        // carries none, and the readers (provider, orchestrator, handler) treat "no number" as "no number".
        if (NormalizeConfidence(root["confidence"]) is { } confidence)
        {
            root["confidence"] = confidence;
        }
        else
        {
            root.Remove("confidence");
        }

        // Audit 29 Nov (lane L1.2) - one row contract on every provider: a machine, an expense and a wage arrive under the key names
        // every reader uses (type / hoursUsed, reason / totalAmount, wagePerPerson), whatever the model called them this time.
        // First, so every guard below reads the canonical names.
        RowKeyCanonicalGuard.Apply(root);

        // Round 12 (the 1,549-log test) - a dose said per pump or per tank is never stored as a dose per litre.
        DoseBasisGuard.Apply(root);

        // PLR F22/F23 (lane AI-1) — a crowd word is never a worker name, and a 0 is never a count; the
        // spray's tank water is never a second, irrigation, entry. Deterministic, after the model, on
        // every provider. Before provenance so a moved "nobody came" note is checked like any other.
        LabourRowGuard.Apply(root);

        // R14 A1a (doctrine P7 / P4) - a total he said and the groups he named "of them" are one row with parts, never a
        // total plus its groups added again; only his tie word puts a group inside a total, never a sum.
        LabourPartsGuard.Apply(root);
        SprayCarrierWaterGuard.Apply(root);

        // PLR lane AI-PARSE-FIX — three TAGS, never a rewrite and never a delete (a mechanical check must not destroy what the
        // model extracted): a future task is not work done; a stray number before a known fertilizer grade and a bare "board"
        // beside a spray word each get a "did you mean" tag that keeps the model's name and his words as they were.
        FutureTenseActivityGuard.Apply(root);
        StrayLeadingGradeNumberGuard.Apply(root);
        BordeauxBoardGuard.Apply(root);

        // R14 A2 (ruling 8 option a; doctrine P4) - a crop-work title one letter from a known farm job ("नाती लावणे" for "माती
        // लावणे") is not stored as work: it becomes a question carrying the whole row. After the labour parts exist, so a part
        // naming that job loses it too.
        FarmOperationGuard.Apply(root);

        // spec: voice-flow-v2-2026-11-23 - false facts off the farmer's screen: a method/activity he did not say is removed, a task
        // is shown once, display text follows the transcript's script, and a grade's raw digits never reach the summary.
        UnsaidDetailGuard.Apply(root);
        DuplicateTaskGuard.Apply(root);
        DevanagariDisplayScriptGuard.Apply(root);
        SummaryGradeArtefactGuard.Apply(root);

        // Audit 29 Nov (lanes L1.4, L1.5) - no number he did not say (a wage said per person stays per person, a multiplied
        // amount is removed, tank size and tank count stay apart), and work he said was done is never a reminder to do it.
        SaidAmountGuard.Apply(root);

        // 15 Dec 2026 (R14 founder check, "1000 रुपये ट्रॅक्टरला गेले is use of machinery") - money he spent on a machine today
        // means the machine worked today: the machine row is added from his words, with no amount on it (the money stays once).
        MachineFromExpenseGuard.Apply(root);

        // R14 A3 (doctrine P4) - one amount said once is one money line: never on a machine's rent or fuel AND as an expense.
        // After SaidAmountGuard, so only amounts he said are compared.
        MachineCostOnceGuard.Apply(root);

        // Round 12 - buying, a delivery, a bill or advice is not an application: such a row is kept as what he said, not as
        // a product put on the crop. Before the planned-task guard, which reads the observations.
        BoughtNotAppliedGuard.Apply(root);
        DoneWorkPlannedTaskGuard.Apply(root);

        // Audit 29 Nov round 9 - what he saw is kept with his own doubt in it ("... असं वाटतंय" is not "... आहे").
        ObservationHedgeGuard.Apply(root);

        // Register S6 (finding D10; doctrine P4) - a day outcome the model did not state, or stated as a word that is not one of the
        // four, stays ABSENT. It used to be filled with "WORK_RECORDED", which says work was done on a day nobody said that of.
        // Only evidence moves it: a disturbance with no work (below) or work quoted in his own words under an "irrelevant" call.
        string? dayOutcome = NormalizeDayOutcome(ReadNullableString(root["dayOutcome"]));
        if (!HasAnyWork(root) && root["disturbance"] is JsonObject)
        {
            dayOutcome = "DISTURBANCE_RECORDED";
        }
        else if (dayOutcome == "DISTURBANCE_RECORDED" && root["disturbance"] is not JsonObject && !SaysSomethingDidNotHappen(root))
        {
            // Audit 29 Nov round 9 (live O01, O02, O03, O05 ...) - "पानांवर भुरीचे डाग दिसले" came back as DISTURBANCE_RECORDED with no
            // disturbance at all: seeing a disease, a pest, damage or rain is an observation, and calling the day "work blocked"
            // says something he never said. A disturbance stands only when the answer carries the disturbance itself, or his
            // own words say WORK did not happen or PEOPLE did not come ("पाणी देता आले नाही", "कोणी आलं नाही"); a "not" on what he
            // saw ("रोग दिसला नाही") does not count (round 10). Otherwise the neutral label, and the rows speak for the day.
            // Register S6 (finding D10) leaves THIS replacement of a STATED, unsupported call alone: it is the AI lane's rule, pinned
            // by the round 9, 10 and 11 tests, and it is listed as an open question in the S6 report (a "drop it" would change 18 of
            // their tests). What S6 stops is the filling-in of a day outcome nobody stated (above and below).
            dayOutcome = "WORK_RECORDED";
        }
        else if (dayOutcome == "IRRELEVANT_INPUT" && HasWorkInHisOwnWords(root))
        {
            // Audit 29 Nov (lane L1.6, finding C3) - an answer that holds work rows is work, whatever it was called: a
            // recording about another crop of the farm used to be ordered "irrelevant" and the phone then showed "nothing
            // understood". The rows are kept and the day says so. Only for a row whose own words are in the transcript (review
            // round 1, M3): a row with no words, or with words he did not say, proves nothing and the day stays as it was called.
            dayOutcome = "WORK_RECORDED";
        }

        if (dayOutcome is null)
        {
            root.Remove("dayOutcome");
        }
        else
        {
            root["dayOutcome"] = dayOutcome;
        }

        // Audit 29 Nov round 4 (live R12) - "ॲपमध्ये खर्च कसा टाकायचा?" came back as IRRELEVANT_INPUT carrying a planned task
        // ("... याबद्दल मार्गदर्शन"), which would have become a reminder. The prompt says an irrelevant answer keeps every
        // operational array empty; here that is enforced. An answer that holds work in his own words was flipped to
        // WORK_RECORDED just above and keeps its rows; what is still irrelevant here carries none, in any bucket.
        if (dayOutcome == "IRRELEVANT_INPUT")
        {
            foreach (var bucket in RowBucketNames)
            {
                if (root[bucket] is JsonArray { Count: > 0 })
                {
                    root[bucket] = new JsonArray();
                }
            }
        }

        ApplyProvenanceVerification(root);

        // spec: plr-d10-schedule-mechanism-pilot-2026-11-22 - a spoken plan keeps the place, the person and the headcount only
        // when he said them. After every step that moves or drops a planned task, and before the ID-number mask below.
        PlanHeardGuard.Apply(root);

        // R14 A1a-fix-2 (merge-gate ruling) - every unclear item's reason is one the phone's closed list accepts: a model's own word
        // ("ambiguous_quantity_or_unit") becomes "unknown" and is kept beside it as reasonSaid. After every step that adds an item.
        UnclearReasonGuard.Apply(root);

        // Round 12 (decision D-55) - a spoken Aadhaar, phone or account number is hidden in every row text and in the
        // summary. Last, so each row keeps the verdict it earned against the words he really said.
        SpokenIdNumberGuard.Apply(root);

        root["_meta"] = new JsonObject
        {
            ["schemaVersion"] = schemaVersion,
            ["pipelineVersion"] = pipelineVersion,
            ["promptVersion"] = promptVersion
        };

        return root.ToJsonString();
    }

    public string NormalizeGenericJson(string rawJson)
    {
        var root = ParseJsonObject(rawJson);

        if (LooksLikeReceipt(root))
        {
            NormalizeReceipt(root);
        }
        else if (LooksLikePatti(root))
        {
            NormalizePatti(root);
        }

        return root.ToJsonString();
    }

    private static bool LooksLikeReceipt(JsonObject root)
    {
        return root.ContainsKey("lineItems")
               || root.ContainsKey("vendorName")
               || root.ContainsKey("grandTotal")
               || root.ContainsKey("suggestedScope");
    }

    private static bool LooksLikePatti(JsonObject root)
    {
        return root.ContainsKey("pattiNumber")
               || root.ContainsKey("deductions")
               || root.ContainsKey("netAmount");
    }

    private static void NormalizeReceipt(JsonObject root)
    {
        var sourceItems = root["lineItems"] as JsonArray ?? root["items"] as JsonArray ?? [];
        var normalizedItems = new JsonArray();

        decimal subtotal = 0m;
        foreach (var sourceItem in sourceItems)
        {
            var item = sourceItem as JsonObject ?? new JsonObject();
            var quantity = ReadDecimal(item["quantity"]);
            var unitPrice = ReadDecimal(item["unitPrice"]);
            var totalAmount = ReadDecimal(item["totalAmount"]);

            if (!totalAmount.HasValue && quantity.HasValue && unitPrice.HasValue)
            {
                totalAmount = decimal.Round(quantity.Value * unitPrice.Value, 2, MidpointRounding.AwayFromZero);
            }

            var safeTotal = decimal.Round(totalAmount ?? 0m, 2, MidpointRounding.AwayFromZero);
            subtotal += safeTotal;

            normalizedItems.Add(new JsonObject
            {
                ["name"] = ReadString(item["name"], "Unknown item"),
                ["quantity"] = quantity,
                ["unit"] = ReadString(item["unit"], string.Empty),
                ["unitPrice"] = unitPrice,
                ["totalAmount"] = safeTotal,
                ["suggestedCategory"] = NormalizeCategory(ReadString(item["suggestedCategory"], "MISC")),
                ["confidence"] = NormalizeConfidencePercent(item["confidence"])
            });
        }

        var discount = ReadDecimal(root["discount"]) ?? 0m;
        var tax = ReadDecimal(root["tax"]) ?? 0m;
        var grandTotal = ReadDecimal(root["grandTotal"])
                         ?? decimal.Round(subtotal - discount + tax, 2, MidpointRounding.AwayFromZero);
        var rawTextExtracted = ReadNullableString(root["rawTextExtracted"]);

        EnsureArray(root, "warnings");
        ApplyReceiptAmountCorrections(root, normalizedItems, rawTextExtracted, discount, tax, ref subtotal, ref grandTotal);

        var suggestedScope = ReadString(root["suggestedScope"], "UNKNOWN").ToUpperInvariant();
        if (!AllowedReceiptScopes.Contains(suggestedScope))
        {
            suggestedScope = "UNKNOWN";
        }

        root["success"] = root["success"]?.GetValue<bool?>() ?? true;
        root["confidence"] = NormalizeConfidencePercent(root["confidence"]);
        root["vendorName"] = ReadNullableString(root["vendorName"]);
        root["vendorPhone"] = ReadNullableString(root["vendorPhone"]);
        root["date"] = ReadString(root["date"], DateOnly.FromDateTime(DateTime.UtcNow).ToString("yyyy-MM-dd", CultureInfo.InvariantCulture));
        root["lineItems"] = normalizedItems;
        root["subtotal"] = decimal.Round(subtotal, 2, MidpointRounding.AwayFromZero);
        root["discount"] = decimal.Round(discount, 2, MidpointRounding.AwayFromZero);
        root["tax"] = decimal.Round(tax, 2, MidpointRounding.AwayFromZero);
        root["grandTotal"] = decimal.Round(grandTotal, 2, MidpointRounding.AwayFromZero);
        root["suggestedScope"] = suggestedScope;
        root["suggestedCropName"] = ReadNullableString(root["suggestedCropName"]);
        root["rawTextExtracted"] = rawTextExtracted;
    }

    private static void NormalizePatti(JsonObject root)
    {
        var sourceItems = root["items"] as JsonArray ?? [];
        var normalizedItems = new JsonArray();
        decimal grossTotal = 0m;

        foreach (var sourceItem in sourceItems)
        {
            var item = sourceItem as JsonObject ?? new JsonObject();
            var quantity = ReadDecimal(item["quantity"]);
            var rate = ReadDecimal(item["rate"]);
            var amount = ReadDecimal(item["amount"]);
            if (!amount.HasValue && quantity.HasValue && rate.HasValue)
            {
                amount = decimal.Round(quantity.Value * rate.Value, 2, MidpointRounding.AwayFromZero);
            }

            var safeAmount = decimal.Round(amount ?? 0m, 2, MidpointRounding.AwayFromZero);
            grossTotal += safeAmount;

            normalizedItems.Add(new JsonObject
            {
                ["gradeRaw"] = ReadString(item["gradeRaw"], "Unknown"),
                ["quantity"] = quantity,
                ["unit"] = ReadString(item["unit"], "Kg"),
                ["rate"] = rate,
                ["amount"] = safeAmount
            });
        }

        var deductions = root["deductions"] as JsonObject ?? new JsonObject();
        var commission = ReadDecimal(deductions["commission"]) ?? 0m;
        var transport = ReadDecimal(deductions["transport"]) ?? 0m;
        var other = ReadDecimal(deductions["other"]) ?? 0m;
        var totalDeductions = commission + transport + other;

        var netAmount = ReadDecimal(root["netAmount"])
                        ?? decimal.Round(grossTotal - totalDeductions, 2, MidpointRounding.AwayFromZero);

        root["date"] = ReadNullableString(root["date"]);
        root["pattiNumber"] = ReadNullableString(root["pattiNumber"]);
        root["buyerName"] = ReadNullableString(root["buyerName"]);
        root["items"] = normalizedItems;
        root["deductions"] = new JsonObject
        {
            ["commission"] = decimal.Round(commission, 2, MidpointRounding.AwayFromZero),
            ["transport"] = decimal.Round(transport, 2, MidpointRounding.AwayFromZero),
            ["other"] = decimal.Round(other, 2, MidpointRounding.AwayFromZero)
        };
        root["grossTotal"] = decimal.Round(ReadDecimal(root["grossTotal"]) ?? grossTotal, 2, MidpointRounding.AwayFromZero);
        root["netAmount"] = decimal.Round(netAmount, 2, MidpointRounding.AwayFromZero);
    }

    private static void PromoteLegacyDailyLogShape(JsonObject root)
    {
        if (root["dailyLog"] is not JsonObject dailyLog)
        {
            return;
        }

        if (root["cropActivities"] is null && dailyLog["cropActivities"] is JsonNode cropActivities)
        {
            root["cropActivities"] = EnsureArrayNode(cropActivities);
        }

        if (root["irrigation"] is null && dailyLog["irrigation"] is JsonNode irrigation)
        {
            root["irrigation"] = EnsureArrayNode(irrigation);
        }

        if (root["labour"] is null && dailyLog["labour"] is JsonNode labour)
        {
            root["labour"] = EnsureArrayNode(labour);
        }

        if (root["inputs"] is null && dailyLog["inputs"] is JsonNode inputs)
        {
            if (inputs is JsonObject inputObject && inputObject["items"] is JsonNode items)
            {
                root["inputs"] = EnsureArrayNode(items);
            }
            else
            {
                root["inputs"] = EnsureArrayNode(inputs);
            }
        }

        if (root["machinery"] is null && dailyLog["machinery"] is JsonNode machinery)
        {
            root["machinery"] = EnsureArrayNode(machinery);
        }
    }

    private static JsonNode EnsureArrayNode(JsonNode node)
    {
        return node switch
        {
            JsonArray array => array,
            null => new JsonArray(),
            _ => new JsonArray(node)
        };
    }

    private static bool HasAnyWork(JsonObject root)
    {
        // A future task (tagged plannedOnly) is not work done: a day with nothing but one is not a work day.
        return HasAnyDoneCropActivity(root)
               || HasAnyArrayItems(root, "irrigation")
               || HasAnyArrayItems(root, "labour")
               || HasAnyArrayItems(root, "inputs")
               || HasAnyArrayItems(root, "machinery")
               || HasAnyArrayItems(root, "activityExpenses");
    }

    private static readonly string[] RowBucketNames =
    [
        "cropActivities", "irrigation", "labour", "inputs", "machinery", "activityExpenses", "observations", "plannedTasks",
    ];

    private static readonly string[] WorkBucketNames = ["cropActivities", "irrigation", "labour", "inputs", "machinery", "activityExpenses"];

    /// <summary>
    /// Do his own words say that work did not happen, or that people did not come ("पाणी देता आले नाही", "मजूर आले नाहीत")? Not
    /// any "not": "आज कुठेही रोग दिसला नाही" is good news he saw, and a day he never called blocked (round 10).
    /// </summary>
    private static bool SaysSomethingDidNotHappen(JsonObject root) =>
        FutureTenseActivityGuard.SaysWorkDidNotHappen(ReadNullableString(root["fullTranscript"]) ?? string.Empty);

    /// <summary>
    /// Is there a work row - or an observation - that quotes him, with the quote really in the transcript? An observation is
    /// real content (round 9): what he saw, or did not see, keeps the answer exactly as a work row does. It is read by its
    /// <c>sourceText</c>, else its <c>textRaw</c>.
    /// </summary>
    private static bool HasWorkInHisOwnWords(JsonObject root)
    {
        var transcript = ReadNullableString(root["fullTranscript"]);
        if (string.IsNullOrWhiteSpace(transcript))
        {
            return false;
        }

        var normalizedTranscript = NormalizeProvenanceText(transcript);
        bool Quoted(JsonNode? words) =>
            !string.IsNullOrWhiteSpace(ReadNullableString(words))
            && NormalizeProvenanceText(ReadNullableString(words)!).Length >= ProvenanceMinSegmentLength
            && IsSourceTextVerified(words, normalizedTranscript);

        return WorkBucketNames
                   .SelectMany(name => root[name] is JsonArray rows ? rows.OfType<JsonObject>() : [])
                   .Any(row => Quoted(row["sourceText"]))
               || root["observations"] is JsonArray notes
               && notes.OfType<JsonObject>().Any(note => Quoted(note["sourceText"]) || Quoted(note["textRaw"]));
    }

    private static bool HasAnyArrayItems(JsonObject root, string propertyName)
    {
        return root[propertyName] is JsonArray array && array.Count > 0;
    }

    private static bool HasAnyDoneCropActivity(JsonObject root)
    {
        return root["cropActivities"] is JsonArray array
               && array.Any(node => !(node is JsonObject item
                                      && item[ShramSafal.Application.UseCases.Logs.Content.PlannedOnlyMarker.Key] is JsonValue marker
                                      && marker.TryGetValue<bool>(out var plannedOnly)
                                      && plannedOnly));
    }

    /// <summary>
    /// Mechanically verifies that every extracted item's <c>sourceText</c> is
    /// genuinely present in the parse's <c>fullTranscript</c>, and stamps a
    /// boolean <c>provenanceVerified</c> flag on the item. Never deletes or
    /// otherwise mutates the item — only adds the flag — so a false negative
    /// (paraphrase, transcription variance) never destroys real farmer work;
    /// it only surfaces a signal for downstream/UI to act on.
    /// </summary>
    private static void ApplyProvenanceVerification(JsonObject root)
    {
        var transcript = ReadNullableString(root["fullTranscript"]);
        var hasTranscript = !string.IsNullOrWhiteSpace(transcript);

        // No transcript ⇒ nothing is verifiable. This is exactly the
        // failure mode (STT provider down, model goes audio→structure
        // directly) under which the live fabrication happened — trust
        // nothing rather than trusting the model's unverifiable claims.
        var normalizedTranscript = hasTranscript
            ? NormalizeProvenanceText(transcript!)
            : string.Empty;

        foreach (var arrayName in ProvenanceCheckedArrayNames)
        {
            if (root[arrayName] is not JsonArray array)
            {
                continue;
            }

            foreach (var node in array)
            {
                if (node is not JsonObject item)
                {
                    continue;
                }

                item["provenanceVerified"] = hasTranscript &&
                    IsSourceTextVerified(item["sourceText"], normalizedTranscript);
            }
        }
    }

    private static bool IsSourceTextVerified(JsonNode? sourceTextNode, string normalizedTranscript)
    {
        var sourceText = ReadNullableString(sourceTextNode);
        if (string.IsNullOrWhiteSpace(sourceText))
        {
            // No sourceText ⇒ no provenance claim was made on this item —
            // there is nothing to falsify, so it is not flagged. (Chosen
            // behaviour, documented: absence of sourceText is not treated
            // the same as a failed verification — that would flood the UI
            // with false "unverified" flags on items that never claimed a
            // verbatim quote, or on legacy parses that predate this field.)
            return true;
        }

        var meaningfulSegments = SplitProvenanceSegments(sourceText)
            .Select(NormalizeProvenanceText)
            .Where(segment => segment.Length >= ProvenanceMinSegmentLength)
            .ToList();

        if (meaningfulSegments.Count == 0)
        {
            // Every segment was noise/too short to meaningfully check
            // (e.g. a single short word) — nothing checkable, don't flag.
            return true;
        }

        // Segment-wise AND: every non-trivial segment must independently
        // appear in the transcript. This is what catches a real phrase
        // concatenated with an invented one — the invented segment fails
        // even though the real segment (if verbatim) would pass.
        return meaningfulSegments.All(segment =>
            normalizedTranscript.Contains(segment, StringComparison.Ordinal));
    }

    private static IEnumerable<string> SplitProvenanceSegments(string sourceText)
    {
        return System.Text.RegularExpressions.Regex
            .Split(sourceText, @"[।.!?\n]+")
            .Where(segment => !string.IsNullOrWhiteSpace(segment));
    }

    /// <summary>
    /// Tolerant normalization ONLY: trim, collapse internal whitespace,
    /// strip punctuation (including danda ।/॥), case-fold Latin text.
    /// Deliberately does NOT transliterate or fuzzy/semantically match
    /// Devanagari against Latin transcription variants (e.g. "thrill" vs
    /// "इथरेल") — that would re-introduce the guessing this check exists
    /// to remove. Comparison happens purely on these normalized forms.
    /// </summary>
    private static string NormalizeProvenanceText(string value)
    {
        if (string.IsNullOrWhiteSpace(value))
        {
            return string.Empty;
        }

        // Keep letters, digits (any script), and whitespace only — this
        // strips ASCII punctuation and Devanagari danda/double-danda
        // (।/॥, Unicode category Po) alike without special-casing them.
        var lettersAndDigitsOnly = System.Text.RegularExpressions.Regex.Replace(
            value,
            @"[^\p{L}\p{Nd}\s]",
            " ");

        var collapsedWhitespace = System.Text.RegularExpressions.Regex.Replace(
            lettersAndDigitsOnly,
            @"\s+",
            " ").Trim();

        return collapsedWhitespace.ToLowerInvariant();
    }

    /// <summary>The stated day outcome in canonical form, or <c>null</c> when none was stated or the word is not one of the four (never a default).</summary>
    private static string? NormalizeDayOutcome(string? dayOutcome)
    {
        if (string.IsNullOrWhiteSpace(dayOutcome))
        {
            return null;
        }

        var normalized = dayOutcome.Trim().ToUpperInvariant();
        return AllowedDayOutcomes.Contains(normalized)
            ? normalized
            : null;
    }

    /// <summary>The stated confidence as a 0..1 number, or <c>null</c> when the model gave none (never a default).</summary>
    private static decimal? NormalizeConfidence(JsonNode? value)
    {
        if (ReadDecimal(value) is not { } numeric)
        {
            return null;
        }

        if (numeric > 1m)
        {
            numeric /= 100m;
        }

        return Math.Clamp(decimal.Round(numeric, 4, MidpointRounding.AwayFromZero), 0m, 1m);
    }

    private static decimal NormalizeConfidencePercent(JsonNode? value)
    {
        var numeric = ReadDecimal(value) ?? 85m;
        if (numeric <= 1m)
        {
            numeric *= 100m;
        }

        return Math.Clamp(decimal.Round(numeric, 2, MidpointRounding.AwayFromZero), 0m, 100m);
    }

    private static void ApplyReceiptAmountCorrections(
        JsonObject root,
        JsonArray normalizedItems,
        string? rawTextExtracted,
        decimal discount,
        decimal tax,
        ref decimal subtotal,
        ref decimal grandTotal)
    {
        var suspiciousSignals = 0;

        foreach (var itemNode in normalizedItems.OfType<JsonObject>())
        {
            var itemTotal = ReadDecimal(itemNode["totalAmount"]);
            if (!IsLikelyTrailingDigitSmear(itemTotal))
            {
                continue;
            }

            itemNode["totalAmount"] = CorrectTrailingDigitSmear(itemTotal!.Value);
            suspiciousSignals++;

            var unitPrice = ReadDecimal(itemNode["unitPrice"]);
            if (IsLikelyTrailingDigitSmear(unitPrice))
            {
                itemNode["unitPrice"] = CorrectTrailingDigitSmear(unitPrice!.Value);
            }
        }

        var correctedSubtotal = normalizedItems.OfType<JsonObject>()
            .Select(item => ReadDecimal(item["totalAmount"]) ?? 0m)
            .Sum();

        var suspiciousGrandTotal = IsLikelyTrailingDigitSmear(grandTotal);
        var correctedGrandTotal = suspiciousGrandTotal
            ? CorrectTrailingDigitSmear(grandTotal)
            : grandTotal;

        if (suspiciousGrandTotal)
        {
            suspiciousSignals++;
        }

        if (suspiciousSignals == 0 || correctedSubtotal <= 0m)
        {
            return;
        }

        var previousBalanceHint = TryReadPreviousBalance(rawTextExtracted);
        var deltaAfterCorrection = correctedGrandTotal - correctedSubtotal;

        var shouldApply =
            previousBalanceHint.HasValue && Math.Abs(deltaAfterCorrection - previousBalanceHint.Value) <= 2m ||
            suspiciousGrandTotal && deltaAfterCorrection >= 0m && deltaAfterCorrection <= 5000m ||
            suspiciousGrandTotal && correctedSubtotal < subtotal / 5m;

        if (!shouldApply)
        {
            return;
        }

        subtotal = decimal.Round(correctedSubtotal, 2, MidpointRounding.AwayFromZero);
        grandTotal = suspiciousGrandTotal
            ? decimal.Round(correctedGrandTotal, 2, MidpointRounding.AwayFromZero)
            : decimal.Round(subtotal - discount + tax, 2, MidpointRounding.AwayFromZero);

        if (root["warnings"] is JsonArray warnings)
        {
            warnings.Add("Applied arithmetic correction to probable OCR digit-smear in handwritten amounts.");
        }
    }

    private static bool IsLikelyTrailingDigitSmear(decimal? amount)
    {
        return amount.HasValue &&
               amount.Value >= 100000m &&
               decimal.Truncate(amount.Value) == amount.Value &&
               amount.Value % 10m == 1m;
    }

    private static decimal CorrectTrailingDigitSmear(decimal amount)
    {
        return decimal.Floor(amount / 10m);
    }

    private static decimal? TryReadPreviousBalance(string? rawTextExtracted)
    {
        if (string.IsNullOrWhiteSpace(rawTextExtracted))
        {
            return null;
        }

        var patterns = new[]
        {
            @"(?:मागील|बाकी|उधार|previous\s*balance|balance)[^\d]{0,8}(?<amount>\d[\d,]*)",
            @"(?<amount>\d[\d,]*)[^\S\r\n]*(?:मागील|बाकी|previous\s*balance|balance)"
        };

        foreach (var pattern in patterns)
        {
            var match = System.Text.RegularExpressions.Regex.Match(
                rawTextExtracted,
                pattern,
                System.Text.RegularExpressions.RegexOptions.IgnoreCase);

            if (!match.Success)
            {
                continue;
            }

            var amountText = match.Groups["amount"].Value.Replace(",", string.Empty, StringComparison.Ordinal);
            if (decimal.TryParse(amountText, NumberStyles.Integer, CultureInfo.InvariantCulture, out var amount))
            {
                return amount;
            }
        }

        return null;
    }

    private static string NormalizeCategory(string category)
    {
        if (string.IsNullOrWhiteSpace(category))
        {
            return "MISC";
        }

        var normalized = category.Trim().ToUpperInvariant();
        return normalized switch
        {
            "FERTILIZER" or
            "PESTICIDE" or
            "FUNGICIDE" or
            "SEEDS_PLANTS" or
            "IRRIGATION" or
            "LABOUR" or
            "MACHINERY_RENTAL" or
            "FUEL" or
            "TRANSPORT" or
            "PACKAGING" or
            "ELECTRICITY" or
            "EQUIPMENT_REPAIR" or
            "MISC" => normalized,
            _ => "MISC"
        };
    }

    private static JsonObject ParseJsonObject(string rawJson)
    {
        if (string.IsNullOrWhiteSpace(rawJson))
        {
            return new JsonObject();
        }

        try
        {
            var parsed = JsonNode.Parse(rawJson)?.AsObject() ?? new JsonObject();

            // JsonNode.Parse defers building each JsonObject's backing dictionary
            // until first access (indexer/enumeration) — it does NOT eagerly
            // validate for duplicate property names at parse time. That means a
            // duplicate key nested somewhere the normalizer never happens to
            // touch would otherwise serialize/escape untouched, while a
            // duplicate key the normalizer DOES touch would throw ArgumentException
            // far away from this method (or even outside it, in caller code) — too
            // late for us to safely intervene. So force full materialization of the
            // whole tree right here, inside this try block, so any duplicate-key
            // ArgumentException — at any depth — surfaces here and is handled below.
            EnsureFullyMaterialized(parsed);
            return parsed;
        }
        catch (JsonException)
        {
            return new JsonObject();
        }
        catch (ArgumentException)
        {
            // LLMs (e.g. the Sarvam sarvam-30b model, observed live: repeated
            // "plannedTasks" key) routinely emit JSON objects with duplicate
            // property names. JsonNode/JsonObject throws ArgumentException in
            // that case ("An item with the same key has already been added"),
            // not JsonException, so it isn't caught above and would otherwise
            // escape as a hard provider failure. Re-parse tolerantly via
            // JsonDocument (which permits duplicate keys) and rebuild an
            // equivalent JsonObject, applying last-one-wins for duplicated
            // keys, recursively — a duplicate can be nested inside a child
            // object or inside an object within an array — instead of
            // silently discarding the farmer's parsed log as an empty object.
            try
            {
                using var document = JsonDocument.Parse(rawJson);
                return BuildJsonObjectFromElement(document.RootElement);
            }
            catch (Exception)
            {
                return new JsonObject();
            }
        }
    }

    private static void EnsureFullyMaterialized(JsonNode? node)
    {
        switch (node)
        {
            case JsonObject jsonObject:
                // Enumerating a JsonObject forces it to build its backing
                // dictionary, which is where a duplicate-key ArgumentException
                // actually gets thrown.
                foreach (var property in jsonObject)
                {
                    EnsureFullyMaterialized(property.Value);
                }

                break;
            case JsonArray jsonArray:
                foreach (var item in jsonArray)
                {
                    EnsureFullyMaterialized(item);
                }

                break;
        }
    }

    private static JsonObject BuildJsonObjectFromElement(JsonElement element)
    {
        var result = new JsonObject();
        foreach (var property in element.EnumerateObject())
        {
            // JsonObject's indexer overwrites any existing value for the same
            // key, so iterating properties in document order and assigning
            // via the indexer naturally implements last-one-wins.
            result[property.Name] = ConvertElementToNode(property.Value);
        }

        return result;
    }

    private static JsonArray BuildJsonArrayFromElement(JsonElement element)
    {
        var result = new JsonArray();
        foreach (var item in element.EnumerateArray())
        {
            result.Add(ConvertElementToNode(item));
        }

        return result;
    }

    private static JsonNode? ConvertElementToNode(JsonElement element)
    {
        return element.ValueKind switch
        {
            JsonValueKind.Object => BuildJsonObjectFromElement(element),
            JsonValueKind.Array => BuildJsonArrayFromElement(element),
            JsonValueKind.Null or JsonValueKind.Undefined => null,
            _ => JsonValue.Create(element.Clone())
        };
    }

    private static void EnsureString(JsonObject root, string propertyName, string fallbackValue)
    {
        if (ReadNullableString(root[propertyName]) is { Length: > 0 })
        {
            return;
        }

        root[propertyName] = fallbackValue;
    }

    private static void EnsureArray(JsonObject root, string propertyName)
    {
        if (root[propertyName] is JsonArray)
        {
            return;
        }

        root[propertyName] = new JsonArray();
    }

    private static string ReadString(JsonNode? value, string fallback)
    {
        return ReadNullableString(value) ?? fallback;
    }

    private static string? ReadNullableString(JsonNode? value)
    {
        if (value is null)
        {
            return null;
        }

        return value.GetValueKind() switch
        {
            JsonValueKind.String => value.GetValue<string?>(),
            JsonValueKind.Number => value.GetValue<decimal>().ToString(CultureInfo.InvariantCulture),
            JsonValueKind.True => "true",
            JsonValueKind.False => "false",
            _ => null
        };
    }

    private static decimal? ReadDecimal(JsonNode? value)
    {
        if (value is null)
        {
            return null;
        }

        if (value.GetValueKind() == JsonValueKind.Number)
        {
            return value.GetValue<decimal>();
        }

        if (value.GetValueKind() != JsonValueKind.String)
        {
            return null;
        }

        var raw = value.GetValue<string>()?.Trim();
        return decimal.TryParse(raw, NumberStyles.Float, CultureInfo.InvariantCulture, out var parsed)
            ? parsed
            : null;
    }
}
