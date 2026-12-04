// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (audit 29 Nov, lane L1.6, founder decision D-204; doctrine P1, P4, P7, P8, P11)
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using ShramSafal.Application.Ports.External;
using ShramSafal.Application.UseCases.Logs.Content;

namespace ShramSafal.Application.UseCases.AI.ParseVoiceInput;

/// <summary>
/// Where did he say this work happened? The farmer picks a crop and plots on the screen and then speaks; live, with one grape
/// plot chosen, "… आणि उसाला पण माती लावली" was saved on the grape plot, and "सगळ्या प्लॉटवर" with 3 of 4 plots chosen was saved on
/// the 3 with no question. The model only REPORTS the place words he said for a row (<c>placeSaid</c>); this class, with the
/// farm's own crop and plot list, decides what they mean and writes <c>placeKind</c> beside them:
///
/// <list type="bullet">
/// <item><c>chosen</c> - the words name the chosen crop or chosen plots (or an all-word that covers no more than the choice).
/// A row with no place words gets no <c>placeKind</c>: it belongs to the choice, as before.</item>
/// <item><c>otherPlace</c> - the words name a crop or plot OUTSIDE the choice. When that is exactly one plot of the farm (one
/// plot named, or a crop with a single plot), its name is written to the row's existing <c>targetPlotName</c>.</item>
/// <item><c>allWord</c> - "सगळ्या / सगळीकडे / सर्व प्लॉट / तिन्ही" while the choice is only part of the plots those words could mean.</item>
/// <item><c>unclear</c> - place words that point both inside and outside the choice, or name more plots than this reading can
/// tell apart ("द्राक्ष 1 आणि 2 मध्ये").</item>
/// </list>
///
/// <para><b>What it never does.</b> It never moves a row, never drops one, never changes a quantity (P7), and never invents a
/// place: <c>placeSaid</c> is only ever CROP, PLOT or ALL words found in the transcript. The model's <c>placeSaid</c> is removed
/// when it is not in the transcript, and also when it names no crop, no plot and no all-word (live, 29 Nov, the model wrote work
/// words there: "आज पाणी दिलं", "खुरपणीला", "तीन गडी होते"): such a row gets no <c>placeSaid</c> and no <c>placeKind</c>,
/// and <c>placeKind</c> / <c>targetPlotName</c> are the server's reading of them, kept beside his words (P8) until he confirms on
/// the phone. Every key is optional; an older phone ignores them (P11).</para>
///
/// <para><b>The model's miss is covered.</b> When a row has no <c>placeSaid</c>, the row's own <c>sourceText</c> and the
/// transcript clause that holds it are read for a crop word, a plot name or an all-phrase ("सगळ्या प्लॉटवर"), and the words found
/// become the row's <c>placeSaid</c>. In that reading an all-word counts only next to a place noun, so "सगळं एकत्र मिसळून" (everything
/// mixed together) is not a place.</para>
///
/// <para><b>Only another crop.</b> When every done-work row and every observation that names a place is <c>otherPlace</c> and they all resolve to the same single plot,
/// the answer's existing <c>suggestedContext</c> is set to that plot: the phone then does not save silently on the chosen plot
/// and asks him to confirm the place.</para>
/// </summary>
public static partial class PlaceSaidClassifier
{
    public const string PlaceSaidKey = "placeSaid";
    public const string PlaceKindKey = "placeKind";
    public const string TargetPlotNameKey = "targetPlotName";

    public const string Chosen = "chosen";
    public const string OtherPlace = "otherPlace";
    public const string AllWord = "allWord";
    public const string Unclear = "unclear";

    private static readonly string[] WorkBuckets = ["cropActivities", "irrigation", "labour", "inputs", "machinery", "activityExpenses"];

