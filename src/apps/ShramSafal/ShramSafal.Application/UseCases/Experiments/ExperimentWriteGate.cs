using AgriSync.BuildingBlocks.Results;
using ShramSafal.Application.Ports;
using ShramSafal.Application.Services;
using ShramSafal.Domain.Common;
using ShramSafal.Domain.Experiments;

namespace ShramSafal.Application.UseCases.Experiments;

// spec: farmer-experiments-fis-2026-11-30 (FIS build plan rev 2, Task S3; D-208 who may start; CTO call 5 who may read)

/// <summary>What a change does to an experiment, for <see cref="ExperimentWriteGate"/>.</summary>
public enum WriteKind
{
    /// <summary>Start one: create, its answers and its confirm (D-208).</summary>
    Start,

    /// <summary>Record on it: an observation and its reading. Anyone who may record on the plot.</summary>
    Record,

    /// <summary>Govern it: a plan change, one more objective, a review, a close.</summary>
    Govern,
}

/// <summary>
/// THE write question of शेतीतील प्रयोग, asked inside every experiment handler before anything is written. One read of the caller's standing on the farm.
/// <list type="bullet">
/// <item>The registrant, or an Active seat; anything else (waiting, paused, ended, no seat) is <see cref="ShramSafalErrors.Forbidden"/>.</item>
/// <item>The seat covers the plot (a chosen-plots seat covers only its plots; an own-work seat records on any plot), else
/// <see cref="ShramSafalErrors.PlotScopeForbidden"/>.</item>
/// <item>The seat sees experiments at all (<see cref="FarmReadScope.SeesExperiments"/>, D-242: a कामगार only with प्रयोग switched on), else
/// <see cref="ShramSafalErrors.ExperimentStartNotAllowed"/> for a start and <see cref="ShramSafalErrors.Forbidden"/> for anything else.</item>
/// <item><see cref="WriteKind.Start"/>: the owner tier only - the registrant, the primary owner or a co-owner (r18-build-plan-2026-12-31 F1: no
/// seat right grants it, the old प्रयोग switch included), else <see cref="ShramSafalErrors.ExperimentStartNotAllowed"/>. Answers and the confirm
/// of an experiment that exists are its creator's alone (<see cref="ShramSafalErrors.Forbidden"/>).</item>
/// <item><see cref="WriteKind.Govern"/>: the creator, the registrant, the primary owner or a co-owner, else <see cref="ShramSafalErrors.Forbidden"/>.</item>
/// <item><see cref="WriteKind.Record"/>: the seat holds निरीक्षण नोंदवणे (<see cref="FarmReadScope.RecordsObservations"/>, F1), else
/// <see cref="ShramSafalErrors.Forbidden"/>; when the change touches someone's record (<paramref name="recordAuthorId"/>), the seat must be
/// allowed to read it (<see cref="FarmReadScope.MayReadRecordOf"/>).</item>
/// </list>
/// </summary>
public static class ExperimentWriteGate
{
    public static async Task<Error?> RefuseAsync(
        IShramSafalRepository repository,
        Guid farmId,
        Guid plotId,
        Experiment? experiment,
        Guid userId,
        WriteKind kind,
        DateTime now,
        CancellationToken ct = default,
        Guid? recordAuthorId = null)
    {
        ArgumentNullException.ThrowIfNull(repository);
        if (farmId == Guid.Empty || plotId == Guid.Empty || userId == Guid.Empty)
        {
            return ShramSafalErrors.Forbidden;
        }

        var access = await repository.GetFarmAccessForUserAsync(farmId, userId, ct);
        var scope = FarmReadScope.Of(farmId, access, now);
        if (access is null || scope is null)
        {
            return ShramSafalErrors.Forbidden;
        }

        if (!scope.CoversPlot(plotId))
        {
            return ShramSafalErrors.PlotScopeForbidden;
        }

        // spec: r18-build-plan-2026-12-31 (X4, D-242) - reads and writes agree: a seat that does not see शेतीतील प्रयोग (a कामगार with प्रयोग
        // switched off, FarmReadScope.SeesExperiments) writes none of it - no observation, answer, plan change, review or close, and no Sathi
        // reading is asked for him. A start keeps its own named refusal; everything else is the existing ShramSafal.Forbidden.
        if (!scope.SeesExperiments)
        {
            return kind == WriteKind.Start ? ShramSafalErrors.ExperimentStartNotAllowed : ShramSafalErrors.Forbidden;
        }

        var ownerSeat = access.IsOwnerTier;
        var isCreator = experiment is not null && (Guid)experiment.CreatedBy == userId;
        switch (kind)
        {
            case WriteKind.Start:
                // spec: r18-build-plan-2026-12-31 (F1) - the owner tier only; no seat right can grant a start.
                if (!ownerSeat)
                {
                    return ShramSafalErrors.ExperimentStartNotAllowed;
                }

                return experiment is not null && !isCreator ? ShramSafalErrors.Forbidden : null;

            case WriteKind.Govern:
                return ownerSeat || isCreator ? null : ShramSafalErrors.Forbidden;

            default:
                // spec: r18-build-plan-2026-12-31 (F1) - निरीक्षण नोंदवणे, a right the owner gives per seat.
                if (!scope.RecordsObservations)
                {
                    return ShramSafalErrors.Forbidden;
                }

                return recordAuthorId is { } author && !scope.MayReadRecordOf(userId, author) ? ShramSafalErrors.Forbidden : null;
        }
    }

