using AgriSync.BuildingBlocks.Abstractions;
using Microsoft.Extensions.Logging;
using ShramSafal.Application.Ports;
using ShramSafal.Application.Services;
using ShramSafal.Application.UseCases.Logs.Content;
using ShramSafal.Application.UseCases.Logs.CreateDailyLog;
using ShramSafal.Domain.Logs;

namespace ShramSafal.Application.UseCases.Logs.ReviseLogContent;

/// <summary>Who a typed-ledger mark is written for: the same provenance every other audit row records.</summary>
public sealed record TypedLedgerStamp(
    Guid ActorUserId, string? ActorRole, string? ClientCommandId, string AppVersion, string DeviceId, string IpHash);

/// <summary>What <see cref="TypedLedgerRederivation.RepairIfOwedAsync"/> did for one record.</summary>
public enum TypedLedgerRepair
{
    /// <summary>No such record.</summary>
    NotFound,

    /// <summary>The record was made without a document of its own (an older phone's): its typed rows are never replaced from a rebuild.</summary>
    NotEligible,

    /// <summary>Its current version already carries a derived mark. Nothing was done.</summary>
    NotOwed,

    /// <summary>It is no longer retried (too many failures, or too old): said once, marked, left for a person.</summary>
    GaveUp,

    /// <summary>The typed rows of its current version were derived and marked.</summary>
    Repaired,

    /// <summary>It failed again; one more failed mark was written.</summary>
    Failed,
}

