using System.Text.Json;
using ShramSafal.Application.Ports;
using ShramSafal.Application.Services;
using ShramSafal.Application.UseCases.Experiments;
using ShramSafal.Domain.Experiments;

namespace ShramSafal.Application.UseCases.Sync.PullSyncChanges;

/// <summary>
/// spec: farmer-experiments-fis-2026-11-30 (FIS build plan rev 2, Task S5) - the experiments of the farms a phone reads, as the pull sends them
/// (<c>experiments=1</c> only). Each row is trusted only under the farm it names (E4: the database is not the whole defence). Only experiments whose
/// header he may read (<see cref="ExperimentReadRule.MayReadHeader"/>); within one, an observation, the answers, the closing words and every other
/// text in a person's own words (the idea, a version's change note and said words) only where he may read that person's records
/// (<see cref="ExperimentReadRule.MayReadRecord"/>). The versions themselves, with their dates, authors and protocol, go with the header; an
/// experiment with no version yet (only an idea) goes only to a reader of its creator's records. After the confirm the title comes from the
/// version, and the idea words travel only to such a reader (empty for others: the phone needs a string). An observation fed from a work log (D-209b),
/// and the link that names that log, go only where the log is seen today (<paramref name="visibility"/>: its audience and its place).
/// </summary>
internal static class PullExperiments
{
    internal static IReadOnlyList<ExperimentSyncDto> Of(
        ExperimentRows rows, IReadOnlyDictionary<Guid, FarmReadScope> scopes, Guid readerUserId, RecordVisibility visibility)
    {
        ArgumentNullException.ThrowIfNull(rows);
        ArgumentNullException.ThrowIfNull(visibility);
        var answersOf = rows.Answers.ToLookup(a => a.ExperimentId);
        var observationsOf = rows.Observations.ToLookup(o => o.ExperimentId);
        var readingOf = rows.Readings.GroupBy(r => r.ObservationId).ToDictionary(g => g.Key, g => g.First());
        var latestReviewOf = rows.Reviews.GroupBy(r => r.ObservationId).ToDictionary(g => g.Key, g => g.OrderBy(r => r.AtUtc).ThenBy(r => r.Id).Last());
        var linksOf = rows.LogLinks.ToLookup(l => l.ExperimentId);

        var result = new List<ExperimentSyncDto>();
        foreach (var e in rows.Experiments.OrderBy(e => e.CreatedAtUtc).ThenBy(e => e.Id))
        {
            if (!scopes.TryGetValue(e.FarmId, out var scope) || !ExperimentReadRule.MayReadHeader(scope, e))
            {
                continue;
            }

            bool MayRead(Guid author) => ExperimentReadRule.MayReadRecord(scope, e.PlotId, readerUserId, author);
            var farmGuid = (Guid)e.FarmId;
            var mayReadCreator = MayRead(e.CreatedBy);
            var versions = e.Versions.Where(v => (Guid)v.FarmId == farmGuid).OrderBy(v => v.VersionNo).ToList();

            // An idea with no confirmed version is only its creator's words (nothing of a plan exists yet): it goes only to a reader of his records.
            // The list is FULL on every pull, so a phone that held it before drops it.
            if (!mayReadCreator && versions.Count == 0)
            {
                continue;
            }

            var observations = observationsOf[e.Id]
                .Where(o => (Guid)o.FarmId == farmGuid && o.PlotId == e.PlotId && MayRead(o.ByUserId) && visibility.MaySeeFedFrom(o.DailyLogId))
                .OrderBy(o => o.RecordedAtUtc).ThenBy(o => o.Id)
                .Select(o => Observation(o, readingOf.GetValueOrDefault(o.Id), latestReviewOf.GetValueOrDefault(o.Id)))
                .ToList();
            var close = e.CloseId is { } closeId && e.ClosedBy is { } closer && e.ClosedAtUtc is { } closedAt
                ? new ExperimentCloseSyncDto(
                    closeId, Word(e.CloseKind!.Value), e.FinalOutcome is { } f ? Word(f) : null, closer, closedAt,
                    MayRead(closer) ? e.Conclusion : null, MayRead(closer) && e.ConclusionMode is { } m ? Word(m) : null)
                : null;

            result.Add(new ExperimentSyncDto(
                e.Id, farmGuid, e.PlotId, e.CropCycleId, Word(e.Status), mayReadCreator ? e.IdeaText : string.Empty, Word(e.IdeaMode), Word(e.StartKind),
                e.StartDate, e.RemindersOn, e.CreatedBy, e.CreatedAtUtc, e.CurrentVersionNo, close,
                versions.Select(v => Version(v, MayRead(v.CreatedBy))).ToList(),
                mayReadCreator
                    ? answersOf[e.Id].Where(a => (Guid)a.FarmId == farmGuid).OrderBy(a => a.AnsweredAtUtc).ThenBy(a => a.Id).Select(Answer).ToList()
                    : null,
                observations,
                // A link carries no words and no numbers, only that a log was fed; it names an observation only when he may read that observation, and a
                // link of a log kept from him is not sent at all (its id is found nowhere).
                linksOf[e.Id].Where(l => (Guid)l.FarmId == farmGuid && visibility.MaySeeLog(l.DailyLogId)).OrderBy(l => l.CreatedAtUtc)
                    .Select(l => new ExperimentLogLinkSyncDto(
                        l.Id, l.DailyLogId, Word(l.FeedOutcome), l.ObservationId is { } oid && observations.Any(o => o.Id == oid) ? oid : null, l.CreatedAtUtc))
                    .ToList()));
        }

        return result;
    }