    /// <summary>The caller's start rule on one farm (D-208, F1), for the pull's <c>experimentStart</c>: the same answer <see cref="WriteKind.Start"/> gives.</summary>
    public static bool MayStart(FarmAccess? access) =>
        FarmAccessPolicy.MayRead(access) && access!.IsOwnerTier;

    /// <summary>
    /// spec: r18-build-plan-2026-12-31 (F1) - the caller's record rule on one farm, for the pull's <c>experimentStart.mayRecord</c>: the same answer
    /// <see cref="WriteKind.Record"/> gives before the plot is asked (प्रयोग बघणे and निरीक्षण नोंदवणे).
    /// </summary>
    public static bool MayRecord(Guid farmId, FarmAccess? access, DateTime atUtc) =>
        FarmReadScope.Of(farmId, access, atUtc) is { SeesExperiments: true, RecordsObservations: true };

    /// <summary>spec: r18-build-plan-2026-12-31 (F1) - प्रयोग बघणे: may this seat read the farm's experiments at all (the Home's section and the
    /// प्रयोग place are drawn only then).</summary>
    public static bool MaySee(Guid farmId, FarmAccess? access, DateTime atUtc) =>
        FarmReadScope.Of(farmId, access, atUtc) is { SeesExperiments: true };
}

/// <summary>
/// THE read rule of शेतीतील प्रयोग (CTO call 5). The header and plan (title, criteria, objectives, plan items, versions, status) are read by every seat
/// that covers the plot and sees experiments at all (<see cref="FarmReadScope.SeesExperiments"/>: a कामगार only with प्रयोग switched on, D-242); an observation, an answer and the closing words follow <see cref="FarmReadScope.MayReadRecordOf"/>. The pull (S5) and the
/// observation photos (S6) ask these.
/// </summary>
public static class ExperimentReadRule
{
    public static bool MayReadHeader(FarmReadScope scope, Experiment experiment)
    {
        ArgumentNullException.ThrowIfNull(scope);
        ArgumentNullException.ThrowIfNull(experiment);
        return scope.SeesExperiments && scope.CoversPlot(experiment.PlotId);
    }

    public static bool MayReadRecord(FarmReadScope scope, Guid plotId, Guid readerUserId, Guid authorUserId)
    {
        ArgumentNullException.ThrowIfNull(scope);
        return scope.CoversPlot(plotId) && scope.MayReadRecordOf(readerUserId, authorUserId);
    }
}
