namespace ShramSafal.Application.UseCases.Logs.Content;

/// <summary>One typed-ledger mark of a record, as the sweep reads it off the audit ledger.</summary>
/// <param name="ContentVersion">The content version the mark names; null when its payload cannot be read.</param>
public sealed record TypedLedgerMarkRow(Guid DailyLogId, Guid FarmId, string Action, int? ContentVersion, DateTime OccurredAtUtc);

/// <summary>What the sweep does with one record this pass.</summary>
public enum TypedLedgerSweepStep
{
    /// <summary>Re-derive the typed rows of its current content version.</summary>
    Repair,

    /// <summary>Its current version has failed <see cref="TypedLedgerMark.MaxAttempts"/> times: say so once, mark it, stop.</summary>
    GiveUpAfterAttempts,

    /// <summary>Its newest failure is older than the look-back: say so once, mark it, stop.</summary>
    GiveUpTooOld,
}

/// <summary>One record on the sweep's list.</summary>
public sealed record TypedLedgerSweepItem(Guid DailyLogId, Guid FarmId, TypedLedgerSweepStep Step, DateTime NewestFailureUtc);

/// <summary>
/// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (lane L2 BIND round 4, review round 3 M1 / L1) — WHICH RECORDS THE REPAIR
/// SWEEP WORKS ON, decided from the marks alone (no database, so it is tested exactly).
///
/// <para>Only a record whose CURRENT content version is owed is on the list. A failed mark of an OLDER version (a later revision
/// replaced it, successfully or not) is stale and takes no slot; a current version that already carries a derived mark is done;
/// one that already carries a gave-up mark was said once and is never listed again. So stale marks, however many, can never
/// starve a record that is truly owed.</para>
/// </summary>
public static class TypedLedgerSweep
{
    /// <param name="marks">Every failed / derived / gave-up mark of the candidate records.</param>
    /// <param name="currentVersions">Each candidate record's current content version. A record not in it is skipped.</param>
    /// <param name="lookBackSinceUtc">A failure older than this is too old to retry.</param>
    /// <param name="batchSize">The most records to REPAIR this pass (oldest failure first). Give-ups are one-time and not counted.</param>
    public static IReadOnlyList<TypedLedgerSweepItem> Plan(
        IEnumerable<TypedLedgerMarkRow> marks,
        IReadOnlyDictionary<Guid, int> currentVersions,
        DateTime lookBackSinceUtc,
        int batchSize)
    {
        ArgumentNullException.ThrowIfNull(marks);
        ArgumentNullException.ThrowIfNull(currentVersions);

        var repairs = new List<TypedLedgerSweepItem>();
        var giveUps = new List<TypedLedgerSweepItem>();
        foreach (var ofOneRecord in marks.GroupBy(m => m.DailyLogId))
        {
            if (!currentVersions.TryGetValue(ofOneRecord.Key, out var current))
            {
                continue;
            }

            var ofCurrent = ofOneRecord.Where(m => m.ContentVersion == current).ToList();
            var failed = ofCurrent.Where(m => m.Action == TypedLedgerMark.FailedAction).ToList();
            if (failed.Count == 0
                || ofCurrent.Any(m => m.Action is TypedLedgerMark.DerivedAction or TypedLedgerMark.GaveUpAction))
            {
                continue; // stale (an older version failed), already derived, or already given up and said
            }

            var newest = failed.Max(m => m.OccurredAtUtc);
            var farmId = failed[0].FarmId;
            if (failed.Count >= TypedLedgerMark.MaxAttempts)
            {
                giveUps.Add(new TypedLedgerSweepItem(ofOneRecord.Key, farmId, TypedLedgerSweepStep.GiveUpAfterAttempts, newest));
            }
            else if (newest < lookBackSinceUtc)
            {
                giveUps.Add(new TypedLedgerSweepItem(ofOneRecord.Key, farmId, TypedLedgerSweepStep.GiveUpTooOld, newest));
            }
            else
            {
                repairs.Add(new TypedLedgerSweepItem(ofOneRecord.Key, farmId, TypedLedgerSweepStep.Repair, newest));
            }
        }

        return
        [
            .. repairs.OrderBy(r => r.NewestFailureUtc).ThenBy(r => r.DailyLogId).Take(Math.Max(1, batchSize)),
            .. giveUps.OrderBy(g => g.NewestFailureUtc).ThenBy(g => g.DailyLogId),
        ];
    }
}
