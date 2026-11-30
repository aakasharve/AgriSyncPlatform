using System.Text.Json;
using System.Text.RegularExpressions;
using ShramSafal.Application.Ports;

namespace ShramSafal.Infrastructure.AI.Fis;

// spec: farmer-experiments-fis-2026-11-30 (FIS build plan rev 2, Task A2; Review Focus 2 and 5; doctrine P4 no fabricated numbers, P7 attribution
// never changes reported quantity)

/// <summary>
/// The server's normaliser of every प्रयोग साथी answer. No response schema is sent to the model, so this is where the contract shapes
/// (<c>fis-api.zod.ts</c>) and the hard rules are enforced: at most 7 questions with no known-context question, a match only to a running experiment of
/// the plot, no banned line in any text field, and no number that nobody said. Pure: the same input always gives the same output.
/// </summary>
internal sealed partial class FisNormaliser(FisQuestionBank bank) : IFisReadingGuard
{
    public const int MaxQuestions = 7;

    private const RegexOptions Opts = RegexOptions.CultureInvariant;

    // ---- parsing ---------------------------------------------------------------------------------------------------------------------------------

    /// <summary>The model's JSON object (a ```json fence or text around it is ignored), or null.</summary>
    public static JsonElement? ParseObject(string? text)
    {
        if (string.IsNullOrWhiteSpace(text))
        {
            return null;
        }

        var start = text.IndexOf('{');
        var end = text.LastIndexOf('}');
        if (start < 0 || end <= start)
        {
            return null;
        }

        try
        {
            using var document = JsonDocument.Parse(text[start..(end + 1)]);
            return document.RootElement.ValueKind == JsonValueKind.Object ? document.RootElement.Clone() : null;
        }
        catch (JsonException)
        {
            return null;
        }
    }

    // ---- questions -------------------------------------------------------------------------------------------------------------------------------

    /// <summary>
    /// The model's questions, cleaned: a question about a fact KNOWN CONTEXT already holds is dropped, as are a banned or malformed question, a
    /// repeated key and a fill naming a question that is not kept; understanding comes before evaluation; at most <see cref="MaxQuestions"/>. When
    /// nothing usable is left, the fixed bank of <paramref name="type"/> is used.
    /// </summary>
    public (IReadOnlyList<FisQuestion> Questions, bool UsedBank) CleanQuestions(JsonElement? raw, IReadOnlyList<string> known, string? type)
    {
        var knownTopics = KnownTopics(known);
        var picked = new List<FisQuestion>();
        var keys = new HashSet<string>(StringComparer.Ordinal);
        if (raw is { ValueKind: JsonValueKind.Array } array)
        {
            foreach (var item in array.EnumerateArray())
            {
                if (ReadQuestion(item) is not { } q || !keys.Add(q.Key))
                {
                    continue;
                }

                if (AsksKnown(q.Text, knownTopics))
                {
                    keys.Remove(q.Key);
                    continue;
                }

                picked.Add(q);
            }
        }

        var ordered = picked.Where(q => q.Group == "understanding").Concat(picked.Where(q => q.Group == "evaluation")).Take(MaxQuestions).ToList();
        var keptKeys = ordered.Select(q => q.Key).ToHashSet(StringComparer.Ordinal);
        var cleaned = ordered.Select(q => q with { Fills = q.Fills.Where(f => keptKeys.Contains(f.Key) && f.Key != q.Key).ToArray() }).ToArray();
        return cleaned.Length == 0 ? (bank.For(type), true) : (cleaned, false);
    }