    /// <summary>The parse with each row's place read against the farm. Returns <paramref name="json"/> untouched when it cannot be read or nothing was chosen.</summary>
    public static string Apply(string json, VoiceParseContext context, string transcript)
    {
        if (string.IsNullOrWhiteSpace(json))
        {
            return json;
        }

        JsonObject root;
        try
        {
            if (JsonNode.Parse(json) is not JsonObject parsed)
            {
                return json;
            }

            root = parsed;
        }
        catch (JsonException ex)
        {
            // An answer that is not JSON has no rows to place; it goes on as it came. Leave a trace (no silent swallow).
            System.Diagnostics.Activity.Current?.AddEvent(new System.Diagnostics.ActivityEvent(
                "ParseVoice.PlaceSaid.MalformedJson",
                tags: new System.Diagnostics.ActivityTagsCollection
                {
                    ["exception.type"] = ex.GetType().Name,
                    ["exception.message"] = ex.Message,
                }));
            return json;
        }

        var farm = Farm.From(context.WithoutNulls());
        if (!farm.HasChoice)
        {
            // Nothing was picked on the screen (or nothing this server can name): "chosen" and "other" have no meaning. His
            // place words stay on the rows as the model reported them.
            return json;
        }

        var heard = Normalize(transcript);
        var clauses = ClauseSplit().Split(transcript ?? string.Empty).Select(c => c.Trim()).Where(c => c.Length > 0).ToList();
        var workRows = 0;
        var otherPlots = new List<Plot?>();
        var otherRows = new List<Found?>();
        var changed = false;

        // Round 9: what he SAW is placed like what he did ("ऊसाच्या प्लॉटमध्ये तांबेरा दिसला" with a grape plot chosen is a note about
        // the sugarcane, and must not be saved silently on the grapes). Planned tasks get their place read too, but a plan is
        // not something that happened somewhere: it never counts towards "this recording is only about another place".
        foreach (var bucket in WorkBuckets.Append("observations").Append("plannedTasks"))
        {
            if (root[bucket] is not JsonArray rows)
            {
                continue;
            }

            foreach (var row in rows.OfType<JsonObject>())
            {
                // A done-work row always counts towards "is this recording only about another place". An observation counts
                // only when it carries a place word itself (review of rounds 7-10, T2): "उसाला पाणी दिलं, पानं पिवळी दिसतायत" is a
                // recording about the sugarcane, and the note with no place in it must not cancel that.
                var isNote = bucket == "observations";
                var done = bucket != "plannedTasks" && !(bucket == "cropActivities" && IsPlannedOnly(row));
                if (done && !isNote)
                {
                    workRows++;
                }

                var said = Text(row[PlaceSaidKey]);
                if (row.ContainsKey(PlaceSaidKey) && (said.Length == 0 || heard.Length > 0 && !heard.Contains(Normalize(said), StringComparison.Ordinal)))
                {
                    // Not his words: the key goes, and the row is read as if the model had reported no place.
                    row.Remove(PlaceSaidKey);
                    said = string.Empty;
                    changed = true;
                }

                var found = said.Length > 0 ? farm.Find(said, strictAllWord: false) : null;
                if (found is { Any: true })
                {
                    // His place words, and only those: work words the model copied along with them are cut away.
                    if (found.HasOtherWords)
                    {
                        row[PlaceSaidKey] = string.Join(" ", found.Words);
                        changed = true;
                    }
                }
                else
                {
                    // A place this server cannot find on the farm, but said with a real place noun ("खालच्या प्लॉटला", "नदीकडच्या
                    // शेतात"): his words stay and the row is marked unclear, so the phone can ask (review round 2, N13). Never a
                    // silent drop of a place he named.
                    if (said.Length > 0 && Farm.NamesSomePlace(said))
                    {
                        row[PlaceKindKey] = Unclear;
                        changed = true;
                        if (done)
                        {
                            workRows += isNote ? 1 : 0;
                            otherPlots.Add(null);
                            otherRows.Add(null);
                        }

                        continue;
                    }

                    // The model reported no place, or WORK words ("आज पाणी दिलं", "खुरपणीला", "तीन गडी होते" came back live as
                    // placeSaid). Work words are not a place: the key goes, and the row's own words are read instead.
                    if (said.Length > 0)
                    {
                        row.Remove(PlaceSaidKey);
                        changed = true;
                    }

                    // An observation's own words are its sourceText, else its textRaw.
                    var ownWords = Text(row["sourceText"]) is { Length: > 0 } quoted ? quoted : bucket == "observations" ? Text(row["textRaw"]) : string.Empty;
                    found = farm.Find(OwnWordsWithClause(ownWords, clauses), strictAllWord: true);
                    if (!found.Any)
                    {
                        // No crop, no plot, no all-word: no placeSaid and no placeKind. The row belongs to the choice, as before.
                        if (row.Remove(PlaceKindKey))
                        {
                            changed = true;
                        }

                        continue;
                    }

                    row[PlaceSaidKey] = string.Join(" ", found.Words);
                }

                var (kind, plot) = farm.Classify(found);
                row[PlaceKindKey] = kind;
                changed = true;
                if (plot is not null && Text(row[TargetPlotNameKey]).Length == 0)
                {
                    row[TargetPlotNameKey] = plot.Name;
                }

                if (done)
                {
                    workRows += isNote ? 1 : 0; // a placed observation counts, whichever way it points
                    otherPlots.Add(kind == OtherPlace ? plot : null);
                    otherRows.Add(kind == OtherPlace ? found : null);
                }
            }
        }

        // A recording that is ONLY about another place must never be saved silently on the chosen plot (review round 1, H3).
        // Today's phone reads no placeKind. The one signal it honours is suggestedContext with BOTH a cropId and a plotId
        // (useVoiceAutoSave.ts `movesThePlot`): it then does not auto-save and opens "तपासा आणि जतन करा" with that place shown, for
        // him to confirm or change. So when every done-work row AND every observation is otherPlace, that signal is ALWAYS set:
        //   - they all resolve to one plot: that plot (reason "otherPlaceSaid");
        //   - the other crop has two or more plots: that crop and its first plot, as a starting point he must confirm
        //     (reason "otherPlaceSaid:choosePlot"); the rows themselves carry NO targetPlotName, nothing is decided for him;
        //   - the crop is not on this farm: the chosen place itself (reason "otherPlaceSaid:notOnFarm"), only to stop the
        //     silent save.
        if (workRows > 0 && otherRows.Count == workRows && otherRows.All(f => f is not null) && root["suggestedContext"] is null)
        {
            Plot? plot;
            string reason;
            if (otherPlots.All(p => p is not null) && otherPlots.Select(p => p!.Id).Distinct(StringComparer.Ordinal).Count() == 1)
            {
                (plot, reason) = (otherPlots[0], "otherPlaceSaid");
            }
            else if (otherRows.Select(f => f!.Plots.FirstOrDefault() ?? f.Crops.SelectMany(c => c.Plots).FirstOrDefault()).FirstOrDefault(p => p is not null) is { } first)
            {
                (plot, reason) = (first, "otherPlaceSaid:choosePlot");
            }
            else
            {
                (plot, reason) = (farm.FirstChosenPlot, "otherPlaceSaid:notOnFarm");
            }

            if (plot is { Id.Length: > 0, CropId.Length: > 0 })
            {
                root["suggestedContext"] = new JsonObject
                {
                    ["cropId"] = plot.CropId,
                    ["plotId"] = plot.Id,
                    ["reason"] = reason,
                };
                changed = true;
            }
        }

        return changed ? root.ToJsonString() : json;
    }

