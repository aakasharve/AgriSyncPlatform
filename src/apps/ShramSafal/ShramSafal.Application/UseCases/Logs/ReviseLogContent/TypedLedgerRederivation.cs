using AgriSync.BuildingBlocks.Abstractions;
using Microsoft.Extensions.Logging;
using ShramSafal.Application.Ports;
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

    /// <summary>It failed <see cref="TypedLedgerRederivation.MaxAttempts"/> times already: left for a person, said loudly.</summary>
    GaveUp,

    /// <summary>The typed rows of its current version were derived and marked.</summary>
    Repaired,

    /// <summary>It failed again; one more failed mark was written.</summary>
    Failed,
}

/// <summary>
/// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (lane L2 BIND; audit D4; review round 1 H3, round 2 H3; doctrine P1) — the
/// re-derivation of a record's typed rows from its stored content, in ONE place for its three callers: a revision
/// (<see cref="ReviseLogContentHandler"/>), the same document arriving again, and the repair sweep
/// (<c>TypedLedgerRepairWorker</c>).
///
/// <para>Always ISOLATED (<see cref="IShramSafalRepository.RunTypedLedgerRederivationAsync"/>): the typed rows are what the
/// system derives (Phase 2), so a failure here never undoes or fails the farmer's own change (Phase 1). A success leaves a
/// derived mark for the version, staged inside the isolated step; a failure leaves a failed mark (<see cref="TypedLedgerMark"/>).</para>
/// </summary>
public sealed class TypedLedgerRederivation(
    IShramSafalRepository repository,
    ILedgerDerivationService ledgerDerivation,
    IIdGenerator idGenerator,
    IClock clock,
    ILogger logger)
{
    /// <summary>How many failed marks one content version may collect before the sweep stops retrying it.</summary>
    public const int MaxAttempts = 3;

    /// <summary>
    /// Re-derives <paramref name="log"/>'s typed rows from <paramref name="documentJson"/> (its current content). Never throws
    /// for a derivation failure. The failed mark, when there is one, is STAGED: the caller's next save commits it.
    /// </summary>
    /// <returns>True when the rows were derived and marked.</returns>
    public async Task<bool> RunAsync(DailyLog log, string documentJson, TypedLedgerStamp stamp, CancellationToken ct)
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
                    deriveLabour: false, labourOnly: false, revision: true, ct: token);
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
    /// THE REPAIR STEP, idempotent: when the record's current content version carries no derived mark, derive it now and save.
    /// A version already derived is left alone; a version that failed <see cref="MaxAttempts"/> times is left for a person.
    /// </summary>
    public async Task<TypedLedgerRepair> RepairIfOwedAsync(Guid dailyLogId, TypedLedgerStamp stamp, CancellationToken ct)
    {
        var log = await repository.GetDailyLogForChangeAsync(dailyLogId, ct);
        if (log is null)
        {
            return TypedLedgerRepair.NotFound;
        }

        var stored = await repository.GetDailyLogContentVersionsAsync(log.Id, ct);
        if (!TypedLedgerMark.MadeWithItsOwnDocument(stored))
        {
            return TypedLedgerRepair.NotEligible;
        }

        var marks = await repository.GetAuditEventsForEntityAsync(log.Id, "DailyLog", ct);
        if (!TypedLedgerMark.IsOwed(log, marks))
        {
            return TypedLedgerRepair.NotOwed;
        }

        if (TypedLedgerMark.FailedAttempts(log, marks) >= MaxAttempts)
        {
            logger.LogError(
                "typed ledger of record {LogId}: version {Version} failed {Attempts} times and is no longer retried; it needs a person.",
                log.Id, log.ContentVersion, MaxAttempts);
            return TypedLedgerRepair.GaveUp;
        }

        var repaired = await RunAsync(log, stored[^1].DocumentJson, stamp, ct);
        await repository.SaveChangesAsync(ct); // the failed mark, when it failed (the derived mark is saved with its rows)
        return repaired ? TypedLedgerRepair.Repaired : TypedLedgerRepair.Failed;
    }
}