    private static FisQuestion? ReadQuestion(JsonElement item)
    {
        if (item.ValueKind != JsonValueKind.Object)
        {
            return null;
        }

        var key = Str(item, "key");
        var group = Str(item, "group");
        var text = Str(item, "text")?.Trim();
        if (key is null || !QuestionKey().IsMatch(key) || group is not ("understanding" or "evaluation") ||
            string.IsNullOrWhiteSpace(text) || text.Length > 120 || FisBanned.IsBanned(text))
        {
            return null;
        }

        var chips = Strings(item, "chips").Where(c => c.Length <= 30 && !FisBanned.IsBanned(c)).Distinct().Take(4).ToArray();
        var noComparison = Strings(item, "noComparison").Where(chips.Contains).Distinct().ToArray();
        var fills = new List<FisFill>();
        if (item.TryGetProperty("fills", out var fillArray) && fillArray.ValueKind == JsonValueKind.Array)
        {
            foreach (var f in fillArray.EnumerateArray())
            {
                var fk = f.ValueKind == JsonValueKind.Object ? Str(f, "key") : null;
                var cues = f.ValueKind == JsonValueKind.Object ? Strings(f, "cues").Where(c => c.Length <= 40).Take(6).ToArray() : [];
                if (fk is not null && QuestionKey().IsMatch(fk) && fk != key && cues.Length > 0 && fills.Count < 6)
                {
                    fills.Add(new FisFill(fk, cues));
                }
            }
        }

        return new FisQuestion(
            key, group, text,
            Cap(FisBanned.StripBanned(Str(item, "hint")), 140),
            Cap(FisBanned.StripBanned(Str(item, "why")), 160),
            Cap(FisBanned.StripBanned(Str(item, "purpose")), 160),
            chips, noComparison, fills);
    }

    /// <summary>The topics KNOWN CONTEXT holds, read from the label of each line (<see cref="FisContextBuilder"/> writes them).</summary>
    internal static HashSet<string> KnownTopics(IReadOnlyList<string> known)
    {
        var topics = new HashSet<string>(StringComparer.Ordinal);
        foreach (var line in known)
        {
            var colon = line.IndexOf(':');
            var label = colon > 0 ? line[..colon].Trim() : string.Empty;
            if (FisContextBuilder.TopicOfLabel(label) is { } topic)
            {
                topics.Add(topic);
            }
        }

        return topics;
    }

    internal static bool AsksKnown(string text, IReadOnlySet<string> knownTopics) =>
        (knownTopics.Contains(FisContextBuilder.TopicCrop) && AsksCrop().IsMatch(text)) ||
        (knownTopics.Contains(FisContextBuilder.TopicVariety) && AsksVariety().IsMatch(text)) ||
        (knownTopics.Contains(FisContextBuilder.TopicArea) && AsksArea().IsMatch(text)) ||
        (knownTopics.Contains(FisContextBuilder.TopicWater) && AsksWater().IsMatch(text));

    // ---- match (D-209a) --------------------------------------------------------------------------------------------------------------------------

    /// <summary>The match, only when its id is one of the plot's running experiments the caller may read; the reason goes through the banned lines.</summary>
    public static FisMatch? CleanMatch(JsonElement? raw, IReadOnlyCollection<Guid> runningIds)
    {
        if (raw is not { ValueKind: JsonValueKind.Object } match ||
            !Guid.TryParse(Str(match, "experimentId"), out var id) || !runningIds.Contains(id))
        {
            return null;
        }

        return new FisMatch(id, Cap(FisBanned.StripBanned(Str(match, "reason")), 160));
    }

    // ---- draft -----------------------------------------------------------------------------------------------------------------------------------