    private static bool IsPlannedOnly(JsonObject row) =>
        row[PlannedOnlyMarker.Key] is JsonValue value && value.TryGetValue<bool>(out var planned) && planned;

    /// <summary>The row's own words, plus the transcript clause they sit in (where the place word usually is: "आज सगळ्या प्लॉटवर | सल्फर फवारलं").</summary>
    private static string OwnWordsWithClause(string sourceText, List<string> clauses)
    {
        if (sourceText.Length < 3)
        {
            return sourceText;
        }

        var holding = Holding(sourceText, clauses);
        if (holding is not null)
        {
            return holding;
        }

        // His words for the row run over several clauses ("ब्लोअरने फवारणी केली, ट्रॅक्टर चार तास चालला"): the place, when he said
        // one, is in the clause they START in ("आज तिन्ही प्लॉटला ब्लोअरने फवारणी केली").
        var first = ClauseSplit().Split(sourceText).Select(c => c.Trim()).FirstOrDefault(c => c.Length >= 3);
        return first is not null && Holding(first, clauses) is { } start ? start + " , " + sourceText : sourceText;
    }

    /// <summary>The one transcript clause that holds these words, or null when none or more than one does.</summary>
    private static string? Holding(string words, List<string> clauses)
    {
        var own = Normalize(words);
        if (own.Length == 0)
        {
            return null;
        }

        var holding = clauses.Where(c => Normalize(c).Contains(own, StringComparison.Ordinal)).ToList();
        return holding.Count == 1 ? holding[0] : null;
    }

    // ---------------------------------------------------------------------------------------------------------------------
    // The farm, as the phone sent it
    // ---------------------------------------------------------------------------------------------------------------------

    private sealed record Plot(string Id, string Name, string CropId, string CropName, string[] Tokens, bool IsChosen);

    /// <param name="Key">One key per crop KIND: two farm crops that are the same crop ("Grapes Thompson", "Grapes Sharad") share it.</param>
    private sealed record Crop(string Id, string Name, string[] Tokens, string Key, bool IsChosen, List<Plot> Plots);

    /// <summary>What a piece of his words names: farm crops, a crop word for a crop not in the farm's list, plots, an all-word (with the number in "तिन्ही"), and the words themselves.</summary>
    private sealed class Found
    {
        public List<Crop> Crops { get; } = [];
        public HashSet<string> OffListCropKeys { get; } = new(StringComparer.Ordinal);
        public List<Plot> Plots { get; } = [];
        public bool All { get; set; }
        public int? AllCount { get; set; }
        public bool StrayNumber { get; set; }

        /// <summary>The text held words that are neither a place nor a small word that goes with one ("द्राक्षात फवारलं").</summary>
        public bool HasOtherWords { get; set; }
        public List<string> Words { get; } = [];

