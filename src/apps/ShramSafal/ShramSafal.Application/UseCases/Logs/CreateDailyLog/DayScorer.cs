using System.Text.Json;
using AgriSync.BuildingBlocks.Abstractions;
using ShramSafal.Application.Ports;
using ShramSafal.Application.Ports.External;
using ShramSafal.Application.Services;
using ShramSafal.Domain.Dfes;
using ShramSafal.Domain.Logs;

namespace ShramSafal.Application.UseCases.Logs.CreateDailyLog;

/// <summary>What a set of records scores to: the roster of scored dimensions (<see cref="LensInput"/>), the classifier signals and the
/// three lens scores. Pure data; nothing is stored by building it.</summary>
internal sealed record DayScore(LensInput Input, ClassifierSignals Signals, LensScores Scores, bool ClientDatePlausible);

/// <summary>
/// The ONE place the records of a day (or of one plot's part of a day) are turned into a score: it gathers everything the
/// derivation reads (observations, the farmer's persisted rows, the parse job's JSON, the app's weather, the products and their
/// answers) and runs <see cref="DfesLensExtractor"/>. Lifted out of <see cref="DailyRichnessDerivationService"/> unchanged so the
/// per-plot read (lane IT3, Task 2) scores a plot with exactly the rules the day is scored with. It writes nothing.
/// </summary>
internal sealed class DayScorer(
    IShramSafalRepository repository,
    IAiJobRepository aiJobRepository,
    IClock clock)
{
    /// <param name="logs">The records to score together (the whole day, or one plot's).</param>
    /// <param name="scoredUnder">The version already stamped on the farm day's row, or null for a day never scored.</param>
    /// <param name="includeAnsweredGaps">The day's answered gap questions credit the day. They are the farm day's, not a plot's,
    /// so the per-plot read leaves them out.</param>
    public async Task<DayScore> ScoreAsync(
        Guid farmId,
        DateOnly localDate,
        IReadOnlyList<DailyLog> logs,
        string? scoredUnder,
        bool includeAnsweredGaps,
        CancellationToken ct)
    {
        // Gather the day's persisted signals.
        var logIds = logs.Select(l => l.Id).ToList();
        var observations = await repository.GetObservationEventsForDailyLogsAsync(logIds, ct);

        // FIX (task-7, 2026-08-13) — the rest of the farmer's PERSISTED spine. The
        // scorer previously saw only the AI job's NormalizedResultJson (plus an
        // activity-titles-only fallback), so a labour engagement, an irrigation, a
        // machine or a disturbance he recorded was worth nothing unless an AI job
        // happened to restate it. These are now read for EVERY log and folded in
        // alongside the AI root, never instead of it.
        var labourByLog = (await repository.GetLabourAssignmentsForDailyLogsAsync(logIds, ct))
            .GroupBy(x => x.DailyLogId).ToDictionary(g => g.Key, g => (IReadOnlyList<Domain.Farms.LabourAssignment>)[.. g]);
        var irrigationByLog = (await repository.GetIrrigationEntriesForDailyLogsAsync(logIds, ct))
            .GroupBy(x => x.DailyLogId).ToDictionary(g => g.Key, g => (IReadOnlyList<Domain.Farms.IrrigationEntry>)[.. g]);
        var machineryByLog = (await repository.GetMachineryUsagesForDailyLogsAsync(logIds, ct))
            .GroupBy(x => x.DailyLogId).ToDictionary(g => g.Key, g => (IReadOnlyList<Domain.Farms.MachineryUsage>)[.. g]);
        var disturbanceByLog = (await repository.GetDisturbanceEventsForDailyLogsAsync(logIds, ct))
            .GroupBy(x => x.DailyLogId).ToDictionary(g => g.Key, g => (IReadOnlyList<Domain.Farms.DisturbanceEvent>)[.. g]);

        // task-3 (2026-08-14), founder ruling A — what the farmer told Sathi about this
        // day. Loaded HERE, inside RecomputeAsync, rather than by any caller: the roster
        // this feeds is PERSISTED and read back, so a recompute path that omitted the
        // answered gaps would overwrite the row with a lower score and slide the farmer
        // backwards for having answered. Loading it at the single point every path goes
        // through makes that impossible to forget.
        IReadOnlyList<AnsweredGap> answeredGaps = includeAnsweredGaps
            ? await repository.GetAnsweredGapsAsync(farmId, localDate, ct)
            : [];

        // ── spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (lane L2 BIND round 2; review B2, H1, H2) ──────────────────
        // A RECORD WITH STORED CONTENT IS SCORED FROM THAT CONTENT, NEVER FROM THE RAW AI ANSWER. The current content version is
        // what he saved and last corrected; the parse job still holds rows he removed on the check screen and values he later
        // changed, and the scorer takes the better of its roots per dimension, so reading the job kept paying for work that is
        // no longer in his record. For such a record:
        //   - its root is its CURRENT content document (the same bucket names the parse uses), without the rows the phone
        //     wrote into `observations` by itself (ContentNotes);
        //   - the parse job is not read at all;
        //   - its typed water, machine and disturbance rows are not read either: those tables have no version chain, so after
        //     a correction they still say what was first derived. The content says what is true now, for all three;
        //   - of its typed note rows, only the ones the current content still states (word for word) and the ones he gave as
        //     an ANSWER to Sathi's question (which the content never held) are read.
        // Its labour rows, its live task lines and his own day declaration are read from where they canonically live, as before.
        // A record with NO stored content (1.0.17 and older, the हजेरी door) is scored exactly as it was: the job plus its typed rows.
        //
        // Round 3 (review M3, P11) — and so is a record whose CURRENT content is still an older phone's typed draft stored as
        // content (origin manual_draft): nothing has revised it, so its typed rows are exactly what that draft said, and its
        // score must not move because the server started keeping a copy of the draft. Once it is revised, its current content
        // is a revision and the rule above applies.
        //
        // Round 3 (review H1) — ONE thing is still taken from the parse job for a record scored from its content: the day's
        // OUTCOME. The content document has no such key and the check screen cannot change it, so "आज सुट्टी" said by voice
        // would otherwise stop being a declared rest day. It is read from the job and written onto the content root - unless
        // the record holds any work that was done (a done row in its content, or a labour row), in which case the day is
        // WORK_RECORDED whatever the job said.
        var contentByLog = new Dictionary<Guid, JsonElement>();
        var notesByLog = new Dictionary<Guid, HashSet<string>>();

        var roots = new List<JsonElement>();
        var persistedRoots = new List<JsonElement>();
        var docs = new List<JsonDocument>(); // kept alive until scoring done
        try
        {
            var logsById = logs.ToDictionary(l => l.Id);
            var undecided = new HashSet<Guid>(); // G25 (D-204): "which plot" not answered
            foreach (var stored in await repository.GetCurrentDailyLogContentsAsync(logIds, ct))
            {
                if (!logsById.TryGetValue(stored.DailyLogId, out var itsLog))
                {
                    continue;
                }

                if (OpenPlace.IsOpen(itsLog, stored.DocumentJson))
                {
                    undecided.Add(itsLog.Id);
                }

                if (stored.Origin == DailyLogContent.OriginManualDraft)
                {
                    continue;
                }

                var outcomeSaid = await JobDayOutcomeAsync(itsLog, farmId, ct);
                if (ContentRoot(stored.DocumentJson, outcomeSaid, labourByLog.ContainsKey(itsLog.Id), out var notes) is { } contentDoc)
                {
                    docs.Add(contentDoc);
                    contentByLog[stored.DailyLogId] = contentDoc.RootElement;
                    notesByLog[stored.DailyLogId] = notes;
                }
            }

            observations = observations
                .Where(o => !notesByLog.TryGetValue(o.DailyLogId, out var stated)
                    || o.SourceQuestionId is not null
                    || stated.Contains(o.TextRaw.Trim()))
                .ToList();

            foreach (var log in logs)
            {
                var scoredFromContent = contentByLog.TryGetValue(log.Id, out var contentRoot);
                if (scoredFromContent)
                {
                    roots.Add(contentRoot);
                }
                else if (log.SourceAiJobId is { } jobId && jobId != Guid.Empty)
                {
                    var job = await aiJobRepository.GetByIdAsync(jobId, ct);
                    if (job?.NormalizedResultJson is { } json && !string.IsNullOrWhiteSpace(json)
                        && job.FarmId == farmId) // cross-farm guard (mirrors handler FINDING 1)
                    {
                        try
                        {
                            var doc = JsonDocument.Parse(json);
                            docs.Add(doc);
                            if (doc.RootElement.ValueKind == JsonValueKind.Object)
                            {
                                roots.Add(doc.RootElement);
                            }
                        }
                        catch (JsonException ex)
                        {
                            // Malformed NormalizedResultJson → this log's AI-JSON signal is
                            // unusable (falls through to the persisted-work fallback below).
                            // Observability event so a malformed blob is never a SILENT skip.
                            System.Diagnostics.Activity.Current?.AddEvent(new System.Diagnostics.ActivityEvent(
                                "DailyRichnessDerivationService.MalformedNormalizedResultJson",
                                tags: new System.Diagnostics.ActivityTagsCollection
                                {
                                    ["exception.type"] = ex.GetType().Name,
                                    ["exception.message"] = ex.Message,
                                }));
                        }
                    }
                }

                // FIX (dfes-companion-2026-07-11, "scorer bug" — a real day of work was
                // scored 0/10 UnaccountedDay): a DailyLog with no usable AI-job JSON root
                // (no SourceAiJobId — manual entry / offline sync — or a dropped
                // provenance link, or a cross-farm/malformed job) contributed NOTHING to
                // the day's signals, even when the farmer's actual recorded work was
                // sitting right there in the DB.
                //
                // WIDENED (task-7, 2026-08-13): that fallback only synthesised activity
                // TITLES from LogTask rows, and only for a log with no AI root — so the
                // scorer still could not see a labour engagement, an irrigation, a
                // machine or a disturbance, and a manual-entry day could never be scored
                // as well as a voice day carrying the same facts. The persisted root is
                // now built for EVERY log from ALL of its typed children, and folded in
                // ALONGSIDE the AI root (DfesLensExtractor takes the better of the two
                // per dimension) rather than instead of it. Still never fabricated: only
                // non-null persisted columns are emitted, and a log with no typed child
                // yields no root at all.
                // Lane L2 round 2 — the builder reads the record's LIVE task lines (DailyLog.LiveTasks, stated by the repository
                // on load). For a record scored from its content, the three chain-less typed families are left out (see above).
                if (PersistedDayRootBuilder.Build(
                        log,
                        labourByLog.GetValueOrDefault(log.Id, []),
                        scoredFromContent ? [] : irrigationByLog.GetValueOrDefault(log.Id, []),
                        scoredFromContent ? [] : machineryByLog.GetValueOrDefault(log.Id, []),
                        scoredFromContent ? [] : disturbanceByLog.GetValueOrDefault(log.Id, [])) is { } persistedJson)
                {
                    var doc = JsonDocument.Parse(persistedJson);
                    docs.Add(doc);
                    persistedRoots.Add(doc.RootElement);
                }
            }

            var serverTodayLocal = FarmLocalDay.From(clock.UtcNow);
            var plausible = ClientDateSanity.IsPlausible(localDate, serverTodayLocal);

            // wave-3.5, Ruling 3 — the weather the APP already holds for this day. Written
            // to ssf.weather_stamps on the same unit of work as the log since
            // 20260630040851 and, until now, read by nothing.
            var weatherStamps = await repository.GetWeatherStampsForDailyLogsAsync(logIds, ct);

            // The day's plot, when it HAS one. A day whose logs span several plots passes
            // null, and the weather match becomes plot-agnostic — because a day with no
            // single plot has no single plot to be wrong about, and demanding a stamp for
            // "the" plot would silently keep the bucket owed forever on multi-plot farms.
            // A record whose "which plot" is not answered names none (G25): the plot picked on screen is only where it is kept.
            var plotsSaid = logs.Select(l => undecided.Contains(l.Id) ? null : (Guid?)l.PlotId).Distinct().ToList();
            var plotId = plotsSaid.Count == 1 ? plotsSaid[0] : null;

            // dfes-5 (lane IT3) - the products he named, judged from the LATEST stored content, the library's match and the
            // newest answers (never the parse job). Read for every recompute at this one point, like the answered gaps, so
            // no path can stamp a row without them.
            var judged = await ProductIdentityReader.JudgeAsync(repository, logs, ct);
            var products = logs.SelectMany(l => judged.GetValueOrDefault(l.Id) ?? []).ToList();

            // dfes-6 (part 03 B4) - what each of those products was FOR: said in the latest stored content, or answered by him to
            // Sathi's product-purpose question. Per record, so a plot's read counts only its own records' answers. Read at this one
            // point for the same reason as the products above.
            var purposeJudged = await ProductPurposeReader.JudgeAsync(repository, logs, ct);
            var purposes = logs.SelectMany(l => purposeJudged.GetValueOrDefault(l.Id) ?? []).ToList();

            var data = new DfesLensExtractor.DayData(
                roots, observations, persistedRoots, answeredGaps,
                weatherStamps, plotId, localDate, scoredUnder, products, purposes);
            var probe = new DfesLensExtractor.LensScoresProbe();
            var (input, signals) = DfesLensExtractor.Build(data, probe, plausible);
            return new DayScore(input, signals, probe.Scores, plausible);
        }
        finally
        {
            foreach (var d in docs) d.Dispose();
        }
    }

    /// <summary>The content buckets whose rows are work that was DONE (a row tagged still-to-do does not count).</summary>
    private static readonly string[] DoneWorkBuckets = ["cropActivities", "inputs", "irrigation", "machinery"];

    /// <summary>
    /// The day's outcome as the record's parse job said it (<c>dayOutcome</c>), or null: no job, another farm's job, no such key,
    /// or a stored answer that cannot be read (the trace says so). Nothing else of the job is read here.
    /// </summary>
    private async Task<string?> JobDayOutcomeAsync(DailyLog log, Guid farmId, CancellationToken ct)
    {
        if (log.SourceAiJobId is not { } jobId || jobId == Guid.Empty)
        {
            return null;
        }

        var job = await aiJobRepository.GetByIdAsync(jobId, ct);
        if (job?.NormalizedResultJson is not { } json || string.IsNullOrWhiteSpace(json) || job.FarmId != farmId)
        {
            return null;
        }

        try
        {
            using var answer = JsonDocument.Parse(json);
            return answer.RootElement.ValueKind == JsonValueKind.Object
                && answer.RootElement.TryGetProperty("dayOutcome", out var outcome)
                && outcome.ValueKind == JsonValueKind.String
                    ? outcome.GetString()
                    : null;
        }
        catch (JsonException ex)
        {
            System.Diagnostics.Activity.Current?.AddEvent(new System.Diagnostics.ActivityEvent(
                "DayScorer.JobDayOutcomeUnreadable",
                tags: new System.Diagnostics.ActivityTagsCollection { ["exception.type"] = ex.GetType().Name }));
            return null;
        }
    }

    /// <summary>
    /// The scoring root of a stored content document: the document itself, minus the <c>observations</c> rows that are not notes he
    /// made (<see cref="Content.ContentNotes"/>). <paramref name="notes"/> = the texts of the notes it does state. Null when the
    /// stored document cannot be read; the record is then scored as one with no content, and the trace says so.
    /// </summary>
    private static JsonDocument? ContentRoot(string documentJson, string? outcomeSaid, bool hasLabour, out HashSet<string> notes)
    {
        notes = new HashSet<string>(StringComparer.Ordinal);
        try
        {
            if (System.Text.Json.Nodes.JsonNode.Parse(documentJson) is not System.Text.Json.Nodes.JsonObject root)
            {
                return null;
            }

            if (root["observations"] is System.Text.Json.Nodes.JsonArray rows)
            {
                for (var i = rows.Count - 1; i >= 0; i--)
                {
                    using var row = JsonDocument.Parse(rows[i]?.ToJsonString() ?? "null");
                    if (Content.ContentNotes.IsHisNote(row.RootElement))
                    {
                        notes.Add(Content.ContentNotes.TextOf(row.RootElement)!);
                    }
                    else
                    {
                        rows.RemoveAt(i);
                    }
                }
            }

            if (!string.IsNullOrWhiteSpace(outcomeSaid))
            {
                var workDone = hasLabour || DoneWorkBuckets.Any(bucket =>
                    root[bucket] is System.Text.Json.Nodes.JsonArray rowsOfBucket
                    && rowsOfBucket.Any(r => r is System.Text.Json.Nodes.JsonObject row
                        && !(row[Content.PlannedOnlyMarker.Key] is System.Text.Json.Nodes.JsonValue planned
                             && planned.TryGetValue<bool>(out var isPlanned) && isPlanned)));
                root["dayOutcome"] = workDone ? "WORK_RECORDED" : outcomeSaid;
            }

            return JsonDocument.Parse(root.ToJsonString());
        }
        catch (JsonException ex)
        {
            System.Diagnostics.Activity.Current?.AddEvent(new System.Diagnostics.ActivityEvent(
                "DayScorer.StoredContentUnreadable",
                tags: new System.Diagnostics.ActivityTagsCollection { ["exception.type"] = ex.GetType().Name }));
            return null;
        }
    }
}