    /// <summary>
    /// The model's draft, cleaned to the contract: criteria C1..Cn, objectives O1..On and plan items p1..pn renumbered, plan references to a missing
    /// criterion dropped, the literature line fixed, and in every text field each sentence removed that breaks a banned pattern or holds a number
    /// that is neither in <paramref name="saidNumbers"/> nor one of the plan's own days. A draft left with no objective, criterion or plan item is
    /// null (pending).
    /// </summary>
    public FisDraft? CleanDraft(JsonElement? raw, IReadOnlySet<decimal> saidNumbers, string type, string language)
    {
        if (raw is not { ValueKind: JsonValueKind.Object } d)
        {
            return null;
        }

        var allowed = new HashSet<decimal>(saidNumbers);
        var rawPlan = Array(d, "plan");
        foreach (var p in rawPlan)
        {
            if (Int(p, "day") is { } day)
            {
                allowed.Add(day);
            }
        }

        string Clean(string? text, int max) => Cap(FisBanned.StripBanned(text, seg => HoldsUnsaidNumber(seg, allowed)), max);
        string? CleanOrNull(string? text, int max) => Clean(text, max) is { Length: > 0 } s ? s : null;

        var objectives = Array(d, "objectives").Select(o => Clean(Str(o, "text"), 200)).Where(t => t.Length > 0).Take(4)
            .Select((t, i) => new FisObjective($"O{i + 1}", t)).ToArray();

        var criterionMap = new Dictionary<string, string>(StringComparer.Ordinal);
        var criteria = new List<FisCriterion>();
        foreach (var c in Array(d, "criteria"))
        {
            var text = Clean(Str(c, "text"), 200);
            if (text.Length == 0 || criteria.Count == 6)
            {
                continue;
            }

            var id = $"C{criteria.Count + 1}";
            if (Str(c, "id") is { } oldId && !criterionMap.ContainsKey(oldId))
            {
                criterionMap[oldId] = id;
            }

            criteria.Add(new FisCriterion(id, text));
        }

        var plan = new List<FisPlanItem>();
        foreach (var p in rawPlan)
        {
            var day = Int(p, "day") is { } dd && dd is >= 0 and <= 365 ? dd : (int?)null;
            var when = CleanOrNull(Str(p, "when"), 80);
            var what = Clean(Str(p, "what"), 80);
            var unit = Clean(Str(p, "unit"), 20);
            var refs = Strings(p, "criteria").Where(criterionMap.ContainsKey).Select(k => criterionMap[k]).Distinct().Take(6).ToArray();
            if ((day is null && when is null) || what.Length == 0 || unit.Length == 0 || refs.Length == 0 || plan.Count == 12)
            {
                continue;
            }

            var evidence = Strings(p, "evidence").Where(e => e is "meas" or "photo" or "voice" or "link").Distinct().Take(4).ToArray();
            plan.Add(new FisPlanItem(
                $"p{plan.Count + 1}", day, when, what, Clean(Str(p, "how"), 200), unit,
                evidence.Length > 0 ? evidence : ["voice"], refs,
                p.TryGetProperty("fromLogs", out var fl) && fl.ValueKind == JsonValueKind.True));
        }

        if (objectives.Length == 0 || criteria.Count == 0 || plan.Count == 0)
        {
            return null;
        }

        var labels = FisQuestionBank.LabelOf(type, language);
        var title = Clean(Str(d, "title"), 120);
        var typeLabel = Clean(Str(d, "typeLabel"), 80);
        var typeEn = Clean(Str(d, "typeEn"), 120);

        var design = d.TryGetProperty("design", out var de) && de.ValueKind == JsonValueKind.Object ? de : default;
        var designKind = design.ValueKind == JsonValueKind.Object && Str(design, "kind") == "comparative" ? "comparative" : "exploratory";

        var pr = d.TryGetProperty("protocol", out var prEl) && prEl.ValueKind == JsonValueKind.Object ? prEl : default;
        string P(string name, int max) => pr.ValueKind == JsonValueKind.Object ? Clean(Str(pr, name), max) : string.Empty;

        return new FisDraft(
            ProtocolSchema: 1,
            Title: title.Length > 0 ? title : labels.Label,
            TypeLabel: typeLabel.Length > 0 ? typeLabel : labels.Label,
            TypeEn: typeEn.Length > 0 ? typeEn : labels.En,
            Objectives: objectives,
            Criteria: criteria,
            Design: new FisDesign(
                designKind,
                design.ValueKind == JsonValueKind.Object ? CleanOrNull(Str(design, "trialPart"), 200) : null,
                design.ValueKind == JsonValueKind.Object ? CleanOrNull(Str(design, "normalPart"), 200) : null),
            Plan: plan,
            Unknowns: Strings(d, "unknowns").Select(u => Clean(u, 200)).Where(u => u.Length > 0).Take(6).ToArray(),
            Refinements: Strings(d, "refinements").Select(r => Clean(r, 200)).Where(r => r.Length > 0).Take(3).ToArray(),
            Science: Clean(Str(d, "science"), 600),
            Watch: Clean(Str(d, "watch"), 300),
            Protocol: new FisProtocolText(
                P("researchQuestion", 400), P("h1", 400), P("h0", 400), P("intervention", 600), P("comparatorAndUnit", 400), P("unitShort", 80),
                P("outcomes", 600), P("confounders", 600), P("safety", 600), P("limitations", 600),
                pr.ValueKind == JsonValueKind.Object
                    ? Strings(pr, "refinements").Select(r => Clean(r, 300)).Where(r => r.Length > 0).Take(6).ToArray()
                    : [],
                LiteratureLine));
    }