        public bool Any => Crops.Count > 0 || OffListCropKeys.Count > 0 || Plots.Count > 0 || All;
    }

    private sealed class Farm
    {
        private static readonly HashSet<string> Joiners = new(StringComparer.Ordinal) { "आणि", "व", "अन्", "and" };

        // Small words that stand beside a place word without being work words ("द्राक्ष 2 मध्ये", "उसाला पण", "सगळ्या प्लॉटवर").
        private static readonly HashSet<string> Fillers =
            new[] { "मध्ये", "मधे", "वर", "पण", "सुद्धा", "ला", "नंबर", "च", "in", "on" }.Select(Normalize).ToHashSet(StringComparer.Ordinal);

        private static readonly string[] PlaceNouns =
            new[] { "प्लॉट", "प्लाट", "बाग", "शेत", "वावर", "ठिकाणी", "plot" }.Select(Normalize).ToArray();

        private readonly List<Crop> _crops;
        private readonly List<Plot> _plots;
        private readonly HashSet<string> _chosenKeys;

        private Farm(List<Crop> crops, HashSet<string> chosenKeys)
        {
            _crops = crops;
            _plots = crops.SelectMany(c => c.Plots).ToList();
            _chosenKeys = chosenKeys;
        }

        public bool HasChoice => _chosenKeys.Count > 0;

        private static bool IsPlaceNoun(string token) => PlaceNouns.Any(n => token.StartsWith(n, StringComparison.Ordinal));

        /// <summary>Do these words hold a place noun with a word before it that says WHICH one ("खालच्या प्लॉटला")? A bare "बागेत" is the place he is in.</summary>
        public static bool NamesSomePlace(string words)
        {
            var tokens = Surface(words).Select(TokenOf).ToArray();
            return tokens.Length >= 2 && tokens.Skip(1).Any(IsPlaceNoun);
        }

        public Plot? FirstChosenPlot => _plots.FirstOrDefault(p => p.IsChosen);

        public static Farm From(VoiceParseContext context)
        {
            var selection = context.FarmContext?.Selection ?? [];
            var crops = new List<Crop>();
            foreach (var info in context.AvailableCrops)
            {
                var cropId = info.Id ?? string.Empty;
                var cropName = info.Name ?? string.Empty;
                var picked = selection.Where(s => Same(s.CropId, cropId) || Same(s.CropName, cropName)).ToList();
                var wholeCrop = picked.Count > 0 && picked.All(s => s.SelectedPlotIds.Count == 0 && s.SelectedPlotNames.Count == 0);
                var plots = info.Plots
                    .Where(p => !string.IsNullOrWhiteSpace(p.Name))
                    .Select(p => new Plot(
                        p.Id ?? string.Empty,
                        p.Name.Trim(),
                        cropId,
                        cropName,
                        NameTokens(p.Name),
                        wholeCrop || picked.Any(s => s.SelectedPlotIds.Any(id => Same(id, p.Id)) || s.SelectedPlotNames.Any(n => Same(n, p.Name)))))
                    .ToList();
                var group = GroupOf(cropName);
                crops.Add(new Crop(cropId, cropName, NameTokens(cropName), group >= 0 ? GroupKey(group) : "crop:" + cropId, picked.Count > 0, plots));
            }

            // The choice: the picked crops of the list, and a picked crop the list does not hold (the server-built fallback
            // context has no list at all), by the crop its name stands for.
            var chosenKeys = crops.Where(c => c.IsChosen).Select(c => c.Key).ToHashSet(StringComparer.Ordinal);
            foreach (var group in selection.Select(s => GroupOf(s.CropName ?? string.Empty)).Where(g => g >= 0))
            {
                chosenKeys.Add(GroupKey(group));
            }

            return new Farm(crops, chosenKeys);
        }