    internal static IReadOnlyList<ExperimentStartSyncDto> StartRules(
        IEnumerable<Guid> farmIds, IReadOnlyDictionary<Guid, FarmAccess?> accesses, DateTime atUtc) =>
        farmIds.Select(id => new ExperimentStartSyncDto(
                id,
                ExperimentWriteGate.MayStart(accesses.GetValueOrDefault(id)),
                // spec: r18-build-plan-2026-12-31 (F1) - निरीक्षण नोंदवणे, so the phone shows "निरीक्षण नोंदवा" only to a seat the server lets record.
                MayRecord: ExperimentWriteGate.MayRecord(id, accesses.GetValueOrDefault(id), atUtc),
                MaySee: ExperimentWriteGate.MaySee(id, accesses.GetValueOrDefault(id), atUtc)))
            .ToList();

    private static ExperimentVersionSyncDto Version(ExperimentVersion v, bool mayReadAuthorsWords) =>
        new(v.Id, v.VersionNo, Word(v.Kind), Json(v.ProtocolJson), v.StartDate, mayReadAuthorsWords ? v.ChangeNote : null,
            mayReadAuthorsWords ? v.SaidText : null, v.CreatedBy, v.CreatedAtUtc, v.PromptVersion, v.PromptHash, v.Model);

    private static ExperimentAnswerSyncDto Answer(ExperimentAnswer a) =>
        new(a.Id, a.QuestionKey, Json(a.QuestionJson), Word(a.QuestionSource), a.PromptVersion, a.PromptHash, a.AnswerText, Word(a.AnswerMode), a.FromKey,
            a.ByUserId, a.AnsweredAtUtc);

    private static ExperimentObservationSyncDto Observation(ExperimentObservation o, ExperimentObservationReading? r, ExperimentObservationReview? review) =>
        new(
            o.Id, o.Source == ExperimentObservationSource.WorkLog ? "work_log" : "farmer", o.DailyLogId, o.PlanItemId, o.DayNumber, o.ByUserId, o.RecordedAtUtc,
            o.Said, Word(o.SaidMode), o.Outcome is { } outcome ? Word(outcome) : null, o.FollowUpJson is { } f ? Json(f) : null,
            r is null
                ? null
                : new ExperimentReadingSyncDto(
                    r.Id, Json(r.MeasurementsJson), r.MeasurementCount, r.Seen, r.SathiLine, r.FollowUpJson is { } rf ? Json(rf) : null, r.PromptVersion,
                    r.PromptHash, r.Model, r.CreatedAtUtc),
            o.ReviewedAtRecord,
            review is null
                ? null
                : new ExperimentReviewSyncDto(review.Id, Word(review.Decision), review.Outcome is { } ro ? Word(ro) : null, review.ByUserId, review.AtUtc));

    /// <summary>An enum member as the contract's camelCase word (PhotoOnly → photoOnly, NotThis → notThis).</summary>
    private static string Word<TEnum>(TEnum value)
        where TEnum : struct, Enum
    {
        var name = value.ToString();
        return string.IsNullOrEmpty(name) ? name : char.ToLowerInvariant(name[0]) + name[1..];
    }

    private static JsonElement Json(string json)
    {
        using var document = JsonDocument.Parse(json);
        return document.RootElement.Clone();
    }
}