    /// <summary>The English protocol never claims a reference (<c>FIS_LITERATURE_LINE</c>).</summary>
    public const string LiteratureLine = "Not checked. No references claimed.";

    /// <summary>
    /// True when <paramref name="sentence"/> holds a number that is not in <paramref name="allowed"/>. "एक" (one, also "a", "एकाच" = the same) is never
    /// counted, and "दोन्ही" / "दोघं" (both) are not the number two.
    /// </summary>
    internal static bool HoldsUnsaidNumber(string sentence, IReadOnlySet<decimal> allowed) =>
        SaidNumbers.In(BothWords().Replace(sentence, " ")).Any(n => n != 1m && !allowed.Contains(n));

    // ---- observation reading (IFisReadingGuard) --------------------------------------------------------------------------------------------------

    /// <summary>
    /// A reading with only measurements whose numbers were said in <paramref name="saidWords"/> (digits or Marathi number words), and no banned line
    /// in what was seen, the Sathi line or the follow-up. A unit is kept as said, never converted.
    /// </summary>
    public FisReading Clean(string saidWords, FisReading reading, IReadOnlyCollection<string> planUnits)
    {
        var said = SaidNumbers.In(saidWords);
        var measurements = reading.Measurements.Where(m => IsSaidMeasurement(m, said, saidWords)).Take(8)
            .Select(m => m with
            {
                Label = Cap(m.Label, 60),
                Unit = string.IsNullOrWhiteSpace(m.Unit) ? null : Cap(m.Unit, 20),
                Part = m.Part is "trial" or "normal" ? m.Part : null,
            })
            .Where(m => m.Label.Length > 0)
            .ToArray();

        FisReadingFollowUp? followUp = null;
        if (reading.FollowUp is { } f && Cap(FisBanned.StripBanned(f.Question), 120) is { Length: > 0 } question)
        {
            followUp = new FisReadingFollowUp(
                question,
                Cap(FisBanned.StripBanned(f.Why), 160),
                Cap(FisBanned.StripBanned(f.Hint), 140),
                f.Chips.Where(c => c.Length is > 0 and <= 30 && !FisBanned.IsBanned(c)).Distinct().Take(3).ToArray(),
                f.CriterionId is { } cid && CriterionId().IsMatch(cid) ? cid : null);
        }

        return new FisReading(
            measurements,
            NullIfEmpty(Cap(FisBanned.StripBanned(reading.Seen), 300)),
            NullIfEmpty(Cap(FisBanned.StripBanned(reading.SathiLine), 400)),
            followUp);
    }

    /// <summary>A measurement is said when its number and every number in its value were said; one with no number must appear in the words.</summary>
    private static bool IsSaidMeasurement(FisMeasurement m, HashSet<decimal> said, string saidWords)
    {
        if (string.IsNullOrWhiteSpace(m.Value) || m.Value.Length > 40)
        {
            return false;
        }

        if (m.Number is { } n && !said.Contains(n))
        {
            return false;
        }

        var inValue = SaidNumbers.In(m.Value);
        if (inValue.Any(v => !said.Contains(v)))
        {
            return false;
        }

        return m.Number is not null || inValue.Count > 0 || Fold(saidWords).Contains(Fold(m.Value), StringComparison.Ordinal);
    }

    /// <summary>The model's reading object as the port's record (no cleaning; <see cref="Clean"/> does that).</summary>
    public static FisReading? ReadReading(JsonElement? raw)
    {
        if (raw is not { ValueKind: JsonValueKind.Object } r)
        {
            return null;
        }

        var measurements = Array(r, "measurements").Select(ReadMeasurement).Where(m => m is not null).Select(m => m!).ToArray();
        FisReadingFollowUp? followUp = null;
        if (r.TryGetProperty("followUp", out var f) && f.ValueKind == JsonValueKind.Object && Str(f, "question") is { } q)
        {
            followUp = new FisReadingFollowUp(q, Str(f, "why") ?? string.Empty, Str(f, "hint") ?? string.Empty, Strings(f, "chips"), Str(f, "criterionId"));
        }

        return new FisReading(measurements, Str(r, "seen"), Str(r, "sathiLine"), followUp);
    }