        public Found Find(string words, bool strictAllWord)
        {
            var found = new Found();
            if (string.IsNullOrWhiteSpace(words))
            {
                return found;
            }

            var surface = Surface(words);
            var tokens = surface.Select(TokenOf).ToArray();
            var used = new bool[tokens.Length];
            var spans = new List<(int Start, int Length)>();

            // 1. Plot names, longest first, so "द्राक्ष 10" is not read as "द्राक्ष 1".
            foreach (var plot in _plots.OrderByDescending(p => p.Tokens.Length))
            {
                if (IndexOfName(tokens, plot.Tokens, used) is not { } at)
                {
                    continue;
                }

                found.Plots.Add(plot);
                Mark(used, spans, at, plot.Tokens.Length);

                // A number right after the name ("द्राक्ष 1 आणि 2 मध्ये") names a second plot this reading did not catch.
                var next = at + plot.Tokens.Length;
                if (next < tokens.Length && Joiners.Contains(tokens[next]))
                {
                    next++;
                }

                if (next < tokens.Length && !used[next] && IsNumber(tokens[next]))
                {
                    found.StrayNumber = true;
                }
            }

            // 2. Crops: the farm's own crop names, and the crop words farmers use for them ("उसाला" for a crop named Sugarcane).
            for (var i = 0; i < tokens.Length; i++)
            {
                if (used[i])
                {
                    continue;
                }

                // "उसाच्या प्लॉटमध्ये", "द्राक्षाच्या बागेत": a genitive is a place only when a place noun follows it (review
                // round 2, N4). Before anything else ("उसाचं पाचट", "लिंबाचा अर्क") it is a product or an owner, never a place.
                var beforePlaceNoun = i + 1 < tokens.Length && !used[i + 1] && IsPlaceNoun(tokens[i + 1]);
                var group = GroupOfToken(tokens[i], beforePlaceNoun);
                var key = group >= 0 ? GroupKey(group) : null;
                var named = _crops
                    .Where(c => c.Tokens.Length == 1 && IsPlaceFormOf(tokens[i], c.Tokens[0], beforePlaceNoun) || key is not null && c.Key == key)
                    .ToList();
                if (named.Count == 0 && key is null)
                {
                    continue;
                }

                foreach (var crop in named.Where(c => !found.Crops.Contains(c)))
                {
                    found.Crops.Add(crop);
                }

                if (named.Count == 0)
                {
                    found.OffListCropKeys.Add(key!);
                }

                // The place noun right after the crop word is part of his place words ("उसाच्या प्लॉटमध्ये").
                Mark(used, spans, i, beforePlaceNoun ? 2 : 1);
            }

            // 3. All-words. From the model's own placeSaid any all-word counts; from a sentence only one next to a place noun.
            if (strictAllWord)
            {
                foreach (Match match in AllPhrase().Matches(words))
                {
                    found.All = true;
                    found.AllCount ??= CollectiveCount(Surface(match.Value).FirstOrDefault() ?? string.Empty);
                    if (!found.Words.Contains(match.Value.Trim(), StringComparer.Ordinal))
                    {
                        found.Words.Add(match.Value.Trim());
                    }
                }
            }
            else
            {
                for (var i = 0; i < tokens.Length; i++)
                {
                    if (used[i] || !AllWords.Contains(tokens[i]))
                    {
                        continue;
                    }

                    found.All = true;
                    found.AllCount ??= CollectiveCount(tokens[i]);

                    // "सगळ्या प्लॉटवर": the place noun belongs to the all-word.
                    var length = i + 1 < tokens.Length && !used[i + 1] && PlaceNouns.Any(n => tokens[i + 1].StartsWith(n, StringComparison.Ordinal)) ? 2 : 1;
                    Mark(used, spans, i, length);
                }
            }

            found.HasOtherWords = found.Any && tokens.Where((t, i) => !used[i]).Any(t =>
                !Joiners.Contains(t) && !Fillers.Contains(t) && !IsNumber(t) && !PlaceNouns.Any(n => t.StartsWith(n, StringComparison.Ordinal)));

            foreach (var (start, length) in spans.OrderBy(s => s.Start))
            {
                var span = string.Join(" ", surface.Skip(start).Take(length));
                if (!found.Words.Any(w => w.Contains(span, StringComparison.Ordinal)))
                {
                    found.Words.Add(span);
                }
            }

            return found;
        }

        public (string Kind, Plot? Target) Classify(Found found)
        {
            var chosen = _plots.Where(p => p.IsChosen).ToList();

            if (found.All)
            {
                if (_plots.Count == 0)
                {
                    return (Unclear, null);
                }

                // "तिन्ही प्लॉटला" with exactly three chosen: he counted his choice.
                if (found.AllCount is { } counted && counted == chosen.Count)
                {
                    return (Chosen, null);
                }

                // "सगळ्या द्राक्षात" is all of that crop; a bare "सगळ्या प्लॉटवर" is all of the farm.
                var scope = found.Crops.Count > 0 ? found.Crops.SelectMany(c => c.Plots).ToList() : _plots;
                if (scope.Count == 0 || found.OffListCropKeys.Count > 0)
                {
                    return (Unclear, null);
                }

                var inside = scope.Count(p => p.IsChosen);
                if (inside == scope.Count)
                {
                    return (Chosen, null);
                }

                return inside == 0 ? (OtherPlace, scope.Count == 1 ? scope[0] : null) : (AllWord, null);
            }

            if (found.Plots.Count > 0)
            {
                if (found.StrayNumber)
                {
                    return (Unclear, null);
                }

                var inside = found.Plots.Count(p => p.IsChosen);
                if (inside == found.Plots.Count)
                {
                    // Inside the choice. No targetPlotName here: giving one of several chosen plots its own record is the
                    // multi-plot question the founder has not answered yet (plan Q1); the words and the kind are enough for now.
                    return (Chosen, null);
                }

                return inside == 0 ? (OtherPlace, found.Plots.Count == 1 ? found.Plots[0] : null) : (Unclear, null);
            }

            var keys = found.Crops.Select(c => c.Key).Concat(found.OffListCropKeys).ToHashSet(StringComparer.Ordinal);
            if (keys.Count == 0)
            {
                return (Unclear, null);
            }

            var insideKeys = keys.Count(_chosenKeys.Contains);
            if (insideKeys == keys.Count)
            {
                return (Chosen, null);
            }

            if (insideKeys > 0)
            {
                return (Unclear, null);
            }

            // Another crop. It goes to a plot only when that crop has exactly one plot on this farm.
            var plots = found.Crops.SelectMany(c => c.Plots).ToList();
            return (OtherPlace, found.OffListCropKeys.Count == 0 && plots.Count == 1 ? plots[0] : null);
        }

