using ShramSafal.Domain.Attachments;

namespace ShramSafal.Application.Services;

/// <summary>lane MU-3 fix 1 (F12) — who made one record, and on which farm (the photo rule needs nothing more).</summary>
public sealed record RecordMaker(Guid DailyLogId, Guid FarmId, Guid OperatorUserId);

/// <summary>
/// lane MU-3 (plan step 4a) — an attachment is read where its PARENT is read (<see cref="FarmReadScope"/>):
/// <list type="bullet">
/// <item><c>Bill</c> — a bill or receipt photo (MU-3 fix 1, F2; the phone's two bill flows send this marker):
/// money, so only a seat that sees money;</item>
/// <item><c>Farm</c> — linked to the farm itself. Every farm-linked photo this app has ever made is a BILL
/// (the phone's bill flows — <c>ReceiptCaptureSheet</c>, <c>unsentMoney</c> — linked their photo to the farm
/// before the <c>Bill</c> marker existed, and 1.0.15–1.0.17 still do; no other flow links to the farm), so it
/// is money too: fail closed, never guessed from a file name;</item>
/// <item><c>CostEntry</c> — a money receipt: only a seat that sees money;</item>
/// <item><c>DailyLog</c> — where the record is read: the farm's records, or for an own-records-only seat
/// only the records he made (the parent must be on the attachment's own farm, E4);</item>
/// <item><c>ExperimentObservation</c> — where the observation is read: its plot, and its author's records (FIS, Task S6); one fed from a work
/// log also only where that log is read (<see cref="FollowsItsLog"/>);</item>
/// <item>anything else — the primary account holder only (a kind this rule does not know fails closed).</item>
/// </list>
/// The sync pull and the attachment reads (<c>/attachments</c>) share this one rule.
/// </summary>
public static class AttachmentParentRule
{
    public const string FarmParent = "Farm";
    public const string BillParent = "Bill";
    public const string RecordParent = "DailyLog";
    public const string MoneyParent = "CostEntry";

    /// <summary>
    /// spec: farmer-experiments-fis-2026-11-30 (Task S6) — a photo on one experiment observation (शेतीतील प्रयोग). Read where the observation is
    /// read: its plot is covered by the seat and the seat may read its author's records; its place is loaded by
    /// <see cref="Ports.IExperimentStore.GetObservationPlacesAsync"/>, and a missing place answers no (fail closed).
    /// </summary>
    public const string ExperimentObservationParent = "ExperimentObservation";

    /// <summary>Is the parent a record (whose readability may depend on who made it)?</summary>
    public static bool IsRecordParent(string? linkedEntityType) =>
        string.Equals(linkedEntityType, RecordParent, StringComparison.Ordinal);

    /// <summary>Is the attachment a bill, a receipt or any money photo (the farm-linked legacy bills included)?</summary>
    public static bool IsMoneyPhoto(string? linkedEntityType) =>
        linkedEntityType is BillParent or FarmParent or MoneyParent;

    /// <summary>
    /// May the holder of <paramref name="scope"/> read <paramref name="attachment"/>?
    /// <paramref name="parentMaker"/> is needed only for a record's attachment on an own-records-only seat;
    /// when it is needed and absent (or on another farm) the answer is no.
    /// </summary>
    public static bool MayRead(FarmReadScope? scope, Guid readerUserId, Attachment attachment, RecordMaker? parentMaker) =>
        MayRead(scope, readerUserId, attachment, parentMaker, null);

    /// <summary>
    /// The same rule with the place of an experiment observation (<see cref="ExperimentObservationParent"/>): needed only for such a photo; when it
    /// is absent, names another observation or another farm, the answer is no.
    /// </summary>
    public static bool MayRead(
        FarmReadScope? scope,
        Guid readerUserId,
        Attachment attachment,
        RecordMaker? parentMaker,
        Ports.ExperimentObservationPlace? observationPlace)
    {
        ArgumentNullException.ThrowIfNull(attachment);
        if (scope is null || scope.FarmId != (Guid)attachment.FarmId)
        {
            return false;
        }

        if (IsMoneyPhoto(attachment.LinkedEntityType))
        {
            return scope.SeeMoney;
        }

        return attachment.LinkedEntityType switch
        {
            RecordParent => !scope.OwnRecordsOnly
                || (parentMaker is not null
                    && parentMaker.DailyLogId == attachment.LinkedEntityId
                    && parentMaker.FarmId == (Guid)attachment.FarmId
                    && scope.MayReadRecordOf(readerUserId, parentMaker.OperatorUserId)),
            // spec: r18-build-plan-2026-12-31 (X5, D-242) - and only by a seat that sees शेतीतील प्रयोग at all (ExperimentReadRule's first term).
            ExperimentObservationParent => scope.SeesExperiments
                && observationPlace is not null
                && observationPlace.ObservationId == attachment.LinkedEntityId
                && observationPlace.FarmId == (Guid)attachment.FarmId
                && scope.CoversPlot(observationPlace.PlotId)
                && scope.MayReadRecordOf(readerUserId, observationPlace.ByUserId),
            _ => scope.IsPrimaryAccountHolder,
        };
    }

