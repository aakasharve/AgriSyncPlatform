using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.RegularExpressions;
using AgriSync.BuildingBlocks.Audit;
using AgriSync.BuildingBlocks.Auditing;
using AgriSync.BuildingBlocks.Persistence;
using AgriSync.BuildingBlocks.Results;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using ShramSafal.Application.Ports;
using ShramSafal.Domain.Audit;
using ShramSafal.Domain.Experiments;
using ShramSafal.Domain.Logs;
using ShramSafal.Domain.RecordPrivacy;
using ShramSafal.Infrastructure.AI;
using ShramSafal.Infrastructure.AI.Fis;
using ShramSafal.Infrastructure.Persistence;

namespace ShramSafal.Infrastructure.Experiments;

// spec: farmer-experiments-fis-2026-11-30 (FIS build plan rev 2, Task F1; D-209b work logs feed running experiments; CTO call 7; doctrine P1, P4, P7)

/// <summary>
/// THE WORK-LOG FEED (D-209b). After any member's work log syncs on a plot with a Running experiment, this worker offers the log's words to प्रयोग साथी and
/// records what is relevant as a SEPARATE observation of the experiment: from a work log, by the log's operator, unreviewed (P1: readiness counts it
/// only after the farmer's review). A link row marks the log as fed; when nothing is relevant the link is all that is written. It does not hook the push
/// (no model call inside a sync transaction) and never writes, edits or removes a log, task, cost or labour row (P7).
/// <para><b>Which logs.</b> A one-plot log on the experiment's plot; dated on or after the start day; made after the confirm; left unchanged for
/// <see cref="ExperimentLogFeedOptions.SettleSeconds"/>; not yet linked to that experiment; and one the farm's team reads: a record the owner narrowed
/// (<see cref="RecordAudience"/>) is never copied, because an observation has no audience of its own.</para>
/// <para><b>Which words.</b> The live task lines (work type, unless skipped or put off; notes) and the transcript of the recording, the last only when this
/// is the only log saved from that recording (one talk saved to two plots holds words about both). A log with no words yet is not marked: it is looked
/// at again when it changes.</para>
/// <para><b>When प्रयोग साथी cannot answer</b> (<see cref="FisUnavailable"/>: switched off, unreachable, an unusable answer) nothing is written for the log.
/// It stays a candidate and is tried again, later each time (never more than <see cref="MaxRetryDelay"/> apart); a pass stops after
/// <see cref="MaxFailuresInARow"/> failures in a row. No failure ends the worker.</para>
/// <para><b>Tenant context</b>, as <c>TypedLedgerRepairWorker</c>: the cross-farm list is read on the admin context, then each log is read and written
/// under its own farm's identity (<see cref="RlsIdentityScope"/>), so row security applies to every row of the feed.</para>
/// </summary>
public sealed class ExperimentLogFeedWorker(
    IServiceScopeFactory scopeFactory,
    IOptions<ExperimentLogFeedOptions> options,
    ILogger<ExperimentLogFeedWorker> logger) : BackgroundService
{
    public const int MaxFailuresInARow = 3;

    public static readonly TimeSpan MaxRetryDelay = TimeSpan.FromHours(1);

    private const string Language = "mr";

    // His words stay readable in the row (Devanagari kept as is), the same way a phone's reading is stored.
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web) { Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping };

    // The logs that could not be fed, and when each is tried again. Kept in memory: after a restart they are simply tried again.
    private readonly Dictionary<(Guid ExperimentId, Guid DailyLogId), (int Failures, DateTime NotBeforeUtc)> _retries = [];

    // The logs that had no words yet, as they then stood: each is looked at again when it changes (a task line arrives) or after a restart.
    private readonly Dictionary<(Guid ExperimentId, Guid DailyLogId), (int ContentVersion, DateTime ModifiedAtUtc)> _wordless = [];

    private sealed record Candidate(
        Guid FarmId, Guid OwnerAccountId, Guid ExperimentId, Guid DailyLogId, (int ContentVersion, DateTime ModifiedAtUtc) AsListed);

    private sealed record LogWords(IReadOnlyList<string> Activities, IReadOnlyList<string> Notes, string? Transcript)
    {
        public string All => string.Join("\n", Activities.Concat(Notes).Append(Transcript ?? string.Empty).Where(w => w.Length > 0));
    }

    private sealed record Offer(FisLogFeedInput Input, string Words);

    private sealed record ProtocolPart(IReadOnlyList<FisCriterion>? Criteria, IReadOnlyList<FisPlanItem>? Plan);

    private enum Step { Fed, NotDue, NoWordsYet }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        var settings = options.Value;
        if (!settings.Enabled)
        {
            logger.LogInformation("ExperimentLogFeedWorker is switched off ({Section}:Enabled = false).", ExperimentLogFeedOptions.SectionName);
            return;
        }

        var pause = TimeSpan.FromSeconds(Math.Max(30, settings.IntervalSeconds));
        logger.LogInformation("ExperimentLogFeedWorker started.");
        while (!stoppingToken.IsCancellationRequested)
        {
            try
            {
                // The first pass waits one pause too: nothing is lost by it, and short-lived hosts never reach it.
                await Task.Delay(pause, stoppingToken);
                await RunPassAsync(settings, stoppingToken);
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                break;
            }
            catch (Exception ex)
            {
                logger.LogError(ex, "ExperimentLogFeedWorker: the pass failed; the next one runs as scheduled.");
            }
        }
    }

    /// <summary>One pass; answers how many logs were marked as fed. Internal so a real-database test can run it without waiting for the timer.</summary>
    internal async Task<int> RunPassAsync(ExperimentLogFeedOptions settings, CancellationToken ct)
    {
        var now = DateTime.UtcNow;
        var batch = Math.Max(1, settings.BatchSize);
        foreach (var forgotten in _retries.Where(r => r.Value.NotBeforeUtc < now.AddDays(-1)).Select(r => r.Key).ToList())
        {
            _retries.Remove(forgotten);
        }

        var heldBack = _retries.Count(r => r.Value.NotBeforeUtc > now) + _wordless.Count;
        var candidates = (await FindCandidatesAsync(settings, now, batch + heldBack, ct))
            .Where(c => !_retries.TryGetValue((c.ExperimentId, c.DailyLogId), out var retry) || retry.NotBeforeUtc <= now)
            .Where(c => !_wordless.TryGetValue((c.ExperimentId, c.DailyLogId), out var asThen) || asThen != c.AsListed)
            .Take(batch)
            .ToList();

        var fed = 0;
        var failuresInARow = 0;
        foreach (var candidate in candidates)
        {
            ct.ThrowIfCancellationRequested();
            var key = (candidate.ExperimentId, candidate.DailyLogId);
            try
            {
                var step = await FeedAsync(candidate, ct);
                failuresInARow = 0;
                _retries.Remove(key);
                _wordless.Remove(key);
                if (step == Step.NoWordsYet)
                {
                    _wordless[key] = candidate.AsListed;
                }

                fed += step == Step.Fed ? 1 : 0;
            }
            catch (Exception ex) when (!ct.IsCancellationRequested)
            {
                TryLater(key, settings);
                if (ex is FisUnavailable)
                {
                    logger.LogWarning(
                        "ExperimentLogFeedWorker: प्रयोग साथी could not answer for log {LogId} of experiment {ExperimentId}; it is tried again later. {Reason}",
                        candidate.DailyLogId, candidate.ExperimentId, ex.Message);
                }
                else
                {
                    logger.LogError(
                        ex, "ExperimentLogFeedWorker failed for log {LogId} of experiment {ExperimentId}; it is tried again later.",
                        candidate.DailyLogId, candidate.ExperimentId);
                }

                if (++failuresInARow >= MaxFailuresInARow)
                {
                    break;
                }
            }
        }

        if (candidates.Count > 0)
        {
            logger.LogInformation("ExperimentLogFeedWorker pass done: {Fed} of {Listed} logs fed.", fed, candidates.Count);
        }

        return fed;
    }

    /// <summary>At the next pass after the first failure, then 1, 3, 7, ... pauses later, never more than <see cref="MaxRetryDelay"/>.</summary>
    private void TryLater((Guid ExperimentId, Guid DailyLogId) key, ExperimentLogFeedOptions settings)
    {
        var failures = _retries.TryGetValue(key, out var retry) ? retry.Failures + 1 : 1;
        var pauses = Math.Pow(2, Math.Min(failures, 20) - 1) - 1;
        var seconds = Math.Min(MaxRetryDelay.TotalSeconds, pauses * Math.Max(30, settings.IntervalSeconds));
        _retries[key] = (failures, DateTime.UtcNow.AddSeconds(seconds));
    }

    /// <summary>This pass's list, oldest log first: read across farms on the admin context (its opening is on the audit ledger).</summary>
    private async Task<List<Candidate>> FindCandidatesAsync(ExperimentLogFeedOptions settings, DateTime now, int take, CancellationToken ct)
    {
        await using var scope = scopeFactory.CreateAsyncScope();
        await using var adminDb = await scope.ServiceProvider
            .GetRequiredService<IAdminDbContextFactory<ShramSafalDbContext>>()
            .CreateAsync(reason: $"{nameof(ExperimentLogFeedWorker)}.enumerate", actorUserId: SystemActor.Worker, ct: ct);

        var settledBefore = now.AddSeconds(-Math.Max(0, settings.SettleSeconds));
        var due = await (
                from experiment in adminDb.Experiments.AsNoTracking()
                where experiment.Status == ExperimentStatus.Running && experiment.StartDate != null
                from confirm in adminDb.ExperimentVersions.AsNoTracking().Where(v => v.ExperimentId == experiment.Id && v.VersionNo == 1)
                from log in adminDb.DailyLogs.AsNoTracking().Where(l =>
                    l.FarmId == experiment.FarmId
                    && l.PlotId == experiment.PlotId
                    && l.Scope == DailyLogScope.Plot
                    && l.Audience == RecordAudience.Team
                    && l.LogDate >= experiment.StartDate
                    && l.LogDate <= experiment.StartDate!.Value.AddDays(ExperimentObservation.MaxDayNumber)
                    && l.CreatedAtUtc >= confirm.CreatedAtUtc
                    && l.ModifiedAtUtc <= settledBefore
                    && !adminDb.ExperimentLogLinks.Any(x => x.ExperimentId == experiment.Id && x.DailyLogId == l.Id))
                orderby log.CreatedAtUtc, log.Id, experiment.Id
                select new { experiment.FarmId, ExperimentId = experiment.Id, DailyLogId = log.Id, log.ContentVersion, log.ModifiedAtUtc })
            .Take(take)
            .ToListAsync(ct);
        if (due.Count == 0)
        {
            return [];
        }

        var farmIds = due.Select(d => (Guid)d.FarmId).Distinct().ToList();
        var accounts = await adminDb.Farms
            .AsNoTracking()
            .Where(f => farmIds.Contains((Guid)f.Id))
            .Select(f => new { FarmId = (Guid)f.Id, OwnerAccountId = (Guid)f.OwnerAccountId })
            .ToDictionaryAsync(f => f.FarmId, f => f.OwnerAccountId, ct);

        return due
            .Where(d => accounts.ContainsKey((Guid)d.FarmId))
            .Select(d => new Candidate((Guid)d.FarmId, accounts[(Guid)d.FarmId], d.ExperimentId, d.DailyLogId, (d.ContentVersion, d.ModifiedAtUtc)))
            .ToList();
    }

    /// <summary>
    /// One log for one experiment, in three transactions of the farm's own scope: read the words; ask प्रयोग साथी (its AI-job audit row is kept even
    /// when it cannot answer); write the observation and the link together.
    /// </summary>
    private async Task<Step> FeedAsync(Candidate candidate, CancellationToken ct)
    {
        await using var scope = scopeFactory.CreateAsyncScope();
        var services = scope.ServiceProvider;
        await using (await services.GetRequiredService<IAdminDbContextFactory<ShramSafalDbContext>>().CreateAsync(
                         reason: $"{nameof(ExperimentLogFeedWorker)}.feed.{candidate.FarmId:N}", actorUserId: SystemActor.Worker, ct: ct))
        {
            // The cross-tenant opening is on the audit ledger; the feed itself runs on the scoped context below, under the farm's identity.
        }

        services.GetRequiredService<TenantContext>().ElevateToAdminCrossTenant();
        var db = services.GetRequiredService<ShramSafalDbContext>();
        Task<T> InFarm<T>(Func<CancellationToken, Task<T>> work) =>
            RlsIdentityScope.RunAsFarmAsync(db, candidate.FarmId, candidate.OwnerAccountId, actorUserId: null, work, ct);

        var offer = await InFarm(token => ReadOfferAsync(services, db, candidate, token));
        db.ChangeTracker.Clear();
        if (offer is null)
        {
            return Step.NotDue;
        }

        if (offer.Words.Length == 0)
        {
            return Step.NoWordsYet;
        }

        var (answer, unavailable) = await InFarm<(FisLogFeedResult? Answer, FisUnavailable? Unavailable)>(async token =>
        {
            try
            {
                return (await services.GetRequiredService<IFisAiService>().LogFeedAsync(offer.Input, token), null);
            }
            catch (FisUnavailable ex)
            {
                // Caught here so the transaction commits and the failed attempt stays on the AI-job audit row.
                return (null, ex);
            }
        });
        db.ChangeTracker.Clear();
        if (answer is null)
        {
            throw unavailable!;
        }

        return await InFarm(token => SaveAsync(services, db, candidate, offer, answer, token));
    }

    /// <summary>The experiment and the log, as long as the log is still one this experiment is owed (the rule of the list), else null.</summary>
    private static async Task<(Experiment Experiment, DailyLog Log)?> LoadDueAsync(
        IServiceProvider services, ShramSafalDbContext db, Candidate candidate, CancellationToken ct)
    {
        var experiment = await services.GetRequiredService<IExperimentStore>().GetAsync(candidate.ExperimentId, ct);
        var log = await services.GetRequiredService<IShramSafalRepository>().GetDailyLogByIdAsync(candidate.DailyLogId, ct);
        if (experiment is not { Status: ExperimentStatus.Running, StartDate: { } start } || (Guid)experiment.FarmId != candidate.FarmId
            || log is null || log.FarmId != experiment.FarmId || log.Scope != DailyLogScope.Plot || log.PlotId != experiment.PlotId
            || log.Audience != RecordAudience.Team || log.LogDate < start)
        {
            return null;
        }

        return await db.ExperimentLogLinks.AnyAsync(l => l.ExperimentId == experiment.Id && l.DailyLogId == log.Id, ct) ? null : (experiment, log);
    }

    /// <summary>What प्रयोग साथी is given: the log's words only - never its cost, input quantity or labour rows (P7).</summary>
    private static async Task<Offer?> ReadOfferAsync(IServiceProvider services, ShramSafalDbContext db, Candidate candidate, CancellationToken ct)
    {
        if (await LoadDueAsync(services, db, candidate, ct) is not { } due)
        {
            return null;
        }

        var (experiment, log) = due;
        var words = await ReadWordsAsync(db, log, ct);
        var (criteria, plan) = ReadProtocol(experiment);
        var input = new FisLogFeedInput(
            candidate.FarmId, experiment.Id, log.Id, log.OperatorUserId.Value, FisContextBuilder.Describe(experiment).Title, criteria, plan,
            words.Activities, words.Notes, words.Transcript, Language);
        return new Offer(input, words.All);
    }

    /// <summary>The live task lines (the type of a work skipped or put off is not a work done, so only its note goes) and the recording's own words.</summary>
    private static async Task<LogWords> ReadWordsAsync(ShramSafalDbContext db, DailyLog log, CancellationToken ct)
    {
        var lines = log.LiveTasks.OrderBy(t => t.OccurredAtUtc).ThenBy(t => t.Id).ToList();
        var activities = lines
            .Where(t => t.ExecutionStatus is not (ExecutionStatus.Skipped or ExecutionStatus.Delayed))
            .Select(t => t.ActivityType.Trim())
            .Where(a => a.Length > 0)
            .Distinct()
            .ToList();
        var notes = lines.Select(t => t.Notes?.Trim() ?? string.Empty).Where(n => n.Length > 0).ToList();
        return new LogWords(activities, notes, await OwnTranscriptAsync(db, log, ct));
    }

    /// <summary>
    /// The recording's words, only when this log is the only one saved from that recording: the phone saves one log per chosen plot from one talk, and
    /// words about another plot are never fed to this one (P4).
    /// </summary>
    private static async Task<string?> OwnTranscriptAsync(ShramSafalDbContext db, DailyLog log, CancellationToken ct)
    {
        if (log.SourceAiJobId is not { } jobId)
        {
            return null;
        }

        var farm = log.FarmId;
        if (await db.DailyLogs.AsNoTracking().AnyAsync(l => l.FarmId == farm && l.SourceAiJobId == jobId && l.Id != log.Id, ct))
        {
            return null;
        }

        var farmId = (Guid)farm;
        var words = await db.AiJobs.AsNoTracking()
            .Where(j => j.Id == jobId && j.FarmId == farmId)
            .Select(j => j.TranscriptCodemix)
            .FirstOrDefaultAsync(ct);
        return string.IsNullOrWhiteSpace(words) ? null : words.Trim();
    }

    /// <summary>The criteria and plan of the experiment's latest version.</summary>
    private static (IReadOnlyList<FisCriterion> Criteria, IReadOnlyList<FisPlanItem> Plan) ReadProtocol(Experiment experiment)
    {
        ProtocolPart? part = null;
        if (experiment.Versions.OrderBy(v => v.VersionNo).LastOrDefault() is { } current)
        {
            try
            {
                part = JsonSerializer.Deserialize<ProtocolPart>(current.ProtocolJson, Json);
            }
            catch (JsonException)
            {
                // A protocol that does not parse names no unit, so no measurement is kept.
            }
        }

        return (part?.Criteria ?? [], part?.Plan ?? []);
    }

    private static async Task<Step> SaveAsync(
        IServiceProvider services, ShramSafalDbContext db, Candidate candidate, Offer offer, FisLogFeedResult answer, CancellationToken ct)
    {
        // Looked at again in the writing transaction: closed, narrowed, moved or fed meanwhile = nothing to write; words changed meanwhile = the log is
        // read again once it has settled.
        if (await LoadDueAsync(services, db, candidate, ct) is not { } due || (await ReadWordsAsync(db, due.Log, ct)).All != offer.Words)
        {
            return Step.NotDue;
        }

        // Only the new rows are saved: nothing that was read (the log, its lines, the experiment) stays tracked, so none of it can be written (P7).
        var (experiment, log) = due;
        db.ChangeTracker.Clear();
        var now = DateTime.UtcNow;
        var planUnits = offer.Input.Plan.Select(p => p.Unit).Where(u => !string.IsNullOrWhiteSpace(u)).Distinct().ToArray();
        var (said, reading) = ExperimentLogFeedGuard.Keep(offer.Words, answer, planUnits);
        var store = services.GetRequiredService<IExperimentStore>();
        Guid? observationId = null;
        if (said.Length > 0)
        {
            var observation = Made(ExperimentObservation.Record(
                Guid.NewGuid(), experiment, planItemId: null, log.LogDate.DayNumber - experiment.StartDate!.Value.DayNumber, said,
                log.SourceAiJobId is null ? SaidMode.Typed : SaidMode.Voice, outcome: null, followUpJson: null, log.OperatorUserId,
                log.LiveTasks.Select(t => t.OccurredAtUtc).DefaultIfEmpty(log.CreatedAtUtc).Min(), now, ExperimentObservationSource.WorkLog, log.Id,
                reviewedAtRecord: false));

            ExperimentObservationReading? row = null;
            if (reading is not null)
            {
                // The same number rule every Sathi reading passes.
                var clean = services.GetRequiredService<IFisReadingGuard>().Clean(said, reading, planUnits);
                if (clean.Measurements.Count > 0 || clean.Seen is not null)
                {
                    var content = new ReadingContent(
                        JsonSerializer.Serialize(clean.Measurements, Json), clean.Measurements.Count, clean.Seen, SathiLine: null, FollowUpJson: null);
                    row = Made(ExperimentObservationReading.Create(Guid.NewGuid(), observation, existing: null, content, answer.Stamp, now));
                }
            }

            await store.AddObservationAsync(observation, row, ct);
            observationId = observation.Id;
        }

        // One link per experiment and log (unique): a second pass of any worker cannot write the pair again.
        var outcome = observationId is null ? FeedOutcome.Nothing : FeedOutcome.Observation;
        await store.AddLogLinkAsync(Made(ExperimentLogLink.Create(Guid.NewGuid(), experiment, log.Id, outcome, observationId, answer.Stamp, now)), ct);

        var (deviceId, ipHash) = AuditContextAccessor.WorkerClaims();
        db.AuditEvents.Add(AuditEventFactory.Create(
            entityType: "Experiment",
            entityId: experiment.Id,
            action: "ExperimentWorkLogFed",
            actorUserId: SystemActor.Worker,
            actorRole: "system",
            payload: new { experimentId = experiment.Id, dailyLogId = log.Id, observationId, feedOutcome = outcome.ToString() },
            farmId: candidate.FarmId,
            clientCommandId: $"experiment-log-feed:{log.Id:N}",
            appVersion: AppVersionProvider.Current,
            deviceId: deviceId,
            ipHash: ipHash));
        await db.SaveChangesAsync(ct);
        return Step.Fed;
    }

    private static T Made<T>(Result<T> result) =>
        result.IsSuccess ? result.Value : throw new InvalidOperationException($"The work-log feed was refused: {result.Error.Code}.");
}