        private static string GroupKey(int group) => "kind:" + group.ToString(System.Globalization.CultureInfo.InvariantCulture);

        private static bool IsNumber(string token) => token.Length > 0 && token.All(c => c is >= '0' and <= '9');

        private static void Mark(bool[] used, List<(int Start, int Length)> spans, int start, int length)
        {
            for (var i = start; i < start + length; i++)
            {
                used[i] = true;
            }

            spans.Add((start, length));
        }

        /// <summary>Where <paramref name="name"/> stands in <paramref name="tokens"/> as a run; its last word may carry a case ending.</summary>
        private static int? IndexOfName(string[] tokens, string[] name, bool[] used)
        {
            if (name.Length == 0)
            {
                return null;
            }

            for (var start = 0; start + name.Length <= tokens.Length; start++)
            {
                var match = true;
                for (var k = 0; k < name.Length && match; k++)
                {
                    var token = tokens[start + k];
                    var last = k == name.Length - 1;
                    match = !used[start + k] && (token == name[k] || last && !name[k].All(char.IsDigit) && IsFormOf(token, name[k]));
                }

                // "द्राक्ष एक एकर": the number is an area, not plot number one.
                var after = start + name.Length;
                if (match && name[^1].All(char.IsDigit) && after < tokens.Length && UnitWords.Any(u => tokens[after].StartsWith(u, StringComparison.Ordinal)))
                {
                    match = false;
                }

                if (match)
                {
                    return start;
                }
            }

            return null;
        }

        private static bool Same(string? a, string? b) =>
            !string.IsNullOrWhiteSpace(a) && string.Equals(a.Trim(), b?.Trim(), StringComparison.OrdinalIgnoreCase);
    }

    // ---------------------------------------------------------------------------------------------------------------------
    // Words
    // ---------------------------------------------------------------------------------------------------------------------

    /// <summary>Is <paramref name="token"/> the word <paramref name="stem"/>, bare or with a Marathi case ending ("उस" + "ाला")?</summary>
    internal static bool IsFormOf(string token, string stem) =>
        stem.Length > 0 && token.StartsWith(stem, StringComparison.Ordinal) && CaseEndings.Contains(token[stem.Length..]);

    /// <summary>The crop a name or a spoken word stands for (an index into <see cref="CropWords"/>), or -1.</summary>
    private static int GroupOf(string name)
    {
        var tokens = NameTokens(name);
        foreach (var token in tokens)
        {
            for (var g = 0; g < CropStems.Length; g++)
            {
                if (CropStems[g].Any(stem => IsFormOf(token, stem)
                                             || stem.Length > 0 && token.StartsWith(stem, StringComparison.Ordinal) && NameEndings.Contains(token[stem.Length..])))
                {
                    return g;
                }
            }
        }

        return -1;
    }

    /// <summary>The crop word as a place: with a place ending, or (only right before a place noun) in the genitive.</summary>
    private static bool IsPlaceFormOf(string token, string stem, bool beforePlaceNoun) =>
        IsFormOf(token, stem)
        || beforePlaceNoun && stem.Length > 0 && token.StartsWith(stem, StringComparison.Ordinal) && GenitiveEndings.Contains(token[stem.Length..]);

    private static int GroupOfToken(string token, bool beforePlaceNoun = false)
    {
        for (var g = 0; g < CropStems.Length; g++)
        {
            if (CropStems[g].Any(stem => IsPlaceFormOf(token, stem, beforePlaceNoun)))
            {
                return g;
            }
        }

        return -1;
    }