    /// <summary>
    /// spec: farmer-experiments-fis-2026-11-30 (D-209b) — a photo on an observation that was fed from a work log goes only where that log goes today
    /// (<see cref="RecordVisibility.MaySeeFedFrom"/>); an observation whose place is not known answers no. Every other attachment: yes (its own rules
    /// decide).
    /// </summary>
    public static bool FollowsItsLog(Attachment attachment, Ports.ExperimentObservationPlace? observationPlace, RecordVisibility visibility)
    {
        ArgumentNullException.ThrowIfNull(attachment);
        ArgumentNullException.ThrowIfNull(visibility);
        return !string.Equals(attachment.LinkedEntityType, ExperimentObservationParent, StringComparison.Ordinal)
            || (observationPlace is not null && visibility.MaySeeFedFrom(observationPlace.DailyLogId));
    }

    /// <summary>
    /// The same rule for any number of attachments read together (<c>/attachments</c>, its metadata and
    /// download): the reader's standing is read ONCE for all their farms and the parent records ONCE, only
    /// where an own-records-only seat needs them (F12: never one read per attachment).
    /// </summary>
    public static async Task<IReadOnlyList<Attachment>> ReadableAsync(
        Ports.IShramSafalRepository repository,
        IReadOnlyCollection<Attachment> attachments,
        Guid readerUserId,
        DateTime atUtc,
        CancellationToken ct = default,
        Ports.IExperimentStore? experiments = null)
    {
        ArgumentNullException.ThrowIfNull(repository);
        ArgumentNullException.ThrowIfNull(attachments);
        if (attachments.Count == 0 || readerUserId == Guid.Empty)
        {
            return [];
        }

        var accesses = await repository.GetFarmAccessesForUserAsync(
            readerUserId, attachments.Select(a => (Guid)a.FarmId).Distinct().ToList(), ct);
        var scopes = accesses.ToDictionary(kv => kv.Key, kv => FarmReadScope.Of(kv.Key, kv.Value, atUtc));
        var needMakers = attachments
            .Where(a => IsRecordParent(a.LinkedEntityType)
                && scopes.GetValueOrDefault((Guid)a.FarmId) is { OwnRecordsOnly: true })
            .Select(a => a.LinkedEntityId)
            .ToList();
        IReadOnlyDictionary<Guid, RecordMaker> makers = needMakers.Count == 0
            ? new Dictionary<Guid, RecordMaker>()
            : await repository.GetRecordMakersAsync(needMakers, ct);

        // spec: farmer-experiments-fis-2026-11-30 (Task S6) — the places of the experiment observations, read ONCE; a caller that passes no store
        // sees no experiment photo (the rule fails closed on a missing place).
        var needPlaces = attachments
            .Where(a => string.Equals(a.LinkedEntityType, ExperimentObservationParent, StringComparison.Ordinal))
            .Select(a => a.LinkedEntityId)
            .Distinct()
            .ToList();
        IReadOnlyDictionary<Guid, Ports.ExperimentObservationPlace> places = needPlaces.Count == 0 || experiments is null
            ? new Dictionary<Guid, Ports.ExperimentObservationPlace>()
            : await experiments.GetObservationPlacesAsync(needPlaces, ct);

        // spec: plr-d10 lane PRV (founder D-26) — and where its parent's AUDIENCE includes him: a photo of a record kept
        // from him, or a bill photo a money record kept from him names, is not his (one read for all their farms).
        // spec: plr-d10 lane MU-4 — and where its parent's PLACE is his (his plots, or his own work): the one place rule.
        var readable = scopes.Where(kv => kv.Value is not null).ToDictionary(kv => kv.Key, kv => kv.Value!);
        var placeFarms = RecordVisibility.FarmsReadByPlace(readable);
        var visibility = RecordVisibility.For(
            readerUserId,
            readable,
            await repository.GetRestrictedRecordsAsync(scopes.Keys.ToList(), ct),
            placeFarms.Count == 0 ? null : await repository.GetRecordPlacesAsync(placeFarms, ct));
        return attachments
            .Where(a => MayRead(
                scopes.GetValueOrDefault((Guid)a.FarmId),
                readerUserId,
                a,
                makers.GetValueOrDefault(a.LinkedEntityId),
                places.GetValueOrDefault(a.LinkedEntityId)))
            .Where(visibility.MaySeeAttachment)
            .Where(a => FollowsItsLog(a, places.GetValueOrDefault(a.LinkedEntityId), visibility))
            .ToList();
    }

    /// <summary>One attachment read on its own (<c>/attachments/{id}</c>, its download).</summary>
    public static async Task<bool> MayReadAsync(
        Ports.IShramSafalRepository repository,
        Attachment attachment,
        Guid readerUserId,
        DateTime atUtc,
        CancellationToken ct = default,
        Ports.IExperimentStore? experiments = null) =>
        (await ReadableAsync(repository, [attachment], readerUserId, atUtc, ct, experiments)).Count == 1;
}