/// <summary>
/// The feed's own wall (P4, P7), whatever answered: only clauses that stand verbatim in the log's words; none that names money or people; a number only
/// in a measured clause, and never one of an applied input; a measurement only with a number said in such a clause and a unit the plan measures in.
/// What was seen carries no number. The kept clauses, one per line, are the observation's words.
/// </summary>
internal static partial class ExperimentLogFeedGuard
{
    private static readonly HashSet<decimal> NoNumbers = [];

    public static (string Said, FisReading? Reading) Keep(string logWords, FisLogFeedResult answer, IReadOnlyCollection<string> planUnits)
    {
        if (!answer.Relevant)
        {
            return (string.Empty, null);
        }

        var words = FisNormaliser.Fold(logWords);
        var logNumbers = SaidNumbers.In(logWords);
        var units = planUnits.Select(u => u.Trim()).ToHashSet(StringComparer.Ordinal);
        var applied = answer.Clauses.Where(c => c.Role == FisClauseRole.Applied).SelectMany(c => SaidNumbers.In(c.Text)).ToHashSet();
        var offered = answer.Reading?.Measurements ?? [];

        bool Measures(string clause, FisMeasurement m)
        {
            var said = SaidNumbers.In(clause);
            return m.Number is { } number && said.Contains(number) && !applied.Contains(number)
                && !said.Any(n => n != 1m && applied.Contains(n))
                && SaidNumbers.In(m.Value).All(said.Contains)
                && m.Unit is { } unit && units.Contains(unit.Trim())
                && !MoneyOrPeople().IsMatch($"{m.Label} {m.Value} {unit}");
        }

        var kept = new List<string>();
        var measurements = new List<FisMeasurement>();
        var length = 0;
        foreach (var clause in answer.Clauses)
        {
            var text = clause.Text.Trim();
            if (text.Length == 0 || kept.Contains(text) || !words.Contains(FisNormaliser.Fold(text), StringComparison.Ordinal)
                || MoneyOrPeople().IsMatch(text) || !SaidNumbers.In(text).All(logNumbers.Contains))
            {
                continue;
            }

            var measured = clause.Role == FisClauseRole.Measured ? offered.Where(m => Measures(text, m)).ToList() : [];
            if (clause.Role == FisClauseRole.Measured ? measured.Count == 0 : HoldsNumber(text))
            {
                continue;
            }

            // Whole clauses only: his words are never cut in the middle.
            var added = text.Length + (kept.Count > 0 ? 1 : 0);
            if (length + added > ExperimentObservation.MaxSaidLength)
            {
                continue;
            }

            length += added;
            kept.Add(text);
            measurements.AddRange(measured.Where(m => !measurements.Contains(m)).ToList());
        }

        if (kept.Count == 0)
        {
            return (string.Empty, null);
        }

        var seen = answer.Reading?.Seen?.Trim() is { Length: > 0 } s && !MoneyOrPeople().IsMatch(s) && !HoldsNumber(s) ? s : null;
        var reading = measurements.Count == 0 && seen is null
            ? null
            : new FisReading(measurements.Take(ExperimentObservationReading.MaxMeasurements).ToList(), seen, null, null);
        return (string.Join("\n", kept), reading);
    }

    private static bool HoldsNumber(string text) => FisNormaliser.HoldsUnsaidNumber(text, NoNumbers);

    // Wider than the normaliser's list on purpose: dropping a clause costs one line of an unreviewed observation; copying a wage or a head count breaks P7.
    [GeneratedRegex(
        @"₹|रुपये|रुपया|रुपयां|(?<![\p{L}\p{M}])रु(?![\p{L}\p{M}])|पैसे|पैसा|पैशा|मजूर|मजुर|रोजंदार|माणूस|माणस|लोक|बायका|बाया|गडी|(?i:\brs\.?(?=\s|\d|$)|\brupees?\b|\binr\b|\bworkers?\b|\blabou?r(ers?)?\b|\bwages?\b)",
        RegexOptions.CultureInvariant)]
    private static partial Regex MoneyOrPeople();
}