    private static int? CollectiveCount(string token) => Normalize(token) switch
    {
        "दोन्हि" => 2,
        "तिन्हि" or "तिनहि" => 3,
        "चारहि" or "चारि" => 4,
        "पाचहि" => 5,
        _ => null,
    };

    /// <summary>One written word as it is compared: one spelling, and a number word as its digit ("दोन" = "2").</summary>
    private static string TokenOf(string word)
    {
        var token = Normalize(word);
        return NumberWords.TryGetValue(token, out var digit) ? digit : token;
    }

    private static string[] NameTokens(string name) => Surface(name).Select(TokenOf).ToArray();

    /// <summary>The words of a text as written (letters, marks and digits), with a digit run split from the letters beside it.</summary>
    private static List<string> Surface(string text) =>
        WordSplit().Split(DigitBoundary().Replace(text ?? string.Empty, " ")).Where(t => t.Length > 0).ToList();

    /// <summary>
    /// One spelling per word: lower-case, Devanagari digits as ASCII, long vowels as short ("ऊस" = "उस", "डाळींब" = "डाळिंब"), no
    /// nukta or joiner, punctuation as a space. For comparing words only; nothing normalised is ever written to the answer.
    /// The AI edge's spoken-plan check compares words the same way.
    /// </summary>
    public static string Normalize(string? text)
    {
        if (string.IsNullOrWhiteSpace(text))
        {
            return string.Empty;
        }

        var builder = new StringBuilder(text.Length);
        var space = false;
        foreach (var raw in text.Trim().ToLowerInvariant())
        {
            var c = raw switch
            {
                >= '०' and <= '९' => (char)('0' + (raw - '०')),
                'ऊ' => 'उ',
                'ू' => 'ु',
                'ई' => 'इ',
                'ी' => 'ि',
                'ँ' => 'ं',
                _ => raw,
            };

            if (c is '़' or '‌' or '‍')
            {
                continue;
            }

            if (char.IsLetterOrDigit(c) || char.GetUnicodeCategory(c) is System.Globalization.UnicodeCategory.NonSpacingMark
                    or System.Globalization.UnicodeCategory.SpacingCombiningMark)
            {
                if (space && builder.Length > 0)
                {
                    builder.Append(' ');
                }

                builder.Append(c);
                space = false;
            }
            else
            {
                space = true;
            }
        }

        return builder.ToString();
    }

    private static string Text(JsonNode? node) =>
        node is JsonValue value && value.TryGetValue<string>(out var s) ? s.Trim() : string.Empty;

    private static readonly Dictionary<string, string> NumberWords = new(StringComparer.Ordinal)
    {
        ["एक"] = "1",
        ["दोन"] = "2",
        ["तिन"] = "3",
        ["चार"] = "4",
        ["पाच"] = "5",
        ["सहा"] = "6",
        ["सात"] = "7",
        ["आठ"] = "8",
        ["नउ"] = "9",
        ["दहा"] = "10",
        ["one"] = "1",
        ["two"] = "2",
        ["three"] = "3",
        ["four"] = "4",
        ["five"] = "5",
    };

    // The endings a crop or plot word takes when it is the PLACE of the work ("-ला", "-ात", "-वर", "-मध्ये" ...). Left out on
    // purpose (review round 1, M2): the instrumental "-ने" ("उसने" is a different word, and "with X" is not "at X"); the genitive
    // "-चा / -ची / -चे / -चं / -च्या", which makes the crop word a PRODUCT or an owner ("लिंबाचा अर्क", "उसाचं पाचट") and never a
    // place; and the plural "-े / -ं" ("तुरे" is not the crop तूर).
    private static readonly HashSet<string> CaseEndings = new[]
    {
        "", "ला", "त", "ात", "ाला", "वर", "ावर", "मध्ये", "ामध्ये", "मधे", "ामधे", "कडे", "ाकडे", "साठी", "ासाठी",
        "ांना", "ांत", "ांमध्ये", "ांवर", "ांसाठी", "ातील", "ातलं", "ातला", "ातली", "तील", "तलं",
    }.Select(Normalize).ToHashSet(StringComparer.Ordinal);

    private static readonly HashSet<string> GenitiveEndings =
        new[] { "चा", "ची", "चे", "चं", "च्या", "ाचा", "ाची", "ाचे", "ाचं", "ाच्या", "ांचा", "ांची", "ांचे", "ांचं", "ांच्या" }
            .Select(Normalize).ToHashSet(StringComparer.Ordinal);

    // The plural endings a crop's NAME in the farm's own list may carry ("Grapes", "द्राक्षे"). For reading a name only.
    private static readonly HashSet<string> NameEndings =
        new[] { "े", "ं", "s", "es" }.Select(Normalize).ToHashSet(StringComparer.Ordinal);