    private static FisMeasurement? ReadMeasurement(JsonElement m)
    {
        if (m.ValueKind != JsonValueKind.Object || Str(m, "label") is not { } label || Str(m, "value") is not { } value)
        {
            return null;
        }

        decimal? number = m.TryGetProperty("number", out var n) && n.ValueKind == JsonValueKind.Number && n.TryGetDecimal(out var dn) ? dn : null;
        return new FisMeasurement(label, value, number, Str(m, "unit"), Str(m, "part"));
    }

    // ---- work-log feed (D-209b) ------------------------------------------------------------------------------------------------------------------

    /// <summary>
    /// The feed's clauses and reading, cleaned: a clause is kept only when its text is in <paramref name="logWords"/> (whitespace folded), it names no
    /// money or people, breaks no banned pattern, and holds a number only when its role is measured. A measurement comes only from a measured clause,
    /// with a number said in that clause and the log, never a number of an applied clause, and a unit among <paramref name="planUnits"/>.
    /// </summary>
    public static (bool Relevant, IReadOnlyList<FisLogClause> Clauses, FisReading? Reading) CleanLogFeed(
        string logWords, JsonElement? raw, IReadOnlyCollection<string> planUnits)
    {
        if (raw is not { ValueKind: JsonValueKind.Object } r)
        {
            return (false, [], null);
        }

        var folded = Fold(logWords);
        var logNumbers = SaidNumbers.In(logWords);
        var units = planUnits.Select(u => u.Trim()).Where(u => u.Length > 0).ToHashSet(StringComparer.Ordinal);
        var rawClauses = Array(r, "clauses")
            .Select(c => (Text: Str(c, "text")?.Trim(), Role: RoleOf(Str(c, "role")), Item: c))
            .Where(c => !string.IsNullOrWhiteSpace(c.Text) && c.Role is not null)
            .ToArray();
        var appliedNumbers = rawClauses.Where(c => c.Role == FisClauseRole.Applied).SelectMany(c => SaidNumbers.In(c.Text)).ToHashSet();

        var clauses = new List<FisLogClause>();
        var measurements = new List<FisMeasurement>();
        var seen = new List<string>();
        foreach (var (text, role, item) in rawClauses)
        {
            var clauseNumbers = SaidNumbers.In(text);
            if (!folded.Contains(Fold(text!), StringComparison.Ordinal) || MoneyOrPeople().IsMatch(text!) || FisBanned.IsBanned(text) ||
                (role != FisClauseRole.Measured && clauseNumbers.Count > 0))
            {
                continue;
            }

            if (role == FisClauseRole.Measured)
            {
                // A measured clause stays only with a measurement that passes: otherwise it may restate an applied quantity.
                if (!(item.TryGetProperty("measurement", out var mEl) && ReadMeasurement(mEl) is { } m &&
                      m.Number is { } n && logNumbers.Contains(n) && clauseNumbers.Contains(n) && !appliedNumbers.Contains(n) &&
                      m.Unit is { } unit && units.Contains(unit.Trim()) && SaidNumbers.In(m.Value).All(clauseNumbers.Contains) && measurements.Count < 8))
                {
                    continue;
                }

                measurements.Add(m with { Label = Cap(m.Label, 60), Unit = unit.Trim(), Part = m.Part is "trial" or "normal" ? m.Part : null });
            }

            clauses.Add(new FisLogClause(text!, role!.Value));
            if (role == FisClauseRole.Seen)
            {
                seen.Add(text!);
            }
        }

        var relevant = r.TryGetProperty("relevant", out var rel) && rel.ValueKind == JsonValueKind.True && clauses.Count > 0;
        if (!relevant)
        {
            return (false, [], null);
        }

        var seenText = NullIfEmpty(Cap(string.Join(" · ", seen), 300));
        var reading = measurements.Count == 0 && seenText is null ? null : new FisReading(measurements, seenText, null, null);
        return (true, clauses, reading);
    }