/// <summary>
/// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (lane L2 BIND; audit D4; review round 1 H3, round 2 H3, round 3 M1-M4;
/// doctrine P1) — the re-derivation of a record's typed rows from its stored content, in ONE place for its three callers: a
/// revision (<see cref="ReviseLogContentHandler"/>), the same document arriving again, and the repair sweep
/// (<c>TypedLedgerRepairWorker</c>).
///
/// <para>Always ISOLATED (<see cref="IShramSafalRepository.RunTypedLedgerRederivationAsync"/>): the typed rows are what the
/// system derives (Phase 2), so a failure here never undoes or fails the farmer's own change (Phase 1). A success leaves a
/// derived mark for the version, staged inside the isolated step; a failure leaves a failed mark (<see cref="TypedLedgerMark"/>).</para>
///
/// <para><b>WHAT A REPAIR RESTORES, AND WHAT IT DOES NOT.</b> It restores the TYPED ROWS ONLY: farm operations and their input
/// items, water, machinery, notes and the disturbance, read from the stored content. It does NOT restore the other things the
/// same failed step would have written: the weather stamp the phone sent with a create (it was in that request and is not
/// stored anywhere else), the day-score rebuild, and the input-use facts. The day score is rebuilt the next time anything on
/// that day is saved; the weather stamp of a failed create is gone. Every repair logs one line saying so.</para>
/// </summary>
public sealed class TypedLedgerRederivation(
    IShramSafalRepository repository,
    ILedgerDerivationService ledgerDerivation,
    IIdGenerator idGenerator,
    IClock clock,
    ILogger logger)
{
    /// <summary>How many failed marks one content version may collect before it is no longer retried.</summary>
    public const int MaxAttempts = TypedLedgerMark.MaxAttempts;

    /// <summary>
    /// Re-derives <paramref name="log"/>'s typed rows from <paramref name="documentJson"/> (its current content). Never throws
    /// for a derivation failure. The failed mark, when there is one, is STAGED: the caller's next save commits it.
    /// </summary>
    /// <param name="closedKinds">The kinds of work left underived (the PERM rule of a create). Null = every kind, as a revision
    /// derives: its own gate has already refused any new item of a closed kind.</param>
    /// <returns>True when the rows were derived and marked.</returns>
    public async Task<bool> RunAsync(
        DailyLog log, string documentJson, TypedLedgerStamp stamp, CancellationToken ct, IReadOnlySet<string>? closedKinds = null)
    {
        ArgumentNullException.ThrowIfNull(log);
        ArgumentNullException.ThrowIfNull(stamp);

        DerivationOutcome rederived = default;
        var failure = await repository.RunTypedLedgerRederivationAsync(
            async token =>
            {
                rederived = await ledgerDerivation.DeriveFromContentAsync(
                    log, documentJson, sourceJob: null, idGenerator, clock,
                    // Labour is never re-made from a content revision: it has its own correction route (and no bucket here).
                    deriveLabour: false, labourOnly: false, revision: true, ct: token, closedKinds: closedKinds);
                await repository.AddAuditEventAsync(
                    TypedLedgerMark.Derived(
                        log, stamp.ActorUserId, stamp.ActorRole, stamp.ClientCommandId, stamp.AppVersion, stamp.DeviceId, stamp.IpHash),
                    token);
            },
            ct);
        if (failure is not null)
        {
            logger.LogWarning(failure,
                "typed ledger of record {LogId}: the rows could not be re-derived from version {ToVersion} (rolled back alone; the record and its content are saved; the version is marked owed and the repair sweep or the next revision re-derives it).",
                log.Id, log.ContentVersion);
            await repository.AddAuditEventAsync(
                TypedLedgerMark.Failed(
                    log, stamp.ActorUserId, stamp.ActorRole, stamp.ClientCommandId, stamp.AppVersion, stamp.DeviceId, stamp.IpHash, failure),
                ct);
            return false;
        }

        if (rederived.LeftAsFirstDerived is { Count: > 0 } left)
        {
            // Said, never silent: these families have no version chain, so a changed or removed row of theirs still says what was
            // first derived. Their only scoring reader, the day score, does not read them for a record with stored content.
            logger.LogInformation(
                "typed ledger of record {LogId}: version {ToVersion} re-derived; {Families} rows have no version chain and stay as first derived.",
                log.Id, log.ContentVersion, string.Join(",", left));
        }

        return true;
    }

    /// <summary>
    /// THE REPAIR STEP, idempotent: when the record's current content version carries no derived mark, derive its TYPED ROWS now
    /// and save (see the class remarks for what is not restored). A version already derived is left alone; one that failed
    /// <see cref="MaxAttempts"/> times is given up on, once.
    /// </summary>
    public async Task<TypedLedgerRepair> RepairIfOwedAsync(Guid dailyLogId, TypedLedgerStamp stamp, CancellationToken ct)
    {
        var (log, stored, marks, outcome) = await OwedAsync(dailyLogId, ct);
        if (outcome is { } settled)
        {
            return settled;
        }

        if (TypedLedgerMark.FailedAttempts(log!, marks) >= MaxAttempts)
        {
            return await GiveUpAsync(log!, stamp, "attempts", ct);
        }

        // Round 4 (review M3) — the repair of a CREATE applies what the create applied: the kinds of work the record's maker may
        // not record are left underived (WorkKindGate, read now). A version that is a REVISION is derived whole, exactly as the
        // revision itself derives it: its gate already refused any new item of a closed kind, and an allowed change of an
        // item the record already held must reach its typed rows.
        IReadOnlySet<string>? closedKinds = null;
        var current = stored[^1];
        if (current.Origin != DailyLogContent.OriginRevision)
        {
            var decision = await WorkKindGate.DecideAsync(
                repository, (Guid)log!.FarmId, log.OperatorUserId.Value, [], clock.UtcNow, happenedAtUtc: null, ct);
            // spec: plr-d10 (register S9) - a kind a task opened on THIS record is derived, as its create derived it.
            var opened = AssignedTaskWork.OpenedKinds(marks, (Guid)log.FarmId, log.OperatorUserId.Value);
            var closed = decision.ClosedKinds.Where(kind => !opened.Contains(kind)).ToHashSet(StringComparer.Ordinal);
            closedKinds = closed.Count == 0 ? null : closed;
        }

        var repaired = await RunAsync(log!, current.DocumentJson, stamp, ct, closedKinds);
        await repository.SaveChangesAsync(ct); // the failed mark, when it failed (the derived mark is saved with its rows)
        if (repaired)
        {
            logger.LogInformation(
                "typed ledger of record {LogId}: version {Version} REPAIRED - typed rows only (operations, input items, water, machinery, notes, disturbance). NOT restored by a repair: the weather stamp of the failed save, the day-score rebuild, the input-use facts.",
                log!.Id, log.ContentVersion);
        }

        return repaired ? TypedLedgerRepair.Repaired : TypedLedgerRepair.Failed;
    }

    /// <summary>
    /// Round 4 (review L1) — the record's newest failure is older than the sweep's look-back, so it is not retried: ONE warning
    /// naming the record, and a gave-up mark so it is never listed again. A record that is no longer owed is left alone.
    /// </summary>
    public async Task<TypedLedgerRepair> GiveUpTooOldAsync(Guid dailyLogId, TypedLedgerStamp stamp, CancellationToken ct)
    {
        var (log, _, _, outcome) = await OwedAsync(dailyLogId, ct);
        return outcome ?? await GiveUpAsync(log!, stamp, "look_back", ct);
    }

    /// <summary>The record, its stored versions and its marks when its current version is OWED and not yet given up; else the settled outcome.</summary>
    private async Task<(DailyLog? Log, IReadOnlyList<DailyLogContent> Stored, List<Domain.Audit.AuditEvent> Marks, TypedLedgerRepair? Outcome)>
        OwedAsync(Guid dailyLogId, CancellationToken ct)
    {
        var log = await repository.GetDailyLogForChangeAsync(dailyLogId, ct);
        if (log is null)
        {
            return (null, [], [], TypedLedgerRepair.NotFound);
        }

        var stored = await repository.GetDailyLogContentVersionsAsync(log.Id, ct);
        if (!TypedLedgerMark.MadeWithItsOwnDocument(stored))
        {
            return (log, stored, [], TypedLedgerRepair.NotEligible);
        }

        var marks = await repository.GetAuditEventsForEntityAsync(log.Id, "DailyLog", ct);
        if (!TypedLedgerMark.IsOwed(log, marks))
        {
            return (log, stored, marks, TypedLedgerRepair.NotOwed);
        }

        return TypedLedgerMark.HasGivenUp(log, marks)
            ? (log, stored, marks, TypedLedgerRepair.GaveUp) // said once already; nothing more is written or logged
            : (log, stored, marks, null);
    }

    /// <summary>Says it ONCE (the gave-up mark keeps every later pass silent), marks it and saves.</summary>
    private async Task<TypedLedgerRepair> GiveUpAsync(DailyLog log, TypedLedgerStamp stamp, string reason, CancellationToken ct)
    {
        if (reason == "attempts")
        {
            logger.LogError(
                "typed ledger of record {LogId} (farm {FarmId}): version {Version} failed {Attempts} times and is no longer retried; its typed rows are missing and it needs a person.",
                log.Id, (Guid)log.FarmId, log.ContentVersion, MaxAttempts);
        }
        else
        {
            logger.LogWarning(
                "typed ledger of record {LogId} (farm {FarmId}): the failed derivation of version {Version} is older than the repair look-back and is no longer retried; its typed rows are missing.",
                log.Id, (Guid)log.FarmId, log.ContentVersion);
        }

        await repository.AddAuditEventAsync(
            TypedLedgerMark.GaveUp(
                log, stamp.ActorUserId, stamp.ActorRole, stamp.ClientCommandId, stamp.AppVersion, stamp.DeviceId, stamp.IpHash, reason),
            ct);
        await repository.SaveChangesAsync(ct);
        return TypedLedgerRepair.GaveUp;
    }
}