    // After a plot's number these make it a quantity, not a plot: "द्राक्ष एक एकर", "2 लिटर".
    private static readonly string[] UnitWords =
        new[] { "एकर", "गुंठ", "लिटर", "लीटर", "किलो", "ग्रॅम", "ग्राम", "मिली", "तास", "टाक", "पोत", "बॅग", "रुपय", "गडी", "बायका", "माणस", "मजूर", "जण", "ओळ" }
            .Select(Normalize).ToArray();

    // The crops of the pilot region, each with the words a farmer or the phone uses for it: the English name the crop list may
    // carry, the Marathi name, and its oblique stem ("कांदा" becomes "कांद्या-ला"). One group = one crop.
    private static readonly string[][] CropWords =
    [
        ["grape", "grapes", "द्राक्ष", "द्राक्षबाग", "द्राक्षबागे"],
        ["sugarcane", "ऊस", "उसा"],
        ["pomegranate", "डाळिंब", "डाळिंबा"],
        ["onion", "कांदा", "कांद्या", "कांदे"],
        ["tomato", "टोमॅटो", "टमाटा", "टमाट्या", "टोमॅटो"],
        ["banana", "केळी", "केळ्या"],
        ["cotton", "कापूस", "कापसा", "कपाशी"],
        ["soybean", "soyabean", "सोयाबीन", "सोयाबीना"],
        ["wheat", "गहू", "गव्हा"],
        ["maize", "corn", "मका", "मक्या"],
        ["chickpea", "हरभरा", "हरभऱ्या", "हरबरा", "हरबऱ्या"],
        ["turmeric", "हळद", "हळदी"],
        ["mango", "आंबा", "आंब्या"],
        ["rice", "paddy", "भात", "भाता"],
        ["jowar", "sorghum", "ज्वारी"],
        ["bajra", "बाजरी"],
        ["groundnut", "भुईमूग", "भुईमुगा"],
        ["chilli", "chili", "मिरची", "मिरच्या"],
        ["brinjal", "eggplant", "वांगी", "वांग्या", "वांगे"],
        ["orange", "संत्रा", "संत्र्या", "संत्री"],
        ["lemon", "लिंबू", "लिंबा"],
        ["papaya", "पपई"],
        ["custard apple", "सीताफळ", "सीताफळा"],
        ["guava", "पेरू"],
        ["fig", "अंजीर", "अंजिरा"],
        ["pea", "वाटाणा", "वाटाण्या"],
        ["cabbage", "कोबी"],
        ["okra", "भेंडी"],
        ["marigold", "झेंडू"],
        ["pigeon pea", "तूर", "तुरी"],
        ["moong", "मूग", "मुगा"],
        ["udid", "उडीद", "उडदा"],
        ["sunflower", "सूर्यफूल", "सूर्यफुला"],
        ["ginger", "अद्रक"],
    ];

    private static readonly string[][] CropStems = CropWords
        .Select(group => group.SelectMany(word => Surface(word).Take(1)).Select(Normalize).Distinct(StringComparer.Ordinal).ToArray())
        .ToArray();

    private static readonly HashSet<string> AllWords = new[]
    {
        "सगळ्या", "सगळ्याच", "सगळीकडे", "सगळे", "सगळी", "सगळं", "सर्व", "सर्वच", "सर्वत्र", "संपूर्ण", "अख्ख्या", "अख्खा",
        "दोन्ही", "तिन्ही", "तीनही", "चारही", "चारी", "पाचही", "all", "everywhere",
    }.Select(Normalize).ToHashSet(StringComparer.Ordinal);

    // An all-word next to a place noun, or a word that is a place by itself ("सगळीकडे"). Lookarounds on letters and marks, never
    // \b: .NET's \w leaves out the Devanagari vowel signs.
    [GeneratedRegex(@"(?<![\p{L}\p{M}])(?:(?:सगळ्या|सगळ्याच|सर्व|सर्वच|संपूर्ण|अख्ख्या|दोन्ही|तिन्ही|तीनही|चारही|चारी|पाचही)\s+(?:प्लॉट|प्लाट|बागा|बागे|बागां|शेता|वावरा|ठिकाणी|plot)[\p{L}\p{M}]*|सगळीकडे|सर्वत्र)")]
    private static partial Regex AllPhrase();

    [GeneratedRegex(@"[,;।.!?\n]+|\s+(?:आणि|व|अन्|and)\s+")]
    private static partial Regex ClauseSplit();

    [GeneratedRegex(@"[^\p{L}\p{M}\p{Nd}]+")]
    private static partial Regex WordSplit();

    [GeneratedRegex(@"(?<=\p{Nd})(?=\p{L})|(?<=[\p{L}\p{M}])(?=\p{Nd})")]
    private static partial Regex DigitBoundary();
}