    private static FisClauseRole? RoleOf(string? role) => role switch
    {
        "applied" => FisClauseRole.Applied,
        "done" => FisClauseRole.Done,
        "seen" => FisClauseRole.Seen,
        "measured" => FisClauseRole.Measured,
        _ => null,
    };

    // ---- small helpers ---------------------------------------------------------------------------------------------------------------------------

    internal static string Fold(string text) => Whitespace().Replace(text.Trim(), " ");

    private static string? NullIfEmpty(string text) => text.Length == 0 ? null : text;

    /// <summary>At most <paramref name="max"/> characters, cut at the last sentence end or part separator inside the limit when there is one.</summary>
    internal static string Cap(string? text, int max)
    {
        var t = (text ?? string.Empty).Trim();
        if (t.Length <= max)
        {
            return t;
        }

        var cut = t[..max];
        var end = cut.LastIndexOfAny(['.', '।', '!', '?', '·']);
        return (end > max / 2 ? cut[..(end + 1)] : cut).TrimEnd(' ', '·').Trim();
    }

    private static string? Str(JsonElement e, string name) =>
        e.ValueKind == JsonValueKind.Object && e.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() : null;

    private static int? Int(JsonElement e, string name) =>
        e.ValueKind == JsonValueKind.Object && e.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.Number && v.TryGetInt32(out var i)
            ? i
            : null;

    private static IReadOnlyList<JsonElement> Array(JsonElement e, string name) =>
        e.ValueKind == JsonValueKind.Object && e.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.Array
            ? v.EnumerateArray().Where(x => x.ValueKind == JsonValueKind.Object).ToArray()
            : [];

    private static IReadOnlyList<string> Strings(JsonElement e, string name) =>
        e.ValueKind == JsonValueKind.Object && e.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.Array
            ? v.EnumerateArray().Where(x => x.ValueKind == JsonValueKind.String).Select(x => x.GetString()!.Trim()).Where(s => s.Length > 0).ToArray()
            : [];

    [GeneratedRegex(@"^[a-z][a-z0-9_]{0,23}$", Opts)]
    private static partial Regex QuestionKey();

    [GeneratedRegex(@"^C\d{1,2}$", Opts)]
    private static partial Regex CriterionId();

    [GeneratedRegex(@"\s+", Opts)]
    private static partial Regex Whitespace();

    [GeneratedRegex(@"दोन्ह\S*|दोघ\S*", Opts)]
    private static partial Regex BothWords();

    [GeneratedRegex(@"(कोणत्या|कोणतं|कोणते|कुठलं|कुठले)\s+पीक|पीक\s+(कोणतं|कोणते|कुठलं|कुठले)|(?i:\b(which|what)\s+crop\b)", Opts)]
    private static partial Regex AsksCrop();

    [GeneratedRegex(@"(कोणती|कोणता|कुठली|कुठला)\s+(जात|वाण)|(जात|वाण)\s+(कोणती|कोणता|कुठली|कुठला)|(?i:\b(which|what)\s+variety\b)", Opts)]
    private static partial Regex AsksVariety();

    [GeneratedRegex(@"किती\s+(एकर|गुंठे|क्षेत्र|हेक्टर)|क्षेत्र\s+किती|(?i:\bhow\s+(many\s+acres|much\s+(land|area))|\bplot\s+size\b)", Opts)]
    private static partial Regex AsksArea();

    [GeneratedRegex(
        @"(सिंचन|पाणी\s+देण्याची)\s*(पद्धत|कोणती|कसं)|पाणी\s+कसं\s+देता|ठिबक\s+(आहे\s+का|की\s+पाट)|पाट\s+की\s+ठिबक|(?i:\birrigation\s+method\b|\bhow\s+do\s+you\s+irrigate\b)",
        Opts)]
    private static partial Regex AsksWater();

    [GeneratedRegex(@"₹|रुपये|रुपया|रु\.|मजूर|माणसं|माणसे|लोक|(?i:\brs\.?(?=\s|\d|$)|\brupees?\b|\binr\b|\bworkers?\b|\blabou?rers?\b)", Opts)]
    private static partial Regex MoneyOrPeople();
}
